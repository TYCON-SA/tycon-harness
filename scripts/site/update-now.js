'use strict';
/**
 * update-now.js — «Actualizar ahora»: quien mantiene el sitio lanza desde el Inicio el mismo nocturno que lo actualiza,
 * en vez de esperar a la noche, y ve cómo terminó esa ejecución.
 *
 * Se prende con `SITE_UPDATE_PIPELINE=<número>`: el pipeline del nocturno del sitio, en el proyecto del repo de
 * operaciones. Llama con la identidad administrada del sitio, nunca con una clave guardada. Lo de cada plataforma vive en
 * su conector (`integrations/<conector>/scripts/site-update-run.js`): una plataforma sin ese archivo no muestra el botón.
 *
 * Lo último que se lanzó queda en `SITE_DATA_DIR/update-now.json`: el sitio se reinicia con la imagen nueva y, al
 * volver, sigue mostrando cómo terminó.
 *
 * `crearActualizarAhora({ cfg, remote, pipeline, token, conector, ahora, log })` →
 *   `disponible` · `estado()` (sincrónico: lo último sabido, o null) · `mirar()` (lee la ejecución en curso, cada 20 s como
 *   máximo; nunca rechaza) · `lanzar(correo)` → `{ ok, motivo? }`.
 */
const fs = require('fs');
const path = require('path');

const ENTRE_LECTURAS_MS = 20000;
// lo lanzado se muestra un día: después ya no es noticia
const SE_MUESTRA_MS = 24 * 3600 * 1000;

/** El módulo del conector de la plataforma del repo de operaciones, o null si esa plataforma no lo trae. */
function conectorDe(remote) {
  if (!remote || !remote.platform) return null;
  try {
    const nombre = require('../lib/team-repos.js').connectorOf(remote.platform);
    if (!nombre) return null;
    const m = require('../lib/integrations.js').find(nombre, { kind: 'platform', dir: path.join(__dirname, '..', '..', 'integrations') });
    if (!m) return null;
    const archivo = path.join(m.dir, 'scripts', 'site-update-run.js');
    return fs.existsSync(archivo) ? require(archivo) : null;
  } catch { return null; }
}

/** El token de la identidad administrada para el repo de operaciones, de la nube que lo da (cloud/). */
async function tokenDeLaIdentidad() {
  let nubes = [];
  try { nubes = require('./sources.js').nubes(); } catch { nubes = []; }
  const nube = nubes.find((n) => typeof n.tokenParaRepo === 'function');
  if (!nube) return { motivo: 'esta plataforma no da una identidad administrada' };
  const t = await nube.tokenParaRepo();
  return t && t.token ? { token: t.token } : { motivo: (t && t.motivo) || 'la identidad administrada no dio un token' };
}

function crearActualizarAhora({ cfg = {}, remote = null, pipeline = null, token = tokenDeLaIdentidad, conector, ahora = Date.now, log = () => {} } = {}) {
  const def = Number.isInteger(pipeline) ? pipeline : null;
  const con = conector === undefined ? conectorDe(remote) : conector;
  const disponible = Boolean(def && con && remote && remote.org && remote.project);
  const archivo = cfg.dataDir ? path.join(cfg.dataDir, 'update-now.json') : null;
  let ultimo = null;
  if (archivo) { try { ultimo = JSON.parse(fs.readFileSync(archivo, 'utf8')); } catch { ultimo = null; } }
  if (!ultimo || typeof ultimo !== 'object' || !Number.isInteger(ultimo.desde)) ultimo = null;
  let leyendo = null;
  let leido = 0;

  const guardar = () => {
    if (!archivo) return;
    try { fs.writeFileSync(`${archivo}.tmp`, `${JSON.stringify(ultimo)}\n`); fs.renameSync(`${archivo}.tmp`, archivo); } catch (e) { log(`actualizar ahora: no se pudo guardar lo lanzado (${e.code || e.message})`); }
  };
  const datos = () => ({ org: remote.org, project: remote.project, definicion: def });

  return {
    disponible,
    pipeline: def,
    /** Lo último lanzado, si es de las últimas 24 horas: `{ estado, quien, desde, enlace, motivo }`. */
    estado() {
      if (!disponible || !ultimo || ahora() - ultimo.desde > SE_MUESTRA_MS) return null;
      return { ...ultimo };
    },
    /** Lee la ejecución en curso (de fondo: la página muestra lo sabido hasta ahí). */
    mirar() {
      if (!disponible || !ultimo || ultimo.estado !== 'en_curso' || !Number.isInteger(ultimo.ejecucion) || leyendo) return leyendo;
      if (ahora() - leido < ENTRE_LECTURAS_MS) return null;
      leido = ahora();
      leyendo = (async () => {
        try {
          const t = await token();
          if (!t.token) { log(`actualizar ahora: no se pudo leer la ejecución ${ultimo.ejecucion} (${t.motivo})`); return; }
          const r = await con.leer({ ...datos(), ejecucion: ultimo.ejecucion, bearer: t.token });
          if (!r.ok) { log(`actualizar ahora: no se pudo leer la ejecución ${ultimo.ejecucion} (${r.motivo})`); return; }
          if (r.ejecucion.estado !== ultimo.estado) {
            ultimo = { ...ultimo, estado: r.ejecucion.estado, enlace: r.ejecucion.enlace || ultimo.enlace };
            guardar();
            log(`actualizar ahora: la ejecución ${ultimo.ejecucion} terminó: ${ultimo.estado}`);
          }
        } catch (e) { log(`actualizar ahora: no se pudo leer la ejecución (${(e && e.message) || e})`); } finally { leyendo = null; }
      })();
      return leyendo;
    },
    /** Lanza el nocturno. Uno a la vez: con uno en curso, no lanza otro. */
    async lanzar(quien) {
      if (!disponible) return { ok: false, codigo: 'no_disponible' };
      if (ultimo && ultimo.estado === 'en_curso' && ahora() - ultimo.desde < SE_MUESTRA_MS) return { ok: false, codigo: 'en_curso' };
      const t = await token();
      if (!t.token) {
        log(`actualizar ahora: ${quien} lo pidió y no se lanzó (${t.motivo})`);
        ultimo = { estado: 'no_se_lanzo', quien, desde: ahora(), motivo: 'sin_identidad' };
        guardar();
        return { ok: false, codigo: 'sin_identidad' };
      }
      const r = await con.lanzar({ ...datos(), bearer: t.token });
      if (!r.ok) {
        log(`actualizar ahora: ${quien} lo pidió y no se lanzó (${r.motivo})`);
        ultimo = { estado: 'no_se_lanzo', quien, desde: ahora(), motivo: r.codigo };
        guardar();
        return { ok: false, codigo: r.codigo };
      }
      ultimo = { estado: r.ejecucion.estado, ejecucion: r.ejecucion.id, enlace: r.ejecucion.enlace, quien, desde: ahora() };
      leido = ahora();
      guardar();
      log(`actualizar ahora: ${quien} lanzó el nocturno del sitio (ejecución ${r.ejecucion.id})`);
      return { ok: true };
    },
  };
}

module.exports = { crearActualizarAhora, conectorDe, SE_MUESTRA_MS };
