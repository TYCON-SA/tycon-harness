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
 *   T16 HeldByTitle_NoAndNamed — «No encolar» al principio del título, o un título que no se pudo leer: nunca «sí»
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
  title: 'fix: un arreglo', sourceBranch: 'fix/7', author: 'quien', constancia: { estado: 'no-hace-falta', punta: o.sourceCommit || PUNTA, archivos: [], exige: true }, ...o,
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

// 🔴 mutación: el veredicto sin mirar el título da por listo un pedido que alguien retiene a propósito.
test('T16 HeldByTitle_NoAndNamed @T-2749 — «No encolar» al principio del título, o sin poder leerlo, nunca es «sí»', async () => {
  const codigos = (title, o = {}) => RTQ.veredicto(listo({ ...o, title }), { calidad: CERO }).motivos.map((m) => m.codigo);
  for (const title of ['No encolar: espera la medición', 'No encolar, espera a otro', 'NO ENCOLAR — espera', 'no encolar', '  No   encolar todavía', `No${String.fromCharCode(0xa0)}encolar: x`, `${String.fromCharCode(0x200b)}No encolar: x`]) {
    assert.deepStrictEqual(codigos(title), ['no-encolar'], JSON.stringify(title));
  }
  for (const title of ['fix: respeta «No encolar» en el título', 'Encolar: no es lo mismo', 'docs: No encolar', 'Noencolar: x']) assert.deepStrictEqual(codigos(title), [], title);
  for (const title of [undefined, null, '', '   ', 42]) assert.deepStrictEqual(codigos(title), ['sin-titulo'], JSON.stringify(title));
  // lo que hay que arreglar va primero: el rojo se sigue viendo
  assert.deepStrictEqual(codigos('No encolar: x', { ciState: 'FAILURE' }), ['ci', 'no-encolar']);
  assert.match(RTQ.porQueNoEncolar(listo({ title: 'No encolar: x' })), /^su título dice «No encolar»$/);
  assert.match(RTQ.porQueNoEncolar(listo({ title: '' })), /^no pude leer su título/);
  assert.equal(RTQ.porQueNoEncolar(listo()), null);
  const r = await CLI.main(['--repo', 'acme/harness', '--number', '7'], { repos: [ghRepo], medir: sinMedir, run: correr({ 'change-request.list': { ok: true, value: [listo({ title: 'No encolar: x' })] }, 'quality-findings.list': CERO }) });
  assert.equal(r.code, 1);
  assert.match(r.out, /listo para encolar el pedido 7\? no:\n {2}· su título dice «No encolar» \[no-encolar\]$/);
});

test('T15 MeasureApproval_FromTheClone— mide la punta con el clon de la máquina, sin moverle ramas; lo que no puede, lo dice', (t) => {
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

// Una versión que ya estaba en main no se instalaba con el perfil real del equipo, y nada lo decía antes de encolarla.
test('T16 ReadyToQueue_PerfilDelEquipo — que la capa del perfil no valga con la punta es «no»; sin medirla, se dice y no frena', async () => {
  const base = { repos: [ghRepo], medir: sinMedir, run: correr({ 'change-request.list': { ok: true, value: [listo()] }, 'quality-findings.list': CERO }) };
  const con = (perfil, json) => CLI.main(['--repo', 'acme/harness', '--number', '7', ...(json ? ['--json'] : [])], { ...base, perfil: () => perfil });
  const noVale = await con({ estado: 'no-vale', motivo: 'scripts/lib/renames.json: entries[3] nombra --type, que scripts/ci/tool.js ya no lee' });
  assert.equal(noVale.code, 1);
  assert.match(noVale.out, /no:\n {2}· perfil del equipo: no vale con su punta: .*renames\.json.* \[perfil\]/);
  const noMedido = await con({ estado: 'no-medido', motivo: 'esta máquina no tiene la capa del equipo' }, true);
  assert.equal(noMedido.code, 0, 'no medido no frena');
  assert.deepStrictEqual(JSON.parse(noMedido.out), { listo: true, motivos: [], avisos: ['perfil del equipo: no medido: esta máquina no tiene la capa del equipo'] });
  const vale = await con({ estado: 'vale', motivo: null });
  assert.equal(vale.code, 0);
  assert.match(vale.out, /sí\.\n {2}\(perfil del equipo: vale con su punta\)/);
  // quien juzga recibe la punta y el «de afuera» tal como los dio la plataforma
  const vistos = [];
  const conFork = { ...base, run: correr({ 'change-request.list': { ok: true, value: [listo({ fromFork: false })] }, 'quality-findings.list': CERO }), perfil: (r, p) => { vistos.push([r.repo, p.sourceCommit, p.fromFork]); return null; } };
  await CLI.main(['--repo', 'acme/harness', '--number', '7'], conFork);
  assert.deepStrictEqual(vistos, [['harness', PUNTA, false]]);
  // un pedido a otro repo (sin la validación de la capa) no dice nada del perfil
  const otro = await con(null);
  assert.equal(otro.code, 0);
  assert.doesNotMatch(otro.out, /perfil/);
  // quien juzga y se cae: no medido, no frena
  const cae = await CLI.main(['--repo', 'acme/harness', '--number', '7'], { ...base, perfil: () => { throw new Error('se cayó'); } });
  assert.equal(cae.code, 0);
  assert.match(cae.out, /perfil del equipo: no medido: se cayó/);
});

test('T17 PerfilAca_LaPuntaExtraida — sólo en el repo del arnés, nunca con el código de una copia ajena, y contra la punta, no la copia de trabajo', (t) => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'rtq-perfil-test-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const home = path.join(raiz, 'home');
  const env = { ...process.env, GIT_AUTHOR_DATE: '2026-01-01T10:00:00', GIT_COMMITTER_DATE: '2026-01-01T10:00:00' };
  const git = (dir, ...a) => spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-C', dir, ...a], { encoding: 'utf8', env, windowsHide: true }).stdout.trim();
  const repo = (nombre, archivos) => {
    const d = path.join(raiz, 'repos', nombre);
    fs.mkdirSync(d, { recursive: true });
    git(d, 'init', '-q', '-b', 'main');
    git(d, 'config', 'user.email', 't@t'); git(d, 'config', 'user.name', 't');
    for (const [p, txt] of Object.entries(archivos)) { fs.mkdirSync(path.dirname(path.join(d, p)), { recursive: true }); fs.writeFileSync(path.join(d, p), txt); }
    git(d, 'add', '.'); git(d, 'commit', '-qm', 'inicio');
    return { dir: d, punta: git(d, 'rev-parse', 'HEAD') };
  };
  const reposRoot = path.join(raiz, 'repos');
  const opts = { home, reposRoot };
  const producto = repo('producto', { 'src/a.js': '1;\n' });
  assert.equal(CLI.perfilAca({ repo: 'producto' }, { sourceCommit: producto.punta }, opts), null, 'otro repo: nada que decir');
  assert.equal(CLI.perfilAca({ repo: 'producto' }, { sourceCommit: 'f'.repeat(40) }, opts), null, 'otro repo sin la punta: tampoco');
  // el arnés de juguete: un árbol con la validación de la capa y una guía que la capa traería también
  const arnes = repo('harness', { 'scripts/setup/harness/team.js': '// la del árbol\n', 'onboarding/alta.md': '# del público\n' });
  assert.match(CLI.perfilAca({ repo: 'harness' }, { sourceCommit: arnes.punta, fromFork: true }, opts).motivo, /copia ajena/);
  assert.match(CLI.perfilAca({ repo: 'harness' }, { sourceCommit: 'f'.repeat(40), fromFork: false }, opts).motivo, /no tiene la punta/);
  // sin la punta y con el clon parado en una rama vieja, sin la validación: la principal del remoto dice que es el arnés
  const vieja = repo('vieja', { 'README.md': '# vieja\n' });
  assert.equal(CLI.perfilAca({ repo: 'vieja' }, { sourceCommit: 'f'.repeat(40), fromFork: false }, opts), null, 'sin la validación en ninguna rama: no es el arnés');
  git(vieja.dir, 'fetch', '-q', arnes.dir, 'main:refs/remotes/origin/main');
  assert.match(CLI.perfilAca({ repo: 'vieja' }, { sourceCommit: 'f'.repeat(40), fromFork: false }, opts).motivo, /no tiene la punta/, 'la principal del remoto la trae');
  // sin el «no» de la plataforma tampoco se corre su código
  assert.match(CLI.perfilAca({ repo: 'harness' }, { sourceCommit: arnes.punta }, opts).motivo, /no dijo si viene de una copia ajena/);
  // un git que falla no es «otro repo»: no medido, nunca nada que decir
  fs.mkdirSync(path.join(reposRoot, 'roto', '.git'), { recursive: true });
  assert.equal(CLI.perfilAca({ repo: 'roto' }, { sourceCommit: arnes.punta, fromFork: false }, opts).estado, 'no-medido');
  assert.match(CLI.perfilAca({ repo: 'harness' }, { sourceCommit: arnes.punta, fromFork: false }, opts).motivo, /no tiene el arnés instalado/);
  assert.match(CLI.perfilAca({ repo: 'sin-clon' }, { sourceCommit: arnes.punta }, opts).motivo, /no tiene el clon/);
  // instalado, con una capa que trae onboarding/alta.md: la punta ya la trae, así que choca y no vale
  const S = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'state.js'));
  const TEAM = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'team.js'));
  const instalada = path.join(raiz, 'instalada');
  const alta = '# del equipo\n';
  fs.mkdirSync(path.join(instalada, 'onboarding'), { recursive: true });
  fs.writeFileSync(path.join(instalada, 'onboarding', 'alta.md'), alta);
  fs.writeFileSync(path.join(instalada, TEAM.MANIFEST_NAME), JSON.stringify({ schema: 1, repo: 'acme/equipo', commit: '3'.repeat(40), files: [{ path: 'onboarding/alta.md', blob: TEAM.blobOf(Buffer.from(alta)) }] }));
  S.write(home, S.defaults({ tree: instalada, sources: [{ kind: 'release', name: 'harness', repo: 'acme/harness' }] }));
  assert.equal(S.read(home).status, 'ok');
  const choca = CLI.perfilAca({ repo: 'harness' }, { sourceCommit: arnes.punta, fromFork: false }, opts);
  assert.equal(choca.estado, 'no-vale', JSON.stringify(choca));
  assert.match(choca.motivo, /onboarding\/alta\.md/);
  // la copia de trabajo con el archivo borrado sin commitear no cuenta: se juzga la punta
  fs.rmSync(path.join(arnes.dir, 'onboarding', 'alta.md'));
  assert.equal(CLI.perfilAca({ repo: 'harness' }, { sourceCommit: arnes.punta, fromFork: false }, opts).estado, 'no-vale', 'la punta, no la copia');
  // sin tiempo para medirla: no medido, con el tope en el motivo
  assert.match(CLI.perfilAca({ repo: 'harness' }, { sourceCommit: arnes.punta, fromFork: false }, { ...opts, topeMs: 0 }).motivo, /no hubo tiempo de medirla \(tope de 0 s\)/);
  // una punta sin esa ruta: vale, y no queda ninguna temporal de la extracción
  git(arnes.dir, 'add', '-A'); git(arnes.dir, 'commit', '-qm', 'sin el alta');
  const antes = fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('rtq-perfil-') && !raiz.endsWith(n)).length;
  assert.deepStrictEqual(CLI.perfilAca({ repo: 'harness' }, { sourceCommit: git(arnes.dir, 'rev-parse', 'HEAD'), fromFork: false }, opts), { estado: 'vale', motivo: null });
  assert.equal(fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('rtq-perfil-') && !raiz.endsWith(n)).length, antes, 'la temporal se borró');
  // lo extraído tiene que ser el pedido y quedar en la temporal: con un enlace simbólico o reglas de extracción, no se mide
  fs.symlinkSync('/etc', path.join(arnes.dir, 'afuera'));
  git(arnes.dir, 'add', '-A'); git(arnes.dir, 'commit', '-qm', 'con un enlace');
  assert.match(CLI.perfilAca({ repo: 'harness' }, { sourceCommit: git(arnes.dir, 'rev-parse', 'HEAD'), fromFork: false }, opts).motivo, /enlaces simbólicos/);
  git(arnes.dir, 'rm', '-q', 'afuera');
  git(arnes.dir, 'update-index', '--add', '--cacheinfo', `160000,${arnes.punta},sub`); git(arnes.dir, 'commit', '-qm', 'con un submódulo');
  assert.match(CLI.perfilAca({ repo: 'harness' }, { sourceCommit: git(arnes.dir, 'rev-parse', 'HEAD'), fromFork: false }, opts).motivo, /submódulos/);
  git(arnes.dir, 'rm', '-q', '--cached', 'sub');
  fs.writeFileSync(path.join(arnes.dir, 'onboarding', '.gitattributes'), 'alta.md export-ignore\n');
  git(arnes.dir, 'add', '-A'); git(arnes.dir, 'commit', '-qm', 'con una regla');
  assert.match(CLI.perfilAca({ repo: 'harness' }, { sourceCommit: git(arnes.dir, 'rev-parse', 'HEAD'), fromFork: false }, opts).motivo, /reglas de extracción/);
  fs.writeFileSync(path.join(arnes.dir, 'onboarding', '.gitattributes'), 'alta.md export-subst\n');
  git(arnes.dir, 'add', '-A'); git(arnes.dir, 'commit', '-qm', 'otra regla');
  assert.match(CLI.perfilAca({ repo: 'harness' }, { sourceCommit: git(arnes.dir, 'rev-parse', 'HEAD'), fromFork: false }, opts).motivo, /reglas de extracción/);
  // las del clon (no las trae el pedido) también cambian lo extraído
  git(arnes.dir, 'rm', '-q', 'onboarding/.gitattributes'); git(arnes.dir, 'commit', '-qm', 'sin reglas');
  const limpia = git(arnes.dir, 'rev-parse', 'HEAD');
  assert.equal(CLI.perfilAca({ repo: 'harness' }, { sourceCommit: limpia, fromFork: false }, opts).estado, 'vale');
  fs.mkdirSync(path.join(arnes.dir, '.git', 'info'), { recursive: true });
  fs.writeFileSync(path.join(arnes.dir, '.git', 'info', 'attributes'), 'scripts/** export-ignore\n');
  assert.match(CLI.perfilAca({ repo: 'harness' }, { sourceCommit: limpia, fromFork: false }, opts).motivo, /el clon de esta máquina trae reglas de extracción/);
  // un pedido que borra la validación sigue siendo al arnés: se mide (o se dice que no), nunca se calla
  fs.rmSync(path.join(arnes.dir, '.git', 'info', 'attributes'));
  git(arnes.dir, 'checkout', '-q', '-b', 'sin-validacion');
  git(arnes.dir, 'rm', '-q', 'scripts/setup/harness/team.js'); git(arnes.dir, 'commit', '-qm', 'sin la validación');
  const sinValidacion = git(arnes.dir, 'rev-parse', 'HEAD');
  git(arnes.dir, 'checkout', '-q', 'main');
  assert.notEqual(CLI.perfilAca({ repo: 'harness' }, { sourceCommit: sinValidacion, fromFork: false }, opts), null, 'la rama del clon dice que es el arnés');
});
