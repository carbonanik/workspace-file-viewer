#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

if ! command -v code >/dev/null 2>&1; then
  echo "Error: VS Code's 'code' command must be available on PATH." >&2
  exit 1
fi

./build.sh

vsix="$(node -p 'const pkg = require("./package.json"); `${pkg.name}-${pkg.version}.vsix`')"
code --install-extension "$PWD/$vsix" --force "$@"
echo "Run 'Developer: Reload Window' in VS Code to activate the updated extension."
