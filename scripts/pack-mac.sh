#!/usr/bin/env bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
if ! command -v node >/dev/null 2>&1; then
  echo '[pack] Node.js >=22.12.0 is required. Run scripts/bootstrap-mac.sh.' >&2
  exit 1
fi
exec node "$ROOT_DIR/scripts/project-tools.mjs" pack --platform mac "$@"
