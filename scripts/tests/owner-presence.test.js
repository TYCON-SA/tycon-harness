'use strict';
// owner-presence.test.js — la presencia del dueño entre sus máquinas.
//
// Lo que no se puede perder:
//   · el dueño que escribe o contesta un cuadro en una máquina no está ausente por silencio en otra suya;
//   · el sitio devuelve sólo las máquinas de la misma persona, y la persona y la máquina son las de la clave, nunca las
//     del cuerpo;
//   · un mensaje reenviado por otra sesión no cuenta: es un dato, no la persona;
//   · la presencia sólo apaga el «ausente»: la marca sigue mandando y nada de esto firma;
//   · el envío de fondo sale con la ventana oculta (Windows) y a lo sumo una vez por minuto.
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
  // una carpeta de Windows con espacios y barras invertidas viaja como un solo argumento
  const win = 'C:\\Users\\Ana Pérez\\.tycon\\state';
  const c = [];
  OP.avisar({ estado: win, ahora: T0, lanzar: (exe, args, opts) => { c.push(args); return null; } });
  assert.deepStrictEqual(c, []);
});
