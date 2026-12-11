# CubeAlp scout: where to find everything

Updated 2026-10-28. Start here when continuing this work in Claude.

## Read first

1. `C:\MC-Server-Hosting\AGENTS.md` — owner instructions and production boundaries.
2. `C:\MC-Server-Hosting\WORK-STATUS.md` — latest verified deployment and remaining limitations.
3. `C:\MC-Server-Hosting\docs\READER-NETWORK.md` — current reader architecture, setup, failover,
   verification, security and rollback.
4. `C:\MC-Server-Hosting\docs\REDDIT-EXPANSION-2026-10-28.md` — dashboard visibility fix and earlier captures.
5. `C:\MC-Server-Hosting\docs\REDDIT-SCOUT-HANDOFF.md` and `OPPORTUNITY-RESEARCH-PLAYBOOK.md`
   in the same docs folder — research, AI classification and qualification history.

The older on-demand-only PC descriptions are superseded by READER-NETWORK.md. Preserve the existing
unrelated dirty working tree. Runtime installations and deployed files are separate from source edits.

## Source code on the laptop

Project root: **C:\MC-Server-Hosting**.

| Component | File under project root |
| --- | --- |
| Windows background reader, browser, heartbeat and lease renewal | tools/reddit-scout/reader_client.py |
| Home coordinator, preferred PC/fallback, checkpoints and import queue | tools/reddit-scout/reader_fleet.py |
| Windows runtime preparation and restricted SSH enrollment | tools/reddit-scout/reader_install.py; reader_pair.py |
| Windows task registration and local verification/resume helpers | tools/reddit-scout/install_reader_task.ps1 |
| Search/thread HTML parsing and suitability assessment | tools/reddit-scout/reddit_html.py |
| Existing ingestion, ranking, AI and configuration | tools/reddit-scout/scout.py; opportunity.py; config.json |
| Autonomous home research and rendered collection | tools/reddit-scout/research.py; reddit_collect.py; reddit_browser.py |
| Private dashboard bridge | tools/reddit-scout/bridge.py |
| Isolated coordinator verification checks | tools/reddit-scout/test_reader_fleet.py |
| Older physical Edge accessibility collector / manual bundle import | tools/reddit-scout/pc_physical_browser.ps1; pc_collection_round.ps1; pc_import.py |
| Admin scout UI and main-admin candidate preview | panel/web/src/pages/AdminReddit.tsx; Admin.tsx |
| UI API types and styling | panel/web/src/api.ts; panel/web/src/pages/scout.css |
| Admin-authenticated API proxy to home scout | panel/api/src/routes/reddit.ts |

## Live machines and installations

| Machine | Location / role |
| --- | --- |
| **ELIANPC** desktop, preferred reader | C:\Users\you\Documents\CubeAlpReader |
| **ELIAN** laptop, fallback reader | C:\Users\you\Documents\CubeAlpReader |
| **wulis** home Linux, coordinator/research/SQLite/AI | /home/you/cubealp-scout |
| **mc-hetzner** production panel | /root/mc-server-hosting |
| Authenticated owner dashboard | https://cubealp.com/admin/reddit — Browser readers and candidate queue |

The two identical Windows paths refer to separate physical machines. Each has its own profile and
private key. Never copy a profile or private key between devices.

### On either Windows reader

All paths below are inside C:\Users\you\Documents\CubeAlpReader:

| Item | Purpose |
| --- | --- |
| reader_client.py; reddit_html.py | Installed reader/parser source copies |
| reader.json | Device identity: elianpc or elian |
| status.json | Current phase, last update, safe capture counts or last error |
| profile/ | Dedicated persistent Edge browser data; private runtime data |
| venv/Scripts/python.exe; pythonw.exe | Reader Python and pinned Playwright environment |
| install_reader_task.ps1 | Registers the owner-level task and local helper commands |
| Verify Reddit.cmd | Pauses locally and opens the dedicated profile for the owner |
| Resume reader.cmd | Explicit owner resume after verification and closing the setup window |
| pause.flag | Local pause / manual setup state |
| install.log | Dependency installation output; not the ongoing reader log |
| known_hosts | Pinned home-server public host key |
| reader_ed25519; reader_ed25519.pub | Device SSH key pair; private key stays local |

Task Scheduler task name: **CubeAlp Reader**. Starts at user logon, with a two-minute watchdog trigger.
Read status.json and dashboard heartbeats to determine actual health. It works independently of Codex
and the custom MCP connector after installation. Windows must be awake, connected and user logged in.

Read-only Windows checks:

```powershell
Get-ScheduledTask -TaskName 'CubeAlp Reader'
Get-ScheduledTaskInfo -TaskName 'CubeAlp Reader'
Get-Content -LiteralPath 'C:\Users\you\Documents\CubeAlpReader\status.json'
```

### On wulis

| Absolute path / unit | Purpose |
| --- | --- |
| /home/you/cubealp-scout/reader_fleet.py | Live forced-command coordinator; no new HTTP listener |
| /home/you/cubealp-scout/data/reader-fleet.sqlite3 | Node heartbeats, lease, query progress, pending captures and recent import audit |
| /home/you/cubealp-scout/data/scout.sqlite3 | Actual candidates, owner decisions, rules, evidence and research metadata |
| /home/you/cubealp-scout/data/research.lock | Shared ingestion/research lock |
| /home/you/cubealp-scout/config.json | Existing scout/search/model limits and settings |
| /home/you/cubealp-scout/scout.env | Private server credentials; never print or copy into documentation |
| /home/you/.ssh/authorized_keys | Two restricted managed reader public-key entries alongside existing owner keys |
| /home/you/cubealp-scout/docs/ | Location index and current reader/deployment handoffs copied here |
| /home/you/cubealp-scout/AGENTS.md; WORK-STATUS.md | Copies of current continuation instructions |
| cubealp-scout-bridge.service | Private dashboard bridge, user systemd unit |
| cubealp-research.timer / .service | Existing 15-minute research schedule and its journal |
| cubealp-scout.timer / .service | Existing optional AI/OAuth worker schedule and its journal |

SSH aliases on the laptop: `ssh wulis`; production access: `ssh -J wulis mc-hetzner`.
The working jump route avoids repeatedly requesting expired Tailscale SSH sign-in checks.

Read-only home checks:

```sh
cd /home/you/cubealp-scout
python3 -c 'import reader_fleet,json; print(json.dumps(reader_fleet.status()))'
systemctl --user status cubealp-scout-bridge.service cubealp-research.timer --no-pager
journalctl --user -u cubealp-research.service -n 20 --no-pager
```

Lease renewal is every 20 seconds, expiry 120 seconds. Laptop fallback waits for the outstanding
lease to expire; it never runs concurrently with a valid PC lease. A Reddit access challenge pauses
the entire Windows fleet. Do not clear that pause or change devices to work around it automatically.

### On mc-hetzner

| Absolute path | Purpose |
| --- | --- |
| /root/mc-server-hosting/panel/web/ | Production frontend source/build context |
| /root/mc-server-hosting/panel/api/ | Production API source |
| /root/mc-server-hosting/panel/api/.env | Private bridge URL/token and other live settings; do not print or bulk overwrite |
| /root/mc-server-hosting/infra/docker-compose.yml | Panel deployment definition |
| /root/mc-server-hosting/docs/SCOUT-LOCATIONS.md | This location index |
| /root/mc-server-hosting/docs/READER-NETWORK.md | Reader architecture/operation handoff |
| /root/mc-server-hosting/AGENTS.md; WORK-STATUS.md; CLAUDE-HANDOFF.md | Continuation entry points |

Panel containers: infra-panel-api-1 and infra-panel-web-1. API proxies to private home bridge
http://100.64.0.10:8788 using server-side authentication. No bridge credential belongs in frontend
code or VITE variables. Missing API connection settings were fixed during the dashboard deployment.

## Earlier captures, scratch files and rollback

- Earlier actual physical-PC snapshots: on ElianPC,
  C:\Users\you\Documents\ElianPC-MCP-Workspace\cubealp-reddit-compare-20261027\round-*.
- Corresponding imported bundles: wulis /home/you/cubealp-scout/data/pc-round-*-20261028.json.
- Codex scratch/deployment helper files: laptop C:\Users\you\Documents\Codex\2026-10-27\ca\work.
  Canonical maintained code is in C:\MC-Server-Hosting.
- Consistent SQLite backups: wulis data/scout-before-*.sqlite3. Fleet keeps six managed hourly snapshots.
- Pre-network code backups: wulis data/bridge-before-reader-fleet.py and research-before-reader-fleet.py.
- Frontend rollback image: infra-panel-web:before-reader-fleet-20261028.
- Earlier visibility rollback paths and exact capture folder names: REDDIT-EXPANSION-2026-10-28.md.

Do not restore an old database or whole .env blindly: preserve owner decisions, customer data and
unrelated settings. Customer Minecraft servers and pack lab retain priority over scout AI. No automatic
Reddit comments, messages or votes. Unknown community rules keep promotional drafts held.
