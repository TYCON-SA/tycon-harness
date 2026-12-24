'use strict';
/**
 * ¿El inventario de los controles que trae un commit cuadra con el pre-commit del repo privado?
 *
 * El repo privado tiene su propio pre-commit (y otras copias propias: las de `own` en su `.tycon/internal-forms.json`).
 * De noche, con lo público encima, `run-base-controls.sh check-inventory` compara el inventario
 * (`scripts/ci/controls-from-base.json`) con ese pre-commit. Por eso, un control nuevo del público que el privado no
 * corre sale rojo recién al día siguiente. Esto hace la misma comparación al commitear en el público, en la máquina que
 * declara el clon privado (`paths.maintainers`). La usa `scripts/ci/check-staged-ci-rules.js` (su regla 4).
 *
 * Arma un árbol sin tocar nada de los dos repos: lo que trae el commit (el índice), con las copias propias del privado
 * encima. Las copias salen de su `origin/main` tal como está en el clon, sin traer nada de la red. Después le corre
 * `check-inventory`. Los guiones que sólo tiene el privado no están en ese árbol: el inventario los saltea como saltea
 * un nombre de antes.
 *
 * Avisa, no frena: el privado sólo puede sumar la llamada a un control nuevo cuando el arnés instalado ya lo trae (su
 * arranque frena si falta un guion). Frenar el commit del público dejaría a los dos esperándose.
 *
 * Salvo un corte: la comparación tiene su tope (`TYCON_PRIVATE_INVENTORY_TIMEOUT_MS`, 240 s; en reposo tarda de 20 a 40 s,
 * casi todo en `check-inventory`), y si se pasa o la corta una señal desde afuera sale «cortado». Ahí no se sabe si miró
 * algo, y quien la usa frena: un corte que avisa y deja pasar es un control que no corrió.
 *
 * El tope es de la comparación entera, y cada proceso que lanza (cada git y `check-inventory`) recibe lo que queda de él.
 * `git()` no corre sin tope: un git colgado sobre el clon privado dejaba el commit esperando sin fin.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { spawnGit } = require('./clean-git-env.js');

const INVENTORY = 'scripts/ci/controls-from-base.json';
const FORMS = '.tycon/internal-forms.json';
const DEFAULT_REF = 'origin/main';
const DEFAULT_TIMEOUT_MS = 240000;

/** El tope de la comparación entera, en ms: el de la variable si es un entero positivo; si no, el de siempre. */
function tope(env) {
  const v = Number((env || {}).TYCON_PRIVATE_INVENTORY_TIMEOUT_MS);
  return Number.isInteger(v) && v > 0 ? v : DEFAULT_TIMEOUT_MS;
}
/**
 * La señal que cortó el proceso, o null. En Windows, un bash de Git que cortó una señal no trae `signal`: sale con el
 * número de la señal corrido 8 bits (9 es 2304, 15 es 3840).
 */
function senal(r) {
  if (r.signal) return r.signal;
  const n = process.platform === 'win32' ? r.status / 256 : 0;
  return Number.isInteger(n) && n >= 1 && n <= 64 ? `señal ${n}` : null;
}
/** ¿El proceso terminó por un corte (su tope o una señal), y no por su cuenta? */
function cortado(r) { return !!(senal(r) || (r.error && r.error.code === 'ETIMEDOUT')); }
function errorDeCorte(que, r) {
  return Object.assign(new Error(`${que} cortado (${senal(r) || (r.error && r.error.code)})`), { corte: true });
}

/** ¿El commit toca algo que cambia la comparación? El inventario o el pre-commit del público. */
function toca(rutas, hook = '.githooks/pre-commit-checks') {
  return rutas.some((r) => r === INVENTORY || r === hook);
}

// Dentro de un hook, git exporta a dónde apunta el repo que commitea (GIT_DIR, GIT_INDEX_FILE…). Con ellas, una lectura
// del clon privado leería el público. Las lecturas del privado van sin ellas; las del público usan el índice del commit.
const DEL_REPO = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_PREFIX', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES'];
function sinRepo() {
  const e = { ...process.env };
  for (const k of DEL_REPO) delete e[k];
  return e;
}

/** Un git con tope (`timeout`, en ms, obligatorio): sin él no corre. Pasado el tope, o cortado por una señal, tira un corte. */
/** El nombre del paso de git, sin las opciones `-c clave=valor` de adelante: lo que dice un corte o un error. */
function paso(args) { return args.find((a, i) => a !== '-c' && args[i - 1] !== '-c') || args[0]; }
function git(root, args, timeout, { input, env, ajeno = false } = {}) {
  if (!(Number.isFinite(timeout) && timeout > 0)) throw new Error(`git ${paso(args)} sin tope de tiempo: no lo corro`);
  // String(): una carpeta que no es texto llega a git como palabra y falla; sin `-C`, git contestaría por la carpeta del proceso
  const r = spawnGit(String(root), ['-c', 'core.quotePath=false', ...args], { input, env: { ...(ajeno ? sinRepo() : process.env), ...(env || {}) }, maxBuffer: 256 * 1024 * 1024, timeout });
  if (cortado(r)) throw errorDeCorte(`git ${paso(args)}`, r);
  if (r.error) throw new Error(`git ${paso(args)}: ${r.error.message}`);
  return r;
}
function gitOk(root, args, timeout, opts) {
  const r = git(root, args, timeout, opts);
  if (r.status !== 0) throw new Error(`git ${paso(args)}: ${(r.stderr || '').trim().split('\n')[0]}`);
  return r.stdout.replace(/\n+$/, '');
}

/** El clon privado: el que se pasa, o el que declara la máquina. `{ path }`, `{ none }` o `{ problem }`. */
function clonPrivado(privado, env) {
  if (privado) return { path: path.resolve(privado) };
  let d;
  try { d = require('../setup/harness/tycon-home.js').maintainersClone({ env }); } catch (e) {
    return { problem: `no pude leer lo que declara la máquina (${String((e && e.message) || e).split('\n')[0]})` };
  }
  if (d.problem) return { problem: d.problem };
  if (!d.declared) return { none: true };
  return { path: d.path };
}

/** Las rutas que el privado guarda como propias (`own` es ruta → motivo), de su `<ref>`. `resto()`: el tope que queda. */
function propias(privado, ref, resto) {
  const r = git(privado, ['show', `${ref}:${FORMS}`], resto(), { ajeno: true });
  if (r.status !== 0) return [];
  const own = JSON.parse(r.stdout).own;
  if (!own || typeof own !== 'object' || Array.isArray(own)) throw new Error(`${FORMS} del privado no trae la lista «own»`);
  return Object.keys(own);
}

/** Un commit suelto (no queda en ninguna rama) con el índice del público y las copias propias del privado encima. */
function arbolArmado(repo, privado, ref, rutas, resto) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'private-inventory-'));
  const env = { GIT_INDEX_FILE: path.join(tmp, 'index') };
  try {
    gitOk(repo, ['read-tree', gitOk(repo, ['write-tree'], resto())], resto(), { env });
    for (const p of rutas) {
      const m = /^(\d+) blob [0-9a-f]+\t/.exec(gitOk(privado, ['ls-tree', ref, '--', p], resto(), { ajeno: true }));
      if (!m) continue;
      const contenido = git(privado, ['cat-file', 'blob', `${ref}:${p}`], resto(), { ajeno: true }).stdout;
      const blob = gitOk(repo, ['hash-object', '-w', '--stdin'], resto(), { input: contenido });
      gitOk(repo, ['update-index', '--add', '--cacheinfo', `${m[1]},${blob},${p}`], resto(), { env });
    }
    const tree = gitOk(repo, ['write-tree'], resto(), { env });
    return gitOk(repo, ['-c', 'user.name=inventario', '-c', 'user.email=inventario@ejemplo.test', 'commit-tree', tree, '-m', 'el inventario contra el privado'], resto());
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

/**
 * La comparación. `estado`:
 *   'cuadra' · 'no-cuadra' (`problemas`: lo que dice check-inventory) · 'sin-clon' (la máquina no declara el privado)
 *   · 'no-aplica' (el repo no trae el inventario en el índice: es el privado, o un repo sin controles de la base)
 *   · 'no-pude' (`motivo`).
 * Siempre trae `ref` y, si leyó el clon, `fecha` (la del último commit de esa ref).
 */
function comparar({ repo, privado = null, ref = DEFAULT_REF, env = process.env } = {}) {
  const base = { ref };
  repo = path.resolve(repo);
  // un solo tope para todo, desde el primer proceso: lo que queda de él se le da a cada uno
  const hasta = Date.now() + tope(env);
  const resto = () => Math.max(1, hasta - Date.now());
  const corte = (motivo) => ({ ...base, estado: 'cortado', motivo });
  try {
    if (git(repo, ['cat-file', '-e', `:${INVENTORY}`], resto()).status !== 0) return { ...base, estado: 'no-aplica' };
  } catch (e) { return e && e.corte ? corte(e.message) : { ...base, estado: 'no-pude', motivo: e.message }; }
  const c = clonPrivado(privado, env);
  if (c.none) return { ...base, estado: 'sin-clon' };
  if (c.problem) return { ...base, estado: 'no-pude', motivo: c.problem };
  const guion = path.join(repo, 'scripts', 'ci', 'run-base-controls.sh');
  if (!fs.existsSync(guion)) return { ...base, estado: 'no-pude', motivo: 'este árbol no trae scripts/ci/run-base-controls.sh' };
  let commit; let fecha;
  try {
    if (git(c.path, ['rev-parse', '--verify', '-q', `${ref}^{commit}`], resto(), { ajeno: true }).status !== 0) return { ...base, estado: 'no-pude', motivo: `${ref} no está en el clon privado ${c.path}` };
    fecha = gitOk(c.path, ['log', '-1', '--format=%cs', ref], resto(), { ajeno: true });
    // con su declaración: la copia propia del pre-commit que delega en el gancho público vale sólo si está declarada
    commit = arbolArmado(repo, c.path, ref, [...propias(c.path, ref, resto), FORMS], resto);
  } catch (e) { return e && e.corte ? corte(e.message) : { ...base, estado: 'no-pude', motivo: e.message }; }
  if (Date.now() >= hasta) return corte(`se pasó de su tope (${tope(env)} ms) antes de comparar`);
  const r = spawnSync('bash', [guion, 'check-inventory', '--root', repo, '--ref', commit], { encoding: 'utf8', env: sinRepo(), windowsHide: true, timeout: resto() });
  if (cortado(r)) return { ...corte(senal(r) && !r.error ? `check-inventory cortado por una señal (${senal(r)})` : `check-inventory se pasó de su tope (${tope(env)} ms)`), fecha };
  const salida = `${r.stdout || ''}${r.stderr || ''}`.trim();
  if (r.status === 0) return { ...base, fecha, estado: 'cuadra' };
  if (r.status !== 1) return { ...base, fecha, estado: 'no-pude', motivo: salida.split('\n').pop() || `check-inventory salió ${r.status}` };
  const problemas = salida.split('\n').filter((l) => /^❌/.test(l) && !/el inventario no cuadra \(\d+\)$/.test(l)).map((l) => l.replace(/^❌ base-controls: /, ''));
  return { ...base, fecha, estado: 'no-cuadra', problemas };
}

/** El aviso para la persona, o null si no hay nada que decir. */
function aviso(r) {
  const donde = `${r.ref}${r.fecha ? ` del ${r.fecha}` : ''}`;
  if (r.estado === 'no-cuadra') {
    return [
      `⚠️  el inventario de los controles de este commit no cuadra con el pre-commit del privado (${donde}):`,
      ...r.problemas.map((p) => `   · ${p}`),
      '   Esta noche sale rojo en el privado. Abrí ya el pedido al privado con el mismo cambio en su',
      '   .githooks/pre-commit-checks: entra cuando éste esté en el arnés instalado (antes, su arranque lo frena).',
    ].join('\n');
  }
  if (r.estado === 'cortado') return `⛔ el inventario contra el pre-commit del privado: la comparación quedó cortada (${r.motivo}), así que no sé si miró algo. Volvé a commitear; si se vuelve a cortar con la máquina cargada, subí el tope con TYCON_PRIVATE_INVENTORY_TIMEOUT_MS (en ms).`;
  if (r.estado === 'no-pude') return `⚠️  el inventario contra el pre-commit del privado: no pude mirar (${r.motivo}). Lo mira la revisión de la noche.`;
  return null;
}

module.exports = { INVENTORY, DEFAULT_REF, DEFAULT_TIMEOUT_MS, toca, comparar, aviso };
