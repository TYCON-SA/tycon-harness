#!/bin/sh
# El `mktemp` de las suites en Mac: el del sistema, sin plantilla o con `-t`, arma la ruta en la carpeta temporal de la
# persona y no mira TMPDIR. `entornoDeSuite` (scripts/lib/lab-home.js) pone adelante en el PATH un enlace `mktemp` a este
# guion, y así cae en la carpeta de la suite. Con una plantilla o con `-p`/`--tmpdir` no cambia nada, y tampoco si el
# mktemp de quien corre no es el del sistema.
real=''
IFS=:
for d in $PATH; do
  if [ -x "$d/mktemp" ] && ! [ "$d/mktemp" -ef "$0" ]; then real="$d/mktemp"; break; fi
done
unset IFS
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
