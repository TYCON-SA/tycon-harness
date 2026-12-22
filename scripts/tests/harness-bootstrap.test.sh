#!/usr/bin/env bash
# harness-bootstrap.test.sh — la copia fija de arranque (`scripts/setup/harness/bootstrap.js` + los dos respaldos en
# shell) sobre una máquina de juguete (T14 y la parte «árbol de developer borrado» de T11).
#
# Lo que no se puede perder:
#   · La línea de arranque nueva llama a la COPIA FIJA (`~/.claude/.tycon-pipeline/harness/bootstrap.js`), no al árbol:
#     `bootstrap.js` lanza `harness.js startup` del árbol y devuelve su exit code; si no sale 0, si `node` no alcanza el
#     piso, o si el árbol o el enlace faltan, la línea cae al respaldo en shell: `git pull --ff-only --autostash` en los
#     dos repos y el aplicador. Así un `harness.js` roto no deja la máquina quieta (doctrina «lo durable no viaja por el
#     camino roto»). `startup.log` y `notice` lo dicen. La copia fija NO cambia por el respaldo.
#   · Estado `developer` con el árbol borrado: `bootstrap.js` vuelve solo a `managed` sobre `tree_before` (re-apunta el
#     enlace, escribe el estado bajo el candado) y deja el aviso.
#   · `bootstrap.js` es autónomo: cero `require` del árbol (es lo que sobrevive al árbol roto).
#
# El árbol de juguete lleva un `harness.js` FALSO (sale 0, sale 1 o tiene error de sintaxis según el caso; anota argv y
# PATH en `fake-harness.log`): el `harness.js` real lo prueban las otras suites. La parte «la copia fija se refresca sólo
# tras una salud verde y `doctor` dice al día / vieja a propósito» necesita el `update` real: harness-update/doctor.test.sh.
#
# Laboratorio: `scripts/tests/lib/harness-lab.sh` (HOME de juguete, dos remotos bare, clones, aplicador de mentira).
# 🔴 Nada toca `~/.claude`, el checkout real ni `~/.claude/agent-skills`. Sin pipes sobre el comando medido.
set -u
RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BASE="$(mktemp -d "${TMPDIR:-/tmp}/tycon-harness-bootstrap.XXXXXX")"
node "$RAIZ/scripts/tests/lib/lab-guard.js" "$BASE" harness-bootstrap || exit 1
trap 'rm -rf "$BASE"' EXIT
FALLAS=0
ok() { echo "✅ harness-bootstrap: $1"; }
bad() { echo "❌ harness-bootstrap: $1"; FALLAS=$((FALLAS + 1)); }

SRC="$RAIZ/scripts/setup/harness"
FIXTURE="$RAIZ/scripts/tests/fixtures/startup-lines.json"
for f in bootstrap.js bootstrap-fallback.sh bootstrap-fallback.ps1; do
  [ -f "$SRC/$f" ] || { bad "falta $SRC/$f (la feature no existe)"; }
done
[ "$FALLAS" -eq 0 ] || { echo "harness-bootstrap: $FALLAS fallas"; exit 1; }

# ─── estático: autónomo, sin nombres reales, sintaxis ────────────────────────────────────────────────────────────────
if grep -nE "require\((['\"])(\.|/|\\$)" "$SRC/bootstrap.js" >/dev/null; then bad "bootstrap.js hace require de algo del árbol (tiene que ser autónomo)"; else ok "bootstrap.js: cero require del árbol"; fi
node --check "$SRC/bootstrap.js" 2>/dev/null && ok "bootstrap.js compila" || bad "bootstrap.js no compila"
bash -n "$SRC/bootstrap-fallback.sh" 2>/dev/null && ok "bootstrap-fallback.sh: sintaxis" || bad "bootstrap-fallback.sh: error de sintaxis"
for needle in "pull --ff-only --autostash" "agent-skills" "install-tycon-hooks.ps1" "startup.log" "notice"; do
  grep -q -- "$needle" "$SRC/bootstrap-fallback.ps1" && ok "bootstrap-fallback.ps1 (por lectura): trae «${needle}»" || bad "bootstrap-fallback.ps1 no trae «${needle}»"
done
if grep -nE '/Users/[A-Za-z0-9._-]+|/home/[A-Za-z0-9._-]+' "$SRC/bootstrap.js" "$SRC/bootstrap-fallback.sh" "$SRC/bootstrap-fallback.ps1" >/dev/null; then bad "una ruta de usuario fija en la copia fija (los nombres reales los frena new-names.js en el pre-commit)"; else ok "la copia fija no trae rutas de usuario fijas"; fi

# ─── el laboratorio ─────────────────────────────────────────────────────────────────────────────────────────────────
source "$RAIZ/scripts/tests/lib/harness-lab.sh"
# El arranque corre en el lugar: desprendido, con la máquina cargada (la puerta de pruebas corre varias suites a la vez)
# pasa sus 20 s de espera, sale 0 y sigue aparte con el candado tomado, y el comando siguiente de la prueba sale 3
# «otra sesión está actualizando». El arranque desprendido con su candado lo mide harness-update.test.sh (T39L).
export TYCON_STARTUP_DETACH=0
harness_lab_create "$BASE/lab" || { echo "❌ harness-bootstrap: no pude armar el laboratorio"; exit 1; }
PIPE="$LAB_HOME/.claude/.tycon-pipeline"; HDIR="$PIPE/harness"; STATE="$PIPE/harness-state.json"
LINK="$LAB_HOME/.claude/tycon-claude-guides"; FAKE_LOG="$PIPE/fake-harness.log"; APPLIER_LOG="$PIPE/lab-applier.log"
ln -s "$LAB_TREE" "$LINK"
# el respaldo busca un Node de 22 o más en nvm: el laboratorio no ve el de la máquina
export NVM_DIR="$LAB_HOME/.nvm"; unset NVM_HOME

NEW_LINE="$(node -e 'process.stdout.write(require(process.argv[1]).new.posix)' "$FIXTURE")"

# la copia fija, como la deja `install`
install_fixed_copy() { mkdir -p "$HDIR"; cp "$SRC/bootstrap.js" "$SRC/bootstrap-fallback.sh" "$SRC/bootstrap-fallback.ps1" "$HDIR/"; }
fixed_hash() { ( cd "$HDIR" && cat bootstrap.js bootstrap-fallback.sh bootstrap-fallback.ps1 ) | shasum -a 256 | cut -d' ' -f1; }
write_state() { # write_state <mode> <tree> <tree_before|null>
  local tb="null"; [ "$3" != "null" ] && tb="\"$3\""
  cat > "$STATE" <<EOF
{ "schema": 1, "mode": "$1", "tree": "$2", "tree_before": $tb,
  "sources": [ { "name": "harness", "url": "$LAB_REMOTE_TREE", "ref": "main", "rewrites": false, "dir": "$LAB_TREE", "commit": null, "previous": null },
               { "name": "agent_skills", "url": "$LAB_REMOTE_SKILLS", "ref": "main", "rewrites": false, "dir": "$LAB_SKILLS", "commit": null, "previous": null } ],
  "channel": "latest", "version": { "number": "2026.10.02+lab", "installed_at": "2026-10-02T00:00:00Z" },
  "managed": [], "hold": null, "notice": null, "last_fetch": null, "last_apply": null, "last_health": null, "failed": null, "bootstrap": null }
EOF
}
state_field() { node -e 'const s=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); const v=s[process.argv[2]]; process.stdout.write(v===null||v===undefined?"":String(v))' "$STATE" "$1"; }
# el harness.js FALSO: anota argv y PATH, sale como se le pide
fake_harness() { # fake_harness <exit code | syntax>
  if [ "$1" = "syntax" ]; then printf '%s\n' "'use strict';" "function roto( {" "// harness.js ROTO a propósito (harness-bootstrap.test.sh): error de sintaxis"
  else printf '%s\n' "'use strict';" "// harness.js FALSO (harness-bootstrap.test.sh): anota argv y PATH y sale $1" \
    "require('fs').appendFileSync(require('path').join(require('os').homedir(), '.claude', '.tycon-pipeline', 'fake-harness.log'), 'argv=' + process.argv.slice(2).join(' ') + ' path=' + (process.env.PATH || '') + '\n');" \
    "process.exit($1);"; fi
}
publish_harness() { # publish_harness <exit|syntax> <mensaje>  — una versión nueva del árbol en el remoto, con ese harness.js
  harness_lab_publish tree "$2" scripts/setup/harness.js "$(fake_harness "$1")"
}
pull_tree() { harness_lab_git "$LAB_TREE" pull -q --ff-only origin main >/dev/null 2>&1; }
head_of() { harness_lab_git "$1" rev-parse HEAD; }
remote_head() { harness_lab_git "$1" rev-parse HEAD; }
run_line() { # corre la línea de arranque nueva tal como la corre el hook (bash -c) y devuelve su exit code
  bash -c "$NEW_LINE" >"$BASE/line.out" 2>"$BASE/line.err"
}
applier_runs() { [ -f "$APPLIER_LOG" ] && grep -c '^run ' "$APPLIER_LOG" || echo 0; }
log_lines() { [ -f "$HDIR/startup.log" ] && grep -c ' fallback: ' "$HDIR/startup.log" || echo 0; }   # las líneas del respaldo (bootstrap.js anota aparte su motivo)

install_fixed_copy
write_state managed "$LAB_TREE" null
H0="$(fixed_hash)"
publish_harness 0 "v1: harness.js falso que sale 0"; pull_tree

# ═══ T14 · con el árbol sano la línea corre harness.js startup por la copia fija y NO cae al respaldo ════════════════
harness_lab_publish skills "skills v2 (no debería bajar: harness.js sano no hace pull)"
S0="$(head_of "$LAB_SKILLS")"
run_line; rc=$?
[ "$rc" -eq 0 ] && ok "T14 · línea nueva con el árbol sano: sale 0" || bad "T14 · línea nueva con el árbol sano salió $rc: $(cat "$BASE/line.err")"
grep -q '^argv=startup ' "$FAKE_LOG" 2>/dev/null && ok "T14 · bootstrap.js lanzó harness.js con «startup»" || bad "T14 · harness.js no recibió «startup»: $(cat "$FAKE_LOG" 2>/dev/null)"
grep -q "path=$PATH" "$FAKE_LOG" 2>/dev/null && ok "T14 · harness.js corrió con el mismo PATH" || bad "T14 · el PATH no es el de la sesión"
[ "$(head_of "$LAB_SKILLS")" = "$S0" ] && ok "T14 · sin respaldo: agent-skills no avanzó por pull" || bad "T14 · el respaldo corrió con el árbol sano"
[ "$(applier_runs)" = "0" ] && ok "T14 · sin respaldo: el aplicador no corrió" || bad "T14 · el aplicador corrió con el árbol sano"
[ "$(log_lines)" = "0" ] && ok "T14 · sin respaldo: startup.log sin líneas de respaldo" || bad "T14 · startup.log tiene líneas con el árbol sano: $(cat "$HDIR/startup.log")"
[ -z "$(state_field notice)" ] && ok "T14 · sin respaldo: notice vacío" || bad "T14 · notice con el árbol sano: $(state_field notice)"

# argv pasa tal cual (así `rollback` desde la copia fija anda)
node "$HDIR/bootstrap.js" doctor --json >/dev/null 2>&1; rc=$?
[ "$rc" -eq 0 ] && grep -q '^argv=doctor --json ' "$FAKE_LOG" && ok "T14 · bootstrap.js pasa cualquier argv (doctor --json)" || bad "T14 · argv no pasó (rc=$rc): $(tail -1 "$FAKE_LOG")"
# y devuelve el exit code de harness.js
publish_harness 3 "v1b: harness.js falso que sale 3"; pull_tree
node "$HDIR/bootstrap.js" version >/dev/null 2>&1; rc=$?
[ "$rc" -eq 3 ] && ok "T14 · bootstrap.js devuelve el exit code de harness.js (3)" || bad "T14 · esperaba 3, salió $rc"

# ═══ T14 · harness.js sale ≠ 0 → el respaldo: los dos repos avanzan por pull, el aplicador corre, log y notice ════════
publish_harness 1 "v2: harness.js falso que sale 1"; pull_tree
harness_lab_publish tree "tree v3 (la trae el respaldo)"; harness_lab_publish skills "skills v3 (la trae el respaldo)"
T_REMOTE="$(remote_head "$LAB_REMOTE_TREE")"; S_REMOTE="$(remote_head "$LAB_REMOTE_SKILLS")"
[ "$(head_of "$LAB_TREE")" != "$T_REMOTE" ] || bad "T14 · precondición: el árbol ya estaba al día"
run_line; rc=$?
[ "$rc" -eq 0 ] && ok "T14 · harness.js sale 1 → la línea sale 0 por el respaldo" || bad "T14 · la línea salió $rc: $(cat "$BASE/line.err")"
[ "$(head_of "$LAB_TREE")" = "$T_REMOTE" ] && ok "T14 · respaldo: el arnés avanzó por pull" || bad "T14 · el arnés no avanzó"
[ "$(head_of "$LAB_SKILLS")" = "$S_REMOTE" ] && ok "T14 · respaldo: agent-skills avanzó por pull" || bad "T14 · agent-skills no avanzó"
[ "$(applier_runs)" = "1" ] && ok "T14 · respaldo: el aplicador corrió (1 vez)" || bad "T14 · el aplicador corrió $(applier_runs) veces"
grep -qi "respaldo" "$HDIR/startup.log" 2>/dev/null && ok "T14 · startup.log dice que corrió el respaldo" || bad "T14 · startup.log no lo dice: $(cat "$HDIR/startup.log" 2>/dev/null)"
grep -qi "respaldo\|bootstrap" <<<"$(state_field notice)" && ok "T14 · notice en el estado lo dice" || bad "T14 · notice vacío o sin la frase: «$(state_field notice)»"
[ -z "$(cat "$BASE/line.out" "$BASE/line.err")" ] && ok "T14 · el respaldo es silencioso" || bad "T14 · el respaldo imprimió: $(cat "$BASE/line.out" "$BASE/line.err")"
[ "$(fixed_hash)" = "$H0" ] && ok "T14 · la copia fija NO cambió por el respaldo" || bad "T14 · la copia fija cambió"
[ -z "$(ls "$LAB_HOME/.claude/settings.json".bak.* 2>/dev/null)" ] || ok "T14 · (el aplicador de juguete dejó su copia de settings.json, como el real)"

# ═══ T14 · v2 con harness.js con ERROR DE SINTAXIS, v3 sana en el remoto → el respaldo trae la v3 ═══════════════════
publish_harness syntax "v4: harness.js con error de sintaxis"; pull_tree
node --check "$LAB_TREE/scripts/setup/harness.js" >/dev/null 2>&1 && bad "T14 · precondición: el harness.js roto compila"
publish_harness 0 "v5: harness.js sano otra vez"
harness_lab_publish skills "skills v5"
T_REMOTE="$(remote_head "$LAB_REMOTE_TREE")"; S_REMOTE="$(remote_head "$LAB_REMOTE_SKILLS")"
A0="$(applier_runs)"; L0="$(log_lines)"
run_line; rc=$?
[ "$rc" -eq 0 ] && ok "T14 · harness.js roto (sintaxis) → la línea sale 0 por el respaldo" || bad "T14 · la línea salió $rc"
[ "$(head_of "$LAB_TREE")" = "$T_REMOTE" ] && node --check "$LAB_TREE/scripts/setup/harness.js" 2>/dev/null && ok "T14 · el respaldo trajo la versión sana del árbol" || bad "T14 · el árbol no quedó en la versión sana"
[ "$(head_of "$LAB_SKILLS")" = "$S_REMOTE" ] && ok "T14 · …y agent-skills avanzó" || bad "T14 · agent-skills no avanzó tras el roto"
[ "$(applier_runs)" = "$((A0 + 1))" ] && ok "T14 · …y el aplicador corrió" || bad "T14 · el aplicador no corrió tras el roto"
[ "$(log_lines)" = "$((L0 + 1))" ] && ok "T14 · una línea más en startup.log" || bad "T14 · startup.log: esperaba $((L0 + 1)) líneas, hay $(log_lines)"
# la sesión siguiente ya arranca por harness.js (sano): sin respaldo
: > "$FAKE_LOG"; A0="$(applier_runs)"
run_line; rc=$?
[ "$rc" -eq 0 ] && grep -q '^argv=startup ' "$FAKE_LOG" && [ "$(applier_runs)" = "$A0" ] && ok "T14 · la sesión siguiente arranca por harness.js, sin respaldo" || bad "T14 · la sesión siguiente no arrancó por harness.js (rc=$rc, aplicador $(applier_runs) vs $A0)"

# ═══ T14 · enlace borrado → bootstrap.js sale ≠ 0 y el respaldo usa el árbol del estado ═════════════════════════════
rm "$LINK"
harness_lab_publish tree "tree v6"; harness_lab_publish skills "skills v6"
T_REMOTE="$(remote_head "$LAB_REMOTE_TREE")"; S_REMOTE="$(remote_head "$LAB_REMOTE_SKILLS")"
node "$HDIR/bootstrap.js" >/dev/null 2>"$BASE/bs.err"; rc=$?
[ "$rc" -ne 0 ] && ok "T14 · sin enlace bootstrap.js sale ≠ 0 ($rc)" || bad "T14 · sin enlace bootstrap.js salió 0"
grep -qiE "enlace|lugar" "$BASE/bs.err" && ok "T14 · …y lo dice en una línea" || bad "T14 · no nombra el lugar: $(cat "$BASE/bs.err")"
A0="$(applier_runs)"
run_line; rc=$?
[ "$rc" -eq 0 ] && ok "T14 · sin enlace la línea sale 0 por el respaldo" || bad "T14 · sin enlace la línea salió $rc"
[ "$(head_of "$LAB_TREE")" = "$T_REMOTE" ] && [ "$(head_of "$LAB_SKILLS")" = "$S_REMOTE" ] && ok "T14 · sin enlace el respaldo avanzó los dos repos (árbol del estado)" || bad "T14 · sin enlace los repos no avanzaron"
[ "$(applier_runs)" = "$((A0 + 1))" ] && ok "T14 · sin enlace el aplicador corrió desde el árbol del estado" || bad "T14 · sin enlace el aplicador no corrió"
grep -qi "enlace" <<<"$(state_field notice)" && ok "T14 · notice nombra el enlace" || bad "T14 · notice sin el enlace: «$(state_field notice)»"
ln -s "$LAB_TREE" "$LINK"

# ═══ T14 · node de mentira v18 en el PATH → bootstrap.js sale 2 antes de nada y el respaldo corre ═══════════════════
harness_lab_fake_node 18.0.0
harness_lab_publish tree "tree v7"; harness_lab_publish skills "skills v7"
T_REMOTE="$(remote_head "$LAB_REMOTE_TREE")"; S_REMOTE="$(remote_head "$LAB_REMOTE_SKILLS")"
: > "$FAKE_LOG"; A0="$(applier_runs)"
PATH="$LAB_BIN:$PATH" node "$HDIR/bootstrap.js" >/dev/null 2>"$BASE/bs.err"; rc=$?
[ "$rc" -eq 2 ] && ok "T14 · con node v18 bootstrap.js sale 2" || bad "T14 · con node v18 salió $rc"
grep -q "18.0.0" "$BASE/bs.err" && grep -q "20" "$BASE/bs.err" && [ "$(wc -l < "$BASE/bs.err" | tr -d ' ')" = "1" ] && ok "T14 · …con UNA línea que dice la versión y el piso" || bad "T14 · el aviso de Node: $(cat "$BASE/bs.err")"
[ ! -s "$FAKE_LOG" ] && ok "T14 · …sin cargar harness.js" || bad "T14 · con node v18 cargó harness.js"
PATH="$LAB_BIN:$PATH" bash -c "$NEW_LINE" >"$BASE/line.out" 2>"$BASE/line.err"; rc=$?
[ "$rc" -eq 0 ] && ok "T14 · con node v18 la línea sale 0 por el respaldo" || bad "T14 · con node v18 la línea salió $rc"
[ "$(head_of "$LAB_TREE")" = "$T_REMOTE" ] && [ "$(head_of "$LAB_SKILLS")" = "$S_REMOTE" ] && [ "$(applier_runs)" = "$((A0 + 1))" ] && ok "T14 · con node v18 el respaldo avanzó los dos repos y corrió el aplicador" || bad "T14 · con node v18 el respaldo no hizo su trabajo"
grep -q "18.0.0" "$HDIR/startup.log" && ok "T14 · startup.log dice la versión de Node" || bad "T14 · startup.log no dice la versión: $(tail -1 "$HDIR/startup.log")"
[ "$(fixed_hash)" = "$H0" ] && ok "T14 · la copia fija sigue igual tras todos los respaldos" || bad "T14 · la copia fija cambió"

# ═══ T14c · node viejo en el PATH (un nvm con la 12 por defecto) y el Node propio del arnés en la casa: el respaldo vuelve a
# correr bootstrap.js con ése, y la sesión arranca por harness.js sin el trabajo del respaldo. Los dos respaldos ═══════════
OWN_NODE_DIR="$LAB_HOME/.tycon/node/current/bin"; mkdir -p "$OWN_NODE_DIR"
printf '#!/usr/bin/env bash\necho x >> "%s"\nexec "%s" "$@"\n' "$BASE/own-node.uses" "$(command -v node)" > "$OWN_NODE_DIR/node"; chmod +x "$OWN_NODE_DIR/node"
harness_lab_fake_node 12.11.1
for respaldo in sh ps1; do
  if [ "$respaldo" = ps1 ] && ! command -v pwsh >/dev/null 2>&1; then echo "⏭ harness-bootstrap: NO MEDIDO — T14c (ps1) por ejecución: no hay pwsh en esta máquina"; continue; fi
  : > "$FAKE_LOG"; : > "$BASE/own-node.uses"; A0="$(applier_runs)"
  if [ "$respaldo" = sh ]; then PATH="$LAB_BIN:$PATH" bash -c "$NEW_LINE" >"$BASE/line.out" 2>"$BASE/line.err"; rc=$?
  else PATH="$LAB_BIN:$PATH" POWERSHELL_TELEMETRY_OPTOUT=1 POWERSHELL_UPDATECHECK=Off pwsh -NoProfile -NonInteractive -File "$HDIR/bootstrap-fallback.ps1" >"$BASE/line.out" 2>&1; rc=$?; fi
  [ "$rc" -eq 0 ] && grep -q '^argv=startup ' "$FAKE_LOG" && [ -s "$BASE/own-node.uses" ] && ok "T14c · ($respaldo) con node v12 en el PATH, harness.js arrancó con el Node propio del arnés" \
    || bad "T14c · ($respaldo) con node v12 no arrancó con el Node propio (rc $rc, usos $(wc -l < "$BASE/own-node.uses" | tr -d ' ')): $(cat "$FAKE_LOG") $(cat "$BASE/line.out")"
  [ "$(applier_runs)" = "$A0" ] && ok "T14c · ($respaldo) …sin el trabajo del respaldo" || bad "T14c · ($respaldo) el respaldo corrió el aplicador igual"
  tail -1 "$HDIR/startup.log" | grep -q "v12.11.1" && tail -1 "$HDIR/startup.log" | grep -q "$OWN_NODE_DIR/node" && ok "T14c · ($respaldo) startup.log dice con qué Node arrancó y por qué" || bad "T14c · ($respaldo) startup.log: $(tail -1 "$HDIR/startup.log")"
done
# sin el Node propio y con un nvm que tiene una de 22 o más instalada (no la de por defecto): arranca con ésa
rm -rf "$LAB_HOME/.tycon"
NVM22="$NVM_DIR/versions/node/v22.0.0/bin"; NVMW="$LAB/nvm-windows/v22.0.0"; mkdir -p "$NVM22" "$NVMW"
printf '#!/usr/bin/env bash\necho x >> "%s"\nexec "%s" "$@"\n' "$BASE/own-node.uses" "$(command -v node)" > "$NVM22/node"; chmod +x "$NVM22/node"
cp "$NVM22/node" "$NVMW/node.exe"

# ═══ SONDA 2 de T-2010 (rama de prueba, no se mergea): la prueba real hasta acá; ¿en qué renglón queda el respaldo? ═══════
P="$BASE/probe"; mkdir -p "$P"
W() { if command -v cygpath >/dev/null 2>&1; then cygpath -w "$1"; else printf '%s' "$1"; fi; }
one() { tr -d '\r' | sed 's/$/ ¦¦/' | tr '\n' ' '; }
# el respaldo de verdad, que anota el número de cada renglón de primer nivel y de cada programa que lanza
cat > "$P/instrument.js" <<'JS'
const fs = require('fs'), f = process.argv[2];
const lines = fs.readFileSync(f, 'utf8').split(/\r?\n/);
const out = [];
lines.forEach((l, i) => {
  if (i === 38) out.push('function T([int]$n) { [IO.File]::AppendAllText($env:PROBE_TRACE, "$n@$([int]((Get-Date) - $T0).TotalSeconds) ") }', '$T0 = Get-Date');
  if (i > 38 && (/^(\$[A-Za-z:]+ = |New-Item|if \(|foreach \(|try \{|Add-Content|exit 0)/.test(l) || /^\s+(& (git|node|pwsh|\$Better)\b|\$(There|Up|Here) = )/.test(l) || /^\s+try \{ \$v = /.test(l))) out.push(`T ${i + 1}`);
  out.push(l);
});
fs.writeFileSync(f, out.join('\n'));
JS
node "$P/instrument.js" "$HDIR/bootstrap-fallback.ps1" || echo "❌ la sonda no pudo anotar el respaldo"
cat > "$P/watch.ps1" <<'PS'
param([int]$Root)
$all = @(Get-CimInstance Win32_Process)
function Tree([int]$Id, [int]$Depth) {
  foreach ($c in @($all | Where-Object { $_.ParentProcessId -eq $Id -and $_.ProcessId -ne $Id })) {
    $cl = [string]$c.CommandLine; if ($cl.Length -gt 220) { $cl = $cl.Substring(0, 220) }
    "$('>' * $Depth)$($c.Name)#$($c.ProcessId) [$cl]"; Tree ([int]$c.ProcessId) ($Depth + 1)
  }
}
$me = $all | Where-Object ProcessId -eq $Root
"raiz=$($me.Name)#$Root"
Tree $Root 1
"esperas=" + (((Get-Process -Id $Root).Threads | Group-Object { "$($_.ThreadState)/$($_.WaitReason)" } | ForEach-Object { "$($_.Name)x$($_.Count)" }) -join ',')
"ventanas=" + ((Get-Process | Where-Object { $_.MainWindowTitle } | ForEach-Object { "$($_.ProcessName)#$($_.Id):«$($_.MainWindowTitle)»" }) -join ' + ')
"sueltos=" + (($all | Where-Object { $_.Name -match '^(OpenWith|node|git|pwsh|git-credential.*|rundll32|WerFault)' } | ForEach-Object { "$($_.Name)#$($_.ProcessId)<$($_.ParentProcessId)" }) -join ' ')
PS
NVMH="$LAB/nvm-windows"
watch_run() { # watch_run <nombre> <tope s> <pid>: espera; si no vuelve, dice en qué quedó y lo corta
  local name="$1" cap="$2" pid="$3" t0=$SECONDS state="terminó" win
  while kill -0 "$pid" 2>/dev/null; do
    if [ $((SECONDS - t0)) -ge "$cap" ]; then
      win="$(cat "/proc/$pid/winpid" 2>/dev/null)"; state="COLGADO winpid=$win $(pwsh -NoProfile -NonInteractive -File "$(W "$P/watch.ps1")" -Root "${win:-0}" </dev/null 2>&1 | one)"
      taskkill //T //F //PID "$win" >/dev/null 2>&1; kill -9 "$pid" 2>/dev/null; break
    fi
    sleep 1
  done
  wait "$pid" 2>/dev/null
  echo "SONDA2 $name :: $((SECONDS - t0)) s :: renglones: $(one < "$P/tr.txt" 2>/dev/null) :: $state :: log: $(tail -1 "$HDIR/startup.log" 2>/dev/null | cut -c1-200 | tr -d '\r')"
}
PROBE_TRACE="$(W "$P/tr.txt")"; export PROBE_TRACE
echo "❌ SONDA2"
if command -v pwsh >/dev/null 2>&1; then
  F="$HDIR/bootstrap-fallback.ps1"
  : > "$FAKE_LOG"; PATH="$LAB_BIN:$PATH" bash -c "$NEW_LINE" >/dev/null 2>&1   # la vuelta de shell que va antes
  # 1: igual que la prueba · 2: sin nvm · 3: a un archivo · 4: sin entrada
  : > "$P/tr.txt"; PATH="$LAB_BIN:$PATH" NVM_HOME="$NVMH" POWERSHELL_TELEMETRY_OPTOUT=1 POWERSHELL_UPDATECHECK=Off pwsh -NoProfile -NonInteractive -File "$F" <&0 >/dev/null 2>&1 & watch_run "igual" 45 $!
  : > "$P/tr.txt"; PATH="$LAB_BIN:$PATH" POWERSHELL_TELEMETRY_OPTOUT=1 POWERSHELL_UPDATECHECK=Off pwsh -NoProfile -NonInteractive -File "$F" <&0 >/dev/null 2>&1 & watch_run "sin-nvm" 30 $!
  : > "$P/tr.txt"; PATH="$LAB_BIN:$PATH" NVM_HOME="$NVMH" POWERSHELL_TELEMETRY_OPTOUT=1 POWERSHELL_UPDATECHECK=Off pwsh -NoProfile -NonInteractive -File "$F" <&0 >"$P/o.txt" 2>&1 & watch_run "a-archivo" 30 $!
  : > "$P/tr.txt"; PATH="$LAB_BIN:$PATH" NVM_HOME="$NVMH" POWERSHELL_TELEMETRY_OPTOUT=1 POWERSHELL_UPDATECHECK=Off pwsh -NoProfile -NonInteractive -File "$F" </dev/null >/dev/null 2>&1 & watch_run "sin-entrada" 30 $!
fi
echo "SONDA2 FIN"
exit 1
