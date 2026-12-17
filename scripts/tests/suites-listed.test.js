'use strict';
/**
 * suites-listed.test.js — todo archivo de prueba del arnés corre por la lista, o está excluido con su motivo.
 *
 * POR QUÉ: la CI y el nocturno corren sólo lo que dice scripts/tests/suites.json. Una prueba que nace afuera de la lista
 * no la corre nadie más que quien la abre a mano: 23 suites del pipeline quedaron así, y dos estaban rojas sin que nadie
 * lo supiera. Una suite partida (`<suite>.pN.test.*`, scripts/tests/lib/suite-parts.js) cuenta como listada por sus
 * partes. Lo que no corre por la lista va en scripts/tests/suites-unlisted.json con su motivo.
 *
 * Qué es un archivo de prueba: `*.test.js`, `*.test.sh`, `*-test.js`, `*-test.sh`, `test-*.js` o `test-*.sh` dentro de
 * una carpeta `tests/`,
 * sin contar `fixtures/` ni `lib/` (datos y ayudantes de las pruebas, no suites).
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const SUITE = /^(?:.+[.-]test\.(?:js|sh)|test-.+\.(?:js|sh))$/;
const PART = /^(.+)\.p\d+\.test\.(js|sh)$/;
const NOT_SUITES = new Set(['fixtures', 'lib', 'node_modules', '.git']);

/** ¿Es un reemplazo generado por legacy-names.js --write-shims? La marca va en las primeras líneas. */
function esAtajo(abs) {
  let cabeza = '';
  try { const fd = fs.openSync(abs, 'r'); const b = Buffer.alloc(400); const n = fs.readSync(fd, b, 0, 400, 0); fs.closeSync(fd); cabeza = b.toString('utf8', 0, n); } catch { return false; }
  return /^(?:#|\/\/) tycon-legacy-shim: /m.test(cabeza);
}

/** Los archivos de prueba de `root` (rutas relativas, con `/`), en `scripts/` y `skills/`. */
function testFiles(root) {
  const out = [];
  const walk = (dir, enTests) => {
    let ents;
    // una carpeta que no está (un árbol sin skills/) no tiene pruebas; cualquier otro error se dice: callarlo daría verde
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
    for (const e of ents) {
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) { if (!NOT_SUITES.has(e.name)) walk(abs, enTests || e.name === 'tests'); continue; }
      // un atajo generado de un nombre viejo (marca tycon-legacy-shim) no es otra suite: la de verdad corre con su nombre nuevo
      if (enTests && SUITE.test(e.name) && !esAtajo(abs)) out.push(path.relative(root, abs).split(path.sep).join('/'));
    }
  };
  for (const top of ['scripts', 'skills']) walk(path.join(root, top), false);
  return out.sort();
}

/** Las rutas de suites.json, relativas a la raíz del repo (`arnes` = scripts/, `agent-skills` = skills/). */
function listedPaths(suites) {
  return new Set([...(suites.diarias || []), ...(suites.semanales || [])].map((e) => `${e.raiz === 'agent-skills' ? 'skills' : 'scripts'}/${e.ruta}`));
}

// Una exclusión «por ahora» vence: como mucho, a tantos días de hoy.
const MAX_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
/** La fecha de hoy, `AAAA-MM-DD`: `TYCON_TODAY` si trae una fecha (para ensayar un vencimiento), si no la de la máquina. */
function todayLocal() {
  const fixed = String(process.env.TYCON_TODAY || '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(fixed)) return fixed;
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
/** Los días de `from` a `to` (`AAAA-MM-DD`), o null si alguna no es una fecha de verdad. */
function daysBetween(from, to) {
  const ms = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s)); const t = m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : NaN; return m && new Date(t).toISOString().slice(0, 10) === s ? t : null; };
  const a = ms(from);
  const b = ms(to);
  return a === null || b === null ? null : Math.round((b - a) / DAY_MS);
}

/**
 * Lo que está mal con el vencimiento de una exclusión (T-1484). Una suite que no corre por la lista dice una de dos
 * cosas: `permanent: true` (no va a correr nunca por la lista: es un corredor, o un envoltorio de otra que sí corre), o
 * `until` (`AAAA-MM-DD`, a no más de 30 días) con `ticket` (la ficha que la devuelve a la lista). Vencida es rojo, y
 * también si un commit del pedido cierra su ficha y la exclusión sigue (`closed`).
 */
function expiryProblems(f, spec, today, closed) {
  if (spec.permanent === true) return 'until' in spec || 'ticket' in spec ? [`${f}: excluida para siempre (\`permanent\`) y con vencimiento: es una cosa o la otra`] : [];
  if ('permanent' in spec) return [`${f}: \`permanent\` vale sólo \`true\``];
  const out = [];
  const ticket = typeof spec.ticket === 'string' && /^T-\d+$/.test(spec.ticket) ? spec.ticket : null;
  if (!ticket) out.push(`${f}: excluida sin la ficha que la devuelve a la lista (\`ticket\`: «T-123»); si no va a correr nunca por la lista, \`permanent: true\``);
  const left = daysBetween(today, spec.until);
  if (left === null) out.push(`${f}: excluida sin vencimiento (\`until\`: «AAAA-MM-DD», a no más de ${MAX_DAYS} días); si no va a correr nunca por la lista, \`permanent: true\``);
  else if (left < 0) out.push(`${f}: la exclusión venció el ${spec.until}${ticket ? ` (${ticket})` : ''} — devolvela a scripts/tests/suites.json; si todavía no puede correr, renová \`until\` con su ficha abierta`);
  else if (left > MAX_DAYS) out.push(`${f}: la exclusión vence el ${spec.until}, a más de ${MAX_DAYS} días: una exclusión larga no se mira`);
  if (ticket && closed.has(ticket)) out.push(`${f}: este pedido cierra ${ticket} y la suite sigue excluida — devolvela a scripts/tests/suites.json en el mismo pedido`);
  return out;
}

/** Lo que está mal: archivos que no corre nadie, exclusiones sin motivo, sin vencimiento o vencidas, de algo que no existe o de algo listado. */
function unlistedProblems(root, suites, unlisted, { today = todayLocal(), closed = new Set() } = {}) {
  const listed = listedPaths(suites);
  const excluded = (unlisted && unlisted.suites) || {};
  const files = testFiles(root);
  const onDisk = new Set(files);
  const out = [];
  for (const f of files) {
    if (listed.has(f) || excluded[f]) continue;
    if (PART.test(path.basename(f))) continue;   // una parte suelta la mira suite-parts.test.js
    const m = f.match(/^(.+)\.test\.(js|sh)$/);
    if (m && listed.has(`${m[1]}.p1.test.${m[2]}`)) continue;   // partida: corre por sus partes
    out.push(`${f}: no está en scripts/tests/suites.json ni en suites-unlisted.json — no la corre la CI ni el nocturno`);
  }
  for (const [f, spec] of Object.entries(excluded)) {
    if (!spec || typeof spec.why !== 'string' || !spec.why.trim()) out.push(`${f}: excluida sin motivo (\`why\`)`);
    if (!onDisk.has(f)) out.push(`${f}: excluida y no existe`);
    if (listed.has(f)) out.push(`${f}: excluida y también en suites.json`);
    if (spec) out.push(...expiryProblems(f, spec, today, closed));
  }
  return out;
}

const leer = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));

/** Un árbol de juguete con la forma del arnés. */
function juguete(archivos) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'suites-listed-'));
  for (const [rel, txt] of Object.entries(archivos)) {
    fs.mkdirSync(path.dirname(path.join(raiz, rel)), { recursive: true });
    fs.writeFileSync(path.join(raiz, rel), txt);
  }
  return raiz;
}
const SUITES_JUGUETE = { diarias: [{ raiz: 'arnes', ruta: 'tests/a.test.js', requiere: [] }, { raiz: 'agent-skills', ruta: 'p/scripts/tests/b.test.js', requiere: [] }, { raiz: 'arnes', ruta: 'tests/c.p1.test.js', requiere: [] }], semanales: [] };
const BASE = {
  'scripts/tests/a.test.js': '', 'skills/p/scripts/tests/b.test.js': '', 'scripts/tests/c.test.js': '', 'scripts/tests/c.p1.test.js': '',
  'scripts/tests/fixtures/x/y.test.js': '', 'scripts/tests/lib/helper.test.js': '',
};

test('T1 SuitesListed_EveryTestFileListedOrExcluded @story-7.35 @ac-3 @ac-4 — en el árbol real, nada queda sin correr', () => {
  // un árbol que no se pudo recorrer daría verde sin mirar nada: el arnés tiene cientos de archivos de prueba
  assert.ok(testFiles(ROOT).length > 300, `encontré sólo ${testFiles(ROOT).length} archivos de prueba`);
  const problems = unlistedProblems(ROOT, leer('scripts/tests/suites.json'), leer('scripts/tests/suites-unlisted.json'), { closed: closedByThisBranch(ROOT) });
  assert.deepStrictEqual(problems, [], problems.join('\n'));
});

/**
 * Las fichas que cierran los commits de la rama que todavía no están en la principal («Cierra: T-12», con el lector de
 * scripts/lib/pr-messages.js). Sin git o sin la principal a mano (un clon corto), ninguna: el vencimiento se mira igual.
 */
function closedByThisBranch(root) {
  const { closesOf, commitsOfLog, LOG_FORMAT } = require('../lib/pr-messages.js');
  const r = require('child_process').spawnSync('git', ['log', LOG_FORMAT, 'origin/main..HEAD'], { cwd: root, encoding: 'utf8', windowsHide: true });
  return new Set(r.status === 0 ? closesOf(commitsOfLog(r.stdout).map((c) => c.message)) : []);
}

test('T5 SuitesListed_ExclusionExpires @fix-T-1484 — una exclusión dice hasta cuándo y con qué ficha, o que es para siempre', () => {
  const raiz = juguete({ ...BASE, 'scripts/tests/d.test.sh': '' });
  const con = (spec, opts) => unlistedProblems(raiz, SUITES_JUGUETE, { suites: { 'scripts/tests/d.test.sh': { why: 'en rojo hasta elegir el diseño', ...spec } } }, { today: '2026-12-16', ...opts });
  assert.deepStrictEqual(con({ permanent: true }), []);
  assert.deepStrictEqual(con({ until: '2026-12-16', ticket: 'T-1102' }), [], 'el día del vencimiento todavía vale');
  assert.deepStrictEqual(con({ until: '2027-01-15', ticket: 'T-1102' }), [], 'a 30 días');
  assert.match(con({}).join('\n'), /sin la ficha[^\n]*\n[^\n]*sin vencimiento/, 'el caso de T-1484: sólo el motivo');
  assert.match(con({ until: '2026-12-15', ticket: 'T-1102' }).join('\n'), /venció el 2026-12-15 \(T-1102\)/);
  assert.match(con({ until: '2027-01-16', ticket: 'T-1102' }).join('\n'), /a más de 30 días/);
  assert.match(con({ until: '2026-02-30', ticket: 'T-1102' }).join('\n'), /sin vencimiento/, 'una fecha que no existe');
  assert.match(con({ until: '2026-12-20', ticket: 'pronto' }).join('\n'), /sin la ficha/);
  assert.match(con({ permanent: true, until: '2026-12-20' }).join('\n'), /es una cosa o la otra/);
  assert.match(con({ permanent: 'sí' }).join('\n'), /vale sólo `true`/);
  // el pedido que cierra la ficha saca la exclusión: si no, la suite queda afuera con el arreglo adentro
  assert.match(con({ until: '2026-12-20', ticket: 'T-1102' }, { closed: new Set(['T-1102']) }).join('\n'), /este pedido cierra T-1102 y la suite sigue excluida/);
  assert.deepStrictEqual(con({ until: '2026-12-20', ticket: 'T-1102' }, { closed: new Set(['T-7']) }), []);
});

test('T2 SuitesListed_NewUnlistedFile_IsRed @story-7.35 @ac-4 — un archivo de prueba nuevo fuera de la lista se nombra', () => {
  const sano = juguete(BASE);
  assert.deepStrictEqual(unlistedProblems(sano, SUITES_JUGUETE, { suites: {} }), [], 'listadas, partidas, fixtures y lib: nada que decir');
  const nuevo = juguete({ ...BASE, 'skills/p/scripts/tests/test-nueva.js': '', 'scripts/tests/d.test.sh': '', 'skills/p/scripts/tests/humo-test.sh': '', 'scripts/tests/smokes-1.2.sh': '' });
  const p = unlistedProblems(nuevo, SUITES_JUGUETE, { suites: {} });
  // `*-test.sh` también es una suite (pase adversarial: dod-hook-smoke-test.sh no la corría nadie); un humo de story no
  assert.strictEqual(p.length, 3, p.join('\n'));
  assert.match(p.join('\n'), /humo-test\.sh: no está/);
  assert.match(p.join('\n'), /skills\/p\/scripts\/tests\/test-nueva\.js: no está/);
  assert.match(p.join('\n'), /scripts\/tests\/d\.test\.sh: no está/);
});

test('T3 SuitesListed_ExclusionWithoutReason_IsRed @story-7.35 @ac-4 — una exclusión sin motivo no vale', () => {
  const raiz = juguete({ ...BASE, 'scripts/tests/d.test.sh': '' });
  assert.deepStrictEqual(unlistedProblems(raiz, SUITES_JUGUETE, { suites: { 'scripts/tests/d.test.sh': { why: 'la corre otro pipeline', permanent: true } } }), []);
  const p = unlistedProblems(raiz, SUITES_JUGUETE, { suites: { 'scripts/tests/d.test.sh': { why: '  ', permanent: true } } });
  assert.deepStrictEqual(p, ['scripts/tests/d.test.sh: excluida sin motivo (`why`)']);
});

test('T4 SuitesListed_ExclusionGhostOrListed_IsRed @story-7.35 @ac-4 — excluir algo que no existe o que ya está listado', () => {
  const raiz = juguete(BASE);
  const p = unlistedProblems(raiz, SUITES_JUGUETE, { suites: {
    'scripts/tests/fantasma.test.js': { why: 'x', permanent: true },
    'scripts/tests/a.test.js': { why: 'x', permanent: true },
  } });
  assert.deepStrictEqual(p.sort(), ['scripts/tests/a.test.js: excluida y también en suites.json', 'scripts/tests/fantasma.test.js: excluida y no existe']);
});
