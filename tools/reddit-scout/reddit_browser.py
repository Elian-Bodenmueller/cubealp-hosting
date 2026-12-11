"""Isolated read-only renderer. JSON stdin/stdout; no accounts or persistent profile."""
import json
import os
from pathlib import Path
import sys
import time
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, TimeoutError as BrowserTimeout
import reddit_html as parser


def progress(state, **details):
    path = os.environ.get('CUBEALP_BROWSER_PROGRESS')
    if path:
        Path(path).write_text(json.dumps({'state':state,'at':int(time.time()),**details}),encoding='utf-8')


def needs_human(text):
    return any(s in text.lower() for s in ('captcha','verify you are human','prove you are human','complete the security check'))


def allowed(url):
    p = urlsplit(url)
    return p.scheme == 'https' and p.hostname == 'www.reddit.com' and not p.username and p.port in (None, 443)


def main():
    jobs = json.loads(sys.stdin.read(16000))
    if not isinstance(jobs, list) or len(jobs) > 12:
        raise ValueError('Only bounded public Reddit page batches are allowed')
    jobs = [{'url':j} if isinstance(j,str) else j for j in jobs]
    if not all(isinstance(j,dict) and isinstance(j.get('url'),str) and allowed(j['url']) for j in jobs):
        raise ValueError('Only public Reddit pages are allowed')
    results = []
    headed = os.environ.get('CUBEALP_BROWSER_HEADED') == '1'
    deadline = time.monotonic() + 130
    with sync_playwright() as p:
        options = {'headless':not headed,'chromium_sandbox':True}
        if os.environ.get('CUBEALP_BROWSER_EXECUTABLE'):
            options['executable_path'] = os.environ['CUBEALP_BROWSER_EXECUTABLE']
        browser = p.chromium.launch(**options)
        context = browser.new_context(service_workers='block', accept_downloads=False)
        # Deny arbitrary outbound/private URLs, advertising, images, fonts and media.
        def route_request(route):
            req = route.request
            parsed = urlsplit(req.url)
            host = parsed.hostname or ''
            public_asset = host == 'www.redditstatic.com' or host.endswith('.redditstatic.com')
            if parsed.scheme != 'https' or parsed.port not in (None,443) or req.method not in ('GET','HEAD'):
                route.abort(); return
            if req.resource_type in ('image','font','media') or not (host == 'www.reddit.com' or public_asset):
                route.abort(); return
            route.continue_()
        context.route('**/*', route_request)
        context.route_web_socket('**/*', lambda ws: ws.close())
        page = context.new_page()
        page_errors = []
        page.on('pageerror', lambda error: page_errors.append(str(error)[:180]) if len(page_errors)<5 else None)
        for job in jobs:
            if time.monotonic() > deadline - 35: break
            url = job['url']
            progress('loading',url=url,headed=headed)
            try:
                response = page.goto(url, wait_until='domcontentloaded', timeout=25000)
                status = response.status if response else 0
                if not allowed(page.url):
                    results.append({'url':url,'state':'blocked','error':'Redirected away from public Reddit page'}); break
                visible = page.locator('body').inner_text(timeout=3000)
                if headed and needs_human(visible):
                    progress('manual_action_required',url=url,page_title=page.title(),body_preview=visible[:600],
                             message='Complete the verification yourself in the visible browser. The worker does not click or solve it.')
                    manual_deadline = time.monotonic()+180
                    while time.monotonic() < manual_deadline:
                        page.wait_for_timeout(2000)
                        visible = page.locator('body').inner_text(timeout=3000)
                        if not needs_human(visible) and page.locator('shreddit-post, a[data-testid="post-title"], a[data-testid="post-title-text"]').count():
                            deadline = time.monotonic()+130
                            break
                    else:
                        results.append({'url':url,'state':'manual_action_required','error':'Verification not completed during the three-minute comparison window'}); break
                if status in (401,403,429) and not page.locator('shreddit-post, a[data-testid="post-title"], a[data-testid="post-title-text"]').count():
                    results.append({'url':url,'state':'blocked','error':f'HTTP {status}',
                                    'page_title':page.title(),'body_preview':visible[:600],'captcha_present':needs_human(visible)}); break
                try:
                    page.locator('shreddit-post, a[data-testid="post-title"], a[data-testid="post-title-text"]').first.wait_for(timeout=10000)
                except BrowserTimeout: pass
                source = page.content()
                visible = page.locator('body').inner_text(timeout=3000).lower()
                challenge = any(s in visible for s in ('blocked by network security', 'you have been blocked', 'prove you', 'verify you are human', 'log in to continue', 'whoa there, pardner'))
                if challenge:
                    results.append({'url':url,'state':'blocked','error':'Reddit access challenge; no bypass attempted',
                                    'page_title':page.title(),'body_preview':visible[:600],'captcha_present':needs_human(visible)}); break
                coverage = {}
                if '/comments/' not in url and status == 200:
                    source, coverage = scroll_search(page, job, deadline)
                if '/comments/' in url and len(source) > 3000000:
                    results.append({'url':url,'state':'error','error':'Page exceeds capture limit'}); continue
                results.append({'url':url,'state':'ok' if status == 200 else 'error','http_status':status,
                                'html':source if '/comments/' in url else '', 'page_title':page.title(),
                                'final_url':page.url,'page_errors':page_errors, **coverage})
                progress('page_captured',url=url,results=len(coverage.get('cards',[])),scrolls=coverage.get('scrolls',0))
            except Exception as error:
                results.append({'url':url,'state':'error','error':type(error).__name__})
        progress('complete',pages=[{k:v for k,v in r.items() if k not in ('html','cards')} for r in results],
                 results=sum(len(r.get('cards',[])) for r in results))
        if headed:
            page.wait_for_timeout(15000)
        context.close()
        browser.close()
    print(json.dumps(results))


def scroll_search(page, job, deadline):
    """Accumulate results despite virtualisation; advance a checkpoint only after overlap."""
    cutoff = int(job.get('cutoff', 0))
    initial = bool(job.get('initial', True))
    cards, quiet, scrolls, complete, reason = {}, 0, 0, False, 'scroll budget reached'
    source = page.content()
    for step in range(41 if initial else 21):
        root = parser.Document(source).root
        hits = parser.search_results(source)
        for node in root.walk():
            if node.tag == 'shreddit-post' and (item := parser.identity(node.attrs.get('permalink',''))):
                item.update(title=node.attrs.get('post-title',''),created_utc=parser.timestamp(node.attrs.get('created-timestamp','')))
                hits.append(item)
        before = len(cards)
        for hit in hits: cards[hit['id']] = hit
        dates = [h.get('created_utc',0) for h in cards.values() if h.get('created_utc',0)]
        # Always do two scrolls for recent checks; pinned posts cannot falsely prove overlap.
        # A single old/pinned card is insufficient: require three ordinary dated cards at/before cutoff.
        tail = list(cards.values())[-3:]
        if scrolls >= 2 and len(tail) == 3 and all(0 < h.get('created_utc',0) <= cutoff for h in tail):
            complete, reason = True, 'reached previous completed check' if not initial else 'reached freshness boundary'
            break
        if step and len(cards) == before: quiet += 1
        else: quiet = 0
        # No-growth alone is not proof of end: a failed lazy load can look identical.
        if quiet >= 3:
            reason = 'lazy loading stopped without proving overlap'; break
        if time.monotonic() > deadline - 8:
            reason = 'time budget reached before overlap'; break
        page.evaluate('window.scrollTo(0, document.documentElement.scrollHeight)')
        page.wait_for_timeout(1700)
        source = page.content()
        scrolls += 1
    dates = [h.get('created_utc',0) for h in cards.values() if h.get('created_utc',0)]
    return source, {'cards':list(cards.values()),'scrolls':scrolls,'coverage_complete':complete,
                    'coverage_reason':reason,'oldest_loaded':min(dates) if dates else None}


if __name__ == '__main__':
    try: main()
    except Exception as error:
        progress('error',error=type(error).__name__ + ': ' + str(error)[-1200:])
        print(json.dumps([{'state':'error','error':type(error).__name__ + ': ' + str(error)[-1200:]}]))
