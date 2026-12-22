#!/usr/bin/env bash
# git-pre-commit-global.sh — el pre-commit de git que vale para TODOS los repos de la máquina.
# Se instala en ~/.git-hooks/pre-commit (lo hace install-tycon-hooks.sh); `core.hooksPath` global
# apunta a ese directorio.
#
# 🔴 POR QUÉ EXISTE ESTE ARCHIVO, Y NO SÓLO EL DE CADA REPO
# Varias guías del arnés documentan el patrón "el repo referencia el linter desde su propio
# `.githooks/pre-commit`" — el lint de frontmatter de stories, el lint de la wiki, el `check.js` de
# paridad con Codex. Sin este archivo, **ninguno corre.** Cuando `core.hooksPath` está seteado a nivel
# global, git usa SÓLO ese directorio: los `.githooks/` de cada repo quedan ignorados, en silencio y
# sin un error que lo delate. Los linters quedan escritos, documentados y adoptados — y no se
# ejecutan nunca.
#
# La solución no es sacar el hooksPath global (rompería el sync de engram, que sí depende de él):
# es que el hook global **delegue** en el del repo. Con eso el patrón que las guías ya documentan
# empieza a funcionar de verdad, y cada repo sigue decidiendo qué chequea sin tocar config global.
#
# Orden: primero los ganchos de la persona y del repo (`pre-commit.local`, `.git/hooks/pre-commit`,
# `.githooks/pre-commit`; cualquiera puede rechazar el commit), después los controles del arnés y al final el sync de
# engram (nunca lo rechaza). Al revés, un commit rechazado igual dejaría chunks stageados.

set -uo pipefail
# git les exporta GIT_DIR a sus ganchos, y desde una copia enlazada vale `<repo>/.git/worktrees/<copia>`: un hijo que hace
# `git init <carpeta>` o `git config` en una carpeta temporal con esa variable le escribe el config al repo común y lo deja
# pelado (core.bare=true). Se sacan GIT_DIR, GIT_WORK_TREE y GIT_COMMON_DIR si git encuentra el mismo repo sin ellas: el
# gancho corre en la raíz de su copia. Un commit con --git-dir y --work-tree (una carpeta de trabajo sin .git) las
# necesita: ahí quedan. GIT_INDEX_FILE queda siempre: en un commit parcial es el índice temporal con lo que se commitea.
# Los ganchos propios de la persona y del repo las reciben como llegaron (`con_variables_de_git`).
_tycon_gd_set=${GIT_DIR+1}; _tycon_gd=${GIT_DIR-}; _tycon_wt_set=${GIT_WORK_TREE+1}; _tycon_wt=${GIT_WORK_TREE-}
_tycon_cd_set=${GIT_COMMON_DIR+1}; _tycon_cd=${GIT_COMMON_DIR-}
# En Windows, Node busca un programa sin carpeta (`git`) primero en la carpeta de trabajo, que acá es el repo: un git.exe
# dejado ahí correría dentro de este gancho en lugar del real. Con NoDefaultCurrentDirectoryInExePath en el entorno, no
# (T-908). Va antes del primer git de este gancho, que corre parado en el repo. Un commit o un empuje hecho fuera de
# una sesión de Claude Code no la trae de settings.json: la pone el gancho. Con un valor propio queda el propio.
# En Mac y Linux no hace nada.
: "${NoDefaultCurrentDirectoryInExePath:=1}"; export NoDefaultCurrentDirectoryInExePath
if [ "$(git rev-parse --absolute-git-dir 2>/dev/null || true)" = "$(env -u GIT_DIR -u GIT_WORK_TREE -u GIT_COMMON_DIR git rev-parse --absolute-git-dir 2>/dev/null || true)" ]; then
  unset GIT_DIR GIT_WORK_TREE GIT_COMMON_DIR
fi
con_variables_de_git() (
  if [ -n "$_tycon_gd_set" ]; then export GIT_DIR="$_tycon_gd"; fi
  if [ -n "$_tycon_wt_set" ]; then export GIT_WORK_TREE="$_tycon_wt"; fi
  if [ -n "$_tycon_cd_set" ]; then export GIT_COMMON_DIR="$_tycon_cd"; fi
  exec "$@"
)

REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null)" || exit 0

# sólo lectura: el chequeo antes de la firma del ok de guardar, que corre este gancho con su índice propio. Ahí no se
# escribe, no se gasta la emergencia y los avisos que nunca rechazan no corren. En un commit de verdad (el índice del
# repo o su .lock) la variable no apaga nada
SOLO_LECTURA=0
if [ "${TYCON_PRECOMMIT_READ_ONLY:-}" = 1 ]; then
  case "${GIT_INDEX_FILE:-}" in */save-ok-controls-*|save-ok-controls-*) SOLO_LECTURA=1 ;; esac
fi

# El pre-commit global que el dev ya tenía sigue corriendo: el instalador lo conserva como
# `pre-commit.local` al lado de éste, se invoca PRIMERO, y si rechaza, el commit se rechaza.
# Mandarlo a un .bak lo dejaría de correr sin aviso.
LOCAL_HOOK="$(dirname "$0")/pre-commit.local"
if [ -x "$LOCAL_HOOK" ]; then
  if ! con_variables_de_git "$LOCAL_HOOK" "$@"; then
    echo "⛔ tu pre-commit propio (pre-commit.local) rechazó el commit" >&2
    exit 1
  fi
fi

# ── 0.1. El pre-commit propio del repo en .git/hooks/ ─────────────────────────────────────────────────────────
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
# Devuelve el código del gancho del repo; 0 si no corrió. Está copiado igual en los tres ganchos globales: cada uno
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
  TYCON_GIT_DIR_HOOK="$name:$common" con_variables_de_git "$hook" "$@"
}
if ! git_dir_hook pre-commit "$@"; then
  echo "⛔ el gancho propio del repo (.git/hooks/pre-commit) rechazó el commit" >&2
  exit 1
fi

# ── 1b. Migraciones SQL: compilarlas sin ejecutar, y AVISAR ─────────────────────
# Una migración con un error de sintaxis puede llegar al commit sin haberse ejecutado nunca y frenar un
# despliegue entero. Nunca rechaza el commit: el script sale 0 siempre, y
# acá tampoco se deja que un fallo propio lo rechace. Lo dispara git, así que corre igual desde la
# terminal, VS Code, Claude o Codex. Off: TYCON_SQL_COMPILE=0.
#
# Las variables renombradas a inglés: el nombre viejo sigue apagando hasta el retiro. Este archivo corre
# COPIADO en ~/.git-hooks, así que la biblioteca se busca en el arnés; sin ella (o si no carga), sólo el nombre nuevo —
# nunca rompe un commit. Cuesta ~100 ms por commit.
# El lugar del arnés: la variable; si no, el lugar y su nombre viejo que el instalador escribió al lado de este gancho
# (places.sh, con lo que da tycon-home.js / state-dir.sh) y, con el nombre de la carpeta de Claude Code de ese archivo,
# bajo HOME y —en Windows, con HOME en otra carpeta— bajo USERPROFILE. Sin nada de eso, vacío: quien llama mira la casa
# propia y, si tampoco está, dice que no encontró el arnés. Una sola función para todas las lecturas. Los dos nombres
# van escritos: este archivo corre copiado fuera del repo (copia declarada en
# scripts/tests/fixtures/harness-place-names.json; una prueba frena si se desfasa). Sin `-L` ni `readlink`: preguntar si
# algo es un enlace no anda igual en el bash de Git para Windows; alcanza con que la carpeta exista.
harness_dir() {
  if [ -n "${TYCON_GUIDES_DIR:-}" ]; then printf '%s' "$TYCON_GUIDES_DIR"; return 0; fi
  TYCON_P_PLACE=""; TYCON_P_LEGACY_PLACE=""; TYCON_P_CLAUDE_DIR=""
  # shellcheck disable=SC1091
  if [ -f "$(dirname "$0")/places.sh" ]; then . "$(dirname "$0")/places.sh" 2>/dev/null; fi
  for _hd_cand in "$TYCON_P_PLACE" "$TYCON_P_LEGACY_PLACE"; do
    if [ -n "$_hd_cand" ] && [ -d "$_hd_cand/scripts" ]; then printf '%s' "$_hd_cand"; return 0; fi
  done
  _hd_cname="${TYCON_P_CLAUDE_DIR##*/}"
  for _hd_base in "${HOME:-}" "${USERPROFILE:-}"; do
    [ -n "$_hd_base" ] && [ -n "$_hd_cname" ] || continue
    if command -v cygpath >/dev/null 2>&1; then _hd_base="$(cygpath -u "$_hd_base" 2>/dev/null || printf '%s' "$_hd_base")"; fi
    for _hd_name in tycon-harness tycon-claude-guides; do
      if [ -d "$_hd_base/$_hd_cname/$_hd_name/scripts" ]; then printf '%s' "$_hd_base/$_hd_cname/$_hd_name"; return 0; fi
    done
  done
  printf '%s' "$TYCON_P_PLACE"
}
# Una máquina sin Claude Code tiene el arnés en su casa propia: <TYCON_HOME>/harness (la variable, si es una ruta
# absoluta) o ~/.tycon/harness. Se mira DESPUÉS de los dos nombres de siempre, a propósito: donde están, siguen mandando.
# Va aparte de `harness_dir`, que es la misma función, letra por letra, que la de .githooks/pre-commit-checks.
harness_own_home() {
  # sin los blancos de los bordes, como trim() en JS (también un salto de línea, y la BOM y el NBSP de los bordes)
  _ho="${TYCON_HOME:-}"
  while :; do
    _ho_antes="$_ho"
    _ho="${_ho#"${_ho%%[![:space:]]*}"}"; _ho="${_ho%"${_ho##*[![:space:]]}"}"
    _ho="${_ho#$'\xef\xbb\xbf'}"; _ho="${_ho#$'\xc2\xa0'}"; _ho="${_ho%$'\xc2\xa0'}"
    [ "$_ho" = "$_ho_antes" ] && break
  done
  # la misma lectura que `_tycon_home_root` de state-dir.sh (este gancho corre copiado y todavía no sabe dónde está el
  # arnés para cargarlo): una ruta de Windows con su unidad vale en Git Bash, que la pasa a `/c/…`
  case "$_ho" in
    /*) ;;
    # tolera: si cygpath no puede leer la ruta, queda como llegó y el `-d` de abajo decide
    [A-Za-z]:[\\/]*) if command -v cygpath >/dev/null 2>&1; then _ho="$(cygpath -u "$_ho" 2>/dev/null || printf '%s' "$_ho")"; else _ho="${HOME:-}/.tycon"; fi ;;
    *) _ho="${HOME:-}/.tycon" ;;
  esac
  if [ -d "$_ho/harness/scripts" ]; then printf '%s' "$_ho/harness"; fi
}
_TCG_DIR="$(harness_dir)"
if [ -z "${TYCON_GUIDES_DIR:-}" ] && [ ! -d "$_TCG_DIR/scripts" ]; then
  _ho_dir="$(harness_own_home)"
  [ -n "$_ho_dir" ] && _TCG_DIR="$_ho_dir"
fi

# ── 1. Delegación al pre-commit del repo ─────────────────────────────────────────────────────
# Si el repo trae el suyo, corre y su veredicto MANDA. Es lo que hace que
# `.githooks/pre-commit` deje de ser decorativo. Le llega el arnés que encontró este gancho (TYCON_GUIDES_DIR): el del
# repo no tiene places.sh al lado y así busca en el mismo lugar; una variable que la persona ya puso, manda.
_deleg_env=()
if [ -z "${TYCON_GUIDES_DIR:-}" ] && [ -d "$_TCG_DIR/scripts" ]; then _deleg_env=(env "TYCON_GUIDES_DIR=$_TCG_DIR"); fi
if [ -x "$REPO_ROOT/.githooks/pre-commit" ]; then
  # ${a[@]+…}: con el bash 3.2 de la Mac y `set -u`, un arreglo vacío sin esa forma corta el guion
  if ! ${_deleg_env[@]+"${_deleg_env[@]}"} "$REPO_ROOT/.githooks/pre-commit"; then
    echo "⛔ pre-commit del repo rechazó el commit (.githooks/pre-commit)" >&2
    exit 1
  fi
elif [ -f "$REPO_ROOT/.githooks/pre-commit" ]; then
  # Existe pero sin permiso de ejecución: es un hook que el dev cree que corre y no corre —
  # exactamente el modo de falla que este archivo vino a cerrar. Se avisa, no se bloquea.
  echo "⚠ $REPO_ROOT/.githooks/pre-commit existe pero NO es ejecutable — no se corrió. Arreglalo con: chmod +x .githooks/pre-commit" >&2
fi
# el Node del arnés: el propio si está y es ejecutable; si no, el del PATH. No cambia el PATH ni exporta
# nada: el .githooks/pre-commit del repo del dev sigue corriendo con su Node
# con el bash de la Mac (3.2) y `set -e`, un `.` que no encuentra el archivo corta el guion aunque lleve `||`: se mira antes
_hn="$_TCG_DIR/scripts/lib/harness-node.sh"
{ [ -f "$_hn" ] && . "$_hn" 2>/dev/null; } || harness_node_bin() { echo node; }
HNODE="$(harness_node_bin)"
# Los guiones del arnés leen los objetos de verdad de git: sin reemplazos (`git replace`) ni injertos, que muestran otro
# commit que el que se guarda (T-1889). El archivo de injertos no puede existir: va adentro de este guion, que es un
# archivo y no una carpeta, en cualquier sistema (`/dev/null/…`, en el bash de Git para Windows, se traduce a otra cosa).
# Los ganchos propios de la persona y del repo no lo reciben.
harness_node_real_objects() (
  unset GIT_REPLACE_REF_BASE
  GIT_NO_REPLACE_OBJECTS=1; GIT_GRAFT_FILE="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")/no-grafts"
  export GIT_NO_REPLACE_OBJECTS GIT_GRAFT_FILE
  exec "$HNODE" "$@"
)
_LEGACY_SH="$_TCG_DIR/scripts/lib/legacy-names.sh"
if [ -f "$_LEGACY_SH" ] && . "$_LEGACY_SH" 2>/dev/null && command -v legacy_env >/dev/null 2>&1; then
  LEGACY_NAMES_WHERE="scripts/hooks/git-pre-commit-global.sh"
  legacy_env TYCON_SQL_COMPILE
  legacy_env TYCON_REVIEWER_RULES
fi
SQL_COMPILA="$_TCG_DIR/scripts/ci/sql-compile.js"
if [ "$SOLO_LECTURA" = 0 ] && [ "${TYCON_SQL_COMPILE:-1}" != "0" ] && [ -f "$SQL_COMPILA" ] && command -v "$HNODE" >/dev/null 2>&1; then
  # tolera: la compilación de las migraciones avisa y nunca frena el commit
  harness_node_real_objects "$SQL_COMPILA" --staged --repo "$REPO_ROOT" || true
fi
# ── 1b'. Reglas del CLAUDE.md fuera de «Reglas para revisores»: AVISAR ──
# Los revisores del pipeline no cargan el CLAUDE.md: las reglas propias del repo les llegan sólo
# por esa sección. Una regla nueva escrita en otra parte del archivo el revisor no la ve — el aviso
# lo dice al commitear. Con TYPESAFE_API_KEY filtra por probabilidad (tachando antes de mandar);
# sin llave avisa toda línea nueva fuera de la sección. Nunca rechaza. Off: TYCON_REVIEWER_RULES=0.
REGLAS_REV="$_TCG_DIR/scripts/ci/reviewer-rules.js"
if [ "$SOLO_LECTURA" = 0 ] && [ "${TYCON_REVIEWER_RULES:-1}" != "0" ] && [ -f "$REGLAS_REV" ] && command -v "$HNODE" >/dev/null 2>&1; then
  # tolera: el aviso de las reglas del CLAUDE.md nunca rechaza el commit
  harness_node_real_objects "$REGLAS_REV" --staged --repo "$REPO_ROOT" || true
fi
# ── 1c. El catálogo de producción: forma verificada, y RECHAZA ───────
# `.tycon/production.json` declara qué servidores de base son de producción; el freno
# `prod-access-guard.js` decide con eso. Es lista BLANCA: sólo host, environment y keychain — el
# usuario de la base NO va (vive junto a la contraseña, en el Llavero). A diferencia del bloque
# 1b, acá el veredicto MANDA: una declaración mal formada deja el freno decidiendo con basura.
# Con su nombre anterior (`.tycon/produccion.json`) también, hasta que los productos migren.
# La única salida es la emergencia del próximo commit que la persona firmó en su terminal en este repo
# (`harness.js sign emergency --commit`, lib/harness-sign.js): se gasta sólo si el catálogo rechaza. `TYCON_PROD_LINT=0` ya no apaga nada; se dice.
LINT_PROD="$_TCG_DIR/scripts/production/lint-production-json.js"
SIGN_LIB="$_TCG_DIR/scripts/lib/harness-sign.js"
if [ "${TYCON_PROD_LINT:-1}" = "0" ]; then
  echo "ℹ TYCON_PROD_LINT=0 ya no apaga la revisión del catálogo de producción: la salida es la emergencia (harness.js sign emergency)" >&2
fi
if [ -f "$LINT_PROD" ] && command -v "$HNODE" >/dev/null 2>&1; then
  if ! harness_node_real_objects "$LINT_PROD" --staged --repo "$REPO_ROOT"; then
    # en el chequeo de sólo lectura la emergencia se mira sin gastarla: la necesita el commit que viene después
    if [ "$SOLO_LECTURA" = 1 ]; then
      # tolera: sin emergencia firmada, has-commit sale distinto de 0 y su texto no le sirve a quien commitea
      if [ -f "$SIGN_LIB" ] && harness_node_real_objects "$SIGN_LIB" has-commit --repo "$REPO_ROOT" 2>/dev/null; then
        echo "⚠ el catálogo de producción rechaza el commit; hay una emergencia firmada, y se gasta al commitear" >&2
      else
        echo "⛔ el catálogo de producción rechazaría el commit (.tycon/production.json): arreglalo, o que la persona firme la emergencia del commit" >&2
        exit 1
      fi
    # tolera: sin emergencia que gastar, consume-commit sale distinto de 0; el rechazo del catálogo lo dice abajo
    elif [ -f "$SIGN_LIB" ] && _emerg="$(harness_node_real_objects "$SIGN_LIB" consume-commit --repo "$REPO_ROOT" 2>/dev/null)"; then
      echo "⚠ el catálogo de producción rechazó el commit y pasa por la emergencia firmada: ${_emerg}" >&2
    else
      echo "⛔ el catálogo de producción rechazó el commit (.tycon/production.json)" >&2
      echo "   Arreglá el catálogo. Si hay que commitear igual, lo decide la persona: firma en su terminal, en este repo," >&2
      echo "   node \"$_TCG_DIR/scripts/setup/harness.js\" sign emergency --reason \"<por qué>\" --commit" >&2
      echo "   (vale para el próximo commit de este repo, por 30 minutos)" >&2
      exit 1
    fi
  fi
elif git -C "$REPO_ROOT" diff --cached --name-only 2>/dev/null | grep -E '\.tycon/(production|produccion)\.json$' >/dev/null; then
  # sin el lint o sin node NO se saltea en silencio cuando el commit toca el catálogo: se dice
  echo "⚠ el commit toca el catálogo de producción (.tycon/production.json) y no pude verificarlo (falta $LINT_PROD o node)" >&2
fi

# ── 1d. Las pruebas del repo no cargan nada de esta máquina ni del arnés: RECHAZA ─────────────
# Una prueba que queda en el repo del proyecto (la evidencia de una capa, por ejemplo) y carga un ayudante desde la
# carpeta del arnés pasa en esta máquina y en la CI del proyecto da «Cannot find module». El control mira lo que el
# commit agrega en los archivos de prueba; en el repo del arnés no aplica. La salida es la misma emergencia del commit
# que el catálogo de producción.
RUTAS_PRUEBA="$_TCG_DIR/scripts/ci/check-test-machine-paths.js"
if [ -f "$RUTAS_PRUEBA" ] && command -v "$HNODE" >/dev/null 2>&1; then
  harness_node_real_objects "$RUTAS_PRUEBA" --staged --repo "$REPO_ROOT"; _rp=$?
  if [ "$_rp" = 1 ]; then
    if [ "$SOLO_LECTURA" = 1 ]; then
      # tolera: sin emergencia firmada, has-commit sale distinto de 0 y su texto no le sirve a quien commitea
      if [ -f "$SIGN_LIB" ] && harness_node_real_objects "$SIGN_LIB" has-commit --repo "$REPO_ROOT" 2>/dev/null; then
        echo "⚠ una prueba carga algo de esta máquina o del arnés; hay una emergencia firmada, y se gasta al commitear" >&2
      else
        exit 1
      fi
    # tolera: sin emergencia que gastar, consume-commit sale distinto de 0; el rechazo del catálogo lo dice abajo
    elif [ -f "$SIGN_LIB" ] && _emerg="$(harness_node_real_objects "$SIGN_LIB" consume-commit --repo "$REPO_ROOT" 2>/dev/null)"; then
      echo "⚠ una prueba carga algo de esta máquina o del arnés y el commit pasa por la emergencia firmada: ${_emerg}" >&2
    else
      echo "   Si hay que commitear igual, lo decide la persona: firma en su terminal, en este repo," >&2
      echo "   node \"$_TCG_DIR/scripts/setup/harness.js\" sign emergency --reason \"<por qué>\" --commit" >&2
      exit 1
    fi
  elif [ "$_rp" != 0 ]; then
    echo "⚠ no pude mirar si las pruebas del commit cargan algo de esta máquina (código $_rp): el commit sigue" >&2
  fi
fi

# ── 2. Sync de engram ──────────────────────────────────────────────────────────────────────────
# Sólo en repos que lo pidieron: con .engram/ Y .engram-project. Rechaza el commit sólo si la memoria que el commit puede
# llevar trae una clave o una nota personal: exportarla y prepararla la llevaría al repo y a su historial.
cd "$REPO_ROOT" || exit 0
# sin la carpeta en el disco y sin nada de ella preparado, no hay memoria que mirar (un preparado cuya carpeta se borró
# después igual viaja: por eso no alcanza con mirar el disco)
if [ ! -d "$REPO_ROOT/.engram" ] && [ -z "$(git diff --cached --name-only -- .engram 2>/dev/null)" ]; then exit 0; fi

# La revisión de claves corre en todo repo con .engram/, antes de cualquier salida de abajo: con el sync apagado o sin
# engram, un `git add -A` igual prepara la memoria. Mira lo preparado (como está en el índice, que es lo que se guarda) y
# lo pendiente en el disco. Con una clave o una nota personal, el commit no se crea y la memoria se saca de lo preparado. Sin el detector
# (un arnés viejo) o sin poder mirar, la memoria se saca de lo preparado y el commit pasa: viaja cuando se pueda revisar.
_SECRETOS="$_TCG_DIR/scripts/lib/engram-chunk-secrets.js"
revisar_memoria() {
  local rc
  if [ -f "$_SECRETOS" ] && command -v "$HNODE" >/dev/null 2>&1; then
    harness_node_real_objects "$_SECRETOS" --repo "$REPO_ROOT"
    rc=$?
  else
    rc=2
    echo "engram: no pude revisar la memoria antes de prepararla (falta $_SECRETOS o node): no se prepara; viaja en un commit cuando el arnés esté al día" >&2
  fi
  case "$rc" in
    0) return 0 ;;
    1) git reset -q -- .engram/ 2>/dev/null; exit 1 ;;
    *) git reset -q -- .engram/ 2>/dev/null; exit 0 ;;
  esac
}
revisar_memoria

# en sólo lectura no se exporta la memoria: escribe en el repo, y corre al commitear
[ "$SOLO_LECTURA" = 1 ] && exit 0
[ -d "$REPO_ROOT/.engram" ] || exit 0
[ -f "$REPO_ROOT/.engram-project" ] || exit 0

# engram: este repo PIDE el sync (.engram-project). Con la llave `integrations.engram` apagada no se
# hace y se dice en UNA línea; con la configuración rota, el aviso y sin sync; sin lector, sigue el sync. Este archivo se
# instala COPIADO a ~/.git-hooks/, así que el lector se busca en el arnés, no al lado. Nunca se rechaza un commit por esto.
_CFG_JS="$_TCG_DIR/scripts/lib/tycon-config.js"
if [ -f "$_CFG_JS" ] && command -v "$HNODE" >/dev/null 2>&1; then
  _AV="$(mktemp)"
  # --switch: TYCON_ENGRAM_HOOK puesto manda por encima de la llave, en los dos sentidos (=1 sincroniza aunque la llave
  # esté apagada; =0 ya salió arriba)
  _ESTADO="$(harness_node_real_objects "$_CFG_JS" key engram --hook --switch TYCON_ENGRAM_HOOK 2>"$_AV")" || _ESTADO="prendida"
  case "$_ESTADO" in
    apagada) rm -f "$_AV"; echo "engram apagado en esta máquina: este repo pide sincronizar su memoria (.engram-project) y no se hace (prender: integrations.engram=true en ~/.tycon/config.json o TYCON_ENGRAM=1)"; exit 0 ;;
    rota) cat "$_AV" >&2; rm -f "$_AV"; exit 0 ;;
  esac
  rm -f "$_AV"
fi

# el nombre se lee con el mismo lector que el chequeo de engram; como este archivo se instala copiado, se busca en el arnés
# (sin ese archivo se lee acá con la misma regla, y la memoria se sincroniza igual que antes)
_NOMBRE_SH="$_TCG_DIR/scripts/lib/engram-project-name.sh"
if [ -f "$_NOMBRE_SH" ] && . "$_NOMBRE_SH" 2>/dev/null; then
  PROJECT="$(engram_name_from_file "$REPO_ROOT/.engram-project")"
else
  PROJECT="$(LC_ALL=C awk '{ gsub(/[[:space:]]/, "") } $0 != "" { print; exit }' "$REPO_ROOT/.engram-project" 2>/dev/null)"
fi
[ -n "$PROJECT" ] || exit 0
command -v engram >/dev/null 2>&1 || exit 0

OUTPUT="$(engram sync --project "$PROJECT" 2>&1 || true)"

if printf '%s' "$OUTPUT" | grep "Created chunk" >/dev/null; then
  # lo recién exportado pasa por la misma revisión antes de prepararse
  revisar_memoria
  git add .engram/
  echo "engram: nuevo chunk auto-staged ($PROJECT)"
fi

exit 0
