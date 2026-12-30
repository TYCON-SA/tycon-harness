#!/usr/bin/env node
'use strict';
/**
 * undeclared-changes.test.js — el control al cerrar: lo que cambió de verdad contra lo declarado (T34, T35).
 *
 * QUÉ CUIDA: que `complete-step prepare-commit` no deje pasar un archivo que cambió por fuera del registro de Edit/Write
 * y que la historia no nombra (un package.json reescrito con `node -e` llega al commit sin que nadie lo declare). Lo
 * borrado por la terminal que el freno deja pasar (node_modules) sale como aviso; lo que no se puede medir (sin git, sin
 * commit de arranque) se dice, no se da por verde.
 *
 * Corre el CLI real de marker.js contra un HOME temporal y un repo de juguete con commits de fecha fija.
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/undeclared-changes.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { fakeHomeEnv } = require(path.join(__dirname, 'lib', 'fake-home.js'));
const { spawnSync, execFileSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const MARKER = path.join(SCRIPTS, 'marker.js');
const SIN_CIERRE = ['start', 'validate-story', 'plan', 'approve-plan', 'implement', 'run-tests', 'reviewers',
  'adversarial-pass', 'findings', 'live-check'];

const GIT_ENV = {
  GIT_AUTHOR_NAME: 'prueba', GIT_AUTHOR_EMAIL: 'prueba@noreply', GIT_COMMITTER_NAME: 'prueba',
  GIT_COMMITTER_EMAIL: 'prueba@noreply', GIT_AUTHOR_DATE: '2026-10-22T10:00:00Z', GIT_COMMITTER_DATE: '2026-10-22T10:00:00Z',
};
const git = (repo, ...args) => execFileSync('git', ['-C', repo, '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...args], { encoding: 'utf8', env: { ...process.env, ...GIT_ENV } }).trim();

function historia(repo, { modificar = [], fileList = [] } = {}) {
  const storyPath = path.join(repo, 'specs', 'story-9.9.md');
  fs.mkdirSync(path.dirname(storyPath), { recursive: true });
  const fm = ['---', 'story: "9.9"', 'epic: "9"', 'status: in-progress', 'files_to_modify:', ...modificar.map((f) => `  - ${f}`), '---'];
  const cuerpo = ['', '# Story 9.9', '', '## Dev Agent Record', '', '### File List', '', ...fileList.map((f) => `- ${f}`), ''];
  fs.writeFileSync(storyPath, [...fm, ...cuerpo].join('\n'));
  return storyPath;
}

// un repo con su commit de arranque; la historia vive en el mismo repo, ya commiteada
function corral({ conGit = true, modificar = [], fileList = [] } = {}) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'undecl-')));
  const repo = path.join(home, 'repo');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'package.json'), '{"name":"x"}\n');
  fs.writeFileSync(path.join(repo, 'src', 'a.ts'), 'export const a = 1;\n');
  const storyPath = historia(repo, { modificar, fileList });
  let baseSha = null;
  if (conGit) {
    git(repo, 'init', '-q');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'arranque');
    baseSha = git(repo, 'rev-parse', 'HEAD');
  }
  return { home, repo, storyPath, baseSha };
}

function marcador(home, sid, extra) {
  const dir = path.join(home, '.claude', '.tycon-pipeline', 'active');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${sid}.json`), JSON.stringify({
    storyId: '9.9', sessionId: sid, stepScheme: 2, startedAt: '2026-10-22T10:00:00.000Z', lastTouch: '2026-10-22T10:00:00.000Z',
    stepsCompleted: SIN_CIERRE, stepsPending: ['prepare-commit'], filesTouched: [], fileEvents: [], iterations: {},
    ...extra,
  }));
}

function consola(home, sid, lineas) {
  const dir = path.join(home, '.claude', '.tycon-pipeline', 'console-writes');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${sid}.jsonl`), lineas.map((l) => JSON.stringify(l)).join('\n') + '\n');
}

function cerrar(home, sid, env = {}) {
  return spawnSync(process.execPath, [MARKER, 'complete-step', 'prepare-commit'], {
    encoding: 'utf8', env: { ...process.env, ...fakeHomeEnv(home), CLAUDE_CODE_SESSION_ID: sid, TYCON_NO_RUN_CHANGE: undefined, ...env },
  });
}

function lineasDelControl(home) {
  const f = path.join(home, '.claude', '.tycon-pipeline', 'gates.log');
  if (!fs.existsSync(f)) return [];
  return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((g) => g.name === 'undeclared-changes');
}

test('T34 Cierre_CambiosNoDeclarados_Rojo', () => {
  const c = corral({ modificar: ['src/a.ts'] });
  // el package.json cambió por la terminal: no pasó por Edit/Write y la historia no lo nombra
  fs.writeFileSync(path.join(c.repo, 'package.json'), '{"name":"x","version":"2"}\n');
  // lo editado con Edit (está en el registro) y lo nuevo sin rastrear no declarado
  fs.writeFileSync(path.join(c.repo, 'src', 'a.ts'), 'export const a = 2;\n');
  fs.writeFileSync(path.join(c.repo, 'src', 'b.ts'), 'export const b = 1;\n');
  marcador(c.home, 'und-rojo', { storyPath: c.storyPath, repoPath: c.repo, baseSha: c.baseSha, filesTouched: [path.join(c.repo, 'src', 'a.ts')] });
  const r = cerrar(c.home, 'und-rojo');
  assert.notEqual(r.status, 0, r.stderr);
  assert.match(r.stderr, /BLOQUEADO — cambios sin declarar/);
  assert.match(r.stderr, /package\.json/);
  assert.match(r.stderr, /src\/b\.ts/);
  assert.doesNotMatch(r.stderr, /· src\/a\.ts/, 'lo que pasó por Edit/Write está declarado');
  assert.doesNotMatch(r.stderr, /specs\/story-9\.9\.md/, 'la historia misma no sobra');
  assert.match(r.stderr, /File List/, 'dice el remedio');
  assert.match(r.stderr, /revert/i, 'y la otra salida');
  const l = lineasDelControl(c.home);
  assert.equal(l.length, 1);
  assert.equal(l[0].action, 'bloqueo');
  assert.deepEqual(l[0].files.sort(), ['package.json', 'src/b.ts']);
  fs.rmSync(c.home, { recursive: true, force: true });
});

test('T35 Cierre_TodoDeclarado_Verde', () => {
  // package.json declarado en files_to_modify; su lock (cambiado por npm install) cuenta como declarado; src/b.ts en el File List
  const c = corral({ modificar: ['package.json'], fileList: ['src/b.ts'] });
  fs.writeFileSync(path.join(c.repo, 'package.json'), '{"name":"x","version":"2"}\n');
  fs.writeFileSync(path.join(c.repo, 'package-lock.json'), '{"lockfileVersion":3}\n');
  fs.writeFileSync(path.join(c.repo, 'src', 'b.ts'), 'export const b = 1;\n');
  marcador(c.home, 'und-verde', { storyPath: c.storyPath, repoPath: c.repo, baseSha: c.baseSha });
  consola(c.home, 'und-verde', [
    { path: path.join(c.repo, 'node_modules'), ts: '2026-10-22T10:05:00.000Z', kind: 'delete' },
    { path: '/tmp/afuera/node_modules', ts: '2026-10-22T10:05:00.000Z', kind: 'delete' },
    { path: path.join(c.repo, 'build.log'), ts: '2026-10-22T10:05:00.000Z' },
  ]);
  const r = cerrar(c.home, 'und-verde');
  assert.doesNotMatch(r.stderr, /cambios sin declarar/, r.stderr);
  assert.match(r.stderr, /borrado por la terminal.*node_modules/s, 'el borrado sale como aviso');
  assert.doesNotMatch(r.stderr, /\/tmp\/afuera/, 'sólo lo de adentro del repo');
  const l = lineasDelControl(c.home);
  assert.equal(l.length, 1);
  assert.equal(l[0].action, 'verde');
  assert.equal(l[0].deletes, 1);

  // con el registro de la consola apagado, el aviso lo dice en vez de callar
  marcador(c.home, 'und-apagado', { storyPath: c.storyPath, repoPath: c.repo, baseSha: c.baseSha });
  const a = cerrar(c.home, 'und-apagado', { TYCON_NO_RUN_CHANGE: '1' });
  assert.match(a.stderr, /los borrados por la terminal no se registraron/);
  fs.rmSync(c.home, { recursive: true, force: true });

  // sin git: no mide, lo dice y no frena por esto
  const s = corral({ conGit: false });
  fs.writeFileSync(path.join(s.repo, 'package.json'), '{"name":"y"}\n');
  marcador(s.home, 'und-singit', { storyPath: s.storyPath, repoPath: s.repo, baseSha: 'abc1234' });
  const g = cerrar(s.home, 'und-singit');
  assert.match(g.stderr, /cambios sin declarar: no medido: /);
  assert.doesNotMatch(g.stderr, /BLOQUEADO — cambios sin declarar/);
  assert.equal(lineasDelControl(s.home)[0].action, 'no-medido');
  fs.rmSync(s.home, { recursive: true, force: true });

  // la historia que no se lee: no mide
  const h = corral();
  fs.writeFileSync(path.join(h.repo, 'package.json'), '{"name":"h"}\n');
  marcador(h.home, 'und-sinhistoria', { storyPath: path.join(h.repo, 'specs', 'no-esta.md'), repoPath: h.repo, baseSha: h.baseSha });
  assert.match(cerrar(h.home, 'und-sinhistoria').stderr, /cambios sin declarar: no medido: no pude leer la historia/);
  fs.rmSync(h.home, { recursive: true, force: true });

  // sin commit de arranque en el marcador: tampoco mide
  const b = corral();
  fs.writeFileSync(path.join(b.repo, 'package.json'), '{"name":"z"}\n');
  marcador(b.home, 'und-sinbase', { storyPath: b.storyPath, repoPath: b.repo });
  const n = cerrar(b.home, 'und-sinbase');
  assert.match(n.stderr, /cambios sin declarar: no medido: .*commit de arranque/);
  assert.equal(lineasDelControl(b.home)[0].action, 'no-medido');
  fs.rmSync(b.home, { recursive: true, force: true });
});

test('T35 Cierre_LoDeclarado_LocksFileListYRegistro', () => {
  const uc = require(path.join(SCRIPTS, 'lib', 'undeclared-changes.js'));
  const c = corral({ modificar: ['app/App.csproj'] });
  // el File List en prosa, con rutas entre comillas invertidas
  fs.appendFileSync(c.storyPath, 'Público: `src/c.ts` y `src/d.ts`, más la story.\n');
  for (const [f, t] of [['package-lock.json', '{}'], ['app/App.csproj', '<Project/>'], ['app/packages.lock.json', '{}'],
    ['src/c.ts', 'c'], ['src/d.ts', 'd'], ['.advisors/x/findings.json', '[]']]) {
    fs.mkdirSync(path.dirname(path.join(c.repo, f)), { recursive: true });
    fs.writeFileSync(path.join(c.repo, f), `${t}\n`);
  }
  const r = uc.computeUndeclared({ repo: c.repo, baseSha: c.baseSha, storyPath: c.storyPath });
  assert.equal(r.medido, true);
  // el lock de npm sin su package.json declarado sobra; el de NuGet con su .csproj declarado no; .advisors no cuenta
  assert.deepEqual(r.sobra, ['package-lock.json']);

  // una línea rota del registro de la consola: el aviso dice que puede estar incompleto
  const estado = path.join(c.home, 'estado');
  fs.mkdirSync(path.join(estado, 'console-writes'), { recursive: true });
  // la línea buena con JSON.stringify: armada a mano, la `\` de una ruta de Windows sería un escape inválido
  fs.writeFileSync(path.join(estado, 'console-writes', 's.jsonl'), `${JSON.stringify({ path: path.join(c.repo, 'node_modules'), kind: 'delete' })}\n{roto\n`);
  const cw = uc.consoleWritesOf(estado, 's');
  assert.equal(cw.lineas.length, 1);
  assert.match(cw.problemas.join(' '), /1 línea\(s\) ilegible/);
  const r2 = uc.computeUndeclared({ repo: c.repo, baseSha: c.baseSha, storyPath: c.storyPath, consola: cw.lineas, consolaProblemas: cw.problemas });
  assert.match(r2.avisos.join('\n'), /pueden estar incompletos/);
  assert.match(r2.avisos.join('\n'), /borrado por la terminal: node_modules/);
  fs.rmSync(c.home, { recursive: true, force: true });
});

test('T35 Cierre_LoQueNoEsDeLaEjecucion_NoSobra', () => {
  const uc = require(path.join(SCRIPTS, 'lib', 'undeclared-changes.js'));
  const c = corral({ modificar: ['src/a.ts'] });
  const arranque = '2026-10-22T12:00:00.000Z';
  const antes = new Date('2026-10-22T11:00:00.000Z');
  // ya estaban antes de arrancar: un archivo sin rastrear y uno rastreado con cambios sin commitear
  fs.writeFileSync(path.join(c.repo, 'guard-old.sh'), 'x\n');
  fs.writeFileSync(path.join(c.repo, 'package.json'), '{"name":"previo"}\n');
  for (const f of ['guard-old.sh', 'package.json']) fs.utimesSync(path.join(c.repo, f), antes, antes);
  // lo que el arranque agrega al .gitignore
  fs.writeFileSync(path.join(c.repo, '.gitignore'), '\n# arnés\n**/.advisors/*\n!**/.advisors/dod-runtime/\n');
  // el registro con otra forma de la misma ruta (un enlace en el medio)
  const enlace = path.join(c.home, 'enlace');
  fs.symlinkSync(c.repo, enlace);
  fs.writeFileSync(path.join(c.repo, 'src', 'a.ts'), 'export const a = 3;\n');
  fs.writeFileSync(path.join(c.repo, 'src', 'e.ts'), 'e\n');
  const r = uc.computeUndeclared({ repo: c.repo, baseSha: c.baseSha, storyPath: c.storyPath, startedAt: arranque,
    registrados: [path.join(enlace, 'src', 'e.ts')] });
  assert.equal(r.medido, true);
  assert.deepEqual(r.sobra, [], JSON.stringify(r));
  assert.deepEqual(r.previos, ['guard-old.sh', 'package.json']);
  assert.match(r.avisos.join('\n'), /antes de arrancar/);
  // una línea del .gitignore que no es del arranque sí cuenta
  fs.appendFileSync(path.join(c.repo, '.gitignore'), 'secretos/\n');
  assert.deepEqual(uc.computeUndeclared({ repo: c.repo, baseSha: c.baseSha, storyPath: c.storyPath, startedAt: arranque,
    registrados: [path.join(c.repo, 'src', 'e.ts')] }).sobra, ['.gitignore']);
  // un .gitignore ya rastreado: lo que el arranque le agrega no cuenta; una línea borrada sí
  fs.writeFileSync(path.join(c.repo, '.gitignore'), 'build/\n');
  git(c.repo, 'add', '.gitignore');
  git(c.repo, 'commit', '-q', '-m', 'gitignore');
  const base2 = git(c.repo, 'rev-parse', 'HEAD');
  fs.appendFileSync(path.join(c.repo, '.gitignore'), '\n**/.advisors/*\n');
  const conArranque = uc.computeUndeclared({ repo: c.repo, baseSha: base2, storyPath: c.storyPath, startedAt: arranque, registrados: [path.join(c.repo, 'src', 'e.ts'), path.join(c.repo, 'src', 'a.ts')] });
  assert.ok(!conArranque.sobra.includes('.gitignore'), JSON.stringify(conArranque));
  fs.writeFileSync(path.join(c.repo, '.gitignore'), '**/.advisors/*\n');
  assert.ok(uc.computeUndeclared({ repo: c.repo, baseSha: base2, storyPath: c.storyPath, startedAt: arranque }).sobra.includes('.gitignore'), 'una línea borrada cuenta');
  fs.rmSync(c.home, { recursive: true, force: true });
});

// 🔴 Falla con: el cierre que pedía declarar en el File List lo que generan los guiones del arnés para la historia (las
// capturas de la maqueta en cada ancho, su informe y la guía HTML del tester), que nadie escribe a mano.
test('T35 Cierre_LoQueGeneraElArnes_NoSobra', () => {
  const uc = require(path.join(SCRIPTS, 'lib', 'undeclared-changes.js'));
  const c = corral({ modificar: ['src/a.ts'] });
  const qa = path.join(c.repo, 'specs', 'qa');
  fs.mkdirSync(qa, { recursive: true });
  const generados = ['9.9-mockup-1440.png', '9.9-mockup-390.png', '9.9-mockup-review.json', 'story-9.9-guia-qa.html'];
  for (const f of generados) fs.writeFileSync(path.join(qa, f), 'x\n');
  // otro archivo en la misma carpeta, con otro nombre, sigue contando
  fs.writeFileSync(path.join(qa, '9.9-notas.md'), 'x\n');
  fs.writeFileSync(path.join(c.repo, 'src', 'a.ts'), 'export const a = 2;\n');
  const r = uc.computeUndeclared({ repo: c.repo, baseSha: c.baseSha, storyPath: c.storyPath, registrados: [path.join(c.repo, 'src', 'a.ts')] });
  assert.equal(r.medido, true);
  assert.deepEqual(r.sobra, ['specs/qa/9.9-notas.md'], JSON.stringify(r));
  assert.match(r.avisos.join('\n'), /generado\(s\) por el arnés.*9\.9-mockup-1440\.png/);
  // un enlace con el nombre de una captura no exime nada: ni a sí mismo ni al archivo al que apunta
  fs.rmSync(path.join(qa, '9.9-mockup-390.png'));
  fs.writeFileSync(path.join(c.repo, 'src', 'b.ts'), 'export const b = 1;\n');
  fs.symlinkSync(path.join(c.repo, 'src', 'b.ts'), path.join(qa, '9.9-mockup-390.png'));
  const conEnlace = uc.computeUndeclared({ repo: c.repo, baseSha: c.baseSha, storyPath: c.storyPath, registrados: [path.join(c.repo, 'src', 'a.ts')] });
  assert.ok(conEnlace.sobra.includes('src/b.ts'), JSON.stringify(conEnlace));
  assert.ok(conEnlace.sobra.includes('specs/qa/9.9-mockup-390.png'), JSON.stringify(conEnlace));
  fs.rmSync(c.home, { recursive: true, force: true });
});

// 🔴 Falla con: la firma que escribe `marker.js runtime-waiver` en `.tycon/runtime-waivers/` frenada como «cambio sin
// declarar» (T-1202). Un archivo con otro nombre, o editado a mano después, sigue contando.
test('T1202 Cierre_LaFirmaQueEscribeElArnes_NoSobra', () => {
  const uc = require(path.join(SCRIPTS, 'lib', 'undeclared-changes.js'));
  const SRF = require(path.join(SCRIPTS, 'lib', 'signed-record-folder.js'));
  const c = corral({ modificar: ['src/a.ts'] });
  fs.writeFileSync(path.join(c.repo, 'src', 'a.ts'), 'export const a = 2;\n');
  const firma = SRF.escribir(c.repo, '.tycon/runtime-waivers.jsonl', { story: '9.9', acs: [1], chain: 'x' });
  const rel = path.relative(c.repo, firma).split(path.sep).join('/');
  const otra = path.join(c.repo, '.tycon', 'runtime-waivers', 'a-mano.json');
  fs.writeFileSync(otra, '{"story":"9.9"}\n');
  const medir = () => uc.computeUndeclared({ repo: c.repo, baseSha: c.baseSha, storyPath: c.storyPath, registrados: [path.join(c.repo, 'src', 'a.ts')] });
  const r = medir();
  assert.equal(r.medido, true);
  assert.deepEqual(r.sobra, ['.tycon/runtime-waivers/a-mano.json'], JSON.stringify(r));
  assert.match(r.avisos.join('\n'), /firma\(s\) escrita\(s\) por el arnés/);
  // editada a mano después: su nombre ya no es la huella de su contenido
  fs.writeFileSync(firma, '{"story":"9.9","acs":[1,2],"chain":"x"}\n');
  assert.ok(medir().sobra.includes(rel), 'editada, cuenta');
  fs.rmSync(c.home, { recursive: true, force: true });
});

// 🔴 Falla con: la constancia de un cambio de controles que escribe la firma del dueño (`run-base-controls.sh approve`)
// frenada como «cambio sin declarar» al cerrar «Preparar el pull request»: nombrarla toca la historia y pide otra vuelta
// de revisores (T-1722). Sólo la constancia entera y nombrada por su huella no cuenta: un archivo cualquiera en la carpeta,
// uno a medias, uno con otro nombre o con un hash que sus reglas no dan siguen contando.
test('T1722 Cierre_LaConstanciaDeControlesFirmada_NoSobra', () => {
  const uc = require(path.join(SCRIPTS, 'lib', 'undeclared-changes.js'));
  const c = corral({ modificar: ['src/a.ts'] });
  fs.writeFileSync(path.join(c.repo, 'src', 'a.ts'), 'export const a = 2;\n');
  const sha = (t) => require('crypto').createHash('sha256').update(t).digest('hex');
  const huella = (reglas) => sha(reglas.map((x) => `${x.path}\t${x.blob}\n`).sort().join(''));
  const texto = (reglas, hash = huella(reglas)) => `${JSON.stringify({ hash, rules: reglas, at: '2026-12-19', by: 'dueño' })}\n`;
  const poner = (rel, t) => { fs.mkdirSync(path.dirname(path.join(c.repo, rel)), { recursive: true }); fs.writeFileSync(path.join(c.repo, rel), t); return rel; };
  const reglas = (n) => [{ path: `scripts/ci/control-${n}.js`, blob: String(n).repeat(40) }];
  // las dos carpetas de constancias: la del repo público y la del repo de mantenimiento
  const buena = poner(`.github/control-changes/${huella(reglas(1))}.json`, texto(reglas(1)));
  const deMantenimiento = poner(`.tycon/control-changes/${huella(reglas(2))}.json`, texto(reglas(2)));
  const malas = [
    poner('.github/control-changes/notas.json', '{"x":1}\n'),
    poner(`.github/control-changes/${huella(reglas(3))}.json`, texto(reglas(3)).slice(0, 40)),
    poner('.github/control-changes/otro-nombre.json', texto(reglas(4))),
    poner(`.github/control-changes/${'0'.repeat(64)}.json`, texto(reglas(5), '0'.repeat(64))),
    poner(`.github/control-changes/${sha('')}.json`, texto([], sha(''))),
    poner(`.github/control-changes/sub/${huella(reglas(6))}.json`, texto(reglas(6))),
    poner(`.github/control-changes/${huella([{ path: '../fuera.js', blob: 'a' }])}.json`, texto([{ path: '../fuera.js', blob: 'a' }])),
    poner(`.github/control-changes/${huella(reglas(7))}.txt`, texto(reglas(7))),
    // una regla sin blob
    poner(`.github/control-changes/${huella([{ path: 'scripts/ci/x.js' }])}.json`, texto([{ path: 'scripts/ci/x.js' }])),
  ];
  // una vía o una clase que el juez no acepta (run-base-controls.sh approvalProblem): el hash sólo cubre las reglas
  for (const [n, extra] of [[10, { via: 'cualquiera' }], [11, { clase: 'refresh-after-main' }], [12, { via: 'delegacion' }],
    [13, { via: 'delegacion', clase: 'otra', quote: 'q', maquina: 'm', signed_by_session: 's' }]]) {
    malas.push(poner(`.github/control-changes/${huella(reglas(n))}.json`, `${JSON.stringify({ hash: huella(reglas(n)), rules: reglas(n), ...extra })}\n`));
  }
  const delegada = poner(`.github/control-changes/${huella(reglas(14))}.json`,
    `${JSON.stringify({ hash: huella(reglas(14)), rules: reglas(14), via: 'delegacion', quote: 'sí', maquina: 'm', signed_by_session: 's' })}\n`);
  // un enlace con el nombre de una constancia entera: lo que cuenta es el archivo, no a dónde apunta
  const destino = poner('src/c.json', texto(reglas(8)));
  const enlace = `.github/control-changes/${huella(reglas(8))}.json`;
  let conEnlace = true;
  try { fs.symlinkSync(path.join(c.repo, destino), path.join(c.repo, enlace)); } catch (_) { conEnlace = false; }
  const r = uc.computeUndeclared({ repo: c.repo, baseSha: c.baseSha, storyPath: c.storyPath, registrados: [path.join(c.repo, 'src', 'a.ts')] });
  assert.equal(r.medido, true);
  assert.ok(!r.sobra.includes(buena), `la constancia entera no sobra: ${JSON.stringify(r)}`);
  assert.ok(!r.sobra.includes(deMantenimiento), `la de la carpeta de mantenimiento tampoco: ${JSON.stringify(r)}`);
  assert.ok(!r.sobra.includes(delegada), `la delegada con sus campos tampoco: ${JSON.stringify(r)}`);
  for (const m of malas) assert.ok(r.sobra.includes(m), `${m} cuenta: ${JSON.stringify(r.sobra)}`);
  if (conEnlace) assert.ok(r.sobra.includes(enlace), `el enlace cuenta: ${JSON.stringify(r.sobra)}`);
  assert.match(r.avisos.join('\n'), /constancia\(s\) de cambio de control/);
  // editada a mano después de la firma: su nombre ya no es su huella
  fs.writeFileSync(path.join(c.repo, buena), texto([...reglas(1), { path: 'src/a.ts', blob: 'f'.repeat(40) }], huella(reglas(1))));
  assert.ok(uc.computeUndeclared({ repo: c.repo, baseSha: c.baseSha, storyPath: c.storyPath, registrados: [path.join(c.repo, 'src', 'a.ts')] }).sobra.includes(buena), 'editada, cuenta');
  fs.rmSync(c.home, { recursive: true, force: true });
});

// 🔴 Falla con: el registro del modo de trabajo, que escribe el arnés con el click de la persona, frenado como «cambio sin
// declarar» cuando se escribió después de arrancar (el trabajo se abrió antes de que hubiera modos, o cambió de modo),
// esté commiteado o no: la salida que da el freno, revertirlo, borra lo que eligió la persona. Uno que el arranque ya
// tenía, cambiado o borrado, el de otra rama, uno que no se llama como su contenido, otro archivo en esas carpetas y un
// enlace siguen contando. Y uno que el arnés no da por bueno, también preparado con `git add`: la CI no lo distingue.
test('Cierre_ElRegistroDelModo_NoSobra @story-9.24', (t) => {
  const uc = require(path.join(SCRIPTS, 'lib', 'undeclared-changes.js'));
  const c = corral({ modificar: ['src/a.ts'] });
  const poner = (rel, t = '{}\n') => { fs.mkdirSync(path.dirname(path.join(c.repo, rel)), { recursive: true }); fs.writeFileSync(path.join(c.repo, rel), t); return rel; };
  // como lo escribe el arnés, con la huella del contenido por nombre; `bueno`: el click de la persona está en esta máquina
  const buenos = [];
  t.mock.method(require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'work-mode-choice.js')), 'read', () => ({ aceptados: buenos }));
  const conSuNombre = (reg, { carpeta = '.tycon/work-mode-choices', bueno = true } = {}) => {
    if (bueno) buenos.push(reg);
    const renglon = JSON.stringify(reg);
    return poner(`${carpeta}/${require(path.join(SCRIPTS, 'lib', 'signed-record-folder.js')).nombreDe(renglon)}`, `${renglon}\n`);
  };
  const cambio = git(c.repo, 'rev-parse', '--abbrev-ref', 'HEAD');
  const [cambiado, borrado] = [conSuNombre({ cambio, n: 1 }), conSuNombre({ cambio, n: 2 })];
  git(c.repo, 'add', '-A');
  git(c.repo, 'commit', '-q', '-m', 'arranque con registros');
  const baseSha = git(c.repo, 'rev-parse', 'HEAD');
  poner(cambiado, '{"modo":"otro"}\n');
  fs.rmSync(path.join(c.repo, borrado));
  const commiteado = conSuNombre({ cambio, n: 3 });
  git(c.repo, 'add', commiteado);
  git(c.repo, 'commit', '-q', '-m', 'el modo');
  const sinCommitear = conSuNombre({ cambio, n: 4 });
  const inventado = conSuNombre({ cambio, n: 8 }, { bueno: false });
  git(c.repo, 'add', inventado);
  const cuentan = [conSuNombre({ cambio, n: 7 }, { bueno: false }), inventado, cambiado, borrado, poner('.tycon/otro.json'), poner('.tycon/work-mode-choices/nota.md'), poner('.tycon/work-mode-choices/sub/x.json'),
    conSuNombre({ cambio: 'otra', n: 5 }), poner('.tycon/work-mode-choices/mano.json', `{"cambio":"${cambio}"}\n`)];
  const enlace = `.tycon/work-mode-choices/${'5'.repeat(64)}.json`;
  try { fs.symlinkSync(path.join(c.repo, 'src', 'a.ts'), path.join(c.repo, enlace)); cuentan.push(enlace); } catch (_) { /* sin permiso para enlaces */ }
  const medir = (o = {}) => uc.computeUndeclared({ repo: c.repo, baseSha, storyPath: c.storyPath, ...o });
  const r = medir();
  assert.deepEqual(r.sobra, cuentan.sort(), 'sólo los dos registros nuevos dejan de contar');
  assert.match(r.avisos.join('\n'), /registro\(s\) del modo de trabajo \(no cuenta\(n\)\)/);
  assert.ok([commiteado, sinCommitear].every((f) => r.avisos.join('\n').includes(f)), r.avisos.join('\n'));
  // la ejecución en una subcarpeta: una carpeta con ese nombre adentro no es la del repo
  const adentro = conSuNombre({ cambio, n: 6 }, { carpeta: 'src/.tycon/work-mode-choices' });
  assert.ok(medir({ repo: path.join(c.repo, 'src') }).sobra.includes(adentro.slice('src/'.length)));
  fs.rmSync(c.home, { recursive: true, force: true });
});

// 🔴 Falla con: una constancia que ya estaba guardada al arrancar, editada después en un campo que su hash no cubre (la
// ficha), eximida porque conserva su nombre; o la ejecución en una subcarpeta del repo, que eximiría una carpeta con el
// nombre de la de constancias que no es la del repo (T-1722).
test('T1722 Cierre_ConstanciaYaGuardadaOEnUnaSubcarpeta_Sobra', () => {
  const uc = require(path.join(SCRIPTS, 'lib', 'undeclared-changes.js'));
  const huella = (reglas) => require('crypto').createHash('sha256').update(reglas.map((x) => `${x.path}\t${x.blob}\n`).sort().join('')).digest('hex');
  const reglas = [{ path: 'scripts/ci/control.js', blob: '1'.repeat(40) }];
  const texto = (extra = {}) => `${JSON.stringify({ hash: huella(reglas), rules: reglas, at: '2026-12-19', by: 'dueño', ...extra })}\n`;
  const rel = `.github/control-changes/${huella(reglas)}.json`;
  // guardada en el arranque y editada después
  const c = corral({ modificar: ['src/a.ts'] });
  fs.mkdirSync(path.join(c.repo, '.github', 'control-changes'), { recursive: true });
  fs.writeFileSync(path.join(c.repo, rel), texto({ ficha: 'T-1' }));
  git(c.repo, 'add', '-A');
  git(c.repo, 'commit', '-q', '-m', 'con la constancia');
  const base = git(c.repo, 'rev-parse', 'HEAD');
  fs.writeFileSync(path.join(c.repo, rel), texto({ ficha: 'T-2' }));
  const r = uc.computeUndeclared({ repo: c.repo, baseSha: base, storyPath: c.storyPath });
  assert.ok(r.sobra.includes(rel), `la editada cuenta: ${JSON.stringify(r)}`);
  fs.rmSync(c.home, { recursive: true, force: true });
  // la ejecución en una subcarpeta: su `.github/control-changes/` no es la carpeta de constancias del repo
  const d = corral({ modificar: ['src/a.ts'] });
  const sub = path.join(d.repo, 'sub');
  fs.mkdirSync(path.join(sub, '.github', 'control-changes'), { recursive: true });
  fs.writeFileSync(path.join(sub, 'x.txt'), 'x\n');
  git(d.repo, 'add', '-A');
  git(d.repo, 'commit', '-q', '-m', 'sub');
  const baseSub = git(d.repo, 'rev-parse', 'HEAD');
  fs.writeFileSync(path.join(sub, rel), texto());
  const r2 = uc.computeUndeclared({ repo: sub, baseSha: baseSub, storyPath: d.storyPath });
  assert.ok(r2.sobra.includes(rel), `en la subcarpeta cuenta: ${JSON.stringify(r2)}`);
  fs.rmSync(d.home, { recursive: true, force: true });
});

test('T35 Cierre_RepoEnUnaSubcarpeta_YFileListConSubtitulos', () => {
  const uc = require(path.join(SCRIPTS, 'lib', 'undeclared-changes.js'));
  const c = corral();
  const sub = path.join(c.repo, 'app');
  fs.mkdirSync(path.join(sub, 'src'), { recursive: true });
  fs.writeFileSync(path.join(sub, 'src', 'x.ts'), 'x\n');
  git(c.repo, 'add', '-A');
  git(c.repo, 'commit', '-q', '-m', 'sub');
  const base = git(c.repo, 'rev-parse', 'HEAD');
  fs.writeFileSync(path.join(sub, 'src', 'x.ts'), 'y\n');
  fs.writeFileSync(path.join(sub, 'src', 'z.ts'), 'z\n');
  // afuera de la subcarpeta: no es de esta ejecución
  fs.writeFileSync(path.join(c.repo, 'src', 'a.ts'), 'otro\n');
  const historia = path.join(c.home, 'historia.md');
  fs.writeFileSync(historia, '---\nstory: "9.9"\nfiles_to_modify:\n  - src/x.ts\n---\n\n## Dev Agent Record\n\n### File List\n\n#### Nuevos\n\n- `src/z.ts`\n\n## Change Log\n\n- `src/otro.ts`\n');
  const r = uc.computeUndeclared({ repo: sub, baseSha: base, storyPath: historia });
  assert.equal(r.medido, true);
  assert.deepEqual(r.sobra, [], JSON.stringify(r));
  assert.deepEqual(uc.fileListOf(fs.readFileSync(historia, 'utf8')), ['src/z.ts']);
  fs.rmSync(c.home, { recursive: true, force: true });
});

// Una tanda que sale de main después de que otra story entró: el diff contra el arranque de la tanda anterior trae los
// archivos de esa story. Se descuenta un archivo sólo si las tres cosas son ciertas: su contenido es el de origin/main,
// entró a main después del arranque, y la ejecución no lo tocó nunca. Si falta cualquiera, sigue contando.
// Main avanza en otra copia, como en la plataforma, y la ejecución lo trae con un fast-forward, como un pull. Lo que se
// commitea en la copia de la ejecución es de la ejecución: main no se puede simular ahí. `cambiar(otra)` trabaja sobre
// la otra copia.
function mainAvanza(c, mensaje, cambiar) {
  const otra = fs.mkdtempSync(path.join(c.home, 'otra-'));
  git(c.home, 'clone', '-q', c.repo, otra);
  cambiar(otra);
  git(otra, 'add', '-A');
  git(otra, 'commit', '-q', '-m', mensaje);
  git(c.repo, 'fetch', '-q', otra, 'HEAD');
  git(c.repo, 'update-ref', 'refs/remotes/origin/main', 'FETCH_HEAD');
  git(c.repo, 'merge', '-q', '--ff-only', 'FETCH_HEAD');
}

function conMainAdelante() {
  const c = corral({ modificar: ['src/a.ts'] });
  // otra story entra a main después del arranque: un archivo nuevo y uno cambiado
  mainAvanza(c, 'merge de otra story', (otra) => {
    fs.mkdirSync(path.join(otra, 'otra'), { recursive: true });
    fs.writeFileSync(path.join(otra, 'otra', 'vigilante.js'), 'module.exports = 1;\n');
    fs.writeFileSync(path.join(otra, 'package.json'), '{"name":"x","otra":true}\n');
  });
  // y la tanda trabaja encima
  fs.writeFileSync(path.join(c.repo, 'src', 'a.ts'), 'export const a = 2;\n');
  return c;
}

test('T35 Cierre_LoQueEntroPorMain_NoSobra @story-8.115 @ac-11', () => {
  const uc = require(path.join(SCRIPTS, 'lib', 'undeclared-changes.js'));
  const c = conMainAdelante();
  const r = uc.computeUndeclared({ repo: c.repo, baseSha: c.baseSha, storyPath: c.storyPath, registrados: [path.join(c.repo, 'src', 'a.ts')] });
  assert.equal(r.medido, true);
  assert.deepEqual(r.sobra, [], JSON.stringify(r));
  assert.match(r.avisos.join('\n'), /entró por main.*otra\/vigilante\.js/s, 'lo descontado se dice');
  fs.rmSync(c.home, { recursive: true, force: true });
});

test('T34 Cierre_LoQueEntroPorMain_SiLaEjecucionLoToco_Sobra @story-8.115 @ac-11', () => {
  const uc = require(path.join(SCRIPTS, 'lib', 'undeclared-changes.js'));
  const c = conMainAdelante();
  // la ejecución lo tocó por la terminal (lo restauró desde main): igual al de main, pero cuenta
  const r = uc.computeUndeclared({ repo: c.repo, baseSha: c.baseSha, storyPath: c.storyPath, registrados: [path.join(c.repo, 'src', 'a.ts')],
    consola: [{ path: path.join(c.repo, 'otra', 'vigilante.js'), kind: 'restore' }] });
  assert.deepEqual(r.sobra, ['otra/vigilante.js'], JSON.stringify(r));
  // uno que entró por main pero la tanda dejó distinto: también cuenta
  fs.writeFileSync(path.join(c.repo, 'package.json'), '{"name":"x","otra":false}\n');
  const r2 = uc.computeUndeclared({ repo: c.repo, baseSha: c.baseSha, storyPath: c.storyPath, registrados: [path.join(c.repo, 'src', 'a.ts')] });
  assert.deepEqual(r2.sobra, ['package.json'], JSON.stringify(r2));
  // sin origin/main no hay con qué comparar: nada se descuenta
  git(c.repo, 'update-ref', '-d', 'refs/remotes/origin/main');
  const r3 = uc.computeUndeclared({ repo: c.repo, baseSha: c.baseSha, storyPath: c.storyPath, registrados: [path.join(c.repo, 'src', 'a.ts')] });
  assert.deepEqual(r3.sobra, ['otra/vigilante.js', 'package.json'], JSON.stringify(r3));
  fs.rmSync(c.home, { recursive: true, force: true });
});

test('T34 Cierre_IgualAMainPeroSinEntrarDespuesDelArranque_Sobra @story-8.115 @ac-11', () => {
  const uc = require(path.join(SCRIPTS, 'lib', 'undeclared-changes.js'));
  const c = corral({ modificar: ['src/a.ts'] });
  // main quedó atrás: el arranque es un commit posterior que cambió el package.json
  git(c.repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  const deMain = fs.readFileSync(path.join(c.repo, 'package.json'), 'utf8');
  fs.writeFileSync(path.join(c.repo, 'package.json'), '{"name":"arranque"}\n');
  git(c.repo, 'commit', '-q', '-am', 'arranque de la tanda');
  const base = git(c.repo, 'rev-parse', 'HEAD');
  // la tanda lo devuelve a mano al contenido de main, sin Edit: igual a main, pero no entró a main después del arranque
  fs.writeFileSync(path.join(c.repo, 'package.json'), deMain);
  const r = uc.computeUndeclared({ repo: c.repo, baseSha: base, storyPath: c.storyPath });
  assert.deepEqual(r.sobra, ['package.json'], JSON.stringify(r));
  fs.rmSync(c.home, { recursive: true, force: true });
});

// Poner la rama al día con main: lo que trajo un merge (incluida la resolución, que el log de main no muestra) y lo que
// main borró no son de la ejecución. Lo que la ejecución borró y main conserva, sí.
test('T35 Cierre_LoQueEntroPorUnMergeDeMain_NoSobra', () => {
  const uc = require(path.join(SCRIPTS, 'lib', 'undeclared-changes.js'));
  const c = corral({ modificar: ['src/a.ts'] });
  // main, en otra copia: otra rama entra con un merge, y la resolución agrega un archivo que no viene de ningún commit
  // de las ramas
  const otra = fs.mkdtempSync(path.join(c.home, 'otra-'));
  git(c.home, 'clone', '-q', c.repo, otra);
  git(otra, 'checkout', '-q', '-b', 'lado');
  fs.writeFileSync(path.join(otra, 'lado.js'), 'module.exports = 1;\n');
  git(otra, 'add', '-A'); git(otra, 'commit', '-q', '-m', 'lado');
  git(otra, 'checkout', '-q', '-b', 'principal', c.baseSha);
  fs.writeFileSync(path.join(otra, 'principal.js'), 'module.exports = 2;\n');
  git(otra, 'add', '-A'); git(otra, 'commit', '-q', '-m', 'principal');
  git(otra, 'merge', '-q', '--no-ff', '--no-commit', 'lado');
  fs.writeFileSync(path.join(otra, 'resolucion.js'), 'module.exports = 3;\n');
  git(otra, 'add', '-A'); git(otra, 'commit', '-q', '-m', 'merge de lado');
  // la ejecución lo trae con un fast-forward, como un pull
  git(c.repo, 'fetch', '-q', otra, 'principal');
  git(c.repo, 'update-ref', 'refs/remotes/origin/main', 'FETCH_HEAD');
  git(c.repo, 'merge', '-q', '--ff-only', 'FETCH_HEAD');
  fs.writeFileSync(path.join(c.repo, 'src', 'a.ts'), 'export const a = 2;\n');
  const r = uc.computeUndeclared({ repo: c.repo, baseSha: c.baseSha, storyPath: c.storyPath, registrados: [path.join(c.repo, 'src', 'a.ts')] });
  assert.equal(r.medido, true);
  assert.deepEqual(r.sobra, [], JSON.stringify(r));
  assert.match(r.avisos.join('\n'), /entró por main.*resolucion\.js/s, 'lo descontado se dice');
  fs.rmSync(c.home, { recursive: true, force: true });
});

// Lo que commiteó la propia ejecución no entró «por main» aunque main ya lo tenga (A381): la ejecución trabaja sobre la
// misma rama que se usa de troncal y empuja, o su rama ya se mezcló en main. La topología no lo distingue de un pull: lo
// distingue que el commit se hizo en esta copia.
test('T34 Cierre_LoCommiteadoPorLaEjecucionYaEnLaTroncal_Sobra @A381', () => {
  // 🔴 rojo si: se descuenta todo lo que la troncal cambió desde el arranque → lo que la ejecución commiteó y empujó a
  //    la troncal sale «entró por main» y un archivo escrito por un comando, sin declarar, cierra en verde.
  const uc = require(path.join(SCRIPTS, 'lib', 'undeclared-changes.js'));
  const c = corral({ modificar: ['src/a.ts'] });
  fs.writeFileSync(path.join(c.repo, 'src', 'a.ts'), 'export const a = 2;\n');
  fs.writeFileSync(path.join(c.repo, 'generado.js'), 'module.exports = 3;\n');
  git(c.repo, 'add', '-A'); git(c.repo, 'commit', '-q', '-m', 'la ejecución, sobre la troncal');
  git(c.repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  const registrados = [path.join(c.repo, 'src', 'a.ts')];
  const r = uc.computeUndeclared({ repo: c.repo, baseSha: c.baseSha, storyPath: c.storyPath, registrados });
  assert.deepEqual(r.sobra, ['generado.js'], `sobre la troncal: ${JSON.stringify(r)}`);
  // su rama, mezclada en main por un merge que se hizo en otro lado (la plataforma): tampoco entró por main
  const d = corral({ modificar: ['src/a.ts'] });
  git(d.repo, 'checkout', '-q', '-b', 'story/9.9');
  fs.writeFileSync(path.join(d.repo, 'src', 'a.ts'), 'export const a = 2;\n');
  fs.writeFileSync(path.join(d.repo, 'generado.js'), 'module.exports = 3;\n');
  git(d.repo, 'add', '-A'); git(d.repo, 'commit', '-q', '-m', 'la ejecución, en su rama');
  const fusion = git(d.repo, 'commit-tree', 'HEAD^{tree}', '-p', d.baseSha, '-p', 'HEAD', '-m', 'Merge pull request #1');
  git(d.repo, 'update-ref', 'refs/remotes/origin/main', fusion);
  const r2 = uc.computeUndeclared({ repo: d.repo, baseSha: d.baseSha, storyPath: d.storyPath, registrados: [path.join(d.repo, 'src', 'a.ts')] });
  assert.deepEqual(r2.sobra, ['generado.js'], `rama mezclada: ${JSON.stringify(r2)}`);
  fs.rmSync(c.home, { recursive: true, force: true });
  fs.rmSync(d.home, { recursive: true, force: true });
});

// La ejecución commitea sobre la troncal, main avanzó en otra copia, y se pone al día reescribiendo sus commits encima
// de main antes de empujar: git anota cada paso con el comando entero, y tras un choque con otro verbo.
function sobreLaTroncalConMainAdelante() {
  const c = corral({ modificar: ['src/a.ts', 'package.json'] });
  const otra = fs.mkdtempSync(path.join(c.home, 'otra-'));
  git(c.home, 'clone', '-q', c.repo, otra);
  fs.writeFileSync(path.join(otra, 'principal.js'), 'module.exports = "main";\n');
  fs.writeFileSync(path.join(otra, 'package.json'), '{"name":"x","main":true}\n');
  git(otra, 'add', '-A'); git(otra, 'commit', '-q', '-m', 'main avanza');
  fs.writeFileSync(path.join(c.repo, 'src', 'a.ts'), 'export const a = 2;\n');
  fs.writeFileSync(path.join(c.repo, 'generado.js'), 'module.exports = 3;\n');
  git(c.repo, 'add', '-A'); git(c.repo, 'commit', '-q', '-m', 'la ejecución, sobre la troncal');
  return { ...c, otra, rama: git(otra, 'symbolic-ref', '--short', 'HEAD') };
}

test('T34 Cierre_LoDeLaEjecucionTrasPonerseAlDia_Sobra @A381', () => {
  // 🔴 rojo si: se reconoce como creado sólo una lista de verbos → `pull -q --rebase <remoto> <rama> (pick)` o
  //    `(continue)` no figuran, lo de la ejecución se toma como traído y el archivo sin declarar cierra en verde.
  const uc = require(path.join(SCRIPTS, 'lib', 'undeclared-changes.js'));
  // sin choque: el pull con sus argumentos (el package.json de la ejecución no cambia, así que no choca)
  const c = sobreLaTroncalConMainAdelante();
  git(c.repo, 'checkout', '-q', c.baseSha, '--', 'package.json');
  git(c.repo, 'commit', '-q', '--amend', '--no-edit', '-a');
  git(c.repo, 'pull', '-q', '--rebase', c.otra, c.rama);
  git(c.repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  const registrados = (x) => [path.join(x.repo, 'src', 'a.ts')];
  const r = uc.computeUndeclared({ repo: c.repo, baseSha: c.baseSha, storyPath: c.storyPath, registrados: registrados(c) });
  assert.deepEqual(r.sobra, ['generado.js'], `tras el pull: ${JSON.stringify(r)}`);
  assert.match(r.avisos.join('\n'), /entró por main.*principal\.js/s, 'lo de main se sigue descontando');
  // con choque: la ejecución lo resuelve y sigue
  const d = sobreLaTroncalConMainAdelante();
  fs.writeFileSync(path.join(d.repo, 'package.json'), '{"name":"x","ejecucion":true}\n');
  git(d.repo, 'commit', '-q', '--amend', '--no-edit', '-a');
  git(d.repo, 'fetch', '-q', d.otra, d.rama);
  const choque = spawnSync('git', ['-C', d.repo, 'rebase', 'FETCH_HEAD'], { encoding: 'utf8', env: { ...process.env, ...GIT_ENV } });
  assert.notEqual(choque.status, 0, 'el laboratorio tiene que chocar');
  fs.writeFileSync(path.join(d.repo, 'package.json'), '{"name":"x","main":true,"ejecucion":true}\n');
  git(d.repo, 'add', 'package.json');
  git(d.repo, '-c', 'core.editor=true', 'rebase', '--continue');
  git(d.repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  const r2 = uc.computeUndeclared({ repo: d.repo, baseSha: d.baseSha, storyPath: d.storyPath, registrados: registrados(d) });
  assert.deepEqual(r2.sobra, ['generado.js'], `tras el choque: ${JSON.stringify(r2)}`);
  fs.rmSync(c.home, { recursive: true, force: true });
  fs.rmSync(d.home, { recursive: true, force: true });
});

test('T34 Cierre_SinRegistroDeLaCopia_NoDescuentaNada @A381', () => {
  // 🔴 rojo si: un registro vencido o apagado se lee como «la ejecución no commiteó nada» → todo lo suyo se descuenta.
  const uc = require(path.join(SCRIPTS, 'lib', 'undeclared-changes.js'));
  const c = conMainAdelante();
  git(c.repo, 'reflog', 'expire', '--expire=now', '--all');
  const r = uc.computeUndeclared({ repo: c.repo, baseSha: c.baseSha, storyPath: c.storyPath, registrados: [path.join(c.repo, 'src', 'a.ts')] });
  assert.deepEqual(r.sobra, ['otra/vigilante.js', 'package.json'], JSON.stringify(r));
  assert.match(r.avisos.join('\n'), /no descuento nada de la troncal: .*registro/, 'lo dice');
  fs.rmSync(c.home, { recursive: true, force: true });
});

function conUnArchivoMas() {
  const c = corral({ modificar: ['src/a.ts'] });
  fs.writeFileSync(path.join(c.repo, 'viejo.js'), 'module.exports = 0;\n');
  git(c.repo, 'add', '-A'); git(c.repo, 'commit', '-q', '-m', 'arranque con viejo.js');
  c.baseSha = git(c.repo, 'rev-parse', 'HEAD');
  return c;
}

test('T35 Cierre_BorradoQueMainTambienBorro_NoSobra', () => {
  const uc = require(path.join(SCRIPTS, 'lib', 'undeclared-changes.js'));
  const c = conUnArchivoMas();
  mainAvanza(c, 'main borra viejo.js', (otra) => git(otra, 'rm', '-q', 'viejo.js'));
  fs.writeFileSync(path.join(c.repo, 'src', 'a.ts'), 'export const a = 2;\n');
  const r = uc.computeUndeclared({ repo: c.repo, baseSha: c.baseSha, storyPath: c.storyPath, registrados: [path.join(c.repo, 'src', 'a.ts')] });
  assert.deepEqual(r.sobra, [], JSON.stringify(r));
  fs.rmSync(c.home, { recursive: true, force: true });
});

test('T34 Cierre_BorradoPorLaEjecucionQueMainConserva_Sobra', () => {
  const uc = require(path.join(SCRIPTS, 'lib', 'undeclared-changes.js'));
  const c = conUnArchivoMas();
  // main avanza con otra cosa y conserva viejo.js; la ejecución lo borra sin declararlo
  mainAvanza(c, 'main sigue', (otra) => fs.writeFileSync(path.join(otra, 'otro.js'), 'module.exports = 4;\n'));
  fs.rmSync(path.join(c.repo, 'viejo.js'));
  const r = uc.computeUndeclared({ repo: c.repo, baseSha: c.baseSha, storyPath: c.storyPath });
  assert.deepEqual(r.sobra, ['viejo.js'], JSON.stringify(r));
  fs.rmSync(c.home, { recursive: true, force: true });
});

// ── La memoria exportada (8.271) ──────────────────────────────────────────────────────────────────────────────────────
//
// La regla global pide exportar la memoria (`engram sync`) antes de cada commit: escribe trozos en `.engram/chunks/` y
// reescribe `.engram/manifest.json`. La huella de guardar ya los da por papeleo; este control tiene que decir lo mismo.
// Lo demás de `.engram/` (la configuración, una subcarpeta, un enlace) sigue contando.

/** Un corral con el índice de memoria ya commiteado en el arranque. */
function corralConMemoria() {
  const c = corral();
  fs.mkdirSync(path.join(c.repo, '.engram', 'chunks'), { recursive: true });
  fs.writeFileSync(path.join(c.repo, '.engram', 'manifest.json'), '{"chunks":[]}\n');
  git(c.repo, 'add', '-A');
  git(c.repo, 'commit', '-q', '-m', 'memoria');
  c.baseSha = git(c.repo, 'rev-parse', 'HEAD');
  return c;
}

test('Cierre_MemoriaExportada_NoSobra @story-8.271 @ac-7 @ac-9', () => {
  const c = corralConMemoria();
  fs.writeFileSync(path.join(c.repo, '.engram', 'chunks', 'a.jsonl.gz'), 'trozo');
  fs.writeFileSync(path.join(c.repo, '.engram', 'manifest.json'), '{"chunks":["a"]}\n');
  marcador(c.home, 'und-memoria', { storyPath: c.storyPath, repoPath: c.repo, baseSha: c.baseSha });
  const r = cerrar(c.home, 'und-memoria');
  assert.doesNotMatch(r.stderr, /BLOQUEADO — cambios sin declarar/, r.stderr);
  assert.match(r.stderr, /memoria exportada \(no cuenta\): 2 archivo\(s\)/);
  const l = lineasDelControl(c.home);
  assert.equal(l.length, 1);
  assert.equal(l[0].action, 'verde');
  fs.rmSync(c.home, { recursive: true, force: true });
});

test('Cierre_OtroArchivoDeEngram_Sobra @story-8.271 @ac-8 @ac-17', () => {
  const casos = [
    ['.engram/config.json', (repo) => fs.writeFileSync(path.join(repo, '.engram', 'config.json'), '{"project":"otro"}\n')],
    ['.engram/chunks/sub/a.jsonl.gz', (repo) => { fs.mkdirSync(path.join(repo, '.engram', 'chunks', 'sub')); fs.writeFileSync(path.join(repo, '.engram', 'chunks', 'sub', 'a.jsonl.gz'), 'x'); }],
    ['.engram/chunks/b.jsonl.gz', (repo) => fs.symlinkSync(path.join(repo, 'package.json'), path.join(repo, '.engram', 'chunks', 'b.jsonl.gz'))],
  ];
  for (const [rel, hacer] of casos) {
    const c = corralConMemoria();
    hacer(c.repo);
    marcador(c.home, 'und-engram', { storyPath: c.storyPath, repoPath: c.repo, baseSha: c.baseSha });
    const r = cerrar(c.home, 'und-engram');
    assert.notEqual(r.status, 0, `${rel}: ${r.stderr}`);
    assert.match(r.stderr, /BLOQUEADO — cambios sin declarar/, rel);
    assert.ok(r.stderr.includes(`· ${rel}`), `${rel}: ${r.stderr}`);
    fs.rmSync(c.home, { recursive: true, force: true });
  }
});

// ── La rama troncal del repo (historia 1.8) ──────────────────────────────────────────────────────────────────────────
// Un repo cuya troncal no es main la declara en `.tycon/advisors.yaml` (`trunk_branch`), commiteada. La rama de la corrida
// trae un merge de esa troncal después del arranque: un archivo nuevo y el package.json cambiado. `declarar: null` deja
// el repo sin declaración; `refs` son las ramas del remoto que apuntan a la punta de la troncal.
function conTroncalTraida({ declarar = 'staging', refs = ['staging'] } = {}) {
  const c = corral({ modificar: ['src/a.ts'] });
  if (declarar !== null) {
    fs.mkdirSync(path.join(c.repo, '.tycon'), { recursive: true });
    fs.writeFileSync(path.join(c.repo, '.tycon', 'advisors.yaml'), `trunk_branch: ${declarar}\n`);
    git(c.repo, 'add', '-A');
    git(c.repo, 'commit', '-q', '-m', 'declara la troncal');
  }
  // sin ramas locales con nombre de principal: la del arranque se llama `trabajo`
  git(c.repo, 'branch', '-M', 'trabajo');
  c.baseSha = git(c.repo, 'rev-parse', 'HEAD');
  // otra historia entra a la troncal en otra copia (lo que se commitea en la de la corrida es de la corrida)
  const otra = fs.mkdtempSync(path.join(c.home, 'otra-'));
  git(c.home, 'clone', '-q', c.repo, otra);
  fs.mkdirSync(path.join(otra, 'otra'), { recursive: true });
  fs.writeFileSync(path.join(otra, 'otra', 'vigilante.js'), 'module.exports = 1;\n');
  fs.writeFileSync(path.join(otra, 'package.json'), '{"name":"x","otra":true}\n');
  git(otra, 'add', '-A');
  git(otra, 'commit', '-q', '-m', 'otra historia entra a la troncal');
  git(c.repo, 'fetch', '-q', otra, 'HEAD');
  for (const r of refs) git(c.repo, 'update-ref', `refs/remotes/origin/${r}`, 'FETCH_HEAD');
  // la corrida pone su rama al día con la troncal y trabaja encima
  git(c.repo, 'merge', '-q', '--no-ff', '-m', 'trae la troncal', `refs/remotes/origin/${refs[0]}`);
  fs.writeFileSync(path.join(c.repo, 'src', 'a.ts'), 'export const a = 2;\n');
  return c;
}
const sinRemoto = (c, rama) => assert.throws(() => git(c.repo, 'rev-parse', '--verify', '-q', `refs/remotes/origin/${rama}`), `el corral no tiene origin/${rama}`);

test('T1 Troncal_StagingDescuenta @story-1.8 @ac-1 — con staging declarada y sin origin/main, lo que trajo el merge de staging no cuenta y el aviso nombra la troncal', () => {
  // 🔴 rojo si: el control busca origin/main fijo → no descuenta nada y el cierre frena con todo lo que trajo la troncal.
  const c = conTroncalTraida();
  sinRemoto(c, 'main');
  marcador(c.home, 'tr-staging', { storyPath: c.storyPath, repoPath: c.repo, baseSha: c.baseSha, filesTouched: [path.join(c.repo, 'src', 'a.ts')] });
  const r = cerrar(c.home, 'tr-staging');
  // el cierre de juguete frena más adelante por otros controles (sin pase adversarial ni prueba en vivo): lo que se mide
  // es que este control no frena y deja su renglón en verde
  assert.doesNotMatch(r.stderr, /cambios sin declarar/, r.stderr);
  const aviso = r.stderr.split('\n').find((l) => /no cuenta\): /.test(l) && /origin\/staging/.test(l)) || '';
  assert.match(aviso, /entró por staging después del arranque, igual que en origin\/staging/, r.stderr);
  assert.match(aviso, /otra\/vigilante\.js/, 'nombra lo descontado');
  assert.match(aviso, /package\.json/, 'nombra lo descontado');
  const l = lineasDelControl(c.home);
  assert.equal(l.length, 1);
  assert.equal(l[0].action, 'verde');
  fs.rmSync(c.home, { recursive: true, force: true });
});

test('T2 Troncal_TocadoAManoCuenta @story-1.8 @ac-2 — un archivo traído de staging y reescrito por la terminal sobra; los demás traídos, no', () => {
  // 🔴 rojo si: todo lo que la troncal cambió se descuenta sin comparar el contenido → un archivo reescrito a mano pasa.
  const c = conTroncalTraida();
  fs.writeFileSync(path.join(c.repo, 'package.json'), '{"name":"x","otra":false}\n');
  marcador(c.home, 'tr-mano', { storyPath: c.storyPath, repoPath: c.repo, baseSha: c.baseSha, filesTouched: [path.join(c.repo, 'src', 'a.ts')] });
  const r = cerrar(c.home, 'tr-mano');
  assert.notEqual(r.status, 0, r.stderr);
  assert.match(r.stderr, /BLOQUEADO — cambios sin declarar: 1 archivo/, r.stderr);
  assert.ok(r.stderr.includes('· package.json'), r.stderr);
  assert.ok(!r.stderr.includes('· otra/vigilante.js'), `lo traído sin tocar no sobra: ${r.stderr}`);
  assert.match(r.stderr, /entró por staging.*otra\/vigilante\.js/, 'y se dice que se descontó');
  const l = lineasDelControl(c.home);
  assert.equal(l[0].action, 'bloqueo');
  assert.deepEqual(l[0].files, ['package.json']);
  fs.rmSync(c.home, { recursive: true, force: true });
});

test('T3 Troncal_SinDeclararUsaMain @story-1.8 @ac-3 — sin declaración y con origin/main, descuenta lo traído de main con el aviso de siempre', () => {
  // 🔴 rojo si: sin la llave el control deja de mirar origin/main, o cambia el texto que hoy leen las personas.
  const c = conTroncalTraida({ declarar: null, refs: ['main'] });
  marcador(c.home, 'tr-main', { storyPath: c.storyPath, repoPath: c.repo, baseSha: c.baseSha, filesTouched: [path.join(c.repo, 'src', 'a.ts')] });
  const r = cerrar(c.home, 'tr-main');
  assert.doesNotMatch(r.stderr, /cambios sin declarar/, r.stderr);
  assert.ok(r.stderr.includes('entró por main después del arranque, igual que en origin/main y sin tocar por la ejecución (no cuenta): otra/vigilante.js, package.json'), r.stderr);
  assert.doesNotMatch(r.stderr, /troncal/, 'sin declaración no se habla de la troncal');
  assert.equal(lineasDelControl(c.home)[0].action, 'verde');
  fs.rmSync(c.home, { recursive: true, force: true });
});

test('T4 Troncal_InexistenteAvisa @story-1.8 @ac-4 — la troncal declarada no está en el remoto: no descuenta nada (tampoco contra origin/main) y lo dice con su nombre', () => {
  // 🔴 rojo si: con la troncal declarada ausente el control cae a origin/main y descuenta contra una rama que el repo no
  //    eligió; o si no descuenta y calla, y la persona no sabe por qué frena.
  const c = conTroncalTraida({ declarar: 'nohay', refs: ['main'] });
  sinRemoto(c, 'nohay');
  marcador(c.home, 'tr-nohay', { storyPath: c.storyPath, repoPath: c.repo, baseSha: c.baseSha, filesTouched: [path.join(c.repo, 'src', 'a.ts')] });
  const r = cerrar(c.home, 'tr-nohay');
  assert.notEqual(r.status, 0, r.stderr);
  assert.match(r.stderr, /BLOQUEADO — cambios sin declarar: 2 archivo/, r.stderr);
  assert.ok(r.stderr.includes('· otra/vigilante.js') && r.stderr.includes('· package.json'), r.stderr);
  const avisos = r.stderr.split('\n').filter((l) => /origin\/nohay/.test(l));
  assert.equal(avisos.length, 1, `una línea: ${r.stderr}`);
  assert.match(avisos[0], /no encontré la rama troncal declarada.*origin\/nohay/, avisos[0]);
  assert.doesNotMatch(r.stderr, /después del arranque, igual que en/, 'nada se descontó');
  fs.rmSync(c.home, { recursive: true, force: true });
});

test('Troncal_ValorInvalidoAvisa @story-1.8 @ac-4 — un valor que no es un nombre de rama: no descuenta nada y dice el problema', () => {
  const uc = require(path.join(SCRIPTS, 'lib', 'undeclared-changes.js'));
  const c = conTroncalTraida({ declarar: 'dos palabras', refs: ['main'] });
  const r = uc.computeUndeclared({ repo: c.repo, baseSha: c.baseSha, storyPath: c.storyPath, registrados: [path.join(c.repo, 'src', 'a.ts')] });
  assert.deepEqual(r.sobra, ['otra/vigilante.js', 'package.json'], JSON.stringify(r));
  assert.equal(r.avisos.filter((a) => /trunk_branch/.test(a)).length, 1, JSON.stringify(r.avisos));
  fs.rmSync(c.home, { recursive: true, force: true });
});

test('Troncal_LlaveAgregadaEnLaCorrida_NoDescuenta @story-1.8 @ac-3 — declarar la troncal en un commit de la misma corrida no le afloja el control', () => {
  // 🔴 rojo si: la llave se lee de la punta → la corrida commitea `trunk_branch: staging` y lo que trajo de staging deja
  //    de contar en ese mismo cierre.
  const uc = require(path.join(SCRIPTS, 'lib', 'undeclared-changes.js'));
  const c = conTroncalTraida({ declarar: null, refs: ['staging'] });
  sinRemoto(c, 'main');
  fs.mkdirSync(path.join(c.repo, '.tycon'), { recursive: true });
  fs.writeFileSync(path.join(c.repo, '.tycon', 'advisors.yaml'), 'trunk_branch: staging\n');
  git(c.repo, 'add', '.tycon/advisors.yaml');
  git(c.repo, 'commit', '-q', '-m', 'la corrida declara la troncal');
  const r = uc.computeUndeclared({ repo: c.repo, baseSha: c.baseSha, storyPath: c.storyPath, registrados: [path.join(c.repo, 'src', 'a.ts')] });
  assert.ok(r.sobra.includes('otra/vigilante.js') && r.sobra.includes('package.json'), `lo de staging sobra: ${JSON.stringify(r)}`);
  assert.ok(!r.avisos.some((a) => /entró por staging/.test(a)), `nada se descontó: ${JSON.stringify(r.avisos)}`);
  fs.rmSync(c.home, { recursive: true, force: true });
});

// ── con modo de trabajo, la base puede ser anterior al arranque ──────────────

const ARRANQUE = '2026-10-22T12:00:00.000Z';
/** Guardado en la rama antes de arrancar: un archivo nuevo y un borrado. Sin guardar, uno que ya estaba cambiado. */
function conLoDeAntes() {
  const c = corral({ modificar: ['src/a.ts'] });
  const antes = new Date('2026-10-22T11:00:00.000Z');
  fs.mkdirSync(path.join(c.repo, 'database'));
  fs.writeFileSync(path.join(c.repo, 'database', '007_baja.sql'), 'DROP TABLE x;\n');
  git(c.repo, 'rm', '-q', 'package.json');
  git(c.repo, 'add', '-A');
  git(c.repo, 'commit', '-q', '-m', 'lo de antes de la corrida');
  fs.writeFileSync(path.join(c.repo, 'suelto.txt'), 'x\n');
  for (const f of ['database/007_baja.sql', 'suelto.txt']) fs.utimesSync(path.join(c.repo, f), antes, antes);
  return { ...c, startHead: git(c.repo, 'rev-parse', 'HEAD') };
}

test('ConModo_LoGuardadoAntesDeArrancar_SeAvisaQueSeRevisa_YNoFrena', () => {
  const uc = require(path.join(SCRIPTS, 'lib', 'undeclared-changes.js'));
  const c = conLoDeAntes();
  const medir = (extra) => uc.computeUndeclared({ repo: c.repo, baseSha: c.baseSha, storyPath: c.storyPath, startedAt: ARRANQUE, startHead: c.startHead, ...extra });
  const r = medir({ conModo: true });
  const borrados = r.avisos.find((a) => /ya venía\(n\) borrado\(s\)/.test(a)) || '';
  assert.match(borrados, /no les llega\(n\) solo\(s\).*package\.json/, 'de un borrado no se dice que se revisa');
  assert.deepEqual(r.sobra, [], JSON.stringify(r));
  const deLaRama = r.avisos.find((a) => /ya venía\(n\) en la rama/.test(a)) || '';
  assert.match(deLaRama, /también se revisa\(n\).*database\/007_baja\.sql/);
  const sinContar = r.avisos.find((a) => /no cuenta\(n\) como de esta ejecución/.test(a)) || '';
  assert.match(sinContar, /suelto\.txt/, 'lo que nadie guardó no les llega: el aviso de siempre');
  assert.doesNotMatch(sinContar, /007_baja/, 'los dos avisos no se contradicen');
  // el mismo archivo con la hora de después, como en una copia recién hecha: sigue siendo de antes
  fs.utimesSync(path.join(c.repo, 'database', '007_baja.sql'), new Date('2026-10-22T13:00:00.000Z'), new Date('2026-10-22T13:00:00.000Z'));
  assert.deepEqual(medir({ conModo: true }).sobra, []);
  // cambiado en la corrida por fuera de Edit/Write, cuenta
  fs.appendFileSync(path.join(c.repo, 'database', '007_baja.sql'), 'DROP TABLE y;\n');
  assert.deepEqual(medir({ conModo: true }).sobra, ['database/007_baja.sql']);
  fs.rmSync(c.home, { recursive: true, force: true });
});

test('ConModo_LoQueLlegaEnLaCorrida_Cuenta_AunqueSuCommitSeaDeAntes', () => {
  const uc = require(path.join(SCRIPTS, 'lib', 'undeclared-changes.js'));
  const c = conLoDeAntes();
  const sobra = (extra) => uc.computeUndeclared({ repo: c.repo, baseSha: c.baseSha, storyPath: c.storyPath, startedAt: ARRANQUE,
    startHead: c.startHead, conModo: true, ...extra }).sobra;
  // borrado antes de arrancar y vuelto a crear en la corrida, sin guardar
  fs.writeFileSync(path.join(c.repo, 'package.json'), '{"name":"otro"}\n');
  assert.deepEqual(sobra(), ['package.json']);
  fs.rmSync(path.join(c.repo, 'package.json'));
  assert.deepEqual(sobra(), []);
  // un commit con fecha de antes que llegó con la corrida abierta
  fs.writeFileSync(path.join(c.repo, 'tarde.js'), 'x\n');
  git(c.repo, 'add', 'tarde.js');
  execFileSync('git', ['-C', c.repo, 'commit', '-q', '-m', 'de otra rama'], { env: { ...process.env, ...GIT_ENV,
    GIT_AUTHOR_DATE: '2026-10-22T09:00:00Z', GIT_COMMITTER_DATE: '2026-10-22T09:00:00Z' } });
  assert.deepEqual(sobra(), ['tarde.js']);
  // guardado en la corrida y vuelto atrás sólo en el disco: el commit lo lleva
  fs.writeFileSync(path.join(c.repo, 'database', '007_baja.sql'), 'DROP TABLE y;\n');
  git(c.repo, 'commit', '-q', '-am', 'cambia la migración');
  fs.writeFileSync(path.join(c.repo, 'database', '007_baja.sql'), 'DROP TABLE x;\n');
  assert.deepEqual(sobra(), ['database/007_baja.sql', 'tarde.js']);
  git(c.repo, 'reset', '-q', '--hard', 'HEAD~1');
  // lo mismo, preparado y sin guardar
  fs.writeFileSync(path.join(c.repo, 'database', '007_baja.sql'), 'DROP TABLE y;\n');
  git(c.repo, 'add', 'database/007_baja.sql');
  fs.writeFileSync(path.join(c.repo, 'database', '007_baja.sql'), 'DROP TABLE x;\n');
  assert.deepEqual(sobra(), ['database/007_baja.sql', 'tarde.js']);
  git(c.repo, 'reset', '-q', '--hard');
  fs.utimesSync(path.join(c.repo, 'database', '007_baja.sql'), new Date('2026-10-22T11:00:00.000Z'), new Date('2026-10-22T11:00:00.000Z'));
  // si git no puede comparar, frena como siempre y se dice por qué
  const roto = uc.computeUndeclared({ repo: c.repo, baseSha: c.baseSha, storyPath: c.storyPath, startedAt: ARRANQUE, conModo: true, startHead: 'f'.repeat(40) });
  assert.deepEqual(roto.sobra, ['package.json', 'tarde.js']);
  assert.ok(roto.avisos.some((a) => /no pude comparar con el commit donde arrancó la corrida/.test(a)), JSON.stringify(roto.avisos));
  // lo que no es un hash no llega a git, que lo leería como una opción: frena igual y se dice
  const escrito = path.join(c.home, 'escrito-por-git');
  const opcion = uc.computeUndeclared({ repo: c.repo, baseSha: c.baseSha, storyPath: c.storyPath, startedAt: ARRANQUE, conModo: true, startHead: `--output=${escrito}` });
  assert.ok(!fs.existsSync(escrito), 'git no escribió nada');
  assert.deepEqual(opcion.sobra, ['package.json', 'tarde.js']);
  assert.ok(opcion.avisos.some((a) => /no es un hash/.test(a)), JSON.stringify(opcion.avisos));
  // sin saber dónde estaba la rama al arrancar, nada pasa por igual
  assert.deepEqual(sobra({ startHead: null }), ['package.json', 'tarde.js']);
  fs.rmSync(c.home, { recursive: true, force: true });
});

test('ConModo_LoQueLlegoDeDev_YLoQueNoSePudoSeparar_NoSeAnuncianComoRevisados', () => {
  const uc = require(path.join(SCRIPTS, 'lib', 'undeclared-changes.js'));
  const BF = require(path.join(SCRIPTS, 'lib', 'branch-files.js'));
  const c = conLoDeAntes();
  // lo guarda otra persona desde su copia, entra por dev y la rama lo trae antes de arrancar
  const otra = path.join(c.home, 'otra');
  git(c.home, 'clone', '-q', c.repo, otra);
  fs.writeFileSync(path.join(otra, 'de-otro.sql'), 'DROP TABLE z;\n');
  git(otra, 'add', '-A');
  git(otra, 'commit', '-q', '-m', 'lo de otro');
  git(c.repo, 'fetch', '-q', otra, 'HEAD');
  git(c.repo, 'update-ref', 'refs/remotes/origin/dev', 'FETCH_HEAD');
  git(c.repo, 'merge', '-q', '--ff-only', 'FETCH_HEAD');
  const medir = () => uc.computeUndeclared({ repo: c.repo, baseSha: c.baseSha, storyPath: c.storyPath, startedAt: ARRANQUE, conModo: true, startHead: git(c.repo, 'rev-parse', 'HEAD') });
  const aviso = (r, re) => r.avisos.find((a) => re.test(a)) || '';
  const r = medir();
  assert.deepEqual(r.sobra, [], JSON.stringify(r));
  assert.match(aviso(r, /también se revisa\(n\)/), /007_baja\.sql/);
  assert.doesNotMatch(aviso(r, /también se revisa\(n\)/), /de-otro/);
  assert.match(aviso(r, /no cuenta\(n\) como de esta ejecución/), /de-otro\.sql/);
  // sin poder separarlos no se promete que alguien los mira
  const deVerdad = BF.branchFiles;
  BF.branchFiles = () => { throw new Error('git no contestó'); };
  let sinSeparar;
  try { sinSeparar = medir(); } finally { BF.branchFiles = deVerdad; }
  assert.ok(aviso(sinSeparar, /no pude separar lo que la rama ya traía \(git no contestó\)/), JSON.stringify(sinSeparar.avisos));
  assert.equal(aviso(sinSeparar, /también se revisa\(n\)/), '');
  assert.match(aviso(sinSeparar, /no cuenta\(n\) como de esta ejecución/), /007_baja\.sql/);
  fs.rmSync(c.home, { recursive: true, force: true });
});

test('ConModo_UnNombreRaroCreadoEnLaCorrida_Cuenta', { skip: process.platform === 'win32' && 'Windows no admite esos nombres' }, () => {
  const uc = require(path.join(SCRIPTS, 'lib', 'undeclared-changes.js'));
  const c = conLoDeAntes();
  // git los escribe entre comillas, o la lista les recorta el espacio
  const raros = ['comi"llas.js', 'barra\\invertida.js', 'ta\tb.js', ' espacio-adelante.js'];
  for (const f of raros) fs.writeFileSync(path.join(c.repo, f), '1;\n');
  const r = uc.computeUndeclared({ repo: c.repo, baseSha: c.baseSha, storyPath: c.storyPath, startedAt: ARRANQUE, startHead: c.startHead, conModo: true });
  assert.equal(r.sobra.length, raros.length, JSON.stringify(r));
  fs.rmSync(c.home, { recursive: true, force: true });
});

test('ConModo_MuchosArchivosDeAntes_NoSumanConsultasAGit', () => {
  const uc = require(path.join(SCRIPTS, 'lib', 'undeclared-changes.js'));
  const consultas = (cuantos) => {
    const c = corral();
    for (let i = 0; i < cuantos; i += 1) fs.writeFileSync(path.join(c.repo, 'src', `n${i}.js`), `${i};\n`);
    git(c.repo, 'add', '-A');
    git(c.repo, 'commit', '-q', '-m', 'lo de antes');
    // con la hora de después del arranque, como en una copia recién hecha: la fecha no alcanza y se le pregunta a git
    for (let i = 0; i < cuantos; i += 1) fs.utimesSync(path.join(c.repo, 'src', `n${i}.js`), new Date('2026-10-22T13:00:00.000Z'), new Date('2026-10-22T13:00:00.000Z'));
    const startHead = git(c.repo, 'rev-parse', 'HEAD');
    const traza = path.join(c.home, 'git.log');
    const antes = process.env.GIT_TRACE;
    process.env.GIT_TRACE = traza;
    let r;
    try { r = uc.computeUndeclared({ repo: c.repo, baseSha: c.baseSha, storyPath: c.storyPath, startedAt: ARRANQUE, conModo: true, startHead }); } finally {
      if (antes === undefined) delete process.env.GIT_TRACE; else process.env.GIT_TRACE = antes;
    }
    assert.deepEqual(r.sobra, [], JSON.stringify(r));
    const n = fs.readFileSync(traza, 'utf8').split('\n').filter((l) => /trace: built-in: git/.test(l)).length;
    fs.rmSync(c.home, { recursive: true, force: true });
    assert.ok(n > 0, 'la traza anotó las consultas');
    return n;
  };
  assert.equal(consultas(12), consultas(2));
});

test('SinModo_LoGuardadoAntesDeArrancar_QuedaComoSiempre', () => {
  const uc = require(path.join(SCRIPTS, 'lib', 'undeclared-changes.js'));
  const c = conLoDeAntes();
  const r = uc.computeUndeclared({ repo: c.repo, baseSha: c.baseSha, storyPath: c.storyPath, startedAt: ARRANQUE });
  assert.deepEqual(r.sobra, ['package.json']);
  assert.deepEqual(r.avisos, ['ya estaba(n) cambiado(s) antes de arrancar (no cuenta(n) como de esta ejecución): database/007_baja.sql, suelto.txt']);
  fs.rmSync(c.home, { recursive: true, force: true });
});

test('ConModo_ElCierreLoPasa', (t) => {
  const MR = require('./lib/mode-run.js');
  const c = conLoDeAntes();
  t.after(() => fs.rmSync(c.home, { recursive: true, force: true }));
  const cierre = (sid, extra) => {
    marcador(c.home, sid, { repoPath: c.repo, storyPath: c.storyPath, baseSha: c.baseSha, startedAt: ARRANQUE, workMode: { startHead: c.startHead } });
    return cerrar(c.home, sid, extra).stderr;
  };
  const sin = cierre('sin-modo', MR.llave({ dir: c.home, prendida: false }));
  assert.match(sin, /antes de arrancar.*007_baja\.sql/);
  assert.match(sin, /cambios sin declarar: 1 archivo[^]*package\.json/);
  // el cierre toma el modo del registro de la rama, con el click de la persona: uno escrito en el marcador se descarta
  const env = MR.fixedDates({ on: true, casa: c.home, dir: c.repo, keyDir: c.home });
  const con = cierre('con-modo', env);
  assert.match(con, /ya venía\(n\) en la rama.*007_baja\.sql/);
  assert.doesNotMatch(con, /cambios sin declarar: \d+ archivo/);
});
