#!/usr/bin/env node
'use strict';
/**
 * scripts/ci/new-quality-findings.js — avisa, en la CI de un pedido, los hallazgos de calidad de CodeQL que el pedido agrega.
 *
 * POR QUÉ EXISTE. Los hallazgos de calidad (una variable sin usar, un argumento de más que se ignora, una asignación
 * inútil) no son alertas de seguridad: la regla de main no los mira y la consulta de GitHub que los lista sólo da los de
 * main. Un pedido los metía sin que nadie lo viera.
 *
 * QUÉ HACE. Lo corre .github/workflows/code-scanning.yml en un pull request, después de analizar JavaScript: lee el
 * resultado del conjunto de calidad (SARIF) y se queda con los hallazgos que caen en renglones que el pedido agrega o
 * cambia (`git diff -U0 <base> HEAD`). Cada uno sale como anotación de aviso y en el resumen del trabajo. Un hallazgo en
 * un renglón que el pedido no tocó es de antes y no se avisa.
 *
 * QUIÉN LO LEE: el trabajo `quality` de la CI del pedido (integrations/github/scripts/pr-quality-gate.js), que sale en
 * rojo con un hallazgo, y el aviso de pedidos. Cuando pudo medir lo dice con una anotación propia (TITULO_MEDIDA): sin
 * ella, el silencio de un paso que no corrió se leería como «sin hallazgos».
 *
 * NUNCA ES ROJO: sale 0 siempre. Si no puede medir (no está el resultado, no se lee, o no hay base contra la cual
 * comparar) lo dice como aviso, «NO MEDIDA», en vez de callarse: no medido no es limpio.
 *
 * LA BASE SE TRAE ANTES DE RENDIRSE. El paso del workflow la trae con un `git fetch` que no reintenta; un corte pasajero
 * de la plataforma (un 403 en la cola, el 12/12) la dejaba afuera y el aviso daba «NO MEDIDA», y con él el trabajo `quality`
 * tumbaba un pedido sano. Si la base no está, este guion la pide por su sha a `origin`, con reintentos espaciados; sin
 * `--base` (el padre del commit de mezcla no se pudo leer) trae `GITHUB_SHA` con su padre y usa ése. Sólo si después de
 * eso sigue sin estar, dice «NO MEDIDA».
 *
 * Uso: node scripts/ci/new-quality-findings.js --sarif <archivo> --base <commit> [--root <carpeta del repo>]
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const TOPE_DE_ANOTACIONES = 50;
// los intentos de traer la base y la espera antes de cada reintento: un corte de la plataforma suele durar segundos
const ESPERAS_PARA_TRAER = [5000, 15000];
const TOPE_DEL_FETCH = 120000;
// los títulos de las anotaciones: los buscan pr-quality-gate.js y change-requests.js, en el conector de la plataforma
const TITULO_DE_CALIDAD = 'CodeQL calidad (';
const TITULO_MEDIDA = 'Calidad de CodeQL medida';
const TITULO_NO_MEDIDA = 'Calidad de CodeQL NO MEDIDA';

/** La ruta de un `+++ b/...` sin el prefijo ni las comillas de git; `null` para `/dev/null`. */
function rutaDelDiff(raw) {
  let r = raw.trim();
  if (r.startsWith('"') && r.endsWith('"')) r = JSON.parse(r);
  if (r === '/dev/null') return null;
  return r.replace(/^b\//, '');
}

/** Los renglones que el pedido agrega o cambia: `Map<archivo, Set<renglón>>`, desde un `git diff -U0`. */
function changedLines(diff) {
  const out = new Map();
  let file = null;
  let anterior = '';
  // los renglones que le quedan al bloque abierto: son contenido, aunque parezcan la cabecera de otro archivo (un `-- x`
  // borrado y un `++ y` agregado se ven como `---` y `+++`)
  let menos = 0;
  let mas = 0;
  for (const l of String(diff).split('\n')) {
    if (menos > 0 && l.startsWith('-')) { menos -= 1; continue; }
    if (mas > 0 && l.startsWith('+')) { mas -= 1; continue; }
    if (l.startsWith('\\')) continue;
    const esCabecera = l.startsWith('+++ ') && anterior.startsWith('--- ');
    anterior = l;
    if (esCabecera) { file = rutaDelDiff(l.slice(4)); continue; }
    const m = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(l);
    if (!m) continue;
    const desde = Number(m[2]);
    const cuantos = m[3] === undefined ? 1 : Number(m[3]);
    menos = m[1] === undefined ? 1 : Number(m[1]);
    mas = cuantos;
    if (!file || !cuantos) continue;
    if (!out.has(file)) out.set(file, new Set());
    for (let i = 0; i < cuantos; i++) out.get(file).add(desde + i);
  }
  return out;
}

/** La ruta de un resultado relativa al repo: sin `./`, y sin el `file://<raíz>/` de una URI absoluta. */
function rutaDelResultado(uri, root) {
  let u = String(uri || '');
  // las URIs del SARIF vienen codificadas (`%20`, `%5B`, `%C3%B1`): se decodifican todas, no sólo las `file://`
  try { u = decodeURIComponent(u); } catch { /* una URI mal codificada queda como vino */ }
  if (u.startsWith('file://')) {
    u = u.slice('file://'.length);
    if (root && u.startsWith(`${root.replace(/\/$/, '')}/`)) u = u.slice(root.replace(/\/$/, '').length + 1);
  }
  return u.replace(/^\.\//, '');
}

/** Los hallazgos del SARIF que caen en renglones del pedido: `[{ file, line, rule, message }]`. */
function newFindings(sarif, changed, { root = '' } = {}) {
  const out = [];
  for (const run of (sarif && sarif.runs) || []) {
    for (const r of run.results || []) {
      const loc = r.locations && r.locations[0] && r.locations[0].physicalLocation;
      if (!loc || !loc.artifactLocation || !loc.region) continue;
      const file = rutaDelResultado(loc.artifactLocation.uri, root);
      const line = loc.region.startLine;
      if (!changed.has(file) || !changed.get(file).has(line)) continue;
      out.push({ file, line, rule: r.ruleId || (r.rule && r.rule.id) || '(sin regla)', message: (r.message && r.message.text) || '' });
    }
  }
  return out.sort((a, b) => (a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1));
}

// los comandos de anotación de GitHub: en el texto se escapan `%`, `\r` y `\n`; en las propiedades, además `:` y `,`
const dato = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const propiedad = (s) => dato(s).replace(/:/g, '%3A').replace(/,/g, '%2C');

function resumen(texto) {
  const f = process.env.GITHUB_STEP_SUMMARY;
  if (!f) return;
  try { fs.appendFileSync(f, `${texto}\n`); } catch { /* sin resumen, quedan las anotaciones */ }
}

function noMedida(motivo) {
  console.log(`::warning title=${TITULO_NO_MEDIDA}::${dato(`no se pudo ver si el pedido agrega hallazgos de calidad: ${motivo}`)}`);
  resumen(`### Calidad de CodeQL\n\nNo medida: ${motivo}. No medido no es limpio.`);
}

/** Una espera sin salir del hilo: este guion es sincrónico de punta a punta. */
const dormir = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Corre git en el repo; `true` si salió 0. Un `fetch` que falla deja su motivo en el registro (un 403, un corte). */
function gitOk(root, args) {
  try {
    execFileSync('git', ['-C', root, ...args], { stdio: ['ignore', 'ignore', 'pipe'], timeout: TOPE_DEL_FETCH, windowsHide: true });
    return true;
  } catch (e) {
    if (args[0] === 'fetch') console.log(`no pude traer ${String(args[args.length - 1]).slice(0, 12)}: ${String(e.stderr || e.message).trim().split('\n').pop()}`);
    return false;
  }
}

/**
 * Deja `rev` en el repo: si no resuelve a un commit, trae `sha` de `origin` con `depth` y reintenta tras cada espera.
 * `true` si al final está. `git` y `esperar` se inyectan en las pruebas.
 */
function traerBase(root, rev, { sha = rev, depth = 1, esperas = ESPERAS_PARA_TRAER, git = gitOk, esperar = dormir } = {}) {
  const esta = () => git(root, ['cat-file', '-e', `${rev}^{commit}`]);
  if (esta()) return true;
  // sólo un sha entero se pide por nombre (y nunca algo que git leería como opción); sin `origin` no hay de dónde
  // traerla: esperar no la haría aparecer
  if (!/^[0-9a-f]{40}$/.test(String(sha)) || !git(root, ['remote', 'get-url', 'origin'])) return false;
  for (let i = 0; i <= esperas.length; i++) {
    if (i > 0) esperar(esperas[i - 1]);
    git(root, ['fetch', '--no-tags', `--depth=${depth}`, 'origin', sha]);
    if (esta()) return true;
  }
  return false;
}

/** La base sin `--base`: el primer padre de `GITHUB_SHA` (el commit de mezcla), traído si falta; `''` si no hay. */
function baseDelCommit(root, env, opciones) {
  const sha = String(env.GITHUB_SHA || '').trim();
  if (!/^[0-9a-f]{40}$/.test(sha)) return '';
  if (!traerBase(root, `${sha}^1`, { ...opciones, sha, depth: 2 })) return '';
  try {
    return execFileSync('git', ['-C', root, 'rev-parse', '--verify', `${sha}^1`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim();
  } catch { return ''; }
}

function main(argv, { env = process.env, ...opciones } = {}) {
  const arg = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
  const sarifFile = arg('--sarif');
  const root = arg('--root') || process.cwd();
  if (!sarifFile) { noMedida('falta --sarif'); return; }
  let sarif;
  try { sarif = JSON.parse(fs.readFileSync(sarifFile, 'utf8')); } catch (e) { noMedida(`el resultado del análisis (${path.basename(sarifFile)}) no se lee: ${e.code || e.message}`); return; }
  // un resultado vacío (sin `runs`) no es «sin hallazgos»: el análisis no dejó nada que leer
  if (!sarif || !Array.isArray(sarif.runs) || !sarif.runs.length) { noMedida('el resultado del análisis viene vacío'); return; }
  // la base se busca recién con un resultado que leer: sin él, traerla sería esperar para nada
  const base = arg('--base') || baseDelCommit(root, env, opciones);
  if (!base) { noMedida(env.GITHUB_SHA ? `falta --base y no pude traer el padre de ${String(env.GITHUB_SHA).slice(0, 12)}` : 'falta --base'); return; }
  // una base que no está se trae por su sha antes de rendirse; si igual falta, el diff de abajo dice por qué
  traerBase(root, base, opciones);
  let diff;
  // `--text` y `--no-textconv`: el diff no respeta los atributos que trae el pedido; un archivo marcado como binario no
  // mostraría sus renglones, y sus hallazgos se callarían
  try {
    diff = execFileSync('git', ['-C', root, '-c', 'core.quotepath=false', 'diff', '-U0', '--no-color', '--no-ext-diff', '--text', '--no-textconv', base, 'HEAD'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  } catch (e) { noMedida(`no puedo comparar con la base ${String(base).slice(0, 12)}: ${String(e.stderr || e.message).trim().split('\n')[0]}`); return; }
  const nuevos = newFindings(sarif, changedLines(diff), { root });
  console.log(`::notice title=${TITULO_MEDIDA}::${nuevos.length} hallazgo(s) de calidad nuevo(s) en los renglones del pedido`);
  if (!nuevos.length) { resumen('### Calidad de CodeQL\n\nSin hallazgos de calidad nuevos en los renglones del pedido.'); return; }
  for (const f of nuevos.slice(0, TOPE_DE_ANOTACIONES)) {
    console.log(`::warning file=${propiedad(f.file)},line=${f.line},title=${propiedad(`${TITULO_DE_CALIDAD}${f.rule})`)}::${dato(f.message)}`);
  }
  const filas = nuevos.map((f) => `- \`${f.file}:${f.line}\` · ${f.rule} · ${f.message.replace(/\s+/g, ' ')}`);
  resumen(`### Calidad de CodeQL\n\n${nuevos.length} hallazgo(s) de calidad nuevo(s) en los renglones del pedido (con uno, el pedido no entra):\n\n${filas.join('\n')}`);
}

if (require.main === module) {
  try { main(process.argv.slice(2)); } catch (e) { noMedida(`el aviso falló: ${e.message}`); }
  process.exit(0);
}

module.exports = { changedLines, newFindings, rutaDelResultado, traerBase, main, TITULO_DE_CALIDAD, TITULO_MEDIDA, TITULO_NO_MEDIDA };
