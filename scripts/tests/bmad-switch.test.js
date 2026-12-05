'use strict';

/**
 * bmad-switch.test.js — el interruptor del piloto de BMAD 7 (F18, pedido 5a).
 *
 * El repo del perfil del equipo trae `bmad-pilot.json`: qué versión de la 7 está autorizada y en qué máquinas (por la
 * huella de machine-id.js). Sólo esas máquinas la activan; las demás siguen con la 6. Lo que estas pruebas sostienen:
 *   T1 · sin el archivo, el interruptor está apagado: la 6;
 *   T2 · con la máquina en la lista y la versión que trae este arnés: la 7;
 *   T3 · una máquina que no está en la lista: la 6;
 *   T4 · una versión que este arnés no trae: la 6, y lo dice;
 *   T5 · un archivo roto (JSON, forma, huella, nombre con forma de dato, máquina repetida): la 6, nunca la 7, con el motivo;
 *   T6 · una máquina cuya huella no se lee: la 6;
 *   T7 · sólo cuenta el archivo del arnés: uno en la casa de la persona o en su configuración no prende nada.
 *   T8 · la liberación (`"machines": "all"`): la 7 en cualquier máquina, aun sin huella, sólo con la versión que trae este
 *        arnés; otra palabra en lugar de "all" es un archivo roto.
 *
 * 🔴 Sin `scripts/lib/bmad-switch.js` todo falla.
 * 🔴 Nada acá toca la HOME real: cada caso arma su «arnés» en el temporal y la huella es de mentira.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const LIB = path.resolve(__dirname, '..', 'lib', 'bmad-switch.js');
const lib = () => require(LIB);
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const ESTA = '0123456789abcdef';
const OTRA = 'fedcba9876543210';
const maquina = (huella) => () => ({ huella, fuente: 'de mentira' });

/** Un arnés de juguete con `bmad-pilot.json` (objeto → JSON; texto → tal cual; null → sin archivo). */
function arnes(piloto) {
  const d = tmp('bmadswitch-arnes-');
  if (piloto !== null) fs.writeFileSync(path.join(d, 'bmad-pilot.json'), typeof piloto === 'string' ? piloto : JSON.stringify(piloto));
  return d;
}
const decidir = (piloto, opts = {}) => lib().decide({ harnessRoot: arnes(piloto), available: '7.1.0', machine: maquina(ESTA), ...opts });

// T1 BmadSwitch_NoFile_Off
test('T1 BmadSwitch_NoFile_Off', () => {
  const r = decidir(null);
  assert.equal(r.version, '6');
  assert.match(r.motivo, /apagado/);
});

// T2 BmadSwitch_MachineListed_SameVersion_Seven
// 🔴 Falla con: el interruptor que no prende la 7 en una máquina del piloto.
test('T2 BmadSwitch_MachineListed_SameVersion_Seven', () => {
  const r = decidir({ version: '7.1.0', machines: [{ id: ESTA, label: 'Mac mini' }, { id: OTRA, label: 'Windows' }] });
  assert.deepEqual([r.version, r.machine], ['7.1.0', 'Mac mini']);
});

// T3 BmadSwitch_MachineNotListed_Six
test('T3 BmadSwitch_MachineNotListed_Six', () => {
  const r = decidir({ version: '7.1.0', machines: [{ id: OTRA, label: 'Windows' }] });
  assert.equal(r.version, '6');
  assert.match(r.motivo, /no está en la lista/);
});

// T4 BmadSwitch_VersionNotCarried_Six
// 🔴 Falla con: una versión autorizada que el arnés no trae (no hay de dónde copiarla) tomada como activa.
test('T4 BmadSwitch_VersionNotCarried_Six', () => {
  let r = decidir({ version: '7.2.0', machines: [{ id: ESTA, label: 'Mac mini' }] });
  assert.equal(r.version, '6');
  assert.match(r.motivo, /7\.2\.0.*7\.1\.0/);
  r = decidir({ version: '7.1.0', machines: [{ id: ESTA, label: 'Mac mini' }] }, { available: null });
  assert.equal(r.version, '6', 'un arnés sin la 7 en el manifiesto');
});

// T5 BmadSwitch_BrokenFile_SixWithReason
// 🔴 Falla con: un archivo roto que deja la 7 prendida, o que se calla el motivo.
test('T5 BmadSwitch_BrokenFile_SixWithReason', () => {
  const malos = [
    '{ roto',
    [],
    { machines: [{ id: ESTA, label: 'Mac mini' }] },
    { version: 'siete', machines: [{ id: ESTA, label: 'Mac mini' }] },
    { version: '7.1.0' },
    { version: '7.1.0', machines: [] },
    { version: '7.1.0', machines: [{ id: 'XYZ', label: 'Mac mini' }] },
    { version: '7.1.0', machines: [{ id: ESTA.toUpperCase(), label: 'Mac mini' }] },
    { version: '7.1.0', machines: [{ id: ESTA, label: '' }] },
    { version: '7.1.0', machines: [{ id: ESTA, label: 'alguien@acme.example' }] },
    { version: '7.1.0', machines: [{ id: ESTA, label: 'Mac', extra: 1 }] },
    { version: '7.1.0', machines: [{ id: ESTA, label: 'Mac' }, { id: ESTA, label: 'Otra' }] },
    { version: '7.1.0', machines: [{ id: ESTA, label: 'Mac' }], otra_clave: true },
  ];
  for (const m of malos) {
    const r = decidir(m);
    assert.equal(r.version, '6', JSON.stringify(m));
    assert.match(r.motivo, /bmad-pilot\.json/, JSON.stringify(m));
    assert.ok(r.error, `${JSON.stringify(m)} se marca como error`);
  }
  // el validador es el mismo que usa la capa del equipo
  assert.equal(lib().validatePilot({ version: '7.1.0', machines: [{ id: ESTA, label: 'Portátil (oficina) 2' }] }), null);
  assert.match(lib().validatePilot({ version: '7.1.0', machines: [{ id: ESTA, label: 'x'.repeat(41) }] }), /corto/);
});

// T6 BmadSwitch_MachineIdUnreadable_Six
test('T6 BmadSwitch_MachineIdUnreadable_Six', () => {
  const r = decidir({ version: '7.1.0', machines: [{ id: ESTA, label: 'Mac mini' }] }, { machine: () => ({ error: 'sin ioreg' }) });
  assert.equal(r.version, '6');
  assert.match(r.motivo, /huella.*sin ioreg/);
});

// T7 BmadSwitch_OnlyTheHarnessFileCounts
// 🔴 Falla con: un archivo de la persona (su casa, su configuración, una variable) que prende la 7 solo.
test('T7 BmadSwitch_OnlyTheHarnessFileCounts', () => {
  const casa = tmp('bmadswitch-casa-');
  const valido = JSON.stringify({ version: '7.1.0', machines: [{ id: ESTA, label: 'Mac mini' }] });
  for (const rel of ['bmad-pilot.json', '.tycon/bmad-pilot.json', '.claude/bmad-pilot.json']) {
    fs.mkdirSync(path.dirname(path.join(casa, rel)), { recursive: true });
    fs.writeFileSync(path.join(casa, rel), valido);
  }
  fs.writeFileSync(path.join(casa, '.claude', 'tycon.json'), JSON.stringify({ bmad: { version: '7.1.0', machines: [{ id: ESTA, label: 'Mac mini' }] } }));
  const antes = { HOME: process.env.HOME, TYCON_BMAD_PILOT: process.env.TYCON_BMAD_PILOT };
  process.env.HOME = casa; process.env.TYCON_BMAD_PILOT = valido;
  try {
    assert.equal(decidir(null).version, '6');
  } finally {
    for (const [k, v] of Object.entries(antes)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});

// T8 BmadSwitch_AllMachines_SevenEverywhere
// 🔴 Falla con: una liberación a todo el equipo que exige anotar máquina por máquina, o que acepta cualquier texto.
test('T8 BmadSwitch_AllMachines_SevenEverywhere', () => {
  const todas = { version: '7.1.0', machines: 'all' };
  for (const huella of [ESTA, OTRA]) {
    const r = decidir(todas, { machine: maquina(huella) });
    assert.equal(r.version, '7.1.0', huella);
    assert.match(r.motivo, /todas las máquinas/);
    assert.ok(!r.error);
  }
  assert.equal(decidir(todas, { machine: () => ({ error: 'sin ioreg' }) }).version, '7.1.0', 'no necesita la huella');
  assert.equal(lib().validatePilot(todas), null, 'la capa del equipo la acepta');
  // la versión sigue mandando: una que este arnés no trae deja la 6
  const otra = decidir({ version: '7.2.0', machines: 'all' });
  assert.equal(otra.version, '6');
  assert.match(otra.motivo, /7\.2\.0.*7\.1\.0/);
  for (const palabra of ['ALL', 'todas', '*', '', 'all ']) {
    const r = decidir({ version: '7.1.0', machines: palabra });
    assert.equal(r.version, '6', JSON.stringify(palabra));
    assert.ok(r.error, `${JSON.stringify(palabra)} es un archivo roto`);
  }
});
