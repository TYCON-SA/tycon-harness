'use strict';
// clickup-api.js — la API v2 de ClickUp por HTTP directo (el fetch de Node), con el token de la persona.
//
// Cuidados, porque el pedido lleva el token:
//   · el token sólo va al servidor de ClickUp (https://api.clickup.com) o a esta máquina (127.0.0.1, localhost o [::1]:
//     el servidor de mentira de las pruebas). TYCON_CLICKUP_API_URL cambia la ruta, nunca a otro servidor;
//   · `redirect: 'manual'`: una redirección no se sigue (llevaría el token a otro servidor) y queda no medida;
//   · un tope de tiempo por pedido y uno total por operación (TYCON_CLICKUP_DEADLINE_MS, por defecto 2 minutos): un tope
//     alcanzado es «no medido», nunca una lista más corta.
// Los motivos son los del contrato: 401 o 403 → rechazado; 404 → no_encontrado; la red → red; lo demás → no_medido.
// Dos casos de la API real:
//   · a una tarea que nunca existió ClickUp le contesta 401 «Team not authorized» (a una borrada, 404). En una ruta de
//     tarea ese 401 es no_encontrado: no se dice «token rechazado» de un token que anda;
//   · si un pedido que escribe (POST o PUT) no termina bien después de salir (vence el tope, se cae la conexión, se
//     corta la respuesta o llega un 2xx sin JSON), ClickUp pudo haberlo hecho: el «no» empieza con «a medias: », lleva
//     `incierto: true` y dice que no se sabe si se hizo, para que nadie lo reintente a ciegas. Una conexión que no llegó
//     a abrirse (sin servidor, sin nombre, certificado rechazado) es «red»: ahí el pedido no salió.

const PUBLICA = 'https://api.clickup.com/api/v2';
const SERVIDOR = 'api.clickup.com';
const LOCALES = ['127.0.0.1', 'localhost', '[::1]'];
const POR_PEDIDO_MS = 30000;
const TOTAL_MS = 2 * 60 * 1000;
// la API devuelve 100 tareas por página: más de 100 páginas es una lectura que no se termina en una operación
const MAX_PAGINAS = 100;

const no = (reason, detail) => ({ ok: false, reason, detail });
// las fallas en las que el pedido no llegó a salir de la máquina: reintentar no duplica nada
const SIN_SALIR = /^(ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|CERT_|ERR_TLS_|DEPTH_ZERO_|SELF_SIGNED_|UNABLE_TO_)/;

/** La raíz de la API: la pública, o la de TYCON_CLICKUP_API_URL si es segura. `{ base }` o `{ problem }`. */
function raiz(env) {
  const v = String((env && env.TYCON_CLICKUP_API_URL) || '').trim().replace(/\/+$/, '');
  if (!v) return { base: PUBLICA };
  let u;
  try { u = new URL(v); } catch (_) { return { problem: no('no_medido', `TYCON_CLICKUP_API_URL «${v}» no es una dirección`) }; }
  const local = ['http:', 'https:'].includes(u.protocol) && LOCALES.includes(u.hostname);
  if (u.protocol !== 'https:' && !local) return { problem: no('no_medido', 'TYCON_CLICKUP_API_URL no es https: el token no se manda') };
  if (u.username || u.password) return { problem: no('no_medido', 'TYCON_CLICKUP_API_URL no puede traer usuario ni clave') };
  if (!local && (u.hostname !== SERVIDOR || u.port)) return { problem: no('no_medido', `TYCON_CLICKUP_API_URL apunta a ${u.host}, que no es ${SERVIDOR}: el token no se manda`) };
  return { base: v };
}

/** El instante en que vence la operación entera, desde ahora. */
function deadlineFrom(env) {
  const n = Number((env && env.TYCON_CLICKUP_DEADLINE_MS) || TOTAL_MS);
  return Date.now() + (Number.isFinite(n) && n > 0 ? n : TOTAL_MS);
}

/**
 * Un cliente de la API con el token y un tope total: `pedir(method, ruta, cuerpo, donde)` devuelve `{ ok: true, body }`
 * o un «no» del contrato; `donde` nombra lo que se pide en el motivo («la tarea abc123»). `hasta`, opcional: la hora
 * límite de quien llama, que gana si vence antes que el tope de la operación.
 */
function cliente(token, env, hasta = null) {
  const r = raiz(env);
  const deadline = Number.isFinite(hasta) ? Math.min(deadlineFrom(env), hasta) : deadlineFrom(env);
  async function pedir(method, ruta, cuerpo, donde) {
    const escribe = method !== 'GET';
    // un pedido que escribe y no terminó: ClickUp pudo haberlo hecho
    const incierto = (reason, que) => ({ ...no(reason, `a medias: ${que}: no sé si ClickUp lo hizo; mirá antes de reintentar`), incierto: true });
    if (r.problem) return r.problem;
    const queda = deadline - Date.now();
    if (queda <= 0) return no('no_medido', `se alcanzó el tope de tiempo antes de pedir ${donde}: no se mide a medias`);
    const headers = { Authorization: token, accept: 'application/json' };
    if (cuerpo !== undefined) headers['content-type'] = 'application/json';
    let res;
    try {
      res = await fetch(`${r.base}${ruta}`, { method, headers, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo), redirect: 'manual', signal: AbortSignal.timeout(Math.min(POR_PEDIDO_MS, queda)) });
    } catch (e) {
      if (e && (e.name === 'TimeoutError' || e.name === 'AbortError')) return escribe ? incierto('no_medido', `${donde}: ClickUp no contestó a tiempo`) : no('no_medido', `${donde}: ClickUp no contestó a tiempo`);
      const codigo = String((e && e.cause && e.cause.code) || '');
      const causa = String(codigo || (e && e.cause && e.cause.message) || (e && e.message) || 'sin detalle').split('\n')[0];
      // la conexión se cayó con el pedido ya mandado: ClickUp pudo haberlo hecho
      if (escribe && !SIN_SALIR.test(codigo)) return incierto('red', `se cortó la conexión con ClickUp pidiendo ${donde} (${causa})`);
      return no('red', `no pude hablar con ClickUp pidiendo ${donde} (${causa})`);
    }
    if (res.status >= 300 && res.status < 400) return no('no_medido', `ClickUp redirigió el pedido de ${donde} (${res.status}): no se sigue, para que el token no salga`);
    // la respuesta se lee entera primero: un corte acá (por tiempo o de la conexión) no es «no es JSON»
    let texto;
    try { texto = await res.text(); } catch (_) {
      const que = `${donde}: la respuesta de ClickUp (${res.status}) se cortó antes de terminar`;
      return escribe && res.ok ? incierto('no_medido', que) : no('no_medido', que);
    }
    let body = null;
    try { body = texto ? JSON.parse(texto) : null; } catch (_) { body = null; }
    const err = body && typeof body.err === 'string' ? `: ${body.err.slice(0, 200)}` : '';
    const ecode = body && typeof body.ECODE === 'string' ? body.ECODE : '';
    if (res.status === 401 && /^\/task\//.test(ruta) && (ecode === 'OAUTH_027' || /team not authorized/i.test(err))) {
      return no('no_encontrado', `${donde}: no existe, o es de un workspace que el token no ve (401${err})`);
    }
    if (res.status === 401 || res.status === 403) return no('rechazado', `ClickUp rechazó el pedido de ${donde} (${res.status}${err}): el token no tiene acceso o venció`);
    if (res.status === 404) return no('no_encontrado', `${donde}: no existe o el token no la ve (404${err})`);
    if (!res.ok) return no('no_medido', `ClickUp contestó ${res.status} en ${donde}${err}`);
    // un 2xx sin JSON en una escritura: ClickUp la aceptó, pero no dice qué hizo
    if (body === null) return escribe ? incierto('no_medido', `${donde}: ClickUp contestó ${res.status} sin JSON`) : no('no_medido', `${donde}: la respuesta no es JSON`);
    return { ok: true, body };
  }

  /**
   * Las tareas de todas las páginas de una lectura (`ruta` ya con sus parámetros, sin `page`): `{ ok: true, value }` o el
   * «no» de la página que falló. Una lectura cortada nunca devuelve las páginas que sí llegaron.
   */
  async function todas(ruta, donde) {
    const out = [];
    for (let page = 0; page < MAX_PAGINAS; page++) {
      const sep = ruta.includes('?') ? '&' : '?';
      const p = await pedir('GET', `${ruta}${sep}page=${page}`, undefined, `la página ${page + 1} de ${donde}`);
      // sin red o sin permiso se dice como lo que es; cualquier otra falla es una lectura que no se hizo entera
      if (!p.ok) return ['no_medido', 'red', 'rechazado'].includes(p.reason) ? p : no('no_medido', `no se leyó entera ${donde}: ${p.detail}`);
      const tareas = p.body && Array.isArray(p.body.tasks) ? p.body.tasks : null;
      if (!tareas) return no('no_medido', `la página ${page + 1} de ${donde} no trae la lista de tareas`);
      out.push(...tareas);
      if (p.body.last_page === true || tareas.length === 0) return { ok: true, value: out };
    }
    return no('no_medido', `${donde} tiene más de ${MAX_PAGINAS} páginas: no se mide a medias`);
  }

  return { pedir, todas };
}

module.exports = { PUBLICA, SERVIDOR, raiz, cliente };
