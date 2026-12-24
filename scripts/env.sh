# Source this file: puts the project-local tools first on PATH.
_root="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")/.." && pwd)"
export PATH="$_root/.tools/bin:$PATH"
