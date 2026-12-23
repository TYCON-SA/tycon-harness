# check-engram-version.ps1 — contraparte Windows de check-engram-version.sh
#
# Mantiene a todo el equipo en la MISMA versión de engram: la anotada en `engram-version`.
# Ver el header de la versión .sh para el porqué (las memorias se comparten por git; si
# una máquina escribe otro formato, el resto no las lee y NO da error).
#
# Atrasado: este guion NO actualiza nada (al arrancar, la sesión ya está abriendo la base, y desde la 3.x engram la migra
# al abrirla). La actualiza sola el gancho del cierre de sesión (scripts/hooks/engram-auto-upgrade.js) cuando no queda
# ningún proceso de engram; este guion lo dice, dice qué pasó con su último intento si no pudo (y, si pudo, mientras no se
# le avisó a la persona —lo avisa scripts/hooks/engram-drift-notice.js—, o con -Check), y da
# el comando de engram-upgrade.js para hacerlo ya con las sesiones cerradas: respalda la base y el ejecutable, cuenta la
# memoria antes y después e instala el número exacto con su huella. Sin ese guion, el comando a mano: `go install
# ...@vX.Y.Z` o el archivo publicado del número que fija el arnés.
#
# NUNCA hace downgrade: si tu versión es más nueva que la del equipo, sólo avisa.
#
# Fail-open total. Opt-outs: TYCON_NO_ENGRAM_VERSION_CHECK=1 (todo) ·
#                            TYCON_ENGRAM_AUTO_UPGRADE=0 (apaga la actualización automática del cierre de sesión).
#
# Uso:
#   .\check-engram-version.ps1         # respeta el throttle
#   .\check-engram-version.ps1 -Check  # fuerza ambos avisos

param([switch]$Check)

$ErrorActionPreference = 'Continue'

if ($env:TYCON_NO_ENGRAM_VERSION_CHECK -eq '1') { exit 0 }

# 🔴 Sin consola (lanzado por un gancho o por otro programa), PowerShell escribe y lee con la página de códigos de la
# máquina: los avisos salen con las tildes y los símbolos rotos. Se fija UTF-8 para lo que sale y lo que entra, como
# install-tycon-hooks.ps1 y sync-claude-md-blocks.ps1. Si no se puede, se sigue.
try { [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); $OutputEncoding = [System.Text.UTF8Encoding]::new($false) } catch { }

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

# Con qué Node se leen la carpeta del estado y la alarma: el propio del arnés (<casa>/node/current; la casa es TYCON_HOME
# o ~/.tycon — copia de la regla de tycon-home.js#harnessNode, declarada en scripts/tests/fixtures/harness-node-copies.json)
# si está; si no, el `node` del PATH. El arranque puede no tener `node` en el PATH, y sin él la alarma no saldría nunca.
function Get-EngramNode {
    if ($env:TYCON_HARNESS_NODE -ne '0') {
        $casa = if ($env:TYCON_HOME) { $env:TYCON_HOME } else { Join-Path $HOME '.tycon' }
        if ([System.IO.Path]::IsPathRooted($casa)) {
            $cur = Join-Path (Join-Path $casa 'node') 'current'
            foreach ($bin in @((Join-Path $cur 'node.exe'), (Join-Path (Join-Path $cur 'bin') 'node'))) {
                if (Test-Path -LiteralPath $bin -PathType Leaf) { return $bin }
            }
        }
    }
    return 'node'
}
$script:EngramNode = Get-EngramNode
# el comando que se le muestra a la persona: `node` si su terminal lo tiene; si no, el del arnés por su ruta
$script:NodeCmd = if (Get-Command node -ErrorAction SilentlyContinue) { 'node' } else { "& `"$($script:EngramNode)`"" }

# Sin Claude Code (TYCON_HARNESS_CLAUDE=off) nada va a la carpeta de Claude Code: el sello va a la carpeta del estado, la
# que da la regla (harness/tycon-home.js). Si no contesta, el temporal: nunca la de Claude Code.
function Get-OffStateDir {
    $lib = Join-Path (Join-Path $PSScriptRoot 'harness') 'tycon-home.js'
    if (-not (Test-Path $lib)) { return $null }
    try { $d = (& $script:EngramNode -e 'process.stdout.write(require(process.argv[1]).stateDir())' $lib 2>$null | Out-String).Trim(); if ($LASTEXITCODE -eq 0 -and $d) { return $d } } catch { }
    return $null
}
# los sellos: con Claude Code, en su carpeta (la de tycon-home.js); sin él, en la carpeta del estado (sin ella, en el
# temporal)
function Get-ClaudeDir {
    $lib = Join-Path (Join-Path $PSScriptRoot 'harness') 'tycon-home.js'
    if (-not (Test-Path $lib)) { return $null }
    try { $d = (& $script:EngramNode -e 'process.stdout.write(require(process.argv[1]).claudeDir())' $lib 2>$null | Out-String).Trim(); if ($LASTEXITCODE -eq 0 -and $d) { return $d } } catch { }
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
            $alarmDir = (& $script:EngramNode -e 'process.stdout.write(require(process.argv[1]).stateDir())' $tyconHomeLib 2>$null | Out-String).Trim()
            $alarmFile = if ($alarmDir) { Join-Path $alarmDir 'engram-upgrade-alarm.json' } else { $null }
            # mientras la actualización automática corre (scripts/hooks/engram-auto-upgrade.js: su candado vivo y de menos de
            # una hora), engram-upgrade.js tiene puesta la alarma de «instalando» a propósito: no es una que haya que revisar,
            # y --acknowledge la sacaría de una actualización en curso. Se dice que se está actualizando, sin el 🛑 (espejo
            # del .sh)
            $enCurso = $false
            if ($alarmFile -and (Test-Path $alarmFile)) {
                try {
                    $al = Get-Content $alarmFile -Raw | ConvertFrom-Json
                    $lk = Join-Path $alarmDir 'engram-auto-upgrade.lock'
                    if ($al.fase -eq 'instalando' -and (Test-Path -LiteralPath $lk)) {
                        $lkPid = [int]((Get-Content -LiteralPath $lk -Raw).Trim())
                        $enCurso = ((Get-Date) - (Get-Item -LiteralPath $lk).LastWriteTime).TotalHours -lt 1 -and [bool](Get-Process -Id $lkPid -ErrorAction SilentlyContinue)
                    }
                } catch { }
            }
            if ($enCurso) {
                Write-Host "ℹ tycon: engram se está actualizando ahora, de fondo: si abriste esta sesión recién, la memoria puede cortarse unos minutos."
            }
            if (-not $enCurso -and $alarmFile -and (Test-Path $alarmFile)) {
                $alarm = Get-Content $alarmFile -Raw | ConvertFrom-Json
                # el comando para volver se arma con la ruta de este guion y la carpeta del respaldo: la ruta que guardó la
                # alarma puede ser la de una versión del arnés que ya no está
                $up = Join-Path $scriptDir 'engram-upgrade.js'
                $volver = if ($alarm.respaldo) { "$($script:NodeCmd) `"$up`" --restore `"$($alarm.respaldo)`"" } else { $alarm.volver }
                Write-Host "🛑 tycon: la última actualización de engram en esta máquina PERDIÓ memoria, no pudo abrir la base o no terminó:"
                Write-Host "   $($alarm.motivo)"
                if ($alarm.fase -eq 'instalando') {
                    Write-Host "   Volvé a correr el guion: $($script:NodeCmd) `"$up`" (si la ejecución se cortó antes de cambiar nada, sigue sola; si no, dice cómo volver)"
                } else {
                    Write-Host "   Para volver: $volver"
                }
                Write-Host "   Si una persona ya la revisó y no se perdió nada: $($script:NodeCmd) `"$up`" --acknowledge"
                Write-Host "   Los dos los corre la persona, en una terminal, con las sesiones de Claude Code y de Codex cerradas."
            }
            # el último intento de la actualización automática (scripts/hooks/engram-auto-upgrade.js), al lado de la
            # alarma: si pudo, se dice con lo que dijo engram-upgrade.js mientras no se le haya dicho a la persona. Se lo
            # dice scripts/hooks/engram-drift-notice.js, que llega a la conversación y anota `avisado`: esta salida, en el
            # arranque, va al registro del instalador, así que acá no se cuenta ni se escribe nada; con -Check se dice
            # siempre (espejo del .sh)
            $autoFile = if ($alarmDir) { Join-Path $alarmDir 'engram-auto-upgrade.json' } else { $null }
            if ($autoFile -and (Test-Path $autoFile)) {
                $autoText = Get-Content $autoFile -Raw
                $script:Auto = $autoText | ConvertFrom-Json
                if ($script:Auto.estado -eq 'terminado' -and $script:Auto.salida -eq 0 -and ($Check -or -not $script:Auto.avisado)) {
                    Write-Host "✓ tycon: engram se actualizó solo, de la $($script:Auto.desde) a la $($script:Auto.hasta). Lo que dijo:"
                    foreach ($l in ("$($script:Auto.resumen)" -split "`n")) { if ($l.Trim()) { Write-Host "   $($l.Trim())" } }
                }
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
    $cmd = "go install $goPkg@v$pin, o la $pin desde su archivo publicado (guía de alta, paso de engram)"
    $upgrader = Join-Path $scriptDir 'engram-upgrade.js'
    $hasUpgrader = Test-Path $upgrader

    # --- A · DRIFT ---
    if ($local -ne $pin) {
        if ($local -lt $pin) {
            Write-Host "⚠ tycon: engram $local — el arnés fija la $pin (con una versión distinta podés no ver memorias que escribió el resto)."
            # --- A2 · el aviso y el comando, nunca la actualización desde acá: al arrancar, la sesión ya está abriendo la base ---
            if ($env:TYCON_ENGRAM_AUTO_UPGRADE -eq '0') {
                Write-Host "   La actualización automática está apagada en esta máquina (TYCON_ENGRAM_AUTO_UPGRADE=0)."
            } elseif ($env:TYCON_HARNESS_CLAUDE -eq 'off') {
                # la lanza el cierre de una sesión de Claude Code: sin Claude Code no hay quien la lance
                Write-Host "   Sin Claude Code en esta máquina no se actualiza sola (la lanza el cierre de una sesión de Claude Code)."
            } elseif ($hasUpgrader) {
                Write-Host "   Se actualiza sola, de fondo, al cerrarse una sesión de Claude Code sin otra de Claude Code ni de Codex abierta (un intento por día)."
                # lo último que pasó: si está corriendo ahora (el candado de al lado, vivo y de menos de una hora), o si no
                # pudo, el intento que falló (cuándo, qué dijo, qué pasó con el servidor compartido, cuándo lo vuelve a intentar
                # y dónde está todo) o la espera que encontró procesos de engram, lo más nuevo de los dos. La espera entre
                # fallos es la del gancho (1, 2 y 4 días; con 4 fallos iguales ya no lo intenta solo).
                # ConvertFrom-Json lee las fechas ISO como fechas del sistema: se vuelven a escribir en UTC, como el .sh
                $a = $script:Auto
                $inv = [System.Globalization.CultureInfo]::InvariantCulture
                $aFecha = { param($t) if ($t -is [datetime]) { $t.ToUniversalTime() } else { try { [datetime]::Parse("$t", $inv, [System.Globalization.DateTimeStyles]::RoundtripKind).ToUniversalTime() } catch { $null } } }
                # con la cultura fija: en una con otro calendario o separador de hora, el año y el «:» saldrían distintos del .sh
                $utc = { param($t) $d = & $aFecha $t; if ($d) { $d.ToString('yyyy-MM-dd HH:mm', $inv) } else { "$t" } }
                $corriendo = $false
                if ($a -and $a.estado -eq 'corriendo') {
                    $lock = Join-Path (Split-Path -Parent $autoFile) 'engram-auto-upgrade.lock'
                    try {
                        $li = Get-Item -LiteralPath $lock -ErrorAction Stop
                        $lpid = [int]((Get-Content -LiteralPath $lock -Raw).Trim())
                        $corriendo = ((Get-Date) - $li.LastWriteTime).TotalHours -lt 1 -and [bool](Get-Process -Id $lpid -ErrorAction SilentlyContinue)
                    } catch { }
                }
                $e = if ($a) { $a.espera } else { $null }
                $esperaNueva = $e -and -not ($a.intento -and ((& $utc $a.intento) -gt (& $utc $e.fecha)))
                if ($corriendo) {
                    Write-Host "   Se está actualizando ahora, de fondo (desde el $(& $utc $a.intento) UTC): si abriste esta sesión recién, la memoria puede cortarse unos minutos."
                } elseif ($esperaNueva) {
                    Write-Host "   El cierre de sesión del $(& $utc $e.fecha) (UTC) no pudo: seguían $($e.procesos) proceso(s) de engram (de sesiones de Claude Code o de Codex abiertas, u otro uso de engram). Lo intenta de nuevo al cerrarse la última."
                    if ($e.externo) { Write-Host "     Con ENGRAM_URL o ENGRAM_SOCKET puestos, el servidor de engram no es el del plugin: mientras ande, no se actualiza sola. Usá el comando de abajo." }
                } elseif ($a -and (($a.estado -eq 'terminado' -and $a.salida -ne 0) -or $a.estado -eq 'corriendo')) {
                    # un intento que quedó «corriendo» sin candado vivo se cortó a mitad: el gancho lo cuenta como un fallo
                    if ($a.estado -eq 'corriendo') {
                        Write-Host "   El intento automático del $(& $utc $a.intento) (UTC) se cortó a mitad (se apagó la máquina o venció su tope)."
                        $n = $(if ($a.fallos) { [int]$a.fallos } else { 0 }) + 1
                    } else {
                        $ls = @(("$($a.resumen)" -split "`n") | ForEach-Object { $_.Trim() } | Where-Object { $_ })
                        $primera = if ($ls.Count) { $ls[0] } else { "salió $($a.salida)" }
                        Write-Host "   El intento automático del $(& $utc $a.intento) (UTC) no pudo: $primera"
                        foreach ($x in ($ls | Select-Object -Skip 1)) { Write-Host "     $x" }
                        if ($a.servidor) { Write-Host "   El servidor compartido de engram: $($a.servidor)." }
                        $n = if ($a.fallos) { [int]$a.fallos } else { 1 }
                    }
                    # cuándo lo vuelve a intentar, sólo si iba a la versión que se pide hoy (con otra, el gancho intenta enseguida)
                    if ("$($a.hasta)" -eq "$pin") {
                        # sin sqlite3 (el PATH de un proceso abierto antes de instalarlo) no cuenta como fallo: una hora las
                        # primeras 3 veces seguidas, después la espera de un fallo repetido (1, 2, 4 y 7 días). También el
                        # intento que anotó una versión anterior del gancho, sin formato ni causa (por su resumen)
                        $sinSqlite = "$($a.causa)" -eq 'sin-sqlite3' -or (-not $a.causa -and -not $a.formato -and $a.estado -eq 'terminado' -and "$($a.resumen)" -match 'falta sqlite3')
                        $desdeCorto = if ($sinSqlite) { & $aFecha $a.intento } else { $null }
                        $faltasSqlite = 1
                        if ("$($a.faltas)" -match '^\d+$' -and [int]"$($a.faltas)" -gt 1) { $faltasSqlite = [int]"$($a.faltas)" }
                        if ($desdeCorto) {
                            $horasSqlite = if ($faltasSqlite -le 3) { 1 } else { 24 * [math]::Min([math]::Pow(2, $faltasSqlite - 4), 7) }
                            Write-Host "   Lo vuelve a intentar al cerrarse una sesión desde el $(& $utc $desdeCorto.AddHours($horasSqlite)) (UTC): faltar sqlite3 no cuenta como fallo."
                        } elseif ($n -ge 4) {
                            Write-Host "   Falló $n veces seguidas: ya no lo intenta solo hasta que cambie la versión que fija el arnés. Hacelo con el comando de abajo."
                        } else {
                            $desde = & $aFecha $a.intento
                            if ($desde) { Write-Host "   Lo vuelve a intentar desde el $(& $utc $desde.AddDays([math]::Min([math]::Pow(2, $n - 1), 7))) (UTC)." }
                        }
                    }
                    Write-Host "   Todo lo que dijo: $($a.registro)"
                }
            }
            if ($hasUpgrader) {
                Write-Host "   Para hacerlo ya sin perder memoria, cerrá las sesiones de Claude Code y de Codex y corré en una terminal:"
                Write-Host "       $($script:NodeCmd) `"$upgrader`" --to $pin"
                Write-Host "   (respalda la base y la cuenta antes y después; si algo baja, avisa y da el comando para volver)"
                Write-Host "   Lo corre la persona, en una terminal: un agente no lo corre desde una sesión, ni con --stop-server."
            } else {
                Write-Host "   Con las sesiones cerradas y la base respaldada, actualizá a mano: $cmd"
            }
        } else {
            Write-Host "⚠ tycon: tenés engram $local, más nueva que la que fija el arnés ($pin). Las memorias que guardes pueden no verse en las máquinas del resto. No se baja sola."
            Write-Host "   Si la $local anda bien, poné ese número en el archivo ``engram-version`` del arnés y commiteá: el resto se actualiza solo."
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

    Write-Host "ℹ tycon: salió engram $upstream. El arnés sigue fijando la $($pin): nadie la probó todavía."
    Write-Host "   Si la probás unos días y la memoria sigue andando, poné ese número en el archivo ``engram-version`` del arnés: el resto se actualiza solo."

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
