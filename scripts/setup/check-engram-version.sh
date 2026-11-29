#!/usr/bin/env bash
#
# check-engram-version.sh — mantiene a todo el equipo en la MISMA versión de engram:
# la que está anotada en el archivo `engram-version` de este repo.
#
# Por qué importa que sea la misma: las memorias (`.engram/`) se comparten por git. Si
# una máquina corre una versión que escribe otro formato, el resto no las puede leer —
# y no da error, simplemente no aparecen. Por eso lo que se busca no es "todos en la
# última" sino "todos en la misma", cambiando cuando alguien lo decide.
#
# Tres comportamientos:
#
#   A · ATRASADO (tu versión < la del equipo) — **la actualiza sola** (ver precondiciones
#       más abajo). Ojo con la diferencia: NO actualiza "a la última", actualiza a la que
#       el equipo eligió. Saltar a la última cuando a cada uno se le ocurre es lo que
#       genera versiones distintas conviviendo; converger a un número que decidió una
#       persona es lo contrario. El juicio ("¿la versión nueva sirve?") queda en el commit del
#       número; la convergencia es mecánica.
#
#   B · ADELANTADO (tu versión > la del equipo) — avisa, **nunca hace downgrade**. Bajar
#       de versión puede romper memoria ya escrita, y el que está adelantado suele ser
#       justamente quien está validando la versión nueva a propósito.
#
#   C · HAY UNA MÁS NUEVA que la del equipo — avisa como mucho 1 vez cada 7 días. Es
#       informativo: alguien tiene que probarla y decidir. Sin ese límite sale en cada
#       arranque de sesión y se vuelve ruido que se ignora, que es como mueren los avisos.
#
# 🔴 En Homebrew, engram se actualiza por la FÓRMULA del tap del autor
# (`brew upgrade gentleman-programming/tap/engram`). El cask quedó abandonado en la v1.0.0:
# `brew upgrade --cask engram` no falla y nunca sube de versión. Si lo que hay es el cask,
# este script lo migra a la fórmula (ver el método más abajo).
#
# Fail-open total: cualquier problema → exit 0 en silencio. Nunca rompe una sesión.
# Opt-outs: `TYCON_NO_ENGRAM_VERSION_CHECK=1` (apaga todo) ·
#           `TYCON_ENGRAM_AUTO_UPGRADE=0` (deja el aviso, saca el update automático).
#
# Uso:
#   ./check-engram-version.sh          # chequeo normal (respeta el throttle)
#   ./check-engram-version.sh --check  # fuerza ambos avisos, ignora el throttle

set -uo pipefail

[[ "${TYCON_NO_ENGRAM_VERSION_CHECK:-0}" == "1" ]] && exit 0

FORCE=0
[[ "${1:-}" == "--check" ]] && FORCE=1

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PIN_FILE="$SCRIPT_DIR/../../engram-version"
# los sellos, en la carpeta de los registros sueltos (scripts/lib/state-dir.sh): la de Claude Code en una máquina de
# siempre, la del estado en la que vive en la casa propia (la única que tiene una máquina sin Claude Code). La marca de
# la migración a medias se lee también de la carpeta de Claude Code: la pudo dejar una versión anterior. Sin la
# biblioteca no hay dónde mirar los sellos: no se chequea (este guion corre siempre desde el árbol, con ella al lado).
if ! { [[ -f "$SCRIPT_DIR/../lib/state-dir.sh" ]] && . "$SCRIPT_DIR/../lib/state-dir.sh" 2>/dev/null && type tycon_logs_dir >/dev/null 2>&1; }; then exit 0; fi
STAMP_DIR="$(tycon_logs_dir)"
LEGACY_MARK="$(tycon_claude_dir)/.tycon-engram-upgrade-failed"

# La alarma de una actualización que perdió memoria (la deja engram-upgrade.js): se muestra en CADA arranque hasta que se
# vuelve con --restore o una persona la da por revisada con --acknowledge. Un rojo que sale una sola vez se pierde.
ALARM_FILE="$(node -e 'process.stdout.write(require("path").join(require(process.argv[1]).stateDir(), "engram-upgrade-alarm.json"))' "$SCRIPT_DIR/harness/tycon-home.js" 2>/dev/null || true)"
if [[ -n "$ALARM_FILE" && -f "$ALARM_FILE" ]]; then
  echo "🛑 tycon: la última actualización de engram en esta máquina PERDIÓ memoria o no pudo abrir la base:"
  node -e 'const a=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); console.log("   " + a.motivo); console.log("   Para volver: " + a.volver); console.log("   Si ya lo revisaste: node " + JSON.stringify(process.argv[2]) + " --acknowledge")' \
    "$ALARM_FILE" "$SCRIPT_DIR/engram-upgrade.js" 2>/dev/null || echo "   (ver $ALARM_FILE)"
fi

[[ -f "$PIN_FILE" ]] || exit 0
command -v python3 >/dev/null 2>&1 || exit 0

# engram ausente: normalmente no hay nada que decir (no todos lo tienen instalado).
# EXCEPCIÓN: si una migración automática quedó a medias, engram NO está justamente porque
# este script lo desinstaló. Salir en silencio ahí dejaría al dev sin memoria y sin
# enterarse — el peor final posible. Se avisa en CADA arranque hasta que lo resuelva.
if ! command -v engram >/dev/null 2>&1; then
  if [[ "$(cat "$STAMP_DIR/.tycon-engram-upgrade-failed" 2>/dev/null)" == "migracion" ]] \
     || [[ "$(cat "$LEGACY_MARK" 2>/dev/null)" == "migracion" ]]; then
    echo "🛑 tycon: NO TENÉS ENGRAM — una migración automática quedó a medias y tu memoria"
    echo "   no se está guardando. Corré esto para recuperarlo:"
    echo "       brew install gentleman-programming/tap/engram"
    echo "   (cuando ande, este aviso desaparece solo)"
  fi
  exit 0
fi

# stdout trae `engram X.Y.Z`; stderr trae el aviso `Update available: A -> B`.
# Se capturan por separado a propósito: mezclarlos hace ambiguo cuál número es cuál.
LOCAL_RAW="$(engram version 2>/dev/null || true)"
UPSTREAM_RAW="$(engram version 2>&1 >/dev/null || true)"

STAMP="$STAMP_DIR/.tycon-engram-upstream-notice"
SENTINEL="$(mktemp -t tycon-engram-upgrade 2>/dev/null || echo "/tmp/tycon-engram-upgrade.$$")"
rm -f "$SENTINEL"
trap 'rm -f "$SENTINEL"' EXIT

python3 - "$PIN_FILE" "$LOCAL_RAW" "$UPSTREAM_RAW" "$STAMP" "$FORCE" "$SENTINEL" <<'PYEOF'
import sys, os, re, time

pin_file, local_raw, upstream_raw, stamp, force, sentinel = sys.argv[1:7]
force = force == "1"

def parse_semver(text):
    m = re.search(r"(\d+)\.(\d+)\.(\d+)", text or "")
    return tuple(int(x) for x in m.groups()) if m else None

def fmt(t):
    return ".".join(str(x) for x in t)

try:
    pin = None
    with open(pin_file, encoding="utf-8") as fh:
        for line in fh:
            line = line.split("#", 1)[0].strip()
            if line:
                pin = parse_semver(line)
                break
    if not pin:
        sys.exit(0)

    local = parse_semver(local_raw)
    if not local:
        sys.exit(0)

    # --- A · DRIFT: tu binario no es el que validó el equipo ---
    if local != pin:
        if local < pin:
            # ATRASADO → el sentinel le pide a bash que intente el upgrade automático.
            # NO se imprime el comando acá: lo imprime bash sólo si el auto-upgrade no
            # se pudo hacer, para no decirle al dev que corra algo que ya va a correr solo.
            try:
                with open(sentinel, "w") as fh:
                    fh.write(fmt(pin))
            except OSError:
                pass
            print("⚠ tycon: engram %s — el equipo usa la %s (con una versión distinta "
                  "podés no ver memorias que escribió el resto)." % (fmt(local), fmt(pin)))
        else:
            print("⚠ tycon: tenés engram %s, más nueva que la del equipo (%s). Las "
                  "memorias que guardes pueden no verse en las máquinas del resto."
                  % (fmt(local), fmt(pin)))
            print("   Si la %s anda bien, poné ese número en el archivo `engram-version` "
                  "del arnés y commiteá: el resto se actualiza solo."
                  % fmt(local))

    # --- B · UPSTREAM: hay release más nuevo que el pin (throttled) ---
    m = re.search(r"Update available:\s*\S+\s*->\s*(\d+\.\d+\.\d+)", upstream_raw or "")
    if not m:
        sys.exit(0)
    upstream = parse_semver(m.group(1))
    if not upstream or upstream <= pin:
        sys.exit(0)

    if not force:
        try:
            if time.time() - os.path.getmtime(stamp) < 7 * 24 * 3600:
                sys.exit(0)
        except OSError:
            pass

    print("ℹ tycon: salió engram %s. El equipo sigue en la %s, nadie la probó todavía."
          % (fmt(upstream), fmt(pin)))
    print("   Si la probás unos días y la memoria sigue andando, poné ese número en el "
          "archivo `engram-version` del arnés: el resto se actualiza solo.")

    if not force:
        try:
            os.makedirs(os.path.dirname(stamp), exist_ok=True)
            with open(stamp, "w") as fh:
                fh.write(fmt(upstream))
        except OSError:
            pass

except Exception:
    # Fail-open: nunca romper el arranque de una sesión por un chequeo informativo.
    sys.exit(0)
PYEOF

# ============================================================
# Auto-alineación a la versión del equipo.
#
# SOLO corre si tu versión es MENOR que la del equipo. Nunca "actualiza a la última":
# actualiza a la que el equipo eligió. Esa diferencia es todo el punto — saltar a la
# última cuando a cada uno se le ocurre genera versiones distintas conviviendo, que es
# el problema; converger a un número que decidió una persona lo elimina.
#
# NUNCA hace downgrade. Si estás ADELANTADO, se avisa y listo: bajar de versión puede
# romperte memoria que ya escribiste, y además el que está adelantado suele ser el que
# está validando la versión nueva a propósito.
#
# Precondiciones — si falla cualquiera, cae al aviso manual (no rompe nada):
#   - `TYCON_ENGRAM_AUTO_UPGRADE` != 0 (default: ON)
#   - Go con engram en su carpeta de binarios, o Homebrew con engram instalado por la fórmula
#     (si es el cask viejo, se migra a la fórmula). Si el dev lo instaló de otra forma
#     (binario suelto, scoop, otro gestor), `brew upgrade` haría algo distinto de lo
#     esperado o nada — mejor decirle y que decida.
#
# Es lento (`brew update` refresca todos los taps, medido en >120s), pero corre sólo
# cuando hay diferencia de versión, o sea casi nunca. En el caso normal ni se entra acá.
# ============================================================
[[ -f "$SENTINEL" ]] || exit 0

TARGET="$(cat "$SENTINEL" 2>/dev/null || true)"
# cuando la versión mayor pasa de la primera, el paquete de Go la lleva en la ruta (/v2, /v3…): sin ella `go install` no la encuentra
MAJOR="${TARGET%%.*}"
if [[ "$MAJOR" =~ ^[0-9]+$ ]] && (( MAJOR >= 2 )); then GOPKG="github.com/Gentleman-Programming/engram/v$MAJOR/cmd/engram"
else GOPKG="github.com/Gentleman-Programming/engram/cmd/engram"; fi
# El que actualiza de verdad: respalda la base y el ejecutable, cuenta la memoria antes y después e instala el número
# exacto (Homebrew, Go o el archivo publicado). Este chequeo NO lo lanza: corre al arrancar una sesión, cuando la misma
# sesión está levantando su servidor de engram, y migrar la base en ese momento es justo lo que no se puede. Da el
# comando, para correrlo con las sesiones cerradas. Sin Node o sin el guion queda el camino de antes.
UPGRADER="$SCRIPT_DIR/engram-upgrade.js"
HAS_UPGRADER=0; command -v node >/dev/null 2>&1 && [[ -f "$UPGRADER" ]] && HAS_UPGRADER=1
FAILED_STAMP="$STAMP_DIR/.tycon-engram-upgrade-failed"
# la marca, de la carpeta de hoy o, si ahí no está, de la de siempre: la pudo dejar una versión anterior
failed_mark() { local m; m="$(cat "$FAILED_STAMP" 2>/dev/null)"; [[ -n "$m" ]] || m="$(cat "$LEGACY_MARK" 2>/dev/null)"; printf '%s' "$m"; }

# Método de instalación → cómo se actualiza. Se elige por lo que HAY en la máquina, no
# por el sistema operativo: un dev de Mac puede haberlo puesto con `go install` igual.
#
# `go install ...@vX.Y.Z` instala la versión EXACTA. `brew upgrade` de la fórmula instala la
# ÚLTIMA que tenga, que puede no ser la del equipo (ver la advertencia de
# sobre-disparo abajo). Por eso, si hay Go, se prefiere Go.
if command -v go >/dev/null 2>&1 && go env GOPATH >/dev/null 2>&1 \
   && [[ "$(command -v engram)" == "$(go env GOPATH)/bin/engram" ]]; then
  METHOD="go"
  CMD="go install $GOPKG@v$TARGET"
elif command -v brew >/dev/null 2>&1 && brew list --formula engram >/dev/null 2>&1; then
  # FÓRMULA — es el paquete VIVO. Upstream mantiene `Formula/engram.rb` y ABANDONÓ
  # `Casks/engram.rb`, que quedó clavado en v1.0.0. Instalar/actualizar por fórmula es el camino correcto en Mac/Linux, y es el
  # que ya dice el onboarding (`brew install gentleman-programming/tap/engram`).
  METHOD="brew"
  CMD="brew update && brew upgrade gentleman-programming/tap/engram"
elif command -v brew >/dev/null 2>&1 && brew list --cask engram >/dev/null 2>&1; then
  # CASK LEGACY — instalaciones viejas.
  # `brew upgrade --cask` NUNCA va a pasar de 1.0.0 porque el cask está abandonado: no
  # es que falle, es que no tiene a dónde ir. Hay que MIGRAR a la fórmula, y eso implica
  # desinstalar — no lo hace un script solo al arrancar la sesión, se le pide al dev.
  METHOD="cask-legacy"
  CMD="brew uninstall --cask engram && brew install gentleman-programming/tap/engram"
else
  METHOD="unknown"
  CMD="go install $GOPKG@v$TARGET"
fi

# con el guion, el comando que se le muestra a la persona es el suyo (salvo el cask viejo, que primero se migra)
if [[ "$HAS_UPGRADER" == "1" && "$METHOD" != "cask-legacy" ]]; then
  CMD="node \"$UPGRADER\" --to $TARGET   (con las sesiones de Claude Code y de Codex cerradas)"
fi
fallback_manual() {
  echo "   Actualizá cuando puedas: $CMD"
  [[ "$METHOD" == "unknown" ]] && \
    echo "   (o bajá el binario: https://github.com/Gentleman-Programming/engram/releases)"
  exit 0
}

[[ "${TYCON_ENGRAM_AUTO_UPGRADE:-1}" == "0" ]] && fallback_manual
[[ "$METHOD" == "unknown" && "$HAS_UPGRADER" != "1" ]] && fallback_manual

# ------------------------------------------------------------
# Migración automática cask (abandonado) → fórmula (viva).
#
# Es la única rama que DESINSTALA algo. El riesgo real no es que falle el `brew install`:
# es quedar con el desinstalar hecho y el instalar no, o sea el dev SIN engram — y sin
# engram la memoria deja de guardarse sin avisar, que es la clase de falla silenciosa que
# todo esto existe para evitar.
#
# Por eso el orden importa: primero se verifica que la fórmula esté disponible (con la red
# y el tap que hay AHORA), y recién después se desinstala. Si el pre-chequeo falla, no se
# toca nada. Si aun así queda a medias, el mensaje es RUIDOSO y con el comando exacto de
# recuperación — nunca se sale en silencio de un estado roto.
# ------------------------------------------------------------
if [[ "$METHOD" == "cask-legacy" ]]; then
  if [[ "$(failed_mark)" == "migracion" ]]; then
    echo "   La migración automática ya falló una vez. Hacela a mano:"
    echo "       $CMD"
    exit 0
  fi

  echo "   Tu engram viene del paquete viejo de Homebrew, abandonado en la 1.0.0: no puede"
  echo "   actualizarse nunca. Migrando al que sí se mantiene…"

  brew update >/dev/null 2>&1

  # PRE-CHEQUEO antes de tocar nada: ¿la fórmula existe y es instalable ahora mismo?
  if ! brew info --formula gentleman-programming/tap/engram >/dev/null 2>&1; then
    echo "   ⚠ No pude verificar el paquete nuevo (¿sin red?). NO toqué nada — seguís como estabas."
    echo "   Probá a mano más tarde: $CMD"
    exit 0
  fi

  brew uninstall --cask engram >/dev/null 2>&1
  INSTALL_OUT="$(brew install gentleman-programming/tap/engram 2>&1)"
  NEW="$(engram version 2>/dev/null | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -1)"

  if [[ -n "$NEW" ]]; then
    rm -f "$FAILED_STAMP" "$LEGACY_MARK"
    if [[ "$NEW" == "$TARGET" ]]; then
      echo "   ✓ Listo: engram $NEW (migrado al paquete nuevo)"
    else
      echo "   ✓ Migrado, pero quedó en la $NEW y el equipo usa la $TARGET."
      echo "   Corré: brew upgrade gentleman-programming/tap/engram"
    fi
    exit 0
  fi

  # Estado roto: el desinstalar salió y el instalar no. Ruidoso, con recuperación exacta.
  mkdir -p "$(dirname "$FAILED_STAMP")" 2>/dev/null
  echo "migracion" > "$FAILED_STAMP" 2>/dev/null
  echo "   🛑 QUEDASTE SIN ENGRAM — el paquete viejo se desinstaló y el nuevo no instaló."
  echo "   Tu memoria NO se está guardando hasta que corras esto:"
  echo "       brew install gentleman-programming/tap/engram"
  echo "   Error de Homebrew: $(echo "$INSTALL_OUT" | grep -iE 'error|fatal' | head -1)"
  exit 0
fi

# Anti-loop: si ya se intentó alinear a ESTA misma versión y quedó en otra, no se
# reintenta en cada arranque de sesión. Un upgrade que "funciona" pero deja una versión
# distinta a la pedida (p.ej. el cask sobre-dispara a la última) reintentaría para
# siempre, corriendo un `brew update` de minutos en cada sesión y sin llegar nunca.
if [[ "$(failed_mark)" == "$TARGET" ]]; then
  fallback_manual
fi

if [[ "$HAS_UPGRADER" == "1" ]]; then
  echo "   Para actualizar sin perder memoria, cerrá las sesiones de Claude Code y de Codex y corré en una terminal:"
  echo "       node \"$UPGRADER\" --to $TARGET"
  echo "   (respalda la base, la cuenta antes y después, y con --restore vuelve atrás)"
  exit 0
fi

echo "   Actualizando sola a la $TARGET (puede tardar un par de minutos)…"

UPGRADE_OK=0
if [[ "$METHOD" == "go" ]]; then
  GOFLAGS='' go install "$GOPKG@v$TARGET" >/dev/null 2>&1 && UPGRADE_OK=1
else
  brew update >/dev/null 2>&1
  # Homebrew moderno se niega a cargar taps de terceros que no se marcaron como confiables (`brew trust`). Eso no se
  # autoriza desde acá: marcar como confiable un repositorio de terceros es una decisión de seguridad de quien es dueño
  # de la máquina. Con el guion de actualización se instala el archivo publicado; sin él, el aviso de abajo.
  brew upgrade gentleman-programming/tap/engram >/dev/null 2>&1 && UPGRADE_OK=1
fi

NEW="$(engram version 2>/dev/null | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -1)"

if [[ "$UPGRADE_OK" == "1" && "$NEW" == "$TARGET" ]]; then
  rm -f "$FAILED_STAMP" "$LEGACY_MARK"
  echo "   ✓ Listo: engram $NEW"
  exit 0
fi

mkdir -p "$(dirname "$FAILED_STAMP")" 2>/dev/null
echo "$TARGET" > "$FAILED_STAMP" 2>/dev/null

if [[ "$UPGRADE_OK" != "1" ]]; then
  echo "   ⚠ No se pudo actualizar sola. Bajá la $TARGET de https://github.com/Gentleman-Programming/engram/releases"
elif [[ "$METHOD" == "brew" ]]; then
  # Sobre-disparo: `brew upgrade` de la fórmula no sabe de la versión del equipo, instala la última que tenga.
  echo "   ⚠ Homebrew instaló la ${NEW:-desconocida}, no la $TARGET (brew siempre pone la última)."
  echo "   Para la versión exacta: go install $GOPKG@v$TARGET"
else
  echo "   ⚠ Quedó en la ${NEW:-desconocida}, no en la $TARGET."
fi
echo "   No lo reintento solo hasta que la versión del equipo cambie."
exit 0
