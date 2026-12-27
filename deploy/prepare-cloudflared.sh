#!/usr/bin/env bash
# Ubuntu staging only. Never starts a tunnel or changes a running Compose project.
set -euo pipefail
cd "$(dirname "$0")/.."
case "${1:-}" in
  --check|--prepare) mode=$1 ;;
  *) echo 'Usage: bash deploy/prepare-cloudflared.sh --check | --prepare' >&2; exit 2 ;;
esac
if docker compose version >/dev/null 2>&1; then compose=(docker compose); else compose=(docker-compose); fi
"${compose[@]}" version
# No real credentials are required to render the isolated example. Never print rendered secrets.
CLOUDFLARE_TUNNEL_TOKEN=unused-for-config-only "${compose[@]}" --env-file deploy/listingworker.env.example \
  -f docker-compose.yml -f deploy/docker-compose.cloudflare.yml config --format json | python3 -c '
import json,sys
services=json.load(sys.stdin)["services"]
app=services["image-studio"]
connector=services["cloudflared"]
env=app["environment"]
if any(s.get("ports") for s in services.values()): sys.exit("Expected no published ports; check Compose !reset support")
if not set(app["networks"]).intersection(connector["networks"]): sys.exit("No shared origin network")
if [env[k] for k in ("APP_PUBLIC_HOST","OPS_ADMIN_HOST","SHARE_PUBLIC_HOST")] != [f"studio{x}-beta.listingworker.com" for x in ("","-ops","-share")]: sys.exit("Unexpected staging domains; check shell overrides")
if env["STUDIO_MODE"]!="saas" or env["STUDIO_STRICT_DEPLOY"]!="1" or env["TRUST_CLOUDFLARE_TUNNEL"]!="1": sys.exit("Expected strict SaaS mode")
print("Staging Compose: three hosts, shared network, no published ports")'
[[ "$mode" == --prepare ]] || exit 0
if [[ ! -f /etc/os-release ]] || ! grep -Eq '^ID="?ubuntu"?$' /etc/os-release; then
  echo 'Run --prepare on the target Ubuntu host.' >&2; exit 1
fi
case "$(uname -m)" in x86_64|aarch64) ;; *) echo 'Expected amd64 or arm64' >&2; exit 1;; esac
[[ "${DOCKER_HOST:-$(docker context inspect --format '{{.Endpoints.docker.Host}}')}" == unix://* ]] || { echo 'Use a local Docker daemon' >&2; exit 1; }
docker info >/dev/null
file=.env.staging
if [[ -e "$file" || -L "$file" ]]; then
  [[ -f "$file" && ! -L "$file" && $(stat -c %a "$file") == 600 ]] || { echo 'Expected a private regular .env.staging (0600)' >&2; exit 1; }
  digest=$(grep -E '^CLOUDFLARED_IMAGE=cloudflare/cloudflared@sha256:[0-9a-f]{64}$' "$file" | cut -d= -f2) || { echo 'No pinned connector in .env.staging; existing file preserved.' >&2; exit 1; }
  docker image inspect "$digest" >/dev/null 2>&1 || docker pull "$digest"
else
  docker pull cloudflare/cloudflared:latest
  digest=$(docker image inspect cloudflare/cloudflared:latest --format '{{range .RepoDigests}}{{println .}}{{end}}' | grep -E '^cloudflare/cloudflared@sha256:[0-9a-f]{64}$' | head -1)
fi
[[ "$digest" =~ ^cloudflare/cloudflared@sha256:[0-9a-f]{64}$ ]]
docker run --rm --network none "$digest" version
if [[ ! -e "$file" ]]; then
  umask 077
  temp=$(mktemp .env.staging.XXXXXXXX)
  trap 'rm -f -- "$temp"' EXIT
  cp deploy/listingworker.env.example "$temp"
  chmod 600 "$temp"
  openssl rand -hex 32 | sed 's/^/IMAGE_STUDIO_MASTER_KEY=/' >> "$temp"
  openssl rand -hex 32 | sed 's/^/GUARDIAN_SHARED_SECRET=/' >> "$temp"
  printf 'CLOUDFLARED_IMAGE=%s\nCLOUDFLARE_TUNNEL_TOKEN=\nGUARDIAN_AUTO_POLL_RELEASE=0\nPAYMENT_WEBHOOK_SECRET=\n' "$digest" >> "$temp"
  ln -T "$temp" "$file"
fi
echo 'Connector binary verified. No tunnel started. Review .env.staging privately and follow deploy/cloudflare-setup.md.'
