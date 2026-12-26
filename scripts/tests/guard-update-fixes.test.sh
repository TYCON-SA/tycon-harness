#!/usr/bin/env bash
# guard-update-fixes.test.sh — la actualización del freno de producción: el candado, el corte en el medio y la falla
# repetida (el modelo: docs/signature-model/GuardUpdate.tla).
#
# Qué cuida:
#   F1 — un candado de un arranque anterior de la máquina (o de hace más de una hora) no frena la actualización aunque su
#        número de proceso lo tenga hoy otro proceso: se libera y se dice. El aviso de arranque tampoco lo cuenta como
#        «se está actualizando, no hace falta nada».
#   F2 — un solo candado, del sistema, para la actualización sola y la con contraseña: con otra corriendo, la sola sale
#        sin anotar nada y la con contraseña espera diciendo qué espera; un candado que no se puede tomar por un error
#        (no porque esté ocupado) no instala y lo anota.
#   F3 — un corte (KILL) en el medio de la instalación, con un hijo de fondo vivo: el candado queda libre; las piezas ya
#        copiadas están en la lista de lo que se estaba instalando, así que con una versión más nueva bajada el aviso las
#        cuenta como viejas (no como cambiadas a mano) y la próxima actualización termina. Una pieza cambiada de verdad, o
#        una lista ajena, sigue en rojo.
#   F4 — una falla igual a una de antes de la última actualización buena se vuelve a anotar (si no, el gancho de arranque
#        la relanza en cada sesión); dos iguales seguidas, no.
#   F6 — con esta versión instalada con contraseña, una siguiente que cambia sólo una biblioteca del freno se instala
#        sola, sin pedir la contraseña.
#   F5 — el paso desde el instalador que está hoy en las Mac (blob 31a25d00 de install-guard.sh) al de esta versión: sin
#        contraseña no se instala y lo dice; con contraseña, sí, también después de un corte en el medio. Sin ese blob en
#        el clon (una copia sin historia), se dice «no medido».
#
# 🔴 Nada acá toca el sistema de verdad: raíz de sistema falsa (TYCON_PROD_ROOT), HOME falso y «GitHub» de juguete
#    (scripts/tests/fixtures/toy-release-server.js), como update-guard.test.sh.
#
# casa-de-prueba: el instalador y el guion leen la versión bajada de HOME (~/.tycon/harness), como en sudo; esa casa es
#   una carpeta de la carpeta temporal de la prueba, y la suite entera corre además con fake_home_create.
# stable-data: las fechas del candado se fijan con touch -t, relativas a ahora (lo que se mide es «antes del arranque» y
#   «hace más de una hora»).
# reloj: F2c mide que la instalación con contraseña esperó de verdad a que otro proceso soltara el candado.
#
# Correr: bash scripts/tests/guard-update-fixes.test.sh < /dev/null
set -uo pipefail
AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
INSTALADOR="$AQUI/scripts/production/install-guard.sh"
AVISO="$AQUI/scripts/hooks/guard-update-notice.js"
PRODUCCION="$AQUI/scripts/hooks/production-notice.js"
VIEJO_BLOB=31a25d009cb418d25f65033d2894be00924c064a
. "$AQUI/scripts/tests/lib/native-path.sh"
TMP="$(native_path "$(mktemp -d)")"
SRV_PID=""; SOST=""; HIJO=""
trap '[ -n "$SOST" ] && kill "$SOST" 2>/dev/null; [ -n "$HIJO" ] && kill "$HIJO" 2>/dev/null; [ -n "$SRV_PID" ] && { kill "$SRV_PID" 2>/dev/null; wait "$SRV_PID" 2>/dev/null; }; rm -rf "$TMP"' EXIT
source "$AQUI/scripts/tests/lib/fake-home.sh"
fake_home_create "$TMP/home-suite"
fallos=0; pasaron=0
ok(){ echo "✅ guard-update-fixes: $1"; pasaron=$((pasaron+1)); }
no(){ echo "❌ guard-update-fixes: $1"; fallos=$((fallos+1)); }

mkdir -p "$TMP/bin"
printf '#!/usr/bin/env bash\necho "doble de sqlcmd"; exit 0\n' > "$TMP/bin/sqlcmd"; chmod +x "$TMP/bin/sqlcmd"
TEST_PATH="$(bash_path "$TMP")/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
modo(){ stat -c '%a' "$1" 2>/dev/null || stat -f '%Lp' "$1" 2>/dev/null; }

# ── la versión bajada: un repo que sirve el «GitHub» de juguete y una ~/.tycon/harness con su manifiesto ────────────────
CASA="$TMP/casa"; ARNES="$CASA/.tycon/harness"; ESTADO="$CASA/.tycon/state/harness-state.json"
SRC="$TMP/src"; BARE="$TMP/bare.git"; SRV="$TMP/srv"
mkdir -p "$CASA/.tycon/state" "$SRC" "$SRV"
ARCHIVOS_ARNES="$(sed -n '/^ARCHIVOS=(/,/^)/p' "$INSTALADOR" | grep '^  scripts/' | tr -d ' ')"
for f in $ARCHIVOS_ARNES scripts/production/install-guard.sh scripts/production/update-guard.sh scripts/production/origin-moves.json scripts/production/sudoers.tycon-guard.template; do
  [ -f "$AQUI/$f" ] || continue
  mkdir -p "$SRC/$(dirname "$f")"; cp "$AQUI/$f" "$SRC/$f"
done
# F5: la versión 1 trae el instalador de hoy de las Mac, si el clon lo tiene
VIEJO=""
if git -C "$AQUI" cat-file -e "$VIEJO_BLOB" 2>/dev/null; then
  VIEJO="$TMP/viejo"; mkdir -p "$VIEJO"
  git -C "$AQUI" cat-file -p "$VIEJO_BLOB" > "$VIEJO/install-guard.sh"
  cp "$AQUI/scripts/production/origin-moves.json" "$VIEJO/"
  cp "$VIEJO/install-guard.sh" "$SRC/scripts/production/install-guard.sh"
fi
G(){ GIT_AUTHOR_DATE="2026-10-22T10:00:00Z" GIT_COMMITTER_DATE="2026-10-22T10:00:00Z" git -C "$SRC" -c maintenance.auto=false -c user.name=Lab -c user.email=lab@example.com "$@"; }
G init -q -b main >/dev/null 2>&1; G add -A >/dev/null; G commit -q -m "versión 1" >/dev/null
git clone -q --bare "$SRC" "$BARE"
printf '{ "auth": "none" }\n' > "$SRV/control.json"
node "$AQUI/scripts/tests/fixtures/toy-release-server.js" --repo "$BARE" --org lab-org --name arnes-lab --git "$(command -v git)" --control "$SRV/control.json" --log "$SRV/requests.log" --port-file "$SRV/ports.env" &
SRV_PID=$!
for i in $(seq 1 100); do [ -f "$SRV/ports.env" ] && break; sleep 0.1; done
API="$(sed -n 's/^API=//p' "$SRV/ports.env" 2>/dev/null)"
[ -n "$API" ] || no "el servidor de versiones de juguete no arrancó"

bajar(){ # $1 = commit (por defecto la punta)
  local c="${1:-$(G rev-parse HEAD)}" t perfil=""
  [ -f "$ARNES/team-profile.json" ] && perfil="$(cat "$ARNES/team-profile.json")"
  rm -rf "$ARNES"; mkdir -p "$ARNES"
  git -C "$SRC" archive "$c" | tar -x -C "$ARNES"
  t="$(G rev-parse "$c^{tree}")"
  G ls-tree -r "$c" | python3 -c '
import sys, json
files = []
for line in sys.stdin:
    meta, path = line.rstrip("\n").split("\t"); mode, typ, sha = meta.split()
    files.append({"mode": mode, "path": path, "blob": sha})
json.dump({"schema": 1, "version": sys.argv[4], "ref": "main", "commit": sys.argv[2], "tree": sys.argv[3], "files": files}, open(sys.argv[1], "w"), indent=1)' "$ARNES/.tycon-release.json" "$c" "$t" "2026.10.22.$(G rev-list --count "$c")"
  printf '{ "schema": 1, "mode": "managed", "source": "public", "tree": "%s", "sources": [ { "name": "harness", "kind": "release", "url": "https://github.com/lab-org/arnes-lab", "repo": "lab-org/arnes-lab", "ref": "main", "commit": "%s", "tree": "%s", "version": "x" } ], "channel": "latest", "version": { "number": "x" }, "managed": [] }\n' "$ARNES" "$c" "$t" > "$ESTADO"
  [ -n "$perfil" ] && printf '%s\n' "$perfil" > "$ARNES/team-profile.json"
  return 0
}
perfil_auto(){ printf '{ "ado": { "org": "https://dev.azure.com/lab-org" }, "guard": { "update": "auto" } }\n' > "$ARNES/team-profile.json"; }
publicar(){ # una versión nueva que cambia el freno
  printf '\n// versión nueva %s\n' "$RANDOM" >> "$SRC/scripts/hooks/prod-access-guard.js"
  G add -A >/dev/null; G commit -q -m "versión nueva" >/dev/null; git -C "$SRC" push -q "$BARE" main 2>/dev/null
}
SYS="$TMP/sys"; SETUP="$SYS/opt/tycon/setup"; PROD="$SYS/opt/tycon/production"
LOG="$PROD/update-log.jsonl"; FLOCK="$PROD/update.flock"; CANDADO="$PROD/update.lock"
HOOK="$SYS/opt/tycon/hooks/prod-access-guard.js"
inst_con(){ # $1 = instalador, $2 = PATH de pruebas; $@ = opciones. La instalación con contraseña, sobre la raíz falsa
  local ins="$1" tp="$2"; shift 2
  mkdir -p "$SYS/Library/Application Support/ClaudeCode" "$SYS/opt" "$SYS/etc/sudoers.d"
  TYCON_PROD_TEST_PATH="$tp" TYCON_PROD_NODE_LOCAL=1 TYCON_PROD_ROOT="$SYS" TYCON_PROD_HARNESS="$ARNES" TYCON_PROD_STATE="$ESTADO" \
    TYCON_RELEASE_API="$API" TYCON_PROD_ACCEPT_ORIGIN=1 HOME="$CASA" bash "$ins" --no-sudo "$@" >"$TMP/inst.out" 2>&1
}
inst(){ inst_con "$INSTALADOR" "$TEST_PATH" "$@"; }
upd(){ # el guion, como lo correría sudo
  TYCON_PROD_TEST_PATH="$TEST_PATH" TYCON_PROD_NODE_LOCAL=1 TYCON_PROD_ROOT="$SYS" TYCON_PROD_HARNESS="$ARNES" TYCON_PROD_STATE="$ESTADO" \
    TYCON_RELEASE_API="$API" HOME="$CASA" bash "$SETUP/update-guard.sh" >"$TMP/upd.out" 2>&1
}
dice(){ grep -q -- "$1" "$TMP/upd.out"; }
salida(){ tr '\n' ' ' < "$1" | cut -c1-400; }
lineas(){ if [ -f "$LOG" ]; then wc -l < "$LOG" | tr -d ' '; else echo 0; fi; }
mismo(){ cmp -s "$ARNES/scripts/hooks/prod-access-guard.js" "$HOOK"; }
# ¿el candado del sistema está libre? (lo toma un instante, sin esperar)
libre(){ python3 -c 'import fcntl, os, sys
fd = os.open(sys.argv[1], os.O_RDONLY)
try: fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
except BlockingIOError: sys.exit(1)' "$FLOCK"; }
# otro proceso tiene el candado $1 segundos (como lo tendría otra actualización)
sostener(){
  rm -f "$TMP/tomado"
  python3 -c 'import fcntl, os, sys, time
fd = os.open(sys.argv[1], os.O_RDONLY); fcntl.flock(fd, fcntl.LOCK_EX)
open(sys.argv[3], "w").close(); time.sleep(float(sys.argv[2]))' "$FLOCK" "$1" "$TMP/tomado" &
  SOST=$!
  for i in $(seq 1 100); do [ -f "$TMP/tomado" ] && break; sleep 0.1; done
}
soltar(){ [ -n "$SOST" ] && { kill "$SOST" 2>/dev/null; wait "$SOST" 2>/dev/null; }; SOST=""; }
# un node que, al preguntarle los lugares de la persona (escribir_lugares: después de copiar el freno y las bibliotecas
# y antes de la constancia), deja un hijo de fondo vivo y se queda esperando: ahí la prueba corta la instalación
REAL_NODE="$(command -v node)"
mkdir -p "$TMP/nodo-corte"
cat > "$TMP/nodo-corte/node" <<EOF
#!/bin/bash
case "\$*" in *"config_file: T.configFile"*)
  /bin/sleep 120 </dev/null >/dev/null 2>&1 &
  echo \$! > "$TMP/hijo.pid"; echo \$\$ > "$TMP/nodo.pid"; : > "$TMP/en-lugares"; exec /bin/sleep 60 ;;
esac
exec "$REAL_NODE" "\$@"
EOF
chmod +x "$TMP/nodo-corte/node"
TEST_PATH_CORTE="$(bash_path "$TMP")/nodo-corte:$TEST_PATH"
# una instalación con contraseña cortada con KILL en el medio, con el hijo de fondo vivo; $1 = instalador
cortar_instalacion(){
  rm -f "$TMP/en-lugares" "$TMP/hijo.pid" "$TMP/nodo.pid"
  mkdir -p "$SYS/Library/Application Support/ClaudeCode" "$SYS/opt" "$SYS/etc/sudoers.d"
  TYCON_PROD_TEST_PATH="$TEST_PATH_CORTE" TYCON_PROD_NODE_LOCAL=1 TYCON_PROD_ROOT="$SYS" TYCON_PROD_HARNESS="$ARNES" TYCON_PROD_STATE="$ESTADO" \
    TYCON_RELEASE_API="$API" TYCON_PROD_ACCEPT_ORIGIN=1 HOME="$CASA" bash "$1" --no-sudo >"$TMP/inst.out" 2>&1 &
  local ipid=$!
  for i in $(seq 1 600); do [ -f "$TMP/en-lugares" ] && break; kill -0 "$ipid" 2>/dev/null || break; sleep 0.1; done
  # se corta el instalador solo, con KILL (su trampa de salida no corre), como lo cortaría apagar la Mac
  kill -KILL "$ipid" 2>/dev/null; wait "$ipid" 2>/dev/null
  HIJO="$(cat "$TMP/hijo.pid" 2>/dev/null)"
  [ -f "$TMP/en-lugares" ] || return 1
  # el node que esperaba ya no tiene a quién contestar (su hijo de fondo sigue vivo: lo mira la prueba)
  kill "$(cat "$TMP/nodo.pid" 2>/dev/null)" 2>/dev/null
  return 0
}

bajar; perfil_auto

# ── F5a · la primera instalación, con el instalador de hoy de las Mac si está ────────────────────────────────────────
if [ -n "$VIEJO" ]; then
  if inst_con "$VIEJO/install-guard.sh" "$TEST_PATH" --allow-auto-update; then ok "F5a · el instalador de hoy (31a25d00) instala el freno con el permiso de actualizarse solo"
  else no "F5a · el instalador de hoy no instaló: $(salida "$TMP/inst.out")"; fi
  # la versión 2 trae el instalador nuevo (y un freno nuevo)
  cp "$INSTALADOR" "$SRC/scripts/production/install-guard.sh"; publicar; bajar
  F_ANTES="$(cat "$HOOK" | shasum)"
  if ! upd && dice "install-guard.sh" && [ "$(cat "$HOOK" | shasum)" = "$F_ANTES" ]; then ok "F5b · sin contraseña, el paso al instalador nuevo no se instala y lo dice"
  else no "F5b · sin contraseña: $(salida "$TMP/upd.out")"; fi
  if cortar_instalacion "$INSTALADOR" && libre; then ok "F5c · con contraseña, un corte en el medio del paso al instalador nuevo deja el candado libre"
  else no "F5c · el corte del paso al instalador nuevo: $(salida "$TMP/inst.out")"; fi
  [ -n "$HIJO" ] && kill "$HIJO" 2>/dev/null; HIJO=""
  if inst && mismo && cmp -s "$INSTALADOR" "$SETUP/install-guard.sh" && [ ! -e "$PROD/installed-files.pending.json" ]; then
    ok "F5d · con contraseña, después del corte, el paso al instalador nuevo termina (freno y copia de root al día)"
  else no "F5d · después del corte: $(salida "$TMP/inst.out")"; fi
else
  echo "ℹ️  guard-update-fixes: F5 · no medido: el clon no trae el blob $VIEJO_BLOB del instalador de hoy (una copia sin historia)"
  inst --allow-auto-update || no "la instalación inicial falló: $(salida "$TMP/inst.out")"
fi
# la primera instalación no lo toma (no hay con quién cruzarse); la siguiente, sí
upd >/dev/null 2>&1 || true
if [ -f "$FLOCK" ] && [ "$(modo "$FLOCK")" = 600 ]; then ok "F2a · el candado del sistema queda en production/update.flock, legible sólo por su dueño (600)"
else no "F2a · falta el candado o no es 600: $(ls -l "$PROD" 2>&1 | tr '\n' ' ')"; fi

# ── F1 · un candado de un arranque anterior, con su número tomado hoy por otro proceso ─────────────────────────────
publicar; bajar
sleep 300 </dev/null >/dev/null 2>&1 & VIVO=$!
mkdir -p "$CANDADO"; printf '%s\n' "$VIVO" > "$CANDADO/pid"; touch -t 202001010000 "$CANDADO/pid" "$CANDADO"
if upd && dice "liberado" && mismo && [ ! -e "$CANDADO" ]; then ok "F1a · un candado de antes del arranque, con su número vivo en otro proceso, se libera, se dice, y la actualización sigue"
else no "F1a · con el candado viejo: $(salida "$TMP/upd.out")"; fi
mkdir -p "$CANDADO"; printf '%s\n' "$VIVO" > "$CANDADO/pid"
hace(){ date -v-"$1"M +%Y%m%d%H%M 2>/dev/null || date -d "-$1 min" +%Y%m%d%H%M; }
viva(){ node -e 'const a = require(process.argv[1]); const u = process.argv[3] === "-" ? undefined : Number(process.argv[3]);
process.stdout.write(String(a.actualizacionViva(process.argv[2], Date.now(), u)))' "$AVISO" "$PROD" "$1"; }
r1="$(viva -)"; touch -t "$(hace 120)" "$CANDADO/pid"; r2="$(viva -)"
touch -t "$(hace 2)" "$CANDADO/pid"; r3="$(viva 30)"
printf '999999\n' > "$CANDADO/pid"; r4="$(viva -)"
if [ "$r1/$r2/$r3/$r4" = "true/false/false/false" ]; then ok "F1b · el aviso cuenta una actualización viva sólo con su proceso vivo, de este arranque y de menos de una hora"
else no "F1b · vivo/2 h/antes del arranque/muerto: $r1/$r2/$r3/$r4 (esperaba true/false/false/false)"; fi
printf '%s\n' "$VIVO" > "$CANDADO/pid"; touch -t "$(hace 120)" "$CANDADO/pid"
mkdir -p "$TMP/logs-vacio"
caso="$(node -e 'const a = require(process.argv[1]); process.stdout.write(a.atraso({ prod: process.argv[2], arnes: process.argv[3], logDir: process.argv[4] }).caso)' "$AVISO" "$PROD" "$ARNES" "$TMP/logs-vacio")"
if [ "$caso" != actualizando ]; then ok "F1c · con un candado viejo el aviso no dice «se está actualizando, no hace falta nada» (dice: $caso)"
else no "F1c · con un candado viejo el aviso dijo que se está actualizando"; fi
kill "$VIVO" 2>/dev/null; rm -rf "$CANDADO"
# de este arranque y de hace un rato: un número vivo de otro programa no es un instalador de antes; uno de bash sí, y
# uno que todavía no escribió su número también
publicar; bajar
sleep 300 </dev/null >/dev/null 2>&1 & VIVO=$!
mkdir -p "$CANDADO"; printf '%s\n' "$VIVO" > "$CANDADO/pid"
if upd && dice "liberado" && mismo; then d1=ok; else d1="$(salida "$TMP/upd.out")"; fi
kill "$VIVO" 2>/dev/null
publicar; bajar; n0="$(lineas)"
bash -c 'sleep 300; :' </dev/null >/dev/null 2>&1 & VIVO=$!
mkdir -p "$CANDADO"; printf '%s\n' "$VIVO" > "$CANDADO/pid"
if ! upd && dice "ya hay una actualización corriendo (proceso ${VIVO})" && ! mismo && [ "$(lineas)" = "$n0" ]; then d2=ok; else d2="$(salida "$TMP/upd.out")"; fi
pkill -P "$VIVO" 2>/dev/null; kill "$VIVO" 2>/dev/null; rm -f "$CANDADO/pid"
if ! upd && dice "ya hay una actualización corriendo (proceso ?)" && ! mismo && [ "$(lineas)" = "$n0" ]; then d3=ok; else d3="$(salida "$TMP/upd.out")"; fi
if [ "$d1/$d2/$d3" = "ok/ok/ok" ]; then ok "F1d · un instalador de antes cuenta vivo sólo si su número es de bash o todavía no lo escribió; otro programa con ese número no traba"
else no "F1d · otro programa: $d1 · bash: $d2 · sin número: $d3"; fi
rm -rf "$CANDADO"; upd || no "después de F1d la actualización no terminó: $(salida "$TMP/upd.out")"

# ── F2 · un solo candado para las dos ───────────────────────────────────────────────────────────────────────────
publicar; bajar
n0="$(lineas)"; sostener 60
if ! upd && dice "ya hay una actualización del freno corriendo" && ! mismo && [ "$(lineas)" = "$n0" ]; then ok "F2b · con el candado tomado, la sola sale sin instalar y sin anotar una falla"
else no "F2b · la sola con el candado tomado: $(salida "$TMP/upd.out")"; fi
soltar; sostener 4; t0="$(date +%s)"
if inst && grep -q "espero a que termine" "$TMP/inst.out" && [ $(( $(date +%s) - t0 )) -ge 3 ] && mismo; then ok "F2c · con el candado tomado, la con contraseña dice qué espera, espera y después instala"
else no "F2c · la con contraseña con el candado tomado: $(salida "$TMP/inst.out")"; fi
soltar
# el mensaje de cuando no se libera, y «ocupado» separado de «no se pudo»: la función del instalador, sobre candados de juguete
PROBAR="$(awk '/^probar_candado\(\)\{/{f=1} f{print} f&&/^}$/{exit}' "$INSTALADOR")"
if [ -n "$PROBAR" ]; then
  eval "$PROBAR"
  sostener 30
  exec 9<"$FLOCK"; probar_candado 1; ocupado=$?; exec 9<&-
  soltar
  ( exec 9<&-; probar_candado 0 ) 2>/dev/null; roto=$?
  if [ "$ocupado" = 3 ] && [ "$roto" != 0 ] && [ "$roto" != 3 ] && grep -q 'sigue corriendo: no instalo encima. Esperá a que termine y volvé a correr este mismo comando' "$INSTALADOR"; then
    ok "F2d · ocupado después de esperar sale 3 (y el instalador dice cómo seguir); sin poder tomarlo es otra salida"
  else no "F2d · ocupado=$ocupado, sin descriptor=$roto"; fi
else no "F2d · no encontré probar_candado en el instalador"; fi
publicar; bajar
mv "$FLOCK" "$TMP/flock.bak"; mkdir "$FLOCK"
n0="$(lineas)"
if ! upd && ! mismo && [ "$(lineas)" -gt "$n0" ] && tail -1 "$LOG" | grep "candado" >/dev/null; then ok "F2e · un candado que no se puede tomar por un error no instala y queda anotado"
else no "F2e · con el candado roto: $(salida "$TMP/upd.out") — $(tail -1 "$LOG" 2>&1)"; fi
rmdir "$FLOCK"; mv "$TMP/flock.bak" "$FLOCK"
upd || no "después de F2 la actualización no terminó: $(salida "$TMP/upd.out")"
# con un candado del arnés plantado (de un proceso vivo), la sola espera al arnés SIN el candado del freno. La con
# contraseña también espera al arnés (lee su carpeta, como antes), pero no a la sola: no dice «hay otra actualización del
# freno corriendo», sale por el arnés diciendo cómo seguir, y con el arnés libre instala
publicar; bajar
ARNES_LOCK="$(dirname "$ESTADO")/harness/harness.lock"
sleep 300 </dev/null >/dev/null 2>&1 & ARNES_VIVO=$!
mkdir -p "$ARNES_LOCK"; printf '%s\n' "$ARNES_VIVO" > "$ARNES_LOCK/pid"
n0="$(lineas)"
upd & UPD_FONDO=$!
for _ in 1 2 3 4 5 6 7 8 9 10; do grep 'el arnés se está actualizando' "$TMP/upd.out" >/dev/null 2>&1 && break; sleep 1; done
t0="$(date +%s)"
if grep 'el arnés se está actualizando' "$TMP/upd.out" >/dev/null 2>&1 && ! TYCON_GUARD_UPDATE_WAIT_S=4 inst \
   && grep 'espero a que termine antes de leer su carpeta' "$TMP/inst.out" >/dev/null && grep 'volvé a correr esto' "$TMP/inst.out" >/dev/null \
   && ! grep 'hay otra actualización del freno corriendo' "$TMP/inst.out" >/dev/null && [ $(( $(date +%s) - t0 )) -lt 120 ]; then f2f=ok
else f2f="con el arnés ocupado: $(salida "$TMP/inst.out") — sola: $(salida "$TMP/upd.out")"; fi
kill "$ARNES_VIVO" 2>/dev/null; rm -rf "$ARNES_LOCK"
if [ "$f2f" = ok ] && inst && mismo; then ok "F2f · con la sola esperando al arnés, la con contraseña no la espera: dice apenas empieza que espera al arnés, sale diciendo cómo seguir, y libre instala"
else no "F2f · ${f2f} — libre: $(salida "$TMP/inst.out")"; fi
# la sola, con el arnés libre, siguió: instaló, encontró lo mismo, o vio el candado y salió; nunca anotó una falla
wait "$UPD_FONDO" 2>/dev/null
fallas="$(tail -n +"$((n0 + 1))" "$LOG" 2>/dev/null | grep -v '"to_version"' || true)"
if [ -z "$fallas" ]; then ok "F2f · la sola que esperaba al arnés sigue cuando se libera, sin anotar una falla"
else no "F2f · la sola anotó una falla: $(salida "$TMP/upd.out") — $fallas"; fi

# ── F3 · un corte en el medio, con un hijo de fondo vivo ───────────────────────────────────────────────────────────
publicar; bajar
CONSTANCIA="$PROD/installed-files.json"; PEND="$PROD/installed-files.pending.json"
cp "$CONSTANCIA" "$TMP/constancia.antes"
if cortar_instalacion "$INSTALADOR" && [ -n "$HIJO" ] && kill -0 "$HIJO" 2>/dev/null && libre; then
  ok "F3a · cortado con KILL en el medio y con un hijo de fondo vivo, el candado queda libre"
else no "F3a · el corte: hijo=${HIJO:-ninguno} — $(salida "$TMP/inst.out")"; fi
[ -n "$HIJO" ] && kill "$HIJO" 2>/dev/null; HIJO=""
if mismo && cmp -s "$CONSTANCIA" "$TMP/constancia.antes" && [ -f "$PEND" ] && [ "$(modo "$PEND")" = 644 ]; then
  ok "F3b · después del corte: el freno nuevo copiado, la constancia de antes y la lista de lo que se estaba instalando (644)"
else no "F3b · después del corte: $(ls -l "$PROD" 2>&1 | tr '\n' ' ')"; fi
publicar; bajar
juzgar(){ # $1 = la pieza, $2 = la lista → el juicio con la lista y sin ella
  node -e 'const n = require(process.argv[1]); const [pieza, man, cons, pend] = process.argv.slice(2);
const corre = n.blobsDe(man), dejado = n.blobsDe(cons), ruta = "scripts/hooks/prod-access-guard.js";
process.stdout.write(n.estadoContraVersionBajada(pieza, ruta, corre, dejado, undefined, n.pendienteDe(pend, cons)) + " " + n.estadoContraVersionBajada(pieza, ruta, corre, dejado, undefined, null))' \
    "$PRODUCCION" "$1" "$ARNES/.tycon-release.json" "$CONSTANCIA" "$2"
}
j="$(juzgar "$HOOK" "$PEND")"
if [ "$j" = "vieja alterada" ]; then ok "F3c · con una versión más nueva bajada, la pieza a medio instalar es «vieja», no «cambiada» (sin la lista sería cambiada)"
else no "F3c · el juicio de la pieza a medio instalar: «${j}» (esperaba «vieja alterada»)"; fi
cp "$HOOK" "$TMP/retocado.js"; printf '\n// retocado a mano\n' >> "$TMP/retocado.js"
j="$(juzgar "$TMP/retocado.js" "$PEND")"
cp "$PEND" "$TMP/ajena.json"; chmod 666 "$TMP/ajena.json"
j2="$(juzgar "$HOOK" "$TMP/ajena.json")"
printf '{ roto' > "$TMP/rota.json"
j3="$(juzgar "$HOOK" "$TMP/rota.json")"
if [ "$j" = "alterada alterada" ] && [ "$j2" = "alterada alterada" ] && [ "$j3" = "alterada alterada" ]; then
  ok "F3d · una pieza cambiada de verdad, una lista que otros pueden escribir y una ilegible siguen en rojo"
else no "F3d · retocada «${j}», lista ajena «${j2}», ilegible «${j3}» (esperaba las tres «alterada alterada»)"; fi
if upd && mismo && [ ! -e "$PEND" ]; then ok "F3e · la próxima actualización termina y borra la lista"
else no "F3e · después del corte: $(salida "$TMP/upd.out")"; fi
# no crece sin fin: tres cortes seguidos, cada uno con una versión nueva, dejan a lo sumo 4 blobs por archivo
for k in 1 2 3; do publicar; bajar; cortar_instalacion "$INSTALADOR" >/dev/null; [ -n "$HIJO" ] && kill "$HIJO" 2>/dev/null; HIJO=""; done
maximo="$(python3 -c 'import json, sys, collections
c = collections.Counter(e["path"] for e in json.load(open(sys.argv[1]))["files"]); print(max(c.values()))' "$PEND" 2>/dev/null)"
if [ -n "$maximo" ] && [ "$maximo" -le 4 ] && [ "$maximo" -ge 3 ]; then ok "F3f · tres cortes seguidos suman lo de cada uno a la lista, con tope de 4 blobs por archivo ($maximo)"
else no "F3f · después de tres cortes, blobs por archivo: ${maximo:-ilegible}"; fi
upd || no "después de F3 la actualización no terminó: $(salida "$TMP/upd.out")"

# ── F4 · una falla igual a una de antes de la última actualización buena ──────────────────────────────────────────
ANTERIOR="$(G rev-parse HEAD~1)"
bajar "$ANTERIOR"
upd; n1="$(lineas)"
upd; n2="$(lineas)"
printf '{"at": "2026-01-01T00:00:00Z", "from": null, "to": "x", "from_version": null, "to_version": "x", "user": "lab"}\n' >> "$LOG"
n3="$(lineas)"; upd; n4="$(lineas)"
if [ "$n2" = "$n1" ] && [ "$n4" = $((n3 + 1)) ] && tail -1 "$LOG" | grep '"failed"' >/dev/null; then
  ok "F4 · la misma falla dos veces seguidas deja un renglón; después de una actualización buena, vuelve a quedar anotada"
else no "F4 · renglones: $n1 → $n2 (iguales) · $n3 → $n4 (uno más) — $(tail -1 "$LOG" 2>&1)"; fi
bajar

# ── F6 · con esta versión instalada con contraseña, una siguiente que cambia sólo una biblioteca se instala sola ──
LIB_REPO=scripts/production/guard-libs/lib/tycon-config.js; LIB_OPT="$SYS/opt/tycon/lib/tycon-config.js"
inst || no "F6 · la instalación con contraseña de la versión de hoy falló: $(salida "$TMP/inst.out")"
cp "$HOOK" "$TMP/freno.antes"
printf '\n// sólo la biblioteca cambia %s\n' "$RANDOM" >> "$SRC/$LIB_REPO"
G add -A >/dev/null; G commit -q -m "sólo la biblioteca" >/dev/null; git -C "$SRC" push -q "$BARE" main 2>/dev/null; bajar
if upd && cmp -s "$ARNES/$LIB_REPO" "$LIB_OPT" && cmp -s "$TMP/freno.antes" "$HOOK" && tail -1 "$LOG" | grep '"to_version"' >/dev/null; then
  ok "F6 · una versión que cambia sólo una biblioteca del freno se instala sola, sin contraseña"
else no "F6 · sólo la biblioteca: $(salida "$TMP/upd.out")"; fi

echo "— guard-update-fixes: $pasaron ok, $fallos fallos —"
[ "$fallos" -eq 0 ]
