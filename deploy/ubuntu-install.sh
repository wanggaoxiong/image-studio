#!/usr/bin/env bash
# Image Studio — Ubuntu VM Idempotent Container Installer & Self-Healing Setup
# Safeguards:
# 1) Cleans root-locked build caches (*.tsbuildinfo, web/dist/.vite) and repairs repo ownership to prevent EACCES;
# 2) Blocks container access to cloud host IMDS (169.254.169.254/32) in DOCKER-USER chain;
# 3) Initializes .env with CSPRNG IMAGE_STUDIO_MASTER_KEY & GUARDIAN_SHARED_SECRET (never overwrites existing .env);
# 4) Builds & starts Image Studio + Guardian Sidecar and verifies real HTTP 200 health JSON.

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

echo "[ubuntu-install] Working directory: $ROOT_DIR"

# 1. Self-heal accidental root/sudo cache ownership pollution (prod-council SRE discipline)
rm -rf "$ROOT_DIR"/*.tsbuildinfo "$ROOT_DIR"/web/*.tsbuildinfo "$ROOT_DIR"/web/dist/.vite 2>/dev/null || true
if [[ -n "${SUDO_USER:-}" && "${EUID:-0}" -eq 0 ]]; then
  chown -R "${SUDO_USER}:$(id -gn "$SUDO_USER")" "$ROOT_DIR"
fi

USE_CLOUDFLARE_TUNNEL=0
for arg in "$@"; do
  if [[ "$arg" == "--cloudflare" ]]; then
    USE_CLOUDFLARE_TUNNEL=1
  fi
done

# 2. Enforce cloud IMDS (169.254.169.254) isolation for co-located containers (+ systemd persistence across reboots)
if command -v iptables >/dev/null 2>&1; then
  if [[ "${EUID:-$(id -u)}" -eq 0 ]]; then
    if iptables -L DOCKER-USER >/dev/null 2>&1; then
      if ! iptables -C DOCKER-USER -d 169.254.169.254/32 -j DROP >/dev/null 2>&1; then
        iptables -I DOCKER-USER -d 169.254.169.254/32 -j DROP
        echo "[security] Installed DOCKER-USER drop rule for 169.254.169.254/32 (IMDS protection)."
      fi
    fi
    if command -v systemctl >/dev/null 2>&1 && [[ -d /etc/systemd/system ]]; then
      cat > /etc/systemd/system/image-studio-imds-guard.service <<'UNIT'
[Unit]
Description=Block Docker container access to Cloud IMDS (169.254.169.254)
After=docker.service
Requires=docker.service

[Service]
Type=oneshot
ExecStart=/bin/sh -c 'iptables -C DOCKER-USER -d 169.254.169.254/32 -j DROP 2>/dev/null || iptables -I DOCKER-USER -d 169.254.169.254/32 -j DROP'
RemainAfterExit=yes

[Install]
WantedBy=multi-user.target
UNIT
      systemctl daemon-reload >/dev/null 2>&1 || true
      systemctl enable image-studio-imds-guard.service >/dev/null 2>&1 || true
    fi
  elif command -v sudo >/dev/null 2>&1; then
    if sudo -n iptables -L DOCKER-USER >/dev/null 2>&1; then
      if ! sudo -n iptables -C DOCKER-USER -d 169.254.169.254/32 -j DROP >/dev/null 2>&1; then
        sudo -n iptables -I DOCKER-USER -d 169.254.169.254/32 -j DROP || true
      fi
    else
      echo "[hint] Run once as root to persist container IMDS block: sudo bash deploy/ubuntu-install.sh"
    fi
  fi
fi

# 3. Bootstrap .env with strong cryptographic secrets if missing
gen_secret() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -base64 32 | tr '+/' '-_' | tr -d '='
  else
    head -c 32 /dev/urandom | base64 | tr '+/' '-_' | tr -d '=\n'
  fi
}

if [[ ! -f "$ROOT_DIR/.env" ]]; then
  DEFAULT_MODE=web
  if [[ "$USE_CLOUDFLARE_TUNNEL" -eq 1 ]]; then DEFAULT_MODE=saas; fi
  umask 077
  grep -Ev '^(STUDIO_MODE|IMAGE_STUDIO_MASTER_KEY|GUARDIAN_SHARED_SECRET)=' "$ROOT_DIR/.env.docker.example" > "$ROOT_DIR/.env"
  chmod 600 "$ROOT_DIR/.env"
  MASTER_KEY="$(gen_secret)"
  GUARDIAN_SECRET="$(gen_secret)"
  {
    echo ""
    echo "# Auto-generated cryptographic secrets ($(date -u +%Y-%m-%dT%H:%M:%SZ))"
    echo "STUDIO_MODE=$DEFAULT_MODE"
    echo "IMAGE_STUDIO_MASTER_KEY=${MASTER_KEY}"
    echo "GUARDIAN_SHARED_SECRET=${GUARDIAN_SECRET}"
  } >> "$ROOT_DIR/.env"
  echo "[setup] Created .env (mode 0600) with STUDIO_MODE=$DEFAULT_MODE and generated master/guardian secrets."
else
  echo "[setup] Existing .env preserved."
fi

# 4. Build and start services
if [[ "$USE_CLOUDFLARE_TUNNEL" -eq 1 ]]; then
  echo "[deploy] Starting zero-port Cloudflare Tunnel + Docker-Socket-Proxy + Guardian stack..."
  docker compose -f docker-compose.yml -f deploy/docker-compose.cloudflare.yml config --quiet
  docker compose -f docker-compose.yml -f deploy/docker-compose.cloudflare.yml up -d --build
  echo "[verify] Probing internal container health..."
  for i in $(seq 1 20); do
    BODY="$(docker exec image-studio node -e "fetch('http://127.0.0.1:8798/api/health?deep=1').then(r=>r.text()).then(console.log)" 2>/dev/null || true)"
    if [[ "$BODY" == *'"ok":true'* ]]; then
      echo "[ready] Image Studio Cloudflare Zero-Port stack is healthy: ${BODY}"
      exit 0
    fi
    sleep 1
  done
  echo "[error] Internal health check did not pass within 20s. Inspect logs: docker compose logs --tail=80" >&2
  exit 1
fi

docker compose config --quiet
docker compose up -d --build

# 5. Real write-after-read health probe (anti-fake-200)
PORT="$(grep -E '^PORT=' "$ROOT_DIR/.env" | tail -n1 | cut -d= -f2 || true)"
PORT="${PORT:-8798}"
echo "[verify] Waiting for Image Studio health check on 127.0.0.1:${PORT}..."
for i in $(seq 1 20); do
  BODY="$(curl -fsS "http://127.0.0.1:${PORT}/api/health?deep=1" 2>/dev/null || true)"
  if [[ "$BODY" == *'"ok":true'* ]]; then
    echo "[ready] Image Studio Web is healthy on port ${PORT}: ${BODY}"
    exit 0
  fi
  sleep 1
done

echo "[error] Health check did not pass within 20s. Inspect logs with: docker compose logs --tail=80" >&2
exit 1
