#!/usr/bin/env bash
# sync-claude-md-blocks.sh — pone al día los bloques del arnés en `~/.claude/CLAUDE.md` y, si la máquina usa Codex, en
# `~/.codex/AGENTS.md`. No escribe nada: los dos los escribe `agents-md-blocks.js`, el mismo en Mac, Linux y Windows
# (ahí están las reglas). Este guion existe porque lo nombran las marcas ya escritas en cada máquina.
#
# Uso: ./sync-claude-md-blocks.sh [--check]   (--check mira y no cambia nada). Sale siempre 0. Apagar: TYCON_NO_CLAUDEMD_SYNC=1
set -uo pipefail
[[ "${TYCON_NO_CLAUDEMD_SYNC:-0}" == "1" ]] && exit 0
WRITER="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/agents-md-blocks.js"
export CLAUDE_MD_PATH="${CLAUDE_MD_PATH:-$HOME/.claude/CLAUDE.md}" CODEX_AGENTS_MD_PATH="${CODEX_AGENTS_MD_PATH:-$HOME/.codex/AGENTS.md}"
CHECK=(); [[ "${1:-}" == "--check" ]] && CHECK=(--check)

node "$WRITER" --claude ${CHECK[@]+"${CHECK[@]}"}; RC=$?
if [[ "$RC" != 0 ]]; then   # 127: falta node
  echo "⚠ tycon: los bloques de CLAUDE.md no se pusieron al día (node salió $RC)"
  # la frase que harness.js lee como plan incompleto
  [[ -n "${TYCON_PLAN_PIECES:-}" ]] && echo "⚠ tycon: no pude anotar los bloques en el plan (node salió $RC)"
  exit 0
fi

# Codex: con la variable, o si su AGENTS.md ya tiene bloques (el arranque de sesión no lee el rc donde vive la variable).
# Bajo harness.js (TYCON_HARNESS_CODEX puesta) no: a Codex ya lo enchufó él.
if [[ -z "${TYCON_HARNESS_CODEX:-}" ]] && { [[ "${TYCON_CODEX:-0}" == "1" ]] || grep -q 'TYCON_BLOCK:' "$CODEX_AGENTS_MD_PATH" 2>/dev/null; }; then
  node "$WRITER" ${CHECK[@]+"${CHECK[@]}"}
fi
exit 0
