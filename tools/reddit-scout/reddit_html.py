"""Parse ordinary Reddit search/thread HTML. No API, cookies or posting endpoints."""
import datetime as dt
from html.parser import HTMLParser
import re
from urllib.parse import urlsplit


class Node:
    def __init__(self, tag='', attrs=(), parent=None):
        self.tag, self.attrs, self.parent = tag, dict(attrs), parent
        self.children = []

    def walk(self):
        yield self
        for child in self.children:
            if isinstance(child, Node): yield from child.walk()

    def text(self):
        if self.tag in ('script', 'style', 'noscript'): return ''
        return ' '.join(c.text() if isinstance(c, Node) else c for c in self.children)


class Document(HTMLParser):
    def __init__(self, source):
        super().__init__(convert_charrefs=True)
        self.root = self.current = Node()
        self.feed(source)

    def handle_starttag(self, tag, attrs):
        node = Node(tag, attrs, self.current)
        self.current.children.append(node)
        if tag not in ('area','base','br','col','embed','hr','img','input','link','meta','param','source','track','wbr'):
            self.current = node

    def handle_startendtag(self, tag, attrs):
        self.current.children.append(Node(tag, attrs, self.current))

    def handle_endtag(self, tag):
        node = self.current
        while node.parent:
            if node.tag == tag:
                self.current = node.parent
                return
            node = node.parent

    def handle_data(self, data): self.current.children.append(data)


def clean(text): return re.sub(r'\s+', ' ', text).strip()


def timestamp(value):
    try: return int(dt.datetime.fromisoformat(value.replace('Z', '+00:00')).timestamp())
    except (ValueError, TypeError): return 0


def identity(url):
    parsed = urlsplit(url)
    if parsed.netloc and parsed.hostname not in ('www.reddit.com', 'reddit.com', 'old.reddit.com'): return None
    match = re.fullmatch(r'/r/([A-Za-z0-9_]{2,30})/comments/([a-z0-9]{4,12})(?:/[^/?#]*)?/?', parsed.path)
    if not match: return None
    sub, pid = match.groups()
    return {'id': pid, 'subreddit': sub, 'url': f'https://www.reddit.com/r/{sub}/comments/{pid}/'}


def search_results(source):
    root = Document(source).root
    found = {}
    for node in root.walk():
        if node.tag != 'a' or node.attrs.get('data-testid') not in ('post-title', 'post-title-text'): continue
        item = identity(node.attrs.get('href', ''))
        if not item or item['id'] in found: continue
        item['title'] = clean(node.attrs.get('aria-label') or node.text())[:300]
        # Find the smallest containing card with exactly this post, not a page-wide timestamp.
        card = node.parent
        while card:
            ids = {p['id'] for n in card.walk() if n.tag == 'a'
                   if (p := identity(n.attrs.get('href', '')))}
            if ids != {item['id']}: break
            # Rendered <time> may live inside a shadow root, which page.content()
            # does not serialize. The host exposes the same exact date as ts.
            dates = [timestamp(n.attrs.get('datetime', '') if n.tag=='time' else n.attrs.get('ts',''))
                     for n in card.walk() if n.tag in ('time','faceplate-timeago')]
            if any(dates):
                item['created_utc'] = next(d for d in dates if d)
                break
            card = card.parent
        found[item['id']] = item
    return list(found.values())


def thread(source, expected_url):
    expected = identity(expected_url)
    if not expected: raise ValueError('Not a canonical Reddit thread')
    root = Document(source).root
    post = next((n for n in root.walk() if n.tag == 'shreddit-post'
                 and n.attrs.get('id') == 't3_' + expected['id']), None)
    if not post: raise ValueError('Thread missing: blocked, shell, login page or changed markup')
    a = post.attrs
    if identity(a.get('permalink', '')) != expected: raise ValueError('Thread identity mismatch')
    body_node = next((n for n in post.walk() if n.attrs.get('id') == 't3_' + expected['id'] + '-post-rtjson-content'), None)
    if body_node is None:
        body_node = next((n for n in post.walk() if n.attrs.get('slot') == 'text-body'), None)
    body = clean(body_node.text())[:5000] if body_node else ''
    if a.get('post-type') == 'text' and body_node is None: raise ValueError('Post body not rendered')
    comments = []
    for node in root.walk():
        if node.tag != 'shreddit-comment': continue
        ca = node.attrs
        content = next((n for n in node.walk() if n.attrs.get('id') == ca.get('thingid', '') + '-comment-rtjson-content'), None)
        if content is None: continue
        comments.append({'id': ca.get('thingid', '')[:30], 'op': bool(a.get('author')) and ca.get('author') == a.get('author'),
                         'bot': ca.get('author', '').lower() == 'automoderator',
                         'text': clean(content.text())[:1200], 'created': timestamp(ca.get('created', ''))})
        if len(comments) >= 40: break
    def flag(*keys): return any(k in a and str(a[k]).lower() not in ('false','0','none') for k in keys)
    try: count = int(a.get('comment-count', '0'))
    except ValueError: count = 0
    return dict(expected, title=a.get('post-title', '')[:300], selftext=body,
                author=a.get('author', ''), created_utc=timestamp(a.get('created-timestamp', '')),
                locked=flag('is-locked','locked'), archived=flag('is-archived','archived'),
                removed_by_category=flag('is-removed','is-deleted') or a.get('moderation-verdict', '').lower() in ('removed','deleted'),
                comments=comments, comment_count=count,
                comments_complete=count <= len(comments) and not any(n.tag in ('shreddit-more-comments','faceplate-partial')
                   and ('comment' in str(n.attrs)) for n in root.walk()))


def assessment(post):
    """Hard gates precede AI. Other people's comments never become OP buying intent."""
    title, body = post['title'], post['selftext']
    text = title + '\n' + body
    if post['locked'] or post['archived'] or post['removed_by_category'] or body in ('[removed]', '[deleted]'):
        return 'not_suitable', 'Unavailable, removed, locked or archived thread'
    if re.search(r'\b(join (?:our|my|us)|looking for players|recruiting|server ip|ip address|discord\.gg/)\b', text, re.I) or (
        re.search(r'\[(?:SMP|Semi-Vanilla|Vanilla)\]', title, re.I) and re.search(r'community|economy|jobs|voice chat', title, re.I)):
        return 'not_suitable', 'Server recruitment or advertisement, not a hosting request'
    solved = re.compile(r'\b(found a host|went with|ended up (?:going|using|with)|no longer need|problem (?:is )?(?:fixed|solved)|fixed it|solved it)\b', re.I)
    if solved.search(title) or any(c['op'] and not c['bot'] and solved.search(c['text']) for c in post['comments']):
        return 'not_suitable', 'The author appears to have resolved the need; inspect before any outreach'
    if any(not c['bot'] and re.search(r'\bcubealp(?:\.com)?\b', c['text'], re.I) for c in post['comments']):
        return 'not_suitable', 'CubeAlp is already mentioned in the visible conversation; avoid repeat promotion'
    import opportunity as opp
    advertisement = opp.competitor_page('reddit.com', title, text)
    if advertisement or re.search(
        r"\b(?:i(?:'m| am)|we(?:'re| are))\s+(?:the\s+)?(?:owner|founder)\b[^\n]{0,100}\bhost(?:ing)?\b"
        r"|\b(?:i(?:'m| am)|we(?:'re| are))\s+looking to sponsor\b"
        r"|\b(?:start|starting|run|running)\s+(?:my|our)\s+own\s+(?:server\s+)?hosting\b"
        r"|\b(?:cashback|instant discount|additional cashback)\b[^\n]{0,100}\b(?:hosting|credits|code)\b",
        text, re.I):
        return 'not_suitable', advertisement or 'Provider promotion or sponsorship offer, not a hosting request'
    problem = opp.community_problem(post['subreddit']) or opp.player_seeking(title, body)
    if problem: return 'not_suitable', problem
    intent, _ = opp.detect_intent(title, body)
    fit, _ = opp.compatibility(title, body)
    if fit == 'poor': return 'not_suitable', 'Poor fit for CubeAlp capabilities or budget'
    if intent in ('purchase', 'switching'):
        return 'potential_disclosed_mention', 'Explicit hosting need; verify fit and current community rules before a disclosed reply'
    if intent == 'partnership':
        return 'potential_disclosed_mention', 'Author explicitly seeks a hosting partner; verify project fit, community rules and disclosure'
    if intent in ('setup_help', 'troubleshooting', 'pack_choice'):
        return 'help_first', 'Answer the technical question; a hosting advertisement is not yet justified'
    return 'not_suitable', 'No evidence of hosting or relevant setup intent in the author post'
