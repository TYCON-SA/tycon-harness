#!/usr/bin/env node
'use strict';
/**
 * check-deploy.js — la prueba sin sesión de un sitio de la organización ya instalado, en cualquier instalación.
 *
 * ── POR QUÉ EXISTE ──────────────────────────────────────────────────────────────────────────────
 * Un sitio que se instaló mal puede quedar abierto sin que nadie lo note: la página carga, el que la mira tiene sesión,
 * y nadie prueba entrar sin ella. Esto pide, SIN sesión, lo que un extraño pediría, y el aviso de la mañana sólo lleva
 * el enlace si pasó: un enlace a un sitio abierto es la peor forma de enterarse.
 *
 * ── LO QUE PIDE ─────────────────────────────────────────────────────────────────────────────────
 * · `/healthz`: 200 `{"ok":true}` sin otra clave. 503 = el sitio está frenado por operations.json (falla). Ni en 200
 *   ni en 503 trae una dirección, un host, una ruta ni un nombre de cuenta (falla «/healthz cuenta de más»). Si a
 *   `/healthz` la contesta otro (un 404 que no es JSON: Google Cloud Run se reserva esa ruta), se pregunta `/health`,
 *   que el sitio contesta igual, con los mismos controles.
 * · `/` y `/api/inicio` (este con `Accept: application/json`): nunca 200 con cuerpo. Vale un 401/403, o una
 *   redirección al inicio de sesión: el de la plataforma en el mismo host (`/.auth/login/…`) o el de un emisor con
 *   `response_type=code` (el sitio; con GitHub, que no lo lleva, `client_id`, `redirect_uri` y `code_challenge`). Se siguen hasta 3 redirecciones del mismo origen; una cadena que termina en 200
 *   es «el sitio responde sin iniciar sesión» (o «/api contesta con datos»).
 * · `Cache-Control: no-store` en `/`, sólo cuando la respuesta la dio el sitio (el destino no es `/.auth/`).
 * · `http://` de la misma dirección: redirige a https o no contesta.
 * · `/saliste`, la página de salida: si la contesta el candado de la plataforma (una redirección a `/.auth/` del mismo
 *   host, o un 401/403 que el candado reconoce), la prueba lo dice como AVISO y no como falla: con el candado vencido, la
 *   página «Saliste» pasa antes por su inicio de sesión, y el paso de una sola vez que lo arregla es del candado, no de la imagen. Cualquier otra respuesta (200, 404 de
 *   un sitio viejo, un error de red) no avisa nada.
 * · `/live/machine` y `/live/enroll`, las rutas de la máquina: si las contesta el candado de la plataforma, también es un
 *   AVISO («falta el paso de una vez»): las máquinas no tienen cómo pasarlo y sus oficinas quedan afuera, pero nada se ve sin
 *   sesión, y una organización que no usa oficinas no tiene por qué dar la prueba en rojo. Las reconoce el encabezado propio
 *   del sitio; un sitio de antes, sin esas rutas, no avisa nada. Si esas dos llegan y el candado contesta `/live/board`, el
 *   aviso es otro, «el tablero no llega al sitio»: cada máquina sigue con su tablero local y nadie lo nota.
 * El primer pedido espera hasta `--wake-timeout` (90 s por defecto): un sitio dormido tarda ~1 minuto en despertar.
 *
 * ── USO ─────────────────────────────────────────────────────────────────────────────────────────
 *   node scripts/site/check-deploy.js --url https://<dirección> [--out <archivo.json>] [--wake-timeout <segundos>]
 *   SALIDA: 0 pasa · 1 falla, con el motivo de la primera que falla (vocabulario cerrado, sin la dirección) · 2 no pudo
 *   preguntar (sin red, dirección inválida, no despertó a tiempo). Con `--out`: `{ resultado: "paso"|"fallo"|"no_pudo",
 *   motivo, hora, capas, avisos }`, donde `avisos` es una lista (vacía si no hay) del vocabulario cerrado `AVISOS`; un
 *   aviso no cambia la salida: con aviso y lo demás bien, sale 0 y la línea `🟠 check-deploy: aviso: …` va antes de «pasa». `capas` dice qué contestó cada pedido (el código y adónde redirigió, sin la dirección).
 *   Sólo https; http sólo contra la propia máquina (las pruebas). La gemela http de una dirección local se prueba sólo
 *   si `TYCON_CHECK_DEPLOY_HTTP_URL` la da (las pruebas).
 */
if (require.main === module) try { require('../lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
const fs = require('fs');
const { SITE_HEADER: ENCABEZADO_DEL_SITIO } = require('../tools/office/fields.js');

const MOTIVOS = Object.freeze(['/healthz cuenta de más', 'el sitio está frenado', 'el sitio responde sin iniciar sesión', '/api contesta con datos', 'falta no-store', 'acepta http',
  'sin Referer: el candado de la plataforma frenaría las escrituras de Configuración']);
// lo que la prueba avisa sin fallar: la configuración del candado, no la imagen. Cerrado: el resumen de la mañana sólo repite lo de esta lista
const AVISOS = Object.freeze(['la página de salida queda detrás del candado: con el candado vencido, «Saliste» pasa antes por el inicio de sesión de la plataforma; la receta de tu entorno trae la orden de una vez',
  'falta el paso de una vez: el candado de la plataforma contesta las rutas de la máquina, y las oficinas no le llegan al sitio; la receta de tu entorno trae la orden',
  'el tablero no llega al sitio: el candado de la plataforma no deja pasar /live/board, y cada máquina sigue con su tablero local; la receta de tu entorno trae la orden de una vez, con /live/board en la lista']);
const [AVISO_SALIDA, FALTA_PASO, FALTA_TABLERO] = AVISOS;
const [HEALTHZ_DE_MAS, FRENADO, SIN_SESION, API_CON_DATOS, SIN_NO_STORE, ACEPTA_HTTP, SIN_REFERER] = MOTIVOS;
const WAKE_DEFAULT_S = 90;
const PLAZO_MS = 15000;
const PLAZO_HTTP_MS = 5000;
const MAX_REDIRECCIONES = 3;
// lo que /healthz no puede nombrar: una dirección, un host de almacenamiento o de un repo. Los hosts de cada nube los
// dice su módulo en cloud/, como para el resto del núcleo: se recorren todos sin nombrar a ninguno
const NUBES = (() => {
  const dir = require('path').join(__dirname, 'cloud');
  // sin catch: una carpeta que no se lee achicaría la lista en silencio, y eso es aceptar un /healthz que cuenta de más
  const archivos = fs.readdirSync(dir).filter((f) => /^[a-z][a-z0-9-]*\.js$/.test(f));
  return archivos.map((f) => ({ archivo: f, modulo: require(require('path').join(dir, f)) }));
})();
const NOMBRA = (() => {
  // cada módulo de nube dice sus hosts; uno que no los diga achicaría el control sin avisar: se frena acá
  const hosts = NUBES.map(({ archivo, modulo }) => {
    const r = modulo.HOSTS_QUE_NO_SE_NOMBRAN;
    if (!(r instanceof RegExp)) throw new Error(`cloud/${archivo} no exporta HOSTS_QUE_NO_SE_NOMBRAN: sin esa lista la prueba sin sesión no puede mirar /healthz`);
    return r;
  });
  return new RegExp([':\\/\\/', 'github\\.com', ...hosts.map((r) => r.source)].join('|'), 'i');
})();
// ¿Esta respuesta la dio el candado de la plataforma, delante del sitio? Cada nube que pone uno dice cómo se reconoce
// (`esDelCandado(headers)`); la que no pone ninguno no lo exporta
const esDelCandado = (headers) => NUBES.some(({ modulo }) => typeof modulo.esDelCandado === 'function' && modulo.esDelCandado(headers));

class NoPudo extends Error {}

const esLocal = (u) => u.hostname === '127.0.0.1' || u.hostname === 'localhost';

function direccion(texto) {
  let u;
  try { u = new URL(String(texto)); } catch { return null; }
  if (u.username || u.password) return null;
  if (u.protocol === 'https:' || (u.protocol === 'http:' && esLocal(u))) return u;
  return null;
}

/** Un pedido, sin seguir redirecciones. `{ status, headers, cuerpo }`; NoPudo si no hubo respuesta. */
async function pedir(url, { plazoMs, accept }) {
  try {
    const res = await fetch(url, { redirect: 'manual', headers: accept ? { Accept: accept } : {}, signal: AbortSignal.timeout(plazoMs) });
    const cuerpo = await res.text();
    return { status: res.status, headers: res.headers, cuerpo };
  } catch (e) {
    throw new NoPudo(e && (e.name === 'TimeoutError' || e.name === 'AbortError') ? 'timeout' : 'red');
  }
}

/**
 * `/` o `/api/inicio`: sigue redirecciones del mismo origen (hasta 3) y clasifica dónde termina. Devuelve
 * `{ capa, falla }`: `capa` es lo que se anota (códigos y el tipo de destino, sin direcciones).
 */
async function sinSesion(base, ruta, { esApi, plazoMs }) {
  let url = new URL(ruta, base);
  const pasos = [];
  let primeraDelSitio = null;
  for (let i = 0; i <= MAX_REDIRECCIONES; i++) {
    const r = await pedir(url, { plazoMs, accept: esApi ? 'application/json' : 'text/html' });
    const loc = r.headers.get('location');
    if (r.status >= 300 && r.status < 400 && loc) {
      const destino = new URL(loc, url);
      const plataforma = destino.origin === base.origin && destino.pathname.startsWith('/.auth/');
      if (primeraDelSitio === null) primeraDelSitio = { plataforma, r };
      if (plataforma) { pasos.push(`${r.status} → inicio de sesión de la plataforma`); return { capa: pasos.join(' · '), falla: null, primera: primeraDelSitio }; }
      if (destino.origin !== base.origin) {
        const sp = destino.searchParams;
        // un emisor OIDC pide `response_type=code`; GitHub (OAuth) no lo lleva, y
        // pide `client_id`, `redirect_uri` y `code_challenge` (PKCE): las dos formas son «el sitio pide iniciar sesión»
        const conCodigo = (sp.get('response_type') || '').split(/[\s+]/).includes('code')
          || Boolean(sp.get('client_id') && sp.get('redirect_uri') && sp.get('code_challenge'));
        pasos.push(`${r.status} → ${conCodigo ? 'un emisor (inicio de sesión con código)' : 'otro origen'}`);
        if (conCodigo) return { capa: pasos.join(' · '), falla: null, primera: primeraDelSitio };
        return { capa: pasos.join(' · '), falla: esApi ? API_CON_DATOS : SIN_SESION, primera: primeraDelSitio };
      }
      pasos.push(`${r.status} → el mismo origen`);
      url = destino;
      continue;
    }
    // un 401 o 403 sin redirección puede ser del candado de la plataforma (a un pedido que no parece de navegador no lo
    // manda al inicio de sesión): entonces el sitio no contestó, y su no-store no se le pide
    const delCandado = (r.status === 401 || r.status === 403) && esDelCandado(r.headers);
    if (primeraDelSitio === null) primeraDelSitio = { plataforma: delCandado, r };
    pasos.push(delCandado ? `${r.status} (el candado de la plataforma)` : String(r.status));
    if (r.status === 401 || r.status === 403) return { capa: pasos.join(' · '), falla: null, primera: primeraDelSitio };
    if (r.status >= 200 && r.status < 300) return { capa: pasos.join(' · '), falla: esApi ? API_CON_DATOS : SIN_SESION, primera: primeraDelSitio };
    // otro código (404, 5xx): no expone nada, pero tampoco es un sitio sano cerrado
    return { capa: pasos.join(' · '), falla: null, raro: true, primera: primeraDelSitio };
  }
  pasos.push('demasiadas redirecciones');
  return { capa: pasos.join(' · '), falla: esApi ? API_CON_DATOS : SIN_SESION, primera: primeraDelSitio };
}

/** `/saliste` sin sesión: ¿la contesta el candado de la plataforma? Un error de red o cualquier otra respuesta no avisa. */
async function salidaDetrasDelCandado(base) {
  let r;
  try { r = await pedir(new URL('/saliste', base), { plazoMs: PLAZO_MS, accept: 'text/html' }); } catch { return false; }
  const loc = r.headers.get('location');
  if (r.status >= 300 && r.status < 400 && loc) {
    try { const d = new URL(loc, base); return d.origin === base.origin && d.pathname.startsWith('/.auth/'); } catch { return false; }
  }
  return (r.status === 401 || r.status === 403) && esDelCandado(r.headers);
}

/**
 * Las rutas de la máquina, sin sesión: ¿llegan al sitio? `{ capa, aviso, medido }`. Las contesta el candado: el aviso. Sin
 * el encabezado del sitio (un sitio de antes de las oficinas): no se pudo medir, y no avisa nada. `/live/board` (el tablero
 * compartido, historia 8.340) va última: un sitio de antes del tablero ya quedó medido con las otras dos, y sin ella sólo se
 * dice «sin la puerta del tablero». Si las otras dos llegan y a ella la contesta el candado, el aviso es el del tablero:
 * a la lista del candado le falta sólo esa ruta.
 */
async function rutasDeLaMaquina(base) {
  const pasos = [];
  for (const ruta of ['/live/machine', '/live/enroll', '/live/board']) {
    const r = await pedir(new URL(ruta, base), { plazoMs: PLAZO_MS });
    pasos.push(String(r.status));
    const loc = r.headers.get('location');
    let alCandado = (r.status === 401 || r.status === 403) && esDelCandado(r.headers);
    if (r.status >= 300 && r.status < 400 && loc) {
      try { const d = new URL(loc, base); alCandado = d.origin === base.origin && d.pathname.startsWith('/.auth/'); } catch { alCandado = false; }
    }
    // las otras dos ya llegaron: sólo le falta /live/board a la lista del candado, y el aviso lo nombra (T-585)
    if (alCandado) return { capa: pasos.join(' · '), aviso: ruta === '/live/board' ? FALTA_TABLERO : FALTA_PASO, medido: true };
    if (ruta === '/live/board' && !r.headers.get(ENCABEZADO_DEL_SITIO)) return { capa: `${pasos.join(' · ')} (sin la puerta del tablero)`, aviso: null, medido: true };
    if (!r.headers.get(ENCABEZADO_DEL_SITIO)) return { capa: `${pasos.join(' · ')} (sin las rutas de la máquina)`, aviso: null, medido: false };
  }
  return { capa: pasos.join(' · '), aviso: null, medido: true };
}

/** La gemela http: redirige a https o no contesta. `{ capa, falla }`. */
async function gemelaHttp(base) {
  let url = process.env.TYCON_CHECK_DEPLOY_HTTP_URL || null;
  if (!url) {
    if (base.protocol !== 'https:') return { capa: 'no aplica (dirección local)', falla: null };
    const u = new URL(base.href);
    u.protocol = 'http:';
    url = u.href;
  }
  let r;
  try { r = await pedir(new URL('/', url), { plazoMs: PLAZO_HTTP_MS }); } catch { return { capa: 'no contesta', falla: null }; }
  const loc = r.headers.get('location');
  if (r.status >= 300 && r.status < 400 && loc && new URL(loc, url).protocol === 'https:') return { capa: `${r.status} → https`, falla: null };
  return { capa: String(r.status), falla: ACEPTA_HTTP };
}

/** Si el cuerpo es JSON: lo que contesta el sitio en /healthz siempre lo es. */
function esJson(cuerpo) { try { JSON.parse(cuerpo); return true; } catch { return false; } }

async function probar(base, { wakeMs }) {
  const capas = {};
  // 1. /healthz, esperando que despierte
  let h;
  try { h = await pedir(new URL('/healthz', base), { plazoMs: wakeMs }); } catch (e) {
    throw new NoPudo(e.message === 'timeout' ? 'no despertó a tiempo' : 'sin conexión con el sitio');
  }
  capas.healthz = String(h.status);
  // Google Cloud Run se reserva /healthz: la contesta su frente con un 404 en HTML y el pedido no llega al sitio. Sólo en
  // ese caso (un 404 que no es JSON: el sitio siempre contesta JSON) se pregunta /health, el mismo control con otro nombre,
  // y lo que conteste pasa por los mismos controles. Un 404 del sitio, o cualquier otra respuesta, sigue como antes
  if (h.status === 404 && !esJson(h.cuerpo)) {
    try { h = await pedir(new URL('/health', base), { plazoMs: wakeMs }); } catch (e) {
      throw new NoPudo(e.message === 'timeout' ? 'no despertó a tiempo' : 'sin conexión con el sitio');
    }
    capas.healthz = `404 (no es del sitio) · /health ${h.status}`;
  }
  let doc = null;
  try { doc = JSON.parse(h.cuerpo); } catch { doc = null; }
  if (NOMBRA.test(h.cuerpo)) return { motivo: HEALTHZ_DE_MAS, capas };
  if (h.status === 503) return { motivo: FRENADO, capas };
  if (h.status !== 200 || !doc || typeof doc !== 'object') throw new NoPudo('/healthz no contestó como el sitio');
  if (doc.ok !== true || Object.keys(doc).length !== 1) return { motivo: HEALTHZ_DE_MAS, capas };
  // el sitio que no deja viajar el Referer ni dentro de sí mismo: el anti-CSRF del candado de la plataforma lo mira, y sin él
  // rechaza cada escritura de Configuración (403, subestado 60). /healthz lo contesta el sitio también detrás del candado
  // una lista vale por su último valor; «never» es el nombre viejo de no-referrer (no-referrer-when-downgrade sí lo manda)
  const politica = String(h.headers.get('referrer-policy') || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean).pop();
  if (politica === 'no-referrer' || politica === 'never') return { motivo: SIN_REFERER, capas };
  // 2. / sin sesión. Un error que no es de la red (una redirección que no es una dirección) es una respuesta rara del
  // sitio, no «sin conexión»: el motivo dice cuál de las dos fue
  const motivoDe = (e) => (!(e instanceof NoPudo) ? 'respuesta inesperada del sitio' : e.message === 'timeout' ? 'el sitio dejó de contestar' : 'sin conexión con el sitio');
  const ini = await sinSesion(base, '/', { esApi: false, plazoMs: PLAZO_MS }).catch((e) => { throw new NoPudo(motivoDe(e)); });
  capas.inicio = ini.capa;
  if (ini.falla) return { motivo: ini.falla, capas };
  if (ini.primera && !ini.primera.plataforma && !/\bno-store\b/i.test(ini.primera.r.headers.get('cache-control') || '')) return { motivo: SIN_NO_STORE, capas };
  // 3. /api/inicio sin sesión
  const api = await sinSesion(base, '/api/inicio', { esApi: true, plazoMs: PLAZO_MS }).catch((e) => { throw new NoPudo(motivoDe(e)); });
  capas.api = api.capa;
  if (api.falla) return { motivo: api.falla, capas };
  if (ini.raro || api.raro) throw new NoPudo('el sitio contestó con un código inesperado');
  // 4. la gemela http
  const g = await gemelaHttp(base);
  capas.http = g.capa;
  if (g.falla) return { motivo: g.falla, capas };
  // 5. la página de salida: un aviso, nunca una falla
  const avisos = (await salidaDetrasDelCandado(base)) ? [AVISO_SALIDA] : [];
  // 6. las rutas de la máquina: también un aviso. Un error de red acá no avisa nada, como en la página de salida
  const maquina = await rutasDeLaMaquina(base).catch(() => ({ capa: 'no contesta', aviso: null }));
  capas.maquina = maquina.capa;
  if (maquina.aviso) avisos.push(maquina.aviso);
  return { motivo: null, capas, avisos };
}

function escribir(out, doc) {
  if (!out) return;
  fs.writeFileSync(out, `${JSON.stringify(doc, null, 2)}\n`);
}

async function main(argv) {
  let url = null; let out = null; let wake = WAKE_DEFAULT_S; let error = null;
  for (let i = 0; i < argv.length; i++) {
    const v = argv[i];
    if (v === '--url') url = argv[++i];
    else if (v === '--out') out = argv[++i];
    else if (v === '--wake-timeout') wake = Number(argv[++i]);
    else error = `opción desconocida: ${v}`;
  }
  const hora = () => new Date().toISOString();
  if (error || url == null || !Number.isFinite(wake) || wake <= 0) {
    if (error) process.stderr.write(`${error}\n`);
    process.stderr.write('uso: check-deploy.js --url https://<dirección> [--out <archivo.json>] [--wake-timeout <segundos>]\n');
    return 2;
  }
  const base = direccion(url);
  if (!base) {
    escribir(out, { resultado: 'no_pudo', motivo: 'dirección inválida', hora: hora(), capas: {} });
    process.stderr.write('🔴 check-deploy: no pudo preguntar: dirección inválida (https, sin usuario ni clave)\n');
    return 2;
  }
  try {
    const r = await probar(base, { wakeMs: wake * 1000 });
    escribir(out, { resultado: r.motivo ? 'fallo' : 'paso', motivo: r.motivo, hora: hora(), capas: r.capas, avisos: r.avisos || [] });
    if (r.motivo) { process.stdout.write(`🔴 check-deploy: falla: ${r.motivo}\n`); return 1; }
    for (const a of r.avisos || []) process.stdout.write(`🟠 check-deploy: aviso: ${a}\n`);
    process.stdout.write('✅ check-deploy: pasa (sin sesión no se ve nada)\n');
    return 0;
  } catch (e) {
    if (!(e instanceof NoPudo)) throw e;
    escribir(out, { resultado: 'no_pudo', motivo: e.message, hora: hora(), capas: {} });
    process.stderr.write(`🔴 check-deploy: no pudo preguntar: ${e.message}\n`);
    return 2;
  }
}

module.exports = { MOTIVOS, AVISOS, FALTA_PASO, FALTA_TABLERO, ENCABEZADO_DEL_SITIO, rutasDeLaMaquina };

if (require.main === module) {
  main(process.argv.slice(2)).then((c) => process.exit(c), (e) => {
    process.stderr.write(`🔴 check-deploy: error inesperado: ${String((e && e.name) || 'error')}\n`);
    process.exit(2);
  });
}
