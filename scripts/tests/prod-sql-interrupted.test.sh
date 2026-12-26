#!/usr/bin/env bash
# prod-sql-interrupted.test.sh — la puerta de producción anota «empieza» antes de cambiar algo afuera y su final al
# terminar, para que una operación cortada en el medio no quede sin rastro.
#
# Por qué existe: la puerta gasta el click antes de correr y anota al terminar. Una operación cortada en el medio (Esc,
# el tope de la consola, la máquina que se duerme) pudo haber corrido: «empieza» sin su final lo dice, y el verificador
# del click lo avisa en el cuadro siguiente. El aviso del cuadro lo prueba session-approval-interrupted.test.js; ésta
# prueba lo que anota la puerta.
#
#   T-int-1 — la puerta muere con el cliente corriendo: queda «empieza» con su sesión, su click y su corrida, sin final
#   T-int-2 — la que termina deja «empieza» antes del cliente y el final con la misma corrida
#   T-int-3 — si no puede anotar «empieza», no corre la sentencia y lo dice
#   T-int-4 — el verificador del click recibe la ruta de production.log (TYCON_PROD_LOG)
#   T-int-5 — el cambio de Azure anota «empieza» antes de llamar a az y el final con la misma corrida
#   T-int-6 — borrar un grupo anota «empieza» antes de llamar a az y el final con la misma corrida
#   En T-int-2, T-int-5 y T-int-6, el «start» solo lo encuentra el verificador con lo que recibió para aprobar: la
#   huella y el lugar que escribe la puerta son los que busca session-approval.js.
#   T-int-7 — una lectura de Azure, sin cuadro, no anota «empieza»
#   T-int-8 — un cambio de Azure que termina en «no sé si quedó» (tope, señal o red) deja la corrida abierta y avisa
#   T-int-9 — un cambio de Azure que Azure rechaza claro cierra la corrida y no deja aviso
#   T-int-10 — borrar un grupo con «no sé si salió» (tope, señal o red) deja la corrida abierta y avisa
#   T-int-11 — borrar un grupo que Azure rechaza claro cierra la corrida y no deja aviso
#   T-int-12 — una consulta cuyo cliente se corta (señal o red) deja la corrida abierta y avisa
#   T-int-13 — una consulta que la base rechaza claro cierra la corrida y no deja aviso
#
#   T-fn-1 a T-fn-6 — las funciones nuevas, sacadas del archivo de la puerta, con /bin/bash (en una Mac, el 3.2 de la
#   puerta): cómo se reconoce el corte de az (el tope de perl y una señal) y del cliente, el renglón de «empieza» con el
#   `date` y el `shasum` de la máquina, y lo que ve el verificador. Corren también con el freno instalado. T-fn-0 falla
#   si no encuentra las funciones en el archivo; T-fn-7, si el guion de /bin/bash no contesta sus siete casos.
#
# 🔴 Ningún caso toca una base, Azure, el Llavero ni /opt: el mundo de prueba de la puerta (lib/prod-firewall-world.sh),
# con la raíz de sistema falsa, la casa falsa y los dobles. Con el freno instalado (/opt/tycon) la puerta entera no
# corre (ignora la raíz falsa): corren sólo T-fn, con un PATH que tiene únicamente los de mentira y lo del sistema.
#
# Correr: bash scripts/tests/prod-sql-interrupted.test.sh
set -uo pipefail
AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PUERTA="$AQUI/scripts/production/tycon-prod-sql"
HOOK="$AQUI/scripts/hooks/prod-access-guard.js"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
fallos=0; pasaron=0
ok(){ echo "✅ prod-sql-interrupted: $1"; pasaron=$((pasaron+1)); }
no(){ echo "❌ prod-sql-interrupted: $1"; fallos=$((fallos+1)); }

# ── T-fn · las funciones nuevas, sueltas, con /bin/bash ──────────────────────────────────────────────────────────────
# Se sacan del archivo de la puerta, no se copian: si cambian, la prueba prueba las de ahora. Una función va del renglón
# «nombre(){» al primero que termina en «}»; la expresión del «no sé», de su renglón.
sacar_funcion(){ awk -v n="$1" 'index($0, n "(){") == 1 { en = 1 } en { print } en && /}[[:space:]]*$/ { exit }' "$PUERTA"; }
FN="$TMP/funciones.sh"; : > "$FN"; faltan=""
for f in log_start outcome_unknown cut_reason leave_run_open correr_az; do
  cuerpo="$(sacar_funcion "$f")"
  case "$cuerpo" in "$f(){"*"}") printf '%s\n' "$cuerpo" >> "$FN" ;; *) faltan="$faltan $f" ;; esac
done
for v in LOGIN_REFUSED_RE CLEAR_NO_RE; do grep "^$v=" "$PUERTA" >> "$FN" || faltan="$faltan $v"; done
if [ -n "$faltan" ]; then
  no "T-fn-0 Funciones_EnElArchivoDeLaPuerta · no encontré:$faltan"
else
  ok "T-fn-0 Funciones_EnElArchivoDeLaPuerta"
  FALSO="$TMP/de-mentira"; mkdir -p "$FALSO"
  printf '#!/bin/sh\nsleep 5\n' > "$FALSO/az-timeout"
  printf '#!/bin/sh\nkill -TERM $$\n' > "$FALSO/az-signal"
  printf '#!/bin/sh\necho "ERROR: (Connection aborted., ConnectionResetError(54, Connection reset by peer))" >&2; exit 1\n' > "$FALSO/az-network"
  printf '#!/bin/sh\necho "ERROR: (GatewayTimeout) The gateway did not receive a response within the specified time." >&2; exit 1\n' > "$FALSO/az-gateway"
  printf '#!/bin/sh\necho "ERROR: (InternalServerError) Encountered internal server error." >&2; exit 1\n' > "$FALSO/az-5xx"
  printf '#!/bin/sh\necho "ERROR: Service Unavailable" >&2; exit 1\n' > "$FALSO/az-unavailable"
  printf '#!/bin/sh\necho "ERROR: (ScopeLocked) The scope cannot perform delete operation because of a lock." >&2; exit 1\n' > "$FALSO/az-locked"
  printf '#!/bin/sh\necho "ERROR: (OperationTimedOut) The operation timed out." >&2; exit 1\n' > "$FALSO/az-timedout"
  printf '#!/bin/sh\necho "ERROR: (DeploymentFailed) At least one resource deployment operation failed." >&2; exit 1\n' > "$FALSO/az-failed"
  printf '#!/bin/sh\necho "ERROR: (AuthorizationFailed) The client does not have authorization." >&2; exit 1\n' > "$FALSO/az-refused"
  printf '#!/bin/sh\necho listo\n' > "$FALSO/az-ok"
  printf '#!/bin/sh\nkill -TERM $$\n' > "$FALSO/client-signal"
  printf '#!/bin/sh\necho "Error: Microsoft ODBC Driver 18 for SQL Server : Communication link failure."; exit 1\n' > "$FALSO/client-network"
  printf '#!/bin/sh\necho "read tcp 10.0.0.1:50000->10.0.0.2:1433: i/o timeout"; exit 1\n' > "$FALSO/client-iotimeout"
  printf '#!/bin/sh\necho "unexpected EOF"; exit 1\n' > "$FALSO/client-eof"
  printf '#!/bin/sh\necho "context deadline exceeded"; exit 1\n' > "$FALSO/client-deadline"
  printf '#!/bin/sh\necho "Timeout expired"; exit 1\n' > "$FALSO/client-expired"
  printf '#!/bin/sh\necho "context canceled"; exit 1\n' > "$FALSO/client-canceled"
  printf '#!/bin/sh\necho "Msg 1222, Level 16, State 45, Line 1"; echo "Lock request time out period exceeded."; exit 1\n' > "$FALSO/client-lock"
  # un nivel 20 o más corta la conexión del servidor: no se sabe qué quedó
  printf '#!/bin/sh\necho "Msg 596, Level 21, State 1, Line 0"; echo "Cannot continue the execution because the session is in the kill state."; exit 1\n' > "$FALSO/client-fatal"
  # el error del transporte con forma de error de la base (número 0): no se sabe qué quedó
  printf '#!/bin/sh\necho "Msg 0, Level 11, State 0, Line 0"; echo "A severe error occurred on the current command."; exit 1\n' > "$FALSO/client-transport0"
  # un texto que nadie previó: avisa de más, no calla
  printf '#!/bin/sh\necho "algo que ningún cliente dijo antes"; exit 1\n' > "$FALSO/client-unknown"
  printf '#!/bin/sh\necho "write tcp 10.0.0.1:50000->10.0.0.2:1433: use of closed network connection"; exit 1\n' > "$FALSO/client-closed"
  printf '#!/bin/sh\necho "A transport-level error has occurred when receiving results from the server."; exit 1\n' > "$FALSO/client-transport"
  # el corte al principio de una salida grande: grep corta el tubo antes de leerla entera
  printf '#!/bin/sh\necho "driver: bad connection"; i=0; while [ $i -lt 20000 ]; do echo "fila de relleno $i"; i=$((i+1)); done; exit 1\n' > "$FALSO/client-bigout"
  printf '#!/bin/sh\necho "Msg 208, Level 16, State 1, Line 1"; echo "Invalid object name t."; exit 1\n' > "$FALSO/client-refused"
  printf '#!/bin/sh\necho listo\n' > "$FALSO/client-ok"
  chmod +x "$FALSO"/*
  # el guion que corre /bin/bash: las funciones de la puerta y los casos; imprime «ok|no <caso> · <detalle>» por caso
  cat > "$TMP/fn.sh" <<'SH'
set -u
FALSO="$1"; NODE="$2"; SA="$3"; T="$4"
. "$T/funciones.sh"
muere(){ printf 'muere: %s\n' "$1" >&2; exit 2; }
r(){ printf '%s %s\n' "$1" "$2"; }
# nada de lo de verdad al alcance: el PATH tiene sólo los de mentira y una carpeta con las herramientas del sistema que
# usan las funciones, una por una (en la CI, /usr/bin trae un az de verdad)
PATH="$FALSO:$T/sistema"
if command -v az >/dev/null 2>&1 || command -v sqlcmd >/dev/null 2>&1; then r no "T-fn-1 SinProgramasDeVerdad · el PATH alcanza uno de verdad"; exit 0; fi
r ok "T-fn-1 SinProgramasDeVerdad · bash $BASH_VERSION"
AZ_TOPE=2; v=""
for p in timeout signal network gateway 5xx unavailable timedout failed refused locked ok; do
  AZ="$FALSO/az-$p"; out="$(correr_az x 2>&1)"; rc=$?
  if outcome_unknown "$rc" "$out"; then v="$v $p=$rc:nose"; else v="$v $p=$rc:claro"; fi
done
[ "$v" = " timeout=142:nose signal=143:nose network=1:nose gateway=1:nose 5xx=1:nose unavailable=1:nose timedout=1:nose failed=1:nose refused=1:claro locked=1:claro ok=0:claro" ] \
  && r ok "T-fn-2 CorteDeAz_ElTopeYLaSenalSeReconocen ·$v" || r no "T-fn-2 CorteDeAz_ElTopeYLaSenalSeReconocen ·$v"
v=""
set -o pipefail   # como la puerta
for p in signal network iotimeout eof deadline expired canceled closed transport bigout fatal transport0 unknown refused lock ok; do
  out="$("$FALSO/client-$p" 2>&1)"; rc=$?
  if outcome_unknown "$rc" "$out"; then v="$v $p=$rc:nose"; else v="$v $p=$rc:claro"; fi
done
[ "$v" = " signal=143:nose network=1:nose iotimeout=1:nose eof=1:nose deadline=1:nose expired=1:nose canceled=1:nose closed=1:nose transport=1:nose bigout=1:nose fatal=1:nose transport0=1:nose unknown=1:nose refused=1:claro lock=1:claro ok=0:claro" ] \
  && r ok "T-fn-3 CorteDelCliente_SeReconoce ·$v" || r no "T-fn-3 CorteDelCliente_SeReconoce ·$v"
# los bordes del «no» claro: cada rechazo de Azure de la lista, y los niveles de la base a cada lado del corte
v=""
for c in AuthorizationFailed LinkedAuthorizationFailed ResourceNotFound ResourceGroupNotFound ScopeLocked BadRequest InvalidParameter Conflict Canceled; do
  if outcome_unknown 1 "ERROR: ($c) texto"; then v="$v $c:nose"; else v="$v $c:claro"; fi
done
for n in 10 11 19 20; do
  if outcome_unknown 1 "Msg 50000, Level $n, State 1, Line 1"; then v="$v L$n:nose"; else v="$v L$n:claro"; fi
done
# el rechazo al conectar (como lo dicen el cliente de ODBC y go-sqlcmd): la sentencia no llegó a mandarse
for t in "Sqlcmd: Error: Microsoft ODBC Driver 18 for SQL Server : Login failed for user 'u'." \
         "mssql: login error: Cannot open server 's' requested by the login. Client with IP address '1.2.3.4' is not allowed to access the server." \
         "Sqlcmd: Error: Microsoft ODBC Driver 18 for SQL Server : Client is not allowed to access the server." \
         "Sqlcmd: Error: Microsoft ODBC Driver 18 for SQL Server : Login timeout expired."; do
  if outcome_unknown 1 "$t"; then v="$v login:nose"; else v="$v login:claro"; fi
done
# el mismo texto después del primer renglón (una fila de datos, una reconexión) no es un rechazo al conectar
t="$(printf "usuario|evento\nana|Login failed for user 'x'.\nSqlcmd: Error: Microsoft ODBC Driver 18 for SQL Server : Communication link failure.")"
if outcome_unknown 1 "$t"; then v="$v fila:nose"; else v="$v fila:claro"; fi
[ "$v" = " AuthorizationFailed:claro LinkedAuthorizationFailed:claro ResourceNotFound:claro ResourceGroupNotFound:claro ScopeLocked:claro BadRequest:claro InvalidParameter:claro Conflict:claro Canceled:nose L10:nose L11:claro L19:claro L20:nose login:claro login:claro login:claro login:claro fila:nose" ] \
  && r ok "T-fn-3b ElNoClaro_SusBordes" || r no "T-fn-3b ElNoClaro_SusBordes ·$v"
REGISTRO="$T/reg/production.log"; APPROVED_WHERE=acme.example.com; SENT='update t set n = n + 1'
APPROVED_SHA="$(printf '%s' "$SENT" | shasum -a 256 | cut -d' ' -f1)"
APROBACION=',"aprobacion":"click-en-la-sesion","sesion":"ses-de-prueba","click":"id-1"'
( log_start sentencia; leave_run_open; printf '{"ts":"x","host":"acme.example.com","accion":"consulta"%s,"exit":143}\n' "$RUN_END" >> "$REGISTRO" )
inicio="$(head -1 "$REGISTRO" 2>/dev/null)"
case "$inicio" in
  '{"ts":"'[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9]Z'","accion":"start","host":"acme.example.com","sha256":"'"$APPROVED_SHA"'","aprobacion":"click-en-la-sesion","sesion":"ses-de-prueba","click":"id-1","run":"'[0-9]*-[0-9]*'"}') r ok "T-fn-4 RenglonDeInicio_ConLaFechaYLaHuellaDeLaMaquina" ;;
  *) r no "T-fn-4 RenglonDeInicio_ConLaFechaYLaHuellaDeLaMaquina · $inicio" ;;
esac
avisa(){ "$NODE" -e 'const sa=require(process.argv[1]);process.stdout.write(String(!!sa.unfinishedRun({registro:process.argv[2],host:"acme.example.com",sentencia:process.argv[3]})))' "$SA" "$1" "$SENT"; }
R2="$T/reg/cerrado.log"
( REGISTRO="$R2"; log_start sentencia; printf '{"ts":"x","host":"acme.example.com","accion":"consulta"%s,"exit":1}\n' "$RUN_END" >> "$REGISTRO" )
v="dudoso=$(avisa "$REGISTRO") claro=$(avisa "$R2")"
[ "$v" = "dudoso=true claro=false" ] && r ok "T-fn-5 ElVerificador_AvisaDelDudosoYNoDelClaro · $v" || r no "T-fn-5 ElVerificador_AvisaDelDudosoYNoDelClaro · $v"
: > "$T/ro.log"; chmod 444 "$T/ro.log"
a="$( (REGISTRO="$T/ro.log"; log_start sentencia; echo CORRIO) 2>/dev/null; echo "rc=$?")"
b="$( (APPROVED_SHA=""; log_start sentencia; echo CORRIO) 2>/dev/null; echo "rc=$?")"
c="$( (APPROVED_SHA="$(printf x | /usr/bin/false)"; log_start operación; echo CORRIO) 2>/dev/null; echo "rc=$?")"
v="$(printf '%s' "$a|$b|$c" | tr '\n' ' ')"
[ "$v" = "rc=2|rc=2|rc=2" ] && r ok "T-fn-6 SinRegistroOSinHuella_NoSigue" || r no "T-fn-6 SinRegistroOSinHuella_NoSigue · $v"
SH
  NODE_BIN="$(command -v node)"
  mkdir -p "$TMP/reg" "$TMP/sistema"
  for herramienta in env shasum cut head chmod mkdir dirname date grep tr sleep cat; do
    donde="$(command -v "$herramienta")" && ln -s "$donde" "$TMP/sistema/$herramienta"
  done
  casos=0
  while IFS= read -r linea; do
    case "$linea" in
      "ok "*) ok "${linea#ok }"; casos=$((casos+1)) ;;
      "no "*) no "${linea#no }"; casos=$((casos+1)) ;;
    esac
  done < <(/bin/bash "$TMP/fn.sh" "$FALSO" "$NODE_BIN" "$AQUI/scripts/production/session-approval.js" "$TMP" 2>/dev/null)
  # el guion que se cae a mitad de camino no puede pasar por verde: tienen que estar los siete casos
  [ "$casos" = 7 ] || no "T-fn-7 ElGuionDeBashCorrioEntero · contestó $casos de 7 casos"
fi

if [ -d /opt/tycon ]; then
  echo "⏭ prod-sql-interrupted: NO MEDIDO — T-int-1 a T-int-13 (la puerta entera): esta máquina tiene el freno instalado (/opt/tycon) y la puerta ignora la raíz falsa. Corrieron sólo T-fn (las funciones sueltas)."
  echo "— prod-sql-interrupted: $pasaron ok, $fallos fallos —"
  [ "$fallos" -eq 0 ]; exit $?
fi
# lo que en una casa de prueba tocaría cosas reales de la máquina
export TYCON_PRODUCTION_AUTOINSTALL=0 TYCON_GUARD_AUTO_UPDATE=0 TYCON_WORKTREE_SWEEP=0 TYCON_STUCK_PR_NOTICE=0 TYCON_OFFICE_LINK=0

# shellcheck source=lib/prod-firewall-world.sh
. "$AQUI/scripts/tests/lib/prod-firewall-world.sh"

# el mundo con una consulta entera: un `security` que da usuario y clave (el del mundo sólo da la clave), un cliente que
# anota que corrió y un verificador del click que aprueba con un id por corrida y anota la ruta del registro que recibe
mundo_consulta(){
  mundo
  cat > "$RAIZ/usr/bin/security" <<SH
#!/usr/bin/env bash
printf '%s\n' "\$*" >> "$TMP/security.log"
case "\$1" in
  find-generic-password)
    for a in "\$@"; do [ "\$a" = "-w" ] && { printf '%s\n' "$CLAVE_MARCA"; exit 0; }; done
    printf '"acct"<blob>="usuario-de-prueba"\n'; exit 0 ;;
  dump-keychain)
    printf '    entry 0:\n        authorizations (6): decrypt derive export_clear export_wrapped mac sign\n'
    printf '        applications (1):\n            0: /usr/bin/security (OK)\n                requirement: identifier "com.apple.security" and anchor apple\n'
    exit 0 ;;
esac
exit 0
SH
  chmod +x "$RAIZ/usr/bin/security"
  cat > "$TMP/aprobacion-de-la-sesion.js" <<JS
const fs = require('fs');
fs.writeFileSync('$TMP/aprobacion-registro', process.env.TYCON_PROD_LOG || '');
fs.writeFileSync('$TMP/aprobacion-args', JSON.stringify(process.argv.slice(2)));
let n = 0; try { n = Number(fs.readFileSync('$TMP/aprobacion-n', 'utf8')) || 0; } catch (_) { /* la primera */ }
fs.writeFileSync('$TMP/aprobacion-n', String(n + 1));
process.stdout.write('id-de-prueba-' + (n + 1) + '\n'); process.exit(0);
JS
  cat > "$RAIZ/opt/tycon/bin/sqlcmd" <<SH
#!/usr/bin/env bash
printf 'corrio\n' >> "$TMP/corrio.log"
echo "(1 rows affected)"
SH
  chmod +x "$RAIZ/opt/tycon/bin/sqlcmd"
  # el az del mundo, envuelto: al llamarlo para cambiar algo, anota si production.log ya tenía el «start». Borrar una
  # alerta lo contesta él (el del mundo no lo conoce y saldría 9); borrar el grupo sigue en el del mundo
  mv "$RAIZ/opt/homebrew/bin/az" "$RAIZ/opt/homebrew/bin/az-del-mundo"
  cat > "$RAIZ/opt/homebrew/bin/az" <<SH
#!/usr/bin/env bash
case "\$*" in
  *"alert delete"*|*"group delete"*)
    if grep -q '"accion":"start"' "$CASA/.claude/.tycon-pipeline/production.log" 2>/dev/null; then echo si; else echo no; fi >> "$TMP/start-al-cambiar" ;;
esac
case "\$*" in
  *"alert delete"*|*"group delete"*)
    # cómo termina el cambio (az-corte): timeout (se cuelga hasta el tope), signal (lo corta una señal), network (la conexión
    # se rompe a mitad de camino), refused (Azure contesta que no, claro)
    case "\$(cat "$TMP/az-corte" 2>/dev/null)" in
      timeout) sleep 5 ;;
      signal) kill -TERM \$\$ ;;
      network) echo "ERROR: ('Connection aborted.', ConnectionResetError(54, 'Connection reset by peer'))" >&2; exit 1 ;;
      refused) echo "ERROR: (AuthorizationFailed) The client does not have authorization to perform this action." >&2; exit 1 ;;
    esac ;;
esac
case "\$*" in *"alert delete"*) printf '%s\n' "\$*" >> "$TMP/az.log"; exit 0 ;; esac
exec "$RAIZ/opt/homebrew/bin/az-del-mundo" "\$@"
SH
  chmod +x "$RAIZ/opt/homebrew/bin/az"
  rm -f "$TMP/corrio.log" "$TMP/aprobacion-n" "$TMP/aprobacion-registro" "$TMP/aprobacion-args" "$TMP/sqlcmd-padre" "$TMP/start-al-cambiar" "$TMP/az-corte"
}
# con el registro entero (el «start» y lo que vino después), ¿el cuadro siguiente para lo mismo avisaría?
avisa_despues(){
  node -e '
const sa = require(process.argv[1]);
const a = JSON.parse(require("fs").readFileSync(process.argv[2], "utf8"));
const r = sa.unfinishedRun({ registro: process.argv[3], host: a[a.indexOf("--host") + 1], sentencia: a[a.indexOf("--") + 1] });
process.exit(r ? 0 : 1);' "$AQUI/scripts/production/session-approval.js" "$TMP/aprobacion-args" "$(REG_DEL_MUNDO)" 2>/dev/null
}
# el renglón final de la acción $1: sin «run» y con «uncertain» (la corrida queda abierta)
final_abierto(){ [ -n "$(num "$1")" ] && [ -z "$(campo "$1" run)" ] && renglon "$1" | grep '"uncertain":true' >/dev/null; }
# el «start» que anotó la puerta, solo (sin su final), ¿lo encuentra el verificador con lo que recibió para aprobar?
# Junta la huella y el lugar que escribe la puerta con los que calcula session-approval.js.
avisaria(){
  grep '"accion":"start"' "$(REG_DEL_MUNDO)" > "$TMP/solo-start.log" 2>/dev/null
  node -e '
const sa = require(process.argv[1]);
const a = JSON.parse(require("fs").readFileSync(process.argv[2], "utf8"));
const r = sa.unfinishedRun({ registro: process.argv[3], host: a[a.indexOf("--host") + 1], sentencia: a[a.indexOf("--") + 1] });
process.exit(r ? 0 : 1);' "$AQUI/scripts/production/session-approval.js" "$TMP/aprobacion-args" "$TMP/solo-start.log" 2>/dev/null
}
cambio_despues_del_start(){ [ "$(cat "$TMP/start-al-cambiar" 2>/dev/null)" = si ]; }
SES=$SES_A
SENT='update t set n = n + 1'
SHA="$(printf '%s' "$SENT" | shasum -a 256 | cut -d' ' -f1)"
REG_DEL_MUNDO(){ printf '%s' "$CASA/.claude/.tycon-pipeline/production.log"; }
renglon(){ grep -n "\"accion\":\"$1\"" "$(REG_DEL_MUNDO)" 2>/dev/null | head -1; }
num(){ renglon "$1" | cut -d: -f1; }
campo(){ renglon "$1" | sed -n "s/.*\"$2\":\"\([^\"]*\)\".*/\1/p"; }
antes(){ local a b; a="$(num "$1")"; b="$(num "$2")"; [ -n "$a" ] && [ -n "$b" ] && [ "$a" -lt "$b" ]; }

# ── T-int-1 · la puerta muere con el cliente corriendo ───────────────────────────────────────────────────────────────
mundo_consulta
cat > "$RAIZ/opt/tycon/bin/sqlcmd" <<SH
#!/usr/bin/env bash
printf 'corrio\n' >> "$TMP/corrio.log"
printf '%s\n' "\$PPID" > "$TMP/sqlcmd-padre"
exec sleep 30
SH
chmod +x "$RAIZ/opt/tycon/bin/sqlcmd"
( puerta "$PROPIO" "$SENT" > "$TMP/rc-fondo" ) &
for _ in $(seq 1 150); do [ -s "$TMP/sqlcmd-padre" ] && break; sleep 0.2; done
padre="$(cat "$TMP/sqlcmd-padre" 2>/dev/null)"
abuelo="$(ps -o ppid= -p "${padre:-0}" 2>/dev/null | tr -d ' ')"
# la puerta muere de golpe, como con la máquina que se apaga: sin trap que alcance a escribir
[ -n "$abuelo" ] && kill -9 "$abuelo" 2>/dev/null
[ -n "$padre" ] && kill -9 "$padre" 2>/dev/null
pkill -9 -f "sleep 30" 2>/dev/null
wait 2>/dev/null
if [ -s "$TMP/corrio.log" ] && [ -n "$(num start)" ] && [ "$(campo start sha256)" = "$SHA" ] && [ "$(campo start host)" = "$PROPIO" ] \
   && [ "$(campo start sesion)" = "$SES" ] && [ "$(campo start click)" = id-de-prueba-1 ] && [ -n "$(campo start run)" ] && [ -z "$(num consulta)" ]; then
  ok "T-int-1 Puerta_MuereConElCliente_DejaEmpiezaSinFinal · la sentencia corrió y el registro lo dice, sin final"
else no "T-int-1 Puerta_MuereConElCliente_DejaEmpiezaSinFinal · corrió: $(tr '\n' ' ' < "$TMP/corrio.log" 2>/dev/null) · registro: $(registro | tr '\n' ' ' | head -c 600)"; fi

# ── T-int-2 · la que termina: «empieza» antes del cliente y el final con la misma corrida ────────────────────────────
mundo_consulta
rc="$(puerta "$PROPIO" "$SENT")"
if [ "$rc" = 0 ] && [ -s "$TMP/corrio.log" ] && antes start consulta \
   && [ "$(campo start run)" = "$(campo consulta run)" ] && [ "$(campo consulta click)" = id-de-prueba-1 ] && avisaria; then
  ok "T-int-2 Puerta_Termina_EmpiezaYFinalConLaMismaCorrida"
else no "T-int-2 Puerta_Termina_EmpiezaYFinalConLaMismaCorrida · rc=$rc · $(head -c 300 "$TMP/err") · registro: $(registro | tr '\n' ' ' | head -c 600)"; fi

# ── T-int-3 · sin poder anotar «empieza», no corre ──────────────────────────────────────────────────────────────────
mundo_consulta
: > "$(REG_DEL_MUNDO)"; chmod 444 "$(REG_DEL_MUNDO)"
rc="$(puerta "$PROPIO" "$SENT")"
chmod 644 "$(REG_DEL_MUNDO)"
if [ "$rc" != 0 ] && [ ! -s "$TMP/corrio.log" ] && grep -q "no la corro" "$TMP/err"; then
  ok "T-int-3 Puerta_SinRegistro_NoCorre · sale $rc sin correr la sentencia y dice por qué"
else no "T-int-3 Puerta_SinRegistro_NoCorre · rc=$rc · corrió: $(tr '\n' ' ' < "$TMP/corrio.log" 2>/dev/null) · $(head -c 300 "$TMP/err")"; fi

# ── T-int-4 · el verificador recibe la ruta del registro ────────────────────────────────────────────────────────────
mundo_consulta
puerta "$PROPIO" "$SENT" >/dev/null
if [ "$(cat "$TMP/aprobacion-registro" 2>/dev/null)" = "$(REG_DEL_MUNDO)" ]; then
  ok "T-int-4 Puerta_PasaElRegistroAlVerificador"
else no "T-int-4 Puerta_PasaElRegistroAlVerificador · recibió «$(cat "$TMP/aprobacion-registro" 2>/dev/null)»"; fi

# ── T-int-5 · el cambio de Azure ────────────────────────────────────────────────────────────────────────────────────
mundo_consulta
rc="$(puerta --azure monitor metrics alert delete -n alerta-x -g rg-acme)"
if [ "$rc" = 0 ] && antes start azure && grep -q "monitor metrics alert delete" "$TMP/az.log" && cambio_despues_del_start \
   && [ "$(campo start run)" = "$(campo azure run)" ] && [ "$(campo start host)" = azure ] && avisaria; then
  ok "T-int-5 Puerta_CambioDeAzure_EmpiezaYFinal"
else no "T-int-5 Puerta_CambioDeAzure_EmpiezaYFinal · rc=$rc · $(head -c 300 "$TMP/err") · registro: $(registro | tr '\n' ' ' | head -c 600)"; fi

# ── T-int-6 · borrar un grupo ───────────────────────────────────────────────────────────────────────────────────────
mundo_consulta; rm -rf "$TMP/fake-groups"; mkdir -p "$TMP/fake-groups/sub-1/acme-prueba-rg"
printf '%s\n' "$STAGING" > "$TMP/fake-groups/sub-1/acme-prueba-rg/servers"; printf 'Microsoft.Sql/servers\n' > "$TMP/fake-groups/sub-1/acme-prueba-rg/types"
rc="$(puerta --delete-group acme-prueba-rg)"
if [ "$rc" = 0 ] && antes start borrar-grupo && cambio_despues_del_start && [ "$(campo start run)" = "$(campo borrar-grupo run)" ] \
   && [ "$(campo start host)" = acme-prueba-rg ] && avisaria; then
  ok "T-int-6 Puerta_BorrarGrupo_EmpiezaYFinal"
else no "T-int-6 Puerta_BorrarGrupo_EmpiezaYFinal · rc=$rc · $(head -c 300 "$TMP/err") · registro: $(registro | tr '\n' ' ' | head -c 600)"; fi

# ── T-int-7 · una lectura de Azure no anota «empieza» ───────────────────────────────────────────────────────────────
mundo_consulta
puerta --azure monitor metrics alert list -g rg-acme >/dev/null
if [ -n "$(num azure-lectura)" ] && [ -z "$(num start)" ]; then
  ok "T-int-7 Puerta_LecturaDeAzure_SinEmpieza"
else no "T-int-7 Puerta_LecturaDeAzure_SinEmpieza · registro: $(registro | tr '\n' ' ' | head -c 400)"; fi

# ── T-int-8 a T-int-12 · el «no sé si quedó» deja la corrida abierta; un «no» claro la cierra ─────────────────────────
# Una sola regla (outcome_unknown): cada vez que la puerta dice «no sé», el final no lleva la corrida y el cuadro siguiente
# para lo mismo avisa. Un error claro (Azure o la base contestaron que no) cierra la corrida y no deja aviso.
# El mundo se arma en esta consola y sólo la puerta corre dentro de $(…): armado ahí adentro, la casa nueva se perdería
azure_con_corte(){ # $1 = forma del corte
  mundo_consulta; printf '%s' "$1" > "$TMP/az-corte"
}
azure_cambio(){ AZ_TOPE=2 puerta --azure monitor metrics alert delete -n alerta-x -g rg-acme; }
for forma in timeout signal network; do
  azure_con_corte "$forma"; rc="$(azure_cambio)"
  if [ "$rc" != 0 ] && grep -q "no sé si el cambio quedó" "$TMP/out" && final_abierto azure && avisa_despues; then
    ok "T-int-8 Puerta_CambioDeAzure_NoSe_${forma}_DejaLaCorridaAbierta"
  else no "T-int-8 Puerta_CambioDeAzure_NoSe_${forma}_DejaLaCorridaAbierta · rc=$rc · $(head -c 200 "$TMP/out") · registro: $(registro | tr '\n' ' ' | head -c 500)"; fi
done

azure_con_corte refused; rc="$(azure_cambio)"
if [ "$rc" = 1 ] && ! grep -q "no sé" "$TMP/out" && [ "$(campo start run)" = "$(campo azure run)" ] && ! avisa_despues; then
  ok "T-int-9 Puerta_CambioDeAzure_NoClaro_CierraSinAviso"
else no "T-int-9 Puerta_CambioDeAzure_NoClaro_CierraSinAviso · rc=$rc · $(head -c 200 "$TMP/out") · registro: $(registro | tr '\n' ' ' | head -c 500)"; fi

grupo_con_corte(){ # $1 = forma del corte
  mundo_consulta; printf '%s' "$1" > "$TMP/az-corte"
  rm -rf "$TMP/fake-groups"; mkdir -p "$TMP/fake-groups/sub-1/acme-prueba-rg"
  printf '%s\n' "$STAGING" > "$TMP/fake-groups/sub-1/acme-prueba-rg/servers"; printf 'Microsoft.Sql/servers\n' > "$TMP/fake-groups/sub-1/acme-prueba-rg/types"
}
grupo_borrado(){ AZ_TOPE=2 puerta --delete-group acme-prueba-rg; }
for forma in timeout signal network; do
  grupo_con_corte "$forma"; rc="$(grupo_borrado)"
  if [ "$rc" = 2 ] && grep -q "no sé si el pedido salió" "$TMP/err" && final_abierto borrar-grupo && avisa_despues; then
    ok "T-int-10 Puerta_BorrarGrupo_NoSe_${forma}_DejaLaCorridaAbierta"
  else no "T-int-10 Puerta_BorrarGrupo_NoSe_${forma}_DejaLaCorridaAbierta · rc=$rc · $(head -c 200 "$TMP/err") · registro: $(registro | tr '\n' ' ' | head -c 500)"; fi
done

grupo_con_corte refused; rc="$(grupo_borrado)"
if [ "$rc" = 2 ] && ! grep -q "no sé" "$TMP/err" && [ "$(campo start run)" = "$(campo borrar-grupo run)" ] && ! avisa_despues; then
  ok "T-int-11 Puerta_BorrarGrupo_NoClaro_CierraSinAviso"
else no "T-int-11 Puerta_BorrarGrupo_NoClaro_CierraSinAviso · rc=$rc · $(head -c 200 "$TMP/err") · registro: $(registro | tr '\n' ' ' | head -c 500)"; fi

consulta_que_termina(){ # $1 = forma (signal | network | refused)
  mundo_consulta
  case "$1" in
    signal) printf '#!/usr/bin/env bash\nprintf "corrio\\n" >> "%s/corrio.log"\nkill -TERM $$\n' "$TMP" ;;
    network) printf '#!/usr/bin/env bash\nprintf "corrio\\n" >> "%s/corrio.log"\necho "Sqlcmd: Error: Microsoft ODBC Driver 18 for SQL Server : Communication link failure."\nexit 1\n' "$TMP" ;;
    refused) printf '#!/usr/bin/env bash\nprintf "corrio\\n" >> "%s/corrio.log"\necho "Msg 208, Level 16, State 1, Server acme, Line 1"\necho "Invalid object name '"'"'t'"'"'."\nexit 1\n' "$TMP" ;;
  esac > "$RAIZ/opt/tycon/bin/sqlcmd"
  chmod +x "$RAIZ/opt/tycon/bin/sqlcmd"
}
for forma in signal network; do
  consulta_que_termina "$forma"; rc="$(puerta "$PROPIO" "$SENT")"
  if [ "$rc" != 0 ] && grep -q "no sé si la sentencia corrió" "$TMP/out" && final_abierto consulta && avisa_despues; then
    ok "T-int-12 Puerta_Consulta_NoSe_${forma}_DejaLaCorridaAbierta"
  else no "T-int-12 Puerta_Consulta_NoSe_${forma}_DejaLaCorridaAbierta · rc=$rc · $(head -c 200 "$TMP/out") · registro: $(registro | tr '\n' ' ' | head -c 500)"; fi
done
consulta_que_termina refused; rc="$(puerta "$PROPIO" "$SENT")"
if [ "$rc" = 1 ] && ! grep -q "no sé" "$TMP/out" && [ "$(campo start run)" = "$(campo consulta run)" ] && ! avisa_despues; then
  ok "T-int-13 Puerta_Consulta_NoClaro_CierraSinAviso"
else no "T-int-13 Puerta_Consulta_NoClaro_CierraSinAviso · rc=$rc · $(head -c 200 "$TMP/out") · registro: $(registro | tr '\n' ' ' | head -c 500)"; fi

echo "— prod-sql-interrupted: $pasaron ok, $fallos fallos —"
[ "$fallos" -eq 0 ]
