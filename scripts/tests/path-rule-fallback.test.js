'use strict';
// path-rule-fallback.test.js — las bibliotecas de scripts/lib que piden la regla de rutas andan sin ella.
//
// Varias pruebas y el banco de la base copian scripts/lib/ suelta, sin skills/. Las bibliotecas que comparan rutas con la
// regla común (path-resolver.js) la piden con un respaldo que sólo corre si falta esa pieza, y que repite la conducta de
// main. Esta prueba copia scripts/ sin skills/ y pide la misma decisión que con la regla, en rutas donde las dos coinciden
// (sin mayúsculas cambiadas ni formas de Windows). Y con la regla presente pero rota, la falla sale: no se tapa con el
// respaldo.
//
// Uso: node --test scripts/tests/path-rule-fallback.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const RESOLVER = path.join('skills', 'tycon-pipeline', 'scripts', 'lib', 'path-resolver.js');

/** Un árbol con scripts/lib y scripts/setup copiados; `regla`: sin skills/ (null), o el texto del path-resolver.js. */
function arbol(t, regla) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'path-rule-fallback-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const d of ['scripts/lib', 'scripts/setup']) fs.cpSync(path.join(ROOT, d), path.join(dir, d), { recursive: true });
  if (regla != null) {
    fs.mkdirSync(path.dirname(path.join(dir, RESOLVER)), { recursive: true });
    fs.writeFileSync(path.join(dir, RESOLVER), regla);
  }
  return dir;
}

// Lo que se pregunta, en un proceso aparte para que cada árbol cargue sus propias bibliotecas.
const PREGUNTAS = `
const path = require('path');
const lib = (n) => require(path.join(process.argv[1], 'scripts', 'lib', n));
const base = process.argv[2];
const sdir = path.join(base, 'estado');
const om = lib('office-messages.js');
const p = om.paths(sdir);
const cp = lib('canonical-path.js');
const sf = lib('shared-files.js');
const ds = lib('delegated-signing.js');
const out = {
  buzon: [path.join(p.inboxRoot, 'x.json'), p.inboxRoot, p.log, path.join(sdir, 'otra'), path.join(sdir + '-otro', 'x')].map((f) => om.isMailboxPath(sdir, f)),
  misma: [[base, base], [base, base + '-otro'], [base, path.join(base, '.')]].map(([a, b]) => cp.samePath(a, b)),
  solapes: sf.overlaps([{ label: 'a', files: [{ key: base + '/x.js', shown: 'x.js' }] }, { label: 'b', files: [{ key: base + '/x.js', shown: 'x.js' }, { key: base + '/y.js', shown: 'y.js' }] }]),
  cargo: typeof ds.readGates === 'function' || Object.keys(ds).length > 0,
};
process.stdout.write(JSON.stringify(out));
`;

function preguntar(raiz) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'path-rule-base-')));
  try {
    return spawnSync(process.execPath, ['-e', PREGUNTAS, raiz, base], { encoding: 'utf8', timeout: 30000 });
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
}

// 🔴 Falla con: un respaldo que no se dispara (la biblioteca se cae al cargar sin skills/), o que decide distinto de la
// regla en una ruta común.
test('@story-10.25 @ac-26 SinLaReglaDeRutas_LasBibliotecasDecidenLoMismo', (t) => {
  const sin = arbol(t, null);
  const con = arbol(t, fs.readFileSync(path.join(ROOT, RESOLVER), 'utf8'));
  for (const f of ['path-shape.js']) fs.copyFileSync(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', f), path.join(con, path.dirname(RESOLVER), f));
  assert.ok(!fs.existsSync(path.join(sin, RESOLVER)), 'la copia no trae la regla');
  const a = preguntar(sin);
  const b = preguntar(con);
  assert.equal(a.status, 0, `sin la regla se cayó:\n${a.stderr}`);
  assert.equal(b.status, 0, `con la regla se cayó:\n${b.stderr}`);
  const ra = JSON.parse(a.stdout);
  assert.deepEqual(ra, JSON.parse(b.stdout));
  assert.deepEqual(ra.buzon, [true, true, true, false, false]);
  assert.deepEqual(ra.misma.slice(0, 2), [true, false]);
  assert.equal(ra.solapes.length, 1);
});

// 🔴 Falla con: un respaldo que también se dispara cuando la regla está pero no carga (tapa un archivo a medio copiar).
test('@story-10.25 @ac-26 ConLaReglaRota_LaFallaSale', (t) => {
  const rota = arbol(t, "throw new Error('regla a medio copiar');\n");
  const r = preguntar(rota);
  assert.notEqual(r.status, 0, 'con la regla rota no tiene que seguir como si faltara');
  assert.match(r.stderr, /regla a medio copiar/);
});
