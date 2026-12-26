#!/usr/bin/env node
'use strict';
/**
 * scripts/ci/version-tag.js — el número de versión lo pone una etiqueta, no cada pedido.
 *
 * POR QUÉ EXISTE. Una máquina instalada sabe si hay algo nuevo comparando números `AAAA.MM.DD.N`. Cuando cada pedido
 * subía `version.json` a mano por encima de `main`, dos pedidos en paralelo tomaban el mismo número: la cola de merge
 * los combina sin choque (es el mismo cambio en la misma línea) y `main` quedaba dos veces con el mismo número, y una
 * máquina sin clon no bajaba el segundo. El número ahora sale de una ETIQUETA `v<número>` que se pone sobre un commit
 * de `main` ya probado: el que la noche de Windows dio en verde, uno por día (la segunda del día la aprueba una persona), o la punta en una versión urgente. Nadie empuja a `main` por fuera de la cola; sólo se etiqueta lo que ya entró.
 *
 * LA TRANSICIÓN. `version.json` gana `numbering: "merge-tag"` y su `version` queda FIJO: es el piso. Una máquina con el
 * código de antes sólo mira ese archivo: el pedido que trae este cambio lo sube una última vez, así esa máquina ve un
 * número mayor, baja, y lo que baja ya lee etiquetas. Las etiquetas arrancan por encima del piso.
 *
 *   plan --sha <commit> --run <id>
 *                               (lo corre el workflow version-tag.yml cuando termina una noche de Windows en verde, a
 *                               mano o programada) le pregunta a la plataforma qué trabajos corrió esa corrida y dice qué sigue, en la
 *                               salida `next` del paso: `tag` (corrió entera y en verde: se numera), `approval` (lo mismo,
 *                               pero hoy ya salió una versión: la segunda la aprueba una persona) o `none` (fue una corrida
 *                               parcial, o el commit ya tiene número). Falta un trabajo, o alguno no terminó en verde: 2.
 *   tag --sha <commit> [--approved true]
 *                               (lo corre el mismo workflow) trae `main` y las etiquetas; si `<commit>`
 *                               o uno posterior ya tiene número, no hace nada; si no está en `main`, no lo numera
 *                               (2); si hoy ya salió una versión y nadie aprobó otra, tampoco; si no, crea `v<número>` y la
 *                               empuja. `--dry-run` dice qué haría sin crear ni empujar.
 *   check-pr --base <rev> --tip <rev>
 *                               el paso `version` de scripts/ci/public-ci.sh: con la marca en la base, el pedido no
 *                               cambia el número ni la marca; sin la marca (antes de la transición), el número tiene que
 *                               SUBIR, como siempre.
 *
 * LOS TRABAJOS DE LA NOCHE. Que la corrida diga «verde» no alcanza: una corrida parcial (las suites que alguien nombra al
 * lanzarla) también termina en verde. Los que tienen que estar se leen del `windows-nightly.yml` del commit probado, cada
 * uno con su nombre, y se comparan con los que la plataforma dice que corrieron.
 *
 * EL NÚMERO. La fecha es la de hoy en UTC, pero nunca anterior a la de la última etiqueta ni a la del piso (un reloj
 * atrasado no da un número menor); `N` es 1 más el mayor `N` de esa fecha entre las etiquetas y el piso. Los que
 * etiquetan no se pisan (`concurrency` del job): dos versiones nunca toman el mismo número. Un commit anterior a uno ya
 * numerado no recibe número: sería una versión más alta con código más viejo. Una noche en rojo no numera nada: la
 * siguiente en verde trae todo lo que entró. Si hace falta antes, la versión urgente se lanza a mano (`workflow_dispatch`
 * sobre main).
 *
 * SALIDAS. 0 = hecho (etiquetó, o no le tocaba) · 1 = rojo (check-pr: el pedido toca lo que no debe) · 2 = no pude
 * (git falló, un `version.json` ilegible): nunca es un verde.
 */

const fs = require('fs');
const path = require('path');

const { spawnGit } = require(path.join(__dirname, '..', 'lib', 'clean-git-env.js'));
const VO = require(path.join(__dirname, '..', 'setup', 'harness', 'version-order.js'));
if (require.main === module) try { require('../lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto

const VERSION_FILE = 'version.json';
const NIGHTLY_FILE = 'windows-nightly.yml';
// la ruta entera la dice la corrida
const NIGHTLY_PATH = /^\.[a-z]+\/workflows\/windows-nightly\.yml$/;
const API_TRIES = 3;

/** La mayor de dos fechas `YYYY.MM.DD` (tienen largo fijo: se comparan como texto). */
const laterDay = (a, b) => (a >= b ? a : b);

/**
 * El número de la etiqueta que sigue. `today` (`YYYY.MM.DD`), `tags` (nombres de etiquetas: las que no son de número no
 * cuentan), `floor` (el `version` de `version.json`, o null).
 */
function nextNumber({ today, tags = [], floor = null }) {
  const known = (tags || []).map(VO.fromTag).filter(Boolean);
  if (floor && VO.isOrdered(floor)) known.push(floor);
  let date = today;
  for (const v of known) date = laterDay(date, VO.parts(v).day);
  return VO.next(date, known);
}

/**
 * Qué hacer con un commit probado: `{ action: 'tag', name, version }`, `{ action: 'skip', reason }` o
 * `{ action: 'refuse', reason }`. `ownTags`: las etiquetas que ya apuntan a ese commit; `laterTags`: las que lo contienen (la
 * suya incluida); `onMain`: si `main` lo contiene.
 */
function decide({ sha, onMain, ownTags = [], laterTags = [], today, tags = [], floor = null }) {
  const own = VO.bestTag(ownTags);
  if (own) return { action: 'skip', reason: `${String(sha).slice(0, 7)} ya tiene su número (${VO.tagName(own)})` };
  if (!onMain) return { action: 'refuse', reason: `${String(sha).slice(0, 7)} no está en main: no le pongo número` };
  const later = VO.bestTag(laterTags);
  if (later) return { action: 'skip', reason: `${String(sha).slice(0, 7)} ya está adentro de una versión más nueva (${VO.tagName(later)})` };
  const version = nextNumber({ today, tags, floor });
  return { action: 'tag', name: VO.tagName(version), version };
}

/** La versión que ya salió el día del número `version`, o null. Cuentan las etiquetas (la urgente también), no el piso. */
function sameDay(version, tags) {
  const { day } = VO.parts(version);
  return (tags || []).find((t) => { const v = VO.fromTag(t); return Boolean(v) && VO.parts(v).day === day; }) || null;
}

/**
 * Los nombres de los trabajos de una noche entera, leídos del texto de windows-nightly.yml: los de cada trabajo con
 * `if: ${{ !inputs.suites }}`, uno por escenario de su matriz. Tira si alguno no trae su nombre o su matriz: una lista de
 * menos dejaría numerar sin haber probado todo.
 */
function nightlyJobNames(text) {
  const all = String(text).split(/\r?\n/);
  const from = all.indexOf('jobs:');
  if (from < 0) throw new Error(`${NIGHTLY_FILE} no tiene «jobs:»`);
  const jobs = [];
  for (const l of all.slice(from + 1)) {
    const head = /^ {2}([\w-]+):\s*$/.exec(l);
    if (head) jobs.push({ id: head[1], own: [] });
    else if (jobs.length) jobs[jobs.length - 1].own.push(l);
  }
  const names = [];
  for (const j of jobs.filter((x) => x.own.includes('    if: ${{ !inputs.suites }}'))) {
    const name = j.own.map((l) => /^ {4}name: (.+)$/.exec(l)).find(Boolean);
    const matrix = j.own.map((l) => /^ {8}scenario: \[(.+)\]$/.exec(l)).find(Boolean);
    if (!name || !name[1].includes('${{ matrix.scenario }}') || !matrix) throw new Error(`${NIGHTLY_FILE}: el trabajo ${j.id} no trae su nombre con el escenario, o la lista de escenarios`);
    names.push(...matrix[1].split(',').map((s) => name[1].replace('${{ matrix.scenario }}', s.trim())));
  }
  if (!names.length) throw new Error(`${NIGHTLY_FILE} no tiene ningún trabajo de la noche entera`);
  if (new Set(names).size !== names.length) throw new Error(`${NIGHTLY_FILE} repite el nombre de un trabajo`);
  return names;
}

/**
 * ¿La corrida `run` probó `sha` entero y en verde? `jobs`: los que dio la plataforma; `expected`: los de `nightlyJobNames`.
 * `{ full: true }`, `{ partial: true }` (una corrida de suites nombradas: no numera y no es un error), `{ pending }` (un trabajo sin
 * resultado todavía: no medido) o `{ problem }`.
 */
function nightlyVerdict({ run, jobs, expected, sha }) {
  const r = run || {};
  const wrong = [
    [NIGHTLY_PATH.test(String(r.path)), `es de ${r.path}, no de ${NIGHTLY_FILE}`],
    [r.head_sha === sha, `probó ${String(r.head_sha).slice(0, 7)}, no ${String(sha).slice(0, 7)}`],
    [r.head_branch === 'main', `corrió sobre ${r.head_branch}, no sobre main`],
    [r.event === 'schedule' || r.event === 'workflow_dispatch', `la disparó ${r.event}`],
    [r.status === 'completed' && r.conclusion === 'success', `terminó en ${r.conclusion || r.status}`],
  ].find(([ok]) => !ok);
  if (wrong) return { problem: `la ejecución ${r.id} no sirve para numerar: ${wrong[1]}` };
  const got = expected.map((name) => ({ name, found: jobs.filter((j) => j.name === name) }));
  const missing = got.filter((g) => !g.found.length).map((g) => g.name);
  if (missing.length === expected.length && jobs.some((j) => /\(parcial, no cuenta como noche\)$/.test(String(j.name)))) return { partial: true };
  if (missing.length) return { problem: `la noche no corrió entera: faltan ${missing.length} de ${expected.length} trabajos (${missing.join(', ')})` };
  const bad = got.filter((g) => g.found.some((j) => j.status === 'completed' && j.conclusion !== 'success'));
  if (bad.length) return { problem: `la noche no está en verde: ${bad.map((g) => `${g.name} (${g.found.map((j) => j.conclusion || 'sin resultado').join(', ')})`).join(', ')}` };
  const pending = got.filter((g) => g.found.some((j) => j.status !== 'completed')).map((g) => g.name);
  if (pending.length) return { pending: `no medido: la plataforma todavía no da el resultado de ${pending.join(', ')}` };
  return { full: true };
}

/**
 * El paso `version` de la CI pública, sobre los dos `version.json` ya leídos (`null` = ese commit no lo trae).
 * `{ ok: true|false, blocked?: true, line }`.
 */
function checkPr(base, tip) {
  if (tip === null) return { ok: false, blocked: true, line: 'no pude correr: la punta no trae version.json' };
  if (base === null) return { ok: true, line: `version: la base no trae version.json; la punta dice ${tip.version}` };
  if (VO.numberedByTag(base)) {
    if (!VO.numberedByTag(tip)) return { ok: false, line: `version: la punta le saca a version.json la marca «numbering: ${VO.NUMBERING_BY_TAG}»: el número lo pone la etiqueta de cada día, y sin la marca las máquinas no lo saben` };
    if (tip.version !== base.version) return { ok: false, line: `version: la punta dice ${tip.version} y la base ${base.version}: el número lo pone una etiqueta, una por día; el pedido no toca version.json` };
    return { ok: true, line: `version: el número lo pone una etiqueta, una por día; version.json sigue en ${base.version} (el piso)` };
  }
  const cmp = VO.compare(tip.version, base.version);
  if (!VO.isOrdered(tip.version)) return { ok: false, line: `version: «${tip.version}» no tiene la forma AAAA.MM.DD.N` };
  if (cmp === null) return { ok: false, blocked: true, line: `no pude correr: la versión de la base, «${base.version}», no tiene la forma AAAA.MM.DD.N` };
  if (cmp > 0) return { ok: true, line: `version: ${base.version} → ${tip.version}` };
  return { ok: false, line: `version: la punta dice ${tip.version} y la base ${base.version}: cada pedido sube la versión (merge-pr.js bump-version, lo hace la skill de merge)` };
}

// ── git ────────────────────────────────────────────────────────────────────────────────────────────────────────────

function git(root, args) {
  const r = spawnGit(String(root), args, { timeout: 120000, maxBuffer: 1024 * 1024 });
  return { ok: r.status === 0, status: r.status, out: String(r.stdout || '').trim(), err: String(r.stderr || '').trim() };
}

/** El `version.json` de un commit: el objeto, `null` si no lo trae; tira si está y no se lee. */
function readVersionAt(root, rev) {
  const listed = git(root, ['ls-tree', '--name-only', rev, '--', VERSION_FILE]);
  if (!listed.ok) throw new Error(`no pude listar ${rev}: ${listed.err || 'git falló'}`);
  if (!listed.out.split('\n').includes(VERSION_FILE)) return null;
  const shown = git(root, ['show', `${rev}:${VERSION_FILE}`]);
  if (!shown.ok) throw new Error(`no pude leer ${VERSION_FILE} de ${rev}: ${shown.err || 'git falló'}`);
  let j;
  try { j = JSON.parse(shown.out.replace(/^﻿/, '')); } catch (e) { throw new Error(`${VERSION_FILE} de ${rev} no es JSON: ${e.message}`); }
  if (!j || typeof j !== 'object' || typeof j.version !== 'string') throw new Error(`${VERSION_FILE} de ${rev} no trae «version»`);
  return j;
}

function lines(text) { return String(text || '').split('\n').map((l) => l.trim()).filter(Boolean); }

/** Trae `main` y las etiquetas, y decide sobre `sha`: lo de `decide`, más `today` (la versión que ya salió hoy, o null). Tira si no puede. */
function look(root, { sha, today }) {
  if (!/^[0-9a-f]{40}$/.test(String(sha || ''))) throw new Error(`--sha tiene que ser el commit completo (40 hex), llegó «${sha}»`);
  const f = git(root, ['fetch', '-q', 'origin', '+refs/heads/main:refs/remotes/origin/main', `+refs/tags/${VO.TAG_PREFIX}*:refs/tags/${VO.TAG_PREFIX}*`]);
  if (!f.ok) throw new Error(`no pude traer main y las etiquetas: ${f.err || 'git fetch falló'}`);
  const inMain = git(root, ['merge-base', '--is-ancestor', sha, 'refs/remotes/origin/main']);
  if (!inMain.ok && inMain.status !== 1) throw new Error(`no pude mirar si ${sha.slice(0, 7)} está en main: ${inMain.err || 'git falló'}`);
  const all = git(root, ['tag', '--list', `${VO.TAG_PREFIX}*`]);
  // las que ya numeran ese commit: sólo las livianas, como las leen las máquinas
  const own = git(root, ['for-each-ref', '--points-at', sha, '--format=%(objecttype) %(refname:strip=2)', `refs/tags/${VO.TAG_PREFIX}*`]);
  const later = git(root, ['for-each-ref', '--contains', sha, '--format=%(objecttype) %(refname:strip=2)', `refs/tags/${VO.TAG_PREFIX}*`]);
  if (!all.ok || !own.ok || !later.ok) throw new Error(`no pude listar las etiquetas: ${all.err || own.err || later.err}`);
  const atSha = readVersionAt(root, sha);
  const light = (r) => lines(r.out).filter((l) => l.startsWith('commit ')).map((l) => l.slice('commit '.length));
  const d = decide({ sha, onMain: inMain.ok, ownTags: light(own), laterTags: light(later), today, tags: lines(all.out), floor: atSha ? atSha.version : null });
  return { ...d, already: d.action === 'tag' ? sameDay(d.version, lines(all.out)) : null };
}

function cmdTag(root, { sha, dryRun, today, approved }) {
  let d;
  try { d = look(root, { sha, today }); } catch (e) { return fail(`tag: ${e.message}`); }
  if (d.action === 'refuse') return fail(`tag: ${d.reason}`);
  if (d.action === 'skip') { console.log(`version-tag: ${d.reason}`); return 0; }
  // dos noches que terminan juntas pasan las dos por `plan` antes de que la primera etiquete: se vuelve a mirar acá
  if (d.already && !approved) { console.log(`version-tag: hoy ya salió ${d.already}, y sale una por día: ${sha.slice(0, 7)} queda sin número. Para sacar otra hoy, volvé a lanzar esta ejecución: pide la aprobación de una persona`); return 0; }
  if (dryRun) { console.log(`version-tag: pondría ${d.name} sobre ${sha.slice(0, 7)} (--dry-run: no creo ni empujo nada)`); return 0; }
  const made = git(root, ['tag', d.name, sha]);
  if (!made.ok) return fail(`tag: no pude crear ${d.name}: ${made.err}`);
  const pushed = git(root, ['push', '-q', 'origin', `refs/tags/${d.name}`]);
  if (!pushed.ok) return fail(`tag: no pude empujar ${d.name}: ${pushed.err} (la etiqueta quedó sólo en esta copia; volvé a lanzar la ejecución)`);
  console.log(`version-tag: ${d.name} sobre ${sha.slice(0, 7)}`);
  return 0;
}

/** `api(método, ruta)` → `{ status, json }` (`json` null si no es JSON). Tira si no contesta en `capMs` o se corta. */
function client({ token, repo, base, capMs = 30000 }) {
  // no se toma de weekly-release.js: este archivo es un control (`check-pr`), y lo que carga también lo sería
  return async (method, route) => {
    const r = await fetch(`${base}/repos/${repo}${route}`, { method, headers: { authorization: `Bearer ${token}`, accept: 'application/json' }, signal: AbortSignal.timeout(capMs) });
    const text = await r.text();
    try { return { status: r.status, json: JSON.parse(text) }; } catch (_) { return { status: r.status, json: null }; }
  };
}

/** Un GET a la API del repo, con reintentos si no contesta, contesta 5xx o pide esperar (429). Tira si no trae un 200 con JSON. */
async function ask(api, route, wait) {
  let last = '';
  for (let i = 1; i <= API_TRIES; i += 1) {
    try {
      const r = await api('GET', route);
      if (r.status === 200 && r.json) return r.json;
      last = r.status === 200 ? 'la respuesta no es JSON' : `HTTP ${r.status}`;
      if (r.status < 500 && ![200, 429].includes(r.status)) break;
    } catch (e) { last = e.message; }
    if (i < API_TRIES) await wait(i * 5000);
  }
  throw new Error(`no medido: la plataforma no contestó ${route}: ${last}`);
}

/** Lo que sigue con el commit que probó la corrida `run`: `{ next: 'tag'|'approval'|'none', why }`. Tira si no se puede numerar. */
async function plan(root, { sha, run, today, api, wait = (ms) => new Promise((r) => { setTimeout(r, ms); }) }) {
  if (!/^\d+$/.test(String(run || ''))) throw new Error(`--run tiene que ser el número de la ejecución, llegó «${run}»`);
  const d = look(root, { sha, today });
  const info = await ask(api, `/actions/runs/${run}`, wait);
  if (!info.path) throw new Error(`no medido: la plataforma no dio los datos de la ejecución ${run}`);
  if (!NIGHTLY_PATH.test(String(info.path))) throw new Error(`la ejecución ${run} es de ${info.path}, no de ${NIGHTLY_FILE}`);
  const file = git(root, ['show', `${sha}:${info.path}`]);
  if (!file.ok) throw new Error(`no pude leer ${NIGHTLY_FILE} de ${sha.slice(0, 7)}: ${file.err || 'git falló'}`);
  const expected = nightlyJobNames(file.out);
  // la corrida puede figurar terminada unos segundos antes que alguno de sus trabajos: se vuelve a preguntar
  let v = null;
  for (let i = 1; i <= API_TRIES && (!v || v.pending); i += 1) {
    if (i > 1) await wait((i - 1) * 5000);
    const page = await ask(api, `/actions/runs/${run}/jobs?per_page=100`, wait);
    if (!Array.isArray(page.jobs) || page.total_count !== page.jobs.length) throw new Error(`no medido: la plataforma no dio la lista entera de trabajos de la ejecución ${run}`);
    v = nightlyVerdict({ run: info, jobs: page.jobs, expected, sha });
  }
  if (v.problem || v.pending) throw new Error(v.problem || v.pending);
  if (v.partial) return { next: 'none', why: 'fue una ejecución parcial de Windows: ninguna versión sale de ella' };
  if (d.action === 'refuse') throw new Error(d.reason);
  if (d.action === 'skip') return { next: 'none', why: d.reason };
  const green = `los ${expected.length} trabajos de Windows corrieron y están en verde sobre ${sha.slice(0, 7)}`;
  if (d.already) return { next: 'approval', why: `${green}, y hoy ya salió ${d.already}: la segunda versión del día espera la aprobación de una persona` };
  return { next: 'tag', why: `${green}: le toca su número` };
}

async function cmdPlan(root, { sha, run, today }) {
  const { GITHUB_TOKEN: token, GITHUB_REPOSITORY: repo, GITHUB_API_URL: base, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary } = process.env;
  if (!token || !repo || !base || !output) return fail('plan: faltan GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_API_URL o GITHUB_OUTPUT: corre en Actions (version-tag.yml), que las pone');
  try {
    const p = await plan(root, { sha, run, today, api: client({ token, repo, base }) });
    console.log(`version-tag: ${p.why}`);
    // quien aprueba ve en el resumen de la corrida qué commit es y por qué se le pide
    if (summary) fs.appendFileSync(summary, `${p.why}\n`);
    fs.appendFileSync(output, `next=${p.next}\n`);
    return 0;
  } catch (e) { return fail(`plan: ${e.message}`); }
}

function cmdCheckPr(root, { base, tip }) {
  if (!base || !tip) return fail('check-pr: faltan --base y --tip');
  let b; let t;
  try { b = readVersionAt(root, base); t = readVersionAt(root, tip); } catch (e) { console.log(`no pude correr: ${e.message}`); return 9; }
  const r = checkPr(b, t);
  console.log(r.line);
  if (r.blocked) return 9;
  return r.ok ? 0 : 1;
}

function fail(message) { console.error(`version-tag: ${message}`); return 2; }

function main(argv) {
  const [cmd, ...rest] = argv;
  const opt = (name) => { const i = rest.indexOf(name); return i >= 0 ? rest[i + 1] : null; };
  const root = opt('--root') || process.cwd();
  // `--today` sólo para las pruebas: la fecha de verdad es la del reloj, en UTC
  const today = opt('--today') || VO.day(Math.floor(Date.now() / 1000));
  if (cmd === 'plan') return cmdPlan(root, { sha: opt('--sha'), run: opt('--run'), today });
  if (cmd === 'tag') return cmdTag(root, { sha: opt('--sha'), dryRun: rest.includes('--dry-run'), today, approved: opt('--approved') === 'true' });
  if (cmd === 'check-pr') return cmdCheckPr(root, { base: opt('--base'), tip: opt('--tip') });
  console.error('uso: version-tag.js plan --sha <commit> --run <id> [--root <dir>] · version-tag.js tag --sha <commit> [--approved true] [--dry-run] [--root <dir>] · version-tag.js check-pr --base <rev> --tip <rev> [--root <dir>]');
  return 2;
}

if (require.main === module) Promise.resolve(main(process.argv.slice(2))).then((c) => process.exit(c), (e) => { console.error(e); process.exit(2); });

module.exports = { nextNumber, decide, sameDay, nightlyJobNames, nightlyVerdict, client, plan, checkPr, readVersionAt, main };
