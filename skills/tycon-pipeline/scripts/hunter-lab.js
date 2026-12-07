#!/usr/bin/env node
'use strict';
// el piso de Node: con uno viejo, este guion se vuelve a lanzar con el Node del arnés o lo dice en una línea
if (require.main === module) { try { require('./lib/node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
/**
 * hunter-lab.js — el laboratorio de los cazadores del pase adversarial: un repo de prueba propio, sus commits y sus
 * pruebas, sin chocar con los frenos de la sesión.
 *
 * POR QUÉ EXISTE. Un cazador que necesita un repo con historia lo armaba a mano: `L=$(mktemp -d /tmp/probe.XXXXXX)`,
 * `git init`, `git add`, `git commit`. Los frenos de la sesión no pueden saber adónde va un `git commit` con una variable
 * que sale de `$(…)`, y lo toman como un commit sobre el repo de la sesión: el freno del commit, el del camino corto y el
 * de las otras sesiones lo frenaban, y la lente quedaba sin medir. Repetir el pase entero por eso cuesta lo mismo que
 * el pase. Y un cazador que filtra la salida de sus pruebas (`| tail`, `| grep`) pierde la línea del conteo: no sabe
 * cuántas corrieron y su lente queda sin medir aunque las pruebas hayan corrido.
 *
 * QUÉ HACE. Tres comandos, y ninguno toca otra carpeta que la del laboratorio:
 *   new [--from <carpeta>] [--repo <repo> --rev <commit>] [--deps <repo>]
 *       arma <temporal>/tycon-lab.XXXXXX con `repo/` (un repo de git con un commit «base»: lo de la carpeta, o el árbol
 *       de ese commit de ese repo), `casa/` (la casa de prueba) y la marca del laboratorio. Con `--deps`, `repo/node_modules`
 *       apunta a las dependencias instaladas de ese repo (no se copian, y git no las ve). Imprime un JSON con las tres
 *       rutas.
 *   commit <laboratorio> -m <mensaje>
 *       `add -A` y commit en `repo/`, sin ganchos y con una identidad de laboratorio. Imprime el hash.
 *   test <laboratorio> --out <carpeta de la prueba> [--cwd <subcarpeta>] [--timeout-s N] -- <comando…>
 *       corre el comando en `repo/` (o en la subcarpeta) con la casa de prueba, guarda la salida entera en
 *       <out>/salida-de-las-pruebas.txt y el conteo en <out>/conteo-de-las-pruebas.json. El conteo sale de la salida
 *       entera (lib/zero-tests.js), no de lo que la sesión deja ver. La última línea lo repite. Sale con el código del
 *       comando, con 1 si salió 0 sin correr ninguna prueba, y con 124 si pasó su tope (antes que el de la herramienta,
 *       para que la salida quede guardada).
 *
 * POR QUÉ NO ES UN HUECO. Sólo opera sobre un laboratorio que armó él: una carpeta `tycon-lab.*` hija directa de la
 * carpeta temporal, con su marca, cuyo `repo/` es la raíz de su propio git y no tiene remotos. Un repo de verdad, una
 * carpeta cualquiera o un laboratorio con un remoto agregado se rechazan con salida 2. No empuja, no lee la casa real y
 * no escribe fuera del laboratorio salvo en `--out`, que es la carpeta de la prueba.
 *
 * Windows: la carpeta temporal es la del sistema (`os.tmpdir()`), las rutas que imprime van con `/` (las entienden el bash
 * de Git y Node), y acepta las formas de Git Bash (`/c/Users/…`, `/tmp/…`).
 *
 * Salida: 0 bien · 1 las pruebas fallaron o no corrió ninguna · 2 uso, o no es un laboratorio · 124 pasó el tope.
 * Guía: skills/tycon-pipeline/steps/step-08-adversarial-pass.md §«El laboratorio de los cazadores».
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const MARCA = '.tycon-lab.json';
const PREFIJO = 'tycon-lab.';
const NOMBRE = /^tycon-lab\.[A-Za-z0-9_-]+$/;
const SALIDA = 'salida-de-las-pruebas.txt';
const CONTEO = 'conteo-de-las-pruebas.json';
// el tope de la herramienta de consola es 120 s: el de acá corta antes, para que la salida quede guardada
const TOPE_S = 100;

const unaLinea = (s) => String(s || '').split('\n').map((l) => l.trim()).filter(Boolean)[0] || '';

/** La carpeta donde viven los laboratorios: /tmp donde existe (la base fija del pase), si no la temporal del sistema. */
function raizDeLaboratorios({ platform = process.platform, tmpdir = os.tmpdir() } = {}) {
  if (platform !== 'win32' && fs.existsSync('/tmp')) return '/tmp';
  return tmpdir;
}

/** Una ruta como la escribe el bash de Git en Windows (`/c/x`, `/tmp/x`), como la entiende Node. Igual en los demás. */
function rutaNativa(p, { platform = process.platform, tmpdir = os.tmpdir() } = {}) {
  const s = String(p || '');
  if (platform !== 'win32') return s;
  const unidad = /^\/([A-Za-z])(\/.*)?$/.exec(s);
  if (unidad) return path.win32.join(`${unidad[1].toUpperCase()}:\\`, ...(unidad[2] || '').split('/').filter(Boolean));
  const tmp = /^\/tmp(\/.*)?$/.exec(s);
  if (tmp) return path.win32.join(tmpdir, ...(tmp[1] || '').split('/').filter(Boolean));
  return s;
}

/** La ruta para imprimir: con `/`, así la leen igual el bash de Git y Node. */
const conBarras = (p) => String(p).replace(/\\/g, '/');

const real = (p) => { try { return fs.realpathSync.native(p); } catch (_) { return null; } };
const mismaRuta = (a, b, platform = process.platform) => (platform === 'win32' || platform === 'darwin'
  ? String(a).toLowerCase() === String(b).toLowerCase() : a === b);

function git(args, opts = {}) {
  const r = spawnSync('git', args, { windowsHide: true, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });
  return { ok: !r.error && r.status === 0, out: String(r.stdout || '').trim(), err: unaLinea(r.stderr) || (r.error && r.error.message) || `salió ${r.status}` };
}

// el git del laboratorio: sin ganchos (los de la persona no son del laboratorio), sin firma y con una identidad propia
function gitDelLaboratorio(lab, args, opts = {}) {
  const sinGanchos = path.join(lab.dir, 'sin-ganchos');
  try { fs.mkdirSync(sinGanchos, { recursive: true }); } catch (_) { /* git lo dirá */ }
  return git(['-c', `core.hooksPath=${sinGanchos}`, '-c', 'commit.gpgsign=false', '-c', 'user.name=laboratorio',
    '-c', 'user.email=laboratorio@tycon-lab.invalid', '-c', 'core.autocrlf=false', '-C', lab.repo, ...args], opts);
}

/**
 * El laboratorio que nombra `p` (su carpeta o cualquier ruta adentro): `{ dir, repo, casa }` o `{ error }`. Sólo uno
 * armado por `new`: hijo directo de la raíz de laboratorios, con su marca, con `repo/` como raíz de su propio git y sin
 * remotos.
 */
function laboratorio(p, ctx = {}) {
  const platform = ctx.platform || process.platform;
  if (!p) return { error: 'falta el laboratorio (la carpeta que imprimió `new`)' };
  const raiz = real(ctx.root || raizDeLaboratorios(ctx));
  if (!raiz) return { error: 'no encuentro la carpeta temporal donde viven los laboratorios' };
  let actual = real(path.resolve(rutaNativa(p, ctx)));
  if (!actual) return { error: `${p} no existe` };
  // se sube hasta la carpeta hija de la raíz: ésa es el laboratorio
  for (;;) {
    const padre = path.dirname(actual);
    if (mismaRuta(padre, raiz, platform)) break;
    if (padre === actual) return { error: `${p} no está en un laboratorio (${conBarras(raiz)}/${PREFIJO}…)` };
    actual = padre;
  }
  if (!NOMBRE.test(path.basename(actual))) return { error: `${p} no está en un laboratorio (${conBarras(raiz)}/${PREFIJO}…)` };
  let marca;
  try { marca = JSON.parse(fs.readFileSync(path.join(actual, MARCA), 'utf8')); } catch (_) { return { error: `${conBarras(actual)} no tiene la marca de un laboratorio: no lo armó hunter-lab.js new` }; }
  if (!marca || marca.lab !== path.basename(actual)) return { error: `la marca de ${conBarras(actual)} no es la suya` };
  const repo = path.join(actual, 'repo');
  const top = git(['-C', repo, 'rev-parse', '--show-toplevel']);
  if (!top.ok || !real(rutaNativa(top.out, ctx)) || !mismaRuta(real(rutaNativa(top.out, ctx)), real(repo), platform)) {
    return { error: `${conBarras(repo)} no es la raíz de su propio repo` };
  }
  const remotos = git(['-C', repo, 'remote']);
  if (!remotos.ok) return { error: `no pude leer los remotos de ${conBarras(repo)}: ${remotos.err}` };
  if (remotos.out) return { error: `${conBarras(repo)} tiene un remoto (${remotos.out.split('\n')[0]}): un laboratorio no empuja` };
  return { dir: actual, repo, casa: path.join(actual, 'casa') };
}

// deja escribible lo copiado de una copia congelada (que es de sólo lectura)
function escribible(dir) {
  const ir = (p) => {
    const st = fs.lstatSync(p);
    if (st.isSymbolicLink()) return;
    if (st.isDirectory()) { fs.chmodSync(p, 0o755); for (const e of fs.readdirSync(p)) ir(path.join(p, e)); return; }
    fs.chmodSync(p, st.mode & 0o111 ? 0o755 : 0o644);
  };
  ir(dir);
}

/** `new`: `{ lab, repo, casa }` con rutas nativas, o `{ error }`. */
function nuevo({ from = null, repo = null, rev = null, deps = null } = {}, ctx = {}) {
  if (rev && !repo) return { error: '--rev va con --repo' };
  if (repo && !rev) return { error: '--repo va con --rev (el commit cuyo árbol arma el laboratorio)' };
  if (from && repo) return { error: 'o --from o --repo/--rev, no los dos' };
  const origen = from ? real(path.resolve(rutaNativa(from, ctx))) : null;
  if (from && (!origen || !fs.statSync(origen).isDirectory())) return { error: `${from} no es una carpeta` };
  const delRepo = repo ? real(path.resolve(rutaNativa(repo, ctx))) : null;
  if (repo && !delRepo) return { error: `${repo} no existe` };
  const conDeps = deps ? real(path.resolve(rutaNativa(deps, ctx))) : null;
  if (deps && !(conDeps && fs.existsSync(path.join(conDeps, 'node_modules')))) return { error: `${deps} no tiene node_modules` };
  const raiz = ctx.root || raizDeLaboratorios(ctx);
  let dir;
  try { dir = fs.mkdtempSync(path.join(raiz, PREFIJO)); } catch (e) { return { error: `no pude armar el laboratorio en ${raiz}: ${e.message}` }; }
  const lab = { dir, repo: path.join(dir, 'repo'), casa: path.join(dir, 'casa') };
  fs.mkdirSync(lab.repo); fs.mkdirSync(lab.casa);
  fs.writeFileSync(path.join(dir, MARCA), JSON.stringify({ lab: path.basename(dir), at: new Date().toISOString(), from: origen, repo: delRepo, rev }, null, 2) + '\n');
  const ini = git(['init', '-q', lab.repo]);
  if (!ini.ok) return { error: `git init: ${ini.err}` };
  if (origen) {
    try {
      fs.cpSync(origen, lab.repo, { recursive: true, filter: (s) => !['.git', 'node_modules'].includes(path.basename(s)) || s === origen });
      escribible(lab.repo);
    } catch (e) { return { error: `no pude copiar ${from}: ${e.message}` }; }
  }
  if (delRepo) {
    // el árbol del commit, con un índice aparte dentro del laboratorio: el repo de origen sólo se lee
    const env = { ...process.env, GIT_INDEX_FILE: path.join(dir, 'indice-de-origen') };
    const largas = (ctx.platform || process.platform) === 'win32' ? ['-c', 'core.longpaths=true'] : [];
    const rt = git([...largas, '-C', delRepo, 'read-tree', `${rev}^{tree}`], { env });
    if (!rt.ok) return { error: `no pude leer ${rev} en ${repo}: ${rt.err}` };
    const co = git([...largas, '-C', delRepo, `--work-tree=${lab.repo}`, 'checkout-index', '-a', '-f'], { env });
    try { fs.unlinkSync(env.GIT_INDEX_FILE); } catch (_) { /* no llegó a existir */ }
    if (!co.ok) return { error: `no pude volcar ${rev} de ${repo}: ${co.err}` };
  }
  if (conDeps) {
    try {
      fs.symlinkSync(path.join(conDeps, 'node_modules'), path.join(lab.repo, 'node_modules'), 'junction');
      fs.appendFileSync(path.join(lab.repo, '.git', 'info', 'exclude'), '\nnode_modules\n');
    } catch (e) { return { error: `no pude enlazar las dependencias de ${deps}: ${e.message}` }; }
  }
  const visto = laboratorio(dir, ctx);
  if (visto.error) return visto;
  const add = gitDelLaboratorio(visto, ['add', '-A']);
  if (!add.ok) return { error: `git add: ${add.err}` };
  const c = gitDelLaboratorio(visto, ['commit', '-q', '--allow-empty', '-m', 'base']);
  if (!c.ok) return { error: `git commit: ${c.err}` };
  return { lab: dir, repo: lab.repo, casa: lab.casa };
}

/** `commit`: `{ commit }` o `{ error }`. */
function commitear(p, mensaje, ctx = {}) {
  if (!mensaje) return { error: 'falta el mensaje (-m)' };
  const lab = laboratorio(p, ctx);
  if (lab.error) return lab;
  const add = gitDelLaboratorio(lab, ['add', '-A']);
  if (!add.ok) return { error: `git add: ${add.err}` };
  const c = gitDelLaboratorio(lab, ['commit', '-q', '--allow-empty', '-m', mensaje]);
  if (!c.ok) return { error: `git commit: ${c.err}` };
  const h = git(['-C', lab.repo, 'rev-parse', 'HEAD']);
  return h.ok ? { commit: h.out } : { error: `git rev-parse: ${h.err}` };
}

/**
 * `test`: corre el comando en el laboratorio y guarda la evidencia. `{ codigo, pruebas, salida, conteo, cortado }` o
 * `{ error }`. `pruebas`: las que corrieron según la salida entera, `0` si ninguna, `null` si no se puede saber.
 */
function probar(p, { out, cwd = null, timeoutS = TOPE_S, comando = [] } = {}, ctx = {}) {
  if (!comando.length) return { error: 'falta el comando de pruebas, después de --' };
  if (!out) return { error: 'falta --out <carpeta de la prueba>: ahí queda la salida entera y el conteo' };
  const lab = laboratorio(p, ctx);
  if (lab.error) return lab;
  const donde = cwd ? path.resolve(lab.repo, rutaNativa(cwd, ctx)) : lab.repo;
  const dentro = path.relative(lab.dir, donde);
  if (dentro.startsWith('..') || path.isAbsolute(dentro)) return { error: `--cwd ${cwd} queda fuera del laboratorio` };
  const carpeta = path.resolve(rutaNativa(out, ctx));
  try { fs.mkdirSync(carpeta, { recursive: true }); } catch (e) { return { error: `no pude crear ${out}: ${e.message}` }; }
  const platform = ctx.platform || process.platform;
  const enWindows = platform === 'win32';
  // en Windows `npm`, `npx` o `yarn` son `.cmd` y sólo corren por la consola: ahí va con su shell, cada palabra citada
  const citarWin = (w) => (/[\s"&|<>^]/.test(w) ? `"${String(w).replace(/"/g, '""')}"` : w);
  const env = { ...process.env, HOME: lab.casa, USERPROFILE: lab.casa, TYCON_HOME: '' };
  // las pruebas del laboratorio son una corrida propia: heredada de un `node --test` de afuera, esta variable hace que
  // node escriba su resumen en otro formato, sin la línea del conteo
  delete env.NODE_TEST_CONTEXT;
  const desde = Date.now();
  const r = spawnSync(enWindows ? citarWin(comando[0]) : comando[0], enWindows ? comando.slice(1).map(citarWin) : comando.slice(1), {
    cwd: donde, env, windowsHide: true, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, shell: enWindows,
    timeout: Math.max(1, Number(timeoutS) || TOPE_S) * 1000, killSignal: 'SIGKILL',
  });
  const cortado = !!(r.error && r.error.code === 'ETIMEDOUT');
  const salida = `${r.stdout || ''}${r.stderr || ''}${r.error && !cortado ? `\n${r.error.message}` : ''}`;
  const codigo = cortado ? 124 : (r.error ? 127 : (r.status === null ? 1 : r.status));
  const { cuantasPruebas } = require('./lib/zero-tests.js');
  const pruebas = cuantasPruebas(salida, comando.join(' '));
  const conteo = {
    comando: comando.join(' '), carpeta: conBarras(path.relative(lab.dir, donde) || '.'), codigo, pruebas, cortado,
    duracion_ms: Date.now() - desde, at: new Date().toISOString(),
  };
  try {
    fs.writeFileSync(path.join(carpeta, SALIDA), salida);
    fs.writeFileSync(path.join(carpeta, CONTEO), JSON.stringify(conteo, null, 2) + '\n');
  } catch (e) { return { error: `no pude guardar la evidencia en ${out}: ${e.message}` }; }
  return { ...conteo, salida, archivoConteo: path.join(carpeta, CONTEO), archivoSalida: path.join(carpeta, SALIDA) };
}

/** El conteo que dejó `test` en una carpeta de prueba: `{ pruebas, codigo, cortado, comando }` o null si no hay. */
function conteoGuardado(carpeta) {
  try {
    const c = JSON.parse(fs.readFileSync(path.join(carpeta, CONTEO), 'utf8'));
    if (!c || typeof c !== 'object') return null;
    return { pruebas: Number.isInteger(c.pruebas) ? c.pruebas : null, codigo: c.codigo, cortado: !!c.cortado, comando: String(c.comando || '') };
  } catch (_) { return null; }
}

function uso() {
  return [
    'uso: hunter-lab.js new [--from <carpeta>] [--repo <repo> --rev <commit>] [--deps <repo>]',
    '     hunter-lab.js commit <laboratorio> -m <mensaje>',
    '     hunter-lab.js test <laboratorio> --out <carpeta de la prueba> [--cwd <subcarpeta>] [--timeout-s N] -- <comando…>',
  ].join('\n');
}

function main(argv) {
  const sub = argv[0];
  const fin = argv.indexOf('--');
  const opciones = fin >= 0 ? argv.slice(1, fin) : argv.slice(1);
  const valor = (k) => { const i = opciones.indexOf(k); return i >= 0 ? opciones[i + 1] : null; };
  const falla = (m) => { process.stderr.write(`hunter-lab: ${m}\n`); return 2; };
  if (sub === 'new') {
    const r = nuevo({ from: valor('--from'), repo: valor('--repo'), rev: valor('--rev'), deps: valor('--deps') });
    if (r.error) return falla(r.error);
    process.stdout.write(JSON.stringify({ lab: conBarras(r.lab), repo: conBarras(r.repo), casa: conBarras(r.casa) }, null, 2) + '\n');
    return 0;
  }
  if (sub === 'commit') {
    const r = commitear(opciones[0], valor('-m'));
    if (r.error) return falla(r.error);
    process.stdout.write(`${r.commit}\n`);
    return 0;
  }
  if (sub === 'test') {
    const r = probar(opciones[0], { out: valor('--out'), cwd: valor('--cwd'), timeoutS: valor('--timeout-s'), comando: fin >= 0 ? argv.slice(fin + 1) : [] });
    if (r.error) return falla(r.error);
    process.stdout.write(r.salida.endsWith('\n') || !r.salida ? r.salida : `${r.salida}\n`);
    const cuantas = r.pruebas === null ? 'no se sabe cuántas pruebas corrieron' : `${r.pruebas} prueba(s)`;
    process.stdout.write(`hunter-lab: ${cuantas} · salida ${r.codigo}${r.cortado ? ' (cortado por el tope)' : ''} · conteo en ${conBarras(r.archivoConteo)}\n`);
    if (r.codigo === 0 && r.pruebas === 0) return 1;
    return r.codigo;
  }
  process.stderr.write(`${uso()}\n`);
  return 2;
}

module.exports = { raizDeLaboratorios, rutaNativa, laboratorio, nuevo, commitear, probar, conteoGuardado, SALIDA, CONTEO, MARCA };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
