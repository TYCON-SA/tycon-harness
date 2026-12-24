#!/usr/bin/env bash
# base-controls-approvals.test.sh — las constancias del dueño en la revisión de un pedido.
#
# Lo que se prueba es scripts/ci/run-base-controls.sh sobre repos de juguete armados con git: dónde vive la firma del
# dueño (un archivo por constancia, el jsonl viejo), lo que no firma nada, la línea delegada y la refirma, lo que entra
# en lo que se firma y las reglas con «sign_on_change».
#
# Una de las tres partes de base-controls.test.sh (T-1244: entera tardaba de 6 a 11 min en una Mac, y con la máquina
# cargada pasaba el tope de 900 s del corredor). El juguete, los ayudantes y la ventana de prueba son los de las tres:
# scripts/tests/lib/base-controls-lab.sh. Sin red y sin nada instalado.
#
#   T19 BaseControls_ApprovalFolder_SignatureInItsOwnFile_Passes — la firma en <carpeta>/<hash>.json vale, y `pending`
#       apunta la firma a la carpeta
#   T20 BaseControls_ApprovalFolder_OldJsonlStillCounts — con la carpeta en el inventario, la firma del jsonl viejo vale
#   T21 BaseControls_ApprovalFolder_BadOrMisnamedFile_SignsNothing — no firma nada: un archivo que no es JSON, uno cuyo
#       nombre no es su hash, uno cuyas reglas no dan su hash (también una línea del jsonl), uno en una subcarpeta, y
#       una firma sana de otro cambio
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
#
# stable-data: los commits los crea lab_git de lib/base-controls-lab.sh, que exporta GIT_AUTHOR_DATE y
# GIT_COMMITTER_DATE fijas y apaga el mantenimiento automático de git.
#
# Portable (`requiere: []`). Correr: bash scripts/tests/base-controls-approvals.test.sh

set -uo pipefail
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib/base-controls-lab.sh"

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# T19-T24 · una firma por archivo: dos pedidos firmados no chocan en el registro
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# carpeta_base <carpeta>: el juguete con la carpeta de constancias primero y el jsonl viejo después; el pedido afloja la
# lista y deja en ENTRIES lo que hay que firmar
# (CARPETA, la carpeta de constancias, está en lib/base-controls-lab.sh: la usa también base-controls-signed-rules.test.sh)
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
# el enlace va al índice (modo 120000) y no por `ln -s`: en el bash de Git `ln -s` copia, y la copia es una firma sana
caso enlace; firma "${ENTRIES}" > "${R}/docs/firma-aparte.json"; lab_git -C "${R}" add docs/firma-aparte.json
lab_git -C "${R}" update-index --add --cacheinfo "120000,$(printf '%s' ../../docs/firma-aparte.json | lab_git -C "${R}" hash-object -w --stdin),${CARPETA}${H}.json"
lab_git -C "${R}" commit -qm enlace > /dev/null 2>&1
bash "${SCRIPT}" run --root "${R}" --base main --range main...t21-enlace > "${T}/t21-enlace.out" 2>&1; RC=$?
is "T21 enlace: no firma nada (rojo)" "1" "${RC}"
has "T21 enlace: el aviso nombra el archivo" "${T}/t21-enlace.out" "${CARPETA}${H}.json"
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
# (t55_base está en lib/base-controls-lab.sh: la usa también base-controls-signed-rules.test.sh)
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
# (pendiente está en lib/base-controls-lab.sh: la usa también base-controls-signed-rules.test.sh)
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

# BaseControls_WholeListSignature_CoversTheControls @fix-T-2190: la constancia de todo lo que cambia el pedido (la que
# pide el banco de la base) cubre también los archivos de control: no hace falta otra firma con sólo ésos. Traer main no
# la vence; volver a la base uno de los archivos firmados, sí.
# 🔴 Falla con: la firma de la lista entera que no cubre la regla porque trae archivos que no son de control: dos firmas
R="${T}/lista-entera"; firmado_base "${R}"
printf 'notas\n' > "${R}/docs/notas.txt"; commit "${R}" "un archivo que no es de control"
EL="$(node -e 'const { execFileSync: x } = require("child_process"); const [r] = process.argv.slice(1);
  const ps = x("git", ["-C", r, "diff", "--name-only", "main...pedido"], { encoding: "utf8" }).split("\n").filter(Boolean);
  console.log(JSON.stringify(ps.map((p) => ({ path: p, blob: x("git", ["-C", r, "rev-parse", `pedido:${p}`], { encoding: "utf8" }).trim() }))))' "${R}")"
if node -e 'const e=JSON.parse(process.argv[1]);process.exit(e.length===3&&e.some((x)=>x.path==="docs/notas.txt")?0:1)' "${EL}" 2>/dev/null; then ok "WholeListSignature: la lista entera trae la regla y los otros dos"; else no "WholeListSignature: la lista entera trae la regla y los otros dos — dio ${EL}"; fi
mkdir -p "${R}/${CARPETA}"; firma "${EL}" > "${R}/${CARPETA}$(hash_de "${EL}").json"; commit "${R}" "la firma del dueño de todo el pedido"
run "${R}" "${T}/lista-entera.run1"
is "WholeListSignature: con la firma de la lista entera, verde" "0" "${RC}"
pendiente "${R}" "${T}/lista-entera.p"
has "WholeListSignature: pending no pide otra firma" "${T}/lista-entera.p" "no hace falta firmar: el dueño ya firmó cada archivo tal como está"
lacks "WholeListSignature: …ni imprime el comando" "${T}/lista-entera.p" "approve --root"
lab_git -C "${R}" checkout -q main; printf 'otro\n' > "${R}/docs/otro.txt"; commit "${R}" "main cambia otro archivo"
lab_git -C "${R}" checkout -q pedido; lab_git -C "${R}" merge -q --no-edit main > /dev/null 2>&1
run "${R}" "${T}/lista-entera.run2"
is "WholeListSignature: traer main no la vence" "0" "${RC}"
# un archivo que no es de control, cambiado después de la firma: la regla ya no queda cubierta por ésa
# 🔴 Falla con: la firma que sigue cubriendo la regla aunque lo firmado junto ya no es lo que vio el dueño
printf 'notas, otras\n' > "${R}/docs/notas.txt"; commit "${R}" "cambia uno de los firmados que no es de control"
run "${R}" "${T}/lista-entera.run3"
is "WholeListSignature: cambiar después un archivo firmado junto vence la firma" "1" "${RC}"
pendiente "${R}" "${T}/lista-entera.p2"
has "WholeListSignature: …y pending pide la firma otra vez" "${T}/lista-entera.p2" "approve --root"
rm -f "${R}/docs/notas.txt"; commit "${R}" "vuelve a la base uno de los firmados"
run "${R}" "${T}/lista-entera.run4"
is "WholeListSignature: volver a la base un archivo firmado vence la firma" "1" "${RC}"

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
# La firma se pide con la ruta completa del guion: el comando corre desde cualquier carpeta
# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
R="${T}/ruta"; make_base "${R}"; pr "${R}"
printf '%s\n' '{ "mode": "block", "allow": ["docs/permitido.txt", "docs/malo.txt"] }' > "${R}/scripts/ci/toy-rules.json"
printf 'PROHIBIDO\n' > "${R}/docs/malo.txt"; commit "${R}"
# el guion, entre comillas simples como lo escribe el comando impreso
sq() { printf "'%s'" "${1//\'/\'\\\'\'}"; }
# en Windows la firma desde la sesión entra por node (run-base-controls-window.js), y la ruta del guion sale como la
# ve node después del bash de Git (`D:/a/…` o `/d/a/…`): la prueba lee la ruta del comando impreso y mira que sea la
# carpeta del guion, como la ve bash
ON_WINDOWS=0; [ "$(node -p process.platform)" = win32 ] && ON_WINDOWS=1
node_root_form() { node -e 'process.stdout.write(require("path").resolve(process.argv[1]))' "$1"; }
if [ "${ON_WINDOWS}" = 1 ]; then SESSION_PROGRAM=node; SESSION_ENTRY=run-base-controls-window.js; CI_LAUNCH="node scripts/ci/run-base-controls-window.js"
else SESSION_PROGRAM=bash; SESSION_ENTRY=run-base-controls.sh; CI_LAUNCH="bash scripts/ci/run-base-controls.sh"; fi
same_dir() { [ -n "$1" ] && [ "$(cd "$(dirname "$1")" 2> /dev/null && pwd)" = "$(cd "$(dirname "$2")" && pwd)" ]; }

# T1 BaseControls_Pending_PrintsAbsoluteScriptPath @story-8.237 @ac-1
( cd "${T}" && bash "${SCRIPT}" pending --root "${R}" --base main --range main...pedido ) > "${T}/ruta-pending.out" 2>&1
P1="$(sed -n "s/^la firma, desde la sesión (el dueño la aprueba en la ventana de permiso, o, donde la ventana no llega, con su click en el cuadro de opciones o su «aprobado»): ${SESSION_PROGRAM} '\([^']*\)' approve --root .*\$/\1/p" "${T}/ruta-pending.out" | head -n 1)"
if [ "${P1##*/}" = "${SESSION_ENTRY}" ] && same_dir "${P1}" "${SCRIPT}"; then ok "T1 Pending_PrintsAbsoluteScriptPath: el comando de la sesión lleva la ruta completa"
else no "T1 Pending_PrintsAbsoluteScriptPath: el comando de la sesión no nombra la carpeta del guion: «${P1}»"; fi
# en Mac y Linux el comando sale igual que siempre, letra por letra
[ "${ON_WINDOWS}" = 1 ] || has "T1 …en Mac y Linux, el mismo comando de siempre" "${T}/ruta-pending.out" "la firma, desde la sesión (el dueño la aprueba en la ventana de permiso, o, donde la ventana no llega, con su click en el cuadro de opciones o su «aprobado»): bash $(sq "${SCRIPT}") approve --root $(sq "${R}") --base 'main' --out"
lacks "T1 …y no le da la terminal a la sesión (T-453)" "${T}/ruta-pending.out" "en su terminal"
lacks "T1 …ninguno con la ruta relativa" "${T}/ruta-pending.out" "bash scripts/ci/run-base-controls.sh approve"

# T2 BaseControls_PrintedCommand_RunsFromAnotherFolder @story-8.237 @ac-2: el guion en una carpeta con espacio y apóstrofo,
# y el comando impreso corrido desde otra carpeta (con `classify`, que no firma nada)
OBRIEN="${T}/arnés de O'Brien"; mkdir -p "${OBRIEN}/scripts/ci"; cp "${SCRIPT}" "${OBRIEN}/scripts/ci/run-base-controls.sh"
# la entrada de node va al lado del guion, como en el arnés instalado: en Windows el comando impreso la nombra
cp "$(dirname "${SCRIPT}")/run-base-controls-window.js" "${OBRIEN}/scripts/ci/run-base-controls-window.js"
( cd "${OBRIEN}" && bash scripts/ci/run-base-controls.sh pending --root "${R}" --base main --range main...pedido ) > "${T}/obrien-pending.out" 2>&1
LINEA="$(sed -n 's/^la firma, desde la sesión ([^)]*): //p' "${T}/obrien-pending.out" | head -n 1)"
case "${LINEA}" in
  "${SESSION_PROGRAM} '"*"/arnés de O'\\''Brien/scripts/ci/${SESSION_ENTRY}' approve "*) ok "T2 PrintedCommand_RunsFromAnotherFolder: el comando nombra la copia, con el apóstrofo escapado" ;;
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
has "T3 …y el motivo trae el comando de la terminal entero" "${T}/ruta-approve.out" "/run-base-controls.sh' approve --root $(sq "$(node_root_form "${R}")") --base 'main' --out '.tycon/control-changes.jsonl' --entries '${ENTRIES}' --terminal"
P3="$(sed -n "s/^.*bash '\([^']*\)' approve --root .* --terminal.*\$/\1/p" "${T}/ruta-approve.out" | head -n 1)"
if [ "${P3##*/}" = run-base-controls.sh ] && same_dir "${P3}" "${SCRIPT}"; then ok "T3 …con la ruta completa del guion"
else no "T3 …el comando de la terminal no nombra la carpeta del guion: «${P3}»"; fi
[ "${ON_WINDOWS}" = 1 ] || has "T3 …en Mac y Linux, el mismo comando de siempre" "${T}/ruta-approve.out" "bash $(sq "${SCRIPT}") approve --root '${R}' --base 'main' --out '.tycon/control-changes.jsonl' --entries '${ENTRIES}' --terminal"
lacks "T3 …no el texto fijo del catálogo" "${T}/ruta-approve.out" "O en tu terminal: run-base-controls.sh approve --terminal"

# T4 BaseControls_CiRejection_KeepsRelativePath @story-8.237 @ac-5: el rojo de la CI no lleva la ruta de la máquina
run "${R}" "${T}/ruta-run.out"
is "T4 CiRejection_KeepsRelativePath: afloja sin constancia: rojo" "1" "${RC}"
has "T4 …el comando sigue relativo, con --root <repo> sin comillas" "${T}/ruta-run.out" "${CI_LAUNCH} approve --root <repo>"
lacks "T4 …sin la ruta de esta máquina" "${T}/ruta-run.out" "${SESSION_ENTRY}' approve"


echo
if [ "${FAILS}" -eq 0 ]; then echo "✅ base-controls-approvals: ${TOTAL} verificaciones verdes"; exit 0; fi
echo "❌ base-controls-approvals: ${FAILS} de ${TOTAL} en rojo"
exit 1
