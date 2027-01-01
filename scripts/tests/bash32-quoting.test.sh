#!/usr/bin/env bash
# bash32-quoting.test.sh — red de scripts/ci/check-bash32-quoting.sh.
#
# El defecto que cierra: en el bash 3.2 de macOS, `$VAR` pegado a un carácter no ASCII se come el
# primer byte del carácter y rompe la variable (`«$X»` → `«�`). Pasa sin que nadie lo vea: en el repo se
# midieron 16 apariciones latentes. Un control que hay que
# acordarse de correr con el intérprete viejo no corre; éste es un grep y corre en cualquier bash.
#
# 🔴 El primer caso es la PRUEBA del defecto, no del lint: se corre el bash 3.2 real de la máquina
#    (si está) y se exige que rompa. Sin eso, el lint estaría marcando algo que nadie vio romperse.
# 🔴 Con el lint ausente (TYCON_BASH32_LINT=/dev/null) los casos 2, 4, 5 y 6 salen rojos.
# 🔴 Y los ejemplos rotos se construyen con `printf … $%s` a propósito: si este archivo contuviera la
#    secuencia literal, el lint lo marcaría a él, y un arreglo automático le «arreglaría» los ejemplos.
set -uo pipefail
TCG="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
LINT="${TYCON_BASH32_LINT:-$TCG/scripts/ci/check-bash32-quoting.sh}"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
fallos=0
ok()  { echo "✅ $1"; }
mal() { echo "❌ $1"; fallos=$((fallos+1)); }

# C-1 · el defecto existe de verdad en el bash 3.2 (si esta máquina lo tiene)
# la versión con el idioma fijo: con LANG=es_ES.UTF-8 bash escribe «versión» y el grep no la encontraba
if [ -x /bin/bash ] && env -u LANGUAGE -u LC_MESSAGES LC_ALL=C LANG=C /bin/bash --version 2>/dev/null | grep "version 3\.2" >/dev/null; then
  printf -v cmd 'echo "«$%s»"' X                      # el comando lleva la secuencia rota de verdad; este archivo, no
  # el defecto aparece con el idioma en UTF-8 (el de la terminal de cualquier dev); sin idioma o en C, bash 3.2 lee
  # byte a byte y la línea sale bien — una corrida de fondo sin LANG daría el rojo falso de abajo
  salida="$(LC_ALL=en_US.UTF-8 X=3 /bin/bash -c "$cmd")"
  [ "$salida" != "«3»" ] && ok "C-1 el bash 3.2 real rompe «\${X}» (salió «${salida}»): el lint caza un defecto que existe" \
                        || mal "C-1 el bash 3.2 de esta máquina NO rompe «\${X}»: revisar si el lint sigue teniendo sentido"
else
  echo "⏭  C-1 sin bash 3.2 en /bin/bash — se saltea CON CONSTANCIA (el defecto se midió en macOS el 2026-09-18)"
fi

# Repo de juguete con guiones .sh
mkdir -p "$T/r/s"; git -C "$T/r" init -q -b main
printf '#!/bin/bash\nX=3\necho "«$%s»"\necho "$%s→ listo"\n' X X > "$T/r/s/roto.sh"
printf '#!/bin/bash\nX=3\necho "«${X}»"\necho "($X, $X)"\n# un comentario con $%s» no cuenta\n' X > "$T/r/s/sano.sh"
git -C "$T/r" add -A; git -C "$T/r" -c user.email=b@b -c user.name=b commit -qm base

# C-2 · marca las dos líneas rotas y sale 1
out="$( cd "$T/r" && bash "$LINT" s/roto.sh 2>&1 )"; rc=$?
if [ "$rc" = 1 ] && [ "$(printf '%s\n' "$out" | grep -c '^s/roto.sh:')" = 2 ]; then ok "C-2 marca las 2 líneas rotas y sale 1"
else mal "C-2 rc=$rc, salida: $(printf '%s' "$out" | head -3 | tr '\n' '|')"; fi

# C-3 · el guion sano pasa: llaves, ASCII después de la variable y comentarios no cuentan
out="$( cd "$T/r" && bash "$LINT" s/sano.sh 2>&1 )"; rc=$?
[ "$rc" = 0 ] && ok "C-3 \${X}, \$X seguido de ASCII y un comentario no marcan (exit 0)" || mal "C-3 marcó de más (rc=$rc): $out"

# C-4 · --staged mira el ÍNDICE, no el disco: se arregla en disco sin stagear y tiene que seguir rojo
( cd "$T/r" && printf '#!/bin/bash\nX=3\necho "«${X}»"\n' > s/roto.sh )
rc=$( cd "$T/r" && bash "$LINT" --staged s/roto.sh >/dev/null 2>&1; echo $? )
[ "$rc" = 1 ] && ok "C-4 --staged juzga el índice (el disco ya está arreglado y sigue rojo)" || mal "C-4 --staged leyó el disco (rc=$rc)"
( cd "$T/r" && git add s/roto.sh )
rc=$( cd "$T/r" && bash "$LINT" --staged s/roto.sh >/dev/null 2>&1; echo $? )
[ "$rc" = 0 ] && ok "C-4 y stageado el arreglo, pasa" || mal "C-4 stageado el arreglo sigue rojo (rc=$rc)"

# C-5 · sin rutas recorre todos los .sh del repo
( cd "$T/r" && printf '#!/bin/bash\nY=1\necho "$%s…"\n' Y > s/otro.sh && git add s/otro.sh )
out="$( cd "$T/r" && bash "$LINT" 2>&1 )"; rc=$?
[ "$rc" = 1 ] && printf '%s' "$out" | grep '^s/otro.sh:3:' >/dev/null && ok "C-5 sin rutas recorre el repo y encuentra el nuevo" || mal "C-5 rc=$rc: $out"

# C-6 · fuera de un repo no dice «limpio»: sale 2
rc=$( cd "$T" && bash "$LINT" >/dev/null 2>&1; echo $? )
[ "$rc" = 2 ] && ok "C-6 fuera de un repo sale 2, no verde" || mal "C-6 fuera de un repo salió $rc"

# C-7 · si perl no puede leer un guion, no dice «limpio»: sale 2
mkdir -p "$T/bin"; printf '#!/usr/bin/env bash\ncat > /dev/null\nexit 9\n' > "$T/bin/perl"; chmod +x "$T/bin/perl"
out="$( cd "$T/r" && PATH="$T/bin:$PATH" bash "$LINT" s/otro.sh 2>&1 )"; rc=$?
[ "$rc" = 2 ] && printf '%s' "$out" | grep "no pude mirar" >/dev/null && ok "C-7 con perl caído sale 2 y lo dice, no verde" || mal "C-7 con perl caído salió $rc: $out"

# C-8 · si git no da la lista de guiones, no dice «sin guiones que mirar»: sale 2
cp -R "$T/r" "$T/sin-indice"; printf 'esto no es un índice de git' > "$T/sin-indice/.git/index"
for modo in "" --staged; do
  out="$( cd "$T/sin-indice" && bash "$LINT" $modo 2>&1 )"; rc=$?
  [ "$rc" = 2 ] && ok "C-8 con el índice roto${modo:+ y ${modo}} sale 2, no verde" || mal "C-8 con el índice roto${modo:+ y ${modo}} salió $rc: $out"
done

# C-9 · un guion que no se deja leer no cuenta como limpio: sale 2
mkdir -p "$T/bin-cat"; printf '#!/usr/bin/env bash\nexit 1\n' > "$T/bin-cat/cat"; chmod +x "$T/bin-cat/cat"
out="$( cd "$T/r" && PATH="$T/bin-cat:$PATH" bash "$LINT" s/sano.sh 2>&1 )"; rc=$?
[ "$rc" = 2 ] && ok "C-9 un guion que no se puede leer sale 2, no verde" || mal "C-9 un guion que no se puede leer salió $rc: $out"

# C-10 · la lista de guiones y la de hallazgos no dependen de otro programa: con grep y tr sin contestar, encuentra lo mismo
mkdir -p "$T/bin-texto"
for herramienta in grep tr awk; do printf '#!/usr/bin/env bash\nexit 1\n' > "$T/bin-texto/$herramienta"; chmod +x "$T/bin-texto/$herramienta"; done
( cd "$T/r" && printf '#!/bin/bash\nZ=1\necho "$%s…"\n' Z > s/nuevo.sh && git add s/nuevo.sh )
for modo in "" --staged; do
  out="$( cd "$T/r" && PATH="$T/bin-texto:$PATH" bash "$LINT" $modo 2>&1 )"; rc=$?
  [ "$rc" = 1 ] && printf '%s' "$out" | grep '^s/nuevo.sh:3:' >/dev/null && ok "C-10 con grep y tr sin contestar${modo:+ y ${modo}}, encuentra el guion roto" || mal "C-10 con grep y tr sin contestar${modo:+ y ${modo}} salió $rc: $out"
done

# C-11 · sin perl en la máquina no dice «limpio» ni «no pude leer»: sale 3, «no revisado». `command` de mentira, que bash
# carga al arrancar: sacar perl del PATH se llevaría también a git y a bash
if command -v perl >/dev/null 2>&1; then echo "ℹ perl en esta máquina: $(command -v perl)"; else echo "ℹ esta máquina no tiene perl"; fi
printf 'command() { if [ "$1 ${2:-}" = "-v perl" ]; then return 1; fi; builtin command "$@"; }\n' > "$T/sin-perl.sh"
out="$( cd "$T/r" && BASH_ENV="$T/sin-perl.sh" bash "$LINT" s/otro.sh 2>&1 )"; rc=$?
[ "$rc" = 3 ] && printf '%s' "$out" | grep "NO REVISADO" >/dev/null && ok "C-11 sin perl sale 3 y dice que no revisó" || mal "C-11 sin perl salió $rc: $out"

# C-12 · un guion con tilde en el nombre se lee como los demás: sano pasa, roto se encuentra
mkdir -p "$T/tilde"; git -C "$T/tilde" init -q -b main
printf '#!/bin/bash\necho hola\n' > "$T/tilde/guión.sh"; git -C "$T/tilde" add -A
for modo in "" --staged; do
  out="$( cd "$T/tilde" && bash "$LINT" $modo 2>&1 )"; rc=$?
  [ "$rc" = 0 ] && ok "C-12 un guion sano con tilde en el nombre${modo:+, con ${modo},} pasa" || mal "C-12 un guion sano con tilde en el nombre${modo:+, con ${modo},} salió $rc: $out"
done
printf '#!/bin/bash\nX=1\necho "$%s…"\n' X > "$T/tilde/guión.sh"; git -C "$T/tilde" add -A
out="$( cd "$T/tilde" && bash "$LINT" --staged 2>&1 )"; rc=$?
[ "$rc" = 1 ] && ok "C-12 y uno roto se encuentra" || mal "C-12 un guion roto con tilde en el nombre salió $rc: $out"

# C-13 · la ayuda muestra la cabecera entera
out="$(bash "$LINT" --help)"
printf '%s' "$out" | grep "ni comentarios (empiezan con #)" >/dev/null && ok "C-13 la ayuda llega hasta el final de la cabecera" || mal "C-13 la ayuda corta la cabecera: $(printf '%s' "$out" | tail -n 1)"

echo "─────────────────────────────"
if [ "$fallos" -eq 0 ]; then echo "✅ OK — el lint de bash 3.2 caza lo que rompe y deja pasar lo sano"; else echo "❌ FALLARON $fallos chequeo(s)"; fi
exit $(( fallos > 0 ))
