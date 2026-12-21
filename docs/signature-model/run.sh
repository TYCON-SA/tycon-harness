#!/usr/bin/env bash
# Corre TLC con cada .cfg de esta carpeta y compara su salida con la que espera (la primera línea del .cfg).
# Sale con la cantidad de chequeos que no dieron lo esperado (0 si todos). Uso: ./run.sh [patrón]
# Las salidas quedan en $TMPDIR/signature-model/.
#
# De a varios a la vez: TYCON_MODEL_PARALLEL=<n> (sin la variable, la mitad de los núcleos, entre 1 y 4). Cada chequeo
# arranca su propio Java y casi todos terminan en segundos: en fila, los más de cien tardaban casi 16 minutos y un tope de
# 15 los cortaba (T-1734). Los renglones salen igual en el orden de los .cfg, cuando terminaron todos.
set -u
here=$(cd "$(dirname "$0")" && pwd)
jar=${TLA2TOOLS:-$HOME/.tycon/tools/tla2tools.jar}
out=${TMPDIR:-/tmp}/signature-model
mkdir -p "$out"
# -noGenerateSpecTE (que no escribe el rastro del contraejemplo al lado del modelo) sólo la conocen las versiones nuevas
# de TLC. La versión fija que baja el nocturno (scripts/tests/signature-model.test.sh) no la conoce, y deja el rastro en
# -metadir, que se borra
no_trace=""
java -cp "$jar" tlc2.TLC -help 2>&1 | grep -q -- -noGenerateSpecTE && no_trace=-noGenerateSpecTE

a_la_vez=${TYCON_MODEL_PARALLEL:-}
if [ -z "$a_la_vez" ]; then
  nucleos=$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 2)
  a_la_vez=$((nucleos / 2))
  [ "$a_la_vez" -gt 4 ] && a_la_vez=4
fi
case "$a_la_vez" in ''|*[!0-9]*) a_la_vez=1 ;; esac
[ "$a_la_vez" -lt 1 ] && a_la_vez=1

# un chequeo: su salida en $out/<n>.out y su código en $out/<n>.rc
uno() {
  local c=$1 n m meta
  n=$(basename "$c" .cfg)
  m=${n%%-*}
  meta=$(mktemp -d)
  java -cp "$jar" tlc2.TLC $no_trace -metadir "$meta" -config "$c" "$here/$m.tla" > "$out/$n.out" 2>&1
  echo $? > "$out/$n.rc"
  rm -rf "$meta"
}
export -f uno
export jar no_trace out here

cfgs=()
for c in "$here"/*${1:-}*.cfg; do [ -f "$c" ] && cfgs+=("$c"); done
# un patrón sin ningún .cfg es una falla, no un verde vacío
[ "${#cfgs[@]}" -gt 0 ] || { echo "FALLA ningún .cfg coincide con «${1:-}»"; exit 1; }
for c in "${cfgs[@]+"${cfgs[@]}"}"; do rm -f "$out/$(basename "$c" .cfg).rc"; done
printf '%s\0' "${cfgs[@]}" | xargs -0 -n 1 -P "$a_la_vez" bash -c 'uno "$1"' _

fallas=0
for c in "${cfgs[@]+"${cfgs[@]}"}"; do
  n=$(basename "$c" .cfg)
  espera=$(head -1 "$c" | sed -E 's/^\\\* espera: ([0-9]+).*/\1/')
  rc=$(cat "$out/$n.rc" 2>/dev/null || echo "sin-código")
  if [ "$rc" = "$espera" ]; then echo "ok    $n ($rc)"; else echo "FALLA $n: salió $rc, se esperaba $espera"; fallas=$((fallas + 1)); fi
done
exit "$fallas"
