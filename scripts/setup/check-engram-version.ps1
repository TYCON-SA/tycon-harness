# check-engram-version.ps1 — contraparte Windows de check-engram-version.sh
#
# Mantiene a todo el equipo en la MISMA versión de engram: la anotada en `engram-version`.
# Ver el header de la versión .sh para el porqué (las memorias se comparten por git; si
# una máquina escribe otro formato, el resto no las lee y NO da error).
#
# Atrasado: con engram-upgrade.js al lado (lo normal) NO actualiza nada: da su comando, para correrlo con las sesiones
# cerradas (respalda la base y el ejecutable, cuenta la memoria antes y después e instala el número exacto con su
# huella). Sólo sin Node o sin ese guion queda el camino de antes, que sí actualiza solo: `go install ...@vX.Y.Z`, el método
# que usa el equipo en Windows (onboarding/new-dev-harness-setup.md paso 5a) y el que
# recomienda el README oficial de engram: los binarios prebuilt no están firmados y
# Windows Defender los marca como falso positivo, así que se compila local.
#
# ✅ VENTAJA SOBRE MAC: `go install ...@v1.12.0` instala la versión EXACTA. El
# `brew upgrade` de la fórmula en Mac instala la ÚLTIMA que tenga, así que si el equipo eligiera
# a propósito una versión anterior a la última, en Mac no se le puede acertar y en
# Windows sí. Windows quedó con el camino más preciso de los dos.
#
# Precondiciones — si falla cualquiera, cae al aviso manual:
#   - `TYCON_ENGRAM_AUTO_UPGRADE` != 0 (default: ON)
#   - `go` en el PATH (es prerequisito del onboarding en Windows, paso 0)
#   - engram vive en el bin de Go (o sea, se instaló así). Si está en otro lado, se
#     instaló de otra forma y pisarlo con go install dejaría dos binarios distintos.
#
# NUNCA hace downgrade: si tu versión es más nueva que la del equipo, sólo avisa.
#
# Fail-open total. Opt-outs: TYCON_NO_ENGRAM_VERSION_CHECK=1 (todo) ·
#                            TYCON_ENGRAM_AUTO_UPGRADE=0 (deja el aviso, saca el update).
#
# Uso:
#   .\check-engram-version.ps1         # respeta el throttle
#   .\check-engram-version.ps1 -Check  # fuerza ambos avisos

param([switch]$Check)

$ErrorActionPreference = 'Continue'

if ($env:TYCON_NO_ENGRAM_VERSION_CHECK -eq '1') { exit 0 }

# PowerShell 7 es un requisito: lanzado suelto con Windows PowerShell 5.1, lo dice en una línea y sale 1
# antes de lanzar nada. El instalador ya frena antes de llegar acá; esto cubre a quien lo corre a mano. Mismo criterio y
# misma variable de prueba que install-tycon-hooks.ps1 (sólo simula una versión más vieja; el texto, sin tildes: ver allá).
$TyconPsMajor = $PSVersionTable.PSVersion.Major
if ($env:TYCON_PS_MAJOR_FOR_TEST -match '^\d+$' -and [int]$env:TYCON_PS_MAJOR_FOR_TEST -lt $TyconPsMajor) {
    $TyconPsMajor = [int]$env:TYCON_PS_MAJOR_FOR_TEST
}
if ($TyconPsMajor -lt 7) {
    if ($TyconPsMajor -ne $PSVersionTable.PSVersion.Major) {
        Write-Output ("tycon: la variable TYCON_PS_MAJOR_FOR_TEST=$($env:TYCON_PS_MAJOR_FOR_TEST) esta puesta y simula un PowerShell viejo: " +
            "NO revise la version de engram. Es una variable de prueba: sacala del entorno y volve a correrlo.")
        exit 1
    }
    Write-Output ("tycon: FALTA PowerShell 7 (pwsh): NO revise la version de engram contra la del equipo. " +
        "Este guion no corre con Windows PowerShell $TyconPsMajor. Instalar: winget install Microsoft.PowerShell")
    exit 1
}

# Sin Claude Code (TYCON_HARNESS_CLAUDE=off) nada va a la carpeta de Claude Code: el sello va a la carpeta del estado, la
# que da la regla (harness/tycon-home.js). Si no contesta, el temporal: nunca la de Claude Code.
function Get-OffStateDir {
    $lib = Join-Path (Join-Path $PSScriptRoot 'harness') 'tycon-home.js'
    if (-not (Test-Path $lib)) { return $null }
    try { $d = (& node -e 'process.stdout.write(require(process.argv[1]).stateDir())' $lib 2>$null | Out-String).Trim(); if ($LASTEXITCODE -eq 0 -and $d) { return $d } } catch { }
    return $null
}
# los sellos: con Claude Code, en su carpeta (la de tycon-home.js); sin él, en la carpeta del estado (sin ella, en el
# temporal)
function Get-ClaudeDir {
    $lib = Join-Path (Join-Path $PSScriptRoot 'harness') 'tycon-home.js'
    if (-not (Test-Path $lib)) { return $null }
    try { $d = (& node -e 'process.stdout.write(require(process.argv[1]).claudeDir())' $lib 2>$null | Out-String).Trim(); if ($LASTEXITCODE -eq 0 -and $d) { return $d } } catch { }
    return $null
}
$StampDir = Get-ClaudeDir
if (-not $StampDir) { $StampDir = Join-Path ([IO.Path]::GetTempPath()) 'tycon-sin-estado' }
if ($env:TYCON_HARNESS_CLAUDE -eq 'off') { $StampDir = Get-OffStateDir; if (-not $StampDir) { $StampDir = Join-Path ([IO.Path]::GetTempPath()) 'tycon-sin-estado' } }

function Get-Semver([string]$text) {
    if ($text -match '(\d+)\.(\d+)\.(\d+)') {
        return [version]("{0}.{1}.{2}" -f $Matches[1], $Matches[2], $Matches[3])
    }
    return $null
}

try {
    $scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
    $pinFile = Join-Path (Split-Path -Parent (Split-Path -Parent $scriptDir)) 'engram-version'

    # la alarma de una actualización que perdió memoria (la deja engram-upgrade.js): en CADA arranque hasta --restore o --acknowledge
    $tyconHomeLib = Join-Path (Join-Path $scriptDir 'harness') 'tycon-home.js'
    if (Test-Path $tyconHomeLib) {
        try {
            # sin comillas dobles dentro del node -e: pwsh 7.0 a 7.2 las pasan rotas y la alarma no saldría nunca
            $alarmDir = (& node -e 'process.stdout.write(require(process.argv[1]).stateDir())' $tyconHomeLib 2>$null | Out-String).Trim()
            $alarmFile = if ($alarmDir) { Join-Path $alarmDir 'engram-upgrade-alarm.json' } else { $null }
            if ($alarmFile -and (Test-Path $alarmFile)) {
                $alarm = Get-Content $alarmFile -Raw | ConvertFrom-Json
                Write-Host "🛑 tycon: la última actualización de engram en esta máquina PERDIÓ memoria o no pudo abrir la base:"
                Write-Host "   $($alarm.motivo)"
                Write-Host "   Para volver: $($alarm.volver)"
                Write-Host "   Si ya lo revisaste: node `"$(Join-Path $scriptDir 'engram-upgrade.js')`" --acknowledge"
            }
        } catch { }
    }

    if (-not (Test-Path $pinFile)) { exit 0 }
    if (-not (Get-Command engram -ErrorAction SilentlyContinue)) { exit 0 }

    $pin = $null
    foreach ($line in (Get-Content $pinFile)) {
        $clean = ($line -split '#', 2)[0].Trim()
        if ($clean) { $pin = Get-Semver $clean; break }
    }
    if (-not $pin) { exit 0 }

    # stdout = "engram X.Y.Z"; stderr = "Update available: A -> B"
    $localRaw = (& engram version 2>$null | Out-String)
    $upstreamRaw = (& engram version 2>&1 | Out-String)

    $local = Get-Semver $localRaw
    if (-not $local) { exit 0 }

    # cuando la versión mayor pasa de la primera, el paquete de Go la lleva en la ruta (/v2, /v3…): sin ella `go install` no la encuentra
    $goPkg = if ($pin.Major -ge 2) { "github.com/Gentleman-Programming/engram/v$($pin.Major)/cmd/engram" } else { 'github.com/Gentleman-Programming/engram/cmd/engram' }
    $cmd = "go install $goPkg@v$pin"
    $upgrader = Join-Path $scriptDir 'engram-upgrade.js'
    $hasUpgrader = (Test-Path $upgrader) -and [bool](Get-Command node -ErrorAction SilentlyContinue)
    if ($hasUpgrader) { $cmd = "node `"$upgrader`" --to $pin   (con las sesiones de Claude Code y de Codex cerradas)" }
    $needsUpgrade = $false

    # --- A · DRIFT ---
    if ($local -ne $pin) {
        if ($local -lt $pin) {
            $needsUpgrade = $true
            Write-Host "⚠ tycon: engram $local — el equipo usa la $pin (con una versión distinta podés no ver memorias que escribió el resto)."
        } else {
            Write-Host "⚠ tycon: tenés engram $local, más nueva que la del equipo ($pin). Las memorias que guardes pueden no verse en las máquinas del resto."
            Write-Host "   Si la $local anda bien, poné ese número en el archivo ``engram-version`` del arnés y commiteá: el resto recibe el aviso con el comando."
        }
    }

    # --- A2 · ALINEACIÓN AUTOMÁTICA (sólo si estás ATRASADO; nunca downgrade) ---
    if ($needsUpgrade) {
        $failedStamp = Join-Path $StampDir '.tycon-engram-upgrade-failed'
        $goBin = $null
        try { $goBin = (& go env GOPATH 2>$null | Out-String).Trim() } catch { }
        $engramPath = (Get-Command engram -ErrorAction SilentlyContinue).Source

        # Anti-loop: si ya se intentó alinear a ESTA misma versión y quedó en otra, no
        # se reintenta en cada arranque. Un intento que "anda" pero deja otra versión
        # reintentaría para siempre, compilando en cada sesión y sin llegar nunca.
        $alreadyFailed = $false
        if (Test-Path $failedStamp) {
            $alreadyFailed = ((Get-Content $failedStamp -Raw).Trim() -eq $pin.ToString())
        }

        $canAuto = ($env:TYCON_ENGRAM_AUTO_UPGRADE -ne '0') -and
                   (-not $alreadyFailed) -and
                   ($hasUpgrader -or ($goBin -and $engramPath -and
                   ($engramPath -like (Join-Path $goBin 'bin\engram*'))))

        if ($hasUpgrader) {
            # este chequeo no lanza la actualización: corre al arrancar una sesión, cuando la misma sesión levanta su
            # servidor de engram, y migrar la base en ese momento es justo lo que no se puede
            Write-Host "   Para actualizar sin perder memoria, cerrá las sesiones de Claude Code y de Codex y corré en una terminal:"
            Write-Host "       node `"$upgrader`" --to $pin"
            Write-Host "   (respalda la base, la cuenta antes y después, y con --restore vuelve atrás)"
        } elseif (-not $canAuto) {
            Write-Host "   Actualizá cuando puedas: $cmd"
            if (-not $goBin -and -not $hasUpgrader) { Write-Host "   (necesitás Go — ver onboarding/new-dev-harness-setup.md paso 0)" }
        } else {
            Write-Host "   Actualizando sola a la $pin (compila, puede tardar un poco)…"
            $ok = $false
            try {
                & go install "$goPkg@v$pin" 2>$null
                $ok = ($LASTEXITCODE -eq 0)
            } catch { $ok = $false }

            $new = Get-Semver ((& engram version 2>$null | Out-String))

            if ($ok -and $new -eq $pin) {
                Remove-Item $failedStamp -ErrorAction SilentlyContinue
                Write-Host "   ✓ Listo: engram $new"
            } else {
                try {
                    $dir = Split-Path -Parent $failedStamp
                    if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
                    Set-Content -Path $failedStamp -Value $pin.ToString() -NoNewline
                } catch { }
                if (-not $ok) {
                    Write-Host "   ⚠ No se pudo actualizar sola. Probá a mano: $cmd"
                } else {
                    Write-Host "   ⚠ Quedó en la $(if ($new) { $new } else { 'desconocida' }), no en la $pin."
                }
                Write-Host "   No lo reintento solo hasta que la versión del equipo cambie."
            }
        }
    }

    # --- B · UPSTREAM (throttled 7 días) ---
    if ($upstreamRaw -notmatch 'Update available:\s*\S+\s*->\s*(\d+\.\d+\.\d+)') { exit 0 }
    $upstream = Get-Semver $Matches[1]
    if (-not $upstream -or $upstream -le $pin) { exit 0 }

    $stamp = Join-Path $StampDir '.tycon-engram-upstream-notice'
    if (-not $Check) {
        if (Test-Path $stamp) {
            $age = (Get-Date) - (Get-Item $stamp).LastWriteTime
            if ($age.TotalDays -lt 7) { exit 0 }
        }
    }

    Write-Host "ℹ tycon: salió engram $upstream. El equipo sigue en la $pin, nadie la probó todavía."
    Write-Host "   Si la probás unos días y la memoria sigue andando, poné ese número en el archivo ``engram-version`` del arnés: el resto recibe el aviso con el comando."

    if (-not $Check) {
        try {
            $dir = Split-Path -Parent $stamp
            if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
            Set-Content -Path $stamp -Value $upstream.ToString() -NoNewline
        } catch { }
    }
} catch {
    # Fail-open: nunca romper el arranque de una sesión por un chequeo informativo.
    exit 0
}

exit 0
