# base-controls-lab.sh — el juguete y los ayudantes de las suites de scripts/ci/run-base-controls.sh.
#
# Los cargan base-controls.test.sh, base-controls-approvals.test.sh y base-controls-signed-rules.test.sh (una sola suite
# partida en tres, T-1244): la carpeta temporal, los veredictos (ok, no, is, has, lacks), el git de la suite, la base de
# juguete (make_base, pr, commit, run), la firma (hash_de, firma), el inventario (inv), la ventana de prueba del click
# (aprobar_con_click) y la regla sin pasada (t55_base). Cada suite pone `set -uo pipefail` y la carga con `.`.
#
# casa-de-prueba: HOME es una carpeta vacía dentro de la temporal de la suite (el guion no lee nada de la casa), como
# antes de partirla; la borra el trap de salida.

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
SCRIPT="${ROOT}/scripts/ci/run-base-controls.sh"
T="$(mktemp -d "${TMPDIR:-/tmp}/base-controls-test.XXXXXX")"
T="$(cd "${T}" && pwd -P)"
trap 'rm -rf "${T}"' EXIT
mkdir -p "${T}/home"
export HOME="${T}/home" USERPROFILE="${T}/home"   # en Windows, node lee la casa de USERPROFILE
unset XDG_CONFIG_HOME GIT_DIR GIT_INDEX_FILE GIT_WORK_TREE GIT_COMMON_DIR

TOTAL=0; FAILS=0
ok() { TOTAL=$((TOTAL + 1)); echo "✅ $1"; }
no() { TOTAL=$((TOTAL + 1)); FAILS=$((FAILS + 1)); echo "❌ $1"; }
is() { if [ "$2" = "$3" ]; then ok "$1"; else no "$1 — esperaba «${2}» y dio «${3}»"; fi; }
has() { if grep -qF -- "$3" "$2" 2>/dev/null; then ok "$1"; else no "$1 — no aparece «${3}»: $(tail -n 12 "$2" 2>/dev/null | tr '\n' ' ')"; fi; }
lacks() { if grep -qF -- "$3" "$2" 2>/dev/null; then no "$1 — aparece «${3}»"; else ok "$1"; fi; }
# git de la suite: fecha fija y sin mantenimiento automático (un repo que se reempaqueta solo cambia entre dos lecturas)
export GIT_AUTHOR_DATE='2026-01-01T00:00:00Z' GIT_COMMITTER_DATE='2026-01-01T00:00:00Z'
lab_git() { git -c user.email=t@t -c user.name=t -c commit.gpgsign=false -c init.defaultBranch=main -c maintenance.auto=false -c gc.auto=0 "$@"; }

[ -f "${SCRIPT}" ] || { no "no existe scripts/ci/run-base-controls.sh"; echo "❌ base-controls: ${FAILS} de ${TOTAL}"; exit 1; }

# ── el juguete ───────────────────────────────────────────────────────────────────────────────────────────────────────
# make_base <carpeta>: la base, en main. El pre-commit llama al control; el control lee su regla (modo y lista) del disco.
make_base() {
  local r="$1"
  mkdir -p "${r}/.githooks" "${r}/scripts/ci" "${r}/.github/workflows" "${r}/docs"
  cat > "${r}/.githooks/pre-commit-checks" <<'SH'
#!/usr/bin/env bash
REPO_ROOT="$(git rev-parse --show-toplevel)"
bash "$REPO_ROOT/scripts/ci/toy-check.sh" || exit 1
SH
  cat > "${r}/scripts/ci/toy-check.sh" <<'SH'
#!/usr/bin/env bash
# el control de juguete: frena la palabra PROHIBIDO en lo que trae el commit, salvo en los archivos de su lista
REPO_ROOT="$(git rev-parse --show-toplevel)"
WORD="PROHIBIDO"
node -e '
const fs = require("fs"); const { execFileSync } = require("child_process");
const [root, word] = process.argv.slice(1);
const rules = JSON.parse(fs.readFileSync(root + "/scripts/ci/toy-rules.json", "utf8"));
const files = execFileSync("git", ["-C", root, "diff", "--cached", "--name-only", "--diff-filter=ACMR"]).toString().split("\n").filter(Boolean);
let bad = 0;
for (const f of files) {
  if (f.startsWith("scripts/") || f.startsWith(".")) continue;
  const text = execFileSync("git", ["-C", root, "show", ":" + f]).toString();
  if (text.includes(word) && !(rules.allow || []).includes(f)) { console.log("toy: " + word + " en " + f); bad++; }
}
process.exit(bad && rules.mode === "block" ? 1 : 0);
' "$REPO_ROOT" "$WORD"
SH
  printf '%s\n' '{ "mode": "block", "allow": ["docs/permitido.txt"] }' > "${r}/scripts/ci/toy-rules.json"
  printf '%s\n' '{ "names": ["uno"] }' > "${r}/scripts/ci/toy-names.json"
  cat > "${r}/scripts/ci/controls-from-base.json" <<'JSON'
{
  "hook": ".githooks/pre-commit-checks",
  "passes": [
    { "name": "pre-commit", "mode": "index", "cmd": ["bash", ".githooks/pre-commit-checks"] }
  ],
  "controls": [
    { "name": "toy", "script": "scripts/ci/toy-check.sh", "rules": ["scripts/ci/toy-rules.json", "scripts/ci/toy-names.json"] },
    { "name": "base-controls", "script": "scripts/ci/run-base-controls.sh", "rules": ["scripts/ci/controls-from-base.json"] }
  ],
  "content": [],
  "workflows": [
    { "path": ".github/workflows/ci.yml", "must_contain": ["run-base-controls"] }
  ],
  "approvals": ".tycon/control-changes.jsonl"
}
JSON
  cp "${SCRIPT}" "${r}/scripts/ci/run-base-controls.sh"
  printf '%s\n' 'name: ci' 'jobs: { ci: { steps: [ { run: "bash run-base-controls" } ] } }' > "${r}/.github/workflows/ci.yml"
  printf 'nada\n' > "${r}/docs/leeme.txt"
  ( cd "${r}" && lab_git init -q . && lab_git add -A && lab_git commit -qm base ) > /dev/null 2>&1
}
# pr <carpeta>: abre la rama del pedido
pr() { lab_git -C "$1" checkout -q -b pedido; }
commit() { lab_git -C "$1" add -A > /dev/null 2>&1; lab_git -C "$1" commit -qm "${2:-pedido}" > /dev/null 2>&1; }
# run <carpeta> <salida> [args…]: la revisión del pedido contra main; deja el exit en RC
run() {
  local r="$1" out="$2"; shift 2
  bash "${SCRIPT}" run --root "${r}" --base main --range main...pedido "$@" > "${out}" 2>&1; RC=$?
}
# hash_de '<entradas json>': el hash de una constancia, como lo calcula el guion
hash_de() { node -e 'const e=JSON.parse(process.argv[1]);const t=e.map(x=>`${x.path}\t${x.blob}\n`).sort().join("");console.log(require("crypto").createHash("sha256").update(t).digest("hex"))' "$1"; }
# firma '<entradas json>': la constancia de esas entradas, en una línea, como la escribe el dueño desde su terminal
firma() { node -e 'console.log(JSON.stringify({hash:process.argv[2],rules:JSON.parse(process.argv[1]),at:"2026-10-17",by:"dueño"}))' "$1" "$(hash_de "$1")"; }
# la carpeta de constancias del juguete (una firma por archivo)
CARPETA='.tycon/control-changes/'
# pendiente <repo> <salida>: lo que la revisión va a pedir firmar (`pending`); deja la salida en el archivo
pendiente() { bash "${SCRIPT}" pending --root "$1" --base main --range main...pedido > "$2" 2>&1; }
# inv <carpeta> <cuerpo JS sobre j>: edita el inventario del juguete
inv() { node -e 'const f=process.argv[1];const j=JSON.parse(require("fs").readFileSync(f,"utf8"));new Function("j","f","require",process.argv[2])(j,f,require);require("fs").writeFileSync(f,JSON.stringify(j,null,2))' "$1/scripts/ci/controls-from-base.json" "$2"; }
# la ventana de prueba (8.176): una copia de scripts/ donde lib/owner-window.js contesta el click de la persona
V="${T}/ventana-de-prueba"; mkdir -p "${V}/scripts"; cp -R "${ROOT}/scripts/ci" "${ROOT}/scripts/lib" "${V}/scripts/"
cat > "${V}/scripts/lib/owner-window.js" <<'JS'
// la ventana de prueba: contesta el click de la persona y anota qué firma y qué comando le pidió el guion
module.exports = { exigir: (o) => { require('fs').writeFileSync(process.env.TEST_WINDOW_SEEN, JSON.stringify({ firma: o.firma, argv: o.argv })); return { codigo: 0, via: 'click', registro: {} }; } };
JS
# aprobar_con_click <repo> <salida de pending>: corre el `approve` que dio pending, con la ventana de prueba; deja RC
aprobar_con_click() {
  local cmd args
  cmd="$(sed -n 's/^la firma, desde la sesión ([^)]*): //p' "$2" | head -n 1)"
  args="${cmd#* approve }"
  [ -n "${cmd}" ] && [ "${args}" != "${cmd}" ] || { RC=sin-comando; return; }
  eval "set -- ${args}"
  TEST_WINDOW_SEEN="${T}/ventana-vista.json" bash "${V}/scripts/ci/run-base-controls.sh" approve "$@" > "${T}/click.out" 2>&1; RC=$?
}
# formas_de_juguete <carpeta> '<json de las formas>': le pone al juguete el detector real (con la biblioteca de git que
# carga) y una lista propia de formas
# (`{ "forms": [ … ] }`); sin ella el juguete no trae la lista y las formas «no aplican»
formas_de_juguete() {
  mkdir -p "$1/scripts/lib"
  cp "${ROOT}/scripts/lib/signature-forms.js" "${ROOT}/scripts/lib/clean-git-env.js" "$1/scripts/lib/"
  printf '%s\n' "$2" > "$1/scripts/lib/signature-forms.json"
  # como en el inventario real, la lista y su detector son reglas del juez: el juez las nombra, y sin clasificar el
  # inventario no cuadra
  node -e 'const fs=require("fs");const f=process.argv[1];const j=JSON.parse(fs.readFileSync(f,"utf8"));const c=j.controls.find((x)=>x.name==="base-controls");for(const p of ["scripts/lib/signature-forms.js","scripts/lib/signature-forms.json"]) if(!c.rules.some((r)=>(r.path||r)===p)) c.rules.push({path:p});fs.writeFileSync(f,JSON.stringify(j,null,2))' "$1/scripts/ci/controls-from-base.json"
}
# una forma que firma en cada cambio los archivos que nombra
firma_siempre_json() { node -e 'console.log(JSON.stringify({forms:[{id:7,text:"forma de juguete: firma en cada cambio",rules:[{paths:process.argv.slice(1),change:"touches"}]}]}))' "$@"; }
# firma_siempre <ruta>: «si» si la lista REAL de las formas pide la constancia en cada cambio de esa ruta (una regla
# «touches» que la nombra), «no» si no
firma_siempre() {
  node -e 'const sf = require(require("path").join(process.argv[1], "scripts/lib/signature-forms.js")); console.log(sf.firmaEnCadaCambio(process.argv[2], { repo: process.argv[1] }) ? "si" : "no");' "${ROOT}" "$1"
}
# t55_base <carpeta> <1|0>: el juguete con una regla que ninguna pasada lee (con o sin una forma que la firma siempre), y
# el pedido que la cambia
t55_base() {
  make_base "$1"
  [ "$2" = 1 ] && formas_de_juguete "$1" "$(firma_siempre_json docs/modo.yaml)"
  printf 'scope: all\n' > "$1/docs/modo.yaml"
  node -e 'const f=process.argv[1];const j=JSON.parse(require("fs").readFileSync(f,"utf8"));const c=j.controls.find(x=>x.name==="base-controls");c.rules.push({path:"docs/modo.yaml",optional:true});require("fs").writeFileSync(f,JSON.stringify(j,null,2))' "$1/scripts/ci/controls-from-base.json" "$2"
  commit "$1" "regla sin pasada"
  pr "$1"; printf 'scope: touched\n' > "$1/docs/modo.yaml"; commit "$1"
}
