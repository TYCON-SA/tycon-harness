#!/usr/bin/env bash
# harness-health.test.sh — la comprobación de salud después de aplicar una versión (T25).
#
# Lo que no se puede perder:
#   T25 · una versión nueva que deja la máquina rota NO se da por buena porque el aplicador salió 0. Cuatro roturas: un
#         `PreToolUse` que sale 2 en todo (deja una máquina sin Bash), un hook con error de sintaxis, `harness.js` roto, y
#         la suite rápida del aplicador que imprime «FALLÓ». En cada una: restaurada por piezas (hooks y bloques como en
#         la versión anterior), las fuentes de vuelta en la anterior y en `main`, `failed` anotado con su `reason` y las
#         puntas que fallaron, dos `startup` seguidos NO reintentan el mismo commit, `update --yes` sí, `doctor` en rojo,
#         y la copia fija de arranque sin refrescar (mismo sha256). Una versión sana: `last_health` escrito y la copia
#         fija refrescada (con `program/harness.js`). Un `merge` a medias («unable to unlink», simulado con un
#         directorio del árbol sin permiso de escritura) es `interrupted`: restaura y SÍ reintenta en el arranque
#         siguiente.
#   UNIT · `health.check` directo (scripts/setup/harness/health.js): un hook por evento —el primero registrado— con su
#         payload mínimo desde un repo vacío temporal que se borra; sale 2 = falla, tope vencido = aviso; `node --check` /
#         `bash -n` de cada hook del reporte (`@tcg:x` → árbol, lo demás → agent-skills); «FALLÓ» en la salida del
#         aplicador; `doctor --json` con `fail` (o que no responde) = falla.
#   T99 · en Windows la sintaxis de un hook `.sh` se revisa con el bash de Git, nunca con el
#         `bash` del PATH (puede ser el lanzador de WSL); sin el de Git, aviso «sin comprobar» y no falla; un `.sh` con
#         `\r\n` es un AVISO con el guion y el remedio, nunca una falla (está en el disco del clon: volver atrás no lo
#         arregla), y uno que no se puede leer es «sin comprobar»; y el primer `.sh` de un evento se lanza con ese bash,
#         no con cmd.exe. En Mac y Linux no cambia.
#   EPIPE · un hook que sale sin leer su payload corrió: el EPIPE que trae spawnSync con el código de salida no es «no pude
#         lanzarlo» (sin esto, la salud da un aviso falso de a ratos y T99 sale rojo inestable en public-ci). Lo mismo con
#         el EOF de Windows, también en el piso de Node y en el banco: el que no arrancó o que cortaron sigue en rojo.
#   TASKS · una tarea programada de la Mac que llama a un guion del arnés que ya no está se dice, en la salud y en `doctor`,
#         como aviso y nunca como falla; una ajena no se nombra y una que no se puede leer es «sin comprobar».
#
# Nota de laboratorio: con `chmod 000` git no puede ni mirar el archivo y el
# merge falla con «would be overwritten by merge» (bloqueada, no interrumpida). El texto que decide `interrupted` («unable to unlink»)
# sale con el directorio sin permiso de ESCRITURA (`chmod 555`), que es lo que se usa acá. Como root (CI en contenedor)
# los permisos no frenan nada: ese caso se omite y se dice.
#
# Laboratorio: scripts/tests/lib/harness-lab.sh. Nunca ~/.claude ni el checkout real. 🔴 Sin pipes sobre el comando medido.
#
#   T38 · la salud en las dos formas de máquina que deja la unión de los dos repos: un hook de
#         skills llega, se registra con la ruta fija ~/.claude/agent-skills y la salud pasa; y en la de dos copias, el
#         aviso de doctor no tira abajo la salud (con un rojo, esa máquina volvería atrás cada versión).
#
# Uso: bash scripts/tests/harness-health.test.sh [--only T25|T25-DENY|T25-SYNTAX|T25-HARNESS|T25-SUITE|T25-SANA|T25-INTERRUPTED|UNIT|T38|T38-PROFILE|T99|EPIPE|TASKS]
#   (T38 es la salud en las dos formas de máquina; T38-PROFILE, la salud en minimal, con eventos sin hooks)
set -uo pipefail
RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source "$RAIZ/scripts/tests/lib/harness-lab.sh"
# las rutas que van DENTRO de un texto (el código de un hook, una variable que lee node) van en la forma de node: en
# Windows, node lee `/tmp/x` como `D:\tmp\x`
# shellcheck source=lib/native-path.sh
source "$RAIZ/scripts/tests/lib/native-path.sh"
case "$(uname -s 2>/dev/null)" in MINGW*|MSYS*|CYGWIN*) ES_WINDOWS=1 ;; *) ES_WINDOWS=0 ;; esac
# El arranque corre en el lugar: desprendido, con la máquina cargada (la puerta de pruebas corre varias suites a la vez)
# pasa sus 20 s de espera, sale 0 y sigue aparte con el candado tomado, y el comando siguiente de la prueba sale 3
# «otra sesión está actualizando». El arranque desprendido con su candado lo mide harness-update.test.sh (T39L).
export TYCON_STARTUP_DETACH=0
ONLY=""; [ "${1:-}" = "--only" ] && ONLY="${2:-}"
corre() { [ -z "$ONLY" ] || [ "$ONLY" = "$1" ] || [ "${1%%-*}" = "$ONLY" ]; }
FALLOS=0
ok()  { echo "  ok   — $1"; }
mal() { echo "  MAL  — $1"; FALLOS=$((FALLOS+1)); }
# en Windows, `C:/…`: la forma en que git guarda y contesta las rutas que el laboratorio compara
BASE="$(native_path "$(mktemp -d "${TMPDIR:-/tmp}/harness-health.XXXXXX")")"
node "$RAIZ/scripts/tests/lib/lab-guard.js" "$BASE" harness-health || exit 1
trap 'chmod -R u+rwx "$BASE" 2>/dev/null; rm -rf "$BASE"' EXIT
j() { python3 -c "import json,sys; d=json.load(open(sys.argv[1], encoding='utf-8')); print($2)" "$1" 2>/dev/null; }
ESTADO() { printf '%s' "$LAB_HOME/.claude/.tycon-pipeline/harness-state.json"; }
estado() { j "$(ESTADO)" "$1"; }
estado_set() { python3 -c "import json,sys; p=sys.argv[1]; d=json.load(open(p, encoding='utf-8')); $1; json.dump(d, open(p,'w', encoding='utf-8'), indent=2)" "$(ESTADO)"; }
head_de() { harness_lab_git "$1" rev-parse HEAD; }
rama_de() { harness_lab_git "$1" rev-parse --abbrev-ref HEAD; }
# las corridas del aplicador de juguete con un VERSION dado (prueba de que se intentó esa versión)
corridas_v() { local n; n="$(grep -c "^run check=0 .*version=$1 at=" "$LAB_HOME/.claude/.tycon-pipeline/lab-applier.log" 2>/dev/null)"; echo "${n:-0}"; }
# todos los hooks de settings.json, «EVENTO|command», ordenados
hooks_settings() {
  python3 -c 'import json,sys
s=json.load(open(sys.argv[1], encoding="utf-8"))
out=[]
for ev,bl in (s.get("hooks") or {}).items():
    for b in bl:
        for h in b.get("hooks",[]): out.append(ev+"|"+h.get("command",""))
print("\n".join(sorted(out)))' "$TYCON_SETTINGS_PATH"
}
bloques() { grep -o 'TYCON_BLOCK:[^ ]* START' "$CLAUDE_MD_PATH" 2>/dev/null | LC_ALL=C sort; }
# la copia fija de arranque: bootstrap* y program/ (sin copias de seguridad, registro ni candado)
copia_fija_hash() {
  ( cd "$LAB_HOME/.claude/.tycon-pipeline/harness" 2>/dev/null || exit 0
    { find . -maxdepth 1 -type f -name 'bootstrap*' -print0; [ -d program ] && find ./program -type f -print0; } | LC_ALL=C sort -z \
      | tree_file_sums ) | shasum -a 256 | cut -d' ' -f1
}
sha_de() { shasum -a 256 < "$1" 2>/dev/null | cut -d' ' -f1; }
# una versión nueva del árbol: VERSION y un comentario en bootstrap.js (si la copia fija se refrescara, se vería);
# con «harness», además, harness.js queda con un error de sintaxis
publicar_version() { # publicar_version <n> [harness]
  local v="$1" a="$LAB_AUTHOR_TREE"
  harness_lab_git "$a" pull -q --ff-only origin main >/dev/null 2>&1 || true
  printf '%s\n' "$v" > "$a/VERSION"
  printf '// versión de laboratorio %s\n' "$v" >> "$a/scripts/setup/harness/bootstrap.js"
  [ "${2:-}" = harness ] && printf '\n)( harness.js roto a propósito (T25) ;\n' >> "$a/scripts/setup/harness.js"
  harness_lab_git "$a" add -A >/dev/null
  harness_lab_git "$a" commit -q -m "versión $v" >/dev/null
  harness_lab_git "$a" push -q origin main >/dev/null 2>&1
}
# el código del hook de juguete que mata a harness.js en medio de la salud, la primera vez que lo lanzan (mientras exista
# la bandera). En Mac y Linux sube por los padres con `ps` hasta el proceso de harness.js (el shell de la salud puede
# haber hecho exec). En Windows no hay `ps -o`, y leer los padres con PowerShell tarda más que el plazo del gancho con la
# máquina cargada: el número de harness.js sale del candado que tiene tomado mientras corre la salud (el primer renglón
# de `pid`, scripts/setup/harness/lock.js; la carpeta del estado vieja o la nueva). La bandera y el candado van en la
# forma de node: en Windows una ruta de bash escrita en el código es otra carpeta
asesino_js() { # asesino_js <bandera>
  local js
  js="$(cat <<'JS'
const fs = require('fs');
const { execSync } = require('child_process');
const bandera = '__BANDERA__';
if (fs.existsSync(bandera)) {
  fs.unlinkSync(bandera);
  const esHarness = (c) => String(c || '').split('\\').join('/').includes('scripts/setup/harness.js');
  let victima = null;
  let motivo = 'no encontré harness.js entre los padres de ' + process.pid;
  if (process.platform === 'win32') {
    const leido = ['__CANDADO_VIEJO__', '__CANDADO_NUEVO__'].map((f) => { try { return fs.readFileSync(f, 'utf8').split('\n')[0].trim(); } catch (e) { return ''; } });
    const pid = Number(leido.find(Boolean));
    if (Number.isInteger(pid) && pid > 0 && pid !== process.pid) victima = pid;
    else motivo = 'el candado de harness.js no dice su proceso (leí «' + leido.join('» y «') + '»)';
  } else {
    let p = process.ppid;
    for (let i = 0; i < 5 && p > 1; i++) {
      const [pp, ...cmd] = execSync('ps -o ppid=,command= -p ' + p).toString().trim().split(/\s+/);
      if (esHarness(cmd.join(' '))) { victima = p; break; }
      p = Number(pp);
    }
  }
  // sin harness.js entre los padres (o sin poder leerlos) se deja dicho: el caso sale rojo por esto y no por otra causa
  if (victima) process.kill(victima, 'SIGKILL');
  else fs.writeFileSync(bandera + '.sin-padre', motivo + '\n');
}
process.exit(0);
JS
)"
  js="${js//__BANDERA__/$(native_path "$1")}"
  js="${js//__CANDADO_VIEJO__/$(native_path "$LAB_HOME/.claude/.tycon-pipeline/harness/harness.lock/pid")}"
  js="${js//__CANDADO_NUEVO__/$(native_path "$LAB_HOME/.tycon/state/harness/harness.lock/pid")}"
  printf '%s' "$js"
}
# un arranque que de verdad sale a la red (sin el «< 10 min» de last_fetch)
arranque() { estado_set "d['last_fetch']=None"; harness startup; }
export TYCON_UPDATE_APPLY=auto   # la política del equipo, sin perfil en el laboratorio: startup aplica

# ═══ T25 · Health_AfterApply_BrokenHookOrHarness_AutoRestore_NoRetry — las cuatro roturas ═════════════════════════════
caso_roto() { # caso_roto <id> <deny|syntax|harness|suite> <reasons aceptadas, separadas por |>
  local id="$1" tipo="$2" reasons="$3" suite="" SALIDA RC V1_T V1_S V2_T V2_S HOOKS_V1 BLOQUES_V1 COPIA_V1 N2 R
  echo "· $id ($tipo)"
  harness_lab_create "$BASE/$id" >/dev/null
  harness install --yes >/dev/null 2>&1 || mal "$id install previo falló"
  arranque >/dev/null 2>&1
  V1_T="$(head_de "$LAB_TREE")"; V1_S="$(head_de "$LAB_SKILLS")"
  HOOKS_V1="$(hooks_settings)"; BLOQUES_V1="$(bloques)"; COPIA_V1="$(copia_fija_hash)"
  # la versión 2: un bloque nuevo siempre (la restauración tiene que sacarlo) y la rotura de este caso
  harness_lab_publish_block lab-v2
  case "$tipo" in
    deny)   harness_lab_publish_hook PreToolUse tycon-pipeline/deny-all.js 'process.stdout.write(JSON.stringify({ decision: "block", reason: "laboratorio T25" })); process.exit(2);' ;;
    syntax) harness_lab_publish_hook PostToolUse tycon-pipeline/broken-syntax.js 'function ( { roto a propósito' ;;
    suite)  harness_lab_publish_hook PreToolUse tycon-pipeline/fine.js 'process.exit(0);'; suite=1 ;;
  esac
  publicar_version 2 "$([ "$tipo" = harness ] && echo harness)"
  V2_T="$(head_de "$LAB_AUTHOR_TREE")"; V2_S="$(head_de "$LAB_AUTHOR_SKILLS")"

  SALIDA="$(estado_set "d['last_fetch']=None"; LAB_APPLIER_SUITE_FAIL=$suite harness startup 2>&1)"; RC=$?
  [ "$RC" = 0 ] && ok "$id startup sale 0" || mal "$id startup rc $RC: $SALIDA"
  N2="$(corridas_v 2)"
  [ "$N2" -ge 1 ] && ok "$id el aplicador corrió la versión 2 (se intentó)" || mal "$id la versión 2 nunca se aplicó: $(tail -3 "$LAB_HOME/.claude/.tycon-pipeline/lab-applier.log" 2>&1)"
  [ "$(head_de "$LAB_TREE")" = "$V1_T" ] && [ "$(head_de "$LAB_SKILLS")" = "$V1_S" ] && ok "$id las dos fuentes volvieron a la versión 1" || mal "$id fuentes: harness $(head_de "$LAB_TREE") (v1 $V1_T) · agent-skills $(head_de "$LAB_SKILLS") (v1 $V1_S): $SALIDA"
  [ "$(rama_de "$LAB_TREE")" = main ] && [ "$(rama_de "$LAB_SKILLS")" = main ] && ok "$id …y siguen en main (nunca checkout de un commit)" || mal "$id ramas: $(rama_de "$LAB_TREE") / $(rama_de "$LAB_SKILLS")"
  [ "$(hooks_settings)" = "$HOOKS_V1" ] && ok "$id hooks de settings.json como en la versión 1" || mal "$id hooks: $(hooks_settings | tr '\n' ' ') — v1: $(printf '%s' "$HOOKS_V1" | tr '\n' ' ')"
  [ "$(bloques)" = "$BLOQUES_V1" ] && ok "$id bloques de CLAUDE.md como en la versión 1" || mal "$id bloques: $(bloques | tr '\n' ' ') — v1: $(printf '%s' "$BLOQUES_V1" | tr '\n' ' ')"
  R="$(estado "(d.get('failed') or {}).get('reason')")"
  case "|$reasons|" in *"|$R|"*) ok "$id failed anotado con reason $R" ;; *) mal "$id failed.reason «${R}» (esperado: $reasons): $(estado "d.get('failed')")" ;; esac
  [ "$(estado "((d.get('failed') or {}).get('sources') or {}).get('harness')")" = "$V2_T" ] && [ "$(estado "((d.get('failed') or {}).get('sources') or {}).get('agent_skills')")" = "$V2_S" ] && ok "$id failed.sources = las puntas que fallaron" || mal "$id failed.sources: $(estado "(d.get('failed') or {}).get('sources')") (puntas $V2_T / $V2_S)"
  [ -n "$(estado "(d.get('failed') or {}).get('at') or ''")" ] && [ -n "$(estado "(d.get('failed') or {}).get('log') or ''")" ] && ok "$id failed con at y log" || mal "$id failed sin at/log: $(estado "d.get('failed')")"
  [ "$(copia_fija_hash)" = "$COPIA_V1" ] && ok "$id la copia fija de arranque NO se refrescó (sha256 igual)" || mal "$id la copia fija cambió con una versión rota"
  harness doctor >/dev/null 2>&1; RC=$?
  [ "$RC" = 1 ] && ok "$id doctor en rojo (sale 1)" || mal "$id doctor rc $RC"
  case "$(harness doctor 2>&1)" in *"update --yes"*) ok "$id doctor nombra el comando para reintentar" ;; *) mal "$id doctor no nombra update --yes: $(harness doctor 2>&1 | grep -i fall)" ;; esac

  # dos arranques seguidos que sí salen a la red: no repiten el intento sobre las mismas puntas
  arranque >/dev/null 2>&1; arranque >/dev/null 2>&1
  [ "$(corridas_v 2)" = "$N2" ] && [ "$(head_de "$LAB_TREE")" = "$V1_T" ] && ok "$id dos startup seguidos NO reintentan el mismo commit" || mal "$id startup reintentó: ejecuciones v2 $(corridas_v 2) (antes $N2), HEAD $(head_de "$LAB_TREE")"
  [ "$(estado "((d.get('failed') or {}).get('sources') or {}).get('harness')")" = "$V2_T" ] && ok "$id …y failed sigue anotado" || mal "$id failed se perdió: $(estado "d.get('failed')")"

  # update --yes sí reintenta (y como sigue rota, vuelve a restaurar)
  SALIDA="$(LAB_APPLIER_SUITE_FAIL=$suite harness update --yes 2>&1)"; RC=$?
  [ "$(corridas_v 2)" -gt "$N2" ] && ok "$id update --yes reintenta la versión 2" || mal "$id update --yes no reintentó (rc $RC): $SALIDA"
  [ "$RC" != 0 ] && [ "$(head_de "$LAB_TREE")" = "$V1_T" ] && [ "$(head_de "$LAB_SKILLS")" = "$V1_S" ] && ok "$id …sigue rota: sale $RC y restaura otra vez" || mal "$id update --yes: rc $RC HEAD $(head_de "$LAB_TREE"): $SALIDA"
}

corre T25-DENY    && caso_roto t25-deny    deny    health
corre T25-SYNTAX  && caso_roto t25-syntax  syntax  health
corre T25-HARNESS && caso_roto t25-harness harness health
corre T25-SUITE   && caso_roto t25-suite   suite   'health|applier'

# ═══ T25 · la versión sana: last_health y la copia fija refrescada (con el programa) ════════════════════════════════════
if corre T25-SANA; then
  echo "· t25-sana"
  harness_lab_create "$BASE/t25-sana" >/dev/null
  harness install --yes >/dev/null 2>&1 || mal "T25-SANA install previo falló"
  arranque >/dev/null 2>&1
  LH0="$(estado "d.get('last_health')")"; COPIA_V1="$(copia_fija_hash)"
  harness_lab_publish_block lab-v2
  harness_lab_publish_hook PreToolUse tycon-pipeline/fine.js 'process.exit(0);'
  publicar_version 2
  V2_T="$(head_de "$LAB_AUTHOR_TREE")"
  SALIDA="$(arranque 2>&1)"; RC=$?
  [ "$RC" = 0 ] && [ "$(head_de "$LAB_TREE")" = "$V2_T" ] && ok "T25-SANA la versión 2 quedó aplicada" || mal "T25-SANA rc $RC HEAD $(head_de "$LAB_TREE") (punta $V2_T): $SALIDA"
  [ "$(estado "d.get('failed')")" = None ] && ok "T25-SANA sin failed" || mal "T25-SANA failed: $(estado "d.get('failed')")"
  LH1="$(estado "d.get('last_health')")"
  [ "$LH1" != None ] && [ "$LH1" != "$LH0" ] && ok "T25-SANA last_health escrito ($LH1)" || mal "T25-SANA last_health: $LH1 (antes $LH0)"
  [ "$(copia_fija_hash)" != "$COPIA_V1" ] && ok "T25-SANA la copia fija se refrescó" || mal "T25-SANA la copia fija no cambió"
  FIJA="$LAB_HOME/.claude/.tycon-pipeline/harness"
  [ "$(sha_de "$FIJA/bootstrap.js")" = "$(sha_de "$LAB_TREE/scripts/setup/harness/bootstrap.js")" ] && ok "T25-SANA bootstrap.js de la copia fija = el del árbol nuevo" || mal "T25-SANA bootstrap.js de la copia fija viejo"
  [ -f "$FIJA/program/harness.js" ] && [ "$(sha_de "$FIJA/program/harness.js")" = "$(sha_de "$LAB_TREE/scripts/setup/harness.js")" ] && ok "T25-SANA la copia fija trae program/harness.js del árbol nuevo" || mal "T25-SANA sin program/harness.js (o viejo) en $FIJA: $(ls "$FIJA" 2>&1 | tr '\n' ' ')"
  [ -f "$FIJA/program/harness/health.js" ] && ok "T25-SANA …y sus módulos (program/harness/health.js)" || mal "T25-SANA sin program/harness/*.js"
fi

# ═══ T25 · interrupted: un merge a medias («unable to unlink») restaura y SÍ reintenta ══════════════════════════════════
if corre T25-INTERRUPTED; then
  echo "· t25-interrupted"
  harness_lab_create "$BASE/t25-int" >/dev/null
  harness install --yes >/dev/null 2>&1 || mal "T25-INTERRUPTED install previo falló"
  harness_lab_publish tree "carpeta que se traba" lab-locked/f.txt uno
  arranque >/dev/null 2>&1
  V1_T="$(head_de "$LAB_TREE")"
  if [ ! -f "$LAB_TREE/lab-locked/f.txt" ] || [ "$V1_T" != "$(head_de "$LAB_AUTHOR_TREE")" ]; then
    mal "T25-INTERRUPTED la versión base (con lab-locked/) no quedó aplicada: HEAD $V1_T"
  else
    HOOKS_V1="$(hooks_settings)"; COPIA_V1="$(copia_fija_hash)"
    harness_lab_publish tree "toca la carpeta trabada" lab-locked/f.txt dos
    publicar_version 3
    V3_T="$(head_de "$LAB_AUTHOR_TREE")"
    chmod 555 "$LAB_TREE/lab-locked"
    if touch "$LAB_TREE/lab-locked/.escritura" 2>/dev/null; then
      rm -f "$LAB_TREE/lab-locked/.escritura"; chmod 755 "$LAB_TREE/lab-locked"
      ok "T25-INTERRUPTED omitido: este usuario escribe aunque el permiso diga que no (root)"
    else
      SALIDA="$(arranque 2>&1)"; RC=$?
      [ "$RC" = 0 ] && ok "T25-INTERRUPTED startup sale 0" || mal "T25-INTERRUPTED rc $RC: $SALIDA"
      [ "$(head_de "$LAB_TREE")" = "$V1_T" ] && [ "$(rama_de "$LAB_TREE")" = main ] && ok "T25-INTERRUPTED el árbol volvió a la versión anterior, en main" || mal "T25-INTERRUPTED HEAD $(head_de "$LAB_TREE") rama $(rama_de "$LAB_TREE") (antes $V1_T)"
      [ "$(estado "(d.get('failed') or {}).get('reason')")" = interrupted ] && ok "T25-INTERRUPTED failed.reason = interrupted" || mal "T25-INTERRUPTED failed: $(estado "d.get('failed')") · log: $(tail -3 "$LAB_HOME/.claude/.tycon-pipeline/harness/startup.log" 2>&1)"
      [ "$(hooks_settings)" = "$HOOKS_V1" ] && [ "$(copia_fija_hash)" = "$COPIA_V1" ] && ok "T25-INTERRUPTED hooks como antes y copia fija sin refrescar" || mal "T25-INTERRUPTED hooks o copia fija cambiaron"
      chmod 755 "$LAB_TREE/lab-locked"
      SALIDA="$(arranque 2>&1)"; RC=$?
      [ "$(head_de "$LAB_TREE")" = "$V3_T" ] && ok "T25-INTERRUPTED el arranque siguiente SÍ reintenta y aplica" || mal "T25-INTERRUPTED no reintentó: HEAD $(head_de "$LAB_TREE") (punta $V3_T): $SALIDA"
      [ "$(estado "d.get('failed')")" = None ] && ok "T25-INTERRUPTED …y failed se borra" || mal "T25-INTERRUPTED failed quedó: $(estado "d.get('failed')")"
    fi
  fi
fi

# ═══ REG (regresiones de la salud) ══════════════════════════════════════════════════════════════════
# REG-H3 y REG-H4 · una instalación que falló la salud no se condena sola: el `failed` viejo no hace fallar la salud siguiente
if corre REG-H3; then
  echo "· reg-h3"
  harness_lab_create "$BASE/reg-h3" >/dev/null
  LAB_APPLIER_SUITE_FAIL=1 harness install --yes >/dev/null 2>&1; RC=$?
  [ "$RC" = 1 ] && [ "$(estado "(d.get('failed') or {}).get('reason')")" = health ] && ok "REG-H3 install con la salud rota sale 1 y anota failed" || mal "REG-H3 install roto: rc $RC failed=$(estado "d.get('failed')")"
  # algo para reponer (install no corta en «sin cambios»): la línea de import, escrita con cualquiera de los dos nombres del lugar
  grep -v -e '^@~/.claude/tycon-harness/INDEX.md$' -e '^@~/.claude/tycon-harness/README.md$' -e '^@~/.claude/tycon-claude-guides/README.md$' "$CLAUDE_MD_PATH" > "$BASE/cm" ; cp "$BASE/cm" "$CLAUDE_MD_PATH"
  SALIDA="$(harness install --yes 2>&1)"; RC=$?
  [ "$RC" = 0 ] && [ "$(estado "d.get('failed')")" = None ] && ok "REG-H3 la reinstalación sana pasa la salud y borra failed" || mal "REG-H3 reinstalación: rc $RC failed=$(estado "d.get('failed')") · $SALIDA"
  harness doctor >/dev/null 2>&1 && ok "REG-H3 doctor verde después" || mal "REG-H3 doctor sigue en rojo"
  # startup --force con un intento fallido de una versión (otra punta) registrado: la salud del árbol actual pasa
  estado_set "d['failed']={'commit':'vieja','sources':{'harness':'0'*40},'at':'2026-10-02T00:00:00Z','log':'x','reason':'health'}"
  harness startup --force >/dev/null 2>&1
  case "$(estado "d.get('notice') or ''")" in *"comprobación de salud no pasó"*) mal "REG-H3 startup --force falló la salud por el failed viejo: $(estado "d.get('notice')")" ;; *) ok "REG-H3 startup --force no falla la salud por un intento viejo registrado" ;; esac
fi

# REG-H18 · la sesión muere en medio de la salud (después de mover los árboles): el arranque siguiente la corre y no da la
# versión por buena sin pasarla. El hook de juguete mata a harness.js la primera vez que la salud lo lanza.
if corre REG-H18; then
  echo "· reg-h18"
  harness_lab_create "$BASE/reg-h18" >/dev/null
  harness install --yes >/dev/null 2>&1 || mal "REG-H18 install previo falló"
  arranque >/dev/null 2>&1
  FLAG="$LAB/matar-una-vez"; : > "$FLAG"
  # sube por los padres hasta el proceso de harness.js y lo mata (asesino_js)
  harness_lab_publish_hook PreToolUse tycon-pipeline/killer.js "$(asesino_js "$FLAG")"
  publicar_version 2
  V2_T="$(head_de "$LAB_AUTHOR_TREE")"; COPIA_V1="$(copia_fija_hash)"
  arranque >/dev/null 2>&1
  [ ! -f "$FLAG" ] && [ ! -f "$FLAG.sin-padre" ] && ok "REG-H18 la salud lanzó el hook y harness.js murió en el medio" || mal "REG-H18 el hook asesino no corrió (la salud no lo lanzó) o no mató: $(cat "$FLAG.sin-padre" 2>/dev/null)"
  rm -rf "$LAB_HOME/.claude/.tycon-pipeline/harness/harness.lock"   # el candado del proceso muerto (huérfano a los 10 min)
  [ "$(estado "(d.get('failed') or {}).get('pending')")" = health ] && ok "REG-H18 queda constancia de la salud pendiente" || mal "REG-H18 sin constancia de salud pendiente: $(estado "d.get('failed')")"
  arranque >/dev/null 2>&1
  [ "$(estado "d.get('failed')")" = None ] && [ "$(head_de "$LAB_TREE")" = "$V2_T" ] && ok "REG-H18 el arranque siguiente corrió la salud pendiente y la versión quedó" || mal "REG-H18 tras el arranque: failed=$(estado "d.get('failed')") HEAD $(head_de "$LAB_TREE")"
  [ "$(copia_fija_hash)" != "$COPIA_V1" ] && ok "REG-H18 …y recién ahí se refrescó la copia fija" || mal "REG-H18 la copia fija no se refrescó tras la salud pendiente"
fi

# S1 · la salud pendiente que se retoma no queda ciega a la suite rápida: las líneas
# «FALLÓ» del aplicador de esa actualización se guardan con la constancia y el arranque siguiente las mira
if corre REG-S1; then
  echo "· reg-s1"
  harness_lab_create "$BASE/reg-s1" >/dev/null
  harness install --yes >/dev/null 2>&1 || mal "REG-S1 install previo falló"
  arranque >/dev/null 2>&1
  V1_T="$(head_de "$LAB_TREE")"
  publicar_version 2
  arranque >/dev/null 2>&1
  [ "$(head_de "$LAB_TREE")" != "$V1_T" ] || mal "REG-S1 la versión 2 no se aplicó"
  # como si la sesión hubiera muerto en el medio de la salud de la v2, con el aplicador que había dicho «FALLÓ»
  # (con las puntas de la v2, como la graba harness.js: así el mismo arranque no la vuelve a aplicar)
  T2="$(head_de "$LAB_TREE")"; S2="$(head_de "$LAB_SKILLS")"
  estado_set "d['failed']={'commit':'v2','sources':{'harness':'$T2','agent_skills':'$S2'},'at':'2026-10-02T00:00:00Z','log':'x','reason':'interrupted','pending':'health','applier_failed':['✗ suite de la capa determinista: lab-suite FALLÓ']}"
  arranque >/dev/null 2>&1
  [ "$(estado "(d.get('failed') or {}).get('reason')")" = health ] && [ "$(head_de "$LAB_TREE")" = "$V1_T" ] && ok "REG-S1 la salud retomada ve el «FALLÓ» guardado y vuelve a v1" || mal "REG-S1 salud retomada ciega: failed=$(estado "d.get('failed')") HEAD $(head_de "$LAB_TREE") (v1 $V1_T)"
fi

# S2 (fallos silenciosos) · `install` también deja la constancia de salud pendiente: si la sesión muere en
# el medio, el arranque siguiente la corre (sin esto, la instalación queda «sana» sin haberse comprobado)
if corre REG-S2; then
  echo "· reg-s2"
  harness_lab_create "$BASE/reg-s2" >/dev/null
  FLAG="$LAB/matar-una-vez"; : > "$FLAG"
  harness_lab_publish_hook PreToolUse tycon-pipeline/killer.js "$(asesino_js "$FLAG")"
  harness_lab_git "$LAB_SKILLS" pull -q --ff-only origin main >/dev/null 2>&1
  harness install --yes >/dev/null 2>&1
  [ ! -f "$FLAG" ] && [ ! -f "$FLAG.sin-padre" ] && ok "REG-S2 la salud de install lanzó el hook y harness.js murió en el medio" || mal "REG-S2 el hook asesino no corrió en la salud de install o no mató: $(cat "$FLAG.sin-padre" 2>/dev/null)"
  rm -rf "$LAB_HOME/.claude/.tycon-pipeline/harness/harness.lock"
  [ "$(estado "(d.get('failed') or {}).get('pending')")" = health ] && ok "REG-S2 queda constancia de la salud pendiente de install" || mal "REG-S2 sin constancia: failed=$(estado "d.get('failed')") last_health=$(estado "d.get('last_health')")"
  arranque >/dev/null 2>&1
  [ "$(estado "d.get('failed')")" = None ] && [ "$(estado "d.get('last_health')")" != None ] && ok "REG-S2 el arranque siguiente corrió la salud pendiente" || mal "REG-S2 tras el arranque: failed=$(estado "d.get('failed')") last_health=$(estado "d.get('last_health')")"
fi

# REG-H19 · una actualización sólo de agent-skills que falla se nombra con el sha de agent-skills (no «X → X»)
if corre REG-H19; then
  echo "· reg-h19"
  harness_lab_create "$BASE/reg-h19" >/dev/null
  harness install --yes >/dev/null 2>&1 || mal "REG-H19 install previo falló"
  arranque >/dev/null 2>&1
  harness_lab_publish_hook PreToolUse tycon-pipeline/deny.js 'console.log(JSON.stringify({decision:"block"}));process.exit(2);'
  S2="$(head_de "$LAB_AUTHOR_SKILLS")"
  arranque >/dev/null 2>&1
  C="$(estado "(d.get('failed') or {}).get('commit') or ''")"
  case "$C" in *"${S2:0:7}"*) ok "REG-H19 failed.commit nombra el agent-skills que falló ($C)" ;; *) mal "REG-H19 failed.commit sin el sha de agent-skills ${S2:0:7}: «${C}»" ;; esac
  case "$(estado "d.get('notice') or ''")" in *"${S2:0:7}"*) ok "REG-H19 el aviso también" ;; *) mal "REG-H19 el aviso no nombra agent-skills: $(estado "d.get('notice')")" ;; esac
fi

# ═══ UNIT · health.check directo ════════════════════════════════════════════════════════════════════════════════════
if corre UNIT; then
  echo "· unit"
  harness_lab_create "$BASE/unit" >/dev/null
  U="$LAB/unit"; mkdir -p "$U"
  SK="$LAB_SKILLS/skills"; mkdir -p "$SK/tycon-pipeline"
  # un hook que anota lo que recibió: el payload, su cwd y si ese cwd era un repo git
  SPY='const fs=require("fs"),path=require("path");let i="";process.stdin.on("data",c=>i+=c).on("end",()=>{fs.appendFileSync(process.env.LAB_SPY,JSON.stringify({payload:JSON.parse(i||"{}"),cwd:process.cwd(),git:fs.existsSync(path.join(process.cwd(),".git")),projectDir:process.env.CLAUDE_PROJECT_DIR||null})+"\n");process.exit(0);});'
  printf '%s\n' "$SPY" > "$LAB_TREE/scripts/hooks/spy-start.js"
  printf '%s\n' "$SPY" > "$SK/tycon-pipeline/spy-pre.js"
  printf 'process.stdout.write(JSON.stringify({decision:"block"})); process.exit(2);\n' > "$SK/tycon-pipeline/deny-all.js"
  printf 'function ( { roto\n' > "$SK/tycon-pipeline/broken.js"
  printf '#!/usr/bin/env bash\nif then fi\n' > "$LAB_TREE/scripts/hooks/broken.sh"
  printf 'setTimeout(()=>process.exit(0), 4000);\n' > "$SK/tycon-pipeline/slow.js"
  printf 'process.exit(0);\n' > "$SK/tycon-pipeline/fine.js"
  # el hook sano lee su payload, como los de verdad: uno que sale sin leerlo deja a spawnSync con EPIPE de a ratos, y la
  # salud lo anota como «no pude lanzarlo» (sin esto, T99 sale rojo de a ratos en public-ci). Ese aviso de la salud se
  # cubre aparte, en EPIPE
  printf '#!/usr/bin/env bash\ncat > /dev/null\nexit 0\n' > "$LAB_TREE/scripts/hooks/fine-stop.sh"
  # doctores de mentira: uno en rojo, uno verde, uno que no arranca
  printf 'process.stdout.write(JSON.stringify({mode:"managed",fail:["fuente harness: algo rojo de laboratorio"],warn:[],ok:[]})); process.exitCode=1;\n' > "$U/doctor-red.js"
  printf 'process.stdout.write(JSON.stringify({mode:"managed",fail:[],warn:[],ok:["todo bien"]}));\n' > "$U/doctor-green.js"
  printf ')( roto\n' > "$U/doctor-broken.js"
  # settings.json: cada hook con su command, como lo escribe el aplicador
  python3 - "$TYCON_SETTINGS_PATH" "$LAB_TREE" "$SK" <<'PY'
import json, sys
p, tree, sk = sys.argv[1:4]
H = lambda c: {"hooks": [{"type": "command", "command": c}]}
s = {"hooks": {
  "SessionStart": [H('node "%s/scripts/hooks/spy-start.js"' % tree)],
  "PreToolUse": [{"matcher": "Bash", "hooks": [{"type": "command", "command": 'node "%s/tycon-pipeline/spy-pre.js"' % sk}]},
                 {"matcher": "Bash", "hooks": [{"type": "command", "command": 'node "%s/tycon-pipeline/deny-all.js"' % sk}]},
                 {"matcher": "Bash", "hooks": [{"type": "command", "command": 'node "%s/tycon-pipeline/fine.js"' % sk}]}],
  "PostToolUse": [H('node "%s/tycon-pipeline/broken.js"' % sk)],
  "UserPromptSubmit": [H('node "%s/tycon-pipeline/slow.js"' % sk)],
  "Stop": [H('bash "%s/scripts/hooks/fine-stop.sh"' % tree), H('bash "%s/scripts/hooks/broken.sh"' % tree)],
}}
json.dump(s, open(p, "w", encoding="utf-8"), indent=2)
PY
  cat > "$U/check.js" <<'JS'
// corre health.check con un reporte y opciones dadas por argumento; imprime el resultado como JSON
const [mod, tree, skillsDir, reportJson, applierOut, harnessJs, timeout] = process.argv.slice(2);
const health = require(mod);
const ctx = { home: process.env.HOME, env: process.env, platform: process.platform, tree };
const lines = [];
const r = health.check(ctx, { tree, skillsDir, report: JSON.parse(reportJson), applierOut, harnessJs, log: (l) => lines.push(String(l)), hookTimeoutMs: Number(timeout) || undefined });
process.stdout.write(JSON.stringify(Object.assign({ logged: lines.length }, r)));
JS
  SP="$TYCON_SETTINGS_PATH"
  piezas() { # piezas <id>… → el reporte JSON
    python3 -c 'import json,sys; print(json.dumps([{"kind":"hook","where":sys.argv[1],"id":i} for i in sys.argv[2:]]))' "$SP" "$@"
  }
  HEALTH_JS="$RAIZ/scripts/setup/harness/health.js"
  export LAB_SPY="$U/spy.jsonl"
  TMP_ANTES="$(ls "$LAB_TMP" | LC_ALL=C sort)"

  # (a) roto: el PreToolUse que deniega es el primero; un .js con error de sintaxis; un .sh con error de sintaxis; un
  #     hook lento (tope 1 s → aviso); «FALLÓ» en la salida del aplicador; doctor en rojo
  REP="$(piezas 'SessionStart:@tcg:spy-start.js' 'PreToolUse:tycon-pipeline/deny-all.js' 'PreToolUse:tycon-pipeline/spy-pre.js' 'PostToolUse:tycon-pipeline/broken.js' 'UserPromptSubmit:tycon-pipeline/slow.js' 'Stop:@tcg:fine-stop.sh' 'Stop:@tcg:broken.sh')"
  OUT="$U/a.json"
  node "$U/check.js" "$HEALTH_JS" "$LAB_TREE" "$SK" "$REP" $'aplicador corrido\n✗ suite de la capa determinista: lab-suite FALLÓ' "$U/doctor-red.js" 1000 > "$OUT" 2> "$U/a.err"; RC=$?
  [ "$RC" = 0 ] && ok "UNIT check no tira (devuelve el resultado)" || mal "UNIT check tiró (rc $RC): $(cat "$U/a.err")"
  u() { j "$OUT" "$1"; }
  [ "$(u "d['ok']")" = False ] && ok "UNIT roto: ok = false" || mal "UNIT roto: ok = $(u "d.get('ok')")"
  [ "$(u "any('deny-all.js' in f and '2' in f for f in d['failures'])")" = True ] && ok "UNIT el PreToolUse que sale 2 es falla" || mal "UNIT sin la falla del PreToolUse: $(u "d['failures']")"
  [ "$(u "any('broken.js' in f for f in d['failures'])")" = True ] && ok "UNIT node --check del .js roto es falla" || mal "UNIT sin la falla de broken.js: $(u "d['failures']")"
  [ "$(u "any('broken.sh' in f for f in d['failures'])")" = True ] && ok "UNIT bash -n del .sh roto es falla" || mal "UNIT sin la falla de broken.sh: $(u "d['failures']")"
  [ "$(u "any('FALLÓ' in f for f in d['failures'])")" = True ] && ok "UNIT «FALLÓ» en la salida del aplicador es falla" || mal "UNIT sin la falla de FALLÓ: $(u "d['failures']")"
  [ "$(u "any('algo rojo de laboratorio' in f for f in d['failures'])")" = True ] && ok "UNIT doctor con fail es falla, con su texto" || mal "UNIT sin la falla de doctor: $(u "d['failures']")"
  [ "$(u "any('slow.js' in w for w in d['warnings'])")" = True ] && [ "$(u "any('slow.js' in f for f in d['failures'])")" = False ] && ok "UNIT un tope vencido es aviso, no falla" || mal "UNIT tope: warnings $(u "d['warnings']") failures $(u "d['failures']")"
  [ "$(u "any('spy-pre.js' in f for f in d['failures'])")" = False ] && ok "UNIT un hook sano no es falla" || mal "UNIT spy-pre.js como falla: $(u "d['failures']")"
  [ "$(u "d['logged'] > 0")" = True ] && ok "UNIT anota lo que hace en log" || mal "UNIT log vacío"
  # un hook por evento: el primero registrado. El PreToolUse espía (segundo) NO corrió; el SessionStart espía sí
  if [ -f "$LAB_SPY" ]; then
    E="$(python3 -c 'import json,sys; print(",".join(sorted(json.loads(l)["payload"].get("hook_event_name","?") for l in open(sys.argv[1]))))' "$LAB_SPY")"
    [ "$E" = SessionStart ] && ok "UNIT un hook por evento: corrió el primero (SessionStart), no el segundo PreToolUse" || mal "UNIT eventos que corrieron los espías: $E"
    L1() { python3 -c "import json,sys; d=json.loads(open(sys.argv[1]).readline()); print($1)" "$LAB_SPY"; }
    [ "$(L1 "d['payload'].get('session_id')")" = tycon-harness-health ] && ok "UNIT payload con session_id tycon-harness-health" || mal "UNIT session_id: $(L1 "d['payload']")"
    [ "$(L1 "d['git']")" = True ] && [ "$(L1 "d['payload'].get('cwd') == d['cwd']")" = True ] && ok "UNIT corre desde un repo git vacío y el payload trae ese cwd" || mal "UNIT cwd: $(L1 "d")"
    CWD="$(L1 "d['cwd']")"
    [ ! -e "$CWD" ] && ok "UNIT el repo temporal se borra al final" || mal "UNIT quedó el repo temporal $CWD"
  else
    mal "UNIT el hook espía de SessionStart nunca corrió"
  fi
  [ "$(ls "$LAB_TMP" | LC_ALL=C sort)" = "$TMP_ANTES" ] && ok "UNIT no deja nada en el temporal" || mal "UNIT dejó en $LAB_TMP: $(ls "$LAB_TMP" | tr '\n' ' ')"

  # (b) sano: el primer PreToolUse es el espía (el que deniega viene después y no corre); doctor verde; sin «FALLÓ»
  rm -f "$LAB_SPY"
  REP="$(piezas 'SessionStart:@tcg:spy-start.js' 'PreToolUse:tycon-pipeline/spy-pre.js' 'PreToolUse:tycon-pipeline/deny-all.js' 'Stop:@tcg:fine-stop.sh')"
  OUT="$U/b.json"
  node "$U/check.js" "$HEALTH_JS" "$LAB_TREE" "$SK" "$REP" 'aplicador corrido: todo ok' "$U/doctor-green.js" 5000 > "$OUT" 2> "$U/b.err"; RC=$?
  [ "$RC" = 0 ] && [ "$(u "d['ok']")" = True ] && [ "$(u "len(d['failures'])")" = 0 ] && ok "UNIT sano: ok = true, sin fallas" || mal "UNIT sano: rc $RC $(cat "$OUT" "$U/b.err" 2>&1)"
  E="$(python3 -c 'import json,sys; print(",".join(sorted(json.loads(l)["payload"].get("hook_event_name","?") for l in open(sys.argv[1]))))' "$LAB_SPY" 2>/dev/null)"
  [ "$E" = "PreToolUse,SessionStart" ] && ok "UNIT sano: corrieron SessionStart y el primer PreToolUse" || mal "UNIT sano: eventos de los espías: $E"
  PT="$(python3 -c 'import json,sys
for l in open(sys.argv[1]):
    p=json.loads(l)["payload"]
    if p.get("hook_event_name")=="PreToolUse": print(p.get("tool_name"), (p.get("tool_input") or {}).get("command"))' "$LAB_SPY" 2>/dev/null)"
  case "$PT" in Bash*) ok "UNIT el PreToolUse recibe un Bash inofensivo ($PT)" ;; *) mal "UNIT payload de PreToolUse: $PT" ;; esac

  # (c) doctor que no arranca (harness.js roto) y un hook del reporte cuyo archivo no está
  REP="$(piezas 'Stop:@tcg:fine-stop.sh' 'PostToolUse:tycon-pipeline/no-existe.js')"
  OUT="$U/c.json"
  node "$U/check.js" "$HEALTH_JS" "$LAB_TREE" "$SK" "$REP" '' "$U/doctor-broken.js" 5000 > "$OUT" 2> "$U/c.err"; RC=$?
  [ "$(u "d['ok']")" = False ] && [ "$(u "any('doctor' in f for f in d['failures'])")" = True ] && ok "UNIT un harness.js que no arranca es falla (doctor no responde)" || mal "UNIT doctor roto: $(cat "$OUT" "$U/c.err" 2>&1)"
  [ "$(u "any('no-existe.js' in f for f in d['failures'])")" = True ] && ok "UNIT un hook registrado sin su archivo es falla" || mal "UNIT sin la falla de no-existe.js: $(u "d['failures']")"
fi

# ═══ T38 · la comprobación de salud en las dos formas de máquina ═══════════════════════════
# Un hook nuevo de skills llega por donde corresponde a cada forma (el repo viejo, o el del arnés), queda registrado con la
# ruta fija ~/.claude/agent-skills/skills/…, y la salud entera pasa. En la de dos copias doctor la avisa en amarillo, y
# ese aviso no tira abajo la salud.
# skills_hook <ruta en skills/> <contenido>  — publica un hook de skills por el repo del que esta forma lee las skills
skills_hook() {
  local rel="$1" content="$2" a="$LAB_AUTHOR_TREE"
  if [ "$LAB_SHAPE" = two-clones ]; then harness_lab_publish_hook PreToolUse "$rel" "$content"; return; fi
  harness_lab_git "$a" pull -q --ff-only origin main >/dev/null 2>&1 || true
  mkdir -p "$(dirname "$a/skills/$rel")"; printf '%s\n' "$content" > "$a/skills/$rel"; printf 'PreToolUse|%s\n' "$rel" >> "$a/lab-hooks.txt"
  harness_lab_git "$a" add -A >/dev/null && harness_lab_git "$a" commit -q -m "hook nuevo de skills $rel" >/dev/null && harness_lab_git "$a" push -q origin main >/dev/null 2>&1
}
if corre T38; then
  for shape in two-clones single; do
    harness_lab_shape "$BASE/t38-$shape" "$shape" || { mal "T38 ($shape) no pude armar la máquina"; continue; }
    skills_hook tycon-pipeline/lab-t38.js "process.exit(0);"
    SALIDA="$(harness update 2>&1)"; RC=$?
    # en Windows el instalador escribe la ruta con barras de los dos tipos (`…\agent-skills\skills\…/lab-t38.js`): se
    # compara con las barras normalizadas (slash_text, de native-path.sh); en Mac y Linux queda tal cual
    RUTA="$(hooks_settings | grep 'lab-t38.js' | slash_text)"
    [ "$RC" = 0 ] && case "$RUTA" in "PreToolUse|"*"/.claude/agent-skills/skills/tycon-pipeline/lab-t38.js"*) true ;; *) false ;; esac \
      && ok "T38 ($shape) un hook nuevo de skills llega, pasa la salud y queda registrado con la ruta fija ~/.claude/agent-skills" || mal "T38 ($shape) update (rc $RC), hook «${RUTA}»: $SALIDA"
    estado_set "d['last_health']=None"
    SALIDA="$(harness startup --force 2>&1)"; RC=$?
    [ "$RC" = 0 ] && [ "$(estado "d['last_health'] is not None")" = True ] && [ "$(estado "d.get('failed')")" = None ] && [ "$(estado "d.get('notice')")" = None ] \
      && ok "T38 ($shape) startup --force: la comprobación de salud entera pasa (sus hooks, reconocidos por la ruta fija)" || mal "T38 ($shape) startup --force (rc $RC): failed=$(estado "d.get('failed')") aviso=$(estado "d.get('notice')"): $SALIDA"
    [ "$(harness doctor --json 2>/dev/null | python3 -c "import json,sys; print(len(json.load(sys.stdin)['fail']))")" = 0 ] && ok "T38 ($shape) doctor sin rojo" || mal "T38 ($shape) doctor en rojo: $(harness doctor 2>&1 | head -5)"
    if [ "$shape" = two-clones ]; then
      [ "$(harness doctor --json 2>/dev/null | python3 -c "import json,sys; d=json.load(sys.stdin); print(sum('dos copias de las skills' in w for w in d['warn']))")" = 1 ] \
        && ok "T38 (two-clones) doctor avisa las dos copias en amarillo, y la salud pasó igual" || mal "T38 (two-clones) doctor no avisa las dos copias"
    fi
  done
fi

# ═══ T99 ·Health_ShHookSyntax_GitBashNotBareBash_CrlfIsRed ═════════════════════════════
# En Windows `bash` a secas puede ser el lanzador de WSL (sale distinto de 0 con cualquier guion): con él, la sintaxis de un
# hook `.sh` sano da «falla» y la actualización vuelve atrás. La salud usa el bash de Git; sin él, avisa «sin comprobar».
# Y un `.sh` con `\r\n` se DICE (`bash -n` lo da por bueno, pero al correr sale 255 y un freno así no frena) como AVISO, no
# como rojo (el nombre del caso conserva «CrlfIsRed»).
# La plataforma se inyecta (en Mac y Linux no hay Windows; en Windows, los dos bash de juguete llevan su .exe y «sin bash
# de Git» esconde el Git de la máquina: sin_git). El «bash de Git» de juguete anota cada llamada y, como el de verdad, pone
# lo suyo primero en el PATH; el `bash` de juguete que queda primero en el PATH anota y sale 1, como el lanzador de WSL.
# 🔴 Sin el arreglo, en Windows el `.sh` sano falla («bash -n falló: rc 1»), el `bash` del PATH
#    se usa (queda su registro) y el `.sh` con `\r\n` pasa.
if corre T99; then
  echo "· t99"
  harness_lab_create "$BASE/t99" >/dev/null
  U="$LAB/unit"; mkdir -p "$U/path-first" "$U/git/bin"
  SK="$LAB_SKILLS/skills"
  HEALTH_JS="$RAIZ/scripts/setup/harness/health.js"
  # el hook sano lee su payload, como los de verdad: uno que sale sin leerlo deja a spawnSync con EPIPE de a ratos, y la
  # salud lo anota como «no pude lanzarlo» (sin esto, T99 sale rojo de a ratos en public-ci). Ese aviso de la salud se
  # cubre aparte, en EPIPE
  printf '#!/usr/bin/env bash\ncat > /dev/null\nexit 0\n' > "$LAB_TREE/scripts/hooks/fine-stop.sh"
  printf '#!/usr/bin/env bash\nif then fi\n' > "$LAB_TREE/scripts/hooks/broken.sh"
  printf '#!/usr/bin/env bash\r\nexit 0\r\n' > "$LAB_TREE/scripts/hooks/crlf-guard.sh"
  printf 'process.stdout.write(JSON.stringify({mode:"managed",fail:[],warn:[],ok:["todo bien"]}));\n' > "$U/doctor-green.js"
  REAL_BASH="$(command -v bash)"
  # En Mac y Linux el «bash de Git» es un guion llamado bash.exe, que corre por su `#!`. En un Windows de verdad Node no
  # lanza un guion (ni con nombre .exe ni sin extensión): los dos de juguete son guiones con su .exe de fake-tool.js,
  # que los corre con el bash de Git y anota lo mismo
  if [ "$ES_WINDOWS" = 1 ]; then GITBASH_GUION="$U/git/bin/bash"; else GITBASH_GUION="$U/git/bin/bash.exe"; fi
  printf '#!/bin/sh\n# el primer bash del PATH: como el lanzador de WSL, no corre ningún guion\necho "bare $*" >> "%s"\nexit 1\n' "$U/bare-bash.log" > "$U/path-first/bash"
  printf '#!/bin/sh\n# el bash de Git de juguete: anota, pone lo suyo primero en el PATH y corre el bash de verdad\necho "git $*" >> "%s"\nPATH="%s:$PATH" exec "%s" "$@"\n' "$U/git-bash.log" "$(dirname "$REAL_BASH")" "$REAL_BASH" > "$GITBASH_GUION"
  chmod +x "$U/path-first/bash" "$GITBASH_GUION"
  if [ "$ES_WINDOWS" = 1 ]; then
    node "$RAIZ/scripts/tests/lib/fake-tool.js" shim "$U/path-first/bash" "$GITBASH_GUION" || mal "T99 no pude armar los bash de juguete con fake-tool.js: lo que sigue no mide"
  fi
  # la variable la lee node: va en su forma
  GITBASH_FALSO="$(native_path "$U/git/bin/bash.exe")"
  # en el PATH, en cambio, la forma de bash: el laboratorio está en `C:/…` (BASE), y el bash de Git parte el PATH en cada
  # «:» — con `C:/…/path-first` la carpeta se pierde y node no encuentra el bash de juguete (como harness_lab_env)
  PRIMERO_EN_PATH="$(bash_path "$U/path-first")"
  # sin_git <comando>…  — en Windows la búsqueda encuentra el Git de la máquina por el PATH y por las carpetas de
  # instalación: para medir «sin bash de Git» se los esconde (el PATH sin las carpetas que traen git.exe, y Program Files
  # y LOCALAPPDATA en una carpeta vacía). En Mac y Linux, el comando tal cual
  sin_git() {
    if [ "$ES_WINDOWS" != 1 ]; then "$@"; return; fi
    local vacia limpio
    vacia="$(native_path "$U/sin-git")"; mkdir -p "$U/sin-git"
    limpio="$(IFS=:; out=""; for d in $PATH; do [ -e "$d/git.exe" ] || out="${out:+$out:}$d"; done; printf '%s' "$out")"
    PATH="$limpio" ProgramFiles="$vacia" ProgramW6432="$vacia" LOCALAPPDATA="$vacia" "$@"
  }
  python3 - "$TYCON_SETTINGS_PATH" "$LAB_TREE" <<'PY'
import json, sys
p, tree = sys.argv[1:3]
H = lambda c: {"hooks": [{"type": "command", "command": c}]}
s = {"hooks": {"Stop": [H('bash "%s/scripts/hooks/fine-stop.sh"' % tree), H('bash "%s/scripts/hooks/broken.sh"' % tree), H('bash "%s/scripts/hooks/crlf-guard.sh"' % tree)]}}
json.dump(s, open(p, "w", encoding="utf-8"), indent=2)
PY
  cat > "$U/check-platform.js" <<'JS'
// corre health.check con la plataforma dada por argumento; imprime el resultado como JSON
const [mod, tree, skillsDir, reportJson, harnessJs, platform] = process.argv.slice(2);
const health = require(mod);
const ctx = { home: process.env.HOME, env: process.env, platform, tree };
const r = health.check(ctx, { tree, skillsDir, report: JSON.parse(reportJson), applierOut: '', harnessJs, hookTimeoutMs: 5000 });
process.stdout.write(JSON.stringify(r));
JS
  # con node y no con python3: piezas99 corre con el `bash` de juguete primero en el PATH, y un python3 que es un guion
  # de bash (el intermediario de pyenv) lo agarraría y saldría 1
  piezas99() { node -e 'const [where, ...ids] = process.argv.slice(1); console.log(JSON.stringify(ids.map((id) => ({ kind: "hook", where, id }))))' "$TYCON_SETTINGS_PATH" "$@"; }
  salud99() { # salud99 <salida> <plataforma> <id>…  — con lo que haya en PATH y en CLAUDE_CODE_GIT_BASH_PATH
    local out="$1" plat="$2"; shift 2
    rm -f "$U/bare-bash.log" "$U/git-bash.log"
    node "$U/check-platform.js" "$HEALTH_JS" "$LAB_TREE" "$SK" "$(piezas99 "$@")" "$U/doctor-green.js" "$plat" > "$out" 2> "$out.err"
  }
  u99() { j "$OUT" "$1"; }

  # (a) Windows, con el bash de Git y un `bash` que sale 1 primero en el PATH: la sintaxis se revisa con el de Git
  OUT="$U/t99-a.json"
  PATH="$PRIMERO_EN_PATH:$PATH" CLAUDE_CODE_GIT_BASH_PATH="$GITBASH_FALSO" salud99 "$OUT" win32 'Stop:@tcg:fine-stop.sh' 'Stop:@tcg:broken.sh'; RC=$?
  [ "$RC" = 0 ] && [ "$(u99 "any('fine-stop.sh' in f for f in d['failures'])")" = False ] && ok "T99 Windows: un .sh sano no es falla aunque el primer bash del PATH salga 1" || mal "T99 Windows: el .sh sano falló (rc $RC): $(u99 "d['failures']") $(cat "$OUT.err")"
  [ ! -e "$U/bare-bash.log" ] && ok "T99 Windows: el bash del PATH no se usó (ni para la sintaxis ni para lanzar el hook)" || mal "T99 Windows: se usó el bash del PATH: $(tr '\n' '|' < "$U/bare-bash.log")"
  [ "$(grep -c '^git -n ' "$U/git-bash.log" 2>/dev/null)" = 2 ] && ok "T99 Windows: la sintaxis de los dos .sh se revisó con el bash de Git" || mal "T99 Windows: llamadas al bash de Git: $(tr '\n' '|' < "$U/git-bash.log" 2>/dev/null)"
  [ "$(u99 "any('broken.sh' in f for f in d['failures'])")" = True ] && ok "T99 Windows: un .sh con error de sintaxis sigue siendo falla" || mal "T99 Windows: sin la falla de broken.sh: $(u99 "d['failures']")"
  [ "$(grep -c '^git -c bash ' "$U/git-bash.log" 2>/dev/null)" = 1 ] && [ "$(u99 "any('fine-stop.sh' in w for w in d['warnings'])")" = False ] && ok "T99 Windows: el primer .sh del evento se lanzó con el bash de Git (-c), no con cmd.exe, y salió 0" || mal "T99 Windows: lanzamiento del .sh: $(tr '\n' '|' < "$U/git-bash.log" 2>/dev/null) avisos $(u99 "d['warnings']")"

  # (b) Windows sin el bash de Git: «sin comprobar», como aviso; nunca falla, y tampoco cae en el bash del PATH
  OUT="$U/t99-b.json"
  PATH="$PRIMERO_EN_PATH:$PATH" CLAUDE_CODE_GIT_BASH_PATH="" sin_git salud99 "$OUT" win32 'Stop:@tcg:fine-stop.sh' 'Stop:@tcg:broken.sh'; RC=$?
  [ "$RC" = 0 ] && [ "$(u99 "d['ok']")" = True ] && [ "$(u99 "len(d['failures'])")" = 0 ] && ok "T99 Windows sin bash de Git: la salud no falla" || mal "T99 Windows sin bash de Git: rc $RC $(cat "$OUT" "$OUT.err" 2>&1)"
  [ "$(u99 "sum(1 for w in d['warnings'] if 'sin comprobar' in w and ('fine-stop.sh' in w or 'broken.sh' in w)) >= 2")" = True ] && ok "T99 Windows sin bash de Git: avisa «sin comprobar» por cada .sh" || mal "T99 Windows sin bash de Git: avisos $(u99 "d['warnings']")"
  [ ! -e "$U/bare-bash.log" ] && ok "T99 Windows sin bash de Git: tampoco usa el bash del PATH" || mal "T99 Windows sin bash de Git: usó el bash del PATH: $(tr '\n' '|' < "$U/bare-bash.log")"

  # (c) Windows: un .sh con \r\n en disco es un AVISO, con el guion y el remedio; NUNCA una falla.
  #     El \r\n está en el disco del clon, no lo trajo la versión nueva: si fuera falla, la
  #     actualización volvería atrás, volver atrás no lo arregla, y se repetiría en cada `update`.
  OUT="$U/t99-c.json"
  CLAUDE_CODE_GIT_BASH_PATH="$GITBASH_FALSO" salud99 "$OUT" win32 'Stop:@tcg:fine-stop.sh' 'Stop:@tcg:crlf-guard.sh'; RC=$?
  [ "$(u99 "any('crlf-guard.sh' in w and '\\\\r\\\\n' in w and 'rm --cached -r -q .' in w and 'reset --hard -q' in w for w in d['warnings'])")" = True ] && ok "T99 Windows: un .sh con \\r\\n es un aviso, con el guion y el remedio" || mal "T99 Windows: el .sh con \\r\\n no es un aviso con su guion y su remedio: avisos $(u99 "d['warnings']") fallas $(u99 "d['failures']")"
  # Health_CrlfShHook_WarnNotFail_UpdateNotReverted — lo que `finishHealth` (harness.js) mira para volver atrás es `ok`:
  # con sólo el \r\n, la salud queda en verde y la actualización sigue (el camino verde entero lo prueba T25-SANA)
  [ "$RC" = 0 ] && [ "$(u99 "d['ok']")" = True ] && [ "$(u99 "len(d['failures'])")" = 0 ] && ok "T99 Windows: …y la salud queda en verde (ok = true, sin fallas): la actualización NO vuelve atrás por un \\r\\n del disco" || mal "T99 Windows: un .sh con \\r\\n dejó la salud en rojo (haría volver atrás la actualización): ok $(u99 "d['ok']") fallas $(u99 "d['failures']")"
  [ "$(u99 "any('fine-stop.sh' in x for x in d['failures'] + d['warnings'])")" = False ] && ok "T99 Windows: …y el .sh sano (con \\n) no sale ni como aviso ni como falla" || mal "T99 Windows: el .sh sano salió: fallas $(u99 "d['failures']") avisos $(u99 "d['warnings']")"
  # el espejo: una rotura que SÍ es de la versión (un .sh con error de sintaxis) sigue siendo falla, con el \r\n al lado
  OUT="$U/t99-c2.json"
  CLAUDE_CODE_GIT_BASH_PATH="$GITBASH_FALSO" salud99 "$OUT" win32 'Stop:@tcg:fine-stop.sh' 'Stop:@tcg:broken.sh' 'Stop:@tcg:crlf-guard.sh'; RC=$?
  [ "$(u99 "d['ok']")" = False ] && [ "$(u99 "any('broken.sh' in f for f in d['failures'])")" = True ] && [ "$(u99 "any('crlf-guard.sh' in f for f in d['failures'])")" = False ] && [ "$(u99 "any('crlf-guard.sh' in w for w in d['warnings'])")" = True ] \
    && ok "T99 espejo: con un .sh de sintaxis rota al lado, la salud sí falla (por ése), y el \\r\\n sigue siendo aviso" || mal "T99 espejo de la rotura real: ok $(u99 "d['ok']") fallas $(u99 "d['failures']") avisos $(u99 "d['warnings']")"

  # (c') Health_UnreadableShHook_WarnUnverified_NeverSilent — Windows: un .sh que NO SE PUEDE LEER (lo tiene tomado otro
  #      programa) no es «sin \r\n»: aviso «sin comprobar» con el motivo; ni verde callado, ni falla (es de la máquina,
  #      no de la versión). Acá: sin permiso de lectura; como root el permiso no frena, y pasa a ser una carpeta.
  LOCKED="$LAB_TREE/scripts/hooks/locked-guard.sh"
  printf '#!/usr/bin/env bash\r\nexit 0\r\n' > "$LOCKED"; chmod 000 "$LOCKED"
  if [ -r "$LOCKED" ]; then rm -f "$LOCKED"; mkdir "$LOCKED"; fi
  OUT="$U/t99-c3.json"
  CLAUDE_CODE_GIT_BASH_PATH="$GITBASH_FALSO" salud99 "$OUT" win32 'Stop:@tcg:fine-stop.sh' 'Stop:@tcg:locked-guard.sh'; RC=$?
  [ "$(u99 "any('locked-guard.sh' in w and 'sin comprobar' in w for w in d['warnings'])")" = True ] && ok "T99 Windows: un .sh que no se puede leer es un aviso «sin comprobar» (no un verde callado)" || mal "T99 Windows: el .sh ilegible no dio aviso «sin comprobar»: avisos $(u99 "d['warnings']") fallas $(u99 "d['failures']")"
  [ "$(u99 "d['ok']")" = True ] && [ "$(u99 "any('locked-guard.sh' in f for f in d['failures'])")" = False ] && ok "T99 Windows: …y no es falla (la salud queda en verde)" || mal "T99 Windows: el .sh ilegible salió como falla: $(u99 "d['failures']")"
  [ "$(grep -c 'locked-guard' "$U/git-bash.log" 2>/dev/null)" = 0 ] && ok "T99 Windows: …y su sintaxis no se manda a revisar (fallaría por lo mismo)" || mal "T99 Windows: el .sh ilegible se mandó al bash de Git: $(tr '\n' '|' < "$U/git-bash.log" 2>/dev/null)"
  # el espejo: en Mac y Linux nada cambia — un .sh ilegible sigue siendo falla de `bash -n`
  OUT="$U/t99-c4.json"
  salud99 "$OUT" linux 'Stop:@tcg:fine-stop.sh' 'Stop:@tcg:locked-guard.sh'; RC=$?
  [ "$(u99 "any('locked-guard.sh' in f for f in d['failures'])")" = True ] && [ "$(u99 "any('sin comprobar' in w for w in d['warnings'])")" = False ] && ok "T99 espejo linux: un .sh ilegible sigue siendo falla de bash -n, como antes" || mal "T99 espejo linux del .sh ilegible: fallas $(u99 "d['failures']") avisos $(u99 "d['warnings']")"
  if [ -d "$LOCKED" ]; then rmdir "$LOCKED"; else chmod 644 "$LOCKED"; rm -f "$LOCKED"; fi

  # (d) espejo: en Mac y Linux nada cambia — `bash` del PATH para la sintaxis y /bin/sh para lanzar; el \r\n no se mira
  for PLAT in linux darwin; do
    OUT="$U/t99-d-$PLAT.json"
    CLAUDE_CODE_GIT_BASH_PATH="$GITBASH_FALSO" salud99 "$OUT" "$PLAT" 'Stop:@tcg:fine-stop.sh' 'Stop:@tcg:broken.sh' 'Stop:@tcg:crlf-guard.sh'; RC=$?
    [ "$(u99 "any('broken.sh' in f for f in d['failures'])")" = True ] && [ "$(u99 "any('fine-stop.sh' in f or 'crlf-guard.sh' in f for f in d['failures'])")" = False ] && ok "T99 espejo $PLAT: como antes (falla sólo el de sintaxis rota; el \\r\\n no se mira)" || mal "T99 espejo $PLAT: $(u99 "d['failures']") $(cat "$OUT.err")"
    [ ! -e "$U/git-bash.log" ] && ok "T99 espejo $PLAT: no busca ni usa el bash de Git" || mal "T99 espejo $PLAT: usó el bash de Git: $(tr '\n' '|' < "$U/git-bash.log")"
    OUT="$U/t99-d2-$PLAT.json"
    PATH="$PRIMERO_EN_PATH:$PATH" CLAUDE_CODE_GIT_BASH_PATH="" salud99 "$OUT" "$PLAT" 'Stop:@tcg:fine-stop.sh'; RC=$?
    [ "$(grep -c '^bare -n ' "$U/bare-bash.log" 2>/dev/null)" = 1 ] && [ "$(u99 "any('fine-stop.sh' in f for f in d['failures'])")" = True ] && ok "T99 espejo $PLAT: usa el bash del PATH, como siempre" || mal "T99 espejo $PLAT: bash del PATH: $(tr '\n' '|' < "$U/bare-bash.log" 2>/dev/null) fallas $(u99 "d['failures']")"
  done
fi

# ═══ T38-PROFILE · la salud en minimal: eventos sin ningún hook no son una falla ══════════════════
# minimal no trae hooks de Stop (ni la mayoría de los de los otros eventos): la comprobación lanza el primer hook de cada
# evento QUE TENGA alguno, y un evento vacío no se juzga. La parte de doctor vive en harness-doctor.test.sh.
if corre T38-PROFILE; then
  echo "· T38 HealthAndDoctor_Minimal_GreenWithEventsWithoutHooks (la salud)"
  harness_lab_create "$BASE/t38p" >/dev/null
  U="$LAB/t38p"; mkdir -p "$U"
  SK="$LAB_SKILLS/skills"; mkdir -p "$SK/tycon-pipeline"
  printf 'process.exit(0);\n' > "$SK/tycon-pipeline/on-advisor-run.js"
  printf 'process.exit(0);\n' > "$LAB_TREE/scripts/hooks/branch-guard-notice.js"
  printf 'process.stdout.write(JSON.stringify({mode:"managed",fail:[],warn:[],ok:["perfil: minimal (~/.claude/tycon.json)"]}));\n' > "$U/doctor-green.js"
  # el settings.json de una instalación minimal de juguete: SessionStart y PreToolUse con un hook; Stop, PostToolUse y
  # UserPromptSubmit sin ninguno
  python3 - "$TYCON_SETTINGS_PATH" "$LAB_TREE" "$SK" <<'PY'
import json, sys
p, tree, sk = sys.argv[1:4]
s = {"hooks": {
  "SessionStart": [{"hooks": [{"type": "command", "command": 'node "%s/scripts/hooks/branch-guard-notice.js"' % tree}]}],
  "PreToolUse": [{"matcher": "Task|Agent", "hooks": [{"type": "command", "command": 'node "%s/tycon-pipeline/on-advisor-run.js"' % sk}]}],
}}
json.dump(s, open(p, "w", encoding="utf-8"), indent=2)
PY
  cat > "$U/check.js" <<'JS'
const [mod, tree, skillsDir, reportJson, harnessJs] = process.argv.slice(2);
const r = require(mod).check({ home: process.env.HOME, env: process.env, platform: process.platform, tree }, { tree, skillsDir, report: JSON.parse(reportJson), applierOut: 'aplicador corrido', harnessJs, log: () => {} });
process.stdout.write(JSON.stringify(r));
JS
  REP="$(python3 -c 'import json,sys; print(json.dumps([{"kind":"hook","where":sys.argv[1],"id":i} for i in sys.argv[2:]]))' "$TYCON_SETTINGS_PATH" 'SessionStart:@tcg:branch-guard-notice.js' 'PreToolUse:tycon-pipeline/on-advisor-run.js')"
  node "$U/check.js" "$RAIZ/scripts/setup/harness/health.js" "$LAB_TREE" "$SK" "$REP" "$U/doctor-green.js" > "$U/t38.json" 2> "$U/t38.err"; RC=$?
  [ "$RC" = 0 ] && [ "$(j "$U/t38.json" "d['ok']")" = True ] && [ "$(j "$U/t38.json" "len(d['failures'])")" = 0 ] \
    && ok "T38 la salud de una instalación minimal (Stop, PostToolUse y UserPromptSubmit sin hooks) pasa" \
    || mal "T38 la salud en minimal: rc $RC · $(j "$U/t38.json" "d.get('failures')") $(head -c 200 "$U/t38.err")"
fi

# ═══ EPIPE · un hook que sale sin leer su payload CORRIÓ: no es «no pude lanzarlo» ═════════════════════════════════════
# En public-ci, T99 sale rojo de a ratos con «hook Stop:@tcg:fine-stop.sh: no pude lanzarlo (spawnSync …
# EPIPE)». fine-stop.sh es `exit 0`: si termina antes de que spawnSync le escriba el payload, spawnSync trae EPIPE y
# TAMBIÉN el código de salida del hook: la salud mira los dos, no sólo `r.error`. Acá el EPIPE se provoca siempre: un payload más
# grande que el búfer del caño y un hijo que sale sin leer (node, no un shell: vale igual en Windows).
# 🔴 Sin el arreglo, `r.error` viene puesto y el hook sano sale como aviso.
if corre EPIPE; then
  echo "· epipe"
  U="$BASE/epipe"; mkdir -p "$U"
  cat > "$U/epipe.js" <<'JS'
const { spawnSync } = require('child_process');
const { launchError } = require(process.argv[2]);
const big = 'x'.repeat(1024 * 1024);
const run = (code) => spawnSync(process.execPath, ['-e', `process.exit(${code})`], { input: big, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
const r0 = run(0); const r2 = run(2);
// lo corta una señal con la entrada a medio escribir
const cut = spawnSync(process.execPath, ['-e', "process.kill(process.pid, 'SIGKILL')"], { input: big, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
// lo que da cada sistema, armado a mano: se mide igual en los tres
const as = (platform, code, status, signal = null) => (launchError({ error: { code }, status, signal }, platform) ? 'error' : 'ran');
const missing = spawnSync('tycon-no-existe-este-programa', [], { input: 'x', encoding: 'utf8' });
const out = {
  r0: { code: r0.error && r0.error.code, status: r0.status, launch: launchError(r0) && launchError(r0).code },
  r2: { code: r2.error && r2.error.code, status: r2.status, launch: launchError(r2) && launchError(r2).code },
  missing: { launch: launchError(missing) && launchError(missing).code },
  epipeNoStatus: launchError({ error: { code: 'EPIPE' }, status: null }) ? 'error' : null,
  clean: launchError({ status: 0 }),
  cut: { code: cut.error && cut.error.code, status: cut.status, signal: cut.signal, launch: launchError(cut) && launchError(cut).code },
  win: { ran: as('win32', 'EOF', 0), ran2: as('win32', 'EOF', 2), notStarted: as('win32', 'EOF', null), cut: as('win32', 'EOF', null, 'SIGKILL'), cutWithCode: as('win32', 'EOF', 0, 'SIGTERM'), missing: as('win32', 'ENOENT', null) },
  eofElsewhere: [as('darwin', 'EOF', 0), as('linux', 'EOF', 0)],
};
process.stdout.write(JSON.stringify(out));
JS
  node "$U/epipe.js" "$RAIZ/scripts/setup/harness/health.js" > "$U/epipe.json" 2> "$U/epipe.err"; RC=$?
  e() { j "$U/epipe.json" "$1"; }
  # el código con que cada sistema dice que la entrada se cerró
  case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) CERRADA=EOF ;; *) CERRADA=EPIPE ;; esac
  [ "$RC" = 0 ] && [ "$(e "d['r0']['code']")" = "$CERRADA" ] && [ "$(e "d['r0']['status']")" = 0 ] \
    && ok "EPIPE reproducido: el hook salió 0 sin leer el payload y spawnSync trae $CERRADA con el código de salida (lo que antes era aviso)" \
    || mal "EPIPE no se reprodujo (rc $RC): $(cat "$U/epipe.json" "$U/epipe.err" 2>/dev/null | head -c 300) — sin él el caso no mide nada"
  [ "$(e "d['r0']['launch']")" = None ] && ok "EPIPE: un hook que salió 0 sin leer el payload corrió (no es «no pude lanzarlo»)" || mal "EPIPE: el hook sano es error de lanzamiento: $(e "d['r0']")"
  [ "$(e "d['r2']['launch']")" = None ] && [ "$(e "d['r2']['status']")" = 2 ] && ok "EPIPE: uno que sale 2 sin leer también corrió, y su 2 llega (sigue siendo falla de la salud)" || mal "EPIPE: el que sale 2: $(e "d['r2']")"
  [ "$(e "d['missing']['launch']")" = ENOENT ] && ok "EPIPE espejo: un programa que no existe sigue siendo «no pude lanzarlo»" || mal "EPIPE espejo ENOENT: $(e "d['missing']")"
  [ "$(e "d['epipeNoStatus']")" = error ] && [ "$(e "d['clean']")" = None ] && ok "EPIPE espejo: un EPIPE sin código de salida (no se sabe si corrió) sigue siendo error; sin error, nada" || mal "EPIPE espejo sin código de salida: $(e "d['epipeNoStatus']") / $(e "d['clean']")"
  # 🔴 mutación: mirar sólo el código del error, sin el de salida ni la señal: uno que no arrancó o que cortaron pasa por
  # sano. En Windows, el que se corta solo sale 1, sin señal
  [ "$(e "d['cut']['launch'] is not None or d['cut']['status'] == 1")" = True ] && ok "EPIPE espejo: uno que cortó una señal con la entrada a medias no pasa por sano" || mal "EPIPE espejo señal: $(e "d['cut']")"
  [ "$(e "' '.join(d['win'][k] for k in ('ran', 'ran2', 'notStarted', 'cut', 'cutWithCode', 'missing'))")" = "ran ran error error error error" ] \
    && ok "EPIPE en Windows (EOF): corrió sólo el que trae su código; el que no arrancó y el que cortó una señal siguen siendo error" || mal "EPIPE en Windows (EOF): $(e "d['win']")"
  # la copia fija del instalador trae sólo su carpeta: la salud tiene que cargar sin nada de scripts/lib
  mkdir -p "$U/copia/program/harness"; cp "$RAIZ"/scripts/setup/harness/*.js "$U/copia/program/harness/"
  node -e 'process.exit(typeof require(process.argv[1]).check === "function" ? 0 : 1)' "$U/copia/program/harness/health.js" 2>/dev/null \
    && ok "la salud carga desde la copia fija del instalador" || mal "la salud no carga desde la copia fija del instalador (se daría por buena sin mirar)"
  # el piso de Node (scripts/lib/node-floor.js), con lo que da Windows armado a mano: el que corrió vale por su código; el
  # que no arrancó y el que cortó una señal niegan
  cat > "$U/floor.js" <<'JS'
const cp = require('child_process');
const [floor, code, status, signal] = process.argv.slice(2);
Object.defineProperty(process, 'platform', { value: 'win32' });
cp.spawnSync = () => ({ error: { code }, status: status === '-' ? null : Number(status), signal: signal === '-' ? null : signal });
process.env.TYCON_NODE_FLOOR_FAKE_VERSION = 'v12.11.1';
const F = require(floor);
if (F.decide({ version: 'v12.11.1', env: process.env }).action !== 'relaunch') { process.stdout.write('sin relanzar'); process.exit(9); }
F.launch(__filename, { gate: true, args: [] });
JS
  NODO="$U/tycon/node/current"; mkdir -p "$NODO/bin"
  printf '#!/bin/sh\n' > "$NODO/bin/node"; printf '#!/bin/sh\n' > "$NODO/node.exe"; chmod +x "$NODO/bin/node" "$NODO/node.exe"
  piso() { TYCON_HOME="$U/tycon" node "$U/floor.js" "$RAIZ/scripts/lib/node-floor.js" "$@" < /dev/null 2>&1; echo "rc=$?"; }
  P="$(piso EOF 0 -)"; [ "$P" = "rc=0" ] && ok "piso de Node en Windows (EOF): un freno que salió 0 sin leer corrió, y deja pasar" || mal "piso de Node, EOF con código 0: $P"
  P="$(piso EOF - -)"; case "$P" in *'"deny"'*"no pude lanzar"*) ok "piso de Node en Windows (EOF): el que no arrancó niega" ;; *) mal "piso de Node, EOF sin código: $P" ;; esac
  P="$(piso EOF - SIGKILL)"; case "$P" in *'"deny"'*"se cortó"*) ok "piso de Node en Windows (EOF): el que cortó una señal niega" ;; *) mal "piso de Node, EOF con señal: $P" ;; esac
  # 🔴 mutación: pasar el código tal cual: en Windows el que otro programa mata sale 1 sin señal, y un 1 no niega
  for c in 1 2 3 134 3221225477; do
    P="$(piso EOF $c -)"; case "$P" in *'"deny"'*"código $c sin leer"*"rc=0") ok "piso de Node en Windows (EOF): el freno que salió $c sin leer niega" ;; *) mal "piso de Node, EOF con código $c: $P" ;; esac
  done
  # el banco de controles, igual: con EOF, un gancho cuenta sólo si trae su código
  printf 'process.exit(0);\n' > "$U/callado.js"
  cat > "$U/bench.js" <<'JS'
const cp = require('child_process');
const [runner, script] = process.argv.slice(2);
const real = cp.spawnSync;
let given = null;
cp.spawnSync = (bin, args, o) => (Array.isArray(args) && args.includes(script) ? { stdout: '', stderr: '', error: Object.assign(new Error('spawnSync EOF'), { code: 'EOF' }), ...given } : real(bin, args, o));
const { runCase } = require(runner);
const hook = { hook: 'callado', script, event: 'SessionStart', matcher: '*' };
const one = { id: 'eof', type: 'must-stay-quiet', stdin: { source: 'startup' }, expect: {} };
Object.defineProperty(process, 'platform', { value: 'win32' });
const out = {};
for (const [k, v] of Object.entries({ ran: { status: 0, signal: null }, notStarted: { status: null, signal: null }, cut: { status: null, signal: 'SIGKILL' } })) {
  given = v;
  try { const r = runCase('claude', hook, one, { platform: 'win32' }); out[k] = r.pass ? 'pass' : `red: ${r.failures.join(' | ')}`; } catch (e) { out[k] = `red: ${e.message}`; }
}
process.stdout.write(JSON.stringify(out));
JS
  node "$U/bench.js" "$RAIZ/scripts/controls-bench/runner.js" "$U/callado.js" > "$U/bench.json" 2> "$U/bench.err"
  b() { j "$U/bench.json" "$1"; }
  [ "$(b "d['ran']")" = pass ] && ok "banco en Windows (EOF): el gancho que corrió se juzga por lo que hizo" || mal "banco, EOF con código: $(cat "$U/bench.json" "$U/bench.err" 2>/dev/null | head -c 300)"
  [ "$(b "'EOF' in d['notStarted'] and 'EOF' in d['cut']")" = True ] && ok "banco en Windows (EOF): el que no arrancó y el que cortó una señal salen en rojo" || mal "banco, EOF sin código o con señal: $(cat "$U/bench.json" "$U/bench.err" 2>/dev/null | head -c 300)"
  [ "$(e "' '.join(d['eofElsewhere'])")" = "error error" ] && ok "EPIPE: un EOF en Mac o Linux sigue siendo error" || mal "EPIPE: EOF fuera de Windows: $(e "d['eofElsewhere']")"
fi

# ═══ TASKS · una tarea programada de la Mac que llama a un guion del arnés que ya no está ═══════════════════════════════
# Una tarea que quedó apuntando a un guion que se mudó falla callada en cada corrida. La salud la dice en su registro y
# `doctor` en su lista (doctorItems de release.js), siempre como AVISO: volver atrás la versión no arregla una tarea vieja, y
# como falla se repetiría en cada actualización. Una tarea ajena no se nombra aunque esté rota, una que no se puede leer es
# «sin comprobar», y ningún archivo se toca. La plataforma se inyecta (en Linux no hay tareas de la Mac); las tareas son
# de una carpeta de prueba (TYCON_LAUNCHAGENTS_DIR), nunca las de la máquina.
# 🔴 Sin el arreglo, ninguna de las dos dice nada de la tarea rota.
if corre TASKS; then
  echo "· tasks"
  if [ "$ES_WINDOWS" = 1 ]; then
    ok "TASKS omitido: las tareas de la Mac no aplican en Windows"
  else
    # sin la barra doble que deja un TMPDIR terminado en «/»: el aviso dice la ruta en su forma corta
    BASE_CLEAN="$(cd "$BASE" && pwd)"
    TASK_HOME="$BASE_CLEAN/tasks/home"; TASK_DIR="$BASE_CLEAN/tasks/agents"; TASK_TREE="$TASK_HOME/.tycon/harness"
    mkdir -p "$TASK_DIR" "$TASK_TREE/scripts/lib" "$TASK_TREE/scripts/setup/harness" "$TASK_TREE/scripts/ci"
    cp "$RAIZ/scripts/lib/legacy-names.js" "$TASK_TREE/scripts/lib/"
    cp "$RAIZ/scripts/setup/harness/tycon-home.js" "$TASK_TREE/scripts/setup/harness/"
    printf '#!/bin/sh\nexit 0\n' > "$TASK_TREE/scripts/ci/present.sh"
    printf 'process.stdout.write(JSON.stringify({mode:"managed",fail:[],warn:[],ok:[]}));\n' > "$BASE/tasks/doctor-green.js"
    LEGACY_PLACE="$(node -e 'process.stdout.write(require(process.argv[1]).legacyPlacePath(process.argv[2]))' "$RAIZ/scripts/setup/harness/place.js" "$TASK_HOME")"
    # task <nombre> <argumento>…: una tarea que corre eso; su registro nombra un archivo que todavía no existe
    task() {
      local name="$1" args="" a; shift
      for a in "$@"; do args="$args<string>$a</string>"; done
      printf '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict>\n<key>Label</key><string>%s</string>\n<key>ProgramArguments</key><array>%s</array>\n<key>StandardOutPath</key><string>%s</string>\n</dict></plist>\n' \
        "$name" "$args" "$TASK_HOME/.tycon/state/not-yet.sh" > "$TASK_DIR/$name.plist"
    }
    # check_tasks <salida> <plataforma> <PATH>: la salud y el doctor de la versión bajada, con la misma carpeta de prueba
    cat > "$BASE/tasks/run.js" <<'JS'
const path = require('path');
const [root, home, agents, doctorJs, platform, searchPath] = process.argv.slice(2);
const at = (f) => path.join(root, 'scripts', 'setup', 'harness', f);
const env = { HOME: home, TYCON_HOME: path.join(home, '.tycon'), TYCON_LAUNCHAGENTS_DIR: agents, PATH: searchPath };
const tree = path.join(home, '.tycon', 'harness');
const ctx = { home, env, platform, tree };
const health = require(at('health.js')).check(ctx, { tree, skillsDir: home, report: [], applierOut: '', harnessJs: doctorJs });
const state = { mode: 'managed', channel: 'latest', sources: [{ name: 'harness', kind: 'release', version: '1', ref: 'main', commit: 'a'.repeat(40), tree: 'b'.repeat(40), url: 'https://example.invalid' }] };
const mine = (t) => /tareas? programadas?/.test(t);
const doctor = require(at('release.js')).doctorItems(ctx, state, {}).filter((i) => mine(i.text));
process.stdout.write(JSON.stringify({ ok: health.ok, failures: health.failures, health: health.warnings.filter(mine), doctor: doctor.map((i) => i.text), levels: [...new Set(doctor.map((i) => i.level))] }));
JS
    # shellcheck source=lib/fake-home.sh
    source "$RAIZ/scripts/tests/lib/fake-home.sh"
    check_tasks() { ( fake_home_create "$TASK_HOME" >/dev/null && node "$BASE/tasks/run.js" "$RAIZ" "$TASK_HOME" "$TASK_DIR" "$BASE/tasks/doctor-green.js" "$2" "$3" ) > "$1" 2> "$1.err"; }
    k() { j "$OUT" "$1"; }
    said() { cat "$OUT" "$OUT.err" 2>/dev/null | head -c 1500; }
    # both <condición sobre una lista l>: se cumple en lo que dijo la salud y en lo que dijo doctor
    both() { [ "$(k "all((lambda l: $1)(x) for x in (d['health'], d['doctor']))")" = True ]; }

    # (a) rota, sana, ajena rota e ilegible
    task lab.broken /bin/bash -lc "$TASK_TREE/scripts/ci/moved.sh"
    task lab.healthy /bin/bash "$TASK_TREE/scripts/ci/present.sh"
    task lab.foreign /bin/bash /opt/otra-cosa/no-esta.sh
    task lab.locked /bin/bash "$TASK_TREE/scripts/ci/moved.sh"; chmod 000 "$TASK_DIR/lab.locked.plist"
    # como root el permiso no frena: pasa a ser una carpeta
    if [ -r "$TASK_DIR/lab.locked.plist" ]; then rm -f "$TASK_DIR/lab.locked.plist"; mkdir "$TASK_DIR/lab.locked.plist"; fi
    BEFORE="$(ls -l "$TASK_DIR"; shasum -a 256 "$TASK_DIR"/*.plist 2>/dev/null)"
    OUT="$BASE/tasks/a.json"; check_tasks "$OUT" darwin "$PATH"
    both "sum('lab.broken' in t and '$TASK_TREE/scripts/ci/moved.sh' in t and 'no existe' in t for t in l) == 1" \
      && ok "TASKS una tarea que llama a un guion del arnés que no está: la salud y doctor dicen cuál es y qué ruta busca" || mal "TASKS tarea rota: $(said)"
    [ "$(k "d['ok']")" = True ] && [ "$(k "len(d['failures'])")" = 0 ] && [ "$(k "d['levels']")" = "['warn']" ] \
      && ok "TASKS …como aviso, nunca una falla: la actualización no vuelve atrás" || mal "TASKS no es sólo un aviso: $(said)"
    both "not any('lab.healthy' in t for t in l)" && ok "TASKS la tarea sana no sale (tampoco por su registro, que todavía no existe)" || mal "TASKS la tarea sana salió: $(said)"
    both "not any('lab.foreign' in t or 'otra-cosa' in t for t in l)" && ok "TASKS una tarea ajena no se nombra, aunque esté rota" || mal "TASKS nombró la ajena: $(said)"
    both "sum('lab.locked' in t and 'sin comprobar' in t for t in l) == 1" && ok "TASKS una que no se puede leer es «sin comprobar»" || mal "TASKS la ilegible: $(said)"
    [ "$(ls -l "$TASK_DIR"; shasum -a 256 "$TASK_DIR"/*.plist 2>/dev/null)" = "$BEFORE" ] && ok "TASKS ninguna tarea se corrigió ni se borró" || mal "TASKS cambió la carpeta de las tareas: $(ls -l "$TASK_DIR")"
    for PLAT in linux win32; do
      OUT="$BASE/tasks/$PLAT.json"; check_tasks "$OUT" "$PLAT" "$PATH"
      [ "$(k "d['health'] + d['doctor']")" = "[]" ] && ok "TASKS fuera de la Mac no se mira nada ($PLAT)" || mal "TASKS en $PLAT: $(said)"
    done
    if [ -d "$TASK_DIR/lab.locked.plist" ]; then rmdir "$TASK_DIR/lab.locked.plist"; else chmod 644 "$TASK_DIR/lab.locked.plist"; fi
    rm -f "$TASK_DIR"/*.plist

    # (b) las otras formas en que una tarea nombra un guion del arnés, y las que no se pueden leer (sin plutil en el PATH)
    task form.legacy /bin/bash "$LEGACY_PLACE/scripts/ci/moved.sh"
    task form.home /bin/sh -c '. ~/.profile; node "$HOME/.tycon/harness/scripts/ci/moved.js" --once &gt;&gt; "$HOME/x.log"'
    task form.cd /bin/sh -c "cd $TASK_TREE &amp;&amp; bash scripts/ci/moved.sh"
    task form.node "$TASK_HOME/.tycon/node/current/bin/node" "$TASK_TREE/scripts/ci/present.sh"
    task form.option /usr/bin/env "--file=$TASK_TREE/scripts/ci/moved.sh"
    task form.variable /bin/sh -c "$TASK_TREE/scripts/\$KIND/moved.sh"
    printf '<plist version="1.0"><dict><key>Program</key><string>%s</string></dict></plist>\n' "$TASK_TREE/scripts/ci/moved.sh" > "$TASK_DIR/form.program.plist"
    printf '<plist version="1.0"><dict><key>ProgramArguments</key><array><string>/bin/bash</string><string>scripts/ci/moved.sh</string></array><key>WorkingDirectory</key><string>%s</string></dict></plist>\n' \
      "$TASK_TREE" > "$TASK_DIR/form.workdir.plist"
    # un guion en una carpeta sin permiso no es «no existe» (como root el permiso no frena, y ahí sí se sabe que no está)
    mkdir -p "$TASK_TREE/scripts/closed"; chmod 000 "$TASK_TREE/scripts/closed"; DENIED="sin comprobar"; [ -x "$TASK_TREE/scripts/closed" ] && DENIED="no existe"
    task form.denied /bin/bash "$TASK_TREE/scripts/closed/any.sh"
    task form.skills /bin/bash "$TASK_HOME/.claude/agent-skills/skills/moved.sh"
    task form.infile /bin/bash "$TASK_TREE/scripts/ci/present.sh/moved.sh"
    # una ruta que arma una variable: del arnés por su nombre, o en una tarea que además nombra una carpeta del arnés
    task form.tyconvar /bin/sh -c '"${TYCON_HOME:-$HOME/.tycon}/harness/scripts/ci/moved.sh"'
    task form.rootvar /bin/sh -c "ROOT=$TASK_TREE; bash \$ROOT/scripts/ci/moved.sh"
    task form.flag /bin/sh -c "cd -P -- $TASK_TREE &amp;&amp; bash scripts/ci/moved.sh"
    task form.pushd /bin/bash -c "pushd $TASK_TREE &amp;&amp; bash scripts/ci/moved.sh"
    task form.glob /bin/sh -c "bash $TASK_TREE/scripts/*/moved.sh"
    task form.twice /bin/sh -c "bash $TASK_TREE/scripts/ci/moved.sh || bash $TASK_TREE/scripts/ci/moved.sh"
    task form.long /bin/bash "$TASK_TREE/scripts/$(node -e 'process.stdout.write("larga/".repeat(130))')moved.sh"
    # lo que escribió otro programa: caracteres que mueven la pantalla, y un archivo enorme con comentarios sin cerrar
    task form.control /bin/bash "$TASK_TREE/scripts/$(printf '\033c')"$'\n''renglon-falso/moved.sh'
    node -e 'require("fs").writeFileSync(process.argv[1], "<plist>" + "<!--".repeat(1024 * 1024))' "$TASK_DIR/form.huge.plist"
    printf 'esto no es una tarea\n' > "$TASK_DIR/form.garbage.plist"
    printf 'bplist00\001' > "$TASK_DIR/form.binary.plist"
    mkfifo "$TASK_DIR/form.pipe.plist"
    task fine.command /bin/sh -c "cd '$TASK_TREE' &amp;&amp; bash scripts/ci/present.sh &amp;&amp; ~/.tycon/harness/scripts/ci/present.sh"
    # ajenas: una carpeta que empieza igual, una ruta suelta sin carpeta de trabajo y una variable en una tarea sin nada del arnés
    task fine.neighbour /bin/bash "$TASK_HOME/.claude/agent-skills-otro/moved.sh"
    task fine.loose /bin/bash scripts/ci/moved.sh
    # una dirección de red no es una ruta, tampoco con la carpeta de trabajo en el arnés
    task fine.url /bin/sh -c "cd $TASK_TREE &amp;&amp; bash scripts/ci/present.sh https://example.invalid/app.js --from=https://example.invalid/b.js"
    task fine.variable /bin/sh -c 'cd "$OTRO" &amp;&amp; bash $OTRO/moved.sh'
    printf '<plist version="1.0"><dict><key>ProgramArguments</key><array><!-- <string>%s</string> --><string>%s</string></array></dict></plist>\n' \
      "$TASK_TREE/scripts/ci/moved.sh" "$TASK_TREE/scripts/ci/present.sh" > "$TASK_DIR/fine.comment.plist"
    OUT="$BASE/tasks/b.json"; check_tasks "$OUT" darwin /nonexistent
    for want in "form.legacy|$LEGACY_PLACE/scripts/ci/moved.sh|no existe" "form.home|$TASK_TREE/scripts/ci/moved.js|no existe" \
      "form.cd|$TASK_TREE/scripts/ci/moved.sh|no existe" "form.node|$TASK_HOME/.tycon/node/current/bin/node|no existe" \
      "form.option|$TASK_TREE/scripts/ci/moved.sh|no existe" "form.variable|\$KIND|sin comprobar" \
      "form.program|$TASK_TREE/scripts/ci/moved.sh|no existe" "form.workdir|$TASK_TREE/scripts/ci/moved.sh|no existe" "form.denied|$TASK_TREE/scripts/closed/any.sh|$DENIED" \
      "form.skills|$TASK_HOME/.claude/agent-skills/skills/moved.sh|no existe" "form.infile|$TASK_TREE/scripts/ci/present.sh/moved.sh|no existe" \
      "form.tyconvar|\${TYCON_HOME:-|sin comprobar" "form.rootvar|\$ROOT/scripts/ci/moved.sh|sin comprobar" \
      "form.flag|$TASK_TREE/scripts/ci/moved.sh|no existe" "form.pushd|$TASK_TREE/scripts/ci/moved.sh|no existe" \
      "form.glob|$TASK_TREE/scripts/*/moved.sh|sin comprobar" "form.twice|$TASK_TREE/scripts/ci/moved.sh|no existe" "form.long|$TASK_TREE/scripts/larga/larga/|no existe" \
      "form.control|renglon-falso/moved.sh|no existe" "form.huge|64 KB|sin comprobar" \
      "form.garbage|form.garbage.plist|sin comprobar" "form.binary|plutil|sin comprobar" "form.pipe|form.pipe.plist|sin comprobar"; do
      NAME="${want%%|*}"; REST="${want#*|}"
      both "[('${REST%%|*}' in t and '${REST#*|}' in t) for t in l if '$NAME' in t] == [True]" && ok "TASKS $NAME: ${REST#*|}" || mal "TASKS $NAME (esperaba «${REST#*|}» con ${REST%%|*}): $(said)"
    done
    both "len(l) > 0 and not any('fine.' in t for t in l)" && [ "$(k "d['ok']")" = True ] && ok "TASKS lo sano, lo comentado y lo ajeno que se parece no salen" || mal "TASKS avisos de más: $(said)"
    both "all(t.isprintable() and len(t) <= 700 for t in l)" && ok "TASKS cada aviso es un renglón corto, sin caracteres que muevan la pantalla" || mal "TASKS avisos con caracteres de control o larguísimos: $(said)"
    chmod 755 "$TASK_TREE/scripts/closed"; rm -f "$TASK_DIR"/*.plist
    # 🔴 sin el tope de palabras o el del largo de la ruta, la memoria se agota y ese corte no se puede atajar: doctor muere
    task form.chain /bin/sh -c "$(node -e 'process.stdout.write("cd a; ".repeat(10000))')"
    node -e 'require("fs").writeFileSync(process.argv[1], `<plist><dict><key>WorkingDirectory</key><string>${("/" + "b".repeat(99)).repeat(550)}</string><key>ProgramArguments</key><array><string>sh</string><string>-c</string><string>${"a ".repeat(1990)}</string></array></dict></plist>`)' "$TASK_DIR/fine.workdir.plist"
    task fine.nested /bin/sh -c "$(node -e 'process.stdout.write(`cd ${"b".repeat(59)};`.repeat(990))')"
    task lab.broken /bin/bash "$TASK_TREE/scripts/ci/moved.sh"
    OUT="$BASE/tasks/chain.json"; NODE_OPTIONS=--max-old-space-size=48 check_tasks "$OUT" darwin "$PATH"
    both "len(l) == 2 and 'form.chain: sin comprobar' in l[0] and '2000 palabras' in l[0] and 'lab.broken' in l[1]" \
      && ok "TASKS una tarea hecha para agotar la memoria no corta nada, y las demás se miran igual" || mal "TASKS memoria: $(said)"
    rm -f "$TASK_DIR"/*.plist

    # (c) una tarea en formato binario o con CDATA se lee con el plutil de la Mac, aunque no esté en el PATH
    if [ -x /usr/bin/plutil ]; then
      task form.converted /bin/bash "$TASK_TREE/scripts/ci/moved.sh"; /usr/bin/plutil -convert binary1 "$TASK_DIR/form.converted.plist"
      printf '<plist version="1.0"><dict><key>Program</key><string><![CDATA[%s]]></string></dict></plist>\n' "$TASK_TREE/scripts/ci/moved.sh" > "$TASK_DIR/form.cdata.plist"
      OUT="$BASE/tasks/c.json"; check_tasks "$OUT" darwin /nonexistent
      both "[('$TASK_TREE/scripts/ci/moved.sh' in t and 'no existe' in t) for t in l] == [True, True]" && ok "TASKS una tarea en formato binario, y una con CDATA, se leen igual" || mal "TASKS binaria o con CDATA: $(said)"
      rm -f "$TASK_DIR"/*.plist
    fi

    # (d) la carpeta que no se puede listar, y un árbol sin la pieza que las busca: se dice, y nada se corta
    chmod 000 "$TASK_DIR"
    if ls "$TASK_DIR" >/dev/null 2>&1; then ok "TASKS carpeta sin permiso: omitido (este usuario la lee igual)"; else
      OUT="$BASE/tasks/d.json"; check_tasks "$OUT" darwin "$PATH"
      both "len(l) == 1 and 'sin comprobar' in l[0] and '$TASK_DIR' in l[0]" && [ "$(k "d['ok']")" = True ] && ok "TASKS una carpeta que no se puede listar es «sin comprobar», y la salud sigue en verde" || mal "TASKS carpeta sin permiso: $(said)"
    fi
    chmod 755 "$TASK_DIR"; rm -f "$TASK_TREE/scripts/lib/legacy-names.js"
    OUT="$BASE/tasks/e.json"; check_tasks "$OUT" darwin "$PATH"
    both "len(l) == 1 and 'sin comprobar' in l[0]" && [ "$(k "d['ok']")" = True ] && ok "TASKS un árbol sin la pieza que las busca avisa «sin comprobar»: ni la salud ni doctor se cortan" || mal "TASKS sin legacy-names.js: $(said)"
  fi
fi

if [ "$FALLOS" = 0 ]; then echo "✅ harness-health: todo verde"; exit 0; fi
echo "❌ harness-health: $FALLOS fallo(s)"; exit 1
