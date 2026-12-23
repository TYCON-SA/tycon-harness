#!/usr/bin/env bash
# scan-pr.sh — el buscador de secretos (gitleaks) sobre los commits que trae un pedido del repo de historias.
#
#   bash scripts/ci/secret-scan/scan-pr.sh <repo> <rama destino>
#
# Lo llaman las plantillas del repo de historias (scripts/setup/harness/team-stories/), que bajan el arnés: un arreglo de
# este paso llega a cada repo sin tocar su pipeline. Escanea sólo lo que trae el pedido (`origin/<destino>..HEAD`) y no el
# árbol entero: lo viejo se limpia aparte. Si el pedido trae commits y gitleaks no escaneó ninguno, es rojo: un escaneo que
# no corrió no es limpio. La única salvedad es la memoria comprimida de engram, que gitleaks no cuenta.
#
# Salida: 0 sin secretos · 1 hay secretos, o el escaneo no corrió. Su prueba: scripts/tests/secret-scan-evidence-hashes.test.js.
set -u
REPO="${1:?uso: scan-pr.sh <repo> <rama destino>}"
TARGET="${2:?uso: scan-pr.sh <repo> <rama destino>}"
TARGET="${TARGET#refs/heads/}"
IMAGE=ghcr.io/gitleaks/gitleaks:v8.30.1@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f

# un aviso en la forma de cada plataforma: report <error|warning> <texto>
report() { if [ -n "${GITHUB_ACTIONS:-}" ]; then echo "::$1::$2"; else echo "##vso[task.logissue type=$1]$2"; fi; }

if ! command -v docker >/dev/null; then report error "docker no está en el agente: el escaneo de secretos no puede correr"; exit 1; fi
# en Actions el checkout ya trae la rama destino y no deja la credencial para pedirla otra vez
if [ -z "${GITHUB_ACTIONS:-}" ] && ! git -C "$REPO" fetch --no-tags origin "$TARGET"; then
  report warning "No se pudo actualizar origin/$TARGET: se usa lo que trajo el checkout"
fi
if ! git -C "$REPO" rev-parse --verify -q "origin/$TARGET" >/dev/null; then
  report error "No existe origin/$TARGET en el clon: no se puede saber qué trae el pedido"; exit 1
fi

# la imagen se baja antes, con reintento: un corte del registro no es un hallazgo
for intento in 1 2 3; do
  docker pull -q "$IMAGE" >/dev/null && break
  if [ "$intento" = 3 ]; then report error "No se pudo bajar $IMAGE tras 3 intentos: el escaneo no puede correr"; exit 1; fi
  sleep $((intento * 10))
done

# la configuración: las reglas de fábrica (o el .gitleaks.toml del repo, si trae uno) más la excepción de las huellas
CONFIG="${RUNNER_TEMP:-${AGENT_TEMPDIRECTORY:-${TMPDIR:-/tmp}}}/gitleaks-evidencia.toml"
if [ -f "$REPO/.gitleaks.toml" ]; then BASE_RULES='path = "/repo/.gitleaks.toml"'; else BASE_RULES='useDefault = true'; fi
if ! { printf '[extend]\n%s\n\n' "$BASE_RULES" && sed -n '/^\[\[allowlists\]\]$/,$p' "$(dirname "$0")/evidence-hashes.toml"; } > "$CONFIG"; then
  report error "No se pudo armar la configuración de gitleaks: el escaneo no puede correr"; exit 1
fi

EXPECTED=$(git -C "$REPO" rev-list --count --no-merges "origin/$TARGET..HEAD") || { report error "git no pudo contar los commits del pedido: el escaneo no puede correr"; exit 1; }
echo "🔍 Secretos en los $EXPECTED commit(s) que trae el pedido (origin/$TARGET..HEAD)"
OUTPUT=$(docker run --rm -v "$REPO":/repo -v "$CONFIG":/cfg/gitleaks.toml:ro \
  -e GIT_CONFIG_COUNT=1 -e GIT_CONFIG_KEY_0=safe.directory -e GIT_CONFIG_VALUE_0='*' \
  "$IMAGE" detect --source /repo --config /cfg/gitleaks.toml --log-opts="--no-merges origin/$TARGET..HEAD" \
  --redact --verbose --no-banner --no-color 2>&1)
RC=$?
printf '%s\n' "$OUTPUT"
SCANNED=$(printf '%s\n' "$OUTPUT" | sed -n 's/.* \([0-9][0-9]*\) commits scanned.*/\1/p' | tail -1)
if [ "$RC" -ne 0 ] && [ "$RC" -ne 1 ]; then report error "gitleaks terminó con código $RC: el escaneo no corrió bien, no se puede dar por limpio"; exit 1; fi
if [ "$EXPECTED" -gt 0 ] && [ "${SCANNED:-0}" -eq 0 ]; then
  # La memoria comprimida de engram es binaria y gitleaks no la cuenta. Si es lo único que tocan los commits del pedido,
  # no hay otra cosa que escanear; cualquier otro archivo, aunque un commit lo sume y otro lo borre, exige el escaneo.
  # Los commits de merge no se miran, igual que en el escaneo
  FILES=$(git -C "$REPO" log --no-merges --no-renames --format= --name-only "origin/$TARGET..HEAD" && git -C "$REPO" diff --no-renames --name-only "origin/$TARGET...HEAD") || FILES=""
  OTHERS=$(printf '%s\n' "$FILES" | sed '\#^\.engram/chunks/[^/]*\.jsonl\.gz$#d') || OTHERS="no se pudo leer"
  if [ "$RC" -eq 0 ] && [ -n "$FILES" ] && [ -z "$OTHERS" ]; then echo "El pedido trae sólo memoria comprimida de engram: no hay otros archivos que escanear"; exit 0; fi
  report error "El pedido trae $EXPECTED commit(s) y gitleaks no escaneó ninguno: no se puede dar por limpio"; exit 1
fi
if [ "$RC" -eq 1 ]; then
  report error "El pedido trae secretos (arriba, tapados). Sacalos del commit, reemplazalos por *** o una variable, y rotalos si son reales"; exit 1
fi
echo "✅ sin secretos en lo que trae el pedido ($SCANNED commit(s) escaneados)"
