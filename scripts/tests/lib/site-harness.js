'use strict';
/*
 * site-harness.js — lo compartido de las suites del sitio de la organización.
 *
 *   · `envBase(extra)`        las variables mínimas de un arranque válido (dirección de prueba http://127.0.0.1).
 *   · `fuentesFijas(…)`       unas fuentes de mentira con el contrato de scripts/site/sources.js (estado, config, modelo,
 *                             personas, refrescar), para probar el servidor sin repo ni buzón. `personas` es lo que
 *                             queda FUERA del modelo: lo informado por cada máquina (la forma de leerCorreosInformados
 *                             de people.js) y la lista de repos.json. Con `escrito: true`, también `escrito` (lo que el
 *                             sitio deja en main se ve ya): pone lo escrito en la carpeta de `clones()` con la misma
 *                             memoria que las fuentes de verdad (`crearEscritos` de sources.js) y lo anota en `st.escritos`.
 *   · `informados(…)`         esa forma armada a mano: `{ carpeta: correo | null }` y las uniones de carpetas.
 *   · `arrancarSitio(…)`      el sitio en el proceso de la prueba, en un puerto libre; devuelve `pedir(ruta, opts)`.
 *   · `ingresar(…)`           el viaje entero del inicio de sesión contra el emisor local: pide `/`, sigue el 302 hasta
 *                             el emisor (sin navegador: lee state, nonce y challenge de la dirección), emite el código y
 *                             vuelve a `/auth/callback` con la cookie del intento. Devuelve la cookie de la sesión.
 *
 * Nada de esto habla con la red: el emisor, GitHub, el repo y el buzón son locales.
 */
const http = require('http');
const path = require('path');
const crypto = require('crypto');

const SITE = path.join(__dirname, '..', '..', 'site');

/** Una llave de sesión de 32 bytes, armada al correr (ningún secreto escrito). */
const llave = () => crypto.randomBytes(32).toString('base64');

function envBase(extra = {}) {
  return {
    SITE_PUBLIC_URL: 'http://127.0.0.1',
    SITE_SESSION_KEY: llave(),
    SITE_AUTH_PROVIDER: 'oidc',
    SITE_OIDC_CLIENT_ID: 'site-client',
    SITE_OIDC_CLIENT_SECRET: 'site-secret',
    SITE_OIDC_ISSUER: 'http://127.0.0.1:9/no-usado',
    SITE_OPERATIONS_REPO: 'https://git.acme.example/ops.git',
    SITE_OPERATIONS_TOKEN: 'tok-de-prueba',
    ...extra,
  };
}

/** Fuentes de mentira: lo que el servidor pide a scripts/site/sources.js, con setters para la prueba. */
function fuentesFijas({ config = { version: 1, owners: { default: 'lead@acme.example' } }, modelo = {}, personas = { informados: null, repos: null }, cargado = true, navegable, frenado = null, bandaConfig = null, bandaRefresco = null, escrito = false } = {}) {
  // `navegable`: ya se leyó el repo de operaciones (las pestañas que no esperan el buzón se ven); por defecto, como `cargado`
  const st = { config, modelo, personas, cargado, navegable: navegable === undefined ? cargado : navegable, frenado, bandaConfig, bandaRefresco, refrescos: 0, escritos: [] };
  const memoria = escrito ? require(path.join(SITE, 'sources.js')).crearEscritos() : null;
  return {
    ...(escrito ? {
      async escrito({ repo, archivos } = {}) {
        st.escritos.push({ repo, archivos });
        const c = typeof this.clones === 'function' ? this.clones() : null;
        const o = c && (repo === 'operaciones' ? c.operaciones : c.perfil);
        memoria.anotar(repo, archivos);
        const r = memoria.poner(repo, o && o.dir ? o.dir : null);
        return { puestos: r.puestos };
      },
    } : {}),
    st,
    estado: () => ({ cargado: st.cargado, navegable: st.navegable || st.cargado, frenado: st.frenado, bandaConfig: st.bandaConfig, bandaRefresco: st.bandaRefresco }),
    config: () => st.config,
    modelo: () => st.modelo,
    personas: () => st.personas,
    huellas: () => st.huellas || { medido: false, carpetas: {} },
    refrescar: async () => { st.refrescos += 1; },
    detener: () => {},
  };
}

function leerCookies(setCookie) {
  const out = {};
  for (const c of [].concat(setCookie || [])) {
    const [par] = c.split(';');
    const i = par.indexOf('=');
    out[par.slice(0, i).trim()] = { valor: par.slice(i + 1), crudo: c };
  }
  return out;
}

function pedirA(base, ruta, { method = 'GET', headers = {}, cookie, body } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(ruta, base);
    // Cada pedido cierra su conexión al terminar, y el siguiente abre otra. El sitio corre en este mismo proceso: si la
    // prueba lo frena más de 5 s con un comando sincrónico (git, en las que mueven main), el servidor cierra la conexión
    // guardada justo cuando el pedido siguiente la usa, y el pedido sale con ECONNRESET. Sigue yendo por el agente de
    // siempre de http: site-demo.test.js corta desde ahí la conexión de un pedido colgado.
    const h = { connection: 'close', ...headers };
    if (cookie) h.cookie = cookie;
    const req = http.request(u, { method, headers: h }, (res) => {
      let texto = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { texto += c; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, texto, cookies: leerCookies(res.headers['set-cookie']), json: (() => { try { return JSON.parse(texto); } catch { return null; } })() }));
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

/** Arranca el sitio en este proceso. `opts` va tal cual a crearSitio (env, fuentes, ahora, …). */
async function arrancarSitio(opts) {
  const { crearSitio } = require(path.join(SITE, 'server.js'));
  const registro = [];
  const sitio = crearSitio({ log: (l) => registro.push(l), ...opts });
  await sitio.iniciar();
  await new Promise((r) => sitio.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${sitio.server.address().port}`;
  return {
    sitio, base, registro,
    pedir: (ruta, o) => pedirA(base, ruta, o),
    cerrar: () => sitio.cerrar(),
  };
}

/** El intento que el sitio mandó al emisor, leído de la dirección del 302. */
function intentoDe(res) {
  const loc = new URL(res.headers.location);
  return {
    loc,
    state: loc.searchParams.get('state'),
    nonce: loc.searchParams.get('nonce'),
    challenge: loc.searchParams.get('code_challenge'),
    cookie: `__Host-login=${res.cookies['__Host-login'] && res.cookies['__Host-login'].valor}`,
  };
}

/** El viaje entero contra un emisor OIDC local. Devuelve { res, sesion } (sesion = 'name=valor' o null). */
async function ingresar(h, emisor, claims, { alterar } = {}) {
  const ida = await h.pedir('/');
  if (ida.status !== 302) return { res: ida, sesion: null };
  const it = intentoDe(ida);
  const code = emisor.emitirCodigo({ claims, nonce: it.nonce, challenge: it.challenge });
  let vuelta = `/auth/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(it.state)}`;
  let cookie = it.cookie;
  if (alterar) ({ vuelta, cookie } = alterar({ vuelta, cookie, it, code }));
  const res = await h.pedir(vuelta, { cookie });
  const s = res.cookies['__Host-site'];
  return { res, it, sesion: s && s.valor ? `__Host-site=${s.valor}` : null };
}

/** El viaje entero contra el GitHub local. */
async function ingresarGithub(h, gh, usuario, { alterar } = {}) {
  const ida = await h.pedir('/');
  if (ida.status !== 302) return { res: ida, sesion: null };
  const it = intentoDe(ida);
  const code = gh.emitirCodigo({ usuario, challenge: it.challenge });
  let vuelta = `/auth/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(it.state)}`;
  let cookie = it.cookie;
  if (alterar) ({ vuelta, cookie } = alterar({ vuelta, cookie, it, code }));
  const res = await h.pedir(vuelta, { cookie });
  const s = res.cookies['__Host-site'];
  return { res, it, sesion: s && s.valor ? `__Host-site=${s.valor}` : null };
}

/**
 * Un buzón de Azure Blob de mentira (lista XML paginada y GET de blobs). `blobs` = { '<maquina>/<archivo>': contenido }.
 * Anota cada pedido (ruta, consulta, cabecera Authorization). `modo`: 'ok' | <status> (todo contesta ese status).
 */
async function arrancarBuzon({ blobs = {}, contenedor = 'runs' } = {}) {
  const pedidos = [];
  // fallar: nombres cuyo GET contesta 500 · largos: el largo que el listado dice de un nombre (uno enorme sin juntarlo)
  const st = { modo: 'ok', blobs: { ...blobs }, fallar: new Set(), largos: {} };
  const md5 = (b) => crypto.createHash('md5').update(b).digest('base64');
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    pedidos.push({ ruta: decodeURIComponent(u.pathname), query: u.search, auth: req.headers.authorization || null });
    if (st.modo !== 'ok') { res.writeHead(Number(st.modo)); res.end('<Error/>'); return; }
    const partes = decodeURIComponent(u.pathname).split('/').filter(Boolean);
    if (partes.shift() !== contenedor) { res.writeHead(404); res.end(); return; }
    if (u.searchParams.get('comp') === 'list') {
      // `prefix`, como Azure: sólo los nombres que empiezan así
      const prefijo = u.searchParams.get('prefix') || '';
      const items = Object.keys(st.blobs).filter((n) => n.startsWith(prefijo)).sort().map((n) => { const b = Buffer.from(st.blobs[n]); return `<Blob><Name>${n}</Name><Properties><Content-Length>${(st.largos && st.largos[n]) || b.length}</Content-Length><Content-MD5>${md5(b)}</Content-MD5><Etag>e-${md5(b)}</Etag></Properties></Blob>`; });
      res.writeHead(200, { 'content-type': 'application/xml' });
      res.end(`<?xml version="1.0"?><EnumerationResults><Blobs>${items.join('')}</Blobs><NextMarker/></EnumerationResults>`);
      return;
    }
    const nombre = partes.join('/');
    if (st.fallar.has(nombre)) { res.writeHead(500); res.end('<Error/>'); return; }
    if (!(nombre in st.blobs)) { res.writeHead(404); res.end(); return; }
    const b = Buffer.from(st.blobs[nombre]);
    // `st.demora` (ms) estira cada GET de un blob; `st.maxEnVuelo` cuenta cuántos se pidieron a la vez (la bajada en paralelo)
    st.enVuelo = (st.enVuelo || 0) + 1;
    st.maxEnVuelo = Math.max(st.maxEnVuelo || 0, st.enVuelo);
    setTimeout(() => { st.enVuelo -= 1; res.writeHead(200, { 'content-md5': md5(b) }); res.end(b); }, st.demora || 0);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return {
    base: `http://127.0.0.1:${server.address().port}`, contenedor, pedidos, st,
    cerrar: () => new Promise((r) => { server.close(() => r()); if (server.closeAllConnections) server.closeAllConnections(); }),
  };
}

/** Una SAS de contenedor de mentira con estos parámetros (armada al correr). */
function sas(extra = {}) {
  const { __crudo, ...resto } = extra;   // __crudo: un parámetro más, tal cual (por ejemplo, uno repetido)
  const p = new URLSearchParams({ sv: '2023-11-03', sr: 'c', sp: 'rl', si: 'lectura-sitio', se: '2099-01-01T00:00:00Z', sig: crypto.randomBytes(16).toString('base64'), ...resto });
  for (const [k, v] of Object.entries(resto)) if (v === null) p.delete(k);
  return __crudo ? `${p.toString()}&${__crudo}` : p.toString();
}

// los datos de «acme» (un volcado con lo mínimo y los archivos de un repo de operaciones) viven con los del sitio demo
const { volcadoMinimo: volcado, archivosDeOperaciones } = require(path.join(SITE, 'demo', 'data.js'));

/**
 * Lo informado por las máquinas, con la forma de `leerCorreosInformados`: `porCarpeta` es `{ carpeta: correo | null }`
 * (null = no informa) o `{ carpeta: { correo, corridas } }`; `uniones`, las carpetas viejas como en
 * `.carpetas-de-maquina.json`.
 */
function informados(porCarpeta = {}, uniones = {}) {
  const maquinas = {};
  for (const [k, v] of Object.entries(porCarpeta)) {
    const { correo, corridas = 1 } = v && typeof v === 'object' ? v : { correo: v };
    maquinas[k] = correo ? { estado: 'informa', correo: String(correo).trim().toLowerCase(), dia: '2026-10-15', corridas } : { estado: 'no_informa', motivo: 'no informa correo', dia: '2026-10-15', corridas };
  }
  return { maquinas, uniones: { schema: 1, carpetas: uniones, regeneradas: {}, no_leidas: [] } };
}

module.exports = { SITE, envBase, fuentesFijas, informados, arrancarSitio, pedirA, ingresar, ingresarGithub, intentoDe, leerCookies, llave, arrancarBuzon, sas, volcado, archivosDeOperaciones };
