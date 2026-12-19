'use strict';
/**
 * ready-to-queue.test.js — «¿listo para encolar?»: el veredicto único de un pedido, con sus motivos (historia 10.9).
 *
 *   T10 ReadyToQueue_Green_Yes — limpio, aprobado o sin revisión exigida, CI y análisis en verde, main sin hallazgos: sí
 *   T11 ReadyToQueue_EachReason_NoAndNamed — cada motivo del criterio 11 da «no» con su código
 *   T12 ReadyToQueue_Unreadable_NotMeasured — sin poder leer el pedido o la calidad de main, nunca «sí»
 *   T13 Requeue_UsesVerdict — el re-encolado de fondo dice el motivo del mismo veredicto
 *   T14 Approval_OnlyOfThisHead — la constancia del dueño: la de la punta, la de otra, ninguna y la que no se pudo saber
 *   T15 MeasureApproval_FromTheClone — la mide el guion de la CI con el clon de la máquina, y no le mueve ninguna rama
 *
 * 🔴 Falla con: un pedido con el análisis sin correr, en rojo o con calidad nueva dado por listo; main con un hallazgo
 *    abierto y el pedido listo igual; una lectura fallida leída como «sí»; o dos decisiones distintas para lo mismo.
 * stable-data: pedidos armados y repos de juguete; la capa de plataforma la reemplaza una función. Sin red ni reloj.
 * 0 deps (node:test).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const RTQ = require(path.join(ROOT, 'scripts', 'lib', 'ready-to-queue.js'));
const CLI = require(path.join(ROOT, 'scripts', 'tools', 'ready-to-queue.js'));
const SPN = () => require(path.join(ROOT, 'scripts', 'hooks', 'stuck-pr-notice.js'));

const PUNTA = 'a'.repeat(40);
const listo = (o = {}) => ({
  number: 7, draft: false, inQueue: false, mergeState: 'clean', mergeStatus: 'CLEAN', reviewDecision: null,
  ciState: 'SUCCESS', codeScanning: { estado: 'verde', motivo: null }, nodeId: 'PR_kw7', sourceCommit: PUNTA,
  sourceBranch: 'fix/7', author: 'quien', constancia: { estado: 'no-hace-falta', punta: o.sourceCommit || PUNTA, archivos: [], exige: true }, ...o,
});
const sinMedir = () => ({ estado: 'no-hace-falta', punta: PUNTA, archivos: [], exige: true });
const CERO = { ok: true, value: [] };
const ghRepo = { platform: 'github', org: 'acme', repo: 'harness' };
const correr = (respuestas) => async (op) => {
  const r = respuestas[op];
  if (r instanceof Error) throw r;
  return typeof r === 'function' ? r() : r;
};

test('T10 ReadyToQueue_Green_Yes — todo en verde y main en cero: sí @story-10.9 @ac-11 @ac-12 @ac-13', async () => {
  assert.deepStrictEqual(RTQ.veredicto(listo(), { calidad: CERO }), { listo: true, motivos: [] });
  assert.deepStrictEqual(RTQ.veredicto(listo({ reviewDecision: 'APPROVED' }), { calidad: CERO }).listo, true, 'aprobado');
  assert.deepStrictEqual(RTQ.veredicto(listo({ codeScanning: { estado: 'no-aplica' } }), { calidad: { ok: false, reason: 'no_soportado' } }).listo, true, 'sin análisis ni calidad: nada que mirar');
  const r = await CLI.main(['--repo', 'acme/harness', '--number', '7'], { repos: [ghRepo], medir: sinMedir, run: correr({ 'change-request.list': { ok: true, value: [listo()] }, 'quality-findings.list': CERO }) });
  assert.equal(r.code, 0);
  assert.match(r.out, /listo para encolar el pedido 7\? sí/);
  const j = await CLI.main(['--repo', 'acme/harness', '--number', '7', '--json'], { repos: [ghRepo], medir: sinMedir, run: correr({ 'change-request.list': { ok: true, value: [listo()] }, 'quality-findings.list': CERO }) });
  assert.deepStrictEqual(JSON.parse(j.out), { listo: true, motivos: [] });
});

test('T11 ReadyToQueue_EachReason_NoAndNamed — cada motivo da «no» y se nombra @story-10.9 @ac-11 @ac-12', async () => {
  const casos = [
    ['borrador', { draft: true }],
    ['en-cola', { inQueue: true }],
    ['en-cola', { inQueue: null }],
    ['choque', { mergeState: 'conflict', mergeStatus: 'DIRTY' }],
    ['revision', { reviewDecision: 'REVIEW_REQUIRED' }],
    ['no-limpio', { mergeStatus: 'BLOCKED' }],
    ['ci', { ciState: 'PENDING' }],
    ['analisis', { codeScanning: { estado: 'falta', motivo: 'el análisis de seguridad no corrió (o todavía no empezó) en la punta' } }],
    ['analisis', { codeScanning: { estado: 'rojo', motivo: '1 alerta(s) del análisis de seguridad abierta(s)' } }],
    ['analisis', { codeScanning: { estado: 'rojo', motivo: '1 hallazgo(s) de calidad nuevo(s) del análisis, el primero js/unused-local-variable en a.js:3' } }],
    ['analisis', { codeScanning: { estado: 'corriendo', motivo: 'el análisis de seguridad todavía corre' } }],
    ['analisis', { codeScanning: { estado: 'no-se-pudo' } }],
    ['analisis', { codeScanning: { estado: 'sin-mirar', motivo: 'la calidad del pedido no se midió' } }],
    ['sin-id', { nodeId: '' }],
    ['constancia', { constancia: undefined }],
    ['constancia', { constancia: { estado: 'falta', punta: PUNTA, archivos: ['a.json'], exige: true } }],
  ];
  for (const [codigo, cambio] of casos) {
    const v = RTQ.veredicto(listo(cambio), { calidad: CERO });
    assert.equal(v.listo, false, codigo);
    assert.ok(v.motivos.some((m) => m.codigo === codigo), `${codigo}: ${JSON.stringify(v.motivos)}`);
  }
  const conMain = RTQ.veredicto(listo(), { calidad: { ok: true, value: [{ number: 1047, rule: 'js/unused-local-variable', createdAt: '2026-12-16T16:00:00Z' }] }, nombre: 'harness' });
  assert.equal(conMain.listo, false);
  assert.match(conMain.motivos[0].texto, /main de harness tiene 1 hallazgo de calidad abierto .*#1047/);
  // el orden: lo que hay que resolver primero va primero
  const varios = RTQ.veredicto(listo({ draft: true, ciState: 'FAILURE' }), { calidad: CERO });
  assert.deepStrictEqual(varios.motivos.map((m) => m.codigo), ['borrador', 'ci']);
  // la CLI con un rojo por la constancia lo dice
  const r = await CLI.main(['--repo', 'acme/harness', '--number', '7'], { repos: [ghRepo], medir: sinMedir, run: correr({
    'change-request.list': { ok: true, value: [listo({ ciState: 'FAILURE' })] }, 'quality-findings.list': CERO,
    'ci.why': { ok: true, value: { kind: 'constancia', text: 'falta la constancia' } },
  }) });
  assert.equal(r.code, 1);
  assert.match(r.out, /falta la constancia del dueño en la punta/);
  assert.match(r.out, /\[ci\]/);
});

test('T12 ReadyToQueue_Unreadable_NotMeasured — una lectura que falla nunca es «sí» @story-10.9 @ac-12 @ac-17', async () => {
  const fallaLista = await CLI.main(['--repo', 'acme/harness', '--number', '7'], { repos: [ghRepo], medir: sinMedir, run: correr({ 'change-request.list': { ok: false, reason: 'red', detail: 'sin red' } }) });
  assert.equal(fallaLista.code, 3);
  assert.match(fallaLista.out, /no medido: no pude leer los pedidos/);
  const tira = await CLI.main(['--repo', 'acme/harness', '--number', '7'], { repos: [ghRepo], medir: sinMedir, run: correr({ 'change-request.list': new Error('se cayó') }) });
  assert.equal(tira.code, 3);
  const noEsta = await CLI.main(['--repo', 'acme/harness', '--number', '8'], { repos: [ghRepo], medir: sinMedir, run: correr({ 'change-request.list': { ok: true, value: [listo()] } }) });
  assert.equal(noEsta.code, 3);
  const otroRepo = await CLI.main(['--repo', 'acme/otro', '--number', '7'], { repos: [ghRepo], medir: sinMedir, run: correr({}) });
  assert.equal(otroRepo.code, 3);
  const calidadFalla = await CLI.main(['--repo', 'acme/harness', '--number', '7', '--json'], { repos: [ghRepo], medir: sinMedir, run: correr({ 'change-request.list': { ok: true, value: [listo()] }, 'quality-findings.list': { ok: false, reason: 'no_medido', detail: '403' } }) });
  assert.equal(calidadFalla.code, 3, 'sin la calidad de main es «no medido», no «no»');
  const sinPlataforma = await CLI.main(['--repo', 'acme/harness', '--number', '7'], { repos: [ghRepo], medir: sinMedir, run: correr({ 'change-request.list': { ok: true, value: [listo()] }, 'quality-findings.list': { ok: false, reason: 'sin_plataforma', detail: 'sin capa' } }) });
  assert.equal(sinPlataforma.code, 3, 'sin plataforma tampoco se sabe la calidad de main');
  const j = JSON.parse(calidadFalla.out);
  assert.equal(j.listo, false);
  assert.equal(j.motivos[0].codigo, 'calidad-main');
  assert.match(j.motivos[0].texto, /no sé si main/);
  assert.equal(RTQ.veredicto(null).listo, false);
  assert.equal((await CLI.main(['--number', '7'])).code, 2, 'sin --repo');
});

test('T13 Requeue_UsesVerdict — el re-encolado dice el motivo del veredicto @story-10.9 @ac-14', () => {
  const leidas = (p) => ({ 'acme/harness': { ok: true, value: [p] } });
  const caido = (o) => listo({ number: 41, nodeId: 'PR_kw41', sourceCommit: 'c41', lastQueueDrop: { cause: 'ci', reason: 'failed_checks', at: '2026-11-06T14:00:00Z', commit: 'vieja' }, ...o });
  const equipo = { cuentas: ['quien'] };
  const calidad = { 'acme/harness': CERO };
  const bien = SPN().paraReencolar([ghRepo], leidas(caido({})), {}, Date.now(), { equipo, calidad });
  assert.deepStrictEqual(bien.encolar.map((e) => e.number), [41]);
  const rojo = caido({ codeScanning: { estado: 'rojo', motivo: '1 hallazgo(s) de calidad nuevo(s) del análisis' } });
  const r = SPN().paraReencolar([ghRepo], leidas(rojo), {}, Date.now(), { equipo, calidad });
  assert.deepStrictEqual(r.encolar, []);
  const v = RTQ.veredicto(rojo, {});
  assert.ok(r.esperan[0].linea.includes(v.motivos[0].texto), `${r.esperan[0].linea} / ${v.motivos[0].texto}`);
  const conMain = SPN().paraReencolar([ghRepo], leidas(caido({})), {}, Date.now(), { equipo, calidad: { 'acme/harness': { ok: true, value: [{ number: 9, rule: 'js/x', createdAt: '2026-12-16T00:00:00Z' }] } } });
  assert.deepStrictEqual(conMain.encolar, []);
  assert.match(conMain.esperan[0].linea, /hallazgo de calidad abierto/);
});

test('T14 Approval_OnlyOfThisHead — sin la constancia de esta punta, o sin saberlo, no está listo', async () => {
  const con = (constancia, o = {}) => RTQ.veredicto(listo({ ...o, constancia }), { calidad: CERO });
  const c = (estado, o = {}) => ({ estado, punta: PUNTA, archivos: ['scripts/ci/uno.sh', 'scripts/ci/dos.sh', 'scripts/ci/tres.sh'], exige: false, ...o });
  for (const estado of ['firmada', 'no-hace-falta', 'no-aplica']) assert.equal(con(c(estado)).listo, true, estado);
  const frena = [
    [c('falta'), /le falta la constancia del dueño en esta punta \(scripts\/ci\/uno\.sh, scripts\/ci\/dos\.sh y 1 más\)/],
    [c('firmada', { punta: 'b'.repeat(40) }), /lo medido es de otra punta/],
    [undefined, /todavía no se midió/],
    [c('no-se-pudo', { motivo: 'sin red' }), /no sé si le falta la constancia del dueño \(sin red\)/],
    [c('un-estado-nuevo'), /no sé si le falta la constancia/],
    // afloja o no: lo mide la CI, pero en la pausa su verde no lo dice
    [c('depende'), /hoy la CI no la exige/],
  ];
  for (const [constancia, dice] of frena) {
    const v = con(constancia);
    assert.deepStrictEqual(v.motivos.map((m) => m.codigo), ['constancia'], JSON.stringify(constancia));
    assert.match(v.motivos[0].texto, dice);
  }
  assert.equal(con(c('depende', { exige: true })).listo, true, 'si la CI la exige, su verde ya contestó');
  // la CLI la mide ella: si la medición se cae, «no»
  const run = correr({ 'change-request.list': { ok: true, value: [listo()] }, 'quality-findings.list': CERO });
  const r = await CLI.main(['--repo', 'acme/harness', '--number', '7'], { repos: [ghRepo], run, medir: () => { throw new Error('se cayó'); } });
  assert.equal(r.code, 1);
  assert.match(r.out, /no sé si le falta la constancia del dueño \(se cayó\).*\[constancia\]/);
});

test('T15 MeasureApproval_FromTheClone — mide la punta con el clon de la máquina, sin moverle ramas; lo que no puede, lo dice', (t) => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'rtq-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const env = { ...require(path.join(ROOT, 'scripts', 'lib', 'clean-git-env.js')).sinGitDelPadre(), GIT_AUTHOR_NAME: 'x', GIT_AUTHOR_EMAIL: 'x@example.invalid', GIT_COMMITTER_NAME: 'x', GIT_COMMITTER_EMAIL: 'x@example.invalid' };
  const git = (cwd, ...args) => { const r = spawnSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd, env, encoding: 'utf8', windowsHide: true }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  const origen = path.join(raiz, 'origen', 'acme', 'harness');
  const repos = path.join(raiz, 'repos');
  fs.mkdirSync(path.join(origen, 'scripts', 'ci'), { recursive: true }); fs.mkdirSync(repos);
  git(origen, 'init', '-q', '-b', 'main');
  const escribir = (f, x) => { fs.writeFileSync(path.join(origen, f), x); git(origen, 'add', '-A'); git(origen, 'commit', '-qm', f); return git(origen, 'rev-parse', 'HEAD'); };
  escribir('a.txt', 'a\n');
  git(repos, 'clone', '-q', origen, 'harness');
  const clon = path.join(repos, 'harness');
  const refs = git(clon, 'for-each-ref');
  // el pedido y main se mueven después del clon: hay que traer las dos puntas
  git(origen, 'checkout', '-q', '-b', 'pedido');
  const punta = escribir('b.txt', 'b\n');
  git(origen, 'checkout', '-q', 'main');
  escribir('c.txt', 'c\n');
  const medir = (o = {}, p = {}, repo = ghRepo) => RTQ.medirConstancia(repo, { sourceCommit: punta, baseBranch: 'main', ...p }, { reposRoot: repos, ...o });
  const bien = medir();
  assert.deepStrictEqual([bien.estado, bien.punta], ['no-aplica', punta], JSON.stringify(bien));
  assert.equal(git(clon, 'for-each-ref'), refs, 'el clon queda con las mismas ramas');
  const noSePudo = (r, dice) => { assert.equal(r.estado, 'no-se-pudo', JSON.stringify(r)); assert.match(r.motivo, dice); };
  noSePudo(medir({}, { sourceCommit: 'f'.repeat(40) }), /no pude traer la punta del pedido/);
  noSePudo(medir({}, { sourceCommit: 'c7' }), /no dio la punta/);
  noSePudo(medir({ topeMs: 0 }), /no hubo tiempo de medirla/);
  // el guion corre código de la base: contra una rama que no es la principal no se mide, ni se llega a correr
  const corridos = [];
  const espia = (cmd, args) => { corridos.push(args.join(' ')); return spawnSync(cmd, args, { encoding: 'utf8', env, windowsHide: true }); };
  noSePudo(medir({ run: espia }, { baseBranch: 'pedido' }), /va a pedido, y sólo se mide contra la rama principal/);
  assert.ok(corridos.length > 0 && !corridos.some((c) => c.includes('approval-state')), corridos.join('\n'));
  // con la misma punta y la misma base vale lo de antes; con otra base, o si dependía de la pausa, se mide de nuevo
  const previa = { ...bien, estado: 'firmada' };
  assert.equal(medir({ previa }).estado, 'firmada');
  assert.equal(medir({ previa: { ...previa, base: 'e'.repeat(40) } }).estado, 'no-aplica');
  assert.equal(medir({ previa: { ...previa, estado: 'depende' } }).estado, 'no-aplica');
  noSePudo(medir({ reposRoot: path.join(raiz, 'nada') }), /no tiene el clon/);
  noSePudo(medir({}, {}, { ...ghRepo, org: 'otra' }), /no es de otra/);
  // con controles en la base, las cuatro respuestas de verdad: sin firmar, firmada en la punta, y con otro cambio después
  const crypto = require('crypto');
  const inventario = { hook: '.githooks/pre-commit-checks', passes: [{ name: 'pre-commit', mode: 'index', cmd: ['bash', '.githooks/pre-commit-checks'] }],
    controls: [{ name: 'base-controls', script: 'scripts/ci/run-base-controls.sh', rules: [{ path: 'scripts/ci/regla.json', sign_on_change: true }] }],
    content: [], workflows: [], approvals: '.tycon/control-changes.jsonl', control_change_paused_until: '2999-01-01T00:00Z' };
  fs.mkdirSync(path.join(origen, '.githooks'));
  fs.writeFileSync(path.join(origen, '.githooks', 'pre-commit-checks'), 'bash scripts/ci/run-base-controls.sh\n');
  fs.writeFileSync(path.join(origen, 'scripts', 'ci', 'run-base-controls.sh'), 'exit 0\n');
  fs.writeFileSync(path.join(origen, 'scripts', 'ci', 'regla.json'), '{"a":1}\n');
  escribir('scripts/ci/controls-from-base.json', JSON.stringify(inventario));
  git(origen, 'checkout', '-q', '-b', 'controles');
  const sinFirma = escribir('scripts/ci/regla.json', '{"a":2}\n');
  const rules = [{ path: 'scripts/ci/regla.json', blob: git(origen, 'rev-parse', 'HEAD:scripts/ci/regla.json') }];
  const hash = crypto.createHash('sha256').update(`${rules[0].path}\t${rules[0].blob}\n`).digest('hex');
  fs.mkdirSync(path.join(origen, '.tycon'));
  const firmada = escribir('.tycon/control-changes.jsonl', `${JSON.stringify({ hash, rules, at: '2026-12-19', by: 'dueño' })}\n`);
  const despues = escribir('scripts/ci/regla.json', '{"a":3}\n');
  git(origen, 'checkout', '-q', 'main');
  const r1 = medir({}, { sourceCommit: sinFirma });
  assert.deepStrictEqual([r1.estado, r1.archivos, r1.exige], ['falta', ['scripts/ci/regla.json'], false], JSON.stringify(r1));
  assert.equal(medir({}, { sourceCommit: firmada }).estado, 'firmada');
  assert.equal(medir({}, { sourceCommit: despues }).estado, 'falta', 'la constancia es de una punta anterior');
  // con un inventario de controles en la base que no se entiende, el guion no contesta: no se sabe
  escribir('scripts/ci/controls-from-base.json', '{ esto no es json');
  noSePudo(medir(), /inventario/);
  // lo que firma una copia ajena no cuenta
  const run = (cmd, args) => (args.includes('approval-state') ? { status: 0, stdout: '{"estado":"firmada","archivos":["x"],"exige":true}\n', stderr: '' } : spawnSync(cmd, args, { encoding: 'utf8', env, windowsHide: true }));
  assert.equal(medir({ run }).estado, 'firmada');
  assert.equal(medir({ run }, { fromFork: true }).estado, 'falta');
});
