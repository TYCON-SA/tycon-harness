#!/usr/bin/env bash
# validate-engram-upgrade.sh — corré esto ANTES de bumpear `engram-version`.
# Lo que importa: las memorias ya commiteadas (las escribió la versión vieja) tienen que
# seguir siendo legibles, y las nuevas tienen que quedar en el mismo formato. Si esto da
# rojo, NO bumpees: propagarías una versión que parte la memoria del equipo en dos, y la
# falla es silenciosa (nadie ve un error, simplemente dejan de aparecer memorias).
#
# Uso: TARGET=3.7.0 OLD_ENGRAM=<respaldo>/engram bash scripts/setup/validate-engram-upgrade.sh
#   (<respaldo>: la carpeta que engram-upgrade dice al respaldar, dentro de engram-backups/ en la carpeta del estado)
#   OLD_ENGRAM: el ejecutable de la versión ANTERIOR (lo guarda engram-upgrade en su respaldo). Con él, el paso 5 mide que
#   la versión anterior lee lo que escribió ésta, con una carpeta de datos propia: la base real no se toca. Hace falta
#   cuando el índice pasó a la versión 2, que la versión anterior no escribe.
set -uo pipefail
FAIL=0
ok(){ echo "  ✓ $1"; }
bad(){ echo "  ✗ $1"; FAIL=1; }

# engram: con la integración apagada no hay versión que validar — lo dice y sale 0; configuración rota → sale 2.
CFG="$(cd "$(dirname "$0")/.." && pwd)/lib/tycon-config.js"
if [ -f "$CFG" ] && command -v node >/dev/null 2>&1; then
  ESTADO="$(node "$CFG" key engram 2>&1)"; rc=$?
  if [ "$rc" = 2 ]; then echo "$ESTADO" >&2; exit 2; fi
  if [ "$rc" = 3 ]; then echo "engram apagado en esta máquina — no hay versión que validar (prender: integrations.engram=true en ~/.tycon/config.json o TYCON_ENGRAM=1)"; exit 0; fi
fi

echo "== 1. versión =="
TARGET="${TARGET:-$(grep -vE '^#|^$' "$(dirname "$0")/../../engram-version" | head -1 | tr -d ' ')}"
V="$(engram version 2>/dev/null | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -1)"
[ "$V" = "$TARGET" ] && ok "engram $V" || bad "esperaba $TARGET, hay ${V:-nada}"

echo "== 2. leer los chunks que escribió la versión anterior (import) =="
# El arnés, por la ubicación de este script; otros repos con memoria, por variable (nada escrito a mano).
ARNES="$(cd "$(dirname "$0")/../.." && pwd)"
# La variable está en inglés: el nombre viejo sigue valiendo hasta el retiro.
. "${ARNES}/scripts/lib/legacy-names.sh"
legacy_env TYCON_ENGRAM_TEST_REPOS
for R in "$ARNES" ${TYCON_ENGRAM_TEST_REPOS:-}; do
  # SILENT-W2: un repo que no existe o no es un repo es «no pude validar», nunca un ✓.
  if [ ! -d "$R" ] || ! git -C "$R" rev-parse --git-dir >/dev/null 2>&1; then
    bad "$(basename "$R"): no existe o no es un repo ($R) — no pude validar"
    continue
  fi
  OUT="$(cd "$R" && engram sync --import 2>&1)"
  if echo "$OUT" | grep -iE "error|panic|failed|corrupt|unsupported" >/dev/null; then
    bad "$(basename $R): $(echo "$OUT" | head -2 | tr '\n' ' ')"
  else
    ok "$(basename $R): $(echo "$OUT" | grep -iE 'chunk|import' | head -1)"
  fi
done

echo "== 3. las memorias viejas siguen apareciendo =="
N="$(engram search --project tycon "harness" 2>/dev/null | grep -cE '^\[|#[0-9]+' || true)"
[ "${N:-0}" -gt 0 ] && ok "search encuentra $N resultados en 'tycon'" \
  || bad "search no devolvió nada — REVISAR ANTES DE PROPAGAR"

echo "== 4. escribir con esta versión y ver el formato del índice =="
# Un arnés que no lleva memoria —sin `.engram-project` y sin `.engram/`, como nace la copia pública— no
# tiene manifest que comparar. Sincronizar ahí le CREARÍA una memoria, y exigirle el manifest dejaría este guion en ROJO
# siempre, con cualquier versión: un rojo que no dice nada tapa al que sí importa. Se dice y no se cuenta como rojo.
# Con memoria declarada, como siempre: que falte el manifest es un rojo.
if [ ! -f "$ARNES/.engram-project" ] && [ ! -d "$ARNES/.engram" ]; then
  echo "  – este repo no lleva memoria (sin .engram-project ni .engram/): no hay manifest que comparar — NO MEDIDO, no es un ✓"
else
  OUT="$(cd "$ARNES" && engram sync --project tycon 2>&1)"
  echo "$OUT" | grep -iE "error|panic|failed" >/dev/null && bad "sync falló: $(echo "$OUT"|head -2)" || ok "sync escribió sin error"
  # la ruta va como argumento y no dentro del código: así el bash de Git la pasa a la forma de Windows, que node abre
  MV="$(node -e 'const v = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).version; process.stdout.write(v === undefined ? "" : (typeof v === "number" || typeof v === "string") ? String(v) : JSON.stringify(v))' "$ARNES/.engram/manifest.json" 2>/dev/null)"
  # 1: el formato de siempre. 2: el que escribe engram 2.x/3.x cuando el proyecto tiene sesiones propias; la versión
  # anterior no lo escribe, así que el paso 5 tiene que medir que lo lee. Otro número no se conoce: rojo.
  case "$MV" in
    1) ok "índice en versión 1 (el formato de siempre)" ;;
    2) ok "índice en versión 2: el paso 5 mide que la versión anterior lo lee"; NECESITA_VIEJA=1 ;;
    *) bad "manifest (el índice) en versión ${MV:-ilegible}: formato que no se conoce — NO propagar" ;;
  esac
fi

echo "== 5. la versión anterior lee lo que escribió ésta =="
# La prueba que decide si pueden convivir las dos versiones mientras el equipo actualiza: la anterior, con una carpeta de
# datos vacía y propia (ENGRAM_DATA_DIR), importa los chunks del repo y encuentra las memorias. La base real no se abre.
OLD_ENGRAM="${OLD_ENGRAM:-}"
if [ -z "$OLD_ENGRAM" ]; then
  if [ "${NECESITA_VIEJA:-0}" = "1" ]; then
    bad "el índice está en versión 2 y no se midió que la versión anterior lo lea — corré de nuevo con OLD_ENGRAM=<ejecutable anterior>"
  else
    echo "  – sin OLD_ENGRAM: no se midió (con el índice en versión 1, los pasos 2 a 4 alcanzan) — NO MEDIDO, no es un ✓"
  fi
elif [ ! -x "$OLD_ENGRAM" ]; then
  bad "OLD_ENGRAM=$OLD_ENGRAM no existe o no se puede ejecutar — no pude medir"
elif [ ! -f "$ARNES/.engram/manifest.json" ]; then
  echo "  – este repo no lleva memoria: no hay qué leer — NO MEDIDO, no es un ✓"
else
  DATOS="$(mktemp -d "${TMPDIR:-/tmp}/engram-vieja.XXXXXX")"
  OUT="$(cd "$ARNES" && ENGRAM_DATA_DIR="$DATOS" "$OLD_ENGRAM" sync --import 2>&1)"; rc=$?
  if [ "$rc" != 0 ] || echo "$OUT" | grep -iE "error|panic|failed|corrupt|unsupported" >/dev/null; then
    bad "la versión anterior no importó: $(echo "$OUT" | head -2 | tr '\n' ' ')"
  else
    N="$(ENGRAM_DATA_DIR="$DATOS" "$OLD_ENGRAM" search --project tycon "harness" 2>/dev/null | grep -cE '^\[|#[0-9]+' || true)"
    [ "${N:-0}" -gt 0 ] && ok "la versión anterior importó y encuentra $N resultados en 'tycon'" \
      || bad "la versión anterior importó pero no encuentra nada — una máquina vieja dejaría de ver la memoria: NO propagar"
  fi
  rm -rf "$DATOS"
fi

echo
[ "$FAIL" = "0" ] && echo "RESULTADO: VERDE — se puede propagar $TARGET al equipo" \
                  || echo "RESULTADO: ROJO — NO bumpear la versión del equipo"
exit $FAIL
