#!/usr/bin/env node
'use strict';
// el piso de Node: con uno viejo, este guion se vuelve a lanzar con el Node del arnés o lo dice en una línea
if (require.main === module) { try { require('./node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
/**
 * session-copies.js — las copias de prueba que dejó una sesión de fondo ya terminada: borra de ellas lo que está guardado
 * en un servidor, y nada más. Lo llama el barrido del arranque (scripts/hooks/temp-sweep.js).
 *
 * ── POR QUÉ EXISTE ───────────────────────────────────────────────────────────────────────────────────────────────
 * Claude Code guarda cada sesión de fondo en `<carpeta de Claude Code>/jobs/<id>/`, con una carpeta `tmp` para sus
 * archivos de paso, y no la vacía cuando la sesión termina: se va recién con la sesión entera. Ahí las sesiones arman
 * copias del repo de más de 100 MB para probar, y con decenas de sesiones por semana llenan el disco. Casi todo lo que
 * pesa una copia ya está en el servidor: lo propio son unos pocos archivos.
 *
 * ── QUÉ MIRA ─────────────────────────────────────────────────────────────────────────────────────────────────────
 *   · Las copias: una carpeta dentro de `tmp`, a cualquier altura, con un `.git`, un `.gitignore` o un `.gitattributes`
 *     en su raíz, o un repo de git sin archivos («bare»), de `MIN_BYTES` o más.
 *   · Los `.tar` sueltos de `tmp`, de `MIN_BYTES` o más.
 * Las carpetas de registros, capturas y notas no son copias, y los demás archivos sueltos no se miran. Tampoco la ficha de
 * la sesión ni su conversación: `relaunch` anda igual.
 *
 * ── CUÁNDO ───────────────────────────────────────────────────────────────────────────────────────────────────────
 * Todo esto a la vez, sobre la carpeta de `tmp` donde está la copia:
 *   · la sesión está `done`, `stopped` o `failed`, y su ficha no cambió en el plazo (48 horas, nunca menos);
 *   · la sesión no tiene un proceso vivo ni un marcador del arnés abierto;
 *   · nada de la carpeta cambió en el plazo, no tiene sockets y nadie más que el usuario la alcanza (`inspect`);
 *   · ningún proceso vivo la usa, y no es la carpeta de trabajo de una sesión que se puede retomar.
 *
 * ── QUÉ ESTÁ GUARDADO EN UN SERVIDOR ─────────────────────────────────────────────────────────────────────────────
 * Un contenido cuya huella, calculada como la calcula git, está en el historial de la rama principal de un remoto de
 * servidor, según los clones donde trabajaron las sesiones. Lo demás se trata como único:
 *   · una rama de trabajo no cuenta: se puede borrar en el servidor y el clon no se entera;
 *   · un remoto que es una carpeta de la máquina no cuenta;
 *   · lo que dice la copia sobre su propio remoto no cuenta: un laboratorio puede haberlo cambiado para una prueba.
 * Una copia se compara sólo con el clon de donde salió: el que conoce el commit donde está parada o, sin él, el que tiene
 * al menos la mitad de sus archivos. Si no hay ninguno (un producto o una herramienta donde no trabajó ninguna sesión), no se
 * sabe qué está subido: queda entera, y se dice.
 * No sale a la red. Un clon desactualizado, o un git que no contesta, hacen que se sepa menos, y entonces se borra menos.
 *
 * ── QUÉ BORRA Y QUÉ QUEDA ────────────────────────────────────────────────────────────────────────────────────────
 *   · Un archivo de la copia se borra si su contenido está en un servidor. Si no, queda en su lugar. Queda siempre un
 *     `.patch`, un `.diff` y el archivo que git ve cambiado respecto del último commit, aunque ese contenido exista en otro
 *     lado. En una copia sin ningún commit (`git init`) git ve todo cambiado, y vale sólo el contenido.
 *   · El `.git` se borra si todos sus commits están en un servidor (también los del registro de movimientos y los
 *     guardados con stash), lo preparado para el próximo commit está en un servidor o quedó en su lugar, no tiene adentro
 *     nada que no sea de git y ninguna otra carpeta depende de él. Si un repo de la copia tiene que quedar, quedan todos.
 *   · Si git no contesta sobre un repo de la copia, la copia queda entera.
 *   · Un `.tar` se borra entero si todo lo de adentro está en un servidor; si falta algo, queda entero. Se lee sin
 *     descomprimirlo en el disco.
 * Una copia recortada queda con una nota (`NOTE`) que dice cuándo, por qué y cómo rearmarla. La nota se escribe antes de
 * borrar el primer archivo: un corte a la mitad se rearma igual que una pasada completa. Una pasada que no llega a mirar todo
 * dice por qué sesión seguir (`next`), y la próxima empieza ahí.
 *
 * Límites conocidos: borrar la carpeta de trabajo de un repo deja su anotación en ese repo, que git limpia solo; con un
 * `.git` se van su configuración local y lo que ya no alcanza ninguna rama ni registro; y no ve un clon de otra sesión
 * que comparte los objetos de esta copia (`git clone --shared`).
 *
 * Uso: node session-copies.js rebuild <carpeta de la copia> [--repo <clon>]     vuelve a poner lo que la nota dice que se
 *      sacó, con el contenido del clon. No pisa ningún archivo. Sale 0 · 1 si algo no se pudo poner · 2 mal uso.
 * Casos: scripts/tests/session-copies.test.js
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { runGit, sinGitDelPadre } = require('./clean-git-env.js');

const NOTE = 'COPIA-RECORTADA.md';
const ENDED = new Set(['done', 'stopped', 'failed']);
const JOB_NAME = /^[0-9a-f]{8}$/;
// la nota también: una pasada cortada puede haberse llevado ya los demás
const COPY_MARKS = ['.git', '.gitignore', '.gitattributes', NOTE];
const PATCH = /\.(patch|diff)$/i;
const MIN_IDLE_MS = 48 * 60 * 60 * 1000;
const MIN_BYTES = 5 * 1024 * 1024;
// un archivo más grande queda: para calcular su huella hay que tenerlo entero en memoria
const MAX_HASHED = 256 * 1024 * 1024;
// leer el historial entero de un repo grande tarda decenas de segundos
const GIT_CAP_MS = 2 * 60 * 1000;
const GIT_BUFFER = 1024 * 1024 * 1024;
const LIVE_FRESH_MS = 15 * 1000;
// lo que git guarda en su carpeta. Otra cosa ahí adentro (una mezcla a medias, submódulos, LFS, una nota) hace que quede
const GIT_OWN = new Set(['HEAD', 'ORIG_HEAD', 'FETCH_HEAD', 'AUTO_MERGE', 'COMMIT_EDITMSG', 'MERGE_MSG', 'SQUASH_MSG', 'TAG_EDITMSG', 'config',
  'description', 'index', 'packed-refs', 'shallow', 'objects', 'refs', 'logs', 'info', 'hooks', 'branches', 'worktrees', 'gc.log']);

const fold = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
function inside(p, dir) {
  const a = fold(path.resolve(p));
  const b = fold(path.resolve(dir));
  return a === b || a.startsWith(b.endsWith(path.sep) ? b : b + path.sep);
}

const blobId = (buf) => crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');
const EMPTY = blobId(Buffer.alloc(0));

/** git en `repo`, sin red, sin escribir el índice y sin buscar un repo más arriba: `{ ok, status, out }`. */
function gitIn(repo, args, { cap = GIT_CAP_MS, binary = false, input } = {}) {
  const env = sinGitDelPadre({ GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_CEILING_DIRECTORIES: path.dirname(repo) });
  const r = runGit(repo, ['-c', 'core.fsmonitor=false', ...args], { env, timeout: cap, maxBuffer: GIT_BUFFER, binary, input });
  return { ok: r.ok, status: r.status, out: r.ok ? r.raw : '' };
}
const lines = (text) => text.split('\n').filter(Boolean);

// ── Lo que está en un servidor ────────────────────────────────────────────────────────────────────────────────────

/** Las ramas principales que `repo` bajó de un servidor; `[]` si no tiene o git no contesta. */
function mainBranches(repo, git) {
  const r = git(repo, ['config', '--get-regexp', '^remote\\..*\\.url$']);
  const found = lines(r.out).map((l) => /^remote\.(.+)\.url (.+)$/.exec(l)).filter(Boolean);
  const servers = found.filter((m) => /^(https?|ssh|git):\/\//.test(m[2]) || /^[\w.-]+@[\w.-]+:/.test(m[2]));
  const out = [];
  for (const name of new Set(servers.map((m) => m[1]))) {
    const said = git(repo, ['symbolic-ref', '--quiet', `refs/remotes/${name}/HEAD`]).out.trim();
    const ref = [said, `refs/remotes/${name}/main`, `refs/remotes/${name}/master`].find((x) => x.startsWith(`refs/remotes/${name}/`) && git(repo, ['rev-parse', '--quiet', '--verify', `${x}^{commit}`]).ok);
    if (ref) out.push(ref);
  }
  return out;
}

/**
 * Lo guardado en un servidor según los clones de `folders`: por cada clon, `{ repo, tip, ids }`, su carpeta de git, el
 * commit de cada rama principal contra la que se compara y la huella de todos los commits y contenidos de su historial.
 */
function uploadedContents(folders, git) {
  const clones = [];
  const seen = new Set();
  for (const folder of new Set(folders)) {
    if (!fs.existsSync(folder)) continue;
    const repo = git(folder, ['rev-parse', '--path-format=absolute', '--git-common-dir']).out.trim();
    if (!repo || seen.has(repo)) continue;
    seen.add(repo);
    const refs = mainBranches(repo, git);
    if (!refs.length) continue;
    // por commit y no por rama: una bajada en el medio movería la rama, y lo que se dice tiene que ser lo que se comparó
    const tips = refs.map((ref) => ({ ref, commit: git(repo, ['rev-parse', '--verify', `${ref}^{commit}`]).out.trim() })).filter((t) => t.commit);
    const all = tips.length ? git(repo, ['rev-list', '--objects', '--no-object-names', ...tips.map((t) => t.commit)]) : { ok: false };
    if (all.ok) clones.push({ repo, tip: tips.map((t) => `${t.ref.replace(/^refs\/remotes\//, '')} ${t.commit}`).join(', '), ids: new Set([EMPTY, ...lines(all.out)]) });
  }
  return clones;
}

/**
 * Las huellas con que git puede tener guardado `buf`: `{ id }`, y `unix`, la del mismo texto con los renglones de Unix. En
 * Windows, git escribe los archivos con otros renglones que los que guarda; vale sólo si la vuelta da lo mismo.
 */
function printsOf(buf) {
  const id = blobId(buf);
  if (!buf.includes('\r\n')) return { id };
  const text = buf.toString('latin1');
  const unix = text.replace(/\r\n/g, '\n');
  return unix.replace(/\n/g, '\r\n') === text ? { id, unix: blobId(Buffer.from(unix, 'latin1')) } : { id };
}

/** Cómo está guardado algo con esas huellas: `{ id }`, `{ id, crlf: true }` con los renglones de Unix, o null si es único. */
function storedAs(prints, ids) {
  if (ids.has(prints.id)) return { id: prints.id };
  return prints.unix && ids.has(prints.unix) ? { id: prints.unix, crlf: true } : null;
}

// ── Las sesiones ──────────────────────────────────────────────────────────────────────────────────────────────────

/** La ficha de una sesión de fondo: `{ id, state, at, sessions, cwds, places }`, o `{ id, problem }` si no se pudo leer. */
function readJob(jobsDir, id) {
  const file = path.join(jobsDir, id, 'state.json');
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    const said = Date.parse(j.updatedAt);
    if (typeof j.state !== 'string' || !Number.isFinite(said)) return { id, problem: 'su ficha no dice en qué estado está o desde cuándo' };
    const flags = Array.isArray(j.respawnFlags) ? j.respawnFlags.map((f) => String(f).replace(/^--[\w-]+=/, '')) : [];
    const folders = (list) => list.filter((p) => typeof p === 'string' && path.isAbsolute(p));
    return {
      id,
      state: j.state,
      // la hora que dice la ficha y la del archivo: vale la más nueva
      at: Math.max(said, fs.statSync(file).mtimeMs),
      sessions: [j.sessionId, j.resumeSessionId].filter((s) => typeof s === 'string' && s),
      cwds: folders([j.cwd, j.originCwd]),
      // lo que necesita para volver a arrancar: su carpeta y las que nombran sus opciones
      places: folders([j.cwd, j.originCwd, j.worktreePath, ...flags]),
    };
  } catch (e) { return { id, problem: `no pude leer su ficha (${(e && e.code) || 'no es un JSON'})` }; }
}

/** ¿La sesión terminó hace más que el plazo y no quedó nada vivo de ella? */
function finished(job, cutoff, life) {
  return ENDED.has(job.state) && job.at <= cutoff && !life.jobs.has(job.id) && !job.sessions.some((s) => life.alive.has(s) || life.open.has(s));
}

/** Lo que hay en el `tmp` de una sesión: `{ folders, tars }`, sin enlaces, sin lo de otro ni carpetas donde otro escribe. */
function contentsOf(jobsDir, id, { uid, othersWrite }) {
  const out = { folders: [], tars: [] };
  const mine = (st) => uid === null || (st.uid === uid && !othersWrite(st, uid));
  const tmp = path.join(jobsDir, id, 'tmp');
  try {
    if (![jobsDir, path.join(jobsDir, id), tmp].every((p) => { const st = fs.lstatSync(p); return st.isDirectory() && mine(st); })) return out;
    for (const name of fs.readdirSync(tmp).sort()) {
      const st = fs.lstatSync(path.join(tmp, name));
      if (!mine(st)) continue;
      if (st.isDirectory()) out.folders.push(path.join(tmp, name));
      else if (st.isFile() && /\.tar$/i.test(name)) out.tars.push({ path: path.join(tmp, name), st });
    }
  } catch (_) { /* sin `tmp`, o se fue mientras se miraba: lo que ya se vio alcanza */ }
  return out;
}

/** ¿Hay alguna sesión terminada hace más que el plazo con algo en `tmp`? Es lo barato: lee las fichas y el primer nivel. */
function hasWork(jobsDir, { now, idleMs = MIN_IDLE_MS, uid, othersWrite, life }) {
  let ids;
  try { ids = fs.readdirSync(jobsDir).filter((n) => JOB_NAME.test(n)); } catch (_) { return false; }
  const cutoff = now - Math.max(idleMs, MIN_IDLE_MS);
  return ids.some((id) => {
    const j = readJob(jobsDir, id);
    if (j.problem || !finished(j, cutoff, life)) return false;
    const c = contentsOf(jobsDir, id, { uid, othersWrite });
    return c.folders.length + c.tars.length > 0;
  });
}

// ── Una copia ─────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Las copias de una carpeta: `{ copies, unread }`, o `{ timeout: true }`. Cada copia: su raíz, lo que pesa, sus archivos,
 * sus carpetas (de afuera para adentro) y sus repos, cada uno con lo que pesa su `.git` y si tiene un parche adentro.
 */
function survey(top, deadline) {
  const copies = [];
  let unread = null;
  const stack = [{ dir: top, copy: null, repo: null }];
  while (stack.length) {
    if (Date.now() >= deadline) return { timeout: true };
    const at = stack.pop();
    let { copy, repo } = at;
    let kids;
    try { kids = fs.readdirSync(at.dir, { withFileTypes: true }); } catch (_) { unread = unread || at.dir; continue; }
    const names = new Set(kids.map((k) => k.name));
    const bare = !repo && names.has('HEAD') && names.has('objects') && names.has('refs');
    if (!copy && (bare || COPY_MARKS.some((m) => names.has(m)))) { copy = { path: at.dir, bytes: 0, files: [], dirs: [], repos: [] }; copies.push(copy); }
    let own = null;
    if (bare) { repo = { dir: at.dir, git: at.dir, bytes: 0, patch: false }; copy.repos.push(repo); }
    if (copy && !repo) {
      copy.dirs.push(at.dir);
      if (names.has('.git')) { own = { dir: at.dir, git: path.join(at.dir, '.git'), bytes: 0, patch: false }; copy.repos.push(own); }
    }
    for (const k of kids) {
      const p = path.join(at.dir, k.name);
      const mine = own && k.name === '.git' ? own : repo;
      // un paquete bajado trae a veces su `.gitignore`, y no es una copia de un repo
      if (k.isDirectory()) { if (copy || k.name !== 'node_modules') stack.push({ dir: p, copy, repo: mine }); continue; }
      if (!copy) continue;
      let st;
      try { st = fs.lstatSync(p); } catch (_) { unread = unread || p; continue; }
      copy.bytes += st.size;
      if (mine) { mine.bytes += st.size; mine.patch = mine.patch || PATCH.test(k.name); } else copy.files.push({ path: p, st });
    }
  }
  return { copies, unread };
}

/** Las carpetas de objetos que otros repos toman prestadas (`git clone --shared`), según los repos de estas copias. */
function borrowedFrom(copies) {
  const out = [];
  for (const r of copies.flatMap((c) => c.repos)) {
    const objects = path.join(r.git, 'objects');
    try { for (const l of lines(fs.readFileSync(path.join(objects, 'info', 'alternates'), 'utf8'))) out.push(path.resolve(objects, l)); } catch (_) { /* no toma nada prestado */ }
  }
  return out;
}

/** El primer archivo de una carpeta de git que no es de git, o null: `hooks` trae de fábrica sólo ejemplos. */
function foreignIn(gitDir) {
  const own = fs.readdirSync(gitDir).find((n) => !GIT_OWN.has(n) && !/^sharedindex\./.test(n));
  if (own) return own;
  let hooks = [];
  try { hooks = fs.readdirSync(path.join(gitDir, 'hooks')); } catch (_) { /* sin ganchos */ }
  const hook = hooks.find((n) => !n.endsWith('.sample'));
  return hook ? `hooks/${hook}` : null;
}

/**
 * ¿Se puede borrar el `.git` de este repo? `{ why: null }` si se puede, `{ why }` si guarda algo único, `{ unknown: true }`
 * si git no contesta. `keptIds`: las huellas de los archivos que quedan.
 */
function judgeGit(repo, { git, ids, keptIds, copy, borrowed }) {
  if (repo.patch) return { why: 'tiene un parche adentro' };
  const dirs = git(repo.dir, ['rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir']);
  const [own, common] = lines(dirs.out);
  if (!dirs.ok || !common) return { unknown: true };
  // en una carpeta de trabajo, las ramas y el registro son del repo principal, que queda: sólo cuenta dónde está parada
  const linked = own !== common;
  if (linked && fs.existsSync(path.join(own, 'locked'))) return { why: 'alguien la marcó para conservar (git worktree lock)' };
  if (!linked) {
    let foreign;
    try { foreign = foreignIn(own); } catch (_) { return { unknown: true }; }
    if (foreign) return { why: `tiene algo que no es de git: ${foreign}` };
    if (borrowed.some((b) => inside(b, own))) return { why: 'otro clon usa sus objetos' };
  }
  // el registro de una carpeta de trabajo guarda también los commits sueltos donde estuvo parada antes
  const commits = (linked ? [['rev-list', 'HEAD'], ['rev-list', '--walk-reflogs', 'HEAD']] : [['rev-list', '--all', '--reflog']]).map((args) => git(repo.dir, args));
  if (commits.some((c) => !c.ok)) return { unknown: true };
  const missing = new Set(commits.flatMap((c) => lines(c.out)).filter((c) => !ids.has(c))).size;
  if (missing) return { why: missing === 1 ? '1 commit sin subir' : `${missing} commits sin subir` };
  const index = git(repo.dir, ['ls-files', '--stage', '-z']);
  // un repo sin archivos no tiene índice, y git lo dice con un error
  if (!index.ok && repo.git !== repo.dir) return { unknown: true };
  for (const line of index.out.split('\0')) {
    const m = /^\d+ ([0-9a-f]+) /.exec(line);
    if (m && !ids.has(m[1]) && !keptIds.has(m[1])) return { why: 'tiene algo preparado para un commit que no está en un servidor' };
  }
  let others = [];
  if (!linked) try { others = fs.readdirSync(path.join(own, 'worktrees')); } catch (_) { /* no tiene otras carpetas de trabajo */ }
  for (const n of others) {
    let folder;
    try { folder = path.dirname(fs.readFileSync(path.join(own, 'worktrees', n, 'gitdir'), 'utf8').trim()); } catch (_) { return { unknown: true }; }
    if (!inside(folder, copy.path) && fs.existsSync(folder)) return { why: 'otra carpeta de trabajo depende de él' };
  }
  return { why: null };
}

/**
 * Lo que git ve distinto del último commit de `repo`: `{ head, paths }`, con las rutas enteras; `head: null` si no tiene
 * ningún commit (ahí no hay contra qué comparar) y `{ unknown: true }` si git no contesta.
 */
function changedIn(repo, git) {
  const head = git(repo.dir, ['rev-parse', '--quiet', '--verify', 'HEAD']);
  if (!head.ok) return head.status === 1 ? { head: null, paths: [] } : { unknown: true };
  if (repo.git === repo.dir) return { head: head.out.trim(), paths: [] };
  const r = git(repo.dir, ['status', '--porcelain', '-z', '--untracked-files=all', '--no-renames', '--ignore-submodules=all']);
  return r.ok ? { head: head.out.trim(), paths: r.out.split('\0').filter(Boolean).map((l) => path.join(repo.dir, l.slice(3))) } : { unknown: true };
}

/**
 * El clon de donde salió una copia, o null si no se sabe: el que conoce el commit donde está parada o, sin él, el que
 * tiene al menos la mitad de sus archivos. Comparar con otro repo borraría lo poco que se repite entre todos (una licencia).
 */
function originOf(files, head, clones) {
  const known = head && clones.find((c) => c.ids.has(head));
  if (known) return known;
  const own = files.filter((f) => f.st.size && !/(^|[\\/])node_modules[\\/]/.test(f.rel));
  const count = (c) => own.filter((f) => f.prints && storedAs(f.prints, c.ids)).length;
  const best = clones.map((c) => ({ c, n: count(c) })).sort((a, b) => b.n - a.n)[0];
  return best && best.n > 0 && best.n * 2 >= own.length ? best.c : null;
}

/**
 * Qué se borra de una copia y qué queda: `{ drop, gits, kept, keptGits, clone, head, branches, noCommits }`,
 * `{ unknown: motivo }` si no se puede saber, o `{ timeout: true }`.
 */
function judge(copy, { git, clones, deadline, borrowed }) {
  const mute = (r) => ({ unknown: `git no contesta en ${path.relative(copy.path, r.dir) || 'su raíz'}` });
  const changed = new Set();
  let root = null;
  for (const r of copy.repos) {
    const c = changedIn(r, git);
    if (Date.now() >= deadline) return { timeout: true };
    if (c.unknown) return mute(r);
    for (const p of c.paths) changed.add(p);
    if (r.dir === copy.path) root = { repo: r, head: c.head };
  }
  const files = [];
  for (const f of copy.files) {
    if (Date.now() >= deadline) return { timeout: true };
    const rel = path.relative(copy.path, f.path);
    if (rel === NOTE) continue;
    let prints = null;
    try { prints = f.st.isSymbolicLink() ? printsOf(Buffer.from(fs.readlinkSync(f.path))) : f.st.isFile() && f.st.size <= MAX_HASHED ? printsOf(fs.readFileSync(f.path)) : null; } catch (_) { /* no se lee: queda */ }
    files.push({ ...f, rel, prints });
  }
  const clone = originOf(files, root && root.head, clones);
  if (!clone) return { unknown: 'no sé de qué repo es: ningún clon de las sesiones conoce su commit ni la mitad de sus archivos' };
  const drop = [];
  const kept = [];
  const keptIds = new Set();
  for (const f of files) {
    // un salto de línea en el nombre no entra en la nota
    const stored = f.prints && !changed.has(f.path) && !PATCH.test(f.rel) && !/[\r\n]/.test(f.rel) ? storedAs(f.prints, clone.ids) : null;
    if (stored) drop.push({ ...f, ...stored }); else { kept.push(f.rel); if (f.prints) keptIds.add(f.prints.id); }
  }
  const keptGits = [];
  for (const r of copy.repos) {
    const v = judgeGit(r, { git, ids: clone.ids, keptIds, copy, borrowed });
    if (Date.now() >= deadline) return { timeout: true };
    if (v.unknown) return mute(r);
    if (v.why) keptGits.push({ path: path.relative(copy.path, r.git) || '.', why: v.why });
  }
  const heads = root && root.head && root.repo.git !== copy.path && fs.lstatSync(root.repo.git).isDirectory() ? git(copy.path, ['for-each-ref', '--format=%(refname:short) %(objectname)', 'refs/heads']) : { out: '' };
  return {
    drop,
    kept,
    keptGits,
    // un repo puede guardar lo de otro (un submódulo, otra carpeta de trabajo): si uno queda, quedan todos
    gits: keptGits.length ? [] : copy.repos,
    clone,
    head: root && root.head,
    branches: lines(heads.out),
    noCommits: Boolean(root) && !root.head,
  };
}

// ── La nota y la vuelta ───────────────────────────────────────────────────────────────────────────────────────────

const NOTE_LINE = /^(100644|100755|120000) ([0-9a-f]{40})( crlf)?\t(.+)$/;

/** Lo que una nota dice que se sacó: `[{ mode, id, crlf, rel }]`; `[]` si no hay nota. */
function noteEntries(folder) {
  let text;
  try { text = fs.readFileSync(path.join(folder, NOTE), 'utf8'); } catch (_) { return []; }
  return text.split('\n').map((l) => NOTE_LINE.exec(l)).filter(Boolean).map((m) => ({ mode: m[1], id: m[2], crlf: Boolean(m[3]), rel: m[4] }));
}

/** Escribe la nota de una copia que se va a recortar, con lo que ya decía una de antes. Entera o nada; tira si no puede. */
function writeNote(copy, plan, now) {
  const entries = new Map(noteEntries(copy.path).map((e) => [e.rel, e]));
  for (const f of plan.drop) {
    const mode = f.st.isSymbolicLink() ? '120000' : (f.st.mode & 0o100) !== 0 ? '100755' : '100644';
    entries.set(f.rel.split(path.sep).join('/'), { mode, id: f.id, crlf: f.crlf, rel: f.rel.split(path.sep).join('/') });
  }
  const text = [
    '# Copia recortada',
    '',
    `El ${new Date(now).toISOString().slice(0, 10)}, el barrido del arnés sacó de esta carpeta lo que ya está guardado en un servidor: ${entries.size} archivos. Lo que no está en ninguno quedó en su lugar.`,
    '',
    'Para rearmarla:',
    '',
    `    node "${__filename}" rebuild "${copy.path}"`,
    '',
    `El contenido sale de ${plan.clone.repo}, rama ${plan.clone.tip}. Si ya no está, cloná el repo de nuevo y agregá: --repo <carpeta del clon>`,
    '',
    ...(plan.noCommits ? ['La copia no tenía ningún commit, y git no puede decir qué se cambió: quedó todo archivo cuyo contenido no está en la rama principal del servidor.', ''] : []),
    ...plan.keptGits.map((g) => `Su carpeta ${g.path} quedó entera: ${g.why}.`),
    ...(plan.gits.length && plan.head ? [`Su carpeta .git también se sacó. Estaba en el commit ${plan.head}, y todos sus commits están en el servidor. Sus ramas:`, '', ...plan.branches.map((b) => `    ${b}`)] : []),
    '',
    'Cada archivo que se sacó, con su huella de git:',
    '',
    ...[...entries.values()].map((e) => `${e.mode} ${e.id}${e.crlf ? ' crlf' : ''}\t${e.rel}`),
    '',
  ].join('\n');
  const file = path.join(copy.path, NOTE);
  const half = `${file}.${process.pid}.tmp`;
  try { fs.writeFileSync(half, text); fs.renameSync(half, file); } catch (e) { fs.rmSync(half, { force: true }); throw e; }
}

/** Vuelve a poner en `folder` lo que su nota dice que se sacó, sin pisar nada: `{ restored, there, missing }`. */
function rebuild(folder, { repos, git = gitIn }) {
  const out = { restored: 0, there: 0, missing: [] };
  const wanted = [];
  for (const e of noteEntries(folder)) {
    const file = path.resolve(folder, e.rel);
    let there = true;
    try { fs.lstatSync(file); } catch (_) { there = false; }
    if (there) out.there++; else if (inside(file, folder)) wanted.push({ ...e, file }); else out.missing.push(e.rel);
  }
  const found = new Map([[EMPTY, Buffer.alloc(0)]]);
  for (const repo of repos) {
    const ask = [...new Set(wanted.map((e) => e.id))].filter((id) => !found.has(id));
    if (!ask.length) break;
    const r = git(repo, ['cat-file', '--batch'], { binary: true, input: `${ask.join('\n')}\n` });
    // cada respuesta: `<huella> blob <largo>`, el contenido y un salto; o `<huella> missing`
    for (let at = 0; r.ok && at < r.out.length;) {
      const end = r.out.indexOf(10, at);
      const [id, type, size] = r.out.subarray(at, end).toString('utf8').split(' ');
      at = end + 1;
      if (type === 'missing') continue;
      if (type === 'blob') found.set(id, r.out.subarray(at, at + Number(size)));
      at += Number(size) + 1;
    }
  }
  for (const e of wanted) {
    let buf = found.get(e.id);
    if (!buf) { out.missing.push(e.rel); continue; }
    if (e.crlf) buf = Buffer.from(buf.toString('latin1').replace(/\n/g, '\r\n'), 'latin1');
    try {
      fs.mkdirSync(path.dirname(e.file), { recursive: true });
      // un enlace en el medio puede llevar afuera de la copia
      if (!inside(fs.realpathSync(path.dirname(e.file)), fs.realpathSync(folder))) throw new Error('afuera');
      if (e.mode === '120000') fs.symlinkSync(buf.toString('utf8'), e.file); else fs.writeFileSync(e.file, buf, { flag: 'wx', mode: e.mode === '100755' ? 0o755 : 0o644 });
      out.restored++;
    } catch (_) { out.missing.push(e.rel); }
  }
  return out;
}

/** Borra lo que `judge` dijo y devuelve los bytes liberados. Con algo que queda, escribe antes la nota (tira si no puede). */
function clear(copy, plan, { remove, win, deadline, now }) {
  if (plan.kept.length || plan.keptGits.length) writeNote(copy, plan, now);
  let freed = 0;
  const erase = (f) => {
    if (Date.now() >= deadline) return;
    try {
      // el que cambió después de mirarlo queda
      const st = fs.lstatSync(f.path);
      if (st.mtimeMs !== f.st.mtimeMs || st.ctimeMs !== f.st.ctimeMs || st.size !== f.st.size) return;
      fs.unlinkSync(f.path);
      freed += f.st.size;
    } catch (_) { /* no se deja borrar: queda */ }
  };
  // lo que dice que es una copia va al final: si la pasada se corta, la próxima la reconoce y sigue
  const last = (f) => COPY_MARKS.includes(f.rel);
  plan.drop.filter((f) => !last(f)).forEach(erase);
  for (const r of plan.gits) if (Date.now() < deadline && remove(r.git, { win }) === 'removed') freed += r.bytes;
  plan.drop.filter(last).forEach(erase);
  // de adentro para afuera, y sólo las que quedaron vacías
  for (const d of copy.dirs.slice().reverse()) { try { fs.rmdirSync(d); } catch (_) { /* tiene algo */ } }
  return freed;
}

// ── Un .tar ───────────────────────────────────────────────────────────────────────────────────────────────────────

const BLOCK = 512;
function field(buf, at, size) {
  const f = buf.subarray(at, at + size);
  const end = f.indexOf(0);
  return (end < 0 ? f : f.subarray(0, end)).toString('utf8');
}

/** Los pares de una cabecera extendida (`<largo> <clave>=<valor>\n`), o null si no se entiende. */
function paxPairs(buf) {
  const out = {};
  for (let at = 0; at < buf.length;) {
    const space = buf.indexOf(32, at);
    const size = Number(buf.subarray(at, space).toString('utf8'));
    if (space < 0 || !Number.isInteger(size) || size <= space - at || at + size > buf.length) return null;
    const pair = buf.subarray(space + 1, at + size - 1).toString('utf8');
    const eq = pair.indexOf('=');
    if (eq < 0) return null;
    out[pair.slice(0, eq)] = pair.slice(eq + 1);
    at += size;
  }
  return out;
}

/**
 * Los archivos de un `.tar` cuyo contenido no está en `ids`: `{ missing }`, `{ problem }` si no se entiende entero, o
 * `{ timeout: true }`. Lee de a un archivo y no escribe nada en el disco.
 */
function missingInTar(file, ids, deadline) {
  const fd = fs.openSync(file, 'r');
  try {
    const total = fs.fstatSync(fd).size;
    const read = (at, size) => {
      const buf = Buffer.alloc(size);
      for (let n = 0; n < size;) { const got = fs.readSync(fd, buf, n, size - n, at + n); if (!got) throw new Error('corto'); n += got; }
      return buf;
    };
    const missing = [];
    let long = {};
    for (let at = 0; at + BLOCK <= total;) {
      if (Date.now() >= deadline) return { timeout: true };
      const head = read(at, BLOCK);
      at += BLOCK;
      if (head.every((x) => x === 0)) {
        // después del final sólo hay relleno: otra cosa no se sabe qué es
        for (; at < total; at += BLOCK) if (read(at, Math.min(BLOCK, total - at)).some((x) => x !== 0)) return { problem: 'tiene algo después del final' };
        return { missing };
      }
      const sum = head.reduce((n, x, i) => n + (i >= 148 && i < 156 ? 32 : x), 0);
      const type = String.fromCharCode(head[156]);
      const said = long.size !== undefined ? long.size : field(head, 124, 12).trim();
      const size = parseInt(said || '0', long.size !== undefined ? 10 : 8);
      if (sum !== parseInt(field(head, 148, 8).trim(), 8) || !/^\d*$/.test(said) || !Number.isInteger(size) || size > MAX_HASHED || at + size > total) return { problem: 'no se puede leer entero' };
      const body = read(at, size);
      at += Math.ceil(size / BLOCK) * BLOCK;
      if (type === 'x' || type === 'g') {
        const pairs = paxPairs(body);
        if (!pairs || Object.keys(pairs).some((k) => k.startsWith('GNU.sparse') || k.startsWith('SCHILY.xattr') || k.startsWith('LIBARCHIVE.xattr'))) return { problem: 'trae datos que no se comprueban' };
        if (type === 'x') long = { ...long, ...(pairs.path && { path: pairs.path }), ...(pairs.linkpath && { link: pairs.linkpath }), ...(pairs.size && { size: pairs.size }) };
        continue;
      }
      if (type === 'L') { long.path = field(body, 0, size); continue; }
      if (type === 'K') { long.link = field(body, 0, size); continue; }
      const prefix = field(head, 257, 5) === 'ustar' ? field(head, 345, 155) : '';
      const name = long.path || (prefix ? `${prefix}/` : '') + field(head, 0, 100);
      const link = long.link || field(head, 157, 100);
      long = {};
      // una carpeta, o un nombre más para un archivo que ya pasó
      if (type === '5' || type === '1') continue;
      if (type !== '0' && type !== '\0' && type !== '2') return { problem: `trae algo que no es un archivo: ${name}` };
      if (!storedAs(printsOf(type === '2' ? Buffer.from(link) : body), ids)) missing.push(name);
    }
    return { problem: 'está cortado' };
  } catch (_) { return { problem: 'no se puede leer entero' }; } finally { fs.closeSync(fd); }
}

// ── La pasada ─────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Mira las copias y los `.tar` de las sesiones terminadas y dice qué está en un servidor. Lo borra sólo con `erase: true`:
 *   `checked` cuántos miró; `cleared` `[{ path, bytes, against }]`, lo que se liberó de cada uno, o lo que se liberaría, y
 *   contra qué clon, rama y commit se comprobó; `kept` `[{ path, files, why }]`, lo que quedó por ser único (rutas relativas) y
 *   los `.git` con su motivo; `unknown` `[{ path, why }]`, lo que no se pudo saber; `inUse`, `unsafe` y `pending`, cuántos;
 *   `blocked`, por qué no se miró ninguno; `next`, por qué sesión seguir si quedó algo sin mirar.
 * `life`: los rastros de vida (`alive`, `open`, `jobs`, `error`). `live()`: las rutas en uso ahora, o null si no se sabe.
 * `inspect`, `remove`, `othersWrite` y `free(ruta)` (en Windows, ¿ningún proceso la tiene?) son del barrido. `untrusted`:
 * carpetas cuyos clones no cuentan para saber qué está en un servidor (las temporales). `from`: el `next` de la pasada anterior.
 */
function sweepCopies({ jobsDir, now, idleMs = MIN_IDLE_MS, minBytes = MIN_BYTES, deadline, from = null, uid, life, live, erase = false, win, inspect, remove, free, othersWrite, untrusted = [], git = gitIn }) {
  const res = { checked: 0, cleared: [], kept: [], unknown: [], inUse: 0, unsafe: 0, pending: 0, blocked: null, next: null };
  let ids;
  try { ids = fs.readdirSync(jobsDir).filter((n) => JOB_NAME.test(n)).sort(); } catch (e) {
    if (!e || e.code !== 'ENOENT') res.blocked = `no pude leer ${jobsDir} (${(e && e.code) || 'error'})`;
    return res;
  }
  if (!ids.length) return res;
  if (life.error) { res.blocked = life.error; return res; }
  const cutoff = now - Math.max(idleMs, MIN_IDLE_MS);
  // empieza por donde quedó la pasada anterior y da la vuelta: si no, las del final no se mirarían nunca
  const start = Math.max(0, ids.findIndex((id) => from && id >= from));
  const jobs = [...ids.slice(start), ...ids.slice(0, start)].map((id) => readJob(jobsDir, id));
  const places = jobs.flatMap((j) => j.places || []);
  const late = () => Date.now() >= deadline;
  const bounded = (repo, args, opts = {}) => (late() ? { ok: false, status: null, out: '' } : git(repo, args, { ...opts, cap: Math.min(GIT_CAP_MS, deadline - Date.now()) }));

  let uploaded = null;
  const onServer = () => {
    if (!uploaded) uploaded = uploadedContents(jobs.flatMap((j) => j.cwds || []).filter((p) => ![jobsDir, ...untrusted].some((u) => inside(p, u))), bounded);
    return uploaded;
  };
  let seenLive = { at: 0, list: null };
  // justo antes de borrar: la sesión no volvió a arrancar y nadie entró mientras se miraba
  const stillFree = (job, target) => {
    const again = readJob(jobsDir, job.id);
    if (again.problem || again.at !== job.at || again.state !== job.state) return 'in-use';
    if (Date.now() - seenLive.at > LIVE_FRESH_MS) seenLive = { at: Date.now(), list: live() };
    if (!seenLive.list) return 'unknown';
    return seenLive.list.some((p) => inside(p, target)) || !free(target) ? 'in-use' : 'free';
  };
  const said = (clones) => clones.map((c) => `${c.repo}: ${c.tip}`);
  const act = (job, target, bytes, against, run) => {
    if (!bytes) return;
    if (erase !== true) { res.cleared.push({ path: target, bytes, against }); return; }
    const standing = stillFree(job, target);
    if (standing === 'in-use') { res.inUse++; return; }
    if (standing === 'unknown') { res.unknown.push({ path: target, why: 'no pude saber qué usan los procesos vivos' }); return; }
    let freed = 0;
    try { freed = run(); } catch (e) { res.unknown.push({ path: target, why: `no pude escribir su nota (${e.code || e.message})` }); return; }
    const cut = late();
    if (cut) res.pending++;
    if (freed) res.cleared.push({ path: target, bytes: freed, against }); else if (!cut) res.unknown.push({ path: target, why: 'no se dejó borrar' });
  };
  // la próxima sigue por la primera que quedó con algo sin mirar, salvo que ésa haya tenido la pasada entera para ella: una
  // sola carpeta enorme dejaría a las demás esperando siempre
  const resume = (i) => { if (res.pending && !res.next) res.next = jobs[i === 0 ? Math.min(1, jobs.length - 1) : i].id; };

  for (const [i, job] of jobs.entries()) {
    if (i) resume(i - 1);
    if (!job.problem && !finished(job, cutoff, life)) continue;
    const { folders, tars } = contentsOf(jobsDir, job.id, { uid, othersWrite });
    if (job.problem) { if (folders.length + tars.length) res.unknown.push({ path: path.join(jobsDir, job.id), why: job.problem }); continue; }

    for (const t of tars) {
      if (t.st.size < minBytes) continue;
      res.checked++;
      if (Math.max(t.st.mtimeMs, t.st.ctimeMs) > cutoff || places.some((p) => inside(p, t.path))) { res.inUse++; continue; }
      const clones = onServer();
      const used = new Set();
      const known = { has: (id) => { const c = clones.find((x) => x.ids.has(id)); if (c && id !== EMPTY) used.add(c); return Boolean(c); } };
      const r = late() ? { timeout: true } : missingInTar(t.path, known, deadline);
      if (r.timeout) { res.pending++; continue; }
      if (r.problem) { res.unknown.push({ path: t.path, why: r.problem }); continue; }
      if (r.missing.length) { res.kept.push({ path: t.path, files: r.missing, why: [] }); continue; }
      act(job, t.path, t.st.size, said([...used]), () => {
        const st = fs.lstatSync(t.path);
        if (st.mtimeMs !== t.st.mtimeMs || st.ctimeMs !== t.st.ctimeMs || st.size !== t.st.size) return 0;
        try { fs.unlinkSync(t.path); } catch (_) { return 0; }
        return st.size;
      });
    }

    const seen = folders.map((top) => ({ top, ...(late() ? { timeout: true } : survey(top, deadline)) }));
    const borrowed = borrowedFrom(seen.flatMap((s) => s.copies || []));
    for (const { top, copies, unread, timeout } of seen) {
      if (timeout) { res.pending++; continue; }
      const big = copies.filter((c) => c.bytes >= minBytes);
      if (!big.length) continue;
      res.checked += big.length;
      if (unread) { res.unknown.push({ path: top, why: `no pude leer ${path.relative(top, unread) || 'la carpeta'}` }); continue; }
      const verdict = inspect(top, { cutoff, deadline, uid, dev: fs.lstatSync(path.dirname(top)).dev });
      if (verdict === 'timeout') { res.pending += big.length; continue; }
      if (verdict === 'in-use' || places.some((p) => inside(p, top))) { res.inUse += big.length; continue; }
      if (verdict === 'unsafe') { res.unsafe += big.length; continue; }
      if (verdict !== 'stale') { res.unknown.push({ path: top, why: 'no pude leer algo de adentro' }); continue; }
      for (const copy of big) {
        const plan = judge(copy, { git: bounded, clones: onServer(), deadline, borrowed });
        if (plan.timeout || late()) { res.pending++; continue; }
        if (plan.unknown) { res.unknown.push({ path: copy.path, why: plan.unknown }); continue; }
        if (plan.kept.length || plan.keptGits.length) res.kept.push({ path: copy.path, files: plan.kept, why: plan.keptGits.map((g) => `${g.path}: ${g.why}`) });
        const bytes = [...plan.drop.map((f) => f.st.size), ...plan.gits.map((r) => r.bytes)].reduce((a, b) => a + b, 0);
        act(job, copy.path, bytes, said([plan.clone]), () => clear(copy, plan, { remove, win, deadline, now: Date.now() }));
      }
    }
  }
  resume(jobs.length - 1);
  return res;
}

/** El clon que nombra la nota de una copia recortada, si sigue en su lugar. */
function clonesInNote(folder) {
  const m = /^El contenido sale de (.+?), rama /m.exec(fs.readFileSync(path.join(folder, NOTE), 'utf8'));
  return m && fs.existsSync(m[1]) ? [m[1]] : [];
}

function main(argv) {
  const [verb, folder, flag, repo] = argv;
  if (verb !== 'rebuild' || !folder || (flag && (flag !== '--repo' || !repo))) { process.stderr.write('uso: node session-copies.js rebuild <carpeta de la copia> [--repo <clon>]\n'); return 2; }
  if (!fs.existsSync(path.join(folder, NOTE))) { process.stderr.write(`${folder} no tiene la nota ${NOTE}: no sé qué se sacó de ahí.\n`); return 2; }
  const r = rebuild(path.resolve(folder), { repos: repo ? [path.resolve(repo)] : clonesInNote(folder) });
  process.stdout.write(`Puse ${r.restored} archivos; ${r.there} ya estaban y no los toqué.\n`);
  if (!r.missing.length) return 0;
  process.stdout.write(`Faltan ${r.missing.length} que no encontré en el clon: ${r.missing.slice(0, 10).join(', ')}${r.missing.length > 10 ? '…' : ''}\nTraé la rama principal (git fetch) o pasá otro clon con --repo.\n`);
  return 1;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { sweepCopies, hasWork, rebuild, missingInTar, storedAs, inside, NOTE, MIN_BYTES, MIN_IDLE_MS };
