'use strict';
/**
 * delegated-approval-person.test.js — el plan de una historia delicada lo aprueba una persona, y el click o el
 * «aprobado» del dueño a ESTE pedido gana a la firma de trámite.
 *
 * Dos reglas: el plan delicado no sale por la delegación, ni como trámite, ni por «hecho y avisado», aunque el perfil
 * liste `plan-approval:delicada` (lib/plan-review.js `antesDeAprobar`); y si la persona aprobó este pedido, la firma es
 * suya y queda con su vía, también donde el perfil la volvería trámite (scripts/lib/owner-window.js `decidir`). La
 * aprobación de otro pedido no gana nada. El laboratorio, con un perfil que lista la forma: lib/approval-lab.js.
 *
 * La excepción es de la organización: con `plan_review.delicate_approval: review` en la configuración de este arnés, el
 * plan delicado lo aprueba su revisión, y sólo si dio «aprobado». Una variable delante del comando no la prende.
 */
const { laboratorio, aprobadoPorTramite, salida, DEL_CASO, POR_LA_REVISION, PLAN, COORD, DESTINO, PR } = require('./lib/approval-lab.js');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const DEFECTO = { modo: 'plan', medido: true, hallazgos_sin_veredicto: 0, a_verificar_aparte: 0, lentes_sin_medir: [],
  confirmed: [{ lens: 'suposicion-falsa', severity: 'bug', adjusted_severity: 'bug', file: 'plan', line: 1, summary: 'el plan supone una columna que no está' }] };
const lugar = (repo) => ({ platform: 'github', org: 'acme', repo });
const organizacion = (delicateApproval, mas = {}) => JSON.stringify({ version: 1, public: lugar('h'), profile: lugar('p'), operations: lugar('o'),
  plan_review: { delicate_approval: delicateApproval, ...mas } });
/** `fn` con las variables `vars` puestas, y después como estaban. */
const conVariables = (vars, fn) => {
  const antes = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  Object.assign(process.env, vars);
  try { return fn(); } finally { for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
};
/** La raíz de la copia del arnés del laboratorio: sale de la ruta de marker.js en sus comandos. */
const raizDe = (lab) => path.resolve(path.dirname(lab.comando([]).split(' ')[1]), '..', '..', '..');

test('PlanDelicado_PerfilQueLoVuelveTramite_NoSeApruebaSinPersona', (t) => {
  const lab = laboratorio(t, { delicada: true });
  // el comando del caso y el mismo con la cita de la maqueta: ninguno aprueba sin persona
  for (const args of [DEL_CASO, POR_LA_REVISION]) {
    const x = lab.pedir(args);
    assert.ok(!(x.freno.decision === 'allow' && x.freno.via === 'automatica'), `no sale como firma de trámite: ${salida(x)}`);
    if (x.r) assert.notStrictEqual(x.r.status, 0, salida(x));
    if (args === POR_LA_REVISION) assert.match(salida(x), /plan delicado \(nivel 2\)/, salida(x));
    const m = lab.leer();
    assert.strictEqual(m.planApproval, undefined, `el plan delicado no quedó aprobado: ${salida(x)}`);
    assert.strictEqual(m.mockupApproval, undefined, 'la maqueta no quedó aprobada');
    assert.strictEqual(lab.aprobaciones(), '', 'nada en el registro de aprobaciones');
  }
  // con el «aprobado» del dueño a este pedido, sí: queda a su nombre
  const conPersona = ['complete-step', 'approve-plan', '--approved', 'aprobado por el dueño', '--mockup-approved', 'el dueño vio la maqueta', '--for-session', DESTINO];
  lab.aprobado(`${lab.pregunta(conPersona)}\n\n${PLAN}`);
  const x = lab.pedir(conPersona);
  assert.deepStrictEqual([x.freno.decision, x.freno.via], ['allow', 'mensaje'], salida(x));
  assert.strictEqual(x.r.status, 0, salida(x));
  const pa = lab.leer().planApproval;
  assert.deepStrictEqual([pa.mode, pa.via], ['user', 'mensaje'], JSON.stringify(pa));
});

test('PlanDelicado_ElPerfilQueLoDelega_NoLoApruebaSinPersona', (t) => {
  const lab = laboratorio(t, { delicada: true });
  const marker = lab.leer();
  // la coordinadora para otra sesión, y la propia sesión: con la revisión aprobada y el perfil que lista la forma
  for (const firmante of [COORD, DESTINO]) {
    const a = PR.antesDeAprobar({ estado: lab.estado, firmante, destino: DESTINO, marker, home: lab.home });
    assert.strictEqual(a.codigo, 2, `${firmante}: ${JSON.stringify(a)}`);
    assert.match(a.motivo, /plan delicado \(nivel 2\)/, firmante);
  }
});

test('PlanDelicado_LaOrganizacionLoDejaASuRevision_SeApruebaYElCierreNoLoDevuelve', (t) => {
  const lab = laboratorio(t, { delicada: true });
  const archivo = path.join(raizDe(lab), 'team-repos.json');
  t.after(() => fs.rmSync(archivo, { force: true }));
  // en `person`, como sin la clave
  fs.writeFileSync(archivo, organizacion('person'));
  assert.strictEqual(PR.antesDeAprobar({ estado: lab.estado, firmante: COORD, destino: DESTINO, marker: lab.leer(), home: lab.home }).codigo, 2);
  fs.writeFileSync(archivo, organizacion('review'));
  const x = lab.pedir(POR_LA_REVISION);
  assert.strictEqual(x.freno.decision, 'allow', salida(x));
  assert.strictEqual(x.r.status, 0, salida(x));
  const pa = lab.leer().planApproval;
  assert.deepStrictEqual([pa.mode, pa.delicada], ['revision', true], JSON.stringify(pa));
  // el cierre: un plan que era de rutina y cuyo cambio sale delicado no vuelve a una persona; sin la clave, no guarda
  const markerPath = path.join(lab.estado, 'active', `${DESTINO}.json`);
  const m = lab.leer();
  delete m.planApproval.delicada;
  fs.writeFileSync(markerPath, JSON.stringify(m));
  const cierre = () => require(path.join(raizDe(lab), 'skills', 'tycon-pipeline', 'scripts', 'lib', 'batch-scope.js')).frenoDelCierre({ markerPath, estado: lab.estado, sid: DESTINO });
  assert.strictEqual(cierre(), null);
  fs.writeFileSync(archivo, organizacion('person'));
  assert.match((cierre() || {}).texto || '', /cierre/, 'sin la clave, el cierre mide y frena como siempre');
  // con un modo de trabajo elegido, la clave no hace nada: el cierre también mide y frena
  fs.writeFileSync(archivo, organizacion('review'));
  fs.writeFileSync(markerPath, JSON.stringify({ ...m, workMode: { id: 'propio', nombre: 'Propio', pasos: ['start', 'plan', 'plan-review', 'approve-plan', 'implement', 'prepare-commit'], checks: {} } }));
  assert.match((cierre() || {}).texto || '', /cierre/, 'con modo, la clave sacó el freno del cierre');
});

test('PlanDelicado_ASuRevision_ElRechazoNoAprueba_NiUnaVariableLaPrende', (t) => {
  const lab = laboratorio(t, { delicada: true });
  const archivo = path.join(raizDe(lab), 'team-repos.json');
  t.after(() => fs.rmSync(archivo, { force: true }));
  const aprobar = () => PR.antesDeAprobar({ estado: lab.estado, firmante: DESTINO, destino: DESTINO, marker: lab.leer(), home: lab.home });
  const laDeja = () => PR.delicadaPorSuRevision(lab.leer());
  // la variable que dice dónde está el arnés, apuntando a una carpeta con la clave prendida y todo bien escrito. Lleva el
  // instalador porque sin él el arnés ignora la variable, y la prueba no miraría nada
  const ajena = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'arnes-ajeno-')));
  t.after(() => fs.rmSync(ajena, { recursive: true, force: true }));
  fs.mkdirSync(path.join(ajena, 'scripts'));
  fs.writeFileSync(path.join(ajena, 'scripts', 'install-tycon-hooks.sh'), '');
  fs.writeFileSync(path.join(ajena, 'team-repos.json'), organizacion('review'));
  const conOtroArnes = () => conVariables({ TYCON_GUIDES_DIR: ajena }, laDeja);
  assert.strictEqual(conVariables({ TYCON_GUIDES_DIR: ajena }, () => PR.configDeLaOrganizacion().values.plan_review.delicate_approval), 'review', 'el arnés toma la carpeta de la variable');
  assert.strictEqual(conOtroArnes(), false, 'una variable delante del comando prendió la clave');
  // con la clave en este arnés y otra de la misma sección mal escrita, no: y la variable no lo tapa
  for (const mal of [{ routine_approval: 'persona' }, { owner_away_minutes: 'veinte' }, { routine_aproval: 'person' }]) {
    fs.writeFileSync(archivo, organizacion('review', mal));
    assert.strictEqual(laDeja(), false, JSON.stringify(mal));
    assert.strictEqual(conOtroArnes(), false, `la variable tapó ${JSON.stringify(mal)}`);
    assert.match(aprobar().motivo, /plan_review\.delicate_approval no se usó: plan_review\./, 'el motivo dice qué está mal escrito');
  }
  // la organización, o la máquina, que piden siempre una persona mandan sobre la clave
  fs.writeFileSync(archivo, organizacion('review', { routine_approval: 'person' }));
  assert.strictEqual(laDeja(), false);
  assert.strictEqual(conOtroArnes(), false);
  fs.writeFileSync(archivo, organizacion('review'));
  assert.strictEqual(conVariables({ TYCON_PLAN_ROUTINE_APPROVAL: 'person' }, laDeja), false);
  // con la clave en este arnés y la revisión en rechazo, no se aprueba
  assert.strictEqual(laDeja(), true);
  const p = PR.preparar({ lanza: DESTINO, destino: DESTINO, estado: lab.estado, home: lab.home });
  assert.strictEqual(p.codigo, 0, p.motivo);
  assert.strictEqual(p.informativa, false, 'la revisión de la propia sesión puede aprobar');
  PR.anotar({ lanza: DESTINO, destino: DESTINO, estado: lab.estado, resultado: { pedido: p.args.pedido, ...DEFECTO }, modelo: 'opus', proveedor: 'anthropic' });
  assert.strictEqual(aprobar().codigo, 2);
  assert.match(aprobar().motivo, /rechazado/);
  assert.ok(PR.revisionEnContra({ estado: lab.estado, destino: DESTINO, marker: lab.leer() }), 'el rechazo de una delicada sigue frenando por cualquier vía');
});

test('PlanDelicado_LaRevisionDiceQuienAprueba', (t) => {
  const lab = laboratorio(t, { delicada: true });
  const archivo = path.join(raizDe(lab), 'team-repos.json');
  t.after(() => fs.rmSync(archivo, { force: true }));
  const pedirLaRevision = () => {
    const r = lab.marker(DESTINO, ['plan-review']);
    assert.strictEqual(r.status, 0, r.stderr);
    return { informativa: JSON.parse(r.stdout).informativa, texto: r.stderr };
  };
  // de fábrica, el dev: el texto no nombra la clave
  let x = pedirLaRevision();
  assert.strictEqual(x.informativa, true, x.texto);
  assert.match(x.texto, /delicada \(.*el plan lo aprueba el dev/s);
  assert.doesNotMatch(x.texto, /delicate_approval/);
  // con la clave, esta revisión: y no manda a esperar a nadie
  fs.writeFileSync(archivo, organizacion('review'));
  x = pedirLaRevision();
  assert.strictEqual(x.informativa, false, x.texto);
  assert.match(x.texto, /lo aprueba esta revisión si da «aprobado»: .*plan_review\.delicate_approval: review/);
  assert.doesNotMatch(x.texto, /lo aprueba el dev|lo firma una persona/);
});

test('AprobadoDelDueno_GanaALaFirmaDeTramite', (t) => {
  const lab = laboratorio(t);
  aprobadoPorTramite(lab);
  const maqueta = (cita) => ['approve-mockup', '--approved', cita, '--for-session', DESTINO];
  // un «aprobado» a otro pedido (el sello de su pregunta es de otro comando) no gana nada: sale como trámite
  lab.aprobado(lab.pregunta(maqueta('persona: otra cita')));
  let x = lab.pedir(maqueta('persona: el dueño aprobó la maqueta'));
  assert.deepStrictEqual([x.freno.decision, x.freno.via], ['allow', 'automatica'], salida(x));
  // el de este pedido gana a la firma de trámite, y la maqueta queda con la vía de la persona
  lab.aprobado(lab.pregunta(maqueta('persona: de nuevo, con su aprobado')));
  x = lab.pedir(maqueta('persona: de nuevo, con su aprobado'));
  assert.deepStrictEqual([x.freno.decision, x.freno.via], ['allow', 'mensaje'], salida(x));
  assert.strictEqual(x.r.status, 0, salida(x));
  assert.strictEqual(lab.leer().mockupApproval.via, 'mensaje', JSON.stringify(lab.leer().mockupApproval));
});
