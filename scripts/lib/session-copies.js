'use strict';
/**
 * session-copies.js — de las copias de prueba que dejó una sesión de fondo ya terminada, borra lo que está guardado en un
 * servidor, y nada más. Lo llama el barrido del arranque (scripts/hooks/temp-sweep.js), que le pasa sus piezas.
 *
 * ── POR QUÉ EXISTE ───────────────────────────────────────────────────────────────────────────────────────────────
 * Claude Code guarda cada sesión de fondo en `<carpeta de Claude Code>/jobs/<id>/`, con una carpeta `tmp` para sus
 * archivos de paso, y no la vacía cuando la sesión termina. Ahí las sesiones arman copias del repo de más de 100 MB para
 * probar, y con decenas de sesiones por semana llenan el disco. Casi todo lo que pesa una copia ya está en el servidor: lo
 * propio son unos pocos archivos.
 *
 * ── QUÉ MIRA ─────────────────────────────────────────────────────────────────────────────────────────────────────
 * De las sesiones `done`, `stopped` o `failed` hace más de 48 horas, sin proceso vivo ni marcador abierto, lo que pesa
 * `MIN_BYTES` o más en su `tmp`: las copias (una carpeta, a cualquier altura, con un `.git`, un `.gitignore` o un
 * `.gitattributes` en su raíz) y los `.tar` sueltos. Nada de adentro pudo cambiar en ese plazo, y ningún proceso ni sesión
 * que se pueda retomar puede tenerla de carpeta de trabajo. Lo demás de `tmp`, la ficha y la conversación no se miran.
 *
 * ── QUÉ ESTÁ GUARDADO EN UN SERVIDOR ─────────────────────────────────────────────────────────────────────────────
 * Lo que está en el historial de la rama principal de `origin`, si `origin` es un servidor, según los clones donde
 * trabajaron las sesiones. Una rama de trabajo no cuenta: se puede borrar allá y el clon no se entera. Lo que la copia dice
 * de su propio remoto tampoco: un laboratorio puede haberlo cambiado. No sale a la red: un clon viejo, o un git que no
 * contesta, hacen que se sepa menos, y entonces se borra menos.
 *
 * ── QUÉ BORRA Y QUÉ QUEDA ────────────────────────────────────────────────────────────────────────────────────────
 *   · Un archivo de la copia se borra si su contenido está en un servidor. Lo demás queda en su lugar, y siempre un `.patch`,
 *     un `.diff`, un enlace y lo de `node_modules`.
 *   · La carpeta `.git` se borra si todos sus commits y lo preparado para el próximo están en un servidor (de los que ya
 *     nada nombra, como un stash descartado, alcanza con que estén en el clon), no tiene nada que no sea de git, y ninguna
 *     otra copia ni clon de las sesiones usa sus objetos. El archivo `.git` de una carpeta de trabajo queda.
 *   · Un `.tar` se borra si git lo vuelve a armar igual, byte por byte, desde un commit de la rama principal.
 *   · Una copia que sale de lo común queda entera, y se dice por qué: tiene otro repo adentro, no se deja leer, git no
 *     contesta, o ningún clon tiene la mitad de sus archivos y entonces no se sabe de qué repo es.
 * Una copia recortada queda con una nota (`NOTE`), escrita antes de borrar el primer archivo, con los comandos de git que
 * la rearman: un corte a la mitad se rearma igual que una pasada completa.
 *
 * Casos: scripts/tests/session-copies.test.js
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { runGit, sinGitDelPadre } = require('./clean-git-env.js');

const NOTE = 'COPIA-RECORTADA.md';
const ENDED = new Set(['done', 'stopped', 'failed']);
const JOB_NAME = /^[0-9a-f]{8}$/;
// la nota también: una pasada cortada puede haberse llevado ya las demás
const COPY_MARKS = ['.git', '.gitignore', '.gitattributes', NOTE];
const PATCH = /\.(patch|diff)$/i;
const MIN_IDLE_MS = 48 * 60 * 60 * 1000;
const MIN_BYTES = 5 * 1024 * 1024;
// un `.tar` más grande queda: para compararlo hay que tenerlo entero en memoria
const MAX_BYTES = 512 * 1024 * 1024;
// lo que git guarda en su carpeta; con otra cosa adentro (una mezcla a medias, submódulos, una nota) queda entera
const GIT_OWN = new Set(['HEAD', 'ORIG_HEAD', 'FETCH_HEAD', 'AUTO_MERGE', 'COMMIT_EDITMSG', 'config', 'description', 'index', 'packed-refs', 'shallow', 'objects', 'refs', 'logs', 'info', 'hooks', 'branches', 'gc.log']);
const MUTE = 'git no contesta';

const inside = (p, dir) => { const r = path.relative(dir, p); return r !== '..' && !r.startsWith(`..${path.sep}`) && !path.isAbsolute(r); };
const lines = (text) => (text || '').split('\n').filter(Boolean);

/** git en `repo`, sin red, sin escribir el índice y sin buscar un repo más arriba: su salida, o null si no contesta. */
function gitIn(repo, args, { input, binary } = {}) {
  const env = sinGitDelPadre({ GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_CEILING_DIRECTORIES: path.dirname(repo) });
  const r = runGit(repo, ['-c', 'core.fsmonitor=false', ...args], { env, input, binary, maxBuffer: MAX_BYTES });
  return r.ok ? r.raw : null;
}

/** Lo subido según los clones de `folders`: por cada uno, su carpeta de git, el commit con que se compara y las huellas de su historial. */
function uploadedContents(folders, git) {
  const clones = new Map();
  for (const folder of new Set(folders)) {
    const repo = fs.existsSync(folder) ? lines(git(folder, ['rev-parse', '--path-format=absolute', '--git-common-dir']))[0] : null;
    if (!repo || clones.has(repo)) continue;
    clones.set(repo, null);
    if (!/^((https?|ssh|git):\/\/|[\w.-]+@[\w.-]+:)/.test(git(repo, ['config', 'remote.origin.url']) || '')) continue;
    const tip = ['HEAD', 'main', 'master'].map((b) => lines(git(repo, ['rev-parse', '--quiet', '--verify', `refs/remotes/origin/${b}^{commit}`]))[0]).find(Boolean);
    const all = tip && git(repo, ['rev-list', '--objects', '--no-object-names', tip]);
    // sin `ids`, un clon que git no puede leer entero (le faltan objetos viejos): no sirve para comparar, y se nombra
    clones.set(repo, { repo, tip, ids: all ? new Set(lines(all)) : null });
  }
  return [...clones.values()].filter(Boolean);
}

/** La ficha de una sesión de fondo: `{ id, state, at, sessions, cwds }`, con `at` null si no se pudo leer. */
function readJob(jobsDir, id) {
  const file = path.join(jobsDir, id, 'state.json');
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    const said = Date.parse(j.updatedAt);
    return { id, state: j.state, at: Number.isFinite(said) ? Math.max(said, fs.statSync(file).mtimeMs) : null, sessions: [j.sessionId, j.resumeSessionId], cwds: [j.cwd, j.originCwd].filter((p) => typeof p === 'string' && path.isAbsolute(p)) };
  } catch (_) { return { id, state: null, at: null, sessions: [], cwds: [] }; }
}

/** Las copias que hay en `top`: su raíz, lo que pesan, sus archivos, sus carpetas y, si salen de lo común, por qué (`odd`). */
function copiesIn(top) {
  const copies = [];
  const stack = [{ dir: top, copy: null, inGit: false }];
  while (stack.length) {
    const { dir, copy: outer, inGit } = stack.pop();
    let copy = outer;
    let kids = [];
    try { kids = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { if (copy) copy.odd = `no pude leer ${path.relative(copy.path, dir)}`; }
    if (!copy && kids.some((k) => COPY_MARKS.includes(k.name))) { copy = { path: dir, bytes: 0, gitBytes: 0, git: false, files: [], dirs: [], odd: null }; copies.push(copy); }
    if (copy && !inGit) copy.dirs.push(dir);
    for (const k of kids) {
      const p = path.join(dir, k.name);
      const isGit = k.name === '.git' && !inGit;
      if (copy && isGit && dir !== copy.path) copy.odd = 'tiene otro repo adentro';
      if (k.isDirectory()) {
        if (copy && isGit) copy.git = true;
        // un paquete bajado trae a veces su `.gitignore`, y no es una copia de un repo
        if (copy || k.name !== 'node_modules') stack.push({ dir: p, copy, inGit: inGit || isGit });
      } else if (copy) {
        const st = fs.lstatSync(p, { throwIfNoEntry: false });
        if (!st) continue;
        copy.bytes += st.size;
        if (inGit) { copy.gitBytes += st.size; if (PATCH.test(k.name)) copy.odd = 'tiene un parche adentro de su .git'; } else if (!isGit) copy.files.push({ path: p, rel: path.relative(copy.path, p), st });
      }
    }
  }
  return copies;
}

/** Las carpetas de objetos que un repo toma prestadas de otros (`git clone --shared`). */
function borrowedBy(gitDir) {
  const objects = path.join(gitDir, 'objects');
  const real = (p) => { try { return fs.realpathSync(p); } catch (_) { return p; } };
  try { return lines(fs.readFileSync(path.join(objects, 'info', 'alternates'), 'utf8')).map((l) => real(path.resolve(objects, l))); } catch (_) { return []; }
}

/** Lo mismo, de todos los repos que hay en una carpeta, a cualquier altura (también los que no tienen archivos, `--bare`). */
function borrowedUnder(dir) {
  let kids = [];
  try { kids = fs.readdirSync(dir, { withFileTypes: true }).filter((k) => k.isDirectory()); } catch (_) { /* se fue, o no se deja leer */ }
  if (kids.some((k) => k.name === 'objects') && kids.some((k) => k.name === 'refs')) return borrowedBy(dir);
  return kids.filter((k) => k.name !== 'node_modules').flatMap((k) => borrowedUnder(path.join(dir, k.name)));
}

/** ¿Por qué hay que dejar la carpeta `.git` de una copia? null si se puede borrar. `kept`: las huellas de lo que queda. */
function gitKeeps(dir, { repo, ids }, kept, git) {
  const own = path.join(dir, '.git');
  const foreign = fs.readdirSync(own).find((n) => !GIT_OWN.has(n)) || fs.readdirSync(own).includes('hooks') && fs.readdirSync(path.join(own, 'hooks')).find((n) => !n.endsWith('.sample'));
  // entre comillas y en un renglón: un nombre no puede agregarle renglones a la nota
  if (foreign) return `tiene algo que no es de git: ${JSON.stringify(foreign)}`;
  const commits = git(dir, ['rev-list', '--all', '--reflog']);
  const index = git(dir, ['ls-files', '--stage']);
  if (commits === null || index === null) return MUTE;
  const missing = lines(commits).filter((c) => !ids.has(c)).length;
  if (missing) return `${missing} commit(s) que no están en la rama principal del servidor`;
  // los que ya ninguna rama ni registro nombra (un stash descartado). Los que `git clone` trajo del clon siguen en él
  const all = git(dir, ['cat-file', '--batch-all-objects', '--batch-check=%(objecttype) %(objectname)']);
  const loose = lines(all).filter((l) => l.startsWith('commit ')).map((l) => l.slice(7)).filter((c) => !ids.has(c));
  const found = loose.length ? git(repo, ['cat-file', '--batch-check'], { input: `${loose.join('\n')}\n` }) : '';
  if (all === null || found === null) return MUTE;
  const only = lines(found).filter((l) => l.endsWith(' missing')).length;
  if (only) return `${only} commit(s) sueltos, que no están en el servidor ni en otro lado`;
  return lines(index).map((l) => l.split(/\s/)[1]).some((id) => !ids.has(id) && !kept.has(id)) ? 'tiene algo preparado para un commit que no está en el servidor' : null;
}

// la ruta va en un comando que corre una persona: entre comillas simples, nada de adentro se lee como otra cosa
const gitDirOf = (clone) => `GIT_DIR='${clone.repo.replace(/'/g, "'\\''")}'`;
const readNote = (dir) => { try { return fs.readFileSync(path.join(dir, NOTE), 'utf8'); } catch (_) { return ''; } };

/** Qué se borra de una copia y qué queda: `{ clone, drop, kept, gitWhy, head }`, o `{ odd }`, por qué queda entera. */
function judge(copy, { clones, unread, lent, win, git }) {
  if (copy.odd) return copy;
  const mine = copy.files.filter((f) => f.rel !== NOTE);
  const own = mine.filter((f) => !/(^|[\\/])node_modules[\\/]/.test(f.rel));
  // un nombre con saltos de renglón o que empieza con comillas, git lo lee de otra forma: ese archivo queda. En Windows git
  // escribe los archivos con otros renglones que los que guarda, y la huella se saca con los que guarda
  const plain = own.filter((f) => f.st.isFile() && !/[\r\n]|^"/.test(f.rel));
  const ids = clones.length && plain.length ? lines(git(copy.path, [`--git-dir=${clones[0].repo}`, `--work-tree=${copy.path}`, 'hash-object', '--stdin-paths', ...(win ? [] : ['--no-filters'])], { input: `${plain.map((f) => f.rel).join('\n')}\n` })) : [];
  if (ids.length !== plain.length) return { odd: 'git no pudo calcular la huella de sus archivos' };
  plain.forEach((f, i) => { f.id = ids[i]; });
  const count = (c) => plain.filter((f) => c.ids.has(f.id)).length;
  // una ya recortada dice en su nota de qué clon salió: le queda sólo lo propio, y no hay archivos con qué reconocerla
  const noted = clones.find((c) => readNote(copy.path).includes(gitDirOf(c)));
  const clone = noted || clones.slice().sort((a, b) => count(b) - count(a))[0];
  if (!clone || (!noted && (!count(clone) || count(clone) * 2 < own.length))) return { odd: `${unread}ninguno tiene la mitad de sus archivos: no sé de qué repo es` };
  const goes = (f) => f.id && clone.ids.has(f.id) && !PATCH.test(f.rel);
  const kept = mine.filter((f) => !goes(f));
  const gitWhy = !copy.git ? null : gitKeeps(copy.path, clone, new Set(kept.map((f) => f.id)), git) || (lent().some((p) => inside(p, copy.path)) ? 'otra carpeta usa sus objetos' : null);
  if (gitWhy === MUTE) return { odd: MUTE };
  return {
    clone,
    drop: mine.filter(goes),
    kept: kept.map((f) => f.rel),
    gitWhy,
    head: copy.git ? lines(git(copy.path, ['rev-parse', '--quiet', '--verify', 'HEAD']))[0] : null,
  };
}

/** Escribe la nota de una copia que se va a recortar, con lo que ya decía una de antes. Entera o nada; tira si no puede. */
function writeNote(copy, plan) {
  const file = path.join(copy.path, NOTE);
  const before = lines(readNote(copy.path)).filter((l) => /^100(644|755) /.test(l));
  const text = `# Copia recortada

El barrido del arnés sacó de esta carpeta, el ${new Date().toISOString().slice(0, 10)}, lo que ya está guardado en un servidor. Lo que no está en ninguno quedó en su lugar.${plan.head ? ` Estaba en el commit ${plan.head}.` : ''}${plan.gitWhy ? ` Su carpeta .git quedó entera: ${plan.gitWhy}.` : ''}

Para rearmarla, en una consola parada en esta carpeta (en Windows, Git Bash). No pisa ningún archivo:

    export ${gitDirOf(plan.clone)} GIT_WORK_TREE="$PWD" GIT_INDEX_FILE="$PWD/rearmar.tmp"
    grep -E '^100(644|755) ' ${NOTE} | git update-index --index-info
    git checkout-index --all
    rm -f rearmar.tmp; unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE

Si ese clon ya no está, sirve la carpeta .git de otro del mismo repo: todo está en el historial del commit ${plan.clone.tip}, de la rama principal.

Lo que se sacó, con su huella de git:

${[...before, ...plan.drop.map((f) => `${f.st.mode & 0o100 ? '100755' : '100644'} ${f.id}\t${f.rel.split(path.sep).join('/')}`)].join('\n')}
`;
  try { fs.writeFileSync(`${file}.tmp`, text); fs.renameSync(`${file}.tmp`, file); } finally { fs.rmSync(`${file}.tmp`, { force: true }); }
}

/** Borra lo que dijo `judge` y devuelve los bytes liberados. Antes escribe la nota; con algo propio, tira si no puede. */
function clear(copy, plan, { remove, win }) {
  // con el disco lleno la nota puede no entrar: si no hay nada propio, se sigue igual, que es lo que hace lugar
  try { writeNote(copy, plan); } catch (e) { if (plan.kept.length || plan.gitWhy || e.code !== 'ENOSPC') throw e; }
  let freed = 0;
  const erase = (f) => {
    const st = fs.lstatSync(f.path, { throwIfNoEntry: false });
    // el que cambió después de mirarlo queda
    if (!st || st.mtimeMs !== f.st.mtimeMs || st.ctimeMs !== f.st.ctimeMs || st.size !== f.st.size) return;
    try { fs.unlinkSync(f.path); freed += st.size; } catch (_) { /* no se deja borrar: queda */ }
  };
  plan.drop.forEach(erase);
  if (copy.git && !plan.gitWhy && remove(path.join(copy.path, '.git'), { win }) === 'removed') freed += copy.gitBytes;
  const prune = (d) => { try { fs.rmdirSync(d); } catch (_) { /* tiene algo */ } };
  copy.dirs.slice(1).reverse().forEach(prune);
  // si no quedó nada más que la nota, se va también
  if (fs.readdirSync(copy.path).every((n) => n === NOTE)) { fs.rmSync(path.join(copy.path, NOTE), { force: true }); prune(copy.path); }
  return freed;
}

/** El clon de donde git vuelve a armar este `.tar`, igual byte por byte, desde un commit de la rama principal; o null. */
function rebuiltFrom(file, clones, git) {
  const data = fs.readFileSync(file);
  // `git archive` anota el commit en la primera cabecera, y los nombres dicen si se armó con una parte del repo
  const commit = (/^52 comment=([0-9a-f]{40})\n/.exec(data.subarray(512, 1024).toString('latin1')) || [])[1];
  const clone = commit && clones.find((c) => c.ids.has(commit));
  if (!clone) return null;
  // por su nombre y no por su ruta: el tar de Git Bash toma «C:» por otra máquina
  const listed = spawnSync('tar', ['-tf', path.basename(file)], { cwd: path.dirname(file), encoding: 'utf8', timeout: 60 * 1000, maxBuffer: MAX_BYTES, windowsHide: true });
  const tops = [...new Set(lines(listed.stdout).map((n) => n.split('/')[0].trim()))];
  const same = (paths) => { const again = git(clone.repo, ['archive', '--format=tar', commit, ...paths], { binary: true }); return Boolean(again) && again.equals(data); };
  return same([]) || (tops.length && same(['--', ...tops])) ? clone : null;
}

/**
 * Mira las copias y los `.tar` de las sesiones terminadas y dice qué está en un servidor. Lo borra sólo con `erase: true`:
 *   `cleared` `[{ path, bytes, against }]`, lo que se liberó o se liberaría, y contra qué clon y commit se comprobó;
 *   `kept` `[{ path, files, why }]`, lo que quedó de cada copia por ser único, y por qué quedó su `.git`;
 *   `whole` `[{ path, why }]`, lo que quedó entero; `inUse` y `pending`, cuántos; `blocked`, por qué no se miró ninguno.
 * `life`: los rastros de vida (`alive`, `open`, `jobs`, `error`). `live()`: las rutas en uso ahora, o null si no se sabe.
 * `inspect`, `remove`, `othersWrite` y `free(ruta)` (en Windows, ¿ningún proceso la tiene?) son del barrido.
 */
function sweepCopies({ jobsDir, now, idleMs = MIN_IDLE_MS, minBytes = MIN_BYTES, deadline, uid, life, live, erase = false, win, inspect, remove, free, othersWrite, git = gitIn }) {
  const res = { cleared: [], kept: [], whole: [], inUse: 0, pending: 0, blocked: life.error };
  let ids = [];
  try { ids = fs.readdirSync(jobsDir); } catch (e) { res.blocked = `no pude leer ${jobsDir} (${e.code})`; }
  if (res.blocked) return res;
  const jobs = ids.filter((n) => JOB_NAME.test(n)).sort().map((id) => readJob(jobsDir, id));
  const cutoff = now - Math.max(idleMs, MIN_IDLE_MS);
  const ended = (j) => ENDED.has(j.state) && j.at !== null && j.at <= cutoff && !life.jobs.has(j.id) && !j.sessions.some((s) => life.alive.has(s) || life.open.has(s));
  const own = (st) => uid === null || (st.uid === uid && !othersWrite(st, uid));
  const cwds = jobs.flatMap((j) => j.cwds);
  let clones = null;
  let unread = '';
  let lent = null;
  const act = (job, target, bytes, clone, run) => {
    if (!bytes) return;
    if (erase === true) {
      // justo antes de borrar: la sesión no volvió a arrancar y nadie entró mientras se miraba
      const inUse = live();
      if (!inUse) { res.whole.push({ path: target, why: 'no pude saber qué usan los procesos vivos' }); return; }
      const again = readJob(jobsDir, job.id);
      if (again.at !== job.at || again.state !== job.state || inUse.some((p) => inside(p, target)) || !free(target)) { res.inUse++; return; }
      let why = 'no se dejó borrar';
      try { bytes = run(); } catch (e) { bytes = 0; why = `no pude recortarla (${e.code || e.message})`; }
      if (!bytes) { res.whole.push({ path: target, why }); return; }
    }
    res.cleared.push({ path: target, bytes, against: `${clone.repo}, commit ${clone.tip}` });
  };
  for (const j of jobs) if (j.at === null) res.whole.push({ path: path.join(jobsDir, j.id), why: 'no pude leer su ficha' });
  // cada pasada empieza por un lugar distinto: las copias que quedan con algo propio se miran de nuevo cada vez, y si fueran
  // siempre primero y gastaran el tiempo, a las del final no se llegaría nunca
  const old = jobs.filter(ended);
  const start = Math.floor(Math.random() * old.length);
  for (const job of [...old.slice(start), ...old.slice(0, start)]) {
    const tmp = path.join(jobsDir, job.id, 'tmp');
    let names = [];
    try { if ([jobsDir, path.dirname(tmp), tmp].every((p) => { const st = fs.lstatSync(p); return st.isDirectory() && own(st); })) names = fs.readdirSync(tmp); } catch (_) { /* sin `tmp` */ }
    // una copia que falla (se fue mientras se la miraba, no se deja leer) se nombra, y la pasada sigue con las demás
    for (const top of names.map((n) => path.join(tmp, n))) try {
      const st = fs.lstatSync(top, { throwIfNoEntry: false });
      const tar = Boolean(st) && st.isFile() && /\.tar$/i.test(top) && st.size >= minBytes && st.size <= MAX_BYTES;
      if (!st || !own(st) || (!tar && !st.isDirectory())) continue;
      if (Date.now() >= deadline) { res.pending++; continue; }
      const copies = tar ? [] : copiesIn(top).filter((c) => c.bytes >= minBytes);
      if (!tar && !copies.length) continue;
      const verdict = inspect(top, { cutoff, deadline, uid, dev: fs.lstatSync(tmp).dev });
      if (verdict === 'timeout') { res.pending++; continue; }
      if (verdict === 'in-use' || cwds.some((p) => inside(p, top))) { res.inUse++; continue; }
      if (verdict !== 'stale') { res.whole.push({ path: top, why: 'no pude leer algo de adentro, u otro usuario puede escribir ahí' }); continue; }
      if (!clones) {
        const all = uploadedContents(cwds.filter((p) => !inside(p, jobsDir)), git);
        clones = all.filter((c) => c.ids);
        const broken = all.filter((c) => !c.ids).map((c) => c.repo).join(' ni ');
        unread = broken ? `no pude leer el clon ${broken}; de los demás, ` : 'de los clones de las sesiones, ';
        // recorrer todas las carpetas cuesta: se hace una vez, y sólo si hay un `.git` para borrar
        let found = null;
        lent = () => { found = found || [...jobs.flatMap((j) => borrowedUnder(path.join(jobsDir, j.id, 'tmp'))), ...all.flatMap((c) => borrowedBy(c.repo))]; return found; };
      }
      if (tar) {
        const clone = rebuiltFrom(top, clones, git);
        // el que cambió después de mirarlo queda
        if (clone) act(job, top, st.size, clone, () => { if (fs.lstatSync(top).ctimeMs !== st.ctimeMs) return 0; fs.unlinkSync(top); return st.size; });
        else res.whole.push({ path: top, why: `${unread}ninguno lo vuelve a armar igual desde un commit de la rama principal` });
      }
      for (const copy of copies) {
        if (Date.now() >= deadline) { res.pending++; continue; }
        const plan = judge(copy, { clones, unread, lent, win, git });
        if (plan.odd) { res.whole.push({ path: copy.path, why: plan.odd }); continue; }
        if (plan.kept.length || plan.gitWhy) res.kept.push({ path: copy.path, files: plan.kept, why: plan.gitWhy });
        act(job, copy.path, plan.drop.reduce((n, f) => n + f.st.size, plan.gitWhy ? 0 : copy.gitBytes), plan.clone, () => clear(copy, plan, { remove, win }));
      }
    } catch (e) { res.whole.push({ path: top, why: `falló al mirarla (${e.code || e.message})` }); }
  }
  return res;
}

module.exports = { sweepCopies, NOTE };
