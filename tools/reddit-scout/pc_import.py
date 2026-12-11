"""Import a bounded physical-browser capture bundle into the existing review queue."""
import fcntl
import hashlib
import json
from pathlib import Path
import re
import sqlite3
import sys
import reddit_html
import scout


def author_body(snapshot, title):
    text=str(snapshot.get('Text',''))[:120000]
    match=re.search(r'(?m)^u/([A-Za-z0-9_-]+)\s*$',text)
    start=text.find('\n'+title+'\n',match.end() if match else 0)
    if start<0: return '', '', text
    body=text[start+len(title)+2:]
    stops=[m.start() for pattern in [r'\n\ufffc\n\d+\n',r'\nAdvertisement:',r'\nKommentarbereich']
           if (m:=re.search(pattern,body))]
    if not stops: return '', '', text
    return body[:min(stops)].strip()[:5000],match[1] if match else '',text


def import_bundle(path):
    if path.stat().st_size>8_000_000: raise ValueError('Capture bundle too large')
    bundle=json.loads(path.read_text(encoding='utf-8-sig'))
    captures=bundle.get('captures',[])
    if not isinstance(captures,list) or len(captures)>100: raise ValueError('Expected at most 100 captured threads')
    db=scout.db_open()
    with sqlite3.connect(scout.DATA/f'scout-before-pc-import-{scout.NOW()}.sqlite3') as backup: db.backup(backup)
    counts={'captured':len(captures),'imported':0,'excluded':0,'preserved':0,'unverified':0}
    for capture in captures:
        meta=capture.get('meta',{});snapshot=capture.get('snapshot',{})
        identity=reddit_html.identity(str(snapshot.get('Url','')))
        title=str(meta.get('title',''))[:300]
        if not identity or not title: counts['unverified']+=1;continue
        body,author,visible=author_body(snapshot,title)
        if not body or re.search(r'prove your humanity|verify you are human|blocked by network security',visible,re.I):
            counts['unverified']+=1;continue
        existing=db.execute('SELECT * FROM posts WHERE id=?',(identity['id'],)).fetchone()
        if existing and existing['status'] in ('responded','dismissed','duplicate','excluded','expired'):
            counts['preserved']+=1;continue
        observed=int(snapshot.get('At',0));age=int(meta.get('age_seconds',0))
        if observed<=0 or observed>scout.NOW()+300 or not 0<=age<=scout.CONFIG['max_age_days']*86400:
            counts['unverified']+=1;continue
        post=dict(identity,title=title,selftext=body,author=author,created_utc=observed-age,
                  source_unverified=True,date_source='physical_browser_relative',query=str(meta.get('query',''))[:200],lane='demand',
                  locked=bool(re.search(r'thread (?:is|has been) locked|Beitrag wurde gesperrt',visible,re.I)),
                  archived=False,removed_by_category=body in ('[removed]','[deleted]'),comments=[],comment_count=0,comments_complete=False)
        decision,reason=reddit_html.assessment(post)
        if re.search(r'\bcubealp(?:\.com)?\b',visible,re.I):
            decision,reason='not_suitable','CubeAlp already appears in the visible discussion'
        if existing is None: scout.ingest(db,post)
        elif existing['status'] in ('new','needs_source_check','needs_rules_check','review'):
            db.execute('''UPDATE posts SET title=?,body=?,created=?,status='needs_source_check',score=0,draft=NULL,
                date_source='physical_browser_relative',query=?,lane='demand',author_key=? WHERE id=? AND status=?''',
                (title,body,post['created_utc'],post['query'],hashlib.sha256(author.encode()).hexdigest() if author else '',identity['id'],existing['status']))
            db.commit()
        row=db.execute('SELECT * FROM posts WHERE id=?',(identity['id'],)).fetchone()
        if row['status'] in ('responded','dismissed','duplicate'): counts['preserved']+=1;continue
        if decision=='not_suitable':
            db.execute("UPDATE posts SET status='excluded',reason=?,draft=NULL WHERE id=? AND status=?",(reason,identity['id'],row['status']))
            counts['excluded']+=1
        elif row['status'] in ('new','needs_source_check'):
            result=scout.assess(db,row)
            result['uncertainty']='Relative browser date (+/-1 day); complete comments, current rules and exact product fit need review.'
            explanation=('Physical browser: '+reason) if result['score']>=scout.CONFIG['minimum_score'] else ''
            scout.finish(db,row,result,None,explanation)
            latest=db.execute('SELECT status FROM posts WHERE id=?',(identity['id'],)).fetchone()[0]
            counts['excluded' if latest=='excluded' else 'imported']+=1
        else:
            counts['excluded' if row['status']=='excluded' else 'preserved']+=1
        check={'checked_at':observed,'source_kind':'physical_browser_accessibility','assessment':decision,'reason':reason,
               'comments_seen':0,'comment_count':0,'comments_complete':False,'rules_verified':False,'comments':[]}
        scout.save(db,'reddit_thread:'+identity['id'],json.dumps(check))
        db.execute('INSERT OR REPLACE INTO evidence VALUES(?,?,?,?,?)',(identity['id'],identity['url'],observed,'physical_browser_accessibility','relative_day'))
        db.commit()
    scout.save(db,'pc_collection_status',json.dumps(dict(counts,checked_at=scout.NOW(),searches=bundle.get('summary',{}).get('searches',[]))))
    db.close()
    return counts


if __name__=='__main__':
    with open(scout.DATA/'research.lock','w') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        print(json.dumps(import_bundle(Path(sys.argv[1]))))
