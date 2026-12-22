'use strict';
/**
 * owner-cost.test.js — lo que le costó al dueño cada pedido que entró a main (scripts/metrics/owner-cost.js).
 *
 * Cada prueba arma su propia casa (registros de firmas, clicks, ventanas, gates.log y conversaciones) y su propio repo
 * con merges de pedidos. Ninguna lee la casa de quien corre las pruebas ni escribe en la carpeta de estado.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const GUION = path.join(__dirname, '..', 'metrics', 'owner-cost.js');
const oc = require(GUION);
const { stateDir, claudeDir } = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));

const SES_A = 'aaaaaaaa-1111-4111-8111-111111111111';
const SES_B = 'bbbbbbbb-2222-4222-8222-222222222222';
const SES_C = 'cccccccc-3333-4333-8333-333333333333';
// quien firma como dueño en las pruebas: un nombre inventado
const DUENO = 'dev-a';

const jsonl = (filas) => filas.map((f) => (typeof f === 'string' ? f : JSON.stringify(f))).join('\n') + '\n';

function casaNueva(t) {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-cost-'));
  t.after(() => fs.rmSync(casa, { recursive: true, force: true }));
  const estado = stateDir(casa);
  fs.mkdirSync(estado, { recursive: true });
  return { casa, estado };
}

function escribir(dir, nombre, texto) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, nombre), texto);
}

/** Un repo con main y los pedidos que se le pidan, mergeados con el mensaje dado y a la hora dada. */
function repoNuevo(t, casa, nombre = 'acme-app') {
  const repo = path.join(casa, 'repos', nombre);
  fs.mkdirSync(repo, { recursive: true });
  const env = { ...process.env, HOME: casa, GIT_AUTHOR_NAME: 'Dev A', GIT_AUTHOR_EMAIL: 'dev-a@example.com', GIT_COMMITTER_NAME: 'Dev A', GIT_COMMITTER_EMAIL: 'dev-a@example.com', GIT_CONFIG_NOSYSTEM: '1' };
  const git = (args, cuando) => execFileSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-C', repo, ...args], { encoding: 'utf8', env: cuando ? { ...env, GIT_AUTHOR_DATE: cuando, GIT_COMMITTER_DATE: cuando } : env }).trim();
  git(['init', '-q', '-b', 'main']);
  fs.writeFileSync(path.join(repo, 'leeme.txt'), 'hola\n');
  git(['add', '.']);
  git(['commit', '-q', '-m', 'inicio'], '2026-11-01T09:00:00Z');
  return {
    repo,
    git,
    /** Una rama con un commit (y los archivos dados) mergeada a main con `mensaje`. Devuelve el sha del merge. */
    pedido({ rama, mensaje, inicio, entra, archivos = {} }) {
      git(['checkout', '-q', '-b', rama, 'main']);
      const cuerpo = Object.keys(archivos).length ? archivos : { [`${rama.replace(/\W/g, '-')}.txt`]: rama };
      for (const [ruta, texto] of Object.entries(cuerpo)) escribir(path.dirname(path.join(repo, ruta)), path.basename(ruta), texto);
      git(['add', '.']);
      git(['commit', '-q', '-m', `trabajo de ${rama}`], inicio);
      git(['checkout', '-q', 'main']);
      git(['merge', '-q', '--no-ff', rama, '-m', mensaje], entra);
      return git(['rev-parse', 'HEAD']);
    },
    revertir(sha, cuando) {
      git(['revert', '-m', '1', '--no-edit', sha], cuando);
      return git(['rev-parse', 'HEAD']);
    },
  };
}

/** Una línea de gates.log de una sesión trabajando en una carpeta. */
const enCarpeta = (sesion, carpeta, ts) => ({ ts, sessionId: sesion, repoPath: carpeta, name: 'story-gate', status: 'ok' });

// 🔴 Falla con: el número o la rama mal leídos del mensaje del merge (GitHub y Azure DevOps escriben distinto).
test('OwnerCost_LeeElPedidoDelMensajeDelMerge', () => {
  assert.deepStrictEqual(oc.pedidoDelMensaje('Merge pull request #1255 from acme-org/wt/MB-F-nombres'), { numero: 1255, rama: 'wt/MB-F-nombres' });
  assert.deepStrictEqual(oc.pedidoDelMensaje('Merge pull request 9137 from wt/acme-arreglo into main'), { numero: 9137, rama: 'wt/acme-arreglo' });
  assert.deepStrictEqual(oc.pedidoDelMensaje('Merged PR 905: arreglo del ingreso'), { numero: 905, rama: null });
  assert.strictEqual(oc.pedidoDelMensaje('docs: un commit directo'), null);
});

// 🔴 Falla con: una carpeta de trabajo que no se traduce a su rama, o la carpeta principal tomada como una rama.
test('OwnerCost_DeLaCarpetaDeTrabajoSaleLaRama', () => {
  assert.deepStrictEqual(oc.ramaDeLaCarpeta('/x/SourceCode/acme-app--wt-MB-F23a'), { repo: 'acme-app', rama: 'wt/MB-F23a', slug: 'MB-F23a' });
  assert.deepStrictEqual(oc.ramaDeLaCarpeta('C:\\src\\acme-app--wt-3.5'), { repo: 'acme-app', rama: 'wt/3.5', slug: '3.5' });
  assert.strictEqual(oc.ramaDeLaCarpeta('/x/SourceCode/acme-app'), null);
});

// 🔴 Falla con: la carpeta de una historia (`--wt-<id>`) que no se reconoce en su rama `<tipo>/<id>-<título>`, o una
//    historia vecina (`3.50`) tomada como la misma.
test('OwnerCost_LaCarpetaDeUnaHistoriaEsSuRama', (t) => {
  assert.strictEqual(oc.ramaCoincide('story/3.5-editor-visual', '3.5'), true);
  assert.strictEqual(oc.ramaCoincide('wt/3.5', '3.5'), true);
  assert.strictEqual(oc.ramaCoincide('story/3.50-otra', '3.5'), false);
  assert.strictEqual(oc.ramaCoincide('wt/MB-F23ab', 'MB-F23a'), false);
  const { casa, estado } = casaNueva(t);
  const r = repoNuevo(t, casa);
  r.pedido({ rama: 'story/3.5-editor-visual', mensaje: 'Merge pull request 60 from story/3.5-editor-visual into main', inicio: '2026-11-09T08:00:00Z', entra: '2026-11-09T18:00:00Z' });
  escribir(estado, 'gates.log', jsonl([enCarpeta(SES_A, `${r.repo}--wt-3.5`, '2026-11-09T08:30:00Z')]));
  escribir(estado, 'signatures.jsonl', jsonl([{ ts: '2026-11-09T09:00:00Z', signature: 'plan-approval', via: 'click', delegated: false, target: SES_A, signer: DUENO }]));
  const m = oc.medir({ repos: [r.repo], home: casa, desde: '2026-11-01', hasta: '2026-11-30', dueno: DUENO });
  assert.strictEqual(m.pedidos[0].firmas_del_dueno, 1);
});

// 🔴 Falla con: una firma de la coordinadora, de trámite o «avisada» contada como del dueño; una firma del dueño
//    perdida; la firma de un cambio de control contada dos veces (registro + constancia); o un pedido sin rastro en esta
//    máquina publicado con 0 firmas en vez de «no medido».
test('OwnerCost_CuentaLasFirmasDelDuenoPorPedido', (t) => {
  const { casa, estado } = casaNueva(t);
  const r = repoNuevo(t, casa);
  const carpetaA = `${r.repo}--wt-uno`;
  r.pedido({ rama: 'wt/uno', mensaje: 'Merge pull request #10 from acme-org/wt/uno', inicio: '2026-11-03T10:00:00Z', entra: '2026-11-03T15:00:00Z',
    archivos: { '.github/control-changes/aaa.json': JSON.stringify({ hash: 'aaa', rules: [], at: '2026-11-03', by: 'dueño' }), 'x.txt': 'x' } });
  r.pedido({ rama: 'wt/dos', mensaje: 'Merge pull request #11 from acme-org/wt/dos', inicio: '2026-11-04T10:00:00Z', entra: '2026-11-04T12:00:00Z' });
  escribir(estado, 'gates.log', jsonl([
    enCarpeta(SES_A, carpetaA, '2026-11-03T10:30:00Z'),
    enCarpeta(SES_B, r.repo, '2026-11-03T10:30:00Z'),
  ]));
  const firma = (signature, via, delegated, ts, target = SES_A) => ({ ts, signature, via, delegated, target, ordered_by: target, signer: delegated ? 'coordinadora (sesión x)' : DUENO });
  escribir(estado, 'signatures.jsonl', jsonl([
    firma('plan-approval', 'click', false, '2026-11-03T11:00:00Z'),
    firma('critical-waiver', 'terminal', false, '2026-11-03T12:00:00Z'),
    firma('adhoc-lane', 'delegation', true, '2026-11-03T12:10:00Z'),
    firma('extra-round', 'automatic', true, '2026-11-03T12:20:00Z'),
    firma('adhoc-lane', 'notified', false, '2026-11-03T12:30:00Z'),
    firma('control-change', 'click', false, '2026-11-03T12:40:00Z'),
    // la sesión B trabaja en la carpeta principal: su firma no es de ningún pedido
    firma('adhoc-lane', 'terminal', false, '2026-11-03T13:00:00Z', SES_B),
    'no es json',
  ]));
  const m = oc.medir({ repos: [r.repo], home: casa, desde: '2026-11-01', hasta: '2026-11-30', dueno: DUENO });
  const p10 = m.pedidos.find((p) => p.numero === 10);
  const p11 = m.pedidos.find((p) => p.numero === 11);
  assert.strictEqual(p10.firmas_del_dueno, 2);
  assert.deepStrictEqual(p10.firmas_por_via, { click: 1, terminal: 1 });
  assert.strictEqual(p10.constancias_del_dueno, 1);
  assert.strictEqual(p11.firmas_del_dueno, null);
  assert.match(p11.no_medido, /ninguna sesión de esta máquina/);
  assert.strictEqual(p11.constancias_del_dueno, 0);
  assert.strictEqual(m.sin_pedido.firmas_del_dueno, 1);
  assert.strictEqual(m.totales.firmas_delegadas, 1);
  assert.strictEqual(m.totales.firmas_de_tramite, 1);
  assert.strictEqual(m.totales.firmas_avisadas, 1);
  assert.strictEqual(m.registros.firmas.malas, 1);
});

// 🔴 Falla con: una firma desviada a la coordinadora, o una con la vía de una persona pero de otro firmante, contada
//    como del dueño; o una sin firmante atribuida al dueño en vez de quedar aparte.
test('OwnerCost_SoloCuentaLoQueFirmoElDueno', (t) => {
  const { casa, estado } = casaNueva(t);
  const r = repoNuevo(t, casa);
  r.pedido({ rama: 'wt/cinco', mensaje: 'Merge pull request #70 from acme-org/wt/cinco', inicio: '2026-11-10T08:00:00Z', entra: '2026-11-10T18:00:00Z' });
  escribir(estado, 'gates.log', jsonl([enCarpeta(SES_A, `${r.repo}--wt-cinco`, '2026-11-10T08:10:00Z')]));
  const base = { signature: 'adhoc-lane', delegated: false, target: SES_A };
  escribir(estado, 'signatures.jsonl', jsonl([
    { ...base, ts: '2026-11-10T09:00:00Z', via: 'click', signer: DUENO },
    { ...base, ts: '2026-11-10T09:10:00Z', via: 'click', routed: true, signer: 'coordinadora (sesión y)' },
    { ...base, ts: '2026-11-10T09:20:00Z', via: 'click', routed: true, signer: DUENO },
    { ...base, ts: '2026-11-10T09:30:00Z', via: 'terminal', signer: 'otra-persona' },
    { ...base, ts: '2026-11-10T09:40:00Z', via: 'terminal' },
  ]));
  const m = oc.medir({ repos: [r.repo], home: casa, desde: '2026-11-01', hasta: '2026-11-30', dueno: DUENO });
  assert.strictEqual(m.pedidos[0].firmas_del_dueno, 1);
  assert.strictEqual(m.totales.firmas_del_dueno_en_el_periodo, 1);
  assert.strictEqual(m.totales.firmas_desviadas, 2);
  assert.strictEqual(m.totales.firmas_de_otros, 1);
  assert.strictEqual(m.totales.firmas_sin_firmante, 1);
});

// 🔴 Falla con: la espera del click medida desde otra hora que la del cuadro, la espera de una firma en la terminal sin
//    su ventana, o una espera que no se pudo medir sumada como cero.
test('OwnerCost_MideLosMinutosQueSeEsperoAlDueno', (t) => {
  const { casa, estado } = casaNueva(t);
  const r = repoNuevo(t, casa);
  const carpeta = `${r.repo}--wt-tres`;
  r.pedido({ rama: 'wt/tres', mensaje: 'Merge pull request 20 from wt/tres into main', inicio: '2026-11-05T08:00:00Z', entra: '2026-11-05T18:00:00Z' });
  escribir(estado, 'gates.log', jsonl([enCarpeta(SES_C, carpeta, '2026-11-05T08:10:00Z')]));
  // la pregunta del cuadro salió a las 09:00 y el dueño contestó a las 09:12
  escribir(path.join(claudeDir(casa), 'projects', '-x-acme-app'), `${SES_C}.jsonl`, jsonl([
    { type: 'assistant', timestamp: '2026-11-05T09:00:00.000Z', message: { content: [{ type: 'tool_use', id: 'toolu_cuadro1', name: 'AskUserQuestion' }] } },
    { type: 'user', timestamp: '2026-11-05T09:12:00.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_cuadro1' }] } },
  ]));
  escribir(path.join(estado, 'owner-approvals'), `${SES_C}.jsonl`, jsonl([
    { tipo: 'click', sesion: SES_C, ts: '2026-11-05T09:12:00.000Z', tool_use_id: 'toolu_cuadro1' },
    // un click cuya conversación no tiene el cuadro: su espera no se mide
    { tipo: 'click', sesion: SES_C, ts: '2026-11-05T10:00:00.000Z', tool_use_id: 'toolu_perdido' },
    { tipo: 'mensaje', sesion: SES_C, ts: '2026-11-05T11:00:00.000Z', texto: 'aprobado' },
  ]));
  // la ventana de la firma en la terminal se abrió a las 12:00 y se consumió a las 12:30
  const abierta = '2026-11-05T12:00:00.000Z';
  const consumida = Date.parse('2026-11-05T12:30:00.000Z');
  escribir(path.join(estado, 'owner-window'), `critical-waiver--${SES_C}--${SES_C}.json.consumido-${consumida}`,
    JSON.stringify({ firma: 'critical-waiver', sesion: SES_C, destino: SES_C, ts: abierta, via: 'terminal' }));
  escribir(estado, 'signatures.jsonl', jsonl([
    { ts: '2026-11-05T12:30:01.000Z', signature: 'critical-waiver', via: 'terminal', delegated: false, target: SES_C, signer: DUENO },
    // otra firma en la terminal sin ventana: no se mide
    { ts: '2026-11-05T13:00:00.000Z', signature: 'adhoc-lane', via: 'terminal', delegated: false, target: SES_C, signer: DUENO },
  ]));
  const m = oc.medir({ repos: [r.repo], home: casa, desde: '2026-11-01', hasta: '2026-11-30', dueno: DUENO });
  const p = m.pedidos.find((x) => x.numero === 20);
  assert.strictEqual(p.clicks_del_dueno, 2);
  assert.strictEqual(p.mensajes_del_dueno, 1);
  assert.strictEqual(p.minutos_de_espera, 42);
  assert.strictEqual(p.esperas_medidas, 2);
  assert.strictEqual(p.esperas_sin_medir, 3);
});

// 🔴 Falla con: un pedido revertido después que sale como no revertido, o uno sano marcado como revertido.
test('OwnerCost_DiceSiElPedidoSeRevirtioDespues', (t) => {
  const { casa } = casaNueva(t);
  const r = repoNuevo(t, casa);
  const malo = r.pedido({ rama: 'wt/malo', mensaje: 'Merge pull request #30 from acme-org/wt/malo', inicio: '2026-11-06T08:00:00Z', entra: '2026-11-06T09:00:00Z' });
  r.pedido({ rama: 'wt/sano', mensaje: 'Merge pull request #31 from acme-org/wt/sano', inicio: '2026-11-06T10:00:00Z', entra: '2026-11-06T11:00:00Z' });
  const adentro = r.pedido({ rama: 'wt/medio', mensaje: 'Merge pull request #32 from acme-org/wt/medio', inicio: '2026-11-06T12:00:00Z', entra: '2026-11-06T13:00:00Z' });
  r.revertir(malo, '2026-11-07T09:00:00Z');
  // se deshace sólo el commit de adentro del pedido, no su merge
  r.git(['revert', '--no-edit', r.git(['rev-parse', `${adentro}^2`])], '2026-11-08T09:00:00Z');
  const m = oc.medir({ repos: [r.repo], home: casa, desde: '2026-11-01', hasta: '2026-11-30', dueno: DUENO });
  const p30 = m.pedidos.find((p) => p.numero === 30);
  const p31 = m.pedidos.find((p) => p.numero === 31);
  const p32 = m.pedidos.find((p) => p.numero === 32);
  assert.strictEqual(p30.revertido, true);
  assert.strictEqual(p30.revertido_el, '2026-11-07');
  assert.strictEqual(p31.revertido, false);
  assert.strictEqual(p32.revertido_el, '2026-11-08');
  assert.strictEqual(m.totales.revertidos, 2);
});

// 🔴 Falla con: un registro que falta publicado como 0 firmas, o el guion escribiendo en la carpeta de estado.
test('OwnerCost_SinRegistros_DiceNoMedidoYNoEscribe', (t) => {
  const { casa, estado } = casaNueva(t);
  const r = repoNuevo(t, casa);
  r.pedido({ rama: 'wt/cuatro', mensaje: 'Merge pull request #40 from acme-org/wt/cuatro', inicio: '2026-11-08T08:00:00Z', entra: '2026-11-08T09:00:00Z' });
  const antes = fs.readdirSync(estado, { recursive: true }).sort();
  const res = spawnSync(process.execPath, [GUION, '--repo', r.repo, '--home', casa, '--month', '2026-11'], {
    encoding: 'utf8', env: { ...process.env, HOME: casa, USERPROFILE: casa, TYCON_TEMP_SWEEP: '0', TYCON_PRODUCTION_AUTOINSTALL: '0' } });
  assert.strictEqual(res.status, 0, res.stderr);
  assert.match(res.stdout, /#40/);
  assert.match(res.stdout, /no medido/);
  // el límite de la reversión va en la salida: un merge correctivo sin el mensaje no se ve
  assert.match(res.stdout, /merge que corrige o deshace a mano sin ese mensaje no se ve/);
  assert.doesNotMatch(res.stdout, /\| 0 \| 0 \| 0 \|/);
  assert.deepStrictEqual(fs.readdirSync(estado, { recursive: true }).sort(), antes);
  const m = oc.medir({ repos: [r.repo], home: casa, desde: '2026-11-01', hasta: '2026-11-30', dueno: DUENO });
  assert.strictEqual(m.totales.firmas_del_dueno, null);
  assert.match(m.registros.firmas.estado, /ausente/);
});

// 🔴 Falla con: un merge fuera del período contado, o un argumento que no se entiende tomado en silencio.
test('OwnerCost_RespetaElPeriodoYRechazaArgumentosRaros', (t) => {
  const { casa } = casaNueva(t);
  const r = repoNuevo(t, casa);
  r.pedido({ rama: 'wt/oct', mensaje: 'Merge pull request #50 from acme-org/wt/oct', inicio: '2026-10-30T08:00:00Z', entra: '2026-10-30T09:00:00Z' });
  r.pedido({ rama: 'wt/nov', mensaje: 'Merge pull request #51 from acme-org/wt/nov', inicio: '2026-11-02T08:00:00Z', entra: '2026-11-02T09:00:00Z' });
  const m = oc.medir({ repos: [r.repo], home: casa, desde: '2026-11-01', hasta: '2026-11-30', dueno: DUENO });
  assert.deepStrictEqual(m.pedidos.map((p) => p.numero), [51]);
  const res = spawnSync(process.execPath, [GUION, '--repo', r.repo, '--home', casa, '--month', 'noviembre'], { encoding: 'utf8', env: { ...process.env, HOME: casa } });
  assert.strictEqual(res.status, 2);
});

// ── el parte del día (--controls) ─────────────────────────────────────────────────────────────────────────────────────

const INVENTARIO = 'scripts/ci/controls-from-base.json';
const inventario = (...guiones) => JSON.stringify({ controls: guiones.map((script) => ({ id: script, script, rules: [] })) });

/** Un repo con dos controles en su inventario, ya en main antes del período. */
function repoConControles(t, casa) {
  const r = repoNuevo(t, casa);
  r.pedido({ rama: 'wt/base', mensaje: 'Merge pull request #1 from acme-org/wt/base', inicio: '2026-11-02T08:00:00Z', entra: '2026-11-02T09:00:00Z',
    archivos: { [INVENTARIO]: inventario('scripts/freno-a.js', 'scripts/freno-b.js'), 'scripts/freno-a.js': "require('./pieza.js');\n", 'scripts/pieza.js': '// uno\n', 'scripts/freno-b.js': '// uno\n' } });
  return r;
}
const constancia = (reglas) => JSON.stringify({ hash: 'x', by: 'dueño', rules: reglas });
const blobDe = (r, sha, ruta) => r.git(['rev-parse', `${sha}:${ruta}`]);

// 🔴 Falla con: un control cambiado sin constancia que sale firmado o no sale; una pieza que el control carga y no se cuenta;
//    o un archivo cualquiera contado como control.
test('OwnerCost_ElParteSeparaLosControlesConYSinConstancia', (t) => {
  const { casa } = casaNueva(t);
  const r = repoConControles(t, casa);
  const firmado = r.pedido({ rama: 'wt/firmado', mensaje: 'Merge pull request #2 from acme-org/wt/firmado', inicio: '2026-11-09T08:00:00Z', entra: '2026-11-09T09:00:00Z', archivos: { 'scripts/freno-b.js': '// dos\n' } });
  r.pedido({ rama: 'wt/constancia', mensaje: 'Merge pull request #3 from acme-org/wt/constancia', inicio: '2026-11-09T10:00:00Z', entra: '2026-11-09T11:00:00Z',
    archivos: { '.github/control-changes/x.json': constancia([{ path: 'scripts/freno-b.js', blob: blobDe(r, firmado, 'scripts/freno-b.js') }]) } });
  r.pedido({ rama: 'wt/pieza', mensaje: 'Merge pull request #4 from acme-org/wt/pieza', inicio: '2026-11-09T12:00:00Z', entra: '2026-11-09T13:00:00Z', archivos: { 'scripts/pieza.js': '// dos\n' } });
  r.pedido({ rama: 'wt/nota', mensaje: 'Merge pull request #5 from acme-org/wt/nota', inicio: '2026-11-09T14:00:00Z', entra: '2026-11-09T15:00:00Z', archivos: { 'notas.md': 'hola\n' } });
  const m = oc.parte({ repos: [r.repo], home: casa, desde: '2026-11-09', hasta: '2026-11-09' });
  assert.deepStrictEqual(m.entradas.map((e) => [e.numero, e.con_constancia, e.sin_constancia, e.solo_constancia]), [
    [2, ['scripts/freno-b.js'], [], false],
    [3, [], [], true],
    [4, [], ['scripts/pieza.js'], false],
    [5, [], [], false],
  ]);
  const texto = oc.textoDelParte(m);
  assert.match(texto, /Entradas a main: 4\. Traen sólo constancias: 1\./);
  assert.match(texto, /Cambian un control: 2\. Con algo sin constancia: 1\./);
  assert.ok(texto.indexOf('| #4 |') < texto.indexOf('| #2 |'), 'lo que no tiene constancia va primero');
  assert.ok(!texto.includes('| #5 |'));
});

// 🔴 Falla con: un renglón sumado a una lista que no se nombra, uno que ya estaba o un valor que cambió dichos como sumados,
//    o una lista que no se lee dicha como «0 suma(s)».
test('OwnerCost_ElParteDiceQueRenglonSeSumoAQueLista', (t) => {
  const { casa } = casaNueva(t);
  const r = repoConControles(t, casa);
  const lista = 'scripts/excepciones.json';
  const inv = JSON.stringify({ controls: [{ id: 'a', script: 'scripts/freno-a.js', rules: [lista] }] });
  r.pedido({ rama: 'wt/lista', mensaje: 'Merge pull request #2 from acme-org/wt/lista', inicio: '2026-11-08T08:00:00Z', entra: '2026-11-08T09:00:00Z',
    archivos: { [INVENTARIO]: inv, [lista]: JSON.stringify({ tope: 3, libres: { rutas: ['a.js', { b: 1, a: 2 }] } }) } });
  r.pedido({ rama: 'wt/suma', mensaje: 'Merge pull request #3 from acme-org/wt/suma', inicio: '2026-11-09T08:00:00Z', entra: '2026-11-09T09:00:00Z',
    archivos: { [lista]: JSON.stringify({ tope: 4, libres: { rutas: [{ a: 2, b: 1 }, 'a.js', 'nuevo.js'] }, extra: true }) } });
  r.pedido({ rama: 'wt/rota', mensaje: 'Merge pull request #4 from acme-org/wt/rota', inicio: '2026-11-09T10:00:00Z', entra: '2026-11-09T11:00:00Z', archivos: { [lista]: '{ rota' } });
  const p = { repos: [r.repo], home: casa, desde: '2026-11-09', hasta: '2026-11-09' };
  const m = oc.parte(p);
  assert.deepStrictEqual(m.entradas.map((e) => e.sumas), [
    [{ ruta: lista, renglones: ['libres.rutas: "nuevo.js"', 'extra: true'] }],
    [{ ruta: lista, renglones: null }],
  ]);
  const texto = oc.textoDelParte(m);
  assert.match(texto, /#3 · acme-app · scripts\/excepciones\.json \(sin constancia\): 2 suma\(s\)\n\n {4}\+ libres\.rutas: "nuevo\.js"/);
  assert.match(texto, /#4 · acme-app · scripts\/excepciones\.json \(sin constancia\): no medido/);
  assert.strictEqual(oc.parte({ ...p, renglones: false }).entradas[0].sumas, undefined);
});

/** Un caso del banco y un conector, para que las formas se puedan medir. */
const CASO = 'scripts/controls-bench/cases/a.json';
const CONECTOR = { 'integrations/lab/integration.json': JSON.stringify({ kind: 'platform', ciFiles: { workflows: ['ci/**'], publish: ['ci/publicar.yml'] } }) };

// 🔴 Falla con: una forma calculada sin el detector de la lista, o con los casos del banco de otra punta; una entrada que toca
//    una forma sin cambiar un control y no aparece; o un «ninguna» donde faltan los casos o los conectores.
test('OwnerCost_ElParteDiceQueFormaTocaCadaEntrada', (t) => {
  const { casa } = casaNueva(t);
  const r = repoConControles(t, casa);
  const p = { repos: [r.repo], home: casa, desde: '2026-11-09', hasta: '2026-11-09' };
  r.pedido({ rama: 'wt/antes', mensaje: 'Merge pull request #2 from acme-org/wt/antes', inicio: '2026-11-09T07:00:00Z', entra: '2026-11-09T07:30:00Z', archivos: { 'scripts/freno-a.js': '// dos\n' } });
  // todavía sin conectores ni casos: no medido, con su motivo, nunca «ninguna»
  const sinNada = oc.parte(p);
  assert.deepStrictEqual([sinNada.entradas[0].formas, /conectores/.test(sinNada.entradas[0].motivo)], [null, true]);
  assert.match(oc.textoDelParte(sinNada), /Tocan una forma que firma el dueño: no medido\./);
  assert.match(oc.textoDelParte(sinNada), /\| #2 \| acme-app \| [^|]+ \| no medido \|[\s\S]*- no medido en acme-app: .*conectores/);

  r.pedido({ rama: 'wt/caso', mensaje: 'Merge pull request #3 from acme-org/wt/caso', inicio: '2026-11-09T08:00:00Z', entra: '2026-11-09T08:30:00Z', archivos: { ...CONECTOR, [CASO]: '{"usa":"freno-a.js"}' } });
  r.pedido({ rama: 'wt/con-caso', mensaje: 'Merge pull request #4 from acme-org/wt/con-caso', inicio: '2026-11-09T09:00:00Z', entra: '2026-11-09T09:30:00Z', archivos: { 'scripts/freno-a.js': '// tres\n' } });
  r.pedido({ rama: 'wt/sin-caso', mensaje: 'Merge pull request #5 from acme-org/wt/sin-caso', inicio: '2026-11-09T10:00:00Z', entra: '2026-11-09T10:30:00Z', archivos: { 'scripts/freno-b.js': '// dos\n' } });
  // el caso llega después: la entrada #5 se mide con los casos que había en ella
  r.pedido({ rama: 'wt/banco', mensaje: 'Merge pull request #6 from acme-org/wt/banco', inicio: '2026-11-09T11:00:00Z', entra: '2026-11-09T11:30:00Z', archivos: { [CASO]: '{"usa":["freno-a.js","freno-b.js"]}' } });
  r.pedido({ rama: 'wt/publicar', mensaje: 'Merge pull request #7 from acme-org/wt/publicar', inicio: '2026-11-09T12:00:00Z', entra: '2026-11-09T12:30:00Z', archivos: { 'ci/publicar.yml': 'permissions:\n' } });
  const m = oc.parte(p);
  assert.deepStrictEqual(m.entradas.map((e) => [e.numero, e.formas]), [[2, null], [3, []], [4, []], [5, [8]], [6, [4]], [7, [6, 'publish']]]);
  assert.match(m.entradas[0].motivo, /casos del banco/);
  const texto = oc.textoDelParte(m);
  assert.match(texto, /Tocan una forma que firma el dueño: 3\. Sin medir: 1\./);
  assert.match(texto, /\| #4 \| acme-app \| [^|]+ \| — \|/);
  assert.match(texto, /\| #6 \| acme-app \| [^|]+ \| 4 \| — \| — \| — \|/, 'toca una forma sin cambiar un control: sale igual');
  assert.match(texto, /\| #7 \| acme-app \| [^|]+ \| 6, publicar \|/);
  assert.ok(!texto.includes('| #3 |'), 'un caso nuevo no toca ninguna forma');
  // el texto de cada forma sale de la lista
  const { leerLista } = require(path.join(__dirname, '..', 'lib', 'signature-forms.js'));
  for (const f of leerLista().forms) assert.strictEqual(texto.includes(`- ${f.id}: ${f.text}.`), [4, 6, 8].includes(f.id), `forma ${f.id}`);
  assert.strictEqual(oc.parte({ ...p, renglones: false }).entradas[1].formas, undefined, 'la línea de la noche no las mide');
});

// 🔴 Falla con: un control nuevo dicho «ninguna forma» porque el disco es de antes de la entrada; una clase de archivos de la CI
//    que ningún conector declara y no se avisa; o una entrada sin medir, sin controles, que no dice su motivo.
test('OwnerCost_ElParteNoDiceNingunaFormaSinPoderMedirla', (t) => {
  const { casa } = casaNueva(t);
  const r = repoConControles(t, casa);
  const p = { repos: [r.repo], home: casa, desde: '2026-11-09', hasta: '2026-11-09' };
  const una = () => oc.parte(p).entradas.at(-1);
  r.pedido({ rama: 'wt/caso', mensaje: 'Merge pull request #2 from acme-org/wt/caso', inicio: '2026-11-08T08:00:00Z', entra: '2026-11-08T08:30:00Z', archivos: { ...CONECTOR, [CASO]: '{}' } });
  const viejo = r.git(['rev-parse', 'HEAD']);
  r.pedido({ rama: 'wt/nuevo', mensaje: 'Merge pull request #3 from acme-org/wt/nuevo', inicio: '2026-11-09T08:00:00Z', entra: '2026-11-09T08:30:00Z',
    archivos: { 'scripts/freno-c.js': '// uno\n', [INVENTARIO]: inventario('scripts/freno-a.js', 'scripts/freno-b.js', 'scripts/freno-c.js') } });
  assert.ok(una().formas.includes(8), 'un control nuevo sin caso toca la forma 8');
  r.git(['checkout', '-q', '--detach', viejo]);
  assert.strictEqual(una().formas, null);
  assert.match(una().motivo, /de antes de la entrada/);
  r.git(['checkout', '-q', 'main']);
  // un conector que no declara una clase que la lista usa
  r.pedido({ rama: 'wt/medio', mensaje: 'Merge pull request #4 from acme-org/wt/medio', inicio: '2026-11-09T09:00:00Z', entra: '2026-11-09T09:30:00Z',
    archivos: { 'integrations/lab/integration.json': JSON.stringify({ kind: 'platform', ciFiles: { workflows: [], publish: ['ci/publicar.yml'] } }) } });
  assert.deepStrictEqual([una().formas, una().motivo], [null, 'los conectores del repo no dicen cuáles son los archivos de la CI (workflows)']);
  // la #4 no cambia un control, y el motivo sale igual
  const sola = oc.parte(p);
  sola.entradas = sola.entradas.filter((e) => e.numero === 4);
  assert.match(oc.textoDelParte(sola), /- no medido en acme-app: los conectores/);
});

// 🔴 Falla con: un control borrado junto con su renglón del inventario que no aparece en el parte, porque la lista de hoy ya
//    no lo nombra; o un commit directo a main callado.
test('OwnerCost_ElParteMuestraElControlBorradoYElCommitDirecto', (t) => {
  const { casa } = casaNueva(t);
  const r = repoConControles(t, casa);
  r.git(['checkout', '-q', 'main']);
  fs.rmSync(path.join(r.repo, 'scripts', 'freno-b.js'));
  escribir(path.join(r.repo, 'scripts', 'ci'), 'controls-from-base.json', inventario('scripts/freno-a.js'));
  r.git(['add', '-A']);
  r.git(['commit', '-q', '-m', 'saca el freno b'], '2026-11-09T09:00:00Z');
  const m = oc.parte({ repos: [r.repo], home: casa, desde: '2026-11-09', hasta: '2026-11-09' });
  assert.strictEqual(m.entradas.length, 1);
  assert.strictEqual(m.entradas[0].numero, null);
  assert.deepStrictEqual(m.entradas[0].borrados, ['scripts/freno-b.js']);
  assert.ok(m.entradas[0].sin_constancia.includes('scripts/freno-b.js'), 'un borrado sin firma cuenta como sin constancia');
  // con la constancia de un borrado (que lo nombra «borrado»), deja de contar como sin firma y se sigue viendo
  r.pedido({ rama: 'wt/firma', mensaje: 'Merge pull request #7 from acme-org/wt/firma', inicio: '2026-11-10T08:00:00Z', entra: '2026-11-10T09:00:00Z',
    archivos: { '.github/control-changes/b.json': constancia([{ path: 'scripts/freno-b.js', blob: 'borrado' }]) } });
  const [e] = oc.parte({ repos: [r.repo], home: casa, desde: '2026-11-09', hasta: '2026-11-09' }).entradas;
  assert.deepStrictEqual([e.con_constancia, e.borrados], [['scripts/freno-b.js'], ['scripts/freno-b.js']]);
  assert.match(oc.textoDelParte(m), /\(sin pedido\) \| acme-app \| saca el freno b \|/);
});

// 🔴 Falla con: un pedido firmado que sale «sin constancia» porque su archivo se juntó con otro cambio de main al entrar.
test('OwnerCost_LoFirmadoEsLaPuntaDelPedido', (t) => {
  const { casa } = casaNueva(t);
  const r = repoConControles(t, casa);
  const cuerpo = (a, z) => `// ${a}\n${'// x\n'.repeat(12)}// ${z}\n`;
  r.pedido({ rama: 'wt/largo', mensaje: 'Merge pull request #2 from acme-org/wt/largo', inicio: '2026-11-03T08:00:00Z', entra: '2026-11-03T09:00:00Z', archivos: { 'scripts/freno-b.js': cuerpo('uno', 'uno') } });
  r.git(['checkout', '-q', '-b', 'wt/firmado', 'main']);
  fs.writeFileSync(path.join(r.repo, 'scripts', 'freno-b.js'), cuerpo('dos', 'uno'));
  const blob = r.git(['hash-object', 'scripts/freno-b.js']);
  escribir(path.join(r.repo, '.github', 'control-changes'), 'x.json', constancia([{ path: 'scripts/freno-b.js', blob }]));
  r.git(['add', '.']);
  r.git(['commit', '-q', '-m', 'cambio firmado'], '2026-11-04T08:00:00Z');
  r.pedido({ rama: 'wt/otro', mensaje: 'Merge pull request #3 from acme-org/wt/otro', inicio: '2026-11-04T09:00:00Z', entra: '2026-11-04T10:00:00Z', archivos: { 'scripts/freno-b.js': cuerpo('uno', 'dos') } });
  r.git(['merge', '-q', '--no-ff', 'wt/firmado', '-m', 'Merge pull request #4 from acme-org/wt/firmado'], '2026-11-09T09:00:00Z');
  const [e] = oc.parte({ repos: [r.repo], home: casa, desde: '2026-11-09', hasta: '2026-11-09' }).entradas;
  assert.notStrictEqual(blobDe(r, 'main', 'scripts/freno-b.js'), blob);
  assert.deepStrictEqual([e.con_constancia, e.sin_constancia], [['scripts/freno-b.js'], []]);
});

// 🔴 Falla con: los clicks mal contados por tipo, un «aprobado» escrito contado como click, o la semana del lunes que no
//    termina el domingo.
test('OwnerCost_ElParteDelLunesSumaLosClicksDeLaSemana', (t) => {
  const { casa, estado } = casaNueva(t);
  const r = repoConControles(t, casa);
  r.pedido({ rama: 'wt/a', mensaje: 'Merge pull request #2 from acme-org/wt/a', inicio: '2026-11-10T08:00:00Z', entra: '2026-11-10T09:00:00Z' });
  r.pedido({ rama: 'wt/b', mensaje: 'Merge pull request #3 from acme-org/wt/b', inicio: '2026-11-15T08:00:00Z', entra: '2026-11-15T09:00:00Z' });
  const click = (ts, firma, tipo = 'click') => ({ ts, tipo, sesion: SES_A, pregunta: `¿Firmo?${firma ? ` (firma ${firma} · código abc123)` : ''}`, respuesta: 'Sí' });
  escribir(path.join(estado, 'owner-approvals'), `${SES_A}.jsonl`, jsonl([
    click('2026-11-08T10:00:00Z', 'plan-approval'), click('2026-11-09T10:00:00Z', 'control-change'), click('2026-11-15T10:00:00Z', 'control-change'),
    click('2026-11-15T11:00:00Z', null), click('2026-11-15T12:00:00Z', 'plan-approval', 'mensaje'), click('2026-11-16T10:00:00Z', 'control-change')]));
  const lunes = oc.parseArgs(['--controls', '--repo', r.repo], '2026-11-16');
  assert.deepStrictEqual([lunes.desde, lunes.hasta, lunes.semana], ['2026-11-15', '2026-11-15', { desde: '2026-11-09', hasta: '2026-11-15' }]);
  assert.strictEqual(oc.parseArgs(['--controls', '--repo', r.repo], '2026-11-17').semana, undefined);
  const m = oc.parte({ repos: [r.repo], ...lunes, home: casa });
  assert.deepStrictEqual(m.clicks, { total: 2, por_tipo: { 'control-change': 1, 'sin tipo': 1 } });
  assert.deepStrictEqual([m.semana.clicks.total, m.semana.entradas, m.semana.clicks_por_entrada], [3, 2, 1.5]);
});

// 🔴 Falla con: un repo sin inventario, o una máquina sin registro de clicks, publicados como 0.
test('OwnerCost_ElParteNoDiceCeroDeLoQueNoMidio', (t) => {
  const { casa } = casaNueva(t);
  const r = repoNuevo(t, casa);
  const m = oc.parte({ repos: [r.repo], home: casa, desde: '2026-11-09', hasta: '2026-11-09', semana: { desde: '2026-11-03', hasta: '2026-11-09' } });
  assert.strictEqual(m.clicks, null);
  assert.strictEqual(m.semana.clicks_por_entrada, null);
  const texto = oc.textoDelParte(m);
  assert.match(texto, /Entradas a main: no medido\./);
  assert.match(texto, /Clicks del dueño en esta máquina: no medido\./);
  assert.match(texto, /Repo sin medir: acme-app \(no tiene scripts\/ci\/controls-from-base\.json\)/);
  const cli = spawnSync(process.execPath, [GUION, '--controls', '--repo', r.repo, '--home', casa, '--since', '2026-11-09', '--until', '2026-11-09', '--json'], { encoding: 'utf8' });
  assert.strictEqual(cli.status, 0, cli.stderr);
  assert.strictEqual(JSON.parse(cli.stdout).repos_sin_medir.length, 1);
});

// 🔴 Falla con: la línea del resumen que el resumen no reconoce (saldría «?» cada mañana), un clon recortado que dice 0, o
//    un nombre de repo o de archivo en un mensaje que sale a un servicio de afuera.
test('OwnerCost_LaLineaDelParteEntraEnElResumenDeLaManana', (t) => {
  const { seccionExtra } = require(path.join(__dirname, '..', 'nightly', 'dependencies', 'daily-summary.js'));
  const { casa } = casaNueva(t);
  const r = repoConControles(t, casa);
  r.pedido({ rama: 'wt/a', mensaje: 'Merge pull request #2 from acme-org/wt/a', inicio: '2026-11-09T08:00:00Z', entra: '2026-11-09T09:00:00Z', archivos: { 'scripts/freno-b.js': '// dos\n' } });
  const linea = (repo) => {
    const out = path.join(casa, 'linea.txt');
    const cli = spawnSync(process.execPath, [GUION, '--controls', '--line', '--repo', repo, '--home', casa, '--since', '2026-11-09', '--until', '2026-11-09', '--out', out], { encoding: 'utf8' });
    assert.strictEqual(cli.status, 0, cli.stderr);
    const texto = fs.readFileSync(out, 'utf8').trim();
    assert.strictEqual(seccionExtra(out, 1), texto, 'el resumen la toma tal cual');
    return texto;
  };
  assert.strictEqual(linea(r.repo), 'Controles que cambiaron en main (2026-11-09): 1 entrada(s) · con algo sin firmar 1 · con borrados 0');
  const corto = path.join(casa, 'repos', 'corto');
  execFileSync('git', ['clone', '-q', '--depth', '1', require('url').pathToFileURL(r.repo).href, corto]);
  assert.strictEqual(linea(corto), 'Controles que cambiaron en main: ?');
  // lo que hace la noche (pipelines/operations/dependency-audit.yml): trae la historia sin los contenidos, y ya se mide
  r.git(['config', 'uploadpack.allowFilter', 'true']);
  r.git(['config', 'uploadpack.allowAnySHA1InWant', 'true']);
  execFileSync('git', ['-C', corto, 'fetch', '-q', '--unshallow', '--filter=blob:none', 'origin', 'main']);
  assert.strictEqual(linea(corto), linea(r.repo));
  const mala = path.join(casa, 'mala.txt');
  fs.writeFileSync(mala, 'Controles que cambiaron en main: acme-secreto 3\n');
  assert.strictEqual(seccionExtra(mala, 1), 'Controles que cambiaron en main: ?');
  assert.throws(() => oc.parseArgs(['--line', '--repo', r.repo]), /--line va con --controls/);
});
