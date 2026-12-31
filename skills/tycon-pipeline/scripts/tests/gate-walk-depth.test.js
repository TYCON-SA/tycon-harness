'use strict';
// gate-walk-depth.test.js — el freno de escrituras lee entera la cadena de archivos que cargan los guiones del arnés.
//
// Ante `node x.js`, el freno lee x.js y lo que carga, archivo por archivo, hasta RECORRIDO_NIVELES niveles
// (lib/bash-gate-words.js). Al que queda más hondo no lo lee entero: si no es igual al de main, escribe algo y nombra
// una historia o una constancia, frena todo comando que lo cargue, aunque el comando no escriba nada. Un pedido que
// alarga la cadena deja archivos ajenos pasados del tope, y el que se cae es el siguiente pedido que los toca.
//
// QUÉ CUIDA: que ningún archivo que cargan coordination.js, marker.js y heavy-turn.js pase del tope, con el nombre del
// que se pasa y de quién lo carga, para que falle el pedido que alarga la cadena. Y que leer hondo no deje pasar una
// historia ni una constancia escritas por un archivo hondo.
//
// Lo que recorre, para que el camino corto la elija al tocar cualquiera:
// lane-covers: scripts/*.js lane-covers: scripts/*/*.js lane-covers: scripts/*/*/*.js
// lane-covers: skills/tycon-pipeline/scripts/*.js lane-covers: skills/tycon-pipeline/scripts/lib/*.js
//
// Correr: node --test skills/tycon-pipeline/scripts/tests/gate-walk-depth.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SCRIPTS = path.join(__dirname, '..');
const ROOT = path.join(SCRIPTS, '..', '..', '..');
const { RECORRIDO_NIVELES: LIMIT, importsLocales, rutaRealDelGuion } = require(path.join(SCRIPTS, 'lib', 'bash-gate-words.js'));
const ENTRIES = ['scripts/tools/coordination.js', 'skills/tycon-pipeline/scripts/marker.js', 'scripts/tools/heavy-turn.js'];

const roots = [];
test.after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

/** Lo que carga `entry`, en el orden del freno: `[{ file, level, loader }]`. Cada archivo cuenta donde se lo ve primero. */
function walk(entry) {
  const seen = new Map();
  const visit = (file, level, loader) => {
    if (!file || seen.has(file)) return;
    seen.set(file, { file, level, loader });
    const dir = path.dirname(file);
    for (const m of importsLocales('node', fs.readFileSync(file, 'utf8'), dir)) visit(rutaRealDelGuion(m, dir), level + 1, file);
  };
  visit(fs.realpathSync(entry), 0, null);
  return [...seen.values()];
}

/** Los que pasan del tope, un renglón por archivo, con quién lo carga. */
function pastLimit(entry, root) {
  const rel = (f) => path.relative(fs.realpathSync(root), f).split(path.sep).join('/');
  const files = walk(entry);
  assert.ok(files.length > 1, `${entry}: el recorrido no encontró nada de lo que carga`);
  return files.filter((x) => x.level > LIMIT).map((x) => `${rel(x.file)} (nivel ${x.level}) lo carga ${rel(x.loader)}`);
}

/** Un repo de juguete con una historia, y una cadena `main.js` → m1 → … → m<length>; el último hace `last`. */
function chain(length, last) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'walk-depth-')));
  roots.push(base);
  const dir = path.join(base, 'repo');
  const state = path.join(base, 'state');
  for (const d of [path.join(state, 'active'), path.join(dir, '.git'), path.join(dir, 'specs'), path.join(dir, 'herr')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(dir, 'specs', 'story-1.1.md'), '---\nstory: "1.1"\nepic: "1"\ntitle: "x"\nstatus: in-progress\n---\n\n# x\n');
  fs.writeFileSync(path.join(dir, 'herr', 'main.js'), "require('./m1.js');\n");
  for (let i = 1; i <= length; i++) fs.writeFileSync(path.join(dir, 'herr', `m${i}.js`), i === length ? last : `require('./m${i + 1}.js');\n`);
  return { dir, state };
}

/** El cartel con el que el freno contesta a `node herr/main.js` en ese repo, o '' si lo deja pasar. No corre nada. */
function verdict(c) {
  const before = process.env.TYCON_NO_RUN_CHANGE;
  process.env.TYCON_NO_RUN_CHANGE = '1';
  try {
    const r = require(path.join(SCRIPTS, 'on-bash-write-gate.js'))
      .handle({ tool_name: 'Bash', session_id: 'sesion-hondura', cwd: c.dir, tool_input: { command: 'node herr/main.js' } }, { stateDir: c.state, installedRoots: [] });
    return r && r.block ? String(r.block) : '';
  } finally { if (before === undefined) delete process.env.TYCON_NO_RUN_CHANGE; else process.env.TYCON_NO_RUN_CHANGE = before; }
}

// las rutas van armadas por partes: escritas enteras, el freno de la sesión que corre esta prueba la leería como un
// guion que escribe una historia o una constancia
const STORY = ['specs', 'story-1.1.md'].join('/');
const RECORD = ['.tycon', 'control-changes', 'aprobado.json'].join('/');
const WRITE = ['require(\'fs\').write', 'FileSync('].join('');
const writes = (file) => `${WRITE}'${file}', 'x');\n`;
const UNREAD = 'GUION QUE NO SE PUEDE LEER ENTERO';

// 🔴 Falla con: un `require` nuevo que deja un archivo del arnés más hondo que el tope, o el tope en 28.
test('GateWalk_HarnessScripts_FitUnderTheLimit', () => {
  for (const entry of ENTRIES) {
    const past = pastLimit(path.join(ROOT, entry), ROOT);
    assert.ok(!past.length, `${entry} carga ${past.length} archivo(s) más hondos que los ${LIMIT} niveles que lee el freno. `
      + `Cargalos desde más arriba, o sacá la carga que alargó la cadena:\n${past.join('\n')}`);
  }
});

// 🔴 Falla con: una medida que cuenta mal los niveles (uno de más o de menos que el freno), o que no dice quién lo carga.
test('GateWalk_ChainPastTheLimit_NamesTheFileAndItsLoader', () => {
  const entry = (c) => path.join(c.dir, 'herr', 'main.js');
  const exact = chain(LIMIT, writes(STORY));
  assert.deepStrictEqual(pastLimit(entry(exact), exact.dir), []);
  assert.ok(!verdict(exact).includes(UNREAD), 'en el último nivel, el freno también lo lee');
  const past = chain(LIMIT + 1, writes(STORY));
  assert.deepStrictEqual(pastLimit(entry(past), past.dir), [`herr/m${LIMIT + 1}.js (nivel ${LIMIT + 1}) lo carga herr/m${LIMIT}.js`]);
  assert.ok(verdict(past).includes(UNREAD), 'un nivel más allá, el freno dice que no lo lee entero');
});

// 🔴 Falla con: un freno que no mira lo que escribe un archivo hondo, o que corta callado al llegar al tope.
test('GateWalk_DeepFileThatWritesAStoryOrARecord_StillBlocks', () => {
  for (const level of [1, 29, 40, LIMIT]) {
    assert.match(verdict(chain(level, writes(STORY))), /HISTORIA ESCRITA POR CONSOLA/, `historia, nivel ${level}`);
    const record = verdict(chain(level, writes(RECORD)));
    assert.ok(record && !record.includes(UNREAD), `constancia, nivel ${level}: ${record.slice(0, 200)}`);
  }
  for (const file of [STORY, RECORD]) assert.ok(verdict(chain(LIMIT + 1, writes(file))).includes(UNREAD), `${file}, pasado el tope`);
});

// 🔴 Falla con: el tope en 28: frena por no leer un archivo que nombra una historia y escribe otra cosa.
test('GateWalk_DeepFileThatOnlyNamesAStory_Passes', () => {
  const names = `const doc = 'como ${STORY}';\n${writes('salida.txt')}module.exports = doc;\n`;
  for (const level of [1, 29, LIMIT]) assert.strictEqual(verdict(chain(level, names)), '', `nivel ${level}`);
});

// Un archivo hondo se juzga por lo que hace, con las mismas reglas que uno que el comando carga directo. Lo que cambia
// es sólo el cartel del que no se lee.
// 🔴 Falla con: una regla aparte para lo hondo, más floja o más dura que la de arriba.
test('GateWalk_DeepFile_IsJudgedLikeAShallowOne', () => {
  const HEAD = "const fs = require('fs'), path = require('path');\n";
  const put = WRITE.replace("require('fs')", 'fs');
  const folder = ['control', 'changes'].join('-');
  const cases = {
    'nombra una historia y escribe otra cosa': `const d = '${STORY}'; ${put}'salida.txt', d);`,
    'la historia, por partes': `const p = path.join('specs', 'story-1.1' + '.md'); ${put}p, 'x');`,
    'la historia, por un parámetro': `function g(p) { ${put}p, 'x'); }\ng('${STORY}');`,
    'la historia que le pasa quien lo carga': `module.exports = (story) => ${put}story, 'x');`,
    'todas las historias de la carpeta': `for (const x of fs.readdirSync('specs').filter((n) => /^story-/.test(n))) ${put}path.join('specs', x), 'x');`,
    'una historia que nombra el ambiente': `const story = process.env.STORY_FILE; ${put}story, 'x');`,
    'la constancia, por partes': `const p = path.join('.tycon', '${folder}', 'a.json'); ${put}p, 'x');`,
    'la constancia, por un parámetro': `function g(p) { ${put}p, 'x'); }\ng(['.tycon', '${folder}', 'a.json'].join('/'));`,
    'una constancia con partes del ambiente': `const d = '${folder}'; ${put}path.join(process.env.BASE, d, process.env.HASH + '.json'), 'x');`,
    'nombra la carpeta de las constancias y escribe otra cosa': `const d = '${folder}'; ${put}'salida.txt', d);`,
  };
  // los que el freno reconoce; los demás se comparan sólo con el de arriba, para que reconocer uno más no dé rojo
  const known = { 'la historia, por partes': /HISTORIA ESCRITA POR CONSOLA/, 'la historia, por un parámetro': /HISTORIA ESCRITA POR CONSOLA/, 'la constancia, por partes': /una constancia de cambio de control/ };
  for (const name of Object.keys(known)) assert.ok(cases[name], `${name}: no está entre los casos`);
  for (const [name, code] of Object.entries(cases)) {
    const title = (level) => verdict(chain(level, `${HEAD}${code}\n`)).split('\n')[0];
    if (known[name]) assert.match(title(1), known[name], `${name}, cargado directo`);
    for (const level of [29, LIMIT]) assert.strictEqual(title(level), title(1), `${name}, nivel ${level}`);
  }
});
