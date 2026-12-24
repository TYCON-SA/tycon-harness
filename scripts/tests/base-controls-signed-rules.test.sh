#!/usr/bin/env bash
# base-controls-signed-rules.test.sh — lo que pide la constancia del dueño en cada cambio.
#
# Lo que se prueba es scripts/ci/run-base-controls.sh sobre repos de juguete armados con git: borrar o reescribir una
# constancia, los catálogos de quién firma qué, main que se mueve después de que salió el pedido, una regla que afloja
# a otra, lo sensible del freno local, el cambio de control declarado, la pausa de la constancia y el banco de la base.
#
# Una de las tres partes de base-controls.test.sh (T-1244: entera tardaba de 6 a 11 min en una Mac, y con la máquina
# cargada pasaba el tope de 900 s del corredor). El juguete, los ayudantes y la ventana de prueba son los de las tres:
# scripts/tests/lib/base-controls-lab.sh. Sin red y sin nada instalado.
#
#   T116 BaseControls_BaseMovedAfterFork_MeasuresTheMerge — main renombra un archivo de la lista después de que salió el
#       pedido: se mide el pedido mezclado con el main actual (también un merge de GitHub armado sobre un main viejo), y
#       uno que choca con main da rojo
#   T121 BaseControls_RuleLoosensAnotherRuleOfThePR_Red — un archivo de regla afloja lo que trae otro del mismo pedido
#       (una lista para el código de un control, o para otra lista): la pasada de la base no lo ve; la de sólo ése en su
#       versión de la base sí, y es rojo sin la constancia (verde con ella); con un solo archivo de regla no corre; dos
#       que endurecen, o un control con su biblioteca, pasan sin constancia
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
# casa-de-prueba: los casos que leen la configuración usan una carpeta propia bajo la temporal de la suite, como la
# biblioteca; no tocan la casa de la máquina.
#
# stable-data: los commits los crea lab_git de lib/base-controls-lab.sh, que exporta GIT_AUTHOR_DATE y
# GIT_COMMITTER_DATE fijas y apaga el mantenimiento automático de git.
#
# Portable (`requiere: []`). Correr: bash scripts/tests/base-controls-signed-rules.test.sh

set -uo pipefail
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib/base-controls-lab.sh"
. "${ROOT}/scripts/tests/lib/native-path.sh"
# en Windows node lee la casa de USERPROFILE: la misma carpeta de prueba, en la forma de Windows
export USERPROFILE="$(native_path "${HOME}")"

# en_windows: el bash de Git para Windows
en_windows() { case "$(uname -s 2>/dev/null)" in MINGW*|MSYS*|CYGWIN*) return 0 ;; esac; return 1; }
# firma_con <guion> [real]: el comando de la firma que imprime `pending` con ese guion. En Mac y Linux, por bash; en
# Windows, por node con la entrada de la ventana que está al lado del guion (`lanzadorDeLaFirma` de run-base-controls.sh),
# con la ruta en la forma de node. Con `real`, la carpeta va resuelta por node como la da el programa para el guion
# instalado (una ruta real, con los nombres largos: cygpath puede dar la temporal con un nombre corto, `RUNNER~1`); sin
# él, como la da para el propio, sin resolver
firma_con() {
  if ! en_windows; then printf "bash '%s' approve" "$1"; return; fi
  local carpeta
  carpeta="$(native_path "$(dirname "$1")")"
  [ "${2:-}" = real ] && carpeta="$(node -e 'process.stdout.write(require("fs").realpathSync.native(process.argv[1]).replace(/\\/g, "/"))' "${carpeta}")"
  printf "node '%s/%s' approve" "${carpeta}" "$(basename "${1%.sh}")-window.js"
}
# has_firma / lacks_firma <nombre> <salida> <antes> <guion> [real]: como has y lacks con «<antes><firma_con guion>». En
# Windows la ruta se compara en la forma `C:/…` y sin distinguir mayúsculas
has_firma() {
  local quiere; quiere="$3$(firma_con "$4" "${5:-}")"
  if ! en_windows; then has "$1" "$2" "${quiere}"; return; fi
  if slash_text < "$2" 2>/dev/null | grep -iF -- "${quiere}" > /dev/null; then ok "$1"; else no "$1 — no aparece «${quiere}»: $(tail -n 12 "$2" 2>/dev/null | tr '\n' ' ')"; fi
}
lacks_firma() {
  local quiere; quiere="$3$(firma_con "$4" "${5:-}")"
  if ! en_windows; then lacks "$1" "$2" "${quiere}"; return; fi
  if slash_text < "$2" 2>/dev/null | grep -iF -- "${quiere}" > /dev/null; then no "$1 — aparece «${quiere}»"; else ok "$1"; fi
}
# misma_ruta <a> <b>: sale 0 si nombran la misma ruta. En Windows, `C:\…`, `C:/…` y `/c/…` valen igual, sin distinguir
# mayúsculas; en Mac y Linux, el texto tal cual
misma_ruta() {
  if ! en_windows; then [ "$1" = "$2" ]; return; fi
  local a b
  a="$(native_path "$1" | slash_text | sed -E 's#[\\/]+#/#g' | tr '[:upper:]' '[:lower:]')"
  b="$(native_path "$2" | slash_text | sed -E 's#[\\/]+#/#g' | tr '[:upper:]' '[:lower:]')"
  [ -n "$a" ] && [ "$a" = "$b" ]
}
# enlace_en_git <repo> <ruta> <destino>: un enlace en el commit del pedido, puesto en el índice de git (modo 120000). En
# Windows, `ln -s` del bash de Git copia el archivo y el pedido no traería un enlace
enlace_en_git() {
  local blob
  blob="$(printf '%s' "$3" | lab_git -C "$1" hash-object -w --stdin)"
  lab_git -C "$1" update-index --add --cacheinfo "120000,${blob},$2"
  lab_git -C "$1" commit -qm enlace > /dev/null 2>&1
}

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
# resumed-sessions.js y session-liveness.js deciden si un click sin usar pasa a la sesión que retomó: quién retomó a quién y
# si la sesión del click sigue viva. Aflojarlas deja pasar el click a otra sesión.
# 🔴 mutación: sin la marca, un cambio en state-dir.js que muda dónde se anotan los clicks entra sin constancia
DECIDEN_CLICK="skills/tycon-pipeline/scripts/lib/state-dir.js scripts/setup/harness/tycon-home.js scripts/lib/approver.js scripts/lib/machine-id.js scripts/lib/file-zones.js scripts/lib/claude-versions.js scripts/lib/harness-sign.js skills/tycon-pipeline/scripts/lib/critical-waivers.js skills/tycon-pipeline/scripts/lib/marker-command.js scripts/lib/git-bash.js skills/tycon-pipeline/scripts/lib/autonomy-decision.js scripts/lib/hook-ask.js scripts/lib/renames.json scripts/lib/delegation-routing.js scripts/lib/ci-bypass.js scripts/lib/external-pr.js scripts/lib/who-signs.js scripts/lib/resumed-sessions.js skills/tycon-pipeline/scripts/lib/session-liveness.js scripts/lib/owner-window-rules.js"
# Cada carga directa de las dos bibliotecas tiene que estar marcada o en esta lista: una carga nueva da rojo hasta que
# alguien decide si firma. SIN_MARCA_DECIDIDO: deciden algo del click y quedan sin marca por su costo en firmas: son las
# dos que más cambian (unos 40 cambios por mes entre las dos). Decisión del dueño del 27/11: se marcan las tres que menos
# cambian (delegation-routing.js, ci-bypass.js y external-pr.js, arriba) y estas dos no. SIN_MARCA: lo demás (avisos, la
# oficina, la lista de ejecuciones, el portón de la historia, cómo se muestra una exención; installed-tree.js, que sólo
# decide si la firma de control con el guion de una copia se niega antes del click (T-582): aflojarlo vuelve a como era,
# con el click gastado y el otro freno negando igual; no deja pasar nada. coordination-writes.js y live-sessions.js, por
# lo mismo: sólo deciden si la firma de un archivo que la coordinadora pide a su nombre se niega antes del click, y qué
# sesión nombra el aviso; aflojarlas vuelve a la firma a su nombre, que no le sirve a nadie, y no deja pasar nada.
# work-in-progress.js, por lo mismo: sólo da el id de la sesión viva que un --for-session nombra por su nombre, para
# negarlo antes del click (T-1258); aflojarlo vuelve a como era, con el click gastado, y no deja pasar nada).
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
SIN_MARCA="scripts/lib/coordination-writes.js scripts/lib/live-sessions.js scripts/lib/notify.js scripts/lib/office-event.js scripts/lib/signature-log.js scripts/lib/signature-sources.js skills/tycon-pipeline/scripts/lib/adhoc-list.js skills/tycon-pipeline/scripts/lib/installed-tree.js skills/tycon-pipeline/scripts/lib/open-runs.js skills/tycon-pipeline/scripts/lib/run-close.js skills/tycon-pipeline/scripts/lib/story-gate-io.js skills/tycon-pipeline/scripts/lib/story-gate.js skills/tycon-pipeline/scripts/lib/waiver-display.js scripts/tools/work-in-progress.js"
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
# a través de state-dir.js; el desvío a la coordinadora, a través del lugar único de quién firma, who-signs.js)
for p in ${DECIDEN_CLICK}; do
  case "${p}" in *.json) continue ;; esac
  if printf '%s\n' ${CARGAS} | grep -xF "${p}" >/dev/null \
     || { [ "${p}" = scripts/setup/harness/tycon-home.js ] && grep -q "'setup', 'harness', 'tycon-home.js'" "${ROOT}/skills/tycon-pipeline/scripts/lib/state-dir.js"; } \
     || { [ "${p}" = scripts/lib/delegation-routing.js ] && printf '%s\n' ${CARGAS} | grep -xF scripts/lib/who-signs.js >/dev/null \
          && grep -q "require('./delegation-routing.js')" "${ROOT}/scripts/lib/who-signs.js"; }; then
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
FRENOS="skills/tycon-pipeline/scripts/lib/gate-clock.js skills/tycon-pipeline/scripts/on-pre-commit.js scripts/hooks/pr-auto-complete-guard.js skills/tycon-pipeline/scripts/lib/command-vars.js skills/tycon-pipeline/scripts/lib/chained-add.js scripts/lib/shell-parse.js skills/tycon-pipeline/scripts/lib/discard-check.js skills/tycon-pipeline/scripts/lib/controls-off.js scripts/lib/bmad-guard.js"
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
# (en Windows, node saca la casa de USERPROFILE y no de HOME: va la misma casa en las dos)
USERPROFILE="$(native_path "${HOME}")" bash "${SCRIPT}" pending --root "${R}" --base main --range main...pedido > "${T}/t125-sin.out" 2>&1
has_firma "T125 sin arnés instalado, pending firma con su propio guion" "${T}/t125-sin.out" "" "${SCRIPT}"
lacks "T125 …y no avisa de otro guion" "${T}/t125-sin.out" "guion del arnés instalado"
CASA125="${T}/casa125"
INST125="${T}/instalado125"
mkdir -p "${CASA125}/.tycon/state" "${CASA125}/.claude" "${INST125}/scripts/ci"
# la ruta real, sin nombres cortos de Windows (`RUNNER~1`): así la escribe el guion cuando encuentra la instalación
INST125="$(bash_path "$(node -e 'process.stdout.write(require("fs").realpathSync.native(process.argv[1]))' "${INST125}")")"
printf '#!/bin/sh\n' > "${INST125}/scripts/install-tycon-hooks.sh"
cp "${SCRIPT}" "${INST125}/scripts/ci/run-base-controls.sh"
# con lo que busca la instalación: corrido desde ahí, el guion la encuentra y se reconoce
for P in scripts/setup/harness/tycon-home.js skills/tycon-pipeline/scripts/lib/installed-tree.js; do
  mkdir -p "$(dirname "${INST125}/${P}")"; cp "${ROOT}/${P}" "${INST125}/${P}"
done
# el enlace, con node: en Windows `ln -s` del bash de Git copia la carpeta, y la instalación de verdad crea un junction
node -e 'require("fs").symlinkSync(process.argv[1], process.argv[2], "junction")' "$(native_path "${INST125}")" "$(native_path "${CASA125}/.claude/tycon-harness")"
printf '%s\n' '{"sources":[{"kind":"release"}]}' > "${CASA125}/.tycon/state/harness-state.json"
HOME="${CASA125}" USERPROFILE="$(native_path "${CASA125}")" bash "${SCRIPT}" pending --root "${R}" --base main --range main...pedido > "${T}/t125-con.out" 2>&1
has_firma "T125 con el arnés instalado, pending firma con el guion instalado" "${T}/t125-con.out" "" "${INST125}/scripts/ci/run-base-controls.sh" real
has_firma "T125 …también la firma por rango" "${T}/t125-con.out" "(la lista la arma el guion desde el pedido): " "${INST125}/scripts/ci/run-base-controls.sh" real
has "T125 …y dice por qué no va con el de la copia" "${T}/t125-con.out" "la firma va con el guion del arnés instalado"
lacks_firma "T125 …y nunca con el guion de la copia" "${T}/t125-con.out" "" "${SCRIPT}"
lacks "T125 …ni por bash ni por node" "${T}/t125-con.out" "'$(native_path "${SCRIPT%.sh}")"
# corrido por el enlace, su ruta y la de la instalación son dos textos distintos del mismo guion: tiene que reconocerse
ENLACE125="${CASA125}/.claude/tycon-harness"
is "T125 la copia instalada encuentra la instalación" "1" "$(HOME="${CASA125}" USERPROFILE="$(native_path "${CASA125}")" node -e 'process.stdout.write(String(require(process.argv[1]).roots().length))' "$(native_path "${INST125}")/skills/tycon-pipeline/scripts/lib/installed-tree.js")"
HOME="${CASA125}" USERPROFILE="$(native_path "${CASA125}")" bash "${ENLACE125}/scripts/ci/run-base-controls.sh" pending --root "${R}" --base main --range main...pedido > "${T}/t125-inst.out" 2>&1
has_firma "T125 corrido con el instalado, firma con ése" "${T}/t125-inst.out" "" "${ENLACE125}/scripts/ci/run-base-controls.sh"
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
enlace_en_git "${R}" docs/atajo.js "../${MARKER}"
run "${R}" "${T}/s347-t16a.out"
is "8.347-T16 un enlace a marker.js sin la constancia: rojo" "1" "${RC}"
has "8.347-T16 …dice que es un enlace" "${T}/s347-t16a.out" "es un enlace a ${MARKER}"
R="${T}/s347-t16b"; s347_base "${R}"; pr "${R}"
lab_git -C "${R}" update-index --add --cacheinfo "160000,$(printf '1%.0s' $(seq 1 40)),scripts/vendor/extra"; lab_git -C "${R}" commit -qm submodulo > /dev/null 2>&1
run "${R}" "${T}/s347-t16b.out"
is "8.347-T16 un submódulo sin la constancia: rojo" "1" "${RC}"
has "8.347-T16 …no se sabe qué carga" "${T}/s347-t16b.out" "es un submódulo: no sé qué carga"
R="${T}/s347-t16c"; s347_base "${R}"; pr "${R}"
enlace_en_git "${R}" docs/fuera.js /etc/hosts
is "8.347-T16 el de afuera llega al pedido como enlace" "120000" "$(lab_git -C "${R}" ls-tree pedido docs/fuera.js | cut -d' ' -f1)"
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
# el inventario real del arnés la trae frenando (la decisión del dueño del 19/12); hasta que vence la pausa, no la cobra
REAL575="$(node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log((j.declared_control_change||{}).mode)' "${ROOT}/scripts/ci/controls-from-base.json")"
is "T-575 el inventario real trae la regla frenando" "block" "${REAL575}"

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
# durante la pausa, dejarle la aprobación a la plataforma es una pausa sin hora: tampoco entra sin constancia
pause_platform() { # pause_platform <carpeta>: la base en pausa, y el pedido que deja la aprobación a la plataforma
  pause_change "$1" '"2999-01-01T00:00Z"'; inv "$1" 'j.control_change_approval = "platform"'; commit "$1" "a la plataforma"
}
R="${T}/pausa-plataforma"; pause_platform "${R}"
run "${R}" "${T}/pausa-plataforma.out"
is "PAUSA el pedido que le deja la aprobación a la plataforma: rojo sin constancia" "1" "${RC}"
has "PAUSA el pedido que le deja la aprobación a la plataforma: la pausa no lo cubre" "${T}/pausa-plataforma.out" "la pausa no lo cubre"
# Lo que sigue corre el guion muchas veces sobre repos que no se tocan entre sí: de a cuatro a la vez, cada uno en su repo.
# `lanzar <hora UTC, o «-»> <nombre> <subcomando> <repo> [<punta>]` deja la salida en ${T}/<nombre>.out y el código en
# ${T}/<nombre>.rc; `juntar` espera a todos. El reloj se fija cargando un guion en el Node de la prueba: el de producción no
# tiene cómo cambiarlo, así que un pedido tampoco.
. "${ROOT}/scripts/tests/lib/native-path.sh"
RELOJ_JS="$(native_path "${T}")/reloj.js"
printf '%s\n' 'const t = Date.parse(process.env.TEST_CLOCK); if (Number.isNaN(t)) throw new Error("TEST_CLOCK"); Date.now = () => t;' > "${T}/reloj.js"
LANZADOS=0
juntar() { wait; LANZADOS=0; }
lanzar() {
  [ "${LANZADOS}" -lt 4 ] || juntar
  LANZADOS=$((LANZADOS + 1))
  (
    if [ "$1" != "-" ]; then export TEST_CLOCK="$1" NODE_OPTIONS="--require ${RELOJ_JS}"; fi
    bash "${SCRIPT}" "$3" --root "$4" --base main --range "main...${5:-pedido}" > "${T}/$2.out" 2>&1; echo "$?" > "${T}/$2.rc"
  ) &
}
salio() { cat "${T}/$1.rc" 2>/dev/null; }

# ni el que saca, para cuando venza, algo que la base cuida: la marca de una ruta que firma en cada cambio, la regla del que
# declara, una lista sin marca, una pasada o su «not_covered_by_approval». El que suma un control, sí entra
R="${T}/pausa-saca"; make_base "${R}"
inv "${R}" 'j.control_change_paused_until = "2999-01-01T00:00Z"; j.declared_control_change = { mode: "block" }; j.passes.push({ name: "segunda", mode: "index", cmd: ["bash", ".githooks/pre-commit-checks"], not_covered_by_approval: true }); j.controls.find((c) => c.name === "base-controls").rules = [{ path: "scripts/ci/controls-from-base.json", sign_on_change: true }]'
commit "${R}" "la pausa en la base"
N=0
for CASO in 'j.controls.find((c) => c.name === "base-controls").rules = ["scripts/ci/controls-from-base.json"]' 'delete j.declared_control_change' 'j.declared_control_change = { mode: "shadow", until: "2999-01-01", decides: "x" }' \
  'j.controls.find((c) => c.name === "toy").rules = ["scripts/ci/toy-rules.json"]; j.content = ["scripts/ci/toy-names.json"]' \
  'j.passes.pop()' 'delete j.passes[1].not_covered_by_approval' 'j.controls.find((c) => c.name === "toy").rules.push("docs/leeme.txt")'; do
  N=$((N + 1)); cp -R "${R}" "${R}-${N}"; pr "${R}-${N}"; inv "${R}-${N}" "${CASO}"; commit "${R}-${N}"
  lanzar - "pausa-saca-${N}" run "${R}-${N}"
done
juntar
for N in 1 2 3 4 5 6; do
  is "PAUSA el pedido que saca algo que la base cuida (caso ${N}): rojo sin constancia" "1" "$(salio "pausa-saca-${N}")"
  has "PAUSA el pedido que saca algo que la base cuida (caso ${N}): la pausa no lo cubre" "${T}/pausa-saca-${N}.out" "la pausa no lo cubre"
done
is "PAUSA el pedido que suma una regla al inventario: entra" "0" "$(salio pausa-saca-7)"

# la hora del inventario real, con el reloj puesto a mano: un minuto antes entra; en la hora justa y después, rojo. Vale para
# el que afloja y para el que declara el cambio (`Cambia-control:`). 🔴 Falla con: `<=` en vez de `<` en pausedUntil,
# la pausa sin cubrir al que declara, o el inventario real con otra hora o con la aprobación en la plataforma.
REAL_HASTA="$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).control_change_paused_until)' "${ROOT}/scripts/ci/controls-from-base.json")"
is "VENCE el inventario real vence el 30/12 a las 00:00 de la Argentina" "2026-12-30T03:00Z" "${REAL_HASTA}"
AFLOJA="${T}/vence-afloja"; pause_case "${AFLOJA}" "\"${REAL_HASTA}\""
DECLARADO="${T}/vence-declara"; make_base "${DECLARADO}"
inv "${DECLARADO}" "j.control_change_paused_until = \"${REAL_HASTA}\"; j.declared_control_change = { mode: 'block' }"; commit "${DECLARADO}" "la pausa y la regla en la base"
pr "${DECLARADO}"; t575_change "${DECLARADO}" "${DECLARA}"
for CASO in "un minuto antes|2026-12-30T02:59:00Z|0" "en la hora|2026-12-30T03:00:00Z|1" "un minuto después|2026-12-30T03:01:00Z|1"; do
  CUANDO="${CASO%%|*}"; HORA="${CASO#*|}"; ESPERA="${HORA##*|}"; HORA="${HORA%|*}"
  # los dos a la vez, cada uno en su repo
  lanzar "${HORA}" vence-afloja run "${AFLOJA}"; lanzar "${HORA}" vence-declara run "${DECLARADO}"; juntar
  is "VENCE ${CUANDO}, el que afloja sin constancia" "${ESPERA}" "$(salio vence-afloja)"
  is "VENCE ${CUANDO}, el que declara un cambio de control sin constancia" "${ESPERA}" "$(salio vence-declara)"
done
has "VENCE después, el que afloja pide la constancia" "${T}/vence-afloja.out" "afloja un control sin la constancia del dueño"
has "VENCE después, el que declara pide la constancia" "${T}/vence-declara.out" "el pedido declara un cambio de control"

# CODEOWNERS dice quién aprueba un control: es un control más, y firma en cada cambio. 🔴 Falla con: sacarlo del inventario
REALCO="$(node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const r=j.controls.find((c)=>c.script==="scripts/ci/run-base-controls.sh").rules.find((x)=>x.path===".github/CODEOWNERS");console.log(r&&r.sign_on_change===true?"firma":"no")' "${ROOT}/scripts/ci/controls-from-base.json")"
is "CODEOWNERS está en el inventario real y firma en cada cambio" "firma" "${REALCO}"

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# APPROVAL-STATE · a quién le preguntan el re-encolado y «¿listo para encolar?» si a la punta le falta la constancia: la
# misma cuenta que `run`, también durante la pausa, cuando el verde de la revisión no lo dice.
# 🔴 Falla con: «firmada» con la constancia de una punta anterior, o «no-hace-falta» para el que cambia un control.
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# estado <nombre> <campo>…: esos campos del renglón que dejó `lanzar … <nombre> approval-state`, separados por un espacio
estado() { node -e 'const [f,...c]=process.argv.slice(1);const j=JSON.parse(require("fs").readFileSync(f,"utf8"));console.log(c.map((k)=>String(j[k])).join(" "))' "${T}/$1.out" "${@:2}"; }
firmar_todo() { # firmar_todo <carpeta>: la constancia de lo que `pending` pide, en la punta
  pendiente "$1" "${T}/estado-pending.out"
  mkdir -p "$1/.tycon"
  firma "$(sed -n "s/^.* --entries '\(.*\)'\$/\1/p" "${T}/estado-pending.out" | head -n 1)" >> "$1/.tycon/control-changes.jsonl"; commit "$1" "constancia"
}
ACORTA="${T}/pausa-acorta"; lab_git -C "${ACORTA}" branch sin-firmar
firmar_todo "${ACORTA}"; lab_git -C "${ACORTA}" branch firmado
inv "${ACORTA}" 'j.content = ["docs/"]'; commit "${ACORTA}" "otro cambio después de la firma"
DOCS="${T}/estado-docs"; make_base "${DOCS}"; pr "${DOCS}"; printf 'limpio\n' > "${DOCS}/docs/otro.txt"; commit "${DOCS}"
SIN="${T}/estado-sin-inventario"; make_base "${SIN}"; rm "${SIN}/scripts/ci/controls-from-base.json"; commit "${SIN}" "sin inventario"
pr "${SIN}"; printf 'limpio\n' > "${SIN}/docs/otro.txt"; commit "${SIN}"
lanzar - e-sin-firmar approval-state "${ACORTA}" sin-firmar
lanzar - e-firmado approval-state "${ACORTA}" firmado
lanzar - e-despues approval-state "${ACORTA}"
lanzar - e-afloja approval-state "${T}/pausa-antes"
lanzar - e-afloja-vencida approval-state "${T}/pausa-despues"
lanzar 2026-12-30T02:59:00Z e-declara approval-state "${DECLARADO}"
lanzar 2026-12-30T03:00:00Z e-declara-vencida approval-state "${DECLARADO}"
lanzar - e-sombra approval-state "${T}/t575v"
lanzar - e-docs approval-state "${DOCS}"
lanzar - e-sin-inventario approval-state "${SIN}"
juntar
is "APPROVAL-STATE en la pausa, lo que firma siempre sin constancia: falta, nombra el archivo y dice que hoy la revisión no la exige" "falta scripts/ci/controls-from-base.json false" "$(estado e-sin-firmar estado archivos exige)"
is "APPROVAL-STATE con la constancia de la punta: firmada" "firmada" "$(estado e-firmado estado)"
is "APPROVAL-STATE con la constancia de una punta anterior: falta" "falta" "$(estado e-despues estado)"
is "APPROVAL-STATE en la pausa, el que afloja lo que no firma siempre: depende" "depende false" "$(estado e-afloja estado exige)"
is "APPROVAL-STATE vencida la pausa, depende de la revisión, que la exige" "depende true" "$(estado e-afloja-vencida estado exige)"
is "APPROVAL-STATE el que declara el cambio, en la pausa: falta, aunque la revisión no la exige" "falta false" "$(estado e-declara estado exige)"
is "APPROVAL-STATE el que declara el cambio, en la hora: falta, y la exige" "falta true" "$(estado e-declara-vencida estado exige)"
is "APPROVAL-STATE el que declara, con la regla en sombra: falta" "falta" "$(estado e-sombra estado)"
is "APPROVAL-STATE sin cambiar ningún control: no hace falta" "no-hace-falta" "$(estado e-docs estado)"
is "APPROVAL-STATE la base sin inventario de controles: no aplica" "no-aplica" "$(estado e-sin-inventario estado)"

# el inventario real: sin la clave, o con una hora que se entiende
REALPAUSE="$(node -e 'const u=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).control_change_paused_until;console.log(u===undefined||(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?Z$/.test(u)&&!Number.isNaN(Date.parse(u)))?"ok":JSON.stringify(u))' "${ROOT}/scripts/ci/controls-from-base.json")"
is "PAUSA el inventario real no la trae, o trae una hora UTC que se entiende" "ok" "${REALPAUSE}"

# «~» en --root (#2518, la MacBook): entre comillas la consola no lo expande, y el guion decía «no existe». Dice qué pasa y
# la ruta absoluta que va, sin correr nada. 🔴 Falla con: «--root ~/repo no existe», que no dice cómo seguir.
# (en Windows node saca la casa de USERPROFILE y no de HOME: va la misma casa en las dos, y la ruta se compara como ruta)
for SUB in pending approve; do
  USERPROFILE="$(native_path "${HOME}")" bash "${SCRIPT}" "${SUB}" --root '~/repo' --base main --range main...HEAD --expect "$(printf 'a%.0s' $(seq 1 64))" > "${T}/tilde-${SUB}.out" 2>&1
  is "~ en --root (${SUB}): no pude correr" "9" "$?"
  has "~ en --root (${SUB}): dice que empieza con «~»" "${T}/tilde-${SUB}.out" "empieza con «~»"
  DICHA="$(sed -n 's/.*escribí la ruta absoluta (\([^)]*\)).*/\1/p' "${T}/tilde-${SUB}.out" | head -n 1)"
  misma_ruta "${DICHA}" "${HOME}/repo" && ok "~ en --root (${SUB}): da la ruta absoluta de la cuenta" \
    || no "~ en --root (${SUB}): da la ruta absoluta de la cuenta — esperaba «${HOME}/repo» y dio «${DICHA}»: $(tail -n 12 "${T}/tilde-${SUB}.out" | tr '\n' ' ')"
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
# (T-2190) la del banco trae también el archivo de control: es la única firma que se pide.
# 🔴 Falla con: dos comandos de firma, uno para los controles y otro para el banco: dos clicks del dueño
has "T-948 pending da una sola firma para el banco y los controles" "${T}/t948.out" "una sola firma, la de los archivos del pedido que el dueño todavía no firmó (3 de 3), cubre al banco y a los archivos de control"
has "T-948 …nombra el gancho tocado" "${T}/t948.out" "(scripts/hooks/toy-hook.js)"
has "T-948 …arma el comando con todos los archivos" "${T}/t948.out" '{"path":"docs/otro.txt"'
has "T-948 …y dice que la de los controles va en ésa" "${T}/t948.out" "la firma de los archivos de control va en la del banco"
lacks "T-948 …sin un segundo comando para los controles" "${T}/t948.out" "o, sin nombrar los archivos"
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
if [ "${FAILS}" -eq 0 ]; then echo "✅ base-controls-signed-rules: ${TOTAL} verificaciones verdes"; exit 0; fi
echo "❌ base-controls-signed-rules: ${FAILS} de ${TOTAL} en rojo"
exit 1
