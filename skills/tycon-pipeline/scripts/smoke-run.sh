#!/usr/bin/env bash
# =============================================================================
# smoke-run.sh — registra un smoke runtime (curl/lo que sea) como EVIDENCIA
# machine-readable para runtime-matrix.js (regla DODRT-C6).
#
# Por qué: un smoke por curl descripto en PROSA (Debug Log de la
# story) no deja a ninguna capa mecánica saber si de verdad corrió. Este
# wrapper corre el comando, captura el EXIT CODE REAL y lo appendea a:
#   1. <evidence-dir>/<story>-smoke-ledger.jsonl        (el repo)
#   2. ~/.tycon/state/gates.log              (espejo global, append-only)
# runtime-matrix.js solo cuenta entries que existen EN AMBOS (anti escritura a
# mano del ledger) y con exit 0.
#
# La prueba dice qué esperaba y qué salió:
#   · un humo que nombra criterios (`--acs`) escribe ANTES de correr qué tiene que pasar (`--pass-if`, y
#     opcional `--fail-if`). Sin `--pass-if` no corre. Un humo sin `--acs` (sembrar las precondiciones de
#     un AC) no lo necesita, y conviene correrlo igual por acá para que quede rastro;
#   · la salida del comando (con la de error mezclada) se ve en la terminal y además se guarda recortada
#     (≤ 8 KB) y tapada en <evidence-dir>/<story>-smoke-outputs/, con su sha256 en el registro Y el espejo;
#   · la línea lleva `"v":2`: la matriz exige la salida intacta para contarla.
#
# Imagen de pantalla — el humo de un criterio de pantalla deja su imagen:
#   · `--capture <archivo.png|.webm>` guarda en <evidence-dir>/<story>-smoke-captures/ una captura o una grabación del
#     navegador real, atada a los criterios del humo (`--acs`). Su sha256 va en el registro (`capture_sha`, junto a la
#     ruta `capture`) y en el espejo: la matriz sólo la cuenta si la imagen sigue siendo la que se selló al correr.
#     La imagen se saca ANTES (el E2E, o Playwright suelto) y se pasa acá; un archivo que no existe o que no es png ni
#     webm hace fallar el humo sin correr el comando. Siempre del sitio de laboratorio, nunca con datos de un cliente.
#
# Uso:
#   smoke-run.sh <evidence-dir> <ruta-de-la-story.md | story-id> --acs 8,9 \
#     --pass-if '<qué tiene que pasar>' [--fail-if '<qué lo da por malo>'] [--capture <archivo.png|.webm>] \
#     [--exercises <repo>[,<repo>…]] [--project-test] \
#     -- <comando...>
#   (con la ruta, la clave del registro la calcula lib/evidence-key.js)
# Ejemplo:
#   smoke-run.sh .../.advisors/dod-runtime 10.4 --acs 9 \
#     --pass-if 'responde 201 y el artículo aparece en el pedido 42' -- \
#     curl -sf -X POST http://localhost:5001/api/pedidos/42/articulos ...
#
# Una prueba que queda en el repo del proyecto (`--project-test`): después de un verde se corre una vez más sin la HOME ni
# las variables del arnés (lib/project-test-run.js), como la correría la CI del proyecto. Si ahí falla, el humo queda rojo.
#
# Exit: el exit code REAL del comando (0 se registra como evidencia válida;
# !=0 también se registra, pero la matriz no lo cuenta). Una excepción: si sale 0 y su última línea dice
# «⏭ <suite>: NO MEDIDO — <motivo>», queda 77 con el motivo en `not_measured` (no midió, no es verde).
# =============================================================================
set -u

EVIDENCE_DIR="${1:?Falta <evidence-dir>}"
STORY_ID="${2:?Falta <story-id> o la ruta de la story}"
shift 2

# ── La CLAVE de la evidencia ──
# Con la RUTA de la story (lo recomendado) la clave sale de lib/evidence-key.js: el número solo si es
# único en su repo, `<tema>__<número>` si se repite — así dos stories con el mismo número y temas distintos no escriben
# en el mismo registro. Con un número a mano sigue andando, pero en un número repetido el registro queda
# huérfano (la matriz lo nombra y no lo cuenta). Si la clave no se puede decidir, NO se corre el humo:
# un humo registrado bajo una clave adivinada es evidencia que puede terminar contándole a otra story.
case "$STORY_ID" in
  *.md)
    if [ ! -f "$STORY_ID" ]; then
      echo "smoke-run.sh: no encontré la story $STORY_ID — no se corre el humo (una ruta mal escrita no puede nombrar evidencia)." >&2
      exit 2
    fi
    KEY_JS="$(cd "$(dirname "$0")" && pwd)/lib/evidence-key.js"
    if ! STORY_KEY="$(node "$KEY_JS" "$STORY_ID")" || [ -z "$STORY_KEY" ]; then
      echo "smoke-run.sh: no pude calcular la clave de la evidencia de $STORY_ID — no se corre el humo." >&2
      exit 2
    fi
    STORY_ID="$STORY_KEY" ;;
esac
# El id (a mano o calculado) nombra un archivo y entra en una línea JSON: sólo letras, números y `. _ + ~ -`, sin
# `..`. Una barra o un `../` escribirían fuera de la carpeta de evidencia; una comilla rompería el registro.
_ID_RE='^[A-Za-z0-9][A-Za-z0-9._+~-]*$'
if ! [[ "$STORY_ID" =~ $_ID_RE ]] || [[ "$STORY_ID" == *..* ]]; then
  echo "smoke-run.sh: «${STORY_ID}» no sirve para nombrar evidencia (sólo letras, números y . _ + ~ -, sin ..) — no se corre el humo." >&2
  exit 2
fi

ACS=""
MUTATES=0
ENTORNO=""
EJERCITA=""
# --compare (historia 8.167): además del humo de siempre, el comando se corre con main y con el cambio, aislados y sin
# red, y el resultado queda en compare-previous.json de la corrida. --covers <archivo>[:<subcomando>],…: los
# candidatos que cubre un humo que corre un laboratorio con {raiz}; va sólo con --compare. Repetida, suma: vale lo mismo
# que la lista con comas.
# Un humo comparado ya corre en una casa de prueba y con el navegador apagado (TYCON_CHROME=0): la corrida única por
# lib/isolated-run.js y los dos lados de la comparación por lib/compare-previous.js. Envolverlo en
# `env HOME=<temporal> TYCON_CHROME=0` no hace falta; si viene envuelto, igual se sabe qué archivo corre y cubre sin --covers.
COMPARE=0
PROJECT_TEST=0
COVERS=""; COVERS_SET=0
PASA_SI=""; PASA_SI_SET=0
FALLA_SI=""; FALLA_SI_SET=0
CAPTURE=""; CAPTURE_SET=0
# Flags opcionales en cualquier orden antes del `--`.
# --mutates (DODRT-C8): declara que este smoke
# EJECUTA una mutación de estado. Es la vía para productos sin superficie HTTP ni navegador
# (el MCP habla por stdio: la matriz no puede olfatear un `-X DELETE` que no existe). No es
# más débil que olfatear el comando — un `-X DELETE` también lo escribe el agente; la garantía
# real es el exit code que este wrapper captura. El flag viaja al ledger Y al espejo de
# gates.log: la matriz lo acepta SOLO si el espejo (fuera del repo, append-only) lo trae.
while true; do
  case "${1:-}" in
    --acs)
      # Guard: `--acs` sin valor (o con `--` como "valor") registraría evidencia mal atribuida
      # o moriría con un `unbound variable` críptico. Mensaje claro y exit 2, sin correr nada.
      if [ $# -lt 2 ] || [ "$2" = "--" ]; then
        echo "smoke-run.sh: --acs necesita un valor (ej: --acs 1,3)" >&2
        exit 2
      fi
      ACS="$2"; shift 2 ;;
    --mutates) MUTATES=1; shift ;;
    # Contra qué entorno corrió el humo (`staging`): un criterio con una prueba de Nivel `staging` lo pide para pasar a
    # done. Va al registro y al espejo, como `--mutates`. Sólo minúsculas, números y guiones.
    --environment)
      if [ $# -lt 2 ] || ! [[ "$2" =~ ^[a-z][a-z0-9-]*$ ]]; then
        echo "smoke-run.sh: --environment necesita el nombre del entorno en minúsculas (ej: --environment staging)" >&2
        exit 2
      fi
      ENTORNO="$2"; shift 2 ;;
    # Qué repos ejercita el humo, por su nombre (el de la carpeta del repo): `--exercises Back` para un curl a la API.
    # Un cambio en otro repo de la historia no vence esta evidencia. Sin la opción, la vence un cambio en cualquiera.
    # Va al registro y al espejo, como `--mutates`.
    --exercises)
      if [ $# -lt 2 ] || ! [[ "$2" =~ ^[A-Za-z0-9._-]+(,[A-Za-z0-9._-]+)*$ ]]; then
        echo "smoke-run.sh: --exercises necesita el nombre de los repos que ejercita, separados por comas (ej: --exercises Back)" >&2
        exit 2
      fi
      EJERCITA="$2"; shift 2 ;;
    --compare) COMPARE=1; shift ;;
    # La prueba queda en el repo del proyecto y la corre su CI, donde el arnés no está (#2156): se corre una vez más sin él.
    --project-test) PROJECT_TEST=1; shift ;;
    --covers)
      if [ $# -lt 2 ] || [ "$2" = "--" ]; then
        echo "smoke-run.sh: --covers necesita los candidatos que cubre (ej: --covers skills/x/marker.js:adhoc)" >&2
        exit 2
      fi
      COVERS="${COVERS:+$COVERS,}$2"; COVERS_SET=1; shift 2 ;;
    # La expectativa, escrita antes de correr. Texto libre: no la evalúa este envoltorio (para eso
    # están `curl -f` / `jq -e` dentro del comando); la lee el revisor de cierre contra la salida guardada
    # (DODRT-W4). Vacía, sólo blancos, o con `--` como «valor» → exit 2 sin correr nada.
    # La imagen del navegador real que prueba un criterio de pantalla. Sin valor, o con `--` como «valor» → exit 2.
    --capture)
      if [ $# -lt 2 ] || [ "$2" = "--" ]; then
        echo "smoke-run.sh: --capture necesita la ruta de una captura (.png) o de una grabación (.webm) del navegador (ej: --capture pantalla.png)" >&2
        exit 2
      fi
      CAPTURE="$2"; CAPTURE_SET=1; shift 2 ;;
    --pass-if|--fail-if)
      if [ $# -lt 2 ] || [ "$2" = "--" ] || [ -z "$(printf '%s' "$2" | tr -d '[:space:]')" ]; then
        echo "smoke-run.sh: $1 necesita un texto: qué tiene que pasar para dar el humo por bueno (ej: $1 'responde 201 con el id del pedido')" >&2
        exit 2
      fi
      if [ "$1" = "--pass-if" ]; then PASA_SI="$2"; PASA_SI_SET=1; else FALLA_SI="$2"; FALLA_SI_SET=1; fi
      shift 2 ;;
    *) break ;;
  esac
done
if [ "${1:-}" != "--" ]; then
  echo "smoke-run.sh: falta el separador -- antes del comando" >&2
  exit 2
fi
shift
if [ "$PROJECT_TEST" = 1 ] && [ "$COMPARE" = 1 ]; then
  echo "smoke-run.sh: --project-test no va con --compare: el humo comparado ya corre aislado; la prueba del proyecto va en su propio humo — no se corre." >&2
  exit 2
fi
if [ "$COVERS_SET" = 1 ] && [ "$COMPARE" != 1 ]; then
  echo "smoke-run.sh: --covers va con --compare: declara qué candidatos cubre un humo comparado — no se corre." >&2
  exit 2
fi

# ── `{raiz}` en el comando (historia 8.167, decisión 13) ──
# El humo de siempre lo corre con la raíz real del repo del candidato (la de los --covers, o la del archivo que corre);
# la comparación, con la de cada clon. El registro guarda el comando con `{raiz}` literal.
COMPARE_JS="$(cd "$(dirname "$0")" && pwd)/lib/compare-previous.js"
RUN_CMD=("$@")
case " $* " in
  *"{raiz}"*)
    RAIZ_REAL="$(node "$COMPARE_JS" raiz --covers "$COVERS" -- "$@" 2>/dev/null || true)"
    [ -n "$RAIZ_REAL" ] || RAIZ_REAL="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
    RUN_CMD=()
    # sin `${a//…/$RAIZ_REAL}`: bash 5.2 (el de Git en Windows) le saca las `\` al reemplazo, y `C:\Users\…` queda `C:Users…`.
    # Se corta y se pega: la raíz va tal cual
    MARCA='{raiz}'
    for a in "$@"; do
      armado=''
      while [[ "$a" == *"$MARCA"* ]]; do armado+="${a%%"$MARCA"*}$RAIZ_REAL"; a="${a#*"$MARCA"}"; done
      RUN_CMD+=("$armado$a")
    done ;;
esac
# Obligatorio para todo humo con criterios. Un humo que dice cubrir un AC
# sin decir qué esperaba es el que convierte «verificado corriendo» en «terminó con 0».
if [ -n "$ACS" ] && [ "$PASA_SI_SET" != 1 ]; then
  echo "smoke-run.sh: un humo con --acs tiene que decir antes de correr qué tiene que pasar — no se corre." >&2
  echo "  forma: smoke-run.sh <evidence-dir> <story> --acs $ACS --pass-if '<qué tiene que pasar>' [--fail-if '<…>'] -- <comando…>" >&2
  echo "  (sembrar las precondiciones de un AC va sin --acs)" >&2
  exit 2
fi

# Un humo comparado envuelto en `env HOME=…`: la casa de prueba ya la pone la ejecución aislada. Se dice y corre igual.
if [ "$COMPARE" = 1 ] && [ "${1:-}" = env ]; then
  case " $* " in *" HOME="*) echo "[smoke-run] el humo comparado ya corre en una casa de prueba y con TYCON_CHROME=0: el env HOME=… sobra (no molesta)." >&2 ;; esac
fi

# ── La ejecución aislada (historia 8.314) ──
# Un humo comparado, y uno cuyo programa es un guion de laboratorio (en .advisors/dod-runtime/, o suelto en una carpeta
# temporal), corren con una casa aparte y sin poder escribir en la de la cuenta (lib/isolated-run.js). Se decide antes de
# escribir nada: lo que se niega no deja renglón. Un humo común no pasa por ahí y sigue como siempre, también sin
# isolated-run.js al lado; sin él, lo que podría ser de laboratorio no corre.
ISOLATED_JS="$(cd "$(dirname "$0")" && pwd)/lib/isolated-run.js"
AISLAR=()
DECIDE_RC=99
if [ -f "$ISOLATED_JS" ]; then
  DECIDE_ARGS=(decide)
  [ "$COMPARE" = 1 ] && DECIDE_ARGS+=(--compare)
  [ -n "$COVERS" ] && DECIDE_ARGS+=(--covers "$COVERS")
  [ -n "${RAIZ_REAL:-}" ] && DECIDE_ARGS+=(--root "$RAIZ_REAL")
  DECISION="$(node "$ISOLATED_JS" "${DECIDE_ARGS[@]}" -- "$@")"
  DECIDE_RC=$?
fi
case "$DECIDE_RC" in
  0)
    if [ "$(printf '%s\n' "$DECISION" | sed -n 1p)" = aislada ]; then
      AISLAR=(node "$ISOLATED_JS" exec)
      while IFS= read -r RAIZ_AISLADA; do
        [ -n "$RAIZ_AISLADA" ] && AISLAR+=(--root "$RAIZ_AISLADA")
      done < <(printf '%s\n' "$(printf '%s\n' "$DECISION" | sed 1d)")
      AISLAR+=(--)
    fi ;;
  2) exit 2 ;;
  *)
    if [ "$COMPARE" = 1 ]; then
      echo "smoke-run.sh: no pude armar la ejecución aislada ($ISOLATED_JS no está o no contestó): un humo comparado no corre con la casa real — no se corre." >&2
      exit 2
    fi
    LAB_NOMBRADO=0
    case " $* " in *.advisors/dod-runtime/*|*" /tmp/"*|*" /private/tmp/"*|*/var/folders/*) LAB_NOMBRADO=1 ;; esac
    if [ -n "${TMPDIR:-}" ]; then case " $* " in *"${TMPDIR%/}"*) LAB_NOMBRADO=1 ;; esac; fi
    if [ "$LAB_NOMBRADO" = 1 ]; then
      echo "smoke-run.sh: no pude armar la ejecución aislada ($ISOLATED_JS no está o no contestó) y el comando nombra una carpeta de laboratorio: no corre con la casa real — no se corre." >&2
      exit 2
    fi
    echo "[smoke-run] ⚠️ no pude decidir si el humo es de laboratorio ($ISOLATED_JS no está o no contestó): corre con la casa de siempre." >&2 ;;
esac
# Una prueba del proyecto no es un guion de laboratorio: el guion ya corre en su casa aparte, y su segunda corrida volvería a
# pasar por la ejecución aislada, que pone otra vez las variables del arnés. No se corre.
if [ "$PROJECT_TEST" = 1 ] && [ "${AISLAR[0]:-}" = node ]; then
  echo "smoke-run.sh: --project-test es para una prueba que queda en el repo del proyecto; este comando es un guion de laboratorio, que ya corre aislado — no se corre." >&2
  exit 2
fi
# La llave de prueba de Anthropic viaja sólo en la ejecución aislada. Un humo común correría con la casa y la credencial
# reales de quien lo lanza, y quien puso la llave creería que corre con ella: no se corre.
if [ -n "${TYCON_TEST_ANTHROPIC_API_KEY:-}" ] && [ "${AISLAR[0]:-}" != node ]; then
  echo "smoke-run.sh: hay una llave de prueba (TYCON_TEST_ANTHROPIC_API_KEY), pero este humo no corre en la ejecución aislada: correría con la casa y la credencial reales — no se corre. La prueba en vivo va como guion de laboratorio (en .advisors/dod-runtime/), que corre aislada y con la llave." >&2
  exit 2
fi

# ── La imagen, validada ANTES de correr ──
# Un archivo que no sirve de prueba no se descubre después de correr un comando que puede haber escrito: el humo falla acá
# y no corre nada. lib/capture-file.js mira la extensión (png o webm), que exista, que no sea un enlace simbólico, que no
# pase de 50 MB y que sus primeros bytes sean los del formato. La huella se calcula al copiarlo, después del comando.
CAPTURE_EXT=""
CAPTURE_JS="$(cd "$(dirname "$0")" && pwd)/lib/capture-file.js"
if [ "$CAPTURE_SET" = 1 ]; then
  CAPTURE_EXT="$(printf '%s' "${CAPTURE##*.}" | tr 'A-Z' 'a-z')"
  case "$CAPTURE_EXT" in
    png|webm) ;;
    *)
      echo "smoke-run.sh: --capture sólo acepta una captura .png o una grabación .webm del navegador (recibí: $CAPTURE) — no se corre el humo." >&2
      exit 2 ;;
  esac
  if [ ! -f "$CAPTURE" ] && [ ! -L "$CAPTURE" ]; then
    echo "smoke-run.sh: --capture: el archivo no existe: $CAPTURE — no se corre el humo. Sacá la imagen (.png o .webm) antes, con el E2E o con Playwright, y pasala acá." >&2
    exit 2
  fi
  if ! CAPTURE_PROBLEM="$(node "$CAPTURE_JS" check "$CAPTURE" png,webm)"; then
    echo "smoke-run.sh: --capture: $CAPTURE no sirve como captura (.png) ni como grabación (.webm): ${CAPTURE_PROBLEM:-no se pudo revisar} — no se corre el humo." >&2
    exit 2
  fi
  if [ -z "$ACS" ]; then
    echo "[smoke-run] ⚠️ --capture sin --acs: la imagen no queda atada a ningún criterio y no cuenta para ninguno." >&2
  fi
fi

TS="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

# ── La salida, guardada sin perder el código de salida ──
# Va a un temporal FUERA del repo (`mktemp` en $TMPDIR) y se borra siempre, también si el humo muere a mitad: la
# salida sin tapar no puede quedar en `.advisors/`, que viaja por git. Un TERM/INT/HUP sale por `exit`, y eso dispara
# el trap de EXIT.
# Lo que la evidencia prueba en cada repo hermano, antes de correr: el commit y la huella de lo que tenga sin commitear. Con
# el archivo en otro repo es lo único que dice qué se probó (lib/evidence-vs-commit.js). Sin node, o si no se puede, `[]`:
# la evidencia se lee como una sin ancla.
# la carpeta de la evidencia tiene que existir: sin ella, el repo sale del que tenga la carpeta de trabajo
mkdir -p "$EVIDENCE_DIR"
HERMANOS_JSON="$(node "$(cd "$(dirname "$0")" && pwd)/lib/companion-repos.js" anchors "$(git -C "$EVIDENCE_DIR" rev-parse --show-toplevel 2>/dev/null || pwd)" "$STORY_ID")"
[ -n "$HERMANOS_JSON" ] || HERMANOS_JSON='[]'

# La copia la hace un `tee` en una sustitución de proceso (`> >(…)`), no en una tubería: con `"$@" | tee`, bash
# espera a que se cierre la salida y no al comando, y un humo que deja un proceso de fondo con la salida abierta
# (arrancar la app para sembrar el «Given») colgaría el envoltorio; con un servidor, para siempre.
# 🔴 El código de salida es el del COMANDO (`$?`, sin tubería de por medio). Con `| tee` y sin `pipefail` sería el de
# `tee`, y un humo rojo quedaría registrado con exit 0: el mismo bug que test-gate.sh ya evita con su `tee`.
# Cómo terminó la copia lo deja `tee` en `<temporal>.rc`, y se lo espera hasta 5 s después del comando. Si no terminó,
# un proceso de fondo tiene la salida abierta: se guarda lo que salió hasta ahí, con aviso. Si terminó mal (disco lleno,
# o `smoke-run.sh … | head` que corta la tubería), la copia está incompleta: queda output: null y la matriz no lo cuenta.
# El precio: la salida de error va mezclada con la normal y el comando deja de ver una terminal (sin colores ni
# barras de progreso).
SALIDA_TMP="$(mktemp "${TMPDIR:-/tmp}/smoke-run.XXXXXX" 2>/dev/null)" || SALIDA_TMP=""
GUARDAR_SALIDA=0
# ── Cuánto tardó el comando ──
# El reloj de pared justo antes de lanzarlo y justo después de que vuelve, en las dos ramas de abajo: no cuenta la espera
# de la copia de la salida, el tapado, la imagen ni `--compare`. Lo lee `node` (bash 3.2 no tiene reloj en ms): su
# arranque suma decenas de ms, siempre de más. Sin lib/smoke-measures.js, el renglón queda con `duration_ms: null` y el
# motivo; el código de salida y el resto, como siempre.
MEASURES_JS="$(cd "$(dirname "$0")" && pwd)/lib/smoke-measures.js"
reloj(){ [ -f "$MEASURES_JS" ] && node "$MEASURES_JS" clock 2>/dev/null; }
# La entrada del humo comparado: un gancho lee su evento por la entrada, y sin ella la comparación mira sólo la entrada
# vacía. Una entrada que viene de un archivo (`< evento.json`) se copia y la reciben el comando y los dos lados de la
# comparación. Una tubería no se lee: si nunca se cierra, copiarla colgaría el humo; se dice que la comparación corre sin
# entrada.
ENTRADA_TMP=""
if [ "$COMPARE" = 1 ]; then
  if [ -f /dev/stdin ]; then
    ENTRADA_TMP="$(mktemp "${TMPDIR:-/tmp}/smoke-run-entrada.XXXXXX" 2>/dev/null)" || ENTRADA_TMP=""
    if [ -n "$ENTRADA_TMP" ] && cat > "$ENTRADA_TMP"; then exec 0< "$ENTRADA_TMP"
    else echo "[smoke-run] ⚠️ no pude copiar la entrada: la comparación corre sin ella." >&2; ENTRADA_TMP=""; fi
  # una tubería o un socket (Node pasa así `input:` en macOS): no se lee, se avisa
  elif [ -p /dev/stdin ] || [ -S /dev/stdin ]; then
    echo "[smoke-run] ⚠️ la entrada viene de una tubería o un socket: la comparación corre sin ella. Para compararla, pasala desde un archivo (< evento.json)." >&2
  fi
fi
WH_TMP=""
trap '[ -n "$SALIDA_TMP" ] && rm -f "$SALIDA_TMP" "$SALIDA_TMP.rc"; [ -n "$ENTRADA_TMP" ] && rm -f "$ENTRADA_TMP"; [ -n "$WH_TMP" ] && [ "$WH_TMP" != /dev/null ] && rm -f "$WH_TMP"' EXIT
# Todo comando que lanza un humo lleva la marca de prueba: con ella el tablero y la designación de la coordinadora se
# niegan a escribir el estado real (historia 8.314). La heredan también las corridas de la comparación.
export TYCON_TEST_RUN=1
RUN_CMD=(${AISLAR[@]+"${AISLAR[@]}"} "${RUN_CMD[@]}")
trap 'exit 143' TERM
trap 'exit 130' INT
trap 'exit 129' HUP
if [ -n "$SALIDA_TMP" ]; then
  # La salida de error del propio `tee` va a /dev/null: si no, mientras un proceso de fondo lo mantiene vivo, también
  # mantiene abierta la salida de error de quien llamó a smoke-run.sh (su error queda igual en `.rc`).
  # El `.rc` se escribe sólo si el temporal sigue ahí: con un proceso de fondo, `tee` termina después de que el trap
  # ya borró los dos, y escribirlo igual dejaría un archivo suelto en $TMPDIR.
  T0="$(reloj)"
  "${RUN_CMD[@]}" > >(exec sh -c 'tee "$1"; rc=$?; [ -e "$1" ] && echo "$rc" > "$2"' smoke-run-tee "$SALIDA_TMP" "$SALIDA_TMP.rc" 2>/dev/null) 2>&1
  EXIT=$?
  T1="$(reloj)"
  ESPERA=0
  while [ ! -s "$SALIDA_TMP.rc" ] && [ "$ESPERA" -lt 50 ]; do sleep 0.1; ESPERA=$((ESPERA + 1)); done
  if [ ! -s "$SALIDA_TMP.rc" ]; then
    echo "[smoke-run] ⚠️ un proceso de fondo del comando sigue con la salida abierta: se guarda lo que salió hasta ahora. Redirigí su salida (… > app.log 2>&1 &) para guardarla entera." >&2
    # La marca va DENTRO de la salida guardada, y por eso dentro de su sello: quien la lea (el revisor de cierre)
    # sabe que no está entera. Un aviso sólo por stderr no quedaría en ningún lado.
    printf '\n[… la salida siguió después de guardarla: un proceso de fondo la mantenía abierta …]\n' >> "$SALIDA_TMP"
    GUARDAR_SALIDA=1
  elif [ "$(cat "$SALIDA_TMP.rc")" = 0 ]; then
    GUARDAR_SALIDA=1
  else
    echo "[smoke-run] ⚠️ la copia de la salida se cortó (tee salió con $(cat "$SALIDA_TMP.rc")): el humo queda con output: null y la matriz no lo cuenta." >&2
  fi
else
  echo "[smoke-run] ⚠️ no pude crear un temporal para la salida: el humo corre igual y queda con output: null (la matriz no lo cuenta)." >&2
  T0="$(reloj)"
  "${RUN_CMD[@]}"
  EXIT=$?
  T1="$(reloj)"
fi

# ── Salir 0 diciendo «no medí» no es verde ──
# La misma regla que el nocturno (pipelines/azure-pipelines-banco.yml): una suite que sale 0 con su ÚLTIMA línea no
# vacía «⏭ <suite>: NO MEDIDO — <motivo>» no midió lo suyo (el freno instalado, sin pwsh…). El humo la registra con exit
# 77 y el motivo en `not_measured`, en el registro y en el espejo: la matriz cuenta sólo exit 0, así que no la cuenta, y
# quien llamó ve que no salió verde. Una marca que no es la última línea no cambia nada (lo suyo lo midió), y un rojo
# sigue con su código. Sin la salida guardada no se puede leer la marca; ese humo ya queda con output: null.
NOMED_FIELD=""
if [ "$EXIT" = 0 ] && [ -n "$SALIDA_TMP" ] && [ -s "$SALIDA_TMP" ]; then
  # el aviso que este guion agrega cuando un proceso de fondo deja la salida abierta no es del comando: se saltea
  ULTIMA="$(tr -d '\r' < "$SALIDA_TMP" | awk 'NF && $0 !~ /^\[… la salida siguió después de guardarla/ { l = $0 } END { print l }')"
  case "$ULTIMA" in
    "⏭ "*": NO MEDIDO"*)
      POR_QUE="${ULTIMA#*NO MEDIDO}"; POR_QUE="${POR_QUE# — }"; [ -n "$POR_QUE" ] || POR_QUE="sin motivo"
      # el motivo sale de la salida y viaja por git: pasa por el mismo tapado que ella
      POR_QUE_JSON="$(node -e 'process.stdout.write(JSON.stringify(require(process.argv[1]).expectativaParaGuardar(process.argv[2], { legacy: process.env.TYCON_SMOKE_REDACT !== "0" }).text))' "$(cd "$(dirname "$0")" && pwd)/lib/smoke-secrets.js" "$POR_QUE" 2>/dev/null)" || POR_QUE_JSON=''
      # si el tapado no puede correr, el aviso sale más abajo, con el del comando
      [ -n "$POR_QUE_JSON" ] || POR_QUE_JSON='"[motivo no registrado: no se pudo tapar]"'
      NOMED_FIELD=",\"not_measured\":$POR_QUE_JSON"
      EXIT=77
      echo "[smoke-run] ⏭ el comando salió 0 pero su última línea dice NO MEDIDO ($POR_QUE): queda con exit 77 y la matriz no lo cuenta." >&2 ;;
  esac
fi

# ── La prueba del proyecto, sin el arnés (#2156) ──
# Con `--project-test` y la primera corrida en verde, el comando corre otra vez sin la HOME de quien lo lanza y sin las
# variables del arnés (lib/project-test-run.js; pasan los cachés de npm, Playwright y NuGet), con el mismo bash. Su salida
# va a un temporal, no a la evidencia, y se muestra después: un proceso de fondo no deja colgada a quien llama. Un rojo ahí
# deja el humo rojo: en la CI del proyecto la prueba va a fallar. Salir 0 diciendo NO MEDIDO en la última línea tampoco es
# verde (77). El renglón dice el resultado y el límite (una ruta absoluta a la carpeta del arnés sigue al alcance: la ataja
# el freno de commit).
WH_FIELD=""
if [ "$PROJECT_TEST" = 1 ]; then
  WH_JS="$(cd "$(dirname "$0")" && pwd)/lib/project-test-run.js"
  WH_LIMIT="$(node -e 'process.stdout.write(JSON.stringify(require(process.argv[1]).LIMITE))' "$WH_JS" 2>/dev/null)"
  [ -n "$WH_LIMIT" ] || WH_LIMIT=null
  if [ "$EXIT" != 0 ]; then
    WH_FIELD=",\"without_harness\":{\"exit\":null,\"reason\":\"la primera corrida no salió verde\",\"limit\":$WH_LIMIT}"
  elif [ ! -f "$WH_JS" ]; then
    WH_FIELD=",\"without_harness\":{\"exit\":null,\"reason\":\"falta lib/project-test-run.js\",\"limit\":null}"
    echo "[smoke-run] ⛔ no pude correr la prueba sin el arnés (falta $WH_JS): el humo queda con exit 3." >&2
    EXIT=3
  else
    echo "[smoke-run] la prueba queda en el repo del proyecto: la corro otra vez sin la HOME ni las variables del arnés, como su CI…" >&2
    WH_TMP="$(mktemp "${TMPDIR:-/tmp}/smoke-run-sin-arnes.XXXXXX" 2>/dev/null)" || WH_TMP=/dev/null
    node "$WH_JS" exec --shell "${BASH:-bash}" -- "${RUN_CMD[@]}" > "$WH_TMP" 2>&1 < /dev/null
    WH_EXIT=$?
    if [ "$WH_TMP" != /dev/null ]; then
      cat "$WH_TMP" >&2
      if [ "$WH_EXIT" = 0 ]; then
        case "$(tr -d '\r' < "$WH_TMP" | awk 'NF { l = $0 } END { print l }')" in
          "⏭ "*": NO MEDIDO"*) WH_EXIT=77 ;;
        esac
      fi
      rm -f "$WH_TMP"
    fi
    WH_FIELD=",\"without_harness\":{\"exit\":$WH_EXIT,\"limit\":$WH_LIMIT}"
    if [ "$WH_EXIT" = 77 ]; then
      echo "[smoke-run] ⛔ sin el arnés la prueba dice NO MEDIDO: no mide lo suyo sin él, y en la CI del proyecto tampoco. El humo queda con exit 77." >&2
      EXIT=77
      NOMED_FIELD=",\"not_measured\":\"sin el arnés la prueba no midió lo suyo\""
    elif [ "$WH_EXIT" != 0 ]; then
      echo "[smoke-run] ⛔ pasa con el arnés y falla sin él (exit $WH_EXIT): la prueba depende de la HOME o de una variable del arnés, y en la CI del proyecto va a fallar. Que cargue lo suyo del repo (el ayudante de la capa: qa-guide.js vendor-layer-probe). Si la prueba no se puede correr dos veces seguidas (crea algo único, lee la entrada), ése es el motivo: que limpie lo suyo y no lea la entrada." >&2
      EXIT=$WH_EXIT
    fi
  fi
fi

# En la ejecución aislada, lo que el encierro niega sin matar (fuera de las carpetas vigiladas) no queda anotado: el comando
# sólo dice que no pudo escribir, con el texto del sistema. Si eso está en su salida y falló, se dice qué hacer en una
# línea, por la salida de error: no entra en la salida guardada ni repite el texto que se busca.
if [ "$EXIT" != 0 ] && [ "${AISLAR[0]:-}" = node ] && [ -n "$SALIDA_TMP" ] && grep -qE 'Operation not permitted|cannot create temp file' "$SALIDA_TMP" 2>/dev/null; then
  echo "[smoke-run] ⚠️ dentro de la ejecución aislada, el encierro le negó al comando escribir fuera de su casa aparte y de su repo (un here document o un temporal con otra carpeta): el encierro no se abre; corré esa suite como humo común" >&2
fi

# ── La duración y las medidas que imprimió el comando (`TYCON_MEASURE <nombre>=<valor><unidad>`) ──
# Las medidas se leen del temporal, entero, antes de que el trap lo borre; sin temporal, sólo la duración. El mismo
# fragmento va al registro y al espejo: la matriz confirma la medida contra el espejo, como el código de salida.
if [ -f "$MEASURES_JS" ] && MEAS_FIELD="$(node "$MEASURES_JS" fields "$T0" "$T1" ${SALIDA_TMP:+"$SALIDA_TMP"})" && [ -n "$MEAS_FIELD" ]; then
  :
else
  MEAS_FIELD=',"duration_ms":null,"duration_error":"no se pudo leer el reloj: falta lib/smoke-measures.js o node no respondió"'
  echo "[smoke-run] ⚠️ la duración del comando no se pudo medir ($MEASURES_JS): el renglón queda con duration_ms: null." >&2
fi

ACS_JSON="[$(echo "$ACS" | tr ',' '\n' | grep -E '^[0-9]+$' | paste -sd, -)]"
MUT_FIELD=""
if [ "$MUTATES" = "1" ]; then MUT_FIELD=',"mutates":true'; fi
if [ -n "$ENTORNO" ]; then MUT_FIELD="$MUT_FIELD,\"environment\":\"$ENTORNO\""; fi
if [ -n "$EJERCITA" ]; then
  # los nombres ya se validaron (letras, números, punto, guion y guion bajo): van entre comillas sin escapar nada
  EJ_JSON=""
  IFS=',' read -r -a EJ_LISTA < <(printf '%s\n' "$EJERCITA")
  for r in "${EJ_LISTA[@]}"; do EJ_JSON="$EJ_JSON${EJ_JSON:+,}\"$r\""; done
  MUT_FIELD="$MUT_FIELD,\"exercises\":[$EJ_JSON]"
fi

# ── El `cmd` se TAPA antes de escribirlo ──
# El ledger vive en `<repo>/.advisors/dod-runtime/`, que el .gitignore canónico deja VIAJAR por
# git a propósito (es la evidencia de cierre). Así que todo lo que entre en `cmd` termina en el
# repo, en el remoto y en la historia — incluida la credencial del smoke, escrita tal cual.
#
# No es hipotético: sin tapado quedan claves de API vivas, JWT y contraseñas SQL —hasta la de la base de
# PRODUCCIÓN— en los ledgers, y un tapado que no cubre comillas ni símbolos (`SQLCMDPASSWORD='…'`,
# `sqlcmd -P …`) las deja pasar. Documentarlo como convención no alcanza: el tapado es mecánico por eso.
#
# El tapado vive en lib/smoke-secrets.js (las formas, por qué esas y no un intérprete de shell).
# Tapar acá es seguro para la evidencia: `runtime-matrix.js` cruza el ledger contra el espejo de
# gates.log por `ts` + `story` + `acs` + `exit`, NUNCA por `cmd` (ver su §"confirmadas").
#
# TYCON_SMOKE_REDACT=0 apaga sólo el tapado general (para un caso donde el valor SEA el dato bajo
# prueba); las formas de contraseña, token y clave de la lista se tapan siempre.
#
# 🔴 Si el tapado no puede correr, el comando NO se escribe: queda un aviso en su lugar. Si no, un
# intérprete ausente (Windows) dejaría pasar el comando tal cual.
SECRETS_JS="$(cd "$(dirname "$0")" && pwd)/lib/smoke-secrets.js"
CMD_JSON=$(node "$SECRETS_JS" ledger-cmd -- "$@")
if [ $? -ne 0 ] || [ -z "$CMD_JSON" ]; then
  CMD_JSON='"[comando no registrado: no se pudieron tapar sus secretos]"'
  echo "[smoke-run] ⚠️ no se pudo correr el tapado de secretos ($SECRETS_JS): el comando NO se escribe en la evidencia." >&2
fi

mkdir -p "$EVIDENCE_DIR"

# ── La expectativa y la salida, por el MISMO tapado que el comando ──
# `ledger-extras` tapa `--pass-if`/`--fail-if`, recorta (≤ 8 KB) y tapa la salida, la escribe en
# <story>-smoke-outputs/ y devuelve dos fragmentos: el de la línea del registro y el del espejo (los sha256).
# Si el tapado no puede correr, no se escribe NINGUNO de los tres: queda un aviso, como con `cmd`, y la línea
# sale con output: null — una línea `"v":2` sin salida no cuenta.
EXTRA_ARGS=()
[ "$PASA_SI_SET" = 1 ] && EXTRA_ARGS+=(--pass-if "$PASA_SI")
[ "$FALLA_SI_SET" = 1 ] && EXTRA_ARGS+=(--fail-if "$FALLA_SI")
[ -n "$SALIDA_TMP" ] && [ "$GUARDAR_SALIDA" = 1 ] && EXTRA_ARGS+=(--output-tmp "$SALIDA_TMP" --evidence-dir "$EVIDENCE_DIR" --key "$STORY_ID" --ts "$TS")
# `${arr[@]+…}`: bash 3.2 (el de macOS) da «unbound variable» con un arreglo vacío bajo `set -u`.
if EXTRAS="$(node "$SECRETS_JS" ledger-extras ${EXTRA_ARGS[@]+"${EXTRA_ARGS[@]}"})" && [ -n "$EXTRAS" ]; then
  LEDGER_EXTRA="$(printf '%s\n' "$EXTRAS" | sed -n 1p)"
  MIRROR_EXTRA="$(printf '%s\n' "$EXTRAS" | sed -n 2p)"
else
  LEDGER_EXTRA=''
  [ "$PASA_SI_SET" = 1 ] && LEDGER_EXTRA="$LEDGER_EXTRA"',"pass_if":"[expectativa no registrada: no se pudo tapar]"'
  [ "$FALLA_SI_SET" = 1 ] && LEDGER_EXTRA="$LEDGER_EXTRA"',"fail_if":"[expectativa no registrada: no se pudo tapar]"'
  LEDGER_EXTRA="$LEDGER_EXTRA"',"output":null,"output_sha":null'
  MIRROR_EXTRA=''
  echo "[smoke-run] ⚠️ no se pudo correr el tapado de secretos ($SECRETS_JS): ni la expectativa ni la salida se escriben en la evidencia." >&2
fi

# ── La imagen, copiada a la evidencia con su huella ──
# Después del comando: si el humo la produce o la rehace, queda la de ahora. Se vuelve a revisar al copiar (el comando
# pudo borrarla o cambiarla por un enlace). La huella es la de la COPIA que viaja con el repo; la misma va al espejo
# (fuera del repo), que es contra lo que la matriz la verifica. Si no se puede copiar, el humo sigue (el comando ya corrió
# y su código de salida manda) pero el registro anota `capture_error` con el motivo y la matriz lo dice en el criterio.
if [ "$CAPTURE_SET" = 1 ]; then
  CAP_OUT="$(node "$CAPTURE_JS" copy "$CAPTURE" png,webm "$EVIDENCE_DIR" "$STORY_ID" "$TS")"
  case "$CAP_OUT" in
    "OK "*)
      CAP_REST="${CAP_OUT#OK }"
      LEDGER_EXTRA="$LEDGER_EXTRA"',"capture":"'"${CAP_REST%% *}"'","capture_sha":"'"${CAP_REST##* }"'"'
      MIRROR_EXTRA="$MIRROR_EXTRA"',"capture_sha":"'"${CAP_REST##* }"'"' ;;
    *)
      CAP_MOTIVO='"no se pudo guardar la imagen"'
      case "$CAP_OUT" in "ERR "*) CAP_MOTIVO="${CAP_OUT#ERR }" ;; esac
      LEDGER_EXTRA="$LEDGER_EXTRA"',"capture_error":'"$CAP_MOTIVO"
      echo "[smoke-run] ⚠️ no pude guardar la imagen $CAPTURE en la evidencia: el humo queda sin imagen y la matriz no la cuenta." >&2 ;;
  esac
fi

# repoPath: namespace por repo — el espejo es global por máquina y los ids
# cortos de story se repiten entre repos. El repo es el dueño del evidence-dir (<repo>/.advisors/...);
# si no es un repo git, cae al cwd. Misma key que marker.js para que el capturer agrupe igual.
REPO_PATH="$(git -C "$EVIDENCE_DIR" rev-parse --show-toplevel 2>/dev/null || git rev-parse --show-toplevel 2>/dev/null || pwd)"

# ── El guion de la prueba en vivo que nombra el comando, con su huella (8.270) ──
# Si una palabra del comando es un `<story>-*.js` de la carpeta de la evidencia, el renglón suma `script` y `script_sha`:
# con eso el sello de lo revisado da ese guion por papeleo (save-ok.js `esGuionEnVivo`). Si no lo nombra, o el cálculo
# falla, el renglón queda como siempre y el guion, si cambió, cuenta como cambio.
LEDGER_EXTRA="$LEDGER_EXTRA$(node "$SECRETS_JS" live-script --evidence-dir "$EVIDENCE_DIR" --key "$STORY_ID" --repo "$REPO_PATH" -- "$@" 2>/dev/null || true)"
REPO_JSON="$(node -e 'process.stdout.write(JSON.stringify(process.argv[1]))' "$REPO_PATH")"

# ── Contra qué corrió (DODRT-C9) ──
# La procedencia del repo de la evidencia, anotada sola: el commit servido (o «sin commits todavía», la primera
# historia de un repo recién creado) y si ese commit está en el remoto («si», «no» o «sin-remoto»). El revisor de la
# prueba en vivo la lee; no la escribe a mano quien corre el humo.
TGT_ESTADO="sin-repo"; TGT_COMMIT=""; TGT_REMOTO="sin-remoto"; TGT_SUCIO="false"
if git -C "$REPO_PATH" rev-parse --git-dir >/dev/null 2>&1; then
  TGT_COMMIT="$(git -C "$REPO_PATH" rev-parse --verify -q HEAD 2>/dev/null || true)"
  if [ -n "$TGT_COMMIT" ]; then TGT_ESTADO="con-commit"; else TGT_ESTADO="sin-commits"; fi
  # lo servido no es sólo el commit: con cambios sin commitear, se dice
  [ -n "$(git -C "$REPO_PATH" status --porcelain 2>/dev/null)" ] && TGT_SUCIO="true"
  if [ -n "$(git -C "$REPO_PATH" remote 2>/dev/null)" ]; then
    TGT_REMOTO="no"
    if [ -n "$TGT_COMMIT" ] && [ -n "$(git -C "$REPO_PATH" branch -r --contains "$TGT_COMMIT" 2>/dev/null)" ]; then TGT_REMOTO="si"; fi
  fi
fi
TARGET_JSON="$(node -e 'const [r,c,e,o,x,h]=process.argv.slice(1);const t={repo:r,commit:c||null,estado:e,en_remoto:o,sin_commitear:x==="true"};const hs=JSON.parse(h);if(hs.length)t.hermanos=hs;process.stdout.write(JSON.stringify(t))' "$REPO_PATH" "$TGT_COMMIT" "$TGT_ESTADO" "$TGT_REMOTO" "$TGT_SUCIO" "$HERMANOS_JSON")"
# sin node que conteste, la línea igual tiene que ser JSON válido: la procedencia queda «no se pudo anotar» (null)
[ -n "$TARGET_JSON" ] || TARGET_JSON=null

# ── La procedencia (historia 8.161) ──
# De qué corrida es, qué árbol probó (el sello del repo de la evidencia, o `tree: null` con `tree_error`), en qué
# entorno y quién lo corrió. La matriz cuenta un humo con sello sólo si lo declarado es igual en su sello y en lo que se
# guarda. Va al registro y al espejo; sin node que conteste, el renglón sigue sin ella (como uno de antes).
PROV="$(node "$(cd "$(dirname "$0")" && pwd)/lib/frozen-tree.js" procedencia "$REPO_PATH" smoke-run.sh 2>/dev/null || true)"
PROV_FIELD=""
[ -n "$PROV" ] && PROV_FIELD=",$PROV"

ENTRY=$(printf '{"ts":"%s","story":"%s","acs":%s,"cmd":%s,"exit":%d,"via":"smoke-run.sh"%s,"v":2%s%s%s,"target":%s}' \
  "$TS" "$STORY_ID" "$ACS_JSON" "$CMD_JSON" "$EXIT" "$MUT_FIELD$NOMED_FIELD$WH_FIELD" "$MEAS_FIELD" "$LEDGER_EXTRA" "$PROV_FIELD" "$TARGET_JSON")

printf '%s\n' "$ENTRY" >> "$EVIDENCE_DIR/$STORY_ID-smoke-ledger.jsonl"

MIRROR_DIR="$(node "$(cd "$(dirname "$0")" && pwd)/lib/state-dir.js")"
mkdir -p "$MIRROR_DIR"
# la procedencia también va al espejo (fuera del repo): editarla en el registro del repo se nota al compararlos
printf '{"type":"smoke-run","ts":"%s","repoPath":%s,"story":"%s","acs":%s,"exit":%d%s,"v":2%s%s%s,"target":%s}\n' \
  "$TS" "$REPO_JSON" "$STORY_ID" "$ACS_JSON" "$EXIT" "$MUT_FIELD$NOMED_FIELD$WH_FIELD" "$MEAS_FIELD" "$MIRROR_EXTRA" "$PROV_FIELD" "$TARGET_JSON" >> "$MIRROR_DIR/gates.log"

echo "[smoke-run] story=$STORY_ID acs=$ACS exit=$EXIT mutates=$MUTATES → ledger + gates.log" >&2

# ── El humo comparado (historia 8.167) ──
# Después del humo de siempre, que es la evidencia: el comando con main y con el cambio, aislados. Su resultado no cambia
# la salida de este humo; lo juzga «Preparar el pull request».
if [ "$COMPARE" = 1 ]; then
  CON_ENTRADA=()
  [ -n "$ENTRADA_TMP" ] && CON_ENTRADA=(--stdin-file "$ENTRADA_TMP")
  node "$COMPARE_JS" humo --covers "$COVERS" --cmd-json "$CMD_JSON" ${CON_ENTRADA[@]+"${CON_ENTRADA[@]}"} -- "$@" || echo "[smoke-run] ⚠️ la comparación no pudo correr: el humo queda sin comparar." >&2
fi
exit $EXIT
