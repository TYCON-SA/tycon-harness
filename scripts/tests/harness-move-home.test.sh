#!/usr/bin/env bash
# harness-move-home.test.sh — la mudanza de cada máquina a `~/.tycon` (T27, T28, T29 y T32).
#
# Lo que no se puede perder:
#   T27 · `migrate --to-home` comprueba ANTES de escribir nada: `~/.tycon` libre o nuestro, la versión que se puede bajar
#         y verificar con la credencial, el candado libre; con una falla sale 1 con una línea y la HOME queda idéntica
#         (por hash). `--dry-run` lista lo que mueve, lo que enchufa y lo que deja como enlace, y tampoco escribe.
#   T28 · la mudanza entera: diario desde antes del primer cambio; la versión en `~/.tycon/harness`; el estado, la
#         configuración y el `.dashboard` del clon en `~/.tycon`; los hooks pasan al árbol nuevo (los que nombraban el
#         clon se sacan, la cuenta no cambia); el lugar, el nombre viejo, `agent-skills` y `.tycon-pipeline` quedan
#         como enlaces; el estado se escribe al final; cortada en tres puntos, el arranque siguiente la completa; cortada
#         antes de instalar la versión, la deshace.
#   T29 · el clon de la persona no se toca (hash del `.git` y del árbol), y `paths.maintained` lo declara: `doctor` lo nombra.
#   T32 · la llave `install.home: tycon` del perfil: el arranque migra una vez; una precondición que falla se avisa y se
#         reintenta en cada sesión; un fallo DURANTE deshace, queda `failed` y no se reintenta solo (a mano sí).
#   T28r · la raíz de los repos: si sale de los repos al lado del clon y no está declarada, la mudanza la anota en
#         paths.repos; una declarada no se pisa; una carpeta sin otros repos no se anota.
#   T5  · el nombre viejo del lugar: install y la mudanza no lo crean; la regla del lugar lo retira sólo si es
#         un enlace al lugar y lo registrado con él son sólo permisos (que se van); un enlace roto, una carpeta real o un
#         hook registrado lo dejan, y doctor lo dice. T5c: la máquina mudada sin él arranca por la copia fija y el respaldo.
#   T5b · la carpeta del estado de siempre (`.tycon-pipeline`) en una máquina mudada: la mudanza la deja como enlace y
#         no la retira, y en el mismo arranque pasa al estado nuevo lo que la nombra en la configuración de Claude Code y
#         de Codex (también desde la carpeta real, con una ruta de forma Windows); el arranque siguiente reescribe la
#         línea de arranque y recién después la retira (con sus permisos y sus ganchos, que pasan al estado nuevo); con la
#         línea vieja que no se puede reescribir, un enlace a otro lado o un uso fuera de esa configuración, queda y doctor lo dice.
#   T5d · la vuelta atrás a una versión de antes del retiro repone esa carpeta como enlace al estado en uso, por
#         `harness.js rollback` y por la copia fija: la regla del lugar de hoy se carga antes de mover los árboles.
#   T7  · la configuración vieja (`tycon.json`) espera al freno de producción: sin freno, o con uno que anota
#         `config_file` fuera de la carpeta de Claude Code y igual a la que ve la persona (con `TYCON_HOME`), se retira;
#         sin la clave o con ella bajo la carpeta de Claude Code, queda y doctor pide reinstalar el freno.
#   T14 · un clon de antes del lector de team-repos.json se muda con una capa que lo trae: la capa se juzga con los lectores
#         de la versión que baja (el plan lo dice); una capa que esa versión rechaza sigue frenando, con la HOME idéntica.
#
# Laboratorio: scripts/tests/lib/harness-lab.sh (la máquina de juguete instalada DESDE UN CLON, con su clon viejo de
# skills, más el servidor de versiones de juguete). Nunca ~/.claude ni ~/.tycon de verdad. 🔴 Sin pipes sobre el comando
# medido.
#
# Uso: bash scripts/tests/harness-move-home.test.sh [--only T27|T28|T28r|T29|T32|T13|T14|T5|T5b|T5d|T7]
set -uo pipefail
# partida en dos (scripts/tests/lib/suite-parts.sh): cada parte es harness-move-home.p<k>.test.sh; a mano corre todo
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib/suite-parts.sh"
suite_parts 2
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source "$ROOT/scripts/tests/lib/harness-lab.sh"
export TYCON_UPDATE_APPLY=auto
# el arranque corre en el lugar (sin desprenderse): la suite espera su resultado
export TYCON_STARTUP_DETACH=0
ONLY=""; [ "${1:-}" = "--only" ] && ONLY="${2:-}"
runs() { [ -z "$ONLY" ] || [ "$ONLY" = "$1" ]; }
FAILURES=0
ok()  { suite_check; echo "  ok   — $1"; }
bad() { suite_check; echo "  MAL  — $1"; FAILURES=$((FAILURES+1)); }
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) WIN=1 ;; *) WIN="" ;; esac
# en Windows, `C:/…`: una ruta que node lee también por la entrada de un comando o adentro de un JSON
BASE="$(native_path "$(mktemp -d)")"
VIEJO="$(node -p "require(process.argv[1]).LEGACY_PLACE_NAME" "${ROOT}/scripts/setup/harness/place.js")"
PLACE="$(node -p "require(process.argv[1]).PLACE_NAME" "${ROOT}/scripts/setup/harness/place.js")"
case "$BASE" in *"${VIEJO}"*|*agent-skills*|*/.claude*|*/.tycon*) echo "❌ harness-move-home: el laboratorio cayó en ${BASE}"; exit 1 ;; esac
# el freno de producción de la máquina de verdad (/opt/tycon) no entra: la raíz de sistema es de juguete y vacía (sin
# freno), salvo donde una prueba arma uno
export TYCON_PROD_ROOT="$BASE/sin-freno"
trap 'rm -rf "$BASE"; kill $(jobs -p) 2>/dev/null' EXIT
j() { python3 -c "import json,sys; d=json.load(open(sys.argv[1], encoding='utf-8')); print($2)" "$1" 2>/dev/null; }
OLD_STATE() { printf '%s' "$LAB_HOME/.claude/.tycon-pipeline/harness-state.json"; }
NEW_STATE() { printf '%s' "$LAB_HOME/.tycon/state/harness-state.json"; }
# el estado, esté donde esté (después de la mudanza vive en ~/.tycon/state; antes, donde siempre)
STATE_FILE() { if [ -d "$LAB_HOME/.tycon/state" ]; then NEW_STATE; else OLD_STATE; fi; }
state() { j "$(STATE_FILE)" "$1"; }
LOG() { if [ -d "$LAB_HOME/.tycon/state" ]; then printf '%s' "$LAB_HOME/.tycon/state/harness/startup.log"; else printf '%s' "$LAB_HOME/.claude/.tycon-pipeline/harness/startup.log"; fi; }
JOURNAL() { printf '%s' "$LAB_HOME/.tycon/migrate.json"; }
NEW_TREE() { printf '%s' "$LAB_HOME/.tycon/harness"; }
# harness_cut <args>: un `harness` que se corta solo a mitad de camino (TYCON_MIGRATE_DIE_AT) y sale con su código. El
# candado que dejó queda a nombre de un número que no existe (lib/dead-process.js): Windows le da enseguida a otro programa
# el número de un proceso que terminó, y el arranque siguiente lo vería vivo y se iría callado. Si el candado no es del que
# se cortó, o si no quedó ninguno, lo dice y sale 99
harness_cut() {
  local rc dead="$ROOT/scripts/tests/lib/dead-process.js" lock="$LAB_HOME/.tycon/state/harness/harness.lock"
  node "$dead" run "$BASE/cut.pid" "$LAB_TREE/scripts/setup/harness.js" "$@"; rc=$?
  [ -d "$lock" ] || lock="$LAB_HOME/.claude/.tycon-pipeline/harness/harness.lock"
  node "$dead" disown "$lock" "$(cat "$BASE/cut.pid")" - >/dev/null || return 99
  return "$rc"
}
# Por qué un arranque no terminó la mudanza: `harness.js startup` sale 0 aunque no haya podido, y el motivo queda sólo en
# startup.log. Primer renglón: quién tiene el candado y lo último del registro; después, las últimas líneas del registro.
# Sin el token del candado ni el contenido del diario, y con las llaves tapadas.
why_startup() {
  # el guion va por la entrada: en Windows, Git Bash reescribe los argumentos que parecen rutas
  node - "$ROOT" "$(LOG)" "$LAB_HOME" 2>&1 <<'JS'
    const fs = require("fs"); const os = require("os"); const path = require("path");
    const [root, log, home] = process.argv.slice(2);
    // la casa de juguete va como «~»: con la ruta entera, el motivo no entra en lo que guarda el resumen de la CI
    const short = (l) => [home, home.replace(/\//g, "\\")].reduce((t, h) => t.split(h).join("~"), l);
    const { redactShapes } = require(path.join(root, "scripts/lib/provider-secret-shapes.js"));
    // tapa las llaves antes de mostrar el registro
    const safe = (l) => redactShapes(l).replace(/github_pat_\w+/g, "***").replace(/:\/\/[^\s\/]*@/g, "://***@");
    const L = require(path.join(root, "scripts/setup/harness/lock.js"));
    const dir = path.join(path.dirname(log), "harness.lock");
    let lock = "libre";
    try {
      const since = fs.statSync(dir).mtime.toISOString();
      const o = L.readOwner(dir);
      lock = o ? `del pid ${o.pid} (${o.host && o.host !== os.hostname() ? "de otra máquina" : L.ownerIsDead(o) ? "muerto" : "vivo"}), de las ${since}` : `sin dueño legible, de las ${since}`;
    } catch (e) { if (e.code !== "ENOENT") lock = `no lo pude leer (${e.code || e.message})`; }
    let lines; let problem = "vacío";
    try { lines = fs.readFileSync(log, "utf8").split(/\r?\n/).filter((l) => l.trim()).slice(-12).map((l) => short(safe(l)).slice(0, 400)); }
    catch (e) { lines = []; problem = `no lo pude leer (${e.code || e.message})`; }
    console.log(`candado ${lock} · startup.log: ${lines.length ? lines[lines.length - 1].slice(0, 160) : problem}`);
    for (const l of lines) console.log(`       registro: ${l}`);
JS
}
# bad_startup <qué falló> [<más>]: como `bad`, con el motivo del arranque en el mismo renglón (el resumen de la CI guarda
# sólo el comienzo de cada renglón MAL) y el registro debajo, una vez por arranque
SHOWN_LOG=""
bad_startup() {
  local why; why="$(why_startup)"
  bad "$1 — ${why%%$'\n'*}${2:+ — $2}"
  case "$why" in *$'\n'*) [ "${why#*$'\n'}" = "$SHOWN_LOG" ] || { SHOWN_LOG="${why#*$'\n'}"; printf '%s\n' "$SHOWN_LOG"; } ;; esac
}
# a dónde apunta un enlace (vacío si no es un enlace); en Windows, en la forma de $BASE (`C:/…`)
link_to() { local d; d="$(readlink "$1" 2>/dev/null)" || return 0; native_path "$d"; }
# todos los comandos de hooks de settings.json, uno por línea (todos los eventos)
hook_cmds() {
  python3 -c 'import json,sys
s=json.load(open(sys.argv[1], encoding="utf-8"))
for ev,bs in (s.get("hooks") or {}).items():
    for b in bs:
        for c in b.get("hooks",[]): print(c.get("command",""))' "$TYCON_SETTINGS_PATH"
}
hook_count() { hook_cmds | grep -c . ; }
# cuántos hooks nombran una carpeta (comparando por ruta REAL: el aplicador escribe la ruta como la recibió, /var o /private/var)
hooks_naming() {
  hook_cmds | python3 -c 'import os,re,sys
want=os.path.realpath(sys.argv[1]); n=0
for line in sys.stdin:
    m=re.search(r"\"([^\"]+?)/scripts/hooks/", line) or re.search(r"\"([^\"]+?)/skills/", line)
    if m and os.path.realpath(m.group(1))==want: n+=1
print(n)' "$1"
}
# el hash del clon de la persona: el árbol Y su .git (un fetch, un pull o un reset lo cambian)
clone_hash() { ( cd "$LAB_TREE" && find . -type f -print0 | LC_ALL=C sort -z | xargs -0 shasum -a 256 ) | shasum -a 256 | cut -d' ' -f1; }

# la máquina del equipo: instalada DESDE EL CLON (el lugar → el clon, el estado en .tycon-pipeline, el clon viejo
# de skills como carpeta real), con el servidor de versiones de juguete listo para la mudanza
clone_machine() {
  harness_lab_create "$1"
  harness_lab_release_server
  harness_lab_publish_stable 2026.10.08.1
  harness install --yes >"$1/install.out" 2>&1 || { bad "la instalación desde el clon falló: $(tail -3 "$1/install.out" | tr '\n' ' ')"; return 1; }
  # lo escrito en el árbol por los nocturnos, y una configuración de la máquina
  mkdir -p "$LAB_TREE/.dashboard"; printf '{ "metrica": 1 }\n' > "$LAB_TREE/.dashboard/metrics-2026-10-07.json"
  printf '{ "install": { "profile": "full" }, "integrations": { "clockify": false } }\n' > "$LAB_HOME/.claude/tycon.json"
}

# ───────────────────────────────────────────── T27 ───────────────────────────────────────────�
if suite_part 1 && runs T27; then
  echo "T27 · las precondiciones: con una falla, 1 y la HOME idéntica; --dry-run lista el plan sin escribir"
  clone_machine "$BASE/lab27"
  [ "$(state "d['sources'][0].get('kind','tree')")" != release ] && ok "la máquina de partida es un clon (kind tree)" || bad "la máquina de partida no es un clon"

  # (a) ~/.tycon con algo que no es nuestro
  mkdir -p "$LAB_HOME/.tycon/otra-cosa"; printf 'ajeno\n' > "$LAB_HOME/.tycon/otra-cosa/nota.txt"
  H0="$(harness_lab_home_hash)"
  OUT="$(harness migrate --to-home 2>&1)"; RC=$?
  [ "$RC" = 1 ] && ok "~/.tycon ocupado por otra cosa: sale 1" || bad "~/.tycon ocupado: rc $RC: $OUT"
  case "$OUT" in *otra-cosa*) ok "…y nombra lo que encontró" ;; *) bad "no nombra lo ajeno: $OUT" ;; esac
  [ "$(harness_lab_home_hash)" = "$H0" ] && ok "…y la HOME quedó idéntica" || bad "la HOME cambió con ~/.tycon ocupado"
  [ "$(printf '%s\n' "$OUT" | grep -c .)" -le 2 ] && ok "…en una línea (o dos)" || bad "la falla no es una línea: $OUT"
  rm -rf "$LAB_HOME/.tycon/otra-cosa"

  # (b) la versión no verifica (el comprimido viene cambiado)
  harness_lab_release_control '{ "auth": "none", "tamper": true }'
  H0="$(harness_lab_home_hash)"
  OUT="$(harness migrate --to-home 2>&1)"; RC=$?
  [ "$RC" = 1 ] && ok "la versión que no verifica: sale 1" || bad "versión que no verifica: rc $RC: $OUT"
  [ "$(harness_lab_home_hash)" = "$H0" ] && ok "…y la HOME quedó idéntica (ni incoming/ ni harness/ quedan)" || bad "la HOME cambió con una versión que no verifica: $(cd "$LAB_HOME" && find .tycon 2>/dev/null | head -5 | tr '\n' ' ')"
  harness_lab_release_control '{ "auth": "none" }'

  # (c) sin credencial, repo privado
  harness_lab_release_control '{ "auth": "token:secreto-de-laboratorio" }'
  H0="$(harness_lab_home_hash)"
  OUT="$(harness migrate --to-home 2>&1)"; RC=$?
  [ "$RC" = 1 ] && ok "sin credencial: sale 1" || bad "sin credencial: rc $RC: $OUT"
  case "$OUT" in *github.token*) ok "…con la única acción (config set github.token)" ;; *) bad "sin la acción de la credencial: $OUT" ;; esac
  [ "$(harness_lab_home_hash)" = "$H0" ] && ok "…y la HOME quedó idéntica" || bad "la HOME cambió sin credencial"
  harness_lab_release_control '{ "auth": "none" }'

  # (d) otra sesión tiene el candado (un dueño vivo: este mismo shell)
  LOCK="$LAB_HOME/.claude/.tycon-pipeline/harness/harness.lock"
  mkdir -p "$LOCK"; printf '{ "pid": %s, "host": "%s", "at": "2026-10-08T00:00:00Z" }\n' "$$" "$(hostname)" > "$LOCK/owner.json"
  H0="$(harness_lab_home_hash)"
  OUT="$(harness migrate --to-home 2>&1)"; RC=$?
  [ "$RC" = 1 ] && ok "con el candado tomado: sale 1" || bad "candado tomado: rc $RC: $OUT"
  case "$OUT" in *"otra sesión"*) ok "…y dice que otra sesión lo tiene" ;; *) bad "no nombra la otra sesión: $OUT" ;; esac
  [ "$(harness_lab_home_hash)" = "$H0" ] && ok "…y la HOME quedó idéntica" || bad "la HOME cambió con el candado tomado"
  rm -rf "$LOCK"

  # (e) --dry-run: el plan, sin escribir
  H0="$(harness_lab_home_hash)"
  OUT="$(harness migrate --to-home --dry-run 2>&1)"; RC=$?
  [ "$RC" = 0 ] && ok "--dry-run sale 0" || bad "--dry-run rc $RC: $OUT"
  case "$OUT" in *"mueve:"*".tycon-pipeline"*) ok "el plan dice qué mueve (el estado)" ;; *) bad "el plan no dice qué mueve: $OUT" ;; esac
  case "$OUT" in *"mueve:"*tycon.json*) ok "…y la configuración" ;; *) bad "el plan no nombra la configuración: $OUT" ;; esac
  case "$OUT" in *"copia:"*.dashboard*) ok "…y el .dashboard del clon, copiado" ;; *) bad "el plan no nombra el .dashboard: $OUT" ;; esac
  case "$OUT" in *"enchufa:"*"Claude Code"*) ok "el plan dice qué enchufa (Claude Code)" ;; *) bad "el plan no dice qué enchufa: $OUT" ;; esac
  case "$OUT" in *"enlace:"*"$PLACE"*) ok "el plan dice qué queda como enlace (el lugar)" ;; *) bad "el plan no nombra el lugar como enlace: $OUT" ;; esac
  case "$OUT" in *"enlace:"*agent-skills*) ok "…y agent-skills" ;; *) bad "el plan no nombra agent-skills como enlace: $OUT" ;; esac
  case "$OUT" in *"clon"*"no se toca"*) ok "…y que el clon no se toca" ;; *) bad "el plan no dice que el clon no se toca: $OUT" ;; esac
  [ "$(harness_lab_home_hash)" = "$H0" ] && ok "--dry-run no escribió nada" || bad "--dry-run escribió en la HOME"
  # (f) con Codex enchufado, el plan anticipa que va a pedir aprobar sus hooks
  python3 -c "import json,sys; p=sys.argv[1]; d=json.load(open(p)); d['tools']=['claude','codex']; json.dump(d, open(p,'w'), indent=2)" "$(OLD_STATE)"
  OUT="$(harness migrate --to-home --dry-run 2>&1)"
  case "$OUT" in *"enchufa:"*"Codex te va a pedir aprobar sus hooks"*) ok "con Codex enchufado, el plan anticipa la re-aprobación de sus hooks" ;; *) bad "el plan no anticipa la re-aprobación de Codex: $OUT" ;; esac
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
fi

# ───────────────────────────────────────────── T28 ───────────────────────────────────────────�
if suite_part 1 && runs T28; then
  echo "T28 · la mudanza: diario, todo en ~/.tycon, hooks al árbol nuevo (misma cuenta), enlaces viejos; cortada, el arranque completa o deshace"
  clone_machine "$BASE/lab28"
  CLONE_REAL="$(cd "$LAB_TREE" && pwd -P)"
  N0="$(hook_count)"
  [ "$(hooks_naming "$CLONE_REAL")" -ge 1 ] && ok "antes: algún hook nombra el clon ($N0 hooks)" || bad "antes: ningún hook nombra el clon: $(hook_cmds | tr '\n' ' ')"
  [ -d "$LAB_HOME/.claude/agent-skills/.git" ] && ok "antes: agent-skills es una carpeta real (el clon viejo de skills)" || bad "antes: agent-skills no es un clon real"
  # el clon que la máquina mantiene, ya declarado: ~/.tycon/config.json existe ANTES de la mudanza (como con github.token)
  printf '%s' "$LAB_TREE" | harness config set paths.maintained >/dev/null 2>&1 || bad "config set paths.maintained falló"

  # ── (1) cortada en tres puntos: el arranque siguiente la completa ──
  for STAGE in installed state-moved links; do
    OUT="$(TYCON_MIGRATE_DIE_AT="$STAGE" harness_cut migrate --to-home 2>&1)"; RC=$?
    [ "$RC" = 137 ] && ok "cortada justo después de «${STAGE}» (rc 137, como un kill -9)" || bad "el corte en ${STAGE} no cortó: rc ${RC}: ${OUT}"
    [ -f "$(JOURNAL)" ] && ok "…el diario quedó (etapa $(j "$(JOURNAL)" "d['stage']"))" || bad "sin diario tras el corte en $STAGE"
    OUT="$(harness startup 2>&1)"; RC=$?
    [ "$RC" = 0 ] && ok "el arranque siguiente sale 0" || bad_startup "el arranque tras el corte en $STAGE: rc $RC" "$OUT"
    [ ! -e "$(JOURNAL)" ] && ok "…y el diario se cerró" || bad_startup "el diario sigue tras el arranque (etapa $(j "$(JOURNAL)" "d['stage']"))"
    [ "$(state "d['sources'][0]['kind']")" = release ] && ok "…la máquina quedó release (la mudanza se completó)" || bad_startup "tras el corte en $STAGE la máquina no quedó release" "$(cat "$(STATE_FILE)" 2>/dev/null | head -c 300)"
    grep -q "mudanza" "$(LOG)" && ok "…y el registro lo cuenta" || bad "el registro no habla de la mudanza"
    # T-2360: completada, no hay nada a medias; con el aviso, la persona volvería atrás una máquina sana
    case "$(state "d.get('notice')")" in *"se cortó"*) bad "completada, y quedó el aviso de un corte: $(state "d['notice']")" ;; *) ok "…sin el aviso de un cambio cortado" ;; esac
    # la máquina vuelve a ser un clon para el corte siguiente: se rearma el laboratorio
    [ "$STAGE" = links ] || { kill "$LAB_RELEASE_PROCESS" 2>/dev/null; clone_machine "$BASE/lab28-$STAGE"; CLONE_REAL="$(cd "$LAB_TREE" && pwd -P)"; N0="$(hook_count)"; printf '%s' "$LAB_TREE" | harness config set paths.maintained >/dev/null 2>&1; }
  done
  # desde acá la máquina es la del último corte (links), completada por el arranque: se mide el resultado entero
  [ -f "$(NEW_TREE)/version.json" ] && [ "$(j "$(NEW_TREE)/version.json" "d['version']")" = 2026.10.08.1 ] && ok "la versión 2026.10.08.1 vive en ~/.tycon/harness" || bad "~/.tycon/harness no trae la versión: $(ls "$(NEW_TREE)" 2>/dev/null | head -5 | tr '\n' ' ')"
  # la forma con enlaces (T12): con TYCON_RELEASE_LINKS=1 (la forma de Windows, en Mac sólo de pruebas) la
  # mudanza deja ~/.tycon/harness como enlace a versions/<v>; sin la variable, una carpeta, como siempre
  # (en Windows es la única forma: la variable no la apaga)
  if [ "${TYCON_RELEASE_LINKS:-}" = 1 ] || [ -n "$WIN" ]; then
    [ -L "$(NEW_TREE)" ] && case "$(readlink "$(NEW_TREE)")" in */versions/2026.10.08.1) true ;; *) false ;; esac && ok "con la forma con enlaces, ~/.tycon/harness es un enlace a versions/2026.10.08.1" || bad "con TYCON_RELEASE_LINKS=1 la mudanza no dejó el enlace: $(ls -la "$LAB_HOME/.tycon" | tr '\n' ' ')"
  else
    [ -d "$(NEW_TREE)" ] && [ ! -L "$(NEW_TREE)" ] && ok "~/.tycon/harness es una carpeta (sin la forma con enlaces)" || bad "~/.tycon/harness no es una carpeta"
  fi
  [ -f "$(NEW_STATE)" ] && [ ! -L "$LAB_HOME/.tycon/state" ] && ok "el estado vive en ~/.tycon/state" || bad "el estado no está en ~/.tycon/state"
  [ "$(state "d['tree']" | slash_text)" = "$(NEW_TREE)" ] && ok "el estado apunta al árbol nuevo" || bad "el estado apunta a $(state "d['tree']")"
  [ -L "$LAB_HOME/.claude/.tycon-pipeline" ] && [ "$(cd "$LAB_HOME/.claude/.tycon-pipeline" && pwd -P)" = "$(cd "$LAB_HOME/.tycon/state" && pwd -P)" ] && ok "~/.claude/.tycon-pipeline es un enlace al estado nuevo" || bad ".tycon-pipeline no es un enlace al estado: $(link_to "$LAB_HOME/.claude/.tycon-pipeline")"
  [ -L "$LAB_HOME/.claude/$PLACE" ] && [ "$(cd "$LAB_HOME/.claude/$PLACE" && pwd -P)" = "$(cd "$(NEW_TREE)" && pwd -P)" ] && ok "el lugar ~/.claude/$PLACE es un enlace a ~/.tycon/harness" || bad "el lugar apunta a $(link_to "$LAB_HOME/.claude/$PLACE")"
  [ -L "$LAB_HOME/.claude/agent-skills" ] && [ "$(cd "$LAB_HOME/.claude/agent-skills" && pwd -P)" = "$(cd "$(NEW_TREE)" && pwd -P)" ] && ok "~/.claude/agent-skills es un enlace a ~/.tycon/harness" || bad "agent-skills apunta a $(link_to "$LAB_HOME/.claude/agent-skills")"
  ls -d "$LAB_HOME"/.claude/agent-skills.before-migrate-* >/dev/null 2>&1 && ok "…y el clon viejo de skills quedó apartado al lado, no borrado" || bad "el clon viejo de skills no quedó apartado"
  # la configuración: fundida, con lo que ya estaba en ~/.tycon/config.json intacto; la vieja, un enlace
  [ "$(j "$LAB_HOME/.tycon/config.json" "d['install']['profile']")" = full ] && [ "$(j "$LAB_HOME/.tycon/config.json" "d['integrations']['clockify']")" = False ] && ok "~/.tycon/config.json trae lo de ~/.claude/tycon.json" || bad "la configuración no se fundió: $(cat "$LAB_HOME/.tycon/config.json" 2>/dev/null)"
  [ "$(j "$LAB_HOME/.tycon/config.json" "d['paths']['maintained']" | slash_text)" = "$LAB_TREE" ] && ok "…y conserva lo que ya tenía (paths.maintained)" || bad "paths.maintained se perdió en la fusión: $(cat "$LAB_HOME/.tycon/config.json" 2>/dev/null)"
  [ -L "$LAB_HOME/.claude/tycon.json" ] && [ "$(j "$LAB_HOME/.claude/tycon.json" "d['install']['profile']")" = full ] && ok "~/.claude/tycon.json quedó como enlace a la nueva" || bad "tycon.json viejo: $(ls -l "$LAB_HOME/.claude/tycon.json" 2>&1)"
  # el .dashboard copiado, el clon intacto
  [ -f "$LAB_HOME/.tycon/state/dashboard/metrics-2026-10-07.json" ] && [ -f "$LAB_TREE/.dashboard/metrics-2026-10-07.json" ] && ok "el .dashboard del clon se copió a ~/.tycon/state/dashboard y el clon lo conserva" || bad "el .dashboard no se copió o el clon lo perdió"
  # los hooks: misma cuenta, ninguno nombra el clon, el del arnés nombra el árbol nuevo
  N1="$(hook_count)"
  [ "$N1" = "$N0" ] && ok "la cuenta de hooks no cambió ($N0)" || bad "la cuenta de hooks cambió: $N0 → $N1: $(hook_cmds | tr '\n' ' ')"
  [ "$(hooks_naming "$CLONE_REAL")" = 0 ] && ok "ningún hook nombra el clon" || bad "quedan hooks que nombran el clon: $(hook_cmds | tr '\n' ' ')"
  [ "$(hooks_naming "$(NEW_TREE)")" -ge 1 ] && ok "el hook del arnés nombra ~/.tycon/harness" || bad "ningún hook nombra el árbol nuevo: $(hook_cmds | tr '\n' ' ')"
  # el estado y la salud
  [ "$(state "d.get('failed')")" = None ] && ok "sin failed" || bad "failed: $(state "d.get('failed')")"
  OUT="$(harness doctor --json 2>&1)"; RC=$?
  F="$(printf '%s' "$OUT" | python3 -c "import json,sys; print(' | '.join(json.load(sys.stdin).get('fail',[])))" 2>/dev/null)"
  [ "$RC" = 0 ] && [ -z "$F" ] && ok "doctor en verde" || bad "doctor: rc $RC: ${F:-$OUT}"
  OUT="$(harness startup 2>&1)"; RC=$?
  [ "$RC" = 0 ] && [ "$(state "d['sources'][0]['kind']")" = release ] && ok "un arranque más: sigue release y sale 0" || bad "el arranque tras la mudanza: rc $RC: $OUT"
  # la línea de arranque de una máquina mudada llama a la copia fija por la carpeta del estado en uso: la de siempre se
  # retira, y la versión bajada arranca por su propio camino (release.js), que también la pasa
  if hook_cmds | grep '\.tycon/state/harness/bootstrap\.js' >/dev/null && ! hook_cmds | grep '\.tycon-pipeline/harness/bootstrap\.js' >/dev/null; then
    ok "la línea de arranque nombra ~/.tycon/state/harness/ y no la carpeta de siempre"
  else bad "la línea de arranque tras la mudanza y un arranque: $(hook_cmds | grep bootstrap | tr '\n' ' ')"; fi
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null

  # ── (1b) cortada, y el arranque no la puede completar: la deshace, y el aviso del corte sale ──
  clone_machine "$BASE/lab28u"
  OUT="$(TYCON_MIGRATE_DIE_AT=links harness_cut migrate --to-home 2>&1)"; RC=$?
  [ "$RC" = 137 ] || bad "el corte en links: rc $RC: $OUT"
  OUT="$(TYCON_MIGRATE_FAIL_AFTER=personal harness startup 2>&1)"; RC=$?
  [ ! -e "$(JOURNAL)" ] && [ "$(state "d['sources'][0].get('kind','tree')")" = tree ] && ok "cortada y sin poder completarla: el arranque la deshizo" || bad_startup "no la deshizo: rc $RC" "$OUT"
  case "$(state "d.get('notice')")" in *"un cambio del arnés se cortó (copia "*", migrate, "*) ok "…y el aviso del corte sale" ;; *) bad "deshecha, y sin el aviso del corte: $(state "d.get('notice')")" ;; esac
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null

  # ── (2) camino feliz entero, sin cortes: el estado se escribe al final y la salida cuenta ──
  clone_machine "$BASE/lab28b"
  CLONE_REAL="$(cd "$LAB_TREE" && pwd -P)"
  M0="$(stat -f %m "$(OLD_STATE)" 2>/dev/null || stat -c %Y "$(OLD_STATE)")"
  OUT="$(harness migrate --to-home 2>&1)"; RC=$?
  [ "$RC" = 0 ] && ok "migrate --to-home sale 0" || bad "migrate --to-home rc $RC: $OUT"
  case "$OUT" in *"arnés mudado a"*) ok "…y lo dice" ;; *) bad "la salida no dice que se mudó: $OUT" ;; esac
  case "$OUT" in *paths.maintained*) ok "…y recuerda cómo declarar el clon que se mantiene" ;; *) bad "la salida no habla de paths.maintained: $OUT" ;; esac
  [ ! -e "$(JOURNAL)" ] && ok "sin diario al terminar" || bad "quedó el diario: $(cat "$(JOURNAL)")"
  [ "$(state "d['sources'][0]['kind']")" = release ] && [ "$(state "d['version']['number']")" = 2026.10.08.1 ] && ok "release 2026.10.08.1" || bad "estado: $(cat "$(STATE_FILE)" | head -c 300)"
  grep -q '"stage": "start"' "$(LOG)" 2>/dev/null || grep -q "mudanza: diario" "$(LOG)" && ok "el registro anota el diario antes del primer cambio" || bad "el registro no anota el diario: $(grep mudanza "$(LOG)" | head -3)"
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null

  # ── (2b) T26 · Mudanza_ConNodeDelArnes_NoSeNiega @story-8.39 @ac-19: una máquina de clon que ya bajó el
  # Node propio del arnés (`~/.tycon/node/current`) se muda igual; `node/` no se mueve ni se borra y `current` sigue
  # andando. El Node de juguete es un GUION que llama al node real por su ruta: nunca un enlace a un binario real.
  clone_machine "$BASE/lab28n"
  mkdir -p "$LAB_HOME/.tycon/node/versions/v24.21.0/bin"
  printf '#!/bin/sh\nif [ "$1" = "--version" ]; then echo v24.21.0; exit 0; fi\nexec "%s" "$@"\n' "$(command -v node)" > "$LAB_HOME/.tycon/node/versions/v24.21.0/bin/node"
  chmod +x "$LAB_HOME/.tycon/node/versions/v24.21.0/bin/node"; make_link versions/v24.21.0 "$LAB_HOME/.tycon/node/current"
  N0="$(cd "$LAB_HOME/.tycon/node" && find . | sort | shasum)"
  OUT="$(harness migrate --to-home 2>&1)"; RC=$?
  [ "$RC" = 0 ] && ok "T26 con ~/.tycon/node la mudanza pasa (node es nuestra)" || bad "T26 la mudanza con ~/.tycon/node: rc $RC: $OUT"
  case "$OUT" in *"no es nuestra"*) bad "T26 la mudanza dijo «no es nuestra»: $OUT" ;; *) ok "T26 …sin «no es nuestra: trae node»" ;; esac
  [ "$(cd "$LAB_HOME/.tycon/node" && find . | sort | shasum)" = "$N0" ] && ok "T26 node/ intacta" || bad "T26 la mudanza tocó node/"
  [ "$("$LAB_HOME/.tycon/node/current/bin/node" --version 2>&1)" = v24.21.0 ] && ok "T26 current sigue andando después" || bad "T26 current no anda después de la mudanza"
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null

  # ── (3) cortada ANTES de instalar la versión: el arranque deshace ──
  clone_machine "$BASE/lab28c"
  OUT="$(TYCON_MIGRATE_DIE_AT=start harness_cut migrate --to-home 2>&1)"; RC=$?
  [ "$RC" = 137 ] && [ -f "$(JOURNAL)" ] && ok "cortada en «start»: el diario quedó" || bad "el corte en start: rc $RC, diario $([ -f "$(JOURNAL)" ] && echo sí || echo no)"
  OUT="$(harness startup 2>&1)"; RC=$?
  [ "$RC" = 0 ] && ok "el arranque siguiente sale 0" || bad_startup "arranque tras el corte en start: rc $RC" "$OUT"
  [ ! -e "$(JOURNAL)" ] && [ ! -e "$LAB_HOME/.tycon/state" ] && [ ! -e "$(NEW_TREE)" ] && ok "…deshizo: sin diario, sin ~/.tycon/state, sin ~/.tycon/harness" || bad_startup "no deshizo" "$(cd "$LAB_HOME" && find .tycon 2>/dev/null | head -8 | tr '\n' ' ')"
  [ "$(j "$(OLD_STATE)" "d['sources'][0].get('kind','tree')")" != release ] && [ -d "$LAB_HOME/.claude/.tycon-pipeline" ] && [ ! -L "$LAB_HOME/.claude/.tycon-pipeline" ] && ok "…la máquina sigue siendo un clon, con su estado donde estaba" || bad "la máquina no volvió a ser un clon"
  grep -q "mudanza.*desh" "$(LOG)" && ok "…y el registro dice que deshizo" || bad "el registro no dice que deshizo: $(grep mudanza "$(LOG)" | head -3)"
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
fi

# ───────────────────────────────────────────── T28x ──────────────────────────────────────────
# T41: lo PERSONAL de la carpeta vieja de agent-skills (lo que no es del arnés ni de terceros)
# queda activo después de la mudanza: ~/.claude/skills y ~/.claude/agents pasan a carpetas reales con lo personal adentro y un
# enlace por entrada del arnés al lado; el plan lo dice («conserva N skills y M agentes tuyos: …»); cortada en la etapa
# `personal`, el arranque la completa; cortada antes de instalar, deshace y los enlaces viejos vuelven.
if suite_part 1 && runs T28x; then
  echo "T28x · lo personal de la carpeta vieja queda activo: carpetas reales + un enlace por entrada del arnés; el plan lo dice; cortada completa o deshace"
  # lo que un dev tiene en su carpeta vieja: el laboratorio ya pone skills/lab-own (sin versionar) y skills/lab-third-party
  # (ignorada por git; como NO está en third-party-skills.json, cuenta personal); se suman una skill, .trash y un agente
  personal_entries() { # personal_entries <carpeta vieja de agent-skills>
    mkdir -p "$1/skills/mi-skill" "$1/skills/.trash/vieja" "$1/agents" "$1/skills/lab-own" "$1/skills/lab-third-party"
    [ -f "$1/skills/lab-own/SKILL.md" ] || printf '# skill propia del dev, sin versionar\n' > "$1/skills/lab-own/SKILL.md"
    [ -f "$1/skills/lab-third-party/SKILL.md" ] || printf '# skill de terceros: ignorada por git, pero no está en el manifiesto\n' > "$1/skills/lab-third-party/SKILL.md"
    printf '# mi skill\n' > "$1/skills/mi-skill/SKILL.md"; printf '# vieja, en la papelera\n' > "$1/skills/.trash/vieja/SKILL.md"
    printf '# mi agente\n' > "$1/agents/mi-agente.md"
  }
  personal_hash() { # personal_hash <raíz> → sha de cada archivo personal, para comparar antes y después
    ( cd "$1" && find skills/mi-skill skills/.trash skills/lab-own skills/lab-third-party agents/mi-agente.md -type f 2>/dev/null | sort | while IFS= read -r f; do printf '%s %s\n' "$f" "$(shasum -a 256 < "$f" | cut -c1-16)"; done )
  }
  # la máquina de un dev: el arnés de juguete trae skills/ y agents/ (como el repo único, para que exista «el enlace por
  # entrada del arnés»), la carpeta vieja trae lo personal, y ~/.claude/skills y ~/.claude/agents son enlaces que pasan por ella
  clone_machine_f() { # clone_machine_f <dir>
    harness_lab_create "$1"
    mkdir -p "$LAB_AUTHOR_TREE/skills/tycon-pipeline" "$LAB_AUTHOR_TREE/agents"
    printf '# skill del arnés (juguete)\n' > "$LAB_AUTHOR_TREE/skills/tycon-pipeline/SKILL.md"
    printf '# revisor del arnés (juguete)\n' > "$LAB_AUTHOR_TREE/agents/lab-revisor.md"
    harness_lab_git "$LAB_AUTHOR_TREE" add -A >/dev/null 2>&1 && harness_lab_git "$LAB_AUTHOR_TREE" commit -q -m "lab: skills/ y agents/ en el árbol (el repo único)" >/dev/null 2>&1 && harness_lab_git "$LAB_AUTHOR_TREE" push -q origin main >/dev/null 2>&1 || { bad "no pude dar skills/ y agents/ al arnés de juguete"; return 1; }
    harness_lab_pull_tree || { bad "el clon de la máquina no trajo skills/ y agents/"; return 1; }
    harness_lab_release_server
    harness_lab_publish_stable 2026.10.08.1
    harness install --yes >"$1/install.out" 2>&1 || { bad "la instalación desde el clon falló: $(tail -3 "$1/install.out" | tr '\n' ' ')"; return 1; }
    mkdir -p "$LAB_TREE/.dashboard"; printf '{ "metrica": 1 }\n' > "$LAB_TREE/.dashboard/metrics-2026-10-07.json"
    printf '{ "install": { "profile": "full" }, "integrations": { "clockify": false } }\n' > "$LAB_HOME/.claude/tycon.json"
    OLD_SKILLS="$LAB_HOME/.claude/agent-skills"
    personal_entries "$OLD_SKILLS"
    rm -f "$LAB_HOME/.claude/skills" "$LAB_HOME/.claude/agents"
    make_link "$OLD_SKILLS/skills" "$LAB_HOME/.claude/skills"; make_link "$OLD_SKILLS/agents" "$LAB_HOME/.claude/agents"
  }
  clone_machine_f "$BASE/lab28x"
  H_BEFORE="$(personal_hash "$OLD_SKILLS")"
  [ -L "$LAB_HOME/.claude/skills" ] && [ -L "$LAB_HOME/.claude/agents" ] && ok "antes: ~/.claude/skills y ~/.claude/agents son enlaces que pasan por la carpeta vieja" || bad "antes: skills/agents no son enlaces: $(ls -ld "$LAB_HOME/.claude/skills" "$LAB_HOME/.claude/agents" 2>&1 | tr '\n' ' ')"
  [ -d "$LAB_TREE/skills/tycon-pipeline" ] && [ -d "$LAB_TREE/agents" ] && ok "antes: el arnés de juguete trae skills/ y agents/ (como el repo único)" || bad "antes: el arnés de juguete no trae skills/agents"
  # (a) el plan lo dice, sin escribir
  H0="$(harness_lab_home_hash)"
  OUT="$(harness migrate --to-home --dry-run 2>&1)"; RC=$?
  [ "$RC" = 0 ] && ok "--dry-run sale 0" || bad "--dry-run rc $RC: $OUT"
  case "$OUT" in *"conserva 4 skills y 1 agente tuyos"*) ok "el plan dice «conserva 4 skills y 1 agente tuyos» (.trash, lab-own, lab-third-party, mi-skill · mi-agente.md)" ;; *) bad "el plan no cuenta lo personal: $(printf '%s\n' "$OUT" | grep -i conserva || echo "(sin línea conserva)")" ;; esac
  case "$OUT" in *"mi-skill"*"mi-agente.md"*) ok "…y nombra cada entrada" ;; *) bad "el plan no nombra lo personal: $(printf '%s\n' "$OUT" | grep -i conserva)" ;; esac
  case "$OUT" in *"carpetas reales"*"un enlace por entrada"*) ok "…y dice cómo quedan (carpetas reales, un enlace por entrada del arnés)" ;; *) bad "el plan no dice cómo quedan: $(printf '%s\n' "$OUT" | grep -i conserva)" ;; esac
  [ "$(harness_lab_home_hash)" = "$H0" ] && ok "…sin escribir nada" || bad "--dry-run escribió"
  # (b) cortada justo después de «personal»: el arranque completa y lo personal está activo
  OUT="$(TYCON_MIGRATE_DIE_AT=personal harness_cut migrate --to-home 2>&1)"; RC=$?
  [ "$RC" = 137 ] && [ "$(j "$(JOURNAL)" "d['stage']")" = personal ] && ok "cortada justo después de «personal» (rc 137, diario en personal)" || bad "el corte en personal: rc $RC, etapa $(j "$(JOURNAL)" "d['stage']" 2>/dev/null): $OUT"
  OUT="$(harness startup 2>&1)"; RC=$?
  [ "$RC" = 0 ] && [ ! -e "$(JOURNAL)" ] && [ "$(state "d['sources'][0]['kind']")" = release ] && ok "el arranque siguiente completa la mudanza (release, sin diario)" || bad_startup "el arranque tras el corte en personal: rc $RC, diario $([ -e "$(JOURNAL)" ] && echo sí || echo no)" "$OUT"
  check_personal_active() { # lo personal como carpetas reales con el mismo contenido; el arnés al lado como enlaces por entrada
    [ -d "$LAB_HOME/.claude/skills" ] && [ ! -L "$LAB_HOME/.claude/skills" ] && [ -d "$LAB_HOME/.claude/agents" ] && [ ! -L "$LAB_HOME/.claude/agents" ] && ok "~/.claude/skills y ~/.claude/agents son carpetas reales" || bad "skills/agents no son carpetas reales: $(ls -ld "$LAB_HOME/.claude/skills" "$LAB_HOME/.claude/agents" 2>&1 | tr '\n' ' ')"
    for e in skills/mi-skill skills/.trash skills/lab-own skills/lab-third-party agents/mi-agente.md; do
      [ -e "$LAB_HOME/.claude/$e" ] && [ ! -L "$LAB_HOME/.claude/$e" ] || bad "lo personal no está activo como real: $e ($(ls -ld "$LAB_HOME/.claude/$e" 2>&1))"
    done
    [ "$(personal_hash "$LAB_HOME/.claude")" = "$H_BEFORE" ] && ok "…con el mismo contenido (sha de cada archivo), y las cinco entradas personales activas" || bad "el contenido personal cambió o falta: $(diff <(printf '%s\n' "$H_BEFORE") <(personal_hash "$LAB_HOME/.claude") | head -4 | tr '\n' ' ')"
    ASIDE="$(ls -d "$LAB_HOME"/.claude/agent-skills.before-migrate-* 2>/dev/null | head -1)"
    [ -n "$ASIDE" ] && [ ! -e "$ASIDE/skills/mi-skill" ] && [ ! -e "$ASIDE/agents/mi-agente.md" ] && ok "…y no quedan duplicadas en la carpeta apartada (movidas, no copiadas)" || bad "lo personal quedó también en la carpeta apartada: $(ls "$ASIDE/skills" "$ASIDE/agents" 2>&1 | tr '\n' ' ')"
    [ -L "$LAB_HOME/.claude/skills/tycon-pipeline" ] && [ "$(cd "$LAB_HOME/.claude/skills/tycon-pipeline" && pwd -P)" = "$(cd "$(NEW_TREE)/skills/tycon-pipeline" && pwd -P)" ] && ok "la skill del arnés está al lado como enlace por entrada a ~/.tycon/harness" || bad "tycon-pipeline no es un enlace por entrada al árbol nuevo: $(ls -ld "$LAB_HOME/.claude/skills/tycon-pipeline" 2>&1)"
    [ "$(find "$LAB_HOME/.claude/agents" -mindepth 1 -maxdepth 1 -type l | wc -l | tr -d ' ')" -ge 1 ] && ok "los revisores del arnés están al lado como enlaces por entrada" || bad "ningún enlace por entrada en ~/.claude/agents: $(ls -la "$LAB_HOME/.claude/agents" | head -5 | tr '\n' ' ')"
  }
  check_personal_active
  OUT="$(harness doctor --json 2>&1)"; RC=$?
  F="$(printf '%s' "$OUT" | python3 -c "import json,sys; print(' | '.join(json.load(sys.stdin).get('fail',[])))" 2>/dev/null)"
  [ "$RC" = 0 ] && [ -z "$F" ] && ok "doctor en verde con lo personal al lado" || bad "doctor: rc $RC: ${F:-$OUT}"
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
  # (c) camino feliz entero: la salida cuenta lo conservado; una carpeta real previa en ~/.claude/skills no se pisa
  clone_machine_f "$BASE/lab28x2"
  rm "$LAB_HOME/.claude/skills"; mkdir -p "$LAB_HOME/.claude/skills/otra"; printf '# ya estaba acá\n' > "$LAB_HOME/.claude/skills/otra/SKILL.md"
  mkdir -p "$OLD_SKILLS/skills/otra"; printf '# la de la carpeta vieja con el mismo nombre\n' > "$OLD_SKILLS/skills/otra/SKILL.md"
  OUT="$(harness migrate --to-home --dry-run 2>&1)"
  case "$OUT" in *"conserva 6 skills y 1 agente tuyos"*"otra (ya en su lugar)"*) ok "con una carpeta real previa: el plan cuenta lo suyo como «ya en su lugar»" ;; *) bad "el plan con carpeta real previa: $(printf '%s\n' "$OUT" | grep -i conserva)" ;; esac
  OUT="$(harness migrate --to-home 2>&1)"; RC=$?
  [ "$RC" = 0 ] && ok "migrate --to-home sale 0" || bad "migrate rc $RC: $OUT"
  case "$OUT" in *"conservadas 4 skills y 1 agente tuyos"*) ok "la salida cuenta lo conservado (4 skills y 1 agente: la «otra» de la vieja no se movió)" ;; *) bad "la salida no cuenta lo conservado: $OUT" ;; esac
  case "$OUT" in *"no se pisaron: skills/otra"*) ok "…y dice que «otra» ya existía y no se pisó" ;; *) bad "la salida no dice lo no pisado: $OUT" ;; esac
  [ "$(cat "$LAB_HOME/.claude/skills/otra/SKILL.md")" = "# ya estaba acá" ] && ok "la carpeta real previa quedó como estaba" || bad "«otra» fue pisada: $(cat "$LAB_HOME/.claude/skills/otra/SKILL.md")"
  ASIDE="$(ls -d "$LAB_HOME"/.claude/agent-skills.before-migrate-* 2>/dev/null | head -1)"
  [ -f "$ASIDE/skills/otra/SKILL.md" ] && grep -q "carpeta vieja" "$ASIDE/skills/otra/SKILL.md" && ok "…y la «otra» de la carpeta vieja (el choque dentro del movimiento) sigue en la carpeta apartada, intacta" || bad "la «otra» de la vieja no quedó en la apartada: $(ls "$ASIDE/skills" 2>&1 | tr '\n' ' ')"
  [ -d "$LAB_HOME/.claude/skills/mi-skill" ] && [ -L "$LAB_HOME/.claude/skills/tycon-pipeline" ] && ok "lo personal activo y el arnés al lado también con la carpeta real previa" || bad "con carpeta real previa: $(ls -la "$LAB_HOME/.claude/skills" | tr '\n' ' ')"
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
  # (d) cortada ANTES de instalar: deshace, y los enlaces viejos de skills/agents vuelven (lo personal sigue en la carpeta vieja)
  clone_machine_f "$BASE/lab28x3"
  L_SK="$(link_to "$LAB_HOME/.claude/skills")"; L_AG="$(link_to "$LAB_HOME/.claude/agents")"
  OUT="$(TYCON_MIGRATE_DIE_AT=links harness_cut migrate --to-home 2>&1)"; RC=$?
  [ "$RC" = 137 ] && ok "cortada justo después de «links» (antes de lo personal)" || bad "el corte en links: rc $RC: $OUT"
  # un fallo DURANTE lo personal se simula con ~/.claude/skills convertido en un ARCHIVO antes del arranque: la etapa no puede
  # crear la carpeta → la mudanza COMPLETA sin pisarlo: lo personal de ese lado queda en la carpeta apartada y lo dice
  rm -f "$LAB_HOME/.claude/skills"; printf 'un archivo en el lugar de skills\n' > "$LAB_HOME/.claude/skills"
  OUT="$(harness startup 2>&1)"; RC=$?
  [ ! -e "$(JOURNAL)" ] && ok "el arranque cerró el diario (completó o deshizo)" || bad_startup "quedó el diario tras el arranque (etapa $(j "$(JOURNAL)" "d['stage']"))"
  if [ "$(state "d['sources'][0]['kind']")" = release ]; then
    [ -f "$LAB_HOME/.claude/skills" ] && ok "con un archivo en el lugar de skills la mudanza completó sin pisarlo (lo personal de skills queda en la carpeta apartada y lo dice)" || bad "el archivo en el lugar de skills fue pisado"
    grep -q "no es una carpeta: lo personal de skills queda" "$(LOG)" && ok "…y el registro lo dice" || bad "el registro no dice que skills no es una carpeta: $(grep -i personal "$(LOG)" | head -3)"
    [ -d "$LAB_HOME/.claude/agents" ] && [ ! -L "$LAB_HOME/.claude/agents" ] && [ -f "$LAB_HOME/.claude/agents/mi-agente.md" ] && ok "…mientras que agents sí quedó activo" || bad "agents no quedó activo: $(ls -la "$LAB_HOME/.claude/agents" 2>&1 | head -4 | tr '\n' ' ')"
  else
    bad "tras el arranque la máquina no quedó release ni deshecha de forma limpia: $(cat "$(STATE_FILE)" | head -c 200)"
  fi
  rm -f "$LAB_HOME/.claude/skills"
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
  # (e) deshacer de verdad: una mudanza que falla DESPUÉS de mover lo personal (la salud en rojo) vuelve lo personal a la carpeta vieja
  clone_machine_f "$BASE/lab28x4"
  L_SK="$(link_to "$LAB_HOME/.claude/skills")"
  OUT="$(TYCON_MIGRATE_FAIL_AFTER=personal harness migrate --to-home 2>&1)"; RC=$?
  if [ "$RC" = 1 ]; then
    ok "con un fallo justo después de mover lo personal, la mudanza sale 1"
    [ -L "$LAB_HOME/.claude/skills" ] && [ "$(link_to "$LAB_HOME/.claude/skills")" = "$L_SK" ] && ok "…y ~/.claude/skills volvió a ser el enlace de antes" || bad "skills no volvió a ser el enlace: $(ls -ld "$LAB_HOME/.claude/skills")"
    [ -d "$OLD_SKILLS/skills/mi-skill" ] && [ -f "$OLD_SKILLS/agents/mi-agente.md" ] && [ -d "$OLD_SKILLS/.git" ] && ok "…lo personal volvió a la carpeta vieja, que volvió a su lugar" || bad "lo personal no volvió: $(ls "$OLD_SKILLS/skills" 2>&1 | tr '\n' ' ')"
    grep -q "tuyo(s) vuelven a" "$(LOG)" && ok "…y el registro lo cuenta" || bad "el registro no cuenta la vuelta de lo personal: $(grep -i tuyo "$(LOG)" | head -3)"
  else
    bad "el fallo de prueba tras «personal» no hizo fallar la mudanza (rc $RC): $OUT"
  fi
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
  # (e2) lo mismo con los revisores del arnés como enlaces DUROS (Windows sin modo desarrollador: el enlace de archivo se
  # niega y canonical-path.js cae al duro, que es un archivo común). TYCON_TEST_DENY_FILE_LINK=1 niega el enlace de archivo
  # acá: el deshacer tiene que sacar los duros que puso la mudanza y devolver ~/.claude/agents al enlace de antes
  clone_machine_f "$BASE/lab28x4h"
  L_AG="$(link_to "$LAB_HOME/.claude/agents")"
  AG_BEFORE="$(ls -A "$OLD_SKILLS/agents" | sort | tr '\n' ' ')"
  OUT="$(TYCON_TEST_DENY_FILE_LINK=1 TYCON_MIGRATE_FAIL_AFTER=personal harness migrate --to-home 2>&1)"; RC=$?
  if [ "$RC" = 1 ]; then
    ok "con los revisores como enlaces duros y un fallo justo después de mover lo personal, la mudanza sale 1"
    grep -q "como enlace(s) duro(s) (.*lab-revisor\.md" "$(LOG)" && ok "…el revisor del arnés quedó como enlace duro antes del fallo (el camino de Windows sin modo desarrollador)" || bad "el revisor no pasó por el enlace duro: $(grep -i "duro\|lab-revisor" "$(LOG)" | head -3)"
    [ -L "$LAB_HOME/.claude/agents" ] && [ "$(link_to "$LAB_HOME/.claude/agents")" = "$L_AG" ] && ok "…y ~/.claude/agents volvió a ser el enlace de antes" || bad "agents no volvió a ser el enlace: $(ls -ld "$LAB_HOME/.claude/agents")"
    [ "$(ls -A "$OLD_SKILLS/agents" | sort | tr '\n' ' ')" = "$AG_BEFORE" ] && [ -f "$OLD_SKILLS/agents/mi-agente.md" ] && ok "…la carpeta vieja de agentes quedó como estaba: lo personal volvió y no quedó ningún duro de más" || bad "la carpeta vieja de agentes cambió: antes «${AG_BEFORE}», ahora «$(ls -A "$OLD_SKILLS/agents" | sort | tr '\n' ' ')»"
  else
    bad "con TYCON_TEST_DENY_FILE_LINK el fallo de prueba tras «personal» no hizo fallar la mudanza (rc $RC): $OUT"
  fi
  OUT="$(harness migrate --to-home 2>&1)"; RC=$?
  [ "$RC" = 0 ] && [ "$(state "d['sources'][0]['kind']")" = release ] && ok "…y después del deshacer la mudanza de verdad sale 0 y deja la máquina en la versión" || bad "después del deshacer con duros, la mudanza de verdad no anduvo (rc $RC): $(printf '%s' "$OUT" | tail -3 | tr '\n' ' ')"
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
  # (f) deshacer con una carpeta real PREVIA en ~/.claude/skills: lo suyo queda como estaba y los enlaces por entrada que
  # puso la mudanza se sacan (apuntarían a una versión que ya no está); los que no puso ella no se tocan
  clone_machine_f "$BASE/lab28x5"
  rm "$LAB_HOME/.claude/skills"; mkdir -p "$LAB_HOME/.claude/skills/otra"; printf '# ya estaba acá\n' > "$LAB_HOME/.claude/skills/otra/SKILL.md"
  make_link "$LAB_HOME/.claude/tycon.json" "$LAB_HOME/.claude/skills/enlace-ajeno"   # un enlace que no es del arnés, puesto por la persona
  OUT="$(TYCON_MIGRATE_FAIL_AFTER=personal harness migrate --to-home 2>&1)"; RC=$?
  [ "$RC" = 1 ] && ok "con carpeta real previa, el fallo tras «personal» sale 1" || bad "rc $RC: $OUT"
  [ -d "$LAB_HOME/.claude/skills" ] && [ ! -L "$LAB_HOME/.claude/skills" ] && [ "$(cat "$LAB_HOME/.claude/skills/otra/SKILL.md")" = "# ya estaba acá" ] && ok "…la carpeta real previa sigue siendo real y con lo suyo" || bad "la carpeta previa cambió: $(ls -la "$LAB_HOME/.claude/skills" 2>&1 | tr '\n' ' ')"
  [ -L "$LAB_HOME/.claude/skills/enlace-ajeno" ] && ok "…el enlace ajeno que ya estaba sigue" || bad "el enlace ajeno fue sacado"
  [ ! -e "$LAB_HOME/.claude/skills/tycon-pipeline" ] && [ ! -L "$LAB_HOME/.claude/skills/tycon-pipeline" ] && ok "…y el enlace por entrada que puso la mudanza (tycon-pipeline → ~/.tycon/harness) se sacó: no quedan enlaces colgados" || bad "quedó el enlace por entrada de la mudanza: $(ls -ld "$LAB_HOME/.claude/skills/tycon-pipeline" 2>&1)"
  [ ! -d "$LAB_HOME/.claude/skills/mi-skill" ] && [ -d "$OLD_SKILLS/skills/mi-skill" ] && ok "…lo personal volvió a la carpeta vieja" || bad "mi-skill: en skills $([ -d "$LAB_HOME/.claude/skills/mi-skill" ] && echo sí || echo no), en la vieja $([ -d "$OLD_SKILLS/skills/mi-skill" ] && echo sí || echo no)"
  [ "$(find "$LAB_HOME/.claude/skills" "$LAB_HOME/.claude/agents" -maxdepth 1 -type l ! -exec test -e {} \; -print 2>/dev/null | wc -l | tr -d ' ')" = 0 ] && ok "…sin enlaces colgados en ~/.claude/skills ni ~/.claude/agents" || bad "quedaron enlaces colgados: $(find "$LAB_HOME/.claude/skills" "$LAB_HOME/.claude/agents" -maxdepth 1 -type l ! -exec test -e {} \; -print 2>/dev/null | tr '\n' ' ')"
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
  # (g) una carpeta real previa con una entrada PROPIA que se llama como una del arnés (tycon-pipeline): la regla del
  # enlace por entrada no la pisa, y el aviso llega a la SALIDA FINAL de la mudanza, no sólo al registro
  clone_machine_f "$BASE/lab28x6"
  rm "$LAB_HOME/.claude/skills"; mkdir -p "$LAB_HOME/.claude/skills/tycon-pipeline"; printf '# la mía, con el nombre del arnés\n' > "$LAB_HOME/.claude/skills/tycon-pipeline/SKILL.md"
  OUT="$(harness migrate --to-home 2>&1)"; RC=$?
  [ "$RC" = 0 ] && ok "con una entrada propia que se llama como una del arnés, la mudanza sale 0" || bad "rc $RC: $OUT"
  [ "$(cat "$LAB_HOME/.claude/skills/tycon-pipeline/SKILL.md")" = "# la mía, con el nombre del arnés" ] && [ ! -L "$LAB_HOME/.claude/skills/tycon-pipeline" ] && ok "…la entrada propia no se pisó (sigue real)" || bad "tycon-pipeline propia pisada: $(ls -ld "$LAB_HOME/.claude/skills/tycon-pipeline")"
  case "$OUT" in *"lo personal quedó activo, pero"*"no las piso: skills/tycon-pipeline"*) ok "…y la salida final avisa que la del arnés con ese nombre no se ve (no sólo el registro)" ;; *) bad "la salida no trae el aviso del choque: $OUT" ;; esac
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
  # (h) ~/.claude/skills es un enlace a una carpeta PROPIA del dev: no se toca, lo suyo sigue
  # activo, lo personal de la carpeta vieja va adentro, y el plan lo dice
  clone_machine_f "$BASE/lab28x7"
  mkdir -p "$LAB_HOME/mis-skills/propia"; printf '# la mía, en mi carpeta\n' > "$LAB_HOME/mis-skills/propia/SKILL.md"
  rm "$LAB_HOME/.claude/skills"; make_link "$LAB_HOME/mis-skills" "$LAB_HOME/.claude/skills"
  OUT="$(harness migrate --to-home --dry-run 2>&1)"
  case "$OUT" in *"tu carpeta, por el enlace"*"propia (ya en su lugar)"*) ok "el plan reconoce tu carpeta propia y cuenta lo tuyo como ya en su lugar" ;; *) bad "el plan con carpeta propia: $(printf '%s\n' "$OUT" | grep -i conserva)" ;; esac
  OUT="$(harness migrate --to-home 2>&1)"; RC=$?
  [ "$RC" = 0 ] && ok "con tu carpeta propia enlazada, la mudanza sale 0" || bad "rc $RC: $OUT"
  [ -L "$LAB_HOME/.claude/skills" ] && [ "$(link_to "$LAB_HOME/.claude/skills")" = "$LAB_HOME/mis-skills" ] && ok "…el enlace a tu carpeta propia sigue intacto" || bad "el enlace a la carpeta propia cambió: $(ls -ld "$LAB_HOME/.claude/skills")"
  [ -f "$LAB_HOME/mis-skills/propia/SKILL.md" ] && [ -d "$LAB_HOME/mis-skills/mi-skill" ] && [ ! -L "$LAB_HOME/mis-skills/mi-skill" ] && ok "…lo tuyo sigue y lo personal de la carpeta vieja quedó adentro de tu carpeta" || bad "la carpeta propia: $(ls -la "$LAB_HOME/mis-skills" | tr '\n' ' ')"
  [ -L "$LAB_HOME/mis-skills/tycon-pipeline" ] && ok "…y el arnés al lado, también adentro de tu carpeta (un enlace por entrada)" || bad "sin enlace por entrada en la carpeta propia: $(ls -la "$LAB_HOME/mis-skills" | tr '\n' ' ')"
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
  # (i) en una carpeta real previa hay un enlace por entrada que apunta a la carpeta vieja (quedaría colgado al
  # apartarla): no cuenta como «ya existe», se reemplaza por lo personal real
  clone_machine_f "$BASE/lab28x8"
  rm "$LAB_HOME/.claude/skills"; mkdir -p "$LAB_HOME/.claude/skills"; make_link "$OLD_SKILLS/skills/mi-skill" "$LAB_HOME/.claude/skills/mi-skill"
  OUT="$(harness migrate --to-home 2>&1)"; RC=$?
  [ "$RC" = 0 ] && [ -d "$LAB_HOME/.claude/skills/mi-skill" ] && [ ! -L "$LAB_HOME/.claude/skills/mi-skill" ] && [ -f "$LAB_HOME/.claude/skills/mi-skill/SKILL.md" ] && ok "un enlace por entrada a la carpeta vieja se reemplaza por lo personal real (no queda colgado ni cuenta como «ya existe»)" || bad "el enlace viejo a mi-skill no se reemplazó (rc $RC): $(ls -ld "$LAB_HOME/.claude/skills/mi-skill" 2>&1) $OUT"
  case "$OUT" in *"no se pisaron: skills/mi-skill"*) bad "la salida cuenta mi-skill como no pisada, pero era un enlace colgado" ;; *) ok "…y la salida no la cuenta como «ya existía»" ;; esac
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
  # (j) TODO lo personal choca con algo real en el destino: nada se mueve, y la salida final igual lo DICE
  clone_machine_f "$BASE/lab28x9"
  rm -rf "$OLD_SKILLS/skills/.trash" "$OLD_SKILLS/skills/lab-own" "$OLD_SKILLS/skills/lab-third-party" "$OLD_SKILLS/agents/mi-agente.md"   # queda sólo mi-skill
  rm "$LAB_HOME/.claude/skills"; mkdir -p "$LAB_HOME/.claude/skills/mi-skill"; printf '# otra mi-skill, ya acá\n' > "$LAB_HOME/.claude/skills/mi-skill/SKILL.md"
  OUT="$(harness migrate --to-home 2>&1)"; RC=$?
  [ "$RC" = 0 ] && ok "con todo lo personal chocando, la mudanza sale 0" || bad "rc $RC: $OUT"
  case "$OUT" in *"⚠️ lo tuyo ya existían en el destino y no se pisaron: skills/mi-skill"*) ok "…y la salida final dice que no se pisó, aunque no se haya movido nada" ;; *) bad "la salida no dice lo no pisado cuando nada se movió: $OUT" ;; esac
  [ "$(cat "$LAB_HOME/.claude/skills/mi-skill/SKILL.md")" = "# otra mi-skill, ya acá" ] && ok "…y lo que estaba quedó como estaba" || bad "mi-skill del destino pisada"
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
fi

# ───────────────────────────────────────────── T28y ──────────────────────────────────────────
# T44: el perfil del equipo que el clon trae (perfil-equipo.json en su raíz) pasa a
# ~/.tycon/config.json como valores de la máquina: la versión bajada no lo trae y, sin esto, la máquina migrada
# queda con las integraciones, el paquete por defecto y la política de fábrica. Se mide con el lector de configuración ANTES
# (desde el clon) y DESPUÉS (desde ~/.tycon/harness): los mismos valores, con el origen «perfil» convertido en «maquina».
# El laboratorio pone el perfil por variable (TYCON_PROFILE): acá se vacía después de crear el laboratorio, para que el
# perfil se lea del árbol que corre, como en una máquina del equipo.
if suite_part 2 && runs T28y; then
  echo "T28y · el perfil del equipo del clon pasa a ~/.tycon/config.json: explain igual antes y después; el plan lo dice; el fallo lo repone"
  team_profile() { # team_profile <clon>
    printf '{ "ado": { "org": "https://dev.azure.com/acme" }, "integrations": { "clockify": true, "engram": true, "nightly": true, "codex": "detect" }, "update": { "channel": "latest", "apply": "auto", "source": "internal" }, "packs": { "default": "all" }, "install": { "profile": "full" } }\n' > "$1/perfil-equipo.json"
  }
  clone_machine_g() { # clone_machine_g <dir> — la máquina del equipo con el perfil EN SU CLON y sin perfil por variable
    harness_lab_create "$1"
    export TYCON_PROFILE=
    team_profile "$LAB_TREE"
    harness_lab_release_server
    harness_lab_publish_stable 2026.10.08.1
    harness install --yes >"$1/install.out" 2>&1 || { bad "la instalación desde el clon falló: $(tail -3 "$1/install.out" | tr '\n' ' ')"; return 1; }
    printf '{ "integrations": { "clockify": false } }\n' > "$LAB_HOME/.claude/tycon.json"
  }
  # lo que viaja, leído con el lector del árbol dado: «clave=valor origen», una por línea
  explain_keys() { # explain_keys <árbol>
    node "$1/scripts/lib/tycon-config.js" explain --json 2>/dev/null | python3 -c '
import json,sys
d=json.load(sys.stdin); v=d["valores"]; o=d["origenes"]
for k in ["ado.org","integraciones.clockify","integraciones.engram","integraciones.nightly","integraciones.codex","update.channel","update.apply","packs.default","install.profile"]:
    s,c=k.split("."); print("%s=%s %s" % (k, json.dumps(v[s][c]), o[k]))' | tr -d '\r'   # Python en Windows termina la línea con \r\n
  }
  clone_machine_g "$BASE/lab28y"
  BEFORE="$(explain_keys "$LAB_TREE")"
  case "$BEFORE" in *"integraciones.engram=true perfil"*"update.channel=\"latest\" perfil"*"packs.default=\"all\" perfil"*) ok "antes: el clon lee el perfil del equipo (engram, canal latest, packs all con origen perfil)" ;; *) bad "antes: el clon no lee su perfil: $(printf '%s' "$BEFORE" | tr '\n' ' ')" ;; esac
  case "$BEFORE" in *"integraciones.clockify=false maquina"*) ok "antes: clockify apagada por la máquina (le gana al perfil)" ;; *) bad "antes: clockify: $BEFORE" ;; esac
  # (a) el plan lo dice, sin escribir
  H0="$(harness_lab_home_hash)"
  OUT="$(harness migrate --to-home --dry-run 2>&1)"; RC=$?
  [ "$RC" = 0 ] && ok "--dry-run sale 0" || bad "--dry-run rc $RC: $OUT"
  case "$OUT" in *"perfil del equipo: "*"perfil-equipo.json → "*"config.json, como valores de la máquina"*) ok "el plan tiene su línea «perfil del equipo: … → ~/.tycon/config.json, como valores de la máquina»" ;; *) bad "el plan no habla del perfil: $OUT" ;; esac
  for w in "ado.org" "engram" "nightly" "codex detect" "canal latest" "aplicación auto" "paquete del stack all" "perfil full"; do
    case "$OUT" in *"$w"*) : ;; *) bad "el plan no nombra «${w}»: $(printf '%s\n' "$OUT" | grep -i 'perfil del equipo')" ;; esac
  done
  case "$OUT" in *"ya tenías: clockify (gana lo tuyo)"*) ok "…nombra lo que la máquina ya tenía (clockify: gana lo tuyo)" ;; *) bad "el plan no dice lo que ya tenía: $(printf '%s\n' "$OUT" | grep -i 'perfil del equipo')" ;; esac
  case "$OUT" in *"no viajan: update.source"*) ok "…y lo que no viaja (update.source)" ;; *) bad "el plan no dice lo que no viaja: $(printf '%s\n' "$OUT" | grep -i 'perfil del equipo')" ;; esac
  case "$OUT" in *"canal latest):"*) ok "el canal del plan es el vigente de la máquina (latest, del perfil)" ;; *) bad "el canal del plan no es latest: $(printf '%s\n' "$OUT" | head -1)" ;; esac
  [ "$(harness_lab_home_hash)" = "$H0" ] && ok "…sin escribir nada" || bad "--dry-run escribió"
  # (b) el camino feliz: explain igual antes y después; doctor dice lo mismo que antes
  OUT="$(harness migrate --to-home 2>&1)"; RC=$?
  [ "$RC" = 0 ] && ok "migrate --to-home sale 0" || bad "migrate rc $RC: $OUT"
  case "$OUT" in *"perfil del equipo: 8 valores pasaron a "*"config.json"*) ok "la salida cuenta los valores que pasaron (8)" ;; *) bad "la salida no cuenta el perfil: $OUT" ;; esac
  AFTER="$(explain_keys "$(NEW_TREE)")"
  [ "$(printf '%s\n' "$BEFORE" | sed 's/ perfil$/ maquina/')" = "$AFTER" ] && ok "después: el lector del árbol nuevo da los MISMOS valores, con origen maquina en vez de perfil" || bad "antes/después difieren:$(diff <(printf '%s\n' "$BEFORE" | sed 's/ perfil$/ maquina/') <(printf '%s\n' "$AFTER") | tr '\n' ' ')"
  [ "$(j "$LAB_HOME/.tycon/config.json" "d['integrations']['clockify']")" = False ] && [ "$(j "$LAB_HOME/.tycon/config.json" "d['update'].get('source')")" = None ] && ok "clockify sigue false (gana lo tuyo) y update.source no se escribió" || bad "config.json: $(cat "$LAB_HOME/.tycon/config.json")"
  OUT="$(harness doctor --json 2>&1)"; RC=$?
  F="$(printf '%s' "$OUT" | python3 -c "import json,sys; print(' | '.join(json.load(sys.stdin).get('fail',[])))" 2>/dev/null)"
  [ "$RC" = 0 ] && [ -z "$F" ] && ok "doctor en verde" || bad "doctor: rc $RC: ${F:-$OUT}"
  [ "$(printf '%s' "$OUT" | python3 -c "import json,sys; d=json.load(sys.stdin); print(d['integrations']['engram']['state'], d['integrations']['nightly']['state'], d['integrations']['ado']['state'], d['packs']['value'])" 2>/dev/null)" = "prendida prendida prendida all" ] && ok "doctor: engram, nightly y ado prendidas y el paquete del stack all, como antes de mudar" || bad "doctor dice otra cosa: $(printf '%s' "$OUT" | python3 -c "import json,sys; d=json.load(sys.stdin); print(d['integrations'], d['packs'])" 2>/dev/null)"
  # (la aplicación la fija el laboratorio por variable —TYCON_UPDATE_APPLY=auto— y la variable sigue ganando: se mira el canal)
  [ "$(printf '%s' "$OUT" | python3 -c "import json,sys; d=json.load(sys.stdin); print(any('política: canal latest (maquina) · aplicación auto' in o for o in d['ok']))" 2>/dev/null)" = True ] && ok "doctor: la política sigue latest + auto (el canal, ahora de la máquina)" || bad "doctor: la política cambió: $(printf '%s' "$OUT" | python3 -c "import json,sys; d=json.load(sys.stdin); print([o for o in d['ok'] if 'política' in o])" 2>/dev/null)"
  [ "$(printf '%s' "$OUT" | python3 -c "import json,sys; d=json.load(sys.stdin); print(any('integraciones:' in o and '(~/.tycon/config.json)' in o for o in d['ok']))" 2>/dev/null)" = True ] && ok "doctor rotula el archivo de la máquina por su ruta real (~/.tycon/config.json)" || bad "doctor rotula mal el archivo: $(printf '%s' "$OUT" | python3 -c "import json,sys; d=json.load(sys.stdin); print([o for o in d['ok'] if 'integraciones' in o])" 2>/dev/null)"
  [ "$(printf '%s' "$OUT" | python3 -c "import json,sys; d=json.load(sys.stdin); print(any(o.startswith('perfil: full (~/.tycon/config.json)') for o in d['ok']))" 2>/dev/null)" = True ] && ok "doctor: el perfil de instalación con el mismo rótulo (perfil: full (~/.tycon/config.json))" || bad "doctor: el rótulo del perfil: $(printf '%s' "$OUT" | python3 -c "import json,sys; d=json.load(sys.stdin); print([o for o in d['ok'] if o.startswith('perfil')])" 2>/dev/null)"
  # el canal que quedó en el estado al terminar es el del plan (latest), y la línea de la versión no dice «el estado todavía dice»
  [ "$(state "d['channel']")" = latest ] && ok "el estado quedó con el canal del plan (latest)" || bad "el estado quedó con canal $(state "d['channel']")"
  [ "$(printf '%s' "$OUT" | python3 -c "import json,sys; d=json.load(sys.stdin); print(any(o.startswith('versión bajada') and 'canal latest' in o and 'todavía dice' not in o for o in d['ok']))" 2>/dev/null)" = True ] && ok "doctor: la línea de la versión dice canal latest, sin estado atrasado" || bad "doctor: la línea de la versión: $(printf '%s' "$OUT" | python3 -c "import json,sys; d=json.load(sys.stdin); print([o for o in d['ok'] if o.startswith('versión')])" 2>/dev/null)"
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
  # (c) un fallo justo después de fundir: la configuración propia vuelve EXACTAMENTE a como estaba (acá existía: traía el
  # permiso de GitHub) y la vieja también; y el diario con ese texto se escribió sólo para el usuario
  clone_machine_g "$BASE/lab28yb"
  printf '%s' "permiso-lab-28y" | harness config set github.token >/dev/null 2>&1 || bad "config set github.token falló"
  CFG0="$(cat "$LAB_HOME/.tycon/config.json")"
  OUT="$(TYCON_MIGRATE_FAIL_AFTER=config-moved harness migrate --to-home 2>&1)"; RC=$?
  [ "$RC" = 1 ] && ok "con un fallo tras «config-moved», la mudanza sale 1" || bad "el fallo tras config-moved: rc $RC: $OUT"
  [ "$(cat "$LAB_HOME/.tycon/config.json")" = "$CFG0" ] && ok "…y ~/.tycon/config.json volvió byte a byte a como estaba (el permiso, sin el perfil)" || bad "config.json tras el fallo: $(cat "$LAB_HOME/.tycon/config.json")"
  [ ! -L "$LAB_HOME/.claude/tycon.json" ] && [ "$(j "$LAB_HOME/.claude/tycon.json" "d['integrations']['clockify']")" = False ] && ok "…y ~/.claude/tycon.json volvió a ser el archivo de antes" || bad "tycon.json: $(ls -l "$LAB_HOME/.claude/tycon.json" 2>&1)"
  [ "$(state "d['sources'][0].get('kind','tree')")" != release ] && ok "…la máquina sigue siendo un clon" || bad "la máquina quedó release tras el fallo"
  grep -q "diario .*migrate.json" "$(LOG)" && ok "…el diario se escribió (y se cerró)" || bad "el registro no habla del diario"
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
  # el modo del diario: se mira en una corrida cortada justo después de anotarlo (queda en el disco)
  clone_machine_g "$BASE/lab28yd"
  printf '%s' "permiso-lab-28y" | harness config set github.token >/dev/null 2>&1
  OUT="$(TYCON_MIGRATE_DIE_AT=start harness_cut migrate --to-home 2>&1)"; RC=$?
  [ "$RC" = 137 ] || bad "el corte en start: rc $RC: $OUT"
  # el modo 0600 es de POSIX: en Windows no se aplica y el modo que se lee (666) no dice quién puede leer el archivo
  case "$(uname -s)" in
    MINGW*|MSYS*|CYGWIN*) echo "  ⏭    — el diario de la mudanza en 0600 NO MEDIDO en Windows: Windows no tiene los permisos de archivo de POSIX (chmod no cambia nada)" ;;
    *)
      PERM="$(python3 -c 'import os,sys; print(oct(os.stat(sys.argv[1]).st_mode & 0o777)[2:])' "$(JOURNAL)" 2>/dev/null)"
      [ "$PERM" = 600 ] && ok "el diario de la mudanza (que guarda el texto de config.json, con el permiso) queda 0600" || bad "el diario quedó con permisos $PERM" ;;
  esac
  harness startup >/dev/null 2>&1
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
  # (d) un perfil ROTO en el clon: precondición fallida, 1, HOME idéntica; sin perfil: «nada que pasar» y la mudanza sigue
  clone_machine_g "$BASE/lab28yc"
  printf '{ "integrations": { "engram": "si" } }\n' > "$LAB_TREE/perfil-equipo.json"
  H0="$(harness_lab_home_hash)"
  OUT="$(harness migrate --to-home 2>&1)"; RC=$?
  [ "$RC" = 1 ] && ok "con el perfil roto sale 1" || bad "perfil roto: rc $RC: $OUT"
  case "$OUT" in *perfil-equipo.json*engram*|*engram*perfil-equipo.json*) ok "…y nombra el archivo y la clave" ;; *) bad "no nombra el perfil roto: $OUT" ;; esac
  [ "$(harness_lab_home_hash)" = "$H0" ] && ok "…y la HOME quedó idéntica" || bad "la HOME cambió con el perfil roto"
  rm -f "$LAB_TREE/perfil-equipo.json"
  OUT="$(harness migrate --to-home --dry-run 2>&1)"
  case "$OUT" in *"perfil del equipo: el clon no trae team-profile.json (ni perfil-equipo.json, el nombre de antes) — nada que pasar"*) ok "sin perfil, el plan lo dice y sigue" ;; *) bad "sin perfil el plan dice otra cosa: $(printf '%s\n' "$OUT" | grep -i perfil)" ;; esac
  OUT="$(harness migrate --to-home 2>&1)"; RC=$?
  [ "$RC" = 0 ] && [ "$(state "d['sources'][0]['kind']")" = release ] && ok "sin perfil la mudanza completa igual" || bad "sin perfil: rc $RC: $OUT"
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
fi

# ───────────────────────────────────────────── T28r ──────────────────────────────────────────
# La raíz de los repos: una máquina sin raíz declarada la deduce de los repos al lado del clon. Mudado el
# arnés a ~/.tycon, al lado no hay nada y la máquina queda «sin raíz» (el aviso diario de engram deja de chequear). La
# mudanza anota esa carpeta en paths.repos si la raíz sale de ahí y no está declarada; con una raíz declarada no la
# pisa; y una carpeta sin otros repos no se anota.
if suite_part 2 && runs T28r; then
  echo "T28r · la raíz de los repos: la mudanza anota la carpeta del clon si de ahí salía; no pisa una declarada; no anota una carpeta sin repos"
  unset TYCON_REPOS_ROOT   # la raíz explícita del que corre la suite no entra al laboratorio
  same_dir() { python3 -c 'import os,sys; sys.exit(0 if os.path.realpath(sys.argv[1])==os.path.realpath(sys.argv[2]) else 1)' "$1" "$2"; }
  clone_machine "$BASE/lab28r"
  CLONES="$(dirname "$LAB_TREE")"
  # (a) el clon solo en su carpeta: nada que anotar
  OUT="$(harness migrate --to-home --dry-run 2>&1)"; RC=$?
  [ "$RC" = 0 ] && ok "(a) --dry-run sale 0" || bad "(a) --dry-run rc $RC: $OUT"
  case "$OUT" in *"→ paths.repos"*) bad "(a) con el clon solo en su carpeta el plan anota una raíz sin repos: $(printf '%s\n' "$OUT" | grep 'raíz de repos')" ;; *) ok "(a) con el clon solo en su carpeta el plan no anota raíz (sería una carpeta sin repos)" ;; esac
  # (b) un repo de trabajo al lado del clon: la raíz sale de ahí → el plan lo dice y la mudanza la anota
  mkdir -p "$CLONES/ProductoA" && git -C "$CLONES/ProductoA" init -q
  OUT="$(harness migrate --to-home --dry-run 2>&1)"; RC=$?
  case "$OUT" in *"raíz de repos: "*"→ paths.repos"*) ok "(b) con un repo al lado del clon, el plan dice que anota la raíz en paths.repos" ;; *) bad "(b) el plan no anota la raíz: $(printf '%s\n' "$OUT" | grep 'raíz de repos' || echo '(sin línea)')" ;; esac
  OUT="$(harness migrate --to-home 2>&1)"; RC=$?
  [ "$RC" = 0 ] && ok "(b) migrate --to-home sale 0" || bad "(b) migrate rc $RC: $OUT"
  W="$(j "$LAB_HOME/.tycon/config.json" "d['paths']['repos']")"
  [ -n "$W" ] && same_dir "$W" "$CLONES" && ok "(b) ~/.tycon/config.json trae paths.repos = la carpeta del clon" || bad "(b) paths.repos no quedó: «${W}» (config: $(python3 -c 'import json,sys; print(sorted(json.load(open(sys.argv[1])).get("paths",{}).keys()))' "$LAB_HOME/.tycon/config.json" 2>&1))"
  [ "$(j "$LAB_HOME/.tycon/config.json" "d['install']['profile']")" = full ] && ok "(b) …sin perder lo demás de la configuración" || bad "(b) la configuración perdió install.profile"
  case "$OUT" in *"raíz de repos: "*"anotada en"*) ok "(b) la salida lo cuenta" ;; *) bad "(b) la salida no cuenta la raíz anotada: $OUT" ;; esac
  OUT="$(HOME="$LAB_HOME" node "$(NEW_TREE)/scripts/lib/repos-root.js" < /dev/null 2>&1)"
  case "$OUT" in *"fuente: el archivo de la máquina"*) ok "(b) después de mudar, repos-root la lee del archivo de la máquina" ;; *) bad "(b) repos-root después de mudar: $OUT" ;; esac
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
  # (c) una raíz ya declarada no se pisa
  clone_machine "$BASE/lab28r2"
  CLONES="$(dirname "$LAB_TREE")"
  mkdir -p "$CLONES/ProductoA" && git -C "$CLONES/ProductoA" init -q
  DECL="$BASE/lab28r2/mis-repos"; mkdir -p "$DECL"
  printf '{ "install": { "profile": "full" }, "paths": { "repos": "%s" } }\n' "$DECL" > "$LAB_HOME/.claude/tycon.json"
  OUT="$(harness migrate --to-home --dry-run 2>&1)"
  case "$OUT" in *"raíz de repos: ya declarada"*) ok "(c) con la raíz declarada, el plan dice que no se toca" ;; *) bad "(c) el plan con la raíz declarada: $(printf '%s\n' "$OUT" | grep 'raíz de repos' || echo '(sin línea)')" ;; esac
  OUT="$(harness migrate --to-home 2>&1)"; RC=$?
  [ "$RC" = 0 ] && [ "$(j "$LAB_HOME/.tycon/config.json" "d['paths']['repos']")" = "$DECL" ] && ok "(c) la mudanza deja la raíz declarada como estaba" || bad "(c) rc $RC, paths.repos = $(j "$LAB_HOME/.tycon/config.json" "d['paths'].get('repos')")"
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
fi

# ───────────────────────────────────────────── T29 ───────────────────────────────────────────�
if suite_part 2 && runs T29; then
  echo "T29 · el clon de la persona no se toca, y declarado como el que se mantiene, doctor lo nombra"
  clone_machine "$BASE/lab29"
  C0="$(clone_hash)"
  OUT="$(harness migrate --to-home 2>&1)"; RC=$?
  [ "$RC" = 0 ] || bad "migrate --to-home rc $RC: $OUT"
  [ "$(clone_hash)" = "$C0" ] && ok "el clon (árbol y .git) quedó idéntico" || bad "el clon cambió"
  [ -d "$LAB_TREE/.git" ] && ok "…y sigue donde estaba" || bad "el clon ya no está en $LAB_TREE"
  OUT="$(harness doctor 2>&1)"
  case "$OUT" in *"sin clon declarado"*paths.maintained*) ok "doctor: sin clon declarado, dice cómo declararlo" ;; *) bad "doctor no habla del clon mantenido: $OUT" ;; esac
  printf '%s' "$LAB_TREE" | harness config set paths.maintained >/dev/null 2>&1 || bad "config set paths.maintained falló"
  OUT="$(harness doctor 2>&1)"
  case "$(printf '%s\n' "$OUT" | slash_text)" in *"clon que esta máquina mantiene"*"$LAB_TREE"*) ok "doctor nombra el clon que la máquina mantiene" ;; *) bad "doctor no nombra el clon mantenido: $OUT" ;; esac
  [ "$(clone_hash)" = "$C0" ] && ok "…y doctor tampoco lo tocó" || bad "doctor cambió el clon"
  # el freno de producción de ANTES de la mudanza: instalado desde un clon, su origen fijado no trae `repo`; anda por
  # los enlaces y doctor pide reinstalarlo. Con el freno nuevo (con `repo`), nada que decir. Raíz de sistema falsa (TYCON_PROD_ROOT)
  SYS="$BASE/lab29/sys"; mkdir -p "$SYS/opt/tycon/hooks" "$SYS/opt/tycon/production"; printf '// freno\n' > "$SYS/opt/tycon/hooks/prod-access-guard.js"
  printf '{ "url": "https://dev.azure.com/acme/x/_git/x", "org": "https://dev.azure.com/acme", "fijado": "2026-09-15T00:00:00Z" }\n' > "$SYS/opt/tycon/production/trusted-origin.json"
  OUT="$(TYCON_PROD_ROOT="$SYS" harness doctor 2>&1)"
  case "$OUT" in *"freno de producción instalado"*"anterior a la mudanza"*install-guard.sh*) ok "doctor: el freno viejo sigue por los enlaces y pide reinstalarlo (con el comando)" ;; *) bad "doctor no habla del freno viejo: $OUT" ;; esac
  printf '{ "url": "https://github.com/lab-org/arnes-lab", "org": "github:lab-org/arnes-lab", "repo": "lab-org/arnes-lab", "fijado": "2026-10-08T00:00:00Z" }\n' > "$SYS/opt/tycon/production/trusted-origin.json"
  OUT="$(TYCON_PROD_ROOT="$SYS" harness doctor 2>&1)"
  case "$OUT" in *"anterior a la mudanza"*) bad "doctor sigue hablando del freno viejo con el freno nuevo instalado" ;; *) ok "con el freno reinstalado (origen con repo), doctor no dice nada del freno" ;; esac
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
fi

# ───────────────────────────────────────────── T32 ───────────────────────────────────────────�
if suite_part 2 && runs T32; then
  echo "T32 · install.home: tycon en el perfil: el arranque migra una vez; la precondición reintenta; el fallo durante queda failed"
  clone_machine "$BASE/lab32"
  # (0) la llave en `claude` (o sin valor): el arranque no muda nada ni lo intenta; una llave ROTA se dice y tampoco muda
  printf '{ "install": { "profile": "full", "home": "claude" } }\n' > "$LAB/lab-profile.json"
  harness startup >/dev/null 2>&1
  [ "$(state "d['sources'][0].get('kind','tree')")" != release ] && [ "$(grep -c "mudanza" "$(LOG)")" = 0 ] && ok "install.home: claude — el arranque no muda ni lo intenta" || bad "con install.home claude: kind=$(state "d['sources'][0].get('kind','tree')") log=$(grep mudanza "$(LOG)" | head -2)"
  printf '{ "install": { "profile": "full", "home": "casa" } }\n' > "$LAB/lab-profile.json"
  harness startup >/dev/null 2>&1
  [ "$(state "d['sources'][0].get('kind','tree')")" != release ] && grep -q "install.home no se pudo leer" "$(LOG)" && ok "install.home rota: no muda y el registro dice por qué" || bad "con install.home rota: kind=$(state "d['sources'][0].get('kind','tree')") log=$(grep -i "install.home" "$(LOG)" | head -2)"
  # el perfil del equipo con la llave prendida
  printf '{ "install": { "profile": "full", "home": "tycon" } }\n' > "$LAB/lab-profile.json"

  # (a) sin credencial: la precondición falla, se avisa, y se reintenta en la sesión siguiente
  harness_lab_release_control '{ "auth": "token:secreto-de-laboratorio" }'
  OUT="$(harness startup 2>&1)"; RC=$?
  [ "$RC" = 0 ] && ok "arranque sin credencial: sale 0" || bad "arranque sin credencial: rc $RC: $OUT"
  [ "$(state "d['sources'][0].get('kind','tree')")" != release ] && ok "…no migró" || bad "migró sin credencial"
  case "$(state "d.get('notice')")" in *mudanza*github.token*|*github.token*mudanza*) ok "…y el aviso dice la acción (github.token)" ;; *) bad "el aviso no habla de la mudanza ni de la credencial: $(state "d.get('notice')")" ;; esac
  [ "$(state "d.get('migrate_home')")" = None ] && ok "…sin marcar failed (una precondición no es un fallo)" || bad "marcó migrate_home: $(state "d.get('migrate_home')")"
  harness startup >/dev/null 2>&1
  [ "$(grep -c "mudanza" "$(LOG)")" -ge 2 ] && ok "la sesión siguiente lo volvió a intentar" || bad "no reintentó: $(grep mudanza "$(LOG)")"

  # (b) con la credencial (repo público): migra sola, una vez
  harness_lab_release_control '{ "auth": "none" }'
  OUT="$(harness startup 2>&1)"; RC=$?
  [ "$RC" = 0 ] && [ "$(state "d['sources'][0]['kind']")" = release ] && ok "con la credencial el arranque migró solo" || bad "el arranque no migró: rc $RC: $OUT · $(cat "$(STATE_FILE)" | head -c 300)"
  [ -f "$(NEW_STATE)" ] && ok "…el estado en ~/.tycon/state" || bad "el estado no está en ~/.tycon/state"
  case "$(state "d.get('notice')")" in *mudanza*) bad "el aviso de la mudanza se arrastra: $(state "d.get('notice')")" ;; *) ok "…y el aviso de la precondición se fue" ;; esac
  N="$(grep -c "mudanza: la máquina pasó a" "$(LOG)")"
  harness startup >/dev/null 2>&1
  [ "$(grep -c "mudanza: la máquina pasó a" "$(LOG)")" = "$N" ] && ok "una máquina release no vuelve a migrar" || bad "volvió a migrar"
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null

  # (c) un fallo DURANTE (el aplicador del árbol nuevo falla): deshace, queda failed, no se reintenta solo; a mano sí
  clone_machine "$BASE/lab32c"
  printf '{ "install": { "profile": "full", "home": "tycon" } }\n' > "$LAB/lab-profile.json"
  OUT="$(LAB_APPLIER_FAIL=1 harness startup 2>&1)"; RC=$?
  [ "$RC" = 0 ] && ok "arranque con el aplicador roto: sale 0" || bad "arranque con el aplicador roto: rc $RC: $OUT"
  [ "$(j "$(OLD_STATE)" "d['sources'][0].get('kind','tree')")" != release ] && [ ! -e "$LAB_HOME/.tycon/state" ] && ok "…la mudanza se deshizo: la máquina sigue siendo un clon" || bad "no se deshizo: $(cd "$LAB_HOME" && find .tycon -maxdepth 1 2>/dev/null | tr '\n' ' ')"
  [ "$(j "$(OLD_STATE)" "d['migrate_home']['status']")" = failed ] && ok "…y quedó failed" || bad "sin failed: $(j "$(OLD_STATE)" "d.get('migrate_home')")"
  case "$(j "$(OLD_STATE)" "d.get('notice')")" in *mudanza*) ok "…con su aviso" ;; *) bad "sin aviso de la mudanza fallida: $(j "$(OLD_STATE)" "d.get('notice')")" ;; esac
  N="$(grep -c "mudanza: diario" "$(LOG)")"
  harness startup >/dev/null 2>&1
  [ "$(grep -c "mudanza: diario" "$(LOG)")" = "$N" ] && [ "$(j "$(OLD_STATE)" "d['sources'][0].get('kind','tree')")" != release ] && ok "la sesión siguiente NO reintentó sola" || bad "reintentó sola tras el fallo"
  OUT="$(harness doctor 2>&1)"
  case "$OUT" in *mudanza*fall*) ok "doctor muestra la mudanza fallida" ;; *) bad "doctor no muestra la mudanza fallida: $OUT" ;; esac
  OUT="$(harness migrate --to-home 2>&1)"; RC=$?
  [ "$RC" = 0 ] && [ "$(state "d['sources'][0]['kind']")" = release ] && ok "a mano sí: migrate --to-home sale 0 y la máquina es release" || bad "a mano: rc $RC: $OUT"
  [ "$(state "d.get('migrate_home')")" = None ] || [ "$(state "d['migrate_home']['status']")" = done ] && ok "…y el failed se limpió" || bad "migrate_home sigue: $(state "d.get('migrate_home')")"
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
fi

# ══ T13: la mudanza con repo del equipo ═══════════════════════════════════════════════════════════
# El repo del equipo sale de `--team` o de la clave `team` del public-repos.json del clon; el plan lo dice; sin acceso, la
# mudanza no arranca (1, HOME idéntica); con la capa apilada, el perfil del clon NO se funde en ~/.tycon/config.json (el
# profileFold queda `skipped`), explain lee ado.org con origen perfil, y el estado trae team con el commit.
if suite_part 2 && runs T13; then
  echo "T13 · la mudanza con el repo del equipo: la clave del clon o --team, el plan, sin acceso 1, la capa apilada y el perfil sin fundir"
  team_profile_13() { printf '{ "ado": { "org": "https://dev.azure.com/acme" }, "integrations": { "clockify": true, "engram": true, "nightly": true }, "update": { "channel": "latest", "apply": "auto", "source": "internal" }, "packs": { "default": "all" }, "install": { "profile": "full" } }\n' > "$1/perfil-equipo.json"; }
  explain_key() { # explain_key <árbol> <sección> <clave>  → «valor origen»
    node "$1/scripts/lib/tycon-config.js" explain --json 2>/dev/null | python3 -c '
import json,sys
d=json.load(sys.stdin); s,c=sys.argv[1],sys.argv[2]; print("%s %s" % (json.dumps(d["valores"][s][c]), d["origenes"]["%s.%s" % (s,c)]))' "$2" "$3"
  }
  harness_lab_create "$BASE/lab13"
  export TYCON_PROFILE=
  team_profile_13 "$LAB_TREE"
  harness_lab_release_server
  harness_lab_publish_stable 2026.10.08.1
  harness_lab_team_repo
  harness_lab_team_server
  harness install --yes >"$BASE/lab13/install.out" 2>&1 || bad "la instalación desde el clon falló: $(tail -3 "$BASE/lab13/install.out" | tr '\n' ' ')"
  # (a) --team mal formado: 2, sin escribir, antes de la red
  H0="$(harness_lab_home_hash)"
  OUT="$(harness migrate --to-home --dry-run --team sin-barra 2>&1)"; RC=$?
  [ "$RC" = 2 ] && ok "--team sin forma sale 2" || bad "--team sin forma: rc $RC: $OUT"
  case "$OUT" in *"org/nombre"*) ok "…diciendo la forma" ;; *) bad "no dice la forma: $OUT" ;; esac
  # (b) sin repo del equipo declarado en ningún lado: el plan funde el perfil, sin línea de capa
  OUT="$(harness migrate --to-home --dry-run 2>&1)"; RC=$?
  [ "$RC" = 0 ] && ok "sin equipo: --dry-run sale 0" || bad "sin equipo: rc $RC: $OUT"
  case "$OUT" in *"capa del equipo"*) bad "sin equipo declarado el plan habla de la capa: $OUT" ;; *"como valores de la máquina"*) ok "sin equipo: el plan funde el perfil (tanda G)" ;; *) bad "sin equipo: el plan no funde el perfil: $OUT" ;; esac
  # (c) la clave `team` del clon: el plan nombra la capa y dice que el perfil no se funde; sin escribir
  harness_lab_team_set_clone_key
  OUT="$(harness migrate --to-home --dry-run 2>&1)"; RC=$?
  [ "$RC" = 0 ] && ok "con la clave del clon: --dry-run sale 0" || bad "con la clave: rc $RC: $OUT"
  case "$OUT" in *"capa del equipo $LAB_TEAM @ "*"2 archivo(s)"*) ok "el plan nombra la capa con el valor de la clave y sus 2 archivos" ;; *) bad "el plan no nombra la capa: $OUT" ;; esac
  case "$OUT" in *"perfil del equipo: viaja en la capa del equipo ($LAB_TEAM), no se funde"*) ok "el plan dice que el perfil viaja en la capa y no se funde" ;; *) bad "el plan no dice que el perfil no se funde: $OUT" ;; esac
  case "$OUT" in *"como valores de la máquina"*) bad "el plan sigue fundiendo el perfil con capa: $OUT" ;; *) ok "…y no habla de fundirlo" ;; esac
  [ "$(harness_lab_home_hash)" = "$H0" ] && ok "--dry-run no escribió nada" || bad "--dry-run escribió"
  # (d) repo del equipo mudo (el permiso no lo ve): la mudanza no arranca, 1, HOME idéntica
  harness_lab_release_control "{ \"auth\": \"none\", \"auth_by_repo\": { \"$LAB_TEAM\": \"token:permiso-equipo-13\" } }"
  OUT="$(harness migrate --to-home 2>&1)"; RC=$?
  [ "$RC" = 1 ] && ok "sin acceso al repo del equipo: migrate sale 1" || bad "sin acceso: rc $RC: $OUT"
  case "$OUT" in *"$LAB_TEAM"*"no está o no se ve"*) ok "…nombrando el repo del equipo que no se ve" ;; *) bad "no nombra el repo que no se ve: $OUT" ;; esac
  case "$OUT" in *"Contents: read sobre los repos "*"$LAB_TEAM"*) ok "…y la acción nombra los dos repos" ;; *) bad "la acción no nombra los dos repos: $OUT" ;; esac
  [ "$(harness_lab_home_hash)" = "$H0" ] && ok "…sin escribir nada (HOME idéntica)" || bad "sin acceso escribió"
  harness_lab_release_control '{ "auth": "none" }'
  # (d bis) un public-repos.json del clon ILEGIBLE no es «sin equipo»: precondición fallida, HOME idéntica
  cp "$LAB_TREE/scripts/publishing/public-repos.json" "$BASE/lab13/public-repos.bak"
  printf '{ roto\n' > "$LAB_TREE/scripts/publishing/public-repos.json"
  OUT="$(harness migrate --to-home 2>&1)"; RC=$?
  [ "$RC" = 1 ] && ok "public-repos.json del clon ilegible: migrate sale 1 (precondición, no una opción mal escrita)" || bad "ilegible: rc $RC: $OUT"
  case "$OUT" in *"no se lee como JSON"*) ok "…diciendo que no se lee" ;; *) bad "no lo dice: $OUT" ;; esac
  [ "$(harness_lab_home_hash)" = "$H0" ] && ok "…sin escribir nada" || bad "ilegible escribió"
  cp "$BASE/lab13/public-repos.bak" "$LAB_TREE/scripts/publishing/public-repos.json"
  # (d ter) la versión pública que trae una ruta de la capa: la mudanza no arranca, 1, HOME idéntica y sin pedir el comprimido del equipo
  harness_lab_publish_stable 2026.10.08.2 perfil-equipo.json '{ "integrations": { "engram": false } }'
  N1="$(grep -c -- "/repos/$LAB_TEAM/tarball/" "$LAB_RELEASE_LOG" 2>/dev/null || echo 0)"
  OUT="$(harness migrate --to-home 2>&1)"; RC=$?
  [ "$RC" = 1 ] && ok "versión que trae perfil-equipo.json: migrate sale 1" || bad "colisión: rc $RC: $OUT"
  case "$OUT" in *"trae perfil-equipo.json"*"choca con la capa del equipo"*) ok "…nombrando la ruta que choca" ;; *) bad "no nombra la ruta: $OUT" ;; esac
  [ "$(grep -c -- "/repos/$LAB_TEAM/tarball/" "$LAB_RELEASE_LOG" 2>/dev/null || echo 0)" = "$N1" ] && ok "…sin pedir el comprimido del equipo (el choque se mira antes de bajar)" || bad "pidió el comprimido del equipo pese al choque"
  [ "$(harness_lab_home_hash)" = "$H0" ] && ok "…y sin escribir nada" || bad "colisión escribió"
  rm -f "$LAB_AUTHOR_TREE/perfil-equipo.json"   # la versión siguiente ya no trae la ruta de la capa
  harness_lab_publish_stable 2026.10.08.3 CHANGES "sin la ruta de la capa"
  # (e) la mudanza entera: la capa apilada, el perfil sin fundir, explain con origen perfil, el estado con team
  BEFORE_ADO="$(explain_key "$LAB_TREE" ado org)"
  OUT="$(harness migrate --to-home 2>&1)"; RC=$?
  [ "$RC" = 0 ] && ok "migrate --to-home sale 0" || bad "migrate rc $RC: $OUT"
  case "$OUT" in *"perfil del equipo: viaja en la capa del equipo ($LAB_TEAM), no se funde"*) ok "la salida dice que el perfil viajó en la capa" ;; *) bad "la salida no habla del perfil: $OUT" ;; esac
  case "$OUT" in *"capa del equipo $LAB_TEAM @ "*"2 archivo(s)"*) ok "la salida cuenta la capa apilada" ;; *) bad "la salida no cuenta la capa: $OUT" ;; esac
  NEW="$LAB_HOME/.tycon/harness"
  [ -f "$NEW/perfil-equipo.json" ] && [ -f "$NEW/scripts/metrics/corridas-buzon.json" ] && [ -f "$NEW/.tycon-team.json" ] && ok "los dos archivos de la capa y su manifiesto están en ~/.tycon/harness" || bad "falta algo de la capa en $NEW: $(ls -a "$NEW" 2>/dev/null | tr '\n' ' ')"
  case "$(explain_key "$NEW" ado org)" in *acme*" perfil") ok "explain del árbol nuevo: ado.org de la capa con origen perfil" ;; *) bad "explain ado.org: $(explain_key "$NEW" ado org) (antes: $BEFORE_ADO)" ;; esac
  case "$(explain_key "$NEW" integraciones engram)" in "true perfil") ok "…engram prendida con origen perfil (no maquina)" ;; *) bad "engram: $(explain_key "$NEW" integraciones engram)" ;; esac
  # el perfil del CLON prendía clockify; la capa no: si se hubiera fundido, clockify sería «true maquina»
  case "$(explain_key "$NEW" integraciones clockify)" in *" maquina"|*" perfil") bad "clockify del CLON llegó a la máquina (el perfil del clon se fundió): $(explain_key "$NEW" integraciones clockify)" ;; "false apagado") ok "clockify (sólo en el perfil del clon) no se fundió: queda apagada por defecto" ;; *) bad "clockify inesperada: $(explain_key "$NEW" integraciones clockify)" ;; esac
  CFG="$LAB_HOME/.tycon/config.json"
  if [ -f "$CFG" ]; then
    case "$(cat "$CFG")" in *'"ado"'*|*'"engram"'*) bad "config.json trae claves del perfil (se fundió): $(cat "$CFG")" ;; *) ok "config.json sin las claves del perfil" ;; esac
  else ok "config.json sin las claves del perfil (no hace falta ninguno)"; fi
  STATE="$LAB_HOME/.tycon/state/harness-state.json"
  [ "$(j "$STATE" "d['team']['repo']")" = "$LAB_TEAM" ] && [ "$(j "$STATE" "d['team']['commit']")" = "$(harness_lab_team_head)" ] && [ "$(j "$STATE" "d['team']['files']")" = 2 ] && ok "el estado trae team con el repo, el commit y los 2 archivos" || bad "el estado no trae team: $(j "$STATE" "d.get('team')")"
  [ "$(j "$STATE" "d['sources'][0]['kind']")" = release ] && ok "…y la máquina es release" || bad "no es release"
  JOURNAL="$LAB_HOME/.tycon/migrate.json"
  [ -f "$JOURNAL" ] && bad "el diario quedó: $(cat "$JOURNAL")" || ok "el diario se borró al terminar"
  OUT="$(node "$NEW/scripts/setup/harness.js" doctor 2>&1)"
  case "$OUT" in *"perfil:"*) ok "doctor del árbol nuevo sigue diciendo el perfil" ;; *) bad "doctor sin línea del perfil: $OUT" ;; esac
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
fi

# ══ T14: el clon viejo, de antes del lector de team-repos.json ═══════════════════════════════════════════════════════
# Un clon anterior a scripts/lib/team-repos.js se muda con una capa que trae team-repos.json: si las precondiciones
# juzgaran la capa con los lectores DEL CLON, frenarían («la versión que va a quedar no trae su lector … la capa no se apila»). El
# plan dice que la capa se valida con la versión que baja, y la mudanza la juzga con los lectores de esa versión, después
# de bajarla y antes de escribir nada: una capa válida se apila; una que esa versión rechaza sigue frenando, con la HOME idéntica.
if suite_part 2 && runs T14; then
  echo "T14 · el clon sin el lector de team-repos.json: el plan y la mudanza validan la capa con la versión que baja; una capa inválida sigue frenando"
  harness_lab_create "$BASE/lab14"
  export TYCON_PROFILE=
  printf '{ "install": { "profile": "full" } }\n' > "$LAB_TREE/perfil-equipo.json"   # el clon contesta la pregunta del perfil (como T13)
  harness_lab_release_server
  harness_lab_publish_stable 2026.10.08.1
  harness_lab_team_repo
  repos_14() { printf '{ "version": 1, "public": { "platform": "github", "org": "acme", "repo": "arnes" }, "profile": { "platform": "github", "org": "acme", "repo": "perfil" }, "operations": { "platform": "github", "org": "acme", "repo": "operaciones" }%s }\n' "$1" > "$LAB_AUTHOR_TEAM/team-repos.json"; }
  repos_14 ""
  harness_lab_team_publish "team-repos.json en la capa"
  harness_lab_team_server
  harness install --yes >"$BASE/lab14/install.out" 2>&1 || bad "la instalación desde el clon falló: $(tail -3 "$BASE/lab14/install.out" | tr '\n' ' ')"
  harness_lab_team_set_clone_key
  # el clon es de antes del lector: la versión publicada sí lo trae
  rm -f "$LAB_TREE/scripts/lib/team-repos.js"
  [ -f "$LAB_AUTHOR_TREE/scripts/lib/team-repos.js" ] && ok "la versión publicada trae el lector y el clon no" || bad "la versión publicada no trae scripts/lib/team-repos.js"
  H0="$(harness_lab_home_hash)"
  # (a) el plan: sale 0, nombra la capa con sus 3 archivos y dice que team-repos.json se valida con la versión que baja
  OUT="$(harness migrate --to-home --dry-run 2>&1)"; RC=$?
  [ "$RC" = 0 ] && ok "(a) --dry-run sale 0 aunque el clon no traiga el lector" || bad "(a) dry-run rc $RC: $OUT"
  case "$OUT" in *MODULE_NOT_FOUND*|*"no trae su lector"*) bad "(a) el plan juzgó con el lector del clon: $OUT" ;; *) ok "(a) …sin juzgar con el lector del clon" ;; esac
  case "$OUT" in *"capa del equipo $LAB_TEAM @ "*"3 archivo(s)"*) ok "(a) el plan nombra la capa y sus 3 archivos" ;; *) bad "(a) el plan no nombra la capa: $OUT" ;; esac
  case "$OUT" in *"valida: "*"team-repos.json de la capa con los lectores de la versión 2026.10.08.1 (la que baja)"*) ok "(a) …y dice que team-repos.json se valida con la versión que baja" ;; *) bad "(a) el plan no dice con qué se valida: $OUT" ;; esac
  [ "$(harness_lab_home_hash)" = "$H0" ] && ok "(a) --dry-run no escribió nada" || bad "(a) --dry-run escribió"
  # (b) una capa que la versión que baja rechaza (una clave que su lector no admite): 1, nombrando el archivo, sin escribir nada
  repos_14 ', "owners": ["x"]'
  harness_lab_team_publish "team-repos.json que la versión rechaza"
  OUT="$(harness migrate --to-home 2>&1)"; RC=$?
  [ "$RC" = 1 ] && ok "(b) capa inválida para la versión que baja: migrate sale 1" || bad "(b) rc $RC: $OUT"
  case "$OUT" in *"team-repos.json de la capa"*"owners"*"la capa no se apila"*) ok "(b) …nombrando la clave que esa versión rechaza" ;; *) bad "(b) no dice por qué: $OUT" ;; esac
  case "$(printf '%s\n' "$OUT" | slash_text)" in *"$LAB_TREE"*) bad "(b) juzgó con el clon: $OUT" ;; *) ok "(b) …juzgada con la versión bajada, no con el clon" ;; esac
  [ "$(harness_lab_home_hash)" = "$H0" ] && ok "(b) …y la HOME quedó idéntica (ni diario, ni incoming/, ni la capa)" || bad "(b) la HOME cambió: $(cd "$LAB_HOME" && find .tycon 2>/dev/null | head -5 | tr '\n' ' ')"
  [ "$(state "d['sources'][0].get('kind','tree')")" != release ] && ok "(b) …y la máquina sigue en el clon" || bad "(b) la máquina dejó el clon"
  # (c) la capa válida otra vez: la mudanza entera, con team-repos.json apilado
  repos_14 ""
  harness_lab_team_publish "team-repos.json válido otra vez"
  OUT="$(harness migrate --to-home 2>&1)"; RC=$?
  [ "$RC" = 0 ] && ok "(c) migrate --to-home sale 0 desde el clon sin el lector" || bad "(c) migrate rc $RC: $OUT"
  NEW="$LAB_HOME/.tycon/harness"
  [ -f "$NEW/team-repos.json" ] && [ -f "$NEW/scripts/lib/team-repos.js" ] && [ -f "$NEW/.tycon-team.json" ] && ok "(c) team-repos.json, su lector y el manifiesto de la capa están en ~/.tycon/harness" || bad "(c) falta algo en $NEW: $(ls -a "$NEW" 2>/dev/null | tr '\n' ' ')"
  STATE="$LAB_HOME/.tycon/state/harness-state.json"
  [ "$(j "$STATE" "d['team']['commit']")" = "$(harness_lab_team_head)" ] && [ "$(j "$STATE" "d['team']['files']")" = 3 ] && ok "(c) el estado trae team con el commit de la punta y los 3 archivos" || bad "(c) el estado no trae team: $(j "$STATE" "d.get('team')")"
  [ "$(j "$STATE" "d['sources'][0]['kind']")" = release ] && ok "(c) …y la máquina es release" || bad "(c) no es release"
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
fi

# ───────────────────────────────────────────── T5 ────────────────────────────────────────────
# El nombre viejo del lugar (LEGACY_PLACE_NAME de place.js) se retira. `install` y la
# mudanza no lo crean; la regla del lugar de la versión nueva (la que corre el aplicador, install-tycon-hooks.sh, en
# cada instalación y en cada versión que llega) lo saca con un `unlink` sólo si es un enlace al lugar y lo registrado
# con él son sólo permisos, que se van en el mismo paso; lo dice una vez y `doctor` lo dice en una línea. Un enlace
# roto, una carpeta real o un hook registrado con él: queda, y `doctor` lo dice. `.tycon-pipeline` sigue (es la C2).
# T5c: la máquina mudada sin el nombre viejo arranca por la copia fija y por el respaldo en shell.
if suite_part 2 && runs T5; then
  echo "T5 · el nombre viejo del lugar: install y la mudanza no lo crean; la regla del lugar lo retira sólo si es un enlace al lugar con sólo permisos"
  clone_machine "$BASE/lab5"
  OLDN="$LAB_HOME/.claude/$VIEJO"; PLACEN="$LAB_HOME/.claude/$PLACE"
  gone() { [ ! -e "$1" ] && [ ! -L "$1" ]; }
  gone "$OLDN" && ok "install no crea el nombre viejo" || bad "install creó el nombre viejo: $(ls -la "$OLDN" 2>&1)"
  OUT="$(harness migrate --to-home 2>&1)"; RC=$?
  [ "$RC" = 0 ] && ok "la mudanza sale 0" || bad "la mudanza: rc $RC: $OUT"
  gone "$OLDN" && ok "la mudanza no crea el nombre viejo" || bad "la mudanza creó el nombre viejo: $(ls -la "$OLDN" 2>&1)"
  SETTINGS_0="$BASE/t5-settings.json"; cp "$TYCON_SETTINGS_PATH" "$SETTINGS_0"
  # la regla del lugar de la versión instalada, como la corre su aplicador (sin --home: la casa de la sesión)
  place_rule() { node "$(NEW_TREE)/scripts/lib/canonical-path.js" --ensure-link --clone "$(NEW_TREE)" 2>&1; }
  # (el bash de Git toma `/nombre/` por una ruta y se la cambia a python: los argumentos van tal cual)
  settings_has() { MSYS2_ARG_CONV_EXCL='*' python3 -c 'import json,sys; s=json.load(open(sys.argv[1], encoding="utf-8")); print(sum(json.dumps(s).count(x) for x in sys.argv[2:]))' "$TYCON_SETTINGS_PATH" "$@"; }
  perms() { python3 - "$TYCON_SETTINGS_PATH" "$@" <<'PY'
import json, sys
p, *items = sys.argv[1:]
s = json.load(open(p, encoding="utf-8"))
s.setdefault("permissions", {}).setdefault("allow", []).extend(items)
json.dump(s, open(p, "w", encoding="utf-8"), indent=2, ensure_ascii=False); open(p, "a").write("\n")
PY
  }
  allow_list() { python3 -c 'import json,sys; print("\n".join(json.load(open(sys.argv[1], encoding="utf-8")).get("permissions",{}).get("allow",[])))' "$TYCON_SETTINGS_PATH"; }

  # (a) un enlace al lugar y sólo permisos: uno con la forma vieja sola, otro con las dos formas
  make_link "$PLACEN" "$OLDN"
  perms "Bash(node ~/.claude/$VIEJO/scripts/setup/harness.js doctor)" "Bash(node ~/.claude/$VIEJO/scripts/x.js)" "Bash(node ~/.claude/$PLACE/scripts/x.js)"
  OUT="$(place_rule)"; RC=$?
  [ "$RC" = 0 ] && ok "(a) la regla del lugar sale 0" || bad "(a) rc $RC: $OUT"
  gone "$OLDN" && ok "(a) el enlace viejo se retiró" || bad "(a) el enlace viejo sigue: $(ls -la "$OLDN" 2>&1) — $OUT"
  [ -L "$PLACEN" ] && [ "$(cd "$PLACEN" && pwd -P)" = "$(cd "$(NEW_TREE)" && pwd -P)" ] && ok "(a) …y el lugar sigue apuntando a ~/.tycon/harness" || bad "(a) el lugar cambió: $(link_to "$PLACEN")"
  [ "$(settings_has "/$VIEJO/")" = 0 ] && ok "(a) ningún permiso nombra el nombre viejo" || bad "(a) quedan permisos con el nombre viejo: $(allow_list | tr '\n' ' ')"
  [ "$(allow_list | grep -cxF "Bash(node ~/.claude/$PLACE/scripts/setup/harness.js doctor)")" = 1 ] && ok "(a) el permiso que sólo tenía la forma vieja queda con la nueva" || bad "(a) se perdió el permiso: $(allow_list | tr '\n' ' ')"
  [ "$(allow_list | grep -cxF "Bash(node ~/.claude/$PLACE/scripts/x.js)")" = 1 ] && ok "(a) el que tenía las dos formas queda una vez" || bad "(a) el permiso con las dos formas: $(allow_list | tr '\n' ' ')"
  ls "$TYCON_SETTINGS_PATH".bak-retire-* >/dev/null 2>&1 && ok "(a) settings.json se respaldó antes de escribirlo" || bad "(a) sin respaldo de settings.json"
  [ "$(printf '%s\n' "$OUT" | grep -c "$VIEJO")" = 1 ] && ok "(a) lo dice en una línea" || bad "(a) la salida no lo dice en una línea: $OUT"
  S1="$(shasum -a 256 < "$TYCON_SETTINGS_PATH")"
  OUT="$(place_rule)"
  case "$OUT" in *"$VIEJO"*) bad "(a) la segunda corrida lo vuelve a decir: $OUT" ;; *) ok "(a) la segunda corrida no lo vuelve a decir" ;; esac
  [ "$(shasum -a 256 < "$TYCON_SETTINGS_PATH")" = "$S1" ] && gone "$OLDN" && ok "(a) …ni escribe nada" || bad "(a) la segunda corrida escribió"
  OUT="$(harness doctor 2>&1)"; JSON="$(harness doctor --json 2>/dev/null)"
  [ "$(printf '%s\n' "$OUT" | grep -c "$VIEJO")" = 1 ] && case "$OUT" in *"$VIEJO"*retir*) true ;; *) false ;; esac && ok "(a) doctor dice el retiro en una línea" || bad "(a) doctor: $(printf '%s\n' "$OUT" | grep "$VIEJO")"
  [ "$(printf '%s' "$JSON" | python3 -c 'import json,sys; print(len(json.load(sys.stdin).get("fail",[])))' 2>/dev/null)" = 0 ] && ok "(a) …y doctor no da rojo" || bad "(a) doctor da rojo: $JSON"

  # (b) un enlace roto: queda, y doctor lo dice
  cp "$SETTINGS_0" "$TYCON_SETTINGS_PATH"
  make_link "$LAB_HOME/no-existe" "$OLDN"
  OUT="$(place_rule)"
  [ -L "$OLDN" ] && [ "$(link_to "$OLDN")" = "$LAB_HOME/no-existe" ] && ok "(b) el enlace roto queda como estaba" || bad "(b) el enlace roto se tocó: $(ls -la "$OLDN" 2>&1) — $OUT"
  case "$(harness doctor 2>&1)" in *"$VIEJO"*colgado*) ok "(b) doctor lo dice" ;; *) bad "(b) doctor no dice el enlace roto: $(harness doctor 2>&1 | grep "$VIEJO")" ;; esac
  rm -f "$OLDN"

  # (c) una carpeta real: queda intacta, y doctor lo dice
  mkdir -p "$OLDN"; printf 'mío\n' > "$OLDN/nota.txt"
  OUT="$(place_rule)"
  [ -d "$OLDN" ] && [ ! -L "$OLDN" ] && [ "$(cat "$OLDN/nota.txt")" = "mío" ] && ok "(c) la carpeta real queda intacta" || bad "(c) la carpeta real se tocó — $OUT"
  case "$(harness doctor 2>&1)" in *"$VIEJO"*carpeta*) ok "(c) doctor lo dice" ;; *) bad "(c) doctor no dice la carpeta: $(harness doctor 2>&1 | grep "$VIEJO")" ;; esac
  rm -rf "$OLDN"

  # (d) un enlace al lugar con un hook registrado por él: es un uso; queda, el hook sigue, y doctor lo dice
  make_link "$PLACEN" "$OLDN"
  python3 - "$TYCON_SETTINGS_PATH" "$VIEJO" <<'PY'
import json, sys
p, old = sys.argv[1:3]
s = json.load(open(p, encoding="utf-8"))
s.setdefault("hooks", {}).setdefault("PreToolUse", []).append({"matcher": "Bash", "hooks": [{"type": "command", "command": "node \"$HOME/.claude/%s/scripts/hooks/lab-hook.js\"" % old}]})
s.setdefault("permissions", {}).setdefault("allow", []).append("Bash(node ~/.claude/%s/scripts/x.js)" % old)
json.dump(s, open(p, "w", encoding="utf-8"), indent=2, ensure_ascii=False); open(p, "a").write("\n")
PY
  S1="$(shasum -a 256 < "$TYCON_SETTINGS_PATH")"
  OUT="$(place_rule)"
  [ -L "$OLDN" ] && ok "(d) con un hook registrado, el enlace queda" || bad "(d) el enlace se retiró con un hook registrado — $OUT"
  [ "$(shasum -a 256 < "$TYCON_SETTINGS_PATH")" = "$S1" ] && ok "(d) …y settings.json no se tocó (ni el hook ni el permiso)" || bad "(d) settings.json cambió"
  case "$(harness doctor 2>&1)" in *"registrado por el nombre viejo: settings.json 2"*) ok "(d) doctor dice lo registrado por el nombre viejo" ;; *) bad "(d) doctor: $(harness doctor 2>&1 | grep -i registrado)" ;; esac
  rm -f "$OLDN"; cp "$SETTINGS_0" "$TYCON_SETTINGS_PATH"

  # el estado sigue en ~/.tycon/state (la carpeta del estado de siempre la mide T5b)
  [ -f "$LAB_HOME/.tycon/state/harness-state.json" ] && ok "el estado sigue en ~/.tycon/state" || bad "el estado no está en ~/.tycon/state"

  echo "T5c · la máquina mudada sin el nombre viejo arranca por la copia fija y por el respaldo en shell"
  gone "$OLDN" || bad "T5c precondición: el nombre viejo sigue"
  BOOT="$LAB_HOME/.tycon/state/harness"
  OUT="$(node "$BOOT/bootstrap.js" startup 2>&1)"; RC=$?
  [ "$RC" = 0 ] && ok "T5c la copia fija arranca (sale 0)" || bad "T5c la copia fija: rc $RC: $OUT"
  case "$OUT" in *"$VIEJO"*) bad "T5c la copia fija nombra el nombre viejo: $OUT" ;; *) ok "T5c …sin nombrar el nombre viejo" ;; esac
  fallback_lines() { local n; n="$(grep -c ' fallback: ' "$BOOT/startup.log" 2>/dev/null)"; printf '%s' "${n:-0}"; }
  N0="$(fallback_lines)"
  bash "$BOOT/bootstrap-fallback.sh" >/dev/null 2>&1; RC=$?
  LAST="$(grep ' fallback: ' "$BOOT/startup.log" 2>/dev/null | tail -1)"
  [ "$RC" = 0 ] && [ "$(fallback_lines)" -gt "$N0" ] && ok "T5c el respaldo en shell corre (sale 0 y anota su línea)" || bad "T5c el respaldo: rc $RC, línea «${LAST}»"
  case "$LAST" in *"no resuelve"*|*"$VIEJO"*) bad "T5c el respaldo no encontró el árbol: $LAST" ;; *) ok "T5c …y encontró el árbol sin el nombre viejo" ;; esac
  gone "$OLDN" && ok "T5c el arranque no vuelve a crear el nombre viejo" || bad "T5c el arranque creó el nombre viejo"
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null

  # la mudanza de una máquina que TIENE el nombre viejo (un enlace al lugar, con un permiso): no lo retira a mitad de
  # camino —así deshacerla no tiene que reponerlo—; lo deja llevando a ~/.tycon/harness y lo retira la corrida siguiente
  echo "T5 · la mudanza con el nombre viejo: no lo retira durante; lo retira la corrida siguiente"
  clone_machine "$BASE/lab5m"
  OLDN="$LAB_HOME/.claude/$VIEJO"; PLACEN="$LAB_HOME/.claude/$PLACE"
  make_link "$PLACEN" "$OLDN"
  perms "Bash(node ~/.claude/$VIEJO/scripts/x.js)"
  OUT="$(harness migrate --to-home 2>&1)"; RC=$?
  [ "$RC" = 0 ] && ok "(m) la mudanza sale 0" || bad "(m) la mudanza: rc $RC: $OUT"
  [ -L "$OLDN" ] && [ "$(cd "$OLDN" && pwd -P)" = "$(cd "$(NEW_TREE)" && pwd -P)" ] && ok "(m) la mudanza no lo retira: queda llevando a ~/.tycon/harness" || bad "(m) el nombre viejo tras la mudanza: $(ls -la "$OLDN" 2>&1)"
  [ "$(settings_has "/$VIEJO/")" -ge 1 ] && ok "(m) …y su permiso sigue como estaba" || bad "(m) la mudanza tocó el permiso: $(allow_list | tr '\n' ' ')"
  OUT="$(place_rule)"
  gone "$OLDN" && [ "$(settings_has "/$VIEJO/")" = 0 ] && ok "(m) la corrida siguiente lo retira, con su permiso" || bad "(m) la corrida siguiente no lo retiró: $(ls -la "$OLDN" 2>&1) — $OUT"
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
fi

# ───────────────────────────────────────────── T5b · T7 ──────────────────────────────────────
# La carpeta del estado de siempre (`~/.claude/.tycon-pipeline`) y la configuración vieja (`~/.claude/tycon.json`) de una
# máquina mudada se retiran con la regla del lugar (canonical-path.js --ensure-link, la que corre el aplicador en cada
# arranque): sólo un enlace a su lugar nuevo, con sólo permisos registrados (que pasan al lugar nuevo). La carpeta del
# estado espera además a que la línea de arranque ya no la nombre; la configuración, al freno de producción que la lee.
if suite_part 2 && { runs T5b || runs T7; }; then
  echo "T5b · la carpeta del estado de siempre: se retira recién con la línea de arranque reescrita"
  clone_machine "$BASE/lab5b"
  OLDS="$LAB_HOME/.claude/.tycon-pipeline"; OLDC="$LAB_HOME/.claude/tycon.json"; NEWS="$LAB_HOME/.tycon/state"; NEWC="$LAB_HOME/.tycon/config.json"
  gone() { [ ! -e "$1" ] && [ ! -L "$1" ]; }
  realp() { python3 -c 'import os,sys; print(os.path.realpath(sys.argv[1]))' "$1"; }
  to_new() { [ -L "$1" ] && [ -e "$1" ] && [ "$(realp "$1")" = "$(realp "$2")" ]; }
  place_rule() { node "$(NEW_TREE)/scripts/lib/canonical-path.js" --ensure-link --clone "$(NEW_TREE)" 2>&1; }
  old_line() { node -e 'const t=process.argv[1]; const SL=require(t+"/scripts/setup/harness/startup-line.js"), TH=require(t+"/scripts/setup/harness/tycon-home.js"); const h=process.env.HOME; console.log(SL.lineFor(TH.legacyStateDir(h), h, process.platform).command)' "$(NEW_TREE)"; }
  set_start() { python3 - "$TYCON_SETTINGS_PATH" "$1" <<'PY2'
import json, sys
p, cmd = sys.argv[1:3]
s = json.load(open(p, encoding="utf-8"))
s.setdefault("hooks", {})["SessionStart"] = [{"hooks": [{"type": "command", "command": cmd}]}]
json.dump(s, open(p, "w", encoding="utf-8"), indent=2, ensure_ascii=False); open(p, "a").write("\n")
PY2
  }
  start_cmds() { python3 -c 'import json,sys; s=json.load(open(sys.argv[1], encoding="utf-8")); print("\n".join(h.get("command","") for b in (s.get("hooks") or {}).get("SessionStart",[]) for h in b.get("hooks",[])))' "$TYCON_SETTINGS_PATH"; }
  allow_add() { python3 - "$TYCON_SETTINGS_PATH" "$@" <<'PY2'
import json, sys
p, *items = sys.argv[1:]
s = json.load(open(p, encoding="utf-8"))
s.setdefault("permissions", {}).setdefault("allow", []).extend(items)
json.dump(s, open(p, "w", encoding="utf-8"), indent=2, ensure_ascii=False); open(p, "a").write("\n")
PY2
  }
  allow_list() { python3 -c 'import json,sys; print("\n".join(json.load(open(sys.argv[1], encoding="utf-8")).get("permissions",{}).get("allow",[])))' "$TYCON_SETTINGS_PATH"; }
  doctor_line() { harness doctor 2>&1 | grep -F "$1"; }

  # (w) la máquina arranca desde la carpeta real (una versión vieja que nunca se mudó), con un gancho de Claude Code y un
  # renglón de Codex que la nombran, el gancho con la cola de una ruta de Windows: la mudanza, en el mismo arranque, los
  # pasa al estado nuevo con respaldo, y la carpeta vieja queda como enlace (si se corta, lo escrito sigue valiendo)
  [ -d "$OLDS" ] && [ ! -L "$OLDS" ] && ok "T5b (w) la máquina de partida tiene ~/.claude/.tycon-pipeline como carpeta real" || bad "T5b (w) la carpeta de partida: $(ls -la "$OLDS" 2>&1)"
  CODEX_CFG="${CODEX_HOME:-$LAB_HOME/.codex}/config.toml"; mkdir -p "$(dirname "$CODEX_CFG")"
  printf 'notify = ["node", "%s/.claude/.tycon-pipeline/hooks/lab-codex.js"]\n' "$LAB_HOME" >> "$CODEX_CFG"
  python3 - "$TYCON_SETTINGS_PATH" "$LAB_HOME" <<'PY2'
import json, sys
p, h = sys.argv[1:3]
s = json.load(open(p, encoding="utf-8"))
s.setdefault("hooks", {}).setdefault("PreToolUse", []).append({"matcher": "Bash", "hooks": [{"type": "command", "command": "node \"" + h + "/.claude/.tycon-pipeline\\hooks\\lab-win.js\""}]})
json.dump(s, open(p, "w", encoding="utf-8"), indent=2, ensure_ascii=False); open(p, "a").write("\n")
PY2

  # (m) la mudanza deja los dos como enlaces y no los retira: si se corta, la línea vieja tiene que seguir andando
  OUT="$(harness migrate --to-home 2>&1)"; RC=$?
  [ "$RC" = 0 ] && ok "T5b (m) la mudanza sale 0" || bad "T5b (m) la mudanza: rc $RC: $OUT"
  to_new "$OLDS" "$NEWS" && ok "T5b (m) la mudanza deja ~/.claude/.tycon-pipeline como enlace al estado nuevo" || bad "T5b (m) .tycon-pipeline tras la mudanza: $(ls -la "$OLDS" 2>&1)"
  to_new "$OLDC" "$NEWC" && ok "T7 (m) …y ~/.claude/tycon.json como enlace a la configuración nueva" || bad "T7 (m) tycon.json tras la mudanza: $(ls -la "$OLDC" 2>&1)"
  grep -qF '.tycon/state\\hooks\\lab-win.js' "$TYCON_SETTINGS_PATH" && ! grep -qF '.tycon-pipeline\\hooks' "$TYCON_SETTINGS_PATH" && ok "T5b (w) el gancho con forma de Windows pasó al estado nuevo en la misma mudanza" || bad "T5b (w) el gancho: $(grep -F lab-win "$TYCON_SETTINGS_PATH")"
  has_path "$(cat "$CODEX_CFG")" "$LAB_HOME/.tycon/state/hooks/lab-codex.js" && ! grep -qF '.tycon-pipeline' "$CODEX_CFG" && ok "T5b (w) …y el renglón de Codex también" || bad "T5b (w) Codex: $(cat "$CODEX_CFG")"
  ls "$(dirname "$TYCON_SETTINGS_PATH")" | grep "^$(basename "$TYCON_SETTINGS_PATH").bak-reroot-" >/dev/null && ls "$(dirname "$CODEX_CFG")" | grep '^config.toml.bak-reroot-' >/dev/null && ok "T5b (w) …con respaldo al lado de cada archivo" || bad "T5b (w) sin respaldo: $(ls "$(dirname "$TYCON_SETTINGS_PATH")" "$(dirname "$CODEX_CFG")" | tr '\n' ' ')"
  case "$OUT" in *"nombraban la carpeta del estado de siempre pasaron a"*) ok "T5b (w) …y la mudanza lo dice" ;; *) bad "T5b (w) la salida de la mudanza no lo dice: $OUT" ;; esac

  # (a) la línea vieja y un permiso con la carpeta vieja: la regla sola no la retira (la línea la nombra)
  set_start "$(old_line)"
  allow_add "Bash(node ~/.claude/.tycon-pipeline/scripts/x.js)"
  OUT="$(place_rule)"
  to_new "$OLDS" "$NEWS" && ok "T5b (a) con la línea de arranque vieja, la carpeta vieja queda" || bad "T5b (a) se retiró con la línea vieja — $OUT"
  case "$(doctor_line ".tycon-pipeline")" in *"queda: la línea de arranque todavía la nombra"*) ok "T5b (a) …y doctor lo dice" ;; *) bad "T5b (a) doctor: $(doctor_line ".tycon-pipeline")" ;; esac
  # (b) el arranque: reescribe la línea y, en el mismo arranque, su aplicador corre la regla del lugar, que retira la
  # carpeta vieja con su permiso. El aplicador del laboratorio es de juguete y no la corre: se corre después, como T5
  OUT="$(node "$NEWS/harness/bootstrap.js" startup 2>&1)"; RC=$?
  [ "$RC" = 0 ] && ok "T5b (b) el arranque sale 0" || bad "T5b (b) el arranque: rc $RC: $OUT"
  case "$(start_cmds)" in *".tycon/state/harness/bootstrap.js"*) ok "T5b (b) la línea de arranque nombra ~/.tycon/state" ;; *) bad "T5b (b) la línea: $(start_cmds)" ;; esac
  OUT="$(place_rule)"
  gone "$OLDS" && ok "T5b (b) …y con la línea reescrita, la regla del lugar retira la carpeta vieja" || bad "T5b (b) la carpeta vieja sigue: $(ls -la "$OLDS" 2>&1) — $OUT"
  [ "$(printf '%s\n' "$OUT" | grep -c 'tycon-pipeline')" = 1 ] && ok "T5b (b) …y lo dice en una línea" || bad "T5b (b) la salida: $OUT"
  [ -f "$NEWS/harness-state.json" ] && ok "T5b (b) el estado sigue entero en ~/.tycon/state (sólo se sacó el enlace)" || bad "T5b (b) el estado se perdió"
  [ "$(allow_list | grep -c 'tycon-pipeline')" = 0 ] && [ "$(allow_list | grep -cF "Bash(node ~/.tycon/state/scripts/x.js)")" = 1 ] && ok "T5b (b) el permiso pasó a ~/.tycon/state" || bad "T5b (b) permisos: $(allow_list | tr '\n' ' ')"
  [ "$(harness doctor 2>&1 | grep -c 'tycon-pipeline')" = 1 ] && case "$(doctor_line ".tycon-pipeline")" in *"se retiró"*) true ;; *) false ;; esac && ok "T5b (b) doctor dice el retiro en una línea" || bad "T5b (b) doctor: $(doctor_line ".tycon-pipeline")"
  OUT="$(node "$NEWS/harness/bootstrap.js" startup 2>&1)"; OUT2="$(place_rule)"
  gone "$OLDS" && ok "T5b (b) el arranque siguiente no la vuelve a crear" || bad "T5b (b) volvió: $(ls -la "$OLDS" 2>&1)"
  case "$OUT2" in *tycon-pipeline*) bad "T5b (b) la segunda corrida lo vuelve a decir: $OUT2" ;; *) ok "T5b (b) …ni lo vuelve a decir" ;; esac
  # (c) la línea vieja que no se puede reescribir (settings.json ilegible): queda, y doctor lo dice
  make_link "$NEWS" "$OLDS"; cp "$TYCON_SETTINGS_PATH" "$BASE/t5b-ok.json"
  printf '{ esto no es json\n' > "$TYCON_SETTINGS_PATH"
  OUT="$(place_rule)"
  to_new "$OLDS" "$NEWS" && ok "T5b (c) con settings.json ilegible, la carpeta vieja queda" || bad "T5b (c) se retiró sin poder leer la línea — $OUT"
  case "$(doctor_line ".tycon-pipeline")" in *queda*) ok "T5b (c) …y doctor lo dice" ;; *) bad "T5b (c) doctor: $(doctor_line ".tycon-pipeline")" ;; esac
  cp "$BASE/t5b-ok.json" "$TYCON_SETTINGS_PATH"
  # (d) un hook registrado en settings.json con la carpeta vieja: pasa al estado nuevo (con respaldo) y la carpeta vieja se retira
  python3 - "$TYCON_SETTINGS_PATH" <<'PY2'
import json, sys
p = sys.argv[1]
s = json.load(open(p, encoding="utf-8"))
s.setdefault("hooks", {}).setdefault("PreToolUse", []).append({"matcher": "Bash", "hooks": [{"type": "command", "command": "node \"$HOME/.claude/.tycon-pipeline/lab-hook.js\""}]})
json.dump(s, open(p, "w", encoding="utf-8"), indent=2, ensure_ascii=False); open(p, "a").write("\n")
PY2
  OUT="$(place_rule)"
  gone "$OLDS" && grep -qF '.tycon/state/lab-hook.js' "$TYCON_SETTINGS_PATH" && ! grep -qF '.tycon-pipeline' "$TYCON_SETTINGS_PATH" && ok "T5b (d) un hook registrado en settings.json pasa al estado nuevo y la carpeta vieja se retira" || bad "T5b (d) — $OUT · $(grep -F lab-hook "$TYCON_SETTINGS_PATH")"
  # (d2) lo que el retiro no reescribe (una línea @ de CLAUDE.md): queda, y settings.json no se toca
  make_link "$NEWS" "$OLDS"; cp "$BASE/t5b-ok.json" "$TYCON_SETTINGS_PATH"
  MD="${CLAUDE_MD_PATH:-$LAB_HOME/.claude/CLAUDE.md}"; cp "$MD" "$BASE/t5b-md.bak" 2>/dev/null || : > "$BASE/t5b-md.bak"
  printf '@~/.claude/.tycon-pipeline/notas.md\n' >> "$MD"
  S1="$(shasum -a 256 < "$TYCON_SETTINGS_PATH")"
  OUT="$(place_rule)"
  to_new "$OLDS" "$NEWS" && [ "$(shasum -a 256 < "$TYCON_SETTINGS_PATH")" = "$S1" ] && ok "T5b (d2) con una línea @ de CLAUDE.md, queda y settings.json no se toca" || bad "T5b (d2) — $OUT"
  case "$(doctor_line ".tycon-pipeline")" in *"queda: lo usa"*) ok "T5b (d2) …y doctor dice qué lo usa" ;; *) bad "T5b (d2) doctor: $(doctor_line ".tycon-pipeline")" ;; esac
  cp "$BASE/t5b-md.bak" "$MD"
  cp "$BASE/t5b-ok.json" "$TYCON_SETTINGS_PATH"
  # (e) un enlace a otro lado: no se toca
  unlink "$OLDS"; mkdir -p "$BASE/otro-estado"; make_link "$BASE/otro-estado" "$OLDS"
  OUT="$(place_rule)"
  [ -L "$OLDS" ] && [ "$(link_to "$OLDS")" = "$BASE/otro-estado" ] && ok "T5b (e) un enlace a otro lado queda como estaba" || bad "T5b (e) — $OUT"
  case "$(doctor_line ".tycon-pipeline")" in *"no lo toco"*) ok "T5b (e) …y doctor lo dice" ;; *) bad "T5b (e) doctor: $(doctor_line ".tycon-pipeline")" ;; esac
  unlink "$OLDS"

  echo "T7 · la configuración vieja espera al freno de producción que la lee"
  SYS="$BASE/t7-sistema"; OPT="$SYS/opt/tycon"
  freno() { mkdir -p "$OPT/hooks"; printf '// freno de juguete\n' > "$OPT/hooks/prod-access-guard.js"; printf '%s\n' "$1" > "$OPT/places.json"; }
  relink() { [ -L "$OLDC" ] && unlink "$OLDC"; make_link "$NEWC" "$OLDC"; }
  rule_with() { TYCON_PROD_ROOT="$SYS" node "$(NEW_TREE)/scripts/lib/canonical-path.js" --ensure-link --clone "$(NEW_TREE)" 2>&1; }
  doctor_conf() { TYCON_PROD_ROOT="$SYS" harness doctor 2>&1 | grep -F tycon.json; }
  # la raíz de juguete vale sólo donde no hay freno instalado (la misma regla que el freno): con /opt/tycon, no se mide
  if [ -d /opt/tycon ]; then
  echo "  ⏭ T7 (a)-(e): NO MEDIDO — esta máquina tiene el freno instalado en /opt/tycon y la raíz de juguete no cuenta; lo mide la CI (y T44/T44b, en Node)"
  else
  # (a) sin freno: se retira
  mkdir -p "$SYS"
  to_new "$OLDC" "$NEWC" || relink
  OUT="$(rule_with)"
  gone "$OLDC" && ok "T7 (a) sin freno de producción, ~/.claude/tycon.json se retira" || bad "T7 (a) sigue: $(ls -la "$OLDC" 2>&1) — $OUT"
  [ -f "$NEWC" ] && ok "T7 (a) …y la configuración nueva sigue entera" || bad "T7 (a) se perdió ~/.tycon/config.json"
  # (b) un freno sin config_file: queda, y doctor pide reinstalarlo
  freno '{ "home": "x", "claude_dir": "x", "legacy_state_dir": "x", "place": "x", "legacy_place": "x" }'; relink
  OUT="$(rule_with)"
  to_new "$OLDC" "$NEWC" && ok "T7 (b) con un freno sin config_file, el enlace queda" || bad "T7 (b) se retiró — $OUT"
  case "$(doctor_conf)" in *"reinstalá el freno"*) ok "T7 (b) …y doctor pide reinstalar el freno" ;; *) bad "T7 (b) doctor: $(doctor_conf)" ;; esac
  # (c) config_file bajo la carpeta de Claude Code: queda
  freno "{ \"config_file\": \"$OLDC\" }"
  OUT="$(rule_with)"
  to_new "$OLDC" "$NEWC" && ok "T7 (c) con config_file en la carpeta de Claude Code, el enlace queda" || bad "T7 (c) se retiró — $OUT"
  case "$(doctor_conf)" in *"reinstalá el freno"*) ok "T7 (c) …y doctor pide reinstalar el freno" ;; *) bad "T7 (c) doctor: $(doctor_conf)" ;; esac
  # (d) config_file = la configuración nueva: se retira
  freno "{ \"config_file\": \"$NEWC\" }"
  OUT="$(rule_with)"
  gone "$OLDC" && ok "T7 (d) con config_file en ~/.tycon/config.json, se retira" || bad "T7 (d) sigue — $OUT"
  # (e) TYCON_HOME: el freno anotó ~/.tycon/config.json y la persona usa otra casa: queda (falla cerrado)
  OTRA="$BASE/t7-otra-casa"; mkdir -p "$OTRA/state"; cp "$NEWC" "$OTRA/config.json"; make_link "$OTRA/config.json" "$OLDC"
  OUT="$(TYCON_HOME="$OTRA" rule_with)"
  [ -L "$OLDC" ] && ok "T7 (e) con TYCON_HOME en otra casa y el freno anotando la de siempre, el enlace queda" || bad "T7 (e) se retiró — $OUT"
  # (lo que lee doctor: el plan de la regla, con el ambiente de la persona)
  WHY="$(TYCON_HOME="$OTRA" TYCON_PROD_ROOT="$SYS" node -e 'const p=require(process.argv[1]).oldPlacesPlan({}).find((x)=>x.id==="tycon.json"); console.log(`${p.keep}|${p.reason}`)' "$(NEW_TREE)/scripts/lib/canonical-path.js")"
  case "$(printf '%s\n' "$WHY" | slash_text)" in "guard|"*"$OTRA/config.json"*) ok "T7 (e) …porque el freno lee otra configuración (doctor pide reinstalarlo)" ;; *) bad "T7 (e) motivo: $WHY" ;; esac
  [ -L "$OLDC" ] && unlink "$OLDC"
  fi
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
fi

# ───────────────────────────────────────────── T5d ─────────────────────────────────────────────
# La vuelta atrás a una versión de antes del retiro, de punta a punta: la máquina mudada retira la carpeta del estado de
# siempre con la versión 2, y `rollback` vuelve a la 1, cuya regla del lugar no trae el retiro ni la reposición. La
# línea de arranque de la 1 puede volver a nombrar esa carpeta, así que la vuelta atrás la repone como enlace. La regla
# de hoy se carga ANTES de mover los árboles (cmdRollback): cargada después, ya es la de la 1 y no repone nada. Se mide
# por los dos caminos de la vuelta atrás: el programa del árbol y la copia fija.
if suite_part 2 && runs T5d; then
  echo "T5d · la vuelta atrás a una versión de antes del retiro repone la carpeta del estado de siempre"
  for VIA in tree bootstrap; do
    harness_lab_create "$BASE/lab5d-$VIA" || { bad "T5d ($VIA) no pude crear el laboratorio"; continue; }
    OLDS="$LAB_HOME/.claude/.tycon-pipeline"; NEWS="$LAB_HOME/.tycon/state"
    # la versión 1: la regla del lugar sin el retiro ni la reposición (con otros nombres, una versión de antes no los trae)
    sed -e 's/retireOldPlaces/retiroDeOtraVersion/g' -e 's/restoreOldPlaces/reposicionDeOtraVersion/g' "$ROOT/scripts/lib/canonical-path.js" > "$LAB_AUTHOR_TREE/scripts/lib/canonical-path.js"
    harness_lab_git "$LAB_AUTHOR_TREE" add -A >/dev/null
    harness_lab_git "$LAB_AUTHOR_TREE" commit -q -m "v1: la regla del lugar de antes del retiro" >/dev/null
    harness_lab_git "$LAB_AUTHOR_TREE" push -q origin main >/dev/null 2>&1
    harness_lab_git "$LAB_TREE" pull -q --ff-only origin main >/dev/null 2>&1
    harness_lab_release_server
    harness_lab_publish_stable 2026.10.08.1
    harness install --yes >"$LAB/install.out" 2>&1 || { bad "T5d ($VIA) la instalación falló: $(tail -3 "$LAB/install.out" | tr '\n' ' ')"; continue; }
    OUT="$(harness migrate --to-home 2>&1)"; RC=$?
    [ "$RC" = 0 ] || { bad "T5d ($VIA) la mudanza: rc $RC: $OUT"; continue; }
    node "$NEWS/harness/bootstrap.js" startup >/dev/null 2>&1
    # la versión 2: la regla de hoy, que retira la carpeta vieja
    cp "$ROOT/scripts/lib/canonical-path.js" "$LAB_AUTHOR_TREE/scripts/lib/canonical-path.js"
    harness_lab_publish_stable 2026.10.08.2
    OUT="$(node "$(NEW_TREE)/scripts/setup/harness.js" update --yes 2>&1)"; RC=$?
    [ "$(state "d['version']['number']")" = 2026.10.08.2 ] || { bad "T5d ($VIA) no quedó en la versión 2: rc $RC: $OUT"; continue; }
    node "$NEWS/harness/bootstrap.js" startup >/dev/null 2>&1
    OUT="$(node "$(NEW_TREE)/scripts/lib/canonical-path.js" --ensure-link --clone "$(NEW_TREE)" 2>&1)"
    { [ ! -e "$OLDS" ] && [ ! -L "$OLDS" ]; } && ok "T5d ($VIA) con la versión 2, la carpeta vieja se retiró" || { bad "T5d ($VIA) la carpeta vieja no se retiró: $(ls -ld "$OLDS" 2>&1) — $OUT"; continue; }
    # la vuelta atrás a la versión 1
    if [ "$VIA" = bootstrap ]; then OUT="$(node "$NEWS/harness/bootstrap.js" rollback 2>&1)"; RC=$?
    else OUT="$(node "$(NEW_TREE)/scripts/setup/harness.js" rollback 2>&1)"; RC=$?; fi
    [ "$RC" = 0 ] && [ "$(state "d['version']['number']")" = 2026.10.08.1 ] && ok "T5d ($VIA) rollback vuelve a la versión 1" || bad "T5d ($VIA) rollback: rc $RC, versión $(state "d['version']['number']"): $OUT"
    grep -q retireOldPlaces "$(NEW_TREE)/scripts/lib/canonical-path.js" && bad "T5d ($VIA) el árbol restaurado trae el retiro: no es la versión 1" || ok "T5d ($VIA) el árbol restaurado es el de antes del retiro"
    if [ -L "$OLDS" ] && [ "$(python3 -c 'import os,sys; print(os.path.realpath(sys.argv[1]))' "$OLDS")" = "$(python3 -c 'import os,sys; print(os.path.realpath(sys.argv[1]))' "$NEWS")" ]; then
      ok "T5d ($VIA) …y la carpeta vieja volvió como enlace al estado en uso"
    else bad "T5d ($VIA) la carpeta vieja no volvió como enlace: $(ls -ld "$OLDS" 2>&1) — $OUT"; fi
    case "$OUT" in *"repuse"*) ok "T5d ($VIA) …y la vuelta atrás lo dice" ;; *) bad "T5d ($VIA) la vuelta atrás no lo dice: $OUT" ;; esac
    kill "$LAB_RELEASE_PROCESS" 2>/dev/null
  done
fi

suite_parts_end

echo
if [ "$FAILURES" = 0 ]; then echo "harness-move-home: todo verde"; else echo "harness-move-home: $FAILURES fallo(s)"; exit 1; fi
