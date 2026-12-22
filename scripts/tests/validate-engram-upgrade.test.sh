#!/usr/bin/env bash
# validate-engram-upgrade.test.sh — un repo que no se pudo validar no cuenta como validado.
#
# La falla que caza: `TYCON_ENGRAM_TEST_REPOS` trae un repo extra que no existe (o una carpeta que no es un repo) y el
# guion igual dice «✓» y «VERDE — se puede propagar». Un repo que no se pudo leer es «no pude validar»: el guion tiene
# que nombrarlo con «✗» y salir distinto de 0.
#
# Cómo mide: HOME de laboratorio, `env -i` (ninguna TYCON_* de quien corre se cuela), TYCON_ENGRAM=1 (la integración se
# prende por variable) y un `engram` DE MENTIRA delante de /usr/bin:/bin que contesta la versión pedida y anota cada
# llamada. Los repos son de laboratorio: uno con git, uno que no existe y una carpeta suelta sin git.
# 🔴 Nada acá toca el engram real de la máquina ni un repo del equipo: el engram de mentira no escribe nada.
# Rojo que atrapa: con el repo inexistente el guion sale 0 con «✓ repo-fantasma».
# Correr: bash scripts/tests/validate-engram-upgrade.test.sh   (~3 s)

set -uo pipefail
RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
GUION="$RAIZ/scripts/setup/validate-engram-upgrade.sh"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
FALLOS=0; TOTAL=0
ok() { TOTAL=$((TOTAL+1)); echo "✅ validate-engram-upgrade: $1"; }
no() { TOTAL=$((TOTAL+1)); FALLOS=$((FALLOS+1)); echo "❌ validate-engram-upgrade: $1"; }

# ── el laboratorio ────────────────────────────────────────────────────────────────────────────────
mkdir -p "$T/home" "$T/bin"
LLAMADAS="$T/llamadas.log"; : > "$LLAMADAS"
cat > "$T/bin/engram" <<'EOF'
#!/bin/sh
echo "engram $* (en $(pwd))" >> "${LLAMADAS:?}"
case "$1" in
  version) echo "engram version 9.9.9" ;;
  sync) echo "imported 0 chunks" ;;
  search) echo "[1] memoria de laboratorio" ;;
esac
exit 0
EOF
chmod +x "$T/bin/engram"
ln -s "$(command -v node)" "$T/bin/node"
# git, por su ruta: el PATH de los casos es «$T/bin:/usr/bin:/bin», y en el bash de Git para Windows git vive en otra
# carpeta (/mingw64/bin). Un envoltorio y no un enlace: ahí `ln -s` copia el ejecutable, y git.exe lejos de su carpeta no
# encuentra sus partes
printf '#!/bin/sh\nexec "%s" "$@"\n' "$(command -v git)" > "$T/bin/git"
chmod +x "$T/bin/git"
mkdir -p "$T/repo-bueno" "$T/carpeta-suelta"
git -C "$T/repo-bueno" init -q

lab_harness() { # <carpeta> → un arnés de laboratorio: el guion, sus bibliotecas y un repo git vacío
  mkdir -p "$1/scripts/setup"
  cp "$GUION" "$1/scripts/setup/"; cp -R "$RAIZ/scripts/lib" "$1/scripts/lib"
  git -C "$1" init -q
}
# Los casos de los repos extra corren el guion desde un arnés de laboratorio sin memoria: el árbol de donde sale esta
# prueba puede declarar memoria (`.engram-project`) sin traer su índice, y el paso 4 los pondría en ROJO por otro motivo.
lab_harness "$T/arnes-base"
correr() { # <repos extra> → corre el guion en el laboratorio; deja SAL y RC
  SAL="$(env -i HOME="$T/home" PATH="$T/bin:/usr/bin:/bin" LLAMADAS="$LLAMADAS" TYCON_ENGRAM=1 \
    TYCON_NO_NIGHTLY_EXAM=1 TARGET=9.9.9 TYCON_ENGRAM_TEST_REPOS="$1" \
    bash "$T/arnes-base/scripts/setup/validate-engram-upgrade.sh" 2>&1)"; RC=$?
}

# ── control positivo: con un repo extra que existe, verde ─────────────────────────────────────────
correr "$T/repo-bueno"
if [ "$RC" = 0 ] && printf '%s\n' "$SAL" | grep "✓ repo-bueno" >/dev/null; then
  ok "con un repo extra que existe, sale 0 y lo da por validado"
else
  no "control: esperaba rc=0 y «✓ repo-bueno»; rc=$RC — salida: $SAL"
fi

# ── un repo extra que no existe: no pude validar ──────────────────────────────────────────────────
correr "$T/repo-bueno $T/repo-fantasma"
if [ "$RC" != 0 ] && printf '%s\n' "$SAL" | grep "✗ repo-fantasma" >/dev/null \
   && ! printf '%s\n' "$SAL" | grep "✓ repo-fantasma" >/dev/null && printf '%s\n' "$SAL" | grep "RESULTADO: ROJO" >/dev/null; then
  ok "un repo extra que no existe sale distinto de 0 y lo nombra"
else
  no "repo inexistente: esperaba rc≠0, «✗ repo-fantasma» y ROJO; rc=$RC — salida: $SAL"
fi

# ── una carpeta que no es un repo: tampoco cuenta como validada ───────────────────────────────────
correr "$T/carpeta-suelta"
if [ "$RC" != 0 ] && printf '%s\n' "$SAL" | grep "✗ carpeta-suelta" >/dev/null \
   && ! printf '%s\n' "$SAL" | grep "✓ carpeta-suelta" >/dev/null; then
  ok "una carpeta que no es un repo sale distinto de 0 y la nombra"
else
  no "carpeta sin git: esperaba rc≠0 y «✗ carpeta-suelta»; rc=$RC — salida: $SAL"
fi

# ── el engram de mentira nunca se llamó desde una carpeta que no se pudo validar ─────────────────
if grep -qE "/(repo-fantasma|carpeta-suelta)\)$" "$LLAMADAS"; then
  no "se llamó a engram dentro de una carpeta que no es un repo: $(cat "$LLAMADAS")"
else
  ok "engram no se llamó dentro de lo que no se pudo validar"
fi

# ── un arnés que no lleva memoria (la copia pública) no exige el índice de la memoria ──
# La falla que caza: el paso 4 lee `.engram/manifest.json` del arnés, el índice REAL de la memoria del equipo. La copia
# pública no lo trae (nace con la memoria apagada), así que ahí el guion terminaría SIEMPRE en ROJO y los tres casos de
# arriba que esperan «distinto de 0» pasarían por el motivo equivocado. Un arnés sin `.engram-project` ni `.engram/` no
# lleva memoria: se dice, no se sincroniza nada adentro (eso le crearía una memoria) y no cuenta como rojo.
# El espejo: un arnés que SÍ declara memoria y no tiene el índice sigue en ROJO.
# Rojo que atrapa: el arnés sin memoria sale 1 con «manifest cambió a version».
run_lab() { # <arnés de laboratorio> → corre SU guion, sin repos extra; deja SAL y RC
  SAL="$(env -i HOME="$T/home" PATH="$T/bin:/usr/bin:/bin" LLAMADAS="$LLAMADAS" TYCON_ENGRAM=1 \
    TYCON_NO_NIGHTLY_EXAM=1 TARGET=9.9.9 bash "$1/scripts/setup/validate-engram-upgrade.sh" 2>&1)"; RC=$?
}
lab_harness "$T/arnes-sin-memoria"
: > "$LLAMADAS"; run_lab "$T/arnes-sin-memoria"
if [ "$RC" = 0 ] && printf '%s\n' "$SAL" | grep "no lleva memoria" >/dev/null && printf '%s\n' "$SAL" | grep "RESULTADO: VERDE" >/dev/null \
   && ! grep -qE "^engram sync --project .*arnes-sin-memoria\)$" "$LLAMADAS" && [ ! -e "$T/arnes-sin-memoria/.engram" ]; then
  ok "un arnés que no lleva memoria sale 0, lo dice y no sincroniza nada adentro"
else
  no "arnés sin memoria: esperaba rc=0, «no lleva memoria» y ninguna sincronización adentro; rc=$RC — salida: $SAL — llamadas: $(cat "$LLAMADAS")"
fi
lab_harness "$T/arnes-con-memoria"; echo "lab" > "$T/arnes-con-memoria/.engram-project"
run_lab "$T/arnes-con-memoria"
if [ "$RC" != 0 ] && printf '%s\n' "$SAL" | grep "RESULTADO: ROJO" >/dev/null && printf '%s\n' "$SAL" | grep "✗ manifest" >/dev/null; then
  ok "un arnés que declara memoria y no tiene el índice sigue en ROJO"
else
  no "arnés con memoria y sin índice: esperaba rc≠0, «✗ manifest» y ROJO; rc=$RC — salida: $SAL"
fi

# ── el índice en versión 2: sólo vale si la versión anterior lo lee ───────────────────────────────
# La falla que caza: engram 2.x/3.x pasa el índice a la versión 2. Si el guion la aceptara sin más, se propagaría una
# versión cuyo índice las máquinas viejas podrían no leer, y esa falla no da error: dejan de aparecer memorias. Con la
# 2, el guion exige OLD_ENGRAM y mide con él, en una carpeta de datos propia (nunca la de la casa).
# Rojo que atrapa: con el índice en 2 y sin OLD_ENGRAM sale «VERDE»; o la versión anterior que no encuentra nada sale ✓.
lab_harness "$T/arnes-v2"; echo "tycon" > "$T/arnes-v2/.engram-project"
mkdir -p "$T/arnes-v2/.engram"; printf '{"version": 2, "chunks": []}\n' > "$T/arnes-v2/.engram/manifest.json"
vieja() { # <modo: encuentra|nada> → un engram anterior de mentira en $T/vieja-<modo>; anota la carpeta de datos
  {
    printf '#!/bin/sh\n'
    printf 'echo "vieja $* datos=${ENGRAM_DATA_DIR:-NINGUNA}" >> "%s/vieja.log"\n' "$T"
    printf 'case "$1" in\n  sync) echo "imported 3 chunks" ;;\n'
    if [ "$1" = encuentra ]; then printf '  search) echo "[1] memoria importada" ;;\n'; fi
    printf 'esac\nexit 0\n'
  } > "$T/vieja-$1"
  chmod +x "$T/vieja-$1"
}
vieja encuentra; vieja nada
run_v2() { # [OLD_ENGRAM] → corre el guion del arnés con índice 2; deja SAL y RC
  SAL="$(env -i HOME="$T/home" PATH="$T/bin:/usr/bin:/bin" LLAMADAS="$LLAMADAS" TYCON_ENGRAM=1 \
    TYCON_NO_NIGHTLY_EXAM=1 TARGET=9.9.9 OLD_ENGRAM="${1:-}" bash "$T/arnes-v2/scripts/setup/validate-engram-upgrade.sh" 2>&1)"; RC=$?
}
run_v2
if [ "$RC" != 0 ] && printf '%s\n' "$SAL" | grep "no se midió que la versión anterior lo lea" >/dev/null; then
  ok "con el índice en 2 y sin la versión anterior, ROJO y dice qué falta"
else
  no "índice 2 sin OLD_ENGRAM: esperaba rc≠0 y el pedido de OLD_ENGRAM; rc=$RC — salida: $SAL"
fi
: > "$T/vieja.log"; run_v2 "$T/vieja-encuentra"
if [ "$RC" = 0 ] && printf '%s\n' "$SAL" | grep "la versión anterior importó y encuentra 1" >/dev/null \
   && grep -q "datos=" "$T/vieja.log" && ! grep -qE "datos=(NINGUNA|$T/home)" "$T/vieja.log"; then
  ok "con el índice en 2 y la versión anterior que lo lee, VERDE, con una carpeta de datos propia"
else
  no "índice 2 con la versión anterior que lee: esperaba rc=0 y carpeta propia; rc=$RC — salida: $SAL — vieja: $(cat "$T/vieja.log")"
fi
run_v2 "$T/vieja-nada"
if [ "$RC" != 0 ] && printf '%s\n' "$SAL" | grep "no encuentra nada" >/dev/null; then
  ok "si la versión anterior importa pero no encuentra nada, ROJO"
else
  no "índice 2 con la versión anterior que no encuentra: esperaba rc≠0; rc=$RC — salida: $SAL"
fi
run_v2 "$T/no-existe"
if [ "$RC" != 0 ] && printf '%s\n' "$SAL" | grep "no pude medir" >/dev/null; then
  ok "una versión anterior que no existe es «no pude medir», no un ✓"
else
  no "OLD_ENGRAM inexistente: esperaba rc≠0 y «no pude medir»; rc=$RC — salida: $SAL"
fi

echo "validate-engram-upgrade: $((TOTAL-FALLOS))/$TOTAL"
[ "$FALLOS" = 0 ]
