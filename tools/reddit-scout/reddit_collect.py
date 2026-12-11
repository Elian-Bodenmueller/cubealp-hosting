"""Search -> open thread -> inspect OP/comments -> human-review opportunity queue."""
import hashlib
import json
from pathlib import Path
import re
import subprocess
import time
import opportunity as opp
import reddit_html as parser
import scout

SEARCHES = [
    'https://www.reddit.com/r/MinecraftServer/search/?q=host&sort=new&t=week',
    'https://www.reddit.com/r/Minecraft/search/?q=server+host&sort=new&t=week',
    'https://www.reddit.com/r/cobblemon/search/?q=server&sort=new&t=week',
    'https://www.reddit.com/r/ModdedMinecraft/search/?q=server&sort=new&t=week',
    'https://www.reddit.com/r/allthemods/search/?q=server+host&sort=new&t=week',
    'https://www.reddit.com/r/aternos/new/',
]
OPEN = ('new','needs_source_check','needs_rules_check','review')


def resource_guard():
    def fresh(path): return path.exists() and time.time()-path.stat().st_mtime < 1800
    if fresh(scout.CUSTOMER_FLAG):
        return 'Deferred: a customer server needs resources'
    # The pack lab flag always pauses the 3 GB AI model. The capped 512 MB browser
    # can run alongside it only with an extra browser-sized reserve beyond the RAM floor.
    reserve_mb = scout.CONFIG['min_available_memory_mb'] + (512 if fresh(scout.PACKLAB_FLAG) else 0)
    available = next((int(l.split()[1]) for l in Path('/proc/meminfo').read_text().splitlines() if l.startswith('MemAvailable:')), 0)
    import os
    if available < reserve_mb * 1024 or os.getloadavg()[0] > scout.CONFIG['max_load']:
        return 'Deferred: host resource guard'
    return ''


def fetch(urls):
    """Browser has its own capped cgroup; never fits Chromium inside the 128 MB researcher."""
    guard = resource_guard()
    if guard: return [{'state':'deferred','error':guard}]
    command = ['docker','run','--rm','--init','--name=cubealp-reddit-browser','--interactive',
               '--memory=512m','--memory-swap=512m','--cpus=0.25','--pids-limit=128',
               '--read-only','--cap-drop=ALL','--security-opt=no-new-privileges',
               '--security-opt=seccomp=' + str(scout.ROOT / 'browser-seccomp.json'),
               '--tmpfs=/tmp:rw,nosuid,nodev,size=128m','--shm-size=128m',
               '-v',str(Path.home()/'.cache/ms-playwright')+':/browsers:ro',
               '-v',str(scout.ROOT/'reddit_browser.py')+':/app/reddit_browser.py:ro',
               '-v',str(scout.ROOT/'reddit_html.py')+':/app/reddit_html.py:ro',
               '--pull=never','cubealp-reddit-browser:1.64.1']
    try:
        process = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        deadline, pending_input = time.monotonic()+165, json.dumps(urls)
        while True:
            try:
                output, errors = process.communicate(input=pending_input, timeout=2)
                break
            except subprocess.TimeoutExpired:
                pending_input = None
                guard = resource_guard()
                if guard or time.monotonic() >= deadline:
                    subprocess.run(['docker','stop','--time=3','cubealp-reddit-browser'], capture_output=True, timeout=15)
                    try: process.communicate(timeout=10)
                    except subprocess.TimeoutExpired:
                        process.kill(); process.communicate()
                    return [{'state':'deferred' if guard else 'error','error':guard or 'Browser time budget exceeded'}]
        if process.returncode:
            return [{'state':'error','error': 'Browser process failed: ' + errors[-500:]}]
        return json.loads(output)
    except (OSError,ValueError):
        return [{'state':'error','error':'Browser runtime failed'}]


def store(db, post, query):
    """Owner decisions are terminal. Full thread text replaces search snippets, never vice versa."""
    pid = post['id']
    existing = db.execute('SELECT * FROM posts WHERE id=?', (pid,)).fetchone()
    if existing and existing['status'] not in OPEN: return False
    decision, reason = parser.assessment(post)
    if not post['created_utc'] or post['created_utc'] > scout.NOW()+300 or scout.NOW() - post['created_utc'] > scout.CONFIG['max_age_days'] * 86400:
        decision, reason = 'not_suitable', 'Publication date missing or outside freshness window'
    post.update(date_source='reddit_thread_html', query=query, lane='demand')
    if existing is None: scout.ingest(db, post)
    current = db.execute('SELECT * FROM posts WHERE id=?', (pid,)).fetchone()
    if current['status'] not in OPEN:
        decision, reason = 'not_suitable', current['reason'] or reason
    check = {'checked_at':scout.NOW(), 'assessment':decision, 'reason':reason,
             'comments_seen':len(post['comments']), 'comment_count':post['comment_count'],
             'comments_complete':post['comments_complete'], 'rules_verified':False,
             'comments':[{'op':c['op'],'bot':c['bot'],'text':c['text']} for c in post['comments'][:12]]}
    scout.save(db, 'reddit_thread:' + pid, json.dumps(check))
    if current['status'] in OPEN:
        status = 'excluded' if decision == 'not_suitable' else 'new'
        db.execute('''UPDATE posts SET title=?,body=?,created=?,date_source='reddit_thread_html',
            status=?,reason=?,draft=NULL,score=0,author_key=?,uncertainty=?,query=CASE WHEN query='' THEN ? ELSE query END
            WHERE id=? AND status IN ('new','needs_source_check','needs_rules_check','review')''',
            (post['title'],post['selftext'],post['created_utc'],status,reason,
             hashlib.sha256(post['author'].encode()).hexdigest() if post['author'] else '',
             'Visible comments checked; some replies may be unloaded. Community rules require review.',query,pid))
    db.execute('INSERT OR REPLACE INTO evidence VALUES(?,?,?,?,?)',
               (pid,post['url'],scout.NOW(),'reddit_thread_html','second'))
    db.commit()
    return existing is None


def collect(db):
    state = {'checked_at':scout.NOW(),'search_urls':SEARCHES,'pages':[], 'results':0,'threads':0,'added':0}
    guard = resource_guard()
    until = int(scout.setting(db, 'reddit_browser_backoff', '0'))
    if guard or until > scout.NOW():
        try:
            previous = json.loads(scout.setting(db,'reddit_html_status','{}'))
            state['pages'] = previous.get('pages',[])
            state['checked_at'] = previous.get('checked_at',state['checked_at'])
        except ValueError: pass
        state['status'] = guard or 'Reddit access unavailable; backing off until ' + str(until)
        return state
    # Keep every discovered card until inspected/expired: incremental scrolling must not lose
    # the remainder of a deep initial scan just because only eight threads fit this cycle.
    try: candidates = json.loads(scout.setting(db,'reddit_html_pending','{}'))
    except ValueError: candidates = {}
    cutoff = scout.NOW()-scout.CONFIG['max_age_days']*86400
    candidates = {pid:item for pid,item in candidates.items()
                  if item.get('created_utc') or item.get('discovered',0) > cutoff}
    for pid in list(candidates):
        item = candidates[pid]
        if item.get('created_utc',0) and item['created_utc'] < cutoff: del candidates[pid]
    try: coverage = json.loads(scout.setting(db,'reddit_html_coverage','{}'))
    except ValueError: coverage = {}
    # Unvisited/incomplete sources go first, so an initial deep scan cannot starve later searches.
    ordered = sorted(SEARCHES,key=lambda url: coverage.get(url,{}).get('attempted_at',0))
    search_pages = fetch([{'url':url,'initial':not coverage.get(url,{}).get('completed_at'),
                          'cutoff':coverage.get(url,{}).get('completed_at',scout.NOW()-scout.CONFIG['max_age_days']*86400)} for url in ordered])
    for page in search_pages:
        summary = {k:v for k,v in page.items() if k not in ('html','cards')}
        if page.get('url'):
            checkpoint = coverage.setdefault(page['url'],{})
            checkpoint['attempted_at'] = state['checked_at']
            if page.get('coverage_complete'): checkpoint['completed_at'] = state['checked_at']
        if page.get('state') == 'ok':
            hits = page.get('cards') or parser.search_results(page['html'])
            # Feed pages use shreddit-post rather than the search title anchors.
            if not hits:
                root = parser.Document(page['html']).root
                for node in root.walk():
                    if node.tag == 'shreddit-post' and (item := parser.identity(node.attrs.get('permalink',''))):
                        item.update(title=node.attrs.get('post-title',''),created_utc=parser.timestamp(node.attrs.get('created-timestamp','')))
                        hits.append(item)
            summary['results'] = len(hits)
            if not hits: summary.update(state='unverified',error='No result cards rendered; empty search and blocked shell cannot be distinguished')
            for item in hits:
                item['query'] = page['url']
                item['discovered'] = scout.NOW()
                candidates[item['id']] = item
            state['results'] += len(hits)
        state['pages'].append(summary)
    scout.save(db,'reddit_html_coverage',json.dumps(coverage))
    scout.save(db,'reddit_html_pending',json.dumps(candidates))
    unavailable = any(p.get('state') in ('blocked','error','unverified') for p in state['pages'])
    if unavailable:
        # Do not hammer a blocked page every 15 minutes or try alternate identities/IPs.
        scout.save(db,'reddit_browser_backoff',scout.NOW()+6*3600)
    # Also inspect candidates from the existing broader search engine workflow.
    for row in db.execute("SELECT * FROM posts WHERE platform='reddit' AND status IN ('new','needs_source_check','needs_rules_check','review') AND created>? ORDER BY score DESC LIMIT 24", (scout.NOW()-scout.CONFIG['max_age_days']*86400,)):
        candidates.setdefault(row['id'],dict(row))
    selected = []
    for item in list(candidates.values()):
        if not parser.identity(item['url']) or opp.community_problem(item['subreddit']):
            candidates.pop(item['id'],None); continue
        known = db.execute('SELECT status FROM posts WHERE id=?',(item['id'],)).fetchone()
        if known and known['status'] not in OPEN:
            candidates.pop(item['id'],None); continue
        check = scout.setting(db,'reddit_thread:'+item['id'],'')
        if check and json.loads(check).get('checked_at',0) > scout.NOW()-6*3600:
            candidates.pop(item['id'],None); continue
        if item.get('created_utc',item.get('created',0)) and item.get('created_utc',item.get('created',0)) < scout.NOW()-scout.CONFIG['max_age_days']*86400: continue
        selected.append(item)
    selected.sort(key=lambda p: opp.detect_intent(p.get('title',''),p.get('body',''))[0] not in ('purchase','switching'))
    # A blocked search endpoint means stop this batch; don't probe thread endpoints in response.
    if not any(p.get('state') == 'blocked' for p in state['pages']) and selected and not resource_guard():
        chosen = {p['url']:p for p in selected[:8]}
        for page in fetch(list(chosen)):
            summary = {k:v for k,v in page.items() if k != 'html'}
            if page.get('state') == 'ok':
                try:
                    post = parser.thread(page['html'],page['url'])
                    state['added'] += store(db,post,chosen[page['url']].get('query',''))
                    state['threads'] += 1
                    candidates.pop(post['id'],None)
                except ValueError as error: summary.update(state='unverified',error=str(error))
            if summary.get('state') in ('blocked','error','unverified'):
                scout.save(db,'reddit_browser_backoff',scout.NOW()+6*3600)
            state['pages'].append(summary)
    scout.save(db,'reddit_html_pending',json.dumps(candidates))
    state['pending_threads'] = len(candidates)
    complete = sum(bool(p.get('coverage_complete')) for p in state['pages'])
    state['status'] = f"{state['results']} search results, {state['threads']} threads inspected, {len(candidates)} awaiting inspection; {complete}/{len(SEARCHES)} searches reached their coverage boundary. Human review required."
    return state


if __name__ == '__main__':
    import fcntl
    with open(scout.DATA / 'research.lock','w') as lock:
        try: fcntl.flock(lock,fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError: raise SystemExit('Research is already running; try after it finishes')
        db = scout.db_open()
        state = collect(db)
        scout.save(db,'reddit_html_status',json.dumps(state))
        print(json.dumps(state))
        db.close()
