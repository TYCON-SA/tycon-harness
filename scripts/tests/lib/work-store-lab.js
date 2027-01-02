'use strict';
/*
 * work-store-lab.js — lo compartido de las pruebas de los turnos y de en qué va cada tarea (site-work-store.test.js,
 * site-work-progress.test.js y my-work.test.js).
 *
 * Dos niveles. `open(dir)`: el guardado solo, con una carpeta temporal y un reloj puesto a mano. `openSite()`: el sitio de
 * verdad, con su puerta firmada, su disco y máquinas que mandan su lista.
 *
 * stable-data: las horas salen de `NOW` y de un reloj puesto a mano.
 */
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');

const SITE = path.join(__dirname, '..', '..', 'site');
const store = () => require(path.join(SITE, 'work-store.js'));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'work-store-'));
const remove = (dir) => fs.rmSync(dir, { recursive: true, force: true });

const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;
const NOW = Date.UTC(2026, 11, 4, 13, 0);
const TURN = 30 * MIN;
const A = 'dev.a@acme.example';
const A_ALT = 'dev.a@otro.example';
const B = 'dev.b@acme.example';
const LEAD = 'lead@acme.example';

const card = (id, proyecto = 'acme/web', extra = {}) => ({ id: String(id), proyecto, ...extra });
const ref = (id, project = 'acme/web', platform = 'tool-a') => ({ platform, project, id: String(id) });
/** La lista buena de una herramienta, como la da el centro del sitio. */
const list = (pedidos, { platform = 'tool-a', readAt = NOW, cut = false } = {}) => ({ plataforma: platform, estado: 'medido', medido_en: new Date(readAt).toISOString(), recortado: cut, pedidos });

/** Un guardado con su reloj y sus listas: `lists` es `{ persona: [lista] }`. */
function open(dir, { clock = { t: NOW }, lists = {}, ...rest } = {}) {
  const log = [];
  const s = store().createWorkStore({ dataDir: dir, now: () => clock.t, log: (l) => log.push(l), cardListsOf: (person) => ({ person, lists: lists[person] || [] }), ...rest });
  const ask = (comando, who, id, extra = {}) => s.handle({ comando: `work-${comando}`, ref: typeof id === 'object' ? id : ref(id), session: who.session, every_minutes: 5, ...extra }, { persona: who.persona, maquina: who.maquina });
  return { s, ask, clock, log, lists };
}
const S1 = { persona: A, maquina: 'maquina-a', session: 's1' };
const S2 = { persona: A, maquina: 'maquina-a', session: 's2' };
const S1_OTHER_MACHINE = { persona: A, maquina: 'maquina-a2', session: 's1' };
const SB = { persona: B, maquina: 'maquina-b', session: 'sb' };
const both = (...ids) => ({ [A]: [list(ids.map((i) => card(i)))], [B]: [list(ids.map((i) => card(i)))] });

const granted = (r, n) => { assert.strictEqual(r.status, 200, JSON.stringify(r.cuerpo)); assert.strictEqual(r.cuerpo.ok, true); if (n !== undefined) assert.strictEqual(r.cuerpo.n, n); return r.cuerpo; };
const refused = (r, codigo) => { assert.strictEqual(r.status, 409, JSON.stringify(r.cuerpo)); assert.strictEqual(r.cuerpo.ok, false); assert.strictEqual(r.cuerpo.codigo, codigo); return r.cuerpo; };
const namesNobody = (body) => { for (const k of ['person', 'machine', 'until']) assert.ok(!(k in body), `no dice ${k}: ${JSON.stringify(body)}`); };

const folder = (dir, r, n) => path.join(store().cardFolder(dir, r), String(n));
/** Un número armado a mano: lo que dejó una sesión en el disco. */
function arm(dir, r, n, { who = null, untils = [], released = false, mtime = null } = {}) {
  const f = folder(dir, r, n);
  fs.mkdirSync(f, { recursive: true });
  if (who) fs.writeFileSync(path.join(f, 'who.json'), JSON.stringify({ person: who.persona, machine: who.maquina, session: who.session }));
  for (const u of untils) fs.writeFileSync(path.join(f, `until-${u}`), '');
  if (released) fs.writeFileSync(path.join(f, 'released'), '');
  if (mtime !== null) fs.utimesSync(f, new Date(mtime), new Date(mtime));
  return f;
}

/** Una promesa que se cumple desde afuera. */
function signal() { let fire; const p = new Promise((r) => { fire = r; }); return { p, fire }; }
/** Un disco que se detiene antes de la primera escritura cuyo nombre cumple `re`, hasta que se lo suelta. */
function stoppedBefore(op, re) {
  const reached = signal();
  const go = signal();
  let used = false;
  const fsp = { ...fs.promises, [op]: async (f, ...rest) => { if (!used && re.test(path.basename(String(f)))) { used = true; reached.fire(); await go.p; } return fs.promises[op](f, ...rest); } };
  return { fsp, reached: reached.p, go: go.fire };
}
/** Un disco que falla en las operaciones cuyo nombre cumple `re`, mientras `broken.on`. */
function failing(op, re, broken = { on: true }) {
  return { ...fs.promises, [op]: async (f, ...rest) => { if (broken.on && re.test(path.basename(String(f)))) throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' }); return fs.promises[op](f, ...rest); } };
}

// ── El sitio de verdad ───────────────────────────────────────────────────────────────────────────────────────────────

const sha = (c) => crypto.createHash('sha256').update(c).digest('hex');
const confirmed = (person) => ({ person, reported_sha256: sha(person), confirmed_by: LEAD, confirmed_on: '2026-10-15' });
const MACHINES = { 'maquina-a': A, 'maquina-a2': A_ALT, 'maquina-b': B, 'maquina-l': LEAD };
const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

/**
 * El sitio con su centro de máquinas, su disco y un reloj puesto a mano. Se firma con su dirección pública, que no es donde
 * escucha; con `ownAddress` sí lo es, para quien le habla como una máquina de verdad.
 */
async function openSite({ noDisk = false, t = NOW, ownAddress = false } = {}) {
  const H = require('./site-harness.js');
  const { arrancarEmisor } = require('./fake-oidc.js');
  const { par, WS, F, SL } = require('./offices-harness.js');
  const { esperarHasta } = require('./time-budget.js');
  const { crearSitio } = require(path.join(SITE, 'server.js'));
  const { crearLlaves } = require(path.join(SITE, 'machine-keys.js'));
  const access = require(path.join(SITE, 'access.js'));
  const config = {
    version: 1,
    owners: { default: LEAD },
    site: { access: [{ role: 'maintainer', emails: [LEAD] }, { role: 'dev', emails: [A, A_ALT] }, { role: 'dev', emails: [B] }], mailbox: { provider: 'azure-blob', account: 'cuentax', container: 'runs' } },
    people: { machines: Object.fromEntries(Object.entries(MACHINES).map(([m, p]) => [m, confirmed(p)])) },
  };
  const personas = { informados: H.informados(MACHINES), repos: null };
  const keys = Object.fromEntries(Object.keys(MACHINES).map((m) => [m, par()]));
  const emisor = await arrancarEmisor();
  const fuentes = H.fuentesFijas({ config, personas, cargado: true });
  fuentes.st.huellas = { medido: true, carpetas: Object.fromEntries(Object.entries(keys).map(([m, k]) => [m, { huellas: [k.fingerprint], llena: false }])) };
  const dir = tmp();
  const clock = { t };
  const log = [];
  const note = (l) => log.push(l);
  const port = ownAddress ? await freePort() : 0;
  const publicUrl = ownAddress ? `http://127.0.0.1:${port}` : 'http://127.0.0.1';
  let sitio;
  let base;
  const sockets = [];
  const homes = [];
  const start = async () => {
    const llaves = crearLlaves({ dataDir: dir, ahora: () => clock.t, log: note });
    for (const [i, [m, k]] of Object.entries(keys).entries()) {
      if (llaves.pedir({ publicKey: k.publicKey, fingerprint: k.fingerprint, nombre: m, direccion: `10.0.0.${i + 1}` }).estado === 'aprobada') continue;
      llaves.aprobar(k.fingerprint, LEAD, { huellas: fuentes.st.huellas, reglas: access.crearReglas({ config, modelo: {}, personas }), conBuzon: true });
    }
    sitio = crearSitio({ env: H.envBase({ SITE_OIDC_ISSUER: emisor.issuer, SITE_PUBLIC_URL: publicUrl, ...(noDisk ? {} : { SITE_DATA_DIR: dir }) }), fuentes, llaves, centroOpciones: { repartoMs: 40 }, ahora: () => clock.t, log: note });
    await sitio.iniciar();
    // puerto-fijo: uno libre, pedido recién: la firma lleva la dirección, y el sitio la necesita antes de escuchar
    await new Promise((r) => sitio.server.listen(port, '127.0.0.1', r));
    base = `http://127.0.0.1:${sitio.server.address().port}`;
  };
  const sign = (key, text) => crypto.sign(null, Buffer.from(text), crypto.createPrivateKey(key.privateKey)).toString('base64');
  await start();
  return {
    dir, log, clock, publicUrl,
    /** La máquina se conecta y manda lo asignado a su persona: espera a que el sitio lo guarde. */
    async sends(machine, datos, otras = []) {
      const key = keys[machine];
      let c = sockets.find((x) => x.machine === machine && x.ws.readyState === WS.OPEN);
      if (!c) {
        const ws = new WS(`${base.replace('http', 'ws')}/live/machine`);
        c = { machine, ws, msgs: [] };
        sockets.push(c);
        ws.on('message', (m) => c.msgs.push(JSON.parse(String(m))));
        ws.on('error', () => {});
        const { nonce } = await esperarHasta(() => c.msgs.find((m) => m.type === 'challenge'), { que: 'el desafío', intervalo: 10 });
        ws.send(JSON.stringify({ type: 'auth', publicKey: key.publicKey, fingerprint: key.fingerprint, signature: sign(key, F.signedText(publicUrl, nonce)) }));
        await esperarHasta(() => c.msgs.some((m) => m.type === 'ack'), { que: 'el ack', intervalo: 10 });
      }
      const heard = () => log.filter((l) => l.includes(`asignados de ${machine}:`)).length;
      const before = heard();
      c.ws.send(JSON.stringify({ type: 'asignados', datos: { v: 1, motivo: null, ...datos, ...(otras.length ? { otras } : {}) } }));
      await esperarHasta(() => heard() > before, { que: 'la lista en el sitio', intervalo: 10 });
    },
    /** Un pedido firmado. El reloj del sitio avanza entre uno y otro, salvo con `still`, para no llegar al tope por segundo. */
    async asks(machine, comando, doc = {}, { ahead = 0, still = false } = {}) {
      if (!still) clock.t += 200;
      const key = keys[machine];
      const at = String(clock.t + ahead);
      const body = JSON.stringify({ comando: `work-${comando}`, session: `s-${machine}`, every_minutes: 5, ...doc });
      const r = await H.pedirA(base, '/live/board', { method: 'POST', headers: { 'content-type': 'application/json', [F.BOARD_HEADERS.key]: key.fingerprint, [F.BOARD_HEADERS.time]: at, [F.BOARD_HEADERS.signature]: sign(key, F.boardSignedText(publicUrl, at, F.bodyHash(body))) }, body });
      return { status: r.status, cuerpo: JSON.parse(r.texto), texto: r.texto };
    },
    /** Una casa temporal con la llave aprobada de esa máquina, para correr un comando como si fuera ella. */
    homeOf(machine) {
      const home = tmp();
      homes.push(home);
      const sdir = require('../../setup/harness/tycon-home.js').stateDir(home);
      SL.writeLinkState(sdir, 'aprobada');
      fs.writeFileSync(SL.keyFile(sdir), JSON.stringify(keys[machine]), { mode: 0o600 });
      return home;
    },
    async restart() { await sitio.cerrar(); await start(); },
    async close() { for (const c of sockets) c.ws.terminate(); await sitio.cerrar(); await emisor.cerrar(); [dir, ...homes].forEach(remove); },
  };
}
const failed = ({ platform = 'tool-a', readAt }) => ({ plataforma: platform, estado: 'no_medido', motivo: 'red', medido_en: new Date(readAt).toISOString(), recortado: false });

module.exports = {
  SITE, store, tmp, remove, MIN, DAY, NOW, TURN, A, A_ALT, B, LEAD, card, ref, list, open, S1, S2, S1_OTHER_MACHINE, SB, both,
  granted, refused, namesNobody, folder, arm, signal, stoppedBefore, failing, openSite, failed,
};
