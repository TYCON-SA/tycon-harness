#!/usr/bin/env bash
# Corre TLC con cada .cfg de esta carpeta y compara su salida con la que espera (la primera línea del .cfg).
# Sale 0 si todas dan lo esperado. Uso: ./run.sh [patrón]   (las salidas quedan en $TMPDIR/signature-model/)
set -u
here=$(cd "$(dirname "$0")" && pwd)
jar=${TLA2TOOLS:-$HOME/.tycon/tools/tla2tools.jar}
out=${TMPDIR:-/tmp}/signature-model
mkdir -p "$out"
# -noGenerateSpecTE (que no escribe el rastro del contraejemplo al lado del modelo) sólo la conocen las versiones nuevas
# de TLC. La versión fija que baja el nocturno (scripts/tests/signature-model.test.sh) no la conoce, y deja el rastro en
# -metadir, que se borra
sinRastro=""
java -cp "$jar" tlc2.TLC -help 2>&1 | grep -q -- -noGenerateSpecTE && sinRastro=-noGenerateSpecTE
fallas=0
for c in "$here"/*${1:-}*.cfg; do
  n=$(basename "$c" .cfg)
  m=${n%%-*}
  espera=$(head -1 "$c" | sed -E 's/^\\\* espera: ([0-9]+).*/\1/')
  meta=$(mktemp -d)
  java -cp "$jar" tlc2.TLC $sinRastro -metadir "$meta" -config "$c" "$here/$m.tla" > "$out/$n.out" 2>&1
  rc=$?
  rm -rf "$meta"
  if [ "$rc" = "$espera" ]; then echo "ok    $n ($rc)"; else echo "FALLA $n: salió $rc, se esperaba $espera"; fallas=$((fallas + 1)); fi
done
exit "$fallas"
