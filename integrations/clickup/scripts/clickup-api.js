'use strict';
// clickup-api.js — la API v2 de ClickUp por HTTP directo (el fetch de Node), con el token de la persona.
//
// Cuidados, porque el pedido lleva el token:
//   · sólo https; TYCON_CLICKUP_API_URL cambia la raíz de la API a otra https, o a http sólo en esta máquina (127.0.0.1
//     o localhost: el servidor de mentira de las pruebas). A otra dirección http el token no se manda;
//   · `redirect: 'manual'`: una redirección no se sigue (llevaría el token a otro servidor) y queda no medida;
//   · un tope de tiempo por pedido y uno total por operación (TYCON_CLICKUP_DEADLINE_MS, por defecto 2 minutos): un tope
//     alcanzado es «no medido», nunca una lista más corta.
// Los motivos son los del contrato: 401 o 403 → rechazado; 404 → no_encontrado; la red → red; lo demás → no_medido.

const PUBLICA = 'https://api.clickup.com/api/v2';
const POR_PEDIDO_MS = 30000;
const TOTAL_MS = 2 * 60 * 1000;
// la API devuelve 100 tareas por página: más de 100 páginas es una lectura que no se termina en una operación
const MAX_PAGINAS = 100;

const no = (reason, detail) => ({ ok: false, reason, detail });

/** La raíz de la API: la pública, o la de TYCON_CLICKUP_API_URL si es segura. `{ base }` o `{ problem }`. */
function raiz(env) {
  const v = String((env && env.TYCON_CLICKUP_API_URL) || '').trim().replace(/\/+$/, '');
  if (!v) return { base: PUBLICA };
  let u;
  try { u = new URL(v); } catch (_) { return { problem: no('no_medido', `TYCON_CLICKUP_API_URL «${v}» no es una dirección`) }; }
  const local = u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
  if (u.protocol !== 'https:' && !local) return { problem: no('no_medido', 'TYCON_CLICKUP_API_URL no es https: el token no se manda') };
  if (u.username || u.password) return { problem: no('no_medido', 'TYCON_CLICKUP_API_URL no puede traer usuario ni clave') };
  return { base: v };
}

/** El instante en que vence la operación entera, desde ahora. */
function deadlineFrom(env) {
  const n = Number((env && env.TYCON_CLICKUP_DEADLINE_MS) || TOTAL_MS);
  return Date.now() + (Number.isFinite(n) && n > 0 ? n : TOTAL_MS);
}

/**
 * Un cliente de la API con el token y un tope total: `pedir(method, ruta, cuerpo, donde)` devuelve `{ ok: true, body }`
 * o un «no» del contrato; `donde` nombra lo que se pide en el motivo («la tarea abc123»).
 */
function cliente(token, env) {
  const r = raiz(env);
  const deadline = deadlineFrom(env);
  async function pedir(method, ruta, cuerpo, donde) {
    if (r.problem) return r.problem;
    const queda = deadline - Date.now();
    if (queda <= 0) return no('no_medido', `se alcanzó el tope de tiempo antes de pedir ${donde}: no se mide a medias`);
    const headers = { Authorization: token, accept: 'application/json' };
    if (cuerpo !== undefined) headers['content-type'] = 'application/json';
    let res;
    try {
      res = await fetch(`${r.base}${ruta}`, { method, headers, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo), redirect: 'manual', signal: AbortSignal.timeout(Math.min(POR_PEDIDO_MS, queda)) });
    } catch (e) {
      if (e && (e.name === 'TimeoutError' || e.name === 'AbortError')) return no('no_medido', `${donde}: ClickUp no contestó a tiempo`);
      const causa = (e && e.cause && (e.cause.code || e.cause.message)) || (e && e.message) || 'sin detalle';
      return no('red', `no pude hablar con ClickUp pidiendo ${donde} (${String(causa).split('\n')[0]})`);
    }
    if (res.status >= 300 && res.status < 400) return no('no_medido', `ClickUp redirigió el pedido de ${donde} (${res.status}): no se sigue, para que el token no salga`);
    let body = null;
    try { body = await res.json(); } catch (_) { body = null; }
    const err = body && typeof body.err === 'string' ? `: ${body.err.slice(0, 200)}` : '';
    if (res.status === 401 || res.status === 403) return no('rechazado', `ClickUp rechazó el pedido de ${donde} (${res.status}${err}): el token no tiene acceso o venció`);
    if (res.status === 404) return no('no_encontrado', `${donde}: no existe o el token no la ve (404${err})`);
    if (!res.ok) return no('no_medido', `ClickUp contestó ${res.status} en ${donde}${err}`);
    if (body === null) return no('no_medido', `${donde}: la respuesta no es JSON`);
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

module.exports = { PUBLICA, raiz, cliente };
