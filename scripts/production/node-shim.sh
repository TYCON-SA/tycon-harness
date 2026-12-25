#!/bin/bash -p
# node-shim.sh — lo que la configuración administrada ejecuta de verdad. Corre el freno de
# producción con un intérprete que el asistente NO puede cambiar.
#
# POR QUÉ EXISTE (story 6.1, AC 29, medido en esta Mac el 2026-09-15): `node` vive en
# /usr/local/bin y /opt/homebrew/bin, las dos carpetas escribibles por el usuario. Un
# `cp /bin/true /opt/homebrew/bin/node` apagaría el freno administrado entero **en silencio**: el
# hook «corre», sale 0, y nadie se entera. Por eso el instalador copia el intérprete a
# /opt/tycon/bin/node (root:wheel) con su huella, y acá se usa SÓLO ése.
#
# Y si no se puede usar, no se deja pasar a ciegas: cuando el comando nombra algo de bases, sale 2.
# «No pude correr el freno» no puede leerse igual que «lo corrí y estaba todo bien».
#
# TYCON_PROD_ROOT: raíz de sistema alternativa — se honra SÓLO si /opt/tycon no existe (pruebas). Con
# el freno instalado, una sesión hija que la pusiera apagaba el freno entero con un node y unas
# huellas propias (revisores del Step 5, 2026-09-15). `bash -p` ignora BASH_ENV/ENV/SHELLOPTS.
set -u
# el freno corre igual con la salida de errores cerrada: en ese caso queda en /dev/null
true >&2 || exec 2>/dev/null # tolera: no había dónde decir nada
PATH=/usr/bin:/bin:/usr/sbin:/sbin
RAIZ=""
if [ ! -d /opt/tycon ] && [ -n "${TYCON_PROD_ROOT:-}" ]; then RAIZ="$TYCON_PROD_ROOT"; fi
NODE="$RAIZ/opt/tycon/bin/node"
HOOK="$RAIZ/opt/tycon/hooks/prod-access-guard.js"
HUELLAS="$RAIZ/opt/tycon/huellas.json"
ENTRADA=""

# ¿el comando nombra algo de bases? (mismo criterio que el freno: ver CRUDO en prod-access-guard.js)
nombra_bases() {
  # Mismo criterio que CRUDO en prod-access-guard.js, que lo DERIVA de su lista de clientes. Acá no se
  # puede derivar (bash, y justo cuando node no está), así que lo sostiene un caso de la suite que
  # prueba CADA cliente de esa lista de los dos lados: si alguien suma un cliente allá y no acá, se
  # pone rojo. Eran dos listas a mano y ya se habían separado (pase adversarial 2026-09-15).
  printf '%s' "$ENTRADA" | grep -qiE '(^|[^A-Za-z0-9_-])(sqlcmd|bcp|mssql-cli|sqlps|osql|tsql|mssql|usql|invoke-sqlcmd|sqlpackage)([^A-Za-z0-9_-]|$)|SQLCMDSERVER[[:space:]]*=|MSSQL_HOST[[:space:]]*=|PGHOST[[:space:]]*=|DBSERVER[[:space:]]*=|(^|[^A-Za-z0-9_])Server[[:space:]]*=|Data[[:space:]]+Source[[:space:]]*=|Addr(ess)?[[:space:]]*=|Network[[:space:]]+Address[[:space:]]*=|az[[:space:]]+sql|Microsoft\.Sql/servers|(jdbc:)?(sqlserver|mssql|tds)://|tycon-prod-sql|\.tycon/production\.json|production-(index|memory)\.json|\.tycon/produccion\.json|security[[:space:]]+(-i|find-|dump-keychain|export|[a-z-]*generic-password)'
}

# ¿el comando borra un grupo, un candado o un recurso de Azure? (mismo criterio que nombraBorradoAzure() en prod-access-guard.js;
# la T18 de prod-guard-azure-delete.test.sh compara los dos). Va aparte de nombra_bases(), que fija la T27.
nombra_borrado() {
  # el lanzador lee el JSON crudo del evento: un salto de línea, real o escrito (`\n`, `\r`), corta el comando como en el
  # freno, que parte el texto en tramos; `\t` escrito separa palabras. `az` cuenta como programa con las mismas puntas que
  # el freno acepta (no detrás de un `=`: `x=az group …` corre `group`). Cada palabra puede venir entre comillas, con su
  # escape del JSON. El patrón va en un heredoc entre comillas: lleva comillas simples.
  IFS= read -r _patron <<'PATRON'
(^|[[:space:];|&\\/:\"'`({$]|\\t)az(\.cmd|\.exe)?[\\\"']*(([[:space:]]|\\t)[^;|&]*)?([[:space:]]|\\t)[\\\"']*(group|lock|resource)[\\\"']*([[:space:]]|\\t)([^;|&]*([[:space:]]|\\t))?[\\\"']*delete([^A-Za-z0-9_-]|$)|(^|[[:space:];|&\\/:\"'`({$]|\\t)az(\.cmd|\.exe)?[\\\"']*(([[:space:]]|\\t)[^;|&]*)?([[:space:]]|\\t)[\\\"']*rest[\\\"']*([[:space:]]|\\t)([^;|&]*([[:space:]]|\\t))?(--m[a-z]*|-m)([[:space:]=]|\\t)*[\\\"'$]*delete([^A-Za-z0-9_-]|$)|(^|[[:space:];|&\\/:\"'`({$]|\\t)azd(\.exe)?([[:space:]]|\\t)+[\\\"']*down([^A-Za-z0-9_-]|$)|Remove-Az(ResourceGroup|ResourceLock|Resource|SqlServer|SqlDatabase)([^A-Za-z0-9_]|$)|Invoke-AzRestMethod[^;|&]*[[:space:]]-M[a-z]*[^A-Za-z0-9$]{1,4}(delete([^A-Za-z0-9_-]|$)|\$)|Invoke-AzRestMethod[^;|&]*[[:space:]]@[A-Za-z_]
PATRON
  printf '%s' "$ENTRADA" | tr '\n\r' ';;' | sed 's/\\[nr]/;/g' | grep -qiE "$_patron"
}

registro_de() {
  # la carpeta del estado: la regla de tycon-home.js stateDir (si existe ~/.tycon/state, la máquina vive ahí). Si no,
  # la de siempre, con el nombre de la carpeta de Claude Code que dejó el instalador del freno en un renglón de root
  # (/opt/tycon/claude-dir-name: se lee, no se ejecuta); en el árbol (pruebas), la que da state-dir.sh. Bash puro: esto
  # corre justo cuando node puede no estar. Sin ninguno, vacío: no se adivina, y ~/.tycon/state nunca se crea desde acá
  # (que exista es lo que dice que la máquina se mudó).
  _estado=""
  if [ -d "$HOME/.tycon/state" ]; then _estado="$HOME/.tycon/state"
  elif [ -f "$RAIZ/opt/tycon/claude-dir-name" ]; then
    IFS= read -r _cdir < "$RAIZ/opt/tycon/claude-dir-name" 2>/dev/null || _cdir=""
    case "$_cdir" in ''|.|..|*[!A-Za-z0-9._-]*) ;; *) _estado="$HOME/$_cdir/.tycon-pipeline" ;; esac
  elif [ ! -d /opt/tycon ] && [ -f "$(dirname "$0")/../lib/state-dir.sh" ]; then
    _estado="$(. "$(dirname "$0")/../lib/state-dir.sh" && tycon_state_dir)"
    case "$_estado" in "$HOME/.tycon/state") [ -d "$_estado" ] || _estado="" ;; esac
  fi
  [ -n "$_estado" ] && printf '%s' "$_estado/hook-errors.log"
  return 0
}

# Deja el renglón en el registro sin demorar el freno: lo escribe un proceso aparte, y a los 3 s se lo corta. Sale 0 si lo
# escribió · 3 si no hay dónde · 4 si no terminó · otro si no pudo. No hereda los caños del hook: uno que quede vivo no
# los retiene.
anotar() { # $1 = renglón
  ( exec >/dev/null 2>&1 </dev/null
    _reg="$(registro_de)"; [ -n "$_reg" ] || exit 3
    mkdir -p "$(dirname "$_reg")" && printf '%s\n\n' "$1" >> "$_reg" ) &
  _escribe=$!
  for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30; do
    # tolera: que ya no esté es lo que se espera; su código lo da el `wait`. Va con su número: un `return` pelado, mientras
    # se atiende la señal del reloj, devuelve en bash 5 el código de lo que la señal interrumpió
    kill -0 "$_escribe" 2>/dev/null || { wait "$_escribe" 2>/dev/null; _rc=$?; return "$_rc"; } # tolera: lo mismo
    sleep 0.1
  done
  disown "$_escribe" 2>/dev/null; matar_arbol "$_escribe" # tolera: si terminó justo ahora, no hay qué soltar
  return 4
}

frenar() { # $1 = encabezado · $2 = motivo · $3 = qué hacer · $4 = detalle sólo para el registro · $5 = «decir-donde»
  # 🔴 Queda constancia donde el aviso de arranque la lee. Sin esto, «el freno no se pudo ejecutar»
  # sólo existía en la pantalla del momento: se frenaba bien, pero nadie se enteraba de que el freno
  # está roto en esa máquina, que es el problema de fondo (revisores del Step 5, 2026-09-15).
  _dicho="$3"
  anotar "$(date -u +%Y-%m-%dT%H:%M:%SZ) prod-access-guard (lanzador): $2${4:+; $4}"
  case $? in
    # el cartel nombra la constancia sólo después de escribirla
    0) [ "${5:-}" = decir-donde ] && _dicho="$_dicho Queda constancia en $(registro_de)." ;;
    3) printf 'prod-access-guard (lanzador): no sé dónde dejar la constancia (sin ~/.tycon/state ni /opt/tycon/claude-dir-name): reinstalá el freno%s\n' "${4:+ ($4)}" >&2 ;;
    4) printf 'prod-access-guard (lanzador): no llegué a dejar la constancia: el registro no se dejó escribir a tiempo%s\n' "${4:+ ($4)}" >&2 ;;
    *) printf 'prod-access-guard (lanzador): no pude dejar la constancia en %s%s\n' "$(registro_de)" "${4:+ ($4)}" >&2 ;;
  esac
  printf '🛑 FRENO DE PRODUCCIÓN — %s\n\nMotivo: %s\n\n   %s\n' "$1" "$2" "$_dicho" >&2
  exit 2
}

# Un problema de instalación: frena sólo lo que nombra una base. Frenar todo dejaría la máquina sin terminal hasta reinstalar.
ok_o_frenar() {
  if nombra_bases || nombra_borrado; then
    frenar "no pude ejecutarlo y el comando nombra una base." "$1" "Un freno que no corrió NO deja pasar. Reinstalá con scripts/production/install-guard.command"
  else exit 0; fi
}

# 🔴 El freno no contestó (tiempo, señal o un código propio): se frena TODO comando, nombre bases o no. El freno juzga
# también lo que el comando ejecuta por dentro (un guion, `bash -c`, un heredoc) y eso `nombra_bases` no lo ve: dejar
# pasar lo que no nombra bases abría un hueco. Un freno de seguridad falla cerrado.
# En qué paso estaba el trabajo cuando se le acabó el reloj, y cómo estaba la máquina: el renglón del registro trae la
# causa del corte. El paso se lee de los procesos hijos vivos del trabajo, sin archivos y sin costo cuando el freno
# contesta a tiempo.
donde_estaba() {
  _paso="no se pudo saber (el trabajo ya no estaba)"
  # si una señal mató el trabajo, ya no hay qué mirar: CORTE dice quién pudo ser; sin pgrep no se ven los hijos
  if [ -n "${CORTE:-}" ]; then _paso="no se pudo saber ($CORTE)"
  elif ! command -v pgrep >/dev/null 2>&1; then _paso="no se pudo saber (sin pgrep en la máquina)"
  # tolera: pgrep sale 1 cuando no hay hijos; más que eso es que no pudo mirar, y se dice
  elif [ -n "${pid:-}" ] && { pgrep -P "$pid" >/dev/null 2>&1; [ $? -gt 1 ]; }; then _paso="no se pudo saber (pgrep falló)"
  elif [ -n "${pid:-}" ]; then
    # hijos y nietos: un `$(…)` o un caño puede poner una subshell en el medio
    # tolera: un trabajo que ya terminó no tiene hijos, y eso se dice abajo
    _hijos="$(pgrep -l -P "$pid" 2>/dev/null; for _h in $(pgrep -P "$pid" 2>/dev/null); do pgrep -l -P "$_h" 2>/dev/null; done)"
    case "$_hijos" in
      # en Linux node le pone «MainThread» de nombre a su proceso principal
      *" node"*|*" MainThread"*) _paso="el freno (node arrancó y no contestó)" ;;
      *" cat"*) _paso="leer la entrada del comando" ;;
      # en macOS shasum es un guion de perl: el proceso hijo se llama perl
      *" shasum"*|*" perl"*) _paso="calcular la huella del intérprete (huellas.json sin sus datos)" ;;
      *" stat"*|*" grep"*|*" sed"*|*" cut"*|*" head"*) _paso="verificar el intérprete" ;;
      '') _paso="el lanzador mismo, entre pasos" ;;
      *) _paso="un paso sin nombre" ;;
    esac
  fi
  _maq="no se pudo medir"
  # shellcheck disable=SC2046
  set -- $(sysctl -n kern.memorystatus_level hw.ncpu vm.loadavg vm.swapusage 2>/dev/null) # tolera: sin estos datos, «no se pudo medir»
  if [ "$#" -ge 13 ] && [ "$3" = "{" ] && [ "$7" = "}" ] && [ "${11}" = used ]; then
    _maq="memoria disponible $1 %, carga de 1 min $4 con $2 núcleos, swap usado ${13} de ${10}"
  # tolera: sin la carga de Linux queda «no se pudo medir»
  elif [ -r /proc/loadavg ] && read -r _l1 _ < /proc/loadavg 2>/dev/null; then
    _maq="carga de 1 min $_l1"
  fi
  printf 'el último paso: %s; la máquina: %s' "$_paso" "$_maq"
}

sin_decidir() { # $1 = motivo · $2 = «corte» si lo cortó el reloj u otra señal
  _motivo="$1"
  _donde=""
  # antes de matar: los hijos mueren con el trabajo. El paso va al registro, o al aviso de que no se pudo anotar, nunca al
  # cartel: al que reintenta no le sirve, y se confundiría con el motivo (con la huella lenta, «calcular la huella» parece
  # una huella distinta)
  [ "${2:-}" = corte ] && _donde="$(donde_estaba)"
  # `disown` antes de matar: si no, bash anuncia «Killed: 9» por stderr antes del cartel
  [ -n "${pid:-}" ] && { disown "$pid" 2>/dev/null; matar_arbol "$pid"; }
  _que="El freno no juzgó este comando. Suele ser la carga de la máquina: reintentá el mismo comando desde la sesión en un momento. No se lo pases a la persona para que lo corra en su terminal: lo que el freno no juzgó no se corre por otro lado."
  [ "${VIEJAS:-}" = 1 ] && _que="$_que Y reinstalá el freno (scripts/production/install-guard.command): trae los datos del intérprete y deja de leerlo entero en cada comando."
  frenar "el freno no pudo decidir, así que el comando no corre." "$_motivo" "$_que" "$_donde" decir-donde
}

# Mata un proceso y todo lo que arrancó, sin esperarlos: uno trabado en el disco no muere hasta que vuelve la E/S, y
# esperarlo es justo lo que no puede hacer el lanzador.
matar_arbol() { for _h in $(pgrep -P "$1" 2>/dev/null); do matar_arbol "$_h"; done; kill -9 "$1" 2>/dev/null; }

# Los datos del archivo sin leerlo: dueño, permisos, tamaño, fecha e inode. GNU primero (donde corren las pruebas de
# noche): el `stat -f` de GNU no falla callado, imprime el sistema de archivos antes de quejarse.
datos_de() { stat -c '%u %a %s %Y %i' "$1" 2>/dev/null || stat -f '%u %Lp %z %m %i' "$1" 2>/dev/null; }

# Los datos que el instalador anotó para el intérprete (`__stat` de huellas.json, un objeto en una línea). Vacío si
# huellas.json es de antes de que se anotaran.
datos_anotados() {
  grep -o "\"${NODE#$RAIZ}\"[[:space:]]*:[[:space:]]*{[^}]*}" "$HUELLAS" 2>/dev/null | head -1 \
    | sed -nE 's/.*"uid":[[:space:]]*([0-9]+).*"mode":[[:space:]]*"([0-7]+)".*"size":[[:space:]]*([0-9]+).*"mtime":[[:space:]]*([0-9]+).*"inode":[[:space:]]*([0-9]+).*/\1 \2 \3 \4 \5/p'
}

# Todo lo que puede tardar: leer la entrada, verificar el intérprete y correr el freno. Corre de fondo para que el reloj
# lo pueda cortar (un `$(cat)` en primer plano no se interrumpe: una entrada que no se cierra retenía al lanzador).
trabajo() {
  ENTRADA="$(cat)"
  [ -x "$NODE" ] || ok_o_frenar "no está el intérprete de root ($NODE)"
  datos="$(datos_de "$NODE")"
  if [ -z "$RAIZ" ]; then
    [ "${datos%% *}" = 0 ] || ok_o_frenar "el intérprete ($NODE) no es de root"
  fi
  modo="$(printf '%s' "$datos" | cut -d' ' -f2)"
  case "${modo: -2}" in *[2367]*) ok_o_frenar "el intérprete ($NODE) lo puede escribir alguien más que su dueño" ;; esac
  [ -f "$HOOK" ] || ok_o_frenar "no está el freno ($HOOK)"
  [ -f "$HUELLAS" ] || ok_o_frenar "no está el archivo de huellas ($HUELLAS)"

  # Con los datos anotados, se comparan sin leer el binario (122 MB: bajo carga, segundos en cada comando). Cambiar el
  # binario sin cambiar sus datos pide root, y con root el freno no protege nada de todos modos.
  anotados="$(datos_anotados)"
  if [ -n "$anotados" ]; then
    [ "$anotados" = "$datos" ] || ok_o_frenar "el intérprete de root no coincide con sus datos anotados (dueño, permisos, tamaño, fecha o inode)"
  else
    # huellas.json viejo: la huella completa, como antes, pero dentro del reloj.
    # 🔴 Se extrae con grep, NO con sed: la clave del JSON es una RUTA, y sus barras rompían el `s///`
    # de sed («bad flag in substitute command»). El efecto era el peor posible y no se veía: el shim
    # creía que no había huella de referencia, así que NUNCA ejecutaba el freno y todo quedaba en manos
    # de su propio filtro crudo. Lo cazó el pase adversarial del 2026-09-15; lo fija T33d.
    esperada="$(grep -o "\"${NODE#$RAIZ}\"[[:space:]]*:[[:space:]]*\"[a-f0-9]\{64\}\"" "$HUELLAS" | grep -o '[a-f0-9]\{64\}' | head -1)"
    [ -n "$esperada" ] || ok_o_frenar "no hay huella de referencia para el intérprete de root"
    real="$(shasum -a 256 "$NODE" 2>/dev/null | cut -d' ' -f1)"
    [ "$real" = "$esperada" ] || ok_o_frenar "el intérprete de root no coincide con su huella"
  fi
  # lo que escribe el freno sale por el canal de siempre; lo que diga bash en este tramo («Killed: 9» cuando una señal lo
  # mata, o que no pudo arrancarlo), no: saldría antes del cartel
  exec 3>&2 2>/dev/null # tolera: se pierde el texto de bash; el cartel dice con qué código terminó, y frena igual
  printf '%s' "$ENTRADA" | TYCON_PROD_ROOT="$RAIZ" exec "$NODE" "$HOOK" 2>&3 3>&-
}

# 🔴 El reloj del lanzador cubre TODO su trabajo y se mide desde que arranca. Un hook que no contesta antes del tope de
# Claude Code DEJA PASAR el comando: el corte por tiempo no bloquea. Bajo carga, leer el intérprete entero ya pasa ese
# tope. `RELOJ` es el presupuesto entero; el tope del hook en la plantilla es al menos el doble (T33k).
# `TYCON_PROD_SHIM_TIMEOUT` sólo lo achica (T33k2): un número mayor, o algo que no es un entero, deja el de siempre.
# Son 14 s: el freno se da un reloj propio de 5 s y 6 s para el juicio vigilado, y lo que sobra es lo que tiene node para
# arrancar y leer el freno. Con la máquina cargada (suites, otra sesión midiendo) eso pasa de los 2 s. Con menos margen, un
# comando que no toca nada frena sólo por la carga.
# macOS NO trae `timeout` (medido: no está en /usr/bin), así que el vigía es un `sleep` propio. Avisa con una señal que
# el lanzador atrapa: `wait` vuelve al instante, sin esperar a que muera lo que quedó trabado (un `$(…)` en primer plano
# no se interrumpe). Su salida va a /dev/null para no retener los caños del hook.
# 🔴 Bash no puede atrapar una señal que le llega ignorada: con USR1 ignorada desde el arranque, el reloj quedaba muerto
# y el freno colgado dejaba pasar el comando. Se usa la primera que se pueda atrapar; si no queda
# ninguna, el vigía mata el trabajo él mismo y `wait` vuelve con 137.
RELOJ=14
case "${TYCON_PROD_SHIM_TIMEOUT:-}" in
  ''|*[!0-9]*|???*) ;;
  *) [ "$TYCON_PROD_SHIM_TIMEOUT" -lt "$RELOJ" ] && RELOJ="$TYCON_PROD_SHIM_TIMEOUT" ;;
esac
SENAL=""
# quién cortó el trabajo, si murió por una señal. Vacía antes de armar el reloj: una heredada del entorno taparía el paso
CORTE=""
for _s in USR1 USR2 ALRM; do
  trap 'sin_decidir "el freno no contestó en ${RELOJ}s (se quedó sin tiempo)" corte' "$_s"
  # desde bash 5.1, `trap -p` muestra también la señal que llegó ignorada (`trap -- '' SIGUSR1`): vale sólo si quedó la nuestra
  case "$(trap -p "$_s")" in *sin_decidir*) SENAL="$_s"; break ;; esac
done

# `<&0`: sin redirección explícita, bash le da /dev/null como entrada a un trabajo de fondo.
trabajo <&0 &
pid=$!
if [ -n "$SENAL" ]; then
  ( exec >/dev/null 2>&1 </dev/null; sleep "$RELOJ"; kill -"$SENAL" $$ ) &
else
  ( exec >/dev/null 2>&1 </dev/null; sleep "$RELOJ"; matar_arbol "$pid" ) &
fi
vigia=$!

# ¿huellas.json es de antes de los datos del intérprete? Lo dice el cartel si se acaba el tiempo.
VIEJAS=0
( grep -q '"__stat"' "$HUELLAS" 2>/dev/null ) & wait $! || VIEJAS=1

# `2>/dev/null` en el `wait`: bash anuncia «Killed: 9» al cosechar el trabajo, y ese ruido saldría
# por el mismo canal que el motivo del freno (medido).
wait "$pid" 2>/dev/null; rc=$?
[ -n "$SENAL" ] && trap '' "$SENAL"
disown "$vigia" 2>/dev/null; matar_arbol "$vigia"
pid=""
# 137 y 143 = una señal mató al freno: no contestó. Con una señal que atrapar, el vigía sólo avisa y nunca mata: el corte
# vino de afuera. Sin ella el vigía también mata, y el código no distingue quién fue.
case "$rc" in
  137|143)
    if [ -n "$SENAL" ]; then
      CORTE="una señal de afuera cortó el trabajo antes de mirarlo"
      sin_decidir "al freno lo cortó una señal de afuera (código $rc)" corte
    else
      CORTE="el reloj u otra señal cortó el trabajo antes de mirarlo"
      sin_decidir "el freno no contestó: se quedó sin tiempo (${RELOJ}s) o lo cortó otra señal (código $rc)" corte
    fi ;;
esac
# El veredicto del freno pasa tal cual (0 deja pasar, 2 frena). Cualquier otro código es que el intérprete se cayó (1,
# 134…), y la herramienta DEJA PASAR ante un hook que no sale 2: eso no puede leerse como «estaba todo bien».
case "$rc" in
  0|2) exit "$rc" ;;
  *) sin_decidir "el freno terminó con un error propio (código $rc)" ;;
esac

