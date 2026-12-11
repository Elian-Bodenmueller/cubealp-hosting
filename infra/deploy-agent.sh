#!/usr/bin/env bash
# Syncs the repo to a node and (re)starts its agent container.
#   bash infra/deploy-agent.sh          -> home server (default)
#   bash infra/deploy-agent.sh hetzner  -> Hetzner box (shares it with the panel)
set -euo pipefail

NODE="${1:-home}"
case "$NODE" in
  home)    HOST="wulis";       TS_IP="100.64.0.10"; OOM_ADJ=0 ;;
  # Minecraft gets killed before the website/database if this box runs out of RAM.
  hetzner) HOST="mc-hetzner";  TS_IP="100.64.0.11";  OOM_ADJ=800 ;;
  *) echo "unknown node: $NODE (use home or hetzner)" >&2; exit 1 ;;
esac

REMOTE_DIR='$HOME/mc-server-hosting'
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

ssh "$HOST" "mkdir -p $REMOTE_DIR"
tar -C "$REPO_ROOT" \
  --exclude node_modules --exclude dist --exclude .git --exclude admin-code.txt \
  -czf - . | ssh "$HOST" "tar -xzf - -C $REMOTE_DIR"

# `docker rm` covers the switch from the old compose project name; the agent
# restarts in a second and running Minecraft containers are unaffected.
ssh "$HOST" "cd $REMOTE_DIR/infra && docker build -q -f ../agent/Dockerfile -t mc-agent-mc-agent .. >/dev/null && docker rm -f mc-agent >/dev/null 2>&1; AGENT_TAILSCALE_IP=$TS_IP MC_OOM_SCORE_ADJ=$OOM_ADJ docker compose -f docker-compose.agent.yml up -d --build"
