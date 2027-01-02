#!/usr/bin/env bash
# instinct-outside-tree.test.sh — el grabador de aprendizajes no escribe en un árbol que no trae su buzón.
#
# Si el comando de revisión creara `inbox/instincts/` dentro del árbol del arnés antes de mirar nada (también por
# listar), en un árbol que no la trae —una versión bajada, la copia pública— sería una carpeta que nadie le trajo: la
# prueba que mide «nadie escribe en el árbol» fallaría siempre a la primera sobre la copia, y en un arnés instalado lo
# escrito se perdería al actualizar.
# Se escribe en la casa de la persona (`<estado>/inbox/instincts/`), se lee en todos los lugares, y nadie crea
# una carpeta por leer. La regla vive en scripts/instincts/instinct-dirs.js; sus casos sueltos, en instinct-dirs.test.js.
#
# Qué fija:
#   T10  el resumen de descartadas de `list` nombra las carpetas de verdad, con uno o con dos lugares
#   T11  lo ya decidido en otro lugar se conoce, y entra a la revisión (instinct-observer.js)
#   T12  list, bulk-list, show y status ven todos los lugares y no crean nada
#   T13  approve y reject mueven el archivo dentro del lugar donde estaba
#   T15  sin tycon-home.js nadie cae al árbol: el comando de revisión sale 1 con el motivo
# Además: una carpeta que existe y no se deja leer se DICE (nunca se muestra como vacía); un borrado que falla al aprobar no pierde la decisión.
#
# Cómo corre: los guiones se COPIAN a un árbol de prueba (su raíz es ese árbol) y HOME es una carpeta de usuario de
# laboratorio, con el ambiente vacío (`env -i`). Sin modelo y sin red. Nunca escribe en el arnés ni en la carpeta de
# usuario real.
# Manual: bash scripts/tests/instinct-outside-tree.test.sh
set -uo pipefail
# La suite corre A PROPÓSITO con una TYCON_HOME heredada, como la tiene quien la exporta en su terminal: tycon-home.js la
# mira antes que HOME, así que un comando que no fije su ambiente (o no la saque) se iría a esa carpeta y el caso daría
# rojo. Los comandos medidos corren con `env -i`; el único que hereda el ambiente es `estado`, que la saca.
export TYCON_HOME="/una/casa/heredada/que/ningun/caso/tiene/que/usar"
TCG="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# niega y devuelve permisos en cualquier sistema: en Windows `chmod` no saca la lectura ni la escritura de una carpeta
NA="$TCG/scripts/tests/lib/no-access.js"
fallos=0
ok()  { echo "✅ $1"; }
bad() { echo "❌ $1 — $2"; fallos=$((fallos+1)); }

# en Windows las rutas van dentro de JSON y se comparan con las que escribe node: acá, siempre en la forma `C:/…`
# shellcheck disable=SC1091
source "$TCG/scripts/tests/lib/native-path.sh"
LAB=$(native_path "$(cd "$(mktemp -d)" && pwd -P)")   # la ruta real: Node resuelve el enlace del temporal y las rutas tienen que coincidir
limpiar() { pkill -9 -f "$LAB/" 2>/dev/null; chmod -R u+rwX "$LAB" 2>/dev/null; rm -rf "$LAB"; }
trap limpiar EXIT
trap 'exit 130' INT TERM HUP
con_limite() { perl -e 'alarm shift; exec @ARGV or die "no pude ejecutar $ARGV[0]\n"' "${TYCON_TEST_LIMIT_S:-60}" "$@"; }
mkdir -p "$LAB/bin" "$LAB/tmp"
ln -sf "$(command -v node)" "$LAB/bin/node"

# Un árbol de prueba con los guiones adentro. $2: buzon (trae su README.md) | sobrante (la carpeta que dejó una versión
# anterior, sin README.md) | limpio. $3 = sin-estado: no copia tycon-home.js.
arbol() {
  local A="$LAB/$1"
  mkdir -p "$A/scripts/instincts" "$A/scripts/hooks" "$A/scripts/setup/harness"
  cp "$TCG/scripts/instincts/"*.js "$A/scripts/instincts/"
  cp -R "$TCG/scripts/lib" "$A/scripts/lib"
  [ "${3:-}" = sin-estado ] || cp "$TCG/scripts/setup/harness/tycon-home.js" "$A/scripts/setup/harness/"
  case "${2:-limpio}" in
    buzon) mkdir -p "$A/inbox/instincts" && printf '# el buzón\n' > "$A/inbox/instincts/README.md" ;;
    sobrante) mkdir -p "$A/inbox/instincts/pending" ;;
  esac
  echo "$A"
}
# Dónde vive el estado de una carpeta de usuario: se le pregunta a tycon-home.js, no se escribe a mano. $2 = own | legacy
estado() { env -u TYCON_HOME node -e 'const TH = require(process.argv[1]); process.stdout.write(process.argv[3] === "own" ? TH.ownStateDir(process.argv[2]) : TH.legacyStateDir(process.argv[2]))' "$TCG/scripts/setup/harness/tycon-home.js" "$1" "$2"; }
# Una carpeta de usuario de laboratorio. $2: siempre (por omisión) | propia (vive en la casa propia del arnés) |
# bajada (propia, con una versión bajada). $3: el clon que declara que mantiene. Deja la carpeta en H y su casa de
# propuestas en CASA (se llama sin subshell: las dos son variables de la suite).
casa() {
  local forma="${2:-siempre}" E
  H="$LAB/$1"
  mkdir -p "$H"
  if [ "$forma" = siempre ]; then E="$(estado "$H" legacy | slash_text)"; else
    E="$(estado "$H" own | slash_text)"; mkdir -p "$E"
    if [ "$forma" = bajada ]; then printf '{"sources":[{"kind":"release"}]}' > "$E/harness-state.json"; else printf '{"sources":[]}' > "$E/harness-state.json"; fi
  fi
  [ -n "${3:-}" ] && { mkdir -p "$H/.tycon"; printf '{"paths":{"maintained":"%s"}}' "$3" > "$H/.tycon/config.json"; }
  CASA="$E/inbox/instincts"
}
instinto() { # $1=archivo  $2=trigger  $3..=renglones extra
  local f="$1" trig="$2"; shift 2
  mkdir -p "$(dirname "$f")"
  { echo "# Auto-generated by instinct-observer.js"; echo "trigger: \"$trig\""; echo "action: \"una acción\""; echo "project: \"Totora\""
    for extra in "$@"; do echo "$extra"; done; } > "$f"
}
primer_nivel() { ls -A "$1" | sort | tr '\n' ' '; }
# las carpetas ilegibles tienen que seguir siendo carpetas (el buzón toma un archivo en su lugar como «no está»), así que
# la lectura se niega con los permisos, como la escritura: donde no frenan (root, o administrador con el privilegio de
# respaldo), esos casos se saltean
PERMISOS_NO_FRENAN=0; node "$NA" frenan || PERMISOS_NO_FRENAN=1
sin_inbox_en_casa() { ! find "$1" -type d -name inbox 2>/dev/null | grep . >/dev/null; }

# $1=árbol $2=carpeta de usuario $3=JS con la biblioteca del árbol cargada como `o` → lo que da en SAL, rc en RC, los
# avisos en $LAB/<nombre del árbol>.log
# USERPROFILE: en Windows node saca de ahí la carpeta de la persona, y con `env -i` sólo HOME la dejaría en la real.
biblioteca() {
  SAL="$(con_limite env -i HOME="$2" USERPROFILE="$2" PATH="$(bash_path "$LAB/bin"):/usr/bin:/bin" TMPDIR="$LAB/tmp" \
    node -e 'const o = require(process.argv[1]); process.stdout.write(String(eval(process.argv[2])));' "$1/scripts/instincts/instinct-observer.js" "$3" 2> "$LAB/$(basename "$1").log")"; RC=$?
}
revisar() { # $1=árbol $2=carpeta de usuario $3..=argumentos de instinct-promote → salida en SAL, rc en RC
  local A="$1" H="$2"; shift 2
  # RC es el del comando, no el de slash_text: la suite corre con pipefail
  SAL="$(con_limite env -i HOME="$H" USERPROFILE="$H" PATH="$(bash_path "$LAB/bin"):/usr/bin:/bin" TMPDIR="$LAB/tmp" node "$A/scripts/instincts/instinct-promote.js" "$@" 2>&1 | slash_text)"; RC=$?
}
decidido_aprobado() { instinto "$1/promoted/20260910-a-aaaaaaaaaa.yaml" "MARCA-APROBADO buscar con el índice primero" "hash: aaaaaaaaaa" 'approved_at: "2026-09-10T00:00:00.000Z"'; }

# ═══ T10 · el resumen de descartadas de `list` nombra las carpetas de verdad ═════════════════════════════════════
# stable-data: la lista sólo resume lo descartado en los últimos 14 días; el caso lleva la fecha de hoy, que no se afirma
HOY=$(date -u +%Y%m%d)
descartada() { instinto "$1/descartados/$HOY-cu-c3c3c3c3c3.yaml" "PROPUESTA-CUBIERTA" "hash: c3c3c3c3c3" 'cubierto_por: "aaaaaaaaaa"' "veces_descartada: $2"; }
for forma in siempre propia; do
  A=$(arbol "t10-$forma"); casa "casa-t10-$forma" "$forma"
  descartada "$CASA" 1
  # con UN lugar: nombra la carpeta real (la de la casa), no una del árbol
  revisar "$A" "$H" list
  if [ "$RC" = 0 ] && echo "$SAL" | grep -F "1 propuesta(s) que la revisión del observer descartó" >/dev/null \
    && echo "$SAL" | grep -F "movela de $CASA/descartados/ a $CASA/pending/" >/dev/null && [ ! -e "$A/inbox" ]; then
    ok "T10 estado «${forma}»: list resume la descartada y dice de qué carpeta a cuál moverla (las de la casa)"
  else bad "T10 resumen de descartadas, un lugar ($forma)" "rc=$RC $(echo "$SAL" | tail -3 | tr '\n' '|' | cut -c1-400)"; fi
done
# con descartadas en DOS lugares: la propuesta una vez, con el mayor contador, y las dos carpetas
A=$(arbol t10-dos sobrante); casa casa-t10-dos
descartada "$CASA" 5; descartada "$A/inbox/instincts" 3
revisar "$A" "$H" list
if [ "$RC" = 0 ] && echo "$SAL" | grep -F "1 propuesta(s) que la revisión del observer descartó" >/dev/null && echo "$SAL" | grep -F "(descartada 5 veces)" >/dev/null \
  && [ "$(echo "$SAL" | grep -F "Están en:" | grep -o "inbox/instincts/descartados/" | wc -l | tr -d ' ')" = 2 ] \
  && echo "$SAL" | grep -F "Están en:" | grep -F "$CASA/descartados/" >/dev/null && echo "$SAL" | grep -F "Están en:" | grep -E '(: |, )inbox/instincts/descartados/' >/dev/null; then
  ok "T10 list resume la descartada una vez (5 veces) aunque su constancia esté en dos lugares, y nombra las dos carpetas"
else bad "T10 resumen con dos lugares" "rc=$RC $(echo "$SAL" | tail -4 | tr '\n' '|' | cut -c1-500)"; fi

# ═══ T11 · lo decidido en otro lugar ════════════════════════════════════════════════════════════════════════════
CONOCE='o.existingHashes().has("b2b2b2b2b2")'
# (a) ya rechazado en el buzón que dejó una versión anterior en el árbol
A=$(arbol t11a sobrante); casa casa-t11a
instinto "$A/inbox/instincts/archived/20260901-x-b2b2b2b2b2.yaml" "MARCA-RECHAZADO" "hash: b2b2b2b2b2" 'rejected_at: "2026-09-01T00:00:00.000Z"'
biblioteca "$A" "$H" "$CONOCE"
if [ "$RC" = 0 ] && [ "$SAL" = true ]; then ok "T11 Observer_KnowsWhatWasDecidedElsewhere — (a) conoce lo rechazado en el buzón sobrante del árbol"
else bad "T11 (a) rechazado en el árbol" "rc=$RC dio «${SAL}» $(tail -3 "$LAB/t11a.log" | tr '\n' ' ')"; fi
# (b) aprobado en el clon que la máquina declara que mantiene; (c) y entra al pedido de revisión
CLON=$(arbol t11-clon buzon)
decidido_aprobado "$CLON/inbox/instincts"
A=$(arbol t11b); casa casa-t11b bajada "$CLON"
biblioteca "$A" "$H" 'o.existingHashes().has("aaaaaaaaaa")'
if [ "$RC" = 0 ] && [ "$SAL" = true ]; then ok "T11 (b) conoce lo aprobado en el clon mantenido"
else bad "T11 (b) aprobado en el clon" "rc=$RC dio «${SAL}» $(tail -3 "$LAB/t11b.log" | tr '\n' ' ')"; fi
biblioteca "$A" "$H" 'o.promptDeRevision([{ trigger: "buscar", action: "usar el índice", candidate_index: 1 }], [{ key: "Totora|Bash|grep", count: 5, items: [] }]).prompt'
if [ "$RC" = 0 ] && echo "$SAL" | grep -F "MARCA-APROBADO" >/dev/null; then ok "T11 (c) lo decidido en el clon entra a la revisión"
else bad "T11 (c) decidido sólo en el clon" "rc=$RC $(tail -3 "$LAB/t11b.log" | tr '\n' ' ')"; fi
# (g) lo ya DECIDIDO en un lugar de lectura que existe y no se deja leer: se dice (puede volver a proponerse)
if [ "$PERMISOS_NO_FRENAN" = 1 ]; then echo "⏭️  T11 (g) decididos ilegibles: NO MEDIDO — los permisos no frenan acá (root, o administrador con el privilegio de respaldo): node lee y escribe igual"; else
  A=$(arbol t11g sobrante); casa casa-t11g
  instinto "$A/inbox/instincts/promoted/20260902-y-b2b2b2b2b2.yaml" "MARCA-ILEGIBLE" "hash: b2b2b2b2b2"
  node "$NA" sin-lectura-por-permiso "$A/inbox/instincts/promoted"
  biblioteca "$A" "$H" "$CONOCE"
  node "$NA" devolver "$A/inbox/instincts/promoted"
  if [ "$RC" = 0 ] && [ "$SAL" = false ] && grep -F "no pude leer inbox/instincts/promoted" "$LAB/t11g.log" | grep -F "puede volver a proponerse" >/dev/null \
    && [ "$(grep -c "no pude leer inbox/instincts/promoted" "$LAB/t11g.log")" = 1 ]; then
    ok "T11 (g) con las aprobadas de un lugar de lectura ilegibles, lo dice una vez (puede volver a proponerse) y sigue"
  else bad "T11 (g) decididos ilegibles" "rc=$RC dio «${SAL}» avisos=$(grep -c 'no pude leer' "$LAB/t11g.log") $(tail -3 "$LAB/t11g.log" | tr '\n' ' ' | cut -c1-300)"; fi
fi

# ═══ T12 · list, bulk-list, show y status ven todos los lugares y no crean nada ═════════════════════════════════
A=$(arbol t12 sobrante); casa casa-t12 bajada
instinto "$A/inbox/instincts/pending/20261001-arbol-b1b1b1b1b1.yaml" "MARCA-DEL-ARBOL" "hash: b1b1b1b1b1" "confidence: 0.9"
instinto "$CASA/pending/20261002-casa-c2c2c2c2c2.yaml" "MARCA-DE-LA-CASA" "hash: c2c2c2c2c2" "confidence: 0.9"
instinto "$CASA/pending/20261003-rep-d3d3d3d3d3.yaml" "MARCA-REPETIDA" "hash: d3d3d3d3d3" "confidence: 0.9"
instinto "$A/inbox/instincts/pending/20261003-rep-d3d3d3d3d3.yaml" "MARCA-REPETIDA" "hash: d3d3d3d3d3" "confidence: 0.9"
revisar "$A" "$H" list; LISTA="$SAL"; RC_L=$RC
revisar "$A" "$H" bulk-list; BULK="$SAL"
if [ "$RC_L" = 0 ] && echo "$LISTA" | grep -F "MARCA-DEL-ARBOL" >/dev/null && echo "$LISTA" | grep -F "MARCA-DE-LA-CASA" >/dev/null \
  && [ "$(echo "$LISTA" | grep -c 'trigger: MARCA-REPETIDA')" = 1 ] && echo "$LISTA" | grep -F "también en inbox/instincts" >/dev/null \
  && echo "$LISTA" | grep -F "$CASA" >/dev/null && echo "$LISTA" | grep -F "3 instincts pending" >/dev/null \
  && [ "$(echo "$BULK" | grep -c .)" = 3 ] && [ "$(echo "$BULK" | grep -c d3d3d3d3d3)" = 1 ]; then
  ok "T12 Promote_ListShowStatus_AllPlaces_CreateNothing — list y bulk-list traen lo del árbol y lo de la casa, el hash repetido una vez con su nota, y dicen de qué lugar es cada grupo"
else bad "T12 list en todos los lugares" "rc=$RC_L $(echo "$LISTA" | head -14 | tr '\n' '|' | cut -c1-500) bulk=$(echo "$BULK" | tr '\n' '|')"; fi
revisar "$A" "$H" show b1b1b1b1b1; S1="$SAL"; R1=$RC
revisar "$A" "$H" show c2c2c2c2c2; S2="$SAL"; R2=$RC
if [ "$R1" = 0 ] && [ "$R2" = 0 ] && echo "$S1" | grep -F "# File: $A/inbox/instincts/pending/20261001-arbol-b1b1b1b1b1.yaml" >/dev/null && echo "$S2" | grep -F "# File: $CASA/pending/20261002-casa-c2c2c2c2c2.yaml" >/dev/null; then
  ok "T12 show encuentra la del árbol y la de la casa e imprime la ruta de cada una"
else bad "T12 show" "rc=$R1/$R2 $(echo "$S1" | head -1) · $(echo "$S2" | head -1)"; fi
# show también encuentra lo decidido y lo descartado, en cualquiera de los lugares
instinto "$A/inbox/instincts/promoted/20260920-ap-e5e5e5e5e5.yaml" "MARCA-APROBADA-EN-EL-ARBOL" "hash: e5e5e5e5e5"
instinto "$CASA/archived/20260921-re-f6f6f6f6f6.yaml" "MARCA-RECHAZADA-EN-LA-CASA" "hash: f6f6f6f6f6"
instinto "$A/inbox/instincts/descartados/20260922-de-a7a7a7a7a7.yaml" "MARCA-DESCARTADA-EN-EL-ARBOL" "hash: a7a7a7a7a7"
OKS=0
for par in "e5e5e5e5e5|$A/inbox/instincts/promoted/20260920-ap-e5e5e5e5e5.yaml" "f6f6f6f6f6|$CASA/archived/20260921-re-f6f6f6f6f6.yaml" "a7a7a7a7a7|$A/inbox/instincts/descartados/20260922-de-a7a7a7a7a7.yaml"; do
  revisar "$A" "$H" show "${par%%|*}"
  [ "$RC" = 0 ] && echo "$SAL" | grep -F "# File: ${par#*|}" >/dev/null && OKS=$((OKS+1))
done
[ "$OKS" = 3 ] && ok "T12 show encuentra una aprobada y una descartada del árbol y una rechazada de la casa" \
  || bad "T12 show en los demás estados" "encontró $OKS de 3"
rm -f "$A/inbox/instincts/promoted/"*.yaml "$CASA/archived/"*.yaml "$A/inbox/instincts/descartados/"*.yaml
revisar "$A" "$H" status
if [ "$RC" = 0 ] && echo "$SAL" | grep -F "$CASA" | grep -E '^\* .*pending 2 · promoted 0 · archived 0 · drafts 0 · descartados 0.*acá se escribe' >/dev/null \
  && echo "$SAL" | grep -F "inbox/instincts — " | grep -v "$CASA" | grep -E '^  .*pending 2 ' >/dev/null && echo "$SAL" | grep -F "paths.maintained" >/dev/null; then
  ok "T12 status: una línea por lugar con sus cuentas, el de escritura marcado, y dice que la versión bajada no declara el clon que mantiene"
else bad "T12 status" "rc=$RC $(echo "$SAL" | tr '\n' '|' | cut -c1-500)"; fi
# una carpeta de pendientes que EXISTE y no se deja leer no es «no hay pendientes»: list lo dice y status pone «?»
if [ "$PERMISOS_NO_FRENAN" = 1 ]; then echo "⏭️  T12 carpeta ilegible: NO MEDIDO — los permisos no frenan acá (root, o administrador con el privilegio de respaldo): node lee y escribe igual"; else
  node "$NA" sin-lectura-por-permiso "$A/inbox/instincts/pending"
  revisar "$A" "$H" list; L_SAL="$SAL"; L_RC=$RC
  revisar "$A" "$H" status
  node "$NA" devolver "$A/inbox/instincts/pending"
  if [ "$L_RC" = 0 ] && echo "$L_SAL" | grep -F "no pude leer inbox/instincts/pending" >/dev/null && echo "$L_SAL" | grep -F "MARCA-DE-LA-CASA" >/dev/null \
    && [ "$RC" = 0 ] && echo "$SAL" | grep -F "inbox/instincts — " | grep -v "$CASA" | grep -F "pending ? ·" >/dev/null && echo "$SAL" | grep -F "? = esa carpeta existe y no la pude leer" >/dev/null; then
    ok "T12 una carpeta de pendientes ilegible se dice: list avisa (y muestra lo de la casa) y status pone «?» en vez de 0"
  else bad "T12 carpeta ilegible" "list rc=$L_RC [$(echo "$L_SAL" | grep -c 'no pude leer')] status=[$(echo "$SAL" | tr '\n' '|' | cut -c1-400)]"; fi
  # lo mismo para los demás comandos que leen: show y approve avisan y dicen «no encontrado», sin traza; y el resumen
  # de descartadas de list avisa su carpeta ilegible
  mkdir -p "$A/inbox/instincts/descartados"; node "$NA" sin-lectura-por-permiso "$A/inbox/instincts/pending"; node "$NA" sin-lectura-por-permiso "$A/inbox/instincts/descartados"
  revisar "$A" "$H" show b1b1b1b1b1; S_SAL="$SAL"; S_RC=$RC
  revisar "$A" "$H" approve b1b1b1b1b1; A_SAL="$SAL"; A_RC=$RC
  revisar "$A" "$H" list
  node "$NA" devolver "$A/inbox/instincts/pending"; node "$NA" devolver "$A/inbox/instincts/descartados"; rmdir "$A/inbox/instincts/descartados"
  if [ "$S_RC" = 1 ] && echo "$S_SAL" | grep -F "no pude leer inbox/instincts/pending" >/dev/null && echo "$S_SAL" | grep -F "no encontrado" >/dev/null && ! echo "$S_SAL" | grep -E '^\s+at ' >/dev/null \
    && [ "$A_RC" = 1 ] && echo "$A_SAL" | grep -F "no pude leer inbox/instincts/pending" >/dev/null && ! echo "$A_SAL" | grep -E '^\s+at ' >/dev/null \
    && [ -f "$A/inbox/instincts/pending/20261001-arbol-b1b1b1b1b1.yaml" ] && echo "$SAL" | grep -F "no pude leer inbox/instincts/descartados" >/dev/null; then
    ok "T12 show y approve sobre una carpeta ilegible avisan y dicen «no encontrado» (sin traza, sin tocar nada), y list avisa los descartados ilegibles"
  else bad "T12 show/approve/resumen con carpeta ilegible" "show rc=$S_RC [$(echo "$S_SAL" | head -2 | tr '\n' '|')] approve rc=$A_RC [$(echo "$A_SAL" | head -2 | tr '\n' '|')] list=[$(echo "$SAL" | grep -c 'descartados')]"; fi
fi
# status dice por qué NO lee el clon que la máquina declara: no existe, no trae buzón, o la configuración está rota
CLON_SIN=$(arbol t12-clon-sin-buzon sobrante)
for caso in "no-existe|$LAB/un-clon-que-no-esta|esa carpeta no existe" "sin-buzon|$CLON_SIN|no trae su buzón"; do
  nombre="${caso%%|*}"; resto="${caso#*|}"
  A2=$(arbol "t12-nota-$nombre"); casa "casa-t12-nota-$nombre" bajada "${resto%%|*}"
  revisar "$A2" "$H" status
  if [ "$RC" = 0 ] && echo "$SAL" | grep -F "! " | grep -F "${resto#*|}" >/dev/null && ! echo "$SAL" | grep -F "no declara el clon" >/dev/null && [ "$(echo "$SAL" | grep -c ' — pending ')" = 1 ]; then
    ok "T12 status, clon declarado que $nombre: no lo suma y dice por qué"
  else bad "T12 status, clon $nombre" "rc=$RC $(echo "$SAL" | tr '\n' '|' | cut -c1-400)"; fi
done
A2=$(arbol t12-nota-rota); casa casa-t12-nota-rota bajada; printf '{ esto no es JSON' > "$H/.tycon/config.json"
revisar "$A2" "$H" status; S_SAL="$SAL"; S_RC=$RC
revisar "$A2" "$H" list
if [ "$S_RC" = 0 ] && echo "$S_SAL" | grep -F "! " | grep -F "no es JSON válido" >/dev/null && ! echo "$S_SAL" | grep -F "no declara el clon" >/dev/null \
  && [ "$RC" = 0 ] && echo "$SAL" | grep -F "no es JSON válido" >/dev/null && echo "$SAL" | grep -F "No hay instincts pending." >/dev/null; then
  ok "T12 con la configuración rota, status y list lo dicen (no «no declara el clon», ni «no hay pendientes» a secas)"
else bad "T12 configuración rota" "status rc=$S_RC [$(echo "$S_SAL" | tr '\n' '|' | cut -c1-300)] list=[$(echo "$SAL" | tr '\n' '|' | cut -c1-200)]"; fi
# con todo vacío, ninguno crea nada
A=$(arbol t12-vacio); casa casa-t12-vacio; ANTES=$(primer_nivel "$A")
RCS=""
for cmd in list bulk-list status "show ffffffffff"; do
  # shellcheck disable=SC2086
  revisar "$A" "$H" $cmd; RCS="$RCS$RC"
done
if [ "$RCS" = 0001 ] && [ "$(primer_nivel "$A")" = "$ANTES" ] && sin_inbox_en_casa "$H"; then
  ok "T12 con todo vacío, list, bulk-list, status y show no crean ninguna carpeta (árbol y casa iguales)"
else bad "T12 nada creado por leer" "rcs=$RCS árbol=[$(primer_nivel "$A")] casa=[$(find "$H" -name inbox | head -2 | tr '\n' ' ')]"; fi

# ═══ T13 · approve y reject mueven dentro del lugar donde estaba ════════════════════════════════════════════════
CLON=$(arbol t13-clon buzon)
A=$(arbol t13 sobrante); casa casa-t13 bajada "$CLON"
instinto "$CASA/pending/20261002-casa-c2c2c2c2c2.yaml" "MARCA-DE-LA-CASA" "hash: c2c2c2c2c2" "confidence: 0.95" "engram_promoted: false" 'tycon_artifact_suggestion: "advisor:NOEXISTE-C1"'
instinto "$A/inbox/instincts/pending/20261001-arbol-b1b1b1b1b1.yaml" "MARCA-DEL-ARBOL" "hash: b1b1b1b1b1"
instinto "$CLON/inbox/instincts/pending/20261004-clon-e4e4e4e4e4.yaml" "MARCA-DEL-CLON" "hash: e4e4e4e4e4" "engram_promoted: false"
instinto "$CASA/pending/20261003-rep-d3d3d3d3d3.yaml" "MARCA-REPETIDA" "hash: d3d3d3d3d3" "engram_promoted: false"
instinto "$A/inbox/instincts/pending/20261003-rep-d3d3d3d3d3.yaml" "MARCA-REPETIDA" "hash: d3d3d3d3d3" "engram_promoted: false"
revisar "$A" "$H" approve c2c2c2c2c2; AP="$SAL"; R_AP=$RC
if [ "$R_AP" = 0 ] && [ -f "$CASA/promoted/20261002-casa-c2c2c2c2c2.yaml" ] && [ ! -e "$CASA/pending/20261002-casa-c2c2c2c2c2.yaml" ] \
  && [ -f "$CASA/drafts/c2c2c2c2c2-advisor-noexiste-c1.md" ] && echo "$AP" | grep -F "Archivo: $CASA/drafts/c2c2c2c2c2-advisor-noexiste-c1.md" >/dev/null \
  && ! echo "$AP" | grep -i "commite" >/dev/null && [ ! -e "$A/inbox/instincts/promoted" ] && [ ! -e "$A/inbox/instincts/drafts" ]; then
  ok "T13 Promote_ApproveReject_StayInTheirPlace — aprobar la de la casa la mueve dentro de la casa; el borrador nace ahí, con su ruta completa y sin el consejo de commitear"
else bad "T13 approve en la casa" "rc=$R_AP casa=[$(ls "$CASA" "$CASA/promoted" "$CASA/drafts" 2>&1 | tr '\n' ' ')] $(echo "$AP" | grep -i 'archivo\|commit' | tr '\n' '|')"; fi
# el proyecto de engram de un instinto sin proyecto propio es el global de la organización, que dice su perfil
# (`engram.global_project`): sin perfil, el bloque lo deja marcado para completar; el núcleo no supone el de ninguna (T-410)
sin_proyecto() { mkdir -p "$(dirname "$1")"; printf '# Auto-generated by instinct-observer.js\ntrigger: "%s"\naction: "una acción"\nhash: %s\n' "$2" "$3" > "$1"; }
sin_proyecto "$CASA/pending/20261005-casa-a6a6a6a6a6.yaml" "MARCA-SIN-PERFIL" a6a6a6a6a6
revisar "$A" "$H" approve a6a6a6a6a6
if [ "$RC" = 0 ] && echo "$SAL" | grep -F 'project: "<proyecto global del equipo: engram.global_project del perfil>"' >/dev/null && ! echo "$SAL" | grep -i "tycon-global" >/dev/null; then
  ok "T13b Promote_SinPerfil_ElProyectoGlobalQuedaParaCompletar"
else bad "T13b sin perfil" "rc=$RC $(echo "$SAL" | grep 'project:' | tr '\n' '|')"; fi
printf '{ "engram": { "global_project": "Acme-Global" } }\n' > "$A/team-profile.json"
sin_proyecto "$CASA/pending/20261005-casa-f5f5f5f5f5.yaml" "MARCA-CON-PERFIL" f5f5f5f5f5
revisar "$A" "$H" approve f5f5f5f5f5
if [ "$RC" = 0 ] && echo "$SAL" | grep -F 'project: "Acme-Global"' >/dev/null; then
  ok "T13c Promote_ConPerfil_UsaElProyectoGlobalDelPerfil"
else bad "T13c con perfil" "rc=$RC $(echo "$SAL" | grep 'project:' | tr '\n' '|')"; fi
rm -f "$A/team-profile.json"
revisar "$A" "$H" reject b1b1b1b1b1 --reason "prueba"; R_RE=$RC
revisar "$A" "$H" approve e4e4e4e4e4; R_CL=$RC
if [ "$R_RE" = 0 ] && [ -f "$A/inbox/instincts/archived/20261001-arbol-b1b1b1b1b1.yaml" ] && [ ! -e "$CASA/archived" ] \
  && [ "$R_CL" = 0 ] && [ -f "$CLON/inbox/instincts/promoted/20261004-clon-e4e4e4e4e4.yaml" ] && [ ! -e "$CASA/promoted/20261004-clon-e4e4e4e4e4.yaml" ]; then
  ok "T13 rechazar la del árbol la deja en el árbol, y aprobar la del clon mantenido la deja en el clon"
else bad "T13 reject en el árbol / approve en el clon" "rc=$R_RE/$R_CL árbol=[$(ls "$A/inbox/instincts" 2>&1 | tr '\n' ' ')] clon=[$(ls "$CLON/inbox/instincts" "$CLON/inbox/instincts/promoted" 2>&1 | tr '\n' ' ')]"; fi
revisar "$A" "$H" approve d3d3d3d3d3
if [ "$RC" = 0 ] && [ -f "$CASA/promoted/20261003-rep-d3d3d3d3d3.yaml" ] && [ -f "$A/inbox/instincts/pending/20261003-rep-d3d3d3d3d3.yaml" ] \
  && echo "$SAL" | grep -F "otra copia" | grep -F "inbox/instincts/pending/20261003-rep-d3d3d3d3d3.yaml" >/dev/null; then
  ok "T13 el mismo hash en dos lugares: actúa sobre el primero (el de escritura) y dice dónde quedó la otra copia"
else bad "T13 hash repetido" "rc=$RC $(echo "$SAL" | grep -i 'copia' | head -2 | tr '\n' '|') casa=[$(ls "$CASA/promoted" 2>&1 | tr '\n' ' ')]"; fi

# si la pendiente no se puede borrar después de escribir la decisión, la decisión no se pierde: se dice y se sigue
if [ "$PERMISOS_NO_FRENAN" = 1 ]; then echo "⏭️  T13 borrado que falla: NO MEDIDO — los permisos no frenan acá (root, o administrador con el privilegio de respaldo): node lee y escribe igual"; else
  A=$(arbol t13-borrado); casa casa-t13-borrado
  instinto "$CASA/pending/20261005-bo-b8b8b8b8b8.yaml" "MARCA-SIN-BORRAR" "hash: b8b8b8b8b8" "engram_promoted: false"
  mkdir -p "$CASA/promoted"; node "$NA" sin-escritura "$CASA/pending"
  revisar "$A" "$H" approve b8b8b8b8b8
  node "$NA" devolver "$CASA/pending"
  if [ "$RC" = 0 ] && [ -f "$CASA/promoted/20261005-bo-b8b8b8b8b8.yaml" ] && echo "$SAL" | grep -F "no pude borrar" >/dev/null \
    && echo "$SAL" | grep -F "Borrala a mano" >/dev/null && echo "$SAL" | grep -F 'topic_key: "instinct-b8b8b8b8b8"' >/dev/null && ! echo "$SAL" | grep -E '^\s+at ' >/dev/null; then
    ok "T13 si la pendiente no se puede borrar, la aprobación queda escrita, se dice y la memoria a guardar sale igual (sin traza)"
  else bad "T13 borrado que falla" "rc=$RC $(echo "$SAL" | head -6 | tr '\n' '|' | cut -c1-400)"; fi
  # y lo mismo al rechazar
  instinto "$CASA/pending/20261006-re-c9c9c9c9c9.yaml" "MARCA-SIN-BORRAR-AL-RECHAZAR" "hash: c9c9c9c9c9"
  mkdir -p "$CASA/archived"; node "$NA" sin-escritura "$CASA/pending"
  revisar "$A" "$H" reject c9c9c9c9c9 --reason "prueba"
  node "$NA" devolver "$CASA/pending"
  if [ "$RC" = 0 ] && grep -qF 'rejection_reason: "prueba"' "$CASA/archived/20261006-re-c9c9c9c9c9.yaml" 2>/dev/null && echo "$SAL" | grep -F "no pude borrar" >/dev/null \
    && echo "$SAL" | grep -F "Borrala a mano" >/dev/null && ! echo "$SAL" | grep -E '^\s+at ' >/dev/null; then
    ok "T13 lo mismo al rechazar: el rechazo queda escrito con su motivo, y se dice que la pendiente no se pudo borrar"
  else bad "T13 borrado que falla al rechazar" "rc=$RC $(echo "$SAL" | head -4 | tr '\n' '|' | cut -c1-300)"; fi
fi

# ═══ T15 · sin tycon-home.js nadie cae al árbol ═════════════════════════════════════════════════════════════════
A=$(arbol t15 limpio sin-estado); casa casa-t15; ANTES=$(primer_nivel "$A")
revisar "$A" "$H" list
if [ "$RC" = 1 ] && [ "$(primer_nivel "$A")" = "$ANTES" ] && sin_inbox_en_casa "$H" \
  && echo "$SAL" | grep -F "tycon-home.js" >/dev/null && ! echo "$SAL" | grep -E '^\s+at ' >/dev/null; then
  ok "T15 NoStateResolver_PromoteExits1 — sin tycon-home.js el comando de revisión sale 1 con el motivo, sin traza y sin escribir"
else bad "T15 sin tycon-home.js" "list rc=$RC [$(echo "$SAL" | head -3 | tr '\n' '|')] árbol=[$(primer_nivel "$A")]"; fi

echo
if [ "$fallos" = 0 ]; then echo "instinct-outside-tree: todo verde"; exit 0; fi
echo "instinct-outside-tree: $fallos en rojo"; exit 1
