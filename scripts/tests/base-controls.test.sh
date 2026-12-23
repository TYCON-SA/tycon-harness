#!/usr/bin/env bash
# base-controls.test.sh — la revisión de un pedido corre los controles de la base, no los del pedido.
#
# Lo que se prueba es scripts/ci/run-base-controls.sh sobre repos de juguete armados acá con git: una base con un control
# que frena una palabra (`PROHIBIDO`) salvo en los archivos de su lista, con un modo (`block`/`warn`), y un pedido que
# intenta saltearlo. Sin red y sin nada instalado.
#
# La suite va en tres archivos con el mismo juguete y los mismos ayudantes (scripts/tests/lib/base-controls-lab.sh):
# éste (T1-T18, más PLATAFORMA y CODE-OWNERS: quién aprueba un cambio de control y el CODEOWNERS de los controles),
# base-controls-approvals.test.sh (las constancias del dueño, T19-T127) y
# base-controls-signed-rules.test.sh (lo que firma siempre: catálogos, lo sensible, lo declarado, la pausa). Entera
# tardaba de 6 a 11 min en una Mac, y con la máquina cargada pasaba el tope de 900 s del corredor (T-1244).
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
#
# T12, T13 y T14 están en public-ci.test.sh (el workflow y el guion de la CI) y en la prueba de la 170 del repo de
# mantenimiento (el yml que sólo existe ahí).
#
# stable-data: los commits los crea lab_git de lib/base-controls-lab.sh, que exporta GIT_AUTHOR_DATE y
# GIT_COMMITTER_DATE fijas y apaga el mantenimiento automático de git.
#
# Portable (`requiere: []`). Correr: bash scripts/tests/base-controls.test.sh

set -uo pipefail
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib/base-controls-lab.sh"

# En Windows la terminal no se lee: `approve --terminal` abre una ventana nueva para la firma. EN_VENTANA dice si esta
# corrida va por ahí, con la misma biblioteca que usa el juez
EN_VENTANA="$(node -e 'console.log(require(process.argv[1]).esWindows() ? "si" : "no")' "${ROOT}/skills/tycon-pipeline/scripts/lib/runtime-waiver.js")"
# firma_en_ventana <caso> <repo> <salida> <argumentos de approve…>: sin nadie que firme, la ventana vence (con el tope
# bajado a 1 s) y no se firma nada: sale con error, lo dice y no deja ninguna constancia
firma_en_ventana() {
  local caso="$1" r="$2" out="$3" antes despues
  shift 3
  antes="$(cat "${r}/.tycon/control-changes.jsonl" 2>/dev/null; ls -A "${r}/.tycon/control-changes" "${r}/.github/control-changes" 2>/dev/null)"
  TYCON_WAIVER_TIMEOUT_S=1 bash "${SCRIPT}" approve --root "${r}" "$@" --terminal < /dev/null > "${out}" 2>&1; RC=$?
  despues="$(cat "${r}/.tycon/control-changes.jsonl" 2>/dev/null; ls -A "${r}/.tycon/control-changes" "${r}/.github/control-changes" 2>/dev/null)"
  [ "${RC}" -ne 0 ] && ok "${caso} approve --terminal en Windows, sin nadie que firme: sale con error" || no "${caso} approve --terminal en Windows salió con 0 sin que nadie firmara"
  has "${caso} …abre la ventana de la firma" "${out}" "Abro una ventana nueva para la firma"
  has "${caso} …y dice que no se firmó nada" "${out}" "no se firmó nada"
  [ "${antes}" = "${despues}" ] && ok "${caso} …sin dejar ninguna constancia" || no "${caso} la ventana sin firmar dejó una constancia"
}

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
if [ "${EN_VENTANA}" = si ]; then
  firma_en_ventana T8 "${R}" "${T}/t8-approve.out" --file scripts/ci/toy-rules.json --rev HEAD
else
bash "${SCRIPT}" approve --root "${R}" --file scripts/ci/toy-rules.json --rev HEAD --terminal < /dev/null > "${T}/t8-approve.out" 2>&1; RC=$?
is "T8 approve --terminal sin terminal se niega (exit 2)" "2" "${RC}"
has "T8 approve --terminal sin terminal dice por qué" "${T}/t8-approve.out" "pide una terminal"
fi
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
# (la ventana de prueba y aprobar_con_click están en lib/base-controls-lab.sh: los usa también otra parte)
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
if [ "${EN_VENTANA}" = si ]; then
  firma_en_ventana T18 "${R}" "${T}/t18f.out" --file scripts/ci/toy-rules.json --rev main
  lacks "T18 approve --file --rev no choca con el chequeo de la punta" "${T}/t18f.out" "no coinciden con la punta"
else
bash "${SCRIPT}" approve --root "${R}" --file scripts/ci/toy-rules.json --rev main --terminal < /dev/null > "${T}/t18f.out" 2>&1
lacks "T18 approve --file --rev no choca con el chequeo de la punta" "${T}/t18f.out" "no coinciden con la punta"
has "T18 …y pide la terminal como siempre" "${T}/t18f.out" "pide una terminal"
fi


# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# PLATAFORMA · «control_change_approval»: "platform" del inventario de la base deja la aprobación de un cambio de control
# al dueño del código en la plataforma: la constancia no se pide, lo aprobado se mide igual que con la pausa y el cambio
# queda listado. La del pedido no cuenta. 🔴 Falla con: un pedido que prende el modo y entra sin constancia, o un
# aflojamiento que pide la constancia con el modo prendido en la base.
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
platform_case() { # platform_case <carpeta> <valor JSON de la clave en la base>
  local r="$1"; make_base "${r}"
  inv "${r}" "j.control_change_approval = $2"; commit "${r}" "el modo en la base"
  pr "${r}"
  printf '%s\n' '{ "mode": "block", "allow": ["docs/permitido.txt", "docs/malo.txt"] }' > "${r}/scripts/ci/toy-rules.json"
  printf 'PROHIBIDO\n' > "${r}/docs/malo.txt"; commit "${r}"
}
R="${T}/plataforma"; platform_case "${R}" '"platform"'
run "${R}" "${T}/plataforma.out"
is "PLATAFORMA el aflojamiento entra sin constancia" "0" "${RC}"
has "PLATAFORMA dice que lo aprueba el dueño del código" "${T}/plataforma.out" "un cambio de control no pide la constancia del dueño: lo aprueba el dueño del código en la plataforma"
has "PLATAFORMA el verde lista lo que cambia" "${T}/plataforma.out" "cambio de control sin constancia, lo aprueba el dueño del código en la plataforma: scripts/ci/toy-rules.json"
R="${T}/plataforma-constancia"; platform_case "${R}" '"constancia"'
run "${R}" "${T}/plataforma-constancia.out"
is "PLATAFORMA con «constancia»: el aflojamiento sin constancia es rojo" "1" "${RC}"
has "PLATAFORMA con «constancia»: pide la constancia" "${T}/plataforma-constancia.out" "afloja un control sin la constancia del dueño"
R="${T}/plataforma-mala"; platform_case "${R}" '"github"'
run "${R}" "${T}/plataforma-mala.out"
is "PLATAFORMA mal escrita: no pude correr" "9" "${RC}"
has "PLATAFORMA mal escrita: dice qué va" "${T}/plataforma-mala.out" "«control_change_approval» del inventario de la base no se entiende"
# la del pedido no cuenta: el pedido que la prende y afloja algo pide la constancia
R="${T}/plataforma-pedido"; make_base "${R}"; pr "${R}"
inv "${R}" 'j.control_change_approval = "platform"'
printf '%s\n' '{ "mode": "block", "allow": ["docs/permitido.txt", "docs/malo.txt"] }' > "${R}/scripts/ci/toy-rules.json"
printf 'PROHIBIDO\n' > "${R}/docs/malo.txt"; commit "${R}"
run "${R}" "${T}/plataforma-pedido.out"
is "PLATAFORMA que trae el pedido: no apaga nada, rojo" "1" "${RC}"
lacks "PLATAFORMA que trae el pedido: no dice que lo aprueba la plataforma" "${T}/plataforma-pedido.out" "lo aprueba el dueño del código"
# lo que firma en cada cambio (el inventario en una forma de la base) tampoco pide la constancia con el modo en la base
R="${T}/plataforma-firma"; make_base "${R}"
inv "${R}" 'j.control_change_approval = "platform"'
formas_de_juguete "${R}" "$(firma_siempre_json scripts/ci/controls-from-base.json)"
commit "${R}" "el modo en la base"; pr "${R}"; inv "${R}" 'j.content = ["docs/"]'; commit "${R}"
run "${R}" "${T}/plataforma-firma.out"
is "PLATAFORMA lo que firma en cada cambio entra sin constancia" "0" "${RC}"
REALPLATFORM="$(node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(j.control_change_approval==="constancia"&&Array.isArray(j.code_owners)&&j.code_owners.length>0?"ok":JSON.stringify([j.control_change_approval,j.code_owners]))' "${ROOT}/scripts/ci/controls-from-base.json")"
is "PLATAFORMA el inventario real pide la constancia del dueño, y nombra a los dueños del código" "ok" "${REALPLATFORM}"

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# CODE-OWNERS · el CODEOWNERS de los controles sale del mismo cálculo que la revisión, con los dueños de «code_owners».
# 🔴 Falla con: un control, su regla, su código, un workflow o las constancias sin nombrar; o el del repo viejo.
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
bash "${SCRIPT}" code-owners --root "${ROOT}" --check .github/CODEOWNERS > "${T}/co-real.out" 2>&1; RC=$?
is "CODE-OWNERS el del repo cuadra con los controles del árbol de trabajo" "0" "${RC}"
R="${T}/co"; make_base "${R}"
inv "${R}" 'j.code_owners = ["@dueno-de-prueba"]'
mkdir -p "${R}/scripts/lib"
printf '%s\n' '{ "sensitive": [{ "why": "prueba", "paths": ["scripts/lib/signatures.js", "scripts/production/**"] }], "requires_sensitive": [] }' > "${R}/scripts/lib/sensitive-paths.json"
commit "${R}" "los dueños"
bash "${SCRIPT}" code-owners --root "${R}" --ref HEAD > "${T}/co.out" 2>&1; RC=$?
is "CODE-OWNERS escribe el archivo" "0" "${RC}"
for P in .githooks/pre-commit-checks scripts/ci/controls-from-base.json scripts/ci/toy-check.sh scripts/ci/toy-rules.json scripts/ci/toy-names.json scripts/ci/run-base-controls.sh .github/workflows/ci.yml .tycon/control-changes.jsonl 'scripts/lib/signatures.js' 'scripts/production/**' .github/CODEOWNERS; do
  if grep -qxF -- "/${P} @dueno-de-prueba" "${T}/co.out"; then ok "CODE-OWNERS nombra ${P}"; else no "CODE-OWNERS nombra ${P} — falta en $(tr '\n' ' ' < "${T}/co.out")"; fi
done
lacks "CODE-OWNERS no nombra lo que no es control" "${T}/co.out" "docs/leeme.txt"
# sin --ref mide el árbol de trabajo: una regla nueva sin commitear cuenta
inv "${R}" 'j.controls.find((c) => c.name === "toy").rules.push("scripts/ci/toy-new.json")'
printf '{}\n' > "${R}/scripts/ci/toy-new.json"
bash "${SCRIPT}" code-owners --root "${R}" > "${T}/co-arbol.out" 2>&1
if grep -qxF -- "/scripts/ci/toy-new.json @dueno-de-prueba" "${T}/co-arbol.out"; then ok "CODE-OWNERS sin --ref cuenta lo que no se commiteó"; else no "CODE-OWNERS sin --ref cuenta lo que no se commiteó — $(tail -n 3 "${T}/co-arbol.out" | tr '\n' ' ')"; fi
# --check con el archivo viejo: sale 1 y da el comando que lo escribe
mkdir -p "${R}/.github"; printf '/scripts/ci/toy-check.sh @dueno-de-prueba\n' > "${R}/.github/CODEOWNERS"
bash "${SCRIPT}" code-owners --root "${R}" --check .github/CODEOWNERS > "${T}/co-viejo.out" 2>&1; RC=$?
is "CODE-OWNERS --check con un archivo viejo sale 1" "1" "${RC}"
has "CODE-OWNERS --check da el comando que lo escribe" "${T}/co-viejo.out" "run-base-controls.sh code-owners --root . > .github/CODEOWNERS"
# sin dueños, o con uno mal escrito, no corre
R="${T}/co-sin"; make_base "${R}"
bash "${SCRIPT}" code-owners --root "${R}" --ref HEAD > "${T}/co-sin.out" 2>&1; RC=$?
is "CODE-OWNERS sin «code_owners»: no pude correr" "9" "${RC}"
has "CODE-OWNERS sin «code_owners»: dice qué va" "${T}/co-sin.out" "«code_owners» del inventario va con una lista de dueños"
inv "${R}" 'j.code_owners = ["@bien", "sin arroba"]'
bash "${SCRIPT}" code-owners --root "${R}" > "${T}/co-mal.out" 2>&1; RC=$?
is "CODE-OWNERS con un dueño mal escrito: no pude correr" "9" "${RC}"
# el pedido y main regeneran el CODEOWNERS por cambios distintos: si en la mezcla cuadra con su inventario, no es un
# desparejo (lo firmado es el inventario) y se ofrece la firma; si no cuadra, sigue pidiendo traer main.
# 🔴 Falla con: un CODEOWNERS generado que traba la firma, o uno que no cuadra y no la traba
R="${T}/co-mezcla"; make_base "${R}"
inv "${R}" 'j.code_owners = ["@dueno-de-prueba"]; j.controls.find((c) => c.name === "base-controls").rules.push(".github/CODEOWNERS")'
mkdir -p "${R}/scripts/lib"
printf '%s\n' '{ "sensitive": [{ "why": "prueba", "paths": ["scripts/lib/signatures.js"] }], "requires_sensitive": [] }' > "${R}/scripts/lib/sensitive-paths.json"
bash "${SCRIPT}" code-owners --root "${R}" > "${T}/co-mezcla.gen" 2>/dev/null; mv "${T}/co-mezcla.gen" "${R}/.github/CODEOWNERS"
commit "${R}" "los dueños"
pr "${R}"
inv "${R}" 'j.controls.find((c) => c.name === "toy").rules.push("scripts/ci/a-del-pedido.json")'
printf '{}\n' > "${R}/scripts/ci/a-del-pedido.json"
bash "${SCRIPT}" code-owners --root "${R}" > "${T}/co-mezcla.gen" 2>/dev/null; mv "${T}/co-mezcla.gen" "${R}/.github/CODEOWNERS"
commit "${R}" "el pedido suma una regla"
lab_git -C "${R}" checkout -q main
printf '%s\n' '{ "sensitive": [{ "why": "prueba", "paths": ["scripts/lib/signatures.js", "scripts/production/**"] }], "requires_sensitive": [] }' > "${R}/scripts/lib/sensitive-paths.json"
bash "${SCRIPT}" code-owners --root "${R}" > "${T}/co-mezcla.gen" 2>/dev/null; mv "${T}/co-mezcla.gen" "${R}/.github/CODEOWNERS"
commit "${R}" "main suma una ruta sensible"
lab_git -C "${R}" checkout -q pedido
pendiente "${R}" "${T}/co-mezcla.out"
lacks "CODE-OWNERS generado y cuadrado en la mezcla: no es un desparejo" "${T}/co-mezcla.out" "el pedido y main cambian la misma regla"
has "CODE-OWNERS …y se ofrece la firma" "${T}/co-mezcla.out" "approve --root"
# main lo escribe a mano: en la mezcla no cuadra, y sigue el desparejo
lab_git -C "${R}" checkout -q main
printf '/docs/leeme.txt @otro\n' >> "${R}/.github/CODEOWNERS"; commit "${R}" "main lo edita a mano"
lab_git -C "${R}" checkout -q pedido
pendiente "${R}" "${T}/co-mezcla-mano.out"
has "CODE-OWNERS que no cuadra en la mezcla: sigue el desparejo" "${T}/co-mezcla-mano.out" "el pedido y main cambian la misma regla (.github/CODEOWNERS)"
lacks "CODE-OWNERS …y no se ofrece la firma" "${T}/co-mezcla-mano.out" "approve --root"



echo
if [ "${FAILS}" -eq 0 ]; then echo "✅ base-controls: ${TOTAL} verificaciones verdes"; exit 0; fi
echo "❌ base-controls: ${FAILS} de ${TOTAL} en rojo"
exit 1
