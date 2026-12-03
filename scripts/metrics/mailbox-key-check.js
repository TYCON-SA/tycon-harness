'use strict';
/**
 * mailbox-key-check.js — ¿esta llave del buzón de las máquinas sólo crea?
 *
 * La llave con que las máquinas suben sus ejecuciones al buzón (scripts/metrics/corridas-buzon.json) tiene que poder
 * crear y nada más: con una llave que lee, lista o borra, cualquier máquina vería o borraría las ejecuciones de las
 * demás. La subida ya la prueba antes de cada tanda; el sitio, antes de proponer una llave nueva al perfil del equipo.
 * Las dos usan las mismas piezas: la forma (upload-runs.js `validarLlaveLeida`, o el `validarLlave` del conector), la
 * negativa de la SAS de Azure (`negativaDeLaLlave`) y el listado y la lectura de prueba del conector de GCS. Acá se suma
 * lo que el sitio necesita además: la misma prueba contra la nube para Azure (listar, leer y borrar un nombre que no
 * existe tienen que dar 403) y el borrado de prueba en GCS. Nada de esto sube, lee ni borra algo que exista.
 *
 *   validarForma(llave) → { ok: true, cfg } · { ok: false, estado, motivo } (sin red)
 *   probarLlave(llave, { urlBase, timeoutMs, maquina }) → { ok: true, cfg } · { ok: false, estado, motivo }
 *
 * Lo que la prueba NO ve: que la llave pueda crear (se probaría escribiendo en el depósito; lo confirma la primera
 * subida de una máquina), y en Azure los permisos de la política guardada para pisar un blob que ya está (la subida
 * lo mira con `--check-create-only`). `maquina`: la carpeta de una máquina, para probar la lectura por prefijo.
 *
 * `estado`: config_ilegible · llave_con_lectura · llave_con_escritura · llave_con_borrado · llave_invalida · sin_red ·
 * servicio_fallo · otro. Ningún motivo trae el secreto: los que vienen de otras piezas se tapan igual, por las dudas.
 * `urlBase` reemplaza el host de la nube (las pruebas).
 */
const crypto = require('crypto');
const http = require('http');
const https = require('https');
const path = require('path');

const UR = require('./upload-runs.js');

const CAMPOS_AZURE = ['cuenta', 'contenedor', 'sas', 'vence'];
const TAPA = '••••';

/** El texto con cada secreto tapado. */
function tapar(texto, secretos) {
  let s = String(texto == null ? '' : texto);
  for (const x of secretos) if (typeof x === 'string' && x.length >= 4) s = s.split(x).join(TAPA);
  return s;
}

/** Los valores secretos de una llave, en el orden en que pueden aparecer. */
function secretosDe(llave) {
  if (!llave || typeof llave !== 'object') return [];
  const out = [];
  for (const k of ['secret', 'sas']) {
    if (typeof llave[k] !== 'string' || !llave[k].trim()) continue;
    out.push(llave[k], llave[k].trim(), llave[k].trim().replace(/^\?/, ''));
    // la firma de una SAS sola también es el secreto
    const sig = new URLSearchParams(llave[k].trim().replace(/^\?/, '')).get('sig');
    if (sig) out.push(sig, encodeURIComponent(sig));
  }
  return out;
}

function pedir(url, { metodo = 'GET', timeoutMs = 30000 } = {}) {
  return new Promise((resolve) => {
    let u;
    try { u = new URL(url); } catch (e) { resolve({ error: e }); return; }
    const mod = u.protocol === 'http:' ? http : https;
    const req = mod.request(u, { method: metodo, headers: { 'x-ms-version': '2021-08-06', 'content-length': '0' } }, (res) => {
      const trozos = [];
      let largo = 0;
      res.on('data', (c) => { if (largo < 64 * 1024) { trozos.push(c); largo += c.length; } });
      res.on('end', () => {
        const cuerpo = Buffer.concat(trozos).toString('utf8');
        const codigo = res.headers['x-ms-error-code'] || (cuerpo.match(/<Code>([^<]*)<\/Code>/) || [])[1] || null;
        resolve({ status: res.statusCode, codigo });
      });
      res.on('error', (e) => resolve({ error: e }));
    });
    req.setTimeout(timeoutMs, () => req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })));
    req.on('error', (e) => resolve({ error: e }));
    req.end();
  });
}

/**
 * La prueba contra la nube de una SAS de Azure ya validada: listar el contenedor, leer y borrar un nombre que no existe.
 * La SAS que sólo crea contesta 403 AuthorizationPermissionMismatch a los tres.
 */
async function probarAzure(cfg, { urlBase = null, timeoutMs = 30000 } = {}) {
  const base = String(urlBase || UR.urlBase(cfg)).replace(/\/+$/, '');
  const cont = encodeURIComponent(cfg.contenedor);
  const azar = `tycon-sonda-${crypto.randomBytes(8).toString('hex')}`;
  const pruebas = [
    ['listar', 'GET', `${base}/${cont}?restype=container&comp=list&maxresults=1&${cfg.sas}`, 'llave_con_lectura', 'listar el contenedor'],
    ['leer', 'GET', `${base}/${cont}/${azar}?${cfg.sas}`, 'llave_con_lectura', 'leer blobs por su nombre'],
    ['borrar', 'DELETE', `${base}/${cont}/${azar}?${cfg.sas}`, 'llave_con_borrado', 'borrar blobs'],
  ];
  for (const [, metodo, url, siPuede, que] of pruebas) {
    const r = await pedir(url, { metodo, timeoutMs });
    if (r.error) return { estado: 'sin_red', motivo: `sin red o sin respuesta del buzón al probar la llave (${r.error.code || 'sin código'})` };
    const visto = `${r.status}${r.codigo ? ` ${r.codigo}` : ''}`;
    if (r.status === 403 && r.codigo === 'AuthorizationPermissionMismatch') continue;
    if (r.status === 200 || r.status === 202 || (r.status === 404 && r.codigo === 'BlobNotFound')) {
      return { estado: siPuede, motivo: `la llave del buzón puede ${que} en ${cfg.cuenta}/${cfg.contenedor} (${visto}): sólo se acepta una llave que sólo crea` };
    }
    if (r.status === 404) return { estado: 'llave_invalida', motivo: `el contenedor ${cfg.cuenta}/${cfg.contenedor} no existe o la llave no lo ve (${visto})` };
    if (r.status === 401 || r.status === 403) return { estado: 'llave_invalida', motivo: `el buzón rechazó la llave (${visto}): vencida, revocada o inválida` };
    if (r.status >= 500 || r.status === 429 || r.status === 408) return { estado: 'servicio_fallo', motivo: `el servicio del buzón falló al probar la llave (${visto})` };
    return { estado: 'otro', motivo: `el buzón contestó ${visto} al probar la llave` };
  }
  return null;
}

/** La misma prueba para una llave gcs ya validada: el listado y la lectura de la subida, y el borrado de prueba. */
async function probarGcs(conector, cfg, { urlBase = null, maquina = null } = {}) {
  const almacen = conector.almacenDeSubida(cfg, { urlBase });
  // con la carpeta de una máquina, la lectura de prueba va también bajo ella: así se ve una lectura dada por prefijo
  for (const prueba of [() => almacen.probarListado({ maquina }), () => almacen.probarBorrado()]) {
    const r = await prueba();
    if (!r || !r.ok) return { estado: (r && r.estado) || 'otro', motivo: (r && r.motivo) || 'la prueba de la llave no contestó' };
  }
  return null;
}

/**
 * La forma de la llave, sin salir a la red: `{ ok: true, cfg, conector }` (`conector` null con Azure) o
 * `{ ok: false, estado, motivo }`. Con Azure incluye la negativa de la SAS (permisos propios de más, sin política).
 */
function validarForma(llave) {
  const secretos = secretosDe(llave);
  const no = (r) => ({ ok: false, estado: r.estado || 'otro', motivo: tapar(r.motivo || 'la llave no se aceptó', secretos) });
  if (!llave || typeof llave !== 'object' || Array.isArray(llave)) return no({ estado: 'config_ilegible', motivo: 'la llave no es un objeto' });
  const provider = llave.provider;
  if (provider !== undefined && provider !== 'azure-blob') {
    let conector = null;
    try { conector = require(path.join(__dirname, '..', 'lib', 'integrations.js')).mailboxConnector(provider); } catch (_) { conector = null; }
    if (!conector || typeof conector.validarLlave !== 'function' || typeof conector.almacenDeSubida !== 'function') {
      return no({ estado: 'config_ilegible', motivo: 'ningún conector de buzón atiende ese proveedor' });
    }
    const v = conector.validarLlave(llave, 'la llave');
    return v.cfg ? { ok: true, cfg: v.cfg, conector } : no(v);
  }
  const v = UR.validarLlaveLeida(llave, CAMPOS_AZURE, 'la llave');
  if (!v.cfg) return no(v);
  const negativa = UR.negativaDeLaLlave(v.cfg.sas);
  return negativa ? no(negativa) : { ok: true, cfg: v.cfg, conector: null };
}

/** ¿La llave sólo crea? Valida la forma y la prueba contra la nube. Nunca rechaza. */
async function probarLlave(llave, { urlBase = null, timeoutMs = 30000, maquina = null } = {}) {
  const secretos = secretosDe(llave);
  const no = (r) => ({ ok: false, estado: r.estado || 'otro', motivo: tapar(r.motivo || 'la llave no se aceptó', secretos) });
  try {
    const f = validarForma(llave);
    if (!f.ok) return f;
    const r = f.conector ? await probarGcs(f.conector, f.cfg, { urlBase, maquina }) : await probarAzure(f.cfg, { urlBase, timeoutMs });
    return r ? no(r) : { ok: true, cfg: f.cfg };
  } catch (e) {
    return no({ estado: 'otro', motivo: `la prueba de la llave falló (${(e && (e.code || e.name)) || 'error'})` });
  }
}

// ── la llave del formulario del sitio (Configuración → el depósito de las ejecuciones) ──

/** Los pasos para rotar la llave, si el archivo de hoy no trae los suyos. */
const ROTAR = Object.freeze({
  gcs: 'crear una clave HMAC nueva, cargarla desde el sitio (Configuración → El depósito de las ejecuciones) y desactivar la vieja',
  azure: 'crear una SAS nueva de sólo crear sobre la misma política, cargarla desde el sitio (Configuración → El depósito de las ejecuciones) y revocar la vieja',
});

/**
 * La llave que se propone, sobre la de hoy (`actual`, el objeto del archivo o null): lo del formulario (`body`), y del
 * archivo lo que el formulario no trae (tenant, grupo, los pasos para rotar). `hoy` (AAAA-MM-DD) va en `cambiada`.
 */
function formarLlave(body, actual, hoy) {
  const t = (v) => (typeof v === 'string' ? v.trim() : '');
  const gcs = body && body.provider === 'gcs';
  const base = actual && typeof actual === 'object' && !Array.isArray(actual) && ((actual.provider === 'gcs') === gcs) ? actual : {};
  if (gcs) {
    return { provider: 'gcs', bucket: t(body.bucket), accessId: t(body.accessId), secret: t(body.secret), vence: t(body.vence), rotar: base.rotar || ROTAR.gcs, cambiada: hoy };
  }
  const { provider: _p, ...resto } = base;
  const llave = { ...resto, cuenta: t(body && body.cuenta), contenedor: t(body && body.contenedor), sas: t(body && body.sas).replace(/^\?/, ''), vence: t(body && body.vence), rotar: resto.rotar || ROTAR.azure, cambiada: hoy };
  if (t(body && body.politica)) llave.politica = t(body.politica);
  return llave;
}

/** Lo que se puede mostrar de la llave de hoy: dónde está, cuándo vence y cuándo se cargó. Nunca el secreto ni el id. */
function vistaDeLlave(doc) {
  if (!doc || typeof doc !== 'object') return { provider: null, bucket: null, cuenta: null, contenedor: null, politica: null, vence: null, cambiada: null };
  const gcs = doc.provider === 'gcs';
  // sólo un valor con la forma de su campo: un secreto puesto por error en otro campo no llega a la pantalla
  const conForma = (v, re) => (typeof v === 'string' && re.test(v.trim()) ? v.trim() : null);
  const FECHA = /^\d{4}-\d{2}-\d{2}$/;
  return {
    provider: gcs ? 'gcs' : 'azure-blob', bucket: gcs ? conForma(doc.bucket, /^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$/) : null,
    cuenta: gcs ? null : conForma(doc.cuenta, /^[a-z0-9]{3,24}$/), contenedor: gcs ? null : conForma(doc.contenedor, /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/),
    politica: gcs ? null : conForma(doc.politica, /^[A-Za-z0-9._-]{1,64}$/), vence: conForma(doc.vence, FECHA), cambiada: conForma(doc.cambiada, FECHA),
  };
}

/** La llave con el secreto tapado: lo que muestra la vista previa. */
function llaveTapada(llave) {
  const out = { ...llave };
  for (const k of ['secret', 'sas']) if (out[k] !== undefined) out[k] = TAPA;
  return out;
}

module.exports = { probarLlave, validarForma, formarLlave, vistaDeLlave, llaveTapada, secretosDe, tapar, TAPA };
