'use strict';
/**
 * waiver-display.test.js — firmar un criterio que no se puede probar en vivo: el arnés le muestra el criterio a la
 * persona, la firma la da en la ventana de permiso (la cita del chat ya no firma), no se acepta el reenvío de otra
 * sesión, y el bloqueo sin terminal dice en llano las dos vías.
 *
 * Todo corre los comandos de verdad contra un HOME y un repo de juguete. 0 deps (node:test).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const MARKER = path.join(SCRIPTS, 'marker.js');
const PIPELINE = path.join(SCRIPTS, 'pipeline.js');
const { conVentana } = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'tests', 'lib', 'window-passed.js'));
const TEXTO = 'el aviso queda registrado en el servicio externo del cliente';
const RAZON = 'el servicio externo no tiene ambiente de prueba';
const VENTANA = /aprobalo en la ventana de permiso que sale a continuación o, donde no sale, en el cuadro de opciones; si no, elegí «No»\. Lo firma esa aprobación, no otra respuesta en el chat\./;
// stable-data: las horas de la conversación van después de la muestra, que se anota con el reloj real
const T = (seg) => new Date(Date.now() + 60000 + seg * 1000).toISOString();
const GIT_ENV = { ...process.env, GIT_AUTHOR_DATE: '2026-10-20T12:00:00Z', GIT_COMMITTER_DATE: '2026-10-20T12:00:00Z' };
const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));

// Un repo con una story que declara el AC 1 imposible de probar en vivo, la prueba que lo cubre en verde, un marcador
// abierto, una HOME propia y la conversación de la sesión.
function laboratorio({ sid = 's-wd' } = {}) {
  const base = tmp('wd-');
  const repo = path.join(base, 'repo');
  const home = path.join(base, 'home');
  fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });
  fs.mkdirSync(home);
  const git = (...a) => execFileSync('git', ['-C', repo, '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...a], { stdio: 'ignore', env: GIT_ENV });
  git('init', '-q'); git('config', 'user.email', 't@t'); git('config', 'user.name', 't');
  const story = path.join(repo, 'specs', 'story-9.94-juguete.md');
  fs.writeFileSync(story, ['---', 'story: "9.94"', 'title: "juguete"', 'status: in-progress', 'runtime_not_verifiable:', '  - ac: 1',
    `    reason: "${RAZON}"`, '    covered_by: T1', '---', '', '# Story 9.94', '', '## Acceptance Criteria', '',
    `1. **Given** un pedido **Then** ${TEXTO}.`, '', '### Tests', '', '| # | Test | AC | Nivel | Escenario | Resultado esperado |',
    '|---|---|---|---|---|---|', '| T1 | `Aviso_QuedaRegistrado` | 1 | unit | x | y |', ''].join('\n'));
  fs.writeFileSync(path.join(repo, 'README.md'), 'x\n');
  git('add', '.'); git('commit', '-qm', 'base');
  fs.mkdirSync(path.join(repo, '.advisors'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.advisors', 'tests-result.json'), JSON.stringify({ ts: new Date().toISOString(), story_id: '9.94', suite_green: true }));
  const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: sid, TYCON_LANE_LLM: '0', TYCON_PROFILE: '0', TYCON_WAIVER_LOG: path.join(base, 'home-waivers.jsonl') };
  for (const k of ['TYCON_HOME', 'TYCON_WAIVER_PLATFORM', 'TYCON_WAIVER_IN_WINDOW', 'NODE_TEST_CONTEXT']) delete env[k];
  const marker = (args, extra = {}, { ventana = false } = {}) => spawnSync(process.execPath, [MARKER, ...args], { cwd: repo, encoding: 'utf8', env: ventana ? conVentana({ ...env, ...extra }) : { ...env, ...extra }, input: '', detached: true });
  const set = marker(['set', JSON.stringify({ storyId: '9.94', storyPath: story, repoPath: repo })]);
  assert.equal(set.status, 0, set.stderr);
  const runDir = require(PIPELINE).resolveRunDir(repo, '9.94', true, story);
  const lab = { base, repo, home, story, sid, env, marker, runDir };
  lab.conversar = (regs) => {
    const dir = path.join(home, '.claude', 'projects', '-repo');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${sid}.jsonl`), regs.map((r) => JSON.stringify(r)).join('\n') + '\n');
  };
  lab.conversar([delAgente('Hay un criterio que no se puede probar en vivo.', new Date().toISOString())]);
  return lab;
}
const delDev = (texto, ts = T(1)) => ({ type: 'user', timestamp: ts, message: { role: 'user', content: texto } });
const delAgente = (texto, ts = T(0)) => ({ type: 'assistant', timestamp: ts, message: { role: 'assistant', content: [{ type: 'text', text: texto }] } });

const pedirFirma = (lab) => `node ${MARKER} runtime-waiver ${lab.story} --acs 1`;
// la puerta corre desde una copia propia del arnés, igual que el guion que nombra el comando: el freno reconoce un guion
// del arnés según el estado de git del clon
function puertaBash(lab, command) {
  const { inHarnessCopy } = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'tests', 'lib', 'harness-copy.js'));
  const { slashText } = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'tests', 'lib', 'path-forms.js'));
  return spawnSync('node', [inHarnessCopy(path.join(SCRIPTS, 'on-bash-write-gate.js'))], {
    cwd: lab.repo, encoding: 'utf8', env: lab.env,
    // las rutas del comando, en Windows con `/` (lib/path-forms.js): después de inHarnessCopy, que busca la ruta con `\`
    input: JSON.stringify({ session_id: lab.sid, tool_name: 'Bash', cwd: lab.repo, tool_input: { command: slashText(inHarnessCopy(command)) } }),
  });
}
function despachar(lab, file_path, content) {
  fs.writeFileSync(file_path, content);
  return spawnSync('node', [path.join(SCRIPTS, 'hook-post-edit.js')], {
    cwd: lab.repo, encoding: 'utf8', env: lab.env,
    input: JSON.stringify({ session_id: lab.sid, tool_name: 'Write', cwd: lab.repo, tool_input: { file_path, content } }),
  });
}
const mostrar = (lab) => {
  const p = puertaBash(lab, pedirFirma(lab));
  assert.equal(p.status, 0, p.stderr);
  return p.stdout.trim() ? JSON.parse(p.stdout).systemMessage : '';
};
const firmar = (lab, quote, extra = [], opts = {}) => lab.marker(['runtime-waiver', lab.story, '--acs', '1', '--approved-by', 'Dev de Prueba', ...(quote === null ? [] : ['--quote', quote]), ...extra], {}, opts);
const lineas = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const gates = (lab) => lineas(path.join(lab.home, '.claude', '.tycon-pipeline', 'gates.log'));
const firmados = (lab) => require(path.join(SCRIPTS, 'lib', 'runtime-waiver.js')).repoWaiverLogs(lab.repo).flatMap(lineas);

test('WaiverShown_BashGate_ShowsCriterion @story-8.78 @ac-1', () => {
  const lab = laboratorio();
  const msg = mostrar(lab);
  assert.match(msg, /historia 9\.94/);
  assert.match(msg, /servicio externo del cliente/, 'el texto del criterio');
  assert.match(msg, /no tiene ambiente de prueba/, 'por qué no se puede probar en vivo');
  assert.match(msg, /T1/, 'la prueba que lo cubre');
  assert.match(msg, VENTANA);
  assert.doesNotMatch(msg, /«firmo /, 'no enseña a contestar en el chat');
  const g = gates(lab).filter((x) => x.name === 'ac-shown');
  assert.equal(g.length, 1);
  assert.deepEqual([g[0].story, g[0].ac], ['9.94', 1]);
  // mostrado una vez, no se repite
  assert.equal(mostrar(lab), '');
});

test('WaiverShown_Minimal_RequestFile @story-8.78 @ac-2', () => {
  const lab = laboratorio();
  const r = despachar(lab, path.join(lab.runDir, 'firma-pedida.json'), JSON.stringify({ acs: [1] }));
  assert.equal(r.status, 0, r.stderr);
  const out = r.stdout.trim() ? JSON.parse(r.stdout) : {};
  assert.match(String(out.systemMessage || ''), /servicio externo del cliente/, r.stdout);
  assert.match(String(out.systemMessage || ''), VENTANA);
  assert.equal(gates(lab).filter((x) => x.name === 'ac-shown').length, 1);
});

test('WaiverOk_SinVentana_NotSigned @story-8.78 @ac-3 — el ok escrito en el chat no firma: sin la ventana, frena', () => {
  const lab = laboratorio();
  mostrar(lab);
  lab.conversar([delDev('firmo el AC 1, el servicio no tiene ambiente de prueba')]);
  const r = firmar(lab, null);
  assert.notEqual(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.match(r.stderr, /no pasó por la ventana/);
  assert.match(r.stderr, /--terminal/);
  assert.equal(firmados(lab).length, 0);
});

test('WaiverOk_CitaNoFirma_VentanaFirma @story-8.78 @ac-4 — la cita, aun la que nombra el criterio, no firma; la ventana sí', () => {
  const lab = laboratorio();
  mostrar(lab);
  lab.conversar([delDev('firmo el AC 1', T(1))]);
  const c = firmar(lab, 'firmo el AC 1', [], { ventana: true });
  assert.notEqual(c.status, 0, 'la cita no firma');
  assert.match(c.stderr, /la cita ya no firma un criterio que no se puede probar en vivo/);
  assert.equal(firmados(lab).length, 0);
  const ok = firmar(lab, null, [], { ventana: true });
  assert.equal(ok.status, 0, `${ok.stdout}${ok.stderr}`);
  assert.match(ok.stderr, /Firmado en la ventana de permiso \(Dev de Prueba\)/);
  const f = firmados(lab);
  assert.equal(f.length, 1);
  assert.equal(f[0].ok.via, 'ventana');
  assert.ok(!('cita' in f[0].ok));
});

test('WaiverOk_Relayed_Rejected @story-8.78 @ac-5', () => {
  const lab = laboratorio();
  mostrar(lab);
  lab.conversar([delDev('firmo el AC 1')]);
  const r = firmar(lab, 'firmo el AC 1', ['--relayed-by', 'coordinadora']);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /no se acepta reenviad[oa]/);
  assert.equal(firmados(lab).length, 0);
});

test('WaiverBlocked_SaysBothWays @story-8.78 @ac-6', () => {
  const lab = laboratorio();
  // desde la sesión, sin la ventana: frena y dice cómo firmarlo en la terminal
  const s = lab.marker(['runtime-waiver', lab.story]);
  assert.notEqual(s.status, 0);
  assert.match(s.stderr, /no pasó por la ventana/, s.stderr);
  assert.match(s.stderr, /runtime-waiver .*--terminal/, 'la vía de la terminal');
  assert.equal(firmados(lab).length, 0);
  // en la ventana nueva de Windows, sin terminal de una persona: las dos vías, en llano
  const r = lab.marker(['runtime-waiver', lab.story], { TYCON_WAIVER_PLATFORM: 'win32', TYCON_WAIVER_IN_WINDOW: '1', TYCON_WAIVER_TIMEOUT_S: '1' });
  assert.notEqual(r.status, 0);
  const t = r.stderr;
  assert.match(t, /BLOQUEADO/, t);
  assert.match(t, /lo aprobás en la ventana de permiso/, 'la vía de la sesión');
  assert.match(t, /tu terminal/, 'la vía de la terminal');
  assert.match(t, /versión del arnés: \S+/i);
  assert.match(t, /\/tycon-harness/, 'cómo actualizar');
});

test('WaiverShown_OtherCopy_NotSigned @story-8.78 @ac-4', () => {
  // una copia de la historia con otro texto y la misma razón no se muestra ni se firma: la persona firma lo que vio
  const lab = laboratorio();
  const copia = path.join(lab.base, 'copia.md');
  fs.writeFileSync(copia, fs.readFileSync(lab.story, 'utf8').replace(TEXTO, 'el botón tiene el color de la marca'));
  const p = puertaBash(lab, `node ${MARKER} runtime-waiver ${copia} --acs 1`);
  assert.equal(p.stdout.trim(), '', 'una historia que no es la de la corrida no se muestra');
  assert.equal(gates(lab).filter((x) => x.name === 'ac-shown').length, 0);
  // ni con la ventana: la copia no es la historia de la corrida
  const c = lab.marker(['runtime-waiver', copia, '--acs', '1', '--approved-by', 'Dev de Prueba'], {}, { ventana: true });
  assert.notEqual(c.status, 0);
  assert.match(c.stderr, /no es la historia de la corrida/);
  assert.equal(firmados(lab).length, 0);
});

test('WaiverShown_VariosCriterios: el aviso muestra cada criterio y dice que se firman en la ventana', () => {
  const wd = require(path.join(SCRIPTS, 'lib', 'waiver-display.js'));
  assert.equal(wd.juez, undefined, 'el juez de la respuesta en el chat ya no existe');
  const msg = wd.bloque({ storyId: '9.94', criterios: [{ ac: 3, text: 'a' }, { ac: 5, text: 'b' }, { ac: 7, text: 'c' }] });
  for (const n of [3, 5, 7]) assert.match(msg, new RegExp(`^AC ${n}: `, 'm'), msg);
  assert.match(msg, /3 criterios/);
  assert.match(msg, VENTANA);
});

test('WaiverShown_AvisoCorto: un renglón por criterio, más el encabezado y dónde se firma', () => {
  // Claude Code antepone su propio rótulo a cada renglón del aviso: cada renglón de más es un aviso repetido en pantalla
  const msg = mostrar(laboratorio());
  assert.ok(msg.split('\n').length <= 3, msg);
  for (const t of ['historia 9.94', 'servicio externo del cliente', 'no tiene ambiente de prueba', 'T1', 'ventana de permiso', 'cuenta como probado']) {
    assert.ok(msg.includes(t), `falta «${t}»:\n${msg}`);
  }
});

// 🔴 Falla con: la ventana de la firma de un criterio calcula la matriz de todos. Con decenas de humos, el freno no llega a
// mostrarlo antes de su reloj y la firma no sale.
test('WaiverDisplay_MatrizDeLosCriteriosPedidos — la ventana mide sólo los criterios que se firman', () => {
  const lab = laboratorio();
  const leer = (acs) => spawnSync(process.execPath, ['-e', `const wd = require(${JSON.stringify(path.join(SCRIPTS, 'lib', 'waiver-display.js'))});
    const m = wd.matrixForSignature(process.argv[1], { storyId: '9.94', storyPath: process.argv[1], repoPath: process.argv[2] }, { acs: JSON.parse(process.argv[3]) });
    process.stdout.write(JSON.stringify({ parcial: m.parcial === undefined ? 'no' : m.parcial, nv: m.notVerifiable }));`, lab.story, lab.repo, JSON.stringify(acs)],
  { cwd: lab.repo, encoding: 'utf8', env: lab.env });
  const pedidos = leer([1]);
  assert.equal(pedidos.status, 0, pedidos.stderr);
  assert.deepEqual(JSON.parse(pedidos.stdout), { parcial: [1], nv: [1] });
  // sin criterios pedidos, la de siempre: la entera
  const entera = leer(null);
  assert.equal(entera.status, 0, entera.stderr);
  assert.deepEqual(JSON.parse(entera.stdout).parcial, 'no');
});

// 🔴 Falla con: la ventana de permiso de safety-guard arma los criterios con la matriz de toda la historia, dentro del
// reloj de su freno; con decenas de humos, el freno corta y la firma no sale.
test('CriteriosDe_SinMatriz_MideSoloLosPedidos — sin matriz calculada, la de los criterios pedidos; sin pedidos, la entera', () => {
  const lab = laboratorio();
  const leer = (acs) => spawnSync(process.execPath, ['-e', `const wd = require(${JSON.stringify(path.join(SCRIPTS, 'lib', 'waiver-display.js'))});
    const c = wd.criteriosDe(process.argv[1], JSON.parse(process.argv[2]));
    process.stdout.write(JSON.stringify({ parcial: c.matrix.parcial === undefined ? 'no' : c.matrix.parcial, acs: c.lista.map((x) => x.ac) }));`, lab.story, JSON.stringify(acs)],
  { cwd: lab.repo, encoding: 'utf8', env: lab.env });
  const pedidos = leer([1]);
  assert.equal(pedidos.status, 0, pedidos.stderr);
  assert.deepEqual(JSON.parse(pedidos.stdout), { parcial: [1], acs: [1] });
  const ninguno = leer([]);
  assert.equal(ninguno.status, 0, ninguno.stderr);
  assert.deepEqual(JSON.parse(ninguno.stdout), { parcial: 'no', acs: [] });
});

test('CriteriosDe_ConLaMatrizYaCalculada_NoLaVuelveACalcular', () => {
  // el freno ya calculó la matriz: con ella en la mano, la lista sale sin leer la historia (la ruta ni existe)
  const wd = require(path.join(SCRIPTS, 'lib', 'waiver-display.js'));
  const matrix = { notVerifiable: [1], perAc: { 1: { text: 'a', declReason: 'r', coveredBy: 'T1' }, 2: { text: 'b' } } };
  const c = wd.criteriosDe(path.join(os.tmpdir(), 'no-existe', 'story-9.99.md'), [1, 2], matrix);
  assert.equal(c.matrix, matrix);
  assert.deepEqual(c.lista.map((x) => x.ac), [1]);
});

test('WaiverDisplay_UsesMarkerBatchMatrix @story-8.240 @ac-11 — la ventana muestra el criterio de la tanda con la matriz del marcador', () => {
  const wd = require(path.join(SCRIPTS, 'lib', 'waiver-display.js'));
  const base = tmp('wd-tanda-');
  const repo = path.join(base, 'repo');
  const stateDir = path.join(base, 'state');
  fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });
  const git = (...a) => execFileSync('git', ['-C', repo, '-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { encoding: 'utf8', env: GIT_ENV });
  git('init', '-q');
  const story = path.join(repo, 'specs', 'story-9.95-paraguas.md');
  fs.writeFileSync(story, ['---', 'story: "9.95"', 'title: "paraguas"', 'status: in-progress', 'runtime_not_verifiable:', '  - ac: 1',
    `    reason: "${RAZON}"`, '    covered_by: T1', 'pipelines:', '  - name: A-la-primera', '    status: pending', '    acs: [1]',
    '  - name: B-la-segunda', '    status: pending', '    acs: [2]', '---', '', '# Story 9.95', '', '## Acceptance Criteria', '',
    `1. **Given** un pedido **Then** ${TEXTO}.`, '2. **Given** otro pedido **Then** otro resultado.', '', '### Tests', '',
    '| # | Test | AC | Nivel | Escenario | Resultado esperado |', '|---|---|---|---|---|---|',
    '| T1 | `Aviso_QuedaRegistrado` | 1 | unit | x | y |', '| T2 | `Otro_Resultado` | 2 | unit | x | y |', ''].join('\n'));
  git('add', '.');
  git('commit', '-qm', 'base');
  const marker = { storyId: '9.95', storyPath: story, repoPath: repo, batch: 'A-la-primera', baseSha: git('rev-parse', 'HEAD').trim() };
  fs.mkdirSync(path.join(repo, '.advisors'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.advisors', 'tests-result.json'), JSON.stringify({ ts: new Date().toISOString(), story_id: '9.95', suite_green: true }));
  fs.writeFileSync(path.join(repo, '.gitignore'), '.advisors/\n');
  git('add', '.gitignore');
  git('commit', '-qm', 'ignora .advisors');
  marker.baseSha = git('rev-parse', 'HEAD').trim();
  fs.mkdirSync(path.join(stateDir, 'active'), { recursive: true });
  fs.writeFileSync(path.join(stateDir, 'active', 's-wdt.json'), JSON.stringify(marker));
  // la matriz de la firma es la de la tanda: el criterio de la otra no entra
  const m = wd.matrixForSignature(story, marker);
  assert.equal(m.batch, 'A-la-primera', JSON.stringify(m.warnings));
  assert.ok(!m.acs.includes(2), `la otra tanda queda afuera: ${m.acs}`);
  // la ventana muestra el criterio de la tanda con su razón
  const muestra = wd.preparar({ sessionId: 's-wdt', stateDir, storyPath: story, acs: [1] });
  assert.ok(muestra && muestra.systemMessage, `muestra el criterio: ${JSON.stringify(muestra)}`);
  assert.match(muestra.systemMessage, new RegExp(RAZON));
  // con el marcador de otra historia, la firma mide todas
  assert.equal(wd.matrixForSignature(story, { ...marker, storyPath: path.join(repo, 'specs', 'otra.md') }).batch, null);
});

test('WaiverDisplay_MeasuredAc_ShowsMeasuredAndBound @story-8.260 @ac-25', () => {
  const wd = require(path.join(SCRIPTS, 'lib', 'waiver-display.js'));
  const fuera = { nombre: 'duration', medido: 3010, medidoTexto: '3010 ms', unidad: 'ms', cota: '< 2000 ms', estado: 'fuera' };
  const matriz = (medido) => ({ notVerifiable: [1, 2, 3], perAc: {
    1: { verdict: 'NOT-VERIFIABLE', text: 'responde en menos de 2 s', declReason: 'r', coveredBy: 'T1', medida: { ...fuera, medido, medidoTexto: `${medido} ms` } },
    2: { verdict: 'NOT-VERIFIABLE', text: 'p95 bajo', declReason: 'r', coveredBy: 'T2', medida: { nombre: 'p95', medido: null, cota: '<= 200 ms', estado: 'sin-medicion', motivo: 'ningún humo fresco del criterio trae la medida p95' } },
    3: { verdict: 'NOT-VERIFIABLE', text: TEXTO, declReason: RAZON, coveredBy: 'T1' },
  } });
  const a = wd.criteriosDe('/x.md', [1, 2, 3], matriz(3010));
  const b = wd.criteriosDe('/x.md', [1, 2, 3], matriz(4500));
  const msg = wd.bloque({ storyId: '9.94', criterios: a.lista });
  assert.match(msg, /AC 1: [^\n]*Lo medido: medido 3010 ms; la cota es < 2000 ms/);
  assert.match(msg, /AC 2: [^\n]*Lo medido: sin medición/);
  assert.doesNotMatch(msg.split('\n').find((l) => l.startsWith('AC 3:')), /Lo medido/);
  // la huella cambia con lo medido; la del criterio sin marca es la de siempre
  assert.notStrictEqual(a.lista[0].sha, b.lista[0].sha);
  assert.strictEqual(a.lista[2].sha, wd.huella(TEXTO, RAZON, 'T1'));
  assert.strictEqual(a.lista[2].medida, undefined);
});

// 🔴 Falla con: el cuadro de una exención en vivo armado para una firma que el guion va a negar. Pedida sin la corrida
// (desde la coordinadora, sin --for-session ni --batch), la matriz mide todas las tandas: el guion niega por los criterios
// SIN CORRER de la otra tanda, pero el cuadro ya se había mostrado y el click del dueño se perdía. El cuadro tiene que
// decir antes que se va a negar, y por qué; con --batch de la tanda, se arma.
test('WaiverWindow_OtraTandaSinCorrer_NoArmaElCuadro — se va a negar: lo dice antes del click', () => {
  const ow = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'owner-window.js'));
  const base = tmp('wd-sin-corrida-');
  const repo = path.join(base, 'repo');
  const casa = path.join(base, 'casa');
  fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });
  fs.mkdirSync(casa);
  const git = (...a) => execFileSync('git', ['-C', repo, '-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { encoding: 'utf8', env: GIT_ENV });
  git('init', '-q', '-b', 'main');
  const story = path.join(repo, 'specs', 'story-9.96-paraguas.md');
  fs.writeFileSync(story, ['---', 'story: "9.96"', 'title: "paraguas"', 'status: in-progress', 'runtime_not_verifiable:', '  - ac: 1',
    `    reason: "${RAZON}"`, '    covered_by: T1', 'pipelines:', '  - name: A-la-primera', '    status: pending', '    acs: [1]',
    '  - name: B-la-segunda', '    status: pending', '    acs: [2]', '---', '', '# Story 9.96', '', '## Acceptance Criteria', '',
    `1. **Given** un pedido **Then** ${TEXTO}.`, '2. **Given** otro pedido **Then** otro resultado.', '', '### Tests', '',
    '| # | Test | AC | Nivel | Escenario | Resultado esperado |', '|---|---|---|---|---|---|',
    '| T1 | `Aviso_QuedaRegistrado` | 1 | unit | x | y |', '| T2 | `Otro_Resultado` | 2 | unit | x | y |', ''].join('\n'));
  fs.mkdirSync(path.join(repo, '.advisors'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.advisors', 'tests-result.json'), JSON.stringify({ ts: new Date().toISOString(), story_id: '9.96', suite_green: true }));
  fs.writeFileSync(path.join(repo, '.gitignore'), '.advisors/\n');
  git('add', '.');
  git('commit', '-qm', 'base');
  const pedir = (extra) => ow.criteriosDelPedido(['marker.js', 'runtime-waiver', story, ...extra], repo, { casa, sesion: 'coordinadora-x' });
  // sin la tanda: mide todas, y el AC 2 de la otra tanda está sin correr
  const sinTanda = pedir([]);
  assert.ok(sinTanda.error, `no arma el cuadro: ${JSON.stringify(sinTanda).slice(0, 300)}`);
  assert.match(sinTanda.error, /se va a negar/);
  assert.match(sinTanda.error, /SIN CORRER[^\n]*#2/);
  assert.match(sinTanda.error, /--batch|--for-session/);
  // con la tanda de la corrida, el cuadro se arma con su criterio
  const conTanda = pedir(['--batch', 'A-la-primera']);
  assert.ok(!conTanda.error, conTanda.error);
  assert.deepEqual(conTanda.lista.map((x) => x.ac), [1]);
  // la sesión que firma tiene su corrida en la primera tanda: sin --batch, el cuadro mide esa tanda, como el guion, y se arma
  const { stateDir } = require(path.join(SCRIPTS, 'lib', 'state-dir.js'));
  const activos = path.join(stateDir(casa), 'active');
  fs.mkdirSync(activos, { recursive: true });
  fs.writeFileSync(path.join(activos, 'sesion-con-corrida.json'), JSON.stringify({ storyId: '9.96', storyPath: story, repoPath: repo,
    batch: 'A-la-primera', baseSha: git('rev-parse', 'HEAD').trim() }));
  const propia = ow.criteriosDelPedido(['marker.js', 'runtime-waiver', story], repo, { casa, sesion: 'sesion-con-corrida' });
  assert.ok(!propia.error, propia.error);
  assert.deepEqual(propia.lista.map((x) => x.ac), [1]);
});
