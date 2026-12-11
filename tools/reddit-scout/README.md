# CubeAlp Reddit Scout

Canonical source for the home-server worker and private bridge.
Read `../../AGENTS.md` and `../../docs/REDDIT-SCOUT-HANDOFF.md` before changing it.

Production UI: https://cubealp.com/admin/reddit (existing admin account required).
Runtime: `/home/you/cubealp-scout` on `wulis`; local SQLite remains the source of truth.
Active discovery runs locally through SearXNG + research.py; no Reddit API key is required for
search-index research. Direct Reddit OAuth remains optional. No automatic Reddit posting exists.

User units: `cubealp-scout.service`, `cubealp-scout.timer`, `cubealp-scout-bridge.service`.
Research units: `cubealp-research.service`, `cubealp-research.timer` (15-minute cadence).
Search container: `cubealp-research-search`, pinned image, localhost:8888 only.
General-purpose model: existing `gemma3:4b`; 30 total calls/rolling hour, one planner attempt/day.
Direct rendered Reddit collection, thread checks and incremental scrolling:
read `../../docs/REDDIT-HTML-COLLECTOR.md`. Shares the research scheduler, respects pack-lab/customer
priority and displays search links/coverage failures in the existing admin dashboard.
Read `docs/OPPORTUNITY-RESEARCH-PLAYBOOK.md` in the source checkout for the empirical method and gates.
Bridge: private Tailscale address `100.64.0.10:8788`, bearer authentication required.
Panel API holds the same bridge token server-side. Never expose tokens in frontend variables.

Copy source without replacing `scout.env`, `data/` or custom configuration. Systemd reads
`scout.env`; simply sourcing that file in a shell does not export variables unless `set -a` is used.
After credential/config changes, restart the bridge to refresh its in-memory view.

The older projectless dashboard on localhost:8787 has been retired. Its files may remain for
recovery, but the maintained queue and status controls live in CubeAlp's admin dashboard.
