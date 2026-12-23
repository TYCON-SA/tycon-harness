'use strict';
/*
 * office-board-remote.test.js — board.js contra el tablero del sitio: sitio o local, la copia, la cola sin red, los
 * choques que no pisan, los hechos de la oficina y el pronóstico en modo compartido (historia 8.341).
 *
 * El sitio de prueba es un servidor HTTP en memoria que verifica la firma de la máquina como /live/board y atiende con
 * el tablero real del sitio (scripts/site/shared-board.js) sobre una carpeta temporal. Ninguna prueba toca el tablero
 * real: cada máquina tiene su carpeta de estado y se pasa con --state-dir.
 *
 * stable-data: el reloj sólo fecha «hace un rato» (la copia, el estado del sitio, la cola); las pruebas de las 24 h
 * inyectan su hora, y ninguna depende del día.
 *
 * T1 BoardRemote_SinSitio_Local                 T2 BoardRemote_Compartido_VaAlSitio
 * T3 BoardRemote_Copia_YLocalSinEscribir        T4 StoryGate_FrenaEditarCopiaYCola
 * T5 BoardRemote_RespuestaMala_NoSeGuarda       T6 BoardRemote_SinRed_VaALaCola
 * T7 BoardRemote_Cola_CambioSobrePendiente      T8 BoardRemote_Cola_DuePorId
 * T9 BoardRemote_Cola_SeVaciaAlVolver           T10 BoardRemote_Cola_SitioNoConfirma_NoDuplica
 * T11 BoardRemote_Cola_Choque_NoPisa            T12 BoardRemote_SaveYRestoreSinRed_Fallan
 * T13 BoardRemote_ClaveDeBaja_ColaIntacta       T21 BoardRemote_PlataformasYGuia
 * T22 BoardRemote_Cola_AddRechazado_FrenaLosSuyos  T23 BoardRemote_Cola_DosProcesos_UnCandado
 * T24 BoardRemote_Sync_AlSitio_SinCola          T26 BoardRemote_Pronostico_FotosDeEstaMaquina
 * T34 BoardRemote_CaidaAlLocal_SeAvisa (T-586)      T36 Oficina_CaidaAlLocal_SeMuestra (T-586)
 * y los hallazgos de la revisión del plan: los nombres pendiente-n después de vaciar la cola, las funciones de board.js
 * en modo compartido y la lectura de la oficina con la cola adentro.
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
const B = require(path.join(OFFICE, 'board.js'));
const { ponerCarpetaPersonal } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'tests', 'lib', 'fake-home.js'));

const ZONA = 'America/Argentina/Buenos_Aires';
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const leerJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const coord = (sdir, f) => path.join(sdir, 'coordination', f);
const F1 = { id: 'T-1', titulo: 'Una tarea', estado: 'curso', grupo: 'Hoy', alta: '2026-12-01' };
const F2 = { id: 'T-2', titulo: 'Otra tarea', estado: 'sin-empezar', grupo: 'Esta semana', alta: '2026-12-01' };

/** Un tablero ya cargado en el disco del sitio. */
function sembrar(dataDir, filas = [], { ultimo = null, meta = null } = {}) {
  const b = path.join(dataDir, 'board');
  fs.mkdirSync(b, { recursive: true });
  const max = ultimo != null ? ultimo : filas.reduce((n, r) => Math.max(n, Number(String(r.id || 'T-0').slice(2))), 0);
  fs.writeFileSync(path.join(b, 'tablero.json'), `${JSON.stringify({ pendientes: filas, ...(meta ? { meta } : {}) }, null, 2)}\n`);
  fs.writeFileSync(path.join(b, 'tablero-numeros.json'), JSON.stringify({ ultimo: max, dados: Object.fromEntries(filas.map((r) => [r.id, r.titulo])) }));
  fs.writeFileSync(path.join(b, 'estado.json'), JSON.stringify({ hubo: true, ultimo: max, hora: Date.now() - 60000 }));
}
const filaDelSitio = (dataDir, id) => leerJson(path.join(dataDir, 'board', 'tablero.json')).pendientes.find((r) => r.id === id);
const filasDelSitio = (dataDir) => leerJson(path.join(dataDir, 'board', 'tablero.json')).pendientes;

/**
 * El sitio de prueba: verifica la firma como /live/board y atiende con el tablero del sitio. `modo` cambia lo que contesta
 * (un frente caído, un sitio viejo, un 503…); `alterar(cuerpo, respuesta)` cambia una respuesta ya atendida.
 */
async function sitioDePrueba({ dataDir = tmp('sitio-'), conDisco = true, fsp } = {}) {
  const claves = new Map();
  const s = { dataDir, modo: null, alterar: null, cortes: 0, vistos: [], tamanios: [], tablero: null };
  s.usar = (o = {}) => { s.tablero = SB.crearTableroCompartido({ dataDir: conDisco ? dataDir : null, log: () => {}, ...o }); };
  s.usar(fsp ? { fsp } : {});
  const server = http.createServer((req, res) => {
    const partes = [];
    req.on('data', (c) => partes.push(c));
    req.on('end', async () => {
      const texto = Buffer.concat(partes).toString('utf8');
      s.tamanios.push(Buffer.byteLength(texto));
      const sinEncabezado = (status, cuerpo = '<html>entrar</html>', extra = {}) => { res.writeHead(status, { 'content-type': 'text/html', ...extra }); res.end(cuerpo); };
      const con = (status, cuerpo, extra = {}) => { res.writeHead(status, { 'content-type': 'application/json', [F.SITE_HEADER]: '1', ...extra }); res.end(cuerpo ? JSON.stringify(cuerpo) : ''); };
      let cuerpo = null;
      try { cuerpo = JSON.parse(texto); } catch { /* lo rechaza abajo */ }
      const m = typeof s.modo === 'function' ? s.modo(cuerpo) : s.modo;
      if (m === 'caido') { req.socket.destroy(); return; }
      if (m === 'html200') return sinEncabezado(200);
      if (m === '302') return sinEncabezado(302, '', { location: '/entrar' });
      if (m === '502') return sinEncabezado(502, 'bad gateway');
      if (m === '429') return sinEncabezado(429, 'demasiados');
      if (m === '404centro') return con(404, null);
      if (m === '503') return con(503, { ok: false, codigo: 'cargando', motivo: 'el sitio está cargando' }, { 'retry-after': '1' });
      if (m === '401candado') return sinEncabezado(401, '', { 'www-authenticate': 'Bearer realm="candado"' });
      if (m === '302candado') return sinEncabezado(302, '', { location: '/.auth/login/aad?post_login_redirect_uri=/live/board' });
      if (m === '302otro') return sinEncabezado(302, '', { location: 'https://equipo.acceso.example/entrar' });
      if (m === '401hora') return con(401, { ok: false, codigo: 'hora', motivo: 'la hora del pedido difiere en más de 5 minutos de la del sitio' });
      const huella = req.headers[F.BOARD_HEADERS.key];
      const k = claves.get(huella);
      if (!k) return con(401, { ok: false, codigo: 'clave_desconocida', motivo: 'no conozco la clave' });
      const hora = Number(req.headers[F.BOARD_HEADERS.time]);
      const firma = Buffer.from(String(req.headers[F.BOARD_HEADERS.signature] || ''), 'base64');
      const valida = crypto.verify(null, Buffer.from(F.boardSignedText(s.base, hora, F.bodyHash(texto))), crypto.createPublicKey(k.privateKey), firma);
      if (!valida) return con(401, { ok: false, codigo: 'firma', motivo: 'la firma no vale' });
      if (!cuerpo) return con(400, { ok: false, codigo: 'cuerpo', motivo: 'el cuerpo no es JSON' });
      s.vistos.push(cuerpo);
      let r = await s.tablero.atender(cuerpo, { persona: k.persona, maquina: k.maquina, huella });
      if (s.alterar) r = s.alterar(cuerpo, r) || r;
      if (m === 'cortar' && s.cortes > 0) { s.cortes -= 1; req.socket.destroy(); return; }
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

/**
 * El mismo sitio de prueba, pero en un hilo aparte: las funciones exportadas de board.js corren board.js como proceso hijo
 * de forma sincrónica, y eso congela el hilo de la prueba. En la vida real el sitio es otro proceso; acá, otro hilo.
 */
async function sitioEnHilo({ dataDir = tmp('sitio-') } = {}) {
  const { Worker } = require('worker_threads');
  const codigo = `
    const { parentPort, workerData } = require('worker_threads');
    const http = require('http');
    const crypto = require('crypto');
    const F = require(workerData.fields);
    const SB = require(workerData.board);
    const claves = new Map();
    const tablero = SB.crearTableroCompartido({ dataDir: workerData.dataDir, log: () => {} });
    let base = '';
    const server = http.createServer((req, res) => {
      const partes = [];
      req.on('data', (c) => partes.push(c));
      req.on('end', async () => {
        const texto = Buffer.concat(partes).toString('utf8');
        const con = (status, cuerpo) => { res.writeHead(status, { 'content-type': 'application/json', [F.SITE_HEADER]: '1' }); res.end(JSON.stringify(cuerpo)); };
        const huella = req.headers[F.BOARD_HEADERS.key];
        const k = claves.get(huella);
        if (!k) return con(401, { ok: false, codigo: 'clave_desconocida', motivo: 'no conozco la clave' });
        const firma = Buffer.from(String(req.headers[F.BOARD_HEADERS.signature] || ''), 'base64');
        if (!crypto.verify(null, Buffer.from(F.boardSignedText(base, Number(req.headers[F.BOARD_HEADERS.time]), F.bodyHash(texto))), crypto.createPublicKey(k.privateKey), firma)) return con(401, { ok: false, codigo: 'firma', motivo: 'la firma no vale' });
        const r = await tablero.atender(JSON.parse(texto), { persona: k.persona, maquina: k.maquina, huella });
        con(r.status, r.cuerpo);
      });
    });
    parentPort.on('message', (m) => {
      if (m.registrar) { claves.set(m.registrar.fingerprint, m.registrar); parentPort.postMessage({ registrado: m.registrar.fingerprint }); }
      if (m.cerrar) server.close(() => parentPort.postMessage({ cerrado: true }));
    });
    server.listen(0, '127.0.0.1', () => { base = 'http://127.0.0.1:' + server.address().port; parentPort.postMessage({ base }); });
  `;
  const w = new Worker(codigo, { eval: true, workerData: { dataDir, fields: path.join(OFFICE, 'fields.js'), board: path.join(ROOT, 'scripts', 'site', 'shared-board.js') } });
  const esperar = (pred) => new Promise((r) => { const fn = (m) => { if (pred(m)) { w.off('message', fn); r(m); } }; w.on('message', fn); });
  const { base } = await esperar((m) => m.base);
  return {
    dataDir, base,
    registrar: (key, quien) => { const p = esperar((m) => m.registrado === key.fingerprint); w.postMessage({ registrar: { fingerprint: key.fingerprint, privateKey: key.privateKey, ...quien } }); return p; },
    cerrar: async () => { const p = esperar((m) => m.cerrado); w.postMessage({ cerrar: true }); await p; await w.terminate(); },
  };
}

/** Una máquina con su clave aprobada en el sitio. */
function maquina(sitio, { nombre = 'maquina-a', persona = 'dev.a@acme.example', estado = 'aprobada' } = {}) {
  const sdir = tmp('maquina-');
  const k = SL.ensureKey(sdir);
  SL.writeLinkState(sdir, estado);
  if (sitio) sitio.registrar(k, { persona, maquina: nombre });
  return sdir;
}

/** Corre board.js como la línea de comandos, contra `site` ('' = sin sitio). */
async function correr(sdir, site, argv, opts = {}) {
  const lines = [];
  const code = await BR.run([...argv, '--state-dir', sdir], { site, zona: ZONA, out: (l) => lines.push(l), err: (l) => lines.push(l), pausa: async () => {}, ...opts });
  return { code, lines, texto: lines.join('\n') };
}
const cola = (sdir) => BR.leerCola(sdir).renglones;

// ── Sitio o local ──────────────────────────────────────────────────────────────────────────────────────────────────

test('T1 BoardRemote_SinSitio_Local @story-8.341 @ac-1 @ac-19', async () => {
  // sin site.url: el local, como hoy
  const sola = maquina(null);
  assert.strictEqual((await correr(sola, '', ['add', 'corto=c', 'titulo=Local', 'estado=sin-empezar'])).code, 0);
  assert.ok(leerJson(coord(sola, 'tablero.json')).pendientes.some((r) => r.titulo === 'Local'));
  assert.match((await correr(sola, '', ['check'])).texto, /sin sitio/);

  const sitio = await sitioDePrueba();
  try {
    // un sitio viejo contesta 200 con la página de entrada o 302, sin el encabezado; uno nuevo sin centro, 404 con él
    for (const modo of ['html200', '302', '404centro']) {
      sitio.modo = modo;
      const m = maquina(sitio);
      const r = await correr(m, sitio.base, ['add', 'corto=c', 'titulo=Vieja', 'estado=sin-empezar']);
      assert.strictEqual(r.code, 0, `${modo}: ${r.texto}`);
      assert.ok(fs.existsSync(coord(m, 'tablero.json')), `${modo}: escribe el local`);
      assert.match((await correr(m, sitio.base, ['check'])).texto, /el sitio no tiene tablero/, modo);
      assert.strictEqual(cola(m).length, 0, `${modo}: nada a la cola`);
    }
    sitio.modo = null;
    // sin migrar (el sitio no tiene tablero) y la clave sin aprobar
    const sinMigrar = maquina(sitio);
    assert.strictEqual((await correr(sinMigrar, sitio.base, ['add', 'corto=c', 'titulo=Sin migrar', 'estado=sin-empezar'])).code, 0);
    assert.ok(fs.existsSync(coord(sinMigrar, 'tablero.json')));
    assert.match((await correr(sinMigrar, sitio.base, ['check'])).texto, /el sitio no tiene tablero/);
    const pendiente = maquina(sitio, { estado: 'pendiente' });
    assert.strictEqual((await correr(pendiente, sitio.base, ['add', 'corto=c', 'titulo=Espera', 'estado=sin-empezar'])).code, 0);
    assert.match((await correr(pendiente, sitio.base, ['check'])).texto, /la máquina espera la aprobación/);
  } finally { await sitio.cerrar(); }

  // un sitio sin disco
  const sinDisco = await sitioDePrueba({ conDisco: false });
  try {
    const m = maquina(sinDisco);
    assert.strictEqual((await correr(m, sinDisco.base, ['add', 'corto=c', 'titulo=Sin disco', 'estado=sin-empezar'])).code, 0);
    assert.ok(fs.existsSync(coord(m, 'tablero.json')));
    assert.match((await correr(m, sinDisco.base, ['check'])).texto, /el sitio no tiene disco/);
  } finally { await sinDisco.cerrar(); }

  // un sitio que perdió el tablero: ni local ni cola
  const perdido = await sitioDePrueba();
  try {
    fs.mkdirSync(path.join(perdido.dataDir, 'board'), { recursive: true });
    fs.writeFileSync(path.join(perdido.dataDir, 'board', 'estado.json'), JSON.stringify({ hubo: true, ultimo: 4 }));
    const m = maquina(perdido);
    for (const argv of [['add', 'corto=c', 'titulo=X', 'estado=sin-empezar'], ['set', 'T-1', 'nota=x'], ['close', 'T-1'], ['drop', 'T-1', '--reason', 'x'], ['due', 'confirm', 'abc']]) {
      const r = await correr(m, perdido.base, argv);
      assert.strictEqual(r.code, 2, `${argv[0]}: ${r.texto}`);
    }
    assert.ok(!fs.existsSync(coord(m, 'tablero.json')), 'no vuelve al local');
    assert.strictEqual(cola(m).length, 0, 'ni a la cola');
    assert.match((await correr(m, perdido.base, ['check'])).texto, /el sitio perdió el tablero: corré `board\.js migrate-to-site --from-copy`/);
  } finally { await perdido.cerrar(); }
});

test('T34 BoardRemote_CaidaAlLocal_SeAvisa @T-586', async () => {
  // T-585: el candado de la plataforma contestaba /live/board con 401 y la máquina seguía con su tablero local, callada
  const AVISO = /^⚠️ el tablero no va al sitio, uso el local: /;
  const avisos = (r) => r.lines.filter((l) => AVISO.test(l));
  const sitio = await sitioDePrueba();
  try {
    sitio.modo = '401candado';
    const m = maquina(sitio);
    const add = await correr(m, sitio.base, ['add', 'corto=c', 'titulo=Tapada', 'estado=sin-empezar']);
    assert.strictEqual(add.code, 0, add.texto);
    assert.ok(fs.existsSync(coord(m, 'tablero.json')), 'escribe el local, como antes');
    assert.strictEqual(avisos(add).length, 1, add.texto);
    assert.match(add.lines[add.lines.length - 1], /401, sin el encabezado .*: sigo con el tablero local · si es un candado delante del sitio, le falta dejar pasar \/live\/board: la receta de tu entorno trae la orden/);
    // el aviso va a la salida de error: quien lee la salida normal no lo ve mezclado
    const separado = { out: [], err: [] };
    await BR.run(['add', 'corto=c', 'titulo=Separada', 'estado=sin-empezar', '--state-dir', m], { site: sitio.base, zona: ZONA, out: (l) => separado.out.push(l), err: (l) => separado.err.push(l), pausa: async () => {} });
    assert.ok(separado.err.some((l) => AVISO.test(l)), JSON.stringify(separado));
    assert.ok(!separado.out.some((l) => AVISO.test(l)), JSON.stringify(separado));
    // un comando que falla: su error sigue primero y el aviso va último
    const mal = await correr(m, sitio.base, ['set', 'T-999', 'nota=x']);
    assert.notStrictEqual(mal.code, 0, mal.texto);
    assert.doesNotMatch(mal.lines[0], AVISO, mal.texto);
    assert.match(mal.lines[mal.lines.length - 1], AVISO);
    // el candado que contesta con una redirección a su inicio de sesión: tampoco es un sitio viejo, y nombra /live/board
    sitio.modo = '302candado';
    const m302 = maquina(sitio);
    const r302 = await correr(m302, sitio.base, ['add', 'corto=c', 'titulo=Redirigida', 'estado=sin-empezar']);
    assert.strictEqual(r302.code, 0, r302.texto);
    assert.match(r302.lines[r302.lines.length - 1], /302 al inicio de sesión de la plataforma, sin el encabezado .* · si es un candado delante del sitio, le falta dejar pasar \/live\/board/);
    // a otro dominio (el candado de un túnel, o un sitio viejo): lo dice así, con la pista
    sitio.modo = '302otro';
    const mOtro = maquina(sitio);
    const rOtro = await correr(mOtro, sitio.base, ['add', 'corto=c', 'titulo=Túnel', 'estado=sin-empezar']);
    assert.match(rOtro.lines[rOtro.lines.length - 1], /redirige a otro dominio \(302; un sitio viejo, o un candado delante, como el de un túnel\) · si es un candado delante del sitio, le falta dejar pasar \/live\/board: la receta de tu entorno trae la orden$/);
    // puede ser un candado: se dice en cada comando, y sin prometer que la prueba sin sesión lo vea
    assert.strictEqual(avisos(await correr(mOtro, sitio.base, ['backups'])).length, 1);
    assert.doesNotMatch(rOtro.texto, /check-deploy/);
    assert.doesNotMatch(r302.texto, /versión vieja/);
    // un 302 a otra página (un sitio viejo) sigue siendo el sitio viejo
    sitio.modo = '302';
    const viejo = await correr(maquina(sitio), sitio.base, ['add', 'corto=c', 'titulo=Vieja', 'estado=sin-empezar']);
    assert.match(viejo.lines[viejo.lines.length - 1], /es una versión vieja\)$/);
    sitio.modo = '401candado';
    // check ya lo decía: no se repite
    const chk = await correr(m, sitio.base, ['check']);
    assert.match(chk.texto, /el tablero es el local: el sitio no contestó como tablero \(401/);
    assert.strictEqual(avisos(chk).length, 0, chk.texto);
    // sin migrar: también cae al local, con su motivo y sin la pista del candado
    sitio.modo = null;
    const sinMigrar = maquina(sitio);
    // el proceso hijo de la oficina lo dice sin gastar el aviso del día, que es de quien corre board.js a mano
    const delHijo = await correr(sinMigrar, sitio.base, ['backups', '--no-mark']);
    assert.strictEqual(avisos(delHijo).length, 1, delHijo.texto);
    const r = await correr(sinMigrar, sitio.base, ['backups']);
    assert.strictEqual(avisos(r).length, 1, r.texto);
    assert.match(avisos(r)[0], /se migra con board\.js migrate-to-site$/);
    // es un estado que la guía da por normal: se dice una vez por día, no en cada comando
    const otraVez = await correr(sinMigrar, sitio.base, ['add', 'corto=c', 'titulo=Otra', 'estado=sin-empezar']);
    assert.strictEqual(avisos(otraVez).length, 0, otraVez.texto);
    // lo que no anda (el candado) se dice siempre
    sitio.modo = '401candado';
    assert.strictEqual(avisos(await correr(m, sitio.base, ['backups'])).length, 1);
    sitio.modo = null;

    // cuando todo anda, ningún aviso: sin sitio, la clave sin aprobar, el tablero en el sitio y, con la copia, sin red
    const sola = maquina(null);
    const pendiente = maquina(sitio, { estado: 'pendiente' });
    sembrar(sitio.dataDir, [F1]);
    const comp = maquina(sitio);
    const casos = [
      [sola, '', ['add', 'corto=c', 'titulo=Sola', 'estado=sin-empezar']],
      [pendiente, sitio.base, ['add', 'corto=c', 'titulo=Espera', 'estado=sin-empezar']],
      [comp, sitio.base, ['add', 'corto=c', 'titulo=En el sitio', 'estado=sin-empezar']],
      [comp, sitio.base, ['backups']],
    ];
    for (const [sdir, site, argv] of casos) {
      const x = await correr(sdir, site, argv);
      assert.strictEqual(x.code, 0, x.texto);
      assert.strictEqual(avisos(x).length, 0, `${argv.join(' ')}: ${x.texto}`);
    }
    sitio.modo = '401candado';
    const cola1 = await correr(comp, sitio.base, ['add', 'corto=c', 'titulo=A la cola', 'estado=sin-empezar']);
    assert.match(cola1.texto, /quedó en la cola/);
    assert.strictEqual(avisos(cola1).length, 0, cola1.texto);
  } finally { await sitio.cerrar(); }

  // la clave aprobada dice que hubo sitio: sin site.url se dice una vez por día, y un site.url que no se pudo leer, siempre
  const casa = tmp('casa-');
  const volver = ponerCarpetaPersonal(casa);
  try {
    const aprobada = maquina(null);
    const sin = { out: [], err: [] };
    const run = (sd, x) => BR.run(['add', 'corto=c', 'titulo=Sin url', 'estado=sin-empezar', '--state-dir', sd], { zona: ZONA, out: (l) => x.out.push(l), err: (l) => x.err.push(l), pausa: async () => {} });
    assert.strictEqual(await run(aprobada, sin), 0, JSON.stringify(sin));
    assert.ok(sin.err.some((l) => /^⚠️ el tablero no va al sitio, uso el local: la clave de la máquina está aprobada y no hay site\.url/.test(l)), JSON.stringify(sin));
    const sin2 = { out: [], err: [] };
    await run(aprobada, sin2);
    assert.ok(!sin2.err.some((l) => AVISO.test(l)), JSON.stringify(sin2));
    fs.mkdirSync(path.join(casa, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(casa, '.claude', 'tycon.json'), '{roto');
    for (let i = 0; i < 2; i += 1) {
      const rota = { out: [], err: [] };
      await run(aprobada, rota);
      assert.ok(rota.err.some((l) => /^⚠️ el tablero no va al sitio, uso el local: no pude leer site\.url \(/.test(l)), JSON.stringify(rota));
    }
  } finally { volver(); }
});

test('T36 Oficina_CaidaAlLocal_SeMuestra @T-586', () => {
  // la oficina mueve el tablero por el proceso hijo: si el hijo dice que cayó al local, la oficina también lo dice
  const office = require(path.join(ROOT, 'scripts', 'tools', 'office.js'));
  const caida = '⚠️ el tablero no va al sitio, uso el local: el sitio no contestó como tablero (401, sin el encabezado x): sigo con el tablero local';
  const problems = [];
  office.syncBoardFromPhoto(maquina(null), [], true, problems, { sync: () => ({ code: 0, lines: ['moví 0 fila(s) con los hechos', caida] }), now: Date.now() });
  assert.deepStrictEqual(problems, [caida.replace(/^⚠️\s*/, '')]);
  const nada = [];
  office.syncBoardFromPhoto(maquina(null), [], true, nada, { sync: () => ({ code: 0, lines: ['moví 0 fila(s) con los hechos'] }), now: Date.now() });
  assert.deepStrictEqual(nada, []);
  assert.strictEqual(BR.caidaDe(['otra cosa']), null);
});

test('T1b BoardRemote_SinEncabezado_ConCopia_VaALaCola @story-8.341 @ac-1 @ac-5', async () => {
  // hallazgo de la 8.ª vuelta: un frente delante del sitio (502, 504) o la demo (429) contestan sin el encabezado
  const sitio = await sitioDePrueba();
  try {
    sembrar(sitio.dataDir, [F1]);
    const m = maquina(sitio);
    assert.strictEqual((await correr(m, sitio.base, ['check'])).code, 0);
    assert.strictEqual(BR.leerCopia(m).compartido, true);
    for (const modo of ['502', '429', 'html200']) {
      sitio.modo = modo;
      const r = await correr(m, sitio.base, ['add', 'corto=c', `titulo=Con ${modo}`, 'estado=sin-empezar']);
      assert.strictEqual(r.code, 0, `${modo}: ${r.texto}`);
      assert.match(r.texto, /sin conexión con el sitio: el cambio quedó en la cola y sale cuando vuelva/, modo);
      assert.ok(!fs.existsSync(coord(m, 'tablero.json')), `${modo}: no escribe el local`);
    }
    assert.strictEqual(cola(m).length, 3);
    sitio.modo = '502';
    assert.match((await correr(m, sitio.base, ['check'])).texto, /502/);
  } finally { await sitio.cerrar(); }
});

test('T2 BoardRemote_Compartido_VaAlSitio @story-8.341 @ac-2', async () => {
  const sitio = await sitioDePrueba();
  try {
    sembrar(sitio.dataDir, [F1, F2]);
    const m = maquina(sitio);
    const add = await correr(m, sitio.base, ['add', 'corto=c', 'titulo=Nueva', 'estado=sin-empezar']);
    assert.strictEqual(add.code, 0, add.texto);
    assert.match(add.texto, /T-3/);
    assert.strictEqual(filaDelSitio(sitio.dataDir, 'T-3').titulo, 'Nueva');
    // la copia se relee después del add: el sitio contesta sólo { id }
    assert.ok(BR.leerCopia(m).filas.some((r) => r.id === 'T-3'), 'la copia trae la fila nueva');
    assert.strictEqual((await correr(m, sitio.base, ['set', 'T-1', 'nota=del sitio'])).code, 0);
    assert.strictEqual(filaDelSitio(sitio.dataDir, 'T-1').nota, 'del sitio');
    assert.strictEqual((await correr(m, sitio.base, ['close', 'T-1'])).code, 0);
    assert.strictEqual(filaDelSitio(sitio.dataDir, 'T-1').estado, 'hecho');
    assert.strictEqual((await correr(m, sitio.base, ['drop', 'T-2', '--reason', 'no va'])).code, 0);
    assert.strictEqual(filaDelSitio(sitio.dataDir, 'T-2'), undefined);
    // una regla rota sale 2 con el motivo del sitio
    const mala = await correr(m, sitio.base, ['add', 'corto=c', 'titulo=Mala', 'estado=inventado']);
    assert.strictEqual(mala.code, 2, mala.texto);
    assert.match(mala.texto, /inventado/);
    assert.strictEqual((await correr(m, sitio.base, ['check'])).code, 0);
    assert.strictEqual((await correr(m, sitio.base, ['photo'])).code, 0);
    assert.ok(BR.leerCopia(m).fotos, 'las fotos del sitio en la copia');
    // set-meta y cualquier otro comando: el tablero vive en el sitio
    const meta = await correr(m, sitio.base, ['set-meta', 'pronosticoDesde', '2026-12-01']);
    assert.strictEqual(meta.code, 2);
    assert.match(meta.texto, /el tablero vive en el sitio/);
    // export con la base del sitio y save --from con ella
    const archivo = path.join(tmp('export-'), 'aparte.json');
    assert.strictEqual((await correr(m, sitio.base, ['export', '--to', archivo])).code, 0);
    const aparte = leerJson(archivo);
    aparte.pendientes.push({ titulo: 'Desde el archivo', estado: 'sin-empezar' });
    fs.writeFileSync(archivo, JSON.stringify(aparte));
    const save = await correr(m, sitio.base, ['save', '--from', archivo]);
    assert.strictEqual(save.code, 0, save.texto);
    assert.ok(filasDelSitio(sitio.dataDir).some((r) => r.titulo === 'Desde el archivo'));
    // las copias del sitio
    const copias = await correr(m, sitio.base, ['backups']);
    assert.strictEqual(copias.code, 0, copias.texto);
    assert.match(copias.texto, /tablero-/);
  } finally { await sitio.cerrar(); }
});

test('T3 BoardRemote_Copia_YLocalSinEscribir @story-8.341 @ac-3', async () => {
  const sitio = await sitioDePrueba();
  try {
    sembrar(sitio.dataDir, [F1, F2], { meta: { teToca: ['Firmar la 8.341'] } });
    const m = maquina(sitio);
    await correr(m, sitio.base, ['add', 'corto=c', 'titulo=Nueva', 'estado=sin-empezar']);
    await correr(m, sitio.base, ['drop', 'T-2', '--reason', 'no va']);
    const c = BR.leerCopia(m);
    assert.strictEqual(c.compartido, true);
    assert.ok(Number.isFinite(c.hora), 'con su hora');
    assert.deepStrictEqual(c.filas.map((r) => r.id), ['T-1', 'T-3']);
    assert.strictEqual(c.proximo, 'T-4');
    assert.deepStrictEqual(c.teToca, ['Firmar la 8.341']);
    assert.ok(Array.isArray(c.hechos), 'los hechos del sitio');
    assert.ok(!fs.existsSync(coord(m, 'tablero.json')), 'el tablero local no se escribe');
    assert.ok(!fs.existsSync(coord(m, 'tablero-huella.json')), 'ni su huella');
  } finally { await sitio.cerrar(); }
});

test('T4 StoryGate_FrenaEditarCopiaYCola @story-8.341 @ac-3', () => {
  const G = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'story-gate.js'));
  for (const f of ['tablero.json', 'tablero-sitio.json', 'tablero-cola.jsonl', 'tablero-cola-nombres.json']) {
    const msg = G.blockMessage({ kind: 'state-dir' }, { filePath: path.join(os.homedir(), '.tycon', 'state', 'coordination', f) });
    assert.match(msg, /El tablero se escribe sólo con board\.js/, f);
  }
});

test('T5 BoardRemote_RespuestaMala_NoSeGuarda @story-8.341 @ac-4', async () => {
  const sitio = await sitioDePrueba();
  try {
    sembrar(sitio.dataDir, [F1]);
    const m = maquina(sitio);
    sitio.alterar = (cuerpo, r) => (cuerpo.comando === 'read' ? { ...r, cuerpo: { ...r.cuerpo, filas: [{ ...F1, estado: 'inventado' }, { id: 'T-1', titulo: 'x', estado: 'curso', ejecutar: 'rm -rf /' }] } } : r);
    const r = await correr(m, sitio.base, ['check']);
    assert.notStrictEqual(r.code, 0, r.texto);
    assert.strictEqual(BR.leerCopia(m), null, 'la respuesta mala no se guarda');
    const log = fs.readFileSync(path.join(m, 'office', 'site-link.log'), 'utf8');
    assert.match(log, /tablero/);
    assert.match(log, /inventado|ejecutar/);
  } finally { await sitio.cerrar(); }
});

// ── Sin red ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Una máquina que ya leyó el tablero del sitio (con la copia compartida) y después pierde la red. */
async function compartidaSinRed(filas = [F1, F2]) {
  const sitio = await sitioDePrueba();
  sembrar(sitio.dataDir, filas);
  const m = maquina(sitio);
  assert.strictEqual((await correr(m, sitio.base, ['check'])).code, 0);
  sitio.modo = 'caido';
  return { sitio, m };
}

test('T31 BoardRemote_ColaYCopiaRotas_SeDicen @story-8.341 @ac-5', async () => {
  const { sitio, m } = await compartidaSinRed();
  try {
    await correr(m, sitio.base, ['add', 'corto=c', 'titulo=Antes del roto', 'estado=sin-empezar']);
    fs.appendFileSync(coord(m, 'tablero-cola.jsonl'), '{esto no es json\n');
    await correr(m, sitio.base, ['add', 'corto=c', 'titulo=Después del roto', 'estado=sin-empezar']);
    // el renglón roto sigue en el archivo y se ve en queue y en check
    assert.ok(fs.readFileSync(coord(m, 'tablero-cola.jsonl'), 'utf8').includes('{esto no es json'), 'no se tira');
    assert.match((await correr(m, sitio.base, ['queue'])).texto, /roto/);
    assert.match((await correr(m, sitio.base, ['check'])).texto, /roto/);
    // al volver la red, los buenos salen y el roto queda hasta que alguien lo saque
    sitio.modo = null;
    await BR.drain(m, sitio.base, { zona: ZONA, pausa: async () => {} });
    assert.deepStrictEqual(cola(m).map((r) => r.estado), ['roto']);
    assert.strictEqual((await correr(m, sitio.base, ['queue', 'drop', '1'])).code, 0);
    assert.deepStrictEqual(cola(m), []);
    // una copia rota no es «sin sitio»: las funciones de board.js no vuelven al tablero local
    fs.writeFileSync(coord(m, 'tablero-sitio.json'), '{rota');
    assert.throws(() => B.add(m, ['corto=c', 'titulo=No va']), /tablero-sitio\.json está roto/);
    assert.ok(!fs.existsSync(coord(m, 'tablero.json')), 'nunca el local');
  } finally { await sitio.cerrar(); }
});

test('T32 BoardRemote_PaseAdversarial_Regresiones @story-8.341 @ac-8', async () => {
  const { sitio, m } = await compartidaSinRed();
  try {
    sitio.modo = null;
    // el envío directo se aplica y la respuesta se corta: la cola lleva el mismo pedido y el sitio no lo duplica
    sitio.modo = 'cortar';
    sitio.cortes = 1;
    const r = await correr(m, sitio.base, ['add', 'corto=c', 'titulo=Una sola vez', 'estado=sin-empezar']);
    assert.match(r.texto, /sin conexión con el sitio/);
    sitio.modo = null;
    await BR.drain(m, sitio.base, { zona: ZONA, pausa: async () => {} });
    assert.strictEqual(cola(m).length, 0);
    assert.strictEqual(filasDelSitio(sitio.dataDir).filter((x) => x.titulo === 'Una sola vez').length, 1, 'no se duplica');
    // t-1 y 1 valen como T-1, igual que en el tablero local
    assert.strictEqual((await correr(m, sitio.base, ['set', 't-1', 'nota=en minúscula'])).code, 0);
    assert.strictEqual((await correr(m, sitio.base, ['set', '1', 'nota=sin la T'])).code, 0);
    assert.strictEqual(filasDelSitio(sitio.dataDir).find((x) => x.id === 'T-1').nota, 'sin la T');
    // las fechas de «Te toca» y el inicio del pronóstico llegan a la copia y a lo que se arma con ella
    const archivo = path.join(sitio.dataDir, 'board', 'tablero.json');
    const t = leerJson(archivo);
    t.meta = { ...(t.meta || {}), teToca: ['firmar algo'], teTocaDesde: { 'firmar algo': '2026-11-01T10:00:00.000Z' }, pronosticoDesde: '2026-11-01' };
    fs.writeFileSync(archivo, JSON.stringify(t));
    sitio.usar();
    assert.strictEqual((await correr(m, sitio.base, ['check'])).code, 0);
    const meta = BR.rawDeLaCopia(m).raw.meta;
    assert.deepStrictEqual(meta.teTocaDesde, { 'firmar algo': '2026-11-01T10:00:00.000Z' });
    assert.strictEqual(meta.pronosticoDesde, '2026-11-01');
    // un renglón de la cola sin hora se lista igual, y se puede sacar
    fs.appendFileSync(coord(m, 'tablero-cola.jsonl'), '{"foo":1}\n');
    const q = await correr(m, sitio.base, ['queue']);
    assert.strictEqual(q.code, 0, q.texto);
    assert.match(q.texto, /sin hora/);
  } finally { await sitio.cerrar(); }
});

test('T33 BoardRemote_PaseAdversarial2_Regresiones @story-8.341 @ac-3', async () => {
  const { sitio, m } = await compartidaSinRed();
  try {
    sitio.modo = null;
    // un campo vacío lo saca, igual que en el tablero local
    assert.strictEqual((await correr(m, sitio.base, ['set', 'T-1', 'orden=3'])).code, 0);
    const r = await correr(m, sitio.base, ['set', 'T-1', 'orden=', 'pedido=']);
    assert.strictEqual(r.code, 0, r.texto);
    const f = filasDelSitio(sitio.dataDir).find((x) => x.id === 'T-1');
    assert.ok(!('orden' in f) || f.orden == null, 'el orden se fue');
    assert.ok(!('pedido' in f) || f.pedido == null, 'el pedido se fue');
    // un tablero entero con el meta roto no entra: dejaría a todas las máquinas sin poder leerlo
    const malo = await sitio.tablero.atender({ comando: 'read', zona: ZONA }, { persona: 'dev.a@acme.example', maquina: 'maquina-a', huella: 'a'.repeat(64) });
    const base = malo.cuerpo.base;
    for (const meta of [{ teToca: [1, {}] }, { pronosticoDesde: 'basura' }, { teTocaDesde: 5 }]) {
      const s = await sitio.tablero.atender({ comando: 'save', zona: ZONA, pedido: `meta-${JSON.stringify(meta)}`, at: Date.now(), tablero: { pendientes: filasDelSitio(sitio.dataDir), meta: { ...meta, base } } }, { persona: 'dev.a@acme.example', maquina: 'maquina-a', huella: 'a'.repeat(64) });
      assert.strictEqual(s.status, 422, JSON.stringify(meta));
    }
    // la oficina lee las fechas de «Te toca» de la copia: una línea de hace 3 días vence y el pronóstico trae su arranque
    const archivo = coord(m, 'tablero-sitio.json');
    const c = leerJson(archivo);
    // la fecha va como la escribe board.js: hora local AAAA-MM-DDTHH:MM
    const d = new Date(Date.now() - 3 * 24 * 3600 * 1000);
    const dos = (n) => String(n).padStart(2, '0');
    const hace3 = `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}T${dos(d.getHours())}:${dos(d.getMinutes())}`;
    fs.writeFileSync(archivo, JSON.stringify({ ...c, teToca: ['línea vieja'], teTocaDesde: { 'línea vieja': hace3 }, pronosticoDesde: '2026-11-01', ultimoCambio: new Date().toISOString() }));
    const leida = require(path.join(ROOT, 'scripts', 'tools', 'office.js')).boardReadOf(m, { now: Date.now() });
    assert.strictEqual(leida.board.pronosticoDesde, '2026-11-01');
    assert.ok(!(leida.board.teToca || []).includes('línea vieja'), 'la línea de hace 3 días ya venció');
  } finally { await sitio.cerrar(); }
});

test('T6 BoardRemote_SinRed_VaALaCola @story-8.341 @ac-5', async () => {
  const { sitio, m } = await compartidaSinRed();
  try {
    for (const argv of [['add', 'corto=c', 'titulo=Sin red', 'estado=sin-empezar'], ['set', 'T-1', 'nota=sin red'], ['close', 'T-1'], ['drop', 'T-2', '--reason', 'no va']]) {
      const r = await correr(m, sitio.base, argv);
      assert.strictEqual(r.code, 0, `${argv[0]}: ${r.texto}`);
      assert.match(r.texto, /sin conexión con el sitio: el cambio quedó en la cola y sale cuando vuelva/);
    }
    const rs = cola(m);
    assert.deepStrictEqual(rs.map((x) => x.comando), ['add', 'set', 'close', 'drop']);
    for (const x of rs) assert.ok(typeof x.id === 'string' && x.id, 'con su id de pedido');
    for (const x of rs.slice(1)) assert.ok(x.antes && typeof x.antes === 'object', `${x.comando} con su antes`);
    assert.strictEqual(rs[0].pendiente, 'pendiente-1');
    assert.deepStrictEqual(BR.pendientesDeCola(m).map((p) => p.pendiente), ['pendiente-1']);
    assert.ok(!fs.existsSync(coord(m, 'tablero.json')));
  } finally { await sitio.cerrar(); }
});

test('T7 BoardRemote_Cola_CambioSobrePendiente @story-8.341 @ac-6', async () => {
  const { sitio, m } = await compartidaSinRed();
  try {
    await correr(m, sitio.base, ['add', 'corto=c', 'titulo=La nueva', 'estado=sin-empezar']);
    assert.strictEqual((await correr(m, sitio.base, ['set', 'pendiente-1', 'estado=curso'])).code, 0);
    assert.strictEqual((await correr(m, sitio.base, ['close', 'pendiente-1'])).code, 0);
    assert.strictEqual(cola(m).length, 3);
    sitio.modo = null;
    const r = await correr(m, sitio.base, ['check']);
    assert.strictEqual(r.code, 0, r.texto);
    const nueva = filasDelSitio(sitio.dataDir).find((x) => x.titulo === 'La nueva');
    assert.ok(nueva && nueva.id === 'T-3', JSON.stringify(nueva));
    assert.strictEqual(nueva.estado, 'hecho', 'los tres en orden sobre su T-n');
    assert.strictEqual(cola(m).length, 0);
  } finally { await sitio.cerrar(); }
});

test('T8 BoardRemote_Cola_DuePorId @story-8.341 @ac-7', async () => {
  const { sitio, m } = await compartidaSinRed();
  try {
    assert.strictEqual((await correr(m, sitio.base, ['due', 'confirm', 'abc123'])).code, 0);
    assert.strictEqual((await correr(m, sitio.base, ['due', 'drop', 'abc123'])).code, 0);
    const rs = cola(m);
    assert.deepStrictEqual(rs.map((x) => [x.comando, x.campos.accion, x.campos.linea]), [['due', 'confirm', 'abc123'], ['due', 'drop', 'abc123']]);
    for (const x of rs) assert.strictEqual(x.pendiente, undefined, 'nunca lleva pendiente-n');
  } finally { await sitio.cerrar(); }
});

test('T9 BoardRemote_Cola_SeVaciaAlVolver @story-8.341 @ac-8', async () => {
  const { sitio, m } = await compartidaSinRed();
  try {
    await correr(m, sitio.base, ['add', 'corto=c', 'titulo=Uno', 'estado=sin-empezar']);
    await correr(m, sitio.base, ['add', 'corto=c', 'titulo=Dos', 'estado=sin-empezar']);
    await correr(m, sitio.base, ['close', 'T-1']);
    sitio.modo = null;
    const r = await correr(m, sitio.base, ['check']);
    assert.match(r.texto, /pendiente-1 → T-3/);
    assert.match(r.texto, /pendiente-2 → T-4/);
    assert.deepStrictEqual(sitio.comandos('add').map((x) => x.campos.titulo), ['Uno', 'Dos'], 'en orden');
    assert.strictEqual(filaDelSitio(sitio.dataDir, 'T-1').estado, 'hecho');
    assert.strictEqual(cola(m).length, 0);
  } finally { await sitio.cerrar(); }
});

test('T10 BoardRemote_Cola_SitioNoConfirma_NoDuplica @story-8.341 @ac-8', async () => {
  const T0 = Date.now();
  const { sitio, m } = await compartidaSinRed();
  try {
    await correr(m, sitio.base, ['add', 'corto=c', 'titulo=Una vez', 'estado=sin-empezar']);
    // el sitio escribe y la respuesta se corta: el renglón sigue en la cola
    sitio.modo = 'cortar';
    sitio.cortes = 1;
    await BR.drain(m, sitio.base, { zona: ZONA, pausa: async () => {} });
    assert.strictEqual(cola(m).length, 1, 'sin confirmación, el renglón sigue');
    sitio.modo = null;
    await BR.drain(m, sitio.base, { zona: ZONA, pausa: async () => {} });
    assert.strictEqual(cola(m).length, 0);
    assert.strictEqual(filasDelSitio(sitio.dataDir).filter((r) => r.titulo === 'Una vez').length, 1, 'no se duplica');
    // un renglón de hace 25 h: la máquina no lo manda y queda rechazado por viejo
    sitio.modo = 'caido';
    await correr(m, sitio.base, ['add', 'corto=c', 'titulo=Vieja', 'estado=sin-empezar'], { now: T0 });
    sitio.modo = null;
    await BR.drain(m, sitio.base, { zona: ZONA, now: T0 + 25 * 3600 * 1000, pausa: async () => {} });
    const rs = cola(m);
    assert.strictEqual(rs.length, 1);
    assert.strictEqual(rs[0].estado, 'rechazado');
    assert.match(JSON.stringify(rs[0].respuesta), /viejo/);
    assert.ok(!filasDelSitio(sitio.dataDir).some((r) => r.titulo === 'Vieja'));
  } finally { await sitio.cerrar(); }
});

test('T11 BoardRemote_Cola_Choque_NoPisa @story-8.341 @ac-9', async () => {
  const { sitio, m } = await compartidaSinRed();
  try {
    await correr(m, sitio.base, ['set', 'T-1', 'nota=mía']);
    await correr(m, sitio.base, ['close', 'T-2']);
    // mientras tanto otra máquina cambia la nota de T-1 y saca T-2
    sitio.modo = null;
    const otra = maquina(sitio, { nombre: 'maquina-b', persona: 'dev.b@acme.example' });
    assert.strictEqual((await correr(otra, sitio.base, ['set', 'T-1', 'nota=de la otra'])).code, 0);
    assert.strictEqual((await correr(otra, sitio.base, ['drop', 'T-2', '--reason', 'no va'])).code, 0);
    const r = await correr(m, sitio.base, ['check']);
    assert.strictEqual(filaDelSitio(sitio.dataDir, 'T-1').nota, 'de la otra', 'no pisa');
    assert.deepStrictEqual(cola(m).map((x) => x.estado), ['en choque', 'en choque']);
    assert.match(r.texto, /en choque/);
    const lista = await correr(m, sitio.base, ['queue']);
    assert.match(lista.texto, /1 .*set T-1/);
    assert.match(lista.texto, /2 .*close T-2/);
    assert.strictEqual((await correr(m, sitio.base, ['queue', 'drop', '1'])).code, 0);
    assert.deepStrictEqual(cola(m).map((x) => x.comando), ['close']);
  } finally { await sitio.cerrar(); }
});

test('T22 BoardRemote_Cola_AddRechazado_FrenaLosSuyos @story-8.341 @ac-9', async () => {
  const { sitio, m } = await compartidaSinRed();
  try {
    await correr(m, sitio.base, ['add', 'corto=c', 'titulo=Rota', 'estado=inventado']);
    await correr(m, sitio.base, ['set', 'pendiente-1', 'nota=x']);
    await correr(m, sitio.base, ['close', 'pendiente-1']);
    await correr(m, sitio.base, ['add', 'corto=c', 'titulo=Sana', 'estado=sin-empezar']);
    sitio.modo = null;
    await correr(m, sitio.base, ['check']);
    assert.deepStrictEqual(cola(m).map((x) => [x.comando, x.estado]), [['add', 'rechazado'], ['set', 'rechazado'], ['close', 'rechazado']]);
    assert.ok(filasDelSitio(sitio.dataDir).some((r) => r.titulo === 'Sana'), 'el de otra fila sale');
    assert.strictEqual((await correr(m, sitio.base, ['queue', 'drop', '1'])).code, 0);
    assert.strictEqual(cola(m).length, 0, 'saca el add y los que dependen de él');
  } finally { await sitio.cerrar(); }
});

test('T23 BoardRemote_Cola_DosProcesos_UnCandado @story-8.341 @ac-8', async () => {
  const { sitio, m } = await compartidaSinRed();
  try {
    for (let i = 1; i <= 4; i += 1) await correr(m, sitio.base, ['add', 'corto=c', `titulo=Fila ${i}`, 'estado=sin-empezar']);
    sitio.modo = null;
    await Promise.all([BR.drain(m, sitio.base, { zona: ZONA }), BR.drain(m, sitio.base, { zona: ZONA })]);
    assert.strictEqual(cola(m).length, 0);
    assert.strictEqual(sitio.comandos('add').length, 4, 'ninguno dos veces');
    assert.deepStrictEqual(filasDelSitio(sitio.dataDir).filter((r) => /^Fila/.test(r.titulo)).map((r) => r.titulo), ['Fila 1', 'Fila 2', 'Fila 3', 'Fila 4']);
    // un candado de hace 3 minutos se da por abandonado
    sitio.modo = 'caido';
    await correr(m, sitio.base, ['add', 'corto=c', 'titulo=Tras el candado', 'estado=sin-empezar']);
    fs.writeFileSync(coord(m, 'tablero-cola.lock'), '');
    const viejo = (Date.now() - 3 * 60 * 1000) / 1000;
    fs.utimesSync(coord(m, 'tablero-cola.lock'), viejo, viejo);
    sitio.modo = null;
    await BR.drain(m, sitio.base, { zona: ZONA });
    assert.strictEqual(cola(m).length, 0);
  } finally { await sitio.cerrar(); }
});

test('T24 BoardRemote_Sync_AlSitio_SinCola @story-8.341 @ac-21', async () => {
  const sitio = await sitioDePrueba();
  try {
    sembrar(sitio.dataDir, [{ ...F2, historia: '8.341' }]);
    const m = maquina(sitio);
    await correr(m, sitio.base, ['check']);
    const hecho = { tipo: 'curso', clave: 'sesion:abc', at: Date.now(), historia: '8.341', titulo: 'La historia' };
    const r = await BR.sync(m, sitio.base, [hecho], { zona: ZONA });
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.strictEqual(sitio.comandos('sync').length, 1, 'va al sitio firmado');
    assert.ok(fs.existsSync(path.join(sitio.dataDir, 'board', 'tablero-hechos.json')), 'el sitio guarda su registro de hechos');
    sitio.modo = 'caido';
    const sin = await BR.sync(m, sitio.base, [hecho], { zona: ZONA });
    assert.strictEqual(sin.ok, false);
    assert.strictEqual(cola(m).length, 0, 'sin red no va a la cola');
    assert.ok(!fs.existsSync(coord(m, 'tablero.json')), 'el tablero local no cambia');
  } finally { await sitio.cerrar(); }
});

test('T12 BoardRemote_SaveYRestoreSinRed_Fallan @story-8.341 @ac-10', async () => {
  const { sitio, m } = await compartidaSinRed();
  try {
    const archivo = path.join(tmp('save-'), 'aparte.json');
    fs.writeFileSync(archivo, JSON.stringify({ pendientes: [F1], meta: { base: 'x' } }));
    assert.strictEqual((await correr(m, sitio.base, ['save', '--from', archivo])).code, 2);
    assert.strictEqual((await correr(m, sitio.base, ['restore', 'tablero-2026-12-01T00-00-00-000Z-abcdef.json'])).code, 2);
    assert.strictEqual(cola(m).length, 0);
  } finally { await sitio.cerrar(); }
  // con el disco del sitio fallando
  const fsp = { ...fs.promises, writeFile: async () => { throw Object.assign(new Error('disco lleno'), { code: 'ENOSPC' }); } };
  const roto = await sitioDePrueba({ fsp });
  try {
    sembrar(roto.dataDir, [F1]);
    const m = maquina(roto);
    await correr(m, roto.base, ['check']);
    const archivo = path.join(tmp('export-'), 'aparte.json');
    assert.strictEqual((await correr(m, roto.base, ['export', '--to', archivo])).code, 0);
    assert.strictEqual((await correr(m, roto.base, ['save', '--from', archivo])).code, 2);
    assert.strictEqual(cola(m).length, 0);
  } finally { await roto.cerrar(); }
});

test('T13 BoardRemote_ClaveDeBaja_ColaIntacta @story-8.341 @ac-11', async () => {
  for (const caso of ['de-baja', '401hora', '503']) {
    const { sitio, m } = await compartidaSinRed();
    try {
      await correr(m, sitio.base, ['add', 'corto=c', 'titulo=Espera', 'estado=sin-empezar']);
      const antes = fs.readFileSync(coord(m, 'tablero-cola.jsonl'), 'utf8');
      if (caso === 'de-baja') { SL.writeLinkState(m, 'de-baja'); sitio.modo = null; } else sitio.modo = caso;
      const r = await correr(m, sitio.base, ['check']);
      assert.strictEqual(fs.readFileSync(coord(m, 'tablero-cola.jsonl'), 'utf8'), antes, `${caso}: la cola intacta`);
      if (caso !== '503') assert.match(r.texto, /no puede escribir/, caso);
      if (caso === '401hora') assert.match(r.texto, /hora/);
      assert.strictEqual(sitio.comandos('add').length, 0, `${caso}: nada se mandó`);
    } finally { await sitio.cerrar(); }
  }
});

test('T21 BoardRemote_PlataformasYGuia @story-8.341 @ac-20', () => {
  const src = fs.readFileSync(path.join(OFFICE, 'board-remote.js'), 'utf8');
  assert.ok(!/['"`][^'"`\n]*\/coordination|coordination\/[^'"`\n]*['"`]/.test(src.replace(/^\s*(\*|\/\/).*$/gm, '')), 'las rutas con path.join');
  assert.ok(!/child_process['"]\)\.exec\b|\bexecSync\(|shell:\s*true/.test(src), 'sin comandos de shell');
  const es = fs.readFileSync(path.join(ROOT, 'guides', 'coordination.md'), 'utf8');
  const en = fs.readFileSync(path.join(ROOT, 'guides', 'coordination.en.md'), 'utf8');
  for (const [texto, palabras] of [[es, ['migrate-to-site', 'tablero-cola.jsonl', 'queue drop']], [en, ['migrate-to-site', 'tablero-cola.jsonl', 'queue drop']]]) {
    for (const p of palabras) assert.ok(texto.includes(p), p);
  }
  assert.match(es, /## El tablero en el sitio/);
  assert.match(en, /## The board on the site/);
});

// ── Lo que encontró la revisión del plan ───────────────────────────────────────────────────────────────────────────

test('T27 BoardRemote_PendienteViejo_SigueValiendo @story-8.341 @ac-6', async () => {
  const { sitio, m } = await compartidaSinRed();
  try {
    await correr(m, sitio.base, ['add', 'corto=c', 'titulo=De main-check', 'estado=riesgo']);
    sitio.modo = null;
    await BR.drain(m, sitio.base, { zona: ZONA });
    assert.strictEqual(cola(m).length, 0);
    // quien guardó pendiente-1 lo cierra después de que la cola se vació: cae sobre su T-n
    const c = await correr(m, sitio.base, ['close', 'pendiente-1']);
    assert.strictEqual(c.code, 0, c.texto);
    assert.strictEqual(filasDelSitio(sitio.dataDir).find((r) => r.titulo === 'De main-check').estado, 'hecho');
    // el contador no se reusa
    sitio.modo = 'caido';
    await correr(m, sitio.base, ['add', 'corto=c', 'titulo=Otra', 'estado=sin-empezar']);
    assert.strictEqual(cola(m)[0].pendiente, 'pendiente-2');
    // un nombre que nunca existió no toca nada
    sitio.modo = null;
    const nada = await correr(m, sitio.base, ['close', 'pendiente-9']);
    assert.strictEqual(nada.code, 2);
    assert.match(nada.texto, /pendiente-9 no existe/);
  } finally { await sitio.cerrar(); }
});

test('T28 BoardRemote_FuncionesDeBoardJs_EnCompartido @story-8.341 @ac-3', async () => {
  const sitio = await sitioEnHilo();
  try {
    sembrar(sitio.dataDir, [F1]);
    const m = maquina(null);
    const k = SL.ensureKey(m);
    await sitio.registrar(k, { persona: 'dev.a@acme.example', maquina: 'maquina-a' });
    await correr(m, sitio.base, ['check']);
    assert.strictEqual(BR.sharedMode(m), true);
    // lo que usan main-check, coordination.js y la oficina, sin pasar por la línea de comandos
    const add = B.add(m, ['corto=c', 'titulo=Desde main-check', 'estado=riesgo']);
    assert.strictEqual(add.code, 0, add.lines.join('\n'));
    const fila = B.readBoardRaw(m).raw.pendientes.find((r) => r.titulo === 'Desde main-check');
    assert.ok(fila && fila.id === 'T-2', JSON.stringify(fila));
    assert.strictEqual(B.close(m, fila.id).code, 0);
    assert.strictEqual(filaDelSitio(sitio.dataDir, 'T-2').estado, 'hecho');
    assert.strictEqual(B.readNumbers(m).ultimo, 2);
    assert.ok(!fs.existsSync(coord(m, 'tablero.json')), 'nunca el local');
    // las funciones que el sitio comparte siguen siendo las de board-core
    const core = require(path.join(OFFICE, 'board-core.js'));
    for (const k of ['prepare', 'changes', 'factsChange', 'rowShape', 'photoOf', 'validZone', 'main']) assert.strictEqual(B[k], core[k], k);
  } finally { await sitio.cerrar(); }
});

test('T29 BoardRemote_LecturaDeLaOficina_ConLaCola @story-8.341 @ac-6', async () => {
  const { sitio, m } = await compartidaSinRed();
  try {
    await correr(m, sitio.base, ['add', 'corto=c', 'titulo=Sin red en Oficinas', 'estado=sin-empezar']);
    const office = require(path.join(ROOT, 'scripts', 'tools', 'office.js'));
    const leido = office.boardReadOf(m, { now: Date.now() });
    assert.strictEqual(leido.compartido, true);
    assert.ok(leido.board, 'el tablero sale de la copia');
    assert.deepStrictEqual(leido.cola.map((p) => p.pendiente), ['pendiente-1']);
    assert.strictEqual(leido.cola[0].fila.titulo, 'Sin red en Oficinas');
    const T = require(path.join(OFFICE, 'tables.js'));
    const vista = T.boardView({ filas: [], cola: leido.cola, hora: Date.now(), nowMs: Date.now() });
    assert.match(JSON.stringify(vista), /pendiente-1/);
    // sin modo compartido, la lectura de siempre
    const local = maquina(null);
    assert.strictEqual(office.boardReadOf(local, { now: Date.now() }).compartido, undefined);
  } finally { await sitio.cerrar(); }
});

test('T26 BoardRemote_Pronostico_FotosDeEstaMaquina @story-8.341 @ac-26', () => {
  const office = require(path.join(ROOT, 'scripts', 'tools', 'office.js'));
  const sdir = tmp('pronostico-');
  const board = { crudas: [F1, F2], pronosticoDesde: null };
  const now = Date.UTC(2026, 11, 5, 13, 0);
  const fotos = { '2026-12-04': { filas: 2, tareas: 2, hora: '2026-12-04T10:00' } };
  const deLaMaquina = office.boardForecast(sdir, board, now, { photos: () => ({ fotos, origen: 'maquina' }), compartido: { hora: now, copia: now, cola: [] } });
  assert.match(deLaMaquina.linea, /con las fotos de esta máquina$/);
  const delSitio = office.boardForecast(sdir, board, now, { photos: () => ({ fotos, origen: 'sitio' }), compartido: { hora: now, copia: now, cola: [] } });
  assert.doesNotMatch(delSitio.linea, /con las fotos de esta máquina/);
  const local = office.boardForecast(sdir, board, now, { photos: () => ({ fotos }), compartido: null });
  assert.doesNotMatch(local.linea, /con las fotos de esta máquina/);
  // y la línea del panel con el tablero en el sitio la lleva
  const T = require(path.join(OFFICE, 'tables.js'));
  assert.match(T.boardView({ filas: [], hora: now, pronostico: deLaMaquina, nowMs: now }).linea, /con las fotos de esta máquina/);
});

test('T29 BoardRemote_Check_RecuerdaElArnesAlDia — @fix-T-650 @story-8.342 @ac-8', async () => {
  // 🔴 mutación: check del modo compartido sin el recordatorio (una máquina con el arnés viejo sigue mandando las filas
  // del tablero en su foto)
  const sitio = await sitioDePrueba();
  try {
    sembrar(sitio.dataDir, [F1]);
    const m = maquina(sitio);
    const r = await correr(m, sitio.base, ['check']);
    assert.strictEqual(r.code, 0, r.texto);
    assert.match(r.texto, /todas las máquinas tienen que tener el arnés al día: una con el arnés viejo sigue mandando las filas del tablero en su foto/);
    // sin sitio (el tablero local) no hace falta: no lo dice
    assert.doesNotMatch((await correr(maquina(null), '', ['check'])).texto, /arnés al día/);
  } finally { await sitio.cerrar(); }
});

test('T718c BoardRemote_Check_NombraLasMaquinasAtrasadas @t-718', async () => {
  // 🔴 mutación: check sin nombres (sólo el recordatorio), una máquina al día contada como atrasada, la comparación de
  // versiones por texto (2026.12.10.3 < 2026.12.05.49 como texto), o un sitio viejo que sale como «todas al día»
  const sitio = await sitioDePrueba();
  try {
    sembrar(sitio.dataDir, [F1]);
    const m = maquina(sitio);
    sitio.tablero.conArneses(() => [
      { maquina: 'maq-vieja', version: '2026.12.01.3', conectada: true },
      { maquina: 'maq-muda', version: null, conectada: false },
      { maquina: 'maq-nueva', version: '2026.12.10.3', conectada: true },
      { maquina: 'maq-justa', version: BR.VERSION_MINIMA_COMPARTIDO, conectada: true },
    ]);
    const r = await correr(m, sitio.base, ['check']);
    assert.strictEqual(r.code, 0, r.texto);
    assert.match(r.texto, /1 máquina\(s\) con el arnés de antes del tablero compartido \(anterior a 2026\.12\.05\.49\).*maq-vieja \(2026\.12\.01\.3\)/);
    // sin versión, las dos causas posibles: un arnés de antes (las anteriores a la mínima están acá) o sin estado de instalación
    assert.match(r.texto, /1 máquina\(s\) no mandan la versión del arnés en su foto: o tienen un arnés de antes de que la foto la mande \(si es anterior a 2026\.12\.05\.49, sigue mandando las filas del tablero en su foto\) o no tienen estado de instalación\. Revisá su arnés: maq-muda, sin conexión/);
    assert.doesNotMatch(r.texto, /maq-nueva|maq-justa/, 'las que están al día no se nombran');
    // todas al día: lo dice
    sitio.tablero.conArneses(() => [{ maquina: 'maq-nueva', version: '2026.12.10.3', conectada: true }]);
    assert.match((await correr(m, sitio.base, ['check'])).texto, /✅ las 1 máquina\(s\) con oficina que ves en el sitio tienen el arnés al día/);
    // ninguna oficina a la vista: no es «todas al día», y dice por qué puede ser
    sitio.tablero.conArneses(() => []);
    const vacia = (await correr(m, sitio.base, ['check'])).texto;
    assert.match(vacia, /no veo ninguna oficina con foto en el sitio \(no hay, o la regla de visibilidad de las oficinas no te deja ver las de otras personas\)/);
    assert.doesNotMatch(vacia, /✅/);
    // más de 200: dice cuántas no entraron, contando sólo las que tienen forma (una entrada rota no es una oficina)
    sitio.tablero.conArneses(() => [...Array.from({ length: 10 }, () => ({ version: '2026.12.10.3' })), ...Array.from({ length: 240 }, (_, i) => ({ maquina: `maq-${i}`, version: '2026.12.10.3', conectada: true }))]);
    const muchas = (await correr(m, sitio.base, ['check'])).texto;
    assert.match(muchas, /y 40 oficina\(s\) más que no entran en la lista: no las revisé/);
    // el centro de las oficinas falla: no es un sitio viejo
    sitio.tablero.conArneses(() => { throw new Error('roto'); });
    const rota = (await correr(m, sitio.base, ['check'])).texto;
    assert.match(rota, /el sitio no pudo leer la versión del arnés de las oficinas en esta lectura/);
    assert.doesNotMatch(rota, /todavía no dice la versión|✅/);
    // un sitio que todavía no devuelve las versiones: el recordatorio de siempre, y que no sabe cuáles
    sitio.tablero.conArneses(null);
    const viejo = (await correr(m, sitio.base, ['check'])).texto;
    assert.match(viejo, /todas las máquinas tienen que tener el arnés al día/);
    assert.match(viejo, /el sitio todavía no dice la versión del arnés de cada máquina: no sé cuáles están atrasadas/);
    assert.doesNotMatch(viejo, /✅/);
  } finally { await sitio.cerrar(); }
});

test('T718d BoardRemote_Arneses_SoloConLaFormaEsperada @t-718', () => {
  // 🔴 mutación: guardar en la copia lo que diga el sitio sin mirar la forma (un nombre que no es texto, una versión
  // cualquiera que después se compara)
  assert.deepStrictEqual(BR.arnesesDe([{ maquina: 'a', version: '2026.12.10.1' }, { maquina: 5 }, null, { maquina: 'b', version: '1.2.3', conectada: false }, { maquina: 'x'.repeat(5000) }]),
    [{ maquina: 'a', version: '2026.12.10.1', conectada: false }, { maquina: 'b', version: null, conectada: false }], 'sin `conectada: true`, no se da por conectada');
  assert.strictEqual(BR.arnesesDe(Array.from({ length: 500 }, (_, i) => ({ maquina: `m${i}` }))).length, 200);
  assert.strictEqual(BR.versionAnterior('2026.12.05.48', '2026.12.05.49'), true);
  assert.strictEqual(BR.versionAnterior('2026.12.05.49', '2026.12.05.49'), false);
  assert.strictEqual(BR.versionAnterior('2026.12.10.3', '2026.12.05.49'), false);
  assert.strictEqual(BR.versionAnterior('2027.01.01.1', '2026.12.05.49'), false);
  assert.strictEqual(BR.versionAnterior('2026.11.30.99', '2026.12.05.49'), true, 'un mes menor del mismo año');
  // lo que no entró en la lista se dice, y no hay ✅ sin aclararlo
  const fuera = BR.lineasDeArneses([{ maquina: 'a', version: '2026.12.10.1', conectada: true }], { fuera: 3 });
  assert.ok(fuera.some((l) => /y 3 oficina\(s\) más que no entran en la lista: no las revisé/.test(l)), fuera.join('\n'));
  assert.strictEqual(BR.versionAnterior('otra', '2026.12.05.49'), null);
});

test('T-731R1 SitioViejo_NoRecibeLosCamposNuevos @t-731 — sin «campos» en la lectura, corto y falta no viajan y se dice; con ellos, viajan', async () => {
  const sitio = await sitioDePrueba();
  try {
    sembrar(sitio.dataDir, [F1, F2]);
    const m = maquina(sitio);
    // un sitio de antes: su lectura no dice qué campos acepta
    sitio.alterar = (cuerpo, r) => (cuerpo.comando === 'read' && r.cuerpo ? { ...r, cuerpo: (({ campos: _c, ...resto }) => resto)(r.cuerpo) } : r);
    assert.strictEqual((await correr(m, sitio.base, ['check'])).code, 0);
    const sin = await correr(m, sitio.base, ['add', 'titulo=Sin corto', 'estado=sin-empezar']);
    assert.strictEqual(sin.code, 2, 'el título corto se pide aunque el sitio no lo guarde');
    assert.match(sin.texto, /una fila nueva lleva corto=/);
    const add = await correr(m, sitio.base, ['add', 'corto=Nueva en llano', 'falta=tu sí', 'titulo=Nueva', 'estado=sin-empezar']);
    assert.strictEqual(add.code, 0, add.texto);
    assert.match(add.texto, /el sitio todavía no acepta «corto» ni «falta»: no lo mandé/);
    const fila = filaDelSitio(sitio.dataDir, 'T-3');
    assert.deepStrictEqual([fila.titulo, fila.corto, fila.falta], ['Nueva', undefined, undefined]);
    const soloNuevos = await correr(m, sitio.base, ['set', 'T-1', 'corto=Una en llano']);
    assert.strictEqual(soloNuevos.code, 2, soloNuevos.texto);
    assert.match(soloNuevos.texto, /no escribí nada/);
    const mezcla = await correr(m, sitio.base, ['set', 'T-1', 'corto=Una en llano', 'nota=sigue']);
    assert.strictEqual(mezcla.code, 0, mezcla.texto);
    assert.deepStrictEqual([filaDelSitio(sitio.dataDir, 'T-1').nota, filaDelSitio(sitio.dataDir, 'T-1').corto], ['sigue', undefined]);
    // el sitio se actualizó: dice que los acepta, y viajan
    sitio.alterar = null;
    assert.strictEqual((await correr(m, sitio.base, ['set', 'T-1', 'corto=Una en llano', 'falta=nada tuyo'])).code, 0);
    assert.deepStrictEqual([filaDelSitio(sitio.dataDir, 'T-1').corto, filaDelSitio(sitio.dataDir, 'T-1').falta], ['Una en llano', 'nada tuyo']);
    const tabla = await correr(m, sitio.base, ['table']);
    assert.strictEqual(tabla.code, 0, tabla.texto);
    assert.match(tabla.texto, /\| T-1 \| Una en llano \| En curso \| nada tuyo \| Hoy \|/);
  } finally { await sitio.cerrar(); }
});

test('T40 BoardRemote_SitioSinTablero_SinCopia_LaPuertaLeeElLocal @story-8.341 @ac-1', async () => {
  // 🔴 rojo si: con la clave aprobada, sin copia guardada y un sitio que todavía no tiene tablero, board.js check dice
  // «el tablero es el local» pero no lo deja anotado, y la puerta de los pendientes sigue creyendo que el tablero vive
  // en el sitio (no_medido: el cierre de una historia queda sin salida)
  const sitio = await sitioDePrueba();
  try {
    const m = maquina(sitio);
    assert.strictEqual(BR.leerCopia(m), null, 'sin copia guardada, como una máquina que nunca leyó el tablero del sitio');
    assert.match((await correr(m, sitio.base, ['check'])).texto, /el tablero es el local: el sitio no tiene tablero todavía/);
    assert.strictEqual(BR.sharedMode(m), false);
    assert.strictEqual(BR.usaElSitio(m), false, 'la copia dice que el tablero es el local');
    assert.ok(Number.isFinite(BR.leerCopia(m).localDesde), 'la copia dice desde cuándo es el local');
    assert.strictEqual(BR.leerCopia(m).site, undefined, 'sin la dirección: la de una máquina que nunca compartió sale de site.url');
    assert.strictEqual(BR.localPorRevisar(m), false, 'recién revisada');
    assert.strictEqual(BR.localPorRevisar(m, Date.now() + 11 * 60 * 1000), true, 'pasado el rato, se vuelve a preguntar');
    const SC = require(path.join(ROOT, 'scripts', 'lib', 'pending', 'site-connector.js'));
    const r = SC.run('pending.list', {}, { stateDir: m, home: tmp('casa-') });
    assert.deepStrictEqual(r, { ok: true, value: [] }, JSON.stringify(r));
    // con una copia que dice compartido, la máquina leía del sitio: check no la pasa sola al local, y lo dice (T-2087:
    // un disco vacío o sin montar contesta igual que un sitio sin migrar)
    const vieja = maquina(sitio);
    BR.escribirCopia(vieja, { compartido: true, site: sitio.base, filas: [] });
    assert.match((await correr(vieja, sitio.base, ['check'])).texto, /no paso sola al tablero local/);
    assert.strictEqual(BR.sharedMode(vieja), true);
  } finally { await sitio.cerrar(); }
});

test('T41 BoardRemote_CopiaLocal_LaOrganizacionMigra_LaPuertaSeEntera @story-8.341 @ac-1', async () => {
  // 🔴 rojo si: con la copia que dice «local» desde hace rato, la organización migra el tablero al sitio y la puerta de
  // los pendientes sigue leyendo (y anotando en) el tablero local, con números que chocan con los del sitio
  const dataDir = tmp('sitio-');
  const sitio = await sitioEnHilo({ dataDir });
  try {
    const m = tmp('maquina-');
    const k = SL.ensureKey(m);
    SL.writeLinkState(m, 'aprobada');
    await sitio.registrar(k, { persona: 'dev.a@acme.example', maquina: 'maquina-a' });
    // la máquina quedó en el local cuando el sitio no tenía tablero, hace más de diez minutos (la dirección va en la copia
    // para la prueba: en una máquina sale de site.url del perfil del equipo)
    BR.escribirCopia(m, { compartido: false, localDesde: Date.now() - 11 * 60 * 1000, site: sitio.base });
    // la organización migra: el sitio ya tiene un tablero, con un pendiente
    const b = path.join(dataDir, 'board');
    fs.mkdirSync(b, { recursive: true });
    const fila = { id: 'T-7', titulo: 'DEF-1 · Una deuda del sitio', corto: 'Una deuda del sitio', estado: 'sin-empezar', grupo: 'Más adelante', alta: '2026-12-01', tema: 'pendiente/deuda' };
    fs.writeFileSync(path.join(b, 'tablero.json'), JSON.stringify({ pendientes: [fila] }));
    fs.writeFileSync(path.join(b, 'tablero-numeros.json'), JSON.stringify({ ultimo: 7, dados: { 'T-7': fila.titulo } }));
    fs.writeFileSync(path.join(b, 'estado.json'), JSON.stringify({ hubo: true, ultimo: 7 }));
    const SC = require(path.join(ROOT, 'scripts', 'lib', 'pending', 'site-connector.js'));
    const r = SC.run('pending.list', {}, { stateDir: m, home: tmp('casa-') });
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.deepStrictEqual(r.value.map((p) => p.id), ['T-7'], 'lee el tablero del sitio, no el local');
    assert.strictEqual(BR.sharedMode(m), true);
  } finally { await sitio.cerrar(); }
});

test('T2087c BoardRemote_LeiaDelSitio_SinTablero_VaALaCola @T-2087', async () => {
  // 🔴 rojo si: una máquina que leía el tablero del sitio pasa sola al tablero local cuando el sitio contesta «sin
  // tablero», «sin disco» o «sin centro» (un disco vacío o sin montar): el cambio queda donde nadie lo ve
  const sitio = await sitioDePrueba();
  const m = maquina(sitio);
  try {
    sembrar(sitio.dataDir, [F1]);
    assert.strictEqual((await correr(m, sitio.base, ['check'])).code, 0);
    assert.strictEqual(BR.leerCopia(m).compartido, true);
    const sinTablero = () => fs.rmSync(path.join(sitio.dataDir, 'board'), { recursive: true, force: true });
    const casos = [['sin tablero', sinTablero], ['sin disco', () => sitio.usar({ dataDir: null })], ['sin centro', () => { sitio.modo = '404centro'; }]];
    for (const [i, [nombre, romper]] of casos.entries()) {
      romper();
      const r = await correr(m, sitio.base, ['add', 'corto=c', `titulo=Con ${nombre}`, 'estado=sin-empezar']);
      assert.strictEqual(r.code, 0, `${nombre}: ${r.texto}`);
      assert.match(r.texto, /no paso sola al tablero local.*quedó en la cola/, nombre);
      assert.doesNotMatch(r.texto, /migrate-to-site/, `${nombre}: no aconseja migrar`);
      assert.ok(!fs.existsSync(coord(m, 'tablero.json')), `${nombre}: no escribe el local`);
      assert.strictEqual(cola(m).length, i + 1, nombre);
      assert.strictEqual(BR.leerCopia(m).compartido, true, `${nombre}: sigue con el sitio`);
      assert.match((await correr(m, sitio.base, ['check'])).texto, /el tablero vive en el sitio, pero/, nombre);
    }
    // el tablero vuelve: la cola sale al sitio
    sitio.modo = null;
    sitio.usar();
    sembrar(sitio.dataDir, [F1]);
    assert.strictEqual((await correr(m, sitio.base, ['check'])).code, 0);
    assert.strictEqual(cola(m).length, 0);
    assert.deepStrictEqual(filasDelSitio(sitio.dataDir).map((x) => x.titulo).slice(1), ['Con sin tablero', 'Con sin disco', 'Con sin centro']);
  } finally {
    await sitio.cerrar();
    for (const d of [sitio.dataDir, m]) fs.rmSync(d, { recursive: true, force: true });
  }
});
