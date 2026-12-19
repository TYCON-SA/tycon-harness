'use strict';

/**
 * glob-to-regex.test.js — un patrón de comodines se pasa a expresión regular con una sola función.
 *
 * Tres lugares armaban la expresión a mano: escapaban los especiales, convertían `*` y dejaban `?` como signo de la
 * expresión regular. Con el patrón `a?.js`, `ab.js` no coincidía y `.js` sí. Lo que no se puede perder:
 *   - `?` es un carácter cualquiera salvo `/`; `*`, cualquier tramo sin `/`; `**`, cualquier tramo; lo demás, literal;
 *   - los tres lugares usan la función (`scripts/lib/glob-to-regex.js`) y ninguno vuelve a armarla a mano;
 *   - `userStuffIn` trata como comodín un patrón con `?` aunque no traiga `*`;
 *   - la exclusión de `buscar` (la prueba de las épicas) sigue buscando dentro de la ruta, no la ruta entera;
 *   - `team.js` carga sin `scripts/lib/`, como en la copia fija del instalador, que guarda sólo `scripts/setup/`.
 *
 * Todo corre sobre el árbol y en carpetas temporales.
 *
 * Correr: node --test scripts/tests/glob-to-regex.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const LIB = path.join(ROOT, 'scripts', 'lib', 'glob-to-regex.js');
const TEAM = path.join(ROOT, 'scripts', 'setup', 'harness', 'team.js');
const EPICS = path.join(ROOT, 'skills', 'tycon-create-epics', 'scripts', 'tests', 'create-epics.test.js');
const tmp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `glob-to-regex-${name}-`));

test('T20 GlobToRegex_SignoDePregunta — `?` es un carácter que no es `/`, y `*` no cruza una carpeta @story-10.32 @ac-18', () => {
  const { globToRegex } = require(LIB);
  const re = globToRegex('a?.js');
  assert.ok(re.test('ab.js'), '`a?.js` coincide con ab.js');
  assert.ok(!re.test('.js'), '`a?.js` no coincide con .js: el `?` no es «la a es opcional»');
  assert.ok(!re.test('a.js'), '`a?.js` pide un carácter en el lugar del `?`');
  assert.ok(!re.test('a/.js'), 'el `?` no coincide con una barra');
  assert.ok(!re.test('abc.js'), '`?` es un solo carácter');
  assert.ok(!globToRegex('*').test('a/b'), '`*` no cruza una carpeta');
  assert.ok(globToRegex('*').test('ab'));
  assert.ok(globToRegex('*').test(''), '`*` coincide con nada');
  assert.ok(globToRegex('*.md').test('x.md'));
  assert.ok(!globToRegex('*.md').test('xymd'), 'el punto es literal');
});

test('T20 GlobToRegex_DosAsteriscos — `**` cruza carpetas y `**/` vale por cero carpetas o más @story-10.32 @ac-18', () => {
  const { globToRegex } = require(LIB);
  assert.ok(globToRegex('**').test('a/b/c'));
  assert.ok(globToRegex('a/**').test('a/b/c'));
  assert.ok(globToRegex('**/x.md').test('x.md'), '`**/` vale por ninguna carpeta');
  assert.ok(globToRegex('**/x.md').test('a/b/x.md'));
  assert.ok(!globToRegex('**/x.md').test('a/bx.md'), '`**/` termina en una barra');
});

test('T20 GlobToRegex_LoDemasEsLiteral — los signos de la expresión regular quedan como texto @story-10.32 @ac-18', () => {
  const { globToRegex, globToRegexSource } = require(LIB);
  for (const c of ['.', '+', '^', '$', '{', '}', '(', ')', '|', '[', ']', '\\']) {
    const re = globToRegex(`a${c}b`);
    assert.ok(re.test(`a${c}b`), `«${c}» coincide consigo mismo`);
    assert.ok(!re.test('ab') && !re.test('aab') && !re.test('axb'), `«${c}» no actúa como signo`);
  }
  const fuente = globToRegexSource('a?*.js');
  assert.ok(!fuente.startsWith('^') && !fuente.endsWith('$'), 'el texto de la expresión viene sin anclas');
  assert.ok(new RegExp(`^${fuente}$`).test('ab.js'));
  assert.strictEqual(globToRegex('a?*.js').source, `^${fuente}$`, 'la expresión es su texto con las dos anclas');
  assert.throws(() => globToRegex(null), /texto/, 'un patrón que no es texto falla, no coincide con todo');
});

// Regresión del pase adversarial: `?` es un carácter entero (también uno de dos unidades, como un emoji), y `**`
// cruza todo lo que cruza `*`, salto de renglón incluido.
test('T20 GlobToRegex_CaracteresEnteros_YSaltoDeRenglon @story-10.32 @ac-18', () => {
  const { globToRegex, globToRegexSource } = require(LIB);
  assert.ok(globToRegex('a?b').test('a😀b'), '`?` coincide con un carácter de dos unidades');
  assert.ok(!globToRegex('a??b').test('a😀b'), 'y lo cuenta como uno');
  assert.ok(globToRegex('**').test('a\nb'), '`**` cruza un salto de renglón, como `*`');
  assert.ok(globToRegex('**/*.md').test('a\nb/c.md'));
  assert.ok(globToRegex('**').test('a b'));
  // los comodines repetidos valen por uno: no multiplican el trabajo de la expresión
  assert.strictEqual(globToRegexSource('a***b'), globToRegexSource('a**b'));
  assert.strictEqual(globToRegexSource('**/**/**/x'), globToRegexSource('**/x'));
  // sin juntarlos, doce `**/` seguidos contra esta ruta no terminan: la prueba se colgaría
  assert.ok(!globToRegex(`${'**/'.repeat(12)}x`).test(`${'a/'.repeat(40)}y`));
});

// Regresión del pase adversarial: un comodín en la raíz de la carpeta no descontaba lo que la capa trae y salía
// como `./nombre`; uno en la parte de carpeta daba «nada» sin decir que no lo miró.
test('T20 UserStuffIn_ComodinEnLaRaiz_YEnLaCarpeta @story-10.32 @ac-18', () => {
  const { userStuffIn } = require(TEAM);
  const dir = tmp('user-stuff-raiz');
  try {
    fs.writeFileSync(path.join(dir, 'ab.js'), '');
    fs.mkdirSync(path.join(dir, 'data', 'x'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'data', 'x', 'y.json'), '');
    const entry = (userContent) => ({ skill: 'skills/demo', userContent, legacyData: [] });
    assert.deepStrictEqual(userStuffIn(dir, entry(['a?.js']), new Set(['skills/demo/ab.js'])), [], 'lo que la capa trae no es del dev');
    assert.deepStrictEqual(userStuffIn(dir, entry(['a?.js']), new Set()), ['ab.js'], 'sale con el mismo nombre que por un patrón literal');
    const carpeta = userStuffIn(dir, entry(['data/*/y.json']), new Set());
    assert.strictEqual(carpeta.length, 1);
    assert.match(carpeta[0], /^data\/\*\/y\.json \(no se pudo mirar: /, 'un comodín en la carpeta se nombra, no se calla');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('T20 UserStuffIn_SignoDePreguntaSinAsterisco — un patrón con `?` y sin `*` es un comodín, no un nombre @story-10.32 @ac-18', () => {
  const { userStuffIn } = require(TEAM);
  assert.strictEqual(typeof userStuffIn, 'function', 'team.js exporta userStuffIn');
  const dir = tmp('user-stuff');
  try {
    for (const n of ['ab.js', 'a.js', 'abc.js', 'otra.md']) fs.writeFileSync(path.join(dir, n), '');
    fs.mkdirSync(path.join(dir, 'rules', 'custom'), { recursive: true });
    for (const n of ['uno.md', 'x1.md', 'x22.md', 'nota.txt']) fs.writeFileSync(path.join(dir, 'rules', 'custom', n), '');
    const entry = (userContent) => ({ skill: 'skills/demo', userContent, legacyData: [] });
    assert.deepStrictEqual(userStuffIn(dir, entry(['a?.js']), new Set()), ['ab.js'], '`a?.js` nombra ab.js, y no a.js ni abc.js');
    assert.deepStrictEqual(userStuffIn(dir, entry(['rules/custom/x?.md']), new Set()), ['rules/custom/x1.md']);
    // lo de hoy no cambia: con `*`, todos los `.md` de la carpeta
    assert.deepStrictEqual(userStuffIn(dir, entry(['rules/custom/*.md']), new Set()).sort(), ['rules/custom/uno.md', 'rules/custom/x1.md', 'rules/custom/x22.md']);
    // y un nombre sin comodines se sigue buscando tal cual
    assert.deepStrictEqual(userStuffIn(dir, entry(['otra.md', 'no-esta.md']), new Set()), ['otra.md']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('T20 Exclusion_BuscaDentroDeLaRuta — `!node_modules` deja afuera a/node_modules/b, con el texto sin anclas @story-10.32 @ac-18', () => {
  const { globToRegexSource } = require(LIB);
  const fuera = (excluir) => new RegExp(`(^|/)${globToRegexSource(excluir)}(/|$)`);
  assert.ok(fuera('node_modules').test('a/node_modules/b'));
  assert.ok(fuera('node_modules').test('node_modules/b'));
  assert.ok(fuera('node_modules').test('a/node_modules'));
  assert.ok(!fuera('node_modules').test('a/node_modules_viejo/b'), 'es el nombre entero de una carpeta');
  assert.ok(fuera('arch?ve').test('docs/archive/x.md'));
  assert.ok(!fuera('arch?ve').test('docs/archve/x.md'), 'el `?` de la exclusión pide su carácter');
  assert.ok(fuera('tmp*').test('a/tmp-1/b'));
  assert.ok(!fuera('tmp*').test('a/x-tmp/b'), 'el `*` de la exclusión no cruza la barra de antes');
});

test('T20 LosTresLugares_UsanLaFuncion — ninguno de los tres arma la expresión a mano @story-10.32 @ac-18', () => {
  const aMano = /\.replace\(\/\\\*\/g,/;   // `.replace(/\*/g, …)`: convertir el asterisco a mano
  const team = fs.readFileSync(TEAM, 'utf8');
  const cuerpo = team.slice(team.indexOf('function userStuffIn('), team.indexOf('function skillDataDoctor('));
  assert.ok(cuerpo.length > 0, 'team.js trae userStuffIn antes de skillDataDoctor');
  assert.match(cuerpo, /glob-to-regex\.js/, 'userStuffIn usa scripts/lib/glob-to-regex.js');
  assert.doesNotMatch(cuerpo, aMano, 'userStuffIn ya no convierte el `*` a mano');
  const epics = fs.readFileSync(EPICS, 'utf8');
  const buscar = epics.slice(epics.indexOf('function buscar('), epics.indexOf('\n}\n', epics.indexOf('function buscar(')));
  assert.match(epics, /glob-to-regex\.js/, 'create-epics.test.js carga scripts/lib/glob-to-regex.js');
  assert.match(buscar, /globToRegexSource\(excluir\)/, 'la exclusión usa el texto sin anclas');
  assert.match(buscar, /globToRegex\(p\)/, 'el segmento usa la expresión anclada');
  assert.doesNotMatch(buscar, aMano, 'buscar ya no convierte el `*` a mano');
});

test('T20 TeamJs_CargaSinScriptsLib — en la copia fija del instalador (sin scripts/lib/) team.js carga y el doctor lo dice @story-10.32 @ac-18', () => {
  const lab = tmp('fixed-copy');
  try {
    // la copia fija guarda sólo scripts/setup/harness.js y scripts/setup/harness/*.js
    const destino = path.join(lab, 'scripts', 'setup', 'harness');
    fs.mkdirSync(destino, { recursive: true });
    const origen = path.dirname(TEAM);
    for (const n of fs.readdirSync(origen)) if (/\.(js|json)$/.test(n)) fs.copyFileSync(path.join(origen, n), path.join(destino, n));
    assert.ok(!fs.existsSync(path.join(lab, 'scripts', 'lib')), 'el laboratorio no trae scripts/lib/');
    const dir = path.join(lab, 'propia');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'ab.js'), '');
    fs.writeFileSync(path.join(dir, 'otra.md'), '');
    const guion = [
      "const T = require(process.argv[1]);",
      "const e = { skill: 'skills/demo', userContent: ['otra.md', 'a?.js'], legacyData: [] };",
      "process.stdout.write(JSON.stringify(T.userStuffIn(process.argv[2], e, new Set())));",
    ].join('\n');
    const r = spawnSync(process.execPath, ['-e', guion, path.join(destino, 'team.js'), dir], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, `team.js tiene que cargar sin scripts/lib/: ${r.stderr}`);
    const out = JSON.parse(r.stdout);
    assert.ok(out.includes('otra.md'), 'lo que no es comodín se mira igual');
    assert.ok(out.some((x) => /^a\?\.js \(no se pudo mirar: /.test(x)), `el comodín que no se pudo mirar se nombra, no se calla: ${r.stdout}`);
  } finally { fs.rmSync(lab, { recursive: true, force: true }); }
});
