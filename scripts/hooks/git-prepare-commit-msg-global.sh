#!/usr/bin/env bash
# git-prepare-commit-msg-global.sh — el rastro de la ejecución en el mensaje de CADA commit, lo haga quien lo haga.
#
# ── POR QUÉ EXISTE ───────────────────────────────────────────────────────────────────────────
# Un commit hecho dentro de una ejecución lleva las líneas Harness-Story, Harness-Run y las del modelo (T-518,
# skills/tycon-pipeline/scripts/lib/commit-trailers.js). Las exigía sólo el freno del commit de la consola
# (on-pre-commit.js), que mira los comandos que escribe el agente: un commit que hace un guion, un `sh -c` o el editor
# no lo ve, y salía sin rastro (T-533).
#
# ── QUÉ HACE ─────────────────────────────────────────────────────────────────────────────────────
# Lo instala `install-tycon-hooks.sh` en `~/.git-hooks/prepare-commit-msg` (la carpeta del `core.hooksPath` global): lo
# dispara git en cualquier commit, desde cualquier herramienta. Antes de que git abra el editor o escriba el commit:
#   1. corre el `prepare-commit-msg` que la persona ya tenía (`prepare-commit-msg.local`, al lado), el propio del repo en
#      `.git/hooks/` y el de su `.githooks/`, si existen; si uno rechaza, el commit no se hace (como en git);
#   2. si el commit es de una sesión de Claude Code o de Codex (su id en el ambiente) con una ejecución abierta en ese
#      repo, agrega las líneas de la ejecución con `commit-trailers.js add`, que las arma del marcador de la sesión y
#      reemplaza las que dijeran otra cosa. Sin sesión (la terminal de una persona) o sin ejecución, no toca nada.
# Un merge no las lleva: no es trabajo de la historia. Nunca frena por el rastro: si no encuentra el arnés o node, o si
# `add` falla, el commit sigue igual; lo exige, como siempre, el freno del commit de la consola.
#
# Windows: el instalador `.ps1` lo instala igual que los otros ganchos globales. Apagado: TYCON_NO_GIT_HOOKS=1 al
# instalar (no lo instala). Red: scripts/tests/githook-prepare-commit-msg.test.js (commits de verdad).
set -u

REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null)" || exit 0

# ── 0. el prepare-commit-msg que el dev ya tenía en la carpeta global sigue corriendo ─────────────
LOCAL_HOOK="$(dirname "$0")/prepare-commit-msg.local"
if [ -x "$LOCAL_HOOK" ]; then "$LOCAL_HOOK" "$@" || exit $?; fi

# El gancho propio del repo en `.git/hooks/`: con `core.hooksPath` global git no lo llama, así que lo llama éste, como
# haría git sin carpeta global. Se busca en la carpeta común de git (desde un worktree enlazado, la del repo). No corre
# si es este mismo gancho, su `.local` o el `.githooks/` del repo (otro nombre del mismo archivo), si es una copia del
# gancho del arnés (se reconoce por su línea de cabecera, la segunda: un gancho que sólo nombra el archivo del arnés
# corre), o si `.git/hooks` es esta misma carpeta: así nada corre dos veces. Mientras corre lleva
# TYCON_GIT_DIR_HOOK=<gancho>:<carpeta común>; si ese gancho vuelve a llamar a éste, la vuelta de adentro no lo llama
# otra vez (sin lazo). La variable sólo evita esa llamada: no apaga ningún otro control. La primera vez que corre en un
# repo lo dice, con la manera de dejarlo como estaba, y lo anota en la carpeta común para no repetirlo: un archivo por
# gancho, creado sin pisar (`set -C`), así dos corridas a la vez avisan una sola vez. Sin permiso de ejecución, o si git
# no dice cuál es la carpeta común, avisa y no corre. Comparar con `-ef` y no con `readlink`: anda igual en el bash de Git para Windows.
# Devuelve el código del gancho del repo; 0 si no corrió. Está copiado igual en los ganchos globales: cada uno
# corre suelto en la carpeta global, sin el arnés al lado.
git_dir_hook() {
  local name="$1" common top hook other seen
  shift
  if ! common="$(git rev-parse --git-common-dir 2>/dev/null)" || ! common="$(cd "$common" 2>/dev/null && pwd -P)"; then
    echo "⚠ no pude ubicar la carpeta de git de este repo: no sé si tiene su propio .git/hooks/$name, y no se corrió" >&2
    return 0
  fi
  [ "${TYCON_GIT_DIR_HOOK:-}" = "$name:$common" ] && return 0
  hook="$common/hooks/$name"
  [ -f "$hook" ] || return 0
  [ "$common/hooks" -ef "$(dirname "$0")" ] && return 0
  top="$(git rev-parse --show-toplevel 2>/dev/null)" || top=""
  for other in "$0" "$(dirname "$0")/$name.local" "${top:+$top/.githooks/$name}"; do
    [ -n "$other" ] && [ -e "$other" ] && [ "$hook" -ef "$other" ] && return 0
  done
  case "$(sed -n 2p "$hook" 2>/dev/null)" in "# git-$name-global.sh"*) return 0 ;; esac
  if [ ! -x "$hook" ]; then
    echo "⚠ $hook existe pero NO es ejecutable — no se corrió. Si querés que corra: chmod +x \"$hook\"" >&2
    return 0
  fi
  seen="$common/tycon-git-dir-hooks-announced/$name"
  if [ ! -e "$seen" ] && { mkdir -p "$(dirname "$seen")" 2>/dev/null; ( set -C; : > "$seen" ) 2>/dev/null || [ ! -e "$seen" ]; }; then
    echo "ℹ desde esta versión del arnés corre también el gancho propio de este repo, $hook (con la carpeta global de ganchos de git no corría). Para dejarlo como estaba: borralo o sacale el permiso de ejecución (chmod -x \"$hook\")." >&2
  fi
  TYCON_GIT_DIR_HOOK="$name:$common" "$hook" "$@"
}
git_dir_hook prepare-commit-msg "$@" || exit $?

# ── 0.2. el del repo en .githooks/: con `core.hooksPath` global git no lo llama ──────────────────
if [ -x "$REPO_ROOT/.githooks/prepare-commit-msg" ] && ! [ "$REPO_ROOT/.githooks/prepare-commit-msg" -ef "$0" ]; then
  "$REPO_ROOT/.githooks/prepare-commit-msg" "$@" || exit $?
fi

# ── 1. el rastro de la ejecución ────────────────────────────────────────────────────────────────
# $1 el archivo del mensaje · $2 de dónde sale (message, template, merge, squash, commit) · $3 el commit, si reusa uno
[ "${2:-}" = "merge" ] && exit 0
[ -n "${CLAUDE_CODE_SESSION_ID:-}${CODEX_SESSION_ID:-}" ] || exit 0
[ -n "${1:-}" ] && [ -f "$1" ] || exit 0

# Dónde está el arnés instalado: la variable TYCON_GUIDES_DIR; si no, su casa (`<TYCON_HOME>/harness`, por defecto
# ~/.tycon/harness), bajo HOME y —en Windows— bajo USERPROFILE. Corre COPIADO fuera del repo: no puede preguntárselo a
# scripts/setup/harness/tycon-home.js. La misma búsqueda que la del pre-push global.
harness_dir() {
  if [ -n "${TYCON_GUIDES_DIR:-}" ]; then printf '%s' "$TYCON_GUIDES_DIR"; return 0; fi
  if [ -n "${TYCON_HOME:-}" ]; then printf '%s' "$TYCON_HOME/harness"; return 0; fi
  for _hd_base in "${HOME:-}" "${USERPROFILE:-}"; do
    [ -n "$_hd_base" ] || continue
    if command -v cygpath >/dev/null 2>&1; then _hd_base="$(cygpath -u "$_hd_base" 2>/dev/null || printf '%s' "$_hd_base")"; fi
    if [ -d "$_hd_base/.tycon/harness/scripts" ]; then printf '%s' "$_hd_base/.tycon/harness"; return 0; fi
  done
  printf '%s' "${HOME:-}/.tycon/harness"
}
TRAILERS="$(harness_dir)/skills/tycon-pipeline/scripts/lib/commit-trailers.js"
[ -f "$TRAILERS" ] || exit 0
# el Node del arnés: el propio si está y es ejecutable; si no, el del PATH
_hn="$(harness_dir)/scripts/lib/harness-node.sh"
{ [ -f "$_hn" ] && . "$_hn" 2>/dev/null; } || harness_node_bin() { echo node; }
HNODE="$(harness_node_bin)"
command -v "$HNODE" >/dev/null 2>&1 || exit 0
"$HNODE" "$TRAILERS" add "$1" >/dev/null 2>&1 || true
exit 0
