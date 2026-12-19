'use strict';
// el piso de Node: con uno viejo, este guion se vuelve a lanzar con el Node del arnés o lo dice en una línea
if (require.main === module) { try { require('./node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
if (require.main === module) try { require('./script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
/**
 * lab-home.js — la casa de un guion de laboratorio, y la negativa a correr sobre el estado real de la máquina.
 *
 * Un guion de laboratorio arma su casa de juguete. Si la arma en `process.env.HOME` y alguien lo corre con la casa real,
 * escribe en la máquina de verdad: así una prueba dejó sin puesto a la coordinadora y otra reemplazó el tablero. Por eso:
 *   - `refuseRealHome(nombre)`, la primera línea de un guion, sale 3 si `HOME` es la casa de la cuenta o está adentro;
 *   - `labHouse(nombre)` da una carpeta nueva de `mkdtemp`, fuera de la casa de la cuenta;
 *   - `pruebaSobreLoReal(carpeta)` dice si una prueba (`TYCON_TEST_RUN=1`) va a escribir el estado real. La usan el
 *     tablero y la designación de la coordinadora, que se niegan.
 *
 * La casa de la cuenta sale de `real-home.js` (la base de usuarios del sistema), nunca de `HOME`; el estado real, de las
 * dos carpetas posibles de esa casa, sin mirar `TYCON_HOME`. Ninguna de estas preguntas reconoce una prueba por un
 * nombre: la marca es la variable, que `smoke-run.sh` pone en todo comando que lanza.
 *
 * Es la única casa de prueba del arnés: la corrida aislada de un humo (`isolated-run.js`) y las pruebas la toman de acá,
 * no de una copia.
 *   - `sinLaMaquina(env, home)`: el ambiente con `home` como HOME y USERPROFILE, sin las casas mudadas (`TYCON_HOME`,
 *     `CODEX_HOME`, `CLAUDE_CONFIG_DIR`) y con `TYCON_TEST_RUN=1`. La base de las dos.
 *   - `casaDePrueba(nombre)`: la casa de una prueba, que no ve la máquina: además de lo anterior, una carpeta de repos
 *     vacía (`TYCON_REPOS_ROOT`), una configuración global de git propia (con una identidad fija y sin mantenimiento de
 *     fondo) y ninguna del sistema ni de las variables, y ninguna variable de git del repo padre (las que git les pasa a
 *     sus ganchos). Toda prueba nueva que cambia HOME la usa: lo frena el control del commit (scripts/lib/test-house-rule.js).
 *   - `carpetasDelArnes(casa, env)`: las carpetas del arnés y de sus herramientas en una casa, las que la red vigila.
 *
 * CLI (para un guion de shell):
 *   node lab-home.js check <nombre>   sale 3 con la casa real; 0 si sigue
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const FOLD = process.platform === 'darwin' || process.platform === 'win32';
const fold = (p) => (FOLD ? p.toLowerCase() : p);

/** La casa de la cuenta; `userInfo` se inyecta sólo en proceso (las pruebas). */
function casaDeLaCuenta({ userInfo } = {}) {
  return require('./real-home.js').casaDeLaCuenta(userInfo ? { userInfo } : {});
}

/** La ruta real: la del tramo que existe, con lo que falta agregado tal cual. */
function real(p) {
  let base = path.resolve(String(p));
  const resto = [];
  for (;;) {
    try { return path.join(fs.realpathSync(base), ...resto); } catch (_) { /* sube un tramo */ }
    const arriba = path.dirname(base);
    if (arriba === base) return path.join(base, ...resto);
    resto.unshift(path.basename(base));
    base = arriba;
  }
}
/** ¿`p` es `base` o está adentro? Por ruta real. */
function adentro(p, base) {
  const a = fold(real(p));
  const b = fold(real(base));
  return a === b || a.startsWith(b.endsWith(path.sep) ? b : b + path.sep);
}

const casaDelAmbiente = (env, platform = process.platform) => String((platform === 'win32' ? env.USERPROFILE || env.HOME : env.HOME || env.USERPROFILE) || '').trim();

/**
 * La primera línea de un guion de laboratorio: con `HOME` igual a la casa de la cuenta, adentro de ella, o sin `HOME`,
 * sale 3 sin hacer nada y dice cómo correrlo. Devuelve la casa con que sigue.
 */
function refuseRealHome(nombre, { env = process.env, userInfo, exit = process.exit, err = (t) => process.stderr.write(t), platform = process.platform } = {}) {
  const quien = String(nombre || 'guion de laboratorio');
  const h = casaDelAmbiente(env, platform);
  let motivo = null;
  if (!h) motivo = 'no dice su HOME';
  else {
    try {
      const casa = casaDeLaCuenta({ userInfo });
      // la casa que da `labHouse` en Windows vive en la carpeta temporal del perfil: ésa no es la casa real
      if (adentro(h, casa) && !temporalDeWindows(h, casa, platform)) motivo = `su HOME (${h}) es la casa real de la cuenta`;
    } catch (e) { motivo = `no pude saber cuál es la casa de la cuenta (${e.message})`; }
  }
  if (motivo) {
    err(`🚫 ${quien}: no corre con la casa real: ${motivo}. Corrélo con una casa nueva, por ejemplo HOME="$(mktemp -d "\${TMPDIR:-/tmp}/lab.XXXXXX")" ${quien}, o por smoke-run.sh, que le da una casa aparte.\n`);
    exit(3);
  }
  return h;
}

/** ¿`base` es la carpeta temporal del sistema de Windows, que vive adentro del perfil? */
function temporalDeWindows(base, casa, platform = process.platform) {
  return platform === 'win32' && adentro(base, path.join(casa, 'AppData', 'Local', 'Temp'));
}

/** Una carpeta nueva de `mkdtemp`, fuera de la casa de la cuenta. Tira si la carpeta temporal cae adentro de ella. */
function labHouse(nombre, { env = process.env, userInfo } = {}) {
  const base = String(env.TMPDIR || env.TMP || env.TEMP || os.tmpdir());
  const casa = casaDeLaCuenta({ userInfo });
  if (adentro(base, casa) && !temporalDeWindows(base, casa)) {
    const e = new Error(`la carpeta temporal (${base}) está adentro de la casa de la cuenta (${casa}): la casa de laboratorio no se crea ahí`);
    e.code = 'LAB_HOUSE_INSIDE';
    throw e;
  }
  const seguro = String(nombre || 'lab').replace(/[^\w.-]+/g, '-').slice(0, 40);
  return fs.realpathSync(fs.mkdtempSync(path.join(base, `tycon-lab-${seguro}-`)));
}

/** Las dos carpetas de estado posibles de la casa de la cuenta, sin mirar `TYCON_HOME`. */
function estadosDeLaCuenta({ userInfo } = {}) {
  const casa = casaDeLaCuenta({ userInfo });
  const th = require(path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js'));
  return [path.join(casa, th.OWN_DIR_NAME, 'state'), th.legacyStateDir(casa)];
}

/**
 * Con `TYCON_TEST_RUN=1`, ¿la carpeta de estado `dir` es la real de la cuenta? El motivo de la negativa, o null. Si no
 * se puede saber, también niega: en una prueba, ante la duda, no se escribe el estado real.
 */
function pruebaSobreLoReal(dir, { env = process.env, userInfo } = {}) {
  if (String(env.TYCON_TEST_RUN || '').trim() !== '1') return null;
  try {
    if (!estadosDeLaCuenta({ userInfo }).some((e) => fold(real(e)) === fold(real(dir)))) return null;
    return `una prueba (TYCON_TEST_RUN=1) no escribe el estado real de la máquina (${dir}): usá una carpeta de estado de juguete`;
  } catch (e) {
    return `una prueba (TYCON_TEST_RUN=1) no escribe el estado sin saber si es el real (${e.message})`;
  }
}

/** Las carpetas del arnés y de sus herramientas en la casa `casa` (la propia, la de Claude Code, la de Codex) y `TYCON_HOME` si es absoluta. */
function carpetasDelArnes(casa, env = process.env) {
  const th = require(path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js'));
  const out = [path.join(casa, th.OWN_DIR_NAME), th.claudeDir(casa), path.join(casa, '.codex')];
  const pedida = String(env.TYCON_HOME || '').trim();
  if (pedida && path.isAbsolute(pedida)) out.push(pedida);
  return out;
}

// las variables que mudan las casas de quien corre: con HOME nueva, una casa de prueba no las ve
const CASAS_MUDADAS = ['TYCON_HOME', 'CODEX_HOME', 'CLAUDE_CONFIG_DIR'];

/** Copia de `env` con `home` como HOME y USERPROFILE, sin las casas mudadas y con la marca de prueba. */
function sinLaMaquina(env, home) {
  const out = { ...env };
  for (const k of CASAS_MUDADAS) delete out[k];
  return Object.assign(out, { HOME: home, USERPROFILE: home, TYCON_TEST_RUN: '1' });
}

// la configuración global de git de una casa de prueba: una identidad fija (sin ella, un commit en una casa vacía falla)
// y sin mantenimiento de fondo, que queda corriendo desprendido y toca el `.git` del laboratorio
const GITCONFIG = '[user]\n\tname = Casa de prueba\n\temail = casa-de-prueba@example.invalid\n[maintenance]\n\tauto = false\n[gc]\n\tauto = 0\n';
// la configuración de git que no es la del archivo global: la que viaja en variables, la de XDG y la identidad de quien
// corre (GIT_AUTHOR_* / GIT_COMMITTER_*, que ganan sobre la del archivo)
const GIT_DE_AFUERA = (k) => k === 'XDG_CONFIG_HOME' || k === 'GIT_CONFIG_PARAMETERS' || /^GIT_CONFIG_(COUNT|KEY_\d+|VALUE_\d+)$/.test(k)
  || /^GIT_(AUTHOR|COMMITTER)_(NAME|EMAIL|DATE)$/.test(k);
/**
 * Las credenciales de Claude Code de quien corre, que nunca llegan a una casa aparte: toda ANTHROPIC_* (la llave, el
 * token, la pasarela, las cabeceras, el perfil), el token de su ingreso, el proveedor de nube (con CLAUDE_CODE_USE_* deja
 * de usar la llave) y el nombre del ítem del llavero. Las usan la corrida aislada de un humo y la casa de prueba.
 */
const credencialDeClaude = (k) => /^ANTHROPIC_/.test(k) || /^CLAUDE_CODE_USE_/.test(k)
  || ['CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_SECURESTORAGE_CONFIG_DIR'].includes(k);

/**
 * La casa de una prueba, nueva y fuera de la casa de la cuenta: `{ dir, home, repos, gitconfig, env, limpiar }`. `env`
 * es `env` sin la máquina: HOME y USERPROFILE en `home`, sin las casas mudadas, la carpeta de repos vacía, la
 * configuración global de git propia y ninguna del sistema, ni de las variables, ni del repo padre, ni la identidad de
 * git de quien corre, y sin sus credenciales de Claude Code. Los tokens de las plataformas sí llegan: el núcleo no las
 * nombra (guides/constitution.md); la prueba que no debe usarlos los saca. Tira si no se puede
 * armar (la carpeta temporal adentro de la casa de la cuenta): nunca cae en la casa real.
 */
function casaDePrueba(nombre, { env = process.env, userInfo } = {}) {
  const dir = labHouse(nombre, { env, userInfo });
  const home = path.join(dir, 'home');
  const repos = path.join(dir, 'repos');
  // `.tmp` y no `tmp`: varias pruebas ya arman su propia carpeta `tmp` en la casa
  const tmp = path.join(dir, '.tmp');
  const gitconfig = path.join(dir, 'gitconfig');
  fs.mkdirSync(home);
  fs.mkdirSync(repos);
  fs.mkdirSync(tmp);
  fs.writeFileSync(gitconfig, GITCONFIG);
  const base = { ...env };
  for (const k of require('./clean-git-env.js').DEL_PADRE) delete base[k];
  for (const k of Object.keys(base)) if (GIT_DE_AFUERA(k) || credencialDeClaude(k)) delete base[k];
  const out = Object.assign(entornoDeSuite(sinLaMaquina(base, home), tmp), { TYCON_REPOS_ROOT: repos, GIT_CONFIG_GLOBAL: gitconfig, GIT_CONFIG_NOSYSTEM: '1' });
  return { dir, home, repos, tmp, gitconfig, env: out, limpiar: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

/**
 * Las marcas de la sesión: las variables que ponen el asistente, la sesión y la corrida de la puerta, que una suite
 * nunca ve. Una sola tabla, por nombre exacto y sin prefijos: un prefijo como `CLAUDE_CODE_` se llevaría las credenciales
 * (`credencialDeClaude`), que nunca están acá. `de` dice de dónde viene cada una:
 *   - `identidad`: quién es la sesión (su id, su socket y su token de mensajes, su esfuerzo). La coordinadora se las
 *     saca a las sesiones que abre: con la de la madre, la nueva hablaría en su nombre o dejaría de guardar la suya;
 *   - `sesion`: el resto de lo que pone el asistente en una sesión (lo medido en una de hoy). Una sesión nueva la recibe
 *     de su propio asistente; a una suite le cambia la conducta;
 *   - `corrida`: lo que describe una corrida de la puerta o del carril (la clave de la copia sellada, la marca de
 *     `run-check`, «correr todas»): una suite que corre su propio portón de juguete las tomaría como suyas.
 * `GIT_EDITOR`, que también pone el asistente, no está: sin él, un `git commit` sin mensaje abre un editor y se cuelga.
 */
const MARCAS_DE_LA_SESION = Object.freeze([
  ...['CLAUDECODE', 'CLAUDE_CODE_CHILD_SESSION', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CODE_BRIDGE_SESSION_ID',
    'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_CODE_CHILD_NOTES_DIR', 'CLAUDE_CODE_SESSION_ATTENDED',
    'CLAUDE_JOB_DIR', 'CLAUDE_PID', 'AI_AGENT', 'CLAUDE_AGENT_SDK_VERSION', 'CLAUDE_EFFORT', 'TYCON_SESSION_ID', 'CODEX_SESSION_ID',
    'CODEX_THREAD_ID'].map((nombre) => ({ nombre, de: 'identidad' })),
  ...['CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR', 'CLAUDE_CODE_EMIT_STARTUP_TIMING', 'CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING',
    'CLAUDE_CODE_ENABLE_TASKS', 'CLAUDE_CODE_EXECPATH', 'CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS', 'CLAUDE_CODE_HOST_HONORS_DEFAULT_TO_NO_IN_CHROME',
    'CLAUDE_CODE_HOST_HONORS_DEFAULT_TO_NO_IN_DIFF', 'CLAUDE_CODE_HOST_SHORT_TEMP_DIRS', 'CLAUDE_CODE_PLUGIN_DIRS', 'CLAUDE_CODE_STARTER_READS_FOLDER_SETTINGS',
    'CLAUDE_CODE_STARTUP_FAILURE_RESULTS', 'MCP_CONNECTION_NONBLOCKING', 'TYCON_INSTINCT_MINING', 'TYCON_INSTINCT_OBSERVER'].map((nombre) => ({ nombre, de: 'sesion' })),
  ...['TYCON_EVIDENCE_KEY', 'TYCON_EVIDENCE_KEY_FAILED', 'TYCON_TEST_GATE_COMPANION', 'TYCON_TEST_GATE_STORY_REPO', 'TYCON_TEST_GATE_CROSS_REPO',
    'TYCON_TEST_GATE', 'TYCON_TEST_GATE_TREE_TOUCHED', 'TYCON_SUITE_HOMES_ROOT', 'TYCON_GATE_PROCESS', 'TYCON_GATE_ALL_SUITES',
    'TYCON_TEST_GATE_RUN', 'TYCON_TEST_GATE_PART', 'TYCON_TEST_GATE_OUT_FILE'].map((nombre) => ({ nombre, de: 'corrida' })),
].map(Object.freeze));
const TODAS_LAS_MARCAS = new Set(MARCAS_DE_LA_SESION.map((m) => m.nombre));
const MARCAS_DE_IDENTIDAD = new Set(MARCAS_DE_LA_SESION.filter((m) => m.de === 'identidad').map((m) => m.nombre));
// En Windows los nombres de las variables no distinguen mayúsculas: se compara en mayúscula.
const sinLas = (env, nombres) => Object.fromEntries(Object.entries(env).filter(([k]) => !nombres.has(k.toUpperCase())));
/** Copia de `env` sin ninguna marca de la sesión: la usan los corredores de pruebas. */
const sinMarcasDeLaSesion = (env) => sinLas(env, TODAS_LAS_MARCAS);
/** Copia de `env` sin la identidad de la sesión: la usa la coordinadora para las sesiones que abre. */
const sinIdentidadDeLaSesion = (env) => sinLas(env, MARCAS_DE_IDENTIDAD);

// Las variables de la carpeta temporal: `os.tmpdir()` lee TMPDIR fuera de Windows y TEMP o TMP en Windows; `mktemp`,
// TMPDIR, salvo el de Mac sin plantilla, que usa la carpeta de la persona (`mktempDeMac`).
const VARIABLES_TEMPORALES = ['TMPDIR', 'TEMP', 'TMP'];
/**
 * La carpeta con el `mktemp` que mira TMPDIR, un enlace a mac-temp-file.sh al lado de la carpeta de la suite (se va con la
 * del corredor). null si no se pudo armar: la suite corre con el del sistema, y se dice una vez por proceso.
 */
let sinMktempDicho = false;
function mktempDeMac(dir) {
  const bin = path.join(path.dirname(dir), 'mac-bin');
  const guion = path.join(__dirname, 'mac-temp-file.sh');
  try {
    fs.accessSync(guion, fs.constants.X_OK);
    fs.mkdirSync(bin, { recursive: true });
    fs.symlinkSync(guion, path.join(bin, 'mktemp'));
  } catch (e) {
    if (e.code === 'EEXIST') return bin;
    if (!sinMktempDicho) process.stderr.write(`⚠️  un mktemp sin plantilla escribe en la carpeta temporal de la persona, no en la de la suite: no pude armar el de Mac (${e.code || e.message}: ${e.path || guion})\n`);
    sinMktempDicho = true;
    return null;
  }
  return bin;
}
/**
 * Copia de `env` con la carpeta temporal en `dir`: las tres variables, en cualquier sistema. En Windows (`plataforma`)
 * también se borran las que difieren sólo en mayúsculas (`Temp`, `tmp`): una copia del ambiente las trae así, y la
 * que queda gana al leerlas. En Mac, además, el `mktemp` que mira TMPDIR va primero en el PATH. La caché de compilación
 * de Node va apagada: `npm` la prende y la deja en la carpeta temporal, cientos de archivos que no son de la suite.
 */
function entornoDeSuite(env, dir, { plataforma = process.platform } = {}) {
  const out = { ...env };
  if (plataforma === 'win32') for (const k of Object.keys(out)) if (VARIABLES_TEMPORALES.includes(k.toUpperCase())) delete out[k];
  for (const k of VARIABLES_TEMPORALES) out[k] = dir;
  delete out.NODE_COMPILE_CACHE;
  out.NODE_DISABLE_COMPILE_CACHE = '1';
  const bin = plataforma === 'darwin' ? mktempDeMac(dir) : null;
  if (bin) out.PATH = [bin, ...String(out.PATH || '').split(':').filter((d) => d && d !== bin)].join(':');
  return out;
}

/**
 * Una carpeta temporal nueva para una suite, adentro de `raiz` (la del corredor): `{ dir }`, o `{ problem }` si no se
 * pudo crear. Sin carpeta, la suite no corre (no se le da la de la máquina). `mkdtemp` se inyecta en las pruebas.
 */
function carpetaDeSuite(raiz, nombre, { mkdtemp = fs.mkdtempSync } = {}) {
  try { return { dir: mkdtemp(path.join(raiz, `${String(nombre).replace(/[^\w.-]+/g, '-')}-`)) }; } catch (e) {
    return { problem: `no pude crear su carpeta temporal en ${raiz} (${e.code || e.message})` };
  }
}

// Más que esto no se cuenta: una suite que deja tanto ya es roja, y contar no traba al corredor.
const CUENTA_MAX = 100000;
/**
 * Lo que hay adentro de `dir`, entrada por entrada (archivos, carpetas y enlaces), con su ruta relativa. La carpeta que
 * no se puede listar lo dice en su entrada, y si es la propia `dir` cuenta como una: no se sabe qué hay, y eso no es
 * estar limpia. La que no existe, no cuenta.
 */
function loQueHay(dir) {
  const rutas = [];
  const pendientes = [''];
  while (pendientes.length && rutas.length < CUENTA_MAX) {
    const rel = pendientes.shift();
    let entradas = [];
    try { entradas = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }); } catch (e) {
      const aviso = `${rel || '.'} (no se pudo listar: ${e.code || e.message})`;
      // una de adentro ya está contada: se le suma el motivo, no otra entrada
      if (e.code !== 'ENOENT') { if (rel) rutas[rutas.indexOf(rel)] = aviso; else rutas.push(aviso); }
      continue;
    }
    entradas.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entradas) {
      const r = rel ? path.join(rel, e.name) : e.name;
      rutas.push(r);
      if (e.isDirectory()) pendientes.push(r);
    }
  }
  return rutas;
}

/**
 * Juzga lo que dejó una suite en su carpeta temporal y la borra: `{ dejo, rutas, rojo, pideSalir, noBorrada }`. `dejo`
 * es cuántas entradas quedaron, `rutas` las primeras cinco. Es roja si dejó algo y la línea de base (`base`, ruta de
 * la suite → entradas) no la perdona con un número igual o mayor; `pideSalir` si está en la base y ya no deja nada.
 * `noBorrada` es el motivo si la carpeta no se pudo borrar (el veredicto no cambia por eso). `rm` se inyecta.
 */
function juzgarLoQueQueda(dir, ruta, base, { rm = (d) => fs.rmSync(d, { recursive: true, force: true }) } = {}) {
  const rutas = loQueHay(dir);
  const permitidas = base && Number.isInteger(base[ruta]) ? base[ruta] : null;
  let noBorrada = null;
  try { rm(dir); } catch (e) { noBorrada = `${e.code || 'error'}: ${e.message}`; }
  return {
    dejo: rutas.length,
    rutas: rutas.slice(0, 5),
    rojo: rutas.length > 0 && !(permitidas !== null && permitidas >= rutas.length),
    pideSalir: permitidas !== null && rutas.length === 0,
    noBorrada,
  };
}

/** Lo que dejó una suite, en un renglón: cuántas entradas y las primeras rutas (`j` es de `juzgarLoQueQueda`). */
const detalleDeLoQueDejo = (j) => `dejó ${j.dejo} entradas en su carpeta temporal: ${j.rutas.join(', ')}${j.dejo > j.rutas.length ? ' …' : ''}`;
/**
 * Lo mismo como un caso rojo en la salida de la suite. El nombre del caso es fijo y las rutas van en el renglón de abajo:
 * una carpeta de nombre al azar no puede parecer un caso nuevo en cada corrida a quien compara por nombre.
 */
const casoDeLoQueDejo = (j) => `\n❌ deja algo en su carpeta temporal\n     ${detalleDeLoQueDejo(j)}\n`;

/** En Windows no hay grupo de procesos aparte: la suite corre dentro del árbol de quien la lanza, y se dice. null en los demás. */
const avisoDeWindows = (plataforma = process.platform) => (plataforma === 'win32'
  ? 'corrió dentro del árbol de quien lanza: en Windows no hay grupo de procesos aparte' : null);

/**
 * La línea de base de lo que dejan las suites (`scripts/tests/fixtures/leftover-tmp-baseline.json`): `{ suites }`, ruta
 * de la suite (la de suites.json) → entradas que deja hoy. Sin archivo, vacía. Ilegible o con otra forma, vacía y con
 * `problem`: no perdona nada y se dice.
 */
function leerBaseDeLoQueQueda(archivo) {
  let texto;
  try { texto = fs.readFileSync(archivo, 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return { suites: {} };
    return { suites: {}, problem: `no pude leer ${archivo} (${e.code || e.message})` };
  }
  let j;
  try { j = JSON.parse(texto); } catch (e) { return { suites: {}, problem: `${archivo} no es JSON (${e.message})` }; }
  const suites = j && typeof j.suites === 'object' && !Array.isArray(j.suites) ? j.suites : null;
  if (!suites) return { suites: {}, problem: `${archivo} no trae «suites» con la ruta de cada suite y sus entradas` };
  const mala = Object.entries(suites).find(([, n]) => !Number.isInteger(n) || n < 1);
  if (mala) return { suites: {}, problem: `${archivo}: ${mala[0]} no tiene un número entero de entradas` };
  return { suites };
}

module.exports = {
  refuseRealHome, labHouse, pruebaSobreLoReal, estadosDeLaCuenta, adentro, real, fold, casaDeLaCuenta,
  carpetasDelArnes, sinLaMaquina, casaDePrueba, credencialDeClaude,
  MARCAS_DE_LA_SESION, sinMarcasDeLaSesion, sinIdentidadDeLaSesion, entornoDeSuite, carpetaDeSuite, juzgarLoQueQueda,
  leerBaseDeLoQueQueda, detalleDeLoQueDejo, casoDeLoQueDejo, avisoDeWindows,
};

if (require.main === module) {
  const [cmd, nombre] = process.argv.slice(2);
  if (cmd === 'check') refuseRealHome(nombre);
  else {
    process.stderr.write('uso: lab-home.js check <nombre>\n');
    process.exit(2);
  }
}
