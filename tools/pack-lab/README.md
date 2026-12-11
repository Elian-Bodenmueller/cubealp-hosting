# CubeAlp pack lab

Installs popular Modrinth modpacks one at a time on wulis through the local mc-agent and records
whether they boot (RCON `list` answers), boot time, RAM, agent auto-repairs and a diagnosis on failure.
Runs as `systemctl --user` service `cubealp-packlab.service` in `~/cubealp-packlab`, independent of
any laptop. Results: `data/results.json`, `data/summary.md`, full logs in `data/logs/` (gzip; read with `zcat`).

Safety: one test server at a time; waits while free RAM < container + `reserve_mb` or load is high,
so customer servers keep priority. Test servers use ports 31900+ (outside the panel's 30000-30999),
bind to the Tailscale IP only, are not routed by mc-router, and are deleted (container + volume)
after each test. The agent's pack auto-repair applies to them like to customer servers.

Manual: `python3 packlab.py <modrinth-slug> ...` tests just those packs; `--once` runs the queue once.
Logs: `journalctl --user -u cubealp-packlab -f`.

## Modpack rulebook

`shared/src/packRules.ts` tells the agent how to install a Modrinth pack correctly up front: client-only
jars to leave out (index and overrides), libraries to force-include, unsupported packs (panel hides and
refuses them), plus measured RAM/plan. The agent's reactive repair (`agent/src/packRepair.ts`) remains the
fallback for untested packs; what it learns in the lab becomes rules:

1. `scp wulis:cubealp-packlab/data/results.json /tmp/` then `python tools/pack-lab/export_rules.py /tmp/results.json`
   (rewrites `shared/src/packRules.generated.ts`; exclusions are stored as version-independent name parts).
2. Manual rules/overrides go in `MANUAL_PACK_RULES` in packRules.ts.
3. Rebuild/deploy agent (both nodes) and panel-api.

## RAM priority (customers first)

1. Customer servers. Before creating/starting one, mc-agent (`agent/src/priority.ts`) checks free RAM;
   if short it force-removes `mc-lab-*` containers and writes `~/mc-backups/.customer-priority`.
2. Pack lab. Its watcher thread sees that flag within 10 s, unloads the scout's Ollama model, aborts a
   running test (not counted as a result) and waits until the flag is 30 min old.
3. Opportunity scout AI. Defers while the customer flag or the lab's `data/needs-room` flag is fresh.
Verified 2026-10-27 by writing the flag by hand: lab paused in 10 s, model unloaded, test aborted.
