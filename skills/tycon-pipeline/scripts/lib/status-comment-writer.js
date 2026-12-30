#!/usr/bin/env node
'use strict';
if (require.main === module) { try { require('./node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
/**
 * status-comment-writer.js — escribe el comentario vivo de una ejecución en el pedido de cambio y en la tarjeta (T-521).
 *
 * Lo lanza `marker.js` DE FONDO, después de su trabajo, en tres momentos: al cerrar un paso (`complete-step`), al
 * volver a medir la matriz (`run-check acmatrix`) y al cerrar la ejecución (`clear`, con su renglón final). Nunca
 * frena la ejecución: lo que falla queda en gates.log como `status-comment` no medido y el momento siguiente lo reintenta
 * con el texto entero.
 *
 * Escribe sólo si el texto cambió: la huella del último escrito de cada destino queda en `status-comment.json` de la
 * carpeta de la ejecución. El texto lo arma run-status-comment.js; lo escribe el conector de la plataforma de cada
 * destino (`change-request.status-comment`, `work-item.status-comment`). Un conector que no lo atiende contesta
 * no_soportado y no se insiste en esa ejecución.
 *
 * Destinos: el pedido del repo de la historia que anotó `marker.js pr`, y la tarjeta de la historia (`work_item:` de su
 * frontmatter). El texto de cada criterio va sólo si la historia vive en el mismo repo que el pedido.
 *
 * Apagado: TYCON_STATUS_COMMENT=0 en la sesión, o `pipeline.status_comment: off` en la configuración (la de la
 * organización, en el perfil del equipo, o la de la máquina), o la casilla `status_comment` del modo de trabajo de la
 * ejecución. Una configuración que no se puede leer no lo apaga.
 *
 * La matriz por criterio cuesta lo que una medida entera: se mide sólo con `--measure` (al medirla de verdad y al cerrar)
 * y queda guardada en status-comment.json; al cerrar un paso se usa la última.
 *
 * Uso: node status-comment-writer.js --session <sesión> [--measure] [--final "<renglón final>"] [--marker <marcador>]
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { isInside } = require('./path-resolver.js');

const SCRIPTS = path.join(__dirname, '..');
const RAIZ = path.join(SCRIPTS, '..', '..', '..');
const ARCHIVO = 'status-comment.json';

const leerJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; } };

/** La matriz por criterio de la historia, leída sin escribir nada: `{ acs, perAc, acTexts }` o `{ unmeasured }`. */
function matrixOf(storyAbs, env = process.env) {
  if (!storyAbs || !fs.existsSync(storyAbs)) return { unmeasured: 'no encontré la historia' };
  const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'runtime-matrix.js'), '--story', storyAbs, '--json', '--no-write'],
    { encoding: 'utf8', env, timeout: 120000, maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  let j = null;
  try { j = JSON.parse(String(r.stdout || '')); } catch (_) { j = null; }
  if (!j || !Array.isArray(j.acs) || !j.perAc) return { unmeasured: j && j.structuralError ? 'la historia no se pudo leer' : 'la matriz no contestó' };
  // el texto de cada criterio, con el mismo lector de la matriz (la salida de la matriz no lo trae)
  const acTexts = {};
  try {
    const todos = require('./story-checks.js').acTextsFromSpec(fs.readFileSync(storyAbs, 'utf8')) || {};
    for (const n of j.acs) if (typeof todos[n] === 'string') acTexts[n] = todos[n];
  } catch (_) { /* sin texto, van los números */ }
  return { acs: j.acs, perAc: j.perAc, acTexts };
}

/** La dirección del sitio de la organización, o null. */
function siteUrlOf(env = process.env) {
  const r = spawnSync(process.execPath, [path.join(RAIZ, 'scripts', 'lib', 'tycon-config.js'), 'get', 'site.url'],
    { encoding: 'utf8', env, timeout: 20000, input: '', windowsHide: true });
  const u = r.status === 0 ? String(r.stdout || '').trim() : '';
  return /^https:\/\/\S+$/.test(u) ? u : null;
}

/** La identidad del repo de una carpeta por su remoto (merge-pr.js), o null. */
function repoIdentityOf(dir) {
  try {
    const MP = require(path.join(RAIZ, 'scripts', 'tools', 'merge-pr.js'));
    const P = require(path.join(RAIZ, 'scripts', 'lib', 'platform', 'platform.js'));
    const donde = MP.hostOf(dir);
    return donde && !donde.problem ? P.identityFromRemote(donde) : null;
  } catch (_) { return null; }
}

/**
 * Por qué el comentario vivo está apagado, o null si está prendido: TYCON_STATUS_COMMENT=0, o la clave
 * `pipeline.status_comment` en `off`. Una configuración que no se puede leer no lo apaga: el comentario no es un control,
 * y apagarlo en silencio por un archivo roto dejaría a quien aprueba sin el estado de la ejecución.
 */
function apagado({ env = process.env, home, arnes } = {}) {
  if (String(env.TYCON_STATUS_COMMENT || '').trim() === '0') return 'TYCON_STATUS_COMMENT=0';
  try {
    const TC = require(path.join(RAIZ, 'scripts', 'lib', 'tycon-config.js'));
    const r = TC.pipelineDe(TC.cargar({ home: home || env.HOME || os.homedir(), env, ...(arnes ? { arnes } : {}) })).status_comment;
    if (r && r.value === 'off') return `pipeline.status_comment en off (${r.origin})`;
  } catch (_) { /* sin configuración legible, prendido */ }
  return null;
}

function anotar(stateDir, linea) {
  try { fs.appendFileSync(path.join(stateDir, 'gates.log'), `${JSON.stringify({ ts: new Date().toISOString(), name: 'status-comment', ...linea })}\n`); } catch (_) { /* sin registro, sigue */ }
}

/**
 * Escribe los dos destinos de una ejecución. Todo lo que toca afuera llega por argumento, así las pruebas no ven la
 * máquina: `run(operación, args, opts)` (la capa de plataforma), `matrix(storyAbs)`, `siteUrl`, `repo` (la identidad del
 * repo de la historia), `steps`, `off` (el motivo de `apagado()`, o null).
 * → `{ written: [destino], skipped: [destino], failed: [{ destino, reason }] }`.
 */
async function writeFor({ marker, stateDir, env = process.env, run, matrix = null, siteUrl = null, repo = null, steps = [], final = null, now = new Date(), off = null }) {
  const out = { written: [], skipped: [], failed: [] };
  // `off`: el motivo de `apagado()`, que calcula quien llama (las pruebas no leen la configuración de la máquina)
  if (String(env.TYCON_STATUS_COMMENT || '').trim() === '0' || off) return { ...out, off: true };
  if (!marker || !marker.runDir || !marker.storyId) return { ...out, sinEjecucion: true };
  const key = path.basename(String(marker.runDir).replace(/[\\/]+$/, ''));
  const C = require('./run-status-comment.js');
  const archivo = path.join(marker.runDir, ARCHIVO);
  const estado = leerJson(archivo) || {};
  const storyAbs = marker.storyPath ? path.resolve(marker.repoPath || '', marker.storyPath) : null;
  let texto = '';
  try { texto = storyAbs ? fs.readFileSync(storyAbs, 'utf8') : ''; } catch (_) { texto = ''; }
  const wi = require(path.join(RAIZ, 'scripts', 'lib', 'platform', 'work-item-field.js')).idOf(texto);
  const mismoRepo = Boolean(storyAbs && marker.repoPath && isInside(storyAbs, path.resolve(marker.repoPath)));
  // la matriz se mide sólo cuando se pide (al medirla de verdad y al cerrar); en cada paso, la última guardada
  let m = estado.matrix || { unmeasured: 'todavía no medida' };
  if (matrix) { m = matrix(storyAbs); estado.matrix = m; }

  const pr = marker.pr && Number.isInteger(marker.pr.number) ? marker.pr.number : null;
  const destinos = [];
  if (pr && repo) destinos.push({ nombre: 'pedido', op: 'change-request.status-comment', args: { number: pr }, opts: { repo }, criteriaText: mismoRepo });
  // la tarjeta vive en la plataforma de pedidos de trabajo; su texto de criterio es tan privado como la historia
  if (wi) destinos.push({ nombre: 'tarjeta', op: 'work-item.status-comment', args: { id: /^\d+$/.test(wi) ? Number(wi) : wi, repoDir: marker.repoPath }, opts: {}, criteriaText: true });

  for (const d of destinos) {
    const previo = estado[d.nombre] || {};
    if (previo.unsupported) { out.skipped.push(d.nombre); continue; }
    const { text, hash } = C.build({ key, storyId: marker.storyId, steps, matrix: m, criteriaText: d.criteriaText, siteUrl, final, now });
    if (previo.hash === hash) { out.skipped.push(d.nombre); continue; }
    let r;
    try { r = await run(d.op, { ...d.args, key, text }, { env, ...d.opts }); } catch (e) { r = { ok: false, reason: 'no_medido', detail: String((e && e.message) || e) }; }
    if (r && r.ok) {
      estado[d.nombre] = { hash, id: r.value && r.value.id, at: new Date(now).toISOString() };
      out.written.push(d.nombre);
    } else {
      const reason = (r && r.reason) || 'no_medido';
      // sin plataforma elegida o sin la operación en su conector no hay nada que escribir: no es una falla, y no se insiste
      if (reason === 'no_soportado' || reason === 'sin_plataforma') { estado[d.nombre] = { ...previo, unsupported: true }; out.skipped.push(d.nombre); continue; }
      out.failed.push({ destino: d.nombre, reason });
      anotar(stateDir, { status: 'no_medido', story: marker.storyId, destino: d.nombre, reason, detail: String((r && r.detail) || '').slice(0, 200) });
    }
  }
  try { fs.writeFileSync(archivo, `${JSON.stringify(estado, null, 2)}\n`); } catch (_) { /* sin la huella, el próximo momento vuelve a escribir */ }
  return out;
}

// La carpeta, dentro de la carpeta del estado, de las copias del marcador que `launch` le deja al escritor de fondo
const COPIAS = 'status-comment-copies';
// una copia más vieja que esto es de un escritor que no llegó a leerla (cortado, máquina apagada): se barre
const COPIA_VIEJA_MS = 24 * 60 * 60 * 1000;

/**
 * Lanza el escritor de fondo, sin esperar: lo llama marker.js con el marcador de ese momento (al cerrar, el marcador
 * se borra enseguida: el escritor lee una copia, que borra al terminar). Nunca lanza un error.
 *
 * La copia va a la carpeta del estado (`status-comment-copies/`), no a la carpeta temporal: la temporal es de quien
 * lanzó marker.js (una suite de pruebas, la CI), y el escritor, que nadie espera, la borraba recién al arrancar; con la
 * máquina cargada seguía ahí cuando quien lanzó ya había terminado y contaba lo que dejó (T-1879).
 */
function launch({ marker, final = null, measure = false, env = process.env } = {}) {
  try {
    if (!marker || !marker.runDir || !fs.existsSync(marker.runDir) || apagado({ env }) || require('./run-mode.js').checkOn(marker, 'status_comment') === false) return;
    const { spawn } = require('child_process');
    const dir = path.join(require('./state-dir.js').stateDir(os.homedir()), COPIAS);
    fs.mkdirSync(dir, { recursive: true });
    barrerCopiasViejas(dir);
    const copia = path.join(dir, `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}.json`);
    fs.writeFileSync(copia, JSON.stringify(marker));
    const args = [__filename, '--marker', copia, '--snapshot', ...(measure ? ['--measure'] : []), ...(final ? ['--final', String(final)] : [])];
    const c = spawn(process.execPath, args, { detached: true, stdio: 'ignore', env, windowsHide: true });
    c.unref();
  } catch (_) { /* el comentario no frena nada */ }
}

function barrerCopiasViejas(dir, ahora = Date.now()) {
  let nombres = [];
  try { nombres = fs.readdirSync(dir); } catch (_) { return; }
  for (const n of nombres) {
    if (!n.endsWith('.json')) continue;
    const f = path.join(dir, n);
    try { if (ahora - fs.statSync(f).mtimeMs > COPIA_VIEJA_MS) fs.rmSync(f, { force: true }); } catch (_) { /* la borró otro */ }
  }
}

async function main(argv) {
  const opt = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : null; };
  const sid = opt('--session');
  const { stateDir } = require('./state-dir.js');
  const dir = stateDir(os.homedir());
  const marcador = opt('--marker') || path.join(dir, 'active', `${String(sid || '').replace(/[/\\]/g, '_')}.json`);
  const marker = leerJson(marcador);
  // la copia que dejó `launch` es de este proceso: se borra apenas se leyó (sólo el archivo: la carpeta es de todas)
  if (argv.includes('--snapshot') && opt('--marker')) { try { fs.rmSync(opt('--marker'), { force: true }); } catch (_) { /* la barre el próximo launch */ } }
  if (!marker) return 0;
  let steps = [];
  try { steps = require('./run-lines.js').lines({ marker, runDir: marker.runDir, stateDir: dir }); } catch (_) { steps = []; }
  const platform = require(path.join(RAIZ, 'scripts', 'lib', 'platform', 'platform.js'));
  await writeFor({
    marker, stateDir: dir, run: platform.run, off: apagado({ env: process.env }), matrix: argv.includes('--measure') ? (s) => matrixOf(s) : null, siteUrl: siteUrlOf(),
    repo: marker.repoPath ? repoIdentityOf(marker.repoPath) : null, steps, final: opt('--final'),
  });
  return 0;
}

module.exports = { writeFor, launch, matrixOf, apagado, ARCHIVO };

if (require.main === module) main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, () => { process.exitCode = 0; });
