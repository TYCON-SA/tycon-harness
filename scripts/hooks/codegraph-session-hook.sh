#!/usr/bin/env bash
#
# codegraph-session-hook.sh — hook SessionStart de Claude Code (macOS / Linux).
#
# Auto-configura CodeGraph para el repo donde se abre la sesión: si es un
# proyecto y todavía no está seteado, lo indexa y registra el MCP server.
# En sesiones siguientes (repo ya seteado) sale al instante.
#
# Una copia de trabajo (git worktree) no arma su índice: son unos 500 MB por copia, y más mientras se arma. El que lo
# quiera en la suya corre `codegraph init` ahí, y esa copia usa el propio.
#
# Lo instala install-codegraph.sh con `"async": true` — corre en background y
# NO bloquea el arranque de la sesión. NO editar ni invocar a mano.
#
# Diseño defensivo: nunca falla ruidosamente, siempre `exit 0`.

set +e


CWD="$PWD"

# No tocar paths dentro de node_modules / .git
case "$CWD" in
  */node_modules/*|*/.git/*) exit 0 ;;
esac

# 🔴 Nunca tratar el HOME (ni "/") como proyecto.
# Una sesión abierta sin carpeta (VS Code sin workspace) arranca en $HOME; si ahí hay un
# package.json suelto, la heurística de abajo lo toma por proyecto, `codegraph init` indexa
# el home ENTERO y registra un MCP con --path $HOME: horas de CPU y gigas de índice en
# ~/.codegraph, en una máquina ya en swap.
# Va ANTES del chequeo de herramientas para que el banco lo pruebe sin depender del PATH.
# Se comparan rutas FÍSICAS (pwd -P): en macOS /var → /private/var, y $HOME puede venir
# sin resolver mientras $PWD viene resuelto.
CWD_REAL="$(pwd -P 2>/dev/null || echo "$CWD")"
HOME_REAL="$(cd "${HOME:-/nonexistent}" 2>/dev/null && pwd -P)"
if [ "$CWD_REAL" = "/" ] || { [ -n "$HOME_REAL" ] && [ "$CWD_REAL" = "$HOME_REAL" ]; }; then
  exit 0
fi

# El binario de codegraph es imprescindible (indexa). El CLI `claude` NO: solo hace falta para
# el registro del MCP del lado Claude. Un dev SOLO-Codex tiene `codegraph` pero puede no tener
# `claude`: salir acá por eso NUNCA construiría el índice, y el server codegraph de Codex
# (registrado en ~/.codex/config.toml) respondería VACÍO en silencio. Por eso el indexado corre igual;
# el registro Claude queda condicionado abajo.
command -v codegraph >/dev/null 2>&1 || exit 0

# ¿cwd es un proyecto?
IS_PROJECT=0
[ -e "$CWD/.git" ]           && IS_PROJECT=1   # en un worktree, .git es un archivo
[ -f "$CWD/package.json" ]   && IS_PROJECT=1
[ -f "$CWD/go.mod" ]         && IS_PROJECT=1
[ -f "$CWD/Cargo.toml" ]     && IS_PROJECT=1
[ -f "$CWD/pom.xml" ]        && IS_PROJECT=1
[ -f "$CWD/pyproject.toml" ] && IS_PROJECT=1
for f in "$CWD"/*.sln "$CWD"/*.csproj; do [ -e "$f" ] && IS_PROJECT=1; done
[ "$IS_PROJECT" -eq 1 ] || exit 0

INDEX="$CWD/.codegraph"
MARK="$INDEX/.tycon-setup-done"
# El exclude local de git: uno por repo, el mismo para todas sus copias. La ruta la da git.
# tolera: fuera de un repo git falla, y vacía quiere decir eso
EX="$(git -C "$CWD" rev-parse --git-path info/exclude 2>/dev/null)"
case "$EX" in ''|/*|[A-Za-z]:*) ;; *) EX="$CWD/$EX" ;; esac
# Claude Code guarda un registro del servidor por repo, compartido por sus copias: su marca va al lado del exclude.
REGISTERED="${EX:+${EX%/*}/codegraph-registered}"
# La carpeta de git de una copia de trabajo, y sólo ésa, trae `commondir`.
# tolera: fuera de un repo git falla, y vacía no es una copia
GIT_DIR_ABS="$(git -C "$CWD" rev-parse --absolute-git-dir 2>/dev/null)"
BUILD=1
[ -n "$GIT_DIR_ABS" ] && [ -f "$GIT_DIR_ABS/commondir" ] && [ ! -d "$INDEX" ] && BUILD=0

# ¿Ya seteado por esta tooling? -> nada que hacer (fast path de cada sesión)
if [ "$BUILD" -eq 0 ] || [ -f "$MARK" ]; then
  { [ -z "$REGISTERED" ] || [ -f "$REGISTERED" ]; } && exit 0
fi

# --- primera vez en este repo: setup completo ---
if [ "$BUILD" -eq 1 ] && [ ! -d "$INDEX" ]; then
  codegraph init -i "$CWD" >/dev/null 2>&1 || exit 0
fi

# El índice es de esta máquina: va al exclude local de git, nunca al .gitignore del equipo (un cambio ahí se termina
# subiendo). Fuera de un repo no se anota nada.
if [ -n "$EX" ]; then
  mkdir -p "$(dirname "$EX")" 2>/dev/null
  grep -qxF ".codegraph/" "$EX" 2>/dev/null || printf '.codegraph/\n' >> "$EX"
fi

# Registrar el MCP server del lado CLAUDE (scope local). SOLO si `claude` está: bajo Codex el
# server codegraph se registra por ~/.codex/config.toml (lo deja el instalador), no por este CLI —
# acá sería un no-op, y en una máquina solo-Codex el CLI ni existe.
# Sin `--path`: con la ruta de una copia, las demás consultarían el índice de ésa, el código de otra rama, sin aviso.
# Así el servidor busca el índice desde la carpeta de cada sesión.
# La marca de completado (la próxima sesión sale por el fast path de arriba) se escribe sólo con el trabajo hecho: con
# `claude`, si el registro salió bien (si falló, la próxima sesión lo reintenta, sin volver a indexar); sin `claude`, el
# índice es todo lo que hay que hacer, y el registro queda pendiente para cuando esté.
DONE=1
if command -v claude >/dev/null 2>&1; then
  BIN="$(command -v codegraph)"
  if ( cd "$CWD" || exit 1
       claude mcp remove codegraph >/dev/null 2>&1
       claude mcp add codegraph -- "$BIN" serve --mcp >/dev/null 2>&1 ); then
    # tolera: sin la marca, la próxima sesión registra de nuevo
    [ -n "$REGISTERED" ] && touch "$REGISTERED" 2>/dev/null
  else DONE=0; fi
fi
# tolera: sin la marca, la próxima sesión repite este camino sin volver a indexar
[ "$DONE" -eq 1 ] && [ -d "$INDEX" ] && touch "$MARK" 2>/dev/null

exit 0
