# Coordinated Windows readers — 2026-10-28

Owner requested a persistent reader on ElianPC, with laptop ELIAN taking over when it is unavailable.
This is a user program, independent of Codex/MCP once installed. It never posts, votes or sends DMs.

## Installed locations and entry points

- Canonical source: C:\MC-Server-Hosting\tools\reddit-scout\reader_client.py,
  reader_fleet.py, reader_install.py, reader_pair.py, install_reader_task.ps1.
- Both Windows machines: C:\Users\you\Documents\CubeAlpReader.
- Each uses its own Python venv with Playwright 1.64.1 and existing Microsoft Edge; no browser download.
- Each has a dedicated persistent Edge profile in profile/. Personal browser profiles are untouched.
- Window (2026-10-29): `reader.json` key `"display"` - `"offscreen"` (default; normal headful Edge placed
  at -32000,-32000 with Windows occlusion/background throttling disabled so scrolling still loads),
  `"headless"` (no window; Reddit may challenge it, which pauses the whole fleet until the owner verifies),
  or `"visible"`. Installed on laptop ELIAN 2026-10-29 (backup `reader_client.before-offscreen-20261029.py`);
  one real off-screen job succeeded (5 cards, no challenge). Owner still saw windows, so the laptop is set to
  `"headless"`. First headless job (12:17 Swiss) hit Reddit's verification gate within 3 s and paused the
  fleet as designed; laptop set back to `"offscreen"`. Do not use headless for Reddit. Owner verified and
  resumed; first launch right after failed once (TargetClosedError, cause not found; flags fine on a fresh
  profile), the 12:26 retry ran off-screen and completed (6 cards, 1 accepted).
- ElianPC is reachable from the laptop with `ssh elianpc` (owner console key `elianpc_console_ed25519`,
  Windows OpenSSH; only while the PC is awake). Off-screen reader installed there 2026-10-29 via that route
  (backup `reader_client.before-offscreen-20261029.py`, `"display":"offscreen"`). ElianPC has no
  SSH server; the new file waits at wulis `~/cubealp-scout/windows-reader/reader_client.py` for the owner to
  install it (command given in chat 2026-10-29).
- Windows task: CubeAlp Reader, normal owner privileges, interactive user logon, no password stored.
  Starts at logon; a two-minute watchdog/restart trigger recovers an exited worker. MultipleInstances
  IgnoreNew plus a per-user mutex prevent two local readers. Idle loop sleeps 30 seconds.
- Runtime status.json records phase, time and safe counts. No SSH tokens/cookies/page bodies in logs.
- Home coordinator: /home/you/cubealp-scout/reader_fleet.py; state data/reader-fleet.sqlite3.
- Existing dashboard: https://cubealp.com/admin/reddit → Browser readers.

## Coordination and secure transport

No new HTTP listener or public port. Each device generated a separate Ed25519 key locally; private
keys never leave that device. Windows ACLs allow only the owner, SYSTEM and Administrators.
Known SSH host key is pinned to the already verified home-server key. No accept-new/ignored checks.
SSH travels over Tailscale to 100.64.0.10:22; verified this is regular OpenSSH using public-key auth.

Only these two managed public-key entries are enrolled in the home user's authorized_keys:
cubealp-reader-elianpc / cubealp-reader-elian. Each has restrict and a forced Python command binding
it to that node. No shell, PTY, port/agent forwarding or general file-transfer permission. Only the
literal remote command cubealp-reader-v1 is accepted. Arbitrary id was actually rejected.
The standard owner SSH keys remain intact. Enrollment saves a 0600 authorized_keys backup.

Coordinator uses an atomic SQLite transaction to grant one fleet-wide lease. ElianPC is preferred
while ready and its heartbeat is under 90 seconds old. Laptop takes over when primary is unavailable,
after any outstanding 120-second lease expires (plus up to 30-second polling delay). Returning PC
waits for an existing laptop job to finish; no mid-job takeover. Tokens are stored hashed, stay only
in worker memory and are never written to status or chat.

Active reader renews every 20 seconds. It stops browser work if renewal fails, local pause is set,
or 45 seconds pass without renewal. Navigation is bounded. Thus a disconnected reader stops before
its lease expires. Stale completions/renewals cannot overwrite a successor's work. Network failure
fails closed, rather than letting two isolated readers search independently.

Availability needs at least one powered, connected Windows machine with the owner logged in,
Tailscale and home coordinator reachable, and Reddit granting access. This is not a guarantee when
the coordinator/internet/Reddit is unavailable. Standby closes the browsing context between jobs.
No new global sleep/power settings, elevated service, Ollama changes or resource budget increases.

## Research and ingestion

Eight newest/week community searches share server-side checkpoints, pending cards, six-hour seen
IDs and query scheduling. Normal revisit is 15 minutes; pending thread work can resume earlier.
Oldest due jobs run first, so a busy/incomplete query does not starve unvisited communities.
Initial scroll budget 16, with at least two scrolls; repeat checks require at least one scroll and
three final dated cards at/before the last completed check. Missing dates, a stopped lazy load or
budget exhaustion do not advance the checkpoint. Full comments/exhaustive coverage are not claimed.
Each job has a four-thread/500-card/240-second bound. Failed local browser/network startup cools
down for five minutes and reports unavailable, allowing the other device to take over.

Only observed, canonical public Reddit thread identities in the job's allowlisted community can
be opened/imported. Actual rendered thread data is parsed with existing reddit_html.py. Publication
time comes from thread markup. Comments are bounded/untrusted and cannot establish OP buying intent.
The browser rejects uploads/POST, downloads, WebSockets, service workers and other websites; skips
images/media/fonts. No stealth flags, proxy rotation, transferred cookies, login or CAPTCHA automation.
Changed markup or failed scrolling stays incomplete rather than being reported as an empty search.

SSH requests are bounded JSON, not executable text. Coordinator validates operation, lease, query,
thread identity, community, publication time and capture bounds. Accepted batches persist in inbox;
ingestion uses existing reddit_collect.store and the shared research lock, with consistent hourly
SQLite snapshots (six managed snapshots retained). Import failures leave durable batches queued;
they cannot stop the other research sources. Existing research.py drains accepted captures under its existing lock/timer. No competing
research scheduler. Answered/dismissed/excluded/duplicate/expired decisions remain terminal.
Deterministic rule screening runs immediately, so pausing optional AI for customer/pack-lab resources
does not hide newly captured eligible posts from the queue. Only 16 completed capture batches are
retained in the small duplicate inbox audit window; pending batches are preserved until imported.
Server AI/ranking and human promotion review remain unchanged; no replies are published.

## Access challenges and owner controls

Any reader seeing a CAPTCHA, security block, access denial or unexpected redirect pauses the entire
Windows fleet. Device failover is for availability; it is never used to work around that restriction.
Only explicit owner action clears this shared pause. Workers cannot auto-resume it.

In the runtime folder on each affected machine:
1. Open Verify Reddit.cmd. This pauses the local reader, lets its browser close, and opens the same
   dedicated profile in ordinary Edge for the owner. Complete verification yourself if offered.
2. Close that dedicated Edge window, then open Resume reader.cmd. The next read checks access again;
   another block pauses the fleet again. A visible result page alone is not proof automation will work.

Both fresh profiles were opened for manual setup after the laptop's first automated pass encountered
a Reddit gate. Owner reported both verified with search results visible; both were resumed explicitly.
At initial installation both authenticated heartbeats worked and dashboard status was deployed.
Subsequently ElianPC captured six actual threads in three automatically ingested batches. This is
verified runtime data, distinct from the earlier physical-UI captures or isolated coordinator checks.
Actual fallback check: disabled/stopped only the PC reader task; laptop ELIAN acquired the lease and
completed real Reddit searches (including a six-card ModdedMinecraft pass). Re-enabled/restarted the
PC task; it regained preference after the laptop job ended. Both readers remain enabled. A completed
job is not necessarily complete search coverage, and zero accepted threads does not mean no posts exist.
Closed only the dedicated manual setup windows after owner confirmation; open manual windows lock
the profiles and prevent Playwright from starting. The first unattended pass also exposed shadow-root
dates; the parser now reads the exact ts attribute on faceplate-timeago when inner time tags are absent.
See WORK-STATUS.md for subsequent actual capture results; do not infer a successful browser pass from
task registration, heartbeat, a public-key pair or an owner-visible manual result page alone.

## Verification and maintenance

Four isolated coordinator checks passed in a temporary database: concurrent single lease/preferred
node; offline failover after lease expiry and old-owner fencing; shared challenge pause; invalid
capture unable to advance checkpoint. No real browsers, scout/customer DBs or Minecraft fixtures in
these checks. Actual restricted-key SSH connection and rejection of general remote commands verified.
Production frontend build passed; panel-web alone recreated. Home scout bridge alone restarted.

Inspect tasks: Get-ScheduledTask -TaskName 'CubeAlp Reader'. Inspect local status.json and dashboard
heartbeats. A Ready state can be transient while a watchdog restart waits; verify fresh heartbeats.
Logs/profiles/private keys are runtime data, not source. Do not copy credentials to Git or docs.

Rollback: stop/unregister only CubeAlp Reader on both machines, remove only the two managed key lines,
retain all other authorized_keys entries. Source rollback: home data/bridge-before-reader-fleet.py,
data/research-before-reader-fleet.py; web image infra-panel-web:before-reader-fleet-20261028.
Keep imported posts and consistent SQLite backups. Do not roll back unrelated customer services.

References: https://playwright.dev/python/docs/api/class-browsertype#browser-type-launch-persistent-context
and https://learn.microsoft.com/en-us/powershell/module/scheduledtasks/new-scheduledtaskprincipal.
