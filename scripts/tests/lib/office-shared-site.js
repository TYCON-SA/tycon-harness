'use strict';
// office-shared-site.js — el sitio real en memoria con un tablero compartido sembrado en su disco, una máquina con su
// clave real y navegadores, para las pruebas del tablero dibujado una vez (historia 8.342). Lo mismo que arma
// site-live-hub.test.js, recortado a lo que esas pruebas usan.
// stable-data: el sitio corre con el reloj real (el inicio de sesión lo pide); quien siembra un tablero pone su hora
// relativa a ese reloj, y lo que se compara son números de fila, no horas.

const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { arrancarEmisor } = require('./fake-oidc.js');
const H = require('./site-harness.js');

const ROOT = path.resolve(H.SITE, '..', '..');
const WS = require(path.join(ROOT, 'scripts', 'tools', 'office', 'vendor', 'ws'));
const F = require(path.join(ROOT, 'scripts', 'tools', 'office', 'fields.js'));
const SL = require(path.join(ROOT, 'scripts', 'tools', 'office', 'site-link.js'));
const { crearSitio } = require(path.join(H.SITE, 'server.js'));
const { crearLlaves } = require(path.join(H.SITE, 'machine-keys.js'));
const access = require(path.join(H.SITE, 'access.js'));

const A = 'dev.a@acme.example';
const LEAD = 'lead@acme.example';
const sha = (c) => crypto.createHash('sha256').update(c).digest('hex');
const ops = (visibility) => ({
  version: 1,
  owners: { default: LEAD },
  site: { access: [{ role: 'maintainer', emails: [LEAD] }, { role: 'dev', emails: [A] }], mailbox: { provider: 'azure-blob', account: 'cuentax', container: 'runs' }, ...(visibility ? { offices: { visibility } } : {}) },
  people: { machines: { 'maquina-a': { person: A, reported_sha256: sha(A), confirmed_by: LEAD, confirmed_on: '2026-10-15' } } },
});
const personas = () => ({ informados: H.informados({ 'maquina-a': A }), repos: null });

const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
async function hasta(cond, ms = 5000, que = 'la condición') {
  const fin = Date.now() + ms;
  while (Date.now() < fin) { if (cond()) return; await pausa(10); }
  throw new Error(`no se cumplió ${que}`);
}
const puertoLibre = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });

/** Siembra el tablero del sitio: `{ raw, hora, zona }` como lo deja un cambio. */
function sembrar(dir, { raw, hora, zona }) {
  const b = path.join(dir, 'board');
  fs.mkdirSync(b, { recursive: true });
  const ids = (raw.pendientes || []).map((r) => Number(String(r.id || 'T-0').slice(2)));
  const ultimo = Math.max(0, ...ids);
  fs.writeFileSync(path.join(b, 'tablero.json'), `${JSON.stringify(raw, null, 2)}\n`);
  fs.writeFileSync(path.join(b, 'tablero-numeros.json'), JSON.stringify({ ultimo, dados: Object.fromEntries((raw.pendientes || []).map((r) => [r.id, r.titulo])) }));
  fs.writeFileSync(path.join(b, 'estado.json'), JSON.stringify({ hubo: true, ultimo, hora, ...(zona ? { zona } : {}) }));
}

async function montar({ tablero = null, visibility } = {}) {
  const emisor = await arrancarEmisor();
  const puerto = await puertoLibre();
  const base = `http://127.0.0.1:${puerto}`;
  const fuentes = H.fuentesFijas({ config: ops(visibility), personas: personas(), cargado: true });
  fuentes.st.huellas = { medido: false, carpetas: {} };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sitio-'));
  if (tablero) sembrar(dir, tablero);
  const registro = [];
  const log = (l) => registro.push(l);
  // el reloj real: el inicio de sesión compara con la hora del emisor de mentira
  const llaves = crearLlaves({ dataDir: dir, log });
  const sitio = crearSitio({ env: H.envBase({ SITE_OIDC_ISSUER: emisor.issuer, SITE_PUBLIC_URL: base, SITE_DATA_DIR: dir }), fuentes, llaves, centroOpciones: { repartoMs: 40 }, log });
  await sitio.iniciar();
  await new Promise((r) => sitio.server.listen(puerto, '127.0.0.1', r));
  const h = {
    base, fuentes, llaves, sitio, dir, registro, emisor,
    pedir: (ruta, o) => H.pedirA(base, ruta, o),
    entrar: async (email) => (await H.ingresar(h, emisor, { sub: `s-${email}`, email, email_verified: true })).sesion,
    async cerrar() { await sitio.cerrar(); await emisor.cerrar(); fs.rmSync(dir, { recursive: true, force: true }); },
  };
  return h;
}

function conectar(h, ruta, { headers = {}, origin } = {}) {
  const ws = new WS(`${h.base.replace('http', 'ws')}${ruta}`, { headers: { ...(origin ? { origin } : {}), ...headers } });
  const c = { ws, msgs: [], cerro: null };
  ws.on('message', (m) => { try { c.msgs.push(JSON.parse(String(m))); } catch { c.msgs.push(String(m)); } });
  ws.on('close', (code) => { c.cerro = code; });
  ws.on('error', () => { if (c.cerro === null) c.cerro = -1; });
  return c;
}

/** Una máquina aprobada y conectada, con su clave real. */
async function maquina(h, nombre) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'clave-'));
  const key = SL.ensureKey(d);
  fs.rmSync(d, { recursive: true, force: true });
  h.llaves.pedir({ publicKey: key.publicKey, fingerprint: key.fingerprint, nombre: 'pista', direccion: '10.0.0.1' });
  h.fuentes.st.huellas = { medido: true, carpetas: { [nombre]: { huellas: [key.fingerprint], llena: false } } };
  const reglas = access.crearReglas({ config: h.fuentes.st.config, modelo: {}, personas: personas() });
  const r = h.llaves.aprobar(key.fingerprint, LEAD, { huellas: h.fuentes.st.huellas, reglas, conBuzon: true });
  assert.strictEqual(r.ok, true, `no se pudo aprobar: ${r.motivo}`);
  const c = conectar(h, '/live/machine');
  await hasta(() => c.msgs.some((m) => m.type === 'challenge') || c.cerro !== null, 3000, 'el desafío');
  const reto = c.msgs.find((m) => m.type === 'challenge');
  const firma = crypto.sign(null, Buffer.from(F.signedText(h.base, reto.nonce)), crypto.createPrivateKey(key.privateKey)).toString('base64');
  c.ws.send(JSON.stringify({ type: 'auth', publicKey: key.publicKey, fingerprint: key.fingerprint, signature: firma }));
  await hasta(() => c.msgs.some((m) => m.type === 'ack') || c.cerro !== null, 3000, 'el ack');
  return c;
}

async function navegador(h, email) {
  const cookie = await h.entrar(email);
  const c = conectar(h, '/live/offices', { origin: h.base, headers: { cookie } });
  await hasta(() => c.msgs.length > 0 || c.cerro !== null, 3000, 'el primer mensaje');
  return c;
}

const oficinas = (nav) => {
  const out = new Map();
  for (const m of nav.msgs) {
    if (!m || m.type !== 'oficinas') continue;
    if (m.entera) out.clear();
    for (const o of m.oficinas || []) out.set(o.id, o);
    for (const id of m.fuera || []) out.delete(id);
  }
  return out;
};

module.exports = { montar, maquina, navegador, oficinas, hasta, sembrar, A, LEAD };
