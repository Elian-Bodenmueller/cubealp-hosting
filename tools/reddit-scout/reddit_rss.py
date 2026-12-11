"""Reddit's public /new Atom feeds -> existing ingest/screening. Read-only, no browser.

Rendered pages and logged-out JSON are blocked on wulis; the official RSS feeds are not.
Unauthenticated feeds are tightly rate limited, so this lane is slow and polite: one feed per
spacing interval, conditional requests, and any 429/403 stops the lane and backs off.
Feed text is untrusted data; only canonical post identities in configured communities are stored.
"""
import datetime as dt
import email.utils
from html.parser import HTMLParser
import json
import time
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET

import opportunity as opp
import scout

UA = 'linux:cubealp-scout:2.1 (read-only RSS research; cubealp.com)'
ATOM = '{http://www.w3.org/2005/Atom}'
RSS = scout.CONFIG.get('research', {}).get('rss', {})
SPACING_S = RSS.get('spacing_s', 20)
FEEDS_PER_RUN = RSS.get('feeds_per_run', 8)
REVISIT_S = RSS.get('revisit_s', 600)
BACKOFF_S = RSS.get('backoff_s', 1800)
MAX_BYTES = 2_000_000


class Markdown(HTMLParser):
    """Text inside the feed's <div class="md"> (the self-post body); link posts have none."""
    def __init__(self):
        super().__init__(); self.depth = 0; self.parts = []
    def handle_starttag(self, tag, attrs):
        if self.depth: self.depth += tag == 'div'
        elif tag == 'div' and ('class', 'md') in attrs: self.depth = 1
        if self.depth and tag in ('p', 'li', 'br'): self.parts.append('\n')
    def handle_endtag(self, tag):
        if self.depth and tag == 'div': self.depth -= 1
    def handle_data(self, data):
        if self.depth: self.parts.append(data)


def body_text(content):
    parser = Markdown(); parser.feed(content or '')
    return '\n'.join(line.strip() for line in ''.join(parser.parts).splitlines() if line.strip())[:5000]


def entries(raw, sub):
    """Posts from one feed. Anything not a canonical post of this community is skipped."""
    posts = []
    for entry in ET.fromstring(raw).iter(ATOM + 'entry'):
        link = entry.find(ATOM + 'link')
        parsed = opp.reddit_post(link.get('href', '') if link is not None else '')
        if not parsed or parsed[0].lower() != sub.lower(): continue
        try: created = int(dt.datetime.fromisoformat(entry.findtext(ATOM + 'published', '')).timestamp())
        except ValueError: created = 0
        posts.append({'id': parsed[1], 'subreddit': parsed[0], 'url': parsed[2],
                      'title': (entry.findtext(ATOM + 'title') or '')[:300],
                      'selftext': body_text(entry.findtext(ATOM + 'content') or ''),
                      'author': (entry.findtext(ATOM + 'author/' + ATOM + 'name') or '').removeprefix('/u/'),
                      'created_utc': created})
    return posts


def fetch(url, etag, modified):
    headers = {'User-Agent': UA, 'Accept': 'application/atom+xml'}
    if etag: headers['If-None-Match'] = etag
    if modified: headers['If-Modified-Since'] = modified
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=20) as res:
            if 'xml' not in res.headers.get('Content-Type', ''): raise ValueError('Not a feed')
            raw = res.read(MAX_BYTES + 1)
            if len(raw) > MAX_BYTES: raise ValueError('Feed too large')
            return 200, raw, res.headers
    except urllib.error.HTTPError as error:
        return error.code, b'', error.headers


def communities():
    return [s for s in scout.CONFIG.get('subreddits', []) if not opp.community_problem(s)]


def collect(db, deadline):
    try: state = json.loads(scout.setting(db, 'reddit_rss_feeds', '{}'))
    except ValueError: state = {}
    status = {'checked_at': scout.NOW(), 'feeds': 0, 'entries': 0, 'new': 0, 'added': 0, 'errors': []}
    until = int(scout.setting(db, 'reddit_rss_backoff', '0'))
    if until > scout.NOW():
        status['status'] = 'Reddit RSS rate limited; paused until ' + dt.datetime.fromtimestamp(until, dt.timezone.utc).strftime('%H:%M UTC')
        return status
    # Self-tuning: the unauthenticated limit is undocumented, so grow after clean runs, shrink on 429.
    budget = max(1, min(FEEDS_PER_RUN, int(scout.setting(db, 'reddit_rss_budget', '2'))))
    # A feed that came back full (100 entries) may have more unseen posts: revisit busy communities sooner.
    revisit = lambda s: REVISIT_S // 2 if state.get(s, {}).get('last_count', 0) >= 100 else REVISIT_S
    due = [s for s in communities() if scout.NOW() - state.get(s, {}).get('fetched_at', 0) >= revisit(s)]
    due.sort(key=lambda s: state.get(s, {}).get('fetched_at', 0))
    limited = False
    for i, sub in enumerate(due[:budget]):
        if time.monotonic() + SPACING_S + 25 > deadline: break
        if i: time.sleep(SPACING_S)
        feed = state.setdefault(sub, {})
        try: code, raw, headers = fetch(f'https://www.reddit.com/r/{sub}/new/.rss?limit=100', feed.get('etag'), feed.get('modified'))
        except (OSError, ValueError) as error:
            status['errors'].append(f'r/{sub}: {type(error).__name__}'); continue
        if code in (403, 429):
            wait = BACKOFF_S
            try: wait = max(wait, int((headers or {}).get('Retry-After', 0)))
            except ValueError: pass
            scout.save(db, 'reddit_rss_backoff', scout.NOW() + wait)
            status['errors'].append(f'r/{sub}: HTTP {code}; lane paused {wait // 60} min')
            limited = True
            break
        feed['fetched_at'] = scout.NOW()
        status['feeds'] += 1
        if code == 304: continue
        if code != 200:
            status['errors'].append(f'r/{sub}: HTTP {code}'); continue
        feed['etag'] = headers.get('ETag', '')
        feed['modified'] = headers.get('Last-Modified', '') or email.utils.formatdate(usegmt=True)
        try: posts = entries(raw, sub)
        except ET.ParseError:
            status['errors'].append(f'r/{sub}: unreadable feed'); continue
        status['entries'] += len(posts)
        for post in posts:
            if db.execute('SELECT 1 FROM posts WHERE id=?', (post['id'],)).fetchone(): continue
            status['new'] += 1
            post.update(date_source='reddit_rss', query='rss: r/' + sub, lane='demand')
            scout.ingest(db, post)
            row = db.execute('SELECT status FROM posts WHERE id=?', (post['id'],)).fetchone()
            db.execute('INSERT OR IGNORE INTO evidence VALUES(?,?,?,?,?)',
                       (post['id'], post['url'], scout.NOW(), 'reddit_rss', 'second'))
            status['added'] += bool(row and row['status'] == 'new')
        feed['last_count'] = len(posts)
        db.commit()
    scout.save(db, 'reddit_rss_feeds', json.dumps(state))
    if limited: budget = max(1, budget - 1)
    elif status['feeds']: budget = min(FEEDS_PER_RUN, budget + 1)
    scout.save(db, 'reddit_rss_budget', budget)
    status['budget_next_run'] = budget
    status['status'] = (f"Reddit RSS: {status['feeds']} feeds, {status['new']} unseen posts, "
                        f"{status['added']} passed rule screening. Human review required.")
    return status
