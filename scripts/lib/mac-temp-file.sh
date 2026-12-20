#!/bin/sh
# El `mktemp` de las suites en Mac: el del sistema, sin plantilla o con `-t`, arma la ruta en la carpeta temporal de la
# persona y no mira TMPDIR. `entornoDeSuite` (scripts/lib/lab-home.js) pone adelante en el PATH un enlace `mktemp` a este
# guion, y así cae en la carpeta de la suite. Con una plantilla o con `-p`/`--tmpdir` no cambia nada, y tampoco si el
# mktemp de quien corre no es el del sistema.
# El mktemp que sigue es el que viene después de la última aparición de este guion en el PATH, no el primero que no es
# él: otro `mktemp` puesto antes que llama a éste (el falso de una prueba, armado con `command -v mktemp`) sería ese
# primero, y los dos se llamarían uno al otro sin fin. Con la última aparición, tampoco encicla un envoltorio entre dos
# entradas de este guion (una suite dentro de otra). Sin nada después, el del sistema; si este guion no está en el PATH
# (lo llamaron por su ruta), el primero.
real=''
primero=''
visto=0
IFS=:
for d in $PATH; do
  [ -x "$d/mktemp" ] || continue
  if [ "$d/mktemp" -ef "$0" ]; then visto=1; real=''; continue; fi
  [ -n "$primero" ] || primero="$d/mktemp"
  if [ "$visto" = 1 ] && [ -z "$real" ]; then real="$d/mktemp"; fi
done
unset IFS
[ "$visto" = 1 ] || real="$primero"
[ -n "$real" ] || real=/usr/bin/mktemp
if [ -z "$TMPDIR" ] || ! [ "$real" -ef /usr/bin/mktemp ]; then exec "$real" "$@"; fi

prefix=tmp
flags=''
want_prefix=0
for a in "$@"; do
  if [ "$want_prefix" = 1 ]; then prefix="$a"; want_prefix=0; continue; fi
  case "$a" in
    --directory) flags="$flags -d" ;;
    --quiet) flags="$flags -q" ;;
    --dry-run) flags="$flags -u" ;;
    -t) want_prefix=1 ;;
    -[dqu]|-[dqu][dqu]|-[dqu][dqu][dqu]) flags="$flags $a" ;;
    -[dqu]t|-[dqu][dqu]t) flags="$flags ${a%t}"; want_prefix=1 ;;
    *) exec "$real" "$@" ;;
  esac
done
[ "$want_prefix" = 0 ] || exec "$real" "$@"
# shellcheck disable=SC2086  # las opciones van sueltas a propósito
exec "$real" $flags "${TMPDIR%/}/$prefix.XXXXXXXX"
