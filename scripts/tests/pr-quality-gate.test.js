'use strict';

/**
 * pr-quality-gate.test.js — el freno de calidad de la CI de un pedido (integrations/github/scripts/pr-quality-gate.js).
 *
 *   T1 QualityGate_FindingInGreenAnalysis_Red — el análisis terminó en verde con un hallazgo anotado: rojo, con la regla y
 *      el renglón; sin esto, el pedido entra a main con el hallazgo
 *   T2 QualityGate_Measured_Green — el análisis dice que midió y no hay hallazgos: verde
 *   T3 QualityGate_StillRunning_Waits — con el análisis en marcha espera y decide cuando termina; si no termina a tiempo, rojo
 *   T4 QualityGate_NotMeasured_Red — «NO MEDIDA», cancelado, en rojo, o terminado sin decir que midió: rojo
 *   T5 QualityGate_SameNameOtherWorkflow_Ignored — cada punta tiene otro análisis con el mismo nombre, de otro flujo, sin
 *      anotaciones: no cuenta como el que mide
 *   T6 QualityGate_OtherRuns_Ignored — una ejecución de otra punta, de otra rama o de una copia ajena no decide
 *   T7 QualityGate_ReadFails — una lectura que falla se reintenta; si no se recupera, rojo y dice por qué
 *   T8 QualityGate_Titles_SameAsTheStep — los títulos que busca son los que escribe el paso que mide
 *   T9 QualityGate_Main — el guion entero, con una API de mentira por la red local: su código de salida
 *
 * 🔴 Falla con: un pedido que sale verde con un hallazgo de calidad, o sin que se haya medido.
 * stable-data: la API y el reloj son de mentira. Sin red, salvo un servidor en esta misma máquina (T9).
 *
 * Correr: node --test scripts/tests/pr-quality-gate.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const SCRIPT = path.join(ROOT, 'integrations', 'github', 'scripts', 'pr-quality-gate.js');
const G = require(SCRIPT);
const Q = require(path.join(ROOT, 'scripts', 'ci', 'new-quality-findings.js'));

const REPO = 'acme/arnes';
const PUNTA = 'a'.repeat(40);
const RAMA = 'wt/algo';
const FLUJO = '.github/workflows/code-scanning.yml';
const evento = { pull_request: { number: 77, base: { ref: 'main' }, head: { sha: PUNTA, ref: RAMA, repo: { full_name: REPO } } } };

const HALLAZGO = { path: 'scripts/setup/harness/channel.js', start_line: 224, annotation_level: 'warning', title: 'CodeQL calidad (js/trivial-conditional)', message: 'This use of variable always evaluates to true.' };
const MEDIDA = { path: '.github', start_line: 1, annotation_level: 'notice', title: Q.TITULO_MEDIDA, message: '0 hallazgo(s) nuevo(s)' };
const NO_MEDIDA = { path: '.github', start_line: 1, annotation_level: 'warning', title: Q.TITULO_NO_MEDIDA, message: 'no se pudo ver' };

const corrida = (extra = {}) => ({ id: 500, run_number: 9, head_sha: PUNTA, head_branch: RAMA, event: 'pull_request', path: FLUJO, head_repository: { full_name: REPO }, display_title: 'un cambio · pedido 77 → main', ...extra });
const trabajo = (extra = {}) => ({ id: 9001, name: 'Analyze (javascript-typescript)', status: 'completed', conclusion: 'success', ...extra });

/** La API de mentira: `pasos` son los estados sucesivos del trabajo que mide; el último se repite. */
function api({ corridas = [corrida()], pasos = [trabajo()], notas = [MEDIDA], falla = () => false } = {}) {
  const vistas = [];
  let vuelta = 0;
  const f = async (ruta) => {
    vistas.push(ruta);
    if (falla(ruta, vistas.length)) throw new Error('la API contestó 502');
    if (/\/actions\/workflows\/code-scanning\.yml\/runs\?/.test(ruta)) return { total_count: corridas.length, workflow_runs: corridas };
    const j = /\/actions\/runs\/(\d+)\/jobs\?/.exec(ruta);
    if (j) {
      const paso = pasos[Math.min(vuelta, pasos.length - 1)];
      vuelta += 1;
      const jobs = [{ id: 1, name: 'Analyze (python)', status: 'completed', conclusion: 'success' }, ...(paso ? [paso] : [])];
      return { total_count: jobs.length, jobs };
    }
    const a = /\/check-runs\/(\d+)\/annotations\?/.exec(ruta);
    if (a) return Number(a[1]) === 9001 ? notas : [];
    throw new Error(`ruta que la prueba no conoce: ${ruta}`);
  };
  return Object.assign(f, { vistas });
}

/** Corre la decisión con un reloj de mentira: dormir adelanta la hora y nada espera de verdad. */
async function decidir(a, extra = {}) {
  let hora = 0;
  const r = await G.decidir({ event: evento, repository: REPO, api: a, ahora: () => hora, dormir: async (ms) => { hora += ms; }, ...extra });
  return { ...r, hora };
}

test('T1 QualityGate_FindingInGreenAnalysis_Red — el caso del pedido 2578', async () => {
  const r = await decidir(api({ notas: [HALLAZGO, MEDIDA] }));
  assert.equal(r.ok, false);
  assert.match(r.porque, /1 hallazgo/);
  assert.match(r.porque, /js\/trivial-conditional/);
  assert.match(r.porque, /channel\.js:224/);
  // el análisis de antes de este cambio no decía «medida»: con un hallazgo es rojo igual
  assert.equal((await decidir(api({ notas: [HALLAZGO] }))).ok, false);
  // y un hallazgo manda aunque también diga «no medida»
  assert.match((await decidir(api({ notas: [NO_MEDIDA, HALLAZGO] }))).porque, /trivial-conditional/);
});

test('T2 QualityGate_Measured_Green — midió y no hay hallazgos', async () => {
  const r = await decidir(api());
  assert.equal(r.ok, true, r.porque);
  assert.equal(r.hora, 0, 'con el análisis terminado no espera');
  // una anotación de otra cosa no es un hallazgo de calidad
  assert.equal((await decidir(api({ notas: [{ ...HALLAZGO, title: 'Node 20 is deprecated' }, MEDIDA] }))).ok, true);
});

test('T3 QualityGate_StillRunning_Waits — espera al análisis, con un tope', async () => {
  const enMarcha = trabajo({ status: 'in_progress', conclusion: null });
  const luego = await decidir(api({ pasos: [null, trabajo({ status: 'queued', conclusion: null }), enMarcha, trabajo()], notas: [HALLAZGO, MEDIDA] }));
  assert.equal(luego.ok, false);
  assert.match(luego.porque, /trivial-conditional/, 'decide con lo que el análisis dejó al terminar');
  assert.ok(luego.hora > 0, 'esperó');
  const nunca = await decidir(api({ pasos: [enMarcha], notas: [] }));
  assert.equal(nunca.ok, false, 'un análisis que no termina no es verde');
  assert.match(nunca.porque, /no terminó/);
  assert.ok(nunca.hora <= G.ESPERA_MAX_MS + G.CADA_MS, `no pasa de su tope: ${nunca.hora}`);
  const sinCorrida = await decidir(api({ corridas: [] }));
  assert.equal(sinCorrida.ok, false, 'sin el análisis no es verde');
  assert.match(sinCorrida.porque, /no hay una ejecución/);
});

test('T4 QualityGate_NotMeasured_Red — sin medir nunca es verde', async () => {
  const dice = await decidir(api({ notas: [NO_MEDIDA] }));
  assert.equal(dice.ok, false);
  assert.match(dice.porque, /no se midió/);
  for (const conclusion of ['cancelled', 'failure', 'timed_out', null]) {
    const r = await decidir(api({ pasos: [trabajo({ conclusion })] }));
    assert.equal(r.ok, false, `${conclusion}: no es verde`);
    assert.match(r.porque, /no se midió/);
  }
  // terminó bien y no dejó ninguna palabra sobre la calidad (el paso no corrió): espera un margen y es rojo
  const callado = await decidir(api({ notas: [] }));
  assert.equal(callado.ok, false, 'el silencio no es limpio');
  assert.match(callado.porque, /no dice si midió/);
  assert.ok(callado.hora <= G.MARGEN_MS + G.CADA_MS, `el margen es corto: ${callado.hora}`);
  // 🔴 Falla con: creerle al título «medida» sin mirar su cuenta: los avisos que no llegaron se leerían como limpio
  for (const message of ['3 hallazgo(s) nuevo(s)', '10 hallazgo(s) nuevo(s)', 'sin cuenta', undefined]) {
    const r = await decidir(api({ notas: [{ ...MEDIDA, message }] }));
    assert.equal(r.ok, false, `${message}: no es verde`);
    assert.match(r.porque, /la cuenta del análisis/);
  }
  // una lista de anotaciones que puede estar cortada tampoco
  const muchas = await decidir(api({ notas: [MEDIDA, ...Array.from({ length: 99 }, () => ({ title: 'otra' }))] }));
  assert.equal(muchas.ok, false);
});

test('T5 QualityGate_SameNameOtherWorkflow_Ignored — el otro análisis con el mismo nombre no decide', async () => {
  // GitHub corre además el suyo («Code Quality», evento `dynamic`) con un trabajo del mismo nombre y sin anotaciones
  const ajena = corrida({ id: 400, run_number: 99, event: 'dynamic', path: 'dynamic/github-code-quality/codeql' });
  const a = api({ corridas: [ajena, corrida()], notas: [HALLAZGO, MEDIDA] });
  const r = await decidir(a);
  assert.equal(r.ok, false);
  assert.ok(a.vistas.some((v) => v.includes('/actions/runs/500/jobs')), 'lee la ejecución del flujo que mide');
  assert.ok(!a.vistas.some((v) => v.includes('/actions/runs/400/jobs')), 'y no la otra');
  assert.equal((await decidir(api({ corridas: [ajena] }))).ok, false, 'con sólo la otra, no hay medición');
});

test('T6 QualityGate_OtherRuns_Ignored — sólo la ejecución de esta punta, la más nueva', async () => {
  for (const [que, extra] of [['otra punta', { head_sha: 'b'.repeat(40) }], ['otra rama', { head_branch: 'otra' }], ['otra copia', { head_repository: { full_name: 'ajeno/arnes' } }], ['otro evento', { event: 'push' }]]) {
    assert.equal((await decidir(api({ corridas: [corrida(extra)] }))).ok, false, `${que}: no decide`);
  }
  // salió del borrador: la ejecución vieja está salteada y manda la nueva
  const a = api({ corridas: [corrida({ id: 100, run_number: 3 }), corrida()] });
  assert.equal((await decidir(a)).ok, true);
  assert.ok(!a.vistas.some((v) => v.includes('/actions/runs/100/jobs')));
  // un pedido desde una copia ajena: su ejecución trae el nombre de esa copia
  const deFork = { pull_request: { number: 77, base: { ref: 'main' }, head: { sha: PUNTA, ref: RAMA, repo: { full_name: 'ajeno/arnes' } } } };
  assert.equal((await decidir(api({ corridas: [corrida({ head_repository: { full_name: 'ajeno/arnes' } })] }), { event: deFork })).ok, true);
  // 🔴 Falla con: otro pedido desde la misma rama contra otra base, que mide sólo su parte: su verde taparía el hallazgo
  for (const titulo of ['un cambio · pedido 78 → otra', 'un cambio · pedido 177 → main', 'un cambio · pedido 77 → otra', 'x · pedido 77 → main · pedido 78 → otra', undefined]) {
    const otro = api({ corridas: [corrida({ id: 600, run_number: 10, display_title: titulo }), corrida()], notas: [HALLAZGO, MEDIDA] });
    assert.match((await decidir(otro)).porque, /trivial-conditional/, `${titulo}: manda la del pedido`);
    assert.ok(!otro.vistas.some((v) => v.includes('/actions/runs/600/jobs')), `${titulo}: no la lee`);
  }
  // un evento sin la punta no se puede mirar
  assert.equal((await decidir(api(), { event: { pull_request: {} } })).ok, false);
});

// 🔴 Falla con: una cola que confía en el verde del pedido. GitHub le cambia la base a main cuando entra la rama de la que
//    colgaba, no relanza nada, y el chequeo exigido queda con la medición contra la base anterior
test('T10 QualityGate_Queue_MeasuresTheGroup — en la cola decide el análisis del grupo, no el del pedido', async () => {
  const GRUPO = 'c'.repeat(40);
  const REF = `gh-readonly-queue/main/pr-77-${'d'.repeat(40)}`;
  const enCola = { merge_group: { head_sha: GRUPO, head_ref: `refs/heads/${REF}`, base_sha: 'd'.repeat(40), base_ref: 'refs/heads/main' } };
  const delGrupo = corrida({ id: 700, run_number: 12, event: 'merge_group', head_sha: GRUPO, head_branch: REF, display_title: 'Merge pull request #77' });
  const contraOtra = corrida({ display_title: 'un cambio · pedido 77 → otra' });
  const a = api({ corridas: [contraOtra, delGrupo], notas: [HALLAZGO, MEDIDA] });
  const r = await decidir(a, { event: enCola });
  assert.equal(r.ok, false);
  assert.match(r.porque, /trivial-conditional.*volvé a encolar/);
  assert.ok(a.vistas[0].includes(`head_sha=${GRUPO}`) && a.vistas[0].includes('event=merge_group'), a.vistas[0]);
  assert.ok(a.vistas.some((v) => v.includes('/actions/runs/700/jobs')));
  assert.equal((await decidir(api({ corridas: [delGrupo] }), { event: enCola })).ok, true, 'medido y limpio, entra');
  assert.equal((await decidir(api({ corridas: [contraOtra] }), { event: enCola })).ok, false, 'la medición del pedido no vale en la cola');
  assert.equal((await decidir(api({ corridas: [{ ...delGrupo, head_branch: 'gh-readonly-queue/main/pr-78-x' }] }), { event: enCola })).ok, false, 'la de otro grupo tampoco');
  assert.equal((await decidir(api(), { event: { merge_group: {} } })).ok, false, 'sin la punta del grupo no se puede mirar');
  // con el rojo el grupo se deshace: repetir su ejecución no sirve, hay que encolar de nuevo
  const sinMedir = await decidir(api({ corridas: [delGrupo], notas: [] }), { event: enCola });
  assert.equal(sinMedir.ok, false);
  assert.match(sinMedir.porque, /[Vv]olvé a encolar/);
  assert.doesNotMatch(sinMedir.porque, /correr/);
});

test('T7 QualityGate_ReadFails — una lectura que falla se reintenta, y sin recuperarse es rojo', async () => {
  const r = await decidir(api({ falla: (_ruta, n) => n <= 2 }));
  assert.equal(r.ok, true, r.porque);
  const siempre = await decidir(api({ falla: () => true }));
  assert.equal(siempre.ok, false);
  assert.match(siempre.porque, /502/, 'dice qué falló');
});

test('T8 QualityGate_Titles_SameAsTheStep — busca los títulos que escribe el paso que mide', () => {
  // el guion corre suelto, sacado de la base, así que lleva los suyos escritos
  assert.deepEqual([G.TITULO_DE_CALIDAD, G.TITULO_MEDIDA, G.TITULO_NO_MEDIDA], [Q.TITULO_DE_CALIDAD, Q.TITULO_MEDIDA, Q.TITULO_NO_MEDIDA]);
  const flujo = fs.readFileSync(path.join(ROOT, FLUJO), 'utf8');
  assert.match(flujo, /^ {4}name: Analyze \(\$\{\{ matrix\.language \}\}\)$/m, 'el nombre del trabajo que busca');
  assert.ok(flujo.includes('javascript-typescript'));
  // el final del título de la ejecución, con el que sabe de qué pedido es: el mismo que pone la CI
  const titulo = (f) => /^run-name: .*$/m.exec(f)[0];
  assert.equal(titulo(flujo), titulo(fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8')));
});

test('T9 QualityGate_Main — el guion entero: rojo 1, verde 0, sin datos 1', async (t) => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pr-quality-gate-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  fs.writeFileSync(path.join(d, 'evento.json'), JSON.stringify(evento));
  // como en la CI: una copia suelta del guion, fuera del repo
  fs.copyFileSync(SCRIPT, path.join(d, 'pr-quality-gate.js'));
  const correr = async (notas, env = {}) => {
    const a = api({ notas });
    const srv = http.createServer((req, res) => {
      a(req.url).then((v) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(v)); }, () => { res.statusCode = 500; res.end('{}'); });
    });
    await new Promise((ok) => { srv.listen(0, '127.0.0.1', ok); });
    const limpio = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(GITHUB_|GH_)/.test(k)));
    const hijo = spawn(process.execPath, ['pr-quality-gate.js'], { cwd: d, windowsHide: true, env: { ...limpio, GH_TOKEN: 'de-mentira', GITHUB_EVENT_NAME: 'pull_request',
      GITHUB_EVENT_PATH: path.join(d, 'evento.json'), GITHUB_REPOSITORY: REPO, GITHUB_API_URL: `http://127.0.0.1:${srv.address().port}`, ...env } });
    let out = '';
    hijo.stdout.on('data', (x) => { out += x; });
    hijo.stderr.on('data', (x) => { out += x; });
    const code = await new Promise((ok) => { hijo.on('close', ok); });
    await new Promise((ok) => { srv.close(ok); srv.closeAllConnections(); });
    return { code, out };
  };
  const rojo = await correr([HALLAZGO, MEDIDA]);
  assert.equal(rojo.code, 1, rojo.out);
  assert.match(rojo.out, /^::error title=Calidad del pedido::.*js\/trivial-conditional.*channel\.js/m);
  const verde = await correr([MEDIDA]);
  assert.equal(verde.code, 0, verde.out);
  // un nombre de archivo armado como una orden del corredor no sale como orden
  const armada = await correr([{ ...HALLAZGO, path: 'a\n::set-output name=x::y' }, MEDIDA]);
  assert.equal(armada.code, 1);
  assert.doesNotMatch(armada.out, /^::set-output/m);
  assert.equal((await correr([MEDIDA], { GH_TOKEN: '' })).code, 1, 'sin el token no se pudo mirar: rojo');
  assert.equal((await correr([MEDIDA], { GITHUB_EVENT_PATH: path.join(d, 'no-esta.json') })).code, 1, 'sin el evento: rojo');
});
