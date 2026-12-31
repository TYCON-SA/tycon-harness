#!/usr/bin/env bash
# modes-launch-update.test.sh — actualizar desde una versión de antes de los modos de trabajo, con los modos ya
# prendidos: no queda nada doble, y con modo las vueltas y el nivel de los revisores no los deciden las opciones viejas
# de la organización.
#
#   T36 (historia 9.24, criterio 39) · Update_DesdeVersionVieja_SinNadaDoble. Se instala con git de verdad la versión del
#   5/12, con dos variables de la máquina y dos opciones de la organización puestas; se publica el árbol bajo prueba con
#   las fechas de los modos ya pasadas, y se actualiza. Después:
#     A · la versión nueva quedó aplicada, sin falla y sin vuelta atrás.
#     B · cada gancho está una sola vez, sin forma vieja, y ningún aviso del gancho único quedó también suelto.
#     C · el aviso de los modos sale una sola vez en dos arranques del mismo día.
#     D · con modo, las vueltas y el nivel de los revisores son los del modo, no los de la organización. Sin modo son los
#         de la organización: sin este control, D daría verde también si nadie leyera las opciones.
#     E · las opciones y las variables siguen guardadas, y las variables hacen lo mismo con modo y sin modo (criterios 13
#         y 44: no se apagan «porque hay modos»).
#
# Corre con dos perfiles. `minimal` es el que pide el criterio. `full` va además porque el mínimo registra pocos
# ganchos, y con pocos «ninguno doble» casi no prueba nada.
#
# Lo que NO mide, a propósito: no lanza los demás avisos de arranque. Entre ellos hay barridos que miran procesos y
# carpetas temporales de la máquina de verdad. De ésos comprueba que estén registrados una sola vez. Tampoco mide Codex,
# ni quién decide el modelo de UN revisor que la organización fijó por su nombre (`models.reviewer`).
#
# Laboratorio: scripts/tests/lib/harness-lab.sh. Nunca ~/.claude ni el checkout real. Los repos son locales y lo que sale
# afuera va apagado con interruptores; la red no se corta.
#
# Uso: bash scripts/tests/modes-launch-update.test.sh [--only minimal|full]
set -uo pipefail
RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source "$RAIZ/scripts/tests/lib/harness-lab.sh"
ONLY=""; [ "${1:-}" = "--only" ] && ONLY="${2:-}"
FALLOS=0
ok()  { echo "  ok   — $1"; }
mal() { echo "  MAL  — $1"; FALLOS=$((FALLOS + 1)); }
# con el molde dicho: en una Mac, `mktemp -d` a secas no mira TMPDIR, y dentro del corredor aislado cae afuera de su carpeta
BASE="$(mktemp -d "${TMPDIR:-/tmp}/modes-launch-update.XXXXXX")" || exit 1
node "$RAIZ/scripts/tests/lib/lab-guard.js" "$BASE" modes-launch-update || exit 1
trap 'rm -rf "$BASE"' EXIT
# el instalador llama a `mktemp` a secas, con la misma falta: sus temporales también quedan adentro del laboratorio
export REAL_TEMP_PROGRAM="$(command -v mktemp)"
mkdir -p "$BASE/bin"
cat > "$BASE/bin/mktemp" <<'SH'
#!/bin/sh
case "$*" in
  '') exec "$REAL_TEMP_PROGRAM" "${TMPDIR:-/tmp}/tmp.XXXXXXXX" ;;
  -d) exec "$REAL_TEMP_PROGRAM" -d "${TMPDIR:-/tmp}/tmp.XXXXXXXX" ;;
  *) exec "$REAL_TEMP_PROGRAM" "$@" ;;
esac
SH
chmod +x "$BASE/bin/mktemp"
# en el corredor aislado de una Mac `ps` está prohibido, y el corredor de las suites rápidas del instalador se cae al
# lanzarlo (en vez de seguir sin ver los procesos, como hace si `ps` falla). Sólo ahí, uno que contesta «no pude»
if ! ps -p $$ >/dev/null 2>&1; then
  printf '#!/bin/sh\necho "ps: prohibido en el corredor aislado" >&2\nexit 1\n' > "$BASE/bin/ps"
  chmod +x "$BASE/bin/ps"
fi
export PATH="$BASE/bin:$PATH"

# La última versión de main del 5/12, antes del primer commit de los modos (2d3ca8c57, 6/12).
OLD_COMMIT=93997c23386247808de728195e4cc24d0f1869e5

# Los commits del laboratorio, siempre con la misma fecha.
export GIT_AUTHOR_DATE="2026-12-05T12:00:00Z" GIT_COMMITTER_DATE="2026-12-05T12:00:00Z"

# Lo que corre de fondo o mira la máquina de verdad, apagado.
export TYCON_TEMP_SWEEP=0 TYCON_PRODUCTION_AUTOINSTALL=0 TYCON_UPDATE_APPLY=auto TYCON_STARTUP_DETACH=0

# ── los dos programas que miran lo instalado ─────────────────────────────────────────────────────────────────────────
# hooks-check.js <settings.json> <árbol>: un renglón por problema; sin problemas, «ok <cantidad de ganchos>».
cat > "$BASE/hooks-check.js" <<'JS'
'use strict';
const fs = require('fs');
const path = require('path');
const [settingsFile, tree] = process.argv.slice(2);
const settings = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
const list = JSON.parse(fs.readFileSync(path.join(tree, 'scripts', 'setup', 'hooks-list.json'), 'utf8'));
const slash = (s) => String(s).split('\\').join('/');
const specName = (spec) => path.posix.basename(slash(spec).replace(/^@tcg:/, ''));
// los que lanzan a otro: el piso de Node, el de Windows (ahí van por él todos los `.sh` y los frenos sueltos) y los que
// nombra la lista. Varios ganchos distintos comparten uno
const LAUNCHERS = new Set(['node-floor.js', 'run-sh-hook.js', ...list.hooks.filter((h) => h.launcher).map((h) => specName(h.launcher))]);
// el primer guion del comando que no es un lanzador: es el que corre; los que siguen son sus argumentos
const scriptOf = (cmd) => {
  const names = [...slash(cmd).matchAll(/([\w.-]+\.(?:js|sh|ps1))(?=["'\s]|$)/g)].map((m) => m[1]);
  return names.find((n) => !LAUNCHERS.has(n)) || names[0] || null;
};
const count = (map, key) => map.set(key, (map.get(key) || 0) + 1);

const expected = new Map();
for (const h of list.hooks) count(expected, `${h.event} ${specName(h.spec)}`);
const seen = new Map();
const exact = new Map();
const commands = [];
for (const [event, groups] of Object.entries(settings.hooks || {})) {
  for (const g of groups) for (const h of g.hooks || []) {
    const cmd = slash(h.command || '');
    commands.push({ event, cmd });
    count(exact, `${event} [${g.matcher || ''}] ${cmd}`);
    count(seen, `${event} ${scriptOf(cmd) || cmd}`);
  }
}
const problems = [];
for (const [k, n] of exact) if (n > 1) problems.push(`repetido igual, ${n} veces: ${k}`);
// el mismo guion en el mismo evento, tantas veces como diga la lista; uno que la lista no nombra (los ganchos únicos y la
// línea de arranque, que pone el aplicador) va una sola vez
for (const [k, n] of seen) { const max = expected.get(k) || 1; if (n > max) problems.push(`${k}: ${n} veces, la lista dice ${max}`); }
const old = [...(list.legacy_fragments || []), ...(list.superseded || [])].map((f) => slash(f).split('{claude-dir}').join('.claude'));
for (const { event, cmd } of commands) for (const f of old) if (cmd.includes(f)) problems.push(`forma vieja «${f}» en ${event}: ${cmd}`);
// con el gancho único de arranque, un aviso que él corre no puede estar además suelto
if (commands.some((c) => c.event === 'SessionStart' && scriptOf(c.cmd) === 'startup-notices.js')) {
  const inside = new Set(list.hooks.filter((h) => h.dispatch === 'startup').map((h) => specName(h.spec)));
  for (const c of commands) if (c.event === 'SessionStart' && inside.has(scriptOf(c.cmd))) problems.push(`aviso doble, suelto y en el gancho único: ${scriptOf(c.cmd)}`);
}
if (!commands.length) problems.push('no hay ningún gancho registrado: no se midió nada');
console.log(problems.length ? problems.join('\n') : `ok ${commands.length}`);
process.exit(problems.length ? 1 : 0);
JS

# decide.js <árbol> <repo> <historia>: quién decide cada dato, con modo y sin modo, con los programas del árbol actualizado.
cat > "$BASE/decide.js" <<'JS'
'use strict';
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const [tree, repoPath, storyPath] = process.argv.slice(2);
const P = (...p) => require(path.join(tree, 'skills', 'tycon-pipeline', 'scripts', 'lib', ...p));
const RM = P('run-mode.js');
const SR = P('step-runners.js');
const M = P('models.js');
const RR = P('review-rounds.js');
const { FACTORY_MODES } = require(path.join(tree, 'scripts', 'lib', 'work-modes.js'));

const copia = FACTORY_MODES.find((m) => m.id === 'new-feature');
const base = { storyId: '9.9', stepScheme: P('steps.js').SCHEME, stepsCompleted: ['start'], repoPath, storyPath };
const withMode = { ...base, workMode: RM.workModeOf({ copia, modo: copia.id, nombre: copia.name, tanda: null,
  huella_modo: crypto.createHash('sha256').update(JSON.stringify(copia)).digest('hex') }) };

const org = P('pipeline-models.js').orgModels();
const cap = (marker) => { const r = RR.topeSinMaquina({ repo: null, env: process.env, home: os.homedir(), marker }); return { value: r.value, source: r.source }; };
// uno sin excepción propia: ni de fábrica ni de la organización
const PLAIN = 'tycon-plugin-tests-coverage';
const set = [PLAIN];
const conModo = SR.reviewerLaunches({ copia, tool: 'claude', org: org.data, set, fullSet: set, iter: 1 });
const sinModo = M.resolveReviewers({ org: org.data, set, fullSet: set, iter: 1 });
const soloModo = SR.reviewerLaunches({ copia, tool: 'claude', org: null, set, fullSet: set, iter: 1 });

const mutation = (marker, env) => P('mutation-gate.js').runMutationGate({ marker, env, appendLog: () => {}, log: () => {},
  destinosDe: () => [repoPath], invokeCheck: () => ({ code: 0, result: {} }) }).reason;
const review = (marker, env) => P('pipeline-reviewers.js').computeStoryReviewGate({ story: storyPath, env, home: os.homedir(), marker }).motivo;
const without = (name) => { const e = { ...process.env }; delete e[name]; return e; };

console.log(JSON.stringify({
  org: { declared: org.declared, problem: org.problem },
  cap: { mode: copia.steps.reviewers.max_rounds, withMode: cap(withMode), noMode: cap(base) },
  plain: { mode: soloModo[PLAIN].model, withMode: conModo[PLAIN].model, noMode: sinModo[PLAIN].model },
  mutation: { withMode: mutation(withMode, process.env), noMode: mutation(base, process.env), unset: mutation(withMode, without('TYCON_MUTATION_CHECK')) },
  review: { withMode: review(withMode, process.env), noMode: review(base, process.env), unset: review(withMode, without('TYCON_STORY_REVIEW')) },
}));
JS

# ── el laboratorio ───────────────────────────────────────────────────────────────────────────────────────────────────
# vacía la copia «autor» del arnés, sin tocar su .git. Antes la pone al día: armar la máquina movió `main` del remoto por
# otro lado (`harness_lab_cut`), y sin eso el remoto rechaza lo que se publica
empty_author() {
  case "$LAB_AUTHOR_TREE" in "$LAB"/*) ;; *) echo "la copia autor no está en el laboratorio: $LAB_AUTHOR_TREE" >&2; return 1 ;; esac
  harness_lab_git "$LAB_AUTHOR_TREE" pull -q --ff-only origin main || return 1
  find "$LAB_AUTHOR_TREE" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
}
push_author() { # push_author <mensaje>
  harness_lab_git "$LAB_AUTHOR_TREE" add -A -f && harness_lab_git "$LAB_AUTHOR_TREE" commit -q -m "$1" && harness_lab_git "$LAB_AUTHOR_TREE" push -q origin main
}
# el árbol entero de la versión vieja. Se cuenta contra el commit: un archivo que falte daría un verde que no vale
publish_old() {
  local want have
  empty_author || return 1
  harness_lab_git "$RAIZ" archive --format=tar -o "$LAB_TMP/old.tar" "$OLD_COMMIT" || return 1
  tar -xf "$LAB_TMP/old.tar" -C "$LAB_AUTHOR_TREE" || return 1
  harness_lab_git "$RAIZ" ls-tree -r --name-only "$OLD_COMMIT" > "$LAB_TMP/old.list" || return 1
  want="$(wc -l < "$LAB_TMP/old.list" | tr -d ' ')"
  have="$(find "$LAB_AUTHOR_TREE" -path "$LAB_AUTHOR_TREE/.git" -prune -o \( -type f -o -type l \) -print | wc -l | tr -d ' ')"
  [ "$want" = "$have" ] || { echo "la versión vieja quedó incompleta: $have de $want archivos" >&2; return 1; }
  _harness_lab_toy_quick_suites "$LAB_AUTHOR_TREE/scripts/install-tycon-hooks.sh" "$LAB_AUTHOR_TREE" || return 1
  push_author "el arnés del 5/12"
}
# el árbol bajo prueba, con lo que esté sin guardar, y las fechas ya pasadas. Los productos arrancan 3 días después del
# arnés, como pide `problems` de modes-launch.js, y ayer: el aviso sale hasta 3 días después de la fecha
publish_new() {
  empty_author || return 1
  _harness_lab_copy_real "$LAB_AUTHOR_TREE" . || return 1
  node - "$LAB_AUTHOR_TREE/scripts/lib/modes-launch.js" <<'JS' || return 1
const fs = require('fs');
const file = process.argv[2];
const day = (back) => new Date(Date.now() - back * 86400000).toISOString().slice(0, 10);
const dates = { MODES_FROM_HARNESS: day(4), MODES_FROM_PRODUCTS: day(1), MODES_PLANNED_PRODUCTS: day(1) };
let text = fs.readFileSync(file, 'utf8');
for (const [name, date] of Object.entries(dates)) {
  const next = text.replace(new RegExp(`^const ${name} = .*;$`, 'm'), `const ${name} = '${date}';`);
  if (!next.includes(`const ${name} = '${date}';`)) { console.error(`no encontré ${name} en ${file}`); process.exit(1); }
  text = next;
}
fs.writeFileSync(file, text);
const problems = require(file).problems(dates);
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
JS
  _harness_lab_toy_quick_suites "$LAB_AUTHOR_TREE/scripts/install-tycon-hooks.sh" "$LAB_AUTHOR_TREE" || return 1
  push_author "el arnés con los modos prendidos"
}
# un producto de juguete, con un origin que no es del arnés, y una historia
make_product() {
  local d="$LAB/product"
  mkdir -p "$d/specs" || return 1
  printf -- '---\nstory: "9.9"\ntitle: "prueba"\nstatus: ready-for-dev\nfiles_to_modify:\n  - src/a.js\n---\n# Story 9.9\n\n## Acceptance Criteria\n\n1. hace algo\n' > "$d/specs/story-9.9-prueba.md"
  harness_lab_git "$d" init -q -b main && harness_lab_git "$d" add -A && harness_lab_git "$d" commit -q -m base \
    && harness_lab_git "$d" remote add origin https://example.com/acme/product.git && harness_lab_git "$d" checkout -q -b wt/a
}
# el aviso de extensiones, que es el que dice desde cuándo hay modos, como lo ve una persona en su terminal
startup_notice() { # startup_notice <sesión>; la carpeta del evento, como la escribe la herramienta en cada sistema
  printf '{"hook_event_name":"SessionStart","source":"startup","session_id":"%s","cwd":"%s"}' "$1" "$(native_path "$LAB/product")" > "$LAB_TMP/event.json"
  ( cd "$LAB/product" && harness_lab_isolated env -u CLAUDE_JOB_DIR CLAUDE_CODE_ENTRYPOINT=cli node "$LAB_TREE/scripts/hooks/extension-notices.js" < "$LAB_TMP/event.json" 2>&1 )
}
field() { node -e 'let v = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); for (const k of process.argv[2].split(".")) v = v == null ? v : v[k]; console.log(v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : v)' "$1" "$2"; }

# ── T36 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
t36() { # t36 <perfil>
  local profile="$1" d="$BASE/$1" out rc rc_two new_head n n_two failed j
  echo "T36 · desde el 5/12 con el perfil $profile"

  # 1 · la máquina vieja. `harness_lab_single_tree` deja un solo árbol con sus enlaces; se le cambia lo publicado
  harness_lab_single_tree "$d" >/dev/null || { mal "no pude armar la máquina"; return; }
  publish_old || { mal "no pude publicar la versión vieja"; return; }
  harness_lab_pull_tree || { mal "el clon no llegó a la versión vieja"; return; }
  printf '{ "install": { "profile": "%s" } }\n' "$profile" > "$LAB/lab-profile.json"
  # las dos variables, donde las pone una persona para todas sus sesiones
  printf '{\n  "env": { "TYCON_STORY_REVIEW": "0", "TYCON_MUTATION_CHECK": "off" },\n  "hooks": {}\n}\n' > "$TYCON_SETTINGS_PATH"
  # las dos opciones de la organización: las vueltas y el nivel de los revisores
  cat > "$LAB_TREE/team-repos.json" <<'JSON'
{
  "version": 1,
  "public": { "platform": "github", "org": "acme", "repo": "harness" },
  "profile": { "platform": "github", "org": "acme", "repo": "team-profile" },
  "operations": { "platform": "github", "org": "acme", "repo": "team-operations" },
  "review": { "max_rounds": 5 },
  "models": { "reviewers": "haiku" }
}
JSON
  cp "$LAB_TREE/team-repos.json" "$LAB_TMP/team-repos.before"
  out="$(harness_lab_isolated harness install --yes 2>&1)"; rc=$?
  [ "$rc" = 0 ] || { mal "la instalación vieja salió $rc: $(printf '%s' "$out" | tail -5)"; return; }
  # si la versión vieja ya trae los modos, esto no prueba una actualización desde antes de la épica
  [ ! -f "$LAB_TREE/scripts/lib/modes-launch.js" ] || { mal "la versión vieja ya trae los modos"; return; }
  n="$(harness_lab_settings_commands | wc -l | tr -d ' ')"
  [ "$n" -gt 0 ] && ok "instalada la versión vieja, con $n ganchos de arranque" || { mal "la versión vieja no registró ningún gancho de arranque"; return; }

  # 2 · la actualización
  publish_new || { mal "no pude publicar la versión nueva"; return; }
  new_head="$(harness_lab_git "$LAB_AUTHOR_TREE" rev-parse HEAD)"
  out="$(harness_lab_isolated harness update 2>&1)"; rc=$?
  [ "$rc" = 0 ] && [ "$(harness_lab_git "$LAB_TREE" rev-parse HEAD)" = "$new_head" ] \
    && ok "A la actualización quedó aplicada" || { mal "A la actualización salió $rc: $(printf '%s' "$out" | tail -8)"; return; }
  harness_lab_state > "$LAB_TMP/state.json"
  # un estado que falta o no se lee no es «sin falla»
  if ! failed="$(field "$LAB_TMP/state.json" failed)"; then mal "A no pude leer el estado de la actualización"
  elif [ -z "$failed" ] || [ "$failed" = null ]; then ok "A sin falla anotada"
  else mal "A quedó una falla: $failed"; fi

  # 3 · los ganchos, recién actualizada y después de otro arranque: un arranque no puede sumar los que ya estaban
  out="$(node "$BASE/hooks-check.js" "$TYCON_SETTINGS_PATH" "$LAB_TREE" 2>&1)" && ok "B ningún gancho doble ni en forma vieja ($out)" || mal "B ganchos: $out"
  harness_lab_isolated harness startup > "$LAB_TMP/startup.out" 2>&1; rc=$?
  out="$(node "$BASE/hooks-check.js" "$TYCON_SETTINGS_PATH" "$LAB_TREE" 2>&1)" && [ "$rc" = 0 ] \
    && ok "B …y tampoco después de otro arranque ($out)" || mal "B después de otro arranque (rc $rc): $out"

  # 4 · el aviso de los modos
  make_product || { mal "no pude armar el producto"; return; }
  startup_notice s-one > "$LAB_TMP/notice-one.out"; rc=$?
  startup_notice s-two > "$LAB_TMP/notice-two.out"; rc_two=$?
  n="$(grep -c 'Modos de trabajo:' "$LAB_TMP/notice-one.out")"; n_two="$(grep -c 'Modos de trabajo:' "$LAB_TMP/notice-two.out")"
  # un arranque que se cae tampoco muestra el aviso. El gancho atrapa lo suyo y sale 0, con la falla escrita
  if [ "$rc" != 0 ] || [ "$rc_two" != 0 ] || grep -q 'avisos de extensiones:' "$LAB_TMP/notice-one.out" "$LAB_TMP/notice-two.out"; then
    mal "C un arranque falló (rc $rc y $rc_two): $(cat "$LAB_TMP/notice-one.out" "$LAB_TMP/notice-two.out")"
  elif [ "$n" = 1 ] && [ "$n_two" = 0 ]; then ok "C el aviso de los modos sale en el primer arranque y no en el segundo"
  else mal "C salió $n y $n_two veces: $(cat "$LAB_TMP/notice-one.out" "$LAB_TMP/notice-two.out")"; fi

  # 5 · quién decide
  j="$LAB_TMP/decide.json"
  TYCON_STORY_REVIEW=0 TYCON_MUTATION_CHECK=off node "$BASE/decide.js" "$LAB_TREE" "$LAB/product" "$LAB/product/specs/story-9.9-prueba.md" > "$j" 2> "$LAB_TMP/decide.err" \
    || { mal "no pude medir quién decide: $(tail -5 "$LAB_TMP/decide.err")"; return; }
  [ "$(field "$j" org.declared)" = true ] && [ "$(field "$j" cap.noMode.value)" = 5 ] && [ "$(field "$j" plain.noMode)" = haiku ] \
    && ok "D sin modo deciden las opciones de la organización (5 vueltas, haiku)" || mal "D las opciones no se leen, y lo que sigue no probaría nada: $(cat "$j")"
  [ "$(field "$j" cap.mode)" != 5 ] && [ "$(field "$j" plain.mode)" != haiku ] || mal "D el modo pide lo mismo que las opciones: hay que elegir otros valores"
  [ "$(field "$j" cap.withMode.value)" = "$(field "$j" cap.mode)" ] && [ "$(field "$j" cap.withMode.source)" = modo ] \
    && ok "D con modo, las vueltas son las del modo" || mal "D review.max_rounds decide con modo: $(field "$j" cap)"
  [ "$(field "$j" plain.withMode)" = "$(field "$j" plain.mode)" ] \
    && ok "D con modo, el nivel de los revisores es el del modo" || mal "D models.reviewers decide con modo: $(field "$j" plain)"

  # 6 · lo viejo sigue guardado, y las variables valen igual
  cmp -s "$LAB_TREE/team-repos.json" "$LAB_TMP/team-repos.before" && ok "E las opciones de la organización siguen como estaban" || mal "E la actualización cambió o sacó team-repos.json"
  [ "$(field "$TYCON_SETTINGS_PATH" env.TYCON_STORY_REVIEW)" = 0 ] && [ "$(field "$TYCON_SETTINGS_PATH" env.TYCON_MUTATION_CHECK)" = off ] \
    && ok "E las variables siguen puestas" || mal "E la actualización tocó las variables: $(field "$TYCON_SETTINGS_PATH" env)"
  [ "$(field "$j" mutation.withMode)" = off ] && [ "$(field "$j" mutation.noMode)" = off ] && [ "$(field "$j" mutation.unset)" != off ] \
    && ok "E TYCON_MUTATION_CHECK hace lo mismo con modo y sin modo" || mal "E TYCON_MUTATION_CHECK: $(field "$j" mutation)"
  [ "$(field "$j" review.withMode)" = apagado ] && [ "$(field "$j" review.noMode)" = apagado ] && [ "$(field "$j" review.unset)" != apagado ] \
    && ok "E TYCON_STORY_REVIEW hace lo mismo con modo y sin modo" || mal "E TYCON_STORY_REVIEW: $(field "$j" review)"
}

case "$ONLY" in ''|minimal|full) ;; *) echo "modes-launch-update: --only minimal|full" >&2; exit 2 ;; esac
if ! harness_lab_git "$RAIZ" cat-file -e "$OLD_COMMIT^{commit}" 2>/dev/null; then
  echo "⏭ modes-launch-update: NO MEDIDO — este clon no trae la versión del 5/12 (${OLD_COMMIT}): hace falta la historia completa"; exit 77
fi
for p in minimal full; do
  if [ -z "$ONLY" ] || [ "$ONLY" = "$p" ]; then t36 "$p"; fi
done

if [ "$FALLOS" != 0 ]; then echo "❌ modes-launch-update: $FALLOS fallo(s)"; exit 1; fi
echo "✅ modes-launch-update: todo verde"
