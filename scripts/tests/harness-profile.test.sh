#!/usr/bin/env bash
# harness-profile.test.sh — los perfiles de instalación.
#
# Sin perfiles, la instalación trae todo o nada: los frenos, los tres bloques que cambian cómo contesta el
# asistente en todos los proyectos, los dos ajustes de Claude Code, los hooks de git y las tareas de fondo. Alguien de
# afuera que sólo quiere las guías y las skills recibiría también eso. Hay dos perfiles —`minimal` y `full`— y lo
# que trae cada uno lo dice `scripts/setup/install-effects.json` (`profiles`). Lo que estas pruebas sostienen:
#   T32 · el aplicador REAL con `install.profile: minimal` registra sólo los hooks de minimal, ningún freno, no escribe
#         los dos ajustes, no toca los hooks de git y no lanza ninguna tarea de fondo de `full`; sí hace los enlaces, los
#         comandos y las skills de terceros (las pide). Con `full` sí lo hace todo (el control: si el aplicador dejara de
#         lanzar todo, el «cero lanzamientos» de minimal no diría nada).
#   T33 · sin valor es `full`; un valor fuera de la lista deja lo del perfil como está y lo dice; una
#         variable puesta a mano manda en los dos sentidos (`minimal` + `TYCON_TEST_SCOPE_GUARD=1` registra el freno de
#         pruebas; `TYCON_SAFETY_GUARD=0` saca el de comandos, que está en los dos perfiles).
#   T35 a T37 · `harness.js install --profile`, el cambio de perfil y los valores
#         inválidos, con el programa de verdad. Python no escribe su caché durante la prueba (PYTHONDONTWRITEBYTECODE):
#         el de Apple la deja en la carpeta de inicio y la foto de esa carpeta la vería como algo que escribió install.
#   HASH · la foto de la carpeta de inicio ve un archivo de más.
#
# Laboratorio: una copia descartable del árbol (con git propio) y una HOME de juguete con un agent-skills de juguete (un
# archivo por hook que vive ahí), el patrón de harness-plan.test.sh. Un `node` intermediario va primero en el PATH:
# anota cada lanzamiento de una tarea de fondo y NO la corre (tampoco el disparador del examen: una HOME temporal sola
# no aísla launchd). Nunca ~/.claude ni el checkout real. 🔴 Sin pipes sobre el comando medido.
# 🔴 Sin el perfil, el aplicador no lo lee y registra todos los hooks en minimal.
#
#   REG · un cambio de perfil sin el reporte del aplicador no se da por hecho.
#
# Uso: bash scripts/tests/harness-profile.test.sh [--only T32|T33|T35|T36|T37|REG|HASH]
set -uo pipefail
RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=lib/native-path.sh
. "$RAIZ/scripts/tests/lib/native-path.sh"
. "$RAIZ/scripts/tests/lib/make-link.sh"   # make_link: los enlaces de una casa copiada (mold_links)
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) ON_WINDOWS=1 ;; *) ON_WINDOWS=0 ;; esac
FIX="$RAIZ/scripts/tests/fixtures/harness-managed-pieces.json"
EFFECTS="$RAIZ/scripts/setup/install-effects.json"
# un commit que trae el perfil del equipo (TEAM_PROFILE, más abajo). Con la historia entera (fetchDepth: 0) está.
BASE_REF="${TYCON_PROFILE_BASE_REF:-44628fc7}"
ONLY=""; [ "${1:-}" = "--only" ] && ONLY="${2:-}"
corre() { [ -z "$ONLY" ] || [ "$ONLY" = "$1" ]; }
FALLOS=0
ok()  { echo "  ok   — $1"; }
mal() { echo "  MAL  — $1"; FALLOS=$((FALLOS+1)); }
T="$(mktemp -d "${TMPDIR:-/tmp}/harness-profile.XXXXXX")"; T="$(cd "$T" && pwd)"   # sin la barra doble de un TMPDIR que termina en «/»
node "$RAIZ/scripts/tests/lib/lab-guard.js" "$T" harness-profile --place || exit 1
if [ -n "${HARNESS_PROFILE_KEEP:-}" ]; then trap 'echo "laboratorio: $T"' EXIT; else trap 'rm -rf "$T"' EXIT; fi
REAL_NODE="$(command -v node)"

# ── el laboratorio ───────────────────────────────────────────────────────────────────────────────────────────────────
gitlab() { env GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_AUTHOR_NAME=Lab GIT_AUTHOR_EMAIL=lab@example.com \
  GIT_COMMITTER_NAME=Lab GIT_COMMITTER_EMAIL=lab@example.com sh -c \
  'git -C "$1" init -q -b main && git -C "$1" add -A && git -C "$1" -c core.hooksPath=/dev/null commit -q -m "$2"' _ "$1" "$2"; }
lab_tree() { # lab_tree <dir> → una copia del árbol de trabajo, con git propio
  rm -rf "$1"; mkdir -p "$1"
  ( cd "$RAIZ" && tar cf - --exclude=scripts/tests --exclude=node_modules scripts claude-md-blocks commands README.md ) | ( cd "$1" && tar xf - )
  gitlab "$1" "arbol de laboratorio"
}
new_home() { # new_home <dir> → agent-skills de juguete con un archivo por hook que vive ahí, con git propio
  # se arma una vez y cada HOME es una copia: el repo de git no guarda rutas, así que la copia es la misma HOME
  rm -rf "$1"
  [ -d "$T/home-molde" ] || home_mold "$T/home-molde" || return 1
  mkdir -p "$(dirname "$1")" && cp -Rp "$T/home-molde" "$1"
}
home_mold() {
  mkdir -p "$1/.claude/agent-skills/skills/tycon-pipeline"
  python3 - "$FIX" "$1/.claude/agent-skills/skills" <<'PY' || { echo "❌ harness-profile: no pude armar el agent-skills de laboratorio"; exit 1; }
import json, os, sys
fix, skills = sys.argv[1], sys.argv[2]
for p in json.load(open(fix, encoding="utf-8"))["pieces"]:
    if p["kind"] != "hook" or "id" not in p or p["when"] == "platform:windows":
        continue
    rel = p["id"].split(":", 1)[1]
    # `@tcg:` vive en scripts/hooks/ del árbol y `@int:<n>/` en integrations/<n>/: ninguno va en agent-skills
    if rel.startswith(("@tcg:", "@int:")):
        continue
    # un nombre que Windows no acepta («:», «*», «?»…) rompe el laboratorio allá: que se vea también acá
    if any(c in rel for c in '<>:"|?*'):
        sys.exit("nombre que Windows no acepta en el laboratorio: " + rel)
    os.makedirs(os.path.dirname(os.path.join(skills, rel)), exist_ok=True)
    open(os.path.join(skills, rel), "a").close()
PY
  gitlab "$1/.claude/agent-skills" "agent-skills de laboratorio"
}
# el node intermediario: anota (y NO corre) cada tarea de fondo y el disparador del examen; lo demás, el node de verdad
NODEBIN="$T/nodebin"; mkdir -p "$NODEBIN"; LANZ="$T/lanzamientos.log"
cat > "$NODEBIN/node" <<EOF
#!/bin/sh
for a in "\$@"; do
  case "\$a" in
    *harness-parity.js|*sdlc-stage-metrics.js|*tokens-digest.js|*collect-findings.js|*periodic-exam.js|*upload-runs.js|*download-runs.js|*live-fire.js)
      echo "\$*" >> "\${TYCON_LAB_LAUNCHES:?}"; exit 0 ;;
  esac
done
exec "$REAL_NODE" "\$@"
EOF
chmod +x "$NODEBIN/node"
# En Windows el aplicador de `harness.js install` es el de PowerShell, que no lanza un guion sin extensión: el intermediario
# lleva su .exe al lado. En Mac y Linux no hace nada.
node "$RAIZ/scripts/tests/lib/fake-tool.js" shim "$NODEBIN/node" || { echo "❌ harness-profile: no pude armar el node intermediario para Windows"; exit 1; }
ENV_UNSET=(-u TYCON_SETTINGS_PATH -u CLAUDE_MD_PATH -u CODEX_AGENTS_MD_PATH -u TYCON_HARNESS_SNAPSHOT_DIR -u TYCON_REPORT_PIECES
     -u TYCON_PLAN_PIECES -u TYCON_HARNESS_LOCK_HELD -u TYCON_HARNESS_SHARED_DONE -u TYCON_NO_AUTOINSTALL -u TYCON_NO_CLAUDEMD_SYNC
     -u TYCON_NO_COMMANDS_SYNC -u TYCON_NO_GIT_HOOKS -u TYCON_THIRD_PARTY -u TYCON_ENGRAM_HOOK -u TYCON_SAFETY_GUARD
     -u TYCON_TEST_SCOPE_GUARD -u TYCON_SESSION_GUARD -u TYCON_TG_ZOMBIE_SWEEP -u TYCON_CLOCKIFY -u TYCON_ENGRAM -u TYCON_NIGHTLY -u TYCON_MAILBOX
     -u TYCON_ADO_ORG -u ADO_ORG -u TYCON_REPOS_ROOT -u TF_BUILD -u XDG_CONFIG_HOME -u TYCON_GUIDES_DIR -u TYCON_SKILLS_DIR
     -u TYCON_INSTALL_PROFILE -u TYCON_STAGE_METRICS -u TYCON_NO_THREAD_RESCUE -u TYCON_NO_COLLECT_FINDINGS -u TYCON_NO_NIGHTLY_EXAM)
# base <home> [perfil del equipo: 0 | ruta] → el ambiente aislado, en RUN_ENV. Las tareas de fondo NO se apagan por
# variable: es lo que se mide (las intercepta el node intermediario).
# TYCON_HARNESS_NODE=0, como el laboratorio compartido (harness-lab.sh): `install` no baja el Node del arnés de
# nodejs.org (~120 MB por cada HOME nueva). Con ese Node bajado, el aplicador corre con él y no con el `node` del PATH:
# las tareas de fondo se lanzaban de verdad, sin pasar por el node intermediario.
base() {
  RUN_ENV=(env "${ENV_UNSET[@]}" HOME="$1" USERPROFILE="$1" PATH="$NODEBIN:$PATH" TYCON_LAB_LAUNCHES="$LANZ" TYCON_PROFILE="${2:-0}"
       TYCON_HARNESS_NODE=0
       # el arranque corre en el lugar, como en las otras suites del instalador: desprendido, con la máquina cargada pasa
       # los 20 s, sigue de fondo, y el aviso de `startup` (T37) se lee antes de que lo escriba
       TYCON_STARTUP_DETACH=0
       TYCON_CODEX=0 CODEX_HOME="$1/.codex" TYCON_GIT_HOOKS_DIR="$1/.git-hooks" TYCON_EXAM_LAUNCHAGENTS="$1/LaunchAgents"
       TYCON_NO_GUI_ENV=1 LAUNCHCTL_BIN=/usr/bin/true TYCON_BENCH_DAILY=0 TYCON_MAILBOX_URL_BASE=http://127.0.0.1:9
       TYCON_MAILBOX_JSON="$T/no-hay-llave.json" TYCON_NO_AZ_PROJECTS_REFRESH=1 TYCON_NO_ENGRAM_VERSION_CHECK=1
       TYCON_NO_SQLITE_CHECK=1 TYCON_NO_ENGRAM_PROJECT_CHECK=1 TYCON_NO_AGENTSMD_POINTER=1 TYCON_NO_CANONICAL_PATH=1
       TYCON_THIRD_PARTY=0 TYCON_UPDATE=0 TYCON_METRICS_SCAN_ROOT="$T/scan" GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null TMPDIR="$T/tmp"
       PYTHONDONTWRITEBYTECODE=1)
  # en Windows PowerShell y Node escriben sus temporales en TEMP, no en TMPDIR: también al laboratorio
  [ "$ON_WINDOWS" = 1 ] && RUN_ENV+=(TEMP="$(native_path "$T/tmp")" TMP="$(native_path "$T/tmp")")
  mkdir -p "$T/tmp" "$T/scan"
}
machine() { mkdir -p "$1/.claude"; printf '%s\n' "$2" > "$1/.claude/tycon.json"; }
# harness_hooks <home> <árbol> → «EVENTO:ruta de su spec» de cada hook del arnés en settings.json, ordenado
# (en Windows python escribe cada renglón con «\r\n»: se saca el «\r», acá y en minimal_hooks, para comparar con printf)
harness_hooks() { python3 - "$1/.claude/settings.json" "$2" "$1/.claude/agent-skills/skills" <<'PY' | tr -d '\r' | LC_ALL=C sort -u
import json, os, re, sys
try: s = json.load(open(sys.argv[1], encoding="utf-8"))
except Exception: sys.exit(0)
tcg = os.path.join(os.path.realpath(sys.argv[2]), "scripts", "hooks") + os.sep
sk = os.path.realpath(sys.argv[3]) + os.sep
for ev, groups in (s.get("hooks") or {}).items():
    for g in groups:
        for h in g.get("hooks", []):
            for q in re.findall(r'"([^"]+)"', h.get("command", "")):
                r = os.path.realpath(q)
                # la entrada única de los frenos de consola (historia 10.27) no es un hook más: sus frenos van como
                # argumentos y cuentan cada uno
                if r == tcg + "pre-bash.js": continue
                # el arranque único tampoco: cuentan los avisos de su lista, en la carpeta del estado; sin la lista, él
                if r == tcg + "startup-notices.js":
                    home = os.path.dirname(os.path.dirname(sys.argv[1]))
                    lists = [os.path.join(home, d, "startup-notices.claude.json") for d in (".tycon/state", ".claude/.tycon-pipeline")]
                    found = [f for f in lists if os.path.exists(f)]
                    if found:
                        if ev == "SessionStart":
                            for n in json.load(open(found[0], encoding="utf-8"))["notices"]: print("%s:@tcg:%s" % (ev, n["name"]))
                        continue
                # el nombre va con «/» en todas las máquinas: en Windows la ruta real trae «\»
                if r.startswith(tcg): print("%s:@tcg:%s" % (ev, r[len(tcg):].replace(os.sep, "/")))
                elif r.startswith(sk): print("%s:%s" % (ev, r[len(sk):].replace(os.sep, "/")))
PY
}
minimal_hooks() { python3 -c "
import json,sys
for e in json.load(open(sys.argv[1], encoding='utf-8'))['effects']:
    # los opt-in de minimal que nacen prendidos cuentan (el freno de comandos, 2026-10-05); el de sesiones nace apagado
    if e['kind']=='hook' and 'minimal' in e['profiles'] and not e['when'].startswith(('integration:','time:','platform:')) and e['when']!='optin:TYCON_SESSION_GUARD': print(e['id'])" "$EFFECTS" | tr -d '\r' | LC_ALL=C sort -u; }
setting() { python3 -c "
import json,sys
s=json.load(open(sys.argv[1], encoding='utf-8')); k=sys.argv[2].split('.'); v=s
for p in k: v=v.get(p) if isinstance(v,dict) else None
print('' if v is None else json.dumps(v))" "$1/.claude/settings.json" "$2" 2>/dev/null; }
plan_kinds() { python3 -c "
import json,sys
for p in json.load(open(sys.argv[1], encoding='utf-8')): print(p['kind'], p['id'], p['action'])" "$1" | LC_ALL=C sort; }
applier() { # applier <home> <árbol> <salida> [args…] → corre el aplicador del árbol; deja el exit code en RC
  local h="$1" tr="$2" out="$3"; shift 3
  "${RUN_ENV[@]}" bash "$tr/scripts/install-tycon-hooks.sh" "$@" > "$out" 2>&1; RC=$?
}
# las tareas de fondo anotan con su propio proceso, después de que el aplicador terminó: sólo T32 lee lo que anotaron
launches_wait() { # launches_wait <tarea>… → espera a que estén todas anotadas, con tope de 15 s
  local n=0 t falta
  while [ "$n" -lt 150 ]; do
    falta=""; for t in "$@"; do grep -q "$t" "$LANZ" 2>/dev/null || falta=1; done
    [ -z "$falta" ] && return 0
    sleep 0.1; n=$((n+1))
  done
}
# applied_full <salida> → en $FULL_APPLIED, una HOME nueva con `install.profile: full` y el aplicador corrido. La primera
# vez lo corre; las siguientes, la copia de esa primera en la MISMA ruta (los caminos que el aplicador escribe adentro
# siguen valiendo). Deja RC y la salida de esa corrida, y el ambiente de esa HOME en RUN_ENV.
# En Windows el arnés enlaza con uniones (junction), y `cp -Rp` del bash de Git no las copia como enlaces: la casa
# copiada del molde queda con una carpeta común, o con un enlace a otro lado, donde el arnés dejó un enlace, y doctor
# lo da por roto. mold_links anota los enlaces de la casa antes de copiarla al molde; links_back los rehace con
# make_link en la casa copiada, como los arma el arnés. En Mac y Linux `cp -Rp` copia el enlace tal cual: no hace nada.
mold_links() { ( cd "$1" && find . -type l -print | while IFS= read -r l; do printf '%s\t%s\n' "$l" "$(readlink "$l")"; done ) > "$2"; }
links_back() {
  [ "$ON_WINDOWS" = 1 ] || return 0
  local l t p
  while IFS=$'\t' read -r l t; do
    p="$1/${l#./}"
    if [ -L "$p" ]; then rm -f "$p"; else rm -rf "$p"; fi
    make_link "$t" "$p" || mal "molde: no pude rehacer el enlace ${l} → ${t}"
  done < "$2"
}
FULL_APPLIED="$T/full-applied/home"
applied_full() {
  mkdir -p "$(dirname "$1")"   # la carpeta del caso, que antes creaba su HOME
  if [ -d "$T/full-applied.molde" ]; then
    rm -rf "$FULL_APPLIED"; cp -Rp "$T/full-applied.molde" "$FULL_APPLIED"; links_back "$FULL_APPLIED" "$T/full-applied.links"
    cp "$T/full-applied.out" "$1"; RC="$FULL_APPLIED_RC"
    base "$FULL_APPLIED"; return
  fi
  new_home "$FULL_APPLIED"; machine "$FULL_APPLIED" '{ "install": { "profile": "full" } }'; base "$FULL_APPLIED"; : > "$LANZ"
  applier "$FULL_APPLIED" "$TREE" "$1"; FULL_APPLIED_RC="$RC"
  launches_wait $FULL_LAUNCHED   # lo que lanza esta corrida queda anotado antes de copiarla
  cp "$1" "$T/full-applied.out"; mold_links "$FULL_APPLIED" "$T/full-applied.links"; cp -Rp "$FULL_APPLIED" "$T/full-applied.molde"
}
FULL_TASKS='harness-parity.js|sdlc-stage-metrics.js|tokens-digest.js|collect-findings.js|periodic-exam.js'
FULL_LAUNCHED='harness-parity.js tokens-digest.js collect-findings.js periodic-exam.js'   # las que full lanza siempre (T32)

TREE="$T/tree"; lab_tree "$TREE" || { echo "❌ no pude armar el árbol de laboratorio"; exit 1; }
# El perfil del equipo con que corre el caso de «máquina del equipo» (T35): el del repo si lo trae; si no (el perfil vive
# en el repo del perfil, y el árbol armado no lo tiene), el del commit de referencia: el caso mide la instalación con un
# perfil del equipo, no un perfil en particular.
TEAM_PROFILE="$RAIZ/team-profile.json"; [ -f "$TEAM_PROFILE" ] || TEAM_PROFILE="$RAIZ/perfil-equipo.json"
if [ ! -f "$TEAM_PROFILE" ] && git -C "$RAIZ" show "${BASE_REF}:perfil-equipo.json" > "$T/perfil-equipo.json" 2>/dev/null; then
  # con el perfil que instala el equipo (full), como dice el perfil actual; el del commit base todavía no lo dice
  python3 -c 'import json,sys; p=sys.argv[1]; d=json.load(open(p)); d.setdefault("install", {}).setdefault("profile", "full"); json.dump(d, open(p, "w"), indent=2)' "$T/perfil-equipo.json" \
    && TEAM_PROFILE="$T/perfil-equipo.json"
fi

# ══ T32 · minimal: sólo los hooks de minimal; nada de full ═════════════════════════════════════════════════════════════
if corre T32; then
  echo "T32 · Applier_Minimal_OnlyMinimalHooks_NoBrakesGitHooksSettingsOrDailyLaunches"
  H="$T/t32/home"; new_home "$H"; machine "$H" '{ "install": { "profile": "minimal" } }'; base "$H"; : > "$LANZ"
  # el plan, antes (pide los enlaces, los comandos y las skills de terceros, y nada de full)
  "${RUN_ENV[@]}" env -u TYCON_THIRD_PARTY bash "$TREE/scripts/install-tycon-hooks.sh" --check --plan-json "$T/t32/plan.json" > "$T/t32/plan.out" 2>&1; RC=$?
  if [ "$RC" = 0 ]; then
    plan_kinds "$T/t32/plan.json" > "$T/t32/plan.txt"
    for k in link command third-party; do grep -q "^${k} " "$T/t32/plan.txt" && ok "T32 el plan de minimal pide «${k}»" || mal "T32 el plan de minimal no trae «${k}»"; done
    for k in setting git-hook; do grep -q "^${k} " "$T/t32/plan.txt" && mal "T32 el plan de minimal trae «${k}»: $(grep "^${k} " "$T/t32/plan.txt" | tr '\n' ';')" || ok "T32 el plan de minimal no trae «${k}»"; done
  else mal "T32 --check --plan-json en minimal salió ${RC}: $(tail -n 3 "$T/t32/plan.out" | tr '\n' ' ')"; fi
  applier "$H" "$TREE" "$T/t32/install.out"
  sleep 1   # «cero lanzamientos» no tiene condición que esperar: el segundo que las de fondo tardan en anotar
  [ "$RC" = 0 ] || mal "T32 el aplicador en minimal salió ${RC}: $(tail -n 3 "$T/t32/install.out" | tr '\n' ' ')"
  harness_hooks "$H" "$TREE" > "$T/t32/hooks.txt"; minimal_hooks > "$T/t32/want.txt"
  # diecisiete: diez que anotan (uno ata cada revisor a su agente después de lanzarlo, otro devuelve el click de un comando que no corrió), los tres registros del que dice
  # los avisos (al arrancar, los de los paquetes; después de un comando, los de la plataforma, y después de uno que
  # falló, porque Claude Code lo avisa con otro evento), el que tapa los secretos, el freno de comandos, el portón de
  # edición y el aviso de llegada de otra sesión en el mismo checkout (va siempre)
  [ "$(wc -l < "$T/t32/want.txt" | tr -d ' ')" = 17 ] && ok "T32 la lista de efectos marca diecisiete hooks de minimal" || mal "T32 la lista marca $(wc -l < "$T/t32/want.txt" | tr -d ' ') hooks de minimal, no diecisiete"
  cmp -s "$T/t32/hooks.txt" "$T/t32/want.txt" && ok "T32 registra exactamente los diecisiete hooks de minimal" \
    || mal "T32 hooks registrados distintos de los de minimal: $(diff "$T/t32/want.txt" "$T/t32/hooks.txt" | grep '^[<>]' | head -6 | tr '\n' ' ')"
  # el freno de comandos destructivos y el portón de edición están en los dos perfiles (sin el portón, el agente puede
  # implementar una historia sin recorrido y nadie se entera); los demás, sólo en full
  grep -qx 'PreToolUse:@tcg:safety-guard-pre.sh' "$T/t32/hooks.txt" && ok "T32 el freno de comandos destructivos, registrado" || mal "T32 minimal sin el freno de comandos destructivos"
  grep -qx 'PreToolUse:tycon-pipeline/scripts/hook-pre-edit.js' "$T/t32/hooks.txt" && ok "T32 el portón de edición, registrado" || mal "T32 minimal sin el portón de edición"
  # Si el freno de comandos da un cuadro, tiene que poder aceptarse: una mínima recién instalada firma con el click.
  # 🔴 Falla con: el gancho que anota el click sólo en full, que en Windows deja al dev sin firmar.
  cat > "$T/t32/click.js" <<'JS'
// La mínima recién instalada firma con el click: el gancho sale de la configuración que dejó la instalación, y el freno
// valida el click contra esa misma configuración y una transcripción con la forma medida en la extensión de Windows.
const fs = require('fs');
const path = require('path');
const [casa, raiz] = process.argv.slice(2);
const ow = require(path.join(raiz, 'scripts', 'lib', 'owner-window.js'));
const oa = require(path.join(raiz, 'scripts', 'lib', 'owner-approvals.js'));
const { APPROVERS } = require(path.join(raiz, 'scripts', 'lib', 'approver.js'));
const no = (m) => { console.log(m); process.exit(1); };
const hooks = JSON.parse(fs.readFileSync(path.join(casa, '.claude', 'settings.json'), 'utf8')).hooks || {};
const comando = (hooks.PostToolUse || []).filter((g) => oa.alcanzaAlCuadro(g.matcher)).flatMap((g) => g.hooks || []).map((h) => h.command).find((c) => /owner-approval-record\.js/.test(c));
if (!comando) no('la configuración no trae el gancho del cuadro');
const ruta = /"([^"]*owner-approval-record\.js)"/.exec(comando)[1];
if (!fs.existsSync(ruta)) no(`el gancho registrado no existe: ${ruta}`);
const { registroDe } = require(path.join(raiz, 'scripts', 'hooks', 'owner-approval-record.js'));

const SESION = 'ses-minima';
// con «/», como lo escribe un agente en la consola de bash: sin comillas, bash se come cada «\» de una ruta de Windows
const { slashPath } = require(path.join(raiz, 'scripts', 'tests', 'lib', 'path-forms.js'));
const MARKER = slashPath(path.join(raiz, 'skills', 'tycon-pipeline', 'scripts', 'marker.js'));
const CMD = `node ${MARKER} adhoc set '{"reason":"prueba del click, ñandú y corrección","maxFiles":1}'`;
const ahora = Date.now();
const hora = (m) => new Date(ahora - (60 - m) * 60000).toISOString().replace(/\.\d+Z$/, '.0000000Z');
const BIN = 'C:\\Program Files\\Git\\bin\\bash.exe';
const USR = 'C:\\Program Files\\Git\\bin\\..\\usr\\bin\\bash.exe';
const NODE = 'C:\\Program Files\\nodejs\\node.exe';
const CLAUDE = 'C:\\x\\native-binary\\claude.exe';
const TOOL = { pid: 100, ppid: 40, inicio: hora(0), ejecutable: CLAUDE, comando: `${CLAUDE} --output-format stream-json --verbose` };
const arbol = [{ pid: 40, ppid: 30, inicio: hora(-5), ejecutable: 'C:\\Code\\Code.exe', comando: '"C:\\Code\\Code.exe" --type=utility' }, TOOL,
  { pid: 200, ppid: 100, inicio: hora(5), ejecutable: BIN, comando: `"${BIN}" -c "bash /c/h/safety-guard-pre.sh"` },
  { pid: 201, ppid: 200, inicio: hora(6), ejecutable: USR, comando: `"${USR}" -c "bash /c/h/safety-guard-pre.sh"` },
  { pid: 202, ppid: 201, inicio: hora(7), ejecutable: NODE, comando: `"${NODE}" /c/h/owner-window.js gate` }];
const pedir = () => ow.decidir({ plataforma: 'win32', evento: { session_id: SESION, tool_use_id: 'toolu_02', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: CMD } },
  escapes: [], arbol, pid: 202, casa, ahora: Date.now(), clasificar: () => null, comprobar: () => null, aprobador: () => APPROVERS.maintainers, gitBash: () => ({ path: BIN }) });

const sin = pedir();
if (sin.decision !== 'deny' || !sin.cuadro) no(`sin click: ${sin.decision}, sin cuadro: ${sin.texto}`);
const pregunta = sin.cuadro.pregunta;
const respuesta = { questions: [{ question: pregunta, header: 'Firma', options: sin.cuadro.opciones.map((label) => ({ label, description: label })), multiSelect: false }], answers: { [pregunta]: oa.APRUEBA } };
const reg = registroDe({ hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', session_id: SESION, tool_use_id: 'toolu_01', tool_response: respuesta }, { ahora });
if (!reg) no('el gancho no anotó la respuesta del cuadro');
oa.anotar(casa, { ...reg, herramienta: { pid: TOOL.pid, inicio: TOOL.inicio } });
const carpeta = path.join(casa, '.claude', 'projects', 'c--Users-Public-proyecto');
fs.mkdirSync(carpeta, { recursive: true });
fs.writeFileSync(path.join(carpeta, `${SESION}.jsonl`), [
  { type: 'assistant', timestamp: new Date(ahora - 30000).toISOString(), message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_01', name: 'AskUserQuestion', input: { questions: respuesta.questions } }] } },
  { type: 'user', timestamp: new Date(ahora).toISOString(), entrypoint: 'claude-vscode', version: '2.1.314', userType: 'external', sessionId: SESION,
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_01', content: 'Your questions have been answered' }] },
    toolUseResult: respuesta, permissionDecision: { decision: 'accept', source: 'user_temporary', grantScope: 'once', reasonCode: 'unknown' } },
].map((r) => JSON.stringify(r)).join('\n') + '\n');
const con = pedir();
if (con.decision !== 'allow' || con.via !== 'click') no(`con click: ${con.decision}: ${con.texto}`);
if (pedir().decision !== 'deny') no('el click sirvió dos veces');
console.log('firmó con el click');
JS
  if R="$("$REAL_NODE" "$T/t32/click.js" "$H" "$RAIZ" 2>&1)"; then ok "T32 la mínima recién instalada firma con el click"; else mal "T32 la mínima no firma con el click: ${R}"; fi
  python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); sys.exit(0 if any("hook-pre-edit.js" in h.get("command","") and "Edit" in (g.get("matcher") or "") for g in d.get("hooks",{}).get("PreToolUse",[]) for h in g.get("hooks",[])) else 1)' "$H/.claude/settings.json" \
    && ok "T32 el portón de edición corre antes de Edit|Write" || mal "T32 el portón de edición no está antes de Edit|Write"
  grep -Eq 'test-scope-guard-pre|on-pre-commit|on-bash-write-gate' "$T/t32/hooks.txt" && mal "T32 hay otro freno registrado en minimal" || ok "T32 ningún otro freno"
  [ -z "$(setting "$H" cleanupPeriodDays)" ] && [ -z "$(setting "$H" env.CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR)" ] \
    && ok "T32 sin cleanupPeriodDays ni la variable de env" || mal "T32 escribió los ajustes: cleanupPeriodDays=$(setting "$H" cleanupPeriodDays) env=$(setting "$H" env.CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR)"
  [ ! -e "$H/.git-hooks" ] && ok "T32 ~/.git-hooks sin tocar" || mal "T32 tocó los hooks de git: $(ls "$H/.git-hooks" | tr '\n' ' ')"
  grep -Eq "$FULL_TASKS" "$LANZ" && mal "T32 lanzó tareas de full: $(grep -E "$FULL_TASKS" "$LANZ" | head -3 | tr '\n' ';')" || ok "T32 cero lanzamientos de full"
  ls "$H/.claude/commands/"*.md >/dev/null 2>&1 && ok "T32 copió los comandos" || mal "T32 no copió los comandos"
  grep -q 'perfil de instalación: minimal' "$T/t32/install.out" && ok "T32 el aplicador dice el perfil" || mal "T32 el aplicador no dice el perfil: $(head -c 300 "$T/t32/install.out")"
  # el CLAUDE.md sin los tres bloques de full
  if [ -f "$H/.claude/CLAUDE.md" ] && grep -q 'TYCON_BLOCK:' "$H/.claude/CLAUDE.md"; then mal "T32 CLAUDE.md trae bloques en minimal: $(grep -o 'TYCON_BLOCK:[a-z-]* START' "$H/.claude/CLAUDE.md" | tr '\n' ' ')"
  else ok "T32 CLAUDE.md sin los bloques de full"; fi

  # el control: con full, lo mismo sí escribe y sí lanza
  H="$FULL_APPLIED"; applied_full "$T/t32/full.out"
  [ "$RC" = 0 ] || mal "T32 control: el aplicador en full salió ${RC}: $(tail -n 3 "$T/t32/full.out" | tr '\n' ' ')"
  [ "$(harness_hooks "$H" "$TREE" | wc -l | tr -d ' ')" -gt 20 ] && ok "T32 control: full registra el set entero" || mal "T32 control: full registró $(harness_hooks "$H" "$TREE" | wc -l | tr -d ' ') hooks"
  [ "$(setting "$H" cleanupPeriodDays)" = 365 ] && ok "T32 control: full escribe cleanupPeriodDays" || mal "T32 control: full no escribió cleanupPeriodDays"
  [ -f "$H/.git-hooks/pre-commit" ] && ok "T32 control: full instala el pre-commit de git" || mal "T32 control: full no instaló el pre-commit de git"
  for t in harness-parity.js tokens-digest.js collect-findings.js periodic-exam.js; do
    grep -q "$t" "$LANZ" && ok "T32 control: full lanza $t" || mal "T32 control: full no lanzó $t (el «cero» de minimal no probaría nada)"
  done
  grep -q 'TYCON_BLOCK:response-style START' "$H/.claude/CLAUDE.md" 2>/dev/null && ok "T32 control: full escribe los bloques" || mal "T32 control: full no escribió el bloque de estilo"
fi

# ══ T33 · sin valor = full; rota = queda como está; la variable manda ═════════════════════════════════════════════════
if corre T33; then
  echo "T33 · Applier_UnsetIsFull_BrokenLeavesAsIs_ExplicitSwitchWins"
  # sin valor vs full explícito: mismos hooks y mismo CLAUDE.md
  H1="$T/t33/unset"; new_home "$H1"; base "$H1"; applier "$H1" "$TREE" "$T/t33/unset.out"
  H2="$FULL_APPLIED"; applied_full "$T/t33/full.out"
  # cada HOME tiene su ruta: se comparan con la HOME pasada a una marca
  # (en Windows el aplicador la escribe como `C:\…` o `C:/…`: cada texto del JSON ya leído pasa sus rutas a `C:/…` antes
  # de cambiar la HOME por la marca; sobre el texto crudo del archivo, un `\"` pegado a la ruta rompería el JSON)
  home_mark() { node -e '
const fs = require("fs");
const [entra, sale, casa, raiz] = process.argv.slice(1);
const { slashText, slashPath } = require(raiz + "/scripts/tests/lib/path-forms.js");
const h = slashPath(casa).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const marca = new RegExp(h, process.platform === "win32" ? "gi" : "g");
const cambiar = (v) => (typeof v === "string" ? slashText(v).replace(marca, "@HOME@")
  : Array.isArray(v) ? v.map(cambiar) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cambiar(x)])) : v);
fs.writeFileSync(sale, JSON.stringify(cambiar(JSON.parse(fs.readFileSync(entra, "utf8"))), null, 2) + "\n");
' "$2/.claude/settings.json" "$1" "$2" "$RAIZ"; }
  home_mark "$T/t33/unset.json" "$H1"; home_mark "$T/t33/full.json" "$H2"
  node "$RAIZ/scripts/tests/lib/settings-hooks-diff.js" "$T/t33/unset.json" "$T/t33/full.json" > "$T/t33/eq.out" 2>&1
  EQ=$?
  [ "$EQ" = 0 ] && ok "T33 sin valor registra lo mismo que full (settings-hooks-diff.js)" || mal "T33 sin valor ≠ full (rc $EQ): $(head -c 400 "$T/t33/eq.out")"
  cmp -s "$H1/.claude/CLAUDE.md" "$H2/.claude/CLAUDE.md" && ok "T33 sin valor: CLAUDE.md igual al de full" || mal "T33 sin valor: CLAUDE.md distinto del de full"
  grep -q 'perfil de instalación' "$T/t33/unset.out" && mal "T33 sin valor el aplicador habla del perfil (tiene que salir como hoy)" || ok "T33 sin valor: la salida no nombra el perfil (como hoy)"
  # rota: un full instalado con el valor roto → lo del perfil queda como está, y lo dice
  H="$FULL_APPLIED"; applied_full "$T/t33/r1.out"
  harness_hooks "$H" "$TREE" > "$T/t33/antes.txt"
  machine "$H" '{ "install": { "profile": "medio" } }'
  applier "$H" "$TREE" "$T/t33/r2.out"
  harness_hooks "$H" "$TREE" > "$T/t33/despues.txt"
  [ "$RC" = 0 ] && ok "T33 rota: el aplicador sale 0" || mal "T33 rota: salió ${RC}"
  cmp -s "$T/t33/antes.txt" "$T/t33/despues.txt" && ok "T33 rota: no saca ni agrega hooks del perfil" || mal "T33 rota: cambiaron los hooks: $(diff "$T/t33/antes.txt" "$T/t33/despues.txt" | grep '^[<>]' | head -4 | tr '\n' ' ')"
  grep -q 'perfil de instalación queda como estaba' "$T/t33/r2.out" && ok "T33 rota: lo dice" || mal "T33 rota: no lo dice: $(head -c 300 "$T/t33/r2.out")"
  #   …y sobre una HOME vacía, rota no registra lo de full (no lo agrega) salvo los dos frenos de comandos, que se
  #   registran igual (una máquina nueva con la configuración rota no queda sin frenos)
  H="$T/t33/rota-vacia"; new_home "$H"; machine "$H" '{ "install": { "profile": "medio" } }'; base "$H"; applier "$H" "$TREE" "$T/t33/r3.out"
  harness_hooks "$H" "$TREE" > "$T/t33/r3.txt"
  { minimal_hooks; printf '%s\n' 'PreToolUse:@tcg:safety-guard-pre.sh' 'PreToolUse:@tcg:test-scope-guard-pre.sh'; } | LC_ALL=C sort -u > "$T/t33/r3-want.txt"
  cmp -s "$T/t33/r3.txt" "$T/t33/r3-want.txt" && ok "T33 rota sobre una HOME vacía: lo que no depende del perfil, más los dos frenos" \
    || mal "T33 rota en HOME vacía: $(diff "$T/t33/r3-want.txt" "$T/t33/r3.txt" | grep '^[<>]' | head -5 | tr '\n' ' ')"
  # la variable manda, en los dos sentidos: minimal + TYCON_TEST_SCOPE_GUARD=1 → el freno de pruebas; minimal +
  # TYCON_SAFETY_GUARD=0 → sin el de comandos; full + TYCON_SAFETY_GUARD=0 → sin el de comandos
  H="$T/t33/min-sg"; new_home "$H"; machine "$H" '{ "install": { "profile": "minimal" } }'; base "$H"; RUN_ENV+=(TYCON_TEST_SCOPE_GUARD=1 TYCON_SAFETY_GUARD=0)
  applier "$H" "$TREE" "$T/t33/min-sg.out"
  grep -q '^PreToolUse:@tcg:test-scope-guard-pre.sh$' <(harness_hooks "$H" "$TREE") && ok "T33 minimal + TYCON_TEST_SCOPE_GUARD=1: el freno de pruebas registrado" || mal "T33 minimal + TYCON_TEST_SCOPE_GUARD=1: el freno de pruebas no está"
  grep -q 'safety-guard-pre.sh' <(harness_hooks "$H" "$TREE") && mal "T33 minimal + TYCON_SAFETY_GUARD=0: el freno de comandos quedó" || ok "T33 minimal + TYCON_SAFETY_GUARD=0: el freno de comandos ausente"
  H="$T/t33/full-sg"; new_home "$H"; machine "$H" '{ "install": { "profile": "full" } }'; base "$H"; RUN_ENV+=(TYCON_SAFETY_GUARD=0)
  applier "$H" "$TREE" "$T/t33/full-sg.out"
  grep -q 'safety-guard-pre.sh' <(harness_hooks "$H" "$TREE") && mal "T33 full + TYCON_SAFETY_GUARD=0: el freno quedó" || ok "T33 full + TYCON_SAFETY_GUARD=0: el freno ausente"
  # de full a minimal, el aplicador saca lo de full con el motivo en el reporte
  H="$FULL_APPLIED"; applied_full "$T/t33/s1.out"
  machine "$H" '{ "install": { "profile": "minimal" } }'; applier "$H" "$TREE" "$T/t33/s2.out"
  cmp -s <(harness_hooks "$H" "$TREE") <(minimal_hooks) && ok "T33 de full a minimal: el aplicador saca los hooks de full" || mal "T33 de full a minimal quedaron: $(harness_hooks "$H" "$TREE" | wc -l | tr -d ' ') hooks"
  grep -q 'fuera del perfil minimal' "$T/t33/s2.out" && ok "T33 de full a minimal: el motivo en la línea del reporte" || mal "T33 de full a minimal: sin el motivo en el reporte: $(grep -m3 ' - ' "$T/t33/s2.out" | tr '\n' ' ')"
fi

# ══ La parte del programa (T35 a T37): harness.js de verdad, con el aplicador real ═════════════════════════════════════
# shellcheck source=lib/harness-lab.sh
source "$RAIZ/scripts/tests/lib/harness-lab.sh"   # por harness_lab_pty (la terminal de juguete) y la foto de la casa
# home_hash guarda la lista de la foto anterior: home_changes dice qué cambió entre las dos últimas fotos, para que un
# «nada escrito» en rojo nombre lo que apareció
# La foto es la del laboratorio compartido (harness_lab_home_list), que deja fuera la caché de arranque que PowerShell
# escribe en Windows en la casa con que arranca, y sólo esa carpeta
home_hash() {
  [ -f "$T/home-list.txt" ] && mv "$T/home-list.txt" "$T/home-list-prev.txt"
  LAB_HOME="$1" harness_lab_home_list > "$T/home-list.txt"
  shasum -a 256 < "$T/home-list.txt" | cut -d' ' -f1
}
home_changes() { diff "$T/home-list-prev.txt" "$T/home-list.txt" 2>/dev/null | grep '^[<>]' | head -4 | tr '\n' ' '; }
# ══ HASH · HomeHash_SeesAStrayFile: la foto ve lo que aparece en la carpeta de inicio ═════════════════════════════════
# (python ya no escribe su caché durante la prueba; la foto no se achica para eso y tiene que seguir viendo lo demás)
if corre HASH; then
  echo "HASH · HomeHash_SeesAStrayFile"
  H="$T/hash"; mkdir -p "$H/.claude"; ANTES="$(home_hash "$H")"
  mkdir -p "$H/Library/Caches/com.apple.python" && : > "$H/Library/Caches/com.apple.python/algo.pyc"
  [ "$(home_hash "$H")" != "$ANTES" ] && ok "HASH la foto cambia con un archivo nuevo en la carpeta de inicio" || mal "HASH la foto no vio el archivo nuevo"
fi
harness() { # harness <salida> <args…> → el programa del árbol de laboratorio con el ambiente aislado; el exit code en RC
  local out="$1"; shift
  RC=0; "${RUN_ENV[@]}" TYCON_GUARD_LIB_FOR_TEST="$T/sin-freno.js" node "$TREE/scripts/setup/harness.js" "$@" > "$out" 2>&1 || RC=$?
}
# installed_full <salida> → en $FULL_INSTALLED, una HOME nueva con `harness.js install --profile full --yes`. Como
# applied_full: la primera vez instala; las siguientes copian esa primera en la misma ruta. Deja RC y RUN_ENV.
FULL_INSTALLED="$T/full-installed/home"
installed_full() {
  mkdir -p "$(dirname "$1")"   # la carpeta del caso, que antes creaba su HOME
  if [ -d "$T/full-installed.molde" ]; then
    rm -rf "$FULL_INSTALLED"; cp -Rp "$T/full-installed.molde" "$FULL_INSTALLED"; links_back "$FULL_INSTALLED" "$T/full-installed.links"
    cp "$T/full-installed.out" "$1"; RC="$FULL_INSTALLED_RC"
    base "$FULL_INSTALLED"; return
  fi
  new_home "$FULL_INSTALLED"; base "$FULL_INSTALLED"
  harness "$1" install --profile full --yes; FULL_INSTALLED_RC="$RC"
  cp "$1" "$T/full-installed.out"; mold_links "$FULL_INSTALLED" "$T/full-installed.links"; cp -Rp "$FULL_INSTALLED" "$T/full-installed.molde"
}
state_profile() { python3 -c "
import json,sys
try: s=json.load(open(sys.argv[1], encoding='utf-8'))
except Exception: print('sin-estado'); sys.exit(0)
p=s.get('profile') or {}
print('%s|%s' % (p.get('value'), p.get('origin')))" "$1/.claude/.tycon-pipeline/harness-state.json"; }
machine_profile() { python3 -c "
import json,sys
try: print((json.load(open(sys.argv[1], encoding='utf-8')).get('install') or {}).get('profile'))
except Exception: print('sin-archivo')" "$1/.claude/tycon.json"; }

# ══ T35 · install --profile: escribe la clave después de la conformidad; el plan cambia con el perfil ══════════════════
if corre T35; then
  echo "T35 · Install_Profile_WritesKeyAfterConsent_PlanDiffersByProfile_EnvConflictExit2"
  H="$T/t35/home"; new_home "$H"; base "$H"
  harness "$T/t35/dry-min.out" install --dry-run --profile minimal; R1=$RC
  harness "$T/t35/dry-full.out" install --dry-run --profile full; R2=$RC
  if [ "$R1" = 0 ] && [ "$R2" = 0 ] && grep -q 'perfil: minimal (--profile)' "$T/t35/dry-min.out" && grep -q 'perfil: full (--profile)' "$T/t35/dry-full.out" \
     && ! cmp -s <(grep -v '^perfil:' "$T/t35/dry-min.out") <(grep -v '^perfil:' "$T/t35/dry-full.out"); then ok "T35 --dry-run con cada perfil: dos planes distintos, con el perfil en la cabecera"
  else mal "T35 --dry-run por perfil: rc ${R1}/${R2} · $(grep -m1 '^perfil' "$T/t35/dry-min.out") · $(grep -m1 '^perfil' "$T/t35/dry-full.out")"; fi
  # en minimal frenan dos: el freno de comandos destructivos y el portón de edición
  grep -Eq '\(2 pueden frenar' "$T/t35/dry-min.out" && ok "T35 el plan de minimal cuenta dos frenos (el de comandos y el portón de edición)" || mal "T35 el plan de minimal no cuenta dos frenos: $(grep -Em1 'frenar|hooks' "$T/t35/dry-min.out")"
  grep -Eq 'puede(n)? frenar' "$T/t35/dry-full.out" && ok "T35 espejo: el plan de full sí cuenta frenos" || mal "T35 espejo: el plan de full no cuenta frenos (el «ninguno» de minimal no probaría nada)"
  # las tareas de fondo de full no se anuncian en el plan de minimal
  BG='recorre de fondo el historial de git'
  { ! grep -q "$BG" "$T/t35/dry-min.out" && grep -q "$BG" "$T/t35/dry-full.out"; } && ok "T35 el plan de minimal no anuncia las tareas de fondo de full (el de full sí)" \
    || mal "T35 tareas de fondo por perfil: minimal $(grep -c "$BG" "$T/t35/dry-min.out") · full $(grep -c "$BG" "$T/t35/dry-full.out")"
  [ ! -e "$H/.claude/tycon.json" ] && [ ! -e "$H/.claude/.tycon-pipeline" ] && ok "T35 --dry-run --profile no escribe nada" || mal "T35 --dry-run --profile escribió"
  # «n» en la terminal: ni tycon.json. Con `--profile` y terminal se preguntan antes las integraciones y
  # el paquete (Enter y Enter: ninguna, no), y recién después la conformidad
  H="$T/t35/no"; new_home "$H"; base "$H"; ANTES="$(home_hash "$H")"
  harness_lab_pty $'\n\nn' "${RUN_ENV[@]}" node "$TREE/scripts/setup/harness.js" install --profile minimal > "$T/t35/no.out" 2>&1
  { [ "$(home_hash "$H")" = "$ANTES" ] && [ ! -e "$H/.claude/tycon.json" ]; } && ok "T35 con «n» no queda ni tycon.json" || mal "T35 con «n» quedó algo: $(machine_profile "$H") · $(tail -n 2 "$T/t35/no.out" | tr '\n' ' ')"
  # la variable dice otro valor que --profile: 2 nombrando la variable, sin escribir
  H="$T/t35/env"; new_home "$H"; base "$H"; ANTES="$(home_hash "$H")"; RUN_ENV+=(TYCON_INSTALL_PROFILE=full)
  harness "$T/t35/env.out" install --profile minimal --yes
  { [ "$RC" = 2 ] && grep -q 'TYCON_INSTALL_PROFILE' "$T/t35/env.out" && [ "$(home_hash "$H")" = "$ANTES" ]; } && ok "T35 la variable contradice a --profile: 2 nombrando la variable, nada escrito" \
    || mal "T35 variable contra --profile: rc ${RC} · cambió en la casa: «$(home_changes)» · $(head -c 200 "$T/t35/env.out")"
  # --profile minimal --yes: la clave y el estado
  H="$T/t35/min"; new_home "$H"; base "$H"
  harness "$T/t35/min.out" install --profile minimal --yes
  [ "$RC" = 0 ] && ok "T35 install --profile minimal --yes instala" || mal "T35 install --profile minimal --yes salió ${RC}: $(tail -n 4 "$T/t35/min.out" | tr '\n' ' ')"
  [ "$(machine_profile "$H")" = minimal ] && ok "T35 tycon.json con install.profile: minimal" || mal "T35 tycon.json: $(machine_profile "$H")"
  [ "$(state_profile "$H")" = "minimal|maquina" ] && ok "T35 el estado guarda el perfil y su origen" || mal "T35 el estado: $(state_profile "$H")"
  cmp -s <(harness_hooks "$H" "$TREE") <(minimal_hooks) && ok "T35 instaló los hooks de minimal" || mal "T35 hooks tras --profile minimal: $(harness_hooks "$H" "$TREE" | wc -l | tr -d ' ')"
  grep -q 'perfil: minimal' "$T/t35/min.out" && ok "T35 el cierre nombra el perfil" || mal "T35 el cierre no nombra el perfil: $(tail -n 8 "$T/t35/min.out" | tr '\n' ' ')"
  # sin --profile y sin que nadie lo diga: no es «full (sin elegir)» — sin terminal sale 2
  # pidiendo el perfil, también con --yes, y no escribe nada (las preguntas las prueba harness-questions.test.sh)
  H="$T/t35/unset"; new_home "$H"; base "$H"; ANTES="$(home_hash "$H")"
  harness "$T/t35/unset.out" install --yes
  { [ "$RC" = 2 ] && grep -q 'elegí el perfil' "$T/t35/unset.out" && [ "$(home_hash "$H")" = "$ANTES" ]; } && ok "T35 sin --profile y sin terminal: 2 pidiendo el perfil, nada escrito (tanda D)" \
    || mal "T35 sin --profile: rc ${RC} · cambió en la casa: «$(home_changes)» · $(head -n 2 "$T/t35/unset.out" | tr '\n' ' ') · tycon.json $(machine_profile "$H")"
  # con el perfil del equipo: full (perfil), sin tocar tycon.json, y una segunda corrida no pregunta (nada que escribir).
  # La copia pública no trae el perfil del equipo: ahí NO MEDIDO (en el repo interno, que falte sigue siendo rojo).
  if [ ! -f "$TEAM_PROFILE" ] && [ ! -f "$RAIZ/scripts/publishing/public-repos.json" ]; then
    echo "  ⏭   — T35 perfil del equipo: NO MEDIDO en la copia — no trae team-profile.json"
  else
  H="$T/t35/team"; new_home "$H"; base "$H" "$TEAM_PROFILE"
  harness "$T/t35/team.out" install --yes
  { [ "$RC" = 0 ] && grep -q 'perfil: full (perfil)' "$T/t35/team.out" && [ ! -e "$H/.claude/tycon.json" ]; } && ok "T35 el perfil del equipo: full (perfil), sin tocar tycon.json" \
    || mal "T35 perfil del equipo: rc ${RC} · $(grep -m1 'perfil' "$T/t35/team.out")"
  harness_lab_pty - "${RUN_ENV[@]}" node "$TREE/scripts/setup/harness.js" install > "$T/t35/team2.out" 2>&1
  { ! grep -q '¿Instalo?' "$T/t35/team2.out" && grep -q 'sin cambios' "$T/t35/team2.out"; } && ok "T35 máquina del equipo instalada: install no pregunta nada" || mal "T35 máquina del equipo: $(tail -n 3 "$T/t35/team2.out" | tr '\n' ' ')"
  fi
fi

# ══ T36 · el cambio de perfil: de full a minimal quita lo registrado; volver a full lo repone ═══════════════════════════
if corre T36; then
  echo "T36 · Profile_Switch_FullToMinimalRemovesRegistered_BackAdds_IntegrationBringsItsOwn"
  H="$FULL_INSTALLED"; installed_full "$T/t36/full.out"
  [ "$RC" = 0 ] || mal "T36 install --profile full salió ${RC}: $(tail -n 3 "$T/t36/full.out" | tr '\n' ' ')"
  # lo ajeno: un hook propio en settings.json y un texto propio en CLAUDE.md
  python3 - "$H/.claude/settings.json" <<'PY'
import json, sys
p = sys.argv[1]; s = json.load(open(p, encoding="utf-8"))
s.setdefault("hooks", {}).setdefault("Stop", []).append({"hooks": [{"type": "command", "command": "echo mio"}]})
s["miClave"] = 7
json.dump(s, open(p, "w", encoding="utf-8"), indent=2)
PY
  printf '\nmi texto propio\n' >> "$H/.claude/CLAUDE.md"
  harness "$T/t36/dry.out" install --profile minimal --dry-run
  { grep -q '^quita:' "$T/t36/dry.out" && grep -q 'cleanupPeriodDays\|ajuste' "$T/t36/dry.out"; } && ok "T36 el plan de full a minimal trae «quita:»" || mal "T36 el plan no trae «quita:»: $(head -n 30 "$T/t36/dry.out" | tr '\n' '|' | head -c 500)"
  harness "$T/t36/min.out" install --profile minimal --yes
  [ "$RC" = 0 ] || mal "T36 install --profile minimal salió ${RC}: $(tail -n 4 "$T/t36/min.out" | tr '\n' ' ')"
  cmp -s <(harness_hooks "$H" "$TREE") <(minimal_hooks) && ok "T36 de full a minimal: quedan los hooks de minimal" || mal "T36 hooks tras pasar a minimal: $(harness_hooks "$H" "$TREE" | wc -l | tr -d ' ')"
  [ -z "$(setting "$H" cleanupPeriodDays)" ] && ok "T36 se fueron los dos ajustes" || mal "T36 quedó cleanupPeriodDays"
  [ ! -e "$H/.git-hooks/pre-commit" ] && ok "T36 se fueron los hooks de git" || mal "T36 quedó el pre-commit de git"
  grep -q 'TYCON_BLOCK:response-style START' "$H/.claude/CLAUDE.md" && mal "T36 quedó el bloque de estilo" || ok "T36 se fueron los bloques de full"
  { grep -q '"echo mio"' "$H/.claude/settings.json" && [ "$(setting "$H" miClave)" = 7 ] && grep -q '^mi texto propio$' "$H/.claude/CLAUDE.md"; } && ok "T36 lo ajeno de settings.json y de CLAUDE.md quedó igual" || mal "T36 se perdió algo ajeno"
  REASON="$(python3 -c "
import json,os,sys
d=sys.argv[1]; rs=[]
for n in sorted(os.listdir(d)):
    try: rs.append(json.load(open(os.path.join(d,n,'manifest.json'))).get('reason'))
    except Exception: pass
print(' '.join(str(r) for r in rs))" "$H/.claude/.tycon-pipeline/harness/backups" 2>/dev/null)"
  printf '%s' "$REASON" | grep -w profile >/dev/null && ok "T36 copia de respaldo con reason: profile" || mal "T36 sin copia «profile» (copias: ${REASON})"
  # de vuelta a full: lo repone
  harness "$T/t36/back.out" install --profile full --yes
  { [ "$RC" = 0 ] && [ "$(setting "$H" cleanupPeriodDays)" = 365 ] && [ -f "$H/.git-hooks/pre-commit" ] && grep -q 'TYCON_BLOCK:response-style START' "$H/.claude/CLAUDE.md" \
    && [ "$(harness_hooks "$H" "$TREE" | wc -l | tr -d ' ')" -gt 20 ]; } && ok "T36 de vuelta a full: lo repone todo" || mal "T36 de vuelta a full: rc ${RC} · $(harness_hooks "$H" "$TREE" | wc -l | tr -d ' ') hooks · $(tail -n 3 "$T/t36/back.out" | tr '\n' ' ')"
  # el cambio por archivo: `apply --dry-run` lo muestra antes (qué quita y que el perfil cambia),
  # y el próximo startup lo aplica, con su copia y sin preguntar
  machine "$H" '{ "install": { "profile": "minimal" } }'
  ANTES="$(home_hash "$H")"
  harness "$T/t36/apply-dry.out" apply --dry-run
  { [ "$RC" = 0 ] && grep -q 'pasa de full a minimal' "$T/t36/apply-dry.out" && grep -q '^quita:' "$T/t36/apply-dry.out" && grep -q 'ajustes' "$T/t36/apply-dry.out" && grep -q 'hooks globales de git' "$T/t36/apply-dry.out" && [ "$(home_hash "$H")" = "$ANTES" ]; } \
    && ok "T36 apply --dry-run con el perfil cambiado en el archivo: dice el cambio y lo que quita (ajustes y hooks de git), sin escribir" \
    || mal "T36 apply --dry-run con el cambio pendiente: rc ${RC} · cambió en la casa: «$(home_changes)» · $(tr '\n' '|' < "$T/t36/apply-dry.out" | head -c 500)"
  harness "$T/t36/startup.out" startup
  { [ "$RC" = 0 ] && cmp -s <(harness_hooks "$H" "$TREE") <(minimal_hooks) && [ "$(state_profile "$H")" = "minimal|maquina" ]; } && ok "T36 el cambio por archivo lo aplica el próximo startup" \
    || mal "T36 startup tras cambiar el archivo: rc ${RC} · $(harness_hooks "$H" "$TREE" | wc -l | tr -d ' ') hooks · estado $(state_profile "$H")"
  [ "$(wc -l < "$T/t36/startup.out" | tr -d ' ')" -le 1 ] && ok "T36 startup sigue en una línea como mucho" || mal "T36 startup imprimió $(wc -l < "$T/t36/startup.out" | tr -d ' ') líneas"
  # un paso apagado a mano no se lee como «no es del perfil nuevo»: con TYCON_NO_COMMANDS_SYNC=1 los comandos no se
  # reportan, y el cambio de full a minimal NO los borra (están en los dos perfiles)
  H="$FULL_INSTALLED"; installed_full "$T/t36/oo1.out"
  N_CMD="$(ls "$H/.claude/commands/"*.md 2>/dev/null | wc -l | tr -d ' ')"
  RUN_ENV+=(TYCON_NO_COMMANDS_SYNC=1)
  harness "$T/t36/oo2.out" install --profile minimal --yes
  { [ "$RC" = 0 ] && [ "${N_CMD:-0}" -gt 0 ] && [ "$(ls "$H/.claude/commands/"*.md 2>/dev/null | wc -l | tr -d ' ')" = "$N_CMD" ] && [ -z "$(setting "$H" cleanupPeriodDays)" ]; } \
    && ok "T36 con los comandos apagados a mano, pasar a minimal no los borra (y sí quita lo de full)" \
    || mal "T36 opt-out en el cambio: rc ${RC} · comandos ${N_CMD} → $(ls "$H/.claude/commands/"*.md 2>/dev/null | wc -l | tr -d ' ') · cleanupPeriodDays «$(setting "$H" cleanupPeriodDays)» · salida: $(tail -n 15 "$T/t36/oo2.out" | tr '\n' '|' | head -c 2500)"
  # una integración prendida trae lo suyo también en minimal
  H="$T/t36/engram"; new_home "$H"; base "$H"; RUN_ENV+=(TYCON_ENGRAM=1)
  harness "$T/t36/engram.out" install --profile minimal --yes
  { [ "$RC" = 0 ] && harness_hooks "$H" "$TREE" | grep 'engram-pre-commit.sh' >/dev/null && harness_hooks "$H" "$TREE" | grep 'engram-drift-notice.js' >/dev/null; } && ok "T36 engram prendida en minimal: sus hooks están" \
    || mal "T36 engram en minimal: rc ${RC} · $(harness_hooks "$H" "$TREE" | grep engram | tr '\n' ' ')"
fi

# ══ T37 · un perfil inválido: por opción, en el archivo o en la variable ═══════════════════════════════════════════════
if corre T37; then
  echo "T37 · Profile_Invalid_OptionFileEnv_Exit2NothingWritten"
  H="$T/t37/opt"; new_home "$H"; base "$H"; ANTES="$(home_hash "$H")"
  harness "$T/t37/opt.out" install --profile medio --yes
  { [ "$RC" = 2 ] && grep -q 'perfil «medio»: tiene que ser minimal o full' "$T/t37/opt.out" && [ "$(home_hash "$H")" = "$ANTES" ]; } && ok "T37 --profile medio: 2 con los dos válidos, nada escrito" || mal "T37 --profile medio: rc ${RC} · cambió en la casa: «$(home_changes)» · $(head -c 200 "$T/t37/opt.out")"
  # `--profile` con `--from-existing` (esa corrida no aplica nada): 2, no se ignora en silencio
  harness "$T/t37/fe.out" install --from-existing --profile minimal
  { [ "$RC" = 2 ] && grep -q -- '--profile no va con --from-existing' "$T/t37/fe.out" && [ "$(home_hash "$H")" = "$ANTES" ]; } && ok "T37 --profile con --from-existing: 2, nada escrito" \
    || mal "T37 --profile con --from-existing: rc ${RC} · cambió en la casa: «$(home_changes)» · $(head -c 200 "$T/t37/fe.out")"
  H="$T/t37/file"; new_home "$H"; machine "$H" '{ "install": { "profile": "medio" } }'; base "$H"; ANTES="$(home_hash "$H")"
  harness "$T/t37/file.out" install --yes
  { [ "$RC" = 2 ] && grep -q 'tycon.json' "$T/t37/file.out" && grep -q 'install.profile' "$T/t37/file.out" && grep -q 'minimal, full' "$T/t37/file.out" && [ "$(home_hash "$H")" = "$ANTES" ]; } \
    && ok "T37 el valor inválido en el archivo: 2 con archivo, clave y motivo, nada escrito" || mal "T37 archivo inválido: rc ${RC} · cambió en la casa: «$(home_changes)» · $(head -c 300 "$T/t37/file.out")"
  H="$T/t37/env"; new_home "$H"; base "$H"; RUN_ENV+=(TYCON_INSTALL_PROFILE=medio); ANTES="$(home_hash "$H")"
  harness "$T/t37/env.out" install --yes
  { [ "$RC" = 2 ] && grep -q 'TYCON_INSTALL_PROFILE' "$T/t37/env.out" && [ "$(home_hash "$H")" = "$ANTES" ]; } && ok "T37 la variable inválida: 2 nombrándola, nada escrito" || mal "T37 variable inválida: rc ${RC} · cambió en la casa: «$(home_changes)» · $(head -c 200 "$T/t37/env.out")"
  # startup con la configuración rota: sale 0 con su aviso
  H="$FULL_INSTALLED"; installed_full "$T/t37/s1.out"
  machine "$H" '{ "install": { "profile": "medio" } }'
  harness "$T/t37/s2.out" startup
  NOTICE="$(python3 -c "import json,sys; print(json.load(open(sys.argv[1], encoding='utf-8')).get('notice') or '')" "$H/.claude/.tycon-pipeline/harness-state.json" 2>/dev/null)"
  { [ "$RC" = 0 ] && printf '%s' "$NOTICE" | grep 'perfil' >/dev/null; } && ok "T37 startup con el perfil roto: 0 con su aviso" || mal "T37 startup con el perfil roto: rc ${RC} · aviso «${NOTICE}»"
  # el freno de producción instalado con un lector que no conoce la sección: el aviso de setKey, y sigue
  printf "const VOCABULARIO = Object.freeze({ ado: Object.freeze({ org: 'texto' }) });\n" > "$T/freno-viejo.js"
  H="$T/t37/guard"; new_home "$H"; base "$H"
  RC=0; "${RUN_ENV[@]}" TYCON_GUARD_LIB_FOR_TEST="$T/freno-viejo.js" node "$TREE/scripts/setup/harness.js" install --profile minimal --yes > "$T/t37/guard.out" 2>&1 || RC=$?
  { [ "$RC" = 0 ] && grep -q 'freno de producción' "$T/t37/guard.out" && grep -q 'install-guard.sh' "$T/t37/guard.out"; } && ok "T37 un freno instalado que no conoce la sección: el aviso con el comando, y sigue" \
    || mal "T37 aviso del freno: rc ${RC} · $(grep -m1 'freno' "$T/t37/guard.out")"
fi

# ══ REG · regresiones que piden el aplicador de juguete ═════════════════════════════
# un cambio de perfil sin el reporte de piezas del aplicador no sabe qué sobra: no quita nada, y por eso
# tampoco anota el perfil nuevo — el arranque siguiente, con reporte, lo reintenta. Si lo anotara igual, lo de full
# que el aplicador no saca solo (los ajustes, los hooks de git) quedaría para siempre.
if corre REG; then
  echo "REG · el cambio de perfil sin reporte no se da por hecho"
  OUT="$( (
    harness_lab_create "$T/reg-lab" >/dev/null || { echo "MAL no pude armar el laboratorio"; exit 0; }
    H="node $LAB_TREE/scripts/setup/harness.js"
    $H install --yes >/dev/null 2>&1 || echo "MAL install previo"
    printf '{ "install": { "profile": "minimal" } }\n' > "$LAB_HOME/.claude/tycon.json"
    st() { python3 -c "import json,sys; print((json.load(open(sys.argv[1])).get('profile') or {}).get('value'))" "$LAB_HOME/.claude/.tycon-pipeline/harness-state.json"; }
    LAB_APPLIER_NO_REPORT=1 $H startup >/dev/null 2>&1
    echo "SIN-REPORTE $(st)"
    $H startup >/dev/null 2>&1
    echo "CON-REPORTE $(st)"
  ) 2>&1 )"
  case "$OUT" in *"MAL"*) mal "REG laboratorio: $OUT" ;; esac
  printf '%s\n' "$OUT" | grep '^SIN-REPORTE full$' >/dev/null && ok "REG sin reporte, el perfil nuevo no se anota (queda full: se reintenta)" || mal "REG sin reporte: $(printf '%s' "$OUT" | tr '\n' ' ')"
  printf '%s\n' "$OUT" | grep '^CON-REPORTE minimal$' >/dev/null && ok "REG …y el arranque siguiente, con reporte, lo completa" || mal "REG con reporte: $(printf '%s' "$OUT" | tr '\n' ' ')"
fi

echo
if [ "$FALLOS" -gt 0 ]; then echo "FALLARON $FALLOS chequeo(s)"; exit 1; fi
echo "todo verde"; exit 0
