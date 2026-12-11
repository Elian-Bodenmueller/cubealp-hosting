> **Public snapshot of a private project.** Keys, server addresses, personal data and logs were removed; configuration goes through environment variables and `*.env.example` templates where present.
> Built in my free time together with AI coding agents (Claude Code / Codex): I set the goals, directed the work and tested the results.

# MC Server Hosting

A small Minecraft server hosting platform built around a home network that
can't do inbound port forwarding.

## Architecture

```
Player
  |
  v
Hetzner VPS (public IP, 203.0.113.10)
  - Caddy        : TLS + reverse proxy for the web panel/API (panel.<ip>.nip.io)
  - Velocity     : public Minecraft entrypoint (port 25565), routes by hostname
  - panel-api    : Fastify REST+WS API, Postgres-backed, talks to the agent
  - postgres     : users / servers / subscriptions
  |
  | Tailscale (private mesh - no port forwarding needed)
  v
Home server "wulis" (100.64.0.10)
  - mc-agent     : Docker orchestration API, bound to the tailnet only
  - itzg/minecraft-server containers, one per hosted Minecraft server
```

Each Minecraft server a user creates runs as a Docker container on the home
server. Velocity (on Hetzner, public) proxies incoming connections by
hostname (`<slug>.203.0.113.10.nip.io`) over the Tailscale link to the
right container - no port forwarding on the home router is ever needed.

nip.io gives free wildcard-style subdomains that resolve to the Hetzner IP;
swap `BASE_DOMAIN` for a real domain later without any other changes.

## Packages

- `agent/` - runs on the home server. Docker orchestration API (create/start/
  stop/delete Minecraft server containers, stream console logs, send RCON
  commands). Only reachable over Tailscale, authenticated with a shared secret.
- `panel/api/` - runs on Hetzner. User accounts, server metadata, billing
  (Stripe test-mode scaffolding), and the control-plane API the web UI and
  calls into the agent.
- `panel/web/` - React/Vite frontend: login/signup, dashboard, per-server
  console.
- `shared/` - types shared between the three.
- `infra/` - docker-compose stacks and deploy scripts for both machines.

## First deploy

1. Copy `.env.example` -> `.env` in `agent/` and `panel/api/`, fill in real
   secrets (`AGENT_SHARED_SECRET` must match in both files).
2. `infra/deploy-agent.sh` - syncs and starts the agent on the home server.
3. `infra/deploy-panel.sh` - syncs and starts postgres/panel-api/panel-web/
   velocity/caddy on Hetzner.
4. Visit `https://panel.<hetzner-ip>.nip.io`, sign up, create a server.

## Known limitations / next steps

- Velocity player-info-forwarding is set to `none` for simplicity, so backend
  servers see the proxy's connection, not the real player IP/UUID. Switching
  to `modern` forwarding (and Paper backends) fixes this later.
- Billing is stubbed: paid plans 501 until `STRIPE_SECRET_KEY` /
  `STRIPE_WEBHOOK_SECRET` are set in `panel/api/.env`. No quota enforcement
  beyond max-servers-per-plan; no abuse protection yet (rate limiting,
  resource monitoring, disk quotas).
- Velocity reloads via a container restart on every server create/delete,
  which briefly disconnects anyone currently connected. Fine at small scale;
  swap for Velocity's live `/velocity reload` later if that matters.
## Billing lifecycle

The owner explicitly authorized live payments on 2026-10-26, replacing the
original test-only instruction, and requested no further testing. Live mode
requires `STRIPE_MODE=live` and a matching live `STRIPE_SECRET_KEY` in
`panel/api/.env`. Test mode remains the default otherwise. Both secret (`sk_`)
and restricted (`rk_`) keys are supported; prefer a restricted key with the
required customer, product/price, checkout, subscription and portal permissions.
Never put credential values into Git or chat. The webhook URL is
`https://panel.203.0.113.10.nip.io/api/billing/webhook`. Configure its Stripe
API version to `2026-09-30.endive` (Stripe Node SDK 23.0.1). Subscribe to:
`checkout.session.completed`, `checkout.session.async_payment_succeeded`,
`customer.subscription.created`, `customer.subscription.updated`,
`customer.subscription.deleted`, `customer.subscription.paused`,
`customer.subscription.resumed`, `invoice.payment_failed`, and `invoice.paid`.

The customer portal permits payment updates and cancellation at the end of the
paid period. Plan changes use the panel's checked endpoint; the portal cannot
bypass those checks. Changes invoice prorations immediately and remain pending
if payment is incomplete. Existing servers keep their existing memory allocation;
a larger plan does not silently resize containers. Changes below existing server
count or container-memory limits are blocked. Pro checkout is unavailable while
the node budget cannot fit its 10,496 MB container reservation.

Nonpayment or effective cancellation removes paid access and marks servers
`suspended`. Containers are stopped, never deleted. Previously running servers
restart on recovery; previously stopped servers stay stopped. Reserved memory
continues to count toward the unchanged node cap while suspended. Reconciliation
retries once a minute after agent outages or missed events. Event IDs deduplicate
deliveries and current Stripe state is read again to tolerate delayed events.

Retention proposal awaiting owner approval: retain suspended data for at least
seven days before considering deletion. **No automatic deletion exists.** The
owner must approve any deletion separately and supply legal wording for the ToS.

Isolated billing checks (do not run while the owner's no-testing instruction
is active) can run in the deployed API container:
`node < infra/tests/billing.cjs` (pipe the local script into `docker compose exec
-T panel-api node` over SSH). They use connection-local PostgreSQL TEMP tables
and mocked agent calls, so they do not mutate customers or Minecraft containers.
These checks do not establish that real payments work. No live payment has
been made by Codex, and backend credentials must be configured before ordering.

Live Stripe setup through the plugin uses account `acct_1R3JsgAkAfJR4crl`:

- Starter product `mc_hosting_starter_v1`, monthly CHF 6 price
  `price_1UUr5LAkAfJR4crlJbeZgIHH`.
- Standard product `mc_hosting_standard_v1`, monthly CHF 12 price
  `price_1UUr5LAkAfJR4crly10Qp2Cs`.
- Portal configuration `bpc_1UUr5MAkAfJR4crlryOQf1rq` (cancel at period end;
  plan changes disabled there so the panel checks cannot be bypassed).
- Webhook `we_1UUr6FAkAfJR4crl0DfuLEZS`, API `2026-09-30.endive`.
  Its signing secret is saved only in the ignored local `panel/api/.env`.

`STRIPE_PORTAL_CONFIGURATION_ID` selects the dedicated hosting portal. The
account also serves other businesses; their products, portals and webhooks were
left unchanged, and the hosting webhook ignores their events. No Pro product
was created. Tax registrations are unconfirmed, so automatic tax was not enabled.

## Recreate / change modpack

The server's Recreate tab requires its name as confirmation. It stops the old
container, moves the entire current installation into
`.previous-installations/recreate-<uuid>` within the same volume, and starts a
fresh container with the same address, port and RAM. A stopped original
container is retained for manual recovery. Existing archives are never pruned
automatically and ordinary backup restoration preserves them. Ordinary backups
exclude this archive directory, so archived installations currently have no
separate backup coverage. Low disk space prevents recreation.

Files, power actions and backups are blocked while the agent is recreating.
Creation failures roll back the previous files and preserve partial replacement
files separately. Agent process interruption during the operation still needs
durable recovery work; do not redeploy the agent while a recreation is active.

Zombie Invade 100 Days (Minecraft 1.20.1) bundles four crashing client mods.
The agent excludes Hide Key Binding, CIT Resewn, Just Enough Characters and
IMBlocker from both Modrinth downloads and override extraction for that pack.
Health checks now distinguish starting/unhealthy containers from a ready server.
