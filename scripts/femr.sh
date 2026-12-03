#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
if [[ -z "${FEMR:-}" ]]; then
  for candidate in "$HOME/workspace/front-end-monorepo" "$HOME/front-end-monorepo" "$HOME/code/front-end-monorepo"; do
    [[ -d "$candidate" ]] && { FEMR="$candidate"; break; }
  done
  FEMR="${FEMR:-$HOME/workspace/front-end-monorepo}"
fi
LIB_REL="libs/all/voice-guide/mobile"
LIB="$FEMR/$LIB_REL"
SRC="$ROOT/voice-guide/src/"
APP="$FEMR/apps/mobile/retail/src/app.tsx"
RSYNC_OPTS=(-a --delete --exclude 'locale/' --exclude '__snapshots__/')

usage() {
  cat <<USAGE
Usage: scripts/femr.sh <command>

  init    Generate the voice-guide-mobile lib in femr (once)
  push    Copy voice-guide/src -> femr ($LIB_REL/src)
  pull    Copy femr ($LIB_REL/src) -> voice-guide/src
  watch   push on every change (needs fswatch: brew install fswatch)
  mount   Mount <VoiceGuideOverlay /> in femr app.tsx (idempotent)
  status  Show femr branch and diff between the two copies

FEMR=$FEMR
USAGE
}

require_lib() {
  [[ -d "$LIB" ]] || { echo "Lib missing at $LIB. Run: scripts/femr.sh init" >&2; exit 1; }
}

cmd_init() {
  if [[ -d "$LIB" ]]; then echo "Already exists: $LIB"; return; fi
  (cd "$FEMR" && pnpm nx g @wealthsimple/ws-nx:mobile-library voice-guide \
    --audience=retail \
    --libraryDescription="Hacksimple voice guide: spoken, step-by-step navigation help" \
    --libraryOwner="@wealthsimple/portfolios-platform")
  rm -rf "$LIB/src/components/example"
  cmd_push
}

cmd_push() { require_lib; rsync "${RSYNC_OPTS[@]}" "$SRC" "$LIB/src/"; echo "pushed -> $LIB_REL/src"; }
cmd_pull() { require_lib; rsync "${RSYNC_OPTS[@]}" "$LIB/src/" "$SRC"; echo "pulled <- $LIB_REL/src"; }

cmd_watch() {
  command -v fswatch >/dev/null || { echo "Install fswatch: brew install fswatch" >&2; exit 1; }
  cmd_push
  fswatch -o "$SRC" | while read -r _; do cmd_push; done
}

cmd_mount() {
  require_lib
  (cd "$FEMR" && node - "$APP") <<'NODE'
const fs = require('fs');
const file = process.argv[2];
let s = fs.readFileSync(file, 'utf8');
if (s.includes('VoiceGuideOverlay')) { console.log('already mounted'); process.exit(0); }
const importAnchor = "import { A11yOverlay } from '@wealthsimple/a11y-overlay-mobile';";
const mountAnchor = '<EjectTophatButton />';
if (!s.includes(importAnchor) || !s.includes(mountAnchor)) { console.error('anchors not found in app.tsx; mount manually'); process.exit(1); }
s = s.replace(importAnchor, importAnchor + "\nimport { VoiceGuideOverlay } from '@wealthsimple/voice-guide-mobile';");
s = s.replace(mountAnchor, '<VoiceGuideOverlay navigationRef={navigationRef} />\n        ' + mountAnchor);
fs.writeFileSync(file, s);
console.log('mounted in apps/mobile/retail/src/app.tsx');
NODE
}

cmd_status() {
  echo "femr branch: $(git -C "$FEMR" branch --show-current)"
  if [[ -d "$LIB" ]]; then diff -rq "$SRC" "$LIB/src/" -x locale || true; else echo "lib not generated yet"; fi
}

case "${1:-}" in
  init) cmd_init ;; push) cmd_push ;; pull) cmd_pull ;; watch) cmd_watch ;;
  mount) cmd_mount ;; status) cmd_status ;; *) usage ;;
esac
