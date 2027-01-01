'use strict';
/**
 * session-cut.test.js — el corte de la sesión en los dos puntos de control de una ejecución («Aprobar el plan» y
 * «Hallazgos»): `next` lo ofrece, `marker.js cut` lo anota, una sesión nueva lo adopta, y lo que no deja cortar.
 * También las órdenes del dueño a mitad de ejecución (`marker.js order`), la clave `pipeline.cut_session` y los
 * registros del gancho nuevo.
 *
 * stable-data: los marcadores llevan la hora del momento para que los guiones los vean vivos; las aserciones comparan
 * horas sólo entre sí (antes/después), nunca contra un valor fijo.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const SCRIPTS = path.resolve(__dirname, '..');
const RAIZ = path.resolve(SCRIPTS, '..', '..', '..');
const SC = require(path.join(SCRIPTS, 'lib', 'session-cut.js'));
const CD = require(path.join(SCRIPTS, 'lib', 'resume-state.js'));
const SID = 'sess-corte-1';

function casa(t, { clave = 'on' } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'session-cut-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const repo = path.join(home, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  execFileSync('git', ['init', '-q', repo]);
  const estado = path.join(home, '.claude', '.tycon-pipeline');
  fs.mkdirSync(path.join(estado, 'active'), { recursive: true });
  if (clave) fs.writeFileSync(path.join(home, '.claude', 'tycon.json'), JSON.stringify({ pipeline: { cut_session: clave } }));
  const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: SID, TYCON_GUARD_STATE_DIR: '',
    TYCON_TEMP_SWEEP: '0', TYCON_PRODUCTION_AUTOINSTALL: '0', TYCON_PIPELINE_CUT: '' };
  delete env.TYCON_PIPELINE_CUT;
  return { home, repo, estado, env };
}
const correr = (c, script, args, env = {}) => spawnSync(process.execPath, [path.join(SCRIPTS, script), ...args],
  { cwd: c.repo, env: { ...c.env, ...env }, encoding: 'utf8', timeout: 60000 });
const ahora = () => new Date().toISOString();

/** Un marcador de esta sesión con el próximo paso `proximo` (esquema 2), las condiciones anotadas y su carpeta. */
function marcador(c, proximo, extra = {}) {
  const ORDEN = ['start', 'validate-story', 'plan', 'approve-plan', 'implement', 'run-tests', 'reviewers', 'adversarial-pass', 'findings', 'live-check', 'prepare-commit'];
  const i = ORDEN.indexOf(proximo);
  const runDir = path.join(c.repo, '.advisors', 'pipeline-runs', '9.1-x');
  fs.mkdirSync(path.join(runDir, CD.CARPETA_DE_INFORMES), { recursive: true });
  const m = { sessionId: SID, storyId: '9.1', storyPath: path.join(c.repo, 'specs', 'story-9.1.md'), repoPath: c.repo, runDir,
    startedAt: new Date(Date.now() - 60000).toISOString(), stepScheme: 2, stepsCompleted: ORDEN.slice(0, i), stepsPending: ORDEN.slice(i),
    lastTouch: ahora(), requestConditions: { texto: 'ninguna', at: ahora() }, ...extra };
  fs.writeFileSync(path.join(c.estado, 'active', `${SID}.json`), JSON.stringify(m));
  return m;
}
/** La marca de «Revisores» con `esperados` y un renglón por cada revisor lanzado. */
function revisores(c, esperados, lanzados = esperados) {
  fs.mkdirSync(path.join(c.estado, 'advisor-runs'), { recursive: true });
  const lineas = [JSON.stringify({ ts: ahora(), event: 'step5-start', expected: esperados }),
    ...lanzados.map((a) => JSON.stringify({ ts: ahora(), advisor: a, story: '9.1' }))];
  fs.writeFileSync(path.join(c.estado, 'advisor-runs', `${SID}.jsonl`), `${lineas.join('\n')}\n`);
}
/** El informe de un revisor como lo deja el arnés: el archivo y su huella en el registro de críticos (T-1506). */
const informe = (c, m, a) => {
  const rc = require(path.join(SCRIPTS, 'lib', 'reported-criticals.js'));
  const texto = '# informe\nVeredicto: limpio\n';
  rc.writeReportFile({ runDir: m.runDir, advisor: a, text: texto });
  rc.recordReport({ stateDir: c.estado, sessionKey: SID, advisor: a, iter: 1, story: '9.1', run: path.basename(m.runDir), text: texto, file: `${a}.md` });
};
const next = (c, env) => { const r = correr(c, 'pipeline.js', ['next'], env); return { r, j: JSON.parse(r.stdout) }; };
const leerMarcador = (c, sid = SID) => JSON.parse(fs.readFileSync(path.join(c.estado, 'active', `${sid}.json`), 'utf8'));

// T1 Next_AprobarElPlan_OfreceCorte
// 🔴 Falla con: llegar a «Aprobar el plan» con todo en disco y la clave prendida no ofrece el corte.
test('T1 Next_AprobarElPlan_OfreceCorte @story-7.57 @ac-1', (t) => {
  const c = casa(t);
  marcador(c, 'approve-plan');
  const { r, j } = next(c);
  assert.strictEqual(j.next_step, 'approve-plan', r.stdout + r.stderr);
  assert.ok(j.cut && j.cut.ok === true, `trae cut.ok: ${JSON.stringify(j.cut)} ${j.cut_aviso || ''}`);
  assert.strictEqual(j.cut.paso, 'approve-plan');
  assert.match(j.cut.comando, /marker\.js cut$/);
  assert.ok(path.isAbsolute(j.cut.comando.replace(/^node\s+/, '').split(' ')[0].replace(/^"|"$/g, '')) || /\/marker\.js cut$/.test(j.cut.comando), j.cut.comando);
  assert.ok(j.note.includes(j.cut.comando), `la nota pide cortar con el comando: ${j.note}`);
});

// T2 Next_Hallazgos_OfreceCorte
// 🔴 Falla con: llegar a «Hallazgos» con los dos informes en disco no ofrece el corte.
test('T2 Next_Hallazgos_OfreceCorte @story-7.57 @ac-2', (t) => {
  const c = casa(t);
  const m = marcador(c, 'findings');
  revisores(c, ['tycon-plugin-security-basics', 'tycon-silent-failure-hunter']);
  informe(c, m, 'tycon-plugin-security-basics');
  informe(c, m, 'tycon-silent-failure-hunter');
  const { r, j } = next(c);
  assert.strictEqual(j.next_step, 'findings', r.stdout + r.stderr);
  assert.strictEqual(j.cut && j.cut.ok, true, JSON.stringify(j.cut) + (j.cut_aviso || ''));
  assert.strictEqual(j.cut.paso, 'findings');
});

// T2b Next_Hallazgos_InformeAMano_SigueEnVuelo (T-1506)
// 🔴 Falla con: un informe escrito a mano da por terminado a un revisor en una ejecución donde el arnés anota la huella
// de los informes que escribe, y se ofrece cortar la sesión con el revisor todavía en vuelo.
test('T2b Next_Hallazgos_InformeAMano_SigueEnVuelo @T-1506', (t) => {
  const c = casa(t);
  const m = marcador(c, 'findings');
  revisores(c, ['tycon-plugin-security-basics', 'tycon-silent-failure-hunter']);
  informe(c, m, 'tycon-plugin-security-basics');
  fs.writeFileSync(path.join(m.runDir, CD.CARPETA_DE_INFORMES, 'tycon-silent-failure-hunter.md'), '# informe\nVeredicto: limpio\n');
  const { r, j } = next(c);
  assert.strictEqual(j.next_step, 'findings', r.stdout + r.stderr);
  assert.notStrictEqual(j.cut && j.cut.ok, true, `ofreció cortar con un informe a mano: ${JSON.stringify(j.cut)}`);
  assert.match(JSON.stringify(j), /tycon-silent-failure-hunter/);
  // el motivo: no es un revisor que no terminó, es un informe que no vale y hay que relanzarlo (T-1591)
  assert.match(j.cut.motivo, /^revisores en vuelo: tycon-silent-failure-hunter \(su informe no vale: no lo escribió el arnés.*; relanzá el revisor\)$/, j.cut.motivo);
  // el que todavía no dejó informe sigue en vuelo sin motivo: no se confunde con uno que no vale
  fs.rmSync(path.join(m.runDir, CD.CARPETA_DE_INFORMES, 'tycon-silent-failure-hunter.md'));
  assert.strictEqual(next(c).j.cut.motivo, 'revisores en vuelo: tycon-silent-failure-hunter');
});

// T3 Next_OtroPaso_SinCorte
// 🔴 Falla con: el corte se ofrece fuera de los dos puntos de control.
test('T3 Next_OtroPaso_SinCorte @story-7.57 @ac-3', (t) => {
  for (const paso of ['implement', 'run-tests', 'reviewers', 'live-check', 'prepare-commit']) {
    const c = casa(t);
    marcador(c, paso);
    const { j } = next(c);
    assert.strictEqual(j.next_step, paso);
    assert.strictEqual(j.cut, undefined, `${paso}: sin cut`);
  }
});

// T4 Next_Apagado_IgualQueHoy
// 🔴 Falla con: con la clave apagada o sin valor, next cambia su resultado.
test('T4 Next_Apagado_IgualQueHoy @story-7.57 @ac-4', (t) => {
  // la foto: `next` con la clave apagada sale igual que sin la clave (de fábrica), y con la clave prendida sólo suma
  // `cut` y su frase en la nota
  const foto = (clave, paso) => {
    const c = casa(t, { clave });
    const m = marcador(c, paso);
    if (paso === 'findings') { revisores(c, ['tycon-plugin-security-basics']); informe(c, m, 'tycon-plugin-security-basics'); }
    const { j } = next(c);
    // la casa como queda escrita adentro del JSON: en Windows cada `\` va doble, y la casa cruda no se encontraba
    return JSON.parse(JSON.stringify(j).split(JSON.stringify(c.home).slice(1, -1)).join('<casa>'));
  };
  for (const paso of ['approve-plan', 'findings']) {
    const apagada = foto('off', paso);
    assert.deepStrictEqual(apagada, foto(null, paso), `${paso}: off igual que sin clave`);
    const prendida = foto('on', paso);
    const sinCorte = { ...prendida };
    delete sinCorte.cut;
    sinCorte.note = String(sinCorte.note || '').replace(/\s*Punto de control: podés cortar[^\n]*/, '');
    assert.deepStrictEqual(sinCorte, apagada, `${paso}: prendida sólo suma el corte`);
  }
  for (const clave of ['off', null]) {
    for (const paso of ['approve-plan', 'findings']) {
      const c = casa(t, { clave });
      const m = marcador(c, paso);
      if (paso === 'findings') { revisores(c, ['tycon-plugin-security-basics']); informe(c, m, 'tycon-plugin-security-basics'); }
      const { j } = next(c);
      assert.strictEqual(j.cut, undefined, `${clave} ${paso}: sin cut`);
      assert.strictEqual(j.cut_aviso, undefined, `${clave} ${paso}: sin cut_aviso`);
      assert.doesNotMatch(j.note || '', /marker\.js cut/);
      // la foto de hoy: los campos que trae next sin el cambio
      assert.deepStrictEqual(Object.keys(j).filter((k) => /^cut/.test(k)), []);
    }
  }
});

// T5 Cut_EscribeRegistroYLinea
// 🔴 Falla con: marker.js cut no deja el registro, el marcador ni la línea fija; o un segundo cut deja dos registros.
test('T5 Cut_EscribeRegistroYLinea @story-7.57 @ac-5', (t) => {
  const c = casa(t);
  const m = marcador(c, 'approve-plan');
  let r = correr(c, 'marker.js', ['cut']);
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  const archivo = path.join(c.estado, 'cuts', `${SID}.json`);
  const reg = JSON.parse(fs.readFileSync(archivo, 'utf8'));
  for (const k of ['story', 'storyPath', 'paso', 'sesion', 'cwd', 'startedAt', 'at']) assert.ok(reg[k], `el registro trae ${k}`);
  assert.strictEqual(reg.story, '9.1');
  assert.strictEqual(reg.paso, 'approve-plan');
  assert.strictEqual(reg.sesion, SID);
  assert.strictEqual(fs.realpathSync(reg.cwd), fs.realpathSync(c.repo));
  assert.strictEqual(reg.startedAt, m.startedAt);
  const mm = leerMarcador(c);
  assert.deepStrictEqual(mm.cut, { paso: 'approve-plan', at: reg.at, sesion: SID });
  const log = fs.readFileSync(path.join(c.estado, 'gates.log'), 'utf8');
  assert.match(log, /"name":"session-cut"/);
  assert.match(r.stdout, /Aprobar el plan/);
  assert.match(r.stdout, /\/clear/);
  assert.ok(r.stdout.includes(reg.cwd), 'la línea nombra la carpeta');
  assert.match(r.stdout, /retoma sola/);
  // otra vez: un solo registro, con el at nuevo
  r = correr(c, 'marker.js', ['cut']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual(fs.readdirSync(path.join(c.estado, 'cuts')), [`${SID}.json`]);
  const reg2 = JSON.parse(fs.readFileSync(archivo, 'utf8'));
  assert.ok(Date.parse(reg2.at) >= Date.parse(reg.at));
  assert.strictEqual(leerMarcador(c).cut.at, reg2.at);
});

// T6 Cut_SinPermiso_NoEscribe
// 🔴 Falla con: marker.js cut corta cuando next no lo ofrecería, o toca el marcador al negarse.
test('T6 Cut_SinPermiso_NoEscribe @story-7.57 @ac-6', (t) => {
  const casos = [
    { nombre: 'apagada', clave: 'off', paso: 'approve-plan', motivo: /apagad|cut_session/ },
    { nombre: 'otro paso', paso: 'implement', motivo: /punto de control/ },
    { nombre: 'sin condiciones', paso: 'approve-plan', extra: { requestConditions: null }, motivo: /condiciones/ },
    { nombre: 'revisor en vuelo', paso: 'findings', revisores: true, motivo: /revisores en vuelo: tycon-plugin-security-basics/ },
  ];
  for (const k of casos) {
    const c = casa(t, { clave: k.clave || 'on' });
    marcador(c, k.paso, k.extra || {});
    if (k.revisores) revisores(c, ['tycon-plugin-security-basics']);
    const antes = fs.readFileSync(path.join(c.estado, 'active', `${SID}.json`), 'utf8');
    const r = correr(c, 'marker.js', ['cut']);
    assert.strictEqual(r.status, 1, `${k.nombre}: sale 1\n${r.stdout}${r.stderr}`);
    assert.match(r.stderr, k.motivo, `${k.nombre}: el motivo`);
    assert.ok(!fs.existsSync(path.join(c.estado, 'cuts', `${SID}.json`)), `${k.nombre}: sin registro`);
    assert.strictEqual(fs.readFileSync(path.join(c.estado, 'active', `${SID}.json`), 'utf8'), antes, `${k.nombre}: marcador igual`);
  }
});

// T7 RevisorEnVuelo_NoCorta
// 🔴 Falla con: un revisor lanzado sin su informe deja cortar en «Hallazgos».
test('T7 RevisorEnVuelo_NoCorta @story-7.57 @ac-7', (t) => {
  const c = casa(t);
  const m = marcador(c, 'findings');
  revisores(c, ['tycon-plugin-security-basics', 'tycon-silent-failure-hunter']);
  informe(c, m, 'tycon-plugin-security-basics');
  const { j } = next(c);
  assert.strictEqual(j.cut.ok, false);
  assert.match(j.cut.motivo, /^revisores en vuelo: tycon-silent-failure-hunter/);
  assert.doesNotMatch(j.note || '', /marker\.js cut/);
});

// T8 PaseOPlanEnVuelo_NoCorta
// 🔴 Falla con: el corte se ofrece con el pase adversarial o la revisión del plan todavía en vuelo, o se frena para
// siempre con un pedido vencido, una revisión muerta o sin coordinadora.
test('T8 PaseOPlanEnVuelo_NoCorta @story-7.57 @ac-8', () => {
  const base = { clave: { value: 'on' }, paso: 'approve-plan', faltan: [], adversario: false, revision: { estado: 'ninguna' }, turno: false };
  assert.deepStrictEqual(SC.puedeCortar(base), { ok: true, paso: 'approve-plan' });
  assert.deepStrictEqual(SC.puedeCortar({ ...base, adversario: true }), { ok: false, motivo: 'pase adversarial en vuelo' });
  const enVuelo = { ok: false, motivo: 'revisión del plan en vuelo' };
  const MIN = 10;
  const hace = (min) => Date.now() - min * 60000;
  // la decisión de la revisión: pedido esperando o tomado frenan; resuelto, vencido, tomado viejo o sin coordinadora no
  const rev = (r) => SC.estadoDeLaRevision(r);
  assert.strictEqual(rev({ designada: null, propia: false }).estado, 'ninguna', 'sin coordinadora no frena');
  assert.strictEqual(rev({ designada: 'coord', pedido: { estado: 'esperando' }, minutos: MIN }).estado, 'en-vuelo');
  assert.strictEqual(rev({ designada: 'coord', pedido: { estado: 'tomado' }, horaPendiente: hace(30) }).estado, 'en-vuelo');
  assert.strictEqual(rev({ designada: 'coord', pedido: { estado: 'tomado' }, horaPendiente: hace(SC.TOMADO_VENCE_MIN + 1) }).estado, 'ninguna', 'tomado viejo: muerta');
  assert.strictEqual(rev({ designada: 'coord', pedido: { estado: 'tomado' }, horaPendiente: NaN }).estado, 'en-vuelo', 'hora ilegible: sigue tomado');
  assert.strictEqual(rev({ designada: 'coord', pedido: { estado: 'resuelto' } }).estado, 'ninguna');
  assert.strictEqual(rev({ designada: 'coord', pedido: { estado: 'vencido' } }).estado, 'ninguna');
  assert.strictEqual(rev({ designada: null, propia: true, horaPendiente: hace(5) }).estado, 'en-vuelo', 'la que lanzó la propia sesión');
  assert.strictEqual(rev({ designada: null, propia: true, horaPendiente: hace(SC.TOMADO_VENCE_MIN + 5) }).estado, 'ninguna');
  assert.deepStrictEqual(SC.puedeCortar({ ...base, revision: { estado: 'en-vuelo' } }), enVuelo);
  // un pedido tomado y viejo no tapa la revisión propia viva; cada una con su hora
  assert.strictEqual(rev({ designada: 'coord', pedido: { estado: 'tomado' }, propia: true,
    horaPedido: hace(SC.TOMADO_VENCE_MIN + 1), horaPropia: hace(5) }).estado, 'en-vuelo', 'pedido viejo, propia viva');
  assert.strictEqual(rev({ designada: 'coord', pedido: { estado: 'resuelto' }, propia: true,
    horaPedido: hace(1), horaPropia: hace(SC.TOMADO_VENCE_MIN + 5) }).estado, 'ninguna', 'la propia vence con su hora');
  // la designación que no se lee: no corta a ciegas
  const r = SC.puedeCortar({ ...base, revision: { estado: 'error', motivo: 'no pude leer la designación de la coordinadora (EISDIR)' } });
  assert.strictEqual(r.ok, false);
  assert.match(r.motivo, /designación/);
});

// T9 TurnoPesado_NoCorta
// 🔴 Falla con: la sesión con un turno de tarea pesada tomado corta igual.
test('T9 TurnoPesado_NoCorta @story-7.57 @ac-9', (t) => {
  const c = casa(t);
  marcador(c, 'approve-plan');
  const dir = path.join(c.estado, 'coordination');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'suite-turn.json'), JSON.stringify({ pid: process.pid, sid: SID, what: 'suite', at: Date.now() }));
  const { j } = next(c);
  assert.deepStrictEqual(j.cut, { ok: false, motivo: 'turno pesado tomado por esta sesión' });
});

// T10 ErrorAlMirar_NextSigue
// 🔴 Falla con: un error al mirar si se puede cortar rompe next o deja un corte ofrecido.
test('T10 ErrorAlMirar_NextSigue @story-7.57 @ac-10', (t) => {
  const c = casa(t);
  const m = marcador(c, 'findings');
  revisores(c, ['tycon-plugin-security-basics']);
  informe(c, m, 'tycon-plugin-security-basics');
  // la configuración que no se lee: la clave no se puede saber
  fs.writeFileSync(path.join(c.home, '.claude', 'tycon.json'), '{roto');
  let { r, j } = next(c);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(j.next_step, 'findings');
  assert.ok(!j.cut || j.cut.ok !== true, 'sin corte ofrecido');
  // el lector que tira: sale en cut_aviso
  const evaluado = SC.evaluar({ home: c.home, env: c.env, sesion: SID, marker: m, paso: 'findings', deps: { clave: () => { throw new Error('lector caído'); } } });
  assert.strictEqual(evaluado.cut_aviso && /lector caído/.test(evaluado.cut_aviso), true, JSON.stringify(evaluado));
  assert.strictEqual(evaluado.cut, undefined);
  // la variable apagada sobre la máquina prendida
  fs.writeFileSync(path.join(c.home, '.claude', 'tycon.json'), JSON.stringify({ pipeline: { cut_session: 'on' } }));
  ({ j } = next(c, { TYCON_PIPELINE_CUT: 'off' }));
  assert.strictEqual(j.cut, undefined);
});

// T12 Adoptar_BorraElRegistro
// 🔴 Falla con: adoptar la ejecución cortada deja el registro, o pierde marker.cut, o cambia la herencia del plan.
test('T12 Adoptar_BorraElRegistro @story-7.57 @ac-12', (t) => {
  const c = casa(t);
  marcador(c, 'approve-plan');
  assert.strictEqual(correr(c, 'marker.js', ['cut']).status, 0);
  const r = correr(c, 'marker.js', ['adopt-session', SID], { CLAUDE_CODE_SESSION_ID: 'sess-corte-2' });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(!fs.existsSync(path.join(c.estado, 'cuts', `${SID}.json`)), 'registro borrado');
  const nuevo = leerMarcador(c, 'sess-corte-2');
  assert.strictEqual(nuevo.cut.paso, 'approve-plan');
  // la herencia del plan es la de hoy: sin plan aprobado, no hereda nada
  assert.match(r.stderr, /adopt-session: sin plan aprobado/);
});

// T14 DosSesiones_AdoptaLaPrimera
// 🔴 Falla con: dos sesiones nuevas adoptan la misma ejecución cortada y quedan dos marcadores.
test('T14 DosSesiones_AdoptaLaPrimera @story-7.57 @ac-14', (t) => {
  const c = casa(t);
  marcador(c, 'approve-plan');
  assert.strictEqual(correr(c, 'marker.js', ['cut']).status, 0);
  const a = correr(c, 'marker.js', ['adopt-session', SID], { CLAUDE_CODE_SESSION_ID: 'sess-corte-2' });
  const b = correr(c, 'marker.js', ['adopt-session', SID], { CLAUDE_CODE_SESSION_ID: 'sess-corte-3' });
  assert.strictEqual(a.status, 0, a.stderr);
  assert.strictEqual(b.status, 1);
  assert.match(b.stderr, /no existe marker/);
  assert.deepStrictEqual(fs.readdirSync(path.join(c.estado, 'active')).filter((f) => f.endsWith('.json')), ['sess-corte-2.json']);
});

// T16 Order_GuardaEnElMarcador
// 🔴 Falla con: una orden del dueño a mitad de ejecución no queda en disco, o no tiene tope.
test('T16 Order_GuardaEnElMarcador @story-7.57 @ac-16', (t) => {
  const c = casa(t);
  marcador(c, 'implement');
  let r = correr(c, 'marker.js', ['order', 'no toques el instalador']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /orden de la persona anotada en la ejecución \(1\)/, 'la confirmación dice cuántas van');
  let m = leerMarcador(c);
  assert.strictEqual(m.ownerOrders.length, 1);
  assert.strictEqual(m.ownerOrders[0].texto, 'no toques el instalador');
  assert.strictEqual(m.ownerOrders[0].paso, 'implement');
  assert.ok(m.ownerOrders[0].at);
  r = correr(c, 'marker.js', ['order', 'x'.repeat(5000)]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(leerMarcador(c).ownerOrders[1].texto.length, 4000);
  assert.match(r.stderr, /tenía 5000 caracteres y se anotaron los primeros 4000/, 'el recorte se avisa');
  m = leerMarcador(c);
  m.ownerOrders = Array.from({ length: 50 }, (_, i) => ({ texto: `o${i}`, paso: 'implement', at: ahora() }));
  fs.writeFileSync(path.join(c.estado, 'active', `${SID}.json`), JSON.stringify(m));
  r = correr(c, 'marker.js', ['order', 'la 51']);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /50/);
  assert.strictEqual(leerMarcador(c).ownerOrders.length, 50);
  r = correr(c, 'marker.js', ['order']);
  assert.strictEqual(r.status, 2);
  assert.match(r.stderr, /falta el texto/);
  fs.rmSync(path.join(c.estado, 'active', `${SID}.json`));
  r = correr(c, 'marker.js', ['order', 'algo']);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /no tiene una ejecución en curso/);
});

// T17 Pasos_ExplicanCorteYOrdenes
// 🔴 Falla con: las instrucciones del pipeline no dicen cuándo anotar una orden ni cómo es el corte.
test('T17 Pasos_ExplicanCorteYOrdenes @story-7.57 @ac-18', () => {
  const leer = (r) => fs.readFileSync(path.join(SCRIPTS, '..', r), 'utf8');
  for (const r of ['SKILL.md', 'steps/step-01-start.md']) {
    assert.match(leer(r), /marker\.js order/, `${r} nombra marker.js order`);
    assert.match(leer(r), /mismo turno/, `${r}: en el mismo turno en que llega`);
  }
  for (const r of ['steps/step-04-approve-plan.md', 'steps/step-09-findings.md']) {
    const txt = leer(r);
    assert.match(txt, /marker\.js cut/, `${r} nombra marker.js cut`);
    assert.match(txt, /pipeline\.cut_session/, `${r} nombra la clave`);
    assert.match(txt, /en vuelo/, `${r} dice cuándo no se corta`);
    assert.match(txt, /adopt-session/, `${r} dice qué hace la sesión nueva`);
  }
});

// T18 Clave_ValorMalo_DaErrorYApaga
// 🔴 Falla con: un valor fuera de off|on prende el corte, o no da el error de opción.
test('T18 Clave_ValorMalo_DaErrorYApaga @story-7.57 @ac-19', (t) => {
  const TC = require(path.join(RAIZ, 'scripts', 'lib', 'tycon-config.js'));
  // en la máquina
  const c = casa(t, { clave: 'si' });
  const cfg = TC.cargar({ home: c.home, env: {} });
  assert.ok(cfg.errores.some((e) => e.clave === 'pipeline.cut_session' && /off, on/.test(e.motivo)), JSON.stringify(cfg.errores));
  assert.strictEqual(SC.claveDeCorte({ home: c.home, env: {} }).value, 'off');
  // en el perfil
  const c2 = casa(t, { clave: null });
  const arnes = path.join(c2.home, 'arnes');
  fs.mkdirSync(arnes);
  fs.writeFileSync(path.join(arnes, 'team-profile.json'), JSON.stringify({ pipeline: { cut_session: 'si' } }));
  const cfg2 = TC.cargar({ home: c2.home, env: {}, arnes });
  assert.ok(cfg2.errores.some((e) => e.clave === 'pipeline.cut_session'), JSON.stringify(cfg2.errores));
  assert.strictEqual(SC.claveDeCorte({ home: c2.home, env: {}, arnes }).value, 'off');
  // la variable gana al perfil apagado
  fs.writeFileSync(path.join(arnes, 'team-profile.json'), JSON.stringify({ pipeline: { cut_session: 'off' } }));
  assert.strictEqual(SC.claveDeCorte({ home: c2.home, env: { TYCON_PIPELINE_CUT: 'on' }, arnes }).value, 'on');
  // sin valor: off de fábrica
  fs.rmSync(path.join(arnes, 'team-profile.json'));
  const sin = SC.claveDeCorte({ home: c2.home, env: {}, arnes });
  assert.deepStrictEqual([sin.value, sin.origin], ['off', 'sin-valor']);
});

// T19 Sitio_SeccionDelPipeline
// 🔴 Falla con: la Configuración del sitio no muestra la clave, o deja proponerla con un perfil que pide un arnés viejo.
test('T19 Sitio_SeccionDelPipeline @story-7.57 @ac-20', () => {
  const ORG = require(path.join(RAIZ, 'scripts', 'lib', 'org-config.js'));
  const TX = require(path.join(RAIZ, 'scripts', 'site', 'texts.js'));
  const sec = ORG.SECCIONES.find((s) => s.id === 'pipeline');
  assert.ok(sec, 'hay una sección del pipeline');
  assert.deepStrictEqual(sec.claves, ['pipeline']);
  assert.ok(sec.rutas.includes('pipeline.cut_session'));
  assert.strictEqual(sec.archivo, 'team-profile.json');
  const textos = TX.TEXTOS || TX.TEXTS || TX;
  for (const k of ['org.capaSinPipeline', 'pantalla.pipelineTitulo', 'pantalla.pipelineDescripcion']) {
    assert.ok(textos[k] && textos[k].es && textos[k].en, `${k} en es y en`);
  }
  assert.match(textos['pantalla.pipelineDescripcion'].es, /off/);
  // con un perfil que pide un arnés anterior, la propuesta se frena con su motivo
  assert.deepStrictEqual(ORG.clavesQuePidenVersion({ actual: {}, doc: { pipeline: { cut_session: 'on' } } }), [['pipeline', ORG.PIPELINE_SINCE]]);
  const capa = (v) => JSON.stringify({ requires: { harness: `>= ${v}` } });
  const doc = { pipeline: { cut_session: 'on' } };
  const bajo = ORG.teamProfileGateProblem({ layerText: capa('2026.10.20.3'), versionImagen: '2026.10.15.48', doc });
  assert.ok(typeof bajo === 'string' && /pipeline\.cut_session|cut_session/.test(bajo) && bajo.includes(ORG.PIPELINE_SINCE), String(bajo));
  assert.strictEqual(ORG.teamProfileGateProblem({ layerText: capa(ORG.PIPELINE_SINCE), versionImagen: '2026.10.15.48', doc }), null);
});

// T20 Guias_NombranLaClave
// 🔴 Falla con: las guías no explican la clave ni su valor de fábrica.
test('T20 Guias_NombranLaClave @story-7.57 @ac-21', () => {
  for (const g of ['guides/organization-site.md', 'guides/organization-site.en.md', 'guides/harness-cost-tiering.md']) {
    const txt = fs.readFileSync(path.join(RAIZ, g), 'utf8');
    assert.match(txt, /pipeline\.cut_session/, `${g} nombra la clave`);
    assert.match(txt, /`off`/, `${g} dice su valor de fábrica`);
  }
});

// T24 GanchoNuevo_ConSusRegistros
// 🔴 Falla con: el gancho nuevo no está en alguna de las listas que acompañan a todo gancho.
test('T24 GanchoNuevo_ConSusRegistros @story-7.57 @ac-25', () => {
  const json = (r) => JSON.parse(fs.readFileSync(path.join(RAIZ, r), 'utf8'));
  const lista = json('scripts/setup/hooks-list.json');
  const todos = JSON.stringify(lista);
  assert.match(todos, /"event":"SessionStart","matcher":"startup\|resume\|clear","spec":"@tcg:pipeline-cut-notice\.js"/);
  assert.match(JSON.stringify(json('scripts/setup/install-effects.json')), /SessionStart:@tcg:pipeline-cut-notice\.js/);
  assert.match(JSON.stringify(json('scripts/tests/fixtures/harness-managed-pieces.json')), /SessionStart:@tcg:pipeline-cut-notice\.js/);
  assert.ok(fs.existsSync(path.join(RAIZ, 'scripts', 'controls-bench', 'cases', 'hooks', 'pipeline-cut-notice.json')), 'el caso del banco');
  assert.match(fs.readFileSync(path.join(RAIZ, 'adapters', 'codex', 'hooks.json'), 'utf8'), /pipeline-cut-notice/);
  assert.match(fs.readFileSync(path.join(RAIZ, 'INSTALL.md'), 'utf8'), /pipeline-cut-notice/);
  // la copia del lector del freno de producción acepta la sección
  assert.match(fs.readFileSync(path.join(RAIZ, 'scripts', 'production', 'guard-libs', 'lib', 'tycon-config.js'), 'utf8'), /pipeline: Object\.freeze\(\{ cut_session: 'aceptada'[,} ]/);
  // lo que el marcador carga nuevo es sensible
  const { esSensible } = require(path.join(SCRIPTS, 'lib', 'save-ok.js'));
  assert.ok(esSensible('skills/tycon-pipeline/scripts/lib/session-cut.js'));
});

// El paso del corte es el de `next`: con el pase adversarial pendiente (que no va en la lista de pendientes) no corta.
// 🔴 Falla con: `cut` mira `stepsPending`, cae en «Hallazgos» y corta con el pase sin hacer (criterio 6).
test('Cut_PasePendiente_NoCortaEnHallazgos @story-7.57 @ac-6', (t) => {
  const c = casa(t);
  const HECHOS = ['start', 'validate-story', 'plan', 'approve-plan', 'implement', 'run-tests', 'reviewers'];
  marcador(c, 'findings', { stepsCompleted: HECHOS, stepsPending: ['findings', 'prepare-commit'] });
  const { j } = next(c);
  assert.strictEqual(j.next_step, 'adversarial-pass');
  const r = correr(c, 'marker.js', ['cut']);
  assert.strictEqual(r.status, 1, r.stdout);
  assert.match(r.stderr, /«adversarial-pass» no es un punto de control/);
  assert.ok(!fs.existsSync(path.join(c.estado, 'cuts', `${SID}.json`)), 'sin registro');
});

// El registro guarda la carpeta de la sesión, no la del código: la corrida arrancada con --repo en otra carpeta.
// 🔴 Falla con: el registro trae `repoPath` y, tras /clear en la carpeta de la sesión, el aviso no salta.
test('Cut_RepoEnOtraCarpeta_GuardaLaDeLaSesion @story-7.57 @ac-5', (t) => {
  const c = casa(t);
  const otro = path.join(c.home, 'otro-repo');
  fs.mkdirSync(otro, { recursive: true });
  marcador(c, 'approve-plan', { repoPath: otro });
  const r = correr(c, 'marker.js', ['cut']);
  assert.strictEqual(r.status, 0, r.stderr);
  const reg = JSON.parse(fs.readFileSync(path.join(c.estado, 'cuts', `${SID}.json`), 'utf8'));
  assert.strictEqual(fs.realpathSync(reg.cwd), fs.realpathSync(c.repo));
  assert.notStrictEqual(fs.realpathSync(reg.cwd), fs.realpathSync(otro));
});

// En Codex no hay aviso de arranque: `next` no ofrece el corte y `cut` no corta (decisión 6).
// 🔴 Falla con: una sesión de Codex recibe la oferta de cortar y queda sin quien retome.
test('Codex_NoOfreceCorte @story-7.57 @ac-1', (t) => {
  const c = casa(t);
  const m = marcador(c, 'approve-plan');
  const codex = { CODEX_SESSION_ID: SID, CLAUDE_CODE_SESSION_ID: '' };
  assert.deepStrictEqual(SC.evaluar({ home: c.home, env: { ...c.env, ...codex }, sesion: SID, marker: m, paso: 'approve-plan', estado: c.estado }), {});
  const r = SC.puedeCortar({ clave: { value: 'on' }, codex: true, paso: 'approve-plan' });
  assert.strictEqual(r.ok, false);
  assert.match(r.motivo, /Codex/);
});

// Adoptar una corrida cortada en «Hallazgos» con el plan aprobado: con el plan igual, la aprobación sigue; con el plan
// cambiado, «Aprobar el plan» vuelve a pendiente (la herencia de hoy, criterio 12).
// 🔴 Falla con: el corte cambia lo que hereda la sesión nueva del plan aprobado.
test('Adoptar_ConPlanAprobado_IgualYCambiado @story-7.57 @ac-12', (t) => {
  const crypto = require('crypto');
  const armarCorte = (texto, maqueta = '<html>la aprobada</html>') => {
    const c = casa(t);
    const plan = 'el plan de la historia de prueba\n';
    const de = (x) => crypto.createHash('sha256').update(x).digest('hex');
    const file = path.join(c.repo, 'maqueta.html');
    fs.writeFileSync(file, maqueta);
    const m = marcador(c, 'findings', { planApproval: { planSha: de(plan), at: ahora() }, mockupApproval: { file, sha256: de('<html>la aprobada</html>'), mode: 'user', at: ahora() } });
    fs.writeFileSync(path.join(m.runDir, 'step-02-bmad-plan.md'), plan);
    revisores(c, ['tycon-plugin-security-basics']);
    informe(c, m, 'tycon-plugin-security-basics');
    assert.strictEqual(correr(c, 'marker.js', ['cut']).status, 0);
    if (texto) fs.writeFileSync(path.join(m.runDir, 'step-02-bmad-plan.md'), texto);
    const r = correr(c, 'marker.js', ['adopt-session', SID], { CLAUDE_CODE_SESSION_ID: 'sess-corte-2' });
    assert.strictEqual(r.status, 0, r.stderr);
    return { c, r, nuevo: leerMarcador(c, 'sess-corte-2') };
  };
  const igual = armarCorte(null);
  assert.match(igual.r.stderr, /el plan es el que se aprobó: la aprobación sigue/);
  assert.ok(igual.nuevo.planApproval, 'la aprobación sigue');
  const cambiado = armarCorte('otro plan\n');
  assert.match(cambiado.r.stderr, /el plan cambió desde que se aprobó/);
  assert.strictEqual(cambiado.nuevo.planApproval, undefined);
  assert.ok(cambiado.nuevo.stepsPending.includes('approve-plan'), JSON.stringify(cambiado.nuevo.stepsPending));
  // sólo la maqueta cambiada: la aprobación del plan pasa, y `next` en la sesión nueva pide aprobar la maqueta
  const otra = armarCorte(null, '<html>otra</html>');
  assert.match(otra.r.stderr, /el plan es el que se aprobó: la aprobación sigue/);
  assert.ok(otra.nuevo.planApproval);
  const { j } = next(otra.c, { CLAUDE_CODE_SESSION_ID: 'sess-corte-2' });
  assert.strictEqual(j.next_step, 'approve-plan');
  assert.match(j.note, /La maqueta cambió desde que se aprobó/);
});

// La sesión que adoptó el corte no lo vuelve a ofrecer en el mismo punto.
// 🔴 Falla con: la sesión nueva hereda `marker.cut` y `next` le ofrece cortar otra vez, en bucle.
test('Adoptada_NoVuelveACortarEnElMismoPunto @story-7.57 @ac-12', (t) => {
  const c = casa(t);
  marcador(c, 'approve-plan');
  assert.strictEqual(correr(c, 'marker.js', ['cut']).status, 0);
  const NUEVA = 'sess-corte-2';
  assert.strictEqual(correr(c, 'marker.js', ['adopt-session', SID], { CLAUDE_CODE_SESSION_ID: NUEVA }).status, 0);
  const { j } = next(c, { CLAUDE_CODE_SESSION_ID: NUEVA });
  assert.strictEqual(j.next_step, 'approve-plan');
  assert.ok(j.cut && j.cut.ok === false, JSON.stringify(j.cut));
  assert.match(j.cut.motivo, /ya es la que retomó/);
});
