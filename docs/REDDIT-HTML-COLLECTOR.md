# Direct Reddit HTML collector — 2026-10-27

Latest verified comparison and physical browser reader: **REDDIT-COMPARISON-2026-10-27.md**.
It supersedes the earlier “live fetch unverified” state and pack-lab browser deferral described below.

Source: `tools/reddit-scout/`. Runtime: `/home/you/cubealp-scout` on wulis.
UI: https://cubealp.com/admin/reddit. Complements Claude's round-2 SearXNG/Brave research.
`research.py` calls the collector under its existing lock/timer (15 min); no extra scheduler.
The Codex heartbeat stays paused. No comments, DMs, votes or login automation exist.

## Code and flow

- `reddit_html.py`: stdlib parser for search title anchors and per-card publication timestamps;
  verifies thread `shreddit-post` ID/permalink/body; reads visible `shreddit-comment` bodies.
- `reddit_browser.py`: ordinary anonymous Playwright 1.64.1 Chromium, sandbox enabled. No saved
  cookies, proxies, stealth or challenge bypass. HTTPS Reddit/static assets, GET/HEAD only;
  blocks images/fonts/media, service workers and WebSockets. Transport restrictions can prevent
  some future lazy-loading implementations; never claim complete coverage in that case.
- `reddit_collect.py`: six direct searches/feeds, then up to eight fresh individual threads per
  cycle; includes existing broader-search candidates. Preserves answered/dismissed/excluded and
  duplicate decisions. Full thread HTML replaces search snippets only after identity verification.
- `scout.py`: visible conversation as untrusted AI context; evidence quotes and buying intent must
  originate in the author post. `bridge.py` and the existing admin UI display results and failures.
- `Dockerfile.reddit-browser`, `browser-seccomp.json`: non-root image with Chromium sandbox and
  upstream Playwright v1.64.1 seccomp profile plus explicit chroot permission for the unprivileged
  Chromium namespace (required with cap-drop=ALL). 512 MB, no swap, 0.25 CPU, 128 PIDs, read-only root,
  temporary /tmp, no capabilities/new privileges/host ports. Only two Python files and browser
  cache mounted read-only; no credentials or SQLite exposed to browser.

SQLite uses existing kv/posts/evidence tables, no schema addition:
`reddit_html_status`, `reddit_html_coverage` (per URL attempted_at/completed_at),
`reddit_browser_backoff` (six-hour epoch cooldown), `reddit_thread:POSTID` (assessment, counts,
bounded visible comments, checked_at). Comment author names are not retained; OP/bot flags are.
`reddit_html_pending` retains all discovered cards awaiting thread inspection, so the eight-thread
per-cycle browser budget does not lose the rest of a deep initial scan. Pending records expire
outside the freshness window and are removed after inspection/terminal owner decisions.
Exact thread time uses date_source/source_kind `reddit_thread_html`, precision `second`.
HTTP 200 without result cards is unverified, not proof of an empty search.

## Incremental scrolling

Initial boundary: now minus max_age_days (currently seven days). Later boundary: preceding
completed check's start time, safely including posts arriving during that check on the next pass.
Scroll at least twice, then until the final three loaded dated cards are at/before the boundary.
Accumulate/deduplicate cards after each scroll so virtualised earlier cards are retained.
Initial maximum 40 scrolls; subsequent maximum 20; shared batch deadline 130 seconds.
Three no-growth attempts stop as incomplete: failed loading is not proof of end-of-feed.
Missing dates, challenges and budget exhaustion never advance completed_at. Oldest-attempted
sources run first so deep initial scans do not starve other feeds. This is bounded best-effort
coverage, not a guarantee that every result is retrieved.

## Assessment

- not_suitable: unavailable/locked/archived/removed, recruitment/provider ad, player seeking a
  server to join, author resolved need, previous visible CubeAlp mention, blocked community,
  poor fit, missing/stale date or no relevant author intent.
- help_first: setup, troubleshooting, pack choice; hosting promotion is not automatically justified.
- potential_disclosed_mention: explicit purchase/switching request; still verify fit and fresh rules.

Existing AI/ranking refines viable candidates. Only visible comments are inspected: unloaded,
collapsed and deleted comments remain limitations. HTML checks never approve community rules or
enable an approved promotional draft. Everything is human-reviewed and ownership disclosed.

## Runtime/setup

Image: `cubealp-reddit-browser:1.64.1`. Matching browser cache:
`/home/you/.cache/ms-playwright`, installed through local `browser-venv` Playwright 1.64.1.
Native Chromium was abandoned because Ubuntu namespace restrictions prevent its sandbox.
Do not disable AppArmor or use --no-sandbox. Four extracted packages in `browser-libs/` are unused
remnants of the native attempt; no host apt/sudo configuration was changed.

```sh
cd /home/you/cubealp-scout
docker build -f Dockerfile.reddit-browser -t cubealp-reddit-browser:1.64.1 .
# Only if the matching browser cache needs installing:
browser-venv/bin/python -m playwright install chromium
python3 -m py_compile reddit_html.py reddit_browser.py reddit_collect.py scout.py research.py bridge.py
python3 reddit_collect.py
```

Dockerfile-specific dockerignore excludes runtime data/secrets from future build contexts.
Customer/pack-lab priority flags and existing RAM/load guards are checked before browser launch.
Browser has a 165-second controller timeout and is stopped by name on timeout. Research reduces
its subsequent AI window to remain within its 14-minute service budget. Current config.json,
scout.env, customer services and Ollama settings must be preserved.
The controller rechecks priority/memory/load every two seconds during rendering and stops its own
browser if another workload needs room. Playwright's upstream guidance/profile:
https://playwright.dev/python/docs/docker and
https://github.com/microsoft/playwright/blob/v1.64.1/utils/docker/seccomp_profile.json.

## Verification/deployment

Actual user search attachment → seven unique results and per-card timestamps. Actual example
thread → 808 body characters and one AutoModerator reply; correctly rejected as recruitment,
not imported as a prospect. Python compile and Hetzner panel-web production build passed.
Only scout bridge and panel-web restarted. Collector invocation deferred for the fresh pack-lab
needs-room flag. That deferral is not proof of a successful live rendered Reddit fetch; see
WORK-STATUS for subsequent evidence. No hosting tests, customer fixtures or charges created.

Later scheduled attempt exposed a sandbox startup failure: sys_chroot was denied because dropping
all capabilities omitted the upstream conditional chroot rule. Fixed the renderer-specific seccomp
profile to permit chroot; kernel capability checks still deny it outside the process's own user
namespace. A bounded non-root container namespace/chroot diagnostic succeeded with read-only root,
cap-drop=ALL and no-new-privileges. Full Chromium/Reddit collection still awaits a free resource slot.
Do not weaken the Chromium sandbox to work around site access failures. Later final SSH verification
was interrupted; reconnection confirmed bridge active, timer research still succeeding and panel-web
running. No successful rendered Reddit fetch is claimed by these checks.

Backup: `data/code-before-html-1793113029/`, consistent SQLite snapshot
`data/scout-before-html-1793113029.sqlite3`. Panel source: api.ts.before-html,
AdminReddit.tsx.before-html; rollback image: `infra-panel-web:before-html-20261027` exists.
Disable this lane by removing its call from research.py; preserve SQLite and broader discovery.
Restore individual files only, never reset unrelated Claude/owner changes.
`opportunity.py` also gained one explicit seeking-hosting-partner intent rule; to roll that part
back, remove the new first partnership entry from INTENT_RULES (it was added after the code backup).
