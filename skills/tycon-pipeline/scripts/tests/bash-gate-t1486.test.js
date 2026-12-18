'use strict';
/**
 * bash-gate-t1486.test.js — en Windows, el comodín con barra invertida se lee también como lo lee el bash de Git en
 * todos los lectores del freno de escrituras, no sólo en el que arregló T-1470 (T-1486).
 *
 * QUÉ CUIDA: los lectores resuelven el destino para Windows (`resolveTarget`) antes de mirar su comodín, y la resolución
 * vuelve separador la barra invertida de un escape: `~/.claude/.tycon-pipelin[e\]]/active/x.json` llegaba como
 * `C:\casa\.claude\.tycon-pipelin[e\]]\active\x.json`, la lectura de bash quedaba vacía y el freno de las zonas no
 * frenaba (en Mac y Linux, sí). La causa estaba en un solo lugar: `expandirComodin` no leía como bash una ruta ya resuelta.
 * Ahora la lee (`tramosConEscapes`), y así la ven todos los que la llaman (zonas, carpetas firmadas, comandos, registros,
 * guiones). El freno de las zonas, que además parte el destino en tramos por su cuenta, mira también esa lectura.
 *
 * Windows se simula en Mac y Linux: la plataforma del proceso (la que leen los lectores) y la de `expandirComodin`.
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/bash-gate-t1486.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const LIB = path.join(__dirname, '..', 'lib');
const E = require(path.join(LIB, 'bash-gate-expansions.js'));
const { tramosConEscapes } = require(path.join(LIB, 'bash-gate-zones.js'));

const PLATAFORMA = Object.getOwnPropertyDescriptor(process, 'platform');
const como = (p, fn) => { Object.defineProperty(process, 'platform', { ...PLATAFORMA, value: p }); try { return fn(); } finally { Object.defineProperty(process, 'platform', PLATAFORMA); } };

function corral(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 't1486-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// 🔴 Falla con: no leer como bash una ruta ya resuelta para Windows. `[1\]]` es la clase de `1` y `]`, y nombra la
// historia; la lectura de PowerShell parte en `[1` y `]]` y no nombra nada.
test('T1 ComodinYaResuelto_ConEscape_NombraLoQueNombraBash', (t) => {
  if (path.sep === '\\') return t.skip('en Windows la ruta de la prueba ya es nativa: lo mide T3');
  const dir = corral(t);
  fs.mkdirSync(path.join(dir, 'specs'));
  const historia = path.join(dir, 'specs', 'story-1.1.md');
  fs.writeFileSync(historia, 'x');
  const win = { plataforma: 'win32' };
  // como lo deja `resolveTarget` en Windows: las barras de la carpeta y la del escape, iguales
  assert.deepStrictEqual(E.expandirComodin(`${dir}\\specs\\story-[1\\]].1.md`, '/', null, win), [historia], 'la clase con `]` escapado');
  assert.deepStrictEqual(E.expandirComodin(`${dir}\\specs\\story-[\\]1].1.md`, '/', null, win), [historia], 'con el `]` primero');
  assert.deepStrictEqual(E.expandirComodin(`${dir}\\specs\\story-[2\\]].1.md`, '/', null, win), [], 'una clase sin el 1 no la nombra');
  // la carpeta escapada adentro de un corchete también (`sp[e\]]cs`)
  assert.deepStrictEqual(E.expandirComodin(`${dir}\\sp[e\\]]cs\\story-1.1.md`, '/', null, win), [historia]);
  // fuera de Windows no cambia: la barra invertida es un escape, no un separador
  assert.deepStrictEqual(E.expandirComodin(`${dir}/specs/story-[1\\]].1.md`, '/', null), [historia]);
});

test('T2 LecturaDeBash_DeUnaRutaResuelta_RespetaLaRaiz', () => {
  assert.deepStrictEqual(tramosConEscapes('C:\\casa\\.claude\\.tycon-pipelin[e\\]]\\active\\x.json'),
    ['C:', 'casa', '.claude', '.tycon-pipelin[e\\]]', 'active', 'x.json']);
  assert.deepStrictEqual(tramosConEscapes('\\\\srv\\share\\a\\b[1\\]]'), ['\\\\srv\\share', 'a', 'b[1\\]]'], 'la raíz de red, entera');
  assert.deepStrictEqual(tramosConEscapes('C:\\a\\x\\*y'), ['C:', 'a', 'x\\*y'], 'una barra delante de `*` es un escape');
  assert.strictEqual(tramosConEscapes('specs/a.md'), null, 'sin barras invertidas, nada');
  assert.strictEqual(tramosConEscapes('specs\\a.md'), null, 'una relativa, nada: la lee tramosDeBash');
});

// 🔴 Falla con: que el freno de las zonas parta el destino sólo por las barras de Windows. El destino que bash escribe
// en la carpeta del estado no frenaba en Windows y sí en Mac (el caso de la ficha).
test('T3 Zonas_DestinoConEscapeEnLaCarpetaDelEstado_Frena', (t) => {
  const casa = corral(t);
  const stateDir = path.join(casa, '.claude', '.tycon-pipeline');
  fs.mkdirSync(path.join(stateDir, 'active'), { recursive: true });
  const { zonaProtegida } = require(path.join(LIB, 'bash-gate-zones.js'));
  const zona = (plataforma, destino) => como(plataforma, () => zonaProtegida({ cmd: 'echo x > a', cwd: casa, stateDir, stateReal: stateDir, installedRoots: [] })
    .zonaQueAlcanzaElComodin(destino));
  if (path.sep === '\\') return t.skip('en Windows la ruta de la prueba ya es nativa: la mide la CI de Windows con T1');
  assert.strictEqual(zona(process.platform, `${casa}/.claude/.tycon-pipelin[e\\]]/active/x.json`), stateDir, 'en esta plataforma, como siempre');
  // como lo deja `resolveTarget` en Windows: lo que sigue a la carpeta de la prueba, con barras invertidas
  assert.strictEqual(zona('win32', `${casa}\\.claude\\.tycon-pipelin[e\\]]\\active\\x.json`), stateDir, 'en Windows, con la lectura de bash');
  assert.strictEqual(zona('win32', `${casa}\\.claude\\.tycon-pipelin[x\\]]\\active\\x.json`), null, 'una clase que no nombra la carpeta no llega');
});

// 🔴 Falla con: que `node --test` con el comodín sólo en el último tramo liste la carpeta de `path.dirname`. En Windows
// esa función parte en la barra invertida de un escape (`tests/a\[1].test.js` da la carpeta `tests\a`), y la suite que
// bash nombra (`a[1].test.js`) no se mira. Sólo en Windows: fuera, `path.dirname` no parte en la barra invertida.
test('T4 Guiones_ComodinConEscape_SeLeeConLasDosLecturas', (t) => {
  if (process.platform !== 'win32') return t.skip('la falla es de path.dirname de Windows: la mide la CI de Windows');
  const dir = corral(t);
  fs.mkdirSync(path.join(dir, 'tests'));
  const suite = path.join(dir, 'tests', 'a[1].test.js');
  fs.writeFileSync(suite, 'x');
  const { suitesDelComodin } = require(path.join(LIB, 'bash-gate-scripts.js'));
  assert.deepStrictEqual(suitesDelComodin('tests/a\\[1].test.js', dir), [suite], 'el escape nombra la suite');
});

// 🔴 Falla con: que en Windows la barra que separa la carpeta del comodín (`muchas\*.test.js`) mande todo a
// `expandirComodin`, que corta cada tramo en 200: con 230 suites inocuas la lista quedaba «sin mirar» y el freno frenaba
// `node --test muchas\*.test.js` (la cola del #3022). La lectura de PowerShell es la carpeta listada, sin ese tope.
test('T4b Guiones_ComodinConBarraDeWindows_MasDe200Suites_NoQuedanSinMirar', (t) => {
  if (process.platform !== 'win32') return t.skip('la barra invertida separa carpetas sólo en Windows: la mide la CI de Windows');
  const dir = corral(t);
  const muchas = path.join(dir, 'muchas');
  fs.mkdirSync(muchas);
  for (let i = 0; i < 230; i++) fs.writeFileSync(path.join(muchas, `s${i}.test.js`), 'x');
  const { suitesDelComodin } = require(path.join(LIB, 'bash-gate-scripts.js'));
  const out = suitesDelComodin(path.join(muchas, '*.test.js'), dir);
  assert.strictEqual(out.includes(null), false, 'ninguna queda sin mirar');
  assert.strictEqual(out.length, 230, 'las 230 suites');
});
