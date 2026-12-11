#!/usr/bin/env bash
# Syncs the repo to the Hetzner box and (re)starts the panel + proxy stack.
set -euo pipefail

HOST="mc-hetzner"
REMOTE_DIR='$HOME/mc-server-hosting'
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

ssh "$HOST" "mkdir -p $REMOTE_DIR"
tar -C "$REPO_ROOT" \
  --exclude node_modules --exclude dist --exclude .git --exclude admin-code.txt \
  -czf - . | ssh "$HOST" "tar -xzf - -C $REMOTE_DIR"

ssh "$HOST" "cd $REMOTE_DIR/infra && docker compose up -d --build"
# The Caddyfile is bind-mounted, so compose doesn't notice edits - reload it explicitly.
ssh "$HOST" "cd $REMOTE_DIR/infra && docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile"
