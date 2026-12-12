#!/usr/bin/env node
'use strict';
// el piso de Node: con uno viejo, este guion se vuelve a lanzar con el Node del arnés o lo dice en una línea
if (require.main === module) { try { require('../../lib/node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
if (require.main === module) try { require('../../lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
/*
 * my-assigned.js — LO ASIGNADO A LA PERSONA DE ESTA MÁQUINA, LEÍDO CON SU PROPIO TOKEN.
 *
 * La máquina de cada dev pide a la capa de plataforma `assigned.list` con `{ mine: true }`: lo asignado a la persona del
 * token, en toda la plataforma de los pedidos de trabajo que elige el perfil (`integrations.platform.workItems`). Lo
 * deja en `<estado>/office/my-assigned.json`, que lee la oficina local («asignada a vos» en las historias) y que el
 * proceso de la oficina manda al sitio de la organización (mensaje `asignados`). La consulta de cada noche queda de
 * respaldo, para quien tiene la máquina apagada.
 *
 * QUÉ ESCRIBE (lista blanca, la misma de la noche): `{ v: 1, estado, motivo, plataforma, medido_en, recortado, pedidos }`;
 * por pedido `id` (texto, hasta 40: el de alguna plataforma tiene letras), `proyecto`, `tipo`, `estado`, `asignado`,
 * `dias_en_estado`, `enlace` (sólo http o https), `dependencias` y `titulo`, con los topes de la noche. Lo que la
 * plataforma no da queda en null (y `dependencias` en false). Nunca el nombre para mostrar, nunca el token.
 *
 * 🔴 No medido no es cero: una falla (sin credencial, red, el tope de pedidos, una página que no volvió, una plataforma
 *    sin `mine`) escribe `estado: no_medido` con `motivo`, el código del contrato (REASONS de la capa), sin `pedidos`, y
 *    la última lista buena en `ultimo_medido`. El texto del «no» queda en `nota`, limpio, y no sale de la máquina. Una
 *    lista vacía con `estado: medido` quiere decir «no tenés nada asignado».
 *
 * EL INTERRUPTOR. `assigned.live: off` en el perfil del equipo lo apaga para toda la organización y la máquina no lo
 * puede prender (se lee del perfil mismo); el archivo de la máquina sólo puede apagarlo, y `TYCON_ASSIGNED_LIVE=0`
 * también. Apagado, no consulta, no escribe y el archivo que quedó de antes no se usa.
 *
 * Una plataforma que lee su espacio de trabajo del `.tycon/work-items.yaml` de un repo recibe la carpeta de trabajo
 * reciente de la persona que lo tiene (las de sus sesiones de los últimos 7 días); sin ninguna, contesta que no sabe el
 * espacio y queda no medido. Las otras plataformas no la usan.
 *
 * USO   node scripts/tools/office/my-assigned.js --refresh
 * SALIDA 0 medido o apagado · 1 no medido (el archivo lo dice) · 2 uso
 * Casos: scripts/tests/office-my-assigned.test.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..', '..');
const { stateDir } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));

const MIN = 60 * 1000;
const DEFAULT_MINUTES = 5;
const GAP_MS = 60 * 1000;
const MAX_WAIT_MS = 60 * MIN;
// lo que la oficina local usa: una lista de más de un día ya no dice nada de hoy
const FRESH_MS = 24 * 3600 * 1000;
const MAX_ROWS = 500;
const TITLE = 120;
const LINK = 500;
const WORK_DAYS = 7;

const fileOf = (sdir) => path.join(sdir, 'office', 'my-assigned.json');
// el árbol del equipo: el nombrado, o el de la capa de plataforma (desde una copia de trabajo, el instalado: T-943)
const treeOf = (env, tree) => (tree ? path.resolve(tree) : require(path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js')).teamTree({ env: env || process.env }));
const config = () => require(path.join(ROOT, 'scripts', 'lib', 'tycon-config.js'));

/** Prendida o apagada: `{ on, porque }`. Un perfil que no se lee no deja saber si la organización la apagó: apagada. */
function liveSwitch({ env = process.env, home = os.homedir(), tree } = {}) {
  if (String(env.TYCON_ASSIGNED_LIVE || '').trim() === '0') return { on: false, porque: 'TYCON_ASSIGNED_LIVE=0 en esta máquina' };
  const C = config();
  const arnes = treeOf(env, tree);
  // el apagado de la organización se lee también del perfil del árbol del arnés, sin TYCON_PROFILE: una variable de la
  // máquina (TYCON_PROFILE=0, u otro archivo) no puede prenderlo donde la organización lo apagó (AC 11)
  const delArbol = C.perfilDelArbol(arnes);
  let docArbol = null;
  try { docArbol = JSON.parse(fs.readFileSync(delArbol.ruta, 'utf8')); } catch (e) {
    if (e && e.code !== 'ENOENT') return { on: false, porque: 'el perfil del equipo no se pudo leer' };
  }
  if (docArbol && docArbol.assigned && typeof docArbol.assigned === 'object' && docArbol.assigned.live === 'off') return { on: false, porque: 'assigned.live: off en el perfil del equipo' };
  const perfil = C.leerPerfil({ arnes, home, env });
  if (perfil.estado === 'roto') return { on: false, porque: 'el perfil del equipo no se pudo leer' };
  if (perfil.entradas.some((e) => e.ruta === 'assigned.live' && e.valor === 'off')) return { on: false, porque: 'assigned.live: off en el perfil del equipo' };
  let cfg;
  try { cfg = C.cargar({ env, home, arnes }); } catch { return { on: false, porque: 'la configuración de esta máquina no se pudo leer' }; }
  const v = cfg.valores && cfg.valores.assigned ? cfg.valores.assigned.live : null;
  if (v === 'off') return { on: false, porque: 'assigned.live: off en esta máquina' };
  return { on: true, porque: null };
}

/** Cada cuántos minutos se consulta: la variable, el archivo de la máquina, el perfil (el orden de siempre); sin valor, 5. */
function everyMinutes({ env = process.env, home = os.homedir(), tree } = {}) {
  let cfg;
  try { cfg = config().cargar({ env, home, arnes: treeOf(env, tree) }); } catch { return DEFAULT_MINUTES; }
  const n = cfg.valores && cfg.valores.assigned ? cfg.valores.assigned.every_minutes : null;
  return Number.isInteger(n) && n >= 1 ? n : DEFAULT_MINUTES;
}

const positive = (v) => { const n = Number(v); return v !== undefined && v !== '' && Number.isFinite(n) && n > 0 ? n : null; };
/** Los relojes de la consulta: el intervalo y el plazo entre dos. Las variables de prueba valen sólo con TYCON_OFFICE_TEST=1. */
function timings(env, minutes) {
  const testing = env && env.TYCON_OFFICE_TEST === '1';
  const every = testing && positive(env.TYCON_OFFICE_ASSIGNED_MS) ? positive(env.TYCON_OFFICE_ASSIGNED_MS) : Math.max(1, Number.isFinite(minutes) ? minutes : DEFAULT_MINUTES) * MIN;
  const gap = testing && positive(env.TYCON_OFFICE_ASSIGNED_GAP_MS) ? positive(env.TYCON_OFFICE_ASSIGNED_GAP_MS) : GAP_MS;
  return { everyMs: every, gapMs: gap };
}

/**
 * La espera hasta la próxima consulta: tras una buena, el intervalo; tras una falla, el doble de la espera anterior (la
 * primera, el doble del intervalo), con tope de 60 minutos y nunca menos que el intervalo.
 */
function nextWait({ everyMs, prevWaitMs, ok }) {
  if (ok) return everyMs;
  const base = Number.isFinite(prevWaitMs) && prevWaitMs > 0 ? prevWaitMs : everyMs;
  return Math.max(everyMs, Math.min(2 * base, MAX_WAIT_MS));
}

const oneLine = (s, n) => (typeof s === 'string' ? (s.replace(/\s+/g, ' ').trim().slice(0, n) || null) : null);
function httpLink(s) {
  if (typeof s !== 'string' || s.length > LINK) return null;
  try { const u = new URL(s); return u.protocol === 'http:' || u.protocol === 'https:' ? s : null; } catch { return null; }
}

/** Las filas del conector, en la lista blanca. Una fila sin id no entra. `{ pedidos, recortado }`. */
function normalize(rows) {
  const out = [];
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || typeof r !== 'object') continue;
    const id = (typeof r.id === 'number' && Number.isFinite(r.id)) || typeof r.id === 'string' ? String(r.id).trim().slice(0, 40) : '';
    if (!id) continue;
    out.push({
      id,
      proyecto: oneLine(r.proyecto, TITLE),
      tipo: oneLine(r.tipo, 40),
      estado: oneLine(r.estado, 40),
      asignado: typeof r.asignado === 'string' && r.asignado.trim() ? r.asignado.trim().toLowerCase().slice(0, 200) : null,
      dias_en_estado: Number.isInteger(r.dias_en_estado) && r.dias_en_estado >= 0 ? r.dias_en_estado : null,
      enlace: httpLink(r.enlace),
      dependencias: r.dependencias === true,
      titulo: oneLine(r.titulo, TITLE),
    });
  }
  return { pedidos: out.slice(0, MAX_ROWS), recortado: out.length > MAX_ROWS };
}

/** El archivo tal cual, o null. */
function readFile(sdir) {
  try { const d = JSON.parse(fs.readFileSync(fileOf(sdir), 'utf8')); return d && typeof d === 'object' && !Array.isArray(d) ? d : null; } catch { return null; }
}

/** La lista que usa la oficina local: medida, de las últimas 24 horas y con la pieza prendida; si no, null. */
function readMine(sdir, { env = process.env, home = os.homedir(), tree, now = Date.now() } = {}) {
  if (!liveSwitch({ env, home, tree }).on) return null;
  const d = readFile(sdir);
  if (!d || d.estado !== 'medido' || !Array.isArray(d.pedidos)) return null;
  const at = Date.parse(d.medido_en);
  if (!Number.isFinite(at) || now - at > FRESH_MS || at - now > FRESH_MS) return null;
  return d;
}

/** Lo que viaja al sitio: sin el detalle del «no» ni la última lista buena, que son de la máquina. */
function forSite(doc) {
  if (!doc || typeof doc !== 'object') return null;
  const { nota, ultimo_medido: ultimo, ...rest } = doc;
  void nota; void ultimo;
  return rest;
}

/**
 * La carpeta de trabajo reciente de la persona con `.tycon/work-items.yaml` (la que lee algún conector): `{ dir, varios }`.
 * `dir` es la primera en orden, o null. `varios` es true si hay otras con un work-items.yaml distinto (otro espacio de
 * trabajo u otra organización): la consulta lee sólo el de `dir`, así que la lista puede estar incompleta.
 */
function workRepo(home, now) {
  let folders = [];
  try { folders = [...require('./project-stories.js').sessionFolders(home, now - WORK_DAYS * 24 * 3600 * 1000)]; } catch { return { dir: null, varios: false }; }
  const conArchivo = [];
  for (const f of folders) {
    try { conArchivo.push({ f, texto: fs.readFileSync(path.join(f, '.tycon', 'work-items.yaml'), 'utf8').trim() }); } catch { /* sin el archivo */ }
  }
  conArchivo.sort((a, b) => (a.f < b.f ? -1 : a.f > b.f ? 1 : 0));
  if (!conArchivo.length) return { dir: null, varios: false };
  return { dir: conArchivo[0].f, varios: new Set(conArchivo.map((x) => x.texto)).size > 1 };
}

function write(sdir, doc) {
  const dir = path.join(sdir, 'office');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = fileOf(sdir);
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify(doc, null, 1)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

/**
 * Una consulta: pide lo asignado y escribe el archivo. Devuelve el documento escrito, o `{ apagado: true, porque }` sin
 * escribir nada. `platform` (para las pruebas): `{ choose(op), run(op, args) }`; por defecto, la capa de plataforma.
 */
async function refresh({ sdir = stateDir(os.homedir()), env = process.env, home = os.homedir(), tree, now = Date.now(), platform = null } = {}) {
  const sw = liveSwitch({ env, home, tree });
  if (!sw.on) return { apagado: true, porque: sw.porque };
  const P = require(path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js'));
  const { REASONS } = require(path.join(ROOT, 'scripts', 'lib', 'platform', 'contract.js'));
  const opts = { env, tree: treeOf(env, tree) };
  const plat = platform || { choose: (op) => P.choose(op, opts), run: (op, args) => P.run(op, args, opts) };
  const c = plat.choose('assigned.list');
  const plataforma = c && c.ok && c.value ? String(c.value.connector) : null;
  const trabajo = workRepo(home, now);
  let r;
  try {
    r = c && c.ok ? await plat.run('assigned.list', { mine: true, repoDir: trabajo.dir || undefined }) : c;
  } catch (e) {
    r = { ok: false, reason: 'no_medido', detail: `la lectura falló: ${(e && e.message) || e}` };
  }
  const medido_en = new Date(now).toISOString();
  const previo = readFile(sdir);
  let doc;
  if (r && r.ok === true && Array.isArray(r.value)) {
    const { pedidos, recortado } = normalize(r.value);
    // con carpetas de dos espacios de trabajo se leyó uno solo: la lista va como recortada, así no reemplaza la de la
    // noche ni dice «no está asignada a vos»
    doc = { v: 1, estado: 'medido', motivo: null, plataforma, medido_en, recortado: recortado || trabajo.varios, pedidos };
  } else {
    const motivo = r && r.ok === false && REASONS.includes(r.reason) ? r.reason : 'no_medido';
    const nota = P.limpiar(r && r.ok === false ? r.detail : 'la plataforma no contestó una lista') || null;
    const ultimo = previo && previo.estado === 'medido' && Array.isArray(previo.pedidos) ? { medido_en: previo.medido_en, plataforma: previo.plataforma, pedidos: previo.pedidos }
      : (previo && previo.ultimo_medido && typeof previo.ultimo_medido === 'object' ? previo.ultimo_medido : null);
    doc = { v: 1, estado: 'no_medido', motivo, plataforma, medido_en, recortado: false, nota, ...(ultimo ? { ultimo_medido: ultimo } : {}) };
  }
  write(sdir, doc);
  return doc;
}

async function main(argv) {
  if (argv[0] !== '--refresh' || argv.length !== 1) { process.stderr.write('uso: my-assigned.js --refresh\n'); return 2; }
  const doc = await refresh();
  if (doc.apagado) { process.stdout.write(`lo asignado en vivo está apagado: ${doc.porque}\n`); return 0; }
  if (doc.estado === 'medido') { process.stdout.write(`lo asignado: ${doc.pedidos.length} ${doc.pedidos.length === 1 ? 'pedido' : 'pedidos'} de ${doc.plataforma}\n`); return 0; }
  // sólo el código: el detalle es de la máquina y queda en el archivo, limpio
  process.stderr.write(`lo asignado: no medido (${doc.motivo})\n`);
  return 1;
}

if (require.main === module) main(process.argv.slice(2)).then((code) => process.exit(code), (e) => { process.stderr.write(`lo asignado: no se pudo leer (${(e && e.code) || 'error'})\n`); process.exit(1); });

module.exports = { fileOf, liveSwitch, everyMinutes, timings, normalize, readFile, readMine, forSite, refresh, schedule: { nextWait }, GAP_MS, DEFAULT_MINUTES };
