#!/usr/bin/env bash
# githook-renames.test.sh — un archivo MOVIDO no esquiva los controles del pre-commit que se disparan por ruta.
#
# EL CASO. Varios controles del pre-commit corren SÓLO si el commit toca ciertas rutas («un commit de guías no paga el
# costo»). Si la lista de lo tocado sale de `git diff --cached --name-only`, git, por defecto, empareja un borrado con
# un alta de contenido parecido y lista sólo la ruta NUEVA. Un `git mv` de un archivo vigilado a una carpeta que no lo
# está dejaría la lista sin ninguna ruta vigilada: el control no correría, y lo que ese archivo sostiene se iría del repo
# sin una palabra. Lo mismo pasa en el pipeline de pull request (un archivo movido fuera de `skills/` contaría como
# «sin código»); acá se mide en las dos partes del pre-commit.
#
# QUÉ SE MIDE, con los hooks REALES del repo corridos sobre repos de juguete (un doble mínimo por control, que anota
# su llamada):
#   la parte del arnés — los tres disparos por ruta sin filtro de carpeta. Llevan `--no-renames`:
#     · H1  el presupuesto de los bloques del CLAUDE.md: un bloque movido fuera de `claude-md-blocks/`, y la guía del
#           detalle movida de nombre;
#     · H2  la versión pública del mapa del arnés: la privada movida de nombre (el control corre y frena: no la puede
#           leer del índice);
#     · H3  la paridad (`build/check.js`): un hook movido fuera de `scripts/hooks/`.
#   la parte de las skills — sus dos disparos piden la lista CON la carpeta (`-- skills agents …`, `-- 'agents/*.md'`): git
#     compara sólo adentro de ella, no encuentra con quién emparejar y lista la ruta vieja como borrada. Ya corren bien y
#     no se tocan: S1 y S2 lo dejan fijado.
#   Los espejos: mover un archivo que ningún control vigila sigue sin correr nada; tocar uno vigilado sin moverlo sigue
#   corriendo su control.
#   L — una lista GRANDE en el índice (6000 archivos): con `git diff | grep -q` y `pipefail`, git muere por SIGPIPE y la
#     paridad, los bloques y el quoting de bash 3.2 no corren; y un índice que git no puede leer frena, no pasa.
#   G — la búsqueda en la lista no depende de otro programa: con grep, awk y tr que no entregan nada, o que se caen, cada
#     control que se dispara por ruta corre igual. Un disparo que lee «no encontré» cuando la lectura falló saltea su
#     control y el commit entra con salida 0.
#
# 🔴 Rojo sin `--no-renames`: H1 (los dos), H2 y H3 no corren su control y el hook sale
#    0 callado. S1, S2 y los espejos dan verde. Con la lista leída por caño, L da 4 en rojo (la paridad, los
#    bloques y el quoting no corren; el índice roto sale 0); su espejo da verde. Con los disparos por `grep`, G da rojo
#    en los dos modos y sus espejos dan verde.
#
# Portable (`requiere: []`): sin red, sin agent-skills instalado, sin herramientas del vocabulario; HOME de juguete y
# git sin las variables que git le pasa a sus hooks.
# Correr: bash scripts/tests/githook-renames.test.sh   (~5 s)

set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# las dos partes viven en el control único (.githooks/pre-commit-checks); cada caso lo corre entero, como un commit
HARNESS_HOOK="${ROOT}/.githooks/pre-commit-checks"
SKILLS_HOOK="${HARNESS_HOOK}"
if [ ! -f "${HARNESS_HOOK}" ]; then
  echo "githook-renames: NO MEDIDO — no encontré los controles del pre-commit (${HARNESS_HOOK}); esto no es verde"
  exit 1
fi
T="$(mktemp -d "${TMPDIR:-/tmp}/githook-renames.XXXXXX")" || { echo "githook-renames: NO MEDIDO — no pude crear una carpeta temporal"; exit 1; }
T="$(cd "${T}" && pwd -P)"
trap 'rm -rf "${T}"' EXIT
mkdir -p "${T}/home"
export HOME="${T}/home" TYCON_NO_NIGHTLY_EXAM=1 TYCON_NO_GUI_ENV=1
# GITHUB_ACTIONS: en la CI el lint y el shellcheck del control no miran (los mira su propio paso), y acá se mide que corran
unset XDG_CONFIG_HOME TYCON_GUIDES_DIR TYCON_SKILLS_DIR GITHUB_ACTIONS

TOTAL=0; FAILS=0
ok() { TOTAL=$((TOTAL + 1)); echo "✅ githook-renames: $1"; }
no() { TOTAL=$((TOTAL + 1)); FAILS=$((FAILS + 1)); echo "❌ githook-renames: $1"; }

# git de la suite y de los hooks que lanza: sin lo que git le exporta a un hook (la carpeta decide el repo)
clean_env() { env -u GIT_DIR -u GIT_INDEX_FILE -u GIT_WORK_TREE -u GIT_COMMON_DIR -u GIT_PREFIX "$@"; }
lab_git() { clean_env git -c user.email=t@t -c user.name=t -c commit.gpgsign=false -c core.hooksPath=/dev/null "$@"; }

# un doble de un control: anota su nombre y sus argumentos en el archivo que diga CALLS, y sale 0
stub_js() { # <archivo> <nombre>
  mkdir -p "$(dirname "$1")"
  printf '%s\n' "require('fs').appendFileSync(process.env.CALLS, '$2 ' + process.argv.slice(2).join(' ') + '\\n');" > "$1"
}
text() { # <archivo> <título> — contenido con cuerpo: git empareja un movimiento por contenido
  mkdir -p "$(dirname "$1")"
  printf '%s\n' "# $2" "" "Un párrafo de relleno para que el archivo no esté vacío." "Otro, con el nombre adentro: $2." > "$1"
}

# ── el repo de juguete del arnés ────────────────────────────────────────────────────────────────────────────────────
HARNESS="${T}/harness-base"
text "${HARNESS}/README.md" "el índice"
text "${HARNESS}/guides/harness-pieces.md" "la guía del detalle"
text "${HARNESS}/claude-md-blocks/style.md" "un bloque"
text "${HARNESS}/artifacts/mapa-arnes.html" "el mapa privado"
text "${HARNESS}/onboarding/mini-class/mapa-del-arnes.html" "el mapa público"
text "${HARNESS}/scripts/tools/harness-map/publica.json" "la configuración del mapa"
text "${HARNESS}/scripts/hooks/sample-hook.js" "un hook"
text "${HARNESS}/docs/note.txt" "una nota"
stub_js "${HARNESS}/scripts/ci/check-claude-md-blocks.js" blocks
stub_js "${HARNESS}/scripts/tools/harness-map/public-version.js" public-map
stub_js "${HARNESS}/build/check.js" parity
( cd "${HARNESS}" && lab_git init -q . && lab_git add -A && lab_git commit -qm base ) > /dev/null 2>&1 \
  || { echo "githook-renames: NO MEDIDO — no pude armar el repo de juguete del arnés"; exit 1; }

# ── el repo de juguete de las skills, y el arnés (de juguete) que su hook consulta ───────────────────────────────────
SKILLS="${T}/skills-base"
text "${SKILLS}/agents/reviewer.md" "un revisor"
text "${SKILLS}/skills/sample/SKILL.md" "una skill"
text "${SKILLS}/docs/note.txt" "una nota"
( cd "${SKILLS}" && lab_git init -q . && lab_git add -A && lab_git commit -qm base ) > /dev/null 2>&1 \
  || { echo "githook-renames: NO MEDIDO — no pude armar el repo de juguete de las skills"; exit 1; }
TOY_GUIDES="${T}/guides"
stub_js "${TOY_GUIDES}/build/check.js" parity
stub_js "${TOY_GUIDES}/scripts/publishing/third-party-coverage.js" coverage

# variant <base> <nombre> → copia el repo base a ${T}/<nombre>; deja R (el repo), CALLS (las llamadas) y OUT (la salida)
variant() { R="${T}/$2"; cp -R "$1" "${R}"; CALLS="${R}.calls"; OUT="${R}.out"; : > "${CALLS}"; }
move() { ( cd "${R}" && mkdir -p "$(dirname "$2")" && lab_git mv "$1" "$2" ) > /dev/null 2>&1 || no "no pude mover $1 a $2 en ${R#${T}/}"; }
# run_hook <hook> → lo corre desde la raíz del repo de juguete, como lo corre git; deja RC. BIN: una carpeta que va
# primera en el PATH del control (los programas que no contestan, del tramo G)
RC=0; BIN=""
run_hook() { ( cd "${R}" && clean_env CALLS="${CALLS}" TYCON_GUIDES_DIR="${TOY_GUIDES}" PATH="${BIN:+${BIN}:}${PATH}" bash "$1" ) > "${OUT}" 2>&1 < /dev/null; RC=$?; }
# el último renglón va primero: el registro de la CI corta el mensaje, y ese renglón dice hasta dónde llegó el control
said() { printf 'último renglón: %s; salida: %s' "$(tail -n 1 "${OUT}")" "$(tail -n 6 "${OUT}" | tr '\n' ' ')"; }
called() { grep -q "^$1 " "${CALLS}" 2>/dev/null; }
# ran <etiqueta> <control> · idle <etiqueta>: ningún control corrió
ran() { if called "$2"; then ok "$1"; else no "$1 — el control «${2}» NO corrió (exit ${RC}; $(said); llamadas: $(tr '\n' '|' < "${CALLS}"))"; fi; }
idle() { if [ ! -s "${CALLS}" ] && [ "${RC}" -eq 0 ]; then ok "$1"; else no "$1 — esperaba exit 0 y ningún control, dio exit ${RC} y «$(tr '\n' '|' < "${CALLS}")»"; fi; }

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════
# El escenario es el real: por defecto git lista SÓLO la ruta nueva de un archivo movido
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════
variant "${HARNESS}" pairing; move claude-md-blocks/style.md guides/style.md
PAIRED="$(cd "${R}" && lab_git diff --cached --name-only | tr '\n' ' ')"
if [ "${PAIRED}" = "guides/style.md " ]; then ok "el escenario es el real: \`git diff --cached --name-only\` de un archivo movido lista sólo la ruta nueva"
else no "el escenario no se reproduce: git listó «${PAIRED}» para un archivo movido (¿diff.renames apagado en la configuración del sistema?)"; fi
WITH_OLD="$(cd "${R}" && lab_git diff --cached --name-only --no-renames | sort | tr '\n' ' ')"
if [ "${WITH_OLD}" = "claude-md-blocks/style.md guides/style.md " ]; then ok "con --no-renames salen las dos rutas: la vieja y la nueva"
else no "con --no-renames esperaba las dos rutas y salió «${WITH_OLD}»"; fi

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════
# la parte del arnés
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════
# H1 · el presupuesto de los bloques del CLAUDE.md
variant "${HARNESS}" h1-block; move claude-md-blocks/style.md guides/style.md; run_hook "${HARNESS_HOOK}"
ran "H1 un bloque movido fuera de claude-md-blocks/ corre igual el control de los bloques" blocks
variant "${HARNESS}" h1-detail; move guides/harness-pieces.md guides/detail.md; run_hook "${HARNESS_HOOK}"
ran "H1 la guía del detalle movida de nombre corre igual el control de los bloques" blocks
# H2 · la versión pública del mapa: la privada movida no está en el índice, y el control lo dice y frena
variant "${HARNESS}" h2-map; move artifacts/mapa-arnes.html artifacts/map-old.html; run_hook "${HARNESS_HOOK}"
if [ "${RC}" -eq 1 ] && grep -q "no pude leer del índice la privada" "${OUT}"; then ok "H2 el mapa privado movido de nombre corre igual el control del mapa, que frena: no lo puede leer del índice"
else no "H2 con el mapa privado movido esperaba exit 1 con «no pude leer del índice la privada», dio exit ${RC}: $(tail -n 3 "${OUT}" | tr '\n' ' ')"; fi
# H3 · la paridad
variant "${HARNESS}" h3-parity; move scripts/hooks/sample-hook.js docs/sample-hook.js; run_hook "${HARNESS_HOOK}"
ran "H3 un hook movido fuera de scripts/hooks/ corre igual la paridad (build/check.js)" parity
if [ "${RC}" -eq 0 ] && grep -q "paridad OK" "${OUT}"; then ok "H3 …y con la paridad en verde el commit pasa"
else no "H3 con la paridad en verde esperaba exit 0 y «paridad OK», dio exit ${RC}: $(tail -n 3 "${OUT}" | tr '\n' ' ')"; fi
# los espejos
variant "${HARNESS}" h-unrelated; move docs/note.txt docs/note-moved.txt; run_hook "${HARNESS_HOOK}"
idle "espejo: mover un archivo que ningún control vigila sigue sin correr nada (el commit de otra cosa no paga el costo)"
variant "${HARNESS}" h-touched; printf '%s\n' "una línea más" >> "${R}/claude-md-blocks/style.md"
( cd "${R}" && lab_git add claude-md-blocks/style.md ) > /dev/null 2>&1; run_hook "${HARNESS_HOOK}"
ran "espejo: tocar un bloque sin moverlo sigue corriendo el control de los bloques" blocks
if called parity; then no "espejo: tocar un bloque corrió además la paridad, que no vigila esa carpeta"; else ok "espejo: …y no corre la paridad, que no vigila esa carpeta"; fi

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════
# L · una lista GRANDE en el índice
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════
# EL CASO. Un disparo `git diff … | grep -q …` con `pipefail`: `grep -q` se va con la primera ruta que coincide,
# y si a git le queda lista por escribir muere por SIGPIPE (141). Con la paridad, `if ! … | grep -q` da verdadero y
# el hook sale 0 SIN correr ningún control; con los bloques y el quoting de bash 3.2, el disparo da falso y su control
# se saltea. Se mide con 6000 archivos en el índice. Las rutas vigiladas van ANTES de la carga (`zz-bulk/` ordena
# último): así grep coincide en el primer pedazo y git todavía tiene ~400 KB por escribir, más que el caño.
# Y si git NO puede dar la lista (un índice roto), el hook lo dice y frena: «no pude mirar» no es «no hay».
BULK="${T}/harness-bulk"; cp -R "${HARNESS}" "${BULK}"
stub_js "${BULK}/scripts/ci/bash32.js" bash32
printf '%s\n' '#!/usr/bin/env bash' 'node "$(dirname "$0")/bash32.js" "$@"' > "${BULK}/scripts/ci/check-bash32-quoting.sh"
( cd "${BULK}" && lab_git add scripts/ci && lab_git commit -qm stubs ) > /dev/null 2>&1 || no "no pude sumar el doble del quoting de bash 3.2"
mkdir -p "${BULK}/zz-bulk/a-rather-long-directory-name-so-the-list-weighs-more"
i=0; while [ "${i}" -lt 6000 ]; do : > "${BULK}/zz-bulk/a-rather-long-directory-name-so-the-list-weighs-more/file-${i}.txt"; i=$((i + 1)); done
( cd "${BULK}" && lab_git add zz-bulk ) > /dev/null 2>&1 || no "no pude poner la carga en el índice"
BULK_SIZE="$(cd "${BULK}" && lab_git diff --cached --name-only --no-renames | wc -c | tr -d ' ')"
if [ "${BULK_SIZE:-0}" -gt 300000 ]; then ok "L el escenario es el real: la lista del índice pesa ${BULK_SIZE} bytes, más que el caño entre git y grep"
else no "L la lista del índice pesa ${BULK_SIZE:-?} bytes: no alcanza para que git muera por SIGPIPE, y lo de abajo no mide nada"; fi

variant "${BULK}" l-parity; text "${R}/scripts/hooks/new-hook.js" "un hook nuevo"
( cd "${R}" && lab_git add scripts/hooks/new-hook.js ) > /dev/null 2>&1; run_hook "${HARNESS_HOOK}"
ran "L con 6000 archivos en el índice, un hook nuevo corre igual la paridad (antes: exit 0 sin correr nada)" parity
variant "${BULK}" l-blocks; printf '%s\n' "una línea más" >> "${R}/claude-md-blocks/style.md"
( cd "${R}" && lab_git add claude-md-blocks/style.md ) > /dev/null 2>&1; run_hook "${HARNESS_HOOK}"
ran "L con 6000 archivos en el índice, tocar un bloque corre igual el control de los bloques" blocks
variant "${BULK}" l-bash32; printf '%s\n' '#!/usr/bin/env bash' 'echo hola' > "${R}/a.sh"
( cd "${R}" && lab_git add a.sh ) > /dev/null 2>&1; run_hook "${HARNESS_HOOK}"
ran "L con 6000 archivos en el índice, un .sh corre igual el control del quoting de bash 3.2" bash32
variant "${BULK}" l-unrelated; run_hook "${HARNESS_HOOK}"
idle "L espejo: 6000 archivos que ningún control vigila no corren nada y el commit pasa"

variant "${HARNESS}" l-broken-index; printf '%s\n' "una línea más" >> "${R}/docs/note.txt"
( cd "${R}" && lab_git add docs/note.txt ) > /dev/null 2>&1
printf 'esto no es un índice de git' > "${R}/.git/index"
if ( cd "${R}" && lab_git diff --cached --name-only ) > /dev/null 2>&1; then
  no "L NO MEDIDO — el índice roto no hizo fallar a git, así que no hay escenario"
else
  run_hook "${HARNESS_HOOK}"
  if [ "${RC}" -ne 0 ] && grep -q "no pude leer la lista" "${OUT}"; then ok "L con el índice roto, git no puede dar la lista y el hook lo dice y frena (exit ${RC})"
  else no "L con el índice roto esperaba un exit distinto de 0 y «no pude leer la lista», dio exit ${RC}: $(tail -n 3 "${OUT}" | tr '\n' ' ')"; fi
fi

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════
# G · los programas de texto no contestan
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════
# Un commit que toca lo que vigila cada control, con grep, awk y tr de mentira: «vacía» lee todo y no entrega nada;
# «caída» sale con error sin leer. En los dos casos cada control tiene que correr.
G="${T}/g-base"; cp -R "${HARNESS}" "${G}"
stub_js "${G}/build/check.js" parity-harness
stub_js "${G}/scripts/ci/bash32.js" bash32
printf '%s\n' '#!/usr/bin/env bash' 'node "$(dirname "$0")/bash32.js" "$@"' > "${G}/scripts/ci/check-bash32-quoting.sh"
stub_js "${G}/scripts/ci/check-frozen-pending.js" frozen
stub_js "${G}/scripts/ci/lint-baseline.js" lint
stub_js "${G}/scripts/ci/shell-check.js" shellcheck
stub_js "${G}/scripts/ci/tycon-ci-gate.js" gate
stub_js "${G}/scripts/lib/lint-story-frontmatter.js" stories
stub_js "${G}/scripts/controls-bench/reviewer-change-check.js" exam
text "${G}/scripts/production/guard-libs/sources.json" "las bibliotecas de la copia"
printf '%s\n' "if (process.argv.includes('--watched')) console.log('scripts/lib/other.js\nscripts/lib/shared.js');" \
  "else require('fs').appendFileSync(process.env.CALLS, 'guard-copy \n');" > "${G}/scripts/production/guard-libs-check.js"
# el generador del mapa escribe la pública donde le dicen; el censo no objeta nada
printf '%s\n' "const a = process.argv; require('fs').writeFileSync(a[a.indexOf('--output') + 1], 'generada\\n');" > "${G}/scripts/tools/harness-map/public-version.js"
: > "${G}/scripts/tools/harness-map/census.js"
text "${G}/agents/reviewer.md" "un revisor"
( cd "${G}" && lab_git add -A && lab_git commit -qm stubs ) > /dev/null 2>&1 || no "G no pude armar el repo de juguete"

broken_tools() { # <carpeta> <lo que hace cada uno>
  local _t
  mkdir -p "$1"
  for _t in grep awk tr; do printf '%s\n' '#!/usr/bin/env bash' "$2" > "$1/${_t}"; chmod +x "$1/${_t}"; done
}
broken_tools "${T}/bin-empty" 'cat > /dev/null; exit 1'
broken_tools "${T}/bin-crash" 'echo "${0##*/}: no pude leer la entrada" >&2; exit 2'

# los cambios de un commit que toca lo de todos los controles
touch_all() {
  text "${R}/specs/a story.md" "una historia"
  text "${R}/tasks/todo.md" "la lista congelada"
  text "${R}/scripts/lib/shared.js" "una biblioteca compartida"
  printf '%s\n' '#!/usr/bin/env bash' 'echo hola' > "${R}/scripts/tool.sh"
  for _f in claude-md-blocks/style.md scripts/hooks/sample-hook.js agents/reviewer.md; do printf '%s\n' "una línea más" >> "${R}/${_f}"; done
  ( cd "${R}" && lab_git add -A ) > /dev/null 2>&1 || no "G no pude poner los cambios en el índice"
}
# una ruta con un byte que no es UTF-8 (un nombre viejo en latin1), con el idioma de una terminal: la expresión regular de
# bash no la lee si compara por letras, y contestaría «no encontré». Va por el índice, que en el disco de Mac no se crea
variant "${G}" g-loose-byte
BLOB="$(cd "${R}" && lab_git rev-parse HEAD:scripts/hooks/sample-hook.js)"
( cd "${R}" && printf '100644 %s\tscripts/hooks/caf\351.js\n' "${BLOB}" | lab_git update-index --add --index-info ) > /dev/null 2>&1 || no "G no pude poner en el índice la ruta con el byte suelto"
LC_ALL=en_US.UTF-8 run_hook "${HARNESS_HOOK}"
ran "G una ruta con un byte que no es UTF-8 corre igual la paridad" parity-harness
ran "G una ruta con un byte que no es UTF-8 corre igual el lint" lint
# un revisor con tilde en el nombre: git lo escribe entre comillas salvo que se le pida tal cual
variant "${G}" g-accented-reviewer; text "${R}/agents/revisión.md" "un revisor nuevo"
( cd "${R}" && lab_git add agents ) > /dev/null 2>&1; run_hook "${HARNESS_HOOK}"
ran "G un revisor con tilde en el nombre corre igual su examen" exam

# lo que contesta el control de las comillas de bash 3.2: 3 (la máquina no tiene perl) pasa diciendo «no revisado», menos en
# la CI; 2 (no pudo leer) frena sin decir que encontró algo
quoting_answers() { # <salida del control> <nombre>
  variant "${G}" "$2"; printf '%s\n' '#!/usr/bin/env bash' "exit $1" > "${R}/scripts/ci/check-bash32-quoting.sh"
  ( cd "${R}" && lab_git add scripts/ci ) > /dev/null 2>&1
}
quoting_answers 3 g-quoting-no-perl; run_hook "${HARNESS_HOOK}"
if [ "${RC}" -eq 0 ] && grep -q "NO REVISADO" "${OUT}"; then ok "G sin perl, el commit pasa y dice que las comillas de bash 3.2 quedaron sin revisar"
else no "G sin perl esperaba exit 0 y «NO REVISADO», dio exit ${RC}; $(said)"; fi
quoting_answers 3 g-quoting-no-perl-ci; export GITHUB_ACTIONS=true; run_hook "${HARNESS_HOOK}"; unset GITHUB_ACTIONS
if [ "${RC}" -ne 0 ] && grep -q "no pude mirar el quoting" "${OUT}"; then ok "G sin perl en la CI, frena"
else no "G sin perl en la CI esperaba que frenara, dio exit ${RC}; $(said)"; fi
quoting_answers 2 g-quoting-unread; run_hook "${HARNESS_HOOK}"
if [ "${RC}" -ne 0 ] && grep -q "no pude mirar el quoting" "${OUT}"; then ok "G si el control de las comillas no pudo leer, frena y dice que no pudo mirar"
else no "G el control de las comillas no pudo leer y el commit no lo dijo (exit ${RC}; $(said))"; fi

# la lista de lo que mira la copia del freno de producción nunca es vacía: si llega vacía, su guion no contestó
variant "${G}" g-empty-watched; : > "${R}/scripts/production/guard-libs-check.js"; printf '%s\n' "otra línea" >> "${R}/docs/note.txt"
( cd "${R}" && lab_git add -A ) > /dev/null 2>&1; run_hook "${HARNESS_HOOK}"
if [ "${RC}" -ne 0 ] && grep -q "llegó vacía" "${OUT}"; then ok "G el guion de la copia del freno que sale 0 sin contestar frena y lo dice"
else no "G el guion de la copia del freno salió 0 sin contestar y el commit no frenó (exit ${RC}; $(said))"; fi

for mode in healthy empty crash; do
  case "${mode}" in healthy) BIN=""; what="con las herramientas sanas (espejo)" ;; empty) BIN="${T}/bin-empty"; what="con la lectura vacía" ;; *) BIN="${T}/bin-crash"; what="con la lectura caída" ;; esac
  variant "${G}" "g-${mode}"; touch_all; run_hook "${HARNESS_HOOK}"
  for control in stories gate bash32 frozen lint shellcheck guard-copy blocks parity-harness exam; do
    ran "G ${what}, corre igual «${control}»" "${control}"
  done
  # un enlace simbólico fuera de las carpetas de las skills: sólo lo ve la búsqueda en la lista cruda de git. Va por el
  # índice, que en Windows no pide el permiso de crear enlaces. En el mismo commit, una constancia firmada sin ningún .md:
  # el portón corre sólo por ella. Su nombre lleva una mayúscula: se busca sin distinguirlas
  variant "${G}" "g-${mode}-link"; text "${R}/.tycon/Exemptions.jsonl" "una constancia"
  ( cd "${R}" && lab_git add .tycon/Exemptions.jsonl ) > /dev/null 2>&1 || no "G no pude poner la constancia en el índice"
  ( cd "${R}" && lab_git update-index --add --cacheinfo "120000,$(printf 'README.md' | lab_git hash-object -w --stdin),docs/link" ) > /dev/null 2>&1 || no "G no pude poner el enlace en el índice"
  run_hook "${HARNESS_HOOK}"
  ran "G ${what}, un enlace simbólico corre igual el control de lo ajeno sin declarar" coverage
  ran "G ${what}, una constancia firmada corre igual el portón" gate
  variant "${G}" "g-${mode}-map"; move artifacts/mapa-arnes.html artifacts/map-old.html; run_hook "${HARNESS_HOOK}"
  if [ "${RC}" -eq 1 ] && grep -q "no pude leer del índice la privada" "${OUT}"; then ok "G ${what}, el mapa privado movido corre igual su control, que frena"
  else no "G ${what}, el mapa privado movido no frenó (exit ${RC}; $(said))"; fi
  # la privada cambiada regenera la pública, que entra sola en el commit; la pública tocada a mano frena
  variant "${G}" "g-${mode}-map-source"; printf '%s\n' "otra línea" >> "${R}/artifacts/mapa-arnes.html"
  ( cd "${R}" && lab_git add artifacts ) > /dev/null 2>&1; run_hook "${HARNESS_HOOK}"
  if [ "${RC}" -eq 0 ] && [ "$(cd "${R}" && lab_git show :onboarding/mini-class/mapa-del-arnes.html)" = generada ]; then ok "G ${what}, el mapa privado cambiado regenera el público"
  else no "G ${what}, el mapa privado cambiado no regeneró el público (exit ${RC}; $(said))"; fi
  variant "${G}" "g-${mode}-map-by-hand"; printf '%s\n' "otra línea" >> "${R}/onboarding/mini-class/mapa-del-arnes.html"
  ( cd "${R}" && lab_git add onboarding ) > /dev/null 2>&1; run_hook "${HARNESS_HOOK}"
  if [ "${RC}" -eq 1 ] && grep -q "no se edita a mano" "${OUT}"; then ok "G ${what}, el mapa público tocado a mano frena"
  else no "G ${what}, el mapa público tocado a mano no frenó (exit ${RC}; $(said))"; fi
  variant "${G}" "g-${mode}-unrelated"; move docs/note.txt docs/note-moved.txt; run_hook "${HARNESS_HOOK}"
  idle "G ${what}, espejo: un archivo que nadie vigila sigue sin correr nada"
done
BIN=""

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════
# la parte de las skills (sin cambios: la lista se pide con la carpeta, y ahí la ruta vieja sale como borrada)
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════
variant "${SKILLS}" s1-agent; move agents/reviewer.md retired/reviewer.md; run_hook "${SKILLS_HOOK}"
ran "S1 un revisor movido fuera de agents/ corre igual la paridad de los revisores" parity
ran "S1 …y el control de lo ajeno sin declarar" coverage
variant "${SKILLS}" s2-skill; move skills/sample/SKILL.md docs/SKILL.md; run_hook "${SKILLS_HOOK}"
ran "S2 una skill movida fuera de skills/ corre igual el control de lo ajeno sin declarar" coverage
variant "${SKILLS}" s-unrelated; move docs/note.txt docs/note-moved.txt; run_hook "${SKILLS_HOOK}"
idle "espejo: en las skills, mover un archivo que ningún control vigila sigue sin correr nada"

echo ""
if [ "${FAILS}" -eq 0 ] && [ "${TOTAL}" -gt 0 ]; then echo "✅ githook-renames: ${TOTAL} verificaciones verdes"; exit 0; fi
echo "❌ githook-renames: ${FAILS} de ${TOTAL} verificaciones en rojo"; exit 1
