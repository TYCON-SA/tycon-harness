'use strict';
/**
 * site-update-run.js — «Actualizar ahora» del sitio en Azure DevOps: lanza el pipeline del nocturno que actualiza el
 * sitio y lee cómo terminó su ejecución. Lo carga scripts/site/update-now.js cuando el repo de operaciones vive acá.
 *
 * Usa la identidad administrada del sitio (un token de portador que pide la nube): ninguna clave ni token guardado.
 * El permiso que necesita esa identidad, sólo sobre ese pipeline: «View builds» y «Queue builds»; nada de la
 * aplicación ni de sus secretos (guides/organization-site.md §«El permiso de "Actualizar ahora"»).
 *
 * `lanzar({ org, project, definicion, bearer, urlBase, fetch })` y `leer({ …, ejecucion })` →
 *   `{ ok: true, ejecucion: { id, estado, enlace } }` con `estado` ∈ en_curso · bien · mal · cancelada, o
 *   `{ ok: false, codigo, motivo }` con `codigo` ∈ sin_permiso · no_existe · sin_respuesta. Nunca rechazan.
 */

const PLAZO_MS = 20000;
const NOMBRE = (x) => typeof x === 'string' && x.trim() !== '' && !/^\.+$/.test(x.trim()) && !/[/\\?#]/.test(x);

function base({ org, project, urlBase }) {
  return `${String(urlBase || 'https://dev.azure.com').replace(/\/$/, '')}/${encodeURIComponent(org.trim())}/${encodeURIComponent(project.trim())}/_apis/build/builds`;
}

/** La ejecución que contesta Azure DevOps, con lo que el sitio muestra. */
function ejecucionDe(doc) {
  if (!doc || !Number.isInteger(doc.id)) return null;
  const st = String(doc.status || '');
  const res = String(doc.result || '');
  let estado = 'en_curso';
  if (st === 'completed') estado = res === 'succeeded' ? 'bien' : res === 'canceled' ? 'cancelada' : 'mal';
  else if (st === 'cancelling') estado = 'cancelada';
  const web = doc._links && doc._links.web && typeof doc._links.web.href === 'string' ? doc._links.web.href : null;
  return { id: doc.id, estado, enlace: web && /^https:\/\//.test(web) ? web : null };
}

async function pedir({ method, url, bearer, cuerpo, fetch: f }) {
  const hacer = f || globalThis.fetch;
  let r;
  try {
    r = await hacer(url, { method, headers: { Authorization: `Bearer ${bearer}`, Accept: 'application/json', 'Content-Type': 'application/json' }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo), signal: AbortSignal.timeout(PLAZO_MS) });
  } catch (e) {
    return { ok: false, codigo: 'sin_respuesta', motivo: e && e.name === 'TimeoutError' ? 'Azure DevOps no contestó a tiempo' : 'Azure DevOps no contestó' };
  }
  // un 203 es la página de inicio de sesión: la identidad no entró
  if (r.status === 401 || r.status === 403 || r.status === 203) return { ok: false, codigo: 'sin_permiso', motivo: `Azure DevOps contestó ${r.status}: la identidad del sitio no tiene el permiso` };
  if (r.status === 404) return { ok: false, codigo: 'no_existe', motivo: 'Azure DevOps contestó 404: el pipeline o la ejecución no existen o no se ven' };
  if (!r.ok) return { ok: false, codigo: 'sin_respuesta', motivo: `Azure DevOps contestó ${r.status}` };
  let doc = null;
  try { doc = await r.json(); } catch { doc = null; }
  const ejecucion = ejecucionDe(doc);
  return ejecucion ? { ok: true, ejecucion } : { ok: false, codigo: 'sin_respuesta', motivo: 'Azure DevOps contestó algo que no es una ejecución' };
}

function validar({ org, project, definicion, bearer }) {
  if (!NOMBRE(org) || !NOMBRE(project)) return { ok: false, codigo: 'no_existe', motivo: 'falta la organización o el proyecto del repo de operaciones' };
  if (!Number.isInteger(definicion) || definicion < 1) return { ok: false, codigo: 'no_existe', motivo: 'el pipeline no es un número' };
  if (!bearer) return { ok: false, codigo: 'sin_permiso', motivo: 'falta el token de la identidad del sitio' };
  return null;
}

async function lanzar({ org, project, definicion, bearer, urlBase, fetch } = {}) {
  const mal = validar({ org, project, definicion, bearer });
  if (mal) return mal;
  return pedir({ method: 'POST', url: `${base({ org, project, urlBase })}?api-version=7.1`, bearer, cuerpo: { definition: { id: definicion } }, fetch });
}

async function leer({ org, project, definicion, ejecucion, bearer, urlBase, fetch } = {}) {
  const mal = validar({ org, project, definicion, bearer });
  if (mal) return mal;
  if (!Number.isInteger(ejecucion) || ejecucion < 1) return { ok: false, codigo: 'no_existe', motivo: 'la ejecución no es un número' };
  const r = await pedir({ method: 'GET', url: `${base({ org, project, urlBase })}/${ejecucion}?api-version=7.1`, bearer, fetch });
  // la ejecución tiene que ser del pipeline pedido: nunca se muestra el resultado de otro
  return r;
}

module.exports = { lanzar, leer, ejecucionDe };
