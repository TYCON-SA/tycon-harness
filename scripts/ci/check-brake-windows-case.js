#!/usr/bin/env node
'use strict';
/**
 * check-brake-windows-case.js — un freno que entra o cambia trae su caso de Windows con una ruta del bash de Git.
 *
 * Por qué: un freno de riesgo entró con la CI de Windows en verde porque ningún caso le pasaba una ruta como la escribe
 * el bash de Git (`/c/…`), y en Windows dejaba pasar `git -C /c/…` sin que nada lo midiera (T-1466, T-1467). El banco
 * corre cada freno en Windows, pero sólo con los casos que tiene: un freno sin ese caso sale verde sin haber visto la
 * forma que falla.
 *
 * La regla. Un freno es un gancho de `scripts/setup/hooks-list.json` con `"effect": "blocks"`, identificado por el
 * nombre de su guion, como lo cuenta el banco. La entrada única de los frenos de consola (`pre-bash.js`) no es uno: sus
 * miembros están en la lista y se miden de a uno. Un freno cambia si el rango toca su guion, y entra si la lista de la
 * punta lo tiene y la de la base no. Cada freno que entra o cambia necesita al menos un caso del banco
 * (`scripts/controls-bench/cases/hooks/`) que:
 *   - es de ese freno (el guion del caso tiene su nombre) y «debe frenar»: uno que sólo pasa no prueba que frene;
 *   - corre en Windows (no declara `so`, o su `so` trae `win32`);
 *   - le pasa una ruta del bash de Git en lo que el freno lee (su entrada, sus argumentos o su entorno; no la nota ni lo
 *     que prepara el caso): una variable `${…_MSYS}` del banco (`${FIXTURE_MSYS}`, `${SANDBOX_HOME_MSYS}`), o una ruta
 *     escrita con la unidad a la manera del bash de Git (`/c/…` o `/d/…`). Un caso que arma la ruta con `pwd` no cuenta:
 *     lo usan cientos de casos para otra cosa, y no se distingue de uno que no le pasa ninguna ruta al freno.
 * Sin ese caso, rojo nombrando el freno. Un freno del banco cuyos casos «debe frenar» declaran todos otro sistema (el de
 * producción, sólo `darwin`) queda afuera y se lista aparte, como en `--one-per-guard` del banco.
 *
 * Con `--range <base>...<punta>` mira lo que trae el rango (el que la CI le pasa: el del pedido o el de la cola). Sin
 * rango mira todos los frenos y lo dice. Mira el guion del freno, no las bibliotecas que usa: un cambio en una biblioteca
 * compartida lo miden los casos de todos los frenos que la usan, y pedirle un caso a cada uno sería pedirlo a casi todos.
 *
 * Uso: node scripts/ci/check-brake-windows-case.js [--root <carpeta>] [--range <base>...<punta>]
 * Sale 0 sin rojos, 1 con rojos y 2 si no pudo leer la lista, los casos o el rango.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const HOOKS_LIST = 'scripts/setup/hooks-list.json';
const CASES_DIR = 'scripts/controls-bench/cases/hooks';
const NAME = 'brake-windows-case';
// una variable del banco con la forma del bash de Git (runner.js, pathShapes) o una ruta con la unidad escrita así
// (`/c/…` o `/d/…`: una letra suelta cualquiera confunde `/a/b.txt` o `sed -e /x/d` con una unidad)
const GIT_BASH_PATH = /\$\{[A-Z_]*_MSYS\}|(?:^|[\s"'=:(])\/[cd]\/[^\s"']/;
// lo que el caso le da al freno: lo que lee por la entrada, sus argumentos y su entorno (no la nota ni lo que prepara)
const caseInput = (c) => JSON.stringify([c.stdin, c.args, c.env]);

/** El guion de un `spec` de la lista, relativo a la raíz del repo, o null si no es de una forma conocida. */
function specPath(spec) {
  const s = String(spec || '');
  if (s.startsWith('@tcg:')) return `scripts/hooks/${s.slice('@tcg:'.length)}`;
  if (/^[a-z0-9-]+\/scripts\//.test(s)) return `skills/${s}`;
  return null;
}

/** Los frenos de una lista de ganchos (su texto): `{ ok, brakes: Map<nombre, ruta> }` o `{ ok: false, error }`. */
function brakesOf(text, where) {
  let list;
  try { list = JSON.parse(text); } catch (e) { return { ok: false, error: `no pude leer ${where}: ${e.message}` }; }
  if (!list || !Array.isArray(list.hooks)) return { ok: false, error: `${where} no trae «hooks»` };
  const brakes = new Map();
  for (const h of list.hooks) {
    if (!h || h.effect !== 'blocks') continue;
    const rel = specPath(h.spec);
    if (!rel) return { ok: false, error: `${where}: no sé dónde vive el freno «${h.spec}»` };
    brakes.set(path.posix.basename(rel), rel);
  }
  return { ok: true, brakes };
}

/** Las definiciones de ganchos de los casos del banco: `{ ok, defs }` o `{ ok: false, error }`. */
function readCases(root) {
  const dir = path.join(root, CASES_DIR);
  let names;
  try { names = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort(); } catch (e) { return { ok: false, error: `no pude leer ${CASES_DIR}: ${e.code || e.message}` }; }
  const defs = [];
  for (const f of names) {
    let raw;
    try { raw = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { return { ok: false, error: `no pude leer ${CASES_DIR}/${f}: ${e.message}` }; }
    for (const d of Array.isArray(raw.hooks) ? raw.hooks : [raw]) if (d && Array.isArray(d.cases)) defs.push(d);
  }
  return { ok: true, defs };
}

const brakeName = (h) => path.posix.basename(String(h.script || h.hook || '').replace(/\\/g, '/'));
const runsOnWindows = (h, c) => { const so = c.so || h.so; return !so || so.includes('win32'); };

/**
 * Lo que el banco dice de cada freno: `{ withCase: Set, declaredOut: Map<nombre, sistemas> }`. `withCase`, los que tienen
 * un caso «debe frenar» que corre en Windows y le da al freno una ruta del bash de Git (un caso que sólo pasa no prueba
 * que frene); `declaredOut`, los que tienen casos «debe frenar» y todos declaran otro sistema.
 */
function benchFacts(defs) {
  const withCase = new Set();
  const blocks = new Map();
  for (const h of defs) for (const c of h.cases) {
    if (!c || typeof c !== 'object') continue;
    if (c.type !== 'must-block') continue;
    const name = brakeName(h);
    if (runsOnWindows(h, c) && GIT_BASH_PATH.test(caseInput(c))) withCase.add(name);
    if (!blocks.has(name)) blocks.set(name, []);
    blocks.get(name).push(c.so || h.so || null);
  }
  const declaredOut = new Map();
  for (const [name, sos] of blocks) {
    if (sos.every((so) => so && !so.includes('win32'))) declaredOut.set(name, [...new Set(sos.flat())].join('/'));
  }
  return { withCase, declaredOut };
}

const git = (root, args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: 60 * 1000 });

/** Lo que cambió el rango: `{ ok, changed: Set, baseBrakes: Map }` o `{ ok: false, error }`. */
function rangeFacts(root, range) {
  const m = /^(.+?)\.\.\.(.+)$/.exec(String(range || ''));
  if (!m) return { ok: false, error: `--range pide <base>...<punta> y recibió «${range}»` };
  const d = git(root, ['-c', 'core.quotePath=false', 'diff', '--name-only', '--no-renames', `${m[1]}...${m[2]}`]);
  if (d.status !== 0) return { ok: false, error: `git diff no listó el rango ${range}: ${String(d.stderr || d.error || '').trim().split('\n').pop()}` };
  const changed = new Set(d.stdout.split('\n').map((l) => l.trim()).filter(Boolean));
  // la lista de la base, del merge-base: lo que la punta suma a la lista entra como freno nuevo
  const mb = git(root, ['merge-base', m[1], m[2]]);
  if (mb.status !== 0) return { ok: false, error: `git merge-base no resolvió el rango ${range}: ${String(mb.stderr || mb.error || '').trim().split('\n').pop()}` };
  const base = mb.stdout.trim();
  const has = git(root, ['cat-file', '-e', `${base}:${HOOKS_LIST}`]);
  if (has.status !== 0) return { ok: true, changed, baseBrakes: new Map() };
  const show = git(root, ['show', `${base}:${HOOKS_LIST}`]);
  if (show.status !== 0) return { ok: false, error: `no pude leer ${HOOKS_LIST} de la base: ${String(show.stderr || '').trim().split('\n').pop()}` };
  const b = brakesOf(show.stdout, `${HOOKS_LIST} de la base`);
  if (!b.ok) return b;
  return { ok: true, changed, baseBrakes: b.brakes };
}

/**
 * El veredicto: `{ red: [{ name, rel, why }], out: [{ name, so }], looked: [nombres] }`. Sin `range`, mira todos los
 * frenos de `brakes`; con él, los que entran o cambian.
 */
function review({ brakes, bench, range = null }) {
  const looked = [];
  const red = [];
  const out = [];
  const touched = (name, rel) => !range || range.changed.has(rel) || !range.baseBrakes.has(name);
  for (const [name, rel] of brakes) {
    if (!touched(name, rel)) continue;
    looked.push(name);
    if (bench.declaredOut.has(name)) { out.push({ name, so: bench.declaredOut.get(name) }); continue; }
    if (!bench.withCase.has(name)) red.push({ name, rel, why: range && !range.baseBrakes.has(name) ? 'entra' : (range ? 'cambia' : 'está') });
  }
  // un freno del banco que no está en la lista (el de producción) y que el rango toca: si está declarado fuera, se lista
  if (range) {
    for (const [name, so] of bench.declaredOut) {
      if (brakes.has(name) || out.some((o) => o.name === name)) continue;
      if ([...range.changed].some((f) => path.posix.basename(f) === name)) out.push({ name, so });
    }
  }
  return { red, out, looked };
}

function main(argv) {
  let root = path.resolve(__dirname, '..', '..');
  let range = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--root' && argv[i + 1]) root = path.resolve(argv[++i]);
    else if (argv[i] === '--range' && argv[i + 1]) range = argv[++i];
    else { console.error(`${NAME}: no entiendo «${argv[i]}». Uso: check-brake-windows-case.js [--root <carpeta>] [--range <base>...<punta>]`); return 2; }
  }
  let listText;
  try { listText = fs.readFileSync(path.join(root, HOOKS_LIST), 'utf8'); } catch (e) { console.log(`${NAME}: no pude correr: no pude leer ${HOOKS_LIST}: ${e.code || e.message}`); return 2; }
  const list = brakesOf(listText, HOOKS_LIST);
  if (!list.ok) { console.log(`${NAME}: no pude correr: ${list.error}`); return 2; }
  const cases = readCases(root);
  if (!cases.ok) { console.log(`${NAME}: no pude correr: ${cases.error}`); return 2; }
  let facts = null;
  if (range) {
    facts = rangeFacts(root, range);
    if (!facts.ok) { console.log(`${NAME}: no pude correr: ${facts.error}`); return 2; }
  } else {
    console.log(`${NAME}: sin base (sin --range): miro todos los frenos de ${HOOKS_LIST}`);
  }
  const v = review({ brakes: list.brakes, bench: benchFacts(cases.defs), range: facts });
  for (const r of v.red) {
    console.log(`❌ ${NAME}: ${r.name} (${r.rel}) ${r.why} y no tiene un caso del banco «debe frenar» que corra en Windows con una ruta del bash de Git (\${FIXTURE_MSYS}, /c/…): sumalo a ${CASES_DIR}/46-path-shapes.json, con su par que pasa`);
  }
  for (const o of v.out) console.log(`ℹ️ ${NAME}: ${o.name}: fuera de Windows por declaración (sus casos «debe frenar» son sólo de ${o.so}): no se le pide el caso`);
  console.log(`${NAME}: ${v.looked.length} freno(s) mirado(s)${range ? ' (los que el rango suma o cambia)' : ''}; ${v.red.length} sin su caso de Windows; ${v.out.length} fuera de Windows por declaración`);
  return v.red.length ? 1 : 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { GIT_BASH_PATH, specPath, brakesOf, readCases, benchFacts, rangeFacts, review, main };
