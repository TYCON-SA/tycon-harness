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

# ═══ SONDA T-2010 (rama de prueba, no se mergea): ¿dónde se cuelga el respaldo de PowerShell? ═══════════════════════════
REAL="$(command -v node)"
harness_lab_fake_node 12.11.1
P="$BASE/probe"; mkdir -p "$P"; NVMW="$LAB/nvm-windows/v22.0.0"; mkdir -p "$NVMW"
printf '#!/usr/bin/env bash\necho x >> "%s"\nexec "%s" "$@"\n' "$BASE/own-node.uses" "$REAL" > "$NVMW/node.exe"
# el respaldo de verdad, con un renglón anotado antes y otro después de la llamada sospechosa
cat > "$P/instrument.js" <<'JS'
const fs = require('fs'), f = process.argv[2];
let t = fs.readFileSync(f, 'utf8');
const old = '    try { $v = (& $Exe --version 2>$null) } catch { return 0 }';
if (!t.includes(old)) throw new Error('no encontré el renglón');
const note = (s) => `[IO.File]::AppendAllText($env:PROBE_TRACE, "${s}; ")`;
t = t.replace(old, () => [`    $T0 = Get-Date; ${note('ANTES de $Exe')}`,
  `    try { $v = (& $Exe --version 2>$null) } catch { ${note('TIRÓ $($_.Exception.Message)')}; return 0 }`,
  `    ${note('DESPUÉS v=[$v] exit=$LASTEXITCODE ms=$([int]((Get-Date)-$T0).TotalMilliseconds)')}`].join('\n'));
fs.writeFileSync(f, t);
JS
node "$P/instrument.js" "$HDIR/bootstrap-fallback.ps1" || echo "❌ la sonda no pudo anotar el respaldo"
cat > "$P/amp.ps1" <<'PS'
param([string]$Exe, [string]$Trace)
$ErrorActionPreference = 'SilentlyContinue'
$t = Get-Date; [IO.File]::AppendAllText($Trace, 'ANTES; ')
try { $v = (& $Exe --version 2>$null) } catch { [IO.File]::AppendAllText($Trace, "TIRÓ $($_.Exception.Message) ms=$([int]((Get-Date)-$t).TotalMilliseconds); "); exit 0 }
[IO.File]::AppendAllText($Trace, "DESPUÉS v=[$v] exit=$LASTEXITCODE ms=$([int]((Get-Date)-$t).TotalMilliseconds); ")
exit 0
PS
cat > "$P/net.ps1" <<'PS'
param([string]$Exe, [string]$Trace)
$t = Get-Date; [IO.File]::AppendAllText($Trace, 'ANTES; ')
$psi = [System.Diagnostics.ProcessStartInfo]::new(); $psi.FileName = $Exe; $psi.ArgumentList.Add('--version')
$psi.UseShellExecute = $false; $psi.CreateNoWindow = $true
$psi.RedirectStandardInput = $true; $psi.RedirectStandardOutput = $true; $psi.RedirectStandardError = $true
try { $p = [System.Diagnostics.Process]::Start($psi) } catch { [IO.File]::AppendAllText($Trace, "TIRÓ $($_.Exception.Message) ms=$([int]((Get-Date)-$t).TotalMilliseconds); "); exit 0 }
$p.StandardInput.Close(); $o = $p.StandardOutput.ReadToEndAsync(); $null = $p.StandardError.ReadToEndAsync()
if (-not $p.WaitForExit(4000)) { $p.Kill($true); [IO.File]::AppendAllText($Trace, "CORTADO por el tope ms=$([int]((Get-Date)-$t).TotalMilliseconds); "); exit 0 }
$w = $o.Wait(2000)
[IO.File]::AppendAllText($Trace, "DESPUÉS leyó=$w v=[$($o.Result.Trim())] exit=$($p.ExitCode) ms=$([int]((Get-Date)-$t).TotalMilliseconds); ")
exit 0
PS
cat > "$P/driver.ps1" <<'PS'
param([string]$Dir, [string]$Fallback, [string]$Real, [string]$NvmHome, [string]$OutFile)
$lines = [System.Collections.Generic.List[string]]::new()
function Add-Out([string]$s) { $lines.Add($s); [IO.File]::WriteAllText($OutFile, ($lines -join "`n")) }
function Kids([int]$Id) { foreach ($c in @(Get-CimInstance Win32_Process -Filter "ParentProcessId=$Id")) { $c; Kids ([int]$c.ProcessId) } }
$known = @(Get-Process | ForEach-Object Id)
function Run-Case([string]$Name, [string]$File, [string[]]$More, [string]$Trace, [int]$Cap) {
  Remove-Item $Trace -Force -ErrorAction SilentlyContinue
  $t = Get-Date
  $p = Start-Process pwsh -NoNewWindow -PassThru -ArgumentList (@('-NoProfile', '-NonInteractive', '-File', "`"$File`"") + $More) -RedirectStandardOutput "$Dir\so.txt" -RedirectStandardError "$Dir\se.txt"
  $null = $p.Handle
  $done = $p.WaitForExit($Cap * 1000); $ms = [int]((Get-Date) - $t).TotalMilliseconds
  $extra = ''
  if (-not $done) {
    $kids = @(Kids $p.Id | ForEach-Object { "$($_.Name)[$($_.CommandLine)]" }) -join ' + '
    $new = @(Get-Process | Where-Object { $known -notcontains $_.Id } | ForEach-Object { "$($_.ProcessName):«$($_.MainWindowTitle)»" }) -join ' + '
    $extra = " COLGADO a los $Cap s; hijos: $kids; procesos nuevos: $new"
    & taskkill /T /F /PID $p.Id *> $null
    Get-Process OpenWith -ErrorAction SilentlyContinue | Stop-Process -Force
  }
  $tr = if (Test-Path $Trace) { [IO.File]::ReadAllText($Trace) } else { '(sin traza)' }
  Add-Out "$Name :: total=$ms ms :: $tr$extra"
}
Add-Out "pwsh $($PSVersionTable.PSVersion) interactivo=$([Environment]::UserInteractive) sesion=$((Get-Process -Id $PID).SessionId) nucleos=$([Environment]::ProcessorCount)"
$env:PROBE_TRACE = "$Dir\tr-real.txt"; $env:NVM_HOME = $NvmHome
Run-Case 'RESPALDO' $Fallback @() "$Dir\tr-real.txt" 20
$env:NVM_HOME = $null
$b = [IO.File]::ReadAllBytes($Real)
function New-Case([string]$n, [string]$leaf = 'node.exe') { New-Item -ItemType Directory -Force "$Dir\v-$n" | Out-Null; "$Dir\v-$n\$leaf" }
$cases = [ordered]@{}
$cases['guion'] = New-Case 'guion'; Copy-Item "$NvmHome\v22.0.0\node.exe" $cases['guion']
$cases['vacio'] = New-Case 'vacio'; [IO.File]::WriteAllBytes($cases['vacio'], [byte[]]::new(0))
$cases['cortado'] = New-Case 'cortado'; [IO.File]::WriteAllBytes($cases['cortado'], [byte[]]$b[0..65535])
$z = [byte[]]::new(4096); $z[0] = 77; $z[1] = 90
$cases['mz'] = New-Case 'mz'; [IO.File]::WriteAllBytes($cases['mz'], $z)
$cases['sano-copia'] = New-Case 'sano'; Copy-Item $Real $cases['sano-copia']
$cases['sano-otra-vez'] = $cases['sano-copia']
$cases['sin-extension'] = New-Case 'sinext' 'node'; Copy-Item "$NvmHome\v22.0.0\node.exe" $cases['sin-extension']
$cases['cmd'] = New-Case 'cmd' 'node.cmd'; [IO.File]::WriteAllText($cases['cmd'], "@echo v12.11.1`r`n")
$cases['cmd-que-no-termina'] = New-Case 'cmd2' 'node.cmd'; [IO.File]::WriteAllText($cases['cmd-que-no-termina'], "@ping -n 90 127.0.0.1 >nul`r`n")
foreach ($m in 'net', 'amp') {
  foreach ($k in @($cases.Keys)) {
    if ($m -eq 'amp' -and $k -eq 'cmd-que-no-termina') { continue }
    Run-Case "$m/$k" "$Dir\$m.ps1" @("`"$($cases[$k])`"", "`"$Dir\tr.txt`"") "$Dir\tr.txt" 10
  }
}
Add-Out 'FIN'
PS
W() { if command -v cygpath >/dev/null 2>&1; then cygpath -w "$1"; else printf '%s' "$1"; fi; }
if command -v pwsh >/dev/null 2>&1; then
  PATH="$LAB_BIN:$PATH" timeout 450 pwsh -NoProfile -NonInteractive -File "$(W "$P/driver.ps1")" -Dir "$(W "$P")" -Fallback "$(W "$HDIR/bootstrap-fallback.ps1")" \
    -Real "$(W "$REAL")" -NvmHome "$(W "$LAB/nvm-windows")" -OutFile "$(W "$P/out.txt")" > "$P/driver.log" 2>&1
  echo "driver rc $?" >> "$P/driver.log"
  # el gemelo de shell con los mismos archivos: ¿también se cuelga?
  for v in guion vacio cortado mz sano; do
    s0=$SECONDS; out="$(timeout 10 "$P/v-$v/node.exe" --version 2>&1)"; rc=$?; echo "sh/$v :: rc=$rc $((SECONDS - s0)) s v=[${out:0:200}]" >> "$P/sh.txt"
  done
fi
# el corredor imprime sólo los últimos 8 renglones: cada bloque va en uno
one() { tr -d '\r' | sed 's/$/ ¦¦/' | tr '\n' ' '; }
echo "❌ SONDA"
echo "SONDA-REGISTRO $(tail -c 1500 "$P/driver.log" 2>/dev/null | one)"
echo "SONDA-STARTUPLOG $(tail -2 "$HDIR/startup.log" 2>/dev/null | one)"
echo "SONDA-SH $(one < "$P/sh.txt" 2>/dev/null)"
echo "SONDA-DATOS$(one < "$P/out.txt" 2>/dev/null)"
exit 1
