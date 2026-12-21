'use strict';
/**
 * owner-window.js — las firmas del dueño se dan en la ventana de permiso de la herramienta.
 *
 * Dos lados de un mismo módulo:
 *
 *   El freno (`decidir`, y `gate` por consola): ante un comando que pide una firma del catálogo (signatures.js), niega
 *   o pide la ventana («ask»). Para una firma `guion` escribe antes un registro del pedido; una firma `freno` (un escape)
 *   pide la ventana sin registro, porque el «Sí» corre el comando y no hay guion que lo consuma.
 *
 *   El guion (`verificar`, `exigir`, y `verify` por consola): el guion de la firma comprueba en el árbol de procesos que
 *   lo lanzó la consola de la herramienta con el comando exacto de un registro vigente, y lo consume una sola vez. Sin
 *   eso no firma: la persona lo firma en su terminal (`porTerminal`).
 *
 * Donde la ventana no llega (una pestaña sin permisos, una sesión de fondo), la firma la da la persona sin terminal: un
 * click suyo en el cuadro de opciones o un «aprobado» escrito, que anota un gancho (owner-approvals.js). Sirve para una
 * sola firma, sin vencimiento, dado en la sesión que firma o en la coordinadora confirmada. Lo irreversible
 * (`TERMINAL_SIEMPRE`) sigue en la terminal.
 *
 * El registro vive en `owner-window/`, dentro de la carpeta del estado de la casa de la cuenta, un archivo por (firma, sesión
 * destino, sesión del pedido). La casa sale de real-home.js: `HOME`, `USERPROFILE` y `TYCON_HOME` no la cambian.
 *
 * Las firmas sobre un archivo (`marker.js sign-file <firma> <archivo>`, FIRMAS_DE_ARCHIVO de signatures.js) son un
 * guion más; con la firma dada, el guion deja una constancia en `owner-window/files/` (`firmarArchivo`) que el Edit o
 * Write siguiente de esa sesión sobre ese archivo consume (`consumirArchivo`), una sola vez.
 *
 * La envoltura de la consola es la medida en la Mac (`zsh -c source <foto del ambiente> … && eval '<comando>' <
 * /dev/null && pwd -P >| /tmp/claude-…-cwd`), o la de una sesión cuya foto no se sacó (`zsh -c -l setopt … && eval
 * '<comando>' …`, medida con zsh; la de bash con `shopt` es un supuesto). Una que no coincide, un árbol que no se lee o una herramienta lanzada por
 * otra herramienta o por su consola se niegan: lo indecidible se firma en la terminal. Lo que no ve: una herramienta
 * abierta por el agente dentro de `tmux`, cuyo servidor no tiene padre (límite declarado en la guía).
 *
 * En Windows firman sólo el click y el «aprobado», y sólo por la consola Bash, con la forma medida en una máquina
 * (`desenvolverWindows`, `consolaDeWindows`). La ventana de permiso no firma: su pedido queda escrito antes de que la
 * persona conteste, y en Windows un programa puede declarar cualquier padre al crear un proceso, así que podría imitar la
 * consola con la ventana abierta. Con el click, el pedido se escribe después de que la persona aprobó ese comando exacto.
 * La consola PowerShell no firma: su línea no dice qué comando corre. La cadena medida llega de la consola a un programa
 * de node; con un guion de bash en el medio se corta, así que el cambio de controles entra en Windows por su entrada de
 * node (`ENTRADA_DE_CONTROL`), y en Mac y Linux por su guion de bash.
 *
 * El árbol, el evento, la casa y la hora se pasan como parámetros en las pruebas; nada se finge por el ambiente.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const { SIGNATURES, FIRMAS_DE_ARCHIVO, ONLY_IN_TERMINAL, SOBRE_CUPO, CI_ROJO, LOST_RUN_PARTICION, DELEGABLE_EXCEPTIONS, DELEGADAS_POR_DEFECTO, PARA_OTRA_SESION_SIN_DELEGAR, firmaDelPedidoAdhoc } = require('./signatures.js');
const { approverOf } = require('./approver.js');
const { casaDeLaCuenta } = require('./real-home.js');

const LIB = path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib');
const markerCommand = () => require(path.join(LIB, 'marker-command.js'));
const stateDir = (casa) => require(path.join(LIB, 'state-dir.js')).stateDir(casa);
// quién firma, la suspensión, la delegación y la firma de trámite se le preguntan al lugar único (rule-places.json)
const WS = () => require('./who-signs.js');

// lo que el dueño aprueba no vence por tiempo: un plazo sólo hacía perder clicks. Cada pedido y cada constancia valen
// una sola vez, para el comando exacto que se aprobó. VENCE_MIN es el de las constancias de la terminal (owner-approvals.js)
const VENCE_MIN = 30;
const SESION = /^[\w-]+$/;
// el nombre con que los guiones dicen «sin variable de sesión»: no es una sesión a la que pedirle una firma
const SIN_SESION = '_nosession';
// los modos de permiso de la herramienta en los que un pedido de la ventana le llega a una persona
const MODOS_QUE_PREGUNTAN = new Set(['default', 'acceptEdits', 'plan']);
const NO_ES_SESION = '«_nosession» es el nombre de «sin sesión», no una sesión: la firma se pide para la sesión destino por su id';
const VARIABLES_DE_SESION = /(^|[^\w])(CLAUDE_CODE_SESSION_ID|TYCON_SESSION_ID|CODEX_SESSION_ID)(?![\w])/;
// los guiones de las firmas `guion`, por su nombre de archivo
const GUION_DE_CONTROL = 'run-base-controls.sh';
// la entrada de node de ese guion: corre su mismo programa. En Windows la firma del cambio de controles entra por acá
const ENTRADA_DE_CONTROL = 'run-base-controls-window.js';
const GUIONES = new Set(['marker.js', 'pipeline.js', 'e2e-setup.js', GUION_DE_CONTROL, ENTRADA_DE_CONTROL, 'delegated-signing.js']);
const NODES = new Set(['node', 'nodejs']);
// los procesos de Bash entre el guion y la herramienta en Windows: los de `Git\\usr\\bin` y, arriba, a lo sumo el de
// `Git\\bin`. Cuántos depende de la versión de la herramienta (2.1.317: el de `bin` y dos de `usr\\bin`; la extensión
// 2.1.337 lanza `usr\\bin\\bash.exe` directo), así que no se fija la cuenta, sólo un tope para no subir sin fin
const TOPE_DE_NIVELES_DE_LA_CONSOLA = 6;
// lo que anota la aprobación en Windows; un pedido sin esto sería de la ventana de permiso
const VIAS_DE_WINDOWS = new Set(['click', 'mensaje', 'automatica']);
// las vías que escribe el freno en el registro (sin vía: la ventana); las tres sin persona pasan siempre por el control
// previo del guion (`antes`), y una firma sin él no sale por ellas. `automatica`: la firma de trámite, que da el arnés
// (automatic-signing.js)
const VIAS_DEL_REGISTRO = new Set(['click', 'mensaje', 'avisado', 'delegacion', 'automatica']);
const SIN_PERSONA = new Set(['avisado', 'delegacion', 'automatica']);
// las reglas con nombre de la ventana y la tabla de las formas de la consola (owner-window-rules.js)
const R = require('./owner-window-rules.js');
const { SIN_GIT_BASH } = R;
// lo que dice el guion cuando la consola que lo lanzó tiene una forma que la tabla no tiene, en la Mac y en Windows
const CONSOLA_CON_OTRA_FORMA = 'la herramienta cambió la forma de su consola y el arnés no la reconoce';
const buscarGitBash = () => require('./git-bash.js').findGitBash({ platform: 'win32' });
const SHS = new Set(['bash', 'sh']);
// las consolas que corren el texto de `-c` como un comando (`grep -c '…'` cuenta renglones: no corre nada)
const CONSOLAS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh', 'pwsh', 'powershell', 'pwsh.exe', 'powershell.exe', 'bash.exe']);
// los consumos de las firmas sobre un archivo que dejó pendientes el despachador (dispatch.js)
const CONSUMOS = Symbol.for('tycon.consumos-diferidos');
const REFIRMA = 'refresh-after-main';
const CONTROL = 'control-change';
const DESIGNACION = 'designation-confirm';

const firmaDe = (id) => SIGNATURES.find((s) => s.id === id) || null;
const base = (w) => String(w || '').split(/[\\/]/).pop().toLowerCase();
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const una = (s, n = 300) => { const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n)}…` : t; };
const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const sinComillas = (w) => String(w == null ? '' : w).replace(/['"]/g, '');
/** ¿La palabra nombra la entrada de node del guion de los controles? */
const esEntradaDeControl = (w) => base(sinComillas(w)) === ENTRADA_DE_CONTROL;
/** ¿La palabra nombra el guion de los controles, por bash o por su entrada de node? */
const esGuionDeControl = (w) => base(sinComillas(w)) === GUION_DE_CONTROL || esEntradaDeControl(w);

/** La carpeta del registro de la ventana en esa casa. */
function carpeta(casa) { return path.join(stateDir(casa), 'owner-window'); }

// --- el árbol de procesos ------------------------------------------------------------------------------------------

/**
 * Los procesos de la máquina como `{ pid, ppid, inicio, comando, ejecutable? }`, o null si no se pueden leer (Windows
 * siempre). `ps` corre con un idioma fijo: la fecha en inglés (la que se lee acá) y los acentos tal cual (sin UTF-8,
 * el `ps` de la Mac los escribe en otra notación y el comando ya no es el que se pidió). El ejecutable sale de otra
 * lectura porque su ruta puede tener espacios; sin ella, se lee de la línea.
 */
function leerArbol({ spawnSync = require('child_process').spawnSync, plataforma = process.platform } = {}) {
  if (plataforma === 'win32') return null;
  const o = { encoding: 'utf8', timeout: 5000, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, LC_ALL: 'C.UTF-8' } };
  let r;
  try { r = spawnSync('ps', ['-A', '-ww', '-o', 'pid=,ppid=,lstart=,command='], { windowsHide: true, ...o }); } catch (_) { return null; }
  if (!r || r.error || r.status !== 0 || !r.stdout) return null;
  const ejecutables = new Map();
  try {
    const c = spawnSync('ps', ['-A', '-ww', '-o', 'pid=,comm='], { windowsHide: true, ...o });
    if (c && !c.error && c.status === 0 && c.stdout) {
      for (const l of c.stdout.split('\n')) { const m = /^\s*(\d+)\s(.+)$/.exec(l); if (m) ejecutables.set(Number(m[1]), m[2].trim()); }
    }
  } catch (_) { /* sin la segunda lectura, el ejecutable se lee de la línea */ }
  const fuera = [];
  for (const l of r.stdout.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+\s+\S+\s+\d+\s+\d+:\d+:\d+\s+\d+)\s+(.*)$/.exec(l);
    if (m) fuera.push({ pid: Number(m[1]), ppid: Number(m[2]), inicio: m[3].replace(/\s+/g, ' '), comando: m[4], ...(ejecutables.has(Number(m[1])) ? { ejecutable: ejecutables.get(Number(m[1])) } : {}) });
  }
  return fuera.length ? fuera : null;
}

// Windows da la hora de inicio con siete decimales y en UTC (`ToString('o')`): como texto, se ordena como hora
const CONSULTA_WINDOWS = "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-CimInstance Win32_Process | Select-Object "
  + "@{n='pid';e={$_.ProcessId}},@{n='ppid';e={$_.ParentProcessId}},@{n='inicio';e={if($_.CreationDate){$_.CreationDate.ToUniversalTime().ToString('o')}}},"
  + "@{n='ejecutable';e={$_.ExecutablePath}},@{n='comando';e={$_.CommandLine}} | ConvertTo-Json -Compress";

/**
 * Los procesos de Windows como los da `leerArbol`, o null si no se pueden leer. PowerShell sale de su ruta fija, sin
 * `PSModulePath` (un PowerShell 7 lo deja apuntando a sus módulos, y decide de dónde se carga la consulta) ni las variables
 * con las que .NET carga otro código en el proceso.
 * Tarda de 0,7 a 2,2 s (medido), así que se lee sólo al pedir una firma o al anotar una aprobación.
 *
 * Es otra lectura que `leerArbol` porque en Windows la cadena termina en padres que ya murieron, y la emergencia exige
 * que llegue hasta el sistema: con esta lectura nunca llegaría.
 */
function leerArbolWindows({ spawnSync = require('child_process').spawnSync, consulta = CONSULTA_WINDOWS, etapa = 'leyendo la lista de procesos de Windows (con PowerShell)', timeout = 15000 } = {}) {
  require('./owner-approvals.js').anotarEtapa(etapa);
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(PSModulePath$|COR_|CORECLR_|COMPLUS_|DOTNET_)/i.test(k)) delete env[k];
  let r;
  try {
    r = spawnSync('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', consulta],
      { encoding: 'utf8', windowsHide: true, timeout, maxBuffer: 64 * 1024 * 1024, env });
  } catch (_) { return null; }
  if (!r || r.error || r.status !== 0 || !r.stdout) return null;
  let lista;
  try { lista = JSON.parse(String(r.stdout).replace(/^\uFEFF/, '')); } catch (_) { return null; }
  const fuera = (Array.isArray(lista) ? lista : [lista]).filter((p) => p && Number.isInteger(p.pid) && Number.isInteger(p.ppid))
    .map((p) => ({ pid: p.pid, ppid: p.ppid, inicio: String(p.inicio || ''), comando: String(p.comando || ''), ...(p.ejecutable ? { ejecutable: String(p.ejecutable) } : {}) }));
  return fuera.length ? conPadresValidos(fuera) : null;
}

// Lo cercano a un proceso, por consultas chicas en lugar de la lista entera: su cadena de padres, de a uno
// (`Get-CimInstance … -Filter "ProcessId=<n>"`); con `hijos`, los hijos de cada uno de esos padres; con `herramientas`,
// los procesos que pueden ser la herramienta (claude.exe y node.exe). Los mismos campos que la lista entera. La cadena
// termina donde no hay padre, en un número que ya vio (Windows reusa números y arma ciclos) o en un padre que arrancó
// después que su hijo (no es su padre: la regla de `conPadresValidos`). Falla entera (sale distinto de 0) si una
// consulta falla o si la cadena no termina en 64 niveles: una lectura a medias diría «el padre murió» donde no se pudo
// leer. El número entra a la consulta sólo si es un entero
const consultaCercana = (pid, { hijos = false, herramientas = false } = {}) => "[Console]::OutputEncoding=[Text.Encoding]::UTF8; $ErrorActionPreference='Stop'; "
  + "function F($x){ [pscustomobject]@{pid=[int]$x.ProcessId;ppid=[int]$x.ParentProcessId;inicio=$(if($x.CreationDate){$x.CreationDate.ToUniversalTime().ToString('o')});ejecutable=$x.ExecutablePath;comando=$x.CommandLine} }; "
  + "$vistos=@{}; $cadena=@(); $p=" + pid + "; $fin=$false; "
  + "$hijo=$null; for($k=0; $k -lt 64; $k++){ if($vistos.ContainsKey([int]$p)){ $fin=$true; break }; $x=@(Get-CimInstance Win32_Process -Filter \"ProcessId=$p\"); if($x.Count -eq 0){ $fin=$true; break }; "
  + "if($hijo -and $hijo.CreationDate -and $x[0].CreationDate -and $x[0].CreationDate -gt $hijo.CreationDate){ $fin=$true; break }; "
  + "$vistos[[int]$x[0].ProcessId]=F $x[0]; $cadena+=[int]$x[0].ProcessId; $hijo=$x[0]; if($x[0].ParentProcessId -eq 0 -or $x[0].ParentProcessId -eq $p){ $fin=$true; break }; $p=$x[0].ParentProcessId }; "
  + "if(-not $fin){ exit 3 }; "
  + (hijos ? "foreach($a in $cadena){ foreach($h in @(Get-CimInstance Win32_Process -Filter \"ParentProcessId=$a\")){ $vistos[[int]$h.ProcessId]=F $h } }; " : '')
  + (herramientas ? "foreach($h in @(Get-CimInstance Win32_Process -Filter \"Name='claude.exe' OR Name='node.exe'\")){ $vistos[[int]$h.ProcessId]=F $h }; " : '')
  + "ConvertTo-Json -Compress -Depth 2 -InputObject @($vistos.Values)";

/**
 * Lo cercano al proceso `pid` en Windows (`consultaCercana`), como lo da `leerArbolWindows`, o null si no se puede leer.
 * Alcanza para quien mira sólo eso: quién lanzó un gancho, el freno (la herramienta arriba y sus consolas de fondo), el
 * guion de una firma (su consola) y la búsqueda del click (los procesos de la herramienta). Es mucho más liviana que la
 * lista entera: con 4 procesadores, la entera tardó 25 s sola y 47 s con cuatro a la vez; los padres, 4 s y 6 s.
 */
function leerCercanosWindows({ pid = process.pid, hijos = false, herramientas = false, spawnSync, timeout = 15000 } = {}) {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  return leerArbolWindows({ spawnSync, consulta: consultaCercana(pid, { hijos, herramientas }), etapa: 'leyendo los procesos cercanos en Windows (con PowerShell)', timeout });
}

/** Los padres del proceso `pid` en Windows, él incluido (`leerCercanosWindows` sin más). */
function leerAncestrosWindows({ pid = process.pid, spawnSync, timeout = 15000 } = {}) {
  return leerCercanosWindows({ pid, spawnSync, timeout });
}

/** Los padres de `pid` de la plataforma, con padres válidos; fuera de Windows, la lista entera (`ps` es rápido). */
function ancestrosDeLaPlataforma(pid, plataforma = process.platform, { leer = leerAncestrosWindows } = {}) {
  if (plataforma !== 'win32') return arbolDeLaPlataforma(undefined, plataforma);
  const a = leer({ pid });
  return a && conPadresValidos(a);
}

/**
 * Windows reusa los números de proceso y no borra el padre de un hijo cuyo padre murió: un proceso que arrancó después
 * que su hijo no es su padre, sólo tiene el número de aquél. Ese hijo queda sin padre. Sin la hora de los dos, no se sabe.
 */
function conPadresValidos(arbol) {
  const m = new Map(arbol.map((p) => [p.pid, p]));
  return arbol.map((p) => {
    const padre = m.get(p.ppid);
    return !padre || (padre.inicio && p.inicio && padre.inicio <= p.inicio) ? p : { ...p, ppid: null };
  });
}

/** El árbol que se pasó, o el de la máquina si falta; en Windows, sin los padres que no lo son. */
function arbolDeLaPlataforma(arbol, plataforma = process.platform, cercanos = null) {
  if (plataforma !== 'win32') return arbol === undefined ? leerArbol({ plataforma }) : arbol;
  // en Windows, quien dice qué mira (`cercanos`: { pid, hijos, herramientas }) lee sólo eso; la lista entera tarda
  const a = arbol !== undefined ? arbol : cercanos && Number.isInteger(cercanos.pid) ? leerCercanosWindows(cercanos) : leerArbolWindows();
  return a && conPadresValidos(a);
}

/**
 * ¿Es el proceso de la herramienta? `claude` (o `node <…>/claude`, el lanzador del paquete), con minúscula: la app de
 * escritorio, `Claude`, no lo es. El ejecutable puede venir aparte (una ruta con espacios, la de la copia de escritorio).
 */
// El binario de una versión de Claude Code (`~/.local/share/claude/versions/2.1.337`): un nombre que es sólo un número de
// versión, dentro de una carpeta `versions` de claude. Desde 2.1.337 la sesión de fondo corre directo desde ese binario
// (lanzada con --session-id), en vez de la sesión de reserva renombrada `claude bg-spare`; `ps` da su ruta como el
// ejecutable. Un número de versión fuera de esa carpeta no es la herramienta.
const BINARIO_DE_VERSION = /(^|[\\/])claude[\\/]versions[\\/]v?\d+(\.\d+){1,3}([-+][\w.-]*)?(\.exe)?$/i;

/** El nombre de un proceso para un mensaje: el de su programa, sin la ruta ni los argumentos. */
function nombreDelProceso(p) {
  const e = String((p && (p.ejecutable || String(p.comando || '').trim().split(/\s+/)[0])) || '?');
  return una(e.split(/[\\/]/).pop(), 40) || '?';
}

function esHerramienta(p) {
  const linea = String((p && p.comando) || '').trim();
  const exe = p && p.ejecutable ? String(p.ejecutable) : '';
  if (BINARIO_DE_VERSION.test(exe) || BINARIO_DE_VERSION.test(linea.split(/\s+/)[0] || '')) return true;
  // la sesión de fondo (`claude --bg`) corre en un proceso que se renombra `claude bg-spare`: su ejecutable ya no se
  // llama `claude`, y la consola de sus comandos cuelga de él
  if (/^claude(\.exe)?\s+bg-spare(\s|$)/.test(linea) || /^claude(\.exe)?\s+bg-spare$/.test(exe)) return true;
  const w = linea.split(/\s+/);
  let nombre = w[0];
  let resto = w.slice(1);
  if (exe && linea.startsWith(exe)) { nombre = exe; resto = linea.slice(exe.length).trim().split(/\s+/); } else if (exe) nombre = exe;
  const crudo = (x) => String(x || '').split(/[\\/]/).pop();
  if (/^claude(\.exe)?$/.test(crudo(nombre))) return true;
  return (NODES.has(base(nombre)) || base(nombre) === 'bun') && (/^claude(\.exe)?$/.test(crudo(resto[0])) || /claude-code[\\/]cli\.(m?js)$/.test(resto[0] || ''));
}

/**
 * La primera palabra después del programa, si el programa es `claude` (con su ruta, `.exe` o entre comillas); null si
 * no. Sólo esa: un argumento posterior que diga `claude --bg-pty-host` no vuelve anfitrión a una herramienta.
 */
function primeraDeClaude(p) {
  const linea = String((p && p.comando) || '').trim();
  // el ejecutable sólo ayuda si es el de claude: uno renombrado (`claude bg-pty-host`) se lee por palabras
  const esClaude = (x) => /^claude(\.exe)?$/i.test(String(x).split(/[\\/]/).pop()) || BINARIO_DE_VERSION.test(String(x));
  const exe = p && p.ejecutable && esClaude(p.ejecutable) ? String(p.ejecutable) : '';
  let programa;
  let resto;
  if (exe && linea.startsWith(`"${exe}"`)) { programa = exe; resto = linea.slice(exe.length + 2); } else if (exe && linea.startsWith(exe)) { programa = exe; resto = linea.slice(exe.length); } else {
    const m = linea.match(/^(?:"([^"]*)"|(\S+))(.*)$/s);
    if (!m) return null;
    programa = m[1] !== undefined ? m[1] : m[2];
    resto = m[3];
  }
  // el binario de una versión (`…/claude/versions/2.1.337`) también es claude: el daemon o la terminal virtual pueden
  // correr desde él
  if (!esClaude(programa)) return null;
  return String(resto).trim().split(/\s+/)[0] || null;
}

// la terminal virtual de una sesión de fondo: renombrada (`claude bg-pty-host`) o, la de una sesión retomada, con su
// ruta y la bandera (`<ruta>/claude.exe --bg-pty-host <socket> …`)
const esTerminalDeFondo = (p) => ['bg-pty-host', '--bg-pty-host'].includes(primeraDeClaude(p));

/**
 * ¿`p` es un anfitrión de la sesión de fondo `tool`? Sólo si la herramienta es la de una sesión de fondo
 * (`claude bg-spare`, o una retomada colgando directo de su terminal virtual, `padre`) y `p` es esa terminal virtual o
 * el daemon (`claude daemon`): un claude abierto debajo de una sesión de fondo no tiene a esos procesos por anfitriones.
 */
function esAnfitrionDeFondoDe(tool, p, padre = null) {
  const deFondo = /^claude(\.exe)?\s+bg-spare(\s|$)/.test(String((tool && tool.comando) || '').trim()) || esTerminalDeFondo(padre);
  if (!deFondo) return false;
  return esTerminalDeFondo(p) || primeraDeClaude(p) === 'daemon';
}

/** ¿La línea de la herramienta trae `-p` o `--print` (sin pantalla)? */
function sinPantalla(p) {
  return String(p.comando).trim().split(/\s+/).slice(1).some((w) => w === '-p' || w === '--print' || w.startsWith('--print='));
}

// --- la lectura del árbol para el cuadro: la del freno y la del diagnóstico del arranque -------------------------------

/** La cadena de procesos de `pid` hacia arriba y la herramienta en ella: `{ arriba, i, tool }`, con `i` -1 si no está. */
function herramientaDelArbol(arbol, pid) {
  const arriba = padres(arbol, pid);
  const i = arriba.findIndex(esHerramienta);
  return { arriba, i, tool: i >= 0 ? arriba[i] : null };
}

/** Los nombres de los primeros `hasta` procesos de la cadena, sin rutas ni argumentos: dicen qué no se reconoció. */
const cadenaDe = (arriba, hasta) => arriba.slice(0, hasta).map(nombreDelProceso).join(' → ');

const sinHerramienta = (arriba) => `no encontré el proceso de la herramienta (procesos: ${cadenaDe(arriba, 6)})`;

/**
 * Por qué el cuadro no le llegaría a una persona mirando arriba de la herramienta, o null: otra herramienta o su consola
 * la lanzó, o la sesión no tiene pantalla. Una sesión de fondo (`claude --bg`) corre debajo de sus anfitriones (el daemon
 * y la terminal virtual): no son otra herramienta.
 */
function motivoDeArriba({ arriba, i, tool, casa, enWindows }) {
  const esConsola = (p) => (enWindows ? esConsolaDeWindows(p) : desenvolver(p.comando, casa) !== null);
  const otra = (p) => (esHerramienta(p) && !esAnfitrionDeFondoDe(tool, p, arriba[i + 1])) || esConsola(p);
  const ajena = arriba.slice(i + 1).find(otra);
  if (ajena) return `la herramienta la lanzó otra herramienta o su consola (${nombreDelProceso(ajena)}; procesos: ${cadenaDe(arriba, Math.min(arriba.length, i + 3))})`;
  // sin pantalla no hay cuadro que mostrar: la terminal es la única vía
  if (sinPantalla(tool)) return 'la sesión no tiene pantalla (-p o --print): no hay ventana';
  return null;
}

/**
 * ¿Puede salir el cuadro de una firma en la sesión de `pid`? La misma lectura del árbol que el freno: encuentra la
 * herramienta, no hay otra herramienta arriba y hay pantalla. Sólo lee: no firma, no anota ni gasta nada.
 * `{ ok: true }`, `{ ok: false, motivo }` con los nombres de los procesos sin argumentos, o `{ ok: null, motivo }` si no
 * se pudo medir (sin el árbol): lo que no se lee no es «sale». `forma` dice qué sesión se midió: `frente` (la herramienta
 * sin otra herramienta arriba), `fondo` (debajo de sus anfitriones, o de otra herramienta) o null (sin la herramienta o
 * sin el árbol). Una versión nueva puede romper una forma y no la otra.
 */
function saleElCuadro({ arbol, pid = process.pid, casa, plataforma = process.platform } = {}) {
  let a;
  try { a = arbolDeLaPlataforma(arbol, plataforma, { pid, hijos: true }); } catch (e) { return { ok: null, motivo: `no pude leer los procesos de la máquina (${e.message})` }; }
  if (!a) return { ok: null, motivo: 'no pude leer los procesos de la máquina', forma: null };
  const { arriba, i, tool } = herramientaDelArbol(a, pid);
  if (i < 0) return { ok: false, motivo: sinHerramienta(arriba), forma: null };
  const forma = arriba.slice(i + 1).some(esHerramienta) ? 'fondo' : 'frente';
  if (casa === undefined) {
    try { casa = casaDeLaCuenta(); } catch (e) { return { ok: null, motivo: `no pude resolver la casa de la cuenta (${e.message})`, forma }; }
  }
  const motivo = motivoDeArriba({ arriba, i, tool, casa, enWindows: plataforma === 'win32' });
  return motivo ? { ok: false, motivo, forma } : { ok: true, motivo: null, forma };
}

/**
 * El comando que corre una consola de la herramienta en la Mac (zsh o bash, de cualquier carpeta), o null si la línea no
 * tiene una de las formas medidas: otra casa en la foto del ambiente, otra forma, una comilla suelta adentro. Las formas,
 * con la versión en que se midió cada una y una línea real, están en la tabla `FORMAS_DE_CONSOLA`
 * (owner-window-rules.js): sin reconocer la forma, el guion no reconoce la consola, el click del dueño no vale y el freno
 * no ve las consolas de fondo ni las de un agente. El bloque que protege `rm` necesita saber dónde está la carpeta de la
 * herramienta en la cuenta (tycon-home.js `claudeDir`): sin eso, esa forma no se reconoce.
 */
function desenvolver(linea, casa) {
  const r = R.reconocerConsola(linea, { casa, sistema: 'mac' });
  return r ? r.comando : null;
}

/**
 * ¿La línea es una consola de la herramienta con una forma que `desenvolver` no reconoce? zsh o bash con `-c` y una de las
 * marcas que deja toda envoltura medida: la foto del ambiente o el `pwd -P` al temporal de la herramienta. Es lo que se ve
 * cuando la herramienta cambia la forma de su consola: sin decirlo, el click del dueño se gasta y el freno deja de ver las
 * consolas de fondo sin que nadie lo sepa.
 */
function consolaDesconocida(linea, casa) {
  return R.consolaConOtraForma(linea, { casa, sistema: 'mac' });
}

/**
 * Deja dicho en hook-errors.log que la herramienta cambió la forma de su consola, con la marca que cuenta el aviso de
 * arranque (hook-failures-notice.js): FAILED CLOSED si un click no valió, FAILED OPEN si el freno no ve una consola. Sin
 * la línea de comando: puede llevar lo que la persona escribió.
 */
function avisarConsolaDesconocida(casa, marca, efecto, ahora = Date.now(), env = process.env) {
  try {
    const dir = stateDir(casa === undefined ? casaDeLaCuenta() : casa);
    // la versión de la herramienta, si la dice: el aviso de arranque la nombra (hook-failures-notice.js)
    let version = null;
    try { version = require('./claude-versions.js').runningVersion(env); } catch (_) { version = null; }
    const de = version ? ` (versión ${version})` : '';
    fs.appendFileSync(path.join(dir, 'hook-errors.log'), `[${new Date(ahora).toISOString()}] owner-window ${marca}: la herramienta cambió la forma de su consola${de} y el arnés no la reconoce: ${efecto}. Hay que medir la forma nueva y sumarla a la tabla FORMAS_DE_CONSOLA (scripts/lib/owner-window-rules.js)\n`);
  } catch (_) { /* sin registro tampoco */ }
}

const real = (ruta) => { try { return fs.realpathSync(ruta); } catch (_) { return null; } };

/**
 * Las palabras de una línea de comando de Windows, con sus reglas: las barras valen como escape sólo antes de una comilla.
 * null si la línea queda con una comilla abierta, o si trae `""` dentro de unas comillas, que cada programa lee a su modo.
 */
function palabrasDeWindows(linea) {
  const s = String(linea || '');
  const fuera = [];
  let i = 0;
  for (;;) {
    while (s[i] === ' ' || s[i] === '\t') i++;
    if (i >= s.length) return fuera;
    let w = '';
    let comillas = false;
    while (i < s.length && (comillas || (s[i] !== ' ' && s[i] !== '\t'))) {
      if (s[i] === '\\') {
        let n = 0;
        while (s[i + n] === '\\') n++;
        i += n;
        if (s[i] !== '"') { w += '\\'.repeat(n); continue; }
        w += '\\'.repeat(Math.floor(n / 2));
        if (n % 2) { w += '"'; i++; }
      } else if (s[i] === '"') {
        if (comillas && s[i + 1] === '"') return null;
        comillas = !comillas;
        i++;
      } else w += s[i++];
    }
    if (comillas) return null;
    fuera.push(w);
  }
}

/**
 * La carpeta de Git de un `bash.exe` de Git Bash, y si es el de arriba (`bin`) o uno de abajo (`usr\\bin`, con la ruta
 * que pasa por `bin\\..` o directa); null si no es. Las dos formas de abajo son el mismo programa: la que se ve depende de
 * cómo lo lanzó la versión de la herramienta.
 */
function gitBashDe(programa) {
  const m = /^([A-Za-z]:\\(?:[^\\"]+\\)*Git)\\(bin\\bash\.exe|bin\\\.\.\\usr\\bin\\bash\.exe|usr\\bin\\bash\.exe)$/i.exec(String(programa || ''));
  return m ? { git: m[1], arriba: /^bin\\bash\.exe$/i.test(m[2]) } : null;
}

/**
 * Lo que dice la línea de una consola Bash de la herramienta en Windows: `{ programa, texto, comando }`, o null si el
 * texto de `-c` no tiene una de las formas medidas de la tabla `FORMAS_DE_CONSOLA` (owner-window-rules.js): la casa en
 * `/c/Users/…`, el `export TEMP` y el archivo temporal en la carpeta temporal de la cuenta. Un usuario con espacios en la
 * ruta no está medido y no coincide.
 */
function consolaBashDeWindows(linea, casa) {
  const w = palabrasDeWindows(linea);
  if (!w || w.length !== 3 || w[1] !== '-c' || !gitBashDe(w[0])) return null;
  const r = R.reconocerConsola(w[2], { casa, sistema: 'windows' });
  return r ? { programa: w[0], texto: w[2], comando: r.comando } : null;
}

/**
 * ¿La línea es la consola Bash de Git de la herramienta con una forma que la tabla no tiene? Es lo que se ve cuando la
 * herramienta cambia la forma de su consola en Windows: sin decirlo, el click del dueño se gasta sin que nadie sepa por qué.
 * El cambio puede estar adentro del texto de `-c` o en las palabras de arranque (`-l -c`, `-c -l`, una de más): con otras
 * palabras, basta que alguna traiga las marcas de la herramienta, aunque su texto sea uno medido.
 */
function consolaBashDeWindowsConOtraForma(linea, casa) {
  const w = palabrasDeWindows(linea);
  if (!w || w.length < 2 || !gitBashDe(w[0])) return false;
  if (w.length === 3 && w[1] === '-c') return R.consolaConOtraForma(w[2], { casa, sistema: 'windows' });
  return w.slice(1).some((p) => R.consolaConOtraForma(p, { casa, sistema: 'windows' }) || R.reconocerConsola(p, { casa, sistema: 'windows' }) !== null);
}

/** El comando que corre una consola Bash de la herramienta en Windows, o null: como `desenvolver`, con esa forma. */
function desenvolverWindows(linea, casa) {
  const c = consolaBashDeWindows(linea, casa);
  return c ? c.comando : null;
}

/**
 * ¿La línea es de una consola de la herramienta en Windows, de cualquier forma? La Bash lleva la foto del ambiente, y la
 * PowerShell la variable por la que le llega el comando. Sirve para frenar, no para firmar: no dice qué comando corre.
 */
function esConsolaDeWindows(p) {
  return /shell-snapshots[\\/]snapshot-|CLAUDE_CODE_SHELL_LAUNCHER_SCRIPT|__claudeCodeScript/.test(String((p && p.comando) || ''));
}

/**
 * ¿Es una consola viva de la herramienta (`p`, hijo directo suyo)? Además de las de arriba, cualquier PowerShell, sola o
 * lanzada por `cmd`, por si cambia la variable: no se puede leer qué corre. Un `cmd` que no la nombra no cuenta: con él se
 * lanzan los servidores MCP.
 */
function esConsolaVivaDeWindows(p) {
  if (esConsolaDeWindows(p)) return true;
  const programa = base(p && p.ejecutable);
  if (programa === 'pwsh.exe' || programa === 'powershell.exe') return true;
  return programa === 'cmd.exe' && /(^|[\\/"\s])(?:pwsh|powershell)(?:\.exe)?(?=["\s]|$)/i.test(String(p.comando || ''));
}

/**
 * La consola que lanzó al guion `yo` en Windows, de abajo hacia arriba: `{ comando, tool }`, o `{ motivo }`. Sube por los
 * procesos con la forma de la línea de la consola (`consolaBashDeWindows`) hasta el primero que no la tiene, que tiene que
 * ser la herramienta. Exige al menos un nivel, el mismo texto en todos, todos Bash de la misma carpeta de Git, a lo sumo
 * uno de `bin` y sólo arriba de todo, y cada uno con el ejecutable que nombra su línea. Cuántos niveles hay no se fija:
 * cambia con la versión de la herramienta. Lo que impide una consola armada por un agente es el texto igual en todos (la
 * consola del agente lleva adentro la que armó, así que no dice lo mismo) y la herramienta justo arriba.
 */
function consolaDeWindows(m, yo, casa) {
  const niveles = [];
  const formas = [];
  let p = yo && m.get(yo.ppid);
  // cada requisito dice el suyo: con un motivo común, saber cuál falló pedía leer el código y medir a mano
  const no = (cual) => ({ motivo: `el guion no lo lanzó la consola Bash de la herramienta, en la forma medida en Windows: ${cual}` });
  while (p && niveles.length < TOPE_DE_NIVELES_DE_LA_CONSOLA) {
    const f = consolaBashDeWindows(p.comando, casa);
    if (!f) break;
    niveles.push(p);
    formas.push(f);
    p = m.get(p.ppid);
  }
  if (!niveles.length && p && consolaBashDeWindowsConOtraForma(p.comando, casa)) return { motivo: CONSOLA_CON_OTRA_FORMA, otraForma: true };
  if (!niveles.length) return no(p ? `el proceso que lo lanzó (${base(p.ejecutable) || '?'}) no tiene la forma de la línea de la consola` : 'no tiene un proceso arriba');
  if (p && consolaBashDeWindows(p.comando, casa)) return no(`la cadena tiene más de ${TOPE_DE_NIVELES_DE_LA_CONSOLA} niveles de consola`);
  // los niveles se cuentan de arriba hacia abajo, como se leen en la cadena: el 1 es el que lanzó la herramienta
  const nivel = (k) => niveles.length - k;
  if (formas.some((f) => f.texto !== formas[0].texto)) return { motivo: 'los niveles de la consola no dicen el mismo comando' };
  const gits = formas.map((f) => gitBashDe(f.programa));
  const orden = gits.every((g, k) => g.git === gits[0].git && (!g.arriba || k === niveles.length - 1));
  if (!orden) return no('los niveles no son de usr\\bin con, a lo sumo y arriba de todo, el de bin, de la misma carpeta de Git');
  const otro = niveles.findIndex((n, k) => n.ejecutable !== formas[k].programa);
  if (otro >= 0) return no(`el ejecutable del nivel ${nivel(otro)} no es el que nombra su línea`);
  if (!p || !esHerramienta(p)) return { motivo: `la consola no es de la herramienta (arriba de la consola: ${p ? nombreDelProceso(p) : 'nada'})` };
  return { comando: formas[0].comando, tool: p };
}

/**
 * Una ruta como la ve Windows: Git Bash le pasa a un programa `/c/x` como `C:/x`, y la casa de `~/` ya sale así. Sin
 * distinguir mayúsculas. Sólo para comparar.
 */
function rutaDeWindows(w) {
  const m = /^\/([A-Za-z])(\/.*)?$/.exec(String(w));
  return path.win32.normalize(m ? `${m[1]}:${m[2] || '/'}` : String(w)).toLowerCase();
}

function mismaRutaDeWindows(a, b, casa) {
  const conCasa = (w) => (String(w).startsWith('~/') ? path.win32.join(casa, String(w).slice(2)) : String(w));
  const real = (w) => { const r = rutaDeWindows(conCasa(w)); try { return rutaDeWindows(fs.realpathSync(r)); } catch (_) { return r; } };
  return real(a) === real(b);
}

function porPid(arbol) { return new Map(arbol.map((p) => [p.pid, p])); }

/** Los padres de `pid`, del más cercano al más lejano (sin el propio). */
function padres(arbol, pid) {
  const m = porPid(arbol);
  const fuera = [];
  const vistos = new Set([pid]);
  let p = m.get(pid);
  while (p && m.has(p.ppid) && !vistos.has(p.ppid)) {
    vistos.add(p.ppid);
    p = m.get(p.ppid);
    fuera.push(p);
  }
  return fuera;
}

// --- qué firmas pide un comando --------------------------------------------------------------------------------------

/**
 * La forma canónica: un solo comando, sin envolturas, variables ni redirecciones, que corre uno de los guiones de
 * firma (`node <ruta>/marker.js …`, `bash <ruta>/run-base-controls.sh …`, o ese guion por su entrada de node). Devuelve
 * las palabras desde el guion, o null.
 */
function canonica(comando) {
  let t;
  try { t = markerCommand().tramos(String(comando), 'bash'); } catch (_) { return null; }
  if (t.abierta || t.subs.length || t.tramos.length !== 1 || t.tramos[0].heredocs.length) return null;
  const w = t.tramos[0].palabras;
  if (!w.length || w.some((x) => !x.literal || /^\d*[<>&|]/.test(x.texto) || /[\r\n]/.test(x.texto))) return null;
  const prog = base(w[0].texto);
  let desde = 0;
  if (NODES.has(prog) || SHS.has(prog)) desde = 1;
  const guion = w[desde];
  if (!guion || guion.texto.startsWith('-') || !GUIONES.has(base(guion.texto))) return null;
  const esSh = base(guion.texto).endsWith('.sh');
  if (esSh ? NODES.has(prog) : !NODES.has(prog)) return null;
  return w.slice(desde).map((x) => x.texto);
}

/**
 * Un guion de consola llamado directo (sin `bash` ni `node` delante) que no tiene permiso de ejecución: el comando sale
 * 126 sin correr. Devuelve por qué se niega, con la forma que sí corre, o null. En Windows el permiso no cuenta.
 */
function sinPermisoDeEjecucion(comando, { plataforma = process.platform, cwd } = {}) {
  if (plataforma === 'win32') return null;
  let t;
  try { t = markerCommand().tramos(String(comando), 'bash'); } catch (_) { return null; }
  const w = t.tramos && t.tramos.length === 1 ? t.tramos[0].palabras : null;
  if (!w || !w.length || NODES.has(base(w[0].texto)) || SHS.has(base(w[0].texto))) return null;
  // un nombre sin barra la consola lo busca en el PATH, no en la carpeta: ahí decide ella
  if (!w[0].texto.includes('/')) return null;
  // la consola expande la tilde antes de correrlo; sólo un archivo que está y no se puede ejecutar o leer (bash lo lee
  // para correrlo) sale 126
  const ruta = /^~(?=\/|$)/.test(w[0].texto) ? os.homedir() + w[0].texto.slice(1) : w[0].texto;
  try { fs.accessSync(path.resolve(cwd || process.cwd(), ruta), fs.constants.X_OK | fs.constants.R_OK); return null; } catch (e) {
    if (!e || (e.code !== 'EACCES' && e.code !== 'EPERM')) return null;
  }
  return `el comando no va a correr: ${una(w[0].texto, 300)} no tiene permiso de ejecución (saldría 126, con la firma gastada). La aprobación sigue sin usar: el mismo comando con bash delante: bash ${una(String(comando).trim(), 600)}`;
}

/** El guion de los controles del arnés instalado (`nombre`: el de bash o su entrada de node), con las raíces instaladas. */
function controlInstalado(nombre, { casa, raices, existe = fs.existsSync } = {}) {
  const it = require(path.join(LIB, 'installed-tree.js'));
  const instalados = raices || it.roots({ home: casa || os.homedir() });
  return { it, instalados, guion: instalados.map((r) => path.join(r, 'scripts', 'ci', nombre)).find((g) => existe(g)) || null };
}

/**
 * El pedido de un cambio de control en su otra forma: el escrito con el guion de bash, con su entrada de node (la que
 * firma por la pestaña en Windows), y al revés (la que firma en Mac y Linux). Con el guion del arnés instalado si la
 * máquina lo tiene y, si no, el que está al lado del que nombra el comando. null si las palabras no son de ese guion.
 */
/**
 * ¿La constancia (`approve` del guion de los controles) viene sin la lista que firma? Las formas que el guion acepta:
 * `--entries <json>`, `--file <ruta>` o `--range <base>...<punta>` con `--expect <huella>` (la que da `pending`). El motivo,
 * o null si la trae (T-1267). Lo demás lo sigue mirando el guion.
 */
function constanciaRecortada(palabras) {
  if (!Array.isArray(palabras) || palabras[1] !== 'approve') return null;
  // la opción siguiente no es su valor: `--file --rev abc` no trae archivo, y el guion la niega
  const valor = (op) => { const i = palabras.indexOf(op); const v = i >= 0 && i + 1 < palabras.length ? String(palabras[i + 1]) : ''; return v && !v.startsWith('--') ? v : null; };
  if (valor('--entries') || valor('--file')) return null;
  const rango = valor('--range');
  const huella = valor('--expect');
  if (rango && /^[0-9a-f]{64}$/.test(huella || '')) return null;
  if (rango) return 'la constancia por rango va con --expect <huella>, la de la lista que da `pending`, y este comando no la trae';
  return 'la constancia no dice qué firma: le faltan --range <base>...<punta> y --expect <huella> (los da `pending`), o --entries o --file';
}

/**
 * Los ids de las sesiones vivas de Claude que se llaman `nombre` (sin mirar mayúsculas), y ninguno si ya es un id: un
 * `--for-session` con el nombre no apunta a ninguna (T-1258). Sin un nombre que coincida, o sin poder leerlas, `[]`: el
 * pedido sigue como siempre. `sesiones` lo da quien llama (las pruebas): `Map<id, { name }>`.
 */
function idsDelNombre(nombre, { casa, sesiones } = {}) {
  const buscado = String(nombre || '').trim().toLowerCase();
  // con forma de id (el de Claude o el de Codex) no se buscan nombres: no lo son, y leer las sesiones cuesta
  if (!buscado || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(buscado)) return [];
  let mapa = sesiones;
  if (!mapa) {
    try {
      const claude = require(path.join(LIB, 'state-dir.js')).claudeDir(casa === undefined ? casaDeLaCuenta() : casa);
      mapa = require('../tools/work-in-progress.js').sessionsBySid(path.join(claude, 'sessions'), [], path.join(claude, 'projects'));
    } catch (_) { return []; }
  }
  // el texto que ya es el id de una sesión va a ésa, aunque otra se llame igual
  if (mapa.has(nombre)) return [];
  const ids = [];
  // sólo las vivas: un nombre de copia se repite, y el de una sesión cerrada no es a quién se le abre nada
  for (const [id, s] of mapa) if (s && s.alive !== false && typeof s.name === 'string' && s.name.trim().toLowerCase() === buscado) ids.push(id);
  return ids.sort();
}

/** El pedido sin `--terminal`, listo para la consola de la pestaña (T-1269). */
function sinTerminal(palabras) {
  const sin = palabras.filter((w) => w !== '--terminal' && !/^--terminal=/.test(w)).map((w) => String(w));
  return [/\.sh$/i.test(sin[0]) ? 'bash' : 'node', ...sin.map(rutaParaLaConsola)].join(' ');
}

function controlEnLaOtraForma(palabras, { casa, raices, existe } = {}) {
  if (!Array.isArray(palabras) || !esGuionDeControl(palabras[0])) return null;
  const aNode = !esEntradaDeControl(palabras[0]);
  const [de, a] = aNode ? [GUION_DE_CONTROL, ENTRADA_DE_CONTROL] : [ENTRADA_DE_CONTROL, GUION_DE_CONTROL];
  let otro = null;
  try { otro = controlInstalado(a, { casa, raices, existe }).guion; } catch (_) { otro = null; }
  const escrito = String(palabras[0]);
  if (!otro) otro = `${escrito.slice(0, escrito.length - de.length)}${a}`;
  otro = otro.replace(/\\/g, '/');
  // `~/` queda fuera de las comillas: entre comillas la consola no la expande
  const citado = otro.startsWith('~/') ? `~/${rutaParaLaConsola(otro.slice(2))}` : rutaParaLaConsola(otro);
  return [aNode ? 'node' : 'bash', citado, ...palabras.slice(1).map((w) => rutaParaLaConsola(String(w)))].join(' ');
}

/**
 * La firma de un cambio de control (`run-base-controls.sh approve`) corrida con el guion de una copia de trabajo, en una
 * máquina con el arnés instalado: una constancia la escribe sólo el guion del instalado, y el freno de las escrituras por
 * consola (bash-gate-archives.js `firmaConGuionDeCopia`) niega esa forma. Los dos frenos corren a la vez, así que el click
 * del dueño se gastaba en un comando que no corría, y la sesión, al repetir con la ruta del instalado, ya no tenía click
 * (T-582: el #2382, el dueño firmó dos veces). Se niega acá, antes de la ventana y de gastar la aprobación, con el mismo
 * comando y la ruta del instalado. null si el guion es el del instalado, si la máquina no tiene el arnés instalado (ahí
 * decide el otro freno, como siempre) o si la ruta no se puede leer. En Windows, la ruta de Git Bash (`/c/…`), la letra
 * de unidad y la barra invertida se leen como la misma ruta. Vale igual para la entrada de node del guion: la de una
 * copia se niega, con la del instalado.
 */
function firmaDeControlConGuionDeCopia(comando, { cwd, casa, plataforma = process.platform, raices, existe = fs.existsSync } = {}) {
  const palabras = canonica(comando);
  if (!palabras || !esGuionDeControl(palabras[0])) return null;
  const porNode = esEntradaDeControl(palabras[0]);
  const { it, instalados, guion: conGuion } = controlInstalado(porNode ? ENTRADA_DE_CONTROL : GUION_DE_CONTROL, { casa, raices, existe });
  if (!conGuion) return null;
  let ruta = String(palabras[0]);
  if (/^~(?=[\\/]|$)/.test(ruta)) ruta = (casa || os.homedir()) + ruta.slice(1);
  if (plataforma === 'win32') {
    ruta = ruta.replace(/\\/g, '/');
    const gitBash = /^\/([A-Za-z])(\/|$)/.exec(ruta);
    if (gitBash) ruta = `${gitBash[1].toUpperCase()}:/${ruta.slice(3)}`;
  }
  // con las reglas de ruta de Windows aunque el freno corra en otra (las pruebas, la CI): `C:/…` es absoluta
  const p = plataforma === 'win32' ? path.win32 : path;
  const absoluta = p.isAbsolute(ruta) ? ruta : p.resolve(cwd || process.cwd(), ruta);
  // la ruta real resuelve los enlaces; una de Windows leída desde otro sistema se compara tal cual (minúsculas y barras)
  if (it.inside(instalados, plataforma === 'win32' ? absoluta.replace(/\\/g, '/') : absoluta, { real: plataforma === 'win32' && process.platform !== 'win32' })) return null;
  const repetir = [porNode ? 'node' : 'bash', rutaParaLaConsola(conGuion.replace(/\\/g, '/')), ...palabras.slice(1).map((w) => rutaParaLaConsola(String(w)))].join(' ');
  return `la firma de un cambio de control va con el guion del arnés instalado, no con el de una copia (${una(String(palabras[0]), 200)}): el freno de las constancias la niega después y el click del dueño se gastaría. No se pidió ni se gastó ninguna aprobación: corré el mismo comando con esa ruta, solo: ${una(repetir, 900)}`;
}

/**
 * La firma `guion` que piden las palabras de un llamado (el guion, el subcomando y sus argumentos), o null. Las palabras
 * llegan como texto, o como las lee marker-command.js (`{ texto, literal }`); un texto con `$` o una comilla invertida
 * cuenta como armado. Con `llamada` (la de marker-command.js), una bandera de pipeline.js se busca con su lector: un
 * argumento armado donde el guion espera un valor no la esconde.
 */
// Los topes del camino corto que rigen (story-gate-io.js, la única lectura), una vez por proceso y por casa: el freno y
// el guion leen el mismo perfil del árbol, y la lectura anota en el gates.log de la cuenta lo que no se pudo leer. Si la
// lectura misma no carga, los de fábrica no se guardan y la próxima consulta vuelve a leer; si carga y cae a fábrica
// (un perfil roto), ese resultado vale para todo el proceso y su renglón sale una vez.
const topesLeidos = new Map();
function topesDelCaminoCorto(casa) {
  const clave = casa || '';
  if (topesLeidos.has(clave)) return topesLeidos.get(clave);
  let t;
  let fallo = null;
  // sin `casa` (el freno real), lo que no se pudo leer se anota igual en el gates.log de la cuenta
  let registro = null;
  try { registro = stateDir(casa || casaDeLaCuenta()); } catch (_) { registro = null; }
  try { t = require(path.join(LIB, 'story-gate-io.js')).topesDelCaminoCorto({ ...(casa ? { home: casa } : {}), ...(registro ? { stateDir: registro } : {}) }); } catch (e) {
    fallo = e;
    const g = require(path.join(LIB, 'story-gate.js'));
    t = { delegado: g.DELEGATED_ADHOC_MAX_FILES, maximo: g.DEFAULT_ADHOC_MAX_FILES, origen: 'fabrica' };
    if (registro) {
      try { fs.appendFileSync(path.join(registro, 'gates.log'),`${JSON.stringify({ ts: new Date().toISOString(), name: 'short-path-caps', status: 'unknown', reason: `owner-window: no cargué la lectura de los topes (${e.message}): rigen ${t.delegado} y ${t.maximo}, los de fábrica` })}\n`); } catch (_) { /* sin registro, el freno sigue con los de fábrica */ }
    }
  }
  if (!fallo) topesLeidos.set(clave, t);
  return t;
}

/**
 * Si la ejecución sobre la que trabaja `set-autonomous` (la de `--for-session`, o la del evento) tiene el modo autónomo
 * prendido. Sin ejecución, no (el guion sale sin hacer nada). Sin `donde`, con la sesión que no se lee o con un marcador
 * que no se lee, cuenta como prendido: no poder mirar no es poder pasar.
 */
// La 4.ª vuelta del plan de la propia sesión (sin --for-session, o con el suyo) la contesta una persona. La coordinadora
// que contesta por otra sesión no pide firma: el guion comprueba que sea la designada. Sin poder leerla, se pide.
function vueltaPropiaSinContestar(paraSesion, donde) {
  if (!donde || !donde.sesion) return true;
  if (paraSesion && paraSesion !== donde.sesion) return false;
  try {
    const pr = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'plan-review.js'));
    return pr.pideLaFirmaDeLaVuelta({ estado: stateDir(donde.casa), sesion: donde.sesion });
  } catch (_) { return true; }
}

function autonomoPrendido(args, donde) {
  if (!donde) return true;
  const i = args.indexOf('--for-session');
  const sid = i >= 0 ? args[i + 1] : donde.sesion;
  if (!/^[\w-]+$/.test(String(sid || ''))) return true;
  try {
    const r = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'run-close.js')).consulta(sid, donde.casa);
    return r.hay === '?' || (r.hay === true && r.autonomo === true);
  } catch (_) { return true; }
}

/**
 * Si el control de `expect-red <control>` es un control común y no la matriz: escrito tal cual, sin espacios alrededor
 * que cambien qué es, y que no sea una opción. Un control que no se lee tal cual puede ser la matriz. `palabra`:
 * `{ texto, literal }` o un texto (literal).
 */
function esRojoDeUnControl(palabra) {
  if (palabra == null) return false;
  const w = typeof palabra === 'object' ? palabra : { texto: palabra, literal: true };
  const c = String(w.texto == null ? '' : w.texto).trim();
  return !!w.literal && c !== '' && !c.startsWith('-') && c !== 'acmatrix';
}

/**
 * ¿La corrida de la sesión del evento tiene un modo de trabajo? Con modo, la casilla de los mutantes decide la bandera
 * (lib/run-mode.js `flagCheck`: prendida se rechaza, apagada sobra) y nunca se firma; acá alcanza con saber si hay modo,
 * sin leer la casilla, así esta biblioteca no carga run-mode.js. Sin `donde`, sin marcador o ilegible: la firma de siempre.
 */
function mutantesDelModo(donde) {
  if (!donde || !donde.sesion || !/^[\w-]+$/.test(String(donde.sesion))) return false;
  try {
    const m = marcadorEn(path.join(stateDir(donde.casa || os.homedir()), 'active', `${donde.sesion}.json`));
    return Boolean(m && m.workMode && typeof m.workMode === 'object');
  } catch (_) { return false; }
}

/**
 * La firma que pide un llamado a un guion. `donde` (`{ cwd, casa, sesion }`, la carpeta y la sesión del evento): con él,
 * la lista de un `adhoc set` se clasifica contra la carpeta del pedido, donde `<Nombre>/<ruta>` nombra un repo hermano,
 * como la clasifica el guion; sin él, cada ruta tal como viene.
 */
function firmaDeLlamado(guion, sub, args, llamada = null, topes = null, donde = null) {
  const pal = args.map((w) => (w && typeof w === 'object' ? { texto: String(w.texto), literal: !!w.literal }
    : { texto: String(w), literal: !/[$`]/.test(String(w)) }));
  const a = pal.map((w) => w.texto);
  // una palabra que no se lee hasta correr (`$F`, una sustitución) puede ser cualquier bandera: cuenta como puesta
  const opaca = pal.some((w) => !w.literal);
  const con = (b) => opaca || a.some((w) => w === b || w.startsWith(`${b}=`));
  if (guion === 'marker.js') {
    const pide = llamada ? markerCommand().lectorDeBanderas(llamada) : con;
    if (sub === 'set-check' && pide('--force-manual')) return 'escape:force-manual';
    // la firma la piden la cita del plan o la de la maqueta, como en marker.js; el plan que se aprueba solo, no. Va antes
    // que los mutantes: aprobar el plan no corre las pruebas, y con `--no-mutation` el guion sale 2 antes de firmar
    if (sub === 'complete-step' && ['approve-plan', '3'].includes(String(a[0] || '').trim()) && (con('--approved') || con('--mockup-approved'))) return 'plan-approval';
    // cerrar un paso sin los mutantes, en cualquier paso: el guion niega el que no corre las pruebas. La bandera se lee
    // desde el segundo argumento, así un paso en una variable (`complete-step "$PASO"`) no la pide
    if (sub === 'complete-step') {
      const pideDespues = llamada ? markerCommand().lectorDeBanderas({ ...llamada, args: (llamada.args || []).slice(1) })
        : (b) => pal.slice(1).some((w) => !w.literal || w.texto === b || w.texto.startsWith(`${b}=`));
      // con un modo de trabajo en la corrida de la sesión, la bandera no se firma: con la casilla prendida el guion la
      // rechaza (sólo cambiando de modo), y apagada sobra. Así la ventana no se abre para una firma sin efecto
      if (pideDespues('--no-mutation') && !mutantesDelModo(donde)) return 'escape:no-mutation';
    }
    if (sub === 'approve-mockup') return 'plan-approval';
    // cerrar como deuda y el rojo esperado de un control van con la misma firma; el de la matriz, con la suya, que
    // muestra los criterios y la fecha. Un control que no se lee tal cual puede ser la matriz
    if (sub === 'close-as-debt') return 'escape:cerrar-como-deuda';
    if (sub === 'expect-red') return esRojoDeUnControl(pal[0]) ? 'escape:cerrar-como-deuda' : 'escape:rojo-esperado-de-la-matriz';
    // apagar el modo autónomo, si la ejecución lo tiene prendido (o no se sabe): ya apagado no hay nada que firmar
    if (sub === 'set-autonomous') return !(pal[0] && pal[0].literal && ['true', '1', 'on'].includes(a[0])) && autonomoPrendido(a, donde) ? 'escape:set-autonomous' : null;
    if (sub === 'waive-critical') return 'critical-waiver';
    if (sub === 'mark-tested') return 'manual-test';
    if (sub === 'runtime-waiver') return 'runtime-waiver';
    if (sub === 'compare-waiver') return 'compare-waiver';
    if (sub === 'release-write-after') return 'write-after-release';
    if (sub === 'sign-adversarial-skip') return 'adversarial-skip';
    // contestar «skip» a la pregunta del pase del código lo contesta la persona; la coordinadora, con el dueño ausente y
    // la celda en skip, lo anota con --by-profile, que el guion comprueba. Una palabra opaca cuenta como el pedido
    if (sub === 'review-answer') {
      if (opaca) return 'review-skip';
      const valor = (b) => { const i = a.indexOf(b); if (i >= 0) return a[i + 1]; const w = a.find((x) => x.startsWith(`${b}=`)); return w ? w.slice(b.length + 1) : undefined; };
      if (valor('--kind') === 'code' && valor('--choice') === 'skip' && !pide('--by-profile')) return 'review-skip';
      return valor('--kind') === 'plan' && valor('--choice') === 'review' && vueltaPropiaSinContestar(valor('--for-session'), donde) ? 'extra-round' : null;
    }
    if (sub === 'approve-save') return 'save';
    if (sub === 'sign-atdd-skip') return 'atdd-skip';
    // nombrar a la coordinadora: sin frase, con el click del dueño; con `--quote` (aun vacío), la frase de respaldo, que
    // confirma después confirm-designation
    if (sub === 'designate-relay') return pide('--quote') ? null : 'designation-set';
    if (sub === 'withdraw-relay') return 'designation-withdraw';
    // declarar o cambiar el arreglo rápido; mirarlo o terminarlo, no. El subcomando en una variable cuenta como `set`
    if (sub === 'adhoc' && a[0] === 'set') {
      const carpeta = donde ? carpetaDelPedido({ palabras: [guion, sub, ...a], cwd: donde.cwd || null, casa: donde.casa, sesion: donde.sesion }) : null;
      const f = firmaDelPedidoAdhoc(args.slice(1), (topes || topesDelCaminoCorto()).maximo, { cwd: carpeta });
      // el arreglo del rojo de CI de su propio pedido no se firma, pero se lee como su firma: `decidir` lo suelta después
      // de mirar la forma y la sesión del evento (`rojoPropio`)
      return f;
    }
    // dejar pasar el freno de los datos; recomendar la historia o descartar no firma nada
    if (sub === 'adhoc' && a[0] === 'allow-data-change') return opaca || (a.includes('--recommends') && a[a.indexOf('--recommends') + 1] === 'pasar') ? 'adhoc-lane:datos' : null;
    // dejar pasar una vez un guardado ajeno al carril que espera sus revisores
    if (sub === 'adhoc' && a[0] === 'allow-foreign-save') return 'adhoc-lane:guardado-ajeno';
    // volver al modo autónomo una ejecución detenida: la decisión del dueño, con o sin --ask-again
    if (sub === 'resume-autonomy') return 'autonomy-resume';
    if (sub === 'adhoc' && /[$`]/.test(a[0] || '')) return SOBRE_CUPO;
    // cerrar la ejecución que la partición de su historia dejó sin objeto: la bandera elige la forma de rutina, y el
    // guion comprueba antes de la firma que la historia se partió después de la apertura
    if (sub === 'clear-session' && a.includes('--lost') && a.includes('--partition')) return LOST_RUN_PARTICION;
    if (sub === 'restore' || (sub === 'clear-session' && a.includes('--lost'))) return 'lost-run';
    // la firma en una variable puede ser cualquiera de las cuatro: cuenta como una, y la forma canónica la niega
    if (sub === 'sign-file' && (opaca || FIRMAS_DE_ARCHIVO.includes(a[0]))) return `escape:${FIRMAS_DE_ARCHIVO.includes(a[0]) ? a[0] : FIRMAS_DE_ARCHIVO[0]}`;
    return null;
  }
  if (guion === 'pipeline.js') {
    const pide = llamada ? markerCommand().lectorDeBanderas(llamada) : con;
    // un subcomando que no se lee hasta correr puede ser `smart-reloop`
    if (sub == null) return llamada && llamada.dudosa && pide('--extra-round') ? 'extra-round' : null;
    if (sub === 'check-count') return pide('--trust-ran') ? 'escape:trust-ran' : null;
    return ['smart-reloop', 'advisors'].includes(sub) && pide('--extra-round') ? 'extra-round' : null;
  }
  // preparar la prueba con navegador o decirle que no ya no es una firma: lo decide la historia
  if (guion === 'e2e-setup.js') return null;
  if (guion === GUION_DE_CONTROL || guion === ENTRADA_DE_CONTROL) return sub === 'approve' ? 'control-change' : null;
  if (guion === 'delegated-signing.js') return sub === 'confirm-designation' ? DESIGNACION : null;
  return null;
}

/** Los llamados a e2e-setup.js, al guion de los controles (o su entrada de node) y a delegated-signing.js de un comando (los de marker.js los lee marker-command.js). */
function llamadosSueltos(comando, hondo = 0) {
  const fuera = [];
  if (hondo > 3 || !/e2e-setup|run-base-controls|delegated-signing/i.test(comando)) return fuera;
  const t = markerCommand().tramos(String(comando), 'bash');
  for (const tr of t.tramos) {
    const w = tr.palabras;
    for (let i = 0; i < w.length; i++) {
      const b = base(w[i].texto);
      if (b === 'e2e-setup.js' || b === GUION_DE_CONTROL || b === ENTRADA_DE_CONTROL || b === 'delegated-signing.js') {
        const prog = base(w[0].texto);
        if (i === 0 || (i === 1 && (NODES.has(prog) || SHS.has(prog)))) fuera.push({ guion: b, sub: (w[i + 1] && w[i + 1].texto) || null, args: w.slice(i + 2).map((x) => x.texto) });
        break;
      }
      // un texto con espacios es un comando sólo si lo corre una consola (`bash -c '…'`, `eval '…'`); un mensaje
      // (`git commit -m '…'`) que nombra la firma no la pide
      const ant = i > 0 ? w[i - 1].texto : '';
      const consola = w.slice(0, i - 1).some((x) => CONSOLAS.has(base(x.texto)));
      if (/\s/.test(w[i].texto) && ((consola && /^-(?:[a-z]*c[a-z]*|command)$/i.test(ant)) || base(w[0].texto) === 'eval')) fuera.push(...llamadosSueltos(w[i].texto, hondo + 1));
    }
  }
  for (const s of t.subs) fuera.push(...llamadosSueltos(s, hondo + 1));
  return fuera;
}

/**
 * Las firmas `guion` que pide el comando, en cualquier forma (la canónica o una escondida que el freno ve). Si el lector
 * del comando se cae y el comando nombra un guion de firma, la lista vuelve vacía con `ilegible: true`: no se sabe qué
 * pide, y eso se niega. `topes`: los del camino corto que rigen (`{ delegado, maximo }`); sin ellos, se leen.
 */
function firmasDelComando(comando, topes = null, donde = null) {
  const ids = [];
  try {
    for (const l of markerCommand().llamadas(String(comando))) {
      const id = firmaDeLlamado(`${l.guion}.js`, l.sub, l.args || [], l, topes, donde);
      if (id) ids.push(id);
    }
    for (const l of llamadosSueltos(comando)) {
      const id = firmaDeLlamado(l.guion, l.sub, l.args, null, topes, donde);
      if (id) ids.push(id);
    }
  } catch (_) {
    return Object.assign([], { ilegible: [...GUIONES].some((g) => String(comando).includes(g.replace(/\.(js|sh)$/, ''))) });
  }
  return [...new Set(ids)];
}

/** La firma que pide el comando en forma canónica, con sus palabras; null si no la tiene. */
function canonicaDe(comando, topes = null, donde = null) {
  const palabras = canonica(comando);
  if (!palabras) return null;
  const id = firmaDeLlamado(base(palabras[0]), palabras[1], palabras.slice(2), null, topes, donde);
  return id ? { id, palabras } : null;
}

/**
 * La sesión que nombra el comando de `firma` (palabras desde el guion) cuando el guion actúa sobre ella, o null.
 * Sólo `clear-session <sesión> --lost`: cierra la ejecución de esa sesión. `restore <sesión>` rearma esa ejecución en
 * la sesión que corre el comando, que es su destino.
 */
function sesionNombrada(firma, palabras) {
  return (firma === 'lost-run' || firma === LOST_RUN_PARTICION) && palabras && palabras[1] === 'clear-session' ? String(palabras[2] || '') : null;
}

/** El valor de `--for-session`, separado o con `=`; null si no está. */
function forSessionDe(palabras) {
  if (!palabras) return null;
  const i = palabras.indexOf('--for-session');
  if (i >= 0) return palabras[i + 1] || '';
  const conIgual = palabras.find((w) => String(w).startsWith('--for-session='));
  return conIgual ? conIgual.slice('--for-session='.length) : null;
}

/**
 * La sesión destino: la que nombra el comando si la firma actúa sobre ella; si no, `--for-session <id>` en el comando
 * canónico, o la del pedido. `--for-session=<id>` no la elige (el guion no lo lee así), sólo tiene que coincidir.
 */
function destinoDe(palabras, sesion, firma) {
  const nombrada = sesionNombrada(firma, palabras);
  if (nombrada !== null) return nombrada;
  const i = palabras ? palabras.indexOf('--for-session') : -1;
  return i >= 0 ? palabras[i + 1] || '' : sesion;
}

/**
 * ¿El escape por variable viene a la vista, una vez? La asignación literal al principio del comando, o un primer tramo
 * `export NOMBRE=valor` seguido de otro comando: cada comando de la consola corre en su propio shell, así que es la misma
 * asignación, y el dueño ve el nombre y el valor en la ventana igual.
 */
function variableALaVista(nombre, valor, comando) {
  let t;
  try { t = markerCommand().tramos(String(comando), 'bash'); } catch (_) { return false; }
  if (!t.tramos.length) return false;
  const w = t.tramos[0].palabras;
  const exportada = w.length === 2 && w[0].literal && w[0].texto === 'export' && t.tramos.length > 1 && t.tramos[1].tras !== '|';
  if (exportada) {
    if (!w[1].literal || w[1].texto !== `${nombre}=${valor}` || !t.tramos[1].palabras.length) return false;
  } else {
    let i = 0;
    let esta = false;
    for (; i < w.length && /^[A-Za-z_]\w*=/.test(w[i].texto); i++) {
      if (!w[i].literal) return false;
      if (w[i].texto === `${nombre}=${valor}`) esta = true;
    }
    if (!esta || i >= w.length) return false;
  }
  const veces = String(comando).match(new RegExp(`(^|[^\\w])${escRe(nombre)}(?![\\w])`, 'g')) || [];
  return veces.length === 1;
}

/** ¿El escape con nombre viene en su forma de siempre (el comando de marker.js o pipeline.js, canónico)? */
function nombreALaVista(comando) {
  const p = canonica(comando);
  return !!p && ['marker.js', 'pipeline.js'].includes(base(p[0]));
}

// mergear salteando la cola y la CI de main (regla GIT-C5): la pide el freno, no un guion
const MERGE_BYPASS = 'escape:merge-bypass';
/** ¿El comando trae la forma que saltea la CI, y entera a la vista? Lo decide el mismo lector que el freno. */
function mergeALaVista(comando) {
  let hs;
  try { hs = require('./ci-bypass.js').leer(comando); } catch (_) { return false; }
  return hs.length > 0 && hs.every((h) => h.legible);
}
// encolar o mergear un pedido de alguien de afuera del equipo (regla GIT-C7): la pide el freno, no un guion
const PEDIDO_DE_AFUERA = 'escape:external-pr';
/** ¿El comando trae sus pedidos enteros a la vista? Lo decide el mismo lector que el freno. */
function pedidoDeAfueraALaVista(comando) {
  try { return require('./external-pr.js').aLaVista(comando); } catch (_) { return false; }
}
// cambiar a dónde apunta origin (regla GIT-C8, T-546): la pide el freno, sólo para el `set-url` de origin escrito solo
const CAMBIO_DE_ORIGIN = 'escape:origin-change';
/** ¿El comando es el cambio de origin a la vista, con su dirección escrita? El mismo lector que el freno y el cuadro. */
function cambioDeOriginALaVista(comando) {
  try { return Boolean(require('./signature-sources.js').direccionDelCambioDeOrigin(comando)); } catch (_) { return false; }
}
// cambiar la configuración global de git (regla GIT-C9): la pide el freno, sólo para el `git config --global` escrito solo
const CONFIG_GLOBAL = 'escape:global-git-config';
/** ¿El comando es el cambio de la configuración global a la vista? El mismo lector que el freno y el cuadro. */
function configGlobalALaVista(comando) {
  try { return Boolean(require('./signature-sources.js').cambioDeLaConfigGlobal(comando)); } catch (_) { return false; }
}
// cerrar una ejecución con un control en rojo (regla ESC-C3): la pide el freno ante `marker.js clear`, `clear-session` o el
// paso de la historia a review o done. Escrita a la vista, va a la lista del dueño como las demás (T-577)
const CERRAR_LA_EJECUCION = 'escape:cerrar-la-ejecucion';
const SUB_DEL_CIERRE = new Set(['clear', 'clear-session', 'update-story-status']);
/** ¿El comando es el cierre de una ejecución escrito a la vista, con su subcomando? Sin forma canónica, no. */
function cierreALaVista(comando) {
  let p = null;
  try { p = canonica(comando); } catch (_) { p = null; }
  return !!p && base(p[0]) === 'marker.js' && SUB_DEL_CIERRE.has(p[1]);
}
// las firmas del freno cuyo comando no es un guion: su renglón lleva las palabras del comando a la vista
const DEL_COMANDO_A_LA_VISTA = { [CAMBIO_DE_ORIGIN]: cambioDeOriginALaVista, [CONFIG_GLOBAL]: configGlobalALaVista, [CERRAR_LA_EJECUCION]: cierreALaVista };
/**
 * El renglón del registro común de firmas cuando la persona aprobó con un click o un «aprobado». Con la ventana no hay
 * renglón: el freno no ve el Sí. Si no se puede escribir, la firma ya se dio: avisa por el registro de fallos del freno.
 */
function anotarMergeBypass({ via, sesion, destino, comando, casa, ahora, remotoConocido, lanzarAviso = lanzarAvisoDeFirma, firma: MERGE_BYPASS = 'escape:merge-bypass' }) {
  let quien = null;
  try { quien = os.userInfo().username; } catch (_) { quien = null; }
  const remoto = controlRemotoDeLaFirma({ via, sesion, remotoConocido, casa });
  let r;
  try {
    r = require('./signature-log.js').appendSignature({ signature: MERGE_BYPASS, via: VIA_COMUN[via] || via, signer: quien, orderedBy: sesion, target: destino,
      reason: una(comando, 200), source: 'owner-window.js', remoteControl: remoto, home: casa, now: ahora });
  } catch (e) { r = { ok: false, error: e.message }; }
  avisarFirmaDelFreno({ firma: MERGE_BYPASS, via, sesion, destino, casa, ahora, remoto, lanzarAviso });
  if (r && r.ok) return;
  try { fs.appendFileSync(path.join(stateDir(casa), 'hook-errors.log'), `[${new Date(ahora).toISOString()}] owner-window: la firma merge-bypass se dio y no quedó en el registro común (${(r && r.error) || 'sin respuesta'})\n`); } catch (_) { /* sin registro tampoco */ }
}

// --- los textos ---------------------------------------------------------------------------------------------------

function storyDe(casa, destino) {
  let m;
  try { m = marcadorEn(path.join(stateDir(casa), 'active', `${destino}.json`)); } catch (_) { return 'su marcador no se puede leer'; }
  if (!m) return 'sin ejecución abierta';
  return m.storyId || (m.storyPath ? path.basename(m.storyPath) : null) || 'sin story en su ejecución';
}

/** La corrida abierta de la sesión `destino` (`{ storyId, startedAt }`), o null sin marcador: la que vio el dueño. */
function corridaDelMarcador(m) {
  return m && m.storyId ? { storyId: String(m.storyId), startedAt: m.startedAt || null } : null;
}
/**
 * El marcador de una sesión leído de `ruta`: null si no existe; si existe y no se puede leer, lanza (un marcador roto no
 * es «sin ejecución abierta»).
 */
function marcadorEn(ruta) {
  let texto;
  try { texto = fs.readFileSync(ruta, 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw new Error(`no pude leer el marcador ${path.basename(ruta)} (${e.code || e.message})`);
  }
  try { return JSON.parse(texto); } catch (_) { throw new Error(`no pude leer el marcador ${path.basename(ruta)} (no es JSON)`); }
}
// ilegible, la corrida queda anotada como tal: después no coincide con ninguna y la firma no pasa
function corridaDe(casa, destino) {
  try { return corridaDelMarcador(marcadorEn(path.join(stateDir(casa), 'active', `${destino}.json`))); } catch (_) { return { ilegible: true }; }
}

/**
 * «Qué hace» de las firmas sin fuente propia (signature-sources.js): sobre qué actúa el pedido, en palabras y sacado del
 * comando (`sobreQueActua`), para que no se firme a ciegas (`{ linea, detalle }`; el comando entero va al detalle del
 * cuadro). La designación y `sign-file` tienen su texto propio.
 */
function detalleDe(id, comando, palabras, cwd, casa) {
  const { recortar } = require('./owner-approvals.js');
  if (id === DESIGNACION) {
    try {
      const v = require(path.join(LIB, 'critical-waivers.js')).designacionVigente({ dir: stateDir(casa === undefined ? casaDeLaCuenta() : casa) });
      // con una pendiente, confirm-designation confirma ésa: el cuadro la nombra (historia 8.314)
      const d = v && !v.error && v.pendiente ? v.pendiente : v;
      if (d && !d.error) {
        return { linea: `la sesión designada: «${recortar(d.rol, 60)}» (${String(d.sesion).slice(0, 8)}), desde ${d.ts}, ${d.cita ? `con la frase «${recortar(d.cita, 200)}»` : 'por click'}`,
          detalle: [`Designada: ${d.sesion}`, ...(d.cita ? [`La frase: ${String(d.cita).replace(/\s+/g, ' ').trim()}`] : [])] };
      }
    } catch (_) { /* sin leerla, el comando; el guion la vuelve a leer y niega si no está */ }
  }
  if (palabras && palabras[1] === 'sign-file' && palabras[3]) {
    // la consola expande la tilde antes de correr el guion: el detalle dice la ruta que se va a firmar
    const tilde = /^~(?=[\\/]|$)/.test(palabras[3]) ? os.homedir() + palabras[3].slice(1) : palabras[3];
    const real = rutaReal(tilde, cwd);
    return { linea: `sobre el archivo ${path.basename(real || palabras[3])}`, detalle: [`El archivo: ${real}`] };
  }
  return { linea: require('./signature-sources.js').sobreQueActua(palabras, comando), detalle: [] };
}

/**
 * Los criterios que pide eximir un `runtime-waiver` canónico, para la ventana: cada uno con su texto, por qué no se
 * prueba en vivo y qué lo cubre. Sin `--acs`, todos los pendientes de firma. `{ texto }`, o `{ error }` si no se pueden
 * mostrar: sin ellos el dueño firmaría a ciegas.
 */
function criteriosDelPedido(palabras, cwd, { casa, destino, sesion, memo } = {}) {
  // en una misma consulta del freno el cuadro y el detalle piden lo mismo: calcular la matriz tarda segundos
  const clave = JSON.stringify([palabras, cwd, casa, destino, sesion]);
  if (memo && memo.has(clave)) return memo.get(clave);
  const c = criteriosSinMemo(palabras, cwd, { casa, destino, sesion });
  if (memo) memo.set(clave, c);
  return c;
}

function criteriosSinMemo(palabras, cwd, { casa, destino, sesion }) {
  const story = palabras[2] && !palabras[2].startsWith('-') ? palabras[2] : '';
  if (!story) return { error: 'el comando no nombra la historia: sin sus criterios a la vista no se firma' };
  const wd = require(path.join(LIB, 'waiver-display.js'));
  // pedida para otra sesión, la historia es la de la corrida de esa sesión: el guion firma sobre ella, y una ruta
  // relativa se lee desde su repo, como la leen marker.js y la muestra de criterios
  let m = null;
  if (destino && destino !== sesion) {
    try { m = marcadorEn(path.join(stateDir(casa), 'active', `${destino}.json`)); } catch (e) { return { error: e.message }; }
    if (!m) return { error: `la sesión ${destino} no tiene una ejecución abierta` };
  }
  // `--batch <tanda>` vale sólo sin corrida abierta en la sesión de la firma: con una, el guion mide la tanda de la corrida
  const k = palabras.indexOf('--batch');
  const tanda = k >= 0 ? String(palabras[k + 1] || '') : null;
  if (tanda !== null && (!tanda || tanda.startsWith('-'))) return { error: '--batch no dice qué tanda: sin ella no sé qué criterios se firman' };
  if (tanda !== null) {
    // la corrida de la sesión de la firma, como la lee el guion (un marcador con su historia)
    const quien = destino || sesion;
    let abierta = m;
    if (!abierta && quien && SESION.test(quien)) {
      try { abierta = marcadorEn(path.join(stateDir(casa), 'active', `${quien}.json`)); } catch (e) { return { error: e.message }; }
    }
    if (abierta && abierta.storyId) return { error: `hay una ejecución abierta en la sesión ${quien}, y manda la tanda de la ejecución: pedila sin --batch` };
  }
  const abs = path.isAbsolute(story) ? story : path.resolve((m && m.repoPath) || cwd || process.cwd(), story);
  if (!fs.existsSync(abs)) return { error: `no encuentro la historia ${una(abs, 200)}: sin sus criterios a la vista no se firma` };
  if (m && !wd.esLaDelMarcador(abs, m)) return { error: `${path.basename(abs)} no es la historia de la ejecución de la sesión ${destino}` };
  // la corrida con la que firma el guion: la de la sesión destino o, sin destino, la de la sesión que firma (de esa misma
  // historia). Con ella, el cuadro mide la misma tanda que el guion
  let corrida = m;
  if (!corrida && !tanda && sesion && SESION.test(sesion)) {
    try { corrida = marcadorEn(path.join(stateDir(casa), 'active', `${sesion}.json`)); } catch (_) { corrida = null; }
    if (corrida && !(corrida.storyId && wd.esLaDelMarcador(abs, corrida))) corrida = null;
  }
  const i = palabras.indexOf('--acs');
  // en orden: la fuente de la huella y la pregunta no cambian con el orden en que se escribieron
  const pedidos = i >= 0 ? [...new Set(String(palabras[i + 1] || '').split(',').map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n > 0))].sort((a, b) => a - b) : null;
  if (pedidos && !pedidos.length) return { error: '--acs no dice qué criterios: sin ellos a la vista no se firma' };
  let c;
  try {
    // con --batch, la matriz de esa tanda, la misma que mide el guion (waiver-display.js matrixForSignature); con --acs,
    // sólo los humos de esos criterios, para decidir dentro del reloj del freno: el criterio sale igual que en el guion.
    // Los humos, del gates.log de la casa del cuadro: la del guion que firma, aunque el proceso tenga otra
    const gatesLogPath = casa === undefined ? null : path.join(stateDir(casa), 'gates.log');
    const medida = tanda ? wd.matrixForSignature(abs, null, { batch: tanda, acs: pedidos, gatesLogPath })
      : corrida ? wd.matrixForSignature(abs, corrida, { acs: pedidos, gatesLogPath }) : null;
    if (tanda && medida && !medida.structuralError && !medida.batch) {
      const porQue = (medida.warnings || []).find((w) => /mido todas las tandas/.test(w));
      return { error: `no pude medir sólo la tanda ${tanda}${porQue ? ` (${una(porQue, 200)})` : ''}` };
    }
    const deOtra = medida && !medida.structuralError ? (pedidos || []).filter((n) => !(medida.acs || []).includes(n)) : [];
    if (deOtra.length) return { error: `el AC ${deOtra.join(', ')} no es de la tanda ${tanda}: se firma con la suya` };
    c = medida && medida.structuralError ? { error: medida.structuralError } : wd.criteriosDe(abs, pedidos || [], medida, { gatesLogPath });
    if (!c.error && !pedidos) c = wd.criteriosDe(abs, c.matrix.notVerifiable || [], c.matrix);
  } catch (e) { return { error: `no pude armar los criterios (${una((e && e.message) || String(e), 200)})` }; }
  if (c.error) return { error: `no pude armar los criterios: la matriz no computa (${una(c.error, 200)})` };
  // Sin la corrida ni --batch, en una historia partida en tandas, la matriz mide todas: los criterios SIN CORRER de las
  // otras tandas hacen que el guion niegue la firma (marker-signatures.js pedidoDeFirma) después del click. El cuadro lo
  // dice antes y no se arma. La mide entera, como el guion (con --acs, el cuadro midió sólo esos)
  let tieneTandas = false;
  try { tieneTandas = /^pipelines:/m.test((/^---\r?\n([\s\S]*?)\r?\n---/.exec(fs.readFileSync(abs, 'utf8')) || [])[1] || ''); } catch (_) { tieneTandas = false; }
  if (!tanda && !corrida && tieneTandas) {
    let completa = c.matrix;
    if (pedidos) { try { completa = wd.matrixForSignature(abs, null, { gatesLogPath: casa === undefined ? null : path.join(stateDir(casa), 'gates.log') }); } catch (_) { completa = null; } }
    const sinCorrer = completa && !completa.structuralError ? (completa.notRun || []) : [];
    if (sinCorrer.length) {
      return { error: `el comando se va a negar: hay criterios SIN CORRER que no se pueden eximir: AC ${sinCorrer.map((n) => `#${n}`).join(', ')}. `
        + 'Sin la ejecución se miden todas las tandas: si son de otra tanda, pedila con --for-session <la sesión de la ejecución> o con --batch <la tanda>.' };
    }
  }
  const faltan = (pedidos || []).filter((n) => !c.lista.some((x) => x.ac === n));
  // el motivo de cada uno, el mismo que da el guion de la firma: uno sin correr no se exime, lo corre el agente
  const porQueNo = (n) => {
    const a = c.matrix.perAc && c.matrix.perAc[n];
    if ((c.matrix.notRun || []).includes(n)) return `el AC ${n} está SIN CORRER: un criterio sin correr no se exime, lo corre el agente`;
    if (!a) return `el AC ${n} no es un criterio de la historia`;
    if (a.verdict === 'RUNTIME') return `el AC ${n} ya corrió en vivo: no hace falta eximirlo`;
    if (a.verdict === 'WAIVED-USER') return `el AC ${n} ya está eximido`;
    if (a.verdict === 'COVERED-NIGHTLY') return `el AC ${n} ya lo cubre la noche, que corrió en verde su prueba: no hace falta eximirlo`;
    return `el AC ${n} está ${a.verdict} y no declarado imposible de probar en vivo con su prueba (runtime_not_verifiable): no es un criterio pendiente de firma`;
  };
  if (faltan.length) return { error: `${faltan.map(porQueNo).join('; ')} en ${path.basename(abs)}` };
  if (!c.lista.length) return { error: `${path.basename(abs)} no tiene criterios pendientes de firma${tanda ? ` en la tanda ${tanda}` : ''}` };
  return { lista: c.lista, historia: abs, texto: textoDeLosCriterios(c.lista), ...(tanda ? { tanda: c.matrix.batch } : {}) };
}

// lo medido y la cota de un criterio con cota (`medida`, de waiver-display.js); nada en uno sin marca
const loMedido = (x) => (x && x.medida ? `; lo medido: ${una(x.medida, 120)}` : '');

/** Los criterios a eximir de un `runtime-waiver`, en una línea, para el texto de la ventana. */
function textoDeLosCriterios(lista) {
  return `los criterios a eximir: ${lista.map((x) => `AC ${x.ac}: ${una(x.text || '(sin texto en la historia)', 300)} · por qué no se prueba en vivo: ${una(x.reason || '(sin razón declarada)', 200)} · lo cubre: ${una(x.coveredBy || '(ninguna prueba declarada)', 100)}${x.medida ? ` · lo medido: ${una(x.medida, 120)}` : ''}`).join(' | ')}`;
}

/** El comando de la terminal; para un guion, con la sesión: en la terminal del dueño no hay variable de sesión. */
function terminalDe(ids, sesion) {
  const t = [...new Set(ids.map((id) => (firmaDe(id) || {}).terminal).filter(Boolean))].join(' · ');
  const guion = ids.some((id) => (firmaDe(id) || {}).kind === 'guion');
  return t && guion && sesion && SESION.test(sesion) ? `${t}, con --for-session ${sesion}` : t;
}
// lo irreversible: sigue en la terminal aunque la persona apruebe en la pestaña, porque no tiene vuelta atrás
const TERMINAL_SIEMPRE = new Set(ONLY_IN_TERMINAL);
const vaATerminal = (ids) => ids.some((id) => TERMINAL_SIEMPRE.has(id) || ((firmaDe(id) || {}).covers || []).some((c) => TERMINAL_SIEMPRE.has(c)));

// la razón que declaró un criterio para no probarse en vivo, o null si no declaró ninguna
const SIN_RAZON = '(sin razón declarada)';
const razonDeclarada = (x) => { const r = una(x && x.reason); return r && r !== SIN_RAZON ? r : null; };
// cuánto entra en lo que se aprueba: owner-approvals.js `cuadroDe` lo corta ahí, antes de sumarle «¿» y «?»
const LARGO_DE_LO_QUE_SE_APRUEBA = 200;

/**
 * Lo que se aprueba en el cuadro de `runtime-waiver`, con la razón que declararon sus criterios: la que comparten todos,
 * o que cada uno tiene la suya. La razón se recorta antes que el cuadro, así el corte no se come la comilla que la cierra.
 * Con `tanda` (la firma sin corrida con `--batch`), la nombra: sus criterios son los que se miden.
 */
function queDeLaExcepcion(lista, tanda = null) {
  const nums = [...new Set(lista.map((x) => x.ac))].sort((a, b) => a - b);
  const acs = nums.length > 1 ? `los AC ${nums.slice(0, -1).join(', ')} y ${nums[nums.length - 1]}` : `el AC ${nums[0]}`;
  const inicio = `aceptar sin prueba en vivo ${acs.length > 80 ? `${nums.length} criterios` : acs}${tanda ? ` de la tanda ${una(tanda, 60)}` : ''}`;
  const razones = [...new Set(lista.map(razonDeclarada))];
  if (razones.length > 1) return `${inicio}, cada uno por la razón que declaró`;
  if (razones[0] === null) return `${inicio}, sin razón declarada`;
  const lugar = LARGO_DE_LO_QUE_SE_APRUEBA - `${inicio}, porque «»`.length;
  return `${inicio}, porque «${require('./owner-approvals.js').recortar(razones[0], lugar)}»`;
}

// el renglón de un criterio de `runtime-waiver` como entra en la fuente de la huella: no cambia (un click ya dado sigue
// atado a lo mismo). La razón va primero, porque el renglón se corta y, al final, no llegaba a verse. En un criterio con
// cota, lo medido va al final: un click sobre otra medición no vale para la nueva; sin cota, el renglón es el de siempre
const renglonDeLaExcepcion = (x) => `AC ${x.ac}: por qué no se prueba en vivo: ${una(razonDeclarada(x) || 'sin razón declarada', 150)}; lo cubre: ${una(x.coveredBy || '(ninguna prueba declarada)', 60)}; el criterio: ${una(x.text || '(sin texto en la historia)', 200)}${loMedido(x)}`;

/** Las palabras sin `--for-session <sesión>`: el destino no cambia lo que se firma, sólo para quién. */
function sinForSession(palabras) {
  const i = palabras.indexOf('--for-session');
  return palabras.filter((w, k) => i < 0 || (k !== i && k !== i + 1));
}

/**
 * La historia de un `runtime-waiver` por su ruta real, o null. Una ruta absoluta, la suya; una relativa cuenta sólo si da
 * el mismo archivo desde la carpeta del pedido y desde el repo de la ejecución de la sesión destino, que es de donde la
 * lee el guion (`marker.js` `resolveStoryPath`): si no, el cuadro y el guion podrían leer historias distintas.
 */
function historiaDelPedido(palabras, { cwd, casa, destino } = {}) {
  const story = palabras && palabras[1] === 'runtime-waiver' && palabras[2] && !String(palabras[2]).startsWith('-') ? String(palabras[2]) : null;
  if (!story) return null;
  if (path.isAbsolute(story)) return real(story);
  let m = null;
  try { m = casa === undefined || !destino ? null : marcadorEn(path.join(stateDir(casa), 'active', `${destino}.json`)); } catch (_) { m = null; }
  const bases = [...new Set([cwd || process.cwd(), (m && m.repoPath) || cwd || process.cwd()])];
  const reales = bases.map((b) => real(path.resolve(b, story)));
  return reales.every((r) => r && r === reales[0]) ? reales[0] : null;
}

/**
 * La carpeta de `--repo` de un pedido, resuelta como la lee el guion (adhoc-list.js `rutaDelRepo`): `~/…` contra la casa
 * de la cuenta (`casa`), una relativa contra la carpeta del pedido; después, su ruta real, y si no existe, la ruta
 * resuelta tal cual (como una absoluta que no existe). null si no se puede resolver sin la terminal (`~usuario`, `~+`):
 * sin forma canónica, el pedido se pregunta de nuevo.
 */
function repoDelPedido(ruta, { cwd, casa } = {}) {
  if (!ruta) return null;
  // sin forma canónica si no se resuelve (un `~` sin la casa de la cuenta, una forma que sólo expande la terminal)
  const r = rutaDelRepoDeLaCuenta(String(ruta), { cwd: cwd || process.cwd(), casa });
  if (!r.ruta) return null;
  return real(r.ruta) || r.ruta;
}

/**
 * `--repo` resuelto como lo resuelve el guion (`rutaDelRepo` de adhoc-list.js), con `~` contra `casa` y, sin ella,
 * contra la casa de la cuenta: nunca la del proceso, que puede ser otra. La usan el cuadro, la lista de firmas y la
 * delegación. Sin poder leer la casa de la cuenta, una ruta con `~` es un problema; las demás no la usan.
 * `cuenta`: de dónde sale la casa de la cuenta (para las pruebas). Devuelve `{ ruta }` o `{ problema }`.
 */
function rutaDelRepoDeLaCuenta(dicha, { cwd = null, casa, cuenta = casaDeLaCuenta } = {}) {
  const d = String(dicha);
  let deLaCuenta = casa;
  if (!deLaCuenta && d.startsWith('~')) {
    try { deLaCuenta = cuenta(); } catch (e) { return { problema: `--repo con «~»: ${(e && e.message) || 'no pude leer la casa de la cuenta'}` }; }
  }
  return require(path.join(LIB, 'adhoc-list.js')).rutaDelRepo(d, { cwd, casa: deLaCuenta || undefined });
}

/**
 * La forma canónica de un pedido (palabras desde el guion, sin `--for-session`), o null si no la tiene. Cambia sólo la
 * escritura, nunca lo que se firma: el guion por su nombre; las palabras sueltas antes de la primera opción, en su lugar
 * (la historia de `runtime-waiver`, por su ruta real, que da `historia`); desde la primera opción, sólo pares `--opcion
 * valor` (el valor sin `-` adelante) y una opción sin valor al final, ordenados por nombre (una repetida conserva el
 * orden de sus valores), con `--acs` como lista ordenada sin repetidos. `--opcion=valor` es otra opción (el guion no la
 * lee igual). Cualquier otra forma (una palabra suelta entre opciones, una opción sin valor en el medio, un valor con `-`
 * adelante, un `--acs` con algo que no es un entero, una historia que no se resuelve) no tiene forma canónica: la duda
 * pregunta de nuevo.
 */
function formaCanonica(palabras, { historia, repo = null } = {}) {
  if (!Array.isArray(palabras) || !palabras.length) return null;
  const w = sinForSession(palabras.map(String));
  let k = 1;
  const prefijo = [base(w[0])];
  while (k < w.length && !w[k].startsWith('-')) { prefijo.push(w[k]); k += 1; }
  if (prefijo[1] === 'runtime-waiver' && prefijo.length > 2) {
    const h = historia || (path.isAbsolute(prefijo[2]) ? real(prefijo[2]) : null);
    if (!h) return null;
    prefijo[2] = h;
  }
  const pares = [];
  while (k < w.length) {
    const nombre = w[k];
    if (!nombre.startsWith('--')) return null;
    const valor = w[k + 1];
    if (valor === undefined) { pares.push([nombre]); k += 1; continue; }
    if (valor.startsWith('-')) return null;
    if (nombre === '--repo') {
      // la misma carpeta escrita relativa o absoluta es el mismo pedido: va su ruta real. Una relativa sin con qué
      // resolverla (`repo`, que da quien arma el cuadro con su carpeta) no tiene forma canónica
      const r = path.isAbsolute(valor) ? (real(valor) || valor) : (repo ? repo(valor) : null);
      if (!r) return null;
      pares.push([nombre, r]);
      k += 2;
      continue;
    }
    if (nombre === '--acs') {
      const partes = valor.split(',').map((x) => x.trim());
      if (!partes.every((x) => /^[1-9]\d*$/.test(x))) return null;
      pares.push([nombre, [...new Set(partes.map(Number))].sort((a, b) => a - b).join(',')]);
    } else pares.push([nombre, valor]);
    k += 2;
  }
  // la firma de un cambio de control por huella firma la huella: con otra base (main avanzó) es el mismo pedido
  const sinBase = firmaPorHuella(w) ? pares.filter((p) => p[0] !== '--base' && p[0] !== '--range') : pares;
  const orden = sinBase.map((p, n) => ({ p, n })).sort((a, b) => (a.p[0] < b.p[0] ? -1 : a.p[0] > b.p[0] ? 1 : a.n - b.n));
  return [...prefijo, ...orden.flatMap((x) => x.p)];
}

/**
 * ¿Es la firma de un cambio de control por huella (`run-base-controls.sh approve --base <rev> --range <base>...<punta>
 * --expect <huella>`, sin `--entries` ni `--file`)? Lo que firma es la lista de archivos con su versión en la punta, y la
 * huella la ata: la base sólo dice desde dónde armarla. Cuando main avanza la base cambia y la huella no, y es el mismo
 * pedido: un solo renglón en la lista de la persona y el mismo cuadro, así su click sirve con cualquiera de las dos
 * bases (T-469). Si la lista cambió, la huella también, y el guion no firma (`--expect`).
 */
function firmaPorHuella(palabras) {
  const w = (palabras || []).map(String);
  if (!esGuionDeControl(w[0]) || w[1] !== 'approve') return false;
  const i = w.indexOf('--expect');
  return i > 1 && /^[0-9a-f]{64}$/.test(w[i + 1] || '') && w.includes('--range') && !w.includes('--entries') && !w.includes('--file');
}

/** La ruta resuelta del archivo de una firma sobre un archivo (`sign-file <firma> <archivo>`), o null. */
function archivoDelPedido(firma, palabras, cwd) {
  if (!String(firma).startsWith('escape:') || !FIRMAS_DE_ARCHIVO.includes(firma.slice('escape:'.length)) || !palabras) return null;
  const i = palabras.indexOf('sign-file');
  const archivo = i >= 0 ? palabras[i + 2] : undefined;
  if (!archivo || archivo.startsWith('--')) return null;
  // una ruta relativa sin la carpeta del pedido no se resuelve contra la de quien dibuja el cuadro: el mismo pedido daría
  // otro sello en cada proceso. Queda el texto, marcado, y el click no vale para el pedido con carpeta
  return path.isAbsolute(archivo) || cwd ? rutaReal(archivo, cwd) : `sin-carpeta:${archivo}`;
}

/**
 * La sesión dueña de un pedido de firma sobre un archivo, si es OTRA: la fila abierta de la lista de firmas con la misma
 * firma y el mismo archivo (su ruta real), pedida para otra sesión. `{ destino, id }` o null. Sin eso, quien repite el
 * comando de esa fila sin `--for-session` (la coordinadora) firmaría a su propio nombre: la constancia no le serviría a la
 * escritura de la sesión dueña y el click del dueño se gastaría para nada. No poder leer la lista no es «no hay»: sale
 * null y el pedido sigue como siempre, sin este aviso.
 */
/** El texto de la negativa de `pedidoDeOtraSesion`, el mismo en el freno y en el guion. */
const sinForSessionDeOtra = (duena) => `ese pedido es de la sesión ${duena.destino} (renglón ${duena.id}): repetí el mismo comando con --for-session ${duena.destino} al final. Sin eso la firma quedaría a nombre de esta sesión y no le serviría a la que va a escribir el archivo`;

function pedidoDeOtraSesion({ firma, palabras, cwd, casa, sesion, lista, ahora = Date.now() }) {
  const archivo = archivoDelPedido(firma, palabras, cwd);
  if (!archivo || archivo.startsWith('sin-carpeta:')) return null;
  let filas;
  try { filas = require('./signature-list.js').abiertos(casa, { ...(lista || {}), ahora }).filas; } catch (_) { return null; }
  const delArchivo = (filas || []).filter((f) => {
    if (!f || f.tipo !== 'firma' || f.firma !== firma || !f.destino) return false;
    let can = null;
    try { can = canonicaDe(f.comando); } catch (_) { can = null; }
    const suyo = can ? archivoDelPedido(firma, can.palabras, f.cwd || null) : null;
    return Boolean(suyo) && suyo === archivo;
  });
  // quien corre tiene su propia fila para ese archivo: el comando le sirve, aunque otra sesión pida lo mismo
  if (delArchivo.some((f) => f.destino === sesion)) return null;
  // entre varias ajenas, siempre la misma: la más vieja (y el id desempata), sea cual sea el orden de la lista
  const ajena = delArchivo.sort((a, b) => (Number(a.at) || 0) - (Number(b.at) || 0) || String(a.id).localeCompare(String(b.id)))[0];
  return ajena ? { destino: String(ajena.destino), id: String(ajena.id) } : null;
}

/** Las sesiones vivas en la copia de `archivo`, salvo `sesion`: las que pueden escribirlo (live-sessions.js). */
function sesionesEnLaCopia({ archivo, casa, sesion }) {
  const vivas = require('./live-sessions.js').others({ root: path.dirname(archivo), selfSessionId: sesion, home: casa === undefined ? casaDeLaCuenta() : casa });
  return vivas.sessions.map((s) => String(s.id)).filter((s) => SESION.test(s));
}

/**
 * La coordinadora que pide para sí una firma sobre un archivo de un repo: la constancia quedaría a su nombre, y ella no
 * escribe en los repos, así que no le serviría a nadie y gastaría el cuadro del dueño. La coordinadora y «dentro de un
 * repo» son los del freno que no la deja escribir (coordination-writes.js): la designada vigente, aun sin confirmar.
 * `{ archivo, sesiones }`, con las sesiones vivas en la copia del archivo (las que lo pueden escribir), o null si quien
 * pide no es la coordinadora o el archivo está fuera de un repo. No poder leer la designación es null.
 */
function coordinadoraSinDestino({ firma, palabras, cwd, casa, sesion, vivas = sesionesEnLaCopia }) {
  const archivo = archivoDelPedido(firma, palabras, cwd);
  if (!archivo || archivo.startsWith('sin-carpeta:')) return null;
  try {
    const cw = require('./coordination-writes.js');
    const home = casa === undefined ? casaDeLaCuenta() : casa;
    const coordinadora = cw.currentCoordinator({ home });
    if (!coordinadora || coordinadora.error || coordinadora.session !== sesion) return null;
    if (!cw.insideRepo(archivo, { home }).inside) return null;
  } catch (_) { return null; }
  let sesiones = [];
  try { sesiones = vivas({ archivo, casa, sesion }); } catch (_) { sesiones = []; }
  return { archivo, sesiones };
}

/** El texto de la negativa de `coordinadoraSinDestino`, el mismo en el freno y en el guion, con el comando exacto. */
function sinForSessionDeLaCoordinadora({ archivo, sesiones }, firma, { casa } = {}) {
  const comando = (id) => `${comoSeFirma(String(firma).replace(/^escape:/, ''), archivo, { casa })} --for-session ${id}`;
  const cual = sesiones.length === 1
    ? `En esa copia trabaja la sesión ${sesiones[0]}; si es la que va a escribir el archivo, corré: ${comando(sesiones[0])}`
    : `${sesiones.length ? `En esa copia trabajan las sesiones ${sesiones.join(', ')}` : 'No encontré una sesión viva en esa copia'}; corré, con la sesión que va a escribir el archivo: ${comando('<sesión>')}`;
  return `la coordinadora no escribe en los repos: sin --for-session la firma quedaría a su nombre y no le serviría a nadie. ${cual}`;
}

// lo que va sin comillas en una palabra que zsh y bash leen igual y sin expandir nada
const SIN_COMILLAS = /[\p{L}\p{N}_./:@%+,=-]/u;
// lo que no se ve o separa de otra forma que un espacio: un comando que lo trae no se lee por palabras
const NO_SE_VE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]|[^\P{Zs} ]/u;

/**
 * ¿La palabra cruda (con sus comillas) se lee igual en zsh y en bash, sin que la consola expanda nada? Sin comillas, sólo
 * letras, dígitos y `_./:@%+,=-`, y un `=` sólo detrás de otro carácter sin comillas que no sea `:` ni `=` (zsh cambia
 * `=ls` por la ruta de `ls`, también en `''=ls`, en `X=a:=ls` y en `export X==ls`); entre comillas simples,
 * cualquier cosa que se vea; entre dobles, sin `$`, comilla invertida, barra invertida ni `!`. Lo demás (un calificador
 * de zsh `(…)`, una tilde, un comodín, una barra invertida) deja el pedido como su texto. `vacia`: un valor vacío vale
 * (el de una asignación).
 */
function palabraSinDudas(raw, { vacia = false } = {}) {
  const w = String(raw);
  if (!w.length) return vacia;
  let q = null;
  // el carácter crudo de antes, si iba sin comillas (null si era una comilla o no hay): zsh expande un `=` sin comillas
  // al principio de la palabra aunque lo precedan comillas vacías (`''=ls`), y en una asignación después de cada `:`
  let antes = null;
  for (const c of w) {
    if (q === "'") { if (c === "'") q = null; antes = null; continue; }
    if (q === '"') { if (c === '"') q = null; else if ('$`\\!'.includes(c)) return false; antes = null; continue; }
    if (c === "'" || c === '"') { q = c; antes = null; continue; }
    if (!SIN_COMILLAS.test(c)) return false;
    if (c === '=' && (antes === null || antes === ':' || antes === '=')) return false;
    antes = c;
  }
  return q === null;
}

/**
 * Las palabras de un comando simple como las lee la consola, con el lector común (shell-parse.js): `{ asignaciones:
 * [[nombre, valor]], palabras }`, sin comillas. El mismo comando escrito con otras comillas o espacios da lo mismo. null
 * si no se puede leer entero y sin dudas: más de un comando, una redirección o un heredoc, una palabra reservada, algo que
 * no se ve o un separador que no es un espacio, o una palabra con algo que la consola interpreta (`palabraSinDudas`). Ahí
 * el pedido sigue siendo su texto, como se escribió.
 */
function palabrasLeidas(comando) {
  try {
    const texto = String(comando == null ? '' : comando);
    if (NO_SE_VE.test(texto.replace(/\t/g, ' '))) return null;
    const sp = require('./shell-parse.js');
    if (sp.heredocs(texto).length) return null;
    const segs = sp.segmentos(texto);
    if (segs.length !== 1 || segs[0].sep) return null;
    const p = sp.parseSimpleCommand(segs[0].texto);
    if (p.redirections.length || p.reserved.length || !p.words.length) return null;
    // el valor de una palabra sin dudas: un solo patrón literal, que se vuelve texto (lo citado `?` llega como `\?`)
    const una = (raw, opts) => {
      if (!palabraSinDudas(raw, opts)) return null;
      const e = sp.expandWord(raw, {});
      const segura = e && !e.unknown && !e.glob && !e.undecidable && !e.exhausted && !(e.substitutions || []).length && e.patterns.length === 1 && sp.patternIsLiteral(e.patterns[0]);
      return segura ? sp.patternToLiteral(e.patterns[0]) : null;
    };
    const asignaciones = [];
    for (const a of p.assignments) {
      if (a.array || a.element || a.builtin || a.op !== '=') return null;
      const v = una(a.raw, { vacia: true });
      if (v === null) return null;
      asignaciones.push([a.name, v]);
    }
    const palabras = [];
    for (const w of p.words) {
      const v = una(w);
      if (v === null) return null;
      palabras.push(v);
    }
    return { asignaciones, palabras };
  } catch (_) { return null; }
}

// una palabra leída como se la vuelve a escribir para la consola: entre comillas simples si leería otra cosa
// (un `=` detrás de `:` o de otro `=` también va citado: zsh lo expandiría, como en `palabraSinDudas`)
const palabraParaLaConsola = (w) => (w.length && /^[\p{L}\p{N}_./:@%+,-][\p{L}\p{N}_./:@%+,=-]*$/u.test(w) && !/[:=]=/.test(w) ? w : `'${String(w).replace(/'/g, "'\\''")}'`);
// el comando leído, escrito de nuevo: las asignaciones con su valor citado aparte (`X='a b' cmd`, no `'X=a b' cmd`)
// El programa con un `=` va citado: sin comillas se leería como una asignación
const comandoLeido = (l) => [...l.asignaciones.map(([n, v]) => `${n}=${palabraParaLaConsola(v)}`),
  ...l.palabras.map((w, k) => (k === 0 && w.includes('=') ? `'${w.replace(/'/g, "'\\''")}'` : palabraParaLaConsola(w)))].join(' ');

/**
 * El cuadro de opciones de una firma, armado por este módulo y no por el agente (owner-approvals.js `cuadroDe`). El mismo
 * pedido da el mismo cuadro: la huella y el comando que se muestra salen de su forma canónica (`formaCanonica`), sin la
 * ruta del guion ni `--for-session`, así da igual si lo corre la sesión destino o la coordinadora y en qué orden escribió
 * las opciones. Sin forma canónica, de las palabras que lee la consola (`palabrasLeidas`): el mismo comando con otras
 * comillas o espacios da el mismo cuadro. Si no se puede leer entero, del texto como se escribió.
 * `{ pregunta, sello, opciones }` o `{ error }`.
 */
function cuadroPara({ firma, comando, palabras, destino, cwd, casa, sesion, corre = sesion, memo }) {
  const s = firmaDe(firma);
  if (!s) return { error: `«${firma}» no es una firma` };
  const sinDestino = palabras ? sinForSession(palabras) : null;
  // sin las palabras de un guion (un escape), las del lector común: la sesión que repite el comando con otras comillas
  // (owner-next se lo da con comillas en cada palabra) recibe el mismo cuadro, y el click que ya dio el dueño le sirve
  const leidas = sinDestino ? null : palabrasLeidas(comando);
  const literal = sinDestino ? [base(sinDestino[0]), ...sinDestino.slice(1)].join(' ') : leidas ? comandoLeido(leidas) : String(comando).trim();
  const canon = sinDestino ? formaCanonica(sinDestino, { historia: historiaDelPedido(sinDestino, { cwd, casa, destino }), repo: (v) => repoDelPedido(v, { cwd, casa }) }) : null;
  // lo que entra en la pregunta: el pedido en su forma canónica, o el texto si no la tiene
  const texto = canon ? canon.join(' ') : literal;
  // y en la huella, con su marca: un click dado a un sello de antes (sobre el texto) no se toma, aunque el comando ya
  // viniera en orden. Lo leído va como lista: una palabra con un espacio no son dos, y una asignación no es una palabra
  // (`'X=1' cmd` corre un programa llamado `X=1`). Si no, la de siempre
  const delPedido = canon ? JSON.stringify(['forma-canonica', ...canon]) : leidas ? JSON.stringify(['palabras-leidas', leidas.asignaciones, leidas.palabras]) : literal;
  let m = null;
  try { m = casa === undefined || !destino ? null : marcadorEn(path.join(stateDir(casa), 'active', `${destino}.json`)); } catch (_) { m = null; }
  const fuentes = require('./signature-sources.js');
  // un escape no trae las palabras de un guion de firma; el rojo esperado las necesita para mostrar los criterios de la
  // matriz, o el control y sus pruebas (con la firma de cerrar como deuda), y las lee del comando sin envolturas
  // (envuelto, la fuente no tiene qué mostrar y no hay cuadro). El pedido de afuera no es un guion del arnés: su fuente
  // lee el comando entero con el lector del freno
  const palabrasDeLaFuente = palabras || (['escape:rojo-esperado-de-la-matriz', 'escape:cerrar-como-deuda'].includes(firma) ? canonica(comando) : null);
  // el cuadro dice el tope con la misma lectura que usa el freno para decidir
  // `corre`, la sesión que corre el pedido (la de la ventana, o la que guarda la fila de la lista): con `--for-session` de
  // sí misma, la lista se resuelve en su carpeta, como en el guion
  let partes = fuentes.partesDe({ firma, palabras: palabrasDeLaFuente, comando, cwd, marcador: m, estado: casa === undefined ? null : stateDir(casa), destino, topes: topesDelCaminoCorto(casa), casa, sesion: corre });
  // una fuente que dice que no hay nada que firmar: sin cuadro, el pedido se niega
  if (partes && partes.error) return { error: partes.error };
  if (firma === 'runtime-waiver') {
    const c = criteriosDelPedido(palabras, cwd, { casa, destino, sesion, memo });
    if (c.error) return { error: c.error };
    const lineas = c.lista.map(renglonDeLaExcepcion);
    // la fuente, con el renglón de siempre; lo que se ve, sin cortes por campo (el cuadro corta el renglón entero). Con
    // tanda, la fuente la suma: el click dado a una tanda no vale para otra
    partes = { criterios: c.lista.map((x) => x.ac), queHace: lineas, queHaceALaVista: c.lista.map(renglonALaVista), completo: c.historia,
      completoEnPalabras: m && m.storyId ? fuentes.laHistoria(m) : `la historia ${path.basename(c.historia)}`,
      fuente: [...(c.tanda ? [`la tanda: ${c.tanda}`] : []), ...lineas].join('\n'), que: queDeLaExcepcion(c.lista, c.tanda) };
  }
  let delComando = [];
  if (!partes) {
    const d = detalleDe(firma, texto, palabras, cwd, casa);
    // el renglón ya viene en palabras y nombra sobre qué actúa el pedido: se ve tal cual
    partes = { queHace: [d.linea], todoQueHace: true, fuente: '' };
    delComando = d.detalle;
  }
  // la huella ata el click a lo que se mostró: el pedido y la fuente de la pregunta. Una firma sobre un archivo suma la
  // ruta resuelta: una ruta relativa desde otra carpeta es otro archivo, y el click dado a uno no vale para el otro
  const real = archivoDelPedido(firma, sinDestino, cwd);
  const huella = sha256(`${delPedido}\0${partes.fuente || ''}${real ? `\0${real}` : ''}`).slice(0, 8);
  // el camino corto es sin historia: su pregunta no nombra la corrida abierta, así cerrarla no vuelve viejo el click dado
  // junto con el de cerrar (T-1404). Lo que ata el click al pedido y a sus archivos es la huella, que no la lee
  const sinCorrida = firma === 'adhoc-lane' || firma.startsWith('adhoc-lane:');
  const q = require('./owner-approvals.js').cuadroDe({ firma, destino, que: partes.que || s.approves, historia: sinCorrida ? null : fuentes.historiaDe(m), criterios: partes.criterios, queHace: partes.queHaceALaVista || partes.queHace, todoQueHace: !!partes.todoQueHace, nota: partes.nota, archivos: partes.archivos,
    completo: partes.completo, completoEnPalabras: partes.completoEnPalabras, revision: partes.revision, siSaleMal: partes.siSaleMal || s.ifWrong, cita: partes.cita, huella, soloClick: s.soloClick, clickDelDueno: s.clickDelDueno, descripciones: partes.descripciones || s.descripciones,
    // sólo la fuente que lee la explicación del cambio la trae (null si la leyó y no hay): las demás, el cuadro de siempre
    ...(partes.explica !== undefined ? { explica: partes.explica } : {}),
    comando: comandoDelDetalle(formaExacta(comando, sinDestino), texto) });
  // lo que la fuente dice entero y la vista resume (la designación, la exención) va al detalle
  if (partes.queHaceALaVista) {
    const enteras = partes.queHace.map((l) => `Qué hace: ${String(l).replace(/\s+/g, ' ').trim()}`).filter((l) => !q.detalle.includes(l));
    q.detalle.unshift(...enteras);
  }
  q.detalle.push(...delComando);
  return q;
}

// el renglón de un criterio de `runtime-waiver` como se ve en el cuadro: el cuadro lo corta entero, por oración. Lo medido
// y la cota van primero: son lo que se está perdonando, y al final el corte se los llevaría
const renglonALaVista = (x) => `AC ${x.ac}: ${x.medida ? `lo medido: ${x.medida}; ` : ''}por qué no se prueba en vivo: ${razonDeclarada(x) || 'sin razón declarada'}; lo cubre: ${x.coveredBy || '(ninguna prueba declarada)'}; el criterio: ${x.text || '(sin texto en la historia)'}`;

/**
 * El pedido en la forma exacta en que se corre: con el intérprete que lo antecede (`bash`, `sh`, `node`) y la ruta entera
 * del programa, citada como la lee la consola. El click vale para ese comando: otra forma (sin `bash`, o desde otra copia
 * del arnés) puede negarla otro freno después de gastarlo, y Claude Code no avisa de eso. No entra en la huella.
 */
function formaExacta(comando, palabras) {
  if (!palabras || !palabras.length) return null;
  // el intérprete como se escribió, también con su ruta (`/bin/bash`)
  const interprete = /^\s*((?:\/[^\s'"]*\/)?(?:bash|sh|node))\s+/.exec(String(comando || ''));
  const yaLoTrae = interprete && base(String(palabras[0])) === base(interprete[1]);
  const programa = String(palabras[0]);
  // `~/` queda fuera de las comillas: entre comillas la consola no la expande y la ruta del arnés instalado daría 127
  const citado = yaLoTrae ? programa : programa.startsWith('~/') ? `~/${rutaParaLaConsola(programa.slice(2))}` : rutaParaLaConsola(programa);
  return [...(interprete && !yaLoTrae ? [interprete[1]] : []), citado, ...palabras.slice(1)];
}

/**
 * El comando para el detalle del cuadro: como se corre (`formaExacta`), salvo los valores de `--entries` y `--file`, que
 * nombran los archivos de la firma (la lista no se muestra en ningún lado).
 */
function comandoDelDetalle(palabras, texto) {
  if (!palabras) return texto;
  const fuera = new Set(['--entries', '--file']);
  // la firma por huella, sin su base: el mismo pedido con otra base muestra el mismo cuadro (`firmaPorHuella`)
  const enPalabras = firmaPorHuella(palabras.slice(palabras.findIndex((x) => esGuionDeControl(x))))
    ? { '--base': '(la base del pedido)', '--range': '(el pedido)' } : {};
  const out = [];
  for (let k = 0; k < palabras.length; k++) {
    const w = String(palabras[k]);
    const igual = /^(--entries|--file)=/.exec(w);
    if (igual) { out.push(`${igual[1]}=(sus archivos)`); continue; }
    out.push(w);
    if (fuera.has(w) && k + 1 < palabras.length) { out.push('(sus archivos)'); k += 1; continue; }
    if (enPalabras[w] && k + 1 < palabras.length) { out.push(enPalabras[w]); k += 1; }
  }
  return out.join(' ');
}

/**
 * ¿Hay algún click o «aprobado» anotado en la sesión del pedido o en la coordinadora confirmada? Sólo dice si
 * vale la pena armar el cuadro antes de la firma de trámite; la que decide es `aprobacionExplicita`. Con las aprobaciones
 * inyectadas (las pruebas), o si no se puede leer, se mira igual.
 */
function hayAprobacionesAnotadas({ aprobaciones, casa, sesion, ahora = Date.now() }) {
  if (aprobaciones) return true;
  try {
    const oa = require('./owner-approvals.js');
    const sesiones = [...new Set([sesion, oa.coordinadoraConfirmada(casa)].filter((s) => s && SESION.test(s)))];
    return sesiones.some((s) => oa.leerSesion(casa, s).some((r) => ahora - Date.parse(r.ts) >= 0));
  } catch (_) { return true; }
}

/**
 * La aprobación explícita de la persona para la firma pedida (owner-approvals.js): `{ ok, aprobacion, via }` o
 * `{ ok: false, motivo }`. Una por firma: un comando que pide dos no la usa. Lo irreversible no la acepta.
 */
function aprobacionExplicita({ pendientes, sesion, destino, casa, ahora, cwd, aprobaciones, herramienta, cuadro, arbol, enLaLista }) {
  if (vaATerminal(pendientes)) return { ok: false, motivo: 'esto es irreversible y se firma en la terminal' };
  if (pendientes.length !== 1) return { ok: false, motivo: 'un click o un «aprobado» sirve para una sola firma, y este comando pide más de una' };
  if (cuadro.error) return { ok: false, motivo: cuadro.error };
  try {
    const oa = aprobaciones || require('./owner-approvals.js');
    // si la firma espera en la lista de la coordinadora lo mira el lector, igual que para owner-next (T-864); `enLaLista`
    // lo fija quien llama: false en la pestaña del dueño presente (un renglón viejo no cuenta), true recién anotada
    return oa.buscar({ casa, sesion, destino, cuadro, coordinadora: oa.coordinadoraConfirmada(casa), ahora, cwd, herramienta, arbol, ...(enLaLista !== undefined ? { enLaLista } : {}) });
  } catch (e) { return { ok: false, motivo: `no pude leer las aprobaciones (${e.message})` }; }
}

/**
 * La negativa donde la ventana no llega: trae el cuadro armado, que es el camino por defecto, y después las otras dos
 * formas de aprobarlo. Lo irreversible, sólo la terminal. `anotado`: ya quedó en la lista de firmas y una coordinadora
 * viva se lo va a pasar a la persona (`anotarNegativa`): la sesión sólo espera el aviso para repetir el comando.
 * `sinLista`: por qué el pedido de una sesión que abrió la coordinadora no le llega a su lista (`porQueSinLista`).
 */
function negarSinVentana(motivo, ids, sesion, cuadro = null, deFondo = false, anotado = false, coordinadora = null, sinLista = null) {
  const r = negarConElCuadro(motivo, ids, sesion, cuadro, deFondo, anotado, coordinadora, sinLista);
  // donde va la pregunta, va también lo que la acompaña: el detalle (aparte, nunca dentro del cuadro de opciones) y el
  // renglón del tope del teléfono. Se mira el texto sin el sello: también lo trae la rama que muestra sólo `texto`
  if (!cuadro || cuadro.error || !cuadro.texto || !String(r.texto || '').includes(cuadro.texto)) return r;
  const notas = require('./owner-approvals.js').notasDelCuadro(cuadro);
  return notas.length ? { ...r, texto: `${r.texto}\n${notas.join('\n')}` } : r;
}

function negarConElCuadro(motivo, ids, sesion, cuadro = null, deFondo = false, anotado = false, coordinadora = null, sinLista = null) {
  if (vaATerminal(ids)) return negarCon(motivo, ids, sesion, { terminal: true });
  // la lista que no terminó en su plazo se dice con su propio motivo: el plazo y cómo seguir
  if (cuadro && cuadro.error && esDeControl(ids)) return negarSinCuadroDeControl(listaSinTerminar(cuadro.error) ? cuadro.error : motivo, ids);
  // la negativa no le da a la sesión el comando de la terminal: se lo pasaba al dueño como salida (T-453). La terminal
  // sigue existiendo para quien la prefiera (guides/owner-signatures.md); el camino que se dice es el cuadro
  // una sesión que abrió la coordinadora no le muestra el cuadro a la persona (scripts/hooks/background-question-guard.js):
  // se lo manda a la coordinadora, que lo muestra en su pestaña
  const aQuien = coordinadora ? `«${coordinadora.name}» (${coordinadora.sid})` : null;
  // la de sólo click vale únicamente en esta pestaña: el cuadro se muestra acá aunque la sesión la haya abierto la
  // coordinadora, y ella se entera para que el dueño entre (o la abra por control remoto)
  if (aQuien && cuadro && cuadro.soloClick && !cuadro.error) {
    return { decision: 'deny', firmas: ids, cuadro, texto: `${motivo}. Esto lo elige la persona con un click en el cuadro de opciones de esta pestaña, aunque la sesión la haya abierto la coordinadora: mostrale AskUserQuestion con una sola pregunta, sin cambiarle una letra: «${cuadro.pregunta}», y las opciones «${cuadro.opciones[0]}», con la descripción «${cuadro.descripciones[0]}», y «${cuadro.opciones[1]}», con la descripción «${cuadro.descripciones[1]}». `
      + `Antes, avisale a ${aQuien} por SendMessage que hay un cuadro esperando en esta pestaña, con lo que se decide en tres renglones: el dueño lo contesta acá o por control remoto. Con su click, repetí el mismo comando. Un mensaje escrito no vale, ni un click en otra pestaña.` };
  }
  // sin la lista, el cuadro no le llega entero a la coordinadora: copiado por dos agentes no queda igual y el click no
  // vale. Se muestra en esta pestaña, como la de sólo click (el gancho de las lanzadas lo deja pasar: no tiene renglón en
  // la lista), y la coordinadora se entera de qué se decide, sin la pregunta, para que el dueño entre o lo conteste por
  // control remoto
  if (aQuien && !anotado) {
    const porQue = `El pedido no le llega a su lista de firmas${sinLista ? ` (${sinLista})` : ''}, así que la coordinadora no tiene el cuadro para mostrarlo.`;
    if (!cuadro || cuadro.error || ids.length !== 1) {
      return { decision: 'deny', firmas: ids, texto: `${motivo}. ${porQue} Corré cada firma sola, en su forma exacta, y este freno te da el cuadro para mostrarlo en esta pestaña. Avisale a ${aQuien} por SendMessage qué se decide.` };
    }
    const opciones = Array.isArray(cuadro.descripciones) && cuadro.descripciones.length === 2
      ? `las opciones «${cuadro.opciones[0]}», con la descripción «${cuadro.descripciones[0]}», y «${cuadro.opciones[1]}», con la descripción «${cuadro.descripciones[1]}»`
      : `las opciones «${cuadro.opciones[0]}» y «${cuadro.opciones[1]}»`;
    return { decision: 'deny', firmas: ids, cuadro, texto: `${motivo}. ${porQue} El cuadro se muestra en esta pestaña, aunque la sesión la haya abierto la coordinadora: mostrale AskUserQuestion con una sola pregunta, sin cambiarle una letra: «${cuadro.pregunta}», y ${opciones}. `
      + `Antes, avisale a ${aQuien} por SendMessage, en tres renglones y sin la pregunta (copiada no vale), que hay un cuadro esperando en esta pestaña y qué se decide: el dueño lo contesta acá o por control remoto. Con su click, repetí el mismo comando.` };
  }
  if (cuadro && cuadro.clickDelDueno && !anotado && !cuadro.error) {
    return { decision: 'deny', firmas: ids, cuadro, texto: `${motivo}. Esto lo aprueba sólo el click del dueño: mostrale AskUserQuestion con una sola pregunta, sin cambiarle una letra: «${cuadro.pregunta}», y las opciones «${cuadro.opciones[0]}» y «${cuadro.opciones[1]}». `
      + `Con su click, repetí el mismo comando. Un «aprobado» escrito no vale.${deFondo ? ' Si esta sesión corre de fondo, pasale la pregunta y el comando a la coordinadora: la muestra en su pestaña, y con el click repetís el comando acá.' : ''}` };
  }
  if (cuadro && cuadro.soloClick) {
    return { decision: 'deny', firmas: ids, cuadro, texto: `${motivo}. Esto lo elige la persona con un click en el cuadro de opciones de esta pestaña: mostrale AskUserQuestion con una sola pregunta, sin cambiarle una letra: «${cuadro.pregunta}», y las opciones «${cuadro.opciones[0]}», con la descripción «${cuadro.descripciones[0]}», y «${cuadro.opciones[1]}», con la descripción «${cuadro.descripciones[1]}». `
      + `Con su click, repetí el mismo comando. Un mensaje escrito no vale, ni un click en otra pestaña.${deFondo ? ' Si nadie mira esta sesión de fondo, el dueño la contesta por control remoto: avisale a la coordinadora que hay un cuadro esperando acá.' : ''}` };
  }
  if (!cuadro || cuadro.error || ids.length !== 1) return { decision: 'deny', firmas: ids, texto: `${motivo}. Esto lo aprueba la persona: corré cada firma sola, en su forma exacta, y este freno te da el cuadro de opciones para mostrarle.` };
  // una sola vía (T-864): la firma la da el dueño en el cuadro de la coordinadora, y un «aprobado» escrito acá no la firma
  if (anotado) return { decision: 'deny', firmas: ids, cuadro, texto: `${motivo}. Esto lo aprueba la persona con el cuadro de la coordinadora, y ya quedó anotado en su lista: un «aprobado» escrito en esta pestaña no lo firma. No muestres el cuadro ni mandes un mensaje. No repitas el comando hasta que te avisen: repetirlo antes no usa ninguna firma. Cuando te avisen, repetí el mismo comando.` };
  return { decision: 'deny', firmas: ids, cuadro, texto: `${motivo}. Esto lo aprueba la persona con el cuadro de opciones: mostrale AskUserQuestion con una sola pregunta, sin cambiarle una letra: «${cuadro.pregunta}», y las opciones «${cuadro.opciones[0]}» y «${cuadro.opciones[1]}». `
    + `Con su click, repetí el mismo comando. ${deFondo ? 'Si esta sesión corre de fondo, pasale el texto y el comando a la coordinadora: lo muestra en su pestaña, y con el click repetís el comando acá. ' : ''}`
    + `No se lo pidas por el chat salvo que el cuadro no se pueda mostrar: en ese caso, tu último mensaje trae «${cuadro.sello}» y ella contesta «aprobado».` };
}

// las firmas de los controles de la base: su cuadro sale de las rutas del comando (signature-sources.js `deControles`)
const DE_CONTROL = new Set(['control-change', 'refresh-after-main']);
const esDeControl = (ids) => ids.length === 1 && DE_CONTROL.has(ids[0]);
const PENDIENTES_DE_CONTROL = path.join(__dirname, '..', 'ci', 'run-base-controls.sh');

// ¿el motivo es el de una lista por rango que no terminó en su plazo (signature-sources.js)?
const listaSinTerminar = (motivo) => { try { return require('./signature-sources.js').esListaSinTerminar(motivo); } catch (_) { return false; } };

/**
 * La negativa de un cambio de control sin cuadro (rutas que no se verían tal como se firman, o un --entries que no se
 * lee): no hay pregunta que aprobar, ni en la terminal con ese mismo comando. La salida es pedir las rutas de nuevo.
 */
function negarSinCuadroDeControl(motivo, ids) {
  // la lista que no terminó en su plazo no es un comando mal armado: se repite tal cual. Mandar a `pending` sería
  // correr el mismo armado sin plazo, con la misma carga, para recibir el comando que ya se tiene
  if (listaSinTerminar(motivo)) return { decision: 'deny', firmas: ids, texto: `${motivo}.` };
  return { decision: 'deny', firmas: ids, texto: `${motivo}. No hay cuadro que aprobar con este comando: corré `
    + `bash ${PENDIENTES_DE_CONTROL} pending --root <repo> --base origin/main --range origin/main...HEAD, que arma las rutas del pedido, y pedí la firma con el comando que da.` };
}

/**
 * La negativa sin cuadro. Con `terminal`, la de lo que sólo se firma en la terminal (la emergencia, Codex, la consola
 * PowerShell de Windows), con su comando. Sin él, no da el comando de la terminal: la sesión se lo pasaba al dueño como
 * salida, cuando lo que falta es corregir la forma o que la firma salga por su cuadro (T-453).
 */
function negarCon(motivo, ids, sesion, { terminal = false } = {}) {
  // lo irreversible va siempre a la terminal, sea cual sea el motivo de la negativa
  if (terminal || vaATerminal(ids)) {
    const t = terminalDe(ids, sesion);
    return { decision: 'deny', firmas: ids, texto: `${motivo}. Esta firma se da en tu terminal${t ? `: ${t}` : ''}.` };
  }
  return { decision: 'deny', firmas: ids, texto: `${motivo}. No se firmó nada. Si es por la forma del comando, corregila y pedí la firma de nuevo: el comando solo, en su forma exacta, y este freno te da el cuadro para la persona. Si no, avisale a la coordinadora (o a la persona) qué pasó, sin pasarle un comando para que lo corra ella.` };
}

/**
 * La lista de firmas (signature-list.js): lo que el freno niega con su cuadro a la propia sesión destino queda anotado, y
 * devuelve si la negativa dice «cuando te avisen, repetí». No dejan renglón lo que pide otra sesión, `designation-confirm`,
 * un escape, lo irreversible ni, de fondo, lo que sólo aprueba un click en la propia pestaña: nadie la mira y la
 * coordinadora no lo puede pasar. Nada de esto cambia lo que se decide: si falla, la negativa de siempre.
 */
/**
 * La sesión que retira `withdraw-relay --session <id>` cuando no es la propia (historia 8.314), o null. `palabras`: el
 * comando en su forma canónica, o el argv del guion (las dos empiezan por el guion y su subcomando).
 */
function retiraA(palabras, propia) {
  if (!Array.isArray(palabras) || palabras[1] !== 'withdraw-relay') return null;
  const i = palabras.indexOf('--session');
  const otra = i >= 0 ? palabras[i + 1] : null;
  return otra && !String(otra).startsWith('-') && otra !== propia ? String(otra) : null;
}
/** El título de una firma en la lista: el del catálogo, salvo retirar a otra sesión, que dice eso. */
function tituloDeLaFirma(firma, palabras, propia) {
  if (firma === 'designation-withdraw' && retiraA(palabras, propia)) return require('./signature-sources.js').RETIRAR_OTRA;
  return (firmaDe(firma) || {}).approves || firma;
}

/**
 * Por qué el pedido de una sesión que abrió la coordinadora no le llega a su lista de firmas: la lista apagada en la
 * máquina (y cómo se prende), la llave que no se pudo leer o, con la lista prendida, lo del pedido que no se anota
 * (`anotarNegativa`: varias firmas juntas, otra sesión destino, un cuadro que no se armó) antes que la coordinadora.
 * `arnes` y `env`, para las pruebas.
 */
function porQueSinLista({ casa, arnes, env, pendientes = null, destino = null, sesion = null, cuadro = null } = {}) {
  const L = require('./signature-list.js');
  let k;
  try { k = L.llave({ casa, arnes, env }); } catch (e) { return `no pude leer la llave de la lista (${una(e.message, 120)})`; }
  if (!k.encendida && k.problema) return `no pude leer approvals.signature_list (${una(k.problema, 120)})`;
  if (!k.encendida) return 'la lista de firmas está apagada en esta máquina; se prende con approvals.signature_list: on, y con ella la coordinadora muestra el cuadro exacto';
  if (Array.isArray(pendientes) && pendientes.length !== 1) return 'la lista está prendida, pero un comando con varias firmas no se anota: corré cada una sola';
  if (destino && sesion && destino !== sesion) return 'la lista está prendida, pero el pedido es para otra sesión';
  if (!cuadro || cuadro.error) return 'la lista está prendida, pero el cuadro de esta firma no se pudo armar';
  let viva = null;
  try { viva = L.coordinadoraViva(casa, undefined, { env, arnes }); } catch (_) { viva = null; }
  if (!viva) return 'la lista está prendida, pero no da a la coordinadora por confirmada y viva';
  return 'la lista está prendida, pero este pedido no quedó anotado en ella';
}

function anotarNegativa({ casa, sesion, destino, guion, pendientes, comando, palabras, cuadro, cwd, ahora, deFondo, lista = {}, enSuPestana = false }) {
  // la pestaña del dueño presente pregunta y firma en la suya (T-807): con la coordinadora viva, su firma no va a la
  // lista, que se la mostraría también a ella (dos vías). Sin coordinadora, el renglón de siempre
  if (enSuPestana) {
    try {
      const c = require('./signature-list.js').coordinadoraViva(casa);
      if (c && c !== sesion) return false;
    } catch (e) {
      // sin poder leerla, como siempre (el renglón se anota), y queda dicho: puede dejar la firma en dos vías
      try { fs.appendFileSync(path.join(stateDir(casa), 'hook-errors.log'), `[${new Date().toISOString()}] owner-window: no pude leer si la coordinadora vive (${una(e && e.message, 200)}): la firma de la pestaña de ${sesion} quedó en la lista\n\n`); } catch (_) { /* sin registro tampoco */ }
    }
  }
  // el cambio de origin no es un guion: su renglón lleva las palabras del comando a la vista, y owner-next las rearma
  // igual (signature-list.js `aprobacionDe`, T-546). El cierre de una ejecución sí es un guion, sin firma propia: lleva su
  // forma canónica (T-577)
  if (!guion && pendientes.length === 1 && DEL_COMANDO_A_LA_VISTA[pendientes[0]] && DEL_COMANDO_A_LA_VISTA[pendientes[0]](comando)) {
    guion = pendientes[0];
    palabras = guion === CERRAR_LA_EJECUCION ? canonica(comando) : String(comando).trim().split(/[ \t]+/);
  }
  if (!guion || !palabras || destino !== sesion || pendientes.length !== 1 || pendientes[0] === DESIGNACION || vaATerminal(pendientes) || !cuadro || cuadro.error) return false;
  if (deFondo && (firmaDe(pendientes[0]) || {}).soloClick) return false;
  try {
    return require('./signature-list.js').alNegar({ casa, firma: pendientes[0], titulo: tituloDeLaFirma(pendientes[0], palabras, sesion), sesion, destino, comando, palabras, cwd, ahora, deFondo, ...lista });
  } catch (_) { return false; }
}

/**
 * El renglón de la lista de una firma que en Windows sólo se da en la terminal, con su marca (`consola: 'powershell'` o
 * `windows: 'solo-terminal'`): lo que pide la propia sesión, en su forma canónica, como `anotarNegativa`. Nada de esto
 * cambia lo que se decide: si falla, la negativa de siempre (@story-8.319).
 */
function anotarEnWindows({ casa, sesion, comando, can, guion, pendientes, cwd, ahora, lista = {}, marca }) {
  try {
    if (!guion || !can || can.id !== guion || pendientes.length !== 1 || pendientes[0] === DESIGNACION || vaATerminal(pendientes) || !SESION.test(sesion)) return false;
    if (destinoDe(can.palabras, sesion, guion) !== sesion) return false;
    let home = casa;
    if (home === undefined) home = casaDeLaCuenta();
    require('./signature-list.js').alNegar({ casa: home, firma: guion, titulo: firmaDe(guion).approves, sesion, destino: sesion, comando, palabras: can.palabras, cwd, ahora, ...lista, ...marca });
    return true;
  } catch (_) { return false; }
}

/**
 * Lo que el freno le ofrece a la persona cuando niega en Windows, según la consola del evento y la firma: el texto que
 * reemplaza «la ventana, el cuadro o un «aprobado»» de `ow_negar` (safety-guard-pre.sh), o '' fuera de Windows o cuando
 * eso anda (consola Bash de Git y una firma que pasa por la pestaña). Lee la consola del evento, nunca del ambiente (D1).
 * `casa`: donde se busca el arnés instalado para el comando de node de un cambio de controles; se pasa en las pruebas.
 */
function ofrecerEnWindows({ evento = {}, escapes = [], firmas = [], plataforma = process.platform, gitBash = buscarGitBash, topes, casa } = {}) {
  if (plataforma !== 'win32') return '';
  const comando = String((evento.tool_input && evento.tool_input.command) || '');
  const sesion = evento.session_id == null ? '' : String(evento.session_id);
  const herramienta = evento.tool_name == null ? 'Bash' : String(evento.tool_name);
  let can = null;
  try { can = canonicaDe(comando, topes); } catch (_) { can = null; }
  const noPasa = noPasaEnWindows({ escapes, palabras: can && can.palabras });
  // el texto fijo del freno nombra el guion de bash de los controles: en Windows la forma que firma es la de node
  if (herramienta === 'Bash' && !noPasa) {
    const deWindows = can && DE_CONTROL.has(can.id) ? firmaDe(can.id).windowsCommand : null;
    return deWindows ? `Corré la firma en su forma exacta, sola (${deWindows} …): la persona la aprueba con un click en el cuadro de opciones o un «aprobado» escrito. La terminal queda como opción.` : '';
  }
  const destino = can ? destinoDe(can.palabras, sesion, can.id) : sesion;
  const t = terminalDe(firmas, SESION.test(destino) ? destino : sesion);
  const terminal = t ? `en la terminal de la persona: ${t}` : 'en la terminal de la persona, con el mismo comando y --terminal';
  // sin nombrar la ventana, el cuadro ni el «aprobado»: el agente los leería como una vía más
  const nada = 'Desde esta consola, nada de lo que se aprueba en la pestaña firma.';
  let hayGitBash = false;
  try { hayGitBash = !!gitBash().path; } catch (_) { hayGitBash = false; }
  // el cambio de controles escrito con el guion de bash: por la pestaña firma su entrada de node, desde la consola Bash
  const porNode = noPasa && !escapes.length && can && DE_CONTROL.has(can.id) && hayGitBash ? controlEnLaOtraForma(can.palabras, { casa }) : null;
  if (porNode) {
    const forma = `En Windows la firma de un cambio de control entra por node, no por el guion de bash: corré, solo y en su forma exacta, ${una(porNode, 900)}`;
    return herramienta === 'Bash' ? `${forma}. La persona lo aprueba con un click en el cuadro de opciones o un «aprobado» escrito. Si no, va ${terminal}.`
      : `${nada} ${forma}, por la consola Bash de Git de la herramienta (ahí sí firma en la pestaña), o va ${terminal}.`;
  }
  if (noPasa) return `${nada} ${noPasa[0].toUpperCase()}${noPasa.slice(1)}: va sólo ${terminal}.`;
  if (!hayGitBash) return `${nada} Va sólo ${terminal}. ${SIN_GIT_BASH}.`;
  return `${nada} Corré el mismo comando, solo y en su forma exacta, por la consola Bash de Git de la herramienta (ahí sí firma en la pestaña), o va ${terminal}.`;
}

/**
 * El `ofrece` de una decisión negada: los escapes que pasaron en el período de aviso (`r.avisos`) no se piden, así que no
 * cuentan para decir que la firma no pasa por la pestaña en Windows.
 */
function ofreceTrasDecidir(r, { escapes = [], ...opciones } = {}) {
  const avisos = (r && r.avisos) || [];
  return ofrecerEnWindows({ ...opciones, escapes: escapes.filter((id) => !avisos.includes(id)), firmas: (r && r.firmas) || [] });
}

// --- el freno -----------------------------------------------------------------------------------------------------

// la huella de una aprobación de la persona: va a una ruta, así que tiene que tener su forma
const HUELLA_DE_APROBACION = /^[0-9a-f]{64}$/;

// cuánto dura la excepción del comando de un agente: el guion usa el pedido a los pocos segundos de escrito. Pasado este
// rato, un pedido que nadie usó vence con cualquier comando, y una firma tardía tiene que pasar de nuevo por el freno
const PEDIDO_RECIEN_ESCRITO_MS = 60000;

// las vías en que el pedido lo dejó el freno después de un «sí» de la persona en la conversación
const VIAS_DE_UN_SI = new Set(['click', 'mensaje']);

/**
 * La aprobación de la persona que gastó el pedido de `archivo`: `{ aprobacion, ts }` (su huella y la hora del pedido, en
 * milisegundos), o null. Sólo la de un click o un «aprobado» escrito, con forma de huella.
 */
function aprobacionDelPedido(archivo) {
  try {
    const reg = JSON.parse(fs.readFileSync(archivo, 'utf8'));
    if (!(reg && VIAS_DE_UN_SI.has(reg.via) && typeof reg.aprobacion === 'string' && HUELLA_DE_APROBACION.test(reg.aprobacion))) return null;
    return { aprobacion: reg.aprobacion, ts: Date.parse(reg.ts) };
  } catch (_) { return null; }
}

/**
 * Una aprobación de la persona que no firmó nada vuelve a valer, una sola vez cada una: la marca se crea antes de
 * devolverla y es la misma de `devolverSiNoCorrio`. Sin poder dejar la marca (ya volvió una vez), queda gastada, y se
 * anota como click perdido de la sesión (`anotarClickPerdido`): no se pierde en silencio (T-1315). No tira.
 */
function devolverLaAprobacion(casa, aprobacion, datos, aprobaciones) {
  try {
    const oa = aprobaciones || require('./owner-approvals.js');
    const marcas = path.join(oa.carpeta(casa), 'devueltas');
    fs.mkdirSync(marcas, { recursive: true });
    fs.writeFileSync(path.join(marcas, aprobacion), `${JSON.stringify(datos)}\n`, { flag: 'wx' });
    oa.devolver(casa, { id: aprobacion });
    return true;
  } catch (_) {
    anotarClickPerdido(casa, datos && datos.sesion, { pedido: datos && datos.pedido, ts: datos && datos.ts });
    return false;
  }
}

// los clicks de la persona que se gastaron sin firmar nada, por sesión: los lee el próximo pedido de firma de esa sesión
const carpetaDePerdidos = (casa) => path.join(carpeta(casa), 'perdidos');

/** Anota un click perdido de `sesion`: el pedido que lo gastó (`<firma>--<destino>--<sesión>.json`) y la hora. No tira. */
function anotarClickPerdido(casa, sesion, { pedido = null, ts = null } = {}) {
  if (!SESION.test(String(sesion || ''))) return false;
  try {
    const dir = carpetaDePerdidos(casa);
    fs.mkdirSync(dir, { recursive: true });
    const firma = pedido ? String(pedido).split('--')[0] : null;
    fs.appendFileSync(path.join(dir, `${sesion}.jsonl`), `${JSON.stringify({ ts: ts || new Date().toISOString(), firma })}\n`, { mode: 0o600 });
    return true;
  } catch (_) { return false; }
}

/**
 * El aviso de los clicks perdidos de `sesion`, una sola vez: lo lee y aparta el archivo. Sin ninguno, null. Lo dice el
 * freno en su respuesta al próximo comando de firma de esa sesión, que es cuando hace falta el click nuevo.
 */
function avisoDeClicksPerdidos(casa, sesion, ahora = Date.now(), { paraLaPersona = false } = {}) {
  if (!SESION.test(String(sesion || ''))) return null;
  const f = path.join(carpetaDePerdidos(casa), `${sesion}.jsonl`);
  const apartado = `${f}.avisado-${ahora}`;
  try { fs.renameSync(f, apartado); } catch (_) { return null; }
  let filas = [];
  try { filas = fs.readFileSync(apartado, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean); } catch (_) { filas = []; }
  if (!filas.length) return null;
  const firmas = [...new Set(filas.map((x) => x.firma).filter(Boolean))];
  const de = firmas.length ? ` (${firmas.map((x) => `«${x}»`).join(', ')})` : '';
  // lo gastado es la aprobación de la persona: un click o un «aprobado» escrito
  if (paraLaPersona) {
    const tuyas = filas.length === 1 ? 'Una aprobación tuya se gastó' : `${filas.length} aprobaciones tuyas se gastaron`;
    return `${tuyas} sin firmar nada${de}: su pedido quedó sin usar otra vez, y una aprobación vuelve a valer una sola vez. Para esa firma hace falta aprobar de nuevo.`;
  }
  const cuantos = filas.length === 1 ? 'Una aprobación de la persona se gastó' : `${filas.length} aprobaciones de la persona se gastaron`;
  return `${cuantos} sin firmar nada${de}: su pedido quedó sin usar otra vez, y una aprobación vuelve a valer una sola vez. Decíselo a la persona en una línea: para esa firma hace falta aprobar de nuevo.`;
}

/**
 * Vence los pedidos sin consumir que pidió `sesion`: cualquier comando suyo que pasa por el freno después de un pedido
 * (el «No» del dueño deja el pedido sin consumir) lo vence antes de correr, así el «Sí» que no se dio no lo firma un
 * guion lanzado desde una consola disfrazada.
 *
 * El pedido que el freno dejó con un «sí» de la persona (un click, o un «aprobado» escrito) es distinto: su guion lo usa
 * unos segundos después. Con `deUnAgente` (el comando es de un agente de fondo, que llega con la sesión de la pestaña)
 * ese pedido no vence mientras está recién escrito (`PEDIDO_RECIEN_ESCRITO_MS`); pasado ese rato vence como cualquiera,
 * para que un agente no firme más tarde con él sin pasar por el freno. Y si vence sin que su guion lo haya usado, esa
 * aprobación no firmó nada: vuelve a valer, una sola vez, para el mismo pedido (`devolverLaAprobacion`).
 *
 * Devuelve cuántos venció; tira si no puede mover uno.
 */
function vencerPedidos(casa, sesion, ahora = Date.now(), { deUnAgente = false, aprobaciones } = {}) {
  if (!SESION.test(String(sesion || ''))) return 0;
  const dir = carpeta(casa);
  let nombres;
  try { nombres = fs.readdirSync(dir); } catch (e) { if (e.code === 'ENOENT') return 0; throw e; }
  let n = 0;
  for (const f of nombres) {
    if (!f.endsWith(`--${sesion}.json`)) continue;
    if (deUnAgente) {
      // sin una hora legible, o con una del futuro, el pedido no cuenta como recién escrito
      const aprobado = aprobacionDelPedido(path.join(dir, f));
      const edad = aprobado ? ahora - aprobado.ts : NaN;
      if (edad >= 0 && edad <= PEDIDO_RECIEN_ESCRITO_MS) continue;
    }
    const vencido = path.join(dir, `${f}.vencido-${ahora}`);
    // otro proceso ya lo movió (su guion lo usó, u otro comando lo venció): ni se cuenta ni se devuelve nada
    try { fs.renameSync(path.join(dir, f), vencido); } catch (e) { if (e.code !== 'ENOENT') throw e; continue; }
    n++;
    // se lee lo que venció, ya movido: es el pedido que ningún guion va a usar
    const aprobado = aprobacionDelPedido(vencido);
    if (aprobado) devolverLaAprobacion(casa, aprobado.aprobacion, { ts: new Date(ahora).toISOString(), sesion, pedido: f }, aprobaciones);
  }
  return n;
}

/**
 * Lo que hace el freno con los pedidos de la ventana cuando recibe un comando: `evento` es la entrada del gancho de
 * antes del comando. La herramienta pone `agent_id` en la entrada sólo cuando el comando es de un agente; la sesión es
 * la de la pestaña en los dos casos. Devuelve cuántos venció; tira si no puede mover uno.
 */
function vencerPorComando(evento, { casa = casaDeLaCuenta(), ahora = Date.now(), aprobaciones } = {}) {
  const deUnAgente = typeof evento.agent_id === 'string' && evento.agent_id !== '';
  return vencerPedidos(casa, evento.session_id, ahora, { deUnAgente, aprobaciones });
}

function escribirRegistro(casa, reg) {
  const dir = carpeta(casa);
  fs.mkdirSync(dir, { recursive: true });
  const nombre = `${reg.firma.replace(/[^\w-]/g, '_')}--${reg.destino}--${reg.sesion}.json`;
  const destino = path.join(dir, nombre);
  // un pedido igual sin consumir queda vencido: el «Sí» de su ventana ya no firma. Si lo había dejado un «sí» de la
  // persona (el de la pestaña, que el comando de un agente de fondo no venció por recién escrito), ese «sí» no firmó
  // nada y vuelve a valer, una sola vez, como en `vencerPedidos` (T-1316)
  if (fs.existsSync(destino)) {
    const vencido = `${destino}.vencido-${Date.parse(reg.ts)}`;
    fs.renameSync(destino, vencido);
    const aprobado = aprobacionDelPedido(vencido);
    if (aprobado && aprobado.aprobacion !== reg.aprobacion) devolverLaAprobacion(casa, aprobado.aprobacion, { ts: reg.ts, sesion: reg.sesion, pedido: nombre });
  }
  const tmp = `${destino}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(reg), { mode: 0o600 });
  fs.renameSync(tmp, destino);
  avisarOficina(reg.destino, casa);
  return destino;
}

/**
 * ¿Las dos son el mismo proceso de la herramienta? El mismo número y, si las dos traen la hora de inicio, la misma. El
 * gancho del click reconoce a su herramienta por la marca que ella le deja en el ambiente (`CLAUDE_PID`), sin
 * leer los procesos, así que lo que anota no trae la hora: entonces alcanza el número. Lo que no ve: otro proceso de la
 * herramienta que recibió el mismo número después; lo acotan el vencimiento de la aprobación y que sea de la misma sesión.
 */
function mismaHerramienta(a, b) {
  if (!a || !b || !Number.isInteger(a.pid) || a.pid !== b.pid) return false;
  return !a.inicio || !b.inicio || a.inicio === b.inicio;
}

/**
 * El click que gastó un comando que no llegó a ejecutarse vuelve a valer (F27, decisión del dueño del 27/11: «debe
 * gastarse sólo si el comando corre»). Lo llama el gancho del después de una herramienta que falló. Sólo si las tres
 * cosas se ven: el comando salió 126 o 127 (sin permiso de ejecución, no encontrado: así empieza el error que trae el
 * evento), su pedido de la ventana (el de su `tool_use_id`, que gastó una aprobación) sigue sin consumir, y es de esta
 * sesión. Un guion de firma que corrió consume el pedido antes de firmar: con el pedido consumido el click queda gastado,
 * aunque después saliera 127. El pedido se cierra al devolver (nadie lo puede consumir después), y cada aprobación vuelve
 * una sola vez: una marca `devueltas/<id>` lo recuerda aunque el comando repetido vuelva a salir 127. Con `herramienta`
 * (el proceso que lanzó al gancho), sólo el pedido que anotó esa misma herramienta. Si otro freno niega el comando,
 * Claude Code no manda este evento: ese click vuelve cuando su pedido vence sin usarse (`vencerPedidos`). Devuelve
 * `{ devuelta, firma }` o null.
 */
function devolverSiNoCorrio(evento, { casa = os.homedir(), ahora = Date.now(), aprobaciones, herramienta = null } = {}) {
  const e = evento && typeof evento === 'object' ? evento : {};
  if (e.hook_event_name !== 'PostToolUseFailure' || !['Bash', 'PowerShell'].includes(e.tool_name)) return null;
  const sesion = String(e.session_id || '');
  const tid = e.tool_use_id == null ? '' : String(e.tool_use_id);
  if (!SESION.test(sesion) || !tid || !/^Exit code 12[67]\b/.test(String(e.error || ''))) return null;
  const pedido = pedidoConClick(casa, sesion, tid);
  if (!pedido) return null;
  const { dir, f, reg } = pedido;
  if (herramienta && !mismaHerramienta(reg.herramienta, herramienta)) return null;
  // una sola vez por aprobación: la marca se crea antes de tocar nada, y si ya estaba no se devuelve
  const oa = aprobaciones || require('./owner-approvals.js');
  try {
    const marcas = path.join(oa.carpeta(casa), 'devueltas');
    fs.mkdirSync(marcas, { recursive: true });
    fs.writeFileSync(path.join(marcas, reg.aprobacion), `${JSON.stringify({ ts: new Date(ahora).toISOString(), sesion, tool_use_id: tid })}\n`, { flag: 'wx' });
  } catch (_) { return null; }
  // cerrar el pedido: si otro proceso lo consumió o lo cerró, no se devuelve nada
  try { fs.renameSync(path.join(dir, f), path.join(dir, `${f}.no-corrio-${ahora}`)); } catch (_) { return null; }
  oa.devolver(casa, { id: reg.aprobacion });
  return { devuelta: reg.aprobacion, firma: reg.firma };
}

/**
 * El pedido sin consumir de `sesion` que anotó el comando `tid` y gastó una aprobación, o null. Barato: el gancho lo
 * pregunta antes de leer los procesos de la máquina. El id de la aprobación tiene que ser una huella (va a una ruta).
 */
function pedidoConClick(casa, sesion, tid) {
  if (!SESION.test(String(sesion || '')) || !tid) return null;
  const dir = carpeta(casa);
  let nombres;
  try { nombres = fs.readdirSync(dir); } catch (_) { return null; }
  for (const f of nombres) {
    if (!f.endsWith(`--${sesion}.json`)) continue;
    let reg;
    try { reg = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (_) { continue; }
    if (!reg || reg.tool_use_id !== String(tid) || reg.sesion !== sesion) continue;
    if (typeof reg.aprobacion !== 'string' || !/^[0-9a-f]{64}$/.test(reg.aprobacion)) return null;
    return { dir, f, reg };
  }
  return null;
}

/** La sesión pasó a esperar o dejó de esperar: la oficina se entera enseguida. El aviso nunca cambia el resultado de la firma. */
function avisarOficina(sesion, casa) {
  try { require('./office-event.js').notify(sesion, casa === undefined ? {} : { home: casa }); } catch (_) { /* la vigilancia de la oficina lo ve después */ }
}

/**
 * Cómo se lanza el guion de los controles de este mismo árbol para las `palabras` de un pedido: por bash o, si el pedido
 * nombra su entrada de node (la forma de Windows), con el node del freno, sin bash en el medio. `[programa, guion]`.
 */
function lanzadorDeControl(palabras) {
  const porNode = Array.isArray(palabras) && esEntradaDeControl(palabras[0]);
  return [porNode ? process.execPath : 'bash', path.join(__dirname, '..', 'ci', porNode ? ENTRADA_DE_CONTROL : GUION_DE_CONTROL)];
}

/**
 * La clase de un `run-base-controls.sh approve` con `--base` (`{ clase, refirma_de?, motivo }`), con el clasificador del
 * guion de este mismo árbol, corrido en la carpeta del evento. null si no contesta. `{ sinTiempo: true }` si al freno no
 * le queda tiempo para esperarla, o si no terminó en el plazo que el reloj del freno le dejó: ahí no se sabe la clase, y
 * tampoco queda reloj para el cuadro y la firma, así que el pedido se niega y se repite. `ahora` se pasa en las pruebas.
 */
function clasificarConElGuion(palabras, cwd, env = process.env, ahora = Date.now()) {
  // la lista puede armarse acá por primera vez, y con la máquina cargada se lleva buena parte del reloj: lo que le queda
  // al freno se cuenta después de ella
  const entrada = Date.now();
  // la firma por rango: con la lista que ya armó el cuadro de esta misma decisión, sin armarla otra vez (fila A10)
  const l = listaDeLaDecision(palabras, cwd);
  // sin lista no hay clase: queda en cambio de control, que firma el dueño (el guion por rango tampoco la armaría)
  if (l && l.error) return null;
  const conLista = l && Array.isArray(l.entradas) ? ['--entries', JSON.stringify(l.entradas)] : [];
  const [programa, guion] = lanzadorDeControl(palabras);
  // como el chequeo: cuando lo consulta el freno de seguridad, la clase espera sólo lo que le queda a su reloj menos el
  // margen. Con un plazo mayor que lo que queda nunca vencería sola: cortaría el reloj, con un aviso que no dice qué
  // pasó. Si el reloj no le deja tiempo, o la corta antes de su plazo entero, no hay clase y el pedido se niega
  const queda = quedaAlFreno(env, ahora + (Date.now() - entrada));
  const plazo = queda === null ? PLAZO_DE_LA_CLASE_MS : Math.min(PLAZO_DE_LA_CLASE_MS, queda - MARGEN_DEL_FRENO_MS);
  if (plazo < MINIMO_DEL_CHEQUEO_MS) return { sinTiempo: true };
  const etapa = require('./owner-approvals.js').anotarEtapa;
  etapa('clasificando la firma de controles con el guion', env);
  const r = require('child_process').spawnSync(programa, [guion, 'classify', ...palabras.slice(2), ...conLista],
    { windowsHide: true, cwd: cwd || process.cwd(), encoding: 'utf8', timeout: plazo });
  etapa('decidiendo la firma, después de clasificarla', env);
  if (r.error && r.error.code === 'ETIMEDOUT' && plazo < PLAZO_DE_LA_CLASE_MS) return { sinTiempo: true };
  if (r.status !== 0) return null;
  try { return JSON.parse(String(r.stdout).trim().split('\n').pop()); } catch (_) { return null; }
}

// las opciones del guion de los controles que son rutas
const PATH_OPTIONS = ['--root', '--out', '--file', '--approvals-out', '--files-from'];

/** La primera opción de ruta cuyo valor empieza con «~» (`~`, `~/…`, `~\\…`, `~cuenta/…`): `{ option, value }`, o null. */
function pathWithTilde(palabras) {
  for (const option of PATH_OPTIONS) {
    const i = palabras.indexOf(option);
    const value = i >= 0 ? palabras[i + 1] : undefined;
    if (typeof value === 'string' && value.startsWith('~')) return { option, value };
  }
  return null;
}

/** La lista de una firma de controles por rango (`signature-sources.js listaDelRango`, recordada en el proceso), o null. */
function listaDeLaDecision(palabras, cwd) {
  if (!Array.isArray(palabras) || !esGuionDeControl(palabras[0]) || palabras[1] !== 'approve') return null;
  const i = palabras.indexOf('--root');
  const raiz = path.resolve(cwd || process.cwd(), i >= 0 && palabras[i + 1] != null ? String(palabras[i + 1]) : '.');
  let l = null;
  try { l = require('./signature-sources.js').listaDelRango(palabras, raiz); } catch (_) { return null; }
  // una lista enorme no entra en un argumento ni en el ambiente (en Windows, unos 32 000 caracteres): sigue el camino de
  // siempre, que la arma el guion
  if (l && Array.isArray(l.entradas) && JSON.stringify(l.entradas).length > TOPE_DE_LA_LISTA) return null;
  return l;
}
const TOPE_DE_LA_LISTA = 16000;
// lo más que espera la clase de una firma de controles
const PLAZO_DE_LA_CLASE_MS = 20000;
const SIN_CLASE_A_TIEMPO = 'no llegué a saber si esta firma es un cambio de control o una refirma tras traer main antes de que corte el reloj del freno: la máquina está cargada o es lenta. No se firmó nada y no se gastó ninguna aprobación. Volvé a correr el mismo comando cuando baje la carga.';
// la lista que el chequeo previo de `run-base-controls.sh approve` reusa en lugar de armarla (la lee el guion sólo en el
// chequeo, y la vuelve a comprobar con sus commits y la huella del comando)
const LISTA_DEL_CHEQUEO = 'BASE_CONTROLS_PRECHECK_LIST';

// El chequeo antes de la ventana: el freno corre el guion de la firma con esta variable, y el guion comprueba todo lo que
// exige sin escribir nada y sin usar la firma. Si se negaría, la ventana no se abre: un «Sí» del dueño que el guion
// rechaza después es una firma perdida.
const PRECHEQUEO = 'TYCON_SIGN_PRECHECK';
const PRECHEQUEO_OK = 'tycon-sign-precheck: ok';
// cerrar en deuda, el rojo esperado y apagar el modo autónomo sobre la ejecución de OTRA sesión no salen por trámite: la
// firma de trámite no mira quién la pide, y cualquier sesión le apagaría el lazo a otra. Los pide la coordinadora por
// delegación, o los firma el dueño. Liberar a una sesión frenada (write-after-release) también: el trámite no mira lo
// que escribió el comando que no se pudo mirar. La lista vive en el lugar único de quién firma
const { SIN_TRAMITE_PARA_OTRA } = require('./who-signs.js');
// por dónde llegó la aprobación que el freno va a gastar (`click` o `mensaje`), para el chequeo previo; vacía sin aprobación
const PRECHEQUEO_VIA = 'TYCON_SIGN_PRECHECK_VIA';
// las firmas de guion con requisitos propios; el carril y las firmas sobre un archivo no comprueban nada antes de firmar
// (`adhoc-lane`: el largo del motivo y un tope menor que lo ya tocado se niegan antes de la ventana)
const CON_PRECHEQUEO = new Set(['extra-round', 'save', 'atdd-skip', 'plan-approval', 'control-change', 'refresh-after-main', 'critical-waiver', 'runtime-waiver', 'adhoc-lane', SOBRE_CUPO,
  'manual-test', 'lost-run', 'adversarial-skip', 'review-skip', 'escape:force-manual', 'escape:trust-ran',
  // una deuda sin anotar, un rojo esperado sin ejecución en deuda o con la fecha fuera del tope, una ejecución que no hay
  'escape:cerrar-como-deuda', 'escape:rojo-esperado-de-la-matriz', 'escape:set-autonomous',
  // saltear los mutantes sin motivo, o en un paso que no corre las pruebas
  'escape:no-mutation',
  // nombrar sin id de sesión, o retirar desde una sesión que no es la coordinadora, se niega sin gastar el click
  'designation-set', 'designation-withdraw',
  // dejar pasar el freno de los datos sin un freno anotado, o con un texto que el guion no acepta
  'adhoc-lane:datos',
  // dejar pasar un guardado ajeno sin un pedido anotado
  'adhoc-lane:guardado-ajeno',
  // volver al modo autónomo sin una detención abierta, con el botón de pánico puesto o con un «No» del dueño ya dado
  'autonomy-resume',
  // cerrar como reemplazada por una partición una ejecución cuya historia no se partió después de la apertura
  LOST_RUN_PARTICION]);
// las de sólo click cuyo chequeo corre antes de dar el cuadro: un pedido que el guion niega igual (un motivo en dos
// renglones, una lista inválida) no gasta el click. La vuelta extra también: sin el aviso del tope o la nota de repensar,
// la sesión los agregaría después del click, el cuadro cambiaría y la firma vencería. El camino corto también: sin
// «datos», con una lista inválida o un cupo menor que lo tocado, `adhoc set` lo niega después del click. Cerrar una
// ejecución reemplazada por una partición: con la bandera mal puesta, el guion la niega igual. La exención de la prueba
// en vivo también: con criterios sin correr, el guion la niega después del click (T-1256). El salteo del pase adversarial
// también: pedido con una historia que no tiene su muestra anotada, el guion lo niega después del click (T-1526)
const CHEQUEO_ANTES_DEL_CUADRO = new Set(['designation-set', 'designation-withdraw', 'adhoc-lane:datos', 'adhoc-lane:guardado-ajeno', SOBRE_CUPO, 'extra-round',
  'adhoc-lane', LOST_RUN_PARTICION, 'escape:no-mutation', 'autonomy-resume', 'runtime-waiver', 'adversarial-skip']);
// lo que espera el chequeo: el ok de guardar corre además los controles del commit de cada repo, con su propio plazo de
// 210 s (lib/save-ok.js)
// la exención de los criterios calcula la matriz entera, y con la máquina cargada pasa los 12 s del resto: sin respuesta,
// la firma se le mandaba a la coordinadora aunque el guion la iba a negar, y el click del dueño se perdía (T-1208). Lo
// acota igual lo que le queda al freno (plazoDelChequeo)
const PLAZO_DEL_CHEQUEO = { save: 240000, 'runtime-waiver': 30000 };
// las firmas con un comando que sólo mira si pasaría: sin respuesta del chequeo, no se mandan a la coordinadora
const CHEQUEO_APARTE = { 'runtime-waiver': 'check-runtime-waiver' };
// el de las demás: menos que el reloj del freno entero, que antes calcula los criterios y después valida el click. Si el
// guion no contesta a tiempo, la ventana se abre como siempre y el guion vuelve a comprobar todo al firmar
const PLAZO_DEL_PRECHEQUEO_MS = 12000;
// Con la máquina cargada, lo que corre antes del chequeo puede comerse buena parte del reloj, y un chequeo con su plazo
// entero haría que el reloj del freno corte el comando sin abrir la ventana. Por eso, cuando lo consulta el freno de
// seguridad (que pone en TYCON_SAFETY_DEADLINE_S el segundo en que lo corta su reloj), el chequeo usa sólo lo que le
// queda, menos un margen para lo que viene después (armar la ventana, el registro, contestar). Si no queda ni el mínimo,
// no se corre: la ventana se abre como siempre, la firma la sigue dando el dueño y el guion comprueba todo al firmar.
const MARGEN_DEL_FRENO_MS = 3000;
const MINIMO_DEL_CHEQUEO_MS = 1000;

/** Lo que le queda al freno de seguridad antes de que lo corte su reloj, en ms; null si no lo consulta el freno. */
function quedaAlFreno(env, ahora = Date.now()) {
  const tope = String((env || process.env).TYCON_SAFETY_DEADLINE_S || '');
  return /^[1-9][0-9]{8,11}$/.test(tope) ? Number(tope) * 1000 - ahora : null;
}

// El reloj del freno de seguridad, en segundos: TYCON_SAFETY_TIMEOUT_S de 1 a 50, o 50 (lo mismo que lee el freno).
const RELOJ_MAXIMO_DEL_FRENO_S = 50;
function relojDelFreno(env) {
  const v = String((env || process.env).TYCON_SAFETY_TIMEOUT_S || '');
  const n = /^[1-9][0-9]?$/.test(v) ? Number(v) : RELOJ_MAXIMO_DEL_FRENO_S;
  return n <= RELOJ_MAXIMO_DEL_FRENO_S ? n : RELOJ_MAXIMO_DEL_FRENO_S;
}

/**
 * La negativa de una firma aprobada sin tiempo para firmar: la aprobación sigue sin usar, y dice cómo seguir. Manda a
 * subir el reloj sólo si se puede (debajo de 50): a quien ya lo tiene en 50, eso no le sirve.
 */
function sinTiempoParaFirmar(queda, ids, env) {
  const subir = relojDelFreno(env) < RELOJ_MAXIMO_DEL_FRENO_S ? `subí TYCON_SAFETY_TIMEOUT_S (hasta ${RELOJ_MAXIMO_DEL_FRENO_S}) en el entorno de la herramienta, o ` : '';
  return { decision: 'deny', firmas: ids, texto: `al freno le quedan ${Math.max(0, Math.round(queda / 1000))} s antes de que lo corte su reloj, y no alcanzan para firmar y contestar: la aprobación sigue sin usar. Volvé a correr el mismo comando. Si se repite, ${subir}abrí una sesión nueva: una conversación larga hace más lenta la confirmación.` };
}

/** El plazo del chequeo de `firma`, en ms: el suyo, acotado por lo que le queda al freno; 0 = no hay tiempo. */
function plazoDelChequeo(firma, env, ahora = Date.now()) {
  const propio = PLAZO_DEL_CHEQUEO[firma] || PLAZO_DEL_PRECHEQUEO_MS;
  env = env || process.env;
  const tope = String(env.TYCON_SAFETY_DEADLINE_S || '');
  if (!/^[1-9][0-9]{8,11}$/.test(tope)) return propio;
  const queda = Number(tope) * 1000 - ahora - MARGEN_DEL_FRENO_MS;
  return queda < MINIMO_DEL_CHEQUEO_MS ? 0 : Math.min(propio, queda);
}

/**
 * Corre en modo de chequeo el guion de este mismo árbol que nombran las `palabras` (las de la forma canónica), en la
 * carpeta del evento, con la sesión del evento y la casa de la cuenta: `{ ok: true }` si el guion llegó a la firma con todo en regla,
 * `{ niega: <lo que dijo> }` si se negó antes, null si no contestó (y la ventana se abre como siempre).
 * `{ sinRespuesta: <por qué> }` si no quedó tiempo para correrlo o no terminó en su plazo: para la ventana es lo mismo
 * que null, pero la firma automática y el desvío a la coordinadora, que no tienen a una persona mirando, no siguen sin
 * él: la firma va a la ventana y la da el dueño.
 */
function comprobarConElGuion({ firma, palabras, cwd, sesion, casa, env, via = null }) {
  // el de los controles de la base vive en scripts/ci, y es de la consola o, por su entrada, de node; los demás, al lado
  // del pipeline y de node
  const nombre = base(palabras[0]);
  const etapa = require('./owner-approvals.js').anotarEtapa;
  const deControl = esGuionDeControl(palabras[0]);
  const [programa, guion] = deControl ? lanzadorDeControl(palabras) : [process.execPath, path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', nombre)];
  const plazo = plazoDelChequeo(firma, env);
  if (!plazo) return { sinRespuesta: 'no quedó tiempo para el chequeo del guion antes de que corte el freno' };
  // la firma de controles por rango lleva la lista de esta decisión; sin ella, vacía (nunca la que traiga el ambiente)
  const l = listaDeLaDecision(palabras, cwd);
  const lista = l && Array.isArray(l.entradas) && l.sello ? JSON.stringify({ entries: l.entradas, sello: l.sello }) : '';
  // después de la lista, que anota su propia etapa si la tiene que armar: lo que corre desde acá es el chequeo
  etapa(`corriendo el chequeo de ${nombre} antes de la firma`);
  const r = require('child_process').spawnSync(programa, [guion, ...palabras.slice(1)], { windowsHide: true, cwd: cwd || process.cwd(), encoding: 'utf8', timeout: plazo,
    env: { ...(env || process.env), ...(casa ? { HOME: casa, USERPROFILE: casa } : {}), [PRECHEQUEO]: '1', [PRECHEQUEO_VIA]: via || '', [LISTA_DEL_CHEQUEO]: lista, ...(sesion ? { CLAUDE_CODE_SESSION_ID: sesion } : {}) } });
  // lo que sigue ya no es el chequeo: si el corte llega después, no lo culpa
  etapa(`decidiendo la firma, después del chequeo de ${nombre}`);
  if (r.error && r.error.code === 'ETIMEDOUT') return { sinRespuesta: `el chequeo del guion no terminó en ${Math.round(plazo / 1000)} s` };
  if (r.error || r.status === null) return null;
  if (r.status === 0) return String(r.stdout).split('\n').includes(PRECHEQUEO_OK) ? { ok: true } : null;
  // lo que dijo, sin los renglones informativos («ℹ️ …»): el cuadro tiene lugar para el motivo del rechazo, no para avisos
  // (si todo lo que dijo era informativo, va entero: mejor un aviso de más que un rechazo sin su motivo)
  const dijo = (t) => String(t || '').split('\n').filter((l) => !/^\s*ℹ️/.test(l)).join('\n').trim();
  return { niega: dijo(r.stderr) || dijo(r.stdout) || String(r.stderr || r.stdout || '').trim() || `salió ${r.status}` };
}

// lo que en una pestaña sin permisos se hace sin firma y queda «hecho y avisado»: autorizaciones de rutina, no lo que
// afloja un control (cambiar el estado, cerrar una corrida perdida, subir el tope de un arreglo rápido siguen con firma)
const RUTINA_SIN_PERMISOS = new Set(['save', 'plan-approval', 'adhoc-lane']);
// las que avisan a la persona desde los controles de la delegación de su propio guion (save-ok.js, marker.js adhoc)
const AVISA_SU_GUION = new Set(['save', 'adhoc-lane']);

/**
 * ¿La firma pedida en una pestaña sin permisos es de rutina? `{ ok }` o `{ ok: false, motivo }`. Va sola, sin escapes;
 * un arreglo rápido que ya existe no sube su tope (el que se pide sin `maxFiles` conserva el que tenía).
 */
function rutinaSinPermisos({ guion, pendientes = [], palabras, destino, casa, topes = null, cwd = null, sesion = null }) {
  if (!guion || !RUTINA_SIN_PERMISOS.has(guion) || pendientes.length !== 1 || pendientes[0] !== guion) return { ok: false, motivo: null };
  if (guion !== 'adhoc-lane') return { ok: true };
  let pedido;
  try { pedido = JSON.parse((palabras || [])[3]); } catch (_) { return { ok: false, motivo: 'no pude leer el arreglo rápido que se pide' }; }
  // el que ya tiene la sesión en la copia de la carpeta del pedido, elegido como lo elige el guion (marker-adhoc.js
  // `adhoc set`): `carrilDeLaCopia` del almacén con la misma carpeta, nunca el de otra copia (@story-10.34 B4)
  let existente = null;
  try {
    const io = require(path.join(LIB, 'story-gate-io.js'));
    const dir = stateDir(casa);
    const { carriles, ilegibles } = io.carrilesQueLleva(dir, destino);
    if (ilegibles.length) return { ok: false, motivo: 'no pude leer el arreglo rápido que ya tiene la sesión' };
    const carpeta = carpetaDelPedido({ palabras, cwd, casa, sesion });
    if (!carpeta && carriles.length > 1) return { ok: false, motivo: `la sesión lleva ${carriles.length} arreglos rápidos y no sé en qué copia se pide éste` };
    if (carpeta) existente = io.carrilDeLaCopia(dir, destino, carpeta).carril;
    // uno de antes, sin carpeta ni lista, no dice de qué copia es: si es el único, es ése, como en el guion
    if (!existente && carriles.length === 1 && (!carpeta || !io.copiasDelCarril(carriles[0].carril).length)) existente = carriles[0].carril;
  } catch (_) { return { ok: false, motivo: 'no pude leer el arreglo rápido que ya tiene la sesión' }; }
  if (existente && pedido && pedido.maxFiles !== undefined && Number(pedido.maxFiles) > Number(existente.maxFiles)) {
    return { ok: false, motivo: `subir el tope del arreglo rápido (de ${existente.maxFiles} a ${pedido.maxFiles} archivos) sigue siendo una firma` };
  }
  // la lista pedida para otra sesión se mira con la carpeta de esa sesión, como en la delegación
  const pasa = adhocDeUnaPersona({ palabras, cwd, casa, sesion, topes });
  return pasa ? { ok: false, motivo: pasa } : { ok: true };
}

/**
 * Por qué el `adhoc set` de `palabras` (canónicas, desde el guion) no lo abre la coordinadora por delegación, o null: la
 * regla del freno (`pasaDelCupoDelegado`) con la carpeta del pedido y el cupo de la organización. La preguntan el freno
 * y owner-next (delegation-routing.js `deUnaPersona`): lo que el freno le niega a la coordinadora no se le ofrece.
 */
function adhocDeUnaPersona({ palabras, cwd = null, casa = null, sesion = null, topes = null, soloRiesgoBajo = false, sobreCupo = false, porDelegacion = false } = {}) {
  const c = carpetaYMotivoDelPedido({ palabras, cwd, casa, sesion });
  return pasaDelCupoDelegado(palabras, (topes || topesDelCaminoCorto(casa)).delegado, c.carpeta, { soloRiesgoBajo, sobreCupo, porDelegacion, sinCarpeta: c.problema });
}

/**
 * El pedido que trae el comando, desde sus argumentos (`--banderas` o el texto JSON del primero), o null si no se puede
 * leer. Lee el comando, no lo guardado en disco.
 */
function pedidoDelComando(argumentos) {
  if (String(argumentos[0] || '').startsWith('--')) {
    const p = require(path.join(LIB, 'adhoc-screen.js')).pedidoPorBanderas(argumentos);
    return p && !p.problema && p.payload ? p.payload : null;
  }
  return JSON.parse(argumentos[0]);
}

/**
 * ¿El `adhoc set` de `palabras` (canónicas) es el camino corto que `destino` ya tiene abierto y firmado, tal cual? La
 * regla de adhoc-list.js `pedidoYaAbierto`, con la lista resuelta en la misma carpeta que el guion. Lo que no se puede
 * leer da false: sigue la firma de siempre (T-1799).
 */
function adhocYaAbierto({ palabras, destino, casa = null, cwd = null, sesion = null } = {}) {
  try {
    if (!palabras || palabras[1] !== 'adhoc' || palabras[2] !== 'set' || !destino) return false;
    const pedido = pedidoDelComando(palabras.slice(3));
    if (!pedido || typeof pedido !== 'object' || !Array.isArray(pedido.allowedFiles)) return false;
    const carpetaDeLaLista = carpetaDelPedido({ palabras, cwd, casa, sesion });
    if (!carpetaDeLaLista) return false;
    const L = require(path.join(LIB, 'adhoc-list.js'));
    const n = L.normalizar(pedido.allowedFiles, { cwd: carpetaDeLaLista });
    if (!n || n.problema || !Array.isArray(n.lista)) return false;
    const io = require(path.join(LIB, 'story-gate-io.js'));
    const dir = stateDir(casa || casaDeLaCuenta());
    const actual = io.readAdhoc(dir, destino);
    return L.pedidoYaAbierto({ actual, nueva: n.lista, reason: pedido.reason, maxFiles: pedido.maxFiles, datos: pedido.datos,
      maqueta: pedido.mockup !== undefined || pedido.mockupApproved !== undefined, ciRojo: pedido.ciRojo, firmaVigente: !!(actual && io.adhocFirmado(dir, destino, actual)) });
  } catch (_) { return false; }
}

/**
 * La carpeta contra la que se resuelve la lista de un `adhoc set`: con `--for-session` de otra sesión, la carpeta de
 * trabajo de esa sesión (su transcripción), o null si no se sabe (el guion lo niega igual); si no, `cwd`, la del evento.
 */
function carpetaDelPedido({ palabras, cwd, casa, sesion }) {
  return carpetaYMotivoDelPedido({ palabras, cwd, casa, sesion }).carpeta;
}

/**
 * Lo mismo que `carpetaDelPedido`, con el motivo cuando no hay carpeta: `{ carpeta, problema }`, uno de los dos null. Con
 * el motivo, quien niega dice qué arreglar (una sesión sin ubicar, un `--repo` que no es una carpeta).
 */
function carpetaYMotivoDelPedido({ palabras, cwd, casa, sesion }) {
  // la misma función que el guion y el cuadro de la firma: la lista se resuelve en la misma carpeta en los tres
  const r = require(path.join(LIB, 'adhoc-list.js')).carpetaDeLaLista({ palabras, cwd, casa: casa || casaDeLaCuenta(), sesion });
  return r.carpeta ? { carpeta: r.carpeta, problema: null } : { carpeta: null, problema: r.problema || 'no sé la carpeta del pedido' };
}

/**
 * Por qué un `adhoc set` no entra en el cupo de lo que se abre sin una persona (la delegación, o «hecho y avisado»), o null.
 * Recortarlo callado le daría un arreglo que no pidió: se niega, y el freno da el cuadro para que lo apruebe una persona.
 * `tope`: el cupo delegado de la organización; sin él, se lee.
 */
function pasaDelCupoDelegado(palabras, tope = topesDelCaminoCorto().delegado, cwd = null, { soloRiesgoBajo = false, sobreCupo = false, porDelegacion = false, sinCarpeta = null } = {}) {
  if (!palabras || palabras[1] !== 'adhoc' || palabras[2] !== 'set') return null;
  // cada negativa pasa por `negativaDelegada` (adhoc-list.js), que dice cuáles levanta el modo suspendido del perfil y
  // cuáles siguen del dueño: la misma lista que mira el guion (marker-adhoc.js), así lo que se le ofrece a la coordinadora
  // no lo niega el guion (T-1287, T-1567)
  const L = require(path.join(LIB, 'adhoc-list.js'));
  // lo que no se pudo leer no se midió: sin saber si es de riesgo alto, lo abre una persona (T-852)
  const sinMedir = (porQue) => L.negativaDelegada('no-pude-saber', `no pude leer el camino corto que se pide${porQue ? ` (${porQue})` : ''}, y sin saber si es de riesgo alto lo abre una persona`);
  let pedido;
  // con banderas (la forma de la terminal) se lee con el mismo lector que marker.js
  if (String(palabras[3] || '').startsWith('--')) {
    let p;
    try { p = require(path.join(LIB, 'adhoc-screen.js')).pedidoPorBanderas(palabras.slice(3)); } catch (e) { return sinMedir(e.message); }
    if (!p || p.problema || !p.payload) return sinMedir(p && p.problema);
    pedido = p.payload;
  } else {
    try { pedido = JSON.parse(palabras[3]); } catch (_) { return sinMedir('no es JSON'); }
  }
  if (!pedido || typeof pedido !== 'object') return sinMedir('no es un pedido');
  // estricto, como el que lo clasifica (signatures.js): `null`, `""` o `"5"` no son un tope medido
  if (pedido.maxFiles !== undefined && !(typeof pedido.maxFiles === 'number' && Number.isInteger(pedido.maxFiles))) return sinMedir('el tope de archivos no es un número entero');
  // pasar el tope (`adhoc-lane:sobre-cupo`) es su propia firma, que el perfil puede delegar: el tope no la niega, el
  // riesgo y la lista sí, como en `adhoc set` (T-1287)
  if (!sobreCupo && Number(pedido.maxFiles) > tope) return L.negativaDelegada('tope-delegado', `pedir ${Number(pedido.maxFiles)} archivos supera los ${tope} archivos que se abren sin una persona`);
  // sin lista no se abre: `adhoc set` la niega igual, y sin una persona no se delega un pedido que se va a negar
  if (!Array.isArray(pedido.allowedFiles) || !pedido.allowedFiles.length) return 'falta la lista de archivos ("allowedFiles"): sin ella el camino corto no se abre';
  // la lista: su código cuenta como el cupo pedido
  const codigo = Array.isArray(pedido.allowedFiles) ? pedido.allowedFiles.filter((f) => typeof f === 'string' && L.esCodigoRel(f, { cwd })).length : 0;
  if (!sobreCupo && codigo > tope) return L.negativaDelegada('tope-delegado', `la lista nombra ${codigo} archivos de código y sin una persona se abren hasta ${tope}`);
  // sin la carpeta del pedido (una sesión pedida cuya carpeta no se sabe) el riesgo no se midió, y en el freno no hay
  // otra red: lo abre una persona, y se dice por qué no se supo (`sinCarpeta`, el motivo de `carpetaDeLaLista`)
  if (!cwd) return sinMedir(`sin la carpeta del pedido no sé de qué repo es la lista${sinCarpeta ? `: ${sinCarpeta}` : ''}`);
  const n = L.normalizar(pedido.allowedFiles, { cwd });
  if (!n || !n.lista) return sinMedir(`no pude normalizar la lista${n && n.problema ? `: ${n.problema}` : ''}`);
  // con lo que la rama ya cambió, la misma medida que `adhoc set` y el freno de guardar (T-1279)
  const conLaRama = L.riesgoConLaRama(n.lista, { ciRojo: pedido.ciRojo !== undefined && pedido.ciRojo !== null && pedido.ciRojo !== false });
  const riesgo = conLaRama.riesgo;
  // el modo suspendido del perfil, medido sólo para la delegación: el riesgo alto, con las reglas que cubre; lo demás,
  // con que rija en los repos de la lista
  const suspendidoElRiesgo = porDelegacion && riesgo ? L.suspensionCubreLaLista(conLaRama.lista, riesgo) : null;
  const suspendida = porDelegacion ? L.suspensionRigeEnLaLista(conLaRama.lista) : null;
  if (riesgo) {
    const r = L.negativaDelegada('riesgo-alto', `la lista nombra una ruta de ${L.textoDelRiesgo(riesgo, { cwd })}: un camino corto de riesgo alto lo abre una persona`, { suspendida: suspendidoElRiesgo });
    if (r) return r;
  }
  // de fábrica, la coordinadora abre sólo el de riesgo bajo: lo clasifica la máquina con la lista y los datos (T-1026)
  if (soloRiesgoBajo) {
    const c = L.clasificarCarril({ lista: n.lista, datos: pedido.datos, cwd, riesgo: () => null });
    const f = L.negativaDelegada('de-fabrica', L.negativaDeFabrica({ via: 'delegacion', clasificacion: c, deFabrica: true }), { suspendida: suspendidoElRiesgo || suspendida });
    if (f) return f;
  }
  return L.negativaDelegada('motivo', L.sinUnaPersona({ reason: pedido.reason }), { suspendida });
}

/**
 * ¿La firma pasa por la pestaña en Windows (la ventana, el cuadro o el «aprobado», desde la consola Bash de Git)? null si
 * pasa, o el motivo. No pasan los escapes que ningún guion comprueba (los de una variable, y los de `marker.js` que mira
 * sólo el freno) ni los guiones de consola `.sh` (el de los controles pasa por su entrada de node). Un escape que comprueba su guion (`set-check --force-manual`,
 * `check-count --trust-ran`, `sign-file`) sí pasa: en su forma exacta es una firma de guion, y fuera de ella el freno lo ve
 * como escape y se corre otra vez solo y en su forma. La usan `decidir` y el texto del freno (`ofrecerEnWindows`): una
 * sola lista (@story-8.319).
 */
function noPasaEnWindows({ escapes = [], palabras = null } = {}) {
  if (escapes.some((id) => { const s = firmaDe(id); return !s || s.kind !== 'guion'; })) return 'en Windows un escape no se aprueba en la pestaña';
  // entre la consola de la herramienta y el bash del guion queda un proceso que termina apenas lo lanza: la cadena de
  // padres se corta ahí y nunca se comprobaría. El de los controles entra por su entrada de node (`controlEnLaOtraForma`)
  if (palabras && palabras[0] && base(palabras[0]).endsWith('.sh')) return 'en Windows un guion de consola no se puede comprobar en la pestaña';
  return null;
}

/**
 * El período de aviso de `decidir`: una firma cuya variable tiene fecha de corte (`enforce_from` en env-switches.json)
 * no se pide antes de esa fecha. Pasa con `via: 'aviso'`, el texto en `aviso` y un renglón ESCAPE_NOTICE_PERIOD por
 * sesión, variable y día. Con otras firmas en el mismo comando, ésas se deciden como siempre y la respuesta trae
 * `avisos`. null si ninguna firma del comando está en aviso.
 */
function periodoDeAviso(opciones) {
  const { evento = {}, escapes = [], casa, ahora = Date.now(), antesDelCorte = (v, t) => envSwitches().antesDelCorte(v, t) } = opciones;
  const comando = String((evento.tool_input && evento.tool_input.command) || '');
  const pedidas = [...new Set([...firmasDelComando(comando, opciones.topes || null), ...escapes])];
  const enAviso = pedidas.filter((id) => { const v = variableDelCorte(id); return v !== null && antesDelCorte(v, ahora); });
  if (!enAviso.length) return null;
  const sesion = evento.session_id == null ? null : String(evento.session_id);
  const ES = envSwitches();
  for (const id of enAviso) {
    const v = variableDelCorte(id);
    ES.anotarEscape({ home: casa, sessionId: sesion, kind: 'ESCAPE_NOTICE_PERIOD', variable: v, unaVez: v, ahora: new Date(ahora), firma: id });
  }
  const aviso = enAviso.map((id) => `«${firmaDe(id).approves}»: desde ${ES.corteDe(variableDelCorte(id))} esto pide la firma del dueño; hasta entonces pasa, avisado y anotado`).join(' · ');
  const resto = pedidas.filter((id) => !enAviso.includes(id));
  if (!resto.length) return { decision: 'allow', via: 'aviso', firmas: enAviso, avisos: enAviso, aviso, texto: aviso };
  const r = decidir({ ...opciones, escapes: escapes.filter((id) => !enAviso.includes(id)), sinAviso: enAviso });
  return { ...r, avisos: enAviso, aviso };
}

/**
 * La variable de la lista única cuya fecha de corte rige a la firma `id` (la suya o la que cubre), o null: hasta esa
 * fecha la firma no se pide, se avisa (`decidir`).
 */
function variableDelCorte(id) {
  const s = firmaDe(id);
  if (!s || !s.id.startsWith('escape:')) return null;
  const v = s.covers.map((c) => (c.startsWith('escape:') ? c.slice('escape:'.length) : null)).find((x) => x && envSwitches().corteDe(x));
  return v || null;
}
const envSwitches = () => require('./env-switches.js');

/**
 * Lo que decide el freno ante un evento: `{ decision: 'ask' | 'deny' | 'allow' | 'none', texto, firmas, via? }`. Con
 * `via: 'desviada'` (y el `id` del renglón), la firma la da la coordinadora por delegación (delegation-routing.js).
 * `escapes`: las firmas `freno` que el freno de seguridad vio en el comando (los escapes por variable y con nombre).
 * `aprobaciones`: el módulo de la aprobación explícita (owner-approvals.js), para las pruebas.
 * `delegacion(opciones)`: si la firma corre sin ventana (delegated-signing.js, las dos listas del perfil);
 * `clasificar(palabras, cwd, env, ahora)`: la clase de un `approve` con `--base`; `comprobar(opciones)`: el chequeo antes de la
 * ventana (`comprobarConElGuion`); `arbol` y `casa` se leen si faltan. `plataforma`: la de la máquina; se pasa en las
 * pruebas de la forma de Windows, y no se saca del ambiente. `lista`: `{ arnes, env }` para leer la llave de la lista de
 * firmas; se pasa en las pruebas. `topes`: los del camino corto (`{ delegado, maximo }`), para las pruebas; sin ellos,
 * se leen una vez del perfil del equipo y valen para todo lo que decide. Una firma cuya variable tiene fecha de corte
 * (`enforce_from` en env-switches.json) no se pide antes de esa fecha: pasa con `via: 'aviso'`, el texto del aviso en
 * `aviso` y un renglón ESCAPE_NOTICE_PERIOD por sesión, variable y día; `antesDelCorte(variable, ahora)` se pasa en las
 * pruebas. Primero mira el período de aviso (`periodoDeAviso`), salvo que ya lo haya pasado y lo diga `sinAviso`.
 */
/**
 * La constancia del arreglo del rojo de CI propio (T-985): el freno la deja al soltar el comando sin firma, y el guion la
 * exige antes de abrir el carril. Sin ella, un comando que el freno no vio (escondido en un guion de consola, con la
 * sesión en una variable) abriría el carril de esa sesión sin firma. Ata lo mismo que el pedido de un click: la sesión
 * del evento, el comando exacto (sus palabras) y la carpeta donde lo vio, de un solo uso. Vive en la
 * carpeta del estado (`owner-window/rojo-propio/<sesión>.json`); el guion la lee en la suya, la de la casa con que corre:
 * con la casa cambiada, el carril que abriera tampoco sería el de la máquina.
 */
const ROJO_PROPIO_DIR = 'rojo-propio';
const NO_LO_VIO = 'el freno no vio este comando (sin su constancia, el arreglo del rojo propio no se abre sin firma: corré el comando solo y a la vista, sin un guion de consola ni la sesión en una variable)';

function anotarRojoPropio(dir, { sesion, comando, palabras, cwd, ahora = Date.now() }) {
  const d = path.join(dir, 'owner-window', ROJO_PROPIO_DIR);
  fs.mkdirSync(d, { recursive: true });
  const destino = path.join(d, `${sesion}.json`);
  const tmp = `${destino}.tmp-${process.pid}`;
  let real = cwd;
  try { real = fs.realpathSync(cwd); } catch (_) { /* la carpeta tal como vino */ }
  fs.writeFileSync(tmp, JSON.stringify({ firma: CI_ROJO, sesion, comando, sha256: sha256(comando), palabras, cwd: real, ts: new Date(ahora).toISOString() }), { mode: 0o600 });
  fs.renameSync(tmp, destino);
  return destino;
}

/** El guion: ¿hay una constancia vigente del freno para esta sesión, estos argumentos y esta carpeta? La gasta. `{ ok }` o `{ ok: false, motivo }`. */
function consumirRojoPropio({ dir, sesion, argv = process.argv.slice(1), cwd = process.cwd(), ahora = Date.now(), casa = os.homedir(), plataforma = process.platform } = {}) {
  if (!dir || !SESION.test(String(sesion || '')) || sesion === SIN_SESION) return { ok: false, motivo: NO_LO_VIO };
  const f = path.join(dir, 'owner-window', ROJO_PROPIO_DIR, `${sesion}.json`);
  let reg;
  try { reg = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return { ok: false, motivo: NO_LO_VIO }; }
  let aca = cwd;
  try { aca = fs.realpathSync(cwd); } catch (_) { /* tal como vino */ }
  if (!reg || reg.firma !== CI_ROJO || reg.sesion !== sesion || typeof reg.comando !== 'string' || reg.sha256 !== sha256(reg.comando)
    || reg.cwd !== aca || !mismosArgumentos(reg.palabras, argv, casa, plataforma === 'win32')) return { ok: false, motivo: NO_LO_VIO };
  const edad = ahora - Date.parse(reg.ts);
  if (!(edad >= 0)) return { ok: false, motivo: NO_LO_VIO };
  try { fs.renameSync(f, `${f}.consumido-${ahora}`); } catch (_) { return { ok: false, motivo: NO_LO_VIO }; }
  return { ok: true, registro: reg };
}

/** ¿El pedido es el arreglo del rojo de CI de la propia sesión, sin firma? Ver `decidir`. */
function rojoPropio({ pedidas, comando, can, casa, env }) {
  if (pedidas.length !== 1 || pedidas[0] !== CI_ROJO || !can || can.id !== CI_ROJO) return false;
  if (VARIABLES_DE_SESION.test(comando) || can.palabras.some((w) => w === '--for-session' || w === '--terminal' || /^--(for-session|terminal)=/.test(w))) return false;
  return !WS().delegacion.soloDelDueno(CI_ROJO, { home: casa, env });
}

/**
 * ¿La CI va a pedir el cuadro del dueño en la constancia de la firma pedida (`pendientes`, de a una)? Sin poder leerlo,
 * sí: así ninguna se da sin una persona (una lista de repuesto se queda vieja y deja afuera las que la CI pide hoy).
 */
function pideCuadroDe(pendientes) {
  try { return pendientes.length === 1 && require('./signed-record-approval.js').pideCuadro(pendientes[0]); } catch (_) { return pendientes.length === 1; }
}

/**
 * La delegación del freno: ¿la sesión `sesion` firma sin persona `pendientes`, pedidas para `destino`? La única regla.
 * La usan el freno (`decidir`, cuando la coordinadora corre el comando) y owner-next (signature-list.js `viaQueAnda`,
 * antes de darle la firma a la coordinadora como suya): lo que la lista le da es lo que el freno le deja firmar, y no
 * pueden contradecirse (T-1452). Devuelve `{ delegada, sinDelegar, soloClick, clickDelDueno }`: `delegada`, lo que
 * contestó la delegación del perfil (o null); `sinDelegar`, el motivo para decir cuando el perfil la delega y no salió.
 * Tira si la delegación no se pudo consultar. `firmaGuion`: la firma del guion (para el tope y el camino corto);
 * `palabras` y `cwd`, las del comando que corre quien firma; `repo`, la carpeta donde se mira el modo suspendido (sin él,
 * la de la sesión que trabaja: la propia, o la de destino).
 */
function delegacionDelFreno({ pendientes, firmaGuion = null, sesion, destino, casa, palabras = null, cwd = null, topes = null, delegacion, enWindows = false, repo } = {}) {
  if (delegacion === undefined) delegacion = (o) => WS().delegacion.delegaSinVentana(o);
  // en Windows no se delega: sólo firman el click y el «aprobado»
  // lo que sólo aprueba un click en la pestaña que trabaja no va a la ventana; se delega sólo si es una excepción de
  // trámite que el perfil nombra (pasar el tope del camino corto), pedida por la coordinadora para otra sesión
  const soloClick = pendientes.length === 1 && !!(firmaDe(pendientes[0]) || {}).soloClick;
  // lo que aprueba sólo el click del dueño tampoco va a la ventana; su click vale también en la coordinadora, y se
  // delega con la misma condición (el guardado ajeno; el freno de los datos, nunca: delegated-signing.js)
  const clickDelDueno = pendientes.length === 1 && !!(firmaDe(pendientes[0]) || {}).clickDelDueno;
  let delegada = null;
  let sinDelegar = null;
  // una firma de click que no es de esas no llega a preguntarle a la delegación, diga lo que diga el perfil
  // y la que es sólo del dueño aunque se pida para otra sesión no le pregunta nunca, diga lo que diga la delegación
  // en el modo suspendido (suspension.js) toda firma le pregunta a la delegación, que dice cuáles siguen del dueño; lo que
  // pide el cuadro del dueño en la CI sigue sin delegarse
  // rige sólo en los repos que nombra, mirados en la carpeta de la sesión que trabaja (la propia, o la de destino)
  let repoDelPedido = repo === undefined ? null : repo;
  if (repo === undefined) {
    try {
      repoDelPedido = destino === sesion ? cwd : ((require('./signature-list.js').sesiones(casa).mapa.get(destino) || {}).cwd || null);
    } catch (_) { repoDelPedido = null; }
  }
  let suspendido = false;
  try { const M = WS().modo; suspendido = M.rigeEn(M.suspension({ home: casa }), repoDelPedido); } catch (_) { suspendido = false; }
  const clickDelegable = ((!(soloClick || clickDelDueno) || DELEGABLE_EXCEPTIONS.includes(pendientes[0])) && !pendientes.some((id) => PARA_OTRA_SESION_SIN_DELEGAR.includes(id)) || suspendido) && !pideCuadroDe(pendientes);
  if (!enWindows && clickDelegable) {
    const estado = stateDir(casa);
    const rs = pendientes.map((id) => delegacion({ firma: id, sesion, destino, home: casa, estado, ...(repoDelPedido ? { repo: repoDelPedido } : {}) }));
    if (rs.every((r) => r && r.ok)) delegada = rs[0];
    // una firma que el perfil delega y no se delegó lleva su motivo a la ventana; la que no se delega, no (es lo normal)
    // las que la coordinadora firma de fábrica, en un equipo sin coordinadora acá, tampoco (T-949)
    else sinDelegar = rs.map((r) => r && !r.ok && r.motivo && !WS().delegacion.callarSinCoordinadora(r) && r.motivo)
      .find((m) => m && !/no delega|sólo del dueño|la sesión que implementa/.test(m)) || null;
  }
  // la lista pedida para otra sesión se mira con la carpeta de esa sesión, no con la de quien pide
  // la que la coordinadora firma sólo de fábrica (el perfil no la nombra) se abre sólo con riesgo bajo (T-1026)
  // pasar el tope lo aprueba sólo la persona, como lo exige `adhoc set`: nunca la delegación (T-1335)
  const fueraDelCupo = delegada && firmaGuion === SOBRE_CUPO ? 'pasar el tope del camino corto lo aprueba sólo el click de la persona, nunca la delegación'
    : delegada && firmaGuion === 'adhoc-lane'
      ? adhocDeUnaPersona({ palabras, cwd, casa, sesion, topes, porDelegacion: true, soloRiesgoBajo: !!delegada.soloRiesgoBajo }) : null;
  if (fueraDelCupo) { delegada = null; sinDelegar = fueraDelCupo; }
  return { delegada, sinDelegar, soloClick, clickDelDueno };
}

function decidir({ lanzarAviso, evento = {}, escapes = [], arbol, pid = process.pid, casa, ahora = Date.now(), delegacion, tramite, huellaDeLaMaquina, clasificar = clasificarConElGuion, comprobar = comprobarConElGuion, userInfo, aprobador = approverOf, aprobaciones, plataforma = process.platform, gitBash = buscarGitBash, lista, topes, sinAviso = [], env = process.env, reglas = null } = {}) {
  const arranque = Date.now();
  if (!sinAviso.length) { const p = periodoDeAviso(arguments[0] || {}); if (p) return p; }
  if (!topes) topes = topesDelCaminoCorto(casa);
  const enWindows = plataforma === 'win32';
  // los criterios de un runtime-waiver, calculados una vez para el cuadro y para el detalle
  const criterios = new Map();
  const comando = String((evento.tool_input && evento.tool_input.command) || '');
  const sesion = evento.session_id == null ? '' : String(evento.session_id);
  // la terminal firma para la sesión destino en cuanto se conoce: antes, para la del evento
  let paraTerminal = sesion;
  const negar = (motivo, ids) => negarCon(motivo, ids, paraTerminal);
  // cada regla con nombre de owner-window-rules.js; `reglas` reemplaza una por su nombre (las pruebas)
  const regla = (nombre) => (reglas && typeof reglas[nombre] === 'function' ? reglas[nombre] : R.REGLAS[nombre]);
  // lo que contesta una regla, traducido: null para seguir con la siguiente, o lo que devuelve `decidir`
  const segun = (r, ids) => (r.que === 'niego' ? negarCon(r.texto, ids, paraTerminal, { terminal: r.terminal })
    : r.que === 'no-hace-falta' ? { decision: 'none', firmas: [] } : null);
  // la carpeta y la sesión del evento: la lista de un arreglo rápido se clasifica contra ellas, como en el guion. Sin la
  // carpeta en el evento, la del freno, que corre en la de la sesión
  const donde = { cwd: evento.cwd || process.cwd(), casa, sesion };
  const leidas = firmasDelComando(comando, topes, donde);
  const guiones = Object.assign(leidas.filter((id) => !sinAviso.includes(id)), { ilegible: leidas.ilegible });
  const pedidas = [...new Set([...guiones, ...escapes])];
  if (guiones.ilegible) return negar('no se pudo leer el comando, y nombra un guion de firma', pedidas);
  if (!pedidas.length) return { decision: 'none', firmas: [] };
  const desconocida = pedidas.find((id) => { const s = firmaDe(id); return !s || !['guion', 'freno'].includes(s.kind); });
  if (desconocida) return negar(`«${desconocida}» no es una firma que se pida por consola`, pedidas.filter((id) => firmaDe(id)));
  // la refirma tras traer main no se firma: el guion la reconoce, dice que no hace falta y no escribe nada, y la revisión
  // la acepta con la constancia del dueño que ya está. Se mira antes que la consola, Codex y el árbol de procesos, que
  // sólo importan para una firma: no se le pide nada a nadie. Sólo en su forma exacta y sola
  if (guiones.length === 1 && guiones[0] === CONTROL && !escapes.length) {
    const c0 = canonicaDe(comando, topes, donde);
    if (c0 && c0.id === CONTROL && c0.palabras.includes('--base') && !VARIABLES_DE_SESION.test(comando)) {
      let c = null;
      try { c = clasificar(c0.palabras, evento.cwd, env, ahora + (Date.now() - arranque)); } catch (_) { c = null; }
      // sin saber si es un cambio de control o una refirma no se le pide nada a nadie: nada se gastó, y se repite
      if (c && c.sinTiempo) return { decision: 'deny', firmas: pedidas, texto: SIN_CLASE_A_TIEMPO };
      if (c && c.clase === REFIRMA && typeof c.refirma_de === 'string') return { decision: 'none', firmas: [] };
    }
  }
  // el Sí del dueño es de un comando de la consola: otra herramienta que corre la misma envoltura (Monitor) usaría el
  // registro de ese pedido sin que nadie lo apruebe
  const herramientaDelEvento = evento.tool_name == null ? 'Bash' : String(evento.tool_name);
  { const n = segun(regla('herramientaQueNoEsConsola')({ herramienta: herramientaDelEvento }), pedidas); if (n) return n; }
  // el motivo del arreglo rápido es texto libre y puede nombrar un flag o una variable: en la forma canónica, los
  // controles de abajo miran el comando sin ese argumento (un flag o una variable de verdad siguen a la vista)
  const canAdhoc = canonicaDe(comando, topes, donde);
  const mirado = canAdhoc && (canAdhoc.id === 'adhoc-lane' || canAdhoc.id === SOBRE_CUPO) && canAdhoc.palabras[1] === 'adhoc' && canAdhoc.palabras[2] === 'set'
    ? canAdhoc.palabras.filter((_, i) => i !== 3).join(' ') : comando;
  // el arreglo del rojo de CI de su propio pedido lo abre la sesión sin firma: sólo en su forma exacta y sola, sin una
  // variable de sesión, --for-session ni --terminal, y si el perfil no lo deja al dueño. El guion lo ata al pedido que
  // ESA sesión vio en rojo, y la CI lo vuelve a juzgar. Va antes de Codex y de la consola PowerShell: no pide ventana
  if (!VARIABLES_DE_SESION.test(mirado) && SESION.test(sesion) && sesion !== SIN_SESION && rojoPropio({ pedidas, comando: mirado, can: canAdhoc, casa, env })) {
    // la constancia que el guion exige (T-985): sin ella no abre sin firma. Si no se puede escribir, se niega acá
    try {
      const casaDelEstado = casa === undefined ? casaDeLaCuenta(userInfo ? { userInfo } : undefined) : casa;
      anotarRojoPropio(stateDir(casaDelEstado), { sesion, comando, palabras: canAdhoc.palabras, cwd: donde.cwd, ahora });
    } catch (e) { return negar(`no pude anotar la constancia del arreglo del rojo propio (${e.code || e.message})`, pedidas); }
    return { decision: 'none', firmas: [] };
  }
  // Codex: sin ventana de permiso (owner-window-rules.js `codexSinVentana`)
  { const n = segun(regla('codexSinVentana')({ evento }), pedidas); if (n) return n; }
  // la consola PowerShell de Windows: se niega acá, antes de mirar las aprobaciones, y el renglón de la lista guarda la
  // consola (owner-window-rules.js `powerShellSinComando`)
  {
    const anotar = (marca) => anotarEnWindows({ casa, sesion, comando, can: canonicaDe(comando, topes), guion: guiones.length === 1 ? guiones[0] : null, pendientes: pedidas, cwd: evento.cwd, ahora, lista, marca });
    const n = segun(regla('powerShellSinComando')({ enWindows, herramienta: herramientaDelEvento, gitBash, anotar }), pedidas);
    if (n) return n;
  }
  if (VARIABLES_DE_SESION.test(mirado)) return negar('la sesión destino va con --for-session, no con una variable de sesión en el comando', pedidas);
  if (!SESION.test(sesion)) return negar('el evento no dice de qué sesión es el pedido', pedidas);
  // el guion niega estas formas sin mirar la ventana: pedirla le haría aprobar al dueño algo que no firma
  if (guiones.length && /(^|\s)--(quote|relayed-by|ok)(\s|=|$)/.test(mirado)) return negar('la cita, el reenvío o el --ok ya no firman: el mismo comando sin --quote, --relayed-by ni --ok', pedidas);
  // la forma: una firma `guion` sólo en su forma canónica; un escape, en su forma de siempre
  const can = canonicaDe(comando, topes, donde);
  const guion = guiones.length ? guiones[0] : null;
  if (guiones.length > 1 || (guion && (!can || can.id !== guion))) {
    const s = firmaDe(guion);
    return negar(`la firma va en su forma exacta, sola, sin \`cd …&&\`, variables ni envolturas (${(enWindows && s.windowsCommand) || s.command} …)`, pedidas);
  }
  if (guion && escapes.length) return negar('una firma y un escape en el mismo comando: van por separado', pedidas);
  // `--terminal` firma en la terminal de la persona: fuera de Windows, el guion corrido desde una pestaña no la tiene y
  // niega aunque la persona haya dado el click (T-1269). Se niega antes del cuadro, sin gastar nada, con la forma de la
  // pestaña. En Windows, `--terminal` abre su ventana nueva y sigue como siempre
  if (guion && !enWindows && !vaATerminal(pedidas) && can.palabras.some((w) => w === '--terminal' || /^--terminal=/.test(w))) {
    return negar(`--terminal es para la terminal de la persona, y el guion corrido desde esta pestaña no la tiene: el click no serviría. No se pidió ni se gastó ninguna aprobación: corré, solo, el mismo comando sin --terminal: ${una(sinTerminal(can.palabras), 900)}`, pedidas);
  }
  // la entrada de node del guion de los controles es la forma de Windows: en Mac y Linux la firma tiene una sola forma,
  // la del guion de bash, y la otra se niega antes de la ventana y de gastar la aprobación
  if (!enWindows && guion && esEntradaDeControl(can.palabras[0])) {
    return negar(`la entrada de node del guion de los controles firma sólo en Windows: en esta máquina la firma va con bash. No se pidió ni se gastó ninguna aprobación: corré, solo, ${una(controlEnLaOtraForma(can.palabras, { casa }), 900)}`, pedidas);
  }
  // un guion sin permiso de ejecución no corre: se niega antes de la ventana y de gastar la aprobación
  const sinPermiso = guion ? sinPermisoDeEjecucion(comando, { plataforma, cwd: evento.cwd }) : null;
  if (sinPermiso) return negar(sinPermiso, pedidas);
  // en Windows, el cambio de controles escrito con el guion de bash: la misma firma pasa por la pestaña con su entrada de
  // node. Se niega con ese comando (el del arnés instalado, si lo hay), sin gastar la aprobación y sin el renglón de sólo
  // terminal: la sesión lo repite en esa forma y ahí sale su cuadro
  if (enWindows && guion && DE_CONTROL.has(guion) && base(can.palabras[0]) === GUION_DE_CONTROL) {
    return negar(`${noPasaEnWindows({ palabras: can.palabras })}: en Windows la firma de un cambio de control entra por node. No se pidió ni se gastó ninguna aprobación: corré, solo, ${una(controlEnLaOtraForma(can.palabras, { casa }), 900)}`, pedidas);
  }
  // la firma de control con el guion de una copia: otro freno la niega después de gastar el click (T-582)
  const deCopia = guion && DE_CONTROL.has(guion) ? firmaDeControlConGuionDeCopia(comando, { cwd: evento.cwd, casa, plataforma }) : null;
  if (deCopia) return negar(deCopia, pedidas);
  // la constancia de un cambio de control sin su lista (ni --entries, ni --file, ni --range con --expect): el guion la
  // niega antes de firmar, y el click se perdía (T-1267). Se niega antes del cuadro y del renglón de la lista,
  // y después de lo que pide otra forma del comando (la de Windows, el guion instalado, el permiso de ejecución)
  const recortada = guion === CONTROL ? constanciaRecortada(can.palabras) : null;
  if (recortada) return negar(`${recortada}. No se pidió ni se gastó ninguna aprobación: pedí el comando entero con \`pending\` y corré ése, solo`, pedidas);
  for (const id of escapes) {
    const nombre = id.slice('escape:'.length);
    const s = firmaDe(id);
    const porVariable = /^[A-Za-z_]\w*=\S+ <comando>$/.test(s.command);
    const aLaVista = id === MERGE_BYPASS ? mergeALaVista(comando)
      : id === PEDIDO_DE_AFUERA ? pedidoDeAfueraALaVista(comando)
      : id === CAMBIO_DE_ORIGIN ? cambioDeOriginALaVista(comando)
      : id === CONFIG_GLOBAL ? configGlobalALaVista(comando)
      : porVariable ? variableALaVista(nombre, s.command.split('=')[1].split(' ')[0], comando) : nombreALaVista(comando);
    if (!aLaVista) return negar(`el escape ${nombre} viene escondido (un nombre armado, env, export o una envoltura)`, pedidas);
  }
  const noPasa = enWindows ? noPasaEnWindows({ escapes, palabras: can && can.palabras }) : null;
  if (noPasa) {
    // el renglón de la lista dice que en Windows esta firma va sólo por la terminal (owner-next no arma el cuadro)
    anotarEnWindows({ casa, sesion, comando, can, guion, pendientes: pedidas, cwd: evento.cwd, ahora, lista, marca: { windows: 'solo-terminal' } });
    return negar(noPasa, pedidas);
  }
  if (casa === undefined) {
    try { casa = casaDeLaCuenta(userInfo ? { userInfo } : undefined); } catch (e) { return negar(`no se pudo resolver la casa de la cuenta (${e.message})`, pedidas); }
  }
  // el mismo pedido sobre el camino corto que la sesión destino ya tiene abierto y firmado (T-1799): no se firma de
  // nuevo. El guion lo reconoce, dice «ya está abierto» y no escribe nada; negarlo anotaba otro renglón en la lista de la
  // coordinadora, que lo volvía a firmar. Si el guion no lo ve igual, pide la firma de siempre y, sin ella, no abre
  // también el que pasó el tope: repetido igual, el guion tampoco lo firma de nuevo
  if ((guion === 'adhoc-lane' || guion === SOBRE_CUPO) && pedidas.length === 1 && !escapes.length) {
    const destinoDelPedido = destinoDe(can.palabras, sesion, guion);
    if (SESION.test(destinoDelPedido) && adhocYaAbierto({ palabras: can.palabras, destino: destinoDelPedido, casa, cwd: evento.cwd || null, sesion })) return { decision: 'none', firmas: [] };
  }
  let pendientes = pedidas;
  // la firma de trámite la da el arnés solo (automatic-signing.js): un guion sin escapes, o un escape sin guion
  const deTramite = (ids) => {
    try { return (tramite || WS().tramite.todas)(ids, { home: casa }); } catch (e) { return { ok: false, motivo: `no pude leer qué firmas son de trámite (${e.message})` }; }
  };
  // un solo escape: la constancia del freno de seguridad es una por comando, y un segundo quedaría sin la suya
  let automatica = (guion && !escapes.length) || (!guion && escapes.length === 1) ? deTramite(pendientes) : { ok: false, motivo: null };
  // el árbol: la herramienta, sin otra herramienta ni consola por arriba, con pantalla y sin consolas de fondo
  // los hijos de los padres (sus consolas de fondo) y las herramientas: la búsqueda del click usa esta misma lectura
  arbol = arbolDeLaPlataforma(arbol, plataforma, { pid, hijos: true, herramientas: true });
  // sin el árbol, o sin la herramienta en él, el click no se puede comprobar: ahí la terminal es la única vía
  { const n = segun(regla('arbolIlegible')({ arbol }), pendientes); if (n) return n; }
  // la misma lectura que el diagnóstico del arranque (saleElCuadro); sin el árbol, ninguna herramienta
  const { arriba, i, tool } = arbol ? herramientaDelArbol(arbol, pid) : { arriba: [], i: -1, tool: null };
  { const n = segun(regla('sinLaHerramienta')({ arriba, i }), pendientes); if (n) return n; }
  // una consola de la herramienta que no se reconoce no cuenta como consola: el freno no la ve, y eso se anota
  {
    const avisar = () => avisarConsolaDesconocida(casa, 'FAILED OPEN', 'el freno de firmas no ve esa consola (ni las de fondo ni las de un agente)', ahora);
    const n = segun(regla('consolaDeOtraFormaCerca')({ enWindows, arbol, arriba, i, tool, casa, avisar }), pendientes);
    if (n) return n;
  }
  // una sesión de fondo (`claude --bg`): la ventana de permiso no le llega a nadie seguro, y ahí sólo vale la aprobación
  // explícita (owner-window-rules.js `sesionDeFondo`)
  const fondo = regla('sesionDeFondo')({ arriba, i });
  { const n = segun(fondo, pendientes); if (n) return n; }
  const deFondo = !!(fondo.datos && fondo.datos.deFondo);
  // las consolas de fondo vivas no frenan la firma: pararlas para firmar cortaba el trabajo de fondo. El árbol sólo dice
  // si hay una persona arriba (owner-window-rules.js `otraHerramientaArriba`)
  const arbolNiega = () => segun(regla('otraHerramientaArriba')({ arriba, i, tool, casa, enWindows }), pendientes);
  const saltoElArbol = automatica.ok;
  if (!saltoElArbol) { const n = arbolNiega(); if (n) return n; }
  // una ruta escrita con «~» (--root, --out…) en la firma de los controles: el freno y el cuadro leen el comando tal como
  // está escrito, y ese «~» no es una carpeta (entre comillas, tampoco para el guion). El cuadro no podría decir qué se
  // firma: se niega antes, con la ruta absoluta que va cuando es la de la propia cuenta. Las otras firmas no arman su
  // cuadro con esas rutas, y un «~» sin comillas les llega expandido
  const tilde = guion && can && Array.isArray(can.palabras) && esGuionDeControl(can.palabras[0]) ? pathWithTilde(can.palabras) : null;
  if (tilde) {
    const own = /^~(?:[\\/]|$)/.test(tilde.value) ? ` (${una(path.join(casa || os.homedir(), tilde.value.replace(/^~[\\/]?/, '')), 300)})` : '';
    return negar(`${tilde.option} ${una(tilde.value, 200)} empieza con «~», y ni el cuadro ni el guion lo leen como la carpeta de una cuenta: escribí la ruta absoluta${own} y repetí el comando`, pendientes);
  }
  const destino = destinoDe(can && can.palabras, sesion, guion);
  if (!SESION.test(destino)) return negar(sesionNombrada(guion, can && can.palabras) !== null ? 'la sesión que nombra el comando no se puede leer' : 'la sesión de --for-session no se puede leer', pendientes);
  const pedida = forSessionDe(can && can.palabras);
  if (sesionNombrada(guion, can && can.palabras) !== null && pedida !== null && pedida !== destino) {
    return negar(`el comando nombra la sesión ${una(destino, 80)} y --for-session ${una(pedida, 80)}: van con la misma sesión`, pendientes);
  }
  // el nombre de una sesión sin mirar mayúsculas (T-1006): en un disco que no las distingue, `SES` y `ses` son el mismo
  // marcador. La propia escrita de otra forma entraría por el camino de «otra sesión» (la delegación, el cuadro para
  // otra), y «_NOSESSION» pasaría como una sesión: se niegan, con el nombre como va
  if (destino.toLowerCase() === SIN_SESION && destino !== sesion) return negar(NO_ES_SESION, pendientes);
  if (destino !== sesion && destino.toLowerCase() === String(sesion || '').toLowerCase()) {
    return negar(`la sesión que nombra el comando (${una(destino, 80)}) es la tuya (${una(sesion, 80)}) escrita con otras mayúsculas: escribila igual que la tuya y repetí el comando`, pendientes);
  }
  // --for-session con el nombre de una sesión («Mascherano-8») y no su id: el guion guardaría lo firmado a nombre, y la
  // sesión real no lo vería; el click se perdía (T-1258). Se niega antes del cuadro, con el id
  if (pedida !== null && destino === pedida && destino !== sesion) {
    const ids = idsDelNombre(destino, { casa });
    if (ids.length) return negar(`--for-session ${una(destino, 80)} es el nombre de una sesión, y va su id: ${ids.length === 1 ? `el de ${una(destino, 80)} es ${ids[0]}` : `hay ${ids.length} sesiones con ese nombre (${ids.join(', ')}): elegí la que va`}. No se pidió ni se gastó ninguna aprobación: repetí el comando con el id`, pendientes);
  }
  paraTerminal = destino;
  // una firma sobre un archivo que pidió otra sesión, repetida sin --for-session: se niega antes de pedir la ventana o el
  // cuadro, con el comando que sí le sirve a la sesión dueña
  if (guion && pedida === null && destino === sesion) {
    const duena = pedidoDeOtraSesion({ firma: guion, palabras: can && can.palabras, cwd: evento.cwd || null, casa, sesion, lista, ahora });
    if (duena) return negar(sinForSessionDeOtra(duena), pendientes);
  }
  // la coordinadora no escribe en los repos: una firma sobre un archivo a su nombre (sin --for-session, o con el suyo)
  // no le sirve a nadie
  if (guion && destino === sesion) {
    const sinDestino = coordinadoraSinDestino({ firma: guion, palabras: can && can.palabras, cwd: evento.cwd || null, casa, sesion });
    if (sinDestino) return negar(sinForSessionDeLaCoordinadora(sinDestino, guion, { casa }), pendientes);
  }
  if (destino !== sesion && guion && firmaDe(guion).otherSession !== 'yes') return negar(`«${firmaDe(guion).approves}» no se corre desde la pestaña de otra sesión`, pendientes);
  // la refirma tras traer main: la dice el clasificador del guion (decisión 28); si no la comprueba, cambio de control
  let firmaGuion = guion;
  let refirmaDe = null;
  let aprobadaAntes = null;
  if (automatica.ok && destino !== sesion && SIN_TRAMITE_PARA_OTRA.has(firmaGuion)) automatica = { ok: false, motivo: null };
  // la constancia de esta firma la revisa la CI con el cuadro del dueño (signed-record-approval.js, con la regla en freno):
  // sin una persona (el trámite, la delegación, el desvío a la coordinadora) saldría sin cuadro, el portón la rechazaría y
  // repetir el comando caería otra vez en lo mismo. Va a la persona, con su cuadro; sin poder saberlo, también
  const pideCuadro = pideCuadroDe(pendientes);
  if (automatica.ok && pideCuadro) automatica = { ok: false, motivo: 'la CI pide el cuadro del dueño en esta constancia, y la firma de trámite no lo trae' };
  // un click o un «aprobado» de la persona a ESTE pedido (el cuadro de este comando, con su sello) gana a la firma de
  // trámite: si la persona aprobó, la firma es suya y queda con su vía. Acá sólo se mira; se gasta más abajo, donde se
  // gastan todas. El cuadro se arma sólo si hay alguna aprobación anotada sin vencer: sin ella, el trámite sigue igual
  if (automatica.ok && guion && pendientes.length === 1 && hayAprobacionesAnotadas({ aprobaciones, casa, sesion, ahora })) {
    const cuadro = cuadroPara({ firma: pendientes[0], comando, palabras: can && can.palabras, destino, cwd: evento.cwd, casa, sesion, memo: criterios });
    const a = aprobacionExplicita({ pendientes, sesion, destino, casa, ahora, cwd: evento.cwd, aprobaciones, herramienta: { pid: tool.pid, inicio: tool.inicio }, cuadro: cuadro || {}, arbol });
    if (a.ok) { aprobadaAntes = a; automatica = { ok: false, motivo: null }; }
  }
  if (automatica.ok && guion && pendientes.length === 1) {
    const cupo = firmaGuion === 'adhoc-lane' ? rutinaSinPermisos({ guion: firmaGuion, pendientes, palabras: can && can.palabras, destino, casa, topes, cwd: evento.cwd || null, sesion }) : { ok: true };
    if (!cupo.ok) automatica = { ok: false, motivo: cupo.motivo };
    else if (CON_PRECHEQUEO.has(firmaGuion)) {
      let c = null;
      try { c = comprobar({ firma: firmaGuion, palabras: can.palabras, cwd: evento.cwd, sesion, casa, via: 'automatica' }); } catch (e) { c = { niega: `no pude correr el chequeo del guion (${e.message})` }; }
      // sin el chequeo no se firma sola: va a la ventana y la da el dueño
      if (c && (c.niega || c.sinRespuesta)) automatica = { ok: false, motivo: una(c.niega || c.sinRespuesta, 300) };
    }
    // la máquina donde se firmó, como en la delegación: la constancia de la refirma la exige (run-base-controls.sh)
    let maquina = null;
    if (automatica.ok) {
      try { const fp = (huellaDeLaMaquina || (() => require('./machine-id.js').huella()))(); maquina = fp && !fp.error && fp.huella ? fp.huella : null; } catch (_) { maquina = null; }
      if (!maquina) automatica = { ok: false, motivo: 'no pude leer la huella de esta máquina' };
    }
    if (automatica.ok) {
      try {
        escribirRegistro(casa, { firma: firmaGuion, sesion, destino, tool_use_id: evento.tool_use_id == null ? null : String(evento.tool_use_id),
          sha256: sha256(comando), comando, herramienta: { pid: tool.pid, inicio: tool.inicio }, ts: new Date(ahora).toISOString(), corrida: corridaDe(casa, destino),
          via: 'automatica', maquina, ...(refirmaDe ? { refirma_de: refirmaDe } : {}) });
      } catch (e) {
        return negar(`no se pudo escribir el registro de la firma de trámite (${e.code || e.message})`, pendientes);
      }
      return { decision: 'allow', via: 'automatica', relevo: sesion, firmas: pendientes, texto: `firma de trámite: la da el arnés, sin persona (${firmaDe(firmaGuion).approves})` };
    }
  } else if (automatica.ok && !guion && escapes.length === 1) {
    return { decision: 'allow', via: 'automatica', relevo: sesion, firmas: pendientes, texto: `firma de trámite: la da el arnés, sin persona (${pendientes.map((id) => firmaDe(id).approves).join('; ')})` };
  } else if (automatica.ok) automatica = { ok: false, motivo: null };
  const sinAutomatica = automatica.motivo ? `No salió como firma de trámite: ${una(automatica.motivo, 200)}` : null;
  if (saltoElArbol) { const n = arbolNiega(); if (n) return n; }
  // la delegación: cada firma con todas las llaves del perfil corre sin ventana (AC 22-25). owner-next le hace la misma
  // pregunta antes de darle una firma a la coordinadora (`delegacionDelFreno`)
  let dl;
  try {
    dl = delegacionDelFreno({ pendientes, firmaGuion, sesion, destino, casa, palabras: can && can.palabras, cwd: donde.cwd, topes, delegacion, enWindows });
  } catch (e) { return negar(`no se pudo consultar la delegación del perfil (${e.message})`, pendientes); }
  let { delegada } = dl;
  const { sinDelegar, soloClick, clickDelDueno } = dl;
  // un cuadro de sólo click no se contesta desde la pestaña de otra sesión: para otra, sólo la delegación del perfil
  if (destino !== sesion && soloClick && !delegada) {
    return negar(`«${firmaDe(pendientes[0]).approves}» se pide para otra sesión sólo por la delegación del perfil${sinDelegar ? ` (${una(sinDelegar, 200)})` : ''}: la aprueba la persona con un click en la pestaña de esa sesión`, pendientes);
  }
  // una pestaña que no pide permisos aprueba sola lo que se manda a la ventana: el renglón quedaría a nombre del dueño
  // sin su Sí. Lo que afloja un control se niega ahí, con el comando de la terminal; lo de rutina se hace y queda en el
  // registro como «hecho y avisado» (`rutinaSinPermisos`). Sólo los modos que preguntan llevan a la ventana; uno
  // desconocido no pregunta, y un evento sin el dato tampoco: si la herramienta dejara de mandarlo en una pestaña sin
  // permisos, la ventana se aprobaría sola a nombre del dueño
  const modo = evento.permission_mode == null ? null : String(evento.permission_mode);
  const sinVentana = modo === null || !MODOS_QUE_PREGUNTAN.has(modo);
  const laPestana = modo === null ? 'la herramienta no dice si esta pestaña pide permisos' : `esta pestaña no pide permisos (${una(modo, 40)})`;
  // el desvío (delegation-routing.js): lo que la sesión que trabaja pide para sí y la coordinadora puede firmar por
  // delegación no va a la persona. Se niega sin ventana ni cuadro y queda en la lista con el comando que corre ella. Antes
  // gana la aprobación explícita de la persona; lo de rutina en una pestaña sin permisos sigue «hecho y avisado»; y lo que
  // el guion iba a negar se niega con su texto, sin renglón
  let sinDesvio = null;
  const pideParaSi = Boolean(guion) && pendientes.length === 1 && pendientes[0] === firmaGuion && !escapes.length && destino === sesion
    && forSessionDe(can && can.palabras) === null && !enWindows && !soloClick && !clickDelDueno && !delegada && !pideCuadro;
  if (pideParaSi) {
    const DR = WS().delegacion.desvio();
    let d;
    try { d = DR.delegable({ firma: firmaGuion, destino, casa, palabras: can.palabras, cwd: evento.cwd || null, delegacion, plataforma, ...(lista || {}) }); } catch (e) { d = { ok: false, motivo: `no pude consultar el desvío (${e.message})` }; }
    if (d.ok && !/^[\w-]{1,80}$/.test(String(evento.tool_use_id == null ? '' : evento.tool_use_id))) d = { ok: false, motivo: 'el evento no dice qué pedido es: sin eso la coordinadora no lo puede comprobar' };
    if (!d.ok) sinDesvio = d.callar ? null : d.motivo;
    else {
      const cuadro = cuadroPara({ firma: firmaGuion, comando, palabras: can.palabras, destino, cwd: evento.cwd, casa, sesion, memo: criterios });
      const a = aprobacionExplicita({ pendientes, sesion, destino, casa, ahora, cwd: evento.cwd, aprobaciones, herramienta: { pid: tool.pid, inicio: tool.inicio }, cuadro: cuadro || {}, arbol });
      const rutina = sinVentana && !deFondo ? rutinaSinPermisos({ guion: firmaGuion, pendientes, palabras: can.palabras, destino, casa, topes, cwd: donde.cwd, sesion }) : { ok: false };
      if (!a.ok && !rutina.ok) {
        // un chequeo que no se pudo correr no desvía: el renglón podría ser algo que el guion niega
        let chequeo = null;
        if (CON_PRECHEQUEO.has(firmaGuion)) {
          let c = null;
          try { c = comprobar({ firma: firmaGuion, palabras: can.palabras, cwd: evento.cwd, sesion, casa, via: null }); } catch (e) { chequeo = `no pude correr el chequeo del guion (${e.message})`; }
          if (c && c.niega) return { decision: 'deny', firmas: pendientes, texto: `No te la desvié a la coordinadora: el comando se iba a negar antes de usar la firma. Lo que dijo: ${una(c.niega, 800)}. Arreglá eso y volvé a pedirla` };
          // sin el chequeo no se desvía: la firma va a la ventana y la da el dueño
          if (c && c.sinRespuesta) chequeo = c.sinRespuesta;
        }
        let anotada = null;
        if (chequeo) sinDesvio = chequeo;
        else try {
          anotada = require('./signature-list.js').anotarFirma({ casa, firma: firmaGuion, titulo: firmaDe(firmaGuion).approves, sesion, destino, comando, palabras: can.palabras, cwd: evento.cwd || null, ahora,
            delegable: { comando: d.comando, coordinadora: d.coordinadora, cwd: d.cwdCoord, tool_use_id: String(evento.tool_use_id), plazo_min: Math.round(DR.plazoMs({ casa, ...(lista || {}) }) / 60000) } });
        } catch (e) { sinDesvio = `no pude anotar el renglón para la coordinadora (${e.message})`; }
        if (anotada) {
          avisarOficina(destino, casa);
          return { decision: 'deny', via: 'desviada', firmas: pendientes, id: anotada.id,
            texto: `Esta firma la da la coordinadora por delegación: quedó anotada (${anotada.id}). No le pidas nada a la persona ni repitas el comando: esperá su aviso.` };
        }
      }
    }
  }
  const noSeDesvio = sinDesvio ? `No se desvió a la coordinadora: ${una(sinDesvio, 200)}` : null;
  // donde la ventana no llega (una pestaña sin permisos, una sesión de fondo), vale la aprobación explícita de la persona:
  // su click en el cuadro de opciones o su «aprobado» escrito (owner-approvals.js), uno por firma. Va antes de «hecho y
  // avisado» y de la delegación: si la persona aprobó, la firma es suya, y lo que la coordinadora no puede firmar por su
  // cuenta (un plan delicado, un guardado que toca algo sensible) pasa
  let aprobada = null;
  let sinAprobacion = null;
  // La decisión de seguir en autónomo que el dueño ya dio en su terminal (skills/tycon-pipeline/scripts/lib/
  // autonomy-decision.js): el permiso vive en el estado de la sesión destino, y el comando que lo consume es el mismo
  // que pide la firma. Con un permiso vigente no hay nada que firmar ni que preguntar: el comando lo valida contra la
  // detención y lo gasta; uno vencido o de otra detención no deja pasar, y el comando lo borra
  if (clickDelDueno && pendientes[0] === 'autonomy-resume' && destino === sesion) {
    let permiso = null;
    try { permiso = require(path.join(LIB, 'autonomy-decision.js')).permisoVigente(stateDir(casa), destino); } catch (_) { permiso = null; }
    if (permiso) return { decision: 'none', firmas: [] };
  }
  // a quién va lo que pide esta sesión, con el criterio del freno de preguntas (T-807): con la marca de ausente, la firma
  // no se pide en la ventana de esta pestaña y queda en la lista del dueño; sin ella, la pestaña del dueño pregunta y firma
  // en la suya (`enSuPestana`), también sin ventana, y su firma no va a la lista. Lo que no se pudo leer queda como siempre
  let haciaLaCoordinadora = null;
  let enSuPestana = false;
  if (!deFondo && !enWindows) {
    try {
      const rumbo = require('../hooks/background-question-guard.js').coordinadoraDeLaSesion({ home: casa, sid: sesion, ahora, ...(lista && lista.env ? { env: lista.env } : {}) });
      enSuPestana = !rumbo;
      if (!sinVentana) haciaLaCoordinadora = rumbo;
    } catch (e) {
      haciaLaCoordinadora = null;
      enSuPestana = false;
      try { fs.appendFileSync(path.join(stateDir(casa), 'hook-errors.log'), `[${new Date().toISOString()}] owner-window: no cargué el freno de preguntas (${una(e && e.message, 200)}): la firma de ${sesion} va como siempre, sin el criterio de su pestaña\n\n`); } catch (_) { /* sin registro tampoco */ }
    }
  }
  // un cambio de control con huellas que no son las de la punta lo niega el guion después del click: se dice antes de
  // armar el cuadro, la ventana o el renglón de la lista, y el dueño no clickea para nada (T-976)
  if (esDeControl(pendientes) && can && can.palabras) {
    let fuera = null;
    try { fuera = require('./signature-sources.js').entradasFueraDeLaPunta(can.palabras, evento.cwd); } catch (_) { fuera = null; }
    if (fuera) {
      return { decision: 'deny', firmas: pendientes, texto: `${fuera}. No hay cuadro que aprobar: el guion la negaría después del click. Traé la rama al día y pedí el comando de nuevo de donde salió: \`run-base-controls.sh pending\` para los archivos de control, o el banco de la base (bench-against-base.js) para la firma de todo el pedido.` };
    }
  }
  if (aprobadaAntes || delegada || sinVentana || deFondo || enWindows || soloClick || clickDelDueno || haciaLaCoordinadora) {
    const cuadro = pendientes.length === 1 ? cuadroPara({ firma: pendientes[0], comando, palabras: can && can.palabras, destino, cwd: evento.cwd, casa, sesion, memo: criterios }) : null;
    // la que ganó a la firma de trámite ya se buscó con este mismo cuadro
    const a = aprobadaAntes || aprobacionExplicita({ pendientes, sesion, destino, casa, ahora, cwd: evento.cwd, aprobaciones, herramienta: { pid: tool.pid, inicio: tool.inicio }, cuadro: cuadro || {}, arbol, ...(enSuPestana ? { enLaLista: false } : {}) });
    if (a.ok) { aprobada = a; delegada = null; }
    else if (delegada) sinAprobacion = a.motivo;
    else {
      sinAprobacion = a.motivo;
      // sin aprobación: lo de rutina en una pestaña sin permisos sigue «hecho y avisado»; lo demás se niega y dice cómo
      // aprobarlo. En una sesión de fondo no hay «hecho y avisado»: nadie ve el aviso en la pestaña
      const rutina = rutinaSinPermisos({ guion: firmaGuion, pendientes, palabras: can && can.palabras, destino, casa, topes, cwd: donde.cwd, sesion });
      // nombrar o retirar a la coordinadora: lo que el guion negaría se dice antes del cuadro, sin gastar el click
      let chequeoPrevio = null;
      if (CHEQUEO_ANTES_DEL_CUADRO.has(firmaGuion)) {
        let c = null;
        try { c = comprobar({ firma: firmaGuion, palabras: can.palabras, cwd: evento.cwd, sesion, casa }); } catch (_) { c = null; }
        if (c && c.niega) return { decision: 'deny', firmas: pendientes, texto: `No abrí la ventana ni te doy el cuadro: el comando se iba a negar antes de usar la firma, y el click se perdería. Lo que dijo: ${una(c.niega, 800)}` };
        chequeoPrevio = c;
      }
      if (enWindows || deFondo || !rutina.ok || haciaLaCoordinadora) {
        const donde = soloClick ? (firmaGuion === SOBRE_CUPO ? 'pasar el tope del camino corto no se aprueba en la ventana' : 'esto lo firma el dueño con un click en esta pestaña, no la ventana')
          : clickDelDueno ? (DELEGADAS_POR_DEFECTO.includes(pendientes[0]) ? 'esto lo firma el click del dueño, o la coordinadora pedida para esta sesión; no la ventana' : 'esto lo firma sólo el click del dueño, no la ventana ni la delegación') : enWindows ? 'en Windows la ventana de permiso no firma' : deFondo ? 'esta sesión corre de fondo: la ventana de permiso no le llega a nadie seguro'
          : haciaLaCoordinadora ? 'con la coordinadora viva, la firma no se pide en la ventana de esta pestaña: se la pasa ella al dueño'
          : `${laPestana}: la ventana se aprobaría sola, sin el Sí del dueño`;
        // lo que el guion iba a negar no se le manda a la coordinadora: el click del dueño se perdería. La que se comprueba
        // antes del cuadro ya se comprobó arriba (T-1829). De fondo se comprueban también las demás, salvo guardar: su
        // chequeo corre los controles del commit de cada repo y casi nunca termina antes que el reloj del freno (T-1832)
        const yaComprobada = CHEQUEO_ANTES_DEL_CUADRO.has(firmaGuion);
        if (guion && CON_PRECHEQUEO.has(firmaGuion) && (haciaLaCoordinadora || yaComprobada || (deFondo && firmaGuion !== 'save'))) {
          let c = chequeoPrevio;
          if (!yaComprobada) {
            try { c = comprobar({ firma: firmaGuion, palabras: can.palabras, cwd: evento.cwd, sesion, casa, via: null }); } catch (_) { c = null; }
          }
          if (c && c.niega) return { decision: 'deny', firmas: pendientes, texto: `No anoté el pedido en la lista ni te doy el cuadro: el comando se iba a negar antes de usar la firma, y el click se perdería. Lo que dijo: ${una(c.niega, 800)}. Arreglá eso y volvé a pedirla` };
          // sin respuesta, la firma que se comprueba antes del cuadro no va a una lista que nadie mira desde esta sesión:
          // si el guion la negara, el cuadro cambiaría después del click (T-1829)
          const nadieMira = deFondo || haciaLaCoordinadora;
          if (c && c.sinRespuesta && nadieMira && yaComprobada && !CHEQUEO_APARTE[firmaGuion]) {
            const t = terminalDe(pendientes, paraTerminal);
            return { decision: 'deny', firmas: pendientes, texto: `No anoté el pedido en la lista ni te doy el cuadro: el chequeo de antes de la firma no contestó (${una(c.sinRespuesta, 200)}), y si el comando se negara el click del dueño se perdería. Volvé a correr el mismo comando cuando baje la carga.${t ? ` Si el chequeo vuelve a no contestar, la firma la da el dueño en su terminal: ${una(t, 600)}` : ''}` };
          }
          // sin respuesta del chequeo, la que tiene su comando aparte no va a la lista: no se sabe si el click serviría (T-1208)
          if (nadieMira && c && c.sinRespuesta && CHEQUEO_APARTE[firmaGuion]) {
            const mirar = (can.palabras || []).map((p) => (p === firmaGuion ? CHEQUEO_APARTE[firmaGuion] : p)).join(' ');
            return { decision: 'deny', firmas: pendientes, texto: `No anoté el pedido en la lista ni te doy el cuadro: el chequeo de antes de la firma no contestó (${una(c.sinRespuesta, 200)}), y si el comando se negara el click del dueño se perdería. Mirá antes si pasaría, sin firmar: ${una(mirar, 600)}. Si dice «pasaría», volvé a pedirla; si no, arreglá lo que diga. Si el chequeo vuelve a no contestar, la firma la da el dueño en su terminal: ${una(`${(can.palabras || []).join(' ')} --terminal`, 600)}` };
          }
        }
        const anotado = anotarNegativa({ casa, sesion, destino, guion, pendientes, comando, palabras: can && can.palabras, cuadro, cwd: evento.cwd, ahora, deFondo, lista, enSuPestana });
        // recién anotada, el motivo se lee con la firma en la lista: una sola vía también en la primera negativa (T-864)
        let motivoDeLaAprobacion = a.motivo;
        if (anotado && !aprobadaAntes) {
          const b = aprobacionExplicita({ pendientes, sesion, destino, casa, ahora, cwd: evento.cwd, aprobaciones, herramienta: { pid: tool.pid, inicio: tool.inicio }, cuadro: cuadro || {}, arbol, enLaLista: true });
          if (b && !b.ok && b.motivo) motivoDeLaAprobacion = b.motivo;
        }
        // la sesión que abrió la coordinadora le manda el cuadro a ella; lo que no se pudo leer lo anota la función, y sin
        // poder cargarla, el texto de siempre
        let coordinadora = haciaLaCoordinadora;
        if (deFondo) {
          try { coordinadora = require('../hooks/background-question-guard.js').coordinadoraDeLaSesion({ home: casa, sid: sesion, ahora, ...(lista && lista.env ? { env: lista.env } : {}) }); } catch (e) {
            try { fs.appendFileSync(path.join(stateDir(casa), 'hook-errors.log'), `[${new Date().toISOString()}] owner-window: no cargué el freno de preguntas (${e.message}): el texto de siempre\n\n`); } catch (_) { /* sin registro tampoco */ }
          }
        }
        // sin la lista, la negativa dice por qué el pedido no le llega a la coordinadora
        const sinLista = coordinadora && !anotado ? porQueSinLista({ casa, pendientes, destino, sesion, cuadro }) : null;
        const r = negarSinVentana(`${donde}${rutina.motivo && !enWindows ? `, y ${rutina.motivo}` : ''}; ${motivoDeLaAprobacion}${noSeDesvio ? `. ${noSeDesvio}` : ''}`, pendientes, paraTerminal, cuadro, deFondo, anotado, coordinadora, sinLista);
        // en Windows el click no siempre se puede comprobar (sin Git Bash, o por PowerShell): ahí la terminal sigue a mano
        // (la lista que no terminó en su plazo no habla de ningún click: se repite el comando)
        return enWindows && !/terminal/.test(r.texto) && !listaSinTerminar(cuadro && cuadro.error) ? { ...r, texto: `${r.texto} Si el click no se puede comprobar en esta máquina, va en la terminal: ${terminalDe(pendientes, paraTerminal) || 'el mismo comando con --terminal'}.` } : r;
      }
    }
  }
  // la aprobación del plan en una pestaña que pregunta: vale el click del dueño por la lista (el mismo que vale de fondo);
  // sin él, el renglón queda en su lista además de la ventana. El chequeo del guion va antes del renglón: un comando que
  // se iba a negar no deja renglón
  let comprobado = false;
  if (firmaGuion === 'plan-approval' && !delegada && !aprobada && !sinVentana && !deFondo && !enWindows && !soloClick && !clickDelDueno && pendientes.length === 1) {
    const cuadro = cuadroPara({ firma: pendientes[0], comando, palabras: can && can.palabras, destino, cwd: evento.cwd, casa, sesion, memo: criterios });
    // en la pestaña del dueño presente, el renglón que deja este mismo plan no le quita su «aprobado» (del pase de T-864)
    const a = aprobacionExplicita({ pendientes, sesion, destino, casa, ahora, cwd: evento.cwd, aprobaciones, herramienta: { pid: tool.pid, inicio: tool.inicio }, cuadro: cuadro || {}, arbol, ...(enSuPestana ? { enLaLista: false } : {}) });
    if (a.ok) aprobada = a;
    else {
      let c = null;
      try { c = comprobar({ firma: firmaGuion, palabras: can.palabras, cwd: evento.cwd, sesion, casa, via: null }); } catch (_) { c = null; }
      if (c && c.niega) {
        return { decision: 'deny', firmas: pendientes, texto: `No abrí la ventana: el comando se iba a negar antes de usar la firma, y el «Sí» se perdería. Lo que dijo: ${una(c.niega, 800)}. Arreglá eso y volvé a pedirla` };
      }
      comprobado = true;
      anotarNegativa({ casa, sesion, destino, guion, pendientes, comando, palabras: can && can.palabras, cuadro, cwd: evento.cwd, ahora, deFondo: false, lista });
    }
  }
  let avisado = false;
  if (!delegada && !aprobada && sinVentana) avisado = true;
  // los criterios se calculan antes del chequeo del guion, que tiene su propio plazo: así lo que tarda cada uno entra en
  // el reloj del freno. Lo que contesten se usa más abajo, en el mismo orden de siempre
  if (guion === 'runtime-waiver') criteriosDelPedido(can.palabras, evento.cwd, { casa, destino, sesion, memo: criterios });
  // un cambio de control sin cuadro se niega antes del chequeo del guion, que contestaría con su propio texto («--entries
  // no es JSON») sin decir cómo pedir las rutas de nuevo
  const vistaDeControl = esDeControl(pendientes) ? cuadroPara({ firma: pendientes[0], comando, palabras: can && can.palabras, destino, cwd: evento.cwd, casa, sesion, memo: criterios }) : null;
  if (vistaDeControl && vistaDeControl.error) return negarSinCuadroDeControl(vistaDeControl.error, pendientes);
  // el guion dice antes si se negaría: entonces no hay ventana ni registro (sin respuesta, la ventana se abre como siempre).
  // Con «hecho y avisado», el guion comprueba con esa vía su control previo: si sin persona no sale pero con ella sí, se
  // niega como lo que no es de rutina, con el cuadro para aprobarlo con un click; si se negaría igual, con su texto
  if (guion && !delegada && !comprobado && CON_PRECHEQUEO.has(firmaGuion)) {
    let c = null;
    try { c = comprobar({ firma: firmaGuion, palabras: can.palabras, cwd: evento.cwd, sesion, casa, via: aprobada ? aprobada.via : avisado ? 'avisado' : null }); } catch (_) { c = null; }
    let conPersona = null;
    if (c && c.niega && avisado) { try { conPersona = comprobar({ firma: firmaGuion, palabras: can.palabras, cwd: evento.cwd, sesion, casa, via: null }); } catch (_) { conPersona = null; } }
    if (c && c.niega && conPersona && conPersona.ok) {
      const cuadro = pendientes.length === 1 ? cuadroPara({ firma: pendientes[0], comando, palabras: can.palabras, destino, cwd: evento.cwd, casa, sesion, memo: criterios }) : null;
      const anotado = anotarNegativa({ casa, sesion, destino, guion, pendientes, comando, palabras: can.palabras, cuadro, cwd: evento.cwd, ahora, deFondo, lista, enSuPestana });
      return negarSinVentana(`${laPestana}, y sin persona el control previo de la firma la niega: ${una(c.niega, 600)}; ${sinAprobacion || 'no hay un click'}`, pendientes, paraTerminal, cuadro, deFondo, anotado);
    }
    if (c && c.niega) {
      return { decision: 'deny', firmas: pendientes, texto: `No abrí la ventana: el comando se iba a negar antes de usar la firma, y el «Sí» se perdería. Lo que dijo: ${una(c.niega, 800)}. Arreglá eso y volvé a pedirla` };
    }
  }
  // la ventana dice la misma pregunta que el cuadro de opciones y la lista de firmas (sin el sello); los criterios de
  // un runtime-waiver salen de la memoria de esta consulta
  const vista = vistaDeControl || (pendientes.length === 1 ? cuadroPara({ firma: pendientes[0], comando, palabras: can && can.palabras, destino, cwd: evento.cwd, casa, sesion, memo: criterios }) : null);
  if (vista && vista.error) return negar(vista.error, pendientes);
  // la aprobación explícita se gasta recién acá, cuando el comando ya no se va a negar, y antes de escribir el pedido:
  // nunca queda un pedido vigente con una aprobación sin gastar. Si el pedido no se puede escribir, se devuelve
  const oa = aprobada ? (aprobaciones || require('./owner-approvals.js')) : null;
  if (aprobada) {
    // al freno de seguridad le tiene que quedar tiempo para el pedido y la respuesta: si su reloj lo corta después de
    // gastarla, el comando no corre y la aprobación queda usada. Sin ese tiempo se niega sin gastarla
    const queda = quedaAlFreno(env, ahora + (Date.now() - arranque));
    if (queda !== null && queda < MARGEN_DEL_FRENO_MS) return sinTiempoParaFirmar(queda, pendientes, env);
    const u = oa.consumir(casa, aprobada.aprobacion, { ahora, firma: pendientes[0], sesion });
    if (!u.ok) return negarSinVentana(u.motivo, pendientes, paraTerminal);
  }
  // la delegación que cierra un renglón desviado a la coordinadora lo dice en el registro común (`routed`)
  let routed = false;
  if (guion && delegada) {
    try { routed = Boolean(WS().delegacion.desvio().renglonDesviado({ casa, key: require('./signature-list.js').claveDe(firmaGuion, destino, can.palabras, { cwd: evento.cwd || null, casa }), ahora, ...(lista || {}) })); } catch (e) {
      try { fs.appendFileSync(path.join(stateDir(casa), 'hook-errors.log'), `[${new Date(ahora).toISOString()}] owner-window: no pude saber si la delegación cierra un renglón desviado (${e.message}): queda sin routed\n`); } catch (_) { /* sin registro tampoco */ }
    }
  }
  if (guion) {
    try {
      escribirRegistro(casa, { firma: firmaGuion, sesion, destino, tool_use_id: evento.tool_use_id == null ? null : String(evento.tool_use_id),
        sha256: sha256(comando), comando, herramienta: { pid: tool.pid, inicio: tool.inicio }, ts: new Date(ahora).toISOString(), corrida: corridaDe(casa, destino),
        ...(evento.cwd ? { cwd: String(evento.cwd) } : {}),
        ...(delegada ? { via: 'delegacion', maquina: delegada.maquina, ...(routed ? { routed: true } : {}) } : aprobada ? { via: aprobada.via, aprobacion: aprobada.aprobacion.id, aprobada_en: aprobada.aprobacion.sesion, aprobada_remoto: aprobada.aprobacion.control_remoto, aprobada_ts: aprobada.aprobacion.ts }
          : avisado ? { via: 'avisado' } : {}), ...(sinAprobacion ? { sin_aprobacion: una(sinAprobacion, 300) } : {}), ...(refirmaDe ? { refirma_de: refirmaDe } : {}) });
    } catch (e) {
      if (aprobada) oa.devolver(casa, aprobada.aprobacion);
      return negar(`no se pudo escribir el registro de la ventana (${e.code || e.message})`, pendientes);
    }
  }
  if (delegada) return { decision: 'allow', via: 'delegacion', relevo: sesion, firmas: pendientes, texto: 'firmada por la delegación del perfil' };
  if (aprobada) {
    const remotoConocido = aprobada.aprobacion.control_remoto;
    const conAviso = lanzarAviso ? { lanzarAviso } : {};
    // las del freno con renglón en la lista quedan en el registro común: así se ve quién las dio, y el renglón se cierra
    if ([MERGE_BYPASS, ...Object.keys(DEL_COMANDO_A_LA_VISTA)].includes(pendientes[0])) {
      anotarMergeBypass({ via: aprobada.via, sesion, destino, comando, casa, ahora, remotoConocido, firma: pendientes[0], ...conAviso });
    } else if ((firmaDe(pendientes[0]) || {}).kind === 'freno') {
      // no pasan por `firmar` ni dejan renglón: el aviso es lo único que cuenta que se dieron
      avisarFirmaDelFreno({ firma: pendientes[0], via: aprobada.via, sesion, destino, casa, ahora, remoto: controlRemotoDeLaFirma({ via: aprobada.via, sesion, remotoConocido, casa }), ...conAviso });
    }
    const como = aprobada.via === 'click' ? 'tu click en el cuadro de opciones' : `tu mensaje «${una(aprobada.aprobacion.texto, 80)}»`;
    return { decision: 'allow', via: aprobada.via, relevo: sesion, firmas: pendientes, texto: `aprobada por ${como}: ${firmaDe(pendientes[0]) ? firmaDe(pendientes[0]).approves : pendientes[0]}` };
  }
  if (avisado) {
    return { decision: 'allow', via: 'avisado', relevo: sesion, firmas: pendientes,
      texto: `hecho y avisado: esta pestaña no pide permisos, así que ${firmaDe(firmaGuion).approves} se hace sin firma, con los controles de la delegación, y queda en el registro de firmas` };
  }
  const pregunta = vista ? vista.texto
    : `${pendientes.map((id) => firmaDe(id).approves).join('; ')}. Story ${storyDe(casa, destino)}, sesión ${destino}. El comando: ${una(comando)}.`;
  // la ventana corre en la máquina, no en el teléfono: después de la pregunta, su detalle entero (la ruta que se firma,
  // los criterios enteros)
  const detalle = vista && Array.isArray(vista.detalle) && vista.detalle.length ? `Lo que no entra en el cuadro: ${vista.detalle.join(' · ')}. ` : '';
  const texto = `${aprobador(evento.cwd).label}: ${pregunta} ${detalle}`
    + (sinAutomatica ? `${sinAutomatica}. ` : '')
    + (sinDelegar ? `No se firmó por delegación: ${una(sinDelegar, 200)}. ` : '')
    + (noSeDesvio ? `${noSeDesvio}. ` : '')
    + (vista && vista.pasaElTope ? ` ${require('./owner-approvals.js').renglonDelTope(vista)}` : '');
  return { decision: 'ask', firmas: pendientes, texto };
}

// --- el guion -----------------------------------------------------------------------------------------------------

function mismoArchivo(a, b) {
  const real = (p) => { try { return fs.realpathSync(p); } catch (_) { return path.resolve(p); } };
  return real(a) === real(b);
}

/** Cómo pasa con la persona una firma que el pedido `reg` no pudo dar sin ella: con el cuadro armado para ese comando. */
function comoAprobar(firma, reg, casa) {
  const c = cuadroPara({ firma, comando: reg.comando, palabras: canonica(reg.comando), destino: reg.destino || reg.sesion, cwd: process.cwd(), casa, sesion: reg.sesion });
  const cuadro = c.error ? 'el cuadro de opciones (corré el comando sólo con la persona a la vista y este freno te lo da)' : `este cuadro de opciones, sin cambiarle una letra: «${c.pregunta}», con «${c.opciones[0]}» y «${c.opciones[1]}»,`;
  return `Si lo que frena es que no firma una persona: mostrale ${cuadro} y, con su click, repetí el mismo comando${reg.sin_aprobacion ? ` (ahora: ${reg.sin_aprobacion})` : ''}`;
}

/**
 * ¿El guion de `firma` (proceso `pid`, argumentos `argv` desde el guion) viene del «Sí» de una ventana? `{ ok, registro }`
 * consume el registro; `{ ok: false, motivo }` no escribe nada.
 */
/**
 * El control previo de una excepción de trámite cuyo guion no trae uno propio (signatures.js DELEGABLE_EXCEPTIONS): por
 * la delegación del perfil no hay más que comprobar, porque las llaves las miró el freno al dejar el pedido; «hecho y
 * avisado» no la firma nunca. null para las demás firmas: sin control previo, no salen sin una persona.
 */
function antesDeTramite(firma) {
  if (!DELEGABLE_EXCEPTIONS.includes(firma)) return null;
  return (via, registro) => ((via === 'avisado' || (registro && registro.via === 'avisado'))
    ? { codigo: 1, motivo: 'esta firma la da una persona, o la coordinadora por la delegación del perfil: «hecho y avisado» no la firma' } : null);
}

/**
 * ¿Los argumentos con que corre el guion (`argv`, desde el guion) son las palabras canónicas del comando (`esperado`)?
 * La consola expande `~/` al principio de cada palabra, con su HOME; en Windows, Git Bash le pasa a un programa `/c/x`
 * como `C:/x`, y la ruta se compara sin mayúsculas.
 */
function mismosArgumentos(esperado, argv, casa, enWindows) {
  if (!Array.isArray(esperado) || !esperado.length || argv.length !== esperado.length) return false;
  if (enWindows) {
    return mismaRutaDeWindows(esperado[0], argv[0], casa)
      && esperado.slice(1).every((w, k) => w === String(argv[k + 1]) || (/^(~|\/[A-Za-z])\//.test(w) && mismaRutaDeWindows(w, argv[k + 1], casa)));
  }
  const conTilde = (w, a) => w === a || (w.startsWith('~/') && [casa, os.homedir()].some((h) => path.join(h, w.slice(2)) === a));
  const guion = esperado[0].startsWith('~/') ? path.join(casa, esperado[0].slice(2)) : esperado[0];
  return mismoArchivo(guion, argv[0]) && !esperado.slice(1).some((w, k) => !conTilde(w, String(argv[k + 1])));
}

/**
 * Los pedidos que dejó el freno con un click de la persona (`via: 'click'`) para esta firma y este comando exacto, que
 * el guion usa sin volver a recorrer los procesos: la persona contestó el cuadro en la pestaña de la sesión, y el gancho que anotó el click y el freno que dejó el pedido ya miraron quién corría. Vale el
 * comando que el freno vio, para la sesión y el destino, corrido en la carpeta donde lo vio, de un solo uso y sin
 * vencimiento. Sin la sesión del guion, o sin la carpeta en el pedido, no hay camino del click: sigue la revisión de la
 * consola. Lo que ata es lo que el freno escribió en el pedido; el archivo no prueba más que eso.
 * `{ dir, vigentes }`.
 */
function pedidosPorClick({ firma, argv, casa, ahora, sesion, destino, enWindows, cwd = process.cwd() }) {
  const dir = carpeta(casa);
  const prefijo = `${firma.replace(/[^\w-]/g, '_')}--`;
  let archivos = [];
  try { archivos = fs.readdirSync(dir).filter((f) => f.startsWith(prefijo) && f.endsWith('.json')); } catch (_) { archivos = []; }
  const vigentes = [];
  if (!sesion) return { dir, vigentes };
  // en Windows, la forma de Git Bash (`/c/x`) es la misma carpeta que `C:\x`, sin distinguir mayúsculas
  const real = (c) => {
    let w = String(c);
    const bash = enWindows ? /^\/([A-Za-z])(\/.*)?$/.exec(w) : null;
    if (bash) w = `${bash[1]}:${bash[2] || '/'}`;
    let r;
    try { r = fs.realpathSync(w); } catch (_) { if (!enWindows) return null; r = path.win32.normalize(w); }
    return enWindows ? path.win32.normalize(r).replace(/[\\/]+$/, '').toLowerCase() : r;
  };
  const aca = real(cwd);
  for (const f of archivos) {
    let reg;
    try { reg = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (_) { continue; }
    if (!reg || reg.via !== 'click' || !reg.cwd || !aca || real(reg.cwd) !== aca || reg.firma !== firma || typeof reg.comando !== 'string' || reg.sha256 !== sha256(reg.comando)) continue;
    if (reg.sesion !== sesion) continue;
    if (destino && reg.destino !== destino) continue;
    const can = canonicaDe(reg.comando);
    if (!can || (can.id !== firma && !(firma === REFIRMA && can.id === CONTROL))) continue;
    if (!enWindows && esEntradaDeControl(can.palabras[0])) continue;
    if (!mismosArgumentos(can.palabras, argv, casa, enWindows)) continue;
    const edad = ahora - Date.parse(reg.ts);
    if (!(edad >= 0)) continue;
    vigentes.push({ f, reg });
  }
  return { dir, vigentes };
}

/**
 * Usa el pedido más nuevo de `validos` (`{ f, reg }`): lo que el guion comprueba antes (`antes`), lo marca consumido y
 * vence los anteriores. `{ ok, registro, previo }` o la negativa.
 */
function consumirPedido({ validos, dir, firma, casa, ahora, antes, no }) {
  // sólo vale el último pedido: el más nuevo se consume y los anteriores vencen
  validos.sort((a, b) => Date.parse(b.reg.ts) - Date.parse(a.reg.ts));
  const [ultimo, ...viejos] = validos;
  // lo que el guion comprueba con el pedido a la vista y sin gastarlo (la vía la escribió el freno en el registro); una
  // vía que no se conoce no se lee como la ventana
  const viaDelRegistro = ultimo.reg.via;
  if (viaDelRegistro != null && !VIAS_DEL_REGISTRO.has(viaDelRegistro)) return no(`vía desconocida en el registro de la ventana (${una(viaDelRegistro, 40)})`);
  // lo hecho y avisado en una pestaña sin permisos pasa por los mismos controles que la delegación
  const sinPersona = SIN_PERSONA.has(viaDelRegistro);
  if (sinPersona && !antes) return { ok: false, codigo: 1, motivo: `esta firma la da una persona: su guion no trae el control previo con que sale sin ella (${viaDelRegistro === 'avisado' ? 'hecho y avisado' : 'la delegación'}). ${comoAprobar(firma, ultimo.reg, casa)}` };
  let previo = null;
  if (antes) {
    try { previo = antes(sinPersona ? 'delegacion' : 'ventana', ultimo.reg); } catch (e) { return { ok: false, codigo: 2, motivo: `no pude comprobar el control previo (${(e && e.message) || e})` }; }
    // lo que no se firma sin la persona dice cómo se aprueba con ella, y por qué no contó lo que ya hubiera aprobado
    if (previo && previo.codigo) return { ok: false, codigo: previo.codigo, motivo: sinPersona ? `${previo.motivo}. ${comoAprobar(firma, ultimo.reg, casa)}` : previo.motivo };
  }
  try { fs.renameSync(path.join(dir, ultimo.f), path.join(dir, `${ultimo.f}.consumido-${ahora}`)); } catch (_) { return no('el pedido de la ventana ya se usó'); }
  for (const v of viejos) { try { fs.renameSync(path.join(dir, v.f), path.join(dir, `${v.f}.vencido-${ahora}`)); } catch (_) { /* otro guion ya lo movió */ } }
  return { ok: true, registro: ultimo.reg, previo };
}

function verificar({ firma, argv = [], pid = process.pid, arbol, casa, ahora = Date.now(), userInfo, sesion, destino, antes, plataforma = process.platform, gitBash = buscarGitBash, terminal = null, cwd = process.cwd() } = {}) {
  antes = antes || antesDeTramite(firma);
  const enWindows = plataforma === 'win32';
  const s = firmaDe(firma);
  // `fuera`: el guion no corre dentro de la herramienta (una terminal, la CI): ahí la terminal es la vía y se dice. Dentro
  // de la herramienta no se le da a la sesión el comando de la terminal (T-453)
  const no = (m, { fuera = false } = {}) => ({ ok: false, motivo: `esta firma no pasó por la ventana: ${m}. Pedila de nuevo: el comando solo, en su forma exacta; en una pestaña sin permisos se aprueba con un click en el cuadro de opciones o con un «aprobado» escrito.${fuera ? ` O en tu terminal: ${terminal || (s && s.terminal) || 'el mismo comando con --terminal'}` : ''}` });
  if (!s || s.kind !== 'guion') return no(`«${firma}» no es una firma de guion`);
  if (casa === undefined) {
    try { casa = casaDeLaCuenta(userInfo ? { userInfo } : undefined); } catch (e) { return no(`no se pudo resolver la casa de la cuenta (${e.message})`); }
  }
  // con un click, el pedido del freno alcanza: el guion no vuelve a recorrer los procesos
  const porClick = pedidosPorClick({ firma, argv, casa, ahora, sesion, destino, enWindows, cwd });
  if (porClick.vigentes.length) return consumirPedido({ validos: porClick.vigentes, dir: porClick.dir, firma, casa, ahora, antes, no });
  arbol = arbolDeLaPlataforma(arbol, plataforma, { pid });
  if (!arbol) return no('no pude leer los procesos de la máquina', { fuera: true });
  const m = porPid(arbol);
  let yo = m.get(pid);
  // el piso de Node relanza el guion con el Node del arnés: su padre es el mismo guion con el Node viejo
  // (el relanzado lleva la ruta entera del guion; el padre, la que escribió la consola)
  const llamado = (p) => {
    const w = (enWindows ? palabrasDeWindows(p && p.comando) : String((p && p.comando) || '').trim().split(/\s+/)) || [];
    const programa = base(w[0]);
    return { node: NODES.has(enWindows ? programa.replace(/\.exe$/, '') : programa), guion: base(w[1]), resto: w.slice(2).join(' ') };
  };
  const padre = yo && m.get(yo.ppid);
  if (padre) {
    const a = llamado(padre);
    const b = llamado(yo);
    if (a.node && b.node && GUIONES.has(b.guion) && a.guion === b.guion && a.resto === b.resto) yo = padre;
  }
  let comando;
  let tool;
  if (enWindows) {
    const c = consolaDeWindows(m, yo, casa);
    if (c.otraForma) {
      avisarConsolaDesconocida(casa, 'FAILED CLOSED', 'el click del dueño no valió', ahora);
      return no(`${CONSOLA_CON_OTRA_FORMA} (quedó anotado para quien lo mantiene), así que este click no vale`);
    }
    if (c.motivo) return no(gitBash().path ? c.motivo : `${c.motivo}; ${SIN_GIT_BASH}`, { fuera: true });
    ({ comando, tool } = c);
  } else {
    const consola = yo && m.get(yo.ppid);
    comando = consola ? desenvolver(consola.comando, casa) : null;
    if (comando === null && consola && consolaDesconocida(consola.comando, casa)) {
      avisarConsolaDesconocida(casa, 'FAILED CLOSED', 'el click del dueño no valió', ahora);
      return no(`${CONSOLA_CON_OTRA_FORMA} (quedó anotado para quien lo mantiene), así que este click no vale`);
    }
    if (comando === null) return no('el guion no lo lanzó la consola de la herramienta', { fuera: true });
    tool = m.get(consola.ppid);
    if (!tool || !esHerramienta(tool)) return no('la consola no es de la herramienta', { fuera: true });
  }
  const can = canonicaDe(comando);
  // la refirma tras traer main es el mismo comando que el cambio de control
  if (!can || (can.id !== firma && !(firma === REFIRMA && can.id === CONTROL))) return no('el comando no tiene la forma canónica de la firma');
  // la entrada de node del guion de los controles firma sólo en Windows: acá la forma es una sola, la del guion de bash
  if (!enWindows && esEntradaDeControl(can.palabras[0])) return no('la entrada de node del guion de los controles firma sólo en Windows: en esta máquina la firma va con bash y su guion');
  if (!mismosArgumentos(can.palabras, argv, casa, enWindows)) return no('los argumentos del guion no son los del comando');
  const dir = carpeta(casa);
  const prefijo = `${firma.replace(/[^\w-]/g, '_')}--`;
  let archivos = [];
  try { archivos = fs.readdirSync(dir).filter((f) => f.startsWith(prefijo) && f.endsWith('.json')); } catch (_) { archivos = []; }
  const huella = sha256(comando);
  let ilegibles = 0;
  const validos = [];
  for (const f of archivos) {
    let reg;
    try { reg = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (_) { ilegibles++; continue; }
    const edad = ahora - Date.parse(reg.ts);
    if (reg.firma !== firma || reg.sha256 !== huella || reg.comando !== comando) continue;
    // en Windows el pedido tiene que venir de una aprobación ya dada
    if (enWindows && !VIAS_DE_WINDOWS.has(reg.via)) continue;
    // el registro es de la sesión que pidió y para su destino: el de otra sesión no lo usa nadie más
    if (sesion && reg.sesion !== sesion) continue;
    if (destino && reg.destino !== destino) continue;
    if (!reg.herramienta || reg.herramienta.pid !== tool.pid || reg.herramienta.inicio !== tool.inicio) continue;
    if (!(edad >= 0)) continue;
    validos.push({ f, reg });
  }
  if (validos.length) return consumirPedido({ validos, dir, firma, casa, ahora, antes, no });
  return no(`no hay un pedido vigente de la ventana para este comando${ilegibles ? ` (${ilegibles} registro(s) de la ventana no se pudieron leer)` : ''}`);
}

// la vía de la firma en el registro común (signature-log.js). `revision`: la coordinadora por delegación, respaldada por el
// veredicto aprobado de la revisión automática que ella lanzó (la aprobación del plan)
const VIA_COMUN = { ventana: 'window', terminal: 'terminal', delegacion: 'delegation', revision: 'review', avisado: 'notified', click: 'click', mensaje: 'message', automatica: 'automatic' };

/**
 * El renglón `<firma>-signed` del gates.log: cómo se firmó, quién y para quién. Va antes de la constancia del guion.
 * `anotar(renglon)`: el guion que lo escribe en su propio registro (marker.js, con su carpeta de estado).
 * Después, el renglón del registro común de las firmas; si no se puede escribir, avisa y la firma sigue. `routed`: la
 * firma cierra un renglón que el freno desvió a la coordinadora.
 * El renglón común dice si el proceso donde contestó la persona tenía el control remoto encendido
 * (`controlRemotoDeLaFirma`: `remotoConocido`, lo anotado al contestar, y `herramienta`, el proceso de la ventana). Si lo
 * tenía, o no se pudo saber, se le avisa por los canales de la sesión (`notificar(texto)`, o notify.js).
 * `aprobadaTs`: la hora del click o del mensaje que aprobó la firma, que puede ser anterior al uso; el renglón la lleva
 * (`aprobada_ts`) porque la presencia del dueño se mide con ella (owner-away.js), no con la hora en que la sesión firmó.
 * `persona`, `huella`, `appendSignature`, `avisar`, `notificar` y `casaDeCuenta` se pasan en las pruebas.
 */
function firmar({ firma, via, sesion = null, destino = null, resumen = '', key = null, routed = false, remotoConocido, herramienta = null, casa, ahora = Date.now(), anotar, extra, persona, huella, appendSignature, avisar, notificar, casaDeCuenta, aviso = null, aprobadaTs = null } = {}) {
  // lo que el guion suma al renglón (el ok de guardar, sus huellas) va primero: no pisa quién ni cómo se firmó
  const renglon = { ...(typeof extra === 'function' ? extra({ via, sesion, destino }) : extra || {}), name: `${firma}-signed`, status: 'ok', via, sesion, destino, resumen: una(resumen, 200),
    ...(typeof aprobadaTs === 'string' ? { aprobada_ts: aprobadaTs } : {}) };
  if (anotar) anotar(renglon);
  else {
    const dir = stateDir(casa === undefined ? casaDeLaCuenta() : casa);
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'gates.log'), `${JSON.stringify({ ts: new Date(ahora).toISOString(), ...renglon })}\n`);
  }
  // por la revisión que lanzó la propia sesión (sin coordinadora): firma la revisión, no una coordinadora
  const propia = via === 'revision' && sesion && sesion === destino;
  let quien = via === 'automatica' ? WS().tramite.FIRMANTE : via === 'delegacion' ? `coordinadora (sesión ${sesion})` : propia ? `revisión automática (sesión ${sesion})`
    : via === 'revision' ? `coordinadora (sesión ${sesion}), vía revisión automática`
    : via === 'avisado' ? `sesión ${sesion}, en una pestaña sin permisos (hecho y avisado)` : persona;
  if (quien === undefined) { try { quien = os.userInfo().username; } catch (_) { quien = null; } }
  const escribir = appendSignature || require('./signature-log.js').appendSignature;
  // al lado del gates.log que recibió el renglón -signed: el guion que anota lo escribe en la carpeta de estado de su HOME
  const home = casa !== undefined ? casa : anotar ? os.homedir() : undefined;
  const remoto = controlRemotoDeLaFirma({ via, sesion, remotoConocido, herramienta, casa, casaDeCuenta });
  const enPantalla = avisar || ((m) => console.error(m));
  let r;
  try {
    r = escribir({ signature: firma, via: VIA_COMUN[via] || via, signer: quien, orderedBy: sesion, target: destino, reason: resumen,
      source: path.basename(process.argv[1] || '') || null, ...(key ? { key } : {}), ...(routed ? { routed: true } : {}), remoteControl: remoto, home, now: ahora, huella });
  } catch (e) { r = { ok: false, error: e.message }; }
  if (!r || !r.ok) enPantalla(`⚠️ la firma se dio, pero no quedó en el registro común de firmas: ${(r && r.error) || 'sin respuesta'}`);
  if (hayQueAvisar(remoto, via)) avisarFirmaADistancia({ firma, via, sesion, destino, ahora, remoto, notificar, avisar: enPantalla, que: aviso });
  avisarOficina(destino || sesion, home);
}

/**
 * ¿El proceso donde contestó la persona tenía el control remoto encendido? Según la vía: el click o el «aprobado», lo que
 * anotó el gancho al contestar (`remotoConocido`); la ventana, el proceso de la sesión que firma, ahora, salvo que quien
 * llama ya lo sepa; la terminal se tipea en la máquina (false); lo demás no lo contestó una persona. `true` o `false`,
 * `null` si no se pudo saber y `undefined` si no hay dato (`controlRemotoDelProceso`). Nunca frena la firma. Los registros
 * de sesión viven en la casa de la cuenta, también cuando el guion firma sin `casa` o con otra HOME.
 */
function controlRemotoDeLaFirma({ via, sesion, remotoConocido, herramienta, casa, casaDeCuenta = casaDeLaCuenta }) {
  if (via === 'terminal') return false;
  if (via === 'click' || via === 'mensaje') return remotoConocido;
  if (via !== 'ventana') return undefined;
  if (typeof remotoConocido === 'boolean') return remotoConocido;
  try {
    return require('./owner-approvals.js').controlRemotoDelProceso(casa === undefined ? casaDeCuenta() : casa, herramienta && herramienta.pid, sesion);
  } catch (_) { return null; }
}

// ante la duda se avisa, si contestó una persona: un click a distancia sin aviso es lo que no puede pasar
const CONTESTA_UNA_PERSONA = new Set(['click', 'mensaje', 'ventana']);
const hayQueAvisar = (remoto, via) => remoto === true || (remoto === null && CONTESTA_UNA_PERSONA.has(via));

/** El aviso de una firma que escribe el freno, en un proceso aparte: el freno tiene un plazo corto y la red puede tardar. */
function lanzarAvisoDeFirma(datos, { casa, spawn = require('child_process').spawn } = {}) {
  const hijo = spawn(process.execPath, [__filename, 'remote-signature-notice', JSON.stringify(datos)], { detached: true, windowsHide: true, stdio: 'ignore' });
  hijo.on('error', (e) => anotarAvisoPerdido(`el proceso del aviso no arrancó (${e.message})`, casa));
  hijo.unref();
}

/** El aviso de una firma que aprobó el freno, si hace falta. */
function avisarFirmaDelFreno({ firma, via, sesion, destino, casa, ahora, remoto, lanzarAviso = lanzarAvisoDeFirma }) {
  if (!hayQueAvisar(remoto, via)) return;
  try { lanzarAviso({ firma, via, sesion, destino, ahora, remoto }, { casa }); } catch (e) { anotarAvisoPerdido(`el proceso del aviso no arrancó (${e.message})`, casa); }
}

/** La salida del freno: un turno después, para que el error de arranque del aviso alcance a anotarse. */
function salirTrasElAviso() {
  setImmediate(() => process.exit(0));
}

/** Lo que corre ese proceso. No tiene pantalla: lo que no salga queda en hook-errors.log. */
function correrAvisoDeFirma(argumento, { casa, notificar } = {}) {
  const avisar = (m) => anotarAvisoPerdido(m, casa);
  try {
    avisarFirmaADistancia({ ...JSON.parse(argumento), notificar, avisar });
  } catch (e) { avisar(`el aviso no salió: sus datos no se pudieron leer (${e.message})`); }
}

/** Un aviso de firma que se perdió sin pantalla donde decirlo. */
function anotarAvisoPerdido(motivo, casa) {
  try {
    fs.appendFileSync(path.join(stateDir(casa === undefined ? casaDeLaCuenta() : casa), 'hook-errors.log'), `[${new Date().toISOString()}] owner-window: firma a distancia: ${motivo}\n\n`);
  } catch (_) { /* sin registro tampoco */ }
}

/**
 * El aviso de una firma dada con el control remoto encendido, o sin poder saberlo, por los canales de la sesión: quien
 * tenga la cuenta o el teléfono del dueño puede contestar el cuadro, y así el dueño se entera en el momento. Si no sale,
 * se dice en pantalla (`avisar`) y la firma sigue: el registro de firmas es la constancia.
 */
// `que`: lo que se firmó, cuando la frase del catálogo y la sesión destino no lo dicen (retirar a otra sesión, 8.314)
function avisarFirmaADistancia({ firma, via, sesion, destino, ahora, remoto = true, notificar, avisar, que = null }) {
  const s = firmaDe(firma);
  const hora = `${new Date(ahora).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  const como = remoto === true ? 'Firma con el control remoto encendido' : 'Firma de la que no se pudo saber si el control remoto estaba encendido';
  const texto = `${como}: ${que || `${s ? s.approves : firma}, sesión ${destino || sesion}`}, por ${VIA_COMUN[via] || via}, a las ${hora}. Si no la diste vos, mirá el registro de firmas.`;
  try {
    if (notificar) { notificar(texto); return; }
    const notify = require('./notify.js');
    const c = notify.canalesDeLaSesion();
    if (c.problema) { avisar(`⚠️ firma a distancia: el aviso no salió (${c.problema}); queda en el registro de firmas`); return; }
    // sin canales, `avisar` da por entregado lo que nadie recibió
    if (!c.canales || !c.canales.length) { avisar('⚠️ firma a distancia: el aviso no salió: la sesión no tiene canales; queda en el registro de firmas'); return; }
    const r = notify.avisar({ canales: c.canales, mail: c.mail, chat: c.chat, texto, lado: 'sesion' });
    if (!r || !r.entregado) avisar('⚠️ firma a distancia: el aviso no salió por ningún canal; queda en el registro de firmas');
  } catch (e) { avisar(`⚠️ firma a distancia: el aviso no salió (${e.message}); queda en el registro de firmas`); }
}

// --- las firmas sobre un archivo ------------------------------------------------------------------------------------

/** La ruta real de un archivo: la de su carpeta resuelta y su nombre (el archivo puede no existir todavía). */
function rutaReal(archivo, cwd) {
  const abs = path.resolve(cwd || process.cwd(), String(archivo));
  try { return fs.realpathSync(abs); } catch (_) { /* todavía no existe */ }
  try { return path.join(fs.realpathSync(path.dirname(abs)), path.basename(abs)); } catch (_) { return abs; }
}

function constanciaDe(casa, firma, sesion, real) {
  return path.join(carpeta(casa), 'files', `${firma}--${sesion}--${sha256(real).slice(0, 16)}.json`);
}

function deArchivo(firma) {
  if (!FIRMAS_DE_ARCHIVO.includes(firma)) throw new Error(`«${firma}» no es una firma sobre un archivo (${FIRMAS_DE_ARCHIVO.join(', ')})`);
}

/**
 * La constancia de una firma sobre un archivo, para la sesión que lo va a escribir: la deja el guion después de firmar.
 * `aprobacion`: lo que el registro del cuadro guarda de la aprobación de la persona (signed-record-approval.js
 * `aprobacionDe`), para que quien escribe la constancia en el repo la lleve.
 */
function firmarArchivo({ firma, via, sesion, archivo, cwd, casa, ahora = Date.now(), aprobacion = null } = {}) {
  deArchivo(firma);
  if (!SESION.test(String(sesion || ''))) throw new Error('la constancia necesita la sesión que escribe el archivo');
  if (casa === undefined) casa = casaDeLaCuenta();
  const real = rutaReal(archivo, cwd);
  const destino = constanciaDe(casa, firma, sesion, real);
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  const tmp = `${destino}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify({ ts: new Date(ahora).toISOString(), firma, via, sesion, destino: sesion, archivo: real, ...(aprobacion ? { aprobacion } : {}) }), { mode: 0o600 });
  fs.renameSync(tmp, destino);
  return destino;
}

/**
 * ¿Hay una constancia vigente de `firma` para esta sesión y este archivo? `{ ok: true, constancia }` la consume (una
 * escritura por firma); `{ ok: false, motivo }` no toca nada.
 */
function consumirArchivo({ firma, sesion, archivo, cwd, casa, ahora = Date.now() } = {}) {
  deArchivo(firma);
  if (!SESION.test(String(sesion || ''))) return { ok: false, motivo: 'el evento no dice de qué sesión es la escritura' };
  if (casa === undefined) {
    try { casa = casaDeLaCuenta(); } catch (e) { return { ok: false, motivo: `no se pudo resolver la casa de la cuenta (${e.message})` }; }
  }
  const real = rutaReal(archivo, cwd);
  const f = constanciaDe(casa, firma, sesion, real);
  let c;
  try { c = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) {
    if (e.code !== 'ENOENT') return { ok: false, motivo: `la constancia de la ventana no se pudo leer (${e.code || e.message})` };
    // una escritura que murió con la firma reservada la dejó perdida: no es lo mismo que no haberla firmado
    let perdida = false;
    try { perdida = fs.readdirSync(path.dirname(f)).some((x) => x.startsWith(`${path.basename(f)}.reservado-`)); } catch (_) { /* sin carpeta: no hay firma */ }
    return { ok: false, motivo: perdida ? 'la firma de la ventana quedó reservada por una escritura que no terminó: se perdió, firmala de nuevo' : 'no hay una firma de la ventana para este archivo' };
  }
  if (c.firma !== firma || c.sesion !== sesion || c.archivo !== real) return { ok: false, motivo: 'la constancia de la ventana es de otra firma, sesión o archivo' };
  const edad = ahora - Date.parse(c.ts);
  if (!(edad >= 0)) return { ok: false, motivo: 'la constancia de la ventana tiene una hora que no se puede leer' };
  // dentro del despachador la firma queda reservada (otra escritura ya no la encuentra) y al final se gasta, si ninguna
  // regla del evento frenó la escritura, o vuelve a su lugar; si el despachador muere en el medio, queda reservada: perdida
  const espera = globalThis[CONSUMOS];
  if (Array.isArray(espera) && espera.some((x) => x.f === f)) return { ok: true, constancia: c };
  const destino = Array.isArray(espera) ? `${f}.reservado-${process.pid}-${ahora}` : `${f}.consumido-${ahora}`;
  try { fs.renameSync(f, destino); } catch (e) {
    return { ok: false, motivo: e.code === 'ENOENT' ? 'la firma de la ventana ya se usó' : `la firma de la ventana no se pudo reservar (${e.code || e.message})` };
  }
  if (Array.isArray(espera)) {
    espera.push({ f, reservado: destino, ahora });
    // en el hilo de un freno con el reloj común, el hilo principal también la conoce: si el reloj corta el despachador
    // antes de cerrarla, la devuelve (hook-pre-edit). El mensaje va sin la constancia: sólo las rutas y la hora
    try {
      const wt = require('worker_threads');
      if (!wt.isMainThread && wt.parentPort) wt.parentPort.postMessage({ nota: { reserva: { f, reservado: destino, ahora } } });
    } catch (_) { /* sin hilo principal a quien decírselo, queda como antes */ }
  }
  avisarOficina(sesion, casa);
  return { ok: true, constancia: c };
}

/**
 * Cierra las firmas que reservó `consumirArchivo` dentro del despachador: con `paso` se gastan, sin `paso` vuelven a su
 * lugar, salvo que ya haya ahí una firma nueva. Devuelve los errores (`[{ f, error }]`): una firma que no se pudo cerrar no se da por cerrada en silencio.
 */
function confirmarConsumos(lista, { paso = true } = {}) {
  const errores = [];
  for (const { f, reservado, ahora } of lista || []) {
    try {
      if (paso) fs.renameSync(reservado, `${f}.consumido-${ahora}`);
      else {
        // vuelve sin pisar: si la persona firmó otra vez mientras tanto, queda la nueva y la vieja se descarta
        try { fs.linkSync(reservado, f); } catch (e) { if (e.code !== 'EEXIST') throw e; }
        fs.unlinkSync(reservado);
      }
    } catch (e) { errores.push({ f, error: e.code || e.message }); }
  }
  return errores;
}

// la ruta como la lee la consola: entre comillas simples si leería otra cosa (espacios, `$`, `;`, comillas, paréntesis…)
const rutaParaLaConsola = (archivo) => (archivo
  ? (/^[A-Za-z0-9_./:@%+=,-]+$/.test(archivo) ? archivo : `'${String(archivo).replace(/'/g, "'\\''")}'`) : '<archivo>');

// marker.js por la ruta estable bajo la carpeta personal: no cambia al actualizar y no lleva `~` (lib/open-runs.js)
const markerEstable = (casa) => require(path.join(LIB, 'open-runs.js')).markerEstable(casa);
// lo que ninguna cita lee igual en PowerShell 5.1, PowerShell 7, cmd y bash, entre comillas dobles (@story-8.319)
// (dos barras invertidas seguidas, como en una ruta de red `\\servidor\…`, bash las lee como una)
const NO_SE_CITA = /["$`%\r\n]|\\\\/;

/**
 * La forma de la ventana de una firma sobre un archivo: la corre el agente y la persona dice que sí en la ventana de
 * permiso. Lo usan los carteles de los frenos de escritura. Con `node` y la ruta estable de marker.js, y el archivo
 * entre comillas dobles (@story-8.319); un archivo que no se cita así va como lo lee bash.
 */
function comoSeFirma(firma, archivo, { casa } = {}) {
  const a = archivo ? (NO_SE_CITA.test(String(archivo)) ? rutaParaLaConsola(archivo) : `"${archivo}"`) : '<archivo>';
  return `${markerEstable(casa || os.homedir())} sign-file ${firma} ${a}`;
}

/** Por qué una firma sobre `archivo` no tiene forma de la terminal, o null si la tiene. */
function sinFormaDeTerminal(archivo, { casa } = {}) {
  const home = casa || os.homedir();
  if (archivo && NO_SE_CITA.test(String(archivo))) return 'la ruta del archivo trae algo ($, ", `, %, dos barras invertidas o un salto de línea) que PowerShell, cmd y bash no leen igual entre comillas: la forma de la terminal no se puede dar; renombrá el archivo, o firmá en la ventana desde la consola Bash';
  if (NO_SE_CITA.test(String(home))) return 'tu carpeta personal trae algo ($, ", `, %, dos barras invertidas o un salto de línea) que PowerShell, cmd y bash no leen igual entre comillas: la forma de la terminal no se puede dar';
  return null;
}

// la forma de la terminal para cualquier comando: la misma función que usan los carteles de la ejecución perdida
const { enLaTerminal, SIN_SESION_TERMINAL } = require(path.join(LIB, 'home-command.js'));

/** La forma de la terminal de una firma sobre un archivo (`enLaTerminal` con `sign-file`), o null sin sesión o sin cita. */
function comoSeFirmaEnLaTerminal(firma, archivo, sesion, { casa } = {}) {
  if (sinFormaDeTerminal(archivo, { casa })) return null;
  return enLaTerminal(comoSeFirma(firma, archivo, { casa }), sesion);
}

/**
 * Las formas de firmar, cada una dicha para quién es: `{ ventana, terminal, renglonTerminal, renglones }`. Los carteles
 * imprimen `renglones` (con la sangría que quieran), así ninguno escribe el comando a mano. La forma de la terminal no
 * va en `renglones` (T-453): el agente se la pasaba al dueño, cuando la firma tiene su ventana o su cuadro. Va sólo en
 * Windows, donde el click no siempre se puede comprobar; `renglonTerminal` la trae siempre, para quien la necesite.
 */
function formasDeFirmar(firma, archivo, sesion, { casa, plataforma = process.platform } = {}) {
  const ventana = comoSeFirma(firma, archivo, { casa });
  const terminal = comoSeFirmaEnLaTerminal(firma, archivo, sesion, { casa });
  const sinCita = sinFormaDeTerminal(archivo, { casa });
  // la que la coordinadora pide para esta sesión sin delegarla: el dueño la aprueba en la pestaña de ella
  const desdeLaCoordinadora = PARA_OTRA_SESION_SIN_DELEGAR.includes(`escape:${firma}`) && SESION.test(String(sesion || '')) && sesion !== SIN_SESION
    ? `${ventana} --for-session ${sesion}` : null;
  const renglonTerminal = terminal ? `o en tu terminal: ${terminal}` : `o en tu terminal: ${sinCita || SIN_SESION_TERMINAL}`;
  return {
    ventana,
    terminal,
    renglonTerminal,
    desdeLaCoordinadora,
    renglones: [
      `en la ventana de permiso (la corre el agente y vos decís que sí), o, donde la ventana no llega, con tu click en el cuadro: ${ventana}`,
      ...(plataforma === 'win32' ? [renglonTerminal] : []),
      ...(desdeLaCoordinadora ? [`o desde la pestaña de la coordinadora, que la pide para esta sesión y vos la aprobás ahí (nunca por delegación): ${desdeLaCoordinadora}`] : []),
    ],
  };
}

function ttyDeVerdad() {
  const rw = require(path.join(LIB, 'runtime-waiver.js'));
  return {
    windows: rw.esWindows(), hay: rw.hasTty, preguntar: rw.promptTty, confirmarFrase: rw.confirmarFrase,
    // Windows: la ventana nueva (la abre el proceso de afuera; el de adentro se anota y espera una tecla al terminar)
    enVentana: () => process.env[rw.MARCA_VENTANA] === '1',
    abrir: (o) => rw.abrirVentana(o),
    dentro: () => rw.dentroDeLaVentana(),
  };
}

/**
 * En Windows la terminal no se lee: el comando se corre otra vez en una ventana nueva y la firma se da adentro. El
 * proceso de afuera sale con el código de la ventana (`salir`); si no se abrió o venció, devuelve 1 sin firmar.
 */
function porLaVentana({ argv, t, salir = process.exit, aprobador = approverOf }) {
  console.error('🪟 Abro una ventana nueva para la firma: seguí ahí.');
  const v = t.abrir({ programa: process.execPath, script: argv[0], args: argv.slice(1), titulo: aprobador(process.cwd()).label });
  if (v.estado !== 'cerrada') return { codigo: 1, motivo: require(path.join(LIB, 'runtime-waiver.js')).porQueNoFirmoLaVentana(v) };
  salir(v.codigo === 0 ? 0 : (v.codigo || 1));
  return { codigo: v.codigo === 0 ? 0 : (v.codigo || 1), via: 'ventana-nueva' };
}

/**
 * La firma en la terminal del dueño (`--terminal`): `/dev/tty` y «firmo»; en Windows, la ventana nueva y tres palabras.
 * `{ codigo: 0 }` firmó (con `via: terminal`), 1 no firmó, 2 no hay terminal (nada escrito).
 */
function porTerminal({ firma, sesion = null, destino = null, resumen = '', casa, ahora = Date.now(), tty, anotar, extra, aprobador = approverOf } = {}) {
  const s = firmaDe(firma);
  const t = tty || ttyDeVerdad();
  const quien = aprobador(process.cwd());
  if (!t.hay()) return { codigo: 2, motivo: `esta firma se da en ${quien.terminal}, y aquí no hay una` };
  const que = `${quien.label}: ${s ? s.approves : firma}${resumen ? ` (${una(resumen, 200)})` : ''}${destino ? `, sesión ${destino}` : ''}.`;
  let ok;
  // en Windows también: la ventana dice qué se firma antes de pedir las tres palabras
  if (t.windows) { console.error(`\n${que}`); ok = t.confirmarFrase({}); }
  else {
    // un renglón vacío (un Enter de más) vuelve a preguntar, hasta tres veces; otra respuesta no firma y lo dice
    let dijo = '';
    for (let vez = 0; vez < 3 && !dijo; vez++) dijo = String(t.preguntar(vez ? 'Escribí «firmo» para firmar: ' : `\n${que}\nPara firmar, escribí «firmo»: `) || '').trim();
    ok = dijo.toLowerCase() === 'firmo';
    if (!ok) return { codigo: 1, motivo: `no se firmó: ${dijo ? `escribiste «${una(dijo, 40)}», no «firmo»` : 'no escribiste nada'}. Para firmar, repetí el comando y escribí «firmo»` };
  }
  if (!ok) return { codigo: 1, motivo: 'no se firmó' };
  firmar({ firma, via: 'terminal', sesion, destino, resumen, casa, ahora, anotar, extra });
  return { codigo: 0, via: 'terminal' };
}

/**
 * Lo que llama cada guion de firma antes de actuar: con `--terminal`, la terminal; si no, la ventana. Devuelve
 * `{ codigo, motivo?, via?, destino?, firmada? }`; con 0, el renglón `-signed` ya está escrito. `propia`: la sesión sobre
 * la que actúa el guion; un registro para otra sesión destino no la firma. `firmada`: la firma que se dio, cuando no es
 * la que se pidió (la refirma tras traer main que el dueño aprobó como cambio de control).
 * `antes(via, registro)`: lo que el guion comprueba antes de la firma, con la vía ya sabida y el pedido sin gastar
 * (`{ codigo, motivo }` para no firmar; null para seguir). `extra`: campos más para el renglón `-signed` (o una función
 * que los da, llamada al firmar con `{ via, sesion, destino }`).
 */
/**
 * El aviso de lo hecho sin firma en una pestaña sin permisos, por los canales de la sesión (`notify.js`). Si no sale, se
 * dice en pantalla: lo hecho ya quedó en el registro de firmas, que es la constancia.
 */
function avisarHecho({ firma, sesion, destino, que, notificar }) {
  const s = firmaDe(firma);
  const texto = `Hecho y avisado: ${s ? s.approves : firma}${destino ? `, sesión ${destino}` : ''}${sesion && sesion !== destino ? ` (lo pidió ${sesion})` : ''}. ${una(que, 200)}`;
  try {
    if (notificar) { notificar(texto); return; }
    const notify = require('./notify.js');
    const s = notify.canalesDeLaSesion();
    if (s.problema) { console.error(`⚠️ hecho y avisado: el aviso no salió (${s.problema}); queda en el registro de firmas`); return; }
    const r = notify.avisar({ canales: s.canales, mail: s.mail, chat: s.chat, texto, lado: 'sesion' });
    if (!r || !r.entregado) console.error('⚠️ hecho y avisado: el aviso no salió por ningún canal; queda en el registro de firmas');
  } catch (e) { console.error(`⚠️ hecho y avisado: el aviso no salió (${e.message}); queda en el registro de firmas`); }
}

/**
 * La clave de un pedido de firma (`signature-list.js claveDe`): con las palabras canónicas del comando que vio el freno
 * (las mismas con que la lista anota la fila al negar) o, si no se lee, con las del guion. null si no hay con qué.
 */
function claveDelPedido({ firma, destino, comando, argv, cwd = process.cwd(), casa }) {
  try {
    const can = comando ? canonicaDe(comando) : null;
    const palabras = can ? can.palabras : (Array.isArray(argv) && argv.length ? argv.map(String) : null);
    // el guion corre en la carpeta del pedido: la historia relativa se resuelve desde ahí, como la anotó la lista
    return palabras ? require('./signature-list.js').claveDe(firma, destino, palabras, { cwd, casa }) : null;
  } catch (_) { return null; }
}

function exigir({ firma, argv = process.argv.slice(1), resumen = '', pid = process.pid, arbol, casa, ahora, tty, anotar, propia, salir, antes, extra, aprobador, env, escribir, notificar, avisarSinAprobacion, terminal = null } = {}) {
  const pedidaComo = firma;
  antes = antes || antesDeTramite(firma);
  // sin variable de sesión (la terminal del dueño) el guion no tiene sesión propia: la dice --for-session
  if (propia === '_nosession') propia = null;
  const i = argv.indexOf('--for-session');
  const pedida = i >= 0 ? argv[i + 1] : null;
  // sin mirar mayúsculas, como el freno (T-1006): en un disco que no las distingue son el mismo marcador. La pedida con
  // --for-session y la que nombra el comando (clear-session <sesión>)
  for (const [nombre, como] of [[pedida, `--for-session ${pedida}`], [sesionNombrada(firma, argv), `la sesión ${sesionNombrada(firma, argv)}`]]) {
    if (nombre === null || nombre === undefined) continue;
    if (String(nombre).toLowerCase() === SIN_SESION) return { codigo: 1, motivo: NO_ES_SESION };
    if (propia && nombre !== propia && String(nombre).toLowerCase() === String(propia).toLowerCase()) {
      return { codigo: 1, motivo: `${como} es esta sesión (${propia}) escrita con otras mayúsculas: escribila igual` };
    }
  }
  // otra sesión, sólo para las firmas que el catálogo marca así: la firma la pide la sesión propia para la pedida
  const s = firmaDe(firma);
  if (pedida && propia && pedida !== propia && !(s && s.otherSession === 'yes')) {
    return { codigo: 1, motivo: `este guion actúa sobre la sesión ${propia}: firmar para otra sesión (--for-session ${pedida}) se corre desde la sesión destino` };
  }
  const destino = sesionNombrada(firma, argv) || pedida || propia || null;
  // el chequeo antes de la ventana (`comprobarConElGuion`): lo que el guion comprueba antes de la firma, y sale sin
  // firmar, sin gastar el pedido y sin hacer lo que la firma autoriza
  const ambienteDelChequeo = env !== undefined ? env : process.env;
  if (ambienteDelChequeo[PRECHEQUEO] === '1') {
    // con la aprobación que el freno va a gastar, su vía; con «hecho y avisado», ésa; sin ninguna, todavía no hay registro.
    // Sin persona, lo mismo que va a comprobar `verificar`: sin control previo no sale, y el control es el de la delegación
    const via = ambienteDelChequeo[PRECHEQUEO_VIA];
    const sinPersona = SIN_PERSONA.has(via);
    if (sinPersona && !antes) return { codigo: 1, motivo: 'esta firma la da una persona: su guion no trae el control previo con que sale sin ella', destino, sesion: propia || null };
    if (antes) {
      let n;
      try { n = antes(sinPersona ? 'delegacion' : argv.includes('--terminal') ? 'terminal' : 'ventana', via ? { via } : null); } catch (e) {
        return { codigo: 2, motivo: `no pude comprobar el control previo (${(e && e.message) || e})`, destino, sesion: propia || null };
      }
      if (n && n.codigo) return { codigo: n.codigo, motivo: n.motivo, destino, sesion: propia || null };
    }
    (escribir || ((t) => process.stdout.write(t)))(`${PRECHEQUEO_OK}\n`);
    (salir || process.exit)(0);
    return { codigo: 0, prechequeo: true, destino };
  }
  if (argv.includes('--terminal')) {
    // sin persona (la CI): no hay terminal que esperar, ni ventana nueva que abrir en Windows. La variable sólo niega: que
    // hay una persona lo dice la terminal de verdad. Con la terminal inyectada (las pruebas), el ambiente es el que se
    // pasa. Sin --terminal no hace falta: la verificación de la ventana ya se niega al instante sin la consola
    const ambiente = env !== undefined ? env : (tty ? {} : process.env);
    if (require(path.join(LIB, 'runtime-waiver.js')).enLaCI(ambiente)) return { codigo: 2, motivo: 'esta firma la da una persona: no sigo (es la CI: CI, TF_BUILD o GITHUB_ACTIONS)', destino };
    const t = tty || ttyDeVerdad();
    if (t.windows && t.enVentana && !t.enVentana()) return { ...porLaVentana({ argv, t, salir, aprobador }), destino };
    if (t.windows && t.enVentana && t.dentro) t.dentro();
    if (antes) {
      const n = antes('terminal', null);
      if (n && n.codigo) return { codigo: n.codigo, motivo: n.motivo, destino, sesion: propia || null };
    }
    const r = porTerminal({ firma, sesion: propia || null, destino, resumen, casa, ahora, tty: t, anotar, extra, aprobador });
    return { ...r, destino, sesion: propia || null };
  }
  // la decisión con código (owner-decisions.js): el gancho del click ya la tomó y corre este guion con su pase. Firma por
  // el click de la persona que anotó ese gancho, sin ventana, sin huella del comando y sin vencimiento; el pase se gasta acá
  const decision = ambienteDelChequeo[require('./owner-decisions.js').PASE];
  if (decision) {
    const casaDelPase = casa === undefined ? casaDeLaCuenta() : casa;
    const d = require('./owner-decisions.js').paseDelGuion({ codigo: decision, firma, argv, casa: casaDelPase, sesion: propia, cwd: process.cwd() });
    if (!d.ok) return { codigo: 1, motivo: d.motivo, destino };
    // el guion que sale con 0 deja la decisión aplicada, aunque el gancho que lo lanzó haya muerto (T-1346)
    require('./owner-decisions.js').aplicadaAlSalir({ casa: casaDelPase, codigo: d.codigo });
    // con el id y la hora del click, como el registro de un click en la ventana: las constancias guardan el cuadro del
    // dueño (signed-record-approval.js `aprobacionDe`), y sin él el freno de lo firmado las niega
    const registro = { via: 'click', sesion: d.sesion, destino, herramienta: d.herramienta, aprobacion: d.aprobacion, ts: d.aprobadaTs, aprobada_ts: d.aprobadaTs, decision: d.codigo };
    firmar({ firma, via: 'click', sesion: d.sesion, destino, resumen, key: claveDelPedido({ firma, destino, argv, casa: casaDelPase }), remotoConocido: d.controlRemoto,
      herramienta: d.herramienta, casa, ahora, anotar, extra, notificar, aprobadaTs: d.aprobadaTs });
    return { codigo: 0, via: 'click', destino, sesion: d.sesion, registro };
  }
  let v = verificar({ firma, argv, pid, arbol, casa, ahora, sesion: propia || undefined, destino: destino || undefined, antes, terminal });
  // La refirma que el freno no pudo comprobar (la clase no contestó, o se cayó) se le pidió al dueño como cambio de
  // control, y el pedido quedó con esa firma. El guion clasifica otra vez al firmar: si ahora ve la refirma, buscaría
  // un pedido que no existe y el Sí del dueño se perdería. Ahí usa el pedido de cambio de control y firma eso, que es
  // lo que el dueño aprobó y la firma más fuerte de las dos. Sólo el que dio una persona: nunca la delegación, lo hecho
  // y avisado ni la firma de trámite, y nunca al revés (una refirma aprobada no firma un cambio de control)
  let firmada = firma;
  if (!v.ok && firma === REFIRMA) {
    const deUnaPersona = (via, registro) => (registro && SIN_PERSONA.has(registro.via)
      ? { codigo: 1, motivo: 'el pedido de cambio de control no lo aprobó una persona' } : (antes ? antes(via, registro) : null));
    const c = verificar({ firma: CONTROL, argv, pid, arbol, casa, ahora, sesion: propia || undefined, destino: destino || undefined, antes: deUnaPersona, terminal });
    if (c.ok) { v = c; firmada = CONTROL; }
    // el pedido de cambio de control está, y lo que el guion comprueba antes lo negó (la constancia ya está en la
    // carpeta, no lo aprobó una persona): ése es el motivo, no «no hay un pedido»
    else if (c.codigo) return { codigo: c.codigo, motivo: c.motivo };
  }
  // sin ninguno de los dos pedidos, el motivo es el de la firma que se pidió
  if (!v.ok) return { codigo: v.codigo || 1, motivo: v.motivo };
  firma = firmada;
  // el registro que dejó el freno sin ventana (la delegación del perfil) firma con via: delegacion; si lo que comprobó el
  // guion antes (`antes`) la respalda con la revisión automática, con via: revision y el resumen de la revisión. El de una
  // pestaña sin permisos firma con via: avisado, y se avisa a la persona por los canales de la sesión
  const avisado = v.registro.via === 'avisado';
  const automatica = v.registro.via === 'automatica';
  const porRevision = !avisado && !automatica && v.registro.via === 'delegacion' && v.previo && v.previo.via === 'revision';
  const explicita = v.registro.via === 'click' || v.registro.via === 'mensaje';
  const via = automatica ? 'automatica' : avisado ? 'avisado' : porRevision ? 'revision' : v.registro.via === 'delegacion' ? 'delegacion' : explicita ? v.registro.via : 'ventana';
  // una aprobación de la persona que no contó y la delegación firmó igual: quien corrió el comando cree que firmó ella
  if (['delegacion', 'revision', 'avisado', 'automatica'].includes(via) && v.registro.sin_aprobacion && !/^no hay un click/.test(v.registro.sin_aprobacion)) {
    (avisarSinAprobacion || ((t) => process.stderr.write(t)))(`⚠️ no contó la aprobación de la persona, y esto se firmó por ${via}: ${v.registro.sin_aprobacion}\n`);
  }
  const que = (v.previo && v.previo.resumen) || resumen || v.registro.comando;
  // la clave del pedido, la misma con que la lista de firmas anotó su fila: la firma cierra ese pedido y no sus hermanos
  const key = claveDelPedido({ firma, destino: v.registro.destino, comando: v.registro.comando, argv, casa });
  // retirar a otra sesión: el aviso de la firma a distancia dice cuál se retira, no la frase de siempre
  const aviso = firma === 'designation-withdraw' && retiraA(argv, propia) ? resumen : null;
  firmar({ firma, via, sesion: v.registro.sesion, destino: v.registro.destino, resumen: (porRevision || avisado || automatica) ? que : (resumen || v.registro.comando), key, routed: v.registro.routed === true,
    remotoConocido: v.registro.via === 'terminal' ? false : v.registro.aprobada_remoto, herramienta: v.registro.herramienta, casa, ahora, anotar, extra, notificar, aviso,
    aprobadaTs: explicita ? v.registro.aprobada_ts : null });
  // el ok de guardar y el arreglo rápido ya avisaron desde los controles de la delegación de su guion
  if (avisado && !AVISA_SU_GUION.has(firma)) avisarHecho({ firma, sesion: v.registro.sesion, destino: v.registro.destino, que, notificar });
  // la firma de trámite avisa en una línea, y el guion la trata como la delegación: lo que sale sin persona pasa por sus
  // controles más estrictos (el cupo del camino corto, el riesgo de cada ruta). `automatica` dice que no firmó nadie
  if (automatica) {
    (avisarSinAprobacion || ((t) => process.stderr.write(t)))(`${WS().tramite.aviso({ firma, destino: v.registro.destino, que })}\n`);
    return { codigo: 0, via: 'delegacion', automatica: true, destino: v.registro.destino, sesion: v.registro.sesion, registro: v.registro };
  }
  // `firmada`: sólo cuando no es la que se pidió (la refirma que se firmó como el cambio de control que aprobó el dueño)
  return { codigo: 0, via, destino: v.registro.destino, sesion: v.registro.sesion, registro: v.registro, ...(firmada !== pedidaComo ? { firmada } : {}) };
}

/**
 * Después de la firma, el guion pasa a trabajar sobre la sesión destino de `r` (lo que devolvió `exigir`), con esta
 * única llamada: compara la corrida que vio el dueño (la del registro; la terminal no deja registro) con la del
 * marcador de ahora, exige el marcador abierto si la firma trabaja sobre la ejecución, y fija la variable de sesión del
 * proceso (las bibliotecas y los procesos hijos). `{ codigo: 0, destino, constancia: { via, por? } }`, o
 * `{ codigo: 2, motivo }` sin tocar nada. `leerMarcador(sesion)`: el marcador como lo lee el guion (null si no existe;
 * lanza si existe y no se puede leer, como `marcadorEn`); sin él, el de `casa`.
 */
function fijarDestino({ r, propia, necesitaMarcador = false, leerMarcador, casa, env = process.env } = {}) {
  const destino = r && r.destino;
  // sin sesión (ni propia ni pedida) el guion sigue como estaba: no hay a qué sesión pasar
  if (!destino) return { codigo: 0, destino: null, constancia: { via: r && r.via } };
  // «sin sesión» como destino pasaría sin comparar la corrida que vio el dueño
  if (String(destino).toLowerCase() === SIN_SESION) return { codigo: 2, motivo: NO_ES_SESION };
  if (!SESION.test(destino)) return { codigo: 2, motivo: 'la sesión destino de la firma no se puede leer' };
  const leer = leerMarcador || ((sid) => marcadorEn(path.join(stateDir(casa === undefined ? casaDeLaCuenta() : casa), 'active', `${sid}.json`)));
  let hoy;
  try { hoy = corridaDelMarcador(leer(destino)); } catch (e) { return { codigo: 2, motivo: e.message }; }
  if (necesitaMarcador && !hoy) return { codigo: 2, motivo: `la sesión ${destino} no tiene una ejecución abierta` };
  const vio = r.registro ? r.registro.corrida : undefined;
  if (vio !== undefined && JSON.stringify(vio) !== JSON.stringify(hoy)) {
    return { codigo: 2, motivo: `la ejecución de la sesión ${destino} cambió desde que se pidió la firma (se pidió para ${vio && vio.ilegible ? 'un marcador que no se podía leer' : vio ? `la story ${vio.storyId}` : 'ninguna ejecución'}; ahora ${hoy ? `es la story ${hoy.storyId}` : 'no hay ninguna'}): pedila de nuevo` };
  }
  // la variable que gana en la resolución de la sesión, y las otras dos si están, para que la cadena no se parta
  for (const k of ['CLAUDE_CODE_SESSION_ID', 'TYCON_SESSION_ID', 'CODEX_SESSION_ID']) if (k === 'CLAUDE_CODE_SESSION_ID' || env[k]) env[k] = destino;
  // la terminal del dueño sin variable de sesión no es una sesión que pida: no deja `por`
  const pidio = r.sesion || (propia && propia !== '_nosession' ? propia : null);
  return { codigo: 0, destino, constancia: { via: r.via, ...(pidio && pidio !== destino ? { por: pidio } : {}) } };
}

/**
 * Quién firmó, para la constancia del guion, a partir de lo que devolvió `exigir`: por la delegación del perfil firmó
 * la coordinadora (la sesión del evento) en nombre de `persona`; por la ventana o por la terminal, la persona.
 */
/**
 * La coordinadora designada y confirmada por el dueño en la máquina, y si vive, para quien no puede tomar «sin dato»
 * como «no hay»: `{ sid }` con la viva, `{ sid: null }` si no hay una confirmada o la confirmada terminó, `{ error }` si
 * el registro de la designación no se lee o no se sabe si vive. Lee la designación misma (critical-waivers.js) y no
 * `coordinadoraConfirmada`, que da null también cuando no puede leer. No mira el perfil: una designada cuenta aunque el
 * perfil no la deje firmar, del lado de pedir más. Puede tirar.
 */
function coordinadoraVivaDe(casa) {
  const L = require('./signature-list.js');
  const dir = WS().delegacion.accountPaths(casa).state;
  const W = require(path.join(LIB, 'critical-waivers.js'));
  const d = W.designacionVigente({ dir });
  if (d && d.error) return { error: `no pude leer la designación de la coordinadora (${d.error})` };
  const conf = W.designacionConfirmada({ dir });
  if (conf && conf.error) return { error: `no pude leer la confirmación de la coordinadora (${conf.error})` };
  const c = d && conf && d.sesion && conf.sesion === d.sesion && conf.ts === d.ts ? String(d.sesion) : null;
  if (!c) return { sid: null };
  const v = L.vive(L.sesiones(casa), c);
  if (v === true) return { sid: c };
  if (v === false) return { sid: null };
  return { error: `no se sabe si la coordinadora ${c} sigue viva` };
}

function quienFirmo({ via, sesion, automatica } = {}, persona) {
  if (automatica) return { tipo: 'automatica', quien: WS().tramite.FIRMANTE, via: 'firma de trámite · arnés' };
  if (via === 'delegacion') return { tipo: 'automatica', quien: `coordinadora (sesión ${sesion})`, delegacion: persona, via: 'delegada · coordinadora' };
  if (via === 'revision') return { tipo: 'automatica', quien: `coordinadora (sesión ${sesion}), vía revisión automática`, delegacion: persona, via: 'revisión automática · coordinadora' };
  if (via === 'avisado') return { tipo: 'automatica', quien: `sesión ${sesion}, en una pestaña sin permisos`, delegacion: persona, via: 'hecho y avisado' };
  if (via === 'click') return { tipo: 'manual', quien: persona, via: 'click en el cuadro de opciones' };
  if (via === 'mensaje') return { tipo: 'manual', quien: persona, via: '«aprobado» escrito' };
  return { tipo: 'manual', quien: persona, via: via === 'terminal' ? 'terminal' : 'ventana' };
}

module.exports = { rutaDelRepoDeLaCuenta, carpetaYMotivoDelPedido,sinHerramienta, motivoDeArriba, consolaBashDeWindowsConOtraForma, delegacionDelFreno, pideCuadroDe, constanciaRecortada, sinTerminal, idsDelNombre, anotarRojoPropio, consumirRojoPropio, mismaHerramienta, saleElCuadro, controlEnLaOtraForma, ENTRADA_DE_CONTROL, firmaDeControlConGuionDeCopia, cierreALaVista, criteriosDelPedido, pedidoDeOtraSesion, sinForSessionDeOtra, coordinadoraSinDestino, sinForSessionDeLaCoordinadora, devolverSiNoCorrio, pedidoConClick, formaExacta, esRojoDeUnControl, plazoDelChequeo, quedaAlFreno, sinTiempoParaFirmar, clasificarConElGuion, detalleDe, retiraA, tituloDeLaFirma, avisarFirmaADistancia, renglonALaVista, textoDeLosCriterios, formaCanonica, historiaDelPedido, coordinadoraVivaDe, repoDelPedido, claveDelPedido, carpetaDelPedido, VENCE_MIN, PRECHEQUEO, PRECHEQUEO_OK, PRECHEQUEO_VIA, PLAZO_DEL_PRECHEQUEO_MS, CON_PRECHEQUEO, comprobarConElGuion, carpeta, quienFirmo, leerArbol, leerArbolWindows, leerAncestrosWindows, leerCercanosWindows, ancestrosDeLaPlataforma, conPadresValidos, arbolDeLaPlataforma, palabrasDeWindows, gitBashDe, desenvolverWindows, consolaDeWindows, porLaVentana, esConsolaDeWindows, esHerramienta, padres, desenvolver, canonica, canonicaDe, firmasDelComando, cuadroPara, queDeLaExcepcion, renglonDeLaExcepcion, decidir, verificar, firmar, porTerminal, exigir, fijarDestino, marcadorEn, vencerPedidos, vencerPorComando, escribirRegistro,
  anotarClickPerdido, avisoDeClicksPerdidos, rutaReal, firmarArchivo, consumirArchivo, confirmarConsumos, comoSeFirma, comoSeFirmaEnLaTerminal, enLaTerminal, formasDeFirmar, sinFormaDeTerminal, noPasaEnWindows, ofrecerEnWindows, ofreceTrasDecidir, markerEstable,
  SIN_SESION_TERMINAL, esAnfitrionDeFondoDe, nombreDelProceso, esConsolaVivaDeWindows, negarSinVentana, porQueSinLista, CHEQUEO_ANTES_DEL_CUADRO, pasaDelCupoDelegado, adhocDeUnaPersona, adhocYaAbierto, rutinaSinPermisos, lanzarAvisoDeFirma, correrAvisoDeFirma, salirTrasElAviso };

if (require.main === module) {
  const argv = process.argv.slice(2);
  const sub = argv[0];
  const lineas = (o) => process.stdout.write(Object.entries(o).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => `${k}=${k === 'json' ? v : una(v, 4000)}\n`).join(''));
  if (sub === 'gate') {
    // el evento por la entrada; los escapes que vio el freno de seguridad, con --escape <id>
    const escapes = [];
    for (let k = 1; k < argv.length; k++) if (argv[k] === '--escape' && argv[k + 1]) escapes.push(argv[++k]);
    let r;
    let evento = null;
    try {
      evento = JSON.parse(fs.readFileSync(0, 'utf8').replace(/^﻿/, ''));
      // antes de decidir, los pedidos anteriores de la sesión vencen: un pedido vive sólo hasta el próximo comando (lo
      // que no vence el comando de un agente, en `vencerPedidos`)
      vencerPorComando(evento);
      r = decidir({ evento, escapes });
      // un click de la persona que se gastó sin firmar (T-1315): lo dice la respuesta a este pedido de firma
      // un comando que no pide firma (`none`) no lo lee: queda para el próximo que sí
      const perdidos = ['deny', 'ask'].includes(r.decision) ? avisoDeClicksPerdidos(casaDeLaCuenta(), evento && evento.session_id, Date.now(), { paraLaPersona: r.decision === 'ask' }) : null;
      if (perdidos) r = r.decision === 'deny' ? { ...r, texto: `${r.texto} ${perdidos}` } : { ...r, aviso: r.aviso ? `${r.aviso} ${perdidos}` : perdidos };
      // en Windows, lo que anda en esta consola reemplaza la ventana, el cuadro y el «aprobado» del cartel (@story-8.319)
      if (r.decision === 'deny') { try { r.ofrece = ofreceTrasDecidir(r, { evento, escapes }); } catch (_) { r.ofrece = ''; } }
    } catch (e) { r = negarCon(`no pude decidir la firma (${e.message})`, escapes.filter((id) => firmaDe(id))); }
    // el aviso del período antes del corte le llega a la persona en el mensaje del gancho; al agente se lo dice el lector
    const aviso = r.aviso ? { systemMessage: `⚠️ ${r.aviso}` } : {};
    // la pregunta sale por la salida común de los ganchos: en Codex, como negativa (`decidir` ya la niega allí)
    const json = r.decision === 'ask' ? require('./hook-ask.js').salidaDePregunta({ evento, texto: r.texto, extra: aviso })
      : r.decision === 'allow' && r.aviso ? JSON.stringify(aviso) : undefined;
    lineas({ decision: r.decision, firma: (r.firmas || [])[0], via: r.via, relevo: r.relevo, avisos: (r.avisos || []).join(' ') || undefined, texto: r.texto, ofrece: r.ofrece || undefined, json });
    salirTrasElAviso();
    return;
  }
  if (sub === 'remote-signature-notice') {
    // el aviso de una firma que escribió el freno (`lanzarAvisoDeFirma`)
    correrAvisoDeFirma(argv[1]);
    process.exit(0);
  }
  if (sub === 'sign-forms') {
    // para los carteles de consola: `sign-forms --signature <firma> [--file <archivo>] [--session <sesión>]` imprime las
    // dos formas de firmar ese archivo (`window=…`, `terminal=…` o `terminal_missing=…`) y los dos renglones del cartel,
    // cada uno dicho para quién es (`line_window=…`, `line_terminal=…`), de la misma fuente que los ganchos
    const val = (n) => { const k = argv.indexOf(n); return k > 0 ? argv[k + 1] : undefined; };
    const firma = val('--signature');
    if (!firma) { process.stderr.write('uso: owner-window.js sign-forms --signature <firma> [--file <archivo>] [--session <sesión>]\n'); process.exit(2); }
    const f = formasDeFirmar(firma, val('--file'), val('--session'));
    lineas({ window: f.ventana, terminal: f.terminal, terminal_missing: f.terminal ? undefined : SIN_SESION_TERMINAL,
      line_window: f.renglones[0], line_terminal: f.renglonTerminal });
    process.exit(0);
  }
  if (sub === 'sweep') {
    // el freno, ante un comando que no es una firma: vence los pedidos de su sesión que ese comando puede vencer. Sale 1
    // si no pudo
    try {
      const evento = JSON.parse(fs.readFileSync(0, 'utf8').replace(/^﻿/, ''));
      vencerPorComando(evento);
      process.exit(0);
    } catch (e) { process.stderr.write(`no pude vencer los pedidos de la ventana (${e.message})\n`); process.exit(1); }
  }
  if (sub === 'verify') {
    // para los guiones de consola: `verify --signature <id> --process-id <pid del guion> -- <guion> <argumentos…>`
    const val = (n) => { const k = argv.indexOf(n); return k > 0 ? argv[k + 1] : undefined; };
    const corte = argv.indexOf('--');
    const delGuion = corte >= 0 ? argv.slice(corte + 1) : [];
    const r = exigir({ firma: val('--signature'), argv: delGuion, pid: Number(val('--process-id')), resumen: val('--summary') || '' });
    if (r.codigo !== 0) process.stderr.write(`${r.motivo}\n`);
    lineas({ via: r.via, destino: r.destino });
    process.exit(r.codigo);
  }
  process.stderr.write('uso: owner-window.js gate [--escape <id>]… < evento  |  verify --signature <id> --process-id <n> -- <guion> <args…>\n');
  process.exit(2);
}
