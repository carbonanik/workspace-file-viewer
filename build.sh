#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

for command in node npm; do
  if ! command -v "$command" >/dev/null 2>&1; then
    echo "Error: $command is required. Install Node.js 20+ and npm." >&2
    exit 1
  fi
done

if [[ ! -d node_modules ]]; then
  npm ci
fi

npm run check
npm run package:vsix
