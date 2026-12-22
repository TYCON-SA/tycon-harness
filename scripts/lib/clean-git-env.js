'use strict';
/**
 * clean-git-env.js — la única forma de llamar a git (`runGit`, `gitOut`, `gitOrThrow`), y el entorno con que corre: el
 * git de un sandbox no puede terminar escribiendo en el repo de verdad.
 *
 * 🔴 QUÉ EVITA. Un chequeo del pre-commit (como `advisor-liveness-on-change.js`) que arma un fixture con
 * `git init && git add -A && git commit -qm fixture` sin este env escribe SOBRE LA RAMA DEL DEV: deja commits
 * `fixture` en la punta y reemplaza el árbol del repo por el del fixture. Se recupera con `git reset`, pero el
 * trabajo queda a un `git gc` de ser irrecuperable.
 *
 * POR QUÉ. git le exporta a sus hooks `GIT_DIR`, `GIT_INDEX_FILE` y compañía. Cualquier `git` que
 * un hook lance las hereda, y esas variables GANAN sobre el `cwd`: `git init` crea el repo del
 * sandbox, y el `git add` siguiente igual escribe en el índice que dice `GIT_INDEX_FILE`. Por eso
 * no se ve nunca en un checkout normal —ahí `GIT_DIR` vale `.git`, relativo, y con `cwd` en el
 * sandbox apunta al `.git` del sandbox— y sí se ve desde un worktree, donde es absoluto.
 *
 * LA REGLA. Todo comando que un script del arnés corra DENTRO de un sandbox va con este env: el
 * `cwd` tiene que ser la única cosa que decide sobre qué repo se opera.
 *
 * LA SEGUNDA REGLA. Todo git cuyo error el arnés lee por el texto va con el idioma fijo (`idiomaFijo`): git traduce sus
 * mensajes según el idioma de la máquina, y «not a git repository» en castellano es «no es un repositorio git». Que
 * nadie la olvide lo mide scripts/tests/git-language-inventory.js. Las dos se componen:
 * `idiomaFijo(sinGitDelPadre(…))`.
 *
 * Sin dependencias: hay pruebas y laboratorios que lo copian solo a su carpeta.
 */

// `GIT_PREFIX` y `GIT_PROTOCOL` no rompen nada pero tampoco significan nada fuera del repo padre.
const DEL_PADRE = [
  'GIT_DIR', 'GIT_INDEX_FILE', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_PREFIX',
  'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_INDEX_VERSION',
  'GIT_QUARANTINE_PATH', 'GIT_PUSH_CERT_NONCE', 'GIT_EDITOR', 'GIT_REFLOG_ACTION',
];

/** Copia de `base` (por defecto, el entorno propio) sin las variables que git le pasa a sus hooks. */
function sinGitDelPadre(...extras) {
  const env = Object.assign({}, process.env, ...extras.filter(Boolean));
  for (const k of DEL_PADRE) delete env[k];
  return env;
}

// git en inglés, en cualquier máquina: el arnés reconoce sus errores por el texto, y gettext traduce según el
// idioma. Con LC_ALL=C gettext no traduce ni mira LANGUAGE; LANG=C cubre a quien lee LANG solo.
const IDIOMA_DE_GIT = Object.freeze({ LC_ALL: 'C', LANG: 'C' });

/** Copia de `base` (por defecto, el entorno propio) con los extras y el idioma de git fijo, que ningún extra pisa. */
function idiomaFijo(base, ...extras) {
  const env = Object.assign({}, base || process.env, ...extras.filter(Boolean), IDIOMA_DE_GIT);
  delete env.LANGUAGE;
  delete env.LC_MESSAGES;
  return env;
}

/**
 * Copia de `base` con configuración de git por el entorno (`GIT_CONFIG_COUNT` / `GIT_CONFIG_KEY_<n>` /
 * `GIT_CONFIG_VALUE_<n>`, desde git 2.31), en vez de `-c clave=valor` en los argumentos: un secreto en los argumentos lo ve
 * cualquier proceso de la máquina (`ps`, `/proc/<pid>/cmdline`) mientras git corre; en el entorno, sólo el dueño del
 * proceso. Tampoco queda en ningún `.git/config`. Los pares se suman a los que ya traía `base` (un proxy o un certificado
 * del servidor), después de ellos: para una clave de un solo valor, git se queda con el último.
 */
function conConfigDeGit(base, pares) {
  const env = Object.assign({}, base || process.env);
  const previos = Number.parseInt(env.GIT_CONFIG_COUNT, 10);
  const desde = Number.isInteger(previos) && previos > 0 ? previos : 0;
  const lista = Object.entries(pares || {});
  lista.forEach(([k, v], i) => { env[`GIT_CONFIG_KEY_${desde + i}`] = k; env[`GIT_CONFIG_VALUE_${desde + i}`] = String(v); });
  if (lista.length) env.GIT_CONFIG_COUNT = String(desde + lista.length);
  return env;
}

/**
 * Copia de `base` con la carpeta interna de git (`GIT_EXEC_PATH`) que encabeza el PATH movida al final. git se la antepone al PATH de sus
 * ganchos (y de `rebase -x`, `bisect run`, un alias con `!`): un `git` tomado de ahí, o enlazado desde otra carpeta como
 * lo hace el corredor portable, no encuentra sus plantillas, y `git init` crea los repos sin `.git/hooks`. Al final y no
 * afuera: si es el único git de la máquina, sigue estando. Compara sin la barra final, y en Windows sin mayúsculas ni
 * comillas; la variable puede llamarse Path. Sin `GIT_EXEC_PATH`, la copia queda igual.
 */
function gitCoreLast(base, { platform = process.platform } = {}) {
  const env = Object.assign({}, base || process.env);
  const win = platform === 'win32';
  const sep = win ? ';' : ':';
  // esta biblioteca también se copia sola (bancos, instaladores): sin la regla de rutas al lado, compara tal cual
  let pathKey = (x) => x;
  try { ({ pathKey } = require('../../skills/tycon-pipeline/scripts/lib/path-resolver.js')); } catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e; }
  const norm = (d) => { const x = String(d).trim(); return pathKey(win ? x.replace(/^"(.*)"$/, '$1') : x, platform); };
  if (!env.GIT_EXEC_PATH) return env;
  const core = norm(env.GIT_EXEC_PATH);
  for (const k of Object.keys(env).filter((x) => (win ? x.toUpperCase() === 'PATH' : x === 'PATH'))) {
    // sólo la primera, que es la que antepuso git: otra aparición ya estaba en el PATH de la persona y queda donde estaba
    const parts = String(env[k]).split(sep);
    if (parts.length > 1 && parts[0] && norm(parts[0]) === core) env[k] = [...parts.slice(1), parts[0]].join(sep);
  }
  return env;
}

// Un archivo de injertos que no existe: con él, git no lee `.git/info/grafts`. Uno por proceso, en una carpeta que no se
// crea.
const SIN_INJERTOS = require('path').join(require('os').tmpdir(),
  `tycon-sin-injertos-${require('crypto').randomBytes(8).toString('hex')}`, 'grafts');

/**
 * Copia de `base` (por defecto, el entorno propio) con los extras, en la que git lee los objetos de verdad: sin los
 * reemplazos de `git replace` (refs/replace) ni los injertos de `.git/info/grafts`. Con cualquiera de los dos, git muestra
 * otro commit en lugar del de verdad (otro árbol u otros padres), y un freno que mide lo que sale con esa lectura no ve un
 * archivo que el empuje sí manda: el empuje manda los objetos de verdad (T-1775). Ningún extra los vuelve a prender.
 */
function objetosDeVerdad(base, ...extras) {
  return useRealObjects(Object.assign({}, base || process.env, ...extras.filter(Boolean)));
}

/**
 * Lo mismo, pero sobre `env` mismo (por defecto, el entorno de este proceso), y lo devuelve. Lo llaman las entradas de los
 * frenos al arrancar (T-1889): desde ahí, todo git que corra el freno, y todo hilo o proceso hijo que herede el entorno,
 * lee los objetos de verdad, aunque arme su ambiente de git por su cuenta.
 */
function useRealObjects(env = process.env) {
  delete env.GIT_REPLACE_REF_BASE;
  env.GIT_NO_REPLACE_OBJECTS = '1';
  env.GIT_GRAFT_FILE = SIN_INJERTOS;
  return env;
}

// El tope por defecto de Node es 1 MB: con él, un listado de un repo grande vuelve cortado y con error.
const GIT_MAX_BUFFER = 256 * 1024 * 1024;
// Sin tope, un git colgado (un candado, un disco de red, un remoto mudo) deja esperando para siempre a quien lo llamó. Es
// holgado a propósito: corta al que se colgó, no al que tarda.
const GIT_TIMEOUT_MS = 2 * 60 * 1000;

/** Los argumentos, el tope de tiempo y las demás opciones con que las tres funciones de abajo lanzan git. */
function gitCall(dir, args, { env, timeout = GIT_TIMEOUT_MS, killSignal, input, binary = false, maxBuffer = GIT_MAX_BUFFER, ...unknown } = {}) {
  // callada, una opción de spawnSync que acá no vale cambia lo que pasa: con `cwd`, git correría sobre otro repo
  const extra = Object.keys(unknown);
  if (extra.length) throw new TypeError(`git: opción que esta función no conoce: ${extra.join(', ')}`);
  // lo que queda de un plazo puede traer decimales, que Node rechaza, o llegar a 0, que para Node es «sin tope»; lo que no
  // es un número finito vale como no haberlo dado
  const limit = Number.isFinite(timeout) ? Math.max(1, Math.round(timeout)) : GIT_TIMEOUT_MS;
  return [[...(dir ? ['-C', dir] : []), ...args], limit, {
    // sin `encoding`, Node devuelve un Buffer
    encoding: binary ? undefined : 'utf8',
    killSignal,
    env,
    maxBuffer,
  }, input];
}

/**
 * Corre `run(stdin)` con la entrada de git ya lista: 'ignore' sin entrada, o el descriptor de un archivo que la lleva.
 * La entrada no va por un caño: con más de 64 KB, Node a veces no termina de pasarla y git espera el final para
 * siempre (medido en macOS: una o dos llamadas de cada mil). Desde un archivo, git lee hasta el final y sigue.
 * El archivo va en una carpeta propia, que sólo lee el usuario, porque lleva lo que se compara; se borra siempre, también
 * si git se corta por el tope o tira.
 */
function withStdinFile(input, run) {
  if (input === undefined) return run('ignore');
  const fs = require('fs');
  const dir = fs.mkdtempSync(require('path').join(require('os').tmpdir(), 'git-input-'));
  let fd = null;
  try {
    const file = require('path').join(dir, 'stdin');
    fs.writeFileSync(file, input, { mode: 0o600 });
    fd = fs.openSync(file, 'r');
    return run(fd);
  } finally {
    if (fd !== null) { try { fs.closeSync(fd); } catch (_) { /* ya cerrado */ } }
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* es temporal */ }
  }
}

/** Lo que devuelve `spawnSync` para `git <args>`, con el tope y la entrada de `gitCall`. Si la entrada no se pudo
 *  escribir, el mismo resultado que un git que no corrió: `status` null y el error. */
function spawnGit(dir, args, opts) {
  const [argv, timeout, options, input] = gitCall(dir, args, opts);
  try {
    return withStdinFile(input, (stdin) => require('child_process').spawnSync('git', argv, { ...options, stdio: [stdin, 'pipe', 'pipe'], timeout, windowsHide: true }));
  } catch (error) {
    return { status: null, signal: null, stdout: null, stderr: null, error };
  }
}

/**
 * LA forma de llamar a git desde el arnés: corre `git -C <dir> <args>` y no tira cuando git falla o no
 * está. Contesta `{ ok, status, out, raw, err, error, timedOut }`:
 *   · `ok`        git corrió y salió 0;
 *   · `status`    su código de salida, o null si no corrió o lo cortaron;
 *   · `out`       la salida recortada; `raw`, la salida tal cual (`status --porcelain` empieza con un espacio que cuenta);
 *   · `err`       el motivo en texto: el de Node si no corrió o lo cortaron, si no lo que git dijo por stderr;
 *   · `error`     el error de Node (`error.code`: ENOENT, ETIMEDOUT, ENOBUFS), o null;
 *   · `timedOut`  se le agotó el tope.
 *
 * Opciones, todas a la vista en quien llama:
 *   · `env`       sin él, git hereda el entorno del proceso, como en `spawnSync`. En un laboratorio va `sinGitDelPadre()`;
 *                 si se lee el texto del error, `idiomaFijo()`. Las dos se componen;
 *   · `timeout`   en milisegundos; sin él, dos minutos. Siempre hay uno: lo que puede tardar más (un empuje, un clon) pide el suyo;
 *   · `killSignal` la señal con que se lo corta al agotarse; sin ella, la de Node (SIGTERM);
 *   · `input`     lo que va por stdin; sin él, stdin cerrado;
 *   · `binary`    `raw` es un Buffer y `out` queda vacío: para `-z` con nombres que no son UTF-8, o `cat-file --batch`;
 *   · `maxBuffer` si hace falta otro que el de acá.
 * Una opción que no está en esta lista tira un TypeError. Sin `dir`, corre en la carpeta del proceso. No reintenta.
 */
function runGit(dir, args, opts) {
  const r = spawnGit(dir, args, opts);
  const raw = r.stdout || (opts && opts.binary ? Buffer.alloc(0) : '');
  return {
    ok: r.status === 0 && !r.error,
    status: r.status,
    out: typeof raw === 'string' ? raw.trim() : '',
    raw,
    err: r.error ? r.error.message : String(r.stderr || '').trim(),
    error: r.error || null,
    timedOut: Boolean(r.error && r.error.code === 'ETIMEDOUT'),
  };
}

/** La salida recortada de `runGit`, o null si git no salió 0. Para una pregunta en la que el motivo de la falla no importa. */
function gitOut(dir, args, opts) {
  const r = runGit(dir, args, opts);
  return r.ok ? r.out : null;
}

/** La salida tal cual, o tira el error de `execFileSync` (`status`, `stderr`, `code`). Mismas opciones que `runGit`. */
function gitOrThrow(dir, args, opts) {
  const [argv, timeout, options, input] = gitCall(dir, args, opts);
  return withStdinFile(input, (stdin) => require('child_process').execFileSync('git', argv, { ...options, stdio: [stdin, 'pipe', 'pipe'], timeout, windowsHide: true }));
}

/**
 * `runGit` sobre una copia de trabajo que armó quien escribe el comando que se juzga (la que un comando mueve, borra,
 * devuelve de la Papelera o nombra con `-C`): su `.git/config` y sus atributos no los eligió el arnés. Es la forma en que
 * los frenos leen una copia así:
 *   · sin el monitor de archivos de la copia (`core.fsmonitor`), que es un programa;
 *   · sin ningún transporte ni pedido de objetos que falten (un remoto «promisor» corre lo que nombre su configuración);
 *   · sin candados ni escrituras de paso en el índice (`GIT_OPTIONAL_LOCKS=0`);
 *   · con los objetos de verdad y sin las variables de git del proceso padre.
 * Sirve para lo que lee el repo y no el contenido de la copia: `rev-parse`, `ls-tree`, `ls-files` sin `-m`/`-d`,
 * `diff-index --cached --name-only`, `worktree list`, `for-each-ref`, `config --get`, `remote` sin `show`.
 * No sirve, y no se le pide a git sobre una copia así:
 *   · lo que compara la copia con el repo (`status`, `diff` contra la copia, `ls-files -m`, `hash-object` de un
 *     archivo): pasa por los filtros de sus atributos, que también son programas. Se compara a mano contra el commit;
 *   · lo que muestra contenido o firmas (`log`, `show`, `diff` con texto): la copia elige el programa de las firmas, el
 *     diff externo y el que convierte el texto. Si hace falta, con `--no-show-signature --no-ext-diff --no-textconv`;
 *   · lo que habla con un remoto (`remote show`, `ls-remote`, `fetch`).
 * Las opciones son las de `runGit`.
 */
function gitEnCopiaAjena(dir, args, opts = {}) {
  const env = objetosDeVerdad(sinGitDelPadre(opts.env), { GIT_NO_LAZY_FETCH: '1', GIT_OPTIONAL_LOCKS: '0' });
  for (const k of ['GIT_NAMESPACE', 'GIT_EXTERNAL_DIFF']) delete env[k];
  // el permiso de cada transporte por su nombre le gana al general en la configuración de la copia; por la línea de
  // comandos, gana el de acá
  const transportes = ['ext', 'file', 'ssh', 'git', 'http', 'https'].flatMap((p) => ['-c', `protocol.${p}.allow=never`]);
  return runGit(dir, ['-c', 'core.fsmonitor=false', '-c', 'protocol.allow=never', ...transportes, '-c', 'log.showSignature=false', ...args],
    { ...opts, env });
}

module.exports = { sinGitDelPadre, DEL_PADRE, idiomaFijo, IDIOMA_DE_GIT, conConfigDeGit, gitCoreLast, objetosDeVerdad, useRealObjects, spawnGit, runGit, gitOut, gitOrThrow, gitEnCopiaAjena };
