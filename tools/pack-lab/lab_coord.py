#!/usr/bin/env python3
"""Pack lab job coordinator on wulis: hands packs to remote test workers (ElianPC) and merges their
results into the same results.json, logs and dashboard as local tests.

Remote workers reach it only through a restricted SSH key whose forced command is
  python3 ~/cubealp-packlab/lab_coord.py --node <name>
and must send the literal command "cubealp-lab-v1" with one bounded JSON request on stdin:
  {"op": "claim"}                                  -> {"slug": ...} or {"slug": null}
  {"op": "submit", "slug", "record", "log_gz_b64"} -> {"ok": true}
  {"op": "release", "slug"}                        -> {"ok": true}
No shell, no file paths from the worker; slugs and records are validated. The local lab
(packlab.py) claims through the same functions, so a pack is never tested twice at the same time.
"""
import base64
import datetime as dt
import fcntl
import gzip
import json
import os
import re
import sqlite3
import sys
import time
from contextlib import contextmanager
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DATA = ROOT / 'data'
RESULTS = DATA / 'results.json'
QUEUE = DATA / 'queue.json'          # written by packlab.py whenever it builds its pack list
LOCK = DATA / 'results.lock'
LEASE_S = 45 * 60                     # a test takes 5-25 min; a sleeping PC's claim frees itself
SLUG_RE = re.compile(r'^[a-z0-9][a-z0-9._-]{0,99}$', re.I)
NODE_RE = re.compile(r'^[a-z0-9-]{2,30}$')
MAX_REQUEST = 12 * 1024 * 1024
STATUSES = {'ok', 'fail'}


@contextmanager
def results_lock():
    """Cross-process lock shared with packlab.py around every results.json read-modify-write."""
    with open(LOCK, 'w') as fh:
        fcntl.flock(fh, fcntl.LOCK_EX)
        yield


def db():
    con = sqlite3.connect(DATA / 'coord.sqlite3', timeout=30)
    con.execute('CREATE TABLE IF NOT EXISTS claims (slug TEXT PRIMARY KEY, node TEXT NOT NULL, claimed_at INTEGER NOT NULL)')
    return con


def recently_tested(slug, results, days):
    cutoff = time.time() - days * 86400
    return any(k.split('@')[0] == slug and dt.datetime.fromisoformat(v['testedAt']).timestamp() > cutoff
               for k, v in results.items())


def claim_specific(slug, node):
    """True if `node` now holds the claim (free, expired, or already its own)."""
    con = db()
    with con:
        row = con.execute('SELECT node, claimed_at FROM claims WHERE slug=?', (slug,)).fetchone()
        if row and row[0] != node and time.time() - row[1] < LEASE_S: return False
        con.execute('INSERT OR REPLACE INTO claims VALUES (?,?,?)', (slug, node, int(time.time())))
    return True


def release(slug, node):
    con = db()
    with con: con.execute('DELETE FROM claims WHERE slug=? AND node=?', (slug, node))


def claim_next(node):
    """The first pack in the lab's queue that nobody holds and that wasn't tested recently."""
    try: queue = json.loads(QUEUE.read_text())
    except (OSError, ValueError): return None
    config = json.loads((ROOT / 'config.json').read_text())
    with results_lock():
        try: results = json.loads(RESULTS.read_text())
        except (OSError, ValueError): results = {}
    for slug in queue:
        if not isinstance(slug, str) or not SLUG_RE.match(slug): continue
        if recently_tested(slug, results, config.get('retest_days', 14)): continue
        if claim_specific(slug, node): return slug
    return None


def clean_record(slug, record):
    """Only known fields with sane types reach results.json."""
    if not isinstance(record, dict) or record.get('slug') != slug or record.get('status') not in STATUSES:
        raise ValueError('bad record')
    out = {}
    text = {'slug': 100, 'version': 100, 'versionId': 32, 'mc': 20, 'testedAt': 40, 'status': 10, 'reason': 40,
            'detail': 300, 'plan': 10, 'log': 200}
    for key, limit in text.items():
        if key in record and record[key] is not None:
            if not isinstance(record[key], str): raise ValueError(f'bad {key}')
            out[key] = record[key][:limit]
    for key in ('bootSeconds', 'memoryMb', 'repairs'):
        if key in record:
            if not isinstance(record[key], (int, float)) or not 0 <= record[key] < 10**7: raise ValueError(f'bad {key}')
            out[key] = int(record[key])
    for key, limit in (('loaders', 4), ('repairEnv', 4), ('lastLines', 25)):
        if key in record:
            if not isinstance(record[key], list) or not all(isinstance(x, str) for x in record[key]): raise ValueError(f'bad {key}')
            out[key] = [x[:2000] for x in record[key][:limit]]
    if not re.match(r'^[A-Za-z0-9]{1,32}$', out.get('versionId', '')): raise ValueError('bad versionId')
    dt.datetime.fromisoformat(out.get('testedAt', ''))
    return out


def submit(node, slug, record, log_gz_b64):
    con = db()
    row = con.execute('SELECT node FROM claims WHERE slug=?', (slug,)).fetchone()
    if not row or row[0] != node: raise ValueError('not claimed by this node')
    record = clean_record(slug, record)
    record['testedOn'] = node
    if log_gz_b64:
        raw = base64.b64decode(log_gz_b64, validate=True)
        gzip.decompress(raw)  # must be a real gzip file
        name = f"{slug}__{re.sub(r'[^A-Za-z0-9._-]', '_', record.get('version', 'x'))}.log.gz"
        (DATA / 'logs' / name).write_bytes(raw)
        record['log'] = name
    with results_lock():
        try: results = json.loads(RESULTS.read_text())
        except (OSError, ValueError): results = {}
        results[f"{slug}@{record['versionId']}"] = record
        tmp = RESULTS.with_suffix('.tmp')
        tmp.write_text(json.dumps(results, indent=1))
        tmp.replace(RESULTS)
    release(slug, node)


def serve(node):
    if os.environ.get('SSH_ORIGINAL_COMMAND', '') != 'cubealp-lab-v1': raise SystemExit('unsupported command')
    raw = sys.stdin.buffer.read(MAX_REQUEST + 1)
    if len(raw) > MAX_REQUEST: raise SystemExit('request too large')
    req = json.loads(raw)
    op = req.get('op')
    if op == 'claim': out = {'slug': claim_next(node)}
    elif op in ('submit', 'release'):
        slug = req.get('slug', '')
        if not isinstance(slug, str) or not SLUG_RE.match(slug): raise SystemExit('bad slug')
        if op == 'submit': submit(node, slug, req.get('record'), req.get('log_gz_b64') or '')
        else: release(slug, node)
        out = {'ok': True}
    else: raise SystemExit('unknown op')
    print(json.dumps(out))


if __name__ == '__main__':
    args = sys.argv[1:]
    if len(args) != 2 or args[0] != '--node' or not NODE_RE.match(args[1]): raise SystemExit('usage: --node <name>')
    serve(args[1])
