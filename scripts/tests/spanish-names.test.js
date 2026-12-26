'use strict';
require('../../skills/tycon-pipeline/scripts/tests/lib/own-tmp.js'); // la carpeta temporal propia del archivo, borrada al salir: va antes de que algo lea os.tmpdir()

/**
 * spanish-names.test.js — la convención, la lista de palabras y el conteo del freno de nombres en castellano.
 * T1-T4 y las piezas del extractor.
 *
 * Lo que no se puede perder:
 *   · Que la guía diga las cinco reglas con su ejemplo y que su glosario sea el de la lista.
 *   · Que una lista rota (ilegible, una palabra en dos listas, un glosario que manda dos palabras a la misma) sea
 *     «no pude mirar» (2), nunca un verde.
 *   · Que decidir «castellano» no dependa sólo de la lista cerrada: una palabra que no estaba en la medición y no es
 *     inglesa también cuenta; un plural también; una palabra de las dos lenguas sola no.
 *
 * Los nombres castellanos de los ejemplos se arman por concatenación (`'--' + 'sin-copia'`): esta prueba sale en la
 * copia pública y el freno la mira como a cualquier ejecutable. Los commits del freno de verdad, disparados por
 * git, están en githook-livefire.test.sh (T6-T13, T15); el termómetro, en export-real.test.sh (T14).
 */

const test = require('./lib/suite-parts.js').test;   // se corre por partes: lib/suite-parts.js
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const RAIZ = path.resolve(__dirname, '..', '..');
const SCRIPT = path.join(RAIZ, 'scripts', 'publishing', 'spanish-names.js');
const WORDS = path.join(RAIZ, 'scripts', 'lib', 'spanish-words.json');
const GUIDE = path.join(RAIZ, 'guides', 'maintaining', 'english-names.md');
const sn = require(SCRIPT);

// palabras de los ejemplos, armadas para que el propio freno no las vea como nombres de esta prueba
const W = {
  guardar: 'gua' + 'rdar', todo: 'to' + 'do', pedidos: 'pedi' + 'dos', para: 'pa' + 'ra', lista: 'lis' + 'ta',
  de: 'd' + 'e', tareas: 'tare' + 'as', limpiar: 'limp' + 'iar', copia: 'co' + 'pia', sin: 'si' + 'n',
  hoy: 'h' + 'oy', motivo: 'moti' + 'vo', bajar: 'baj' + 'ar', cargar: 'carg' + 'ar', datos: 'dat' + 'os',
};

function cleanEnv(extra = {}) {
  const e = {};
  for (const [k, v] of Object.entries(process.env)) if (!k.startsWith('GIT_') && !k.startsWith('TYCON_')) e[k] = v;
  return {
    ...e, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'Lab', GIT_AUTHOR_EMAIL: 'lab@example.com', GIT_COMMITTER_NAME: 'Lab', GIT_COMMITTER_EMAIL: 'lab@example.com',
    ...extra,
  };
}
function git(dir, args) {
  const r = spawnSync('git', ['-C', dir, '-c', 'core.hooksPath=/dev/null', ...args], { env: cleanEnv(), encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} (${dir}): ${r.stderr}`);
  return r.stdout.trim();
}
function write(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, typeof content === 'string' ? content : `${JSON.stringify(content, null, 2)}\n`);
  }
}
const run = (args, env = {}, cwd = RAIZ) => spawnSync(process.execPath, [SCRIPT, ...args], {
  cwd, env: cleanEnv({ HOME: fs.mkdtempSync(path.join(os.tmpdir(), 'sn-home-')), ...env }), encoding: 'utf8', maxBuffer: 256 * 1024 * 1024,
});

// una lista de laboratorio chica y válida
const LAB_WORDS = {
  __doc: 'lista de laboratorio',
  glossary: { [W.copia]: 'copy', [W.sin]: 'without', [W.cargar]: 'load', [W.datos]: 'data' },
  words: [W.copia, W.cargar, W.datos, W.pedidos.slice(0, -1), W.lista, 'tarea', W.todo, W.motivo, W.bajar, W.hoy],
  ambiguous: [W.de, W.para, W.sin, 'es'],
  allowed: [{ word: 'tycon', reason: 'la marca' }, { word: 'json', reason: 'inglés técnico' }],
  schemaFiles: ['scripts/config/settings.json'],
};

// ── T1 · la guía ─────────────────────────────────────────────────────────────────────────────────────────────────
test('T1 SpanishNames_Guide_HasEveryRuleWithExample — la guía trae las cinco reglas con ejemplo, su glosario es el de la lista, y el README la nombra', () => {
  const guide = fs.readFileSync(GUIDE, 'utf8');
  const sections = [
    ['(a)', /^## Qué va en inglés/m],
    ['(b)', /^## Qué sigue en castellano/m],
    ['(c)', /^## Ruta o valor/m],
    ['(d)', /^## Entre repos/m],
    ['(e)', /^## El glosario/m],
  ];
  const starts = sections.map(([id, re]) => {
    const m = re.exec(guide);
    assert.ok(m, `falta la sección ${id} (${re})`);
    return m.index;
  });
  starts.forEach((start, i) => {
    const end = i + 1 < starts.length ? starts[i + 1] : guide.length;
    const body = guide.slice(start, end);
    assert.match(body, /`[^`]+`/, `la sección ${sections[i][0]} no trae un ejemplo`);
    assert.match(body, /[Ee]jemplo/, `la sección ${sections[i][0]} no dice «ejemplo»`);
  });
  const list = JSON.parse(fs.readFileSync(WORDS, 'utf8'));
  const glossaryBody = guide.slice(starts[4]);
  for (const [es, en] of Object.entries(list.glossary)) {
    assert.ok(glossaryBody.includes(`\`${es}\``) && glossaryBody.includes(`\`${en}\``), `el glosario de la guía no trae ${es} → ${en}`);
  }
  const readme = fs.readFileSync(path.join(RAIZ, 'INDEX.md'), 'utf8');
  assert.match(readme, /^\|[^\n]*`guides\/maintaining\/english-names\.md`[^\n]*\|$/m, 'el índice (INDEX.md) no tiene la fila de la guía en «Cuándo leer cada guía»');
});

// ── T2 · la lista rota es «no pude mirar» ────────────────────────────────────────────────────────────────────────
test('T2 SpanishNames_Words_InvalidFileExits2 — ilegible, una palabra en dos listas o un glosario no inyectivo salen 2 nombrando el problema', () => {
  assert.throws(() => sn.loadWords('{ esto no es json', 'lab.json'), (e) => e instanceof sn.CouldNotLook && /no es JSON válido/.test(e.message));
  const twice = JSON.parse(JSON.stringify(LAB_WORDS));
  twice.ambiguous.push(W.copia);
  assert.throws(() => sn.loadWords(JSON.stringify(twice), 'lab.json'), (e) => e instanceof sn.CouldNotLook && e.message.includes(W.copia) && /dos listas/.test(e.message));
  const allowedToo = JSON.parse(JSON.stringify(LAB_WORDS));
  allowedToo.allowed.push({ word: W.cargar, reason: 'x' });
  assert.throws(() => sn.loadWords(JSON.stringify(allowedToo), 'lab.json'), (e) => e instanceof sn.CouldNotLook && e.message.includes(W.cargar));
  const notInjective = JSON.parse(JSON.stringify(LAB_WORDS));
  notInjective.glossary[W.bajar] = 'load';
  assert.throws(() => sn.loadWords(JSON.stringify(notInjective), 'lab.json'), (e) => e instanceof sn.CouldNotLook && /inyectivo/.test(e.message) && e.message.includes('load'));
  const noReason = JSON.parse(JSON.stringify(LAB_WORDS));
  noReason.allowed.push({ word: 'otel' });
  assert.throws(() => sn.loadWords(JSON.stringify(noReason), 'lab.json'), (e) => e instanceof sn.CouldNotLook && /reason/.test(e.message));

  // por la línea de comandos: un repo de laboratorio con la lista rota, sale 2 y lo dice
  const lab = fs.mkdtempSync(path.join(os.tmpdir(), 'sn-t2-'));
  try {
    git(lab, ['init', '-q', '-b', 'main']);
    write(lab, { 'scripts/lib/spanish-words.json': '{ rota', 'scripts/x.js': '// nada\n' });
    git(lab, ['add', '-A']);
    const r = run(['--repo', lab]);
    assert.strictEqual(r.status, 2, `salió ${r.status}: ${r.stderr}`);
    assert.match(r.stderr, /spanish-words\.json no es JSON válido/);
  } finally { fs.rmSync(lab, { recursive: true, force: true }); }

  // la lista real se carga limpia: 22 aprobadas como mínimo, 60 como máximo, y las ambiguas son la lista corta
  const real = sn.loadWords(fs.readFileSync(WORDS, 'utf8'), 'scripts/lib/spanish-words.json');
  const glossary = Object.keys(real.glossary);
  assert.ok(glossary.length >= 22 && glossary.length <= 60, `el glosario tiene ${glossary.length} entradas`);
  for (const k of ['corrida', 'buzon', 'tablero', 'constancia', 'registro', 'paquete', 'nucleo']) assert.ok(real.glossary[k], `falta ${k} en el glosario`);
  assert.strictEqual(real.glossary.constancia, 'record');
  assert.strictEqual(real.glossary.registro, 'log');
  assert.ok(real.ambiguous.size >= 20 && real.ambiguous.size <= 50, `ambiguas: ${real.ambiguous.size} (la lista corta del dev es ~35)`);
  assert.ok(real.words.has(W.hoy) && !real.ambiguous.has(W.hoy), 'hoy va en words, no en ambiguous (decisión del 2026-09-29)');
  // la propuesta nunca puede ser castellana: cada palabra inglesa del glosario pasa el propio detector
  const realDet = sn.makeDetector(real, {});
  if (realDet.dictionary) {
    const spanishLooking = Object.values(real.glossary).filter((en) => realDet.isSpanish(en).spanish);
    assert.deepStrictEqual(spanishLooking, [], `palabras inglesas del glosario que el freno tomaría por castellanas: ${spanishLooking.join(', ')} (van a allowed)`);
  }
});

// ── T3 · qué cuenta como castellano ──────────────────────────────────────────────────────────────────────────────
test('T3 SpanishNames_Detect_UnlistedWordPluralAndAmbiguous — cuenta lo no listado que no es inglés, el plural y la ambigua acompañada; no la ambigua sola', (t) => {
  const words = sn.loadWords(JSON.stringify(LAB_WORDS), 'lab.json');
  const d = sn.makeDetector(words, { dictPath: '/usr/share/dict/words' });
  if (!d.dictionary) { t.skip('NO MEDIDO: esta máquina no tiene /usr/share/dict/words (el caso sin diccionario es T4)'); return; }
  const guardarTodo = d.isSpanish(`${W.guardar}-${W.todo}`);
  assert.ok(guardarTodo.spanish, `--${W.guardar}-${W.todo} tiene que contar`);
  assert.ok(guardarTodo.words.includes(W.guardar), `${W.guardar} no está en la lista y no es inglés: cuenta por el diccionario`);
  assert.ok(d.isSpanish(W.pedidos).spanish, `${W.pedidos} (plural de una de words) tiene que contar`);
  assert.ok(!d.isSpanish('es2022').spanish, 'es2022 no cuenta: «es» es ambigua y está sola');
  assert.ok(!d.isSpanish(W.para).spanish, `--${W.para} sola no cuenta`);
  assert.ok(d.isSpanish(`${W.lista}-${W.de}-${W.tareas}`).spanish, 'lista-de-tareas cuenta');
  assert.ok(!d.isSpanish('dry-run').spanish, 'dry-run es inglés');
  assert.ok(!d.isSpanish('TYCON_NO_JSON').spanish, 'tycon y json están permitidas; no, en inglés');
  assert.ok(!d.isSpanish('id-ok').spanish, 'una sigla de menos de 3 letras no cuenta por diccionario');
  assert.ok(d.isSpanish(`${W.sin}-${W.copia}`).spanish, 'sin-copia cuenta: la ambigua va con otra castellana');
  assert.ok(d.isSpanish(`numer${'ación'}`).spanish, 'una palabra con acento cuenta');
});

test('T26 SpanishNames_Tokens_Sha256IsNotAWord @story-8.98 @ac-4 — un sha256 entero (las firmas del dueño se llaman así) no se parte en palabras', () => {
  const sha256 = '5c9d43741acc762b17188bfa883c78003e247220ecc26a1453b17ca35c02e1f5';
  assert.deepStrictEqual(sn.tokens(`.github/control-changes/${sha256}.json`), ['github', 'control', 'changes', 'json']);
  assert.deepStrictEqual(sn.tokens(`x-${'a1'.repeat(20)}`), ['x'], 'un sha1 de 40 tampoco, como antes');
  assert.ok(sn.tokens(`x-${'a1'.repeat(33)}`).length > 1, 'más de 64 no es un sha: se sigue partiendo');
});

// ── T4 · sin diccionario ─────────────────────────────────────────────────────────────────────────────────────────
test('T4 SpanishNames_Detect_NoDictionaryFallsBackAndSays — sin /usr/share/dict/words usa sólo words, y lo dice', () => {
  const words = sn.loadWords(JSON.stringify(LAB_WORDS), 'lab.json');
  const d = sn.makeDetector(words, { dictPath: path.join(os.tmpdir(), 'no-existe-este-diccionario') });
  assert.strictEqual(d.dictionary, false);
  assert.ok(!d.isSpanish(W.limpiar).spanish, 'sin diccionario, una palabra fuera de la lista no cuenta');
  assert.ok(d.isSpanish(`${W.cargar}-x`).spanish, 'las de la lista siguen contando');
  const lab = fs.mkdtempSync(path.join(os.tmpdir(), 'sn-t4-'));
  try {
    git(lab, ['init', '-q', '-b', 'main']);
    write(lab, { 'scripts/lib/spanish-words.json': LAB_WORDS, 'scripts/x.js': '// nada\n' });
    git(lab, ['add', '-A']);
    git(lab, ['commit', '-q', '-m', 'base']);
    const r = run(['--count', '--json', '--repo', lab], { TYCON_SPANISH_NAMES_DICTIONARY: path.join(os.tmpdir(), 'no-existe-este-diccionario') });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stderr, /sin diccionario/);
  } finally { fs.rmSync(lab, { recursive: true, force: true }); }
});

// ── el extractor: qué se mira de cada archivo ────────────────────────────────────────────────────────────────────
test('Extractor_KindsAndCategories — ejecutables, configuración y pruebas; de los .md, sólo las guías; nunca casos del banco; las seis categorías', () => {
  assert.strictEqual(sn.kindOf('scripts/a.js', ''), 'executable');
  assert.strictEqual(sn.kindOf('scripts/sin-extension', '#!/usr/bin/env bash\n'), 'executable');
  assert.strictEqual(sn.kindOf('.githooks/pre-commit', 'x'), 'executable');
  assert.strictEqual(sn.kindOf('scripts/tests/a.test.js', ''), 'test');
  assert.strictEqual(sn.kindOf('scripts/a.json', '{}'), 'config');
  assert.strictEqual(sn.kindOf('guides/a.md', ''), 'guide');
  assert.strictEqual(sn.kindOf('docs/a.md', ''), null);
  assert.strictEqual(sn.kindOf('packs/acme/guides/a.md', ''), null);
  assert.strictEqual(sn.kindOf('scripts/controls-bench/cases/hooks/a.json', '{}'), null);

  const opt = `--${W.sin}-${W.copia}`;
  const js = [
    `const x = process.argv.includes('${opt}');`,
    `if (process.env.TYCON_NO_${W.bajar.toUpperCase()}) {}`,
    `const y = process.env['OTHER_${W.datos.toUpperCase()}'];`,
    'switch (cmd) {',
    `  case '${W.limpiar}': break;`,
    "  case 'ok': { const z = { a: 1 }; break; }",
    '}',
    `if (cmd === '${W.cargar}') {}`,
    "switch (kind) { case 'otro': break; }",
  ].join('\n');
  const got = sn.extract('scripts/a.js', js, { schemaFiles: [] });
  const has = (category, name) => got.some((f) => f.category === category && f.name === name);
  assert.ok(has('option', opt.slice(2)), 'la opción');
  assert.ok(has('env', `TYCON_NO_${W.bajar.toUpperCase()}`), 'la variable TYCON_ leída');
  assert.ok(has('env', `OTHER_${W.datos.toUpperCase()}`), 'la variable leída con corchetes');
  assert.ok(has('subcommand', W.limpiar) && has('subcommand', 'ok') && has('subcommand', W.cargar), 'los subcomandos del despacho');
  assert.ok(!has('subcommand', 'otro'), 'un switch sobre otra cosa no es un subcomando');
  assert.strictEqual(got.find((f) => f.name === W.limpiar).line, 5);

  const sh = [
    '#!/usr/bin/env bash',
    `echo "\${SALIDA_${W.datos.toUpperCase()}:-}"`,
    `export ${W.motivo.toUpperCase()}_X=1`,
    `echo "$TYCON_${W.hoy.toUpperCase()}"`,
    'case "${1:-}" in',
    `  ${W.limpiar}|borrar) echo x ;;`,
    '  --other) echo y ;;',
    'esac',
  ].join('\n');
  const gotSh = sn.extract('scripts/a.sh', sh, { schemaFiles: [] });
  const hasSh = (category, name) => gotSh.some((f) => f.category === category && f.name === name);
  assert.ok(!hasSh('env', `SALIDA_${W.datos.toUpperCase()}`), 'una variable local de shell no es de entorno');
  assert.ok(hasSh('env', `${W.motivo.toUpperCase()}_X`), 'una exportada sí');
  assert.ok(hasSh('env', `TYCON_${W.hoy.toUpperCase()}`), 'una TYCON_ sí');
  assert.ok(hasSh('subcommand', W.limpiar) && hasSh('subcommand', 'borrar'), 'los subcomandos del case de bash');
  assert.ok(!hasSh('subcommand', '--other'),'una opción del case no es subcomando');

  const cfg = JSON.stringify({ [W.motivo]: 1, nested: [{ [W.datos]: 2 }], 'scripts/a/b.json': 3 });
  const inSchema = sn.extract('scripts/config/settings.json', cfg, { schemaFiles: ['scripts/config/settings.json'] });
  assert.deepStrictEqual(inSchema.map((f) => f.name).sort(), [W.datos, W.motivo, 'nested'].sort(), 'claves, sin las que son rutas');
  assert.deepStrictEqual(sn.extract('scripts/otra.json', cfg, { schemaFiles: ['scripts/config/settings.json'] }), [], 'fuera de schemaFiles, ninguna clave');

  assert.deepStrictEqual(sn.pathNames('scripts/publishing/synthetic/x-y.test.js'), ['scripts', 'publishing', 'synthetic', 'x-y']);
});

test('AllowedPath_IgnoredInBrakeAndCount — una excepción por ruta (AC 2) apaga el freno y el conteo en esos archivos, no en otros', () => {
  const lab = fs.mkdtempSync(path.join(os.tmpdir(), 'sn-ruta-'));
  const withPath = JSON.parse(JSON.stringify(LAB_WORDS));
  withPath.allowed.push({ path: 'scripts/vendor/**', reason: 'código de un tercero: sus nombres no son nuestros' });
  const opt = `--${W.sin}-${W.copia}`;
  try {
    git(lab, ['init', '-q', '-b', 'main']);
    write(lab, { 'scripts/lib/spanish-words.json': withPath, 'scripts/x.js': '// x\n' });
    git(lab, ['add', '-A']);
    git(lab, ['commit', '-q', '-m', 'base']);
    write(lab, { 'scripts/vendor/tool.js': `const y = process.argv.includes('${opt}');\n` });
    git(lab, ['add', '-A']);
    let r = run(['--repo', lab]);
    assert.strictEqual(r.status, 0, `bajo una ruta permitida no frena: ${r.stderr}`);
    write(lab, { 'scripts/other.js': `const y = process.argv.includes('${opt}');\n` });
    git(lab, ['add', '-A']);
    r = run(['--repo', lab]);
    assert.strictEqual(r.status, 1, 'fuera de la ruta permitida sí frena');
    assert.match(r.stderr, /scripts\/other\.js/);
    assert.doesNotMatch(r.stderr, /scripts\/vendor\/tool\.js/);
    const words = sn.loadWords(JSON.stringify(withPath), 'lab.json');
    const det = sn.makeDetector(words, {});
    const text = `const y = process.argv.includes('${opt}');\n`;
    const c = sn.countFiles([{ source: 'arnes', rel: 'scripts/vendor/tool.js', text }, { source: 'arnes', rel: 'scripts/other.js', text }], words, det);
    assert.strictEqual(c.options, 1, 'el conteo tampoco cuenta lo de la ruta permitida (cuenta el de afuera)');
    const onlyVendor = sn.countFiles([{ source: 'arnes', rel: 'scripts/vendor/tool.js', text }], words, det);
    assert.strictEqual(onlyVendor.options, 0);
  } finally { fs.rmSync(lab, { recursive: true, force: true }); }
});

// ── casos de borde: cada caso es una prueba que un freno sin ellos fallaría ────────────────────────────────────────
test('Adversarial_Detector_PluralsAcronymsAndExactEnglish — plural castellano, siglas pegadas e inglés exacto', (t) => {
  const real = sn.loadWords(fs.readFileSync(WORDS, 'utf8'), 'scripts/lib/spanish-words.json');
  const d = sn.makeDetector(real, {});
  if (!d.dictionary) { t.skip('NO MEDIDO: sin /usr/share/dict/words'); return; }
  for (const w of ['erro' + 'res', 'versio' + 'nes', 'cana' + 'les', 'tota' + 'les']) assert.ok(d.isSpanish(w).spanish, `${w}: el -es castellano no vuelve inglesa la palabra`);
  for (const w of ['errors', 'versions', 'classes', 'matches']) assert.ok(!d.isSpanish(w).spanish, `${w} es inglés`);
  for (const w of ['indices', 'loss', 'tapas']) assert.ok(!d.isSpanish(w).spanish, `${w}: inglés exacto del diccionario, aunque su singular esté en words`);
  for (const w of ['HTMLParser', 'parseJSONFile', 'baseURLPath', 'getAPIKey', 'xmlHTTPTimeout']) assert.ok(!d.isSpanish(w).spanish, `${w}: una sigla pegada a una palabra se separa`);
  assert.deepStrictEqual(sn.tokens('xmlHTTPTimeout'), ['xml', 'HTTP', 'Timeout']);
});

test('Adversarial_Extractor_DispatchEnvAndComments — despachos anidados, switch sobre propiedad, llaves en textos, variables y comentarios', () => {
  const sub = (rel, text) => sn.extract(rel, text, { schemaFiles: [] }).filter((f) => f.category === 'subcommand').map((f) => f.name);
  const nested = ['#!/usr/bin/env bash', 'case "$1" in', '  run)', '    case "$2" in', '      a) echo a ;;', '    esac ;;', `  ${W.limpiar}) echo ;;`, 'esac'].join('\n');
  assert.deepStrictEqual(sub('scripts/a.sh', nested).sort(), ['run', W.limpiar].sort(), 'un case anidado no corta el despacho, y sus alternativas no son subcomandos');
  assert.deepStrictEqual(sub('scripts/a.js', `switch (a.cmd) { case '${W.limpiar}': break; case 'run': break; }`).sort(), [W.limpiar, 'run'].sort(), 'switch sobre a.cmd');
  const braces = `switch (cmd) { case 'ok': console.log('{'); break; /* } */ case '${W.cargar}': break; }\n// abre {`;
  assert.deepStrictEqual(sub('scripts/a.js', braces).sort(), ['ok', W.cargar].sort(), 'las llaves de textos y comentarios no cuentan');
  const env = (rel, text) => sn.extract(rel, text, { schemaFiles: [] }).filter((f) => f.category === 'env').map((f) => f.name);
  const V = `OTHER_${W.datos.toUpperCase()}`;
  assert.ok(env('scripts/a.js', `const { ${V}, B: c = 1 } = process.env;`).includes(V), 'desestructuración');
  assert.ok(env('scripts/a.js', `if ('${V}' in process.env) {}`).includes(V), "'X' in process.env");
  assert.ok(env('scripts/a.js', `const x = process.env?.${V};`).includes(V), 'process.env?.X');
  assert.ok(env('scripts/a.sh', `#!/usr/bin/env bash\n${V}=1\nexport ${V}\n`).includes(V), 'export X suelto');
  const opts = (rel, text) => sn.extract(rel, text, { schemaFiles: [] }).filter((f) => f.category === 'option').map((f) => f.name);
  const opt = `${W.sin}-${W.copia}`;
  assert.deepStrictEqual(opts('scripts/a.js', `// la vieja era --${opt}\nconst x = 1; /* --${opt} */`), [], 'una opción en un comentario de JS no cuenta');
  assert.deepStrictEqual(opts('scripts/a.sh', `#!/usr/bin/env bash\n# antes existía --${opt}\necho "#no-es-comentario"\n`), [], 'ni en un comentario de shell');
  assert.deepStrictEqual(opts('scripts/a.js', `const u = "http://x"; const y = process.argv.includes('--${opt}');`), [opt], 'la de verdad sí, y una URL no abre un comentario');
  assert.deepStrictEqual(opts('scripts/a.js', `let ${W.datos} = 3;\nwhile (${W.datos}) { --${W.datos}; }`), [], 'un pre-decremento no es una opción');
  assert.deepStrictEqual(opts('scripts/a.sh', `#!/usr/bin/env bash\n((--n))\ncase "$1" in\n  --${opt}) echo ;;\nesac`), [opt], 'en bash, ((--n)) no; la etiqueta de un case sí');
});

test('Adversarial_Brake_ShebangAmbiguousAndNoDictionary — shebang sin extensión conocida, ambigua nueva en el mismo commit', (t) => {
  const lab = fs.mkdtempSync(path.join(os.tmpdir(), 'sn-5b-'));
  const opt = `--${W.cargar}-${W.datos}`;
  try {
    git(lab, ['init', '-q', '-b', 'main']);
    write(lab, { 'scripts/lib/spanish-words.json': LAB_WORDS, 'scripts/x.js': '// x\n' });
    git(lab, ['add', '-A']);
    git(lab, ['commit', '-q', '-m', 'base']);
    write(lab, { 'scripts/tool.zsh': `#!/usr/bin/env zsh\necho ${opt}\n` });
    git(lab, ['add', '-A']);
    let r = run(['--repo', lab]);
    assert.strictEqual(r.status, 1, `un ejecutable por shebang con extensión rara también se mira: ${r.stderr}`);
    git(lab, ['rm', '-q', '--cached', 'scripts/tool.zsh']);
    fs.rmSync(path.join(lab, 'scripts/tool.zsh'));
    // la segunda mitad cuenta con el diccionario: la ambigua recién agregada no vale todavía, así que la palabra se
    // juzga por él (sin diccionario, una palabra fuera de la lista pasa por inglés — el caso T4)
    const dictPath = process.env.TYCON_SPANISH_NAMES_DICTIONARY || '/usr/share/dict/words';
    if (!sn.makeDetector(sn.loadWords(JSON.stringify(LAB_WORDS), 'lab.json'), { dictPath }).dictionary) {
      t.skip(`NO MEDIDO la ambigua nueva: esta máquina no tiene ${dictPath} (el shebang sí se midió)`); return;
    }
    const g = W.guardar;
    const amb = JSON.parse(JSON.stringify(LAB_WORDS));
    amb.ambiguous.push(g);
    write(lab, { 'scripts/lib/spanish-words.json': amb, 'scripts/new.js': `const y = process.argv.includes('--${g}-all');\n` });
    git(lab, ['add', '-A']);
    r = run(['--repo', lab]);
    assert.strictEqual(r.status, 1, `una ambigua nueva no vale en el mismo commit que la usa: ${r.stderr}`);
  } finally { fs.rmSync(lab, { recursive: true, force: true }); }
});

test('Proposal_FromGlossary — la propuesta en inglés sólo cuando el glosario tiene todas las palabras', () => {
  const words = sn.loadWords(JSON.stringify(LAB_WORDS), 'lab.json');
  const d = sn.makeDetector(words, { dictPath: '/usr/share/dict/words' });
  assert.strictEqual(sn.propose(`${W.sin}-${W.copia}`, d, words), 'without-copy');
  assert.strictEqual(sn.propose(`TYCON_${W.cargar.toUpperCase()}_${W.datos.toUpperCase()}`, d, words), 'TYCON_LOAD_DATA');
  assert.strictEqual(sn.propose(`${W.motivo}-x`, d, words), null, 'motivo no está en el glosario');
});

test('Ceiling_RaisedOnlyWithNewWords — el techo en castellano sube sólo en el commit que suma palabras a words (AC 12)', () => {
  const lab = fs.mkdtempSync(path.join(os.tmpdir(), 'sn-techo-'));
  const ceiling = { nucleo: { files: 1, folders: 1, options: 1, subcommands: 0, values: 0, env: 0, keys: 0, total: 3 } };
  try {
    git(lab, ['init', '-q', '-b', 'main']);
    write(lab, { 'scripts/lib/spanish-words.json': LAB_WORDS, 'scripts/publishing/spanish-names-ceiling.json': ceiling, 'scripts/x.js': '// x\n' });
    git(lab, ['add', '-A']);
    git(lab, ['commit', '-q', '-m', 'base']);
    const up = JSON.parse(JSON.stringify(ceiling));
    up.nucleo.options = 2;
    write(lab, { 'scripts/publishing/spanish-names-ceiling.json': up });
    git(lab, ['add', '-A']);
    let r = run(['--repo', lab]);
    assert.strictEqual(r.status, 1, `sin palabras nuevas tiene que frenar: ${r.stderr}`);
    assert.match(r.stderr, /spanish-names-ceiling\.json.*nucleo\.options sube de 1 a 2/);
    const more = JSON.parse(JSON.stringify(LAB_WORDS));
    more.words.push('carpe' + 'ta');
    write(lab, { 'scripts/lib/spanish-words.json': more });
    git(lab, ['add', '-A']);
    r = run(['--repo', lab]);
    assert.strictEqual(r.status, 0, `con una palabra nueva en words el techo puede subir: ${r.stderr}`);
    const gone = JSON.parse(JSON.stringify(ceiling));
    delete gone.nucleo.total;
    write(lab, { 'scripts/publishing/spanish-names-ceiling.json': gone, 'scripts/lib/spanish-words.json': LAB_WORDS });
    git(lab, ['add', '-A']);
    r = run(['--repo', lab]);
    assert.strictEqual(r.status, 1, 'una cifra que desaparece también es subir');
    // y en el pedido (--range), con la suba ya guardada
    write(lab, { 'scripts/publishing/spanish-names-ceiling.json': up });
    git(lab, ['add', '-A']);
    git(lab, ['commit', '-q', '-m', 'sube el techo sin palabras']);
    r = run(['--repo', lab, '--range', 'HEAD~1...HEAD']);
    assert.strictEqual(r.status, 1, `por --range también: ${r.stderr}`);
    assert.match(r.stderr, /spanish-names-ceiling\.json.*nucleo\.options sube de 1 a 2/);
  } finally { fs.rmSync(lab, { recursive: true, force: true }); }
});

// ── una clave vieja y lo que se escribe igual pero no es la clave ─────────────────
// Una clave vieja cuenta como clave JSON o en prosa; no cuenta en otro .json, en una línea de un esquema ajeno DECLARADO
// (FOREIGN_SCHEMAS: una entrada de suites.json, la tabla de reemplazos), como «x» privado (la tabla privada) ni, en
// prosa, cuando es el id de una transformación. Las claves de los esquemas ajenos salen de la lista del script.
test('D1 StaleKeys_OtherSchemaPrivateAndTransformationIds — positivos y negativos de cada regla', () => {
  const q = (k) => `"${k}"`;
  const lab = (old, nu) => ({ kind: 'key', old, new: nu, where: 'scripts/lab/lab.json' });
  const [m, d] = sn.keyMatchers([lab(W.motivo, 'reason'), lab(W.datos, 'data')], { ids: [W.datos] });
  // positivos
  assert.ok(m.test(`{ ${q(W.motivo)}: "x", "glob": "y" }`, 'scripts/x.js'), 'la clave vieja con hermanas de su mismo esquema');
  assert.ok(m.test(`  ${q(W.motivo)}: "x"`, 'scripts/lab/lab.json'), 'en su propio .json');
  assert.ok(m.test(`un «${W.motivo}» de la lista`, 'guides/x.md'), 'en prosa');
  assert.ok(d.test(`  ${q(W.datos)}: 1`, 'scripts/x.js'), 'la que también es un id cuenta en su forma JSON');
  // negativos
  assert.ok(!m.test(`  ${q(W.motivo)}: "x"`, 'scripts/tests/fixtures/otro.json'), 'una clave de otro .json');
  assert.ok(!m.test(`un «${W.motivo}» privado`, 'guides/x.md'), 'la de la tabla privada');
  assert.ok(!m.test(`los \`${W.motivo}\` PRIVADOS`, 'guides/x.md'), 'la de la tabla privada, en mayúsculas');
  assert.ok(!d.test(`la transformación \`${W.datos}\``, 'guides/x.md'), 'en prosa, el id de una transformación');
  // cada esquema ajeno declarado: con su clave propia en la línea, su clave no cuenta; sin ella, sí
  assert.ok(sn.FOREIGN_SCHEMAS.length >= 2, 'los dos esquemas ajenos de hoy: suites.json y la tabla de reemplazos');
  for (const s of sn.FOREIGN_SCHEMAS) {
    for (const key of s.keys) {
      const [f] = sn.keyMatchers([lab(key, 'nuevo')]);
      assert.ok(!f.test(`{ ${q(key)}: "x", ${q(s.marker)}: [] }`, 'scripts/x.js'), `${s.what}: «${key}» con «${s.marker}» en la línea es suya`);
      assert.ok(f.test(`{ ${q(key)}: "x", "glob": [] }`, 'scripts/x.js'), `${s.what}: «${key}» sin «${s.marker}» cuenta`);
    }
  }
  // un esquema ajeno no exime una clave que no es suya, aunque su clave propia esté en la línea
  assert.ok(m.test(`{ ${q(W.motivo)}: "x", ${q(sn.FOREIGN_SCHEMAS[0].marker)}: [] }`, 'scripts/x.js'));
});

// ── T19 · el repo único: el arnés y agent-skills en la MISMA raíz ───────────────────────────────────
// La copia de un solo repo corre el pre-commit de agent-skills con el arnés en su propia raíz. En modo público el freno
// del lado agent-skills tiene que leer la lista de palabras del índice de ese mismo repo; no la busca en el árbol
// del «otro» repo, que en modo público no arma (frenaría todo commit con «no pude mirar»).
test('SingleRepo_SkillsSourceReadsHarnessFromSameRoot — en el repo único, el lado agent-skills lee la lista del arnés en la misma raíz', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sn-single-'));
  try {
    for (const rel of ['scripts/publishing', 'scripts/lib']) fs.cpSync(path.join(RAIZ, rel), path.join(dir, rel), { recursive: true });
    // como en la copia: sin lo privado de la publicación
    for (const rel of ['scripts/publishing/denylist.json', 'scripts/publishing/replacements.json']) fs.rmSync(path.join(dir, rel), { force: true });
    write(dir, { 'scripts/lib/spanish-words.json': LAB_WORDS, 'skills/lab-x/SKILL.md': '# Lab\n' });
    git(dir, ['init', '-q', '-b', 'main']); git(dir, ['add', '-A']); git(dir, ['commit', '-q', '-m', 'base']);
    const env = { TYCON_GUIDES_DIR: dir, TYCON_SKILLS_DIR: dir };
    write(dir, { 'skills/lab-x/run.sh': '#!/usr/bin/env bash\necho ok\n' }); git(dir, ['add', '-A']);
    const limpio = run(['--repo', dir, '--source', 'agent-skills'], env, dir);
    assert.equal(limpio.status, 0, `un ejecutable en inglés pasa: ${limpio.stderr}${limpio.stdout}`);
    write(dir, { [`skills/lab-x/${W.cargar}-${W.datos}.sh`]: '#!/usr/bin/env bash\necho ok\n' }); git(dir, ['add', '-A']);
    const nuevo = run(['--repo', dir, '--source', 'agent-skills'], env, dir);
    assert.equal(nuevo.status, 1, `un nombre en castellano frena: ${nuevo.stderr}${nuevo.stdout}`);
    assert.doesNotMatch(nuevo.stderr + nuevo.stdout, /no pude mirar/, 'frena por el nombre, no por no poder mirar');
    assert.match(nuevo.stderr + nuevo.stdout, new RegExp(`${W.cargar}-${W.datos}\\.sh`), 'nombra el archivo');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ── el repo unido del equipo: cada parte mira lo de su fuente lógica, sin leer «el otro repo» ──────────
// El arnés y agent-skills son un repo y su pre-commit corre el freno dos veces sobre la misma raíz. Con el perfil del
// equipo (no es la copia pública) cada corrida arma las dos fuentes partiendo el mismo árbol por ruta.
// 🔴 rojo verificado: sin «el otro repo» a mano la corrida del arnés sale 0 con «no encontré agent-skills»,
//    sin haber mirado nada, aunque las skills están en el propio repo.
test('Unified_TeamRepo_SourceByPath — en el repo unido cada parte frena lo suyo, y no busca el otro repo', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sn-unified-'));
  try {
    write(dir, {
      'perfil-equipo.json': '{}\n',
      'scripts/publishing/allowlist.json': {
        packages: { core: {
          arnes: { in: ['scripts/**'], out: [{ glob: 'perfil-equipo.json', reason: 'prueba: del equipo' }] },
          'agent-skills': { in: ['agents/*.md', 'skills/tycon-*/**'], out: [] },
        } },
        suitesOutside: [], casesOutside: [], empty: {}, synthetic: [],
      },
      'scripts/publishing/replacements.json': { pares: [], afuera: [] },
      'scripts/publishing/denylist.json': { terminos: [], permitidos: [] },
      'scripts/lib/spanish-words.json': LAB_WORDS,
      'scripts/tool.js': '// nada\n',
      'agents/lab-reviewer.md': '---\nname: lab-reviewer\ndescription: de laboratorio\n---\n\nRevisa.\n',
      'skills/tycon-pipeline/SKILL.md': '# Pipeline\n',
      'skills/tycon-x/SKILL.md': '# Lab\n',
    });
    git(dir, ['init', '-q', '-b', 'main']); git(dir, ['add', '-A']); git(dir, ['commit', '-q', '-m', 'la unión']);
    const nowhere = fs.mkdtempSync(path.join(os.tmpdir(), 'sn-nowhere-'));
    const part = (source) => {
      const r = run(['--repo', dir, '--source', source], { TYCON_GUIDES_DIR: nowhere, TYCON_SKILLS_DIR: nowhere }, dir);
      return { status: r.status, out: `${r.stdout}${r.stderr}` };
    };
    const opt = `--${W.sin}-${W.copia}`;

    // un ejecutable del arnés con una opción en castellano: lo frena la parte del arnés; la de skills no lo mira
    write(dir, { 'scripts/english-tool.js': `const y = process.argv.includes('${opt}');\n` }); git(dir, ['add', '-A']);
    let h = part('arnes'); let s = part('agent-skills');
    assert.equal(h.status, 1, `la parte del arnés frena: ${h.out}`);
    assert.match(h.out, /scripts\/english-tool\.js/);
    assert.doesNotMatch(h.out, /no encontré/, 'no busca el otro repo: las skills están en este');
    assert.equal(s.status, 0, `la parte de skills no mira lo del arnés: ${s.out}`);
    assert.doesNotMatch(s.out, /no encontré/);
    git(dir, ['reset', '-q', '--hard']); git(dir, ['clean', '-qfd']);

    // un ejecutable de skills/ con nombre en castellano: lo frena la parte de skills; la del arnés no lo mira
    write(dir, { [`skills/tycon-x/${W.cargar}-${W.datos}.sh`]: '#!/usr/bin/env bash\necho ok\n' }); git(dir, ['add', '-A']);
    h = part('arnes'); s = part('agent-skills');
    assert.equal(s.status, 1, `la parte de skills frena: ${s.out}`);
    assert.match(s.out, new RegExp(`${W.cargar}-${W.datos}\\.sh`));
    assert.equal(h.status, 0, `la parte del arnés no mira lo de skills: ${h.out}`);
    git(dir, ['reset', '-q', '--hard']); git(dir, ['clean', '-qfd']);

    // limpio en las dos mitades: pasan las dos
    write(dir, { 'scripts/other-tool.js': 'const y = 4;\n', 'skills/tycon-x/run.sh': '#!/usr/bin/env bash\necho ok\n' }); git(dir, ['add', '-A']);
    h = part('arnes'); s = part('agent-skills');
    assert.equal(h.status, 0, h.out);
    assert.equal(s.status, 0, s.out);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ── T25 · el repo unido ─────────────────────────────────────────────────────────
// Un repo unido de laboratorio: el arnés del equipo (perfil, lista blanca, lista de palabras) con agent-skills adentro.
const UNIFIED_LIST = {
  packages: { core: {
    arnes: { in: ['scripts/**', 'guides/**'], out: [{ glob: 'perfil-equipo.json', reason: 'prueba: del equipo' }] },
    'agent-skills': { in: ['agents/*.md', 'skills/tycon-*/**'], out: [] },
  } },
  suitesOutside: [], casesOutside: [], empty: {}, synthetic: [],
};
const HARNESS_HALF = {
  'perfil-equipo.json': '{}\n',
  'scripts/publishing/allowlist.json': UNIFIED_LIST,
  'scripts/publishing/replacements.json': { pares: [], afuera: [] },
  'scripts/publishing/denylist.json': { terminos: [], permitidos: [] },
  'scripts/lib/spanish-words.json': LAB_WORDS,
  'scripts/tool.js': '// nada\n',
};
const SKILLS_HALF = {
  'agents/lab-reviewer.md': '---\nname: lab-reviewer\ndescription: de laboratorio\n---\n\nRevisa.\n',
  'skills/tycon-pipeline/SKILL.md': '# Pipeline\n',
  'skills/tycon-x/SKILL.md': '# Lab\n',
};
const OLD_ENV = `TYCON_${W.hoy.toUpperCase()}`;   // una variable en castellano que agent-skills trae «desde siempre»
/** Un repo de laboratorio con esos archivos, en un commit. */
function labRepo(dir, files, msg) {
  fs.mkdirSync(dir, { recursive: true });
  git(dir, ['init', '-q', '-b', 'main']);
  write(dir, files);
  git(dir, ['add', '-A']); git(dir, ['commit', '-q', '-m', msg]);
  return git(dir, ['rev-parse', 'HEAD']);
}
/** La unión hecha como la de verdad: el arnés y agent-skills, cada uno con su historia, juntados por un merge en una rama. */
function unionMergeLab({ inTheMerge = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sn-union-'));
  const harness = path.join(dir, 'harness');
  const skills = path.join(dir, 'skills-repo');
  const main = labRepo(harness, HARNESS_HALF, 'el main del arnés, antes de la unión');
  const side = labRepo(skills, { ...SKILLS_HALF, 'skills/tycon-x/aliases.js': `module.exports = process.env.${OLD_ENV};\n` }, 'agent-skills, con su variable de siempre');
  git(harness, ['checkout', '-q', '-b', 'union']);
  git(harness, ['fetch', '-q', skills, 'HEAD']);
  git(harness, ['merge', '-q', '--no-commit', '--allow-unrelated-histories', 'FETCH_HEAD']);
  if (inTheMerge) { write(harness, inTheMerge); git(harness, ['add', '-A']); }
  git(harness, ['commit', '-q', '-m', 'la unión: las dos historias en un merge']);
  const nowhere = fs.mkdtempSync(path.join(dir, 'nowhere-'));
  const part = (source, range) => {
    const r = run(['--repo', harness, '--source', source, ...(range ? ['--range', range] : [])], { TYCON_GUIDES_DIR: nowhere, TYCON_SKILLS_DIR: nowhere }, harness);
    return { status: r.status, out: `${r.stdout}${r.stderr}` };
  };
  return { dir, harness, skills, main, side, union: git(harness, ['rev-parse', 'HEAD']), part };
}

// 🔴 rojo verificado: el rango del pull request del corte (desde el main de antes de la unión) sale 1 con las
//    dos fuentes, por variables de agent-skills que su techo ya contaba: para el freno, toda la mitad de skills/
//    «empieza a salir» porque la base del rango no la trae.
test('Unified_RangeCrossingTheUnion_EachHalfAgainstItsOwnHistory — T25: el rango del pull request que trae la unión pasa, y lo nuevo de después frena', () => {
  const l = unionMergeLab();
  try {
    for (const range of [`${l.main}...HEAD`, `${l.union}^1...${l.union}`, `${l.union}^2...${l.union}`]) {
      for (const source of ['arnes', 'agent-skills']) {
        const r = l.part(source, range);
        assert.equal(r.status, 0, `${source} sobre ${range}: un nombre que esa mitad ya traía en su historia no es nuevo — ${r.out}`);
        assert.doesNotMatch(r.out, /no encontré/, 'sin buscar «el otro repo»');
      }
    }
    // usar después de la unión un nombre que ya existía (en cualquiera de las dos mitades) sigue pasando; uno nuevo frena,
    // por su parte y sólo su archivo
    write(l.harness, {
      'scripts/reuses.js': `module.exports = process.env.${OLD_ENV};\n`,
      [`skills/tycon-x/${W.cargar}-${W.datos}.sh`]: '#!/usr/bin/env bash\necho ok\n',
    });
    git(l.harness, ['add', '-A']); git(l.harness, ['commit', '-q', '-m', 'después de la unión']);
    const h = l.part('arnes', `${l.main}...HEAD`);
    const s = l.part('agent-skills', `${l.main}...HEAD`);
    assert.equal(h.status, 0, `reusar la variable que agent-skills ya traía no es un nombre nuevo: ${h.out}`);
    assert.equal(s.status, 1, s.out);
    assert.match(s.out, new RegExp(`${W.cargar}-${W.datos}\\.sh`));
    assert.doesNotMatch(s.out, new RegExp(OLD_ENV), 'la variable de siempre no se nombra');
  } finally { fs.rmSync(l.dir, { recursive: true, force: true }); }
});

test('Unified_RangeCrossingTheUnion_ChangedInTheMergeItself_Blocks — lo que el commit de la unión cambia sobre su historia se mira', () => {
  const added = `TYCON_${W.motivo.toUpperCase()}`;
  const l = unionMergeLab({ inTheMerge: { 'skills/tycon-x/aliases.js': `module.exports = process.env.${OLD_ENV} || process.env.${added};\n` } });
  try {
    for (const range of [`${l.main}...HEAD`, `${l.union}^1...${l.union}`, `${l.union}^2...${l.union}`]) {
      const s = l.part('agent-skills', range);
      assert.equal(s.status, 1, `${range}: ${s.out}`);
      assert.match(s.out, new RegExp(`aliases\\.js:1 .*${added}`));
      assert.doesNotMatch(s.out, new RegExp(`${OLD_ENV}\\b`), 'la que ya estaba en esa historia no se nombra');
    }
  } finally { fs.rmSync(l.dir, { recursive: true, force: true }); }
});

test('Unified_RangeCrossingTheUnion_HalfWithoutHistory_IsAllNew — sin la historia (la mitad agregada por un commit común) se mira entera', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sn-nohist-'));
  try {
    const main = labRepo(dir, HARNESS_HALF, 'el main del arnés');
    write(dir, { ...SKILLS_HALF, 'skills/tycon-x/aliases.js': `module.exports = process.env.${OLD_ENV};\n` });
    git(dir, ['add', '-A']); git(dir, ['commit', '-q', '-m', 'agent-skills copiado adentro, sin su historia']);
    const r = run(['--repo', dir, '--source', 'agent-skills', '--range', `${main}...HEAD`], { TYCON_GUIDES_DIR: dir, TYCON_SKILLS_DIR: dir }, dir);
    assert.equal(r.status, 1, `sin de dónde comparar, la mitad es nueva y se mira: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, new RegExp(OLD_ENV));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// Lo mismo que en new-names.js (la función es la misma): el lado de skills de la unión (rama aparte) y el main de
// agent-skills mezclado después no se contienen. Una variable en castellano que el main ya pasó a inglés sigue «estando»
// en el lado viejo, y volver a meterla pasa la red del rango.
// 🔴 rojo verificado: la parte de skills sale 0 sobre el rango del pull request.
test('Unified_RangeCrossingTheUnion_TwoSidesNotContained_ComparedWithTheLatest — lo que la última punta pasó a inglés no vuelve por la red', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sn-twosides-'));
  try {
    const harness = path.join(dir, 'harness');
    const skills = path.join(dir, 'skills-repo');
    const main = labRepo(harness, HARNESS_HALF, 'el main del arnés');
    labRepo(skills, { ...SKILLS_HALF, 'skills/tycon-x/aliases.js': `module.exports = process.env.${OLD_ENV};\n` }, 'A0: agent-skills, con su variable');
    git(skills, ['checkout', '-q', '-b', 'side']);
    write(skills, { 'skills/tycon-x/side.js': 'module.exports = 1;\n' }); git(skills, ['add', '-A']); git(skills, ['commit', '-q', '-m', 'S1: el lado de la unión']);
    git(harness, ['checkout', '-q', '-b', 'union']);
    git(harness, ['fetch', '-q', skills, 'side']);
    git(harness, ['merge', '-q', '--no-edit', '--allow-unrelated-histories', 'FETCH_HEAD']);
    git(skills, ['checkout', '-q', 'main']);
    write(skills, { 'skills/tycon-x/aliases.js': 'module.exports = process.env.TYCON_TODAY;\n' }); git(skills, ['add', '-A']); git(skills, ['commit', '-q', '-m', 'A1: la variable, en inglés']);
    git(harness, ['fetch', '-q', skills, 'main']);
    git(harness, ['merge', '-q', '--no-edit', 'FETCH_HEAD']);
    const nowhere = fs.mkdtempSync(path.join(dir, 'nowhere-'));
    const part = (source) => {
      const r = run(['--repo', harness, '--source', source, '--range', `${main}...HEAD`], { TYCON_GUIDES_DIR: nowhere, TYCON_SKILLS_DIR: nowhere }, harness);
      return { status: r.status, out: `${r.stdout}${r.stderr}` };
    };
    // el espejo: hasta acá, nada nuevo en ninguna mitad (lo del lado viejo y lo de la última punta, de su historia)
    for (const source of ['arnes', 'agent-skills']) assert.equal(part(source).status, 0, `${source}: ${part(source).out}`);
    // vuelve la variable en castellano que la última punta había sacado
    write(harness, { 'skills/tycon-x/aliases.js': `module.exports = process.env.TYCON_TODAY || process.env.${OLD_ENV};\n` });
    git(harness, ['add', '-A']); git(harness, ['commit', '-q', '-m', 'vuelve la variable en castellano']);
    const s = part('agent-skills');
    assert.equal(s.status, 1, s.out);
    assert.match(s.out, new RegExp(`aliases\\.js:1 .*${OLD_ENV}`));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// El doble aviso: en el repo unido las dos partes ven cambiar las DOS mitades en el mismo commit.
// 🔴 rojo verificado: un commit con un ejecutable nuevo en cada mitad sale 1 por las dos partes, y cada una
//    nombra también el archivo de la otra: el mismo hallazgo dos veces, y doble en el registro.
test('Unified_BothHalvesInOneCommit_EachFindingOnce — el doble aviso: cada hallazgo lo reporta una sola parte', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sn-double-'));
  try {
    labRepo(dir, { ...HARNESS_HALF, ...SKILLS_HALF }, 'el repo unido');
    const env = { TYCON_GUIDES_DIR: dir, TYCON_SKILLS_DIR: dir };
    const part = (source) => { const r = run(['--repo', dir, '--source', source], env, dir); return { status: r.status, out: `${r.stdout}${r.stderr}` }; };
    const inHarness = `${W.bajar}-${W.datos}`;
    const inSkills = `${W.cargar}-${W.datos}`;
    write(dir, { [`scripts/${inHarness}.sh`]: '#!/usr/bin/env bash\necho ok\n', [`skills/tycon-x/${inSkills}.sh`]: '#!/usr/bin/env bash\necho ok\n' });
    git(dir, ['add', '-A']);
    const h = part('arnes'); const s = part('agent-skills');
    assert.equal(h.status, 1, h.out);
    assert.match(h.out, new RegExp(`scripts/${inHarness}\\.sh`));
    assert.doesNotMatch(h.out, new RegExp(inSkills), 'el archivo nuevo de skills/ lo reporta la parte de skills');
    assert.match(h.out, /\(1 hallazgo/);
    assert.equal(s.status, 1, s.out);
    assert.match(s.out, new RegExp(`skills/tycon-x/${inSkills}\\.sh`));
    assert.doesNotMatch(s.out, new RegExp(inHarness), 'el archivo nuevo del arnés lo reporta la parte del arnés');
    assert.match(s.out, /\(1 hallazgo/);
    git(dir, ['reset', '-q', '--hard']); git(dir, ['clean', '-qfd']);

    // lo que el commit NO toca y empieza a salir porque cambia la lista blanca lo reporta la parte del arnés, una vez
    write(dir, { [`skills/other-x/${inSkills}.sh`]: '#!/usr/bin/env bash\necho ok\n' });
    git(dir, ['add', '-A']); git(dir, ['commit', '-q', '-m', 'una skill que la lista blanca no publica']);
    const list = JSON.parse(JSON.stringify(UNIFIED_LIST));
    list.packages.core['agent-skills'].in.push('skills/other-x/**');
    write(dir, { 'scripts/publishing/allowlist.json': list, 'skills/tycon-x/run.sh': '#!/usr/bin/env bash\necho ok\n' });
    git(dir, ['add', '-A']);
    const h2 = part('arnes'); const s2 = part('agent-skills');
    assert.equal(h2.status, 1, h2.out);
    assert.match(h2.out, new RegExp(`agent-skills: skills/other-x/${inSkills}\\.sh`));
    assert.equal(s2.status, 0, `lo que reclasifica la lista ya lo reportó la parte del arnés: ${s2.out}`);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// Un ejecutable con nombre en castellano que EMPIEZA A SALIR porque cambia la lista blanca, y que el mismo commit
// además modifica. El reparto del doble aviso se lo deja a la parte de su fuente (lo tocó), y ésa lo ve como
// «modificado»: no juzga su ruta. Ninguna de las dos corridas lo frena.
// 🔴 rojo verificado: las dos partes salen 0, con lo stageado y con el rango del pull request.
test('Unified_StartsShippingAndModified_PathJudged — lo que empieza a salir se juzga por su ruta aunque el mismo commit lo modifique', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sn-starts-'));
  try {
    labRepo(dir, { ...HARNESS_HALF, ...SKILLS_HALF }, 'el repo unido');
    const env = { TYCON_GUIDES_DIR: dir, TYCON_SKILLS_DIR: dir };
    const part = (source, range) => { const r = run(['--repo', dir, '--source', source, ...(range ? ['--range', range] : [])], env, dir); return { status: r.status, out: `${r.stdout}${r.stderr}` }; };
    const name = `${W.cargar}-${W.datos}`;
    const inSkills = `skills/other-x/${name}.sh`;
    const inHarness = `tools/${W.bajar}-${W.datos}.sh`;
    // dos ejecutables que la lista blanca no publica, uno en cada mitad
    write(dir, { [inSkills]: '#!/usr/bin/env bash\necho ok\n', [inHarness]: '#!/usr/bin/env bash\necho ok\n' });
    git(dir, ['add', '-A']); git(dir, ['commit', '-q', '-m', 'dos ejecutables que no salen']);
    const base = git(dir, ['rev-parse', 'HEAD']);
    // la lista los empieza a publicar Y el mismo commit los modifica
    const list = JSON.parse(JSON.stringify(UNIFIED_LIST));
    list.packages.core['agent-skills'].in.push('skills/other-x/**');
    list.packages.core.arnes.in.push('tools/**');
    write(dir, { 'scripts/publishing/allowlist.json': list, [inSkills]: '#!/usr/bin/env bash\necho ok\necho otra\n', [inHarness]: '#!/usr/bin/env bash\necho ok\necho otra\n' });
    git(dir, ['add', '-A']);
    const check = (label, h, s) => {
      assert.equal(s.status, 1, `${label}, agent-skills: ${s.out}`);
      assert.match(s.out, new RegExp(`${inSkills.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}.*\\[ruta\\]`), `${label}: la ruta de skills/ se juzga`);
      assert.equal(h.status, 1, `${label}, arnes: ${h.out}`);
      assert.match(h.out, new RegExp(`${inHarness.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}.*\\[ruta\\]`), `${label}: la ruta del arnés se juzga`);
      assert.doesNotMatch(h.out, new RegExp(name), `${label}: cada hallazgo, de su parte (sin doble aviso)`);
    };
    check('lo stageado', part('arnes'), part('agent-skills'));
    git(dir, ['commit', '-q', '-m', 'la lista los publica y los dos cambian']);
    check('el rango del pull request', part('arnes', `${base}...HEAD`), part('agent-skills', `${base}...HEAD`));

    // el espejo: un ejecutable que YA salía con ese nombre y sólo se modifica no frena (su ruta no es nueva)
    write(dir, { [inSkills]: '#!/usr/bin/env bash\necho ok\necho otra\necho una mas\n', [inHarness]: '#!/usr/bin/env bash\necho ok\necho otra\necho una mas\n' });
    git(dir, ['add', '-A']);
    const h = part('arnes'); const s = part('agent-skills');
    assert.equal(h.status, 0, h.out);
    assert.equal(s.status, 0, s.out);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// `--count` no busca «el otro repo» en el repo unido: si lo buscara, sin él no contaría, y con él a mano (un clon viejo de
// la máquina) recorrería el repo unido entero como si fuera el arnés.
test('Unified_Count_SourceByPath_NoOtherRepo — T25: en el repo unido la cuenta parte el árbol por ruta', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sn-modes-'));
  const dir = path.join(tmp, 'unified');
  try {
    const opt = `--${W.sin}-${W.copia}`;
    const harnessHalf = {
      ...HARNESS_HALF,
      'scripts/tools/moved-tool.js': 'module.exports = 1;\n',
      'scripts/tool.js': `const y = process.argv.includes('${opt}');\n`,
    };
    const skillsHalf = {
      ...SKILLS_HALF,
      'skills/tycon-x/tools/moved-helper.js': 'module.exports = 2;\n',
      [`skills/tycon-x/${W.cargar}-${W.datos}.sh`]: '#!/usr/bin/env bash\necho ok\n',
    };
    labRepo(dir, { ...harnessHalf, ...skillsHalf }, 'el repo unido');
    const nowhere = path.join(tmp, 'nowhere');
    fs.mkdirSync(nowhere);
    const env = { TYCON_GUIDES_DIR: nowhere, TYCON_SKILLS_DIR: nowhere };

    // --count: las dos mitades del mismo árbol, cada una con las reglas de su fuente — la misma cuenta que dan los
    // mismos archivos en dos repos
    const c = run(['--count', '--json', '--repo', dir], env, dir);
    assert.equal(c.status, 0, `--count no busca el otro repo: ${c.stderr}`);
    const core = JSON.parse(c.stdout).packages.core;
    assert.ok(core.files >= 1 && core.options === 1, `cuenta el ejecutable de skills/ y la opción del arnés: ${c.stdout}`);
    const two = { harness: path.join(tmp, 'two-harness'), skills: path.join(tmp, 'two-skills') };
    labRepo(two.harness, harnessHalf, 'el arnés solo');
    labRepo(two.skills, skillsHalf, 'agent-skills solo');
    const c2 = run(['--count', '--json', '--repo', two.harness], { TYCON_GUIDES_DIR: two.harness, TYCON_SKILLS_DIR: two.skills }, two.harness);
    assert.equal(c2.status, 0, c2.stderr);
    assert.deepStrictEqual(JSON.parse(c.stdout).packages, JSON.parse(c2.stdout).packages, 'la misma cuenta que con dos repos');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

// La unión DE VERDAD (los commits anotados en scripts/tests/fixtures/union-commits.json). En un clon que no los trae
// (la copia pública, un clon recortado) o que no es el del equipo, sale NO MEDIDA.
// 🔴 Sólo que el archivo FALTE es «no medido»: un `catch` general convertiría un union-commits.json roto en
// NO MEDIDO, y las pruebas de la unión se saltearían calladas. Roto, las dos fallan diciéndolo.
const UNION_FILE = path.join(RAIZ, 'scripts', 'tests', 'fixtures', 'union-commits.json');
let UNION_BROKEN = null;
const UNION = (() => {
  let text;
  try {
    text = fs.readFileSync(UNION_FILE, 'utf8');
  } catch (e) {
    if (e && e.code === 'ENOENT') return null;
    UNION_BROKEN = `no pude leer ${path.relative(RAIZ, UNION_FILE)}: ${e.message}`;
    return null;
  }
  let u;
  try { u = JSON.parse(text); } catch (e) { UNION_BROKEN = `${path.relative(RAIZ, UNION_FILE)} no es JSON: ${e.message}`; return null; }
  const has = (sha) => typeof sha === 'string' && spawnSync('git', ['-C', RAIZ, 'cat-file', '-e', `${sha}^{commit}`], { env: cleanEnv() }).status === 0;
  const all = [u.union, u.harness_side, u.skills_side, u.harness_resolved, u.skills_resolved, u.tips && u.tips.harness_main, u.tips && u.tips.skills_main];
  return ['team-profile.json', 'perfil-equipo.json'].some((f) => fs.existsSync(path.join(RAIZ, f))) && all.every(has) ? u : null;
})();
const NO_UNION = UNION || UNION_BROKEN ? false : 'NO MEDIDO: no es el clon del equipo o no trae los commits de la unión';
const unionOrFail = () => { if (UNION_BROKEN) assert.fail(`los commits de la unión: ${UNION_BROKEN} — un archivo roto no es «no medido»`); return UNION; };

test('Unified_RealUnionRange_PassesBothSources — T25: el rango del commit de la unión de verdad pasa con las dos fuentes', { skip: NO_UNION }, () => {
  const UNION = unionOrFail();
  const nowhere = fs.mkdtempSync(path.join(os.tmpdir(), 'sn-nowhere-'));
  try {
    // 🔴 La salida 0 también la dan «quiet» y «not-measured»: cada rango y cada fuente tiene su resultado ESPERADO
    // (el porqué de cada «quiet», en la T25 de new-names.test.js). «quiet»
    // no escribe nada; «not-measured» avisa: por eso «quiet» se exige con la salida vacía, no sólo sin --json.
    const expected = [
      [`${UNION.harness_resolved}...${UNION.union}`, { arnes: 'quiet', 'agent-skills': 'quiet' }],
      [`${UNION.skills_resolved}...${UNION.union}`, { arnes: 'quiet', 'agent-skills': 'quiet' }],
      [`${UNION.tips.harness_main}...${UNION.union}`, { arnes: 'clean', 'agent-skills': 'quiet' }],   // el rango del pull request de la unión
      [`${UNION.tips.skills_main}...${UNION.union}`, { arnes: 'quiet', 'agent-skills': 'clean' }],
    ];
    for (const [range, bySource] of expected) {
      for (const source of ['arnes', 'agent-skills']) {
        const r = run(['--repo', RAIZ, '--source', source, '--range', range, '--json'], { TYCON_GUIDES_DIR: nowhere, TYCON_SKILLS_DIR: nowhere });
        assert.equal(r.status, 0, `${source} sobre ${range.slice(0, 12)}…: salió ${r.status}\n${r.stdout}${r.stderr}`);
        assert.doesNotMatch(r.stderr, /no encontré/, 'sin buscar «el otro repo»');
        let j;
        if (!`${r.stdout}${r.stderr}`.trim()) j = { outcome: 'quiet' };
        else { try { j = JSON.parse(r.stdout.trim().split('\n').pop()); } catch { j = { outcome: `(no es --json: ${`${r.stdout}${r.stderr}`.trim().split('\n').pop()})` }; } }
        assert.equal(j.outcome, bySource[source], `${source} sobre ${range.slice(0, 12)}…: esperaba «${bySource[source]}» y salió «${j.outcome}»`);
        if (j.outcome === 'clean') assert.ok(j.files > 0, `${source} sobre ${range.slice(0, 12)}…: «clean» sin haber mirado ningún archivo`);
      }
    }
  } finally { fs.rmSync(nowhere, { recursive: true, force: true }); }
});

// El techo es el mismo antes y después de la unión. Si el commit de la unión lo tocara, la cuenta «igual» se
// conseguiría subiendo el techo; y esta comparación no depende del diccionario inglés, así que mide en cualquier máquina.
test('Unified_RealUnion_SpanishCeilingUnchanged — T25: spanish-names-ceiling.json es el mismo del lado del arnés que en el repo unido', { skip: NO_UNION }, () => {
  const UNION = unionOrFail();
  const show = (sha) => spawnSync('git', ['-C', RAIZ, 'show', `${sha}:scripts/publishing/spanish-names-ceiling.json`], { encoding: 'utf8', env: cleanEnv() });
  const before = show(UNION.harness_side);
  const after = show(UNION.union);
  assert.equal(before.status, 0, `no pude leer el techo del lado del arnés: ${before.stderr}`);
  assert.equal(after.status, 0, `no pude leer el techo del repo unido: ${after.stderr}`);
  const b = JSON.parse(before.stdout);
  assert.ok(Object.keys(b).some((k) => !k.startsWith('__')), 'el espejo: el techo del lado del arnés trae al menos un paquete');
  assert.deepStrictEqual(JSON.parse(after.stdout), b, 'el techo cambió con la unión');
});

// Los techos: la cuenta por paquete es la misma con dos repos (cada lado, antes de la unión) que con el repo unido.
test('Unified_Count_SameBeforeAndAfterTheUnion — T25: el termómetro da la misma cuenta con dos repos que con el repo unido', { skip: NO_UNION }, (t) => {
  const UNION = unionOrFail();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sn-ceil-'));
  const trees = { before: path.join(tmp, 'harness'), skills: path.join(tmp, 'skills'), after: path.join(tmp, 'unified') };
  const nowhere = path.join(tmp, 'nowhere');
  fs.mkdirSync(nowhere);
  try {
    git(RAIZ, ['worktree', 'add', '-q', '--detach', trees.before, UNION.harness_side]);
    git(RAIZ, ['worktree', 'add', '-q', '--detach', trees.skills, UNION.skills_side]);
    git(RAIZ, ['worktree', 'add', '-q', '--detach', trees.after, UNION.union]);
    const before = run(['--count', '--json', '--repo', trees.before, '--words', WORDS], { TYCON_SKILLS_DIR: trees.skills });
    const after = run(['--count', '--json', '--repo', trees.after, '--words', WORDS], { TYCON_GUIDES_DIR: nowhere, TYCON_SKILLS_DIR: nowhere });
    assert.equal(before.status, 0, before.stderr);
    assert.equal(after.status, 0, `en el repo unido cuenta sin buscar el otro repo: ${after.stderr}`);
    const b = JSON.parse(before.stdout); const a = JSON.parse(after.stdout);
    assert.deepStrictEqual(a.packages, b.packages, 'la misma cuenta por paquete, antes y después de la unión');
    // 🔴 sin diccionario la prueba saldría VERDE sin comparar contra el techo: por eso es un
    // «no medido» que cuenta en el resumen (la cuenta de arriba sí se comparó; el techo lo cubre también *SpanishCeilingUnchanged*)
    if (!a.dictionary) { t.skip('NO MEDIDO: sin diccionario inglés en esta máquina — se comparó la cuenta, no las cifras del techo'); return; }
    // y es la del techo de ese mismo commit: lo que el termómetro mide no supera lo que el techo dejaba. El techo de hoy
    // no sirve: baja con cada renombre, y la cuenta de la unión queda fija
    const shown = spawnSync('git', ['-C', RAIZ, 'show', `${UNION.union}:scripts/publishing/spanish-names-ceiling.json`], { encoding: 'utf8', env: cleanEnv() });
    assert.equal(shown.status, 0, `no pude leer el techo del repo unido: ${shown.stderr}`);
    const ceiling = JSON.parse(shown.stdout);
    for (const [pkg, nums] of Object.entries(a.packages)) {
      assert.ok(ceiling[pkg], `el techo no trae el paquete ${pkg}`);
      assert.ok(nums.total <= ceiling[pkg].total, `${pkg}: el repo unido cuenta ${nums.total} y el techo deja ${ceiling[pkg].total}`);
    }
  } finally {
    for (const d of Object.values(trees)) spawnSync('git', ['-C', RAIZ, 'worktree', 'remove', '--force', d], { env: cleanEnv() });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// Con la lista real, los siete días que se retiran tienen que contar como castellano aunque el diccionario inglés del
// sistema traiga «lune» y «Martes»: si no, un nombre nuevo con esas palabras pasa el freno.
// Los días van armados por partes: el termómetro no cuenta los de esta prueba. 🔴 ROJO: dos de los siete no cuentan.
test('G SpanishNames_RealList_TheSevenOldDaysCount — con la lista real, los siete días que la tanda G retira cuentan como castellano', () => {
  const dias = ['lu,nes', 'mar,tes', 'mier,coles', 'jue,ves', 'vier,nes', 'saba,do', 'domin,go'].map((d) => d.replace(',', ''));
  const real = sn.loadWords(fs.readFileSync(WORDS, 'utf8'), 'scripts/lib/spanish-words.json');
  // el peor caso: un diccionario que trae los siete días como inglés (el de Linux de la CI no es el de macOS).
  // Contar no puede depender del diccionario de la máquina: los siete tienen que estar en la lista.
  const peor = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sn-dias-')), 'words');
  fs.writeFileSync(peor, `${dias.join('\n')}\n`);
  for (const dictPath of [undefined, peor, '/usr/share/dict/words']) {
    if (dictPath && !fs.existsSync(dictPath)) continue;
    const d = sn.makeDetector(real, dictPath ? { dictPath } : {});
    for (const dia of dias) {
      assert.ok(d.isSpanish(dia).spanish, `«${dia}» cuenta como castellano${dictPath ? ` con ${dictPath}` : ''}`);
      assert.ok(d.isSpanish(`send-${dia}`).spanish, `«send-${dia}» también`);
    }
  }
});

// ── una palabra «ambigua» pegada a una inglesa cuenta ─────────────────────────
// 🔴 rojo verificado: si estas cuatro palabras fueran «ambiguas» (cuentan sólo junto a otra castellana), cuatro
//    opciones del tablero y el interruptor de un freno —una ambigua más palabras inglesas— no frenarían ni contarían en
//    el termómetro.
test('T73 SpanishNames_RealList_AmbiguousPlusEnglishCounts — con la lista real, las cuatro opciones y la variable que el termómetro no veía cuentan; sus nombres en inglés no', async (t) => {
  const real = sn.loadWords(fs.readFileSync(WORDS, 'utf8'), 'scripts/lib/spanish-words.json');
  const solo = 'so' + 'lo'; const vista = 'vis' + 'ta';
  for (const w of [W.sin, solo, vista, W.de]) {
    assert.ok(real.words.has(w), `«${w}» va en words: en un nombre de máquina de este repo es castellano`);
    assert.ok(!real.ambiguous.has(w), `«${w}» ya no es ambigua`);
  }
  const viejos = [`${W.sin}-local`, `${solo}-local`, vista, `alias-${W.de}`, `TYCON_PR_${W.sin.toUpperCase()}_AUTO_COMPLETE`];
  const nuevos = ['without-local', 'local-only', 'view', 'alias-of', 'TYCON_PR_AUTO_COMPLETE_GUARD', 'mailbox', 'nightly', 'detect', 'block'];
  /** Las dos mitades con un detector: los nombres de antes cuentan, los nuevos no, y el extractor los ve en un guion. */
  const lasDosMitades = (det, con) => {
    for (const name of viejos) assert.ok(det.isSpanish(name).spanish, `${con}: ${name} tiene que contar`);
    for (const name of nuevos) assert.ok(!det.isSpanish(name).spanish, `${con}: ${name} es inglés, no cuenta (${det.isSpanish(name).words.join(', ')})`);
    const code = `const a = args.includes('--${viejos[0]}');\nif (process.env.${viejos[4]} === '0') process.exit(0);\nconst b = args.includes('--${nuevos[0]}');\nif (process.env.${nuevos[4]} === '0') process.exit(0);\n`;
    const found = [...new Set(sn.extract('scripts/x.js', code).filter((x) => det.isSpanish(x.name).spanish).map((x) => `${x.category}:${x.name}`))];
    assert.deepStrictEqual(found.sort(), [`env:${viejos[4]}`, `option:${viejos[0]}`].sort(), `${con}: el extractor ve los de antes y no los de hoy`);
  };

  // La mitad de los nombres en inglés tiene que medirse aunque la máquina no tenga el diccionario del sistema (un agente
  // de CI puede no traerlo): si no, la prueba saldría sin haberla medido. Se mide SIEMPRE, de las dos maneras que el
  // freno sabe trabajar, y el diccionario del sistema es una tercera, aparte y visible.
  await t.test('sin diccionario: el respaldo del freno (sólo la lista de palabras)', () => {
    const det = sn.makeDetector(real, { dictPath: path.join(os.tmpdir(), 'no-existe-este-diccionario') });
    assert.strictEqual(det.dictionary, false, 'este detector trabaja sin diccionario, como el freno en una máquina que no lo tiene');
    lasDosMitades(det, 'sin diccionario');
  });

  await t.test('con un diccionario propio y fijo: las palabras inglesas de esta tanda', () => {
    // una lista de la prueba, no de la máquina: con ella la regla «lo que no está en el diccionario inglés cuenta» está
    // prendida de verdad en cualquier lado, y los nombres nuevos tienen que pasarla por ser inglés, no por omisión
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sn-t73-'));
    try {
      const dic = path.join(dir, 'words');
      fs.writeFileSync(dic, ['without', 'local', 'only', 'view', 'alias', 'auto', 'complete', 'guard', 'mailbox', 'nightly', 'detect', 'block'].join('\n') + '\n');
      const det = sn.makeDetector(real, { dictPath: dic });
      assert.strictEqual(det.dictionary, true, 'este detector trabaja con diccionario');
      assert.ok(det.isSpanish('qwertyzz-local').spanish, 'control: con diccionario, una palabra que no es inglesa ni está en la lista cuenta');
      lasDosMitades(det, 'con el diccionario de la prueba');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  const sistema = process.env.TYCON_SPANISH_NAMES_DICTIONARY || '/usr/share/dict/words';
  const hay = sn.makeDetector(real, { dictPath: sistema }).dictionary;
  await t.test('con el diccionario del sistema, que es con el que se midió el techo', { skip: !hay && `NO MEDIDO — esta máquina no tiene ${sistema}: las otras dos mediciones sí corrieron` }, () => {
    lasDosMitades(sn.makeDetector(real, { dictPath: sistema }), 'con el diccionario del sistema');
  });
});

test('RetireD_LegacyReadersOnlyWhatStillReadsOld @story-8.15 @ac-14 — cada lector de nombres viejos con su motivo; ninguno lee un estado viejo del freno ni nombra una opción vieja', () => {
  const fuente = fs.readFileSync(path.join(RAIZ, 'scripts', 'publishing', 'spanish-names.js'), 'utf8');
  const bloque = fuente.slice(fuente.indexOf('const LEGACY_READERS = new Set(['), fuente.indexOf(']);', fuente.indexOf('const LEGACY_READERS = new Set([')));
  // cada archivo de la lista, debajo de un comentario: su motivo (un renglón de archivos sigue al comentario o a otro de archivos)
  let conMotivo = false;
  const sinMotivo = [];
  for (const linea of bloque.split('\n').slice(1)) {
    if (/^\s*\/\//.test(linea)) { conMotivo = true; continue; }
    const rutas = linea.match(/'[^']+'/g) || [];
    if (rutas.length && !conMotivo) sinMotivo.push(...rutas);
  }
  assert.deepEqual(sinMotivo, [], 'archivos de LEGACY_READERS sin su motivo escrito arriba');
  const lectores = [...require(path.join(RAIZ, 'scripts', 'publishing', 'spanish-names.js')).LEGACY_READERS];
  // los nombres de antes, armados (como en las pruebas de nombres)
  const P = 'produ' + 'ccion';
  const estadosViejos = new RegExp(`${P}-ind${'ice'}\\.json|${P}-memo${'ria'}\\.json|${P}\\.log`);
  const opcionesViejas = new RegExp(`--(?:cargar-${'clave'}|reclasi${'ficar'}|verifi${'car'}|max-${'filas'})\\b`);
  // quienes pueden nombrar un estado viejo: el que los pasa a los nuevos y el que los borra
  const pasanOBorran = new Set(['scripts/production/production-index.js', 'scripts/production/install-guard.sh']);
  // ninguno nombra una opción vieja: el aviso lee de la puerta instalada la que ella entiende
  const mal = [];
  for (const rel of lectores) {
    let texto;
    try { texto = fs.readFileSync(path.join(RAIZ, rel), 'utf8'); } catch { continue; }   // un archivo del repo del equipo
    if (!pasanOBorran.has(rel) && estadosViejos.test(texto)) mal.push(`${rel}: nombra un estado viejo del freno`);
    if (opcionesViejas.test(texto)) mal.push(`${rel}: nombra una opción vieja del freno`);
  }
  assert.deepEqual(mal, []);
  // la puerta no tiene más lectura del registro viejo
  assert.doesNotMatch(fs.readFileSync(path.join(RAIZ, 'scripts', 'production', 'tycon-prod-sql'), 'utf8'), /REGISTRO_VIEJO/);
});

// ── las guías: su nombre de archivo va en inglés ──────────────────────────────────────────────────────────────────
// De un `.md` el freno mira sólo el nombre de las guías de `guides/` (nunca su contenido, nunca las de los paquetes), sin
// el sufijo de idioma. Una guía castellana que ya existe no frena hasta que se renombre, y el termómetro no las cuenta.
const G = { piezas: 'pie' + 'zas', arnes: 'ar' + 'nes', del: 'de' + 'l', constitucion: 'constitu' + 'cion', notas: 'no' + 'tas' };
const guiaCastellana = `${G.piezas}-${G.del}-${G.arnes}`;

test('GuideNames_DetectorIgnoresLanguageSuffix @story-8.45 @ac-2 @ac-3 — las guías de guides/ se miran por su nombre, sin el sufijo de idioma', (t) => {
  assert.strictEqual(sn.kindOf(`guides/${guiaCastellana}.md`, '# x\n'), 'guide');
  assert.strictEqual(sn.kindOf('guides/maintaining/code-style.md', '# x\n'), 'guide');
  assert.strictEqual(sn.kindOf('README.md', '# x\n'), null, 'un .md fuera de guides/ no se mira');
  assert.strictEqual(sn.kindOf(`packs/acme/guides/${guiaCastellana}.md`, '# x\n'), null, 'las guías de un paquete quedan afuera');
  assert.strictEqual(sn.kindOf('guides/a/capture.png', ''), null, 'lo que no es .md en guides/ tampoco');
  assert.deepStrictEqual(sn.pathNames('guides/organization-site.en.md'), ['guides', 'organization-site']);
  assert.deepStrictEqual(sn.pathNames('guides/getting-started/reference.es.md'), ['guides', 'getting-started', 'reference']);
  assert.deepStrictEqual(sn.pathNames('scripts/lib/messages.en.json'), ['scripts', 'lib', 'messages.en'], 'el sufijo de idioma se saca sólo en un .md');
  assert.deepStrictEqual(sn.extract(`guides/${guiaCastellana}.md`, `--${W.sin}-${W.copia} TYCON_${W.datos.toUpperCase()}\n`), [], 'el contenido de una guía es prosa');
  const real = sn.loadWords(fs.readFileSync(WORDS, 'utf8'), 'scripts/lib/spanish-words.json');
  const d = sn.makeDetector(real, {});
  if (!d.dictionary) { t.skip('NO MEDIDO: sin /usr/share/dict/words'); return; }
  for (const n of [guiaCastellana, G.constitucion]) assert.ok(d.isSpanish(n).spanish, `${n} es castellano`);
  for (const n of ['harness-pieces', 'constitution', 'organization-site']) assert.ok(!d.isSpanish(n).spanish, `${n} es inglés`);
});

test('GuiaNuevaEnCastellano_Frena @story-8.45 @ac-3 — una guía agregada o renombrada en castellano frena, en lo stageado y por --range; lo demás pasa', () => {
  const lab = fs.mkdtempSync(path.join(os.tmpdir(), 'sn-guias-'));
  const vieja = `${W.lista}-${W.de}-${W.datos}`;
  const nueva = `guides/${G.notas}-${W.de}-${W.copia}.md`;
  const nombra = (salida, rel) => assert.ok(salida.includes(rel), `el freno nombra ${rel}: ${salida}`);
  try {
    git(lab, ['init', '-q', '-b', 'main']);
    write(lab, {
      'scripts/lib/spanish-words.json': LAB_WORDS, 'scripts/x.js': '// x\n',
      [`guides/${vieja}.md`]: '# vieja\n', 'guides/maintaining/keep.md': '# k\n',
    });
    git(lab, ['add', '-A']);
    git(lab, ['commit', '-q', '-m', 'base']);
    const base = git(lab, ['rev-parse', 'HEAD']);
    const count = () => {
      const c = run(['--count', '--json', '--repo', lab]);
      assert.strictEqual(c.status, 0, `--count: ${c.stderr}`);
      return JSON.parse(c.stdout);
    };
    const before = count();

    // pasa: editar la castellana que ya estaba y mudarla de carpeta con su nombre, agregar una inglesa (también su par
    // en inglés) y una de un paquete
    write(lab, {
      [`guides/${vieja}.md`]: '# vieja, editada\n', 'guides/release-notes.md': '# n\n',
      'guides/release-notes.en.md': '# n\n', [`packs/acme/guides/${G.notas}-${W.de}-${W.copia}.md`]: '# p\n',
    });
    git(lab, ['add', '-A']);
    git(lab, ['mv', `guides/${vieja}.md`, `guides/maintaining/${vieja}.md`]);
    let r = run(['--repo', lab]);
    assert.strictEqual(r.status, 0, `lo que ya existía, lo inglés y lo del paquete pasan: ${r.stderr}`);
    git(lab, ['commit', '-q', '-m', 'pasa']);

    // frena: una guía nueva en castellano, en lo stageado
    write(lab, { [nueva]: '# nueva\n' });
    git(lab, ['add', '-A']);
    r = run(['--repo', lab]);
    assert.strictEqual(r.status, 1, `la guía nueva en castellano frena: ${r.stderr}`);
    nombra(r.stderr, nueva);
    git(lab, ['commit', '-q', '-m', 'la nueva']);
    // y en el pedido (--range)
    r = run(['--range', `${base}...HEAD`, '--repo', lab]);
    assert.strictEqual(r.status, 1, `por --range también: ${r.stderr}`);
    nombra(r.stderr, nueva);
    // renombrar una inglesa a un nombre castellano también frena
    // (con palabras de la lista del laboratorio: sin diccionario inglés, como en la CI, una palabra suelta no cuenta)
    const renombrada = `guides/maintaining/${W.copia}-${W.de}-${W.datos}.md`;
    git(lab, ['mv', 'guides/maintaining/keep.md', renombrada]);
    r = run(['--repo', lab]);
    assert.strictEqual(r.status, 1, `renombrar a castellano frena: ${r.stderr}`);
    nombra(r.stderr, renombrada);

    // el termómetro no cuenta guías
    assert.deepStrictEqual(count(), before, 'el conteo no cambia por las guías');
  } finally { fs.rmSync(lab, { recursive: true, force: true }); }
});

// Un nombre que ya existía sólo excusa a un archivo de su mismo tipo: la guía que se edita o se muda, o el ejecutable
// que reusa el nombre de otro ejecutable. Una guía nueva no pasa porque una carpeta se llame igual, ni un script nuevo
// porque una guía castellana se llame igual.
test('GuideNames_ExistingNamesDoNotCrossKinds @story-8.45 @ac-3 — el nombre de una carpeta no excusa a una guía nueva, ni el de una guía a un script nuevo', () => {
  const lab = fs.mkdtempSync(path.join(os.tmpdir(), 'sn-guias-tipos-'));
  const guia = `${W.lista}-${W.de}-${W.datos}`;
  const carpeta = `${G.notas}-${W.de}-${W.copia}`;
  try {
    git(lab, ['init', '-q', '-b', 'main']);
    write(lab, {
      'scripts/lib/spanish-words.json': LAB_WORDS, 'scripts/x.js': '// x\n',
      [`guides/${guia}.md`]: '# vieja\n', [`guides/${carpeta}/captures/a.html`]: '<p>a</p>\n',
    });
    git(lab, ['add', '-A']);
    git(lab, ['commit', '-q', '-m', 'base']);
    const pruebas = [
      ['un script nuevo con el nombre de una guía castellana', `scripts/tools/${guia}.js`, '#!/usr/bin/env node\n'],
      ['una carpeta nueva de scripts con el nombre de una guía castellana', `scripts/${guia}/run.sh`, '#!/bin/sh\n'],
      ['una guía nueva con el nombre de una carpeta que ya estaba', `guides/${carpeta}.md`, '# nueva\n'],
    ];
    for (const [que, rel, texto] of pruebas) {
      write(lab, { [rel]: texto });
      git(lab, ['add', '-A']);
      const r = run(['--repo', lab]);
      assert.strictEqual(r.status, 1, `${que} frena: ${r.stderr}`);
      assert.ok(r.stderr.includes(rel), `${que}: el freno nombra ${rel}`);
      git(lab, ['reset', '-q', 'HEAD', '--', rel]);
      fs.rmSync(path.join(lab, rel));
    }
  } finally { fs.rmSync(lab, { recursive: true, force: true }); }
});

// ── la opción de un programa ajeno ──────────────────────────────────────────────────────────────────────────────────
// Una opción que va en el arreglo de argumentos de git, npm, gh, az o docker es de ese programa, no del arnés: no se
// mide. Lo demás del mismo archivo se mide como siempre.
test('T9 SpanishNames_ForeignProgramOption_NotAName @story-8.278 @ac-13 — la opción del arreglo de argumentos de un programa ajeno no sale', () => {
  const js = [
    "const { spawn, spawnSync, execFile, execFileSync } = require('child_process');",
    "spawnSync('git', ['update-index', '--" + "chmod=+x', f]);",
    `execFileSync('npm', ['--${W.cargar}', d]);`,
    `spawn("gh", ['pr', 'view', '--${W.motivo}']);`,
    `execFile(\`az\`, ['boards', '--${W.bajar}'], () => {});`,
    "const args = ['docker', 'run',",
    `  ['--${W.datos}', 'x'],`,
    `  '--${W.hoy}'];`,
  ].join('\n');
  const got = sn.extract('scripts/tests/x.test.js', js, { schemaFiles: [] });
  assert.deepStrictEqual(got.filter((f) => f.category === 'option'), [], `ninguna opción de un programa ajeno: ${JSON.stringify(got)}`);
});

test('T10 SpanishNames_OwnOptionOrLoose_AsToday @story-8.278 @ac-14 @ac-15 @ac-20 — la opción propia, la suelta, la de un programa en una variable o de un intérprete, la variable de entorno y el subcomando salen como hoy', (t) => {
  const js = [
    `if (process.argv.includes('--${W.cargar}')) {}`,
    `spawnSync('git', ['x', '--${W.cargar}']);`,
    `const ayuda = 'usá --${W.datos} para';`,
    `const prog = 'git'; spawnSync(prog, ['--${W.motivo}']);`,
    `spawnSync('node', [script, '--${W.bajar}']);`,
    `const v = process.env.TYCON_${W.hoy.toUpperCase()};`,
    `if (cmd === '${W.limpiar}') {}`,
  ].join('\n');
  const got = sn.extract('scripts/tests/x.test.js', js, { schemaFiles: [] });
  const opts = got.filter((f) => f.category === 'option');
  assert.deepStrictEqual(opts.filter((f) => f.name === W.cargar).map((f) => f.line), [1], 'la opción propia sale por donde se lee, no dentro del arreglo de git');
  for (const w of [W.datos, W.motivo, W.bajar]) assert.ok(opts.some((f) => f.name === w), `--${w} sale como hoy`);
  assert.ok(got.some((f) => f.category === 'env' && f.name === `TYCON_${W.hoy.toUpperCase()}`), 'la variable de entorno sale');
  assert.ok(got.some((f) => f.category === 'subcommand' && f.name === W.limpiar), 'el subcomando sale');
  // un arreglo que no se puede leer entero (una expresión regular, un texto sin cerrar, un arreglo dentro de un texto) no
  // esconde nada: la opción propia que viene después sale igual
  const despues = `if (process.argv.includes('--${W.cargar}')) {}`;
  const bordes = [
    "spawnSync('git', ['log', s.replace(/'/g, '')]);",
    "spawnSync('gh', ['x', q.split(/[\"']/)[0]]);",
    "execFileSync('git', ['x', ref.match(/\\[(\\w+)/)[1]]);",
    "execFileSync('git', ['x', s.replace(/[\\]]/g, ''), '--" + W.datos + "']);",
    "const src = \"const a = ['git', 'x',\";",
    "const src = \"spawnSync('git', [\";",
    "const msg = \"usá ['git', '--" + W.motivo + "'] así\";",
  ];
  for (const antes of bordes) {
    const sale = sn.extract('scripts/tests/x.test.js', `${antes}\n${despues}`, { schemaFiles: [] }).filter((f) => f.category === 'option');
    assert.ok(sale.some((f) => f.name === W.cargar && f.line === 2), `después de «${antes}», --${W.cargar} sale: ${JSON.stringify(sale)}`);
  }
  const textoSuelto = sn.extract('scripts/tests/x.test.js', bordes[6], { schemaFiles: [] });
  assert.ok(textoSuelto.some((f) => f.category === 'option' && f.name === W.motivo), 'un arreglo escrito dentro de un texto no es un arreglo de argumentos');
  const d = sn.makeDetector(sn.loadWords(fs.readFileSync(WORDS, 'utf8'), 'scripts/lib/spanish-words.json'), {});
  if (!d.dictionary) { t.skip('NO MEDIDO: sin /usr/share/dict/words'); return; }
  assert.ok(d.isSpanish(W.cargar).spanish, 'la opción propia en castellano frena');
});

// En un guion de shell, la opción que va detrás de git, npm, gh, az, docker o tar en su propio comando es de ese
// programa (`git update-index --chmod=+x f`): no se mide.
// 🔴 Falla con: el guion de shell no tiene tramos ajenos y --chmod o --cargar detrás de git salen como nombres nuevos.
test('SpanishNames_ShellForeignCommandOption_NotAName @ficha-T-2106 — la opción detrás de un programa ajeno en un guion no sale', () => {
  const sh = [
    '#!/usr/bin/env bash',
    'git update-index --' + 'chmod=+x "$f"',
    `HOME="$H" git -C "$r" log --${W.cargar} x`,
    `x=$(git rev-parse --${W.datos})`,
    `if git diff --${W.motivo}; then npm --${W.bajar} run x; fi`,
    `tar --${W.hoy} -cf a.tar b`,
    'git log \\',
    `  --${W.limpiar}`,
    `cd "$d" && gh pr view --${W.copia}`,
  ].join('\n');
  const got = sn.extract('scripts/tests/x.test.sh', sh, { schemaFiles: [] });
  assert.deepStrictEqual(got.filter((f) => f.category === 'option'), [], `ninguna opción de un programa ajeno: ${JSON.stringify(got)}`);
});

// Lo que no es del comando ajeno se mide como siempre: el guion propio que sigue en la línea o detrás de un `--`, el
// comando dentro de `$(…)`, el programa detrás de una función propia, el que está escrito en un texto y la palabra que
// sólo se llama git.
// 🔴 Falla con: el tramo ajeno se come el resto de la línea o un texto, y una opción propia en castellano deja de frenar.
test('SpanishNames_ShellOwnOptionNearForeign_AsToday @ficha-T-2106 — la opción propia junto a un programa ajeno sale como hoy', (t) => {
  const casos = [
    `git status && ./mio.sh --${W.cargar}`,
    `git log | ./mio.sh --${W.cargar}`,
    `npm run x -- --${W.cargar}`,
    `git commit -m "$(./mio.sh --${W.cargar})" -q`,
    `git log > "$(./mio.sh --${W.cargar})"`,
    `g "$R" status --${W.cargar}`,
    `echo "git --${W.cargar}"`,
    `./mio.sh --${W.cargar} git`,
    `legit --${W.cargar}`,
    `"$GIT" log --${W.cargar}`,
  ];
  for (const c of casos) {
    const sale = sn.extract('scripts/tests/x.test.sh', `#!/usr/bin/env bash\n${c}`, { schemaFiles: [] }).filter((f) => f.category === 'option');
    assert.ok(sale.some((f) => f.name === W.cargar && f.line === 2), `en «${c}», --${W.cargar} sale: ${JSON.stringify(sale)}`);
  }
  const d = sn.makeDetector(sn.loadWords(fs.readFileSync(WORDS, 'utf8'), 'scripts/lib/spanish-words.json'), {});
  if (!d.dictionary) { t.skip('NO MEDIDO: sin /usr/share/dict/words'); return; }
  assert.ok(d.isSpanish(W.cargar).spanish, 'la opción propia en castellano frena');
});
