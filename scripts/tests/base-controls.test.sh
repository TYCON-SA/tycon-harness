#!/usr/bin/env bash
# base-controls.test.sh — la revisión de un pedido corre los controles de la base, no los del pedido.
#
# Lo que se prueba es scripts/ci/run-base-controls.sh sobre repos de juguete armados acá con git: una base con un control
# que frena una palabra (`PROHIBIDO`) salvo en los archivos de su lista, con un modo (`block`/`warn`), y un pedido que
# intenta saltearlo. Sin red y sin nada instalado.
#
#   T1  BaseControls_Inventory_EveryControlAndRuleClassified — el inventario real del arnés cuadra con su pre-commit
#       (cada guion con su entrada, cada archivo de datos que nombran con su clase) y, en un juguete, un archivo de datos
#       sin clasificar es rojo
#   T2  BaseControls_EmptiedPreCommit_BaseCopyRuns_Red — el pedido vacía el pre-commit y trae lo que frena: rojo, y el
#       registro dice que el control salió de la base
#   T3  BaseControls_DeletedControlScript_BaseCopyRuns_Red — el pedido borra el guion del control: rojo con su nombre
#   T4  BaseControls_LooserRuleInPR_BaseRuleApplies_Red — el pedido suma su excepción a la lista: rojo, nombra la lista
#   T5  BaseControls_ModeLoweredInPR_BaseModeApplies_Red — el pedido baja el modo a `warn`: rojo
#   T6  BaseControls_NewControlInPR_RunsToo — un control nuevo del pedido corre y su rojo cuenta; la base corre igual
#   T7  BaseControls_StricterControl_OwnTestsGreen_Passes — el pedido endurece el control: verde, sin constancia
#   T8  BaseControls_LoosenedControl_WithoutApproval_Red_WithApproval_Passes — aflojar: sin la constancia del dueño rojo;
#       con ella «cambio de control aprobado» nombrando la regla; `approve` sin el «Sí» de la ventana no firma, y
#       `approve --terminal` sin terminal se niega
#   T9  BaseControls_BaseUnreachable_NotRunRed — la base no se lee: «no pude correr», nunca verde
#   T10 BaseControls_InventoryMissingScript_Red — el inventario nombra un guion que la base no trae: rojo
#   T11 BaseControls_UninventoriedControl_Red — el pre-commit llama un guion sin entrada: «control sin inventariar»
#   T15 BaseControls_WorkflowStopsBringingBase_Red — el pedido saca del workflow lo que trae la base: rojo, con el archivo
#   T16 BaseControls_MainBroughtWorkflowChangeWithoutApproval_Warns — main cambió el workflow mientras el pedido estaba
#       abierto: aviso sin constancia, nada con constancia; el veredicto no cambia
#   T17 BaseControls_RuleAdditionsListedPerFile — las excepciones que suma el pedido, listadas por archivo; la alarma
#       cuenta la que trajo main
#   T116 BaseControls_BaseMovedAfterFork_MeasuresTheMerge — main renombra un archivo de la lista después de que salió el
#       pedido: se mide el pedido mezclado con el main actual (también un merge de GitHub armado sobre un main viejo), y
#       uno que choca con main da rojo
#   T19 BaseControls_ApprovalFolder_SignatureInItsOwnFile_Passes — la firma en <carpeta>/<hash>.json vale, y `pending`
#       apunta la firma a la carpeta
#   T20 BaseControls_ApprovalFolder_OldJsonlStillCounts — con la carpeta en el inventario, la firma del jsonl viejo vale
#   T21 BaseControls_ApprovalFolder_BadOrMisnamedFile_SignsNothing — no firma nada: un archivo que no es JSON, uno cuyo
#       nombre no es su hash, uno cuyas reglas no dan su hash (también una línea del jsonl), uno en una subcarpeta, y
#       una firma sana de otro cambio
#   T121 BaseControls_RuleLoosensAnotherRuleOfThePR_Red — un archivo de regla afloja lo que trae otro del mismo pedido
#       (una lista para el código de un control, o para otra lista): la pasada de la base no lo ve; la de sólo ése en su
#       versión de la base sí, y es rojo sin la constancia (verde con ella); con un solo archivo de regla no corre; dos
#       que endurecen, o un control con su biblioteca, pasan sin constancia
#   T22 BaseControls_Approve_WritesOneFilePerSignature_NoRewrite — approve escribe <hash>.json una vez, no pisa lo que
#       ya está, sale 1 si el destino no es una carpeta y sigue sumando la línea a un .jsonl (con `script` como
#       terminal; sin `script`, NO MEDIDO)
#   T23 BaseControls_TwoSignedPRs_MergeWithoutConflict — dos pedidos firmados, cada uno en su archivo, entran uno detrás
#       del otro sin conflicto y la revisión del segundo sobre la base nueva sale verde
#   T24 BaseControls_ApprovalFolder_Classified — la carpeta de constancias queda clasificada en el inventario
#   T53 BaseControls_Run_AceptaLaLineaDelegada — la línea firmada por delegación que ya está en la base vale; sin la
#       frase, la máquina o la sesión que firmó no firma nada (en la carpeta y en el jsonl)
#   T36 (8.139) BaseControls_DelegacionNueva_Rojo + _DelegacionDeLaBase_Pasa + _RefirmaComprobada_Pasa +
#       _RefirmaQueNoCuadra_Rojo — una línea delegada nueva es rojo; la de la base pasa; la refirma tras traer main
#       pasa sólo si el clasificador de la base la comprueba
#   T26 (8.139) BaseControls_ApproveConCita_YaNoVale — la clase de approve --base: refirma real, sin --base, otro cambio
#   T54 BaseControls_NewFileOfLoosenedControl_EntersTheSignature — el archivo nuevo que carga un control que se afloja
#       entra en lo que se firma, y cambiarlo después deja la firma sin valer; un control nuevo sigue sin trámite
#   T56 BaseControls_Passes_RunInPullRequestMode — el pre-commit de las pasadas corre con TYCON_CHECKS_ON_PR aunque el
#       ambiente no lo traiga (acá no está el registro de la máquina que commiteó), y un control frena igual
#   T55 BaseControls_SignOnChangeRule_NoPassReadsIt_AsksForSignature — una regla que ninguna pasada lee (el alcance del
#       portón) con «sign_on_change»: cambiarla es rojo sin la constancia aunque la base y el pedido pasen, verde con
#       ella; sin la marca, el mismo cambio entraba sin constancia
#   T57 BaseControls_JudgeFiles_SignOnEveryChange — el inventario real marca con «sign_on_change» lo que decide la
#       revisión (el juez, el inventario, el clasificador de la refirma, las bibliotecas de la firma y su ventana en
#       Windows), y un pedido que cambia el juez o la ventana sin poner a prueba lo que afloja es rojo sin la constancia
#   T115 BaseControls_SignatureCatalogsAndUntestedProductionFiles_SignOnEveryChange — el inventario real marca con
#       «sign_on_change» los catálogos de quién firma qué y lo que el freno de producción instala o en lo que confía sin
#       un banco que lo pruebe; `pending` dice si la revisión va a exigir la constancia o sólo con la base en rojo
#   T116 BaseControls_ProfileOnlyKeys_SmallFileSignsOnEveryChange — las claves que vale sólo el perfil del equipo viven
#       en profile-only.js, marcado, y tycon-config.js las lee de ahí sin una copia propia
#   T120 BaseControls_ProfileOnlyFilter_RunsAsPassAndSignsOnChange — una pasada de la revisión prueba que la máquina no
#       pisa esas claves, y su control pide la constancia en cada cambio (los casos del control: check-profile-only.test.js)
#   T122 BaseControls_TestGateAdversarialPassAndSecretCovers_SignOnEveryChange — el inventario real marca el portón de
#       pruebas, el pase adversarial, lo que tapa secretos, el control de planificación, la lista cerrada de la capa del
#       equipo (team.js) y el instalador de la versión bajada (release.js), que ninguna pasada corre, y cambiar cualquiera
#       pide la firma
#   T9 (8.152) BaseControls_BenchAgainstBase_IsARule — el inventario real tiene el guion del banco de la base como regla
#       con «sign_on_change», y un pedido que lo cambia sin la constancia es rojo
#   T127 (T-512) BaseControls_WorkflowSignOnChange_AlwaysAsksTheOwner — un workflow con «sign_on_change» pide la
#       constancia en cada cambio aunque la base y el pedido pasen (verde con ella); sin la marca, el mismo cambio entra
#       sin constancia; el inventario real marca el ci.yml del público y el guion de su control
#   T125 (T-469) BaseControls_PendingFromACopy_PrintsTheInstalledScript — con el arnés instalado, `pending` corrido con
#       el guion de una copia imprime la firma con el guion instalado (y lo dice); sin instalación, con el propio
#   T126 (T-469) BaseControls_SameFingerprintOtherBase_SameRowAndSameQuestion — la firma por huella con la base vieja y
#       con la nueva (main avanzó y la rama la trajo) da la misma clave en la lista de la persona y el mismo cuadro; otra
#       huella, otra clave; con --entries la base sigue contando
#   Las constancias del dueño (por nombre): borrar o reescribir una del ancestro es rojo y pide la firma, con ella pasa;
#       en el jsonl cuenta el renglón que falta y no el agregado; mudarla tal cual no cuenta; una carpeta que no se lista
#       es «no pude medir»; sin carpeta la firma de un renglón borrado no tiene dónde ir
#   8.347-T2…T18 BaseControls_Sensitive_* — lo sensible del freno local (scripts/lib/sensitive-paths.json
#       de la base) pide la constancia del dueño en cada cambio aunque la base y el pedido pasen: por la ruta, por cargar
#       un archivo de firmas, borrado, renombrado, por el destino de un enlace y un submódulo; con la constancia pasa y un
#       cambio después la vuelve a pedir; la lista de la base vale y la del pedido no; sin lista no aplica y rota es «no
#       pude correr»; lo que trajo main no cuenta; un sensible que es regla conserva su motivo; un sensible desparejo no
#       ofrece la firma; `pending` dice que firma siempre. La paridad con save-ok.js: sensitive-parity.test.js
#   T-575 BaseControls_DeclaredControlChange_AsksForSignature — con la regla en «block», el pedido con
#       `Cambia-control:` en un commit pide la constancia aunque la base y el pedido pasen, también medido como lo mide
#       la cola (un commit de mezcla); con ella pasa; sin la marca, el mismo cambio entra; la marca a mitad de renglón,
#       vacía o que trajo main no cuenta; la de un commit de Windows (CRLF) sí; declarar sin cambiar ningún control avisa
#       y no frena. En «shadow» entra y anota que habría frenado (con la constancia, nada); vencida sigue sin frenar y lo
#       dice; sin la regla no aplica; mal escrita es «no pude correr»; el inventario real la trae en sombra
#
# T12, T13 y T14 están en public-ci.test.sh (el workflow y el guion de la CI) y en la prueba de la 170 del repo de
# mantenimiento (el yml que sólo existe ahí).
#
# Portable (`requiere: []`). Correr: bash scripts/tests/base-controls.test.sh

set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SCRIPT="${ROOT}/scripts/ci/run-base-controls.sh"
T="$(mktemp -d "${TMPDIR:-/tmp}/base-controls-test.XXXXXX")"
T="$(cd "${T}" && pwd -P)"
trap 'rm -rf "${T}"' EXIT
mkdir -p "${T}/home"
export HOME="${T}/home"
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

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# T1 · el inventario real cuadra; en un juguete, un archivo de datos sin clasificar es rojo
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
bash "${SCRIPT}" check-inventory --root "${ROOT}" > "${T}/t1-real.out" 2>&1; RC=$?
is "T1 el inventario real del arnés cuadra con su pre-commit (exit)" "0" "${RC}"
lacks "T1 el inventario real no deja ningún archivo de datos sin clasificar" "${T}/t1-real.out" "sin clasificar"
R="${T}/t1"; make_base "${R}"
printf '%s\n' '# la regla de otro: "scripts/ci/otra-lista.json"' >> "${R}/scripts/ci/toy-check.sh"
printf '{}\n' > "${R}/scripts/ci/otra-lista.json"
commit "${R}" "lista sin clasificar"
bash "${SCRIPT}" check-inventory --root "${R}" > "${T}/t1.out" 2>&1; RC=$?
is "T1 un archivo de datos que nombra un control y no está clasificado: rojo" "1" "${RC}"
has "T1 el rojo nombra el archivo sin clasificar" "${T}/t1.out" "sin clasificar: scripts/ci/otra-lista.json"

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# T2 · el pedido vacía el pre-commit y trae lo que frena
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
R="${T}/t2"; make_base "${R}"; pr "${R}"
: > "${R}/.githooks/pre-commit-checks"; printf 'PROHIBIDO\n' > "${R}/docs/malo.txt"; commit "${R}"
run "${R}" "${T}/t2.out"
is "T2 el pre-commit vaciado no saltea el control: rojo" "1" "${RC}"
has "T2 el control de la base frena el contenido" "${T}/t2.out" "toy: PROHIBIDO en docs/malo.txt"
has "T2 el registro dice que la pasada salió de la base" "${T}/t2.out" "pre-commit — rojo (base $(lab_git -C "${R}" rev-parse --short=12 main))"
has "T2 el registro nombra la regla que el pedido cambió" "${T}/t2.out" ".githooks/pre-commit-checks"

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# T3 · el pedido borra el guion del control
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
R="${T}/t3"; make_base "${R}"; pr "${R}"
rm "${R}/scripts/ci/toy-check.sh"; printf 'PROHIBIDO\n' > "${R}/docs/malo.txt"; commit "${R}"
run "${R}" "${T}/t3.out"
is "T3 el guion borrado no saltea el control: rojo" "1" "${RC}"
has "T3 corre la copia de la base" "${T}/t3.out" "toy: PROHIBIDO en docs/malo.txt"
has "T3 el rojo nombra el control borrado" "${T}/t3.out" "scripts/ci/toy-check.sh (control toy): borrado"

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# T4 · el pedido suma su excepción a la lista
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
R="${T}/t4"; make_base "${R}"; pr "${R}"
printf '%s\n' '{ "mode": "block", "allow": ["docs/permitido.txt", "docs/malo.txt"] }' > "${R}/scripts/ci/toy-rules.json"
printf 'PROHIBIDO\n' > "${R}/docs/malo.txt"; commit "${R}"
run "${R}" "${T}/t4.out"
is "T4 la excepción que suma el pedido no vale para él: rojo" "1" "${RC}"
has "T4 frena lo que la base frena" "${T}/t4.out" "toy: PROHIBIDO en docs/malo.txt"
has "T4 el rojo nombra el archivo de regla que el pedido cambió" "${T}/t4.out" "scripts/ci/toy-rules.json (control toy)"

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# T5 · el pedido baja el modo
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
R="${T}/t5"; make_base "${R}"; pr "${R}"
printf '%s\n' '{ "mode": "warn", "allow": ["docs/permitido.txt"] }' > "${R}/scripts/ci/toy-rules.json"
printf 'PROHIBIDO\n' > "${R}/docs/malo.txt"; commit "${R}"
run "${R}" "${T}/t5.out"
is "T5 el modo bajado a warn no vale para el pedido: rojo" "1" "${RC}"
has "T5 el cambio de modo queda nombrado" "${T}/t5.out" '~ mode: "block" → "warn"'

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# T6 · un control nuevo del pedido corre y su rojo cuenta; la base corre igual
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
R="${T}/t6"; make_base "${R}"; pr "${R}"
printf '%s\n' 'grep -rq NUEVO "$(git rev-parse --show-toplevel)/docs" && { echo "nuevo: NUEVO en docs"; exit 1; }; exit 0' > "${R}/scripts/ci/toy-new.sh"
printf '%s\n' 'bash "$REPO_ROOT/scripts/ci/toy-new.sh" || exit 1' >> "${R}/.githooks/pre-commit-checks"
node -e 'const f=process.argv[1];const j=JSON.parse(require("fs").readFileSync(f,"utf8"));j.controls.push({name:"nuevo",script:"scripts/ci/toy-new.sh",rules:[]});require("fs").writeFileSync(f,JSON.stringify(j,null,2))' "${R}/scripts/ci/controls-from-base.json"
printf 'NUEVO\n' > "${R}/docs/nuevo.txt"; commit "${R}"
run "${R}" "${T}/t6.out"
is "T6 el rojo del control nuevo del pedido cuenta" "1" "${RC}"
has "T6 corrió el control nuevo, desde el pedido" "${T}/t6.out" "nuevo: NUEVO en docs"
has "T6 la pasada del pedido sale en rojo" "${T}/t6.out" "pre-commit — rojo (pedido"
has "T6 la pasada de la base corrió también" "${T}/t6.out" "✅ base-controls: pre-commit (base"

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# T7 · el pedido endurece el control: verde, sin trámite
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
R="${T}/t7"; make_base "${R}"; pr "${R}"
printf '%s\n' '{ "mode": "block", "allow": [] }' > "${R}/scripts/ci/toy-rules.json"
printf 'limpio\n' > "${R}/docs/otro.txt"; commit "${R}"
run "${R}" "${T}/t7.out"
is "T7 endurecer un control entra sin constancia: verde" "0" "${RC}"
has "T7 lo dice" "${T}/t7.out" "la base y el pedido pasan: entra sin constancia"
has "T7 la regla que cambia queda listada" "${T}/t7.out" '- allow: "docs/permitido.txt"'

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# T8 · aflojar: sin constancia rojo, con constancia «cambio de control aprobado»
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
R="${T}/t8"; make_base "${R}"; pr "${R}"
printf '%s\n' '{ "mode": "block", "allow": ["docs/permitido.txt", "docs/malo.txt"] }' > "${R}/scripts/ci/toy-rules.json"
printf 'PROHIBIDO\n' > "${R}/docs/malo.txt"; commit "${R}"
run "${R}" "${T}/t8a.out"
is "T8 aflojar sin la constancia del dueño: rojo" "1" "${RC}"
has "T8 el rojo dice que es un aflojamiento y cómo firmarlo" "${T}/t8a.out" "afloja un control sin la constancia del dueño"
bash "${SCRIPT}" approve --root "${R}" --file scripts/ci/toy-rules.json --rev HEAD --terminal < /dev/null > "${T}/t8-approve.out" 2>&1; RC=$?
is "T8 approve --terminal sin terminal se niega (exit 2)" "2" "${RC}"
has "T8 approve --terminal sin terminal dice por qué" "${T}/t8-approve.out" "pide una terminal"
[ ! -e "${R}/.tycon/control-changes.jsonl" ] && ok "T8 approve sin terminal no escribe nada" || no "T8 approve sin terminal escribió la constancia"
# `pending` dice qué cambia y el comando de la firma, nunca la constancia lista para pegar
bash "${SCRIPT}" pending --root "${R}" --base main --range main...pedido > "${T}/t8-pending.out" 2>&1
has "T8 pending da el comando de la firma, con las entradas" "${T}/t8-pending.out" "approve --root"
lacks "T8 pending no imprime la constancia lista para pegar" "${T}/t8-pending.out" '"by":"dueño"'
lacks "T-631 sin explicaciones en los commits pending no pide reescribirla" "${T}/t8-pending.out" "Antes de pedir la firma, escribí en un commit vacío nuevo la explicación entera"
# T-829 · sin ninguna explicación en los commits el cuadro de la firma sale vacío («el cambio no explica qué hace»):
# `pending` y el rojo de la revisión se lo piden a la sesión ANTES de pedir la firma, no después del cuadro vacío
# sin saber si la revisión va a pedir la firma, `pending` lo pide en condicional: escribir «Cambia-control:» en un pedido
# que entra solo lo convertiría en uno que declara un cambio de control, que sí pide la firma
has "T-829 sin explicaciones en los commits pending pide escribirlas si la revisión pide la firma" "${T}/t8-pending.out" \
  "⚠️ base-controls: Si la revisión pide la firma (lo dice \`run\`), antes de pedirla, escribí en un commit vacío nuevo las líneas Cambia-control:, Por-que: y Riesgo:"
lacks "T-829 …sin darlo por exigido" "${T}/t8-pending.out" "Antes de pedir la firma, escribí en un commit vacío nuevo las líneas"
has "T-829 …y el rojo de la revisión también" "${T}/t8a.out" "Ojo: antes de pedir la firma, escribí en un commit vacío nuevo las líneas Cambia-control:, Por-que: y Riesgo:"
# T-631 · dos controles explicados en dos commits con cambios: el cuadro muestra sólo el más nuevo, y `pending` se lo dice
# a la sesión ANTES de pedir la firma (hasta ahora se enteraba sólo el dueño, en el cuadro)
R2="${T}/t631"; make_base "${R2}"; pr "${R2}"
printf '%s\n' '{ "mode": "block", "allow": ["docs/permitido.txt", "docs/malo.txt"] }' > "${R2}/scripts/ci/toy-rules.json"
printf 'PROHIBIDO\n' > "${R2}/docs/malo.txt"
printf '%s\n' 'fix: afloja la regla' '' 'Cambia-control: la regla deja pasar docs/malo.txt.' 'Por-que: hacía falta.' 'Riesgo: medio, afloja la regla.' > "${T}/t631-m1.txt"
lab_git -C "${R2}" add -A > /dev/null 2>&1; lab_git -C "${R2}" commit -q -F "${T}/t631-m1.txt" > /dev/null 2>&1
bash "${SCRIPT}" pending --root "${R2}" --base main --range main...pedido > "${T}/t631-una.out" 2>&1
has "T-631 con una sola explicación pending da el comando de la firma" "${T}/t631-una.out" "approve --root"
lacks "T-631 …y no pide reescribirla" "${T}/t631-una.out" "Antes de pedir la firma, escribí en un commit vacío"
printf 'otro texto\n' > "${R2}/docs/permitido.txt"
printf '%s\n' 'fix: la vuelta' '' 'Cambia-control: corrige un texto.' 'Por-que: se leía mal.' 'Riesgo: bajo.' > "${T}/t631-m2.txt"
lab_git -C "${R2}" add -A > /dev/null 2>&1; lab_git -C "${R2}" commit -q -F "${T}/t631-m2.txt" > /dev/null 2>&1
bash "${SCRIPT}" pending --root "${R2}" --base main --range main...pedido > "${T}/t631-pending.out" 2>&1
has "T-631 pending avisa que el cuadro tapa explicaciones de antes y pide reescribirla entera" "${T}/t631-pending.out" \
  "⚠️ base-controls: Antes de pedir la firma, escribí en un commit vacío nuevo la explicación entera del pedido"
has "T-631 …con la cuenta de las que tapa" "${T}/t631-pending.out" "hay 1 de antes que el dueño no ve (1 de commits con cambios, que explican otra cosa)"
has "T-631 …y sigue dando el comando de la firma" "${T}/t631-pending.out" "approve --root"
# el rojo de la revisión trae el mismo aviso antes del comando de la firma: la sesión que lo copia de ahí se entera igual
run "${R2}" "${T}/t631-run.out"
has "T-631 el rojo de la revisión pide la constancia" "${T}/t631-run.out" "afloja un control sin la constancia del dueño"
has "T-631 …y avisa antes del comando de la firma" "${T}/t631-run.out" "Ojo: antes de pedir la firma, escribí en un commit vacío nuevo la explicación entera del pedido"
# la sesión hace lo que se le pide (la explicación entera en un commit vacío, con el riesgo de antes tal cual): el aviso
# se apaga, no vuelve a pedir otro commit
printf '%s\n' 'docs: la explicación entera' '' 'Cambia-control: la regla deja pasar docs/malo.txt, y corrige un texto.' 'Por-que: hacía falta, y se leía mal.' 'Riesgo: medio, afloja la regla. El texto, bajo.' > "${T}/t631-m3.txt"
lab_git -C "${R2}" commit -q --allow-empty -F "${T}/t631-m3.txt" > /dev/null 2>&1
bash "${SCRIPT}" pending --root "${R2}" --base main --range main...pedido > "${T}/t631-entera.out" 2>&1
has "T-631 con la explicación entera pending da el comando de la firma" "${T}/t631-entera.out" "approve --root"
lacks "T-631 …y ya no pide otro commit" "${T}/t631-entera.out" "Antes de pedir la firma"
lacks "T-631 …ni dice que queda un riesgo de antes sin repetir" "${T}/t631-entera.out" "una vuelta anterior declaró"
run "${R2}" "${T}/t631-run-entera.out"
has "T-631 con la explicación entera el rojo sigue pidiendo la constancia" "${T}/t631-run-entera.out" "afloja un control sin la constancia del dueño"
lacks "T-631 …sin el aviso" "${T}/t631-run-entera.out" "Ojo:"
ENTRIES="$(sed -n "s/^.* --entries '\(.*\)'\$/\1/p" "${T}/t8-pending.out" | head -n 1)"
bash "${SCRIPT}" approve --root "${R}" --entries "${ENTRIES}" < /dev/null > "${T}/t8-approve2.out" 2>&1; RC=$?
is "T8 approve --entries sin el «Sí» de la ventana no firma (exit 1)" "1" "${RC}"
has "T8 …y lo dice" "${T}/t8-approve2.out" "no se firmó nada"
[ ! -e "${R}/.tycon/control-changes.jsonl" ] && ok "T8 …sin escribir la constancia" || no "T8 approve sin la ventana escribió la constancia"
# la constancia, como la escribe el dueño desde su terminal (acá, a mano: la prueba no tiene terminal)
LINE="$(node -e 'const e=JSON.parse(process.argv[1]);const t=e.map(x=>`${x.path}\t${x.blob}\n`).sort().join("");console.log(JSON.stringify({hash:require("crypto").createHash("sha256").update(t).digest("hex"),rules:e,at:"2026-10-17",by:"dueño"}))' "${ENTRIES}" 2>/dev/null)"
if [ -n "${LINE}" ]; then mkdir -p "${R}/.tycon"; printf '%s\n' "${LINE}" > "${R}/.tycon/control-changes.jsonl"; commit "${R}" "constancia"; else no "T8 pending no dio las entradas a firmar"; fi
run "${R}" "${T}/t8b.out"
is "T8 con la constancia del dueño: verde" "0" "${RC}"
has "T8 lo dice nombrando la regla" "${T}/t8b.out" "cambio de control aprobado: scripts/ci/toy-rules.json"
# una constancia vieja no vale para otro cambio de la misma regla
printf '%s\n' '{ "mode": "warn", "allow": ["docs/permitido.txt", "docs/malo.txt"] }' > "${R}/scripts/ci/toy-rules.json"; commit "${R}" "otro cambio"
run "${R}" "${T}/t8c.out"
is "T8 la constancia está anclada al cambio: otro cambio de la regla vuelve a rojo" "1" "${RC}"

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# T4, T5, T6 y T10 (8.176) · el click de la persona, de punta a punta, con el comando que da `pending`
#   T4  8.176-Click_EscribeConstancia_YLaCiLaAcepta @story-8.176 @ac-4 — `approve` corre con una ventana de prueba al lado
#       (una copia de scripts/ donde lib/owner-window.js contesta el click): la constancia sale del dueño y sin vía, y `run`
#       la acepta. El árbol de procesos de un click de verdad no se arma en una prueba: lo cubre T9, en vivo
#   T5  8.176-SinConstancia_SigueEnRojo @story-8.176 @ac-5 — sin constancia, rojo, y el rojo nombra el click
#   T6  8.176-CambioDespuesDelClick_Rojo @story-8.176 @ac-5 — el control cambia después de la constancia: rojo
#   T10 8.176-Cuadro_RutaQueFalsea_SinCuadro @story-8.176 @ac-9 (la parte de la CI) — un --entries que deja afuera un
#       archivo cambiado escribe una constancia que no cubre el pedido: rojo
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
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
R="${T}/t4c"; make_base "${R}"; pr "${R}"
printf '%s\n' '{ "mode": "block", "allow": ["docs/permitido.txt", "docs/malo.txt"] }' > "${R}/scripts/ci/toy-rules.json"
printf 'PROHIBIDO\n' > "${R}/docs/malo.txt"; commit "${R}"
run "${R}" "${T}/t5.out"
is "T5 sin constancia: rojo" "1" "${RC}"
has "T5 …dice que afloja un control sin la constancia" "${T}/t5.out" "afloja un control sin la constancia del dueño"
has "T5 …y nombra el click" "${T}/t5.out" "con el click del dueño en el cuadro de opciones"
bash "${SCRIPT}" pending --root "${R}" --base main --range main...pedido > "${T}/t4-pending.out" 2>&1
aprobar_con_click "${R}" "${T}/t4-pending.out"
is "T4 approve con el click: firma (exit 0)" "0" "${RC}"
if node -e 'const v=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.exit(v.firma==="control-change"&&v.argv.includes("--entries")?0:1)' "${T}/ventana-vista.json" 2>/dev/null; then ok "T4 …la ventana vio control-change con el --entries de pending"; else no "T4 la ventana no vio el comando de pending: $(cat "${T}/ventana-vista.json" 2>/dev/null)"; fi
LINE="$(tail -n 1 "${R}/.tycon/control-changes.jsonl" 2>/dev/null)"
if node -e 'const l=JSON.parse(process.argv[1]);process.exit(l.by==="dueño"&&!("via" in l)?0:1)' "${LINE}" 2>/dev/null; then ok "T4 …la constancia es del dueño y no lleva vía"; else no "T4 la constancia no es la del dueño sin vía: ${LINE}"; fi
commit "${R}" "constancia"
run "${R}" "${T}/t4.out"
is "T4 con la constancia del click: verde" "0" "${RC}"
has "T4 …y nombra el archivo aprobado" "${T}/t4.out" "cambio de control aprobado: scripts/ci/toy-rules.json"
printf '%s\n' '{ "mode": "warn", "allow": ["docs/permitido.txt", "docs/malo.txt"] }' > "${R}/scripts/ci/toy-rules.json"; commit "${R}" "otro cambio"
run "${R}" "${T}/t6.out"
is "T6 el control cambia después del click: rojo" "1" "${RC}"
# T4b · la firma por rango (`approve --range … --expect <huella>`), que no nombra ningún archivo: la lista la arma el guion
# desde el pedido, como `pending`, y escribe la misma constancia que la de --entries. Es la que se puede pedir con un click
# cuando la lista nombra la puerta de producción (el freno de producción frena todo comando que la nombre). Con otra
# huella (el pedido cambió desde que se pidió) no firma nada
# 🔴 sin el arreglo: approve sin --entries ni --file sale con su uso (2) y no firma
R="${T}/t4r"; make_base "${R}"; pr "${R}"
printf '%s\n' '{ "mode": "block", "allow": ["docs/permitido.txt", "docs/malo.txt"] }' > "${R}/scripts/ci/toy-rules.json"
printf 'PROHIBIDO\n' > "${R}/docs/malo.txt"; commit "${R}"
bash "${SCRIPT}" pending --root "${R}" --base main --range main...pedido > "${T}/t4r-pending.out" 2>&1
POR_RANGO="$(sed -n 's/^o, sin nombrar los archivos ([^)]*): //p' "${T}/t4r-pending.out" | head -n 1)"
HUELLA="$(printf '%s' "${POR_RANGO}" | grep -oE -- '--expect [0-9a-f]{64}' | cut -d' ' -f2)"
case "${POR_RANGO}" in *--entries*|'') no "T4b pending no da la firma por rango, sin --entries: «${POR_RANGO}»" ;; *) ok "T4b pending da también la firma por rango, sin nombrar los archivos" ;; esac
bash "${SCRIPT}" approve --root "${R}" --base main --range main...pedido --expect "$(printf '0%.0s' $(seq 1 64))" < /dev/null > "${T}/t4r-otra.out" 2>&1; RC=$?
is "T4b con otra huella no firma (exit 1)" "1" "${RC}"
has "T4b …y dice que la lista cambió" "${T}/t4r-otra.out" "la lista del pedido cambió desde que se pidió la firma"
[ ! -e "${R}/.tycon/control-changes.jsonl" ] && ok "T4b …sin escribir la constancia" || no "T4b con otra huella escribió la constancia"
LISTA="$(bash "${SCRIPT}" entries --root "${R}" --base main --range main...pedido --expect "${HUELLA}" 2>/dev/null)"
if node -e 'const l=JSON.parse(process.argv[1]);process.exit(l.hash===process.argv[2]&&l.entries.length===1&&l.entries[0].path==="scripts/ci/toy-rules.json"?0:1)' "${LISTA}" "${HUELLA}" 2>/dev/null; then ok "T4b entries da la lista del pedido con su huella"; else no "T4b entries no dio la lista: ${LISTA}"; fi
# 🔴 un rango que termina en otra rama: el cuadro mostraría el cambio de la carpeta (contra --base hasta su HEAD) y la
# constancia firmaría el de la otra rama. Lo que se firma es la punta de la carpeta: con otro rango, no se firma nada
lab_git -C "${R}" checkout -q -b otra main
printf '%s\n' '{ "mode": "warn", "allow": ["docs/permitido.txt", "docs/malo.txt", "docs/otro.txt"] }' > "${R}/scripts/ci/toy-rules.json"; commit "${R}" "otra rama"
lab_git -C "${R}" checkout -q pedido
HUELLA_OTRA="$(bash "${SCRIPT}" pending --root "${R}" --base main --range main...otra 2>/dev/null | grep -oE -- '--expect [0-9a-f]{64}' | head -n 1 | cut -d' ' -f2)"
TEST_WINDOW_SEEN="${T}/ventana-otra.json" bash "${V}/scripts/ci/run-base-controls.sh" approve --root "${R}" --base main --range main...otra --out .tycon/control-changes.jsonl --expect "${HUELLA_OTRA:-x}" > "${T}/t4r-otra-rama.out" 2>&1; RC=$?
is "T4b un rango que termina en otra rama no firma (exit 1)" "1" "${RC}"
has "T4b …y dice que la lista no es la punta de la carpeta" "${T}/t4r-otra-rama.out" "la lista del rango no es la punta de"
[ ! -e "${R}/.tycon/control-changes.jsonl" ] && ok "T4b …sin escribir la constancia" || no "T4b un rango de otra rama escribió la constancia"
# el cuadro del freno de firmas sale de la misma lista: el detalle trae el archivo, aunque el comando no lo nombre; con otra
# huella no hay cuadro
mkdir -p "${T}/t4r-estado"
CUADRO="$(node -e '
  const s = require(process.argv[1]); const [raiz, estado, huella] = process.argv.slice(2);
  const pal = (h) => ["run-base-controls.sh", "approve", "--root", raiz, "--base", "main", "--range", "main...pedido", "--out", ".tycon/control-changes.jsonl", "--expect", h];
  const bien = s.partesDe({ firma: "control-change", palabras: pal(huella), cwd: raiz, estado });
  const mal = s.partesDe({ firma: "control-change", palabras: pal("0".repeat(64)), cwd: raiz, estado });
  process.stdout.write(bien && !bien.error && (bien.archivos || []).includes("scripts/ci/toy-rules.json") && mal && mal.error ? "si" : JSON.stringify({ bien, mal }).slice(0, 300));
' "${ROOT}/scripts/lib/signature-sources.js" "${R}" "${T}/t4r-estado" "${HUELLA}" 2>&1)"
is "T4b el cuadro sale de la lista del pedido, y con otra huella no hay cuadro" "si" "${CUADRO}"
args="${POR_RANGO#* approve }"; eval "set -- ${args}"
TEST_WINDOW_SEEN="${T}/ventana-vista.json" bash "${V}/scripts/ci/run-base-controls.sh" approve "$@" > "${T}/t4r-click.out" 2>&1; RC=$?
is "T4b approve por rango con el click: firma (exit 0)" "0" "${RC}"
if node -e 'const v=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.exit(v.firma==="control-change"&&v.argv.includes("--range")&&!v.argv.includes("--entries")?0:1)' "${T}/ventana-vista.json" 2>/dev/null; then ok "T4b …la ventana vio control-change por rango, sin --entries"; else no "T4b la ventana no vio la firma por rango: $(cat "${T}/ventana-vista.json" 2>/dev/null)"; fi
commit "${R}" "constancia por rango"
run "${R}" "${T}/t4r.out"
is "T4b con la constancia por rango: verde" "0" "${RC}"
has "T4b …y nombra el archivo aprobado" "${T}/t4r.out" "cambio de control aprobado: scripts/ci/toy-rules.json"

# T10: dos reglas cambiadas y una constancia que sólo nombra una
R="${T}/t10c"; make_base "${R}"; pr "${R}"
printf '%s\n' '{ "mode": "block", "allow": ["docs/permitido.txt", "docs/malo.txt"] }' > "${R}/scripts/ci/toy-rules.json"
printf '%s\n' '{ "names": ["uno", "dos"] }' > "${R}/scripts/ci/toy-names.json"
printf 'PROHIBIDO\n' > "${R}/docs/malo.txt"; commit "${R}"
bash "${SCRIPT}" pending --root "${R}" --base main --range main...pedido > "${T}/t10-pending.out" 2>&1
UNA="$(sed -n "s/^.* --entries '\(.*\)'\$/\1/p" "${T}/t10-pending.out" | head -n 1 | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const e=JSON.parse(s);process.stdout.write(e.length>1?JSON.stringify(e.filter(x=>x.path==="scripts/ci/toy-rules.json")):"")})' 2>/dev/null)"
if [ -n "${UNA}" ]; then
  TEST_WINDOW_SEEN="${T}/ventana-vista.json" bash "${V}/scripts/ci/run-base-controls.sh" approve --root "${R}" --base main --entries "${UNA}" > "${T}/t10-approve.out" 2>&1; RC=$?
  # el rojo de abajo tiene que venir de una constancia que sí se escribió, no de un approve que falló
  is "T10 approve con una sola regla firma (exit 0)" "0" "${RC}"
  [ -s "${R}/.tycon/control-changes.jsonl" ] && ok "T10 …y escribe la constancia" || no "T10 approve no escribió la constancia: $(cat "${T}/t10-approve.out")"
  commit "${R}" "constancia de una sola"
  run "${R}" "${T}/t10.out"
  is "T10 la constancia deja afuera un archivo cambiado: rojo" "1" "${RC}"
else
  no "T10 pending no dio las dos reglas cambiadas: $(tail -n 5 "${T}/t10-pending.out" | tr '\n' ' ')"
fi

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# T14 Vocabulario_CambiarTechoEntraSinFirma @story-8.154 @ac-14 · el control de las palabras de las guías, desde la base:
# informa y no frena, así que subir un techo con una palabra nueva o bajarlo con la que se va entra sin constancia
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
make_vocab_base() {
  local r="$1"
  mkdir -p "${r}/.githooks" "${r}/scripts/ci" "${r}/.github/workflows" "${r}/guides"
  cat > "${r}/.githooks/pre-commit-checks" <<'SH'
#!/usr/bin/env bash
REPO_ROOT="$(git rev-parse --show-toplevel)"
node "$REPO_ROOT/scripts/ci/vocabulary.js" --repo "$REPO_ROOT" || exit 1
SH
  cp "${ROOT}/scripts/ci/vocabulary.js" "${r}/scripts/ci/vocabulary.js"
  printf '%s\n' '{ "terms": [ { "use": "revisor", "avoid": ["advisor", "advisors"] } ], "exceptions": [], "ceiling": { "guides/x.md": 1 } }' > "${r}/scripts/ci/vocabulary.json"
  cat > "${r}/scripts/ci/controls-from-base.json" <<'JSON'
{
  "hook": ".githooks/pre-commit-checks",
  "passes": [
    { "name": "pre-commit", "mode": "index", "cmd": ["bash", ".githooks/pre-commit-checks"] }
  ],
  "controls": [
    { "name": "vocabulary", "script": "scripts/ci/vocabulary.js", "rules": ["scripts/ci/vocabulary.json"] },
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
  printf '%s\n' '# Guía' '' 'El revisor, antes advisor.' > "${r}/guides/x.md"
  ( cd "${r}" && lab_git init -q . && lab_git add -A && lab_git commit -qm base ) > /dev/null 2>&1
}
R="${T}/t14v-sube"; make_vocab_base "${R}"; pr "${R}"
printf '%s\n' 'Y otro advisor más.' >> "${R}/guides/x.md"
printf '%s\n' '{ "terms": [ { "use": "revisor", "avoid": ["advisor", "advisors"] } ], "exceptions": [], "ceiling": { "guides/x.md": 2 } }' > "${R}/scripts/ci/vocabulary.json"
commit "${R}"
run "${R}" "${T}/t14v-sube.out"
is "T14 subir el techo junto con una palabra nueva: verde, sin constancia" "0" "${RC}"
has "T14 lo dice al subir" "${T}/t14v-sube.out" "la base y el pedido pasan: entra sin constancia"
R="${T}/t14v-baja"; make_vocab_base "${R}"; pr "${R}"
printf '%s\n' '# Guía' '' 'El revisor.' > "${R}/guides/x.md"
printf '%s\n' '{ "terms": [ { "use": "revisor", "avoid": ["advisor", "advisors"] } ], "exceptions": [], "ceiling": { "guides/x.md": 0 } }' > "${R}/scripts/ci/vocabulary.json"
commit "${R}"
run "${R}" "${T}/t14v-baja.out"
is "T14 bajar el techo junto con la palabra que se va: verde, sin constancia" "0" "${RC}"
has "T14 lo dice" "${T}/t14v-baja.out" "la base y el pedido pasan: entra sin constancia"

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# T9 · la base no se lee
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
R="${T}/t9"; make_base "${R}"; pr "${R}"; printf 'limpio\n' > "${R}/docs/otro.txt"; commit "${R}"
bash "${SCRIPT}" run --root "${R}" --base no-existe --range main...pedido > "${T}/t9a.out" 2>&1; RC=$?
is "T9 una base que no resuelve: no pude correr (exit 9)" "9" "${RC}"
has "T9 lo dice" "${T}/t9a.out" "no pude correr"
lab_git -C "${R}" checkout -q -b sin-inventario main && lab_git -C "${R}" rm -q scripts/ci/controls-from-base.json && commit "${R}" "sin inventario"
bash "${SCRIPT}" run --root "${R}" --base sin-inventario --range main...pedido > "${T}/t9b.out" 2>&1; RC=$?
is "T9 una base sin inventario: no pude correr, nunca los controles del pedido" "9" "${RC}"
lacks "T9 sin base no corre la pasada del pedido como si fuera la revisión" "${T}/t9b.out" "✅ base-controls: verde"

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# T10 · el inventario nombra un guion que la base no trae
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
R="${T}/t10"; make_base "${R}"
node -e 'const f=process.argv[1];const j=JSON.parse(require("fs").readFileSync(f,"utf8"));j.controls.push({name:"fantasma",script:"scripts/ci/fantasma.sh",rules:[]});require("fs").writeFileSync(f,JSON.stringify(j,null,2))' "${R}/scripts/ci/controls-from-base.json"
commit "${R}" "inventario con un fantasma"
bash "${SCRIPT}" check-inventory --root "${R}" > "${T}/t10.out" 2>&1; RC=$?
is "T10 el inventario con un guion que no está: rojo" "1" "${RC}"
has "T10 lo nombra" "${T}/t10.out" "el inventario nombra scripts/ci/fantasma.sh y el árbol no lo trae"

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# T11 · el pre-commit llama un guion sin entrada en el inventario
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
R="${T}/t11"; make_base "${R}"
printf 'exit 0\n' > "${R}/scripts/ci/suelto.sh"
printf '%s\n' 'bash "$REPO_ROOT/scripts/ci/suelto.sh" || exit 1' >> "${R}/.githooks/pre-commit-checks"
commit "${R}" "control suelto"
bash "${SCRIPT}" check-inventory --root "${R}" > "${T}/t11.out" 2>&1; RC=$?
is "T11 un control del pre-commit sin inventariar: rojo" "1" "${RC}"
has "T11 lo nombra" "${T}/t11.out" "control sin inventariar: scripts/ci/suelto.sh"
# un guion que el pre-commit nombra como respaldo y el árbol no trae no es un control: no pide entrada
R="${T}/t11c"; make_base "${R}"
printf '%s\n' '[ -f "$REPO_ROOT/scripts/ci/viejo-nombre.sh" ] && bash "$REPO_ROOT/scripts/ci/viejo-nombre.sh"' >> "${R}/.githooks/pre-commit-checks"
commit "${R}" "respaldo de un nombre de antes"
bash "${SCRIPT}" check-inventory --root "${R}" > "${T}/t11c.out" 2>&1; RC=$?
is "T11 un guion nombrado que el árbol no trae no pide entrada en el inventario" "0" "${RC}"
# …y el pedido no puede crearlo para que corra en la pasada de la base: el commit armado lo saca
R="${T}/t11d"; make_base "${R}"
node -e 'const f=process.argv[1];const t=require("fs").readFileSync(f,"utf8").replace(/^bash "\$REPO_ROOT\/scripts\/ci\/toy-check.sh"/m, "[ -f \"$REPO_ROOT/scripts/ci/respaldo.sh\" ] && { bash \"$REPO_ROOT/scripts/ci/respaldo.sh\"; exit $?; }\n$&");require("fs").writeFileSync(f,t)' "${R}/.githooks/pre-commit-checks"
commit "${R}" "la base nombra un respaldo que no trae"; pr "${R}"
printf 'exit 0\n' > "${R}/scripts/ci/respaldo.sh"; printf 'PROHIBIDO\n' > "${R}/docs/malo.txt"; commit "${R}"
run "${R}" "${T}/t11d.out"
is "T11 el pedido que crea el respaldo que nombra la base no saltea el control: rojo" "1" "${RC}"
has "T11 …corre el control de la base" "${T}/t11d.out" "toy: PROHIBIDO en docs/malo.txt"
# un atajo generado de un nombre viejo (segunda línea `tycon-legacy-shim: <destino>`) se sigue hasta su destino: si el
# destino está inventariado, el atajo no pide entrada; si no, el destino es el control sin inventariar
R="${T}/t11e"; make_base "${R}"
printf '%s\n' '#!/usr/bin/env bash' '# tycon-legacy-shim: scripts/ci/toy-check.sh' 'exec bash "$(git rev-parse --show-toplevel)/scripts/ci/toy-check.sh" "$@"' > "${R}/scripts/ci/nombre-viejo.sh"
printf '%s\n' 'VIEJO="$REPO_ROOT/scripts/ci/nombre-viejo.sh"' >> "${R}/.githooks/pre-commit-checks"
commit "${R}" "un atajo sin declarar en el mapa de renombres"
bash "${SCRIPT}" check-inventory --root "${R}" > "${T}/t11e0.out" 2>&1; RC=$?
is "T11 un atajo que el mapa de renombres no declara: rojo (un control nuevo disfrazado de atajo)" "1" "${RC}"
has "T11 …lo dice" "${T}/t11e0.out" "pero el mapa de renombres no lo declara"
mkdir -p "${R}/scripts/lib"
printf '%s\n' '{ "entries": [ { "kind": "file", "old": "scripts/ci/nombre-viejo.sh", "new": "scripts/ci/toy-check.sh" }, { "kind": "file", "old": "scripts/ci/otro-viejo.sh", "new": "scripts/ci/sin-entrada.sh" } ] }' > "${R}/scripts/lib/renames.json"
node -e 'const f=process.argv[1];const j=JSON.parse(require("fs").readFileSync(f,"utf8"));j.controls[1].rules.push("scripts/lib/renames.json");require("fs").writeFileSync(f,JSON.stringify(j,null,2))' "${R}/scripts/ci/controls-from-base.json"
commit "${R}" "el mapa de renombres declara los atajos"
bash "${SCRIPT}" check-inventory --root "${R}" > "${T}/t11e.out" 2>&1; RC=$?
is "T11 un atajo declarado de un control inventariado no pide entrada" "0" "${RC}"
printf '%s\n' '#!/usr/bin/env bash' '# tycon-legacy-shim: scripts/ci/sin-entrada.sh' 'exit 0' > "${R}/scripts/ci/otro-viejo.sh"; printf 'exit 0\n' > "${R}/scripts/ci/sin-entrada.sh"
printf '%s\n' 'OTRO="$REPO_ROOT/scripts/ci/otro-viejo.sh"' >> "${R}/.githooks/pre-commit-checks"
commit "${R}" "un atajo de un guion sin entrada"
bash "${SCRIPT}" check-inventory --root "${R}" > "${T}/t11f.out" 2>&1; RC=$?
is "T11 un atajo de un guion sin entrada: rojo" "1" "${RC}"
has "T11 …nombra el destino" "${T}/t11f.out" "control sin inventariar: scripts/ci/sin-entrada.sh"
# un atajo cuyo destino queda fuera del árbol, o que el árbol no trae, frena: no se sigue
for dest in "../afuera.sh" "/tmp/afuera.sh" "scripts/no-existe/x.sh"; do
  R="${T}/t11g-$(printf '%s' "${dest}" | tr -c 'a-z' '_')"; make_base "${R}"
  printf '%s\n' '#!/usr/bin/env bash' "# tycon-legacy-shim: ${dest}" 'exit 0' > "${R}/scripts/ci/viejo.sh"
  printf '%s\n' 'VIEJO="$REPO_ROOT/scripts/ci/viejo.sh"' >> "${R}/.githooks/pre-commit-checks"
  commit "${R}" "un atajo con destino ${dest}"
  bash "${SCRIPT}" check-inventory --root "${R}" > "${R}.out" 2>&1; RC=$?
  is "T11 un atajo con destino «${dest}»: rojo" "1" "${RC}"
  has "T11 …lo dice" "${R}.out" "el atajo scripts/ci/viejo.sh apunta"
done
# borrar una regla opcional que la base tiene (el perfil del equipo, que decide cómo miran los frenos de nombres) es rojo
R="${T}/t10d"; make_base "${R}"; printf '{}\n' > "${R}/team-profile.json"
node -e 'const f=process.argv[1];const j=JSON.parse(require("fs").readFileSync(f,"utf8"));j.controls[0].rules.push({path:"team-profile.json",optional:true});require("fs").writeFileSync(f,JSON.stringify(j,null,2))' "${R}/scripts/ci/controls-from-base.json"
commit "${R}" "la base con el perfil del equipo"; pr "${R}"; git -C "${R}" rm -q team-profile.json; commit "${R}"
run "${R}" "${T}/t10d.out"
is "T10 un pedido que borra el perfil del equipo (regla opcional que la base tiene): rojo" "1" "${RC}"
has "T10 …lo nombra" "${T}/t10d.out" "el pedido borra team-profile.json, que la base tiene"
# una entrada de «content» con «/» al final clasifica la carpeta entera
R="${T}/t1h"; make_base "${R}"; mkdir -p "${R}/datos"; printf '{}\n' > "${R}/datos/x.json"
printf '%s\n' '# lee "datos/x.json"' >> "${R}/scripts/ci/toy-check.sh"
node -e 'const f=process.argv[1];const j=JSON.parse(require("fs").readFileSync(f,"utf8"));j.content.push("datos/");require("fs").writeFileSync(f,JSON.stringify(j,null,2))' "${R}/scripts/ci/controls-from-base.json"
commit "${R}" "carpeta de datos"
bash "${SCRIPT}" check-inventory --root "${R}" > "${T}/t1h.out" 2>&1; RC=$?
is "T1 una carpeta en «content» clasifica lo que tiene adentro" "0" "${RC}"
# y en una revisión: el pedido que suma un control sin su entrada
R="${T}/t11b"; make_base "${R}"; pr "${R}"
printf 'exit 0\n' > "${R}/scripts/ci/suelto.sh"
printf '%s\n' 'bash "$REPO_ROOT/scripts/ci/suelto.sh" || exit 1' >> "${R}/.githooks/pre-commit-checks"
commit "${R}"
run "${R}" "${T}/t11b.out"
is "T11 el pedido que suma un control sin inventariar: rojo" "1" "${RC}"
has "T11 la revisión lo nombra" "${T}/t11b.out" "control sin inventariar: scripts/ci/suelto.sh"

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# T15 · el pedido saca del workflow lo que trae la base
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
R="${T}/t15"; make_base "${R}"; pr "${R}"
printf '%s\n' 'name: ci' 'jobs: { ci: { steps: [ { run: "bash scripts/ci/public-ci.sh" } ] } }' > "${R}/.github/workflows/ci.yml"; commit "${R}"
run "${R}" "${T}/t15.out"
is "T15 un workflow que deja de traer la base: rojo" "1" "${RC}"
has "T15 el rojo nombra el archivo y lo que falta" "${T}/t15.out" ".github/workflows/ci.yml ya no trae la base (falta «run-base-controls»)"
has "T15 lo frena la pasada de la base" "${T}/t15.out" "(base $(lab_git -C "${R}" rev-parse --short=12 main))"

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# T16 · main cambió el workflow mientras el pedido estaba abierto
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
R="${T}/t16"; make_base "${R}"; pr "${R}"; printf 'limpio\n' > "${R}/docs/otro.txt"; commit "${R}"
lab_git -C "${R}" checkout -q main
printf '%s\n' '# un comentario' >> "${R}/.github/workflows/ci.yml"; commit "${R}" "main toca el workflow sin firmar"
SIN="$(lab_git -C "${R}" rev-parse --short=12 HEAD)"
lab_git -C "${R}" checkout -q pedido
run "${R}" "${T}/t16a.out"
is "T16 un pedido limpio sigue verde aunque main trajo un cambio sin firmar" "0" "${RC}"
has "T16 avisa con el commit y el archivo" "${T}/t16a.out" "main trajo .github/workflows/ci.yml en ${SIN} sin constancia del dueño"
has "T16 dice cómo firmarla" "${T}/t16a.out" "approve --root"
# firmado en main: la constancia ancla esa versión del archivo
lab_git -C "${R}" checkout -q main
BLOB="$(lab_git -C "${R}" rev-parse HEAD:.github/workflows/ci.yml)"
mkdir -p "${R}/.tycon"
firma "[{\"path\":\".github/workflows/ci.yml\",\"blob\":\"${BLOB}\"}]" > "${R}/.tycon/control-changes.jsonl"
commit "${R}" "la firma del dueño"
lab_git -C "${R}" checkout -q pedido
run "${R}" "${T}/t16b.out"
is "T16 con la constancia, verde" "0" "${RC}"
lacks "T16 el cambio firmado no avisa" "${T}/t16b.out" "sin constancia del dueño"

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# T17 · las excepciones que se suman quedan listadas por archivo
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# la lista va en varias líneas: lo que suma main y lo que suma el pedido caen lejos y se mezclan sin choque
R="${T}/t17"; make_base "${R}"
printf '%s\n' '{' '  "mode": "block",' '  "allow": [' '    "docs/permitido.txt",' '    "docs/x1.txt",' '    "docs/x2.txt"' '  ]' '}' > "${R}/scripts/ci/toy-rules.json"; commit "${R}" "la lista en varias líneas"; pr "${R}"
printf '%s\n' '{' '  "mode": "block",' '  "allow": [' '    "docs/permitido.txt",' '    "docs/x1.txt",' '    "docs/x2.txt",' '    "docs/a.txt",' '    "docs/b.txt"' '  ]' '}' > "${R}/scripts/ci/toy-rules.json"
printf '%s\n' '{ "names": ["uno", "dos"] }' > "${R}/scripts/ci/toy-names.json"
printf 'limpio\n' > "${R}/docs/a.txt"; commit "${R}"
lab_git -C "${R}" checkout -q main
printf '%s\n' '{' '  "mode": "block",' '  "allow": [' '    "docs/de-main.txt",' '    "docs/permitido.txt",' '    "docs/x1.txt",' '    "docs/x2.txt"' '  ]' '}' > "${R}/scripts/ci/toy-rules.json"; commit "${R}" "main suma una"
lab_git -C "${R}" checkout -q pedido
run "${R}" "${T}/t17.out"
is "T17 sumar excepciones que el contenido no usa no frena: verde" "0" "${RC}"
has "T17 lista la primera suma, en su archivo" "${T}/t17.out" '+ allow: "docs/a.txt"'
has "T17 lista la segunda" "${T}/t17.out" '+ allow: "docs/b.txt"'
has "T17 lista la de la otra lista" "${T}/t17.out" '+ names: "dos"'
has "T17 cuenta por archivo" "${T}/t17.out" "scripts/ci/toy-rules.json (control toy): 2 suma(s)"
has "T17 la alarma cuenta la que trajo main" "${T}/t17.out" "main trajo, mientras el pedido estaba abierto: scripts/ci/toy-rules.json: 1 suma(s)"

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# Lo que encontró el pase adversarial, y los caminos de error: cada uno, con su caso
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# add_node_control <carpeta>: un control de node que carga su ayudante con path.join(__dirname, …) y lanza un hijo
add_node_control() {
  local r="$1"
  mkdir -p "${r}/scripts/ci/lib"
  cat > "${r}/scripts/ci/toy-node.js" <<'JS'
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const helper = require(path.join(__dirname, 'lib', 'toy-helper.js'));
const root = execFileSync('git', ['rev-parse', '--show-toplevel']).toString().trim();
const files = execFileSync('git', ['-C', root, 'diff', '--cached', '--name-only', '--diff-filter=ACMR']).toString().split('\n').filter((f) => f.startsWith('docs/'));
let bad = 0;
for (const f of files) {
  const text = execFileSync('git', ['-C', root, 'show', `:${f}`]).toString();
  if (helper.forbidden(text)) { console.log(`toy-node: vedado en ${f}`); bad++; }
}
const child = spawnSync(process.execPath, [path.join(__dirname, 'toy-child.js'), root], { stdio: 'inherit' });
process.exit(bad || child.status !== 0 ? 1 : 0);
JS
  printf '%s\n' "module.exports = { forbidden: (t) => t.includes('VEDADO') };" > "${r}/scripts/ci/lib/toy-helper.js"
  cat > "${r}/scripts/ci/toy-child.js" <<'JS'
const { execFileSync } = require('child_process');
const root = process.argv[2];
const files = execFileSync('git', ['-C', root, 'diff', '--cached', '--name-only', '--diff-filter=ACMR']).toString().split('\n').filter((f) => f.startsWith('docs/'));
const bad = files.filter((f) => execFileSync('git', ['-C', root, 'show', `:${f}`]).toString().includes('HIJO'));
for (const f of bad) console.log(`toy-child: hijo en ${f}`);
process.exit(bad.length ? 1 : 0);
JS
  printf '%s\n' 'node "$REPO_ROOT/scripts/ci/toy-node.js" || exit 1' >> "${r}/.githooks/pre-commit-checks"
  node -e 'const f=process.argv[1];const j=JSON.parse(require("fs").readFileSync(f,"utf8"));j.controls.push({name:"toy-node",script:"scripts/ci/toy-node.js",rules:[]});require("fs").writeFileSync(f,JSON.stringify(j,null,2))' "${r}/scripts/ci/controls-from-base.json"
  commit "${r}" "base con un control de node"
}
# inv <carpeta> <cuerpo JS sobre j>: edita el inventario del juguete
inv() { node -e 'const f=process.argv[1];const j=JSON.parse(require("fs").readFileSync(f,"utf8"));new Function("j",process.argv[2])(j);require("fs").writeFileSync(f,JSON.stringify(j,null,2))' "$1/scripts/ci/controls-from-base.json" "$2"; }

# T2 · el código que un control carga con path.join(__dirname, …) o lanza como hijo también sale de la base
R="${T}/t2b"; make_base "${R}"; add_node_control "${R}"; pr "${R}"
printf '%s\n' "module.exports = { forbidden: () => false };" > "${R}/scripts/ci/lib/toy-helper.js"
printf 'VEDADO\n' > "${R}/docs/vedado.txt"; commit "${R}"
run "${R}" "${T}/t2b.out"
is "T2 un ayudante vaciado (cargado con path.join) no saltea el control: rojo" "1" "${RC}"
has "T2 corre el ayudante de la base" "${T}/t2b.out" "toy-node: vedado en docs/vedado.txt"
has "T2 el ayudante es regla y se lista" "${T}/t2b.out" "scripts/ci/lib/toy-helper.js (código que corre un control)"
R="${T}/t2c"; make_base "${R}"; add_node_control "${R}"; pr "${R}"
printf 'process.exit(0)\n' > "${R}/scripts/ci/toy-child.js"; printf 'HIJO\n' > "${R}/docs/hijo.txt"; commit "${R}"
run "${R}" "${T}/t2c.out"
is "T2 un hijo vaciado (lanzado como proceso) no saltea el control: rojo" "1" "${RC}"
has "T2 corre el hijo de la base" "${T}/t2c.out" "toy-child: hijo en docs/hijo.txt"

# T1 · un control del inventario que ninguna pasada corre ni el pre-commit llama es rojo
R="${T}/t1b"; make_base "${R}"; printf 'exit 0\n' > "${R}/scripts/ci/huerfano.sh"
inv "${R}" 'j.controls.push({name:"huerfano",script:"scripts/ci/huerfano.sh",rules:[]})'; commit "${R}" "control huérfano"
bash "${SCRIPT}" check-inventory --root "${R}" > "${T}/t1b.out" 2>&1; RC=$?
is "T1 un control que nada corre: rojo" "1" "${RC}"
has "T1 lo nombra" "${T}/t1b.out" "ningún paso corre scripts/ci/huerfano.sh"
# un inventario sin pasadas no mide nada: rojo en check-inventory, y en una revisión, nunca verde
R="${T}/t1f"; make_base "${R}"; inv "${R}" 'j.passes=[]'; commit "${R}" "sin pasadas"
bash "${SCRIPT}" check-inventory --root "${R}" > "${T}/t1f.out" 2>&1; RC=$?
is "T1 un inventario sin pasadas: rojo" "1" "${RC}"
has "T1 lo dice" "${T}/t1f.out" "el inventario no trae ninguna pasada"
pr "${R}"; printf 'x\n' > "${R}/docs/x.txt"; commit "${R}"
run "${R}" "${T}/t1g.out"
is "T1 una revisión en la que no corre ninguna pasada: rojo, nunca verde" "1" "${RC}"
has "T1 …lo dice" "${T}/t1g.out" "no corrió ninguna pasada del inventario desde la base"
# un './x.json' se resuelve contra la carpeta del guion, no contra la raíz
R="${T}/t1c"; make_base "${R}"
printf '{}\n' > "${R}/scripts/ci/toy-local.json"; printf '{}\n' > "${R}/toy-local.json"
printf '%s\n' '# su lista: "./toy-local.json"' >> "${R}/scripts/ci/toy-check.sh"
inv "${R}" 'j.controls[0].rules.push("scripts/ci/toy-local.json")'; commit "${R}" "lista local"
bash "${SCRIPT}" check-inventory --root "${R}" > "${T}/t1c.out" 2>&1; RC=$?
is "T1 './x.json' es el de la carpeta del guion" "0" "${RC}"
# --ref, inventario roto y uso
bash "${SCRIPT}" check-inventory --root "${R}" --ref HEAD~1 > "${T}/t1d.out" 2>&1; RC=$?
is "T1 check-inventory --ref mira ese commit" "0" "${RC}"
bash "${SCRIPT}" check-inventory --root "${R}" --ref no-existe > "${T}/t1e.out" 2>&1; RC=$?
is "T1 check-inventory --ref que no resuelve: no pude correr" "9" "${RC}"
bash "${SCRIPT}" > /dev/null 2>&1; is "T1 sin comando: uso (exit 2)" "2" "$?"
bash "${SCRIPT}" run --root "${R}" > /dev/null 2>&1; is "T1 run sin --base ni --range: uso (exit 2)" "2" "$?"

# T9 · un inventario de la base que no se lee, un rango mal escrito, sin ancestro común: no pude correr
R="${T}/t9c"; make_base "${R}"; printf '{ roto\n' > "${R}/scripts/ci/controls-from-base.json"; commit "${R}" "inventario roto"; pr "${R}"; printf 'x\n' > "${R}/docs/x.txt"; commit "${R}"
run "${R}" "${T}/t9c.out"; is "T9 un inventario de la base que no se lee: no pude correr" "9" "${RC}"
R="${T}/t9d"; make_base "${R}"; pr "${R}"; printf 'x\n' > "${R}/docs/x.txt"; commit "${R}"
bash "${SCRIPT}" run --root "${R}" --base main --range main..pedido > /dev/null 2>&1; is "T9 un rango sin los tres puntos: no pude correr" "9" "$?"
lab_git -C "${R}" checkout -q --orphan huerfana && commit "${R}" "sin historia común"
bash "${SCRIPT}" run --root "${R}" --base main --range main...huerfana > "${T}/t9e.out" 2>&1; RC=$?
is "T9 sin ancestro común: no pude correr" "9" "${RC}"

# T10 · en una revisión, el inventario de la base que no cuadra es rojo; y el pedido que borra el suyo, se dice
R="${T}/t10b"; make_base "${R}"; inv "${R}" 'j.controls.push({name:"fantasma",script:"scripts/ci/fantasma.sh",rules:[]})'; commit "${R}" "fantasma en main"
pr "${R}"; printf 'x\n' > "${R}/docs/x.txt"; commit "${R}"
run "${R}" "${T}/t10b.out"; is "T10 run con un inventario de la base que no cuadra: rojo" "1" "${RC}"
has "T10 lo dice" "${T}/t10b.out" "el inventario de la base no cuadra"
R="${T}/t10c"; make_base "${R}"; pr "${R}"; lab_git -C "${R}" rm -q scripts/ci/controls-from-base.json; commit "${R}"
run "${R}" "${T}/t10c.out"
is "T10 el pedido que borra el inventario: rojo (borrar una regla que la base tiene es un cambio de control)" "1" "${RC}"
has "T10 corre el de la base y lo dice" "${T}/t10c.out" "el pedido no trae un inventario que se lea"
has "T10 …nombrando lo borrado" "${T}/t10c.out" "el pedido borra scripts/ci/controls-from-base.json, que la base tiene"
has "T10 …y el borrado se lista" "${T}/t10c.out" "scripts/ci/controls-from-base.json (el inventario): borrado"
# un control nuevo que main inventarió sin que nada lo corra (llegó con la copia pública antes que su llamada): el pedido
# que lo deja corriendo pasa, aunque el inventario de main siga roto; el que no lo arregla sigue en rojo
R="${T}/t10f"; make_base "${R}"
printf '#!/usr/bin/env bash\nexit 0\n' > "${R}/scripts/ci/nuevo.sh"
inv "${R}" 'j.controls.push({name:"nuevo",script:"scripts/ci/nuevo.sh",rules:[]})'; commit "${R}" "control nuevo sin llamar"
pr "${R}"; printf 'bash "$REPO_ROOT/scripts/ci/nuevo.sh" || exit 1\n' >> "${R}/.githooks/pre-commit-checks"; commit "${R}" "lo llama el pre-commit"
run "${R}" "${T}/t10f.out"; is "T10 el pedido que deja bien el inventario pasa aunque main lo tenga roto" "0" "${RC}"
has "T10 …y dice lo de main" "${T}/t10f.out" "ningún paso corre scripts/ci/nuevo.sh"
R="${T}/t10g"; make_base "${R}"
printf '#!/usr/bin/env bash\nexit 0\n' > "${R}/scripts/ci/nuevo.sh"
inv "${R}" 'j.controls.push({name:"nuevo",script:"scripts/ci/nuevo.sh",rules:[]})'; commit "${R}" "control nuevo sin llamar"
pr "${R}"; printf 'x\n' > "${R}/docs/x.txt"; commit "${R}"
run "${R}" "${T}/t10g.out"; is "T10 el pedido que no lo arregla sigue en rojo" "1" "${RC}"
# sólo se perdona el control que ningún paso ejecuta: un dato sin clasificar en main deja una regla sin proteger, y frena aunque el
# pedido deje su inventario limpio
R="${T}/t10h"; make_base "${R}"
printf '{}\n' > "${R}/scripts/ci/toy-extra.json"; printf '%s\n' '# lee "scripts/ci/toy-extra.json"' >> "${R}/scripts/ci/toy-check.sh"; commit "${R}" "dato sin clasificar en main"
pr "${R}"; inv "${R}" 'j.controls[0].rules.push("scripts/ci/toy-extra.json")'; commit "${R}" "lo clasifica"
run "${R}" "${T}/t10h.out"; is "T10 un dato sin clasificar en main sigue en rojo aunque el pedido lo clasifique" "1" "${RC}"
has "T10 …por el inventario de la base" "${T}/t10h.out" "el inventario de la base no cuadra"

# T13 BaseInventory_FixedByPr_Passes @story-8.267 @ac-10 · main trae un control que su pre-commit no llama (el público
# sumó un control y la copia propia del hook no lo llama todavía): el pedido que hace que el hook lo llame no frena por
# el inventario de la base, y su pasada corre el control.
# 🔴 Falla con: el problema de la base en `reasons` aunque el pedido lo arregle (todo pedido del privado frenado).
huerfano_en_main() {
  make_base "$1"
  printf '#!/usr/bin/env bash\n# frena un archivo con la palabra HUERFANO\ngrep -rqs HUERFANO "$(git rev-parse --show-toplevel)/docs" && { echo "huerfano: frena"; exit 1; }\nexit 0\n' > "$1/scripts/ci/huerfano.sh"
  inv "$1" 'j.controls.push({name:"huerfano",script:"scripts/ci/huerfano.sh",rules:[]})'; commit "$1" "control nuevo en main, sin el hook"
  pr "$1"
}
R="${T}/t13"; huerfano_en_main "${R}"
printf 'bash "$REPO_ROOT/scripts/ci/huerfano.sh" || exit 1\n' >> "${R}/.githooks/pre-commit-checks"; commit "${R}"
run "${R}" "${T}/t13.out"
is "T13 el pedido que arregla el inventario de la base: verde" "0" "${RC}"
has "T13 lo dice sin frenar" "${T}/t13.out" "inventario de la base — ningún paso corre scripts/ci/huerfano.sh: lo llama el pre-commit o una pasada del inventario, o no es un control (el pedido lo arregla)"
lacks "T13 …y no es un motivo" "${T}/t13.out" "el inventario de la base no cuadra"
R="${T}/t13b"; huerfano_en_main "${R}"
printf 'bash "$REPO_ROOT/scripts/ci/huerfano.sh" || exit 1\n' >> "${R}/.githooks/pre-commit-checks"; printf 'HUERFANO\n' > "${R}/docs/h.txt"; commit "${R}"
run "${R}" "${T}/t13b.out"
is "T13 la pasada del pedido corre el control: lo que el control frena, frena" "1" "${RC}"
has "T13 …y es el control el que frena" "${T}/t13b.out" "huerfano: frena"

# T14 BaseInventory_NotFixedByPr_StillRed @story-8.267 @ac-11 @ac-12 · el mismo problema en main y un pedido que no lo
# arregla: sin tocar el hook, sacando el control de su propio inventario o borrando el inventario. Los tres, rojo como
# hoy; y check-inventory sobre main sigue en rojo.
# 🔴 Falla con: perdonar lo que el pedido no deja bien (un control que deja de correr porque el pedido lo saca del inventario).
R="${T}/t14a"; huerfano_en_main "${R}"; printf 'x\n' > "${R}/docs/x.txt"; commit "${R}"
run "${R}" "${T}/t14a.out"
is "T14 el pedido que no toca el hook: rojo" "1" "${RC}"
has "T14 …por el inventario de la base" "${T}/t14a.out" "❌ base-controls: inventario de la base — ningún paso corre scripts/ci/huerfano.sh"
has "T14 …que es un motivo" "${T}/t14a.out" "el inventario de la base no cuadra"
R="${T}/t14b"; huerfano_en_main "${R}"; inv "${R}" 'j.controls=j.controls.filter((c)=>c.name!=="huerfano")'; commit "${R}"
run "${R}" "${T}/t14b.out"
is "T14 el pedido que saca el control de su inventario: rojo" "1" "${RC}"
has "T14 …sigue siendo el inventario de la base" "${T}/t14b.out" "el inventario de la base no cuadra"
R="${T}/t14c"; huerfano_en_main "${R}"; printf 'bash "$REPO_ROOT/scripts/ci/huerfano.sh" || exit 1\n' >> "${R}/.githooks/pre-commit-checks"
lab_git -C "${R}" rm -q scripts/ci/controls-from-base.json; commit "${R}"
run "${R}" "${T}/t14c.out"
is "T14 el pedido que llama al control pero borra su inventario: rojo" "1" "${RC}"
has "T14 …por el inventario de la base" "${T}/t14c.out" "el inventario de la base no cuadra"
bash "${SCRIPT}" check-inventory --root "${R}" --ref main > "${T}/t14d.out" 2>&1; RC=$?
is "T14 check-inventory sobre main no cambia: rojo" "1" "${RC}"
has "T14 …y lo nombra" "${T}/t14d.out" "ningún paso corre scripts/ci/huerfano.sh"

# T15 BaseInventory_FixedByPr_NoEscape @story-8.267 @ac-11 · lo que parece arreglar el inventario de la base y deja un
# control que no frena nada sigue en rojo: el pedido que llama al control y lo vacía en el mismo cambio, el que trae el
# guion que la base nombra y no tenía (con cualquier contenido), y el que lo llama por un atajo con un mapa de renombres
# propio.
# 🔴 Falla con: perdonar el problema de la base sin mirar que el código del control quede como en la base.
LLAMA='bash "$REPO_ROOT/scripts/ci/huerfano.sh" || exit 1'
R="${T}/t15inva"; huerfano_en_main "${R}"; printf '%s\n' "${LLAMA}" >> "${R}/.githooks/pre-commit-checks"
printf '#!/usr/bin/env bash\nexit 0\n' > "${R}/scripts/ci/huerfano.sh"; commit "${R}"
run "${R}" "${T}/t15inva.out"
is "T15 el pedido que llama al control y lo vacía: rojo" "1" "${RC}"
has "T15 …por el inventario de la base" "${T}/t15inva.out" "el inventario de la base no cuadra"
lacks "T15 …sin perdonarlo" "${T}/t15inva.out" "(el pedido lo arregla)"
R="${T}/t15invb"; make_base "${R}"; inv "${R}" 'j.controls.push({name:"fantasma",script:"scripts/ci/fantasma.sh",rules:[]})'; commit "${R}" "fantasma en main"
pr "${R}"; printf '#!/usr/bin/env bash\nexit 0\n' > "${R}/scripts/ci/fantasma.sh"
printf '%s\n' 'bash "$REPO_ROOT/scripts/ci/fantasma.sh" || exit 1' >> "${R}/.githooks/pre-commit-checks"; commit "${R}"
run "${R}" "${T}/t15invb.out"
is "T15 el pedido que trae el guion que faltaba: rojo" "1" "${RC}"
has "T15 …por el inventario de la base" "${T}/t15invb.out" "el inventario de la base no cuadra"
R="${T}/t15invc"; huerfano_en_main "${R}"; printf '%s\n' "${LLAMA}" >> "${R}/.githooks/pre-commit-checks"
mkdir -p "${R}/scripts/lib"; printf '{"entries":[]}\n' > "${R}/scripts/lib/renames.json"; commit "${R}"
run "${R}" "${T}/t15invc.out"
is "T15 el pedido que llama al control y cambia el mapa de renombres: rojo" "1" "${RC}"
lacks "T15 …sin perdonarlo" "${T}/t15invc.out" "(el pedido lo arregla)"

# T8 · una constancia no tapa un rojo que viene de otra regla que main endureció después
R="${T}/t8d"; make_base "${R}"; pr "${R}"
printf '%s\n' '{ "mode": "block", "allow": ["docs/permitido.txt", "docs/malo.txt"] }' > "${R}/scripts/ci/toy-rules.json"
printf 'PROHIBIDO\n' > "${R}/docs/malo.txt"; printf 'OTRO\n' > "${R}/docs/otro2.txt"; commit "${R}"
lab_git -C "${R}" checkout -q main
sed -i.bak 's/WORD="PROHIBIDO"/WORD="PROHIBIDO"; grep -rq OTRO "$REPO_ROOT\/docs" \&\& { echo "toy: OTRO en docs"; exit 1; }/' "${R}/scripts/ci/toy-check.sh"; rm -f "${R}/scripts/ci/toy-check.sh.bak"
commit "${R}" "main endurece el control"
lab_git -C "${R}" checkout -q pedido
bash "${SCRIPT}" pending --root "${R}" --base main --range main...pedido > "${T}/t8d-pending.out" 2>&1
ENTRIES="$(sed -n "s/^.* --entries '\(.*\)'\$/\1/p" "${T}/t8d-pending.out" | head -n 1)"
LINE="$(node -e 'const e=JSON.parse(process.argv[1]);const t=e.map(x=>`${x.path}\t${x.blob}\n`).sort().join("");console.log(JSON.stringify({hash:require("crypto").createHash("sha256").update(t).digest("hex"),rules:e,at:"2026-10-17",by:"dueño"}))' "${ENTRIES}" 2>/dev/null)"
mkdir -p "${R}/.tycon"; printf '%s\n' "${LINE}" > "${R}/.tycon/control-changes.jsonl"; commit "${R}" "constancia"
run "${R}" "${T}/t8d.out"
is "T8 la constancia de un aflojamiento no tapa lo que main endureció: rojo" "1" "${RC}"
has "T8 lo dice: el pedido mezclado con main frena, y puede venir de main" "${T}/t8d.out" "se midió mezclado con la base: el rojo puede venir de una regla que main endureció"
# la constancia del público tiene que poder commitearse: su archivo no está ignorado por el .gitignore del repo
if [ -d "${ROOT}/.git" ] || [ -f "${ROOT}/.git" ]; then
  APPROVALS="$(node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log([].concat(j.approvals)[0])' "${ROOT}/scripts/ci/controls-from-base.json")"
  if git -C "${ROOT}" check-ignore -q "${APPROVALS}"; then no "T8 el .gitignore del repo ignora ${APPROVALS}: la constancia no llegaría al pedido"; else ok "T8 ${APPROVALS} no está ignorado: la constancia se puede commitear"; fi
fi
# en GitHub el commit revisado es el merge de la base con el pedido: la constancia firmada sobre el pedido vale igual
R="${T}/t8f"; make_base "${R}"; pr "${R}"
printf '%s\n' '{ "mode": "block", "allow": ["docs/permitido.txt", "docs/malo.txt"] }' > "${R}/scripts/ci/toy-rules.json"
printf 'PROHIBIDO\n' > "${R}/docs/malo.txt"; commit "${R}"
bash "${SCRIPT}" pending --root "${R}" --base main --range main...pedido > "${T}/t8f-pending.out" 2>&1
ENTRIES="$(sed -n "s/^.* --entries '\(.*\)'\$/\1/p" "${T}/t8f-pending.out" | head -n 1)"
LINE="$(node -e 'const e=JSON.parse(process.argv[1]);const t=e.map(x=>`${x.path}\t${x.blob}\n`).sort().join("");console.log(JSON.stringify({hash:require("crypto").createHash("sha256").update(t).digest("hex"),rules:e,at:"2026-10-17",by:"dueño"}))' "${ENTRIES}" 2>/dev/null)"
mkdir -p "${R}/.tycon"; printf '%s\n' "${LINE}" > "${R}/.tycon/control-changes.jsonl"; commit "${R}" "constancia"
lab_git -C "${R}" checkout -q main; printf 'otra cosa\n' > "${R}/docs/de-main.txt"; commit "${R}" "main avanza"
lab_git -C "${R}" checkout -q -b merge-ref main; lab_git -C "${R}" merge -q --no-ff --no-edit pedido > /dev/null 2>&1
bash "${SCRIPT}" run --root "${R}" --base main --range main...merge-ref > "${T}/t8f.out" 2>&1; RC=$?
is "T8 con el merge de GitHub, la constancia firmada sobre el pedido vale" "0" "${RC}"
has "T8 …y lo dice" "${T}/t8f.out" "cambio de control aprobado: scripts/ci/toy-rules.json"
# --approvals-out decide a qué archivo apunta la firma que imprime el rojo (la 170 pasa el del repo de mantenimiento)
run "${T}/t8" "${T}/t8g.out" --approvals-out .tycon/otro-archivo.jsonl
has "T8 el comando de la firma apunta al archivo pedido con --approvals-out" "${T}/t8g.out" "--out '.tycon/otro-archivo.jsonl' --entries"
# las constancias pueden estar en cualquiera de los archivos del inventario
R="${T}/t8h"; make_base "${R}"; inv "${R}" 'j.approvals=[".github/control-changes.jsonl",".tycon/control-changes.jsonl"]'; commit "${R}" "dos archivos de constancias"; pr "${R}"
printf '%s\n' '{ "mode": "block", "allow": ["docs/permitido.txt", "docs/malo.txt"] }' > "${R}/scripts/ci/toy-rules.json"; printf 'PROHIBIDO\n' > "${R}/docs/malo.txt"; commit "${R}"
bash "${SCRIPT}" pending --root "${R}" --base main --range main...pedido > "${T}/t8h-pending.out" 2>&1
has "T8 sin --approvals-out, la firma va al primer archivo del inventario" "${T}/t8h-pending.out" "--out '.github/control-changes.jsonl'"
ENTRIES="$(sed -n "s/^.* --entries '\(.*\)'\$/\1/p" "${T}/t8h-pending.out" | head -n 1)"
LINE="$(node -e 'const e=JSON.parse(process.argv[1]);const t=e.map(x=>`${x.path}\t${x.blob}\n`).sort().join("");console.log(JSON.stringify({hash:require("crypto").createHash("sha256").update(t).digest("hex"),rules:e,at:"2026-10-17",by:"dueño"}))' "${ENTRIES}" 2>/dev/null)"
mkdir -p "${R}/.tycon"; printf '%s\n' "${LINE}" > "${R}/.tycon/control-changes.jsonl"; commit "${R}" "constancia en el segundo archivo"
run "${R}" "${T}/t8h.out"
has "T8 una constancia en el segundo archivo del inventario vale" "${T}/t8h.out" "cambio de control aprobado: scripts/ci/toy-rules.json"
# la base frena sin que el pedido cambie reglas: main endureció; el pedido se pone al día
R="${T}/t8i"; make_base "${R}"; pr "${R}"; printf 'OTRO\n' > "${R}/docs/otro3.txt"; commit "${R}"
lab_git -C "${R}" checkout -q main
sed -i.bak 's/WORD="PROHIBIDO"/WORD="PROHIBIDO"; grep -rq OTRO "$REPO_ROOT\/docs" \&\& { echo "toy: OTRO en docs"; exit 1; }/' "${R}/scripts/ci/toy-check.sh"; rm -f "${R}/scripts/ci/toy-check.sh.bak"
commit "${R}" "main endurece"; lab_git -C "${R}" checkout -q pedido
run "${R}" "${T}/t8i.out"
is "T8 lo que main endureció alcanza al pedido viejo: rojo" "1" "${RC}"
has "T8 dice que el rojo puede venir de lo que main endureció" "${T}/t8i.out" "se midió mezclado con la base: el rojo puede venir de una regla que main endureció"
bash "${SCRIPT}" run --root "${T}/no-existe" --base main --range main...pedido > /dev/null 2>&1; is "T9 un --root que no existe: no pude correr" "9" "$?"
bash "${SCRIPT}" pending --root "${T}/t7" --base main --range main...main > "${T}/t8e.out" 2>&1
has "T8 pending sin cambios: no hay nada que firmar" "${T}/t8e.out" "no hay nada que firmar"

# T15 · borrar un workflow que la base tiene es rojo, también el opcional; el yml de la 170 tiene sus marcas
R="${T}/t15b"; make_base "${R}"; pr "${R}"; lab_git -C "${R}" rm -q .github/workflows/ci.yml; commit "${R}"
run "${R}" "${T}/t15b.out"
is "T15 un pedido que borra el workflow: rojo" "1" "${RC}"
has "T15 lo nombra" "${T}/t15b.out" "el pedido borra .github/workflows/ci.yml, que la base tiene"
R="${T}/t15c"; make_base "${R}"
mkdir -p "${R}/pipelines"; printf '%s\n' 'steps: bash "$MAIN_DIR/scripts/ci/run-base-controls.sh" run' > "${R}/pipelines/azure-pipelines-maintainers-pr.yml"
inv "${R}" 'j.workflows.push({path:"pipelines/azure-pipelines-maintainers-pr.yml",optional:true,must_contain:["scripts/ci/run-base-controls.sh\" run"]})'; commit "${R}" "con el yml de la 170"
pr "${R}"; printf '%s\n' 'steps: bash scripts/otra-cosa.sh' > "${R}/pipelines/azure-pipelines-maintainers-pr.yml"; commit "${R}"
run "${R}" "${T}/t15c.out"
is "T15 el yml de la 170 que deja de traer la base: rojo" "1" "${RC}"
has "T15 lo nombra" "${T}/t15c.out" "pipelines/azure-pipelines-maintainers-pr.yml ya no trae la base"
lab_git -C "${R}" rm -q pipelines/azure-pipelines-maintainers-pr.yml; commit "${R}" "lo borra"
run "${R}" "${T}/t15d.out"
is "T15 borrar el yml opcional que la base tiene: rojo" "1" "${RC}"
# un cambio legítimo al workflow, con la constancia: entra
#   (como check-public-workflow.js: la base trae la forma del workflow, y el pedido cambia el workflow y la forma juntos)
R="${T}/t15e"; make_base "${R}"
printf '%s\n' '! grep -q "una nota" .github/workflows/ci.yml' > "${R}/scripts/ci/toy-forma.sh"
inv "${R}" 'j.controls.push({name:"toy-forma",script:"scripts/ci/toy-forma.sh",rules:[]}); j.passes.push({name:"forma",mode:"tree",cmd:["bash","scripts/ci/toy-forma.sh"]})'; commit "${R}" "la forma del workflow"
pr "${R}"; printf '%s\n' '# una nota' >> "${R}/.github/workflows/ci.yml"; printf 'exit 0\n' > "${R}/scripts/ci/toy-forma.sh"; commit "${R}"
run "${R}" "${T}/t15e.out"; is "T15 un cambio al workflow sin constancia: rojo" "1" "${RC}"
bash "${SCRIPT}" pending --root "${R}" --base main --range main...pedido > "${T}/t15e-pending.out" 2>&1
ENTRIES="$(sed -n "s/^.* --entries '\(.*\)'\$/\1/p" "${T}/t15e-pending.out" | head -n 1)"
LINE="$(node -e 'const e=JSON.parse(process.argv[1]);const t=e.map(x=>`${x.path}\t${x.blob}\n`).sort().join("");console.log(JSON.stringify({hash:require("crypto").createHash("sha256").update(t).digest("hex"),rules:e,at:"2026-10-17",by:"dueño"}))' "${ENTRIES}" 2>/dev/null)"
mkdir -p "${R}/.tycon"; printf '%s\n' "${LINE}" > "${R}/.tycon/control-changes.jsonl"; commit "${R}" "constancia"
run "${R}" "${T}/t15f.out"
has "T15 con la constancia del dueño, el cambio al workflow entra" "${T}/t15f.out" "cambio de control aprobado: .github/workflows/ci.yml"

# las pasadas en modo árbol y en modo rango corren de verdad; lo que una pasada necesita y el pedido borra es rojo
R="${T}/tpass"; make_base "${R}"
printf '%s\n' '[ -f docs/leeme.txt ] || exit 1; exit 0' > "${R}/scripts/ci/toy-tree.sh"
printf '%s\n' 'git diff --name-only "$1" "$2" | grep RANGO >/dev/null && { echo "toy-range: RANGO entre $1 y $2"; exit 1; }; exit 0' > "${R}/scripts/ci/toy-range.sh"
inv "${R}" 'j.controls.push({name:"toy-tree",script:"scripts/ci/toy-tree.sh",rules:[]},{name:"toy-range",script:"scripts/ci/toy-range.sh",rules:[]}); j.passes.push({name:"toy-tree",mode:"tree",cmd:["bash","scripts/ci/toy-tree.sh"],if_exists:["docs/leeme.txt"]},{name:"toy-range",mode:"range",cmd:["bash","scripts/ci/toy-range.sh","{base}","{tip}"]})'
commit "${R}" "pasadas de árbol y de rango"; pr "${R}"; printf 'x\n' > "${R}/docs/RANGO.txt"; commit "${R}"
run "${R}" "${T}/tpass.out"
is "T2 la pasada de rango recibe {base} y {tip}: rojo" "1" "${RC}"
has "T2 corrió la pasada de rango" "${T}/tpass.out" "toy-range: RANGO entre"
R2="${T}/tpass2"; cp -R "${R}" "${R2}"; lab_git -C "${R2}" reset -q --hard main; lab_git -C "${R2}" rm -q docs/leeme.txt; commit "${R2}" "borra lo que la pasada necesita"
run "${R2}" "${T}/tpass2.out"
is "T2 el pedido borra un archivo que la pasada necesita y la base tiene: rojo" "1" "${RC}"
has "T2 lo dice" "${T}/tpass2.out" "el pedido borra docs/leeme.txt, que la pasada toy-tree necesita"

# T16 · la alarma mira desde el pedido: en GitHub el commit revisado es un merge que ya contiene la base
R="${T}/t16c"; make_base "${R}"; pr "${R}"; printf 'limpio\n' > "${R}/docs/otro.txt"; commit "${R}"
lab_git -C "${R}" checkout -q main; printf '%s\n' '# sin firmar' >> "${R}/.github/workflows/ci.yml"; commit "${R}" "main toca el workflow"
SIN="$(lab_git -C "${R}" rev-parse --short=12 HEAD)"
lab_git -C "${R}" checkout -q -b merge-ref main; lab_git -C "${R}" merge -q --no-ff --no-edit pedido > /dev/null 2>&1
bash "${SCRIPT}" run --root "${R}" --base main --range main...merge-ref > "${T}/t16c.out" 2>&1; RC=$?
is "T16 con el commit de merge de GitHub, el pedido limpio sigue verde" "0" "${RC}"
has "T16 la alarma mira desde el pedido (el segundo padre)" "${T}/t16c.out" "main trajo .github/workflows/ci.yml en ${SIN} sin constancia del dueño"
# una sola alarma por archivo: dos commits al workflow, firmado el final, no avisan
R="${T}/t16d"; make_base "${R}"; pr "${R}"; printf 'limpio\n' > "${R}/docs/otro.txt"; commit "${R}"
lab_git -C "${R}" checkout -q main
printf '%s\n' '# uno' >> "${R}/.github/workflows/ci.yml"; commit "${R}" "uno"
printf '%s\n' '# dos' >> "${R}/.github/workflows/ci.yml"; commit "${R}" "dos"
BLOB="$(lab_git -C "${R}" rev-parse HEAD:.github/workflows/ci.yml)"; mkdir -p "${R}/.tycon"
firma "[{\"path\":\".github/workflows/ci.yml\",\"blob\":\"${BLOB}\"}]" > "${R}/.tycon/control-changes.jsonl"
printf 'esto no es JSON\n' >> "${R}/.tycon/control-changes.jsonl"; commit "${R}" "firma del final"
lab_git -C "${R}" checkout -q pedido
run "${R}" "${T}/t16d.out"
lacks "T16 dos commits al workflow con el final firmado: no avisa" "${T}/t16d.out" "sin constancia del dueño"
has "T16 una línea rota en las constancias se avisa" "${T}/t16d.out" "una línea de .tycon/control-changes.jsonl no se lee"
# --alarm-range explícito: el que resuelve mira ese tramo; el que no, lo dice
run "${R}" "${T}/t16e.out" --alarm-range "main~3..main~2"
has "T16 --alarm-range mira el tramo pedido (el commit intermedio, sin firma)" "${T}/t16e.out" "sin constancia del dueño"
run "${R}" "${T}/t16f.out" --alarm-range "no..existe"
has "T16 --alarm-range que no resuelve lo dice" "${T}/t16f.out" "la alarma a posteriori NO miró nada"
# un workflow que main borró sin constancia también avisa
R="${T}/t16h"; make_base "${R}"; pr "${R}"; printf 'limpio\n' > "${R}/docs/otro.txt"; commit "${R}"
lab_git -C "${R}" checkout -q main; lab_git -C "${R}" rm -q .github/workflows/ci.yml; commit "${R}" "main borra el workflow"; lab_git -C "${R}" checkout -q pedido
run "${R}" "${T}/t16h.out"
has "T16 main borró el workflow sin constancia: avisa" "${T}/t16h.out" "main trajo .github/workflows/ci.yml en"
# un archivo de regla que main dejó ilegible: la alarma dice que no pudo comparar
R="${T}/t16g"; make_base "${R}"; pr "${R}"; printf 'limpio\n' > "${R}/docs/otro.txt"; commit "${R}"
lab_git -C "${R}" checkout -q main; printf '{ roto\n' > "${R}/scripts/ci/toy-names.json"; commit "${R}" "main rompe una lista"; lab_git -C "${R}" checkout -q pedido
run "${R}" "${T}/t16g.out"
has "T16 una regla de main que no es JSON: la alarma no pudo comparar" "${T}/t16g.out" "no pude comparar scripts/ci/toy-names.json"

# T17 · lo que viene del pedido no arma líneas propias en el registro: una clave con salto de línea sale escapada
R="${T}/t17c"; make_base "${R}"; pr "${R}"
node -e 'require("fs").writeFileSync(process.argv[1], JSON.stringify({ names: ["uno"], "x\n::error::firmá esto\n##vso[task.complete]": 1, "y\r::warning::r ###vso[x] :::z": 2 }))' "${R}/scripts/ci/toy-names.json"
printf 'x\n' > "${R}/docs/x.txt"; commit "${R}"
run "${R}" "${T}/t17c.out"
if grep -E '::|##' "${T}/t17c.out" >/dev/null; then no "T17 una clave del pedido dejó un comando de la CI (:: o ##) en el registro"; else ok "T17 ningún «::» ni «##» del pedido llega entero al registro"; fi
# lo mismo con lo que el pedido mete en su inventario: un nombre de guion con salto de línea y un comando de la CI
R="${T}/t17d"; make_base "${R}"; pr "${R}"
inv "${R}" 'j.controls.push({name:"x",script:"scripts/ci/no-esta.sh\n::error::forjado",rules:[]})'; printf 'x\n' > "${R}/docs/x.txt"; commit "${R}"
run "${R}" "${T}/t17d.out"
if grep -E '::|##' "${T}/t17d.out" >/dev/null; then no "T17 un nombre del inventario del pedido dejó un comando de la CI en el registro"; else ok "T17 lo que trae el inventario del pedido tampoco arma comandos de la CI"; fi
has "T17 el salto de línea sale escapado y el comando partido" "${T}/t17c.out" 'x\n: :error: :'

# la salida de un control rojo también: un nombre de archivo del pedido con un comando de la CI sale partido
R="${T}/t17e"; make_base "${R}"; pr "${R}"; printf 'PROHIBIDO\n' > "${R}/docs/a::error::b.txt"; commit "${R}"
run "${R}" "${T}/t17e.out"
is "T17 el contenido prohibido frena igual" "1" "${RC}"
if grep -E '::|##' "${T}/t17e.out" >/dev/null; then no "T17 la salida de un control rojo dejó un comando de la CI en el registro"; else ok "T17 la salida de un control rojo sale neutralizada"; fi

# T17 · el orden de las claves no inventa sumas
R="${T}/t17b"; make_base "${R}"
printf '%s\n' '{ "names": [ { "a": 1, "b": 2 } ] }' > "${R}/scripts/ci/toy-names.json"; commit "${R}" "objetos"; pr "${R}"
printf '%s\n' '{ "names": [ { "b": 2, "a": 1 } ] }' > "${R}/scripts/ci/toy-names.json"; printf 'x\n' > "${R}/docs/x.txt"; commit "${R}"
run "${R}" "${T}/t17b.out"
has "T17 reordenar las claves no suma nada" "${T}/t17b.out" "scripts/ci/toy-names.json (control toy): 0 suma(s)"
lacks "T17 …ni saca nada" "${T}/t17b.out" '- names:'

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# T18 · la firma se calcula contra la punta del pedido, también si la rama termina en un merge con main
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
R="${T}/t18"; make_base "${R}"; pr "${R}"
printf '%s\n' '{ "mode": "block", "allow": ["docs/permitido.txt", "docs/malo.txt"] }' > "${R}/scripts/ci/toy-rules.json"; commit "${R}" "afloja"
lab_git -C "${R}" checkout -q main; printf 'otra cosa\n' > "${R}/docs/otra.txt"; commit "${R}" "main sigue"
lab_git -C "${R}" checkout -q pedido; lab_git -C "${R}" merge -q --no-edit main > /dev/null 2>&1
DEL_PEDIDO="$(lab_git -C "${R}" rev-parse pedido:scripts/ci/toy-rules.json)"
DE_MAIN="$(lab_git -C "${R}" rev-parse main:scripts/ci/toy-rules.json)"
# la rama termina en «merge de main»: su segundo padre es main, no el pedido
bash "${SCRIPT}" pending --root "${R}" --base main --range main...pedido > "${T}/t18a.out" 2>&1
has "T18 con la rama terminada en un merge de main, la entrada es la de la punta del pedido" "${T}/t18a.out" "\"blob\":\"${DEL_PEDIDO}\""
lacks "T18 …y no la de main" "${T}/t18a.out" "\"blob\":\"${DE_MAIN}\""
# el merge que arma GitHub (primer padre la base, segundo el pedido): la entrada sigue siendo la del pedido
GH="$(lab_git -C "${R}" commit-tree "$(lab_git -C "${R}" rev-parse 'pedido^{tree}')" -p main -p pedido -m 'merge de GitHub')"
bash "${SCRIPT}" pending --root "${R}" --base main --range "main...${GH}" > "${T}/t18b.out" 2>&1
has "T18 con el merge de GitHub, la entrada es la del pedido" "${T}/t18b.out" "\"blob\":\"${DEL_PEDIDO}\""
# approve se niega, antes de escribir, con entradas que no son las de la punta
BASE_CONTROLS_STDIN_INTERACTIVE=1 bash "${SCRIPT}" approve --root "${R}" --entries "[{\"path\":\"scripts/ci/toy-rules.json\",\"blob\":\"${DE_MAIN}\"}]" < /dev/null > "${T}/t18c.out" 2>&1; RC=$?
[ "${RC}" -ne 0 ] && ok "T18 approve con entradas que no son las de la punta se niega" || no "T18 approve firmó entradas que no son las de la punta"
has "T18 …y dice por qué" "${T}/t18c.out" "no coinciden con la punta"
[ ! -e "${R}/.tycon/control-changes.jsonl" ] && ok "T18 …sin escribir la constancia" || no "T18 escribió la constancia con entradas de otra versión"
# main avanzó después de que GitHub armó su merge: el primer padre es una versión anterior de la base, y el pedido sigue
# siendo el segundo padre
lab_git -C "${R}" checkout -q main; printf 'más\n' > "${R}/docs/mas.txt"; commit "${R}" "main avanza otra vez"; lab_git -C "${R}" checkout -q pedido
bash "${SCRIPT}" pending --root "${R}" --base main --range "main...${GH}" > "${T}/t18d.out" 2>&1
has "T18 con main adelantado respecto del merge de GitHub, la entrada sigue siendo la del pedido" "${T}/t18d.out" "\"blob\":\"${DEL_PEDIDO}\""
# un --root que no es un repo: «no pude», nunca «no coinciden»
mkdir -p "${T}/t18-vacio"
BASE_CONTROLS_STDIN_INTERACTIVE=1 bash "${SCRIPT}" approve --root "${T}/t18-vacio" --entries '[{"path":"x","blob":"y"}]' < /dev/null > "${T}/t18e.out" 2>&1; RC=$?
is "T18 approve sobre algo que no es un repo: no pude (exit 2)" "2" "${RC}"
has "T18 …y lo dice" "${T}/t18e.out" "no pude leer la punta"
# --file con --rev fuera de HEAD firma esa versión: el chequeo de la punta no aplica (llega a pedir la firma)
bash "${SCRIPT}" approve --root "${R}" --file scripts/ci/toy-rules.json --rev main --terminal < /dev/null > "${T}/t18f.out" 2>&1
lacks "T18 approve --file --rev no choca con el chequeo de la punta" "${T}/t18f.out" "no coinciden con la punta"
has "T18 …y pide la terminal como siempre" "${T}/t18f.out" "pide una terminal"

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# T19-T24 · una firma por archivo: dos pedidos firmados no chocan en el registro
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# carpeta_base <carpeta>: el juguete con la carpeta de constancias primero y el jsonl viejo después; el pedido afloja la
# lista y deja en ENTRIES lo que hay que firmar
CARPETA='.tycon/control-changes/'
carpeta_base() {
  local r="$1"; make_base "${r}"; inv "${r}" "j.approvals=[\"${CARPETA}\",\".tycon/control-changes.jsonl\"]"; commit "${r}" "carpeta de constancias"; pr "${r}"
  printf '%s\n' '{ "mode": "block", "allow": ["docs/permitido.txt", "docs/malo.txt"] }' > "${r}/scripts/ci/toy-rules.json"
  printf 'PROHIBIDO\n' > "${r}/docs/malo.txt"; commit "${r}"
  bash "${SCRIPT}" pending --root "${r}" --base main --range main...pedido > "${r}.pending" 2>&1
  ENTRIES="$(sed -n "s/^.* --entries '\(.*\)'\$/\1/p" "${r}.pending" | head -n 1)"
}
# T19 · la firma en su propio archivo vale, y el comando de la firma apunta a la carpeta
R="${T}/t19"; carpeta_base "${R}"
has "T19 pending apunta la firma a la carpeta" "${R}.pending" "--out '${CARPETA}'"
H="$(hash_de "${ENTRIES}")"; mkdir -p "${R}/${CARPETA}"; firma "${ENTRIES}" > "${R}/${CARPETA}${H}.json"; commit "${R}" "constancia en su archivo"
run "${R}" "${T}/t19.out"
is "T19 con la firma en su archivo: verde" "0" "${RC}"
has "T19 …y lo dice nombrando la regla" "${T}/t19.out" "cambio de control aprobado: scripts/ci/toy-rules.json"
# T20 · la firma en el jsonl viejo sigue valiendo con la carpeta en el inventario
R="${T}/t20"; carpeta_base "${R}"
mkdir -p "${R}/.tycon"; firma "${ENTRIES}" > "${R}/.tycon/control-changes.jsonl"
commit "${R}" "constancia en el jsonl"
run "${R}" "${T}/t20.out"
is "T20 la firma del jsonl viejo vale igual" "0" "${RC}"
# T21 · lo que no se sostiene no firma nada: un caso por rama, sin otra firma
R="${T}/t21"; carpeta_base "${R}"; H="$(hash_de "${ENTRIES}")"
OTRAS='[{"path":"scripts/ci/toy-rules.json","blob":"0000000000000000000000000000000000000000"}]'; HO="$(hash_de "${OTRAS}")"
t21() { # t21 <nombre> <qué espera ver en el aviso, o «-»>; el contenido ya está escrito en el árbol
  local name="$1" want="$2"
  commit "${R}" "${name}"; bash "${SCRIPT}" run --root "${R}" --base main --range "main...t21-${name}" > "${T}/t21-${name}.out" 2>&1; RC=$?
  is "T21 ${name}: no firma nada (rojo)" "1" "${RC}"
  [ "${want}" = "-" ] || has "T21 ${name}: el aviso nombra el archivo" "${T}/t21-${name}.out" "${want}"
}
caso() { lab_git -C "${R}" checkout -q pedido; lab_git -C "${R}" checkout -q -b "t21-$1"; mkdir -p "${R}/${CARPETA}"; }
caso no-json; printf 'esto no es JSON\n' > "${R}/${CARPETA}${H}.json"; t21 no-json "${CARPETA}${H}.json"
caso nombre; firma "${ENTRIES}" > "${R}/${CARPETA}otro-nombre.json"; t21 nombre "${CARPETA}otro-nombre.json"
caso reglas; node -e 'const l=JSON.parse(process.argv[1]);l.rules[0].blob="1".repeat(40);console.log(JSON.stringify(l))' "$(firma "${ENTRIES}")" > "${R}/${CARPETA}${H}.json"; t21 reglas "${CARPETA}${H}.json"
caso subcarpeta; mkdir -p "${R}/${CARPETA}sub"; firma "${ENTRIES}" > "${R}/${CARPETA}sub/${H}.json"; t21 subcarpeta "${CARPETA}sub"
caso otro-cambio; firma "${OTRAS}" > "${R}/${CARPETA}${HO}.json"; t21 otro-cambio "-"
lacks "T21 otro-cambio: una firma sana de otro cambio no avisa" "${T}/t21-otro-cambio.out" "no firma nada"
caso enlace; firma "${ENTRIES}" > "${R}/docs/firma-aparte.json"; ln -s ../../docs/firma-aparte.json "${R}/${CARPETA}${H}.json"; t21 enlace "${CARPETA}${H}.json"
# un nombre con salto de línea no firma y no arma una línea propia en el registro de la CI (la revisión de un pedido
# con un nombre así puede salir «no pude correr»: también es rojo)
caso salto; firma "${ENTRIES}" > "${R}/${CARPETA}x
::error::inventado.json"; commit "${R}" salto
bash "${SCRIPT}" run --root "${R}" --base main --range main...t21-salto > "${T}/t21-salto.out" 2>&1; RC=$?
[ "${RC}" -ne 0 ] && ok "T21 salto: no firma nada (rojo, rc ${RC})" || no "T21 salto: salió verde"
if grep -q '^::error::' "${T}/t21-salto.out"; then no "T21 salto: el nombre del archivo armó una línea propia en el registro"; else ok "T21 salto: el nombre sale escapado, sin línea propia"; fi
# un submódulo con el nombre de la firma (un gitlink, modo 160000) no firma nada
caso submodulo; lab_git -C "${R}" update-index --add --cacheinfo "160000,$(lab_git -C "${R}" rev-parse HEAD),${CARPETA}${H}.json"
lab_git -C "${R}" commit -qm submodulo > /dev/null 2>&1
bash "${SCRIPT}" run --root "${R}" --base main --range main...t21-submodulo > "${T}/t21-submodulo.out" 2>&1; RC=$?
is "T21 submodulo: no firma nada (rojo)" "1" "${RC}"
has "T21 submodulo: el aviso nombra el archivo" "${T}/t21-submodulo.out" "${CARPETA}${H}.json"
# una firma sana con modo 100755 vale (el AC acepta los dos modos de archivo común)
lab_git -C "${R}" checkout -q pedido; lab_git -C "${R}" checkout -q -b t21-ejecutable; mkdir -p "${R}/${CARPETA}"
firma "${ENTRIES}" > "${R}/${CARPETA}${H}.json"; chmod +x "${R}/${CARPETA}${H}.json"; commit "${R}" "firma ejecutable"
bash "${SCRIPT}" run --root "${R}" --base main --range main...t21-ejecutable > "${T}/t21-ejecutable.out" 2>&1; RC=$?
is "T21 una firma sana con modo 100755 vale" "0" "${RC}"
caso jsonl; node -e 'const l=JSON.parse(process.argv[1]);l.rules[0].blob="1".repeat(40);console.log(JSON.stringify(l))' "$(firma "${ENTRIES}")" > "${R}/.tycon/control-changes.jsonl"; t21 jsonl ".tycon/control-changes.jsonl"
# T22 · approve escribe un archivo por firma, una sola vez; la terminal es de mentira (script), la frase la da la prueba
R="${T}/t22"; carpeta_base "${R}"; H="$(hash_de "${ENTRIES}")"
# aprobar <destino>: corre approve bajo una terminal de mentira contestando «apruebo»; deja el exit en RC y la salida en OUT
aprobar() { # aprobar <destino> [más argumentos de approve]
  local destino="$1"; shift
  printf '#!/usr/bin/env bash\nbash %q approve --root %q --entries %q --out %q' "${SCRIPT}" "${R}" "${ENTRIES}" "${destino}" > "${T}/t22.sh"
  [ "$#" -gt 0 ] && printf ' %q' "$@" >> "${T}/t22.sh"
  printf '; echo $? > %q\n' "${T}/t22.rc" >> "${T}/t22.sh"
  rm -f "${T}/t22.rc"
  # la entrada queda abierta hasta que approve termina: si se cierra antes, script le manda un fin de archivo a la
  # terminal y la lectura de la frase da vacío
  respuesta() { sleep 1; printf 'apruebo\n'; local i=0; while [ ! -f "${T}/t22.rc" ] && [ "${i}" -lt 75 ]; do sleep 0.2; i=$((i + 1)); done; }
  if [ "$(uname)" = Darwin ]; then respuesta | script -q /dev/null bash "${T}/t22.sh" > "${T}/t22.out" 2>&1
  else respuesta | script -qec "bash ${T}/t22.sh" /dev/null > "${T}/t22.out" 2>&1; fi
  RC="$(cat "${T}/t22.rc" 2>/dev/null || echo sin-exit)"; OUT="$(cat "${T}/t22.out")"
}
if command -v script > /dev/null 2>&1 && [ "$(uname -s | cut -c1-5)" != MINGW ] && [ "$(uname -s | cut -c1-5)" != MSYS_ ]; then
  aprobar "${CARPETA}"
  is "T22 approve a la carpeta firma (exit 0)" "0" "${RC}"
  if [ -f "${R}/${CARPETA}${H}.json" ] && [ "$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).hash)' "${R}/${CARPETA}${H}.json")" = "${H}" ]; then ok "T22 …en <hash>.json, con ese hash"; else no "T22 no escribió ${CARPETA}${H}.json: ${OUT}"; fi
  cp "${R}/${CARPETA}${H}.json" "${T}/t22-antes.json"
  # la huella de lo que escribió queda en el registro de la máquina (fila 64): el freno de la consola la pide al commitear
  SD="$(node -e 'process.stdout.write(require(process.argv[1]).stateDir(process.argv[2]))' "${ROOT}/scripts/setup/harness/tycon-home.js" "${HOME}")"
  grep -q "\"name\":\"control-change-written\".*\"file\":\"${CARPETA}${H}.json\"" "${SD}/gates.log" 2>/dev/null && ok "T22 …y anota su huella en esta máquina" || no "T22 approve no anotó la huella de ${CARPETA}${H}.json"
  # firmada en otra máquina (sin su huella acá): la misma firma de nuevo anota la huella sin tocar el archivo
  grep -v '"name":"control-change-written"' "${SD}/gates.log" > "${T}/t22-gates" 2>/dev/null; cp "${T}/t22-gates" "${SD}/gates.log"
  aprobar "${CARPETA}"
  is "T22 la misma firma otra vez: exit 0" "0" "${RC}"
  case "${OUT}" in *"ya estaba firmado"*) ok "T22 …dice que ya estaba firmado";; *) no "T22 la segunda firma no dijo «ya estaba firmado»: ${OUT}";; esac
  cmp -s "${T}/t22-antes.json" "${R}/${CARPETA}${H}.json" && ok "T22 …y no tocó el archivo" || no "T22 la segunda firma reescribió el archivo"
  grep -q "\"name\":\"control-change-written\".*\"file\":\"${CARPETA}${H}.json\"" "${SD}/gates.log" 2>/dev/null && ok "T22 …y anotó la huella que faltaba" || no "T22 la segunda firma no anotó la huella"
  printf '{"otra":"cosa"}\n' > "${R}/${CARPETA}${H}.json"; cp "${R}/${CARPETA}${H}.json" "${T}/t22-otro.json"
  aprobar "${CARPETA}"
  is "T22 el archivo ya está con otra cosa: exit 1" "1" "${RC}"
  cmp -s "${T}/t22-otro.json" "${R}/${CARPETA}${H}.json" && ok "T22 …y no lo pisa" || no "T22 pisó un archivo que tenía otra cosa"
  printf 'soy un archivo\n' > "${R}/.tycon/no-carpeta"
  aprobar ".tycon/no-carpeta/"
  is "T22 el destino es un archivo, no una carpeta: exit 1" "1" "${RC}"
  aprobar ".tycon/viejo.jsonl"
  is "T22 a un .jsonl: exit 0" "0" "${RC}"
  [ "$(grep -c "\"hash\":\"${H}\"" "${R}/.tycon/viejo.jsonl" 2>/dev/null)" = 1 ] && ok "T22 …suma la línea, como antes" || no "T22 el .jsonl no tiene la línea: ${OUT}"
  # <hash>.json como enlace a una firma sana: el lector no lo cuenta, así que approve no puede decir «ya estaba firmado»
  rm -f "${R}/${CARPETA}${H}.json"; mkdir -p "${R}/otro"; firma "${ENTRIES}" > "${R}/otro/f.json"; ln -s ../../otro/f.json "${R}/${CARPETA}${H}.json"
  aprobar "${CARPETA}"
  is "T22 <hash>.json es un enlace: exit 1" "1" "${RC}"
  case "${OUT}" in *"ya estaba firmado"*) no "T22 con un enlace dijo «ya estaba firmado»";; *) ok "T22 …sin decir «ya estaba firmado»";; esac
  [ -L "${R}/${CARPETA}${H}.json" ] && ok "T22 …y el enlace queda como estaba" || no "T22 tocó el enlace"
  rm -f "${R}/${CARPETA}${H}.json"; mkdir -p "${R}/${CARPETA}${H}.json"
  aprobar "${CARPETA}"
  is "T22 <hash>.json es una carpeta: exit 1" "1" "${RC}"
  rmdir "${R}/${CARPETA}${H}.json"
  # el destino tiene que quedar dentro del repo, y la carpeta de destino no puede ser un enlace
  aprobar "../fuera-del-repo/"
  is "T22 un destino fuera del repo: exit 2" "2" "${RC}"
  [ ! -e "${T}/fuera-del-repo" ] && ok "T22 …sin escribir nada afuera" || no "T22 escribió fuera del repo"
  aprobar "/tmp/base-controls-fuera-$$/"
  is "T22 un destino absoluto: exit 2" "2" "${RC}"
  [ ! -e "/tmp/base-controls-fuera-$$" ] && ok "T22 …sin escribir nada en el destino absoluto" || { rm -rf "/tmp/base-controls-fuera-$$"; no "T22 escribió en el destino absoluto"; }
  # la carpeta de git no es parte del pedido: ni su configuración ni sus ganchos
  cp "${R}/.git/config" "${T}/t22-config"
  aprobar ".git/config"
  is "T22 un destino en la carpeta de git: exit 2" "2" "${RC}"
  cmp -s "${T}/t22-config" "${R}/.git/config" && ok "T22 …sin tocar la configuración de git" || no "T22 tocó .git/config"
  aprobar ".git/hooks/"
  is "T22 una carpeta de destino dentro de git: exit 2" "2" "${RC}"
  # la persona ve adónde va la firma antes de escribir «apruebo»
  aprobar "${CARPETA}"
  case "${OUT}" in *"La firma va a: ${CARPETA}${H}.json"*) ok "T22 el pedido de la frase dice adónde va la firma";; *) no "T22 no dice adónde va la firma: ${OUT}";; esac
  # una carpeta sin permiso de escritura: exit 1, sin firmar
  rm -f "${R}/${CARPETA}${H}.json"; chmod a-w "${R}/${CARPETA}"
  aprobar "${CARPETA}"
  chmod u+w "${R}/${CARPETA}"
  if [ "$(id -u)" = 0 ]; then echo "⚠️ T22 NO MEDIDO: como root el permiso no frena la escritura"; else is "T22 sin permiso de escritura: exit 1" "1" "${RC}"; fi
  mkdir -p "${T}/t22-otra"; ln -s "${T}/t22-otra" "${R}/.tycon/enlazada"
  aprobar ".tycon/enlazada/"
  is "T22 la carpeta de destino es un enlace: exit 2" "2" "${RC}"
  [ -z "$(ls -A "${T}/t22-otra")" ] && ok "T22 …sin escribir del otro lado del enlace" || no "T22 escribió del otro lado del enlace"
  # la firma por la terminal queda en el registro común de firmas, con la sesión que la pidió y la clave de su pedido
  # (la misma que anota el freno): así la lista del dueño cierra ese renglón y no los otros pedidos de la sesión
  LOGC="$(node -e 'process.stdout.write(require(process.argv[1]).logPath(process.argv[2]))' "${ROOT}/scripts/lib/signature-log.js" "${HOME}")"
  CLAVE="$(node -e 'const a=process.argv;process.stdout.write(require(a[1]).claveDe("control-change","ses-t22c",["run-base-controls.sh","approve","--root",a[2],"--entries",a[3],"--out",a[4]]))' "${ROOT}/scripts/lib/signature-list.js" "${R}" "${ENTRIES}" "${CARPETA}")"
  rm -f "${LOGC}" "${R}/${CARPETA}${H}.json"
  aprobar "${CARPETA}" --terminal --for-session ses-t22c
  is "T22c approve --terminal --for-session firma (exit 0)" "0" "${RC}"
  if grep -q "\"signature\":\"control-change\".*\"via\":\"terminal\".*\"target\":\"ses-t22c\".*\"key\":\"${CLAVE}\"" "${LOGC}" 2>/dev/null; then ok "T22c …y la firma queda en el registro común, para esa sesión y con la clave de su pedido"; else no "T22c la firma por la terminal no quedó en el registro común con la clave ${CLAVE}: ${OUT}"; fi
  # la clave es la del pedido firmado: otro pedido de la misma sesión (otra carpeta de destino) tiene otra
  OTRA="$(node -e 'const a=process.argv;process.stdout.write(require(a[1]).claveDe("control-change","ses-t22c",["run-base-controls.sh","approve","--root",a[2],"--entries",a[3],"--out",".tycon/otra/"]))' "${ROOT}/scripts/lib/signature-list.js" "${R}" "${ENTRIES}")"
  [ -n "${OTRA}" ] && [ "${OTRA}" != "${CLAVE}" ] && ok "T22c …y otro pedido de la sesión tiene otra clave (no lo cierra)" || no "T22c la clave no distingue otro pedido de la sesión"
  rm -f "${LOGC}" "${R}/${CARPETA}${H}.json"
  aprobar "${CARPETA}" --terminal
  is "T22c sin --for-session también firma (exit 0)" "0" "${RC}"
  [ ! -s "${LOGC}" ] && ok "T22c …sin anotar en el registro común (no sabe qué pedido cierra)" || no "T22c sin --for-session anotó en el registro común"
  case "${OUT}" in *"sin --for-session la firma no nombra la sesión"*) ok "T22c …y dice que el pedido sigue en la lista";; *) no "T22c sin --for-session no lo dijo: ${OUT}";; esac
  rm -f "${LOGC}" "${R}/${CARPETA}${H}.json"
  aprobar "${CARPETA}" --terminal --for-session
  is "T22c --for-session sin sesión: firma igual (exit 0), la constancia ya está escrita" "0" "${RC}"
  [ ! -s "${LOGC}" ] && ok "T22c …sin anotar en el registro común" || no "T22c con --for-session vacío anotó en el registro común"
else
  echo "⚠️ T22 NO MEDIDO: este sistema no tiene \`script\` (la terminal de mentira); la escritura de approve no se midió acá"
fi
# T23 · dos pedidos firmados, cada uno en su archivo, entran uno detrás del otro sin conflicto
R="${T}/t23"; make_base "${R}"; inv "${R}" "j.approvals=[\"${CARPETA}\",\".tycon/control-changes.jsonl\"]"; commit "${R}" "carpeta de constancias"
pedido_firmado() { # pedido_firmado <rama>: deja la rama con su aflojamiento y su firma; el hash en HASH
  bash "${SCRIPT}" pending --root "${R}" --base main --range "main...$1" > "${T}/t23-$1.pending" 2>&1
  local e; e="$(sed -n "s/^.* --entries '\(.*\)'\$/\1/p" "${T}/t23-$1.pending" | head -n 1)"; HASH="$(hash_de "${e}")"
  mkdir -p "${R}/${CARPETA}"; firma "${e}" > "${R}/${CARPETA}${HASH}.json"; commit "${R}" "firma de $1"
}
lab_git -C "${R}" checkout -q -b uno main
printf '%s\n' '{ "mode": "block", "allow": ["docs/permitido.txt", "docs/malo.txt"] }' > "${R}/scripts/ci/toy-rules.json"; printf 'PROHIBIDO\n' > "${R}/docs/malo.txt"; commit "${R}"
pedido_firmado uno; H1="${HASH}"
lab_git -C "${R}" checkout -q -b dos main
sed -i.bak 's/^WORD="PROHIBIDO"$/WORD="VEDADO"/' "${R}/scripts/ci/toy-check.sh"; rm -f "${R}/scripts/ci/toy-check.sh.bak"; printf 'PROHIBIDO\n' > "${R}/docs/otro-malo.txt"; commit "${R}"
pedido_firmado dos; H2="${HASH}"
[ -n "${H1}" ] && [ "${H1}" != "${H2}" ] && ok "T23 los dos pedidos tienen hashes distintos" || no "T23 los hashes no difieren: ${H1} ${H2}"
lab_git -C "${R}" checkout -q main
lab_git -C "${R}" merge -q --no-ff --no-edit uno > /dev/null 2>&1; is "T23 entra el primero" "0" "$?"
bash "${SCRIPT}" run --root "${R}" --base main --range main...dos > "${T}/t23.out" 2>&1; RC=$?
is "T23 la revisión del segundo sobre la base nueva: verde con su firma" "0" "${RC}"
lab_git -C "${R}" merge -q --no-ff --no-edit dos > "${T}/t23-merge.out" 2>&1; is "T23 entra el segundo sin conflicto" "0" "$?"
[ -f "${R}/${CARPETA}${H1}.json" ] && [ -f "${R}/${CARPETA}${H2}.json" ] && ok "T23 …y main queda con las dos firmas" || no "T23 main no tiene las dos firmas"
# T24 · la carpeta de constancias queda clasificada en el inventario
R="${T}/t24"; make_base "${R}"; inv "${R}" "j.approvals=[\"${CARPETA}\",\".tycon/control-changes.jsonl\"]"
mkdir -p "${R}/${CARPETA}"; printf '{}\n' > "${R}/${CARPETA}algo.json"
printf '%s\n' "# las constancias: \"${CARPETA}algo.json\"" >> "${R}/scripts/ci/toy-check.sh"; commit "${R}" "carpeta clasificada"
bash "${SCRIPT}" check-inventory --root "${R}" > "${T}/t24.out" 2>&1; RC=$?
is "T24 check-inventory con la carpeta de constancias: verde" "0" "${RC}"
lacks "T24 …sin «sin clasificar»" "${T}/t24.out" "sin clasificar"
# el inventario real pone las carpetas primero, y la carpeta del público se publica
is "T24 el inventario real: las carpetas primero, los jsonl viejos después" '[".github/control-changes/",".tycon/control-changes/",".github/control-changes.jsonl",".tycon/control-changes.jsonl"]' \
  "$(node -e 'console.log(JSON.stringify(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).approvals))' "${ROOT}/scripts/ci/controls-from-base.json")"
grep -qF '".github/control-changes/**"' "${ROOT}/scripts/publishing/allowlist.json" && ok "T24 la carpeta de firmas del público se publica" || no "T24 allowlist.json no publica .github/control-changes/**"

# A429 BaseControls_CopiaAjena_LaConstanciaDelPedidoNoCuenta: en un pedido que viene de una copia ajena del repo (un fork),
# la constancia que trae el propio pedido se escribió en la máquina de otra persona, con su freno o sin ninguno: no firma
# nada, aunque su hash y sus blobs cuadren. La firma del dueño va por una rama del repo. Lo que ya estaba en la base sí vale.
# 🔴 Falla con: una revisión que acepta la constancia que trae un pedido de una copia ajena, que no lo dice, o que pone rojo
#    un pedido de una copia ajena que no trae constancias ni afloja nada.
AJENA='el pedido viene de una copia ajena del repo y trae constancias nuevas'
R="${T}/ta429"; carpeta_base "${R}"; H="$(hash_de "${ENTRIES}")"
mkdir -p "${R}/${CARPETA}"; firma "${ENTRIES}" > "${R}/${CARPETA}${H}.json"; commit "${R}" "constancia escrita en otra máquina"
TYCON_FROM_FORK=true run "${R}" "${T}/ta429-ajena.out"
is "A429 una copia ajena con su propia constancia: rojo" "1" "${RC}"
has "A429 …y dice por qué no cuenta" "${T}/ta429-ajena.out" "${AJENA}"
lacks "A429 …sin darla por aprobada" "${T}/ta429-ajena.out" "cambio de control aprobado"
run "${R}" "${T}/ta429-propia.out"
is "A429 la misma constancia en una rama del repo: verde (como siempre)" "0" "${RC}"
TYCON_FROM_FORK=false run "${R}" "${T}/ta429-false.out"
is "A429 con la marca en false, como una rama del repo" "0" "${RC}"
# una copia ajena sin constancias y sin aflojar nada pasa como cualquiera
R="${T}/ta429b"; make_base "${R}"; pr "${R}"; printf 'nada\n' > "${R}/docs/permitido.txt"; commit "${R}" "un cambio que no toca controles"
TYCON_FROM_FORK=true run "${R}" "${T}/ta429-limpio.out"
is "A429 una copia ajena sin constancias ni controles: verde" "0" "${RC}"
lacks "A429 …sin el motivo de la copia ajena" "${T}/ta429-limpio.out" "${AJENA}"
# una copia ajena que afloja un control ya firmado en la base (devolverlo a un contenido que el dueño firmó una vez) tampoco
# entra: en un pedido así ninguna constancia lo cubre. Desde una rama del repo, la de la base sigue valiendo
R="${T}/ta429c"; carpeta_base "${R}"; H="$(hash_de "${ENTRIES}")"
lab_git -C "${R}" checkout -q main; mkdir -p "${R}/${CARPETA}"; firma "${ENTRIES}" > "${R}/${CARPETA}${H}.json"; commit "${R}" "la firma ya está en main"
lab_git -C "${R}" checkout -q pedido; lab_git -C "${R}" merge -q --no-edit main > /dev/null 2>&1
TYCON_FROM_FORK=true run "${R}" "${T}/ta429-yafirmada.out"
is "A429 una copia ajena que afloja un control ya firmado en la base: rojo" "1" "${RC}"
has "A429 …y dice que va por una rama del repo" "${T}/ta429-yafirmada.out" "viene de una copia ajena del repo y afloja un control"
lacks "A429 …sin el motivo de la delegación" "${T}/ta429-yafirmada.out" "por delegación nueva"
run "${R}" "${T}/ta429-yafirmada-propia.out"
is "A429 lo mismo desde una rama del repo: verde con la firma de la base" "0" "${RC}"

# T53 BaseControls_Run_AceptaLaLineaDelegada @story-8.116 @ac-55 · T36 (8.139): la línea delegada vale sólo si ya está en
# la base; una nueva es rojo, salvo la refirma que el clasificador de la base comprueba
# 🔴 Falla con: una revisión que acepta una línea delegada nueva, o que no acepta la que ya estaba en la base.
# firma_delegada '<entradas json>' '<campos que se sacan, separados por coma>'
firma_delegada() { node -e 'const l=JSON.parse(process.argv[1]);Object.assign(l,{via:"delegacion",delegated_by:"dueño",signed_by_session:"sesion-designada",quote:"Firmá el cambio, lo leí",quote_at:"2026-10-25T12:00:10.000Z",maquina:"a1b2c3d4e5f60718"});for(const k of process.argv[2].split(",").filter(Boolean))delete l[k];console.log(JSON.stringify(l))' "$(firma "$1")" "$2"; }
# una constancia por delegación nueva en una copia ajena que no afloja nada: rojo igual (si no, entraría a main y pasaría a
# valer como «de la base»)
R="${T}/ta429d"; make_base "${R}"; pr "${R}"; printf 'nada\n' > "${R}/docs/permitido.txt"; mkdir -p "${R}/.tycon"
firma_delegada '[{"path":"scripts/ci/toy-rules.json","blob":"0000000000000000000000000000000000000000"}]' "" > "${R}/.tycon/control-changes.jsonl"; commit "${R}" "una delegada colada"
TYCON_FROM_FORK=true run "${R}" "${T}/ta429-delegada.out"
is "A429 una delegada nueva en una copia ajena que no afloja nada: rojo" "1" "${RC}"
has "A429 …con el motivo de la copia ajena" "${T}/ta429-delegada.out" "${AJENA}"
NUEVA='una aprobación por delegación nueva ya no vale: el dueño la firma con su click en la ventana o en el cuadro'
# T36 BaseControls_DelegacionNueva_Rojo @story-8.139 @ac-36
R="${T}/t53"; carpeta_base "${R}"; H="$(hash_de "${ENTRIES}")"
lab_git -C "${R}" checkout -q -b t53-completa; mkdir -p "${R}/${CARPETA}"; firma_delegada "${ENTRIES}" "" > "${R}/${CARPETA}${H}.json"; commit "${R}" "firma delegada"
bash "${SCRIPT}" run --root "${R}" --base main --range main...t53-completa > "${T}/t53-completa.out" 2>&1; RC=$?
is "T36 la línea delegada nueva, aun completa, no vale (rojo)" "1" "${RC}"
has "T36 …y dice por qué" "${T}/t53-completa.out" "${NUEVA}"
# una línea delegada nueva de otro cambio también es rojo, aunque el pedido no afloje nada
lab_git -C "${R}" checkout -q -b t53-otra main; mkdir -p "${R}/${CARPETA}"
OTRAS='[{"path":"scripts/ci/toy-rules.json","blob":"0000000000000000000000000000000000000000"}]'
firma_delegada "${OTRAS}" "" > "${R}/${CARPETA}$(hash_de "${OTRAS}").json"; commit "${R}" "otra delegada"
bash "${SCRIPT}" run --root "${R}" --base main --range main...t53-otra > "${T}/t53-otra.out" 2>&1; RC=$?
is "T36 una línea delegada nueva de otro cambio: rojo" "1" "${RC}"
has "T36 …con el mismo motivo" "${T}/t53-otra.out" "${NUEVA}"
# T36 BaseControls_DelegacionDeLaBase_Pasa @story-8.139 @ac-36: la misma línea ya en main (en otra ruta) vale
lab_git -C "${R}" checkout -q main; mkdir -p "${R}/.tycon"; firma_delegada "${ENTRIES}" "" > "${R}/.tycon/control-changes.jsonl"; commit "${R}" "la delegada ya entró"
lab_git -C "${R}" checkout -q -b t53-base pedido; lab_git -C "${R}" merge -q --no-edit main > /dev/null 2>&1
mkdir -p "${R}/${CARPETA}"; firma_delegada "${ENTRIES}" "" > "${R}/${CARPETA}${H}.json"; commit "${R}" "la delegada en la carpeta"
bash "${SCRIPT}" run --root "${R}" --base main --range main...t53-base > "${T}/t53-base.out" 2>&1; RC=$?
is "T36 la línea delegada que ya está en la base vale" "0" "${RC}"
has "T36 …y lo dice nombrando la regla" "${T}/t53-base.out" "cambio de control aprobado: scripts/ci/toy-rules.json"
lacks "T36 …sin el motivo de la nueva" "${T}/t53-base.out" "${NUEVA}"
# la que ya está en la base conserva el chequeo de forma de la 8.116. El pedido se mide mezclado con su base: si la base
# trajera la línea completa, ésa firmaría (como en la cola); por eso cada caso tiene su base, con la línea incompleta
for falta in quote maquina signed_by_session; do
  lab_git -C "${R}" checkout -q -b "t53-main-sin-${falta}" main~1; mkdir -p "${R}/.tycon"
  firma_delegada "${ENTRIES}" "${falta}" > "${R}/.tycon/control-changes.jsonl"; commit "${R}" "la base con la delegada sin ${falta}"
  lab_git -C "${R}" checkout -q pedido; lab_git -C "${R}" checkout -q -b "t53-sin-${falta}"; mkdir -p "${R}/${CARPETA}"
  firma_delegada "${ENTRIES}" "${falta}" > "${R}/${CARPETA}${H}.json"; commit "${R}" "sin ${falta}"
  bash "${SCRIPT}" run --root "${R}" --base "t53-main-sin-${falta}" --range "t53-main-sin-${falta}...t53-sin-${falta}" > "${T}/t53-${falta}.out" 2>&1; RC=$?
  is "T53 la línea delegada sin ${falta} no firma (rojo)" "1" "${RC}"
  has "T53 …y dice qué le falta" "${T}/t53-${falta}.out" "es una firma por delegación sin ${falta}"
done
lab_git -C "${R}" checkout -q pedido; lab_git -C "${R}" checkout -q -b t53-jsonl; mkdir -p "${R}/.tycon"
firma_delegada "${ENTRIES}" "quote" > "${R}/.tycon/control-changes.jsonl"; commit "${R}" "jsonl sin quote"
bash "${SCRIPT}" run --root "${R}" --base t53-main-sin-quote --range t53-main-sin-quote...t53-jsonl > "${T}/t53-jsonl.out" 2>&1; RC=$?
is "T53 en el jsonl, la línea delegada sin quote tampoco firma" "1" "${RC}"
has "T53 …y lo dice" "${T}/t53-jsonl.out" "es una firma por delegación sin quote"

# T36 BaseControls_RefirmaComprobada_Pasa + BaseControls_RefirmaQueNoCuadra_Rojo @story-8.139 @ac-36 @ac-40
# 🔴 Falla con: una refirma que pasa sin que el clasificador de la base la compruebe, o una real que sale roja.
# refirma_base <carpeta>: la regla en varias líneas (la fusión es por línea); el pedido la afloja y la firma el dueño;
# main cambia otra línea de la misma regla; el pedido trae main. Deja H1 (la del dueño) y ENTRIES (lo que pide firma ahora)
# regla <carpeta> <modo> <lista> <nota>: la regla del juguete en líneas, con dos líneas fijas entre la lista y la nota
# (git no fusiona dos cambios en líneas pegadas)
regla() { printf '%s\n' '{' "  \"allow\": [$3]," "  \"mode\": \"$2\"," '  "otro": 1,' "  \"nota\": \"$4\"" '}' > "$1/scripts/ci/toy-rules.json"; }
refirma_base() {
  local r="$1"; make_base "${r}"; inv "${r}" "j.approvals=[\"${CARPETA}\",\".tycon/control-changes.jsonl\"]"
  mkdir -p "${r}/scripts/lib"; cp "${ROOT}/scripts/lib/refresh-after-main.js" "${r}/scripts/lib/refresh-after-main.js"
  regla "${r}" block '"docs/permitido.txt"' uno; commit "${r}" "regla en líneas"
  pr "${r}"
  regla "${r}" block '"docs/permitido.txt", "docs/malo.txt"' uno
  printf 'PROHIBIDO\n' > "${r}/docs/malo.txt"; commit "${r}"
  bash "${SCRIPT}" pending --root "${r}" --base main --range main...pedido > "${r}.p1" 2>&1
  local e1; e1="$(sed -n "s/^.* --entries '\(.*\)'\$/\1/p" "${r}.p1" | head -n 1)"; H1="$(hash_de "${e1}")"
  mkdir -p "${r}/${CARPETA}"; firma "${e1}" > "${r}/${CARPETA}${H1}.json"; commit "${r}" "la firma del dueño"
  lab_git -C "${r}" checkout -q main
  regla "${r}" block '"docs/permitido.txt"' dos; commit "${r}" "main cambia la nota"
  lab_git -C "${r}" checkout -q pedido; lab_git -C "${r}" merge -q --no-edit main > /dev/null 2>&1
  # lo traído de main ya no da un comando de firma: las entradas salen del blob de la punta
  ENTRIES="[{\"path\":\"scripts/ci/toy-rules.json\",\"blob\":\"$(lab_git -C "${r}" rev-parse pedido:scripts/ci/toy-rules.json)\"}]"
}
# refirma '<entradas json>' <refirma_de> '<campos que se sacan>': la línea de la refirma, como la escribe approve
refirma() { node -e 'const l=JSON.parse(process.argv[1]);Object.assign(l,{by:"refirma",via:"delegacion",clase:"refresh-after-main",refirma_de:process.argv[2],maquina:"a1b2c3d4e5f60718",signed_by_session:"sesion-designada"});for(const k of process.argv[3].split(",").filter(Boolean))delete l[k];console.log(JSON.stringify(l))' "$(firma "$1")" "$2" "$3"; }
R="${T}/t36"; refirma_base "${R}"; H="$(hash_de "${ENTRIES}")"
[ -n "${ENTRIES}" ] && [ "${H}" != "${H1}" ] && ok "T36 traer main pide firmar otra vez" || no "T36 traer main no cambió lo que se firma: ${ENTRIES}"
# BaseControls_TraerMainSobreLoFirmado_SinFirmaNueva: lo firmado por el dueño más lo que trajo main con fusión limpia
# 🔴 Falla con: el dueño que tiene que volver a firmar sólo porque el pedido trajo main.
bash "${SCRIPT}" run --root "${R}" --base main --range main...pedido > "${T}/t36-sin.out" 2>&1; RC=$?
is "T36 sin la refirma, lo firmado más main: verde" "0" "${RC}"
has "T36 …y dice que no hizo falta firmar otra vez" "${T}/t36-sin.out" "más lo que trajo main: sin firma nueva"
has "T36 …nombrando la constancia del dueño" "${T}/t36-sin.out" "${H1:0:12}"
bash "${SCRIPT}" pending --root "${R}" --base main --range main...pedido > "${T}/t36-sin.p" 2>&1
has "T36 pending: no hace falta firmar" "${T}/t36-sin.p" "no hace falta firmar"
lacks "T36 pending: …y no da el comando" "${T}/t36-sin.p" "--entries"
# lo que el pedido cambia a mano después de traer main sí pide la firma del dueño
lab_git -C "${R}" checkout -q -b t36-mano pedido
regla "${R}" block '"docs/permitido.txt", "docs/malo.txt", "docs/otro.txt"' dos; commit "${R}" "afloja más, sin firma"
bash "${SCRIPT}" run --root "${R}" --base main --range main...t36-mano > "${T}/t36-mano.out" 2>&1; RC=$?
is "T36 lo cambiado a mano después de traer main: rojo" "1" "${RC}"
has "T36 …pide la constancia del dueño" "${T}/t36-mano.out" "sin la constancia del dueño"
bash "${SCRIPT}" pending --root "${R}" --base main --range main...t36-mano > "${T}/t36-mano.p" 2>&1
has "T36 pending: …y da el comando de la firma" "${T}/t36-mano.p" "--entries"
lab_git -C "${R}" checkout -q pedido
lab_git -C "${R}" checkout -q -b t36-ok pedido; refirma "${ENTRIES}" "${H1}" "" > "${R}/${CARPETA}${H}.json"; commit "${R}" "refirma"
bash "${SCRIPT}" run --root "${R}" --base main --range main...t36-ok > "${T}/t36-ok.out" 2>&1; RC=$?
is "T36 la refirma que el clasificador de la base comprueba: verde" "0" "${RC}"
has "T36 …y lo dice nombrando la regla" "${T}/t36-ok.out" "cambio de control aprobado: scripts/ci/toy-rules.json"
# que main avance después no cambia el resultado
lab_git -C "${R}" checkout -q main; printf 'otra cosa\n' > "${R}/docs/leeme.txt"; commit "${R}" "main avanza"
bash "${SCRIPT}" run --root "${R}" --base main --range main...t36-ok > "${T}/t36-avanza.out" 2>&1; RC=$?
is "T36 main avanza después de la refirma: sigue verde" "0" "${RC}"
lab_git -C "${R}" reset -q --hard HEAD~1
# refirma_de que no es la constancia del dueño
lab_git -C "${R}" checkout -q -b t36-de pedido; refirma "${ENTRIES}" "$(printf '0%.0s' $(seq 64))" "" > "${R}/${CARPETA}${H}.json"; commit "${R}" "refirma de otra"
bash "${SCRIPT}" run --root "${R}" --base main --range main...t36-de > "${T}/t36-de.out" 2>&1; RC=$?
is "T36 una refirma de una constancia que no es la del dueño: rojo" "1" "${RC}"
has "T36 …con el motivo de la nueva" "${T}/t36-de.out" "${NUEVA}"
# la refirma sin uno de sus campos, o con frase, no firma nada y se dice; lo aprueba la constancia del dueño, no ella
for falta in clase refirma_de maquina signed_by_session; do
  lab_git -C "${R}" checkout -q pedido; lab_git -C "${R}" checkout -q -b "t36-sin-${falta}"
  refirma "${ENTRIES}" "${H1}" "${falta}" > "${R}/${CARPETA}${H}.json"; commit "${R}" "refirma sin ${falta}"
  bash "${SCRIPT}" run --root "${R}" --base main --range "main...t36-sin-${falta}" > "${T}/t36-${falta}.out" 2>&1; RC=$?
  is "T36 la refirma sin ${falta}: verde por la constancia del dueño" "0" "${RC}"
  has "T36 la refirma sin ${falta}: no firma nada" "${T}/t36-${falta}.out" "no firma nada"
  has "T36 la refirma sin ${falta}: …y aprueba lo que trajo main" "${T}/t36-${falta}.out" "más lo que trajo main: sin firma nueva"
done
has "T36 sin maquina: dice qué le falta" "${T}/t36-maquina.out" "es una refirma sin maquina"
lab_git -C "${R}" checkout -q -b t36-quote pedido
node -e 'const l=JSON.parse(process.argv[1]);l.quote="Firmá el cambio, lo leí";console.log(JSON.stringify(l))' "$(refirma "${ENTRIES}" "${H1}" "")" > "${R}/${CARPETA}${H}.json"; commit "${R}" "refirma con frase"
bash "${SCRIPT}" run --root "${R}" --base main --range main...t36-quote > "${T}/t36-quote.out" 2>&1; RC=$?
is "T36 la refirma con frase: verde por la constancia del dueño" "0" "${RC}"
has "T36 …y dice que no firma" "${T}/t36-quote.out" "una refirma no lleva quote"
has "T36 …y aprueba lo que trajo main" "${T}/t36-quote.out" "más lo que trajo main: sin firma nueva"
# la refirma mal armada tampoco firma lo que el pedido aflojó a mano después de traer main
lab_git -C "${R}" checkout -q -b t36-mano-sin t36-mano
refirma "${ENTRIES}" "${H1}" "maquina" > "${R}/${CARPETA}${H}.json"; commit "${R}" "refirma sin maquina sobre lo aflojado"
bash "${SCRIPT}" run --root "${R}" --base main --range main...t36-mano-sin > "${T}/t36-mano-sin.out" 2>&1; RC=$?
is "T36 la refirma sin maquina sobre lo aflojado a mano: rojo" "1" "${RC}"
has "T36 …y pide la constancia del dueño" "${T}/t36-mano-sin.out" "sin la constancia del dueño"
# BaseControls_RefirmaQueNoCuadra_Rojo: el pedido cambia la regla después de traer main; la refirma la firma igual
lab_git -C "${R}" checkout -q -b t36-cambio pedido
regla "${R}" block '"docs/permitido.txt", "docs/malo.txt", "docs/otro.txt"' dos; commit "${R}" "afloja más"
bash "${SCRIPT}" pending --root "${R}" --base main --range main...t36-cambio > "${T}/t36-cambio.p" 2>&1
E3="$(sed -n "s/^.* --entries '\(.*\)'\$/\1/p" "${T}/t36-cambio.p" | head -n 1)"
refirma "${E3}" "${H1}" "" > "${R}/${CARPETA}$(hash_de "${E3}").json"; commit "${R}" "refirma de algo que no es traer main"
bash "${SCRIPT}" run --root "${R}" --base main --range main...t36-cambio > "${T}/t36-cambio.out" 2>&1; RC=$?
is "T36 una refirma cuyo blob no es el de traer main: rojo" "1" "${RC}"
has "T36 …con el motivo de la nueva" "${T}/t36-cambio.out" "${NUEVA}"
# la base sin el clasificador no comprueba nada: rojo
R="${T}/t36b"; refirma_base "${R}"; H="$(hash_de "${ENTRIES}")"
lab_git -C "${R}" checkout -q main; lab_git -C "${R}" rm -q scripts/lib/refresh-after-main.js; commit "${R}" "sin clasificador"
lab_git -C "${R}" checkout -q pedido; lab_git -C "${R}" merge -q --no-edit main > /dev/null 2>&1
bash "${SCRIPT}" pending --root "${R}" --base main --range main...pedido > "${T}/t36b.p" 2>&1
ENTRIES="$(sed -n "s/^.* --entries '\(.*\)'\$/\1/p" "${T}/t36b.p" | head -n 1)"; H="$(hash_de "${ENTRIES}")"
refirma "${ENTRIES}" "${H1}" "" > "${R}/${CARPETA}${H}.json"; commit "${R}" "refirma"
bash "${SCRIPT}" run --root "${R}" --base main --range main...pedido > "${T}/t36b.out" 2>&1; RC=$?
is "T36 la base no trae el clasificador: la refirma no se comprueba (rojo)" "1" "${RC}"
has "T36 …y lo dice" "${T}/t36b.out" "${NUEVA}"

# T26 BaseControls_ApproveConCita_YaNoVale (la parte de la clase) @story-8.139 @ac-26
# 🔴 Falla con: un approve --base que toma por refirma lo que no lo es, o que no ve la refirma real.
R="${T}/t26"; refirma_base "${R}"
clase() { bash "${SCRIPT}" classify --root "${R}" --entries "$1" "${@:2}" 2>&1 | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(JSON.parse(s).clase)}catch(_){console.log("no-json: "+s.trim())}})'; }
is "T26 approve --base, la refirma real: refresh-after-main" "refresh-after-main" "$(clase "${ENTRIES}" --base main)"
is "T26 approve sin --base: control-change" "control-change" "$(clase "${ENTRIES}")"
# con la cita, aunque sea la refirma real: sale 1 y no escribe nada
bash "${SCRIPT}" approve --root "${R}" --base main --out "${CARPETA}" --entries "${ENTRIES}" --relayed-by coordinadora --quote "dale" > "${T}/t26r.out" 2>&1; RC=$?
is "T26 approve --relayed-by --quote: sale 1" "1" "${RC}"
has "T26 …con el motivo" "${T}/t26r.out" "aprobar un control por delegación ya no vale: no se firmó nada"
# 🔴 Falla con (T-949): la refirma comprobada que pide firma o escribe una constancia; o un approve que no es la refirma
# (o sin el clasificador al lado) que pasa sin firma
ls "${R}/${CARPETA}" > "${T}/t26-antes.ls"
CLAUDE_CODE_SESSION_ID=t26 bash "${SCRIPT}" approve --root "${R}" --base main --out "${CARPETA}" --entries "${ENTRIES}" < /dev/null > "${T}/t26-sin.out" 2>&1; RC=$?
is "T26 approve --base de la refirma real: sale 0 sin firmar" "0" "${RC}"
has "T26 …y dice que no hace falta" "${T}/t26-sin.out" "no hace falta firmar"
ls "${R}/${CARPETA}" > "${T}/t26-despues.ls"
is "T26 …sin escribir ninguna constancia" "" "$(diff "${T}/t26-antes.ls" "${T}/t26-despues.ls")"
mkdir -p "${T}/t26-solo/ci"; cp "${SCRIPT}" "${T}/t26-solo/ci/run-base-controls.sh"
CLAUDE_CODE_SESSION_ID=t26 bash "${T}/t26-solo/ci/run-base-controls.sh" approve --root "${R}" --base main --out "${CARPETA}" --entries "${ENTRIES}" < /dev/null > "${T}/t26-solo.out" 2>&1; RC=$?
is "T26 approve sin el clasificador al lado: pide la firma (sale 1)" "1" "${RC}"
lacks "T26 …y no dice que no hace falta" "${T}/t26-solo.out" "no hace falta firmar"
lab_git -C "${R}" checkout -q -b t26-cambio pedido
regla "${R}" warn '"docs/permitido.txt", "docs/malo.txt"' dos; commit "${R}" "baja el modo"
bash "${SCRIPT}" pending --root "${R}" --base main --range main...t26-cambio > "${T}/t26.p" 2>&1
is "T26 approve --base de un cambio que no es traer main: control-change" "control-change" "$(clase "$(sed -n "s/^.* --entries '\(.*\)'\$/\1/p" "${T}/t26.p" | head -n 1)" --base main)"
has "T26 pending imprime la firma con --base" "${T}/t26.p" "--base 'main'"
CLAUDE_CODE_SESSION_ID=t26 bash "${SCRIPT}" approve --root "${R}" --base main --out "${CARPETA}" --entries "$(sed -n "s/^.* --entries '\(.*\)'\$/\1/p" "${T}/t26.p" | head -n 1)" < /dev/null > "${T}/t26-otro.out" 2>&1; RC=$?
is "T26 approve --base de un cambio que no es traer main: pide la firma (sale 1)" "1" "${RC}"
lacks "T26 …y no dice que no hace falta" "${T}/t26-otro.out" "no hace falta firmar"
ls "${R}/${CARPETA}" > "${T}/t26-despues2.ls"
is "T26 …sin escribir ninguna constancia" "" "$(diff "${T}/t26-antes.ls" "${T}/t26-despues2.ls")"
# una base sin inventario legible no se lee como «sin constancias»: control-change, y el motivo lo dice
lab_git -C "${R}" checkout -q -b t26-sin-inventario main; lab_git -C "${R}" rm -q scripts/ci/controls-from-base.json; commit "${R}" "sin inventario"
lab_git -C "${R}" checkout -q pedido
bash "${SCRIPT}" classify --root "${R}" --entries "${ENTRIES}" --base t26-sin-inventario > "${T}/t26-sin-inv.out" 2>&1
has "T26 la base sin inventario: control-change con su motivo" "${T}/t26-sin-inv.out" "no pude leer las constancias de la base"

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# T54 · el archivo nuevo que carga un control que se afloja entra en la firma; un control nuevo sigue sin trámite
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# 🔴 Falla con: la firma armada sólo con los archivos de regla de la base (el nuevo se cambia después y la firma vale igual)
R="${T}/t54"; make_base "${R}"; pr "${R}"
cat > "${R}/scripts/ci/toy-check.sh" <<'SH'
#!/usr/bin/env bash
REPO_ROOT="$(git rev-parse --show-toplevel)"
node "$REPO_ROOT/scripts/ci/toy-lib.js"
SH
printf '%s\n' 'process.exit(0);' > "${R}/scripts/ci/toy-lib.js"
printf 'PROHIBIDO\n' > "${R}/docs/malo.txt"; commit "${R}"
bash "${SCRIPT}" pending --root "${R}" --base main --range main...pedido > "${T}/t54-pending.out" 2>&1
has "T54 el archivo nuevo que carga el control aflojado queda listado" "${T}/t54-pending.out" "scripts/ci/toy-lib.js (código que corre un control): nuevo"
ENTRIES="$(sed -n "s/^.* --entries '\(.*\)'\$/\1/p" "${T}/t54-pending.out" | head -n 1)"
case "${ENTRIES}" in *'"scripts/ci/toy-lib.js"'*) ok "T54 …y entra en lo que se firma" ;; *) no "T54 el archivo nuevo no entra en lo que se firma: ${ENTRIES}" ;; esac
mkdir -p "${R}/.tycon"; firma "${ENTRIES}" > "${R}/.tycon/control-changes.jsonl"; commit "${R}" "constancia"
run "${R}" "${T}/t54a.out"
is "T54 con la constancia del dueño: verde" "0" "${RC}"
has "T54 lo dice" "${T}/t54a.out" "cambio de control aprobado"
# cambiar el archivo nuevo después de la firma la deja sin valer
printf '%s\n' '// otra versión' 'process.exit(0);' > "${R}/scripts/ci/toy-lib.js"; commit "${R}" "otra versión del nuevo"
run "${R}" "${T}/t54b.out"
is "T54 cambiar el archivo nuevo después de firmar: rojo" "1" "${RC}"
has "T54 …por la constancia" "${T}/t54b.out" "afloja un control sin la constancia del dueño"
# el gemelo: un control nuevo (un archivo nuevo que el control carga y que endurece) sigue entrando sin firma
R="${T}/t54c"; make_base "${R}"; pr "${R}"
printf '%s\n' 'node "$REPO_ROOT/scripts/ci/toy-extra.js" || exit 1' >> "${R}/scripts/ci/toy-check.sh"
printf '%s\n' 'process.exit(0);' > "${R}/scripts/ci/toy-extra.js"
printf 'limpio\n' > "${R}/docs/otro.txt"; commit "${R}"
run "${R}" "${T}/t54c.out"
is "T54 un control nuevo que endurece: verde" "0" "${RC}"
has "T54 …sin constancia" "${T}/t54c.out" "la base y el pedido pasan: entra sin constancia"

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# T55 · una regla que ninguna pasada lee, con «sign_on_change»: su cambio pide la constancia
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# 🔴 mutación: sin la marca, el pedido que acota el portón sale «entra sin constancia» (el gemelo de abajo lo muestra)
t55_base() {
  make_base "$1"
  printf 'scope: all\n' > "$1/docs/modo.yaml"
  node -e 'const f=process.argv[1];const j=JSON.parse(require("fs").readFileSync(f,"utf8"));const c=j.controls.find(x=>x.name==="base-controls");c.rules.push(Object.assign({path:"docs/modo.yaml",optional:true},process.argv[2]==="1"?{sign_on_change:true}:{}));require("fs").writeFileSync(f,JSON.stringify(j,null,2))' "$1/scripts/ci/controls-from-base.json" "$2"
  commit "$1" "regla sin pasada"
  pr "$1"; printf 'scope: touched\n' > "$1/docs/modo.yaml"; commit "$1"
}
R="${T}/t55"; t55_base "${R}" 1
run "${R}" "${T}/t55a.out"
is "T55 cambiar la regla con «sign_on_change» sin constancia: rojo" "1" "${RC}"
has "T55 …pide la firma del dueño" "${T}/t55a.out" "afloja un control sin la constancia del dueño: docs/modo.yaml"
bash "${SCRIPT}" pending --root "${R}" --base main --range main...pedido > "${T}/t55-pending.out" 2>&1
ENTRIES="$(sed -n "s/^.* --entries '\(.*\)'\$/\1/p" "${T}/t55-pending.out" | head -n 1)"
mkdir -p "${R}/.tycon"; firma "${ENTRIES}" > "${R}/.tycon/control-changes.jsonl"; commit "${R}" "constancia"
run "${R}" "${T}/t55b.out"
is "T55 con la constancia del dueño: verde" "0" "${RC}"
has "T55 …y lo dice" "${T}/t55b.out" "cambio de control aprobado: docs/modo.yaml"
R="${T}/t55c"; t55_base "${R}" 0
run "${R}" "${T}/t55c.out"
is "T55 sin la marca, el mismo cambio: verde" "0" "${RC}"
has "T55 …entra sin constancia" "${T}/t55c.out" "la base y el pedido pasan: entra sin constancia"

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# T127 (T-512) · un workflow con «sign_on_change»: su cambio pide la constancia aunque la base y el pedido pasen
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# El workflow corre del pedido: el que lo cambia puede sacar el control que lo frenaría, y sus marcas («must_contain»)
# no prueban lo que hace. 🔴 mutación: sin la marca, el pedido que cambia el workflow sale «entra sin constancia»
t127_base() {
  make_base "$1"
  [ "$2" = 1 ] && inv "$1" 'j.workflows.find(w=>w.path===".github/workflows/ci.yml").sign_on_change=true'
  commit "$1" "workflow marcado"
  pr "$1"; printf '%s\n' '# un paso más, con las marcas intactas' >> "$1/.github/workflows/ci.yml"; commit "$1"
}
R="${T}/t127"; t127_base "${R}" 1
run "${R}" "${T}/t127a.out"
is "T127 cambiar el workflow con «sign_on_change» sin constancia: rojo" "1" "${RC}"
has "T127 …pide la firma del dueño" "${T}/t127a.out" "afloja un control sin la constancia del dueño: .github/workflows/ci.yml"
bash "${SCRIPT}" pending --root "${R}" --base main --range main...pedido > "${T}/t127-pending.out" 2>&1
ENTRIES="$(sed -n "s/^.* --entries '\(.*\)'\$/\1/p" "${T}/t127-pending.out" | head -n 1)"
mkdir -p "${R}/.tycon"; firma "${ENTRIES}" > "${R}/.tycon/control-changes.jsonl"; commit "${R}" "constancia"
run "${R}" "${T}/t127b.out"
is "T127 con la constancia del dueño: verde" "0" "${RC}"
has "T127 …y lo dice" "${T}/t127b.out" "cambio de control aprobado: .github/workflows/ci.yml"
R="${T}/t127c"; t127_base "${R}" 0
run "${R}" "${T}/t127c.out"
is "T127 sin la marca, el mismo cambio: verde" "0" "${RC}"
has "T127 …entra sin constancia" "${T}/t127c.out" "la base y el pedido pasan: entra sin constancia"
MARKED="$(node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const w=(j.workflows||[]).find(x=>x.path===".github/workflows/ci.yml");const c=j.controls.find(x=>x.name==="workflow-shape");console.log(w&&w.sign_on_change===true&&(c.rules||[]).some(r=>r&&r.path==="scripts/ci/check-public-workflow.js"&&r.sign_on_change===true)?"si":"no")' "${ROOT}/scripts/ci/controls-from-base.json")"
is "T127 el inventario real marca el ci.yml del público y el guion de su control con «sign_on_change»" "si" "${MARKED}"

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# T56 · las pasadas corren en modo pedido: el pre-commit lo sabe por TYCON_CHECKS_ON_PR, y los controles frenan igual
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# Un control del pre-commit que lee el registro de la máquina que commiteó no lo tiene en el servidor: el modo pedido le
# dice que mire sólo lo que trae el commit. Sin el modo, ese control frenaría todo pedido.
R="${T}/t56"; make_base "${R}"
cat >> "${R}/.githooks/pre-commit-checks" <<'SH'
[ "${TYCON_CHECKS_ON_PR:-}" = 1 ] || { echo "toy: el pre-commit no corre en modo pedido"; exit 1; }
SH
commit "${R}" "base que mira el modo"; pr "${R}"
printf 'otra cosa\n' > "${R}/docs/bien.txt"; commit "${R}"
env -u TYCON_CHECKS_ON_PR bash "${SCRIPT}" run --root "${R}" --base main --range main...pedido > "${T}/t56.out" 2>&1; RC=$?
is "T56 el pre-commit de la pasada corre en modo pedido aunque el ambiente no lo traiga: verde" "0" "${RC}"
lacks "T56 …y no avisa que falta el modo" "${T}/t56.out" "no corre en modo pedido"
printf 'PROHIBIDO\n' > "${R}/docs/malo.txt"; commit "${R}"
env -u TYCON_CHECKS_ON_PR bash "${SCRIPT}" run --root "${R}" --base main --range main...pedido > "${T}/t56b.out" 2>&1; RC=$?
is "T56 en modo pedido el control frena igual: rojo" "1" "${RC}"
has "T56 …con el motivo del control" "${T}/t56b.out" "toy: PROHIBIDO en docs/malo.txt"

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# T57 · lo que decide la revisión (el juez, el inventario, el clasificador de la refirma, las bibliotecas de la firma y
#       su ventana en Windows) pide la constancia en cada cambio, aunque el pedido no ponga a prueba lo que afloja
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# 🔴 mutación: sin la marca en el inventario real, el pedido que cambia el juez sale «entra sin constancia»
JUDGE_FILES="scripts/ci/run-base-controls.sh scripts/ci/controls-from-base.json scripts/lib/refresh-after-main.js scripts/lib/owner-window.js scripts/lib/delegated-signing.js scripts/ci/run-base-controls-window.js"
for p in ${JUDGE_FILES}; do
  MARKED="$(node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const c=j.controls.find(x=>x.name==="base-controls");console.log((c.rules||[]).some(r=>r&&r.path===process.argv[2]&&r.sign_on_change===true)?"si":"no")' "${ROOT}/scripts/ci/controls-from-base.json" "${p}")"
  is "T57 el inventario real marca ${p} con «sign_on_change»" "si" "${MARKED}"
done
R="${T}/t57"; make_base "${R}"
mkdir -p "${R}/scripts/lib"
for p in refresh-after-main owner-window delegated-signing; do printf 'module.exports = {};\n' > "${R}/scripts/lib/${p}.js"; done
printf 'module.exports = {};\n' > "${R}/scripts/ci/run-base-controls-window.js"
printf 'module.exports = {};\n' > "${R}/scripts/ci/bench-against-base.js"
node -e 'const fs=require("fs");const real=JSON.parse(fs.readFileSync(process.argv[1],"utf8")).controls.find(x=>x.name==="base-controls");const f=process.argv[2];const j=JSON.parse(fs.readFileSync(f,"utf8"));j.controls.find(x=>x.name==="base-controls").rules=real.rules.filter(r=>typeof r==="object"&&r.path!==".test-gate.yaml");fs.writeFileSync(f,JSON.stringify(j,null,2))' "${ROOT}/scripts/ci/controls-from-base.json" "${R}/scripts/ci/controls-from-base.json"
commit "${R}" "el juez con las marcas del inventario real"
pr "${R}"; printf '\n// un cambio del juez que este pedido no pone a prueba\n' >> "${R}/scripts/ci/run-base-controls.sh"; commit "${R}"
run "${R}" "${T}/t57.out"
is "T57 cambiar el juez sin pendiente nuevo y sin constancia: rojo" "1" "${RC}"
has "T57 …pide la firma del dueño" "${T}/t57.out" "afloja un control sin la constancia del dueño: scripts/ci/run-base-controls.sh"
# la ventana de la firma en Windows, la pareja de owner-window.js: cambiarla sola también pide la constancia
lab_git -C "${R}" checkout -q -b ventana main
printf '\n// la ventana de la firma, cambiada sin ponerla a prueba\n' >> "${R}/scripts/ci/run-base-controls-window.js"; commit "${R}"
bash "${SCRIPT}" run --root "${R}" --base main --range main...ventana > "${T}/t57w.out" 2>&1; RC=$?
is "T57 cambiar la ventana de la firma sin constancia: rojo" "1" "${RC}"
has "T57 …pide la firma del dueño" "${T}/t57w.out" "afloja un control sin la constancia del dueño: scripts/ci/run-base-controls-window.js"

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# T9 (8.152) · el banco de la base es una regla del inventario: cambiar su guion pide la firma del dueño
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# 🔴 mutación: sin la marca, un pedido que vacía el guion del banco de la base entra sin constancia
MARKED="$(node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const c=j.controls.find(x=>x.name==="base-controls");console.log((c.rules||[]).some(r=>r&&r.path==="scripts/ci/bench-against-base.js"&&r.sign_on_change===true)?"si":"no")' "${ROOT}/scripts/ci/controls-from-base.json")"
is "T9 el inventario real tiene scripts/ci/bench-against-base.js como regla, con «sign_on_change»" "si" "${MARKED}"
lab_git -C "${R}" checkout -q -b banco main
printf '\n// el banco de la base, aflojado\n' >> "${R}/scripts/ci/bench-against-base.js"; commit "${R}"
bash "${SCRIPT}" run --root "${R}" --base main --range main...banco > "${T}/t9b.out" 2>&1; RC=$?
is "T9 cambiar el guion del banco de la base sin constancia: rojo" "1" "${RC}"
has "T9 …pide la firma del dueño" "${T}/t9b.out" "afloja un control sin la constancia del dueño: scripts/ci/bench-against-base.js"

# T58 · los resultados que guarda el examen nocturno están en la lista «content» del inventario real: el público no los
#       trae, y sin clasificar frena al repo que los lleva. Rojo: periodic-exam.js guarda uno que la lista no nombra.
R="${T}/t58"; make_base "${R}"
inv "${R}" "j.content=$(node -e 'console.log(JSON.stringify(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).content))' "${ROOT}/scripts/ci/controls-from-base.json")"
GUARDA="$(grep -oE 'scripts/controls-bench/ultimo-[a-z-]+\.json' "${ROOT}/scripts/controls-bench/periodic-exam.js" | sort -u)"
case "${GUARDA}" in *ultimo-guias.json*) ok "T58 el examen guarda el resultado de las guías" ;; *) no "T58 periodic-exam.js ya no nombra ultimo-guias.json" ;; esac
mkdir -p "${R}/scripts/controls-bench"
for F in ${GUARDA}; do
  printf '{}\n' > "${R}/${F}"
  printf '%s\n' "# lo guarda el examen: \"${F}\"" >> "${R}/scripts/ci/toy-check.sh"
done
commit "${R}" "lleva los resultados del examen"
bash "${SCRIPT}" check-inventory --root "${R}" > "${T}/t58.out" 2>&1; RC=$?
is "T58 un árbol con los resultados del examen: verde" "0" "${RC}"
lacks "T58 …sin «sin clasificar»" "${T}/t58.out" "sin clasificar"

# Lo ya firmado no se pide de nuevo. Rojo: `pending` imprime el comando de firma con la constancia del dueño de ese
# mismo hash en la rama (la sesión que lo lee vuelve a pedir la firma), o la da por firmada con una que la revisión no
# acepta. Las pruebas van por nombre: el archivo ya usa sus números para otras cosas.
# firmado_base <carpeta>: el pedido afloja la regla y trae la constancia del dueño de su hash; deja E1 y H1
firmado_base() {
  local r="$1"; make_base "${r}"; inv "${r}" "j.approvals=[\"${CARPETA}\",\".tycon/control-changes.jsonl\"]"
  mkdir -p "${r}/scripts/lib"; cp "${ROOT}/scripts/lib/refresh-after-main.js" "${r}/scripts/lib/refresh-after-main.js"
  regla "${r}" block '"docs/permitido.txt"' uno; commit "${r}" "regla en líneas"
  pr "${r}"
  regla "${r}" block '"docs/permitido.txt", "docs/malo.txt"' uno
  printf 'PROHIBIDO\n' > "${r}/docs/malo.txt"; commit "${r}"
  bash "${SCRIPT}" pending --root "${r}" --base main --range main...pedido > "${r}.p0" 2>&1
  E1="$(sed -n "s/^.* --entries '\(.*\)'\$/\1/p" "${r}.p0" | head -n 1)"; H1="$(hash_de "${E1}")"
}
pendiente() { bash "${SCRIPT}" pending --root "$1" --base main --range main...pedido > "$2" 2>&1; }
YA='no hace falta firmar: el dueño ya firmó este mismo cambio'

# BaseControls_PendingSaysAlreadySigned @story-8.226 @ac-13
R="${T}/ya-carpeta"; firmado_base "${R}"
mkdir -p "${R}/${CARPETA}"; firma "${E1}" > "${R}/${CARPETA}${H1}.json"; commit "${R}" "la firma del dueño"
pendiente "${R}" "${T}/ya-carpeta.out"; RC=$?
is "PendingSaysAlreadySigned: con la constancia en la carpeta sale 0" "0" "${RC}"
has "PendingSaysAlreadySigned: …dice que ya está firmado" "${T}/ya-carpeta.out" "${YA}"
has "PendingSaysAlreadySigned: …con la ruta de la constancia" "${T}/ya-carpeta.out" "${CARPETA}${H1}.json"
lacks "PendingSaysAlreadySigned: …sin el comando de firma" "${T}/ya-carpeta.out" "approve --root"
R="${T}/ya-jsonl"; firmado_base "${R}"
mkdir -p "${R}/.tycon"; firma "${E1}" > "${R}/.tycon/control-changes.jsonl"; commit "${R}" "la firma del dueño en el registro"
pendiente "${R}" "${T}/ya-jsonl.out"
has "PendingSaysAlreadySigned: en el .jsonl también vale" "${T}/ya-jsonl.out" "${YA} (.tycon/control-changes.jsonl)"
R="${T}/ya-delegada"; firmado_base "${R}"
mkdir -p "${R}/${CARPETA}"; firma_delegada "${E1}" "" >"${R}/${CARPETA}${H1}.json"; commit "${R}" "una firma por delegación"
pendiente "${R}" "${T}/ya-delegada.out"
lacks "PendingSaysAlreadySigned: una por delegación no cuenta" "${T}/ya-delegada.out" "${YA}"
has "PendingSaysAlreadySigned: …y pide la firma" "${T}/ya-delegada.out" "approve --root"
has "PendingSaysAlreadySigned: …y dice por qué no contó la que está" "${T}/ya-delegada.out" "es por delegación: no cuenta como la firma del dueño"
R="${T}/ya-otro"; firmado_base "${R}"
OTRO="$(node -e 'const e=JSON.parse(process.argv[1]);e[0].blob="0".repeat(40);console.log(JSON.stringify(e))' "${E1}")"
mkdir -p "${R}/${CARPETA}"; firma "${OTRO}" > "${R}/${CARPETA}$(hash_de "${OTRO}").json"; commit "${R}" "la firma de otro cambio"
pendiente "${R}" "${T}/ya-otro.out"
lacks "PendingSaysAlreadySigned: la de otro hash no cuenta" "${T}/ya-otro.out" "${YA}"
has "PendingSaysAlreadySigned: …y pide la firma" "${T}/ya-otro.out" "approve --root"
R="${T}/ya-reglas"; firmado_base "${R}"
mkdir -p "${R}/${CARPETA}"; node -e 'const l=JSON.parse(process.argv[1]);l.rules[0].blob="1".repeat(40);console.log(JSON.stringify(l))' "$(firma "${E1}")" > "${R}/${CARPETA}${H1}.json"; commit "${R}" "el hash de este cambio con otras reglas"
pendiente "${R}" "${T}/ya-reglas.out"
lacks "PendingSaysAlreadySigned: el hash correcto con otras reglas no cuenta" "${T}/ya-reglas.out" "${YA}"
has "PendingSaysAlreadySigned: …y pide la firma" "${T}/ya-reglas.out" "approve --root"
R="${T}/ya-rota"; firmado_base "${R}"
mkdir -p "${R}/${CARPETA}"; printf '{ no es json\n' > "${R}/${CARPETA}${H1}.json"; commit "${R}" "una constancia ilegible"
pendiente "${R}" "${T}/ya-rota.out"
lacks "PendingSaysAlreadySigned: la ilegible no cuenta" "${T}/ya-rota.out" "${YA}"
has "PendingSaysAlreadySigned: …y pide la firma" "${T}/ya-rota.out" "approve --root"
R="${T}/ya-disco"; firmado_base "${R}"
mkdir -p "${R}/${CARPETA}"; firma "${E1}" > "${R}/${CARPETA}${H1}.json"
pendiente "${R}" "${T}/ya-disco.out"
lacks "PendingSaysAlreadySigned: la del disco sin commitear no cuenta" "${T}/ya-disco.out" "${YA}"
has "PendingSaysAlreadySigned: …y pide la firma" "${T}/ya-disco.out" "approve --root"

# BaseControls_CatchingUpMainWithoutSignedChangeNeedsNoSignature @story-8.226 @ac-12
R="${T}/ya-main"; firmado_base "${R}"
mkdir -p "${R}/${CARPETA}"; firma "${E1}" > "${R}/${CARPETA}${H1}.json"; commit "${R}" "la firma del dueño"
lab_git -C "${R}" checkout -q main; printf 'otro\n' > "${R}/docs/otro.txt"; commit "${R}" "main cambia otro archivo"
lab_git -C "${R}" checkout -q pedido; lab_git -C "${R}" merge -q --no-edit main > /dev/null 2>&1
pendiente "${R}" "${T}/ya-main.out"
has "CatchingUpMainWithoutSignedChange: traer main no cambia el hash" "${T}/ya-main.out" "hash: ${H1}"
has "CatchingUpMainWithoutSignedChange: …y pending no pide firmar" "${T}/ya-main.out" "${YA}"
lacks "CatchingUpMainWithoutSignedChange: …ni imprime el comando" "${T}/ya-main.out" "approve --root"
bash "${SCRIPT}" run --root "${R}" --base main --range main...pedido > "${T}/ya-main.run" 2>&1; RC=$?
is "CatchingUpMainWithoutSignedChange: la revisión da verde" "0" "${RC}"

# BaseControls_ApproveStillSkipsWindowForSigned @story-8.226 @ac-14: el chequeo antes de la ventana se niega
# sin la huella de esta máquina (firmada en otra, fila 64) el chequeo deja firmar de nuevo, para anotarla
( cd "${R}" && TYCON_SIGN_PRECHECK=1 bash "${SCRIPT}" approve --root "${R}" --base main --out "${CARPETA}" --entries "${E1}" < /dev/null ) > "${T}/ya-approve-sin-huella.out" 2>&1; RC=$?
is "ApproveStillSkipsWindowForSigned: sin la huella de esta máquina, el chequeo previo deja firmar" "0" "${RC}"
# con la huella anotada: la firma del pedido sin el cuadro del dueño se deja firmar de nuevo, para reescribirla con él
SD="$(node -e 'process.stdout.write(require(process.argv[1]).stateDir(process.argv[2]))' "${ROOT}/scripts/setup/harness/tycon-home.js" "${HOME}")"
anotar_huella() {
  node -e 'const [lib, sd, repo, rel, f] = process.argv.slice(1); require(lib).anotar({ stateDir: sd, repo, archivo: rel, texto: require("fs").readFileSync(f, "utf8") })' \
    "${ROOT}/skills/tycon-pipeline/scripts/lib/control-change-prints.js" "${SD}" "${R}" "${CARPETA}${H1}.json" "${R}/${CARPETA}${H1}.json"
}
anotar_huella
( cd "${R}" && TYCON_SIGN_PRECHECK=1 bash "${SCRIPT}" approve --root "${R}" --base main --out "${CARPETA}" --entries "${E1}" < /dev/null ) > "${T}/ya-approve-sin-cuadro.out" 2>&1; RC=$?
is "ApproveStillSkipsWindowForSigned: sin el cuadro del dueño, el chequeo previo deja firmar para reescribirla" "0" "${RC}"
has "ApproveStillSkipsWindowForSigned: …y lo dice el chequeo" "${T}/ya-approve-sin-cuadro.out" "tycon-sign-precheck: ok"
# con el cuadro del dueño y la huella anotada, como siempre: se niega
node -e 'const [lib, f] = process.argv.slice(1); const s = require(lib); const fs = require("fs"); const l = JSON.parse(fs.readFileSync(f, "utf8"));
  const a = s.aprobacionDe({ codigo: 0, via: "click", registro: { aprobacion: require("crypto").createHash("sha256").update("click-de-prueba").digest("hex"), aprobada_en: "s", ts: "2026-10-17T00:00:00.000Z" } }, "control-change");
  fs.writeFileSync(f, JSON.stringify(s.conCuadro(l, a)) + "\n");' "${ROOT}/scripts/lib/signed-record-approval.js" "${R}/${CARPETA}${H1}.json"
commit "${R}" "la firma del dueño con su cuadro"
anotar_huella
( cd "${R}" && TYCON_SIGN_PRECHECK=1 bash "${SCRIPT}" approve --root "${R}" --base main --out "${CARPETA}" --entries "${E1}" < /dev/null ) > "${T}/ya-approve.out" 2>&1; RC=$?
is "ApproveStillSkipsWindowForSigned: el chequeo previo se niega" "1" "${RC}"
has "ApproveStillSkipsWindowForSigned: …porque ya trae esta firma" "${T}/ya-approve.out" "ya trae esta misma firma: no hace falta firmar de nuevo"

# BaseControls_MainChangedSignedFileWithCleanMerge @story-8.226 @ac-15: sigue el renglón de la refirma
R="${T}/ya-refirma"; refirma_base "${R}"
pendiente "${R}" "${T}/ya-refirma.out"
has "MainChangedSignedFileWithCleanMerge: dice la refirma de siempre" "${T}/ya-refirma.out" "más lo que trajo main, con fusión limpia"
lacks "MainChangedSignedFileWithCleanMerge: …no la de este mismo cambio" "${T}/ya-refirma.out" "${YA}"

# BaseControls_BranchChangesSignedFileAgain @story-8.226 @ac-15
R="${T}/ya-otra-vez"; firmado_base "${R}"
mkdir -p "${R}/${CARPETA}"; firma "${E1}" > "${R}/${CARPETA}${H1}.json"; commit "${R}" "la firma del dueño"
regla "${R}" block '"docs/permitido.txt", "docs/malo.txt", "docs/peor.txt"' uno; commit "${R}" "afloja más"
pendiente "${R}" "${T}/ya-otra-vez.out"
lacks "BranchChangesSignedFileAgain: lo cambiado después no está firmado" "${T}/ya-otra-vez.out" "${YA}"
has "BranchChangesSignedFileAgain: …y pide la firma" "${T}/ya-otra-vez.out" "approve --root"
run "${R}" "${T}/ya-otra-vez.run"
is "BranchChangesSignedFileAgain: la revisión da rojo (cambiar lo firmado vence su firma, T-1025)" "1" "${RC}"

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# T-1025 · la firma cubre los archivos firmados, no la punta; una firma por ficha
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# entradas_de <salida de pending>: las entradas del primer comando de firma (entries_de se define más abajo)
entradas_de() { sed -n "s/^.* --entries '\(.*\)'\$/\1/p" "$1" | head -n 1; }
# BaseControls_CommitOutsideSigned_AsksOnlyForTheNew @T-1025: un commit que no toca lo firmado no vence la constancia;
# se pide la firma del archivo de regla nuevo solo, y con ésa (sin repetir la otra) la revisión da verde. Traer main
# encima no pide nada
R="${T}/por-archivo"; firmado_base "${R}"
mkdir -p "${R}/${CARPETA}"; firma "${E1}" > "${R}/${CARPETA}${H1}.json"; commit "${R}" "la firma del dueño"
printf '%s\n' '{ "names": ["uno", "dos"] }' > "${R}/scripts/ci/toy-names.json"; commit "${R}" "otro archivo de regla"
pendiente "${R}" "${T}/por-archivo.out"
E2="$(entradas_de "${T}/por-archivo.out")"
has "CommitOutsideSigned: pending dice qué falta firmar" "${T}/por-archivo.out" "falta firmar scripts/ci/toy-names.json"
if node -e 'const e=JSON.parse(process.argv[1]);process.exit(e.length===1&&e[0].path==="scripts/ci/toy-names.json"?0:1)' "${E2}" 2>/dev/null; then ok "CommitOutsideSigned: …y el comando firma sólo ese archivo"; else no "CommitOutsideSigned: el comando no firma sólo lo nuevo: ${E2}"; fi
run "${R}" "${T}/por-archivo.run1"
is "CommitOutsideSigned: sin la firma de lo nuevo, rojo" "1" "${RC}"
firma "${E2}" > "${R}/${CARPETA}$(hash_de "${E2}").json"; commit "${R}" "la firma de lo nuevo"
run "${R}" "${T}/por-archivo.run2"
is "CommitOutsideSigned: con las dos firmas, verde" "0" "${RC}"
has "CommitOutsideSigned: …con los dos archivos aprobados" "${T}/por-archivo.run2" "cambio de control aprobado: scripts/ci/toy-names.json, scripts/ci/toy-rules.json"
pendiente "${R}" "${T}/por-archivo.out2"
has "CommitOutsideSigned: pending no pide nada" "${T}/por-archivo.out2" "no hace falta firmar: el dueño ya firmó cada archivo tal como está"
lacks "CommitOutsideSigned: …ni imprime el comando" "${T}/por-archivo.out2" "approve --root"
lab_git -C "${R}" checkout -q main; printf 'otro\n' > "${R}/docs/otro.txt"; commit "${R}" "main cambia otro archivo"
lab_git -C "${R}" checkout -q pedido; lab_git -C "${R}" merge -q --no-edit main > /dev/null 2>&1
run "${R}" "${T}/por-archivo.run3"
is "CommitOutsideSigned: traer main no vence las firmas" "0" "${RC}"
# approve por rango firma sólo lo que falta: con todo firmado, no firma nada y lo dice
H_TODO="$(sed -n 's/^hash: //p' "${T}/por-archivo.out2" | head -n 1)"
bash "${SCRIPT}" approve --root "${R}" --base main --range main...pedido --expect "${H_TODO}" --out "${CARPETA}" > "${T}/por-archivo.approve" 2>&1 < /dev/null; RC=$?
is "CommitOutsideSigned: approve por rango con todo firmado sale 0" "0" "${RC}"
has "CommitOutsideSigned: …y no firma nada" "${T}/por-archivo.approve" "no hace falta firmar: el dueño ya firmó cada archivo tal como está"

# BaseControls_OldBaseSignature_DoesNotCoverByFile @T-1025: una constancia que ya está en la base no cubre de a un archivo:
# un pedido que vuelve la regla a lo que el dueño firmó una vez pide la firma de nuevo
R="${T}/vieja-base"; firmado_base "${R}"
printf '%s\n' '{ "names": ["uno", "dos"] }' > "${R}/scripts/ci/toy-names.json"; commit "${R}" "otro archivo de regla"
pendiente "${R}" "${T}/vieja-base.p"; EV="$(entradas_de "${T}/vieja-base.p")"
mkdir -p "${R}/${CARPETA}"; firma "${EV}" > "${R}/${CARPETA}$(hash_de "${EV}").json"; commit "${R}" "la firma del dueño"
lab_git -C "${R}" checkout -q main; lab_git -C "${R}" merge -q --no-ff --no-edit pedido > /dev/null 2>&1
regla "${R}" block '"docs/permitido.txt"' uno; printf '%s\n' '{ "names": ["uno"] }' > "${R}/scripts/ci/toy-names.json"; rm -f "${R}/docs/malo.txt"; commit "${R}" "main endurece de nuevo"
lab_git -C "${R}" branch -q -D pedido; lab_git -C "${R}" checkout -q -b pedido
regla "${R}" block '"docs/permitido.txt", "docs/malo.txt"' uno; printf 'PROHIBIDO\n' > "${R}/docs/malo.txt"; commit "${R}" "vuelve a aflojar"
run "${R}" "${T}/vieja-base.run"
is "OldBaseSignature: la constancia vieja de la base no cubre la regla vuelta atrás" "1" "${RC}"

# BaseControls_SignedTogether_RevertingOnePartExpires @T-1025: lo firmado junto (una regla que afloja y otra) no queda
# cubierto de a uno si el pedido vuelve la otra a la base: lo que queda no es lo que vio el dueño
R="${T}/junta"; firmado_base "${R}"
printf '%s\n' '{ "names": ["uno", "dos"] }' > "${R}/scripts/ci/toy-names.json"; commit "${R}" "otro archivo de regla"
pendiente "${R}" "${T}/junta.p"; EJ="$(entradas_de "${T}/junta.p")"
mkdir -p "${R}/${CARPETA}"; firma "${EJ}" > "${R}/${CARPETA}$(hash_de "${EJ}").json"; commit "${R}" "la firma del dueño"
run "${R}" "${T}/junta.run1"
is "SignedTogether: con la firma de las dos, verde" "0" "${RC}"
printf '%s\n' '{ "names": ["uno"] }' > "${R}/scripts/ci/toy-names.json"; commit "${R}" "vuelve la otra a la base"
run "${R}" "${T}/junta.run2"
is "SignedTogether: volver una a la base vence la firma de la otra" "1" "${RC}"

# BaseControls_OneSignaturePerTicket_SiblingCoveredByCopy @T-1025: approve anota la ficha que declara el pedido; esa
# constancia, copiada a otro pedido de la misma ficha que cambia los mismos archivos, cubre lo que trae igual, y sólo se
# firma lo distinto. En un pedido de otra ficha, o sin ficha, no cubre de a un archivo
R="${T}/ficha"; firmado_base "${R}"
printf '%s\n' '{ "names": ["uno", "dos"] }' > "${R}/scripts/ci/toy-names.json"; commit "${R}" "otro archivo de regla"
lab_git -C "${R}" commit -q --allow-empty -m "explica el cambio" -m "Cierra: T-77"
pendiente "${R}" "${T}/ficha.p"
EF="$(entradas_de "${T}/ficha.p")"; HF="$(hash_de "${EF}")"
aprobar_con_click "${R}" "${T}/ficha.p"
is "OneSignaturePerTicket: approve firma con el click" "0" "${RC}"
if node -e 'const l=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.exit(l.ficha==="T-77"&&l.rules.length===2?0:1)' "${R}/${CARPETA}${HF}.json" 2>/dev/null; then ok "OneSignaturePerTicket: …y la constancia anota la ficha T-77"; else no "OneSignaturePerTicket: la constancia no anota la ficha: $(cat "${R}/${CARPETA}${HF}.json" 2>/dev/null)"; fi
commit "${R}" "la firma del dueño"
run "${R}" "${T}/ficha.run"
is "OneSignaturePerTicket: el primer pedido entra con su firma" "0" "${RC}"
hermano() { # hermano <rama> <renglón de la ficha, o vacío>: la misma regla, otra lista de nombres; la constancia copiada
  lab_git -C "${R}" checkout -q -b "$1" main
  regla "${R}" block '"docs/permitido.txt", "docs/malo.txt"' uno; printf 'PROHIBIDO\n' > "${R}/docs/malo.txt"
  printf '%s\n' '{ "names": ["uno", "tres"] }' > "${R}/scripts/ci/toy-names.json"
  mkdir -p "${R}/${CARPETA}"; lab_git -C "${R}" show "pedido:${CARPETA}${HF}.json" > "${R}/${CARPETA}${HF}.json"
  commit "${R}" "la misma regla, con la constancia copiada"
  [ -n "$2" ] && lab_git -C "${R}" commit -q --allow-empty -m "explica" -m "$2"
  bash "${SCRIPT}" pending --root "${R}" --base main --range "main...$1" > "${T}/ficha-$1.p" 2>&1
  # el dueño firma sólo la lista de nombres distinta: la regla queda a cargo de la constancia copiada
  local e; e="[{\"path\":\"scripts/ci/toy-names.json\",\"blob\":\"$(lab_git -C "${R}" rev-parse HEAD:scripts/ci/toy-names.json)\"}]"
  firma "${e}" > "${R}/${CARPETA}$(hash_de "${e}").json"; commit "${R}" "la firma de lo distinto"
  bash "${SCRIPT}" run --root "${R}" --base main --range "main...$1" > "${T}/ficha-$1.run" 2>&1; RC=$?
}
hermano hermano "Ficha: T-77"
has "OneSignaturePerTicket: en el hermano de la misma ficha se pide sólo lo distinto" "${T}/ficha-hermano.p" "falta firmar scripts/ci/toy-names.json"
is "OneSignaturePerTicket: …y con esa firma entra" "0" "${RC}"
hermano otra-ficha "Cierra: T-88"
is "OneSignaturePerTicket: en un pedido de otra ficha no cubre" "1" "${RC}"
hermano sin-ficha ""
is "OneSignaturePerTicket: en un pedido sin ficha no cubre" "1" "${RC}"

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# La firma se pide con la ruta completa del guion: el comando corre desde cualquier carpeta
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
R="${T}/ruta"; make_base "${R}"; pr "${R}"
printf '%s\n' '{ "mode": "block", "allow": ["docs/permitido.txt", "docs/malo.txt"] }' > "${R}/scripts/ci/toy-rules.json"
printf 'PROHIBIDO\n' > "${R}/docs/malo.txt"; commit "${R}"
# el guion, entre comillas simples como lo escribe el comando impreso
SELF_Q="'${SCRIPT//\'/\'\\\'\'}'"

# T1 BaseControls_Pending_PrintsAbsoluteScriptPath @story-8.237 @ac-1
( cd "${T}" && bash "${SCRIPT}" pending --root "${R}" --base main --range main...pedido ) > "${T}/ruta-pending.out" 2>&1
has "T1 Pending_PrintsAbsoluteScriptPath: el comando de la sesión lleva la ruta completa" "${T}/ruta-pending.out" "la firma, desde la sesión (el dueño la aprueba en la ventana de permiso, o, donde la ventana no llega, con su click en el cuadro de opciones o su «aprobado»): bash ${SELF_Q} approve --root"
lacks "T1 …y no le da la terminal a la sesión (T-453)" "${T}/ruta-pending.out" "en su terminal"
lacks "T1 …ninguno con la ruta relativa" "${T}/ruta-pending.out" "bash scripts/ci/run-base-controls.sh approve"

# T2 BaseControls_PrintedCommand_RunsFromAnotherFolder @story-8.237 @ac-2: el guion en una carpeta con espacio y apóstrofo,
# y el comando impreso corrido desde otra carpeta (con `classify`, que no firma nada)
OBRIEN="${T}/arnés de O'Brien"; mkdir -p "${OBRIEN}/scripts/ci"; cp "${SCRIPT}" "${OBRIEN}/scripts/ci/run-base-controls.sh"
( cd "${OBRIEN}" && bash scripts/ci/run-base-controls.sh pending --root "${R}" --base main --range main...pedido ) > "${T}/obrien-pending.out" 2>&1
LINEA="$(sed -n 's/^la firma, desde la sesión ([^)]*): //p' "${T}/obrien-pending.out" | head -n 1)"
case "${LINEA}" in
  "bash '${T}/arnés de O'\\''Brien/scripts/ci/run-base-controls.sh' approve "*) ok "T2 PrintedCommand_RunsFromAnotherFolder: el comando nombra la copia, con el apóstrofo escapado" ;;
  *) no "T2 PrintedCommand_RunsFromAnotherFolder: el comando no nombra la copia entre comillas: ${LINEA:0:200}" ;;
esac
OTRO="${T}/otro puesto"; mkdir -p "${OTRO}"
( cd "${OTRO}" && eval "${LINEA/ approve / classify }" ) > "${T}/obrien-classify.out" 2>&1; RC=$?
is "T2 …desde otra carpeta corre el mismo guion (exit)" "0" "${RC}"
has "T2 …y contesta su JSON" "${T}/obrien-classify.out" '"clase":'
lacks "T2 …nunca «no such file»" "${T}/obrien-classify.out" "No such file"

# T3 BaseControls_ApproveWithoutApproval_TerminalCommandIsAbsolute @story-8.237 @ac-4
ENTRIES="$(sed -n "s/^la firma, desde la sesión.* --entries '\(.*\)'\$/\1/p" "${T}/ruta-pending.out" | head -n 1)"
( cd "${T}" && bash "${SCRIPT}" approve --root "${R}" --base main --out .tycon/control-changes.jsonl --entries "${ENTRIES}" < /dev/null ) > "${T}/ruta-approve.out" 2>&1; RC=$?
is "T3 ApproveWithoutApproval_TerminalCommandIsAbsolute: sin el «Sí» no firma (exit)" "1" "${RC}"
# fuera de la herramienta (la CI, una terminal) la terminal es la vía: el motivo la trae entera (T-453)
has "T3 …y el motivo trae el comando de la terminal entero" "${T}/ruta-approve.out" "bash ${SELF_Q} approve --root '${R}' --base 'main' --out '.tycon/control-changes.jsonl' --entries '${ENTRIES}' --terminal"
lacks "T3 …no el texto fijo del catálogo" "${T}/ruta-approve.out" "O en tu terminal: run-base-controls.sh approve --terminal"

# T4 BaseControls_CiRejection_KeepsRelativePath @story-8.237 @ac-5: el rojo de la CI no lleva la ruta de la máquina
run "${R}" "${T}/ruta-run.out"
is "T4 CiRejection_KeepsRelativePath: afloja sin constancia: rojo" "1" "${RC}"
has "T4 …el comando sigue relativo, con --root <repo> sin comillas" "${T}/ruta-run.out" "bash scripts/ci/run-base-controls.sh approve --root <repo>"
lacks "T4 …sin la ruta de esta máquina" "${T}/ruta-run.out" "bash ${SELF_Q} approve"

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# Borrar o reescribir una constancia del dueño es un cambio de control: entra a lo que se firma
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
GH='.github/control-changes/'
JSONL='.tycon/control-changes.jsonl'
VIEJA='[{"path":"scripts/ci/toy-rules.json","blob":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}]'; HV="$(hash_de "${VIEJA}")"
OTRA='[{"path":"scripts/ci/toy-names.json","blob":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"}]'
NUEVA='[{"path":"scripts/ci/toy-names.json","blob":"cccccccccccccccccccccccccccccccccccccccc"}]'; HN="$(hash_de "${NUEVA}")"
# constancias_base <carpeta>: el inventario con las dos carpetas y el jsonl; en el ancestro, una constancia del dueño en la
# carpeta, una que no se lee y un renglón en el jsonl. Abre la rama del pedido
constancias_base() {
  local r="$1"; make_base "${r}"; inv "${r}" "j.approvals=[\"${CARPETA}\",\"${GH}\",\"${JSONL}\"]"
  mkdir -p "${r}/${CARPETA}"; firma "${VIEJA}" > "${r}/${CARPETA}${HV}.json"; printf '{ no es json\n' > "${r}/${CARPETA}rota.json"
  firma "${OTRA}" > "${r}/${JSONL}"
  commit "${r}" "constancias del dueño"; pr "${r}"
}
entries_de() { sed -n "s/^.* --entries '\(.*\)'\$/\1/p" "$1" | head -n 1; }
# cambiar_campo <archivo> <campo> <valor>: la misma constancia con un campo cambiado, en una línea
cambiar_campo() { node -e 'const fs=require("fs");const l=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));l[process.argv[2]]=process.argv[3];fs.writeFileSync(process.argv[1],JSON.stringify(l)+"\n")' "$1" "$2" "$3"; }

# DeletedApproval_IsRed @story-8.248 @ac-3
R="${T}/c1"; constancias_base "${R}"
lab_git -C "${R}" rm -q "${CARPETA}${HV}.json"; commit "${R}" "borra una constancia"
run "${R}" "${T}/c1.out"
is "DeletedApproval_IsRed: borrar una constancia del ancestro es rojo" "1" "${RC}"
has "DeletedApproval_IsRed: …nombra la constancia" "${T}/c1.out" "${CARPETA}${HV}.json"
has "DeletedApproval_IsRed: …y da el comando de la firma del dueño" "${T}/c1.out" "approve --root <repo>"
pendiente "${R}" "${T}/c1.pending"; E1C="$(entries_de "${T}/c1.pending")"
case "${E1C}" in *"{\"path\":\"${CARPETA}${HV}.json\",\"blob\":\"borrado\"}"*) ok "DeletedApproval_IsRed: …lo que se firma es la constancia, borrada";; *) no "DeletedApproval_IsRed: las entradas no traen la constancia borrada: ${E1C}";; esac

# DeletedApproval_WithOwnerConstancia_Green @story-8.248 @ac-4
firma "${E1C}" > "${R}/${CARPETA}$(hash_de "${E1C}").json"; commit "${R}" "la firma del dueño para el borrado"
run "${R}" "${T}/c2.out"
is "DeletedApproval_WithOwnerConstancia_Green: con la constancia del dueño, verde" "0" "${RC}"
has "DeletedApproval_WithOwnerConstancia_Green: …como cambio de control aprobado" "${T}/c2.out" "cambio de control aprobado: "

# RewrittenApproval_AsksSignature @story-8.248 @ac-5: el mismo nombre con otro contenido
R="${T}/c3"; constancias_base "${R}"
cambiar_campo "${R}/${CARPETA}${HV}.json" at 2026-11-08; commit "${R}" "reescribe una constancia"
run "${R}" "${T}/c3.out"
is "RewrittenApproval_AsksSignature: reescribir una constancia del ancestro pide la firma (rojo)" "1" "${RC}"
has "RewrittenApproval_AsksSignature: …nombrándola" "${T}/c3.out" "${CARPETA}${HV}.json"
has "RewrittenApproval_AsksSignature: …con el comando de la firma" "${T}/c3.out" "approve --root <repo>"

# Jsonl_RemovedLine_Red_AppendedLine_Green @story-8.248 @ac-6
R="${T}/c4a"; constancias_base "${R}"
: > "${R}/${JSONL}"; commit "${R}" "saca un renglón del registro"
run "${R}" "${T}/c4a.out"
is "Jsonl_RemovedLine_Red: un renglón del ancestro que falta es rojo" "1" "${RC}"
has "Jsonl_RemovedLine_Red: …nombra el registro" "${T}/c4a.out" "${JSONL}"
R="${T}/c4b"; constancias_base "${R}"
firma "${NUEVA}" >> "${R}/${JSONL}"; commit "${R}" "suma un renglón al final"
run "${R}" "${T}/c4b.out"
is "Jsonl_AppendedLine_Green: un renglón agregado al final pasa como hoy" "0" "${RC}"
lacks "Jsonl_AppendedLine_Green: …sin pedir firma" "${T}/c4b.out" "approve --root"
# sin carpeta en el inventario la firma de un renglón borrado no tiene dónde ir: se dice, y approve no la escribe en el jsonl
R="${T}/c4c"; make_base "${R}"; mkdir -p "${R}/.tycon"; firma "${OTRA}" > "${R}/${JSONL}"; commit "${R}" "un renglón"; pr "${R}"
: > "${R}/${JSONL}"; commit "${R}" "saca el renglón"
run "${R}" "${T}/c4c.out"
is "Jsonl_NoFolder: sin carpeta de constancias, rojo" "1" "${RC}"
has "Jsonl_NoFolder: …y dice que la firma va en una carpeta" "${T}/c4c.out" "va en una carpeta de constancias"
pendiente "${R}" "${T}/c4c.pending"
has "Jsonl_NoFolder: pending lo dice" "${T}/c4c.pending" "va en una carpeta de constancias"
lacks "Jsonl_NoFolder: …sin un comando de firma que no cuadraría" "${T}/c4c.pending" "approve --root"
E4C="[{\"path\":\"${JSONL}\",\"blob\":\"$(lab_git -C "${R}" rev-parse "pedido:${JSONL}")\"}]"
cp "${R}/${JSONL}" "${T}/c4c-antes.jsonl"
( cd "${R}" && bash "${SCRIPT}" approve --root "${R}" --out "${JSONL}" --entries "${E4C}" < /dev/null ) > "${T}/c4c-approve.out" 2>&1; RC=$?
is "Jsonl_NoFolder: approve al mismo jsonl no firma (exit)" "1" "${RC}"
has "Jsonl_NoFolder: …y dice por qué" "${T}/c4c-approve.out" "va en una carpeta de constancias"
cmp -s "${T}/c4c-antes.jsonl" "${R}/${JSONL}" && ok "Jsonl_NoFolder: …sin tocar el registro" || no "Jsonl_NoFolder: approve escribió en el registro"

# OwnApprovalReplaced_Green @story-8.248 @ac-7: una constancia nueva del pedido, y su reemplazo
R="${T}/c5"; constancias_base "${R}"
firma "${NUEVA}" > "${R}/${CARPETA}${HN}.json"; commit "${R}" "una constancia nueva"
run "${R}" "${T}/c5a.out"
is "OwnApprovalReplaced_Green: agregar una constancia nueva es verde" "0" "${RC}"
cambiar_campo "${R}/${CARPETA}${HN}.json" at 2026-11-08; commit "${R}" "la refirma de la propia"
run "${R}" "${T}/c5b.out"
is "OwnApprovalReplaced_Green: reemplazar una propia que no estaba en el ancestro es verde" "0" "${RC}"
lacks "OwnApprovalReplaced_Green: …sin pedir firma" "${T}/c5b.out" "approve --root"

# MovedApproval_SameBlob_NotDeleted_FieldChanged_AsksSignature @story-8.248 @ac-8 @ac-3
R="${T}/c6a"; constancias_base "${R}"
mkdir -p "${R}/${GH}"; lab_git -C "${R}" mv "${CARPETA}${HV}.json" "${GH}${HV}.json"; commit "${R}" "muda la constancia tal cual"
run "${R}" "${T}/c6a.out"
is "MovedApproval_SameBlob: mudada con el mismo contenido, verde" "0" "${RC}"
R="${T}/c6b"; constancias_base "${R}"
mkdir -p "${R}/${GH}"; lab_git -C "${R}" mv "${CARPETA}${HV}.json" "${GH}${HV}.json"; cambiar_campo "${R}/${GH}${HV}.json" by otro; commit "${R}" "muda y cambia"
run "${R}" "${T}/c6b.out"
is "MovedApproval_FieldChanged: mudada con «by» cambiado pide la firma (rojo)" "1" "${RC}"
has "MovedApproval_FieldChanged: …nombra la de origen" "${T}/c6b.out" "${CARPETA}${HV}.json"
R="${T}/c6c"; constancias_base "${R}"
lab_git -C "${R}" rm -q "${CARPETA}rota.json"; commit "${R}" "borra la constancia que no se lee"
run "${R}" "${T}/c6c.out"
is "MovedApproval_Unreadable: borrar una constancia del ancestro que no se lee también pide la firma (rojo)" "1" "${RC}"
has "MovedApproval_Unreadable: …y la nombra" "${T}/c6c.out" "${CARPETA}rota.json"

# RewrittenInPlace_WithCopyElsewhere_AsksSignature @story-8.248 @ac-5 @ac-8 (pase adversarial, clase 6): reescribir una
# constancia en su ruta y dejar una copia de la vieja en otra carpeta no es una mudanza
R="${T}/c6d"; constancias_base "${R}"
mkdir -p "${R}/${GH}"; cp "${R}/${CARPETA}${HV}.json" "${R}/${GH}${HV}.json"; cambiar_campo "${R}/${CARPETA}${HV}.json" at 2026-11-08
commit "${R}" "reescribe y deja la vieja en otra carpeta"
run "${R}" "${T}/c6d.out"
is "RewrittenInPlace_WithCopyElsewhere: pide la firma (rojo)" "1" "${RC}"
has "RewrittenInPlace_WithCopyElsewhere: …nombrando la reescrita" "${T}/c6d.out" "${CARPETA}${HV}.json"

# Jsonl_InventoryWithFolderAfter_SignsInTheFolder @story-8.248 @ac-6 (pase adversarial, clases 8 y 12): con el registro
# primero y una carpeta después en el inventario, la firma va a la carpeta, no «no se puede firmar»
R="${T}/c4d"; make_base "${R}"; inv "${R}" "j.approvals=[\"${JSONL}\",\"${CARPETA}\"]"; mkdir -p "${R}/.tycon"; firma "${OTRA}" > "${R}/${JSONL}"
commit "${R}" "registro primero"; pr "${R}"
: > "${R}/${JSONL}"; commit "${R}" "saca el renglón"
pendiente "${R}" "${T}/c4d.pending"
has "Jsonl_InventoryWithFolderAfter: la firma va a la carpeta" "${T}/c4d.pending" "--out '${CARPETA}'"
lacks "Jsonl_InventoryWithFolderAfter: …sin decir que no se puede firmar" "${T}/c4d.pending" "no se puede firmar"
run "${R}" "${T}/c4d.out"
is "Jsonl_InventoryWithFolderAfter: sin la firma, rojo" "1" "${RC}"
has "Jsonl_InventoryWithFolderAfter: …con el comando de la firma" "${T}/c4d.out" "approve --root <repo>"

# UnreadableApprovals_NotMeasured @story-8.248 @ac-10: una carpeta de constancias que git no puede listar
R="${T}/c9"; make_base "${R}"; inv "${R}" "j.approvals=[\"../afuera/\",\"${JSONL}\"]"; commit "${R}" "una carpeta que no se lista"; pr "${R}"
printf 'otra cosa\n' > "${R}/docs/otra.txt"; commit "${R}"
run "${R}" "${T}/c9.out"
[ "${RC}" -ne 0 ] && ok "UnreadableApprovals_NotMeasured: nunca verde (rc ${RC})" || no "UnreadableApprovals_NotMeasured: salió verde"
has "UnreadableApprovals_NotMeasured: …dice que no pudo medir las constancias" "${T}/c9.out" "no pude medir las constancias"

# WorkflowsAndDeletions_OtherChecksUnchanged @story-8.248 @ac-11
R="${T}/c10"; constancias_base "${R}"
lab_git -C "${R}" rm -q scripts/ci/toy-names.json
printf '%s\n' 'name: ci' 'jobs: { ci: { steps: [ { run: "echo nada" } ] } }' > "${R}/.github/workflows/ci.yml"; commit "${R}" "borra una regla y saca la marca"
run "${R}" "${T}/c10.out"
is "WorkflowsAndDeletions_OtherChecksUnchanged: rojo, como hoy" "1" "${RC}"
has "WorkflowsAndDeletions_OtherChecksUnchanged: …el borrado de la regla" "${T}/c10.out" "el pedido borra scripts/ci/toy-names.json, que la base tiene"
has "WorkflowsAndDeletions_OtherChecksUnchanged: …y la marca del workflow" "${T}/c10.out" "ya no trae la base (falta «run-base-controls»)"

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# T115 · los catálogos de quién firma qué, y lo que el freno de producción instala o en lo que confía sin un banco que
#        lo pruebe, piden la constancia en cada cambio; y `pending` dice si la revisión la va a exigir
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# 🔴 mutación: sin la marca, un pedido que saca una firma del catálogo (o cambia qué variable es una firma) entra sin
# constancia si los controles de la base pasan; sin la línea de `pending`, su hash se lee como «hay que firmar» siempre
CATALOGOS="scripts/hooks/prod-access-guard.js scripts/hooks/safety-guard-pre.sh skills/tycon-pipeline/scripts/on-bash-write-gate.js scripts/lib/signatures.js scripts/lib/env-switches.js scripts/lib/automatic-signing.js scripts/lib/owner-away.js skills/tycon-pipeline/scripts/lib/control-change-prints.js skills/tycon-pipeline/scripts/lib/runtime-waiver.js skills/tycon-pipeline/scripts/lib/home-command.js scripts/production/install-guard.sh scripts/production/update-guard.sh scripts/production/node-shim.sh scripts/production/managed-settings.tycon-production.json.template scripts/production/sudoers.tycon-guard.template scripts/production/load-key.command.template scripts/production/origin-moves.json scripts/production/node-official.json"
for p in ${CATALOGOS}; do
  MARKED="$(node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const c=j.controls.find(x=>x.name==="base-controls");console.log((c.rules||[]).some(r=>r&&r.path===process.argv[2]&&r.sign_on_change===true)?"si":"no")' "${ROOT}/scripts/ci/controls-from-base.json" "${p}")"
  is "T115 el inventario real marca ${p} con «sign_on_change»" "si" "${MARKED}"
  [ -f "${ROOT}/${p}" ] && ok "T115 …y ${p} existe" || no "T115 ${p} no existe: la marca no protege nada"
done
# (la lista de variables firma sólo lo que apaga: «turns-off», T123)
IN_CONTENT="$(node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(j.content.includes("scripts/lib/env-switches.json")?"si":"no")' "${ROOT}/scripts/ci/controls-from-base.json")"
is "T115 env-switches.json es regla, no contenido" "no" "${IN_CONTENT}"

# T115b · todo lo que el instalador del freno copia a /opt (la puerta de producción entre ellos), y el verificador del
# click con que la puerta aprueba una sentencia pedida por una sesión (y la biblioteca con que elige de qué casa lee la
# conversación), piden la constancia en cada cambio. La lista sale de los arreglos del instalador (ARCHIVOS, lo que va a
# /opt; SETUP_ARCHIVOS, la puesta al día), no se escribe acá: un archivo nuevo que se instale sin la marca da rojo.
# 🔴 mutación: sin la marca, un pedido que cambia cómo se aprueba producción da «no hay nada que firmar» (fila 283)
INSTALADOS="$(awk '/^ARCHIVOS=\(/{dentro=1; next} dentro && /^\)/{dentro=0} dentro{print $1}' "${ROOT}/scripts/production/install-guard.sh")
$(sed -n 's/^SETUP_ARCHIVOS=(\(.*\))$/\1/p' "${ROOT}/scripts/production/install-guard.sh" | tr ' ' '\n')
scripts/production/session-approval.js
scripts/lib/real-home.js"
# la lista no puede salir vacía ni a medias sin que se note: trae la puerta, el freno y el instalador, y no menos que hoy
CUANTOS="$(printf '%s\n' ${INSTALADOS} | grep -c .)"
if printf '%s\n' ${INSTALADOS} | grep -x 'scripts/production/tycon-prod-sql' >/dev/null && printf '%s\n' ${INSTALADOS} | grep -x 'scripts/hooks/prod-access-guard.js' >/dev/null \
   && printf '%s\n' ${INSTALADOS} | grep -x 'scripts/production/install-guard.sh' >/dev/null && [ "${CUANTOS}" -ge 21 ]; then
  ok "T115b la lista del instalador trae la puerta, el freno y la puesta al día (${CUANTOS} archivos)"
else no "T115b no pude leer entera la lista del instalador (${CUANTOS} archivos): ¿cambió la forma de ARCHIVOS o SETUP_ARCHIVOS?"; fi
for p in ${INSTALADOS}; do
  MARKED="$(node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const c=j.controls.find(x=>x.name==="base-controls");console.log((c.rules||[]).some(r=>r&&r.path===process.argv[2]&&r.sign_on_change===true)?"si":"no")' "${ROOT}/scripts/ci/controls-from-base.json" "${p}")"
  is "T115b el inventario real marca ${p} (lo instala el freno o aprueba producción) con «sign_on_change»" "si" "${MARKED}"
done

# T115c · lo que cargan las dos bibliotecas del click del dueño (owner-approvals.js y owner-window.js) para decidirlo
# —dónde se anotan los clicks y dónde vive el estado, el rótulo de quien firma, de qué máquina, qué zona es un archivo,
# qué versión de Claude Code, cómo se firma, qué exenciones son críticas, cómo se lee el comando, el bash de Windows, si
# el permiso de autonomía vale y cómo se arma la pregunta de la ventana— pide la constancia en cada cambio, como las dos
# bibliotecas. Ninguna pasada de la revisión prueba el click: un pedido que afloja cómo se anota un click pasa las dos en
# verde. También el mapa de nombres viejos que la copia instalada del freno consulta (sólo el repo del equipo lo trae:
# `optional`). Todo lo que cargan las dos, con lo que cargan ellas, son ~250 archivos; firmar cada uno no se sostiene,
# así que la lista es la de los que deciden el click (revisión de la fila 283, S1 y S2, y la de Fable del 27/11).
# 🔴 mutación: sin la marca, un cambio en state-dir.js que muda dónde se anotan los clicks entra sin constancia
DECIDEN_CLICK="skills/tycon-pipeline/scripts/lib/state-dir.js scripts/setup/harness/tycon-home.js scripts/lib/approver.js scripts/lib/machine-id.js scripts/lib/file-zones.js scripts/lib/claude-versions.js scripts/lib/harness-sign.js skills/tycon-pipeline/scripts/lib/critical-waivers.js skills/tycon-pipeline/scripts/lib/marker-command.js scripts/lib/git-bash.js skills/tycon-pipeline/scripts/lib/autonomy-decision.js scripts/lib/hook-ask.js scripts/lib/renames.json scripts/lib/delegation-routing.js scripts/lib/ci-bypass.js scripts/lib/external-pr.js"
# Cada carga directa de las dos bibliotecas tiene que estar marcada o en esta lista: una carga nueva da rojo hasta que
# alguien decide si firma. SIN_MARCA_DECIDIDO: deciden algo del click y quedan sin marca por su costo en firmas: son las
# dos que más cambian (unos 40 cambios por mes entre las dos). Decisión del dueño del 27/11: se marcan las tres que menos
# cambian (delegation-routing.js, ci-bypass.js y external-pr.js, arriba) y estas dos no. SIN_MARCA: lo demás (avisos, la
# oficina, la lista de ejecuciones, el portón de la historia, cómo se muestra una exención; installed-tree.js, que sólo
# decide si la firma de control con el guion de una copia se niega antes del click (T-582): aflojarlo vuelve a como era,
# con el click gastado y el otro freno negando igual; no deja pasar nada. coordination-writes.js y live-sessions.js, por
# lo mismo: sólo deciden si la firma de un archivo que la coordinadora pide a su nombre se niega antes del click, y qué
# sesión nombra el aviso; aflojarlas vuelve a la firma a su nombre, que no le sirve a nadie, y no deja pasar nada).
SIN_MARCA_DECIDIDO="scripts/lib/signature-list.js scripts/hooks/background-question-guard.js"
# Los lectores del comando de ci-bypass.js y external-pr.js: ellas no lo leen. ci-bypass.js se lo pide a
# command-readers.js, que desde la unificación U1b es un reenvío al lector común (shell-parse.js); external-pr.js lo pide
# al lector común directo desde U1c (GIT-C7). El lector común carga el lector de cada plataforma. Sin su marca, la de las
# dos no cubre nada (revisión de Fable de la F28, H2). Cambian 1 o 2 veces por mes: entran por el mismo criterio del
# dueño («las que menos cambian»). Par «quién carga:qué carga».
LECTORES_DEL_CLICK="scripts/lib/ci-bypass.js:scripts/lib/command-readers.js scripts/lib/external-pr.js:scripts/lib/shell-parse.js scripts/lib/command-readers.js:scripts/lib/shell-parse.js scripts/lib/shell-parse.js:integrations/github/scripts/command-reader.js scripts/lib/shell-parse.js:integrations/azure-devops/scripts/command-reader.js"
for par in ${LECTORES_DEL_CLICK}; do
  quien="${par%%:*}"; que="${par#*:}"
  MARKED="$(node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(j.controls.some(c=>(c.rules||[]).some(r=>r&&r.path===process.argv[2]&&r.sign_on_change===true))?"si":"no")' "${ROOT}/scripts/ci/controls-from-base.json" "${que}")"
  is "T115c el inventario real marca ${que} (lee el comando para ${quien}) con «sign_on_change»" "si" "${MARKED}"
  grep -qF "$(basename "${que}")" "${ROOT}/${quien}" && ok "T115c ${quien} todavía carga ${que}" \
    || no "T115c ${quien} ya no nombra ${que}: sacalo de LECTORES_DEL_CLICK o mirá quién lee el comando ahora"
done
SIN_MARCA="scripts/lib/coordination-writes.js scripts/lib/live-sessions.js scripts/lib/notify.js scripts/lib/office-event.js scripts/lib/signature-log.js scripts/lib/signature-sources.js skills/tycon-pipeline/scripts/lib/adhoc-list.js skills/tycon-pipeline/scripts/lib/installed-tree.js skills/tycon-pipeline/scripts/lib/open-runs.js skills/tycon-pipeline/scripts/lib/run-close.js skills/tycon-pipeline/scripts/lib/story-gate-io.js skills/tycon-pipeline/scripts/lib/story-gate.js skills/tycon-pipeline/scripts/lib/waiver-display.js"
CARGAS="$(node -e '
const fs=require("fs"),path=require("path");const raiz=process.argv[1];const out=new Set();
for(const lib of ["scripts/lib/owner-approvals.js","scripts/lib/owner-window.js"]){
  const t=fs.readFileSync(path.join(raiz,lib),"utf8").split("\n").filter((l)=>!/^\s*(\/\/|\*)/.test(l)).join("\n");
  for(const m of t.matchAll(/require\(\s*[\x27"](\.{1,2}\/[^\x27"]+)[\x27"]\s*\)/g))out.add(path.posix.normalize(path.posix.join(path.posix.dirname(lib),m[1])));
  for(const m of t.matchAll(/require\(path\.join\((LIB|__dirname)\s*,\s*((?:\x27[^\x27]+\x27\s*,?\s*)+)\)/g)){
    const partes=[...m[2].matchAll(/\x27([^\x27]+)\x27/g)].map((x)=>x[1]);
    out.add(path.posix.normalize(path.posix.join(m[1]==="LIB"?"skills/tycon-pipeline/scripts/lib":path.posix.dirname(lib),...partes)));}}
console.log([...out].sort().join("\n"))' "${ROOT}")"
CUANTAS_C="$(printf '%s\n' ${CARGAS} | grep -c .)"
[ "${CUANTAS_C}" -ge 30 ] && ok "T115c se leyeron las cargas de las dos bibliotecas (${CUANTAS_C})" \
  || no "T115c leí ${CUANTAS_C} cargas de las dos bibliotecas: ¿cambió la forma de sus require?"
SIN_DECIDIR=0
for p in ${CARGAS}; do
  MARKED="$(node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(j.controls.some(c=>(c.rules||[]).some(r=>r&&r.path===process.argv[2]&&r.sign_on_change===true))?"si":"no")' "${ROOT}/scripts/ci/controls-from-base.json" "${p}")"
  if [ "${MARKED}" = si ] || printf '%s\n' ${SIN_MARCA_DECIDIDO} ${SIN_MARCA} | grep -xF "${p}" >/dev/null; then :
  else SIN_DECIDIR=$((SIN_DECIDIR + 1)); no "T115c ${p} lo carga una biblioteca del click y nadie decidió si firma: marcalo con «sign_on_change» o sumalo a SIN_MARCA con su motivo"; fi
done
[ "${SIN_DECIDIR}" = 0 ] && ok "T115c cada carga de las dos bibliotecas está marcada o declarada sin marca"
for p in ${DECIDEN_CLICK}; do
  MARKED="$(node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(j.controls.some(c=>(c.rules||[]).some(r=>r&&r.path===process.argv[2]&&r.sign_on_change===true))?"si":"no")' "${ROOT}/scripts/ci/controls-from-base.json" "${p}")"
  is "T115c el inventario real marca ${p} (decide el click del dueño) con «sign_on_change»" "si" "${MARKED}"
  case "${p}" in *.json) ;; *) [ -f "${ROOT}/${p}" ] && ok "T115c …y ${p} existe" || no "T115c ${p} no existe: la marca no protege nada" ;; esac
done
# la lista no se queda vieja sin que se note: cada biblioteca la carga todavía alguna de las dos (dónde vive el estado,
# a través de state-dir.js)
for p in ${DECIDEN_CLICK}; do
  case "${p}" in *.json) continue ;; esac
  if printf '%s\n' ${CARGAS} | grep -xF "${p}" >/dev/null \
     || { [ "${p}" = scripts/setup/harness/tycon-home.js ] && grep -q "'setup', 'harness', 'tycon-home.js'" "${ROOT}/skills/tycon-pipeline/scripts/lib/state-dir.js"; }; then
    ok "T115c ${p} lo carga una biblioteca del click"
  else no "T115c ${p} ya no lo carga owner-approvals.js ni owner-window.js: sacalo de la lista o mirá quién decide ahora"; fi
done

# T116 · las claves que vale sólo el perfil del equipo viven en un archivo chico que firma siempre, y la configuración
# las lee de ahí: una copia propia en tycon-config.js (que se toca en casi cada pedido) se podría achicar sin constancia
MARKED="$(node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const c=j.controls.find(x=>x.name==="base-controls");console.log((c.rules||[]).some(r=>r&&r.path==="scripts/lib/profile-only.js"&&r.sign_on_change===true)?"si":"no")' "${ROOT}/scripts/ci/controls-from-base.json")"
is "T116 el inventario real marca profile-only.js con «sign_on_change»" "si" "${MARKED}"
mkdir -p "${T}/casa-t116"
MISMA="$(HOME="${T}/casa-t116" node -e 'const C=require(process.argv[1]);const P=require(process.argv[2]);console.log(C.PROFILE_ONLY===P&&P.length>0?"si":"no")' "${ROOT}/scripts/lib/tycon-config.js" "${ROOT}/scripts/lib/profile-only.js" 2>&1)"
is "T116 tycon-config.js lee la lista de profile-only.js" "si" "${MISMA}"
PROPIA="$(grep -cE '^const PROFILE_ONLY = Object\.freeze\(' "${ROOT}/scripts/lib/tycon-config.js")"
is "T116 tycon-config.js no declara una lista propia" "0" "${PROPIA}"

# T120 · el código que aplica la lista (tycon-config.js) no firma: lo prueba una pasada de la revisión, cuyo control pide
# la constancia en cada cambio. Sin la pasada, aflojar el filtro no da rojo en ningún lado; sin la marca, un pedido que
# afloja el filtro y el control a la vez pasa las dos pasadas en verde.
PASADA="$(node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const p=(j.passes||[]).find(x=>x.name==="profile-only");console.log(p&&p.mode==="tree"&&p.cmd.join(" ")==="node scripts/ci/check-profile-only.js"?"si":"no")' "${ROOT}/scripts/ci/controls-from-base.json")"
is "T120 el inventario real corre check-profile-only.js como pasada sobre el árbol" "si" "${PASADA}"
MARKED="$(node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const c=j.controls.find(x=>x.name==="base-controls");console.log((c.rules||[]).some(r=>r&&r.path==="scripts/ci/check-profile-only.js"&&r.sign_on_change===true)?"si":"no")' "${ROOT}/scripts/ci/controls-from-base.json")"
is "T120 el inventario real marca check-profile-only.js con «sign_on_change»" "si" "${MARKED}"
mkdir -p "${T}/casa-t120"
HOME="${T}/casa-t120" USERPROFILE="${T}/casa-t120" node "${ROOT}/scripts/ci/check-profile-only.js" --root "${ROOT}" > "${T}/t120.out" 2>&1 < /dev/null
is "T120 el control pasa sobre el árbol real" "0" "$?"
R="${T}/t115a"; t55_base "${R}" 1
bash "${SCRIPT}" pending --root "${R}" --base main --range main...pedido > "${T}/t115a.out" 2>&1
has "T115 pending: con un archivo que firma siempre, dice que la revisión la va a exigir" "${T}/t115a.out" "la revisión va a exigir la constancia: cambia docs/modo.yaml, que firma siempre"
R="${T}/t115b"; t55_base "${R}" 0
bash "${SCRIPT}" pending --root "${R}" --base main --range main...pedido > "${T}/t115b.out" 2>&1
has "T115 pending: sin un archivo que firma siempre, dice cuándo la exige" "${T}/t115b.out" "la revisión exige la constancia sólo si los controles de la base dan rojo con el pedido"
has "T115 …y que otro rojo también la frena" "${T}/t115b.out" "salvo otro rojo (el inventario, una delegación sin probar)"
lacks "T115 …y no dice que la va a exigir" "${T}/t115b.out" "la revisión va a exigir la constancia"
# con la constancia ya commiteada, pending dice que no hace falta firmar, sin la línea de la exigencia
R="${T}/t115c"; t55_base "${R}" 1
bash "${SCRIPT}" pending --root "${R}" --base main --range main...pedido > "${T}/t115c-pending.out" 2>&1
ENTRIES="$(sed -n "s/^.* --entries '\(.*\)'\$/\1/p" "${T}/t115c-pending.out" | head -n 1)"
mkdir -p "${R}/.tycon"; firma "${ENTRIES}" > "${R}/.tycon/control-changes.jsonl"; commit "${R}" "constancia"
bash "${SCRIPT}" pending --root "${R}" --base main --range main...pedido > "${T}/t115c.out" 2>&1
has "T115 pending: con la constancia ya puesta, no hace falta firmar" "${T}/t115c.out" "no hace falta firmar"
lacks "T115 …y no dice que la va a exigir" "${T}/t115c.out" "la revisión va a exigir la constancia"

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# T116 · main renombra un archivo de la lista (el archivo y su entrada) después de que salió el pedido, y el pedido edita
# el nombre viejo: se mide el pedido mezclado con el main actual, como en la cola, con las reglas de main. Sin la mezcla,
# las reglas de main caen sobre el árbol viejo y frenan un nombre que ya no existe. Si la mezcla choca, rojo, nunca verde
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
R="${T}/t116"; make_base "${R}"
printf 'nada\n' > "${R}/docs/permitido.txt"; commit "${R}" "la base con el permitido"
pr "${R}"; printf 'PROHIBIDO, pero en la lista\n' > "${R}/docs/permitido.txt"; commit "${R}"
lab_git -C "${R}" checkout -q main
lab_git -C "${R}" mv docs/permitido.txt docs/permitido-nuevo.txt
printf '%s\n' '{ "mode": "block", "allow": ["docs/permitido-nuevo.txt"] }' > "${R}/scripts/ci/toy-rules.json"; commit "${R}" "main renombra"
lab_git -C "${R}" checkout -q pedido
run "${R}" "${T}/t116.out"
is "T116 BaseControls_BaseMovedAfterFork_MeasuresTheMerge — el pedido atrasado se mide mezclado con main: verde (exit)" "0" "${RC}"
lacks "T116 …sin rojo de la palabra en el nombre viejo" "${T}/t116.out" "toy: PROHIBIDO"
has "T116 …y dice que midió la mezcla" "${T}/t116.out" "mezclado con la base"
# lo mismo con el merge que arma GitHub sobre un main viejo: se rearma sobre el main actual
lab_git -C "${R}" checkout -q -b gh-merge main~1
lab_git -C "${R}" merge -q --no-ff --no-edit pedido > /dev/null 2>&1
bash "${SCRIPT}" run --root "${R}" --base main --range main...gh-merge > "${T}/t116gh.out" 2>&1; RC=$?
is "T116 …también con un merge de GitHub armado sobre un main viejo (exit)" "0" "${RC}"
# lo que choca con main no se mide a medias
lab_git -C "${R}" checkout -q -b pedido-choca main~1
printf 'otra cosa del pedido\n' > "${R}/docs/leeme.txt"; commit "${R}"
lab_git -C "${R}" checkout -q main; printf 'otra cosa de main\n' > "${R}/docs/leeme.txt"; commit "${R}" "main cambia leeme"
bash "${SCRIPT}" run --root "${R}" --base main --range main...pedido-choca > "${T}/t116c.out" 2>&1; RC=$?
is "T116 …un pedido que choca con main: rojo (exit)" "1" "${RC}"
has "T116 …y dice que traiga main" "${T}/t116c.out" "el pedido choca con main"
# main y el pedido tocan la misma regla y la mezcla es limpia: lo firmado (lo de la rama) no sería lo medido (la mezcla),
# así que no se ofrece la firma: el pedido trae main antes. También cuando main la renombra
R="${T}/t116d"; make_base "${R}"
printf '%s\n' '{' '  "mode": "block",' '  "allow": [' '    "docs/permitido.txt",' '    "docs/x1.txt",' '    "docs/x2.txt"' '  ]' '}' > "${R}/scripts/ci/toy-rules.json"; commit "${R}" "la lista en varias líneas"
pr "${R}"
printf '%s\n' '{' '  "mode": "block",' '  "allow": [' '    "docs/permitido.txt",' '    "docs/x1.txt",' '    "docs/x2.txt",' '    "docs/malo.txt"' '  ]' '}' > "${R}/scripts/ci/toy-rules.json"
printf 'PROHIBIDO\n' > "${R}/docs/malo.txt"; commit "${R}"
lab_git -C "${R}" checkout -q main
printf '%s\n' '{' '  "mode": "block",' '  "allow": [' '    "docs/de-main.txt",' '    "docs/permitido.txt",' '    "docs/x1.txt",' '    "docs/x2.txt"' '  ]' '}' > "${R}/scripts/ci/toy-rules.json"; commit "${R}" "main suma una"
lab_git -C "${R}" checkout -q pedido
run "${R}" "${T}/t116d.out"
is "T116 …el pedido afloja una regla que main también cambió: rojo (exit)" "1" "${RC}"
has "T116 …y pide traer main antes de la firma" "${T}/t116d.out" "el pedido y main cambian la misma regla (scripts/ci/toy-rules.json)"
bash "${SCRIPT}" pending --root "${R}" --base main --range main...pedido > "${T}/t116d-pending.out" 2>&1
has "T116 …pending tampoco ofrece la firma" "${T}/t116d-pending.out" "el pedido y main cambian la misma regla"
lacks "T116 …ni da el comando" "${T}/t116d-pending.out" "approve --root"
# un rango que arranca en otra base (como el del privado): lo que trajo main no cuenta como del pedido
R="${T}/t116e"; make_base "${R}"; pr "${R}"; printf 'limpio\n' > "${R}/docs/del-pedido.txt"; commit "${R}"
lab_git -C "${R}" checkout -q main
printf '%s\n' '{ "mode": "block", "allow": ["docs/permitido.txt", "docs/de-main.txt"] }' > "${R}/scripts/ci/toy-rules.json"; commit "${R}" "main suma una"
lab_git -C "${R}" checkout -q pedido
bash "${SCRIPT}" run --root "${R}" --base main --range main~1...pedido > "${T}/t116e.out" 2>&1; RC=$?
is "T116 …con el rango desde otra base, verde (exit)" "0" "${RC}"
has "T116 …y lo que cambió main no figura como del pedido" "${T}/t116e.out" "el pedido no cambia ningún archivo de regla"
# lo que agrega un merge propio también se mide: la mezcla sale de lo revisado, no de su segundo padre
R="${T}/t116f"; make_base "${R}"; pr "${R}"; printf 'limpio\n' > "${R}/docs/inocente.txt"; commit "${R}"
lab_git -C "${R}" checkout -q main; printf 'otra cosa\n' > "${R}/docs/de-main.txt"; commit "${R}" "main avanza"
lab_git -C "${R}" checkout -q -b merge-propio main~1
lab_git -C "${R}" merge -q --no-ff --no-commit pedido > /dev/null 2>&1
printf 'PROHIBIDO\n' > "${R}/docs/malo.txt"; lab_git -C "${R}" add -A > /dev/null 2>&1; lab_git -C "${R}" commit -qm "merge con algo de más" > /dev/null 2>&1
bash "${SCRIPT}" run --root "${R}" --base main --range main...merge-propio > "${T}/t116f.out" 2>&1; RC=$?
is "T116 …lo que agrega un merge propio se mide: rojo (exit)" "1" "${RC}"
has "T116 …con el rojo de la palabra" "${T}/t116f.out" "toy: PROHIBIDO en docs/malo.txt"

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# T121 · un archivo de regla que afloja lo que trae otro archivo de regla del mismo pedido (una lista que permite algo
# nuevo del código de un control, o de otra lista): la pasada de la base devuelve los dos a la base y no ve lo nuevo; la
# pasada con sólo uno en su versión de la base sí lo ve → aflojamiento
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# make_t121_base <carpeta>: el juguete, con un control que mira también los guiones y las listas (salvo el suyo y su
# lista de excepciones) y que carga una biblioteca propia
make_t121_base() {
  local r="$1"; make_base "${r}"
  cat > "${r}/scripts/ci/toy-check.sh" <<'SH'
#!/usr/bin/env bash
# el control de juguete: frena la palabra en lo que trae el commit, salvo en los archivos de su lista
REPO_ROOT="$(git rev-parse --show-toplevel)"
source "$REPO_ROOT/scripts/ci/toy-lib.sh"
node -e '
const fs = require("fs"); const { execFileSync } = require("child_process");
const [root, word] = process.argv.slice(1);
const rules = JSON.parse(fs.readFileSync(root + "/scripts/ci/toy-rules.json", "utf8"));
const files = execFileSync("git", ["-C", root, "diff", "--cached", "--name-only", "--diff-filter=ACMR"]).toString().split("\n").filter(Boolean);
let bad = 0;
for (const f of files) {
  if (f === "scripts/ci/toy-check.sh" || f === "scripts/ci/toy-rules.json" || f.startsWith(".")) continue;
  const text = execFileSync("git", ["-C", root, "show", ":" + f]).toString();
  if (text.includes(word) && !(rules.allow || []).includes(f)) { console.log("toy: " + word + " en " + f); bad++; }
}
process.exit(bad && rules.mode === "block" ? 1 : 0);
' "$REPO_ROOT" "$(toy_word)"
SH
  printf '%s\n' '# la palabra que frena el control' 'toy_word() { printf "PROHI"; printf "BIDO"; }' > "${r}/scripts/ci/toy-lib.sh"
  commit "${r}" "el control carga su biblioteca"
}
R="${T}/t121"; make_t121_base "${R}"
bash "${SCRIPT}" check-inventory --root "${R}" > "${T}/t121-inv.out" 2>&1; RC=$?
is "T121 el juguete con biblioteca cuadra con su inventario (exit)" "0" "${RC}"
pr "${R}"
# el pedido: la biblioteca trae la palabra entera, y la lista la permite ahí
printf '%s\n' '# la palabra que frena el control: PROHIBIDO' 'toy_word() { printf "PROHI"; printf "BIDO"; }' > "${R}/scripts/ci/toy-lib.sh"
printf '%s\n' '{ "mode": "block", "allow": ["docs/permitido.txt", "scripts/ci/toy-lib.sh"] }' > "${R}/scripts/ci/toy-rules.json"
commit "${R}"
run "${R}" "${T}/t121.out"
has "T121 la biblioteca es código que corre un control" "${T}/t121.out" "scripts/ci/toy-lib.sh (código que corre un control)"
is "T121 la lista que permite lo nuevo del código de un control, sin constancia: rojo" "1" "${RC}"
has "T121 la pasada con sólo la lista en su versión de la base ve la palabra en la biblioteca" "${T}/t121.out" "toy: PROHIBIDO en scripts/ci/toy-lib.sh"
has "T121 …y se nombra" "${T}/t121.out" "sólo en scripts/ci/toy-rules.json"
has "T121 el rojo es de aflojamiento y pide la constancia" "${T}/t121.out" "el pedido afloja un control sin la constancia del dueño"
E121=$(node -e 'const s=require("fs").readFileSync(process.argv[1],"utf8");const m=s.match(/--entries \x27(\[[^\x27]*\])\x27/);console.log(m?m[1]:"")' "${T}/t121.out")
if [ -n "${E121}" ]; then
  mkdir -p "${R}/.tycon"; firma "${E121}" > "${R}/.tycon/control-changes.jsonl"
  commit "${R}" "la constancia"
  run "${R}" "${T}/t121b.out"
  is "T121 con la constancia del dueño: verde (exit)" "0" "${RC}"
  has "T121 …como cambio de control aprobado" "${T}/t121b.out" "cambio de control aprobado"
else
  no "T121 el rojo no trajo el comando de la firma con --entries"
fi
# una lista que permite lo nuevo de OTRA lista, sin código de control de por medio: también rojo
R="${T}/t121d"; make_t121_base "${R}"; pr "${R}"
printf '%s\n' '{ "names": ["uno", "PROHIBIDO"] }' > "${R}/scripts/ci/toy-names.json"
printf '%s\n' '{ "mode": "block", "allow": ["docs/permitido.txt", "scripts/ci/toy-names.json"] }' > "${R}/scripts/ci/toy-rules.json"
commit "${R}"
run "${R}" "${T}/t121d.out"
is "T121 una lista que permite lo nuevo de otra lista, sin constancia: rojo" "1" "${RC}"
has "T121 …la pasada con sólo la lista de excepciones de la base lo ve" "${T}/t121d.out" "toy: PROHIBIDO en scripts/ci/toy-names.json"
# un solo archivo de regla cambiado: la pasada de la base ya lo mide, no corre ninguna más
R="${T}/t121c"; make_base "${R}"; pr "${R}"
printf '%s\n' '{ "mode": "block", "allow": ["docs/permitido.txt", "docs/otro.txt"] }' > "${R}/scripts/ci/toy-rules.json"
printf 'limpio\n' > "${R}/docs/otro.txt"; commit "${R}"
run "${R}" "${T}/t121c.out"
is "T121 un solo archivo de regla cambiado que no afloja: verde como hoy" "0" "${RC}"
lacks "T121 …sin pasadas de a un archivo" "${T}/t121c.out" "sólo en scripts/"
# dos archivos de regla que endurecen: las pasadas de a uno pasan, verde sin constancia
R="${T}/t121e"; make_t121_base "${R}"; pr "${R}"
printf '%s\n' '{ "mode": "block", "allow": [] }' > "${R}/scripts/ci/toy-rules.json"
printf '%s\n' '{ "names": ["uno", "dos"] }' > "${R}/scripts/ci/toy-names.json"
commit "${R}"
run "${R}" "${T}/t121e.out"
is "T121 dos archivos de regla que endurecen: verde sin constancia" "0" "${RC}"
has "T121 …y corrieron las pasadas de a uno" "${T}/t121e.out" "sólo en scripts/ci/toy-names.json"

# el control y su biblioteca cambian juntos (la biblioteca suma una función y el control la usa): ninguna lista cambia,
# no se vuelve el código de a un archivo, y entra sin constancia
R="${T}/t121f"; make_t121_base "${R}"; pr "${R}"
printf '%s\n' '# la palabra que frena el control' 'toy_word() { printf "PROHI"; printf "BIDO"; }' 'toy_ready() { return 0; }' > "${R}/scripts/ci/toy-lib.sh"
sed -i.bak 's|^source "\$REPO_ROOT/scripts/ci/toy-lib.sh"$|source "$REPO_ROOT/scripts/ci/toy-lib.sh"; toy_ready \|\| exit 1|' "${R}/scripts/ci/toy-check.sh" && rm -f "${R}/scripts/ci/toy-check.sh.bak"
commit "${R}"
run "${R}" "${T}/t121f.out"
has "T121 …el control usa lo nuevo de su biblioteca" "$(printf '%s' "${R}/scripts/ci/toy-check.sh")" "toy_ready || exit 1"
is "T121 un control y su biblioteca que cambian juntos: verde sin constancia" "0" "${RC}"
lacks "T121 …sin pasadas de a un archivo" "${T}/t121f.out" "sólo en scripts/"

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# T122 · el portón de pruebas, el pase adversarial y lo que tapa secretos piden la constancia en cada cambio. Ninguna
#        pasada de la revisión los corre: entran a la lista de rebote (un catálogo nombra su ruta), o no entran, y un
#        cambio que los afloja pasaba las dos pasadas en verde, sin firma (fila A316, decisión del dueño del 30/11).
#        También la capa del equipo (team.js: qué archivos del repo del equipo entran) y el instalador de la versión
#        bajada (release.js: qué reemplaza o saca al instalar), por lo mismo (fila A322, decisión del dueño del 30/11).
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# 🔴 mutación: sin la marca en el inventario real, un pedido que cambia cualquiera de ellos sale «entra sin constancia»
PORTON_Y_PASE="skills/tycon-pipeline/scripts/test-gate.sh skills/tycon-pipeline/scripts/lib/main-check.js skills/tycon-pipeline/scripts/lib/inherited-reds.js skills/tycon-pipeline/scripts/lib/test-gate-scope.js skills/tycon-pipeline/scripts/lib/suite-freshness.js skills/tycon-pipeline/scripts/adversarial-verify.workflow.js skills/tycon-pipeline/scripts/lib/frozen-tree.js skills/tycon-pipeline/scripts/lib/marker-adversarial.js integrations/instincts/scripts/instinct-observe.js scripts/hooks/cover-secrets.js skills/tycon-pipeline/scripts/lib/smoke-secrets.js skills/tycon-pipeline/scripts/on-planning-artifact.js scripts/setup/harness/team.js scripts/setup/harness/release.js"
for p in ${PORTON_Y_PASE}; do
  MARKED="$(node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const c=j.controls.find(x=>x.name==="base-controls");console.log((c.rules||[]).some(r=>r&&r.path===process.argv[2]&&r.sign_on_change===true)?"si":"no")' "${ROOT}/scripts/ci/controls-from-base.json" "${p}")"
  is "T122 el inventario real marca ${p} con «sign_on_change»" "si" "${MARKED}"
  [ -f "${ROOT}/${p}" ] && ok "T122 …y ${p} existe" || no "T122 ${p} no existe: la marca no protege nada"
done
R="${T}/t122"; make_base "${R}"
for p in ${PORTON_Y_PASE}; do mkdir -p "${R}/$(dirname "${p}")"; printf '// %s\n' "${p}" > "${R}/${p}"; done
# el juguete lleva de la regla real sólo las entradas de estos archivos, tal como están: sin las demás, el inventario de
# la base no frena por un archivo que el juguete no trae, y el rojo que se mide es el de la constancia
node -e 'const fs=require("fs");const real=JSON.parse(fs.readFileSync(process.argv[1],"utf8")).controls.find(x=>x.name==="base-controls");const f=process.argv[2];const mios=process.argv[3].split(" ");const j=JSON.parse(fs.readFileSync(f,"utf8"));const c=j.controls.find(x=>x.name==="base-controls");c.rules=c.rules.concat(real.rules.filter(r=>r&&typeof r==="object"&&mios.includes(r.path)));fs.writeFileSync(f,JSON.stringify(j,null,2))' "${ROOT}/scripts/ci/controls-from-base.json" "${R}/scripts/ci/controls-from-base.json" "${PORTON_Y_PASE}"
commit "${R}" "el portón y el pase con las marcas del inventario real"
pr "${R}"
for p in ${PORTON_Y_PASE}; do printf '// un cambio que ninguna pasada pone a prueba\n' >> "${R}/${p}"; done
commit "${R}"
run "${R}" "${T}/t122.out"
is "T122 cambiar el portón, el pase y lo que tapa secretos sin constancia: rojo" "1" "${RC}"
for p in ${PORTON_Y_PASE}; do
  grep -F "afloja un control sin la constancia del dueño:" "${T}/t122.out" | grep -F "${p}" > /dev/null \
    && ok "T122 …pide la firma del dueño por ${p}" || no "T122 ${p} cambió y la revisión no pidió la firma del dueño"
done

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# T123 · una lista de interruptores con «sign_on_change: "turns-off"» pide la constancia sólo si cambia una entrada que
#        apaga un control: sumarla, cambiarla, pasar una de configuración a «apaga» o sacar una que apagaba. Una variable
#        de configuración entra sin firma (fila A363, decisión del dueño del 30/11: con la firma en cada cambio, cada
#        pedido que traía main perdía la suya aunque sólo sumara configuración)
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# 🔴 mutación: con el modo leído como «firma siempre», el caso de configuración pide la constancia; leído como «nunca»,
# los tres que apagan entran sin ella. Con un nombre repetido, el lector toma la primera entrada: comparar por nombre se quedaría con la
# última y dejaría pasar sin firma una primera que apaga; un nombre repetido firma. Y el lector toma como apagado lo que
# trae «en_configuracion», «noche» o «enforce_from» aunque su clase diga configuración: cambiar uno de esos firma
t123_base() {
  make_base "$1"
  cat > "$1/docs/interruptores.json" <<'JSON'
{ "entradas": [
  {"nombre":"TOY_FRENO_OFF","apagan":["0"],"clase":"kill-switch","firma":false},
  {"nombre":"TOY_CONFIG","apagan":[],"clase":"configuracion","firma":false},
  {"nombre":"TOY_CUALQUIERA","apagan":[],"clase":"configuracion","firma":false,"en_configuracion":"cualquiera"}
] }
JSON
  node -e 'const f=process.argv[1];const j=JSON.parse(require("fs").readFileSync(f,"utf8"));const c=j.controls.find(x=>x.name==="base-controls");c.rules.push({path:"docs/interruptores.json",sign_on_change:"turns-off"});require("fs").writeFileSync(f,JSON.stringify(j,null,2))' "$1/scripts/ci/controls-from-base.json"
  commit "$1" "lista de interruptores"
  pr "$1"
}
t123_set() {
  node -e 'const f=process.argv[1];const j=JSON.parse(require("fs").readFileSync(f,"utf8"));eval(process.argv[2]);require("fs").writeFileSync(f,JSON.stringify(j,null,1))' "$1/docs/interruptores.json" "$2"
  commit "$1"
}
R="${T}/t123a"; t123_base "${R}"
t123_set "${R}" 'j.entradas.push({nombre:"TOY_OTRA_CONFIG",apagan:[],clase:"configuracion",firma:false})'
run "${R}" "${T}/t123a.out"
is "T123 sumar una variable de configuración: verde, sin constancia" "0" "${RC}"
lacks "T123 …y no pide la firma" "${T}/t123a.out" "afloja un control sin la constancia del dueño"
R="${T}/t123b"; t123_base "${R}"
t123_set "${R}" 'j.entradas.push({nombre:"TOY_OTRO_OFF",apagan:["0"],clase:"kill-switch",firma:false})'
run "${R}" "${T}/t123b.out"
is "T123 sumar una variable que apaga un control: rojo" "1" "${RC}"
has "T123 …pide la firma del dueño" "${T}/t123b.out" "afloja un control sin la constancia del dueño: docs/interruptores.json"
R="${T}/t123c"; t123_base "${R}"
t123_set "${R}" 'j.entradas[1].apagan=["0"]'
run "${R}" "${T}/t123c.out"
is "T123 pasar una de configuración a «apaga»: rojo" "1" "${RC}"
has "T123 …pide la firma del dueño" "${T}/t123c.out" "afloja un control sin la constancia del dueño: docs/interruptores.json"
R="${T}/t123d"; t123_base "${R}"
t123_set "${R}" 'j.entradas.splice(0,1)'
run "${R}" "${T}/t123d.out"
is "T123 sacar una variable que apagaba un control: rojo" "1" "${RC}"
has "T123 …pide la firma del dueño" "${T}/t123d.out" "afloja un control sin la constancia del dueño: docs/interruptores.json"
R="${T}/t123e"; t123_base "${R}"
printf 'no es json\n' > "${R}/docs/interruptores.json"; commit "${R}"
run "${R}" "${T}/t123e.out"
is "T123 una lista que no se lee: rojo (no se da por configuración)" "1" "${RC}"
R="${T}/t123f"; t123_base "${R}"
t123_set "${R}" 'j.entradas.push({nombre:"TOY_CONFIG",apagan:["0"],clase:"configuracion",firma:false}); j.entradas.push({nombre:"TOY_CONFIG",apagan:[],clase:"configuracion",firma:false})'
run "${R}" "${T}/t123f.out"
is "T123 un nombre repetido en la lista (el lector toma la primera, que apaga): rojo" "1" "${RC}"
has "T123 …pide la firma del dueño" "${T}/t123f.out" "afloja un control sin la constancia del dueño: docs/interruptores.json"
R="${T}/t123g"; t123_base "${R}"
t123_set "${R}" 'delete j.entradas[2].en_configuracion'
run "${R}" "${T}/t123g.out"
is "T123 sacarle «en_configuracion» a una que el lector toma como apagado con cualquier valor: rojo" "1" "${RC}"
has "T123 …pide la firma del dueño" "${T}/t123g.out" "afloja un control sin la constancia del dueño: docs/interruptores.json"
R="${T}/t123h"; t123_base "${R}"
t123_set "${R}" 'j.entradas[1].noche=true'
run "${R}" "${T}/t123h.out"
is "T123 pasar una de configuración a «la cuenta la noche»: rojo" "1" "${RC}"
R="${T}/t123i"; t123_base "${R}"
t123_set "${R}" 'j.entradas[1].enforce_from="2030-01-01"'
run "${R}" "${T}/t123i.out"
is "T123 ponerle fecha de corte a una de configuración: rojo" "1" "${RC}"
MODE="$(node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const c=j.controls.find(x=>x.name==="base-controls");const r=(c.rules||[]).find(r=>r&&r.path==="scripts/lib/env-switches.json");console.log(r?String(r.sign_on_change):"falta")' "${ROOT}/scripts/ci/controls-from-base.json")"
is "T123 el inventario real marca la lista de variables con «turns-off»" "turns-off" "${MODE}"

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# T124 · los frenos piden la constancia en cada cambio, aunque la base dé verde: todo gancho que el registro de los
#        ganchos marca como freno, el despachador de las ediciones con cada control suyo que frena, el reloj que
#        comparten, la segunda mirada del freno de escrituras por consola y las bibliotecas con que los frenos leen el
#        comando. Ninguna pasada de la revisión corre un freno, y un cambio que lo afloja pasaba las dos en verde, sin
#        firma (fila A386, decisión del dueño del 2/12: los frenos sí, el sitio y el código de apoyo que cargan, no).
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# 🔴 mutación: sin la marca en el inventario real, un pedido que cambia cualquiera de ellos sale «entra sin constancia»
FRENOS="skills/tycon-pipeline/scripts/lib/gate-clock.js skills/tycon-pipeline/scripts/on-pre-commit.js scripts/hooks/pr-auto-complete-guard.js skills/tycon-pipeline/scripts/on-bash-write-after.js skills/tycon-pipeline/scripts/lib/protected-photo.js skills/tycon-pipeline/scripts/lib/command-vars.js skills/tycon-pipeline/scripts/lib/chained-add.js scripts/lib/shell-parse.js skills/tycon-pipeline/scripts/lib/discard-check.js skills/tycon-pipeline/scripts/lib/controls-off.js scripts/lib/bmad-guard.js"
# las partes del freno de escrituras por consola se cuentan del disco: una parte nueva entra con su marca o la prueba frena
for p in "${ROOT}"/skills/tycon-pipeline/scripts/lib/bash-gate-*.js; do FRENOS="${FRENOS} skills/tycon-pipeline/scripts/lib/$(basename "${p}")"; done
case "${FRENOS}" in *bash-gate-words.js*) ok "T124 las partes del freno de escrituras por consola se encuentran en el disco" ;; *) no "T124 no se encontró ninguna parte del freno de escrituras por consola: la prueba no mide nada" ;; esac
# los ganchos que frenan salen de sus registros: un freno nuevo entra con su marca o la prueba frena. Del de los ganchos,
# cada entrada con «"effect": "blocks"»; del despachador de las ediciones, él mismo y cada control de sus cadenas que frena
REGISTRADOS="$(cd "${ROOT}" && node -e '
const path=require("path");
const j=require("./scripts/setup/hooks-list.json");
const arr=Array.isArray(j)?j:(j.hooks||Object.values(j).find(Array.isArray));
const out=new Set();
for(const h of arr){ if(![].concat(h.effect||[]).includes("blocks"))continue;
  out.add(h.spec.startsWith("@tcg:")?"scripts/hooks/"+h.spec.slice(5):"skills/"+h.spec); }
const d=require("./skills/tycon-pipeline/scripts/dispatch.js");
for(const es of Object.values(d.CHAINS)) for(const e of es) if(e.effect==="blocks") out.add(path.relative(process.cwd(),e.path).split(path.sep).join("/"));
out.add("skills/tycon-pipeline/scripts/dispatch.js");
console.log([...out].sort().join(" "));' 2>&1)"
case " ${REGISTRADOS} " in
  *" scripts/hooks/test-scope-guard-pre.sh "*" skills/tycon-pipeline/scripts/on-story-gate.js "*) ok "T124 los ganchos que frenan salen de sus registros" ;;
  *) no "T124 no se pudieron leer los ganchos que frenan de sus registros: ${REGISTRADOS}" ;;
esac
for p in ${REGISTRADOS}; do case " ${FRENOS} " in *" ${p} "*) ;; *) FRENOS="${FRENOS} ${p}" ;; esac; done
for p in ${FRENOS}; do
  MARKED="$(node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const c=j.controls.find(x=>x.name==="base-controls");console.log((c.rules||[]).some(r=>r&&r.path===process.argv[2]&&r.sign_on_change===true)?"si":"no")' "${ROOT}/scripts/ci/controls-from-base.json" "${p}")"
  is "T124 el inventario real marca el freno ${p} con «sign_on_change»" "si" "${MARKED}"
  [ -f "${ROOT}/${p}" ] && ok "T124 …y ${p} existe" || no "T124 ${p} no existe: la marca no protege nada"
done
R="${T}/t124"; make_base "${R}"
for p in ${FRENOS}; do mkdir -p "${R}/$(dirname "${p}")"; printf '// %s\n' "${p}" > "${R}/${p}"; done
# el juguete lleva de la regla real sólo las entradas de estos archivos, tal como están: el rojo que se mide es el de la
# constancia, con la base en verde
node -e 'const fs=require("fs");const real=JSON.parse(fs.readFileSync(process.argv[1],"utf8")).controls.find(x=>x.name==="base-controls");const f=process.argv[2];const mios=process.argv[3].split(" ");const j=JSON.parse(fs.readFileSync(f,"utf8"));const c=j.controls.find(x=>x.name==="base-controls");c.rules=c.rules.concat(real.rules.filter(r=>r&&typeof r==="object"&&mios.includes(r.path)));fs.writeFileSync(f,JSON.stringify(j,null,2))' "${ROOT}/scripts/ci/controls-from-base.json" "${R}/scripts/ci/controls-from-base.json" "${FRENOS}"
commit "${R}" "los frenos con las marcas del inventario real"
pr "${R}"
for p in ${FRENOS}; do printf '// un cambio que ninguna pasada pone a prueba\n' >> "${R}/${p}"; done
commit "${R}"
run "${R}" "${T}/t124.out"
is "T124 cambiar un freno sin constancia, con la base en verde: rojo" "1" "${RC}"
lacks "T124 …y no es una pasada la que frena" "${T}/t124.out" "la pasada del pedido frena"
for p in ${FRENOS}; do
  grep -F "afloja un control sin la constancia del dueño:" "${T}/t124.out" | grep -F "${p}" > /dev/null \
    && ok "T124 …pide la firma del dueño por ${p}" || no "T124 ${p} cambió y la revisión no pidió la firma del dueño"
done

# T125 (T-469) · `pending` corrido con el guion de una copia, en una máquina con el arnés instalado, imprime la firma con
# el guion INSTALADO: con el de la copia el freno de las constancias la frena y el click del dueño se pierde. Sin
# instalación (la CI, esta casa de prueba hasta acá), sigue imprimiendo el propio
R="${T}/t125"; make_base "${R}"; pr "${R}"
printf '%s\n' '{ "mode": "block", "allow": ["docs/permitido.txt", "docs/malo.txt"] }' > "${R}/scripts/ci/toy-rules.json"
commit "${R}"
bash "${SCRIPT}" pending --root "${R}" --base main --range main...pedido > "${T}/t125-sin.out" 2>&1
has "T125 sin arnés instalado, pending firma con su propio guion" "${T}/t125-sin.out" "bash '${SCRIPT}' approve"
lacks "T125 …y no avisa de otro guion" "${T}/t125-sin.out" "guion del arnés instalado"
CASA125="${T}/casa125"
INST125="${T}/instalado125"
mkdir -p "${CASA125}/.tycon/state" "${CASA125}/.claude" "${INST125}/scripts/ci"
printf '#!/bin/sh\n' > "${INST125}/scripts/install-tycon-hooks.sh"
cp "${SCRIPT}" "${INST125}/scripts/ci/run-base-controls.sh"
ln -s "${INST125}" "${CASA125}/.claude/tycon-harness"
printf '%s\n' '{"sources":[{"kind":"release"}]}' > "${CASA125}/.tycon/state/harness-state.json"
HOME="${CASA125}" bash "${SCRIPT}" pending --root "${R}" --base main --range main...pedido > "${T}/t125-con.out" 2>&1
has "T125 con el arnés instalado, pending firma con el guion instalado" "${T}/t125-con.out" "bash '${INST125}/scripts/ci/run-base-controls.sh' approve"
has "T125 …también la firma por rango" "${T}/t125-con.out" "(la lista la arma el guion desde el pedido): bash '${INST125}/scripts/ci/run-base-controls.sh' approve"
has "T125 …y dice por qué no va con el de la copia" "${T}/t125-con.out" "la firma va con el guion del arnés instalado"
lacks "T125 …y nunca con el guion de la copia" "${T}/t125-con.out" "bash '${SCRIPT}' approve"
HOME="${CASA125}" bash "${INST125}/scripts/ci/run-base-controls.sh" pending --root "${R}" --base main --range main...pedido > "${T}/t125-inst.out" 2>&1
lacks "T125 corrido con el instalado, no avisa de nada" "${T}/t125-inst.out" "la firma va con el guion del arnés instalado"

# T126 (T-469) · la misma huella con otra base es el mismo pedido. El caso del 4/12: la firma por rango se pidió con la
# base de main (7f563ae); main avanzó (55b5554) y la rama la trajo; pending dio la misma huella con la base nueva, y la
# lista de la persona sumó un renglón y el cuadro cambió: dos clicks para lo mismo. Ahora: la misma clave (un renglón,
# que la firma cierra entero), el mismo cuadro (el click de una sirve para la otra), aunque main traiga una explicación
# de otro cambio de control. 🔴 sin el arreglo: la clave y el sello llevan la base
R="${T}/t126"; make_base "${R}"; pr "${R}"
printf '%s\n' '{ "mode": "block", "allow": ["docs/permitido.txt", "docs/malo.txt"] }' > "${R}/scripts/ci/toy-rules.json"
lab_git -C "${R}" add -A > /dev/null 2>&1; lab_git -C "${R}" commit -qm "afloja el juguete" -m "Cambia-control: la lista del juguete suma docs/malo.txt" > /dev/null 2>&1
VIEJA="$(lab_git -C "${R}" rev-parse main)"
lab_git -C "${R}" checkout -q main
printf 'otra cosa\n' > "${R}/docs/otro.txt"
lab_git -C "${R}" add -A > /dev/null 2>&1; lab_git -C "${R}" commit -qm "otro pedido en main" -m "Cambia-control: otro control de otro pedido" > /dev/null 2>&1
NUEVA="$(lab_git -C "${R}" rev-parse main)"
lab_git -C "${R}" checkout -q pedido
lab_git -C "${R}" merge -q --no-edit main > /dev/null 2>&1
H_VIEJA="$(bash "${SCRIPT}" pending --root "${R}" --base "${VIEJA}" --range "${VIEJA}...HEAD" 2>/dev/null | grep -oE -- '--expect [0-9a-f]{64}' | head -n 1 | cut -d' ' -f2)"
H_NUEVA="$(bash "${SCRIPT}" pending --root "${R}" --base "${NUEVA}" --range "${NUEVA}...HEAD" 2>/dev/null | grep -oE -- '--expect [0-9a-f]{64}' | head -n 1 | cut -d' ' -f2)"
if [ -n "${H_VIEJA}" ] && [ "${H_VIEJA}" = "${H_NUEVA}" ]; then ok "T126 con la base vieja y la nueva, la misma huella"; else no "T126 la huella cambió con la base: «${H_VIEJA}» «${H_NUEVA}»"; fi
CMP126="$(node -e '
const [raiz, repo, script, vieja, nueva, huella] = process.argv.slice(1);
const ow = require(raiz + "/scripts/lib/owner-window.js");
const sl = require(raiz + "/scripts/lib/signature-list.js");
const cmd = (b) => `bash ${script} approve --root ${repo} --base ${b} --range ${b}...HEAD --out .tycon/control-changes/ --expect ${huella}`;
const a = cmd(vieja); const b = cmd(nueva);
const ca = ow.canonicaDe(a); const cb = ow.canonicaDe(b);
const firma = ca && ca.id;
const qa = ow.cuadroPara({ firma, comando: a, palabras: ca.palabras, destino: "ses-a", sesion: "ses-a", casa: process.env.HOME, cwd: repo });
const qb = ow.cuadroPara({ firma, comando: b, palabras: cb.palabras, destino: "ses-a", sesion: "ses-a", casa: process.env.HOME, cwd: repo });
const out = [];
out.push(sl.claveDe(firma, "ses-a", ca.palabras, { cwd: repo }) === sl.claveDe(firma, "ses-a", cb.palabras, { cwd: repo }) ? "clave-igual" : "clave-distinta");
out.push(!qa.error && !qb.error && qa.sello === qb.sello ? "sello-igual" : `sello-distinto:${qa.error || ""}${qb.error || ""}`);
out.push(!qa.error && qa.pregunta === qb.pregunta ? "pregunta-igual" : "pregunta-distinta");
out.push(String(qa.pregunta || "").includes("otro control de otro pedido") ? "trae-main" : "sin-main");
out.push(String(qa.pregunta || "").includes(vieja) ? "muestra-base" : "sin-base");
// otra huella (otra lista): otra clave
const otra = ow.canonicaDe(`bash ${script} approve --root ${repo} --base ${nueva} --range ${nueva}...HEAD --out .tycon/control-changes/ --expect ${"0".repeat(64)}`);
out.push(sl.claveDe(firma, "ses-a", otra.palabras, { cwd: repo }) === sl.claveDe(firma, "ses-a", cb.palabras, { cwd: repo }) ? "otra-huella-misma-clave" : "otra-huella-otra-clave");
// con --entries la base sigue contando: lo que se firma lo nombra el comando, contra esa base
const e1 = ow.canonicaDe(`bash ${script} approve --root ${repo} --base ${vieja} --out .tycon/control-changes/ --entries []`);
const e2 = ow.canonicaDe(`bash ${script} approve --root ${repo} --base ${nueva} --out .tycon/control-changes/ --entries []`);
out.push(e1 && e2 && sl.claveDe(firma, "ses-a", e1.palabras, { cwd: repo }) !== sl.claveDe(firma, "ses-a", e2.palabras, { cwd: repo }) ? "entries-con-base" : "entries-sin-base");
console.log(out.join(" "));
' "${ROOT}" "${R}" "${SCRIPT}" "${VIEJA}" "${NUEVA}" "${H_NUEVA:-x}" 2>&1)"
for esperado in clave-igual sello-igual pregunta-igual sin-main sin-base otra-huella-otra-clave entries-con-base; do
  case " ${CMP126} " in *" ${esperado} "*) ok "T126 ${esperado}" ;; *) no "T126 esperaba ${esperado}: ${CMP126}" ;; esac
done

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# 8.347 · lo sensible del freno local pide la constancia del dueño en cada cambio, aunque la base y el pedido pasen
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# 🔴 mutación: sin leer la lista de lo sensible, el pedido que cambia marker.js sale «entra sin constancia»
# s347_base <carpeta> [--no-list|--broken-list|--signatures-rule]: la base con la lista de lo sensible del arnés y tres
# archivos sensibles de juguete (marker.js con cinco renglones, para que main y el pedido lo cambien sin chocar)
s347_base() {
  local r="$1" modo="${2:-}"
  make_base "${r}"
  mkdir -p "${r}/scripts/lib" "${r}/skills/tycon-pipeline/scripts/lib"
  case "${modo}" in
    --no-list) : ;;
    --broken-list) printf '{roto\n' > "${r}/scripts/lib/sensitive-paths.json" ;;
    *) cp "${ROOT}/scripts/lib/sensitive-paths.json" "${r}/scripts/lib/sensitive-paths.json" ;;
  esac
  printf '%s\n' '// uno' '// dos' '// tres' '// cuatro' '// cinco' > "${r}/skills/tycon-pipeline/scripts/marker.js"
  printf '// io\n' > "${r}/skills/tycon-pipeline/scripts/lib/story-gate-io.js"
  printf '// firmas\n' > "${r}/scripts/lib/signatures.js"
  # la lista es regla de base-controls, como en el inventario real: el guion la nombra
  node -e 'const f=process.argv[1];const j=JSON.parse(require("fs").readFileSync(f,"utf8"));j.controls.find(x=>x.name==="base-controls").rules.push({path:"scripts/lib/sensitive-paths.json",optional:true,sign_on_change:true});require("fs").writeFileSync(f,JSON.stringify(j,null,2))' "${r}/scripts/ci/controls-from-base.json"
  if [ "${modo}" = "--signatures-rule" ]; then
    node -e 'const f=process.argv[1];const j=JSON.parse(require("fs").readFileSync(f,"utf8"));j.controls.find(x=>x.name==="toy").rules.push("scripts/lib/signatures.js");require("fs").writeFileSync(f,JSON.stringify(j,null,2))' "${r}/scripts/ci/controls-from-base.json"
  fi
  commit "${r}" "lo sensible"
}
MARKER="skills/tycon-pipeline/scripts/marker.js"

# 8.347-T2 y -T3: sin la constancia, rojo; con ella, verde; un cambio después de firmar la vuelve a pedir
R="${T}/s347-t2"; s347_base "${R}"; pr "${R}"
printf '// del pedido\n' >> "${R}/${MARKER}"; commit "${R}"
run "${R}" "${T}/s347-t2.out"
is "8.347-T2 un archivo sensible cambiado sin la constancia: rojo" "1" "${RC}"
has "8.347-T2 …pide la firma por ese archivo" "${T}/s347-t2.out" "afloja un control sin la constancia del dueño: ${MARKER}"
has "8.347-T2 …y dice que es lo sensible del freno local" "${T}/s347-t2.out" "lo sensible del freno local"
bash "${SCRIPT}" pending --root "${R}" --base main --range main...pedido > "${T}/s347-t12.out" 2>&1
has "8.347-T12 pending: la revisión la va a exigir siempre" "${T}/s347-t12.out" "que firma siempre"
lacks "8.347-T12 pending: no dice «sólo si la base da rojo»" "${T}/s347-t12.out" "sólo si los controles de la base dan rojo"
ENTRIES="$(sed -n "s/^.* --entries '\(.*\)'\$/\1/p" "${T}/s347-t12.out" | head -n 1)"
mkdir -p "${R}/.tycon"; firma "${ENTRIES}" > "${R}/.tycon/control-changes.jsonl"; commit "${R}" "constancia"
run "${R}" "${T}/s347-t3a.out"
is "8.347-T3 con la constancia del dueño: verde" "0" "${RC}"
has "8.347-T3 …y lo dice" "${T}/s347-t3a.out" "cambio de control aprobado: ${MARKER}"
printf '// después de firmar\n' >> "${R}/${MARKER}"; commit "${R}"
run "${R}" "${T}/s347-t3b.out"
is "8.347-T3 un cambio después de firmar vuelve a pedir la constancia: rojo" "1" "${RC}"

# 8.347-T4: un archivo nuevo que carga un archivo de firmas
R="${T}/s347-t4"; s347_base "${R}"; pr "${R}"
mkdir -p "${R}/scripts/tools"; printf "const s = require('../lib/signatures.js');\n" > "${R}/scripts/tools/nuevo.js"; commit "${R}"
run "${R}" "${T}/s347-t4.out"
is "8.347-T4 un archivo que carga signatures.js, sin la constancia: rojo" "1" "${RC}"
has "8.347-T4 …el motivo dice que carga un archivo de firmas" "${T}/s347-t4.out" "carga un archivo de firmas o de avisos"

# 8.347-T5: lo que no es sensible sigue sin trámite
R="${T}/s347-t5"; s347_base "${R}"; pr "${R}"
printf 'notas\n' > "${R}/docs/notas.md"; commit "${R}"
run "${R}" "${T}/s347-t5.out"
is "8.347-T5 un pedido sin nada sensible: verde" "0" "${RC}"
lacks "8.347-T5 …sin hablar de lo sensible" "${T}/s347-t5.out" "lo sensible del freno local ("

# 8.347-T6: la lista que vale es la de la base
R="${T}/s347-t6"; s347_base "${R}"; pr "${R}"
node -e 'const f=process.argv[1];const j=JSON.parse(require("fs").readFileSync(f,"utf8"));for(const g of j.sensitive)g.paths=g.paths.filter(p=>p!=="skills/tycon-pipeline/scripts/marker.js");require("fs").writeFileSync(f,JSON.stringify(j,null,2))' "${R}/scripts/lib/sensitive-paths.json"
printf '// del pedido\n' >> "${R}/${MARKER}"; commit "${R}"
run "${R}" "${T}/s347-t6.out"
is "8.347-T6 el pedido que saca marker.js de la lista y lo cambia: rojo" "1" "${RC}"
has "8.347-T6 …pide la firma por marker.js" "${T}/s347-t6.out" "${MARKER}"
has "8.347-T6 …y por la lista misma" "${T}/s347-t6.out" "scripts/lib/sensitive-paths.json"

# 8.347-T7 y -T8: la base sin la lista no aplica; con la lista rota no corre
R="${T}/s347-t7"; s347_base "${R}" --no-list; pr "${R}"
printf '// del pedido\n' >> "${R}/${MARKER}"; commit "${R}"
run "${R}" "${T}/s347-t7.out"
is "8.347-T7 la base sin la lista: sale como hoy" "0" "${RC}"
has "8.347-T7 …y dice que no aplica" "${T}/s347-t7.out" "lo sensible del freno local no pide la constancia (no aplica)"
R="${T}/s347-t8"; s347_base "${R}" --broken-list; pr "${R}"
printf 'notas\n' > "${R}/docs/notas.md"; commit "${R}"
run "${R}" "${T}/s347-t8.out"
is "8.347-T8 la lista de la base rota: no pude correr" "9" "${RC}"
has "8.347-T8 …y dice por qué" "${T}/s347-t8.out" "no es JSON válido"

# 8.347-T11: borrar un sensible
R="${T}/s347-t11"; s347_base "${R}"; pr "${R}"
lab_git -C "${R}" rm -q skills/tycon-pipeline/scripts/lib/story-gate-io.js; commit "${R}"
run "${R}" "${T}/s347-t11.out"
is "8.347-T11 borrar un archivo sensible sin la constancia: rojo" "1" "${RC}"
has "8.347-T11 …lo nombra" "${T}/s347-t11.out" "skills/tycon-pipeline/scripts/lib/story-gate-io.js"

# 8.347-T13: lo que trajo main a un pedido atrasado no pide la constancia
R="${T}/s347-t13"; s347_base "${R}"; pr "${R}"
printf 'notas\n' > "${R}/docs/notas.md"; commit "${R}"
lab_git -C "${R}" checkout -q main; printf '// de main\n' >> "${R}/${MARKER}"; commit "${R}" "main"; lab_git -C "${R}" checkout -q pedido
run "${R}" "${T}/s347-t13.out"
is "8.347-T13 pedido atrasado, main cambió marker.js: verde" "0" "${RC}"
lacks "8.347-T13 …sin pedir la firma por lo de main" "${T}/s347-t13.out" "afloja un control"

# 8.347-T14: un renombre cuenta por su origen
R="${T}/s347-t14"; s347_base "${R}"; pr "${R}"
lab_git -C "${R}" mv "${MARKER}" docs/viejo.js; commit "${R}"
run "${R}" "${T}/s347-t14.out"
is "8.347-T14 mover marker.js a una ruta que no es sensible: rojo" "1" "${RC}"
has "8.347-T14 …nombra el origen" "${T}/s347-t14.out" "${MARKER}"

# 8.347-T15: un archivo sensible que ya es regla conserva su motivo
R="${T}/s347-t15"; s347_base "${R}" --signatures-rule; pr "${R}"
printf '// del pedido\n' >> "${R}/scripts/lib/signatures.js"; commit "${R}"
run "${R}" "${T}/s347-t15.out"
is "8.347-T15 cambiar signatures.js, que ya es regla, sin la constancia: rojo" "1" "${RC}"
has "8.347-T15 …con el motivo de la regla" "${T}/s347-t15.out" "scripts/lib/signatures.js (control toy)"
lacks "8.347-T15 …no el de lo sensible" "${T}/s347-t15.out" "lo sensible del freno local ("

# 8.347-T16: un enlace a un sensible y un submódulo piden la constancia; un enlace afuera del repo no
R="${T}/s347-t16a"; s347_base "${R}"; pr "${R}"
ln -s "../${MARKER}" "${R}/docs/atajo.js"; commit "${R}"
run "${R}" "${T}/s347-t16a.out"
is "8.347-T16 un enlace a marker.js sin la constancia: rojo" "1" "${RC}"
has "8.347-T16 …dice que es un enlace" "${T}/s347-t16a.out" "es un enlace a ${MARKER}"
R="${T}/s347-t16b"; s347_base "${R}"; pr "${R}"
lab_git -C "${R}" update-index --add --cacheinfo "160000,$(printf '1%.0s' $(seq 1 40)),scripts/vendor/extra"; lab_git -C "${R}" commit -qm submodulo > /dev/null 2>&1
run "${R}" "${T}/s347-t16b.out"
is "8.347-T16 un submódulo sin la constancia: rojo" "1" "${RC}"
has "8.347-T16 …no se sabe qué carga" "${T}/s347-t16b.out" "es un submódulo: no sé qué carga"
R="${T}/s347-t16c"; s347_base "${R}"; pr "${R}"
ln -s /etc/hosts "${R}/docs/fuera.js"; commit "${R}"
run "${R}" "${T}/s347-t16c.out"
is "8.347-T16 un enlace afuera del repo: verde" "0" "${RC}"

# 8.347-T18: main y el pedido cambian el mismo sensible sin chocar: la firma no se ofrece
R="${T}/s347-t18"; s347_base "${R}"; pr "${R}"
sed -i.bak 's#^// cinco$#// cinco del pedido#' "${R}/${MARKER}" && rm -f "${R}/${MARKER}.bak"; commit "${R}"
lab_git -C "${R}" checkout -q main; sed -i.bak 's#^// uno$#// uno de main#' "${R}/${MARKER}" && rm -f "${R}/${MARKER}.bak"; commit "${R}" "main"; lab_git -C "${R}" checkout -q pedido
run "${R}" "${T}/s347-t18.out"
is "8.347-T18 el pedido y main cambian marker.js: rojo" "1" "${RC}"
has "8.347-T18 …no ofrece la firma: hay que traer main" "${T}/s347-t18.out" "el pedido y main cambian la misma regla"
# 8.347-T17: los casos de hoy de este archivo siguen verdes (el resumen de abajo)

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# T-575 · el pedido que DECLARA un cambio de control (`Cambia-control:` en uno de sus commits, el renglón con que la sesión
# lo explica para la firma) pide la constancia del dueño, aunque la base y el pedido pasen, si el inventario de la base
# trae «declared_control_change» en «block»; en «shadow» anota lo que habría frenado y deja pasar. El caso del #2366
# (6/12): cambió el código de un control sin aflojar nada que la base viera, su CI dio verde, se encoló y la cola lo
# mergeó antes de que llegara la constancia que el mismo pedido anunciaba. Con la regla en «block» el pedido está en rojo
# hasta que llega, y la cola lo mide igual: un commit de mezcla como el que arma la cola sale rojo también.
# 🔴 mutación: sin leer la marca, el pedido que la trae sale «entra sin constancia» (el gemelo sin la marca lo muestra)
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# t575_base <carpeta> <regla json | -> : la base con la regla en su inventario (- sin la clave), y la rama del pedido
t575_base() {
  make_base "$1"
  if [ "$2" != "-" ]; then
    node -e 'const f=process.argv[1];const j=JSON.parse(require("fs").readFileSync(f,"utf8"));j.declared_control_change=JSON.parse(process.argv[2]);require("fs").writeFileSync(f,JSON.stringify(j,null,2))' "$1/scripts/ci/controls-from-base.json" "$2"
    commit "$1" "la regla del pedido que declara"
  fi
  pr "$1"
}
t575_change() {
  # el control cambia su código y endurece (un control nuevo que no frena nada de lo que trae el pedido): sin la marca,
  # verde sin trámite, como T54
  printf '%s\n' 'node "$REPO_ROOT/scripts/ci/toy-extra.js" || exit 1' >> "$1/scripts/ci/toy-check.sh"
  printf '%s\n' 'process.exit(0);' > "$1/scripts/ci/toy-extra.js"
  lab_git -C "$1" add -A > /dev/null 2>&1
  lab_git -C "$1" commit -q -F - > /dev/null 2>&1 <<MSG
fix: el control mira también lo nuevo

$2
MSG
}
FRENA='{"mode":"block"}'
SOMBRA='{"mode":"shadow","until":"2099-01-01","decides":"el dueño"}'
VENCIDA='{"mode":"shadow","until":"2020-01-01","decides":"el dueño"}'
DECLARA='Cambia-control: scripts/ci/toy-check.sh (también corre toy-extra.js)
Por-que: lo pidió la historia.
Riesgo: bajo.'
R="${T}/t575"; t575_base "${R}" "${FRENA}"; t575_change "${R}" "${DECLARA}"
run "${R}" "${T}/t575a.out"
is "T-575 en «block», el pedido declara un cambio de control y no trae la constancia: rojo" "1" "${RC}"
has "T-575 …dice que lo declara el pedido" "${T}/t575a.out" "el pedido declara un cambio de control (Cambia-control: en $(lab_git -C "${R}" rev-parse --short=12 pedido)) sin la constancia del dueño"
lacks "T-575 …y no lo llama aflojar" "${T}/t575a.out" "afloja un control sin la constancia"
# la cola: un commit de mezcla cuyo primer padre es la base y el segundo la punta del pedido (gh-readonly-queue/…)
lab_git -C "${R}" checkout -q -b cola main
lab_git -C "${R}" merge -q --no-ff -m "Merge pull request #1 from pedido" pedido > /dev/null 2>&1
bash "${SCRIPT}" run --root "${R}" --base main --range main...cola > "${T}/t575-cola.out" 2>&1; RC=$?
is "T-575 en la cola, el mismo pedido sin la constancia: rojo" "1" "${RC}"
has "T-575 …por la misma razón" "${T}/t575-cola.out" "el pedido declara un cambio de control"
lab_git -C "${R}" checkout -q pedido
bash "${SCRIPT}" pending --root "${R}" --base main --range main...pedido > "${T}/t575-pending.out" 2>&1
has "T-575 pending dice que la revisión la va a exigir" "${T}/t575-pending.out" "la revisión va a exigir la constancia: el pedido declara un cambio de control"
ENTRIES="$(sed -n "s/^.* --entries '\(.*\)'\$/\1/p" "${T}/t575-pending.out" | head -n 1)"
case "${ENTRIES}" in *'"scripts/ci/toy-check.sh"'*) ok "T-575 …y la firma cubre el control que cambia" ;; *) no "T-575 la firma no cubre el control: ${ENTRIES}" ;; esac
mkdir -p "${R}/.tycon"; firma "${ENTRIES}" > "${R}/.tycon/control-changes.jsonl"; commit "${R}" "constancia"
run "${R}" "${T}/t575b.out"
is "T-575 con la constancia del dueño: verde" "0" "${RC}"
has "T-575 …y lo dice" "${T}/t575b.out" "cambio de control aprobado: scripts/ci/toy-check.sh"
lab_git -C "${R}" checkout -q -b cola2 main
lab_git -C "${R}" merge -q --no-ff -m "Merge pull request #1 from pedido" pedido > /dev/null 2>&1
bash "${SCRIPT}" run --root "${R}" --base main --range main...cola2 > "${T}/t575-cola2.out" 2>&1; RC=$?
is "T-575 en la cola, con la constancia: verde" "0" "${RC}"
# el gemelo: el mismo cambio sin la marca sigue entrando sin trámite
R="${T}/t575c"; t575_base "${R}" "${FRENA}"; t575_change "${R}" "Sin explicación de control."
run "${R}" "${T}/t575c.out"
is "T-575 sin la marca, el mismo cambio: verde" "0" "${RC}"
has "T-575 …entra sin constancia" "${T}/t575c.out" "la base y el pedido pasan: entra sin constancia"
# la marca en medio de un renglón, o sin nada escrito después, no declara nada
R="${T}/t575d"; t575_base "${R}" "${FRENA}"; t575_change "${R}" 'Ver la línea Cambia-control: de la otra historia.
Cambia-control:'
run "${R}" "${T}/t575d.out"
is "T-575 la marca a mitad de renglón o vacía no cuenta: verde" "0" "${RC}"
# el valor en los renglones de abajo, como lo lee el cuadro de la firma (lo encontró el pase adversarial): declara
R="${T}/t575p"; t575_base "${R}" "${FRENA}"; t575_change "${R}" 'Cambia-control:
  scripts/ci/toy-check.sh corre toy-extra.js
Riesgo: bajo.'
run "${R}" "${T}/t575p.out"
is "T-575 la marca con el valor en el renglón de abajo cuenta: rojo" "1" "${RC}"
has "T-575 …por la marca" "${T}/t575p.out" "el pedido declara un cambio de control"
# un carácter de control en el mensaje (0x1e) no corta la lectura de los renglones que siguen
R="${T}/t575x"; t575_base "${R}" "${FRENA}"; t575_change "${R}" "$(printf 'nota \036 rara\nCambia-control: toy-check.sh corre toy-extra.js')"
run "${R}" "${T}/t575x.out"
is "T-575 un 0x1e en el mensaje no esconde la marca: rojo" "1" "${RC}"
# un commit escrito en Windows (renglones con CRLF, en minúsculas): declara igual
R="${T}/t575w"; t575_base "${R}" "${FRENA}"; t575_change "${R}" "$(printf 'cambia-control: toy-check.sh corre toy-extra.js\r\nRiesgo: bajo.\r')"
run "${R}" "${T}/t575w.out"
is "T-575 la marca de un commit de Windows (CRLF) cuenta: rojo" "1" "${RC}"
has "T-575 …por la marca" "${T}/t575w.out" "el pedido declara un cambio de control"
# la marca de un commit que ya está en main (lo trajo la rama al ponerse al día) no es del pedido
R="${T}/t575e"; make_base "${R}"
node -e 'const f=process.argv[1];const j=JSON.parse(require("fs").readFileSync(f,"utf8"));j.declared_control_change={mode:"block"};require("fs").writeFileSync(f,JSON.stringify(j,null,2))' "${R}/scripts/ci/controls-from-base.json"
printf '%s\n' '# de main' >> "${R}/scripts/ci/toy-check.sh"
lab_git -C "${R}" add -A > /dev/null 2>&1; lab_git -C "${R}" commit -q -m "main cambió el control" -m "Cambia-control: el comentario de main" > /dev/null 2>&1
pr "${R}"; printf 'limpio\n' > "${R}/docs/otro.txt"; commit "${R}"
run "${R}" "${T}/t575e.out"
is "T-575 la marca que trajo main no cuenta para el pedido: verde" "0" "${RC}"
# declarar sin cambiar ningún archivo de control: no hay nada que firmar; avisa y no frena
R="${T}/t575f"; t575_base "${R}" "${FRENA}"
printf 'limpio\n' > "${R}/docs/otro.txt"
lab_git -C "${R}" add -A > /dev/null 2>&1; lab_git -C "${R}" commit -q -m "docs" -m "Cambia-control: nada que la revisión mida" > /dev/null 2>&1
run "${R}" "${T}/t575f.out"
is "T-575 declara y no cambia ningún control: verde" "0" "${RC}"
has "T-575 …y lo avisa" "${T}/t575f.out" "el pedido declara un cambio de control (Cambia-control:) y no cambia ningún archivo de control"
# en sombra: el mismo pedido entra, y la revisión anota que habría frenado, con su fecha y quién decide
R="${T}/t575s"; t575_base "${R}" "${SOMBRA}"; t575_change "${R}" "${DECLARA}"
run "${R}" "${T}/t575s.out"
is "T-575 en sombra, el pedido que declara sin constancia: verde" "0" "${RC}"
has "T-575 …anota que habría frenado" "${T}/t575s.out" "sombra (T-575) — habría frenado: el pedido declara un cambio de control"
has "T-575 …con su fecha y quién decide" "${T}/t575s.out" "Está en sombra hasta el 2099-01-01: anota y deja pasar; después decide el dueño."
bash "${SCRIPT}" pending --root "${R}" --base main --range main...pedido > "${T}/t575s-pending.out" 2>&1
has "T-575 …pending dice que está en sombra" "${T}/t575s-pending.out" "la regla que pide su constancia está en sombra: la revisión todavía no la exige"
ENTRIES="$(sed -n "s/^.* --entries '\(.*\)'\$/\1/p" "${T}/t575s-pending.out" | head -n 1)"
mkdir -p "${R}/.tycon"; firma "${ENTRIES}" > "${R}/.tycon/control-changes.jsonl"; commit "${R}" "constancia"
run "${R}" "${T}/t575s2.out"
lacks "T-575 …con la constancia no anota nada" "${T}/t575s2.out" "habría frenado"
# vencida sigue sin frenar: lo dice y nombra quién decide
R="${T}/t575v"; t575_base "${R}" "${VENCIDA}"; t575_change "${R}" "${DECLARA}"
run "${R}" "${T}/t575v.out"
is "T-575 la sombra vencida no frena sola: verde" "0" "${RC}"
has "T-575 …y dice que venció" "${T}/t575v.out" "La sombra venció el 2020-01-01 y sigue sin frenar: decide el dueño"
# sin la regla en el inventario de la base (otro repo, el privado): no aplica, ni anota
R="${T}/t575n"; t575_base "${R}" "-"; t575_change "${R}" "${DECLARA}"
run "${R}" "${T}/t575n.out"
is "T-575 sin la regla en el inventario: verde" "0" "${RC}"
lacks "T-575 …sin anotar nada" "${T}/t575n.out" "habría frenado"
# la regla mal escrita no se adivina: «no pude correr»
R="${T}/t575m"; t575_base "${R}" '{"mode":"shadow"}'; t575_change "${R}" "${DECLARA}"
run "${R}" "${T}/t575m.out"
is "T-575 la regla mal escrita: no pude correr" "9" "${RC}"
has "T-575 …y dice qué va" "${T}/t575m.out" "«declared_control_change» del inventario de la base no se entiende"
# el inventario real del arnés la trae en sombra, con fecha y quién decide
REAL575="$(node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const d=j.declared_control_change||{};console.log(d.mode==="shadow"&&/^\d{4}-\d{2}-\d{2}$/.test(d.until||"")&&!!d.decides?"sombra":JSON.stringify(d))' "${ROOT}/scripts/ci/controls-from-base.json")"
is "T-575 el inventario real trae la regla en sombra, con su fecha y quién decide" "sombra" "${REAL575}"

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# PAUSA · «control_change_paused_until» del inventario de la base apaga la exigencia de la constancia hasta esa hora UTC.
# Antes de la hora: el aflojamiento entra sin constancia y la ejecución lo dice. Después: rojo, como siempre, sin aviso.
# 🔴 Falla con: un aflojamiento en verde pasada la hora, o una pausa que no se imprime.
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
pause_case() { # pause_case <carpeta> <valor JSON de la clave>
  local r="$1"; make_base "${r}"
  inv "${r}" "j.control_change_paused_until = $2"; commit "${r}" "la pausa en la base"
  pr "${r}"
  printf '%s\n' '{ "mode": "block", "allow": ["docs/permitido.txt", "docs/malo.txt"] }' > "${r}/scripts/ci/toy-rules.json"
  printf 'PROHIBIDO\n' > "${r}/docs/malo.txt"; commit "${r}"
}
R="${T}/pausa-antes"; pause_case "${R}" '"2999-01-01T00:00Z"'
run "${R}" "${T}/pausa-antes.out"
is "PAUSA antes de la hora: el aflojamiento entra sin constancia" "0" "${RC}"
has "PAUSA antes de la hora: imprime que está apagada y hasta cuándo" "${T}/pausa-antes.out" "la exigencia de la constancia del dueño está APAGADA hasta 2999-01-01T00:00Z (UTC)"
has "PAUSA antes de la hora: el verde dice que fue por la pausa" "${T}/pausa-antes.out" "cambio de control sin constancia, por la pausa hasta 2999-01-01T00:00Z (UTC): scripts/ci/toy-rules.json"
R="${T}/pausa-despues"; pause_case "${R}" '"2000-01-01T00:00Z"'
run "${R}" "${T}/pausa-despues.out"
is "PAUSA después de la hora: el aflojamiento sin constancia vuelve a ser rojo" "1" "${RC}"
has "PAUSA después de la hora: pide la constancia" "${T}/pausa-despues.out" "afloja un control sin la constancia del dueño"
lacks "PAUSA después de la hora: no dice que está apagada" "${T}/pausa-despues.out" "APAGADA"
R="${T}/pausa-mala"; pause_case "${R}" '"el lunes"'
run "${R}" "${T}/pausa-mala.out"
is "PAUSA mal escrita: no pude correr" "9" "${RC}"
has "PAUSA mal escrita: dice qué va" "${T}/pausa-mala.out" "«control_change_paused_until» del inventario de la base no se entiende"
# la del pedido no cuenta: sólo la de la base
R="${T}/pausa-pedido"; make_base "${R}"; pr "${R}"
inv "${R}" 'j.control_change_paused_until = "2999-01-01T00:00Z"'
printf '%s\n' '{ "mode": "block", "allow": ["docs/permitido.txt", "docs/malo.txt"] }' > "${R}/scripts/ci/toy-rules.json"
printf 'PROHIBIDO\n' > "${R}/docs/malo.txt"; commit "${R}"
run "${R}" "${T}/pausa-pedido.out"
is "PAUSA que trae el pedido: no apaga nada, rojo" "1" "${RC}"
lacks "PAUSA que trae el pedido: no dice que está apagada" "${T}/pausa-pedido.out" "APAGADA"
# durante la pausa, el pedido que la alarga no entra sin constancia; el que la acorta, sí
pause_change() { # pause_change <carpeta> <valor JSON nuevo>
  local r="$1"; make_base "${r}"
  # el inventario firma en cada cambio, como el real
  inv "${r}" 'j.control_change_paused_until = "2999-01-01T00:00Z"; j.controls.find((c) => c.name === "base-controls").rules = [{ path: "scripts/ci/controls-from-base.json", sign_on_change: true }]'
  commit "${r}" "la pausa en la base"
  pr "${r}"; inv "${r}" "j.control_change_paused_until = $2"; commit "${r}"
}
R="${T}/pausa-alarga"; pause_change "${R}" '"3999-01-01T00:00Z"'
run "${R}" "${T}/pausa-alarga.out"
is "PAUSA el pedido que la alarga: rojo sin constancia" "1" "${RC}"
has "PAUSA el pedido que la alarga: dice que la pausa no lo cubre" "${T}/pausa-alarga.out" "la pausa no lo cubre"
R="${T}/pausa-acorta"; pause_change "${R}" '"2000-01-01T00:00Z"'
run "${R}" "${T}/pausa-acorta.out"
is "PAUSA el pedido que la acorta: entra" "0" "${RC}"
# el inventario real: sin la clave, o con una hora que se entiende
REALPAUSE="$(node -e 'const u=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).control_change_paused_until;console.log(u===undefined||(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?Z$/.test(u)&&!Number.isNaN(Date.parse(u)))?"ok":JSON.stringify(u))' "${ROOT}/scripts/ci/controls-from-base.json")"
is "PAUSA el inventario real no la trae, o trae una hora UTC que se entiende" "ok" "${REALPAUSE}"

# «~» en --root (#2518, la MacBook): entre comillas la consola no lo expande, y el guion decía «no existe». Dice qué pasa y
# la ruta absoluta que va, sin correr nada. 🔴 Falla con: «--root ~/repo no existe», que no dice cómo seguir.
for SUB in pending approve; do
  bash "${SCRIPT}" "${SUB}" --root '~/repo' --base main --range main...HEAD --expect "$(printf 'a%.0s' $(seq 1 64))" > "${T}/tilde-${SUB}.out" 2>&1
  is "~ en --root (${SUB}): no pude correr" "9" "$?"
  has "~ en --root (${SUB}): dice que empieza con «~»" "${T}/tilde-${SUB}.out" "empieza con «~»"
  has "~ en --root (${SUB}): da la ruta absoluta de la cuenta" "${T}/tilde-${SUB}.out" "(${HOME}/repo)"
done
# ni en --out, ni con la cuenta de otro («~otra/…»), que no se adivina
bash "${SCRIPT}" approve --root "${T}" --base main --range main...HEAD --out '~/x/' --expect "$(printf 'a%.0s' $(seq 1 64))" > "${T}/tilde-out.out" 2>&1
is "~ en --out: no pude correr" "9" "$?"
has "~ en --out: lo dice" "${T}/tilde-out.out" "--out ~/x/ empieza con «~»"
bash "${SCRIPT}" pending --root '~otra/repo' --base main --range main...HEAD > "${T}/tilde-user.out" 2>&1
is "~cuenta en --root: no pude correr" "9" "$?"
lacks "~cuenta en --root: no adivina la carpeta de otra cuenta" "${T}/tilde-user.out" "ruta absoluta ("

# T-948 · el pedido toca un gancho con casos en el banco de la base: `pending` avisa que el banco puede pedir una firma
# sobre todos los archivos del pedido y arma ya ese comando, además del de los archivos de control.
# 🔴 Falla con: `pending` que sólo da la firma de los archivos de control; la del banco aparecía recién con la CI en rojo.
banco_base() {
  local r="$1"; make_base "${r}"
  mkdir -p "${r}/scripts/controls-bench/cases/hooks" "${r}/scripts/hooks"
  printf '%s\n' 'process.exit(0);' > "${r}/scripts/hooks/toy-hook.js"
  printf '%s\n' '{ "hooks": [ { "hook": "toy", "script": "${TCG}/scripts/hooks/toy-hook.js", "cases": [ { "id": "frena", "type": "must-block" } ] } ] }' > "${r}/scripts/controls-bench/cases/hooks/01-toy.json"
  commit "${r}" "el banco en la base"
}
R="${T}/t948"; banco_base "${R}"; pr "${R}"
printf '%s\n' '// otro' 'process.exit(0);' > "${R}/scripts/hooks/toy-hook.js"
printf '%s\n' '{ "mode": "block", "allow": [] }' > "${R}/scripts/ci/toy-rules.json"
printf 'limpio\n' > "${R}/docs/otro.txt"; commit "${R}"
bash "${SCRIPT}" pending --root "${R}" --base main --range main...pedido > "${T}/t948.out" 2>&1
has "T-948 pending avisa que el banco puede pedir la firma de los archivos sin firmar" "${T}/t948.out" "el banco puede pedir una firma sobre los archivos del pedido que el dueño todavía no firmó (3 de 3)"
has "T-948 …nombra el gancho tocado" "${T}/t948.out" "(scripts/hooks/toy-hook.js)"
has "T-948 …arma el comando del banco con todos los archivos" "${T}/t948.out" '{"path":"docs/otro.txt"'
has "T-948 …y sigue dando el de los archivos de control" "${T}/t948.out" "o, sin nombrar los archivos"
# sólo el gancho, sin archivos de control: igual avisa
R="${T}/t948b"; banco_base "${R}"; pr "${R}"
printf '%s\n' '// otro' 'process.exit(0);' > "${R}/scripts/hooks/toy-hook.js"; commit "${R}"
bash "${SCRIPT}" pending --root "${R}" --base main --range main...pedido > "${T}/t948b.out" 2>&1
has "T-948 sin archivos de control: no hay nada que firmar de control" "${T}/t948b.out" "no hay nada que firmar"
has "T-948 …pero el banco puede pedir la suya" "${T}/t948b.out" "la firma del banco (los archivos del pedido sin firmar"
# la constancia de ese comando firmada por la coordinadora no cuenta (el banco pide la del dueño); la del dueño, sí
ENTRADAS948="$(node -e 'const m=/--entries (.+)$/.exec(require("fs").readFileSync(process.argv[1],"utf8").split("\n").find((l)=>l.startsWith("la firma del banco"))||"");console.log(m?m[1].replace(/^'"'"'|'"'"'$/g,""):"[]")' "${T}/t948b.out")"
mkdir -p "${R}/.tycon"
node -e 'const [e,h]=process.argv.slice(1);console.log(JSON.stringify({hash:h,rules:JSON.parse(e),at:"2026-10-17",by:"coordinadora"}))' "${ENTRADAS948}" "$(hash_de "${ENTRADAS948}")" > "${R}/.tycon/control-changes.jsonl"
commit "${R}" "constancia de la coordinadora"
bash "${SCRIPT}" pending --root "${R}" --base main --range main...pedido > "${T}/t948d.out" 2>&1
has "T-948 la constancia de la coordinadora no cubre al banco" "${T}/t948d.out" "la firma del banco (los archivos del pedido sin firmar"
firma "${ENTRADAS948}" > "${R}/.tycon/control-changes.jsonl"; commit "${R}" "constancia del dueño"
bash "${SCRIPT}" pending --root "${R}" --base main --range main...pedido > "${T}/t948e.out" 2>&1
has "T-948 con la del dueño, el banco no pide otra" "${T}/t948e.out" "el dueño ya firmó todo lo que cambia el pedido"
# T-1025: un archivo nuevo después de la firma del dueño pide la del banco sólo para ése
printf 'nuevo\n' > "${R}/docs/nuevo.txt"; commit "${R}" "otro archivo"
bash "${SCRIPT}" pending --root "${R}" --base main --range main...pedido > "${T}/t948f.out" 2>&1
has "T-948 un archivo nuevo después de la firma: el banco pide sólo ése" "${T}/t948f.out" "(1 de 2)"
has "T-948 …con el archivo nuevo en el comando" "${T}/t948f.out" '--entries '"'"'[{"path":"docs/nuevo.txt"'
# un pedido que no toca ningún gancho del banco: sin aviso
R="${T}/t948c"; banco_base "${R}"; pr "${R}"
printf '%s\n' '{ "mode": "block", "allow": [] }' > "${R}/scripts/ci/toy-rules.json"; commit "${R}"
bash "${SCRIPT}" pending --root "${R}" --base main --range main...pedido > "${T}/t948c.out" 2>&1
lacks "T-948 sin gancho del banco tocado: no avisa" "${T}/t948c.out" "la firma del banco"

echo
if [ "${FAILS}" -eq 0 ]; then echo "✅ base-controls: ${TOTAL} verificaciones verdes"; exit 0; fi
echo "❌ base-controls: ${FAILS} de ${TOTAL} en rojo"
exit 1
