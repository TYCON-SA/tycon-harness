'use strict';
/**
 * signature-dual-read.test.js — la lectura de las firmas (scripts/lib/signature-log.js `firmas`): los frenos que deciden
 * con una firma la leen sólo del registro común. Las de antes, escritas en gates.log como `<firma>-signed`, pasan al común
 * una sola vez, en su lugar, y valen lo mismo que valían: antes del primer renglón v 2 de la carpeta, solas; desde ahí,
 * con su par. También: `firmar()` no escribe gates.log y tira si el común no se escribe; y la consola no puede borrar,
 * mover, vaciar ni pisar el común.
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
const texto = (filas) => filas.map((f) => `${typeof f === 'string' ? f : JSON.stringify(f)}\n`).join('');
const escribir = (dir, archivo, filas) => fs.writeFileSync(path.join(dir, archivo), texto(filas));
const sumar = (dir, archivo, filas) => fs.appendFileSync(path.join(dir, archivo), texto(filas));
const leidos = (dir, archivo) => fs.readFileSync(path.join(dir, archivo), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const vistas = (dir, opciones) => log.firmas(dir, opciones).firmas.map((f) => f.renglon);
const nombres = (dir, opciones) => vistas(dir, opciones).map((o) => o.name);

// un renglón -signed, como lo arma firmar() por marker.js
const firmado = (firma, ms, extra = {}) => ({ ts: iso(ms), sessionId: 'ses-a', repoPath: '/repo', name: `${firma}-signed`, status: 'ok', via: 'ventana', sesion: 'ses-a', destino: 'ses-a', resumen: `firma ${firma}`, ...extra });
// el renglón v 2 como se escribía a la par del -signed: sin `gates_at`
function filaV2(linea, via = 'window') {
  const detail = {};
  for (const [k, v] of Object.entries(linea)) if (!['ts', 'name', 'status', 'via', 'sesion', 'destino', 'resumen', 'aprobada_ts'].includes(k)) detail[k] = v;
  return { ts: linea.ts, signature: linea.name.replace(/-signed$/, ''), level: 1, covers: [], via, delegated: false, signer: 'acme', ordered_by: linea.sesion, target: linea.destino,
    machine: 'm', reason: linea.resumen, source: 'marker.js', remote_control: null, v: 2, gates_via: linea.via, detail, ...(linea.aprobada_ts ? { approved_ts: linea.aprobada_ts } : {}) };
}
// el de ahora, que está sólo en el común
const filaNueva = (linea, gatesAt = 0, via = 'window') => ({ ...filaV2(linea, via), gates_at: gatesAt });
// el renglón del común como lo escribía el código de antes: sin v 2 ni el detalle
const filaVieja = (linea, via = 'window') => { const f = filaV2(linea, via); delete f.v; delete f.gates_via; delete f.detail; delete f.approved_ts; return f; };

test('T1 una carpeta de antes, sin ningún renglón v 2: valen todas las firmas de gates.log, tal como estaban', (t) => {
  const dir = carpeta(t);
  const g = firmado('save', AHORA - 60000);
  escribir(dir, 'gates.log', [g, { ts: iso(AHORA - 30000), name: 'otra-cosa', status: 'ok' }]);
  escribir(dir, 'signatures.jsonl', [filaVieja(g)]);
  assert.deepStrictEqual(vistas(dir), [g]);
  // sin el común, tampoco cambia nada; sin ninguno de los dos, no hay firmas
  const otro = carpeta(t);
  escribir(otro, 'gates.log', [g]);
  assert.deepStrictEqual(vistas(otro), [g]);
  assert.deepStrictEqual(vistas(carpeta(t)), []);
});

test('T2 el renglón v 2 dice lo mismo que el -signed, campo por campo', () => {
  const casos = [
    firmado('save', AHORA, { storyPath: '/repo/specs/h.md', huellas: [{ repo: '/repo', h: 'abc' }] }),
    firmado('extra-round', AHORA, { story: '12.3', iter: 4, via: 'click', aprobada_ts: iso(AHORA - 5000) }),
    firmado('adhoc-lane', AHORA, { via: 'delegacion', sesion: 'coord', destino: 'ses-b', resumen: 'x'.repeat(700) }),
    firmado('plan-approval', AHORA, { via: 'revision', sesion: null, destino: null }),
  ];
  const VIA = { ventana: 'window', click: 'click', delegacion: 'delegation', revision: 'review' };
  for (const g of casos) {
    // el resumen ya viene cortado a 200 (owner-window.js `una`)
    const linea = { ...g, resumen: g.resumen.length > 200 ? `${g.resumen.slice(0, 200)}…` : g.resumen };
    const visto = log.comoRenglonDeGates(filaNueva(linea, 0, VIA[linea.via]));
    assert.deepStrictEqual(Object.keys(visto).sort(), Object.keys(linea).sort(), linea.name);
    for (const k of Object.keys(linea)) assert.deepStrictEqual(visto[k], linea[k], `${linea.name}: ${k}`);
  }
});

test('T3 appendSignature con gatesLine escribe v 2, su hora, lo que sumó el guion y el largo de gates.log', (t) => {
  const casa = carpeta(t);
  const linea = firmado('save', AHORA - 1234, { storyPath: '/repo/h.md', aprobada_ts: iso(AHORA - 9000) });
  const estado = path.dirname(log.logPath(casa));
  fs.mkdirSync(estado, { recursive: true });
  fs.writeFileSync(path.join(estado, 'gates.log'), 'x'.repeat(37));
  const r = log.appendSignature({ signature: 'save', via: 'window', orderedBy: 'ses-a', target: 'ses-a', reason: linea.resumen, gatesLine: linea, home: casa, now: AHORA, huella: HUELLA });
  assert.strictEqual(r.ok, true);
  const [c] = leidos(estado, 'signatures.jsonl');
  assert.strictEqual(c.v, 2);
  assert.strictEqual(c.gates_at, 37);
  assert.strictEqual(c.ts, linea.ts);
  assert.strictEqual(c.gates_via, 'ventana');
  assert.strictEqual(c.approved_ts, linea.aprobada_ts);
  assert.deepStrictEqual(c.detail, { sessionId: 'ses-a', repoPath: '/repo', storyPath: '/repo/h.md' });
  assert.deepStrictEqual(log.comoRenglonDeGates(c), linea);
});

test('T4 en firme, un id o una vía desconocidos tiran; sin strict, devuelven el error', (t) => {
  const casa = carpeta(t);
  assert.throws(() => log.appendSignature({ signature: 'no-existe', via: 'window', strict: true, home: casa, huella: HUELLA }), /registro común de firmas/);
  assert.throws(() => log.appendSignature({ signature: 'save', via: 'por-ahi', strict: true, home: casa, huella: HUELLA }), /registro común de firmas/);
  assert.strictEqual(log.appendSignature({ signature: 'no-existe', via: 'window', home: casa, huella: HUELLA }).ok, false);
  assert.strictEqual(fs.existsSync(log.logPath(casa)), false);
});

test('T5 un -signed de gates.log de después del primer v 2, sin su par, no da permiso; «cualquiera» sí lo cuenta', (t) => {
  const dir = carpeta(t);
  const vieja = firmado('save', AHORA - 3600000);
  const nueva = firmado('save', AHORA, { storyPath: '/repo/h.md' });
  const suelta = firmado('critical-waiver', AHORA + 60000);
  escribir(dir, 'gates.log', [vieja, nueva, suelta]);
  escribir(dir, 'signatures.jsonl', [filaVieja(vieja), filaV2(nueva)]);
  assert.deepStrictEqual(vistas(dir), [vieja, nueva]);
  assert.deepStrictEqual(vistas(dir, { cualquiera: true }), [vieja, nueva, suelta]);
});

test('T6 una firma que el código de antes escribió en los dos, sin v 2, vale con su par; lo que el común escribe solo, no', (t) => {
  const dir = carpeta(t);
  const primera = firmado('save', AHORA);
  const deAntes = firmado('extra-round', AHORA + 5000, { story: '3', iter: 2 });
  escribir(dir, 'gates.log', [primera, deAntes]);
  escribir(dir, 'signatures.jsonl', [filaV2(primera), { ...filaVieja(deAntes), ts: iso(AHORA + 7000) }, filaVieja(firmado('critical-waiver', AHORA + 9000)),
    filaVieja(firmado('merge-bypass', AHORA + 1000))]);
  assert.deepStrictEqual(vistas(dir), [primera, deAntes]);
  assert.deepStrictEqual(vistas(dir, { cualquiera: true }), [primera, deAntes]);
});

test('T7 una v 2 de cuando se escribían los dos, sin su -signed, no da permiso; una de ahora vale sola', (t) => {
  const dir = carpeta(t);
  const deAntes = firmado('save', AHORA);
  escribir(dir, 'gates.log', [{ ts: iso(AHORA + 1000), name: 'otra-cosa', status: 'ok' }]);
  escribir(dir, 'signatures.jsonl', [filaV2(deAntes)]);
  assert.deepStrictEqual(vistas(dir), []);
  assert.deepStrictEqual(vistas(dir, { cualquiera: true }), [deAntes]);
  const deAhora = firmado('adhoc-lane', AHORA + 2000);
  sumar(dir, 'signatures.jsonl', [filaNueva(deAhora)]);
  assert.deepStrictEqual(vistas(dir), [deAhora]);
});

test('T8 un registro ilegible tira, y dice cuál; un renglón roto tira sólo con «estricto»', (t) => {
  const dir = carpeta(t);
  fs.mkdirSync(path.join(dir, 'signatures.jsonl'));
  assert.throws(() => log.firmas(dir), (e) => e.code === 'EISDIR' && e.archivo === 'signatures.jsonl');
  const conCarpeta = carpeta(t);
  fs.mkdirSync(path.join(conCarpeta, 'gates.log'));
  assert.throws(() => log.firmas(conCarpeta), (e) => e.code === 'EISDIR' && e.archivo === 'gates.log');
  const otro = carpeta(t);
  escribir(otro, 'signatures.jsonl', [filaNueva(firmado('save', AHORA)), '{"roto":']);
  assert.throws(() => log.firmas(otro, { estricto: true }), /no se lee/);
  assert.deepStrictEqual(nombres(otro), ['save-signed']);
  assert.strictEqual(log.firmas(otro).rotos, 1);
});

test('T9 la presencia del dueño (owner-away.js) cuenta la firma de cualquiera de los dos registros de antes, y la de ahora', (t) => {
  const dir = carpeta(t);
  const antes = firmado('save', AHORA - 7200000);
  const despues = firmado('save', AHORA, { via: 'click', aprobada_ts: iso(AHORA - 30000) });
  escribir(dir, 'gates.log', [antes, despues]);
  assert.strictEqual(away.ultimaFirmaDelDueno(dir), AHORA - 30000);
  sumar(dir, 'signatures.jsonl', [filaV2(despues, 'click')]);
  sumar(dir, 'gates.log', [firmado('save', AHORA + 60000)]);
  assert.strictEqual(away.ultimaFirmaDelDueno(dir), AHORA + 60000);
  sumar(dir, 'signatures.jsonl', [filaV2(firmado('save', AHORA + 120000))]);
  assert.strictEqual(away.ultimaFirmaDelDueno(dir), AHORA + 120000);
  sumar(dir, 'signatures.jsonl', [filaNueva(firmado('save', AHORA + 180000))]);
  assert.strictEqual(away.ultimaFirmaDelDueno(dir), AHORA + 180000);
});

test('T10 las vueltas extra (review-rounds.js) ven la firma de antes, con o sin su par, y la de ahora en su lugar', (t) => {
  const dir = carpeta(t);
  const firma = firmado('extra-round', AHORA, { story: '7', iter: 4, destino: 'ses-b' });
  escribir(dir, 'gates.log', [firma, { ts: iso(AHORA + 10), name: 'extra-round', status: 'ok', story: '7', iter: 4 }]);
  escribir(dir, 'signatures.jsonl', [filaV2(firmado('save', AHORA - 1000))]);
  assert.deepStrictEqual(rounds.extras({ stateDir: dir, story: '7' }).map((g) => g.destino), ['ses-b']);
  // la de ahora: el renglón de la vuelta se escribe después, y toma el destino de su firma
  const largo = fs.statSync(path.join(dir, 'gates.log')).size;
  sumar(dir, 'signatures.jsonl', [filaNueva(firmado('extra-round', AHORA + 20, { story: '7', iter: 5, destino: 'ses-c' }), largo)]);
  sumar(dir, 'gates.log', [{ ts: iso(AHORA + 30), name: 'extra-round', status: 'ok', story: '7', iter: 5 }]);
  assert.deepStrictEqual(rounds.extras({ stateDir: dir, story: '7' }).map((g) => g.destino), ['ses-b', 'ses-c']);
});

test('T11 el portón del camino corto (story-gate-io.js) acepta la firma del común a su hora y para su sesión, y no otra', (t) => {
  const dir = carpeta(t);
  const firma = firmado('adhoc-lane', AHORA, { destino: 'ses-c', sesion: 'coord', via: 'delegacion' });
  escribir(dir, 'gates.log', [{ ts: iso(AHORA - 1000), name: 'otra', status: 'ok' }]);
  escribir(dir, 'signatures.jsonl', [filaNueva(firma, 5, 'delegation')]);
  assert.ok(gateIo.adhocFirmado(dir, 'ses-c', { firmadaEn: iso(AHORA + 30000) }));
  assert.strictEqual(gateIo.adhocFirmado(dir, 'ses-c', { firmadaEn: iso(AHORA + 300000) }), null);
  assert.strictEqual(gateIo.adhocFirmado(dir, 'ses-otra', { firmadaEn: iso(AHORA + 30000) }), null);
  // un -signed puesto sólo en gates.log no abre el portón
  sumar(dir, 'gates.log', [firmado('adhoc-lane', AHORA + 1000, { destino: 'ses-otra' })]);
  assert.strictEqual(gateIo.adhocFirmado(dir, 'ses-otra', { firmadaEn: iso(AHORA + 30000) }), null);
});

test('T12 firmar() escribe sólo el común, en firme, con lo que devolvió quien lo anota', (t) => {
  const casa = carpeta(t);
  const comunes = [];
  const escrito = { ts: iso(AHORA), sessionId: 'ses-a', repoPath: '/repo' };
  const base = { firma: 'save', via: 'ventana', sesion: 'ses-a', destino: 'ses-a', resumen: 'guardar', casa, ahora: AHORA, persona: 'acme', huella: HUELLA,
    avisar: () => {}, notificar: () => {}, casaDeCuenta: () => casa, remotoConocido: false };
  const guardar = (o) => { comunes.push(o); return { ok: true }; };
  ow.firmar({ ...base, anotar: (r) => ({ ...escrito, ...r }), appendSignature: guardar });
  assert.strictEqual(comunes[0].strict, true);
  assert.strictEqual(comunes[0].gatesLine.repoPath, '/repo');
  assert.strictEqual(comunes[0].gatesLine.name, 'save-signed');
  // quien anota sin devolver el renglón, o nadie que anote: va el de firmar(), también en firme
  for (const anotar of [() => {}, undefined]) {
    ow.firmar({ ...base, anotar, appendSignature: guardar });
    const ultimo = comunes[comunes.length - 1];
    assert.strictEqual(ultimo.strict, true);
    assert.strictEqual(ultimo.gatesLine.ts, iso(AHORA));
    assert.strictEqual(ultimo.gatesLine.destino, 'ses-a');
    // si el común no se escribe, la firma no cuenta: tira
    assert.throws(() => ow.firmar({ ...base, anotar, appendSignature: () => ({ ok: false, error: 'ENOSPC' }) }), /ENOSPC/);
  }
  // de punta a punta: la firma queda en el común, los frenos la leen y gates.log no se escribe
  ow.firmar(base);
  const estado = path.dirname(log.logPath(casa));
  assert.strictEqual(fs.existsSync(path.join(estado, 'gates.log')), false);
  assert.deepStrictEqual(nombres(estado), ['save-signed']);
});

test('T13 la consola no puede borrar, mover, vaciar ni pisar el común: lo mismo que con gates.log', (t) => {
  // con barras comunes, como se escribe en Git Bash: sin comillas, bash se come la barra invertida y nombraría otro archivo
  const dir = fs.realpathSync(carpeta(t)).split(path.sep).join('/');
  const otro = `${dir}/otro.jsonl`;
  escribir(dir, 'otro.jsonl', [{}]);
  escribir(dir, 'signatures.jsonl', [filaNueva(firmado('save', AHORA))]);
  escribir(dir, 'gates.log', [{}]);
  const { constanciasTocadas } = require(path.join(LIB, 'bash-gate-records.js'));
  const { marcadoresTocados } = require(path.join(LIB, 'bash-gate-commands.js'));
  const { extractWriteTargets } = require(path.join(LIB, 'bash-gate-targets.js'));
  const frena = (cmd) => constanciasTocadas(cmd, dir, dir).length > 0 || marcadoresTocados(cmd, dir, dir).length > 0
    // la ruta entera, no sólo el nombre: una que llega rota también termina en gates.log
    || [...extractWriteTargets(cmd)].some((w) => ['signatures.jsonl', 'gates.log'].some((n) => path.normalize(w) === path.join(dir, n)));
  const casos = [(f) => `rm ${f}`, (f) => `rm -f '${f}'`, (f) => `unlink ${f}`, (f) => `mv ${f} ${otro}.b`, (f) => `mv ${otro} ${f}`, (f) => `cp ${otro} ${f}`,
    (f) => `truncate -s 0 ${f}`, (f) => `: > ${f}`, (f) => `cat ${otro} > ${f}`, (f) => `tee ${f} < ${otro}`, (f) => `dd if=${otro} of=${f}`, (f) => `sed -i '' d ${f}`,
    (f) => `D=${dir}; rm "$D/${path.basename(f)}"`, (f) => `bash <(echo "rm ${f}")`,
    // y entre comillas, la ruta como la da el sistema: en Windows, con barras invertidas
    (f) => `sed -i '' d '${path.normalize(f)}'`, (f) => `rm '${path.normalize(f)}'`];
  for (const archivo of ['gates.log', 'signatures.jsonl']) {
    for (const caso of casos) assert.ok(frena(caso(`${dir}/${archivo}`)), `no frenó: ${caso(archivo)}`);
  }
  // leerlo sigue pasando
  assert.strictEqual(frena(`grep save ${dir}/signatures.jsonl`), false);
});

test('T14 el portón del camino corto: una firma de más de 4 MB atrás en gates.log no cuenta', (t) => {
  const firma = firmado('adhoc-lane', AHORA, { destino: 'ses-c' });
  const relleno = texto(Array.from({ length: 20000 }, () => ({ ts: iso(AHORA + 60000), name: 'relleno', status: 'ok', detalle: 'x'.repeat(200) })));
  for (const [caso, gates, comun] of [['de antes', texto([firma]), []], ['de ahora', '', [filaNueva(firma, 0)]]]) {
    const dir = carpeta(t);
    if (comun.length) escribir(dir, 'signatures.jsonl', comun);
    fs.writeFileSync(path.join(dir, 'gates.log'), gates);
    assert.ok(gateIo.adhocFirmado(dir, 'ses-c', { firmadaEn: iso(AHORA + 30000) }), caso);
    fs.appendFileSync(path.join(dir, 'gates.log'), relleno);
    assert.strictEqual(gateIo.adhocFirmado(dir, 'ses-c', { firmadaEn: iso(AHORA + 30000) }), null, caso);
  }
});

test('T15 entre los pasos de gates.log, cada firma queda en su lugar aunque la hora diga otra cosa', (t) => {
  const dir = carpeta(t);
  // la firma va primero en el archivo, con una hora mayor que el renglón que la sigue
  const firma = firmado('extra-round', AHORA + 86400000, { story: '9', iter: 3 });
  const lanzada = { ts: iso(AHORA), name: 'plan-review-launch', status: 'ok', story: '9' };
  escribir(dir, 'gates.log', [firma, lanzada]);
  const orden = () => log.bitacoraConSucesos(dir, { tipos: ['signature'] }).renglones.map((o) => o.name);
  assert.deepStrictEqual(orden(), ['extra-round-signed', 'plan-review-launch']);
  // una de ahora, entre dos lanzamientos, con la hora unos segundos corrida; la de antes, sin su par, ya no da permiso
  const largo = fs.statSync(path.join(dir, 'gates.log')).size;
  sumar(dir, 'signatures.jsonl', [filaNueva(firmado('extra-round', AHORA - 5000, { story: '9', iter: 4 }), largo)]);
  sumar(dir, 'gates.log', [{ ...lanzada, name: 'otra-lanzada' }]);
  assert.deepStrictEqual(orden(), ['plan-review-launch', 'extra-round-signed', 'otra-lanzada']);
  // la misma, con gates.log vaciado y vuelto a crecer con pasos de después: no contesta ninguno de esos pasos
  escribir(dir, 'gates.log', Array.from({ length: 9 }, () => ({ ...lanzada, ts: iso(AHORA + 3600000) })));
  assert.strictEqual(orden()[0], 'extra-round-signed');
});

// 🔴 Falla con: una firma convertida que se ubica por el byte que tenía, en un gates.log que ya es otro.
test('T21 una firma convertida cuyo renglón ya no está en gates.log va antes de todos los pasos nuevos', (t) => {
  const dir = carpeta(t);
  const paso = (ms) => ({ ts: iso(ms), name: 'plan-review-launch', status: 'ok', story: '9' });
  const orden = () => log.bitacoraConSucesos(dir, { tipos: ['signature'] }).renglones.map((o) => o.name);
  escribir(dir, 'gates.log', [...Array.from({ length: 5 }, () => paso(AHORA - 60000)), firmado('extra-round', AHORA, { story: '9', iter: 3 })]);
  assert.strictEqual(orden()[5], 'extra-round-signed');
  escribir(dir, 'gates.log', Array.from({ length: 9 }, () => paso(AHORA + 1000)));
  assert.deepStrictEqual(orden().slice(0, 2), ['extra-round-signed', 'plan-review-launch']);
});

test('T16 la conversión pasa cada firma una sola vez, sin tomar el candado cuando no hay ninguna nueva', (t) => {
  const dir = carpeta(t);
  const a = firmado('save', AHORA - 2000);
  const b = firmado('critical-waiver', AHORA - 1000);
  escribir(dir, 'gates.log', [a, { ts: iso(AHORA), name: 'otra-cosa', status: 'ok' }]);
  vistas(dir);
  const [c] = leidos(dir, 'signatures.jsonl');
  // una versión anterior no la toma por una firma suya: no lleva `v`, y `signature` es el renglón entero
  assert.strictEqual(c.event, 'signature');
  assert.strictEqual(c.v, undefined);
  assert.deepStrictEqual(c.signature, a);
  assert.strictEqual(c.gates_at, Buffer.byteLength(texto([a])));
  // gates.log crece con otros pasos: con el candado tomado por otro, la lectura no espera
  const candado = path.join(dir, 'signatures-converted.lock');
  fs.writeFileSync(candado, '');
  sumar(dir, 'gates.log', [{ ts: iso(AHORA), name: 'un-paso', status: 'ok' }]);
  assert.deepStrictEqual(vistas(dir), [a]);
  fs.rmSync(candado);
  sumar(dir, 'gates.log', [b]);
  assert.deepStrictEqual(vistas(dir), [a, b]);
  // sin la marca se relee desde el principio, y nada se repite
  fs.rmSync(path.join(dir, log.MARCA));
  assert.deepStrictEqual(vistas(dir), [a, b]);
  assert.strictEqual(leidos(dir, 'signatures.jsonl').length, 2);
  assert.strictEqual(fs.existsSync(candado), false);
});

// 🔴 Falla con: `soloLeer` convierte, o contesta otra cosa que la lectura que convierte.
test('T22 los lectores del salteo sólo leen: ven lo que falta convertir y no escriben en la casa de la cuenta', (t) => {
  const casa = carpeta(t);
  const dir = require(path.join(LIB, 'state-dir.js')).stateDir(casa);
  fs.mkdirSync(dir, { recursive: true });
  const salteo = firmado('adversarial-skip', AHORA - 60000, { huella: 'h1' });
  escribir(dir, 'gates.log', [salteo, firmado('save', AHORA - 50000)]);
  const antes = fs.readdirSync(dir);
  const leidas = log.firmas(dir, { soloLeer: true });
  assert.deepStrictEqual(leidas.firmas.map((f) => f.renglon.name), ['adversarial-skip-signed', 'save-signed']);
  for (const f of ['adversarial-skip', 'atdd-skip']) {
    // con una constancia en la carpeta llega a mirar el registro; sin ninguna contesta antes
    fs.writeFileSync(path.join(casa, `${f}s.jsonl`), '{}\n');
    assert.match(require(path.join(LIB, `${f}.js`)).vigente({ story: '1.1', carpeta: casa, ejecucion: iso(AHORA), casa }).motivo, /^la constancia no vale/);
  }
  assert.deepStrictEqual(fs.readdirSync(dir), antes, 'ni el común, ni la marca, ni el candado');
  // convertido, contesta lo mismo y una sola vez, con las dos lecturas
  assert.deepStrictEqual(log.firmas(dir), leidas);
  assert.deepStrictEqual(log.firmas(dir, { soloLeer: true }), leidas);
});

test('T17 con el común ilegible, las vueltas extra usan las firmas que gates.log tiene de antes', (t) => {
  const dir = carpeta(t);
  escribir(dir, 'gates.log', [firmado('extra-round', AHORA, { story: '8', iter: 2, destino: 'ses-b' }), { ts: iso(AHORA + 10), name: 'extra-round', status: 'ok', story: '8', iter: 2 }]);
  fs.mkdirSync(path.join(dir, 'signatures.jsonl'));
  assert.deepStrictEqual(rounds.extras({ stateDir: dir, story: '8' }).map((g) => g.destino), ['ses-b']);
});

test('T18 con un registro ilegible, el dueño cuenta como presente, y se dice', (t) => {
  for (const roto of ['signatures.jsonl', 'gates.log']) {
    const dir = carpeta(t);
    fs.mkdirSync(path.join(dir, roto));
    fs.writeFileSync(path.join(dir, away.TYPED_FILE), JSON.stringify({ at: iso(AHORA - 86400000), origen: 'cuadro' }));
    assert.strictEqual(away.ultimaFirmaDelDueno(dir, { ahora: AHORA }), AHORA, roto);
    const s = away.status({ estado: dir, ahora: AHORA, minutes: 10, otras: false });
    assert.strictEqual(s.away, false, roto);
    assert.match(s.problem, new RegExp(roto.replace('.', '\\.')));
  }
});

test('T19 a quien una firma le quita permiso, un común que perdió renglones le tira; un renglón de firma roto, si es estricto', (t) => {
  const dir = carpeta(t);
  escribir(dir, 'gates.log', [firmado('critical-waiver', AHORA)]);
  assert.deepStrictEqual(nombres(dir, { cualquiera: true }), ['critical-waiver-signed']);
  fs.writeFileSync(path.join(dir, 'signatures.jsonl'), '');
  assert.throws(() => log.firmas(dir, { cualquiera: true }), (e) => e.code === 'EINTEGRIDAD' && e.archivo === 'signatures.jsonl');
  const otro = carpeta(t);
  escribir(otro, 'gates.log', ['{"name":"critical-waiver-signed","sta', firmado('save', AHORA)]);
  // dos veces: la segunda ya lee lo convertido
  for (let i = 0; i < 2; i++) {
    assert.throws(() => log.firmas(otro, { estricto: true, cualquiera: true }), /renglón de firma que no se lee/);
    assert.deepStrictEqual(nombres(otro), ['save-signed']);
  }
});

test('T20 emparejada, el contenido es el de gates.log: un común con otra historia o vuelta no lo cambia', (t) => {
  const dir = carpeta(t);
  const firma = firmado('extra-round', AHORA, { story: '5', iter: 3 });
  const otra = filaV2(firma);
  otra.detail = { ...otra.detail, story: '6', iter: 9 };
  escribir(dir, 'gates.log', [firma]);
  escribir(dir, 'signatures.jsonl', [otra]);
  for (const opciones of [{}, { cualquiera: true }]) assert.deepStrictEqual(vistas(dir, opciones), [firma], JSON.stringify(opciones));
});
