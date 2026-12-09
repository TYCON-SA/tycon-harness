'use strict';
/*
 * office-board-migrate.test.js — `board.js migrate-to-site`: el tablero de la máquina sube al sitio en partes de menos
 * de 64 KB, el sitio lo arma aparte, la máquina compara y recién ahí confirma (historia 8.341).
 *
 * T14 Migrate_EnPartes_MenosDe64KB        T15 Migrate_FaltaUnaParte_NoPrende
 * T16 Migrate_NoCoincide_NoConfirma       T17 Migrate_FilaConClaveDeMas_NoManda
 * T18 Migrate_SitioConTablero_NoPisa      T19 Migrate_LocalQuedaComoEstaba
 * T20 Migrate_DesdeLaCopia                T25 Migrate_DesdeLaCopia_ContadorNoBaja
 *
 * El sitio de prueba es un servidor HTTP en memoria con el tablero real del sitio (scripts/site/shared-board.js).
 *
 * stable-data: el reloj sólo fecha la copia de la máquina y lo que el sitio anota «ahora»; ninguna prueba depende del día.
 */
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

process.env.TYCON_TEST_RUN = '1';
const ROOT = path.resolve(__dirname, '..', '..');
const OFFICE = path.join(ROOT, 'scripts', 'tools', 'office');
const F = require(path.join(OFFICE, 'fields.js'));
const SL = require(path.join(OFFICE, 'site-link.js'));
const SB = require(path.join(ROOT, 'scripts', 'site', 'shared-board.js'));
const BR = require(path.join(OFFICE, 'board-remote.js'));

const ZONA = 'America/Argentina/Buenos_Aires';
const TOPE = F.MAX_MESSAGE_BYTES;
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const leerJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const coord = (sdir, f) => path.join(sdir, 'coordination', f);
const delSitio = (s, f) => path.join(s.dataDir, 'board', f);
const texto = (v) => `${JSON.stringify(v, null, 2)}\n`;

async function sitioDePrueba({ ahora = Date.now } = {}) {
  const claves = new Map();
  const s = { dataDir: tmp('sitio-'), modo: null, alterar: null, vistos: [], tamanios: [] };
  s.tablero = SB.crearTableroCompartido({ dataDir: s.dataDir, ahora, log: () => {} });
  const server = http.createServer((req, res) => {
    const partes = [];
    req.on('data', (c) => partes.push(c));
    req.on('end', async () => {
      const t = Buffer.concat(partes).toString('utf8');
      s.tamanios.push(Buffer.byteLength(t));
      const con = (status, cuerpo) => { res.writeHead(status, { 'content-type': 'application/json', [F.SITE_HEADER]: '1' }); res.end(JSON.stringify(cuerpo)); };
      if (Buffer.byteLength(t) > TOPE) return con(413, { ok: false, codigo: 'grande', motivo: 'el pedido pasa de 64 KB' });
      const cuerpo = JSON.parse(t);
      const m = typeof s.modo === 'function' ? s.modo(cuerpo) : s.modo;
      if (m === 'caido') { req.socket.destroy(); return; }
      const k = claves.get(req.headers[F.BOARD_HEADERS.key]);
      const firma = Buffer.from(String(req.headers[F.BOARD_HEADERS.signature] || ''), 'base64');
      if (!k || !crypto.verify(null, Buffer.from(F.boardSignedText(s.base, Number(req.headers[F.BOARD_HEADERS.time]), F.bodyHash(t))), crypto.createPublicKey(k.privateKey), firma)) return con(401, { ok: false, codigo: 'firma', motivo: 'la firma no vale' });
      s.vistos.push(cuerpo);
      let r = await s.tablero.atender(cuerpo, { persona: k.persona, maquina: k.maquina, huella: req.headers[F.BOARD_HEADERS.key] });
      if (s.alterar) r = s.alterar(cuerpo, r) || r;
      con(r.status, r.cuerpo);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  s.base = `http://127.0.0.1:${server.address().port}`;
  s.registrar = (key, quien) => claves.set(key.fingerprint, { ...quien, privateKey: key.privateKey });
  s.cerrar = () => new Promise((r) => server.close(r));
  s.comandos = (c) => s.vistos.filter((x) => x.comando === c);
  return s;
}

function maquina(sitio, { nombre = 'maquina-a', persona = 'dev.a@acme.example' } = {}) {
  const sdir = tmp('maquina-');
  const k = SL.ensureKey(sdir);
  SL.writeLinkState(sdir, 'aprobada');
  sitio.registrar(k, { persona, maquina: nombre });
  return sdir;
}

/** El tablero local de una máquina, escrito como lo escribe board-core. */
function tableroLocal(sdir, { filas, ultimo, fotos = {}, hechos = [], meta = null }) {
  fs.mkdirSync(path.join(sdir, 'coordination'), { recursive: true });
  const t = texto({ pendientes: filas, ...(meta ? { meta } : {}) });
  fs.writeFileSync(coord(sdir, 'tablero.json'), t);
  fs.writeFileSync(coord(sdir, 'tablero-huella.json'), JSON.stringify({ sha: crypto.createHash('sha256').update(t).digest('hex') }));
  fs.writeFileSync(coord(sdir, 'tablero-numeros.json'), texto({ ultimo, dados: Object.fromEntries(filas.filter((r) => r.id).map((r) => [r.id, r.titulo])) }));
  fs.writeFileSync(coord(sdir, 'tablero-fotos.json'), texto(fotos));
  fs.writeFileSync(coord(sdir, 'tablero-hechos.json'), texto(hechos));
}

async function correr(sdir, site, argv, opts = {}) {
  const lines = [];
  const code = await BR.run([...argv, '--state-dir', sdir], { site, zona: ZONA, out: (l) => lines.push(l), err: (l) => lines.push(l), pausa: async () => {}, ...opts });
  return { code, lines, texto: lines.join('\n') };
}

const filas = (n, { desde = 1 } = {}) => Array.from({ length: n }, (_, i) => ({ id: `T-${desde + i}`, titulo: `Tarea «${desde + i}» con "comillas" y \\barras\\ — acentos áéíóú`, estado: 'sin-empezar', grupo: 'Hoy', alta: '2026-12-01', nota: 'ñ'.repeat(40) }));

test('T14 Migrate_EnPartes_MenosDe64KB @story-8.341 @ac-12', async () => {
  const sitio = await sitioDePrueba();
  try {
    const m = maquina(sitio);
    const fotos = {};
    for (let i = 0; i < 400; i += 1) fotos[new Date(Date.UTC(2025, 0, 1) + i * 86400000).toISOString().slice(0, 10)] = { filas: 30, tareas: 30, altas: 1, cierres: 1, hora: '2026-12-01T10:00' };
    const hechos = Array.from({ length: 2000 }, (_, i) => ({ id: `T-${(i % 30) + 1}`, tipo: 'curso', clave: `sesion:${i} «acento»`, hora: '2026-12-01T10:00', anotado: '2026-12-01T13:00:00.000Z' }));
    tableroLocal(m, { filas: filas(30), ultimo: 368, fotos, hechos, meta: { teToca: ['Firmar «algo»'] } });
    const r = await correr(m, sitio.base, ['migrate-to-site']);
    assert.strictEqual(r.code, 0, r.texto);
    assert.ok(sitio.comandos('migrar-parte').length > 1, 'en varias partes');
    for (const b of sitio.tamanios) assert.ok(b < TOPE, `cada pedido de menos de 64 KB (${b})`);
    // el sitio queda con lo mismo, byte por byte
    for (const [loc, sit] of [['tablero.json', 'tablero.json'], ['tablero-numeros.json', 'tablero-numeros.json'], ['tablero-fotos.json', 'tablero-fotos.json'], ['tablero-hechos.json', 'tablero-hechos.json']]) {
      assert.strictEqual(fs.readFileSync(delSitio(sitio, sit), 'utf8'), fs.readFileSync(coord(m, loc), 'utf8'), sit);
    }
    assert.strictEqual(leerJson(delSitio(sitio, 'estado.json')).ultimo, 368);
    // prende el modo compartido
    assert.strictEqual((await correr(m, sitio.base, ['check'])).code, 0);
    assert.strictEqual(BR.leerCopia(m).compartido, true);
    assert.strictEqual(BR.leerCopia(m).proximo, 'T-369');
  } finally { await sitio.cerrar(); }
});

test('T15 Migrate_FaltaUnaParte_NoPrende @story-8.341 @ac-13', async () => {
  let ahora = Date.UTC(2026, 11, 5, 13, 0);
  const dataDir = tmp('sitio-');
  const tb = SB.crearTableroCompartido({ dataDir, ahora: () => ahora, log: () => {} });
  const quien = { persona: 'dev.a@acme.example', maquina: 'maquina-a', huella: 'a'.repeat(64) };
  const t = texto({ pendientes: [{ id: 'T-1', titulo: 'Una', estado: 'curso' }] });
  const n = texto({ ultimo: 1, dados: {} });
  const sha = (x) => crypto.createHash('sha256').update(x).digest('hex');
  const indice = { tablero: { sha256: sha(t), bytes: Buffer.byteLength(t) }, numeros: { sha256: sha(n), bytes: Buffer.byteLength(n) } };
  const parte = (id, nn, archivo, trozo, extra = {}) => tb.atender({ comando: 'migrar-parte', zona: ZONA, pedido: `${id}-${nn}`, id, n: nn, total: 2, archivo, trozo, huella: sha(trozo), ...(nn === 1 ? { indice } : {}), ...extra }, quien);
  // la parte 2 no llega
  assert.strictEqual((await parte('m1', 1, 'tablero', t)).status, 200);
  const falta = await tb.atender({ comando: 'migrar-armar', zona: ZONA, pedido: 'a1', id: 'm1' }, quien);
  assert.notStrictEqual(falta.status, 200);
  assert.match(falta.cuerpo.motivo, /falta la parte 2/);
  // otra con la huella cambiada
  const cambiada = await parte('m2', 2, 'numeros', n, { huella: 'f'.repeat(64) });
  assert.notStrictEqual(cambiada.status, 200);
  assert.match(cambiada.cuerpo.motivo, /huella/);
  assert.strictEqual((await tb.atender({ comando: 'read', zona: ZONA }, quien)).cuerpo.codigo, 'sin_tablero', 'no prende nada');
  // la repetición desde cero sale bien
  assert.strictEqual((await parte('m3', 1, 'tablero', t)).status, 200);
  assert.strictEqual((await parte('m3', 2, 'numeros', n)).status, 200);
  const armado = await tb.atender({ comando: 'migrar-armar', zona: ZONA, pedido: 'a3', id: 'm3' }, quien);
  assert.strictEqual(armado.status, 200, JSON.stringify(armado.cuerpo));
  // las partes de una migración sin terminar se borran a las 24 h
  ahora += 25 * 3600 * 1000;
  await parte('m4', 1, 'tablero', t);
  const restantes = fs.readdirSync(path.join(dataDir, 'board')).filter((x) => x.startsWith('migracion-'));
  assert.deepStrictEqual(restantes, ['migracion-m4'], 'las viejas se borraron');
});

test('T16 Migrate_NoCoincide_NoConfirma @story-8.341 @ac-12 @ac-14', async () => {
  const sitio = await sitioDePrueba();
  try {
    const m = maquina(sitio);
    tableroLocal(m, { filas: filas(3), ultimo: 3 });
    // el sitio pierde una fila al armar
    sitio.alterar = (c, r) => (c.comando === 'migrar-armar' && r.cuerpo.filas ? { ...r, cuerpo: { ...r.cuerpo, filas: r.cuerpo.filas.slice(1) } } : r);
    const r = await correr(m, sitio.base, ['migrate-to-site']);
    assert.strictEqual(r.code, 2, r.texto);
    assert.match(r.texto, /no coincide/);
    assert.strictEqual(sitio.comandos('migrar-confirmar').length, 0, 'no confirma');
    assert.ok(!fs.existsSync(delSitio(sitio, 'tablero.json')), 'el sitio sigue sin tablero');
    // sin la confirmación (se corta), tampoco
    sitio.alterar = null;
    sitio.modo = (c) => (c.comando === 'migrar-confirmar' ? 'caido' : null);
    assert.strictEqual((await correr(m, sitio.base, ['migrate-to-site'])).code, 2);
    assert.ok(!fs.existsSync(delSitio(sitio, 'tablero.json')));
    // la repetición sale bien
    sitio.modo = null;
    const ok = await correr(m, sitio.base, ['migrate-to-site']);
    assert.strictEqual(ok.code, 0, ok.texto);
    assert.ok(fs.existsSync(delSitio(sitio, 'tablero.json')));
  } finally { await sitio.cerrar(); }
});

test('T17 Migrate_FilaConClaveDeMas_NoManda @story-8.341 @ac-15', async () => {
  const sitio = await sitioDePrueba();
  try {
    const m = maquina(sitio);
    tableroLocal(m, { filas: [...filas(2), { id: 'T-3', titulo: 'Con de más', estado: 'curso', ejecutar: 'algo' }], ultimo: 3 });
    const r = await correr(m, sitio.base, ['migrate-to-site']);
    assert.strictEqual(r.code, 2);
    assert.match(r.texto, /Con de más/);
    assert.match(r.texto, /ejecutar/);
    assert.strictEqual(sitio.vistos.filter((c) => /^migrar-/.test(c.comando)).length, 0, 'no manda nada');
  } finally { await sitio.cerrar(); }
});

test('T18 Migrate_SitioConTablero_NoPisa @story-8.341 @ac-16', async () => {
  const sitio = await sitioDePrueba();
  try {
    const a = maquina(sitio);
    tableroLocal(a, { filas: filas(2), ultimo: 2 });
    assert.strictEqual((await correr(a, sitio.base, ['migrate-to-site'])).code, 0);
    const antes = fs.readFileSync(delSitio(sitio, 'tablero.json'), 'utf8');
    const b = maquina(sitio, { nombre: 'maquina-b', persona: 'dev.b@acme.example' });
    tableroLocal(b, { filas: filas(5), ultimo: 5 });
    const r = await correr(b, sitio.base, ['migrate-to-site']);
    assert.strictEqual(r.code, 2);
    assert.match(r.texto, /dev\.a@acme\.example/);
    assert.match(r.texto, /maquina-a/);
    assert.match(r.texto, /\d{4}-\d\d-\d\d/);
    assert.strictEqual(fs.readFileSync(delSitio(sitio, 'tablero.json'), 'utf8'), antes, 'el sitio no cambia');
  } finally { await sitio.cerrar(); }
});

test('T19 Migrate_LocalQuedaComoEstaba @story-8.341 @ac-17', async () => {
  const sitio = await sitioDePrueba();
  try {
    const m = maquina(sitio);
    tableroLocal(m, { filas: filas(4), ultimo: 4 });
    const t = fs.readFileSync(coord(m, 'tablero.json'));
    const h = fs.readFileSync(coord(m, 'tablero-huella.json'));
    assert.strictEqual((await correr(m, sitio.base, ['migrate-to-site'])).code, 0);
    await correr(m, sitio.base, ['add', 'corto=c', 'titulo=Después', 'estado=sin-empezar']);
    assert.ok(fs.readFileSync(coord(m, 'tablero.json')).equals(t), 'el tablero local byte por byte');
    assert.ok(fs.readFileSync(coord(m, 'tablero-huella.json')).equals(h), 'su huella también');
    const marca = leerJson(coord(m, 'tablero-migrado.json'));
    assert.match(marca.marca, /^migrado al sitio el \d{4}-\d\d-\d\d, por dev\.a@acme\.example desde maquina-a$/);
    const copias = fs.readdirSync(path.join(m, 'coordination', 'board-backups'));
    assert.ok(copias.some((c) => fs.readFileSync(path.join(m, 'coordination', 'board-backups', c)).equals(t)), 'una copia en board-backups');
  } finally { await sitio.cerrar(); }
});

/** Una máquina con la copia del tablero del sitio, como la deja una lectura. */
function conCopia(sitio, { filasCopia, proximo }) {
  const m = maquina(sitio);
  BR.escribirCopia(m, { compartido: true, site: sitio.base, hora: Date.now(), filas: filasCopia, proximo, teToca: [], hechos: [], fotos: {} });
  return m;
}

test('T20 Migrate_DesdeLaCopia @story-8.341 @ac-18', async () => {
  const sitio = await sitioDePrueba();
  try {
    fs.mkdirSync(path.join(sitio.dataDir, 'board'), { recursive: true });
    fs.writeFileSync(delSitio(sitio, 'estado.json'), JSON.stringify({ hubo: true, ultimo: 3 }));
    const m = conCopia(sitio, { filasCopia: filas(3), proximo: 'T-4' });
    assert.match((await correr(m, sitio.base, ['check'])).texto, /perdió el tablero/);
    const r = await correr(m, sitio.base, ['migrate-to-site', '--from-copy']);
    assert.strictEqual(r.code, 0, r.texto);
    assert.ok(sitio.comandos('migrar-parte').length >= 1, 'en partes');
    assert.deepStrictEqual(leerJson(delSitio(sitio, 'tablero.json')).pendientes.map((x) => x.id), ['T-1', 'T-2', 'T-3']);
  } finally { await sitio.cerrar(); }
});

test('T25 Migrate_DesdeLaCopia_ContadorNoBaja @story-8.341 @ac-18 @ac-3', async () => {
  const sitio = await sitioDePrueba();
  try {
    fs.mkdirSync(path.join(sitio.dataDir, 'board'), { recursive: true });
    fs.writeFileSync(delSitio(sitio, 'estado.json'), JSON.stringify({ hubo: true, ultimo: 40 }));
    const m = conCopia(sitio, { filasCopia: [...filas(2), ...filas(1, { desde: 52 })], proximo: 'T-41' });
    const r = await correr(m, sitio.base, ['migrate-to-site', '--from-copy']);
    assert.strictEqual(r.code, 0, r.texto);
    assert.strictEqual(leerJson(delSitio(sitio, 'tablero-numeros.json')).ultimo, 52);
    assert.strictEqual((await sitio.tablero.atender({ comando: 'read', zona: ZONA }, { persona: 'x', maquina: 'x', huella: 'x' })).cuerpo.proximo, 'T-53');
  } finally { await sitio.cerrar(); }
  // con T-60 anotado en el sitio, rechaza
  const otro = await sitioDePrueba();
  try {
    fs.mkdirSync(path.join(otro.dataDir, 'board'), { recursive: true });
    fs.writeFileSync(delSitio(otro, 'estado.json'), JSON.stringify({ hubo: true, ultimo: 60 }));
    const m = conCopia(otro, { filasCopia: [...filas(2), ...filas(1, { desde: 52 })], proximo: 'T-41' });
    const r = await correr(m, otro.base, ['migrate-to-site', '--from-copy']);
    assert.strictEqual(r.code, 2, r.texto);
    assert.match(r.texto, /T-60|60/);
    assert.ok(!fs.existsSync(delSitio(otro, 'tablero.json')));
  } finally { await otro.cerrar(); }
});

test('T30 Migrate_Topes_NoLlenaElDisco @story-8.341 @ac-12', async () => {
  const dataDir = tmp('sitio-');
  const tb = SB.crearTableroCompartido({ dataDir, log: () => {} });
  const quien = { persona: 'dev.a@acme.example', maquina: 'maquina-a', huella: 'a'.repeat(64) };
  const sha = (x) => crypto.createHash('sha256').update(x).digest('hex');
  const t = 'x';
  const parte = (id, indice) => tb.atender({ comando: 'migrar-parte', zona: ZONA, pedido: `${id}-1`, id, n: 1, total: 2, archivo: 'tablero', trozo: t, huella: sha(t), indice }, quien);
  // un índice que declara más que el tope no entra
  const grande = await parte('g1', { tablero: { sha256: sha(t), bytes: 64 * 1024 * 1024 } });
  assert.strictEqual(grande.status, 413);
  assert.match(grande.cuerpo.motivo, /tope/);
  // a lo sumo 3 migraciones abiertas a la vez, de claves distintas
  const chico = { tablero: { sha256: sha(t), bytes: 1 } };
  const de = (c) => ({ ...quien, huella: c.repeat(64) });
  const parteDe = (id, q) => tb.atender({ comando: 'migrar-parte', zona: ZONA, pedido: `${id}-1`, id, n: 1, total: 2, archivo: 'tablero', trozo: t, huella: sha(t), indice: chico }, q);
  for (const [id, c] of [['a1', 'a'], ['a2', 'b'], ['a3', 'c']]) assert.strictEqual((await parteDe(id, de(c))).status, 200);
  const cuarta = await parteDe('a4', de('d'));
  assert.strictEqual(cuarta.status, 429);
  assert.strictEqual(cuarta.cuerpo.codigo, 'migraciones_abiertas');
  // una de las abiertas sigue recibiendo partes
  assert.strictEqual((await parteDe('a1', de('a'))).status, 200);
  // la clave que repite desde el principio deja de lado su intento anterior: no queda frenada por sí misma
  assert.strictEqual((await parteDe('a5', de('a'))).status, 200, 'la misma clave, otra migración');
  const abiertas = fs.readdirSync(path.join(dataDir, 'board')).filter((x) => x.startsWith('migracion-')).sort();
  assert.deepStrictEqual(abiertas, ['migracion-a2', 'migracion-a3', 'migracion-a5']);
  for (const id of ['a6', 'a7', 'a8']) assert.strictEqual((await parteDe(id, de('b'))).status, 200, 'una clave puede reintentar sin límite');
  // un nombre que sólo existe en el prototipo («constructor», «toString») no es un archivo
  for (const archivo of ['constructor', 'toString', '__proto__']) {
    const raro = await tb.atender({ comando: 'migrar-parte', zona: ZONA, pedido: `x-${archivo}`, id: 'a1', n: 2, total: 2, archivo, trozo: t, huella: sha(t) }, quien);
    assert.strictEqual(raro.status, 422, archivo);
  }
  // y más de 400 partes no se aceptan
  const muchas = await tb.atender({ comando: 'migrar-parte', zona: ZONA, pedido: 'p', id: 'a1', n: 1, total: 401, archivo: 'tablero', trozo: t, huella: sha(t), indice: chico }, quien);
  assert.strictEqual(muchas.status, 422);
});
