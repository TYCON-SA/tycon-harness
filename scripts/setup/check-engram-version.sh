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
#   A · ATRASADO (tu versión < la que fija el arnés) — avisa que se actualiza sola y da el comando de
#       engram-upgrade.js para hacerlo ya, con las sesiones cerradas (respalda, cuenta y vuelve atrás); sin ese
#       guion, el comando a mano. Este chequeo no actualiza: al arrancar, la sesión ya está abriendo la base, y la 3.x
#       la migra al abrirla. La actualiza el gancho del cierre de sesión (scripts/hooks/engram-auto-upgrade.js), de
#       fondo, cuando no queda ningún proceso de engram. Si su último intento no pudo, este chequeo dice cuándo y qué
#       dijo; si pudo, lo dice mientras no se le avisó a la persona (lo avisa scripts/hooks/engram-drift-notice.js), y
#       con --check siempre.
#       Ojo con la diferencia: NO pide "la última", pide la que fija el arnés. Saltar a la última
#       cuando a cada uno se le ocurre es lo que
#       genera versiones distintas conviviendo; converger a un número que decidió una
#       persona es lo contrario. El juicio ("¿la versión nueva sirve?") queda en el commit del
#       número; la convergencia es mecánica.
#
#   B · ADELANTADO (tu versión > la que fija el arnés) — avisa, **nunca hace downgrade**. Bajar
#       de versión puede romper memoria ya escrita, y el que está adelantado suele ser
#       justamente quien está validando la versión nueva a propósito.
#
#   C · HAY UNA MÁS NUEVA que la que fija el arnés — avisa como mucho 1 vez cada 7 días. Es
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
#           `TYCON_ENGRAM_AUTO_UPGRADE=0` (apaga la actualización automática del cierre de sesión; el aviso lo dice).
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
# mientras la actualización automática corre (scripts/hooks/engram-auto-upgrade.js: su candado vivo y de menos de una
# hora), engram-upgrade.js tiene puesta la alarma de «instalando» a propósito: no es una que haya que revisar, y correr
# --acknowledge la sacaría de una actualización en curso. Se dice que se está actualizando, sin el 🛑 ni los comandos.
EN_CURSO=0
if [[ -n "$ALARM_FILE" && -f "$ALARM_FILE" ]] && "$HNODE" -e '
const fs = require("fs"); const path = require("path");
const a = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
const lock = path.join(path.dirname(process.argv[1]), "engram-auto-upgrade.lock");
const pid = Number(fs.readFileSync(lock, "utf8").trim());
if (a.fase !== "instalando" || !(pid > 0) || Date.now() - fs.statSync(lock).mtimeMs >= 3600e3) process.exit(1);
try { process.kill(pid, 0); } catch (e) { if (e.code !== "EPERM") process.exit(1); }
' "$ALARM_FILE" 2>/dev/null; then
  EN_CURSO=1
  echo "ℹ tycon: engram se está actualizando ahora, de fondo: si abriste esta sesión recién, la memoria puede cortarse unos minutos."
fi
if [[ "$EN_CURSO" == "0" && -n "$ALARM_FILE" && -f "$ALARM_FILE" ]]; then
  echo "🛑 tycon: la última actualización de engram en esta máquina PERDIÓ memoria, no pudo abrir la base o no terminó:"
  "$HNODE" -e 'const a=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); const g=JSON.stringify(process.argv[2]); const n=process.argv[3]; console.log("   " + a.motivo); if (a.fase === "instalando") console.log("   Volvé a correr el guion: " + n + " " + g + " (si la corrida se cortó antes de cambiar nada, sigue sola; si no, dice cómo volver)"); else console.log("   Para volver: " + (a.respaldo ? n + " " + g + " --restore " + JSON.stringify(a.respaldo) : a.volver)); console.log("   Si una persona ya la revisó y no se perdió nada: " + n + " " + g + " --acknowledge"); console.log("   Los dos los corre la persona, en una terminal, con las sesiones de Claude Code y de Codex cerradas.")' \
    "$ALARM_FILE" "$SCRIPT_DIR/engram-upgrade.js" "$NODE_CMD" 2>/dev/null || echo "   (ver $ALARM_FILE)"
fi

# El último intento de la actualización automática: lo deja scripts/hooks/engram-auto-upgrade.js en la carpeta del
# estado, al lado de la alarma. Si pudo, se dice con lo que dijo engram-upgrade.js (lo que falta hacer a mano) mientras
# no se le haya dicho a la persona; con --check, siempre. Quien se lo dice es scripts/hooks/engram-drift-notice.js, que llega a la conversación
# y anota `avisado`: esta salida, en el arranque, va al registro del instalador y no a la conversación, así que acá no se
# cuenta ni se escribe nada. Si no pudo, lo dice el aviso de «atrasado», más abajo.
AUTO_FILE=""
[[ -n "$ALARM_FILE" ]] && AUTO_FILE="$(dirname "$ALARM_FILE")/engram-auto-upgrade.json"
if [[ -n "$AUTO_FILE" && -f "$AUTO_FILE" ]]; then
  "$HNODE" -e 'const fs=require("fs"); const a=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); if (a.estado!=="terminado"||a.salida!==0||(a.avisado&&process.argv[2]!=="1")) process.exit(0); console.log("✓ tycon: engram se actualizó solo, de la "+a.desde+" a la "+a.hasta+". Lo que dijo:"); for (const l of String(a.resumen||"").split("\n")) if (l.trim()) console.log("   "+l.trim());' \
    "$AUTO_FILE" "$FORCE" 2>/dev/null || true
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

# PYTHONIOENCODING: en Windows, Python escribe a un tubo o a un archivo en cp1252, que no tiene «⚠» ni «ℹ». Sin él, el
# primer aviso tira un error, el `except` de abajo lo calla, y no sale el aviso ni queda el sello.
PYTHONIOENCODING=utf-8 python3 - "$PIN_FILE" "$LOCAL_RAW" "$UPSTREAM_RAW" "$STAMP" "$FORCE" "$SENTINEL" <<'PYEOF'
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
            print("⚠ tycon: engram %s — el arnés fija la %s (con una versión distinta "
                  "podés no ver memorias que escribió el resto)." % (fmt(local), fmt(pin)))
        else:
            print("⚠ tycon: tenés engram %s, más nueva que la que fija el arnés (%s). Las "
                  "memorias que guardes pueden no verse en las máquinas del resto. No se baja sola."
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

    print("ℹ tycon: salió engram %s. El arnés sigue fijando la %s: nadie la probó todavía."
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
# Atrasado: el aviso y el comando, nunca la actualización desde acá.
#
# Desde la 3.x engram migra la base al abrirla, y al arrancar una sesión su servidor de engram ya la está abriendo:
# actualizar acá migraría la memoria sin respaldo y sin contar. La actualiza sola el gancho del cierre de sesión
# (scripts/hooks/engram-auto-upgrade.js), cuando no queda ningún proceso de engram; este chequeo lo dice, dice qué pasó
# con su último intento si no pudo, y da el comando de engram-upgrade.js (respalda la base y el ejecutable, instala el
# número exacto, cuenta antes y después y vuelve atrás) para hacerlo ya, con las sesiones cerradas. Sin el guion al
# lado, el comando a mano. Nunca hace downgrade: el adelantado sólo recibe el aviso.
# Con TYCON_ENGRAM_AUTO_UPGRADE=0 la actualización automática está apagada, y el aviso lo dice.
# ============================================================
[[ -f "$SENTINEL" ]] || exit 0

TARGET="$(cat "$SENTINEL" 2>/dev/null || true)"
UPGRADER="$SCRIPT_DIR/engram-upgrade.js"
if [[ "${TYCON_ENGRAM_AUTO_UPGRADE:-1}" == "0" ]]; then
  echo "   La actualización automática está apagada en esta máquina (TYCON_ENGRAM_AUTO_UPGRADE=0)."
elif [[ "${TYCON_HARNESS_CLAUDE:-}" == "off" ]]; then
  # la actualización automática la lanza el cierre de una sesión de Claude Code: sin Claude Code no hay quien la lance
  echo "   Sin Claude Code en esta máquina no se actualiza sola (la lanza el cierre de una sesión de Claude Code)."
elif [[ -f "$UPGRADER" ]]; then
  echo "   Se actualiza sola, de fondo, al cerrarse una sesión de Claude Code sin otra de Claude Code ni de Codex abierta (un intento por día)."
  # lo último que pasó: si está corriendo ahora (el candado de al lado, vivo y de menos de una hora), o si no pudo, el
  # intento que falló (cuándo, qué dijo, qué pasó con el servidor compartido, cuándo lo vuelve a intentar y dónde está
  # todo) o la espera que encontró procesos de engram, lo más nuevo de los dos. Las fechas se comparan y se escriben
  # leídas como fechas: el .ps1 puede haber dejado otro formato. La espera entre fallos es la del gancho
  # (scripts/hooks/engram-auto-upgrade.js: 1, 2 y 4 días, y con 4 fallos iguales ya no lo intenta solo).
  if [[ -n "$AUTO_FILE" && -f "$AUTO_FILE" ]]; then
    "$HNODE" -e '
const fs = require("fs"); const path = require("path");
const a = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
const f = (t) => { const d = new Date(t); return isNaN(d) ? String(t || "") : d.toISOString().slice(0, 16).replace("T", " "); };
if (a.estado === "corriendo") {
  const lock = path.join(path.dirname(process.argv[1]), "engram-auto-upgrade.lock");
  let vivo = false;
  try { const pid = Number(fs.readFileSync(lock, "utf8").trim()); if (Date.now() - fs.statSync(lock).mtimeMs < 3600e3 && pid > 0) { try { process.kill(pid, 0); vivo = true; } catch (e) { vivo = e.code === "EPERM"; } } } catch (_) {}
  if (vivo) { console.log("   Se está actualizando ahora, de fondo (desde el " + f(a.intento) + " UTC): si abriste esta sesión recién, la memoria puede cortarse unos minutos."); process.exit(0); }
}
const e = a.espera;
if (e && !(a.intento && Date.parse(a.intento) > Date.parse(e.fecha))) {
  console.log("   El cierre de sesión del " + f(e.fecha) + " (UTC) no pudo: seguían " + e.procesos + " proceso(s) de engram (de sesiones de Claude Code o de Codex abiertas, u otro uso de engram). Lo intenta de nuevo al cerrarse la última.");
  if (e.externo) console.log("     Con ENGRAM_URL o ENGRAM_SOCKET puestos, el servidor de engram no es el del plugin: mientras ande, no se actualiza sola. Usá el comando de abajo.");
  process.exit(0);
}
// un intento que quedó «corriendo» sin candado vivo se cortó a mitad: el gancho lo cuenta como un fallo, y se dice
let n;
if (a.estado === "corriendo") {
  console.log("   El intento automático del " + f(a.intento) + " (UTC) se cortó a mitad (se apagó la máquina o venció su tope).");
  n = (a.fallos || 0) + 1;
} else {
  if (a.estado !== "terminado" || a.salida === 0) process.exit(0);
  const l = String(a.resumen || "").split("\n").map((x) => x.trim()).filter(Boolean);
  console.log("   El intento automático del " + f(a.intento) + " (UTC) no pudo: " + (l[0] || ("salió " + a.salida)));
  for (const x of l.slice(1)) console.log("     " + x);
  if (a.servidor) console.log("   El servidor compartido de engram: " + a.servidor + ".");
  n = a.fallos || 1;
}
// cuándo lo vuelve a intentar, sólo si el intento iba a la versión que se pide hoy (con otra, el gancho intenta enseguida)
if (a.hasta === process.argv[2]) {
  // sin sqlite3 (el PATH de un proceso abierto antes de instalarlo) no cuenta como fallo: se reintenta en una hora las
  // primeras 3 veces seguidas y después con la espera de un fallo repetido (1, 2, 4 y 7 días). También el intento que
  // anotó una versión anterior del gancho, sin `formato` ni causa (lo reconoce por su resumen)
  const sinSqlite = a.causa === "sin-sqlite3" || (!a.causa && !a.formato && a.estado === "terminado" && /falta sqlite3/.test(String(a.resumen || "")));
  const faltas = Math.max(1, Number(a.faltas) || 1);
  const espera = faltas <= 3 ? 3600e3 : Math.min(2 ** (faltas - 4), 7) * 864e5;
  if (sinSqlite && !isNaN(Date.parse(a.intento))) console.log("   Lo vuelve a intentar al cerrarse una sesión desde el " + f(Date.parse(a.intento) + espera) + " (UTC): faltar sqlite3 no cuenta como fallo.");
  else if (n >= 4) console.log("   Falló " + n + " veces seguidas: ya no lo intenta solo hasta que cambie la versión que fija el arnés. Hacelo con el comando de abajo.");
  else if (!isNaN(Date.parse(a.intento))) console.log("   Lo vuelve a intentar desde el " + f(Date.parse(a.intento) + Math.min(2 ** (n - 1), 7) * 864e5) + " (UTC).");
}
console.log("   Todo lo que dijo: " + a.registro);
' "$AUTO_FILE" "$TARGET" 2>/dev/null || true
  fi
fi
# el paquete viejo de Homebrew (cask, abandonado en su primera versión): no sube nunca por Homebrew
CASK=0
if command -v brew >/dev/null 2>&1 && ! brew list --formula engram >/dev/null 2>&1 && brew list --cask engram >/dev/null 2>&1; then CASK=1; fi
[[ "$CASK" == "1" ]] && echo "   Tu engram viene del paquete viejo de Homebrew (cask), abandonado: no se actualiza nunca por Homebrew."

if [[ -f "$UPGRADER" ]]; then
  echo "   Para hacerlo ya sin perder memoria, cerrá las sesiones de Claude Code y de Codex y corré en una terminal:"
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
