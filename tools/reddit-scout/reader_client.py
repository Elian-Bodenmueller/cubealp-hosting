"""Owned Windows reader. Dedicated persistent Edge profile; SSH-only coordination."""
import argparse
import ctypes
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import threading
import time
from urllib.parse import urlsplit
import reddit_html

ROOT=Path(__file__).resolve().parent
STOP=threading.Event()
GATES=('blocked by network security','you have been blocked','prove your humanity',
       'verify you are human','whoa there, pardner','log in to continue')


def rpc(request):
    config=json.loads((ROOT/'reader.json').read_text())
    command=['ssh.exe','-T','-i',str(ROOT/'reader_ed25519'),'-o','IdentitiesOnly=yes',
      '-o','BatchMode=yes','-o','StrictHostKeyChecking=yes','-o','ConnectTimeout=6',
      '-o','ServerAliveInterval=5','-o','ServerAliveCountMax=1',
      '-o','UserKnownHostsFile='+str(ROOT/'known_hosts'),'elian@100.64.0.10','cubealp-reader-v1']
    if config['node'] not in ('elianpc','elian'): raise RuntimeError('Invalid node')
    result=subprocess.run(command,input=json.dumps(request),text=True,encoding='utf-8',
      capture_output=True,timeout=18,creationflags=subprocess.CREATE_NO_WINDOW)
    if result.returncode: raise RuntimeError('Coordinator unavailable or request rejected')
    response=json.loads(result.stdout)
    if response.get('error'): raise RuntimeError('Coordinator rejected request')
    return response


def state(phase,**details):
    # Never persist lease credentials, SSH output, browser cookies or arbitrary page text in status.
    value=dict(at=int(time.time()),phase=phase,**details)
    temporary=ROOT/'status.tmp'
    temporary.write_text(json.dumps(value),encoding='utf-8')
    temporary.replace(ROOT/'status.json')


class Lease:
    def __init__(self,token):
        self.token=token
        self.last=time.monotonic()
        self.stop=threading.Event()
        self.thread=threading.Thread(target=self.renew,daemon=True)
    def renew(self):
        while not self.stop.wait(20):
            try:
                if rpc({'op':'renew','token':self.token}).get('renewed'): self.last=time.monotonic()
                else: self.stop.set()
            except Exception: self.stop.set()
    def check(self):
        if STOP.is_set() or self.stop.is_set() or (ROOT/'pause.flag').exists() or time.monotonic()-self.last>45:
            raise RuntimeError('Lease lost; reader stopped before expiry')


class AccessGate(Exception): pass


def allowed(url):
    parsed=urlsplit(url)
    if parsed.scheme!='https' or parsed.hostname not in ('www.reddit.com','reddit.com'): return False
    return bool(re.match(r'^/r/(?:Minecraft|MinecraftServer|ModdedMinecraft|ModdedMC|cobblemon|allthemods|fabricmc|aternos)/(?:search/|comments/[a-z0-9]{4,12}/)',parsed.path,re.I))


def browser_options():
    """How the reader's Edge window is shown; reader.json "display" picks it per device.
    offscreen (default): the normal browser Reddit already accepts, its window placed off-screen so
      nothing pops up. Windows treats such a window as hidden and would throttle it, which stops
      scrolling/lazy loading, so that throttling is switched off.
    headless: no window at all. Reddit may challenge headless browsers; a challenge pauses the whole
      fleet until the owner verifies again (never worked around).
    visible: the old behaviour, for watching or debugging."""
    try: display=json.loads((ROOT/'reader.json').read_text()).get('display','offscreen')
    except (OSError,ValueError): display='offscreen'
    if display=='headless': return {'headless':True}
    if display=='visible': return {'headless':False}
    return {'headless':False,'args':['--window-position=-32000,-32000','--disable-backgrounding-occluded-windows',
        '--disable-renderer-backgrounding','--disable-background-timer-throttling',
        '--disable-features=CalculateNativeWinOcclusion']}


def collect(job,lease):
    from playwright.sync_api import sync_playwright
    started=int(time.time())
    deadline=time.monotonic()+240
    cards={}
    posts=[]
    seen=set(job['seen'])
    complete=False
    with sync_playwright() as playwright:
        context=playwright.chromium.launch_persistent_context(str(ROOT/'profile'),channel='msedge',
            accept_downloads=False,service_workers='block',viewport={'width':1100,'height':800},**browser_options())
        try:
            def route(request):
                lease.check()
                url=request.request.url
                parsed=urlsplit(url)
                host=parsed.hostname or ''
                assets=any(host==suffix or host.endswith('.'+suffix) for suffix in ('redditstatic.com','redditmedia.com'))
                reddit=host in ('www.reddit.com','reddit.com')
                if parsed.scheme!='https' or not (reddit or assets) or request.request.method not in ('GET','HEAD') or request.request.resource_type in ('image','media','font'):
                    return request.abort()
                if request.request.resource_type=='document' and not allowed(url): return request.abort()
                return request.continue_()
            context.route('**/*',route)
            context.route_web_socket('**/*',lambda ws:ws.close())
            page=context.pages[0] if context.pages else context.new_page()
            page.set_default_timeout(10000)
            def capture(url):
                lease.check()
                if not allowed(url): raise RuntimeError('Disallowed navigation')
                response=page.goto(url,wait_until='domcontentloaded',timeout=20000)
                page.wait_for_timeout(1800)
                lease.check()
                if not allowed(page.url): raise AccessGate('Unexpected Reddit redirect; owner review required')
                text=page.locator('body').inner_text(timeout=5000).lower()
                if any(message in text for message in GATES) or (response and response.status in (401,403,429)):
                    raise AccessGate('Reddit access/verification gate on '+json.loads((ROOT/'reader.json').read_text())['node'])
                source=page.content()
                if len(source)>3_000_000: raise RuntimeError('Page exceeds capture limit')
                return source
            source=capture(job['url'])
            quiet=0
            missing_dates=False
            for step in range(17):
                lease.check()
                found=reddit_html.search_results(source)
                for node in reddit_html.Document(source).root.walk():
                    if node.tag=='shreddit-post':
                        identity=reddit_html.identity(node.attrs.get('permalink',''))
                        if identity: found.append(dict(identity,title=node.attrs.get('post-title','')[:300],created_utc=reddit_html.timestamp(node.attrs.get('created-timestamp',''))))
                scoped={}
                for card in found:
                    if card['subreddit'].lower()!=urlsplit(job['url']).path.split('/')[2].lower(): continue
                    if card['id'] not in scoped or card.get('created_utc'): scoped[card['id']]=card
                found=list(scoped.values())
                missing_dates=missing_dates or any(not card.get('created_utc') for card in found)
                before=len(cards)
                for card in found:
                    if card.get('created_utc') and card['subreddit'].lower()==urlsplit(job['url']).path.split('/')[2].lower(): cards[card['id']]=card
                tail=found[-3:]
                minimum_scrolls=2 if job['initial'] else 1
                if not missing_dates and step>=minimum_scrolls and len(tail)==3 and all(0<card.get('created_utc',0)<=job['cutoff'] for card in tail):
                    complete=True
                    break
                if step and len(cards)==before: quiet+=1
                else: quiet=0
                if quiet>=3 or time.monotonic()>deadline-90 or len(cards)>=500: break
                lease.check()
                page.evaluate('window.scrollTo(0, document.documentElement.scrollHeight)')
                page.wait_for_timeout(1800)
                text=page.locator('body').inner_text(timeout=5000).lower()
                if any(message in text for message in GATES): raise AccessGate('Reddit verification during scrolling')
                source=page.content()
            def interesting(card):
                title=card.get('title','')
                return bool(re.search(r'host|crash|install|setup|set up|port.?forward|lag|friends|help|error|issue|problem|server files',title,re.I)) and not re.search(r'\[smp\]|whitelist|recruit|looking for players|join (our|my)|save up to|cashback|looking to sponsor',title,re.I)
            candidates={card['id']:card for card in job['pending']+list(cards.values()) if interesting(card) and card['id'] not in seen and 0<=started-card.get('created_utc',0)<=7*86400}
            for card in sorted(candidates.values(),key=lambda c:-c['created_utc']):
                if len(posts)>=4 or time.monotonic()>deadline-25: break
                source=capture(card['url'])
                try: post=reddit_html.thread(source,card['url'])
                except ValueError: continue
                # Full publication date and identity come from the actual thread, never a snippet.
                if post['created_utc']: posts.append(post)
            return {'url':job['url'],'started':started,'coverage_complete':complete,
              'cards':list(candidates.values())[:500],'posts':posts,'loaded_cards':len(cards)}
        finally: context.close()


def once():
    if (ROOT/'pause.flag').exists():
        rpc({'op':'heartbeat','ready':False,'status':'paused locally'})
        state('paused locally')
        return
    reply=rpc({'op':'claim','ready':True,'status':'available'})
    if 'token' not in reply:
        state('paused' if reply.get('paused') else 'standby',reason=reply.get('paused') or reply.get('waiting',''))
        return
    lease=Lease(reply['token'])
    lease.thread.start()
    state('reading',url=reply['job']['url'])
    try:
        result=collect(reply['job'],lease)
        lease.check()
        accepted=rpc({'op':'complete','token':lease.token,'result':result})
        state('complete',url=result['url'],cards=result['loaded_cards'],**accepted)
    except AccessGate as error:
        # Shared pause: never switch machines to work around a Reddit restriction.
        rpc({'op':'pause','token':lease.token,'reason':str(error)})
        state('verification required',reason=str(error))
    finally:
        lease.stop.set()
        lease.thread.join(timeout=20)


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--once',action='store_true')
    parser.add_argument('--resume',action='store_true')
    parser.add_argument('--setup-browser',action='store_true')
    args=parser.parse_args()
    if args.resume:
        rpc({'op':'resume'})
        (ROOT/'pause.flag').unlink(missing_ok=True)
        print('Shared pause cleared by owner; next pass will check access again.')
        return
    if args.setup_browser:
        (ROOT/'pause.flag').touch()
        rpc({'op':'heartbeat','ready':False,'status':'owner configuring browser'})
        for _ in range(35):
            try: reading=json.loads((ROOT/'status.json').read_text()).get('phase')=='reading'
            except (OSError,ValueError): reading=False
            if not reading: break
            time.sleep(1)
        else: raise RuntimeError('Reader is still closing its profile; wait and run Verify Reddit again')
        edge=Path(os.environ.get('ProgramFiles(x86)','C:/Program Files (x86)'))/'Microsoft/Edge/Application/msedge.exe'
        subprocess.Popen([str(edge),'--user-data-dir='+str(ROOT/'profile'),'--no-first-run',
          'https://www.reddit.com/r/Minecraft/search/?q=server+host&sort=new&t=week'])
        print('Complete verification yourself, close this dedicated Edge window, then run Resume reader.')
        return
    # Per-user, per-app singleton; no administrative rights or password stored.
    from ctypes import wintypes
    ctypes.windll.kernel32.CreateMutexW.argtypes=(ctypes.c_void_p,wintypes.BOOL,wintypes.LPCWSTR)
    ctypes.windll.kernel32.CreateMutexW.restype=wintypes.HANDLE
    ctypes.windll.kernel32.CloseHandle.argtypes=(wintypes.HANDLE,)
    mutex=ctypes.windll.kernel32.CreateMutexW(None,False,'Local\\CubeAlpReaderFleet')
    if ctypes.windll.kernel32.GetLastError()==183: return
    try:
        unavailable_until=0
        while not STOP.is_set():
            try:
                if time.monotonic()<unavailable_until:
                    rpc({'op':'heartbeat','ready':False,'status':'browser/network recovery cooldown'})
                else: once()
            except Exception as error:
                unavailable_until=time.monotonic()+300
                state('unavailable',reason=type(error).__name__+': '+str(error)[:160])
                try: rpc({'op':'heartbeat','ready':False,'status':'reader temporarily unavailable'})
                except Exception: pass
            if args.once: break
            STOP.wait(30)
    finally: ctypes.windll.kernel32.CloseHandle(mutex)


if __name__=='__main__': main()
