'use strict';
// owner-presence.test.js — la presencia del dueño entre sus máquinas.
//
// Lo que no se puede perder:
//   · el dueño que escribe o contesta un cuadro en una máquina no está ausente por silencio en otra suya;
//   · el sitio devuelve sólo las máquinas de la misma persona, y la persona y la máquina son las de la clave, nunca las
//     del cuerpo;
//   · un mensaje reenviado por otra sesión no cuenta: es un dato, no la persona;
//   · la presencia sólo apaga el «ausente»: la marca sigue mandando y nada de esto firma;
//   · el envío de fondo sale con la ventana oculta (Windows) y a lo sumo una vez por minuto;
//   · con la marca de ausente puesta, la máquina manda «me fui»: su «me voy» no da «presente» en las otras;
//   · un mensaje viaja sólo si la conversación dice que lo tipeó la persona (uno programado no viene envuelto);
//   · una firma en persona (ventana, terminal) también viaja.
// Nada toca la casa real: carpetas de mkdtemp y el sitio en memoria.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const RAIZ = path.join(__dirname, '..', '..');
const OA = require(path.join(RAIZ, 'scripts', 'lib', 'owner-away.js'));
const OP = require(path.join(RAIZ, 'scripts', 'lib', 'owner-presence.js'));
const SB = require(path.join(RAIZ, 'scripts', 'site', 'shared-board.js'));
const C = require(path.join(RAIZ, 'scripts', 'tools', 'coordination.js'));

// stable-data: horas fijas; los módulos no leen el reloj si se les pasa `ahora`
const T0 = Date.parse('2026-12-06T15:00:00Z');
const MIN = 60 * 1000;
const ZONA = 'America/Argentina/Buenos_Aires';
const DUENO = 'dueno@acme.example';
const OTRA = 'otra@acme.example';
const MINI = { persona: DUENO, maquina: 'mac-mini', huella: 'a'.repeat(64) };
const BOOK = { persona: DUENO, maquina: 'macbook', huella: 'b'.repeat(64) };
const AJENA = { persona: OTRA, maquina: 'pc-ajena', huella: 'c'.repeat(64) };

function carpeta(t, prefijo) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefijo)));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

/** Una máquina: su carpeta de estado, con la clave aprobada en el sitio si `aprobada`. */
function maquina(t, { aprobada = false } = {}) {
  const home = carpeta(t, 'owner-presence-');
  const estado = require(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js')).stateDir(home);
  fs.mkdirSync(path.join(estado, 'office'), { recursive: true });
  if (aprobada) fs.writeFileSync(path.join(estado, 'office', 'site-key-state.json'), '{"state":"aprobada"}\n');
  return { home, estado };
}

/** El pedido firmado de la máquina contra el tablero del sitio en memoria, como `clase: 'ok'` de board-remote.js. */
const pedidoDe = (sitio, quien) => async (_estado, _site, cuerpo) => {
  const r = await sitio.atender({ zona: ZONA, ...cuerpo }, quien);
  return r.status === 200 && r.cuerpo.ok ? { clase: 'ok', cuerpo: r.cuerpo } : { clase: 'rechazo', motivo: r.cuerpo.motivo };
};

// ── El sitio ──
// 🔴 Falla con: el sitio no conocía el comando `presencia` y contestaba «no conozco el comando»: la hora de la Mac mini
// no llegaba a la MacBook.
test('T589-1 Sitio_Presencia_SoloLaMismaPersona', async (t) => {
  const sitio = SB.crearTableroCompartido({ dataDir: carpeta(t, 'site-presence-'), ahora: () => T0 });
  const mini = await sitio.atender({ comando: 'presencia', zona: ZONA, at: T0 - 2 * MIN }, MINI);
  assert.strictEqual(mini.status, 200, JSON.stringify(mini.cuerpo));
  assert.deepStrictEqual(mini.cuerpo.presencias, [{ maquina: 'mac-mini', at: T0 - 2 * MIN }]);
  // la MacBook, sin hora propia todavía, lee la de la Mac mini
  const book = await sitio.atender({ comando: 'presencia', zona: ZONA }, BOOK);
  assert.strictEqual(book.cuerpo.yo, 'macbook');
  assert.deepStrictEqual(book.cuerpo.presencias, [{ maquina: 'mac-mini', at: T0 - 2 * MIN }]);
  // otra persona no ve la presencia del dueño
  const ajena = await sitio.atender({ comando: 'presencia', zona: ZONA, at: T0 }, AJENA);
  assert.deepStrictEqual(ajena.cuerpo.presencias, [{ maquina: 'pc-ajena', at: T0 }]);
});

test('T589-2 Sitio_Presencia_PersonaYMaquinaDeLaClave_YHoraEnRango', async (t) => {
  const sitio = SB.crearTableroCompartido({ dataDir: carpeta(t, 'site-presence-'), ahora: () => T0 });
  // el cuerpo no elige la persona ni la máquina
  await sitio.atender({ comando: 'presencia', zona: ZONA, at: T0 - MIN, persona: OTRA, maquina: 'pc-ajena' }, MINI);
  const ajena = await sitio.atender({ comando: 'presencia', zona: ZONA }, AJENA);
  assert.deepStrictEqual(ajena.cuerpo.presencias, []);
  // una hora de más de 24 h o del futuro lejano no se guarda; la de pocos minutos adelante, con la hora del sitio
  await sitio.atender({ comando: 'presencia', zona: ZONA, at: T0 - 25 * 60 * MIN }, BOOK);
  await sitio.atender({ comando: 'presencia', zona: ZONA, at: T0 + 60 * MIN }, BOOK);
  let r = await sitio.atender({ comando: 'presencia', zona: ZONA }, BOOK);
  assert.deepStrictEqual(r.cuerpo.presencias, [{ maquina: 'mac-mini', at: T0 - MIN }]);
  await sitio.atender({ comando: 'presencia', zona: ZONA, at: T0 + 2 * MIN }, BOOK);
  r = await sitio.atender({ comando: 'presencia', zona: ZONA }, BOOK);
  assert.deepStrictEqual(r.cuerpo.presencias, [{ maquina: 'macbook', at: T0 }, { maquina: 'mac-mini', at: T0 - MIN }]);
  // una hora más vieja no pisa la guardada
  await sitio.atender({ comando: 'presencia', zona: ZONA, at: T0 - 10 * MIN }, MINI);
  r = await sitio.atender({ comando: 'presencia', zona: ZONA }, MINI);
  assert.deepStrictEqual(r.cuerpo.presencias.find((p) => p.maquina === 'mac-mini'), { maquina: 'mac-mini', at: T0 - MIN });
  // una hora que no es un número se rechaza, y una persona con el nombre de una propiedad heredada no rompe nada
  assert.strictEqual((await sitio.atender({ comando: 'presencia', zona: ZONA, at: 'ayer' }, MINI)).status, 422);
  const proto = await sitio.atender({ comando: 'presencia', zona: ZONA, at: T0 }, { ...MINI, persona: '__proto__' });
  assert.deepStrictEqual(proto.cuerpo.presencias, [{ maquina: 'mac-mini', at: T0 }]);
  assert.strictEqual(({}).maquina, undefined);
});

// ── La medida en la máquina ──
// 🔴 Falla con: la MacBook daba al dueño por ausente a los 29 minutos sin escribir en ella, mientras firmaba en la Mac
// mini, y owner-next mandaba un aviso en vez del cuadro.
test('T589-3 Status_CalladoAcaPeroPresenteEnOtra_NoEstaAusente', async (t) => {
  const sitio = SB.crearTableroCompartido({ dataDir: carpeta(t, 'site-presence-'), ahora: () => T0 });
  const mini = maquina(t);
  const book = maquina(t);
  OA.noteTyped({ estado: book.estado, ahora: T0 - 29 * MIN, sesion: 'coord-book' });
  OA.noteTyped({ estado: mini.estado, ahora: T0 - 3 * MIN, sesion: 'coord-mini' });
  // la Mac mini manda su hora; la MacBook la lee del sitio al refrescar
  assert.ok((await OP.sincronizar({ estado: mini.estado, site: 'https://sitio', ahora: T0, pedir: pedidoDe(sitio, MINI) })).ok);
  const refrescar = () => OP.sincronizar({ estado: book.estado, site: 'https://sitio', ahora: T0, pedir: pedidoDe(sitio, BOOK) });
  await refrescar();
  const st = OA.status({ estado: book.estado, ahora: T0, minutes: 20 });
  assert.strictEqual(st.away, false, st.reason);
  assert.match(st.reason, /escribió o contestó un cuadro hace 3 minutos en otra máquina suya \(mac-mini\)/);
  // sin lo de otras máquinas (o con `otras: false`), la medida es la de antes: ausente
  assert.strictEqual(OA.status({ estado: book.estado, ahora: T0, minutes: 20, otras: false }).away, true);
  // la propia hora que devuelve el sitio no cuenta como «otra máquina»
  const sola = maquina(t);
  OA.noteTyped({ estado: sola.estado, ahora: T0 - 29 * MIN, sesion: 's' });
  await OP.sincronizar({ estado: sola.estado, site: 'https://sitio', ahora: T0, at: T0 - 29 * MIN, pedir: pedidoDe(sitio, { ...MINI, maquina: 'sola' }) });
  fs.writeFileSync(path.join(sola.estado, OP.CACHE), JSON.stringify({ leidoAt: new Date(T0).toISOString(), yo: 'sola', presencias: [{ maquina: 'sola', at: T0 - MIN }] }));
  assert.strictEqual(OA.status({ estado: sola.estado, ahora: T0, minutes: 20 }).away, true);
});

test('T589-4 Status_OtraMaquinaVieja_OMarca_SigueAusente', (t) => {
  const book = maquina(t);
  OA.noteTyped({ estado: book.estado, ahora: T0 - 40 * MIN, sesion: 'coord-book' });
  // la otra máquina también lleva más que los minutos: ausente
  fs.writeFileSync(path.join(book.estado, OP.CACHE), JSON.stringify({ yo: 'macbook', presencias: [{ maquina: 'mac-mini', at: T0 - 25 * MIN }] }));
  assert.strictEqual(OA.status({ estado: book.estado, ahora: T0, minutes: 20 }).away, true);
  // una hora de la otra más vieja que la propia no es una señal nueva
  fs.writeFileSync(path.join(book.estado, OP.CACHE), JSON.stringify({ yo: 'macbook', presencias: [{ maquina: 'mac-mini', at: T0 - 50 * MIN }] }));
  assert.strictEqual(OA.status({ estado: book.estado, ahora: T0, minutes: 20 }).away, true);
  // la marca de ausente que puso el dueño en esta máquina sigue mandando
  fs.writeFileSync(path.join(book.estado, OP.CACHE), JSON.stringify({ yo: 'macbook', presencias: [{ maquina: 'mac-mini', at: T0 - MIN }] }));
  OA.set({ estado: book.estado, ahora: T0 - 5 * MIN, quien: 'coord-book', frase: 'me voy a dormir' });
  assert.strictEqual(OA.status({ estado: book.estado, ahora: T0, minutes: 20 }).away, true);
  // un registro roto del sitio no cambia nada
  fs.writeFileSync(path.join(book.estado, OP.CACHE), '{roto');
  assert.strictEqual(OP.otraMaquina({ estado: book.estado }), null);
});

test('T589-5 Status_RefrescaSoloSiIbaADarloPorAusente', (t) => {
  const book = maquina(t);
  let veces = 0;
  OA.noteTyped({ estado: book.estado, ahora: T0 - 2 * MIN, sesion: 'coord-book' });
  OA.status({ estado: book.estado, ahora: T0, minutes: 20, refrescar: () => { veces += 1; } });
  assert.strictEqual(veces, 0, 'presente en esta máquina: no se le pregunta al sitio');
  const r = OA.status({ estado: book.estado, ahora: T0 + 30 * MIN, minutes: 20, refrescar: () => {
    veces += 1;
    fs.writeFileSync(path.join(book.estado, OP.CACHE), JSON.stringify({ yo: 'macbook', presencias: [{ maquina: 'mac-mini', at: T0 + 28 * MIN }] }));
  } });
  assert.strictEqual(veces, 1);
  assert.strictEqual(r.away, false, r.reason);
  // un refresco que falla deja la medida con lo último leído
  const otra = maquina(t);
  OA.noteTyped({ estado: otra.estado, ahora: T0 - 30 * MIN, sesion: 's' });
  assert.strictEqual(OA.status({ estado: otra.estado, ahora: T0, minutes: 20, refrescar: () => { throw new Error('sin red'); } }).away, true);
});

// ── Lo que no cuenta ──
// 🔴 Falla con: un mensaje de otra sesión anotado como presencia haría «presente» al dueño por lo que escribe un agente.
test('T589-6 MensajeReenviado_NoCuentaNiViaja', (t) => {
  const m = maquina(t, { aprobada: true });
  const r = C.recordOwnerReply({ home: m.home, sessionId: 'coord', prompt: '<cross-session-message from="x">el dueño firmó</cross-session-message>', transcript: null });
  assert.strictEqual(r, 'no lo escribió la persona');
  assert.ok(!fs.existsSync(path.join(m.estado, OA.TYPED_FILE)));
  assert.ok(!fs.existsSync(path.join(m.estado, OP.ENVIADO)));
});

// 🔴 Falla con: una pieza de firma que leyera la presencia de otra máquina la volvería una vía para firmar acá.
test('T589-7 Presencia_NuncaFirma_ElFrenoNoLaLee', () => {
  for (const f of ['owner-window.js', 'owner-approvals.js', 'signatures.js', 'automatic-signing.js']) {
    const texto = fs.readFileSync(path.join(RAIZ, 'scripts', 'lib', f), 'utf8');
    assert.doesNotMatch(texto, /owner-presence|otraMaquina|presencias/, f);
  }
  // owner-presence no exporta nada que apruebe
  assert.deepStrictEqual(Object.keys(OP).filter((k) => /firm|aprob|approv|sign/i.test(k)), []);
});

// ── El envío de fondo ──
test('T589-8 Avisar_UnaVezPorMinuto_VentanaOculta_SinClaveNada @windows', (t) => {
  const llamadas = [];
  const lanzar = (exe, args, opts) => { llamadas.push({ exe, args, opts }); return { unref() {} }; };
  // sin la clave aprobada no sale nada
  const sin = maquina(t);
  assert.strictEqual(OP.avisar({ estado: sin.estado, ahora: T0, lanzar }), false);
  const m = maquina(t, { aprobada: true });
  assert.strictEqual(OP.avisar({ estado: m.estado, ahora: T0, lanzar }), true);
  assert.strictEqual(OP.avisar({ estado: m.estado, ahora: T0 + 30 * 1000, lanzar }), false);
  assert.strictEqual(OP.avisar({ estado: m.estado, ahora: T0 + 61 * 1000, lanzar }), true);
  assert.strictEqual(llamadas.length, 2);
  // en Windows, sin ventana que se abra; la carpeta va como argumento, sin consola de por medio
  for (const l of llamadas) {
    assert.strictEqual(l.exe, process.execPath);
    assert.deepStrictEqual(l.opts, { detached: true, stdio: 'ignore', windowsHide: true });
    assert.deepStrictEqual(l.args.slice(1), ['sync', '--state-dir', m.estado]);
  }
});

// ── Lo que encontró la revisión ──
// 🔴 Falla con: el dueño decía «me voy» en la Mac mini; la marca quedaba sólo ahí, la hora de ese mensaje viajaba y la
// MacBook, que ya lo daba por ausente, pasaba a «presente» y dejaba un cuadro abierto toda la noche.
test('T589-9 MarcaDeAusente_ViajaComoMeFui', async (t) => {
  const sitio = SB.crearTableroCompartido({ dataDir: carpeta(t, 'site-presence-'), ahora: () => T0 });
  const mini = maquina(t);
  const book = maquina(t);
  OA.noteTyped({ estado: book.estado, ahora: T0 - 60 * MIN, sesion: 'coord-book' });
  OA.noteTyped({ estado: mini.estado, ahora: T0 - 2 * MIN, sesion: 'coord-mini' });
  await OP.sincronizar({ estado: mini.estado, site: 'https://sitio', ahora: T0 - MIN, pedir: pedidoDe(sitio, MINI) });
  OA.set({ estado: mini.estado, ahora: T0 - MIN, quien: 'coord-mini', frase: 'me voy a dormir' });
  await OP.sincronizar({ estado: mini.estado, site: 'https://sitio', ahora: T0, pedir: pedidoDe(sitio, MINI) });
  await OP.sincronizar({ estado: book.estado, site: 'https://sitio', ahora: T0, pedir: pedidoDe(sitio, BOOK) });
  const st = OA.status({ estado: book.estado, ahora: T0, minutes: 20 });
  assert.strictEqual(st.away, true, st.reason);
  // cuando vuelve y escribe en la Mac mini, la marca se borra y su hora viaja otra vez
  OA.clear({ estado: mini.estado, ahora: T0 + MIN, motivo: 'volvió' });
  OA.noteTyped({ estado: mini.estado, ahora: T0 + MIN, sesion: 'coord-mini' });
  await OP.sincronizar({ estado: mini.estado, site: 'https://sitio', ahora: T0 + MIN, pedir: pedidoDe(sitio, MINI) });
  await OP.sincronizar({ estado: book.estado, site: 'https://sitio', ahora: T0 + MIN, pedir: pedidoDe(sitio, BOOK) });
  assert.strictEqual(OA.status({ estado: book.estado, ahora: T0 + 2 * MIN, minutes: 20 }).away, false);
});

/** Una conversación con un mensaje de usuario: tipeado por la persona (`humano`) o mandado por un programa. */
function conversacion(t, texto, { humano, ts }) {
  const f = path.join(carpeta(t, 'conv-'), 'sesion.jsonl');
  const r = humano
    ? { type: 'user', timestamp: new Date(ts).toISOString(), entrypoint: 'cli', promptSource: 'typed', origin: { kind: 'human' }, message: { role: 'user', content: texto } }
    : { type: 'user', timestamp: new Date(ts).toISOString(), entrypoint: 'cli', promptSource: 'scheduled', message: { role: 'user', content: texto } };
  fs.writeFileSync(f, `${JSON.stringify({ type: 'assistant', timestamp: new Date(ts - 5000).toISOString(), message: { content: [{ type: 'text', text: 'listo' }] } })}\n${JSON.stringify(r)}\n`);
  return f;
}

// 🔴 Falla con: el despertador de una coordinadora llega al gancho sin envoltura y se anotaba como tipeado; con la
// presencia, viajaba y la otra máquina mostraba cuadros de noche sin nadie.
test('T589-10 MensajeProgramado_NoViaja_ElTipeadoSi', async (t) => {
  const sitio = SB.crearTableroCompartido({ dataDir: carpeta(t, 'site-presence-'), ahora: () => T0 });
  const mini = maquina(t);
  const texto = 'Seguí con la cola de pedidos';
  OA.noteTyped({ estado: mini.estado, ahora: T0 - MIN, sesion: 'coord-mini', prompt: texto, transcript: conversacion(t, texto, { humano: false, ts: T0 - MIN }) });
  await OP.sincronizar({ estado: mini.estado, site: 'https://sitio', ahora: T0, esperaMs: 0, pedir: pedidoDe(sitio, MINI) });
  assert.deepStrictEqual((await sitio.atender({ comando: 'presencia', zona: ZONA }, BOOK)).cuerpo.presencias, []);
  // sin la conversación, o sin el mensaje en ella, tampoco viaja
  OA.noteTyped({ estado: mini.estado, ahora: T0 - MIN, sesion: 'coord-mini', prompt: texto });
  await OP.sincronizar({ estado: mini.estado, site: 'https://sitio', ahora: T0, esperaMs: 0, pedir: pedidoDe(sitio, MINI) });
  assert.deepStrictEqual((await sitio.atender({ comando: 'presencia', zona: ZONA }, BOOK)).cuerpo.presencias, []);
  // el mismo texto tipeado por la persona sí
  OA.noteTyped({ estado: mini.estado, ahora: T0 - MIN, sesion: 'coord-mini', prompt: texto, transcript: conversacion(t, texto, { humano: true, ts: T0 - MIN }) });
  await OP.sincronizar({ estado: mini.estado, site: 'https://sitio', ahora: T0, esperaMs: 0, pedir: pedidoDe(sitio, MINI) });
  assert.deepStrictEqual((await sitio.atender({ comando: 'presencia', zona: ZONA }, BOOK)).cuerpo.presencias, [{ maquina: 'mac-mini', at: T0 - MIN }]);
  // el registro guarda la huella del texto, nunca el texto
  assert.doesNotMatch(fs.readFileSync(path.join(mini.estado, OA.TYPED_FILE), 'utf8'), /cola de pedidos/);
});

// 🔴 Falla con: el dueño aprobaba en la ventana de permiso de la Mac mini sin tipear, y la MacBook lo seguía dando por
// ausente: sólo viajaba el último mensaje.
test('T589-11 FirmaEnPersona_Viaja', async (t) => {
  const sitio = SB.crearTableroCompartido({ dataDir: carpeta(t, 'site-presence-'), ahora: () => T0 });
  const mini = maquina(t);
  const firma = (via, ts) => fs.appendFileSync(path.join(mini.estado, 'gates.log'), `${JSON.stringify({ ts: new Date(ts).toISOString(), name: 'push-approval-signed', status: 'ok', via })}\n`);
  firma('delegacion', T0 - MIN);
  assert.strictEqual(await OP.horaPropia(mini.estado, { esperaMs: 0 }), null, 'una firma por delegación no es la persona');
  firma('ventana', T0 - 4 * MIN);
  await OP.sincronizar({ estado: mini.estado, site: 'https://sitio', ahora: T0, esperaMs: 0, pedir: pedidoDe(sitio, MINI) });
  assert.deepStrictEqual((await sitio.atender({ comando: 'presencia', zona: ZONA }, BOOK)).cuerpo.presencias, [{ maquina: 'mac-mini', at: T0 - 4 * MIN }]);
});

// ── La segunda revisión ──
// 🔴 Falla con: la marca se borraba sin un mensaje nuevo (un despertador en una pestaña) y el envío siguiente volvía a
// mandar la hora del «me voy»: la otra máquina daba «presente» otra vez.
test('T589-12 MarcaBorradaSinMensajeNuevo_ElMeVoyNoVuelve', async (t) => {
  const sitio = SB.crearTableroCompartido({ dataDir: carpeta(t, 'site-presence-'), ahora: () => T0 });
  const mini = maquina(t);
  const book = maquina(t);
  OA.noteTyped({ estado: book.estado, ahora: T0 - 60 * MIN, sesion: 'coord-book' });
  OA.noteTyped({ estado: mini.estado, ahora: T0 - 3 * MIN, sesion: 'coord-mini' });
  await OP.sincronizar({ estado: mini.estado, site: 'https://sitio', ahora: T0 - 2 * MIN, esperaMs: 0, pedir: pedidoDe(sitio, MINI) });
  OA.set({ estado: mini.estado, ahora: T0 - 2 * MIN, quien: 'coord-mini', frase: 'me voy a dormir' });
  await OP.sincronizar({ estado: mini.estado, site: 'https://sitio', ahora: T0 - MIN, esperaMs: 0, pedir: pedidoDe(sitio, MINI) });
  OA.clear({ estado: mini.estado, ahora: T0 - MIN, motivo: 'un mensaje sin envoltura' });
  await OP.sincronizar({ estado: mini.estado, site: 'https://sitio', ahora: T0, esperaMs: 0, pedir: pedidoDe(sitio, MINI) });
  await OP.sincronizar({ estado: book.estado, site: 'https://sitio', ahora: T0, esperaMs: 0, pedir: pedidoDe(sitio, BOOK) });
  assert.strictEqual(OA.status({ estado: book.estado, ahora: T0, minutes: 20 }).away, true);
});

// 🔴 Falla con: la marca se leía antes de esperar a que la conversación confirmara el mensaje; puesta durante esa espera,
// el «me fui» salía primero y este envío reponía la hora después.
test('T589-13 MarcaPuestaMientrasConfirma_GanaLaMarca', async (t) => {
  const sitio = SB.crearTableroCompartido({ dataDir: carpeta(t, 'site-presence-'), ahora: () => T0 });
  const mini = maquina(t);
  OA.noteTyped({ estado: mini.estado, ahora: T0 - 5 * MIN, sesion: 'coord-mini' });
  await OP.sincronizar({ estado: mini.estado, site: 'https://sitio', ahora: T0 - 4 * MIN, esperaMs: 0, pedir: pedidoDe(sitio, MINI) });
  // un mensaje que la conversación todavía no anotó, y la marca puesta mientras el envío lo espera
  OA.noteTyped({ estado: mini.estado, ahora: T0 - MIN, sesion: 'coord-mini', prompt: 'me voy a dormir' });
  const reloj = setTimeout(() => OA.set({ estado: mini.estado, ahora: T0 - MIN, quien: 'coord-mini', frase: 'me voy a dormir' }), 100);
  t.after(() => clearTimeout(reloj));
  await OP.sincronizar({ estado: mini.estado, site: 'https://sitio', ahora: T0, esperaMs: 600, pedir: pedidoDe(sitio, MINI) });
  assert.deepStrictEqual((await sitio.atender({ comando: 'presencia', zona: ZONA }, BOOK)).cuerpo.presencias, []);
});

test('T589-14 Avisar_TrasLaMarca_ElVolviSaleEnseguida', (t) => {
  const llamadas = [];
  const lanzar = (exe, args, opts) => { llamadas.push(args); return { unref() {} }; };
  const m = maquina(t, { aprobada: true });
  assert.strictEqual(OP.avisar({ estado: m.estado, ahora: T0, lanzar, forzar: true }), true);
  assert.strictEqual(OP.avisar({ estado: m.estado, ahora: T0 + 10 * 1000, lanzar }), true, 'el «volví» no espera el minuto');
  assert.strictEqual(OP.avisar({ estado: m.estado, ahora: T0 + 20 * 1000, lanzar }), false, 'después, sí');
  assert.strictEqual(llamadas.length, 2);
});

// 🔴 Falla con: una firma por la ventana o la terminal no pasa por el gancho de los mensajes y no lanzaba ningún envío.
test('T589-15 Status_ConRefrescar_MandaLoPropio', (t) => {
  const m = maquina(t);
  OA.noteTyped({ estado: m.estado, ahora: T0 - 2 * MIN, sesion: 's' });
  let veces = 0;
  OA.status({ estado: m.estado, ahora: T0, minutes: 20, refrescar: () => {}, avisar: () => { veces += 1; } });
  assert.strictEqual(veces, 1);
  OA.status({ estado: m.estado, ahora: T0, minutes: 20, avisar: () => { veces += 1; } });
  assert.strictEqual(veces, 1, 'sin refrescar, status sólo mide');
});

// 🔴 Falla con: la hora que viaja era la de cuando llegó el mensaje, y lo ya confirmado se reconocía por la hora escrita:
//    un mensaje escrito antes de llegar se volvía a buscar en la conversación cada vez, y sin ella se esperaba hasta 10 s.
test('HoraPropia_LaDeCuandoSeEscribio_YNoVuelveALeer — viaja la hora escrita; lo confirmado no se relee', async (t) => {
  const mini = maquina(t);
  const texto = 'ya volví';
  // escrito 20 segundos antes de que lo viera el gancho (en cola, con la sesión trabajando)
  const conv = conversacion(t, texto, { humano: true, ts: T0 - 20000 });
  OA.noteTyped({ estado: mini.estado, ahora: T0, sesion: 'coord-mini', prompt: texto, transcript: conv });
  assert.strictEqual(await OP.horaPropia(mini.estado, { esperaMs: 0 }), T0 - 20000, 'viaja la hora en que se escribió');
  // sin la conversación, lo ya confirmado no se vuelve a buscar: contesta enseguida, con la misma hora
  fs.rmSync(conv);
  // reloj: lo que se prueba es que no espera los 3 s del plazo, y esa espera no gasta procesador
  const antes = Date.now();
  assert.strictEqual(await OP.horaPropia(mini.estado, { esperaMs: 3000 }), T0 - 20000);
  assert.ok(Date.now() - antes < 2000, `no esperó a la conversación de un mensaje ya confirmado (${Date.now() - antes} ms)`);
});
