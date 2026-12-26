#!/usr/bin/env node
'use strict';
// el piso de Node: con uno viejo, este guion se vuelve a lanzar con el Node del arnés o lo dice en una línea
if (require.main === module) { try { require('../lib/node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
/**
 * worktree-sweep.js — las carpetas de trabajo (worktrees de git) que ya se mergearon se borran solas.
 *
 * ── POR QUÉ EXISTE ───────────────────────────────────────────────────────────────────────────────────────────────
 * Cada story y cada arreglo abre una carpeta `<repo>-wt-*` al lado de los repos, y nadie la cierra al mergear. Ocupan disco (cada una trae su
 * `node_modules`), confunden a quien busca dónde está el trabajo vivo, y una rama vieja checkeada en una carpeta olvidada no se deja borrar.
 *
 * ── QUÉ HACE ─────────────────────────────────────────────────────────────────────────────────────────────────────
 * Dos caminos, el mismo criterio:
 *   · Al arrancar sesión (SessionStart), en cada arranque: dice en una línea lo que dejó la pasada anterior y lanza la
 *     suya de fondo, sin esperarla (`--pass`, desprendida). La pasada recorre los repos conocidos —los de la raíz de
 *     repos de la máquina (`scripts/lib/repos-root.js`) hasta dos niveles, y el del cwd— y sus carpetas de trabajo, de
 *     a `MAX_PER_PASS`, siguiendo desde el cursor de la anterior (`worktree-sweep-cursor`). Borra (`git worktree
 *     remove` + `git branch -d`) las que están LIMPIAS y con su HEAD ya en origin/main; la que además guarda algo que git
 *     ignora y no se vuelve a armar solo (la evidencia de `.advisors/`, una nota, un `.env`) va a la Papelera
 *     (scripts/lib/trash-folder.js) en lugar de borrarse, así no se pierde y no queda en el disco para siempre
 *     (T-1905). Las que tienen cambios o commits sin mergear sólo las nombra, una vez por día (`worktree-sweep-notice-last`). Hay una sola pasada viva por máquina
 *     (`worktree-sweep.lock`, con el pid; el de un proceso muerto se pisa). Una vez por semana (`branch-count-last`),
 *     la pasada trae las ramas del servidor (`git fetch`), saca las referencias `origin/*` de las que el servidor ya no
 *     tiene (`pruneGoneRefs`) y cuenta las remotas ya entradas a main; el arranque siguiente dice cuántas y el comando
 *     para borrarlas.
 *   · Al cerrar una story (`/tycon-pipeline close`, «Cerrar la historia»): `--story <N.M>` limita a las carpetas cuya rama nombra
 *     la story, trae origin primero (`git fetch`) y dice qué hizo con cada una.
 *
 * El marcador de una ejecución adentro de la carpeta (`<estado>/active/`): si hay uno solo, de una ejecución terminada
 * (sin pasos ni controles abiertos ni sin medir, con el pase cerrado, el ok de guardar vigente y sin una firma
 * pendiente en `<estado>/coordination/signatures.json`), lo cierra con `marker.js clear-session` y después borra. Con
 * una ejecución sin terminar, estacionada (`<estado>/parked/`), con más de un marcador, o con un marcador que no se
 * puede leer, no borra y la nombra con sus sesiones.
 *
 * ── LO QUE NUNCA TOCA ────────────────────────────────────────────────────────────────────────────────────────────
 *   · el checkout principal de un repo (el primero de `git worktree list`);
 *   · una carpeta con cambios: archivos modificados, en el índice o sin seguimiento (`git status --porcelain`). Además el
 *     borrado va sin `--force`: si git ve algo, se niega él también. Lo que git ignora no frena: decide si se borra o
 *     va a la Papelera;
 *   · una carpeta que es, o contiene, el cwd de una sesión viva (`<claude>/sessions/`), aunque esté quieta;
 *   · la de una sesión de fondo parada que se puede retomar con `relaunch --id` (su ficha `<claude>/jobs/<id>/state.json`
 *     dice `stopped` o `done`, movida en las últimas 72 h; TYCON_WORKTREE_SWEEP_STOPPED_HOURS lo cambia en la máquina);
 *   · una carpeta con commits que no están en origin/main (o en la rama por defecto de origin);
 *   · una carpeta bloqueada (`git worktree lock`), una que ya no existe en disco, o la que contiene el cwd de esta sesión;
 *   · una carpeta con una ejecución abierta adentro (su apertura vigente en gates.log, lib/open-runs.js): borrarla deja
 *     la ejecución perdida. Si el registro no se puede leer, no se borra ninguna (@story-8.318);
 *   · la copia de una ejecución abierta en OTRA carpeta: la que está en su misma rama en un repo hermano, o la que nombra
 *     su historia (`lectorDeAbiertas`). Limpia y sin commits propios se ve igual que una ya mergeada. Con una ejecución
 *     abierta que no se puede leer no se borra ninguna, y el motivo dice cuál es y cómo se cierra (@ficha-T-2055);
 *   · al arrancar, además: una carpeta usada en las últimas horas (puede ser de otra sesión viva que acaba de mergear y
 *     sigue ahí) y una recién creada sin trabajo propio (su HEAD es justo la punta de origin/main).
 * Al arrancar no se hace `git fetch`: con los refs de origin viejos se borra de menos, nunca de más.
 *
 * Mac, Linux y Windows: sólo Node y git, sin shell.
 *
 * Apagar: TYCON_WORKTREE_SWEEP=0 (los dos caminos). Horas de uso que protegen una carpeta al arrancar:
 * `maintenance.worktree_idle_hours` (scripts/lib/tycon-config.js, 4 de fábrica), que TYCON_WORKTREE_SWEEP_IDLE_HOURS pisa
 * en la máquina. La pasada de todas las carpetas, ahora y diciendo qué hizo: --force. Probar sin borrar: --dry-run.
 * Fail-open: un hook de arranque nunca frena ni tira.
 * CASA DE PRUEBA: con una HOME que no es la de la cuenta (la arman las pruebas y los laboratorios), el arranque y la
 * pasada de fondo no hacen nada.
 *
 * Uso:
 *   node scripts/hooks/worktree-sweep.js [--max <n>]             ← el hook de arranque (lanza --pass de fondo)
 *   node scripts/hooks/worktree-sweep.js --pass [--max <n>]      ← una pasada de fondo, desde el cursor
 *   node scripts/hooks/worktree-sweep.js --story <N.M> [--dry-run] [--json]
 *   node scripts/hooks/worktree-sweep.js --force [--dry-run]     ← la pasada de todas, ahora
 *   trashIfEntered(<carpeta>, { salvoSesion })                    ← una sola, a la Papelera (el cierre de una sesión
 *                                                                   y el cuidador al ver entrar su pedido)
 *   closedFolderNote(<carpeta>, { salvoSesion })                  ← lo mismo, con el renglón que suma el cierre
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

// La carpeta del estado la sabe scripts/setup/harness/tycon-home.js. Se carga SI ESTÁ, por su ruta: este
// archivo viaja suelto (al banco, a laboratorios de pruebas); ahí vale la ruta de siempre, que es la misma.
const stateDirOf = (() => { const lib = path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js'); return require('fs').existsSync(lib) ? require(lib).stateDir : (h) => path.join(h || require('os').homedir(), '.claude', '.tycon-pipeline'); })();

const STAMP_NAME = 'worktree-sweep-last-run';
const LOCK_NAME = 'worktree-sweep.lock';
const CURSOR_NAME = 'worktree-sweep-cursor';
const RESULT_NAME = 'worktree-sweep-result.json';
const NOTICE_DAY_NAME = 'worktree-sweep-notice-last';
const BRANCH_STAMP_NAME = 'branch-count-last';
const BRANCH_EVERY_MS = 7 * 24 * 60 * 60 * 1000;
// una pasada larga sigue siendo de este proceso: el candado sólo se pisa si su proceso murió o pasó media hora
const LOCK_STALE_MS = 30 * 60 * 1000;
// un candado recién creado y todavía vacío es de una pasada que está por escribir su pid
const LOCK_FRESH_MS = 10 * 1000;
// cuántas carpetas mira una pasada de fondo; la siguiente sigue desde el cursor
const MAX_PER_PASS = 20;
const GIT_TIMEOUT_MS = 15000;
const FETCH_TIMEOUT_MS = 60000;
// el fetch de una sola carpeta (el cierre de una sesión, el cuidador): quien lo llama espera
const ONE_FETCH_TIMEOUT_MS = 20000;
const MAX_NAMES = 10;
const WIN = process.platform === 'win32';
// la copia de la apertura de una ejecución (lib/open-runs.js) no es evidencia: la juzga el chequeo de ejecuciones abiertas
const RUN_OPEN_COPY = /^\.advisors\/pipeline-runs\/[^/]+\/run-open\.json$/;

function git(cwd, args, timeout = GIT_TIMEOUT_MS, input = undefined) {
  const r = require('../lib/clean-git-env.js').spawnGit(cwd, args, { input, timeout, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, maxBuffer: 1024 * 1024 });
  return { ok: r.status === 0, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
}

function norm(p) { const r = path.resolve(p); return WIN ? r.toLowerCase() : r; }
// la ruta con los enlaces resueltos, aunque ya no exista: se resuelve la carpeta de arriba que existe y se suma el resto
function realOf(p) {
  let d = path.resolve(p);
  const resto = [];
  for (let i = 0; i < 64; i++) {
    try { return path.join(fs.realpathSync.native(d), ...[...resto].reverse()); } catch (_) { /* sube */ }
    const arriba = path.dirname(d);
    if (arriba === d) return null;
    resto.push(path.basename(d));
    d = arriba;
  }
  return null;
}
/**
 * ¿`child` es `parent` o está adentro? Con los enlaces resueltos y, donde el sistema no distingue mayúsculas (macOS y
 * Windows), sin distinguirlas: la misma carpeta por otro nombre cuenta como la misma. Lo que no es texto no está adentro.
 */
function inside(child, parent) {
  if (typeof child !== 'string' || typeof parent !== 'string' || !child || !parent) return false;
  const sinMayus = WIN || process.platform === 'darwin';
  const formas = (p) => [path.resolve(p), realOf(p)].filter(Boolean).map((x) => (sinMayus ? x.toLowerCase() : x));
  for (const c of formas(child)) for (const q of formas(parent)) if (c === q || c.startsWith(q + path.sep)) return true;
  return false;
}

/** El checkout principal de un repo (carpeta con `.git` como directorio), o null. */
function mainRepoOf(dir) {
  const r = git(dir, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  if (!r.ok || !r.out) return null;
  const common = path.resolve(dir, r.out);
  return path.basename(common) === '.git' ? path.dirname(common) : null;
}

/** Los repos conocidos: la raíz de repos (dos niveles) y el del cwd. Sólo checkouts principales, sin repetir. */
function knownRepos(cwd) {
  const found = new Map();
  const add = (p) => { const m = mainRepoOf(p); if (m && !found.has(norm(m))) found.set(norm(m), m); };
  // todas las carpetas de repos de la máquina (puede haber más de una)
  let roots = [];
  try {
    const lib = path.join(__dirname, '..', 'lib', 'repos-root.js');
    if (fs.existsSync(lib)) roots = require(lib).resolveReposRoot(process.env.TYCON_REPOS_ROOT).roots || [];
  } catch (_) { roots = []; }
  const isMain = (p) => { try { return fs.statSync(path.join(p, '.git')).isDirectory(); } catch (_) { return false; } };
  const kids = (p) => { try { return fs.readdirSync(p, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => path.join(p, e.name)); } catch (_) { return []; } };
  for (const root of roots) {
    for (const a of kids(root)) {
      if (isMain(a)) { add(a); continue; }
      for (const b of kids(a)) if (isMain(b)) add(b);
    }
  }
  if (cwd) add(cwd);
  return [...found.values()];
}

/** `git worktree list --porcelain` → [{ path, head, branch, locked, prunable }]; el primero es el principal. */
function listWorktrees(repo) {
  const r = git(repo, ['worktree', 'list', '--porcelain']);
  if (!r.ok) return null;
  const out = [];
  let cur = null;
  for (const line of r.out.split(/\r?\n/)) {
    if (line.startsWith('worktree ')) { cur = { path: path.resolve(line.slice(9)), head: null, branch: null, locked: false, prunable: false }; out.push(cur); }
    else if (!cur) continue;
    else if (line.startsWith('HEAD ')) cur.head = line.slice(5);
    else if (line.startsWith('branch ')) cur.branch = line.slice(7).replace(/^refs\/heads\//, '');
    else if (line === 'locked' || line.startsWith('locked ')) cur.locked = true;
    else if (line === 'prunable' || line.startsWith('prunable ')) cur.prunable = true;
  }
  return out;
}

/** La rama por defecto de origin (origin/HEAD, si no origin/main, si no origin/master), o null. */
function targetRef(repo) {
  const h = git(repo, ['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD']);
  const cands = [...(h.ok && h.out ? [h.out.replace(/^refs\/remotes\//, '')] : []), 'origin/main', 'origin/master'];
  for (const c of cands) { const v = git(repo, ['rev-parse', '--verify', '--quiet', `${c}^{commit}`]); if (v.ok && v.out) return { name: c, sha: v.out }; }
  return null;
}

/** Última vez que se usó la carpeta: lo más nuevo entre su índice, su HEAD, su historial de HEAD y la carpeta. */
function lastUsedMs(wt) {
  let t = 0;
  const g = git(wt, ['rev-parse', '--path-format=absolute', '--git-dir']);
  const files = [wt];
  if (g.ok && g.out) for (const f of ['index', 'HEAD', path.join('logs', 'HEAD')]) files.push(path.join(g.out, f));
  for (const f of files) { try { t = Math.max(t, fs.statSync(f).mtimeMs); } catch (_) { /* no está */ } }
  return t;
}

/** El token de la story en una rama: `N.M` casa con `feat/N.M-a-x` y `story/N-M`, no con `1N.M` ni con `N.M0`. */
function branchNamesStory(branch, story) {
  if (!branch || !story) return false;
  const alt = story.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\./g, '[.-]');
  return new RegExp(`(^|[^0-9.])${alt}($|[^0-9])`).test(branch);
}

/**
 * Evalúa (y, si no es `dryRun`, borra) las carpetas de trabajo de los repos dados. Con `max`, mira como mucho esa
 * cantidad, empezando por la que sigue a `cursor` (las carpetas de todos los repos, por ruta), y devuelve en `cursor`
 * dónde quedó: vacío si llegó al final.
 * Devuelve { removed: [...], kept: [{ name, why }], branchKept: [...], checked, unreadable: [...], cursor }.
 */
function sweep({ repos, cwd, story = null, idleMs = 0, now = Date.now(), dryRun = false, fetch = false, home = os.homedir(), max = 0, cursor = '' }) {
  const res = { removed: [], trashed: [], kept: [], branchKept: [], checked: 0, unreadable: [], cursor: '' };
  // las ejecuciones abiertas (gates.log), leídas una vez y sólo si alguna carpeta llega a borrarse (@story-8.318)
  const abiertas = lectorDeAbiertas(home);
  // los marcadores, las firmas pendientes y las sesiones vivas: también una vez, y sólo si alguna llega a borrarse
  let ctx;
  const contexto = () => { if (ctx === undefined) ctx = leerContexto(home); return ctx; };
  const todas = [];
  for (const repo of repos) {
    const list = listWorktrees(repo);
    if (!list) { res.unreadable.push(path.basename(repo)); continue; }
    let linked = list.slice(1).filter((w) => !w.prunable && fs.existsSync(w.path));
    if (story) linked = linked.filter((w) => branchNamesStory(w.branch, story));
    if (!linked.length) continue;
    if (fetch) git(repo, ['fetch', '--quiet', 'origin'], FETCH_TIMEOUT_MS);
    const target = targetRef(repo);
    if (!target) { res.unreadable.push(`${path.basename(repo)} (sin origin/main)`); continue; }
    for (const w of linked) todas.push({ repo, target, w });
  }
  let turno = todas;
  if (max > 0) {
    todas.sort((a, b) => (norm(a.w.path) < norm(b.w.path) ? -1 : norm(a.w.path) > norm(b.w.path) ? 1 : 0));
    const desde = cursor ? todas.findIndex((x) => norm(x.w.path) > cursor) : 0;
    turno = (desde < 0 ? [] : todas.slice(desde)).slice(0, max);
    res.cursor = turno.length === max && desde + max < todas.length ? norm(turno[turno.length - 1].w.path) : '';
  }
  for (const item of turno) {
    res.checked++;
    const name = path.basename(item.w.path);
    // una carpeta que no se puede juzgar queda, con su motivo, y la pasada sigue con las demás
    try { juzgarCarpeta(item, { res, name, cwd, story, idleMs, now, dryRun, home, abiertas, contexto }); } catch (e) {
      res.kept.push({ name, why: `no pude juzgarla (${(e && e.message) || e})` });
    }
  }
  return res;
}

/**
 * Un puesto fijo (scripts/tools/work-slots.js): `<principal>--slot-<n>`, al lado del checkout principal. Se reusa entre
 * sesiones: ni el barrido ni el cierre de una sesión lo sacan, esté o no bloqueado con `git worktree lock`.
 */
function esPuesto(repo, wtPath) {
  const pre = `${path.basename(repo)}--slot-`;
  const b = path.basename(wtPath);
  return b.startsWith(pre) && /^\d+$/.test(b.slice(pre.length));
}

/**
 * Juzga una carpeta: la borra, la manda a la Papelera, la nombra en `res.kept` o la deja en silencio.
 *
 * Borrar (`git worktree remove`) pierde lo que git ignora; por eso sólo se borra la que no tiene nada así fuera de lo que
 * se vuelve a armar solo. La que sí tiene (la evidencia ignorada de `.advisors/`, que deja cada ejecución y cada camino
 * corto, o una nota, un `.env`) va a la Papelera (scripts/lib/trash-folder.js), donde queda recuperable: antes quedaba
 * en el disco para siempre, y se juntaban decenas que la oficina recorría con git (T-1905). Con `papelera: 'siempre'`
 * (el cierre de una sesión y el cuidador al entrar su pedido) va a la Papelera aunque no tenga nada ignorado.
 * `sinEspera`: no espera las horas de quietud ni salta la recién creada (quien llama sabe que su trabajo terminó).
 * `salvoSesion`: el id de la sesión que se está cerrando, cuyo archivo de sesión puede tardar en irse.
 */
function juzgarCarpeta({ repo, target, w }, { res, name, cwd, story, idleMs, now, dryRun, home, abiertas, contexto, papelera = 'si-pierde', sinEspera = false, salvoSesion = null }) {
  const estricta = Boolean(story) || sinEspera;
  if (cwd && inside(cwd, w.path)) { res.kept.push({ name, why: 'es la carpeta de esta sesión' }); return; }
  if (w.locked) { if (estricta) res.kept.push({ name, why: 'está bloqueada (git worktree lock)' }); return; }
  if (esPuesto(repo, w.path)) { if (estricta) res.kept.push({ name, why: 'es un puesto fijo: se reusa' }); return; }
  // al arrancar, una carpeta en uso o recién creada se deja en silencio: puede ser de otra sesión viva
  if (!estricta && idleMs > 0 && now - lastUsedMs(w.path) < idleMs) return;
  const st = git(w.path, ['status', '--porcelain']);
  if (!st.ok) { res.kept.push({ name, why: 'no pude leer su estado' }); return; }
  if (st.out) { res.kept.push({ name, why: `tiene ${st.out.split('\n').length} archivo(s) con cambios`, cambios: true }); return; }
  // lo que git ignora y se perdería al borrarla: con algo así (o sin poder mirarlo), va a la Papelera en lugar de borrarse
  let aLaPapelera = papelera === 'siempre';
  if (!aLaPapelera) {
    const ev = evidenciaIgnorada(w.path);
    const ign = ev ? [] : ignoradosQueSePierden(w.path);
    aLaPapelera = ev === null || ev > 0 || ign === null || ign.length > 0;
  }
  const head = git(w.path, ['rev-parse', 'HEAD']).out;
  if (!head) { res.kept.push({ name, why: 'no pude leer su HEAD' }); return; }
  const merged = git(repo, ['merge-base', '--is-ancestor', head, target.sha]).ok;
  if (!merged) { res.kept.push({ name, why: `commits sin mergear a ${target.name}` }); return; }
  if (!estricta && head === target.sha) return;
  // la carpeta de una sesión viva no se toca, aunque esté quieta
  const viva = sesionVivaEn(contexto(), w.path, salvoSesion);
  if (viva) { res.kept.push({ name, why: viva }); return; }
  // ni la de una sesión parada que se puede retomar (T-1380): `relaunch --id` la vuelve a abrir ahí
  const parada = sesionParadaEn(contexto(), w.path);
  if (parada) { res.kept.push({ name, why: parada }); return; }
  // una ejecución abierta de OTRA sesión adentro: la carpeta queda, y el marcador de la terminada no se cierra
  const ajena = abiertas.adentro(w.path, { salvo: marcadorDe(contexto(), w.path) }) 
    || abiertas.enOtraCopia(repo, w, { cwd, story, idleMs, now, home, abiertas, contexto, papelera, sinEspera, salvoSesion });
  if (ajena) { res.kept.push({ name, why: ajena }); return; }
  // el marcador de una ejecución terminada se cierra antes de borrar; con cualquier otro, la carpeta queda
  const marca = juzgarMarcadores(contexto(), w.path, { home, dryRun });
  if (marca) { res.kept.push({ name, why: marca }); return; }
  // con la carpeta de una ejecución abierta adentro, borrarla deja la ejecución perdida: se cierra antes
  const abierta = abiertas.adentro(w.path);
  if (abierta) { res.kept.push({ name, why: abierta }); return; }
  if (aLaPapelera) {
    // con submódulos, su repo vive en el registro de la carpeta dentro de .git, no en ella: no se mueve a medias
    if (fs.existsSync(path.join(w.path, '.gitmodules'))) { res.kept.push({ name, why: 'tiene submódulos: sus commits viven en el registro de git, no en la carpeta' }); return; }
    const registro = registroDe(w.path);
    if (!registro) { res.kept.push({ name, why: 'no encontré su registro en el repo (.git de la carpeta)' }); return; }
    if (dryRun) { res.trashed.push(name); return; }
    const t = require(path.join(__dirname, '..', 'lib', 'trash-folder.js')).trash(w.path, { home, stateDir: stateDirOf(home) });
    if (!t.ok) {
      if (!fs.existsSync(w.path)) return;
      res.kept.push({ name, why: t.why });
      return;
    }
    // el registro de ESTA carpeta en el repo va con ella, adentro: el repo la olvida (y su rama queda suelta) y devolver
    // las dos cosas a su lugar la deja como estaba. Nunca `git worktree prune`: es de todo el repo y olvida también la de
    // un disco desmontado
    res.trashed.push(name);
    if (res.dest) res.dest[name] = t.dest;
    try { fs.renameSync(registro, path.join(t.dest, REGISTRO_EN_LA_PAPELERA)); } catch (e) {
      if (w.branch) res.branchKept.push(w.branch);
      return;
    }
    if (w.branch) {
      const b = git(repo, ['branch', '-d', w.branch]);
      if (!b.ok) res.branchKept.push(w.branch);
    }
    return;
  }
  if (dryRun) { res.removed.push(name); return; }
  const rm = git(repo, ['worktree', 'remove', w.path]);
  if (!rm.ok) {
    // otra pasada pudo borrarla en el medio: lo que ya no está no es un error
    if (!fs.existsSync(w.path)) return;
    const cerrado = marcadorDe(contexto(), w.path) ? ' (su marcador ya estaba cerrado)' : '';
    res.kept.push({ name, why: `git no la quiso borrar${cerrado} (${rm.err.split('\n')[0] || 'sin motivo'})` });
    return;
  }
  res.removed.push(name);
  if (w.branch) {
    const b = git(repo, ['branch', '-d', w.branch]);
    if (!b.ok) res.branchKept.push(w.branch);
  }
}

// el nombre con que el registro de la carpeta (.git/worktrees/<nombre>) viaja adentro de ella a la Papelera
const REGISTRO_EN_LA_PAPELERA = '.git-worktree-entry';

/** La carpeta del registro de `dir` en su repo (lo que dice su `.git`: `gitdir: …/.git/worktrees/<nombre>`), o null. */
function registroDe(dir) {
  let t;
  try { t = fs.readFileSync(path.join(dir, '.git'), 'utf8'); } catch (_) { return null; }
  const linea = t.split('\n').find((l) => l.startsWith('gitdir:'));
  const destino = linea ? linea.slice('gitdir:'.length).trim() : '';
  if (!destino) return null;
  const r = path.resolve(dir, destino);
  return path.basename(path.dirname(r)) === 'worktrees' && fs.existsSync(r) ? r : null;
}

/** Cuántos archivos que git ignora hay en `.advisors/` (sin la copia de la apertura); null si no se pudo mirar. */
function evidenciaIgnorada(wt) {
  // `traditional` con `--untracked-files=all` nombra cada archivo de una carpeta ignorada; `matching` la nombraría una vez
  const r = git(wt, ['status', '--porcelain', '--ignored=traditional', '--untracked-files=all', '--', '.advisors']);
  if (!r.ok) return null;
  return r.out.split('\n').filter((l) => l.startsWith('!! ') && !RUN_OPEN_COPY.test(l.slice(3).replace(/^"|"$/g, ''))).length;
}

// lo ignorado que se vuelve a armar solo (dependencias, índices, salidas de compilación y de pruebas, cachés): borrarlo
// no pierde nada. Cualquier otra cosa que git ignora (notas, `.env`, una base local, ajustes del editor) se perdería.
const SE_REARMA = new Set(['node_modules', '.codegraph', '.bench', '.dashboard', '__pycache__', '.pytest_cache', '.mypy_cache',
  'dist', 'build', 'out', 'coverage', '.next', '.nuxt', '.turbo', '.cache', 'bin', 'obj', 'target', '.gradle', '.DS_Store']);

/** Lo que git ignora en `wt` y se perdería al borrarla (sin `.advisors`, que se mira aparte); null si no se pudo mirar. */
function ignoradosQueSePierden(wt) {
  const r = git(wt, ['status', '--porcelain', '--ignored=matching', '--untracked-files=normal']);
  if (!r.ok) return null;
  return r.out.split('\n').filter((l) => l.startsWith('!! ')).map((l) => l.slice(3).replace(/^"|"$/g, '').replace(/\/$/, ''))
    .filter((p) => p && !p.split('/').some((parte) => SE_REARMA.has(parte) || parte === '.advisors') && !/\.py[co]$/.test(p));
}

/**
 * Lo que hace falta para juzgar una ejecución adentro de una carpeta: los marcadores activos, los estacionados, las
 * firmas pendientes y las sesiones vivas. Lo que no se pudo leer queda con su motivo, y esa parte no deja borrar.
 */
function leerContexto(home) {
  const estado = stateDirOf(home);
  const ctx = { home, marcadores: [], ilegibles: [], firmas: null, firmasError: null, vivas: null, vivasError: null };
  const activos = path.join(estado, 'active');
  let archivos = [];
  try { archivos = fs.readdirSync(activos).filter((f) => f.endsWith('.json')); } catch (e) {
    if (!e || e.code !== 'ENOENT') ctx.ilegibles.push(`la carpeta de marcadores (${(e && e.code) || 'error'})`);
  }
  for (const f of archivos) {
    const sid = f.slice(0, -5);
    try {
      const m = JSON.parse(fs.readFileSync(path.join(activos, f), 'utf8'));
      if (!m || typeof m !== 'object') throw new Error('no es un objeto');
      ctx.marcadores.push({ sid, m });
    } catch (e) {
      // borrado por otra pasada en el medio: no es un marcador ilegible
      if (e && e.code === 'ENOENT') continue;
      ctx.ilegibles.push(`el marcador ${sid}`);
    }
  }
  try {
    const lista = JSON.parse(fs.readFileSync(path.join(estado, 'coordination', 'signatures.json'), 'utf8'));
    ctx.firmas = Array.isArray(lista) ? lista : null;
    if (!ctx.firmas) ctx.firmasError = 'no es una lista';
  } catch (e) {
    if (e && e.code === 'ENOENT') ctx.firmas = [];
    else ctx.firmasError = (e && (e.code || e.message)) || 'error';
  }
  const claude = claudeDirOf(home);
  // sin la biblioteca que sabe dónde está la carpeta de Claude Code, no se ven las sesiones vivas: no se borra nada
  if (!claude) { ctx.vivasError = 'no está scripts/setup/harness/tycon-home.js'; return ctx; }
  const sesiones = path.join(claude, 'sessions');
  try {
    ctx.vivas = [];
    for (const f of fs.readdirSync(sesiones).filter((x) => x.endsWith('.json'))) {
      let s;
      try { s = JSON.parse(fs.readFileSync(path.join(sesiones, f), 'utf8')); } catch (e) {
        if (e && e.code === 'ENOENT') continue;
        throw new Error(`${f} no se puede leer`);
      }
      const pid = Number(s && s.pid);
      if (!Number.isInteger(pid) || pid <= 0) continue;
      if (!pidAlive(pid)) continue;
      // una sesión viva que no dice su carpeta no se puede proteger: como un archivo ilegible, no deja borrar
      if (typeof s.cwd !== 'string' || !s.cwd) throw new Error(`${f} no dice su carpeta`);
      ctx.vivas.push({ sid: String(s.sessionId || f.slice(0, -5)), name: typeof s.name === 'string' && s.name.trim() ? s.name.trim() : null, cwd: s.cwd });
    }
  } catch (e) {
    if (e && e.code === 'ENOENT') ctx.vivas = [];
    else { ctx.vivas = null; ctx.vivasError = (e && (e.code || e.message)) || 'error'; }
  }
  ctx.paradas = paradas(claude, Date.now());
  return ctx;
}

/**
 * Las sesiones de fondo paradas que todavía se pueden retomar: su ficha de Claude Code (`<claude>/jobs/<id>/state.json`)
 * dice `stopped` o `done` (`PARADAS`), con su carpeta, y se movió en las últimas `STOPPED_KEEP_HOURS` horas. Una parada (`coordination.js
 * stop`, o la que cerró Claude Code por quieta) no deja archivo de sesión: sin esto, el barrido borraba su copia y
 * `relaunch` la retomaba en una carpeta que ya no estaba (T-1380, modelo docs/signature-model/SessionFolders.tla). Una
 * cerrada con `close` no queda: `claude rm` borra su ficha. Una ficha que no se lee se saltea: no es de una parada que se
 * sepa, y no frena el barrido de las demás.
 */
function paradas(claude, now) {
  const out = [];
  const jobs = path.join(claude, 'jobs');
  let dirs = [];
  try { dirs = fs.readdirSync(jobs, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch (_) { return out; }
  const horas = stoppedKeepHours();
  for (const id of dirs) {
    let j;
    try { j = JSON.parse(fs.readFileSync(path.join(jobs, id, 'state.json'), 'utf8')); } catch (_) { continue; }
    if (!j || !PARADAS.has(j.state) || typeof j.cwd !== 'string' || !j.cwd) continue;
    const at = Date.parse(j.updatedAt || j.createdAt);
    if (Number.isFinite(at) && now - at > horas * 3600000) continue;
    out.push({ id, name: typeof j.name === 'string' && j.name.trim() ? j.name.trim() : null, cwd: j.cwd });
  }
  return out;
}

/** El motivo para no tocar la carpeta de una sesión parada que se puede retomar, o null. */
function sesionParadaEn(ctx, wt) {
  const p = (ctx.paradas || []).find((s) => inside(s.cwd, wt));
  return p ? `es la carpeta de una sesión parada que se puede retomar: ${p.name ? `${p.name} (${p.id})` : p.id}; se retoma con coordination.js relaunch --id ${p.id}, o se cierra con close` : null;
}

// Cuántas horas después de pararse se protege la copia de una sesión parada: 72 de fábrica, o
// TYCON_WORKTREE_SWEEP_STOPPED_HOURS en la máquina. Pasado eso, la copia se barre como cualquier otra.
const STOPPED_KEEP_HOURS = 72;
// `stopped`: la paró `stop`; `done`: la retiró Claude Code por quieta (`bg retire` y `settled (done)` en su daemon.log), y
// la coordinadora la ofrece para relaunch. Una cerrada con `close` no tiene ficha: `claude rm` la borra
const PARADAS = new Set(['stopped', 'done']);
function stoppedKeepHours(env = process.env) {
  const n = Number(env.TYCON_WORKTREE_SWEEP_STOPPED_HOURS);
  return env.TYCON_WORKTREE_SWEEP_STOPPED_HOURS !== undefined && env.TYCON_WORKTREE_SWEEP_STOPPED_HOURS !== '' && Number.isFinite(n) && n >= 0 ? n : STOPPED_KEEP_HOURS;
}

/** La carpeta de Claude Code, de scripts/setup/harness/tycon-home.js; null si la biblioteca no está o no carga. */
function claudeDirOf(home) {
  const lib = path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js');
  try { if (fs.existsSync(lib)) return require(lib).claudeDir(home); } catch (_) { /* sin la biblioteca */ }
  return null;
}

function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return Boolean(e && e.code === 'EPERM'); }
}

/** El motivo para no tocar la carpeta de una sesión viva, o null. Sin poder ver las sesiones, tampoco se toca. */
function sesionVivaEn(ctx, wt, salvo = null) {
  if (!ctx.vivas) return `no pude ver las sesiones vivas (${ctx.vivasError})`;
  const v = ctx.vivas.find((s) => inside(s.cwd, wt) && !(salvo && s.sid === String(salvo)));
  return v ? `es la carpeta de una sesión viva: ${v.name ? `${v.name} (${v.sid})` : v.sid}` : null;
}

/**
 * Los marcadores de la carpeta: ninguno → null (se puede borrar); uno solo, de una ejecución terminada y sin firma
 * pendiente → lo cierra con `marker.js clear-session` y devuelve null; cualquier otro caso → el motivo, con las sesiones.
 */
function juzgarMarcadores(ctx, wt, { home, dryRun }) {
  if (ctx.ilegibles.length) return `no pude leer ${ctx.ilegibles.join(', ')}: no sé de qué carpeta es`;
  // un marcador con una ruta que no es texto no dice de qué carpeta es: no deja borrar ninguna (como uno ilegible)
  const raros = ctx.marcadores.filter(({ m }) => (m.repoPath != null && typeof m.repoPath !== 'string') || (m.storyPath != null && typeof m.storyPath !== 'string'));
  if (raros.length) return `no pude leer las rutas del marcador ${raros.map((x) => x.sid).join(', ')}: no sé de qué carpeta es`;
  const deAca = marcadoresDe(ctx, wt);
  if (!deAca.length) return null;
  if (deAca.length > 1) return `tiene ${deAca.length} ejecuciones (sesiones ${deAca.map((x) => x.sid).sort().join(', ')})`;
  const { sid, m } = deAca[0];
  // la sesión de la ejecución sigue viva, aunque haya arrancado en otra carpeta y entrado a ésta después
  if (!ctx.vivas) return `no pude ver las sesiones vivas (${ctx.vivasError})`;
  if (ctx.vivas.some((v) => v.sid === sid)) return `su ejecución es de una sesión viva (sesión ${sid})`;
  const estacionada = estacionadaDe(sid, m, home);
  if (estacionada) return `su ejecución está estacionada (sesión ${sid}${estacionada === true ? '' : `: ${estacionada}`})`;
  const fin = terminada(m);
  if (!fin.ok) return `su ejecución no terminó (sesión ${sid}: ${fin.motivo})`;
  if (ctx.firmasError) return `no pude leer las firmas pendientes (${ctx.firmasError}) de su ejecución (sesión ${sid})`;
  const firma = ctx.firmas.find((f) => f && ([f.cwd, f.carpeta].some((c) => typeof c === 'string' && c && inside(c, wt))
    || f.destino === sid || f.sesion === sid || (typeof f.key === 'string' && f.key.includes(wt))));
  if (firma) return `su ejecución tiene una firma pendiente (sesión ${sid})`;
  if (dryRun) return null;
  const markerJs = path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'marker.js');
  if (!fs.existsSync(markerJs)) return `no pude cerrar su marcador: este arnés no trae marker.js (sesión ${sid})`;
  const r = spawnSync(process.execPath, [markerJs, 'clear-session', sid], { cwd: wt, encoding: 'utf8', timeout: GIT_TIMEOUT_MS, windowsHide: true, env: { ...process.env, HOME: home, USERPROFILE: home } });
  // otra pasada pudo cerrarlo en el medio: «no había marcador» no es un error
  if (r.status === 0 || /no había marcador de esa sesión/.test(r.stderr || '')) return null;
  return `no pude cerrar su marcador (sesión ${sid}: ${String(r.stderr || r.error || '').split('\n')[0] || `salió ${r.status}`})`;
}

/** Los marcadores cuya carpeta (`repoPath`, o la de su `storyPath`) es `wt` o está adentro. */
function marcadoresDe(ctx, wt) {
  return ctx.marcadores.filter(({ m }) => (typeof m.repoPath === 'string' && inside(m.repoPath, wt))
    || (typeof m.storyPath === 'string' && path.isAbsolute(m.storyPath) && inside(path.dirname(m.storyPath), wt)));
}

/** La sesión del único marcador de `wt`, o null (ninguno, varios, o los marcadores no se pudieron leer). */
function marcadorDe(ctx, wt) {
  if (ctx.ilegibles.length) return null;
  const deAca = marcadoresDe(ctx, wt);
  return deAca.length === 1 ? deAca[0].sid : null;
}

/** true, el motivo de una estacionada, o null. Lo lee open-runs.js si viene con el arnés; si no, por su archivo. */
function estacionadaDe(sid, m, home) {
  try {
    const lib = path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'open-runs.js');
    if (fs.existsSync(lib)) {
      const marca = require(lib).marcaDeEstacionada(sid, m, { home, avisar: () => {} });
      if (!marca) return null;
      return marca.kind === 'ilegible' ? 'su marca no se puede leer' : true;
    }
  } catch (e) { return `no pude ver si está estacionada (${e.message})`; }
  return fs.existsSync(path.join(stateDirOf(home), 'parked', `${String(sid).replace(/[/\\]/g, '_')}.json`)) || null;
}

/**
 * ¿La ejecución terminó? El estado de cierre de lib/run-close.js (sin pasos sin correr, sin controles en rojo ni sin
 * medir, con el pase cerrado y sin esperar a una persona) y el ok de guardar vigente (lib/save-ok.js).
 */
function terminada(m) {
  const lib = path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib');
  let rc, so;
  try { rc = require(path.join(lib, 'run-close.js')); so = require(path.join(lib, 'save-ok.js')); } catch (e) {
    return { ok: false, motivo: `no pude ver su estado (${(e && (e.code || e.message)) || 'error'})` };
  }
  try {
    const e = rc.estado(m);
    if (rc.abierta(e) || e.sinMedir.length || e.detenida) return { ok: false, motivo: rc.motivoDe(e) || 'abierta' };
    const v = so.vigente({ saveOk: m.saveOk });
    if (!v.ok) return { ok: false, motivo: `sin el ok de guardar vigente: ${v.motivo}` };
    return { ok: true };
  } catch (e) { return { ok: false, motivo: `no pude ver su estado (${e.message})` }; }
}

/**
 * Las aperturas y cierres de gates.log: `{ ok: true, lib, eventos }`, o `{ ok: false, error }` si no se pueden leer o
 * este archivo viaja sin skills/tycon-pipeline/scripts/lib/open-runs.js. Sin saber, ninguna carpeta se borra.
 */
function ejecucionesAbiertas(home) {
  const libPath = path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'open-runs.js');
  let lib;
  try { lib = require(libPath); } catch (e) {
    if (!e || e.code !== 'MODULE_NOT_FOUND') return { ok: false, error: `no pude cargar open-runs.js (${(e && (e.code || e.message)) || e})` };
    lib = lectorSuelto();
  }
  try {
    const r = lib.leerEventos(home);
    if (!r.ok && !r.ausente) return { ok: false, error: `gates.log: ${r.error}` };
    return { ok: true, lib, eventos: r.ok ? r.eventos : [] };
  } catch (e) { return { ok: false, error: e.code || e.message }; }
}

/**
 * Las dos preguntas sobre las ejecuciones abiertas, cada una con su motivo para no borrar o null. Lee el registro una vez,
 * y sólo si alguien pregunta. «Abierta» es la regla del arnés: el último evento de la sesión en gates.log es su apertura.
 *   · `adentro(wt, { salvo })`: una ejecución abierta con su carpeta en `wt`. `salvo` es la sesión cuya ejecución
 *     terminada se va a cerrar, que no cuenta como la de otra;
 *   · `enOtraCopia(repo, w)`: `w` es una copia de trabajo de una ejecución abierta en otra carpeta. No cuenta la
 *     que se borraría con su carpeta (`seBorraria`): dos copias de una historia terminada se cuidarían entre sí para
 *     siempre. `opciones` son las de `juzgarCarpeta`.
 */
function lectorDeAbiertas(home) {
  let leidas;
  let corridas;
  const leer = () => { if (leidas === undefined) leidas = ejecucionesAbiertas(home); return leidas; };
  const ciego = () => (leer().ok ? null : `no pude ver si tiene una ejecución abierta (${leer().error})`);
  return {
    adentro(wt, { salvo = null } = {}) {
      if (ciego()) return ciego();
      const a = leer().lib.abiertasDentro(wt, { eventos: leer().eventos }).abiertas.find((x) => !salvo || x.sesion !== salvo);
      return a ? `tiene una ejecución abierta (story ${a.story || '?'}, sesión ${a.sesion})` : null;
    },
    enOtraCopia(repo, w, opciones) {
      if (ciego()) return ciego();
      const { lib, eventos } = leer();
      if (corridas === undefined) corridas = eventos.filter((e) => e.name === 'run-open' && lib.vigente(e.sesion, { eventos }) === e).map((e) => corridaAbierta(e, lib));
      // la que está adentro de esta misma carpeta ya la juzgó `adentro`
      const otras = corridas.filter((c) => !inside(c.runDir, w.path));
      for (const c of otras) {
        const mismaRama = c.rama && c.rama === w.branch && (c.repos.some((x) => inside(x, repo) && inside(repo, x)) || c.sinUbicar.has(path.basename(repo).toLowerCase()));
        if (!mismaRama && ![w.branch, path.basename(w.path)].some((n) => c.nombra(n))) continue;
        if (!seBorraria(c, opciones)) return `es de una ejecución abierta en ${c.donde}: ${mismaRama ? 'su misma rama' : 'nombra su historia'} ${c.quien}`;
      }
      const rota = otras.find((c) => c.error);
      return rota ? `no pude ver si es de una ejecución abierta ${rota.quien}: ${rota.error}; hasta cerrarla no borro ninguna: marker.js clear-session ${rota.sesion}, con --lost si está perdida` : null;
    },
  };
}

/**
 * ¿La carpeta de la ejecución `c` también se borraría, con su marcador cerrado? Se juzga en seco como cualquier otra, sin
 * contar su propia ejecución ni las de otras copias. Un checkout principal, una carpeta que ya no está o una ejecución sin
 * su marcador, no: esa ejecución sigue abierta.
 */
function seBorraria(c, opciones) {
  if (marcadorDe(opciones.contexto(), c.raiz) !== c.sesion) return false;
  const repo = mainRepoOf(c.raiz);
  const w = repo && (listWorktrees(repo) || []).slice(1).find((x) => inside(c.raiz, x.path) && inside(x.path, c.raiz));
  const target = w && targetRef(repo);
  if (!target) return false;
  const res = { removed: [], trashed: [], kept: [], branchKept: [] };
  const abiertas = { adentro: (wt) => opciones.abiertas.adentro(wt, { salvo: c.sesion }), enOtraCopia: () => null };
  juzgarCarpeta({ repo, target, w }, { ...opciones, res, name: c.donde, dryRun: true, abiertas });
  return res.removed.length + res.trashed.length > 0;
}

/**
 * Lo que hace falta de una apertura para reconocer sus copias: su rama y sus repos (el suyo, el de la historia y los
 * hermanos que declaran, companion-repos.js), y `nombra(texto)`, si un nombre dice su historia. Con `error`, no se pudo
 * saber. `sinUbicar`: los tramos de la ruta de cada hermano declarado que no se encontró (dos repos con ese nombre, o una
 * copia que no está al lado de su repo): un repo que se llama así puede ser el hermano. Si su carpeta ya no está no es un
 * error: el registro no guarda la rama, y sólo quedan las que nombran su historia.
 */
function corridaAbierta(e, lib) {
  const c = { sesion: e.sesion, runDir: e.runDir, quien: `(story ${e.story || '?'}, sesión ${e.sesion})`, donde: 'una carpeta que ya no está', raiz: String(e.repo || e.runDir), rama: null, repos: [], sinUbicar: new Set(), nombra: () => false, error: null };
  try {
    const libs = path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib');
    const hermanos = require(path.join(libs, 'companion-repos.js'));
    const story = e.story ? String(e.story) : '';
    // `ABC-1.4` también se nombra `1.4`: las ramas suelen ir sin el prefijo del producto
    const numeros = story ? [story, story.replace(/^[a-z]+[._-](?=\d+[._-]\d)/i, '')] : [];
    c.nombra = (texto) => numeros.some((n) => hermanos.ramaNombraLaStory(texto, n) || branchNamesStory(texto, n));
    const rutas = [e.repo, e.runDir].filter((p) => typeof p === 'string' && path.isAbsolute(p));
    if (!rutas.length) throw new Error('su apertura no dice en qué carpeta está');
    // `throwIfNoEntry` sólo perdona que no exista: una que no se deja mirar tira
    const dir = rutas.find((p) => fs.statSync(p, { throwIfNoEntry: false }));
    if (!dir) return c;
    c.raiz = lib.raizDeGit(dir) || dir;
    c.donde = path.basename(c.raiz);
    const t = require(path.join(libs, 'work-id.js')).trabajoDe(dir);
    if (t.noMedido || t.fuera) throw new Error(t.problema);
    c.rama = t.rama || null;
    const onMissing = (m) => String(m).toLowerCase().split(/[\\/]/).forEach((tramo) => c.sinUbicar.add(tramo));
    if (c.rama) c.repos = hermanos.runRepos(dir, e.storyPath, { asDeclared: true, onMissing }).map(mainRepoOf).filter(Boolean);
  } catch (err) { c.error = String((err && err.message) || err).split('\n')[0]; }
  return c;
}

/**
 * La lectura de las aperturas cuando este archivo viaja suelto, sin open-runs.js (el banco lo copia solo): los renglones
 * `run-open` y `run-close` de gates.log, el último de cada sesión, y la carpeta adentro por prefijo de ruta.
 */
function lectorSuelto() {
  return {
    leerEventos(home) {
      let raw;
      try { raw = fs.readFileSync(path.join(stateDirOf(home || os.homedir()), 'gates.log'), 'utf8'); } catch (e) {
        return e && e.code === 'ENOENT' ? { ok: false, ausente: true } : { ok: false, error: (e && (e.code || e.message)) || 'error' };
      }
      const eventos = [];
      for (const l of raw.split('\n')) {
        if (!l.includes('"run-open"') && !l.includes('"run-close"')) continue;
        try { const o = JSON.parse(l); if (o && (o.name === 'run-open' || o.name === 'run-close') && o.sesion) eventos.push(o); } catch (_) { /* otro renglón */ }
      }
      return { ok: true, eventos };
    },
    vigente: (sid, { eventos }) => eventos.filter((e) => e.sesion === sid).pop() || null,
    abiertasDentro(carpeta, { eventos = [] } = {}) {
      const ultimo = new Map();
      for (const e of eventos) ultimo.set(e.sesion, e);
      const abiertas = [...ultimo.values()].filter((e) => e.name === 'run-open' && e.runDir && inside(e.runDir, carpeta))
        .map((e) => ({ sesion: e.sesion, story: e.story != null ? String(e.story) : null, runDir: e.runDir }));
      return { ok: true, abiertas };
    },
  };
}

function names(list) {
  const shown = list.slice(0, MAX_NAMES).join(', ');
  return list.length > MAX_NAMES ? `${shown} y ${list.length - MAX_NAMES} más` : shown;
}

/** La línea del arranque; null si no hay nada que decir. Con `sinNombrar`, sin las que quedaron ni las sin revisar. */
function startupLine(res, dryRun, { sinNombrar = false } = {}) {
  const parts = [];
  if (res.removed.length) parts.push(`${dryRun ? 'borraría' : 'borré'} ${res.removed.length} ya mergeada(s) (${names(res.removed)})`);
  const trashed = res.trashed || [];
  if (trashed.length) parts.push(`${dryRun ? 'mandaría' : 'mandé'} a la Papelera ${trashed.length} ya mergeada(s) con archivos que git no guarda (${names(trashed)})`);
  if (!sinNombrar && res.kept.length) parts.push(`no toqué ${res.kept.length} con trabajo: ${names(res.kept.map((k) => `${k.name} (${k.why})`))}`);
  if (res.branchKept.length) parts.push(`la rama quedó en ${names(res.branchKept)} (git branch -d no la soltó)`);
  if (!sinNombrar && res.unreadable.length) parts.push(`sin revisar: ${names(res.unreadable)}`);
  return parts.length ? `carpetas de trabajo: ${parts.join(' · ')}. Apagar: TYCON_WORKTREE_SWEEP=0` : null;
}

/** La línea de las ramas remotas ya entradas y de las referencias sacadas, o null. */
function branchesLine(b) {
  if (!b || (!b.total && !b.pruned)) return null;
  const partes = [];
  if (b.pruned) partes.push(`saqué ${b.pruned} referencia(s) de ramas que el servidor ya no tiene (la lista, en ${PRUNED_DIR} de la carpeta del estado)`);
  if (b.total) {
    const cuenta = b.repos.filter((r) => r.n).map((r) => `${path.basename(r.repo)}: ${r.n}`).join(', ');
    const comandos = b.repos.filter((r) => r.n).map((r) => `git -C "${r.repo}" for-each-ref --merged ${r.target} --format='%(refname:lstrip=3)' refs/remotes/origin | grep -v -x -e HEAD -e ${r.target.replace(/^origin\//, '')} | xargs -n 50 git -C "${r.repo}" push origin --delete`);
    partes.push(`${b.total} rama(s) remota(s) ya entrada(s) a main que el servidor no borró (${cuenta}). Para borrarlas: ${comandos.join(' ; ')}`);
  }
  return `ramas: ${partes.join(' · ')}`;
}

const PRUNED_DIR = 'remote-refs-pruned';
const PRUNED_KEEP_MS = 30 * 24 * 60 * 60 * 1000;
const ORIGIN = 'refs/remotes/origin/';

/**
 * Saca las referencias `origin/*` de ramas que el servidor ya no tiene (T-2176): un clon que sólo trae junta miles, y
 * `git remote prune` falla entero en macOS y Windows si dos ramas sólo difieren en una mayúscula (traba las dos a la vez).
 * Nunca saca origin/HEAD, la rama por defecto, la que sigue una rama local ni la de una carpeta de trabajo. Antes guarda
 * la lista «commit rama» en `<estado>/remote-refs-pruned/` (las de más de 30 días se borran); una se vuelve con
 * `git update-ref refs/remotes/origin/<rama> <commit>`. Sin red o con un error no saca nada: `{ n, error }`.
 */
function pruneGoneRefs(repo, home, now = Date.now()) {
  const vivo = git(repo, ['ls-remote', '--heads', 'origin'], FETCH_TIMEOUT_MS);
  if (!vivo.ok) return { n: 0, error: `no pude ver las ramas del servidor (${vivo.err.split('\n')[0] || 'sin motivo'})` };
  const enServidor = new Set(vivo.out.split('\n').map((l) => (l.split('\t')[1] || '').replace(/^refs\/heads\//, ORIGIN)));
  // `vivas`: el conteo semanal no cuenta como «el servidor no borró» la que el servidor ya no tiene
  return { ...sacarViejas(repo, home, now, enServidor), vivas: enServidor };
}

/** La parte de `pruneGoneRefs` que saca, con las ramas que el servidor tiene (`enServidor`) ya leídas. */
function sacarViejas(repo, home, now, enServidor) {
  const target = targetRef(repo);
  // un servidor que no muestra su rama por defecto no es una lista en la que confiar
  if (!target || !enServidor.has(`refs/remotes/${target.name}`)) return { n: 0, error: 'el servidor no muestra su rama por defecto' };
  const cuidadas = new Set([`${ORIGIN}HEAD`, `${ORIGIN}main`, `refs/remotes/${target.name}`]);
  const sigue = git(repo, ['for-each-ref', '--format=%(upstream)', 'refs/heads']);
  const copias = listWorktrees(repo);
  const locales = git(repo, ['for-each-ref', '--format=%(objectname) %(refname)', 'refs/remotes/origin']);
  if (!sigue.ok || !copias || !locales.ok) return { n: 0, error: 'no pude leer sus ramas locales, sus carpetas o sus referencias' };
  for (const u of sigue.out.split('\n')) cuidadas.add(u);
  for (const w of copias) if (w.branch) cuidadas.add(ORIGIN + w.branch);
  const todas = locales.out.split('\n').filter(Boolean).map((l) => ({ sha: l.slice(0, l.indexOf(' ')), ref: l.slice(l.indexOf(' ') + 1) }));
  const fuera = todas.filter((x) => !enServidor.has(x.ref) && !cuidadas.has(x.ref));
  if (!fuera.length) return { n: 0 };
  // otra sesión de git que está escribiendo las referencias tiene su candado: se deja para la vuelta siguiente
  const ocupado = (r) => /\.lock'?: File exists|Unable to create '[^']*\.lock'/.test(r.err);
  // para el disco de macOS y Windows, dos nombres que sólo difieren en una mayúscula son el mismo archivo: sacar uno
  // suelto se lleva el otro. Con todas juntas en packed-refs no hay archivo, y cada uno del par va en otra tanda
  const clave = (x) => x.ref.toLowerCase();
  const usos = new Map();
  for (const x of todas) usos.set(clave(x), (usos.get(clave(x)) || 0) + 1);
  if (fuera.some((x) => usos.get(clave(x)) > 1)) {
    const p = git(repo, ['pack-refs', '--all']);
    if (!p.ok) return ocupado(p) ? { n: 0, later: true } : { n: 0, error: `git pack-refs no anduvo (${p.err.split('\n')[0] || 'sin motivo'})` };
  }
  // sin la lista escrita y releída, no se saca nada: es lo único que permite volver una
  const dir = path.join(stateDirOf(home), PRUNED_DIR);
  try {
    fs.mkdirSync(dir, { recursive: true });
    for (const f of fs.readdirSync(dir)) { const p = path.join(dir, f); if (now - fs.statSync(p).mtimeMs > PRUNED_KEEP_MS) fs.rmSync(p, { force: true }); }
    const fecha = new Date(now).toISOString();
    // la marca de la ruta: dos repos con el mismo nombre en la misma pasada no se pisan la lista
    const marca = require('crypto').createHash('sha1').update(repo).digest('hex').slice(0, 8);
    const lista = path.join(dir, `${fecha.replace(/[:.]/g, '-')}-${path.basename(repo)}-${marca}.txt`);
    const texto = `# ${repo} ${fecha}\n${fuera.map((x) => `${x.sha} ${x.ref.slice(ORIGIN.length)}`).join('\n')}\n`;
    fs.writeFileSync(lista, texto);
    if (fs.readFileSync(lista, 'utf8') !== texto) throw new Error('la lista releída no es la escrita');
  } catch (e) { return { n: 0, error: `no pude guardar la lista (${(e && (e.code || e.message)) || 'error'})` }; }
  const tandas = [];
  const vistas = new Map();
  for (const x of fuera) { const k = vistas.get(clave(x)) || 0; vistas.set(clave(x), k + 1); (tandas[k] = tandas[k] || []).push(x); }
  let n = 0;
  let error = null;
  let later = false;
  for (const t of tandas) {
    const r = git(repo, ['update-ref', '--stdin'], FETCH_TIMEOUT_MS, t.map((x) => `delete ${x.ref} ${x.sha}\n`).join(''));
    if (r.ok) n += t.length; else if (ocupado(r)) later = true; else error = error || `git no las quiso sacar (${r.err.split('\n')[0] || 'sin motivo'})`;
  }
  return { n, ...(error ? { error } : {}), ...(later ? { later } : {}) };
}

/**
 * Una vez por semana: trae las ramas del servidor (`fetch`, sin pedir clave), saca las referencias de las que ya no
 * están (`pruneGoneRefs`) y cuenta las remotas ya entradas. Un repo que no se pudo traer no se toca ni se cuenta esa
 * vez. `null` si no tocaba o si no pudo hacer nada en ninguno; el sello, sólo si contó alguno.
 */
function countBranches(repos, home, now = Date.now()) {
  const sello = path.join(stateDirOf(home), BRANCH_STAMP_NAME);
  try { if (now - fs.statSync(sello).mtimeMs < BRANCH_EVERY_MS) return null; } catch (_) { /* sin sello: toca */ }
  const out = { total: 0, repos: [], skipped: [], pruned: 0, pruneErrors: [] };
  for (const repo of repos) {
    // sin --prune: el de git saca también la que sigue una rama local, y se traba con el par de mayúsculas
    const f = git(repo, ['fetch', '--quiet', 'origin'], FETCH_TIMEOUT_MS);
    if (!f.ok) { out.skipped.push(path.basename(repo)); continue; }
    const p = pruneGoneRefs(repo, home, now);
    out.pruned += p.n;
    if (p.error) out.pruneErrors.push(`${path.basename(repo)}: ${p.error}`);
    if (p.later) out.pruneLater = true;
    const target = targetRef(repo);
    if (!target) { out.skipped.push(path.basename(repo)); continue; }
    const r = git(repo, ['for-each-ref', '--merged', target.sha, '--format=%(refname)', 'refs/remotes/origin']);
    if (!r.ok) { out.skipped.push(path.basename(repo)); continue; }
    const propia = `refs/remotes/${target.name}`;
    const n = r.out.split('\n').filter((x) => x && x !== propia && x !== 'refs/remotes/origin/HEAD' && (!p.vivas || p.vivas.has(x))).length;
    out.repos.push({ repo, target: target.name, n });
    out.total += n;
  }
  // lo que quedó para la vuelta siguiente no sella la semana: la próxima pasada lo intenta de nuevo
  if (out.repos.length && !out.pruneLater) { try { fs.mkdirSync(path.dirname(sello), { recursive: true }); fs.writeFileSync(sello, new Date(now).toISOString() + '\n'); } catch (_) { /* sin sello: se cuenta de nuevo */ } }
  return out.repos.length || out.pruned || out.pruneErrors.length ? out : null;
}

/** Las horas de quietud: `maintenance.worktree_idle_hours` (o su variable); si el lector no está o falla, la variable o 4. */
function idleHours(env = process.env) {
  const lib = path.join(__dirname, '..', 'lib', 'tycon-config.js');
  try {
    if (fs.existsSync(lib)) {
      const tc = require(lib);
      const r = tc.leerParaHook({});
      if (r.ok) return tc.mantenimiento(r.config).worktree_idle_hours.value;
    }
  } catch (_) { /* fail-open: la variable o el de fábrica */ }
  const hours = Number(env.TYCON_WORKTREE_SWEEP_IDLE_HOURS);
  return env.TYCON_WORKTREE_SWEEP_IDLE_HOURS !== undefined && env.TYCON_WORKTREE_SWEEP_IDLE_HOURS !== '' && Number.isFinite(hours) && hours >= 0 ? hours : 4;
}

/** El candado de la pasada: `'taken'`, `'busy'` (otra viva) o `'error'`. El de un proceso muerto, viejo o ilegible se pisa. */
function takeLock(file) {
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); } catch (_) { return 'error'; }
  for (let i = 0; i < 2; i++) {
    try {
      const fd = fs.openSync(file, 'wx');
      fs.writeSync(fd, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
      fs.closeSync(fd);
      return 'taken';
    } catch (e) {
      if (!e || e.code !== 'EEXIST') return 'error';
      let held = null;
      try { held = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { held = null; }
      const age = held && typeof held.at === 'string' ? Date.now() - Date.parse(held.at) : Infinity;
      if (held && Number.isInteger(held.pid) && pidAlive(held.pid) && age < LOCK_STALE_MS) return 'busy';
      // uno ilegible y recién hecho puede ser el de otra pasada que todavía no escribió su pid: se respeta un rato
      if (!held) { try { const st = fs.statSync(file); if (st.isFile() && Date.now() - st.mtimeMs < LOCK_FRESH_MS) return 'busy'; } catch (_) { /* ya no está */ } }
      // lo que no es un candado válido (también una carpeta con ese nombre) se saca: si no, ninguna pasada corre más
      try { fs.rmSync(file, { force: true, recursive: true }); } catch (_) { return 'error'; }
    }
  }
  return 'busy';
}
function releaseLock(file) {
  try { const held = JSON.parse(fs.readFileSync(file, 'utf8')); if (held && held.pid === process.pid) fs.rmSync(file, { force: true }); } catch (_) { /* nada */ }
}

function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return null; } }
function writeAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data) + '\n');
  fs.renameSync(tmp, file);
}
const today = (now = new Date()) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

/**
 * Lo que dice el arranque de la pasada anterior, una vez: lo borrado siempre; lo que quedó y lo sin revisar, una vez
 * por día; las ramas, cuando se contaron. Marca el resultado como mostrado.
 */
function takeNotice(home) {
  const estado = stateDirOf(home);
  const file = path.join(estado, RESULT_NAME);
  const res = readJson(file);
  if (!res || res.shown === true) return [];
  const diaFile = path.join(estado, NOTICE_DAY_NAME);
  let dia = null;
  try { dia = fs.readFileSync(diaFile, 'utf8').trim(); } catch (_) { dia = null; }
  const hayNombres = Boolean(res.kept.length || res.unreadable.length);
  const nombrar = hayNombres && dia !== today();
  const lines = [startupLine(res, false, { sinNombrar: !nombrar }), branchesLine(res.branches)].filter(Boolean);
  // una pasada de fondo pudo escribir otro resultado en el medio: se marca sólo si sigue siendo el mismo
  const again = readJson(file);
  if (!again || again.at !== res.at) return lines;
  try { writeAtomic(file, { ...again, shown: true }); } catch (_) { return []; }   // sin poder marcarlo, mejor callar que repetir
  if (nombrar) { try { fs.writeFileSync(diaFile, today() + '\n'); } catch (_) { /* mañana se repite: no es grave */ } }
  return lines;
}

/** Lanza la pasada desprendida y vuelve. Nunca tira. */
function launch(max) {
  try {
    const child = spawn(process.execPath, [__filename, '--pass', ...(max ? ['--max', String(max)] : [])], { detached: true, stdio: 'ignore', windowsHide: true, env: process.env });
    child.on('error', () => { /* fail-open: la próxima sesión lo intenta de nuevo */ });
    child.unref();
  } catch (_) { /* fail-open */ }
}

/** Una pasada de fondo: con el candado, desde el cursor, y el conteo semanal de ramas. Deja el resultado escrito. */
function pass({ home, cwd, max }) {
  const estado = stateDirOf(home);
  const lock = path.join(estado, LOCK_NAME);
  if (takeLock(lock) !== 'taken') return null;
  try {
    let cursor = '';
    try { cursor = fs.readFileSync(path.join(estado, CURSOR_NAME), 'utf8').trim(); } catch (_) { cursor = ''; }
    const repos = knownRepos(cwd);
    const res = sweep({ repos, cwd, idleMs: idleHours() * 60 * 60 * 1000, home, max: max || MAX_PER_PASS, cursor });
    try { fs.writeFileSync(path.join(estado, CURSOR_NAME), res.cursor + '\n'); } catch (_) { /* sin cursor: empieza de nuevo */ }
    const branches = countBranches(repos, home);
    const { cursor: _c, ...guardar } = res;
    const kept = guardar.kept.map(({ name, why }) => ({ name, why }));
    // lo que borró una pasada anterior que ningún arranque mostró no se pierde: se suma
    const antes = readJson(path.join(estado, RESULT_NAME));
    if (antes && antes.shown === false) {
      const juntar = (a, b) => [...new Set([...(Array.isArray(a) ? a : []), ...b])];
      guardar.removed = juntar(antes.removed, guardar.removed);
      guardar.trashed = juntar(antes.trashed, guardar.trashed);
      guardar.branchKept = juntar(antes.branchKept, guardar.branchKept);
    }
    writeAtomic(path.join(estado, RESULT_NAME), { at: new Date().toISOString(), ...guardar, kept, branches: branches || (antes && antes.shown === false ? antes.branches || null : null), shown: false });
    try { fs.writeFileSync(path.join(estado, STAMP_NAME), new Date().toISOString() + '\n'); } catch (_) { /* nada */ }
    return res;
  } finally { releaseLock(lock); }
}

/**
 * Una sola carpeta de trabajo cuyo trabajo terminó (el cierre de una sesión, el cuidador al ver entrar su pedido): trae
 * origin (`fetch: true`, con tope) y, si su HEAD ya está en origin/main y no tiene nada sin guardar, la manda a la
 * Papelera, con las mismas protecciones que el barrido (sin la sesión `salvoSesion`, la que se está cerrando). No la
 * borra nunca. `{ trashed: true, dest }` o `{ trashed: false, why }` (sin `why`, no era una carpeta de trabajo: el
 * checkout principal o una que no es de git).
 */
function trashIfEntered(dir, { home = os.homedir(), cwd = process.cwd(), fetch = true, salvoSesion = null, now = Date.now(), dryRun = false } = {}) {
  if (process.env.TYCON_WORKTREE_SWEEP === '0') return { trashed: false, why: 'el barrido está apagado (TYCON_WORKTREE_SWEEP=0)' };
  if (!dir || !fs.existsSync(dir)) return { trashed: false, why: 'la carpeta ya no está' };
  const repo = mainRepoOf(dir);
  if (!repo) return { trashed: false };
  const list = listWorktrees(repo);
  if (!list) return { trashed: false, why: `no pude listar las carpetas de ${path.basename(repo)}` };
  const w = list.slice(1).find((x) => inside(dir, x.path) && inside(x.path, dir));
  // un puesto fijo (work-slots.js), bloqueado o no: se reusa, no es de una sesión
  if (!w || w.locked || esPuesto(repo, w.path)) return { trashed: false };
  if (fetch) git(repo, ['fetch', '--quiet', 'origin'], ONE_FETCH_TIMEOUT_MS);
  const target = targetRef(repo);
  if (!target) return { trashed: false, why: `${path.basename(repo)} no tiene origin/main` };
  const res = { removed: [], trashed: [], kept: [], branchKept: [], checked: 1, unreadable: [], dest: {} };
  let ctx;
  const contexto = () => { if (ctx === undefined) ctx = leerContexto(home); return ctx; };
  const abiertas = lectorDeAbiertas(home);
  const name = path.basename(w.path);
  try {
    juzgarCarpeta({ repo, target, w }, { res, name, cwd, story: null, idleMs: 0, now, dryRun, home, abiertas, contexto, papelera: 'siempre', sinEspera: true, salvoSesion });
  } catch (e) { return { trashed: false, why: `no pude juzgarla (${(e && e.message) || e})` }; }
  if (res.trashed.length) return { trashed: true, dest: res.dest[name] || null, ...(res.branchKept.length ? { branchKept: res.branchKept[0] } : {}) };
  return { trashed: false, why: res.kept.length ? res.kept[0].why : 'no la toqué' };
}

function storyLines(res, story, dryRun) {
  const lines = [];
  if (!res.checked && !res.unreadable.length) return [`carpetas de trabajo de la story ${story}: ninguna`];
  for (const n of res.removed) lines.push(`${dryRun ? 'borraría' : 'borrada'}: ${n}`);
  for (const n of res.trashed || []) lines.push(`${dryRun ? 'a la Papelera iría' : 'a la Papelera'}: ${n}`);
  for (const k of res.kept) lines.push(`no la toqué: ${k.name} — ${k.why}`);
  for (const b of res.branchKept) lines.push(`la rama ${b} quedó (git branch -d no la soltó)`);
  for (const u of res.unreadable) lines.push(`sin revisar: ${u}`);
  return lines;
}

function arg(name) { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; }

function main() {
  if (process.env.TYCON_WORKTREE_SWEEP === '0' || process.env.TYCON_EVAL_SANDBOX === '1') return 0;
  const story = arg('--story');
  const dryRun = process.argv.includes('--dry-run');
  const json = process.argv.includes('--json');
  const cwd = process.cwd();
  if (story) {
    const res = sweep({ repos: knownRepos(cwd), cwd, story, dryRun, fetch: true });
    if (json) process.stdout.write(JSON.stringify({ story, dryRun, ...res }, null, 2) + '\n');
    else process.stdout.write(storyLines(res, story, dryRun).join('\n') + '\n');
    return 0;
  }
  const home = os.homedir();
  // una casa de prueba (la HOME no es la de la cuenta, según el sistema) no barre al arrancar ni de fondo: las carpetas
  // de trabajo son de la máquina, no de la casa. Sin saber la carpeta de la cuenta, como siempre. La pasada pedida a mano
  // (--force, --dry-run, --story) no cambia. Ver scripts/lib/sandbox-home.js
  if (!process.argv.includes('--force') && !dryRun) {
    try { if (require(path.join(__dirname, '..', 'lib', 'sandbox-home.js')).isSandboxHome(home)) return 0; } catch (_) { /* sin el ayudante: como siempre */ }
  }
  const maxArg = Number(arg('--max'));
  const max = Number.isInteger(maxArg) && maxArg > 0 ? maxArg : 0;
  // la pasada de fondo que lanza el arranque (con --dry-run, la prueba sin borrar de abajo)
  if (process.argv.includes('--pass') && !dryRun) { pass({ home, cwd, max }); return 0; }
  // la pasada de todas, ahora, diciendo qué hizo (y la prueba sin borrar)
  if (process.argv.includes('--force') || dryRun) {
    const lock = path.join(stateDirOf(home), LOCK_NAME);
    const got = dryRun ? 'taken' : takeLock(lock);
    if (got === 'busy') { process.stdout.write('carpetas de trabajo: otra pasada está corriendo en esta máquina; probá de nuevo cuando termine\n'); return 0; }
    try {
      const res = sweep({ repos: knownRepos(cwd), cwd, idleMs: idleHours() * 60 * 60 * 1000, dryRun, home });
      const line = startupLine(res, dryRun);
      if (json) process.stdout.write(JSON.stringify({ dryRun, ...res }, null, 2) + '\n');
      else if (line) process.stdout.write(line + '\n');
    } finally { if (!dryRun) releaseLock(lock); }
    return 0;
  }
  // el hook: lo que dejó la pasada anterior, y la de esta sesión de fondo, sin esperarla
  for (const line of takeNotice(home)) process.stdout.write(line + '\n');
  launch(max);
  return 0;
}

/**
 * El renglón que suma el cierre de una sesión (coordination.js close) sobre su carpeta: la manda a la Papelera con
 * `trashIfEntered` si su trabajo entró a main, y dice qué pasó. Vacío si no era una carpeta de trabajo. Nunca tira: el
 * cierre ya pasó, y una falla acá sólo se cuenta. `trashFolder` reemplaza a `trashIfEntered` en las pruebas.
 */
function closedFolderNote(dir, { trashFolder = null, ...opts } = {}) {
  const cut = (s, max) => Array.from(String(s).replace(/\s+/g, ' ').replace(/[<>]/g, '')).slice(0, max).join('');
  let r;
  try { r = (typeof trashFolder === 'function' ? trashFolder : trashIfEntered)(dir, opts); } catch (e) {
    return ` No pude ver si su carpeta va a la Papelera (${cut((e && e.message) || String(e), 120)}).`;
  }
  if (r && r.trashed) return ` Su carpeta fue a la Papelera${r.dest ? ` (${r.dest})` : ''}: su trabajo ya está en main.`;
  return r && r.why ? ` Su carpeta quedó: ${cut(r.why, 160)}.` : '';
}

if (require.main === module) {
  try { main(); } catch (_) { /* un hook de arranque nunca frena una sesión */ }
  process.exit(0);
}

module.exports = { sweep, trashIfEntered, closedFolderNote, knownRepos, listWorktrees, branchNamesStory, startupLine };
