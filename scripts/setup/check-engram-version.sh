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
#   A · ATRASADO (tu versión < la del equipo) — **da el comando** de engram-upgrade.js para correrlo con
#       las sesiones cerradas (respalda, cuenta y vuelve atrás); sin ese guion, el comando a mano. Nunca
#       actualiza por su cuenta: al arrancar, la sesión ya está abriendo la base, y la 3.x la migra al abrirla.
#       Ojo con la diferencia: NO pide "la última", pide la que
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
# (`brew upgrade gentleman-programming/tap/engram`), que pone siempre la última. El cask quedó abandonado:
# `brew upgrade --cask engram` no falla y nunca sube de versión. Si lo que hay es el cask,
# este script da el comando para pasarlo (nunca lo migra solo: ver más abajo).
#
# Fail-open total: cualquier problema → exit 0 en silencio. Nunca rompe una sesión.
# Opt-outs: `TYCON_NO_ENGRAM_VERSION_CHECK=1` (apaga todo) ·
#           `TYCON_ENGRAM_AUTO_UPGRADE=0` (se acepta y no cambia nada: ya no hay actualización automática).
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
# Se lee con el Node del arnés (scripts/lib/harness-node.sh): el arranque puede no tener `node` en el PATH, y sin él la
# alarma no saldría nunca. El comando para volver se arma con la ruta de este guion y la carpeta del respaldo: la ruta
# que guardó la alarma puede ser la de una versión del arnés que ya no está.
HNODE=node
if [[ -f "$SCRIPT_DIR/../lib/harness-node.sh" ]] && . "$SCRIPT_DIR/../lib/harness-node.sh" 2>/dev/null; then HNODE="$(harness_node_bin)"; fi
# el comando que se le muestra a la persona: `node` si su terminal lo tiene; si no, el del arnés por su ruta
NODE_CMD=node; command -v node >/dev/null 2>&1 || NODE_CMD="\"$HNODE\""
ALARM_FILE="$("$HNODE" -e 'process.stdout.write(require("path").join(require(process.argv[1]).stateDir(), "engram-upgrade-alarm.json"))' "$SCRIPT_DIR/harness/tycon-home.js" 2>/dev/null || true)"
if [[ -n "$ALARM_FILE" && -f "$ALARM_FILE" ]]; then
  echo "🛑 tycon: la última actualización de engram en esta máquina PERDIÓ memoria, no pudo abrir la base o no terminó:"
  "$HNODE" -e 'const a=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); const g=JSON.stringify(process.argv[2]); const n=process.argv[3]; console.log("   " + a.motivo); if (a.fase === "instalando") console.log("   Volvé a correr el guion: " + n + " " + g + " (si la corrida se cortó antes de cambiar nada, sigue sola; si no, dice cómo volver)"); else console.log("   Para volver: " + (a.respaldo ? n + " " + g + " --restore " + JSON.stringify(a.respaldo) : a.volver)); console.log("   Si una persona ya la revisó y no se perdió nada: " + n + " " + g + " --acknowledge"); console.log("   Los dos los corre la persona, en una terminal, con las sesiones de Claude Code y de Codex cerradas.")' \
    "$ALARM_FILE" "$SCRIPT_DIR/engram-upgrade.js" "$NODE_CMD" 2>/dev/null || echo "   (ver $ALARM_FILE)"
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
    echo "🛑 tycon: NO TENÉS ENGRAM — una migración automática vieja quedó a medias y tu memoria"
    echo "   no se está guardando. Instalá la versión del equipo (el número de engram-version) desde su archivo"
    echo "   publicado, como dice el paso de engram de la guía de alta de tu sistema (getting-started/)."
    echo "   No con brew install: pone la última, y la próxima sesión migraría la base sin respaldo."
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
                  "del arnés y commiteá: el resto recibe el aviso con el comando."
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
          "archivo `engram-version` del arnés: el resto recibe el aviso con el comando.")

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
# Atrasado: el comando para actualizar, nunca la actualización.
#
# Desde la 3.x engram migra la base al abrirla, y al arrancar una sesión su servidor de engram ya la está abriendo:
# actualizar acá migraría la memoria sin respaldo y sin contar. Este chequeo da el comando de engram-upgrade.js
# (respalda la base y el ejecutable, instala el número exacto, cuenta antes y después y vuelve atrás) para correrlo con
# las sesiones cerradas. Sin el guion al lado, el comando a mano. Nunca hace downgrade: el adelantado sólo recibe el aviso.
# TYCON_ENGRAM_AUTO_UPGRADE=0 se sigue aceptando y no cambia nada: el chequeo ya no actualiza nunca.
# ============================================================
[[ -f "$SENTINEL" ]] || exit 0

TARGET="$(cat "$SENTINEL" 2>/dev/null || true)"
UPGRADER="$SCRIPT_DIR/engram-upgrade.js"
# el paquete viejo de Homebrew (cask, abandonado en su primera versión): no sube nunca por Homebrew
CASK=0
if command -v brew >/dev/null 2>&1 && ! brew list --formula engram >/dev/null 2>&1 && brew list --cask engram >/dev/null 2>&1; then CASK=1; fi
[[ "$CASK" == "1" ]] && echo "   Tu engram viene del paquete viejo de Homebrew (cask), abandonado: no se actualiza nunca por Homebrew."

if [[ -f "$UPGRADER" ]]; then
  echo "   Para actualizar sin perder memoria, cerrá las sesiones de Claude Code y de Codex y corré en una terminal:"
  echo "       $NODE_CMD \"$UPGRADER\" --to $TARGET"
  echo "   (respalda la base y la cuenta antes y después; si algo baja, avisa y da el comando para volver)"
  echo "   Lo corre la persona, en una terminal: un agente no lo corre desde una sesión, ni con --stop-server."
  exit 0
fi

# Sin el guion (un árbol incompleto): el comando a mano, según cómo está instalado.
# cuando la versión mayor pasa de la primera, el paquete de Go la lleva en la ruta (/v2, /v3…): sin ella `go install` no la encuentra
GOPKG="github.com/Gentleman-Programming/engram/cmd/engram"
MAJOR="${TARGET%%.*}"
if [[ "$MAJOR" =~ ^[0-9]+$ ]] && (( MAJOR >= 2 )); then GOPKG="${GOPKG%/cmd/engram}/v$MAJOR/cmd/engram"; fi
if [[ "$CASK" == "1" ]]; then
  CMD="brew uninstall --cask engram, y después la $TARGET desde su archivo publicado (guía de alta, paso de engram)"
elif command -v brew >/dev/null 2>&1 && brew list --formula engram >/dev/null 2>&1; then
  CMD="la $TARGET desde su archivo publicado (guía de alta, paso de engram): brew upgrade pone la última, no la del equipo"
else
  CMD="go install $GOPKG@v$TARGET, o la $TARGET desde su archivo publicado (https://github.com/Gentleman-Programming/engram/releases)"
fi
echo "   Con las sesiones cerradas y la base respaldada (sqlite3 ~/.engram/engram.db \".backup <copia>\"), actualizá a mano: $CMD"
exit 0
