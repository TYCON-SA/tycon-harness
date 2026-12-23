#!/usr/bin/env bash
# pull-pinned-image.sh — baja una imagen fijada por huella sin depender de un solo registro, y le da a `docker build`
# una copia del Dockerfile cuyas bases ya están en la máquina.
#
#   bash scripts/ci/pull-pinned-image.sh <imagen@sha256:<64 hex>>
#       Deja la imagen en la máquina e imprime, en un renglón, la referencia con la que quedó.
#   bash scripts/ci/pull-pinned-image.sh --file <Dockerfile> <copia>
#       Baja así cada base del Dockerfile (`FROM <registro>/…@sha256:…`) y escribe la copia con la referencia con la
#       que quedó cada una; el resto del archivo va igual. Si el Dockerfile tiene su `<Dockerfile>.dockerignore`, lo
#       copia al lado de la copia: docker lo busca junto al Dockerfile que arma. Un `FROM ${…}` (una imagen que arma la
#       misma prueba) o el nombre de una etapa no se tocan. Se arma con `docker build -f <copia>`: la base ya está en la
#       máquina con el nombre que la copia dice, y el build no vuelve a pedirla al registro.
#
# Por qué existe: public.ecr.aws a veces corta a las máquinas compartidas de la CI con «429 Too Many Requests · Data
# limit exceeded», y una base que bajaba de un solo registro dejaba en rojo el trabajo entero (y sacaba de la cola
# pedidos ajenos). Una imagen oficial (public.ecr.aws/docker/library/…) se prueba en el orden de abajo: su copia de
# public.ecr.aws, el espejo de Google y Docker Hub, siempre con la misma huella. La huella es el contenido: docker no
# acepta otra cosa al bajar por huella, y esta pieza la comprueba otra vez en lo que quedó. Una imagen de otro
# registro (mcr.microsoft.com, ghcr.io, o de public.ecr.aws fuera de docker/library) no tiene un respaldo conocido con
# la misma huella: baja de su registro, con los mismos tres intentos.
#
# Salida: 0 la imagen (o cada base) está en la máquina · 1 ninguna fuente la dio (cada falla, en la salida de errores)
# · 2 uso. Lo que dice docker va a la salida de errores; en la salida queda sólo la referencia.
#
# Su control: scripts/tests/ci-downloads.test.js (que la principal sea un registro sin corte y los respaldos sólo el
# espejo de Google y Docker Hub, y lo que hace frente a un docker de juguete). La usan el ci.yml (bash 3.2),
# clean-machine.test.sh, site-image.test.js y site-image.yml.
set -u

# las fuentes de una imagen oficial, en orden: la principal (un registro sin corte anónimo) y sus respaldos
PRINCIPAL=public.ecr.aws/docker/library
RESPALDOS="mirror.gcr.io/library docker.io/library"
HUELLA_RE='@sha256:[0-9a-f]{64}$'
# un FROM con su registro escrito y su huella: el prefijo (FROM y --platform), la imagen y lo que sigue (AS <etapa>)
FROM_RE='^(FROM[[:space:]]+(--platform=[^[:space:]]+[[:space:]]+)?)([a-z0-9.-]+\.[a-z0-9-]+/[^[:space:]]+@sha256:[0-9a-f]{64})([[:space:]].*)?$'

# avisar <texto> — a la salida de errores; en la CI, también como aviso del trabajo
avisar() {
  if [ "${GITHUB_ACTIONS:-}" = true ]; then echo "::warning::pull-pinned-image: $1" >&2; else echo "pull-pinned-image: $1" >&2; fi
}

# bajar <imagen> <huella> — la deja en la máquina, con tres intentos, y comprueba su huella; 1 si no
bajar() {
  local imagen="$1" huella="$2" intento
  if ! docker image inspect "${imagen}" > /dev/null 2>&1; then
    for intento in 1 2 3; do
      docker pull "${imagen}" && break
      if [ "${intento}" = 3 ]; then avisar "${imagen%%/*} no dio ${imagen} en 3 intentos"; return 1; fi
      sleep $((intento * 10))
    done
  fi
  docker image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "${imagen}" | grep -q "@${huella}\$" || { avisar "lo que bajó de ${imagen%%/*} no tiene la huella ${huella}"; return 1; }
}

# fijada <imagen> — la baja de la primera fuente que la dé e imprime con cuál quedó; 1 si ninguna
fijada() {
  local imagen="$1" huella resto fuente
  huella="${imagen##*@}"
  case "${imagen}" in
    "${PRINCIPAL}"/*) resto="${imagen#"${PRINCIPAL}"/}" ;;
    *)
      bajar "${imagen}" "${huella}" >&2 || return 1
      echo "${imagen}"; return 0 ;;
  esac
  # shellcheck disable=SC2086 # RESPALDOS es una lista separada por espacios
  for fuente in "${PRINCIPAL}" ${RESPALDOS}; do
    if bajar "${fuente}/${resto}" "${huella}" >&2; then
      [ "${fuente}" = "${PRINCIPAL}" ] || avisar "${resto%%@*} bajó de ${fuente%%/*}, con la misma huella"
      echo "${fuente}/${resto}"; return 0
    fi
  done
  return 1
}

# copiar_dockerfile <Dockerfile> <copia> — la copia con cada base fijada nombrada por la fuente que la dio
copiar_dockerfile() {
  local origen="$1" copia="$2" linea nueva falta=0
  [ -f "${origen}" ] || { echo "pull-pinned-image: no encuentro el Dockerfile ${origen}" >&2; return 2; }
  if ! mkdir -p "$(dirname "${copia}")" || ! : > "${copia}"; then echo "pull-pinned-image: no puedo escribir ${copia}" >&2; return 1; fi
  while IFS= read -r linea || [ -n "${linea}" ]; do
    if [[ "${linea}" =~ ${FROM_RE} ]]; then
      local antes="${BASH_REMATCH[1]}" imagen="${BASH_REMATCH[3]}" despues="${BASH_REMATCH[4]}"
      if nueva="$(fijada "${imagen}")"; then linea="${antes}${nueva}${despues}"; else falta=1; fi
    fi
    printf '%s\n' "${linea}" >> "${copia}"
  done < "${origen}"
  if [ -f "${origen}.dockerignore" ]; then cp "${origen}.dockerignore" "${copia}.dockerignore" || return 1; fi
  [ "${falta}" -eq 0 ]
}

uso() { echo "uso: pull-pinned-image.sh <imagen@sha256:…> · pull-pinned-image.sh --file <Dockerfile> <copia>" >&2; exit 2; }

if [ "${1:-}" = --file ]; then
  [ $# -eq 3 ] || uso
  copiar_dockerfile "$2" "$3"; exit $?
fi
[ $# -eq 1 ] || uso
[[ "$1" =~ ${HUELLA_RE} ]] || { echo "pull-pinned-image: $1 no está fijada por huella (@sha256:<64 hex>)" >&2; exit 2; }
fijada "$1"
