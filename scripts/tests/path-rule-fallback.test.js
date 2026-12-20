'use strict';
// path-rule-fallback.test.js — las bibliotecas de scripts/lib que piden la regla de rutas andan sin ella.
//
// Varias pruebas y el banco de la base copian scripts/lib/ suelta, sin skills/. Las bibliotecas que comparan rutas con la
// regla común (path-resolver.js) la piden con un respaldo que sólo corre si falta esa pieza, y que repite la conducta de
// main. Esta prueba copia scripts/ sin skills/ y pide la misma decisión que con la regla, en rutas donde las dos coinciden
// (sin mayúsculas cambiadas ni formas de Windows). Y con la regla presente pero rota, la falla sale en cada biblioteca:
// no se tapa con el respaldo ni se pierde adentro de un renglón.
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

// Cada pregunta toca la regla de una biblioteca; corre en un proceso aparte para que cada árbol cargue las suyas.
const PREGUNTAS = {
  buzon: `const om = lib('office-messages.js'); const p = om.paths(sdir);
    out([path.join(p.inboxRoot, 'x.json'), p.inboxRoot, p.log, path.join(sdir, 'otra'), path.join(sdir + '-otro', 'x')].map((f) => om.isMailboxPath(sdir, f)));`,
  misma: `const cp = lib('canonical-path.js');
    out([[base, base], [base, base + '-otro'], [base, path.join(base, '.')]].map(([a, b]) => cp.samePath(a, b)));`,
  solapes: `const sf = lib('shared-files.js');
    out(sf.overlaps([{ label: 'a', files: [{ key: base + '/x.js', shown: 'x.js' }] }, { label: 'b', files: [{ key: base + '/x.js', shown: 'x.js' }, { key: base + '/y.js', shown: 'y.js' }] }]).length);`,
  registro: `const ds = lib('delegated-signing.js'); const gates = path.join(base, 'gates.log');
    fs.writeFileSync(gates, JSON.stringify({ name: 'a', repo: base }) + '\\nroto\\n' + JSON.stringify({ name: 'b' }) + '\\n');
    out(ds.readGates({ gates }).lines.map((l) => l.name));`,
};

function preguntar(raiz, cual) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'path-rule-base-')));
  const guion = `const fs = require('fs'); const path = require('path');
    const lib = (n) => require(path.join(process.argv[1], 'scripts', 'lib', n));
    const base = process.argv[2]; const sdir = path.join(base, 'estado');
    const out = (v) => process.stdout.write(JSON.stringify(v));
    ${PREGUNTAS[cual]}`;
  try {
    return spawnSync(process.execPath, ['-e', guion, raiz, base], { encoding: 'utf8', timeout: 30000 });
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
}

const ESPERADO = { buzon: [true, true, true, false, false], solapes: 1, registro: ['a', 'b'] };

// 🔴 Falla con: un respaldo que no se dispara (la biblioteca se cae al cargar sin skills/), o que decide distinto de la
// regla en una ruta común.
test('@story-10.25 @ac-26 SinLaReglaDeRutas_LasBibliotecasDecidenLoMismo', (t) => {
  const sin = arbol(t, null);
  const con = arbol(t, fs.readFileSync(path.join(ROOT, RESOLVER), 'utf8'));
  for (const f of ['path-shape.js']) fs.copyFileSync(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', f), path.join(con, path.dirname(RESOLVER), f));
  assert.ok(!fs.existsSync(path.join(sin, RESOLVER)), 'la copia no trae la regla');
  for (const cual of Object.keys(PREGUNTAS)) {
    const a = preguntar(sin, cual);
    const b = preguntar(con, cual);
    assert.equal(a.status, 0, `${cual}: sin la regla se cayó:\n${a.stderr}`);
    assert.equal(b.status, 0, `${cual}: con la regla se cayó:\n${b.stderr}`);
    const ra = JSON.parse(a.stdout);
    assert.deepEqual(ra, JSON.parse(b.stdout), `${cual}: decide distinto sin la regla`);
    if (cual === 'misma') assert.deepEqual(ra.slice(0, 2), [true, false]);
    else assert.deepEqual(ra, ESPERADO[cual], cual);
  }
});

// 🔴 Falla con: un respaldo que también se dispara cuando la regla está pero no carga (tapa un archivo a medio copiar),
// o una lectura que la carga adentro del try de cada renglón y la falla se pierde con los renglones.
test('@story-10.25 @ac-26 ConLaReglaRota_LaFallaSale', (t) => {
  const rota = arbol(t, "throw new Error('regla a medio copiar');\n");
  for (const cual of Object.keys(PREGUNTAS)) {
    const r = preguntar(rota, cual);
    assert.notEqual(r.status, 0, `${cual}: con la regla rota no tiene que seguir como si faltara (salió ${r.stdout})`);
    assert.match(r.stderr, /regla a medio copiar/, cual);
  }
});
