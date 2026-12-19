#!/usr/bin/env node
'use strict';
if (require.main === module) { try { require('../lib/node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
/**
 * scripts/ci/twin-files-check.js — los gemelos .sh/.ps1 cambian juntos, o el commit dice por qué no.
 *
 * POR QUÉ EXISTE. El instalador y varios guiones de puesta a punto tienen un par de bash y uno de PowerShell que hacen
 * lo mismo. Cuando un commit arregla uno solo, la máquina con Windows (o la Mac) se queda con el defecto, y nadie lo ve
 * hasta que alguien instala ahí.
 *
 * QUÉ MIRA.
 *   - con --range <base>..<punta>, el pedido entero (sin los commits de merge): si toca uno solo de un par, alguno de los
 *     commits que tocan ese lado trae en su mensaje un renglón «Twin-not-needed: <motivo>». Los pares son los que hay en
 *     la base, los que hay en la punta y los de la tabla (PAIRS, abajo): sacar un par de la tabla, o borrar uno de los
 *     dos, no lo saca de esta regla;
 *   - la tabla contra el árbol: todo .sh versionado con su .ps1 al lado está en la tabla, y todo par de la tabla existe.
 *     Vale sólo en el repo del que es la tabla, el que versiona este control. El repo de mantenimiento adelgazado (su
 *     `.tycon/internal-forms.json` dice `layout: "thin"`) no lo es aunque lleve este archivo encima: tiene pares propios
 *     que no se nombran acá. De qué repo se trata se lee en la BASE: un pedido no puede declararse otro repo para sacarse
 *     la tabla de encima.
 *
 * EL COMMIT ARMADO. La revisión desde la base (run-base-controls.sh) y la validación del repo de mantenimiento miden a
 * veces un commit que arman ellas, con un mensaje propio («el pedido <punta> …»). El renglón está en los commits de esa
 * punta: ahí se busca también, sólo en los que tocan ese gemelo. La punta tiene que ser la de este pedido: traer el mismo
 * gemelo y tocar todo lo que toca el commit armado. Un mensaje no puede mandar a los commits de otro.
 *
 * Uso: node scripts/ci/twin-files-check.js [--range <base>..<punta>] [--root <repo>]
 * Salida: 0 verde · 1 rojo · 2 argumentos · 3 no medido (git que falla o que pasa su tope de 60 s; `--git-timeout-ms
 * <ms>` lo cambia: lo usa la prueba, la CI corre sin él).
 *
 * Casos: scripts/tests/twin-files-check.test.js
 */
const path = require('path');
const { spawnSync } = require('child_process');

const NOT_MEASURED = 3;
const MARK = /^Twin-not-needed:[ \t]*\S/m;
// el mensaje del commit que arma la revisión: nombra la punta del pedido de verdad
const ARMED = /^el pedido ([0-9a-f]{7,64}) /;
const SELF = 'scripts/ci/twin-files-check.js';
const THIN_FORMS = '.tycon/internal-forms.json';

class NotMeasured extends Error {}

let gitCapMs = 60000;
function git(root, args, { allowFail = false } = {}) {
  const r = spawnSync('git', ['-C', root, '-c', 'core.quotepath=false', ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, windowsHide: true, timeout: gitCapMs });
  if (r.error && r.error.code === 'ETIMEDOUT') throw new NotMeasured(`git ${args[0]} pasó su tope de ${gitCapMs / 1000} s`);
  if (r.error) throw new NotMeasured(`no pude correr git ${args[0]}: ${r.error.message}`);
  if (r.status !== 0 && allowFail && r.status !== null) return null;
  if (r.status !== 0) throw new NotMeasured(`git ${args[0]} falló: ${String(r.stderr).trim().split('\n')[0]}`);
  return r.stdout;
}

// Los pares del repo público: un guion de bash y su par de PowerShell que hacen lo mismo en Mac/Linux y en Windows. Viven
// acá, en el control, y no en un archivo aparte: sacar un par afloja el control, y cambiar este archivo pide la firma del
// dueño.
const PAIRS = [
  ['integrations/clockify/scripts/install-mcp.sh', 'integrations/clockify/scripts/install-mcp.ps1'],
  ['scripts/hooks/codegraph-session-hook.sh', 'scripts/hooks/codegraph-session-hook.ps1'],
  ['scripts/install-tycon-hooks.sh', 'scripts/install-tycon-hooks.ps1'],
  ['scripts/lib/legacy-names.sh', 'scripts/lib/legacy-names.ps1'],
  ['scripts/setup/check-engram-version.sh', 'scripts/setup/check-engram-version.ps1'],
  ['scripts/setup/ensure-sqlite3.sh', 'scripts/setup/ensure-sqlite3.ps1'],
  ['scripts/setup/get-harness.sh', 'scripts/setup/get-harness.ps1'],
  ['scripts/setup/harness/bootstrap-fallback.sh', 'scripts/setup/harness/bootstrap-fallback.ps1'],
  ['scripts/setup/install-codegraph.sh', 'scripts/setup/install-codegraph.ps1'],
  ['scripts/setup/sync-claude-md-blocks.sh', 'scripts/setup/sync-claude-md-blocks.ps1'],
];

/** Los pares del árbol: cada .sh versionado con el .ps1 del mismo nombre al lado. */
function pairsInTree(tracked) {
  const set = new Set(tracked);
  return tracked.filter((f) => /\.sh$/.test(f) && set.has(f.replace(/\.sh$/, '.ps1'))).map((f) => [f, f.replace(/\.sh$/, '.ps1')]);
}

/** Lo que la tabla no cuenta del árbol (`missing`) y lo que nombra sin estar (`gone`). */
function tableVsTree(pairs, tracked) {
  const key = (p) => `${p[0]}|${p[1]}`;
  const inTable = new Set(pairs.map(key));
  const set = new Set(tracked);
  return {
    missing: pairsInTree(tracked).filter((p) => !inTable.has(key(p))),
    gone: pairs.filter((p) => !set.has(p[0]) || !set.has(p[1])),
  };
}

/** Los pares que un commit toca de un solo lado: [{ touched, twin }]. */
function oneSided(pairs, changed) {
  const set = new Set(changed);
  const out = [];
  for (const [a, b] of pairs) {
    if (set.has(a) && !set.has(b)) out.push({ touched: a, twin: b });
    else if (set.has(b) && !set.has(a)) out.push({ touched: b, twin: a });
  }
  return out;
}

const list = (out) => out.split('\0').filter(Boolean);

/** ¿La tabla es de este repo? Lo versiona (en la base o ahora) y, en la base, no es el de mantenimiento adelgazado. */
function ownsTable(root, base, inBase, tracked) {
  if (!inBase.includes(SELF) && !tracked.includes(SELF)) return false;
  if (!inBase.includes(THIN_FORMS)) return true;
  const text = git(root, ['show', `${base}:${THIN_FORMS}`]);
  // una lista que no se lee no es la del adelgazado: la tabla vale
  try { return JSON.parse(text).layout !== 'thin'; } catch { return true; }
}

/** Lo que toca un commit. */
const filesOf = (root, c) => list(git(root, ['diff-tree', '--no-commit-id', '--name-only', '-r', '-z', c]));

/** Los commits de un rango, sin los merges, con lo que toca cada uno: Map archivo → [commit]. */
function touchesOf(root, base, tip) {
  const touchedBy = new Map();
  const commits = git(root, ['rev-list', '--no-merges', '--reverse', `${base}..${tip}`]).split('\n').filter(Boolean);
  for (const c of commits) {
    for (const f of filesOf(root, c)) {
      if (!touchedBy.has(f)) touchedBy.set(f, []);
      touchedBy.get(f).push(c);
    }
  }
  return { commits, touchedBy };
}

/** El contenido de un archivo en un commit, por su huella; null si ahí no está. */
const blobAt = (root, c, file) => git(root, ['rev-parse', '--verify', '--quiet', `${c}:${file}`], { allowFail: true });

/** ¿Alguno de estos commits, que tocan `file`, dice por qué no hace falta el gemelo? El armado manda a su punta. */
function saysWhy(root, base, file, commits, seen = new Set()) {
  for (const c of commits) {
    if (seen.has(c)) continue;
    seen.add(c);
    const message = git(root, ['log', '-1', '--format=%B', c]);
    if (MARK.test(message)) return true;
    const armed = ARMED.exec(message);
    const real = armed && git(root, ['rev-parse', '--verify', '--quiet', `${armed[1]}^{commit}`], { allowFail: true });
    if (!real || blobAt(root, real.trim(), file) !== blobAt(root, c, file)) continue;
    const { touchedBy } = touchesOf(root, base, real.trim());
    if (!filesOf(root, c).every((f) => touchedBy.has(f))) continue;
    if (saysWhy(root, base, file, touchedBy.get(file) || [], seen)) return true;
  }
  return false;
}

function check({ root, range }) {
  const tracked = list(git(root, ['ls-files', '-z']));
  const [base, tip] = range ? range.split('..') : ['HEAD'];
  const inBase = list(git(root, ['ls-tree', '-r', '--name-only', '-z', base]));
  const own = ownsTable(root, base, inBase, tracked);
  const lines = [];
  let red = false;
  if (own) {
    const { missing, gone } = tableVsTree(PAIRS, tracked);
    for (const p of missing) { red = true; lines.push(`❌ gemelos: ${p[0]} y ${p[1]} son un par que la tabla de ${SELF} no tiene: sumalo`); }
    for (const p of gone) { red = true; lines.push(`❌ gemelos: la tabla de ${SELF} nombra ${p[0]} y ${p[1]}, y uno de los dos no está en el árbol: sacalo o corregí la ruta`); }
  }
  // cada par una vez, aunque esté en la tabla, en la base y en la punta
  const pairs = [...new Map([...(own ? PAIRS : []), ...pairsInTree(inBase), ...pairsInTree(tracked)].map((p) => [p[0], p])).values()];
  const what = own ? `${PAIRS.length} par(es) en la tabla` : `${pairs.length} par(es) en el árbol, que no es el de la tabla`;
  if (range) {
    // El pedido entero, no cada commit: un commit para el .sh y otro para el .ps1 cubren el par. Un par que el pedido
    // toca de un solo lado pide el renglón en alguno de los commits que tocan ese lado. Los merges no cuentan: lo que
    // traen ya lo midió el pedido que los trajo.
    const { commits, touchedBy } = touchesOf(root, base, tip);
    for (const h of oneSided(pairs, [...touchedBy.keys()])) {
      const byWhom = touchedBy.get(h.touched);
      if (saysWhy(root, base, h.touched, byWhom)) continue;
      red = true;
      lines.push(`❌ gemelos: el pedido toca ${h.touched} (commit ${byWhom.map((c) => c.slice(0, 12)).join(', ')}) y no su gemelo ${h.twin}. Hacé el mismo cambio en los dos, o decí por qué no con un renglón «Twin-not-needed: <motivo>» en el mensaje de uno de esos commits`);
    }
    if (!red) lines.push(`✅ gemelos: ${what}; los ${commits.length} commit(s) de ${range} los tocan de los dos lados o dicen por qué no`);
  } else if (!red) lines.push(`✅ gemelos: ${what}`);
  console.log(lines.join('\n'));
  return red ? 1 : 0;
}

function main(argv) {
  const opts = { root: process.cwd() };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--root' && argv[i + 1]) opts.root = path.resolve(argv[++i]);
    else if (argv[i] === '--range' && /^(?!.*\.\..*\.\.)(?!.*\.\.\.)[^\s]+\.\.[^\s]+$/.test(argv[i + 1] || '')) opts.range = argv[++i];
    else if (argv[i] === '--git-timeout-ms' && /^[1-9]\d{0,8}$/.test(argv[i + 1] || '')) gitCapMs = Number(argv[++i]);
    else { console.error('uso: twin-files-check.js [--range <base>..<punta>] [--root <repo>]'); return 2; }
  }
  try { return check(opts); } catch (e) {
    console.log(`⚠️ gemelos: no medido — ${e.message}`);
    return NOT_MEASURED;
  }
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { PAIRS, pairsInTree, tableVsTree, oneSided, MARK, NOT_MEASURED };
