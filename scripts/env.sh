# Source this to use the repo-local toolchain: `source scripts/env.sh`
_STEADY_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")/.." && pwd)"
export PATH="$_STEADY_ROOT/.tools/pnpm/bin:$_STEADY_ROOT/.tools/node/bin:$PATH"
export npm_config_cache="$_STEADY_ROOT/.tools/npm-cache"
export npm_config_store_dir="$_STEADY_ROOT/.tools/pnpm-store"
export PNPM_HOME="$_STEADY_ROOT/.tools/pnpm-home"
export COREPACK_ENABLE_STRICT=0
