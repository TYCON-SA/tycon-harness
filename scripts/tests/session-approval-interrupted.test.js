'use strict';
/**
 * session-approval-interrupted.test.js — la pregunta del click de producción avisa si una operación igual empezó y no
 * terminó (scripts/production/session-approval.js `unfinishedRun`, `unfinishedWarning`).
 *
 * La puerta anota en production.log que empieza («accion»: «start») antes de cambiar algo afuera, y el renglón final con
 * la misma corrida («run»). Un principio sin su final es una operación cortada en el medio que pudo haber corrido: el
 * cuadro siguiente para lo mismo lo dice, con cuándo y si fue otra sesión, y la persona decide. Avisa y no frena. Lo que
 * anota la puerta lo prueba prod-sql-interrupted.test.sh. La búsqueda del click se reemplaza por un doble. Sin red.
 */
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const sa = require('../production/session-approval.js');
const oaReal = require('../lib/owner-approvals.js');
const ow = require('../lib/owner-window.js');

const SES = '0123abcd-4567-89ef-0123-456789abcdef';
const OTRA = 'otra-sesion-de-prueba';
const BASE = { host: 'acme-sql.example.com', sentencia: 'update t set n = n + 1', maxFilas: 50, sesion: SES };
const AHORA = Date.parse('2026-12-26T15:00:00Z');
const ARBOL = [
  { pid: 10, ppid: 1, inicio: 'Sat Dec 26 10:00:00 2026', comando: 'claude' },
  { pid: 20, ppid: 10, inicio: 'Sat Dec 26 10:01:00 2026', comando: 'zsh -c x' },
  { pid: 30, ppid: 20, inicio: 'Sat Dec 26 10:01:01 2026', comando: 'bash -p /opt/tycon/bin/la-puerta' },
];
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
// todo lo de la prueba, en una carpeta propia que se borra al terminar
const RAIZ = fs.mkdtempSync(path.join(os.tmpdir(), 'session-approval-interrupted-'));
test.after(() => fs.rmSync(RAIZ, { recursive: true, force: true }));
const AVISO = /OJO: esta misma sentencia empezó el \d\d\/\d\d a las \d\d:\d\d en (esta|otra) sesión y no terminó: pudo haber corrido\. Comprobalo en la base antes de aprobarla de nuevo/;

/** Un production.log en una carpeta de prueba con estos renglones; devuelve su ruta. */
function registroCon(renglones) {
  const dir = fs.mkdtempSync(path.join(RAIZ, 'registro-'));
  const ruta = path.join(dir, 'production.log');
  fs.writeFileSync(ruta, renglones.map((r) => JSON.stringify(r)).join('\n') + '\n');
  return ruta;
}
const inicio = (o = {}) => ({ ts: '2026-12-26T14:40:00Z', accion: 'start', host: BASE.host, sha256: sha(BASE.sentencia),
  aprobacion: 'click-en-la-sesion', sesion: SES, click: 'c1', run: '100-1', ...o });
const final = (o = {}) => ({ ts: '2026-12-26T14:40:05Z', host: BASE.host, accion: 'consulta', sha256: sha(BASE.sentencia),
  aprobacion: 'click-en-la-sesion', sesion: SES, click: 'c1', run: '100-1', exit: 0, filas: 1, ...o });

/** El doble de owner-approvals: aprueba sólo si el click es de la pregunta `pregunta`; anota con qué lo buscaron. */
function oaQueApruebaSi(pregunta) {
  const llamadas = [];
  return { llamadas, oa: { ...oaReal, coordinadoraConfirmada: () => null,
    buscar: (o) => { llamadas.push(o); return o.cuadro.pregunta === pregunta
      ? { ok: true, aprobacion: { id: 'a1', ts: new Date(AHORA - 60000).toISOString() } }
      : { ok: false, motivo: 'no hay un click del dueño en el cuadro' }; },
    consumir: () => ({ ok: true }) } };
}
const CASA = fs.mkdtempSync(path.join(RAIZ, 'casa-'));
const decidir = (o, oa) => sa.decidir({ ...BASE, casa: CASA, pid: 30, ahora: AHORA, arbol: ARBOL, oa, ow, ...o });

test('T-ai-1 · SinRegistro_LaPreguntaEsLaDeSiempre', () => {
  const d = oaQueApruebaSi('ninguna');
  const r = decidir({}, d.oa);
  assert.strictEqual(r.estado, 'pedir');
  assert.strictEqual(d.llamadas[0].cuadro.pregunta, sa.cuadroDe(BASE).pregunta, 'la puerta de antes no pasa el registro: nada cambia');
  assert.doesNotMatch(r.texto, /OJO/);
});

test('T-ai-2 · InicioSinFinal_EnEstaSesion_AvisaEnElCuadroYEnElPedido', () => {
  const registro = registroCon([inicio()]);
  const d = oaQueApruebaSi('ninguna');
  const r = decidir({ registro }, d.oa);
  assert.strictEqual(r.estado, 'pedir', 'avisa, no frena');
  assert.match(d.llamadas[0].cuadro.pregunta, AVISO, 'el cuadro lo dice');
  assert.match(d.llamadas[0].cuadro.pregunta, /en esta sesión/);
  assert.ok(d.llamadas[0].cuadro.pregunta.includes(BASE.sentencia), 'la sentencia sigue entera');
  assert.match(r.texto, /Decíselo a la persona antes del cuadro/, 'el pedido lo dice');
  assert.match(r.texto, AVISO);
});

test('T-ai-3 · InicioSinFinal_DeOtraSesion_DiceQueFueOtra', () => {
  const registro = registroCon([inicio({ sesion: OTRA })]);
  const d = oaQueApruebaSi('ninguna');
  decidir({ registro }, d.oa);
  assert.match(d.llamadas[0].cuadro.pregunta, /en otra sesión y no terminó/);
});

test('T-ai-4 · InicioConSuFinal_NoAvisa', () => {
  const registro = registroCon([inicio(), final()]);
  const d = oaQueApruebaSi('ninguna');
  decidir({ registro }, d.oa);
  assert.strictEqual(d.llamadas[0].cuadro.pregunta, sa.cuadroDe(BASE).pregunta);
});

test('T-ai-5 · UnaCortadaYDespuesUnaQueTermino_NoAvisa', () => {
  const registro = registroCon([inicio(), inicio({ run: '200-2', ts: '2026-12-26T14:50:00Z' }), final({ run: '200-2' })]);
  const d = oaQueApruebaSi('ninguna');
  decidir({ registro }, d.oa);
  assert.strictEqual(d.llamadas[0].cuadro.pregunta, sa.cuadroDe(BASE).pregunta, 'la persona ya la volvió a correr');
});

test('T-ai-10 · DosALaVez_LaQueTerminaNoBorraALaQueEmpezoDespues', () => {
  const registro = registroCon([inicio(), inicio({ run: '200-2', sesion: OTRA, ts: '2026-12-26T14:41:00Z' }), final()]);
  const d = oaQueApruebaSi('ninguna');
  decidir({ registro }, d.oa);
  assert.match(d.llamadas[0].cuadro.pregunta, /en otra sesión y no terminó/, 'la segunda empezó después y no tiene su final');
});

test('T-ai-11 · InicioDesdeUnaTerminal_LoDiceSinSesion', () => {
  const sinSesion = inicio({ aprobacion: 'cuadro-propio' });
  delete sinSesion.sesion;
  const registro = registroCon([sinSesion]);
  const d = oaQueApruebaSi('ninguna');
  decidir({ registro }, d.oa);
  assert.match(d.llamadas[0].cuadro.pregunta, /desde una terminal, sin sesión, y no terminó/);
});

test('T-ai-6 · OtraSentenciaUOtroServidor_NoAvisa', () => {
  const registro = registroCon([inicio({ sha256: sha('select 1') }), inicio({ host: 'otro.example.com', run: '300-3' })]);
  const d = oaQueApruebaSi('ninguna');
  decidir({ registro }, d.oa);
  assert.strictEqual(d.llamadas[0].cuadro.pregunta, sa.cuadroDe(BASE).pregunta);
});

test('T-ai-7 · ElClickSobreLaPreguntaConAviso_SeEncuentraAlRepetir', () => {
  const registro = registroCon([inicio()]);
  const conAviso = sa.cuadroDe({ ...BASE, warning: sa.unfinishedWarning(sa.unfinishedRun({ registro, ...BASE }), { sesion: SES }) }).pregunta;
  const d = oaQueApruebaSi(conAviso);
  assert.deepStrictEqual(decidir({ registro }, d.oa), { estado: 'aprobada', id: 'a1' });
});

test('T-ai-8 · RegistroIlegibleORelativo_NoAvisaNiFrena', () => {
  const d = oaQueApruebaSi('ninguna');
  const vacia = fs.mkdtempSync(path.join(RAIZ, 'vacia-'));
  decidir({ registro: path.join(vacia, 'no-existe', 'production.log') }, d.oa);
  decidir({ registro: 'production.log' }, d.oa);
  assert.strictEqual(d.llamadas[0].cuadro.pregunta, sa.cuadroDe(BASE).pregunta);
  assert.strictEqual(d.llamadas[1].cuadro.pregunta, sa.cuadroDe(BASE).pregunta);
});

test('T-ai-9 · CambioDeAzure_DiceOperacionYAzure', () => {
  const texto = 'Cambio de administración en Azure (producción):\n\nmonitor metrics alert delete -n x -g rg';
  const registro = registroCon([inicio({ host: 'azure', sha256: sha(texto) })]);
  const d = oaQueApruebaSi('ninguna');
  decidir({ registro, forma: 'azure', host: 'azure', sentencia: texto }, d.oa);
  assert.match(d.llamadas[0].cuadro.pregunta, /esta misma operación empezó .* Comprobalo en Azure antes de aprobarla de nuevo/);
});
