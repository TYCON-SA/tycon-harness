'use strict';
/**
 * manual-checks — una persona marca cada criterio de la guía del tester como probado a mano, si la organización lo pide.
 *
 * La opción es `qa.manual_check` del perfil del equipo (`required` = se pide; `off` o sin valor = no). Vale sólo desde el
 * perfil: una variable o el archivo de la máquina los puede escribir el agente, que así se apagaría el freno. Con una
 * corrida en un modo de trabajo, manda la casilla `manual_check` del modo (lib/run-mode.js) y la opción no se mira:
 * `pedida({ marker })` es la única que decide, y la usan el freno, la muestra, la marca y el informe de la guía.
 *
 * La marca es de quien probó: la aprueba en la ventana de permiso al correr `marker.js mark-tested`, o la firma en su
 * terminal (`--terminal`). La muestra le dice qué va a marcar:
 *   · antes de `marker.js mark-tested --acs N,M` sin `--terminal`, la puerta Bash le muestra a la persona qué criterios va
 *     a marcar (`paraMostrar`); con la instalación mínima, el despachador de ediciones lo hace al escribirse
 *     `marca-pedida.json` ({ acs }) en la carpeta de la corrida (`handle`). Queda la constancia `manual-check-shown` en
 *     `gates.log`, donde el agente no escribe.
 *   · `marker.js mark-tested` deja un renglón por criterio en `<corrida>/manual-checks.jsonl` y su par `manual-check`, con
 *     la huella del renglón, en `gates.log`. Un renglón del archivo sin su par no cuenta (`validas`).
 *   · `freno(...)`: lo que mira el cierre (`complete-step prepare-commit`).
 */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const R = require('./path-resolver.js');
const { nativeRecord } = require('./path-resolver.js');

const PEDIDO = 'marca-pedida.json';
const FILE = 'manual-checks.jsonl';

// La raíz del arnés de este archivo (scripts/lib → scripts → tycon-pipeline → skills → raíz), por su ruta real.
function raizDelArnes() {
  let aqui = __dirname;
  try { aqui = fs.realpathSync(__dirname); } catch (_e) { /* la ruta tal cual */ }
  return path.join(aqui, '..', '..', '..', '..');
}

/**
 * ¿La organización pide la marca? `{ prendida }`, más `motivo` si la configuración no se pudo leer: un control que se pidió
 * no se apaga por un error de escritura, así que se trata como prendida.
 */
function prendida({ env = process.env, home = os.homedir(), arnes = raizDelArnes() } = {}) {
  const lector = path.join(arnes, 'scripts', 'lib', 'tycon-config.js');
  let r;
  try { r = require(lector).cargar({ env, home, arnes }); } catch (e) {
    return { prendida: true, motivo: `no pude leer la configuración del arnés (${e.message}): la marca a mano se pide igual` };
  }
  const qa = (r.errores || []).find((e) => String(e.clave || '').startsWith('qa'));
  const otro = (r.errores || [])[0];
  if (qa || otro) {
    const e = qa || otro;
    return { prendida: true, motivo: `la configuración no se pudo leer (${e.archivo || '?'}${e.clave ? ` · ${e.clave}` : ''}: ${e.motivo}): la marca a mano se pide igual` };
  }
  const v = r.valores && r.valores.qa ? r.valores.qa.manual_check : undefined;
  return { prendida: v === 'required' };
}

/**
 * ¿Se pide la marca a mano en esta corrida? Con un modo de trabajo en el marcador, la casilla `manual_check` (sin mirar
 * la opción de la organización); sin modo, `prendida()` como siempre. `{ prendida, motivo? }`.
 */
function pedida({ marker = null, env = process.env, home = os.homedir(), arnes } = {}) {
  const casilla = require('./run-mode.js').checkOn(marker, 'manual_check');
  if (casilla !== null) return { prendida: casilla, quien: `El modo de trabajo ${(marker.workMode && (marker.workMode.nombre || marker.workMode.id)) || ''}`.trim() };
  return prendida({ env, home, ...(arnes ? { arnes } : {}) });
}

const limpio = (t) => String(t || '').replace(/\*\*|`/g, '').replace(/\s+/g, ' ').trim();

/** Los criterios de la historia, con el texto que lee una persona (la descripción de los pasos del tester, si la hay). */
function criterios(storyPath) {
  const qa = require('../qa-guide.js');
  const contenido = fs.readFileSync(storyPath, 'utf8');
  const acs = qa.parseAcsWithText(contenido);
  let pasos = {};
  try {
    const id = (contenido.match(/^story:\s*["']?([^"'\s#]+)/m) || [])[1];
    const clave = require('./evidence-key.js').keyOr(storyPath, id) || id;
    const dir = require('./qa-dir.js').qaDirFor(storyPath, [clave, id].filter(Boolean));
    const f = [clave, id].filter(Boolean).map((k) => path.join(dir, `${k}-pasos.md`)).find((x) => fs.existsSync(x));
    if (f) pasos = qa.parsePasos(fs.readFileSync(f, 'utf8'));
  } catch (_e) { /* sin pasos: el texto del criterio */ }
  // Los criterios de una tanda bloqueada no se prueban en esta corrida, igual que en la matriz.
  const bloqueados = new Set(require('./story-checks.js').parsePipelinesBlock(contenido)
    .filter((p) => p.status === 'blocked').flatMap((p) => p.acsPending));
  return acs.filter((a) => !bloqueados.has(a.n))
    .map((a) => ({ n: a.n, text: limpio((pasos[a.n] && pasos[a.n].desc) || a.text) }));
}

const ordenados = (acs) => [...new Set(acs.map(Number))].sort((a, b) => a - b);
const huella = (storyId, acs) => crypto.createHash('sha256').update(JSON.stringify([String(storyId), ordenados(acs)])).digest('hex').slice(0, 16);
const huellaMarca = (l) => crypto.createHash('sha256').update(JSON.stringify([Number(l.ac), String(l.story), String(l.quien || ''), String(l.cita || ''), String(l.ts || '')])).digest('hex').slice(0, 16);

// Los renglones de `gates.log` con ese nombre: `{ lineas, error? }`. Que falte es «ninguno»; no poder leerlo, un error.
function leerGates(stateDir, nombre) {
  let raw = '';
  try { raw = fs.readFileSync(path.join(stateDir, 'gates.log'), 'utf8'); } catch (e) {
    return e && e.code === 'ENOENT' ? { lineas: [] } : { lineas: [], error: (e && (e.code || e.message)) || 'error' };
  }
  const lineas = [];
  for (const l of raw.split('\n')) {
    if (!l.includes(`"${nombre}"`)) continue;
    try { const g = nativeRecord(JSON.parse(l)); if (g && g.name === nombre && !Number.isNaN(Date.parse(g.ts))) lineas.push(g); } catch (_e) { /* renglón roto: no cuenta */ }
  }
  return { lineas };
}

/** La muestra más nueva de esos criterios (sesión, historia y la misma lista), null, o `{ error }`. */
function mostrado({ stateDir, sessionId, storyId, acs }) {
  const g = leerGates(stateDir, 'manual-check-shown');
  if (g.error) return { error: g.error };
  const sha = huella(storyId, acs);
  const hits = g.lineas.filter((x) => x.sessionId === sessionId && String(x.story) === String(storyId) && x.sha === sha);
  if (!hits.length) return null;
  return hits.reduce((a, b) => (Date.parse(b.ts) > Date.parse(a.ts) ? b : a));
}

/** El bloque que ve la persona. */
function bloque({ storyId, lista }) {
  return [
    `Vas a marcar como probado a mano, en la historia ${storyId}:`,
    ...lista.map((c) => `  · Criterio ${c.n} — ${c.text}`),
    'Para confirmarlo, aprobalo en la ventana de permiso que sale a continuación o, donde no sale, en el cuadro de opciones; si no, elegí «No». Lo marca esa aprobación, no otra respuesta en el chat.',
  ].join('\n');
}

function leerMarcador(stateDir, sessionId) {
  let txt;
  try { txt = fs.readFileSync(path.join(stateDir, 'active', `${String(sessionId).replace(/[\\/]/g, '_')}.json`), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  return nativeRecord(JSON.parse(txt));
}
function storyDe(marker) {
  const repo = marker.repoPath || process.cwd();
  if (!marker.storyPath) return null;
  const p = path.isAbsolute(marker.storyPath) ? marker.storyPath : path.join(repo, marker.storyPath);
  return fs.existsSync(p) ? p : null;
}
function carpetaDeLaCorrida(marker) {
  return require('./run-dir.js').resolveRunDir(marker.repoPath || process.cwd(), String(marker.storyId), false, storyDe(marker) || undefined, { marker });
}

// Arma la muestra, si corresponde. La constancia la escribe quien muestra, después de mostrar (`anotar`).
function preparar({ sessionId, stateDir, home = os.homedir(), acs, arnes }) {
  const pedidos = ordenados((acs || []).filter((n) => Number.isInteger(Number(n)) && Number(n) > 0));
  if (!pedidos.length || !sessionId) return null;
  const marker = leerMarcador(stateDir, sessionId);
  if (!marker || !marker.storyId) return null;
  if (!pedida({ marker, home, ...(arnes ? { arnes } : {}) }).prendida) return null;
  const storyId = String(marker.storyId);
  const ya = mostrado({ stateDir, sessionId, storyId, acs: pedidos });
  if (ya && !ya.error) return null;
  const story = storyDe(marker);
  if (!story) return null;
  const todos = criterios(story);
  const lista = pedidos.map((n) => todos.find((c) => c.n === n) || { n, text: '(este número no está entre los criterios de la historia)' });
  const constancia = { sessionId, repoPath: marker.repoPath || null, name: 'manual-check-shown', status: 'ok', story: storyId, acs: pedidos, sha: huella(storyId, pedidos) };
  return {
    systemMessage: bloque({ storyId, lista }),
    anotar: () => {
      fs.mkdirSync(stateDir, { recursive: true });
      fs.appendFileSync(path.join(stateDir, 'gates.log'), `${JSON.stringify({ ts: new Date().toISOString(), ...constancia })}\n`, 'utf8');
    },
  };
}

/** Los `marker.js mark-tested --acs …` del comando, sin los que van por `--terminal` ni los que llevan variables. */
function pedidosDelComando(command) {
  const w = require('./critical-display.js').palabras(command);
  const out = [];
  for (let i = 0; i < w.length; i++) {
    if (!/(^|[\\/])marker\.js$/.test(w[i]) || w[i + 1] !== 'mark-tested') continue;
    const args = [];
    for (let j = i + 2; j < w.length && w[j] !== '\u0000'; j++) args.push(w[j]);
    if (args.includes('--terminal')) continue;
    const k = args.indexOf('--acs');
    const v = k >= 0 ? String(args[k + 1] || '') : '';
    if (!v || /[$`]/.test(v)) continue;
    out.push(v.split(/[,\s]+/).filter(Boolean).map(Number));
  }
  return out;
}

function paraMostrar({ command, sessionId, stateDir, home = os.homedir(), arnes }) {
  const listos = pedidosDelComando(command).map((acs) => preparar({ sessionId, stateDir, home, acs, arnes })).filter(Boolean);
  if (!listos.length) return null;
  return { systemMessage: listos.map((r) => r.systemMessage).join('\n\n'), anotar: () => { for (const r of listos) r.anotar(); } };
}

const mismaRuta = (a, b) => R.sameResolvedPath(a, b);

function handle(event, opts = {}) {
  const tool = event && event.tool_name;
  if (tool !== 'Write' && tool !== 'Edit') return null;
  const archivo = event.tool_input && event.tool_input.file_path;
  if (!archivo || path.basename(String(archivo)) !== PEDIDO) return null;
  const sessionId = require('./session-id.js').resolveSessionId(event.session_id);
  const stateDir = opts.stateDir || require('./story-gate-io.js').DEFAULT_STATE_DIR;
  const marker = leerMarcador(stateDir, sessionId);
  if (!marker || !marker.storyId) return null;
  const runDir = carpetaDeLaCorrida(marker);
  if (!runDir || !mismaRuta(archivo, path.join(runDir, PEDIDO))) return null;
  let p;
  try { p = JSON.parse(fs.readFileSync(path.join(runDir, PEDIDO), 'utf8')); } catch (e) {
    return { reminder: `${PEDIDO} no se pudo leer como JSON (${e.message}): tiene que traer { "acs": [números de criterio] }.` };
  }
  if (!p || !Array.isArray(p.acs)) return { reminder: `${PEDIDO} tiene que ser un objeto con { "acs": [números de criterio] }.` };
  const r = preparar({ sessionId, stateDir, home: opts.home, arnes: opts.arnes, acs: p.acs });
  return r ? { systemMessage: r.systemMessage, alMostrar: r.anotar } : null;
}

function leer(runDir) {
  let raw = '';
  try { raw = fs.readFileSync(path.join(runDir, FILE), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return { lineas: [] }; return { lineas: [], error: e.code || e.message }; }
  const lineas = [];
  for (const l of raw.split('\n')) { if (!l.trim()) continue; try { lineas.push(nativeRecord(JSON.parse(l))); } catch (_e) { /* renglón roto: no cuenta */ } }
  return { lineas };
}

function anotar(runDir, renglones) {
  fs.mkdirSync(runDir, { recursive: true });
  fs.appendFileSync(path.join(runDir, FILE), renglones.map((r) => `${JSON.stringify(r)}\n`).join(''), 'utf8');
}

/** Las marcas que valen (las que tienen su par en `gates.log`), por criterio, y las que no. */
function validas({ runDir, stateDir, storyId }) {
  const l = leer(runDir);
  const g = leerGates(stateDir, 'manual-check');
  const error = l.error || g.error || null;
  const pares = new Set(g.lineas.filter((x) => String(x.story) === String(storyId)).map((x) => x.huella));
  const marcas = {};
  const sinPar = new Set();
  for (const r of l.lineas) {
    if (String(r.story) !== String(storyId)) continue;
    if (pares.has(huellaMarca(r))) marcas[Number(r.ac)] = r; else sinPar.add(Number(r.ac));
  }
  for (const n of Object.keys(marcas)) sinPar.delete(Number(n));
  return { marcas, sinPar: [...sinPar].sort((a, b) => a - b), error };
}

/**
 * Lo que mira el cierre. `{ status: 'no-ui' | 'off' | 'ok' | 'blocked', faltan, mensaje: [renglones] }`.
 * Corre con la misma condición de pantalla que la guía del tester (`esPantalla`).
 */
function freno({ storyPath, storyId, runDir, stateDir, esPantalla, arnes, home, marker = null }) {
  if (!esPantalla) return { status: 'no-ui', faltan: [], mensaje: [] };
  const p = pedida({ marker, ...(home ? { home } : {}), ...(arnes ? { arnes } : {}) });
  if (!p.prendida) return { status: 'off', faltan: [], mensaje: [] };
  const todos = criterios(storyPath);
  // sin criterios legibles no hay qué marcar, pero tampoco se puede decir que estén marcados: frena y lo dice
  if (!todos.length) return { status: 'blocked', faltan: [], mensaje: [`${p.quien || 'Tu organización'} pide que una persona marque cada criterio como probado a mano, y no encontré criterios en la historia para marcar: revisá la sección «Acceptance Criteria» (numerada, 1. 2. 3.).`] };
  const v = validas({ runDir, stateDir, storyId });
  const faltan = todos.filter((c) => !v.marcas[c.n]);
  if (!faltan.length && !v.error) return { status: 'ok', faltan: [], mensaje: [] };
  const ns = faltan.map((c) => c.n);
  const mensaje = [
    `${p.quien || 'Tu organización'} pide que una persona marque cada criterio como probado a mano. Falta: ${faltan.map((c) => `criterio ${c.n} — ${c.text.replace(/\.$/, '')}`).join('; ')}.`,
    ...(p.motivo ? [`  (${p.motivo})`] : []),
    ...(v.error ? [`  No pude leer las marcas (${v.error}): sin poder leerlas, ninguna cuenta.`] : []),
    ...(v.sinPar.length ? [`  Criterio${v.sinPar.length > 1 ? 's' : ''} ${v.sinPar.join(', ')}: marca sin muestra previa, no cuenta (el renglón no lo dejó el arnés).`] : []),
    '  Cómo se marca: la persona prueba cada criterio con la guía y lo aprueba en la ventana de permiso al correr',
    `    marker.js mark-tested --acs ${ns.join(',')} --approved-by "<quién>"`,
    '  O con un click en el cuadro que da el freno. El agente no puede marcarlo.',
  ];
  return { status: 'blocked', faltan: ns, mensaje };
}

module.exports = { PEDIDO, FILE, prendida, pedida, criterios, huella, huellaMarca, mostrado, bloque, pedidosDelComando, paraMostrar, handle, leer, anotar, validas, freno };
