'use strict';
// owner-away-between-machines.test.js — la ausencia del dueño entre máquinas (T-445 C y T-453 Paso 3).
//
// Lo que no se puede perder:
//   · con el dueño ausente, owner-next no arma el cuadro y manda a avisar una sola línea: en qué coordinadora espera el
//     cuadro y qué se decide; nunca un comando ni la pregunta del cuadro;
//   · la ausencia medida por el silencio evita el cuadro igual que la marca;
//   · un encargo que declara la ausencia no vale: `coordination.js open` avisa y manda a medirla.
// Nada acá toca la casa real: son funciones puras de coordination.js.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

const C = require(path.join(__dirname, '..', 'tools', 'coordination.js'));

// ── T-453 Paso 3: entre máquinas, la firma no viaja; viaja una línea de aviso ──
// 🔴 Falla con: con el dueño ausente, owner-next mandaba a avisar con la pregunta entera del cuadro, y lo único que la
// otra máquina podía reenviar era esa pregunta o un comando. Ahora la línea dice dónde espera el cuadro y qué se decide.
const FILA_AUSENTE = { tipo: 'firma', id: 'firma-ab12', firma: 'plan-approval', destino: 'ses-a', nombre: 'Alma', pregunta: '¿Aprobás el plan de la historia 8.12? (sello 1f2e3d)', rotulo: 'Firma 1/1', opciones: ['Sí, aprobar', 'No'], aviso: 'node marker.js complete-step approve-plan --approved --for-session ses-a', problemas: [], faltaRepetir: [], saltados: [] };

test('T-453P3a OwnerNext_DuenoAusente_UnaLineaSinComandoNiPregunta @t-453', () => {
  const aus = { away: true, reason: 'lleva 25 minutos sin escribir en esta máquina', maquina: 'MacBook', remoto: true };
  const linea = C.awayNoticeLine(FILA_AUSENTE, aus);
  assert.strictEqual(linea, 'Tenés un cuadro esperando en la coordinadora de MacBook: aprobar el plan de una story, para Alma. Contestalo en esa máquina o por control remoto.');
  assert.doesNotMatch(linea, /--terminal|marker\.js|harness\.js|run-base-controls|\.command|¿|sello/);
  const txt = C.ownerNextText(FILA_AUSENTE, 's-coord', null, aus);
  assert.doesNotMatch(txt, /AskUserQuestion/);
  assert.match(txt, /El dueño está ausente \(lleva 25 minutos sin escribir en esta máquina\)/);
  assert.ok(txt.includes(linea), txt);
  assert.match(txt, /sin cambiarle una letra/);
  // la pregunta del cuadro no sale de la máquina
  assert.ok(!txt.includes(FILA_AUSENTE.pregunta), txt);
  // sin control remoto en la coordinadora, la línea lo dice: el dueño lo contesta sólo sentado en esa máquina
  assert.match(C.awayNoticeLine(FILA_AUSENTE, { ...aus, remoto: false }), /Contestalo en esa máquina: su coordinadora no tiene el control remoto encendido\.$/);
  // un permiso, y una firma que el catálogo no conoce
  assert.match(C.awayNoticeLine({ tipo: 'permiso', nombre: 'Bruno' }, aus), /coordinadora de MacBook: un permiso que pidió Bruno\./);
  assert.match(C.awayNoticeLine({ ...FILA_AUSENTE, firma: 'no-existe' }, aus), /: una firma que pidió Alma\./);
  // una comilla en el nombre de la sesión no rompe el comando del aviso
  const raro = C.ownerNextText({ ...FILA_AUSENTE, nombre: "O'Neil $(x)" }, 's-coord', null, aus);
  assert.match(raro, /-- 'Tenés un cuadro .*O'\\''Neil \$\(x\)/);
});

test('T-453P3b OwnerNext_AusenciaMedida_SinMarcaTambien @t-453 @t-445 — la ausencia por silencio también evita el cuadro; la vieja forma con la marca sigue andando', () => {
  const porMarca = C.ownerNextText(FILA_AUSENTE, 's-coord', null, { setAt: '2026-11-27T23:00:00Z' });
  assert.match(porMarca, /El dueño está ausente \(marca de ausente desde 2026-11-27T23:00:00Z\)/);
  assert.doesNotMatch(porMarca, /AskUserQuestion/);
  // presente: el cuadro va
  assert.match(C.ownerNextText(FILA_AUSENTE, 's-coord', null, { away: false, reason: 'escribió hace 2 minutos' }), /AskUserQuestion/);
});

// 🔴 Falla con: un encargo con «el dueño está ausente, sin cuadros» no vencía ni se levantaba, y la sesión lo obedecía
// con el dueño de vuelta (T-445).
test('T-445C5 Open_EncargoQueDeclaraAusencia_Avisa @t-445', () => {
  for (const encargo of ['Seguí con la 8.12. El dueño está ausente: sin cuadros.', 'no abras cuadros, el dueño no está', 'Dueño ausente hasta mañana.']) {
    const a = C.awayClaimNotice(encargo);
    assert.ok(a, encargo);
    assert.match(a, /no vale/);
    assert.match(a, /owner-away\.js" status/);
  }
  assert.strictEqual(C.awayClaimNotice('Implementá la historia 8.12 y avisame al terminar.'), null);
});
