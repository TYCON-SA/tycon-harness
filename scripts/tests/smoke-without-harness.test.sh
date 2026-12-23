#!/usr/bin/env bash
# smoke-without-harness.test.sh — una prueba que queda en el repo del proyecto se corre una vez más sin el arnés.
#
# Por qué existe: la prueba de una capa (paso 10, capa 12) cargó el ayudante desde la carpeta del arnés; pasó en la máquina
# del dev y en la CI del proyecto dio «Cannot find module» (#2156). Con `--project-test`, `smoke-run.sh` corre el comando
# de nuevo después de un verde, con una HOME temporal y sin las variables del arnés, como lo correría la CI. Si ahí falla,
# el humo queda rojo. Pasan sólo el caché de npm y los navegadores de Playwright, que viven en la HOME y la CI también tiene.
#
# Lo que prueba:
#   T1  SmokeRun_ProjectTest_NeedsTheHome_Red             un comando que lee un archivo de la HOME → rojo, con el motivo
#   T2  SmokeRun_ProjectTest_NeedsHarnessVariables_Red    un comando que necesita TYCON_* o CLAUDE_* → rojo
#   T3  SmokeRun_ProjectTest_Plain_GreenWithItsLimit      un comando que no depende del arnés → verde, y el renglón dice el límite
#   T4  SmokeRun_ProjectTest_NpmCacheAndBrowsers_Pass     el caché de npm y los navegadores de Playwright llegan; la HOME no
#   T5  SmokeRun_ProjectTest_FirstRunRed_NoSecondRun      con la primera corrida en rojo no se corre de nuevo
#   T6  SmokeRun_WithoutFlag_RunsOnce                     sin la opción, una sola corrida y sin el campo
#   T7  SmokeRun_ProjectTestWithCompare_Refused           con --compare no corre (exit 2)
#   T8  SmokeRun_ProjectTest_HarnessNodeOptions_Dropped   NODE_OPTIONS que nombra el arnés no llega; uno ajeno sí
#   T9  SmokeRun_ProjectTest_SecondSaysNotMeasured_77     sin el arnés sale 0 diciendo NO MEDIDO → 77, no verde
#   T10 SmokeRun_ProjectTest_SameShell                    la segunda corre con el mismo bash (un builtin anda, como `npx` en Windows)
#   T11 SmokeRun_ProjectTest_LabScript_Refused            un guion de laboratorio no es una prueba del proyecto: exit 2
#   T12 SmokeRun_ProjectTest_NugetPackages_Pass           los paquetes de NuGet llegan
#
# 🔴 HOME falso siempre: el espejo de los humos (`gates.log`) vive bajo la HOME.
# Correr: bash scripts/tests/smoke-without-harness.test.sh
set -uo pipefail
AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SK="$AQUI/skills/tycon-pipeline/scripts"
SMOKE="$SK/smoke-run.sh"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
fallos=0; pasaron=0
ok(){ echo "✅ smoke-without-harness: $1"; pasaron=$((pasaron+1)); }
no(){ echo "❌ smoke-without-harness: $1"; fallos=$((fallos+1)); }

command -v node >/dev/null || { echo "❌ smoke-without-harness: sin node no se puede medir nada"; exit 1; }
unset NODE_TEST_CONTEXT TYCON_EVIDENCE_KEY TYCON_SMOKE_REDACT TYCON_RUNTIME_MATRIX_LEGACY NODE_OPTIONS NODE_PATH \
  npm_config_cache NPM_CONFIG_CACHE PLAYWRIGHT_BROWSERS_PATH NUGET_PACKAGES XDG_CACHE_HOME

# USERPROFILE con HOME: en Windows, Node saca de ahí la casa, y esta suite borra NODE_OPTIONS (por donde llega la pieza que
# la haría seguir a HOME). LOCALAPPDATA también: T4 crea ahí la carpeta de los navegadores, y la real es de quien corre
export HOME="$TMP/casa" USERPROFILE="$TMP/casa" LOCALAPPDATA="$TMP/casa/AppData/Local"; mkdir -p "$HOME/.claude/.tycon-pipeline" "$HOME/.tycon/harness"
GATES="$HOME/.claude/.tycon-pipeline/gates.log"
export TMPDIR="$TMP/tmpdir"; mkdir -p "$TMPDIR"
echo '// ayudante' > "$HOME/.tycon/harness/ayudante.js"

REPO="$TMP/repo"; mkdir -p "$REPO"; git init -q "$REPO"
EV="$REPO/.advisors/dod-runtime"

# ultima <archivo> <expresión js sobre `e`> — evalúa sobre la última línea JSON del archivo.
ultima(){ node -e 'const fs=require("fs");const l=fs.readFileSync(process.argv[1],"utf8").trim().split("\n").pop();const e=JSON.parse(l);process.stdout.write(String(eval(process.argv[2])))' "$1" "$2"; }
humo(){ (cd "$REPO" && bash "$SMOKE" "$EV" "$@") > "$TMP/salida" 2>&1; }

# ── T1 — la prueba necesita la HOME de quien la corre ─────────────────────────────────────────────────────────────
humo 3.1 --acs 1 --pass-if 'la capa se abre' --project-test -- sh -c 'test -f "$HOME/.tycon/harness/ayudante.js"'
rc=$?
R="$EV/3.1-smoke-ledger.jsonl"
if [ "$rc" != 0 ] && [ "$(ultima "$R" 'e.exit')" != 0 ] && [ "$(ultima "$R" 'e.without_harness.exit')" != 0 ] \
  && [ "$(ultima "$GATES" 'e.without_harness.exit')" = "$(ultima "$R" 'e.without_harness.exit')" ] \
  && grep -q 'pasa con el arnés y falla sin él' "$TMP/salida"; then
  ok "T1 lee la HOME → rojo (rc=$rc), con el motivo, en el registro y en el espejo"
else
  no "T1 rc=$rc registro=$(ultima "$R" 'JSON.stringify(e.without_harness)') salida=$(head -c 400 "$TMP/salida")"
fi

# ── T2 — la prueba necesita una variable del arnés ────────────────────────────────────────────────────────────────
TYCON_GUIDES_DIR="$TMP" humo 3.2 --acs 1 --pass-if 'x' --project-test -- sh -c 'test -n "${TYCON_GUIDES_DIR:-}"'
rc2=$?
CLAUDE_PROJECT_DIR="$TMP" humo 3.3 --acs 1 --pass-if 'x' --project-test -- sh -c 'test -n "${CLAUDE_PROJECT_DIR:-}"'
rc3=$?
if [ "$rc2" != 0 ] && [ "$rc3" != 0 ]; then ok "T2 TYCON_* y CLAUDE_* no llegan a la segunda corrida"
else no "T2 rc TYCON=$rc2 CLAUDE=$rc3"; fi

# ── T3 — una prueba que no depende del arnés: verde, con su límite ────────────────────────────────────────────────
humo 3.4 --acs 1 --pass-if 'x' --project-test -- node -e 'console.log("layer-check ok")'
rc=$?
R="$EV/3.4-smoke-ledger.jsonl"
if [ "$rc" = 0 ] && [ "$(ultima "$R" 'e.exit')" = 0 ] && [ "$(ultima "$R" 'e.without_harness.exit')" = 0 ] \
  && [ "$(ultima "$GATES" 'e.without_harness.exit')" = 0 ] \
  && ultima "$R" 'e.without_harness.limit' | grep 'ruta absoluta' >/dev/null; then
  ok "T3 verde, y el renglón dice que una ruta absoluta no la ve esta corrida"
else
  no "T3 rc=$rc registro=$(ultima "$R" 'JSON.stringify(e.without_harness)')"
fi

# ── T4 — el caché de npm y los navegadores de Playwright llegan; la HOME no ──────────────────────────────────────
NPMC="$HOME/.npm"
case "$(uname -s)" in
  Darwin) NAV="$HOME/Library/Caches/ms-playwright" ;;
  MINGW*|MSYS*|CYGWIN*)
    NAV="$(node -e 'process.stdout.write(require("path").join(process.argv[1], "ms-playwright"))' "${LOCALAPPDATA:-}")"
    NPMC="$(node -e 'process.stdout.write(require("path").join(process.argv[1], "npm-cache"))' "${LOCALAPPDATA:-}")" ;;
  *) NAV="$HOME/.cache/ms-playwright" ;;
esac
mkdir -p "$NAV"
# en Windows una misma ruta llega como `C:\…` en una variable y como `C:/…` en un argumento: se comparan resueltas
humo 3.5 --acs 1 --pass-if 'x' --project-test -- node -e '
const same = (a, b) => Boolean(a) && require("path").resolve(a) === require("path").resolve(b);
const first = same(process.env.HOME, process.argv[1]);
const ok = !first && same(process.env.npm_config_cache, process.argv[2]) && same(process.env.PLAYWRIGHT_BROWSERS_PATH, process.argv[3]);
if (!first) console.log("vista", process.env.HOME, process.env.npm_config_cache, process.env.PLAYWRIGHT_BROWSERS_PATH);
process.exit(first || ok ? 0 : 1)' "$HOME" "$NPMC" "$NAV"
rc=$?
R="$EV/3.5-smoke-ledger.jsonl"
if [ "$rc" = 0 ] && [ "$(ultima "$R" 'e.without_harness.exit')" = 0 ]; then
  ok "T4 HOME temporal, con npm_config_cache y PLAYWRIGHT_BROWSERS_PATH de la casa real"
else
  no "T4 rc=$rc salida=$(head -c 600 "$TMP/salida")"
fi
# uno ya puesto se respeta
PLAYWRIGHT_BROWSERS_PATH="$TMP/navs" npm_config_cache="$TMP/npmc" humo 3.6 --acs 1 --pass-if 'x' --project-test -- node -e '
process.exit(process.env.PLAYWRIGHT_BROWSERS_PATH === process.argv[1] && process.env.npm_config_cache === process.argv[2] ? 0 : 1)' "$TMP/navs" "$TMP/npmc"
rc=$?
if [ "$rc" = 0 ]; then ok "T4b los valores ya puestos llegan tal cual"; else no "T4b rc=$rc salida=$(head -c 400 "$TMP/salida")"; fi

# ── T5 — primera corrida en rojo: no hay segunda ──────────────────────────────────────────────────────────────────
: > "$TMP/cuenta"
humo 3.7 --acs 1 --pass-if 'x' --project-test -- sh -c 'echo . >> "$1"; exit 4' _ "$TMP/cuenta"
rc=$?
R="$EV/3.7-smoke-ledger.jsonl"
if [ "$rc" = 4 ] && [ "$(wc -l < "$TMP/cuenta" | tr -d ' ')" = 1 ] && [ "$(ultima "$R" 'e.without_harness.exit')" = null ]; then
  ok "T5 rojo de entrada: una sola corrida, sin segunda"
else
  no "T5 rc=$rc corridas=$(wc -l < "$TMP/cuenta") campo=$(ultima "$R" 'JSON.stringify(e.without_harness)')"
fi

# ── T6 — sin la opción: una sola corrida y sin el campo ───────────────────────────────────────────────────────────
: > "$TMP/cuenta"
humo 3.8 --acs 1 --pass-if 'x' -- sh -c 'echo . >> "$1"' _ "$TMP/cuenta"
rc=$?
R="$EV/3.8-smoke-ledger.jsonl"
if [ "$rc" = 0 ] && [ "$(wc -l < "$TMP/cuenta" | tr -d ' ')" = 1 ] && [ "$(ultima "$R" '"without_harness" in e')" = false ]; then
  ok "T6 sin --project-test: una corrida, sin campo"
else
  no "T6 rc=$rc corridas=$(wc -l < "$TMP/cuenta")"
fi
: > "$TMP/cuenta"
humo 3.9 --acs 1 --pass-if 'x' --project-test -- sh -c 'echo . >> "$1"' _ "$TMP/cuenta"
if [ "$(wc -l < "$TMP/cuenta" | tr -d ' ')" = 2 ]; then ok "T6b con --project-test: dos corridas"
else no "T6b corridas=$(wc -l < "$TMP/cuenta")"; fi

# ── T7 — con --compare no corre ───────────────────────────────────────────────────────────────────────────────────
humo 3.10 --project-test --compare -- true
rc=$?
if [ "$rc" = 2 ] && [ ! -f "$EV/3.10-smoke-ledger.jsonl" ]; then ok "T7 --project-test con --compare: exit 2, sin renglón"
else no "T7 rc=$rc"; fi

# ── T8 — NODE_OPTIONS del arnés no llega; uno ajeno sí ────────────────────────────────────────────────────────────
NODE_OPTIONS="--require=$HOME/.tycon/harness/ayudante.js" humo 3.11 --acs 1 --pass-if 'x' --project-test -- sh -c 'echo "${NODE_OPTIONS:-}" >> "$1"' _ "$TMP/no8"
NODE_OPTIONS="--max-old-space-size=2048" humo 3.12 --acs 1 --pass-if 'x' --project-test -- sh -c 'echo "${NODE_OPTIONS:-}" >> "$1"' _ "$TMP/si8"
if [ "$(sed -n 2p "$TMP/no8")" = "" ] && [ "$(sed -n 2p "$TMP/si8")" = "--max-old-space-size=2048" ]; then
  ok "T8 NODE_OPTIONS que nombra el arnés no llega; el ajeno sí"
else
  no "T8 arnés=«$(sed -n 2p "$TMP/no8" 2>/dev/null)» ajeno=«$(sed -n 2p "$TMP/si8" 2>/dev/null)»"
fi

# ── T9 — sin el arnés dice NO MEDIDO y sale 0: no es verde ───────────────────────────────────────────────────────
TYCON_GUIDES_DIR="$TMP" humo 3.13 --acs 1 --pass-if 'x' --project-test -- sh -c 'if [ -n "${TYCON_GUIDES_DIR:-}" ]; then echo ok; else echo "⏭ capa: NO MEDIDO — sin el arnés"; fi'
rc=$?
R="$EV/3.13-smoke-ledger.jsonl"
if [ "$rc" = 77 ] && [ "$(ultima "$R" 'e.without_harness.exit')" = 77 ] && [ "$(ultima "$R" 'e.exit')" = 77 ]; then
  ok "T9 la segunda dice NO MEDIDO → 77 en el registro, no verde"
else
  no "T9 rc=$rc campo=$(ultima "$R" 'JSON.stringify(e.without_harness)' 2>/dev/null)"
fi

# ── T10 — el mismo shell: un builtin de bash corre en las dos ─────────────────────────────────────────────────────
humo 3.14 --acs 1 --pass-if 'x' --project-test -- eval true
rc=$?
if [ "$rc" = 0 ] && [ "$(ultima "$EV/3.14-smoke-ledger.jsonl" 'e.without_harness.exit')" = 0 ]; then ok "T10 la segunda corre con el mismo bash"
else no "T10 rc=$rc salida=$(head -c 400 "$TMP/salida")"; fi

# ── T11 — un guion de laboratorio no es una prueba del proyecto ───────────────────────────────────────────────────
mkdir -p "$EV"; printf 'console.log("lab")\n' > "$EV/3.15-lab.js"
humo 3.15 --acs 1 --pass-if 'x' --project-test -- node "$EV/3.15-lab.js"
rc=$?
if [ "$rc" = 2 ] && [ ! -f "$EV/3.15-smoke-ledger.jsonl" ]; then ok "T11 guion de laboratorio con --project-test: exit 2, sin renglón"
else no "T11 rc=$rc salida=$(head -c 400 "$TMP/salida")"; fi

# ── T12 — los paquetes de NuGet llegan ────────────────────────────────────────────────────────────────────────────
PKGS_DIR="$(node -e 'process.stdout.write(require("path").join(process.argv[1], ".nuget", "packages"))' "$HOME")"
humo 3.16 --acs 1 --pass-if 'x' --project-test -- node -e '
const same = (a, b) => Boolean(a) && require("path").resolve(a) === require("path").resolve(b);
process.exit(same(process.env.HOME, process.argv[1]) || Object.values(process.env).some((v) => same(v, process.argv[2])) ? 0 : 1)' "$HOME" "$PKGS_DIR"
rc=$?
if [ "$rc" = 0 ]; then ok "T12 la carpeta de paquetes de NuGet de la casa real llega a la segunda"; else no "T12 rc=$rc salida=$(head -c 400 "$TMP/salida")"; fi

echo "smoke-without-harness: $pasaron ok, $fallos con fallas"
[ "$fallos" = 0 ]
