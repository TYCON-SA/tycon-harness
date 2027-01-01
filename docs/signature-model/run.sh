#!/usr/bin/env bash
# Corre TLC con cada .cfg de esta carpeta y compara su salida con la que espera (la primera línea del .cfg).
# Sale con la cantidad de chequeos que no dieron lo esperado (0 si todos). Uso: ./run.sh [patrón]
# Las salidas quedan en $TMPDIR/signature-model/.
#
# De a varios a la vez: TYCON_MODEL_PARALLEL=<n> (sin la variable, la mitad de los núcleos, entre 1 y 4). Cada chequeo
# arranca su propio Java y casi todos terminan en segundos: en fila, los más de cien tardaban casi 16 minutos y un tope de
# 15 los cortaba (T-1734). Los renglones salen igual en el orden de los .cfg, cuando terminaron todos.
#
# Lo mismo se recorre una sola vez. Casi todo lo que tarda un chequeo es recorrer los estados del modelo, y los .cfg que
# esperan 0 y sólo difieren en la invariante recorren los mismos: corren juntos, con todas sus invariantes, y cada uno
# conserva su renglón. Si juntos no dan 0, cada uno corre solo, y se ve cuál no se cumple.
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

# un chequeo: su salida en $out/<n>.out y su código en $out/<n>.rc. TLC busca el .cfg en la carpeta del modelo: van juntos
uno() {
  local c=$1 n m meta
  n=$(basename "$c" .cfg)
  m=${n%%-*}
  meta=$(mktemp -d)
  java -cp "$jar" tlc2.TLC $no_trace -metadir "$meta" -config "$c" "$(dirname "$c")/$m.tla" > "$out/$n.out" 2>&1
  echo $? > "$out/$n.rc"
  rm -rf "$meta"
}
export -f uno
export jar no_trace out

cfgs=()
for c in "$here"/*${1:-}*.cfg; do [ -f "$c" ] && cfgs+=("$c"); done
# un patrón sin ningún .cfg es una falla, no un verde vacío
[ "${#cfgs[@]}" -gt 0 ] || { echo "FALLA ningún .cfg coincide con «${1:-}»"; exit 1; }
for c in "${cfgs[@]+"${cfgs[@]}"}"; do rm -f "$out/$(basename "$c" .cfg).rc"; done

correr() { printf '%s\0' "$@" | xargs -0 -n 1 -P "$a_la_vez" bash -c 'uno "$1"' _; }
huella() { if command -v sha256sum >/dev/null 2>&1; then sha256sum; else shasum -a 256; fi | cut -c1-64; }
# lo que recorre un .cfg: todo lo que dice, menos los comentarios y sus invariantes
recorrido() { grep -v -e '^\\\*' -e '^INVARIANT ' "$1"; }

# los que recorren lo mismo, anotados en una lista por recorrido; con uno solo en la lista, corre como siempre
juntos=$(mktemp -d)
trap 'rm -rf "$juntos"' EXIT
cp "$here"/*.tla "$juntos"/
tanda=()
for c in "${cfgs[@]}"; do
  if head -1 "$c" | grep -qE '^\\\* espera: 0([^0-9]|$)' && grep -q '^INVARIANT ' "$c" && ! grep -q '^PROPERT' "$c"; then
    m=$(basename "$c" .cfg)
    echo "$c" >> "$juntos/${m%%-*}-$(recorrido "$c" | huella).lista"
  else tanda+=("$c"); fi
done
for l in "$juntos"/*.lista; do
  [ -f "$l" ] || continue
  if [ "$(wc -l < "$l")" -eq 1 ]; then tanda+=("$(cat "$l")"); continue; fi
  { recorrido "$(head -1 "$l")"; while IFS= read -r c; do grep '^INVARIANT ' "$c"; done < "$l" | sort -u; } > "${l%.lista}.cfg"
  rm -f "$out/$(basename "$l" .lista).rc"
  tanda+=("${l%.lista}.cfg")
done
correr "${tanda[@]}"

solos=()
for j in "$juntos"/*.cfg; do
  [ -f "$j" ] || continue
  n=$(basename "$j" .cfg)
  rc=$(cat "$out/$n.rc" 2>/dev/null || echo "sin-código")
  # se dice: si nunca dieran 0 juntos, todo saldría bien igual y el tiempo se perdería callado
  [ "$rc" = 0 ] || echo "juntos ${n%%-*}: salió $rc, y cada uno corre solo (las invariantes: $(sed -n 's/^INVARIANT //p' "$j" | tr '\n' ' ' | sed 's/ $//'))"
  while IFS= read -r c; do
    if [ "$rc" = 0 ]; then
      cp "$out/$n.out" "$out/$(basename "$c" .cfg).out"
      echo 0 > "$out/$(basename "$c" .cfg).rc"
    else solos+=("$c"); fi
  done < "${j%.cfg}.lista"
done
[ "${#solos[@]}" -eq 0 ] || correr "${solos[@]}"

fallas=0
for c in "${cfgs[@]+"${cfgs[@]}"}"; do
  n=$(basename "$c" .cfg)
  espera=$(head -1 "$c" | sed -E 's/^\\\* espera: ([0-9]+).*/\1/')
  rc=$(cat "$out/$n.rc" 2>/dev/null || echo "sin-código")
  if [ "$rc" = "$espera" ]; then echo "ok    $n ($rc)"; else echo "FALLA $n: salió $rc, se esperaba $espera"; fallas=$((fallas + 1)); fi
done
exit "$fallas"
