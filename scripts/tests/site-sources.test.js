'use strict';
/*
 * site-sources.test.js — las fuentes del sitio de la organización y su refresco.
 *
 * T21 RepoDeOperaciones_CredencialNuncaEnElDisco    T25 Refresco_FallaYConservaElUltimoBueno
 * T22 Buzon_SoloConCredencialDeLectura              T40 Configuracion_UltimoBuenoBandaYFreno
 * T24 Despertar_CargandoYDespues                    T41 Configuracion_PlazoNoSeReiniciaAlDespertar
 * T45 2.28-Fuentes_InformadosFueraDelModelo_YCorridasConRepos (lo informado aparte del modelo)
 * T26 2.27-Espejo_BajaHilosYCambios_SoloConThreads (hilos y cambios sólo con `site.mailbox.threads` y disco)
 * T47 Refresco_BuzonFueraDelCandado (bajar el buzón no traba lo que espera el candado de los clones)
 *
 * Sin red: el repo de operaciones es un repo git por HTTP local que exige la cabecera (lib/git-http-server.js), el buzón
 * un servidor local con la forma de Azure Blob, y la identidad administrada un servidor local que hace de la plataforma.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawnSync } = require('child_process');
const { arrancarRepoHttp, repoConArchivos, hayHttpBackend } = require('./lib/git-http-server.js');
const { arrancarEmisor } = require('./lib/fake-oidc.js');
const H = require('./lib/site-harness.js');

const sources = require(path.join(H.SITE, 'sources.js'));
const { crearFuentes, estadoDeLaConfiguracion, correr } = sources;
const { validarConfiguracion } = require(path.join(H.SITE, 'server.js'));
const HOY = '2026-10-15';
const T0 = Date.parse(`${HOY}T12:00:00Z`);
const HORA = 3600000;
// stable-data: el emisor de mentira firma con la hora real, como uno de verdad, y el sitio de estas pruebas corre con su
// reloj de verdad; lo que se compara son plazos (la sesión, el token de la identidad), nunca una fecha fija.
const TOKEN = `tok-${require('crypto').randomBytes(6).toString('hex')}`;
const CABECERA = `Basic ${Buffer.from(`x-access-token:${TOKEN}`).toString('base64')}`;
// sin git http-backend se saltea con constancia; en CI (CI=true) NO se saltea: un «verde» con estas pruebas salteadas no
// cubre las fuentes
const SIN_BACKEND = !hayHttpBackend() && !process.env.CI && 'git http-backend no está en esta máquina: el repo por HTTP no se puede armar';
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
/** Entrar con el reloj del sitio: el id_token lleva iat y exp de ESE reloj, no del real. */
const entrar = async (h, emisor, email, t) => (await H.ingresar(h, emisor, { sub: `s-${email}`, email, email_verified: true, iat: Math.floor(t / 1000), exp: Math.floor(t / 1000) + 3600 })).sesion;

/** Repo + buzón + fuentes, todo local. */
async function montar({ archivos = {}, config, blobs = {}, mailbox = true, sasExtra = {}, credBuzon, ahora = () => T0, dataDir, firstMaintainer, envExtra = {}, fuentesExtra = {} } = {}) {
  const raiz = tmp('site-src-');
  const cfgOps = config || { version: 1, owners: { default: 'lead@acme.example' }, site: { maintainers: ['lead@acme.example'], ...(mailbox ? { mailbox: { provider: 'azure-blob', account: 'acmeruns', container: 'runs' } } : {}) } };
  const repo = repoConArchivos(raiz, 'ops.git', H.archivosDeOperaciones({ config: cfgOps, extra: archivos }), path.join(raiz, 'trabajo'));
  const git = await arrancarRepoHttp({ raiz, cabecera: CABECERA });
  const buzon = await H.arrancarBuzon({ blobs });
  const env = H.envBase({ SITE_OPERATIONS_REPO: git.url('ops.git'), SITE_OPERATIONS_TOKEN: TOKEN, ...(credBuzon === undefined ? { SITE_MAILBOX_SAS: H.sas(sasExtra) } : credBuzon), ...(firstMaintainer ? { SITE_FIRST_MAINTAINER: firstMaintainer } : {}), ...envExtra });
  const v = validarConfiguracion(env);
  assert.ok(v.ok, JSON.stringify(v.problemas));
  const llamadas = [];
  const spawn = (cmd, args, opts) => { llamadas.push({ cmd, args, env: opts && opts.env }); return correr(cmd, args, opts); };
  const registro = [];
  const dir = dataDir || tmp('site-data-');
  const fuentes = crearFuentes({ cfg: v.cfg, dataDir: dir, log: (l) => registro.push(l), ahora, spawn, urlBuzon: buzon.base, ...fuentesExtra });
  return {
    raiz, repo, git, buzon, env, cfg: v.cfg, fuentes, llamadas, registro, dataDir: dir,
    cerrar: async () => { fuentes.detener(); await git.cerrar(); await buzon.cerrar(); fs.rmSync(raiz, { recursive: true, force: true }); },
  };
}

test('T21b Clones_FueraDelDiscoDeDatos @story-2.30 @ac-25', { skip: SIN_BACKEND }, async () => {
  // SITE_DATA_DIR es el disco montado (Azure Files, por SMB): no admite el chmod que git hace al clonar. Los clones van
  // al disco del contenedor; en SITE_DATA_DIR no queda ningún repo de git, y lo que sí se guarda ahí (el estado) sigue
  const m = await montar();
  try {
    await m.fuentes.refrescar();
    assert.strictEqual(m.fuentes.estado().cargado, true);
    const clon = m.fuentes.clones().operaciones.dir;
    const real = (p) => fs.realpathSync(p);
    assert.ok(!(real(clon) + path.sep).startsWith(real(m.dataDir) + path.sep), `el clon no está dentro de SITE_DATA_DIR: ${clon}`);
    assert.ok(fs.existsSync(path.join(clon, '.git')), 'el clon existe');
    const conGit = [];
    const recorrer = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.name === '.git') conGit.push(p); else if (e.isDirectory()) recorrer(p); } };
    recorrer(m.dataDir);
    assert.deepStrictEqual(conGit, [], 'ningún repo de git en el disco de datos');
    assert.ok(fs.readdirSync(m.dataDir).some((f) => /\.json$/.test(f)), 'el estado de la configuración sí se guarda en el disco de datos');
  } finally { await m.cerrar(); }
});

test('T21 RepoDeOperaciones_CredencialNuncaEnElDisco', { skip: SIN_BACKEND }, async () => {
  const m = await montar();
  try {
    await m.fuentes.refrescar();
    assert.ok(m.git.pedidos.length > 0 && m.git.pedidos.every((p) => p.conCabecera), 'cada pedido al repo lleva la cabecera');
    assert.strictEqual(m.fuentes.estado().cargado, true);
    assert.strictEqual(m.fuentes.config().site.maintainers[0], 'lead@acme.example', 'leyó operations.json del clon');
    const clon = m.fuentes.clones().operaciones.dir;
    const gitConfig = fs.readFileSync(path.join(clon, '.git', 'config'), 'utf8');
    const b64 = CABECERA.split(' ')[1];
    assert.ok(!gitConfig.includes(TOKEN) && !gitConfig.includes(b64), 'ni el token ni la cabecera en .git/config');
    assert.match(gitConfig, new RegExp(`url = ${m.git.url('ops.git').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n`), 'la dirección, sin credencial');
    for (const l of m.llamadas) {
      assert.ok(!l.args.some((a) => a.includes(TOKEN) || a.includes(b64)), `ningún argumento con la credencial: git ${l.args.join(' ')}`);
      assert.ok(Object.keys(l.env || {}).some((k) => /^GIT_CONFIG_(KEY|VALUE)_\d+$/.test(k)), 'la cabecera va por variables de git');
    }
    // un segundo refresco hace fetch sobre el mismo clon
    m.repo.cambiar({ 'scripts/nightly/dashboard/declared.json': { declared: [] } });
    await m.fuentes.refrescar();
    assert.deepStrictEqual(m.fuentes.modelo().declarados.lista, [], 'el fetch trajo el cambio');
    assert.ok(m.llamadas.some((l) => l.args.includes('fetch')));
    assert.ok(!m.registro.join('\n').includes(TOKEN), 'tampoco en el registro');
  } finally { await m.cerrar(); }
});

test('T22 Buzon_SoloConCredencialDeLectura', { skip: SIN_BACKEND }, async () => {
  const blobs = { 'maq-a-11111111/s1.json': H.volcado('s1', `${HOY}T08:00:00Z`) };
  const buenos = [['sp=rl', {}]];
  const malos = [['sp=rlw', { sp: 'rlw' }], ['sp=c', { sp: 'c' }], ['sp=rlm', { sp: 'rlm' }], ['sp=rlx', { sp: 'rlx' }], ['sr=b', { sr: 'b' }],
    ['de cuenta', { sr: null, ss: 'b', srt: 'co' }], ['sin si', { si: null }], ['vencida', { se: '2020-01-01T00:00:00Z' }], ['sp=r sin l', { sp: 'r' }],
    ['sp repetido', { __crudo: 'sp=rlw' }]];
  for (const [caso, extra] of [...buenos, ...malos]) {
    const m = await montar({ blobs, sasExtra: extra });
    try {
      await m.fuentes.refrescar();
      const c = m.fuentes.modelo().corridas;
      if (caso === 'sp=rl') {
        assert.strictEqual(c.estado, 'medido', caso);
        assert.strictEqual(c.lista.length, 1);
        assert.ok(m.buzon.pedidos.length > 0 && m.buzon.pedidos.every((p) => /[?&]sig=/.test(p.query) && p.auth === null), 'la SAS en la consulta y ningún Bearer');
      } else {
        assert.strictEqual(c.estado, 'no_medido', caso);
        assert.strictEqual(c.codigo, 'credencial_rechazada', caso);
        assert.strictEqual(m.buzon.pedidos.length, 0, `${caso}: no se usa`);
      }
    } finally { await m.cerrar(); }
  }
  // la identidad administrada: el token lo da un servidor local que hace de la plataforma
  const plataforma = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const ok = req.headers['x-identity-header'] === 'cabecera-plataforma' && u.searchParams.get('resource') === 'https://storage.azure.com/';
    res.writeHead(ok ? 200 : 400, { 'content-type': 'application/json' });
    res.end(JSON.stringify(ok ? { access_token: 'tok-identidad', expires_on: String(Math.floor(Date.now() / 1000) + 3600) } : { error: 'mal' }));
  });
  await new Promise((r) => plataforma.listen(0, '127.0.0.1', r));
  const antes = { e: process.env.IDENTITY_ENDPOINT, h: process.env.IDENTITY_HEADER };
  process.env.IDENTITY_ENDPOINT = `http://127.0.0.1:${plataforma.address().port}/msi/token`;
  process.env.IDENTITY_HEADER = 'cabecera-plataforma';
  const m = await montar({ blobs, credBuzon: { SITE_MAILBOX_IDENTITY: 'managed' } });
  try {
    await m.fuentes.refrescar();
    assert.strictEqual(m.fuentes.modelo().corridas.estado, 'medido', 'con la identidad administrada');
    assert.ok(m.buzon.pedidos.every((p) => p.auth === 'Bearer tok-identidad' && !/sig=/.test(p.query)));
  } finally {
    await m.cerrar();
    plataforma.close();
    for (const [k, v] of [['IDENTITY_ENDPOINT', antes.e], ['IDENTITY_HEADER', antes.h]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});

test('T24 Despertar_CargandoYDespues', { skip: SIN_BACKEND }, async () => {
  const emisor = await arrancarEmisor();
  const m = await montar({ blobs: { 'maq-a-11111111/s1.json': H.volcado('s1', `${HOY}T08:00:00Z`) } });
  let h = null;
  try {
    h = await H.arrancarSitio({ env: { ...m.env, SITE_OIDC_ISSUER: emisor.issuer }, fuentes: m.fuentes, ahora: () => T0 });
    const s = await entrar(h, emisor, 'lead@acme.example', T0);
    assert.ok(s, 'entró');
    const antes = await h.pedir('/', { cookie: s });
    assert.strictEqual(antes.status, 503, 'antes de la primera lectura');
    assert.strictEqual(antes.headers['retry-after'], '5');
    assert.match(antes.texto, /cargando las fuentes/);
    assert.ok(!/Dependencias por decidir/.test(antes.texto), 'nunca una página con ceros');
    await m.fuentes.refrescar();
    const despues = await h.pedir('/', { cookie: s });
    assert.strictEqual(despues.status, 200);
    assert.match(despues.texto, /Dependencias por decidir/);
  } finally { if (h) await h.cerrar(); await m.cerrar(); await emisor.cerrar(); }
  // primera lectura con el buzón caído y una foto que falta: filas «no medido» con su estado, nunca 0
  const m2 = await montar({ archivos: { [`.dashboard/vigilante/vigilante-${HOY}.json`]: null } });
  try {
    m2.buzon.st.modo = 500;
    await m2.fuentes.refrescar();
    const mod = m2.fuentes.modelo();
    assert.strictEqual(m2.fuentes.estado().cargado, true);
    assert.strictEqual(mod.corridas.estado, 'no_medido');
    assert.ok(['sin_red', 'parcial'].includes(mod.corridas.codigo), mod.corridas.codigo);
    assert.strictEqual(mod.vigilante.estado, 'no_medido');
    assert.strictEqual(mod.vigilante.codigo, 'sin_foto');
    assert.strictEqual(mod.dependencias.estado, 'medido');
    // lo que va a la pantalla es un estado de lista cerrada: nunca un motivo crudo con rutas o blobs
    const texto = JSON.stringify(mod);
    assert.ok(!texto.includes(m2.dataDir) && !texto.includes(m2.buzon.base) && !texto.includes(m2.raiz), 'sin rutas ni direcciones en el modelo');
    assert.ok(m2.registro.some((l) => /buz/.test(l)), 'el motivo crudo va al registro');
  } finally { await m2.cerrar(); }
});

test('T25 Refresco_FallaYConservaElUltimoBueno', { skip: SIN_BACKEND }, async () => {
  let t = T0;
  const m = await montar({ ahora: () => t, archivos: { [`.dashboard/vigilante/vigilante-${HOY}.json`]: null, '.dashboard/vigilante/vigilante-2026-10-12.json': { fecha: '2026-10-12', productos: {}, resumen: { rubros: { pendientes: { valor: [] }, aceptadas_sin_story: { valor: [] } } } } } });
  try {
    await m.fuentes.refrescar();
    const primero = JSON.parse(JSON.stringify(m.fuentes.modelo()));
    assert.strictEqual(primero.vigilante.estado, 'no_medido', 'del 12 con max_age_days 2: vieja');
    assert.strictEqual(primero.vigilante.codigo, 'fuente_vieja');
    assert.strictEqual(primero.vigilante.fecha, '2026-10-12', 'con la fecha');
    assert.strictEqual(m.fuentes.estado().bandaRefresco, null);
    t += HORA;
    m.git.caido = true;
    await m.fuentes.refrescar();
    assert.deepStrictEqual(m.fuentes.modelo(), primero, 'el modelo anterior entero, no vacío');
    const b = m.fuentes.estado().bandaRefresco;
    assert.ok(b, 'la banda');
    assert.strictEqual(b.desde, t, 'con la hora');
    assert.ok(['sin_red', 'credencial_rechazada', 'parcial'].includes(b.estado), b.estado);
    m.git.caido = false;
    t += HORA;
    await m.fuentes.refrescar();
    assert.strictEqual(m.fuentes.estado().bandaRefresco, null, 'el refresco bueno saca la banda');
  } finally { await m.cerrar(); }
});

test('T40 Configuracion_UltimoBuenoBandaYFreno', { skip: SIN_BACKEND }, async () => {
  // la regla, pura
  assert.deepStrictEqual(estadoDeLaConfiguracion({ hayUltimoBueno: true, fallaDesde: null, ahora: T0 }).estado, 'vigente');
  assert.strictEqual(estadoDeLaConfiguracion({ hayUltimoBueno: true, fallaDesde: T0, ahora: T0 + 23 * HORA + 59 * 60000 }).estado, 'ultimo_bueno');
  assert.strictEqual(estadoDeLaConfiguracion({ hayUltimoBueno: true, fallaDesde: T0, ahora: T0 + 24 * HORA + 60000 }).estado, 'frenado');
  assert.strictEqual(estadoDeLaConfiguracion({ hayUltimoBueno: false, fallaDesde: T0, ahora: T0 }).estado, 'frenado');

  let t = T0 - HORA;
  const emisor = await arrancarEmisor();
  const m = await montar({ ahora: () => t });
  let h = null;
  try {
    await m.fuentes.refrescar();
    h = await H.arrancarSitio({ env: { ...m.env, SITE_OIDC_ISSUER: emisor.issuer }, fuentes: m.fuentes, ahora: () => t });
    await entrar(h, emisor, 'lead@acme.example', t);
    // a las 0 h, operations.json deja de validar (una clave desconocida)
    t = T0;
    let s = await entrar(h, emisor, 'lead@acme.example', t);
    m.repo.cambiar({ 'operations.json': { version: 1, owners: { default: 'lead@acme.example' }, site: { maintainers: ['lead@acme.example'] }, clave_nueva: 1 } });
    await m.fuentes.refrescar();
    let e = m.fuentes.estado();
    assert.strictEqual(e.frenado, null);
    assert.strictEqual(e.bandaConfig.desde, T0);
    assert.match(e.bandaConfig.motivo, /clave_nueva/, 'con la ruta de cada problema');
    assert.strictEqual(m.fuentes.config().site.maintainers[0], 'lead@acme.example', 'vale el último bueno');
    const ini = await h.pedir('/', { cookie: s });
    assert.strictEqual(ini.status, 200);
    assert.match(ini.texto, /la configuración de la organización no se pudo releer desde/, 'quien mantiene ve la banda');
    // a las 23 h 59 min, igual
    t = T0 + 23 * HORA + 59 * 60000;
    await m.fuentes.refrescar();
    assert.strictEqual(m.fuentes.estado().frenado, null);
    // a las 24 h 1 min, frenado para todos: cada ruta de la tabla trae sólo la página del freno
    t = T0 + 24 * HORA + 60000;
    s = await entrar(h, emisor, 'lead@acme.example', t);
    await m.fuentes.refrescar();
    e = m.fuentes.estado();
    assert.ok(e.frenado, 'frenado');
    const { RUTAS } = require(path.join(H.SITE, 'server.js'));
    for (const r of RUTAS) {
      const res = await h.pedir(r.path, { cookie: s });
      assert.strictEqual(res.status, 503, r.path);
      assert.ok(!/clave_nueva|operations\.json|Dependencias por decidir/.test(res.texto), `${r.path}: sin rutas ni nombres del archivo, sin datos`);
    }
    assert.match((await h.pedir('/', { cookie: s })).texto, /el sitio está frenado desde .*: la configuración de la organización no valida; se destraba cuando un refresco la lee bien/);
    const hz = await h.pedir('/healthz');
    assert.strictEqual(hz.status, 503);
    assert.strictEqual(hz.json.ok, false);
    assert.match(hz.json.motivo, /^la configuración de la organización no valida desde \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC$/);
    assert.deepStrictEqual([(await h.pedir('/livez')).status, (await h.pedir('/readyz')).status], [200, 200]);
    // el primer refresco que lo lee bien destraba
    m.repo.cambiar({ 'operations.json': { version: 1, owners: { default: 'lead@acme.example' }, site: { maintainers: ['lead@acme.example'], mailbox: { provider: 'azure-blob', account: 'acmeruns', container: 'runs' } } } });
    t += HORA;
    await m.fuentes.refrescar();
    e = m.fuentes.estado();
    assert.deepStrictEqual([e.frenado, e.bandaConfig], [null, null]);
    assert.strictEqual((await h.pedir('/', { cookie: s })).status, 200);
    // otra fuente caída: banda «no se pudo actualizar» y sin freno
    m.buzon.st.modo = 500;
    t += HORA;
    await m.fuentes.refrescar();
    e = m.fuentes.estado();
    assert.strictEqual(e.frenado, null);
    assert.ok(e.bandaRefresco, 'banda de la otra fuente');
  } finally { if (h) await h.cerrar(); await m.cerrar(); await emisor.cerrar(); }
  // una persona no ve la banda de la configuración (con fuentes fijas: el lector todavía no admite `people`)
  const emisor2 = await arrancarEmisor();
  const cfgPersona = { version: 1, owners: { default: 'lead@acme.example' }, site: { maintainers: ['lead@acme.example'] }, people: { machines: { 'maq-a-11111111': { person: 'dev.a@acme.example', reported_sha256: null } } } };
  const h2 = await H.arrancarSitio({ env: H.envBase({ SITE_OIDC_ISSUER: emisor2.issuer }), fuentes: H.fuentesFijas({ config: cfgPersona, bandaConfig: { desde: T0, motivo: 'clave_nueva: clave desconocida' } }) });
  try {
    const sp = await entrar(h2, emisor2, 'dev.a@acme.example', Date.now());
    const r = await h2.pedir('/', { cookie: sp });
    assert.strictEqual(r.status, 200);
    assert.ok(!/no se pudo releer|clave_nueva/.test(r.texto), 'la persona sigue viendo lo suyo, sin la banda');
  } finally { await h2.cerrar(); await emisor2.cerrar(); }
});

test('T41 Configuracion_PlazoNoSeReiniciaAlDespertar', { skip: SIN_BACKEND }, async () => {
  let t = T0 - HORA;
  const dataDir = tmp('site-data-t41-');
  const m = await montar({ ahora: () => t, dataDir });
  try {
    await m.fuentes.refrescar();
    t = T0;
    m.repo.cambiar({ 'operations.json': '{ roto' });
    await m.fuentes.refrescar();
    assert.strictEqual(m.fuentes.estado().bandaConfig.desde, T0);
    m.fuentes.detener();
    // el proceso se reinicia a las 23 h con el mismo SITE_DATA_DIR y el archivo todavía roto
    t = T0 + 23 * HORA;
    const otra = crearFuentes({ cfg: m.cfg, dataDir, log: () => {}, ahora: () => t, urlBuzon: m.buzon.base });
    await otra.refrescar();
    assert.strictEqual(otra.estado().frenado, null, 'sigue con el último bueno');
    assert.strictEqual(otra.estado().bandaConfig.desde, T0, 'el plazo cuenta desde la primera falla, no desde el reinicio');
    assert.strictEqual(otra.config().site.maintainers[0], 'lead@acme.example');
    t = T0 + 24 * HORA + 60000;
    await otra.refrescar();
    assert.ok(otra.estado().frenado, 'se frena a las 24 h (no a las 47)');
    otra.detener();
    assert.ok(!fs.readdirSync(dataDir).some((f) => f.includes('.tmp')), 'escrito de forma atómica: sin temporales');
  } finally { await m.cerrar(); fs.rmSync(dataDir, { recursive: true, force: true }); }
  // arranque con el archivo roto y SITE_DATA_DIR vacío: frenado desde el arranque, también para el primer mantenedor
  const emisor = await arrancarEmisor();
  const m2 = await montar({ config: { version: 1 }, firstMaintainer: 'first@acme.example' });
  let h = null;
  try {
    await m2.fuentes.refrescar();
    assert.ok(m2.fuentes.estado().frenado, 'sin último bueno: freno inmediato');
    h = await H.arrancarSitio({ env: { ...m2.env, SITE_OIDC_ISSUER: emisor.issuer }, fuentes: m2.fuentes });
    const s = await entrar(h, emisor, 'first@acme.example', Date.now());
    const r = await h.pedir('/', { cookie: s });
    assert.strictEqual(r.status, 503);
    assert.match(r.texto, /el sitio está frenado/);
  } finally { if (h) await h.cerrar(); await m2.cerrar(); await emisor.cerrar(); }
});

// ── casos de borde de las fuentes ───────────────────────────────────────────────────────────────────────────────────
const g = (cwd, ...a) => { const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...a], { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 'p', GIT_AUTHOR_EMAIL: 'p@acme.example', GIT_COMMITTER_NAME: 'p', GIT_COMMITTER_EMAIL: 'p@acme.example', GIT_AUTHOR_DATE: '2026-10-15T12:00:00Z', GIT_COMMITTER_DATE: '2026-10-15T12:00:00Z' } }); if (r.status !== 0) throw new Error(r.stderr); };

test('2.23-R1 Buzon_IncompletoEsParcial', async () => {
  // bajar() devuelve 'bajado' también cuando se acabó el presupuesto: `completo` es el criterio, no el estado
  const nube = { PROVEEDORES_DE_BUZON: ['azure-blob'], bajarBuzon: async () => ({ codigo: 0, res: { estado: 'bajado', completo: false, sin_tiempo: 4, bajados: 2 } }) };
  const dataDir = tmp('site-r1-');
  const v = validarConfiguracion(H.envBase({ SITE_MAILBOX_SAS: H.sas() }));
  const raiz = tmp('site-r1-repo-');
  try {
    repoConArchivos(raiz, 'ops.git', H.archivosDeOperaciones({ config: { version: 1, owners: { default: 'lead@acme.example' }, site: { maintainers: ['lead@acme.example'], mailbox: { provider: 'azure-blob', account: 'acmeruns', container: 'runs' } } } }), path.join(raiz, 'trabajo'));
    // sin red: el «repo» es el bare local por ruta (el clon lo hace git sin HTTP)
    const f = crearFuentes({ cfg: { ...v.cfg, operationsRepo: path.join(raiz, 'ops.git') }, dataDir, log: () => {}, nubes: [nube] });
    await f.refrescar();
    assert.strictEqual(f.modelo().corridas.estado, 'no_medido');
    assert.strictEqual(f.modelo().corridas.codigo, 'parcial');
    assert.strictEqual(f.estado().bandaRefresco.estado, 'parcial', 'con banda');
  } finally { fs.rmSync(dataDir, { recursive: true, force: true }); fs.rmSync(raiz, { recursive: true, force: true }); }
});

test('2.23-R2 Repo_EstadosDeGitYRemotoCambiado', { skip: SIN_BACKEND }, async () => {
  const { estadoDeGit } = require(path.join(H.SITE, 'sources.js'));
  assert.strictEqual(estadoDeGit("remote: TF401019: The Git repository with name or identifier ops does not exist or you do not have permissions\nfatal: repository 'x' not found"), 'sin_permiso');
  assert.strictEqual(estadoDeGit('fatal: Authentication failed for x'), 'credencial_rechazada');
  assert.strictEqual(estadoDeGit("fatal: unable to access 'x': Could not resolve host: git.acme.example"), 'sin_red');
  // con el mismo SITE_DATA_DIR y otro SITE_OPERATIONS_REPO, se lee el repo nuevo (no el remoto guardado en el clon)
  const m = await montar();
  try {
    await m.fuentes.refrescar();
    const otro = repoConArchivos(m.raiz, 'otro.git', H.archivosDeOperaciones({ extra: { 'scripts/nightly/dashboard/declared.json': { declared: [{ id: 'del-otro', review_before: '2026-12-01' }] } } }), path.join(m.raiz, 'trabajo-otro'));
    void otro;
    const f2 = crearFuentes({ cfg: { ...m.cfg, operationsRepo: m.git.url('otro.git') }, dataDir: m.dataDir, log: () => {}, urlBuzon: m.buzon.base });
    await f2.refrescar();
    assert.deepStrictEqual(f2.modelo().declarados.lista.map((d) => d.id), ['del-otro']);
    f2.detener();
  } finally { await m.cerrar(); }
});

test('T21c Perfil_AntesQueElBuzon_ConSuLineaYSuMotivo', { skip: SIN_BACKEND }, async () => {
  // el perfil del equipo se baja antes que el buzón (la pestaña Configuración no espera a las corridas), deja una línea
  // en el registro cuando se baja, y mientras tanto dice «pendiente», no «sin configurar»; una falla dice su motivo sin
  // la credencial
  const m = await montar({ blobs: { 'b.json': '{}' } });
  try {
    repoConArchivos(m.raiz, 'perfil.git', { 'team-profile.json': JSON.stringify({ version: 1 }) }, path.join(m.raiz, 'trabajo-perfil'));
    const registro = [];
    let buzonAlClonar = null;
    const spawn = (cmd, args, opts) => { if (args.includes('clone') && args.some((a) => a.endsWith('perfil.git'))) buzonAlClonar = m.buzon.pedidos.length; return correr(cmd, args, opts); };
    const cfg = { ...m.cfg, profileRepo: m.git.url('perfil.git'), profileCredencial: { token: TOKEN } };
    const f = crearFuentes({ cfg, dataDir: tmp('site-data-perfil-'), log: (l) => registro.push(l), spawn, urlBuzon: m.buzon.base });
    assert.strictEqual(f.clones().perfil.estado, 'pendiente', 'antes del primer refresco: pendiente, no sin configurar');
    await f.refrescar();
    assert.strictEqual(buzonAlClonar, 0, 'el perfil se clona antes de pedirle nada al buzón');
    assert.ok(f.clones().perfil.dir, 'el perfil quedó bajado');
    assert.strictEqual(f.clones().perfil.estado, 'medido');
    assert.ok(registro.includes('perfil del equipo: bajado'), `una línea en el registro: ${registro.join(' | ')}`);
    await f.refrescar();
    assert.strictEqual(registro.filter((l) => l === 'perfil del equipo: bajado').length, 1, 'una vez, no en cada refresco');
    f.detener();
    // la credencial que no vale: el motivo en el registro, sin el token ni la cabecera
    const reg2 = [];
    const f2 = crearFuentes({ cfg: { ...cfg, profileRepo: m.git.url('no-existe.git') }, dataDir: tmp('site-data-perfil2-'), log: (l) => reg2.push(l), urlBuzon: m.buzon.base });
    await f2.refrescar();
    assert.notStrictEqual(f2.clones().perfil.estado, 'medido');
    const linea = reg2.find((l) => /del perfil del equipo falló/.test(l));
    assert.ok(linea, `la falla dice su motivo: ${reg2.join(' | ')}`);
    assert.ok(!reg2.join('\n').includes(TOKEN) && !reg2.join('\n').includes(CABECERA.split(' ')[1]), 'sin la credencial');
    f2.detener();
  } finally { await m.cerrar(); }
});

test('2.23-R3 Clon_SinEnlacesNiRutasDeAfuera', { skip: SIN_BACKEND }, async () => {
  const afuera = path.join(tmp('site-r3-afuera-'), 'secreto.txt');
  fs.writeFileSync(afuera, 'SECRETO-DE-AFUERA');
  const m = await montar({ archivos: { 'scripts/nightly/dashboard/sources.json': { sources: [{ id: 'escape', pattern: '*.txt', dir: '../../..', max_age_days: 2 }, { id: 'vigilante', pattern: 'vigilante-*.json', dir: 'vigilante', max_age_days: 2 }], thresholds: {} } } });
  try {
    // el tablero del repo pasa a ser un enlace a un archivo de afuera, y la carpeta del vigilante, un enlace a una de afuera
    const t = path.join(m.repo.trabajo, 'artifacts', 'tablero-del-arnes.html');
    fs.rmSync(t); fs.symlinkSync(afuera, t);
    const dirAfuera = path.join(path.dirname(afuera), 'vig');
    fs.mkdirSync(dirAfuera);
    fs.writeFileSync(path.join(dirAfuera, `vigilante-${HOY}.json`), JSON.stringify({ fecha: HOY, productos: { 'SECRETO-DE-AFUERA': {} }, resumen: { rubros: {} } }));
    const vig = path.join(m.repo.trabajo, '.dashboard', 'vigilante');
    fs.rmSync(vig, { recursive: true, force: true }); fs.symlinkSync(dirAfuera, vig);
    g(m.repo.trabajo, 'add', '-A'); g(m.repo.trabajo, 'commit', '-q', '-m', 'enlace'); g(m.repo.trabajo, 'push', '-q', 'origin', 'main');
    await m.fuentes.refrescar();
    const texto = JSON.stringify(m.fuentes.modelo());
    assert.ok(!texto.includes('SECRETO-DE-AFUERA'), 'un enlace del repo no lleva a un archivo de afuera');
    const lista = m.fuentes.modelo().sources.lista;
    assert.ok(!lista.some((s) => s.id === 'escape'), 'un `dir` con .. ni se lee: queda fuera de la lista de fuentes');
    assert.ok(lista.some((s) => s.id === 'vigilante'), 'la fuente bien declarada sí está en la lista');
    assert.strictEqual(m.fuentes.modelo().vigilante.estado, 'no_medido', 'una carpeta que es un enlace a otra de afuera no se lee');
  } finally { await m.cerrar(); fs.rmSync(path.dirname(afuera), { recursive: true, force: true }); }
});

test('2.23-R4 Repo_ConIdentidadAdministradaYErroresDeLaPlataforma', { skip: SIN_BACKEND }, async () => {
  // El repo de operaciones con SITE_OPERATIONS_IDENTITY=managed (el token lo da la plataforma, va como Bearer)
  const raiz = tmp('site-r4-');
  repoConArchivos(raiz, 'ops.git', H.archivosDeOperaciones(), path.join(raiz, 'trabajo'));
  const git = await arrancarRepoHttp({ raiz, cabecera: 'Bearer tok-del-repo' });
  let modo = 200;
  const plataforma = http.createServer((req, res) => { res.writeHead(modo, { 'content-type': 'application/json' }); res.end(JSON.stringify(modo === 200 ? { access_token: 'tok-del-repo' } : { error: 'no' })); });
  await new Promise((r) => plataforma.listen(0, '127.0.0.1', r));
  const antes = { e: process.env.IDENTITY_ENDPOINT, h: process.env.IDENTITY_HEADER };
  process.env.IDENTITY_ENDPOINT = `http://127.0.0.1:${plataforma.address().port}/msi/token`;
  process.env.IDENTITY_HEADER = 'h';
  const dataDir = tmp('site-r4-data-');
  try {
    const v = validarConfiguracion(H.envBase({ SITE_OPERATIONS_REPO: git.url('ops.git'), SITE_OPERATIONS_TOKEN: undefined, SITE_OPERATIONS_IDENTITY: 'managed' }));
    assert.ok(v.ok, JSON.stringify(v.problemas));
    const f = crearFuentes({ cfg: v.cfg, dataDir, log: () => {} });
    await f.refrescar();
    assert.ok(git.pedidos.length && git.pedidos.every((p) => p.conCabecera), 'el repo se leyó con el token de la identidad');
    assert.strictEqual(f.estado().frenado, null);
    // la plataforma rechaza: credencial_rechazada; sin la plataforma: sin_configurar
    const az = require(path.join(H.SITE, 'cloud', 'azure.js'));
    modo = 403;
    assert.strictEqual((await az.tokenDeIdentidad('x')).estado, 'credencial_rechazada');
    modo = 500;
    assert.strictEqual((await az.tokenDeIdentidad('x')).estado, 'sin_permiso');
    assert.strictEqual((await az.tokenDeIdentidad('x', {})).estado, 'sin_configurar');
    f.detener();
  } finally {
    await git.cerrar(); plataforma.close(); fs.rmSync(raiz, { recursive: true, force: true }); fs.rmSync(dataDir, { recursive: true, force: true });
    for (const [k, val] of [['IDENTITY_ENDPOINT', antes.e], ['IDENTITY_HEADER', antes.h]]) { if (val === undefined) delete process.env[k]; else process.env[k] = val; }
  }
});

test('2.23-R5 Fotos_IlegiblesYAusentesNoSonCero', (t) => {
  // en Windows un nombre de archivo no puede llevar un salto de línea: ese caso no se arma ahí, y se dice
  const conSalto = process.platform !== 'win32';
  const raiz = tmp('site-r5-');
  const clon = path.join(raiz, 'operaciones');
  const escribir = (rel, c) => { fs.mkdirSync(path.dirname(path.join(clon, rel)), { recursive: true }); fs.writeFileSync(path.join(clon, rel), typeof c === 'string' ? c : JSON.stringify(c)); };
  try {
    for (const [rel, c] of Object.entries(H.archivosDeOperaciones())) escribir(rel, c);
    escribir('scripts/nightly/dashboard/declared.json', '{ roto');
    escribir('.dashboard/proyectos/Roto__Roto.json', '{ roto');
    if (conSalto) escribir('.dashboard/proyectos/Raro\nnombre__X.json', '{ roto');   // git admite saltos de línea en un nombre de archivo
    else t.diagnostic('NO MEDIDO: en Windows un nombre de archivo no puede llevar un salto de línea');
    // fotos con forma inesperada: sin `results`, sin `failures` — nunca «0 rojas»
    escribir(`.dashboard/controls-bench/banco-${HOY}.json`, { ts: `${HOY}T05:00:00Z`, ran: 10 });
    escribir(`.dashboard/controls-bench/suites-${HOY}.json`, { ts: `${HOY}T05:00:00Z`, corridas: 10 });
    escribir(`.dashboard/paridad/paridad-${HOY}.json`, '{ rota');
    // una foto de la noche que dice «medido» y no trae su lista no es «0 PR» ni «la noche no la midió»: está mal formada
    escribir(`.dashboard/open-prs/open-prs-${HOY}.json`, { estado: 'medido' });
    escribir(`.dashboard/assigned/assigned-${HOY}.json`, { estado: 'medido' });
    fs.rmSync(path.join(clon, 'scripts', 'nightly', 'dependencies', 'repos.json'));
    const registro = [];
    const m = sources.construirDesdeClon(clon, { ahora: T0, log: (l) => registro.push(l) });
    assert.strictEqual(m.declarados.codigo, 'ilegible', 'declared.json roto no es «sin foto»');
    assert.strictEqual(m.proyectos.codigo, 'parcial', 'una foto por proyecto ilegible deja la fuente parcial');
    assert.strictEqual(m.productosFuente.estado, 'no_medido', 'sin repos.json, los productos no son «ninguno»');
    assert.ok(registro.some((l) => /Roto__Roto/.test(l)), 'la foto ilegible se nombra en el registro');
    assert.deepStrictEqual([m.banco.estado, m.banco.codigo], ['no_medido', 'ilegible'], 'banco sin results: ilegible, no 0 rojos');
    assert.deepStrictEqual([m.suites.estado, m.suites.codigo], ['no_medido', 'ilegible'], 'suites sin failures: ilegible, no 0 rojas');
    assert.strictEqual(m.paridad.codigo, 'ilegible', 'una paridad rota no es «la noche no la dejó»');
    assert.deepStrictEqual([m.prs.codigo, m.pedidos.codigo], ['ilegible', 'ilegible'], 'medido sin la lista: ilegible');
    assert.ok(registro.some((l) => /PR del .* dice medido y no trae la lista/.test(l)) && registro.some((l) => /pedidos asignados del .* dice medido/.test(l)), 'y se registra');
    // el registro sale sin saltos de línea aunque el nombre de un archivo los traiga
    assert.ok(registro.length > 0 && registro.every((l) => !/[\n\r]/.test(l)), 'ninguna línea del registro con saltos');
    if (conSalto) assert.ok(registro.some((l) => /Raro nombre__X/.test(l)), 'el nombre con salto se registra en una sola línea');
    // una foto que no se puede leer se nombra en el registro, también la de las fuentes sin registro propio
    escribir(`.dashboard/vigilante/vigilante-${HOY}.json`, '{ roto');
    const r2 = [];
    const m2 = sources.construirDesdeClon(clon, { ahora: T0, log: (l) => r2.push(l) });
    assert.strictEqual(m2.vigilante.codigo, 'ilegible');
    assert.ok(r2.some((l) => /vigilante/.test(l)), 'el vigilante ilegible queda en el registro');
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});

test('2.75-T43 Fuentes_EstimacionesPorListaBlanca @story-2.75 @ac-23 @ac-24 — la estimación de cada épica llega a la vista, y nada más', () => {
  // 🔴 rojo: la foto llega sin sus épicas ni su estado de estimaciones, o una clave de más (o un correo) pasa tal cual.
  const raiz = tmp('site-275-t43-');
  const clon = path.join(raiz, 'operaciones');
  const escribir = (rel, c) => { fs.mkdirSync(path.dirname(path.join(clon, rel)), { recursive: true }); fs.writeFileSync(path.join(clon, rel), typeof c === 'string' ? c : JSON.stringify(c)); };
  try {
    for (const [rel, c] of Object.entries(H.archivosDeOperaciones())) escribir(rel, c);
    const estimacion = { rango: { min: 40, max: 60, unidad: 'hours', supuestos: 'lo que dijo ana@acme.example' }, unidad: 'hours', suma_plan: 50, suma_vigente: 65, dentro: false, fuera: 'encima', por: 5,
      sumas_por_unidad: null, motivo: null, en_horas: { min: 40, max: 60, plan: 50, vigente: 65 }, real: { cerrada: false, suma: null, faltan: 1, motivo: 'abierta' }, historias: [{ quien: 'ana@acme.example' }] };
    escribir('.dashboard/proyectos/Proy__Historias.json', { v: 1, generated_at: `${HOY}T05:00:00Z`, proyecto: 'Proy', repo: 'Historias', stories: [],
      epicas: [{ id: '3', titulo: 'Épica 3', conteo: { backlog: 1 }, estimacion, de_mas: 'x' }],
      cobertura: { stories_total: 0, estimaciones: { estado: 'no_medido', motivo: `no pude leer ${['', 'Users', 'acme', 'x'].join('/')} de ana@acme.example`, ilegibles: 0, unidad: 'hours', de_mas: 1 } } });
    const m = sources.construirDesdeClon(clon, { ahora: T0, log: () => {} });
    const f = m.proyectos.lista.find((x) => x.repo === 'Historias');
    assert.ok(f, 'la foto está');
    assert.deepStrictEqual(Object.keys(f.epicas[0]).sort(), ['estimacion', 'id', 'titulo']);
    assert.deepStrictEqual(Object.keys(f.epicas[0].estimacion).sort(), ['dentro', 'en_horas', 'fuera', 'motivo', 'por', 'rango', 'real', 'suma_plan', 'suma_vigente', 'sumas_por_unidad', 'unidad']);
    assert.deepStrictEqual(f.epicas[0].estimacion.rango, { min: 40, max: 60, unidad: 'hours' }, 'los supuestos no viajan a la vista');
    assert.deepStrictEqual(f.epicas[0].estimacion.real, { cerrada: false, suma: null, faltan: 1, motivo: 'abierta' });
    assert.deepStrictEqual(Object.keys(f.estimaciones).sort(), ['estado', 'ilegibles', 'motivo', 'unidad']);
    assert.ok(!/@|\/Users\//.test(f.estimaciones.motivo), `saneado: ${f.estimaciones.motivo}`);
    // una foto anterior a las estimaciones: sin la clave, no «sin registro»
    escribir('.dashboard/proyectos/Proy__Historias.json', { v: 1, generated_at: `${HOY}T05:00:00Z`, proyecto: 'Proy', repo: 'Historias', stories: [], epicas: [{ id: '3', titulo: null, conteo: {} }], cobertura: { stories_total: 0 } });
    const vieja = sources.construirDesdeClon(clon, { ahora: T0, log: () => {} }).proyectos.lista.find((x) => x.repo === 'Historias');
    assert.strictEqual(vieja.estimaciones, null);
    assert.deepStrictEqual(vieja.epicas, [{ id: '3', titulo: null, estimacion: null }]);
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});

// ── lo que el sitio necesita para la regla de quién es quién ──────────────────────────────────────────
// repos.json que falta, está roto o fuera del clon no es «no hay repos»; el freno con un reloj
// que no se puede leer, o con la primera falla en el futuro, frena
test('2.28-R5 Repos_Y_Reloj_FallanHaciaDecirlo', () => {
  const people = require(path.join(H.SITE, '..', 'lib', 'people.js'));
  const clon = tmp('site-r5-');
  try {
    const ruta = path.join(clon, 'scripts', 'nightly', 'dependencies', 'repos.json');
    assert.deepStrictEqual(sources.leerRepos(clon), { repos: null, motivo: 'el repo de operaciones no trae repos.json' });
    fs.mkdirSync(path.dirname(ruta), { recursive: true });
    fs.writeFileSync(ruta, '{ roto');
    assert.deepStrictEqual(sources.leerRepos(clon), { repos: null, motivo: 'repos.json no se pudo leer o no es JSON' });
    fs.writeFileSync(ruta, JSON.stringify({ repos: [{ producto: 'Alfa', ruta: 'Alfa/Web', ado: 'Alfa/Web' }, { producto: 'Viejo', ruta: 'V/x', activo: false }, { producto: '', ruta: 'S/x' }, 'no-es-objeto'] }));
    assert.deepStrictEqual(sources.leerRepos(clon), { repos: [{ producto: 'Alfa', ruta: 'Alfa/Web', ado: 'Alfa/Web' }], motivo: null }, 'sólo las entradas activas con producto');
    // A425: una entrada sin `ado` que declara dónde van sus pedidos lleva `pedidos_en`, y people.js la ubica por ese proyecto
    fs.writeFileSync(ruta, JSON.stringify({ repos: [{ producto: 'Arnés', ruta: 'arnes', github: 'acme/arnes', pedidos_en: 'Mantenimiento' }, { producto: 'Malo', ruta: 'm', github: 'acme/m', pedidos_en: '-x' }] }));
    const leidos = sources.leerRepos(clon);
    assert.deepStrictEqual(leidos.repos, [{ producto: 'Arnés', ruta: 'arnes', ado: '', pedidos_en: 'Mantenimiento' }, { producto: 'Malo', ruta: 'm', ado: '' }]);
    assert.deepStrictEqual(typeof people.entradasDeRepos === 'function' && people.entradasDeRepos(leidos.repos)[0], { producto: 'Arnés', ruta: 'arnes', proyecto: 'Mantenimiento', repo: '' });
    // …y no ubica las ejecuciones ni los pull requests de otro repo de ese proyecto: sólo sus pedidos
    const ent = people.entradasDeRepos([{ producto: 'Alfa', ruta: 'a', ado: 'Mantenimiento/Web' }, ...leidos.repos]);
    assert.deepStrictEqual(people.porRepoDeAzure(ent, 'Mantenimiento', 'Otro'), { producto: 'Alfa' });
    // una entrada de una fuente con `pedidos_en` sigue ubicándose por su repo de la fuente
    assert.strictEqual(people.entradasDeRepos([{ producto: 'F', ruta: 'f', fuente: 'grupo/repo', pedidos_en: 'Mantenimiento' }])[0].proyecto, 'grupo');
    fs.rmSync(ruta);
    const afuera = path.join(tmp('site-r5-afuera-'), 'repos.json');
    fs.writeFileSync(afuera, JSON.stringify({ repos: [{ producto: 'Ajeno' }] }));
    fs.symlinkSync(afuera, ruta);
    assert.deepStrictEqual(sources.leerRepos(clon), { repos: null, motivo: 'repos.json no es un archivo del repo de operaciones' });
  } finally { fs.rmSync(clon, { recursive: true, force: true }); }
  const e = (o) => people.estadoDeLaConfiguracion({ hayUltimoBueno: true, ...o }).estado;
  assert.strictEqual(e({ fallaDesde: T0, ahora: 'no es una hora' }), 'frenado', 'un reloj que no se puede leer frena');
  assert.strictEqual(e({ fallaDesde: T0 + 2 * HORA, ahora: T0 }), 'frenado', 'una primera falla en el futuro no estira el plazo');
  assert.strictEqual(e({ fallaDesde: T0, ahora: T0 + 2 * HORA }), 'ultimo_bueno');
});

test('T45 2.28-Fuentes_InformadosFueraDelModelo_YCorridasConRepos', { skip: SIN_BACKEND }, async () => {
  const people = require(path.join(H.SITE, '..', 'lib', 'people.js'));
  const MAQ = 'maq-a-11111111';
  // el marcador, armado por partes: un correo entero escrito en el fuente lo toma el freno del empuje
  const MARCA = ['zqx-fuente-correo', 'ejemplo.test'].join('@');
  const HUELLA = people.huellaDeCorreo(MARCA);
  const config = { version: 1, owners: { default: 'lead@acme.example' },
    site: { maintainers: ['lead@acme.example'], mailbox: { provider: 'azure-blob', account: 'acmeruns', container: 'runs' } },
    people: { machines: { [MAQ]: { person: 'dev.a@acme.example', reported_sha256: HUELLA, confirmed_by: 'lead@acme.example', confirmed_on: HOY } } } };
  const blobs = {
    [`${MAQ}/sa.json`]: H.volcado('sa', `${HOY}T08:00:00Z`, { repoPath: '/Users/u/SourceCode/Alfa/Web' }),
    [`${MAQ}/registros/place.json`]: JSON.stringify({ day: HOY, owner: { email: MARCA }, folder: MAQ }),
  };
  let t = T0;
  const m = await montar({ config, blobs, ahora: () => t });
  try {
    // una sola cuenta del freno: la de people.js
    assert.strictEqual(estadoDeLaConfiguracion, people.estadoDeLaConfiguracion);
    assert.strictEqual(people.estadoDeLaConfiguracion({ hayUltimoBueno: false, fallaDesde: null, ahora: T0 }).estado, 'frenado', 'nunca leyó bien: frena');
    await m.fuentes.refrescar();
    const modelo = m.fuentes.modelo();
    const texto = JSON.stringify(modelo);
    assert.ok(!texto.includes(MARCA) && !texto.includes(HUELLA), 'ni el correo informado ni su huella entran al modelo');
    assert.strictEqual(modelo.informados, undefined, 'el modelo ya no tiene lugar para lo informado');
    const personas = m.fuentes.personas();
    assert.strictEqual(personas.informados.maquinas[MAQ].correo, MARCA, 'lo informado queda aparte, para la regla');
    assert.deepStrictEqual(personas.repos.map((r) => r.producto), ['Producto X'], 'la lista de repos.json, para dondeTrabaja');
    assert.strictEqual(modelo.corridas.estado, 'medido');
    assert.strictEqual(modelo.corridas.lista[0].producto, 'Alfa/Web', 'la ejecución con su producto (la carpeta del volcado)');
    assert.strictEqual(modelo.corridas.lista[0].cambio, undefined, 'sin el cambio de git: el sitio no lo baja');
    // operations.json deja de validar: a las 2 horas, la banda; a las 25, el freno desde el primer fallo + 24 horas
    m.repo.cambiar({ 'operations.json': { ...config, clave_nueva: 1 } });
    await m.fuentes.refrescar();
    t = T0 + 2 * HORA;
    await m.fuentes.refrescar();
    assert.deepStrictEqual([m.fuentes.estado().frenado, m.fuentes.estado().bandaConfig.desde], [null, T0]);
    assert.strictEqual(m.fuentes.personas().informados.maquinas[MAQ].correo, MARCA, 'durante el plazo, la regla sigue con lo informado');
    t = T0 + 25 * HORA;
    // sin ningún refresco más (el repo podría no bajarse): el freno se cuenta con la hora de cada pedido
    assert.deepStrictEqual(m.fuentes.estado().frenado, { desde: T0 + 24 * HORA, fallaDesde: T0 }, 'frena a las 24 horas aunque no haya refresco');
    await m.fuentes.refrescar();
    assert.deepStrictEqual(m.fuentes.estado().frenado, { desde: T0 + 24 * HORA, fallaDesde: T0 });
  } finally { await m.cerrar(); }
});

// 🔴 rojo: el espejo bajado como `--no-threads` siempre deja el detalle sin cambios ni antes y después
test('T26 Espejo_BajaHilosYCambios_SoloConThreads @story-2.27 @ac-18', { skip: SIN_BACKEND }, async () => {
  const zlib = require('zlib');
  const blobs = {
    'maq-a-11111111/s1.json': H.volcado('s1', `${HOY}T08:00:00Z`),
    'maq-a-11111111/s1.hilo.jsonl.gz': zlib.gzipSync('{"type":"user"}\n'),
    'maq-a-11111111/s1.cambio.json.gz': zlib.gzipSync('{"version":1,"estado":"medido","repos":[]}'),
    'maq-a-11111111/registros/place.json': JSON.stringify({ install: { version: '2026.10.15.1' } }),
  };
  const mb = (threads) => ({ provider: 'azure-blob', account: 'acmeruns', container: 'runs', ...(threads === undefined ? {} : { threads }) });
  const cfgOps = (threads) => ({ version: 1, owners: { default: 'lead@acme.example' }, site: { maintainers: ['lead@acme.example'], mailbox: mb(threads) } });
  const enEspejo = (m) => { const d = path.join(m.dataDir, 'buzon', 'maq-a-11111111'); return fs.existsSync(d) ? fs.readdirSync(d).sort() : []; };
  const gets = (m, f) => m.buzon.pedidos.filter((p) => p.ruta.endsWith(f) && !/comp=list/.test(p.query)).length;

  // con `threads: true` y un disco del sitio (SITE_DATA_DIR): la conversación y el cambio se bajan, se resumen y se borran
  // (en el disco queda su resumen), y la segunda bajada no vuelve a bajar nada
  const disco = tmp('site-disco-');
  let m = await montar({ blobs, config: cfgOps(true), dataDir: disco, envExtra: { SITE_DATA_DIR: disco } });
  try {
    await m.fuentes.refrescar();
    assert.deepStrictEqual(enEspejo(m), ['registros', 's1.json', 's1.resumen.json.gz']);
    assert.strictEqual(m.fuentes.hilos(), true, 'la pestaña sabe que el espejo trae las conversaciones');
    const antes = gets(m, 's1.hilo.jsonl.gz');
    assert.strictEqual(antes, 1);
    await m.fuentes.refrescar();
    assert.strictEqual(gets(m, 's1.hilo.jsonl.gz'), antes, 'lo que ya está no se vuelve a bajar');
    assert.strictEqual(gets(m, 's1.cambio.json.gz'), 1);
  } finally { await m.cerrar(); }

  // sin la clave: sólo volcados y registros
  m = await montar({ blobs, config: cfgOps(undefined) });
  try {
    await m.fuentes.refrescar();
    assert.deepStrictEqual(enEspejo(m), ['registros', 's1.json']);
    assert.strictEqual(m.fuentes.hilos(), false);
  } finally { await m.cerrar(); }

  // `threads: true` sin SITE_DATA_DIR (un disco que se pierde al dormir): tampoco
  m = await montar({ blobs, config: cfgOps(true) });
  try {
    await m.fuentes.refrescar();
    assert.deepStrictEqual(enEspejo(m), ['registros', 's1.json']);
    assert.strictEqual(m.fuentes.hilos(), false);
    assert.match(m.registro.join('\n'), /SITE_DATA_DIR/, 'el registro dice por qué no baja las conversaciones');
  } finally { await m.cerrar(); }

  // con una SAS que escribe, nada
  m = await montar({ blobs, config: cfgOps(true), sasExtra: { sp: 'rlw' }, dataDir: disco, envExtra: { SITE_DATA_DIR: disco } });
  try {
    await m.fuentes.refrescar();
    assert.strictEqual(m.buzon.pedidos.length, 0);
  } finally { await m.cerrar(); fs.rmSync(disco, { recursive: true, force: true }); }
});

// La bajada parcial: si la primera pasada de un espejo vacío corta por el tope de 120 s (baja de a un archivo) y la
// siguiente llega recién al refresco de los 15 minutos, la pestaña Corridas queda «no medido (parcial)» todo ese tiempo.
// 🔴 rojo: un blob por vez (maxEnVuelo 1), y después de un corte el próximo refresco a los minutos de siempre
test('T26b BajadaEnParalelo_YSiCortaLaSiguienteEnseguida @story-2.27 @ac-18', { skip: SIN_BACKEND }, async () => {
  const blobs = {};
  for (let i = 0; i < 24; i++) blobs[`maq-a-11111111/s${i}.json`] = H.volcado(`s${i}`, `${HOY}T08:${String(i).padStart(2, '0')}:00Z`);
  // en paralelo: 24 blobs de 150 ms bajan a la vez (no más de 8), muy por debajo de 24 × 150 ms
  let m = await montar({ blobs });
  try {
    m.buzon.st.demora = 150;
    await m.fuentes.refrescar();
    assert.strictEqual(m.fuentes.buzonEstado().completo, true);
    assert.ok(m.buzon.st.maxEnVuelo >= 2 && m.buzon.st.maxEnVuelo <= 8, `en paralelo, con tope: ${m.buzon.st.maxEnVuelo} a la vez`);
    assert.strictEqual(m.fuentes.modelo().corridas.lista.length, 24);
    assert.ok(m.fuentes.proximoRefrescoMs() >= 5 * 60000, 'entera: el refresco de siempre');
  } finally { await m.cerrar(); }
  // si igual corta (un tope chico), la pasada siguiente se programa enseguida y retoma donde quedó, hasta completar
  m = await montar({ blobs, fuentesExtra: { presupuestoBuzonMs: 200 } });
  try {
    m.buzon.st.demora = 150;
    await m.fuentes.refrescar();
    assert.strictEqual(m.fuentes.buzonEstado().completo, false, 'cortó por tiempo');
    assert.ok(m.fuentes.proximoRefrescoMs() <= 10000, `la siguiente, enseguida: ${m.fuentes.proximoRefrescoMs()} ms`);
    for (let i = 0; i < 10 && !m.fuentes.buzonEstado().completo; i++) await m.fuentes.refrescar();
    assert.strictEqual(m.fuentes.buzonEstado().completo, true, 'retomando, terminó entera');
    assert.ok(m.fuentes.proximoRefrescoMs() >= 5 * 60000, 'entera: vuelve al refresco de siempre');
  } finally { await m.cerrar(); }
  // un corte SIN avance (el tope se agotó antes de bajar uno) no se repite enseguida: no es un lazo
  m = await montar({ blobs, fuentesExtra: { presupuestoBuzonMs: -1 } });
  try {
    await m.fuentes.refrescar();
    assert.strictEqual(m.fuentes.buzonEstado().completo, false);
    assert.ok(m.fuentes.proximoRefrescoMs() >= 5 * 60000, 'sin avance: el refresco de siempre');
  } finally { await m.cerrar(); }
});

// ── la copia de operaciones ─────────────────────────────────────────────────────────────────────────
const COPIA = require(path.join(H.SITE, 'operations-copy.js'));
/** Un almacén en memoria con la forma de `almacenDeCopia` de cloud/ (get, put, list, del). */
function almacenEnMemoria() {
  const blobs = new Map();
  return {
    blobs,
    async get(n) { const b = blobs.get(n); return b ? { status: 200, cuerpo: b.cuerpo } : { status: 404, cuerpo: Buffer.alloc(0) }; },
    async put(n, c) { blobs.set(n, { cuerpo: Buffer.from(c), modificado: Date.now() }); return { status: 201 }; },
    async list(p) { return { status: 200, blobs: [...blobs].filter(([k]) => k.startsWith(p)).map(([name, b]) => ({ name, modificado: b.modificado })) }; },
    async del(n) { blobs.delete(n); return { status: 202 }; },
  };
}
const sinGenerado = (m) => { const { generado, ...resto } = m; return resto; };
const envCopia = (m, extra = {}) => {
  const env = { ...m.env, SITE_OPERATIONS_SOURCE: 'copy', SITE_OPERATIONS_COPY: 'acmeops/copia', ...extra };
  delete env.SITE_OPERATIONS_TOKEN;
  return env;
};

test('T21 2.34-Arranque_CredencialQueSobra @story-2.34 @ac-7 — con la copia, el token o la identidad del repo sobran', () => {
  // 🔴 rojo: el sitio arranca con `copy` y además el permiso del repo, y sigue dependiendo de él.
  const base = H.envBase({ SITE_OPERATIONS_SOURCE: 'copy', SITE_OPERATIONS_COPY: 'acmeops/copia' });
  for (const [sobra, valor] of [['SITE_OPERATIONS_TOKEN', 'tok-x'], ['SITE_OPERATIONS_IDENTITY', 'managed']]) {
    const env = { ...base }; delete env.SITE_OPERATIONS_TOKEN; env[sobra] = valor;
    const v = validarConfiguracion(env);
    assert.strictEqual(v.ok, false, `${sobra} con copy no arranca`);
    assert.ok(v.problemas.some((p) => p.variable === sobra && /sobra/.test(p.motivo)), JSON.stringify(v.problemas));
  }
  const ok = { ...base }; delete ok.SITE_OPERATIONS_TOKEN;
  const v = validarConfiguracion(ok);
  assert.strictEqual(v.ok, true, JSON.stringify(v.problemas));
  assert.deepStrictEqual(v.cfg.operationsCopy, { cuenta: 'acmeops', contenedor: 'copia', credencial: { managed: true } }, 'en Azure: la identidad administrada');
  const conSas = validarConfiguracion({ ...ok, SITE_OPERATIONS_COPY_SAS: 'sv=2021-08-06&sr=c&sp=rl&se=2099-01-01T00:00:00Z&sig=x' });
  assert.strictEqual(conSas.ok, true, JSON.stringify(conSas.problemas));
  assert.deepStrictEqual(conSas.cfg.operationsCopy.credencial, { sas: 'sv=2021-08-06&sr=c&sp=rl&se=2099-01-01T00:00:00Z&sig=x' });
  for (const [k, val] of [['SITE_OPERATIONS_COPY', ''], ['SITE_OPERATIONS_COPY', 'Cuenta Mal/x'], ['SITE_OPERATIONS_SOURCE', 'otra'], ['SITE_OPERATIONS_COPY_SAS', 'sr=c&sp=rwl&se=2099-01-01&sig=x'], ['SITE_OPERATIONS_COPY_SAS', 'sr=b&sp=r&se=2099-01-01&sig=x'], ['SITE_OPERATIONS_COPY_SAS', 'sr=c&sp=r&sig=x'], ['SITE_OPERATIONS_COPY_SAS', 'sr=c&sp=r&se=2099-01-01']]) {
    const r = validarConfiguracion({ ...ok, [k]: val });
    assert.strictEqual(r.ok, false, `${k}=${val} no arranca`);
    assert.ok(r.problemas.some((p) => p.variable === k), JSON.stringify(r.problemas));
  }
  // la SAS sin la copia elegida: sobra también (una credencial que nadie usa no se deja puesta)
  const sasSola = validarConfiguracion(H.envBase({ SITE_OPERATIONS_COPY_SAS: 'sr=c&sp=r&se=2099-01-01&sig=x' }));
  assert.ok(sasSola.problemas.some((p) => p.variable === 'SITE_OPERATIONS_COPY_SAS'), JSON.stringify(sasSola.problemas));
});

test('T22 2.34-Fuente_RepoIgualQueHoy @story-2.34 @ac-16 — sin la variable y con `repo`, lo de hoy', { skip: SIN_BACKEND }, async () => {
  // 🔴 rojo: la copia cambia algo del sitio que no la eligió.
  const hoy = await montar();
  const conRepo = await montar({ envExtra: { SITE_OPERATIONS_SOURCE: 'repo' } });
  try {
    assert.strictEqual(hoy.cfg.operationsSource, 'repo');
    assert.strictEqual(conRepo.cfg.operationsSource, 'repo');
    assert.strictEqual(hoy.cfg.operationsCopy, null);
    await hoy.fuentes.refrescar(); await conRepo.fuentes.refrescar();
    assert.deepStrictEqual(sinGenerado(conRepo.fuentes.modelo()), sinGenerado(hoy.fuentes.modelo()));
    assert.deepStrictEqual(conRepo.fuentes.estado(), hoy.fuentes.estado());
    for (const m of [hoy, conRepo]) {
      assert.ok(fs.existsSync(path.join(m.fuentes.clones().operaciones.dir, '.git')), 'lee de un clon de git, como hoy');
      assert.ok(m.git.pedidos.length > 0, 'clonó por HTTP');
      assert.ok(!fs.existsSync(path.join(m.dataDir, 'operaciones-copia')), 'ninguna carpeta de la copia');
    }
  } finally { await hoy.cerrar(); await conRepo.cerrar(); }
});

test('T23 2.34-Fuente_MismoModeloQueElRepo @story-2.34 @ac-6 @ac-16 — el mismo repo, directo y por la copia', { skip: SIN_BACKEND }, async () => {
  // 🔴 rojo: la copia deja afuera algo que el sitio lee, y una pestaña muestra otra cosa.
  const m = await montar({ archivos: { 'artifacts/tablero-del-arnes.html': '<html><body>tablero</body></html>' } });
  try {
    await m.fuentes.refrescar();
    const directo = m.fuentes.modelo();
    const al = almacenEnMemoria();
    const sub = await COPIA.subir({ repo: m.repo.trabajo, almacen: al, log: () => {} });
    assert.strictEqual(sub.ok, true, sub.motivo);
    const v = validarConfiguracion(envCopia(m));
    assert.ok(v.ok, JSON.stringify(v.problemas));
    const pedidosAntes = m.git.pedidos.length;
    const dataDir = tmp('site-data-copia-');
    const f = crearFuentes({ cfg: v.cfg, dataDir, log: () => {}, ahora: () => T0, urlBuzon: m.buzon.base, almacenCopia: al });
    try {
      await f.refrescar();
      assert.strictEqual(m.git.pedidos.length, pedidosAntes, 'con la copia no se clona nada');
      assert.deepStrictEqual(sinGenerado(f.modelo()), sinGenerado(directo), 'el mismo modelo, campo por campo');
      assert.deepStrictEqual(f.config(), m.fuentes.config());
      assert.deepStrictEqual(f.estado(), m.fuentes.estado());
      const op = f.clones().operaciones;
      assert.ok(op && !fs.existsSync(path.join(op.dir, '.git')), 'una carpeta para leer, sin git');
      assert.ok(!(fs.realpathSync(op.dir) + path.sep).startsWith(fs.realpathSync(dataDir) + path.sep), 'la foto se abre en el disco del contenedor, fuera de SITE_DATA_DIR');
      assert.strictEqual(op.indice.commit, sub.commit);
    } finally { f.detener(); }
  } finally { await m.cerrar(); }
});

// Refresco_BuzonFueraDelCandado
// 🔴 Falla con: bajar el buzón (un minuto en un sitio real) dentro del candado de los clones: un envío de Mantenimiento,
//    que toma el mismo candado, esperaría la bajada entera antes de escribir.
test('T47 Refresco_BuzonFueraDelCandado — mientras se baja el buzón, el candado de los clones está libre', async () => {
  let soltar; let empezo;
  const enBuzon = new Promise((r) => { empezo = r; });
  const nube = { PROVEEDORES_DE_BUZON: ['azure-blob'], bajarBuzon: async () => { empezo(); await new Promise((r) => { soltar = r; }); return { codigo: 0, res: { estado: 'bajado', completo: true, bajados: 0 } }; } };
  const dataDir = tmp('site-t47-');
  const v = validarConfiguracion(H.envBase({ SITE_MAILBOX_SAS: H.sas() }));
  const raiz = tmp('site-t47-repo-');
  try {
    repoConArchivos(raiz, 'ops.git', H.archivosDeOperaciones({ config: { version: 1, owners: { default: 'lead@acme.example' }, site: { maintainers: ['lead@acme.example'], mailbox: { provider: 'azure-blob', account: 'acmeruns', container: 'runs' } } } }), path.join(raiz, 'trabajo'));
    const f = crearFuentes({ cfg: { ...v.cfg, operationsRepo: path.join(raiz, 'ops.git') }, dataDir, log: () => {}, nubes: [nube] });
    const refresco = f.refrescar();
    await enBuzon;
    const tope = new Promise((r) => setTimeout(() => r('esperó'), 3000));
    assert.strictEqual(await Promise.race([f.exclusivo(async () => 'libre'), tope]), 'libre', 'el candado no espera la bajada del buzón');
    soltar();
    await refresco;
    assert.strictEqual(f.estado().cargado, true);
    // el buzón de mentira no baja nada: lo que importa es que el refresco terminó y guardó lo que leyó
    assert.ok(f.modelo().corridas && f.modelo().corridas.codigo !== 'cargando', JSON.stringify(f.modelo().corridas));
  } finally { fs.rmSync(dataDir, { recursive: true, force: true }); fs.rmSync(raiz, { recursive: true, force: true }); }
});

test('Fuentes_DiasDeEdadEnEstado_ValidadosComoElTablero — params.edad_en_estado_dias llega al modelo, o null', () => {
  const raiz = tmp('site-edad-');
  const clon = path.join(raiz, 'operaciones');
  const escribir = (rel, c) => { fs.mkdirSync(path.dirname(path.join(clon, rel)), { recursive: true }); fs.writeFileSync(path.join(clon, rel), typeof c === 'string' ? c : JSON.stringify(c)); };
  try {
    for (const [rel, c] of Object.entries(H.archivosDeOperaciones())) escribir(rel, c);
    const conParams = (params) => {
      escribir('scripts/nightly/dashboard/sources.json', { sources: [], thresholds: {}, ...(params === undefined ? {} : { params }) });
      return sources.construirDesdeClon(clon, { ahora: T0, log: () => {} }).stateAgeDays;
    };
    assert.deepStrictEqual(conParams({ edad_en_estado_dias: [10, 20], _note: 'texto que no viaja' }), [10, 20]);
    for (const malo of [undefined, {}, { edad_en_estado_dias: [20, 10] }, { edad_en_estado_dias: [0, 10] }, { edad_en_estado_dias: [10] }, { edad_en_estado_dias: ['10', '20'] }, { edad_en_estado_dias: [10, 20, 30] }]) {
      assert.strictEqual(conParams(malo), null, JSON.stringify(malo));
    }
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});

test('UltimaFoto_PatronConCaracteresDeExpresion_SeLeeTalCual', () => {
  // el patrón sólo tiene un comodín, `*`: un `+` o un paréntesis del nombre no cambian lo que encuentra
  const dir = tmp('ultima-foto-');
  fs.writeFileSync(path.join(dir, 'a+b-2026-10-28.json'), '{"ok":1}');
  fs.writeFileSync(path.join(dir, 'aab-2026-10-29.json'), '{"ok":2}');
  const r = sources.ultimaFoto(dir, 'a+b-*.json');
  assert.deepStrictEqual(r.doc, { ok: 1 });
});

// ── La memoria del espejo: el disco montado se abre sólo cuando el espejo cambió, o en la verificación ──────────────
/**
 * Fuentes sin red sobre un disco del sitio (`dataDir`): la bajada (`res` de cada pasada, en orden), el resumen, la
 * lectura del espejo y las fichas son de mentira y cuentan sus llamadas. La bajada guarda las opciones que recibió; una
 * pasada `'falla'` se cae a mitad, sin contar lo que escribió.
 */
function fuentesConMemoria({ raiz, dataDir, pasadas, ahora, version = 'v1', esperaArmadoMs, conTurno = false }) {
  const cuenta = { bajadas: [], resumir: 0, leerEspejo: 0, fichas: 0, alBajar: null };
  let i = 0;
  // con `conTurno`, la bajada toma el turno de los hilos pesados como la de verdad (summaries.js → bajarEnWorker)
  const turno = conTurno ? require(path.join(H.SITE, 'summaries.js')).enTurno : (fn) => fn();
  const nube = { PROVEEDORES_DE_BUZON: ['azure-blob'], bajarBuzon: (o) => turno(async () => { cuenta.bajadas.push(o); if (cuenta.alBajar) cuenta.alBajar(); const p = pasadas[Math.min(i, pasadas.length - 1)]; i += 1; if (p === 'falla') throw new Error('el hilo se quedó sin memoria'); return { codigo: 0, res: { estado: 'bajado', completo: true, sin_tiempo: 0, ...p } }; }) };
  const v = validarConfiguracion(H.envBase({ SITE_MAILBOX_SAS: H.sas() }));
  const f = crearFuentes({
    cfg: { ...v.cfg, operationsRepo: path.join(raiz, 'ops.git'), dataDir }, dataDir, log: () => {}, nubes: [nube], ahora, version,
    ...(Number.isFinite(esperaArmadoMs) ? { esperaArmadoMs } : {}),
    resumir: async () => { cuenta.resumir += 1; return { resumidas: 0, fallidas: 0 }; },
    leerEspejo: async () => { cuenta.leerEspejo += 1; return { corridas: { estado: 'medido', codigo: null, fecha: null, lista: [{ maquina: 'maq-a', carpeta: 'maq-a', inicio: '2026-10-15T10:00:00Z', producto: 'p' }] }, informados: { maquinas: {}, uniones: { schema: 1, carpetas: {}, regeneradas: {} } } }; },
    calcularFichasEn: async () => { cuenta.fichas += 1; return { lista: [], ocultas: 0 }; },
  });
  return { f, cuenta };
}
const repoConHilos = (raiz) => repoConArchivos(raiz, 'ops.git', H.archivosDeOperaciones({ config: { version: 1, owners: { default: 'lead@acme.example' }, site: { maintainers: ['lead@acme.example'], mailbox: { provider: 'azure-blob', account: 'acmeruns', container: 'runs', threads: true } } } }), path.join(raiz, 'trabajo'));

// rojo si: un refresco sin nada nuevo en el buzón vuelve a resumir, a leer el espejo o a calcular las fichas; uno que
// trae algo no las rehace; o la bajada confía en su índice en la primera pasada.
test('Memoria_SinCambiosNoReleeElEspejo_YConCambiosSi — el espejo se abre sólo cuando cambió', async () => {
  const raiz = tmp('site-mem-repo-');
  const dataDir = tmp('site-mem-');
  try {
    repoConHilos(raiz);
    const { f, cuenta } = fuentesConMemoria({ raiz, dataDir, pasadas: [{ bajados: 3 }, { bajados: 0 }, { bajados: 0, podados: 1 }], ahora: () => T0 });
    await f.refrescar();
    assert.deepStrictEqual([cuenta.resumir, cuenta.leerEspejo, cuenta.fichas], [1, 1, 1], 'la primera pasada lee todo');
    assert.strictEqual(cuenta.bajadas[0].confiarIndice, false, 'la primera pasada verifica el disco entero');
    const g1 = f.espejoGeneracion();
    await f.refrescar();
    assert.deepStrictEqual([cuenta.resumir, cuenta.leerEspejo, cuenta.fichas], [1, 1, 1], 'nada nuevo: nada se relee');
    assert.strictEqual(cuenta.bajadas[1].confiarIndice, true, 'entre verificaciones, la bajada confía en su índice');
    assert.strictEqual(f.espejoGeneracion(), g1, 'misma generación');
    assert.strictEqual(f.modelo().corridas.estado, 'medido', 'las corridas siguen medidas con lo recordado');
    assert.strictEqual(f.modelo().corridas.lista.length, 1);
    await f.refrescar();
    assert.ok(f.espejoGeneracion() > g1, 'lo podado cambia el espejo: otra generación');
    assert.deepStrictEqual([cuenta.resumir, cuenta.leerEspejo, cuenta.fichas], [2, 2, 2], 'con un cambio, se relee');
  } finally { fs.rmSync(dataDir, { recursive: true, force: true }); fs.rmSync(raiz, { recursive: true, force: true }); }
});

// rojo si: al despertar (otras fuentes sobre el mismo disco) se relee un espejo que no cambió; con otra versión del
// sitio se usa lo recordado por la vieja; o pasadas las seis horas no se vuelve a mirar el disco entero.
test('Memoria_DespertarOtraVersionYVerificacion — lo recordado sobrevive al despertar, no a otra versión ni a las seis horas', async () => {
  const raiz = tmp('site-mem2-repo-');
  const dataDir = tmp('site-mem2-');
  try {
    repoConHilos(raiz);
    const a = fuentesConMemoria({ raiz, dataDir, pasadas: [{ bajados: 2 }], ahora: () => T0 });
    await a.f.refrescar();
    const g = a.f.espejoGeneracion();
    // despertar una hora después, la misma versión, nada nuevo en el buzón
    const b = fuentesConMemoria({ raiz, dataDir, pasadas: [{ bajados: 0 }], ahora: () => T0 + HORA });
    assert.strictEqual(b.f.espejoGeneracion(), g, 'la generación se recuerda');
    await b.f.refrescar();
    assert.deepStrictEqual([b.cuenta.resumir, b.cuenta.leerEspejo], [0, 0], 'al despertar no se relee');
    assert.strictEqual(b.cuenta.bajadas[0].confiarIndice, true);
    assert.strictEqual(b.f.modelo().corridas.estado, 'medido');
    // seis horas después de la verificación: la bajada mira el disco entero y lo leído se relee
    const c = fuentesConMemoria({ raiz, dataDir, pasadas: [{ bajados: 0 }], ahora: () => T0 + 6 * HORA });
    await c.f.refrescar();
    assert.strictEqual(c.cuenta.bajadas[0].confiarIndice, false, 'a las seis horas se verifica');
    assert.deepStrictEqual([c.cuenta.resumir, c.cuenta.leerEspejo], [1, 1], 'la verificación relee');
    // otra versión del sitio: todo se relee, con una generación nueva
    const d = fuentesConMemoria({ raiz, dataDir, pasadas: [{ bajados: 0 }], ahora: () => T0 + 7 * HORA, version: 'v2' });
    assert.notStrictEqual(d.f.espejoGeneracion(), g, 'otra versión: otra generación');
    await d.f.refrescar();
    assert.deepStrictEqual([d.cuenta.resumir, d.cuenta.leerEspejo, d.cuenta.fichas], [1, 1, 1], 'otra versión relee todo');
    assert.strictEqual(d.cuenta.bajadas[0].confiarIndice, false);
  } finally { fs.rmSync(dataDir, { recursive: true, force: true }); fs.rmSync(raiz, { recursive: true, force: true }); }
});

// rojo si: una bajada que se cae a mitad (pudo escribir y podar sin contarlo) deja la misma generación, o la pasada
// siguiente confía en el índice en vez de mirar el disco entero.
test('Memoria_BajadaQueSeCae_CambiaElEspejoYLaSiguienteVerifica', async () => {
  const raiz = tmp('site-mem3-repo-');
  const dataDir = tmp('site-mem3-');
  try {
    repoConHilos(raiz);
    const { f, cuenta } = fuentesConMemoria({ raiz, dataDir, pasadas: [{ bajados: 1 }, 'falla', { bajados: 0 }], ahora: () => T0 });
    await f.refrescar();
    const g = f.espejoGeneracion();
    await f.refrescar();
    assert.ok(f.espejoGeneracion() > g, 'la bajada caída da el espejo por cambiado');
    await f.refrescar();
    assert.strictEqual(cuenta.bajadas[2].confiarIndice, false, 'la siguiente verifica el disco entero');
  } finally { fs.rmSync(dataDir, { recursive: true, force: true }); fs.rmSync(raiz, { recursive: true, force: true }); }
});

// ── El sitio instalado por etiqueta: el aviso a quien administra ──────────────────────────────────────────────────

/** Un clon de operaciones con los resultados de la actualización de la noche dados (`{ ruta: resultado }`). */
function clonConActualizacion(resultados) {
  const raiz = tmp('site-etiqueta-');
  const clon = path.join(raiz, 'operaciones');
  const escribir = (rel, c) => { fs.mkdirSync(path.dirname(path.join(clon, rel)), { recursive: true }); fs.writeFileSync(path.join(clon, rel), typeof c === 'string' ? c : JSON.stringify(c)); };
  for (const [rel, c] of Object.entries(H.archivosDeOperaciones())) escribir(rel, c);
  for (const [rel, c] of Object.entries(resultados)) escribir(`.dashboard/site-update/${rel}`, c);
  return { raiz, clon };
}
const resultado = (plataforma, dia, resultado, motivo = null) => ({ version: 1, plataforma, resultado, desde: null, hacia: '2026.10.15.1', hora: `${dia}T04:00:00Z`, motivo });
const ETIQUETA = 'instalado por etiqueta: fijalo por huella (con la imagen @sha256:…)';

async function inicioDe(modelo, email) {
  const emisor = await arrancarEmisor();
  let h = null;
  try {
    const config = { version: 1, owners: { default: 'lead@acme.example' }, site: { access: [{ role: 'maintainer', emails: ['lead@acme.example'] }, { role: 'dev', emails: ['dev.a@acme.example'] }] } };
    h = await H.arrancarSitio({ env: H.envBase({ SITE_OIDC_ISSUER: emisor.issuer }), fuentes: H.fuentesFijas({ config, modelo }) });
    const s = (await H.ingresar(h, emisor, { sub: `s-${email}`, email, email_verified: true })).sesion;
    return (await h.pedir('/', { cookie: s })).texto;
  } finally { if (h) await h.cerrar(); await emisor.cerrar(); }
}

test('T27 Site_InstaladoPorEtiqueta_Avisa @story-8.234 @ac-27 — el sitio: el último resultado de Azure dice «instalado por etiqueta» y el Inicio de quien administra lo avisa, no el de una persona', async () => {
  const { raiz, clon } = clonConActualizacion({ 'site-update-2026-10-14.json': resultado('azure', '2026-10-14', 'al_dia'), 'site-update-2026-10-15.json': resultado('azure', '2026-10-15', 'no_pudo', ETIQUETA) });
  try {
    const m = sources.construirDesdeClon(clon, { ahora: T0, log: () => {} });
    assert.deepStrictEqual(m.instalacion, { porEtiqueta: true, dia: '2026-10-15' });
    const lead = await inicioDe(m, 'lead@acme.example');
    assert.match(lead, /instalado por etiqueta/i);
    assert.match(lead, /huella/);
    const dev = await inicioDe(m, 'dev.a@acme.example');
    assert.doesNotMatch(dev, /instalado por etiqueta/i, 'una persona no ve el aviso');
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});

test('T28 Site_FijadoPorHuella_NoAvisa @story-8.234 @ac-28 — el sitio: por huella, otro motivo, el del demo o uno de Render más nuevo no avisan', async () => {
  const casos = [
    { 'site-update-2026-10-15.json': resultado('azure', '2026-10-15', 'al_dia') },
    { 'site-update-2026-10-15.json': resultado('azure', '2026-10-15', 'no_pudo', 'no se pudo leer stable (sin red)') },
    { 'demo/site-update-2026-10-15.json': resultado('azure', '2026-10-15', 'no_pudo', ETIQUETA), 'site-update-2026-10-14.json': resultado('azure', '2026-10-14', 'al_dia') },
    { 'site-update-2026-10-14.json': resultado('azure', '2026-10-14', 'al_dia'), 'site-update-2026-10-15.json': resultado('render', '2026-10-15', 'no_pudo', 'falta el hook de Render') },
    { 'site-update-2026-10-15.json': '{ roto' },
    {},
  ];
  for (const c of casos) {
    const { raiz, clon } = clonConActualizacion(c);
    try {
      const m = sources.construirDesdeClon(clon, { ahora: T0, log: () => {} });
      assert.ok(!m.instalacion || m.instalacion.porEtiqueta === false, JSON.stringify(Object.keys(c)));
    } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
  }
  assert.doesNotMatch(await inicioDe({ instalacion: { porEtiqueta: false, dia: '2026-10-15' } }, 'lead@acme.example'), /instalado por etiqueta/i);
});

test('Regresion_ResultadosIlegibles_SeRegistran @story-8.234 @ac-27 — la carpeta de la actualización que no se puede leer se dice en el registro; la que no existe, no', (t) => {
  if (process.getuid && process.getuid() === 0) { t.diagnostic('NO MEDIDO: corriendo como root, una carpeta sin permisos se lee igual'); return; }
  if (process.platform === 'win32') { t.diagnostic('NO MEDIDO: en Windows chmod no saca la lectura'); return; }
  const { raiz, clon } = clonConActualizacion({ 'site-update-2026-10-15.json': resultado('azure', '2026-10-15', 'no_pudo', ETIQUETA) });
  const dir = path.join(clon, '.dashboard', 'site-update');
  try {
    fs.chmodSync(dir, 0o000);
    const registro = [];
    const m = sources.construirDesdeClon(clon, { ahora: T0, log: (l) => registro.push(l) });
    assert.strictEqual(m.instalacion, null);
    assert.ok(registro.some((l) => /actualización del sitio/.test(l) && /no se pudo leer/.test(l)), registro.join(' | '));
    fs.chmodSync(dir, 0o755);
    fs.rmSync(dir, { recursive: true, force: true });
    const sinCarpeta = [];
    sources.construirDesdeClon(clon, { ahora: T0, log: (l) => sinCarpeta.push(l) });
    assert.ok(!sinCarpeta.some((l) => /actualización del sitio/.test(l)), 'sin la carpeta no hay nada que decir');
  } finally { try { fs.chmodSync(dir, 0o755); } catch { /* ya no está */ } fs.rmSync(raiz, { recursive: true, force: true }); }
});

// ── El sitio de una máquina propia: el resultado de su actualización, en la carpeta del sitio ─────────────────────────

/** La carpeta de datos del sitio (`SITE_DATA_DIR`) con los resultados dados en `site-update/` (`{ ruta: resultado }`). */
function dataDirConActualizacion(raiz, resultados) {
  const dataDir = path.join(raiz, 'datos');
  for (const [rel, c] of Object.entries(resultados)) {
    const ruta = path.join(dataDir, 'site-update', rel);
    fs.mkdirSync(path.dirname(ruta), { recursive: true });
    fs.writeFileSync(ruta, typeof c === 'string' ? c : JSON.stringify(c));
  }
  return dataDir;
}

test('T3 Sources_Instalacion_LeeLaCarpetaDelSitio @story-8.328 @ac-2 — el resultado de la máquina propia, en la carpeta del sitio, da la misma banda que el de Azure', async () => {
  const { raiz, clon } = clonConActualizacion({});
  try {
    const dataDir = dataDirConActualizacion(raiz, { 'site-update-2026-10-15.json': resultado('local', '2026-10-15', 'no_pudo', ETIQUETA) });
    const m = sources.construirDesdeClon(clon, { ahora: T0, dataDir, log: () => {} });
    assert.deepStrictEqual(m.instalacion, { porEtiqueta: true, dia: '2026-10-15' });
    assert.match(await inicioDe(m, 'lead@acme.example'), /instalado por etiqueta/i);
    assert.strictEqual(sources.construirDesdeClon(clon, { ahora: T0, log: () => {} }).instalacion, null, 'sin la carpeta del sitio, lo de hoy');
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});

test('T4 Sources_Instalacion_LasDosCarpetas_ElUltimoPorPlataforma @story-8.328 @ac-3 — entre las dos carpetas gana el resultado más nuevo de cada plataforma; demo/ no cuenta', () => {
  const casos = [
    // la misma plataforma en las dos: el más nuevo manda, esté donde esté
    { ops: { 'site-update-2026-10-14.json': resultado('local', '2026-10-14', 'no_pudo', ETIQUETA) }, sitio: { 'site-update-2026-10-15.json': resultado('local', '2026-10-15', 'al_dia') }, espera: { porEtiqueta: false, dia: '2026-10-15' } },
    { ops: { 'site-update-2026-10-15.json': resultado('local', '2026-10-15', 'no_pudo', ETIQUETA) }, sitio: { 'site-update-2026-10-14.json': resultado('local', '2026-10-14', 'al_dia') }, espera: { porEtiqueta: true, dia: '2026-10-15' } },
    // plataformas distintas: el más nuevo de una no tapa el de la otra
    { ops: { 'site-update-2026-10-15.json': resultado('azure', '2026-10-15', 'al_dia') }, sitio: { 'site-update-2026-10-14.json': resultado('local', '2026-10-14', 'no_pudo', ETIQUETA) }, espera: { porEtiqueta: true, dia: '2026-10-14' } },
    // el del demo, en la carpeta del sitio, tampoco se lee
    { ops: {}, sitio: { 'demo/site-update-2026-10-15.json': resultado('local', '2026-10-15', 'no_pudo', ETIQUETA), 'site-update-2026-10-14.json': resultado('local', '2026-10-14', 'al_dia') }, espera: { porEtiqueta: false, dia: '2026-10-14' } },
  ];
  for (const c of casos) {
    const { raiz, clon } = clonConActualizacion(c.ops);
    try {
      const dataDir = dataDirConActualizacion(raiz, c.sitio);
      assert.deepStrictEqual(sources.construirDesdeClon(clon, { ahora: T0, dataDir, log: () => {} }).instalacion, c.espera, JSON.stringify(c));
    } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
  }
});

test('T5 Sources_Instalacion_CarpetaIlegible_SigueConOperaciones @story-8.328 @ac-4 — la carpeta del sitio que no se puede leer se dice y se sigue con la de operaciones; un enlace que sale de ella no se lee', (t) => {
  if (process.getuid && process.getuid() === 0) { t.diagnostic('NO MEDIDO: corriendo como root, una carpeta sin permisos se lee igual'); return; }
  if (process.platform === 'win32') { t.diagnostic('NO MEDIDO: en Windows chmod no saca la lectura'); return; }
  const { raiz, clon } = clonConActualizacion({ 'site-update-2026-10-14.json': resultado('azure', '2026-10-14', 'no_pudo', ETIQUETA) });
  const dataDir = dataDirConActualizacion(raiz, { 'site-update-2026-10-15.json': resultado('azure', '2026-10-15', 'al_dia') });
  const dir = path.join(dataDir, 'site-update');
  try {
    fs.chmodSync(dir, 0o000);
    const registro = [];
    const m = sources.construirDesdeClon(clon, { ahora: T0, dataDir, log: (l) => registro.push(l) });
    assert.deepStrictEqual(m.instalacion, { porEtiqueta: true, dia: '2026-10-14' }, 'lo de operaciones');
    assert.ok(registro.some((l) => /carpeta del sitio/.test(l) && /no se pudo leer/.test(l)), registro.join(' | '));
    fs.chmodSync(dir, 0o755);
    // un resultado que es un enlace a un archivo de fuera de la carpeta del sitio no cuenta
    const afuera = path.join(raiz, 'afuera.json');
    fs.writeFileSync(afuera, JSON.stringify(resultado('azure', '2026-10-16', 'al_dia')));
    fs.symlinkSync(afuera, path.join(dir, 'site-update-2026-10-16.json'));
    fs.rmSync(path.join(dir, 'site-update-2026-10-15.json'));
    assert.deepStrictEqual(sources.construirDesdeClon(clon, { ahora: T0, dataDir, log: () => {} }).instalacion, { porEtiqueta: true, dia: '2026-10-14' });
  } finally { try { fs.chmodSync(dir, 0o755); } catch { /* ya no está */ } fs.rmSync(raiz, { recursive: true, force: true }); }
});

// «esperando la huella» dice a qué hora vuelve a mirar el buzón (T52 de site-config.test.js mira el texto); acá, el número
// con las fuentes de verdad: antes de leer no hay hora, y al arrancar es el reloj del sitio más `site.refresh_minutes`
test('ProximaLectura_ConLasFuentesReales_EsElRelojMasLosMinutos @story-8.171 @ac-29', { skip: SIN_BACKEND }, async () => {
  const config = { version: 1, owners: { default: 'lead@acme.example' }, site: { maintainers: ['lead@acme.example'], refresh_minutes: 20, mailbox: { provider: 'azure-blob', account: 'acmeruns', container: 'runs' } } };
  const m = await montar({ config });
  try {
    assert.strictEqual(m.fuentes.proximaLectura(), null, 'antes de la primera lectura no hay hora');
    m.fuentes.arrancar();
    const desde = Date.now();
    while (m.fuentes.proximaLectura() === null && Date.now() - desde < 20000) await new Promise((r) => setTimeout(r, 50));
    assert.strictEqual(m.fuentes.estado().cargado, true);
    assert.strictEqual(m.fuentes.proximaLectura(), T0 + 20 * 60000);
  } finally { await m.cerrar(); }
});

// ── La huella de una oficina, a pedido: sólo las huellas, sin esperar la pasada entera del buzón ──────────────────────
/** Una huella de oficina válida, como la sube una máquina: el nombre, el campo y la clave coinciden. */
function huellaDeOficina() {
  const SL = require(path.join(H.SITE, '..', 'tools', 'office', 'site-link.js'));
  const dir = tmp('clave-');
  const k = SL.ensureKey(dir);
  fs.rmSync(dir, { recursive: true, force: true });
  return { k, nombre: `maquina-a/office-keys/${k.fingerprint}.json`, cuerpo: JSON.stringify({ fingerprint: k.fingerprint, publicKey: k.publicKey }) };
}
const listados = (m) => m.buzon.pedidos.filter((p) => /comp=list/.test(p.query)).length;

// 🔴 Falla con: la huella que subió una oficina después del último refresco espera al refresco siguiente (15 minutos),
//    o la lectura a pedido se repite sin tope.
test('T9 Sources_HuellaAPedido_ConUnaEsperando_LaLeeEnLaRevision @story-8.328 @ac-8', { skip: SIN_BACKEND }, async () => {
  const m = await montar();
  try {
    await m.fuentes.refrescar();
    const h = huellaDeOficina();
    m.buzon.st.blobs[h.nombre] = h.cuerpo;
    assert.ok(!(m.fuentes.huellas().carpetas['maquina-a']), 'antes de leer no está');
    const r = await m.fuentes.leerHuellasAPedido();
    assert.strictEqual(r.leido, true, JSON.stringify(r));
    assert.deepStrictEqual(m.fuentes.huellas().carpetas['maquina-a'].huellas, [h.k.fingerprint]);
    const antes = listados(m);
    const otra = await m.fuentes.leerHuellasAPedido();
    assert.deepStrictEqual([otra.leido, otra.motivo], [false, 'tope'], 'una por minuto');
    assert.strictEqual(listados(m), antes, 'la segunda no pregunta al buzón');
  } finally { await m.cerrar(); }
});

// 🔴 Falla con: una bajada a pedido que falla deja `huellas` a medias (soltaría una clave cuya huella sigue ahí) o calla.
test('T11 Sources_HuellaAPedido_BajadaFalla_NoCambiaNada @story-8.328 @ac-10', { skip: SIN_BACKEND }, async () => {
  const m = await montar();
  try {
    await m.fuentes.refrescar();
    const previas = JSON.stringify(m.fuentes.huellas());
    const h = huellaDeOficina();
    m.buzon.st.blobs[h.nombre] = h.cuerpo;
    m.buzon.st.fallar.add(h.nombre);
    const r = await m.fuentes.leerHuellasAPedido();
    assert.strictEqual(r.leido, false);
    assert.strictEqual(JSON.stringify(m.fuentes.huellas()), previas, 'las huellas no cambian');
    assert.ok(m.registro.some((l) => /huellas a pedido/.test(l)), m.registro.join(' | '));
  } finally { await m.cerrar(); }
});

// 🔴 Falla con: con la lectura a pedido, la huella igual espera el refresco de `site.refresh_minutes`; o el refresco
//    cambia de período.
test('T14 Sources_HuellaAPedido_TiempoConRelojSimulado @story-8.328 @ac-11', { skip: SIN_BACKEND }, async () => {
  const reloj = { t: T0 };
  const m = await montar({ ahora: () => reloj.t });
  try {
    await m.fuentes.refrescar();
    assert.strictEqual(m.fuentes.proximoRefrescoMs(), 15 * 60000, 'el refresco sigue cada 15 minutos');
    // la oficina sube su huella justo después del refresco: la próxima revisión (≤ 60 s) la lee
    const h = huellaDeOficina();
    m.buzon.st.blobs[h.nombre] = h.cuerpo;
    reloj.t += 60000;
    const r = await m.fuentes.leerHuellasAPedido();
    assert.strictEqual(r.leido, true, JSON.stringify(r));
    assert.ok(m.fuentes.huellas().carpetas['maquina-a'].huellas.includes(h.k.fingerprint), 'leída en ≤ 60 s, no a los 15 minutos');
  } finally { await m.cerrar(); }
});

test('T48d Buzon_MientrasSePoneAlDia_NoReleeElEspejoEnCadaPasada', async () => {
  // A48 · 🔴 rojo: con la bajada poniéndose al día (pasadas cada pocos segundos que avanzan), el sitio releía el espejo
  //    entero en cada una: decenas de miles de aperturas del disco montado, que Azure Files cobra como escrituras. Ahora
  //    la vista parcial se relee como mucho cada 5 minutos, y una pasada entera la relee siempre
  let completo = false;
  const nube = { PROVEEDORES_DE_BUZON: ['azure-blob'], bajarBuzon: async () => ({ codigo: 0, res: completo
    ? { estado: 'bajado', completo: true, sin_tiempo: 0, bajados: 1, registros_enteros: true, volcados_enteros: true }
    : { estado: 'bajado', completo: false, sin_tiempo: 40, bajados: 5, registros_enteros: true, volcados_enteros: true } }) };
  let lecturas = 0;
  const leerEspejo = async () => { lecturas += 1; return { corridas: { estado: 'medido', corridas: [] }, informados: { maquinas: {}, uniones: { schema: 1, carpetas: {}, regeneradas: {} } } }; };
  let ahora = T0;
  const dataDir = tmp('site-a48-');
  const v = validarConfiguracion(H.envBase({ SITE_MAILBOX_SAS: H.sas() }));
  const raiz = tmp('site-a48-repo-');
  try {
    repoConArchivos(raiz, 'ops.git', H.archivosDeOperaciones({ config: { version: 1, owners: { default: 'lead@acme.example' }, site: { maintainers: ['lead@acme.example'], mailbox: { provider: 'azure-blob', account: 'acmeruns', container: 'runs' } } } }), path.join(raiz, 'trabajo'));
    const f = crearFuentes({ cfg: { ...v.cfg, operationsRepo: path.join(raiz, 'ops.git') }, dataDir, log: () => {}, nubes: [nube], leerEspejo, ahora: () => ahora });
    await f.refrescar();
    assert.strictEqual(lecturas, 1, 'la primera pasada parcial lee el espejo');
    for (let i = 0; i < 5; i += 1) { ahora += 10000; await f.refrescar(); }
    assert.strictEqual(lecturas, 1, 'las pasadas que siguen enseguida no lo releen');
    ahora += 6 * 60000;
    await f.refrescar();
    assert.strictEqual(lecturas, 2, 'pasados 5 minutos, la parcial se relee');
    completo = true;
    ahora += 10000;
    await f.refrescar();
    assert.strictEqual(lecturas, 3, 'la entera se relee siempre');
    assert.strictEqual(f.modelo().corridas.estado, 'medido');
  } finally { fs.rmSync(dataDir, { recursive: true, force: true }); fs.rmSync(raiz, { recursive: true, force: true }); }
});

// A270 — la lectura de las corridas guarda su momento, y una pasada que no lee el buzón sirve la anterior con el suyo.
// 🔴 Falla con: las corridas sin `leido`, y la ficha de máquinas de Inicio diciendo «leído <ahora>» (el momento del
// último armado del modelo) sobre una lectura del buzón de hace horas.
test('A270 Corridas_GuardanCuandoSeLeyo_YLaPasadaFallidaNoLoCambia — el momento de la lectura buena, no el del armado', async () => {
  const raiz = tmp('site-a270-repo-');
  const dataDir = tmp('site-a270-');
  try {
    repoConHilos(raiz);
    let t = T0;
    const { f } = fuentesConMemoria({ raiz, dataDir, pasadas: [{ bajados: 3 }, 'falla'], ahora: () => t });
    await f.refrescar();
    assert.strictEqual(f.modelo().corridas.estado, 'medido');
    assert.strictEqual(f.modelo().corridas.leido, T0, 'la lectura buena guarda su momento');
    t = T0 + 30 * HORA;
    await f.refrescar();
    const m = f.modelo();
    assert.strictEqual(m.corridas.estado, 'medido', 'la pasada que falló sirve la lectura anterior');
    assert.strictEqual(m.corridas.leido, T0, 'con el momento de esa lectura, no el de ahora');
    assert.ok(m.generado > T0, 'el modelo sí se armó de nuevo');
  } finally { fs.rmSync(dataDir, { recursive: true, force: true }); fs.rmSync(raiz, { recursive: true, force: true }); }
});

// La pasada salteada: con el armado de Ejecuciones en curso, la bajada no corre y se sirve la lectura anterior.
// 🔴 Falla con: esa lectura con el momento de ahora (o sin el suyo), y la ficha de máquinas diciendo «leído <ahora>».
test('Corridas_PasadaSalteadaPorElArmado_ConservaCuandoSeLeyo — la lectura anterior, con su momento', async () => {
  const raiz = tmp('site-a270b-repo-');
  const dataDir = tmp('site-a270b-');
  try {
    repoConHilos(raiz);
    let t = T0;
    let arma = false;
    const { f, cuenta } = fuentesConMemoria({ raiz, dataDir, pasadas: [{ bajados: 3 }], ahora: () => t, esperaArmadoMs: 30 });
    f.alArmar(() => arma);
    await f.refrescar();
    assert.strictEqual(f.modelo().corridas.leido, T0, 'la lectura buena guarda su momento');
    arma = true;
    t = T0 + 30 * HORA;
    await f.refrescar();
    assert.strictEqual(cuenta.bajadas.length, 1, 'con el armado en curso, la pasada no baja');
    const m = f.modelo();
    assert.strictEqual(m.corridas.estado, 'medido', 'se sirve la lectura anterior');
    assert.strictEqual(m.corridas.leido, T0, 'con el momento de esa lectura, no el de ahora');
    assert.ok(m.generado > T0, 'el modelo sí se armó de nuevo');
  } finally { fs.rmSync(dataDir, { recursive: true, force: true }); fs.rmSync(raiz, { recursive: true, force: true }); }
});

// T-2173: la bajada y el armado de Ejecuciones toman el mismo turno de hilos pesados (summaries.js). La bajada espera al
// armado sin tenerlo, y el armado que llega con la bajada en curso espera detrás de ella.
// 🔴 Falla con: la bajada que toma el turno antes de esperar al armado (se traban hasta el tope de la espera y no baja),
//    o la bajada en curso que espera a un armado pedido detrás de ella.
test('Turno_BajadaYArmado_NoSeTraban @ficha-T-2173', async () => {
  const raiz = tmp('site-turno-repo-');
  const dataDir = tmp('site-turno-');
  const { enTurno } = require(path.join(H.SITE, 'summaries.js'));
  try {
    repoConHilos(raiz);
    const { f, cuenta } = fuentesConMemoria({ raiz, dataDir, pasadas: [{ bajados: 1 }], ahora: () => T0, esperaArmadoMs: 20000, conTurno: true });
    let arma = false;
    f.alArmar(() => arma);
    // 1) el armado tiene el turno: la bajada lo espera y baja cuando termina, mucho antes del tope de la espera
    const orden = [];
    let soltar;
    arma = true;
    const armado = enTurno(() => new Promise((r) => { soltar = r; })).then(() => { orden.push('armado'); arma = false; });
    const t0 = Date.now();
    const pasada = f.refrescar().then(() => orden.push('bajada'));
    await new Promise((r) => setTimeout(r, 300));
    assert.strictEqual(cuenta.bajadas.length, 0, 'con el armado en curso, la bajada espera');
    soltar();
    await Promise.all([armado, pasada]);
    assert.deepStrictEqual(orden, ['armado', 'bajada']);
    assert.strictEqual(cuenta.bajadas.length, 1, 'terminado el armado, baja');
    assert.ok(Date.now() - t0 < 15000, `no esperó el tope (${Date.now() - t0} ms)`);
    // 2) la bajada tiene el turno y llega un armado: la bajada termina y el armado corre después
    const orden2 = [];
    cuenta.alBajar = () => { orden2.push('bajada'); arma = true; enTurno(async () => { orden2.push('armado'); arma = false; }); };
    await f.refrescar();
    await enTurno(async () => {});
    assert.deepStrictEqual(orden2, ['bajada', 'armado']);
    assert.strictEqual(cuenta.bajadas.length, 2, 'la segunda pasada bajó');
  } finally { fs.rmSync(dataDir, { recursive: true, force: true }); fs.rmSync(raiz, { recursive: true, force: true }); }
});

// ── A299:la huella de una oficina nueva no espera a que el sitio se ponga al día con el buzón ───────────────────────
// Una máquina que pide el alta sube su huella al buzón, y el botón Aprobar aparece cuando el sitio la lee. La lectura de
// cada minuto (T9 a T14) no corre mientras hay una bajada entera en curso, porque las dos escriben el mismo espejo. Con el
// sitio poniéndose al día (después de un reinicio, o con mucho por bajar), hay una bajada en curso casi siempre: la huella
// iba en la última fase, detrás de todas las corridas, y la pasada a medias no relee las huellas. Esperaba a que el buzón
// terminara de bajar entero. Ahora las huellas bajan primero, y una pasada que las bajó enteras las relee al terminar.
const B = require(path.join(H.SITE, '..', 'metrics', 'download-runs.js'));
const SL = require(path.join(H.SITE, '..', 'tools', 'office', 'site-link.js'));
const crypto = require('crypto');
const A299_MAQ_VIEJA = 'maq-a-0a1b2c3d';
const A299_MAQ_NUEVA = 'maq-z-0a1b2c3d';

function a299Carpeta(t, p = 'huella-espera-') {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), p));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

/** Una huella de oficina como la sube una máquina: el nombre, el campo y la clave coinciden. */
function a299Huella(t) {
  const k = SL.ensureKey(a299Carpeta(t, 'clave-'));
  return { fingerprint: k.fingerprint, cuerpo: Buffer.from(JSON.stringify({ fingerprint: k.fingerprint, publicKey: k.publicKey })) };
}

/** Un almacén falso cuyas lecturas tardan `demoraMs`; `fallan` contesta 500. Anota lo que se pide, en orden. */
function a299Almacen(archivos, { demoraMs = 0, fallan = new Set() } = {}) {
  const pedidos = [];
  const md5 = (c) => crypto.createHash('md5').update(c).digest('base64');
  const lista = Object.entries(archivos).map(([nombre, c]) => ({ nombre, largo: c.length, md5: md5(c), etag: 'x', creado: T0, modificado: T0 }));
  return {
    pedidos,
    destino: 'falso/buzon',
    listar: async () => ({ blobs: lista }),
    leer: async (nombre) => {
      pedidos.push(nombre);
      if (demoraMs) await new Promise((r) => setTimeout(r, demoraMs));
      if (fallan.has(nombre)) return { status: 500, cuerpo: Buffer.alloc(0), cabeceras: {} };
      return { status: 200, cuerpo: archivos[nombre], cabeceras: {} };
    },
  };
}

/** Un buzón de un sitio que se pone al día: muchas corridas de una máquina vieja y la huella de una nueva. */
function a299Buzon(h, corridas = 40) {
  const archivos = {};
  for (let i = 0; i < corridas; i += 1) archivos[`${A299_MAQ_VIEJA}/1.${i}-2026-10-15T1010.json`] = Buffer.from(JSON.stringify({ story: `1.${i}` }));
  archivos[`${A299_MAQ_NUEVA}/office-keys/${h.fingerprint}.json`] = h.cuerpo;
  return archivos;
}

// 🔴 Falla con: la huella en la última fase, ordenada detrás de las corridas: una pasada que corta por tiempo no la baja,
//    y la máquina espera a que el sitio termine de bajar el buzón entero.
test('A299a Bajada_LasHuellasVanPrimero_UnaPasadaQueCortaPorTiempoLaTrae', async (t) => {
  const h = a299Huella(t);
  const a = a299Almacen(a299Buzon(h), { demoraMs: 40 });
  const dir = path.join(a299Carpeta(t), 'buzon');
  const { res } = await B.bajar({ almacen: a, dir, budgetMs: 150, concurrencia: 2, log: () => {} });
  assert.ok(res.sin_tiempo > 0, `la pasada tiene que cortar por tiempo para medir el caso (sin_tiempo ${res.sin_tiempo})`);
  assert.ok(fs.existsSync(path.join(dir, A299_MAQ_NUEVA, 'office-keys', `${h.fingerprint}.json`)), `la huella no bajó; se pidió: ${a.pedidos.slice(0, 5).join(', ')}…`);
  assert.strictEqual(a.pedidos[0], `${A299_MAQ_NUEVA}/office-keys/${h.fingerprint}.json`, 'la huella es lo primero que se pide');
  assert.strictEqual(res.huellas_enteras, true, 'las huellas bajaron enteras aunque la pasada cortó');
});

// 🔴 Falla con: una pasada que no pudo bajar una huella dice que las bajó enteras, y el sitio soltaría una clave cuya
//    huella sigue en el buzón.
test('A299b Bajada_UnaHuellaQueNoBaja_LasHuellasNoEstanEnteras', async (t) => {
  const h = a299Huella(t);
  const nombre = `${A299_MAQ_NUEVA}/office-keys/${h.fingerprint}.json`;
  const dir = path.join(a299Carpeta(t), 'buzon');
  const mal = await B.bajar({ almacen: a299Almacen(a299Buzon(h, 3), { fallan: new Set([nombre]) }), dir, budgetMs: 20000, log: () => {} });
  assert.strictEqual(mal.res.huellas_enteras, false, JSON.stringify(mal.res.no_bajados));
  // y una que corta por tiempo antes de terminar las huellas, tampoco
  const otra = a299Huella(t);
  const archivos = a299Buzon(h, 0);
  archivos[`${A299_MAQ_VIEJA}/office-keys/${otra.fingerprint}.json`] = otra.cuerpo;
  const corta = await B.bajar({ almacen: a299Almacen(archivos, { demoraMs: 60 }), dir: path.join(a299Carpeta(t), 'buzon'), budgetMs: 30, concurrencia: 1, log: () => {} });
  assert.ok(corta.res.sin_tiempo > 0, `tiene que cortar en las huellas (sin_tiempo ${corta.res.sin_tiempo})`);
  assert.strictEqual(corta.res.huellas_enteras, false);
  // la pasada entera sí las da enteras
  const bien = await B.bajar({ almacen: a299Almacen(a299Buzon(h, 3)), dir: path.join(a299Carpeta(t), 'buzon'), budgetMs: 20000, log: () => {} });
  assert.strictEqual(bien.res.huellas_enteras, true);
});

// 🔴 Falla con: con el sitio poniéndose al día, la huella ya bajada al espejo no se ve hasta el próximo rearmado (cada
//    5 minutos) o hasta la pasada entera; la lectura de cada minuto tampoco corre, porque siempre hay una bajada en curso.
test('A299c Sitio_PoniendoseAlDia_LaHuellaBajadaSeVeAlTerminarLaPasada', async (t) => {
  const h = a299Huella(t);
  let pasada = 0;
  // la nube falsa: cada pasada corta por tiempo y avanza; la segunda trae la huella al espejo
  const nube = {
    PROVEEDORES_DE_BUZON: ['azure-blob'],
    bajarBuzon: async (o) => {
      pasada += 1;
      if (pasada === 2) {
        fs.mkdirSync(path.join(o.dir, A299_MAQ_NUEVA, 'office-keys'), { recursive: true });
        fs.writeFileSync(path.join(o.dir, A299_MAQ_NUEVA, 'office-keys', `${h.fingerprint}.json`), h.cuerpo);
      }
      return { codigo: 0, res: { estado: 'bajado', completo: false, sin_tiempo: 40, bajados: 5, registros_enteros: true, volcados_enteros: true, huellas_enteras: pasada >= 2 } };
    },
  };
  const leerEspejo = async () => ({ corridas: { estado: 'medido', corridas: [] }, informados: { maquinas: {}, uniones: { schema: 1, carpetas: {}, regeneradas: {} } }, huellas: { medido: true, carpetas: {} } });
  let ahora = T0;
  const raiz = a299Carpeta(t, 'site-a299-repo-');
  const v = validarConfiguracion(H.envBase({ SITE_MAILBOX_SAS: H.sas() }));
  repoConArchivos(raiz, 'ops.git', H.archivosDeOperaciones({ config: { version: 1, owners: { default: 'lead@acme.example' }, site: { maintainers: ['lead@acme.example'], mailbox: { provider: 'azure-blob', account: 'acmeruns', container: 'runs' } } } }), path.join(raiz, 'trabajo'));
  const f = crearFuentes({ cfg: { ...v.cfg, operationsRepo: path.join(raiz, 'ops.git') }, dataDir: a299Carpeta(t, 'site-a299-'), log: () => {}, nubes: [nube], leerEspejo, ahora: () => ahora });
  await f.refrescar();
  assert.ok(!f.huellas().carpetas[A299_MAQ_NUEVA], 'antes de bajar no está');
  ahora += 10000;
  await f.refrescar();
  assert.strictEqual(f.buzonEstado().siguiendo, true, 'el sitio sigue poniéndose al día');
  const vista = f.huellas().carpetas[A299_MAQ_NUEVA];
  assert.ok(vista && vista.huellas.includes(h.fingerprint), 'la huella bajada se ve al terminar la pasada, sin esperar el rearmado de 5 minutos');
});

// ── los productos de las fuentes de la noche (`source` en repos.json) ───────────────────────────────────────────────
// Historia 1.7: una entrada de repos.json con `source` (la plataforma y la dirección del repo según su conector) es un
// producto como uno de `ado` o `github`; su proyecto es el id entero del repo. Las plataformas se nombran por lo que
// declara el conector: estas pruebas usan la de las fuentes de GitLab.
const FUENTE = 'gitlab';
/** Un clon de operaciones en disco, con las entradas de repos.json que se pasan y los archivos extra. */
function clonConFuentes(raiz, repos, extra = {}) {
  const clon = path.join(raiz, 'operaciones');
  const escribir = (rel, c) => { fs.mkdirSync(path.dirname(path.join(clon, rel)), { recursive: true }); fs.writeFileSync(path.join(clon, rel), typeof c === 'string' ? c : JSON.stringify(c)); };
  for (const [rel, c] of Object.entries(H.archivosDeOperaciones())) escribir(rel, c);
  escribir('scripts/nightly/dependencies/repos.json', { repos });
  for (const [rel, c] of Object.entries(extra)) escribir(rel, c);
  return clon;
}
const FUENTE_WEB = { producto: 'Tienda', ruta: 'Equipo/Web', source: { platform: FUENTE, namespace: 'grupo/sub', repo: 'web' }, activo: true };
const views = require(path.join(H.SITE, 'views.js'));

test('T1 Productos_EntradaSourceGitlab @story-1.7 @ac-1 — una entrada `source` es un producto con el id entero de su repo', () => {
  const raiz = tmp('site-17-t1-');
  try {
    const clon = clonConFuentes(raiz, [{ producto: 'Producto X', ruta: 'X/repo', ado: 'Proyecto X/Repo X', activo: true }, FUENTE_WEB]);
    const registro = [];
    const m = sources.construirDesdeClon(clon, { ahora: T0, log: (l) => registro.push(l) });
    const p = m.productos.find((x) => x.producto === 'Tienda');
    assert.ok(p, `el producto de la fuente está: ${JSON.stringify(m.productos)}`);
    assert.deepStrictEqual(p.proyectos, ['grupo/sub/web'], 'el proyecto es la ruta entera, con sus subgrupos');
    assert.deepStrictEqual(p.rutas, ['Equipo/Web']);
    assert.deepStrictEqual(m.productos.find((x) => x.producto === 'Producto X').proyectos, ['Proyecto X'], 'la de Azure, igual que hoy');
    assert.ok(!registro.some((l) => /Tienda/.test(l)), `el registro no dice nada de ese producto: ${registro.join(' | ')}`);
    // leerRepos (dónde trabaja cada persona) también la trae
    assert.ok(sources.leerRepos(clon).repos.some((r) => r.producto === 'Tienda' && r.ruta === 'Equipo/Web'));
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});

test('T3 Foto_GitlabLegibleEnSitio @story-1.7 @ac-2 — la foto de un repo de fuente se lee y queda bajo su producto', () => {
  const raiz = tmp('site-17-t3-');
  try {
    const clon = clonConFuentes(raiz, [FUENTE_WEB], {
      [`.dashboard/proyectos/${FUENTE}--grupo-sub-web--1a2b3c4d.json`]: { v: 1, generated_at: `${HOY}T05:00:00Z`, proyecto: 'grupo/sub/web', repo: 'web', stories: [{ grupo: 'en_curso', canonico: 'in-progress', dias_en_estado: 1 }], epicas: [], cobertura: {} },
      // la noche midió la fuente (sin su fila, el repo queda no medido: T8)
      [`.dashboard/nightly-sources-${HOY}.json`]: { fecha: HOY, fuentes: [{ fuente: `${FUENTE}:grupo`, platform: FUENTE, estado: 'medida', repos: 1, faltan: [], fallidos: [] }] },
    });
    const m = sources.construirDesdeClon(clon, { ahora: T0, log: () => {} });
    assert.strictEqual(m.proyectos.ilegibles, 0, 'no cuenta como ilegible');
    assert.ok(m.proyectos.lista.some((f) => f.proyecto === 'grupo/sub/web' && f.repo === 'web'));
    const fila = views.filasProyectos(m).filas.find((f) => f.producto === 'Tienda');
    assert.strictEqual(fila.medido, true, `la fila del producto está medida: ${JSON.stringify(fila)}`);
    assert.strictEqual(fila.en_curso, 1);
    // pase adversarial: la foto lleva el id con las mayúsculas que devuelve la plataforma, y repos.json puede escribirlo
    // en minúsculas (la noche ya los compara sin distinguirlas): cruzan igual
    fs.rmSync(path.join(raiz, 'operaciones'), { recursive: true, force: true });
    const mayus = clonConFuentes(raiz, [FUENTE_WEB], {
      [`.dashboard/proyectos/${FUENTE}--grupo-sub-web--1a2b3c4d.json`]: { v: 1, generated_at: `${HOY}T05:00:00Z`, proyecto: 'Grupo/Sub/web', repo: 'web', stories: [{ grupo: 'en_curso', canonico: 'in-progress', dias_en_estado: 1 }], epicas: [], cobertura: {} },
      [`.dashboard/nightly-sources-${HOY}.json`]: { fecha: HOY, fuentes: [{ fuente: `${FUENTE}:grupo`, platform: FUENTE, estado: 'medida', repos: 1, faltan: [], fallidos: [] }] },
    });
    const filaMayus = views.filasProyectos(sources.construirDesdeClon(mayus, { ahora: T0, log: () => {} })).filas.find((f) => f.producto === 'Tienda');
    assert.strictEqual(filaMayus.medido, true, `con otras mayúsculas, la foto cruza: ${JSON.stringify(filaMayus)}`);
    assert.strictEqual(filaMayus.en_curso, 1);
    // pase adversarial: un id con muchos subgrupos pasa de 120 caracteres; el producto y la foto lo guardan igual de largo
    fs.rmSync(path.join(raiz, 'operaciones'), { recursive: true, force: true });
    const ns = Array.from({ length: 9 }, (_, i) => `subgrupo-numero-${i}`).join('/');
    const largo = `${ns}/web`;
    assert.ok(largo.length > 120, `el id de la prueba pasa de 120 (${largo.length})`);
    const clonLargo = clonConFuentes(raiz, [{ producto: 'Larga', ruta: 'Equipo/Larga', source: { platform: FUENTE, namespace: ns, repo: 'web' }, activo: true }], {
      [`.dashboard/proyectos/${FUENTE}--largo--1a2b3c4d.json`]: { v: 1, generated_at: `${HOY}T05:00:00Z`, proyecto: largo, repo: 'web', stories: [{ grupo: 'en_curso', canonico: 'in-progress', dias_en_estado: 1 }], epicas: [], cobertura: {} },
      [`.dashboard/nightly-sources-${HOY}.json`]: { fecha: HOY, fuentes: [{ fuente: `${FUENTE}:subgrupo-numero-0`, platform: FUENTE, estado: 'medida', repos: 1, faltan: [], fallidos: [] }] },
    });
    const filaLarga = views.filasProyectos(sources.construirDesdeClon(clonLargo, { ahora: T0, log: () => {} })).filas.find((f) => f.producto === 'Larga');
    assert.strictEqual(filaLarga.medido, true, `un id largo cruza con su foto: ${JSON.stringify(filaLarga)}`);
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});

test('T8 Productos_FuenteNoMedida @story-1.7 @ac-7 — una fuente no medida deja sus productos en «no medido», con el motivo', () => {
  const raiz = tmp('site-17-t8-');
  const foto = (proyecto, repo) => ({ v: 1, generated_at: `${HOY}T05:00:00Z`, proyecto, repo, stories: [], epicas: [], cobertura: {} });
  const API = { producto: 'Api', ruta: 'Equipo/Api', source: { platform: FUENTE, namespace: 'grupo/sub', repo: 'api' }, activo: true };
  try {
    // no_medida: todos los productos de la fuente, aunque haya una foto
    const nm = clonConFuentes(raiz, [FUENTE_WEB, API], {
      [`.dashboard/proyectos/${FUENTE}--grupo-sub-web--1a2b3c4d.json`]: foto('grupo/sub/web', 'web'),
      [`.dashboard/nightly-sources-${HOY}.json`]: { fecha: HOY, generado: `${HOY}T04:00:00Z`, fuentes: [{ fuente: `${FUENTE}:grupo`, platform: FUENTE, estado: 'no_medida', motivo: 'rechazado', detalle: 'el servidor rechazó la credencial (401)', repos: 0, faltan: [], fallidos: [] }] },
    });
    let m = sources.construirDesdeClon(nm, { ahora: T0, log: () => {} });
    for (const n of ['Tienda', 'Api']) {
      const p = m.productos.find((x) => x.producto === n);
      assert.deepStrictEqual(p.fuente_no_medida, [{ proyecto: p.proyectos[0], motivo: 'rechazado' }], `${n}: marcado con el código del motivo, sin el texto de la plataforma`);
      const fila = views.filasProyectos(m).filas.find((f) => f.producto === n);
      assert.strictEqual(fila.medido, false, `${n}: no medido`);
      assert.match(fila.motivo, /no medido/i);
      assert.match(fila.motivo, /credencial/i, `${n}: con el motivo: ${fila.motivo}`);
    }
    // en_parte: sólo el repo que figura en faltan o fallidos
    fs.rmSync(path.join(raiz, 'operaciones'), { recursive: true, force: true });
    const ep = clonConFuentes(raiz, [FUENTE_WEB, API], {
      [`.dashboard/proyectos/${FUENTE}--grupo-sub-web--1a2b3c4d.json`]: foto('grupo/sub/web', 'web'),
      [`.dashboard/nightly-sources-${HOY}.json`]: { fecha: HOY, generado: `${HOY}T04:00:00Z`, fuentes: [{ fuente: `${FUENTE}:grupo`, platform: FUENTE, estado: 'en_parte', motivo: 'no_encontrado', detalle: '1 repo(s) sin clonar', repos: 1, faltan: [], fallidos: [{ id: 'grupo/sub/api', motivo: 'no_encontrado', detalle: 'x' }] }] },
    });
    m = sources.construirDesdeClon(ep, { ahora: T0, log: () => {} });
    assert.strictEqual(m.productos.find((x) => x.producto === 'Tienda').fuente_no_medida, undefined, 'el medido no se marca');
    assert.deepStrictEqual(m.productos.find((x) => x.producto === 'Api').fuente_no_medida, [{ proyecto: 'grupo/sub/api', motivo: 'no_encontrado' }]);
    const filas = views.filasProyectos(m).filas;
    assert.strictEqual(filas.find((f) => f.producto === 'Tienda').medido, true);
    const api = filas.find((f) => f.producto === 'Api');
    assert.strictEqual(api.medido, false);
    assert.match(api.motivo, /no medido/i);
    // la fila de una fuente medida no marca a sus productos
    fs.rmSync(path.join(raiz, 'operaciones'), { recursive: true, force: true });
    const medida = clonConFuentes(raiz, [FUENTE_WEB], {
      [`.dashboard/nightly-sources-${HOY}.json`]: { fecha: HOY, fuentes: [{ fuente: `${FUENTE}:grupo`, platform: FUENTE, estado: 'medida', repos: 1, faltan: [], fallidos: [] }] },
    });
    assert.strictEqual(sources.construirDesdeClon(medida, { ahora: T0, log: () => {} }).productos[0].fuente_no_medida, undefined);
    // pase adversarial: dos fuentes que se solapan (el grupo y su subgrupo). La del subgrupo no pudo clonar el repo y la
    // del grupo lo trajo esa misma noche: medido. Si ninguna lo trajo, manda la del grupo más largo
    fs.rmSync(path.join(raiz, 'operaciones'), { recursive: true, force: true });
    const solapadas = (padre) => clonConFuentes(raiz, [FUENTE_WEB], {
      [`.dashboard/nightly-sources-${HOY}.json`]: { fecha: HOY, fuentes: [
        { fuente: `${FUENTE}:grupo/sub`, platform: FUENTE, estado: 'en_parte', motivo: 'red', repos: 0, faltan: [], fallidos: [{ id: 'grupo/sub/web', motivo: 'red' }] },
        padre,
      ] },
    });
    assert.strictEqual(sources.construirDesdeClon(solapadas({ fuente: `${FUENTE}:grupo`, platform: FUENTE, estado: 'medida', repos: 3, faltan: [], fallidos: [] }), { ahora: T0, log: () => {} }).productos[0].fuente_no_medida, undefined, 'la del grupo lo trajo: medido');
    fs.rmSync(path.join(raiz, 'operaciones'), { recursive: true, force: true });
    assert.deepStrictEqual(sources.construirDesdeClon(solapadas({ fuente: `${FUENTE}:grupo`, platform: FUENTE, estado: 'no_medida', motivo: 'rechazado', repos: 0, faltan: [], fallidos: [] }), { ahora: T0, log: () => {} }).productos[0].fuente_no_medida, [{ proyecto: 'grupo/sub/web', motivo: 'red' }], 'ninguna lo trajo: el motivo de la del subgrupo');
    // pase adversarial: el mismo repo declarado dos veces en un producto se nombra una vez
    fs.rmSync(path.join(raiz, 'operaciones'), { recursive: true, force: true });
    const doble = clonConFuentes(raiz, [FUENTE_WEB, { ...FUENTE_WEB, ruta: 'Equipo/Web2' }], {
      [`.dashboard/nightly-sources-${HOY}.json`]: { fecha: HOY, fuentes: [{ fuente: `${FUENTE}:grupo`, platform: FUENTE, estado: 'no_medida', motivo: 'red', repos: 0, faltan: [], fallidos: [] }] },
    });
    assert.deepStrictEqual(sources.construirDesdeClon(doble, { ahora: T0, log: () => {} }).productos[0].fuente_no_medida, [{ proyecto: 'grupo/sub/web', motivo: 'red' }], 'declarado dos veces: una sola marca');
    // 🔴 sin fila no es «medido»: una fuente que la noche no nombra (otro grupo en el archivo), o un archivo que no está,
    //    deja al producto no medido; la ausencia del archivo se nombra en el registro
    fs.rmSync(path.join(raiz, 'operaciones'), { recursive: true, force: true });
    const otro = clonConFuentes(raiz, [FUENTE_WEB], {
      [`.dashboard/nightly-sources-${HOY}.json`]: { fecha: HOY, fuentes: [{ fuente: `${FUENTE}:otro`, platform: FUENTE, estado: 'no_medida', motivo: 'red', repos: 0, faltan: [], fallidos: [] }] },
    });
    assert.deepStrictEqual(sources.construirDesdeClon(otro, { ahora: T0, log: () => {} }).productos[0].fuente_no_medida, [{ proyecto: 'grupo/sub/web', motivo: 'no_medido' }], 'sin fila de su fuente: no medido');
    fs.rmSync(path.join(raiz, 'operaciones'), { recursive: true, force: true });
    const sinArchivo = clonConFuentes(raiz, [FUENTE_WEB], {
      [`.dashboard/proyectos/${FUENTE}--grupo-sub-web--1a2b3c4d.json`]: foto('grupo/sub/web', 'web'),
    });
    const lineas = [];
    m = sources.construirDesdeClon(sinArchivo, { ahora: T0, log: (l) => lineas.push(l) });
    assert.deepStrictEqual(m.productos[0].fuente_no_medida, [{ proyecto: 'grupo/sub/web', motivo: 'no_medido' }], 'sin el archivo de las fuentes: no medido, aunque haya una foto');
    const fila = views.filasProyectos(m).filas.find((f) => f.producto === 'Tienda');
    assert.strictEqual(fila.medido, false, `sin el archivo de las fuentes la fila no está medida: ${JSON.stringify(fila)}`);
    assert.ok(lineas.some((l) => /nightly-sources/.test(l)), `la ausencia del archivo se nombra en el registro: ${JSON.stringify(lineas)}`);
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});

test('T9 Source_MalFormada @story-1.7 @ac-8 — una entrada `source` sin repo o sin conector se descarta con su motivo', () => {
  const raiz = tmp('site-17-t9-');
  try {
    const clon = clonConFuentes(raiz, [
      FUENTE_WEB,
      { producto: 'SinNamespace', ruta: 'Equipo/A', source: { platform: FUENTE, repo: 'a' }, activo: true },
      { producto: 'SinConector', ruta: 'Equipo/B', source: { platform: 'plataforma-que-no-existe', namespace: 'g', repo: 'b' }, activo: true },
    ]);
    const registro = [];
    const m = sources.construirDesdeClon(clon, { ahora: T0, log: (l) => registro.push(l) });
    assert.deepStrictEqual(m.productos.map((p) => p.producto), ['Tienda'], 'el resto se muestra igual');
    assert.ok(registro.some((l) => /SinNamespace/.test(l) && /namespace/.test(l)), `el motivo de la que no tiene namespace: ${registro.join(' | ')}`);
    assert.ok(registro.some((l) => /SinConector/.test(l) && /plataforma-que-no-existe/.test(l)), `el motivo de la que no tiene conector: ${registro.join(' | ')}`);
    assert.strictEqual(m.productosFuente.estado, 'medido', 'repos.json se leyó');
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});

test('T16 Sitio_PedidosMedidaEnParte @story-1.7 @ac-9 — la foto de pedidos abiertos con repos sin medir muestra los medidos y nombra los otros', () => {
  const raiz = tmp('site-17-t16-');
  try {
    const clon = clonConFuentes(raiz, [FUENTE_WEB], {
      [`.dashboard/open-prs/open-prs-${HOY}.json`]: { v: 1, fecha: HOY, estado: 'medido', motivo: null,
        prs: [{ numero: 7, proyecto: 'grupo/sub', repo: 'web', dias: 3, autor: 'ana', enlace: 'https://example.test/grupo/sub/web/-/merge_requests/7' }],
        proyectos_no_medidos: [{ proyecto: 'grupo/sub/api', motivo: 'grupo/sub/api: rechazado — el servidor rechazó la credencial' }] },
    });
    const m = sources.construirDesdeClon(clon, { ahora: T0, log: () => {} });
    assert.strictEqual(m.prs.estado, 'medido');
    assert.deepStrictEqual(m.prs.lista.map((p) => p.numero), [7], 'los pedidos del repo medido');
    assert.deepStrictEqual(m.prs.sin_medir, ['grupo/sub/api'], 'el no medido, sólo por su nombre');
    const d = views.inicioDev(m, { ahora: T0 });
    assert.deepStrictEqual(d.prs.sin_medir, ['grupo/sub/api']);
    const filas = views.filasInicioMantenedor(m, { ahora: T0 });
    assert.ok(filas.some((f) => f.clave === 'prs_sin_medir' && f.estado === 'no_medido' && /grupo\/sub\/api/.test(f.motivo)), `Inicio lo dice: ${JSON.stringify(filas.filter((f) => /prs/.test(f.clave)))}`);
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});
