#!/usr/bin/env bash
# git-pre-push-global.sh — el pre-push de git que vale para TODOS los repos de la máquina.
# Se instala en ~/.git-hooks/pre-push (lo hace el instalador); `core.hooksPath` global apunta a esa carpeta.
#
# 🔴 POR QUÉ ES GLOBAL, Y NO SÓLO EL `.githooks/pre-push` DEL REPO. Con `core.hooksPath` global git usa SÓLO esa
# carpeta: el `.githooks/` de cada repo queda ignorado, en silencio (como lo documenta el pre-commit global).
# Un `pre-push` del repo, escrito y con sus pruebas en verde, no lo llamaría nadie — y es el freno
# antes de publicar: lo único que hay entre un nombre y un repo público. Puesto acá corre en CUALQUIER clon, también
# uno recién hecho, sin que nadie tenga que acordarse de prepararlo.
#
# QUÉ HACE, en orden:
#   1. Corre el pre-push que la persona ya tenía (el instalador lo conserva como `pre-push.local`), con los mismos
#      argumentos y la misma entrada que le da git. Si rechaza, el empuje se rechaza. Si está y no se puede ejecutar,
#      lo dice (no corrió) y sigue. Si el empuje lleva sólo marcas y ese pre-push sincroniza engram, no corre, y se dice.
#   1b. Corre el `.git/hooks/pre-push` propio del repo, igual que el anterior: con git usando la carpeta global, git no
#      lo llama. Si rechaza, el empuje se rechaza; si acepta, el freno corre igual después.
#   2. Llama al freno (scripts/hooks/public-push-guard.js) del arnés INSTALADO, no al del árbol que se empuja: una rama
#      no se juzga con su propia versión del freno. El FRENO decide todo: si el remoto es público, si el empuje es del
#      arnés (por el árbol, por lo que se empuja o por el repo al que va) y qué mira. Este guion no decide nada de eso
#      mientras el freno se pueda correr: decidirlo acá, mirando sólo si el árbol de trabajo trae un archivo, dejaría
#      salir sin mirar una rama del arnés empujada desde otra rama o desde un repo sin árbol.
#   2b. Si el freno deja salir, corre las reglas que vigilan todo el repo del arnés (scripts/hooks/pre-push-repo-rules.js,
#      del mismo arnés) sobre el commit que viaja; el guion decide si el empuje es del arnés. Si frena, no sale.
#   2d. Antes de esas reglas (es lo barato), el freno de empujes (scripts/hooks/pre-push-ci-queue.js, del mismo arnés):
#      con 3 pedidos del arnés con la CI en marcha, una rama más espera. Si frena, no sale y las reglas no corren. Un
#      error del propio guion no frena: se dice y el empuje sigue.
#   2c. Si sale, avisa lo que la revisión del pedido va a pedir (scripts/hooks/pre-push-signature-notice.js, del mismo
#      arnés): el comando de la firma de un cambio de control que no la trae, y main al día. Avisa, nunca frena.
#   3. Si el freno no se puede correr (no está el guion, no hay `node`): el empuje sale si nada dice que sea del arnés
#      (ni el árbol ni lo que se empuja traen scripts/install-tycon-hooks.sh). Si lo es, NO sale, tampoco a un remoto
#      que no es público (Azure DevOps, o una carpeta local cuya cadena de `origin` termina en una carpeta): las reglas
#      del repo corren a cualquier remoto y sin `node` no se pueden medir.
#      Límite declarado de este último paso: sin el freno, este guion no sabe qué repos el arnés declara suyos (la
#      tercera señal del freno); un repo del arnés que no trae ese archivo, empujado desde una máquina sin `node` o
#      sin arnés instalado, sale. Es el caso de una máquina donde tampoco corre nada más del arnés.
#
# No hay variable que lo apague. `.githooks/pre-push` del repo llama a este mismo archivo, para un clon con carpeta de
# hooks propia; sólo en ese caso, y sólo si no hay arnés instalado, vale el freno del propio árbol: se lo dice con
# `--own-tree <carpeta>` como primer argumento (un argumento, no una variable: una variable la pone cualquiera).

set -u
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

OWN_TREE=""
if [ "${1:-}" = "--own-tree" ]; then OWN_TREE="${2:-}"; shift 2 || shift; fi
REMOTE_NAME="${1:-}"
REMOTE_URL="${2:-}"
TREE_MARK="scripts/install-tycon-hooks.sh"
# La entrada de git (una línea por ref) se lee UNA vez: la necesitan el pre-push propio y el freno. Si no se pudo leer,
# no es «git no empuja nada»: se anota, y al freno se le dice con un argumento (que lee como «no pude mirar»).
INPUT_OK=1
INPUT="$(cat)" || INPUT_OK=0
feed() { if [ -n "$INPUT" ]; then printf '%s\n' "$INPUT"; fi; }

# ── 1. El pre-push que la persona ya tenía ───────────────────────────────────────────────────────────────────────
LOCAL_HOOK="$(dirname "$0")/pre-push.local"
# Sólo marcas: cada ref que viaja va a refs/tags/. Una marca no lleva commits nuevos, así que el pre-push propio que
# sincroniza engram (`engram sync`) no tiene nada que exportar; si corre, frena pidiendo commitear un chunk y deja el
# manifiesto y los chunks sueltos en el clon. Ese pre-push no corre; cualquier otro, sí.
solo_marcas() {
  [ "$INPUT_OK" = "1" ] && [ -n "$INPUT" ] || return 1
  printf '%s\n' "$INPUT" | awk 'NF && $3 !~ /^refs\/tags\// { otra = 1 } END { exit otra }'
}
if [ -x "$LOCAL_HOOK" ] && grep -q 'engram sync' "$LOCAL_HOOK" 2>/dev/null && solo_marcas; then
  echo "ℹ️  sólo marcas en este empuje: tu pre-push propio (pre-push.local) sincroniza engram y no corre, porque una marca no lleva commits nuevos" >&2
elif [ -x "$LOCAL_HOOK" ]; then
  if ! feed | con_variables_de_git "$LOCAL_HOOK" "$@"; then
    echo "⛔ tu pre-push propio (pre-push.local) rechazó el empuje" >&2
    exit 1
  fi
elif [ -e "$LOCAL_HOOK" ]; then
  echo "⚠️  tu pre-push propio ($LOCAL_HOOK) está y no se puede ejecutar: NO corrió. Dale permiso de ejecución (chmod +x)." >&2
fi

# ── 1b. El pre-push propio del repo en .git/hooks/, con los mismos argumentos y la misma entrada ────────────────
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
if ! feed | git_dir_hook pre-push "$@"; then
  echo "⛔ el gancho propio del repo (.git/hooks/pre-push) rechazó el empuje" >&2
  exit 1
fi

# ── 2. El freno del arnés instalado ──────────────────────────────────────────────────────────────────────────────
# Dónde está el arnés instalado: la variable TYCON_GUIDES_DIR; si no, la casa propia del arnés (`<TYCON_HOME>/harness`,
# que por defecto es ~/.tycon/harness: la versión que la máquina instaló), bajo HOME y —en Windows, con HOME en otra
# carpeta— bajo USERPROFILE. Este archivo corre COPIADO fuera del repo, así que no puede preguntárselo a
# scripts/setup/harness/tycon-home.js. Una máquina que todavía usa un clon como arnés lo dice con la variable.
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
GUARD="$(harness_dir)/scripts/hooks/public-push-guard.js"
WHY=""
if [ ! -f "$GUARD" ]; then
  WHY="no encontré el freno (public-push-guard.js) en el arnés instalado: actualizá el arnés, o decí dónde está con TYCON_GUIDES_DIR"
  # sin arnés instalado, el hook del repo puede prestar el freno del propio árbol (es lo único que hay)
  if [ -n "$OWN_TREE" ] && [ -f "$OWN_TREE/scripts/hooks/public-push-guard.js" ]; then
    GUARD="$OWN_TREE/scripts/hooks/public-push-guard.js"; WHY=""
  fi
fi
# el Node del arnés: el propio si está y es ejecutable; si no, el del PATH. No cambia el PATH.
# con el bash de la Mac (3.2) y `set -e`, un `.` que no encuentra el archivo corta el guion aunque lleve `||`: se mira antes
_hn="$(harness_dir)/scripts/lib/harness-node.sh"
{ [ -f "$_hn" ] && . "$_hn" 2>/dev/null; } || harness_node_bin() { echo node; }
HNODE="$(harness_node_bin)"
if [ -z "$WHY" ] && ! command -v "$HNODE" >/dev/null 2>&1; then WHY="falta node en el PATH con que corre git"; fi
# Los guiones del arnés leen los objetos de verdad de git: sin reemplazos (`git replace`) ni injertos, que muestran otro
# commit que el que sale (T-1889). El archivo de injertos no puede existir: va adentro de este guion, que es un archivo
# y no una carpeta, en cualquier sistema (`/dev/null/…`, en el bash de Git para Windows, se traduce a otra cosa). Los
# ganchos propios de la persona y del repo no lo reciben.
harness_node_real_objects() (
  unset GIT_REPLACE_REF_BASE
  GIT_NO_REPLACE_OBJECTS=1; GIT_GRAFT_FILE="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")/no-grafts"
  export GIT_NO_REPLACE_OBJECTS GIT_GRAFT_FILE
  exec "$HNODE" "$@"
)
# ── 2c. El aviso de la firma y de main (scripts/hooks/pre-push-signature-notice.js), con el empuje ya decidido ──────
# Toda salida del gancho pasa por acá: si el empuje sale, avisa lo que la revisión del pedido va a pedir (la firma de un
# cambio de control y main al día), venga de donde venga la decisión. Avisa y nunca frena: la salida del gancho es la
# decidida, diga lo que diga el aviso. Sin `node`, sin el guion o sin la entrada de git, no corre.
salir() {
  local rc="$1" notice
  notice="$(harness_dir)/scripts/hooks/pre-push-signature-notice.js"
  if [ "$rc" -eq 0 ] && [ "$INPUT_OK" -eq 1 ] && [ -f "$notice" ] && command -v "$HNODE" >/dev/null 2>&1; then
    # tolera: el aviso nunca frena; la salida del gancho es la ya decidida
    feed | harness_node_real_objects "$notice" "$REMOTE_NAME" "$REMOTE_URL" || true
  fi
  exit "$rc"
}
if [ -z "$WHY" ]; then
  if [ "$INPUT_OK" -eq 1 ]; then
    feed | harness_node_real_objects "$GUARD" pre-push "$REMOTE_NAME" "$REMOTE_URL"
  else
    # se le DICE (con cerrarle la entrada no alcanza: Node la reabre sobre nada y lee vacío, que es «nada que empujar»)
    harness_node_real_objects "$GUARD" pre-push "$REMOTE_NAME" "$REMOTE_URL" --input-unreadable </dev/null
  fi
  _rc=$?
  [ "$_rc" -eq 0 ] || exit "$_rc"
  # ── 2d. El freno de empujes (scripts/hooks/pre-push-ci-queue.js, del mismo arnés): con 3 pedidos del arnés con la CI
  # en marcha, una rama más no sale. Va antes de las reglas del repo: es lo barato, y con la cola llena cada reintento
  # no paga las suites para enterarse de que tiene que esperar. Decide él si el empuje es del arnés y de una máquina del
  # equipo que lo mantiene; sin poder preguntarle a la plataforma, deja salir. Sin la entrada de git no cuenta nada. Si
  # falta (un arnés a medio actualizar), no frena: es un turno, no un freno de publicación. Su «espera» es el código 75;
  # cualquier otro distinto de 0 es un error del propio guion (a medio escribir, un node que muere): se dice y sale.
  QUEUE="$(dirname "$GUARD")/pre-push-ci-queue.js"
  if [ "$INPUT_OK" -eq 1 ] && [ -f "$QUEUE" ]; then
    feed | harness_node_real_objects "$QUEUE" "$REMOTE_NAME" "$REMOTE_URL"
    _q=$?
    [ "$_q" -ne 75 ] || exit 1
    [ "$_q" -eq 0 ] || echo "⚠ el freno de empujes no pudo correr (salió $_q): el empuje sale igual." >&2
  fi
  # ── 2b. Las reglas que vigilan todo el repo del arnés, sobre el commit que viaja ─────────────────────────────────
  # Del mismo arnés que el freno. El guion decide si el empuje es del arnés, a cualquier remoto. Si falta (un arnés a
  # medio actualizar), lo decide el bloque de abajo («el freno no se pudo correr»): un empuje ajeno al arnés sale igual.
  RULES="$(dirname "$GUARD")/pre-push-repo-rules.js"
  if [ -f "$RULES" ]; then
    if [ "$INPUT_OK" -eq 1 ]; then
      feed | harness_node_real_objects "$RULES" "$REMOTE_NAME" "$REMOTE_URL"
    else
      harness_node_real_objects "$RULES" "$REMOTE_NAME" "$REMOTE_URL" --input-unreadable </dev/null
    fi
    salir "$?"
  fi
  RULES_MISSING=1
fi

# ── 3. El freno no se pudo correr: sólo pasa lo que claramente NO es público, o lo que nada dice que sea del arnés ──
REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null)" || REPO_ROOT=""
AZURE_HTTP='^https?://([^@/]+@)?(dev\.azure\.com|[^./]+\.visualstudio\.com)/'
AZURE_SSH='^(ssh://)?[^@/]+@(ssh\.dev\.azure\.com|vs-ssh\.visualstudio\.com)[:/]'
not_public() {
  local u="$1" dir="${REPO_ROOT:-.}" hop=0 abs rc
  while [ "$hop" -le 4 ]; do
    # sin dirección: al seguir una carpeta es «no tiene origin» (no sale de esta máquina); de entrada, git siempre
    # pasa una, así que vacía es una dirección que no se sabe leer → pública
    if [ -z "$u" ]; then [ "$hop" -gt 0 ]; return $?; fi
    if [[ "$u" =~ $AZURE_HTTP ]] || [[ "$u" =~ $AZURE_SSH ]]; then return 0; fi
    case "$u" in file://*) u="${u#file://}" ;; esac
    abs="$(cd "$dir" 2>/dev/null && cd "$u" 2>/dev/null && pwd)" || return 1   # no es una carpeta: no se sabe → público
    # sin las variables con que git corre el hook: con GIT_DIR puesta, `git -C <otro>` seguiría leyendo el repo de acá
    u="$(env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE -u GIT_PREFIX -u GIT_COMMON_DIR git -C "$abs" config --get remote.origin.url 2>/dev/null)"; rc=$?
    if [ "$rc" -ne 0 ] && [ "$rc" -ne 1 ]; then return 1; fi  # git no pudo contestar: no es «sin origin»
    [ "$rc" -eq 0 ] || u=""
    dir="$abs"; hop=$((hop + 1))
  done
  return 1
}
# ¿Algo dice que este empuje es del arnés? El árbol de trabajo, o cualquiera de las puntas que se empujan. Si no se
# pudo leer qué se empuja, no se sabe: cuenta como que sí.
is_harness_push() {
  [ "$INPUT_OK" -eq 1 ] || return 0
  if [ -n "$REPO_ROOT" ] && [ -f "$REPO_ROOT/$TREE_MARK" ]; then return 0; fi
  local _ref sha _rest
  while read -r _ref sha _rest; do
    [ -n "$_ref$sha$_rest" ] || continue                     # un renglón vacío
    case "$sha" in ''|*[!0-9a-f]*) return 0 ;; esac          # una línea que no se sabe leer: no se sabe qué se empuja
    case "$sha" in *[!0]*) ;; *) continue ;; esac            # todo ceros: borra una ref remota, no publica nada
    if git cat-file -e "$sha^{commit}:$TREE_MARK" 2>/dev/null; then return 0; fi
    # «no trae ese archivo» y «git no pudo leer lo que se empuja» salen igual: lo que no se puede leer cuenta como que sí
    git cat-file -e "$sha" 2>/dev/null || return 0
  done < <(printf '%s\n' "$INPUT")
  return 1
}
if ! is_harness_push; then salir 0; fi
if [ -n "${RULES_MISSING:-}" ]; then
  echo "⛔ EMPUJE FRENADO — no encontré las reglas del repo (pre-push-repo-rules.js) junto al freno: actualizá el arnés." >&2
  exit 1
fi
# un empuje del arnés corre las reglas del repo a cualquier remoto: sin el freno tampoco corren, y lo que no se midió
# no es verde
if not_public "$REMOTE_URL"; then
  echo "⛔ EMPUJE FRENADO — no pude correr las reglas del repo del arnés: $WHY." >&2
  exit 1
fi
echo "⛔ EMPUJE FRENADO — no pude correr el freno de publicación: $WHY." >&2
echo "   El remoto no es de Azure DevOps ni una carpeta local, así que se trata como público: «no pude mirar» no es «limpio», y nada salió." >&2
exit 1
