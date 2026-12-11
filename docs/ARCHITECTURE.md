# CubeAlp architecture and rebuild guide

State: 2026-10-30. Everything below except secrets and runtime data is in this repository; live
copies were checked against it on 2026-10-30 (compose files, Caddyfile, nginx.conf, all systemd units).

## Overview

```
 Players ──25565──► Hetzner: mc-router ──Tailscale──► wulis/Hetzner: Minecraft containers (ports 30000-30999)
 Browsers ─443───► Hetzner: Caddy ─► panel-web (React + static pack pages)
                                  └► panel-api (Fastify) ──► Postgres
                                         │  Tailscale :7700 ─► mc-agent on wulis + Hetzner (Docker)
                                         │  Tailscale :8788 ─► scout bridge on wulis (admin pages)
                                         └► Stripe (payments, webhooks)
 wulis also runs: pack lab (2 tests) ─► lab_coord.py ◄─SSH(restricted)── ElianPC WSL worker (1 test)
                  opportunity scout (RSS/research timers, local Ollama) ◄─SSH(restricted)── Windows readers
```

All machines share one Tailscale network. Only Hetzner is public (22, 80, 443, 25565, Tailscale UDP 41641).
Agents, game servers, the scout bridge and the lab coordinator are reachable only over Tailscale or SSH.

## Machines

| Machine | Hardware | Role |
|---|---|---|
| **mc-hetzner** (Hetzner cloud, Nuremberg) 203.0.113.10 / TS 100.64.0.11 | 2 vCPU, 3.8 GB, Ubuntu 24.04 | Public entry: Caddy, panel-web, panel-api, Postgres + backups, mc-router, mc-agent (small node). Also luminblox (separate project). |
| **wulis** (home server, Switzerland) TS 100.64.0.10 | 4 cores, 11.8 GB, Ubuntu 24.04 | Main game node (mc-agent), pack lab, opportunity scout, SearXNG, Ollama. Also tutti-watch, macroflow, KeePass backup (other projects). |
| **ElianPC** (Windows 11, WSL Ubuntu 24.04) TS 100.64.0.13 | 12 threads, 16 GB (WSL 7.8 GB) | Pack-lab worker (1 test, only while Windows has >= 4.5 GB free); preferred Reddit reader. |
| **ELIAN** laptop (Windows) TS 100.64.0.12 | | Development checkout `C:\MC-Server-Hosting`; fallback Reddit reader. Not a test machine (owner decision). |

SSH from the laptop: `ssh wulis`, `ssh -J wulis mc-hetzner`, `ssh elianpc` (Windows OpenSSH, only while awake).

## Services and where they're defined

### Hetzner (`/root/mc-server-hosting`)
| Service | Defined in | Deploy |
|---|---|---|
| Postgres 16 + nightly dump (`db-backup`, 14 days, `/root/cubealp-backups/db`) | `infra/docker-compose.yml` | `docker compose up -d` |
| panel-api (port 8080 internal) | `panel/api`, `infra/docker-compose.yml` | `docker compose build panel-api && docker compose up -d --no-deps panel-api` |
| panel-web (nginx, cache headers in `panel/web/nginx.conf`; pack pages built by `scripts/build-seo.mjs`) | `panel/web` | same with `panel-web` |
| Caddy (HTTPS, cubealp.com) | `infra/caddy/Caddyfile` | `deploy-panel.sh` reloads it |
| mc-router 1.49.0 (routes by hostname; routes file written by panel-api into volume `infra_router-config`) | `infra/docker-compose.yml`, `panel/api/src/router.ts` | |
| mc-agent | `agent/`, `infra/docker-compose.agent.yml` | see "Agent deploy" |

### wulis (`/home/you`)
| Service | Defined in | Runs as |
|---|---|---|
| mc-agent (customer servers, lab tests) | `agent/`, `infra/docker-compose.agent.yml` | Docker, in `~/mc-server-hosting` |
| Pack lab (2 parallel tests, CPU/RAM guards) | `tools/pack-lab/packlab.py`, `config.json`, `cubealp-packlab.service` | systemd user unit, `~/cubealp-packlab` |
| Lab coordinator (claims, result merge) | `tools/pack-lab/lab_coord.py` | forced SSH command for workers |
| Scout research every 15 min (RSS, search engines, reader-fleet drain, screening) | `tools/reddit-scout/research.py`, `cubealp-research.timer/.service` | systemd user timer, `~/cubealp-scout` |
| Scout AI/OAuth worker | `scout.py`, `cubealp-scout.timer/.service` | systemd user timer |
| Scout bridge for the admin pages (TS :8788, bearer token) | `bridge.py`, `cubealp-scout-bridge.service` | systemd user unit |
| Reader fleet coordinator | `reader_fleet.py` | forced SSH command for the Windows readers |
| SearXNG (loopback :8888) | `tools/reddit-scout/search-compose.yml`, `search-settings.yml.example` | Docker `cubealp-research-search` |
| Ollama `gemma3:4b` | pre-installed system service (not managed here) | |
User units need lingering (`loginctl enable-linger elian`, already on). The old `cubealp-scout-dashboard.service`
is disabled and superseded by the admin pages.

### ElianPC
| Service | Defined in |
|---|---|
| WSL: Docker, mc-agent on 127.0.0.1, lab worker in `~/cubealp-lab` | `tools/pack-lab/setup-wsl-worker.sh` |
| Windows task "CubeAlp Lab Worker" (logon, hidden `conhost --headless wsl.exe … packlab.py`) | below |
| Windows task "CubeAlp Reader" (off-screen Edge reader) | `tools/reddit-scout/install_reader_task.ps1`, `docs/READER-NETWORK.md` |

## Configuration and secrets (values are never in git)

| File (on the machine) | Keys (names only) |
|---|---|
| Hetzner `panel/api/.env` (0600) | DATABASE_URL, JWT_SECRET, ADMIN_EMAILS, AGENT_SHARED_SECRET, AGENT_BASE_URL, AGENT_TAILSCALE_IP, NODES (id/host/budgetMb), NODE_MEMORY_BUDGET_MB, NODE_OVERBOOK, DISABLED_PLANS, BASE_DOMAIN, LEGACY_BASE_DOMAINS, PANEL_WEB_URL, PORT, NODE_ENV, ROUTER_CONFIG_PATH, ROUTER_CONTAINER_NAME, SCALER_TOKEN, SLEEP_AFTER_IDLE_MINUTES, STRIPE_MODE, STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, STRIPE_PORTAL_CONFIGURATION_ID, SMTP_HOST/PORT/USER/PASS + MAIL_FROM (empty until email is set up), ALERT_DISCORD_WEBHOOK_URL, ALERT_EMAIL, SCOUT_BRIDGE_URL, SCOUT_BRIDGE_TOKEN, CF_API_KEY |
| Hetzner/wulis `agent/.env` | AGENT_SHARED_SECRET, BIND_ADDRESS, CF_API_KEY |
| wulis `~/cubealp-scout/scout.env` (0600) | REDDIT_* (empty), SCOUT_BRIDGE_TOKEN/HOST |
| ElianPC WSL `~/cubealp-node/agent/.env` | own AGENT_SHARED_SECRET (local only) |
| SSH | laptop `~/.ssh/elianpc_console_ed25519`; readers `CubeAlpReader/reader_ed25519`; ElianPC WSL `~/.ssh/cubealp_lab_ed25519`; restricted lines in wulis `~/.ssh/authorized_keys` |

Keep a copy of every secret in a password manager. Templates: `agent/.env.example`, `panel/api/.env.example`,
`tools/reddit-scout/scout.env.example`.

Capacity (2026-10-29): wulis budget 10752 MB = exactly 2 Standard servers awake, Hetzner 2816 MB = 1 Starter,
no overbooking, Pro disabled (`DISABLED_PLANS=pro`) until a node can run a 10.5 GB Pro server.

## Runtime data (back up, never commit)
- Hetzner: Postgres volume + `/root/cubealp-backups/db` (nightly) and `/root/cubealp-backups/minecraft` (offsite copies of server backups).
- wulis + Hetzner: Docker volumes `mc-data-<slug>` (customer worlds), `~/mc-backups/<slug>` (in-panel backups).
- wulis: `~/cubealp-scout/data/` (scout SQLite, reader fleet SQLite), `~/cubealp-packlab/data/` (results.json, logs, coord.sqlite3).

## Rebuild guide

### Hetzner panel node
1. Ubuntu 24.04, Docker + compose plugin, Tailscale (`tailscale up`), SSH keys only.
2. `git clone` this repo to `/root/mc-server-hosting`; restore `panel/api/.env` and `agent/.env` from the password manager.
3. Cloudflare DNS: `cubealp.com` and `*.cubealp.com` -> the server IP (DNS only for the wildcard used by mc-router).
4. `cd infra && docker compose up -d` (Postgres, panel, Caddy, mc-router, backups); restore the latest DB dump if needed.
5. Agent: see below with `AGENT_TAILSCALE_IP=<its TS IP> MC_OOM_SCORE_ADJ=800` (website before Minecraft on OOM).
6. **Firewall (owner step, currently off):** `ufw allow 22,80,443,25565/tcp && ufw allow 41641/udp && ufw enable`.
   Note: Docker-published ports bypass ufw, so the compose port list is the real exposure.

### Game node (wulis)
1. Ubuntu, Docker, Tailscale; `git clone` to `~/mc-server-hosting`, restore `agent/.env`.
2. Agent deploy (also for Hetzner):
   `cd infra && docker build -q -f ../agent/Dockerfile -t mc-agent-mc-agent .. && AGENT_TAILSCALE_IP=<TS IP> MC_OOM_SCORE_ADJ=0 docker compose -f docker-compose.agent.yml up -d --no-build`
   (forgetting the per-node variables binds the wrong IP and the agent doesn't start).
3. Add the node to `NODES` in Hetzner `panel/api/.env` and restart panel-api.

### Pack lab + scout (wulis)
1. `~/cubealp-packlab`: copy `tools/pack-lab/{packlab.py,lab_coord.py,config.json,cubealp-packlab.service}`; unit to `~/.config/systemd/user/`; `systemctl --user enable --now cubealp-packlab`.
2. `~/cubealp-scout`: copy `tools/reddit-scout/*`; restore `scout.env`; create SearXNG settings from the example (own secret key); units to `~/.config/systemd/user/`, enable the bridge and both timers.
3. Restore `data/` folders from backup if available (results and decisions).

### Add a test worker (WSL)
1. Owner: `wsl --install -d Ubuntu-24.04` (admin, restart), create the Linux user.
2. In WSL: `sudo bash tools/pack-lab/setup-wsl-worker.sh <node> <user>`; it prints a public key.
3. On wulis add `restrict,command="python3 /home/you/cubealp-packlab/lab_coord.py --node <node>" <key>` to `~/.ssh/authorized_keys`; copy wulis' host key line into the worker's `~/cubealp-lab/known_hosts`.
4. Windows logon task (PowerShell, run as the user):
   `Register-ScheduledTask -TaskName 'CubeAlp Lab Worker' -Action (New-ScheduledTaskAction -Execute "$env:WINDIR\System32\conhost.exe" -Argument "--headless $env:WINDIR\System32\wsl.exe -d Ubuntu-24.04 -u <user> -- bash -lc `"cd ~/cubealp-lab && exec python3 packlab.py >> data/worker.log 2>&1`"") -Trigger (New-ScheduledTaskTrigger -AtLogOn) -Settings (New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit 0)`

### Windows Reddit reader
See `docs/READER-NETWORK.md` (`reader_install.py`, `reader_pair.py`, `install_reader_task.ps1`; display `offscreen`; never headless for Reddit).

## Open items
- Hetzner firewall (ufw) inactive - owner step above.
- Email (SMTP) not configured: no password-reset or waitlist mails yet.
- Legal pages unpublished (drafts in `panel/web/src/legal/content.tsx`, `PUBLISHED = false`).
- Pro plan disabled until a bigger node exists.
