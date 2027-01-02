#!/usr/bin/env node
'use strict';
/**
 * story-number.js — el número de una historia nueva, mirando todo lo que otra sesión pudo haber tomado.
 *
 *   node story-number.js next --repo <repo de historias> --epic <n> [--specs <carpeta>] [--no-fetch]
 *
 * Mirar sólo `main` no alcanza: dos sesiones de la misma máquina escriben a la vez, y la historia de la otra vive en su
 * worktree sin empujar, o en una rama sin pedido. Esto junta los números de la épica de cuatro lugares:
 *   1. `origin/main`: los archivos de historia de la carpeta y los renglones de `sprint-status.yaml`, también en subcarpetas;
 *   2. cada rama remota (después de traerlas): sus archivos de historia, y el número que nombra la rama;
 *   3. cada worktree del repo en esta máquina: su carpeta de historias en disco y sus subcarpetas, con lo que no está
 *      commiteado;
 *   en los tres, también las historias de los mapas de épicas que anota `.tycon/epic-maps.jsonl` (con índice generado,
 *   una historia del mapa no tiene archivo ni renglón en el estado del sprint);
 *   4. la carpeta de este clon, también en disco.
 * Un pedido abierto sale siempre de una rama remota: por eso no se pregunta aparte.
 *
 * Imprime JSON `{ epic, next, used, doubts, epic_in_use, epic_seen_in }` (`epic_in_use`: alguna rama o worktree ya tiene esa
 * épica, aunque sin historias: la usa el número de una épica nueva) y sale 0 si el número es seguro, 3 si hay duda (una rama que nombra un
 * número sin historia, ramas que no se pudieron traer, un worktree o un renglón del registro de mapas que no se pudo leer) y
 * 2 si la llamada está mal.
 * Con duda, `next` igual dice el número que saldría, pero la skill no lo asigna sola: lo pregunta.
 *
 * Es el único que da un número: story-without-bmad.js (la primera vez) también se lo pide a `collect`, con todas las carpetas
 * donde pueden vivir sus historias (`specs`, una lista), los números que ya leyó en su copia (`known`) y cómo leer el de un
 * .md por lo que dice adentro (`numberInside`): ahí una historia puede no tener el número en el nombre.
 */
const fs = require('fs');
const path = require('path');

const { spawnGit } = require(path.join(__dirname, '..', '..', 'tycon-pipeline', 'scripts', 'lib', 'path-resolver.js'));

// La épica es un número: va dentro de una expresión regular, y otro texto la cambiaría (`.*` encontraría todo, y
// `(a+)+` la colgaría). Las funciones que se exportan la validan también, no sólo la entrada del guion.
const EPIC_RE = /^\d+$/;
function epicOf(epic) {
  const e = String(epic == null ? '' : epic).trim();
  if (!EPIC_RE.test(e)) throw new Error(`story-number.js: la épica tiene que ser un número, no ${JSON.stringify(epic)}`);
  return e;
}

// `story-<épica>.<n>-<título>.md` (formato del arnés) o `<épica>-<n>-<título>.md` (formato de BMAD)
function numberOfFile(name, epic) {
  const m = String(name).match(/^(?:story-)?(\d+)[.-](\d+)[-.]/i);
  if (!m || m[1] !== String(epic)) return null;
  return Number(m[2]);
}

// el número de la épica que nombra una rama, con punto o guion (`<épica>.<n>` o `<épica>-<n>`), en cualquier lugar del nombre.
// Un número de historia tiene hasta tres cifras: `wt/Aimar-4-8276` es la sesión Aimar-4 con la historia 8.276, no la 4.8276.
// Tampoco nombran una historia una fecha entera (`rescate/x-<año>-<mes>-<día>`, con dos cifras cada uno: el mes y el día
// parecen la épica y la historia), una versión con su «v» (`release/v<mayor>.<menor>`) ni la rama de un robot que actualiza
// dependencias (`<paquete>-<versión>`)
const DATE = /(?<!\d)20[2-3]\d[-._](?:0[1-9]|1[0-2])[-._](?:0[1-9]|[12]\d|3[01])(?!\d)/g;
const VERSION = /(?<![a-z\d])v\d+(?:\.\d+)+/gi;
const DEPENDENCY_BRANCH = /^(?:dependabot|renovate)\//;
function numbersOfBranch(ref, epic) {
  const out = [];
  const re = new RegExp(`(?:^|[^\\d])${epicOf(epic)}[.-](\\d{1,3})(?!\\d)`, 'g');
  if (DEPENDENCY_BRANCH.test(ref)) return out;
  for (const m of String(ref).replace(DATE, ' ').replace(VERSION, ' ').matchAll(re)) out.push(Number(m[1]));
  return out;
}

// en Mac y en Windows, el mismo nombre con otras mayúsculas es el mismo archivo
const isSprintStatus = (file) => path.basename(file).toLowerCase() === 'sprint-status.yaml';
// renglones `8-153-titulo: draft` de sprint-status.yaml
function numbersOfSprintStatus(text, epic) {
  const out = [];
  const re = new RegExp(`^\\s*${epicOf(epic)}-(\\d+)-[\\w-]*\\s*:`, 'gm');
  for (const m of String(text || '').matchAll(re)) out.push(Number(m[1]));
  return out;
}

// los encabezados `### Story <épica>.<n>` (también `####` y `Historia`) de un mapa de épicas: con índice generado, una historia
// que tycon-create-epics dejó sólo en el mapa no tiene archivo ni renglón en sprint-status.yaml, y su número igual está tomado
function numbersOfMap(text, epic) {
  const out = [];
  const re = new RegExp(`^#{3,4}\\s+(?:Story|Historia)\\s+${epicOf(epic)}\\.(\\d+)\\b`, 'gm');
  for (const m of String(text || '').replace(/\r/g, '').matchAll(re)) out.push(Number(m[1]));
  return out;
}

// ¿el texto nombra la épica? `## Epic <épica>` / `## Épica <épica>` de un mapa o de `specs/epics-intro.md`, y el renglón
// `epic-<épica>:` del estado del sprint: una épica que todavía no tiene historias igual está tomada
function namesEpic(text, epic) {
  const e = epicOf(epic);
  const s = String(text || '').replace(/\r/g, '');
  return new RegExp(`^##\\s+(?:Epic|Épica|Epica)\\s+${e}(?!\\d)`, 'm').test(s) || new RegExp(`^\\s*epic-${e}\\s*:`, 'm').test(s);
}

// los mapas que anota `.tycon/epic-maps.jsonl` (un objeto por renglón), sólo los que viven dentro del repo. Una ruta con un
// salto de línea no es un mapa: a git se le pide uno por renglón, y partiría el pedido en dos. `broken`: hay un renglón que no
// se puede leer, y los números de ese mapa no se saben
function mapsOfRecord(text) {
  const out = [];
  for (const line of String(text || '').replace(/^\uFEFF/, '').replace(/\r/g, '').split('\n')) {
    if (!line.trim()) continue;
    let m;
    try { m = JSON.parse(line); } catch (_) { out.broken = true; continue; }
    const p = m && typeof m.epic_map === 'string' ? path.posix.normalize(m.epic_map.replace(/\\/g, '/')) : null;
    if (p && !/[\u0000-\u001f\u007f]/.test(p) && !p.startsWith('..') && !path.posix.isAbsolute(p) && !out.includes(p)) out.push(p);
  }
  return out;
}

function git(repo, args) {
  const r = spawnGit(repo, args, { timeout: 'none', maxBuffer: 64 * 1024 * 1024 });
  return { ok: r.status === 0, out: r.stdout || '', err: (r.stderr || '').trim() };
}

// varios objetos de una sola vez (`git cat-file --batch`): un proceso para todas las ramas, no uno por rama. Devuelve,
// por cada pedido (`<ref>:<ruta>` o un id), `{ type, data }` con los bytes, o null si no existe
function batch(repo, specs) {
  const out = new Map();
  const list = [...new Set(specs)];
  if (!list.length) return out;
  const r = spawnGit(repo, ['cat-file', '--batch'], { input: `${list.join('\n')}\n`, binary: true, timeout: 'none', maxBuffer: 1024 * 1024 * 1024 });
  // un lote que falla deja a todas las ramas sin leer: lo dice quien lo llama, como duda
  if (r.status !== 0 || !r.stdout) { out.failed = (r.error && r.error.message) || String(r.stderr || '').split('\n')[0] || `salió ${r.status}`; return out; }
  const buf = r.stdout;
  let pos = 0;
  for (const spec of list) {
    const nl = buf.indexOf(10, pos);
    if (nl < 0) break;
    const header = buf.slice(pos, nl).toString('utf8');
    pos = nl + 1;
    const m = header.match(/^[0-9a-f]+ (\w+) (\d+)$/);
    if (!m) { out.set(spec, null); continue; }
    const size = Number(m[2]);
    out.set(spec, { type: m[1], data: buf.slice(pos, pos + size) });
    pos += size + 1;
  }
  return out;
}

// las entradas de un árbol de git: `<modo> <nombre>\0<id en binario>`
function treeEntries(data, oidBytes) {
  const out = [];
  let pos = 0;
  while (pos < data.length) {
    const sp = data.indexOf(32, pos);
    const nul = data.indexOf(0, sp);
    if (sp < 0 || nul < 0) break;
    out.push({ mode: data.slice(pos, sp).toString('utf8'), name: data.slice(sp + 1, nul).toString('utf8'), oid: data.slice(nul + 1, nul + 1 + oidBytes).toString('hex') });
    pos = nul + 1 + oidBytes;
  }
  return out;
}

/**
 * Lo que cada rama tiene en la carpeta de historias y alrededor, con unos pocos procesos para todas las ramas: los nombres
 * de los archivos de la carpeta y cada `sprint-status.yaml` (también en subcarpetas), el registro de mapas, la introducción
 * de épicas y los mapas que el registro anota. Los árboles iguales de varias ramas se leen una vez.
 */
function readRefs(repo, refList, specs) {
  const fmt = git(repo, ['rev-parse', '--show-object-format']);
  const oidBytes = fmt.ok && fmt.out.trim() === 'sha256' ? 32 : 20;
  const text = (o) => (o && o.type === 'blob' ? o.data.toString('utf8') : null);
  const first = batch(repo, refList.flatMap((ref) => [`${ref}^{tree}`, `${ref}:.tycon/epic-maps.jsonl`, `${ref}:specs/epics-intro.md`]));
  const failures = [first.failed].filter(Boolean);
  // la carpeta de historias de cada rama, bajando desde la raíz carpeta por carpeta: así se distingue la rama que no la
  // tiene (normal: el árbol de arriba no la nombra) del árbol que el repo no tiene (duda: `cat-file` dice «missing» en
  // los dos casos si se pide `<rama>:<carpeta>` de una vez)
  const specsTree = new Map(); // rama → id del árbol de su carpeta de historias
  let at = new Map(); // rama → árbol en el que se está bajando
  for (const ref of refList) {
    const o = first.get(`${ref}^{tree}`);
    if (o && o.type === 'tree') at.set(ref, o);
    else if (!first.failed) failures.push(`falta el árbol raíz de ${ref} en el repo`);
  }
  const parts = specs === '.' ? [] : specs.split('/').filter(Boolean);
  for (let i = 0; i < parts.length && at.size; i++) {
    const want = new Map(); // rama → id de la carpeta siguiente
    for (const [ref, o] of at) {
      const e = treeEntries(o.data, oidBytes).find((x) => x.name === parts[i] && x.mode.startsWith('4'));
      if (e) want.set(ref, e.oid);
    }
    if (i === parts.length - 1) { for (const [ref, oid] of want) specsTree.set(ref, oid); break; }
    const got = batch(repo, [...want.values()]);
    if (got.failed) { failures.push(got.failed); break; }
    at = new Map();
    for (const [ref, oid] of want) {
      const o = got.get(oid);
      if (o && o.type === 'tree') at.set(ref, o);
      else failures.push(`falta el árbol ${oid.slice(0, 12)} de ${ref} en el repo`);
    }
  }
  const roots = batch(repo, [...new Set(specsTree.values())]);
  if (roots.failed) failures.push(roots.failed);
  // los nombres de cada árbol, recorridos por niveles: un proceso por nivel, para todas las ramas juntas
  const names = new Map(); // id de un árbol → sus archivos, con nombre e id
  const children = new Map(); // id de un árbol → ids de sus subcarpetas
  let level = [];
  // la carpeta es la raíz del repo (`--specs .`): su árbol ya está leído
  if (!parts.length) for (const [ref, o] of at) level.push({ oid: null, ref, entries: treeEntries(o.data, oidBytes) });
  for (const [ref, oid] of specsTree) {
    const o = roots.get(oid);
    if (o && o.type === 'tree') level.push({ oid: null, ref, entries: treeEntries(o.data, oidBytes) });
    else if (!roots.failed) failures.push(`falta el árbol ${oid.slice(0, 12)} de ${ref} en el repo`);
  }
  const rootOf = new Map();
  const visit = (key, entries) => {
    names.set(key, entries.filter((e) => !e.mode.startsWith('4')));
    children.set(key, entries.filter((e) => e.mode.startsWith('4')).map((e) => e.oid));
  };
  for (const l of level) { visit(`ref:${l.ref}`, l.entries); rootOf.set(l.ref, `ref:${l.ref}`); }
  // hasta el fondo, como `ls-tree -r`: los árboles de git no tienen ciclos, y cada nivel es un solo proceso
  // un árbol que el repo no tiene (un clon roto o a medias) es duda: sus historias no se pueden contar. Cada árbol se pide
  // una sola vez, así el recorrido termina aunque falte alguno
  const asked = new Set();
  let pending = [...new Set([...children.values()].flat())];
  while (pending.length) {
    const ask = pending.filter((oid) => !names.has(oid) && !asked.has(oid));
    for (const oid of ask) asked.add(oid);
    const got = batch(repo, ask);
    if (got.failed) { failures.push(got.failed); break; }
    for (const [oid, o] of got) {
      if (o && o.type === 'tree') visit(oid, treeEntries(o.data, oidBytes));
      else failures.push(`falta el árbol ${oid.slice(0, 12)} en el repo`);
    }
    pending = [...new Set(ask.flatMap((oid) => children.get(oid) || []))].filter((oid) => !names.has(oid) && !asked.has(oid));
  }
  const allNames = (key, seenKeys = new Set()) => {
    if (seenKeys.has(key)) return [];
    seenKeys.add(key);
    return [...(names.get(key) || []), ...(children.get(key) || []).flatMap((c) => allNames(c, seenKeys))];
  };
  const filesOf = new Map([...rootOf].map(([ref, key]) => [ref, allNames(key)]));
  const sprintsOf = (ref) => (filesOf.get(ref) || []).filter((f) => isSprintStatus(f.name)).map((f) => f.oid);
  const sprints = batch(repo, refList.flatMap(sprintsOf));
  if (sprints.failed) failures.push(sprints.failed);
  const maps = batch(repo, refList.flatMap((ref) => mapsOfRecord(text(first.get(`${ref}:.tycon/epic-maps.jsonl`))).map((m) => `${ref}:${m}`)));
  if (maps.failed) failures.push(maps.failed);
  const out = new Map();
  out.failed = failures[0] || null;
  for (const ref of refList) {
    out.set(ref, {
      files: (filesOf.get(ref) || []).map((f) => f.name),
      sprints: sprintsOf(ref).map((oid) => text(sprints.get(oid))),
      read: (rel) => text(first.get(`${ref}:${rel}`) || maps.get(`${ref}:${rel}`)),
    });
  }
  return out;
}

// lo que hay en la carpeta de historias en disco, y los .md y los estados del sprint de sus subcarpetas, tan hondo como se
// miran las ramas: un producto guarda sus historias en una carpeta por tema. Un enlace cuenta como lo que apunta, salvo el
// que vuelve a una carpeta de arriba. `unread` son las carpetas que no se pudieron leer; null, si no hay carpeta de historias
function filesOnDisk(dir) {
  const files = [];
  const unread = [];
  const visit = (d, above) => {
    const real = fs.realpathSync(d);
    if (above.includes(real)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (d === dir || e.name.endsWith('.md') || isSprintStatus(p)) files.push(p);
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      try { if (e.isDirectory() || (e.isSymbolicLink() && fs.statSync(p).isDirectory())) visit(p, [...above, real]); } catch (err) {
        if (err.code !== 'ENOENT') unread.push(p); // un enlace a nada no tiene historias
      }
    }
  };
  try { visit(dir, []); } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null;
    unread.push(dir);
  }
  return { files, unread };
}

// la carpeta de historias en una sola forma: sin `./` al principio ni barras al final, y `.` para la raíz del repo. Las
// ramas se recorren carpeta por carpeta con estos nombres, y `<rama>:./x` git lo lee relativo a la carpeta actual
function specsPath(specs) {
  const s = path.posix.normalize(String(specs || 'specs')).replace(/\/+$/, '');
  return s === '' ? '.' : s;
}

// la carpeta que se pasa con `--specs`, como la ven las ramas: relativa al repo, con `/`. Acepta `\`, una ruta absoluta
// que cae dentro del repo y `..` que vuelve a él. Primero por texto: un enlace dentro del clon (`specs` → `real-specs`) se
// mira en las ramas por su nombre, que es el que ellas tienen; la ruta real del disco se usa sólo si por texto queda
// afuera (`/tmp` y `/private/tmp` son la misma carpeta en Mac). Si queda afuera, `inside` es false; si la carpeta es un
// enlace que sale del repo, `linkOutside` es true: quien la llama lo dice como duda
function specsInRepo(repo, raw) {
  const real = (p) => { try { return fs.realpathSync.native(p); } catch (_) { return p; } };
  const out = (rel) => rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel);
  const forBranches = (rel) => specsPath(rel === '' ? '.' : rel.split(path.sep).join('/'));
  const abs = path.resolve(repo, String(raw).replace(/\\/g, '/'));
  const byText = path.relative(repo, abs);
  if (!out(byText)) {
    const linkOutside = fs.existsSync(abs) && out(path.relative(real(repo), real(abs)));
    // un enlace roto en el camino (la carpeta o una de arriba): `existsSync` sigue el enlace y no lo ve, `lstat` sí
    let brokenLink = false;
    let at = repo;
    for (const part of byText.split(path.sep).filter(Boolean)) {
      at = path.join(at, part);
      let st = null;
      try { st = fs.lstatSync(at); } catch (_) { break; }
      if (st.isSymbolicLink() && !fs.existsSync(at)) { brokenLink = true; break; }
    }
    return { inside: true, specs: forBranches(byText), linkOutside, brokenLink };
  }
  // la ruta tal como la ve el disco, aunque la carpeta todavía no exista: la del antepasado más cercano que sí existe
  let base = abs; const rest = [];
  while (!fs.existsSync(base) && path.dirname(base) !== base) { rest.unshift(path.basename(base)); base = path.dirname(base); }
  const byDisk = path.relative(real(repo), path.join(real(base), ...rest));
  if (!out(byDisk)) return { inside: true, specs: forBranches(byDisk), linkOutside: false };
  return { inside: false, specs: specsPath(String(raw).replace(/\\/g, '/')), linkOutside: false };
}

// `specs`: la carpeta de historias, o una lista de ellas. `known`: números que quien llama ya sabe tomados (`[{ n, where }]`).
// `numberInside(archivo)`: el número que un .md dice adentro, o 0; si tira, es una duda
function collect({ repo, epic: rawEpic, specs: rawSpecs = 'specs', fetch = true, known: already = [], numberInside = null }) {
  const epic = epicOf(rawEpic);
  const folders = [].concat(rawSpecs).map(specsPath);
  const used = [...already];
  const doubts = [];
  const add = (n, where) => { if (Number.isInteger(n)) used.push({ n, where }); };
  const epicWhere = [];
  const brokenRecords = [];
  const seen = (text, where) => { if (namesEpic(text, epic)) epicWhere.push(where); };
  const fromSprint = (text, where) => {
    for (const n of numbersOfSprintStatus(text, epic)) add(n, `${where} (sprint-status)`);
    seen(text, `${where} (sprint-status)`);
  };
  // lo que reserva números aunque la carpeta de historias no exista todavía: los mapas del registro y epics-intro.md
  const fromMaps = (read, where) => {
    const intro = read('specs/epics-intro.md');
    if (intro !== null) seen(intro, `${where} (specs/epics-intro.md)`);
    const maps = mapsOfRecord(read('.tycon/epic-maps.jsonl'));
    if (maps.broken) brokenRecords.push(where);
    for (const m of maps) {
      const map = read(m);
      if (map === null) continue;
      for (const n of numbersOfMap(map, epic)) add(n, `${where} (${m})`);
      seen(map, `${where} (${m})`);
    }
  };

  // sin ningún remoto no hay ramas de otra máquina que traer; sin uno llamado `origin`, se traen los que haya
  const remotes = fetch ? git(repo, ['remote']) : null;
  const names = remotes && remotes.ok ? remotes.out.split('\n').filter(Boolean) : ['origin'];
  if (fetch && names.length) {
    const f = git(repo, ['fetch', '--quiet', '--prune', names.includes('origin') ? 'origin' : '--all']);
    if (!f.ok) doubts.push(`no pude traer las ramas remotas (${f.err.split('\n')[0] || 'sin detalle'}): una historia de otra sesión puede faltar`);
  }

  // 1 y 2: main y las ramas remotas
  const refs = git(repo, ['for-each-ref', '--format=%(refname:short)', 'refs/remotes']);
  if (!refs.ok) doubts.push(`no pude listar las ramas remotas (${refs.err.split('\n')[0]})`);
  const branchNumbers = [];
  const refList = refs.ok ? refs.out.split('\n').filter((r) => r && !/\/HEAD$/.test(r)) : [];
  const byFolder = folders.map((specs) => readRefs(repo, refList, specs));
  const failed = byFolder.map((refsAt) => refsAt.failed).find(Boolean);
  if (failed) doubts.push(`no pude leer las ramas remotas de una vez (${failed}): una historia de otra sesión puede faltar`);
  for (const ref of refList) {
    for (const n of numbersOfBranch(ref.replace(/^[^/]+\//, ''), epic)) branchNumbers.push({ n, ref });
    for (const at of byFolder.map((refsAt) => refsAt.get(ref))) {
      for (const f of at.files) add(numberOfFile(f, epic), ref);
      for (const text of at.sprints) fromSprint(text, ref);
    }
    fromMaps(byFolder[0].get(ref).read, ref);
  }

  // 3 y 4: los worktrees de la máquina, este clon incluido, en disco
  const wt = git(repo, ['worktree', 'list', '--porcelain']);
  const trees = wt.ok ? wt.out.split('\n').filter((l) => l.startsWith('worktree ')).map((l) => l.slice(9)) : [repo];
  if (!wt.ok) doubts.push(`no pude listar los worktrees (${wt.err.split('\n')[0]})`);
  const cannotRead = (p) => doubts.push(`no pude leer ${p}: una historia de otra sesión puede faltar`);
  // null si no está; si está y no se puede leer, es una duda
  const textOf = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch (e) { if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') cannotRead(p); return null; } };
  for (const t of trees) {
    if (!fs.existsSync(t)) { doubts.push(`el worktree ${t} figura y no está en disco`); continue; }
    fromMaps((rel) => textOf(path.join(t, rel)), t);
    for (const dir of folders.map((specs) => path.join(t, specs))) {
      const disk = filesOnDisk(dir);
      if (disk === null) continue; // un worktree sin carpeta de historias: no tiene ninguna
      for (const f of disk.files) {
        add(numberOfFile(path.basename(f), epic), t);
        if (isSprintStatus(f)) fromSprint(textOf(f), t);
        if (!numberInside || !f.endsWith('.md')) continue;
        try { add(numberInside(f) || null, f); } catch (_) { disk.unread.push(f); }
      }
      disk.unread.forEach(cannotRead);
    }
  }

  if (brokenRecords.length) doubts.push(`no pude leer un renglón de .tycon/epic-maps.jsonl en ${brokenRecords[0]}${brokenRecords.length > 1 ? ` y ${brokenRecords.length - 1} más` : ''}: los números de ese mapa pueden estar tomados`);
  const max = used.reduce((m, u) => Math.max(m, u.n), 0);
  // una rama que nombra un número que ninguna historia tiene: otra sesión pudo haberlo tomado
  const known = new Set(used.map((u) => u.n));
  for (const b of branchNumbers) {
    if (!known.has(b.n) && b.n >= max) doubts.push(`la rama ${b.ref} nombra ${epic}.${b.n} y no encontré esa historia`);
  }
  const top = Math.max(max, ...branchNumbers.map((b) => b.n), 0);
  return { epic: String(epic), next: `${epic}.${top + 1}`, used, doubts, epic_in_use: used.length > 0 || epicWhere.length > 0, epic_seen_in: epicWhere };
}

function arg(argv, flag) {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : undefined;
}

function main(argv) {
  const cmd = argv[0];
  const repo = arg(argv, '--repo');
  const epic = arg(argv, '--epic');
  if (cmd !== 'next' || !repo || !EPIC_RE.test(String(epic || ''))) {
    process.stderr.write('uso: story-number.js next --repo <repo de historias> --epic <n> [--specs <carpeta>] [--no-fetch]\n');
    return 2;
  }
  if (!fs.existsSync(repo)) { process.stderr.write(`story-number.js: no existe ${repo}\n`); return 2; }
  const raw = arg(argv, '--specs') || 'specs';
  const where = specsInRepo(path.resolve(repo), raw);
  const r = collect({ repo: path.resolve(repo), epic, specs: where.specs, fetch: !argv.includes('--no-fetch') });
  // una carpeta fuera del repo, o que no existe en el clon, no ve ninguna historia y daría el primer número de la épica
  // callado; `specs` y `stories` pueden faltar todavía en un producto nuevo
  if (where.brokenLink) r.doubts.push(`la carpeta ${raw} es un enlace roto, o pasa por uno: en este clon no veo sus historias, y el número de las ramas puede no alcanzar`);
  if (where.linkOutside) r.doubts.push(`la carpeta ${raw} es un enlace que sale fuera del repo: en este clon sus historias no son las del repo, y el número de las ramas puede no alcanzar`);
  if (!where.inside) r.doubts.push(`la carpeta ${raw} no está dentro del repo: queda fuera del repo de historias, y la carpeta va relativa a él`);
  else if (!['specs', 'stories'].includes(where.specs) && !fs.existsSync(path.join(repo, where.specs))) r.doubts.push(`la carpeta ${raw} no existe en este clon: con ella no veo ninguna historia de la épica`);
  process.stdout.write(`${JSON.stringify(r, null, 2)}\n`);
  return r.doubts.length ? 3 : 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { collect, numberOfFile, numbersOfBranch, numbersOfSprintStatus, numbersOfMap, namesEpic, main };
