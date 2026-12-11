# Reddit collection and dashboard — verified 2026-10-28

Newer persistent ElianPC/laptop coordination supersedes this file's on-demand-only PC description:
read READER-NETWORK.md and the newest WORK-STATUS.md section for current operation.

This supersedes the earlier pending deployment/SSH/PC-offline notes. The requested dashboard is live;
physical Edge collection and actual imports succeeded. No further SSH approval is needed for this route.

## Dashboard fix and deployment

The reviewed candidate existed in SQLite, but production panel-api had neither SCOUT_BRIDGE_URL nor
SCOUT_BRIDGE_TOKEN in its environment or panel/api/.env. This was the actual connection failure.
Copied only those two settings securely from the existing home scout configuration; preserved other
production settings. Deleted temporary credential transfer files. Never put credentials in frontend code.

Deployed the already-built panel-web and recreated panel-api only, with:
ssh -J wulis mc-hetzner
cd /root/mc-server-hosting/infra
docker compose up -d --no-deps panel-web
docker compose up -d --no-deps panel-api

Both containers were verified running. From the running production API container, authenticated home
bridge /posts?view=queue returned HTTP 200 and the actual Reddit records. The deployed frontend bundle
contains “Reddit posts to review”. Authenticated browser rendering was not separately inspected.

UI: https://cubealp.com/admin/reddit
Main /admin now previews Reddit candidates. The scout distinguishes candidates from ready drafts,
collapses diagnostics, and supports direct /admin/reddit?view=all&q=POSTID links.
Home bridge prioritizes Reddit in the queue and supports exact ID search.

Rollback: infra-panel-web:before-visible-posts-20261028; production source
Admin.tsx.before-visible-posts / AdminReddit.tsx.before-visible-posts;
production panel/api/.env.before-scout-visible-20261028 (0600);
home data/bridge-before-visible-posts.py. Do not print .env contents or blindly restore all settings.

## Actual physical browser collection

Source: tools/reddit-scout/pc_physical_browser.ps1 and pc_collection_round.ps1.
Runtime: C:\Users\you\Documents\ElianPC-MCP-Workspace\cubealp-reddit-compare-20261027
Remote PC is ELIANPC; laptop running Codex is ELIAN.

Completed eight searches, 282 result cards across those query scans, and 34 distinct captured thread IDs.
An additional balanced pass repeated six searches (132 cards) to inspect threads missed when the first
busy community exhausted the opening budget. Do not add repeat-scan counts as unique new discoveries.
Search coverage flags mean the configured relative-date boundary was reached; they do not guarantee
every Reddit result or comment was retrieved. Thread-opening budgets are separate from search coverage.

Queries are newest/week searches in Minecraft (server host), MinecraftServer (hosting),
ModdedMinecraft (server), ModdedMC (server), cobblemon (server), allthemods (server host),
fabricmc (server help), and aternos (modpack). URLs and scroll counts are in saved summaries.

Evidence folders:
- round-20261028-090929: four captures; stopped on ambiguous title.
- round-20261028-091525: six captures / 36 cards; stopped on a PowerShell card-count aggregation bug.
- round-20261028-091740: completed remaining seven searches, 246 cards, 20 captures.
- round-20261028-092747: completed six balanced searches, 132 cards, eight more captures.

Reader fixes from actual runs: focus Edge before document discovery, wait for accessibility,
wrap Document results as arrays, cache process Handle before reading ExitCode.
Ambiguous/missing title anchors now skip that title without sending input; other verification,
focus, desktop-lock or canonical-URL failures still stop the round. Partial card/progress files save
before thread opening. Parent lease prevents simultaneous collectors; temporary awake request is
released at exit. Default limit is 16 scrolls/query, 20 threads/round, four threads/query, 15 minutes.
Recent captured titles from the last eight summaries are skipped for six hours.

The collector stays on the owner's already verified physical Edge session. No Playwright installed
on the PC, no cookies/clearance tokens copied to Linux, no CAPTCHA solving, no posting/DM/voting.
It is on-demand, requiring the custom MCP's local Yes. No unattended PC scheduled task was installed.
Start-Process may cause the MCP request to report timeout although the round continued/completed:
read collection-progress.json and collection-error.log before retrying. A Python detached child
returned a PID but did not advance progress; a PID alone is not evidence of a running collection.

## Imports and qualification

pc_import.py accepts {summary:{...}, captures:[{meta:threadEntry,snapshot:actualThreadJson}]}.
UTF-8 bundles are on wulis under data/pc-round-*-20261028.json. Imports use the research lock and a
consistent SQLite backup, scout-before-pc-import-EPOCH.sqlite3. A lock conflict occurred during a
scheduled research run; it was respected and the import retried after the run finished.

Author-body extraction stops before vote markers, ads/comments. Evidence uses
physical_browser_accessibility / relative_day. Relative dates carry +/- one day uncertainty.
Full comments, exact date, current rules, edition/region/budget and actual product fit remain checks.
Answered/dismissed/duplicate/excluded/expired records are preserved. No promotional drafts approved.

Verified final queue (also returned by the running production API container):
- 1xh3fvl: Need some help hosting my own Xmas server or realm — score 88, new held candidate.
- 1xh3u7k: need a clear lag/item clear fabric mod for 26.3 — score 62, help first;
  hosting promotion is not yet justified.
- 1xe7c27: How do you guys play Minecraft with 5–10 friends? — existing, score 40.

The final eight-thread import completed: eight excluded, no additional eligible candidate.
Of 34 distinct captured IDs: three held review candidates, two previously answered, 29 excluded.
Prior answered records 1xc8pmk and 1xch95f remained answered. Many other captures are provider ads,
recruitment, free-only requests, unsupported Bedrock/network requirements or below the age-decayed
review threshold. Do not call all captures advertising opportunities or lower the threshold to fill a quota.

Actual captures prompted fixed provider-ad/sponsorship-offer exclusions, explicit “needs to be free”
recognition, and allowing known Minecraft community context when an OP does not repeat “Minecraft”
in their text. Existing terminal exclusions were not reopened. No resource/rate budgets were raised.
Importer counts now account for records already excluded by ingestion and retain proper below-threshold
reasons. Source compilation and PowerShell parsing passed; no hosting test suites or customer fixtures ran.

## Home autonomous discovery and limitations

Canonical source: C:\MC-Server-Hosting\tools\reddit-scout
Runtime: /home/you/cubealp-scout
Bridge: cubealp-scout-bridge.service, private Tailscale binding.
Research: cubealp-research.timer every 15 minutes; active/waiting verified.
Existing AI timer, customer > pack lab > scout guards and Ollama settings are unchanged.

research.py's 48 focused queries and independent-engine fallback remain deployed. The 09:30 UTC
scheduled run completed two Bing/Yahoo searches with zero results; Brave was cooling down until
09:46 UTC. Direct Linux Reddit remains network-security blocked with normal backoff. The successful
new physical captures do not prove that the autonomous Linux browser can read Reddit.

Continue from AGENTS.md / WORK-STATUS.md / REDDIT-SCOUT-HANDOFF.md and this file. Do not use old
expired Tailscale sign-in links: the existing key-authenticated jump route through wulis works.
Preserve unrelated dirty source files and production customer services. No credentials in handoffs.

A prior wake-service diagnostic accidentally printed unrelated credentials in this private chat.
Values were not copied into source/docs or used for this task. Do not share that raw output;
rotation was not attempted without understanding dependent services.
