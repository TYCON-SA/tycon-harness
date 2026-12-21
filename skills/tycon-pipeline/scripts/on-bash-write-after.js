#!/usr/bin/env node
/**
 * tycon-pipeline — la segunda capa del freno de escrituras por consola: mira lo que el comando escribió.
 *
 * El freno de antes (on-bash-write-gate.js) decide leyendo el texto del comando. Un intérprete que el shell resuelve al
 * correr (`${N:-node} x.js`, `"${CMD[@]}"`, `$1`, `N="sudo node"`, `git bisect run $N x.js`) queda fuera de su vista.
 * Esta pieza no lee el comando para saber qué escribe: saca una foto de lo protegido antes de correr (evento de antes,
 * de cualquier herramienta que traiga un comando de consola: Bash, PowerShell, Monitor) y la compara por contenido
 * después (evento de después y de fallo). Lo que cambió y no correspondía
 * vuelve a lo que tenía la foto, o se borra si no existía; queda un renglón `escritura-vista-despues` en gates.log
 * (sesión, ruta, programa; nunca el contenido) y el aviso le llega al agente.
 *
 * Viene en el modo que anota: compara y deja en gates.log lo que deshacería (`status: would-undo`, con la forma del
 * comando), sin deshacer, sin frenar y sin avisarle al agente; una mirada que no se pudo hacer queda como
 * `mirada-fallida`. Lo de abajo es el modo que deshace, que se prende con TYCON_WRITE_AFTER_MODE=undo. Un comando que
 * sólo lee (soloLee) no saca foto en ningún modo. En Codex no se registra (asimetría declarada en
 * adapters/codex/hooks.json): sus ediciones llegan como apply_patch, con el parche en tool_input.command.
 *
 * Qué protege y cómo se compara: lib/protected-photo.js. Los repos que se miran: el de la carpeta de la sesión y el de
 * cada `cd` escrito en el comando.
 *
 * No deshace un comando cuyos programas son todos reconocidos: marker.js o un guion de este mismo arnés (por su ruta
 * real; en el arnés instalado, que no trae .git, por la huella de su manifiesto), más `cd`, `echo`, `true`, `pwd`, `test`,
 * los lectores (grep, head, wc…) y la cabecera de un `for`, sin asignaciones delante y sin sustituciones. La ruta del
 * guion puede venir en una variable asignada al principio del comando, una sola vez (asignacionesDelPrincipio); una
 * ruta relativa después de un `cd` no cuenta. Una redirección a un archivo cuenta sólo si va a una carpeta temporal,
 * fuera de los repos de la foto y de la carpeta del estado, sin enlaces (redireccionATemporal). Un comando que mezcla
 * un programa reconocido con otro se deshace entero: después de correr no se sabe cuál escribió cada cosa, y el aviso dice que
 * marker.js va en un comando aparte.
 *
 * Lo que no se deshace: lo que trajo un comando con git (aunque vaya con tuberías, lectores u otros programas) y quedó
 * igual a lo commiteado, al merge en curso o a origin/main; lo de una copia de trabajo que desapareció entera (movida a
 * la Papelera): se anota `copia-ausente` y no se hace nacer de nuevo; lo que escribió un Edit o
 * un Write de OTRA sesión, cuando todo lo que cambió el archivo son ediciones de otras sesiones en cadena, desde la foto
 * hasta lo que hay, cada una con su llamada en la conversación de su sesión (escritoPorOtraSesion): se anota
 * `escritura-de-otra-sesion` y, con el deshacer, se avisa. Un comando que fabrica esos registros y esa conversación en
 * el mismo paso no se ve: es el límite de la trampa preparada, de abajo. Lo que escribió un Edit o
 * un Write de la misma sesión sobre ese archivo mientras corría el comando (el gancho anota cuándo empieza y termina
 * cada uno, en `write-photos/in-progress/`, y lo cree sólo si la conversación de la sesión trae esa llamada). Lo dudoso no
 * se deshace: se anota `escritura-dudosa` en gates.log y se avisa. Es dudoso un cambio con otra sesión viva en el mismo
 * repo desde antes del comando (las que ve live-sessions.js, en la foto y otra vez después), o con otro comando de la
 * misma sesión que corría marker.js sobre ese archivo. La hora de un archivo no decide nada: un guion la pone donde
 * quiere. De la conversación cuenta sólo lo que estaba escrito antes del comando, y sólo una llamada sin su resultado
 * (la que terminó antes no corrió a la vez); si un comando era del orquestador sale de la conversación, no del registro,
 * que el comando puede escribir. El marcador borrado de otra sesión es dudoso sólo si esa sesión sigue viva (su
 * `lastTouch`, con el corte de 24 h de marker.js); el de una muerta vuelve. Un comando anterior que prepara la
 * trampa (agrega una llamada falsa a la conversación, o hace que otra sesión se vea viva) no se ve: lo que cambie el
 * comando siguiente queda sin deshacer, o como dudoso, anotado y avisado. Para eso queda la red del commit.
 *
 * Límites conocidos: un proceso que el comando deja vivo (`&`, `nohup`, un comando de Bash con run_in_background) y escribe cuando el comando ya terminó, un
 * comando cortado por tiempo que no llega al evento de después, un guion que escribe en otro repo sin nombrarlo con
 * `cd`, una historia nueva en una carpeta donde no había ninguna, y un guion hecho para falsificar la foto y su huella
 * (la carpeta de las fotos la protege el freno de antes, leyendo el comando). Monitor corre su comando de fondo: su
 * evento de después llega cuando arranca, así que lo que escriba más tarde es el mismo límite que `&`. Para esos queda
 * la red del commit.
 *
 * Lo que la pieza no puede hacer no lo deja pasar callado: sin poder anotar el inicio o guardar la foto, el comando no
 * corre (sale 2); sin foto después, frena la sesión, aunque falte también su registro de inicio; una carpeta de las
 * fotos o del freno donde no se puede escribir cuenta como freno (se prueba escribiendo), y frena con su propio aviso:
 * se arregla la carpeta, no se libera con una firma. Una sesión frenada corre sólo lo que lee (soloLee): git, sólo
 * `rev-parse`, porque `status`, `diff`, `show`, `log` y `ls-files` pueden correr un programa de la configuración de git,
 * que se escribe con la herramienta de edición. La libera otra sesión, nunca ella: la persona, o la coordinadora
 * designada por la delegación del perfil; la firma de trámite no (marker.js release-write-after). Una edición de la
 * misma sesión sobre el mismo archivo, a la vez que el comando, no se deshace pero queda como dudosa: alcanza con
 * pedirla en el mismo mensaje para que el comando use su id.
 *
 * Límite conocido de la sesión frenada: la herramienta de edición, que el freno no alcanza, puede escribir lo que corre
 * un lector (`~/.zshenv`, que corre todo `zsh -c`): en dos pasos, cualquier lectura libera la sesión. La red del commit
 * sigue, y el freno de antes lee el texto de cada comando.
 *
 * Exit 0, salvo el 2 de una sesión frenada o sin dónde guardar la foto. Apagado: TYCON_STORY_GATE=off (el mismo interruptor del freno de antes). Las fallas van a
 * hook-errors.log.
 */
'use strict';
// ── red de arranque (8.159): un error que se le escapa a este freno (una pieza que falta, un módulo roto) no deja pasar
// callado. Queda en hook-errors.log, que el aviso de arranque de la sesión cuenta, y se le dice a la persona. Frenar o
// pasar no cambia: la salida 1 de antes también dejaba pasar, y un 2 ya decidido se respeta. Usa sólo módulos de Node,
// porque la pieza que falta puede ser cualquiera del arnés. El mismo texto en cada freno (hook-boot-net.test.js).
if (require.main === module) {
  process.on('uncaughtException', (e) => {
    const fs = require('fs');
    const os = require('os');
    const path = require('path');
    const nombre = path.basename(__filename);
    const frena = process.exitCode === 2;
    const que = String((e && e.message) || e).split('\n')[0].replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ').slice(0, 300);
    try {
      // la carpeta del estado la decide el arnés (tycon-home.js, buscado hacia arriba desde este guion); sin él no se anota
      // y queda el aviso. Nunca se crea: que exista la casa propia cambia qué estado usa la máquina
      let dir = null;
      try {
        for (let d = __dirname, i = 0; i < 6 && !dir; i++, d = path.dirname(d)) {
          const lib = path.join(d, 'scripts', 'setup', 'harness', 'tycon-home.js');
          if (fs.existsSync(lib)) dir = require(lib).stateDir(os.homedir());
        }
      } catch (_) { dir = null; }
      if (dir && fs.existsSync(dir)) {
        fs.appendFileSync(path.join(dir, 'hook-errors.log'),
          `[${new Date().toISOString()}] ${nombre} ${frena ? 'FAILED CLOSED' : 'FAILED OPEN'}: se cayó sin revisar (${que})\n`);
      }
    } catch (_) { /* sin dónde anotarlo, queda el aviso */ }
    const aviso = `⚠️ TYCON ${nombre} se cayó y ${frena ? 'frenó' : 'dejó pasar sin revisar'}: ${que}. `
      + 'Reparalo: /tycon-harness dice si el arnés quedó bien instalado.';
    const escribio = (process.stdout.bytesWritten || 0) + (process.stdout.writableLength || 0) > 0;
    try { if (!frena && !escribio) fs.writeSync(1, `${JSON.stringify({ systemMessage: aviso })}\n`); } catch (_) { /* queda la salida de errores */ }
    try { fs.writeSync(2, `${aviso}\n`); } catch (_) { /* no hay otro canal */ }
    process.exit(frena ? 2 : 0);
  });
}
// ── fin de la red de arranque

// Todo git del control, en el hilo y en los procesos que lance, lee los objetos de verdad: sin reemplazos
// (`git replace`) ni injertos, que muestran otro commit que el de verdad (T-1889). Sin la biblioteca común (las skills en
// un clon aparte), al menos sin los reemplazos.
try { require(require('path').join(__dirname, '..', '..', '..', 'scripts', 'lib', 'clean-git-env.js')).useRealObjects(); } catch { process.env.GIT_NO_REPLACE_OBJECTS = '1'; }

// El reloj (lib/gate-clock.js): el análisis corre en un hilo y, si no alcanza a decidir en su tope (50 s,
// TYCON_BASH_WRITE_AFTER_TIMEOUT_S, de 1 a 50), sale 2 y lo dice: lo que escribió el comando no se miró. Sin el reloj, la
// herramienta lo cortaría a los 600 s y seguiría sin decir nada. Si la biblioteca del reloj no carga, decide como antes,
// sin reloj.
if (require.main === module && require('worker_threads').isMainThread) {
  let reloj = null;
  try { reloj = require('./lib/gate-clock.js'); } catch { reloj = null; }
  if (reloj) {
    reloj.vigilar({ archivo: __filename, segundos: reloj.segundosDelReloj(process.env.TYCON_BASH_WRITE_AFTER_TIMEOUT_S, 50),
      nombre: 'on-bash-write-after', que: 'el control de lo que escribió el comando', siCae: 'pasa', despuesDelComando: true });
    return;
  }
}
const fs = require('fs');
const os = require('os');
const path = require('path');

const { stateDir: stateDirOf } = require('./lib/state-dir.js');
const { homeCommand } = require('./lib/home-command.js');
const photo = require('./lib/protected-photo.js');
const R = require('./lib/path-resolver.js');
const { nativeEvent } = require('./lib/path-resolver.js');

// El comando del orquestador que se le muestra al agente: la carpeta de Claude Code la da tycon-home.js; sin él (una
// copia sin el instalador), la ruta absoluta de este marker.js
const MARCADOR = (() => {
  const lib = path.join(__dirname, '..', '..', '..', 'scripts', 'setup', 'harness', 'tycon-home.js');
  if (!fs.existsSync(lib)) return `node "${path.join(__dirname, 'marker.js')}"`;
  return homeCommand(`${path.basename(require(lib).claudeDir('/'))}/agent-skills/skills/tycon-pipeline/scripts/marker.js`);
})();

const RAIZ_DEL_ARNES = path.resolve(__dirname, '..', '..', '..');
const EVENTOS_DE_DESPUES = ['PostToolUse', 'PostToolUseFailure'];
const SIN_ESCRIBIR = new Set(['cd', 'echo', 'true', 'pwd', 'test', '[', ':']);

/**
 * El modo: «anota» (el de la instalación) compara y deja el renglón en gates.log, sin deshacer, sin frenar y sin avisar
 * al agente; «deshace» (TYCON_WRITE_AFTER_MODE=undo) es el de la historia entera. Se prende primero el que anota para
 * medir con gates.log cuánto deshacería, antes de dejarlo deshacer: deshacer de entrada pisa trabajo legítimo que
 * todavía no se sabe distinguir.
 */
const modo = () => (String(process.env.TYCON_WRITE_AFTER_MODE || '').toLowerCase() === 'undo' ? 'deshace' : 'anota');

/** Un renglón en gates.log; si no se puede escribir, a hook-errors.log. */
function anotarEnGates(stateDir, obj) {
  try {
    fs.mkdirSync(stateDir, { recursive: true });
    fs.appendFileSync(path.join(stateDir, 'gates.log'), `${JSON.stringify(obj)}\n`);
  } catch (e) { logHookError(stateDir, e); }
}

function logHookError(stateDir, e) {
  try {
    fs.mkdirSync(stateDir, { recursive: true });
    fs.appendFileSync(path.join(stateDir, 'hook-errors.log'),
      // en el modo que anota no hay nada que reparar: la marca FAILED OPEN la cuenta el aviso de fallas del arranque, que
      // le llega al agente
      `[${new Date().toISOString()}] on-bash-write-after ${modo() === 'anota' ? 'anotó (modo que anota, no frena)' : 'FAILED OPEN'}: ${(e && e.stack) || e}\n\n`, 'utf8');
  } catch (_) { /* nada */ }
}

/** El repo de la carpeta de la sesión y el de cada `cd` o `pushd` literal del comando (con sus opciones y comillas). */
function reposDelComando(cwd, comando) {
  const { findRepoRoot } = require('./lib/story-discovery.js');
  const out = new Set();
  const agregar = (dir) => { const r = findRepoRoot(dir); if (r) out.add(r); };
  agregar(cwd);
  const re = /(?:^|[\s;&|(])(?:cd|pushd)((?:\s+-[-LPe@]*)*)\s+(?:"([^"]+)"|'([^']+)'|([^\s'";&|)]+))/g;
  for (const m of String(comando).matchAll(re)) {
    const destino = expandirCasa(m[2] || m[3] || m[4]);
    agregar(path.resolve(cwd, destino));
  }
  return [...out];
}

/** `~`, `$HOME` y `${HOME}` al principio de una palabra, por la carpeta de la cuenta. */
const expandirCasa = (p) => String(p).replace(/^(?:~|\$HOME|\$\{HOME\})(?=\/|$)/, os.homedir());

/**
 * ¿Hay una redirección a un archivo fuera de comillas? `2>&1`, `>&-` y `> /dev/null` no escriben nada protegido;
 * `>&archivo` sí. Un comando con el citado `$'…'` cuenta como que redirige: el lector no lo entiende.
 */
function redirigeAArchivo(comando) {
  let q = null;
  const s = String(comando);
  if (s.includes("$'")) return true;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === q) q = null; else if (c === '\\' && q === '"') i++; continue; }
    if (c === '\\') { i++; continue; }
    if (c === "'" || c === '"') { q = c; continue; }
    if (c !== '>') continue;
    let j = i + 1;
    if (s[j] === '>' || s[j] === '|') j++;
    if (s[j] === '&') {
      // `>&2` o `>&-` duplica o cierra un descriptor; `>&2archivo` escribe un archivo
      if (/[\d-]/.test(s[j + 1] || '') && /^(?:$|[\s;&|)<>])/.test(s.slice(j + 2))) { i = j + 1; continue; }
      return true;
    }
    while (s[j] === ' ' || s[j] === '\t') j++;
    // `/dev/null` entero: `/dev/nullx` o `/dev/null.md` son otro archivo
    if (!s.startsWith('/dev/null', j) || !/^(?:$|[\s;&|)])/.test(s.slice(j + '/dev/null'.length))) return true;
  }
  return false;
}

/**
 * Los destinos de las redirecciones a archivo fuera de comillas (`> x`, `>> x`, `2> x`, `&> x`), sin `/dev/null` ni las
 * que duplican o cierran un descriptor; null si hay una forma que no se lee (`>&archivo`, el citado `$'…'`).
 */
function destinosDeRedireccion(comando) {
  let q = null;
  const s = String(comando);
  if (s.includes("$'")) return null;
  const out = [];
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === q) q = null; else if (c === '\\' && q === '"') i++; continue; }
    if (c === '\\') { i++; continue; }
    if (c === "'" || c === '"') { q = c; continue; }
    if (c !== '>') continue;
    let j = i + 1;
    if (s[j] === '>' || s[j] === '|') j++;
    if (s[j] === '&') {
      if (/[\d-]/.test(s[j + 1] || '') && /^(?:$|[\s;&|)<>])/.test(s.slice(j + 2))) { i = j + 1; continue; }
      return null;
    }
    while (s[j] === ' ' || s[j] === '\t') j++;
    let w = '';
    let qq = null;
    for (; j < s.length; j++) {
      const d = s[j];
      if (qq) { if (d === qq) qq = null; else w += d; continue; }
      if (d === "'" || d === '"') { qq = d; continue; }
      if (/[\s;&|)<>]/.test(d)) break;
      w += d;
    }
    if (!w) return null;
    i = j - 1;
    if (w !== '/dev/null') out.push(w);
  }
  return out;
}

/** La ruta real por el sistema (en un disco que no distingue mayúsculas, con las del disco), o null. */
const realNativa = (p) => { try { return fs.realpathSync.native(p); } catch (_) { return null; } };


/**
 * Las carpetas temporales: la del sistema, /tmp, /var/tmp y la de cada trabajo de fondo de Claude Code
 * (`<carpeta de Claude Code>/jobs/<id>/tmp`), por su ruta real.
 */
function carpetasTemporales() {
  const out = [os.tmpdir(), '/tmp', '/var/tmp'].map(realNativa).filter(Boolean);
  try {
    const jobs = path.join(require('./lib/state-dir.js').claudeDir(), 'jobs');
    for (const n of fs.readdirSync(jobs)) { const t = realNativa(path.join(jobs, n, 'tmp')); if (t) out.push(t); }
  } catch (_) { /* sin trabajos de fondo */ }
  return [...new Set(out)];
}

/**
 * ¿La redirección a `palabra` escribe sólo un archivo temporal? Una ruta absoluta (o con `~`) sin variables, comodines,
 * barras invertidas ni `..`; su carpeta real dentro de una carpeta temporal y fuera de lo que se mira; y el archivo, si
 * ya existe, ni un enlace ni con otro nombre (un enlace duro escribiría otro archivo).
 */
function redireccionATemporal(palabra, protegido) {
  if (/[$`\\*?[\]{}]/.test(palabra)) return false;
  const abs = expandirCasa(palabra);
  if (!path.isAbsolute(abs) || abs.split(/[\\/]/).includes('..')) return false;
  const carpeta = realNativa(path.dirname(abs));
  if (!carpeta) return false;
  const destino = path.join(carpeta, path.basename(abs));
  try {
    const st = fs.lstatSync(destino);
    if (st.isSymbolicLink() || !st.isFile() || st.nlink > 1) return false;
  } catch (e) { if (e.code !== 'ENOENT') return false; }
  if (!carpetasTemporales().some((t) => R.isInside(carpeta, t))) return false;
  return ![abs, destino].some((r) => protegido(r));
}

const realOrNull = (p) => { try { return fs.realpathSync(p); } catch (_) { return null; } };

/**
 * ¿Es un guion de este arnés que se puede reconocer? marker.js siempre; otro guion, sólo si git lo sigue y no tiene
 * cambios (uno que el agente dejó o editó bajo la raíz no cuenta).
 */
function guionDelArnes(palabra, cwd) {
  const real = realOrNull(path.resolve(cwd, expandirCasa(palabra)));
  const raiz = realOrNull(RAIZ_DEL_ARNES);
  if (!real || !raiz || !R.insideOf(raiz, { strict: true })(real) || !/\.(c?js|sh)$/.test(real)) return false;
  if (real === realOrNull(path.join(__dirname, 'marker.js'))) return true;
  const rel = path.relative(raiz, real);
  // el arnés instalado (la versión bajada) no trae .git: vale su manifiesto, con la huella de git de cada archivo. Un
  // guion que no está en la lista o que no coincide con su huella (lo dejó o lo editó el agente) no cuenta
  if (!fs.existsSync(path.join(raiz, '.git'))) return guionDelManifiesto(raiz, rel, real);
  const git = (args) => require('child_process').execFileSync('git', ['-C', raiz, ...args], { windowsHide: true, timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8' });
  try {
    if (!git(['ls-files', '--', rel]).trim()) return false;
    git(['diff', '--quiet', 'HEAD', '--', rel]);
    return true;
  } catch (_) { return false; }
}

const MANIFIESTO = '.tycon-release.json';
/** ¿El guion está en el manifiesto de la versión bajada y su contenido es el de la lista (la huella de git del archivo)? */
function guionDelManifiesto(raiz, rel, real) {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(raiz, MANIFIESTO), 'utf8'));
    const relGit = rel.split(path.sep).join('/');
    const e = m && Array.isArray(m.files) ? m.files.find((f) => f && f.path === relGit) : null;
    if (!e || typeof e.blob !== 'string') return false;
    const c = fs.readFileSync(real);
    const blob = require('crypto').createHash('sha1').update(`blob ${c.length}\0`).update(c).digest('hex');
    return blob === e.blob;
  } catch (_) { return false; }
}

const ASIGNACION = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/s;

// las variables que, asignadas para lo que sigue, cambian qué programa corre o desde dónde
const ENTORNO_QUE_CAMBIA = /^(?:PATH|HOME|NODE_OPTIONS|NODE_PATH|BASH_ENV|ENV|IFS|CDPATH|LD_PRELOAD|DYLD_[A-Z_]+|ZDOTDIR)=/;

/** ¿Hay un comentario (`#` al principio de una palabra, fuera de comillas)? Lo que sigue no se lee como el shell. */
function tieneComentario(comando) {
  let q = null;
  const s = String(comando || '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === q) q = null; else if (c === '\\' && q === '"') i++; continue; }
    if (c === '\\') { i++; continue; }
    if (c === "'" || c === '"') { q = c; continue; }
    if (c === '#' && (i === 0 || /[\s;&|(]/.test(s[i - 1]))) return true;
  }
  return false;
}

// las que maneja el shell (`cd` cambia PWD; otras cambian solas o cambian cómo se lee el comando): no se siguen
const VARIABLES_DEL_SHELL = new Set(['PWD', 'OLDPWD', 'HOME', 'IFS', 'PATH', 'CDPATH', 'RANDOM', 'SRANDOM', 'SECONDS', 'LINENO',
  'BASHPID', 'EPOCHSECONDS', 'EPOCHREALTIME', 'SHLVL', '_', 'REPLY', 'OPTARG', 'OPTIND', 'PPID', 'UID', 'EUID', 'BASH_ENV', 'ENV']);

/**
 * Las variables que el comando asigna al PRINCIPIO, antes de cualquier otra cosa: `NOMBRE=valor` sin comillas alrededor
 * de la asignación, seguido de `;` o `&&` (la asignación siempre corre y siempre en la misma consola). Una asignación más
 * adelante puede no correr (`false && P=…`), correr en otra consola (`P=… &`, `P=… |`) o dentro de un bucle: no se
 * sigue. El nombre tiene que aparecer asignado una sola vez en todo el comando y nunca suelto (`for P in`, `read P`,
 * `export P`, `unset P` lo cambian). El valor es una palabra sin comodines ni sustituciones, que puede nombrar `~`,
 * `$HOME` o una variable ya seguida. Devuelve `Map<nombre, valor expandido>`.
 */
function asignacionesDelPrincipio(comando, segs) {
  const vars = new Map();
  let resto = String(comando || '');
  const re = /^[ \t]*([A-Za-z_][A-Za-z0-9_]*)=(?:"([^"`\\]*)"|([^\s;&|<>()'"`\\*?[\]{}]*))[ \t]*(?:;|&&)/;
  for (let m = re.exec(resto); m; m = re.exec(resto)) {
    resto = resto.slice(m[0].length);
    const nombre = m[1];
    const valor = m[2] !== undefined ? m[2] : m[3];
    if (VARIABLES_DEL_SHELL.has(nombre) || /\$\(|[*?[\]{}]/.test(valor.replace(/\$\{[A-Za-z_][A-Za-z0-9_]*\}/g, ''))) continue;
    // entre comillas, `~` no se expande: la consola usa la ruta literal
    if (m[2] !== undefined && valor.startsWith('~')) continue;
    const expandido = expandirVariables(valor, vars);
    if (expandido !== null) vars.set(nombre, expandido);
  }
  if (!vars.size) return vars;
  // una sola asignación del nombre en todo el comando, y nunca suelto
  const veces = new Map();
  const sueltos = new Set();
  for (const seg of segs) for (const t of seg) {
    const m = ASIGNACION.exec(t.texto);
    if (m) veces.set(m[1], (veces.get(m[1]) || 0) + 1);
    else if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(t.texto)) sueltos.add(t.texto);
  }
  // en el texto crudo (comillas incluidas: `$((P = 1))`, `${P::=…}`, `declare P=…` también asignan) el nombre aparece sólo
  // en su asignación y leído como `$P` o `${P}`; y nunca leído entre comillas simples, donde la consola no lo expande
  const crudo = String(comando || '');
  const simples = (crudo.match(/'[^']*'/g) || []).join(' ');
  for (const k of [...vars.keys()]) {
    const todas = (crudo.match(new RegExp(`(^|[^A-Za-z0-9_])${k}(?![A-Za-z0-9_])`, 'g')) || []).length;
    const leidas = (crudo.match(new RegExp(`\\$${k}(?![A-Za-z0-9_])|\\$\\{${k}\\}`, 'g')) || []).length;
    const enSimples = new RegExp(`\\$\\{?${k}(?![A-Za-z0-9_])`).test(simples);
    if (veces.get(k) !== 1 || sueltos.has(k) || todas !== leidas + 1 || enSimples) vars.delete(k);
  }
  return vars;
}

/**
 * La palabra con sus variables reemplazadas por lo que el mismo comando les asignó antes (`P=<copia>; node $P/x.js`),
 * o null si queda alguna que no se sabe: `$HOME` vale la carpeta de la cuenta; otra, sólo si está en `vars`.
 */
function expandirVariables(palabra, vars) {
  let falta = false;
  const out = String(palabra).replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (_, a, b) => {
    const k = a || b;
    if (k === 'HOME') return os.homedir();
    if (vars.has(k)) return vars.get(k);
    falta = true;
    return '';
  });
  if (falta || /[$`]/.test(out)) return null;
  return expandirCasa(out);
}

/** ¿Es el `node` de verdad? `node` a secas, o una ruta al mismo ejecutable que corre este gancho. */
const esNode = (p) => p === 'node' || p === 'node.exe' || (path.isAbsolute(p) && realOrNull(p) === realOrNull(process.execPath));

/**
 * Los programas del comando: `{ todosReconocidos, algunoReconocido, soloGit }`. Reconocido: marker.js o un guion de
 * este arnés, corrido con node o directo, sin asignaciones delante (`NODE_OPTIONS=`, `PATH=` cambian lo que corre); los
 * de SIN_ESCRIBIR no cuentan para ningún lado. `soloGit`: todos los programas son git, sin asignaciones.
 */
function programas(comando, cwd, { powershell = false, protegido = null } = {}) {
  const { segmentos } = require(path.join(RAIZ_DEL_ARNES, 'scripts', 'lib', 'command-tokens.js'));
  let reconocidos = 0;
  let otros = 0;
  let gits = 0;
  const nombres = [];
  // con una sustitución (`$(…)`, acentos graves) un lector o un `for` pueden correr otra cosa: no pasan como que no escriben
  const sust = SUSTITUCION.test(String(comando || ''));
  const segs = segmentos(String(comando || ''), { powershell });
  // las variables con la ruta de un guion (`P=<copia>; node $P/pipeline.js`): sólo las del principio del comando
  const vars = powershell ? new Map() : asignacionesDelPrincipio(comando, segs);
  // lo que cambia qué corre o cómo se lee el resto: un comentario (sus comillas no cuentan y pueden esconder una
  // redirección), o un tramo que asigna PATH, HOME, NODE_OPTIONS y parecidas para lo que sigue
  const cambiaElEntorno = !powershell && (tieneComentario(comando)
    || segs.some((seg) => seg.length && seg.every((t) => ASIGNACION.test(t.texto)) && seg.some((t) => ENTORNO_QUE_CAMBIA.test(t.texto))));
  if (cambiaElEntorno) otros++;
  // después de un `cd` o un `pushd`, una ruta relativa es de otra carpeta: no se compara con la de la sesión
  let cambioDeCarpeta = false;
  for (const seg of segs) {
    let i = 0;
    while (seg[i] && /^[A-Za-z_][A-Za-z0-9_]*=/.test(seg[i].texto)) i++;
    // con una asignación delante (`PATH=…`, `NODE_OPTIONS=…`) lo que corre puede ser otro programa: no hay excepción
    const sinAsignar = i === 0;
    // el cuerpo de un `for` (o de un `if`): el programa es la palabra que sigue a `do`, `then` o `else`
    if (sinAsignar && seg[0] && seg[0].esBandera && ['do', 'then', 'else'].includes(seg[0].texto) && !sust) i = 1;
    const p = seg[i];
    if (!p) continue;
    if (['cd', 'pushd', 'popd'].includes(p.texto)) cambioDeCarpeta = true;
    if (nombres.length < 12) nombres.push(path.basename(p.texto).slice(0, 40));
    if (!p.esBandera) { otros++; continue; }
    if (SIN_ESCRIBIR.has(p.texto) && sinAsignar) continue;
    // la cabecera de un `for` y su cierre no corren nada; un lector (grep, head, wc…) sin redirección tampoco escribe
    if (sinAsignar && !sust && (['for', 'done', 'fi'].includes(p.texto) || LECTORES.has(p.texto))) continue;
    if (p.texto === 'git' && sinAsignar) { gits++; continue; }
    if (!sinAsignar) { otros++; continue; }
    let guion = p.texto;
    if (esNode(p.texto)) {
      const g = seg[i + 1];
      // una opción antes del guion (`--require`, `-e`) puede correr otra cosa
      if (!g || g.texto.startsWith('-')) { otros++; continue; }
      guion = g.texto;
    }
    const ruta = cambiaElEntorno ? null : /[$]/.test(guion) ? expandirVariables(guion, vars) : expandirCasa(guion);
    const relativaTrasCd = ruta !== null && cambioDeCarpeta && !path.isAbsolute(ruta);
    if (ruta !== null && !relativaTrasCd && guionDelArnes(ruta, cwd)) reconocidos++; else otros++;
  }
  // una redirección a un archivo deja el comando sin reconocer, salvo la que va a una carpeta temporal (redirecciónATemporal)
  // y fuera de lo que se mira (`protegido`: los repos de la foto y la carpeta del estado): la salida de un guion del arnés
  // a un registro en /tmp no escribe ninguna historia
  const limpio = !redirigeAArchivo(comando) || (!powershell && typeof protegido === 'function' && (() => {
    const destinos = destinosDeRedireccion(comando);
    return Boolean(destinos) && destinos.every((w) => redireccionATemporal(w, protegido));
  })());
  return {
    todosReconocidos: limpio && reconocidos > 0 && otros === 0 && gits === 0,
    algunoReconocido: reconocidos > 0,
    soloGit: limpio && gits > 0 && otros === 0 && reconocidos === 0,
    hayGit: gits > 0,
    nombres,
  };
}

function leerEntrada() {
  let raw = '';
  try { raw = fs.readFileSync(0, 'utf8'); } catch (_) { return null; }
  try { return nativeEvent(JSON.parse(raw)); } catch (_) { return null; }
}

function archivoDeLaFoto(stateDir, input) {
  const limpio = (x) => String(x || '').replace(/[^\w.-]/g, '_');
  return path.join(photo.photosDir(stateDir), `${limpio(input.session_id || '_nosession')}-${limpio(input.tool_use_id || '_sinid')}.json`);
}

// ── lo que corre a la vez en la misma sesión ─────────────────────────────────────────────────────────────────────────
const HERRAMIENTAS_QUE_EDITAN = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'];
const VIDA_DEL_REGISTRO_MS = 10 * 60 * 1000;
const dirEnCurso = (stateDir) => path.join(photo.photosDir(stateDir), 'in-progress');
const archivoEnCurso = (stateDir, input) => path.join(dirEnCurso(stateDir), path.basename(archivoDeLaFoto(stateDir, input)));
/** La ruta con su carpeta real: el mismo archivo escrito como /var/… o /private/var/… da lo mismo. */
const rutaReal = (p) => path.join(realOrNull(path.dirname(p)) || path.dirname(p), path.basename(p));

/** Anota que una herramienta empezó (`extra`: lo que edita, o lo que nombra un comando que es sólo marker.js). */
function anotarInicio(stateDir, input, extra) {
  // stable-data: la hora de inicio, para ver qué corrió a la vez
  photo.writeWhole(archivoEnCurso(stateDir, input), JSON.stringify({ sesion: input.session_id || null, id: input.tool_use_id || null, tool: input.tool_name, inicio: Date.now(), fin: null, ...extra }));
}

const TOPE_DE_LA_CONVERSACION = 8 * 1024 * 1024;

/**
 * Las llamadas a herramientas de la conversación de la sesión, por su id: `Map<id, { name, input }>`, mirando la cola
 * del archivo (los últimos 8 MB) hasta `hasta`: el largo que tenía antes del comando. Las llamadas que corren a la vez
 * ya están escritas ahí (la herramienta escribe el mensaje entero antes de correrlas); lo que se agregó después lo pudo
 * escribir el comando mismo y no cuenta. Sin conversación legible, el mapa queda vacío.
 */
function llamadasDeLaConversacion(transcriptPath, ids, hasta) {
  const out = new Map();
  if (!transcriptPath || !ids.length || !(hasta > 0)) return out;
  let texto;
  try {
    const fd = fs.openSync(transcriptPath, 'r');
    try {
      const tam = Math.min(fs.fstatSync(fd).size, hasta);
      const largo = Math.min(tam, TOPE_DE_LA_CONVERSACION);
      const buf = Buffer.alloc(largo);
      fs.readSync(fd, buf, 0, largo, tam - largo);
      texto = buf.toString('utf8');
    } finally { fs.closeSync(fd); }
  } catch (_) { return out; }
  // una llamada que ya tiene su resultado antes del comando terminó antes: no corrió a la vez, aunque un registro con su
  // id diga que sí (el comando lo pudo escribir con el id de una llamada vieja)
  const terminadas = new Set();
  for (const linea of texto.split('\n')) {
    if (!ids.some((id) => linea.includes(id))) continue;
    let o;
    try { o = JSON.parse(linea); } catch (_) { continue; }
    const contenido = o && o.message && Array.isArray(o.message.content) ? o.message.content : [];
    for (const c of contenido) {
      if (c && c.type === 'tool_use' && ids.includes(c.id)) out.set(c.id, { name: c.name, input: c.input || {} });
      if (c && c.type === 'tool_result' && ids.includes(c.tool_use_id)) terminadas.add(c.tool_use_id);
    }
  }
  for (const id of terminadas) out.delete(id);
  return out;
}

/**
 * Borra las fotos de los comandos de la sesión que ya terminaron (su registro tiene `fin`), menos la del comando que
 * empieza. El evento de después no borra su foto: un segundo evento del mismo comando la vuelve a comparar (después de
 * deshacer no encuentra nada) en vez de confiar en una marca de «ya mirado», que el comando podría escribir. Un `fin`
 * fabricado sólo adelanta el borrado, y sin foto el evento de después frena.
 */
function borrarFotosMiradas(stateDir, input, ahora = Date.now()) { // stable-data: la edad del fin de cada comando
  const propia = path.basename(archivoDeLaFoto(stateDir, input));
  const sesion = input.session_id || null;
  let nombres = [];
  try { nombres = fs.readdirSync(photo.photosDir(stateDir)); } catch (_) { return; }
  for (const n of nombres) {
    if (n === propia || !n.endsWith('.json')) continue;
    let r = null;
    try { r = JSON.parse(fs.readFileSync(path.join(dirEnCurso(stateDir), n), 'utf8')); } catch (_) { continue; }
    // de esta sesión por el registro, no por el nombre (dos ids pueden empezar igual), y terminado hace más de un minuto:
    // un evento de después repetido llega enseguida y todavía la encuentra
    if (r && r.sesion === sesion && typeof r.fin === 'number' && ahora - r.fin > ESPERA_DEL_REPETIDO_MS) {
      // el registro queda: aLaVez lo lee para ver un marker.js que corrió a la vez; lo borra el barrido
      try { fs.rmSync(path.join(photo.photosDir(stateDir), n), { force: true }); } catch (_) { /* otra la borró */ }
    }
  }
}

// cuánto queda una foto sin registro (de un comando que terminó, o que espera su permiso una noche)
const FOTO_SIN_REGISTRO_MS = 2 * 24 * 60 * 60 * 1000;
// cada cuánto se barren los registros de inicio viejos desde el evento de antes: hay uno por comando y por edición, y
// el evento de después de un comando con diferencias los lee todos
const BARRIDO_CADA_MS = 10 * 60 * 1000;

/** Borra los registros de inicio de más de VIDA_DEL_REGISTRO_MS, a lo sumo una vez cada BARRIDO_CADA_MS. */
function barrerRegistrosViejos(stateDir, ahora = Date.now()) { // stable-data: la edad de cada registro y del último barrido
  const dir = dirEnCurso(stateDir);
  const sello = path.join(dir, '.barrido');
  try { if (ahora - Number(fs.readFileSync(sello, 'utf8')) < BARRIDO_CADA_MS) return; } catch (_) { /* nunca se barrió */ }
  let nombres = [];
  try { nombres = fs.readdirSync(dir); } catch (_) { return; }
  for (const n of nombres) {
    if (!n.endsWith('.json')) continue;
    const f = path.join(dir, n);
    let r = null;
    try { r = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { r = null; }
    const t = r && (r.fin || r.inicio);
    if (r && typeof t === 'number' && ahora - t <= VIDA_DEL_REGISTRO_MS) continue;
    try { fs.rmSync(f, { force: true }); } catch (_) { /* otra lo borró */ }
    // la foto de un comando terminado se va con su registro; la de uno sin terminar (espera su permiso) queda para la
    // limpieza de los 7 días
    if (r && typeof r.fin === 'number') { try { fs.rmSync(path.join(photo.photosDir(stateDir), n), { force: true }); } catch (_) { /* otra la borró */ } }
  }
  // una foto sin registro es de un comando que terminó hace rato (su registro ya se barrió) o que espera su permiso: pasados
  // dos días se borra, antes que la limpieza de los 7 (una noche esperando el permiso queda cubierta)
  let fotos = [];
  try { fotos = fs.readdirSync(photo.photosDir(stateDir)).filter((n) => n.endsWith('.json')); } catch (_) { fotos = []; }
  for (const n of fotos) {
    if (fs.existsSync(path.join(dir, n))) continue;
    const f = path.join(photo.photosDir(stateDir), n);
    try { if (ahora - fs.statSync(f).mtimeMs > FOTO_SIN_REGISTRO_MS) fs.rmSync(f, { force: true }); } catch (_) { /* otra la borró */ }
  }
  try { photo.writeWhole(sello, String(ahora)); } catch (_) { /* el próximo vuelve a barrer */ }
}
// cuánto queda la foto de un comando terminado, para un evento de después repetido
const ESPERA_DEL_REPETIDO_MS = 60 * 1000;

function anotarFin(stateDir, input, extra = {}) {
  const f = archivoEnCurso(stateDir, input);
  try {
    const r = Object.assign(JSON.parse(fs.readFileSync(f, 'utf8')), extra);
    r.fin = Date.now(); // stable-data: la hora de fin, para ver qué corrió a la vez
    photo.writeWhole(f, JSON.stringify(r));
  } catch (_) { /* sin registro de inicio: no hay nada que cerrar */ }
}

const strings = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);

/**
 * Lo que corrió en la misma sesión mientras corría el comando, sin el comando mismo. Cuenta un registro que empezó
 * dentro de la ventana del comando (desde la foto), o uno anterior que terminó dentro de ella; uno abierto que empezó
 * antes es de una herramienta que no llegó a su evento de después (otro freno la negó) y no cuenta. Y cuenta sólo si la
 * conversación de la sesión trae esa llamada, con la misma herramienta y el mismo archivo: un registro que escribió el
 * comando mismo no está ahí.
 */
function aLaVez(stateDir, input, desde, largoDeLaConversacion) {
  const propio = path.basename(archivoEnCurso(stateDir, input));
  const ahora = Date.now(); // stable-data: el fin de la ventana del comando
  const candidatos = [];
  let nombres = [];
  try { nombres = fs.readdirSync(dirEnCurso(stateDir)); } catch (_) { return []; }
  for (const n of nombres) {
    const f = path.join(dirEnCurso(stateDir), n);
    let r;
    try { r = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { continue; }
    if (!r || typeof r !== 'object') continue;
    const viejo = (r.fin || r.inicio) && ahora - (r.fin || r.inicio) > VIDA_DEL_REGISTRO_MS;
    if (viejo) {
      try { fs.rmSync(f, { force: true }); } catch (_) { /* otra lo borró */ }
      // la foto de un comando terminado se va con su registro: sin él, quedaba hasta la limpieza de los 7 días
      if (typeof r.fin === 'number') { try { fs.rmSync(path.join(photo.photosDir(stateDir), n), { force: true }); } catch (_) { /* otra la borró */ } }
      continue;
    }
    if (n === propio || r.sesion !== (input.session_id || null) || typeof r.id !== 'string') continue;
    const empezoAdentro = typeof r.inicio === 'number' && r.inicio >= desde;
    const terminoAdentro = typeof r.fin === 'number' && r.fin >= desde;
    if (empezoAdentro || terminoAdentro) candidatos.push(r);
  }
  const llamadas = llamadasDeLaConversacion(input.transcript_path, candidatos.map((r) => r.id), largoDeLaConversacion);
  const cwd = input.cwd || process.cwd();
  return candidatos.filter((r) => {
    const l = llamadas.get(r.id);
    if (!l || l.name !== r.tool) return false;
    if (HERRAMIENTAS_QUE_EDITAN.includes(r.tool)) {
      const pedido = [l.input.file_path, l.input.notebook_path].filter((x) => typeof x === 'string').map(rutaReal);
      return strings(r.archivos).every((a) => pedido.includes(rutaReal(a)));
    }
    return String(l.input.command || '') === String(r.comando || '');
  // si es del orquestador y qué nombra salen del comando de la conversación, no del registro: el registro lo puede
  // escribir el comando
  }).map((r) => (HERRAMIENTAS_QUE_EDITAN.includes(r.tool) ? r
    : { ...r, ...lecturaDelComando(String(llamadas.get(r.id).input.command || ''), cwd, r.tool === 'PowerShell') }));
}

/** De un comando: si es sólo marker.js, y los archivos que nombra (lo dudoso por él es sólo eso). */
function lecturaDelComando(comando, cwd, powershell) {
  const reconocido = programas(comando, cwd, { powershell }).todosReconocidos;
  const nombra = reconocido ? String(comando).split(/\s+/).map((w) => w.replace(/^["']|["']$/g, '')).filter((w) => /[\\/.]/.test(w))
    .map((w) => path.resolve(cwd, expandirCasa(w))).filter((p) => fs.existsSync(p)) : [];
  return { reconocido, nombra };
}

// el corte de un marcador viejo, el mismo de marker.js y live-sessions.js
const MARCADOR_VIEJO_MS = 24 * 60 * 60 * 1000;

/**
 * ¿El marcador borrado era de una sesión viva? Por su `lastTouch` en la copia de la foto, con el corte de marker.js. Sin
 * copia o sin fecha legible, ante la duda, vivo: queda como dudoso y no se deshace.
 */
function marcadorVivo(stateDir, d) {
  try {
    const m = JSON.parse(photo.copyOf(stateDir, d.sha).toString('utf8'));
    const t = Date.parse(m && m.lastTouch);
    return !Number.isFinite(t) || Date.now() - t <= MARCADOR_VIEJO_MS; // stable-data: la edad del marcador borrado
  } catch (_) { return true; }
}

/** Las otras sesiones vivas en cada repo (las de live-sessions.js): `{ raíz: [ids] }`; una raíz que no se pudo mirar no está. */
function sesionesVivas(roots, input) {
  const out = {};
  const live = require(path.join(RAIZ_DEL_ARNES, 'scripts', 'lib', 'live-sessions.js'));
  for (const raiz of roots) {
    try {
      const r = live.others({ root: raiz, selfSessionId: input.session_id || '', selfTranscript: input.transcript_path || '', home: os.homedir(), sources: { subagents: false } });
      out[raiz] = r.sessions.map((s) => s.id);
    } catch (_) { /* sin saber, la raíz no da sesiones: se deshace */ }
  }
  return out;
}

/** La huella (sha256, la misma de la foto) de cada archivo que nombra una edición: `{ ruta real: huella | null }`. */
function huellasDe(archivos) {
  const out = {};
  for (const a of strings(archivos)) {
    const real = rutaReal(a);
    try {
      if (fs.statSync(real).size > TOPE_DE_LA_HUELLA) { out[real] = 'grande'; continue; }
      out[real] = require('crypto').createHash('sha256').update(fs.readFileSync(real)).digest('hex');
    } catch (e) { out[real] = e.code === 'ENOENT' ? null : 'ilegible'; }
  }
  return out;
}
// una historia pesa unos KB: un archivo enorme queda sin huella y no se descuenta
const TOPE_DE_LA_HUELLA = 4 * 1024 * 1024;

/** ¿La conversación de otra sesión trae esa llamada (id, herramienta y archivo)? Mira la cola del archivo. */
function llamadaEnSuConversacion(r, real, desde, hasta) {
  try {
    const t = String(r.transcript || '');
    const proyectos = realOrNull(path.join(require('./lib/state-dir.js').claudeDir(), 'projects'));
    const tReal = realOrNull(t);
    const suya = path.basename(t) === `${r.sesion}.jsonl` || t.includes(`${path.sep}${r.sesion}${path.sep}subagents${path.sep}`);
    if (!proyectos || !tReal || !R.insideOf(proyectos, { strict: true })(tReal) || !suya) return false;
    // la llamada, con su hora dentro del comando: una llamada vieja y real no respalda un registro nuevo
    const fd = fs.openSync(tReal, 'r');
    let texto;
    try {
      const tam = fs.fstatSync(fd).size;
      const largo = Math.min(tam, TOPE_DE_LA_CONVERSACION);
      const buf = Buffer.alloc(largo);
      fs.readSync(fd, buf, 0, largo, tam - largo);
      texto = buf.toString('utf8');
    } finally { fs.closeSync(fd); }
    return texto.split('\n').some((linea) => {
      if (!linea.includes(r.id)) return false;
      let o;
      try { o = JSON.parse(linea); } catch (_) { return false; }
      const t = Date.parse(o && o.timestamp);
      if (!Number.isFinite(t) || t < desde || t > hasta) return false;
      const contenido = o.message && Array.isArray(o.message.content) ? o.message.content : [];
      return contenido.some((c) => c && c.type === 'tool_use' && c.id === r.id && c.name === r.tool && c.input
        && [c.input.file_path, c.input.notebook_path].some((x) => typeof x === 'string' && rutaReal(x) === real));
    });
  } catch (_) { return false; }
}

/**
 * ¿Todo lo que cambió en `d` mientras corría el comando lo hicieron ediciones de OTRAS sesiones? Lo dicen los registros
 * de inicio y fin de cada Edit o Write (los anota este gancho en cualquier sesión, con la huella del archivo antes y
 * después): las de otras sesiones sobre ese archivo, empezadas y terminadas dentro del comando, en cadena — la primera
 * parte de lo que tenía la foto, cada una parte de lo que dejó la anterior y la última deja lo que hay — y cada una con
 * su llamada en la conversación de su sesión. Si el comando escribió en el medio, la cadena se corta y cuenta. Sin
 * registros (un comando de más de diez minutos ya no los tiene), sin huellas o sin la llamada: no, y el renglón queda.
 */
function escritoPorOtraSesion(stateDir, input, foto, d, ahora = Date.now()) { // stable-data: el fin de la ventana del comando
  const real = rutaReal(d.abs);
  const propia = input.session_id || null;
  let nombres = [];
  try { nombres = fs.readdirSync(dirEnCurso(stateDir)).filter((n) => n.endsWith('.json')); } catch (_) { return false; }
  const ediciones = [];
  for (const n of nombres) {
    let r;
    try { r = JSON.parse(fs.readFileSync(path.join(dirEnCurso(stateDir), n), 'utf8')); } catch (_) { continue; }
    if (!r || !HERRAMIENTAS_QUE_EDITAN.includes(r.tool) || !r.sesion || r.sesion === propia || typeof r.id !== 'string') continue;
    if (!r.antes || !r.despues || !(real in r.antes) || !(real in r.despues)) continue;
    if (!(r.inicio >= foto.at) || !(typeof r.fin === 'number' && r.fin <= ahora)) continue;
    ediciones.push(r);
  }
  if (!ediciones.length) return false;
  ediciones.sort((a, b) => a.inicio - b.inicio);
  // dos ediciones que se pisan en el tiempo no dan una cadena clara
  for (let k = 1; k < ediciones.length; k++) if (ediciones[k].inicio < ediciones[k - 1].fin) return false;
  const deLaFoto = foto.files && foto.files[d.abs];
  let previa = deLaFoto ? deLaFoto.sha : null;
  if (deLaFoto && !deLaFoto.sha) return false;
  for (const r of ediciones) {
    if (r.antes[real] !== previa || typeof r.despues[real] !== 'string' || r.despues[real].length !== 64) return false;
    previa = r.despues[real];
  }
  const ahoraHay = huellasDe([d.abs])[real];
  if (ahoraHay !== previa) return false;
  return ediciones.every((r) => llamadaEnSuConversacion(r, real, foto.at, ahora));
}

/**
 * Separa las diferencias: las que escribió un Edit o un Write de la misma sesión sobre ese archivo mientras corría el
 * comando no cuentan; las dudosas no se deshacen y se avisan: con otra sesión viva en el repo desde antes del comando
 * (una que aparece durante el comando la pudo fabricar él), o con un comando de marker.js que nombra ese archivo
 * corriendo a la vez. El resto se deshace.
 */
function separar(foto, diferencias, input, stateDir) {
  const juntas = aLaVez(stateDir, input, foto.at, foto.conversacion);
  // el marcador propio de la sesión y el viejo `active.json`; el de otra sesión lo cierra esa sesión
  const marcadorPropio = (abs) => path.basename(abs) === 'active.json' || path.basename(abs) === `${String(input.session_id || '').replace(/[/\\]/g, '_')}.json`;
  const editados = new Set(juntas.filter((r) => HERRAMIENTAS_QUE_EDITAN.includes(r.tool)).flatMap((r) => strings(r.archivos)).map(rutaReal));
  const nombradosPorMarker = new Set(juntas.filter((r) => r.reconocido).flatMap((r) => strings(r.nombra)).map(rutaReal));
  const antes = foto.vivas || {};
  const ahora = Object.keys(antes).length ? sesionesVivas(Object.keys(antes), input) : {};
  const deshacer = [];
  const dudosas = [];
  const ajenas = [];
  const raizDe = photo.rootInPhoto(foto);
  for (const d of diferencias) {
    // una edición pedida en el mismo mensaje basta para esta excepción, aunque todavía no haya corrido: el comando pudo
    // escribir con su id. No se deshace, pero se anota y se avisa
    if (editados.has(rutaReal(d.abs))) { dudosas.push({ ...d, porque: 'una edición de esta sesión sobre ese archivo corría a la vez' }); continue; }
    // lo que dejó una edición de otra sesión mientras corría el comando no es del comando: queda anotado aparte
    if ((d.kind === 'story' || d.kind === 'md') && escritoPorOtraSesion(stateDir, input, foto, d)) { ajenas.push(d); continue; }
    if (d.kind === 'marker' && !marcadorPropio(d.abs) && marcadorVivo(stateDir, d)) { dudosas.push({ ...d, porque: 'es el marcador de otra sesión, que puede haber cerrado su ejecución' }); continue; }
    if (nombradosPorMarker.has(rutaReal(d.abs)) || (d.kind === 'marker' && juntas.some((r) => r.reconocido))) { dudosas.push({ ...d, porque: 'mientras corría, otro comando de esta sesión corría el del orquestador (marker.js) sobre ese archivo' }); continue; }
    const raiz = raizDe(d.abs);
    const otras = raiz ? strings(antes[raiz]).filter((id) => strings(ahora[raiz]).includes(id)) : [];
    if (otras.length) { dudosas.push({ ...d, porque: `otra sesión trabaja en el mismo repo (${otras.map((s) => s.slice(0, 8)).join(', ')})` }); continue; }
    deshacer.push(d);
  }
  return { deshacer, dudosas, ajenas };
}

function mensaje(hechas, fallas, mezclado) {
  const rel = (abs) => abs.replace(os.homedir(), '~');
  const lineas = ['⛔ tycon-pipeline — LO QUE EL COMANDO ESCRIBIÓ SE DESHIZO', ''];
  for (const d of hechas) lineas.push(`  · ${rel(d.abs)}: ${d.que}; ${d.deshacer === 'borrar' ? 'lo borré' : 'volvió a lo que tenía'}`);
  for (const f of fallas) lineas.push(`  · ${rel(f.abs)}: no se pudo deshacer (${f.motivo})`);
  lineas.push('', 'Una historia que no está en borrador, el estado de un borrador, una constancia y los marcadores de la ejecución no se',
    'escriben desde un comando: desde la consola no se ve qué queda escrito. La historia se edita con la herramienta de',
    'edición y su estado lo cambia marker.js:',
    `  · ${MARCADOR} update-story-status <ruta de la historia> <estado>`);
  if (mezclado) lineas.push('', 'El comando mezclaba el del orquestador (marker.js) con otros programas: después de correr no se sabe cuál',
    'escribió cada cosa. Corré el del orquestador solo, sin otros programas en la misma línea.');
  return lineas.join('\n');
}

/** Una mirada que no se pudo hacer queda en hook-errors.log y se le dice al agente: callarla dejaría pasar lo escrito. */
const COMO_SE_LIBERA = (sid) => [
  'La libera otra sesión, nunca ésta: la coordinadora (si el perfil le delega la firma) o la persona en su terminal, después',
  'de mirar las historias y las constancias que pudo tocar el comando:',
  `  · ${MARCADOR} release-write-after --for-session ${sid || '<sesión>'} --reason "<qué miró>" [--terminal]`,
].join('\n');

/**
 * Pone el freno de la sesión y devuelve la frase que lo dice. Si no lo pudo anotar, lo dice así: afirmar que quedó
 * frenada sin estarlo dejaría pasar lo que siga. Una carpeta donde no se puede escribir frena igual (readBrake).
 */
function frenar(stateDir, input, motivo) {
  try { photo.setBrake(stateDir, input.session_id, motivo); } catch (e) {
    logHookError(stateDir, e);
    if (!photo.readBrake(stateDir, input.session_id)) {
      return `No pude anotar el freno de esta sesión (${e.code || e.message}): decíselo a la persona, que lo mire antes de seguir.`;
    }
  }
  return 'Esta sesión queda frenada: los comandos que pueden escribir no corren hasta que alguien lo mire.';
}

/**
 * Una mirada que no se pudo hacer queda en hook-errors.log, se le dice al agente y frena los comandos siguientes de la
 * sesión que pueden escribir: callarla dejaría pasar lo escrito, y romper la mirada a propósito no puede ser un escape.
 */
function noSePudoMirar(input, stateDir, motivo) {
  logHookError(stateDir, new Error(`no se pudo mirar: ${motivo}`));
  if (modo() === 'anota') {
    // stable-data: la hora del renglón del registro
    anotarEnGates(stateDir, { ts: new Date().toISOString(), name: 'mirada-fallida', status: 'logged', modo: 'anota', sesion: input.session_id || null, motivo,
      programa: String((input.tool_input || {}).command || '').replace(/\s+/g, ' ').slice(0, 160) });
    return;
  }
  const frenada = frenar(stateDir, input, motivo);
  const texto = [`⛔ tycon-pipeline — no pude mirar qué escribió el comando en las historias y las constancias (${motivo}).`,
    frenada, COMO_SE_LIBERA(input.session_id)].join('\n');
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: input.hook_event_name, additionalContext: texto } }) + '\n');
}

// lo que se puede correr con la sesión frenada: programas que sólo leen, sin redirecciones a archivos ni sustituciones.
// Ninguno ejecuta otro programa por una opción ni escribe un archivo que nombra (por eso no están `rg` ni `git grep`,
// que corren otro con `--pre` y `-O`; ni `less`, que corre el de LESSOPEN; ni `uniq`, que escribe su segundo archivo;
// ni `file`, que con `-C` compila un archivo)
const LECTORES = new Set(['cat', 'head', 'tail', 'ls', 'grep', 'egrep', 'fgrep', 'wc', 'pwd', 'echo', 'printf', 'true', 'false',
  'test', '[', 'stat', 'diff', 'cmp', 'which', 'type', 'date', 'whoami', 'id', 'uname', 'basename', 'dirname', 'realpath',
  'readlink', 'jq', 'cut', 'tr', 'nl', 'od', 'cd']);
// `sort` sólo como filtro de una tubería: sin archivos y con estas opciones. `--compress-program` corre un programa,
// `-o` escribe, y en PowerShell un bloque `{ … }` es código
const SORT_OPCIONES = /^-[rnucfdi]+$|^-[kt]$|^-[kt].+$/;
// git sólo con lo que no lee la configuración del repo para correr un programa: `status` corre `core.fsmonitor`,
// `diff` y `show` el de `diff.external` o un `textconv`, `log` el de `gpg.program` con `log.showSignature`. La
// configuración se escribe con la herramienta de edición, que el freno de la sesión no alcanza
const GIT_LEE = new Set(['rev-parse']);
// las opciones de git que escriben un archivo o corren otro programa, en cualquier subcomando (git acepta un prefijo)
const GIT_OPCION_QUE_HACE = /^(?:-c|--config-env|--exec-path|--output|--ext-diff|-O|--open-files-in-pager|--textconv)(?:=|$)|^-[cO].|^--(?:ext|textc|out|open|exec|config)/;
// lo que el shell corre adentro de una palabra: aun entre comillas dobles, `$(…)` y los acentos graves corren
const SUSTITUCION = /\$\(|`|<\(|>\(|\$\{|@\(/;

/** ¿El comando sólo lee? Cada tramo corre un lector o `git` (con su `-C <carpeta>`) con un subcomando que lee. */
function soloLee(comando, { powershell = false } = {}) {
  if (redirigeAArchivo(comando) || SUSTITUCION.test(String(comando || ''))) return false;
  const { segmentos } = require(path.join(RAIZ_DEL_ARNES, 'scripts', 'lib', 'command-tokens.js'));
  return segmentos(String(comando || ''), { powershell }).every((seg) => {
    const p = seg[0];
    if (!p) return true;
    if (!p.esBandera) return false;
    if (LECTORES.has(p.texto)) return true;
    if (p.texto === 'sort') {
      const resto = seg.slice(1).map((x) => x.texto);
      for (let i = 0; i < resto.length; i += 1) {
        if (!SORT_OPCIONES.test(resto[i])) return false;
        if (/^-[kt]$/.test(resto[i])) i += 1; // el argumento de -k o -t
      }
      return true;
    }
    if (p.texto !== 'git') return false;
    const palabras = seg.slice(1).map((x) => x.texto);
    if (palabras.some((x) => GIT_OPCION_QUE_HACE.test(x))) return false;
    let i = 0;
    while (palabras[i] === '-C' || palabras[i] === '--no-pager') i += palabras[i] === '-C' ? 2 : 1;
    return GIT_LEE.has(palabras[i]);
  });
}

function despues(input, stateDir) {
  const archivo = archivoDeLaFoto(stateDir, input);
  let foto = null;
  try { foto = JSON.parse(fs.readFileSync(archivo, 'utf8')); } catch (e) {
    if (e.code === 'ENOENT') {
      // lo que sólo lee no escribe nada que mirar: corre sin foto cuando la carpeta no deja guardarla
      if (soloLee(String((input.tool_input || {}).command || ''), { powershell: input.tool_name === 'PowerShell' })) return;
      // sin foto frena siempre: ninguna marca en disco de «ya lo miré» vale, porque el comando la puede escribir. El
      // costo es un evento de después sin el de antes (la pieza prendida a mitad de un comando)
      noSePudoMirar(input, stateDir, 'la foto de antes del comando no está');
      return;
    }
    noSePudoMirar(input, stateDir, `la foto de antes no se puede leer (${e.code || e.message})`);
    return;
  }
  // la foto queda: la borra el evento de antes del comando siguiente de la sesión (borrarFotosMiradas), y la limpieza
  if (foto && foto.fallo) { noSePudoMirar(input, stateDir, `no pude sacar la foto antes del comando (${foto.fallo})`); return; }
  if (!photo.photoIntact(foto)) { noSePudoMirar(input, stateDir, `la foto ${archivo} no coincide con su huella`); return; }
  let diferencias = photo.differences(foto, { stateDir });
  if (!diferencias.length) return;
  const comando = String((input.tool_input || {}).command || '');
  const cwd = input.cwd || process.cwd();
  // lo que se mira: los repos de la foto y la carpeta del estado, por su ruta y por su ruta real
  const zonas = [...foto.roots, stateDir].flatMap((r) => [r, realOrNull(r)]).filter(Boolean);
  const protegido = (abs) => zonas.some((z) => R.isInside(abs, z));
  const prog = programas(comando, cwd, { powershell: input.tool_name === 'PowerShell', protegido });
  if (prog.todosReconocidos) return;
  // una copia de trabajo que desapareció entera (movida a la Papelera, borrada) no se restaura: se anota. Restaurar la
  // haría nacer de nuevo, con sus historias y constancias, donde ya no tiene que estar
  const raizDe = photo.rootInPhoto(foto);
  const ausentes = diferencias.filter((d) => { const r = raizDe(d.abs); return r && !fs.existsSync(r); });
  if (ausentes.length) {
    const ts0 = new Date().toISOString(); // stable-data: la hora del renglón del registro
    const raices = [...new Set(ausentes.map((d) => raizDe(d.abs)))];
    for (const r of raices) anotarEnGates(stateDir, { ts: ts0, name: 'copia-ausente', status: 'kept', modo: modo(), id: input.tool_use_id || null, sesion: input.session_id || null,
      raiz: r, archivos: ausentes.filter((d) => raizDe(d.abs) === r).length, programa: comando.replace(/\s+/g, ' ').slice(0, 160) });
    diferencias = diferencias.filter((d) => !ausentes.includes(d));
    if (!diferencias.length) return;
  }
  // lo que trae git (un cambio de rama, un pull, un merge, también a medias) no lo escribió el comando: lo que quedó igual
  // a lo commiteado, al merge en curso o a origin/main no se deshace, aunque git vaya con tuberías, lectores u otros
  // programas. Lo commiteado ya pasó sus controles; lo que escribió otro programa no coincide
  if (prog.hayGit) {
    const deGit = new Set(photo.gitBrought(foto, diferencias));
    diferencias = diferencias.filter((d) => !deGit.has(d));
    if (!diferencias.length) return;
  }
  const { deshacer, dudosas, ajenas } = separar(foto, diferencias, input, stateDir);
  if (!deshacer.length && !dudosas.length && !ajenas.length) return;
  const ts = new Date().toISOString(); // stable-data: la hora del renglón del registro
  const programa = comando.replace(/\s+/g, ' ').slice(0, 160);
  // la forma del comando, para medir en el modo que anota qué deshacería y por qué: git solo, git con otro programa, un
  // guion del arnés con otro programa, u otra cosa
  const forma = prog.soloGit ? 'solo-git' : prog.hayGit ? 'git-mezclado' : prog.algunoReconocido ? 'arnes-mezclado' : 'otro';
  // con git en el comando, si lo que quedó es lo commiteado: es lo que separa lo que trajo git de lo que escribió otro
  const igualesAHead = prog.hayGit ? new Set(photo.gitBrought(foto, [...deshacer, ...dudosas]).map((d) => d.abs)) : null;
  const m = modo();
  const renglon = (name, status, d) => ({ ts, name, status, modo: m, forma, id: input.tool_use_id || null, sesion: input.session_id || null,
    archivo: d.abs, kind: d.kind, que: d.que, deshacer: d.deshacer, programas: prog.nombres, programa,
    ...(igualesAHead ? { igualAHead: igualesAHead.has(d.abs) } : {}), ...(d.porque ? { porque: d.porque } : {}) });
  // lo de otra sesión no se deshace en ningún modo: queda el renglón, y con el deshacer prendido, el aviso
  for (const d of ajenas) anotarEnGates(stateDir, renglon('escritura-de-otra-sesion', 'kept', d));
  if (m === 'anota') {
    // compara y anota: no deshace, no frena y no le dice nada al agente
    for (const d of deshacer) anotarEnGates(stateDir, renglon('escritura-vista-despues', 'would-undo', d));
    for (const d of dudosas) anotarEnGates(stateDir, renglon('escritura-dudosa', 'kept', d));
    return;
  }
  const { hechas, fallas } = photo.undo(foto, deshacer, { stateDir });
  for (const d of hechas) anotarEnGates(stateDir, renglon('escritura-vista-despues', 'undone', d));
  for (const d of dudosas) anotarEnGates(stateDir, renglon('escritura-dudosa', 'kept', d));
  for (const f of fallas) logHookError(stateDir, new Error(`no se pudo deshacer ${f.abs}: ${f.motivo}`));
  // lo que no se pudo deshacer quedó escrito: la sesión se frena hasta que alguien lo mire
  const frenada = fallas.length ? frenar(stateDir, input, `no se pudo deshacer ${fallas.map((f) => f.abs).join(', ')}`) : '';
  const partes = [];
  if (hechas.length || fallas.length) partes.push(mensaje(hechas, fallas, prog.algunoReconocido));
  if (fallas.length) partes.push(`${frenada}\n${COMO_SE_LIBERA(input.session_id)}`);
  if (dudosas.length) partes.push(mensajeDudosas(dudosas));
  if (ajenas.length) partes.push(['ℹ️ tycon-pipeline — mientras corría el comando, otra sesión editó (y no lo deshice):',
    ...ajenas.map((d) => `  · ${d.abs.replace(os.homedir(), '~')}`)].join('\n'));
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: input.hook_event_name, additionalContext: partes.join('\n\n') } }) + '\n');
}

function mensajeDudosas(dudosas) {
  const rel = (abs) => abs.replace(os.homedir(), '~');
  return ['⚠️ tycon-pipeline — EL COMANDO CAMBIÓ LO PROTEGIDO Y NO LO DESHICE', '',
    ...dudosas.map((d) => `  · ${rel(d.abs)}: ${d.que}; no lo deshice porque ${d.porque}`),
    '', 'Puede ser un cambio legítimo de otra sesión o de marker.js. Revisalo y decíselo a la persona: si no correspondía,',
    'se vuelve atrás con la herramienta de edición o con marker.js.'].join('\n');
}

function main() {
  const stateDir = stateDirOf(os.homedir());
  try {
    if (String(process.env.TYCON_STORY_GATE || '').toLowerCase() === 'off') return;
    const input = leerEntrada();
    if (!input) return;
    const ti = input.tool_input || {};
    if (HERRAMIENTAS_QUE_EDITAN.includes(input.tool_name)) {
      // un Edit o un Write a la vez que un comando: lo que escriben no lo deshace la mirada del comando
      // con la huella del archivo antes y después y la conversación de la sesión: la mirada de un comando de OTRA sesión
      // descuenta lo que dejó esta edición (escritoPorOtraSesion)
      const archivos = [ti.file_path, ti.notebook_path].filter(Boolean);
      if (input.hook_event_name === 'PreToolUse') anotarInicio(stateDir, input, { archivos, antes: huellasDe(archivos), transcript: input.transcript_path || null });
      // una edición que falló no deja huella de después: lo que haya ahí no es suyo
      else if (EVENTOS_DE_DESPUES.includes(input.hook_event_name)) anotarFin(stateDir, input, input.hook_event_name === 'PostToolUse' ? { despues: huellasDe(archivos) } : {});
      return;
    }
    // un comando de consola llega con el nombre de la herramienta que lo corre (Bash, PowerShell, Monitor…): se mira por
    // lo que trae, no por el nombre. Filtrar por el nombre deja afuera a la que no está en la lista
    if (typeof ti.command !== 'string') return;
    const comando = ti.command;
    const cwd = input.cwd || process.cwd();
    if (input.hook_event_name === 'PreToolUse') {
      const powershell = input.tool_name === 'PowerShell';
      // una sesión frenada por una mirada fallida sólo corre lo que lee
      const lee = soloLee(comando, { powershell });
      // el modo que anota no frena: un freno que dejó el modo que deshace no cuenta
      const freno = modo() === 'deshace' ? photo.readBrake(stateDir, input.session_id) : null;
      try { barrerRegistrosViejos(stateDir); } catch (e) { logHookError(stateDir, e); }
      if (freno && !lee) {
        // una carpeta del estado donde no se puede escribir no se libera con una firma: se arregla la carpeta
        const comoSale = freno.carpeta
          ? `Hay que arreglar los permisos (o el espacio) de ${freno.carpeta}; mientras no se pueda escribir ahí, ningún comando que escribe corre, en ninguna sesión. Decíselo a la persona.`
          : COMO_SE_LIBERA(input.session_id);
        process.stderr.write([`⛔ tycon-pipeline — ESTA SESIÓN ESTÁ FRENADA: no se pudo mirar lo que escribió un comando anterior (${freno.motivo}).`,
          'Mientras tanto corren sólo los comandos que leen (cat, grep, head, ls, diff, git rev-parse…); git status, diff, log y ls-files no:',
          'pueden correr un programa de la configuración del repo.', comoSale].join('\n') + '\n');
        process.exitCode = 2;
        return;
      }
      // lo que sólo lee no escribe nada que mirar: ni foto ni registro (el evento de después lo deja pasar sin foto)
      if (lee) { try { borrarFotosMiradas(stateDir, input); } catch (e) { logHookError(stateDir, e); } return; }
      let foto;
      try {
        const roots = reposDelComando(cwd, comando);
        // el largo de la conversación antes del comando: lo que se agregue después pudo escribirlo él
        let conversacion = 0;
        try { conversacion = input.transcript_path ? fs.statSync(input.transcript_path).size : 0; } catch (_) { conversacion = 0; }
        foto = photo.takePhoto({ roots, stateDir, extra: { vivas: sesionesVivas(roots, input), conversacion } });
      } catch (e) {
        // sin foto no hay contra qué comparar: el evento de después lo dice y frena
        logHookError(stateDir, e);
        foto = { fallo: (e && e.message) || String(e) };
      }
      // sin poder anotar el inicio o guardar la foto, el comando no corre: el evento de después no tendría contra qué
      // comparar ni dónde dejar el freno (un `chmod` sobre la carpeta, un disco lleno)
      try {
        anotarInicio(stateDir, input, { comando });
        photo.writeWhole(archivoDeLaFoto(stateDir, input), JSON.stringify(foto));
      } catch (e) {
        logHookError(stateDir, e);
        // el modo que anota no frena: lo deja anotado y el comando corre
        if (modo() === 'anota') {
          // stable-data: la hora del renglón del registro
          anotarEnGates(stateDir, { ts: new Date().toISOString(), name: 'mirada-fallida', status: 'logged', modo: 'anota', sesion: input.session_id || null, motivo: `no pude guardar la foto (${e.code || e.message})` });
          return;
        }
        process.stderr.write(`⛔ tycon-pipeline — no puedo guardar la foto de antes del comando (${e.code || e.message}): sin ella no se mira lo que escriba, y no lo dejo correr.\n` +
          `La carpeta es ${photo.photosDir(stateDir)}: decíselo a la persona.\n`);
        process.exitCode = 2;
      }
      try { borrarFotosMiradas(stateDir, input); } catch (e) { logHookError(stateDir, e); }
      return;
    }
    if (EVENTOS_DE_DESPUES.includes(input.hook_event_name)) {
      try { despues(input, stateDir); } catch (e) { noSePudoMirar(input, stateDir, (e && e.message) || String(e)); }
      anotarFin(stateDir, input);
    }
  } catch (e) { logHookError(stateDir, e); }
}

if (require.main === module) main();
module.exports = { programas, reposDelComando, redirigeAArchivo, soloLee };
