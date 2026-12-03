#!/usr/bin/env bash
set -euo pipefail
export JAVA_HOME="${JAVA_HOME:-$HOME/.local/share/mise/installs/java/temurin-17.0.18+8}"
export PATH="$JAVA_HOME/bin:$PATH"
export MAESTRO_CLI_NO_ANALYTICS=true
export MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED=true
MAESTRO="${MAESTRO:-$HOME/.local/share/mise/installs/github-mobile-dev-inc-maestro/2.12.1/bin/maestro}"
exec "$MAESTRO" "$@"
