'use strict';
/*
 * site-update-now.test.js — «Actualizar ahora» en el Inicio del sitio (T-584): quien mantiene lanza el nocturno que
 * actualiza el sitio y ve cómo terminó la ejecución.
 *
 * Sin red: Azure DevOps es un servidor local con la forma de su API de ejecuciones; el sitio es el de laboratorio
 * (lib/site-harness.js) con un «Actualizar ahora» de prueba, y el registro de imágenes un servidor de juguete.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const H = require('./lib/site-harness.js');
const { arrancarEmisor } = require('./lib/fake-oidc.js');

const ROOT = path.join(__dirname, '..', '..');
const RUN = require(path.join(ROOT, 'integrations', 'azure-devops', 'scripts', 'site-update-run.js'));
const UN = require(path.join(H.SITE, 'update-now.js'));
const LR = require(path.join(H.SITE, 'latest-release.js'));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'site-update-now-'));
// el reloj es inyectado: ninguna prueba compara contra la hora real
const T0 = Date.parse('2026-12-06T18:00:00Z');
const LEAD = 'lead@acme.example';
const A = 'ana@acme.example';

/** Una API de ejecuciones de juguete: anota cada pedido y contesta lo que diga `responder`. */
async function azure(responder) {
  const pedidos = [];
  const srv = http.createServer((req, res) => {
    let cuerpo = '';
    req.on('data', (c) => { cuerpo += c; });
    req.on('end', () => {
      pedidos.push({ method: req.method, url: req.url, auth: req.headers.authorization, cuerpo });
      const [status, doc] = responder(req, cuerpo);
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(doc === undefined ? '' : JSON.stringify(doc));
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${srv.address().port}`, pedidos, cerrar: () => new Promise((r) => srv.close(r)) };
}
const respuesta = (id, status, result) => ({ id, status, result, _links: { web: { href: `https://dev.example/acme/ops/_build/results?buildId=${id}` } } });

test('T1 T-584-Conector_LanzaYLeeSoloEsePipeline — lanza la definición pedida con la identidad y lee cómo terminó', async () => {
  const az = await azure((req) => (req.method === 'POST' ? [200, respuesta(77, 'notStarted', null)] : [200, respuesta(77, 'completed', 'succeeded')]));
  try {
    const datos = { org: 'acme', project: 'ops', definicion: 191, bearer: 'token-de-la-identidad', urlBase: az.base };
    const l = await RUN.lanzar(datos);
    assert.deepStrictEqual(l, { ok: true, ejecucion: { id: 77, estado: 'en_curso', enlace: 'https://dev.example/acme/ops/_build/results?buildId=77' } });
    assert.strictEqual(az.pedidos[0].url, '/acme/ops/_apis/build/builds?api-version=7.1');
    assert.deepStrictEqual(JSON.parse(az.pedidos[0].cuerpo), { definition: { id: 191 } }, 'sólo la definición: ni rama ni variables');
    assert.strictEqual(az.pedidos[0].auth, 'Bearer token-de-la-identidad');
    const r = await RUN.leer({ ...datos, ejecucion: 77 });
    assert.strictEqual(r.ejecucion.estado, 'bien');
    assert.strictEqual(az.pedidos[1].url, '/acme/ops/_apis/build/builds/77?api-version=7.1');
  } finally { await az.cerrar(); }
  // cómo se lee cada final
  assert.strictEqual(RUN.ejecucionDe(respuesta(1, 'completed', 'failed')).estado, 'mal');
  assert.strictEqual(RUN.ejecucionDe(respuesta(1, 'completed', 'partiallySucceeded')).estado, 'mal');
  assert.strictEqual(RUN.ejecucionDe(respuesta(1, 'completed', 'canceled')).estado, 'cancelada');
  assert.strictEqual(RUN.ejecucionDe(respuesta(1, 'inProgress', null)).estado, 'en_curso');
  assert.strictEqual(RUN.ejecucionDe({ id: 1, status: 'completed', result: 'succeeded', _links: { web: { href: 'javascript:x' } } }).enlace, null, 'un enlace que no es https no se muestra');
});

test('T2 T-584-Conector_SinPermisoLoDice — 401, 403 y la página de inicio de sesión son «sin permiso»; nunca rechaza', async () => {
  for (const status of [401, 403, 203]) {
    const az = await azure(() => [status, {}]);
    try {
      const r = await RUN.lanzar({ org: 'acme', project: 'ops', definicion: 191, bearer: 't', urlBase: az.base });
      assert.strictEqual(r.codigo, 'sin_permiso', String(status));
    } finally { await az.cerrar(); }
  }
  const caida = await RUN.lanzar({ org: 'acme', project: 'ops', definicion: 191, bearer: 't', urlBase: 'http://127.0.0.1:9' });
  assert.strictEqual(caida.codigo, 'sin_respuesta');
  assert.strictEqual((await RUN.lanzar({ org: 'acme', project: '..', definicion: 191, bearer: 't' })).codigo, 'no_existe', 'un proyecto de puntos no arma una ruta');
});

/** Un conector de mentira para el núcleo. */
function conectorFalso() {
  const llamadas = [];
  let final = 'en_curso';
  return {
    llamadas,
    terminar: (e) => { final = e; },
    lanzar: async (d) => { llamadas.push(['lanzar', d]); return { ok: true, ejecucion: { id: 5, estado: 'en_curso', enlace: 'https://dev.example/r/5' } }; },
    leer: async (d) => { llamadas.push(['leer', d]); return { ok: true, ejecucion: { id: 5, estado: final, enlace: 'https://dev.example/r/5' } }; },
  };
}

test('T3 T-584-Nucleo_UnaALaVezYSobreviveAlReinicio — uno a la vez, lo lanzado queda en el disco y se lee cómo terminó', async () => {
  const dir = tmp();
  let t = T0;
  const con = conectorFalso();
  const opciones = { cfg: { dataDir: dir }, remote: { platform: 'azure', org: 'acme', project: 'ops' }, pipeline: 191, conector: con, token: async () => ({ token: 'tk' }), ahora: () => t };
  const a = UN.crearActualizarAhora(opciones);
  assert.strictEqual(a.disponible, true);
  assert.strictEqual(a.estado(), null);
  assert.deepStrictEqual(await a.lanzar(LEAD), { ok: true });
  assert.deepStrictEqual(con.llamadas[0][1], { org: 'acme', project: 'ops', definicion: 191, bearer: 'tk' });
  assert.deepStrictEqual(await a.lanzar(LEAD), { ok: false, codigo: 'en_curso' }, 'con una en curso no lanza otra');
  // el sitio se reinicia con la imagen nueva: la instancia nueva sigue mirando la misma ejecucion
  const b = UN.crearActualizarAhora(opciones);
  assert.strictEqual(b.estado().estado, 'en_curso');
  assert.strictEqual(b.estado().quien, LEAD);
  con.terminar('bien');
  t += 30000;
  await b.mirar();
  assert.strictEqual(b.estado().estado, 'bien');
  // pasado un día ya no se muestra
  t += UN.SE_MUESTRA_MS + 1;
  assert.strictEqual(b.estado(), null);
  // sin identidad: no lanza y queda dicho por qué
  const c = UN.crearActualizarAhora({ ...opciones, cfg: { dataDir: tmp() }, token: async () => ({ motivo: 'sin identidad' }) });
  assert.deepStrictEqual(await c.lanzar(LEAD), { ok: false, codigo: 'sin_identidad' });
  assert.strictEqual(c.estado().estado, 'no_se_lanzo');
  // sin pipeline, o en una plataforma sin conector: no hay botón
  assert.strictEqual(UN.crearActualizarAhora({ ...opciones, pipeline: null }).disponible, false);
  assert.strictEqual(UN.crearActualizarAhora({ ...opciones, conector: undefined, remote: { platform: 'github', org: 'acme', repo: 'ops' } }).disponible, false);
});

/** Un registro de imágenes de juguete con una versión nueva en stable. */
async function registro() {
  const crypto = require('crypto');
  const config = JSON.stringify({ config: { Labels: { 'org.opencontainers.image.version': '2026.12.06.9', 'org.opencontainers.image.source': 'https://github.example/acme/arnes' } } });
  const dc = `sha256:${crypto.createHash('sha256').update(config).digest('hex')}`;
  const srv = http.createServer((req, res) => {
    if (req.url.startsWith('/token')) { res.writeHead(200); res.end('{"token":"anonimo"}'); return; }
    if (/\/manifests\//.test(req.url)) { res.writeHead(200, { 'content-type': 'application/vnd.docker.distribution.manifest.v2+json', 'docker-content-digest': `sha256:${'b'.repeat(64)}` }); res.end(JSON.stringify({ schemaVersion: 2, config: { digest: dc } })); return; }
    if (/\/blobs\//.test(req.url)) { res.writeHead(200); res.end(config); return; }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${srv.address().port}`, cerrar: () => new Promise((r) => srv.close(r)) };
}

const FORM = { origin: 'https://site.acme.example', 'content-type': 'application/x-www-form-urlencoded' };

test('T4 T-584-Sitio_BotonSoloParaQuienMantieneEnElInicio — el botón al lado del aviso; lanza con el token de la sesión', async () => {
  const reg = await registro();
  const emisor = await arrancarEmisor();
  let h = null;
  try {
    const con = conectorFalso();
    const lineas = [];
    const actualizarAhora = UN.crearActualizarAhora({ cfg: { dataDir: tmp() }, remote: { platform: 'azure', org: 'acme', project: 'ops' }, pipeline: 191, conector: con, token: async () => ({ token: 'tk' }), ahora: () => T0, log: (l) => lineas.push(l) });
    const vigia = LR.crearVigia({ imagen: 'ghcr.io/acme/arnes', dataDir: tmp(), ahora: () => T0, urlBase: reg.base });
    const config = { version: 1, owners: { default: LEAD }, site: { maintainers: [LEAD], update: 'auto' }, people: { machines: { 'maq-a-11111111': { person: A, reported_sha256: null, confirmed_by: LEAD, confirmed_on: '2026-10-18' } } } };
    h = await H.arrancarSitio({ env: H.envBase({ SITE_OIDC_ISSUER: emisor.issuer, SITE_PUBLIC_URL: 'https://site.acme.example' }), fuentes: H.fuentesFijas({ config }), version: '2026.10.15.48', vigia, actualizarAhora });
    await vigia.mirar();
    const entrar = async (email) => (await H.ingresar(h, emisor, { sub: `s-${email}`, email, email_verified: true })).sesion;
    const lead = await entrar(LEAD);
    const inicio = (await h.pedir('/', { cookie: lead })).texto;
    assert.match(inicio, /se instala sola con el próximo nocturno <form class="actualizar-ahora" method="post" action="\/actualizar-ahora">/);
    assert.doesNotMatch((await h.pedir('/arnes', { cookie: lead })).texto, /actualizar-ahora/, 'el botón va sólo en el Inicio');
    const ana = await entrar(A);
    assert.doesNotMatch((await h.pedir('/', { cookie: ana })).texto, /actualizar-ahora/, 'una persona no ve el botón');
    assert.strictEqual((await h.pedir('/actualizar-ahora', { method: 'POST', cookie: ana, headers: FORM, body: 'tok=x' })).status, 403, 'una persona no lo lanza');
    const tok = /name="tok" value="([^"]+)"/.exec(inicio)[1];
    assert.strictEqual((await h.pedir('/actualizar-ahora', { method: 'POST', cookie: lead, headers: FORM, body: 'tok=otro' })).status, 403, 'sin el token de la sesión no lanza');
    assert.strictEqual((await h.pedir('/actualizar-ahora', { method: 'POST', cookie: lead, headers: { ...FORM, origin: 'https://otro.example' }, body: `tok=${tok}` })).status, 403, 'de otro origen no lanza');
    assert.strictEqual(con.llamadas.length, 0);
    const ok = await h.pedir('/actualizar-ahora', { method: 'POST', cookie: lead, headers: FORM, body: `tok=${tok}` });
    assert.strictEqual(ok.status, 303);
    assert.strictEqual(ok.headers.location, '/');
    assert.strictEqual(con.llamadas.filter((x) => x[0] === 'lanzar').length, 1);
    const despues = (await h.pedir('/', { cookie: lead })).texto;
    assert.match(despues, /Actualización lanzada por lead@acme\.example a las .+?: en curso/);
    assert.match(despues, /<a href="https:\/\/dev\.example\/r\/5">ver la ejecución<\/a>/);
    assert.match(despues, /<meta http-equiv="refresh" content="30">/, 'se recarga sola mientras corre');
    assert.doesNotMatch(despues, /<form class="actualizar-ahora"/, 'con una en curso, sin botón');
    assert.ok(lineas.some((l) => /actualizar ahora: lead@acme\.example lanzó el nocturno del sitio \(ejecución 5\)/.test(l)), lineas.join('\n'));
    assert.strictEqual(h.registro.filter((l) => /actualizar ahora: pedido rechazado/.test(l)).length, 2, 'los dos rechazos de quien mantiene quedan en el registro');
  } finally { if (h) await h.cerrar(); await emisor.cerrar(); await reg.cerrar(); }
});

test('T5 T-584-Sitio_SinPipelineNoHayRuta — sin SITE_UPDATE_PIPELINE no hay ruta; un valor que no es número no arranca', async () => {
  const S = require(path.join(H.SITE, 'server.js'));
  const mal = S.validarConfiguracion(H.envBase({ SITE_UPDATE_PIPELINE: '191; x' }));
  assert.ok(mal.problemas.some((p) => p.variable === 'SITE_UPDATE_PIPELINE'), JSON.stringify(mal.problemas));
  assert.strictEqual(S.validarConfiguracion(H.envBase({ SITE_UPDATE_PIPELINE: '191' })).cfg.updatePipeline, 191);
  const h = await H.arrancarSitio({ env: H.envBase(), fuentes: H.fuentesFijas({}) });
  try {
    assert.ok(!h.sitio.rutas.some((r) => r.path === '/actualizar-ahora'), 'sin el pipeline la ruta no existe');
  } finally { await h.cerrar(); }
});
