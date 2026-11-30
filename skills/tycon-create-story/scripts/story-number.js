#!/usr/bin/env node
'use strict';
/**
 * story-number.js — el número de una historia nueva, mirando todo lo que otra sesión pudo haber tomado.
 *
 *   node story-number.js next --repo <repo de historias> --epic <n> [--specs <carpeta>] [--no-fetch]
 *
 * Mirar sólo `main` no alcanza: dos sesiones de la misma máquina escriben a la vez, y la historia de la otra vive en su
 * worktree sin empujar, o en una rama sin pedido. Esto junta los números de la épica de cuatro lugares:
 *   1. `origin/main`: los archivos de historia de la carpeta y los renglones de `sprint-status.yaml`;
 *   2. cada rama remota (después de traerlas): sus archivos de historia, y el número que nombra la rama;
 *   3. cada worktree del repo en esta máquina: su carpeta de historias en disco, con lo que no está commiteado;
 *   en los tres, también las historias de los mapas de épicas que anota `.tycon/epic-maps.jsonl` (con índice generado,
 *   una historia del mapa no tiene archivo ni renglón en el estado del sprint);
 *   4. la carpeta de este clon, también en disco.
 * Un pedido abierto sale siempre de una rama remota: por eso no se pregunta aparte.
 *
 * Imprime JSON `{ epic, next, used, doubts }` y sale 0 si el número es seguro, 3 si hay duda (una rama que nombra un
 * número sin historia, ramas que no se pudieron traer, un worktree que no se pudo leer) y 2 si la llamada está mal.
 * Con duda, `next` igual dice el número que saldría, pero la skill no lo asigna sola: lo pregunta.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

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
// Un número de historia tiene hasta tres cifras: `wt/Aimar-4-8276` es la sesión Aimar-4 con la historia 8.276, no la 4.8276
function numbersOfBranch(ref, epic) {
  const out = [];
  const re = new RegExp(`(?:^|[^\\d])${epicOf(epic)}[.-](\\d{1,3})(?!\\d)`, 'g');
  for (const m of String(ref).matchAll(re)) out.push(Number(m[1]));
  return out;
}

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

// los mapas que anota `.tycon/epic-maps.jsonl` (un objeto por renglón), sólo los que viven dentro del repo
function mapsOfRecord(text) {
  const out = [];
  for (const line of String(text || '').replace(/^\uFEFF/, '').replace(/\r/g, '').split('\n')) {
    let m;
    try { m = JSON.parse(line); } catch (_) { continue; }
    const p = m && typeof m.epic_map === 'string' ? path.posix.normalize(m.epic_map.replace(/\\/g, '/')) : null;
    if (p && !p.startsWith('..') && !path.posix.isAbsolute(p) && !out.includes(p)) out.push(p);
  }
  return out;
}

function git(repo, args) {
  const r = spawnSync('git', ['-C', repo, ...args], { windowsHide: true, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return { ok: r.status === 0, out: r.stdout || '', err: (r.stderr || '').trim() };
}

function filesOfRef(repo, ref, specs) {
  const r = git(repo, ['ls-tree', '-r', '--name-only', ref, '--', specs]);
  return r.ok ? r.out.split('\n').filter(Boolean).map((f) => path.posix.basename(f)) : null;
}

function filesOnDisk(dir) {
  try { return fs.readdirSync(dir); } catch (_) { return null; }
}

function collect({ repo, epic: rawEpic, specs = 'specs', fetch = true }) {
  const epic = epicOf(rawEpic);
  const used = [];
  const doubts = [];
  const add = (n, where) => { if (Number.isInteger(n)) used.push({ n, where }); };

  if (fetch) {
    const f = git(repo, ['fetch', '--quiet', '--prune', 'origin']);
    if (!f.ok) doubts.push(`no pude traer las ramas remotas (${f.err.split('\n')[0] || 'sin detalle'}): una historia de otra sesión puede faltar`);
  }

  // 1 y 2: main y las ramas remotas
  const refs = git(repo, ['for-each-ref', '--format=%(refname:short)', 'refs/remotes']);
  if (!refs.ok) doubts.push(`no pude listar las ramas remotas (${refs.err.split('\n')[0]})`);
  const branchNumbers = [];
  for (const ref of refs.ok ? refs.out.split('\n').filter((r) => r && !/\/HEAD$/.test(r)) : []) {
    const files = filesOfRef(repo, ref, specs);
    if (files) for (const f of files) add(numberOfFile(f, epic), ref);
    for (const n of numbersOfBranch(ref.replace(/^[^/]+\//, ''), epic)) branchNumbers.push({ n, ref });
    const sprint = git(repo, ['show', `${ref}:${specs}/sprint-status.yaml`]);
    if (sprint.ok) for (const n of numbersOfSprintStatus(sprint.out, epic)) add(n, `${ref} (sprint-status)`);
    const record = git(repo, ['show', `${ref}:.tycon/epic-maps.jsonl`]);
    if (record.ok) for (const m of mapsOfRecord(record.out)) {
      const map = git(repo, ['show', `${ref}:${m}`]);
      if (map.ok) for (const n of numbersOfMap(map.out, epic)) add(n, `${ref} (${m})`);
    }
  }

  // 3 y 4: los worktrees de la máquina, este clon incluido, en disco
  const wt = git(repo, ['worktree', 'list', '--porcelain']);
  const trees = wt.ok ? wt.out.split('\n').filter((l) => l.startsWith('worktree ')).map((l) => l.slice(9)) : [repo];
  if (!wt.ok) doubts.push(`no pude listar los worktrees (${wt.err.split('\n')[0]})`);
  for (const t of trees) {
    const dir = path.join(t, specs);
    const files = filesOnDisk(dir);
    if (files === null) {
      if (fs.existsSync(t)) continue; // un worktree sin carpeta de historias: no tiene ninguna
      doubts.push(`el worktree ${t} figura y no está en disco`);
      continue;
    }
    for (const f of files) add(numberOfFile(f, epic), t);
    let sprint = null;
    try { sprint = fs.readFileSync(path.join(dir, 'sprint-status.yaml'), 'utf8'); } catch (_) { /* sin sprint-status */ }
    for (const n of numbersOfSprintStatus(sprint, epic)) add(n, `${t} (sprint-status)`);
    let record = null;
    try { record = fs.readFileSync(path.join(t, '.tycon', 'epic-maps.jsonl'), 'utf8'); } catch (_) { /* sin registro */ }
    for (const m of mapsOfRecord(record)) {
      let map = null;
      try { map = fs.readFileSync(path.join(t, m), 'utf8'); } catch (_) { continue; }
      for (const n of numbersOfMap(map, epic)) add(n, `${t} (${m})`);
    }
  }

  const max = used.reduce((m, u) => Math.max(m, u.n), 0);
  // una rama que nombra un número que ninguna historia tiene: otra sesión pudo haberlo tomado
  const known = new Set(used.map((u) => u.n));
  for (const b of branchNumbers) {
    if (!known.has(b.n) && b.n >= max) doubts.push(`la rama ${b.ref} nombra ${epic}.${b.n} y no encontré esa historia`);
  }
  const top = Math.max(max, ...branchNumbers.map((b) => b.n), 0);
  return { epic: String(epic), next: `${epic}.${top + 1}`, used, doubts };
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
  const specs = arg(argv, '--specs') || 'specs';
  const r = collect({ repo: path.resolve(repo), epic, specs, fetch: !argv.includes('--no-fetch') });
  // una carpeta mal escrita, de otra máquina o con `\` no ve ninguna historia y daría el primer número de la épica
  // callado; `specs` y `stories` pueden faltar todavía en un producto nuevo
  if (specs.includes('\\')) r.doubts.push(`la carpeta ${specs} está escrita con \`\\\`: va con \`/\`, relativa al repo`);
  else if (path.isAbsolute(specs)) r.doubts.push(`la carpeta ${specs} no está dentro del repo: va relativa al repo de historias`);
  else if (!['specs', 'stories'].includes(specs) && !fs.existsSync(path.join(repo, specs))) r.doubts.push(`la carpeta ${specs} no existe en este clon: con ella no veo ninguna historia de la épica`);
  process.stdout.write(`${JSON.stringify(r, null, 2)}\n`);
  return r.doubts.length ? 3 : 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { collect, numberOfFile, numbersOfBranch, numbersOfSprintStatus, main };
