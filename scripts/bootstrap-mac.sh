#!/usr/bin/env bash
# System bootstrap only; project installation stays in project-tools.mjs.
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
[[ "$(uname -s)" == Darwin ]] || { echo '[bootstrap] Run this script on macOS.' >&2; exit 1; }
INSTALL_NODE=no; UPGRADE_NODE=no; INSTALL_HOMEBREW=no; DRY_RUN=no
COMMAND=bootstrap; TARGETS=''; SKIP_PROJECT=no
ARGS=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --install-node) INSTALL_NODE=yes; shift ;;
    --upgrade-node) UPGRADE_NODE=yes; shift ;;
    --install-homebrew) INSTALL_HOMEBREW=yes; shift ;;
    --dry-run) DRY_RUN=yes; shift ;;
    --pack) COMMAND=pack; shift ;;
    --targets)
      [[ $# -ge 2 ]] || { echo 'Missing value for --targets' >&2; exit 1; }
      TARGETS="$2"; shift 2 ;;
    --skip-project-install) SKIP_PROJECT=yes; shift ;;
    --arch)
      [[ $# -ge 2 ]] || { echo 'Missing value for --arch' >&2; exit 1; }
      case "$2" in auto|arm64|x64) ;; *) echo 'Use --arch auto|arm64|x64; x86 is not supported.' >&2; exit 1 ;; esac
      ARGS+=("$1" "$2"); shift 2 ;;
    --help|-h)
      echo 'Usage: bash scripts/bootstrap-mac.sh [--arch auto|arm64|x64] [--install-node] [--upgrade-node] [--install-homebrew] [--dry-run] [--skip-project-install] [--pack --targets dir,zip]'
      echo 'Install flags explicitly authorize system changes. Existing compatible Node is reused unless --upgrade-node is supplied.'
      exit 0 ;;
    *) echo "Unknown argument: $1" >&2; exit 1 ;;
  esac
done
if [[ "$COMMAND" == pack ]]; then
  [[ "$SKIP_PROJECT" == no ]] || { echo '--pack cannot use --skip-project-install.' >&2; exit 1; }
  TARGETS="${TARGETS:-dir,zip}"
  [[ "$TARGETS" =~ ^(dir|zip|dmg)(,(dir|zip|dmg))*$ ]] || { echo 'Targets must be dir, zip or dmg.' >&2; exit 1; }
  ARGS+=(--targets "$TARGETS")
else
  [[ -z "$TARGETS" ]] || { echo '--targets requires --pack.' >&2; exit 1; }
  [[ "$SKIP_PROJECT" == no ]] || ARGS+=(--skip-project-install)
fi
HOST_ARCH="$(uname -m)"
if [[ "$(/usr/sbin/sysctl -n hw.optional.arm64 2>/dev/null || true)" == 1 ]]; then HOST_ARCH=arm64; fi
case "$HOST_ARCH" in arm64) ;; x86_64) HOST_ARCH=x64 ;; *) echo "Unsupported host: $HOST_ARCH" >&2; exit 1 ;; esac
echo "[bootstrap] Project: $ROOT_DIR"
echo "[bootstrap] Physical host: mac/$HOST_ARCH; --arch selects the package, not the Node installer."
[[ "$COMMAND" != pack ]] || echo "[plan] Prepare dependencies, check, test, build and package: $TARGETS. Does not install or replace an application."
NODE_PATH="$(command -v node || true)"; NODE_OK=no; NPM_OK=no
if [[ -n "$NODE_PATH" ]]; then
  VERSION="$(node -p 'process.versions.node' 2>/dev/null || true)"
  echo "[runtime] Node: $NODE_PATH ($VERSION)"
  if node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||a===22&&b>=12?0:1)' >/dev/null 2>&1; then NODE_OK=yes; fi
  echo "[runtime] Node architecture: $(node -p 'process.arch' 2>/dev/null || true)"
fi
if command -v npm >/dev/null 2>&1 && NPM_VERSION="$(npm --version 2>/dev/null)"; then
  NPM_OK=yes; echo "[runtime] npm: $(command -v npm) ($NPM_VERSION)"
fi
if [[ "$NODE_OK" == yes && "$NPM_OK" == yes && "$UPGRADE_NODE" != yes ]]; then
  if [[ "$DRY_RUN" == yes ]]; then echo '[plan] Reuse Node/npm; then run project bootstrap. No changes made.'; exit 0; fi
  exec node "$ROOT_DIR/scripts/project-tools.mjs" "$COMMAND" --platform mac "${ARGS[@]+${ARGS[@]}}"
fi
if [[ -n "$NODE_PATH" && "$UPGRADE_NODE" != yes ]]; then
  echo '[action] Existing Node/npm is incompatible or incomplete. Repair with your version manager, or explicitly use --upgrade-node for Homebrew Node 24.' >&2
  [[ "$DRY_RUN" == yes ]] && exit 0
  exit 1
fi
if [[ -z "$NODE_PATH" && "$INSTALL_NODE" != yes && "$UPGRADE_NODE" != yes ]]; then
  echo '[action] Node/npm is missing. Rerun with --install-node; if Homebrew is also missing, add --install-homebrew.' >&2
  [[ "$DRY_RUN" == yes ]] && exit 0
  exit 1
fi
case "$NODE_PATH" in
  *'/.nvm/'*|*'/fnm/'*|*'/fnm_multishells/'*|*'/.volta/'*|*'/.asdf/'*|*'/mise/'*)
    echo '[action] Version-managed Node detected. Install/select Node >=22.12.0 with that manager instead; no system replacement attempted.' >&2; exit 1 ;;
esac
BREW="$(command -v brew || true)"
if [[ -z "$BREW" ]]; then
  if [[ "$HOST_ARCH" == arm64 && -x /opt/homebrew/bin/brew ]]; then BREW=/opt/homebrew/bin/brew;
  elif [[ "$HOST_ARCH" == x64 && -x /usr/local/bin/brew ]]; then BREW=/usr/local/bin/brew; fi
fi
echo "[plan] Install/upgrade Homebrew node@24 for host $HOST_ARCH (npm included); preserve shell profiles."
if [[ -z "$BREW" ]]; then
  echo '[plan] Homebrew is missing; its official installer requires --install-homebrew and may request administrator access.'
  if [[ "$INSTALL_HOMEBREW" != yes ]]; then
    [[ "$DRY_RUN" == yes ]] && exit 0
    echo '[action] Add --install-homebrew, or install Node manually.' >&2; exit 1
  fi
fi
[[ "$DRY_RUN" == yes ]] && { echo '[plan] No downloads, installs or project changes made.'; exit 0; }
if [[ "$HOST_ARCH" == arm64 && "$(uname -m)" != arm64 ]]; then
  echo '[action] Open a native ARM64 Terminal (not Rosetta), then rerun. Refusing an Intel Homebrew installation on Apple Silicon.' >&2; exit 1
fi
if [[ -n "$BREW" && "$HOST_ARCH" == arm64 && "$("$BREW" --prefix)" != /opt/homebrew ]]; then
  echo '[action] Non-native Homebrew selected. Put /opt/homebrew/bin first in PATH or install native Homebrew manually.' >&2; exit 1
fi
if [[ -z "$BREW" ]]; then
  INSTALLER="$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
  /bin/bash -c "$INSTALLER"
  if [[ "$HOST_ARCH" == arm64 ]]; then BREW=/opt/homebrew/bin/brew; else BREW=/usr/local/bin/brew; fi
fi
if "$BREW" list --versions node@24 >/dev/null 2>&1; then "$BREW" upgrade node@24; else "$BREW" install node@24; fi
NODE_BIN="$("$BREW" --prefix node@24)/bin"
export PATH="$NODE_BIN:$PATH"
hash -r
node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||a===22&&b>=12?0:1)'
[[ "$(node -p 'process.arch')" == "$HOST_ARCH" ]] || { echo '[action] Installed Node architecture does not match the host.' >&2; exit 1; }
npm --version
echo "[runtime] Selected Node: $(command -v node); npm: $(command -v npm)"
printf '[action] For future terminals, add this to your shell profile yourself: export PATH="%s:$PATH"\n' "$NODE_BIN"
exec node "$ROOT_DIR/scripts/project-tools.mjs" "$COMMAND" --platform mac "${ARGS[@]+${ARGS[@]}}"
