'use strict';
/*
 * site-assigned-live.test.js — lo asignado en vivo: la máquina manda lo de su persona (mensaje `asignados`), el sitio lo
 * guarda en memoria con la persona de la clave que firmó y lo muestra sólo en el «Inicio» de esa persona, junto con lo de
 * la noche.
 *
 * La seguridad: la persona sale de la clave, nunca del mensaje; una máquina sin confirmar no guarda nada; una máquina que
 * pasó a otra persona no le muestra la lista vieja a nadie; las listas no entran al modelo del sitio, ni a disco, ni a lo
 * que ve quien mantiene. Sin la pieza prendida todo es como hoy.
 * stable-data: las fechas son fijas o salen del reloj de la prueba; las esperas son cortas y acotadas.
 *
 * T15 SiteLink_Asignados_SoloSiElSitioLoAnuncia · T16 SiteLink_Asignados_Recorte64KB · T17 LiveHub_Asignados_PersonaDeLaClave ·
 * T18 LiveHub_Asignados_MaquinaReasignada · T19 Site_Asignados_SoloLaPersona · T20 LiveHub_Asignados_TopeYHora ·
 * T21 Site_Asignados_GanaLoMasNuevo · T24 Config_Assigned_SeccionNueva · T25 SinLaPieza_ComoHoy ·
 * T26 SiteLink_Asignados_CuentaYEnlaceIntactos · T27 Site_Asignados_FallaSinPlataforma · T28 LiveHub_Asignados_FallaNoBorraLaBuena ·
 * 12.1-T15 Inicio_JuntaLasDos · 12.1-T16d Inicio_LaUltimaBuenaDeCadaUna · 12.1-T17 Versiones_Cruzadas · 12.1-T18 Perfil_PideLaVersion ·
 * 12.1-T20 Also_SoloLaOrganizacion · Inicio_CadaTareaDiceSuHerramienta · Inicio_UnaSolaHerramienta_ComoSiempre ·
 * Inicio_HerramientaSinNombre · 12.6-T3 Agente_PrimeraEnInicio · 12.6-T6 Agente_SeSaca · 12.6-T7 Viaja_SoloLaMarca ·
 * 12.6-T8 Versiones_Cruzadas · 12.6-T9 Noche_NoDiceMarca · 12.6-T10 Guia_SinDueno
 */
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const { arrancarEmisor } = require('./lib/fake-oidc.js');
const H = require('./lib/site-harness.js');

const ROOT = path.resolve(H.SITE, '..', '..');
const WS = require(path.join(ROOT, 'scripts', 'tools', 'office', 'vendor', 'ws'));
const F = require(path.join(ROOT, 'scripts', 'tools', 'office', 'fields.js'));
const SL = require(path.join(ROOT, 'scripts', 'tools', 'office', 'site-link.js'));
const { crearSitio } = require(path.join(H.SITE, 'server.js'));
const { crearLlaves } = require(path.join(H.SITE, 'machine-keys.js'));
const access = require(path.join(H.SITE, 'access.js'));
const views = require(path.join(H.SITE, 'views.js'));
const { t } = require(path.join(H.SITE, 'texts.js'));

const A = 'dev.a@acme.example';
const B = 'dev.b@acme.example';
const LEAD = 'lead@acme.example';
const sha = (c) => crypto.createHash('sha256').update(c).digest('hex');
const confirmada = (person) => ({ person, reported_sha256: sha(person), confirmed_by: LEAD, confirmed_on: '2026-10-15' });
function ops({ machines } = {}) {
  return {
    version: 1,
    owners: { default: LEAD },
    site: { access: [{ role: 'maintainer', emails: [LEAD] }, { role: 'dev', emails: [A] }, { role: 'dev', emails: [B] }], mailbox: { provider: 'azure-blob', account: 'cuentax', container: 'runs' } },
    people: { machines: machines || { 'maquina-a': confirmada(A), 'maquina-b': confirmada(B) } },
  };
}
const personasDe = () => ({ informados: H.informados({ 'maquina-a': A, 'maquina-b': B }), repos: null });
const reglasDe = (config) => access.crearReglas({ config, modelo: {}, personas: personasDe() });
function par() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clave-'));
  const key = SL.ensureKey(dir);
  fs.rmSync(dir, { recursive: true, force: true });
  return key;
}
const huellasDe = (porCarpeta) => ({ medido: true, carpetas: Object.fromEntries(Object.entries(porCarpeta).map(([k, v]) => [k, { huellas: v, llena: false }])) });
const puertoLibre = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
async function hasta(cond, ms = 5000, que = 'la condición') {
  // stable-data: el reloj sólo pone el plazo de espera de la prueba; no entra en lo que se compara
  const fin = Date.now() + ms;
  while (Date.now() < fin) { if (cond()) return; await pausa(10); }
  throw new Error(`no se cumplió ${que}`);
}

const HOY = '2026-12-05';
const NOCHE = { estado: 'medido', fecha: HOY, momento: `${HOY}T05:00:00Z`, lista: [
  { id: 101, proyecto: 'Proyecto X', tipo: 'Task', estado: 'Active', asignado: A, dias: 2, enlace: 'https://dev.azure.com/acme/x/_workitems/edit/101', dependencias: false, titulo: 'DE-LA-NOCHE-AZURE', plataforma: 'azure-devops' },
  { id: 7, proyecto: 'acme/web', tipo: 'issue', estado: 'open', asignado: A, dias: null, enlace: 'https://github.com/acme/web/issues/7', dependencias: false, titulo: 'DE-LA-NOCHE-GITHUB', plataforma: 'github' },
] };

/** El sitio real con su centro, su disco y un modelo con lo de la noche. */
async function montar({ config = ops(), modelo = { pedidos: NOCHE }, reloj = null } = {}) {
  const emisor = await arrancarEmisor();
  const puerto = await puertoLibre();
  const base = `http://127.0.0.1:${puerto}`;
  const fuentes = H.fuentesFijas({ config, personas: personasDe(), modelo, cargado: true });
  fuentes.st.huellas = { medido: false, carpetas: {} };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sitio-'));
  const registro = [];
  const ahora = reloj ? () => reloj.t : Date.now;
  const llaves = crearLlaves({ dataDir: dir, ahora, log: (l) => registro.push(l) });
  const sitio = crearSitio({ env: H.envBase({ SITE_OIDC_ISSUER: emisor.issuer, SITE_PUBLIC_URL: base }), fuentes, llaves, centroOpciones: { repartoMs: 40 }, ahora, log: (l) => registro.push(l) });
  await sitio.iniciar();
  await new Promise((r) => sitio.server.listen(puerto, '127.0.0.1', r));
  const h = {
    base, emisor, fuentes, registro, dir, llaves, sitio, centro: sitio.centro,
    pedir: (ruta, o) => H.pedirA(base, ruta, o),
    entrar: async (email) => (await H.ingresar(h, emisor, { sub: `s-${email}`, email, email_verified: true })).sesion,
    quien: (email) => access.quienPide({ email }, { config: fuentes.st.config }),
    async cerrar() { await sitio.cerrar(); await emisor.cerrar(); fs.rmSync(dir, { recursive: true, force: true }); },
  };
  return h;
}
const firmar = (key, texto) => crypto.sign(null, Buffer.from(texto), crypto.createPrivateKey(key.privateKey)).toString('base64');
/** Una máquina a mano, aprobada para su carpeta y ya autenticada. */
async function maquina(h, key, carpeta) {
  h.llaves.pedir({ publicKey: key.publicKey, fingerprint: key.fingerprint, nombre: carpeta, direccion: carpeta === 'maquina-a' ? '10.0.0.1' : '10.0.0.2' });
  const previas = Object.fromEntries(Object.entries(h.fuentes.st.huellas.carpetas || {}).map(([k, v]) => [k, v.huellas]));
  h.fuentes.st.huellas = huellasDe({ ...previas, [carpeta]: [key.fingerprint] });
  assert.strictEqual(h.llaves.aprobar(key.fingerprint, LEAD, { huellas: h.fuentes.st.huellas, reglas: reglasDe(h.fuentes.st.config), conBuzon: true }).ok, true);
  const ws = new WS(`${h.base.replace('http', 'ws')}/live/machine`);
  const c = { ws, msgs: [], cerro: null };
  ws.on('message', (m) => { try { c.msgs.push(JSON.parse(String(m))); } catch { c.msgs.push(String(m)); } });
  ws.on('close', (code) => { c.cerro = code; });
  ws.on('error', () => { if (c.cerro === null) c.cerro = -1; });
  await hasta(() => c.msgs.some((m) => m.type === 'challenge') || c.cerro !== null, 3000, 'el desafío');
  const reto = c.msgs.find((m) => m.type === 'challenge');
  ws.send(JSON.stringify({ type: 'auth', publicKey: key.publicKey, fingerprint: key.fingerprint, signature: firmar(key, F.signedText(h.base, reto.nonce)) }));
  await hasta(() => c.msgs.some((m) => m.type === 'ack') || c.cerro !== null, 3000, 'el ack');
  c.mandar = (datos) => ws.send(JSON.stringify({ type: 'asignados', datos }));
  return c;
}
const fila = (id, titulo, extra = {}) => ({ id: String(id), proyecto: 'Proyecto X', tipo: 'Task', estado: 'Active', asignado: A, dias_en_estado: 1, enlace: `https://dev.azure.com/acme/x/_workitems/edit/${id}`, dependencias: false, titulo, ...extra });
const vivo = (pedidos, extra = {}) => ({ v: 1, estado: 'medido', motivo: null, plataforma: 'azure-devops', medido_en: new Date().toISOString(), recortado: false, pedidos, ...extra });
const inicioDe = async (h, email) => (await h.pedir('/', { cookie: await h.entrar(email) })).texto;
const guardadas = (h, email) => h.centro.asignadosDe(h.quien(email));

// ── Lo que viaja ─────────────────────────────────────────────────────────────────────────────

/** Un sitio de juguete para la conexión de la máquina: firma sin mirar y anuncia lo que se le diga. */
async function sitioDeJuguete(puede) {
  const server = http.createServer((req, res) => { res.writeHead(404); res.end(); });
  const wss = new WS.WebSocketServer({ server, path: '/live/machine' });
  const s = { recibidos: [], conexiones: 0, cerrar: null, ultima: null };
  wss.on('connection', (ws) => {
    s.conexiones += 1;
    s.ultima = ws;
    ws.send(JSON.stringify({ type: 'challenge', nonce: crypto.randomBytes(32).toString('base64') }));
    ws.on('message', (raw) => {
      const m = JSON.parse(String(raw));
      if (m.type === 'auth') { ws.send(JSON.stringify({ type: 'ack', puede })); return; }
      s.recibidos.push(m);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  s.base = `http://127.0.0.1:${server.address().port}`;
  s.cerrar = () => new Promise((r) => { for (const c of wss.clients) c.terminate(); wss.close(); server.close(r); });
  return s;
}
function enlace(base) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maq-'));
  SL.ensureKey(dir);
  SL.writeLinkState(dir, 'pedida');
  const link = SL.createLink({ site: base, sdir: dir, home: os.homedir(), WebSocket: WS, random: () => 0 });
  return { dir, link, parar() { link.stop(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

test('T15 SiteLink_Asignados_SoloSiElSitioLoAnuncia @story-8.343 @ac-12 @ac-13: con el anuncio, uno por medición y uno al reconectar; sin él, ninguno', async () => {
  const s = await sitioDeJuguete(['charla', 'asignados']);
  const m = enlace(s.base);
  try {
    m.link.asignados(vivo([fila(1, 'uno')], { medido_en: '2026-12-05T15:00:00.000Z', nota: 'DETALLE-LOCAL', ultimo_medido: { pedidos: [] } }));
    m.link.start();
    await hasta(() => s.recibidos.some((x) => x.type === 'asignados'), 4000, 'el primero, al conectar');
    const primero = s.recibidos.find((x) => x.type === 'asignados');
    assert.deepStrictEqual(primero.datos.pedidos.map((p) => p.id), ['1']);
    assert.ok(!('nota' in primero.datos) && !('ultimo_medido' in primero.datos), 'nota y ultimo_medido no viajan');
    m.link.asignados(vivo([fila(1, 'uno')], { medido_en: '2026-12-05T15:00:00.000Z' }));
    await pausa(200);
    assert.strictEqual(s.recibidos.filter((x) => x.type === 'asignados').length, 1, 'la misma medición no sale dos veces');
    m.link.asignados(vivo([fila(1, 'uno'), fila(2, 'dos')], { medido_en: '2026-12-05T15:05:00.000Z' }));
    await hasta(() => s.recibidos.filter((x) => x.type === 'asignados').length === 2, 3000, 'la medición nueva');
    s.ultima.terminate();
    await hasta(() => s.conexiones === 2, 8000, 'la reconexión');
    await hasta(() => s.recibidos.filter((x) => x.type === 'asignados').length === 3, 4000, 'la última, al reconectar');
  } finally { m.parar(); await s.cerrar(); }

  const viejo = await sitioDeJuguete(['charla']);
  const n = enlace(viejo.base);
  try {
    n.link.start();
    await hasta(() => viejo.conexiones === 1, 4000, 'la conexión');
    await pausa(200);
    n.link.asignados(vivo([fila(1, 'uno')]));
    await pausa(400);
    assert.deepStrictEqual(viejo.recibidos.filter((x) => x.type === 'asignados'), [], 'a un sitio viejo no se le manda');
    assert.strictEqual(viejo.ultima.readyState, WS.OPEN, 'la conexión sigue');
  } finally { n.parar(); await viejo.cerrar(); }
  assert.ok(F.MESSAGES.toSite.includes('asignados') && F.CAPABILITIES.includes('asignados'), 'el protocolo lo nombra');
});

test('T16 SiteLink_Asignados_Recorte64KB @story-8.343 @ac-12: hasta 200 pedidos y dentro de 64 KB, recortado desde el final', () => {
  const largo = 'palabra '.repeat(40);
  const muchos = Array.from({ length: 400 }, (_, i) => fila(i + 1, `${i + 1} ${largo}`));
  const msg = SL.fitAsignados({ ...vivo(muchos), nota: 'x', ultimo_medido: { pedidos: muchos } }, os.homedir());
  assert.ok(Buffer.byteLength(msg) <= F.MAX_MESSAGE_BYTES, `entra en 64 KB (${Buffer.byteLength(msg)})`);
  const d = JSON.parse(msg);
  assert.strictEqual(d.type, 'asignados');
  assert.strictEqual(d.datos.recortado, true);
  assert.ok(d.datos.pedidos.length <= 200 && d.datos.pedidos.length > 0);
  assert.strictEqual(d.datos.pedidos[0].id, '1', 'se corta desde el final');
  assert.ok(!('nota' in d.datos) && !('ultimo_medido' in d.datos));
  const pocos = JSON.parse(SL.fitAsignados(vivo([fila(1, 'uno')]), os.homedir()));
  assert.strictEqual(pocos.datos.recortado, false, 'lo que entra no se marca');
});

// ── El sitio: de quién es y quién lo ve ──────────────────────────────────────────────────────

test('T17 LiveHub_Asignados_PersonaDeLaClave @story-8.343 @ac-14: cada lista con la persona de su clave; sin confirmar, nada', async () => {
  const h = await montar();
  try {
    const ma = await maquina(h, par(), 'maquina-a');
    const mb = await maquina(h, par(), 'maquina-b');
    ma.mandar({ ...vivo([fila(1, 'LISTA-DE-A')]), persona: B, email: B });
    mb.mandar(vivo([fila(2, 'LISTA-DE-B', { asignado: B })]));
    await hasta(() => guardadas(h, A).length === 1 && guardadas(h, B).length === 1, 3000, 'las dos guardadas');
    assert.deepStrictEqual(guardadas(h, A)[0].pedidos.map((p) => p.titulo), ['LISTA-DE-A'], 'el mensaje que dice ser de B queda con A, el de su clave');
    assert.deepStrictEqual(guardadas(h, B)[0].pedidos.map((p) => p.titulo), ['LISTA-DE-B']);
    // una forma mala cierra como una foto mala
    const mc = await maquina(h, par(), 'maquina-a');
    mc.mandar({ estado: 'medido', pedidos: 'no-es-lista' });
    await hasta(() => mc.cerro !== null, 3000, 'el cierre');
    assert.strictEqual(mc.cerro, 1008);
    // una máquina que dejó de estar confirmada no guarda nada y queda una línea sin el contenido
    const h2 = await montar();
    try {
      const mx = await maquina(h2, par(), 'maquina-a');
      h2.fuentes.st.config = ops({ machines: { 'maquina-b': confirmada(B) } });
      mx.mandar(vivo([fila(3, 'SIN-CONFIRMAR')]));
      await hasta(() => h2.registro.some((l) => /maquina-a/.test(l) && /asignad/.test(l)), 3000, 'la línea del registro');
      assert.deepStrictEqual(guardadas(h2, A), []);
      assert.ok(!h2.registro.join('\n').includes('SIN-CONFIRMAR'), 'el registro no lleva el contenido');
    } finally { await h2.cerrar(); }
  } finally { await h.cerrar(); }
});

test('T18 LiveHub_Asignados_MaquinaReasignada @story-8.343 @ac-15: si la máquina pasó a otra persona, la lista vieja no se le muestra a nadie', async () => {
  const h = await montar();
  try {
    const ma = await maquina(h, par(), 'maquina-a');
    ma.mandar(vivo([fila(1, 'DE-CUANDO-ERA-DE-A')]));
    await hasta(() => guardadas(h, A).length === 1, 3000, 'guardada para A');
    h.fuentes.st.config = ops({ machines: { 'maquina-a': confirmada(B), 'maquina-b': confirmada(B) } });
    assert.deepStrictEqual(guardadas(h, A), [], 'A ya no la ve');
    assert.deepStrictEqual(guardadas(h, B), [], 'B tampoco: es de antes');
    assert.ok(!(await inicioDe(h, B)).includes('DE-CUANDO-ERA-DE-A'));
  } finally { await h.cerrar(); }
});

test('T19 Site_Asignados_SoloLaPersona @story-8.343 @ac-16: sólo el Inicio de la persona; ni el modelo, ni otras vistas, ni disco', async () => {
  const h = await montar();
  try {
    const modeloAntes = JSON.stringify(h.fuentes.st.modelo);
    const sugeridosAntes = JSON.stringify(reglasDe(h.fuentes.st.config).sugeridosDe ? access.crearReglas({ config: h.fuentes.st.config, modelo: h.fuentes.st.modelo, personas: personasDe() }).sugeridosDe(A) : null);
    const ma = await maquina(h, par(), 'maquina-a');
    ma.mandar(vivo([fila(55, 'SOLO-PARA-A')]));
    await hasta(() => guardadas(h, A).length === 1, 3000, 'guardada');
    assert.ok((await inicioDe(h, A)).includes('SOLO-PARA-A'), 'la persona la ve');
    assert.ok(!(await inicioDe(h, B)).includes('SOLO-PARA-A'), 'otra persona no');
    assert.ok(!(await inicioDe(h, LEAD)).includes('SOLO-PARA-A'), 'quien mantiene tampoco');
    const api = await h.pedir('/api/inicio', { cookie: await h.entrar(A) });
    assert.ok(api.texto.includes('SOLO-PARA-A'), 'el Inicio en JSON de la persona, también');
    assert.ok(!(await h.pedir('/api/inicio', { cookie: await h.entrar(B) })).texto.includes('SOLO-PARA-A'));
    assert.strictEqual(JSON.stringify(h.fuentes.st.modelo), modeloAntes, 'el modelo del sitio no cambia');
    assert.strictEqual(JSON.stringify(access.crearReglas({ config: h.fuentes.st.config, modelo: h.fuentes.st.modelo, personas: personasDe() }).sugeridosDe(A)), sugeridosAntes, 'las sugerencias no cambian');
    assert.ok(!JSON.stringify(h.fuentes.st.config).includes('SOLO-PARA-A'), 'las identidades no cambian');
    // la pestaña Oficinas no la lleva
    const cookie = await h.entrar(LEAD);
    const nav = new WS(`${h.base.replace('http', 'ws')}/live/offices`, { headers: { origin: h.base, cookie } });
    const msgs = [];
    nav.on('message', (m) => msgs.push(String(m)));
    await hasta(() => msgs.length > 0, 3000, 'la lista de oficinas');
    await pausa(150);
    nav.close();
    assert.ok(!msgs.join('\n').includes('SOLO-PARA-A'), 'Oficinas no la lleva');
    // nada a disco
    const enDisco = (d) => fs.readdirSync(d, { withFileTypes: true }).some((e) => (e.isDirectory() ? enDisco(path.join(d, e.name)) : fs.readFileSync(path.join(d, e.name), 'utf8').includes('SOLO-PARA-A')));
    assert.strictEqual(enDisco(h.dir), false, 'no se escribe a disco');
    assert.ok(h.registro.some((l) => /asignados/.test(l) && /maquina-a/.test(l)), 'el registro anota la máquina');
    assert.ok(!h.registro.join('\n').includes('SOLO-PARA-A'), 'nunca un título');
  } finally { await h.cerrar(); }
});

test('T20 LiveHub_Asignados_TopeYHora @story-8.343 @ac-17: uno cada 30 s, una línea de registro una vez; una hora del futuro se baja', async () => {
  const reloj = { t: Date.parse(`${HOY}T15:00:00Z`) };
  const h = await montar({ reloj });
  try {
    const ma = await maquina(h, par(), 'maquina-a');
    ma.mandar(vivo([fila(1, 'PRIMERO')], { medido_en: `${HOY}T16:00:00.000Z` }));
    for (let i = 2; i <= 5; i++) ma.mandar(vivo([fila(i, `OTRO-${i}`)], { medido_en: `${HOY}T15:00:00.000Z` }));
    await hasta(() => h.registro.some((l) => /asignados/.test(l) && /30 s/.test(l)), 3000, 'la línea del tope');
    await pausa(150);
    const g = guardadas(h, A);
    assert.deepStrictEqual(g[0].pedidos.map((p) => p.titulo), ['PRIMERO'], 'se guarda el primero');
    assert.strictEqual(g[0].medido_en, new Date(reloj.t).toISOString(), 'la hora del futuro queda en la de recepción');
    assert.strictEqual(h.registro.filter((l) => /asignados/.test(l) && /30 s/.test(l)).length, 1, 'una sola línea');
    assert.strictEqual(ma.cerro, null, 'la conexión sigue');
    reloj.t += 31000;
    ma.mandar(vivo([fila(9, 'DESPUES')], { medido_en: new Date(reloj.t).toISOString() }));
    await hasta(() => guardadas(h, A)[0].pedidos[0].titulo === 'DESPUES', 3000, 'pasado el plazo, la nueva');
  } finally { await h.cerrar(); }
});

// ── Juntar lo de la máquina con lo de la noche ──────────────────────────────────────────────

test('T21 Site_Asignados_GanaLoMasNuevo @story-8.343 @ac-18: por plataforma gana lo más nuevo; recortada se junta; no_medido no vacía', () => {
  const ids = { todas: new Set([A]), conAlias: false };
  const titulos = (j) => j.lista.map((x) => x.titulo).sort();
  const ahora = Date.parse(`${HOY}T15:00:00Z`);
  const nueva = vivo([fila('9', 'VIVA-AZURE')], { medido_en: `${HOY}T14:55:00.000Z` });
  // la máquina, más nueva que la noche: reemplaza sólo su plataforma
  let j = access.juntarAsignados({ noche: NOCHE, vivas: [nueva], identidades: ids, ahora });
  assert.deepStrictEqual(titulos(j), ['DE-LA-NOCHE-GITHUB', 'VIVA-AZURE']);
  assert.strictEqual(j.estado, 'medido');
  assert.ok(j.origenes.some((o) => o.tipo === 'maquina' && o.plataforma === 'azure-devops'));
  assert.ok(j.origenes.some((o) => o.tipo === 'noche'), 'la noche sigue con lo de GitHub');
  const viva = j.lista.find((x) => x.titulo === 'VIVA-AZURE');
  assert.strictEqual(viva.dias, 1, 'la fila en vivo toma la forma del modelo (dias)');
  assert.strictEqual(viva.id, '9');
  // la máquina, más vieja que la noche (apagada desde ayer): gana la noche
  j = access.juntarAsignados({ noche: NOCHE, vivas: [{ ...nueva, medido_en: '2026-12-04T18:00:00.000Z' }], identidades: ids, ahora });
  assert.deepStrictEqual(titulos(j), ['DE-LA-NOCHE-AZURE', 'DE-LA-NOCHE-GITHUB']);
  // de dos máquinas, la de medido_en más nuevo
  j = access.juntarAsignados({ noche: NOCHE, vivas: [nueva, { ...nueva, medido_en: `${HOY}T14:58:00.000Z`, pedidos: [fila('10', 'MAS-NUEVA')] }], identidades: ids, ahora });
  assert.deepStrictEqual(titulos(j), ['DE-LA-NOCHE-GITHUB', 'MAS-NUEVA']);
  // recortada: se junta con la noche sin repetir, por enlace, y gana la de la máquina
  const misma = fila('101', 'VIVA-MISMA', { enlace: NOCHE.lista[0].enlace });
  j = access.juntarAsignados({ noche: NOCHE, vivas: [{ ...nueva, recortado: true, pedidos: [misma] }], identidades: ids, ahora });
  assert.deepStrictEqual(titulos(j), ['DE-LA-NOCHE-GITHUB', 'VIVA-MISMA']);
  j = access.juntarAsignados({ noche: NOCHE, vivas: [{ ...nueva, recortado: true }], identidades: ids, ahora });
  assert.deepStrictEqual(titulos(j), ['DE-LA-NOCHE-AZURE', 'DE-LA-NOCHE-GITHUB', 'VIVA-AZURE']);
  // no_medido: no vacía; se ve lo de la noche y una línea con la hora y el motivo
  j = access.juntarAsignados({ noche: NOCHE, vivas: [{ v: 1, estado: 'no_medido', motivo: 'red', plataforma: 'azure-devops', medido_en: `${HOY}T14:50:00.000Z`, recortado: false }], identidades: ids, ahora });
  assert.deepStrictEqual(titulos(j), ['DE-LA-NOCHE-AZURE', 'DE-LA-NOCHE-GITHUB']);
  assert.deepStrictEqual(j.fallas.map((f) => [f.plataforma, f.motivo]), [['azure-devops', 'red']]);
  // sin la noche medida y la máquina sin poder leer: nunca «ninguno»
  j = access.juntarAsignados({ noche: { estado: 'no_medido', motivo: 'sin foto', lista: [] }, vivas: [{ v: 1, estado: 'no_medido', motivo: 'red', plataforma: 'azure-devops', medido_en: `${HOY}T14:50:00.000Z` }], identidades: ids, ahora });
  assert.strictEqual(j.estado, 'no_medido');
  // una foto vieja sin plataforma: se junta sólo por enlace
  const vieja = { ...NOCHE, lista: NOCHE.lista.map(({ plataforma, ...x }) => x) };
  j = access.juntarAsignados({ noche: vieja, vivas: [{ ...nueva, pedidos: [misma] }], identidades: ids, ahora });
  assert.deepStrictEqual(titulos(j), ['DE-LA-NOCHE-GITHUB', 'VIVA-MISMA']);
  // una cuenta de la plataforma que no es de la persona: se muestra igual, con su línea
  j = access.juntarAsignados({ noche: NOCHE, vivas: [{ ...nueva, pedidos: [fila('9', 'OTRA-CUENTA', { asignado: 'cuenta.rara' })] }], identidades: ids, ahora });
  assert.ok(titulos(j).includes('OTRA-CUENTA'));
  assert.deepStrictEqual(j.cuentas, ['cuenta.rara']);
  // la página: las líneas de origen reemplazan la del atraso
  const html = views.paginaInicio({ quien: { rol: 'person', email: A }, modelo: { pedidos: NOCHE }, asignadosEnVivo: [nueva], ahora, idioma: 'es', pestanas: [], sesion: { email: A } });
  assert.ok(html.includes('VIVA-AZURE'));
  assert.ok(!html.includes(t('es', 'inicio.asignadoAtraso')), 'la línea fija sale con una lista en vivo');
  assert.ok(html.includes(t('es', 'inicio.asignadoDeTuMaquina', { min: 5 })), 'al día hace 5 min, desde tu máquina');
  const conFalla = views.paginaInicio({ quien: { rol: 'person', email: A }, modelo: { pedidos: NOCHE }, asignadosEnVivo: [{ v: 1, estado: 'no_medido', motivo: 'red', plataforma: 'azure-devops', medido_en: `${HOY}T14:50:00.000Z` }], ahora, idioma: 'es', pestanas: [], sesion: { email: A } });
  assert.ok(conFalla.includes('DE-LA-NOCHE-AZURE'), 'no vacía la lista');
});

test('T22 Assigned_Noche_Plataforma_Sitio @story-8.343 @ac-18: el sitio guarda la plataforma de cada fila de la noche', () => {
  const sources = require(path.join(H.SITE, 'sources.js'));
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'asig-noche-'));
  try {
    const clon = path.join(raiz, 'operaciones');
    const escribir = (rel, c) => { fs.mkdirSync(path.dirname(path.join(clon, rel)), { recursive: true }); fs.writeFileSync(path.join(clon, rel), JSON.stringify(c)); };
    for (const [rel, c] of Object.entries(H.archivosDeOperaciones())) escribir(rel, c);
    escribir(`.dashboard/assigned/assigned-${HOY}.json`, { v: 1, fecha: HOY, generado: `${HOY}T05:00:00Z`, estado: 'medido', motivo: null, proyectos_no_medidos: [], estados_sin_categoria: [], pedidos: [
      { id: 7, proyecto: 'acme/web', tipo: 'issue', estado: 'open', asignado: 'dev-a', dias_en_estado: null, enlace: 'https://github.com/acme/web/issues/7', dependencias: false, titulo: 't', plataforma: 'github' },
      { id: 8, proyecto: 'acme/web', tipo: 'issue', estado: 'open', asignado: 'dev-a', dias_en_estado: null, enlace: 'https://github.com/acme/web/issues/8', dependencias: false, titulo: 'sin plataforma' },
    ] });
    const m = sources.construirDesdeClon(clon, { ahora: Date.parse(`${HOY}T12:00:00Z`), log: () => {} });
    assert.strictEqual(m.pedidos.estado, 'medido', JSON.stringify(m.pedidos));
    assert.deepStrictEqual(m.pedidos.lista.map((p) => p.plataforma), ['github', null]);
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});

// ── Configuración, textos y no-regresión ─────────────────────────────────────────────────────

test('T24 Config_Assigned_SeccionNueva @story-8.343 @ac-20 @ac-21: la sección assigned, su versión mínima y los textos en los dos idiomas', () => {
  const TC = require(path.join(ROOT, 'scripts', 'lib', 'tycon-config.js'));
  const ORG = require(path.join(ROOT, 'scripts', 'lib', 'org-config.js'));
  const arbol = fs.mkdtempSync(path.join(os.tmpdir(), 'perfil-'));
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'casa-'));
  try {
    const leer = (assigned) => {
      fs.writeFileSync(path.join(arbol, 'team-profile.json'), JSON.stringify({ assigned }));
      return TC.leerPerfil({ arnes: arbol, home: casa, env: { HOME: casa } });
    };
    const bien = leer({ live: 'off', every_minutes: 10 });
    assert.strictEqual(bien.estado, 'leido', JSON.stringify(bien.errores));
    assert.deepStrictEqual(bien.entradas.filter((e) => e.seccion === 'assigned').map((e) => [e.clave, e.valor]).sort(), [['every_minutes', 10], ['live', 'off']]);
    for (const malo of [{ every_minutes: 0 }, { every_minutes: 1441 }, { live: 'quizas' }]) assert.strictEqual(leer(malo).estado, 'roto', JSON.stringify(malo));
    assert.ok(TC.VARIABLES['assigned.every_minutes'].includes('TYCON_ASSIGNED_EVERY_MINUTES'));
    assert.ok(!TC.VARIABLES['assigned.live'], 'TYCON_ASSIGNED_LIVE es un interruptor aparte, sólo para apagar');
  } finally { fs.rmSync(arbol, { recursive: true, force: true }); fs.rmSync(casa, { recursive: true, force: true }); }
  // la versión mínima: el sitio no deja escribir assigned en un perfil que todavía acepta máquinas anteriores
  assert.deepStrictEqual(ORG.clavesQuePidenVersion({ actual: {}, doc: { assigned: { live: 'on' } } }), [['assigned', ORG.ASSIGNED_SINCE]]);
  const capa = (v) => JSON.stringify({ schema: 1, name: 'acme', requires: { harness: `>= ${v}` } });
  const bajo = ORG.teamProfileGateProblem({ layerText: capa('2026.10.20.3'), versionImagen: '2026.10.15.48', doc: { assigned: { live: 'on' } } });
  assert.strictEqual(bajo, t('es', 'org.capaSinAssigned', { req: '>= 2026.10.20.3', version: ORG.ASSIGNED_SINCE }));
  assert.ok(ORG.SECCIONES.some((s) => (s.rutas || []).includes('assigned.live') && (s.rutas || []).includes('assigned.every_minutes')), 'la pestaña Configuración la muestra');
  for (const k of ['inicio.asignadoDeTuMaquina', 'inicio.asignadoDeLaNoche', 'inicio.asignadoFallo', 'inicio.asignadoOtraCuenta', 'org.capaSinAssigned', 'pantalla.asignadosEnVivo', 'pantalla.asignadosCada']) {
    for (const idioma of ['es', 'en']) {
      const x = t(idioma, k, { min: 1, plataforma: 'p', fecha: 'f', hora: 'h', motivo: 'm', cuenta: 'c', req: 'r', version: 'v' });
      assert.ok(x && x !== k, `${k} en ${idioma}`);
    }
  }
});

// ── Más de una herramienta por máquina ──────────────────────────────────────────────────────

/** La lista de otra herramienta, como va en `otras`: la misma forma, sin `v`. */
const otra = (pedidos, extra = {}) => { const { v, ...lista } = vivo(pedidos, { plataforma: 'clickup', ...extra }); void v; return lista; };
const tarjeta = (id, titulo, extra = {}) => fila(id, titulo, { proyecto: null, tipo: 'tarea', asignado: 'ana', dias_en_estado: null, enlace: `https://app.clickup.com/t/${id}`, ...extra });

// 🔴 Falla con: una herramienta que tapa a la otra, dos líneas iguales sin decir de cuál es cada una, la lista de alguien
// en la página de otra persona, o un recorte que mira sólo la principal.
test('12.1-T15 Inicio_JuntaLasDos @story-12.1 @ac-15: las dos listas en el Inicio de su persona, con una línea por herramienta; si no entran, se corta la más larga', async () => {
  const h = await montar();
  try {
    const ma = await maquina(h, par(), 'maquina-a');
    ma.mandar(vivo([fila(5, 'DE-LA-PRINCIPAL')], { otras: [otra([tarjeta('a41', 'DE-LA-OTRA')], { recortado: true })] }));
    await hasta(() => guardadas(h, A).length === 2, 3000, 'las dos listas');
    const html = await inicioDe(h, A);
    assert.ok(html.includes('DE-LA-PRINCIPAL') && html.includes('DE-LA-OTRA'), 'las dos juntas');
    assert.match(html, /DE-LA-PRINCIPAL[^<]* · 1 día</, 'los días en el estado, si la herramienta los da');
    assert.ok(!/null/.test(html), 'y nada donde no los da');
    assert.ok(html.includes(t('es', 'inicio.asignadoDeHerramienta', { herramienta: 'Azure DevOps', min: 0 })), 'una línea de la principal, con el nombre de la herramienta');
    assert.ok(html.includes(`${t('es', 'inicio.asignadoDeHerramienta', { herramienta: 'ClickUp', min: 0 })} ${t('es', 'inicio.asignadoCortado')}`), 'y una de la otra, que dice que llegó cortada');
    assert.strictEqual(html.split(t('es', 'inicio.asignadoCortado')).length, 2, 'sólo ésa');
    assert.ok(!html.includes(t('es', 'inicio.asignadoDeTuMaquina', { min: 0 })), 'sin la línea que no nombra ninguna');
    const deB = await inicioDe(h, B);
    assert.ok(!deB.includes('DE-LA-PRINCIPAL') && !deB.includes('DE-LA-OTRA'), 'a la otra persona, nada');
    const datos = JSON.parse((await h.pedir('/api/inicio', { cookie: await h.entrar(A) })).texto);
    assert.ok(datos.pedidos.lineas.some((l) => /^ClickUp/.test(l)), 'la API dice las mismas líneas');
  } finally { await h.cerrar(); }
  // la principal cortada, y la principal que no se pudo leer: la otra se ve entera, y cada línea dice lo suyo
  const pagina = (vivas) => views.paginaInicio({ quien: { rol: 'person', email: A }, modelo: {}, asignadosEnVivo: vivas, ahora: Date.now(), idioma: 'es', pestanas: [], sesion: { email: A } });
  const dos = pagina([vivo([fila(5, 'DE-LA-PRINCIPAL')], { recortado: true }), otra([tarjeta('a41', 'DE-LA-OTRA')])]);
  assert.ok(dos.includes(`${t('es', 'inicio.asignadoDeHerramienta', { herramienta: 'Azure DevOps', min: 0 })} ${t('es', 'inicio.asignadoCortado')}`), 'lo dice la que se cortó');
  assert.strictEqual(dos.split(t('es', 'inicio.asignadoCortado')).length, 2, 'y sólo ésa');
  const sola = pagina([{ v: 1, estado: 'no_medido', motivo: 'red', plataforma: 'azure-devops', medido_en: new Date().toISOString(), recortado: false }, otra([tarjeta('a41', 'DE-LA-OTRA')])]);
  assert.ok(sola.includes('DE-LA-OTRA') && /Azure DevOps: tu máquina no pudo leer/.test(sola), 'una principal que falló no borra a la otra');

  // el mensaje: un mismo tope para todas, así la corta entra entera
  const largo = 'palabra '.repeat(40);
  const muchas = (n, como) => Array.from({ length: n }, (_, i) => como(i + 1, `${i + 1} ${largo}`));
  const mandar = (datos) => { const msg = SL.fitAsignados(datos, os.homedir()); assert.ok(Buffer.byteLength(msg) <= F.MAX_MESSAGE_BYTES, 'entra en 64 KB'); return JSON.parse(msg).datos; };
  const cortada = mandar(vivo(muchas(200, fila), { otras: [otra(muchas(20, tarjeta))] }));
  assert.ok(cortada.pedidos.length < 200 && cortada.pedidos.length > 20, `se corta la de 200 (${cortada.pedidos.length})`);
  assert.deepStrictEqual([cortada.recortado, cortada.otras[0].pedidos.length, cortada.otras[0].recortado], [true, 20, false], 'y sólo ésa lo dice');
  const alReves = mandar(vivo([], { otras: [otra(muchas(200, tarjeta))] }));
  assert.deepStrictEqual([alReves.pedidos.length, alReves.recortado, alReves.otras[0].recortado], [0, false, true]);
  assert.ok(alReves.otras[0].pedidos.length > 20, 'una principal vacía no acorta a la otra');
  const sinPrincipal = mandar({ v: 1, estado: 'no_medido', motivo: 'red', plataforma: 'azure-devops', medido_en: new Date().toISOString(), recortado: false, otras: [otra(muchas(200, tarjeta))] });
  assert.deepStrictEqual([sinPrincipal.estado, 'pedidos' in sinPrincipal, sinPrincipal.otras[0].recortado], ['no_medido', false, true], 'ni la borra una que no se pudo leer');
  assert.ok(sinPrincipal.otras[0].pedidos.length > 20);
  const enteras = mandar(vivo(muchas(3, fila), { otras: [otra(muchas(2, tarjeta))] }));
  assert.deepStrictEqual([enteras.recortado, enteras.otras[0].recortado], [false, false], 'lo que entra no se marca');
});

// 🔴 Falla con: la falla de una herramienta que borra su última lista, o que se lleva la de la otra.
test('12.1-T16d Inicio_LaUltimaBuenaDeCadaUna @story-12.1 @ac-16: la que falló se ve con su última lista buena, la hora y el motivo', async () => {
  const reloj = { t: Date.parse(`${HOY}T14:00:00Z`) };
  const h = await montar({ reloj });
  try {
    const ma = await maquina(h, par(), 'maquina-a');
    const en = () => new Date(reloj.t).toISOString();
    ma.mandar(vivo([fila(5, 'PRINCIPAL-VIEJA')], { medido_en: en(), otras: [otra([tarjeta('a41', 'LA-BUENA')], { medido_en: en() })] }));
    await hasta(() => guardadas(h, A).length === 2, 3000, 'las dos');
    for (const vuelta of [1, 2]) {
      reloj.t += 5 * 60000;
      ma.mandar(vivo([fila(6, `PRINCIPAL-${vuelta}`)], { medido_en: en(), otras: [{ estado: 'no_medido', motivo: 'red', plataforma: 'clickup', medido_en: en(), recortado: false }] }));
      await hasta(() => guardadas(h, A).some((g) => (g.pedidos || []).some((p) => p.titulo === `PRINCIPAL-${vuelta}`)), 3000, `la vuelta ${vuelta}`);
    }
    const html = views.paginaInicio({ quien: { rol: 'person', email: A }, modelo: { pedidos: NOCHE }, asignadosEnVivo: guardadas(h, A), ahora: reloj.t, idioma: 'es', pestanas: [], sesion: { email: A } });
    assert.ok(html.includes('LA-BUENA') && html.includes('PRINCIPAL-2') && !html.includes('PRINCIPAL-VIEJA'));
    assert.ok(html.includes(t('es', 'inicio.asignadoDeHerramienta', { herramienta: 'ClickUp', min: 10 })), 'la hora de lo que se ve');
    assert.match(html, /ClickUp: tu máquina no pudo leer lo asignado a las [^<]+\(red\)/, 'y el motivo de la falla');
  } finally { await h.cerrar(); }
});

// 🔴 Falla con: un Inicio que dice «al día» con la mitad de las tarjetas, porque la herramienta del equipo no se pudo
// elegir en esa máquina y nadie lo dice.
test('12.1-T16f Inicio_LaPrincipalSinElegir @story-12.1 @ac-15 @ac-16: si no se sabe cuál es la herramienta del equipo, el Inicio lo dice, y la otra lleva su nombre', async () => {
  const reloj = { t: Date.parse(`${HOY}T14:00:00Z`) };
  const h = await montar({ reloj });
  const pagina = (idioma = 'es', vivas = guardadas(h, A)) => views.paginaInicio({ quien: { rol: 'person', email: A }, modelo: { pedidos: NOCHE }, asignadosEnVivo: vivas, ahora: reloj.t, idioma, pestanas: [], sesion: { email: A } });
  try {
    const ma = await maquina(h, par(), 'maquina-a');
    const en = () => new Date(reloj.t).toISOString();
    const primera = en();
    // en la segunda vuelta la principal espera: su falla queda con la hora de antes, y la otra se leyó después
    for (const vuelta of [1, 2]) {
      ma.mandar({ v: 1, estado: 'no_medido', motivo: 'sin_plataforma', plataforma: null, medido_en: primera, recortado: false, otras: [otra([tarjeta('a41', `LA-OTRA-${vuelta}`)], { medido_en: en(), recortado: true })] });
      await hasta(() => guardadas(h, A).some((g) => (g.pedidos || []).some((p) => p.titulo === `LA-OTRA-${vuelta}`)), 3000, `la vuelta ${vuelta}`);
      const html = pagina();
      assert.ok(html.includes(`LA-OTRA-${vuelta}`));
      assert.match(html, /La herramienta del equipo: tu máquina no pudo leer lo asignado a las [^<]+\(sin_plataforma\)/, `vuelta ${vuelta}: la falla y su motivo`);
      assert.ok(html.includes(`${t('es', 'inicio.asignadoDeHerramienta', { herramienta: 'ClickUp', min: 0 })} ${t('es', 'inicio.asignadoCortado')}`), `vuelta ${vuelta}: la otra, con su nombre y que le falta una parte`);
      assert.match(pagina('en'), /The team(?:'|&#\w+;)s tool: your machine could not read/);
      reloj.t += 5 * 60000;
    }
    // sin otra herramienta, la línea es la de siempre, sin nombrar ninguna
    const sinElegir = () => ({ v: 1, estado: 'no_medido', motivo: 'sin_plataforma', plataforma: null, medido_en: en(), recortado: false });
    ma.mandar(sinElegir());
    await hasta(() => guardadas(h, A).length === 1, 3000, 'la falla sola');
    assert.match(pagina(), />Tu máquina no pudo leer lo asignado a las [^<]+\(sin_plataforma\)/);
    assert.ok(!pagina().includes('La herramienta del equipo'));
    // otra máquina de la misma persona leyó después la del equipo: no falta nada, y la falla de la primera no se dice
    reloj.t += 5 * 60000;
    ma.mandar({ ...sinElegir(), otras: [otra([tarjeta('a41', 'LA-OTRA')], { medido_en: en() })] });
    await hasta(() => guardadas(h, A).length === 2, 3000, 'las dos de la primera');
    assert.ok(pagina().includes('La herramienta del equipo'));
    const conLaSegunda = (min) => pagina('es', [...guardadas(h, A), vivo([fila(5, 'LA-DEL-EQUIPO')], { medido_en: new Date(reloj.t + min * 60000).toISOString() })]);
    assert.ok(conLaSegunda(1).includes('LA-DEL-EQUIPO') && conLaSegunda(1).includes('LA-OTRA') && !conLaSegunda(1).includes('La herramienta del equipo'));
    assert.ok(conLaSegunda(-1).includes('La herramienta del equipo'), 'leída antes, la falla es más nueva');
  } finally { await h.cerrar(); }
});

// 🔴 Falla con: buscar la última lista buena por el lugar que tenía y no por su herramienta.
test('12.1-T16g Inicio_CambiaLaPrincipal @story-12.1 @ac-16: si la organización cambia cuál es la principal y una falla justo después, su última lista sigue a la vista', async () => {
  const reloj = { t: Date.parse(`${HOY}T14:00:00Z`) };
  const h = await montar({ reloj });
  try {
    const ma = await maquina(h, par(), 'maquina-a');
    const en = () => new Date(reloj.t).toISOString();
    const caida = (plataforma) => ({ estado: 'no_medido', motivo: 'red', plataforma, medido_en: en(), recortado: false });
    const deLaOtra = () => otra([tarjeta('a41', 'DE-CLICKUP')], { medido_en: en() });
    const deAzure = () => { const { v, ...lista } = vivo([fila(5, 'DE-AZURE')], { medido_en: en() }); void v; return lista; };
    const vueltas = [
      ['las dos', () => ({ ...deAzure(), otras: [deLaOtra()] }), []],
      ['dadas vuelta, y falla la nueva principal', () => ({ ...caida('clickup'), otras: [deAzure()] }), ['clickup']],
      ['dadas vuelta, y falla la que era principal', () => ({ ...deLaOtra(), otras: [caida('azure-devops')] }), ['azure-devops']],
      ['no se pudo elegir la principal', () => ({ ...caida(null), motivo: 'sin_plataforma', otras: [caida('azure-devops')] }), [null, 'azure-devops']],
      ['y vuelve a elegirse, caída', () => ({ ...caida('clickup'), otras: [caida('azure-devops')] }), ['clickup', 'azure-devops']],
    ];
    for (const [que, datos, fallas] of vueltas) {
      reloj.t += 5 * 60000;
      const hora = en();
      ma.mandar({ v: 1, ...datos() });
      await hasta(() => guardadas(h, A).some((g) => g.medido_en === hora), 3000, que);
      const g = guardadas(h, A);
      assert.deepStrictEqual(g.filter((x) => x.estado === 'medido').map((x) => [x.plataforma, x.pedidos[0].titulo]).sort(), [['azure-devops', 'DE-AZURE'], ['clickup', 'DE-CLICKUP']], que);
      assert.deepStrictEqual(g.filter((x) => x.estado === 'no_medido').map((x) => x.plataforma), fallas, que);
    }
    const html = views.paginaInicio({ quien: { rol: 'person', email: A }, modelo: {}, asignadosEnVivo: guardadas(h, A), ahora: reloj.t, idioma: 'es', pestanas: [], sesion: { email: A } });
    assert.ok(html.includes('DE-AZURE') && html.includes('DE-CLICKUP'));
  } finally { await h.cerrar(); }
});

/** Los renglones de «Lo que tenés asignado» de la persona, enteros, con las listas en vivo y lo de la noche que se le den. */
function renglones({ vivas = [], noche = [], idioma = 'es' }) {
  const html = views.paginaInicio({ quien: { rol: 'person', email: A }, modelo: { pedidos: { ...NOCHE, lista: noche } }, asignadosEnVivo: vivas, ahora: Date.now(), idioma, pestanas: [], sesion: { email: A } });
  return html.split(`<h2>${t(idioma, 'inicio.loAsignado')}</h2>`)[1].split('</section>')[0].match(/<li>.*?<\/li>/g) || [];
}
const renglon = (url, numero, texto) => `<li><a href="${url}">#${numero}</a><span>${texto}</span></li>`;
const enAzure = (n) => `https://dev.azure.com/acme/x/_workitems/edit/${n}`;
const [NOCHE_AZURE, NOCHE_GITHUB] = NOCHE.lista;

// 🔴 Falla con: dos tareas «#41» de dos herramientas en la misma lista, sin decir cuál es de cuál.
test('Inicio_CadaTareaDiceSuHerramienta: con más de una herramienta, su nombre va al lado del número', () => {
  const azure41 = vivo([fila(41, 'EXPORTAR')]);
  const clickup = { ...otra([tarjeta('a41', 'TEXTOS')]), deMas: true };
  const gitlab = { ...otra([tarjeta(41, 'PAGINAR', { estado: 'open' })], { plataforma: 'gitlab' }), deMas: true };
  assert.deepStrictEqual(renglones({ vivas: [azure41, clickup, gitlab] }), [
    renglon(enAzure(41), 41, '<b>Azure DevOps</b> · EXPORTAR · tarea · activo · 1 día'),
    renglon('https://app.clickup.com/t/a41', 'a41', '<b>ClickUp</b> · TEXTOS · tarea · activo'),
    renglon('https://app.clickup.com/t/41', 41, '<b>GitLab</b> · PAGINAR · tarea · activo'),
  ]);
  assert.match(renglones({ vivas: [azure41, clickup], idioma: 'en' })[0], /<b>Azure DevOps<\/b> · EXPORTAR · task · active · 1 day/, 'en inglés también');
  // la otra no tiene tareas, o no se pudo leer: las líneas de abajo nombran a las dos, y la tarea dice de cuál es
  const caida = { estado: 'no_medido', motivo: 'red', plataforma: 'clickup', medido_en: new Date().toISOString(), recortado: false, deMas: true };
  for (const laOtra of [{ ...otra([]), deMas: true }, caida]) assert.match(renglones({ vivas: [azure41, laOtra] })[0], /<b>Azure DevOps<\/b> · EXPORTAR/);
  // dos herramientas en lo de la noche, sin ninguna lista en vivo o con la de una sola
  const deDos = [/<b>Azure DevOps<\/b> · DE-LA-NOCHE-AZURE/, /<b>GitHub<\/b> · DE-LA-NOCHE-GITHUB/];
  renglones({ noche: NOCHE.lista }).forEach((r, i) => assert.match(r, deDos[i]));
  assert.match(renglones({ vivas: [azure41], noche: NOCHE.lista }).join(''), /<b>GitHub<\/b> · DE-LA-NOCHE-GITHUB.*<b>Azure DevOps<\/b> · EXPORTAR/);
  // sin enlace, el número va en el texto y la herramienta le sigue
  assert.strictEqual(renglones({ vivas: [vivo([fila(41, 'EXPORTAR', { enlace: null })]), clickup] })[0], '<li><span class="li-marca"></span><span>#41 <b>Azure DevOps</b> · EXPORTAR · tarea · activo · 1 día</span></li>');
});

// 🔴 Falla con: el nombre de la herramienta en cada renglón de quien usa una sola.
test('Inicio_UnaSolaHerramienta_ComoSiempre: con una sola herramienta el renglón es, letra por letra, el de antes', () => {
  const deSiempre = renglon(enAzure(41), 41, 'EXPORTAR · tarea · activo · 1 día');
  const deLaNoche = renglon(enAzure(101), 101, 'DE-LA-NOCHE-AZURE · tarea · activo · 2 días');
  assert.deepStrictEqual(renglones({ vivas: [vivo([fila(41, 'EXPORTAR')])] }), [deSiempre], 'en vivo');
  assert.deepStrictEqual(renglones({ noche: [NOCHE_AZURE] }), [deLaNoche], 'de la noche');
  assert.deepStrictEqual(renglones({ vivas: [vivo([fila(41, 'EXPORTAR')], { recortado: true })], noche: [NOCHE_AZURE] }), [deLaNoche, deSiempre], 'de las dos lecturas');
  // dos máquinas de la misma persona son una sola herramienta
  assert.deepStrictEqual(renglones({ vivas: [vivo([fila(41, 'EXPORTAR')]), vivo([fila(9, 'VIEJA')], { medido_en: '2026-12-05T06:00:00.000Z' })] }), [deSiempre], 'de dos máquinas');
});

// 🔴 Falla con: un «null», un nombre vacío en negrita, un nombre supuesto, o un nombre ajeno que entra como código.
test('Inicio_HerramientaSinNombre: un nombre que el sitio no conoce va como llegó; uno que falta no deja un hueco', () => {
  const conNombre = (plataforma) => renglones({ vivas: [vivo([fila(41, 'EXPORTAR')]), { ...otra([fila(7, 'AJENA')], { plataforma }), deMas: true }] }).find((r) => r.includes('AJENA'));
  assert.strictEqual(conNombre('tablero-nuevo'), renglon(enAzure(7), 7, '<b>tablero-nuevo</b> · AJENA · tarea · activo · 1 día'), 'uno que no se conoce');
  assert.strictEqual(conNombre('<i>x</i>'), renglon(enAzure(7), 7, '<b>&lt;i&gt;x&lt;/i&gt;</b> · AJENA · tarea · activo · 1 día'), 'es un dato, no código');
  assert.strictEqual(conNombre('  '), renglon(enAzure(7), 7, 'AJENA · tarea · activo · 1 día'), 'uno en blanco');
  // de una foto de la noche vieja, que no dice de qué herramienta es cada fila
  const sinNombre = [{ ...NOCHE_AZURE, plataforma: null }, { ...NOCHE_AZURE, plataforma: undefined }, NOCHE_GITHUB, { ...NOCHE_AZURE, plataforma: 'azure-devops' }];
  const r = renglones({ noche: sinNombre });
  for (const i of [0, 1]) assert.strictEqual(r[i], renglon(enAzure(101), 101, 'DE-LA-NOCHE-AZURE · tarea · activo · 2 días'));
  assert.match(r[2], /<b>GitHub<\/b>/, 'las que sí lo dicen lo llevan');
  assert.match(r[3], /<b>Azure DevOps<\/b>/);
  assert.deepStrictEqual(renglones({ noche: sinNombre.slice(0, 3) }).filter((x) => x.includes('<b>')), [], 'con una sola conocida no se supone otra');
});

// ── La etiqueta «Agente» ─────────────────────────────────────────────────────────────────────

const MA = require(path.join(ROOT, 'scripts', 'tools', 'office', 'my-assigned.js'));
/** La lista de una herramienta como la manda la máquina, desde las filas de su conector: con sus etiquetas. */
const comoLlega = (filas, extra = {}) => JSON.parse(SL.fitAsignados(vivo(MA.normalize(filas).pedidos, extra), os.homedir())).datos;
const MARCA = / · <b>La marcaron en ([^<]+)<\/b><\/span>/;
const queSeVe = (rs) => rs.map((r) => [/#(\w+)<\/a>/.exec(r)[1], (MARCA.exec(r) || [])[1] || null]);

// 🔴 Falla con: distinguir mayúsculas, no subirla, mover a las otras, o callar la herramienta cuando hay una sola.
test('12.6-T3 Agente_PrimeraEnInicio @story-12.6 @ac-3: la marcada aparece primera, con el nombre de su herramienta; las demás no se mueven', () => {
  const azure = comoLlega([fila(1, 'UNO'), fila(2, 'DOS')]);
  for (const escrita of ['Agente', 'agente', 'AGENTE']) {
    const clickup = comoLlega([tarjeta('c3', 'TRES'), tarjeta('c4', 'CUATRO', { etiquetas: ['otra', escrita] })], { plataforma: 'clickup' });
    assert.deepStrictEqual(queSeVe(renglones({ vivas: [azure, { ...clickup, deMas: true }] })), [['c4', 'ClickUp'], ['1', null], ['2', null], ['c3', null]], `${escrita}: de dos herramientas`);
    const deUna = comoLlega([fila(1, 'UNO'), fila(2, 'DOS'), fila(3, 'TRES'), fila(4, 'CUATRO', { etiquetas: [escrita] })]);
    const una = renglones({ vivas: [deUna] });
    assert.deepStrictEqual(queSeVe(una), [['4', 'Azure DevOps'], ['1', null], ['2', null], ['3', null]], `${escrita}: de una sola`);
    assert.strictEqual(una[0], renglon(enAzure(4), 4, 'CUATRO · tarea · activo · 1 día · <b>La marcaron en Azure DevOps</b>'), 'el renglón de siempre, y la frase al final');
    assert.match(renglones({ vivas: [deUna], idioma: 'en' })[0], / · <b>Marked in Azure DevOps<\/b>/, 'en inglés');
  }
});

// 🔴 Falla con: una marca que queda después de sacar la etiqueta, o una tarjeta que no vuelve a su lugar.
test('12.6-T6 Agente_SeSaca @story-12.6 @ac-6: sin la etiqueta, en la lectura siguiente vuelve a su lugar y sin la frase', async () => {
  const reloj = { t: Date.parse(`${HOY}T15:00:00Z`) };
  const h = await montar({ reloj });
  try {
    const ma = await maquina(h, par(), 'maquina-a');
    const ver = async (etiquetas) => {
      reloj.t += 31000;
      const medido_en = new Date(reloj.t).toISOString();
      ma.mandar(comoLlega([fila(1, 'UNO'), fila(2, 'DOS', { etiquetas }), fila(3, 'TRES')], { medido_en }));
      await hasta(() => guardadas(h, A).some((g) => g.medido_en === medido_en), 3000, 'la lectura');
      return queSeVe(renglones({ vivas: guardadas(h, A) }));
    };
    assert.deepStrictEqual(await ver(['Agente']), [['2', 'Azure DevOps'], ['1', null], ['3', null]]);
    assert.deepStrictEqual(await ver([]), [['1', null], ['2', null], ['3', null]]);
  } finally { await h.cerrar(); }
});

// 🔴 Falla con: una etiqueta que viaja al sitio (puede nombrar a un cliente), o un campo nuevo en la fila de siempre.
test('12.6-T7 Viaja_SoloLaMarca @story-12.6 @ac-7: al sitio va sólo que está marcada; la fila sin marcar es la de hoy', async () => {
  const etiquetas = ['Agente', 'cliente-importante'];
  const sitio = await sitioDeJuguete(['asignados']);
  const m = enlace(sitio.base);
  try {
    m.link.asignados(vivo(MA.normalize([fila(1, 'MARCADA', { etiquetas }), fila(2, 'SIN-MARCAR', { etiquetas: [] })]).pedidos));
    m.link.start();
    await hasta(() => sitio.recibidos.some((x) => x.type === 'asignados'), 4000, 'el mensaje');
    const mensaje = sitio.recibidos.find((x) => x.type === 'asignados');
    const [marcada, sinMarcar] = mensaje.datos.pedidos;
    assert.deepStrictEqual(marcada, { ...fila(1, 'MARCADA'), agente: true });
    assert.deepStrictEqual(sinMarcar, fila(2, 'SIN-MARCAR'));
    assert.doesNotMatch(JSON.stringify(sitio.recibidos), /cliente-importante|etiquetas/, 'ninguna otra etiqueta, en ningún lado');
  } finally { m.parar(); await sitio.cerrar(); }
});

// 🔴 Falla con: una conexión que se cierra por el campo nuevo, o por su falta.
test('12.6-T8 Versiones_Cruzadas @story-12.6 @ac-8: un sitio de hoy ignora la marca, y una máquina de hoy se ve como siempre en un sitio nuevo', async () => {
  const LH = require(path.join(H.SITE, 'live-hub.js'));
  const { fields: DE_HOY } = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'assigned-fields-2026-12-31.json'), 'utf8'));
  const datos = comoLlega([fila(1, 'UNO'), fila(2, 'DOS', { etiquetas: ['Agente'] })]);
  const ignorados = new Set();
  const { agente, ...sinLaMarca } = datos.pedidos[0];
  assert.strictEqual(agente, true);
  assert.deepStrictEqual(LH.camposSegun(DE_HOY, datos, '', ignorados).pedidos, [sinLaMarca, datos.pedidos[1]], 'la lista de hoy');
  assert.deepStrictEqual([...ignorados], ['pedidos.agente'], 'y nada más se ignora');

  const h = await montar();
  try {
    const ma = await maquina(h, par(), 'maquina-a');
    ma.mandar(vivo([fila(1, 'DE-HOY'), fila(2, 'TAMBIEN')]));
    await hasta(() => guardadas(h, A).length === 1 || ma.cerro !== null, 3000, 'la lista de una máquina de hoy');
    assert.strictEqual(ma.cerro, null, 'la conexión sigue');
    const deHoy = renglones({ vivas: guardadas(h, A) });
    assert.deepStrictEqual(queSeVe(deHoy), [['1', null], ['2', null]]);
    assert.strictEqual(deHoy[0], renglon(enAzure(1), 1, 'DE-HOY · tarea · activo · 1 día'), 'letra por letra');
    // y una nueva, por la misma conexión del sitio de verdad
    const nueva = await maquina(h, par(), 'maquina-b');
    nueva.mandar(comoLlega([fila(1, 'UNO', { asignado: B }), fila(2, 'MARCADA', { asignado: B, etiquetas: ['Agente'] })]));
    await hasta(() => guardadas(h, B).length === 1 || nueva.cerro !== null, 3000, 'la lista de una máquina nueva');
    assert.strictEqual(nueva.cerro, null);
    assert.deepStrictEqual(queSeVe(renglones({ vivas: guardadas(h, B) })), [['2', 'Azure DevOps'], ['1', null]]);
  } finally { await h.cerrar(); }
});

// 🔴 Falla con: una marca inventada en lo de la noche, que no la mira, o sus filas corridas de lugar.
test('12.6-T9 Noche_NoDiceMarca @story-12.6 @ac-9: lo de la noche no dice si está marcada y queda en su orden; la marcada en vivo va primera', () => {
  const noche = [NOCHE_AZURE, { ...NOCHE_GITHUB, agente: 'si' }];
  assert.deepStrictEqual(queSeVe(renglones({ noche })), [['101', null], ['7', null]], 'sólo de la noche');
  const viva = comoLlega([fila(8, 'OCHO'), fila(9, 'NUEVE', { etiquetas: ['Agente'] })]);
  assert.deepStrictEqual(queSeVe(renglones({ vivas: [viva], noche })), [['9', 'Azure DevOps'], ['7', null], ['8', null]], 'mezclada con una en vivo');
});

// 🔴 Falla con: una guía que no dice qué hace la etiqueta, que hace creer que arranca algo, o que calla la que no es de nadie.
test('12.6-T10 Guia_SinDueno @story-12.6 @ac-10: las dos guías del sitio dicen qué hace, que no arranca nada y qué pasa si no tiene dueño', () => {
  const parrafo = (archivo, desde) => {
    const texto = fs.readFileSync(path.join(ROOT, 'guides', archivo), 'utf8');
    const i = texto.indexOf(desde);
    assert.ok(i > 0, `${archivo}: falta «${desde}»`);
    return texto.slice(i).split(/\n- \*\*|\n\n/)[0].replace(/\s+/g, ' ');
  };
  const es = parrafo('organization-site.md', '- **La etiqueta «Agente»**');
  for (const dice of [/aparece primera/, /«La marcaron en/, /No arranca nada/, /sin dueño no aparece en la lista de nadie/, /bandeja/]) assert.match(es, dice);
  const en = parrafo('organization-site.en.md', '- **The "Agente" label**');
  for (const dice of [/comes first/, /"Marked in/, /starts nothing/, /with no owner shows on nobody's list/, /inbox/]) assert.match(en, dice);
});

// 🔴 Falla con: un sitio que cierra la conexión por un campo que no conoce o por una lista mal formada, o que pierde la
// principal por la otra.
test('12.1-T17 Versiones_Cruzadas @story-12.1 @ac-17: una máquina de hoy, un sitio de hoy y una lista rara dejan siempre la principal', async () => {
  const LH = require(path.join(H.SITE, 'live-hub.js'));
  // una máquina nueva con el sitio de hoy: su lista de campos, guardada como muestra, ignora `otras` y nada más
  const { fields: DE_HOY } = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'assigned-fields-2026-12-31.json'), 'utf8'));
  const { datos } = JSON.parse(SL.fitAsignados(vivo([fila(5, 'LA-PRINCIPAL')], { otras: [otra([tarjeta('a41', 'LA-OTRA')])] }), os.homedir()));
  const ignorados = new Set();
  const { otras, ...principal } = datos;
  assert.strictEqual(otras.length, 1);
  assert.deepStrictEqual(LH.camposSegun(DE_HOY, datos, '', ignorados), principal, 'lo de hoy, entero');
  assert.deepStrictEqual([...ignorados], ['otras']);

  const reloj = { t: Date.parse(`${HOY}T15:00:00Z`) };
  const h = await montar({ reloj });
  try {
    const ma = await maquina(h, par(), 'maquina-a');
    const mandar = async (titulo, extra) => {
      reloj.t += 31000;
      ma.mandar(vivo([fila(5, titulo)], { medido_en: new Date(reloj.t).toISOString(), ...extra }));
      await hasta(() => ma.cerro !== null || guardadas(h, A).some((g) => (g.pedidos || []).some((p) => p.titulo === titulo)), 3000, titulo);
      assert.strictEqual(ma.cerro, null, `${titulo}: la conexión sigue`);
      return guardadas(h, A);
    };
    // una máquina de hoy con el sitio nuevo: sin `otras`
    assert.deepStrictEqual((await mandar('DE-HOY', {})).map((g) => g.plataforma), ['azure-devops']);
    // con otra forma: se ignora esa lista y se anota; las demás y la principal quedan
    const buena = otra([tarjeta('a41', 'LA-BUENA')], { medido_en: new Date(reloj.t).toISOString() });
    for (const [titulo, mala] of [['UN-TEXTO', 'texto'], ['SIN-ESTADO', { plataforma: 'github', pedidos: [] }], ['SIN-NOMBRE', { ...buena, plataforma: null }], ['FILAS-RARAS', { ...buena, plataforma: 'github', pedidos: ['x'] }], ['REPETIDA', { ...buena, pedidos: [] }]]) {
      const antes = h.registro.length;
      const g = await mandar(titulo, { otras: [buena, mala] });
      assert.deepStrictEqual(g.map((x) => x.plataforma), ['azure-devops', 'clickup'], titulo);
      assert.ok(h.registro.slice(antes).some((l) => /maquina-a/.test(l) && /se ignora/.test(l)), `${titulo}: queda anotado`);
    }
    assert.deepStrictEqual((await mandar('NO-ES-LISTA', { otras: 'texto' })).map((g) => g.plataforma), ['azure-devops']);
    // las reglas de hoy, en cada una: el tope de filas, los enlaces sólo web y la hora del futuro
    const filas = Array.from({ length: 300 }, (_, i) => tarjeta(`t${i}`, `${i}`, i ? {} : { enlace: 'javascript:alert(1)' }));
    const [, larga] = await mandar('CON-REGLAS', { otras: [otra(filas, { medido_en: '2026-12-06T15:00:00.000Z' })] });
    assert.deepStrictEqual([larga.pedidos.length, larga.recortado, larga.pedidos[0].enlace, larga.medido_en], [200, true, null, new Date(reloj.t).toISOString()]);
    assert.ok(!h.registro.some((l) => /LA-BUENA|CON-REGLAS/.test(l)), 'ningún título en el registro');
  } finally { await h.cerrar(); }
});

// 🔴 Falla con: un sitio que propone `assigned.also` a una organización que todavía acepta máquinas que no la saben leer:
// rechazarían el perfil entero.
test('12.1-T18 Perfil_PideLaVersion @story-12.1 @ac-18: `assigned.also` se propone sólo cuando el perfil pide la versión que la lee', () => {
  const ORG = require(path.join(ROOT, 'scripts', 'lib', 'org-config.js'));
  const also = [{ platform: 'clickup', org: '1234567' }];
  const capa = (v) => JSON.stringify({ schema: 1, name: 'acme', requires: { harness: `>= ${v}` } });
  const antes = { assigned: { live: 'on' } };
  const doc = { assigned: { live: 'on', also } };
  assert.ok(ORG.clavesQuePidenVersion({ actual: antes, doc }).some(([k, v]) => k === 'assigned.also' && v === ORG.ASSIGNED_ALSO_SINCE), 'pide su versión');
  // un perfil que pide la versión de `assigned`, anterior a la de `also`: no se propone y dice cuál falta
  const con = (v) => ORG.teamProfileGateProblem({ layerText: capa(v), versionImagen: '2027.12.31.1', doc, actual: antes });
  assert.strictEqual(con(ORG.ASSIGNED_SINCE), t('es', 'org.capaSinAssignedAlso', { req: `>= ${ORG.ASSIGNED_SINCE}`, version: ORG.ASSIGNED_ALSO_SINCE }));
  assert.match(con(ORG.ASSIGNED_SINCE), /assigned\.also/);
  assert.strictEqual(con(ORG.ASSIGNED_ALSO_SINCE), null, 'con el perfil al día, se propone');
  // cambiar otra cosa de la sección no pide la versión de `also`
  assert.ok(!ORG.clavesQuePidenVersion({ actual: doc, doc: { assigned: { live: 'off', also } } }).some(([k]) => k === 'assigned.also'));
  assert.notStrictEqual(t('en', 'org.capaSinAssignedAlso', { req: 'r', version: 'v' }), 'org.capaSinAssignedAlso', 'también en inglés');
});

// 🔴 Falla con: una herramienta inventada o una dirección que pasan calladas, o una máquina que se suma (o se apaga) lo
// asignado con su propio archivo.
test('12.1-T20 Also_SoloLaOrganizacion @story-12.1 @ac-20: mal escrita en el perfil es un error que la nombra; en la máquina no cuenta ni rompe nada', () => {
  const TC = require(path.join(ROOT, 'scripts', 'lib', 'tycon-config.js'));
  const MA = require(path.join(ROOT, 'scripts', 'tools', 'office', 'my-assigned.js'));
  const arbol = fs.mkdtempSync(path.join(os.tmpdir(), 'perfil-'));
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'casa-'));
  const env = { HOME: casa, USERPROFILE: casa };
  try {
    const perfil = (assigned) => { fs.writeFileSync(path.join(arbol, 'team-profile.json'), JSON.stringify({ assigned })); return TC.leerPerfil({ arnes: arbol, home: casa, env }); };
    const bien = perfil({ also: [{ platform: ' ClickUp ', org: ' 1234567 ' }, { platform: 'clickup', org: '7654321' }, { platform: 'gitlab', host: 'GitLab.Example.com' }, { platform: 'github' }] });
    assert.strictEqual(bien.estado, 'leido', JSON.stringify(bien.errores));
    assert.deepStrictEqual(bien.entradas.find((e) => e.ruta === 'assigned.also').valor, [{ platform: 'clickup', org: '1234567' }, { platform: 'clickup', org: '7654321' }, { platform: 'gitlab', host: 'gitlab.example.com' }, { platform: 'github' }]);
    const cinco = Array.from({ length: 6 }, (_, i) => ({ platform: 'clickup', org: String(i + 1) }));
    for (const [que, malo] of [['un texto', 'clickup'], ['vacía', []], ['más de cinco', cinco], ['un texto adentro', ['clickup']], ['una inventada', [{ platform: 'no-existe' }]], ['una integración que no es de tarjetas', [{ platform: 'clockify' }]],
      ['sin herramienta', [{ org: '1' }]], ['una dirección', [{ platform: 'clickup', org: 'https://app.clickup.com/1234567' }]], ['un servidor con ruta', [{ platform: 'gitlab', host: 'gitlab.example.com/grupo' }]],
      ['una clave de más', [{ platform: 'clickup', org: '1', token: 'x' }]], ['repetida', [{ platform: 'clickup', org: '1' }, { platform: 'CLICKUP', org: '1' }]], ['un dato de una persona', [{ platform: 'clickup', org: 'ana@acme.example' }]]]) {
      const r = perfil({ also: malo });
      assert.strictEqual(r.estado, 'roto', que);
      assert.deepStrictEqual(r.errores.map((e) => e.clave), ['assigned.also'], `${que}: el error la nombra`);
    }
    // un lugar que la herramienta no usa, o que le falta: ninguna máquina podría leerla, o leería otra lista
    for (const [malo, dice] of [[{ platform: 'azure-devops', org: 'acme' }, /azure-devops.*no lleva org/], [{ platform: 'github', org: 'acme' }, /github.*no lleva org/], [{ platform: 'github', host: 'github.example.com' }, /no lleva host/],
      [{ platform: 'gitlab', org: 'git.acme.example' }, /gitlab.*no lleva org/], [{ platform: 'clickup' }, /clickup.*falta org.*número/], [{ platform: 'clickup', org: 'mi-espacio' }, /org.*número.*mi-espacio/], [{ platform: 'clickup', org: '1', host: 'x.example' }, /no lleva host/]]) {
      const r = perfil({ also: [malo] });
      assert.deepStrictEqual([r.estado, r.errores.map((e) => e.clave)], ['roto', ['assigned.also']], JSON.stringify(malo));
      assert.match(JSON.stringify(r.errores), dice);
    }
    // el conector propio de una organización que declara mal su regla: un error que lo nombra, no un perfil que no se lee
    const ints = path.join(arbol, 'conectores');
    fs.cpSync(path.join(__dirname, 'lib', 'fake-platform'), path.join(ints, 'fake-platform'), { recursive: true });
    const manifiesto = path.join(ints, 'fake-platform', 'integration.json');
    const suyo = JSON.parse(fs.readFileSync(manifiesto, 'utf8'));
    process.env.TYCON_INTEGRATIONS_DIR = ints;
    try {
      for (const [regla, dice] of [[{ org: { pattern: '(' } }, /declara mal la forma de org/], [{ org: { required: true } }, /el que pide su conector/], [{ org: 'si' }, /no lleva org/], [{ org: {} }, null]]) {
        fs.writeFileSync(manifiesto, JSON.stringify({ ...suyo, capabilities: { ...suyo.capabilities, assignedPlace: regla } }));
        const r = perfil({ also: [{ platform: 'fake-platform', ...(regla.org.required ? {} : { org: '1' }) }] });
        assert.strictEqual(r.estado, dice ? 'roto' : 'leido', JSON.stringify([regla, r.errores]));
        if (dice) assert.match(JSON.stringify(r.errores), dice);
      }
    } finally { delete process.env.TYCON_INTEGRATIONS_DIR; }
    // en el archivo de la máquina no cuenta, ni bien ni mal escrita: ni error, ni valor, ni lo asignado apagado
    perfil({ live: 'on' });
    const archivo = TC.rutaMaquina(casa);
    fs.mkdirSync(path.dirname(archivo), { recursive: true });
    for (const also of [[{ platform: 'clickup', org: '1234567' }], 'cualquier cosa']) {
      fs.writeFileSync(archivo, JSON.stringify({ assigned: { also } }));
      const c = TC.cargar({ env, home: casa, arnes: arbol });
      assert.deepStrictEqual([c.errores, c.valores.assigned.also], [[], null], JSON.stringify(also));
      assert.ok(c.ignoradas.some((x) => x.clave === 'assigned.also'), 'se dice que se ignora');
      assert.strictEqual(MA.liveSwitch({ env, home: casa, tree: arbol }).on, true, 'lo asignado sigue prendido');
      assert.deepStrictEqual(MA.moreTools({ env, home: casa, tree: arbol }), { tools: [], unread: false }, 'sólo la principal');
    }
    // `set` tampoco la escribe, y dice dónde va
    const puesta = TC.setKey(casa, 'assigned.also', [{ platform: 'github' }], { env, arnes: arbol });
    assert.strictEqual(puesta.ok, false);
    assert.match(puesta.reason, /perfil del equipo/);
    // la de la organización vale aunque una variable de la máquina diga otro perfil, o ninguno
    perfil({ also: [{ platform: 'github' }] });
    for (const mas of [{}, { TYCON_PROFILE: '0' }]) assert.deepStrictEqual(MA.moreTools({ env: { ...env, ...mas }, home: casa, tree: arbol }), { tools: [{ platform: 'github' }], unread: false }, JSON.stringify(mas));
  } finally { fs.rmSync(arbol, { recursive: true, force: true }); fs.rmSync(casa, { recursive: true, force: true }); }
});

test('T25 SinLaPieza_ComoHoy @story-8.343 @ac-22: sin listas en vivo el Inicio es el de hoy; un sitio viejo no recibe nada; la foto sigue en 64 KB', async () => {
  const base = { quien: { rol: 'person', email: A }, modelo: { pedidos: NOCHE }, ahora: Date.parse(`${HOY}T15:00:00Z`), idioma: 'es', pestanas: [], sesion: { email: A } };
  const hoy = views.paginaInicio(base);
  assert.strictEqual(views.paginaInicio({ ...base, asignadosEnVivo: [] }), hoy, 'sin listas, igual');
  assert.strictEqual(views.paginaInicio({ ...base, asignadosEnVivo: null }), hoy, 'sin la pieza, igual');
  assert.ok(hoy.includes(t('es', 'inicio.asignadoAtraso')), 'con la línea de siempre');
  assert.strictEqual(F.MAX_MESSAGE_BYTES, 64 * 1024, 'la foto mantiene su tope');
  // un sitio nuevo sin listas en vivo: el Inicio de la persona es el de la noche
  const h = await montar();
  try {
    const html = await inicioDe(h, A);
    assert.ok(html.includes('DE-LA-NOCHE-AZURE') && html.includes(t('es', 'inicio.asignadoAtraso')));
  } finally { await h.cerrar(); }
});

// ── Regresiones del pase adversarial ─────────────────────────────────────────────────────────

test('T26 SiteLink_Asignados_CuentaYEnlaceIntactos @story-8.343 @ac-1 @ac-18: el correo de la cuenta y una dirección de un repo «home» llegan al sitio tal cual', () => {
  const ids = { todas: new Set([A]), conAlias: false };
  const ahora = Date.parse(`${HOY}T15:00:00Z`);
  const porLaMaquina = (asignado, enlace) => {
    const d = JSON.parse(SL.fitAsignados(vivo([fila('9', 'VIVA', { asignado, enlace })], { medido_en: `${HOY}T14:55:00.000Z` }), os.homedir())).datos;
    const r = require(path.join(H.SITE, 'live-hub.js')).limpiarAsignados(d);
    assert.strictEqual(r.ok, true);
    return r.datos;
  };
  // las direcciones se arman al correr: escritas enteras, el freno de publicación las toma por rutas de una máquina
  const issue = (dueno, repo, n) => ['https://github.com', dueno, repo, 'issues', n].join('/');
  const repoHome = issue('acme', 'home', '77');
  const duenoUsers = issue('Users', 'app', '78');
  // la cuenta propia (un correo) no se tapa: la página no avisa de «otra cuenta»
  const propia = porLaMaquina(A, repoHome);
  assert.strictEqual(propia.pedidos[0].asignado, A, 'el correo viaja tal cual');
  assert.strictEqual(propia.pedidos[0].enlace, repoHome, 'un repo llamado home no parte la dirección');
  assert.deepStrictEqual(access.juntarAsignados({ noche: NOCHE, vivas: [propia], identidades: ids, ahora }).cuentas, []);
  // una cuenta ajena sí se nota
  const ajena = porLaMaquina('bob@otra.example', duenoUsers);
  assert.strictEqual(ajena.pedidos[0].enlace, duenoUsers, 'un dueño llamado Users tampoco');
  assert.deepStrictEqual(access.juntarAsignados({ noche: NOCHE, vivas: [ajena], identidades: ids, ahora }).cuentas, ['bob@otra.example']);
  // lo que no es un correo se sigue saneando, y una dirección con usuario y clave o que no es web no viaja
  const token = `ghp_${'x'.repeat(36)}`;
  const conClave = porLaMaquina(`token=${token}`, 'https://user:pass@example.test/x');
  assert.ok(!conClave.pedidos[0].asignado.includes(token), 'un secreto en la cuenta se tapa');
  assert.strictEqual(conClave.pedidos[0].enlace, null, 'sin usuario ni clave');
  assert.strictEqual(porLaMaquina(A, 'file:///etc/passwd').pedidos[0].enlace, null, 'sólo http y https');
});

test('T27 Site_Asignados_FallaSinPlataforma @story-8.343 @ac-18: una máquina que no pudo elegir su plataforma dice «no pudo leer»', () => {
  const ids = { todas: new Set([A]), conAlias: false };
  const ahora = Date.parse(`${HOY}T15:00:00Z`);
  const falla = { v: 1, estado: 'no_medido', motivo: 'sin_plataforma', plataforma: null, medido_en: `${HOY}T14:50:00.000Z`, recortado: false };
  const j = access.juntarAsignados({ noche: NOCHE, vivas: [falla], identidades: ids, ahora });
  assert.deepStrictEqual(j.fallas.map((f) => [f.plataforma, f.motivo]), [[null, 'sin_plataforma']]);
  assert.deepStrictEqual(j.lista.map((x) => x.titulo).sort(), ['DE-LA-NOCHE-AZURE', 'DE-LA-NOCHE-GITHUB'], 'no reemplaza nada');
  // una lista leída después de la falla la deja atrás
  const despues = access.juntarAsignados({ noche: NOCHE, vivas: [falla, vivo([fila('9', 'VIVA')], { medido_en: `${HOY}T14:55:00.000Z` })], identidades: ids, ahora });
  assert.deepStrictEqual(despues.fallas, []);
});

test('T28 LiveHub_Asignados_FallaNoBorraLaBuena @story-8.343 @ac-18: la falla de la misma máquina no borra su última lista buena', async () => {
  const reloj = { t: Date.parse(`${HOY}T14:00:00Z`) };
  const h = await montar({ reloj });
  try {
    const ma = await maquina(h, par(), 'maquina-a');
    ma.mandar(vivo([fila(5, 'HOY-NUEVO')], { medido_en: new Date(reloj.t).toISOString() }));
    await hasta(() => guardadas(h, A).length === 1, 3000, 'la lista buena');
    reloj.t += 31000;
    ma.mandar({ v: 1, estado: 'no_medido', motivo: 'red', plataforma: 'azure-devops', medido_en: new Date(reloj.t).toISOString(), recortado: false });
    await hasta(() => guardadas(h, A).some((g) => g.estado === 'no_medido'), 3000, 'la falla');
    const g = guardadas(h, A);
    assert.deepStrictEqual(g.map((x) => x.estado), ['medido', 'no_medido'], 'las dos: la buena y la falla');
    const j = access.juntarAsignados({ noche: NOCHE, vivas: g, identidades: { todas: new Set([A]), conAlias: false }, ahora: reloj.t });
    assert.ok(j.lista.some((x) => x.titulo === 'HOY-NUEVO'), 'se ve la última buena, no la de la noche');
    assert.deepStrictEqual(j.fallas.map((f) => f.motivo), ['red']);
  } finally { await h.cerrar(); }
});
