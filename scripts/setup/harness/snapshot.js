'use strict';
// snapshot.js — la copia de seguridad que el mecanismo de instalación toma ANTES de cada cambio en la máquina.
//
// Qué guarda: antes de `install`, `update`, `apply`, `rollback`, `uninstall`, la migración de la línea de arranque y el
// aplicador de cada `startup`, una carpeta `~/.tycon/state/harness/backups/<YYYYMMDD-HHMMSS>/` (hora UTC; si
// ya existe, sufijo `-2`, `-3`…) con los archivos tal cual (en `files/`) y un `manifest.json`: `schema`, `seq` (la
// secuencia que ordena las copias: la mayor + 1, nunca el reloj), `from` y `to` (las versiones), `reason`, `at`, `hash`
// del conjunto, `sources` (los commits completos de cada fuente, a dónde `rollback` lleva los árboles; null en
// las copias que no los saben) y, por archivo, `path`, `existed`, `sha256`, `copy` (dónde quedó
// dentro de la carpeta) y `sha256_after`, que escribe `finish` cuando el cambio terminó. Se escribe en `<carpeta>.tmp`
// y se renombra: una copia a medias nunca parece una copia.
//
// Por qué la lista es FIJA y declarada acá (y no «lo que el aplicador diga que tocó»): es la tabla de los archivos del dev que el arnés
// modifica y que, si quedan mal, dejan la máquina sin trabajar: `settings.json`, `CLAUDE.md`, `tycon.json`, el espejo y el
// despliegue de Codex (`AGENTS.md`, `hooks.json`, `config.toml`), los git hooks globales y sus `.local`, los
// `~/.claude/commands/*.md` DEL ARNÉS (los que trae `<árbol>/commands/`) y los dos LaunchAgents. Una lista que se arma
// en cada corrida no se puede comparar con nada; ésta la verifica una prueba (T20). Lo regenerable
// (sellos, logs, candados, los perfiles de Codex por agente) no entra. Va un poco MÁS allá de esos archivos en dos
// puntos, a propósito (ver `files`): el `AGENTS.md` que escribe el espejo y los comandos propios del dev (también los
// de las subcarpetas de la carpeta de comandos).
//
// Retención: si el conjunto tiene el mismo `hash` que la copia más reciente, no se crea otra (el aplicador corre en cada
// arranque y casi nunca cambia nada). Quedan las 5 más nuevas MÁS la `reason: install` más vieja, que no rota nunca: es
// «cómo estaba la máquina antes del arnés». Las demás `install` cuentan dentro de las 5.
//
// Abierta y cerrada: toda copia nace con `open: true` (también la reusada, que se reabre sin tocar su `sha256_after`), y
// la cierra su operación al terminar, bien o con error (`open: false` y `closed_by`; `failed` si falló con el proceso
// vivo). Una copia que sigue abierta cuando arranca otra operación es un cambio que se cortó a la mitad: el arranque la
// nombra con `openCopyNotice` y da el comando para volver. Por eso una abierta no se reusa (la operación nueva toma la
// suya), la poda no la borra (ni a la copia a la que vuelve una `before-rollback` abierta), y el primer cierre manda: un
// segundo cierre de la misma copia no lo pisa. Las abiertas más viejas las cierra sólo la operación que lo pide
// (`older`: la que reescribió todo, aplicador completo y salud en verde), salvo las `before-rollback`: ésas guardan en
// `rollback_to` a qué copia volvía la vuelta atrás, y las cierra sólo la vuelta atrás que termina o un cambio de versión
// (`beforeRollback`). Una copia sin el campo (anterior a la marca) cuenta cerrada.
//
// Nunca toca los `.bak` que el dev ya tiene al lado de sus archivos (los dejaron corridas sueltas del aplicador): ni los
// lee, ni los mueve, ni los borra. `countBak` sólo los cuenta, para que `doctor` diga que existen y que no los gestiona.
//
// Núcleo público: sin dependencias, sin leer el perfil del equipo ni `renames.json`. Funciones puras respecto del HOME:
// reciben `home` y `env`; `os.homedir()` y `process.env` sólo como valores por defecto.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { writeAtomic } = require('./state');
const { backupsDir } = require('./tycon-home.js');   // la ruta de las copias la sabe una sola pieza

const SCHEMA = 1;
// quién abrió la copia: una marca de este proceso. Una copia abierta por OTRO proceso que ya no está es un corte; una
// abierta por éste es la de la operación en curso (el arranque), que una operación de adentro (la actualización, la
// mudanza del clon de skills) reusa sin cerrarla
const OWNER = crypto.randomBytes(8).toString('hex');
const KEEP = 5;
const MANIFEST = 'manifest.json';
const NAME_RE = /^(\d{8}-\d{6})(?:-(\d+))?$/;
const LAUNCH_AGENTS = ['ar.com.tycon.harness-env.plist', 'ar.com.tycon.examen-periodico.plist'];

/** La carpeta de las copias. */
function backupsRoot(home = os.homedir()) {
  return backupsDir(home);
}

/** El valor de una variable si está puesta y no vacía; si no, null. */
function envPath(env, key) {
  const v = env && env[key];
  return typeof v === 'string' && v !== '' ? v : null;
}

/** Los nombres de `<dir>/*.md`, en orden; una carpeta que no está (o no se puede leer) no aporta ninguno. */
function mdNames(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter((d) => !d.isDirectory() && d.name.endsWith('.md'))
      .map((d) => d.name)
      .sort();
  } catch (_) {
    return [];
  }
}

// La carpeta de git y la de dependencias de una subcarpeta enlazada a un repo no traen comandos: no se entra
const NOT_COMMANDS = new Set(['.git', 'node_modules']);
/**
 * Los `*.md` de las SUBCARPETAS de `dir` (los de su raíz los da `mdNames`), como rutas relativas: primero los de una
 * carpeta, después los de sus subcarpetas, en orden. Un enlace a una carpeta se sigue y cada carpeta real se recorre una
 * vez (un enlace que vuelve no da vueltas). Es el mismo recorrido con que la mudanza del lugar busca los comandos
 * propios: lo que ella puede reescribir tiene que estar en la copia. Una carpeta que no se puede leer no aporta ninguno,
 * y un archivo que no se puede leer no entra: son archivos de la persona, y uno ilegible no deja a la máquina sin copia.
 */
// el recorrido de las subcarpetas corre en cada copia: con un tope de carpetas y de profundidad, una carpeta de
// comandos enorme (o un árbol de enlaces) no la demora sin fin. Lo que queda afuera del tope se anota en la copia
const TOPE_CARPETAS = 300;
const TOPE_PROFUNDIDAD = 8;
function nestedMdPaths(dir, notas = null) {
  const out = [];
  const seen = new Set();
  let cortado = false;
  const walk = (folder, rel) => {
    if (seen.size >= TOPE_CARPETAS || rel.length > TOPE_PROFUNDIDAD) { cortado = true; return; }
    let key = folder;
    try { key = fs.realpathSync(folder); } catch (_) { /* no existe o no se llega: abajo no lista nada */ }
    if (seen.has(key)) return;
    seen.add(key);
    let items;
    try { items = fs.readdirSync(folder, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : (a.name > b.name ? 1 : 0))); } catch (_) { return; }
    const folders = [];
    for (const it of items) {
      let isFolder = it.isDirectory();
      const file = path.join(folder, it.name);
      if (!isFolder && it.isSymbolicLink()) { try { isFolder = fs.statSync(file).isDirectory(); } catch (_) { isFolder = false; } }
      if (isFolder) { if (!NOT_COMMANDS.has(it.name)) folders.push(it.name); continue; }
      if (!rel.length || !it.name.endsWith('.md')) continue;
      // sólo lo que se puede leer: uno sin permiso (o un enlace que no lleva a nada) haría tirar a la copia entera, y la
      // mudanza tampoco lo puede reescribir
      try { fs.accessSync(file, fs.constants.R_OK); } catch (_) { continue; }
      out.push(path.join(...rel, it.name));
    }
    for (const n of folders) walk(path.join(folder, n), [...rel, n]);
  };
  walk(dir, []);
  if (cortado && Array.isArray(notas)) notas.push(`las subcarpetas de ${dir} pasan el tope (${TOPE_CARPETAS} carpetas o ${TOPE_PROFUNDIDAD} niveles): lo que está más allá no tiene copia`);
  return out;
}

// un comando que es un enlace a sí mismo (o a una vuelta de enlaces) no tiene contenido que copiar: leerlo tira ELOOP y
// dejaba a la máquina sin copia entera. Se saca de la lista y se anota
function sinVueltaDeEnlaces(dir, nombres, notas) {
  return nombres.filter((n) => {
    try { fs.statSync(path.join(dir, n)); return true; } catch (e) {
      if (!e || e.code !== 'ELOOP') return true;
      if (Array.isArray(notas)) notas.push(`${path.join(dir, n)} es un enlace que vuelve sobre sí mismo: sin contenido, no tiene copia`);
      return false;
    }
  });
}

/**
 * La lista fija de archivos que se copian, en rutas absolutas, sin duplicados y en un orden estable.
 * Respeta `TYCON_SETTINGS_PATH`, `CLAUDE_MD_PATH`, `CODEX_HOME`, `CODEX_AGENTS_MD_PATH` y `TYCON_GIT_HOOKS_DIR`
 * (vacías = sin poner, como el `${VAR:-…}` de los scripts).
 *
 * Dos casos donde la lista va más allá de la medición, a propósito:
 *   · El espejo `AGENTS.md` lo escribe `sync-claude-md-blocks.sh/.ps1` en `CODEX_AGENTS_MD_PATH` o en
 *     `~/.codex/AGENTS.md` — no mira `CODEX_HOME`. Se copia ése; el de `$CODEX_HOME/AGENTS.md`, si es otro, también.
 *   · Los comandos son la unión de `<tree>/commands/*.md` (los del arnés; `tree` por defecto es el enlace
 *     el lugar del arnés, `place.js`) y de los `~/.claude/commands/*.md` que ya existen: la lista se arma con el árbol
 *     de ANTES del pull, y un comando nuevo de la actualización puede llamarse igual que uno propio del dev. Y los
 *     de las subcarpetas de la carpeta de comandos, que son todos del dev: la mudanza del lugar los reescribe, y sin su
 *     copia una vuelta atrás no los devuelve.
 */
function files({ home = os.homedir(), env = process.env, tree, notas = null } = {}) {
  const claude = require('./tycon-home.js').claudeDir(home);
  const codex = envPath(env, 'CODEX_HOME') || path.join(home, '.codex');
  const mirror = envPath(env, 'CODEX_AGENTS_MD_PATH') || path.join(home, '.codex', 'AGENTS.md');
  const gitHooks = envPath(env, 'TYCON_GIT_HOOKS_DIR') || path.join(home, '.git-hooks');
  const commandsDir = path.join(claude, 'commands');
  const P = require('./place.js');
  const defaultTree = P.resolvePlace({ home }).dir || P.placePath(home);
  const commands = [...new Set([...mdNames(path.join(tree || defaultTree, 'commands')), ...sinVueltaDeEnlaces(commandsDir, mdNames(commandsDir), notas)])].sort();
  const list = [
    envPath(env, 'TYCON_SETTINGS_PATH') || path.join(claude, 'settings.json'),
    envPath(env, 'CLAUDE_MD_PATH') || path.join(claude, 'CLAUDE.md'),
    path.join(claude, 'tycon.json'),
    // la configuración en uso, si no es la de arriba (una máquina mudada): la vieja se retira y quedaría sin copia
    ...(() => { try { const f = require('./tycon-home.js').configFile(home); return path.resolve(f) === path.resolve(path.join(claude, 'tycon.json')) ? [] : [f]; } catch (_) { return []; } })(),
    mirror,
    path.join(codex, 'AGENTS.md'),
    path.join(codex, 'hooks.json'),
    path.join(codex, 'config.toml'),
    path.join(gitHooks, 'pre-commit'),
    path.join(gitHooks, 'post-commit'),
    path.join(gitHooks, 'pre-push'),          // el freno antes de publicar
    path.join(gitHooks, 'prepare-commit-msg'), // el rastro de la ejecución en cada commit
    path.join(gitHooks, 'pre-commit.local'),
    path.join(gitHooks, 'post-commit.local'),
    path.join(gitHooks, 'pre-push.local'),
    path.join(gitHooks, 'prepare-commit-msg.local'),
    ...commands.map((n) => path.join(commandsDir, n)),
    ...nestedMdPaths(commandsDir, notas).map((rel) => path.join(commandsDir, rel)),
    ...LAUNCH_AGENTS.map((n) => path.join(home, 'Library', 'LaunchAgents', n)),
  ];
  return [...new Set(list)];
}

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** El contenido de un archivo, o null si no está. Cualquier otro error (permisos, una carpeta) tira: no se miente «no existía». */
function readOrNull(file) {
  try {
    return fs.readFileSync(file);
  } catch (e) {
    if (e && (e.code === 'ENOENT' || e.code === 'ENOTDIR')) return null;
    throw new Error(`snapshot: no se pudo leer ${file} (${(e && e.code) || e.message})`);
  }
}

/** `YYYYMMDD-HHMMSS` en UTC. */
function stamp(now) {
  const iso = new Date(now).toISOString(); // 2026-10-02T12:34:56.789Z
  return `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}-${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}`;
}

/** El nombre de una carpeta de copia, partido: fecha y sufijo numérico (sin sufijo = 1); null si no es una copia. */
function nameKey(name) {
  const m = NAME_RE.exec(name);
  return m ? [m[1], m[2] ? Number(m[2]) : 1] : null;
}

const seqOf = (manifest) => (Number.isInteger(manifest.seq) && manifest.seq > 0 ? manifest.seq : null);

/**
 * Más nueva primero. Manda la secuencia del manifiesto (`seq`), que no depende del reloj: con el reloj corregido hacia
 * atrás, la copia recién tomada sigue siendo la más nueva. Las copias sin `seq` (anteriores a
 * ella) van debajo, por nombre: fecha y, dentro del mismo segundo, sufijo numérico.
 */
function newestFirst(a, b) {
  const sa = seqOf(a.manifest); const sb = seqOf(b.manifest);
  if (sa !== null || sb !== null) {
    if (sa === null) return 1;
    if (sb === null) return -1;
    if (sa !== sb) return sb - sa;
  }
  if (a.key[0] !== b.key[0]) return a.key[0] < b.key[0] ? 1 : -1;
  return b.key[1] - a.key[1];
}

/**
 * Las copias válidas (con manifiesto legible), la más nueva primero: `[{ dir, name, manifest }]`. `problems` (opcional)
 * recibe lo que no se pudo leer —la carpeta de copias, o el manifiesto de una copia—, para quien tiene que distinguir
 * «no pude leer» de «no hay». Sin la carpeta no hay copias, y no es un problema.
 */
function list(home = os.homedir(), { problems } = {}) {
  const root = backupsRoot(home);
  const report = (text) => { if (Array.isArray(problems)) problems.push(text); };
  let names;
  try {
    names = fs.readdirSync(root);
  } catch (e) {
    if (e.code !== 'ENOENT') report(`no pude leer la carpeta de copias (${e.code || e.message})`);
    return [];
  }
  const out = [];
  for (const name of names) {
    const key = nameKey(name);
    if (!key) continue; // `.tmp` a medias o algo que no es nuestro: ni se lista ni se toca
    const dir = path.join(root, name);
    let manifest;
    try {
      manifest = JSON.parse(fs.readFileSync(path.join(dir, MANIFEST), 'utf8'));
    } catch (e) {
      report(`copia ${name}: no pude leer su manifiesto (${e.code || e.message})`);
      continue;
    }
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) { report(`copia ${name}: no pude leer su manifiesto (no es un objeto)`); continue; }
    out.push({ dir, name, manifest, key });
  }
  out.sort(newestFirst);
  return out.map(({ dir, name, manifest }) => ({ dir, name, manifest }));
}

/**
 * Retención: deja las 5 más nuevas MÁS la `reason: install` más vieja (fija). Borra sólo carpetas de copia con
 * manifiesto legible; nunca un `.bak` del dev ni nada que no reconozca. `protect` (una carpeta) no se borra nunca: es
 * la que `take` acaba de crear. Devuelve las carpetas borradas.
 */
function prune(home = os.homedir(), { protect = null } = {}) {
  const all = list(home);
  const keep = new Set(all.slice(0, KEEP).map((b) => b.dir));
  for (const p of Array.isArray(protect) ? protect : [protect]) if (p) keep.add(p);
  const installs = all.filter((b) => b.manifest.reason === 'install');
  if (installs.length) keep.add(installs[installs.length - 1].dir);
  // una abierta es la única constancia de un cambio que se cortó, y la copia a la que vuelve una `before-rollback`
  // abierta es lo que necesita la vuelta atrás que se retoma: ninguna de las dos se poda mientras siga abierta
  for (const b of all) {
    if (!isOpen(b.manifest)) continue;
    keep.add(b.dir);
    const to = b.manifest.reason === 'before-rollback' ? b.manifest.rollback_to : null;
    const target = typeof to === 'string' && to ? all.find((c) => c.name === to) : null;
    if (target) keep.add(target.dir);
  }
  // la copia de ANTES de la versión instalada (la más nueva cuyos `sources` difieren de los de la copia más nueva) es a
  // dónde vuelve `rollback` sin opciones: cinco arranques que cambian settings.json no la pueden podar
  const newest = all.find((b) => b.manifest.sources);
  if (newest) {
    const cur = JSON.stringify(newest.manifest.sources);
    const before = all.find((b) => b.manifest.sources && JSON.stringify(b.manifest.sources) !== cur);
    if (before) keep.add(before.dir);
  }
  const removed = [];
  for (const b of all) {
    if (keep.has(b.dir)) continue;
    fs.rmSync(b.dir, { recursive: true, force: true });
    removed.push(b.dir);
  }
  return removed;
}

const FULL_SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
/** `sources` del manifiesto: `{ <fuente>: <sha completo> }` o null. Un sha corto no sirve para mover un árbol: tira. */
function checkSources(sources) {
  if (sources === null || sources === undefined) return null;
  if (typeof sources !== 'object' || Array.isArray(sources)) throw new TypeError('snapshot.take: `sources` tiene que ser { <fuente>: <sha> }');
  const out = {};
  for (const [name, sha] of Object.entries(sources)) {
    if (typeof sha !== 'string' || !FULL_SHA.test(sha)) throw new TypeError(`snapshot.take: sources.${name} no es un commit completo (${JSON.stringify(sha)})`);
    out[name] = sha;
  }
  return out;
}

/**
 * Toma la copia. Si el conjunto es igual al de la copia más reciente, no crea otra y devuelve ésa (`created: false`),
 * salvo con `force` (cuando el mecanismo mueve árboles, en `rollback` y en `uninstall` la
 * copia es SIEMPRE nueva, así su `sha256_after` es el de ESE cambio). `sources` (`{ harness, agent_skills }`, commits
 * completos) queda en el manifiesto: es a dónde `rollback --to` lleva los árboles.
 * Después de crear, aplica la retención. `now` (Date o milisegundos) es el reloj: por defecto, el de la máquina.
 * @returns {{ dir: string, created: boolean, pruned: string[] }}
 */
// `protect`: carpetas de copia que la retención de ESTA toma no puede borrar (el destino de un rollback).
// `rollbackTo`: en una `before-rollback`, el nombre de la copia a la que vuelve (el aviso de un corte lo da).
function take({ home = os.homedir(), env = process.env, tree, reason, from = null, to = null, force = false, sources = null, protect = [], rollbackTo = null, now = new Date() } = {}) {
  if (typeof reason !== 'string' || !reason) throw new TypeError('snapshot.take: falta `reason` (install, update, apply, startup, before-rollback, uninstall…)');
  const commits = checkSources(sources);
  const notas = [];
  const entries = files({ home, env, tree, notas }).map((p) => {
    const buf = readOrNull(p);
    return { path: p, buf, existed: buf !== null, sha256: buf === null ? null : sha256(buf) };
  });
  const hash = sha256(JSON.stringify(entries.map((e) => [e.path, e.sha256])));
  const existing = list(home);
  const latest = existing[0];
  // reusada: se reabre (un corte de esta operación también tiene que quedar a la vista), sin tocar su «después». La de
  // un corte (abierta por otro proceso) no se reusa: su cierre le sacaría el aviso. La abierta por este mismo proceso es
  // la de la operación que lanzó a ésta: se reusa sin reabrirla (`nested`), y la cierra la que la tomó
  if (!force && latest && latest.manifest.hash === hash) {
    if (!isOpen(latest.manifest)) {
      reopen(latest.dir, now);
      return { dir: latest.dir, created: false, pruned: [] };
    }
    if (latest.manifest.opened_by === OWNER) return { dir: latest.dir, created: false, nested: true, pruned: [] };
  }
  // la secuencia: la mayor que haya + 1 (no el reloj; ver `newestFirst`)
  const seq = existing.reduce((max, b) => Math.max(max, seqOf(b.manifest) || 0), 0) + 1;

  const root = backupsRoot(home);
  fs.mkdirSync(root, { recursive: true });
  const base = stamp(now);
  let dir = null;
  let tmp = null;
  for (let n = 1; n < 1000 && !dir; n++) {
    const candidate = path.join(root, n === 1 ? base : `${base}-${n}`);
    if (fs.existsSync(candidate)) continue;
    try {
      fs.mkdirSync(`${candidate}.tmp`); // el reclamo: dos copias en el mismo segundo no eligen el mismo nombre
    } catch (e) {
      if (e && e.code === 'EEXIST') continue;
      throw e;
    }
    dir = candidate;
    tmp = `${candidate}.tmp`;
  }
  if (!dir) throw new Error(`snapshot: no encontré un nombre libre para ${base} en ${root}`);

  try {
    const filesDir = path.join(tmp, 'files');
    fs.mkdirSync(filesDir);
    const manifestFiles = entries.map((e, i) => {
      let copy = null;
      if (e.existed) {
        copy = `files/${String(i + 1).padStart(2, '0')}-${path.basename(e.path)}`;
        const dest = path.join(tmp, copy);
        fs.writeFileSync(dest, e.buf);
        try { fs.chmodSync(dest, fs.statSync(e.path).mode & 0o777); } catch (_) { /* el modo es cortesía: el contenido ya está */ }
      }
      return { path: e.path, existed: e.existed, sha256: e.sha256, sha256_after: null, copy };
    });
    const manifest = {
      schema: SCHEMA, seq, from, to, reason, at: new Date(now).toISOString(), hash, sources: commits,
      open: true, opened_at: new Date(now).toISOString(), opened_by: OWNER, ...(rollbackTo ? { rollback_to: String(rollbackTo) } : {}), files: manifestFiles,
      // lo que la copia no tomó y por qué (una vuelta de enlaces, el tope del recorrido): no se calla
      ...(notas.length ? { notes: notas } : {}),
    };
    fs.writeFileSync(path.join(tmp, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    fs.renameSync(tmp, dir);
  } catch (e) {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* el temporal ya no está */ }
    throw e;
  }
  return { dir, created: true, pruned: prune(home, { protect: [dir, ...(Array.isArray(protect) ? protect : [protect])] }) };
}

/** Una ruta comparable: absoluta y sin el `/private` con que macOS resuelve /tmp y /var. */
const comparable = (p) => path.resolve(String(p)).replace(/^\/private(?=\/(?:var|tmp|etc)\/)/, '');
const COPY_RE = /^files\/[^/\\]+$/;
/** La ruta real: la del archivo, o la de su carpeta más cercana que exista, con los enlaces resueltos. */
function realish(p) {
  let base = path.resolve(String(p)); const rest = [];
  for (;;) {
    try { return path.join(fs.realpathSync(base), ...rest); } catch (_) { /* no existe: se sube un nivel */ }
    const up = path.dirname(base);
    if (up === base) return path.resolve(String(p));
    rest.unshift(path.basename(base)); base = up;
  }
}

/**
 * Los archivos del manifiesto de `copy` que se pueden usar: la ruta, absoluta y (resuelta) dentro de la HOME o en la lista
 * fija de hoy (las variables de `files` pueden ponerla en otro lado); la copia, `files/<nombre>` dentro de la carpeta. Un
 * manifiesto tocado a mano no hace escribir, borrar ni leer fuera de eso. `skipped` son las rutas que no pasan.
 * @returns {{ files: object[], skipped: string[] }}
 */
function safeFiles(copy, { home = os.homedir(), env = process.env, tree } = {}) {
  const all = copy && copy.manifest && Array.isArray(copy.manifest.files) ? copy.manifest.files : [];
  const homeDir = comparable(realish(home));
  let declared = null;
  const isDeclared = (p) => {
    if (!declared) { try { declared = new Set(files({ home, env, tree }).map(comparable)); } catch (_) { declared = new Set(); } }
    return declared.has(comparable(p));
  };
  const out = { files: [], skipped: [] };
  for (const f of all) {
    if (!f || typeof f.path !== 'string') continue;
    // dentro de la HOME por el nombre y también por donde llevan los enlaces
    const okPath = path.isAbsolute(f.path) && ((comparable(f.path).startsWith(comparable(home) + path.sep) && comparable(realish(f.path)).startsWith(homeDir + path.sep)) || isDeclared(f.path));
    const okCopy = f.copy === null || f.copy === undefined || (typeof f.copy === 'string' && COPY_RE.test(f.copy) && !f.copy.endsWith('/..'));
    if (okPath && okCopy) out.files.push(f); else out.skipped.push(f.path);
  }
  return out;
}

/** ¿La copia está abierta? Sólo con `open: true`: una sin el campo es anterior a la marca y cuenta cerrada. */
const isOpen = (manifest) => Boolean(manifest && typeof manifest === 'object' && manifest.open === true);
/** ¿Ya la cerró una operación? (`open: false`; una sin el campo no la cerró nadie que la conozca). */
const isClosed = (manifest) => Boolean(manifest && typeof manifest === 'object' && manifest.open === false);

/** El manifiesto de `dir`, o null si no se puede leer. */
function readManifest(dir) {
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(path.join(dir, MANIFEST), 'utf8')); } catch (_) { return null; }
  return manifest && typeof manifest === 'object' && !Array.isArray(manifest) ? manifest : null;
}
/** Reescribe el manifiesto de `dir` con `patch`; null si no se pudo leer. */
function patchManifest(dir, patch) {
  const manifest = readManifest(dir);
  if (!manifest) return null;
  Object.assign(manifest, patch);
  writeAtomic(path.join(dir, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}
function reopen(dir, now = new Date()) {
  return patchManifest(dir, { open: true, opened_at: new Date(now).toISOString(), opened_by: OWNER, closed_by: null });
}

/**
 * Cierra la copia sin tocar nada más (`open: false` y `closed_by`): la reusada, que ya tiene el «después» de su
 * operación, y la de una operación que falló (`closedBy: 'failed'`). Si ya estaba cerrada no la toca: el primer cierre
 * manda. Con `older` y `home`, cierra además las abiertas más viejas (`closeOlder`). Devuelve el manifiesto, o null
 * (manifiesto ilegible: la copia no se pudo cerrar, y lo dice por `log`).
 */
function close(dir, { closedBy = null, home = null, older = false, beforeRollback = null, spare = null, log = null } = {}) {
  const current = readManifest(dir);
  if (!current) { if (log) log(`copia de seguridad ${path.basename(String(dir))}: no pude leer su manifiesto, no la cerré`); return null; }
  if (isClosed(current)) return current;
  const m = patchManifest(dir, { open: false, closed_by: closedBy || 'closed' });
  if (m && older && home) closeOlder(home, dir, { beforeRollback, spare, log });
  return m;
}

/**
 * El cambio terminó: escribe `sha256_after` de cada archivo (null si después no está) y cierra la copia (`closed_by`:
 * `closedBy` o su `reason`). Si ya estaba cerrada no la toca (el primer cierre manda). Con `older`, cierra además las
 * abiertas más viejas, salvo `spare` (la copia de la operación que lanzó a ésta: la cierra ella). Devuelve el manifiesto.
 */
function finish(dir, { home = os.homedir(), env = process.env, closedBy = null, older = false, beforeRollback = null, spare = null, log = null } = {}) { // eslint-disable-line no-unused-vars
  const file = path.join(dir, MANIFEST);
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (isClosed(manifest)) return manifest;
  for (const f of manifest.files || []) {
    const buf = readOrNull(f.path);
    f.sha256_after = buf === null ? null : sha256(buf);
  }
  manifest.open = false;
  manifest.closed_by = closedBy || manifest.reason || 'finish';
  writeAtomic(file, `${JSON.stringify(manifest, null, 2)}\n`);
  if (older) closeOlder(home, dir, { beforeRollback, spare, log });
  return manifest;
}

/**
 * Las abiertas más viejas que `dir` se cierran con el nombre de `dir`: su operación reescribió todo. Las
 * `before-rollback` sólo con `beforeRollback`, que dice con qué (`'rollback'`: la vuelta atrás que las terminó;
 * `'superseded'`: un cambio de versión que las dejó sin sentido). `spare` (una carpeta) no se toca: es la copia de la
 * operación que lanzó a ésta (el arranque que muda la máquina), sigue en curso y la cierra ella con su «después».
 * La que no se pudo cerrar sigue abierta y avisando: se dice por `log`. Si `dir` no está en la lista de `home` (puede
 * pasar sin falla, por ejemplo tras mudar las copias), no se sabe cuáles son más viejas: no cierra ninguna y lo dice.
 */
function closeOlder(home, dir, { beforeRollback = null, spare = null, log = null } = {}) {
  const all = list(home);
  const at = all.findIndex((b) => path.resolve(b.dir) === path.resolve(dir));
  if (at < 0) {
    if (log) log(`copia de seguridad ${path.basename(String(dir))}: no está en la lista de copias de esta máquina, no cerré ninguna más vieja`);
    return;
  }
  for (const b of all.slice(at + 1)) {
    if (!isOpen(b.manifest)) continue;
    // por el nombre: la mudanza lleva las copias a otra carpeta y la ruta de la que se lanzó ya no es ésa
    if (spare && b.name === path.basename(String(spare))) continue;
    const isBefore = b.manifest.reason === 'before-rollback';
    if (isBefore && !beforeRollback) continue;
    try { close(b.dir, { closedBy: isBefore ? beforeRollback : path.basename(dir), log }); } catch (e) { if (log) log(`copia de seguridad ${b.name}: no pude cerrarla (${e.message}), sigue abierta`); }
  }
}

/** Lo que encabeza el aviso de una copia abierta en `state.notice`: con eso se lo saca cuando ya no vale. */
const CUT_NOTICE_PREFIX = 'a medias: ';

/**
 * El aviso de un cambio que se cortó: la copia abierta más nueva de `copies` (`list()`), o null si no hay. `cmd` es
 * cómo se nombra a harness.js en el texto. Una `before-rollback` abierta es una vuelta atrás cortada: el comando la
 * termina con el `--to` que anotó (`rollback_to`), nunca vuelve a ella misma. Una copia sin `sha256_after` vuelve por
 * piezas (`rollback.js` no restaura archivos enteros sin el «después»), y el aviso lo dice.
 */
function openCopyNotice(copies, { cmd = 'harness.js' } = {}) {
  const open = (Array.isArray(copies) ? copies : []).filter((c) => c && isOpen(c.manifest));
  if (!open.length) return null;
  const c = open[0];
  const m = c.manifest;
  const more = open.length > 1 ? `; hay ${open.length - 1} copia(s) abierta(s) más (${cmd} rollback --list)` : '';
  if (m.reason === 'before-rollback') {
    const how = m.rollback_to ? `${cmd} rollback --to ${m.rollback_to} la termina` : `${cmd} rollback --list muestra a dónde volver`;
    return `${CUT_NOTICE_PREFIX}una vuelta atrás se cortó (copia ${c.name}, ${m.at || '—'}): ${how}${more}`;
  }
  const noAfter = !(m.files || []).some((f) => f && typeof f.sha256_after === 'string');
  const pieces = noAfter ? ' por piezas (la copia no sabe cómo quedaron los archivos después)' : '';
  return `${CUT_NOTICE_PREFIX}un cambio del arnés se cortó (copia ${c.name}, ${m.reason || 'sin motivo'}, ${m.at || '—'}): ${cmd} rollback --to ${c.name} vuelve a como estaba${pieces}${more}`;
}

/**
 * El aviso del arranque sobre las copias: el de la copia abierta (`openCopyNotice`) o, si no ve ninguna pero hubo algo
 * que no pudo leer (la carpeta de copias, o el manifiesto de una copia que puede ser la cortada), el aviso de que no
 * pudo mirar. Lleva el mismo encabezado: el doctor lo vuelve a mirar y lo saca cuando ya se puede leer y no hay
 * ninguna abierta. null si no hay copias abiertas y se leyó todo.
 */
function cutNoticeOf(home, { cmd = 'harness.js' } = {}) {
  const problems = [];
  const open = openCopyNotice(list(home, { problems }), { cmd });
  if (open || !problems.length) return open;
  return `${CUT_NOTICE_PREFIX}no pude mirar si un cambio del arnés se cortó (${problems.join('; ')}): si una copia quedó abierta, no la veo; ${cmd} rollback --list muestra las que se leen`;
}

/** `notice` sin el tramo del aviso de copia abierta (los tramos van separados por « · »); null si no queda nada. */
function stripCutNotice(notice) {
  if (typeof notice !== 'string' || !notice) return notice || null;
  const rest = notice.split(' · ').filter((s) => !s.startsWith(CUT_NOTICE_PREFIX));
  return rest.length ? rest.join(' · ') : null;
}

/**
 * El aviso guardado (`state.notice`) tal como vale ahora: el tramo de una copia a medias lo calculó un arranque anterior,
 * y se vuelve a mirar si hay una copia abierta. Si no la hay, sale sin ese tramo (null si no queda nada); si no se pudo
 * leer todo, sale entero y dice que no se pudo confirmar. Sin ese tramo, el aviso tal cual. No escribe nada. Lo usan
 * `doctor` (harness.js) y el Arranque del pipeline (harness-freshness.js): los dos dicen lo mismo (T-474).
 */
function pendingNotice(home, notice, { cmd = 'harness.js' } = {}) {
  if (!notice) return null;
  if (!String(notice).split(' · ').some((part) => part.startsWith(CUT_NOTICE_PREFIX))) return notice;
  const problems = [];
  let open = false;
  try { open = Boolean(openCopyNotice(list(home, { problems }), { cmd })); } catch (e) { problems.push(e.message); }
  if (open) return notice;
  if (problems.length) return `${notice} (no pude confirmar si la copia sigue abierta: ${problems.join('; ')})`;
  return stripCutNotice(notice);
}

/** Cuántos `.bak*` del dev hay al lado de los archivos de la lista (`settings.json.bak.<ts>`, `pre-commit.bak-<ts>`…). */
function countBak({ home = os.homedir(), env = process.env, tree } = {}) {
  const found = new Set();
  for (const p of files({ home, env, tree })) {
    const dir = path.dirname(p);
    const prefix = `${path.basename(p)}.bak`;
    let names;
    try { names = fs.readdirSync(dir); } catch (_) { continue; }
    for (const n of names) if (n.startsWith(prefix)) found.add(path.join(dir, n));
  }
  return found.size;
}

module.exports = {
  SCHEMA, KEEP, CUT_NOTICE_PREFIX, backupsRoot, files, take, finish, close, isOpen, openCopyNotice, cutNoticeOf, stripCutNotice, pendingNotice, list, prune,
  countBak, safeFiles,
};
