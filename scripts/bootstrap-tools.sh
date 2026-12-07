#!/usr/bin/env bash
# Installs a repo-local toolchain (Node 26 + pnpm 9) under .tools/.
# Nothing is installed globally. Source scripts/env.sh afterwards.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TOOLS="$ROOT/.tools"
NODE_VERSION="$(cat "$ROOT/.nvmrc" 2>/dev/null || echo 26)"
NODE_VERSION="${NODE_VERSION#v}"
mkdir -p "$TOOLS"

case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) PLATFORM=linux-x64 ;;
  Linux-aarch64) PLATFORM=linux-arm64 ;;
  Darwin-arm64) PLATFORM=darwin-arm64 ;;
  Darwin-x86_64) PLATFORM=darwin-x64 ;;
  *) echo "unsupported platform"; exit 1 ;;
esac

if [ ! -x "$TOOLS/node/bin/node" ]; then
  # Resolve the latest release of the pinned major (e.g. 20 -> 20.x.y).
  FULL="$(curl -fsSL https://nodejs.org/dist/index.json | node -e '
    const want=process.argv[1];let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{
    const v=JSON.parse(d).find(r=>r.version.slice(1)===want||r.version.slice(1).startsWith(want+"."));
    process.stdout.write(v.version)})' "$NODE_VERSION" 2>/dev/null || true)"
  [ -n "$FULL" ] || FULL="v26.14.0"
  echo "Installing Node $FULL into .tools/node"
  curl -fsSL "https://nodejs.org/dist/$FULL/node-$FULL-$PLATFORM.tar.gz" | tar -xz -C "$TOOLS"
  rm -rf "$TOOLS/node" && mv "$TOOLS/node-$FULL-$PLATFORM" "$TOOLS/node"
fi

export PATH="$TOOLS/node/bin:$PATH"
if [ ! -x "$TOOLS/pnpm/bin/pnpm" ]; then
  echo "Installing pnpm 9 into .tools/pnpm"
  npm install --prefix "$TOOLS/pnpm" --cache "$TOOLS/npm-cache" --no-fund --no-audit pnpm@9 >/dev/null
  mkdir -p "$TOOLS/pnpm/bin"
  ln -sf ../node_modules/pnpm/bin/pnpm.cjs "$TOOLS/pnpm/bin/pnpm"
fi
echo "Toolchain ready. Run: source scripts/env.sh"
