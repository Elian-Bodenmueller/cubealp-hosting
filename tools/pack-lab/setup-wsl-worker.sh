#!/usr/bin/env bash
# Sets up a remote pack-lab worker inside WSL Ubuntu (as done on ElianPC, 2026-10-29).
# Run inside WSL from a checkout/copy of this repo:  sudo bash tools/pack-lab/setup-wsl-worker.sh <node-name> <linux-user>
#
# What it does: Docker from Ubuntu's packages, the mc-agent built from this repo bound to 127.0.0.1 with
# its own random secret, the lab worker in ~/cubealp-lab, and an SSH key for the wulis coordinator.
# What it does NOT do (owner steps, see docs/ARCHITECTURE.md "Add a test worker"):
#   - add the printed public key to wulis ~/.ssh/authorized_keys as
#       restrict,command="python3 /home/you/cubealp-packlab/lab_coord.py --node <node-name>" <key>
#   - copy wulis' host key line into ~/cubealp-lab/known_hosts
#   - create the Windows logon task that starts the worker (register_lab_task.ps1 pattern in the doc)
set -euo pipefail
NODE="${1:?node name, e.g. elianpc}"
USER_NAME="${2:?linux user, e.g. boden}"
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
HOME_DIR="$(getent passwd "$USER_NAME" | cut -d: -f6)"

export DEBIAN_FRONTEND=noninteractive
apt-get update -qq && apt-get install -y -qq docker.io docker-compose-v2 python3 >/dev/null
usermod -aG docker "$USER_NAME"
systemctl enable --now docker >/dev/null

# Agent source + private settings (never overwritten once created).
install -d -o "$USER_NAME" "$HOME_DIR/cubealp-node" "$HOME_DIR/mc-backups"
tar -C "$REPO" --exclude node_modules --exclude dist --exclude .env -cf - package.json shared agent \
  panel/api/package.json panel/web/package.json infra/docker-compose.agent.yml | tar -C "$HOME_DIR/cubealp-node" -xf -
if [ ! -f "$HOME_DIR/cubealp-node/agent/.env" ]; then
  ( umask 077; printf 'PORT=7700\nAGENT_SHARED_SECRET=%s\nBIND_ADDRESS=127.0.0.1\nCF_API_KEY=\n' \
      "$(head -c 32 /dev/urandom | base64 | tr -d '/+=')" > "$HOME_DIR/cubealp-node/agent/.env" )
fi
chown -R "$USER_NAME" "$HOME_DIR/cubealp-node"
cd "$HOME_DIR/cubealp-node/infra"
HOME="$HOME_DIR" docker build -q -f ../agent/Dockerfile -t mc-agent-mc-agent .. >/dev/null
# 127.0.0.1: test servers are never reachable from the network; OOM 500: tests die before anything else.
HOME="$HOME_DIR" AGENT_TAILSCALE_IP=127.0.0.1 MC_OOM_SCORE_ADJ=500 docker compose -f docker-compose.agent.yml up -d --no-build

# Lab worker: same packlab.py, worker mode, one test at a time, pauses while Windows is short of RAM.
install -d -o "$USER_NAME" "$HOME_DIR/cubealp-lab/data/logs"
cp "$REPO/tools/pack-lab/packlab.py" "$REPO/tools/pack-lab/lab_coord.py" "$HOME_DIR/cubealp-lab/"
python3 - "$REPO/tools/pack-lab/config.json" "$HOME_DIR/cubealp-lab/config.json" "$NODE" "$HOME_DIR" <<'EOF'
import json, sys
src, dst, node, home = sys.argv[1:]
c = json.load(open(src))
c.update(agent_url='http://127.0.0.1:7700', agent_env='~/cubealp-node/agent/.env', parallel=1, host_min_free_mb=4500,
         worker={'node': node, 'ssh': ['ssh', '-T', '-i', f'{home}/.ssh/cubealp_lab_ed25519', '-o', 'IdentitiesOnly=yes',
                 '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', f'UserKnownHostsFile={home}/cubealp-lab/known_hosts',
                 '-o', 'ConnectTimeout=20', 'elian@100.64.0.10', 'cubealp-lab-v1']})
c.pop('priority_packs', None)
open(dst, 'w').write(json.dumps(c, indent=2) + '\n')
EOF
chown -R "$USER_NAME" "$HOME_DIR/cubealp-lab"

# Coordinator key (private half stays on this machine).
install -d -m 700 -o "$USER_NAME" "$HOME_DIR/.ssh"
[ -f "$HOME_DIR/.ssh/cubealp_lab_ed25519" ] || sudo -u "$USER_NAME" ssh-keygen -q -t ed25519 -N '' -C "cubealp-lab-$NODE" -f "$HOME_DIR/.ssh/cubealp_lab_ed25519"
echo "Agent health: $(curl -s -m5 http://127.0.0.1:7700/health)"
echo "Public key for wulis authorized_keys (restricted, see header):"
cat "$HOME_DIR/.ssh/cubealp_lab_ed25519.pub"
