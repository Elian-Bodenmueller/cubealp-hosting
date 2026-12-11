"""Pure opportunity logic: dating, intent, compatibility, filters, ranking and query choice.

No network access here, so everything is unit-testable. Lessons behind each rule are in
docs/OPPORTUNITY-RESEARCH-PLAYBOOK.md ("Research round 2").
"""
import bisect
import datetime as dt
import math
import re
import urllib.parse

DAY = 86400

# --- Reddit post IDs are sequential base36 numbers, so an ID dates its post. ---------------
# Anchors are (id, UTC date) pairs observed with publication dates. Leave-one-out error on
# 34 observed posts was <=1 day for recent ranges. New anchors are learned from search
# results whose publication date agrees with the estimate (see learn_anchor).
SEED_ANCHORS = {
    'y8mapq': '2022-10-19', '1aewluk': '2024-01-30', '1hh4czu': '2024-12-18',
    '1j621us': '2025-03-07', '1oraq2c': '2025-11-08', '1qon8yk': '2026-01-27',
    '1uunjqr': '2026-07-12', '1wr60si': '2026-09-27', '1wvg6o3': '2026-10-02',
    '1x034mc': '2026-10-07', '1x572bx': '2026-10-13', '1x9zu30': '2026-10-19',
    '1xc8pmk': '2026-10-22', '1xee1zd': '2026-10-24', '1xgjp2s': '2026-10-27',
}


def _day_ts(value):
    return int(dt.datetime.fromisoformat(value).replace(tzinfo=dt.timezone.utc).timestamp())


def anchor_points(learned=None):
    points = {int(pid, 36): _day_ts(day) for pid, day in SEED_ANCHORS.items()}
    for pid, ts in (learned or {}).items():
        if re.fullmatch(r'[a-z0-9]{4,12}', pid):
            points[int(pid, 36)] = int(ts)
    return sorted(points.items())


def reddit_id_date(pid, learned=None):
    """Estimated creation timestamp for a Reddit post ID, or 0 outside the anchored range."""
    if not re.fullmatch(r'[a-z0-9]{4,12}', pid or ''):
        return 0
    points = anchor_points(learned)
    value = int(pid, 36)
    ids = [p[0] for p in points]
    k = bisect.bisect(ids, value)
    if k == 0:
        return 0
    if k == len(points):
        # Extrapolate from the two newest anchors, but never into the future.
        (a, ta), (b, tb) = points[-2], points[-1]
    else:
        (a, ta), (b, tb) = points[k - 1], points[k]
    if b == a:
        return ta
    estimate = int(ta + (tb - ta) * (value - a) / (b - a))
    return min(estimate, int(dt.datetime.now(dt.timezone.utc).timestamp()))


def learn_anchor(learned, pid, published_ts, max_keep=80):
    """Keep a search-reported date as a calibration point only if it agrees with the ID model.

    Search engines sometimes report crawl dates; those disagree with the ID sequence and are
    ignored instead of corrupting the estimates.
    """
    if not published_ts or not re.fullmatch(r'[a-z0-9]{4,12}', pid or ''):
        return learned
    estimate = reddit_id_date(pid, learned)
    if estimate and abs(estimate - published_ts) > 3 * DAY:
        return learned
    learned = dict(learned or {})
    learned[pid] = int(published_ts)
    if len(learned) > max_keep:
        for old in sorted(learned, key=lambda p: int(p, 36))[: len(learned) - max_keep]:
            del learned[old]
    return learned


# --- URLs -------------------------------------------------------------------------------
REDDIT_HOSTS = ('reddit.com', 'redditmedia.com')


def reddit_post(url):
    """(subreddit, id, canonical url) for any reddit/old/new/np/m/redditmedia post URL."""
    parsed = urllib.parse.urlparse(url or '')
    host = (parsed.hostname or '').lower()
    if parsed.scheme != 'https' or not any(host == h or host.endswith('.' + h) for h in REDDIT_HOSTS):
        return None
    match = re.match(r'^/r/([A-Za-z0-9_]{2,30})/comments/([a-z0-9]{4,12})(?:/|$)', parsed.path)
    if not match:
        return None
    sub, pid = match.groups()
    return sub, pid, f'https://www.reddit.com/r/{sub}/comments/{pid}/'


# --- Who is NOT a prospect ----------------------------------------------------------------
COMPETITOR_NAMES = [
    'apex', 'apexminecrafthosting', 'bisect', 'bisecthosting', 'shockbyte', 'sparked', 'sparkedhost',
    'pebblehost', 'godlike', 'kinetic', 'kinetichosting', 'meloncube', 'seekahost', 'coalhosting',
    'elysiumup', 'mc-node', 'academy-hosting', 'nodecraft', 'bloom', 'ggservers', 'scalacube', 'falix',
    'minehut', 'aternos', 'exaroton', 'server.pro', 'hostinger', 'topgameserver', 'akliz', 'cubedhost',
    'berrybyte', 'winternode', 'mcprohosting', 'gportal', 'nitrado', 'zap-hosting', 'alpenglowhosting',
    'witherhosting', 'redline', 'ploudos', 'feather', 'skynode', 'birdflop', 'hosthavoc', 'citadelservers',
    'serverminer', 'mchost', 'host-minecraft', 'minefort',
]
_COMPETITOR_HOST = re.compile(r'(^|[.-])(' + '|'.join(re.escape(n) for n in COMPETITOR_NAMES) + r')', re.I)

# Communities where people look for servers to JOIN, or that belong to a host brand.
PLAYER_COMMUNITIES = {'minecraftserverfinder', 'mcservers', 'minecraftbuddies', 'minecraftsmps',
                      'mcserverlist', 'minecraftserverlist', 'smp', 'realms'}
BLOCKED_COMMUNITIES = {'admincraft', 'feedthebeast', 'createmod', 'minecrafthelp'}


def community_problem(subreddit):
    sub = (subreddit or '').lower()
    if sub in BLOCKED_COMMUNITIES:
        return 'Community excluded from promotional outreach'
    if sub in PLAYER_COMMUNITIES:
        return 'Server-finder community: people want servers to join, not hosting'
    if sub.endswith('hosting') or _COMPETITOR_HOST.search(sub):
        return "A hosting company's own community"
    return ''


def competitor_page(host, title, text):
    host = (host or '').lower()
    if _COMPETITOR_HOST.search(host):
        return 'Competing host page'
    if re.search(r'\b(use (my |our )?code|promo code|\d{1,2}% off|affiliate link|check out our (servers|hosting)|we offer (minecraft )?hosting|our hosting)\b', text, re.I):
        return 'Provider advertisement'
    return ''


def tutorial_page(path, title, text):
    if re.search(r'/(blog|guide|guides|docs|help|tutorials?|wiki|kb|knowledgebase)/', path or '', re.I):
        return 'Instructional article, not a request'
    if re.match(r'\s*(how to|guide:|tutorial|\[guide\]|the (ultimate|complete) guide)', title or '', re.I) and not re.search(r'\?', title or ''):
        return 'Instructional article, not a request'
    return ''


RESOLVED = re.compile(r'\b(solved|resolved|\[fixed\]|fixed it|found a host|went with|ended up (going|using|with)|no longer needed|thanks everyone|nvm)\b', re.I)


def free_only(title, body):
    text = f'{title}\n{body}'
    if re.search(r'\b(free only|free (?:server )?host(?:ing)? only|only (?:a )?free (?:server )?host(?:ing)?|(?:needs?|has|have|must) (?:to )?be free|no money|can\'?t pay|cannot pay|zero budget|no budget)\b', text, re.I):
        return True
    wants_free = re.search(r'\b(looking for|need|want|recommend\w*|any good)\b[^.?!\n]{0,55}\bfree (?:server )?host(?:ing)?\b', text, re.I)
    paid_option = re.search(r'\b(paid|paying|pay for|rent(?:ing)?|willing to pay|can pay|third.party|realms)\b', text, re.I)
    return bool(wants_free and not paid_option)


# --- What the person wants ----------------------------------------------------------------
HOST_WORD = r'(host|hosts|hosting|server provider|server company)'
INTENT_RULES = [
    # (intent, regex) – first match wins; ordered from strongest buying signal down.
    ('partnership', re.compile(r'\b(looking for|seeking|need(?:s|ing)?)\b[^.?!\n]{0,70}\b(?:server|hosting)\b[^.?!\n]{0,25}\b(?:sponsor(?:ship)?|partner(?:ship)?)\b', re.I)),
    ('switching', re.compile(
        r'\b(switch(ing)?|mov(e|ing)|migrat(e|ing)|leav(e|ing)|alternatives? (to|for)|instead of|replace|replacement for|better than)\b[^.?!\n]{0,60}'
        r'\b(host|hosting|aternos|apex|bisect|shockbyte|realms|minehut|sparked|pebble|godlike|exaroton|essential mod|e4mc)\b', re.I)),
    ('switching', re.compile(r'\b(aternos|realms|minehut|apex|shockbyte|bisect)\b[^.?!\n]{0,50}\b(too slow|lag+y?|lagging|queue|expensive|limit(ed|s)?|sucks|keeps crashing|down again|overpriced|not enough ram)\b', re.I)),
    ('purchase', re.compile(
        r'\b(looking for|need|want|recommend(ation|ations|ed)?|suggest(ion|ions)?|which|what|best|good|decent|cheap|affordable|reliable|trustworthy|worth (it|paying))\b[^.?!\n]{0,45}\b' + HOST_WORD + r'\b', re.I)),
    ('purchase', re.compile(r'\b(where (should|can|do) (i|we) host|paid (server|host|hosting)|rent(ing)? a (minecraft )?server|buy(ing)? a (minecraft )?server|pay(ing)? for (a )?(minecraft )?server)\b', re.I)),
    ('setup_help', re.compile(r'\b(how (do|can|should|to)|help( me)?|trying to|want to)\b[^.?!\n]{0,40}\b(set ?up|make|host|run|start|create|open)\b[^.?!\n]{0,40}\bserver\b', re.I)),
    ('setup_help', re.compile(r'\b(server for (me and )?(my )?(friends|group|girlfriend|boyfriend|kids|family)|play (a )?(modded|modpack|mods)[^.?!\n]{0,20}with (my )?friends|port ?forward(ing)?|without port ?forward)', re.I)),
    ('troubleshooting', re.compile(r'\bserver\b[^.?!\n]{0,60}\b(crash(es|ing)?|won\'?t start|not starting|keeps (crashing|stopping)|timed out|can\'?t connect|mismatch(ed)?|exit code|out of memory|lag(s|gy|ging)?)\b|\b(crash(es|ing)?|mismatched mod|exit code -?\d)\b[^.?!\n]{0,60}\bserver\b', re.I)),
    ('pack_choice', re.compile(r'\b(best|which|good|recommend\w*)\b[^.?!\n]{0,30}\bmod ?packs?\b|\bmod ?pack (recommendation|suggestion)s?\b', re.I)),
]
PLAYER_SEEKING = re.compile(
    r'\b(looking for|need|searching for|want)\b[^.?!\n]{0,30}\b(a |an )?(new |good |active |fun )?(minecraft |modded |cobblemon |survival |smp )?'
    r'(server|smp|community|players|people|friends|group) to (join|play)\b'
    r'|\blooking for\b[^.?!\n]{0,40}\b(servers?|smps?)\b(?![^.?!\n]{0,40}\b(host|hosting|provider)\b)'
    r'|\b(join (our|my) (server|smp)|we are recruiting|now recruiting|server ip:|whitelist(ed)? smp)\b', re.I)

# Server ads: "Wick SMP [SMP] {26.2} {Economy}", "Clockwork Town SMP (Java)(18+)(26.3)".
SERVER_TAG = re.compile(
    r'[\[{(]\s*(smp|java|bedrock|crossplay|whitelist(ed)?|vanilla|semi[- ]?vanilla|survival|modded|economy|towny|nations|'
    r'anarchy|semi[- ]?anarchy|hardcore|pvp|pve|vc|voice ?chat|proximity[- ]?chat|international|24/7|\d{1,2}\+|'
    r'1\.\d+(\.\d+)?|2\d\.\d+(\.\d+)?|lifesteal|roleplay|rp)(?![\w.])[^\]})\n]{0,30}[\]})]'
    r'|[\[{(][^\]})\n]{0,30}\bsmp\b[^\]})\n]{0,30}[\]})]', re.I)


def server_advert(title, body):
    """A server owner advertising for players; they already have hosting."""
    if detect_intent(title, body)[0] in ('purchase', 'switching', 'setup_help', 'troubleshooting'):
        return ''
    tags = len(SERVER_TAG.findall(title))
    if tags >= 2 or (tags and re.search(r'\bsmp\b', title, re.I)):
        return 'Server advertisement or recruitment, not a hosting need'
    if re.search(r'\b(server|smp)\b', title, re.I) and re.search(r'discord\.gg/|\bjoin (us|today|now)\b|\bip\s*[:=]', f'{title}\n{body}', re.I):
        return 'Server advertisement or recruitment, not a hosting need'
    return ''


INTENT_WEIGHT = {'purchase': 1.0, 'switching': 0.95, 'setup_help': 0.7, 'troubleshooting': 0.45,
                 'pack_choice': 0.35, 'partnership': 0.55, 'editorial': 0.4, 'listing': 0.35, 'none': 0.1}
EXPLICIT_INTENTS = {'purchase', 'switching'}
CATEGORY_FOR_INTENT = {'purchase': 'hosting', 'switching': 'hosting', 'setup_help': 'installation',
                       'troubleshooting': 'troubleshooting', 'pack_choice': 'installation',
                       'partnership': 'partner', 'editorial': 'editorial', 'listing': 'listing', 'none': 'other'}


def _quote(text, match):
    """A short exact excerpt around a regex match, for the evidence field."""
    start = max(0, text.rfind('\n', 0, match.start()) + 1, match.start() - 60)
    end = min(len(text), match.end() + 60)
    nl = text.find('\n', match.end())
    if nl != -1:
        end = min(end, nl)
    return text[start:end].strip()[:180]


def detect_intent(title, body):
    """(intent, exact evidence quote). Title matches count before body matches."""
    for text in (title or '', body or ''):
        for intent, rule in INTENT_RULES:
            match = rule.search(text)
            if match:
                return intent, _quote(text, match)
    return 'none', ''


# --- Posts that look like demand but aren't customers (reviewed 2026-10-29 on real queue items) --------
# Asking for a host keeps a post even if it also recruits or complains ("better alternative to X?").
# A bare "reliable hosting" (a network listing what it plans to buy) is not a question to us, so
# adjectives only count after an actual ask ("looking for a reliable host").
HOST_REQUEST = re.compile(
    r'\b(alternative|recommend\w*|suggest\w*|which|what|best|cheaper)\b[^.?!\n]{0,40}\b' + HOST_WORD + r'\b'
    # "(?<!to )": "looking for people to host an SMP with" uses host as a verb, not a host they want.
    r'|\b(looking for|need|want|searching for|any)\b[^.?!\n]{0,20}\b(a |an |some )?(good |reliable |cheap |decent |new |better )?(?<!to )' + HOST_WORD + r'\b'
    r'|\balternatives? (to|for)\b|\b(switch(ing)?|mov(e|ing)|migrat(e|ing)) (to a new |to another |away from |from )?(host|provider)', re.I)
# "Looking for people to host an SMP with", "reviving OG factions", "investor / business partner".
RECRUIT = re.compile(
    r'\blooking for\b[^.?!\n]{0,25}\b(people|players|staff|devs?|developers?|builders?|admins?|moderators|partners?|co-?owners?|team members)\b'
    r'[^.?!\n]{0,30}\b(to|for|who|that)\b'
    r'|\b(investors?|business partner|co-?owner|staff applications?|applications? (are )?open|hiring|now recruiting|reviving|revive)\b', re.I)
# CubeAlp runs Java servers only; Bedrock/console players (also via Geyser) can't join yet.
CONSOLE = re.compile(
    r'\b(nintendo switch|switch 2|on (the |my |a )?switch|(a|my|the|has a|have a) switch|xbox|playstation|ps[45]|bedrock|'
    r'pocket edition|mcpe|geyser(mc)?|gayser)\b', re.I)
REVIEW = re.compile(r'\b(review|experience with|think twice|scam(med)?|avoid|worst|disappointing|refund)\b', re.I)


def not_our_customer(title, body):
    """Reason a post that matched demand words still isn't a hosting lead for CubeAlp, else ''."""
    title, body = title or '', body or ''
    text = f'{title}\n{body}'
    asks_host = bool(HOST_REQUEST.search(text))
    if RECRUIT.search(text) and not asks_host:
        return 'Recruiting players, staff or partners - not looking for hosting'
    if CONSOLE.search(text):
        return 'Bedrock/console players (Switch, Xbox, PlayStation, Geyser) - CubeAlp is Java-only for now'
    if REVIEW.search(title) and not asks_host:
        return 'Review or complaint about a host, not a request for one'
    return ''


def player_seeking(title, body):
    text = f'{title}\n{body}'
    match = PLAYER_SEEKING.search(text)
    if not match:
        return ''
    # "Looking for a server host" is a buyer, not a player.
    if re.search(r'\b' + HOST_WORD + r'\b', match.group(0), re.I):
        return ''
    return 'Player looking for a server or group to join, not for hosting'


# --- Does CubeAlp fit? --------------------------------------------------------------------
def compatibility(title, body):
    """('good'|'caution'|'poor', notes). Only claims CubeAlp can actually back up."""
    text = f'{title}\n{body}'.lower()
    notes, level = [], 'good'

    def worse(new, note):
        nonlocal level
        order = ['good', 'caution', 'poor']
        if order.index(new) > order.index(level):
            level = new
        notes.append(note)

    if re.search(r'\b(bedrock|pocket edition|mcpe|xbox|playstation|ps[45]|switch edition|console edition)\b', text) and not re.search(r'\bjava\b|geyser', text):
        worse('poor', 'Bedrock/console: CubeAlp runs Java Edition only')
    if free_only(title, body):
        worse('poor', 'Wants free hosting')
    if re.search(r'\b(bungee ?cord|velocity proxy|network of servers|minigame network|\d{3,} (concurrent )?players)\b', text):
        worse('poor', 'Large network: beyond CubeAlp plans')
    players = [int(n) for n in re.findall(r'\b(\d{1,3})\s*(?:-\s*\d{1,3}\s*)?(?:players|people|friends|of us)\b', text)]
    if players:
        top = max(players)
        if top > 20:
            worse('caution', f'About {top} players: check Standard/Pro capacity')
        else:
            notes.append(f'Small group ({top} players)')
    if re.search(r'\bcurseforge\b', text) and not re.search(r'\bmodrinth\b', text):
        worse('caution', 'CurseForge pack: one-click install currently covers Modrinth packs')
    if re.search(r'\b(usa?|united states|america|na east|na west|canada|asia|australia|brazil|india|philippines|singapore)\b', text):
        worse('caution', 'Outside Europe: servers are in Europe, expect higher ping')
    elif re.search(r'\b(europe|eu|germany|deutschland|switzerland|schweiz|austria|uk|france|netherlands|italy|spain|poland)\b', text):
        notes.append('Europe-based')
    if re.search(r'\b(fabric|neoforge|forge|quilt|modrinth|cobblemon|create|modpack)\b', text):
        notes.append('Modded Java: matches one-click Modrinth install')
    budget = re.search(r'[$€£]\s?(\d{1,2})(?:\.\d+)?\b|\b(\d{1,2})\s?(?:usd|eur|dollars?|euros?|chf)\b', text)
    if budget and int(budget.group(1) or budget.group(2)) < 5:
        worse('caution', 'Budget under CHF 6 Starter plan')
    return level, notes


# --- Ranking ------------------------------------------------------------------------------
def freshness(created, now, intent):
    """1.0 for new posts, halving every 3 days for time-sensitive requests."""
    if intent in ('partnership', 'editorial', 'listing'):
        return 1.0
    if not created:
        return 0.35  # unknown date: visible but not on top
    age_days = max(0.0, (now - created) / DAY)
    return 0.5 ** (age_days / 3)


def rank(intent, compat_level, created, now, model_score=None, penalty=1.0):
    base = INTENT_WEIGHT.get(intent, 0.1) * 100
    base *= {'good': 1.0, 'caution': 0.8, 'poor': 0.25}[compat_level]
    base *= freshness(created, now, intent)
    if model_score is not None:
        base = 0.65 * base + 0.35 * model_score * freshness(created, now, intent)
    return max(0, min(100, round(base * penalty)))


# --- Adaptive query choice -----------------------------------------------------------------
def query_value(stats):
    """Expected usefulness of a query from its history (Laplace-smoothed)."""
    good = stats.get('qualified', 0) + 2 * stats.get('responded', 0)
    bad = stats.get('dismissed', 0) + 0.25 * stats.get('excluded', 0)
    return (good + 1) / (good + bad + stats.get('empty_runs', 0) + 2)


def choose_queries(candidates, stats, now, limit, cooldown_days=2, key=None):
    """Pick queries with the best value plus an exploration bonus; skip recently run ones.

    `key` groups near-duplicate queries; at most one per group is chosen, so a run covers
    different needs instead of three spellings of the same one. Ties keep candidate order
    (follow-ups first), rotated by run count so unseen queries are explored in turn.
    """
    total_runs = sum(s.get('runs', 0) for s in stats.values()) + 1
    groups_used = {s.get('group') for s in stats.values() if now - s.get('last_run', 0) < cooldown_days * DAY}
    scored = []
    for position, query in enumerate(dict.fromkeys(candidates)):
        s = stats.get(query, {})
        if now - s.get('last_run', 0) < cooldown_days * DAY:
            continue
        runs = s.get('runs', 0)
        bonus = math.sqrt(2 * math.log(total_runs + 1) / (runs + 1))
        group = key(query) if key else query
        recent_group = 0.3 if key and group in groups_used else 0.0
        scored.append((query_value(s) + 0.5 * bonus - recent_group, -position, query, group))
    scored.sort(reverse=True)
    chosen, groups = [], set()
    for *_, query, group in scored:
        if group in groups: continue
        chosen.append(query); groups.add(group)
        if len(chosen) == limit: break
    return chosen


def planner_query_ok(query):
    """Reject planner output that searches for ourselves, for vendors, or has no Minecraft anchor."""
    q = (query or '').lower()
    return (12 <= len(q) <= 140 and re.fullmatch(r'[\w\s"\-:?.]+', q) is not None
            and re.search(r'minecraft|modpack|cobblemon|fabric|neoforge|forge', q) is not None
            and not re.search(r'cubealp|\breviews?\b|\bservices?\b|coupon|promo|discount|top 10|best hosts? 20\d\d', q))
