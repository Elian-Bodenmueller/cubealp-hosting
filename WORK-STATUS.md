# Current work status — 2026-10-26

## Newest — 2026-10-29 evening (Claude): scout no longer queues non-customers

Reviewed the 11 open Reddit candidates: none was a real ad opportunity (recruitment, investor search,
competitor review, Bedrock/Switch players, join-seekers). New `opportunity.not_our_customer` (used by
scout.ingest and requalify): recruiting players/staff/partners/investors, Bedrock/console/Geyser players
(CubeAlp is Java-only), and host reviews/complaints - unless the post actually asks for a host
(`HOST_REQUEST`: which/best/recommend/alternative ... host, or looking for/need a host; "to host" as a
verb doesn't count). PLAYER_SEEKING now also matches plural "servers". 2 new unit tests (26 pass);
none of the owner's answered posts would be excluded. Deployed to wulis (backup
`data/code-before-filters-20261029/`), requalify excluded 8; open queue now 3 (beginner modpack question,
5-10 friends question, world-border question).

## 2026-10-29 evening (Claude): capacity = exactly 2 Standard servers, Pro off

Owner approved "option A". Hetzner `panel/api/.env` (backup `.env.before-2standard-20261029`): NODES home
budgetMb 8448 -> 10752 (= 2 x Standard container 5376), NODE_OVERBOOK 1.5 -> 1 (sell only what can run
awake at once), new DISABLED_PLANS=pro. capacity.ts: disabled plans and plans no node can run awake are
unavailable (availability + planAvailable). Verified live: home free 10752 MB = 2 Standard slots, hetzner
0 Standard (1 Starter), /api/public/availability {"starter":true,"standard":true,"pro":false}.
Pro stays off until a bigger node: Pro awake = 10.5 GB vs ~10.2 GB really free on wulis (11.8 GB total).
Rollback: image `infra-panel-api:before-2standard-20261029`, `capacity.ts.before-2standard-20261029`, the .env backup.

## 2026-10-29 evening (Claude): plan-first builder LIVE

Deployed (owner approved): no trial, modpack support per plan, public /create builder, pay at the end.
Then reordered per owner: 1 plan (from `?plan=`; landing/pack-page plan buttons pass it) -> 2 what to play
(tested list filtered to packs that fit the plan via ModpackPicker `fitsPlan`, count "173 run on Standard
(8 need a bigger plan)"; Starter forces plain + explains, with a switch button; a pack needing Pro offers
the switch) -> 3 name -> Create server -> account -> Stripe -> server auto-created from the draft.
Verified in the browser (desktop + 375 px, no overflow): plan preselect, filtered count, Starter note,
account step. NOT exercised: a real payment and the post-payment auto-create (needs a real checkout).
Rollback: `infra-panel-{api,web}:before-builder-20261029`, web also `before-planfirst-20261029`;
sources in `/root/mc-server-hosting/.before-builder-20261029/` and `.before-planfirst-20261029/`.

### Build notes (pre-deploy)

Owner decisions: remove the 7-day trial; make clear which plans run modpacks and why; customers set the
server up first and pay last.
- shared: `TRIAL_DAYS = 0` (checkout/billing status/UI/scout drafts respect 0; already-trialing subs run out).
  `PlanDefinition.modpacksSupported` (Starter false: packs need 2.5-3.5 GB per pack lab); plan copy explains why.
- API: create/recreate refuse modpacks on plans without modpack support; `/modpacks/*` public (per-IP 300/10 min)
  for the builder; checkout `returnTo: "create"` -> success/cancel go to /create (fixed values only).
- Web: new public `/create` builder (modpack or plain, name, plan pre-selected from rulebook/lab, Starter greyed
  for modpacks with the reason) -> account inline -> Stripe checkout -> back on /create waits for the plan
  and creates the server from the browser-saved draft. Existing customers with a fitting plan skip payment.
  Landing/signup/plan buttons and pack pages point at /create (pack pre-searched, ?ref kept); login `?next=/create`.
- Pack pages: ref carry-over script, Christmas Dreams page, prices quote the pack's plan.
- Compiles (throwaway builds; generated pack pages checked). Not deployed: needs owner OK.

## 2026-10-29 ~15:35 Swiss (Claude): ElianPC remote pack-lab worker LIVE

Owner approved. wulis `~/.ssh/authorized_keys` got the restricted `cubealp-lab-elianpc` line (backup
`authorized_keys.before-lab-elianpc-20261029`); verified from ElianPC: coordinator answers, `id` refused.
ElianPC task "CubeAlp Lab Worker" (logon, hidden via conhost --headless, restarts, IgnoreNew) runs
`python3 packlab.py` in WSL; log `~/cubealp-lab/data/worker.log`. At start it waited: Windows free 4301 MB
< host_min_free_mb 4500. First remote result not yet observed. Rollback: unregister the task, remove the
key line, `docker compose -f ~/cubealp-node/infra/docker-compose.agent.yml down` in WSL.

### Setup notes (written before the owner OK)

- wulis: new `tools/pack-lab/lab_coord.py` (claims in data/coord.sqlite3, 45 min lease; queue from
  data/queue.json written by pack_queue; validated result merge under data/results.lock shared with
  packlab.py). Local slots claim as node "wulis". Deployed + lab restarted (backup
  `data/packlab-before-coord-20261029.py`). Offline-checked: claim order/skip, no double claim, submit only by
  holder, other commands refused.
- ElianPC WSL Ubuntu 24.04 (12 cores, 7.8 GB VM): docker.io from Ubuntu repo, mc-agent built from repo in
  `~/cubealp-node` (own random secret in agent/.env 0600, bound to 127.0.0.1, OOM adj 500), lab worker in
  `~/cubealp-lab` (config "worker", 1 slot, waits while Windows free RAM < 4500 MB; reads it via powershell
  interop), worker key `~/.ssh/cubealp_lab_ed25519`, wulis host key pinned in ~/cubealp-lab/known_hosts.
- PENDING owner OK: add restricted line to wulis ~/.ssh/authorized_keys
  `restrict,command="python3 /home/you/cubealp-packlab/lab_coord.py --node elianpc" <cubealp-lab-elianpc key>`,
  and a Windows logon task on ElianPC that starts the worker hidden (keeps WSL running).

## 2026-10-29 ~14:20 Swiss (Claude): pack lab runs 2 tests in parallel on wulis

- packlab.py: `parallel` slots (config 2), ports 31900+slot. First test still needs its full container
  limit + reserve free; a further test needs `expected_test_mb` (3500, measured: median 2.5 GB, p90 3.5 GB)
  + reserve, judged by real MemAvailable, and waits `start_spacing_s` (180). Watchdog cancels the newest
  test below `hard_floor_mb` (1536); cancelled tests go back to retest.txt. CPU guard: only 1 slot while a
  customer server runs on the node (2 tests = 100 % of wulis' 4 cores, load ~4.6). Backups
  `data/packlab-before-parallel-20261029.py`, `-before-cpu-guard-`, `config-before-parallel-20261029.json`.
  Observed: 2 tests, 8.4-10.5 GB free; CPU saturated, so 3 slots would cause false timeouts.
- Owner: don't use the laptop; use ElianPC (+ Hetzner, + wulis). Hetzner unsuitable (3.8 GB total, runs
  panel/db/luminblox/customers). ElianPC worker needs WSL first (owner: `wsl --install -d Ubuntu-24.04`).

## 2026-10-29 afternoon (Claude): goal 1000 working packs

- Owner goal: 1000 verified working packs (to advertise only once the lab confirms 1000). Lab config
  `top_packs` 1000 -> 1600 (repo + wulis, backup `data/config-before-1600-20261029.json`), lab restarted.
- Extra test runners proposed: laptop ELIAN (31.5 GB, 16 threads, 663 GB free) and ElianPC (15.8 GB,
  12 threads, 288 GB free). Neither has WSL/Docker; owner must run `wsl --install -d Ubuntu-24.04` (admin,
  reboot). Planned design: packlab worker mode + local mc-agent in WSL Docker, claiming jobs from a wulis
  coordinator over a restricted forced-command SSH key (like reader_fleet), results merged into results.json.

## 2026-10-29 afternoon (Claude): pack failure round 5 DEPLOYED

Owner approved. Agent on wulis + Hetzner (rollback `mc-agent-mc-agent:before-fixes-20261029`, sources
`<repo>/.before-fixes-20261029/agent-src.tgz`), panel-api + panel-web (`infra-panel-{api,web}:before-fixes-20261029`,
206 rules loaded). 54 fixable failed packs queued in `~/cubealp-packlab/data/retest.txt` (~6 h at ~7 min each).

### Build notes

Lab: 253 packs tested, 181 work (173 Standard, 8 Pro), 72 fail. Fixes written and compiled:
- Modrinth slugs with dots ("create.ultimate", "minecraft-1.30-update") were rejected by agent + panel
  (8 create_failed packs; customers would get an error too). Regex now `^[a-z0-9][a-z0-9._-]{0,99}$`.
- packRepair read only 1500 log lines; big Forge packs restart and scroll the crash report away, so
  CIT Resewn / Better Clouds were never seen. Now 8000 lines, last *failed* attempt (`lastFailedAttempt`).
  Offline: 3 more packs get a culprit. Overrides exclusions get a leading `*` (prefixed names like
  "[钌] ruok-forge_…"), in packRepair and the rulebook install path.
- Rulebook manual rules: mcf forceInclude flywheel; mods-for-lucky-block-race exclude litematica-printer;
  horizons1/dbs-minecraft-plus/dbs-minecraft-refined exclude DistantHorizons; unsupported: jojos-pack,
  terrafirmacraftmodpack, 3 damaged pack files (cobblemon-ori-starlight, low-spec-integration-package, twd),
  3 client FPS bundles (feather-boost, feather-launch-fix, optifine-for-fabric). Learned rules regenerated (188).
- Pending owner OK: agent (both nodes), panel-api + panel-web, then retest the fixable failures.

## 2026-10-29 ~10:00 Swiss (Claude): scout screening shares RAM with the lab; reader off-screen

- "Awaiting AI" backlog cause: scout.ai_blocked deferred on any fresh pack-lab flag, and the lab now runs
  continuously. New rule: allowed if MemAvailable minus the running lab tests' remaining headroom
  (limit - usage, via docker stats) >= min_available_memory_mb (4500); model unloaded after each batch.
  Customer flag still blocks. Deployed to wulis (backup `data/scout-before-labshare-20261029.py`); first
  pass ran 4 model calls (some timed out under lab CPU load), 15 RSS posts still new and draining.
- Windows reader: `display` option (see docs/READER-NETWORK.md), default off-screen window. Installed on
  the laptop; ElianPC not updated.

## 2026-10-29 07:20 Swiss (Claude): search, 500-pack lab and mobile layout DEPLOYED

Owner approved. wulis: bridge (backup `data/bridge-before-search-20261029.py`, service restarted) and
pack lab (`data/packlab-before-search-20261029.py`; the running age-of-berk test was interrupted and is
retested later). Hetzner: panel-api + panel-web, rollback `infra-panel-{api,web}:before-search-20261029`,
sources `/root/mc-server-hosting/.before-search-20261029/src.tgz`. Verified: live Modrinth search through
the deployed code marks cobblemon-fabric/cobbleverse/cobblemondelta tested; landing at 375 px has no
horizontal overflow and a one-line nav; signup checkbox beside its text. Signed-in panel on a phone not
viewed. Caching fixed after (panel/web/nginx.conf): HTML `no-cache`, /assets/ `max-age=31536000, immutable`,
other files 1 day; verified on /, /dashboard, a CSS asset and a texture. Rollback
`infra-panel-web:before-cache-20261029`, `panel/web/nginx.conf.before-cache-20261029` on Hetzner.

### Build notes

- Pack lab: queue now uses server_side required OR optional (same as the picker); top_packs stays 1000,
  ordered by downloads, so the top 500 come first (~7 min each, one at a time: two parallel 4 GB tests
  don't fit safely next to customers on 11.8 GB). Bridge `/packlab` adds versionId, returns up to 1200.
- Search: panel-api `source=tested` searches a catalog of lab-verified packs (bridge live results, rulebook
  fallback, Modrinth metadata, 10 min cache) with prefix/typo/synonym matching; all Modrinth results carry a
  `tested` badge. Picker: "✓ Tested on CubeAlp (N)" tab by default, selects the verified version, explains
  the plan fit. Checked offline (cobblemom→Cobblemon, xmas→Christmas Dreams).
- Mobile: shell column minmax(0,1fr), grids minmax(min(X,100%)), sticky compact phone header with a
  swipeable menu, tables scroll in place, 16px inputs, no nested modpack scroll, landing nav no-wrap,
  signup checkbox beside its text. Panel pages not viewed signed-in.
- All compile in throwaway builds. Pending owner OK: bridge + lab on wulis, panel-api + panel-web.

## 2026-10-28 18:05 Swiss (Claude): custom server addresses + own domains DEPLOYED

Owner approved. DB dump `/root/cubealp-backups/db/before-addresses-20261028-1603.dump` (0600) taken first.
panel-api + panel-web rebuilt; rollback `infra-panel-{api,web}:before-addresses-20261028`, sources in
`/root/mc-server-hosting/.before-addresses-20261028/src.tgz`. Columns + unique indexes present; API
started cleanly. No active servers existed at deploy time (routes.json legitimately empty), so routing
of a chosen name / own domain and wake-up via them are not yet observed with a real server.

### Build notes

- Schema: `servers.address_name`, `servers.custom_domain` (+ partial unique indexes on non-deleted rows).
  router.ts maps slug, `<address_name>.<each domain>` and the custom domain; `hostname` = displayed address
  (custom domain > name > slug), recomputed at API start. Scaler wake-up now looks up slug/name/domain
  (also fixes trailing-dot+port parsing). API `PUT /servers/:id/address`, `PUT /servers/:id/domain` (DNS
  proof: CNAME or `_minecraft._tcp` SRV to this server's address, or TXT `_cubealp.<domain>` =
  `cubealp=<slug>` plus A record to our IP). UI: "Server address" card on the Settings tab.
- API and web compile in throwaway builds; address helpers checked offline. *.cubealp.com wildcard
  resolves to 203.0.113.10. Deploy = panel-api + panel-web (schema change is additive); not done yet.

## 2026-10-28 ~17:00 Swiss (Claude): modpack picker uses lab results

- `panel/web/src/components/ModpackPicker.tsx`: "✓ Tested · Standard/Pro" badge from the rulebook, per-pack
  plan advice on selection (warns when the chosen plan is smaller), untested advice now 4 GB (was a blanket
  "6 GB+"), and "Tested picks" one-click searches (Christmas Dreams, Cobblemon, COBBLEVERSE, Create+,
  Homestead, Prominence II; only shown if they have a lab rule). Rulebook regenerated (113 learned).
- Deployed panel-web + panel-api; rollback `infra-panel-{web,api}:before-picker-20261028`. Public site
  loads with no console errors; the signed-in picker itself was not viewed (no login used).
- Legal drafts written in `panel/web/src/legal/content.tsx` (Impressum, Terms, Privacy, from the platform's
  actual behaviour) with [[PLACEHOLDERS]]; `PUBLISHED = false`, preview via `/impressum?draft=1` once
  deployed. Compiles (throwaway build); NOT deployed. Owner fills placeholders, ideally legal review.
- Website gaps still needing the owner: empty Impressum/Terms/Privacy while live payments are on,
  SMTP empty (password reset mails not sent), CF_API_KEY empty (CurseForge off), trial is the 2 GB plan.

## 2026-10-28 16:36 Swiss (Claude): pack lab round 4 deployed

Owner approved. Agent on both nodes (rollback `mc-agent-mc-agent:before-labfix-20261028`), panel-api +
panel-web (`infra-panel-{api,web}:before-labfix-20261028`, 117 rules loaded, Failures-only UI live),
pack lab (backup `data/packlab-before-labfix-20261028.py`). Sources backed up in
`<repo>/.before-labfix-20261028/src.tgz` on each node. Lab queue: 8 Christmas packs (for Reddit post
1xh3fvl; draft reply given to owner, promotional part held pending r/Minecraft rule check), then
hope-and-despair, chocolatemodpack, bmc3. First test christmas-dreams started 16:35 Swiss.

### Details (written before deploy)

- Retests: hollowknight and new-berks-dawn now boot (rules regenerated: 112 learned). Still failing:
  undertale (libjf preLaunch, whack-a-mole) and supernova-empires-2 (two conflicting CraftStudioAPI) ->
  manual `unsupported` rules. hope-and-despair failed before the `+` overrides fix; chocolatemodpack and
  bmc3 lost repair rounds because jar inspection needed a running container.
- packRepair: `serverShell` inspects/removes jars via a short-lived helper (same image, /data volume,
  no network, 256 MB) when the container is down; cleanly stopped servers are skipped.
- Lab records rulebook refusals as `unsupported`; admin Pack lab card (already live) gets a
  "Failures only" toggle and labels for the newer causes. Lab already runs continuously (12 h refresh,
  14-day retest, up to 1000 popular packs). To queue after deploy: hope-and-despair, chocolatemodpack, bmc3.

## 2026-10-28 ~17:10 Swiss (Claude): server status sync

- Stale statuses: servers.status was only corrected by the detail page's stats poll; start/create wrote
  `running` before boot. New `panel/api/src/statusSync.ts` polls each non-deleted, non-provisioning,
  non-suspended server's agent status every 20 s (compare-and-set, sleeping/stopped kept); start/create
  now write `starting`. Deployed panel-api only; rollback image `infra-panel-api:before-statussync-20261028`,
  sources `*.before-statussync-20261028`. Verified: agents receive ~3 status calls/min per polled server.
- Orphan found: `yes-859307` (row deleted, node home) kept running. Agent `deleteServer` swallowed all
  stop/remove errors, so a failed delete (likely during an agent restart) reported success. Owner confirmed
  the delete; finished via agent `DELETE /servers/yes-859307` (container, volume, backups removed). No other
  orphan containers/volumes on either node. Source fix (only 304/404 ignored) in agent/src/docker.ts
  deployed to both agents (rollback image `mc-agent-mc-agent:before-deletefix-20261028`); health OK.
  sg/yess were then put to sleep by the idle sleeper (normal; wake on join).
- Storage cleanup on wulis, owner-approved item by item: 77 GB -> 37 GB used (73 GB free). Deleted the
  our-modded-world rollback container + volume mc-data-our-modded-world-4f640e (customer server deleted
  2026-10-26); Ollama models codex-32b-ultra-low, qwen2.5-coder 7b/7b-instruct/3b, qwen3-vl (kept gemma3:4b,
  the only model the scout uses; Ollama not restarted); 15 stopped tutti-watch-rollback-* containers and
  16 old tutti-watch tags (running tutti-watch and its image strict-pricing-20261018b kept); 5 old VS Code
  server versions (kept newest); dangling image layers. Remaining: images 11 GB, home 7 GB, journal 3.2 GB
  (needs sudo), build cache 2.3 GB, Codex fixture servers kept.

## 2026-10-28 ~16:30 Swiss (Claude): modpack rulebook deployed, storage cleanup

- Rulebook `shared/src/packRules.ts` (+ generated `packRules.generated.ts`, 114 rules from pack lab
  results via `tools/pack-lab/export_rules.py`; workflow in tools/pack-lab/README.md). Agent
  `docker.ts` applies exclude/forceInclude at create (replaces the hardcoded Zombie Invade fix) and
  refuses unsupported packs; panel-api hides/refuses them (replaces UNSUPPORTED_MODRINTH_PACKS).
  Reactive packRepair remains the fallback; it now keeps rulebook name parts in MODRINTH_EXCLUDE_FILES.
- Deployed agent on wulis + Hetzner (per-node AGENT_TAILSCALE_IP/MC_OOM_SCORE_ADJ), panel-api on Hetzner.
  Health OK; panel-api loads 114 rules. Rollback: images `mc-agent-mc-agent:before-rulebook-20261028`,
  `infra-panel-api:before-rulebook-20261028`; sources in `<repo>/.before-rulebook-20261028/` on each node.
  Not yet observed: a new customer install using a rule (no create since deploy).
- Cleanup (owner approved): Hetzner removed unused itzg/bungeecord java21/java25 + build cache (20 GB free);
  wulis removed infra-mc-agent:latest, agent rollback-20261028b, old build cache (33 GB free). Kept:
  our-modded-world rollback container (9 GB, stopped), Codex fixtures, tutti-watch images, journal (sudo).

## 2026-10-28 afternoon (Claude): wulis reads Reddit itself via official RSS feeds

From wulis, Reddit's rendered pages and logged-out `.json` are blocked (403 / "network security"); the
egress is a residential Sunrise IP, so it's client-type blocking, not the IP. The public Atom feeds
(`/r/<sub>/new/.rss`) return 200. New lane `tools/reddit-scout/reddit_rss.py`, called first in
`research.py` under the existing research lock/timer (no new timer). Read-only, conditional requests,
only canonical posts of configured non-excluded communities, existing `scout.ingest` rules + AI triage.
- Verified real imports: manual run 15:05 Swiss (r/MinecraftServer, r/ModdedMC: 200 entries, 197 unseen);
  **scheduled** run 15:45 Swiss (r/cobblemon: 96 unseen, 83 passed rules, awaiting AI screening).
- Unauthenticated RSS is tightly rate limited: 429 after 1–2 feeds even at 20 s spacing. Any 403/429
  stops the lane and pauses it 30 min (or Retry-After). Self-tuning budget `kv reddit_rss_budget`
  (2 → +1 per clean run, −1 per 429, max 8); full feeds (100 entries) revisit after 5 instead of 10 min.
  Currently 1 feed per run, so the 8 communities cycle in a few hours — not exhaustive.
- New `opportunity.server_advert()` (SMP tag-style titles, discord/IP join ads) in ingest + requalify;
  widened "looking for ... server/smp" player-seeking match. Requalify excluded 17 open rows; owner
  decisions unchanged (19 before/after). test_scout 24/24 passes.
- No comments/search via RSS. OAuth keys in scout.env are still **empty**; a read-only Reddit API app
  is the proper route for volume, comments and search. Nothing posts, votes or messages.
- Backups on wulis: `data/research-before-rss-20261028-1404.py`, `data/scout-before-rss-20261028-1404.sqlite3`,
  `data/code-before-rss2-20261028-1409/`, `data/scout-before-rss2-20261028-1409.sqlite3` (times UTC).
  Rollback: copy those .py files back; the lane's state lives only in `kv reddit_rss_*`.

## 2026-10-28 15:30 Swiss (Claude): stuck starts, pack repair round 3, modpack denylist

- **Stuck "starting" cause:** Hetzner customer server dfbdgee-a8657c (Cobblemon GG) crash-looped on the
  client-only mod atlas-client; the Hetzner agent lacked round-2 repair. After deploy the agent excluded
  `atlas-client-1.3.0.jar` itself; server reported Done (135 s) and healthy at 15:29.
- **wulis load:** pack repair kept recreating/starting the retained `mc-our-modded-world-4f640e-rollback-*`
  container (300 restarts, 5.6 GB reservation). Owner approved: stopped it and set restart=no; data kept.
  Agent now skips names containing -rollback-/-repair-/-recreate-.
- `agent/src/packRepair.ts`: refuses exclusion tokens that are only ".jar" (chocolatemodpack booted with
  4 mods); overrides exclusions wildcard odd chars (`+`) and cover `mods/*/`; Forge 1.12 duplicates drop
  the top-level copy (subfolder copy is re-extracted); eventbus/coremods etc. are platform jars; new
  rule drops optional perf mods (modernfix, lithium, …) on "loaded too early" mixin failures. Checked
  offline against all lab logs: hits only hollowknight (modernfix), undertale (lithium), supernova.
  Deployed to wulis and Hetzner; rollback tag `mc-agent-mc-agent:rollback-20261028c`, source copies
  `agent/src/packRepair.ts.before-20261028c`. Hetzner compose needs `AGENT_TAILSCALE_IP=100.64.0.11
  MC_OOM_SCORE_ADJ=800` (as in infra/deploy-agent.sh); without them it binds wulis' IP and fails.
- `tools/pack-lab/packlab.py`: waits up to ~6 min per repair round; fewer than 10 loaded mods = fail
  `mods_missing`. Deployed (backup `data/packlab-before-20261028c.py`); queued retests: chocolatemodpack,
  new-berks-dawn, supernova-empires-2, hollowknight, undertale, better-mc-fabric-bmc3.
- Panel: `UNSUPPORTED_MODRINTH_PACKS` in panel/api/src/routes/modpacks.ts hides 9 broken packs from
  search and refuses them on create/recreate (bmc2, bmc4, sunlit valley, heropack, minecolonies-plus,
  aether-enhanced, mustard-virus, mythical-network-cobblemon, minedave). panel-api only rebuilt;
  rollback image `infra-panel-api:before-denylist-20261028`. Remove an entry when a newer version boots.
- Storage: wulis 69 % (tutti-watch images ~5 GB, 3.2 GB journal needs sudo), Hetzner 38 %. Nothing deleted.

## Newest — 2026-10-28: coordinated persistent PC/laptop reader network

Read docs/READER-NETWORK.md. Windows task CubeAlp Reader is installed on ElianPC and laptop ELIAN,
runtime C:\Users\you\Documents\CubeAlpReader. Separate persistent Edge profiles and per-device
restricted Ed25519 keys connect over private Tailscale SSH to reader_fleet.py on wulis. No new listener.
One atomic lease, preferred PC / laptop fallback, renewal/fencing, shared query progress and automatic
server ingestion. Both actual authenticated heartbeats verified. Dashboard Browser readers is deployed.
Four isolated coordination checks passed; arbitrary remote-command attempt was rejected. No hosting
customer tests/fixtures or unrelated service changes. Existing AI/resource guards remain intact.

Initial fresh laptop profile met a Reddit gate; fleet paused correctly. Owner explicitly confirmed
both profiles verified with visible results. Closed only the two dedicated manual setup windows,
then resumed. Unattended result parsing exposed dates hidden inside shadow roots; reddit_html.py now
uses faceplate-timeago ts as well as time datetime. Actual supplied seven-card source still yields all
seven exact dates when inner time tags are removed. Actual ElianPC batches were ingested (initially
six threads in three batches). Stopping only its reader task caused laptop ELIAN to claim the lease
and complete actual Reddit searches; then ElianPC's task was restored and regained the preferred
role after the laptop job completed. Both tasks remain enabled. Shared challenge pauses require
owner action. Some search coverage is incomplete and must not be described as exhaustive.

The older on-demand-PC-only notes below describe the preceding stage, superseded by the network.

## Latest — 2026-10-28: dashboard LIVE; PC collection and imports completed

Read docs/REDDIT-EXPANSION-2026-10-28.md for continuation and actual evidence. The real visibility
failure was missing SCOUT_BRIDGE_URL/TOKEN in production panel-api. Restored only those two private
connection settings, activated the built frontend, and recreated panel-api/panel-web only. Running
production API now returns HTTP 200 and three actual Reddit queue records; deployed bundle includes
the main-admin post preview. Authenticated browser rendering was not separately inspected.

Existing key SSH route works: ssh -J wulis mc-hetzner. Do not request another expired Tailscale check.
Eight physical Edge searches loaded 282 result cards; 34 distinct threads were captured/imported.
Repeated six searches with balanced per-community thread limits; repeated cards are not new discoveries.
Two new held review items: 1xh3fvl (Christmas modded server, score 88) and 1xh3u7k (Fabric mod help,
score 62, help first). Existing 1xe7c27 remains score 40. Two previously answered records preserved;
29 other captured threads excluded. No approved promotional draft or outreach.

PC reader now skips ambiguous title links without input, saves partial progress, limits four thread
opens/query and avoids reopening recent captures for six hours. Uses the unlocked, manually verified
owner Edge session and local MCP Yes; no unattended Windows task, cookies transfer or CAPTCHA bypass.
Actual metadata/body/evidence imported under the research lock with consistent SQLite backups.
Provider ads, explicit free-only wording and known-community context filters improved from real captures.
Python compilation/PowerShell parsing passed; no hosting test suites or customer fixtures.

Home research timer active every 15 minutes. Linux Reddit remains network-security blocked; the
09:30 UTC index fallback run returned zero results while Brave cooled down. Physical success is not
proof of autonomous Linux browser access. Customer/pack-lab priorities, Ollama and budgets unchanged.
Rollback/source paths and exact capture folders are documented in the expansion handoff.

## Latest — 2026-10-27: Linux / physical-PC comparison completed (Codex)

Read docs/REDDIT-COMPARISON-2026-10-27.md. Linux Chromium launches but Reddit returns a network-
security block, **not a CAPTCHA**. Dashboard updated with actual evidence/backoff. Physical Edge on
ElianPC works after the owner manually completed verification; seven Cobblemon cards became 14
then 21 with scrolling. Source: tools/reddit-scout/pc_physical_browser.ps1; on-demand MCP reader.

New conditional thread r/Minecraft 1xe7c27 (5–10 friends) added with score 50, needs_source_check,
no draft. Relative date, edition/region/budget, complete discussion and current rules remain checks.
Fixed free-only false negatives exposed by the real free-vs-paid comparison. Browser can run during
pack tests only with extra 512 MB reserve; customer/load/RAM safeguards and browser caps unchanged;
AI still pauses. Compilation/focused checks passed. No outreach or customer-service changes.

Owner requested laptop AC wakefulness: ELIAN sleep/hibernate disabled on AC, battery unchanged.
ElianPC was targeted first and also changed; previous AC values unavailable for exact restoration.

## Newest — 2026-10-27: rendered Reddit search/thread collector (Codex)

Owner requested general search-result scraping, individual thread inspection and adaptive scrolling.
Deployed reddit_html.py, reddit_browser.py, reddit_collect.py; integrated existing research/scout/
bridge and /admin/reddit UI. Read docs/REDDIT-HTML-COLLECTOR.md for full details and rollback.

- Six verifiable search links; deep initial scrolling and incremental overlap checks. Failed lazy
  loading/missing timestamps/budget exhaustion leave coverage incomplete and retain the checkpoint.
- Thread text/visible comments support exclusion of ads, solved needs, repeat CubeAlp mentions and
  bad fit; viable posts are help-first or potential disclosed mention. Rules/posting remain manual.
- Actual pasted search yielded seven results. Actual example thread yielded its body + one bot reply,
  correctly rejected as recruitment. Python compile and remote panel production build passed.
- Only scout bridge/panel-web restarted. Consistent SQLite/code backups and panel rollback image
  exist. Sandboxed ephemeral browser capped at 512 MB / 0.25 CPU. Initial collector call deferred
  for active pack-lab needs-room flag; successful live rendered discovery is not yet verified.
- Subsequent scheduled attempt exposed a renderer sandbox chroot denial. Fixed the renderer-only
  seccomp profile; non-root namespace/chroot diagnostic passed with all capabilities dropped and
  no-new-privileges. Full rendered Reddit fetch still awaits resources. Reconnection after an SSH
  interruption confirmed bridge active/panel-web running and broader scheduled research succeeding.

## 2026-10-28 11:15 (Claude): second pack-repair round for the remaining failures

- Of 20 failures, 11 were fixable. `packRepair.ts` now also finds client-only mods by (a) Fabric mod id
  (`entrypoint … provided by 'x'`, `Mixin prepare for mod x failed`, `Attach error … from mod x` followed
  by `in environment type SERVER` / `HeadlessException` / missing `net.minecraft.class_N`), mapped to a
  jar via its fabric.mod.json/mods.toml; (b) Forge crash-report `Mod File:` blocks with client-class
  errors; (c) Forge 1.12 duplicate mods. Exclusions use a safe filename part (names like `[物品] x.jar`).
  Checked offline against all lab logs: exactly lilac, ardasettings, holdmyitems, slyde, macrokeybinds,
  spb-revamped, macos_input_fixes; no hits on unrelated mods.
- Deployed on wulis only (rollback tag `mc-agent-mc-agent:rollback-20261028b`). **Hetzner agent NOT
  updated** (deploy needs owner approval this session); copy `agent/src/packRepair.ts` + targeted rebuild.
- Pack lab: `data/retest.txt` (one slug per line) is tested next regardless of age; 11 packs queued.
- Not fixable here: CurseForge-only (bmc2, bmc4, sunlit valley), missing Forge installer (heropack,
  minecolonies-plus), aether-enhanced metadata, pack bugs (mythical-network mixin target, mustard-virus
  1.12 mixin, minedave unset config).

## 2026-10-28 morning (Claude): pack lab analysis and fixes

- Pack lab had tested 151 packs (90 boot). Real causes after reading the logs: ~27 client-only mods,
  8 missing deps, 7 mixin crashes, 3 CurseForge-only, 2 missing Forge installers, 1 resource-pack
  download, a few genuine pack bugs. The lab's old diagnosis counted harmless mixin WARN lines.
- Agent (`agent/src/packRepair.ts`, deployed home + Hetzner via `ssh -J wulis mc-hetzner`): now also
  excludes client mods found via (a) jar-in-jar LWJGL parents, (b) first mod frame / Fabric `~[x.jar]`
  frame after client-class errors; max 5 repairs. Verified on real logs: Replay Mod, Progress Peek,
  IMBlocker, Telepistons. `agent/src/docker.ts`: Modrinth servers skip `resourcepacks/` and `shaderpacks/`.
- Lab diagnosis uses the last failed start attempt and ignores WARN/INFO; 46 fixable failures were
  removed from results.json (backup `results-before-rediagnose-*.json`) and are being retested.
- Scout: competitor creator/partner programmes and forum archive/tag pages are excluded (13 records);
  restored "free hosting only" in `opportunity.free_only`. 24 unit tests pass.

## Newest — 2026-10-27 afternoon: opportunity scout round 2 (Claude)

Owner asked Claude to improve the scout substantially, remove throttling and "train" the model.
Details: `docs/REDDIT-SCOUT-HANDOFF.md` → "Round 2"; evidence: `docs/OPPORTUNITY-RESEARCH-PLAYBOOK.md`
→ "Research round 2". Deployed on wulis (scout files, timers, SearXNG engines) and panel-web on Hetzner
(targeted rebuild). 24 unit tests pass. Backups: `data/scout-before-round2-*.sqlite3`,
`data/code-before-round2/`, panel `*.before-round2` files. Nothing posts, messages or votes.

Also today (hosting side, Claude): agent auto-repair for modpacks that mark a required library
client-only (`agent/src/packRepair.ts`, deployed to both nodes, commit f1be708); modpack SEO pages,
signup `?ref=` attribution (commit 7ab8fbc). Pack install results: Cobblemon/COBBLEVERSE/Cobblemon Delta/
Cave Horror OK on Standard; Prominence II and Homestead OK after auto-repair (Prominence needs Pro);
Better MC fails (CurseForge-only mods); Create+ to be retested.

## Latest update — 2026-10-27: integrated home-server Reddit scout

### Newest continuation: program researches opportunities itself

- Owner requested that Codex research first, record its method, then build similar autonomous
  research into the program. `docs/OPPORTUNITY-RESEARCH-PLAYBOOK.md` contains the actual source ledger,
  accepted/conditional candidates, rejected false positives and query-selection lessons.
- Active mode is `server_web` on wulis: `research.py`, private pinned SearXNG container
  (`cubealp-research-search`, loopback:8888, 256MB / 0.25 CPU), `cubealp-research.timer` every four
  hours. Bing search works; other source access challenges were not bypassed. No paid source.
- Codex desktop heartbeat `cubealp-reddit-discovery` is PAUSED. Windows/Codex need not remain on
  for the active server program. Hourly local Ollama screening remains on wulis.
- Research rotates demand, switching/setup, creator/modpack partnership, editorial and directory
  lanes. Daily bounded AI query planning and classification share an atomic 3-calls/rolling-hour
  budget and process lock. Existing general-purpose `gemma3:4b` is configured instead of the coder
  model; no model download or Ollama configuration changes.
- Observed bug: irrelevant model results with empty evidence were wrongly rejected. Fixed: only
  relevant results need an exact nonempty quote. Output lengths are bounded; failed classifications
  have at most two attempts; a private last-response file supports diagnosis. Observe the new
  general model on its next budgeted run; the current rolling-hour budget was already exhausted.
- Added platform/type/next-action fields to SQLite with a pre-column-migration backup. Guarded
  against stale model results overwriting owner answered/dismissed decisions.
- First autonomous run added two unverified index hits, subsequently dismissed by the owner.
  A broader run added 15 weak hits. Research-driven qualification excluded those 15 rival host
  partner pages, generic guides, official help pages, a Reddit mirror and a non-promotional Q&A site.
  Their records remain intact. No data deletion or override of owner dismissals.
- Supplemented with five researched candidates: three dated Reddit questions (Oct22/Oct24), two
  conditional editorial/referral channels. Curated scores/reasons distinguish explicit demand from
  inferred opportunities. Source/policy checks remain held; no claim of an available partnership.
- Review queue shows screened/curated opportunities; raw hits go to Awaiting AI. UI now says
  Opportunity scout, with source/type/next-action details. No automatic comments, messages, votes,
  submissions or purchases. No community rule hashes approved. Coverage/lead quality not guaranteed.

The older notes below describe previous stages and are superseded where they conflict.

Read `AGENTS.md` and `docs/REDDIT-SCOUT-HANDOFF.md` first for this feature.

- Owner explicitly chose home server wulis for efficient local Ollama screening and requested
  integration into CubeAlp's existing dashboard plus continuation documentation for Claude.
- Reworked `/admin/reddit` into the scout review workspace; added admin-only sidebar navigation.
  Existing login/admin checks remain. API proxies only three bounded operations to the private bridge:
  overview, post listing and local responded/dismissed state changes.
- Canonical Python source is `tools/reddit-scout/`; live at `/home/you/cubealp-scout` on wulis.
  Hourly user timer, linger enabled. Existing `qwen2.5-coder:3b` used locally; no Ollama config changes.
- Private bearer-authenticated bridge runs on Tailscale `100.64.0.10:8788` with 64 MB/5% CPU limits.
  Secrets generated privately in home scout.env and live panel API .env, both mode 0600.
  No secret values were printed or placed in frontend code. Never sync a local API .env over live env.
- Removed startup of the old TypeScript/Anthropic finder. Its source and Postgres tables remain intact.
  No historical Reddit records were deleted/migrated. New SQLite has eight preseeded handled IDs
  (seven answered threads plus one crosspost).
- API and web production builds passed. Read-only live checks: unauthenticated admin overview 401,
  authenticated admin overview 200, handled listing 200 with eight records, non-admin role 403;
  bridge without bearer token 401. Admin overview returned the actual home-server status/config.
  Browser navigation correctly redirected an unauthenticated user to login; full signed-in UI visual
  review remains for the owner/Claude. No new hosting test suite, customer, charge or Minecraft fixture.
- Targeted panel-api/panel-web replacement only; mc-router, Postgres, Caddy and home mc-agent untouched.
- Predeployment rollback Docker tags could not be created (old image references unavailable).
  Rollback requires file-specific prior Git source + targeted rebuild; no rollback image tags exist.
- Initial unrelated worktree edits (`agent/src/index.ts`, `agent/src/packRepair.ts`) were preserved.

Still blocked: approved Reddit API credentials. No community rule hashes approved, so promotional
drafts remain held. No live discovery run or real-candidate mark/copy workflow has been verified.
The worker is scheduled but reports SETUP REQUIRED; do not describe it as actively finding leads.

Older sections below are historical snapshots and may not reflect current hosting configuration.

Read HANDOFF-CODEX.md for architecture and original rules. The latest user
instructions below override older workflow instructions where they conflict.

## Latest user decisions

- Stripe is the priority.
- User explicitly authorized LIVE real payments, replacing test-mode-only.
- User explicitly requested no further testing. Do not create charges or run
  test suites/smoke tests unless asked again. Deployment builds are still needed.
- Finish Stripe plugin setup, then give Claude a prompt for the remaining work.
- No permission was granted to raise the 6144 MB Minecraft cap, delete customer
  data, choose an email sender, or choose alert destinations.

## Completed

- Git initialized; .env secrets ignored. Initial commit 5ab35a0.
- Billing lifecycle/portal/plan checks implemented in commit 071376c, subsequently
  extended for explicit live mode and isolation from unrelated Stripe businesses.
- Through Stripe plugin: created live Starter CHF6/month and Standard CHF12/month
  products/prices, dedicated cancellation/payment-method portal, and signed
  lifecycle webhook. IDs are in README.md and CLAUDE-HANDOFF.md.
- Webhook signing secret, live-mode flag and portal ID saved in ignored local
  panel/api/.env; deploy-panel.sh copied them to Hetzner. Never print the values.
- Latest panel deploy build passed and containers started. Agent deploy also
  passed. No tests run after the owner said to stop testing.
- Recreate tab implemented: server-name confirmation, preserve existing files
  under .previous-installations/recreate-<uuid>, same address/port/RAM, retain a
  stopped original container, rollback on normal failure, disk checks and
  maintenance guards. Existing archives survive ordinary backup restores.
- Before the no-testing instruction: live recreation fixture returned success;
  preserved sentinel was readable through the authenticated API; confirmation
  and authentication guards returned400/401; isolated archive/readiness checks
  passed. This was not a paid checkout test.

## Stripe activation blocker

STRIPE_SECRET_KEY is absent. The MCP plugin has no operation to mint/retrieve
backend API keys; its OAuth connection is for the agent, not the deployed app.
Owner must place a live restricted key (rk_live_, preferred) or live secret key
(sk_live_) into panel/api/.env. Never ask for its value in chat or harvest keys
from unrelated projects. Do not claim ordering is operational before this.
After the owner adds the key, redeploy the panel. No automatic tax is enabled;
registrations/obligations need owner review. No customer or charge was created.

## Original failed Minecraft server

Server db3eefb7-09ff-457c-87fe-d169e3a47d9b / our-modded-world-4f640e used Zombie
Invade100Days 2.3-Fix, Minecraft1.20.1, 4GB heap /5376MB container reservation.
Forge crashed on four client mods: Hide Key Binding, CIT Resewn, Just Enough
Characters, IMBlocker. Preserved copies in disabled-client-mods, then added
Modrinth download and overrides exclusions for this pack and deployed the agent.
Startup progressed through mod loading to world generation, but the original
server was deleted through the platform while repair was ongoing. Do not undo
that deletion. Retained stopped container:
mc-our-modded-world-4f640e-rollback-1793032429774.
No final player connection was verified before deletion. Health-aware statuses
now distinguish starting/unhealthy from a ready server.

## Test fixture cleanup/state

Fixture46813520-51a7-43d8-8b6b-42129e33cad0 / codex-recreate-smoke-test-de0139 was
stopped and its exact DB row markeddeleted so it no longer reserves RAM. Its
files/containers were preserved; no fixture/customer volume was deleted. A
stopped pre-recreation container also remains. Do not start them automatically.

## Remaining work and limitations

See CLAUDE-HANDOFF.md. Important: durable recovery after an agent process dies
mid-recreation is not implemented. Do not deploy/restart the agent during one.
Old installation archives are local only and excluded from ordinary backups.
RAM requirements per modpack are not yet verified/enforced.6GB heap needs7936MB
container reservation; the owner has not approved changing the cap or pricing.

Parallel/unrelated local changes appeared in velocity.ts, web/index.html and
components/Layout.tsx, branding the product Cubealp. These were not authored by
Codex and are deliberately left uncommitted. Deploy scripts copy the working
tree, so the latest panel deployment includes them. Preserve and coordinate them.

## Done by Claude (2026-10-26, evening)

- Domain is now https://cubealp.com (www and the old nip.io address redirect).
  Brand "Cubealp". Server addresses follow BASE_DOMAIN on API start; Velocity
  also routes LEGACY_BASE_DOMAINS (old nip.io). Caddy config moved to
  infra/caddy/ (directory mount) and is reloaded by deploy-panel.sh.
- Legal pages /impressum /terms /privacy (show "being prepared" until text is
  filled into panel/web/src/legal/content.tsx), terms checkbox at signup
  (terms_accepted_at), footer links.
- Login/signup/reset rate limits per IP (trustProxy = Caddy only), password
  reset with hashed single-use 1h tokens; mail via SMTP_* in .env (empty = off).
  Emails are case-insensitive now (unique index on lower(email)).
- File upload (200 MB/file, streamed, temp-file + rename, confined to the server
  folder; tested against a throwaway volume incl. escape attempts).
- Backups: nightly Postgres dump (db-backup service, /root/cubealp-backups/db,
  14 days), offsite copy of server backups to /root/cubealp-backups/minecraft
  every 6h (newest 5, removed when the server is deleted), customer download.
- Monitoring every minute (agent, Velocity, both disks, RAM cap), alerts on
  state change via ALERT_DISCORD_WEBHOOK_URL and/or ALERT_EMAIL (both empty).
- infra/stripe_setup.py: after the owner puts the key into panel/api/.env, it
  shows the Stripe account, points/creates the webhook at cubealp.com and
  clears a foreign portal config. Owner wants the Luminblox Stripe key; Claude
  did not fetch it (blocked as credential exploration) - owner pastes it.

Still open: Stripe key + setup script run, SMTP, alert destination, legal text,
stuck-server cleanup, revoking old sessions after a password reset (JWTs are
stateless), DB backup copy off the Hetzner machine.
