'use strict';
/**
 * story-checks-real-service.test.js — VAL-W21: las pruebas de la historia simulan un servicio de afuera y ninguna va
 * contra el real (lib/story-checks.js → `pipeline.js validators`, campo `servicio_real`).
 *
 * POR QUÉ. Del reporte de fricción de un dev (punto 9): una historia con todas sus pruebas contra un proveedor simulado
 * pasó la validación sin que nadie preguntara si hacía falta una contra el servicio real (o su sandbox). Es un aviso,
 * no un freno: lo decide la persona. Llega al validar, antes de programar: mech-check corre recién con los revisores,
 * y el validador no recibe su salida.
 *
 * QUÉ MIDE. T1: avisa con un proveedor simulado y ninguna prueba contra el real (en castellano y en inglés). T2: no
 * avisa con una prueba contra el sandbox, con la nota `sin-servicio-real:`, con un simulado interno (un módulo propio),
 * ni sin tabla de pruebas. T3: el aviso sale en `pipeline.js validators` (servicio_real) y no en mech-check.
 *
 * Correr:   node --test skills/tycon-pipeline/scripts/tests/story-checks-real-service.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const sc = require(path.join(__dirname, '..', 'lib', 'story-checks.js'));
const PIPE = require(path.join(__dirname, '..', 'lib', 'pipeline-reviewers.js'));

function texto(pruebas, { extra = '' } = {}) {
  return [
    '---', 'story: "9.21"', 'status: ready-for-dev', 'files_to_modify:', '  - src/cobros.js', '---', '',
    '# Story 9.21 — Cobrar con tarjeta', '', '## Acceptance Criteria', '', '1. Se cobra con tarjeta.', '',
    ...(pruebas ? ['### Tests', '', '| ID | Test | AC |', '|---|---|---|', ...pruebas.map((p, i) => `| T${i + 1} | ${p} | 1 |`), ''] : []),
    extra, '',
  ].join('\n');
}
const aviso = (pruebas, opts) => sc.pruebasSinServicioReal(texto(pruebas, opts));

function enUnRepo(pruebas) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'val-w21-'));
  const story = path.join(repo, 'story.md');
  fs.writeFileSync(story, texto(pruebas));
  return { repo, story };
}

test('T1 avisa con un proveedor simulado y ninguna prueba contra el real', () => {
  // 🔴 mutación: no mirar las pruebas (una historia con todo simulado pasaba sin la pregunta)
  const es = aviso(['Cobro_ConMockDelProveedorDePagos_DevuelveAprobado', 'Cobro_ConPasarelaSimulada_Rechazada']);
  assert.ok(es, 'avisa');
  assert.match(es, /servicio real o su sandbox/);
  assert.match(es, /sin-servicio-real:/);
  assert.ok(aviso(['Charge_WithFakeThirdPartyGateway_Approved', 'Charge_StubbedExternalVendor_Declined']), 'también en inglés');
});

test('T2 no avisa con una prueba contra el real, con la nota, con un simulado interno ni sin tabla', () => {
  assert.equal(aviso(['Cobro_ConMockDelProveedor_Aprobado', 'Cobro_ContraElSandboxDelProveedor_Aprobado']), null, 'una contra el sandbox');
  assert.equal(aviso(['Charge_WithFakeExternalVendor_Approved', 'Charge_AgainstVendorTestKeys_Approved']), null, 'con claves de prueba');
  assert.equal(aviso(['Cobro_ConMockDelProveedor_Aprobado'], { extra: 'sin-servicio-real: el proveedor no tiene sandbox; se prueba a mano en la salida' }), null, 'con la nota');
  assert.equal(aviso(['Cobro_ConMockDelRepositorio_Guarda', 'Cobro_StubDelReloj_Vence']), null, 'un simulado de un módulo propio');
  assert.equal(aviso(null), null, 'sin tabla');
  // «el mock del servicio real» no es una prueba contra el real
  assert.ok(aviso(['Cobro_MockDelProveedorReal_Aprobado']));
});

test('T4 «real» cuenta sólo si nombra el servicio de afuera, y lo de negocio no salta (revisión)', () => {
  // 🔴 «tiempo real», «datos reales» o «backend real» apagaban el aviso: no son una prueba contra el servicio de afuera
  assert.ok(aviso(['Cobro_ConMockDelProveedor_Aprobado', 'Tablero_SeActualizaEnTiempoReal']), 'tiempo real');
  assert.ok(aviso(['Cobro_ConMockDelProveedor_Aprobado', 'Importa_ConDatosReales_Guarda']), 'datos reales');
  assert.ok(aviso(['Cobro_ConMockDelProveedor_Aprobado', 'Charge_AgainstLiveBackend_Ok']), 'live sin el servicio de afuera');
  assert.equal(aviso(['Cobro_ConMockDelProveedor_Aprobado', 'Cobro_ContraElProveedorReal_Aprobado']), null, 'el proveedor real');
  assert.equal(aviso(['Charge_WithFakeVendor_Ok', 'Charge_AgainstVendorStaging_Ok']), null, 'staging del vendor');
  // 🔴 un error de red o un identificador no son un servicio de afuera
  assert.equal(aviso(['PostCalls_MockApiFails_Returns502BadGateway']), null, '502 Bad Gateway');
  assert.equal(aviso(['Cliente_StubConExternalId_Guarda']), null, 'ExternalId');
  // la ruta de un archivo no cuenta: sólo las palabras de la prueba
  assert.equal(aviso(['Cobro_ConMockDelRepositorio_Guarda `src/webhooks/cobros.js`']), null, 'ruta con webhooks');
  // «provider» suelto es casi siempre plomería propia (FakeTimeProvider, IServiceProvider): no cuenta; y «tercero» es
  // también un ordinal: sólo «terceros»
  assert.equal(aviso(['Reglas_ConFakeTimeProvider_Vencen', 'Host_ServiceProviderMock_Arranca']), null, 'provider');
  assert.equal(aviso(['Paso_ElTerceroConMock_Avanza']), null, 'el tercero');
  // una sigla pegada a la palabra se parte
  assert.ok(aviso(['Charge_APIMockOfThirdParty_Ok']), 'APIMock');
  // la nota sin motivo no apaga el aviso
  assert.ok(aviso(['Cobro_ConMockDelProveedor_Aprobado'], { extra: 'sin-servicio-real:' }), 'nota vacía');
});

test('T5 la frase del aviso apaga el aviso, y las barras no borran palabras (segunda revisión)', () => {
  // 🔴 «contra el servicio real», la frase que pide el aviso, y «homologación» son una prueba contra el real
  assert.equal(aviso(['Cobro_ConMockDelProveedor_Aprobado', 'Cobro contra el servicio real, en la salida']), null, 'servicio real');
  assert.equal(aviso(['Cobro_ConMockDelProveedor_Aprobado', 'Cobro_EnHomologacion_Aprobado']), null, 'homologación');
  // 🔴 «mock/stub» o «sandbox/staging» no son rutas: no se borran
  assert.ok(aviso(['Cobro con mock/stub del proveedor']), 'mock/stub');
  assert.equal(aviso(['Cobro_ConMockDelProveedor_Aprobado', 'Cobro contra sandbox/staging del proveedor']), null, 'sandbox/staging');
  assert.ok(aviso(['Cobro_ConMockDelProveedor_Aprobado `src/cobros/real.js`']), 'una ruta sí se borra');
  // «provider» con lo que provee adelante es de afuera; «external identity provider» también
  assert.ok(aviso(['Charge_WithMockPaymentProvider_Ok']), 'payment provider');
  assert.ok(aviso(['Login_StubExternalIdentityProvider_Ok']), 'external identity');
  // la nota vacía no toma el renglón de abajo
  assert.ok(aviso(['Cobro_ConMockDelProveedor_Aprobado'], { extra: 'sin-servicio-real:\nOtra cosa' }), 'nota vacía con renglón abajo');
});

test('T6 las bajas de la tercera revisión', () => {
  // el AuthProvider de una interfaz es propio, no un servicio de afuera
  assert.equal(aviso(['Login_ConMockAuthProvider_Muestra']), null, 'auth provider');
  // una dirección web conserva su dominio: el sandbox de la dirección cuenta como real
  assert.equal(aviso(['Cobro_ConMockDelProveedor_Aprobado', 'Cobro contra https://sandbox.example.com/v1 del proveedor']), null, 'dirección del sandbox');
  // la nota en negrita o entre comillas invertidas también se lee
  assert.equal(aviso(['Cobro_ConMockDelProveedor_Aprobado'], { extra: '**sin-servicio-real:** no tiene sandbox' }), null, 'en negrita');
  assert.equal(aviso(['Cobro_ConMockDelProveedor_Aprobado'], { extra: '`sin-servicio-real`: no tiene sandbox' }), null, 'entre comillas invertidas');
  // decir que no se prueba contra el real no es probar contra el real
  assert.ok(aviso(['Cobro_ConMockDelProveedor_Aprobado', 'No se prueba contra el servicio real']), 'la negación');
});

test('T3 el aviso sale al validar (pipeline.js validators) y no en mech-check', () => {
  const puestas = { TYCON_STORY_REVIEW: '0', TYCON_PACKS_DEFAULT: 'none' };
  const prev = Object.fromEntries(Object.keys(puestas).map((k) => [k, process.env[k]]));
  Object.assign(process.env, puestas);
  try {
    // 🔴 mutación: el aviso sólo en mech-check, que corre después de programar y que el validador no recibe
    const con = enUnRepo(['Cobro_ConMockDelProveedor_Aprobado']);
    const v = PIPE.computeValidadores({ story: con.story, repo: con.repo, deprecados: false });
    assert.match(v.servicio_real || '', /servicio real o su sandbox/);
    const mech = sc.runStoryChecks({ repo: con.repo, storyPath: con.story, files: [] }).findings;
    assert.deepEqual(mech.filter((f) => f.rule === 'VAL-W21'), [], 'no se repite con los revisores');
    // sin aviso, el campo no aparece (la salida de siempre no cambia)
    const sin = enUnRepo(['Cobro_ContraElSandboxDelProveedor_Aprobado']);
    assert.ok(!('servicio_real' in PIPE.computeValidadores({ story: sin.story, repo: sin.repo, deprecados: false })));
  } finally {
    for (const [k, val] of Object.entries(prev)) if (val === undefined) delete process.env[k]; else process.env[k] = val;
  }
});
