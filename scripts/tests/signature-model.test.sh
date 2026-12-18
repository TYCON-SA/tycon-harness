#!/usr/bin/env bash
# signature-model.test.sh — los modelos formales de docs/signature-model/ siguen dando lo que esperan.
#
# POR QUÉ. Los modelos TLA+ de las firmas, el carril, el turno pesado, las sesiones, el relevo, la cola de pedidos, el
# tablero y la actualización encontraron fallas reales. Un modelo que no se corre envejece: cambia un .tla o su .cfg, o
# cambia la versión de TLC, y nadie se entera de que una propiedad que decía «se cumple» ya no da eso. Esta suite corre
# docs/signature-model/run.sh, que compara la salida de cada chequeo con la que su .cfg dice esperar (su primera línea).
# La corre el nocturno de suites; en un pedido, la validación la elige si el cambio toca la carpeta de los modelos.
# (Que un pedido toque el CÓDIGO que un modelo describe lo avisa otra pieza: scripts/ci/modeled-files.js.)
#
# QUÉ NECESITA. Java 11 o más y tla2tools.jar. El jar se busca en TYCON_MODEL_CHECKER_JAR, después en ~/.tycon/tools/tla2tools.jar
# (donde lo deja quien mantiene los modelos); si no está, se baja una versión fija (JAR_URL) de la página de versiones del
# proyecto TLA+ y se comprueba su sha256 (JAR_SHA) antes de usarla: la última versión se vuelve a publicar con el mismo
# nombre, y su huella cambia.
# Java: el `java` del PATH si arranca y es 11 o más; si no, el de ~/.tycon/tools/jdk. Sin un Java así, o sin poder bajar
# el jar, sale NO MEDIDO, nunca verde (con un Java viejo TLC no arranca, y eso no es un modelo roto).
#
# Correr:   bash scripts/tests/signature-model.test.sh
set -u
RAIZ="$(cd "$(dirname "$0")/../.." && pwd)"
MODELOS="${RAIZ}/docs/signature-model"
T="$(mktemp -d "${TMPDIR:-/tmp}/signature-model.XXXXXX")"
trap 'rm -rf "$T"' EXIT
nomedido() { echo "  NO MEDIDO — $1"; exit 0; }

JAR_URL="https://github.com/tlaplus/tlaplus/releases/download/v1.7.4/tla2tools.jar"
JAR_SHA=936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88

[ -x "${MODELOS}/run.sh" ] || { echo "  MAL  — falta ${MODELOS}/run.sh, o no se puede ejecutar"; exit 1; }

# ── Java ──────────────────────────────────────────────────────────────────────────────────────────────────────────
# sale 0 si el java de $1 arranca y es 11 o más (la versión vieja se escribe «1.<n>…»: su número es el segundo)
java_sirve() {
  local v m
  v="$("$1" -version 2>&1 | sed -n '1s/.*version "\([^"]*\)".*/\1/p')"
  m="${v%%[!0-9]*}"
  [ "${m}" = "1" ] && m="$(echo "${v}" | cut -d. -f2)"
  case "${m}" in ''|*[!0-9]*) return 1 ;; esac
  [ "${m}" -ge 11 ]
}
JAVA_DIR=""
JDK="${HOME}/.tycon/tools/jdk/Contents/Home/bin"
if command -v java >/dev/null 2>&1 && java_sirve java; then :
elif [ -x "${JDK}/java" ] && java_sirve "${JDK}/java"; then JAVA_DIR="${JDK}"
else
  nomedido "no hay un Java 11 o más que arranque (ni el del PATH ni ~/.tycon/tools/jdk): TLC lo pide"
fi

# ── el jar ────────────────────────────────────────────────────────────────────────────────────────────────────────
sha256() { if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi; }
JAR="${TYCON_MODEL_CHECKER_JAR:-}"
if [ -n "${JAR}" ]; then [ -f "${JAR}" ] || nomedido "TYCON_MODEL_CHECKER_JAR=${JAR} no existe"
elif [ -f "${HOME}/.tycon/tools/tla2tools.jar" ]; then JAR="${HOME}/.tycon/tools/tla2tools.jar"
else
  JAR="${T}/tla2tools.jar"
  curl -fsSL --max-time 120 -o "${JAR}" "${JAR_URL}" || nomedido "no pude bajar tla2tools.jar 1.7.4"
  [ "$(sha256 "${JAR}")" = "${JAR_SHA}" ] || { echo "  MAL  — el tla2tools.jar bajado no tiene la huella esperada: no se corre"; exit 1; }
fi

# ── los modelos ───────────────────────────────────────────────────────────────────────────────────────────────────
echo "TLC: ${JAR} · Java: $( { [ -n "${JAVA_DIR}" ] && "${JAVA_DIR}/java" -version 2>&1 || java -version 2>&1; } | head -n 1)"
if [ -n "${JAVA_DIR}" ]; then PATH="${JAVA_DIR}:${PATH}"; fi
PATH="${PATH}" TLA2TOOLS="${JAR}" TMPDIR="${T}" "${MODELOS}/run.sh" > "${T}/salida.txt" 2>&1; rc=$?
cat "${T}/salida.txt"
total=$(grep -c -E '^(ok|FALLA) ' "${T}/salida.txt")
[ "${total}" -gt 0 ] || { echo "  MAL  — run.sh no corrió ningún chequeo"; exit 1; }
if [ "${rc}" -ne 0 ]; then
  echo "  MAL  — ${rc} de ${total} chequeo(s) no dieron lo que esperan: el modelo, su .cfg o la versión de TLC cambió"
  # el final de la salida de TLC de cada uno: la traza del contraejemplo, o el error
  for n in $(sed -n 's/^FALLA \([^:]*\):.*/\1/p' "${T}/salida.txt"); do
    echo "── ${n}"; tail -n 25 "${T}/signature-model/${n}.out" 2>/dev/null | sed 's/^/     /'
  done
  exit 1
fi
echo "  ok   — los ${total} chequeos dan lo que esperan"
exit 0
