'use strict';
/**
 * signature-dual-read.test.js — la lectura doble del registro de firmas (scripts/lib/signature-log.js
 * `conFirmasDelComun`): los frenos que deciden con una firma leían el renglón `<firma>-signed` de gates.log; desde el
 * primer renglón v 2 del registro común de la carpeta (el corte), una firma vale sólo si está en los dos registros, y sale
 * del común con los mismos campos. Sin ningún v 2, los frenos leen lo mismo que antes. También: `firmar()` escribe el común en firme con el renglón entero, y
 * la consola no puede copiar encima del común.
 *
 * Todo en proceso, con carpetas de mkdtemp: ninguna prueba toca la casa real.
 *
 * stable-data: las horas son fijas (AHORA y sus corrimientos); ninguna prueba crea commits.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const log = require('../lib/signature-log.js');
const ow = require('../lib/owner-window.js');
const away = require('../lib/owner-away.js');
const LIB = path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib');
const rounds = require(path.join(LIB, 'review-rounds.js'));
const gateIo = require(path.join(LIB, 'story-gate-io.js'));

const AHORA = Date.parse('2026-12-22T21:00:00Z');
const iso = (ms) => new Date(ms).toISOString();
const HUELLA = () => ({ huella: 'maquina-de-prueba', fuente: 'prueba' });

function carpeta(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'signature-dual-read-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
const escribir = (dir, archivo, filas) => fs.writeFileSync(path.join(dir, archivo), filas.map((f) => (typeof f === 'string' ? f : JSON.stringify(f))).join('\n') + '\n');

// un renglón -signed de gates.log, como lo escribe firmar() por marker.js
const firmado = (firma, ms, extra = {}) => ({ ts: iso(ms), sessionId: 'ses-a', repoPath: '/repo', name: `${firma}-signed`, status: 'ok', via: 'ventana', sesion: 'ses-a', destino: 'ses-a', resumen: `firma ${firma}`, ...extra });
// el renglón v 2 armado a mano (lo mismo que escribe appendSignature con `gatesLine`), para sembrar la carpeta
function filaV2(linea, via = 'window') {
  const detail = {};
  for (const [k, v] of Object.entries(linea)) if (!['ts', 'name', 'status', 'via', 'sesion', 'destino', 'resumen', 'aprobada_ts'].includes(k)) detail[k] = v;
  return { ts: linea.ts, signature: linea.name.replace(/-signed$/, ''), level: 1, covers: [], via, delegated: false, signer: 'acme', ordered_by: linea.sesion, target: linea.destino,
    machine: 'm', reason: linea.resumen, source: 'marker.js', remote_control: null, v: 2, gates_via: linea.via, detail, ...(linea.aprobada_ts ? { approved_ts: linea.aprobada_ts } : {}) };
}
// el renglón del común como lo escribía el código de antes: sin v 2 ni el detalle
const filaVieja = (linea, via = 'window') => { const f = filaV2(linea, via); delete f.v; delete f.gates_via; delete f.detail; delete f.approved_ts; return f; };

test('T1 sin ningún renglón v 2 en la carpeta, los frenos leen los mismos renglones de gates.log', (t) => {
  const dir = carpeta(t);
  const g = [firmado('save', AHORA - 60000), { ts: iso(AHORA - 30000), name: 'otra-cosa', status: 'ok' }];
  escribir(dir, 'signatures.jsonl', [filaVieja(g[0])]);
  assert.strictEqual(log.conFirmasDelComun(dir, g), g);
  // sin el común, tampoco cambia nada
  const otro = carpeta(t);
  assert.strictEqual(log.conFirmasDelComun(otro, g), g);
});

test('T2 el renglón v 2 dice lo mismo que el -signed de gates.log, campo por campo', () => {
  const casos = [
    firmado('save', AHORA, { storyPath: '/repo/specs/h.md', huellas: [{ repo: '/repo', h: 'abc' }] }),
    firmado('extra-round', AHORA, { story: '12.3', iter: 4, via: 'click', aprobada_ts: iso(AHORA - 5000) }),
    firmado('adhoc-lane', AHORA, { via: 'delegacion', sesion: 'coord', destino: 'ses-b', resumen: 'x'.repeat(700) }),
    firmado('plan-approval', AHORA, { via: 'revision', sesion: null, destino: null }),
  ];
  const VIA = { ventana: 'window', click: 'click', delegacion: 'delegation', revision: 'review' };
  for (const g of casos) {
    // el resumen de gates.log ya viene cortado a 200 (owner-window.js `una`)
    const linea = { ...g, resumen: g.resumen.length > 200 ? `${g.resumen.slice(0, 200)}…` : g.resumen };
    const visto = log.comoRenglonDeGates(filaV2(linea, VIA[linea.via]));
    assert.deepStrictEqual(Object.keys(visto).sort(), Object.keys(linea).sort(), linea.name);
    for (const k of Object.keys(linea)) assert.deepStrictEqual(visto[k], linea[k], `${linea.name}: ${k}`);
  }
});

test('T3 appendSignature con gatesLine escribe v 2, la hora del renglón de gates.log y lo que sumó el guion', (t) => {
  const casa = carpeta(t);
  const linea = firmado('save', AHORA - 1234, { storyPath: '/repo/h.md', aprobada_ts: iso(AHORA - 9000) });
  const r = log.appendSignature({ signature: 'save', via: 'window', orderedBy: 'ses-a', target: 'ses-a', reason: linea.resumen, gatesLine: linea, home: casa, now: AHORA, huella: HUELLA });
  assert.strictEqual(r.ok, true);
  const [c] = fs.readFileSync(log.logPath(casa), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.strictEqual(c.v, 2);
  assert.strictEqual(c.ts, linea.ts);
  assert.strictEqual(c.gates_via, 'ventana');
  assert.strictEqual(c.approved_ts, linea.aprobada_ts);
  assert.deepStrictEqual(c.detail, { sessionId: 'ses-a', repoPath: '/repo', storyPath: '/repo/h.md' });
  assert.deepStrictEqual(log.comoRenglonDeGates(c), linea);
});

test('T4 en firme, un id o una vía desconocidos tiran; sin strict, devuelven el error como antes', (t) => {
  const casa = carpeta(t);
  assert.throws(() => log.appendSignature({ signature: 'no-existe', via: 'window', strict: true, home: casa, huella: HUELLA }), /registro común de firmas/);
  assert.throws(() => log.appendSignature({ signature: 'save', via: 'por-ahi', strict: true, home: casa, huella: HUELLA }), /registro común de firmas/);
  assert.strictEqual(log.appendSignature({ signature: 'no-existe', via: 'window', home: casa, huella: HUELLA }).ok, false);
  assert.strictEqual(fs.existsSync(log.logPath(casa)), false);
});

test('T5 desde el corte la firma sale del común; antes, de gates.log; un -signed de gates.log desde el corte no cuenta', (t) => {
  const dir = carpeta(t);
  const vieja = firmado('save', AHORA - 3600000);
  const nueva = firmado('save', AHORA, { storyPath: '/repo/h.md' });
  const suelta = firmado('critical-waiver', AHORA + 60000);
  escribir(dir, 'signatures.jsonl', [filaVieja(vieja), filaV2(nueva)]);
  const vistos = log.conFirmasDelComun(dir, [vieja, nueva, suelta]);
  assert.deepStrictEqual(vistos.map((o) => o.name), ['save-signed', 'save-signed']);
  assert.strictEqual(vistos[0], vieja);
  assert.deepStrictEqual(vistos[1], nueva);
});

test('T6 un renglón del común sin v 2 desde el corte vale con su par de gates.log; sin par no vale', (t) => {
  const dir = carpeta(t);
  const primera = firmado('save', AHORA);
  const deAntes = firmado('extra-round', AHORA + 5000, { story: '3', iter: 2 });
  const sinPar = firmado('critical-waiver', AHORA + 9000);
  escribir(dir, 'signatures.jsonl', [filaV2(primera), { ...filaVieja(deAntes), ts: iso(AHORA + 7000) }, filaVieja(sinPar)]);
  const vistos = log.conFirmasDelComun(dir, [primera, deAntes]);
  assert.deepStrictEqual(vistos.map((o) => o.name), ['save-signed', 'extra-round-signed']);
  assert.strictEqual(vistos[1], deAntes);
  // lo que el común escribe solo (el salteo del merge) no es un -signed: tampoco cuenta
  const solo = { ...filaVieja(firmado('merge-bypass', AHORA + 1000)) };
  escribir(dir, 'signatures.jsonl', [filaV2(primera), solo]);
  assert.deepStrictEqual(log.conFirmasDelComun(dir, [primera]).map((o) => o.name), ['save-signed']);
});

test('T7 una firma v 2 sin su renglón en gates.log no cuenta: borrar uno de los dos registros basta, como hasta ahora', (t) => {
  const dir = carpeta(t);
  const firma = firmado('save', AHORA);
  const otro = { ts: iso(AHORA + 1000), name: 'otra-cosa', status: 'ok' };
  escribir(dir, 'signatures.jsonl', [filaV2(firma)]);
  assert.deepStrictEqual(log.conFirmasDelComun(dir, [otro]).map((o) => o.name), ['otra-cosa']);
  assert.deepStrictEqual(log.conFirmasDelComun(dir, []), []);
  // con su renglón, sí
  assert.deepStrictEqual(log.conFirmasDelComun(dir, [firma, otro]).map((o) => o.name), ['save-signed', 'otra-cosa']);
});

test('T8 un común ilegible: una carpeta en su lugar tira; en firme, un renglón roto también; sin firme se saltea', (t) => {
  const dir = carpeta(t);
  fs.mkdirSync(path.join(dir, 'signatures.jsonl'));
  assert.throws(() => log.conFirmasDelComun(dir, []), (e) => e.code === 'EISDIR');
  const otro = carpeta(t);
  const primera = firmado('save', AHORA);
  escribir(otro, 'signatures.jsonl', [filaV2(primera), '{"roto":']);
  assert.throws(() => log.conFirmasDelComun(otro, [primera], { estricto: true }), /no se lee/);
  assert.deepStrictEqual(log.conFirmasDelComun(otro, [primera]).map((o) => o.name), ['save-signed']);
});

test('T9 la presencia del dueño (owner-away.js) cuenta la firma de cualquiera de los dos registros', (t) => {
  const dir = carpeta(t);
  const antes = firmado('save', AHORA - 7200000);
  const despues = firmado('save', AHORA, { via: 'click', aprobada_ts: iso(AHORA - 30000) });
  const soloGates = firmado('save', AHORA + 60000);
  escribir(dir, 'gates.log', [antes, despues, soloGates]);
  assert.strictEqual(away.ultimaFirmaDelDueno(dir), AHORA + 60000);
  // desde el corte, la que está sólo en gates.log sigue contando: perderla haría ver al dueño ausente
  escribir(dir, 'signatures.jsonl', [filaV2(despues, 'click')]);
  assert.strictEqual(away.ultimaFirmaDelDueno(dir), AHORA + 60000);
  // y la que está sólo en el común, también
  const soloComun = firmado('save', AHORA + 120000);
  escribir(dir, 'gates.log', [antes, despues]);
  escribir(dir, 'signatures.jsonl', [filaV2(despues, 'click'), filaV2(soloComun)]);
  assert.strictEqual(away.ultimaFirmaDelDueno(dir), AHORA + 120000);
});

test('T16 «cualquiera»: cada -signed de gates.log queda, el emparejado sale del común, y al final las v 2 sin su renglón', (t) => {
  const dir = carpeta(t);
  const par = firmado('critical-waiver', AHORA, { storyPath: '/repo/h.md' });
  const soloGates = firmado('runtime-waiver', AHORA + 1000);
  const soloComun = firmado('critical-waiver', AHORA + 2000, { sesion: 'ses-z', destino: 'ses-z' });
  escribir(dir, 'signatures.jsonl', [filaV2(par), filaV2(soloComun)]);
  const vistos = log.conFirmasDelComun(dir, [par, soloGates], { cualquiera: true });
  assert.deepStrictEqual(vistos.map((o) => `${o.name}@${o.ts}`), [par, soloGates, soloComun].map((o) => `${o.name}@${o.ts}`));
  assert.deepStrictEqual(vistos[0], par);
  assert.strictEqual(vistos[1], soloGates);
  // la lectura de los dos registros, con los mismos renglones, deja sólo la emparejada
  assert.deepStrictEqual(log.conFirmasDelComun(dir, [par, soloGates]).map((o) => o.name), ['critical-waiver-signed']);
});

test('T10 las vueltas extra (review-rounds.js) ven la firma de cualquiera de los dos registros', (t) => {
  const dir = carpeta(t);
  const firma = firmado('extra-round', AHORA, { story: '7', iter: 4, destino: 'ses-b' });
  escribir(dir, 'gates.log', [firma, { ts: iso(AHORA + 10), name: 'extra-round', status: 'ok', story: '7', iter: 4 }]);
  escribir(dir, 'signatures.jsonl', [filaV2(firmado('save', AHORA - 1000)), filaV2(firma)]);
  const r = rounds.extras({ stateDir: dir, story: '7' });
  assert.strictEqual(r.length, 1);
  assert.strictEqual(r[0].destino, 'ses-b');
  // la misma firma sin su renglón del común, desde el corte, sigue dando el destino: perderla le quitaría la vuelta a
  // la sesión de la firma, y la próxima le saldría sin firma
  escribir(dir, 'signatures.jsonl', [filaV2(firmado('save', AHORA - 1000)), `${JSON.stringify(filaV2(firma)).slice(0, 40)}`]);
  const sin = rounds.extras({ stateDir: dir, story: '7' });
  assert.strictEqual(sin.length, 1);
  assert.strictEqual(sin[0].destino, 'ses-b');
});

test('T11 el portón del camino corto (story-gate-io.js) acepta la firma de los dos registros a su hora y no otra', (t) => {
  const dir = carpeta(t);
  const firma = firmado('adhoc-lane', AHORA, { destino: 'ses-c', sesion: 'coord', via: 'delegacion' });
  escribir(dir, 'gates.log', [{ ts: iso(AHORA - 1000), name: 'otra', status: 'ok' }, firma]);
  escribir(dir, 'signatures.jsonl', [filaV2(firma, 'delegation')]);
  assert.ok(gateIo.adhocFirmado(dir, 'ses-c', { firmadaEn: iso(AHORA + 30000) }));
  assert.strictEqual(gateIo.adhocFirmado(dir, 'ses-c', { firmadaEn: iso(AHORA + 300000) }), null);
  assert.strictEqual(gateIo.adhocFirmado(dir, 'ses-otra', { firmadaEn: iso(AHORA + 30000) }), null);
});

test('T12 firmar() escribe el común en firme con el renglón que devolvió quien lo anota', (t) => {
  const casa = carpeta(t);
  const anotados = [];
  const comunes = [];
  const escrito = { ts: iso(AHORA), sessionId: 'ses-a', repoPath: '/repo' };
  ow.firmar({ firma: 'save', via: 'ventana', sesion: 'ses-a', destino: 'ses-a', resumen: 'guardar', casa, ahora: AHORA, persona: 'acme', huella: HUELLA,
    anotar: (r) => { const o = { ...escrito, ...r }; anotados.push(o); return o; }, appendSignature: (o) => { comunes.push(o); return { ok: true }; },
    avisar: () => {}, notificar: () => {}, casaDeCuenta: () => casa, remotoConocido: false });
  assert.strictEqual(comunes.length, 1);
  assert.strictEqual(comunes[0].strict, true);
  assert.deepStrictEqual(comunes[0].gatesLine, anotados[0]);
  // si el común no se escribe, la firma no cuenta: tira
  assert.throws(() => ow.firmar({ firma: 'save', via: 'ventana', sesion: 'ses-a', destino: 'ses-a', casa, ahora: AHORA, persona: 'acme', huella: HUELLA,
    anotar: (r) => ({ ...escrito, ...r }), appendSignature: () => ({ ok: false, error: 'ENOSPC' }), avisar: () => {}, notificar: () => {}, casaDeCuenta: () => casa, remotoConocido: false }), /ENOSPC/);
  // quien anota sin devolver lo escrito: el común va como antes, sin el renglón y sin tirar
  const avisos = [];
  ow.firmar({ firma: 'save', via: 'ventana', sesion: 'ses-a', destino: 'ses-a', casa, ahora: AHORA, persona: 'acme', huella: HUELLA,
    anotar: () => {}, appendSignature: (o) => { comunes.push(o); return { ok: false, error: 'ENOSPC' }; }, avisar: (m) => avisos.push(m), notificar: () => {}, casaDeCuenta: () => casa, remotoConocido: false });
  assert.strictEqual(comunes[1].gatesLine, undefined);
  assert.strictEqual(avisos.length, 1);
});

test('T13 la consola no copia encima del registro común: cuenta como una constancia firmada', (t) => {
  const dir = carpeta(t);
  const { constanciasTocadas } = require(path.join(LIB, 'bash-gate-records.js'));
  const tocadas = constanciasTocadas(`cp ${path.join(dir, 'otro.jsonl')} ${path.join(dir, 'signatures.jsonl')}`, dir, dir);
  assert.ok(tocadas.some((p) => String(p).endsWith('signatures.jsonl')), 'la copia encima del común no se vio');
});

test('T15 desde el corte, la firma del común queda en el lugar de su renglón de gates.log, aunque la hora diga otra cosa', (t) => {
  const dir = carpeta(t);
  // gates.log con una hora adelantada: la firma va primero en el archivo, con una hora mayor que el renglón que la sigue
  const firma = firmado('extra-round', AHORA + 86400000, { story: '9', iter: 3 });
  const lanzada = { ts: iso(AHORA), name: 'plan-review-launch', status: 'ok', story: '9' };
  const otra = firmado('save', AHORA + 90000);
  const primera = firmado('critical-waiver', AHORA - 1000);
  escribir(dir, 'signatures.jsonl', [filaV2(primera), { ...filaVieja(otra), ts: iso(AHORA + 10000) }, filaV2(firma)]);
  const vistos = log.conFirmasDelComun(dir, [primera, firma, lanzada, otra]);
  assert.deepStrictEqual(vistos.map((o) => o.name), ['critical-waiver-signed', 'extra-round-signed', 'plan-review-launch', 'save-signed']);
  // el código de antes escribía el común hasta un minuto y medio antes: a 80 s, la firma sigue con su par
  assert.strictEqual(vistos[3], otra);
});

test('T17 con el registro nuevo ilegible, las vueltas extra leen lo de siempre: la vuelta firmada sigue contando', (t) => {
  const dir = carpeta(t);
  const firma = firmado('extra-round', AHORA, { story: '8', iter: 2, destino: 'ses-b' });
  escribir(dir, 'gates.log', [firma, { ts: iso(AHORA + 10), name: 'extra-round', status: 'ok', story: '8', iter: 2 }]);
  const antes = rounds.extras({ stateDir: dir, story: '8' });
  fs.mkdirSync(path.join(dir, 'signatures.jsonl'));
  assert.deepStrictEqual(rounds.extras({ stateDir: dir, story: '8' }), antes);
  assert.strictEqual(antes.length, 1);
});

test('T18 con el registro nuevo ilegible, la presencia del dueño lee lo de siempre', (t) => {
  const dir = carpeta(t);
  escribir(dir, 'gates.log', [firmado('save', AHORA - 60000), firmado('save', AHORA)]);
  const antes = away.ultimaFirmaDelDueno(dir);
  fs.mkdirSync(path.join(dir, 'signatures.jsonl'));
  assert.strictEqual(away.ultimaFirmaDelDueno(dir), antes);
  assert.strictEqual(antes, AHORA);
});

test('T19 sinElComun: con el registro nuevo ilegible, lo de siempre; sin «cualquiera», sin las firmas', () => {
  const lanzada = { ts: iso(AHORA), name: 'plan-review-launch', status: 'ok', story: '9' };
  const firma = firmado('extra-round', AHORA + 1000, { story: '9', iter: 4 });
  const g = [lanzada, firma];
  assert.strictEqual(log.sinElComun(g, { cualquiera: true }), g);
  assert.deepStrictEqual(log.sinElComun(g).map((o) => o.name), ['plan-review-launch']);
});

test('T20 emparejada, el contenido lo decide gates.log: un común con otra historia o vuelta no lo cambia', (t) => {
  const dir = carpeta(t);
  const firma = firmado('extra-round', AHORA, { story: '5', iter: 3 });
  const otra = filaV2(firma);
  otra.detail = { ...otra.detail, story: '6', iter: 9 };
  escribir(dir, 'signatures.jsonl', [otra]);
  for (const opciones of [{}, { cualquiera: true }]) {
    const [visto] = log.conFirmasDelComun(dir, [firma], opciones);
    assert.strictEqual(visto, firma, JSON.stringify(opciones));
  }
});

test('T14 el portón del camino corto: la firma del común que la cola de gates.log ya no alcanza no cuenta', (t) => {
  const dir = carpeta(t);
  const firma = firmado('adhoc-lane', AHORA, { destino: 'ses-c' });
  escribir(dir, 'signatures.jsonl', [filaV2(firma)]);
  // una cola de más de 4 MB que empieza después de la firma: hoy esa firma ya no se ve, y con el común tampoco
  const relleno = JSON.stringify({ ts: iso(AHORA + 60000), name: 'relleno', status: 'ok', detalle: 'x'.repeat(200) });
  fs.writeFileSync(path.join(dir, 'gates.log'), `${JSON.stringify(firma)}\n${Array.from({ length: 20000 }, () => relleno).join('\n')}\n`);
  assert.strictEqual(gateIo.adhocFirmado(dir, 'ses-c', { firmadaEn: iso(AHORA + 30000) }), null);
  // con una cola que la alcanza, sí
  fs.writeFileSync(path.join(dir, 'gates.log'), `${JSON.stringify(firma)}\n`);
  assert.ok(gateIo.adhocFirmado(dir, 'ses-c', { firmadaEn: iso(AHORA + 30000) }));
});
