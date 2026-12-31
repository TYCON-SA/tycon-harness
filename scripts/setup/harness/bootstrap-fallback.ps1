# bootstrap-fallback.ps1 — el RESPALDO en PowerShell del arranque del arnés, gemelo de
# bootstrap-fallback.sh. Vive en la carpeta harness\ del estado, fuera del árbol; la línea de arranque lo corre
# cuando bootstrap.js no sale 0 (harness.js roto, enlace colgado, árbol ausente, node por debajo del piso, startup fallido).
#
# Hace lo de siempre: `git pull --ff-only --autostash --quiet` en el enlace del arnés y en las skills instaladas (si
# existen) y después el aplicador (install-tycon-hooks.ps1). Si el enlace no resuelve, usa el árbol que dice el estado.
# Silencioso; una línea en startup.log y, si hay node, el aviso en `notice` del estado. Sale 0 siempre, salvo con un
# PowerShell más viejo que 7: ahí UNA línea y sale 1, antes de escribir nada.

# PowerShell 7 es un requisito: con Windows PowerShell 5.1 lo dice y no escribe nada (ni el log). Misma guarda
# y misma variable de prueba que install-tycon-hooks.ps1 (sólo simula una versión más vieja; el texto, sin tildes: allá
# está el porqué).
$TyconPsMajor = $PSVersionTable.PSVersion.Major
if ($env:TYCON_PS_MAJOR_FOR_TEST -match '^\d+$' -and [int]$env:TYCON_PS_MAJOR_FOR_TEST -lt $TyconPsMajor) {
    $TyconPsMajor = [int]$env:TYCON_PS_MAJOR_FOR_TEST
}
if ($TyconPsMajor -lt 7) {
    if ($TyconPsMajor -ne $PSVersionTable.PSVersion.Major) {
        Write-Output ("tycon: la variable TYCON_PS_MAJOR_FOR_TEST=$($env:TYCON_PS_MAJOR_FOR_TEST) esta puesta y simula un PowerShell viejo: " +
            "el respaldo del arranque NO corrio. Es una variable de prueba: sacala del entorno y volve a correrlo.")
        exit 1
    }
    Write-Output ("tycon: FALTA PowerShell 7 (pwsh): el respaldo del arranque NO corrio (no actualizo el arnes ni aplico los controles). " +
        "Este guion no corre con Windows PowerShell $TyconPsMajor. Instalar: winget install Microsoft.PowerShell")
    exit 1
}

# La carpeta de usuario: copia exacta de la función de install-tycon-hooks.ps1 (allá está el porqué).
# Leer HOME primero fallaría: en Windows, con Git Bash, HOME no es la carpeta que usan harness.js y bootstrap.js.
# Lo mismo que os.homedir() de Node: en Windows USERPROFILE si esta puesta y, si no, la carpeta del perfil; en Linux y
# Mac HOME y, si no, la del perfil. -Platform es para las pruebas.
function Get-TyconHome([string]$Platform = [Environment]::OSVersion.Platform) {
    if ($Platform -eq 'Win32NT') { $h = $env:USERPROFILE } else { $h = $env:HOME }
    if (-not $h) { $h = [Environment]::GetFolderPath('UserProfile') }
    return $h
}

$ErrorActionPreference = 'SilentlyContinue'
# git nunca pregunta nada desde acá: ni la terminal ni el gestor de credenciales (un login invisible dejaría al arranque
# esperando hasta el tope del hook)
$env:GIT_TERMINAL_PROMPT = '0'
$env:GCM_INTERACTIVE = 'never'
$H = Get-TyconHome
# dónde vive el estado (gemelo del .sh): una máquina sin Claude Code vive entera en la casa propia
# del arnés (~/.tycon, o TYCON_HOME) y su estado es <casa>\state. La regla de tycon-home.js, escrita acá: si esa carpeta
# existe, es ésa; si no, la de siempre.
$Own = if ($env:TYCON_HOME) { $env:TYCON_HOME } else { Join-Path $H '.tycon' }
# Las rutas de la carpeta de Claude Code (el estado de siempre, las skills instaladas, el lugar y su nombre viejo) las
# escribe el instalador al lado de este archivo, en places.json, con lo que da tycon-home.js en esta máquina
# (copyBootstrap de harness.js). Sin ese archivo —la primera sesión después de una actualización que copió esta copia con
# el código de antes— se deducen de dónde vive este archivo: <estado>\harness\bootstrap-fallback.ps1. Gemelo del .sh.
$Places = $null
$PlacesFile = Join-Path $PSScriptRoot 'places.json'
if (Test-Path $PlacesFile -PathType Leaf) { try { $Places = Get-Content -Raw -Path $PlacesFile | ConvertFrom-Json } catch { $Places = $null } }
# un places.json de otra casa no manda: su estado tiene que ser la carpeta de arriba de este archivo
if ($Places) {
    try {
        $placesState = (Resolve-Path -LiteralPath ([string]$Places.state_dir) -ErrorAction Stop).Path.TrimEnd('\', '/')
        $hereState = (Resolve-Path -LiteralPath (Split-Path -Parent $PSScriptRoot) -ErrorAction Stop).Path.TrimEnd('\', '/')
        if ($placesState -ne $hereState) { $Places = $null }
    } catch { $Places = $null }
}
function Get-TyconPlace([string]$Key) {
    if ($Places -and $Places.$Key -and [System.IO.Path]::IsPathRooted([string]$Places.$Key)) { return [string]$Places.$Key }
    return ''
}
# sin el archivo: la carpeta de Claude Code es la de arriba del estado de siempre, si este archivo vive ahí
# (<carpeta de Claude Code>\.tycon-pipeline\harness\)
$CDir = Get-TyconPlace 'claude_dir'
if (-not $CDir -and $PSScriptRoot -and ((Split-Path -Leaf $PSScriptRoot) -eq 'harness') -and ((Split-Path -Leaf (Split-Path -Parent $PSScriptRoot)) -eq '.tycon-pipeline')) {
    $CDir = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
}
$LegacyPipe = Get-TyconPlace 'legacy_state_dir'
if (-not $LegacyPipe -and $CDir) { $LegacyPipe = Join-Path $CDir '.tycon-pipeline' }
$Pipe = $LegacyPipe
if (Test-Path (Join-Path $Own 'state') -PathType Container) { $Pipe = Join-Path $Own 'state' }
if (-not $Pipe) { Write-Output "bootstrap-fallback.ps1: no se donde esta el estado (sin places.json al lado y fuera de <estado>\harness: $PSScriptRoot)"; exit 0 }
$HDir = Join-Path $Pipe 'harness'
$Log = Join-Path $HDir 'startup.log'
$State = Join-Path $Pipe 'harness-state.json'
# los dos nombres del lugar del arnés: primero el lugar, después el viejo; primero los del archivo y después bajo HOME y
# bajo USERPROFILE si difieren, con el nombre de la carpeta de Claude Code. Escritos acá: esta copia fija no carga nada
# del árbol (copia declarada en scripts/tests/fixtures/harness-place-names.json)
$Link = Get-TyconPlace 'place'
if (-not $Link -and $CDir) { $Link = Join-Path $CDir 'tycon-harness' }
$LinkTree = ''
foreach ($cand in @((Get-TyconPlace 'place'), (Get-TyconPlace 'legacy_place'))) {
    if (-not $cand -or $LinkTree) { continue }
    if (Test-Path (Join-Path $cand 'scripts\install-tycon-hooks.ps1')) { $LinkTree = $cand }
}
$CName = if ($CDir) { Split-Path -Leaf $CDir } else { '' }
# las dos carpetas salen de Get-TyconHome: la de Linux/Mac es HOME y la de Windows, USERPROFILE
foreach ($b in @($H, (Get-TyconHome 'Unix'), (Get-TyconHome 'Win32NT'))) {
    if (-not $b -or -not $CName -or $LinkTree) { continue }
    foreach ($n in @('tycon-harness', 'tycon-claude-guides')) {
        $cand = Join-Path (Join-Path $b $CName) $n
        if (-not $LinkTree -and (Test-Path (Join-Path $cand 'scripts\install-tycon-hooks.ps1'))) { $LinkTree = $cand }
    }
}
$Skills = Get-TyconPlace 'skills_dir'
if (-not $Skills -and $CDir) { $Skills = Join-Path $CDir 'agent-skills' }
New-Item -ItemType Directory -Force -Path $HDir | Out-Null
if ((Test-Path $Log) -and ((Get-Item $Log).Length -gt 1048576)) { Move-Item -Force $Log "$Log.1" }

# ── qué programa corre el respaldo ──
# El primero del PATH con ese nombre que el sistema puede correr, con su ruta entera, o ''. PowerShell también encuentra un
# archivo sin extensión (el guion de shell que un paquete deja al lado del .cmd): Windows no lo corre, abre la ventana
# «¿Con qué aplicación…?» y la llamada puede quedar esperando a que alguien la cierre. En el arranque no hay nadie que
# la vea. Por eso node, git y pwsh se corren siempre por lo que devuelve esta función, nunca por el nombre pelado.
function Find-Program([string]$Name) {
    $Found = @(Get-Command $Name -All -CommandType Application -ErrorAction SilentlyContinue | ForEach-Object { [string]$_.Source })
    if ($IsWindows) { $Found = @($Found | Where-Object { $_ -match '\.(exe|com|cmd|bat)$' }) }
    if ($Found.Count) { return $Found[0] }
    return ''
}
# La versión que contesta ese node (`v22.1.0`), o '' si no es un node que ande: no es un programa, falla, contesta otra
# cosa o no contesta en el tope. Se lanza sin la consola de Windows, que es la que abre ventanas. Un node sano contesta en
# menos de un segundo; el tope de 30 s deja lugar a un equipo cargado o a un antivirus que lo revisa la primera vez.
function Get-NodeVersion([string]$Exe) {
    if (-not $Exe) { return '' }
    $P = $null
    try {
        $Start = [System.Diagnostics.ProcessStartInfo]::new($Exe)
        $Start.ArgumentList.Add('--version')
        $Start.UseShellExecute = $false
        $Start.CreateNoWindow = $true
        $Start.RedirectStandardInput = $true
        $Start.RedirectStandardOutput = $true
        $Start.RedirectStandardError = $true
        $P = [System.Diagnostics.Process]::Start($Start)
        $P.StandardInput.Close()
        $Said = $P.StandardOutput.ReadToEndAsync()
        $null = $P.StandardError.ReadToEndAsync()
        if (-not $P.WaitForExit(30000)) { try { $P.Kill($true) } catch {}; return '' }
        if ($P.ExitCode -eq 0 -and $Said.Wait(5000) -and $Said.Result.Trim() -match '^v\d+\.\S+$') { return $Matches[0] }
    } catch { return '' } finally { if ($P) { $P.Dispose() } }
    return ''
}
function Get-Major([string]$Version) { if ($Version -match '^v(\d+)\.') { return [int]$Matches[1] }; return 0 }
$GitExe = Find-Program 'git'
$NodeExe = Find-Program 'node'
$PathNodeV = Get-NodeVersion $NodeExe
# un node que no contesta es como si no estuviera: nada de lo que sigue lo corre. El registro dice cuál de las dos es: a quien
# tiene un node que no contesta, «ausente» lo mandaría a instalar otro
$NoNode = if ($NodeExe) { 'no contesta' } else { 'ausente' }
$PathSays = if ($PathNodeV) { "el node del PATH ($PathNodeV) está debajo del piso" } elseif ($NodeExe) { "el node del PATH ($NodeExe) no contesta" } else { 'no hay un node en el PATH' }
$NodeFix = if ($NodeExe -and -not $PathNodeV) { 'revisá ese node, que `node --version` conteste' } else { 'instalá Node 22 o más (con nvm: nvm install 22 y nvm use 22)' }
if (-not $PathNodeV) { $NodeExe = '' }

# ── el node del PATH por debajo del piso de bootstrap.js (20; un nvm con una versión vieja por defecto), gemelo del .sh ──
# bootstrap.js no llegó a correr harness.js. Antes del respaldo, el mismo arranque con un Node de 22 o más (el piso para
# instalar): el propio del arnés (<casa>\node\current, la regla de tycon-home.js → harnessNode, escrita acá) o uno de nvm
# (nvm-windows: NVM_HOME\v<versión>\node.exe). Si sale 0, la sesión arrancó como siempre y el respaldo no hace nada más.
# Sin ninguno, la línea dice qué instalar.
$NodeHint = ''
if ((Get-Major $PathNodeV) -lt 20) {
    $Cands = @((Join-Path $Own 'node\current\node.exe'), (Join-Path $Own 'node/current/bin/node'))
    if ($env:NVM_HOME -and (Test-Path $env:NVM_HOME)) { $Cands += @(Get-ChildItem -LiteralPath $env:NVM_HOME -Directory -Filter 'v*' -ErrorAction SilentlyContinue | ForEach-Object { Join-Path $_.FullName 'node.exe' }) }
    $Better = ''; $BetterV = ''
    foreach ($c in $Cands) {
        if ($Better -or -not (Test-Path -LiteralPath $c -PathType Leaf)) { continue }
        $v = Get-NodeVersion $c
        if ((Get-Major $v) -ge 22) { $Better = $c; $BetterV = $v }
    }
    if ($Better) {
        & $Better (Join-Path $PSScriptRoot 'bootstrap.js')
        $Rc = $LASTEXITCODE
        if ($Rc -eq 0) {
            $Stamp = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
            Add-Content -Path $Log -Value "$Stamp fallback: ${PathSays}: el arranque corrió con $Better ($BetterV)"
            exit 0
        }
        $NodeHint = "$PathSays y bootstrap.js con $Better salió $Rc; "
    } else {
        $NodeHint = "$PathSays y no encontré otro: $NodeFix; "
    }
}

# ── la versión BAJADA, gemelo del .sh: sin git y sin Node en este camino ─────────
# Si el estado dice `kind: release`, el árbol es ~/.tycon/harness (o TYCON_HOME\harness) y no hay pull: un cambio de
# versión cortado a mitad se repara desde su diario (swap.json), y si harness.js no arranca y hay una versión anterior
# (previous\), se vuelve a ella (la rota queda apartada en trash\) y se corre su aplicador; sin previous\, el aviso.
# (`$Own`, la casa propia, se definió arriba.)
$Release = $false
if ((Test-Path $State) -and ((Get-Content $State -Raw) -match '"kind"\s*:\s*"release"')) { $Release = $true }
$Repaired = ''

# ¿El candado del arnés lo tiene un proceso vivo? Entonces hay un cambio de versión EN CURSO y los diarios son suyos: el
# respaldo no los repara (T-1557; la misma regla que T-1535 pone en bootstrap.js y en el .sh). La de bootstrap.js →
# acquireLock, escrita acá, sin la del reinicio de la máquina (ese caso deja la reparación al arranque siguiente): el dueño de esta máquina vivo, por 2 h como mucho; uno de otra máquina o ilegible, por 10 minutos. El que murió
# deja el candado huérfano, y el arranque siguiente repara
function Test-LockLive {
    $Ld = Join-Path $HDir 'harness.lock'
    if (-not (Test-Path -LiteralPath $Ld -PathType Container)) { return $false }
    try { $Age = ((Get-Date) - (Get-Item -LiteralPath $Ld -Force).LastWriteTime).TotalMinutes } catch { return $false }
    $Lines = @(); try { $Lines = @(Get-Content -LiteralPath (Join-Path $Ld 'pid') -ErrorAction Stop) } catch {}
    $LPid = if ($Lines.Count -ge 1) { ([string]$Lines[0]).Trim() } else { '' }
    $LHost = if ($Lines.Count -ge 2) { ([string]$Lines[1]).Trim() } else { '' }
    if ($LPid -match '^\d+$' -and (-not $LHost -or $LHost -eq [Environment]::MachineName -or $LHost -eq [System.Net.Dns]::GetHostName())) {
        return ($Age -lt 120 -and [bool](Get-Process -Id ([int]$LPid) -ErrorAction SilentlyContinue))
    }
    return ($Age -lt 10)
}
$LockLive = Test-LockLive
$LockMsg = 'no reparé: hay un cambio de versión en curso (harness.lock tomado); si se cortó, lo repara el arranque siguiente'

# ── la forma con ENLACES: en Windows `harness` y `previous` son uniones a `versions\<v>\`. Su diario es
# link-swap.json; un corte vuelve las dos uniones a donde estaban (la regla de release.js → repairLinks). Una unión se
# quita con [IO.Directory]::Delete sin recursión: nunca se borra a través de ella. Ninguna carpeta se mueve.
function Test-Link([string]$P) { try { $i = Get-Item -LiteralPath $P -Force -ErrorAction Stop; return [bool]($i.Attributes -band [IO.FileAttributes]::ReparsePoint) } catch { return $false } }
function Get-LinkTarget([string]$P) { try { $t = (Get-Item -LiteralPath $P -Force -ErrorAction Stop).Target; if ($t -is [array]) { $t = $t[0] }; return ([string]$t) -replace '^\\\\\?\\', '' } catch { return '' } }
function Remove-Link([string]$P) { if (Test-Link $P) { [System.IO.Directory]::Delete($P, $false) } }
# La unión se crea con Node, como todas las operaciones de enlace del arnés (en Windows el shell no las hace igual):
# sin un node que conteste no se toca ningún enlace.
function New-Junction([string]$P, [string]$Target) {
    if (-not $NodeExe) { throw 'no hay un node que conteste en el PATH' }
    & $NodeExe -e "require('fs').symlinkSync(process.argv[2], process.argv[1], 'junction')" $P $Target
    if ($LASTEXITCODE -ne 0) { throw "node no pudo crear la unión $P → $Target" }
}
# (si crear la nueva falla después de quitar la vieja, se recrea la vieja: nunca queda el nombre sin enlace callado)
function Set-Link([string]$P, [string]$Target) {
    # antes de quitar el enlace de hoy: sin node no se podría crear el nuevo ni recrear el viejo
    if (-not $NodeExe) { throw "no pude apuntar $P a ${Target}: no hay un node que conteste en el PATH" }
    $Before = Get-LinkTarget $P
    Remove-Link $P
    try { New-Junction $P $Target }
    catch {
        if ($Before -and -not (Test-Path $P)) { try { New-Junction $P $Before } catch { throw "no pude apuntar $P a $Target y quedó sin enlace (antes iba a $Before): $($_.Exception.Message)" } }
        throw
    }
}
$LinkJournal = Join-Path $Own 'link-swap.json'
if ((Test-Path $LinkJournal) -and $LockLive) { $Repaired = $LockMsg }
elseif (Test-Path $LinkJournal) {
    try { $LJ = Get-Content $LinkJournal -Raw | ConvertFrom-Json } catch { $LJ = $null }
    $OwnHarness = Join-Path $Own 'harness'; $OwnPrevious = Join-Path $Own 'previous'
    $Versions = [System.IO.Path]::GetFullPath((Join-Path $Own 'versions'))
    # lo que el diario nombra tiene que estar en versions\ (un hijo directo), y los nombres sólo pueden ser los dos del
    # arnés: un diario ajeno no hace apuntar ni crear nada fuera de ~/.tycon (revisor de seguridad; gemelo de release.js)
    function In-Versions([string]$P) { if (-not $P) { return $false }; try { return ([System.IO.Path]::GetDirectoryName([System.IO.Path]::GetFullPath($P)) -eq $Versions) } catch { return $false } }
    function Is-OwnName([string]$P) { if (-not $P) { return $false }; try { $f = [System.IO.Path]::GetFullPath($P); return ($f -eq [System.IO.Path]::GetFullPath($OwnHarness) -or $f -eq [System.IO.Path]::GetFullPath($OwnPrevious)) } catch { return $false } }
    try {
        if (-not $LJ) { $Repaired = "el diario $LinkJournal no se puede leer: lo dejo para que alguien lo mire" }
        elseif ([string]$LJ.kind -eq 'convert') {
            $moves = @($LJ.moves | Where-Object { $_ })
            if (@($moves | Where-Object { -not (Is-OwnName ([string]$_.name)) -or -not (In-Versions ([string]$_.dest)) }).Count) { $Repaired = "el diario $LinkJournal nombra rutas que no son del arnés: lo dejo para que alguien lo mire"; $LJ = $null }
            else {
                foreach ($m in $moves) { if (-not (Test-Path $m.name) -and (Test-Path $m.dest)) { Set-Link ([string]$m.name) ([string]$m.dest) } }
                $Repaired = if (Test-Path $OwnHarness) { 'completó la conversión a la forma con enlaces' } else { "la conversión quedó a medias y $OwnHarness no está: volvé a instalar con harness.js install --version latest" }
            }
        } elseif (@(@($LJ.harness_was, $LJ.previous_was, $LJ.dest) | Where-Object { $_ -and -not (In-Versions ([string]$_)) }).Count) {
            $Repaired = "el diario $LinkJournal nombra rutas fuera de $Versions`: lo dejo para que alguien lo mire"; $LJ = $null
        } else {
            if (-not $LJ.harness_was -and $LJ.dest -and (Test-Path $LJ.dest)) { Set-Link $OwnHarness ([string]$LJ.dest) }
            elseif ($LJ.harness_was -and (Test-Path $LJ.harness_was)) { if ((Get-LinkTarget $OwnHarness) -ne [string]$LJ.harness_was) { Set-Link $OwnHarness ([string]$LJ.harness_was) } }
            if ($LJ.previous_was -and (Test-Path $LJ.previous_was)) { if ((Get-LinkTarget $OwnPrevious) -ne [string]$LJ.previous_was) { Set-Link $OwnPrevious ([string]$LJ.previous_was) } }
            else { Remove-Link $OwnPrevious }
            foreach ($t in @(Get-ChildItem -LiteralPath $Own -Force -ErrorAction SilentlyContinue | Where-Object { $_.Name -like 'harness.tycon-new-*' -or $_.Name -like 'previous.tycon-new-*' })) { Remove-Link $t.FullName }
            # lo que dice es lo que quedó, no lo que se intentó (revisor de fallos silenciosos)
            $Now = Get-LinkTarget $OwnHarness
            $Repaired = if ($Now) { "el cambio de versión quedó a medias («$([string]$LJ.stage)»): harness volvió a $Now" } else { "el cambio de versión quedó a medias («$([string]$LJ.stage)») y no pude volver harness a ninguna versión: volvé a instalar con harness.js install --version latest" }
        }
        if ($LJ -and (Test-Path $OwnHarness)) { Remove-Item $LinkJournal -Force -ErrorAction SilentlyContinue }
    } catch { $Repaired = "no pude reparar el cambio de enlaces ($($_.Exception.Message)); queda para el próximo arranque" }
}

$Journal = Join-Path $Own 'swap.json'
if ((Test-Path $Journal) -and $LockLive) { $Repaired = $LockMsg }
elseif (Test-Path $Journal) {
    try { $J = Get-Content $Journal -Raw | ConvertFrom-Json } catch { $J = $null }
    $OwnHarness = Join-Path $Own 'harness'; $OwnPrevious = Join-Path $Own 'previous'
    $stage = if ($J) { [string]$J.stage } else { '' }
    # cada mv se comprueba: «completó» sólo si movió de verdad (un archivo tomado lo hace fallar; el aviso no puede mentir)
    function Move-Checked([string]$From, [string]$To, [string]$Done) {
        try { Move-Item $From $To -ErrorAction Stop; return $Done } catch { return "no pude mover $From → $To ($($_.Exception.Message)); queda para el próximo arranque" }
    }
    switch ($stage) {
        { $_ -in 'harness-out', 'start', 'previous-cleared' } {
            if (-not (Test-Path $OwnHarness) -and $J.incoming -and (Test-Path $J.incoming)) { $Repaired = Move-Checked $J.incoming $OwnHarness 'completó el cambio (incoming → harness)' }
            elseif (-not (Test-Path $OwnHarness) -and (Test-Path $OwnPrevious)) { $Repaired = Move-Checked $OwnPrevious $OwnHarness 'deshizo el cambio (previous → harness)' }
            else { $Repaired = 'harness/ ya estaba' }
        }
        { $_ -in 'back-start', 'back-harness-out' } {
            if (-not (Test-Path $OwnHarness) -and (Test-Path $OwnPrevious)) {
                $Repaired = Move-Checked $OwnPrevious $OwnHarness 'completó la vuelta atrás (previous → harness)'
                if ((Test-Path $OwnHarness) -and $J.why -eq 'rollback' -and $J.aside -and (Test-Path $J.aside) -and -not (Test-Path $OwnPrevious)) { Move-Item $J.aside $OwnPrevious -ErrorAction SilentlyContinue }
            }
            elseif (-not (Test-Path $OwnHarness) -and $J.aside -and (Test-Path $J.aside)) { $Repaired = Move-Checked $J.aside $OwnHarness 'recuperó la versión activa' }
            else { $Repaired = 'harness/ ya estaba' }
        }
        'back-previous-in' {
            if (-not (Test-Path $OwnPrevious) -and $J.aside -and (Test-Path $J.aside)) { $Repaired = Move-Checked $J.aside $OwnPrevious 'la deshecha quedó como previous/' } else { $Repaired = 'la vuelta atrás ya estaba completa' }
        }
        default { $Repaired = "diario en «$stage» sin nada a medias" }
    }
    if (Test-Path $OwnHarness) { Remove-Item $Journal -Force -ErrorAction SilentlyContinue }
}

# el árbol: el enlace si resuelve; si no, el `tree` del estado
$Tree = ''
$Why = ''
if ($Release) {
    $Tree = Join-Path $Own 'harness'
    $HarnessJs = Join-Path $Tree 'scripts\setup\harness.js'
    $HasNode = [bool]$NodeExe
    $Broken = -not (Test-Path $HarnessJs)
    if (-not $Broken -and $HasNode) { & $NodeExe --check $HarnessJs *> $null; if ($LASTEXITCODE -ne 0) { $Broken = $true } }
    if (-not $HasNode) {
        # sin node no se sabe si harness.js arranca (bootstrap.js no corrió por eso): no se vuelve a ninguna versión
        $Why = 'node no está en el PATH, o no contesta: no puedo saber si harness.js arranca; no vuelvo a ninguna versión; '
    } elseif ($Broken -and $LockLive -and -not (Test-Path $Tree)) {
        $Why = 'harness/ no está porque hay un cambio de versión en curso: no toco nada; '
    } elseif ($Broken) {
        $OwnPrevious = Join-Path $Own 'previous'
        $Gone = -not (Test-Path $Tree)
        if (((Test-Link $Tree) -or $Gone) -and (Test-Link $OwnPrevious) -and (Test-Path $OwnPrevious)) {
            # la forma con enlaces (8.33): harness pasa a apuntar a la anterior; la rota queda sin enlace, para la limpieza
            $Prev = Get-LinkTarget $OwnPrevious; $Rota = Get-LinkTarget $Tree
            try { Set-Link $Tree $Prev; Remove-Link $OwnPrevious; $Why = "harness.js no arrancaba: volví a la versión anterior (el enlace harness → $Prev; la rota, $Rota, queda para la limpieza); " }
            catch { $Why = "harness.js no arranca y no pude apuntar harness a la versión anterior ($($_.Exception.Message)); " }
        } elseif ((Test-Link $Tree) -and (Test-Path $OwnPrevious)) {
            # la conversión a medias: harness ya es una unión y previous sigue siendo una carpeta tomada. Mover la unión
            # y después no poder mover previous dejaría la máquina sin harness: acá no se mueve nada
            $Why = "harness.js no arranca y la versión anterior ($OwnPrevious) todavía es una carpeta en uso: cerrá las otras sesiones de Claude Code y de Codex y VS Code (si sigue, reiniciá) y corré node <copia>\scripts\setup\harness.js install --version latest; "
        } elseif (Test-Path $OwnPrevious) {
            New-Item -ItemType Directory -Force -Path (Join-Path $Own 'trash') | Out-Null
            $Aside = Join-Path (Join-Path $Own 'trash') ("failed-" + (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss'))
            try { if (-not $Gone) { Move-Item $Tree $Aside -ErrorAction Stop }; Move-Item $OwnPrevious $Tree -ErrorAction Stop; $Why = "harness.js no arrancaba: volví a la versión anterior (previous → harness; la rota en $Aside); " }
            catch { $Why = 'harness.js no arranca y no pude volver a previous/; ' }
        } else {
            $Why = 'harness.js no arranca y no hay versión anterior: volvé a instalar con node <copia>\scripts\setup\harness.js install --version latest; '
        }
        if ($Gone -and (Test-Path (Join-Path $Tree 'scripts'))) { $Back = $Tree; $Why = 'el arnés no estaba en el disco: volví a la versión anterior (previous → harness); ' }
    }
    if ($Repaired) { $Why += "reparación desde el diario: $Repaired; " }
} elseif ($LinkTree) {
    $Tree = $LinkTree
} else {
    $Why = "el enlace $Link no resuelve; "
    if (Test-Path $State) {
        try { $t = (Get-Content $State -Raw | ConvertFrom-Json).tree } catch { $t = '' }
        if ($t -and (Test-Path (Join-Path $t 'scripts\install-tycon-hooks.ps1'))) { $Tree = $t }
    }
}

# en modo developer el árbol es el clon propio del dev: el respaldo NO toca su git, sólo corre el aplicador (gemelo del .sh)
$Mode = ''
if (Test-Path $State) { try { $Mode = (Get-Content $State -Raw | ConvertFrom-Json).mode } catch { $Mode = '' } }

$NodeV = $PathNodeV
$Pulled = ''
if ($Mode -eq 'developer') { $Pulled = ' ninguno (modo desarrollador: el git del clon es del dev)' }

# La guarda, gemela de la del .sh: el clon del que salen las skills (las skills instaladas, $Skills: el clon
# viejo, re-apuntado o no, o el único árbol) NUNCA avanza a una punta que no trae skills/tycon-pipeline (`main` devuelto a
# un árbol anterior a la unión de los dos repos). Se mira ANTES del pull: se trae sin mover y se mira el árbol de lo
# traído. Si no las trae no se mueve NINGUNO de los dos clones; el aplicador corre igual, con lo que hay.
#
# «No pude mirar» no es «no las trae», como en el .sh:
# `git cat-file -e <commit>:skills/tycon-pipeline` contesta lo mismo si el árbol no trae la carpeta que si git no pudo
# leerlo. Con el árbol de HEAD sin leer, el respaldo haría el pull —a una punta sin skills—; con el de lo traído sin leer,
# frenaría diciendo «no trae las skills», que no sería cierto. Tres respuestas: `git ls-tree -d --name-only` sale 0 y nombra
# la carpeta (yes) · sale 0 y no la nombra (no) · no sale 0 (unknown). Con «unknown» tampoco se mueve ningún clon, y la
# línea dice qué no se pudo leer. Un clon sin rama de la que traer (rev-parse sale 1) no tiene a dónde avanzar.
# Casos: scripts/tests/harness-bootstrap.test.sh (T35), con pwsh.
function Get-SkillsAt([string]$Rev) {
    $names = @(& $GitExe -C $Skills ls-tree -d --name-only "${Rev}^{tree}" -- 'skills/tycon-pipeline' 2>$null)
    if ($LASTEXITCODE -ne 0) { return 'unknown' }
    if ($names -contains 'skills/tycon-pipeline') { return 'yes' }
    return 'no'
}
$Guard = $false
if ($Release) { $Pulled = ' ninguno (versión bajada: sin git)' }
if ($GitExe -and ($Mode -ne 'developer') -and (-not $Release) -and $Skills -and (Test-Path $Skills)) {
    & $GitExe -C $Skills rev-parse --git-dir *> $null
    if ($LASTEXITCODE -eq 0) {
        $Here = Get-SkillsAt 'HEAD'
        if ($Here -eq 'unknown') {
            $Guard = $true; $Pulled = " ninguno (no pude mirar si de $Skills salen las skills: git no leyó el árbol de HEAD; no se aplica)"
        } elseif ($Here -eq 'yes') {
            & $GitExe -C $Skills fetch --quiet *> $null
            $Up = (& $GitExe -C $Skills rev-parse --verify -q '@{upstream}^{commit}' 2>$null)
            $UpRc = $LASTEXITCODE
            if (($UpRc -eq 0) -and $Up) {
                $There = Get-SkillsAt "$Up"
                if ($There -eq 'no') { $Guard = $true; $Pulled = ' ninguno (la versión nueva no trae las skills: no se aplica)' }
                elseif ($There -eq 'unknown') { $Guard = $true; $Pulled = " ninguno (no pude mirar si la versión nueva trae las skills: git no leyó el árbol de $Up en $Skills; no se aplica)" }
            } elseif ($UpRc -ne 1) {
                # 1 = no hay rama de la que traer (o HEAD suelto); otra salida es git que no pudo contestar
                $Guard = $true; $Pulled = " ninguno (no pude mirar a qué versión avanzaría ${Skills}: git rev-parse salió $UpRc; no se aplica)"
            }
        }
    }
}

foreach ($d in @($Tree, $Skills)) {
    if ($Mode -eq 'developer') { break }
    if ($Release) { break }
    if ($Guard) { break }
    if (-not $GitExe) { break }
    if (-not $d -or -not (Test-Path $d)) { continue }
    & $GitExe -C $d rev-parse --git-dir *> $null
    if ($LASTEXITCODE -ne 0) { continue }
    & $GitExe -C $d pull --ff-only --autostash --quiet *> $null
    $name = Split-Path -Leaf $d
    if ($LASTEXITCODE -eq 0) { $Pulled += " ${name}:ok" } else { $Pulled += " ${name}:no" }
}
$Applier = 'sin aplicador (árbol no encontrado)'
# el aplicador es el enchufe de Claude Code (gemelo del .sh): si el estado dice qué herramientas
# enchufa la máquina y Claude Code no está entre ellas, no corre. Sin `tools` en el estado, como siempre.
$NoClaude = $false
if (Test-Path $State) {
    try {
        $st = Get-Content $State -Raw | ConvertFrom-Json
        if ($null -ne $st.tools -and (@($st.tools) -notcontains 'claude')) { $NoClaude = $true }
    } catch { $NoClaude = $false }
}
if ($Tree) {
    if ($NoClaude) { $Applier = 'aplicador no corrido (esta máquina no enchufa a Claude Code)' }
    elseif ($env:TYCON_NO_AUTOINSTALL -eq '1') { $Applier = 'aplicador no corrido (TYCON_NO_AUTOINSTALL=1)' }
    elseif (-not ($PwshExe = Find-Program 'pwsh')) { $Applier = 'aplicador no corrido (pwsh no está en el PATH)' }
    else {
        & $PwshExe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Tree 'scripts\install-tycon-hooks.ps1') *> $null
        if ($LASTEXITCODE -eq 0) { $Applier = 'aplicador ok' } else { $Applier = "aplicador salió $LASTEXITCODE" }
    }
}
if (-not $NodeV) { $NodeV = $NoNode }
if (-not $Pulled) { $Pulled = ' ninguno' }
$Line = "respaldo en shell: bootstrap.js no arrancó harness.js (${NodeHint}${Why}node $NodeV); pull:$Pulled; $Applier"
$Stamp = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
Add-Content -Path $Log -Value "$Stamp fallback: $Line"

# el aviso en el estado, para que el hook síncrono se lo diga a la persona
if ((Test-Path $State) -and $NodeExe) {
    $js = 'const fs=require("fs"),f=process.argv[1],text=process.argv[2];try{const s=JSON.parse(fs.readFileSync(f,"utf8"));if(!s||typeof s!=="object")process.exit(0);s.notice=text+" — mirá "+process.argv[3]+" y corré harness.js doctor";if(process.argv[4])try{const m=JSON.parse(fs.readFileSync(process.argv[4]+"/.tycon-release.json","utf8")),r=s.sources.find((x)=>x&&x.kind==="release");if(m.commit&&m.version&&r&&s.version){Object.assign(r,{ref:m.ref||r.ref,commit:m.commit,tree:m.tree,version:m.version});s.version.number=m.version}}catch(e){}const tmp=f+"."+process.pid+".tmp";fs.writeFileSync(tmp,JSON.stringify(s,null,2)+"\n");fs.renameSync(tmp,f);}catch(e){}'
    & $NodeExe -e $js $State $Line $Log "$Back" *> $null
}
# el árbol sigue sin estar y nadie lo está cambiando: el aviso del estado lo da un gancho que vive en él (gemelo del .sh)
if (-not $LockLive -and -not ($Tree -and (Test-Path (Join-Path $Tree 'scripts')))) { Write-Output '{"systemMessage":"El arn\u00e9s no est\u00e1 en el disco: sus frenos no corren. Reinstalalo en una terminal: npx @tyconsa/harness@latest"}' }
exit 0
