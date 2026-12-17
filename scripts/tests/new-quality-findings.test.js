'use strict';
/**
 * new-quality-findings.test.js — el aviso de la CI cuando un pedido agrega hallazgos de calidad de CodeQL.
 *
 *   T1 QualityNew_ChangedLines — los renglones que el pedido agrega o cambia, por archivo, desde `git diff -U0`
 *   T2 QualityNew_OnlyNewFindings — de los hallazgos del análisis, sólo los que caen en esos renglones
 *   T3 QualityNew_WarnsNeverRed — con hallazgos nuevos avisa (anotación y resumen) y sale 0; sin ellos lo dice
 *   T4 QualityNew_NotMeasured_Says — sin el resultado del análisis, o sin poder comparar con la base, dice «no medido»
 *      y sale 0: un aviso que no pudo medir no se calla
 *   T5 QualityNew_MissingBase_FetchedBySha — la base que no está en la copia (un fetch que la plataforma cortó) se trae por su
 *      sha de `origin` y se mide; sin `--base`, se usa el padre de `GITHUB_SHA`, traído si falta (T-1008)
 *   T6 QualityNew_FetchRetries_ThenGivesUp — reintenta traer la base tras cada espera, y recién sin ella dice «no medido»;
 *      sin `origin`, o con algo que no es un sha, no pide ni espera
 *
 * 🔴 Falla con: un hallazgo viejo avisado como nuevo, uno nuevo que no avisa, un aviso que pone la CI en rojo, un
 *    análisis que no corrió y queda en silencio, o una base que faltaba en la copia y se dio por perdida sin pedirla.
 * stable-data: repos y archivos de juguete en el temporal; no lee el reloj.
 * 0 deps (node:test).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const SCRIPT = path.join(ROOT, 'scripts', 'ci', 'new-quality-findings.js');
const Q = require(SCRIPT);
const { casaDePrueba } = require(path.join(ROOT, 'scripts', 'lib', 'lab-home.js'));

// un CodeQL de mentira para los análisis parciales (historia 10.9): `database create` anota la carpeta de los archivos,
// `database analyze` aplica las reglas de FAKE_SCANNER_RULES a cada renglón (`line`, salvo que el archivo entero tenga
// `unless`) y escribe el SARIF. FAKE_SCANNER_FAIL=<create|analyze> falla ese paso; FAKE_SCANNER_SLEEP espera antes de
// analizar; FAKE_SCANNER_LOG anota cada llamada. Todas las pruebas de este archivo corren con él (sin reglas, no halla
// nada): sin CodeQL, el paso dice «no medida» apenas el pedido modifica un archivo de JavaScript.
const FAKE_SCANNER = path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'codeql-falso-'))), 'codeql.js');
fs.writeFileSync(FAKE_SCANNER, `'use strict';
const fs = require('fs'); const path = require('path');
const a = process.argv.slice(2);
const opt = (p) => { const x = a.find((v) => v.startsWith(p)); return x ? x.slice(p.length) : undefined; };
if (process.env.FAKE_SCANNER_LOG) fs.appendFileSync(process.env.FAKE_SCANNER_LOG, a[1] + '\\n');
if (process.env.FAKE_SCANNER_FAIL === a[1] && (!process.env.FAKE_SCANNER_FAIL_IN || String(opt('--source-root=') || a[2]).includes(process.env.FAKE_SCANNER_FAIL_IN))) { process.stderr.write('codeql: falló a propósito\\n'); process.exit(2); }
if (a[1] === 'create') { fs.mkdirSync(a[2], { recursive: true }); fs.writeFileSync(path.join(a[2], 'src.txt'), opt('--source-root=')); process.exit(0); }
if (a[1] !== 'analyze') process.exit(3);
if (process.env.FAKE_SCANNER_SLEEP) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(process.env.FAKE_SCANNER_SLEEP));
const src = fs.readFileSync(path.join(a[2], 'src.txt'), 'utf8');
const reglas = JSON.parse(process.env.FAKE_SCANNER_RULES || '[]');
const results = [];
const recorrer = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) {
  const f = path.join(d, e.name);
  if (e.isDirectory()) { recorrer(f); continue; }
  const rel = path.relative(src, f).split(path.sep).join('/');
  const t = fs.readFileSync(f, 'utf8');
  for (const r of reglas) {
    if (r.unless && new RegExp(r.unless).test(t)) continue;
    t.split('\\n').forEach((l, i) => { if (new RegExp(r.line).test(l)) results.push({ ruleId: r.rule, message: { text: r.message }, locations: [{ physicalLocation: { artifactLocation: { uri: rel }, region: { startLine: i + 1 } } }] }); });
  }
} };
recorrer(src);
fs.writeFileSync(opt('--output='), JSON.stringify({ version: '2.1.0', runs: [{ tool: { driver: { name: 'CodeQL' } }, results }] }));
`);
// la variable con que el workflow le pasa CodeQL al paso
const SCANNER_VAR = 'CODEQL';
process.env[SCANNER_VAR] = FAKE_SCANNER;

const tmp = (t) => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'calidad-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
};
const resultado = (uri, line, ruleId = 'js/unused-local-variable', text = 'Unused variable x.') =>
  ({ ruleId, message: { text }, locations: [{ physicalLocation: { artifactLocation: { uri }, region: { startLine: line } } }] });
const sarif = (results) => ({ version: '2.1.0', runs: [{ tool: { driver: { name: 'CodeQL' } }, results }] });

test('T1 QualityNew_ChangedLines — los renglones agregados o cambiados de cada archivo', () => {
  const diff = [
    'diff --git a/a.js b/a.js', '--- a/a.js', '+++ b/a.js',
    '@@ -3,0 +4,2 @@', '+uno', '+dos',
    '@@ -10 +12 @@', '-viejo', '+nuevo',
    '@@ -20,3 +23,0 @@', '-borrado', '-borrado', '-borrado',
    'diff --git a/b c.js b/b c.js', 'new file mode 100644', '--- /dev/null', '+++ b/b c.js', '@@ -0,0 +1 @@', '+hola',
    'diff --git a/gone.js b/gone.js', 'deleted file mode 100644', '--- a/gone.js', '+++ /dev/null', '@@ -1 +0,0 @@', '-x',
  ].join('\n');
  const c = Q.changedLines(diff);
  assert.deepEqual([...c.keys()].sort(), ['a.js', 'b c.js']);
  assert.deepEqual([...c.get('a.js')].sort((x, y) => x - y), [4, 5, 12]);
  assert.deepEqual([...c.get('b c.js')], [1]);
  // un renglón agregado que empieza con `++` no es una cabecera de archivo
  const mas = Q.changedLines(['--- a/a.js', '+++ b/a.js', '@@ -1,0 +2,1 @@', '+++ b/otro.js', '@@ -5,0 +7 @@', '+x'].join('\n'));
  assert.deepEqual([...mas.keys()], ['a.js']);
  assert.deepEqual([...mas.get('a.js')].sort((x, y) => x - y), [2, 7]);
  // 🔴 Falla con: un `-- x` borrado seguido de un `++ y` agregado, que juntos parecen la cabecera de otro archivo
  const par = Q.changedLines(['diff --git a/b.js b/b.js', '--- a/b.js', '+++ b/b.js', '@@ -2 +2 @@', '--- viejo', '+++ b/otro.js', '\\ No newline at end of file', '@@ -5,0 +6 @@', '+const sinUsar = 3;'].join('\n'));
  assert.deepEqual([...par.keys()], ['b.js']);
  assert.deepEqual([...par.get('b.js')].sort((x, y) => x - y), [2, 6]);
});

test('T2 QualityNew_OnlyNewFindings — sólo los hallazgos en renglones del pedido', () => {
  const changed = new Map([['a.js', new Set([4, 12])]]);
  const s = sarif([resultado('a.js', 4), resultado('a.js', 5), resultado('otro.js', 4), resultado('a.js', 12, 'js/useless-assignment-to-local', 'Useless.')]);
  const nuevos = Q.newFindings(s, changed);
  assert.deepEqual(nuevos.map((f) => `${f.file}:${f.line}:${f.rule}`), ['a.js:4:js/unused-local-variable', 'a.js:12:js/useless-assignment-to-local']);
  // una ruta con `./` o como URI de archivo se reconoce igual; un resultado sin ubicación no rompe
  const raiz = path.posix.join('/', 'raiz', 'repo');
  const raras = sarif([resultado('./a.js', 4), resultado(`file://${raiz}/a.js`, 12), { ruleId: 'x', message: { text: 'y' } }]);
  assert.equal(Q.newFindings(raras, changed, { root: raiz }).length, 2);
  // una ruta codificada (espacio, corchetes, eñe) se decodifica
  const cod = new Map([['dir con espacio/b.js', new Set([1])], ['app/[id]/page.js', new Set([1])], ['año/n.js', new Set([1])]]);
  const enc = sarif([resultado('dir%20con%20espacio/b.js', 1), resultado('app/%5Bid%5D/page.js', 1), resultado('a%C3%B1o/n.js', 1)]);
  assert.equal(Q.newFindings(enc, cod).length, 3);
});

function repo(t) {
  const d = tmp(t);
  const g = (...a) => execFileSync('git', a, { cwd: d, encoding: 'utf8' });
  g('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(d, 'a.js'), 'const a = 1;\n');
  g('add', '-A');
  g('-c', 'user.email=t@example.invalid', '-c', 'user.name=t', 'commit', '-q', '-m', 'base');
  const base = g('rev-parse', 'HEAD').trim();
  fs.writeFileSync(path.join(d, 'a.js'), 'const a = 1;\nconst b = 2;\n');
  g('add', '-A');
  g('-c', 'user.email=t@example.invalid', '-c', 'user.name=t', 'commit', '-q', '-m', 'pedido');
  return { d, base };
}
const correr = (cwd, args) => {
  const summary = path.join(cwd, 'resumen.md');
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: summary } });
  return { code: r.status, out: `${r.stdout || ''}${r.stderr || ''}`, resumen: fs.existsSync(summary) ? fs.readFileSync(summary, 'utf8') : '' };
};

test('T3 QualityNew_WarnsNeverRed — avisa lo nuevo y sale 0', (t) => {
  const { d, base } = repo(t);
  const f = path.join(d, 'q.sarif');
  fs.writeFileSync(f, JSON.stringify(sarif([resultado('a.js', 1), resultado('a.js', 2, 'js/unused-local-variable', 'Unused variable b, with: a comma')])));
  const r = correr(d, ['--sarif', f, '--base', base]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /^::warning file=a\.js,line=2,title=CodeQL calidad \(js\/unused-local-variable\)::Unused variable b, with: a comma$/m);
  assert.doesNotMatch(r.out, /line=1,/, 'el renglón 1 no es del pedido');
  // que midió lo dice aparte, también sin hallazgos: el freno de la CI no lee el silencio como limpio (T-862)
  assert.match(r.out, /^::notice title=Calidad de CodeQL medida::1 hallazgo/m);
  assert.match(r.resumen, /1 hallazgo/);
  assert.match(r.resumen, /a\.js:2/);
  // sin hallazgos nuevos: lo dice, sin anotaciones
  fs.writeFileSync(f, JSON.stringify(sarif([resultado('a.js', 1)])));
  const limpio = correr(d, ['--sarif', f, '--base', base]);
  assert.equal(limpio.code, 0, limpio.out);
  assert.doesNotMatch(limpio.out, /::warning/);
  assert.match(limpio.out, /^::notice title=Calidad de CodeQL medida::0 hallazgo/m);
  assert.match(limpio.resumen, /sin hallazgos de calidad nuevos/i);
});

// 🔴 Falla con: el diff que respeta los atributos del pedido: un archivo marcado como binario no muestra sus renglones y
//    sus hallazgos se callan con «medida, 0»
test('T3b QualityNew_AttributesOfThePr_DoNotHide — un archivo marcado como binario en el pedido se mira igual', (t) => {
  for (const marca of ['a.js -diff', 'a.js binary', '* -text -diff']) {
    const { d, base } = repo(t);
    const g = (...a) => execFileSync('git', ['-c', 'user.email=t@example.invalid', '-c', 'user.name=t', ...a], { cwd: d, encoding: 'utf8' });
    fs.writeFileSync(path.join(d, '.gitattributes'), `${marca}\n`);
    g('add', '-A');
    g('commit', '-q', '-m', 'atributos');
    const f = path.join(d, 'q.sarif');
    fs.writeFileSync(f, JSON.stringify(sarif([resultado('a.js', 2)])));
    const r = correr(d, ['--sarif', f, '--base', base]);
    assert.match(r.out, /^::warning file=a\.js,line=2,/m, `${marca}: ${r.out}`);
    assert.match(r.out, /medida::1 hallazgo/);
  }
});

test('T4 QualityNew_NotMeasured_Says — sin análisis o sin base, «no medido» y sale 0', (t) => {
  const { d, base } = repo(t);
  const falta = correr(d, ['--sarif', path.join(d, 'no-esta.sarif'), '--base', base]);
  assert.equal(falta.code, 0, falta.out);
  assert.match(falta.out, /^::warning title=Calidad de CodeQL NO MEDIDA::/m);
  assert.doesNotMatch(falta.out, /CodeQL medida/, 'sin medir no dice que midió');
  assert.match(falta.resumen, /no medid/i);
  // sin el resultado del análisis no busca la base: con `--base` vacía y un `GITHUB_SHA`, sale enseguida
  Q.main(['--sarif', path.join(d, 'no-esta.sarif'), '--base', '', '--root', d], { env: { GITHUB_SHA: 'c3a98e2c7ace2c45f344a879b01de09660f3a295' }, git: () => assert.fail('no busca la base sin análisis'), esperar: () => assert.fail('no espera sin análisis') });
  const f = path.join(d, 'q.sarif');
  fs.writeFileSync(f, JSON.stringify(sarif([resultado('a.js', 2)])));
  const sinBase = correr(d, ['--sarif', f, '--base', '0123456789abcdef0123456789abcdef01234567']);
  assert.equal(sinBase.code, 0, sinBase.out);
  assert.match(sinBase.out, /NO MEDIDA/);
  for (const vacio of ['null', '{}', '{"runs": []}']) {
    fs.writeFileSync(f, vacio);
    assert.match(correr(d, ['--sarif', f, '--base', base]).out, /NO MEDIDA/, `${vacio}: sin corridas no es limpio`);
  }
  fs.writeFileSync(f, '{ esto no es json');
  assert.match(correr(d, ['--sarif', f, '--base', base]).out, /NO MEDIDA/);
});

// el origen y una copia de un solo commit, como la que deja el checkout de la CI: la base del pedido no está en la copia
function copiaSinBase(t) {
  const casa = casaDePrueba('calidad-base');
  t.after(() => casa.limpiar());
  const g = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', env: casa.env, windowsHide: true });
  const origen = path.join(casa.dir, 'origen');
  fs.mkdirSync(origen);
  g(origen, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(origen, 'a.js'), 'const a = 1;\n');
  g(origen, 'add', '-A');
  g(origen, 'commit', '-q', '-m', 'base');
  const base = g(origen, 'rev-parse', 'HEAD').trim();
  fs.writeFileSync(path.join(origen, 'a.js'), 'const a = 1;\nconst b = 2;\n');
  g(origen, 'add', '-A');
  g(origen, 'commit', '-q', '-m', 'pedido');
  const cabeza = g(origen, 'rev-parse', 'HEAD').trim();
  const copia = path.join(casa.dir, 'copia');
  g(casa.dir, 'clone', '-q', '--depth=1', `file://${origen}`, copia);
  assert.throws(() => g(copia, 'cat-file', '-e', `${base}^{commit}`), 'la copia arranca sin la base');
  const f = path.join(casa.dir, 'q.sarif');
  fs.writeFileSync(f, JSON.stringify(sarif([resultado('a.js', 1), resultado('a.js', 2)])));
  const correrEn = (args, extra = {}) => {
    const summary = path.join(casa.dir, 'resumen.md');
    const r = spawnSync(process.execPath, [SCRIPT, '--sarif', f, ...args], { cwd: copia, encoding: 'utf8', env: { ...casa.env, GITHUB_STEP_SUMMARY: summary, ...extra }, windowsHide: true });
    return { code: r.status, out: `${r.stdout || ''}${r.stderr || ''}` };
  };
  return { base, cabeza, copia, correrEn };
}

// 🔴 Falla con: el guion que da «NO MEDIDA» apenas el diff no encuentra la base, sin pedirla antes (el #2706 en la cola,
//    el 12/12: el fetch del workflow recibió un 403 y la base quedó afuera)
test('T5 QualityNew_MissingBase_FetchedBySha — la base que falta se trae por su sha y se mide', (t) => {
  const { base, cabeza, correrEn } = copiaSinBase(t);
  const r = correrEn(['--base', base], { GITHUB_SHA: cabeza });
  assert.equal(r.code, 0, r.out);
  assert.doesNotMatch(r.out, /NO MEDIDA/, r.out);
  assert.match(r.out, /^::notice title=Calidad de CodeQL medida::1 hallazgo/m);
  assert.match(r.out, /^::warning file=a\.js,line=2,/m);
  // sin `--base` (el padre del commit de mezcla no se pudo leer): trae `GITHUB_SHA` con su padre y compara con ése
  const sinBase = copiaSinBase(t);
  const p = sinBase.correrEn(['--base', ''], { GITHUB_SHA: sinBase.cabeza });
  assert.equal(p.code, 0, p.out);
  assert.match(p.out, /^::notice title=Calidad de CodeQL medida::1 hallazgo/m, p.out);
});

test('T6 QualityNew_FetchRetries_ThenGivesUp — reintenta tras cada espera y recién después se rinde', () => {
  const sha = 'c3a98e2c7ace2c45f344a879b01de09660f3a295';
  const espia = (traeEnElFetch) => {
    const llamadas = [];
    const esperas = [];
    let fetches = 0;
    const git = (_root, args) => {
      llamadas.push(args[0]);
      if (args[0] === 'remote') return true;
      if (args[0] === 'fetch') {
        // pide justo ese sha, a `origin`, sin etiquetas y con la profundidad de una base
        assert.deepEqual(args, ['fetch', '--no-tags', '--depth=1', 'origin', sha]);
        fetches += 1;
        return false;
      }
      return fetches >= traeEnElFetch;   // cat-file: la base aparece después del fetch número `traeEnElFetch`
    };
    return { git, esperar: (ms) => esperas.push(ms), llamadas, esperas, fetches: () => fetches };
  };
  // el corte dura dos intentos: el tercero la trae
  const corte = espia(3);
  assert.equal(Q.traerBase('/repo', sha, { esperas: [5, 15], git: corte.git, esperar: corte.esperar }), true);
  assert.equal(corte.fetches(), 3);
  assert.deepEqual(corte.esperas, [5, 15]);
  // nunca llega: tres pedidos, dos esperas, y se rinde
  const nunca = espia(Infinity);
  assert.equal(Q.traerBase('/repo', sha, { esperas: [5, 15], git: nunca.git, esperar: nunca.esperar }), false);
  assert.equal(nunca.fetches(), 3);
  assert.deepEqual(nunca.esperas, [5, 15]);
  // ya está: ni pide ni espera
  const esta = espia(0);
  assert.equal(Q.traerBase('/repo', sha, { git: esta.git, esperar: esta.esperar }), true);
  assert.deepEqual(esta.llamadas, ['cat-file']);
  // algo que no es un sha entero (o que git leería como opción): no lo pide
  for (const raro of ['--upload-pack=x', 'main', 'c3a98e2c7']) {
    const r = espia(Infinity);
    assert.equal(Q.traerBase('/repo', raro, { git: r.git, esperar: r.esperar }), false, raro);
    assert.equal(r.fetches(), 0, raro);
    assert.deepEqual(r.esperas, [], raro);
  }
  // sin `origin`: no hay de dónde traerla, no espera
  const sinOrigen = { fetches: 0, esperas: [] };
  const git = (_root, args) => { if (args[0] === 'fetch') sinOrigen.fetches += 1; return false; };
  assert.equal(Q.traerBase('/repo', sha, { git, esperar: (ms) => sinOrigen.esperas.push(ms) }), false);
  assert.equal(sinOrigen.fetches, 0);
  assert.deepEqual(sinOrigen.esperas, []);
});

// ── historia 10.9: lo que el pedido causa en un renglón que no tocó ──

// un repo con la base y la punta que se piden (`{ archivo: texto }`; `null` borra; `mover: [de, a]` lo mueve en la punta)
function pedido(t, antes, despues, { mover } = {}) {
  const d = tmp(t);
  const g = (...a) => execFileSync('git', ['-c', 'user.email=t@example.invalid', '-c', 'user.name=t', ...a], { cwd: d, encoding: 'utf8' });
  const escribir = (x) => { for (const [f, txt] of Object.entries(x)) { if (txt === null) fs.rmSync(path.join(d, f)); else { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), txt); } } };
  g('init', '-q', '-b', 'main');
  escribir(antes);
  g('add', '-A');
  g('commit', '-q', '-m', 'base');
  const base = g('rev-parse', 'HEAD').trim();
  if (mover) { fs.mkdirSync(path.dirname(path.join(d, mover[1])), { recursive: true }); g('mv', mover[0], mover[1]); }
  escribir(despues);
  g('add', '-A');
  g('commit', '-q', '-m', 'pedido');
  return { d, base };
}
// corre el paso con las reglas del CodeQL de mentira y un SARIF del análisis entero con `enteros`
function paso(d, base, reglas, enteros = [], extra = {}) {
  const f = path.join(d, 'q.sarif');
  fs.writeFileSync(f, JSON.stringify(sarif(enteros)));
  const log = path.join(d, 'codeql.log');
  const summary = path.join(d, 'resumen.md');
  const r = spawnSync(process.execPath, [SCRIPT, '--sarif', f, '--base', base], { cwd: d, encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: summary, FAKE_SCANNER_RULES: JSON.stringify(reglas), FAKE_SCANNER_LOG: log, ...extra } });
  return { code: r.status, out: `${r.stdout || ''}${r.stderr || ''}`, llamadas: fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : [] };
}
const SIN_USO = { rule: 'js/unused-local-variable', line: 'const B =', unless: 'usar\\(B\\)', message: 'Unused variable B.' };
const avisos = (out) => out.split('\n').filter((l) => l.startsWith('::warning'));

test('QualityNew_UntouchedLine_Case2947 (10.9 T1) — borrar el renglón que leía la variable deja la declaración en rojo @story-10.9 @ac-1 @ac-2', (t) => {
  // 🔴 mutación: mirar sólo los renglones del pedido (el paso de antes): la declaración no se toca y el hallazgo no sale
  const { d, base } = pedido(t, { 'scripts/x.test.js': 'const A = 1;\nconst B = 2;\nusar(A);\nusar(B);\n' }, { 'scripts/x.test.js': 'const A = 1;\nconst B = 2;\nusar(A);\n' });
  const r = paso(d, base, [SIN_USO], [resultado('scripts/x.test.js', 2, SIN_USO.rule, SIN_USO.message)]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /^::warning file=scripts\/x\.test\.js,line=2,title=CodeQL calidad \(js\/unused-local-variable\)::Unused variable B\. \(en un renglón que el pedido no tocó: lo causa su cambio\)$/m);
  assert.match(r.out, /^::notice title=Calidad de CodeQL medida::1 hallazgo/m);
  assert.deepEqual(r.llamadas, ['create', 'analyze', 'create', 'analyze'], 'la base y la punta, cada una con su análisis');
});

test('QualityNew_SameCountInBase_NotNew (10.9 T2) — el mismo hallazgo en la base, corrido de renglón, no es nuevo @story-10.9 @ac-3', (t) => {
  const regla = { rule: 'js/unused-local-variable', line: 'const viejo =', message: 'Unused variable viejo.' };
  const { d, base } = pedido(t, { 'a.js': 'const viejo = 1;\n' }, { 'a.js': '// arriba\n// otro\nconst viejo = 1;\n' });
  const r = paso(d, base, [regla], [resultado('a.js', 3, regla.rule, regla.message)]);
  assert.equal(avisos(r.out).length, 0, r.out);
  assert.match(r.out, /medida::0 hallazgo/);
});

test('QualityNew_RenamedFile_ComparedWithBaseName (10.9 T3) — un archivo movido se compara con su nombre de la base @story-10.9 @ac-2', (t) => {
  const regla = { rule: 'js/unused-local-variable', line: 'const viejo =', message: 'Unused variable viejo.' };
  const { d, base } = pedido(t, { 'viejo/a.js': 'const viejo = 1;\nconst otro = 2;\nconst mas = 3;\n' }, { 'nuevo/a.js': 'const viejo = 1;\nconst otro = 2;\nconst mas = 3;\n// uno\n' }, { mover: ['viejo/a.js', 'nuevo/a.js'] });
  assert.deepEqual(Q.modificados(d, base), [{ antes: 'viejo/a.js', ahora: 'nuevo/a.js' }]);
  const r = paso(d, base, [regla]);
  assert.equal(avisos(r.out).length, 0, r.out);
  assert.match(r.out, /medida::0 hallazgo/);
  // un archivo nuevo no se compara: no hay con qué, y no llama a CodeQL
  const nuevo = pedido(t, { 'a.js': 'const a = 1;\n' }, { 'b.js': 'const viejo = 1;\n' });
  assert.deepEqual(Q.modificados(nuevo.d, nuevo.base), []);
  assert.deepEqual(paso(nuevo.d, nuevo.base, [regla]).llamadas, []);
});

test('QualityNew_BothPaths_AnnotatedOnce (10.9 T4) — un hallazgo de un renglón tocado que también sale por la cuenta se anota una vez @story-10.9 @ac-4', (t) => {
  const regla = { rule: 'js/unused-local-variable', line: 'const nuevo =', message: 'Unused variable nuevo.' };
  const { d, base } = pedido(t, { 'a.js': 'const a = 1;\n' }, { 'a.js': 'const a = 1;\nconst nuevo = 2;\n' });
  const r = paso(d, base, [regla], [resultado('a.js', 2, regla.rule, regla.message)]);
  assert.deepEqual(avisos(r.out), ['::warning file=a.js,line=2,title=CodeQL calidad (js/unused-local-variable)::Unused variable nuevo.']);
});

test('QualityNew_PartialAnalysisFails_NotMeasured (10.9 T5) — sin CodeQL, si falla o si pasa el tope: no medida, y sale 0 @story-10.9 @ac-5', (t) => {
  const { d, base } = pedido(t, { 'a.js': 'const a = 1;\nusar(a);\n' }, { 'a.js': 'const a = 1;\n' });
  const sin = paso(d, base, [], [], { [SCANNER_VAR]: '' });
  assert.equal(sin.code, 0);
  assert.match(sin.out, /^::warning title=Calidad de CodeQL NO MEDIDA::.*no está CodeQL/m);
  assert.doesNotMatch(sin.out, /CodeQL medida/);
  for (const paso_ of ['create', 'analyze']) {
    const falla = paso(d, base, [], [], { FAKE_SCANNER_FAIL: paso_ });
    assert.equal(falla.code, 0);
    assert.match(falla.out, /NO MEDIDA::.*el análisis de la base falló: codeql: falló a propósito/, falla.out);
  }
  // la punta también: la base sale bien y falla el análisis de la punta
  const punta = paso(d, base, [], [], { FAKE_SCANNER_FAIL: 'create', FAKE_SCANNER_FAIL_IN: `${path.sep}punta${path.sep}` });
  assert.match(punta.out, /NO MEDIDA::.*el análisis de la punta falló/, punta.out);
  // una base que git leería como opción no se usa
  assert.match(paso(d, '--output=x', []).out, /NO MEDIDA::.*la base no es un commit/);
  // el tope: dentro del proceso, con un tope corto
  const salida = [];
  t.mock.method(console, 'log', (x) => salida.push(String(x)));
  process.env.FAKE_SCANNER_SLEEP = '3000';
  try {
    Q.main(['--sarif', path.join(d, 'q.sarif'), '--base', base, '--root', d], { env: { ...process.env, GITHUB_STEP_SUMMARY: '' }, tope: 400 });
  } finally { delete process.env.FAKE_SCANNER_SLEEP; }
  assert.match(salida.join('\n'), /NO MEDIDA::.*pasó el tope de 10 minutos/);
});

test('QualityNew_AnyQualityQuery_Blocks (10.9 T17) — cualquier consulta de calidad frena en un renglón no tocado @story-10.9 @ac-6', (t) => {
  const regla = { rule: 'js/useless-assignment-to-local', line: 'x = 2;', unless: 'usar\\(x\\)', message: 'The value assigned to x here is unused.' };
  const { d, base } = pedido(t, { 'a.js': 'let x = 1;\nx = 2;\nusar(x)\n' }, { 'a.js': 'let x = 1;\nx = 2;\n' });
  const r = paso(d, base, [regla]);
  assert.match(r.out, /^::warning file=a\.js,line=2,title=CodeQL calidad \(js\/useless-assignment-to-local\)::/m, r.out);
});

test('QualityNew_OnlyTheExtraOnes_Annotated (10.9) — de una clave que sube, sólo lo que sobra; y rutas raras o minificados no dan no medida @story-10.9 @ac-2 @ac-3', (t) => {
  // uno nuevo en un renglón tocado y otro igual de antes: una sola anotación, la del tocado
  const regla = { rule: 'js/unused-local-variable', line: 'const x =', message: 'Unused variable x.' };
  const { d, base } = pedido(t, { 'a.js': 'const x = 1;\n' }, { 'a.js': 'const x = 1;\nconst x = 2;\n' });
  const r = paso(d, base, [regla], [resultado('a.js', 2, regla.rule, regla.message)]);
  assert.deepEqual(avisos(r.out), ['::warning file=a.js,line=2,title=CodeQL calidad (js/unused-local-variable)::Unused variable x.']);
  // un archivo que se llama `..x.js` se mide
  const raro = pedido(t, { '..x.js': 'const a = 1;\n' }, { '..x.js': 'const a = 2;\n' });
  assert.match(paso(raro.d, raro.base, []).out, /medida::0 hallazgo/);
  // un minificado o de terceros no se compara: CodeQL no lo extrae
  const min = pedido(t, { 'vendor/three.module.min.js': 'a=1\n', 'x/y.min.js': 'b=1\n' }, { 'vendor/three.module.min.js': 'a=2\n', 'x/y.min.js': 'b=2\n' });
  assert.deepEqual(Q.modificados(min.d, min.base), []);
});
