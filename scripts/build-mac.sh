#!/usr/bin/env bash
# Keep runtime installation and pack in the SAME process so refreshed PATH survives.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
exec /bin/bash "$SCRIPT_DIR/bootstrap-mac.sh" --pack "$@"
