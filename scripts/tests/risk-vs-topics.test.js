'use strict';
// risk-vs-topics.test.js — la medición de lo que la regla de hoy marca y los temas no (scripts/tools/risk-vs-topics.js,
// @story-9.26): los cuatro casos de la historia en commits armados, un repo roto que sale «no medido» y que la
// herramienta no escribe nada.
//
// stable-data: sin red; cada prueba arma sus repos de git en una temporal, con la casa temporal y una carpeta de
// paquetes vacía (el catálogo sin los paquetes de la máquina).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const CLI = path.join(ROOT, 'scripts', 'tools', 'risk-vs-topics.js');

const temps = [];
test.after(() => {
  for (const d of temps) {
    try { execFileSync('chmod', ['-R', 'u+rwX', d]); } catch (_) { /* ya se puede borrar */ }
    fs.rmSync(d, { recursive: true, force: true });
  }
});
const tmp = (p) => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p))); temps.push(d); return d; };
const GIT_ENV = { GIT_AUTHOR_NAME: 'p', GIT_AUTHOR_EMAIL: 'p@example.com', GIT_COMMITTER_NAME: 'p', GIT_COMMITTER_EMAIL: 'p@example.com' };
const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: { ...process.env, ...GIT_ENV } }).trim();
function escribir(dir, rel, txt = 'x\n') {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), txt);
}
/** Un commit con estos archivos; devuelve su sha. */
function commit(dir, archivos, msg = 'c') {
  for (const [rel, txt] of Object.entries(archivos)) escribir(dir, rel, txt);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', msg);
  return git(dir, 'rev-parse', 'HEAD');
}
/** Un repo de git en una carpeta con este nombre, con su primer commit. */
function repo(nombre) {
  const dir = path.join(tmp('risk-vs-topics-'), nombre);
  fs.mkdirSync(dir);
  git(dir, 'init', '-q', '-b', 'main');
  commit(dir, { 'README.md': 'hola\n' }, 'base');
  return dir;
}
/** El repo de los cuatro casos: `{ dir, shas }`. */
function repoDeLosCasos() {
  const dir = repo('app');
  const shas = {
    A: commit(dir, { 'src/AuthorCard.tsx': 'export const A = 1;\n' }),
    B: commit(dir, { 'src/payment/Cobro.ts': 'export const cobro = 1;\n' }),
    C: commit(dir, { 'tests/package.json': '{}\n' }),
    D: commit(dir, { 'tests/fixtures/alta.sql': 'select 1;\n' }),
    AC: commit(dir, { 'tests/auth/package.json': '{}\n' }),
    leeme: commit(dir, { 'README.md': 'hola de nuevo\n' }),
  };
  // un merge: su rama trae un commit propio que no marca nada, y el merge mismo no se mide
  git(dir, 'checkout', '-q', '-b', 'lado');
  commit(dir, { 'docs/otra.md': 'nota\n' });
  git(dir, 'checkout', '-q', 'main');
  git(dir, 'merge', '-q', '--no-ff', '-m', 'merge', 'lado');
  shas.merge = git(dir, 'rev-parse', 'HEAD');
  return { dir, shas };
}
/** Corre la herramienta con una casa nueva y sin los paquetes de la máquina. */
function cli(args, env = {}) {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8',
    env: { ...process.env, HOME: tmp('risk-vs-topics-home-'), TYCON_PACKS_DIR: tmp('risk-vs-topics-packs-'), TYCON_PACKS_DEFAULT: 'all', ...env } });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

// 🔴 Falla con: un caso que no se cuenta, un archivo de dos casos contado en uno solo, uno de los cuatro detectores
// excluidos que tapa lo que mide, un merge medido, o un archivo que la regla de hoy no marca en la lista.
test('T1 RiskVsTopics_Casos_ABCD @story-9.26 @ac-1', () => {
  const { dir, shas } = repoDeLosCasos();
  const r = cli(['--repo', dir, '--days', '90', '--json']);
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.deepEqual(out.cuenta, { A: 2, B: 1, C: 2, D: 1, otros: 0 });
  const filas = out.casos.map((c) => [c.caso, c.archivo, c.commit]).sort();
  assert.deepEqual(filas, [
    ['A', 'src/AuthorCard.tsx', shas.A],
    ['A', 'tests/auth/package.json', shas.AC],
    ['B', 'src/payment/Cobro.ts', shas.B],
    ['C', 'tests/auth/package.json', shas.AC],
    ['C', 'tests/package.json', shas.C],
    ['D', 'tests/fixtures/alta.sql', shas.D],
  ].sort());
  assert.ok(out.casos.every((c) => c.repo === 'app'), JSON.stringify(out.casos));
  assert.ok(!r.stdout.includes('README.md'), 'un archivo que la regla de hoy no marca no aparece');
  assert.ok(!r.stdout.includes(shas.merge), 'el merge no se mide');
  // el merge limpio no lista archivos: lo que prueba que no se mide es la cuenta de commits (base, seis, el de la rama)
  assert.equal(out.repos[0].commits, 8, 'el merge no cuenta como commit medido');
  assert.deepEqual(out.noMedidos, []);
  assert.deepEqual(out.repos.map((x) => [x.repo, x.medido]), [['app', true]]);
  // sin --json, el informe dice la cuenta por caso y el archivo de cada uno
  const texto = cli(['--repo', dir]);
  assert.equal(texto.status, 0, texto.stderr);
  for (const s of ['src/AuthorCard.tsx', 'src/payment/Cobro.ts', 'tests/package.json', 'tests/fixtures/alta.sql', shas.A.slice(0, 7)]) assert.ok(texto.stdout.includes(s), s);
  assert.match(texto.stdout, /otros: 0/);
});

// 🔴 Falla con: un repo roto que tapa a los demás, que sale callado, o un archivo que la regla de hoy no pudo decidir
// contado como caso.
test('T2 RiskVsTopics_RepoRoto_NoMedido @story-9.26 @ac-2', () => {
  const sano = repoDeLosCasos().dir;
  const noGit = tmp('risk-vs-topics-nogit-');
  const r = cli(['--repo', noGit, '--repo', sano, '--json']);
  assert.equal(r.status, 2, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.deepEqual(out.repos.map((x) => [x.repo, x.medido]), [[path.basename(noGit), false], ['app', true]]);
  assert.equal(out.noMedidos.length, 1);
  assert.equal(out.noMedidos[0].repo, path.basename(noGit));
  assert.match(out.noMedidos[0].motivo, /\S/);
  assert.equal(out.cuenta.A, 2, 'el sano se mide igual');
  assert.match(cli(['--repo', noGit, '--repo', sano]).stderr, /no medido/);
  // una subcarpeta de un clon no es un clon: la regla de hoy y los detectores mirarían otra raíz
  fs.mkdirSync(path.join(sano, 'src', 'sub'), { recursive: true });
  const sub = cli(['--repo', path.join(sano, 'src', 'sub'), '--json']);
  assert.equal(sub.status, 2, sub.stderr);
  const os2 = JSON.parse(sub.stdout);
  assert.deepEqual(os2.repos.map((x) => x.medido), [false]);
  assert.match(os2.noMedidos[0].motivo, /no es la raíz/);
  // el mismo clon dos veces (también por un enlace simbólico) se mide una sola vez
  const enlace = path.join(tmp('risk-vs-topics-enlace-'), 'enlace');
  fs.symlinkSync(sano, enlace);
  const dos = JSON.parse(cli(['--repo', sano, '--repo', path.join(sano, 'src', '..'), '--repo', enlace, '--json']).stdout);
  assert.equal(dos.repos.length, 1, JSON.stringify(dos.repos));
  assert.equal(dos.cuenta.A, 2);
  // en un disco que no distingue mayúsculas ni la forma del acento (macOS, Windows), el clon escrito de otra forma es
  // el mismo clon: se mide, no sale «no es la raíz»
  const otraCaja = sano.toUpperCase();
  if (otraCaja !== sano && fs.existsSync(otraCaja)) {
    const c = cli(['--repo', otraCaja, '--json']);
    assert.equal(c.status, 0, c.stdout + c.stderr);
    assert.deepEqual(JSON.parse(c.stdout).repos.map((x) => x.medido), [true]);
  }
  const conAcento = repo('an\u0303o');   // en el disco, la forma descompuesta
  const compuesta = conAcento.normalize('NFC');
  if (compuesta !== conAcento && fs.existsSync(compuesta)) {
    const c = cli(['--repo', compuesta, '--json']);
    assert.equal(c.status, 0, c.stdout + c.stderr);
    assert.deepEqual(JSON.parse(c.stdout).repos.map((x) => x.medido), [true]);
    const ambas = JSON.parse(cli(['--repo', conAcento, '--repo', compuesta, '--json']).stdout);
    assert.equal(ambas.repos.length, 1, 'las dos formas del acento son el mismo clon');
  }
  // la regla de hoy no puede decidir: el archivo sale «no medido» con su motivo, nunca como caso
  if (process.getuid && process.getuid() !== 0) {
    const dir = repo('cerrado');
    commit(dir, { '.tycon/advisors.yaml': 'x: 1\n' });
    const sha = commit(dir, { 'tests/package.json': '{}\n' });
    fs.chmodSync(path.join(dir, '.tycon', 'advisors.yaml'), 0o000);
    const c = cli(['--repo', dir, '--json']);
    assert.equal(c.status, 2, c.stderr);
    const o = JSON.parse(c.stdout);
    assert.ok(!o.casos.some((x) => x.archivo === 'tests/package.json'), JSON.stringify(o.casos));
    const nm = o.noMedidos.find((x) => x.archivo === 'tests/package.json');
    assert.ok(nm, JSON.stringify(o.noMedidos));
    assert.deepEqual([nm.repo, nm.commit], ['cerrado', sha]);
    assert.match(nm.motivo, /advisors\.yaml/);
  }
});

// 🔴 Falla con: el nombre de la carpeta con acento de T2 escrito con los bytes de la forma descompuesta (un editor que
// normaliza el archivo lo deja en la compuesta y T2 pasa sin probar nada), o T2 que no ve que falta `realpathSync.native`
// en la herramienta: sin él, el clon escrito con la otra forma del acento sale «no es la raíz».
test('T7 RiskVsTopics_AcentoConEscape @story-9.20 @ac-7', () => {
  const fuente = fs.readFileSync(__filename);
  const tilde = String.fromCharCode(0x303);
  assert.ok(!fuente.includes(Buffer.from(`n${tilde}`)), 'el nombre de la carpeta va con su escape, no con los bytes crudos');
  assert.ok(fuente.includes(Buffer.from(`repo('an${String.fromCharCode(92)}u0303o')`)), 'T2 arma la carpeta con el escape a la vista');
  const conAcento = repo(`an${tilde}o`);
  const compuesta = conAcento.normalize('NFC');
  if (compuesta === conAcento || !fs.existsSync(compuesta)) return;   // un disco que distingue las dos formas: no aplica
  // la herramienta con `realpathSync.native` cambiado por `realpathSync`, sin tocar el archivo
  const sinArreglo = path.join(tmp('risk-vs-topics-mutante-'), 'sin-native.js');
  fs.writeFileSync(sinArreglo, "const fs = require('fs'); fs.realpathSync.native = fs.realpathSync;\n");
  const r = spawnSync(process.execPath, ['-r', sinArreglo, CLI, '--repo', compuesta, '--json'], { encoding: 'utf8',
    env: { ...process.env, HOME: tmp('risk-vs-topics-home-'), TYCON_PACKS_DIR: tmp('risk-vs-topics-packs-'), TYCON_PACKS_DEFAULT: 'all' } });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(JSON.parse(r.stdout).noMedidos[0].motivo, /no es la raíz/);
});

// 🔴 Falla con: la herramienta que escribe algo en el repo que mide.
test('T3 RiskVsTopics_NoEscribe @story-9.26 @ac-1', () => {
  const { dir } = repoDeLosCasos();
  const foto = () => {
    const lista = [];
    const recorrer = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        // .git queda afuera: el propio `git status` de la foto puede refrescar su índice
        if (e.isDirectory()) { if (e.name !== '.git') recorrer(p); continue; }
        const st = fs.statSync(p);
        lista.push([path.relative(dir, p), st.size, st.mtimeMs]);
      }
    };
    recorrer(dir);
    return { lista: lista.sort(), status: git(dir, 'status', '--porcelain', '--ignored'), refs: git(dir, 'for-each-ref'),
      objetos: git(dir, 'count-objects', '-v'), config: git(dir, 'config', '--local', '--list') };
  };
  const antes = foto();
  assert.equal(cli(['--repo', dir, '--json']).status, 0);
  assert.equal(cli(['--repo', dir]).status, 0);
  assert.deepEqual(foto(), antes);
});

// 🔴 Falla con: un archivo que un detector no pudo leer, o un tema de un paquete que no entra, que la herramienta calla y
// sale 0: lo que no se midió nunca sale como cero.
test('T19 RiskVsTopics_AvisosDeLosTemas_NoMedido @story-9.26 @ac-2', () => {
  // un paquete cuyos temas no entran: la cuenta del repo no está medida
  const packs = tmp('risk-vs-topics-roto-');
  fs.mkdirSync(path.join(packs, 'malo', 'agents'), { recursive: true });
  fs.writeFileSync(path.join(packs, 'malo', 'agents', 'rev-malo.md'), '---\nname: rev-malo\n---\n# rev-malo\n');
  fs.writeFileSync(path.join(packs, 'malo', 'pack.json'), JSON.stringify({ name: 'malo', description: 'paquete de la prueba',
    reviewers: [{ agent: 'rev-malo', group: 'base', when: { detection: 'csModified' }, surface: { paths: ['**/*.cs'] }, depth: 'lean', prefixes: ['MAL'] }],
    topics: [{ id: 'database', name: 'Otra base' }] }));
  const { dir } = repoDeLosCasos();
  const r = cli(['--repo', dir, '--json'], { TYCON_PACKS_DIR: packs });
  assert.equal(r.status, 2, r.stderr);
  const o = JSON.parse(r.stdout);
  assert.ok(o.noMedidos.some((x) => x.repo === 'app' && /malo/.test(x.motivo)), JSON.stringify(o.noMedidos));
  assert.match(cli(['--repo', dir], { TYCON_PACKS_DIR: packs }).stderr, /no medido: app: .*malo/);
  // un pipeline que el detector de producción no pudo leer: sale «no medido» con su commit
  if (process.getuid && process.getuid() !== 0) {
    const cerrado = repo('pipes');
    const sha = commit(cerrado, { 'azure-pipelines.yml': 'trigger: none\n' });
    fs.chmodSync(path.join(cerrado, 'azure-pipelines.yml'), 0o000);
    const c = cli(['--repo', cerrado, '--json']);
    assert.equal(c.status, 2, c.stderr);
    const nm = JSON.parse(c.stdout).noMedidos.find((x) => x.commit === sha);
    assert.ok(nm, c.stdout);
    assert.match(nm.motivo, /azure-pipelines\.yml/);
  }
});

// 🔴 Falla con (T-819): un commit que trae el árbol entero mide el mismo archivo una vez por renglón y tarda minutos; o la
// medida que, por ir más rápido, deja de ver el renglón que marca (o marca un archivo que ningún tema mira).
test('T20 RiskVsTopics_UnaPreguntaPorArchivo_NoPorRenglon @T-819', () => {
  const LIB = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib');
  const { medirRepo } = require(CLI);
  const SS = require(path.join(LIB, 'source-signals.js'));
  const previas = {};
  // el paquete go trae detectores que leen renglones
  const entorno = { HOME: tmp('risk-vs-topics-home-'), TYCON_PACKS_DIR: path.join(ROOT, 'packs'), TYCON_PACKS_DEFAULT: 'go' };
  for (const [k, v] of Object.entries(entorno)) { previas[k] = process.env[k]; process.env[k] = v; }
  const original = SS.esDePrueba;
  let preguntas = 0;
  SS.esDePrueba = (rel) => { preguntas++; return original(rel); };
  try {
    const medir = (renglones) => {
      const dir = repo('muchos');
      const relleno = 'var x = 1\n'.repeat(renglones);
      commit(dir, {
        // la regla de hoy marca los tres por su ruta; al segundo lo marca un tema por su último renglón
        'src/auth/vacio.go': relleno,
        'src/auth/consulta.go': `${relleno}q := "SELECT name FROM users WHERE user_id = 1"\n`,
        'tests/auth/consulta.go': `${relleno}q := "SELECT name FROM users WHERE user_id = 1"\n`,
      });
      preguntas = 0;
      const r = medirRepo(dir);
      assert.deepEqual(r.noMedidos, []);
      return { preguntas, archivos: r.casos.map((c) => c.archivo).sort() };
    };
    const pocos = medir(5);
    const muchos = medir(3000);
    assert.deepEqual(muchos.archivos, pocos.archivos);
    assert.ok(pocos.archivos.includes('src/auth/vacio.go'), JSON.stringify(pocos.archivos));
    assert.ok(!pocos.archivos.includes('src/auth/consulta.go'), 'el renglón del final lo marca un tema');
    assert.equal(muchos.preguntas, pocos.preguntas, 'lo que se pregunta no crece con los renglones');
  } finally {
    SS.esDePrueba = original;
    for (const [k, v] of Object.entries(previas)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});

/**
 * Lo que midió la herramienta en `dir`, con todo medido: la cuenta de commits y `[caso, archivo, commit]` de cada caso.
 * Corre con los modos apagados y con los modos prendidos, con las fechas puestas acá, y tiene que dar lo mismo.
 */
function medido(dir, env = {}) {
  const { llave } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'tests', 'lib', 'mode-run.js'));
  const [apagados, prendidos] = [false, true].map((prendida) => {
    const r = cli(['--repo', dir, '--json'], { ...env, ...llave({ dir: tmp('risk-vs-topics-modos-'), prendida }) });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const out = JSON.parse(r.stdout);
    return { commits: out.repos[0].commits, casos: out.casos.map((c) => [c.caso, c.archivo, c.commit]).sort() };
  });
  assert.deepEqual(prendidos, apagados, 'la medición no depende de los modos');
  return apagados;
}

// 🔴 Falla con: un renombrado contado por la ruta que dejó, o por las dos.
test('T1b RiskVsTopics_Renombrado_PorSuRutaNueva @story-9.26 @ac-1', () => {
  const dir = repo('app');
  const alta = commit(dir, { 'src/cobro.ts': 'export const cobro = 1;\n', 'src/AuthorCard.tsx': 'export const A = 1;\n' });
  // uno entra a una ruta que la regla de hoy marca y el otro sale de una
  fs.mkdirSync(path.join(dir, 'src', 'payment'));
  git(dir, 'mv', 'src/cobro.ts', 'src/payment/cobro.ts');
  git(dir, 'mv', 'src/AuthorCard.tsx', 'src/Tarjeta.tsx');
  git(dir, 'commit', '-q', '-m', 'renombra');
  const renombra = git(dir, 'rev-parse', 'HEAD');
  assert.match(git(dir, 'show', '--format=', '--name-status', '-M', renombra), /^R100\tsrc\/AuthorCard\.tsx\tsrc\/Tarjeta\.tsx\nR100\tsrc\/cobro\.ts\tsrc\/payment\/cobro\.ts$/, 'para git son dos renombrados');
  assert.deepEqual(medido(dir).casos, [['A', 'src/AuthorCard.tsx', alta], ['B', 'src/payment/cobro.ts', renombra]]);
});

// 🔴 Falla con: sacar los archivos de los renglones del cambio. Un binario no trae ninguno, y se perdería sin decirlo.
test('T1c RiskVsTopics_Binario_PorSuRuta @story-9.26 @ac-1', () => {
  const dir = repo('app');
  const binario = (n) => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, n, 0, 0xff]);
  const alta = commit(dir, { 'src/payment/logo.png': binario(1), 'docs/foto.png': binario(1) });
  const cambio = commit(dir, { 'src/payment/logo.png': binario(2) });
  assert.match(git(dir, 'show', '--format=', '--numstat', cambio), /^-\t-\tsrc\/payment\/logo\.png$/, 'para git es un binario');
  assert.deepEqual(medido(dir).casos, [['B', 'src/payment/logo.png', alta], ['B', 'src/payment/logo.png', cambio]].sort());
});

// 🔴 Falla con: saltear el primer commit, o compararlo con un padre que no tiene: sus archivos y sus renglones salen de
// compararlo contra el árbol vacío. También con perderlos, sin decirlo, donde git no muestra el primer commit.
test('T1d RiskVsTopics_PrimerCommit_ContraElArbolVacio @story-9.26 @ac-1', () => {
  const dir = path.join(tmp('risk-vs-topics-'), 'app');
  fs.mkdirSync(dir);
  git(dir, 'init', '-q', '-b', 'main');
  // la regla de hoy marca los dos por su ruta; al segundo lo marca un tema del paquete go, por un renglón
  const primero = commit(dir, { 'src/auth/vacio.go': 'var x = 1\n', 'src/auth/consulta.go': 'q := "SELECT name FROM users WHERE user_id = 1"\n' });
  assert.equal(git(dir, 'rev-list', '--count', 'HEAD'), '1');
  // con log.showroot en false, git no muestra los archivos del primer commit: la medición da lo mismo
  for (const muestra of ['true', 'false']) {
    git(dir, 'config', 'log.showroot', muestra);
    assert.deepEqual(medido(dir, { TYCON_PACKS_DIR: path.join(ROOT, 'packs'), TYCON_PACKS_DEFAULT: 'go' }), { commits: 1, casos: [['A', 'src/auth/vacio.go', primero]] }, `log.showroot=${muestra}`);
  }
});
