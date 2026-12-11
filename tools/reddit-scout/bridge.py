"""Token-authenticated Tailscale bridge; no Reddit write capability."""
import hmac
import json
import os
import re
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import urlparse, parse_qs
import scout
import reader_fleet
from reddit_collect import SEARCHES

TOKEN = os.environ.get('SCOUT_BRIDGE_TOKEN', '')
HOST = os.environ.get('SCOUT_BRIDGE_HOST', '100.64.0.10')

def learning(db):
    """What the research has learned: lane outcomes and the best/worst queries."""
    lanes = {}
    for row in db.execute("""SELECT lane, count(*) found, sum(status IN ('needs_rules_check','needs_source_check','review')) open,
            sum(status='responded') answered, sum(status='dismissed') dismissed, sum(status='excluded') excluded
            FROM posts WHERE lane<>'' GROUP BY lane"""):
        lanes[row['lane']] = {k: row[k] or 0 for k in ['found', 'open', 'answered', 'dismissed', 'excluded']}
    try: runs = json.loads(scout.setting(db, 'query_runs', '{}'))
    except ValueError: runs = {}
    outcome = {row['query']: dict(row) for row in db.execute("""SELECT query, count(*) found,
            sum(status IN ('needs_rules_check','needs_source_check','review','responded')) useful, sum(status='dismissed') dismissed
            FROM posts WHERE query<>'' GROUP BY query""")}
    queries = [{'query': q, 'lane': r.get('lane', ''), 'engine': r.get('engine', ''), 'runs': r.get('runs', 0),
                'fresh': r.get('fresh', 0), 'useful': (outcome.get(q) or {}).get('useful') or 0,
                'dismissed': (outcome.get(q) or {}).get('dismissed') or 0, 'lastRun': r.get('last_run', 0)} for q, r in runs.items()]
    queries.sort(key=lambda q: (-q['useful'], -q['fresh'], q['dismissed']))
    try: anchors = len(json.loads(scout.setting(db, 'reddit_id_anchors', '{}')))
    except ValueError: anchors = 0
    return {'lanes': lanes, 'queries': queries[:12], 'followups': json.loads(scout.setting(db, 'research_followups', '[]') or '[]'),
            'plannerNote': scout.setting(db, 'ai_plan_note', ''), 'learnedDateAnchors': anchors}


LAB = os.path.expanduser('~/cubealp-packlab/data')


def packlab_status():
    """Read-only view of the pack lab's files for the admin overview."""
    def read(name, default):
        try:
            with open(os.path.join(LAB, name), encoding='utf-8') as fh: return json.load(fh)
        except (OSError, ValueError): return default
    results = list(read('results.json', {}).values())
    results.sort(key=lambda r: r.get('testedAt', ''), reverse=True)
    # versionId lets the panel's modpack search default to the exact version the lab verified.
    keep = ['slug', 'version', 'versionId', 'mc', 'loaders', 'status', 'reason', 'detail', 'bootSeconds', 'memoryMb', 'repairs', 'plan', 'testedAt']
    causes = {}
    for r in results:
        if r.get('status') != 'ok': causes[r.get('reason') or 'unknown'] = causes.get(r.get('reason') or 'unknown', 0) + 1
    return {'current': read('current.json', None), 'tested': len(results),
            'ok': sum(r.get('status') == 'ok' for r in results), 'causes': causes,
            'results': [{k: r.get(k) for k in keep} for r in results[:1200]]}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args): pass

    def send(self, code, data):
        raw = json.dumps(data).encode()
        self.send_response(code)
        for key, value in [('Content-Type','application/json'),('Cache-Control','no-store'),('Content-Length',str(len(raw)))]: self.send_header(key,value)
        self.end_headers()
        self.wfile.write(raw)

    def authorized(self):
        self.connection.settimeout(5)
        if not TOKEN or not hmac.compare_digest(self.headers.get('Authorization',''), 'Bearer '+TOKEN):
            self.send(401, {'error':'unauthorized'}); return False
        return True

    def do_GET(self):
        if not self.authorized(): return
        path = urlparse(self.path)
        db = scout.db_open()
        try:
            if path.path == '/overview':
                self.send(200, {'status':scout.setting(db,'status','Not run yet'),
                  'counts':dict(db.execute('SELECT status,count(*) FROM posts GROUP BY status').fetchall()) | {
                      'awaiting_screening':db.execute("SELECT count(*) FROM posts WHERE status='new' OR (status='needs_source_check' AND score=0)").fetchone()[0],
                      'source_checks':db.execute("SELECT count(*) FROM posts WHERE status='needs_source_check' AND score>=?",(scout.CONFIG['minimum_score'],)).fetchone()[0]},
                  'model':scout.CONFIG['model'],'subreddits':scout.CONFIG['subreddits'],'queries':list(dict.fromkeys(scout.CONFIG['queries']+[q for lane in scout.CONFIG.get('research_lanes',{}).values() for q in lane])),
                  'limits':{'modelCalls':scout.CONFIG['max_model_calls'],'searches':6 if scout.CONFIG.get('discovery_mode')=='server_web' else scout.CONFIG['queries_per_run'],'feeds':0 if scout.CONFIG.get('discovery_mode')=='server_web' else scout.CONFIG['subreddits_per_run'],'maxAgeDays':scout.CONFIG['max_age_days']},
                  'updatedUtc':max(scout.setting(db,'last_run_utc',''),scout.setting(db,'last_web_run_utc','')),
                  'sourceConfigured':scout.CONFIG.get('discovery_mode') in ['codex_web','server_web'] or all(os.environ.get(k) for k in ['REDDIT_CLIENT_ID','REDDIT_REFRESH_TOKEN','REDDIT_USER_AGENT']),
                  'discoveryMode':scout.CONFIG.get('discovery_mode','reddit_oauth'),
                  'lastWebRunUtc':scout.setting(db,'last_web_run_utc',''),
                  'approvedCommunities':list(scout.CONFIG.get('approved_rule_hashes',{})),
                  'researchStatus':json.loads(scout.setting(db,'research_status','{}')),
                  'redditHtml':{'search_urls': SEARCHES, **json.loads(scout.setting(db,'reddit_html_status','{}'))},
                  'readerFleet':reader_fleet.status(),
                  'learning':learning(db),
                  'aiStatus':scout.setting(db,'ai_status',''),
                  'worker':{'server_web':'wulis · autonomous web research + local Ollama','codex_web':'wulis · local AI + Codex web discovery'}.get(scout.CONFIG.get('discovery_mode'),'wulis · hourly systemd timer'),'postingEnabled':False})
            elif path.path == '/packlab':
                self.send(200, packlab_status())
            elif path.path == '/posts':
                query = parse_qs(path.query)
                view = query.get('view',['queue'])[0]
                clauses, values = [], []
                if view == 'queue':
                    # Time-sensitive requests: max_age_days. Evergreen partner/editorial/listing channels: 45 days.
                    clauses.append("((status IN ('review','needs_rules_check') AND created>=?) OR (status='needs_source_check' AND score>=? AND discovered>=CASE WHEN opportunity_type IN ('partner','creator','editorial','listing') THEN ? ELSE ? END))")
                    values.extend([scout.NOW()-scout.CONFIG['max_age_days']*86400,scout.CONFIG['minimum_score'],scout.NOW()-45*86400,scout.NOW()-scout.CONFIG['max_age_days']*86400])
                elif view=='new':
                    clauses.append("(status='new' OR (status='needs_source_check' AND score=0))")
                elif view in ['responded','dismissed','excluded','duplicate','expired','new']:
                    clauses.append('status=?'); values.append(view)
                elif view != 'all': self.send(400,{'error':'Invalid view'}); return
                search = query.get('q',[''])[0][:200]
                if search: clauses.append('(id=? OR title LIKE ? OR body LIKE ?)'); values.extend([search,'%'+search+'%','%'+search+'%'])
                where = ' WHERE '+' AND '.join(clauses) if clauses else ''
                try: offset = max(0,min(10000,int(query.get('offset',['0'])[0])))
                except ValueError: self.send(400,{'error':'Invalid offset'}); return
                total = db.execute('SELECT count(*) FROM posts'+where,values).fetchone()[0]
                rows = db.execute('SELECT id,url,subreddit,title,substr(body,1,1200) AS body,created,status,reason,score,category,draft,platform,opportunity_type,next_action,intent,evidence_quote,compat,uncertainty,date_source,query,lane,model_note,(SELECT source_kind FROM evidence WHERE post_id=posts.id) AS source_kind,(SELECT verified_at FROM evidence WHERE post_id=posts.id) AS verified_at FROM posts'+where+" ORDER BY CASE WHEN platform='reddit' THEN 0 ELSE 1 END,score DESC,created DESC,discovered DESC LIMIT 30 OFFSET ?",values+[offset]).fetchall()
                posts = []
                for row in rows:
                    post = dict(row)
                    try: post['thread_check'] = json.loads(scout.setting(db,'reddit_thread:'+post['id'],'null'))
                    except ValueError: post['thread_check'] = None
                    posts.append(post)
                self.send(200,{'posts':posts,'total':total,'offset':offset})
            else: self.send(404,{'error':'not found'})
        finally: db.close()

    def do_POST(self):
        if not self.authorized(): return
        match = re.fullmatch(r'/posts/([a-z0-9]{4,12})/status',self.path)
        if not match: self.send(404,{'error':'not found'}); return
        try:
            length = int(self.headers.get('Content-Length','0'))
            if not 0 < length <= 2048: raise ValueError()
            status = json.loads(self.rfile.read(length)).get('status')
            if status not in ['responded','dismissed']: raise ValueError()
        except (ValueError,TypeError,AttributeError): self.send(400,{'error':'Invalid status payload'}); return
        db = scout.db_open()
        try:
            post = db.execute('SELECT * FROM posts WHERE id=?',(match[1],)).fetchone()
            if not post: self.send(404,{'error':'Post not found'}); return
            db.execute('UPDATE posts SET status=?,draft=NULL WHERE id=?',(status,match[1]))
            if status == 'responded':
                db.execute("UPDATE posts SET status='duplicate',draft=NULL,reason='Related post already answered' WHERE id<>? AND status IN ('new','review','needs_rules_check') AND ((author_key<>'' AND author_key=?) OR parent=? OR id=?)",(match[1],post['author_key'],match[1],post['parent']))
            db.commit(); scout.render(db)
            self.send(200,{'ok':True})
        finally: db.close()

if __name__ == '__main__':
    if len(TOKEN)<40: raise SystemExit('SCOUT_BRIDGE_TOKEN must have at least 40 characters')
    if HOST in ['0.0.0.0','::']: raise SystemExit('Public wildcard binds forbidden')
    HTTPServer((HOST,8788),Handler).serve_forever()
