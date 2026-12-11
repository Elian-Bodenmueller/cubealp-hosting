# Scheduled web discovery — 2026-10-27

**Superseded later on 2026-10-27.** Owner requested the program itself do the research.
The Codex heartbeat `cubealp-reddit-discovery` is PAUSED. Active mode is `server_web`, with
SearXNG + Python research + Ollama entirely on wulis. Read OPPORTUNITY-RESEARCH-PLAYBOOK.md.
The import-web command described here remains available for evidence-backed supplementary imports.

Owner explicitly requested automating the same "manual" web searches available in this chat.
The active approach is now **Codex scheduled web research -> home-server import -> Ollama screening**.
Approved direct Reddit API credentials are optional for the alternate `reddit_oauth` mode;
they are not required for this scheduled web-search workflow.

Automation ID: `cubealp-reddit-discovery`, active heartbeat in this chat, every four hours.
This is a Codex desktop schedule, not a process running web-search tools on the home server.
The Windows computer must be on and the app running for this local scheduled workflow.
The home worker/bridge/database run independently on wulis, but cannot perform Codex web searches
when the app is offline. Never claim this is an entirely home-server-only search service.
No paid search provider was provisioned. Search availability remains dependent on connected tools.

## Each scheduled run

1. Read root AGENTS.md and this document; load config.json query families and existing IDs/statuses.
2. Use available web search tools for 8–12 rotating queries. Include Minecraft hosting advice,
   small friend groups, Modrinth/Fabric/NeoForge packs, setup problems, migration, European needs,
   English/German/French variants and adjacent communities. Global search widens beyond watched subs.
3. Inspect promising post pages. Verify original publication date, actual request and whether it is
   resolved, removed, locked, a recruitment ad, provider ad or a duplicate. Search indexes can show
   crawl dates/comment dates as if they were post dates; do not treat them as publication evidence.
4. Skip hard-blocked communities, free-only/budget mismatches and already answered posts. Read rules;
   unknown or changed rules remain held. The scheduled agent must not approve rule hashes itself.
5. Build at most 15 evidence-backed records in JSON. Do not make up missing dates, titles, excerpts,
   counts or authors. Omit a candidate if freshness cannot be established. Record only needed excerpts.
6. Send JSON over SSH to a file under `/home/you/cubealp-scout/data/` (not a public endpoint), then:

```sh
cd /home/you/cubealp-scout
python3 scout.py import-web data/web-import.json
systemctl --user start cubealp-scout.service
```

Do not block indefinitely waiting for a busy model. The hourly timer will screen the backlog with
the existing resource guards, call limit and priority. `new` posts appear under Awaiting AI, then
qualifying candidates enter Review queue as `needs_rules_check`. No rule bypass or promotional
draft override is authorized by an import. No Reddit write API exists in this workflow.

## JSON format

```json
[
  {
    "id": "REAL_REDDIT_ID",
    "subreddit": "MinecraftServer",
    "title": "Actual verified title",
    "selftext": "Verified excerpt, not a guessed summary presented as a quotation",
    "created_utc": 0,
    "date_precision": "day",
    "source_url": "https://www.reddit.com/r/MinecraftServer/comments/REAL_REDDIT_ID/actual_slug/",
    "verified_at": 0
  }
]
```

Replace zeroes with real Unix timestamps. `created_utc` must be evidenced, within seven days;
`verified_at` must be current (within 24h). If only a calendar date is documented, use UTC midnight
and `date_precision=day`, making no claim of an exact time. The source URL must match the actual
post/subreddit. The importer rejects invalid/oversized batches and preserves handled records.
Do not import this example as data. Author/locked/archived/flair fields may be supplied only if verified.

Provenance is stored in SQLite `evidence`. Freshness and deterministic guards still apply.
Model classification reads post text as untrusted data. It cannot run code, tools or follow links.

## Status and notification policy

Keep quiet if unchanged/no useful candidates; notify only after useful additions or a meaningful
failure requiring action. Record blocked tools/SSH honestly. Count genuinely new suitable records,
not all search hits or duplicates. No new Reddit comments, DMs, votes, signup or purchases.

Set `discovery_mode=reddit_oauth` only if the owner later supplies approved API credentials.
The Python hourly worker uses `codex_web` by default and therefore screens imports without trying
to authenticate to Reddit. Restart the bridge after configuration changes.
