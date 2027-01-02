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

/**
 * La casa de la cuenta; `userInfo` se inyecta sólo en proceso (las pruebas). Se pregunta siempre diciendo a quién
 * (`os.userInfo`): con el cambio de casa de las pruebas cargado (skills/tycon-pipeline/scripts/tests/lib/
 * account-home-stub.js), la pregunta sin decirlo da la casa de prueba, y estas preguntas son las redes que frenan a una
 * prueba que escribe la casa real: mirando la de prueba la dejarían pasar.
 */
function casaDeLaCuenta({ userInfo } = {}) {
  return require('./real-home.js').casaDeLaCuenta({ userInfo: userInfo || os.userInfo });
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
 * nombra (guides/constitution.md); la prueba que no debe usarlos los saca. La casa de la cuenta es siempre una propia,
 * donde la persona no está: la que venga de una suite de afuera queda fuera de esta carpeta temporal, y ahí el cambio de
 * casa no la toma. Tira si no se puede armar (la carpeta temporal adentro de la casa de la cuenta, o sin su cuenta de
 * prueba): nunca cae en la casa real.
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
  const out = Object.assign(suiteEnvWithOwnAccount(sinLaMaquina(base, home), tmp), { TYCON_REPOS_ROOT: repos, GIT_CONFIG_GLOBAL: gitconfig, GIT_CONFIG_NOSYSTEM: '1' });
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
    'CLAUDE_CODE_HOST_HONORS_DEFAULT_TO_NO_IN_DIFF', 'CLAUDE_CODE_HOST_SHORT_TEMP_DIRS', 'CLAUDE_CODE_PLUGIN_DIRS', 'CLAUDE_CODE_REMOTE',
    'CLAUDE_CODE_STARTER_READS_FOLDER_SETTINGS', 'CLAUDE_CODE_STARTUP_FAILURE_RESULTS', 'MCP_CONNECTION_NONBLOCKING', 'TYCON_INSTINCT_MINING', 'TYCON_INSTINCT_OBSERVER'].map((nombre) => ({ nombre, de: 'sesion' })),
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
 * En Windows, además, cada Node de la suite carga la pieza que hace que USERPROFILE siga a HOME (`seguirLaCasa`). Y la
 * suite que no trae su casa de la cuenta de prueba recibe una donde la persona no está (`cuentaDeLaSuite`).
 */
function entornoDeSuite(env, dir, { plataforma = process.platform } = {}) {
  const out = { ...env };
  if (plataforma === 'win32') for (const k of Object.keys(out)) if (VARIABLES_TEMPORALES.includes(k.toUpperCase())) delete out[k];
  for (const k of VARIABLES_TEMPORALES) out[k] = dir;
  cuentaDeLaSuite(out, dir);
  delete out.NODE_COMPILE_CACHE;
  out.NODE_DISABLE_COMPILE_CACHE = '1';
  const bin = plataforma === 'darwin' ? mktempDeMac(dir) : null;
  if (bin) out.PATH = [bin, ...String(out.PATH || '').split(':').filter((d) => d && d !== bin)].join(':');
  if (plataforma === 'win32') {
    seguirLaCasa(out, dir);
    // Git para Windows trae `core.autocrlf=true` en la configuración del sistema: con ella, todo archivo que git saca
    // de un repo de juguete llega con CRLF, y una prueba que compara los bytes con los que escribió ve otra cosa. La
    // suite no lee la configuración de git del sistema, como la casa de prueba (`casaDePrueba`); la del repo y la global
    // sí, así que una prueba que pide autocrlf a propósito lo sigue teniendo.
    out.GIT_CONFIG_NOSYSTEM = '1';
  }
  return out;
}

// La casa de la cuenta de una suite, adentro de su carpeta temporal: el cambio de casa sólo la acepta ahí.
const CUENTA_DE_LA_SUITE = '.casa-de-la-cuenta';
/**
 * Si la suite no trae su casa de la cuenta de prueba (`TYCON_TEST_ACCOUNT_HOME`), le suma a `env` una en la carpeta de la
 * suite y la carga del cambio de casa de las pruebas (account-home-stub.js). Sin esto, el registro del modo de trabajo de
 * una prueba que abre una ejecución lee la marca de ausente y escribe en el estado de la cuenta de quien la corre.
 *
 * En esa casa hay una sola cosa: la marca de que la persona no está (owner-away.js). Con los modos de trabajo prendidos,
 * el trabajo que abre la prueba registra solo el predeterminado, sin esperar un click. La prueba que mira qué pasa con la
 * persona presente trae su casa, sin la marca: la que trae la suite no se pisa. Sin el cambio de casa al lado, o sin la
 * regla de rutas (una copia de este archivo sola), no se pide.
 */
function cuentaDeLaSuite(env, dir) {
  if (env.TYCON_TEST_ACCOUNT_HOME) return;
  const stub = path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'tests', 'lib', 'account-home-stub.js');
  const reglaDeRutas = path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'path-resolver.js');
  if (!fs.existsSync(stub) || !fs.existsSync(reglaDeRutas)) return;
  const casa = path.join(dir, CUENTA_DE_LA_SUITE);
  try {
    const estado = require(path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js')).stateDir(casa);
    fs.mkdirSync(estado, { recursive: true });
    fs.writeFileSync(path.join(estado, 'owner-away.json'), JSON.stringify({ setAt: new Date().toISOString(), quien: 'la casa de prueba', frase: 'me voy' }));
  } catch (e) {
    // sin la casa, la suite corre como antes de esta pieza: se dice, para que una suite que mira la casa real no se lea
    // como aislada
    process.stderr.write(`lab-home: no pude armar la casa de la cuenta de la suite en ${casa} (${(e && e.message) || e}): la suite corre sin ella\n`);
    return;
  }
  // adentro de las comillas de NODE_OPTIONS, la barra invertida es un escape: la ruta va con `/`
  const pedido = `--require "${require(reglaDeRutas).slashPath(stub)}"`;
  const previas = String(env.NODE_OPTIONS || '').trim();
  if (!previas.includes(pedido)) env.NODE_OPTIONS = `${previas} ${pedido}`.trim();
  env.TYCON_TEST_ACCOUNT_HOME = casa;
}

/**
 * `entornoDeSuite` para quien arma una casa aparte (`casaDePrueba`, o quien lanza una suite desde afuera): la cuenta es
 * siempre una nueva. La que ya venga en `env` es de otra corrida, no de esta suite. Tira si no quedó armada: esa suite no
 * corre con la cuenta de la máquina. También con una carpeta relativa, que el cambio de casa no acepta y no lo dice.
 */
function suiteEnvWithOwnAccount(env, dir, o) {
  if (!path.isAbsolute(dir)) throw new Error(`la carpeta de la suite no es una ruta entera: ${dir}`);
  const clean = { ...env };
  delete clean.TYCON_TEST_ACCOUNT_HOME;
  const out = entornoDeSuite(clean, dir, o);
  if (!out.TYCON_TEST_ACCOUNT_HOME) throw new Error('no dio la cuenta de prueba');
  return out;
}

// Lo que anota la pieza va al lado de la carpeta de la suite: adentro, la suite saldría roja por dejar algo.
const registroDeCasas = (dir) => `${dir}.home-follow.jsonl`;
/**
 * Le suma a `env` la carga de suite-home-follow.js: en Windows, Node lee la carpeta personal de USERPROFILE, y una prueba
 * que cambia sólo HOME leería y escribiría en la de quien corre. Una casa armada adentro de una suite no la carga dos
 * veces y anota en el registro de afuera, el que el corredor muestra. Sin la pieza al lado, o sin la regla de rutas que
 * ella carga (una copia de este archivo sola), no se pide: con un `--require` que no carga, ningún Node arranca.
 */
function seguirLaCasa(env, dir) {
  const pieza = path.join(__dirname, 'suite-home-follow.js');
  const reglaDeRutas = path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'path-resolver.js');
  if (!fs.existsSync(pieza) || !fs.existsSync(reglaDeRutas)) return;
  // adentro de las comillas de NODE_OPTIONS, la barra invertida es un escape: la ruta va con `/`
  const pedido = `--require "${require(reglaDeRutas).slashPath(pieza)}"`;
  const previas = String(env.NODE_OPTIONS || '').trim();
  if (!previas.includes(pedido)) env.NODE_OPTIONS = `${previas} ${pedido}`.trim();
  env.SUITE_HOME_SEEN = env.HOME || '';
  env.SUITE_PROFILE_SEEN = env.USERPROFILE || '';
  if (!env.SUITE_HOME_LOG) env.SUITE_HOME_LOG = registroDeCasas(dir);
}

/**
 * Los programas de la suite de `dir` que recibieron HOME cambiada sin USERPROFILE, un renglón por programa, o `[]`. Los
 * que nombra dependen de `seguirLaCasa`: ésa es la lista de lo que hay que arreglar en su lugar. Todos empiezan con
 * `HOME-SIN-USERPROFILE`, para sacarlos del registro de la CI con una sola búsqueda.
 */
function casasSeguidas(dir, ruta) {
  let texto;
  try { texto = fs.readFileSync(registroDeCasas(dir), 'utf8'); } catch (e) {
    return e.code === 'ENOENT' ? [] : [`HOME-SIN-USERPROFILE ${ruta} · no pude leer lo anotado (${e.code || e.message})`];
  }
  const programas = new Map();
  for (const renglon of texto.split('\n').filter(Boolean)) {
    let nota;
    // dos programas que anotan a la vez pueden dejar un renglón partido: cuenta como uno sin nombre
    try { nota = JSON.parse(renglon); } catch { nota = { program: '(renglón ilegible)', from: '?', to: '?' }; }
    const visto = programas.get(nota.program);
    if (visto) visto.veces += 1; else programas.set(nota.program, { ...nota, veces: 1 });
  }
  return [...programas.values()].map((n) => `HOME-SIN-USERPROFILE ${ruta} · ${n.program} · ${n.veces} ${n.veces === 1 ? 'vez' : 'veces'} · la primera, de ${n.from} a ${n.to}`);
}

// La marca de los procesos de una suite es su carpeta temporal: la heredan todos los que la suite lanza, también los de
// fondo que se van de su grupo, en TMPDIR, TEMP o TMP. Uno al que la prueba le da su propia carpeta adentro de la de la
// suite también cuenta.
/** ¿El renglón `KEY=valor` dice que el proceso es de la suite de `dir`? */
function esDeLaSuite(renglon, dir) {
  const i = renglon.indexOf('=');
  if (i < 1 || !VARIABLES_TEMPORALES.includes(renglon.slice(0, i))) return false;
  const v = renglon.slice(i + 1);
  return v !== '' && adentro(v, dir);
}

/**
 * Los procesos vivos que lanzó la suite de `dir`: `[{ pid, cmd }]`, o null si en este sistema no se pueden ver. En Linux
 * se lee el ambiente de cada proceso en /proc; en Mac, el que muestra `ps -E` (el de los binarios del sistema, como
 * `sleep` o `/bin/bash`, no se ve; el de `node`, sí). En Windows no hay forma: null. Nunca cuenta al proceso que pregunta.
 * También null si se podían ver y esta vez no se pudo (`ps` prohibido en un entorno aislado): no es una lista vacía.
 * `leer` se inyecta en las pruebas: devuelve `[{ pid, cmd, env: [renglones KEY=valor] }]`, null o `{ problema }`.
 */
async function procesosDeLaSuite(dir, { plataforma = process.platform, leer = null, propio = process.pid } = {}) {
  return losDeLaSuite(leer ? await leer() : await leerProcesos(plataforma), dir, propio).vivos;
}
/** De lo leído, los de la suite de `dir`: `{ vivos, problema }`. `vivos` es null si no se pudieron ver. */
function losDeLaSuite(leido, dir, propio = process.pid) {
  if (!Array.isArray(leido)) return { vivos: null, problema: (leido && leido.problema) || null };
  return { vivos: leido.filter((p) => p.pid !== propio && p.env.some((r) => esDeLaSuite(r, dir))).map(({ pid, cmd }) => ({ pid, cmd })), problema: null };
}

/** Los procesos del usuario con su ambiente, null si este sistema no tiene cómo verlos, o `{ problema }` si falló. */
async function leerProcesos(plataforma) {
  if (plataforma === 'darwin') {
    const { execFile } = require('child_process');
    return new Promise((ok) => {
      const alTerminar = (e, so) => ok(e ? psFallo(e) : deLaSalidaDePs(so));
      // con `ps` prohibido por el sistema (EPERM), Node tira en el acto y no llama a la función
      try { execFile('ps', PS_ARGS, { maxBuffer: PS_MAX, windowsHide: true }, alTerminar); } catch (e) { ok(psFallo(e)); }
    });
  }
  return leerProcesosSync(plataforma);
}
const PS_ARGS = ['-Eww', '-x', '-o', 'pid=,command='];
const PS_MAX = 256 * 1024 * 1024;
/** Por qué no se pudo leer `ps`: el código del sistema (EPERM, ENOENT) o con qué salió. */
function psFallo(e) {
  if (typeof e.code === 'string') return { problema: `ps: ${e.code}` };
  return { problema: `ps salió ${e.code ?? e.status ?? e.signal}` };
}
/**
 * Lo único que se guarda de un proceso, que va al registro y al resumen de la corrida: el nombre del programa y el del guion
 * que corre, sin sus carpetas. Nunca sus argumentos ni su ambiente, que pueden traer una clave. El guion es el primer
 * archivo de código antes de la primera palabra con forma `KEY=valor`: en Mac, desde ahí puede ser el ambiente. Se parte
 * siempre por espacios: un programa que reescribe su título (npm) deja su línea entera en una sola pieza, con argumentos.
 */
const GUION = /[^/\\\s=]+\.(?:[cm]?[jt]s|sh|py|ps1)$/;
function programaYGuion(linea) {
  const palabras = String(linea).split('\0').join(' ').split(/\s+/).filter(Boolean);
  const corte = palabras.findIndex((p) => p.includes('='));
  const [programa, ...resto] = corte < 0 ? palabras : palabras.slice(0, corte);
  const guion = resto.map((p) => GUION.exec(p)).find(Boolean);
  return [programa ? path.basename(programa) : '?', ...(guion ? [guion[0]] : [])].join(' ');
}
// `ps -E` pega el ambiente después del comando, separado por espacios: cada palabra es un renglón posible
const deLaSalidaDePs = (texto) => texto.split('\n').map((l) => /^\s*(\d+)\s+(.*)$/.exec(l)).filter(Boolean)
  .map((m) => ({ pid: Number(m[1]), cmd: programaYGuion(m[2]), env: m[2].split(/\s+/) }));
/** Lo mismo, sin esperar: para el corredor que lanza sus suites con spawnSync. */
function leerProcesosSync(plataforma) {
  if (plataforma === 'darwin') {
    try { return deLaSalidaDePs(require('child_process').execFileSync('ps', PS_ARGS, { encoding: 'utf8', maxBuffer: PS_MAX, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })); } catch (e) { return psFallo(e); }
  }
  if (plataforma === 'linux') {
    let pids;
    try { pids = fs.readdirSync('/proc').filter((d) => /^\d+$/.test(d)); } catch (e) { return { problema: `/proc: ${e.code || e.message}` }; }
    const out = [];
    for (const d of pids) {
      let env;
      try { env = fs.readFileSync(`/proc/${d}/environ`, 'utf8').split('\0'); } catch { continue; } // de otro usuario, o ya terminó
      let cmd = '';
      try { cmd = programaYGuion(fs.readFileSync(`/proc/${d}/cmdline`, 'utf8')); } catch { /* terminó recién */ }
      out.push({ pid: Number(d), cmd, env });
    }
    return out;
  }
  return null;
}

/**
 * Espera a que terminen los procesos que lanzó la suite de `dir` antes de medir lo que dejó. Sin esto el resultado
 * dependía de la carga de la máquina: un proceso de fondo de la suite (el que escribe un comentario, una lectura de
 * fondo) borraba o escribía lo suyo antes o después de la medida según cuánto tardara. Con la espera, la medida es
 * siempre la de después de que todos terminaron. Pasado `tope` ms se cortan los que quedan (SIGKILL, sólo los que
 * todavía llevan la marca de esta suite) y se mide igual: `{ visto, esperados, ms, cortados }`. `visto` es false si el
 * sistema no deja ver los procesos: no se espera ni se corta nada. Si los tenía que ver y no pudo, también en el medio de
 * la espera, `problema` dice por qué: los que esperaba pueden seguir vivos. `leer`, `dormir` y `matar` se inyectan en las
 * pruebas.
 */
async function esperarALaSuite(dir, { tope = 10000, paso = 150, plataforma = process.platform, leer = null,
  dormir = (ms) => new Promise((ok) => setTimeout(ok, ms)), matar = (pid) => process.kill(pid, 'SIGKILL'), ahora = Date.now } = {}) {
  const listar = async () => losDeLaSuite(leer ? await leer() : await leerProcesos(plataforma), dir);
  const t0 = ahora();
  let { vivos, problema } = await listar();
  if (vivos === null) return sinVerlos(problema);
  const esperados = new Map(vivos.map((p) => [p.pid, p]));
  while (vivos.length && ahora() - t0 < tope) {
    await dormir(paso);
    ({ vivos, problema } = await listar());
    if (vivos === null) return sinVerlos(problema, [...esperados.values()], ahora() - t0);
    for (const p of vivos) if (!esperados.has(p.pid)) esperados.set(p.pid, p);
  }
  const cortados = [];
  for (const p of vivos) {
    try { matar(p.pid); cortados.push(p); } catch { /* terminó entre la lectura y el corte */ }
  }
  // lo cortado suelta sus archivos al morir: se le da un momento antes de medir
  if (cortados.length) await dormir(paso);
  return { visto: true, esperados: [...esperados.values()], ms: ahora() - t0, cortados };
}

/** El resultado de una espera que no pudo ver los procesos. Sin saber cuáles siguen vivos, no se corta ninguno. */
function sinVerlos(problema, esperados = [], ms = 0) {
  return { visto: false, esperados, ms, cortados: [], ...(problema ? { problema } : {}) };
}

/**
 * `esperarALaSuite` sin esperar con promesas, para el corredor que lanza sus suites con spawnSync: la misma espera, el
 * mismo tope y el mismo corte. `leer` devuelve la lista sin promesa; `dormir` duerme sin soltar el proceso.
 */
function esperarALaSuiteSync(dir, { tope = 10000, paso = 150, plataforma = process.platform, leer = null,
  dormir = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms), matar = (pid) => process.kill(pid, 'SIGKILL'), ahora = Date.now } = {}) {
  const listar = () => losDeLaSuite(leer ? leer() : leerProcesosSync(plataforma), dir);
  const t0 = ahora();
  let { vivos, problema } = listar();
  if (vivos === null) return sinVerlos(problema);
  const esperados = new Map(vivos.map((p) => [p.pid, p]));
  while (vivos.length && ahora() - t0 < tope) {
    dormir(paso);
    ({ vivos, problema } = listar());
    if (vivos === null) return sinVerlos(problema, [...esperados.values()], ahora() - t0);
    for (const p of vivos) if (!esperados.has(p.pid)) esperados.set(p.pid, p);
  }
  const cortados = [];
  for (const p of vivos) {
    try { matar(p.pid); cortados.push(p); } catch { /* terminó entre la lectura y el corte */ }
  }
  if (cortados.length) dormir(paso);
  return { visto: true, esperados: [...esperados.values()], ms: ahora() - t0, cortados };
}

/**
 * El tope de la espera, en ms: la clave `suites.background_wait_ms` de TYCON_WAIT_TIMES (wait-times.js), o 10 s. Sin
 * wait-times.js al lado (una copia de esta pieza en un árbol de juguete), también 10 s: la espera no tumba al corredor.
 */
function topeDeEspera(env = process.env) {
  let WT;
  try { WT = require('./wait-times.js'); } catch (e) {
    if (e && e.code === 'MODULE_NOT_FOUND') return 10000;
    throw e;
  }
  return WT.waitTime('suites.background_wait_ms', 10000, { env });
}

let sinVerDicho = false; // en la corrida: el sistema que no deja lanzar `ps` lo niega en cada suite, y se dice una vez
/**
 * Lo que se esperó, en un renglón para la salida del corredor, o null si no hubo nada que esperar. Si no se pudieron mirar
 * los procesos, lo dice en la primera suite de la corrida; si dejó de poder en el medio de una espera, en cada una.
 */
function detalleDeLaEspera(e, ruta) {
  if (e && e.problema && !e.esperados.length) {
    if (sinVerDicho) return null;
    sinVerDicho = true;
    return `⚠️  no pude mirar los procesos (${e.problema}): no sé si las suites de esta ejecución dejan alguno vivo, y no esperé ni corté ninguno (lo digo una sola vez, en ${ruta})`;
  }
  if (!e || !e.esperados.length) return null;
  const cuales = e.esperados.slice(0, 3).map((p) => p.cmd || `pid ${p.pid}`).join(' · ');
  if (e.problema) return `⚠️  ${ruta}: esperaba ${e.esperados.length} proceso(s) de fondo de la suite y no pude volver a mirarlos (${e.problema}): no sé si terminaron, y no corté ninguno (${cuales})`;
  if (e.cortados.length) return `⚠️  ${ruta}: ${e.cortados.length} proceso(s) de fondo de la suite seguían vivos ${Math.round(e.ms / 1000)} s después de terminar: los corté antes de medir su carpeta temporal (${cuales})`;
  return `   ${ruta}: esperé ${e.esperados.length} proceso(s) de fondo de la suite (${e.ms} ms) antes de medir su carpeta temporal (${cuales})`;
}

/**
 * Una carpeta temporal nueva para una suite, adentro de `raiz` (la del corredor): `{ dir }`, o `{ problem }` si no se
 * pudo crear. Sin carpeta, la suite no corre (no se le da la de la máquina). `mkdtemp` se inyecta en las pruebas.
 * Del nombre quedan las primeras letras: la temporal de una Mac ya es larga, y con una ruta de más de 100 caracteres
 * una suite que mira un mensaje que se corta a un largo fijo sale roja sin motivo.
 */
function carpetaDeSuite(raiz, nombre, { mkdtemp = fs.mkdtempSync } = {}) {
  try { return { dir: mkdtemp(path.join(raiz, `${String(nombre).replace(/[^\w.-]+/g, '-').slice(0, 6)}-`)) }; } catch (e) {
    return { problem: `no pude crear su carpeta temporal en ${raiz} (${e.code || e.message})` };
  }
}

/**
 * Lo que hay en el primer nivel de `dir` (archivos, carpetas y enlaces), por nombre. Una carpeta cuenta como una entrada,
 * tenga lo que tenga adentro: lo de adentro cambia solo entre dos corridas iguales (las carpetas de objetos de git salen
 * de la huella de cada commit) y no dice si la suite olvidó algo más. La que no se puede listar cuenta como una: no se
 * sabe qué hay, y eso no es estar limpia. La que no existe, no cuenta.
 */
function loQueHay(dir) {
  // la casa de la cuenta que le arma el entorno (`cuentaDeLaSuite`) no es algo que dejó la suite
  try { return fs.readdirSync(dir).filter((n) => n !== CUENTA_DE_LA_SUITE).sort(); } catch (e) {
    return e.code === 'ENOENT' ? [] : [`. (no se pudo listar: ${e.code || e.message})`];
  }
}

/**
 * Juzga lo que dejó una suite en su carpeta temporal y la borra: `{ dejo, rutas, rojo, pideSalir, noBorrada }`. `dejo`
 * es cuántas entradas quedaron en el primer nivel, `rutas` las primeras cinco. Es roja si dejó algo y la línea de base
 * (`base`, ruta de la suite → entradas) no la perdona con un número igual o mayor; `pideSalir` si está en la base y ya no
 * deja nada.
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
const casoDeLoQueDejo = (j) => `\n❌ deja algo en su carpeta temporal\n     ${detalleDeLoQueDejo(j)}\n     La suite tiene que borrarlo al terminar. Si ya lo dejaba antes, se anota en «suites» de scripts/tests/fixtures/leftover-tmp-baseline.json, un renglón con su ruta de suites.json y ese número: "<ruta>": <número>\n`;

/** En Windows no hay grupo de procesos aparte: la suite corre dentro del árbol de quien la lanza, y se dice. null en los demás. */
const avisoDeWindows = (plataforma = process.platform) => (plataforma === 'win32'
  ? 'corrió dentro del árbol de quien lanza: en Windows no hay grupo de procesos aparte' : null);

/**
 * La línea de base de lo que dejan las suites (`scripts/tests/fixtures/leftover-tmp-baseline.json`): `{ suites }`, ruta
 * de la suite (la de suites.json) → entradas del primer nivel que deja hoy. Sin archivo, vacía. Ilegible o con otra forma,
 * vacía y con `problem`: no perdona nada y se dice.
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
  MARCAS_DE_LA_SESION, sinMarcasDeLaSesion, sinIdentidadDeLaSesion, entornoDeSuite, suiteEnvWithOwnAccount, CUENTA_DE_LA_SUITE, casasSeguidas, carpetaDeSuite, juzgarLoQueQueda,
  leerBaseDeLoQueQueda, detalleDeLoQueDejo, casoDeLoQueDejo, avisoDeWindows,
  programaYGuion, procesosDeLaSuite, esperarALaSuite, esperarALaSuiteSync, detalleDeLaEspera, topeDeEspera,
};

if (require.main === module) {
  const [cmd, nombre] = process.argv.slice(2);
  if (cmd === 'check') refuseRealHome(nombre);
  else {
    process.stderr.write('uso: lab-home.js check <nombre>\n');
    process.exit(2);
  }
}
