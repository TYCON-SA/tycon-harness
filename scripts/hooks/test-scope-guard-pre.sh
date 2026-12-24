#!/usr/bin/env bash
# test-scope-guard-pre.sh — enforcement de test-execution-discipline.
#
# Hook PreToolUse matcher=Bash|PowerShell (en Windows Claude Code corre los comandos con su herramienta
# PowerShell, y con matcher `Bash` solo este freno no se dispararía; ver safety-guard-pre.sh). BLOQUEA (exit 2)
# comandos de test SIN scope: las reglas NO-NEGOCIABLES de test-execution-discipline.md son solo prosa, y una
# full-suite sin filtro puede congelar la máquina del dev (swap thrash). Este hook las vuelve mecánicas.
#
# Bloquea:
#   - `npm test` / `npm run test` / `npm run test:coverage` SIN patrón posicional
#   - `vitest run` / `npx vitest run` / `vitest` SIN archivo/patrón
#   - `dotnet test` SIN --filter NI un .csproj/.dll/dir de proyecto específico
#   - `node --test` SIN un archivo de pruebas (el filtro de nombres no acota: node arranca cada archivo igual)
#   - un archivo o un filtro que es sólo una variable (`node --test $c`, `dotnet test --filter "$F"`): no se sabe qué
#     llega (en zsh una variable con espacios llega como UN argumento)
#
# Deja pasar:
#   - `npm test -- ListadoToolbar` (patrón posicional = scoped)
#   - `vitest run src/foo.test.ts`
#   - `dotnet test --filter "FullyQualifiedName~GetTimedOutStages"`
#   - `dotnet test tests/Foo.Tests/Foo.Tests.csproj` (proyecto específico)
#   - Cualquier comando prefijado `TYCON_FULL_SUITE=1 ...` (la corrida legítima: el portón de
#     /tycon-merge-to-main o un pedido del dev; la del pipeline va por test-gate.sh — queda
#     registrada en bypass.log para audit).
#
# Avisa, sin frenar, una vez por sesión:
#   - Regla `salida-cortada` (scripts/lib/test-output-cut.js): una corrida de pruebas con la salida por `| tail`/`| head`
#     (el tubo tapa el rojo). Apagado: TYCON_TEST_OUTPUT_CUT=0.
#
# Cómo lee el comando: si nombra una herramienta de pruebas, lo corta como el shell con scripts/lib/test-scope.js
# (prefijos, agrupaciones, envoltorios, otros gestores, las opciones de cada herramienta; lo que vale y lo que no está en
# guides/test-execution-discipline.md §«El freno de pruebas sin alcance»). Sin Node, el corte simple de abajo, que frena
# de más.
#
# Fail-open: error inesperado → exit 0 (no romper la sesión por un bug del hook).
#
# 🔴 La entrada se lee SIN depender de `jq`: con `command -v jq || exit 0`, en una máquina sin `jq` la suite completa
# sin filtro pasaría sin una palabra, y `jq` no es un requisito declarado del arnés (`node` sí). Se lee con `jq` si
# está y, si no, con `node`; el resultado es el mismo con los dos (casos `sin-jq-…` del banco). Lo mismo vale para
# la línea de bypass.log.
#
# 🟡 Qué hace si no hay NI `jq` NI `node` (o la entrada llega vacía, no se pudo leer o no es JSON): deja
# pasar, AVISANDO en cada llamada: sale 0 con el aviso en JSON, como mensaje a la persona y como
# contexto del modelo (`visible_notice`). Frenar (exit 2) frenaría todos los comandos, no sólo los de
# pruebas. Medido en Claude Code y en Codex (guides/maintaining/codex-divergence-inventory.md, modos de
# falla): con exit 1 el comando corre y el aviso no le llega a nadie; el contexto del JSON sí llega al
# modelo. Acá el daño de dejar pasar es menor que en el safety-guard (una máquina congelada se
# recupera). Para frenar: que `cannot_read` salga 2 y los casos `…-deja-pasar-y-lo-dice` del banco.
#
# Test manual:
#   echo '{"tool_input":{"command":"npm test"},"cwd":"/tmp"}' | bash test-scope-guard-pre.sh; echo "exit=$?"   # → 2
#   echo '{"tool_input":{"command":"npm test -- ListadoToolbar"},"cwd":"/tmp"}' | bash test-scope-guard-pre.sh; echo "exit=$?"  # → 0

set -u
trap 'exit 0' ERR

# Off completo (simétrico al safety-guard).
if [[ "${TYCON_TEST_SCOPE_GUARD:-1}" == "0" ]]; then exit 0; fi

# ── El reloj propio del freno: si no alcanza a decidir en su tope (50 s, TYCON_TEST_SCOPE_TIMEOUT_S, de 1 a 50), se
# corta solo, frena (sale 2) y lo anota en hook-errors.log. Sin él, la herramienta lo cortaría a los 600 s y la suite
# correría sin mirar. El mismo reloj que safety-guard-pre.sh: un proceso de fondo duerme el tope y, si el freno sigue
# siendo él, le manda TERM y corta lo que lanzó (lo trabado); la trampa de TERM sale 2. Sin `ps` (Git Bash) o sin
# `sleep`, no hay reloj.
TS_CLOCK_S="${TYCON_TEST_SCOPE_TIMEOUT_S:-50}"
if ! [[ "$TS_CLOCK_S" =~ ^[1-9][0-9]?$ ]] || (( TS_CLOCK_S > 50 )); then TS_CLOCK_S=50; fi
ts_clock_fired() {
  trap - ERR
  local dir="" sd
  sd="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib/state-dir.sh"
  if [ -f "$sd" ] && . "$sd" 2>/dev/null; then dir="$(tycon_state_dir 2>/dev/null)" || dir=""; fi
  if [ -n "$dir" ]; then
    { mkdir -p "$dir" && printf '[%s] test-scope-guard FRENÓ POR FALLA: no contestó en %s s\n\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$TS_CLOCK_S" >> "$dir/hook-errors.log"; } 2>/dev/null || true
  fi
  echo "⛔ TYCON test-scope-guard no alcanzó a decidir (no contestó en ${TS_CLOCK_S} s): el comando no corrió. Reintentalo; si se repite, decíselo a la persona." >&2
  exit 2
}
trap 'ts_clock_fired' TERM
# cómo se ve el freno en la lista de procesos; sin `ps` (algunos contenedores), su línea de /proc
ts_identity() {
  local s
  s="$(ps -p "$1" -o lstart=,command= 2>/dev/null)"
  if [[ -z "$s" && -r "/proc/$1/cmdline" ]]; then s="$(tr '\0' ' ' < "/proc/$1/cmdline" 2>/dev/null)"; fi
  printf '%s' "$s"
}
_ts_pid=$$
( (
  _ts_id="$(ts_identity "$_ts_pid")"
  [[ "$_ts_id" == *test-scope-guard-pre.sh* ]] || exit 0
  sleep "$TS_CLOCK_S" || exit 0
  # el número del proceso pudo pasar a otro: sólo se corta si sigue siendo este freno
  _ts_now="$(ts_identity "$_ts_pid")"
  [[ -n "$_ts_now" && "$_ts_now" == "$_ts_id" ]] || exit 0
  # lo trabado son los hijos de antes del TERM: los que lance la trampa (la fecha, la carpeta del registro) no se tocan
  _ts_kids="$(pgrep -P "$_ts_pid" 2>/dev/null)"
  kill -TERM "$_ts_pid" 2>/dev/null
  _ts_tree() { local c; for c in $(pgrep -P "$1" 2>/dev/null); do _ts_tree "$c"; kill -KILL "$c" 2>/dev/null; done; }
  for _ts_c in $_ts_kids; do _ts_tree "$_ts_c"; kill -KILL "$_ts_c" 2>/dev/null; done
) </dev/null >/dev/null 2>&1 & ) </dev/null >/dev/null 2>&1

# 🔴 Una entrada VACÍA o que no se pudo leer NO es «nada que frenar»: es «no pude leer», y va por
# `cannot_read` como el resto (más abajo, cuando ya está definida). Salir 0 acá, mudo, sería la misma
# familia que el `exit 0` sin `jq`: un fallo silencioso. Lo que sí es «nada que frenar» es una entrada que se lee y no trae comando: ésa sigue saliendo 0 callada.
INPUT="$(cat 2>/dev/null)" || INPUT=""

# Con qué se lee: `jq` si está (es más rápido y este hook corre en cada comando) y `node`, que es
# requisito del arnés, si `jq` no está O no pudo. Ninguno de los dos → `cannot_read`.
# El Node del arnés: el propio si está y es ejecutable; si no, el del PATH. No cambia el PATH.
# con el bash de la Mac (3.2) y `set -e`, un `.` que no encuentra el archivo corta el guion aunque lleve `||`: se mira antes
_hn="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib/harness-node.sh"
{ [ -f "$_hn" ] && . "$_hn" 2>/dev/null; } || harness_node_bin() { echo node; }
HNODE="$(harness_node_bin)"
HAS_JQ=0; HAS_NODE=0
if command -v jq >/dev/null 2>&1; then HAS_JQ=1; fi
if command -v "$HNODE" >/dev/null 2>&1; then HAS_NODE=1; fi

# read_field <ruta.con.puntos> — imprime ese campo de $INPUT: el texto tal cual; nada si falta, es
# null o es false. Sale ≠ 0 si NO PUDO LEER: no hay lector, o la entrada no es UN documento JSON
# (o el camino pasa por algo que no es un objeto). Las dos ramas hacen lo mismo a propósito: `jq`
# con `-s` exige un solo documento, que es lo que `JSON.parse` acepta; con `-s` `jq` no imprime
# nada si falla, así que probar después con `node` no duplica la salida.
# Por qué se prueba con `node` cuando `jq` falla: hay JSON válido que `jq` rechaza (un `\ud800`
# suelto), y eso sería otra forma de pasar sin revisión, en silencio.
# 🔴 Si tocás una rama, tocá la otra: este bloque está copiado igual en safety-guard-pre.sh.
# `jq -b`: el `jq` nativo de Windows escribe cada salto de línea como `\r\n` salvo con `-b`. Un `jq` que no conoce `-b`
# falla y lee `node`, que no agrega nada. Igual que en safety-guard-pre.sh, que además frena el comando que trae un `\r`.
read_field() {
  if [[ "$HAS_JQ" == "1" ]]; then
    if printf '%s' "$INPUT" | jq -b -rs --arg p "$1" \
      'if length == 1 then (.[0] | getpath($p | split(".")) // empty) else error("la entrada no es UN documento JSON") end' 2>/dev/null
    then return 0; fi
  fi
  if [[ "$HAS_NODE" == "1" ]]; then
    printf '%s' "$INPUT" | "$HNODE" -e '
      let v;
      try { v = JSON.parse(require("fs").readFileSync(0, "utf8").replace(/^\uFEFF/, "")); } catch (e) { process.exit(1); }
      for (const k of process.argv[1].split(".")) {
        if (v === null) break;
        if (typeof v !== "object" || Array.isArray(v)) process.exit(1);
        v = Object.prototype.hasOwnProperty.call(v, k) ? v[k] : null;
      }
      if (v === null || v === false) process.exit(0);
      process.stdout.write((typeof v === "string" ? v : JSON.stringify(v, null, 2)) + "\n");
    ' "$1" 2>/dev/null
    return $?
  fi
  return 1
}

# to_json_text — stdin → ese texto escrito como un string JSON (para la línea de bypass.log). Con
# `node` se iguala lo único que `jq` escribe distinto: el carácter DEL sale como \u007f. `jq -b` por lo mismo que en
# read_field; un `jq` que no lo conoce falla y escribe `node`.
to_json_text() {
  local t
  t="$(cat; printf x)"; t="${t%x}"
  if [[ "$HAS_JQ" == "1" ]] && printf '%s' "$t" | jq -b -Rs . 2>/dev/null; then return 0; fi
  printf '%s' "$t" | "$HNODE" -e 'process.stdout.write(JSON.stringify(require("fs").readFileSync(0, "utf8")).replace(/\x7f/g, "\\u007f") + "\n");'
}

# Un texto como cadena JSON, sin jq ni node: es justo lo que puede faltar cuando el freno no pudo leer.
json_text() {
  local s="$1" b='\' q='"'
  s=${s//"$b"/"$b$b"}; s=${s//"$q"/"$b$q"}; s=${s//$'\n'/"${b}n"}; s=${s//$'\r'/"${b}r"}; s=${s//$'\t'/"${b}t"}; s=${s//[[:cntrl:]]/ }
  printf '%s%s%s' "$q" "$s" "$q"
}
# El aviso de un comando que pasa sin revisar, por los dos canales que se ven (medido en Claude Code y en Codex): el
# mensaje a la persona y el contexto del modelo. El texto de una salida 1 no le llega a nadie. Sale 0: el comando pasa.
visible_notice() {
  local j
  j=$(json_text "$1")
  printf '{"systemMessage":%s,"hookSpecificOutput":{"hookEventName":"PreToolUse","additionalContext":%s}}\n' "$j" "$j"
  echo "$1" >&2
  exit 0
}

# No se pudo leer la entrada: el comando pasa SIN revisar, y se DICE por los canales que se ven.
cannot_read() {
  local reason="la entrada no se pudo leer como UN documento JSON"
  if [[ -z "$INPUT" ]]; then reason="la entrada llegó vacía o no se pudo leer"
  elif [[ "$HAS_JQ" == "0" && "$HAS_NODE" == "0" ]]; then reason="no hay ni jq ni node en el PATH de este hook"; fi
  visible_notice "⚠️ TYCON test-scope-guard NO REVISÓ este comando y lo dejó pasar: ${reason}. Mientras siga así una suite completa sin filtro corre sin freno. Arreglo: que node (requisito del arnés) esté en el PATH con el que arranca la herramienta."
}

if [[ -z "$INPUT" ]]; then cannot_read; fi
CMD="$(read_field tool_input.command)" || cannot_read
if [[ -z "$CMD" ]]; then exit 0; fi

# Constancia de la decisión. Ayuda, no evidencia: nunca cambia lo que este freno
# decide ni con qué código sale. El comando va por STDIN y de él sólo se guarda la huella.
constancia() { # $1 = regla  $2 = veredicto
  local lib="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib/guard-record.js"
  [[ -f "$lib" ]] || return 0
  command -v "$HNODE" >/dev/null 2>&1 || return 0
  # la sesión del evento del gancho; guard-record.js descarta una de otra forma y la línea sale igual, sin ella
  local ses extra=()
  ses="$(read_field session_id 2>/dev/null)" || ses=""
  [[ -n "$ses" ]] && extra+=(--session "$ses")
  printf '%s' "$CMD" | "$HNODE" "$lib" --guard test-scope-guard --rule "$1" --verdict "$2" ${extra[@]+"${extra[@]}"} --cmd-stdin >/dev/null 2>&1 || true
  return 0
}

# --- CMD-C1 (copia igual en los tres frenos de shell) --------------------------
# Con el `jq -b` de la lectura, un `\r` en el comando estuvo de verdad en el comando: bash lo toma como una letra más
# (`cl\rear` no es `clear`), PowerShell como un salto de línea, y un freno no puede saber cuál de las dos lecturas
# esconde algo. Un comando legítimo no lo trae: frena siempre, con su motivo. En PowerShell, lo mismo con los otros
# separadores que no son un espacio (`\f`, `\v`, NEL, los de línea y párrafo de Unicode y todos sus espacios, del duro
# al ogham): PowerShell separa palabras con ellos y las reglas sólo miran espacio y tabulador. Los bytes van escritos
# en UTF-8 porque el bash de la Mac (3.2) no entiende `$'\u…'`. Está en los tres (safety-guard-pre.sh,
# test-scope-guard-pre.sh, engram-pre-commit.sh) porque cada uno se apaga por su lado: con uno apagado, los otros
# siguen frenando. Si tocás una copia, tocá las tres (lo cuida jq-carriage-return.test.js).
CMD_C1_POR_QUE="Bash y PowerShell lo leen distinto, y con él una parte del comando se le puede esconder a los frenos. Un comando escrito a mano no lo trae."
CMD_C1_ARREGLO="Escribí el comando sin ese carácter (un salto de línea común, o espacios) y volvé a correrlo."
cmd_c1_motivo() { # $1 = comando · $2 = herramienta → por stdout, qué carácter trae; nada si no trae ninguno
  local c
  case "$1" in *$'\r'*) printf '%s' '\r (retorno de carro)'; return 0 ;; esac
  [[ "$2" == "PowerShell" ]] || return 0
  for c in $'\f' $'\v' $'\xc2\xa0' $'\xc2\x85' $'\xe2\x80\xa8' $'\xe2\x80\xa9' $'\xe3\x80\x80' $'\xe2\x80\xaf' $'\xe2\x81\x9f' \
           $'\xe2\x80\x80' $'\xe2\x80\x81' $'\xe2\x80\x82' $'\xe2\x80\x83' $'\xe2\x80\x84' $'\xe2\x80\x85' $'\xe2\x80\x86' \
           $'\xe2\x80\x87' $'\xe2\x80\x88' $'\xe2\x80\x89' $'\xe2\x80\x8a' $'\xe1\x9a\x80'; do
    case "$1" in *"$c"*) printf '%s' 'un separador que no es un espacio (\f, \v, espacio duro o un espacio de Unicode)'; return 0 ;; esac
  done
  return 0
}
# --- fin CMD-C1 ----------------------------------------------------------------
_HERR_C1="$(read_field tool_name 2>/dev/null)" || _HERR_C1=""
_cmd_c1="$(cmd_c1_motivo "$CMD" "$_HERR_C1")"
if [[ -n "$_cmd_c1" ]]; then
  constancia CMD-C1 bloqueo
  echo "⛔ TYCON test-scope-guard (CMD-C1): el comando trae ${_cmd_c1}. ${CMD_C1_POR_QUE} ${CMD_C1_ARREGLO}" >&2
  exit 2
fi

# Override explícito por comando: la full-suite legítima (portón del merge o pedido del dev).
# (también `$env:TYCON_FULL_SUITE="1"`, con el 1 entre comillas, como se escribe en PowerShell)
# La línea `FULL_SUITE_RUN` de `bypass.log` se escribe cuando el escape hizo falta: con el veredicto `escape` del lector,
# o en el corte simple sin Node. Un prefijo de más (el comando pasaría sin él) o un texto que lo nombra no la escriben.
# La revisión nocturna cuenta el prefijo leyendo la conversación, no esta línea.
anotar_full_suite() {
  # la carpeta del estado, con la regla de tycon-home.js (scripts/lib/state-dir.sh). Sin el ayudante (un árbol a medias)
  # no se sabe dónde anotar: se dice por stderr, así el escape no queda sin constancia y sin aviso
  local sd dir
  sd="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib/state-dir.sh"
  if ! { [ -f "$sd" ] && . "$sd" 2>/dev/null; }; then
    echo "⚠️  TYCON test-scope-guard: no anoté la suite completa en bypass.log: falta scripts/lib/state-dir.sh (el árbol del arnés está incompleto)" >&2
    return 0
  fi
  dir="$(tycon_state_dir)"
  mkdir -p "$dir" 2>/dev/null || true
  local renglon lib
  renglon="$(printf '{"ts":"%s","type":"FULL_SUITE_RUN","command":%s}' \
    "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$(echo "$CMD" | head -c 300 | to_json_text)")"
  # sin Node, o si la función no pudo escribir bypass.log, el renglón va a bypass.log como antes
  lib="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib/signature-log.js"
  if [[ "$HAS_NODE" == "1" && -f "$lib" ]] && printf '%s' "$renglon" | "$HNODE" "$lib" escape --state "$dir"; then return 0; fi
  printf '%s\n' "$renglon" >> "$dir/bypass.log" 2>/dev/null || true # tolera: como antes, anotar no frena las pruebas
}
# El aviso va por stderr con salida 0: lo ve la persona en la terminal.
aviso_sobra() {
  echo "ℹ️  TYCON test-scope-guard: el prefijo de suite completa sobra: este comando pasa sin él. No se anota como escape." >&2
}
if [[ "$CMD" =~ TYCON_FULL_SUITE=[\"\']?1 ]]; then
  # 🔴 NO se sale acá ni se anota todavía. El escape se reconoce por el TEXTO, así que un mensaje de
  #    commit, un heredoc o un `grep` que MENCIONEN la variable lo disparan. Lo decide el lector.
  HUBO_ESCAPE=1
fi
HUBO_ESCAPE="${HUBO_ESCAPE:-0}"

# $1 = comando · $2 = motivo · $3 = cómo seguir: los dos salen del reglamento (scripts/lib/command-rules.json). Sin ellos
# (sin Node, o el reglamento no contestó), el cartel corto.
block() {
  # Con el escape declarado, el comportamiento es el de siempre: sale 0, sin mensaje.
  if [[ "${HUBO_ESCAPE:-0}" == "1" ]]; then
    constancia suite-completa escape
    exit 0
  fi
  # El cartel no dicta el escape: con él a la vista, el agente lo usa o se lo pide a la persona en vez de acotar el
  # comando. La forma (también la de PowerShell) está en la guía, y la conocen el portón del merge y test-gate.sh.
  # Con una variable o una sustitución en el comando, el alcance puede venir de ahí: el freno no sabe qué llega, y lo dice
  local _variable=""
  if [[ "$1" == *'$'* || "$1" == *'`'* ]]; then
    _variable="
Si los archivos o el filtro salen de una variable (\$c, \"\${X}\", \$(…)), el freno no sabe qué va a correr: en zsh una
variable con espacios llega como UN argumento, y la herramienta la toma como un filtro sin archivos y corre todo.
Escribí los archivos o el filtro literales, uno por comando.
"
  fi
  # En un clon del arnés hay un comando que elige y corre las pruebas de lo tocado: el cartel lo ofrece. En otro repo
  # no existe, y no se nombra.
  local _arnes="" _cwd="" _top=""
  _cwd="$(read_field cwd 2>/dev/null)" || _cwd=""
  if [[ -n "$_cwd" ]] && _top="$(git -C "$_cwd" rev-parse --show-toplevel 2>/dev/null)" && [[ -f "$_top/scripts/tools/test-changed.js" ]]; then
    _arnes="
En el repo del arnés hay un solo comando para eso, desde la raíz del repo: node scripts/tools/test-changed.js (elige
las pruebas de lo tocado como la CI del pedido y las corre con la casa vacía)."
  fi
  cat >&2 <<EOF
🛑 TYCON test-scope-guard BLOCK [TEST-DISCIPLINE]

Comando: $1

Motivo: ${2:-comando de test SIN scope.}
${_variable}
Regla (test-execution-discipline.md):
  - Iterando → SOLO el archivo tocado, con filtro:
      npm test -- <patrón>            (vitest posicional)
      dotnet test --filter "FullyQualifiedName~<Clase>"
      dotnet test tests/<Proyecto>/<Proyecto>.csproj
      node --test <archivo>.test.js
  - Suite completa → en el portón de /tycon-merge-to-main o cuando el dev la pide (el paso «Correr las pruebas» del
    pipeline la corre por test-gate.sh). Mejor no en paralelo con subagentes. Fuera de eso, correrla igual
    lo decide la persona, no el agente: no le dictes cómo. Si pregunta cómo seguir, señalale la guía
    (guides/test-execution-discipline.md).

Cómo seguir: ${3:-corré sólo las pruebas de lo que tocaste, con el filtro de arriba.}${_arnes}
EOF
  constancia suite-completa bloqueo
  exit 2
}

# Regla «pase-abierto» (scripts/lib/pass-open-tests.js): la sesión no corre pruebas mientras su pase adversarial está
# corriendo; sus cazadores las corren en ese rato y las de la sesión les quitan la máquina. Va antes de la puerta rápida:
# también una prueba acotada, y también un `node --test` con sus archivos. Sólo se arranca Node si el texto
# dice `test` o `jest`; la regla decide con el marcador de la ejecución, y deja pasar a un subagente (los cazadores).
if [[ "$HAS_NODE" == "1" && "$CMD" =~ (test|jest) && "${TYCON_PASS_OPEN_TESTS:-}" != "0" ]]; then
  _PASE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib/pass-open-tests.js"
  if [[ -f "$_PASE" ]]; then
    # con `||`: la trampa de ERR de arriba convertiría la salida 2 en un «deja pasar»
    _PASE_RC=0
    printf '%s' "$INPUT" | "$HNODE" "$_PASE" || _PASE_RC=$?
    if [[ "$_PASE_RC" == "2" ]]; then exit 2; fi
  fi
fi

# Regla «salida-cortada» (scripts/lib/test-output-cut.js): una corrida de pruebas con su salida por `tail`/`head`. Sólo
# se arranca Node si el texto nombra pruebas (`test`, `jest`, `npm t`) y además pasa algo por un tubo a `tail`, `head` o
# `Select-Object`, sin mirar mayúsculas. Nunca frena: avisa una vez por sesión, con el JSON que escribe la regla, y el
# gancho sigue con las otras reglas (una suite sin filtro la regla no la avisa: la frena el lector, más abajo).
_NOMBRA_CORTE='(test|jest|(p?npm|yarn)[[:space:]]+t(st)?([[:space:]]|$))'
_TUBO_CORTE='\|[^|]*(tail|head|select)'
shopt -s nocasematch
_MIRA_CORTE=0
if [[ "$HAS_NODE" == "1" && "${TYCON_TEST_OUTPUT_CUT:-}" != "0" && "$CMD" =~ $_NOMBRA_CORTE && "$CMD" =~ $_TUBO_CORTE ]]; then _MIRA_CORTE=1; fi
shopt -u nocasematch
if [[ "$_MIRA_CORTE" == "1" ]]; then
  _CORTE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib/test-output-cut.js"
  if [[ -f "$_CORTE" ]]; then
    # con `|| true`: la trampa de ERR de arriba no tiene nada que hacer acá; el aviso es lo que la regla escribe
    _AVISO_CORTE="$(printf '%s' "$INPUT" | "$HNODE" "$_CORTE")" || true
    if [[ -n "$_AVISO_CORTE" ]]; then printf '%s\n' "$_AVISO_CORTE"; fi
  fi
fi

# Puerta rápida: este freno corre en cada comando, y casi ninguno nombra una herramienta de pruebas. Sin nombrarla no
# hay nada que decidir y se sale sin arrancar Node. La lista es la misma que NOMBRA en scripts/lib/test-scope.js.
NOMBRA_PRUEBAS='dotnet|npm|pnpm|pnpx|yarn|bunx?|npx|vitest|jest|pytest|py\.test|node.*[[:space:]]--test|(pwsh|powershell).*[[:space:]]-e'
# Con el escape en el texto y Node, no se sale acá: el lector dice si el prefijo sobra (`bash smoke-run.sh` no es una
# suite). Sin Node se anota como antes.
shopt -s nocasematch
if ! [[ "$CMD" =~ $NOMBRA_PRUEBAS ]] && ! [[ "${HUBO_ESCAPE:-0}" == "1" && "$HAS_NODE" == "1" ]]; then
  [[ "${HUBO_ESCAPE:-0}" == "1" ]] && anotar_full_suite
  exit 0
fi
shopt -u nocasematch

# El lector en Node corta el comando como el shell: prefijos, agrupaciones, envoltorios (`bash -c`, `ssh`, `docker
# exec`, `pwsh -Command`…), otros gestores y las opciones de cada herramienta. Su primer renglón es el veredicto, ya
# contestado por el reglamento; el segundo, el comando que lo decidió; el resto, el texto del cartel. Si no está o falla,
# se sigue con el corte de abajo, que frena de más.
_LECTOR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib/test-scope.js"
if [[ "$HAS_NODE" == "1" && -f "$_LECTOR" ]]; then
  _HERRAMIENTA="$(read_field tool_name 2>/dev/null)" || _HERRAMIENTA=""
  _CWD="$(read_field cwd 2>/dev/null)" || _CWD=""
  if _R="$(printf '%s' "$CMD" | "$HNODE" "$_LECTOR" --tool "${_HERRAMIENTA:-Bash}" --cwd "$_CWD" 2>/dev/null)"; then
    _VEREDICTO="${_R%%$'\n'*}"; _QUE="${_R#*$'\n'}"; _TEXT="${_QUE#*$'\n'}"; _QUE="${_QUE%%$'\n'*}"
    case "$_VEREDICTO" in
      frena) HUBO_ESCAPE=0; block "$_QUE" "${_TEXT%%$'\x1e'*}" "${_TEXT#*$'\x1e'}" ;;
      escape) anotar_full_suite; constancia suite-completa escape; exit 0 ;;
      sobra-pasa) aviso_sobra; constancia suite-completa paso; exit 0 ;;
      sobra-nada) aviso_sobra; exit 0 ;;
      pasa) constancia suite-completa paso; exit 0 ;;
      nada) exit 0 ;;
    esac
  fi
fi

# Sin Node (o con el lector roto): cada segmento del comando (manejo de && ; |), con un corte simple. El escape se
# anota como antes de leer: este camino frena de más.
[[ "${HUBO_ESCAPE:-0}" == "1" ]] && anotar_full_suite
IFS=$'\n'
# ¿Alguno de los segmentos era un comando de pruebas? Sólo entonces este freno «tuvo algo que
# decidir» y anota un `paso` (el denominador no son todos los comandos).
ES_TEST=0
# Con el escape puesto, el prefijo `TYCON_FULL_SUITE=1` tapa al comando de pruebas que le sigue
# (`^npm …` no matchea `TYCON_FULL_SUITE=1 npm …`), y sin esto un escape LEGÍTIMO quedaría sin
# anotar. Se saca sólo para MIRAR: lo que se frena se decide sobre el comando tal cual.
CMD_SEG="$CMD"
[[ "${HUBO_ESCAPE:-0}" == "1" ]] && CMD_SEG="$(echo "$CMD" | sed -E 's/TYCON_FULL_SUITE=1[[:space:]]+//g')"
# Lo que va entre comillas es texto, no un comando: en `grep "dotnet test|x"`, lo que sigue al `|` de adentro de las
# comillas no es un segmento. El comando se corta como siempre por `;`, `&`, `|` y saltos de línea, y se descartan sólo
# los segmentos que EMPIEZAN adentro de comillas: el que empieza afuera se mira entero, con sus comillas, como antes
# (`pytest "-x; echo "` sigue frenando). Una comilla escapada (`it\'s`) no abre texto.
# Lo que va entre comillas después de `bash -c`, `sh -c`, `eval`, `ssh`, `pwsh`/`powershell` o `cmd` SÍ es un comando, y
# las comillas `$'…'` tienen sus propios escapes: con cualquiera de ellos, o sin perl, se corta como antes y además se le
# sacan al segmento las comillas que quedaron sueltas (`bash -c "cd x; dotnet test"` frena).
_COMANDO_EN_TEXTO='(^|[^[:alnum:]_])((ba|z|da|k)?sh[[:space:]]+(-[[:alnum:]]+[[:space:]]+)*-[[:alnum:]]*c|eval|ssh|pwsh|powershell|cmd(\.exe)?)([[:space:]]|$)'
SEGMENTS=""
# Lo mismo con `$(…)` o comillas invertidas: lo de adentro se ejecuta aunque vaya entre comillas dobles.
# Con un heredoc (`<<`) las comillas de su cuerpo no son comillas: se corta como antes.
if command -v perl >/dev/null 2>&1 && ! [[ "$CMD_SEG" =~ $_COMANDO_EN_TEXTO ]] && [[ "$CMD_SEG" != *"\$'"* ]] && [[ "$CMD_SEG" != *"<<"* ]] \
   && [[ "$CMD_SEG" != *"\$("* ]] && [[ "$CMD_SEG" != *'`'* ]]; then
  # un comentario (`#` al empezar una palabra, fuera de comillas) llega hasta el fin de su línea: sus comillas no abren
  # texto, y su salto de línea corta como cualquier otro
  SEGMENTS="$(printf '%s' "$CMD_SEG" | perl -0ne '
    my ($cur, $q, $tira, $esc, $com) = ("", "", 0, 0, 0); my @out;
    for my $c (split //, $_) {
      if ($com) { if ($c eq "\n") { $com = 0; push @out, $cur unless $tira; $cur = ""; $tira = 0; } else { $cur .= $c; } next; }
      if ($esc) { $cur .= $c; $esc = 0; next; }
      if ($q eq "" && $c eq "#" && ($cur eq "" || $cur =~ /\s$/)) { $com = 1; $cur .= $c; next; }
      if ($c eq "\\" && $q ne "\x27") { $cur .= $c; $esc = 1; next; }
      if ($q eq "" && ($c eq "\"" || $c eq "\x27")) { $q = $c; $cur .= $c; next; }
      if ($q ne "" && $c eq $q) { $q = ""; $cur .= $c; next; }
      if ($c =~ /[;&|\n]/) { push @out, $cur unless $tira; $cur = ""; $tira = ($q ne "") ? 1 : 0; next; }
      $cur .= $c;
    }
    push @out, $cur unless $tira;
    print join("\n", @out), "\n";' 2>/dev/null)" || SEGMENTS=""
fi
_SUELTAS=0
# En el bash de la Mac (3.2), un reemplazo global (`${X//…/}`) con muchas coincidencias crece más que con el cuadrado
# del largo: sobre el comando entero, uno de 4.800 caracteres tardaba 8 s. Con una expresión, y los conteos de abajo
# con `tr` cuando el segmento es largo.
_ALGO_NO_BLANCO='[^[:space:]]'
# _cuantas <carácter> <texto>: deja en _N cuántas veces aparece el carácter
# (sin `tr`, o si falla, el reemplazo de bash: lento, pero cuenta bien)
_cuantas() {
  local _resto
  if (( ${#2} > 256 )) && command -v tr >/dev/null 2>&1 && _N="$(printf '%s' "$2" | LC_ALL=C tr -cd "$1" | wc -c)"; then _N=$(( _N + 0 )); return 0; fi
  _resto=${2//"$1"/}; _N=$(( ${#2} - ${#_resto} ))
}
if ! [[ "$SEGMENTS" =~ $_ALGO_NO_BLANCO ]]; then
  # cortado como antes, y además en `$(`, `(` y comillas invertidas: lo de adentro de una sustitución corre; con
  # `bash -c`, `eval` y compañía, también en las comillas (lo de adentro es el comando)
  if [[ "$CMD_SEG" =~ $_COMANDO_EN_TEXTO ]]; then
    SEGMENTS=$(echo "$CMD_SEG" | tr ";&|\`(\"'" '\n')
  else
    SEGMENTS=$(echo "$CMD_SEG" | tr ";&|\`(" '\n')
  fi
  _SUELTAS=1
fi
for SEG in $SEGMENTS; do
  SEG="$(echo "$SEG" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')"
  # cortado como antes: una comilla que quedó sola en un borde es de un `bash -c "…; dotnet test"` partido. Sólo si
  # quedó sola (cantidad impar): `pytest -m "not slow"` conserva las suyas
  if [[ "$_SUELTAS" == "1" ]]; then
    _cuantas '"' "$SEG"
    if (( _N % 2 == 1 )); then SEG="${SEG#\"}"; SEG="${SEG%\"}"; fi
    _cuantas "'" "$SEG"
    if (( _N % 2 == 1 )); then SEG="${SEG#\'}"; SEG="${SEG%\'}"; fi
    # y lo que quedó de un `$(…; dotnet test)` o de comillas invertidas partidas
    _cuantas '`' "$SEG"
    if (( _N % 2 == 1 )); then SEG="${SEG#\`}"; SEG="${SEG%\`}"; fi
    _cuantas '(' "$SEG"; _ABRE=$_N
    _cuantas ')' "$SEG"; _CIERRA=$_N
    while (( _CIERRA > _ABRE )) && [[ "$SEG" == *")" ]]; do SEG="${SEG%)}"; _CIERRA=$(( _CIERRA - 1 )); done
    SEG="${SEG#\$(}"
    SEG="$(echo "$SEG" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')"
  fi
  [[ -z "$SEG" ]] && continue

  # --- npm test / npm run test[:coverage] ---
  if [[ "$SEG" =~ ^npm[[:space:]]+(run[[:space:]]+)?test(:[a-z]+)?([[:space:]]|$) ]]; then
    ES_TEST=1
    # ¿Tiene patrón posicional tras `--`? `npm test -- Foo` → scoped.
    if [[ "$SEG" =~ --[[:space:]]+[^-[:space:]] ]]; then continue; fi
    # ¿Tiene algún arg posicional directo? (`npm test Foo` no es válido en npm, requiere --)
    block "$SEG"
  fi

  # --- vitest run / npx vitest ---
  if [[ "$SEG" =~ ^(npx[[:space:]]+)?vitest([[:space:]]+run)?([[:space:]]|$) ]]; then
    ES_TEST=1
    # Args posicionales que no sean flags → scoped.
    REST="$(echo "$SEG" | sed -E 's/^(npx[[:space:]]+)?vitest([[:space:]]+run)?//')"
    HAS_POSITIONAL=0
    for TOK in $REST; do
      case "$TOK" in
        -*) ;;
        *) HAS_POSITIONAL=1; break ;;
      esac
    done
    [[ "$HAS_POSITIONAL" == "1" ]] && continue
    block "$SEG"
  fi

  # --- pytest / python -m pytest ---
  # Un archivo, una carpeta o `-k <patrón>` acotan; sin nada, es la suite completa del proyecto.
  if [[ "$SEG" =~ ^(python[0-9.]*[[:space:]]+-m[[:space:]]+)?pytest([[:space:]]|$) ]]; then
    ES_TEST=1
    REST="$(echo "$SEG" | sed -E 's/^(python[0-9.]*[[:space:]]+-m[[:space:]]+)?pytest//')"
    HAS_POSITIONAL=0
    # Las opciones que llevan valor (`-n auto`, `--cov app`, `-p x`…) no acotan: su valor no es un archivo. Sólo
    # listar o pedir la versión no corre la suite.
    SALTEAR=0
    # IFS es el salto de línea (arriba): los argumentos se separan uno por renglón. Un argumento entre comillas
    # (`-m "not slow"`, `"tests/a b.py"`) cuenta como uno solo: si no, su segunda palabra pasa por un archivo. Entre
    # comillas, una opción (`"-x"`) o nada (`""`) siguen sin acotar. Una comilla que este tramo no cierra (el comando se
    # partió en un `;` o un `|` de adentro) no cuenta: `"-x` es la opción `-x`.
    for TOK in $(echo "$REST" | sed -E "s/\"(-[^\"]*)?\"/-q/g; s/'(-[^']*)?'/-q/g; s/\"[^\"]*\"/ARG/g; s/'[^']*'/ARG/g; s/[\"']//g" | tr -s ' \t' '\n'); do
      if [[ "$SALTEAR" == "1" ]]; then SALTEAR=0; continue; fi
      case "$TOK" in
        -k|-k=*) HAS_POSITIONAL=1; break ;;
        --version|--co|--collect-only|-h|--help) HAS_POSITIONAL=1; break ;;
        -n|-p|-m|-c|-o|-W|--maxfail|--cov|--cov-report|--cov-config|--junitxml|--junit-xml|--rootdir|--durations|--tb|--log-level|--basetemp|--deselect|--ignore|--ignore-glob|--confcutdir|--dist|--numprocesses) SALTEAR=1 ;;
        -*) ;;
        *) HAS_POSITIONAL=1; break ;;
      esac
    done
    [[ "$HAS_POSITIONAL" == "1" ]] && continue
    block "$SEG"
  fi

  # --- dotnet test ---
  if [[ "$SEG" =~ ^dotnet[[:space:]]+test([[:space:]]|$) ]]; then
    ES_TEST=1
    # --filter → scoped. Proyecto/dll/dir específico como arg posicional → scoped.
    if [[ "$SEG" =~ --filter ]]; then continue; fi
    if [[ "$SEG" =~ \.(csproj|dll|sln)([[:space:]]|$) ]]; then
      # .sln es la solución completa = full suite → bloquear igual.
      if [[ "$SEG" =~ \.sln([[:space:]]|$) ]]; then block "$SEG"; fi
      continue
    fi
    # ¿Arg posicional tipo path (tests/Foo.Tests)? → scoped a ese proyecto.
    REST="$(echo "$SEG" | sed -E 's/^dotnet[[:space:]]+test//')"
    HAS_PATH=0
    for TOK in $REST; do
      case "$TOK" in
        -*) ;;
        */*|*\\*) HAS_PATH=1; break ;;   # `tests\Foo.Tests` (Windows) es un proyecto, igual que `tests/Foo.Tests`
      esac
    done
    [[ "$HAS_PATH" == "1" ]] && continue
    block "$SEG"
  fi
done

# Sólo se anota si algún segmento era de VERDAD un comando de pruebas: el denominador de este freno
# son las veces que tuvo algo que decidir, no las veces que alguien escribió su nombre.
if [[ "$ES_TEST" == "1" ]]; then
  if [[ "${HUBO_ESCAPE:-0}" == "1" ]]; then constancia suite-completa escape
  else constancia suite-completa paso; fi
fi
exit 0
