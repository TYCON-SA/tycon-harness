#!/usr/bin/env node
'use strict';
// sibling-copies.test.js — una historia de un producto de tres repos que trabaja en copias aparte
// (`<Repo>--wt-<nombre>`, las que arma scripts/tools/tycon-worktree.sh) y declara sus archivos como
// `<RepoHermano>/archivo`.
//
//   C1-C2  la comparación con main ubica el archivo en la copia del hermano con el mismo sufijo, escrito como
//          `<Hermano>/x` o como `../<Hermano>/x`: no pide exención por «sin repo»
//   C3     un hermano sin copia con ese sufijo sigue como hoy: sin repo
//   C4     una carpeta con el sufijo que NO es una copia del hermano (otro repo con ese nombre) no cuenta
//   C4b    tampoco una carpeta suelta con el sufijo que comparte el `.git` del hermano sin ser raíz de repo
//   C6b    sin copias, `../<Hermano>/x` también se ubica en el repo hermano
//   C5     la copia del hermano con OTRO sufijo no cuenta
//   C6     sin copias: `<Hermano>/x` se ubica en el repo hermano de la corrida con ese nombre
//   C7     una ruta de hermano mal escrita (`//`, `a/../`) se normaliza: un comando que cambió no pasa sin compararse
//   M1     el control del commit calcula la matriz sobre una copia temporal de la historia: encuentra la carpeta de
//          los repos igual que la matriz del pipeline, aunque la historia no viva bajo `specs/`
//
// Correr: node --test skills/tycon-pipeline/scripts/tests/sibling-copies.test.js < /dev/null

const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const cp = () => require(path.join(SCRIPTS, 'lib', 'compare-previous.js'));
const rm = () => require(path.join(SCRIPTS, 'runtime-matrix.js'));
const { mismaHistoria } = require(path.join(SCRIPTS, 'lib', 'same-story.js'));

const tmpDirs = [];
function tmp(prefix) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  tmpDirs.push(d);
  return d;
}
after(() => { for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true }); });

const FECHA = '2026-01-01T10:00:00';
const GIT_ENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_AUTHOR_DATE: FECHA, GIT_COMMITTER_DATE: FECHA };
// sin conversión de finales de línea: con `core.autocrlf=true`, lo que trae Git para Windows, una copia baja con `\r\n` y los
// casos que cambian un renglón de la historia no lo encuentran
const git = (dir, ...args) => execFileSync('git', ['-C', dir, '-c', 'core.autocrlf=false', '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...args],{ env: GIT_ENV, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });

// Un comando con dos subcomandos: el cambio cae en `build`.
const CLI = ['#!/usr/bin/env node', "'use strict';", 'const sub = process.argv[2];', 'switch (sub) {', "  case 'build':", "    console.log('armado');", '    break;', '  default:', "    console.log('uso');", '}', ''].join('\n');
const CLI_CAMBIADO = CLI.replace("console.log('armado');", "console.log('armado!');");

function escribir(dir, archivos) {
  for (const [rel, txt] of Object.entries(archivos)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), txt);
  }
}
/** Un repo con `main` y esos archivos commiteados. */
function repo(dir, archivos) {
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  escribir(dir, archivos);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'main');
  return dir;
}
/** La copia `<repo>--wt-<sufijo>` en su rama, como la arma tycon-worktree.sh. */
function copia(base, sufijo) {
  const destino = `${base}--wt-${sufijo}`;
  git(base, 'worktree', 'add', '-q', '-b', `wt/${sufijo}`, destino);
  return destino;
}

function historia(dir, archivos) {
  const p = path.join(dir, 'stories', 'story-1.1-fixture.md');
  escribir(dir, { 'stories/story-1.1-fixture.md': ['---', 'story: 1.1', 'status: in-progress', 'files_to_modify:', ...archivos.map((a) => `  - ${a}`), '---', '', '# Historia 1.1', ''].join('\n') });
  return p;
}

/**
 * El producto: `Prod` (historias), `ProdForms` (formularios: un comando y una configuración de pruebas) y `ProdBack`.
 * Con `sufijo`, la historia y los formularios trabajan en sus copias; el cambio al comando, sin commitear.
 */
function producto({ sufijo = 'x' } = {}) {
  const raiz = tmp('sibling-copies-');
  const prod = repo(path.join(raiz, 'Prod'), { 'README.md': 'prod\n' });
  const forms = repo(path.join(raiz, 'ProdForms'), { 'build-form.js': CLI, 'operador/jest.config.cjs': 'module.exports = {};\n' });
  const back = repo(path.join(raiz, 'ProdBack'), { 'tool.js': CLI });
  const prodCopia = sufijo ? copia(prod, sufijo) : prod;
  const formsCopia = sufijo ? copia(forms, sufijo) : forms;
  fs.writeFileSync(path.join(formsCopia, 'build-form.js'), CLI_CAMBIADO);
  fs.writeFileSync(path.join(formsCopia, 'operador', 'jest.config.cjs'), 'module.exports = { verbose: true };\n');
  return { raiz, prod, forms, back, prodCopia, formsCopia };
}

const resumen = (r) => ({ candidatos: r.candidatos.map((c) => [c.archivo, c.repo]), sinRepo: r.sinRepo.map((s) => s.archivo) });

test('C1 copias --wt-x: «ProdForms/build-form.js» se ubica en ProdForms--wt-x y no pide exención', () => {
  const P = producto();
  const storyPath = historia(P.prodCopia, ['ProdForms/build-form.js', 'ProdForms/operador/jest.config.cjs']);
  const r = resumen(cp().candidatos({ storyPath, repos: [P.prodCopia, P.formsCopia] }));
  assert.deepStrictEqual(r.sinRepo, [], 'ningún archivo queda «sin repo»');
  // el comando es candidato (se compara con main); la configuración de pruebas no es un comando
  assert.deepStrictEqual(r.candidatos, [['build-form.js', P.formsCopia]]);
});

test('C2 copias --wt-x: «../ProdForms/build-form.js» también va a la copia, no al repo base', () => {
  const P = producto();
  const storyPath = historia(P.prodCopia, ['../ProdForms/build-form.js']);
  const r = resumen(cp().candidatos({ storyPath, repos: [P.prodCopia, P.formsCopia] }));
  assert.deepStrictEqual(r, { candidatos: [['build-form.js', P.formsCopia]], sinRepo: [] });
});

test('C3 un hermano sin copia --wt-x sigue como hoy: sin repo', () => {
  const P = producto();
  const storyPath = historia(P.prodCopia, ['ProdBack/tool.js']);
  const r = resumen(cp().candidatos({ storyPath, repos: [P.prodCopia, P.formsCopia] }));
  assert.deepStrictEqual(r, { candidatos: [], sinRepo: ['ProdBack/tool.js'] });
});

test('C4 una carpeta ProdBack--wt-x que no es copia de ProdBack no cuenta (sufijo falseado)', () => {
  const P = producto();
  // otro repo, con el archivo igual a main: si contara, el comando no sería candidato y no se pediría nada
  const falsa = repo(path.join(P.raiz, 'ProdBack--wt-x'), { 'tool.js': CLI });
  const storyPath = historia(P.prodCopia, ['ProdBack/tool.js']);
  const r = resumen(cp().candidatos({ storyPath, repos: [P.prodCopia, P.formsCopia, falsa] }));
  assert.deepStrictEqual(r, { candidatos: [], sinRepo: ['ProdBack/tool.js'] });
});

test('C5 la copia de ProdForms con otro sufijo (--wt-y) no cuenta para una historia en --wt-x', () => {
  const P = producto();
  const ajena = copia(P.forms, 'y');
  const storyPath = historia(P.prodCopia, ['ProdForms/build-form.js']);
  const r = resumen(cp().candidatos({ storyPath, repos: [P.prodCopia, ajena] }));
  assert.deepStrictEqual(r, { candidatos: [], sinRepo: ['ProdForms/build-form.js'] });
});

test('C6 sin copias: «ProdForms/build-form.js» se ubica en el repo hermano de la corrida', () => {
  const P = producto({ sufijo: null });
  const storyPath = historia(P.prod, ['ProdForms/build-form.js']);
  const r = resumen(cp().candidatos({ storyPath, repos: [P.prod, P.forms] }));
  assert.deepStrictEqual(r, { candidatos: [['build-form.js', P.forms]], sinRepo: [] });
});

test('C4b una carpeta ProdBack--wt-x que comparte .git con ProdBack sin ser raíz de repo no cuenta', () => {
  // la carpeta de los repos es ella misma un repo, y ProdBack y ProdBack--wt-x son carpetas sueltas adentro
  // (el comando, sin commitear: si la carpeta suelta contara, el archivo quedaría «ubicado» y no pediría nada)
  const raiz = repo(tmp('sibling-copies-padre-'), { 'ProdBack/.keep': '', 'ProdBack--wt-x/.keep': '' });
  const prodCopia = copia(repo(path.join(tmp('sibling-copies-'), 'Prod'), { 'README.md': 'prod\n' }), 'x');
  const suelta = path.join(raiz, 'ProdBack--wt-x');
  fs.writeFileSync(path.join(suelta, 'tool.js'), CLI_CAMBIADO);
  const storyPath = historia(prodCopia, ['ProdBack/tool.js']);
  const r = resumen(cp().candidatos({ storyPath, repos: [prodCopia, suelta] }));
  assert.deepStrictEqual(r, { candidatos: [], sinRepo: ['ProdBack/tool.js'] });
});

test('C6b sin copias: «../ProdForms/build-form.js» se ubica en el repo hermano', () => {
  const P = producto({ sufijo: null });
  const storyPath = historia(P.prod, ['../ProdForms/build-form.js']);
  const r = resumen(cp().candidatos({ storyPath, repos: [P.prod, P.forms] }));
  assert.deepStrictEqual(r, { candidatos: [['build-form.js', P.forms]], sinRepo: [] });
});

test('C7 una ruta de hermano mal escrita («ProdForms//x», «ProdForms/a/../x») se compara igual: no pasa sin frenar', () => {
  const P = producto();
  for (const ruta of ['ProdForms//build-form.js', 'ProdForms/operador/../build-form.js']) {
    const storyPath = historia(P.prodCopia, [ruta]);
    const r = resumen(cp().candidatos({ storyPath, repos: [P.prodCopia, P.formsCopia] }));
    assert.deepStrictEqual(r, { candidatos: [['build-form.js', P.formsCopia]], sinRepo: [] }, ruta);
  }
});

test('M1 la matriz sobre la copia temporal del commit encuentra la carpeta de los repos, como la del pipeline', () => {
  const P = producto();
  escribir(P.prodCopia, { '.advisors/dod-runtime/.keep': '' });
  const storyPath = historia(P.prodCopia, ['ProdForms/build-form.js']);
  fs.appendFileSync(storyPath, ['## Acceptance Criteria', '', '1. **Given** un formulario, **Then** se arma.', ''].join('\n'));
  const delPipeline = rm().compute({ storyPath });
  // lo que hace el control del commit: el contenido staged en una carpeta temporal, con la ruta real y el repo aparte
  const copiaTmp = path.join(tmp('sibling-copies-staged-'), path.basename(storyPath));
  fs.copyFileSync(storyPath, copiaTmp);
  const delCommit = rm().compute({ storyPath: copiaTmp, keyStoryPath: storyPath, workspaceRoot: null, repoRoot: rm().discoverRepoRoot(storyPath) });
  assert.strictEqual(delPipeline.wsRoot, P.raiz);
  assert.strictEqual(delCommit.wsRoot, delPipeline.wsRoot);
  const noLeido = (m) => (m.warnings || []).filter((w) => /^No pude leer ProdForms\//.test(w));
  assert.deepStrictEqual(noLeido(delCommit), noLeido(delPipeline));
  assert.deepStrictEqual(noLeido(delCommit), []);
});

// La historia se lee del clon compartido en `main` y el código vive en la copia de la ejecución, la del marcador. Con el
// checkout del hermano en `main`, al día y limpio, la búsqueda por rama elegía ese checkout, que no tiene el código de la
// historia: «No pude leer» y ninguna evidencia contaba.
test('E1 la copia de la ejecución gana sobre el checkout del hermano en main', () => {
  const raiz = tmp('sibling-copies-run-');
  const prod = repo(path.join(raiz, 'Prod'), { '.tycon/advisors.yaml': 'evidence:\n  companion_repos:\n    - ProdForms\n', '.advisors/dod-runtime/.keep': '' });
  const forms = repo(path.join(raiz, 'ProdForms'), { 'build-form.js': CLI });
  const formsCopia = copia(forms, 'corrida');
  escribir(formsCopia, { 'nuevo.js': 'lo de la historia\n', 'sub/x.js': 'x\n' });
  const storyPath = historia(prod, ['ProdForms/nuevo.js']);
  fs.appendFileSync(storyPath, ['## Acceptance Criteria', '', '1. **Given** un formulario, **Then** se arma.', ''].join('\n'));
  const noLeido = (m) => (m.warnings || []).filter((w) => /^No pude leer ProdForms\/nuevo\.js/.test(w));
  // sin la copia de la ejecución, como hoy: el checkout en main no tiene el archivo
  assert.strictEqual(noLeido(rm().compute({ storyPath })).length, 1);
  const conCopia = rm().compute({ storyPath, codeRepo: formsCopia });
  assert.deepStrictEqual(noLeido(conCopia), [], JSON.stringify(conCopia.warnings));
  assert.ok(conCopia.warnings.some((w) => w.includes(formsCopia) && /copia de la ejecución/.test(w)), JSON.stringify(conCopia.warnings));
  // una carpeta de la copia (no su raíz) también es la copia
  assert.deepStrictEqual(noLeido(rm().compute({ storyPath, codeRepo: path.join(formsCopia, 'sub') })), []);
  // el código de otro repo no es una copia del hermano: no cambia nada
  const otro = repo(path.join(raiz, 'Otro'), { 'nuevo.js': 'x\n' });
  assert.strictEqual(noLeido(rm().compute({ storyPath, codeRepo: otro })).length, 1);
  // el marcador de la misma historia da la copia aunque la ejecución no tenga tandas; el de otra historia, no
  assert.deepStrictEqual(rm().opcionesDeTandaDelMarcador({ storyPath, repoPath: formsCopia }, storyPath), { batch: null, codeRepo: formsCopia });
  assert.deepStrictEqual(rm().opcionesDeTandaDelMarcador({ storyPath: path.join(prod, 'otra.md'), repoPath: formsCopia }, storyPath), { batch: null });
});

/**
 * Una historia en `main` con un criterio, y su hermano `Back` (y los que se pidan) con `src/viejo.js` commiteado. `humo()`
 * anota una evidencia en vivo del criterio, posterior al código; `casa(marcador)` arma la carpeta de una sesión.
 */
function conEvidencia({ declarados, hermanos = ['../Back'], id = '1.1', frontmatter = [] }) {
  const raiz = tmp('sibling-copies-evidence-');
  // stable-data: la hora real a propósito. La evidencia se compara con la fecha de los archivos en el disco, y los que la
  // prueba no fecha llevan la de ahora: con una hora fija serían siempre posteriores a la evidencia.
  const ahora = Math.floor(Date.now() / 1000) - 3600;
  const enFecha = (dir, mensaje, seg) => {
    git(dir, 'add', '-A');
    execFileSync('git', ['-C', dir, 'commit', '-q', '-m', mensaje], { env: { ...GIT_ENV, GIT_AUTHOR_DATE: `${seg} +0000`, GIT_COMMITTER_DATE: `${seg} +0000` }, stdio: ['ignore', 'pipe', 'pipe'] });
  };
  for (const n of new Set(hermanos.map((h) => h.split('/')[1]))) repo(path.join(raiz, n), { 'src/viejo.js': 'v1\n', 'fe/viejo.js': 'v1\n' });
  const prod = repo(path.join(raiz, 'Prod'), { '.tycon/advisors.yaml': `evidence:\n  companion_repos:\n${hermanos.map((h) => `    - ${h}\n`).join('')}` });
  const storyPath = path.join(prod, 'stories', 'story-fixture.md');
  escribir(prod, { 'stories/story-fixture.md': ['---', `story: ${id}`, 'status: in-progress', 'files_to_modify:', ...declarados.map((d) => `  - ${d}`), ...frontmatter, '---', '',
    '## Acceptance Criteria', '', '1. **Given** algo, **When** pasa, **Then** resultado.', '', '### Tests', '',
    '| ID | Test | AC | Nivel | Escenario | Esperado |', '|---|---|---|---|---|---|', '| E1 | `curl la pantalla` | 1 | e2e | x | y |', ''].join('\n') });
  enFecha(prod, 'historia', ahora - 900);
  const gatesLog = path.join(raiz, 'gates.log');
  const fechar = (abs, seg) => fs.utimesSync(abs, seg, seg);
  return {
    raiz, prod, back: path.join(raiz, 'Back'), storyPath, gatesLog, ahora, enFecha, fechar,
    /** `anclas`: lo que el humo anota de cada hermano, igual en el registro y en el espejo, como lo deja smoke-run.sh. */
    humo(anclas = null, enRepo = prod, cmd = 'curl -s http://localhost:5000/pantalla') {
      const dodDir = path.join(enRepo, '.advisors', 'dod-runtime');
      fs.mkdirSync(dodDir, { recursive: true });
      require('./lib/smoke-ledger-line.js').append({ dodDir, gatesLog, story: id, acs: [1], ts: new Date((ahora - 50) * 1000).toISOString().replace(/\.\d+Z$/, 'Z'), cmd, mirror: true });
      if (anclas) {
        const registro = path.join(dodDir, fs.readdirSync(dodDir).find((n) => /smoke-ledger\.jsonl$/.test(n)));
        const conAnclas = (archivo, poner) => fs.writeFileSync(archivo, fs.readFileSync(archivo, 'utf8').trim().split('\n').map((l) => JSON.stringify(poner(JSON.parse(l)))).join('\n') + '\n');
        conAnclas(registro, (l) => ({ ...l, target: { ...(l.target || {}), hermanos: anclas } }));
        conAnclas(gatesLog, (l) => ({ ...l, hermanos: anclas }));
      }
      enFecha(enRepo, 'evidencia', ahora - 45);
    },
    /** La copia `Back--wt-x` con `rel` nuevo, commiteado antes de la evidencia. */
    copiaConCodigo(rel) {
      const c = copia(path.join(raiz, 'Back'), 'x');
      escribir(c, { [rel]: 'lo de la historia\n' });
      enFecha(c, 'lo de la historia', ahora - 300);
      fechar(path.join(c, rel), ahora - 300);
      return c;
    },
    calcular: (extra = {}) => rm().compute({ storyPath, gatesLogPath: gatesLog, testsResults: [], ...extra }),
    casa(marcador) {
      const home = path.join(raiz, 'casa');
      const estado = require(path.join(SCRIPTS, 'lib', 'state-dir.js')).stateDir(home);
      fs.mkdirSync(path.join(estado, 'active'), { recursive: true });
      if (fs.existsSync(gatesLog)) fs.copyFileSync(gatesLog, path.join(estado, 'gates.log'));
      fs.writeFileSync(path.join(estado, 'active', 'lab-sesion.json'), JSON.stringify({ sessionId: 'lab-sesion', storyId: id, storyPath, ...marcador }));
      const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: 'lab-sesion' };
      delete env.TYCON_SESSION_ID; delete env.CODEX_SESSION_ID;
      const correr = (...args) => spawnSync(process.execPath, [path.join(SCRIPTS, 'runtime-matrix.js'), '--story', storyPath, '--no-write', ...args], { encoding: 'utf8', env });
      // como lo llaman smoke-run.sh y e2e-gate.sh
      correr.anclas = (historia = id) => {
        const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'lib', 'companion-repos.js'), 'anchors', prod, historia], { encoding: 'utf8', env });
        assert.strictEqual(r.status, 0, r.stderr);
        return JSON.parse(r.stdout);
      };
      return correr;
    },
  };
}
const sinLeer = (m) => (m.warnings || []).filter((w) => /^No pude leer /.test(w));

// 🔴 Falla con: la copia de la ejecución se toma sin mirar si tiene trabajo propio. En una copia vieja todos los archivos son
// anteriores a la evidencia, y la que ya había vencido en main volvía a contar.
test('E2 una copia vieja, sin trabajo propio, no revive evidencia vencida', () => {
  const P = conEvidencia({ declarados: ['src/viejo.js'] });
  const vieja = copia(P.back, 'vieja');
  P.fechar(path.join(vieja, 'src/viejo.js'), P.ahora - 500);
  P.humo();
  escribir(P.back, { 'src/viejo.js': 'v2\n' });
  P.enFecha(P.back, 'cambio posterior a la evidencia', P.ahora + 100);
  assert.notStrictEqual(P.calcular().perAc[1].verdict, 'RUNTIME');
  const conVieja = P.calcular({ codeRepo: vieja });
  assert.notStrictEqual(conVieja.perAc[1].verdict, 'RUNTIME', JSON.stringify(conVieja.warnings));
  assert.ok(conVieja.warnings.some((w) => w.includes(vieja) && /no tiene trabajo propio/.test(w)), JSON.stringify(conVieja.warnings));
});

// 🔴 Falla con: la copia del marcador pisa la regla de la rama que ya entró a main y quedó atrás (se usa el checkout al día).
test('E3 la copia de una rama que ya entró a main no gana sobre el checkout al día', () => {
  const P = conEvidencia({ declarados: ['src/viejo.js'] });
  git(P.prod, 'checkout', '-q', '-b', 'wt/x');
  const entrada = copia(P.back, 'x');
  P.fechar(path.join(entrada, 'src/viejo.js'), P.ahora - 500);
  P.humo();
  escribir(P.back, { 'src/viejo.js': 'v2 de main\n' });
  P.enFecha(P.back, 'main avanza', P.ahora + 100);
  git(P.back, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  assert.notStrictEqual(P.calcular({ codeRepo: entrada }).perAc[1].verdict, 'RUNTIME');
});

test('E4 la copia con trabajo propio da el criterio por probado, y dice cuánto está atrás de main', () => {
  const P = conEvidencia({ declarados: ['Back/src/nuevo.js'] });
  const c = P.copiaConCodigo('src/nuevo.js');
  P.humo();
  assert.notStrictEqual(P.calcular().perAc[1].verdict, 'RUNTIME');
  assert.strictEqual(P.calcular({ codeRepo: c }).perAc[1].verdict, 'RUNTIME');
  escribir(P.back, { 'otro.js': 'x\n' });
  P.enFecha(P.back, 'main avanza', P.ahora + 100);
  git(P.back, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  const atras = P.calcular({ codeRepo: c });
  assert.strictEqual(atras.perAc[1].verdict, 'RUNTIME');
  assert.ok(atras.warnings.some((w) => w.includes(c) && /1 commits atrás de main/.test(w)), JSON.stringify(atras.warnings));
});

test('E5 la línea de comando y la firma leen la copia del marcador aunque la ejecución no tenga tandas', () => {
  const P = conEvidencia({ declarados: ['Back/src/nuevo.js'], frontmatter: ['pipelines:', '  - name: a', '    status: in-progress', '    acs: [1]'] });
  const c = P.copiaConCodigo('src/nuevo.js');
  P.humo();
  const correr = P.casa({ repoPath: c });
  for (const args of [[], ['--all-batches'], ['--batch', 'a']]) {
    const r = correr(...args);
    assert.doesNotMatch(r.stdout + r.stderr, /No pude leer/, `${args.join(' ')}: ${r.stdout}${r.stderr}`);
    assert.match(r.stdout + r.stderr, /copia de la ejecución/, args.join(' '));
  }
  assert.strictEqual(correr().status, 0);
  // sin el repo en el marcador, como antes
  assert.strictEqual(P.casa({})().status, 1);
  // un marcador mal formado no tira la matriz de todas las tandas
  for (const roto of [{ repoPath: 42 }, { storyPath: 42, repoPath: c }]) {
    const r = P.casa(roto)('--all-batches');
    assert.doesNotMatch(r.stderr, /TypeError/, JSON.stringify(roto));
  }
  const firma = require(path.join(SCRIPTS, 'lib', 'waiver-display.js')).matrixForSignature(P.storyPath, { storyPath: P.storyPath, repoPath: c }, { gatesLogPath: P.gatesLog });
  assert.deepStrictEqual(sinLeer(firma), []);
});

test('E6 el hermano declarado como subcarpeta se lee en esa subcarpeta de la copia', () => {
  const P = conEvidencia({ declarados: ['nuevo.js'], hermanos: ['../Back/fe'] });
  const c = P.copiaConCodigo('fe/nuevo.js');
  P.humo();
  assert.strictEqual(sinLeer(P.calcular()).length, 1);
  assert.deepStrictEqual(sinLeer(P.calcular({ codeRepo: c })), []);
});

test('E7 una historia sin rama ni número usa la copia y conserva a los otros hermanos', () => {
  const P = conEvidencia({ declarados: ['Back/src/nuevo.js', 'Front/src/viejo.js'], hermanos: ['../Front', '../Back'], id: 'rediseno' });
  const c = P.copiaConCodigo('src/nuevo.js');
  P.humo();
  git(P.prod, 'checkout', '-q', '--detach');
  assert.strictEqual(sinLeer(P.calcular()).length, 1);
  assert.deepStrictEqual(sinLeer(P.calcular({ codeRepo: c })), []);
});

test('E8 la copia que ya no está en disco no se usa, y se dice', () => {
  const P = conEvidencia({ declarados: ['Back/src/nuevo.js'] });
  const borrada = path.join(P.raiz, 'Back--wt-borrada');
  const m = P.calcular({ codeRepo: borrada });
  assert.strictEqual(sinLeer(m).length, 1);
  assert.ok(m.warnings.some((w) => w.includes(borrada) && /no está en disco/.test(w)), JSON.stringify(m.warnings));
});

// 🔴 Falla con: el marcador anota una sola copia, y un producto con el back y el front en repos separados leía el otro hermano
// en su checkout principal: «No pude leer» y ningún criterio contaba.
test('E9 el otro hermano se lee en su copia con el mismo sufijo que la de la ejecución', () => {
  const P = conEvidencia({ declarados: ['Back/src/nuevo.js', 'Front/src/pantalla.js'], hermanos: ['../Back', '../Front'] });
  const back = P.copiaConCodigo('src/nuevo.js');
  const base = path.join(P.raiz, 'Front');
  // con otro sufijo no es la copia de esta ejecución
  const ajena = copia(base, 'otra');
  escribir(ajena, { 'src/pantalla.js': 'de otra ejecución\n' });
  P.enFecha(ajena, 'de otra ejecución', P.ahora - 300);
  P.humo();
  assert.deepStrictEqual(sinLeer(P.calcular({ codeRepo: back })).map((w) => w.split(':')[0]), ['No pude leer Front/src/pantalla.js']);
  // con el mismo sufijo pero sin trabajo propio, tampoco
  const front = copia(base, 'x');
  assert.strictEqual(sinLeer(P.calcular({ codeRepo: back })).length, 1);
  escribir(front, { 'src/pantalla.js': 'lo de la historia\n' });
  P.enFecha(front, 'lo de la historia', P.ahora - 300);
  P.fechar(path.join(front, 'src/pantalla.js'), P.ahora - 300);
  const m = P.calcular({ codeRepo: back });
  assert.deepStrictEqual(sinLeer(m), []);
  assert.strictEqual(m.perAc[1].verdict, 'RUNTIME', JSON.stringify(m.warnings));
  assert.ok(m.warnings.some((w) => w.includes(front) && /copia de la ejecución/.test(w)), JSON.stringify(m.warnings));
});

test('E10 una carpeta con el mismo sufijo que es otro repo no es la copia del hermano', () => {
  const P = conEvidencia({ declarados: ['Back/src/nuevo.js', 'Front/src/pantalla.js'], hermanos: ['../Back', '../Front'] });
  const back = P.copiaConCodigo('src/nuevo.js');
  repo(path.join(P.raiz, 'Front--wt-x'), { 'src/pantalla.js': 'de otro repo\n' });
  P.humo();
  assert.strictEqual(sinLeer(P.calcular({ codeRepo: back })).length, 1);
});

test('E11 el hermano que está en la rama de la historia gana sobre la copia del mismo sufijo', () => {
  const P = conEvidencia({ declarados: ['Back/src/nuevo.js', 'Front/src/pantalla.js'], hermanos: ['../Back', '../Front'] });
  const back = P.copiaConCodigo('src/nuevo.js');
  const base = path.join(P.raiz, 'Front');
  const front = copia(base, 'x');
  escribir(front, { 'algo.js': 'x\n' });
  git(P.prod, 'checkout', '-q', '-b', 'feature/1-1-pantalla');
  git(base, 'checkout', '-q', '-b', 'feature/1-1-pantalla');
  escribir(base, { 'src/pantalla.js': 'lo de la historia\n' });
  assert.deepStrictEqual(sinLeer(P.calcular({ codeRepo: back })), []);
});

// 🔴 Falla con: el humo anota como probado el commit del checkout principal. Traer main reescribe los archivos de la copia, se
// compara contra ese commit, y la evidencia vence con un motivo falso.
test('E12 la evidencia anota lo que se probó en la copia de la ejecución, y traer main no la vence', () => {
  const P = conEvidencia({ declarados: ['Back/src/nuevo.js', 'Front/src/pantalla.js'], hermanos: ['../Back', '../Front'] });
  const back = P.copiaConCodigo('src/nuevo.js');
  const front = copia(path.join(P.raiz, 'Front'), 'x');
  escribir(front, { 'src/pantalla.js': 'lo de la historia\n' });
  P.enFecha(front, 'lo de la historia', P.ahora - 300);
  const punta = (dir) => git(dir, 'rev-parse', 'HEAD').trim();
  const anclas = P.casa({ repoPath: back }).anclas();
  assert.deepStrictEqual(anclas, [{ repo: 'Back', commit: punta(back) }, { repo: 'Front', commit: punta(front) }]);
  P.humo(anclas);
  // git reescribe los archivos después del humo, con el mismo contenido
  for (const abs of [path.join(back, 'src/nuevo.js'), path.join(front, 'src/pantalla.js')]) P.fechar(abs, P.ahora + 600);
  const m = P.calcular({ codeRepo: back });
  assert.strictEqual(m.perAc[1].verdict, 'RUNTIME', JSON.stringify(m.warnings));
  // y un cambio de verdad después del humo la vence
  escribir(back, { 'src/nuevo.js': 'cambiado después\n' });
  assert.notStrictEqual(P.calcular({ codeRepo: back }).perAc[1].verdict, 'RUNTIME');
});

test('E13 el marcador de otra historia, o sin marcador, deja el ancla como antes', () => {
  const P = conEvidencia({ declarados: ['Back/src/nuevo.js'] });
  const back = P.copiaConCodigo('src/nuevo.js');
  const enMain = [{ repo: 'Back', commit: git(P.back, 'rev-parse', 'HEAD').trim() }];
  assert.deepStrictEqual(P.casa({ repoPath: back }).anclas('2.7'), enMain);
  assert.deepStrictEqual(P.casa({}).anclas(), enMain);
  // el mismo número en otro producto
  const otro = repo(path.join(P.raiz, 'OtroProducto'), { 'stories/story-fixture.md': '---\nstory: 1.1\n---\n' });
  assert.deepStrictEqual(P.casa({ repoPath: back, storyPath: path.join(otro, 'stories', 'story-fixture.md') }).anclas(), enMain);
});

// 🔴 Falla con: la historia se lee del clon compartido en main y su evidencia vive en la copia de la rama de la historia: «repos NO
// declarados», y una historia con todo probado no podía cerrar sin tocar el clon.
test('E14 la evidencia de la copia en la rama de la historia cuenta, con la historia leída en main', () => {
  const P = conEvidencia({ declarados: ['Back/src/nuevo.js'] });
  const back = P.copiaConCodigo('src/nuevo.js');
  const historias = path.join(P.raiz, 'Prod--wt-x');
  git(P.prod, 'worktree', 'add', '-q', '-b', 'wt/x-story-1.1', historias);
  P.humo(null, historias);
  const m = P.calcular({ codeRepo: back });
  assert.strictEqual(m.perAc[1].verdict, 'RUNTIME', JSON.stringify(m.warnings));
  assert.ok(!m.warnings.some((w) => /NO declarados/.test(w)), JSON.stringify(m.warnings));
  assert.ok(m.warnings.some((w) => w.includes(historias) && /copia de la historia/.test(w)), JSON.stringify(m.warnings));
  // pasar a done y el control del commit miden el repo de la historia, sin la copia
  assert.notStrictEqual(P.calcular({ codeRepo: back, paraDone: true }).perAc[1].verdict, 'RUNTIME');
  assert.notStrictEqual(P.calcular({ codeRepo: back, keyStoryPath: P.storyPath, repoRoot: P.prod }).perAc[1].verdict, 'RUNTIME');
});

test('E15 la copia de otra historia, dos candidatas u otro repo no prestan su evidencia', () => {
  const casos = {
    'otra historia': (P) => { const c = path.join(P.raiz, 'Prod--wt-y'); git(P.prod, 'worktree', 'add', '-q', '-b', 'wt/y-story-2.7', c); return c; },
    'dos candidatas': (P) => {
      const c = path.join(P.raiz, 'Prod--wt-y');
      git(P.prod, 'worktree', 'add', '-q', '-b', 'wt/y-story-1.1', c);
      const otra = path.join(P.raiz, 'Prod--wt-z');
      git(P.prod, 'worktree', 'add', '-q', '-b', 'wt/z-story-1.1', otra);
      escribir(otra, { 'algo.md': 'x\n' });
      return c;
    },
    'otro repo': (P) => { const c = repo(path.join(P.raiz, 'Prod--wt-y'), { 'x.md': 'x\n' }); git(c, 'checkout', '-q', '-b', 'wt/y-story-1.1'); return c; },
  };
  for (const [nombre, armar] of Object.entries(casos)) {
    const P = conEvidencia({ declarados: ['Back/src/nuevo.js'] });
    const back = P.copiaConCodigo('src/nuevo.js');
    P.humo(null, armar(P));
    assert.notStrictEqual(P.calcular({ codeRepo: back }).perAc[1].verdict, 'RUNTIME', nombre);
  }
});

test('E16 el código en una copia del repo de la historia se lee ahí, y uno viejo en main no la reemplaza', () => {
  const P = conEvidencia({ declarados: ['src/propio.js'] });
  const c = copia(P.prod, 'x');
  escribir(c, { 'src/propio.js': 'lo de la historia\n' });
  P.enFecha(c, 'lo de la historia', P.ahora - 300);
  P.fechar(path.join(c, 'src/propio.js'), P.ahora - 300);
  P.humo(null, c);
  assert.strictEqual(sinLeer(P.calcular()).length, 1);
  const m = P.calcular({ codeRepo: c });
  assert.deepStrictEqual(sinLeer(m), []);
  assert.strictEqual(m.perAc[1].verdict, 'RUNTIME', JSON.stringify(m.warnings));
  // cambiado en la copia después de la evidencia: vence
  escribir(c, { 'src/propio.js': 'cambiado después\n' });
  assert.notStrictEqual(P.calcular({ codeRepo: c }).perAc[1].verdict, 'RUNTIME');
});

// 🔴 Falla con: `<repo de la historia>/ruta` iba a la carpeta de al lado con ese nombre, el checkout principal en otra rama.
test('E17 «Prod/ruta» con la historia en una copia con sufijo es esa copia', () => {
  const P = conEvidencia({ declarados: ['Prod/src/propio.js'] });
  const c = path.join(P.raiz, 'Prod--R-14');
  git(P.prod, 'worktree', 'add', '-q', '-b', 'feat/otra-cosa', c);
  escribir(c, { 'src/propio.js': 'lo de la historia\n' });
  P.enFecha(c, 'lo de la historia', P.ahora - 300);
  P.fechar(path.join(c, 'src/propio.js'), P.ahora - 300);
  P.humo(null, c);
  const storyPath = path.join(c, 'stories', 'story-fixture.md');
  const m = P.calcular({ storyPath });
  assert.deepStrictEqual(sinLeer(m), []);
  assert.strictEqual(m.perAc[1].verdict, 'RUNTIME', JSON.stringify(m.warnings));
  // se juzga el de la copia, también si el checkout principal tiene uno con ese nombre y más viejo
  escribir(P.prod, { 'src/propio.js': 'viejo\n' });
  P.fechar(path.join(P.prod, 'src/propio.js'), P.ahora - 800);
  escribir(c, { 'src/propio.js': 'cambiado después\n' });
  assert.notStrictEqual(P.calcular({ storyPath }).perAc[1].verdict, 'RUNTIME');
});

// 🔴 Falla con: el guion del humo se busca sólo en el clon; en la copia no se lee, y uno que simula el servidor cuenta como corrida
// en vivo con un aviso nada más.
test('E18 un guion que simula el servidor se ve aunque esté sólo en la copia de la historia', () => {
  const armar = (texto) => {
    const P = conEvidencia({ declarados: ['Back/src/nuevo.js'] });
    const back = P.copiaConCodigo('src/nuevo.js');
    const historias = path.join(P.raiz, 'Prod--wt-x');
    git(P.prod, 'worktree', 'add', '-q', '-b', 'wt/x-story-1.1', historias);
    escribir(historias, { 'humos/pantalla.js': texto });
    P.humo(null, historias, 'node humos/pantalla.js');
    return P.calcular({ codeRepo: back });
  };
  const simulado = armar("await page.route('**/api/**', (route) => route.fulfill({ status: 200, body: '{}' }));\n");
  const real = armar("await page.goto('http://localhost:5000/pantalla');\n");
  for (const m of [simulado, real]) assert.ok(!m.warnings.some((w) => /no pude leer humos/.test(w)), JSON.stringify(m.warnings));
  assert.notStrictEqual(simulado.perAc[1].verdict, 'RUNTIME', JSON.stringify(simulado.warnings));
  assert.strictEqual(real.perAc[1].verdict, 'RUNTIME', JSON.stringify(real.warnings));
});

// 🔴 Falla con: se mide la historia de main con la evidencia de una copia donde la historia ya es otra. Un criterio agregado en la
// copia no se pedía, y la matriz daba verde.
test('E19 si la historia es distinta en su copia, la copia no cuenta y se dice dónde medir', () => {
  const armar = (cambiar) => {
    const P = conEvidencia({ declarados: ['Back/src/nuevo.js'] });
    const back = P.copiaConCodigo('src/nuevo.js');
    const historias = path.join(P.raiz, 'Prod--wt-x');
    git(P.prod, 'worktree', 'add', '-q', '-b', 'wt/x-story-1.1', historias);
    const suya = path.join(historias, 'stories', 'story-fixture.md');
    fs.writeFileSync(suya, cambiar(fs.readFileSync(suya, 'utf8')));
    P.humo(null, historias);
    return { m: P.calcular({ codeRepo: back }), suya };
  };
  const otra = armar((t) => t.replace('### Tests', '2. **Given** más, **When** pasa, **Then** otra cosa.\n\n### Tests'));
  assert.notStrictEqual(otra.m.perAc[1].verdict, 'RUNTIME', JSON.stringify(otra.m.warnings));
  assert.ok(otra.m.warnings.some((w) => w.includes(otra.suya) && /distinta/.test(w)), JSON.stringify(otra.m.warnings));
  // lo que escribe la ejecución mientras avanza no hace otra historia: el estado, el registro del agente y el de cambios
  const misma = armar((t) => `${t.replace('status: in-progress', 'status: review')}\n## Dev Agent Record\n\n### File List\n\n- src/nuevo.js\n\n## Change Log\n\n- hecho\n`.replace(/\n/g, '\r\n'));
  assert.strictEqual(misma.m.perAc[1].verdict, 'RUNTIME', JSON.stringify(misma.m.warnings));
});

test('E23 el avance de las tareas y de las tandas no hace otra historia; una tanda bloqueada de un solo lado, sí', () => {
  const lib = require(path.join(SCRIPTS, 'lib', 'companion-repos.js'));
  const P = conEvidencia({ declarados: ['Back/src/viejo.js'], frontmatter: ['pipelines:', '  - name: A', '    status: ready-for-dev', '    acs: [1]'] });
  fs.writeFileSync(P.storyPath, fs.readFileSync(P.storyPath, 'utf8').replace('### Tests', '### Tareas\n\n- [ ] una\n\n### Tests'));
  P.enFecha(P.prod, 'tareas', P.ahora - 800);
  const c = path.join(P.raiz, 'Prod--wt-x');
  git(P.prod, 'worktree', 'add', '-q', '-b', 'wt/x-story-1.1', c);
  const suya = path.join(c, 'stories', 'story-fixture.md');
  const original = fs.readFileSync(suya, 'utf8');
  const con = (t) => { fs.writeFileSync(suya, t); return lib.copiaDeLaHistoria(P.prod, P.storyPath, { numero: '1.1', mismaHistoria }); };
  assert.ok(con(original.replace('- [ ] una', '- [x] una')).copia);
  assert.ok(con(original.replace('status: ready-for-dev', 'status: done')).copia);
  assert.ok(con(original.replace('status: ready-for-dev', 'status: blocked')).distinta);
});

// 🔴 Falla con: la evidencia del clon se compara sólo con el código de la copia. En una copia vieja todo es anterior a la
// evidencia, y la que ya había vencido en el clon volvía a contar.
test('E20 la evidencia del clon se juzga también con el código del clon', () => {
  const armar = (despues) => {
    const P = conEvidencia({ declarados: ['src/propio.js'] });
    escribir(P.prod, { 'src/propio.js': 'v1\n' });
    P.enFecha(P.prod, 'código', P.ahora - 600);
    P.fechar(path.join(P.prod, 'src/propio.js'), P.ahora - 600);
    const vieja = path.join(P.raiz, 'Prod--wt-y');
    git(P.prod, 'worktree', 'add', '-q', '-b', 'wt/y-story-1.1', vieja);
    P.fechar(path.join(vieja, 'src/propio.js'), P.ahora - 600);
    escribir(vieja, { 'suelto.txt': 'x\n' });
    P.humo();
    despues(P);
    return P.calcular();
  };
  const igual = armar(() => {});
  assert.ok(igual.warnings.some((w) => /copia de la historia/.test(w)), JSON.stringify(igual.warnings));
  assert.strictEqual(igual.perAc[1].verdict, 'RUNTIME', JSON.stringify(igual.warnings));
  const cambiar = (P) => {
    escribir(P.prod, { 'src/propio.js': 'v2\n' });
    P.enFecha(P.prod, 'cambio posterior a la evidencia', P.ahora + 100);
  };
  const cambiado = armar(cambiar);
  assert.notStrictEqual(cambiado.perAc[1].verdict, 'RUNTIME', JSON.stringify(cambiado.warnings));
  // una copia abierta después de guardar la evidencia la trae por git: sigue siendo la del clon
  const heredada = armar((P) => {
    const c = path.join(P.raiz, 'Prod--wt-y');
    git(P.prod, 'worktree', 'remove', '--force', c);
    git(P.prod, 'branch', '-D', 'wt/y-story-1.1');
    git(P.prod, 'worktree', 'add', '-q', '-b', 'wt/y-story-1.1', c);
    escribir(c, { 'suelto.txt': 'x\n' });
    cambiar(P);
  });
  assert.ok(heredada.warnings.some((w) => /copia de la historia/.test(w)), JSON.stringify(heredada.warnings));
  assert.notStrictEqual(heredada.perAc[1].verdict, 'RUNTIME', JSON.stringify(heredada.warnings));
});

test('E24 lo que carga una prueba del clon también vence la evidencia del clon', () => {
  const armar = (despues) => {
    const P = conEvidencia({ declarados: ['pruebas/pantalla.test.js'] });
    escribir(P.prod, { 'pruebas/pantalla.test.js': "// @story-1.1 @ac-1\nrequire('./ayuda.js');\n", 'pruebas/ayuda.js': 'v1\n' });
    P.enFecha(P.prod, 'prueba', P.ahora - 600);
    const vieja = path.join(P.raiz, 'Prod--wt-y');
    git(P.prod, 'worktree', 'add', '-q', '-b', 'wt/y-story-1.1', vieja);
    for (const d of [P.prod, vieja]) for (const f of ['pantalla.test.js', 'ayuda.js']) P.fechar(path.join(d, 'pruebas', f), P.ahora - 600);
    escribir(vieja, { 'suelto.txt': 'x\n' });
    P.humo();
    despues(P);
    return P.calcular();
  };
  const igual = armar(() => {});
  assert.strictEqual(igual.perAc[1].verdict, 'RUNTIME', JSON.stringify(igual.warnings));
  const cambiado = armar((P) => {
    escribir(P.prod, { 'pruebas/ayuda.js': 'v2\n' });
    P.enFecha(P.prod, 'cambio posterior a la evidencia', P.ahora + 100);
  });
  assert.notStrictEqual(cambiado.perAc[1].verdict, 'RUNTIME', JSON.stringify(cambiado.warnings));
});

test('E25 los specs de un portón se leen del lado donde está guardado, y si ahí no están, del otro', () => {
  const SIMULA = "await page.route('**/api/**', (route) => route.fulfill({ status: 200, body: '{}' }));\n";
  const armar = (enElClon, enLaCopia) => {
    const P = conEvidencia({ declarados: ['Back/src/nuevo.js'] });
    const back = P.copiaConCodigo('src/nuevo.js');
    fs.writeFileSync(P.storyPath, fs.readFileSync(P.storyPath, 'utf8').replace('`curl la pantalla`', '`pantalla.spec.ts`'));
    escribir(P.prod, { 'fe/otro.txt': 'x\n', ...(enElClon ? { 'fe/pantalla.spec.ts': enElClon } : {}) });
    P.enFecha(P.prod, 'specs', P.ahora - 600);
    const historias = path.join(P.raiz, 'Prod--wt-x');
    git(P.prod, 'worktree', 'add', '-q', '-b', 'wt/x-story-1.1', historias);
    escribir(historias, { 'fe/pantalla.spec.ts': enLaCopia });
    const sello = new Date((P.ahora - 50) * 1000).toISOString().replace(/[-:]|\.\d+/g, '');
    escribir(P.prod, { [`.advisors/dod-runtime/1.1-e2e-gate-${sello}.md`]: ['# gate', '**Spec filter**: pantalla.spec.ts', '- frontend_dir: fe', '```', 'verdict=PASS', 'total=1', 'passed=1', '```', '- skipped: 0', ''].join('\n') });
    fs.writeFileSync(P.gatesLog, `${JSON.stringify({ ts: new Date().toISOString(), check: 'dod', status: 'green', provenance: 'run-check', cmd: 'bash e2e-gate.sh /fe 1.1 /dir pantalla.spec.ts', exit: 0 })}\n`);
    P.enFecha(P.prod, 'evidencia', P.ahora - 45);
    const m = P.calcular({ codeRepo: back });
    return { v: m.perAc[1].verdict, simulan: m.simulados.map((x) => x.archivo), avisos: m.warnings.join('\n') };
  };
  const REAL = "await page.goto('/');\n";
  const clonSimula = armar(SIMULA, REAL);
  assert.notStrictEqual(clonSimula.v, 'RUNTIME', JSON.stringify(clonSimula));
  assert.strictEqual(clonSimula.simulan.length, 1, JSON.stringify(clonSimula));
  const clonReal = armar(REAL, SIMULA);
  assert.strictEqual(clonReal.v, 'RUNTIME', JSON.stringify(clonReal));
  const soloEnLaCopia = armar(null, SIMULA);
  assert.strictEqual(soloEnLaCopia.simulan.length, 1, JSON.stringify(soloEnLaCopia));
  assert.doesNotMatch(soloEnLaCopia.avisos, /no pude leer pantalla/);
});

// 🔴 Falla con: el guion se lee de la copia aunque el humo se haya guardado en el clon, donde ese guion simula el servidor.
test('E21 el guion de un humo se lee del lugar donde está guardado el humo', () => {
  const P = conEvidencia({ declarados: ['Back/src/nuevo.js'] });
  const back = P.copiaConCodigo('src/nuevo.js');
  escribir(P.prod, { 'humos/pantalla.js': "await page.route('**/api/**', (route) => route.fulfill({ status: 200, body: '{}' }));\n" });
  P.enFecha(P.prod, 'guion', P.ahora - 600);
  const historias = path.join(P.raiz, 'Prod--wt-x');
  git(P.prod, 'worktree', 'add', '-q', '-b', 'wt/x-story-1.1', historias);
  escribir(historias, { 'humos/pantalla.js': "await page.goto('http://localhost:5000/pantalla');\n" });
  P.humo(null, P.prod, 'node humos/pantalla.js');
  const m = P.calcular({ codeRepo: back });
  assert.ok(m.warnings.some((w) => /copia de la historia/.test(w)), JSON.stringify(m.warnings));
  assert.notStrictEqual(m.perAc[1].verdict, 'RUNTIME', JSON.stringify(m.warnings));
});

test('E22 cada condición de la copia de la historia, por separado', () => {
  const lib = require(path.join(SCRIPTS, 'lib', 'companion-repos.js'));
  const armar = () => {
    const P = conEvidencia({ declarados: ['Back/src/viejo.js'] });
    const c = path.join(P.raiz, 'Prod--wt-x');
    git(P.prod, 'worktree', 'add', '-q', '-b', 'wt/x-story-1.1', c);
    return { P, c, elegida: () => lib.copiaDeLaHistoria(P.prod, P.storyPath, { numero: '1.1', mismaHistoria }) };
  };
  const a = armar();
  assert.strictEqual(a.elegida(), null, 'sin trabajo propio');
  escribir(a.c, { 'algo.md': 'x\n' });
  assert.strictEqual(a.elegida().copia, fs.realpathSync(a.c), 'con todo en regla');
  git(a.P.prod, 'checkout', '-q', '-b', 'dev');
  assert.strictEqual(a.elegida(), null, 'el clon en otra rama');
  git(a.P.prod, 'checkout', '-q', 'main');
  fs.rmSync(path.join(a.c, 'stories'), { recursive: true });
  assert.strictEqual(a.elegida(), null, 'la copia no tiene la historia');
  // el número repetido en el repo: la rama no dice de cuál es
  const b = armar();
  escribir(b.c, { 'algo.md': 'x\n' });
  assert.ok(b.P.calcular().warnings.some((w) => /copia de la historia/.test(w)));
  escribir(b.P.prod, { 'stories/otro-tema/story-1.1-otra.md': fs.readFileSync(b.P.storyPath, 'utf8') });
  assert.ok(!b.P.calcular().warnings.some((w) => /copia de la historia/.test(w)));
});

// 🔴 Falla con: el guion que sólo lanza las pruebas se busca sólo en el clon. Si vive en la copia de la historia no se lee, y el
// humo cuenta como corrida en vivo.
test('E26 un guion que sólo lanza las pruebas no cuenta en vivo aunque esté sólo en la copia de la historia', () => {
  const SOLO_PRUEBAS = "const { spawnSync } = require('child_process');\nconst r = spawnSync(process.execPath, ['--test', 'tests/a.test.js'], { stdio: 'inherit' });\nprocess.exit(r.status);\n";
  const DE_VERDAD = "fetch('http://localhost:5000/pantalla').then((r) => process.exit(r.ok ? 0 : 1));\n";
  const armar = (enElClon, enLaCopia) => {
    const P = conEvidencia({ declarados: ['Back/src/nuevo.js'] });
    const back = P.copiaConCodigo('src/nuevo.js');
    if (enElClon) { escribir(P.prod, { 'humos/vivo.js': enElClon }); P.enFecha(P.prod, 'guion', P.ahora - 700); }
    const historias = path.join(P.raiz, 'Prod--wt-x');
    git(P.prod, 'worktree', 'add', '-q', '-b', 'wt/x-story-1.1', historias);
    escribir(historias, { 'humos/vivo.js': enLaCopia });
    P.humo(null, historias, 'node humos/vivo.js');
    return P.calcular({ codeRepo: back });
  };
  for (const [nombre, m] of Object.entries({ 'sólo en la copia': armar(null, SOLO_PRUEBAS), 'de verdad en el clon': armar(DE_VERDAD, SOLO_PRUEBAS) })) {
    assert.ok(m.warnings.some((w) => /copia de la historia/.test(w)), `${nombre}: ${JSON.stringify(m.warnings)}`);
    assert.notStrictEqual(m.perAc[1].verdict, 'RUNTIME', `${nombre}: ${JSON.stringify(m.warnings)}`);
  }
  // el guion de verdad, en la copia, sigue contando
  assert.strictEqual(armar(SOLO_PRUEBAS, DE_VERDAD).perAc[1].verdict, 'RUNTIME');
});

// 🔴 Falla con: la comparación de la historia mira cómo reparte cada tanda sus criterios entre `acs` y `acs_pending`. Pasarlos
// de una lista a la otra, como hace el cierre de una tanda, hacía otra historia y nada contaba.
// Límite: una clave del bloque de tandas que el lector no conoce no se compara. La matriz la lee sólo para saber si una
// tanda bloqueada nombra una pantalla.
test('E27 pasar los criterios de una tanda de pendientes a hechos no hace otra historia', () => {
  const lib = require(path.join(SCRIPTS, 'lib', 'companion-repos.js'));
  const P = conEvidencia({ declarados: ['Back/src/viejo.js'], frontmatter: ['pipelines:', '  - name: A', '    status: ready-for-dev', '    acs_pending: [1]', '  - name: B', '    status: blocked', '    acs_pending: [2]'] });
  const c = path.join(P.raiz, 'Prod--wt-x');
  git(P.prod, 'worktree', 'add', '-q', '-b', 'wt/x-story-1.1', c);
  const suya = path.join(c, 'stories', 'story-fixture.md');
  const original = fs.readFileSync(suya, 'utf8');
  const con = (t) => { fs.writeFileSync(suya, t); return lib.copiaDeLaHistoria(P.prod, P.storyPath, { numero: '1.1', mismaHistoria }); };
  const cerrada = con(original.replace('    status: ready-for-dev\n    acs_pending: [1]', '    status: done\n    acs: [1]'));
  assert.ok(cerrada && cerrada.copia, JSON.stringify(cerrada));
  // el cierre entero de una tanda: también sus pruebas y sus tareas pasan a hechas
  const conTareas = original.replace('    acs_pending: [1]', '    acs_pending: [1]\n    tasks_pending: [T1]\n    tests_pending: [E1]');
  fs.writeFileSync(P.storyPath, conTareas);
  P.enFecha(P.prod, 'tareas de la tanda', P.ahora - 800);
  const entera = con(conTareas.replace('    status: ready-for-dev\n    acs_pending: [1]\n    tasks_pending: [T1]\n    tests_pending: [E1]', '    status: done\n    acs: [1]\n    tasks: [T1]\n    tests: [E1]'));
  assert.ok(entera && entera.copia, JSON.stringify(entera));
  // la matriz saca los pendientes sólo con `blocked` en minúsculas: otra forma de escribirlo es otra historia
  assert.ok(con(conTareas.replace('    status: blocked', '    status: Blocked')).distinta);
  // los pendientes de una tanda bloqueada salen de la matriz: moverlos sí es otra historia
  assert.ok(con(conTareas.replace('    acs_pending: [2]', '    acs: [2]')).distinta);
  // y un criterio que cambia de tanda, también
  assert.ok(con(conTareas.replace('    acs_pending: [1]', '    acs_pending: []').replace('    acs_pending: [2]', '    acs_pending: [1, 2]')).distinta);
});

// 🔴 Falla con: la evidencia que la copia heredó por git cuenta como suya si el clon ya no la tiene. Con el registro borrado de
// main y el código del clon cambiado después, se juzgaba sólo con el código de la copia y salía verde.
test('E28 la evidencia heredada sigue siendo del clon aunque main la haya borrado o recortado', () => {
  const armar = (despues, { borrar = true, desdeUnGancho = false } = {}) => {
    const P = conEvidencia({ declarados: ['src/propio.js'] });
    escribir(P.prod, { 'src/propio.js': 'v1\n' });
    P.enFecha(P.prod, 'código', P.ahora - 600);
    P.fechar(path.join(P.prod, 'src/propio.js'), P.ahora - 600);
    P.humo();
    const c = path.join(P.raiz, 'Prod--wt-y');
    git(P.prod, 'worktree', 'add', '-q', '-b', 'wt/y-story-1.1', c);
    P.fechar(path.join(c, 'src/propio.js'), P.ahora - 600);
    escribir(c, { 'suelto.txt': 'x\n' });
    if (borrar) {
      git(P.prod, 'rm', '-r', '-q', '.advisors/dod-runtime');
      P.enFecha(P.prod, 'limpia la evidencia', P.ahora - 20);
    }
    despues(P);
    // un gancho de git corre con GIT_DIR puesto, el del repo donde se commitea
    if (desdeUnGancho) process.env.GIT_DIR = path.join(P.prod, '.git');
    try { return P.calcular(); } finally { if (desdeUnGancho) delete process.env.GIT_DIR; }
  };
  const igual = armar(() => {});
  assert.ok(igual.warnings.some((w) => /copia de la historia/.test(w)), JSON.stringify(igual.warnings));
  assert.strictEqual(igual.perAc[1].verdict, 'RUNTIME', JSON.stringify(igual.warnings));
  const cambiado = armar((P) => {
    escribir(P.prod, { 'src/propio.js': 'v2\n' });
    P.enFecha(P.prod, 'cambio posterior a la evidencia', P.ahora + 100);
  });
  assert.notStrictEqual(cambiado.perAc[1].verdict, 'RUNTIME', JSON.stringify(cambiado.warnings));
  // lo mismo si main conserva el registro sin el renglón heredado
  const recortado = armar((P) => {
    const dod = path.join(P.prod, '.advisors', 'dod-runtime');
    const registro = path.join(dod, fs.readdirSync(dod).find((n) => /smoke-ledger\.jsonl$/.test(n)));
    fs.writeFileSync(registro, fs.readFileSync(registro, 'utf8').split('\n').slice(1).join('\n'));
    P.enFecha(P.prod, 'recorta la evidencia', P.ahora - 10);
    escribir(P.prod, { 'src/propio.js': 'v2\n' });
    P.enFecha(P.prod, 'cambio posterior a la evidencia', P.ahora + 100);
  }, { borrar: false });
  assert.notStrictEqual(recortado.perAc[1].verdict, 'RUNTIME', JSON.stringify(recortado.warnings));
  // y desde un gancho de git
  const desdeUnGancho = armar((P) => {
    escribir(P.prod, { 'src/propio.js': 'v2\n' });
    P.enFecha(P.prod, 'cambio posterior a la evidencia', P.ahora + 100);
  }, { desdeUnGancho: true });
  assert.notStrictEqual(desdeUnGancho.perAc[1].verdict, 'RUNTIME', JSON.stringify(desdeUnGancho.warnings));
});

// 🔴 Falla con: el estado de las tandas se lee sólo de la historia del clon. Una tanda hecha en la copia seguía como «otra
// tanda que no se mide», y su archivo declarado que falta no anulaba la evidencia de la tanda medida.
test('E29 una tanda hecha en la copia de la historia cuenta como hecha', () => {
  const armar = (estadoEnLaCopia) => {
    const P = conEvidencia({ declarados: ['src/propio.js  # tanda B', 'src/falta.js  # tanda A'], frontmatter: ['pipelines:', '  - name: A', '    status: ready-for-dev', '    acs: []', '  - name: B', '    status: ready-for-dev', '    acs: [1]'] });
    escribir(P.prod, { 'src/propio.js': 'v1\n' });
    P.enFecha(P.prod, 'código', P.ahora - 600);
    P.fechar(path.join(P.prod, 'src/propio.js'), P.ahora - 600);
    const c = path.join(P.raiz, 'Prod--wt-y');
    git(P.prod, 'worktree', 'add', '-q', '-b', 'wt/y-story-1.1', c);
    P.fechar(path.join(c, 'src/propio.js'), P.ahora - 600);
    const suya = path.join(c, 'stories', 'story-fixture.md');
    fs.writeFileSync(suya, fs.readFileSync(suya, 'utf8').replace('status: ready-for-dev', `status: ${estadoEnLaCopia}`));
    escribir(c, { 'suelto.txt': 'x\n' });
    P.humo();
    return P.calcular({ batch: 'B', changed: ['src/propio.js'] });
  };
  const pendiente = armar('ready-for-dev');
  assert.ok(pendiente.warnings.some((w) => /copia de la historia/.test(w)), JSON.stringify(pendiente.warnings));
  assert.strictEqual(pendiente.perAc[1].verdict, 'RUNTIME', JSON.stringify(pendiente.warnings));
  const hecha = armar('done');
  assert.notStrictEqual(hecha.perAc[1].verdict, 'RUNTIME', JSON.stringify(hecha.warnings));
});

// Cubre lo que nadie cubría: un portón e2e heredado (el mismo archivo en los dos lados) se juzga también con el código del clon.
test('E30 un portón e2e heredado por la copia vence si el clon cambia el código después', () => {
  const armar = (cambia) => {
    const P = conEvidencia({ declarados: ['src/propio.js'] });
    fs.writeFileSync(P.storyPath, fs.readFileSync(P.storyPath, 'utf8').replace('`curl la pantalla`', '`pantalla.spec.ts`'));
    const archivos = { 'src/propio.js': 'v1\n', 'fe/pantalla.spec.ts': "await page.goto('/');\n" };
    escribir(P.prod, archivos);
    P.enFecha(P.prod, 'código', P.ahora - 600);
    const sello = new Date((P.ahora - 50) * 1000).toISOString().replace(/[-:]|\.\d+/g, '');
    escribir(P.prod, { [`.advisors/dod-runtime/1.1-e2e-gate-${sello}.md`]: ['# gate', '**Spec filter**: pantalla.spec.ts', '- frontend_dir: fe', '```', 'verdict=PASS', 'total=1', 'passed=1', '```', '- skipped: 0', ''].join('\n') });
    fs.writeFileSync(P.gatesLog, `${JSON.stringify({ ts: new Date().toISOString(), check: 'dod', status: 'green', provenance: 'run-check', cmd: 'bash e2e-gate.sh /fe 1.1 /dir pantalla.spec.ts', exit: 0 })}\n`);
    P.enFecha(P.prod, 'evidencia', P.ahora - 45);
    const c = path.join(P.raiz, 'Prod--wt-y');
    git(P.prod, 'worktree', 'add', '-q', '-b', 'wt/y-story-1.1', c);
    for (const d of [P.prod, c]) for (const f of Object.keys(archivos)) P.fechar(path.join(d, f), P.ahora - 600);
    escribir(c, { 'suelto.txt': 'x\n' });
    if (cambia) {
      escribir(P.prod, { 'src/propio.js': 'v2\n' });
      P.enFecha(P.prod, 'cambio posterior a la evidencia', P.ahora + 100);
    }
    return P.calcular();
  };
  const igual = armar(false);
  assert.ok(igual.warnings.some((w) => /copia de la historia/.test(w)), JSON.stringify(igual.warnings));
  assert.strictEqual(igual.perAc[1].verdict, 'RUNTIME', JSON.stringify(igual.warnings));
  const cambiado = armar(true);
  assert.notStrictEqual(cambiado.perAc[1].verdict, 'RUNTIME', JSON.stringify(cambiado.warnings));
});

// Cubre lo que nadie cubría: la segunda pasada (la evidencia que cuenta por cómo entró la historia a main) mira el código
// del clon cuando la evidencia es del clon. Mirando sólo la copia, un retoque del clon sin empujar quedaba tapado por la
// entrada de la copia, igual a lo probado.
test('E31 la segunda pasada juzga la evidencia del clon también con el código del clon', () => {
  const armar = (retoque) => {
    const P = conEvidencia({ declarados: ['src/propio.js'] });
    escribir(P.prod, { 'src/propio.js': 'v1\n' });
    P.enFecha(P.prod, 'código', P.ahora - 850);
    // la historia entra a main con la evidencia, después de la corrida
    escribir(P.prod, { 'src/propio.js': 'v2: lo de la historia\n' });
    P.fechar(path.join(P.prod, 'src/propio.js'), P.ahora - 300);
    P.humo();
    git(P.prod, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    // la copia se abre después, con su trabajo propio
    const c = path.join(P.raiz, 'Prod--wt-y');
    git(P.prod, 'worktree', 'add', '-q', '-b', 'wt/y-story-1.1', c);
    P.fechar(path.join(c, 'src/propio.js'), P.ahora - 300);
    escribir(c, { 'suelto.txt': 'x\n' });
    if (retoque) {
      escribir(P.prod, { 'src/propio.js': 'v3: cambio local del clon\n' });
      P.enFecha(P.prod, 'retoque sin empujar', P.ahora + 100);
    }
    return P.calcular();
  };
  const igual = armar(false);
  assert.ok(igual.warnings.some((w) => /copia de la historia/.test(w)), JSON.stringify(igual.warnings));
  assert.strictEqual(igual.perAc[1].verdict, 'RUNTIME', JSON.stringify(igual.warnings));
  const retocado = armar(true);
  assert.notStrictEqual(retocado.perAc[1].verdict, 'RUNTIME', JSON.stringify(retocado.warnings));
});

// Cubre lo que nadie cubría: la evidencia que guardó la copia se juzga con el código de la copia, aunque el clon cambie el
// suyo después.
test('E32 la evidencia que guardó la copia no vence porque cambie el código del clon', () => {
  const P = conEvidencia({ declarados: ['src/propio.js'] });
  escribir(P.prod, { 'src/propio.js': 'v1\n' });
  P.enFecha(P.prod, 'código', P.ahora - 600);
  const c = path.join(P.raiz, 'Prod--wt-y');
  git(P.prod, 'worktree', 'add', '-q', '-b', 'wt/y-story-1.1', c);
  escribir(c, { 'src/propio.js': 'v2 de la copia\n' });
  P.enFecha(c, 'feat(1.1): sigue', P.ahora - 300);
  P.fechar(path.join(c, 'src/propio.js'), P.ahora - 300);
  P.humo(null, c);
  escribir(P.prod, { 'src/propio.js': 'v2 del clon\n' });
  P.enFecha(P.prod, 'otro cambio en main', P.ahora + 100);
  const m = P.calcular();
  assert.ok(m.warnings.some((w) => /copia de la historia/.test(w)), JSON.stringify(m.warnings));
  assert.strictEqual(m.perAc[1].verdict, 'RUNTIME', JSON.stringify(m.warnings));
});
