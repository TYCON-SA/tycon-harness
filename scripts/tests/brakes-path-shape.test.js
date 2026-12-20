'use strict';
// brakes-path-shape.test.js — los frenos comparan rutas con una sola función, y leen igual las tres formas de Windows.
//
// En Windows la misma carpeta llega escrita `C:\a`, `C:/a` o `/c/a`. Un freno que compara con una regla propia (cambiar las
// barras, bajar mayúsculas, cortar `/c/`, `startsWith(raíz + '/')`) entiende una o dos de las tres, y con la que no entiende
// deja pasar lo que tiene que frenar. La regla común vive en `path-shape.js` (la forma nativa) y `path-resolver.js`
// (comparar y saber si está adentro).
//
// Esta prueba cuenta, en el árbol real, las comparaciones propias que quedan en cada freno y en cada biblioteca que un freno
// carga, contra la línea de base `fixtures/brakes-path-shape-baseline.json`. El número sólo baja.
//
// Qué es un freno lo dicen las listas del arnés, no esta prueba: cada `.js` con `effect: "blocks"` en `hooks-list.json`, los
// manejadores de `dispatch.js`, y las entradas únicas (`dispatch.js`, `pre-bash.js`, `pre-bash-group.js`). Una biblioteca es
// cada módulo de las dos carpetas `lib/` que un freno carga, directo o a través de otro. Una herramienta con comando propio
// (`scripts/tools/`, `scripts/setup/`, `scripts/ci/`, `marker.js`…) no es biblioteca, aunque un freno la cargue.
//
// Queda afuera el freno de producción (`prod-access-guard.js`) con las bibliotecas que copia
// (`scripts/production/guard-libs/sources.json`): se instala con contraseña, y cambiarlas pide reinstalarlo.
//
// Uso: node --test scripts/tests/brakes-path-shape.test.js
//      node scripts/tests/brakes-path-shape.test.js --list    (imprime los renglones contados, sin correr la prueba)
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const SKILL = 'skills/tycon-pipeline/scripts';
const BASELINE_FILE = path.join(__dirname, 'fixtures', 'brakes-path-shape-baseline.json');
const SHAPES_FILE = path.join(ROOT, 'scripts', 'controls-bench', 'cases', 'hooks', '46-path-shapes.json');
const LIB_FOLDERS = [`${SKILL}/lib/`, 'scripts/lib/'];
// las dos que tienen la regla
const SHARED = new Set([`${SKILL}/lib/path-shape.js`, `${SKILL}/lib/path-resolver.js`]);
const PRODUCTION = 'scripts/hooks/prod-access-guard.js';

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const isFile = (rel) => { try { return fs.statSync(path.join(ROOT, rel)).isFile(); } catch (_) { return false; } };
const { posix } = path;

/**
 * Los renglones que parecen una comparación propia y no lo son, cada uno con su motivo: `text` es un trozo del renglón.
 * Una excepción que ya no encuentra su renglón da rojo: no queda tapando lo que venga después.
 */
const EXCEPTIONS = [
  { file: 'scripts/hooks/agile-pass-turn.js', text: 'const m = JSON.parse(fs.readFileSync(p', why: 'sólo mira si hay un marcador legible: no usa ninguna de sus rutas' },
  { file: 'scripts/hooks/retro-pending.js', text: 'String(origen.host', why: 'compara el servidor de un remoto de git, no una carpeta' },
  // el «no sé» del freno de escrituras busca si el TEXTO del comando nombra una zona, como sea que se la escriba: no
  // compara rutas del disco, y con la forma nativa dejaría de ver la zona escrita con la otra barra
  { file: `${SKILL}/lib/bash-gate-unread-forms.js`, text: "const casa = String(home || '').replace(", why: 'arma la casa como texto para buscarla escrita en el comando, no compara carpetas' },
  { file: `${SKILL}/lib/bash-gate-unread-forms.js`, text: 'for (const x of [t, junto, sinComillas, sinBarras', why: 'lecturas del texto del comando (con y sin barras), no rutas del disco' },
  { file: `${SKILL}/lib/bash-gate-unread-forms.js`, text: "const abs = String(z || '').replace(", why: 'arma cada zona como texto para buscarla escrita en el comando, no compara carpetas' },
  { file: `${SKILL}/lib/bash-gate-unread-forms.js`, text: 'abs.toLowerCase().startsWith(`${casa.toLowerCase()}/`)', why: 'arma la forma con ~ de la zona para buscarla en el texto del comando, no decide si una ruta está adentro' },
  // los respaldos de los frenos que viajan sueltos: sólo corren si falta path-resolver.js, y repiten la conducta de main
  { file: 'scripts/hooks/background-question-guard.js', text: "String(p || '').split('\\\\').join('/')", why: 'respaldo sin la regla de rutas: el slashPath de antes, sólo si falta la pieza' },
  { file: 'scripts/hooks/public-push-guard.js', text: "if (rel === '..' || rel.startsWith(`..", why: 'respaldo sin la regla de rutas: el adentro de antes, sólo si falta la pieza' },
  { file: 'scripts/hooks/retro-pending.js', text: "const caja = (x) => (process.platform === 'win32'", why: 'respaldo sin la regla de rutas: la comparación de main, sólo si falta la pieza' },
  { file: 'scripts/lib/bg-permission-shapes.js', text: "return rel === '' || (rel !== '..' && !rel.startsWith(`..", why: 'respaldo sin la regla de rutas: el adentro de antes, sólo si falta la pieza' },
  { file: 'scripts/lib/live-sessions.js', text: 'const claveWindows = (p) =>', why: 'respaldo sin la regla de rutas: la clave de main en Windows, sólo si falta la pieza' },
  { file: 'scripts/lib/live-sessions.js', text: 'String(p).startsWith(root + path.sep)', why: 'respaldo sin la regla de rutas: el adentro de main, sólo si falta la pieza' },
  { file: 'scripts/lib/retro-coverage.js', text: "let slashPath = (p) => String(p || '')", why: 'respaldo sin la regla de rutas: el slashPath de antes, sólo si falta la pieza' },
  { file: 'scripts/lib/git-bash.js', text: 'win.normalize(String(candidate', why: 'mira el nombre de la carpeta de un programa (System32, WindowsApps), no si dos rutas son la misma' },
  { file: 'scripts/lib/platform/platform.js', text: 'String(r.repo).toLowerCase() === wanted', why: 'compara nombres de repos de la plataforma' },
  { file: `${SKILL}/lib/atdd-order.js`, text: 'tasks\\/measurement-', why: 'las dos son relativas a la raíz del repo y ya están con «/»' },
  { file: `${SKILL}/lib/config-source.js`, text: 'function dentroDeGit(', why: 'busca un .git hacia arriba: no compara dos rutas' },
  { file: `${SKILL}/lib/controls-off.js`, text: "let c = String(cmd || '')", why: 'es el texto de un comando entero, no una ruta' },
  { file: `${SKILL}/lib/deprecated.js`, text: "if (!rel.startsWith('..')) out.push(rel);", why: 'relativa al repo, armada con «/» desde el texto de un archivo' },
  { file: `${SKILL}/lib/git-history-rules.js`, text: 'n.startsWith(`${x}/`)', why: 'un nombre de remoto adelante de una rama de git' },
  { file: `${SKILL}/lib/git-history-rules.js`, text: 'n.startsWith(`${rm}/`)', why: 'un nombre de remoto adelante de una rama de git' },
  { file: `${SKILL}/lib/marker-shared.js`, text: 'try { m = JSON.parse(txt); } catch (_e) { return null; }', why: 'sólo mira la hora del último toque: no usa ninguna de sus rutas' },
  { file: `${SKILL}/lib/open-runs.js`, text: "const m = JSON.parse(fs.readFileSync(p, 'utf8'));", why: 'sólo mira si hay un marcador legible: no usa ninguna de sus rutas' },
  { file: `${SKILL}/lib/plan-display.js`, text: 'const e = JSON.parse(l);', why: 'compara la sesión, la historia y la huella: no usa ninguna ruta' },
  { file: `${SKILL}/lib/save-brake.js`, text: 'try { JSON.parse(crudo); } catch', why: 'sólo mira si el archivo es JSON: no usa ninguna de sus rutas' },
  { file: `${SKILL}/lib/portable-tools.js`, text: 'extname(', why: 'compara la extensión de un programa' },
  { file: `${SKILL}/lib/run-suites-json.js`, text: 'suiteDir.startsWith(`${dir}/`)', why: 'las dos son relativas a la raíz del repo y ya están con «/»' },
  { file: `${SKILL}/lib/save-brake.js`, text: 'empuje.startsWith(`${remoto}/`)', why: 'un nombre de remoto adelante de una rama de git' },
  { file: `${SKILL}/lib/save-ok.js`, text: 'startsWith(`${EVIDENCIA}/`)', why: 'rutas relativas a la raíz del repo, como las da git' },
  { file: `${SKILL}/lib/shared-clone-rule.js`, text: 'n.startsWith(`${x}/`)', why: 'un nombre de remoto adelante de una rama de git' },
];

/** Los frenos en JavaScript, con las rutas desde la raíz del arnés. */
function brakeFiles() {
  const { hooks } = JSON.parse(read('scripts/setup/hooks-list.json'));
  const fileOf = (spec) => (spec.startsWith('@tcg:') ? `scripts/hooks/${spec.slice(5)}` : `skills/${spec}`);
  const out = new Set(hooks.filter((h) => h.effect === 'blocks').map((h) => fileOf(h.spec)).filter((f) => f.endsWith('.js')));
  for (const m of read(`${SKILL}/dispatch.js`).matchAll(/'(on-[a-z0-9-]+\.js)'/g)) out.add(`${SKILL}/${m[1]}`);
  for (const f of [`${SKILL}/dispatch.js`, 'scripts/hooks/pre-bash.js', 'scripts/lib/pre-bash-group.js']) out.add(f);
  out.delete(PRODUCTION);
  return [...out].filter(isFile).sort();
}

/** Los archivos que carga `rel`: los `require` con ruta escrita y los que arman la ruta con `path.join`. */
function loadedBy(rel) {
  const text = read(rel);
  const found = [];
  for (const m of text.matchAll(/require\(\s*['"](\.[^'"]+)['"]\s*\)/g)) found.push(posix.join(posix.dirname(rel), m[1]));
  // las partes van separadas por una coma obligatoria (la final, opcional): con la coma opcional entre partes, los
  // blancos tenían dos formas de repartirse y la búsqueda podía volver atrás sin fin (CodeQL js/redos)
  for (const m of text.matchAll(/(?:path\.)?join\(\s*(?:__dirname|[A-Za-z_.]+)\s*,\s*('[^']+'(?:\s*,\s*'[^']+')*)(?:\s*,)?\s*\)/g)) {
    const parts = [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
    if (!parts[parts.length - 1].endsWith('.js')) continue;
    found.push(posix.join(posix.dirname(rel), ...parts), posix.join(...parts));
  }
  return found.map((f) => (isFile(f) ? f : isFile(`${f}.js`) ? `${f}.js` : null)).filter((f) => f && f.endsWith('.js'));
}

/** Los frenos y las bibliotecas que se miran, sin las dos que tienen la regla ni las que copia el freno de producción. */
function watchedFiles() {
  const copied = new Set(JSON.parse(read('scripts/production/guard-libs/sources.json')).files.map((f) => f.source));
  const brakes = brakeFiles();
  const seen = new Set(brakes);
  const queue = [...brakes];
  while (queue.length) {
    for (const f of loadedBy(queue.shift())) if (!seen.has(f) && f !== PRODUCTION) { seen.add(f); queue.push(f); }
  }
  const isLib = (f) => LIB_FOLDERS.some((d) => f.startsWith(d));
  return [...seen].filter((f) => (brakes.includes(f) || isLib(f)) && !copied.has(f) && !SHARED.has(f)).sort();
}

/** El texto sin comentarios, con los mismos renglones: lo que se explica no se cuenta. */
function codeLines(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).split('\n')
    .map((l) => (/^\s*\/\//.test(l) ? '' : l.replace(/\s\/\/ .*$/, '')));
}

const TO_SLASHES = /\.split\(\s*(?:'\\\\'|"\\\\"|(?:path\.)?sep)\s*\)\.join\(\s*['"]\/['"]\s*\)|\.replace\(\s*\/(?:\\\\|\[\\\\\/\]|\[\/\\\\\])\+?\/g\s*,\s*['"`]\/['"`]\s*\)/;
const CUTS_UNIT = /\^\\?\/\(\[[A-Za-z-]+\]\)|\^\[\\\\\/\]\(\[/;
const INSIDE = /startsWith\(\s*[\w.()]*\s*\+\s*(?:path\.)?sep\b|startsWith\(\s*`\$\{[^`]*\}(?:\/|\$\{(?:path\.)?sep\})`|startsWith\(\s*\w+\s*\+\s*'\/'|startsWith\(\s*['"]\.\.['"]\s*\)|startsWith\(\s*`\.\.\$/;
const HOME_MADE = /(?:function\s+|const\s+)(samePath|sameFile|mismaRuta|isInside\w*|dentroDe\w*|estaAdentro)\b\s*(?:\(|=\s*\(|=\s*\w+\s*=>)/;
const CALLS_SHARED = /\b(?:samePath|sameResolvedPath|sameFile|isInside|relativeInside|insideOf)\(/;
// lo guardado en disco que trae rutas de afuera: el marcador, el camino corto, las aperturas y el registro de empujes
const STORED = /'active'|'adhoc'|ACTIVE_DIR|ADHOC_DIR|marker(?:File)?Path\(|gates\.log|run-open\.json|unpushed-commits/;
// la lectura y el `JSON.parse` pueden ir en dos pasos, con el manejo del error en el medio
const STORED_LINES_BEFORE = 7;

/** El cuerpo de la función que empieza en `lines[i]`: hasta la llave que cierra con la misma sangría, o ese renglón. */
function bodyFrom(lines, i) {
  if (!/\{\s*$/.test(lines[i])) return lines[i];
  const indent = /^\s*/.exec(lines[i])[0];
  const end = lines.findIndex((l, j) => j > i && l.startsWith(`${indent}}`));
  return lines.slice(i, end < 0 ? i + 1 : end + 1).join('\n');
}

/** Qué clase de comparación propia hay en el renglón `i`, o null. */
function ownRule(lines, i) {
  const l = lines[i];
  if (!l.trim()) return null;
  // el último tramo de una ruta, o una relativa que ya salió de `path.relative`, no compara dos rutas
  const onlyName = /basename\(|split\('\/'\)\.pop\(\)/.test(l);
  const alreadyRelative = /path\.relative\(|\b(rel|capa|specRel)\w*\.split\(/.test(l);
  if (TO_SLASHES.test(l) && !onlyName && !alreadyRelative) return 'barras';
  if (CUTS_UNIT.test(l)) return 'unidad';
  if (INSIDE.test(l)) return 'adentro';
  const lower = /toLowerCase\(\)/.test(l);
  if (lower && !/basename/.test(l) && (/win32|darwin|enWindows|enWin\b|sinMayus|insensi|\bwin\b/i.test(l) || /path\.resolve\([^;]*toLowerCase/.test(l))) return 'mayúsculas';
  if (/toLowerCase\(\)\s*[!=]==?\s*.*toLowerCase\(\)/.test(l) && /path|ruta|dir|root|raiz|repo|file|real/i.test(l)) return 'igualdad';
  const own = HOME_MADE.exec(l);
  if (own) {
    const body = bodyFrom(lines, i);
    if (!CALLS_SHARED.test(body.slice(body.indexOf(own[0]) + own[0].length))) return 'función propia';
  }
  // el marcador o un registro leído crudo: sus rutas se usan sin pasar por la forma nativa
  if (/JSON\.parse\(/.test(l) && STORED.test(lines.slice(Math.max(0, i - STORED_LINES_BEFORE), i + 1).join('\n'))
    && !/nativeRecord|marcadorConRutas|conRutas\(/.test(lines.slice(i, i + 2).join('\n'))) return 'lectura cruda';
  return null;
}

/** Los renglones con una comparación propia en un texto: `[{ line, kind, text }]`. */
function ownComparisons(text) {
  const lines = codeLines(text);
  return lines.map((l, i) => ({ line: i + 1, kind: ownRule(lines, i), text: l.trim() })).filter((x) => x.kind);
}

/** La cuenta del árbol: `{ found: { archivo: renglones }, unused: excepciones que no encontraron su renglón }`. */
function countTree(files = watchedFiles(), exceptions = EXCEPTIONS, textOf = read) {
  const found = {};
  const used = new Set();
  for (const f of files) {
    const left = ownComparisons(textOf(f)).filter((x) => {
      const e = exceptions.find((y) => y.file === f && x.text.includes(y.text));
      if (e) used.add(e);
      return !e;
    });
    if (left.length) found[f] = left;
  }
  return { found, unused: exceptions.filter((e) => !used.has(e)) };
}

/** Los problemas de una cuenta contra la línea de base, en renglones para leer. Vacío = está igual. */
function problemsAgainst(counted, baseline) {
  const out = [];
  for (const f of new Set([...Object.keys(counted.found), ...Object.keys(baseline)])) {
    const now = (counted.found[f] || []).length;
    const before = baseline[f] || 0;
    if (now > before) {
      out.push(`${f}: ${now} comparaciones de rutas propias, la línea de base dice ${before}. Usá nativePath (path-shape.js) y samePath / isInside (path-resolver.js):`
        + counted.found[f].map((x) => `\n    ${f}:${x.line} (${x.kind}) ${x.text.slice(0, 140)}`).join(''));
    } else if (now < before) out.push(`${f}: bajó de ${before} a ${now}: bajá también la línea de base`);
  }
  for (const e of counted.unused) out.push(`${e.file}: la excepción «${e.text}» ya no encuentra su renglón: sacala`);
  return out;
}

/** La línea de base en una sola tabla: el archivo la agrupa por la parte de la historia que la baja. */
const flatBaseline = (doc) => Object.assign({}, ...Object.values(doc.pending));

if (process.argv.includes('--list')) {
  const { found, unused } = countTree();
  for (const [f, rows] of Object.entries(found)) for (const x of rows) process.stdout.write(`${f}:${x.line} (${x.kind}) ${x.text}\n`);
  for (const e of unused) process.stdout.write(`sin uso: ${e.file} «${e.text}»\n`);
  process.exit(0);
}

const test = require('node:test');
const assert = require('node:assert/strict');

const load = (rel) => require(path.join(ROOT, ...rel.split('/')));
const R = load(`${SKILL}/lib/path-resolver.js`);

// Mutación: sumar `a.startsWith(b + path.sep)` en un freno, o borrar un renglón de la línea de base.
test('@story-10.25 @ac-26 T25 Frenos_ComparacionesDeRutaPropias_SoloBajan', () => {
  const baseline = flatBaseline(JSON.parse(fs.readFileSync(BASELINE_FILE, 'utf8')));
  assert.deepEqual(problemsAgainst(countTree(), baseline), []);
  // un freno no espera a nadie, salvo el de escrituras por consola, que va en la última parte
  const brakes = brakeFiles().filter((f) => f !== `${SKILL}/on-bash-write-gate.js`);
  assert.deepEqual(Object.keys(baseline).filter((f) => brakes.includes(f)), [], 'un freno en la línea de base');
  for (const e of EXCEPTIONS) assert.ok(String(e.why || '').length > 10, `${e.file}: la excepción «${e.text}» no dice por qué`);
});

test('@story-10.25 @ac-26 T25 una comparación sembrada da rojo con su archivo y su renglón, y una de menos pide bajar la base', () => {
  const file = `${SKILL}/lib/de-juguete.js`;
  const count = (text, exceptions = []) => countTree([file], exceptions, () => text);
  const seeds = {
    barras: "const a = p.replace(/\\\\/g, '/');",
    unidad: "const a = p.replace(/^\\/([a-z])\\//, '$1:/');",
    adentro: 'const a = p.startsWith(root + path.sep);',
    mayúsculas: "const a = process.platform === 'win32' ? p.toLowerCase() : p;",
    igualdad: 'const a = file.toLowerCase() === root.toLowerCase();',
    'función propia': 'const mismaRuta = (a, b) => a === b;',
    'lectura cruda': "const m = JSON.parse(fs.readFileSync(path.join(dir, 'active', f), 'utf8'));",
  };
  for (const [kind, line] of Object.entries(seeds)) {
    const c = count(`'use strict';\n${line}\n`);
    assert.deepEqual((c.found[file] || []).map((x) => [x.line, x.kind]), [[2, kind]], line);
    assert.match(problemsAgainst(c, {})[0], /de-juguete\.js:2 /, line);
  }
  // la lectura en dos pasos, y con la carpeta en una constante
  for (const twoSteps of ["  try { t = fs.readFileSync(path.join(d, 'active', f), 'utf8'); } catch (e) {\n    return null;\n  }\n  try {\n    const m = JSON.parse(t);",
    "const m = JSON.parse(fs.readFileSync(path.join(ACTIVE_DIR, f), 'utf8'));"]) {
    assert.deepEqual((count(twoSteps).found[file] || []).map((x) => x.kind), ['lectura cruda'], twoSteps);
  }
  const one = count(seeds.adentro);
  assert.deepEqual(problemsAgainst(one, { [file]: 1 }), [], 'igual que la base');
  assert.match(problemsAgainst(one, { [file]: 2 })[0], /bajó de 2 a 1/);
  assert.match(problemsAgainst(count('', [{ file, text: 'nada', why: 'x' }]), {})[0], /ya no encuentra su renglón/);
  // lo que llama a la común, un comentario y una lectura que pasa por la forma nativa no cuentan
  for (const fine of ['const mismaRuta = (a, b) => R.samePath(a, b);', '// p.startsWith(root + path.sep)',
    "const m = nativeRecord(JSON.parse(fs.readFileSync(path.join(dir, 'active', f), 'utf8')));",
    'function isInside(root, file) {\n  return R.isInside(file, root);\n}']) {
    assert.deepEqual(count(fine).found, {}, fine);
  }
});

// Las mismas rutas en las tres formas. Mutación: que una función deje de pasar por `nativePath` en Windows.
const THREE = { nativa: 'C:\\lab\\repo', barras: 'C:/lab/repo', 'Git Bash': '/c/lab/repo' };

test('@story-10.25 @ac-27 T26 Frenos_TresFormasDeLaMismaRuta_MismoVeredicto: las funciones que comparan', () => {
  const root = 'C:\\lab\\repo';
  const homeOrder = {   // las que reciben (raíz, archivo)
    'installed-tree': load(`${SKILL}/lib/installed-tree.js`).isInside,
    'atdd-preedit': load(`${SKILL}/lib/atdd-preedit.js`).isInside,
    'coordination-writes': load('scripts/lib/coordination-writes.js').isInside,
  };
  const { mismaRuta } = load(`${SKILL}/lib/open-runs.js`);
  for (const [name, p] of Object.entries(THREE)) {
    const file = `${p}/src/a.js`;
    assert.ok(R.samePath(p, root, 'win32'), `samePath, forma ${name}`);
    assert.ok(R.isInside(file, root, 'win32'), `isInside, forma ${name}`);
    assert.ok(R.isInside('C:\\lab\\repo\\src\\a.js', p, 'win32'), `isInside con la raíz en forma ${name}`);
    assert.ok(!R.isInside('C:\\lab\\repo-otro\\a.js', p, 'win32'), `otra carpeta con el mismo principio, forma ${name}`);
    for (const [what, own] of Object.entries(homeOrder)) {
      assert.ok(own(root, file, 'win32'), `${what}, forma ${name}`);
      assert.ok(!own(root, `${p}-otro/a.js`, 'win32'), `${what}, otra carpeta en forma ${name}`);
    }
    assert.ok(mismaRuta(p, root, 'win32'), `open-runs, forma ${name}`);
  }
});

/**
 * Los frenos que no deciden por una ruta, con el motivo. Los demás tienen sus filas de las tres formas en
 * `46-path-shapes.json`, que el banco corre en la Windows de la CI.
 */
const NO_PATHS = {
  'on-advisor-cap.js': 'cuenta las vueltas de revisores de la sesión: la encuentra por su identificador, no por una carpeta',
  'session-cap-guard.js': 'cuenta las sesiones de fondo de la máquina: la carpeta del evento sólo se muestra en el aviso',
  'agile-pass-turn.js': 'da el turno del pase por el identificador de la sesión',
  'coordination-fill-gate.js': 'cuenta los puestos libres de la máquina, sin mirar la carpeta de la sesión',
  'background-question-guard.js': 'la única regla por ruta sale de la configuración administrada de la máquina, que un caso del banco no puede poner: la mide background-question-guard.test.js',
  'on-bash-write-after.js': 'compara rutas de la foto que sacó el propio arnés, no las del evento: las mide bash-write-after.test.js',
};

test('@story-10.25 @ac-27 T26 cada freno de la lista tiene en el banco sus filas de las tres formas, o dice por qué no mira rutas', () => {
  const rows = JSON.parse(fs.readFileSync(SHAPES_FILE, 'utf8')).hooks;
  const specs = [...new Set(JSON.parse(read('scripts/setup/hooks-list.json')).hooks.filter((h) => h.effect === 'blocks').map((h) => h.spec))];
  const nameOf = (spec) => posix.basename(spec.replace('@tcg:', ''));
  const missing = [];
  for (const name of specs.map(nameOf)) {
    if (name === posix.basename(PRODUCTION) || NO_PATHS[name]) continue;
    const cases = rows.filter((h) => h.script.endsWith(`/${name}`)).flatMap((h) => h.cases);
    for (const shape of ['BACKSLASH', 'SLASH', 'MSYS']) {
      const mine = cases.filter((c) => (c.so || []).includes('win32') && JSON.stringify(c.stdin).includes(`_${shape}}`));
      if (!mine.some((c) => c.type === 'must-block')) missing.push(`${name}: sin un caso que frene con \${FIXTURE_${shape}}`);
      if (!mine.some((c) => /^must-(not-block|stay-quiet)$/.test(c.type))) missing.push(`${name}: sin un caso que pase con \${FIXTURE_${shape}}`);
    }
  }
  assert.deepEqual(missing, []);
  for (const [name, why] of Object.entries(NO_PATHS)) {
    assert.ok(specs.some((s) => nameOf(s) === name), `${name}: declarado sin rutas y no está en la lista de ganchos`);
    assert.ok(why.length > 10, `${name}: no dice por qué`);
  }
});
