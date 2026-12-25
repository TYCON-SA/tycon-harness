#!/usr/bin/env bash
# build-bundle.sh — arma la copia del arnés que se mide en Windows y la entrega como un bundle de git.
# Corre en el trabajo de Linux de pipelines/azure-pipelines-windows.yml.
#
# POR QUÉ UN BUNDLE. Lo que se mide es lo que recibe alguien de afuera: el repo público. El agente de Windows tiene que
# CLONARLO: si se le copian los archivos, git no aplica la conversión de finales de línea y la prueba esconde justo ese
# problema. Un bundle es un repo entero en un archivo: viaja como artefacto de la ejecución y se clona con `git clone`.
#
# USO
#   bash scripts/tests/windows/build-bundle.sh --output <carpeta> --source <repo ya armado>
#     --source        empaqueta el HEAD de ese repo (el repo público ya clonado, o uno de laboratorio). Tiene que venir
#                     ENTERO: desde un clon recortado (sin su historia) frena, con ese motivo.
#   El bundle se CLONA acá antes de entregarlo (lo que va a hacer el agente): `git bundle verify` solo no alcanza.
#   Las opciones que armaban la copia desde el repo interno (--harness-ref, --skills-ref, --package, --repo) ya no
#   existen: el arnés ya no arma la copia pública, la copia es el repo público.
#
# DEJA en <carpeta>: harness.bundle y bundle-info.json (qué commit se empaquetó). Nada más: la carpeta de trabajo se
# borra antes de terminar, también si algo falló.
#
# SALIDAS: 0 el bundle quedó y se pudo verificar · 1 no pude armarlo (dice por qué) · 2 uso.
# Sin red. No escribe en el repo que empaqueta.
set -uo pipefail
unset GIT_DIR GIT_INDEX_FILE GIT_WORK_TREE GIT_COMMON_DIR

OUTPUT=""; SOURCE=""
usage() { echo "uso: bash scripts/tests/windows/build-bundle.sh --output <carpeta> --source <repo ya armado>${1:+ — $1}" >&2; exit 2; }
while [ $# -gt 0 ]; do
  case "$1" in
    --output|--source)
      [ $# -ge 2 ] && [ -n "$2" ] || usage
      if [ "$1" = --output ]; then OUTPUT="$2"; else SOURCE="$2"; fi
      shift 2 ;;
    --harness-ref|--skills-ref|--package|--repo) usage "$1 ya no existe: el arnés ya no arma la copia pública; pasá el repo público con --source" ;;
    *) usage ;;
  esac
done
[ -n "${OUTPUT}" ] && [ -n "${SOURCE}" ] || usage

stop() { echo "❌ build-bundle: no pude armar el bundle — $1" >&2; exit 1; }
mkdir -p "${OUTPUT}" || stop "no pude crear ${OUTPUT}"
OUTPUT="$(cd "${OUTPUT}" && pwd)"
WORK="${OUTPUT}/.work"
cleanup() { rm -rf "${WORK}"; }
trap cleanup EXIT
rm -rf "${WORK}" "${OUTPUT}/harness.bundle" "${OUTPUT}/bundle-info.json"
mkdir -p "${WORK}" || stop "no pude crear ${WORK}"

# se empaqueta lo commiteado, tal cual
[ -d "${SOURCE}" ] || stop "--source ${SOURCE} no es una carpeta"
COPY="$(cd "${SOURCE}" && pwd)"
git -C "${COPY}" rev-parse --verify --quiet 'HEAD^{commit}' > /dev/null || stop "${COPY} no es un repo de git con un commit"
# un clon recortado no trae los padres de sus commits: el bundle se arma, pasa `git bundle verify` y después no se
# puede clonar. Se dice acá, con su motivo; más abajo, además, todo bundle se clona antes de entregarlo.
# «No pude saber» no es «no está recortado»: si git no contesta true o false, se frena con lo que dijo.
SHALLOW="$(git -C "${COPY}" rev-parse --is-shallow-repository 2>&1)" || stop "no pude saber si ${COPY} está recortado: $(printf '%s' "${SHALLOW}" | head -n 1)"
case "${SHALLOW}" in
  false) ;;
  true) stop "${COPY} es un clon recortado (sin su historia): un bundle armado desde ahí no se puede clonar — hay que traerlo entero" ;;
  *) stop "no pude saber si ${COPY} está recortado: git contestó «$(printf '%s' "${SHALLOW}" | head -n 1)»" ;;
esac

# El bundle lleva HEAD y la rama main: así el clon queda con una rama y con su checkout hecho.
# No se toca el repo que pasaron: la rama main se arma en un clon de trabajo.
BRANCH_REPO="${WORK}/source-copy"
git clone --quiet "${COPY}" "${BRANCH_REPO}" || stop "no pude clonar ${COPY}"
git -C "${BRANCH_REPO}" checkout --quiet -B main || stop "no pude dejar la copia con una rama main"
COPY_SHA="$(git -C "${BRANCH_REPO}" rev-parse HEAD)" || stop "no pude leer el commit de la copia"
git -C "${BRANCH_REPO}" bundle create --quiet "${OUTPUT}/harness.bundle" HEAD main || stop "git bundle create falló"
# Desde acá, un `stop` no deja un bundle a medio verificar en la carpeta de entrega.
refuse() { rm -f "${OUTPUT}/harness.bundle" "${OUTPUT}/bundle-info.json"; stop "$1"; }
git bundle verify --quiet "${OUTPUT}/harness.bundle" > /dev/null 2>&1 || git -C "${BRANCH_REPO}" bundle verify --quiet "${OUTPUT}/harness.bundle" > /dev/null 2>&1 || refuse "el bundle no pasa git bundle verify"
# La prueba que vale es la que va a hacer el agente: clonarlo. `git bundle verify` da por bueno un bundle al que le
# faltan objetos que el repo donde se verifica tampoco tiene.
CLONE_ERR="$(git clone --quiet --bare "${OUTPUT}/harness.bundle" "${WORK}/clone-check.git" 2>&1)" || refuse "el bundle no se puede clonar: $(printf '%s' "${CLONE_ERR}" | head -n 1)"
CLONED_SHA="$(git -C "${WORK}/clone-check.git" rev-parse --verify --quiet 'refs/heads/main^{commit}')" || refuse "el clon del bundle no trae la rama main"
[ "${CLONED_SHA}" = "${COPY_SHA}" ] || refuse "el clon del bundle quedó en ${CLONED_SHA} y la copia es ${COPY_SHA}"
rm -rf "${WORK}/clone-check.git"
# los bloques de instalación: en la referencia; una copia anterior los trae en la portada
[ -f "${BRANCH_REPO}/getting-started/reference.md" ] || [ -f "${BRANCH_REPO}/.github/README.md" ] || [ -f "${BRANCH_REPO}/README.md" ] || refuse "la copia no trae ni su referencia (getting-started/reference.md) ni su portada (.github/README.md): el paso de instalación no tendría qué leer"

node -e '
  const [file, copy] = process.argv.slice(1);
  require("fs").writeFileSync(file, JSON.stringify({ copy_commit: copy, created: new Date().toISOString() }, null, 2) + "\n");
' "${OUTPUT}/bundle-info.json" "${COPY_SHA}" || refuse "no pude escribir bundle-info.json"

cleanup
echo "✅ build-bundle: ${OUTPUT}/harness.bundle · copia ${COPY_SHA}"
