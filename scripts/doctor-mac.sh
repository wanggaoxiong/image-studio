#!/usr/bin/env bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
if ! command -v node >/dev/null 2>&1; then
  echo '[doctor] Node.js >=22.12.0 is required. Run bash scripts/bootstrap-mac.sh --install-node. Doctor never installs tools.' >&2
  exit 1
fi
exec node "$ROOT_DIR/scripts/project-tools.mjs" doctor --platform mac "$@"
