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
 * QUÉ HACE. Cinco comandos, y ninguno toca otra carpeta que la de los laboratorios:
 *   new [--from <carpeta>] [--repo <repo> --rev <commit>] [--deps <repo>]
 *       antes de armar, borra los laboratorios que quedaron de otros cazadores (abajo). Después
 *       arma <temporal>/tycon-lab.XXXXXX con `repo/` (un repo de git con un commit «base»: lo de la carpeta, o el árbol
 *       de ese commit de ese repo), `casa/` (la casa de prueba; si `repo/` es una copia del arnés, con el
 *       enlace a ella) y la marca del laboratorio. Con `--deps`, `repo/node_modules`
 *       es una carpeta propia con un enlace a cada paquete instalado de ese repo (no se copian, git no las ve, y las
 *       cachés que escriben las pruebas quedan en el laboratorio). Imprime un JSON con las tres rutas, y `aviso` si la raíz de
 *       laboratorios tiene un `.git` (alguien copió un repo ahí: el laboratorio sirve igual, y lo dice).
 *   commit <laboratorio> -m <mensaje>
 *       `add -A` y commit en `repo/`, sin ganchos y con una identidad de laboratorio. Imprime el hash.
 *   test <laboratorio> --out <carpeta de la prueba> [--cwd <subcarpeta>] [--timeout-s N] -- <comando…>
 *       corre el comando en `repo/` (o en la subcarpeta) con la casa de prueba, guarda la salida entera en
 *       <out>/salida-de-las-pruebas.txt y el conteo en <out>/conteo-de-las-pruebas.json. El conteo sale de la salida
 *       entera (lib/zero-tests.js), no de lo que la sesión deja ver. La última línea lo repite. Sale con el código del
 *       comando, con 1 si salió 0 sin correr ninguna prueba, y con 124 si pasó su tope (antes que el de la herramienta,
 *       para que la salida quede guardada; al vencer mata el grupo entero de procesos de las pruebas, no sólo el
 *       primero). Una suite entera sin filtro se rechaza con 2, como la rechaza el freno de pruebas en la consola.
 *       Cada corrida suma su renglón a <out>/runs.jsonl y su salida al archivo: la segunda no borra la primera. De ahí sale
 *       que la lente corrió algo (lib/adversarial-verdict.js). `--out` va adentro del laboratorio o en una carpeta de prueba
 *       del pase (`<repo>/.advisors/pipeline-runs/<ejecución>/step-05b-probes/<carpeta>`, la de un cazador o un
 *       verificador); la del cazador va a la del pase, porque `clear` borra el laboratorio con lo que tenga adentro.
 *   probe <laboratorio> --out <carpeta de la prueba> [--cwd <subcarpeta>] [--timeout-s N] -- <comando…>
 *       lo mismo para una sonda (un guion suelto, que no es un archivo de pruebas): no cuenta pruebas, sale con el código
 *       del comando y queda registrada. Una que no mostró nada se registra y lo dice, pero no cuenta como algo corrido.
 *       `--out`, como en `test`.
 *   clear <laboratorio>
 *       borra el laboratorio entero (se nombra por su carpeta; una ruta de adentro se rechaza). Cada cazador lo corre al terminar: el cazador no puede borrar con `rm` (Claude Code
 *       frena el borrado que no puede resolver y espera el click de una persona), y un laboratorio con `--deps` y su casa
 *       de prueba ocupa gigas. Los enlaces de `--deps` se borran como enlaces: los paquetes del repo de origen quedan.
 *   sweep
 *       borra los laboratorios que quedaron (abajo). Lo corre el cierre de una corrida (marker.js clear).
 *
 * LOS LABORATORIOS QUE QUEDAN (T-930). Un cazador que no corre `clear` (cortado, o sin disco) deja su laboratorio, y en
 * un día con muchos pases se juntan decenas. Su borrado no depende del cazador ni de una hora: lo hacen cada `new` y
 * cada cierre de una corrida (`sweep`):
 *   · los armados hace más de 2 horas y sin nada de adentro cambiado en ese plazo. Se mira cada archivo y carpeta de
 *     adentro (sin seguir enlaces), no la fecha de la carpeta, que no se mueve cuando se escribe más abajo; lo que no
 *     se deja mirar cuenta como cambiado. El arnés da por terminado o colgado un pase de más de una hora. La hora contra
 *     la que se mide es la del disco, no la del proceso, que una prueba puede tener corrida;
 *   · los de una sesión de Claude Code que ya no vive (la marca anota la sesión que lo armó; viva es la que tiene su
 *     proceso en `sessions/` de Claude Code), quietos hace 10 minutos. Nunca los de la sesión que barre, que pueden ser
 *     de otro cazador del mismo pase, ni los armados desde otra casa (la marca la anota): una prueba con su casa propia
 *     no ve las sesiones de la real. Los de una sesión de Codex, los que no anotan sesión, y todos si no puede leer las
 *     sesiones vivas, esperan las 2 horas.
 * Siempre hijos directos de la raíz de laboratorios, con el nombre y la marca de uno, carpetas propias del usuario (no
 * enlaces). Lo que no puede borrar lo deja y lo dice en una línea; nunca frena.
 *
 * LO QUE PESA. `--from` copia la carpeta sin su `.git`, sin `node_modules` y sin el índice de código (`.codegraph`, que
 * en el arnés es el 80 % de la carpeta), y la copia no ocupa lugar donde el disco lo permite (`copiarSinOcupar`): en
 * macOS un laboratorio del arnés pasó de 603 MB a casi nada. Lo demás que git ignora se copia: en un producto puede
 * hacer falta para las pruebas.
 *
 * POR QUÉ NO ES UN HUECO. Sólo opera sobre un laboratorio que armó él: una carpeta `tycon-lab.*` hija directa de la
 * carpeta temporal, con su marca, cuyo `repo/` (y su `.git`) es una carpeta propia, la raíz de su propio git y sin
 * remotos, con un `.git` sin `commondir`, sin `gitdir` y sin enlaces hacia afuera. Un repo de verdad, una carpeta
 * cualquiera, un `repo/` que es un enlace a otro repo, un `.git` injertado sobre otro repo o un laboratorio con un
 * remoto agregado se rechazan con salida 2, con o sin el carril de un camino corto. No empuja, no lee la casa real y no escribe fuera del laboratorio salvo en
 * `--out`, que es la carpeta de la prueba de la lente.
 *
 * Windows: la carpeta temporal es la del sistema (`os.tmpdir()`), las rutas que imprime van con `/` (las entienden el bash
 * de Git y Node), y acepta las formas de Git Bash (`/c/Users/…`, `/tmp/…`).
 *
 * Salida: 0 bien · 1 las pruebas fallaron o no corrió ninguna · 2 uso, no es un laboratorio o no se pudo borrar ·
 * 124 pasó el tope.
 * Guía: skills/tycon-pipeline/steps/step-08-adversarial-pass.md §«El laboratorio de los cazadores».
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { runGit } = require('./lib/path-resolver.js');

const MARCA = '.tycon-lab.json';
const PREFIJO = 'tycon-lab.';
const NOMBRE = /^tycon-lab\.[A-Za-z0-9_-]+$/;
// el arnés da por terminado o colgado un pase de más de una hora: un laboratorio que nadie toca hace más que esto quedó
// de un cazador que no corrió `clear`, aunque su sesión siga viva
const VIEJO_MS = 2 * 3600 * 1000;
const SALIDA = 'salida-de-las-pruebas.txt';
const CONTEO = 'conteo-de-las-pruebas.json';
// un renglón por corrida (`test` o `probe`), en orden
const RUNS = 'runs.jsonl';
// la variable con la que `probar` lanza al vigilante: sin ella, `__vigilar` no corre nada
const VIGILANTE = 'TYCON_HUNTER_LAB_VIGILANTE';
// las variables de git que mandan sobre `-C`: heredadas (un gancho de git las pone), el laboratorio operaría sobre otro
// repo pasando todos sus chequeos
const GIT_AJENO = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY', 'GIT_NAMESPACE', 'GIT_CEILING_DIRECTORIES'];
const sinGitAjeno = (env) => { const e = { ...env }; for (const k of GIT_AJENO) delete e[k]; return e; };
// el tope de la herramienta de consola es 120 s: el de acá corta antes, para que la salida quede guardada
const TOPE_S = 100;
// el tope más largo que acepta `--timeout-s` (24 h), muy por debajo del máximo de `setTimeout`
const TOPE_MAX_MS = 24 * 3600 * 1000;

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

// diez minutos de tope: algunas escriben un árbol entero
function git(args, opts = {}) {
  const { ok, out, err, status } = runGit(null, args, { env: opts.env || sinGitAjeno(process.env), timeout: 10 * 60 * 1000 });
  return { ok, out, err: unaLinea(err) || `salió ${status}` };
}

// el git del laboratorio: sin ganchos (los de la persona no son del laboratorio), sin firma y con una identidad propia
function gitDelLaboratorio(lab, args, opts = {}) {
  const sinGanchos = path.join(lab.dir, 'sin-ganchos');
  try { fs.mkdirSync(sinGanchos, { recursive: true }); } catch (_) { /* git lo dirá */ }
  return git(['-c', `core.hooksPath=${sinGanchos}`, '-c', 'commit.gpgsign=false', '-c', 'user.name=laboratorio',
    '-c', 'user.email=laboratorio@tycon-lab.invalid', '-c', 'core.autocrlf=false', '-C', lab.repo, ...args], opts);
}

/** La marca de la carpeta `dir` si es la de un laboratorio con ese nombre, o null. */
function marcaDe(dir) {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(dir, MARCA), 'utf8'));
    return m && m.lab === path.basename(dir) ? m : null;
  } catch (_) { return null; }
}

/**
 * La carpeta del laboratorio que nombra `p` (ella o cualquier ruta adentro): `{ dir }` o `{ error }`. Hija directa de
 * la raíz de laboratorios, con el nombre y la marca de uno. Lo que mira `clear`; `laboratorio` mira además su git.
 */
function carpetaDelLaboratorio(p, ctx = {}) {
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
  if (!fs.existsSync(path.join(actual, MARCA))) return { error: `${conBarras(actual)} no tiene la marca de un laboratorio: no lo armó hunter-lab.js new` };
  if (!marcaDe(actual)) return { error: `la marca de ${conBarras(actual)} no es la suya` };
  return { dir: actual };
}

// los archivos de un `.git` que lo atan a otro repo: con `commondir`, git lee y escribe las ramas y los objetos en la
// carpeta que nombra, y `commit` movería la rama de ése; `gitdir` es el de la copia enlazada de otro repo
const ATADURAS = ['commondir', 'gitdir'];
// los objetos sueltos (`objects/ab/…`) no se recorren uno por uno: git nunca escribe sobre uno que ya existe
const OBJETOS_SUELTOS = /^[0-9a-f]{2}$/i;

/**
 * ¿El `.git` de un laboratorio está injertado sobre otro repo? El motivo, o null. Rechaza un `commondir` o un `gitdir`
 * en su raíz y cualquier enlace de adentro que lleve fuera del mismo `.git` (o que no se pueda resolver): por un enlace
 * en `refs`, `logs`, `HEAD` u `objects`, git escribiría la rama, su historial o los objetos en otro repo. Fuera del
 * `.git` y no fuera del laboratorio: un destino en otra carpeta del laboratorio no se recorre, y ahí un segundo enlace
 * puede llevar a otro repo.
 */
function gitInjertado(dotgit, platform = process.platform) {
  for (const a of ATADURAS) {
    if (fs.existsSync(path.join(dotgit, a)) || esEnlace(path.join(dotgit, a))) return `tiene un ${a}: lo ata a otro repo`;
  }
  const base = real(dotgit);
  if (!base) return 'no se puede resolver';
  const adentro = (r) => !!r && (mismaRuta(r, base, platform) || mismaRuta(r.slice(0, base.length + 1), base + path.sep, platform));
  const pendientes = [dotgit];
  while (pendientes.length) {
    const dir = pendientes.pop();
    let entradas;
    try { entradas = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return `no pude leer ${conBarras(dir)}: ${e.code || e.message}`; }
    for (const e of entradas) {
      const p = path.join(dir, e.name);
      if (e.isSymbolicLink()) {
        if (!adentro(real(p))) return `tiene un enlace hacia afuera de su .git (${conBarras(path.relative(dotgit, p))})`;
      } else if (e.isDirectory() && !(path.basename(dir) === 'objects' && path.dirname(dir) === dotgit && OBJETOS_SUELTOS.test(e.name))) {
        pendientes.push(p);
      }
    }
  }
  return null;
}
const esEnlace = (p) => { try { return fs.lstatSync(p).isSymbolicLink(); } catch (_) { return false; } };

/**
 * El laboratorio que nombra `p` (su carpeta o cualquier ruta adentro): `{ dir, repo, casa }` o `{ error }`. Sólo uno
 * armado por `new`: hijo directo de la raíz de laboratorios, con su marca, con `repo/` como raíz de su propio git, un
 * `.git` que no está injertado sobre otro repo (`gitInjertado`) y sin remotos.
 */
function laboratorio(p, ctx = {}) {
  const platform = ctx.platform || process.platform;
  const carpeta = carpetaDelLaboratorio(p, ctx);
  if (carpeta.error) return carpeta;
  const actual = carpeta.dir;
  const repo = path.join(actual, 'repo');
  // `repo/` y su `.git` son carpetas propias, no enlaces: con un enlace, la raíz que dice git y `real(repo)` resuelven
  // las dos al destino, y la herramienta haría `add -A` y commit sin ganchos en otro repo
  for (const [p2, que] of [[repo, 'repo/'], [path.join(repo, '.git'), 'repo/.git']]) {
    let st;
    try { st = fs.lstatSync(p2); } catch (_) { return { error: `${conBarras(actual)} no tiene ${que}` }; }
    if (!st.isDirectory()) return { error: `${conBarras(actual)}/${que} no es una carpeta propia del laboratorio (es un enlace o un archivo)` };
  }
  const repoReal = real(repo);
  if (!repoReal || !mismaRuta(path.dirname(repoReal), actual, platform)) return { error: `${conBarras(repo)} no queda dentro del laboratorio` };
  // antes de preguntarle nada a git: con el `.git` injertado, git ya contesta por el otro repo
  const injerto = gitInjertado(path.join(repo, '.git'), platform);
  if (injerto) return { error: `${conBarras(repo)}/.git ${injerto}` };
  const top = git(['-C', repo, 'rev-parse', '--show-toplevel']);
  if (!top.ok || !real(rutaNativa(top.out, ctx)) || !mismaRuta(real(rutaNativa(top.out, ctx)), real(repo), platform)) {
    return { error: `${conBarras(repo)} no es la raíz de su propio repo` };
  }
  const remotos = git(['-C', repo, 'remote']);
  if (!remotos.ok) return { error: `no pude leer los remotos de ${conBarras(repo)}: ${remotos.err}` };
  if (remotos.out) return { error: `${conBarras(repo)} tiene un remoto (${remotos.out.split('\n')[0]}): un laboratorio no empuja` };
  return { dir: actual, repo, casa: path.join(actual, 'casa') };
}

/**
 * El arnés que ven las pruebas del laboratorio: sin él, lo que lee la configuración o los paquetes de revisores corta con
 * «no encuentro el arnés». Dos formas, según lo que hay en `repo/`:
 *   · una copia del arnés: la casa lleva el enlace a ella, y se mide el código que se revisa;
 *   · otro repo: la variable `TYCON_GUIDES_DIR` con el clon de este guion. Nunca un enlace desde la casa: lo que actualiza
 *     el arnés (guides-heal.js) sigue el enlace de la casa y no la variable, y operaría sobre el clon de verdad.
 * `arnesPropio(lab)` dice si es la primera; `null` sin harness-path.js (un skill suelto).
 */
const harnessPath = () => { try { return require('./lib/harness-path.js'); } catch (_) { return null; } };
const arnesPropio = (lab) => { const HP = harnessPath(); return HP ? HP.esClon(lab.repo) : null; };
function enlazarArnes(lab) {
  if (!arnesPropio(lab)) return;
  const enlace = harnessPath().enlace(lab.casa);
  fs.mkdirSync(path.dirname(enlace), { recursive: true });
  fs.symlinkSync(lab.repo, enlace, 'junction');
}
/** Las variables del arnés para las pruebas de `lab`: las de la sesión no valen, apuntan a lo de la máquina. */
function conArnes(env, lab) {
  // la carpeta de paquetes de la sesión tampoco es la del laboratorio
  for (const k of ['TYCON_GUIDES_DIR', 'TCG', 'TYCON_PACKS_DIR']) delete env[k];
  const propio = arnesPropio(lab);
  const este = path.join(__dirname, '..', '..', '..');
  if (propio === false && harnessPath().esClon(este)) env.TYCON_GUIDES_DIR = este;
  return env;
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

/** Borra la carpeta `dir` entera, sin seguir enlaces. Si algo de adentro quedó sin permiso de escritura, se lo da y reintenta. */
function borrarCarpeta(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 2 }); return null; } catch (_) { /* reintenta abajo */ }
  const abrir = (p) => {
    let st;
    try { st = fs.lstatSync(p); } catch (_) { return; }
    if (!st.isDirectory()) return;
    try { fs.chmodSync(p, 0o700); } catch (_) { /* lo dirá el borrado */ }
    let hijos = [];
    try { hijos = fs.readdirSync(p); } catch (_) { return; }
    for (const h of hijos) abrir(path.join(p, h));
  };
  abrir(dir);
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 2 }); return null; } catch (e) { return e.message; }
}

/**
 * `clear`: `{ borrado }` con la carpeta, o `{ error }`. Sólo un laboratorio (el nombre y la marca de uno), nombrado por
 * su carpeta: una ruta de adentro se rechaza, porque borra el laboratorio entero y no sólo esa subcarpeta.
 */
function borrar(p, ctx = {}) {
  const carpeta = carpetaDelLaboratorio(p, ctx);
  if (carpeta.error) return carpeta;
  if (!mismaRuta(real(path.resolve(rutaNativa(p, ctx))), carpeta.dir, ctx.platform || process.platform)) {
    return { error: `clear va con la carpeta del laboratorio (${conBarras(carpeta.dir)}), no con una de adentro: borra el laboratorio entero` };
  }
  const st = fs.lstatSync(carpeta.dir);
  if (!st.isDirectory()) return { error: `${conBarras(carpeta.dir)} no es una carpeta` };
  if (typeof process.getuid === 'function' && st.uid !== process.getuid()) return { error: `${conBarras(carpeta.dir)} no es tuyo` };
  const falla = borrarCarpeta(carpeta.dir);
  return falla ? { error: `no pude borrar ${conBarras(carpeta.dir)}: ${falla}` } : { borrado: carpeta.dir };
}

/**
 * ¿Algo del laboratorio cambió después de `desde`? Recorre todo lo de adentro sin seguir enlaces y corta en lo primero
 * nuevo: un `commit` escribe en `repo/.git` y una prueba en cualquier subcarpeta, sin tocar las fechas de arriba.
 */
function cambioDespues(dir, desde) {
  const pendientes = [dir];
  while (pendientes.length) {
    const actual = pendientes.pop();
    let st;
    // lo que se borró mientras se recorre no cuenta; lo que no se deja mirar no se sabe si cambió: cuenta como en uso
    try { st = fs.lstatSync(actual); } catch (e) { if (e.code === 'ENOENT') continue; return true; }
    if (Math.max(st.mtimeMs, st.ctimeMs) > desde) return true;
    if (!st.isDirectory()) continue;
    let hijos = [];
    // una carpeta que no se deja leer no se sabe si cambió: cuenta como en uso
    try { hijos = fs.readdirSync(actual); } catch (_) { return true; }
    for (const h of hijos) pendientes.push(path.join(actual, h));
  }
  return false;
}

/**
 * Borra los laboratorios de la raíz para los que `seBorra(dir, marca)` dice que sí: sólo los hijos directos con el
 * nombre y la marca de uno, carpetas propias del usuario (no enlaces). `{ borrados, fallas }`; nunca tira.
 */
function barrerLaboratorios(seBorra, ctx = {}) {
  const out = { borrados: [], fallas: [] };
  const raiz = real(ctx.root || raizDeLaboratorios(ctx));
  if (!raiz) return out;
  const uid = typeof process.getuid === 'function' ? process.getuid() : null;
  let nombres = [];
  try { nombres = fs.readdirSync(raiz); } catch (_) { return out; }
  for (const n of nombres) {
    if (!NOMBRE.test(n)) continue;
    const dir = path.join(raiz, n);
    try {
      const st = fs.lstatSync(dir);
      if (!st.isDirectory() || (uid !== null && st.uid !== uid)) continue;
      const marca = marcaDe(dir);
      if (!marca || !seBorra(dir, marca)) continue;
      const falla = borrarCarpeta(dir);
      if (falla) out.fallas.push(`${conBarras(dir)}: ${falla}`); else out.borrados.push(dir);
    } catch (e) { out.fallas.push(`${conBarras(dir)}: ${e.message}`); }
  }
  return out;
}

/** La sesión que arma el laboratorio (la de quien lanzó al cazador), o null si no se sabe. */
function sesionPropia(ctx = {}) {
  if (ctx.sesion !== undefined) return ctx.sesion;
  try { const s = require('./lib/session-id.js').resolveSessionId(); return s === '_nosession' ? null : s; } catch (_) { return null; }
}
/**
 * ¿La sesión es de Claude Code? Sólo ésas figuran en `sessions/` con su proceso: una de Codex o del banco nunca está
 * ahí, y por eso no se puede dar por terminada.
 */
const sesionDeClaude = (sesion, ctx = {}) => (ctx.deClaude !== undefined ? ctx.deClaude
  : !!sesion && sesion === process.env.CLAUDE_CODE_SESSION_ID);

/**
 * La casa de quien arma o barre. Las sesiones vivas se leen de ella, y la carpeta temporal es la de la máquina: una
 * prueba con su casa propia no ve las sesiones de la casa real, y sus laboratorios no se juzgan desde ahí.
 */
const casaPropia = (ctx = {}) => (ctx.casa !== undefined ? ctx.casa : os.homedir());

/** Las sesiones de Claude Code con su proceso vivo (un Set), o null si no se pueden leer: no saber no es «terminó». */
function sesionesVivas(ctx = {}) {
  if (ctx.vivas !== undefined) return ctx.vivas;
  try {
    const p = require(path.join(__dirname, '..', '..', '..', 'scripts', 'lib', 'live-sessions.js')).procesos(casaPropia(ctx));
    return p ? p.conProceso : null;
  } catch (_) { return null; }
}

// un laboratorio de una sesión que ya no vive se borra si además nadie lo tocó en este rato: una prueba que todavía
// escribe adentro no es de una sesión terminada
const QUIETO_MS = 10 * 60 * 1000;

/**
 * La hora del disco de `raiz`: la fecha de una carpeta recién creada ahí. Las de lo que se barre salen del mismo disco;
 * el reloj del proceso no sirve, porque la noche corre pruebas con el reloj adelantado y la raíz es de todas las
 * sesiones. Tira si no la puede crear. La usa también el barrido de los arranques de la red (isolated-run.js).
 */
function horaDelDisco(raiz) {
  let dir;
  try {
    dir = fs.mkdtempSync(path.join(raiz, 'tycon-clock-'));
    return fs.statSync(dir).mtimeMs;
  } catch (e) {
    throw new Error(`no pude saber la hora del disco, así que no sé si es viejo (${e.code || e.message})`);
  } finally {
    if (dir) { try { fs.rmdirSync(dir); } catch (_) { /* queda una carpeta vacía */ } }
  }
}

/**
 * Los laboratorios que quedaron (ver «LOS LABORATORIOS QUE QUEDAN» arriba): los que nadie toca hace más de `VIEJO_MS`,
 * y los de una sesión que ya no vive, quietos hace `QUIETO_MS`. Nunca el de la sesión que llama, ni uno sin sesión
 * anotada o cuando no se pueden leer las sesiones vivas: ésos esperan el plazo largo. «Hace» se mide con la hora del
 * disco (`horaDelDisco`); sin ella no borra ninguno, y cada uno queda en `fallas`. `{ borrados, fallas }`; nunca
 * tira. `ctx.ahora`, `ctx.vivas` y `ctx.sesion`, sólo para las pruebas.
 */
function barrerViejos(ctx = {}) {
  let ahora = Number.isFinite(ctx.ahora) ? ctx.ahora : null;
  const propia = sesionPropia(ctx);
  let vivas;
  return barrerLaboratorios((dir, marca) => {
    if (ahora === null) ahora = horaDelDisco(path.dirname(dir));
    // armado hace menos del plazo, o con algo de adentro tocado en el plazo (un cazador que trabaja): queda
    if (ahora - (Date.parse(marca.at) || 0) > VIEJO_MS && !cambioDespues(dir, ahora - VIEJO_MS)) return true;
    // la sesión se juzga terminada sólo desde la casa donde vive: otra casa no ve sus procesos
    if (typeof marca.sesion !== 'string' || !marca.sesion || marca.sesion === propia || marca.sesionDeClaude !== true
      || marca.casaDeLaSesion !== casaPropia(ctx)) return false;
    if (vivas === undefined) vivas = sesionesVivas(ctx);
    return !!vivas && !vivas.has(marca.sesion) && !cambioDespues(dir, ahora - QUIETO_MS);
  }, ctx);
}

// lo que `--from` no copia, esté donde esté: el git y las dependencias (van enlazadas, con `--deps`) y el índice de
// código, que pesa más que el repo (491 de los 603 MB de un laboratorio del arnés) y ninguna prueba lee
const NO_SE_COPIA = ['.git', 'node_modules', '.codegraph'];

/**
 * Copia `origen` en `destino` (que existe y está vacío) sin `NO_SE_COPIA`, y sin ocupar lugar donde el disco lo permite:
 * cada archivo queda compartido con el de origen hasta que alguien lo escribe. En macOS lo hace `cp -c` (Node no clona
 * ahí: con `COPYFILE_FICLONE` copia entero, medido); si no puede, queda la copia de Node. En Linux, Node clona en btrfs
 * y xfs y copia en ext4. En Windows copia.
 */
function copiarSinOcupar(origen, destino, ctx = {}) {
  const fuera = (s) => NO_SE_COPIA.includes(path.basename(s)) && s !== origen;
  if ((ctx.platform || process.platform) === 'darwin') {
    const hijos = fs.readdirSync(origen).filter((n) => !NO_SE_COPIA.includes(n)).map((n) => path.join(origen, n));
    const r = hijos.length ? (ctx.spawnSync || spawnSync)('cp', ['-cR', ...hijos, destino], { windowsHide: true, encoding: 'utf8' }) : { status: 0 };
    // lo copiado, no lo que ya tenía el destino (su `.git`, del `git init`)
    const copiados = hijos.map((h) => path.join(destino, path.basename(h)));
    if (r.status === 0) { quitarDeAdentro(copiados); return; }
    for (const c of copiados) borrarCarpeta(c);
  }
  fs.cpSync(origen, destino, { recursive: true, mode: fs.constants.COPYFILE_FICLONE, filter: (s) => !fuera(s) });
}

/** Borra lo de `NO_SE_COPIA` que quedó adentro de lo copiado (un `node_modules` de una subcarpeta), sin seguir enlaces. */
function quitarDeAdentro(copiados) {
  const pendientes = copiados.filter((c) => { try { return fs.lstatSync(c).isDirectory(); } catch (_) { return false; } });
  while (pendientes.length) {
    const actual = pendientes.pop();
    for (const e of fs.readdirSync(actual, { withFileTypes: true })) {
      const p = path.join(actual, e.name);
      if (NO_SE_COPIA.includes(e.name)) borrarCarpeta(p);
      else if (e.isDirectory()) pendientes.push(p);
    }
  }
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
  fs.writeFileSync(path.join(dir, MARCA), JSON.stringify({ lab: path.basename(dir), at: new Date().toISOString(), from: origen, repo: delRepo, rev, sesion: sesionPropia(ctx), sesionDeClaude: sesionDeClaude(sesionPropia(ctx), ctx), casaDeLaSesion: casaPropia(ctx) }, null, 2) + '\n');
  const ini = git(['init', '-q', lab.repo]);
  if (!ini.ok) return { error: `git init: ${ini.err}` };
  if (origen) {
    try {
      copiarSinOcupar(origen, lab.repo, ctx);
      escribible(lab.repo);
    } catch (e) { return { error: `no pude copiar ${from}: ${e.message}` }; }
  }
  if (delRepo) {
    // el árbol del commit, con un índice aparte dentro del laboratorio: el repo de origen sólo se lee
    const env = { ...sinGitAjeno(process.env), GIT_INDEX_FILE: path.join(dir, 'indice-de-origen') };
    const largas = (ctx.platform || process.platform) === 'win32' ? ['-c', 'core.longpaths=true'] : [];
    const rt = git([...largas, '-C', delRepo, 'read-tree', `${rev}^{tree}`], { env });
    if (!rt.ok) return { error: `no pude leer ${rev} en ${repo}: ${rt.err}` };
    // con los bytes del commit: la configuración de git de la máquina no le cambia los saltos de línea
    const co = git([...largas, '-c', 'core.autocrlf=false', '-c', 'core.eol=lf', '-C', delRepo, `--work-tree=${lab.repo}`, 'checkout-index', '-a', '-f'], { env });
    try { fs.unlinkSync(env.GIT_INDEX_FILE); } catch (_) { /* no llegó a existir */ }
    if (!co.ok) return { error: `no pude volcar ${rev} de ${repo}: ${co.err}` };
  }
  if (conDeps) {
    try {
      // una carpeta propia con un enlace por paquete, no un enlace a la carpeta entera: lo que una prueba escribe en
      // `node_modules` (la caché de Vite y Vitest) queda en el laboratorio y no en el repo de verdad
      const nm = path.join(conDeps, 'node_modules');
      const propio = path.join(lab.repo, 'node_modules');
      fs.mkdirSync(propio);
      for (const e of fs.readdirSync(nm, { withFileTypes: true })) {
        if (['.vite', '.vitest', '.cache'].includes(e.name)) continue;
        if (e.isFile()) fs.copyFileSync(path.join(nm, e.name), path.join(propio, e.name));
        else fs.symlinkSync(path.join(nm, e.name), path.join(propio, e.name), 'junction');
      }
      fs.appendFileSync(path.join(lab.repo, '.git', 'info', 'exclude'), '\nnode_modules\n');
    } catch (e) { return { error: `no pude enlazar las dependencias de ${deps}: ${e.message}` }; }
  }
  try { enlazarArnes(lab); } catch (e) { return { error: `no pude enlazar el arnés en la casa de prueba: ${e.message}` }; }
  const visto = laboratorio(dir, ctx);
  if (visto.error) return visto;
  const add = gitDelLaboratorio(visto, ['add', '-A']);
  if (!add.ok) return { error: `git add: ${add.err}` };
  const c = gitDelLaboratorio(visto, ['commit', '-q', '--allow-empty', '-m', 'base']);
  if (!c.ok) return { error: `git commit: ${c.err}` };
  const aviso = repoEnLaRaiz(raiz);
  return { lab: dir, repo: lab.repo, casa: lab.casa, ...(aviso ? { aviso } : {}) };
}

/**
 * El aviso de un `.git` en la raíz de los laboratorios, o null. Esa raíz es de todos: un repo copiado ahí (una copia de
 * trabajo entera, con su `.git`) hace que git tome por repo cualquier carpeta temporal que no tiene el suyo. El
 * laboratorio sirve igual (su `repo/` es su propio git), pero alguien tiene que sacar esa copia.
 */
function repoEnLaRaiz(raiz) {
  try { fs.lstatSync(path.join(raiz, '.git')); } catch (_) { return null; }
  return `la carpeta temporal ${conBarras(raiz)} tiene un .git: alguien copió un repo en su raíz. Tu laboratorio sirve igual; `
    + `no copies nada a ${conBarras(raiz)} (lo tuyo va adentro del laboratorio) y decilo en tu respuesta, para que lo saque una persona`;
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

// el comando como lo lee el freno de pruebas: cada palabra citada para el shell cuando hace falta
const citarSh = (w) => (/^[A-Za-z0-9_/.:=@%+,-]+$/.test(w) ? w : `'${String(w).replace(/'/g, "'\\''")}'`);

/**
 * ¿El comando corre una suite entera sin filtro? Lo decide el lector del freno de pruebas (scripts/lib/test-scope.js),
 * el mismo que frena `npm test` en la consola: por la herramienta pasaba sin que el freno lo viera, y con seis cazadores
 * a la vez es justo la carga que congela la máquina. Devuelve el comando que lo decidió, o null. Sin el lector (un skill
 * instalado sin el resto del arnés), no mira.
 */
function suiteEntera(comando, cwd) {
  // `node --test` sin archivos ni patrón corre todos los `*.test.*` de la carpeta: el lector no lo mira
  const esNode = /^node(\.exe)?$/i.test(path.basename(String(comando[0])));
  const resto = comando.slice(1);
  // acota un archivo o un patrón de archivos (con `/`, `*` o extensión de código); `--test-name-pattern` no, porque node
  // arranca igual cada archivo de la carpeta (la misma regla que el freno de la consola); una palabra suelta puede ser el
  // valor de una opción (`--test-reporter spec`) y no acota
  // (el valor de una opción que lleva uno, `--import ./setup.mjs`, tampoco: es una ruta y no acota)
  const conValor = new Set(['--import', '--require', '-r', '--loader', '--experimental-loader', '--test-reporter',
    '--test-reporter-destination', '--test-concurrency', '--test-timeout', '--test-shard', '--test-skip-pattern',
    '--env-file', '--conditions', '-C', '--input-type', '--test-coverage-include', '--test-coverage-exclude', '--watch-path']);
  const acota = (a, i) => !a.startsWith('-') && !conValor.has(resto[i - 1]) && /[/\\*]|\.[cm]?[jt]sx?$/.test(a);
  if (esNode && resto.includes('--test') && !resto.some(acota)) return comando.join(' ');
  let analizar;
  try { ({ analizar } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'lib', 'test-scope.js'))); } catch (_) { return null; }
  const v = analizar(comando.map(citarSh).join(' '), { cwd });
  return v && v.veredicto === 'frena' ? (v.comando || comando.join(' ')) : null;
}

/**
 * La ruta real de `p` aunque todavía no exista: la del ancestro más cercano que existe (resueltos sus enlaces, las rutas
 * cortas de Windows y `/tmp` → `/private/tmp` de macOS), más los tramos que faltan, que no pueden ser enlaces.
 */
function rutaReal(p) {
  const faltan = [];
  let actual = path.resolve(p);
  for (;;) {
    const r = real(actual);
    if (r) return path.join(r, ...faltan);
    const padre = path.dirname(actual);
    if (padre === actual) return null;
    faltan.unshift(path.basename(actual));
    actual = padre;
  }
}

const NOMBRE_DE_PRUEBA = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
// ¿una ruta relativa sale de su carpeta? El tramo `..` entero, no un nombre que empieza con `..` (`..x` queda adentro)
const sale = (rel) => rel === '..' || rel.startsWith(`..${path.sep}`) || rel.startsWith('../') || path.isAbsolute(rel);

/**
 * ¿`--out` es una carpeta de prueba? Adentro del laboratorio, o una carpeta de prueba del pase: hija directa de
 * `<repo>/.advisors/pipeline-runs/<ejecución>/step-05b-probes/` (la de un cazador, `caza-<lente>`, o la de un
 * verificador, `<lente>-<n>`). Se mira la ruta real: un enlace en el camino no la saca de ahí. Otra ruta sería escribir
 * fuera del laboratorio, donde la consola no lo ve.
 */
function carpetaDePrueba(carpeta, lab, platform = process.platform) {
  const r = rutaReal(carpeta);
  if (!r) return false;
  const dentro = path.relative(lab.dir, r);
  const enElLab = !!dentro && !sale(dentro);
  const t = r.split(path.sep);
  const n = t.length;
  const igual = (a, b) => mismaRuta(a, b, platform);
  const delPase = n >= 6 && NOMBRE_DE_PRUEBA.test(t[n - 1]) && igual(t[n - 2], 'step-05b-probes')
    && NOMBRE_DE_PRUEBA.test(t[n - 3]) && igual(t[n - 4], 'pipeline-runs') && igual(t[n - 5], '.advisors');
  return enElLab || delPase;
}

/**
 * Lanza `comando` sin consola: cada argumento llega entero y ninguna consola lo lee como un comando. En Windows va por
 * `spawnTool` (lib/portable-tools.js): un `.exe` directo, y `npm`, `npx` u otro `.cmd` por el bash de Git. Devuelve el
 * proceso, o `{ error }` si no se pudo lanzar. `ctx` (platform, spawn, env, exists, findGitBash) es para las pruebas.
 * Por el bash de Git, lo que se mide hereda MSYS_NO_PATHCONV y MSYS2_ARG_CONV_EXCL: sin ellas, un argumento `/una/ruta`
 * llegaría cambiado. A cambio, un guion de bash que esas pruebas lancen le pasa a node sus rutas `/c/…` sin convertir.
 */
function lanzar(comando, opts, ctx = {}) {
  const [programa, ...args] = comando;
  const platform = ctx.platform || process.platform;
  const spawn = ctx.spawn || require('child_process').spawn;
  if (platform !== 'win32') return spawn(programa, args, { ...opts, windowsHide: true });
  // la búsqueda del bash de Git es la de este arnés, no la de la copia que se mide en el laboratorio
  const propio = path.join(__dirname, '..', '..', '..');
  const busqueda = fs.existsSync(path.join(propio, 'scripts', 'lib', 'git-bash.js')) ? { harnessDir: propio } : {};
  try {
    return require('./lib/portable-tools.js').spawnTool(programa, args, opts, { ...busqueda, ...ctx, platform, spawnSync: spawn });
  } catch (error) { return { error }; }
}

/**
 * El vigilante (`__vigilar <ms> <marca> -- <comando…>`; sólo lo lanza `probar`): corre el comando en su propio grupo de
 * procesos y, al vencer el tope, deja la marca y mata el grupo entero. El tope de spawnSync mata sólo al proceso que
 * lanzó, y sus hijos (`node --test` lanza uno por archivo; `bash x.test.sh` y `npm test`, los suyos) seguían
 * consumiendo la máquina mientras el cazador relanzaba encima. Al terminar el comando también mata lo que quedó vivo
 * del grupo (algo lanzado de fondo). En Windows, con `taskkill /T`.
 */
function vigilar(argv, env = process.env) {
  const ms = Number(argv[0]);
  const marca = argv[1];
  const comando = argv.slice(argv.indexOf('--') + 1);
  // sólo lo lanza `probar`: con la variable que pone ella y una marca adentro de un laboratorio. Llamado a mano correría
  // cualquier comando sin laboratorio ni el chequeo de la suite entera, y escribiría la marca en cualquier archivo
  const dirMarca = marca ? real(path.dirname(marca)) : null;
  let suya = false;
  try { suya = !!dirMarca && JSON.parse(fs.readFileSync(path.join(dirMarca, MARCA), 'utf8')).lab === path.basename(dirMarca); } catch (_) { suya = false; }
  if (env[VIGILANTE] !== '1' || !suya || !NOMBRE.test(path.basename(dirMarca)) || !/^\.cortado-[0-9]+-[0-9]+$/.test(path.basename(marca))
    || !(ms > 0) || !comando.length) {
    process.stderr.write('hunter-lab: el vigilante sólo lo lanza `hunter-lab.js test`\n');
    process.exitCode = 2;
    return;
  }
  const enWindows = process.platform === 'win32';
  const hijoEnv = { ...process.env };
  delete hijoEnv[VIGILANTE];
  const matar = () => {
    if (!hijo.pid) return;
    if (enWindows) { try { spawnSync('taskkill', ['/pid', String(hijo.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch (_) { /* ya no está */ } return; }
    try { process.kill(-hijo.pid, 'SIGKILL'); } catch (_) { /* el grupo ya no tiene a nadie */ }
  };
  // el comando corre en otro grupo: si matan al vigilante (Ctrl-C, un corredor que mata por grupo), se lleva las pruebas
  // con él. Si al padre lo matan con SIGKILL no llega ninguna señal: lo cubre mirar si el padre murió, más abajo.
  // Se ponen antes de lanzar el comando: una señal que llega con el comando corriendo y sin manejador mata sólo al
  // vigilante. No corren hasta que esta función termina, con `hijo` ya asignado (sin `pid` si no se pudo lanzar)
  for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(s, () => { matar(); process.exit(128 + (s === 'SIGINT' ? 2 : s === 'SIGHUP' ? 1 : 15)); });
  const padre = process.ppid;
  const hijo = lanzar(comando, { stdio: 'inherit', detached: !enWindows, windowsHide: true, env: hijoEnv });
  if (hijo.error) {
    process.stderr.write(`${hijo.error.message}\n`);
    process.exitCode = 127;
    return;
  }
  let cortado = false;
  const tope = setTimeout(() => {
    cortado = true;
    try { fs.writeFileSync(marca, 'cortado por el tope\n'); } catch (_) { /* el código 124 lo dice igual */ }
    matar();
  }, Math.max(1, ms));
  const huerfano = setInterval(() => {
    let vivo = true;
    try { process.kill(padre, 0); } catch (e) { vivo = e.code === 'EPERM'; }
    if (!vivo || process.ppid !== padre) { matar(); process.exit(1); }
  }, 1000);
  huerfano.unref();
  hijo.on('error', (e) => { clearTimeout(tope); clearInterval(huerfano); process.stderr.write(`${e.message}\n`); process.exitCode = 127; });
  hijo.on('exit', (code) => {
    clearTimeout(tope);
    if (!enWindows) matar();
    process.exit(cortado ? 124 : (code === null ? 1 : code));
  });
}

/**
 * `test` y `probe` (`sonda: true`): corre el comando en el laboratorio y guarda la evidencia. `{ kind, codigo, pruebas,
 * mostro, salida, cortado, … }` o `{ error }`. `pruebas`: las que corrieron según la salida entera, `0` si ninguna, `null`
 * si no se puede saber (siempre, en una sonda). `mostro`: si el comando escribió algo.
 */
function probar(p, { out, cwd = null, timeoutS = TOPE_S, comando = [], sonda = false } = {}, ctx = {}) {
  if (!comando.length) return { error: `falta el comando ${sonda ? 'de la sonda' : 'de pruebas'}, después de --` };
  if (!out) return { error: 'falta --out <carpeta de la prueba>: ahí queda la salida entera y el conteo' };
  const lab = laboratorio(p, ctx);
  if (lab.error) return lab;
  const donde = cwd ? path.resolve(lab.repo, rutaNativa(cwd, ctx)) : lab.repo;
  // la ruta real: un enlace adentro de `repo/` no lleva el comando fuera del laboratorio
  const dondeReal = rutaReal(donde);
  const dentro = dondeReal ? path.relative(lab.dir, dondeReal) : '..';
  if (sale(dentro)) return { error: `--cwd ${cwd} queda fuera del laboratorio` };
  const entera = suiteEntera(comando, donde);
  if (entera) {
    return { error: `el comando corre la suite entera sin filtro (${entera}): en el laboratorio también se corre sólo lo que la lente necesita (un archivo de prueba, un --filter). Seis cazadores con la suite entera congelan la máquina` };
  }
  const carpeta = path.resolve(rutaNativa(out, ctx));
  if (!carpetaDePrueba(carpeta, lab, ctx.platform || process.platform)) {
    return { error: `--out ${out} no es una carpeta de prueba: va a tu carpeta de prueba del pase (<repo>/.advisors/pipeline-runs/<ejecución>/step-05b-probes/<carpeta>); una de adentro del laboratorio también se acepta, pero \`clear\` la borra y no cuenta para la lente` };
  }
  try { fs.mkdirSync(carpeta, { recursive: true }); } catch (e) { return { error: `no pude crear ${out}: ${e.message}` }; }
  const env = { ...sinGitAjeno(process.env), HOME: lab.casa, USERPROFILE: lab.casa, TYCON_HOME: '', [VIGILANTE]: '1' };
  // las pruebas del laboratorio son una corrida propia: heredada de un `node --test` de afuera, esta variable hace que
  // node escriba su resumen en otro formato, sin la línea del conteo
  delete env.NODE_TEST_CONTEXT;
  conArnes(env, lab);
  // con tope: un `setTimeout` de más de 2^31-1 ms se dispara al instante y cortaría el comando antes de empezar
  const tope = Math.min(Math.max(1, Number(timeoutS) || TOPE_S) * 1000, TOPE_MAX_MS);
  const marca = path.join(lab.dir, `.cortado-${process.pid}-${Date.now()}`);
  const desde = Date.now();
  // el vigilante corta a los `tope` ms y mata el grupo entero; el tope de acá es el respaldo si el vigilante se traba
  const r = spawnSync(process.execPath, [__filename, '__vigilar', String(tope), marca, '--', ...comando], {
    cwd: donde, env, windowsHide: true, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024,
    timeout: tope + 10000, killSignal: 'SIGKILL',
  });
  let cortado = !!(r.error && r.error.code === 'ETIMEDOUT');
  try { fs.unlinkSync(marca); cortado = true; } catch (_) { /* sin marca: no venció el tope */ }
  const salida = `${r.stdout || ''}${r.stderr || ''}${r.error && !cortado ? `\n${r.error.message}` : ''}`;
  const codigo = cortado ? 124 : (r.error ? 127 : (r.status === null ? 1 : r.status));
  // la salida es entera (salvo que se pase del buffer): un cero con mucho texto es cero, no «no se sabe»
  const pruebas = sonda ? null : require('./lib/zero-tests.js').cuantasPruebas(salida, comando.join(' '), { entera: !r.error });
  const conteo = {
    comando: comando.join(' '), carpeta: conBarras(path.relative(lab.dir, donde) || '.'), codigo, pruebas, cortado,
    duracion_ms: Date.now() - desde, at: new Date().toISOString(),
  };
  const corrida = { kind: sonda ? 'probe' : 'test', ...conteo, mostro: /\S/.test(salida) };
  try {
    fs.appendFileSync(path.join(carpeta, SALIDA), `=== ${conteo.at} · ${conteo.comando} · salida ${codigo}${cortado ? ' (cortado por el tope)' : ''}\n${salida}${salida.endsWith('\n') || !salida ? '' : '\n'}`);
    if (!sonda) fs.writeFileSync(path.join(carpeta, CONTEO), JSON.stringify(conteo, null, 2) + '\n');
    // con su salto de línea adelante si el archivo quedó a medio escribir: un renglón roto no arruina al siguiente
    fs.appendFileSync(path.join(carpeta, RUNS), `${terminaSinSalto(path.join(carpeta, RUNS)) ? '\n' : ''}${JSON.stringify(corrida)}\n`);
  } catch (e) { return { error: `no pude guardar la evidencia en ${out}: ${e.message}` }; }
  // adentro del laboratorio se registra, pero `clear` lo borra y el pase no lo lee: se dice, para que no sea una sorpresa
  const enElLab = (() => { const d = path.relative(lab.dir, rutaReal(carpeta) || carpeta); return !!d && !sale(d); })();
  return { ...corrida, salida, enElLab, archivoConteo: path.join(carpeta, CONTEO), archivoSalida: path.join(carpeta, SALIDA), archivoRuns: path.join(carpeta, RUNS) };
}

/** ¿El archivo existe, tiene algo y su último renglón no está terminado? */
function terminaSinSalto(archivo) {
  try { const t = fs.readFileSync(archivo, 'utf8'); return !!t && !t.endsWith('\n'); } catch (_) { return false; }
}

/**
 * Las corridas registradas en una carpeta de prueba, en orden: `[{ kind, comando, pruebas, codigo, cortado, mostro, at }]`;
 * vacía si no hay registro. Un renglón que no se lee no cuenta y no tapa a los demás.
 */
function corridasGuardadas(carpeta) {
  let texto;
  try { texto = fs.readFileSync(path.join(carpeta, RUNS), 'utf8'); } catch (_) { return []; }
  const out = [];
  for (const l of texto.split('\n')) {
    let c;
    try { c = JSON.parse(l); } catch (_) { continue; }
    if (!c || typeof c !== 'object' || !['test', 'probe'].includes(c.kind)) continue;
    out.push({ kind: c.kind, comando: String(c.comando || ''), pruebas: Number.isInteger(c.pruebas) ? c.pruebas : null, codigo: c.codigo, cortado: !!c.cortado, mostro: !!c.mostro, at: c.at });
  }
  return out;
}

/** El conteo de la última corrida de `test` en una carpeta de prueba: `{ pruebas, codigo, cortado, comando }` o null. */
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
    '     hunter-lab.js probe <laboratorio> --out <carpeta de la prueba> [--cwd <subcarpeta>] [--timeout-s N] -- <comando…>',
    '     hunter-lab.js clear <laboratorio>',
    '     hunter-lab.js sweep',
  ].join('\n');
}

function main(argv) {
  const sub = argv[0];
  const fin = argv.indexOf('--');
  const opciones = fin >= 0 ? argv.slice(1, fin) : argv.slice(1);
  const valor = (k) => { const i = opciones.indexOf(k); return i >= 0 ? opciones[i + 1] : null; };
  const falla = (m) => { process.stderr.write(`hunter-lab: ${m}\n`); return 2; };
  // los laboratorios que quedaron de otros cazadores; nunca frena
  const barrer = () => {
    const viejos = barrerViejos();
    if (viejos.borrados.length) process.stderr.write(`hunter-lab: borré ${viejos.borrados.length} laboratorio(s) que quedaron de otros cazadores\n`);
    if (viejos.fallas.length) process.stderr.write(`hunter-lab: no pude borrar ${viejos.fallas.length} laboratorio(s) viejo(s): ${viejos.fallas[0]}\n`);
  };
  if (sub === 'sweep') { barrer(); return 0; }
  if (sub === 'new') {
    barrer();
    // y las copias de las corridas cerradas en la carpeta del estado: un día de muchos pases es también uno de muchas
    // corridas. Nunca frena el `new`
    try {
      const b = require('./lib/frozen-tree.js').barrerCorridasCerradas(require('./lib/state-dir.js').stateDir(os.homedir()),
        { sesionesDe: require('./lib/advisor-round.js').sesionesDeLaEjecucion, barrerComparados: require('./lib/compare-previous.js').barrer });
      if (b.motivo) process.stderr.write(`hunter-lab: no barrí las copias de las corridas cerradas: ${b.motivo}\n`);
      if (b.fallas.length) process.stderr.write(`hunter-lab: no pude borrar ${b.fallas.length} copia(s) de corridas cerradas: ${b.fallas[0]}\n`);
    } catch (e) { process.stderr.write(`hunter-lab: no barrí las copias de las corridas cerradas (${e.message})\n`); }
    const r = nuevo({ from: valor('--from'), repo: valor('--repo'), rev: valor('--rev'), deps: valor('--deps') });
    if (r.error) return falla(r.error);
    if (r.aviso) process.stderr.write(`hunter-lab: ⚠ ${r.aviso}\n`);
    process.stdout.write(JSON.stringify({ lab: conBarras(r.lab), repo: conBarras(r.repo), casa: conBarras(r.casa), ...(r.aviso ? { aviso: r.aviso } : {}) }, null, 2) + '\n');
    return 0;
  }
  if (sub === 'commit') {
    const r = commitear(opciones[0], valor('-m'));
    if (r.error) return falla(r.error);
    process.stdout.write(`${r.commit}\n`);
    return 0;
  }
  if (sub === 'clear') {
    const r = borrar(opciones[0]);
    if (r.error) return falla(r.error);
    process.stdout.write(`hunter-lab: borré ${conBarras(r.borrado)}\n`);
    return 0;
  }
  if (sub === '__vigilar') { vigilar(argv.slice(1)); return undefined; }
  if (sub === 'test' || sub === 'probe') {
    const sonda = sub === 'probe';
    const r = probar(opciones[0], { out: valor('--out'), cwd: valor('--cwd'), timeoutS: valor('--timeout-s'), comando: fin >= 0 ? argv.slice(fin + 1) : [], sonda });
    if (r.error) return falla(r.error);
    process.stdout.write(r.salida.endsWith('\n') || !r.salida ? r.salida : `${r.salida}\n`);
    const cuantas = sonda ? (r.mostro ? 'sonda registrada' : 'la sonda no mostró nada: no cuenta como algo corrido, hacé que imprima lo que vio')
      : r.pruebas === null ? 'no se sabe cuántas pruebas corrieron (si es un guion suelto, corrélo con `probe`)' : `${r.pruebas} prueba(s)`;
    // cortado, la misma línea dice cómo seguir: un archivo de pruebas entero puede pasar del tope; la pista va en la última
    // línea, que es la que queda a la vista detrás de un `| tail`
    const pista = r.cortado ? ' · filtrá por nombre de prueba (en node, `--test-name-pattern`); si necesitás más tiempo, `--timeout-s N` con el comando en segundo plano' : '';
    process.stdout.write(`hunter-lab: ${cuantas} · salida ${r.codigo}${r.cortado ? ' (cortado por el tope)' : ''} · ${sonda ? 'registro' : 'conteo'} en ${conBarras(sonda ? r.archivoRuns : r.archivoConteo)}${pista}${r.enElLab ? ' · el registro quedó adentro del laboratorio: `clear` lo borra y no cuenta para tu lente (va a tu carpeta de prueba del pase)' : ''}\n`);
    if (!sonda && r.codigo === 0 && r.pruebas === 0) return 1;
    return r.codigo;
  }
  process.stderr.write(`${uso()}\n`);
  return 2;
}

module.exports = { raizDeLaboratorios, rutaNativa, laboratorio, gitInjertado, nuevo, commitear, lanzar, probar, borrar, barrerViejos, horaDelDisco, conteoGuardado, corridasGuardadas, SALIDA, CONTEO, RUNS, MARCA };

if (require.main === module) {
  const codigo = main(process.argv.slice(2));
  // el vigilante sale solo cuando termina el comando
  if (codigo !== undefined) process.exitCode = codigo;
}
