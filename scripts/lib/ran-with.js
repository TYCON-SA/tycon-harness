#!/usr/bin/env node
'use strict';
/**
 * ran-with.js — «Corrió con»: con qué versión del arnés y con qué configuración arrancó una ejecución.
 *
 * Por qué existe. Cuando una ejecución sale rara, la primera pregunta es si corrió con un freno o una regla vieja. Hay
 * máquinas atrasadas y, sin esto, no se ve ejecución por ejecución. La idea es el «Ran with» de Kojo (xavidop/kojo):
 * la revisión de cada objeto de configuración vigente al arrancar, con la marca de lo que cambió desde entonces.
 *
 * Qué anota (`capture`), cuatro objetos, cada uno con `estado` («medido», «sin_archivo», «sin_perfil» o «no_medido»
 * con su `motivo`; nunca vacío):
 *   · `harness`: la versión del arnés que corre (`version`, el número publicado; null en un clon), el commit del árbol que
 *     corre (`commit`, 7 letras), la forma (`forma`: «bajada» o «clon») y, del estado de instalación, `modo`, `canal` y
 *     `origen`;
 *   · `team`: el perfil del equipo apilado (`nombre` y `commit`, 7 letras), o «sin_perfil»;
 *   · `config`: la huella de la configuración local de la máquina (sha256 del archivo, 12 letras), o «sin_archivo».
 *     Viaja la huella, nunca el contenido: el archivo trae rutas de la máquina;
 *   · `modes`: los modos de trabajo activos (`activos`, sus ids), el predeterminado y la huella de sus definiciones.
 *
 * Nunca tira ni frena: cada objeto que no se pudo leer queda «no_medido» con su motivo, y el resto se anota igual.
 * Se lee lo que CORRE (el árbol de este archivo), no lo último bajado: con una versión nueva bajada a medias, la
 * ejecución anota la que la está corriendo.
 *
 * `differences(antes, ahora)` dice qué objetos cambiaron entre dos anotaciones: lo usa la vista de Ejecuciones para la
 * marca «cambió desde» (lo anotado por una ejecución contra lo último anotado en su máquina). Un objeto sin medir de
 * un lado no cuenta como cambio: no se sabe.
 *
 * Línea de comandos: `node scripts/lib/ran-with.js` imprime la anotación de esta máquina (JSON). Sale 0.
 * Ambiente: HOME (la casa de la máquina, para el estado y la configuración).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { gitOrThrow } = require('./clean-git-env.js');

const ROOT = path.join(__dirname, '..', '..');
const OBJECTS = Object.freeze(['harness', 'team', 'config', 'modes']);
const RELEASE_MANIFEST = '.tycon-release.json';

const sha7 = (s) => (typeof s === 'string' && /^[0-9a-f]{7,40}$/i.test(s) ? s.slice(0, 7).toLowerCase() : null);
const huella = (texto) => crypto.createHash('sha256').update(texto).digest('hex').slice(0, 12);
const noMedido = (motivo) => ({ estado: 'no_medido', motivo });
const mensaje = (e) => (e && (e.code || e.message)) || String(e);

/** El estado de instalación de la máquina, sin tirar: `{ status, state, reason }` (scripts/setup/harness/state.js). */
function leerEstado(home) {
  try { return require(path.join(ROOT, 'scripts', 'setup', 'harness', 'state.js')).read(home); } catch (e) {
    return { status: 'broken', state: null, reason: `no pude cargar la pieza del estado (${mensaje(e)})` };
  }
}

/** El manifiesto de una versión bajada (`{ version, commit }`), o null en un clon. */
function manifiesto(tree) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(tree, RELEASE_MANIFEST), 'utf8'));
    if (!j || typeof j !== 'object') return null;
    return { version: typeof j.version === 'string' ? j.version : null, commit: typeof j.commit === 'string' ? j.commit : null };
  } catch (_e) { return null; }
}

function commitDelClon(tree) {
  // sin árbol, null: sin `-C`, git contestaría por la carpeta del proceso
  if (typeof tree !== 'string') return null;
  try {
    return sha7(gitOrThrow(tree, ['rev-parse', 'HEAD'], { timeout: 5000 }).trim());
  } catch (_e) { return null; }
}

/** El commit del árbol que corre, 7 letras: el del manifiesto de una versión bajada (que no tiene git) o el del clon; null
 *  si no es ninguno de los dos. Lo usan las páginas del tablero para su sello. */
function commitQueCorre(tree = ROOT) {
  const man = manifiesto(tree);
  return (man && sha7(man.commit)) || commitDelClon(tree);
}

function harnessDe(estado, tree) {
  const st = estado.status === 'ok' || estado.status === 'tree_missing' ? estado.state : null;
  const inst = st ? { modo: st.mode || null, canal: st.channel || null, origen: st.source || null } : { modo: null, canal: null, origen: null };
  const man = manifiesto(tree);
  if (man) return { estado: 'medido', version: man.version, commit: sha7(man.commit), forma: 'bajada', ...inst };
  const commit = commitDelClon(tree);
  if (!commit) return noMedido('el árbol que corre no es una versión bajada ni un clon de git legible');
  // en un clon, el número del estado es el de lo instalado: vale sólo si lo que corre ES el árbol instalado y la máquina no
  // está en modo desarrollador (ahí la versión es la del clon, no una publicada)
  const real = (p) => { try { return fs.realpathSync(p); } catch (_e) { return path.resolve(p); } };
  const instalado = st && typeof st.tree === 'string' && real(st.tree) === real(tree);
  const numero = instalado && st.mode !== 'developer' && st.version && typeof st.version.number === 'string' ? st.version.number : null;
  return { estado: 'medido', version: numero, commit, forma: 'clon', ...inst };
}

function teamDe(estado) {
  if (estado.status === 'missing') return { estado: 'sin_perfil' };
  if (!estado.state) return noMedido(`el estado de instalación no se pudo leer: ${estado.reason || estado.status}`);
  const t = estado.state.team;
  if (!t) return { estado: 'sin_perfil' };
  const commit = sha7(t.commit);
  if (!commit) return noMedido('el perfil del equipo está apilado pero sin commit anotado');
  return { estado: 'medido', nombre: typeof t.name === 'string' ? t.name : null, commit };
}

function configDe(home) {
  let file;
  try { file = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js')).configFile(home); } catch (e) {
    return noMedido(`no pude ubicar la configuración local (${mensaje(e)})`);
  }
  try { return { estado: 'medido', huella: huella(fs.readFileSync(file)) }; } catch (e) {
    if (e && e.code === 'ENOENT') return { estado: 'sin_archivo' };
    return noMedido(`la configuración local no se pudo leer (${mensaje(e)})`);
  }
}

function modesDe(tree) {
  let r;
  try { r = require(path.join(ROOT, 'scripts', 'lib', 'work-modes.js')).readModes({ tree }); } catch (e) {
    return noMedido(`no pude leer los modos de trabajo (${mensaje(e)})`);
  }
  const activos = (r.active || []).map((m) => m.id);
  const def = r.default && typeof r.default === 'object' ? r.default.id : (typeof r.default === 'string' ? r.default : null);
  return { estado: 'medido', activos, predeterminado: def || null, huella: huella(JSON.stringify(r.active || [])), problemas: (r.problems || []).length };
}

/** La anotación «Corrió con» de esta máquina, ahora. Nunca tira. */
function capture({ home = os.homedir(), tree = ROOT, now = new Date() } = {}) {
  const estado = leerEstado(home);
  const out = { at: now.toISOString() };
  const piezas = { harness: () => harnessDe(estado, tree), team: () => teamDe(estado), config: () => configDe(home), modes: () => modesDe(tree) };
  for (const k of OBJECTS) {
    try { out[k] = piezas[k](); } catch (e) { out[k] = noMedido(`falló al leerlo (${mensaje(e)})`); }
  }
  return out;
}

/** Lo que identifica la revisión de cada objeto: dos anotaciones con la misma identidad no cambiaron. */
function identidad(k, o) {
  if (!o || typeof o !== 'object') return null;
  if (k === 'team' && o.estado === 'sin_perfil') return 'sin_perfil';
  if (k === 'config' && o.estado === 'sin_archivo') return 'sin_archivo';
  if (o.estado !== 'medido') return null;
  if (k === 'harness') return `${o.version || ''}@${o.commit || ''}`;
  if (k === 'team') return o.commit || null;
  return o.huella || null;
}

/** Los objetos que cambiaron entre `antes` y `ahora` (en el orden de OBJECTS). Sin medir de un lado: no cuenta. */
function differences(antes, ahora) {
  if (!antes || !ahora || typeof antes !== 'object' || typeof ahora !== 'object') return [];
  return OBJECTS.filter((k) => {
    const a = identidad(k, antes[k]);
    const b = identidad(k, ahora[k]);
    return a !== null && b !== null && a !== b;
  });
}

module.exports = { OBJECTS, capture, commitQueCorre, differences, identidad };

if (require.main === module) {
  process.stdout.write(`${JSON.stringify(capture(), null, 2)}\n`);
}
