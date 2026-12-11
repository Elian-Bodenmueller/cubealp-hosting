"""SSH forced-command coordinator. No listener, shell commands or browser credentials."""
import contextlib
import fcntl
import hashlib
import json
import os
from pathlib import Path
import secrets
import sqlite3
import sys
import time

ROOT = Path(__file__).resolve().parent
DATA = ROOT / 'data'
NODES = ('elianpc', 'elian')
QUERIES = [
    ('Minecraft','server+host'), ('MinecraftServer','hosting'),
    ('ModdedMinecraft','server'), ('ModdedMC','server'), ('cobblemon','server'),
    ('allthemods','server+host'), ('fabricmc','server+help'), ('aternos','modpack')]
URLS = [f'https://www.reddit.com/r/{sub}/search/?q={query}&sort=new&t=week' for sub,query in QUERIES]
LEASE_SECONDS = 120


def connect():
    DATA.mkdir(exist_ok=True)
    db = sqlite3.connect(DATA/'reader-fleet.sqlite3', timeout=10)
    db.row_factory = sqlite3.Row
    db.executescript('''
      CREATE TABLE IF NOT EXISTS nodes(id TEXT PRIMARY KEY,seen INTEGER,ready INTEGER,status TEXT);
      CREATE TABLE IF NOT EXISTS jobs(id INTEGER PRIMARY KEY,url TEXT,completed INTEGER DEFAULT 0,
        due INTEGER DEFAULT 0,pending TEXT DEFAULT '[]');
      CREATE TABLE IF NOT EXISTS control(id INTEGER PRIMARY KEY CHECK(id=1),paused TEXT DEFAULT '',
        owner TEXT DEFAULT '',token TEXT DEFAULT '',expires INTEGER DEFAULT 0,job INTEGER DEFAULT -1);
      INSERT OR IGNORE INTO control(id) VALUES(1);
      CREATE TABLE IF NOT EXISTS seen(id TEXT PRIMARY KEY,checked INTEGER);
      CREATE TABLE IF NOT EXISTS inbox(id INTEGER PRIMARY KEY,node TEXT,payload TEXT,done INTEGER DEFAULT 0);
    ''')
    for i,url in enumerate(URLS): db.execute('INSERT OR IGNORE INTO jobs(id,url) VALUES(?,?)',(i,url))
    db.commit()
    return db


def status():
    try: return _status()
    except (sqlite3.Error,OSError):
        return {'nodes':[],'paused':'Reader status unavailable; existing queue is unaffected','active':'','pendingImports':0}


def _status():
    if not (DATA/'reader-fleet.sqlite3').exists(): return {'nodes':[],'paused':'','active':'','pendingImports':0}
    with sqlite3.connect(f'file:{DATA / "reader-fleet.sqlite3"}?mode=ro',uri=True,timeout=3) as db:
        db.row_factory=sqlite3.Row
        control=dict(db.execute('SELECT paused,owner,expires FROM control').fetchone())
        now=int(time.time())
        return {'nodes':[dict(r,online=now-r['seen']<90) for r in db.execute('SELECT * FROM nodes')],
          'paused':control['paused'],'active':control['owner'] if control['expires']>now else '',
          'pendingImports':db.execute('SELECT count(*) FROM inbox WHERE done=0').fetchone()[0],
          'searches':[dict(r) for r in db.execute('SELECT url,completed,due FROM jobs ORDER BY id')]}


def drain(locked=False):
    """Same research lock as other ingestion; also called by the existing research timer."""
    if not (DATA/'reader-fleet.sqlite3').exists(): return
    with contextlib.ExitStack() as stack:
        if not locked:
            lock=stack.enter_context(open(DATA/'research.lock','a'))
            try: fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
            except BlockingIOError: return
        db=connect()
        try:
            pending=db.execute('SELECT * FROM inbox WHERE done=0 ORDER BY id LIMIT 3').fetchall()
            if not pending: return
            import scout
            import reddit_collect
            scoutdb=scout.db_open()
            try:
                backups=sorted(DATA.glob('scout-before-fleet-*.sqlite3'))
                if not backups or time.time()-backups[-1].stat().st_mtime>=3600:
                    with sqlite3.connect(DATA/f'scout-before-fleet-{time.time_ns()}.sqlite3') as backup: scoutdb.backup(backup)
                    for old in backups[:-5]: old.unlink()  # only this worker's managed hourly backups
                for row in pending:
                    result=json.loads(row['payload'])
                    for post in result['posts']:
                        reddit_collect.store(scoutdb,post,result['url'])
                        current=scoutdb.execute('SELECT * FROM posts WHERE id=?',(post['id'],)).fetchone()
                        if current and current['status']=='new':
                            # Deterministic qualification keeps real captures visible even while
                            # resource guards correctly pause the optional local AI model.
                            judgement=scout.assess(scoutdb,current)
                            explanation=current['reason'] if judgement['score']>=scout.CONFIG['minimum_score'] else ''
                            scout.finish(scoutdb,current,judgement,None,explanation)
                    db.execute('UPDATE inbox SET done=1 WHERE id=?',(row['id'],))
                    db.commit()
                # Retain a small audit window, rather than duplicating thread bodies forever.
                db.execute('DELETE FROM inbox WHERE done=1 AND id NOT IN (SELECT id FROM inbox WHERE done=1 ORDER BY id DESC LIMIT 16)')
                db.commit()
            finally: scoutdb.close()
        finally: db.close()


def handle(node, request):
    if node not in NODES: raise ValueError('Unknown reader')
    op=request.get('op')
    if op not in ('heartbeat','claim','renew','complete','pause','resume','status'): raise ValueError('Unknown operation')
    now=int(time.time())
    db=connect()
    try:
        db.execute('BEGIN IMMEDIATE')
        c=db.execute('SELECT * FROM control').fetchone()
        if op in ('heartbeat','claim'):
            ready=request.get('ready') is True
            phase=str(request.get('status',''))[:160]
            db.execute('INSERT INTO nodes VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET seen=excluded.seen,ready=excluded.ready,status=excluded.status',
                       (node,now,int(ready),phase))
        token=str(request.get('token',''))
        valid=c['owner']==node and c['expires']>now and token and secrets.compare_digest(c['token'],hashlib.sha256(token.encode()).hexdigest())
        if op=='pause':
            if not valid: raise ValueError('Lease no longer valid')
            reason=str(request.get('reason','Access challenge; owner review required'))[:200]
            db.execute("UPDATE control SET paused=?,owner='',token='',expires=0 WHERE id=1",(reason,))
            answer={'paused':True}
        elif op=='resume':
            # Explicit owner CLI action only. Workers never send this automatically.
            db.execute("UPDATE control SET paused='' WHERE id=1")
            answer={'resumed':True}
        elif op=='renew':
            if not valid or c['paused']: raise ValueError('Lease no longer valid')
            db.execute('UPDATE control SET expires=? WHERE id=1',(now+LEASE_SECONDS,))
            db.execute('UPDATE nodes SET seen=?,status=? WHERE id=?',(now,'reading',node))
            answer={'renewed':True,'seconds':LEASE_SECONDS}
        elif op=='claim':
            primary=db.execute("SELECT * FROM nodes WHERE id='elianpc'").fetchone()
            if c['paused']: answer={'paused':c['paused']}
            elif not request.get('ready'): answer={'waiting':'reader not ready'}
            elif c['expires']>now: answer={'waiting':'another lease is active'}
            elif node=='elian' and primary and primary['ready'] and now-primary['seen']<90:
                answer={'waiting':'ElianPC is preferred and available'}
            else:
                job=db.execute('SELECT * FROM jobs WHERE due<=? ORDER BY due,id LIMIT 1',(now,)).fetchone()
                if not job: answer={'waiting':'all searches checked recently'}
                else:
                    secret=secrets.token_urlsafe(32)
                    db.execute('UPDATE control SET owner=?,token=?,expires=?,job=? WHERE id=1',
                        (node,hashlib.sha256(secret.encode()).hexdigest(),now+LEASE_SECONDS,job['id']))
                    seen=[r[0] for r in db.execute('SELECT id FROM seen WHERE checked>?',(now-21600,))]
                    answer={'token':secret,'seconds':LEASE_SECONDS,'job':{'id':job['id'],'url':job['url'],
                        'cutoff':job['completed'] or now-7*86400,'initial':not bool(job['completed']),
                        'pending':json.loads(job['pending']),'seen':seen[-5000:]}}
        elif op=='complete':
            if not valid or c['paused']: raise ValueError('Lease no longer valid')
            result=request.get('result',{})
            job=db.execute('SELECT * FROM jobs WHERE id=?',(c['job'],)).fetchone()
            if result.get('url')!=job['url']: raise ValueError('Wrong job URL')
            import reddit_html
            cards=result.get('cards',[])
            posts=result.get('posts',[])
            if not isinstance(cards,list) or len(cards)>500 or not isinstance(posts,list) or len(posts)>4: raise ValueError('Capture bound exceeded')
            allowed={card.get('id') for card in cards+json.loads(job['pending']) if isinstance(card,dict)}
            cleaned=[]
            for post in posts:
                identity=reddit_html.identity(str(post.get('url','')))
                if not identity or identity['id']!=post.get('id') or identity['id'] not in allowed: raise ValueError('Unobserved thread')
                if identity['subreddit'].lower()!=QUERIES[job['id']][0].lower(): raise ValueError('Wrong community')
                created=post.get('created_utc',0)
                if type(created) is not int or not now-8*86400<=created<=now+300: raise ValueError('Invalid publication date')
                clean=dict(identity,title=str(post.get('title',''))[:300],selftext=str(post.get('selftext',''))[:5000],
                    author=str(post.get('author',''))[:40],created_utc=created,
                    locked=post.get('locked') is True,archived=post.get('archived') is True,
                    removed_by_category=post.get('removed_by_category') is True,comments=[],comment_count=0,comments_complete=False)
                for comment in post.get('comments',[])[:40]:
                    clean['comments'].append({'op':comment.get('op') is True,'bot':comment.get('bot') is True,'text':str(comment.get('text',''))[:1200]})
                clean['comment_count']=len(clean['comments'])
                cleaned.append(clean)
                db.execute('INSERT OR REPLACE INTO seen VALUES(?,?)',(identity['id'],now))
            recent={r[0] for r in db.execute('SELECT id FROM seen WHERE checked>?',(now-21600,))}
            pending={}
            for card in json.loads(job['pending'])+cards:
                identity=reddit_html.identity(str(card.get('url','')))
                created=card.get('created_utc',0)
                if identity and identity['subreddit'].lower()==QUERIES[job['id']][0].lower() and identity['id'] not in recent and type(created) is int and now-7*86400<=created<=now+300:
                    pending[identity['id']]=dict(identity,title=str(card.get('title',''))[:300],created_utc=created)
            pending=list(pending.values())[:500]
            complete=result.get('coverage_complete') is True
            # Starting time, not finish time: posts arriving during a scan remain in the overlap.
            started=result.get('started',0)
            completed=started if complete and type(started) is int and now-1200<=started<=now else job['completed']
            db.execute('UPDATE jobs SET completed=?,due=?,pending=? WHERE id=?',
                (completed,now+(60 if pending else 900),json.dumps(pending),job['id']))
            if cleaned: db.execute('INSERT INTO inbox(node,payload) VALUES(?,?)',(node,json.dumps({'url':job['url'],'posts':cleaned})))
            db.execute("UPDATE control SET owner='',token='',expires=0 WHERE id=1")
            db.execute('UPDATE nodes SET status=? WHERE id=?',(f"captured {len(cleaned)} threads; {len(cards)} cards; coverage {'complete' if complete else 'incomplete'}",node))
            db.execute('DELETE FROM seen WHERE checked<?',(now-14*86400,))
            answer={'accepted':len(cleaned),'pending':len(pending),'coverage_complete':complete}
        else: answer={'ok':True,'paused':c['paused']}
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally: db.close()
    try: drain()
    except Exception: answer['importPending']=True  # accepted captures remain durably queued
    return answer


if __name__=='__main__':
    os.umask(0o077)
    try:
        if os.environ.get('SSH_ORIGINAL_COMMAND')!='cubealp-reader-v1': raise ValueError('Only the reader protocol is permitted')
        raw=sys.stdin.buffer.read(1_000_001)
        if len(raw)>1_000_000: raise ValueError('Request too large')
        request=json.loads(raw)
        if not isinstance(request,dict): raise ValueError('Expected JSON request')
        print(json.dumps(handle(sys.argv[1],request)))
    except Exception as error:
        print(json.dumps({'error':str(error)[:200] if isinstance(error,ValueError) else type(error).__name__}))
        sys.exit(1)
