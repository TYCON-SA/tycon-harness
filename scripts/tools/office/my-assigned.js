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
 * `dias_en_estado`, `enlace` (sólo http o https), `dependencias` y `titulo`, con los topes de la noche, y `agente: true`
 * sólo en la marcada con la etiqueta «Agente». Lo que la plataforma no da queda en null (y `dependencias` en false).
 * Nunca el nombre para mostrar, nunca el token, nunca las otras etiquetas.
 *
 * 🔴 No medido no es cero: una falla (sin credencial, red, el tope de pedidos, una página que no volvió, una plataforma
 *    sin `mine`) escribe `estado: no_medido` con `motivo`, el código del contrato (REASONS de la capa), sin `pedidos`, y
 *    la última lista buena en `ultimo_medido`. El texto del «no» queda en `nota`, limpio, y no sale de la máquina. Una
 *    lista vacía con `estado: medido` quiere decir «no tenés nada asignado».
 *
 * MÁS DE UNA HERRAMIENTA. La organización puede agregar otras en el perfil (`assigned.also`). La del equipo queda como
 * siempre y cada otra va en `otras`, con la misma forma sin `v`. Una que falla guarda su espera (`proximo` y `espera_ms`,
 * que no viajan) y no frena a las demás.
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
 * SALIDA 0 alguna medida, o apagado · 1 ninguna medida (el archivo lo dice) · 2 uso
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
// las herramientas de más tienen este tiempo entre todas, desde que arranca la lectura: menos que los 5 minutos en que la
// oficina corta el proceso
const MORE_MS = 4 * MIN;
// la oficina no llega siempre al mismo segundo: una espera que vence en menos de esto ya se cumplió
const WAIT_SLACK_MS = 30 * 1000;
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
const { waitTime } = require(path.join(ROOT, 'scripts', 'lib', 'wait-times.js'));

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

/**
 * Los relojes de la consulta: el intervalo y el plazo entre dos. Los tiempos de prueba (`office.assigned_ms` y
 * `office.assigned_gap_ms` en TYCON_WAIT_TIMES) valen sólo con TYCON_OFFICE_TEST=1.
 */
function timings(env, minutes) {
  const testing = Boolean(env) && env.TYCON_OFFICE_TEST === '1';
  const every = Math.max(1, Number.isFinite(minutes) ? minutes : DEFAULT_MINUTES) * MIN;
  return {
    everyMs: testing ? waitTime('office.assigned_ms', every, { env }) : every,
    gapMs: testing ? waitTime('office.assigned_gap_ms', GAP_MS, { env }) : GAP_MS,
  };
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

/** ¿La marcaron con la etiqueta «Agente»? La etiqueta entera, sin mirar mayúsculas. Un pull request no es una tarjeta. */
const marcada = (r) => r.tipo !== 'pull request' && Array.isArray(r.etiquetas) && r.etiquetas.some((e) => typeof e === 'string' && e.trim().toLowerCase() === 'agente');

/**
 * Las filas del conector, en la lista blanca. Una fila sin id no entra. `{ pedidos, recortado }`. De las etiquetas queda
 * sólo `agente: true` en la marcada: las demás pueden nombrar a un cliente. Las marcadas van primero, así un recorte, que
 * corta desde el final, no las deja afuera.
 */
function normalize(rows) {
  const out = [];
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || typeof r !== 'object') continue;
    const id = (typeof r.id === 'number' && Number.isFinite(r.id)) || typeof r.id === 'string' ? String(r.id).trim().slice(0, 40) : '';
    if (!id) continue;
    const host = oneLine(r.host, TITLE);
    out.push({
      id,
      proyecto: oneLine(r.proyecto, TITLE),
      // de qué servidor es, si la herramienta puede tener más de uno: la tarjeta se vuelve a leer ahí. No viaja al sitio
      ...(host ? { host } : {}),
      tipo: oneLine(r.tipo, 40),
      estado: oneLine(r.estado, 40),
      asignado: typeof r.asignado === 'string' && r.asignado.trim() ? r.asignado.trim().toLowerCase().slice(0, 200) : null,
      dias_en_estado: Number.isInteger(r.dias_en_estado) && r.dias_en_estado >= 0 ? r.dias_en_estado : null,
      enlace: httpLink(r.enlace),
      dependencias: r.dependencias === true,
      titulo: oneLine(r.titulo, TITLE),
      ...(marcada(r) ? { agente: true } : {}),
    });
  }
  const primero = [...out.filter((p) => p.agente), ...out.filter((p) => !p.agente)];
  return { pedidos: primero.slice(0, MAX_ROWS), recortado: out.length > MAX_ROWS };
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

/** Lo que viaja al sitio: sin el detalle del «no», la última lista buena ni la espera, que son de la máquina. */
function forSite(doc) {
  if (!doc || typeof doc !== 'object') return null;
  const { nota, ultimo_medido: ultimo, proximo, espera_ms: espera, otras, ...rest } = doc;
  void nota; void ultimo; void proximo; void espera;
  return Array.isArray(otras) ? { ...rest, otras: otras.map(forSite).filter(Boolean) } : rest;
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
 * Las herramientas de más que agregó la organización (`assigned.also`): `{ tools: [{ platform, org?, host? }], unread }`.
 * Salen del perfil del árbol del arnés mismo, como el apagado de `liveSwitch`: ni una variable ni el archivo de la máquina
 * suman una, porque lo que se lee va al sitio de la organización. `unread`: ese perfil está roto y no se sabe cuáles son,
 * que no es lo mismo que ninguna.
 */
function moreTools({ env = process.env, home = os.homedir(), tree } = {}) {
  const { TYCON_PROFILE: ignorada, ...sinVariable } = env;
  void ignorada;
  const perfil = config().leerPerfil({ arnes: treeOf(env, tree), home, env: sinVariable });
  const e = perfil.entradas.find((x) => x.ruta === 'assigned.also');
  return { tools: e ? e.valor : [], unread: perfil.estado === 'roto' };
}

/**
 * Las lecturas de cada herramienta: `[{ plataforma, elegida?, lecturas: [{ args, extra? }] }]`. Primero la del equipo,
 * que se pide como siempre; después las de más. Dos espacios de la misma herramienta, o uno más de la del equipo, son
 * lecturas de una sola: el sitio muestra una lista por herramienta.
 */
function toolsToRead({ elegida, repoDir, more, deadlineMs }) {
  const plataforma = elegida && elegida.ok && elegida.value ? String(elegida.value.connector) : null;
  const tools = [{ plataforma, elegida, lecturas: [{ args: { mine: true, repoDir } }] }];
  for (const { platform: connector, ...lugar } of more) {
    let tool = tools.find((t) => t.plataforma === connector);
    if (!tool) { tool = { plataforma: connector, lecturas: [] }; tools.push(tool); }
    tool.lecturas.push({ args: { mine: true, ...lugar }, extra: { connector, deadlineMs } });
  }
  return tools;
}

/** Las filas de una herramienta, de todas sus lecturas y sin repetir, o el «no» de la primera que falló: sin una no es su lista. */
async function rowsOf(tool, plat) {
  if (tool.elegida && !tool.elegida.ok) return tool.elegida;
  const rows = [];
  for (const { args, extra } of tool.lecturas) {
    let r;
    try { r = await plat.run('assigned.list', args, extra); } catch (e) { r = { ok: false, reason: 'no_medido', detail: `la lectura falló: ${(e && e.message) || e}` }; }
    if (!r || r.ok !== true || !Array.isArray(r.value)) return r;
    rows.push(...r.value);
  }
  if (tool.lecturas.length < 2) return { ok: true, value: rows };
  const vistas = new Set();
  const nueva = (f) => { const id = f && (f.enlace || JSON.stringify([f.proyecto, f.id])); if (vistas.has(id)) return false; vistas.add(id); return true; };
  return { ok: true, value: rows.filter(nueva) };
}

/**
 * Lo que el archivo (`principal` y sus `anteriores`) decía de una herramienta, o null. Se busca por su nombre y no por su
 * lugar: la organización puede cambiar cuál es la del equipo, y cada una sigue con su espera y su última lista. Mientras
 * la del equipo no se pudo elegir (`plataforma` null), su documento guarda la última lista de la que era.
 */
function before({ plataforma }, principal, anteriores) {
  const suyo = [principal, ...anteriores].find((d) => d.plataforma === plataforma);
  if (suyo) return suyo;
  const ultima = principal.estado === 'medido' ? principal : principal.ultimo_medido;
  return plataforma === null || (principal.plataforma === null && ultima && ultima.plataforma === plataforma) ? { ...principal, espera_ms: undefined } : null;
}

/**
 * El documento de una herramienta, de lo que contestó. Si falló: su motivo, su última lista buena (de `antes`, lo que decía
 * el archivo) y, con `everyMs`, su propia espera: `proximo`, la hora antes de la cual no se la vuelve a pedir, y
 * `espera_ms`, que la próxima falla duplica.
 */
function docOf(tool, r, { antes, now, varios = false, everyMs = null }) {
  const P = require(path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js'));
  const { REASONS } = require(path.join(ROOT, 'scripts', 'lib', 'platform', 'contract.js'));
  const { plataforma } = tool;
  const medido_en = new Date(now).toISOString();
  if (r && r.ok === true && Array.isArray(r.value)) {
    const { pedidos, recortado } = normalize(r.value);
    // con carpetas de dos espacios de trabajo se leyó uno solo: la lista va como recortada, así no reemplaza la de la
    // noche ni dice «no está asignada a vos»
    return { estado: 'medido', motivo: null, plataforma, medido_en, recortado: recortado || varios, pedidos };
  }
  const motivo = r && r.ok === false && REASONS.includes(r.reason) ? r.reason : 'no_medido';
  const nota = P.limpiar(r && r.ok === false ? r.detail : 'la plataforma no contestó una lista') || null;
  const ultimo = antes && antes.estado === 'medido' && Array.isArray(antes.pedidos) ? { medido_en: antes.medido_en, plataforma: antes.plataforma, pedidos: antes.pedidos }
    : (antes && antes.ultimo_medido && typeof antes.ultimo_medido === 'object' ? antes.ultimo_medido : null);
  const espera = everyMs === null ? null : nextWait({ everyMs, prevWaitMs: antes && antes.espera_ms, ok: false });
  return { estado: 'no_medido', motivo, plataforma, medido_en, recortado: false, nota, ...(ultimo ? { ultimo_medido: ultimo } : {}),
    ...(espera === null ? {} : { proximo: new Date(now + espera).toISOString(), espera_ms: espera }) };
}

/**
 * Una consulta: pide lo asignado y escribe el archivo. Devuelve el documento escrito, o `{ apagado: true, porque }` sin
 * escribir nada. `platform` (para las pruebas): `{ choose(op), run(op, args, extra) }`; por defecto, la capa de plataforma.
 *
 * Con herramientas de más, una detrás de otra: el archivo se escribe después de cada una, para no perder lo leído si la
 * que sigue se cuelga; la que falló no se vuelve a pedir hasta su `proximo`, y las demás siguen con su intervalo. Sin
 * ninguna de más, la espera tras una falla la lleva sólo la oficina. Si no se sabe cuáles son, las que ya estaban en el
 * archivo quedan como estaban, con su hora.
 */
async function refresh({ sdir = stateDir(os.homedir()), env = process.env, home = os.homedir(), tree, now = Date.now(), platform = null } = {}) {
  const sw = liveSwitch({ env, home, tree });
  if (!sw.on) return { apagado: true, porque: sw.porque };
  const deadlineMs = Date.now() + MORE_MS;
  const P = require(path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js'));
  const opts = { env, tree: treeOf(env, tree) };
  const plat = platform || { choose: (op) => P.choose(op, opts), run: (op, args, extra) => P.run(op, args, { ...opts, ...extra }) };
  const trabajo = workRepo(home, now);
  const { tools: more, unread } = moreTools({ env, home, tree });
  const tools = toolsToRead({ elegida: plat.choose('assigned.list'), repoDir: trabajo.dir || undefined, more, deadlineMs });
  const everyMs = more.length ? everyMinutes({ env, home, tree }) * MIN : null;
  const { otras: escritas, ...principal } = readFile(sdir) || {};
  const anteriores = (Array.isArray(escritas) ? escritas : []).filter((o) => o && typeof o === 'object');
  // lo de cada una, hasta que se la lea: lo suyo del archivo
  const docs = tools.map(({ plataforma }) => [principal, ...anteriores].find((d) => d.plataforma === plataforma) || null);
  const junto = () => {
    const otras = unread ? anteriores.filter((o) => o.plataforma !== docs[0].plataforma) : docs.slice(1).filter(Boolean);
    return { v: 1, ...docs[0], ...(otras.length ? { otras } : {}) };
  };
  for (const [i, tool] of tools.entries()) {
    if (everyMs !== null && docs[i] && now + WAIT_SLACK_MS < Date.parse(docs[i].proximo)) continue;
    const antes = before(tool, principal, anteriores);
    docs[i] = docOf(tool, await rowsOf(tool, plat), { antes, now, varios: i === 0 && trabajo.varios, everyMs });
    write(sdir, junto());
  }
  return junto();
}

async function main(argv) {
  if (argv[0] !== '--refresh' || argv.length !== 1) { process.stderr.write('uso: my-assigned.js --refresh\n'); return 2; }
  const doc = await refresh();
  if (doc.apagado) { process.stdout.write(`lo asignado en vivo está apagado: ${doc.porque}\n`); return 0; }
  const { unread } = moreTools();
  // las que quedaron de antes porque no se sabe cuáles son no se leyeron en esta vuelta: no cuentan ni como bien ni como mal
  const docs = unread ? [doc] : [doc, ...(doc.otras || [])];
  if (unread) process.stderr.write('lo asignado: no sé qué otras herramientas agregó la organización (el perfil del equipo está roto): quedan como estaban\n');
  for (const d of docs) {
    // de una falla, sólo el código: el detalle es de la máquina y queda en el archivo, limpio
    if (d.estado === 'medido') process.stdout.write(`lo asignado: ${d.pedidos.length} ${d.pedidos.length === 1 ? 'pedido' : 'pedidos'} de ${d.plataforma}\n`);
    else process.stderr.write(`lo asignado: no medido (${d.motivo})${docs.length > 1 ? ` de ${d.plataforma || 'la herramienta del equipo'}` : ''}\n`);
  }
  // con una medida alcanza: un 1 le hace atrasar a la oficina la lectura entera, también la de la que anda
  return docs.some((d) => d.estado === 'medido') ? 0 : 1;
}

if (require.main === module) main(process.argv.slice(2)).then((code) => process.exit(code), (e) => { process.stderr.write(`lo asignado: no se pudo leer (${(e && e.code) || 'error'})\n`); process.exit(1); });

module.exports = { fileOf, liveSwitch, moreTools, everyMinutes, timings, normalize, readFile, readMine, forSite, refresh, schedule: { nextWait }, GAP_MS, DEFAULT_MINUTES };
