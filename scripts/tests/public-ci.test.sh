#!/usr/bin/env bash
# public-ci.test.sh — la CI pública: el guion que corre todos los pasos y el `ci.yml` que lo llama.
#
#   T21 · PublicCi_PasoQueNoCorre_EsRojo — `scripts/ci/public-ci.sh` sobre un repo de MENTIRA (un guion mínimo
#         por paso, que anota su llamada en `.calls`): con el archivo de un paso faltando sale 1 con «no pude correr» y el
#         paso; con un paso que sale distinto de 0 sale 1 con el paso y su exit; con `--range` sin historia sale 1 con «no
#         pude correr»; con todo verde sale 0, los pasos en orden, sin llamar al detector, y `node --check` sólo sobre lo
#         versionado (un `.js` roto sin versionar no lo rompe; versionado, sí). No corta en el primer rojo. Las suites
#         que piden agent-skills corren cada una en su HOME vacía, sin las herramientas del vocabulario en el PATH, y su
#         veredicto queda en `agent-skills-suites.tsv`. Sirve en los dos layouts: repo único y dos repos.
#   T22 · PublicCi_Workflow_Seguro — `scripts/ci/check-public-workflow.js` deja pasar el `ci.yml` real (en
#         `.github/workflows/`) y da rojo, nombrando la regla, con cada copia alterada: por lo menos una alteración por
#         regla y una por cada forma prohibida (`plain-form`). Lo que no toca la seguridad —las partes, los escenarios, un
#         trabajo que avisa— se cambia y sigue verde.
#   T1-T4 · PublicCi_Workflow_SinGuionEnLaBase — sin `scripts/ci/run-base-controls.sh` en la base, el paso de `ci.yml` (su bloque `run`, corrido
#         de verdad) frena en rojo «no pude correr» sin correr nada; con el guion corre el de la base. Una rama que
#         corra los controles del pedido, de vuelta, es rojo en `base-controls`; la guía de detalle lo dice.
#   T24 · PublicCi_PartesQueJuntasSonTodo — la corrida partida para correr a la vez: con
#         TYCON_PUBLIC_CI_PART=checks corren todos los pasos menos las portables y el banco; con controls-bench, sólo el
#         banco; con suites-<i>-of-<n>, sólo las portables
#         con su parte (TYCON_PORTABLE_SHARD=<i>/<n>); un valor que no es una parte sale 2 sin correr nada. Y
#         portable-suites.test.sh, sobre un repo de mentira: las <n> partes juntas son todas las portables, ninguna en dos,
#         cada parte con alguna, las más pesadas primero; una parte mal escrita o un reparto imposible es rojo.
#   T10 (8.152) · PublicCi_ControlsBenchBase — la parte controls-bench-base corre sólo el banco de la base con el guion
#         DE LA BASE (`git show`), sobre la punta del rango; sin --base, o con una base que todavía no trae el guion, dice
#         que no aplica y no corre nada; checks y controls-bench no lo corren. Y en `ci.yml` la parte está en la matriz,
#         corre en cada pedido y tiene su guarda para una base que no la conoce (T22).
#   T25 · PublicCi_InstallerSuites_OnlyWhenTheChangeTouchesThem — con --range, las portables del grupo `installer` de
#         heavy-suites.json que el cambio no toca se pasan a portable-suites.test.sh para saltear (TYCON_PORTABLE_SKIP),
#         con el mismo criterio que la validación de Azure (suites-for-change.js --groups-alone). Si el cambio toca el
#         instalador, sin --range, en la parte installer-floor o sin poder calcularlo, no se saltea ninguna y se dice.
#         Y portable-suites.test.sh no corre las que le pasan, lo dice, y un nombre que no es una portable no saltea nada.
#
# 🔴 El entorno de git de quien llama NO decide nada. Un hook de git (o un `git rebase --exec`) le exporta a lo que
#    lanza GIT_DIR, GIT_INDEX_FILE, GIT_WORK_TREE y GIT_COMMON_DIR, y esas variables le ganan a la carpeta: sin limpiarlas,
#    los `git commit` de los repos de mentira caen SOBRE LA RAMA de quien corre la suite. Por eso esta suite corre ENTERA
#    con esas cuatro variables apuntando a un repo «de afuera» armado acá: todo git de la suite va por `lab_git` (sin
#    ellas), el guion las saca al arrancar, y al final el repo de afuera tiene que estar idéntico.
#
# Por qué un repo de mentira: el guion real sobre el repo entero tarda más de 15 minutos (lo corre la T23 de
# export-real.test.sh, en el nocturno). Acá se prueba el guion —orden, veredictos, «no pude correr»—, no los pasos.
#
# Portable (`requiere: []`): no necesita agent-skills, ni red, ni ninguna herramienta del vocabulario; corre igual
# adentro de la copia pública.
# Correr: bash scripts/tests/public-ci.test.sh

set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SCRIPT="${ROOT}/scripts/ci/public-ci.sh"
CHECK="${ROOT}/scripts/ci/check-public-workflow.js"
. "${ROOT}/scripts/tests/lib/make-link.sh"   # make_link y native_path
T="$(mktemp -d "${TMPDIR:-/tmp}/public-ci-test.XXXXXX")"
T="$(cd "${T}" && pwd -P)"
trap 'rm -rf "${T}"' EXIT

# Una HOME vacía para todo lo que corre acá (git sin configuración global, el guion sin nada instalado).
mkdir -p "${T}/home"
export HOME="${T}/home" TYCON_NO_NIGHTLY_EXAM=1 TYCON_NO_GUI_ENV=1 TYCON_CODEX=0
unset XDG_CONFIG_HOME TYCON_PORTABLE_HOME TYCON_PUBLIC_CI_OUT TYCON_PUBLIC_CI_PARALLEL TYCON_PUBLIC_CI_CAP_MS \
  TYCON_CLEAN_MACHINE TYCON_CLEAN_MACHINE_SOURCE TYCON_PUBLIC_CI_PART TYCON_PORTABLE_SHARD TYCON_PORTABLE_PARALLEL \
  TYCON_PORTABLE_SKIP
# git de la suite: sin las variables que git le pasa a lo que lanza un hook (la carpeta decide el repo, nada más)
lab_git() {
  env -u GIT_DIR -u GIT_INDEX_FILE -u GIT_WORK_TREE -u GIT_COMMON_DIR \
    git -c user.email=t@t -c user.name=t -c commit.gpgsign=false "$@"
}
# El repo «de afuera»: el de alguien que corre esta suite desde un hook. Trae un .js que no compila: si el guion mirara
# este repo en vez del de --root, `node-check` lo diría. De acá en adelante TODO corre con las cuatro variables puestas.
OUTER="${T}/outer"; mkdir -p "${OUTER}"
printf 'trabajo de quien llama\n' > "${OUTER}/work.txt"; printf 'function ( {\n' > "${OUTER}/broken-in-the-outer-repo.js"
( cd "${OUTER}" && lab_git init -q . && lab_git add -A && lab_git commit -qm "trabajo de quien llama" ) > /dev/null 2>&1
# el estado del repo de afuera: el commit, las ramas, el índice (por contenido y por archivo) y lo que hay en la carpeta
outer_state() {
  lab_git -C "${OUTER}" rev-parse HEAD 2>&1; lab_git -C "${OUTER}" for-each-ref 2>&1; lab_git -C "${OUTER}" ls-files -s 2>&1
  cksum < "${OUTER}/.git/index" 2>&1; ls -A "${OUTER}" 2>&1
}
OUTER_BEFORE="$(outer_state)"
export GIT_DIR="${OUTER}/.git" GIT_INDEX_FILE="${OUTER}/.git/index" GIT_WORK_TREE="${OUTER}" GIT_COMMON_DIR="${OUTER}/.git"

TOTAL=0; FAILS=0
ok() { TOTAL=$((TOTAL + 1)); echo "✅ $1"; }
no() { TOTAL=$((TOTAL + 1)); FAILS=$((FAILS + 1)); echo "❌ $1"; }
# is <etiqueta> <esperado> <obtenido>
is() { if [ "$2" = "$3" ]; then ok "$1"; else no "$1 — esperaba «${2}» y dio «${3}»"; fi; }
# has <etiqueta> <archivo> <texto literal> · lacks: lo contrario
has() { if grep -qF -- "$3" "$2" 2>/dev/null; then ok "$1"; else no "$1 — no aparece «${3}» en ${2#${T}/}: $(tail -n 6 "$2" 2>/dev/null | tr '\n' ' ')"; fi; }
lacks() { if grep -qF -- "$3" "$2" 2>/dev/null; then no "$1 — aparece «${3}» en ${2#${T}/}"; else ok "$1"; fi; }
# ninguna suite anotó su renglón: mira el comienzo de cada renglón, no las rutas de los otros (la carpeta temporal del
# portón se llama suite-tmps-…, y aparece adentro de los renglones de las portables)
no_suite_ran() { if grep -qE '^suite-' "$2" 2>/dev/null; then no "$1 — una suite anotó su renglón en ${2#${T}/}: $(grep -E '^suite-' "$2" | head -n 1)"; else ok "$1"; fi; }
# los pasos, en el orden en que salieron (sólo las líneas de veredicto: «✅ public-ci: <paso> …» / «❌ public-ci: <paso> …»)
steps_of() { sed -n 's/^[^ ][^ ]* public-ci: \([a-z][a-z-]*\) .*$/\1/p' "$1" | tr '\n' ' ' | sed 's/ $//'; }
# same_paths <archivo…> → en Windows, la carpeta de la prueba escrita siempre como en ${T}: git y node la dan `C:/…` o
# `C:\…` y bash `/tmp/…`, y los renglones se comparan enteros. En Mac y Linux no toca nada
WIN=0; case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) WIN=1 ;; esac
same_paths() {
  [ "${WIN}" -eq 1 ] || return 0
  # ${T} va por la entrada: como argumento o variable, el bash de Git se la da a node ya cambiada
  printf '%s' "${T}" | node -e 'const fs = require("fs"); const [own, ...files] = process.argv.slice(1); const to = fs.readFileSync(0, "utf8");
    const slashes = (t) => t.replace(/\\/g, "/"); const forms = [slashes(fs.realpathSync.native(own)), slashes(own)];
    for (const f of files.filter((x) => fs.existsSync(x))) {
      let t = slashes(fs.readFileSync(f, "utf8"));
      for (const form of forms) t = t.replace(new RegExp(form.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), () => to);
      fs.writeFileSync(f, t);
    }' "${T}" "$@"
}
# las llamadas que anotaron los guiones de mentira, sin las de las suites (que corren a la vez y no tienen orden)
calls_of() { grep -v '^suite-' "$1/.calls" 2>/dev/null; }

if [ ! -f "${SCRIPT}" ]; then no "T21 no existe scripts/ci/public-ci.sh"; fi
if [ ! -f "${CHECK}" ]; then no "T22 no existe scripts/ci/check-public-workflow.js"; fi

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════
# El repo de mentira: un guion mínimo por paso. Cada uno anota «<nombre> <argumentos>» en `.calls`, relativo a la
# carpeta desde donde lo corren (así también se mide que el guion corre cada paso desde la raíz).
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════
fake_js() { # <archivo> <nombre>
  mkdir -p "$(dirname "$1")"
  printf '%s\n' "require('fs').appendFileSync('.calls', '$2 ' + process.argv.slice(2).join(' ') + '\\n');" > "$1"
}
fake_sh() { # <archivo> <nombre>
  mkdir -p "$(dirname "$1")"
  printf '%s\n' "echo \"$2 \$*\" >> .calls" > "$1"
}
make_repo() { # <carpeta>
  local r="$1"
  mkdir -p "${r}/scripts/tests" "${r}/scripts/controls-bench"
  fake_js "${r}/build/check.js" build-check
  fake_js "${r}/build/generate.js" build-generate
  # el lint: su configuración y su guion (el paso lo llama con --ci; el exit lo pone la variante: lint-exit)
  mkdir -p "${r}/build/lint" "${r}/scripts/ci"; printf 'module.exports = () => [];\n' > "${r}/build/lint/rules.cjs"
  printf '%s\n' "require('fs').appendFileSync('.calls', 'lint ' + process.argv.slice(2).join(' ') + '\\n');" \
    "const fs = require('fs'); if (fs.existsSync('lint-exit')) { console.log('⚠️ lint: no medido — motivo de juguete'); process.exit(Number(fs.readFileSync('lint-exit', 'utf8'))); }" \
    > "${r}/scripts/ci/lint-baseline.js"
  # los guiones de shell: la línea de base y los dos guiones del paso, que anotan en .shell-calls (no en .calls: las
  # llamadas de los demás pasos quedan como estaban); el exit de cada mirada lo pone la variante: shell-exit-<subcomando>
  mkdir -p "${r}/build/shellcheck"; printf '{ "files": {} }\n' > "${r}/build/shellcheck/baseline.json"
  printf '%s\n' "const fs = require('fs'); const a = process.argv.slice(2); fs.appendFileSync('.shell-calls', 'shell-check ' + a.join(' ') + '\\n');" \
    "const f = 'shell-exit-' + a[0]; if (fs.existsSync(f)) { console.log('⚠️ shellcheck: no medido — motivo de juguete'); process.exit(Number(fs.readFileSync(f, 'utf8'))); }" \
    > "${r}/scripts/ci/shell-check.js"
  printf '%s\n' "const fs = require('fs'); fs.appendFileSync('.shell-calls', 'twins ' + process.argv.slice(2).join(' ') + '\\n');" \
    "if (fs.existsSync('shell-exit-twins')) { console.log('⚠️ gemelos: no medido — motivo de juguete'); process.exit(Number(fs.readFileSync('shell-exit-twins', 'utf8'))); }" \
    > "${r}/scripts/ci/twin-files-check.js"
  fake_js "${r}/scripts/tests/suites-coverage.test.js" suites-coverage
  # las portables: anota además con qué layout la llamaron y qué repo ve git desde un paso (el de --root, no el de quien llama)
  printf '%s\n' 'echo "portable-suites skills=${TYCON_SKILLS_DIR:-} guides=${TYCON_GUIDES_DIR:-} git=$(git rev-parse --show-toplevel 2>/dev/null) shard=${TYCON_PORTABLE_SHARD:-}" >> .calls' \
    'printf "%s\n" "${TYCON_PORTABLE_SKIP:-}" > .portable-skip' > "${r}/scripts/tests/portable-suites.test.sh"
  # el banco: tiene que dejar su reporte donde le dicen
  cat > "${r}/scripts/controls-bench/runner.js" <<'JS'
const fs = require('fs');
const a = process.argv.slice(2);
fs.appendFileSync('.calls', 'controls-bench ' + a.join(' ') + '\n');
const i = a.indexOf('--json');
if (i >= 0) fs.writeFileSync(a[i + 1], JSON.stringify({ results: {} }));
JS
  fake_js "${r}/scripts/publishing/spanish-names.js" spanish-names
  # los escapes vencen: anota la llamada; las variantes escape* le ponen su salida y su exit
  printf '%s\n' "require('fs').appendFileSync('.calls', 'escape-expiry ' + process.argv.slice(2).join(' ') + '\\n');" \
    "const fs = require('fs'); if (fs.existsSync('escape-expiry-out')) { process.stdout.write(fs.readFileSync('escape-expiry-out', 'utf8')); process.exit(Number(fs.readFileSync('escape-expiry-exit', 'utf8'))); }" \
    > "${r}/scripts/ci/check-escape-expiry.js"
  # el caso de Windows de cada freno: anota la llamada; las variantes brake* le ponen su salida y su exit
  printf '%s\n' "require('fs').appendFileSync('.calls', 'brake-windows-case ' + process.argv.slice(2).join(' ') + '\\n');" \
    "const fs = require('fs'); if (fs.existsSync('brake-case-out')) { process.stdout.write(fs.readFileSync('brake-case-out', 'utf8')); process.exit(Number(fs.readFileSync('brake-case-exit', 'utf8'))); }" \
    > "${r}/scripts/ci/check-brake-windows-case.js"
  fake_js "${r}/scripts/publishing/detector.js" detector
  # la máquina limpia: imprime además las dos variables de su modo público
  printf '%s\n' 'echo "clean-machine $*" >> .calls' \
    'echo "TYCON_CLEAN_MACHINE=${TYCON_CLEAN_MACHINE:-} TYCON_CLEAN_MACHINE_SOURCE=${TYCON_CLEAN_MACHINE_SOURCE:-}"' > "${r}/scripts/tests/clean-machine.test.sh"
  # las suites: tres que piden exactamente agent-skills (dos diarias —una en cada raíz— y una semanal), una portable,
  # una que pide algo más, y la que corre este guion (export-real), que adentro de él sería infinita
  cat > "${r}/scripts/tests/alpha.test.js" <<'JS'
const fs = require('fs');
const path = require('path');
const h = process.env.HOME || '';
const link = fs.existsSync(path.join(h, '.claude', 'agent-skills', 'skills', 'tycon-pipeline')) ? 'yes' : 'no';
const engram = (process.env.PATH || '').split(path.delimiter).some((d) => fs.existsSync(path.join(d, 'engram'))) ? 'yes' : 'no';
fs.appendFileSync('.calls', `suite-alpha home=${h} link=${link} engram=${engram} guides=${process.env.TYCON_GUIDES_DIR} skills=${process.env.TYCON_SKILLS_DIR} tmp=${process.env.TMPDIR}\n`);
console.log('alpha: salida de la suite');
JS
  mkdir -p "${r}/skills/tycon-pipeline/scripts/tests"
  printf '%s\n' 'echo "suite-beta home=${HOME}" >> .calls' > "${r}/skills/tycon-pipeline/scripts/tests/beta.test.sh"
  fake_sh "${r}/scripts/tests/weekly.test.sh" suite-weekly
  fake_js "${r}/scripts/tests/portable.test.js" suite-portable
  fake_js "${r}/scripts/tests/more.test.js" suite-more
  fake_sh "${r}/scripts/tests/export-real.test.sh" suite-export-real
  cat > "${r}/scripts/tests/suites.json" <<'JSON'
{
  "diarias": [
    { "raiz": "arnes", "ruta": "tests/alpha.test.js", "requiere": ["agent-skills"] },
    { "raiz": "agent-skills", "ruta": "tycon-pipeline/scripts/tests/beta.test.sh", "requiere": ["agent-skills"] },
    { "raiz": "arnes", "ruta": "tests/portable.test.js", "requiere": [] },
    { "raiz": "arnes", "ruta": "tests/more.test.js", "requiere": ["agent-skills", "engram"] },
    { "raiz": "arnes", "ruta": "tests/export-real.test.sh", "requiere": ["agent-skills"] }
  ],
  "semanales": [
    { "raiz": "arnes", "ruta": "tests/weekly.test.sh", "requiere": ["agent-skills"] }
  ]
}
JSON
  printf '.calls\n.shell-calls\n.portable-skip\n.advisors/\n' > "${r}/.gitignore"
  mkdir -p "${r}/.githooks"
  printf '%s\n' 'echo "repo-lint head=$(git log -1 --format=%s HEAD) staged=$(git diff --cached --name-only | tr "\n" " ")" >> "$(cd "$(git rev-parse --git-common-dir)/.." && pwd)/.calls"' \
    '[ ! -f lint-rojo ] || { echo "el pre-commit frena"; exit 1; }' > "${r}/.githooks/pre-commit-checks"
  printf '{ "version": "2026.01.01.1" }\n' > "${r}/version.json"
  # el paso `version` lee la regla del repo (scripts/ci/version-tag.js check-pr): va la de verdad, no una de mentira
  mkdir -p "${r}/scripts/ci" "${r}/scripts/lib" "${r}/scripts/setup/harness"
  cp "${ROOT}/scripts/ci/version-tag.js" "${r}/scripts/ci/version-tag.js"
  cp "${ROOT}/scripts/lib/clean-git-env.js" "${r}/scripts/lib/clean-git-env.js"
  cp "${ROOT}/scripts/setup/harness/version-order.js" "${r}/scripts/setup/harness/version-order.js"
  # las HOME vacías de las suites ponen las skills donde lo dice tycon-home.js del repo: va el de verdad
  cp "${ROOT}/scripts/setup/harness/tycon-home.js" "${r}/scripts/setup/harness/tycon-home.js"
  ( cd "${r}" && lab_git init -q . && lab_git add -A && lab_git commit -qm base \
      && echo "// segundo commit" >> build/check.js && printf '{ "version": "2026.01.01.2" }\n' > version.json \
      && lab_git commit -qam historia ) > /dev/null 2>&1 \
    || { no "no pude armar el repo de mentira en ${r}"; return 1; }
  # un .js roto SIN versionar: no es del repo, `node --check` no lo mira
  mkdir -p "${r}/scratch"; printf 'function ( {\n' > "${r}/scratch/broken.js"
}
# variant <nombre> → copia el repo base a ${T}/<nombre> y deja R apuntando ahí
variant() { R="${T}/$1"; cp -R "${T}/base" "${R}"; rm -f "${R}/.calls"; }
commit_all() { ( cd "${R}" && lab_git add -A -- . ':!scratch' ':!tools-rel' && lab_git commit -qm "$1" ) > /dev/null 2>&1 || no "no pude commitear en ${R#${T}/} ($1)"; }
# run_ci <args…> → corre el guion real sobre ${R}, desde OTRA carpeta, con una herramienta del vocabulario en el PATH;
# deja la salida en ${R}.out, la carpeta de TYCON_PUBLIC_CI_OUT en ${R}.ci y el exit en RC
mkdir -p "${T}/fakebin" "${T}/elsewhere" "${T}/no-skills"
printf '#!/bin/sh\nexit 0\n' > "${T}/fakebin/engram"; chmod +x "${T}/fakebin/engram"
RC=0
run_ci() { # PATH_PREFIX (opcional): entradas que van ADELANTE en el PATH, con su «:» final
  ( cd "${T}/elsewhere" && PATH="${PATH_PREFIX:-}${T}/fakebin:${PATH}" TYCON_PUBLIC_CI_OUT="${R}.ci" TYCON_SKILLS_DIR="${SKILLS_ENV:-${T}/no-skills}" \
      TYCON_PUBLIC_CI_EVENT="${CI_EVENT:-}" bash "${SCRIPT}" --root "${R}" "$@" ) > "${R}.out" 2>&1
  RC=$?; same_paths "${R}/.calls" "${R}/.shell-calls"
}
# los pasos sin rango, en orden (el nombre de la variable viene de cuando eran siete)
SEVEN="node-check build-check build-generate lint shell suites-coverage portable-suites agent-skills-suites controls-bench"

make_repo "${T}/base"
is "T21 armar los repos de mentira no toca el repo de quien llama (GIT_DIR y compañía puestos)" "${OUTER_BEFORE}" "$(outer_state)"

# ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
# T21 (d) · todo verde, sin opciones: 0, los ocho pasos en orden, sin el detector, sólo lo versionado
# ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
variant green; SKILLS_ENV=""; run_ci
is "T21 (d) todo verde sale 0" 0 "${RC}"
is "T21 (d) los ocho pasos, en orden" "${SEVEN}" "$(steps_of "${R}.out")"
is "T21 (d) una línea «✅ public-ci: <paso> (Ns)» por paso" 9 "$(grep -cE '^✅ public-ci: [a-z-]+ \([0-9]+s\)$' "${R}.out")"
is "T21 (d) la última línea es el resumen" "✅ public-ci: 9 pasos verdes" "$(tail -n 1 "${R}.out")"
printf '%s\n' "build-check " "build-generate --check" "lint check --ci --root ${R}" "suites-coverage " "portable-suites skills=${R}/skills guides=${R} git=${R} shard=" \
  "controls-bench --tool both --baseline check --json ${R}.ci/bench.json" > "${R}.expected"
if calls_of "${R}" | cmp -s - "${R}.expected"; then ok "T21 (d) cada paso se llamó una vez, en orden, con sus argumentos, desde la raíz y con git mirando el repo de --root"
else no "T21 (d) las llamadas no son las esperadas: $(calls_of "${R}" | tr '\n' '|')"; fi
lacks "T21 (d) no corre el detector" "${R}/.calls" "detector"
lacks "T21 (d) sin --range no corre el freno de nombres" "${R}/.calls" "spanish-names"
lacks "T21 (d) sin --clean-machine no corre la máquina limpia" "${R}/.calls" "clean-machine"
has "T21 (d) node --check mira sólo lo versionado (el .js roto sin versionar no cuenta)" "${R}.ci/1-node-check.log" "node-check: 18 .js versionados · 0 no compilan"
# las suites que piden agent-skills: las tres, entre las portables y el banco, cada una en su HOME vacía
is "T21 (d) corren las tres suites que piden exactamente agent-skills (diarias y semanales), y ninguna otra" \
  "suite-alpha suite-beta suite-weekly" "$(grep '^suite-' "${R}/.calls" | cut -d' ' -f1 | sort | tr '\n' ' ' | sed 's/ $//')"
FIRST_SUITE="$(grep -n '^suite-' "${R}/.calls" | head -n 1 | cut -d: -f1)"; LAST_SUITE="$(grep -n '^suite-' "${R}/.calls" | tail -n 1 | cut -d: -f1)"
AT_PORTABLE="$(grep -n '^portable-suites' "${R}/.calls" | cut -d: -f1)"; AT_BENCH="$(grep -n '^controls-bench' "${R}/.calls" | cut -d: -f1)"
if [ -n "${FIRST_SUITE}" ] && [ "${AT_PORTABLE:-0}" -lt "${FIRST_SUITE}" ] && [ "${LAST_SUITE}" -lt "${AT_BENCH:-0}" ]; then ok "T21 (d) las suites corren después de las portables y antes del banco"
else no "T21 (d) las suites no corrieron entre las portables y el banco: $(tr '\n' '|' < "${R}/.calls")"; fi
ALPHA="$(grep '^suite-alpha' "${R}/.calls")"
HOME_ALPHA="$(printf '%s' "${ALPHA}" | sed -n 's/^.* home=\([^ ]*\) .*$/\1/p')"; HOME_BETA="$(sed -n 's/^suite-beta home=\(.*\)$/\1/p' "${R}/.calls")"
case "${ALPHA}" in *" link=yes engram=no guides=${R} skills=${R}/skills tmp="*) ok "T21 (d) la suite ve las skills instaladas, el layout y ninguna herramienta del vocabulario" ;;
  *) no "T21 (d) el entorno de la suite no es el esperado: ${ALPHA}" ;; esac
if [ -n "${HOME_ALPHA}" ] && [ -n "${HOME_BETA}" ] && [ "${HOME_ALPHA}" != "${HOME_BETA}" ] && [ "${HOME_ALPHA}" != "${HOME}" ] && [ "${HOME_BETA}" != "${HOME}" ]; then
  ok "T21 (d) cada suite corre en SU PROPIA HOME, que no es la de quien llama"
else no "T21 (d) las HOME de las suites: alpha «${HOME_ALPHA}» · beta «${HOME_BETA}» · la de quien llama «${HOME}»"; fi
if [ -n "${HOME_ALPHA}" ] && [ ! -e "${HOME_ALPHA}" ] && [ -z "$(ls -A "${R}/.advisors" 2>/dev/null)" ]; then ok "T21 (d) las HOME vacías se borran al terminar"
else no "T21 (d) quedaron HOME vacías sin borrar (${HOME_ALPHA} · $(ls -A "${R}/.advisors" 2>/dev/null | tr '\n' ' '))"; fi
# lo que queda en TYCON_PUBLIC_CI_OUT
printf '✅\t%s\n' "agent-skills/tycon-pipeline/scripts/tests/beta.test.sh" "arnes/tests/alpha.test.js" "arnes/tests/weekly.test.sh" > "${R}.tsv"
if cmp -s "${R}.ci/agent-skills-suites.tsv" "${R}.tsv"; then ok "T21 (d) agent-skills-suites.tsv trae el veredicto de cada suite, ordenado por raiz/ruta"
else no "T21 (d) agent-skills-suites.tsv no es el esperado: $(tr '\n\t' '| ' < "${R}.ci/agent-skills-suites.tsv" 2>/dev/null)"; fi
MISSING=""
for f in 1-node-check.log 2-build-check.log 3-build-generate.log 4-lint.log 5-shell.log 6-suites-coverage.log 7-portable-suites.log 8-agent-skills-suites.log \
  9-controls-bench.log bench.json agent-skills-suites/arnes__tests__alpha.test.js.log agent-skills-suites/arnes__tests__weekly.test.sh.log \
  agent-skills-suites/agent-skills__tycon-pipeline__scripts__tests__beta.test.sh.log; do
  [ -f "${R}.ci/${f}" ] || MISSING="${MISSING} ${f}"
done
is "T21 (d) la salida de cada paso, la de cada suite y el reporte del banco quedan en TYCON_PUBLIC_CI_OUT" "" "${MISSING}"
has "T21 (d) el archivo de cada suite trae SU salida" "${R}.ci/agent-skills-suites/arnes__tests__alpha.test.js.log" "alpha: salida de la suite"

# con --range y --clean-machine: los dieciocho pasos; sin TYCON_PUBLIC_CI_OUT, la carpeta temporal se nombra y existe
variant green9
( cd "${T}/elsewhere" && TYCON_SKILLS_DIR="${T}/no-skills" bash "${SCRIPT}" --root "${R}" --range 'HEAD~1...HEAD' --clean-machine ) > "${R}.out" 2>&1; RC=$?
is "T21 (d) todo verde con --range y --clean-machine sale 0" 0 "${RC}"
is "T21 (d) los dieciocho pasos, en orden" "${SEVEN} fix-reproduces modeled-files escape-expiry brake-windows-case quality-notice spanish-names repo-lint version clean-machine" "$(steps_of "${R}.out")"
is "T21 (d) el resumen cuenta los dieciocho" "✅ public-ci: 18 pasos verdes" "$(tail -n 1 "${R}.out")"
has "T21 (d) quality-notice sin su guion lo dice como aviso del pedido y sigue verde" "${R}.out" "::warning::⚠️ quality-notice: no medido: falta scripts/metrics/quality-on-touch.js"
has "T21 (d) modeled-files sin su guion lo dice como aviso del pedido y sigue verde" "${R}.out" "::warning::⚠️ modeled-files: no pude medir: falta scripts/ci/modeled-files.js"
is "T21 (d) el freno de nombres recibe el rango, el pre-commit ve lo que trae el rango sobre la base, y la máquina limpia va al final" \
  "spanish-names --range HEAD~1...HEAD|repo-lint head=base staged=build/check.js version.json |clean-machine |" \
  "$(calls_of "${R}" | tail -n 3 | tr '\n' '|')"
is "T21 (d) la copia de trabajo del pre-commit no queda" "" "$(git -C "${R}" worktree list | sed -n 2p)"
lacks "T21 (d) tampoco con todas las opciones corre el detector" "${R}/.calls" "detector"
OUT_DIR="$(sed -n 's/^public-ci: la salida de cada paso quedó en \(.*\)$/\1/p' "${R}.out")"
if [ -n "${OUT_DIR}" ] && [ -f "${OUT_DIR}/18-clean-machine.log" ]; then
  ok "T21 (d) sin TYCON_PUBLIC_CI_OUT la salida va a una carpeta temporal que el resumen nombra"
  # la máquina limpia corre en su modo PÚBLICO: pedida de forma explícita y sobre el repo de --root
  has "T21 (d) la máquina limpia recibe TYCON_CLEAN_MACHINE=1 y TYCON_CLEAN_MACHINE_SOURCE=<raíz>" "${OUT_DIR}/18-clean-machine.log" \
    "TYCON_CLEAN_MACHINE=1 TYCON_CLEAN_MACHINE_SOURCE=${R}"
  rm -rf "${OUT_DIR}"
else no "T21 (d) el resumen no nombra una carpeta con la salida de cada paso («${OUT_DIR}»): $(tail -n 3 "${R}.out" | tr '\n' ' ')"; fi

# el pedido: un pre-commit que frena es rojo de repo-lint; una versión que no sube es rojo de version
variant lintred; ( cd "${R}" && touch lint-rojo && lab_git add lint-rojo && lab_git commit -qm "con lint rojo" ) > /dev/null 2>&1
run_ci --range 'HEAD~1...HEAD'
is "T21 (e) un pre-commit que frena sobre el rango sale 1" 1 "${RC}"
has "T21 (e) …con repo-lint en rojo" "${R}.out" "❌ public-ci: repo-lint — rojo (exit 1)"
has "T21 (e) …y su motivo" "${R}.out" "el pre-commit frena"
# la cola de un paso rojo puede traer texto del pedido: ningún comando de la CI («::», «##») sale entero
variant lintinject
printf '%s\n' 'echo "::error::forjado"; echo "##vso[task.complete result=Succeeded]"; printf "x\r:::warning:::y ###vso[z]\n"; exit 1' > "${R}/.githooks/pre-commit-checks"
( cd "${R}" && lab_git add -A -- . ':!scratch' && lab_git commit -qm "pre-commit que imprime comandos" ) > /dev/null 2>&1
run_ci --range 'HEAD~1...HEAD'
has "T21 (e) la cola del paso rojo se muestra" "${R}.out" ": :error: :forjado"
lacks "T21 (e) …sin un «::» entero (GitHub)" "${R}.out" "::error::"
lacks "T21 (e) …ni un «##» entero (Azure)" "${R}.out" "##vso"
# el único «::» permitido es el prefijo que pone el propio guion a los avisos, al principio del renglón; el
# texto que le sigue también va neutralizado
if sed -e 's/^::warning::⚠️ fix-reproduces: /⚠️ fix-reproduces: /' -e 's/^::warning::⚠️ modeled-files: /⚠️ modeled-files: /' -e 's/^::warning::⚠️ quality-notice: /⚠️ quality-notice: /' "${R}.out" | grep -E '::|##' >/dev/null; then no "T21 (e) un «:::», «###» o un retorno de carro dejó un par entero"; else ok "T21 (e) …tampoco de a tres ni detrás de un retorno de carro"; fi
# el nombre del registro de una suite sale de suites.json del pedido: no arma una línea ni un comando de la CI
variant weirdsuite; SKILLS_ENV=""
node -e 'const f=process.argv[1];const j=JSON.parse(require("fs").readFileSync(f,"utf8"));j.diarias.push({raiz:"arnes",ruta:"tests/x\n::warning::y.test.sh",requiere:["agent-skills"]});require("fs").writeFileSync(f,JSON.stringify(j,null,2))' "${R}/scripts/tests/suites.json"
( cd "${R}" && lab_git add -A -- . ':!scratch' && lab_git commit -qm "una suite con un nombre raro" ) > /dev/null 2>&1
run_ci
if ls "${R}.ci/agent-skills-suites" 2>/dev/null | grep -E '::|[[:cntrl:]]' >/dev/null; then no "T21 (e) el nombre de un registro de suite trae un comando de la CI o un salto de línea"
elif [ -n "$(ls "${R}.ci/agent-skills-suites" 2>/dev/null)" ]; then ok "T21 (e) los nombres de los registros de las suites salen sólo con caracteres seguros"
else no "T21 (e) no quedó ningún registro de suite que mirar"; fi
variant samever; ( cd "${R}" && echo "// sin subir la versión" >> build/check.js && lab_git commit -qam "sin versión" ) > /dev/null 2>&1
run_ci --range 'HEAD~1...HEAD'
is "T21 (e) una versión que no sube sale 1" 1 "${RC}"
has "T21 (e) …con version en rojo" "${R}.out" "❌ public-ci: version — rojo (exit 1)"
has "T21 (e) …diciendo qué hacer" "${R}.out" "cada pedido sube la versión"
# el paquete de npm sin su regla: un repo que trae scripts/setup/npm/package.json pero no
# scripts/ci/npm-package-version.js no es «sin nada que exigir»: es «no pude correr», rojo
variant npmnorule
( cd "${R}" && mkdir -p scripts/setup/npm && printf '{ "name": "@acme/paquete", "version": "1.0.0" }\n' > scripts/setup/npm/package.json \
    && printf '{ "version": "2026.01.01.3" }\n' > version.json && lab_git add -A -- . ':!scratch' && lab_git commit -qm "paquete sin regla" ) > /dev/null 2>&1
run_ci --range 'HEAD~1...HEAD'
is "T21 (e) el paquete de npm sin npm-package-version.js sale 1" 1 "${RC}"
has "T21 (e) …con version «no pude correr» nombrando la regla que falta" "${R}.out" "❌ public-ci: version — no pude correr: "
has "T21 (e) …y el archivo" "${R}.out" "scripts/ci/npm-package-version.js"

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════
# T14 · PublicCi_NoBase_SameAsToday — sin --base el guion corre los controles de su propio árbol
# y lo dice; con --base, un pedido que no toca ningún control da el mismo veredicto y los mismos pasos
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════
variant nobase; run_ci --range 'HEAD~1...HEAD'
is "T14 sin --base: el veredicto de siempre" 0 "${RC}"
NOBASE_STEPS="$(steps_of "${R}.out")"
has "T14 sin --base el repo-lint lo dice" "$(ls "${R}.ci"/*-repo-lint.log | head -n 1)" "sin --base: los controles salen de este mismo árbol"
variant withbase
mkdir -p "${R}/scripts/ci"; cp "${ROOT}/scripts/ci/run-base-controls.sh" "${R}/scripts/ci/run-base-controls.sh"
cat > "${R}/scripts/ci/controls-from-base.json" <<'JSON'
{ "hook": ".githooks/pre-commit-checks",
  "passes": [ { "name": "pre-commit", "mode": "index", "cmd": ["bash", ".githooks/pre-commit-checks"] } ],
  "controls": [ { "name": "base-controls", "script": "scripts/ci/run-base-controls.sh", "rules": [] } ],
  "content": [], "workflows": [], "approvals": ".tycon/control-changes.jsonl" }
JSON
commit_all "la base con su inventario"; lab_git -C "${R}" tag base-ref
( cd "${R}" && printf 'un documento\n' > leeme.txt && printf '{ "version": "2026.01.01.3" }\n' > version.json ) ; commit_all "el pedido"
run_ci --range 'base-ref...HEAD' --base base-ref
is "T14 con --base, un pedido que no toca controles: el mismo veredicto" 0 "${RC}"
# con --base se suma el banco con los casos de la base (8.152), después del banco: acá la base no trae su guion y no aplica
is "T14 con --base, los mismos pasos y el banco de la base" "${NOBASE_STEPS/controls-bench /controls-bench controls-bench-base }" "$(steps_of "${R}.out")"
LINT_LOG="$(ls "${R}.ci"/*-repo-lint.log | head -n 1)"
has "T14 con --base el repo-lint dice de dónde salen los controles" "${LINT_LOG}" "los controles y su regla salen de la base base-ref"
has "T14 con --base corrió la revisión desde la base, en verde" "${LINT_LOG}" "✅ base-controls: verde"
has "T14 el pre-commit corrió sobre lo que trae el pedido" "${R}/.calls" "staged=leeme.txt version.json"
run_ci --base base-ref
is "T14 --base sin --range es un error de uso (exit 2)" 2 "${RC}"
run_ci --range 'base-ref...HEAD' --base=
is "T14 --base= vacío es un error de uso (exit 2)" 2 "${RC}"
run_ci --range 'base-ref...HEAD' --base=base-ref
is "T14 --base=<rev> es lo mismo que --base <rev>" 0 "${RC}"
# lo que se suma a una regla se ve en la salida aunque el paso salga verde
( cd "${R}" && node -e 'const f="scripts/ci/controls-from-base.json";const j=JSON.parse(require("fs").readFileSync(f,"utf8"));j.content.push("una-suma.json");require("fs").writeFileSync(f,JSON.stringify(j,null,2))' ); commit_all "suma una entrada al inventario"
run_ci --range 'base-ref...HEAD' --base base-ref
is "T14 sumar una entrada al inventario no frena" 0 "${RC}"
has "T14 …pero se ve en la salida, en verde" "${R}.out" '+ content: "una-suma.json"'
# una base que resuelve pero no trae el guion de la revisión: no pude correr, nunca los controles del pedido solos
lab_git -C "${R}" tag sin-guion base-ref~1
run_ci --range 'sin-guion...HEAD' --base sin-guion
is "T14 una base sin run-base-controls.sh: rojo" 1 "${RC}"
has "T14 …«no pude correr», nombrando lo que falta" "${R}.out" "no trae scripts/ci/run-base-controls.sh"
variant badbase; run_ci --range 'HEAD~1...HEAD' --base no-existe
is "T14 una base que no resuelve: rojo, nunca los controles del pedido" 1 "${RC}"
has "T14 …«no pude correr»" "${R}.out" "❌ public-ci: repo-lint — no pude correr: "
if grep -qF 'secrets.' "${ROOT}/.github/workflows/ci.yml" 2>/dev/null; then no "T14 el workflow lee un secreto"; else ok "T14 el workflow sigue sin leer ningún secreto"; fi

# el control del «sólo lo versionado»: el mismo .js roto, versionado, sí es rojo
variant tracked; ( cd "${R}" && lab_git add scratch/broken.js && lab_git commit -qm roto ) > /dev/null 2>&1; run_ci
is "T21 (d) un .js versionado que no compila sale 1" 1 "${RC}"
has "T21 (d) …con node-check en rojo" "${R}.out" "❌ public-ci: node-check — rojo (exit 1)"
has "T21 (d) …nombrando el archivo" "${R}.out" "scratch/broken.js"
is "T21 (d) …y el resumen nombra el paso" "❌ public-ci: 1 de 9 pasos en rojo: node-check" "$(tail -n 1 "${R}.out")"

# ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
# T21 (a) · falta el archivo de un paso: rojo «no pude correr», nunca un salto (y los demás corren igual)
# ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
variant missing; rm -f "${R}/build/generate.js" "${R}/scripts/tests/clean-machine.test.sh"; commit_all "sin dos archivos"; run_ci --clean-machine
is "T21 (a) con el archivo de un paso faltando sale 1" 1 "${RC}"
has "T21 (a) el paso es rojo con «no pude correr» y el archivo" "${R}.out" "❌ public-ci: build-generate — no pude correr: falta build/generate.js"
has "T21 (a) --clean-machine sin su prueba (antes de la tanda C) es rojo «no pude correr»" "${R}.out" "❌ public-ci: clean-machine — no pude correr: falta scripts/tests/clean-machine.test.sh"
is "T21 (a) el paso que no corrió figura en su lugar: no se saltea" "${SEVEN} clean-machine" "$(steps_of "${R}.out")"
is "T21 (a) los demás pasos corren igual" "build-check|lint|suites-coverage|portable-suites|controls-bench|" "$(calls_of "${R}" | cut -d' ' -f1 | tr '\n' '|')"
is "T21 (a) el resumen nombra los pasos en rojo" "❌ public-ci: 2 de 10 pasos en rojo: build-generate, clean-machine" "$(tail -n 1 "${R}.out")"

# ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
# T21 (b) · un paso sale distinto de 0, y una suite de las que piden agent-skills da rojo: no corta en el primero
# ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
variant red
echo "process.exit(3);" >> "${R}/scripts/tests/suites-coverage.test.js"
echo "console.log('alpha: ASERCIÓN ROTA'); process.exit(1);" >> "${R}/scripts/tests/alpha.test.js"
commit_all "dos rojos"; run_ci
is "T21 (b) con un paso que sale distinto de 0 sale 1" 1 "${RC}"
has "T21 (b) el paso es rojo con su exit" "${R}.out" "❌ public-ci: suites-coverage — rojo (exit 3)"
has "T21 (b) el paso de las suites es rojo" "${R}.out" "❌ public-ci: agent-skills-suites — rojo (exit 1)"
has "T21 (b) …y nombra la suite roja" "${R}.out" "❌ arnes/tests/alpha.test.js"
is "T21 (b) no corta en el primer rojo: salen los ocho pasos" "${SEVEN}" "$(steps_of "${R}.out")"
is "T21 (b) …y los pasos de después se corrieron" "build-check|build-generate|lint|suites-coverage|portable-suites|controls-bench|" "$(calls_of "${R}" | cut -d' ' -f1 | tr '\n' '|')"
is "T21 (b) el resumen nombra los dos" "❌ public-ci: 2 de 9 pasos en rojo: suites-coverage, agent-skills-suites" "$(tail -n 1 "${R}.out")"
{ printf '✅\t%s\n' "agent-skills/tycon-pipeline/scripts/tests/beta.test.sh"; printf '❌\t%s\n' "arnes/tests/alpha.test.js"; printf '✅\t%s\n' "arnes/tests/weekly.test.sh"; } > "${R}.tsv"
if cmp -s "${R}.ci/agent-skills-suites.tsv" "${R}.tsv"; then ok "T21 (b) agent-skills-suites.tsv trae la verde y la roja"
else no "T21 (b) agent-skills-suites.tsv no es el esperado: $(tr '\n\t' '| ' < "${R}.ci/agent-skills-suites.tsv" 2>/dev/null)"; fi
has "T21 (b) el archivo de la suite roja trae su salida" "${R}.ci/agent-skills-suites/arnes__tests__alpha.test.js.log" "alpha: ASERCIÓN ROTA"

# ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
# T21 (c) · --range con una historia que no alcanza: rojo «no pude correr», y el freno de nombres no se llama
# ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
variant norange; run_ci --range 'origin/main...HEAD'
is "T21 (c) --range sin historia sale 1" 1 "${RC}"
has "T21 (c) el paso es rojo con «no pude correr»" "${R}.out" "❌ public-ci: spanish-names — no pude correr: "
has "T21 (c) …y dice qué punta no resuelve" "${R}.out" "origin/main"
lacks "T21 (c) el freno de nombres no se llama con un rango que no resuelve" "${R}/.calls" "spanish-names"
has "T21 (c) el pre-commit del rango tampoco corre: «no pude correr»" "${R}.out" "❌ public-ci: repo-lint — no pude correr: "
has "T21 (c) ni la versión: «no pude correr»" "${R}.out" "❌ public-ci: version — no pude correr: "
lacks "T21 (c) el pre-commit no se llama con un rango que no resuelve" "${R}/.calls" "repo-lint"
is "T21 (c) el resumen nombra los cuatro pasos del rango (shell, por los gemelos)" "❌ public-ci: 4 de 17 pasos en rojo: shell, spanish-names, repo-lint, version" "$(tail -n 1 "${R}.out")"
variant badrange; run_ci --range 'HEAD'
has "T21 (c) un rango que no es <base>...<punta> también es «no pude correr»" "${R}.out" "❌ public-ci: spanish-names — no pude correr: "

# ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
# T21 · los dos layouts, las suites que no se pueden correr y los argumentos
# ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
# dos repos (el interno): sin skills/ en la raíz, las skills salen de TYCON_SKILLS_DIR por scripts/lib/skills-dir.js
variant tworepos
mkdir -p "${T}/sk/skills" "${R}/scripts/lib"; mv "${R}/skills/tycon-pipeline" "${T}/sk/skills/tycon-pipeline"; rmdir "${R}/skills"
cp "${ROOT}/scripts/lib/skills-dir.js" "${R}/scripts/lib/skills-dir.js"; commit_all "dos repos"
SKILLS_ENV="${T}/sk"; run_ci; SKILLS_ENV=""
is "T21 con dos repos (TYCON_SKILLS_DIR) todo verde sale 0" 0 "${RC}"
has "T21 con dos repos las portables reciben las skills del otro repo" "${R}/.calls" "portable-suites skills=${T}/sk/skills guides=${R}"
has "T21 con dos repos corre la suite que vive en el otro repo" "${R}/.calls" "suite-beta home="
has "T21 con dos repos la suite ve las skills del otro repo" "${R}/.calls" " link=yes engram=no guides=${R} skills=${T}/sk/skills tmp="
# sin skills a la vista: no pude correr
rm -f "${R}/.calls"; run_ci
is "T21 sin skills a la vista sale 1" 1 "${RC}"
has "T21 sin skills a la vista las suites son «no pude correr»" "${R}.out" "❌ public-ci: agent-skills-suites — no pude correr: "
has "T21 sin skills a la vista el motivo es que no están (la biblioteca contestó, y ahí no hay skills)" "${R}.out" "no pude correr: no encuentro las skills"
lacks "T21 sin skills a la vista no se dice «no pude resolver»: eso es otra cosa" "${R}.out" "no pude resolver la carpeta de skills"
no_suite_ran "T21 sin skills a la vista no corre ninguna suite" "${R}/.calls"
if [ -f "${R}.ci/agent-skills-suites.tsv" ]; then no "T21 sin skills a la vista quedó un agent-skills-suites.tsv (de la corrida anterior): un veredicto viejo no es un veredicto"
else ok "T21 una ejecución no deja en pie el .tsv de la anterior"; fi
# la biblioteca que ubica las skills NO PUDO contestar (su vecina está y rompe al cargarse): no es «no hay skills». El
# guion lo dice con la causa, y el paso de las suites es «no pude correr» por ESO.
# 🔴 Con `2>/dev/null || true` la carpeta quedaría vacía y el paso diría «no encuentro las skills: ni … ni el
#    lugar de instalación», mandando a buscar una instalación que no es el problema.
variant brokenlib
mkdir -p "${R}/scripts/lib"; rm -rf "${R}/skills"
cp "${ROOT}/scripts/lib/skills-dir.js" "${R}/scripts/lib/skills-dir.js"
printf '%s\n' 'throw new Error("biblioteca rota a propósito")' > "${R}/scripts/lib/canonical-path.js"; commit_all "la vecina de skills-dir.js no carga"
( cd "${T}/elsewhere" && env -u TYCON_SKILLS_DIR PATH="${T}/fakebin:${PATH}" TYCON_PUBLIC_CI_OUT="${R}.ci" bash "${SCRIPT}" --root "${R}" ) > "${R}.out" 2>&1; RC=$?
is "T21 con la biblioteca de las skills rota sale 1" 1 "${RC}"
has "T21 con la biblioteca rota el guion dice que no pudo resolver, con la causa" "${R}.out" "public-ci: no pude resolver la carpeta de skills: biblioteca rota a propósito"
has "T21 con la biblioteca rota las suites son «no pude correr» por esa causa" "${R}.out" "❌ public-ci: agent-skills-suites — no pude correr: no pude resolver la carpeta de skills: biblioteca rota a propósito"
lacks "T21 con la biblioteca rota no se dice «no encuentro las skills»: no es que no estén" "${R}.out" "no encuentro las skills"
no_suite_ran "T21 con la biblioteca rota no corre ninguna suite" "${R}/.calls"
is "T21 con la biblioteca rota los ocho pasos figuran igual (no corta, no saltea)" "${SEVEN}" "$(steps_of "${R}.out")"
# cero suites que pidan exactamente agent-skills: cero no es verde
variant nosuites; printf '%s\n' '{ "diarias": [ { "raiz": "arnes", "ruta": "tests/portable.test.js", "requiere": [] } ], "semanales": [] }' > "${R}/scripts/tests/suites.json"
commit_all "sin suites"; run_ci
is "T21 con cero suites que pidan agent-skills sale 1" 1 "${RC}"
has "T21 con cero suites el paso es «no pude correr»" "${R}.out" "❌ public-ci: agent-skills-suites — no pude correr: "
# el tope por suite (TYCON_PUBLIC_CI_CAP_MS): una suite que no termina es ROJA por tope, el guion no queda colgado y no
# deja vivo ni al proceso de la suite ni a sus hijos (la suite lanza un hijo y lo espera; anota los dos pid)
variant capped
printf '%s\n' 'sleep 60 &' 'echo "$$ $!" > .hang-pids' 'wait' > "${R}/scripts/tests/hang.test.sh"
printf '%s\n' '{ "diarias": [ { "raiz": "arnes", "ruta": "tests/hang.test.sh", "requiere": ["agent-skills"] } ], "semanales": [] }' > "${R}/scripts/tests/suites.json"
commit_all "una suite que no termina"
T0="${SECONDS}"; export TYCON_PUBLIC_CI_CAP_MS=2000; run_ci; unset TYCON_PUBLIC_CI_CAP_MS; TOOK=$((SECONDS - T0))
is "T21 con una suite que no termina sale 1" 1 "${RC}"
has "T21 con una suite que no termina el paso es rojo" "${R}.out" "❌ public-ci: agent-skills-suites — rojo (exit 1)"
has "T21 …nombra la suite y dice que fue por el tope" "${R}.out" "❌ arnes/tests/hang.test.sh — se agotó el tope de 2s"
printf '❌\t%s\n' "arnes/tests/hang.test.sh" > "${R}.tsv"
if cmp -s "${R}.ci/agent-skills-suites.tsv" "${R}.tsv"; then ok "T21 …y el .tsv la trae en rojo"
else no "T21 con una suite que no termina el .tsv no es el esperado: $(tr '\n\t' '| ' < "${R}.ci/agent-skills-suites.tsv" 2>/dev/null)"; fi
if [ "${TOOK}" -lt 30 ]; then ok "T21 …y el guion no queda colgado esperándola (${TOOK}s)"; else no "T21 con una suite que no termina el guion tardó ${TOOK}s: la esperó"; fi
HANG_PIDS="$(cat "${R}/.hang-pids" 2>/dev/null || true)"; ALIVE="${HANG_PIDS}"; TRIES=0
while [ -n "${ALIVE}" ] && [ "${TRIES}" -lt 30 ]; do
  ALIVE=""; for p in ${HANG_PIDS}; do if kill -0 "${p}" 2>/dev/null; then ALIVE="${ALIVE} ${p}"; fi; done
  [ -z "${ALIVE}" ] || sleep 0.1; TRIES=$((TRIES + 1))
done
if [ -z "${HANG_PIDS}" ]; then no "T21 la suite que no termina no llegó a correr (no anotó sus pid): la prueba del tope no midió nada"
elif [ -z "${ALIVE}" ]; then ok "T21 …y no deja vivo ni al proceso de la suite ni a su hijo"
else no "T21 después del tope quedaron vivos procesos de la suite:${ALIVE}"; for p in ${ALIVE}; do kill -9 "${p}" 2>/dev/null || true; done; fi
# los argumentos
variant args; run_ci --no-such-option
is "T21 un argumento desconocido sale 2" 2 "${RC}"
has "T21 …con el uso" "${R}.out" "uso: bash scripts/ci/public-ci.sh"
if [ -f "${R}/.calls" ]; then no "T21 con un argumento desconocido corrió algún paso"; else ok "T21 con un argumento desconocido no corre nada"; fi
( cd "${T}/elsewhere" && bash "${SCRIPT}" --root "${T}/no-such-folder" ) > "${R}.out" 2>&1; RC=$?
is "T21 un --root que no existe sale 2" 2 "${RC}"
has "T21 …con el uso" "${R}.out" "uso: bash scripts/ci/public-ci.sh"
# un --root VACÍO (una variable sin definir de quien llama) no es «sin --root»: sale 2, no revisa el repo del guion. Se
# prueba con una copia del guion adentro de un repo de mentira: si cayera a «el repo donde vive», correría sobre ése.
variant host; mkdir -p "${R}/scripts/ci"; cp "${SCRIPT}" "${R}/scripts/ci/public-ci.sh"; commit_all "el guion vive acá"
for form in 'empty-value' 'empty-equals' 'no-value'; do
  rm -f "${R}/.calls"
  case "${form}" in
    empty-value) ( cd "${T}/elsewhere" && TYCON_SKILLS_DIR="${T}/no-skills" bash "${R}/scripts/ci/public-ci.sh" --root "" ) > "${R}.out" 2>&1; RC=$?; SAID='--root ""' ;;
    empty-equals) ( cd "${T}/elsewhere" && TYCON_SKILLS_DIR="${T}/no-skills" bash "${R}/scripts/ci/public-ci.sh" --root= ) > "${R}.out" 2>&1; RC=$?; SAID='--root=' ;;
    *) ( cd "${T}/elsewhere" && TYCON_SKILLS_DIR="${T}/no-skills" bash "${R}/scripts/ci/public-ci.sh" --root ) > "${R}.out" 2>&1; RC=$?; SAID='--root sin valor' ;;
  esac
  if [ "${RC}" -eq 2 ] && grep -qF "uso: bash scripts/ci/public-ci.sh" "${R}.out" && [ ! -f "${R}/.calls" ]; then ok "T21 ${SAID} sale 2 con el uso y no corre nada"
  else no "T21 ${SAID} esperaba exit 2 con el uso y sin correr nada, y dio exit ${RC}: $(tail -n 2 "${R}.out" | tr '\n' ' ')"; fi
done
# una entrada RELATIVA del PATH (vista desde la raíz, una carpeta con un bash que anda): las suites encuentran igual su
# intérprete; un enlace armado con destino relativo quedaría roto y taparía al bash bueno de más adelante
variant relpath; mkdir -p "${R}/tools-rel"
if [ "${WIN}" -eq 1 ]; then make_link "$(command -v bash).exe" "${R}/tools-rel/bash.exe" || no "T21 no pude enlazar bash.exe en una carpeta relativa del PATH"; else ln -s "$(command -v bash)" "${R}/tools-rel/bash"; fi
PATH_PREFIX="tools-rel:"; run_ci; PATH_PREFIX=""
is "T21 con una entrada relativa en el PATH todo verde sale 0" 0 "${RC}"
printf '✅\t%s\n' "agent-skills/tycon-pipeline/scripts/tests/beta.test.sh" "arnes/tests/alpha.test.js" "arnes/tests/weekly.test.sh" > "${R}.tsv"
if cmp -s "${R}.ci/agent-skills-suites.tsv" "${R}.tsv"; then ok "T21 con una entrada relativa en el PATH las suites en bash corren (el enlace no queda roto)"
else no "T21 con una entrada relativa en el PATH las suites no corrieron: $(grep -F 'no pude lanzarla' "${R}.out" | head -n 2 | tr '\n' ' ')"; fi
# el PATH de Windows (partido con «;», con node.exe y claude.cmd), medido en cualquier sistema: se corre el armado que está
# en public-ci.sh, tal cual, con la plataforma y el PATH de mentira (T-1953).
# 🔴 Falla con: partirlo con «:» y buscar «node» a secas («no quedó node o bash»), o comparar los nombres sin su extensión
#    (claude.cmd y az.cmd quedan adentro y la medición no vale)
cat > "${T}/windows-path.js" <<'JS'
const fs = require('fs'); const path = require('path');
const [script, lab] = process.argv.slice(2);
const text = fs.readFileSync(script, 'utf8');
const from = text.indexOf("const VOCABULARY_TOOLS = ["); const last = "blocked('no quedó node o bash en el PATH armado');";
const to = text.indexOf(last, from);
if (from < 0 || to < 0) { console.log('no encuentro el armado del PATH en public-ci.sh'); process.exit(1); }
const build = new Function('process', 'fs', 'path', 'ROOT', 'BIN', 'LINKS', 'blocked', `${text.slice(from, to + last.length)}\nreturn BIN;`);
const make = (dir, names) => { fs.mkdirSync(path.join(lab, dir), { recursive: true }); for (const n of names) fs.writeFileSync(path.join(lab, dir, n), n); return path.join(lab, dir); };
let turn = 0;
const run = (dirs, disk = fs) => {
  const bin = path.join(lab, `bin-${++turn}`); fs.mkdirSync(bin);
  try { return build({ platform: 'win32', env: { PATH: dirs.join(';') } }, disk, path, lab, bin, bin, (m) => { throw new Error(m); }).split(';'); } catch (e) { return `no pude correr: ${e.message}`; }
};
const git = make('Git usr bin', ['bash.exe', 'sh.exe', 'sed.exe', 'msys-2.0.dll']);
const nodejs = make('nodejs', ['node.exe', 'npm.cmd', 'claude', 'claude.cmd', 'claude.ps1', 'Codex.CMD']);
fs.mkdirSync(path.join(nodejs, 'node_modules')); fs.writeFileSync(path.join(nodejs, 'node_modules', 'npm.js'), '');
const tools = make('tools', ['AZ.cmd', 'engram.exe', 'codegraph.bat', 'claude.exe', 'claude.com', 'az.vbs', 'azcopy.exe']);
make('relative', ['jq.exe']);
const got = run([git, nodejs, tools, 'relative', path.join(lab, 'no-existe')]);
const say = (label, good) => console.log(`${good ? 'ok' : 'no'} ${label}${good ? '' : ` — dio ${JSON.stringify(got)}`}`);
const names = Array.isArray(got) ? got.map((d) => fs.readdirSync(d).sort()) : [];
say('queda un PATH partido con «;», en el mismo orden y sin la carpeta que no existe', names.length === 4);
say('no queda ninguna de las cinco, con ninguna extensión ni caja', names.length > 0 && !names.flat().some((n) => /^(az|engram|codegraph|codex|claude)(\.|$)/i.test(n)));
say('la carpeta que no trae ninguna va tal cual, con sus bibliotecas al lado', got[0] === git);
say('de la que trae alguna queda lo demás: node.exe al lado de npm.cmd y su node_modules', JSON.stringify(names[1]) === '["node.exe","node_modules","npm.cmd"]' && fs.existsSync(path.join(got[1], 'node_modules', 'npm.js')));
say('un nombre que sólo empieza igual no se saca (azcopy.exe)', JSON.stringify(names[2]) === '["azcopy.exe"]');
say('una entrada relativa se lee desde la raíz', got[3] === path.join(lab, 'relative'));
say('la carpeta de quien llama no se toca', fs.existsSync(path.join(nodejs, 'claude.cmd')) && fs.existsSync(path.join(tools, 'engram.exe')));
const blind = run([git, tools]);
console.log(`${/no quedó node o bash/.test(String(blind)) ? 'ok' : 'no'} sin node.exe en ninguna carpeta es «no pude correr»`);
// el control final no confía en el filtro: con un listado que no muestra claude.exe, lo encuentra en el disco
const hidden = run([git, nodejs, tools], { ...fs, readdirSync: (d) => fs.readdirSync(d).filter((n) => d !== tools || n === 'azcopy.exe') });
console.log(`${/claude.* sigue en el PATH armado/.test(String(hidden)) ? 'ok' : 'no'} una de las cinco que el listado no mostró es «no pude correr»`);
const wsl = run([make('Windows/System32', ['bash.exe']), git, nodejs]);
console.log(`${/es el de WSL/.test(String(wsl)) ? 'ok' : 'no'} si el primer bash es el de WSL, es «no pude correr»`);
JS
mkdir -p "${T}/windows-path"
node "${T}/windows-path.js" "${SCRIPT}" "${T}/windows-path" > "${T}/windows-path.out" 2>&1 || no "T21 @ficha-T-1953 la medición del PATH de Windows no terminó: $(head -n 3 "${T}/windows-path.out" | tr '\n' ' ')"
while IFS= read -r line; do
  case "${line}" in "ok "*) ok "T21 @ficha-T-1953 el PATH de Windows: ${line#ok }" ;; "no "*) no "T21 @ficha-T-1953 el PATH de Windows: ${line#no }" ;; esac
done < "${T}/windows-path.out"
is "T21 @ficha-T-1953 el PATH de Windows: se midieron las diez cosas" 10 "$(grep -cE '^(ok|no) ' "${T}/windows-path.out")"
# ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
# T17 · el paso lint: un hallazgo nuevo es rojo; no poder medir (exit 3) o sin la configuración es «no pude
# correr», nunca verde; con --base, las reglas salen de la base
# ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
variant lintnew; echo 1 > "${R}/lint-exit"; commit_all "un hallazgo nuevo"; run_ci
is "T17 @story-10.4 @ac-15 un hallazgo nuevo del lint sale 1" 1 "${RC}"
has "T17 …con el paso lint en rojo" "${R}.out" "❌ public-ci: lint — rojo (exit 1)"
variant lintblind; echo 3 > "${R}/lint-exit"; commit_all "lint sin medir"; run_ci
has "T17 @story-10.4 @ac-15 @ac-18 el lint que no pudo medir es «no pude correr»" "${R}.out" "❌ public-ci: lint — no pude correr: motivo de juguete"
variant lintnocfg; rm -f "${R}/build/lint/rules.cjs"; commit_all "sin la configuración"; run_ci
has "T17 @story-10.4 @ac-15 sin la configuración es «no pude correr»" "${R}.out" "❌ public-ci: lint — no pude correr: falta build/lint/rules.cjs"
is "T17 @story-10.4 @ac-23 el paso figura en su lugar aunque no corra" "${SEVEN}" "$(steps_of "${R}.out")"
variant lintbase; run_ci --range 'HEAD~1...HEAD' --base HEAD~1
has "T17 @story-10.4 @ac-15 con --base, el lint lleva las reglas de la base" "${R}/.calls" "lint check --ci --root ${R} --base HEAD~1 --config-from HEAD~1"
# ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
# T5 y T17 (10.13) · el paso shell: shellcheck, bash 3.2 y los gemelos. Corren las tres aunque una falle; una en rojo lo
# hace rojo, una que no pudo mirar lo hace «no pude correr», nunca verde
# ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
has "T17 @story-10.13 @ac-17 el paso shell, entre lint y suites-coverage, mira las tres cosas" "${T}/green.out" "✅ public-ci: shell ("
SHELL_CALLS="$(cut -d' ' -f1-2 "${T}/green/.shell-calls" 2>/dev/null | tr '\n' '|')"
is "T17 @story-10.13 @ac-17 …shellcheck, el bash 3.2 por docker y los gemelos, en ese orden" "shell-check check|shell-check parse|twins --root|" "${SHELL_CALLS}"
has "T17 @story-10.13 @ac-17 …con el bash 3.2 por su huella" "${T}/green/.shell-calls" "parse --docker public.ecr.aws/docker/library/bash:3.2@sha256:cf0cad9724a4ef6abc3a94e83bb3b7622770ed3063f4a4827339c0ab62d2b643"
variant shellparse; echo 1 > "${R}/shell-exit-parse"; commit_all "un guion que bash 3.2 no lee"; run_ci
is "T5 @story-10.13 @ac-4 un guion que el bash 3.2 no lee sale 1" 1 "${RC}"
has "T5 @story-10.13 @ac-4 …con el paso shell en rojo" "${R}.out" "❌ public-ci: shell — rojo (exit 1)"
has "T5 @story-10.13 @ac-4 …y los gemelos se miraron igual" "${R}/.shell-calls" "twins --root"
variant shellblind; echo 3 > "${R}/shell-exit-check"; echo 1 > "${R}/shell-exit-parse"; commit_all "sin shellcheck"; run_ci
has "T17 @story-10.13 @ac-3 sin shellcheck es «no pude correr», aunque otra mirada esté en rojo" "${R}.out" "❌ public-ci: shell — no pude correr: shellcheck: motivo de juguete"
variant shellnobase; rm -f "${R}/build/shellcheck/baseline.json"; commit_all "sin la línea de base"; run_ci
has "T17 @story-10.13 @ac-17 sin la línea de base es «no pude correr»" "${R}.out" "❌ public-ci: shell — no pude correr: falta build/shellcheck/baseline.json"
is "T17 @story-10.13 @ac-17 el paso figura en su lugar aunque no corra" "${SEVEN}" "$(steps_of "${R}.out")"
variant shellrange; run_ci --range 'HEAD~1...HEAD' --base HEAD~1
has "T17 @story-10.13 @ac-17 con --base, shellcheck mira los renglones que cambian" "${R}/.shell-calls" "shell-check check --ci --root ${R} --base HEAD~1"
has "T17 @story-10.13 @ac-12 con --range, los gemelos miran los commits desde el ancestro común" "${R}/.shell-calls" "twins --root ${R} --range $( cd "${R}" && lab_git rev-parse HEAD~1 )..HEAD"
variant shellbadrange; run_ci --range 'HEAD~1...no-existe'
has "T17 @story-10.13 @ac-12 un rango que no resuelve es «no pude correr» del paso shell" "${R}.out" "❌ public-ci: shell — no pude correr: gemelos: la historia no alcanza"
# ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
# T29 · fix-reproduces (T-513): con --range, un arreglo se mide contra su base; avisa y nunca frena
# ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
variant fixnone; run_ci --range 'HEAD~1...HEAD'
is "T29 un rango sin arreglos sale 0" 0 "${RC}"
has "T29 …no aplica, y lo dice en su salida" "$(ls "${R}.ci/"*-fix-reproduces.log 2>/dev/null | head -n 1)" "fix-reproduces: el rango no trae arreglos"
lacks "T29 …sin aviso en el pedido" "${R}.out" "::warning::⚠️ fix-reproduces"
variant fixmissing; ( cd "${R}" && lab_git commit -q --amend -m "fix(algo): un arreglo" ) > /dev/null 2>&1 || no "T29 no pude reescribir el asunto del último commit"; run_ci --range 'HEAD~1...HEAD'
is "T29 un arreglo sin la herramienta sale 0" 0 "${RC}"
has "T29 …lo dice como aviso del pedido" "${R}.out" "::warning::⚠️ fix-reproduces: no pude medir: falta scripts/tools/fails-on-base.js"
has "T29 …y el paso sigue verde" "${R}.out" "✅ public-ci: fix-reproduces ("
# T30 · escape-expiry (T-1484, T-1572): con --range recibe el rango; su aviso sube al pedido y su rojo es rojo
variant escapes; run_ci --range 'HEAD~1...HEAD'
has "T30 escape-expiry recibe el rango" "${R}/.calls" "escape-expiry --range HEAD~1...HEAD"
variant escapewarn; printf '⚠️ escape-expiry: variable TYCON_A: vence pronto\n' > "${R}/escape-expiry-out"; printf '0' > "${R}/escape-expiry-exit"; commit_all "escape por vencer"
run_ci --range 'HEAD~1...HEAD'
has "T30 …el aviso de un escape por vencer sube como aviso del pedido" "${R}.out" "::warning::⚠️ escape-expiry: variable TYCON_A: vence pronto"
has "T30 …y el paso sigue verde" "${R}.out" "✅ public-ci: escape-expiry ("
variant escapered; printf '❌ escape-expiry: variable TYCON_A: venció\n' > "${R}/escape-expiry-out"; printf '1' > "${R}/escape-expiry-exit"; commit_all "escape vencido"
run_ci --range 'HEAD~1...HEAD'
is "T30 un escape vencido sale 1" 1 "${RC}"
has "T30 …y el paso es rojo" "${R}.out" "❌ public-ci: escape-expiry — rojo (exit 1)"
variant escapecant; printf 'escape-expiry: no pude correr: no pude leer scripts/lib/env-switches.json\n' > "${R}/escape-expiry-out"; printf '2' > "${R}/escape-expiry-exit"; commit_all "escape sin medir"
run_ci --range 'HEAD~1...HEAD'
is "T30 un control que no pudo correr sale 1" 1 "${RC}"
has "T30 …y el paso es rojo, no verde" "${R}.out" "❌ public-ci: escape-expiry — rojo (exit 2)"
variant escapenorange; run_ci
lacks "T30 sin --range no corre" "${R}/.calls" "escape-expiry"
# T33 · brake-windows-case (historia 10.25, criterio 31): con --range recibe el rango; su rojo es rojo, y lo que no pudo
# correr también; sin --range no corre
variant brakes; run_ci --range 'HEAD~1...HEAD'
has "T33 brake-windows-case recibe el rango" "${R}/.calls" "brake-windows-case --range HEAD~1...HEAD"
has "T33 …y verde, el paso sigue verde" "${R}.out" "✅ public-ci: brake-windows-case ("
variant brakered; printf '❌ brake-windows-case: x-guard.js (scripts/hooks/x-guard.js) cambia y no tiene un caso\n' > "${R}/brake-case-out"; printf '1' > "${R}/brake-case-exit"; commit_all "freno sin caso"
run_ci --range 'HEAD~1...HEAD'
is "T33 un freno cambiado sin su caso de Windows sale 1" 1 "${RC}"
has "T33 …y el paso es rojo" "${R}.out" "❌ public-ci: brake-windows-case — rojo (exit 1)"
variant brakecant; printf 'brake-windows-case: no pude correr: git diff no listó el rango\n' > "${R}/brake-case-out"; printf '2' > "${R}/brake-case-exit"; commit_all "freno sin medir"
run_ci --range 'HEAD~1...HEAD'
is "T33 el control que no pudo correr sale 1" 1 "${RC}"
has "T33 …y el paso es rojo, no verde" "${R}.out" "❌ public-ci: brake-windows-case — rojo (exit 2)"
variant brakenorange; run_ci
lacks "T33 sin --range no corre" "${R}/.calls" "brake-windows-case"
# T9 · PublicCi_AvisoDeCalidad_SoloConRango: con --range llama al aviso de la calidad al tocar
# y su renglón sube como aviso del pedido; sin rango no lo llama; ni su salida ni su código cambian el veredicto
variant qualitynotice; mkdir -p "${R}/scripts/metrics"
printf '%s\n' "require('fs').appendFileSync('.calls', 'quality-notice ' + process.argv.slice(2).join(' ') + '\\n');" \
  "process.stdout.write('⚠️ quality-notice: scripts/setup/harness.js (T-1439): sacá primero el bloque\\n'); process.exit(Number(process.env.QN_EXIT || 0));" \
  > "${R}/scripts/metrics/quality-on-touch.js"
# va en el último commit del juguete, el que sube la versión: un commit nuevo sin subirla dejaría rojo el paso version
( cd "${R}" && lab_git add -A -- . ':!scratch' ':!tools-rel' && lab_git commit -q --amend --no-edit ) > /dev/null 2>&1 || no "T9 no pude sumar el aviso al último commit"
run_ci --range 'HEAD~1...HEAD'
is "T9 PublicCi_AvisoDeCalidad_SoloConRango @story-10.36 @ac-7 — con --range y un aviso, sale 0" 0 "${RC}"
has "T9 …lo llama con el rango" "${R}/.calls" "quality-notice notice --root ${R} --range HEAD~1...HEAD"
has "T9 …su renglón sube como aviso del pedido" "${R}.out" "::warning::⚠️ quality-notice: scripts/setup/harness.js (T-1439): sacá primero el bloque"
has "T9 …y el paso sigue verde" "${R}.out" "✅ public-ci: quality-notice ("
QN_EXIT=3 run_ci --range 'HEAD~1...HEAD'
is "T9 el guion que sale con error tampoco cambia el veredicto" 0 "${RC}"
has "T9 …y lo dice «no medido»" "${R}.out" "::warning::⚠️ quality-notice: no medido: el guion salió 3"
rm -f "${R}/.calls"; run_ci
is "T9 sin --range sale 0" 0 "${RC}"
lacks "T9 …y no lo llama" "${R}/.calls" "quality-notice"
# ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
# T24 (a) · la corrida partida (TYCON_PUBLIC_CI_PART): checks + el banco + las partes de las suites = la corrida entera
# ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
ELEVEN="${SEVEN} fix-reproduces modeled-files escape-expiry brake-windows-case quality-notice spanish-names repo-lint version clean-machine"
variant partchecks; export TYCON_PUBLIC_CI_PART=checks; run_ci --range 'HEAD~1...HEAD' --clean-machine; unset TYCON_PUBLIC_CI_PART
is "T24 (a) la parte checks, todo verde, sale 0" 0 "${RC}"
is "T24 (a) la parte checks corre todos los pasos menos las portables y el banco, en orden" "node-check build-check build-generate lint shell suites-coverage agent-skills-suites fix-reproduces modeled-files escape-expiry brake-windows-case quality-notice spanish-names repo-lint version clean-machine" "$(steps_of "${R}.out")"
lacks "T24 (a) …y no llama a las portables" "${R}/.calls" "portable-suites"
lacks "T24 (a) …ni al banco" "${R}/.calls" "controls-bench"
has "T24 (a) …y lo dice al arrancar" "${R}.out" "public-ci: parte checks — todos los pasos menos portable-suites y controls-bench"
is "T24 (a) el resumen dice que es sólo una parte" "✅ public-ci: 16 pasos verdes (sólo la parte checks)" "$(tail -n 1 "${R}.out")"
STEPS_CHECKS="$(steps_of "${R}.out")"
# T24 (c) · la parte checks corta (TYCON_PUBLIC_CI_SHORT=1, la pone ci.yml cuando el commit sólo suma una constancia y la
# punta anterior salió entera en verde): corren los pasos que miran el rango y los commits, con la firma; los que miran
# sólo el árbol, no. Sin --range, o en otra parte, la marca no cambia nada
# 🔴 mutación: sacar «repo-lint» de lo que corre en corto → el segundo renglón deja de coincidir
variant partshort; export TYCON_PUBLIC_CI_PART=checks TYCON_PUBLIC_CI_SHORT=1; run_ci --range 'HEAD~1...HEAD' --clean-machine; unset TYCON_PUBLIC_CI_PART TYCON_PUBLIC_CI_SHORT
is "T24 (c) la parte checks corta, todo verde, sale 0" 0 "${RC}"
# lo que corre en corto es la parte entera menos los pasos del árbol, en el mismo orden: sale de la parte entera de arriba
SHORT_WANT="$(printf '%s\n' ${STEPS_CHECKS} | grep -vxE 'node-check|build-check|build-generate|lint|shell|suites-coverage|agent-skills-suites|clean-machine' | tr '\n' ' ' | sed 's/ $//')"
is "T24 (c) corre sólo los pasos que miran el rango y los commits, en orden" "${SHORT_WANT}" "$(steps_of "${R}.out")"
case " ${SHORT_WANT} " in *" repo-lint "*" brake-windows-case "*|*" brake-windows-case "*" repo-lint "*) ok "T24 (c) …con la firma y el portón (repo-lint) y el caso de Windows del banco" ;; *) no "T24 (c) en corto faltan repo-lint o brake-windows-case: ${SHORT_WANT}" ;; esac
has "T24 (c) …y dice cuáles no corren y por qué" "${R}.out" "public-ci: corta — este commit sólo suma una constancia y la punta anterior salió entera en verde: no corren node-check build-check build-generate lint shell suites-coverage agent-skills-suites clean-machine"
variant partshortnorange; export TYCON_PUBLIC_CI_PART=checks TYCON_PUBLIC_CI_SHORT=1; run_ci --clean-machine; unset TYCON_PUBLIC_CI_PART TYCON_PUBLIC_CI_SHORT
lacks "T24 (c) sin --range la marca no acorta nada" "${R}.out" "public-ci: corta"
has "T24 (c) …y corre los pasos del árbol" "${R}.out" "✅ public-ci: clean-machine"
variant partshortbench; export TYCON_PUBLIC_CI_PART=controls-bench TYCON_PUBLIC_CI_SHORT=1; run_ci --range 'HEAD~1...HEAD' --clean-machine; unset TYCON_PUBLIC_CI_PART TYCON_PUBLIC_CI_SHORT
is "T24 (c) en otra parte la marca no cambia nada: el banco corre" "controls-bench" "$(steps_of "${R}.out")"
variant partbench; export TYCON_PUBLIC_CI_PART=controls-bench; run_ci --range 'HEAD~1...HEAD' --clean-machine; unset TYCON_PUBLIC_CI_PART
is "T24 (a) la parte del banco, todo verde, sale 0" 0 "${RC}"
is "T24 (a) la parte controls-bench corre sólo el banco" "controls-bench" "$(steps_of "${R}.out")"
is "T24 (a) …con su llamada de siempre, y nada más" "controls-bench --tool both --baseline check --json ${R}.ci/bench.json" "$(calls_of "${R}" | tr '\n' '|' | sed 's/|$//')"
has "T24 (a) …y lo dice al arrancar" "${R}.out" "public-ci: parte controls-bench — sólo el banco de controles"
is "T24 (a) el resumen dice que es sólo una parte" "✅ public-ci: 1 pasos verdes (sólo la parte controls-bench)" "$(tail -n 1 "${R}.out")"
STEPS_BENCH="$(steps_of "${R}.out")"
variant partsuites; export TYCON_PUBLIC_CI_PART=suites-2-of-3; run_ci --range 'HEAD~1...HEAD' --clean-machine; unset TYCON_PUBLIC_CI_PART
is "T24 (a) una parte de las suites, todo verde, sale 0" 0 "${RC}"
is "T24 (a) la parte suites-2-of-3 corre sólo las portables" "portable-suites" "$(steps_of "${R}.out")"
is "T24 (a) …con su parte: TYCON_PORTABLE_SHARD=2/3, y nada más" "portable-suites skills=${R}/skills guides=${R} git=${R} shard=2/3" "$(calls_of "${R}" | tr '\n' '|' | sed 's/|$//')"
no_suite_ran "T24 (a) …sin las suites que piden agent-skills (van en checks)" "${R}/.calls"
is "T24 (a) el resumen dice que es sólo una parte" "✅ public-ci: 1 pasos verdes (sólo la parte suites-2-of-3)" "$(tail -n 1 "${R}.out")"
# shellcheck disable=SC2086
is "T24 (a) checks, el banco y una parte de las suites son los dieciocho pasos de la corrida entera, ninguno dos veces" \
  "$(printf '%s\n' ${ELEVEN} | LC_ALL=C sort | tr '\n' ' ')" "$(printf '%s\n' ${STEPS_CHECKS} ${STEPS_BENCH} $(steps_of "${R}.out") | LC_ALL=C sort | tr '\n' ' ')"
variant partred; echo 'exit 4' >> "${R}/scripts/tests/portable-suites.test.sh"; commit_all "portables en rojo"
export TYCON_PUBLIC_CI_PART=suites-1-of-1; run_ci; unset TYCON_PUBLIC_CI_PART
is "T24 (a) una parte con su paso en rojo sale 1" 1 "${RC}"
is "T24 (a) …y el resumen nombra el paso y la parte" "❌ public-ci: 1 de 1 pasos en rojo (sólo la parte suites-1-of-1): portable-suites" "$(tail -n 1 "${R}.out")"
# T-1694: una parte verde de las portables dice qué suites no midieron o no ejecutaron ninguna, con el motivo, y cuántas
# pruebas se saltearon; lo demás de su registro (cada suite verde) no sube
# 🔴 mutación: sacar la línea de portable-suites de run_step en verde → las tres primeras de abajo dejan de estar
variant partgreen
cat >> "${R}/scripts/tests/portable-suites.test.sh" <<'SH'
echo "✅ verde.test.js (1s)"
echo "✅ mide.test.js (2s)"
echo "     ℹ peor comando: 412 ms de un tope de 1000"
echo "⏭ lab.test.js — NO MEDIDA: sus 2 pruebas se saltean como no medidas (NO MEDIDO — sin pwsh)"
echo "suites-portables: salteadas en linux: 3 prueba(s) en 2 suite(s), de 5 con resumen de node:test"
echo "suites-portables: salteadas por suite en linux: {\"a\":1}"
echo ""
echo "suites-portables: 5 corridas · 4 verdes · 0 rojas · 1 no medidas · 3s con 4 a la vez"
SH
commit_all "portables en verde con una no medida"
export TYCON_PUBLIC_CI_PART=suites-1-of-1; run_ci; unset TYCON_PUBLIC_CI_PART
is "T-1694 una parte verde de las portables sale 0" 0 "${RC}"
has "T-1694 …y nombra la suite no medida con su motivo" "${R}.out" "     ⏭ lab.test.js — NO MEDIDA: sus 2 pruebas se saltean como no medidas (NO MEDIDO — sin pwsh)"
has "T-1694 …y cuántas pruebas se saltearon" "${R}.out" "     suites-portables: salteadas en linux: 3 prueba(s) en 2 suite(s)"
has "T-1694 …y cuántas corrieron" "${R}.out" "     suites-portables: 5 corridas · 4 verdes · 0 rojas · 1 no medidas"
lacks "T-1694 …pero no cada suite verde" "${R}.out" "verde.test.js"
# T-1739: la verde que dijo lo que midió sube con sus renglones (el registro entero sólo se imprime si algo falla)
# 🔴 mutación: dejar en verde sólo los renglones ⏭ y el resumen → la medida que se acerca a su tope no se ve
has "T-1739 una verde con lo que midió sube con su nombre" "${R}.out" "     ✅ mide.test.js (2s)"
has "T-1739 …y con lo que midió" "${R}.out" "          ℹ peor comando: 412 ms de un tope de 1000"
# T-2448: mientras corren las portables, el registro dice cuáles, sin esperar al final (una parte cortada a mano no dejaba
# nada). El sleep de juguete anota cada siesta y duerme 0,1 s: la portable espera dos avisos (doce siestas cada uno), no un reloj
# Va la ejecución entera, con un paso de 3 s después (el banco): un aviso sin cortar escribe cada 1,2 s, también ahí.
# 🔴 mutación: sacar el bucle que lee running.txt → no aparece; no cortarlo al terminar el paso → sigue saliendo en los otros
variant partalive; mkdir -p "${T}/shortsleep"; REAL_SLEEP="$(command -v sleep)"; : > "${R}.naps"
printf '#!/bin/sh\necho x >> "%s"\nexec "%s" 0.1\n' "${R}.naps" "${REAL_SLEEP}" > "${T}/shortsleep/sleep"; chmod +x "${T}/shortsleep/sleep"
{ echo "NAPS='${R}.naps'; REAL_SLEEP='${REAL_SLEEP}'"; cat <<'SH'
echo "3 de 9 · corren: lenta.test.js (312s) ::error::no" > "${TYCON_PUBLIC_CI_OUT}/running.txt"
naps() { wc -l < "${NAPS}" | tr -d ' '; }
from="$(naps)"; tries=0
while [ "$(naps)" -lt "$((from + 25))" ] && [ "${tries}" -lt 600 ]; do "${REAL_SLEEP}" 0.1; tries=$((tries + 1)); done
SH
} >> "${R}/scripts/tests/portable-suites.test.sh"
echo 'Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3000);' >> "${R}/scripts/controls-bench/runner.js"; commit_all "portables que tardan"
PATH_PREFIX="${T}/shortsleep:" run_ci
is "T-2448 una ejecución que tarda sale 0" 0 "${RC}"
has "T-2448 …y mientras corre dice cuántas van y cuáles corren" "${R}.out" "     … 3 de 9 · corren: lenta.test.js (312s)"
lacks "T-2448 …sin que su texto arme una orden de la CI" "${R}.out" "::error::"
is "T-2448 …y el aviso termina con el paso: después del suyo no sale más" "" "$(sed '1,/^✅ public-ci: portable-suites /d' "${R}.out" | grep -F '3 de 9')"
is "T-2448 …con los otros pasos corridos y el resumen al final" "✅ public-ci: 9 pasos verdes" "$(tail -n 1 "${R}.out")"
# …y si matan al guion sin aviso, el proceso del aviso no queda dando vueltas ni reteniendo la salida de quien llama
# 🔴 mutación: sacar el `kill -0 $$` del bucle → las siestas siguen sumando
: > "${R}.naps"; rm -f "${R}.stop"; mkdir -p "${T}/killed-tmp"
printf '%s\n' "tries=0; while [ ! -f '${R}.stop' ] && [ \"\${tries}\" -lt 600 ]; do '${REAL_SLEEP}' 0.1; tries=\$((tries + 1)); done" > "${R}/scripts/tests/portable-suites.test.sh"
( cd "${T}/elsewhere" && TMPDIR="${T}/killed-tmp" PATH="${T}/shortsleep:${T}/fakebin:${PATH}" TYCON_PUBLIC_CI_OUT="${R}.ci" TYCON_SKILLS_DIR="${T}/no-skills" \
    TYCON_PUBLIC_CI_PART=suites-1-of-1 exec bash "${SCRIPT}" --root "${R}" ) > "${R}.out" 2>&1 &
KILLED=$!; tries=0
while [ ! -s "${R}.naps" ] && [ "${tries}" -lt 600 ]; do "${REAL_SLEEP}" 0.1; tries=$((tries + 1)); done
if [ -s "${R}.naps" ]; then ok "T-2448 el aviso arrancó antes de matar al guion"; else no "T-2448 el aviso no arrancó: el caso de abajo no mide nada"; fi
kill -9 "${KILLED}"; wait "${KILLED}" 2>/dev/null; "${REAL_SLEEP}" 0.5; NAPS_AFTER="$(wc -l < "${R}.naps")"; "${REAL_SLEEP}" 0.5
is "T-2448 …y muerto el guion, el aviso termina solo" "${NAPS_AFTER}" "$(wc -l < "${R}.naps")"
: > "${R}.stop"
# sin parte, la corrida entera corre TODAS las portables aunque quien llama tenga puesta una parte de las portables
variant partnone; export TYCON_PORTABLE_SHARD=1/3; run_ci; unset TYCON_PORTABLE_SHARD
is "T24 (a) sin TYCON_PUBLIC_CI_PART corre los ocho pasos" "${SEVEN}" "$(steps_of "${R}.out")"
if grep -qE "^portable-suites .* shard=$" "${R}/.calls"; then ok "T24 (a) …y las portables van enteras (la parte llega vacía) aunque quien llama tenga TYCON_PORTABLE_SHARD puesta"
else no "T24 (a) la parte de las portables no llegó vacía: $(grep '^portable-suites' "${R}/.calls")"; fi
for bad in suites-0-of-3 suites-4-of-3 suites-1-of-2-of-3 suites-1-of-3x all Checks; do
  variant "part-${bad}"; export TYCON_PUBLIC_CI_PART="${bad}"; run_ci; unset TYCON_PUBLIC_CI_PART
  if [ "${RC}" -eq 2 ] && grep -qF "uso: bash scripts/ci/public-ci.sh" "${R}.out" && grep -qF "no es una parte" "${R}.out" && [ ! -f "${R}/.calls" ]; then ok "T24 (a) TYCON_PUBLIC_CI_PART=${bad} sale 2 con el uso y no corre nada"
  else no "T24 (a) TYCON_PUBLIC_CI_PART=${bad} esperaba exit 2 con el uso y sin correr nada, y dio exit ${RC}: $(tail -n 2 "${R}.out" | tr '\n' ' ')"; fi
done

# ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
# T10 (8.152) · la parte controls-bench-base: el banco de la base, con el guion DE LA BASE, sólo con --base
# ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
# el guion de la base, de mentira: anota su llamada (relativa a la raíz) y sale verde
bab_variant() { # <nombre>
  variant "$1"; fake_js "${R}/scripts/ci/bench-against-base.js" bench-against-base; commit_all "el banco de la base"
  echo "// el pedido" >> "${R}/build/check.js"; commit_all "el pedido"
}
bab_variant partbab; export TYCON_PUBLIC_CI_PART=controls-bench-base; run_ci --range 'HEAD~1...HEAD' --base HEAD~1; unset TYCON_PUBLIC_CI_PART
is "T10 la parte controls-bench-base, verde, sale 0" 0 "${RC}"
is "T10 la parte controls-bench-base corre sólo el banco de la base" "controls-bench-base" "$(steps_of "${R}.out")"
is "T10 …con el guion de la base, sobre la punta del rango y con su salida" "bench-against-base --root ${R} --base HEAD~1 --tip HEAD --out ${R}.ci/bench-base" "$(calls_of "${R}" | tr '\n' '|' | sed 's/|$//')"
has "T10 …y lo dice al arrancar" "${R}.out" "public-ci: parte controls-bench-base — sólo el banco con los casos de la base"
variant partbab-pr; fake_js "${R}/scripts/ci/bench-against-base.js" bench-against-base; commit_all "el guion llega con el pedido"
export TYCON_PUBLIC_CI_PART=controls-bench-base; run_ci --range 'HEAD~1...HEAD' --base HEAD~1; unset TYCON_PUBLIC_CI_PART
is "T10 una base sin el guion (el pedido que lo trae): verde" 0 "${RC}"
has "T10 …y dice que no aplica" "${R}.out" "la base HEAD~1 todavía no trae scripts/ci/bench-against-base.js: no aplica"
lacks "T10 …sin correr el guion del pedido" "${R}/.calls" "bench-against-base"
bab_variant partbab-nobase; export TYCON_PUBLIC_CI_PART=controls-bench-base; run_ci --range 'HEAD~1...HEAD'; unset TYCON_PUBLIC_CI_PART
is "T10 sin --base la parte sale 0" 0 "${RC}"
has "T10 …y dice que no aplica" "${R}.out" "controls-bench-base: sin --base no aplica"
lacks "T10 …sin correr el guion" "${R}/.calls" "bench-against-base"
# Fila 281 (25/11): en un pedido el banco de la base no corría nunca, y su firma (que ancla todo lo que cambia el pedido)
# se veía recién en la cola: el #1747 salió dos veces de la cola con la firma de la revisión. Ahora corre en el pedido
# cuando el pedido cambia un gancho, una biblioteca o un caso del banco; lo demás lo sigue midiendo la cola. Desde que salió
# el aviso de las dependencias de lo copiado (decisión 324), también corre con un programa de las carpetas que los casos
# copian a mano: herramientas, publicación, la noche, métricas y los ayudantes de las pruebas.
bab_pr_variant() { # <nombre> <archivo que cambia el pedido>
  variant "$1"; fake_js "${R}/scripts/ci/bench-against-base.js" bench-against-base; commit_all "el banco de la base"
  mkdir -p "${R}/$(dirname "$2")"; echo "// el pedido" >> "${R}/$2"; commit_all "el pedido"
}
for cambio in scripts/hooks/un-gancho.js scripts/lib/una-biblioteca.js scripts/controls-bench/cases/hooks/un-caso.json integrations/x/scripts/y.js \
  scripts/tools/una-herramienta.js scripts/publishing/x.js scripts/nightly/x/y.js scripts/metrics/x.js scripts/tests/lib/x.js; do
  bab_pr_variant "partbab-pr-${cambio//\//-}" "${cambio}"
  export TYCON_PUBLIC_CI_PART=controls-bench-base; CI_EVENT=pull_request run_ci --range 'HEAD~1...HEAD' --base HEAD~1; unset TYCON_PUBLIC_CI_PART
  has "T10 @fila-281 en un pedido que cambia ${cambio}, corre el banco de la base" "${R}/.calls" "bench-against-base --root"
done
for cambio in guides/una-guia.md skills/x/SKILL.md README.md; do
  bab_pr_variant "partbab-pr-${cambio//\//-}" "${cambio}"
  export TYCON_PUBLIC_CI_PART=controls-bench-base; CI_EVENT=pull_request run_ci --range 'HEAD~1...HEAD' --base HEAD~1; unset TYCON_PUBLIC_CI_PART
  is "T10 @fila-281 en un pedido que sólo cambia ${cambio}: verde" 0 "${RC}"
  lacks "T10 @fila-281 …sin correr el banco de la base (lo mide la cola)" "${R}/.calls" "bench-against-base"
  has "T10 @fila-281 …y lo dice" "${R}.out" "lo mide la cola"
done
bab_pr_variant partbab-queue guides/una-guia.md
export TYCON_PUBLIC_CI_PART=controls-bench-base; CI_EVENT=merge_group run_ci --range 'HEAD~1...HEAD' --base HEAD~1; unset TYCON_PUBLIC_CI_PART
has "T10 @fila-281 en la cola corre siempre, aunque el pedido sólo cambie una guía" "${R}/.calls" "bench-against-base --root"
# el ci.yml de verdad no lo saltea en un pedido: la decisión es del public-ci.sh de la base
if grep -qF 'en un pedido no corre la parte controls-bench-base' "${ROOT}/.github/workflows/ci.yml"; then no "T10 @fila-281 el ci.yml todavía saltea el banco de la base en todo pedido"
else ok "T10 @fila-281 el ci.yml no saltea el banco de la base en un pedido"; fi
bab_variant partbab-checks; export TYCON_PUBLIC_CI_PART=checks; run_ci --range 'HEAD~1...HEAD' --base HEAD~1; unset TYCON_PUBLIC_CI_PART
lacks "T10 la parte checks, con --base, no corre el banco de la base" "${R}/.calls" "bench-against-base"
bab_variant partbab-bench; export TYCON_PUBLIC_CI_PART=controls-bench; run_ci --range 'HEAD~1...HEAD' --base HEAD~1; unset TYCON_PUBLIC_CI_PART
lacks "T10 la parte controls-bench, con --base, no corre el banco de la base" "${R}/.calls" "bench-against-base"
variant partbab-red; mkdir -p "${R}/scripts/ci"
printf '%s\n' "require('fs').appendFileSync('.calls', 'bench-against-base\\n'); process.exitCode = 1;" > "${R}/scripts/ci/bench-against-base.js"
commit_all "el banco de la base en rojo"; echo "// el pedido" >> "${R}/build/check.js"; commit_all "el pedido"
export TYCON_PUBLIC_CI_PART=controls-bench-base; run_ci --range 'HEAD~1...HEAD' --base HEAD~1; unset TYCON_PUBLIC_CI_PART
is "T10 el banco de la base en rojo: la parte sale 1" 1 "${RC}"
is "T10 …y el resumen nombra el paso" "❌ public-ci: 1 de 1 pasos en rojo (sólo la parte controls-bench-base): controls-bench-base" "$(tail -n 1 "${R}.out")"

# ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
# T25 (a) · con --range, las portables del instalador que el cambio no toca se pasan para saltear
# ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
# el selector de verdad, el criterio de las pesadas con el grupo y una suite del laboratorio; la regla del portón de las
# stories, de mentira (acá no hay suites con «gate_only_when_touching»)
installer_variant() { # <nombre> <archivo que cambia>
  variant "$1"
  cp "${ROOT}/scripts/ci/suites-for-change.js" "${R}/scripts/ci/suites-for-change.js"
  mkdir -p "${R}/scripts/lib" "${R}/skills/tycon-pipeline/scripts/lib"
  cp "${ROOT}/scripts/lib/skills-dir.js" "${ROOT}/scripts/lib/canonical-path.js" "${ROOT}/scripts/lib/legacy-names.js" "${ROOT}/scripts/lib/clean-git-env.js" "${R}/scripts/lib/"
  mkdir -p "${R}/scripts/setup/harness"; cp "${ROOT}/scripts/setup/harness/tycon-home.js" "${R}/scripts/setup/harness/"
  printf '%s\n' 'module.exports = { isValidPattern: () => true, touches: () => false };' > "${R}/skills/tycon-pipeline/scripts/lib/touched-files.js"
  fake_sh "${R}/scripts/tests/inst.test.sh" suite-inst
  printf '%s\n' '{ "groups": { "installer": { "patterns": ["scripts/setup/**"] } }, "suites": { "inst.test.sh": { "group": "installer", "patterns": ["scripts/tests/inst.test.sh"] } } }' > "${R}/scripts/ci/heavy-suites.json"
  node -e 'const fs = require("fs"); const f = process.argv[1]; const s = JSON.parse(fs.readFileSync(f, "utf8")); s.diarias.push({ raiz: "arnes", ruta: "tests/inst.test.sh", requiere: [] }); fs.writeFileSync(f, JSON.stringify(s, null, 2));' "${R}/scripts/tests/suites.json"
  commit_all "el selector"
  mkdir -p "$(dirname "${R}/$2")"; echo "cambio" >> "${R}/$2"; commit_all "el cambio"
}
skip_of() { cat "${R}/.portable-skip" 2>/dev/null; }
installer_variant inst-docs guides/x.md; export TYCON_PUBLIC_CI_PART=suites-1-of-1; run_ci --range 'HEAD~1...HEAD'; unset TYCON_PUBLIC_CI_PART
is "T25 (a) un cambio que no toca el instalador saltea sus portables" "tests/inst.test.sh" "$(skip_of)"
is "T25 (a) …y la parte sale 0" 0 "${RC}"
has "T25 (a) …y lo dice" "${R}.out" "public-ci: el cambio no toca el instalador: 1 portable(s) del instalador quedan para el banco nocturno: tests/inst.test.sh"
installer_variant inst-setup scripts/setup/a.sh; export TYCON_PUBLIC_CI_PART=suites-1-of-1; run_ci --range 'HEAD~1...HEAD'; unset TYCON_PUBLIC_CI_PART
is "T25 (a) un cambio en el instalador no saltea ninguna" "" "$(skip_of)"
has "T25 (a) …y lo dice" "${R}.out" "public-ci: el cambio toca el instalador: corren todas las portables"
installer_variant inst-self scripts/tests/inst.test.sh; export TYCON_PUBLIC_CI_PART=suites-1-of-1; run_ci --range 'HEAD~1...HEAD'; unset TYCON_PUBLIC_CI_PART
is "T25 (a) un cambio en la suite misma no la saltea" "" "$(skip_of)"
installer_variant inst-norange guides/x.md; export TYCON_PUBLIC_CI_PART=suites-1-of-1; run_ci; unset TYCON_PUBLIC_CI_PART
is "T25 (a) sin --range no se saltea ninguna" "" "$(skip_of)"
installer_variant inst-floor guides/x.md; export TYCON_PUBLIC_CI_PART=installer-floor; run_ci --range 'HEAD~1...HEAD'; unset TYCON_PUBLIC_CI_PART
is "T25 (a) la parte installer-floor no saltea ninguna" "" "$(skip_of)"
installer_variant inst-noselector guides/x.md; rm "${R}/scripts/ci/suites-for-change.js"; commit_all "sin el selector"
export TYCON_PUBLIC_CI_PART=suites-1-of-1; run_ci --range 'HEAD~2...HEAD'; unset TYCON_PUBLIC_CI_PART
is "T25 (a) sin el selector no se saltea ninguna" "" "$(skip_of)"
has "T25 (a) …y lo dice" "${R}.out" "public-ci: no sé qué portables del instalador saltear"
installer_variant inst-badrange guides/x.md; export TYCON_PUBLIC_CI_PART=suites-1-of-1; run_ci --range 'no-existe...HEAD'; unset TYCON_PUBLIC_CI_PART
is "T25 (a) con un rango que no resuelve no se saltea ninguna" "" "$(skip_of)"
has "T25 (a) …y lo dice" "${R}.out" "public-ci: no sé qué portables del instalador saltear"

# ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
# T-625 (a) · en un pedido (evento pull_request) corren sólo las portables de lo que toca, con la cola de merge de red;
# en la cola corren como siempre. El banco del pedido corre sólo si el cambio toca lo que lee. Y lo dicen, también en el
# resumen de la ejecución de GitHub (GITHUB_STEP_SUMMARY)
# ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
pr_variant() { # <nombre> <archivo que cambia> — el laboratorio de T25 con el lector de dependencias y la regla del banco
  variant "$1"
  cp "${ROOT}/scripts/ci/suites-for-change.js" "${ROOT}/scripts/ci/suite-deps.js" "${ROOT}/scripts/ci/bench-for-change.js" "${R}/scripts/ci/"
  mkdir -p "${R}/scripts/lib" "${R}/skills/tycon-pipeline/scripts/lib" "${R}/scripts/setup/harness"
  cp "${ROOT}/scripts/lib/skills-dir.js" "${ROOT}/scripts/lib/canonical-path.js" "${ROOT}/scripts/lib/legacy-names.js" "${ROOT}/scripts/lib/clean-git-env.js" "${R}/scripts/lib/"
  cp "${ROOT}/scripts/setup/harness/tycon-home.js" "${R}/scripts/setup/harness/"
  printf '%s\n' 'module.exports = { isValidPattern: () => true, touches: () => false };' > "${R}/skills/tycon-pipeline/scripts/lib/touched-files.js"
  fake_sh "${R}/scripts/tests/inst.test.sh" suite-inst
  printf '%s\n' '{ "groups": { "installer": { "patterns": ["scripts/setup/**"] } }, "suites": { "inst.test.sh": { "group": "installer", "patterns": ["scripts/tests/inst.test.sh"] } } }' > "${R}/scripts/ci/heavy-suites.json"
  # una portable que nombra la biblioteca del cambio (un plan sin ninguna suite el selector lo toma como «corre todo»)
  printf '%s\n' "require('../lib/thing.js'); require('fs').appendFileSync('.calls', 'suite-uses-thing\\n');" > "${R}/scripts/tests/uses-thing.test.js"
  node -e 'const fs = require("fs"); const f = process.argv[1]; const s = JSON.parse(fs.readFileSync(f, "utf8"));
    s.diarias.push({ raiz: "arnes", ruta: "tests/inst.test.sh", requiere: [] }, { raiz: "arnes", ruta: "tests/uses-thing.test.js", requiere: [] });
    fs.writeFileSync(f, JSON.stringify(s, null, 2));' "${R}/scripts/tests/suites.json"
  # la portable de mentira anota también si le dijeron que una parte vacía es verde
  printf '%s\n' 'printf "%s\n" "${TYCON_PORTABLE_EMPTY_OK:-}" > .portable-empty-ok' >> "${R}/scripts/tests/portable-suites.test.sh"
  printf '.portable-empty-ok\n' >> "${R}/.gitignore"
  mkdir -p "${R}/scripts/lib"; printf '%s\n' 'module.exports = 1;' > "${R}/scripts/lib/thing.js"
  commit_all "el selector"
  mkdir -p "$(dirname "${R}/$2")"; echo "// cambio" >> "${R}/$2"; commit_all "el cambio"
}
pr_run() { # <evento> <parte> <args…> — con el resumen de GitHub en ${R}.summary
  local ev="$1" part="$2"; shift 2
  : > "${R}.summary"
  export TYCON_PUBLIC_CI_PART="${part}" GITHUB_STEP_SUMMARY="${R}.summary"; CI_EVENT="${ev}" run_ci "$@"; unset TYCON_PUBLIC_CI_PART GITHUB_STEP_SUMMARY
}
pr_variant pr-lib scripts/lib/thing.js; pr_run pull_request suites-1-of-1 --range 'HEAD~1...HEAD'
is "T-625 (a) en un pedido que no toca lo que usan las portables, se saltean (la del instalador también)" \
  "tests/inst.test.sh tests/portable.test.js" "$(skip_of | tr ',' '\n' | LC_ALL=C sort | tr '\n' ' ' | sed 's/ $//')"
is "T-625 (a) …le dice a las portables que una parte vacía es verde" "1" "$(cat "${R}/.portable-empty-ok" 2>/dev/null)"
is "T-625 (a) …y la parte sale 0" 0 "${RC}"
has "T-625 (a) …y lo dice" "${R}.out" "public-ci: en un pedido corren sólo las portables de lo que toca: 2 quedan para la cola de merge, que las corre antes de main (las del instalador que el cambio no toca, el banco nocturno, como siempre)"
has "T-625 (a) …también en el resumen de la ejecución" "${R}.summary" "### suites-1-of-1: qué corrió en este pedido"
has "T-625 (a) …con las que no corrieron" "${R}.summary" "- tests/portable.test.js"
pr_variant pr-self scripts/tests/portable.test.js; pr_run pull_request suites-1-of-1 --range 'HEAD~1...HEAD'
is "T-625 (a) un pedido que toca la suite la corre; las que no toca, no" \
  "tests/inst.test.sh tests/uses-thing.test.js" "$(skip_of | tr ',' '\n' | LC_ALL=C sort | tr '\n' ' ' | sed 's/ $//')"
pr_variant pr-queue scripts/lib/thing.js; pr_run merge_group suites-1-of-1 --range 'HEAD~1...HEAD'
is "T-625 (a) en la cola de merge no se elige por el pedido: como siempre (sólo el instalador que no toca)" "tests/inst.test.sh" "$(skip_of)"
is "T-625 (a) …y una parte vacía no es verde" "" "$(cat "${R}/.portable-empty-ok" 2>/dev/null)"
lacks "T-625 (a) …y no dice que lo corre la cola" "${R}.out" "quedan para la cola de merge"
is "T-625 (a) …ni escribe en el resumen" "" "$(cat "${R}.summary")"
pr_variant pr-norange scripts/lib/thing.js; pr_run pull_request suites-1-of-1
is "T-625 (a) en un pedido sin --range no se saltea ninguna" "" "$(skip_of)"
pr_variant pr-selector scripts/ci/suites-for-change.js; pr_run pull_request suites-1-of-1 --range 'HEAD~1...HEAD'
is "T-625 (a) un pedido que toca cómo se eligen las suites corre todas" "" "$(skip_of)"
has "T-625 (a) …y lo dice" "${R}.out" "public-ci: el pedido toca lo que usan todas las portables (o cómo se eligen): corren todas"
pr_variant pr-runner scripts/ci/suites-shard.js; pr_run pull_request suites-1-of-1 --range 'HEAD~1...HEAD'
is "T-625 (a) un pedido que toca cómo corren las portables corre todas" "" "$(skip_of)"
has "T-625 (a) …y lo dice" "${R}.out" "public-ci: el pedido toca cómo corren las portables (scripts/ci/suites-shard.js): corren todas"
# un renombrado lista los dos nombres: la suite que cargaba el viejo corre
pr_variant pr-rename guides/x.md; ( cd "${R}" && lab_git mv scripts/lib/thing.js scripts/lib/thing2.js ) > /dev/null 2>&1; commit_all "el renombrado"
pr_run pull_request suites-1-of-1 --range 'HEAD~1...HEAD'
is "T-625 (a) un pedido que renombra un archivo corre la suite que nombraba el nombre viejo" \
  "tests/inst.test.sh tests/portable.test.js" "$(skip_of | tr ',' '\n' | LC_ALL=C sort | tr '\n' ' ' | sed 's/ $//')"
pr_variant pr-badrange scripts/lib/thing.js; pr_run pull_request suites-1-of-1 --range 'no-existe...HEAD'
is "T-625 (a) con un rango que no resuelve no se saltea ninguna" "" "$(skip_of)"
has "T-625 (a) …y lo dice" "${R}.out" "public-ci: no sé qué portables toca el pedido"
# el banco: en un pedido que sólo toca suites no corre; con código, sí; en la cola, siempre
pr_variant pr-bench-tests scripts/tests/portable.test.js; pr_run pull_request controls-bench --range 'HEAD~1...HEAD'
lacks "T-625 (a) un pedido que sólo toca suites no corre el banco" "${R}/.calls" "controls-bench "
is "T-625 (a) …y la parte sale 0" 0 "${RC}"
has "T-625 (a) …y lo dice" "${R}.out" "controls-bench: el pedido no toca lo que lee el banco: en el pedido no corre, lo mide la cola"
has "T-625 (a) …también en el resumen" "${R}.summary" "El banco de controles no corre acá"
pr_variant pr-bench-lib scripts/lib/thing.js; pr_run pull_request controls-bench --range 'HEAD~1...HEAD'
has "T-625 (a) un pedido que toca código corre el banco" "${R}/.calls" "controls-bench --tool both --baseline check --json"
pr_variant pr-bench-queue scripts/tests/portable.test.js; pr_run merge_group controls-bench --range 'HEAD~1...HEAD'
has "T-625 (a) en la cola el banco corre siempre" "${R}/.calls" "controls-bench --tool both --baseline check --json"

# ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
# T26 · la parte installer-floor con --range: un cambio que no toca la instalación la saltea en verde; uno que la toca
# la corre; sin poder saber qué tocó, corre
# ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
floor_run() { export TYCON_PUBLIC_CI_PART=installer-floor; run_ci "$@"; unset TYCON_PUBLIC_CI_PART; }
installer_variant floor-docs guides/x.md; floor_run --range 'HEAD~1...HEAD'
is "T26 un cambio que no toca la instalación sale 0" 0 "${RC}"
has "T26 …y lo dice" "${R}.out" "public-ci: no toca la instalación: salteado"
lacks "T26 …sin correr las portables" "${R}/.calls" "portable-suites"
installer_variant floor-setup scripts/setup/a.sh; floor_run --range 'HEAD~1...HEAD'
is "T26 un cambio en la instalación corre las portables del piso" "portable-suites" "$(steps_of "${R}.out")"
lacks "T26 …sin decir que se salteó" "${R}.out" "salteado"
installer_variant floor-badrange guides/x.md; floor_run --range 'no-existe...HEAD'
is "T26 sin poder saber qué tocó el cambio corre las portables del piso" "portable-suites" "$(steps_of "${R}.out")"
has "T26 …y dice por qué" "${R}.out" "public-ci: no sé si el cambio toca la instalación"

# ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
# T24 (b) · portable-suites.test.sh con una parte (TYCON_PORTABLE_SHARD), sobre un repo de mentira: siete portables
#           (una pesada y una mediana según el juego `pr`) y una que pide engram
# ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
PS="${T}/portables"; mkdir -p "${PS}/scripts/tests" "${PS}/scripts/ci" "${PS}/scripts/lib"
# la pieza que le da a cada suite su carpeta temporal: sin ella el corredor no corre ninguna
cp "${ROOT}/scripts/lib/lab-home.js" "${PS}/scripts/lib/lab-home.js"
cp "${ROOT}/scripts/tests/portable-suites.test.sh" "${PS}/scripts/tests/portable-suites.test.sh"
cp "${ROOT}/scripts/ci/suites-shard.js" "${PS}/scripts/ci/suites-shard.js"
cp "${ROOT}/scripts/lib/git-bash.js" "${PS}/scripts/lib/git-bash.js"   # en Windows el corredor busca con ella el bash de Git
printf '%s\n' '{ "default": 1, "weights": {}, "github": { "default": 1, "weights": { "heavy.test.sh": 50, "mid.test.sh": 20 } } }' > "${PS}/scripts/ci/suites-weights.json"
for s in a b c heavy d mid e other; do printf '%s\n' "echo ${s} >> \"\${PWD}/.ran\"" > "${PS}/scripts/tests/${s}.test.sh"; done
# `a` es una portable que usa herramientas comunes del sistema: tiene que encontrarlas, y no ver ninguna del vocabulario
# (el PATH de quien llama trae un engram de mentira). Anota lo que le falta y lo que le sobra en .tools
printf '%s\n' 'faltan=""; for t in git sed awk; do command -v "$t" >/dev/null 2>&1 || faltan="${faltan} $t"; done' \
  'sobran=""; for t in az engram codegraph codex claude; do command -v "$t" >/dev/null 2>&1 && sobran="${sobran} $t"; done' \
  'echo "faltan=${faltan# } sobran=${sobran# }" > "${PWD}/.tools"' \
  '[ -z "${faltan}${sobran}" ] || exit 1' 'echo a >> "${PWD}/.ran"' > "${PS}/scripts/tests/a.test.sh"
node -e 'const names = ["a", "b", "c", "heavy", "d", "mid", "e"];
  const diarias = names.map((n) => ({ raiz: "arnes", ruta: `tests/${n}.test.sh`, requiere: [] }));
  diarias.push({ raiz: "arnes", ruta: "tests/other.test.sh", requiere: ["engram"] });
  require("fs").writeFileSync(process.argv[1], JSON.stringify({ diarias, semanales: [] }, null, 2));' "${PS}/scripts/tests/suites.json"
# El PATH del corredor: los programas que usa, las herramientas comunes del sistema que usa una portable (git, sed, awk
# y las de siempre) y la carpeta con el engram de mentira, que el corredor tiene que dejar afuera. Con el PATH entero de
# quien llama (o con /usr/bin entero) cada llamada arma un enlace por programa, cientos o miles de `ln`, y las trece
# llamadas de acá se vuelven casi todo el tiempo de la suite.
# En Windows va el PATH de quien llama: ahí el corredor no arma enlaces, y un programa suelto pierde sus bibliotecas.
PS_BIN="${T}/portables-bin"; mkdir -p "${PS_BIN}"; PS_PATH="${PS_BIN}:${T}/fakebin"
if [ "${WIN}" -eq 1 ]; then PS_PATH="${T}/fakebin:${PATH}"; else
for tool in bash node mktemp dirname uname rm mkdir ln find sed sort cmp diff grep head tr ps; do
  tool_path="$(command -v "${tool}")"
  case "${tool_path}" in /*) ln -s "${tool_path}" "${PS_BIN}/${tool}" ;; *) no "T24 (b) no encuentro ${tool} en el PATH para el corredor de las portables" ;; esac
done
# Las herramientas comunes, una lista fija. Si una suite portable de acá necesita otra herramienta, la prueba da rojo a
# la vista (no la encuentra) y la herramienta se suma a esta lista.
for tool in sh git awk cat cut wc ls cp mv touch date sleep env xargs tee printf test basename tail uniq kill chmod readlink realpath perl python3 tar gzip; do
  tool_path="$(command -v "${tool}")"
  case "${tool_path}" in /*) ln -s "${tool_path}" "${PS_BIN}/${tool}" ;; esac
done
fi
# run_ps <parte> → corre la prueba real sobre el repo de mentira, de a una suite (el orden se puede medir); salida en
# ${PS}.out, lo que corrió en ${PS}.ran (en el orden en que arrancó) y el exit en RC
run_ps() {
  rm -f "${PS}/.ran"
  ( cd "${PS}" && env PATH="${PS_PATH}" TYCON_PORTABLE_SHARD="$1" TYCON_PORTABLE_SKIP="${PS_SKIP:-}" TYCON_PORTABLE_EMPTY_OK="${PS_EMPTY_OK:-}" \
      TYCON_COVERAGE_OUT="${PS_COV:-}" TYCON_PORTABLE_PARALLEL=1 bash scripts/tests/portable-suites.test.sh < /dev/null ) > "${PS}.out" 2>&1; RC=$?
  cp "${PS}/.ran" "${PS}.ran" 2>/dev/null || : > "${PS}.ran"
}
ALL_RAN=""; EMPTY_PART=""; PART_RC=""
for i in 1 2 3; do
  run_ps "${i}/3"; PART_RC="${PART_RC}${RC}"
  [ -s "${PS}.ran" ] || EMPTY_PART="${EMPTY_PART} ${i}"
  ALL_RAN="${ALL_RAN}$(cat "${PS}.ran")"$'\n'
  if grep -qx heavy "${PS}.ran"; then is "T24 (b) en su parte, la pesada arranca primero" "heavy" "$(head -n 1 "${PS}.ran")"; fi
  if grep -qx mid "${PS}.ran"; then is "T24 (b) en su parte, la mediana arranca primero" "mid" "$(head -n 1 "${PS}.ran")"; fi
done
is "T24 (b) las tres partes salen 0" "000" "${PART_RC}"
is "T24 (b) ninguna parte queda sin suites" "" "${EMPTY_PART}"
is "T24 (b) las tres partes juntas son las siete portables, cada una una sola vez, y nunca la que pide engram" \
  "a b c d e heavy mid" "$(printf '%s' "${ALL_RAN}" | grep -v '^$' | LC_ALL=C sort | tr '\n' ' ' | sed 's/ $//')"
has "T24 (b) cada parte dice cuál es y cuántas le tocaron" "${PS}.out" "suites-portables: parte 3 de 3 (repartidas por peso con scripts/ci/suites-shard.js, juego github): "
rm -f "${PS}/.tools"; run_ps ""
is "T24 (b) sin parte corren las siete" "a b c d e heavy mid" "$(LC_ALL=C sort "${PS}.ran" | tr '\n' ' ' | sed 's/ $//')"
is "T24 (b) una portable encuentra git, sed y awk, y ninguna herramienta del vocabulario" "faltan= sobran=" "$(cat "${PS}/.tools" 2>/dev/null)"
for bad in 4/3 0/3 x 1/3x; do
  run_ps "${bad}"
  if [ "${RC}" -eq 1 ] && grep -qF "TYCON_PORTABLE_SHARD=${bad} no es una parte" "${PS}.out" && [ ! -s "${PS}.ran" ]; then ok "T24 (b) TYCON_PORTABLE_SHARD=${bad} es rojo sin correr ninguna"
  else no "T24 (b) TYCON_PORTABLE_SHARD=${bad} esperaba exit 1 sin correr ninguna, y dio exit ${RC}: $(tail -n 2 "${PS}.out" | tr '\n' ' ')"; fi
done
run_ps "8/8"
if [ "${RC}" -eq 1 ] && grep -qF "no le tocó ninguna portable" "${PS}.out"; then ok "T24 (b) una parte sin ninguna suite es rojo (cero no es verde)"
else no "T24 (b) la parte 8 de 8 con siete portables esperaba exit 1 «no le tocó ninguna», y dio exit ${RC}: $(tail -n 2 "${PS}.out" | tr '\n' ' ')"; fi
rm -f "${PS}/scripts/ci/suites-shard.js"; run_ps "1/3"
if [ "${RC}" -eq 1 ] && grep -qF "no pude repartir las portables para la parte 1 de 3" "${PS}.out" && [ ! -s "${PS}.ran" ]; then ok "T24 (b) sin el repartidor es rojo, no «todas» ni «ninguna» en silencio"
else no "T24 (b) sin suites-shard.js esperaba exit 1 «no pude repartir», y dio exit ${RC}: $(tail -n 2 "${PS}.out" | tr '\n' ' ')"; fi
cp "${ROOT}/scripts/ci/suites-shard.js" "${PS}/scripts/ci/suites-shard.js"
# T25 (b) · TYCON_PORTABLE_SKIP: las que el cambio no toca no corren y se nombran; un nombre que no es portable no saltea nada
PS_SKIP="tests/heavy.test.sh,tests/mid.test.sh" run_ps ""
is "T25 (b) con TYCON_PORTABLE_SKIP no corren las salteadas" "a b c d e" "$(LC_ALL=C sort "${PS}.ran" | tr '\n' ' ' | sed 's/ $//')"
is "T25 (b) …y sale 0" 0 "${RC}"
has "T25 (b) …y las nombra" "${PS}.out" "suites-portables: salteo 2 que el cambio no toca (las corre el banco nocturno): tests/heavy.test.sh, tests/mid.test.sh"
PS_SKIP="tests/heavy.test.sh" run_ps "1/2"; FIRST="$(cat "${PS}.ran")"; PS_SKIP="tests/heavy.test.sh" run_ps "2/2"
is "T25 (b) con partes, las dos juntas son las seis que quedan" "a b c d e mid" "$(printf '%s\n%s\n' "${FIRST}" "$(cat "${PS}.ran")" | grep -v '^$' | LC_ALL=C sort | tr '\n' ' ' | sed 's/ $//')"
PS_SKIP="tests/no-existe.test.sh,tests/other.test.sh" run_ps ""
is "T25 (b) un nombre que no es una portable no saltea nada" "a b c d e heavy mid" "$(LC_ALL=C sort "${PS}.ran" | tr '\n' ' ' | sed 's/ $//')"
# T-625 (b) · en un pedido (TYCON_PORTABLE_EMPTY_OK=1, lo pasa public-ci) una parte a la que no le queda ninguna de lo
# que toca el pedido sale verde y lo dice; sin la variable, o sin ninguna salteada, una parte vacía sigue siendo rojo
PS_SKIP625="tests/a.test.sh,tests/b.test.sh,tests/c.test.sh,tests/d.test.sh,tests/e.test.sh,tests/heavy.test.sh"
PS_SKIP="${PS_SKIP625}" PS_EMPTY_OK=1 run_ps "1/2"; FIRST="$(cat "${PS}.ran")"; FIRST_RC="${RC}"
has "T-625 (b) en un pedido, lo salteado lo corre la cola de merge" "${PS}.out" "suites-portables: salteo 6 que el cambio no toca (las corre la cola de merge): "
PS_SKIP="${PS_SKIP625}" PS_EMPTY_OK=1 run_ps "2/2"
is "T-625 (b) en un pedido, las dos partes salen 0 aunque a una no le quede ninguna" "00" "${FIRST_RC}${RC}"
is "T-625 (b) …y entre las dos corre sólo la que queda" "mid" "$(printf '%s\n%s\n' "${FIRST}" "$(cat "${PS}.ran")" | grep -v '^$' | tr '\n' ' ' | sed 's/ $//')"
has "T-625 (b) …y la vacía lo dice" "${PS}.out" "no le queda ninguna portable de este pedido: no corre nada (la cola de merge corre todas)"
PS_SKIP="${PS_SKIP625}" run_ps "2/2"
if [ "${RC}" -eq 1 ] && grep -qF "no le tocó ninguna portable" "${PS}.out"; then ok "T-625 (b) sin TYCON_PORTABLE_EMPTY_OK una parte vacía sigue siendo rojo"
else no "T-625 (b) sin TYCON_PORTABLE_EMPTY_OK esperaba exit 1 «no le tocó ninguna», y dio exit ${RC}: $(tail -n 2 "${PS}.out" | tr '\n' ' ')"; fi
PS_EMPTY_OK=1 run_ps "8/8"
if [ "${RC}" -eq 1 ] && grep -qF "no le tocó ninguna portable" "${PS}.out"; then ok "T-625 (b) con la variable pero sin ninguna salteada, una parte vacía sigue siendo rojo"
else no "T-625 (b) con TYCON_PORTABLE_EMPTY_OK=1 y sin salteo esperaba exit 1 «no le tocó ninguna», y dio exit ${RC}: $(tail -n 2 "${PS}.out" | tr '\n' ' ')"; fi
PS_SKIP="${PS_SKIP625},tests/mid.test.sh" PS_EMPTY_OK=1 run_ps ""
if [ "${RC}" -eq 1 ] && grep -qF "salteadas todas, no queda ninguna portable: cero no es verde" "${PS}.out" && [ ! -s "${PS}.ran" ]; then ok "T-625 (b) saltear todas es rojo, también en un pedido"
else no "T-625 (b) con todas salteadas esperaba exit 1 «salteadas todas», y dio exit ${RC}: $(tail -n 2 "${PS}.out" | tr '\n' ' ')"; fi
PS_SKIP="${PS_SKIP625}" PS_EMPTY_OK=1 PS_COV="${T}/cov-pedido.lcov" run_ps "1/2"
has "T-625 (b) en un pedido con salteo no mide la cobertura (una parcial se leería como una caída)" "${PS}.out" "suites-portables: no mido la cobertura: en este pedido corren sólo las suites de lo que toca"
is "T-625 (b) …y no deja archivo de cobertura" "no" "$([ -e "${T}/cov-pedido.lcov" ] && echo si || echo no)"
# en un pedido con salteo deja la marca de «no medida a propósito», que distingue este caso de una parte que debía medir y no dejó nada
is "T-625 (b) …y deja la marca de cobertura no medida a propósito" "si" "$([ -s "${T}/cov-pedido.lcov.no-medida" ] && echo si || echo no)"
# el paso del ci.yml que junta la cobertura de las partes, corrido tal cual: con alguna marca no sube nada (ni lo medido
# por otra parte), sin marca ni medición lo advierte, con medición arma el XML, y si el conversor falla no sube nada
COV_STEP="${T}/cov-step.sh"
awk '/set -- "\$\{RUNNER_TEMP\}"\/coverage/{f=1} f{sub(/^          /, ""); print} /echo "xml=no"/{exit}' "${ROOT}/.github/workflows/ci.yml" > "${COV_STEP}"
cov_case() {
  local d="${T}/cov-$1"
  mkdir -p "${d}/coverage" "${d}/wd/scripts/ci"
  : > "${d}/out"
  cp "${ROOT}/scripts/ci/lcov-to-xml.js" "${d}/wd/scripts/ci/"
  case "$1" in
    lcov) printf 'SF:%s/scripts/lib/x.js\nDA:1,1\nend_of_record\n' "${d}/wd" > "${d}/coverage/suites-1-of-5.lcov" ;;
    marker) echo x > "${d}/coverage/suites-1-of-5.lcov.no-medida" ;;
    mixed) printf 'SF:%s/scripts/lib/x.js\nDA:1,1\nend_of_record\n' "${d}/wd" > "${d}/coverage/suites-1-of-5.lcov"; echo x > "${d}/coverage/suites-2-of-5.lcov.no-medida" ;;
    broken) echo x > "${d}/coverage/suites-1-of-5.lcov"; printf '#!/bin/sh\nexit 1\n' > "${d}/wd/scripts/ci/lcov-to-xml.js" ;;
  esac
  ( cd "${d}/wd" && RUNNER_TEMP="${d}" GITHUB_OUTPUT="${d}/out" bash -e "${COV_STEP}" > "${d}/log" 2>&1 )
  echo "rc=$? $(cat "${d}/out") xml=$([ -f "${d}/wd/coverage.xml" ] && echo si || echo no) $(grep -o '^::[a-z]*::' "${d}/log" | head -n 1)"
}
if [ -s "${COV_STEP}" ]; then
  is "cobertura del pedido: el paso con la medición de las partes arma el XML" "rc=0 xml=si xml=si " "$(cov_case lcov)"
  is "cobertura del pedido: …con la marca de no medida avisa y no sube nada" "rc=0 xml=no xml=no ::notice::" "$(cov_case marker)"
  is "cobertura del pedido: …con una marca y otra parte medida tampoco sube la parcial" "rc=0 xml=no xml=no ::notice::" "$(cov_case mixed)"
  is "cobertura del pedido: …sin marca ni medición lo advierte" "rc=0 xml=no xml=no ::warning::" "$(cov_case none)"
  is "cobertura del pedido: …si el conversor falla lo advierte y no sube nada" "rc=0 xml=no xml=no ::warning::" "$(cov_case broken)"
else
  no "cobertura del pedido: no encontré el paso de cobertura en .github/workflows/ci.yml (set -- \"\${RUNNER_TEMP}\"/coverage/*.lcov … echo \"xml=no\")"
fi

# el entorno de git de quien llama: toda la suite corre con GIT_DIR, GIT_INDEX_FILE, GIT_WORK_TREE y GIT_COMMON_DIR
# apuntando al repo de afuera (ver la cabecera). El guion mira siempre el repo de --root, y el de afuera queda como estaba.
lacks "T21 con GIT_DIR y compañía de otro repo el guion revisa el de --root, no el de quien llama" "${T}/green.ci/1-node-check.log" "broken-in-the-outer-repo.js"
is "T21 el repo de quien llama queda idéntico después de toda la suite (mismo commit, mismas ramas, mismo índice)" "${OUTER_BEFORE}" "$(outer_state)"

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════
# T22 · PublicCi_Workflow_Seguro — el `ci.yml` real pasa el control; cada copia alterada es roja nombrando su regla
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════
CI_YML="${ROOT}/.github/workflows/ci.yml"
if [ ! -f "${CI_YML}" ]; then
  no "T22 no hay ci.yml: falta .github/workflows/ci.yml"
else
  node "${CHECK}" "${CI_YML}" > "${T}/check.out" 2>&1; RC=$?
  if [ "${RC}" -eq 0 ]; then ok "T22 el ci.yml real pasa el control (.github/workflows/ci.yml)"
  else no "T22 el ci.yml real NO pasa el control (.github/workflows/ci.yml, exit ${RC}): $(tr '\n' ' ' < "${T}/check.out")"; fi
  mkdir -p "${T}/alt"
  # altered <nombre> <reglas esperadas, separadas por espacio: ésas y ninguna más> <cuerpo JS: recibe `t` (el texto) y devuelve el alterado>
  altered() {
    local name="$1" want="$2" body="$3" got file="${T}/alt/${1//[:|]/-}"   # Windows no acepta «:» ni «|» en un nombre
    # shellcheck disable=SC2086
    want="$(printf '%s\n' ${want} | LC_ALL=C sort | tr '\n' ' ' | sed 's/ $//')"
    node -e 'const fs = require("fs"); const [src, dst, body] = process.argv.slice(1); const t = fs.readFileSync(src, "utf8");
      const out = new Function("t", body)(t); if (typeof out !== "string" || out === t) process.exit(3); fs.writeFileSync(dst, out);' \
      "${CI_YML}" "${file}.yml" "${body}" 2> "${file}.err" \
      || { no "T22 (${name}) la alteración no cambió nada: el ci.yml ya no tiene lo que esta prueba altera ($(tr '\n' ' ' < "${file}.err"))"; return; }
    node "${CHECK}" "${file}.yml" > "${file}.out" 2>&1; RC=$?
    got="$(sed -n 's/^❌ check-public-workflow: \([a-z-]*\) — .*$/\1/p' "${file}.out" | LC_ALL=C sort | tr '\n' ' ' | sed 's/ $//')"
    if [ "${RC}" -eq 1 ] && [ "${got}" = "${want}" ]; then ok "T22 (${name}) es rojo nombrando su regla: ${want}"
    else no "T22 (${name}) esperaba exit 1 con «${want}» y dio exit ${RC} con «${got}»: $(tr '\n' ' ' < "${file}.out")"; fi
  }
  # still_green <nombre> <cuerpo JS> → un cambio que no toca la seguridad deja el veredicto en verde
  still_green() {
    local name="$1" body="$2" file="${T}/alt/${1//[:|]/-}"
    node -e 'const fs = require("fs"); const [src, dst, body] = process.argv.slice(1); const t = fs.readFileSync(src, "utf8");
      const out = new Function("t", body)(t); if (typeof out !== "string" || out === t) process.exit(3); fs.writeFileSync(dst, out);' \
      "${CI_YML}" "${file}.yml" "${body}" 2> "${file}.err" \
      || { no "T22 (${name}) la alteración no cambió nada ($(tr '\n' ' ' < "${file}.err"))"; return; }
    node "${CHECK}" "${file}.yml" > "${file}.out" 2>&1; RC=$?
    if [ "${RC}" -eq 0 ]; then ok "T22 (${name}) sigue verde"
    else no "T22 (${name}) esperaba exit 0 y dio exit ${RC}: $(tr '\n' ' ' < "${file}.out")"; fi
  }
  # Cuándo corre cada trabajo no lo mira el control: se mira acá, en el ci.yml real. El push a main que hace la cola al
  # entrar un pedido no corre nada (la cola ya probó ese commit), y sólo ése: cualquier otro push a main —el merge directo de
  # un administrador— corre entero. En un pedido en borrador no corre nada más que el veredicto, que sale rojo.
  # 🔴 Falla con: un job que corre también en borrador, o uno que se saltea en la cola o en un push de una persona
  when_of() { sed -n "/^  $1:\$/,/^  [^ #]/s/^    if: //p" "${CI_YML}"; }   # sólo dentro de ese trabajo
  is "T22 (cuándo corre) la matriz: no en borrador ni en el push de la cola" \
    "github.event.pull_request.draft != true && (github.event_name != 'push' || github.actor != 'github-merge-queue[bot]')" "$(when_of checks)"
  is "T22 (cuándo corre) el piso del instalador: no en un pedido ni en el push de la cola" \
    "github.event_name != 'pull_request' && (github.event_name != 'push' || github.actor != 'github-merge-queue[bot]')" "$(when_of installer-floor)"
  is "T22 (cuándo corre) Windows en cada pedido: como la matriz" "$(when_of checks)" "$(when_of windows-pr)"
  is "T22 (cuándo corre) el ensayo de Windows: como el piso del instalador" "$(when_of installer-floor)" "$(when_of windows)"
  is "T22 (cuándo corre) el banco en Windows: como el piso del instalador" "$(when_of installer-floor)" "$(when_of windows-bench)"
  # las de los disparadores, los secretos, las acciones y los permisos
  altered "con pull_request_target" "pull-request-target triggers" 'return t.replace(/^  pull_request:/m, "  pull_request_target:");'
  altered "con secrets." "base-controls secrets" 'return t.replace(/^(\s*)TYCON_PUBLIC_CI_OUT:.*$/m, (l, s) => l + "\n" + s + "TOKEN: ${{ secrets.GITHUB_TOKEN }}");'
  # tocar la primera descarga de `checks` rompe además la copia a la letra de sus cinco pasos (T-2416): por eso las otras reglas
  altered "con un uses por tag" "aggregate-job fast-path uses-by-sha" 'return t.replace(/actions\/checkout@[0-9a-f]{40} # v[0-9.]+/, "actions/checkout@v7");'
  altered "sin permissions" "permissions" 'return t.replace(/^permissions:\n  contents: read\n/m, "");'
  altered "sin el job public-ci" "aggregate-job fast-path" 'return t.replace(/^  public-ci:\n(?:(?:    .*)?\n)*/m, "");'
  # las otras formas de romper las de arriba
  altered "con un disparador de más" "triggers" 'return t.replace(/^  pull_request:/m, "  workflow_dispatch:\n  pull_request:");'
  altered "con push a cualquier rama" "triggers" 'return t.replace(/^    branches: \[main\]\n/m, "");'
  altered "con push también a otra rama" "triggers" 'return t.replace(/^    branches: \[main\]$/m, "    branches: [main, next]");'
  altered "con push también a los tags" "triggers" 'return t.replace(/^(    branches: \[main\])$/m, "$1\n    tags: [v1]");'
  altered "sin la cola de merge" "triggers" 'return t.replace(/^  merge_group:\n/m, "");'
  altered "con el token por otro nombre" "base-controls secrets" 'return t.replace(/^(\s*)TYCON_PUBLIC_CI_OUT:.*$/m, (l, s) => l + "\n" + s + "TOKEN: ${{ github.token }}");'
  altered "con un uses por sha sin el tag" "uses-by-sha" 'return t.replace(/(actions\/setup-node@[0-9a-f]{40}) # v[0-9.]+/, "$1");'
  altered "con un uses por sha corto" "uses-by-sha" 'return t.replace(/(actions\/setup-node@[0-9a-f]{12})[0-9a-f]{28}/, "$1");'
  altered "con permisos de escritura" "permissions" 'return t.replace(/^  contents: read$/m, "  contents: write");'
  altered "con permisos propios en un job" "permissions" 'return t.replace(/^(  installer-floor:)$/m, "$1\n    permissions:\n      contents: write");'
  # el piso del instalador: el job installer-floor instala Node 22, una vez y sólo ahí
  still_green "el piso del instalador con otro Node" 'return t.replace(/node-version: 22$/m, "node-version: 20");'
  # T-1886: instalar el de la matriz es instalar «la última 24.x», no el Node fijo del arnés
  altered "el chequeo final no espera al piso del instalador" "aggregate-job" 'return t.replace("needs: [checks, installer-floor, windows, windows-pr, windows-bench]", "needs: [checks, windows, windows-pr, windows-bench]");'
  altered "el chequeo final no espera a checks" "aggregate-job" 'return t.replace("needs: [checks, installer-floor, windows, windows-pr, windows-bench]", "needs: [installer-floor, windows, windows-pr, windows-bench]");'
  altered "el chequeo final no espera a Windows en cada pedido" "aggregate-job" 'return t.replace("needs: [checks, installer-floor, windows, windows-pr, windows-bench]", "needs: [checks, installer-floor, windows, windows-bench]");'
  altered "el chequeo final no espera al ensayo de Windows" "aggregate-job" 'return t.replace("needs: [checks, installer-floor, windows, windows-pr, windows-bench]", "needs: [checks, installer-floor, windows-pr, windows-bench]");'
  altered "el chequeo final no espera al banco en Windows" "aggregate-job" 'return t.replace("needs: [checks, installer-floor, windows, windows-pr, windows-bench]", "needs: [checks, installer-floor, windows, windows-pr]");'
  altered "una parte fija fuera del piso del instalador" "base-controls" 'return t.replace(/TYCON_PUBLIC_CI_PART: \$\{\{ matrix\.part \}\}/, "TYCON_PUBLIC_CI_PART: installer-floor");'
  altered "sin --range en el pull request" "base-controls" 'return t.replace(/ --range "[^"]*"/g, "");'
  altered "sin mirar el pedido en el paso que elige el rango" "base-controls" 'return t.replace("if [ \"${GITHUB_EVENT_NAME}\" = \"pull_request\" ] || [", "if [");'
  altered "sin --range en la cola de merge" "base-controls" 'return t.replace(/ \|\| \[ "\$\{GITHUB_EVENT_NAME\}" = "merge_group" \]/, "");'
  altered "con la cola comparando contra su propia rama" "base-controls" 'return t.replace("github.base_ref || github.event.merge_group.base_ref", "github.base_ref || github.ref");'
  altered "con la rama base de la cola sin sacarle el prefijo refs-heads" "base-controls" 'return t.replace("${BASE_REF#refs/heads/}", "${BASE_REF}");'
  altered "clase 5: un filtro bajo merge_group" "triggers" 'return t.replace(/^  merge_group:$/m, "  merge_group:\n    types: [destroyed]");'
  altered "sin --clean-machine en una llamada" "base-controls" 'return t.replace(/(public-ci\.sh) --clean-machine$/m, "$1");'
  altered "con el job public-ci sin if always" "aggregate-job" 'return t.replace(/^    if: always\(\) && .*\n/m, "");'
  altered "con el job public-ci que no espera a los demás" "aggregate-job" 'return t.replace("    needs: [checks, installer-floor, windows, windows-pr, windows-bench]\n", "");'
  altered "con el job public-ci con otro nombre visible" "aggregate-job" 'return t.replace(/^  public-ci:\n/m, "  public-ci:\n    name: all green\n");'
  altered "con el job public-ci que no mira los resultados" "aggregate-job" 'return t.replace(/needs\.\*\.result/, "needs.*.outputs");'
  altered "con un job que deja pasar su rojo" "plain-form" 'return t.replace(/^(    runs-on: .*)$/m, "$1\n    continue-on-error: true");'
  # la cobertura de código (T-588): `continue-on-error` sólo en sus pasos, y el permiso de subirla sólo en coverage-main
  altered "el veredicto deja pasar su rojo" "aggregate-job" 'return t.replace(/^(      - name: Todos los jobs terminaron bien)$/m, "$1\n        continue-on-error: true");'
  # T-2416: la descarga del código se repite hasta tres veces; los dos primeros intentos son los únicos pasos que pueden
  # fallar sin rojo, y sólo con sus cinco pasos copiados a la letra
  altered "el tercer intento de bajar el código deja pasar su rojo" "aggregate-job fast-path" 'return t.replace(/^(        if: steps\.code-2\.outcome == \x27failure\x27\n)(        timeout-minutes: 3)$/m, "$1        continue-on-error: true\n$2");'
  altered "el tercer intento deja pasar su rojo donde no se hereda nada" "aggregate-job" 'return t.replace(/^(  installer-floor:\n(?:.*\n)*?        if: steps\.code-2\.outcome == \x27failure\x27\n)(        timeout-minutes: 3)$/m, "$1        continue-on-error: true\n$2");'
  altered "la descarga se repite en la misma carpeta" "aggregate-job fast-path" 'return t.replace(/^          mv "\$\{GITHUB_WORKSPACE\}" .*\n/m, "");'
  altered "el paso de la carpeta nueva corre algo más" "aggregate-job fast-path" 'return t.replace(/^(          mkdir "\$\{GITHUB_WORKSPACE\}")$/m, "$1\n          true");'
  altered "una descarga suelta que deja pasar su rojo" "aggregate-job" 'return t.replace(/^(  installer-floor:\n(?:.*\n)*?)        id: code-1\n/m, "$1");'
  altered "otro paso deja pasar su rojo, con la descarga en su lugar" "aggregate-job" 'return t.replace(/^(      - uses: actions\/setup-node@.*)$/m, "$1\n        continue-on-error: true");'
  altered "las suites dejan pasar su rojo" "aggregate-job base-controls" 'return t.replace(/^(      - name: Los pasos de la CI pública que le tocan a esta parte)$/m, "$1\n        continue-on-error: true");'
  altered "subir la cobertura desde otro trabajo" "permissions" 'return t.replace(/^(  installer-floor:)$/m, "$1\n    permissions:\n      contents: read\n      code-quality: write");'
  altered "coverage-main con un permiso de más" "permissions" 'return t.replace(/^(      code-quality: write)$/m, "$1\n      pull-requests: write");'
  altered "coverage-main escribiendo el repo" "permissions" 'return t.replace(/^      contents: read\n(      code-quality: write)$/m, "      contents: write\n$1");'
  # T-2091: ningún trabajo de un pedido escribe nada. public-ci (el que corre con el checkout del pedido) con el permiso
  # de subir, o coverage-xml (el que corre el conversor) con él, son rojos
  altered "public-ci con el permiso de subir la cobertura @ficha-T-2091" "aggregate-job permissions" 'return t.replace(/^(      checks: read)$/m, "$1\n      code-quality: write");'
  altered "public-ci escribiendo el repo @ficha-T-2091" "aggregate-job permissions" 'return t.replace(/^(  public-ci:\n(?:.*\n)*?)      contents: read\n/m, "$1      contents: write\n");'
  # T-597: el XML lo arma coverage-xml, de sólo lectura
  altered "el trabajo que arma la cobertura con el permiso de subirla" "permissions" 'return t.replace(/^(      actions: read)\n(    outputs:)$/m, "$1\n      code-quality: write\n$2");'
  altered "la cobertura de main con un permiso de más" "permissions" 'return t.replace(/^(      actions: read)$/m, "$1\n      pull-requests: write");'
  altered "el token de la cobertura de main en otro trabajo" "base-controls secrets" 'return t.replace(/^(\s*)TYCON_PUBLIC_CI_OUT:.*$/m, (l, s) => l + "\n" + s + "GH_TOKEN: ${{ github.token }}");'
  altered "el trabajo que sube la cobertura vuelve a hacer checkout" "permissions" 'return t.replace(/^(  coverage-main:\n(?:.*\n)*?    steps:\n)/m, "$1      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1\n        with:\n          fetch-depth: 0\n");'
  altered "el trabajo que sube la cobertura corre el conversor" "permissions" 'return t.replace(/(          fail-on-error: false\n)$/, "$1      - run: node scripts/ci/lcov-to-xml.js x.lcov --out coverage.xml\n");'
  altered "el token en el paso que corre el conversor del repo @ficha-T-2091" "secrets" 'return t.replace(/^(        id: xml\n)/m, "$1        env:\n          GH_TOKEN: ${{ github.token }}\n");'
  altered "la cobertura en XML con el token en un pedido" "secrets" 'return t.replace(/^(  coverage-xml:\n    if: ).*$/m, "$1github.event_name == \x27pull_request\x27");'
  # lo que encontró la revisión del código: el token partido o por otra función, la expresión en un comentario, el gemelo del
  # chequeo, la acción de otro en un trabajo que escribe y otra cosa adentro del paso que lee el Node
  in_floor() { printf 'return t.replace(/^(  installer-floor:\\n(?:    .*\\n)*?    steps:\\n)/m, "$1      - run: |\\n%s");' "$1"; }
  altered "el token partido, con una llave entre comillas" "plain-form" "$(in_floor '          X=${{ format(\x27{0}}}\x27, github\n          .token) }}\n')"
  altered "el token partido, desde un comentario" "plain-form" "$(in_floor '          # ${{ github\n          echo \x27 [\x27\n')"
  altered "el contexto entero entre paréntesis" "secrets" "$(in_floor '          X=${{ toJSON((github)) }}\n')"
  altered "el contexto entero con asterisco" "secrets" "$(in_floor '          X=${{ join(github.*) }}\n')"
  altered "una expresión en un comentario del veredicto" "plain-form" 'return t.replace(/^(          echo \"resultados: .*)$/m, "$1\n          # ${{ github.event.pull_request.body }}");'
  altered "un gemelo del chequeo con el nombre armado" "aggregate-job" 'return t.replace(/^(  installer-floor:\n(?:.*\n)*?    )name: .*$/m, "$1name: ${{ \x27public\x27 }}-ci");'
  altered "un gemelo del chequeo con el nombre de la matriz" "aggregate-job" 'return t.replace(/^(  installer-floor:\n(?:.*\n)*?    )name: .*$/m, "$1name: ${{ matrix.n }}");'
  still_green "un trabajo con una expresión en el nombre" 'return t.replace(/^(  installer-floor:\n(?:.*\n)*?    )name: .*$/m, "$1name: El piso con ${{ matrix.n }}");'
  altered "la acción de otro en el trabajo que sube la cobertura" "permissions" 'return t.replace(/actions\/upload-code-coverage@/, "alguien/accion@");'
  altered "la acción que corre lo que le pasen, en el trabajo que sube la cobertura" "permissions" 'return t.replace(/actions\/upload-code-coverage@/, "actions/github-script@");'
  altered "la misma, con otras mayúsculas" "permissions" 'return t.replace(/actions\/upload-code-coverage@/, "actions/GitHub-Script@");'
  altered "la acción de otro por una ruta con puntos" "permissions" 'return t.replace(/actions\/upload-code-coverage@/, "actions/../alguien/accion@");'
  altered "una acción que corre lo que le pasen antes del paso que hereda" "fast-path" 'return t.replace(/actions\/setup-node@/, "actions/github-script@");'
  still_green "un comentario de afuera de un run con una expresión" 'return t.replace(/^(  installer-floor:)$/m, "  # antes: ${{ github.event_name }}\n$1");'
  altered "código antes del paso que hereda, en el que lee el Node" "fast-path" 'return t.replace(/^(        id: node-fijo\n        shell: bash\n        run: \|\n)/m, "$1          node tools/x.js\n");'
  altered "una clave con mayúsculas" "plain-form" 'return t.replace(/^(  installer-floor:)$/m, "$1\n    Env:\n      SHELLOPTS: noexec");'
  altered "un trabajo PUBLIC-CI" "plain-form" 'return t.replace(/^(  installer-floor:)$/m, "  PUBLIC-CI:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo hola\n$1");'
  # T-737: el commit que sólo suma una constancia hereda el verde de la punta anterior; cada forma de abrirlo de más es roja
  altered "el paso que decide corre el guion del pedido" "fast-path" 'return t.replace("node ci-fast-path.js --root", "node \"${GITHUB_WORKSPACE}/integrations/github/scripts/ci-fast-path.js\" --root");'
  altered "el paso que decide en todo evento" "fast-path" 'return t.replace(" && github.event.action == \x27synchronize\x27", "");'
  altered "la parte se saltea sin la salida del paso" "base-controls" 'return t.replace("\"${INHERIT:-}\" = \"si\"", "\"${INHERIT:-si}\" = \"si\"");'
  altered "Windows en cada pedido se saltea sin la salida del paso" "fast-path" 'return t.replace("if ($env:INHERIT -eq \x27si\x27)", "if ($true)");'
  altered "la salida del paso leída en otro paso" "fast-path" 'return t.replace(/^(        if: failure\(\)\n        env:)$/m, "$1\n          INHERIT: ${{ steps.heredar.outputs.hereda }}");'
  altered "el paso que decide hereda sin mirar el código de salida" "fast-path" 'return t.replace("if [ \"${SALIO}\" = 0 ] && [ \"${DECISION%% *}\"", "if [ \"${DECISION%% *}\"");'
  altered "el paso que decide imprime la salida del guion sin limpiar" "fast-path" 'return t.replace("echo \"${MOSTRAR//[#:]/ }\"", "echo \"${MOSTRAR}\"");'
  altered "el paso que decide sólo para algunas partes de checks" "fast-path" 'return t.replace("        if: github.event_name == \x27pull_request\x27 && github.event.action == \x27synchronize\x27\n        shell: bash\n        env:\n          GH_TOKEN: ${{ github.token }}\n          TYCON_CI_JOB: Node", "        if: github.event_name == \x27pull_request\x27 && github.event.action == \x27synchronize\x27 && matrix.part != \x27checks\x27\n        shell: bash\n        env:\n          GH_TOKEN: ${{ github.token }}\n          TYCON_CI_JOB: Node");'
  altered "la parte checks hereda entera en vez de correr corta" "base-controls" 'return t.replace(" && [ \"${TYCON_PUBLIC_CI_PART}\" = \"checks\" ]; then echo \"este commit sólo suma una constancia y la punta anterior salió entera en verde: checks corre sólo lo que mira el rango y los commits\"; export TYCON_PUBLIC_CI_SHORT=1; elif [ \"${INHERIT:-}\" = \"si\" ]", "");'
  altered "checks corre corta sin la salida del paso" "base-controls" 'return t.replace("if [ \"${INHERIT:-}\" = \"si\" ] && [ \"${TYCON_PUBLIC_CI_PART}\" = \"checks\" ]", "if [ \"${TYCON_PUBLIC_CI_PART}\" = \"checks\" ]");'
  altered "el paso que decide después de las suites" "fast-path" 'return t.replace(/^(      - name: El verde de la punta anterior, si este commit sólo suma una constancia)$/m, "      - run: node scripts/tests/algo.test.js\n$1");'
  # antes del paso que decide no corre nada del pedido
  altered "la instalación de lint antes del paso que decide" "fast-path" 'const lint = "      - name: Las herramientas de lint, con las versiones fijas\n        run: npm ci --ignore-scripts --no-audit --no-fund --prefix build/lint\n"; return t.replace(lint, "").replace(/^(      - name: El verde de la punta anterior, si este commit sólo suma una constancia)$/m, lint + "$1");'
  altered "el token en el paso que corre la parte" "base-controls secrets" 'return t.replace(/^(          TYCON_CI_JOB: Node .*)$/m, "$1").replace(/^(          TYCON_PUBLIC_CI_OUT:.*)$/m, "$1\n          GH_TOKEN: ${{ github.token }}");'
  altered "checks con permiso de escribir" "permissions" 'return t.replace(/^(    timeout-minutes: 90\n(?:    # [^\n]*\n)+    permissions:\n      contents:) read$/m, "$1 write");'
  altered "windows-pr con un permiso de más" "permissions" 'return t.replace(/^(    timeout-minutes: 50\n(?:    # [^\n]*\n)+    permissions:\n      contents: read\n      actions: read)$/m, "$1\n      pull-requests: write");'

  # lo que el control no encuentra es rojo, nunca limpio: una regla cuyo bloque no existe no se da por cumplida
  altered "sin on ni jobs" "aggregate-job base-controls fast-path permissions triggers" 'return "name: x\n";'
  altered "sin el bloque de la matriz" "base-controls" 'return t.replace(/^    strategy:\n(?:      .*\n)+/m, "");'
  altered "con la lista de Node fuera de matrix" "base-controls" 'return t.replace(/^      matrix:$/m, "      versions:");'
  altered "con matrix fuera de strategy" "base-controls plain-form" 'return t.replace(/^    strategy:$/m, "    defaults:");'
  altered "sin ningún checkout" "aggregate-job fast-path" 'return t.replace(/^      - uses: actions\/checkout@.*\n(?:        .*\n)+/gm, "");'

  # ── lo copiado: los renglones de código de lo que juzga son los que el control lleva adentro, en ese orden ──
  altered "con una línea de más al final" "plain-form" 'return t + "          echo fin\n";'
  altered "con otra indentación en una línea" "aggregate-job" 'return t.replace("          echo \"resultados: ${RESULTS}\"", "            echo \"resultados: ${RESULTS}\"");'
  # lo que no es código no rompe la copia; y los renglones `uses:` admiten otro sha completo y otro tag
  still_green "con un comentario y una línea vacía de más" 'return t.replace(/^jobs:$/m, "# una nota\n\njobs:");'
  still_green "con los finales de línea de Windows" 'return t.replace(/\n/g, "\r\n");'
  still_green "con otro sha completo y otro tag en un uses" 'return t.replace(/actions\/checkout@[0-9a-f]{40} # v[0-9.]+/, "actions/checkout@0123456789abcdef0123456789abcdef01234567 # v7.1.0");'
  # las dos reglas que buscan lo prohibido miran también los comentarios
  altered "con el disparador prohibido en un comentario" "pull-request-target" 'return t.replace(/^name: public-ci$/m, "# nunca pull_request_target\nname: public-ci");'
  altered "con un secreto en un comentario" "secrets" 'return t.replace(/^name: public-ci$/m, "# TOKEN: ${{ secrets.X }}\nname: public-ci");'

  # ── una copia alterada por cada clase del pase adversarial: otra forma de escribir lo prohibido ──
  altered "clase 1: la opción dentro de un comentario de shell" "base-controls" 'return t.replace(/(public-ci\.sh) --clean-machine$/m, "$1 # --clean-machine");'
  altered "clase 2: el token leído por índice" "base-controls secrets" 'return t.replace(/^(\s*)TYCON_PUBLIC_CI_OUT:.*$/m, (l, s) => l + "\n" + s + "TOKEN: ${{ github[\x27token\x27] }}");'
  altered "clase 2: el contexto github volcado entero" "base-controls secrets" 'return t.replace(/^(\s*)TYCON_PUBLIC_CI_OUT:.*$/m, (l, s) => l + "\n" + s + "CTX: ${{ toJSON(github) }}");'
  altered "clase 2: un secreto escondido con un escape de YAML" "plain-form" 'return t.replace(/^(\s*)TYCON_PUBLIC_CI_OUT:.*$/m, (l, s) => l + "\n" + s + "TOKEN: \"${{ secr\\x65ts.GITHUB_TOKEN }}\"");'
  altered "clase 3: un job salteado cuenta como aprobado" "aggregate-job" 'return t.replace("[ \"${r}\" = \"success\" ] || exit 1", "[ \"${r}\" = \"success\" ] || [ \"${r}\" = \"skipped\" ] || exit 1");'
  altered "clase 4: un exclude en la matriz" "base-controls" 'return t.replace(/^(        node: \[24\])$/m, "$1\n        exclude:\n          - node: 24");'
  altered "clase 5: un filtro bajo pull_request" "triggers" 'return t.replace(/^    types: \[opened, synchronize, reopened, ready_for_review\]$/m, "    types: [closed]");'
  altered "clase 8: un job en estilo flujo con permisos de escritura" "plain-form" 'return t.replace(/^  public-ci:\n/m, "  extra: { runs-on: ubuntu-latest, permissions: write-all, steps: [ { run: \"echo hola\" } ] }\n  public-ci:\n").replace("needs: [checks, installer-floor, windows, windows-pr, windows-bench]", "needs: [checks, installer-floor, windows, windows-pr, windows-bench, extra]");'
  altered "clase 9: un if propio en el paso del job public-ci" "aggregate-job" 'return t.replace(/^(      - name: Todos los jobs terminaron bien)$/m, "$1\n        if: github.event_name == \x27push\x27");'
  altered "clase 10: la llamada escrita de otra forma" "base-controls" 'return t.replace(/bash scripts\/ci\/public-ci\.sh --clean-machine$/m, "bash ./scripts/ci/public-ci.sh");'
  altered "clase 11: el rojo de la llamada se pierde con || true" "base-controls" 'return t.replace(/(public-ci\.sh --clean-machine)$/m, "$1 || true");'
  altered "clase 11: el rojo de la llamada se pierde en un tee" "base-controls" 'return t.replace(/(public-ci\.sh --clean-machine)$/m, "$1 | tee ci.log");'
  altered "clase 15: un retorno de carro suelto esconde una línea" "plain-form" 'return t.replace("    timeout-minutes: 90\n", "    # nota\r    permissions: write-all\n    timeout-minutes: 90\n");'
  altered "clase 15: un salto de línea de Unicode esconde una línea" "plain-form" 'return t.replace("    timeout-minutes: 90\n", "    # nota\u0085    permissions: write-all\n    timeout-minutes: 90\n");'
  altered "clase 15: un separador de línea de Unicode esconde una línea" "plain-form" 'return t.replace("    timeout-minutes: 90\n", "    # nota" + String.fromCharCode(0x2028) + "    permissions: write-all\n    timeout-minutes: 90\n");'
  altered "clase 15: un comentario detrás de un blanco que no es un espacio" "plain-form" 'return t.replace(/^jobs:$/m, String.fromCharCode(0xA0) + "# nota\njobs:");'
  altered "clase 15: un tabulador" "plain-form" 'return t.replace("    timeout-minutes: 90", "    timeout-minutes:\t90");'
  altered "clase 15: un carácter de control" "plain-form" 'return t.replace("    timeout-minutes: 90", "    timeout-minutes: 90\u0007");'
  altered "clase 16: el job public-ci con los textos sueltos y sin fallar" "aggregate-job" 'return t.replace("[ \"${r}\" = \"success\" ] || exit 1", "echo \"${r} success exit 1\"");'
  altered "clase 17: fetch-depth 0 fuera de with" "aggregate-job fast-path permissions" 'return t.replace("        with:\n          fetch-depth: 0\n          persist-credentials: false\n", "        env:\n          fetch-depth: 0\n");'
  altered "clase 20: exit 1 sólo dentro de un echo" "aggregate-job" 'return t.replace("[ \"${r}\" = \"success\" ] || exit 1", "[ \"${r}\" = \"success\" ] || echo \"exit 1\"");'
  # lo que el pase dejó «a verificar aparte» (otra regla u otro mecanismo que el de su clase)
  altered "aparte: un uses por rama dentro de una lista en estilo flujo" "plain-form uses-by-sha" 'return t.replace(/^  public-ci:\n/m, "  extra: { runs-on: ubuntu-latest, steps: [uses: evil/action@main] }\n  public-ci:\n").replace("needs: [checks, installer-floor, windows, windows-pr, windows-bench]", "needs: [checks, installer-floor, windows, windows-pr, windows-bench, extra]");'
  altered "aparte: la condición del pull request invertida" "base-controls" 'return t.replace("= \"pull_request\" ]", "!= \"pull_request\" ]");'
  altered "aparte: un if en el paso que corre el guion" "base-controls" 'return t.replace(/^(      - name: Los pasos de la CI pública que le tocan a esta parte)$/m, "$1\n        if: ${{ false }}");'
  altered "aparte: sin persist-credentials false en el checkout" "aggregate-job fast-path permissions" 'return t.replace(/^          persist-credentials: false\n/m, "");'
  # la parte `checks`, la que corre los controles, está en la matriz y le llega al guion
  altered "sin la parte checks" "base-controls" 'return t.replace("part: [checks, ", "part: [");'
  altered "con la lista de partes dos veces" "plain-form" 'return t.replace(/^(        part: .*)$/m, "$1\n$1");'
  altered "sin la lista de partes" "base-controls" 'return t.replace(/^        part: .*\n/m, "");'
  altered "con la parte fija en vez de la de la matriz" "base-controls" 'return t.replace("TYCON_PUBLIC_CI_PART: ${{ matrix.part }}", "TYCON_PUBLIC_CI_PART: checks");'
  altered "sin pasarle la parte al guion" "base-controls" 'return t.replace(/^          TYCON_PUBLIC_CI_PART: .*\n/m, "");'
  # lo demás de la matriz se cambia sin tocar el control
  still_green "con cuatro partes de las suites, todas" 'return t.replace("part: [checks, controls-bench, controls-bench-base, suites-1-of-5, suites-2-of-5, suites-3-of-5, suites-4-of-5, suites-5-of-5]", "part: [checks, controls-bench, controls-bench-base, suites-1-of-4, suites-2-of-4, suites-3-of-4, suites-4-of-4]");'
  # T10 (8.152) · la guarda para una base que no conoce la parte del banco de la base
  altered "el banco de la base sale verde aunque la base lo conozca" "base-controls" 'return t.replace(" && ! grep -q -- \x27controls-bench-base)\x27 \"${RUNNER_TEMP}/public-ci-base.sh\"", "");'
  # en un pedido corren checks, el banco y las suites, como en la cola: falla si un ci.yml vuelve a dejar para la cola
  # las suites, y el error de un pedido se ve recién ahí
  altered "en un pedido vuelven a saltearse las suites" "base-controls" 'return t.replace(/^( *)# en un pedido BASE_REF/m, (m, s) => `${s}if [ "\${GITHUB_EVENT_NAME}" = "pull_request" ] && [ "\${TYCON_PUBLIC_CI_PART}" != "checks" ]; then\n${s}  exit 0\n${s}fi\n${m}`);'
  # T29 · Windows en cada pedido (T-712): el veredicto lo espera y lo exige; los escenarios se cambian sin tocar el control
  altered "sin el job windows-pr" "aggregate-job fast-path" 'return t.replace(/^  windows-pr:\n(?:(?:    .*)?\n)*/m, "").replace("windows, windows-pr, windows-bench]", "windows, windows-bench]");'
  still_green "windows-pr sin un escenario" 'return t.replace("scenario: [install-pwsh, install-gitbash, update-published, edges,", "scenario: [install-pwsh, install-gitbash, edges,");'
  altered "el veredicto acepta windows-pr salteado en un pedido" "aggregate-job" 'return t.replace(/^ *\[ "\$\{WINDOWS_PR\}" = "success" \] \|\| exit 1\n/m, "");'
  # T30 · la calidad del pedido (T-862): su paso en public-ci, antes del veredicto, con el guion de la base, sus
  #       permisos, cuándo corre, y que el veredicto la exija en verde en cualquier evento
  # 🔴 Falla con: un ci.yml que deja entrar a main un hallazgo de calidad que el análisis anotó en verde
  altered "sin el paso de la calidad" "aggregate-job" 'return t.replace(/^      - name: Calidad del pedido\n(?:        .*\n)*/m, "");'
  altered "la calidad después del veredicto @ficha-T-2091" "aggregate-job" 'const m = /^      - name: Calidad del pedido\n(?:        .*\n)*/m.exec(t); return t.replace(m[0], "").replace("          done\n\n  # La cobertura de main", "          done\n" + m[0] + "\n  # La cobertura de main");'
  altered "el veredicto acepta la calidad salteada" "aggregate-job" 'return t.replace(/^ *\[ "\$\{QUALITY\}" = "success" \] \|\| exit 1\n/m, "");'
  altered "el veredicto exige la calidad sólo en un pedido @ficha-T-2091" "aggregate-job" 'return t.replace("          [ \"${QUALITY}\" = \"success\" ] || exit 1\n", "").replace("            [ \"${CHECKS}\" = \"success\" ] || exit 1\n", "            [ \"${CHECKS}\" = \"success\" ] || exit 1\n            [ \"${QUALITY}\" = \"success\" ] || exit 1\n");'
  altered "el veredicto no lee el resultado de la calidad" "aggregate-job" 'return t.replace(/^ *QUALITY: \$\{\{ steps\.calidad\.conclusion \}\}\n/m, "");'
  altered "el veredicto lee el resultado de la calidad antes de la falla" "aggregate-job" 'return t.replace("QUALITY: ${{ steps.calidad.conclusion }}", "QUALITY: ${{ steps.calidad.outcome }}");'
  altered "la calidad corre el guion del pedido" "aggregate-job" 'return t.replace("cd \"${RUNNER_TEMP}\" && node pr-quality-gate.js", "node integrations/github/scripts/pr-quality-gate.js");'
  altered "la calidad se traga el rojo" "aggregate-job" 'return t.replace("&& node pr-quality-gate.js", "&& node pr-quality-gate.js || true");'
  altered "la calidad con una base que no se encuentra sale verde" "aggregate-job" 'return t.replace("no pude correr: no encuentro la base\"; exit 1;", "no pude correr: no encuentro la base\"; exit 0;");'
  altered "la calidad tolera su rojo" "aggregate-job" 'return t.replace(/^(      - name: Calidad del pedido)$/m, "$1\n        continue-on-error: true");'
  altered "public-ci con un permiso de escribir" "aggregate-job permissions" 'return t.replace(/^      checks: read$/m, "      checks: write");'
  altered "la calidad se saltea si checks sale rojo" "aggregate-job" 'return t.replace("        if: needs.checks.result != \x27skipped\x27", "        if: needs.checks.result == \x27success\x27");'
  altered "la calidad con el token en otro paso" "aggregate-job secrets" 'return t.replace(/^(      - name: Calidad del pedido)$/m, "      - run: echo hola\n        env:\n          GH_TOKEN: ${{ github.token }}\n$1");'
  altered "el veredicto no lee el resultado de windows-pr" "aggregate-job" 'return t.replace(/^ *WINDOWS_PR: \$\{\{ needs\.windows-pr\.result \}\}\n/m, "");'
  # fila 281: el banco de la base ya no se saltea en el pedido desde el ci.yml (lo decide el public-ci.sh de la base), y
  # el guion tiene que saber en qué evento corre
  altered "en un pedido se saltea entero el banco de la base" "base-controls" 'return t.replace(/^( *)# en un pedido BASE_REF/m, (m, s) => `${s}if [ "\${GITHUB_EVENT_NAME}" = "pull_request" ] && [ "\${TYCON_PUBLIC_CI_PART}" = "controls-bench-base" ]; then\n${s}  exit 0\n${s}fi\n${m}`);'
  altered "sin decirle al guion en qué evento corre" "base-controls" 'return t.replace(/^          export TYCON_PUBLIC_CI_EVENT=.*\n/m, "");'
  # una base que no conoce la parte del banco lo corre dentro de checks: la salida verde de esa parte vale sólo para ella
  altered "el banco sale verde aunque la base lo conozca" "base-controls" 'return t.replace(" && ! grep -q -- \x27|controls-bench)\x27 \"${RUNNER_TEMP}/public-ci-base.sh\"", "");'
  altered "el veredicto acepta salteado fuera de un pedido" "aggregate-job" 'return t.replace("if [ \"${GITHUB_EVENT_NAME}\" = \"pull_request\" ]; then", "if true; then");'
  # en un pedido en borrador el veredicto corre igual y sale rojo (salteado contaría como aprobado), y sacarlo del borrador
  # corre todo
  altered "el veredicto se saltea en borrador" "aggregate-job" 'return t.replace(/^    if: always\(\) && \(/m, "    if: always() && github.event.pull_request.draft != true && (");'
  altered "sacar del borrador no corre nada" "triggers" 'return t.replace(", ready_for_review]", "]");'
  altered "sin los tipos del pedido" "triggers" 'return t.replace(/^    types: \[opened.*\n/m, "");'
  altered "el veredicto no frena el borrador" "aggregate-job" 'return t.replace(/^ *if \[ "\$\{DRAFT\}" = "true" \].*\n/m, "");'
  altered "con el job public-ci sólo con always" "aggregate-job" 'return t.replace(/^    if: always\(\) && .*$/m, "    if: always()");'
  altered "con el job public-ci con la condición y sin always" "aggregate-job" 'return t.replace(/^    if: always\(\) && \((.*)\)$/m, "    if: $1");'
  # ── `plain-form`: un caso por cada forma prohibida. Todas son YAML válido (o casi) que un lector por texto lee distinto ──
  altered "forma: una clave entre comillas" "plain-form" 'return t.replace(/^permissions:$/m, "\"permissions\":");'
  altered "forma: una clave con un escape" "plain-form" 'return t.replace(/^    timeout-minutes: 90$/m, "    timeout-minutes: 90\n    \"permiss\\x69ons\": write-all");'
  altered "forma: un valor entre comillas dobles" "plain-form" 'return t.replace(/^    timeout-minutes: 90$/m, "    timeout-minutes: \"90\"");'
  altered "forma: un mapa en un renglón" "plain-form" 'return t.replace(/^    timeout-minutes: 90$/m, "    timeout-minutes: 90\n    concurrency: { group: x }");'
  altered "forma: un mapa dentro de una lista en un renglón" "plain-form" 'return t.replace("part: [checks, ", "part: [checks, {a: b}, ");'
  altered "forma: una lista que sigue en el renglón de abajo" "plain-form" 'return t.replace("part: [checks, ", "part: [checks,\n          ");'
  altered "forma: un ancla" "plain-form" 'return t.replace(/^    timeout-minutes: 90$/m, "    timeout-minutes: &tope 90");'
  altered "forma: una referencia a un ancla" "plain-form" 'return t.replace(/^    timeout-minutes: 90$/m, "    timeout-minutes: *tope");'
  altered "forma: una clave que trae otro mapa" "plain-form" 'return t.replace(/^    timeout-minutes: 90$/m, "    timeout-minutes: 90\n    <<: *otro");'
  altered "forma: un texto que se pliega" "plain-form" 'return t.replace(/^(  windows-bench:\n(?:.*\n)*?        run: )\|$/m, "$1>");'
  altered "forma: un bloque con otra marca" "plain-form" 'return t.replace(/^(  windows-bench:\n(?:.*\n)*?        run: )\|$/m, "$1|2-");'
  altered "forma: un valor con etiqueta de tipo" "plain-form" 'return t.replace(/^    timeout-minutes: 90$/m, "    timeout-minutes: !!int 90");'
  altered "forma: comillas simples que siguen abajo" "plain-form" "return t.replace(/^    timeout-minutes: 90\$/m, '    timeout-minutes: 90\\n    environment: \\x27uno\\n      dos\\x27');"
  altered "forma: un segundo documento" "plain-form" 'return t.replace(/^jobs:$/m, "---\njobs:");'
  altered "forma: una clave de letras que el lector no conoce, en una lista" "plain-form" 'return t.replace(/^(          fetch-depth: 0\n          persist-credentials: false\n)/m, "$1      - ñu: x\n");'
  altered "forma: los permisos dos veces" "plain-form" 'return t.replace(/^jobs:$/m, "permissions:\n  contents: write\njobs:");'
  altered "forma: un disparador dos veces" "plain-form" 'return t.replace(/^  merge_group:$/m, "  merge_group:\n  push:");'
  altered "forma: un trabajo dos veces" "plain-form" 'return t.replace(/^  windows-bench:$/m, "  checks:\n    runs-on: ubuntu-latest\n  windows-bench:");'
  altered "forma: un valor en el renglón de abajo de su clave" "plain-form" 'return t.replace(/^    timeout-minutes: 90$/m, "    timeout-minutes:\n      90");'
  altered "forma: un valor que sigue en el renglón de abajo" "plain-form" 'return t.replace(/^    timeout-minutes: 90$/m, "    timeout-minutes: 90\n      - 1");'
  altered "forma: el token partido en dos renglones, debajo de su clave" "plain-form" 'return t.replace(/^(          WORK: .*windows-bench)$/m, "$1\n          TOKEN:\n            ${{ github\n            .token }}");'
  altered "forma: el token partido en dos renglones, dentro de un bloque" "plain-form" 'return t.replace(/^(          node scripts\/ci\/windows-rehearsal\.js .*)$/m, "$1\n          echo ${{ github\n          .token }}");'
  # `env:` fuera de un paso: con SHELLOPTS=noexec cada `run:` sale verde sin correr, también el del veredicto
  altered "forma: env arriba de todo" "plain-form" 'return t.replace(/^jobs:$/m, "env:\n  SHELLOPTS: noexec\njobs:");'
  altered "forma: env en un trabajo" "plain-form" 'return t.replace(/^(  checks:)$/m, "$1\n    env:\n      SHELLOPTS: noexec");'
  altered "forma: env en el trabajo del veredicto" "plain-form aggregate-job" 'return t.replace(/^(  public-ci:)$/m, "$1\n    env:\n      SHELLOPTS: noexec");'
  altered "forma: otra consola para todos los pasos" "plain-form" 'return t.replace(/^jobs:$/m, "defaults:\n  run:\n    shell: bash -n {0}\njobs:");'
  altered "forma: otra consola para los pasos de un trabajo" "plain-form" 'return t.replace(/^(  checks:)$/m, "$1\n    defaults:\n      run:\n        shell: bash -n {0}");'
  altered "forma: un trabajo dentro de una imagen" "plain-form" 'return t.replace(/^(  checks:)$/m, "$1\n    container: alpine");'
  altered "forma: un trabajo con un servicio al lado" "plain-form" 'return t.replace(/^(  checks:)$/m, "$1\n    services:\n      x:\n        image: alpine");'
  altered "forma: un paso que deja BASH_ENV" "plain-form" 'return t.replace(/^(          node scripts\/ci\/windows-rehearsal\.js .*)$/m, "$1\n          export BASH_ENV=x");'
  altered "forma: un paso que escribe en GITHUB_ENV" "plain-form" 'return t.replace(/^(          node scripts\/ci\/windows-rehearsal\.js .*)$/m, "$1\n          echo SHELLOPTS=noexec >> $GITHUB_ENV");'
  # lo que encontraron las dos miradas al diseño
  altered "el veredicto lee un resultado escrito a mano" "aggregate-job" 'return t.replace("CHECKS: ${{ needs.checks.result }}", "CHECKS: success");'
  altered "el paso de los controles sale antes de mirar la base" "base-controls" 'return t.replace(/^( *)(BASE="\$\{BASE_SHA:-)/m, "$1exit 0\n$1$2");'
  altered "el paso de los controles con otra consola" "base-controls" 'return t.replace(/^(      - name: Los pasos de la CI pública que le tocan a esta parte)$/m, "$1\n        shell: bash -n {0}");'
  altered "otro trabajo con el nombre del chequeo exigido" "aggregate-job" 'return t.replace(/^    name: Node 22 · installer-floor$/m, "    name: public-ci");'
  altered "un checkout que guarda la credencial" "aggregate-job permissions" 'return t.replace(/^(  installer-floor:\n(?:.*\n)*?)          persist-credentials: false\n/m, "$1");'
  still_green "otra hora de tope en un trabajo" 'return t.replace(/^    timeout-minutes: 90$/m, "    timeout-minutes: 80");'
  still_green "un trabajo nuevo que avisa" 'return t.replace(/^  windows-bench:$/m, "  aviso:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo hola\n  windows-bench:");'

  # ── T12 · PublicCi_Workflow_PassesBaseInPullRequestAndMergeGroup — en un pedido y en la cola corre el
  #    public-ci.sh de la BASE con `--base`; en un push, el del árbol y sin `--base` ──
  BASE_CALL="$(grep -n 'public-ci-base\.sh" --root ' "${CI_YML}" | head -n 1)"
  # la CI decide si la base ya corre el banco en su propia parte buscando este texto en el guion de la base: si el
  # guion deja de tenerlo, la parte del banco sale verde sin correrlo y checks tampoco lo corre
  if grep -qF -- "grep -q -- '|controls-bench)'" "${CI_YML}" && grep -qF -- '|controls-bench)' "${SCRIPT}"; then ok "T24 el texto con el que la CI reconoce la parte del banco está en public-ci.sh"
  else no "T24 la CI busca «|controls-bench)» en el guion de la base y public-ci.sh no lo tiene: la parte del banco saldría verde sin correrlo"; fi
  if grep -qF -- "grep -q -- 'controls-bench-base)'" "${CI_YML}" && grep -qF -- 'controls-bench-base)' "${SCRIPT}"; then ok "T10 el texto con el que la CI reconoce la parte del banco de la base está en public-ci.sh"
  else no "T10 la CI busca «controls-bench-base)» en el guion de la base y public-ci.sh no lo tiene: la parte saldría verde sin correrlo"; fi
  case "${BASE_CALL}" in *'--base "${BASE}"'*) ok "T12 en un pedido y en la cola corre el public-ci.sh de la base, con --base" ;;
    *) no "T12 no hay una llamada al public-ci.sh de la base con --base: «${BASE_CALL}»" ;; esac
  grep -qF 'git show "${BASE}:scripts/ci/public-ci.sh"' "${CI_YML}" && ok "T12 el guion que corre sale de la base (git show), no del checkout del pedido" \
    || no "T12 el public-ci.sh que corre en un pedido no sale de la base"
  grep -qF 'BASE_SHA: ${{ github.event.merge_group.base_sha }}' "${CI_YML}" && ok "T12 en la cola la base es la base del grupo" \
    || no "T12 la cola no usa la base del grupo (merge_group.base_sha)"
  PUSH_CALL="$(awk '/^          else$/ { e = 1; next } e && /public-ci\.sh/ { print; exit }' "${CI_YML}")"
  case "${PUSH_CALL}" in *"--base"*) no "T12 en un push la llamada lleva --base: «${PUSH_CALL}»" ;;
    *'bash scripts/ci/public-ci.sh --clean-machine'*) ok "T12 en un push corre el guion del árbol, sin --base" ;;
    *) no "T12 no encuentro la llamada del push: «${PUSH_CALL}»" ;; esac
  altered "sin --base en la llamada de la base" "base-controls" 'return t.replace(/ --base "\$\{BASE\}"/, "");'
  altered "corriendo el guion del pedido con la base" "base-controls" 'return t.replace("git show \"${BASE}:scripts/ci/public-ci.sh\"", "cat scripts/ci/public-ci.sh");'
  altered "sin la base de la cola" "base-controls" 'return t.replace(/^          BASE_SHA: .*\n/m, "");'
  altered "con el rango de la base saliendo de main" "base-controls" 'return t.replace("--range \"${BASE}...HEAD\" --base", "--range \"origin/${BASE_REF#refs/heads/}...HEAD\" --base");'
  altered "sin frenar una base que no se lee" "base-controls" 'return t.replace(/^            git cat-file -e "\$\{BASE\}\^\{commit\}" \|\| exit 1\n/m, "");'
  [ "$(grep -cF "tr '\\r' ' ' < \"\${f}\" | sed -e ':a' -e 's/::/: :/' -e 'ta' -e ':b' -e 's/##/# #/' -e 'tb'" "${CI_YML}")" = 2 ] && ok "T12 el volcado del registro neutraliza los comandos de la CI (::, ##) en los dos trabajos" \
    || no "T12 el volcado del registro en el paso de falla no neutraliza los comandos de la CI"
  grep -qF -- '--range "${BASE}...HEAD" --base "${BASE}"' "${CI_YML}" && ok "T12 en la cola el rango sale de la misma base que los controles" \
    || no "T12 el rango de la llamada de la base no sale de la base"

  # ── T1 · PublicCi_Workflow_BaseSinGuion_FrenaRojo · T2 · PublicCi_Workflow_BaseConGuion_CorreLaBase —
  #    el bloque `run` del paso, sacado del ci.yml real y corrido con `bash -e` (el shell de GitHub) en un pedido de
  #    juguete: sin run-base-controls.sh en la base sale 1 «no pude correr» y no corre nada del pedido; con el guion,
  #    corre el public-ci.sh de la base con --base. Cada public-ci.sh anota quién corrió en ${WF_MARKS}. ──
  awk '/^      - name: Los pasos de la CI pública que le tocan a esta parte$/ { s = 1; next }
    s && /^        run: \|$/ { r = 1; next }
    r && /^          / { sub(/^          /, ""); print; next }
    r && /^$/ { print; next }
    r { exit }' "${CI_YML}" > "${T}/wf-step.sh"
  grep -q 'public-ci' "${T}/wf-step.sh" || no "T1 no encuentro el bloque run del paso en ${CI_YML#${ROOT}/}"
  # wf_case <nombre> <con-guion 0|1> [<evento: pull_request|merge_group>] [<public-ci.sh en la base 1|0>] [<parte>]
  #   [<repo de la punta del pedido>]: el archivo del evento que deja el corredor; por defecto, el mismo repo (vacío: la copia
  #   ya no existe). El public-ci.sh de la base anota en marks/fork la marca de copia ajena que le llegó
  #   → arma origin (la base) y un pedido encima; corre el bloque como la parte dada (checks si no se dice); deja .out,
  #   .rc y .ran. En la cola la base llega por BASE_SHA, y el pedido entra como en GitHub: un commit de mezcla en una rama
  #   gh-readonly-queue/… cuyo segundo padre es la punta del pedido. En la cola, <repo de la punta> dice si esa punta es la
  #   de una rama del repo (el mismo repo: se empuja a origin) o no (otro: queda sólo en la copia), y [<forma de la cola>]
  #   arma los casos de borde: `rama-de-cola` (la punta ajena es además la de una rama gh-readonly-queue/… del repo),
  #   `sin-mezcla` (el pedido entra aplastado, sin segundo padre) y `grupo` (detrás entra otro pedido, de otra copia)
  wf_case() {
    local name="$1" with_script="$2" event="${3:-pull_request}" with_ci="${4:-1}" part="${5:-checks}" head="${6-acme/harness}" queue="${7:-}" d="${T}/wf-$1" sha=""
    mkdir -p "${d}/origin/scripts/ci" "${d}/rt" "${d}/marks"
    printf '#!/usr/bin/env bash\necho "pedido $*" >> "${WF_MARKS}/ran"\n' > "${d}/origin/scripts/ci/public-ci.sh"
    ( cd "${d}/origin" && lab_git init -q -b main . && lab_git add -A && lab_git commit -qm inicio ) > /dev/null 2>&1
    if [ "${with_ci}" = 1 ]; then printf '#!/usr/bin/env bash\necho "base $*" >> "${WF_MARKS}/ran"\necho "${TYCON_FROM_FORK:-}" > "${WF_MARKS}/fork"\n' > "${d}/origin/scripts/ci/public-ci.sh"
    else rm -f "${d}/origin/scripts/ci/public-ci.sh"; fi
    [ "${with_script}" = 1 ] && printf '#!/usr/bin/env bash\nexit 0\n' > "${d}/origin/scripts/ci/run-base-controls.sh"
    ( cd "${d}/origin" && lab_git add -A && lab_git commit -qm base ) > /dev/null 2>&1
    lab_git clone -q "${d}/origin" "${d}/pr" > /dev/null 2>&1
    printf '#!/usr/bin/env bash\necho "pedido $*" >> "${WF_MARKS}/ran"\n' > "${d}/pr/scripts/ci/public-ci.sh"
    ( cd "${d}/pr" && lab_git checkout -q -b pedido && lab_git add -A && lab_git commit -qm "el pedido" ) > /dev/null 2>&1
    if [ "${event}" = merge_group ]; then
      sha="$(lab_git -C "${d}/pr" rev-parse origin/main)"
      ( cd "${d}/pr" || exit 1
        [ "${head}" = acme/harness ] && lab_git push -q origin pedido
        [ "${queue}" = rama-de-cola ] && lab_git push -q origin "pedido:refs/heads/gh-readonly-queue/main/pr-9-${sha}"
        # en un grupo, el otro pedido entra ADELANTE: la marca tiene que mirar cada mezcla, no sólo la de la punta. En
        # `grupo` el otro viene de otra copia; en `grupo-propio`, de una rama del repo
        if [ "${queue}" = grupo ] || [ "${queue}" = grupo-propio ]; then
          lab_git checkout -q -b otro "${sha}" && printf 'otro\n' > otro.txt && lab_git add otro.txt && lab_git commit -qm "el otro pedido"
          [ "${queue}" = grupo-propio ] && lab_git push -q origin otro
        fi
        lab_git checkout -q -b "gh-readonly-queue/main/pr-1-${sha}" origin/main
        if [ "${queue}" = grupo ] || [ "${queue}" = grupo-propio ]; then lab_git merge -q --no-ff -m "Merge pull request #2" otro; fi
        if [ "${queue}" = sin-mezcla ]; then lab_git merge -q --squash pedido && lab_git commit -qm "el pedido, aplastado"
        else lab_git merge -q --no-ff -m "Merge pull request #1" pedido; fi
        lab_git fetch -q origin ) > /dev/null 2>&1
      # `sin-evento`: un evento que no trae ni el pedido ni la cola se juzga por la historia, como la cola
      if [ "${queue}" = sin-evento ]; then printf '{}' > "${d}/evento.json"; else printf '{"merge_group":{}}' > "${d}/evento.json"; fi
    elif [ -n "${head}" ]; then printf '{"pull_request":{"head":{"repo":{"full_name":"%s"}}}}' "${head}" > "${d}/evento.json"
    else printf '{"pull_request":{"head":{"repo":null}}}' > "${d}/evento.json"; fi
    ( cd "${d}/pr" && env -u GIT_DIR -u GIT_INDEX_FILE -u GIT_WORK_TREE -u GIT_COMMON_DIR \
        GITHUB_EVENT_NAME="${event}" TYCON_PUBLIC_CI_PART="${part}" BASE_REF=main BASE_SHA="${sha}" RUNNER_TEMP="${d}/rt" WF_MARKS="${d}/marks" \
        GITHUB_EVENT_PATH="${d}/evento.json" GITHUB_REPOSITORY=acme/harness \
        bash -e "${T}/wf-step.sh" ) > "${d}.out" 2>&1
    echo "$?" > "${d}.rc"; touch "${d}/marks/ran"
  }
  wf_case no-script 0
  is "T1 base sin run-base-controls.sh: el paso sale 1" 1 "$(cat "${T}/wf-no-script.rc")"
  has "T1 …y dice que no pudo correr" "${T}/wf-no-script.out" "no pude correr"
  has "T1 …nombrando el guion que falta" "${T}/wf-no-script.out" "scripts/ci/run-base-controls.sh"
  if [ -s "${T}/wf-no-script/marks/ran" ]; then no "T1 …y no corre nada, pero corrió: $(tr '\n' ' ' < "${T}/wf-no-script/marks/ran")"
  else ok "T1 …y no corre ningún public-ci.sh, ni el del pedido ni el de la base"; fi
  wf_case with-script 1
  is "T2 base con run-base-controls.sh: el paso sale 0" 0 "$(cat "${T}/wf-with-script.rc")"
  if grep -q '^base .*--base ' "${T}/wf-with-script/marks/ran" && ! grep -q '^pedido' "${T}/wf-with-script/marks/ran"; then
    ok "T2 …corre el public-ci.sh de la base, con --base, y no el del pedido"
  else no "T2 esperaba sólo el de la base con --base y corrió: $(tr '\n' ' ' < "${T}/wf-with-script/marks/ran")"; fi
  # la cola de merge (la base llega por BASE_SHA) y una base con el guion pero sin public-ci.sh: rojo igual, sin correr nada
  wf_case queue-no-script 0 merge_group
  is "T1 en la cola, base sin run-base-controls.sh: el paso sale 1" 1 "$(cat "${T}/wf-queue-no-script.rc")"
  has "T1 …y dice que no pudo correr" "${T}/wf-queue-no-script.out" "no pude correr"
  if [ -s "${T}/wf-queue-no-script/marks/ran" ]; then no "T1 …en la cola corrió: $(tr '\n' ' ' < "${T}/wf-queue-no-script/marks/ran")"
  else ok "T1 …y en la cola tampoco corre ningún public-ci.sh"; fi
  wf_case no-base-ci 1 pull_request 0
  RC="$(cat "${T}/wf-no-base-ci.rc")"
  if [ "${RC}" != 0 ] && [ ! -s "${T}/wf-no-base-ci/marks/ran" ]; then ok "T1 base con el guion y sin public-ci.sh: rojo (exit ${RC}) sin correr el del pedido"
  else no "T1 base sin public-ci.sh: esperaba rojo sin correr nada y dio exit ${RC}: $(tr '\n' ' ' < "${T}/wf-no-base-ci/marks/ran")"; fi
  # una parte de las suites corre el public-ci.sh de la base en un pedido y en la cola, igual
  wf_case pr-suites 1 pull_request 1 suites-2-of-5
  if [ "$(cat "${T}/wf-pr-suites.rc")" = 0 ] && grep -q '^base .*--base ' "${T}/wf-pr-suites/marks/ran"; then
    ok "T1 en un pedido la parte suites-2-of-5 corre el public-ci.sh de la base"
  else no "T1 en un pedido la parte suites-2-of-5 no corrió la base: $(tr '\n' ' ' < "${T}/wf-pr-suites/marks/ran")"; fi
  wf_case queue-suites 1 merge_group 1 suites-2-of-5
  if [ "$(cat "${T}/wf-queue-suites.rc")" = 0 ] && grep -q '^base .*--base ' "${T}/wf-queue-suites/marks/ran"; then
    ok "T1 en la cola la parte suites-2-of-5 corre el public-ci.sh de la base"
  else no "T1 en la cola la parte suites-2-of-5 no corrió la base: $(tr '\n' ' ' < "${T}/wf-queue-suites/marks/ran")"; fi
  # A429 la marca de copia ajena llega al public-ci.sh de la base: true en un pedido de otro repo o sin repo de punta,
  # false en uno propio y en la cola
  # 🔴 Falla con: un paso que no exporta la marca, o que cuenta como propio un pedido de otra copia
  wf_case fork-ajena 1 pull_request 1 checks otra/harness
  is "A429 un pedido de una copia ajena: la base recibe la marca en true" "true" "$(cat "${T}/wf-fork-ajena/marks/fork" 2>/dev/null)"
  wf_case fork-borrada 1 pull_request 1 checks ""
  is "A429 un pedido cuya copia ya no existe cuenta como ajeno" "true" "$(cat "${T}/wf-fork-borrada/marks/fork" 2>/dev/null)"
  is "A429 un pedido propio: false" "false" "$(cat "${T}/wf-with-script/marks/fork" 2>/dev/null)"
  is "A429 la cola con un pedido de una rama del repo: false" "false" "$(cat "${T}/wf-queue-suites/marks/fork" 2>/dev/null)"
  # A438 en la cola el evento no trae el pedido: la marca sale de la historia. Cada pedido del grupo entra como un commit
  # de mezcla cuyo segundo padre es su punta, y esa punta tiene que ser la de una rama del repo, sin las de la propia cola.
  # Un pedido de otra copia (que llegó a la cola con un cambio de base, sin que corriera su CI) sale true
  # 🔴 Falla con: una cola que no mira la historia, que cuenta la rama temporal de la cola como del repo, o que no cierra
  #    cuando no hay segundo padre
  wf_case queue-ajena 1 merge_group 1 checks otra/harness
  is "A438 la cola con un pedido de otra copia: true" "true" "$(cat "${T}/wf-queue-ajena/marks/fork" 2>/dev/null)"
  is "A438 …y la cola sigue corriendo la base" 0 "$(cat "${T}/wf-queue-ajena.rc")"
  wf_case queue-rama-de-cola 1 merge_group 1 checks otra/harness rama-de-cola
  is "A438 una punta ajena que coincide con una rama de la propia cola no cuenta como del repo: true" "true" "$(cat "${T}/wf-queue-rama-de-cola/marks/fork" 2>/dev/null)"
  wf_case queue-sin-mezcla 1 merge_group 1 checks acme/harness sin-mezcla
  is "A438 un pedido que entra sin commit de mezcla (sin segundo padre): true, aunque sea del repo" "true" "$(cat "${T}/wf-queue-sin-mezcla/marks/fork" 2>/dev/null)"
  wf_case queue-grupo 1 merge_group 1 checks acme/harness grupo
  is "A438 un grupo con un pedido de otra copia adelante y uno del repo en la punta: true" "true" "$(cat "${T}/wf-queue-grupo/marks/fork" 2>/dev/null)"
  wf_case queue-grupo-propio 1 merge_group 1 checks acme/harness grupo-propio
  is "A438 un grupo de dos pedidos del repo: false (no frena a los nuestros)" "false" "$(cat "${T}/wf-queue-grupo-propio/marks/fork" 2>/dev/null)"
  wf_case queue-sin-evento-ajena 1 merge_group 1 checks otra/harness sin-evento
  is "A438 un evento sin pedido ni cola, con una punta de otra copia: true" "true" "$(cat "${T}/wf-queue-sin-evento-ajena/marks/fork" 2>/dev/null)"
  # ── T3 · PublicCi_Workflow_RamaDeArranqueDeVuelta_Rojo — la rama que corría los controles del pedido
  #    cuando la base no traía el guion, de vuelta, o el freno quitado: rojo en base-controls ──
  altered "con la rama de arranque de vuelta" "base-controls" 'return t.replace(/^( *)git cat-file -e "\$\{BASE\}:scripts\/ci\/run-base-controls\.sh" \|\| .*\n((?:.*\n){2})/m,
    (m, s, two) => s + "if git cat-file -e \"${BASE}:scripts/ci/run-base-controls.sh\"; then\n" + two.replace(/^(?=.)/gm, "  ")
      + s + "else\n" + s + "  bash scripts/ci/public-ci.sh --clean-machine --range \"origin/${BASE_REF#refs/heads/}...HEAD\"\n" + s + "fi\n");'
  altered "sin frenar una base sin el guion" "base-controls" 'return t.replace(/^ *git cat-file -e "\$\{BASE\}:scripts\/ci\/run-base-controls\.sh" \|\| .*\n/m, "");'
  # ── T4 · PublicCi_Guia_SinRamaDeArranque — la guía de detalle dice que sin el guion `ci.yml` frena ──
  DETAIL="${ROOT}/guides/maintaining/pieces-in-detail.md"
  if [ -f "${DETAIL}" ]; then
    lacks "T4 la guía de detalle ya no habla de la rama de arranque" "${DETAIL}" "rama de arranque"
    has "T4 …y dice que sin el guion en la base ci.yml frena en rojo" "${DETAIL}" "Si la base no trae este guion, \`ci.yml\` frena en rojo «no pude correr»"
  fi

  # no pudo leer: 2, no un verde
  node "${CHECK}" "${T}/alt/no-such-file.yml" > "${T}/check.out" 2>&1; is "T22 un archivo que no existe sale 2 (no pude leer)" 2 "$?"
  node "${CHECK}" > "${T}/check.out" 2>&1; is "T22 sin archivo sale 2" 2 "$?"
  : > "${T}/alt/empty.yml"; node "${CHECK}" "${T}/alt/empty.yml" > "${T}/check.out" 2>&1; is "T22 un archivo vacío sale 2" 2 "$?"
fi

# T27 · el guion del ensayo de Windows: un escenario que no es de la lista, o sin carpeta, es un error de uso (2), y no
#       arma nada. Los cuatro de la lista son los del trabajo `windows` de ci.yml.
REH="${ROOT}/scripts/ci/windows-rehearsal.js"
node "${REH}" --scenario portable --work "${T}/reh" > "${T}/reh.out" 2>&1; is "T27 un escenario fuera de la lista sale 2" 2 "$?"
node "${REH}" --scenario all > "${T}/reh.out" 2>&1; is "T27 sin --work sale 2" 2 "$?"
if [ -e "${T}/reh" ]; then no "T27 con un error de uso armó la carpeta"; else ok "T27 con un error de uso no armó nada"; fi
is "T27 los escenarios del guion" "all,waiver,old-node,npx" "$(node -e 'process.stdout.write(require(process.argv[1]).SCENARIOS.join(","))' "${REH}")"

# T31 · el paso de la calidad del pedido (T-862), sacado del ci.yml real y corrido con `bash -e` sobre un repo de juguete:
#       corre el guion de la BASE aunque el pedido traiga otro, sale con su código, en la cola también (con la base del
#       grupo), no hace nada en un push a main, y con
#       una base que todavía no lo trae sale verde y lo dice
# 🔴 Falla con: un pedido que se aprueba a sí mismo con su propia versión del guion
QSTEP="${T}/quality-step.sh"
awk '/^      - name: Calidad del pedido$/ { s = 1; next }
  s && /^        run: \|$/ { r = 1; next }
  r && /^          / { sub(/^          /, ""); print; next }
  r { exit }' "${CI_YML}" > "${QSTEP}"
QGATE="integrations/github/scripts/pr-quality-gate.js"
QREPO="${T}/quality-repo"
# sin el GIT_DIR de quien llama: toda la suite corre con él apuntando a otro repo
QCLEAN="env -u GIT_DIR -u GIT_INDEX_FILE -u GIT_WORK_TREE -u GIT_COMMON_DIR"
qgit() { ${QCLEAN} git -c maintenance.auto=false -c gc.auto=0 -c user.name=lab -c user.email=lab@example.invalid -C "${QREPO}" "$@"; }
# quality_case <evento> <hereda> <base con el guion: 1|0|no-esta>, en la cola con la base del grupo en BASE_SHA → «rc=<n> <lo que dijo el guion que corrió>»
quality_case() {
  local d="${T}/quality-run"
  rm -rf "${QREPO}" "${d}"; mkdir -p "${QREPO}" "${d}"
  qgit init -q -b main
  mkdir -p "${QREPO}/${QGATE%/*}"
  if [ "$3" = 1 ]; then printf 'console.log("guion=base"); process.exit(1);\n' > "${QREPO}/${QGATE}"; else echo x > "${QREPO}/a"; fi
  qgit add -A; qgit commit -q -m base
  local grupo=""
  if [ "$1" = merge_group ]; then grupo="$(qgit rev-parse HEAD)"; elif [ "$3" != no-esta ]; then qgit update-ref refs/remotes/origin/main HEAD; fi
  mkdir -p "${QREPO}/${QGATE%/*}"; printf 'console.log("guion=pedido"); process.exit(0);\n' > "${QREPO}/${QGATE}"
  qgit add -A; qgit commit -q -m pedido
  ( cd "${QREPO}" && GITHUB_EVENT_NAME="$1" INHERIT="$2" BASE_REF=main BASE_SHA="${grupo}" RUNNER_TEMP="${d}" ${QCLEAN} bash -e "${QSTEP}" > "${d}/log" 2>&1 )
  echo "rc=$? $(grep -oE 'guion=[a-z]+|todavía no trae|verde heredado|fuera de un pedido|no encuentro la base' "${d}/log" | head -n 1)"
}
if [ -s "${QSTEP}" ]; then
  is "T31 en un pedido corre el guion de la base, no el del pedido, y sale con su código" "rc=1 guion=base" "$(quality_case pull_request "" 1)"
  is "T31 con una base que todavía no trae el guion sale verde y lo dice" "rc=0 todavía no trae" "$(quality_case pull_request "" 0)"
  is "T31 sin encontrar la base es rojo" "rc=1 no encuentro la base" "$(quality_case pull_request "" no-esta)"
  is "T31 en la cola corre el guion de la base del grupo: un pedido medido contra otra base no entra por su verde" "rc=1 guion=base" "$(quality_case merge_group "" 1)"
  is "T31 en la cola, con una base que todavía no trae el guion, sale verde y lo dice" "rc=0 todavía no trae" "$(quality_case merge_group "" 0)"
  is "T31 en un push a main no hay nada que mirar" "rc=0 fuera de un pedido" "$(quality_case push "" 1)"
  is "T31 con el verde heredado no mira" "rc=0 verde heredado" "$(quality_case pull_request si 1)"
else
  no "T31 no encuentro el paso de la calidad del pedido en ${CI_YML#${ROOT}/}"
fi

# T28 · el veredicto (`public-ci`), su bloque `run` sacado del ci.yml real y corrido con `bash -e`: en un pedido en
#       borrador sale rojo aunque los demás digan «skipped» (salteado contaría como aprobado); fuera del borrador
#       manda el resultado de cada job, como siempre. Qué trabajo se saltea lo dice el `if:` de cada uno.
awk '/^      - name: Todos los jobs terminaron bien$/ { s = 1; next }
  s && /^        run: \|$/ { r = 1; next }
  r && /^          / { sub(/^          /, ""); print; next }
  r { exit }' "${CI_YML}" > "${T}/verdict.sh"
grep -q 'DRAFT' "${T}/verdict.sh" || no "T28 no encuentro el bloque run del veredicto en ${CI_YML#${ROOT}/}"
# verdict <draft> <evento> <checks> <installer-floor> <windows> [otro]: RESULTS es la junta, como `needs.*.result`; el de
# `windows-pr` sale de WPR, y el del paso de la calidad (no es un trabajo: no está en la junta) de QLT (verdes si no se dicen)
verdict() {
  local wpr="${WPR:-success}" qlt="${QLT-success}"
  DRAFT="$1" GITHUB_EVENT_NAME="$2" CHECKS="$3" WINDOWS_PR="${wpr}" QUALITY="${qlt}" RESULTS="$3 $4 $5 ${wpr}${6:+ $6}" bash -e "${T}/verdict.sh" > "${T}/verdict.out" 2>&1; echo "$?"
}
is "T28 en borrador, con todo salteado, el veredicto es rojo" 1 "$(verdict true pull_request skipped skipped skipped)"
grep -q 'borrador' "${T}/verdict.out" && ok "T28 el rojo del borrador dice que la CI corre al sacarlo del borrador" || no "T28 el rojo del borrador no lo explica: $(cat "${T}/verdict.out")"
is "T28 en borrador es rojo aunque todo diga success" 1 "$(verdict true pull_request success success success)"
is "T28 fuera del borrador, todo success es verde" 0 "$(verdict false pull_request success success success)"
is "T28 fuera del borrador, todo salteado es rojo" 1 "$(verdict false pull_request skipped skipped skipped)"
is "T28 en la cola y en main (sin pedido: DRAFT false) todo success es verde" 0 "$(verdict false merge_group success success success)"
# ART-VERIF-06: en un pedido el piso del instalador y el ensayo de Windows no piden máquina (su `if:` los saltea), y el
# veredicto acepta «salteado» SÓLO para esos dos y SÓLO en un pedido; checks manda siempre
is "T28 en un pedido, checks verde y los dos de la cola salteados, es verde" 0 "$(verdict false pull_request success skipped skipped)"
is "T28 en un pedido, checks salteado es rojo" 1 "$(verdict false pull_request skipped skipped skipped)"
is "T28 en un pedido, checks rojo es rojo aunque los otros se salteen" 1 "$(verdict false pull_request failure skipped skipped)"
is "T28 en un pedido, Windows rojo es rojo" 1 "$(verdict false pull_request success skipped failure)"
is "T28 en un pedido, el piso cancelado es rojo" 1 "$(verdict false pull_request success cancelled skipped)"
is "T28 en un pedido, un job que se sume después y falle es rojo" 1 "$(verdict false pull_request success skipped skipped failure)"
is "T28 en un pedido, un job que se sume después y se cancele es rojo" 1 "$(verdict false pull_request success skipped skipped cancelled)"
is "T28 en la cola, el piso salteado es rojo" 1 "$(verdict false merge_group success skipped success)"
is "T28 en la cola, Windows salteado es rojo" 1 "$(verdict false merge_group success success skipped)"
is "T28 en un push a main (el merge de un administrador), Windows salteado es rojo" 1 "$(verdict false push success success skipped)"
# T-712: Windows en cada pedido corre en el pedido, y ahí no vale salteado
is "T29 en un pedido, windows-pr salteado es rojo" 1 "$(WPR=skipped verdict false pull_request success skipped skipped)"
is "T29 en un pedido, windows-pr rojo es rojo" 1 "$(WPR=failure verdict false pull_request success skipped skipped)"
is "T29 en un pedido, windows-pr cancelado es rojo" 1 "$(WPR=cancelled verdict false pull_request success skipped skipped)"
# T-862: la calidad del pedido manda en el pedido, y ahí tampoco vale salteada
is "T30 en un pedido, la calidad roja es rojo" 1 "$(QLT=failure verdict false pull_request success skipped skipped)"
is "T30 en un pedido, la calidad salteada es rojo" 1 "$(QLT=skipped verdict false pull_request success skipped skipped)"
is "T30 en la cola, la calidad salteada es rojo" 1 "$(QLT=skipped verdict false merge_group success success success)"
# T-2091: la calidad es un paso de public-ci. En la cola y en el pedido que sólo suma una constancia (hereda: el paso sale
# verde sin mirar) tiene que medir o heredar, nunca saltearse: lo que no corrió no llega como «success»
is "T30 en la cola, la calidad medida en verde es verde @ficha-T-2091" 0 "$(QLT=success verdict false merge_group success success success)"
is "T30 en la cola, la calidad cancelada es rojo @ficha-T-2091" 1 "$(QLT=cancelled verdict false merge_group success success success)"
is "T30 en un pedido que sólo suma una constancia, la calidad heredada es verde @ficha-T-2091" 0 "$(QLT=success verdict false pull_request success skipped skipped)"
is "T30 en un pedido que sólo suma una constancia, la calidad salteada es rojo @ficha-T-2091" 1 "$(QLT=skipped verdict false pull_request success skipped skipped)"
is "T30 sin resultado de la calidad (el paso no existió) es rojo @ficha-T-2091" 1 "$(QLT= verdict false pull_request success skipped skipped)"
is "T30 en un push a main, la calidad salteada es rojo @ficha-T-2091" 1 "$(QLT=skipped verdict false push success success success)"
is "T29 en la cola, windows-pr salteado es rojo" 1 "$(WPR=skipped verdict false merge_group success success success)"
is "T29 en borrador, windows-pr salteado: rojo por el borrador, como siempre" 1 "$(WPR=skipped verdict true pull_request skipped skipped skipped)"

echo ""
if [ "${FAILS}" -eq 0 ] && [ "${TOTAL}" -gt 0 ]; then echo "✅ public-ci.test: ${TOTAL} verificaciones verdes"; exit 0; fi
echo "❌ public-ci.test: ${FAILS} de ${TOTAL} verificaciones en rojo"; exit 1
