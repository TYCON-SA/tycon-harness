'use strict';
/**
 * own-tmp.test.js — la carpeta temporal propia de un archivo de prueba (lib/own-tmp.js): lo que el archivo y sus hijos
 * crean en la carpeta temporal queda adentro de ella, y al salir el proceso no queda nada.
 *
 * Cada caso lanza un proceso aparte con una carpeta temporal de juguete como TMPDIR, y mira qué quedó en ella.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
// la carpeta que da el sh y la de node, comparadas como rutas y no como textos
const { slashPath, isInsidePath } = require('../../../../scripts/tests/lib/path-forms.js');

const AYUDANTE = path.join(__dirname, 'lib', 'own-tmp.js');

function correr(t, programa, { tmp } = {}) {
  const base = tmp || fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'own-tmp-base-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const env = { ...process.env, TMPDIR: base, TMP: base, TEMP: base };
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, ['-e', programa, AYUDANTE], { encoding: 'utf8', env });
  return { base, r };
}

// 🔴 Falla con: el ayudante no apunta TMPDIR a su carpeta, o no la borra al salir.
test('T1 LoDelArchivo_NoQuedaAlSalir', (t) => {
  const programa = `
    const fs = require('fs'), os = require('os'), path = require('path');
    const { dir } = require(process.argv[1]);
    const lab = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-'));
    fs.writeFileSync(path.join(lab, 'x'), 'x');
    console.log(JSON.stringify({ dir, lab, env: process.env.TMPDIR }));
  `;
  const { base, r } = correr(t, programa);
  assert.strictEqual(r.status, 0, r.stderr);
  const o = JSON.parse(r.stdout);
  assert.ok(o.dir && o.dir.startsWith(base + path.sep), `la carpeta propia nace en la temporal de siempre: ${o.dir}`);
  assert.match(path.basename(o.dir), /^prueba-.+-[A-Za-z0-9]{6}$/, 'el nombre termina en el sufijo de mkdtemp: el barrido del arranque lo reconoce');
  assert.strictEqual(o.env, o.dir);
  assert.ok(o.lab.startsWith(o.dir + path.sep), 'lo que el archivo crea va adentro');
  assert.deepStrictEqual(fs.readdirSync(base), [], 'al salir no queda nada');
});

// 🔴 Falla con: un hijo lanzado con el ambiente del proceso escribe en la carpeta temporal de siempre.
test('T2 LoDeUnHijo_TambienSeBorra', (t) => {
  const programa = `
    const { spawnSync } = require('child_process');
    require(process.argv[1]);
    const r = spawnSync('sh', ['-c', 'd=$(mktemp -d "\${TMPDIR%/}/hijo.XXXXXX") && if command -v cygpath >/dev/null 2>&1; then cygpath -m "$d"; else echo "$d"; fi'], { encoding: 'utf8' });
    process.stdout.write(r.stdout);
  `;
  const { base, r } = correr(t, programa);
  assert.strictEqual(r.status, 0, r.stderr);
  // en Windows el sh da `/tmp/…`: cygpath la pasa a `C:/…` en el mismo sh; en Mac y Linux sale tal cual
  const childDir = slashPath(r.stdout.trim());
  assert.ok(isInsidePath(childDir, base) && /^prueba-/.test(path.posix.basename(path.posix.dirname(childDir))),
    `el hijo usó la carpeta propia: ${r.stdout}`);
  assert.deepStrictEqual(fs.readdirSync(base), []);
});

// 🔴 Falla con: sin poder crear su carpeta, el ayudante tira o cambia TMPDIR igual.
test('T3 SinPoderCrearla_NoCambiaNada', (t) => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'own-tmp-falta-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const falta = path.join(raiz, 'no-existe');
  const { r } = correr(t, 'const o = require(process.argv[1]); console.log(JSON.stringify({ dir: o.dir, env: process.env.TMPDIR }));', { tmp: falta });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual(JSON.parse(r.stdout), { dir: null, env: falta });
});
