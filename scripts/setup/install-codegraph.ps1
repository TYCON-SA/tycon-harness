# install-codegraph.ps1 — Windows PowerShell
#
# Instala CodeGraph (@colbymchenry/codegraph) y lo registra como MCP server
# en Claude Code para uno o varios proyectos.
#
# CodeGraph indexa el codebase (tree-sitter -> SQLite local) y expone un grafo
# de simbolos / call graph / dependencias via MCP. Reduce tokens y tool calls
# de los agentes vs. escanear archivos con grep.
#
# Uso (desde PowerShell, NO desde cmd):
#   pwsh install-codegraph.ps1                       # setup del directorio actual
#   pwsh install-codegraph.ps1 C:\ruta\al\repo       # setup de un repo especifico
#   pwsh install-codegraph.ps1 -Container C:\ruta    # contenedor con subproyectos
#   pwsh install-codegraph.ps1 -Repo C:\ruta         # forzar modo repo-suelto
#   pwsh install-codegraph.ps1 -NoAuto               # NO instalar el hook automatico
#
# Si tu execution policy lo bloquea:
#   pwsh -ExecutionPolicy Bypass -File install-codegraph.ps1   (PowerShell 7: con Windows PowerShell 5.1 sale 1 y lo dice)
#
# Ademas instala un hook SessionStart (codegraph-session-hook.ps1) que, de aca
# en adelante, auto-configura CodeGraph en cualquier OTRO repo que abras —
# corres este script UNA vez por maquina y listo. -NoAuto saltea ese hook.
#
# Por defecto autodetecta repo-suelto vs contenedor. Idempotente.
# El indice (.codegraph\) y la config MCP son machine-local: NO se commitean.
# macOS / Linux: usar install-codegraph.sh.

param(
    [Parameter(Position = 0)] [string] $Target = "",
    [switch] $Container,
    [switch] $Repo,
    [switch] $NoAuto,
    # el CLI y el hook, sin indexar ni registrar ninguna carpeta (lo usa el instalador del arnés)
    [switch] $ToolOnly
)

$ErrorActionPreference = "Stop"

# PowerShell 7 es un requisito: lanzado con Windows PowerShell 5.1, lo dice en una línea y sale 1 antes
# de escribir o lanzar nada. Mismo criterio y misma variable de prueba que install-tycon-hooks.ps1 (sólo simula una
# versión más vieja; el texto, sin tildes: ver allá).
$TyconPsMajor = $PSVersionTable.PSVersion.Major
if ($env:TYCON_PS_MAJOR_FOR_TEST -match '^\d+$' -and [int]$env:TYCON_PS_MAJOR_FOR_TEST -lt $TyconPsMajor) {
    $TyconPsMajor = [int]$env:TYCON_PS_MAJOR_FOR_TEST
}
if ($TyconPsMajor -lt 7) {
    if ($TyconPsMajor -ne $PSVersionTable.PSVersion.Major) {
        Write-Output ("tycon: la variable TYCON_PS_MAJOR_FOR_TEST=$($env:TYCON_PS_MAJOR_FOR_TEST) esta puesta y simula un PowerShell viejo: " +
            "CodeGraph NO quedo instalado. Es una variable de prueba: sacala del entorno y volve a correrlo.")
        exit 1
    }
    Write-Output ("tycon: FALTA PowerShell 7 (pwsh): CodeGraph NO quedo instalado. " +
        "Este guion no corre con Windows PowerShell $TyconPsMajor. Pasos: 1) winget install Microsoft.PowerShell  " +
        "2) cerrar y volver a abrir la terminal  3) pwsh -NoProfile -ExecutionPolicy Bypass -File `"$($MyInvocation.MyCommand.Path)`"")
    exit 1
}

$ScriptDir = $PSScriptRoot

# Version del paquete npm. "latest" o un numero fijo (ej. "0.7.9") para pinear.
$CodegraphVersion = "latest"
$Pkg = "@colbymchenry/codegraph@$CodegraphVersion"

if ([string]::IsNullOrWhiteSpace($Target)) { $Target = (Get-Location).Path }
if (-not (Test-Path -LiteralPath $Target -PathType Container)) {
    Write-Error "No existe el directorio: $Target"; exit 1
}
$Target = (Resolve-Path -LiteralPath $Target).Path

$Mode = "auto"
if ($Container) { $Mode = "container" }
if ($Repo)      { $Mode = "repo" }
if ($Container -and $Repo) { Write-Error "No uses -Container y -Repo a la vez."; exit 1 }

Write-Host "-> Instalador de CodeGraph MCP"
Write-Host "   target: $Target"
Write-Host ""

# ---- 1. dependencias ----
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Error "Node.js no esta en PATH (se requiere >= 18)."; exit 1
}
$NodeMajor = [int]((node -p "process.versions.node.split('.')[0]"))
if ($NodeMajor -lt 18) { Write-Error "Node $NodeMajor detectado; se requiere >= 18."; exit 1 }
if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
    Write-Error "npm no esta en PATH."; exit 1
}
# `claude` de consola sólo hace falta para registrar repos (abajo, fuera de -ToolOnly): la instalación del arnés llama con
# -ToolOnly, y quien usa sólo la extensión de VS Code no tiene ese `claude`; el gancho de cada repo lo registra después
if (-not $ToolOnly -and -not (Get-Command claude -ErrorAction SilentlyContinue)) {
    Write-Error "El CLI 'claude' no esta en PATH. Instala Claude Code primero."; exit 1
}

# ---- 2. instalar el CLI codegraph (global) ----
Write-Host "-> Instalando $Pkg (global)..."
npm install -g $Pkg 2>$null | Out-Null
if ($LASTEXITCODE -ne 0) {
    Write-Error "Fallo 'npm install -g $Pkg'. Revisa permisos / 'npm config get prefix'."
    exit 1
}
$CodegraphCmd = Get-Command codegraph -ErrorAction SilentlyContinue
# npm deja los programas globales en su carpeta (en Windows, %APPDATA%\npm; fuera de Windows, <prefijo>/bin). El instalador
# de Node la suma al PATH sólo del usuario que lo instaló, y una ventana abierta antes no la ve: en un usuario nuevo
# codegraph queda instalado y «no está». Se lo busca ahí y se suma esa carpeta a esta sesión. En Windows, si falta en el
# PATH del usuario, se suma también ahí (lo mismo que hace el instalador de Node), para las sesiones nuevas y su gancho.
if (-not $CodegraphCmd) {
    # node escribe en UTF-8: con la página de códigos de la consola, una carpeta con tilde o eñe se leería mal
    $prevEncoding = [Console]::OutputEncoding
    try { [Console]::OutputEncoding = [Text.Encoding]::UTF8; $npmPrefix = (& npm config get prefix 2>$null | Select-Object -Last 1 | Out-String).Trim() }
    finally { [Console]::OutputEncoding = $prevEncoding }
    $npmBin = if ($IsWindows) { $npmPrefix } else { Join-Path $npmPrefix 'bin' }
    if ($npmPrefix -and (Test-Path -LiteralPath $npmBin -PathType Container)) {
        $env:PATH = $npmBin + [IO.Path]::PathSeparator + $env:PATH
        $CodegraphCmd = Get-Command codegraph -ErrorAction SilentlyContinue
        if ($CodegraphCmd -and $IsWindows) {
            try {
                # el PATH del usuario se lee y se escribe tal cual está en el registro (con sus %VARIABLES% sin expandir y
                # como REG_EXPAND_SZ): [Environment]::SetEnvironmentVariable lo dejaría expandido y como texto fijo
                $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
                $raw = [string]$key.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
                $norm = { param($d) [Environment]::ExpandEnvironmentVariables("$d".Trim().Trim('"')).Replace('/', '\').TrimEnd('\') }
                # otro nombre que $Target: PowerShell no distingue mayúsculas, y pisaría la carpeta a indexar
                $npmBinNorm = & $norm $npmBin
                $inUserPath = @(($raw -split ';') | Where-Object { $_ -and ((& $norm $_) -ieq $npmBinNorm) }).Count -gt 0
                if (-not $inUserPath) {
                    $key.SetValue('Path', ($(if ($raw) { $raw.TrimEnd(';') + ';' } else { '' }) + $npmBin), [Microsoft.Win32.RegistryValueKind]::ExpandString)
                    $key.Close()
                    $notice = ''
                    # que las ventanas que se abran desde ahora (el Explorador, el menú Inicio) lean el PATH nuevo; si el aviso
                    # falla, el PATH ya quedó escrito: lo ven al cerrar sesión
                    try {
                        if (-not ('Tycon.EnvBroadcast' -as [type])) {
                            Add-Type -Namespace Tycon -Name EnvBroadcast -MemberDefinition '[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern System.IntPtr SendMessageTimeout(System.IntPtr hWnd, uint Msg, System.UIntPtr wParam, string lParam, uint fuFlags, uint uTimeout, out System.UIntPtr lpdwResult);'
                        }
                        $result = [UIntPtr]::Zero
                        # devuelve 0 si no llegó (vencido el plazo u otro error): eso también es un aviso que no se dio
                        if ([Tycon.EnvBroadcast]::SendMessageTimeout([IntPtr]0xffff, 0x1A, [UIntPtr]::Zero, 'Environment', 2, 5000, [ref]$result) -eq [IntPtr]::Zero) { throw 'SendMessageTimeout devolvio 0' }
                    } catch { $notice = ' (no pude avisarle a Windows: las ventanas nuevas lo ven despues de cerrar sesion)' }
                    Write-Host "   sume $npmBin (los programas globales de npm) al PATH del usuario: las ventanas abiertas antes lo ven al reabrirse.$notice"
                } else {
                    $key.Close()
                    # la carpeta ya estaba en el PATH del usuario, pero esta ventana se abrió antes: tampoco la ve hasta reabrir
                    Write-Host "   sume $npmBin (los programas globales de npm) a esta sesion: ya estaba en el PATH del usuario, y las ventanas abiertas antes lo ven al reabrirse."
                }
            } catch {
                Write-Host "   no pude sumar $npmBin al PATH del usuario ($($_.Exception.Message)): sumala a mano; codegraph quedo instalado ahi."
            }
        }
    }
}
if (-not $CodegraphCmd) { Write-Error "codegraph no quedo en PATH tras la instalacion (tampoco en la carpeta de globales de npm)."; exit 1 }
$CodegraphBin = $CodegraphCmd.Source
Write-Host "   codegraph $(codegraph --version 2>$null) -> $CodegraphBin"
Write-Host ""

# ---- helpers ----
function Test-Project {
    param([string] $Dir)
    if (Test-Path -LiteralPath (Join-Path $Dir ".git"))           { return $true }
    if (Test-Path -LiteralPath (Join-Path $Dir "package.json"))   { return $true }
    if (Test-Path -LiteralPath (Join-Path $Dir "go.mod"))         { return $true }
    if (Test-Path -LiteralPath (Join-Path $Dir "Cargo.toml"))     { return $true }
    if (Test-Path -LiteralPath (Join-Path $Dir "pom.xml"))        { return $true }
    if (Test-Path -LiteralPath (Join-Path $Dir "pyproject.toml")) { return $true }
    if (Get-ChildItem -LiteralPath $Dir -Filter "*.sln" -ErrorAction SilentlyContinue)    { return $true }
    if (Get-ChildItem -LiteralPath $Dir -Filter "*.csproj" -ErrorAction SilentlyContinue) { return $true }
    return $false
}

# ---- 3. resolver modo + lista de repos ----
$Repos = @()
$RegDir = "el repo que abras: el hook arma su indice"
if (-not $ToolOnly) {
if ($Mode -eq "auto") {
    if (Test-Project $Target) { $Mode = "repo" } else { $Mode = "container" }
    Write-Host "   modo autodetectado: $Mode"
}

$Repos = @()
if ($Mode -eq "repo") {
    if (-not (Test-Project $Target)) { Write-Host "   ! $Target no parece un proyecto; sigo igual (forzado)." }
    $Repos = @($Target)
}
else {
    foreach ($d in (Get-ChildItem -LiteralPath $Target -Directory)) {
        if ($d.Name -eq "node_modules" -or $d.Name.StartsWith(".")) { continue }
        if (Test-Project $d.FullName) { $Repos += $d.FullName }
    }
    if ($Repos.Count -eq 0) { Write-Error "No se encontraron subproyectos en $Target."; exit 1 }
    Write-Host "   subproyectos detectados: $(($Repos | ForEach-Object { Split-Path $_ -Leaf }) -join ' ')"
}
Write-Host ""

# ---- 4. indexar cada repo + gitignore ----
foreach ($repoPath in $Repos) {
    $name = Split-Path $repoPath -Leaf
    Push-Location -LiteralPath $repoPath
    try {
        if (Test-Path -LiteralPath (Join-Path $repoPath ".codegraph")) {
            Write-Host "-> [$name] re-indexando (.codegraph\ ya existe)..."
            codegraph index 2>$null | Out-Null
        }
        else {
            Write-Host "-> [$name] init + index inicial..."
            codegraph init -i 2>$null | Out-Null
        }
        if ($LASTEXITCODE -ne 0) { Write-Error "Fallo el index/init de $name."; exit 1 }
    }
    finally { Pop-Location }

    # el índice es de esta máquina: al exclude local de git, nunca al .gitignore del equipo; fuera de un repo, nada
    $ex = (& git -C $repoPath rev-parse --git-path info/exclude 2>$null)
    if ($LASTEXITCODE -ne 0 -or -not $ex) {
        Write-Host "   ! $name no es un repo de git: no anoté .codegraph/ en ningún lado"
    }
    else {
        if (-not [System.IO.Path]::IsPathRooted($ex)) { $ex = Join-Path $repoPath $ex }
        $exDir = Split-Path -Parent $ex
        if (-not (Test-Path -LiteralPath $exDir)) { New-Item -ItemType Directory -Path $exDir -Force | Out-Null }
        $exLines = if (Test-Path -LiteralPath $ex) { Get-Content -LiteralPath $ex } else { @() }
        if ($exLines -notcontains ".codegraph/") {
            Add-Content -LiteralPath $ex -Value ".codegraph/"
            Write-Host "   + .codegraph/ anotado en el exclude local de git de $name (no se sube)"
        }
    }
    $claudeMd = Join-Path $repoPath "CLAUDE.md"
    if ((Test-Path -LiteralPath $claudeMd) -and
        -not (Select-String -LiteralPath $claudeMd -Pattern "CodeGraph" -Quiet)) {
        Write-Host "   ! $name\CLAUDE.md NO tiene la seccion CodeGraph. Sin ella los agentes"
        Write-Host "     no usan codegraph por defecto. Copia el bloque de la guia codegraph-mcp.md."
    }
}
Write-Host ""

# ---- 5. registrar MCP server(s) en Claude Code ----
# 'claude mcp add' usa scope 'local' por defecto (per-proyecto, machine-only,
# guardado en ~/.claude.json). NO se pasa --scope: algunos builds del CLI lo
# rechazan, y 'local' ya es lo que queremos.
# Un repo suelto va sin '--path': el registro vale para todas sus copias de
# trabajo, y con ruta fija consultarian el indice de otra rama. Un contenedor
# lo lleva en forma larga: el '-p' corto colisiona con '-p/--print' de 'claude'.
Write-Host "-> Registrando MCP server(s) en Claude Code (scope local = solo esta maquina)..."
if ($Mode -eq "repo") {
    $repoPath = $Repos[0]
    Push-Location -LiteralPath $repoPath
    try {
        claude mcp remove codegraph 2>$null | Out-Null
        & claude mcp add codegraph -- $CodegraphBin serve --mcp | Out-Null
    }
    finally { Pop-Location }
    Write-Host "   + 'codegraph' -> $repoPath"
    $RegDir = $repoPath
}
else {
    Push-Location -LiteralPath $Target
    try {
        foreach ($repoPath in $Repos) {
            $name = (Split-Path $repoPath -Leaf).ToLower()
            $sname = "codegraph-$name"
            claude mcp remove $sname 2>$null | Out-Null
            & claude mcp add $sname -- $CodegraphBin serve --mcp --path $repoPath | Out-Null
            Write-Host "   + '$sname' -> $repoPath"
        }
    }
    finally { Pop-Location }
    $RegDir = $Target
}

# Marca de "seteado por esta tooling" -> el hook SessionStart sale por fast path.
foreach ($repoPath in $Repos) {
    $cg = Join-Path $repoPath ".codegraph"
    if (Test-Path -LiteralPath $cg) {
        New-Item -ItemType File -Path (Join-Path $cg ".tycon-setup-done") -Force | Out-Null
    }
}
Write-Host ""
}   # -ToolOnly: sin repos que indexar ni registrar

# ---- 6. instalar el hook SessionStart (auto-setup de futuros repos) ----
if (-not $NoAuto) {
    $HookScript = Join-Path (Join-Path (Split-Path -Parent $ScriptDir) 'hooks') "codegraph-session-hook.ps1"
    $Settings = Join-Path $HOME ".claude\settings.json"
    if (-not (Test-Path -LiteralPath $HookScript)) {
        Write-Warning "No encuentro scripts\hooks\codegraph-session-hook.ps1; omito el hook."
    }
    else {
        $claudeDir = Split-Path -Parent $Settings   # la carpeta de settings.json
        if (-not (Test-Path -LiteralPath $claudeDir)) { New-Item -ItemType Directory -Path $claudeDir | Out-Null }
        if (Test-Path -LiteralPath $Settings) { Copy-Item -LiteralPath $Settings -Destination "$Settings.bak-codegraph" -Force }

        $HookCmd = "pwsh -NoProfile -File `"$HookScript`""
        try {
            if (Test-Path -LiteralPath $Settings) {
                $data = Get-Content -LiteralPath $Settings -Raw | ConvertFrom-Json -AsHashtable
            }
            else { $data = @{} }
            if ($null -eq $data) { $data = @{} }
            if (-not $data.ContainsKey("hooks"))               { $data["hooks"] = @{} }
            if (-not $data["hooks"].ContainsKey("SessionStart")) { $data["hooks"]["SessionStart"] = @() }

            $already = $false
            foreach ($group in $data["hooks"]["SessionStart"]) {
                if ($group -is [hashtable] -and $group.ContainsKey("hooks")) {
                    foreach ($h in $group["hooks"]) {
                        if ("$($h["command"])" -match "codegraph-session-hook") { $already = $true }
                    }
                }
            }
            if ($already) {
                Write-Host "-> Hook SessionStart ya estaba instalado (ok)"
            }
            else {
                $data["hooks"]["SessionStart"] += @{
                    hooks = @( @{ type = "command"; command = $HookCmd; async = $true } )
                }
                ($data | ConvertTo-Json -Depth 100) | Set-Content -LiteralPath $Settings -Encoding UTF8
                Write-Host "-> Hook SessionStart instalado en $Settings"
            }
        }
        catch {
            Write-Warning "No pude editar $Settings ($_). Agregalo a mano — ver guia codegraph-mcp.md."
        }
    }
    Write-Host ""
}
else {
    # -NoAuto saca el gancho de arranque si estaba; el resto de settings.json queda igual
    $Settings = Join-Path $HOME ".claude\settings.json"
    if (Test-Path -LiteralPath $Settings) {
        try {
            $data = Get-Content -LiteralPath $Settings -Raw | ConvertFrom-Json -AsHashtable
            if ($data -is [hashtable] -and $data.ContainsKey("hooks") -and $data["hooks"] -is [hashtable] -and $data["hooks"].ContainsKey("SessionStart")) {
                $removed = $false
                $kept = @()
                foreach ($group in @($data["hooks"]["SessionStart"])) {
                    if ($group -is [hashtable] -and $group.ContainsKey("hooks")) {
                        $rest = @($group["hooks"] | Where-Object { -not ("$($_["command"])" -match "codegraph-session-hook") })
                        if ($rest.Count -ne @($group["hooks"]).Count) {
                            $removed = $true
                            if ($rest.Count -gt 0) { $group["hooks"] = $rest; $kept += $group }
                            continue
                        }
                    }
                    $kept += $group
                }
                if ($removed) {
                    $data["hooks"]["SessionStart"] = $kept
                    ($data | ConvertTo-Json -Depth 100) | Set-Content -LiteralPath $Settings -Encoding UTF8
                    Write-Host "-> saqué el modo automático (el gancho de arranque de CodeGraph) de $Settings"
                }
            }
        }
        catch {
            Write-Warning "No pude editar $Settings para sacar el modo automático ($_)."
        }
    }
}

Write-Host "OK: CodeGraph instalado."
Write-Host ""
Write-Host "Para usarlo: reiniciá Claude Code en el repo ($RegDir) y, cuando lo pida, aprobá el servidor 'codegraph'."
Write-Host "Se verifica con /mcp dentro de Claude Code (tiene que figurar 'connected')."
if (-not $NoAuto) {
    Write-Host ""
    Write-Host "Modo automático prendido: al abrir una sesión en un repo, lo indexa y lo registra en esta máquina (el índice queda"
    Write-Host "en .codegraph\, anotado en el exclude local de git); no corre en cada mensaje ni deja archivos para subir."
    Write-Host "Para sacarlo: pwsh -File `"$ScriptDir\install-codegraph.ps1`" -ToolOnly -NoAuto"
    Write-Host "Los contenedores con subproyectos (-Container) no los maneja: para esos, este script una vez."
}
else {
    Write-Host ""
    Write-Host "Modo manual (-NoAuto): solo se configuró el target. Para otros repos,"
    Write-Host "volvé a correr este script apuntando a cada uno."
}
