#!/usr/bin/env python3
"""CubeAlp pack lab: installs popular Modrinth modpacks one at a time on this node and records
whether they boot, how long it takes, how much RAM they use, and why they fail.

Runs on wulis as a long-lived user service (cubealp-packlab.service), independent of any laptop.
Talks only to the local mc-agent (same API the panel uses) and the public Modrinth API.
Test servers are invisible to customers: ports 31900+ (outside the panel's 30000-30999 range,
bound to the Tailscale IP only, not routed by mc-router), slugs start with "lab-".

Outputs (in ./data): results.json, summary.md, logs/<pack>__<version>.log
"""
import base64
import datetime as dt
import gzip
import json
import os
import re
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
import uuid
from pathlib import Path

import lab_coord  # claims and the results lock shared with remote workers

ROOT = Path(__file__).resolve().parent
DATA = ROOT / 'data'
LOGS = DATA / 'logs'
LOGS.mkdir(parents=True, exist_ok=True)
CONFIG = json.loads((ROOT / 'config.json').read_text())
RESULTS = DATA / 'results.json'
UA = 'cubealp-packlab/1.0 (cubealp.com)'
AGENT = CONFIG.get('agent_url', 'http://100.64.0.10:7700')
CONTAINER_MB = lambda heap: -(-(heap * 125) // 100) + 256  # same formula as shared containerMemoryMb


def log(*parts):
    print(dt.datetime.now().strftime('%H:%M:%S'), *parts, flush=True)


def agent_secret():
    env = Path(CONFIG.get('agent_env', '~/mc-server-hosting/agent/.env')).expanduser().read_text()
    for line in env.splitlines():
        if line.startswith('AGENT_SHARED_SECRET='):
            return line.split('=', 1)[1].strip().strip('"')
    raise SystemExit('AGENT_SHARED_SECRET not found in agent env')


SECRET = agent_secret()


def agent(method, path, body=None, timeout=60):
    data = None if body is None else json.dumps(body).encode()
    headers = {'Authorization': 'Bearer ' + SECRET}
    if data: headers['Content-Type'] = 'application/json'
    req = urllib.request.Request(AGENT + path, data=data, method=method, headers=headers)
    with urllib.request.urlopen(req, timeout=timeout) as res:
        raw = res.read()
        return json.loads(raw) if raw else None


def modrinth(path, params=None):
    url = 'https://api.modrinth.com/v2' + path + ('?' + urllib.parse.urlencode(params) if params else '')
    with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': UA}), timeout=30) as res:
        return json.load(res)


def load_results():
    try: return json.loads(RESULTS.read_text())
    except (OSError, ValueError): return {}


def save_results(results):
    tmp = RESULTS.with_suffix('.tmp')
    tmp.write_text(json.dumps(results, indent=1))
    tmp.replace(RESULTS)
    write_summary(results)


# --- Remote workers (lab_coord.py) ------------------------------------------------------------
# On wulis the lab and the coordinator share results.json and the claims table. In worker mode
# (ElianPC, config "worker") this script tests packs on its own local agent and asks wulis over a
# restricted SSH key which pack to test next, then sends the result back.
WORKER = CONFIG.get('worker')   # {"node": "elianpc", "ssh": [...]} on a remote worker, absent on wulis


def coordinator(request):
    out = subprocess.run(WORKER['ssh'], input=json.dumps(request), capture_output=True, text=True, timeout=120)
    if out.returncode: raise RuntimeError('coordinator: ' + (out.stderr.strip().splitlines() or ['failed'])[-1][:200])
    return json.loads(out.stdout)


def host_free_mb():
    """Free RAM of the Windows host a WSL worker runs on (WSL only sees its own VM)."""
    try:
        out = subprocess.run(['powershell.exe', '-NoProfile', '-Command', '(Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory'],
                             capture_output=True, text=True, timeout=30).stdout
        return int(out.strip()) // 1024
    except (OSError, ValueError, subprocess.TimeoutExpired):
        return None


def remote_worker():
    """ElianPC: claim -> test locally -> submit, one pack at a time; pauses while the PC is busy."""
    node, need_host = WORKER['node'], CONFIG.get('host_min_free_mb', 4500)
    while True:
        host = host_free_mb()
        if host is not None and host < need_host:
            log(f'host has {host} MB free (< {need_host}); waiting'); time.sleep(120); continue
        try: slug = coordinator({'op': 'claim'}).get('slug')
        except Exception as error:
            log('claim failed', error); time.sleep(300); continue
        if not slug:
            log('nothing to test; checking again in 15 min'); time.sleep(900); continue
        try:
            version = newest_version(slug)
            if not version: coordinator({'op': 'release', 'slug': slug}); continue
            log('testing', f"{slug}@{version['id']}", version['mc'])
            record = test_pack(slug, version, CONFIG.get('port', 31900))
            if record.get('status') == 'aborted':
                coordinator({'op': 'release', 'slug': slug}); continue
            log_file = LOGS / record['log'] if record.get('log') else None
            blob = base64.b64encode(log_file.read_bytes()).decode() if log_file and log_file.exists() else ''
            coordinator({'op': 'submit', 'slug': slug, 'record': record, 'log_gz_b64': blob})
            if log_file: log_file.unlink(missing_ok=True)
            log('result', slug, record.get('status'), record.get('reason', ''), record.get('bootSeconds', ''), 's',
                record.get('memoryMb', ''), 'MB')
        except Exception as error:
            log('test failed', slug, error)
            try: coordinator({'op': 'release', 'slug': slug})
            except Exception: pass
            time.sleep(60)
        time.sleep(30)


# --- What to test ---------------------------------------------------------------------------
def pack_queue():
    """Priority packs first (our SEO pages), then the most downloaded and most followed
    server-side packs (followers catch new, trending packs). Not yet tested packs come first."""
    slugs = list(CONFIG.get('priority_packs', []))
    # Same packs the panel's picker offers: server_side required OR optional.
    facets = json.dumps([['project_type:modpack'], ['server_side:required', 'server_side:optional']])
    for index, count in [('downloads', CONFIG.get('top_packs', 250)), ('follows', CONFIG.get('top_followed', 100))]:
        for offset in range(0, count, 100):
            hits = modrinth('/search', {'facets': facets, 'index': index, 'limit': min(100, count - offset), 'offset': offset})['hits']
            slugs += [h['slug'] for h in hits]
            time.sleep(1)
    slugs = list(dict.fromkeys(slugs))
    tested = {key.split('@')[0] for key in load_results()}
    queue = [s for s in slugs if s not in tested] + [s for s in slugs if s in tested]
    # Remote workers take their packs from the same order (lab_coord.py).
    tmp = DATA / 'queue.tmp'; tmp.write_text(json.dumps(queue)); tmp.replace(DATA / 'queue.json')
    return queue


RETEST = DATA / 'retest.txt'   # slugs to test next whatever their last result, one per line (e.g. after an agent fix)


def take_retest():
    if not RETEST.exists(): return None
    slugs = [s.strip() for s in RETEST.read_text().splitlines() if s.strip()]
    if len(slugs) <= 1: RETEST.unlink()
    else: RETEST.write_text('\n'.join(slugs[1:]) + '\n')
    return slugs[0] if slugs else None


def with_retests(queue):
    """The queue, with any requested retests slotted in before the next pack."""
    for slug in queue + [None]:
        while (forced := take_retest()): yield forced, True
        if slug: yield slug, False


def newest_version(slug):
    """Newest release that uses a loader the agent can install."""
    versions = modrinth(f'/project/{slug}/version')
    ok = [v for v in versions if set(v.get('loaders', [])) & {'fabric', 'forge', 'neoforge', 'quilt'}
          and v.get('version_type') == 'release' and v.get('game_versions')]
    if not ok: return None
    ok.sort(key=lambda v: v['date_published'], reverse=True)
    v = ok[0]
    mc = sorted(v['game_versions'], key=lambda g: [int(x) if x.isdigit() else 0 for x in re.split(r'[.-]', g)])[-1]
    return {'id': v['id'], 'number': v['version_number'], 'mc': mc, 'loaders': v['loaders']}


# --- Safety: never squeeze customers ----------------------------------------------------------
def mem_available_mb():
    for line in Path('/proc/meminfo').read_text().splitlines():
        if line.startswith('MemAvailable:'): return int(line.split()[1]) // 1024
    return 0


FLAG = DATA / 'needs-room'   # the opportunity scout pauses its AI while this is fresh
CURRENT = DATA / 'current.json'  # shown in the admin overview via the scout bridge
# Written by the mc-agent when a customer server needs RAM (agent/src/priority.ts).
CUSTOMER_FLAG = Path(CONFIG.get('customer_flag', '~/mc-backups/.customer-priority')).expanduser()
CUSTOMER = threading.Event()


def customer_priority():
    try: return time.time() - CUSTOMER_FLAG.stat().st_mtime < CONFIG.get('customer_pause_minutes', 30) * 60
    except OSError: return False


def yield_watcher():
    """Every 10 s: if a customer needs RAM, free the scout's model and abort any running test."""
    while True:
        if customer_priority():
            if not CUSTOMER.is_set(): log('customer server needs RAM: pausing tests and the scout model')
            CUSTOMER.set()
            try:
                req = urllib.request.Request('http://127.0.0.1:11434/api/generate', method='POST',
                    data=json.dumps({'model': CONFIG.get('scout_model', 'gemma3:4b'), 'keep_alive': 0}).encode(),
                    headers={'Content-Type': 'application/json'})
                urllib.request.urlopen(req, timeout=20).read()
            except Exception: pass
        else:
            CUSTOMER.clear()
        time.sleep(10)


# --- Parallel tests ----------------------------------------------------------------------------
# Up to CONFIG "parallel" tests at once. A test's container limit is ~5.25 GB, but working packs use
# 2.5 GB typically and <=3.5 GB for 9 in 10 (lab data, 2026-10-29). So the first test still needs its
# full limit free; a further test only needs a typical test's RAM, judged by what is actually free,
# and waits a few minutes after the previous start so that test's real usage shows. A watchdog
# cancels the newest test if free RAM ever gets critical; cancelled tests are retested later.
ACTIVE = {}                      # lab slug -> {'info': current-test dict, 'abort': Event, 'started': ts}
ACTIVE_LOCK = threading.Lock()   # guards ACTIVE and CURRENT
START_LOCK = threading.Lock()    # one test starts at a time
RESULTS_LOCK = threading.Lock()
last_start = [0.0]


def set_current(lab_slug, info):
    with ACTIVE_LOCK:
        if info is None: ACTIVE.pop(lab_slug, None)
        else: ACTIVE.setdefault(lab_slug, {'abort': threading.Event(), 'started': time.time()})['info'] = info
        running = [a['info'] for a in ACTIVE.values()]
        # The admin card shows the first one; the others are listed alongside.
        if running: CURRENT.write_text(json.dumps({**running[0], 'running': running}))
        else: CURRENT.unlink(missing_ok=True)
        if ACTIVE: FLAG.touch()
        else: FLAG.unlink(missing_ok=True)


def aborted(lab_slug):
    with ACTIVE_LOCK:
        entry = ACTIVE.get(lab_slug)
        return bool(entry and entry['abort'].is_set())


def memory_watchdog():
    floor = CONFIG.get('hard_floor_mb', 1536)
    while True:
        time.sleep(10)
        with ACTIVE_LOCK:
            if len(ACTIVE) < 2 or mem_available_mb() >= floor: continue
            newest = max(ACTIVE.items(), key=lambda kv: kv[1]['started'])
            if not newest[1]['abort'].is_set():
                log(f'free RAM below {floor} MB: cancelling the newest test', newest[0])
                newest[1]['abort'].set()


def customer_servers_running():
    """Customer Minecraft servers on this node (not lab tests, not retained rollback copies)."""
    out = subprocess.run(['docker', 'ps', '--filter', 'label=mc-panel.managed=true', '--format', '{{.Names}}'],
                         capture_output=True, text=True).stdout.split()
    return [n for n in out if not n.startswith('mc-lab-') and not re.search(r'-(rollback|repair|recreate)-', n)]


def wait_for_room(need_mb):
    FLAG.touch()
    while True:
        free = mem_available_mb()
        load = os.getloadavg()[0]
        with ACTIVE_LOCK: running = len(ACTIVE)
        need = need_mb if running == 0 else CONFIG.get('expected_test_mb', 3500)
        spaced = time.time() - last_start[0] >= CONFIG.get('start_spacing_s', 180)
        # Two tests use all 4 cores; with customers online, keep CPU for them (one test at a time).
        slots = 1 if customer_servers_running() else CONFIG.get('parallel', 1)
        if CUSTOMER.is_set():
            log('customer has priority; waiting'); time.sleep(60); continue
        if running < slots and (running == 0 or spaced) \
                and free >= need + CONFIG.get('reserve_mb', 2560) and load <= CONFIG.get('max_load', 3.0):
            last_start[0] = time.time()
            return
        if running == 0: log(f'waiting for room: {free} MB available, load {load:.1f}')
        FLAG.touch()
        time.sleep(30)


# --- Diagnosis ------------------------------------------------------------------------------
DIAGNOSES = [
    # Order matters: the first match wins. Patterns only look at ERROR/FATAL lines and stack traces
    # of the LAST start attempt; harmless "[main/WARN] ... Error loading class: net/minecraft/client"
    # mixin warnings appear in most working packs and must not count.
    ('curseforge_only_mods', r'Missing Mods Checker|missingmodschecker|must be downloaded manually', 'Pack needs mods that only exist on CurseForge (manual download); not installable from Modrinth alone'),
    ('forge_installer_missing', r'Failed to locate forge installer', 'The Forge version this pack pins has no installer download; not installable'),
    ('modrinth_metadata', r'Cannot deserialize Map key|not a valid representation', 'Pack metadata the installer cannot read (e.g. "neo-forge" dependency key)'),
    ('resourcepack_download', r'resourcepacks/[^ ]*\.download', 'A bundled resource pack failed to download (servers now skip resource packs)'),
    ('client_mod_on_server', r'(FATAL|ERROR).*for invalid dist DEDICATED_SERVER|NoClassDefFoundError: (org/lwjgl|net/minecraft/client|com/mojang/blaze3d|net/fabricmc/fabric/api/client)|Module org\.lwjgl not found|ClassNotFoundException: (org\.lwjgl|net\.minecraft\.client)', 'A client-only mod is shipped as server-compatible'),
    ('missing_dependency', r'which is missing!|Missing or unsupported mandatory dependencies', 'A required mod is missing on the server'),
    ('out_of_memory', r'OutOfMemoryError|exit code 137|Java heap space|"exitCode": 137', 'Ran out of RAM with the Standard heap (4 GB) - needs Pro'),
    ('java_version', r'Unsupported class file major version|UnsupportedClassVersionError|compiled by a more recent version', 'Java version mismatch for this Minecraft version'),
    ('mixin_crash', r'MixinApplyError|Mixin apply failed|InvalidInjectionException|MixinTransformerError', 'Mod conflict (mixin) during loading'),
    ('install_failed', r'Failed to (download|install)|GenericException', 'Modpack download/install failed'),
    ('mod_crash', r'Could not execute entrypoint stage|encountered an error during the|Failed to start the minecraft server|LoadingFailedException', 'A mod crashed while loading (pack bug)'),
    ('world_crash', r'Exception in server tick loop|Encountered an unexpected exception', 'Crashed after loading (server tick)'),
]
NOT_FATAL = re.compile(r'\[[^\]]*/(WARN|INFO|DEBUG)\]')
FIXED_BY_AGENT = {'client_mod_on_server', 'missing_dependency', 'resourcepack_download'}


def diagnose(text, timed_out):
    # The log often ends inside the NEXT restart after a crash; use the last attempt that failed.
    runs = text.split('[init] Running as uid')
    failed = [r for r in runs if re.search(r'Minecraft server failed|exitCode|Exception in thread "main"|Failed to start the minecraft server|Crash report saved', r)]
    last = failed[-1] if failed else text
    relevant = '\n'.join(l for l in last.splitlines() if not NOT_FATAL.search(l))
    for key, pattern, label in DIAGNOSES:
        if re.search(pattern, relevant, re.I):
            return key, label
    if timed_out:
        return 'timeout', f"Not ready within {CONFIG.get('timeout_minutes', 25)} minutes"
    return 'unknown', 'Failed without a recognised cause; read the log'


def container_logs(name, lines=4000):
    out = subprocess.run(['docker', 'logs', '--tail', str(lines), name], capture_output=True, text=True, errors='replace')
    return out.stdout + out.stderr


def container_info(name):
    out = subprocess.run(['docker', 'inspect', name], capture_output=True, text=True)
    try: return json.loads(out.stdout)[0]
    except (ValueError, IndexError): return {}


def repair_count(name):
    return int((container_info(name).get('Config', {}).get('Labels') or {}).get('mc-panel.pack-repairs', 0))

# --- One test -------------------------------------------------------------------------------
def test_pack(slug, version, port):
    heap = CONFIG.get('heap_mb', 4096)
    lab_slug = 'lab-' + re.sub(r'[^a-z0-9-]', '-', slug.lower())[:30].strip('-') + '-' + uuid.uuid4().hex[:4]
    name = 'mc-' + lab_slug
    with START_LOCK:  # one test at a time decides whether it may start
        with ACTIVE_LOCK: idle = not ACTIVE
        if idle:
            CURRENT.write_text(json.dumps({'slug': slug, 'version': version['number'], 'mc': version['mc'],
                                           'phase': 'waiting for free RAM', 'since': int(time.time())}))
        wait_for_room(CONTAINER_MB(heap))
        started = time.time()
        set_current(lab_slug, {'slug': slug, 'version': version['number'], 'mc': version['mc'],
                               'phase': 'installing / starting', 'since': int(started), 'container': name})
    try:
        return run_test(slug, version, port, heap, lab_slug, name, started)
    finally:
        set_current(lab_slug, None)


def run_test(slug, version, port, heap, lab_slug, name, started):
    record = {'slug': slug, 'version': version['number'], 'versionId': version['id'], 'mc': version['mc'],
              'loaders': version['loaders'], 'testedAt': dt.datetime.now(dt.timezone.utc).isoformat(timespec='seconds')}
    try:
        agent('POST', '/servers', {'serverId': str(uuid.uuid4()), 'slug': lab_slug, 'type': 'VANILLA',
                                    'version': version['mc'], 'port': port, 'memoryMb': heap, 'cpuCores': 2,
                                    'modpack': {'source': 'modrinth', 'slug': slug, 'versionId': version['id']}},
              timeout=900)
    except Exception as error:
        # The rulebook (shared/src/packRules.ts) refuses packs known not to run on a server.
        reason = 'unsupported' if "can't run on a server" in str(error) else 'create_failed'
        record.update(status='fail', reason=reason, detail=f'Agent refused: {error}')
        return record
    deadline = started + CONFIG.get('timeout_minutes', 25) * 60
    status, peak = 'starting', 0
    try:
        while time.time() < deadline:
            FLAG.touch()
            time.sleep(15)
            if CUSTOMER.is_set() or aborted(lab_slug):
                status = 'aborted'; break
            try: stats = agent('GET', f'/servers/{lab_slug}/stats')
            except Exception: continue
            status = stats.get('status', status)
            if status == 'deleted' and customer_priority():
                status = 'aborted'; break  # the agent removed it for a customer
            peak = max(peak, stats.get('memoryMb', 0))
            if status == 'running':
                out = agent('POST', f'/servers/{lab_slug}/command', {'command': 'list'})
                if 'players online' in str(out):
                    break
            if status in ('error', 'stopped', 'deleted'):
                # The agent's pack repair may still recreate it. It can only inspect jars in the
                # ~30 s a crash-looping container is up, and Docker's restart backoff grows, so
                # allow ~6 minutes per repair round before calling it failed.
                before = repair_count(name)
                for _ in range(4):
                    time.sleep(90)
                    if aborted(lab_slug) or agent('GET', f'/servers/{lab_slug}/stats').get('status') not in ('error', 'stopped', 'deleted') \
                            or repair_count(name) != before:
                        break
                else:
                    break
        boot = round(time.time() - started)
        if status == 'aborted':
            why = 'a customer server could use the RAM' if CUSTOMER.is_set() else 'free RAM got low with parallel tests'
            record.update(status='aborted', detail=f'Stopped so {why}; retested later')
            return record
        if status == 'running':
            time.sleep(60)  # settle, then measure
            stats = agent('GET', f'/servers/{lab_slug}/stats')
            peak = max(peak, stats.get('memoryMb', 0))
        info = container_info(name)
        logs = container_logs(name)
        # Compressed: ~1000 packs x a few MB of log would otherwise add up.
        log_file = LOGS / f'{slug}__{re.sub(r"[^A-Za-z0-9._-]", "_", version["number"])}.log.gz'
        with gzip.open(log_file, 'wt', encoding='utf-8') as fh: fh.write(logs)
        repairs = int((info.get('Config', {}).get('Labels') or {}).get('mc-panel.pack-repairs', 0))
        env = info.get('Config', {}).get('Env') or []
        fixes = [e for e in env if e.startswith(('MODRINTH_FORCE_INCLUDE_FILES=', 'MODRINTH_EXCLUDE_FILES='))]
        record.update(bootSeconds=boot, memoryMb=peak, repairs=repairs, repairEnv=fixes, log=str(log_file.name))
        loaded = [int(n) for n in re.findall(r'Loading (\d+) mods:', logs)]
        if status == 'running' and loaded and loaded[-1] < 10:
            # A pack that "boots" as little more than the loader lost its mods (an over-broad exclusion).
            record.update(status='fail', reason='mods_missing', detail=f'Booted with only {loaded[-1]} mods; the pack was not installed',
                          lastLines=logs.strip().splitlines()[-25:])
        elif status == 'running':
            record.update(status='ok', plan='pro' if peak > CONFIG.get('standard_limit_mb', 4600) else 'standard')
        else:
            key, label = diagnose(logs, time.time() >= deadline)
            record.update(status='fail', reason=key, detail=label, lastLines=logs.strip().splitlines()[-25:])
        return record
    finally:
        try: agent('DELETE', f'/servers/{lab_slug}', timeout=120)
        except Exception as error: log('cleanup failed', lab_slug, error)


# --- Summary ---------------------------------------------------------------------------------
def write_summary(results):
    rows = sorted(results.values(), key=lambda r: (r.get('status') != 'ok', r.get('reason', ''), r['slug']))
    ok = [r for r in rows if r.get('status') == 'ok']
    lines = [f'# Pack lab results ({len(ok)}/{len(rows)} boot)', '',
             f'Updated {dt.datetime.now(dt.timezone.utc).isoformat(timespec="minutes")}. Standard heap '
             f'{CONFIG.get("heap_mb", 4096)} MB, timeout {CONFIG.get("timeout_minutes", 25)} min.', '',
             '| Pack | Version | MC | Result | Boot | RAM | Repairs | Plan / cause |', '|---|---|---|---|---|---|---|---|']
    for r in rows:
        lines.append(f"| {r['slug']} | {r.get('version','')} | {r.get('mc','')} | {r.get('status')} | "
                     f"{r.get('bootSeconds','-')}s | {r.get('memoryMb','-')} MB | {r.get('repairs',0)} | "
                     f"{r.get('plan') or r.get('detail','')} |")
    causes = {}
    for r in rows:
        if r.get('status') != 'ok': causes[r.get('reason')] = causes.get(r.get('reason'), 0) + 1
    if causes:
        lines += ['', '## Failure causes', ''] + [f'- {k}: {v}' for k, v in sorted(causes.items(), key=lambda x: -x[1])]
    (DATA / 'summary.md').write_text('\n'.join(lines) + '\n')


# --- Main loop -------------------------------------------------------------------------------
def cleanup_leftovers():
    """Remove test servers left behind by an interrupted run (service restart, reboot)."""
    out = subprocess.run(['docker', 'ps', '-a', '--format', '{{.Names}}'], capture_output=True, text=True).stdout
    for name in out.split():
        if name.startswith('mc-lab-'):
            try: agent('DELETE', '/servers/' + name[len('mc-'):], timeout=120); log('removed leftover', name)
            except Exception as error: log('leftover cleanup failed', name, error)


def worker(index, items, items_lock, only, counter):
    """One test slot. Slots share the queue; each has its own port (31900, 31901, ...)."""
    port = CONFIG.get('port', 31900) + index
    retest_after = CONFIG.get('retest_days', 14) * 86400
    while True:
        with items_lock:
            item = next(items, None)
        if item is None: return
        slug, forced = item
        try:
            version = newest_version(slug)
        except Exception as error:
            log('versions failed', slug, error); continue
        if not version: continue
        key = f"{slug}@{version['id']}"
        with RESULTS_LOCK: prev = load_results().get(key)
        if prev and not only and not forced and time.time() - dt.datetime.fromisoformat(prev['testedAt']).timestamp() < retest_after:
            continue
        # A remote worker may be testing this pack right now.
        if not lab_coord.claim_specific(slug, 'wulis'): continue
        try:
            log(f'[slot {index}] testing', key, version['mc'])
            record = test_pack(slug, version, port)
        finally:
            lab_coord.release(slug, 'wulis')
        if record.get('status') == 'aborted':
            log(f'[slot {index}] aborted ({record.get("detail")}); will retest', key)
            with items_lock:  # same lock as take_retest(), which rewrites this file
                with open(RETEST, 'a') as fh: fh.write(slug + '\n')
            continue  # not a result
        with RESULTS_LOCK, lab_coord.results_lock():
            results = load_results(); results[key] = record; save_results(results)
        log(f'[slot {index}] result', key, record.get('status'), record.get('reason', ''), record.get('bootSeconds', ''), 's',
            record.get('memoryMb', ''), 'MB')
        counter[0] += 1
        time.sleep(30)


def main():
    cleanup_leftovers()
    threading.Thread(target=yield_watcher, daemon=True).start()
    threading.Thread(target=memory_watchdog, daemon=True).start()
    if WORKER: return remote_worker()
    once = '--once' in sys.argv
    only = [a for a in sys.argv[1:] if not a.startswith('--')]
    slots = max(1, int(CONFIG.get('parallel', 1)))
    while True:
        try:
            queue = only or pack_queue()
        except Exception as error:
            log('pack list failed', error); time.sleep(600); continue
        items, items_lock, counter = with_retests(queue), threading.Lock(), [0]
        threads = [threading.Thread(target=worker, args=(i, items, items_lock, only, counter), daemon=True) for i in range(slots)]
        for t in threads: t.start()
        for t in threads: t.join()
        if once or only: return
        log(f'queue done ({counter[0]} tested); next refresh in {CONFIG.get("refresh_hours", 12)} h')
        time.sleep(CONFIG.get('refresh_hours', 12) * 3600)


if __name__ == '__main__':
    main()
