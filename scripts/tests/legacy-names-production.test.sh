#!/usr/bin/env bash
# legacy-names-production.test.sh — el freno de producción renombrado a inglés: lo que queda doble (T49, T50).
#
# El freno escribe y protege su índice, su memoria y su registro sólo con el nombre nuevo; la memoria y el índice
# viejos se pasan una vez a los nuevos (production-single-name.test.sh). Lo que sigue doble es el catálogo de los
# productos (`.tycon/produccion.json` y sus claves de antes), que se lee y se protege con los dos nombres hasta que los
# productos lo migren.
#
# Qué prueba:
#   T49 — el catálogo con su nombre y sus claves viejas se sigue leyendo; con los dos nombres y contenidos distintos,
#         o una clave con sus dos nombres y valores distintos, es un error de ese repo; lo que marcaba la memoria
#         vieja se suma a la nueva.
#   T50 — el freno protege del agente los dos nombres del catálogo, el índice y la memoria; la configuración
#         administrada pide confirmación sobre ellos; el lanzador en bash los reconoce.
#   Además: el catálogo con los dos nombres, las claves viejas, las opciones viejas del instalador y la mudanza de /opt.
#
# EL /opt DE LABORATORIO: una carpeta temporal armada con `ARCHIVOS` del commit anterior al renombre (OLD_SHA).
# Nunca /opt real ni `sudo`. HOME de juguete siempre, con TYCON_NO_NIGHTLY_EXAM=1.
# Los nombres viejos, en el código de esta prueba, se arman por concatenación.
#
# Correr: bash scripts/tests/legacy-names-production.test.sh
set -uo pipefail
AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
export TYCON_NO_NIGHTLY_EXAM=1
fallos=0; pasaron=0
ok(){ echo "✅ legacy-names-production: $1"; pasaron=$((pasaron+1)); }
no(){ echo "❌ legacy-names-production: $1"; fallos=$((fallos+1)); }

# La base: el último commit de main con el freno en su carpeta vieja.
OLD_SHA=a6bae2bd95bfd7dd789ee3e219bcfa565f2ea546

# los nombres viejos, armados
P_OLD="produ""ccion"
OLD_DIR="scripts/$P_OLD"
OLD_CATALOG=".tycon/$P_OLD.json"
OLD_MEMORY="$P_OLD-memo""ria.json"
OLD_MANAGED="tycon-$P_OLD.json"
OLD_ROOT_VAR="TYCON_PROD_RA""IZ"
OLD_SESSION_VAR="$(printf 'TYCON_PROD_%s' 'SESION_DESDE')"
OLD_NO_SUDO="--s""in-sudo"
K_SERVERS="servi""dores"; K_ENV="ambi""ente"; K_KEYCHAIN="llave""ro"

NEW_DIR="$AQUI/scripts/production"
NOTICE="$AQUI/scripts/hooks/production-notice.js"
GUARD="$AQUI/scripts/hooks/prod-access-guard.js"
SHIM="$NEW_DIR/node-shim.sh"
INSTALLER="$NEW_DIR/install-guard.sh"
TEMPLATE="$NEW_DIR/managed-settings.tycon-production.json.template"

HOST_NEW="nuevo-prod.example.com"
HOST_OLD="viejo-prod.example.com"

# ── el commit viejo tiene que estar (un clon superficial no lo trae: se trae, o NO MEDIDO) ─────────
if ! git -C "$AQUI" cat-file -e "${OLD_SHA}^{commit}" 2>/dev/null; then
  if [ "$(git -C "$AQUI" rev-parse --is-shallow-repository 2>/dev/null)" = "true" ]; then
    git -C "$AQUI" fetch -q --depth=2147483647 origin >/dev/null 2>&1 || true   # la historia entera
  fi
fi
if ! git -C "$AQUI" cat-file -e "${OLD_SHA}^{commit}" 2>/dev/null; then
  # La copia pública nace sin historia: ese commit no está ni va a estar, y ahí esta prueba no mide (sale 0 y lo dice: sin esto, la
  # validación de un pedido del público lo leería como un rojo nuevo en cada corrida).
  # En el repo del equipo (con su perfil) que falte el commit es «no pude medir», y eso no es un verde: sale 2.
  if [ ! -f "$AQUI/perfil-equipo.json" ]; then
    echo "⏭ legacy-names-production: NO MEDIDO — la copia pública no trae la historia del repo (el commit anterior al renombre, ${OLD_SHA:0:10}). No es un verde."
    exit 0
  fi
  echo "⏭ legacy-names-production: NO MEDIDO — no tengo el commit anterior al renombre (${OLD_SHA:0:10}) para armar la copia vieja del freno"
  exit 2
fi

# ── la copia VIEJA del freno, como la dejó instalar-freno.sh en /opt, en una raíz de laboratorio ────────────────
# $1 = raíz de laboratorio. Copia cada archivo de ARCHIVOS del commit viejo a su lugar de /opt (el mismo mapeo que
# los pasos «instalar» del instalador viejo).
old_opt(){
  local root="$1" src="$TMP/old-src"
  rm -rf "$src"; mkdir -p "$src"
  local list
  list="$(git -C "$AQUI" show "$OLD_SHA:$OLD_DIR/instalar-""freno.sh" | awk '/^ARCHIVOS=\(/{f=1;next} f&&/^\)/{f=0} f{print $1}')"
  [ -n "$list" ] || return 1
  # shellcheck disable=SC2086
  git -C "$AQUI" archive "$OLD_SHA" $list | tar -x -C "$src" || return 1
  mkdir -p "$root/opt/tycon/hooks" "$root/opt/tycon/lib" "$root/opt/tycon/$P_OLD" "$root/opt/tycon/bin" \
    "$root/Library/Application Support/ClaudeCode/managed-settings.d"
  cp "$src/scripts/hooks/prod-access-guard.js" "$root/opt/tycon/hooks/"
  cp "$src"/scripts/lib/* "$root/opt/tycon/lib/"
  cp "$src/$OLD_DIR/ind""ice-$P_OLD.js" "$src/$OLD_DIR/cargar-clave.command.template" "$root/opt/tycon/$P_OLD/"
  cp "$src/$OLD_DIR/tycon-prod-sql" "$root/opt/tycon/bin/"
  cp "$src/$OLD_DIR/node-shim.sh" "$root/opt/tycon/"
  cp "$src/$OLD_DIR/managed-settings.tycon-$P_OLD.json.template" "$root/Library/Application Support/ClaudeCode/managed-settings.d/$OLD_MANAGED"
  cp "$(command -v node)" "$root/opt/tycon/bin/node"
  printf '#!/bin/sh\nexit 0\n' > "$root/opt/tycon/bin/sqlcmd"; chmod +x "$root/opt/tycon/bin/sqlcmd"
  node -e '
    const c = require("crypto"), f = require("fs"), r = process.argv[1];
    const h = (p) => c.createHash("sha256").update(f.readFileSync(r + p)).digest("hex");
    const k = ["/opt/tycon/bin/tycon-prod-sql", "/opt/tycon/bin/node", "/opt/tycon/bin/sqlcmd", "/opt/tycon/hooks/prod-access-guard.js"];
    f.writeFileSync(r + "/opt/tycon/huellas.json", JSON.stringify(Object.fromEntries(k.map((x) => [x, h(x)])), null, 1));
  ' "$root"
}

# ── el mundo: HOME de juguete + repos con catálogo ─────────────────────────────────────────────────────────────
world(){
  CASA="$TMP/casa"; REPOS="$TMP/repos"
  rm -rf "$CASA" "$REPOS"
  mkdir -p "$CASA/.claude/.tycon-pipeline" "$REPOS/nuevo/.tycon" "$REPOS/viejo/.tycon"
  ( cd "$REPOS/nuevo" && git init -q . ) >/dev/null 2>&1
  ( cd "$REPOS/viejo" && git init -q . ) >/dev/null 2>&1
  # el catálogo nuevo, con las claves nuevas: lo declara alguien DESPUÉS del renombre
  printf '{"servers":[{"host":"%s","environment":"produccion","keychain":"tycon-prod-nuevo"}]}' "$HOST_NEW" > "$REPOS/nuevo/.tycon/production.json"
  # un producto que todavía no pasó a los nombres nuevos (los productos migran aparte)
  printf '{"%s":[{"host":"%s","%s":"produccion","%s":"tycon-prod-viejo"},{"host":"test-viejo.example.com","%s":"no-produccion"}]}' \
    "$K_SERVERS" "$HOST_OLD" "$K_ENV" "$K_KEYCHAIN" "$K_ENV" > "$REPOS/viejo/$OLD_CATALOG"
  PIPE="$CASA/.claude/.tycon-pipeline"
}

# El aviso nuevo, regenerando el índice (lo que hace cada arranque de sesión)
reindex(){ env HOME="$CASA" TYCON_REPOS_ROOT="$REPOS" TYCON_GUIDES_DIR="$AQUI" node "$NOTICE" --reindex --json >"$TMP/reindex-out" 2>&1; }

payload(){ CMD="$1" node -e 'process.stdout.write(JSON.stringify({tool_name:"Bash",hook_event_name:"PreToolUse",cwd:"/tmp",tool_input:{command:process.env.CMD}}))'; }
# $1 = hook, $2 = comando → exit code (stderr en $TMP/err)
run_guard(){ payload "$2" | env HOME="$CASA" TYCON_REPOS_ROOT="$REPOS" TYCON_PROD_SESSION_SINCE=0 "$OLD_SESSION_VAR=0" node "$1" >"$TMP/out" 2>"$TMP/err"; echo $?; }

has_host(){ node -e 'const d=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); const h=process.argv[2]; const x=d.hosts?d.hosts[h]:null; const m=(d.produccion||d.memoria||[]); process.exit((x&&x.ambiente==="produccion")||m.includes(h)?0:1)' "$1" "$2" 2>/dev/null; }

# ═════ T49 · el catálogo con sus dos nombres, y la memoria de antes que se pasa a la nueva ═════════════════════════
# Desde que el freno escribe sus estados sólo con el nombre nuevo, de la escritura doble quedan dos cosas: el catálogo de
# los productos se sigue leyendo con su nombre y sus claves de antes, y lo que marcaba la memoria de antes no se pierde.
world
reindex
if has_host "$PIPE/production-index.json" "$HOST_OLD"; then ok "T49d · el catálogo con el nombre y las claves viejas se sigue leyendo"
else no "T49d · el servidor del catálogo viejo no entró al índice"; fi

# lo que marcaba la memoria vieja (un host que la nueva no tiene) se suma a la nueva, y la vieja se borra
node -e '
  const f=require("fs"), c=require("crypto"), p=process.argv[1];
  const h=["solo-vieja.example.com"];
  f.writeFileSync(p, JSON.stringify({produccion:h, huella:c.createHash("sha256").update(JSON.stringify({produccion:h})).digest("hex")}));
' "$PIPE/$OLD_MEMORY"
reindex
if has_host "$PIPE/production-memory.json" "solo-vieja.example.com" && has_host "$PIPE/production-index.json" "solo-vieja.example.com" && [ ! -e "$PIPE/$OLD_MEMORY" ]; then
  ok "T49g · la memoria nueva junta lo de la vieja (producción pegajosa entre los dos nombres), y la vieja se borra"
else no "T49g · un host que sólo tenía la memoria vieja se perdió, o la vieja quedó — $(ls "$PIPE" | tr '\n' ' ')"; fi

# el catálogo con los dos nombres y contenido distinto: ese repo no se lee (sus hosts quedan desconocidos → frenados)
world
printf '{"servers":[{"host":"doble.example.com","environment":"no-produccion"}]}' > "$REPOS/nuevo/.tycon/production.json"
printf '{"%s":[{"host":"otro.example.com","%s":"no-produccion"}]}' "$K_SERVERS" "$K_ENV" > "$REPOS/nuevo/$OLD_CATALOG"
reindex
if node -e 'const d=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); process.exit(!d.hosts["doble.example.com"] && d.errores.some((e)=>e.repo==="nuevo") ? 0 : 1)' "$PIPE/production-index.json" 2>/dev/null; then
  ok "T49i · el catálogo con los dos nombres y contenidos distintos es un error de ese repo, no una elección callada"
else no "T49i · con los dos catálogos distintos el índice eligió uno en silencio"; fi

# claves viejas y nuevas del mismo servidor, distintas: error de ese repo
world
printf '{"servers":[{"host":"mezcla.example.com","environment":"no-produccion","%s":"produccion"}]}' "$K_ENV" > "$REPOS/nuevo/.tycon/production.json"
reindex
if node -e 'const d=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); const h=d.hosts["mezcla.example.com"]; process.exit((!h || h.ambiente==="produccion") && d.errores.length ? 0 : 1)' "$PIPE/production-index.json" 2>/dev/null; then
  ok "T49j · una clave con su nombre viejo y el nuevo, distintos, no se resuelve a «no-produccion» en silencio"
else no "T49j · la mezcla de claves se leyó como no-producción"; fi

# ═════ T50 · BatchP_GuardProtectsBothNames ══════════════════════════════════════════════════════════════════
world; reindex
for target in "$REPOS/nuevo/.tycon/production.json" "$REPOS/viejo/$OLD_CATALOG" "$PIPE/production-index.json" "$PIPE/production-memory.json"; do
  name="${target#"$TMP"/}"
  rc="$(run_guard "$GUARD" "printf '{}' > $target")"
  [ "$rc" = 2 ] && ok "T50a · el freno frena escribir ${name}" || no "T50a · escribir ${name} pasó (rc=$rc)"
  rc="$(run_guard "$GUARD" "rm -f $target")"
  [ "$rc" = 2 ] && ok "T50b · el freno frena borrar ${name}" || no "T50b · borrar ${name} pasó (rc=$rc)"
done

if [ -f "$TEMPLATE" ] && node -e '
  const t = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
  const ask = ((t.permissions || {}).ask || []).join("\n");
  const need = [".tycon/production.json", ".tycon/" + process.argv[2] + ".json", "production-index.json", "production-memory.json"];
  const miss = need.filter((n) => !ask.includes(n));
  if (miss.length) { console.error(miss.join(", ")); process.exit(1); }
' "$TEMPLATE" "$P_OLD" 2>"$TMP/tpl-err"; then
  ok "T50c · la configuración administrada pide confirmación para editar los dos nombres del catálogo, el índice y la memoria"
else no "T50c · a la plantilla administrada le faltan reglas: $(cat "$TMP/tpl-err" 2>/dev/null)"; fi

# el filtro crudo del lanzador en bash (lo que decide cuando node no se puede correr): los dos nombres
if [ -f "$SHIM" ]; then
  eval "$(sed -n '/^nombra_bases() {/,/^}/p' "$SHIM")"
  for t in ".tycon/production.json" "$OLD_CATALOG" "production-index.json" "production-memory.json"; do
    ENTRADA="{\"tool_input\":{\"command\":\"cat x/$t\"}}"
    if nombra_bases; then ok "T50d · el lanzador reconoce ${t} como algo del freno"; else no "T50d · el lanzador no reconoce ${t}"; fi
  done
  ENTRADA='{"tool_input":{"command":"git status"}}'
  if ! nombra_bases; then ok "T50e · y un comando cualquiera no"; else no "T50e · el lanzador reconoce «git status» como base"; fi
else no "T50d · no está el lanzador en su carpeta nueva ($SHIM)"; fi

# el filtro crudo del freno: un pedido ilegible que nombra el catálogo nuevo sale 2
rc="$(printf 'no es json: cat .tycon/production.json' | env HOME="$CASA" node "$GUARD" >/dev/null 2>&1; echo $?)"
[ "$rc" = 2 ] && ok "T50f · ante un pedido ilegible que nombra el catálogo nuevo, el freno frena (falla cerrado)" || no "T50f · el pedido ilegible pasó (rc=$rc)"


# ═════ el instalador: opciones viejas y la mudanza de /opt ═════════════════════════════════════════════════
if [ ! -f "$INSTALLER" ]; then
  no "T49k · no está el instalador con su nombre nuevo ($INSTALLER)"
else
  out="$(env -u TYCON_PROD_ROOT bash "$INSTALLER" "$OLD_NO_SUDO" 2>&1)"; rc=$?
  if [ "$rc" != 0 ] && printf '%s' "$out" | grep -- "--no-sudo necesita TYCON_PROD_ROOT" >/dev/null; then
    ok "T49k · la opción vieja del instalador se entiende como la nueva (y el mensaje nombra la nueva)"
  else no "T49k · la opción vieja no se tradujo (rc=$rc) — $(printf '%s' "$out" | head -c 200)"; fi
  out="$(bash "$INSTALLER" --no-sudo --bogus-flag 2>&1)"; rc=$?
  [ "$rc" = 2 ] && ok "T49l · una opción desconocida sigue saliendo 2" || no "T49l · una opción desconocida salió $rc"

  # la mudanza: una máquina con la instalación vieja (carpeta y archivo administrado viejos, origen ya fijado)
  SYS="$TMP/sys-mudanza"; BIN="$TMP/bin-mudanza"
  rm -rf "$SYS" "$BIN"; mkdir -p "$BIN"
  old_opt "$SYS"
  # ── de qué clon instala T49m…p ─────────────────────────────────────────────────────────────────────────────────
  # El instalador sólo instala desde un clon cuyo `origin` sea, por https, el repo en el que confía. Corriendo sobre ESTE
  # clon, estos chequeos dependían del remoto de quien corre: desde otro repo de la misma organización (o por ssh) el
  # instalador moría por el remoto y los cuatro daban rojo sin haber medido la mudanza. Con ese origin se sigue
  # instalando desde ESTE clon, con la organización del perfil. Sin él se arma un clon de laboratorio con los archivos
  # del instalador y un origin inventado —lo que hace T19 de install-guard.test.sh— y se dice.
  URL="$(git -C "$AQUI" remote get-url origin 2>/dev/null)"
  HARNESS_T49="$AQUI"; ORG_ENV=""
  case "$URL" in https://*/tycon-claude-guides/_git/tycon-claude-guides) : ;; *) HARNESS_T49="" ;; esac
  if [ -n "$HARNESS_T49" ]; then
    ORG="$(node -e 'const p=require(process.argv[1]); const o=(p.ado||{}).org||""; process.stdout.write(o)' "$AQUI/perfil-equipo.json" 2>/dev/null)"
    case "$ORG" in https://*) ;; *) ORG="https://dev.azure.com/$ORG" ;; esac
  else
    echo "⏭ legacy-names-production: T49m…p corren sobre un clon de laboratorio con un origin de Azure DevOps inventado — el origin de este clon no es el repo en el que confía el instalador, por https (${URL:-sin remoto}). Que ESTE clon sea instalable no se midió acá."
    HARNESS_T49="$TMP/harness-t49"; ORG="https://dev.azure.com/lab-org"; ORG_ENV="$ORG"
    URL="https://dev.azure.com/lab-org/tycon-claude-guides/_git/tycon-claude-guides"
    rm -rf "$HARNESS_T49"; mkdir -p "$HARNESS_T49"
    # los archivos del instalador y, si este arnés es el del equipo, su perfil y su mapa (el instalador los exige juntos)
    for f in $(sed -n '/^ARCHIVOS=(/,/^)/p' "$INSTALLER" | grep '^  scripts/') scripts/lib/renames.json perfil-equipo.json; do
      [ -f "$AQUI/$f" ] || continue
      mkdir -p "$HARNESS_T49/$(dirname "$f")"; cp "$AQUI/$f" "$HARNESS_T49/$f"
    done
    # con perfil y sin mapa, el laboratorio lleva uno vacío
    [ ! -f "$HARNESS_T49/perfil-equipo.json" ] || [ -f "$HARNESS_T49/scripts/lib/renames.json" ] || { mkdir -p "$HARNESS_T49/scripts/lib"; printf '{ "retire_after": "2099-01-01", "entries": [] }\n' > "$HARNESS_T49/scripts/lib/renames.json"; }
    ( cd "$HARNESS_T49" && git init -q . && git remote add origin "$URL" ) >/dev/null 2>&1
  fi
  printf '{"url":"%s","org":"%s","fijado":"2026-09-15T00:00:00Z"}' "$URL" "$ORG" > "$SYS/opt/tycon/$P_OLD/origen-de-confianza.json"
  printf '#!/usr/bin/env bash\nexit 0\n' > "$BIN/sqlcmd"; chmod +x "$BIN/sqlcmd"
  # SIN TYCON_PROD_ACCEPT_ORIGIN: si el instalador no encuentra el origen fijado viejo, pide confirmar y muere
  out="$(env HOME="$TMP/casa-inst" PATH="$BIN:$PATH" TYCON_PROD_TEST_PATH="$BIN:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin" TYCON_PROD_NODE_LOCAL=1 \
    ${ORG_ENV:+TYCON_ADO_ORG="$ORG_ENV"} TYCON_PROD_ROOT="$SYS" TYCON_PROD_HARNESS="$HARNESS_T49" bash "$INSTALLER" --no-sudo 2>&1)"; rc=$?
  MD="$SYS/Library/Application Support/ClaudeCode/managed-settings.d"
  if [ "$rc" = 0 ] && [ -f "$SYS/opt/tycon/production/trusted-origin.json" ] && grep -q "\"$URL\"" "$SYS/opt/tycon/production/trusted-origin.json"; then
    ok "T49m · el origen fijado en la carpeta vieja pasa a la nueva sin volver a pedir confirmación"
  else no "T49m · la mudanza del origen fijado falló (rc=$rc) — $(printf '%s' "$out" | tail -3 | tr '\n' ' ')"; fi
  if [ -f "$MD/tycon-production.json" ] && [ ! -f "$MD/$OLD_MANAGED" ] && ls "$MD" | grep "^$OLD_MANAGED.bak-" >/dev/null; then
    ok "T49n · el archivo administrado pasa al nombre nuevo, el viejo queda respaldado y sale (el freno no se registra dos veces)"
  else no "T49n · archivo administrado: $(ls "$MD" | tr '\n' ' ')"; fi
  if [ ! -e "$SYS/opt/tycon/$P_OLD" ] && [ -f "$SYS/opt/tycon/production/production-index.js" ] && [ -f "$SYS/opt/tycon/production/load-key.command.template" ]; then
    ok "T49o · /opt/tycon queda con su carpeta nueva y sin la vieja"
  else no "T49o · /opt/tycon: $(ls "$SYS/opt/tycon" | tr '\n' ' ')"; fi
  if printf '{"tool_name":"Bash","tool_input":{"command":"sqlcmd -S %s -Q \\"select 1\\""}}' "$HOST_NEW" \
       | env HOME="$CASA" TYCON_REPOS_ROOT="$REPOS" node "$SYS/opt/tycon/hooks/prod-access-guard.js" >/dev/null 2>&1; then
    no "T49p · el freno instalado por el instalador nuevo dejó pasar un servidor de producción"
  else ok "T49p · el freno instalado por el instalador nuevo carga y frena (su índice está en la carpeta nueva)"; fi
fi

# ═════ ~/.claude/tycon.json: las secciones con su nombre nuevo y el viejo (la copia de tycon-config.js en /opt) ═
CFG_HOME="$TMP/casa-cfg"; mkdir -p "$CFG_HOME/.claude"
cfg(){ # $1 = contenido de tycon.json → «valor de paths.repos|valor de integrations.engram|errores»
  printf '%s' "$1" > "$CFG_HOME/.claude/tycon.json"
  # Sin TF_BUILD: en Azure, leer una clave vieja escribe el warning de la corrida en stderr, y acá stderr se suma a la
  # salida que se compara (T49r daría rojo sólo en el nocturno). El warning tiene su propia prueba.
  env -u TYCON_REPOS_ROOT -u TF_BUILD HOME="$CFG_HOME" node -e '
    const c = require(process.argv[1]).cargar({ env: { TYCON_PROFILE: "0" }, home: process.argv[2] });
    process.stdout.write(`${c.valores.rutas.repos || ""}|${c.valores.integraciones.engram}|${c.errores.map((e) => e.clave + " " + e.motivo).join(" / ")}`);
  ' "$AQUI/scripts/lib/tycon-config.js" "$CFG_HOME" 2>&1
}
R_OLD="ru""tas"; I_OLD="integra""ciones"
s="$(cfg '{"paths":{"repos":"/tmp/repos-nuevo"},"integrations":{"engram":true}}')"
[ "$s" = "/tmp/repos-nuevo|true|" ] && ok "T49q · tycon.json con las secciones en inglés (paths, integrations) se lee" || no "T49q · paths/integrations: «${s}»"
s="$(cfg "{\"$R_OLD\":{\"repos\":\"/tmp/repos-viejo\"},\"$I_OLD\":{\"engram\":true}}")"
[ "$s" = "/tmp/repos-viejo|true|" ] && ok "T49r · y con sus nombres de antes del renombre, igual (la copia de /opt de una máquina que no reinstaló)" || no "T49r · rutas/integraciones: «${s}»"
s="$(cfg "{\"paths\":{\"repos\":\"/tmp/a\"},\"$R_OLD\":{\"repos\":\"/tmp/b\"}}")"
case "$s" in *"paths"*"valores distintos"*) ok "T49s · la misma sección con los dos nombres y valores distintos es un error que nombra la nueva" ;; *) no "T49s · los dos nombres distintos: «${s}»" ;; esac
s="$(cfg "{\"$I_OLD\":{\"engram\":\"si\"}}")"
case "$s" in *"$I_OLD.engram"*) ok "T49t · el error nombra la sección como la escribió la persona" ;; *) no "T49t · el error no nombra lo escrito: «${s}»" ;; esac

# ═════ casos de borde: cada uno con su prueba ═══════════════════════════════════════════════════════════════
IDX="$NEW_DIR/production-index.js"
mem_case(){ # $1 = script node que prepara el estado en $CASA y deja el catálogo; imprime «estado|alterada» de un host
  node -e "$1" "$IDX" "$CASA" "$REPOS" 2>&1
}
# Las dos memorias ilegibles: se recupera del índice
world
printf '{"servers":[{"host":"b.example.com","environment":"produccion","keychain":"tycon-prod-b"}]}' > "$REPOS/nuevo/.tycon/production.json"
s="$(mem_case '
  const m = require(process.argv[1]); const fs = require("fs"); const [, , home, raiz] = process.argv;
  m.guardar(m.construir({ home, raiz }), home);
  fs.writeFileSync(`${raiz}/nuevo/.tycon/production.json`, JSON.stringify({ servers: [{ host: "b.example.com", environment: "no-produccion" }] }));
  fs.writeFileSync(m.rutaMemoria(home), "{"); fs.writeFileSync(m.rutaMemoriaVieja(home), "{");
  const i = m.construir({ home, raiz }); process.stdout.write(`${m.clasificar("b.example.com", i).estado}|${i.memoria_alterada}`);
')"
[ "$s" = "produccion|true" ] && ok "5B-C1a · con las dos memorias ilegibles, el host de producción se recupera del índice (y se dice alterada)" || no "5B-C1a · memorias ilegibles: «${s}»"
# (la memoria vieja borrada y las dos memorias borradas, con el índice de antes: production-single-name.test.sh, que
# corre también en la copia pública)
# Un comodín `product*` cualquiera no es un archivo del freno; `production-*` en su carpeta sí
world; reindex
for cmd in "cp fixtures/product*.json out/" "rm -f build/product*" "mv product* archive/"; do
  rc="$(run_guard "$GUARD" "$cmd")"
  [ "$rc" = 0 ] && ok "5B-C3 · el freno deja pasar «${cmd}»" || no "5B-C3 · el freno frenó «${cmd}» (rc=$rc)"
done
rc="$(run_guard "$GUARD" "rm -f $PIPE/production-*")"
[ "$rc" = 2 ] && ok "5B-C3 · y sigue frenando un comodín sobre los estados del freno" || no "5B-C3 · el comodín sobre production-* pasó (rc=$rc)"
# `get` acepta el nombre que se ve en el archivo y en `explicar`
printf '{"paths":{"repos":"/tmp/repos-get"},"integrations":{"engram":true}}' > "$CFG_HOME/.claude/tycon.json" 2>/dev/null || { mkdir -p "$TMP/casa-cfg/.claude"; CFG_HOME="$TMP/casa-cfg"; printf '{"paths":{"repos":"/tmp/repos-get"},"integrations":{"engram":true}}' > "$CFG_HOME/.claude/tycon.json"; }
g1="$(env -u TYCON_REPOS_ROOT HOME="$CFG_HOME" TYCON_PROFILE=0 node "$AQUI/scripts/lib/tycon-config.js" get paths.repos 2>&1)"; r1=$?
g2="$(env HOME="$CFG_HOME" TYCON_PROFILE=0 node "$AQUI/scripts/lib/tycon-config.js" get integrations.engram 2>&1)"; r2=$?
{ [ "$r1" = 0 ] && [ "$g1" = "/tmp/repos-get" ] && [ "$r2" = 0 ]; } && ok "5B-C4 · tycon-config get entiende paths.* e integrations.*" || no "5B-C4 · get: «${g1}» ($r1) · «${g2}» ($r2)"
# Las dos formas de una sección con el mismo contenido en otro orden no son «valores distintos»
s="$(cfg "{\"integrations\":{\"engram\":true,\"codex\":false},\"$I_OLD\":{\"codex\":false,\"engram\":true}}")"
[ "$s" = "|true|" ] && ok "5B-C6 · el mismo contenido en otro orden no es un conflicto" || no "5B-C6 · mismo contenido, otro orden: «${s}»"


echo
echo "legacy-names-production: $pasaron pasaron · $fallos fallaron"
[ "$fallos" -eq 0 ]
