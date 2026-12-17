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
 * un renglón que el pedido no tocó es de antes y no se avisa, salvo que lo cause el pedido (abajo).
 *
 * LO QUE EL PEDIDO CAUSA EN UN RENGLÓN QUE NO TOCÓ (historia 10.9). Un pedido que borra el renglón que leía una variable
 * deja la declaración sin tocar y sin uso: el hallazgo cae en un renglón de antes, y mirar sólo los renglones del pedido
 * lo dejaba entrar a main (el caso de un pedido del 16/12). Por eso, además, analiza los archivos de JavaScript que el
 * pedido modifica dos veces, con el mismo conjunto de consultas: como estaban en la base y como quedan en la punta (cada
 * vez una base de datos de CodeQL hecha sólo con esos archivos). Cuenta los hallazgos por archivo, regla y mensaje; lo
 * que la punta tiene de más es del pedido y se avisa en su renglón, con el mismo título. Un archivo movido se compara
 * con su nombre de la base; uno nuevo no se compara (todos sus renglones son del pedido). CodeQL lo da el workflow
 * (`CODEQL`); sin él, con un análisis que falla o que pasa el tope de 10 minutos, dice «NO MEDIDA».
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
// el conjunto de consultas de calidad: el mismo que corre el workflow sobre la base de datos entera
const SUITE_DE_CALIDAD = 'codeql/javascript-queries:codeql-suites/javascript-code-quality.qls';
// el tope de los dos análisis parciales juntos (la base y la punta)
const TOPE_PARCIAL_MS = 600000;
const DE_JAVASCRIPT = /\.(?:[cm]?[jt]sx?)$/i;
// lo que CodeQL no extrae (minificado o de terceros): compararlo daría una base de datos vacía y un «no medido» falso
const NO_SE_ANALIZA = /(?:^|\/)(?:node_modules|vendor)\/|\.min\.[cm]?js$/i;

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

/** Los hallazgos de un SARIF: `[{ file, line, rule, message }]`, con la ruta relativa a `root`. */
function resultados(sarif, { root = '' } = {}) {
  const out = [];
  for (const run of (sarif && sarif.runs) || []) {
    for (const r of run.results || []) {
      const loc = r.locations && r.locations[0] && r.locations[0].physicalLocation;
      if (!loc || !loc.artifactLocation || !loc.region) continue;
      out.push({ file: rutaDelResultado(loc.artifactLocation.uri, root), line: loc.region.startLine, rule: r.ruleId || (r.rule && r.rule.id) || '(sin regla)', message: (r.message && r.message.text) || '' });
    }
  }
  return out;
}

const enOrden = (xs) => xs.sort((a, b) => (a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1));

/** Los hallazgos del SARIF que caen en renglones del pedido: `[{ file, line, rule, message }]`. */
function newFindings(sarif, changed, { root = '' } = {}) {
  return enOrden(resultados(sarif, { root }).filter((f) => changed.has(f.file) && changed.get(f.file).has(f.line)));
}

/**
 * Los archivos de JavaScript que el pedido modifica: `[{ antes, ahora }]` (el nombre en la base y en la punta). Los
 * nuevos, los copiados y los borrados no: no hay con qué compararlos, o no queda nada que avisar.
 */
function modificados(root, base) {
  const salida = execFileSync('git', ['-C', root, '-c', 'core.quotepath=false', 'diff', '--name-status', '--find-renames', '-z', '--no-ext-diff', base, 'HEAD'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const t = salida.split('\0');
  const out = [];
  for (let i = 0; i < t.length && t[i];) {
    const estado = t[i];
    if (/^[RC]/.test(estado)) {
      if (estado[0] === 'R' && DE_JAVASCRIPT.test(t[i + 2]) && !NO_SE_ANALIZA.test(t[i + 2])) out.push({ antes: t[i + 1], ahora: t[i + 2] });
      i += 3;
    } else {
      if (estado === 'M' && DE_JAVASCRIPT.test(t[i + 1]) && !NO_SE_ANALIZA.test(t[i + 1])) out.push({ antes: t[i + 1], ahora: t[i + 1] });
      i += 2;
    }
  }
  return out;
}

/** Corre CodeQL (`CODEQL`; un `.js` se corre con node, para las pruebas) con lo que queda del tope. */
function correrCodeql(codeql, args, ms) {
  const [bin, pre] = /\.js$/.test(codeql) ? [process.execPath, [codeql]] : [codeql, []];
  execFileSync(bin, [...pre, ...args], { stdio: ['ignore', 'ignore', 'pipe'], timeout: Math.max(1, ms), maxBuffer: 64 * 1024 * 1024, windowsHide: true });
}

/** El motivo de un análisis parcial que falló, en una línea. */
function motivoDeCodeql(e, que) {
  if (e && e.code === 'ETIMEDOUT') return `el análisis de ${que} pasó el tope de ${Math.round(TOPE_PARCIAL_MS / 60000)} minutos`;
  if (e && e.code === 'ENOENT') return `no está CodeQL para analizar ${que}`;
  return `el análisis de ${que} falló: ${String((e && (e.stderr || e.message)) || e).trim().split('\n').filter(Boolean).pop() || 'sin motivo'}`.slice(0, 300);
}

/**
 * Analiza `archivos` como están en `rev`, en una base de datos de CodeQL hecha sólo con ellos, dentro de `dir`:
 * `{ hallazgos }` (rutas relativas al repo) o `{ problema }`.
 */
function analizarParcial({ codeql, root, rev, archivos, dir, fin, que }) {
  const src = path.join(dir, 'src');
  try {
    for (const f of archivos) {
      const destino = path.join(src, f);
      const rel = path.relative(src, destino);
      if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return { problema: `una ruta del pedido sale de la carpeta (${f.slice(0, 80)})` };
      fs.mkdirSync(path.dirname(destino), { recursive: true });
      fs.writeFileSync(destino, execFileSync('git', ['-C', root, 'show', `${rev}:${f}`], { maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }));
    }
  } catch (e) { return { problema: `no pude sacar los archivos de ${que}: ${String(e.stderr || e.message).trim().split('\n')[0]}` }; }
  const db = path.join(dir, 'db');
  const salida = path.join(dir, 'calidad.sarif');
  try {
    correrCodeql(codeql, ['database', 'create', db, '--language=javascript', '--build-mode=none', `--source-root=${src}`, '--overwrite'], fin - Date.now());
    correrCodeql(codeql, ['database', 'analyze', db, SUITE_DE_CALIDAD, '--format=sarif-latest', `--output=${salida}`, '--threads=0'], fin - Date.now());
  } catch (e) { return { problema: motivoDeCodeql(e, que) }; }
  let sarif;
  try { sarif = JSON.parse(fs.readFileSync(salida, 'utf8')); } catch (e) { return { problema: `el análisis de ${que} no dejó un resultado que se lea (${e.code || e.message})` }; }
  if (!sarif || !Array.isArray(sarif.runs) || !sarif.runs.length) return { problema: `el análisis de ${que} vino vacío` };
  return { hallazgos: resultados(sarif, { root: src }) };
}

/**
 * Lo que el pedido causa en los archivos que modifica, aunque no toque el renglón: `{ hallazgos }` o `{ problema }`.
 * Cuenta por archivo (el nombre de la punta), regla y mensaje: lo que la punta tiene de más es nuevo, y se anotan los
 * hallazgos de la punta con esa clave. `codeql` y `tope` se pasan en las pruebas.
 */
function causadosPorElPedido(root, base, { codeql, tope = TOPE_PARCIAL_MS, changed = new Map() } = {}) {
  let pares;
  try { pares = modificados(root, base); } catch (e) { return { problema: `no pude ver qué archivos modifica el pedido: ${String(e.stderr || e.message).trim().split('\n')[0]}` }; }
  if (!pares.length) return { hallazgos: [] };
  if (!codeql) return { problema: 'no está CodeQL (CODEQL) para comparar los archivos que el pedido modifica con la base' };
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'calidad-parcial-'));
  try {
    const fin = Date.now() + tope;
    const b = analizarParcial({ codeql, root, rev: base, archivos: pares.map((x) => x.antes), dir: path.join(dir, 'base'), fin, que: 'la base' });
    if (b.problema) return b;
    const p = analizarParcial({ codeql, root, rev: 'HEAD', archivos: pares.map((x) => x.ahora), dir: path.join(dir, 'punta'), fin, que: 'la punta' });
    if (p.problema) return p;
    const ahoraDe = new Map(pares.map((x) => [x.antes, x.ahora]));
    const clave = (file, f) => JSON.stringify([file, f.rule, f.message]);
    const enLaBase = new Map();
    for (const f of b.hallazgos) {
      if (!ahoraDe.has(f.file)) continue;
      const k = clave(ahoraDe.get(f.file), f);
      enLaBase.set(k, (enLaBase.get(k) || 0) + 1);
    }
    const enLaPunta = new Map();
    for (const f of p.hallazgos) {
      const k = clave(f.file, f);
      if (!enLaPunta.has(k)) enLaPunta.set(k, []);
      enLaPunta.get(k).push(f);
    }
    const out = [];
    // de cada clave se anotan sólo los que sobran: primero los de renglones que el pedido tocó (los avisa también el
    // otro camino), y después los de renglones de antes, en orden
    const tocado = (f) => (changed.has(f.file) && changed.get(f.file).has(f.line) ? 0 : 1);
    for (const [k, xs] of enLaPunta) {
      const sobran = xs.length - (enLaBase.get(k) || 0);
      if (sobran > 0) out.push(...xs.slice().sort((a, b) => tocado(a) - tocado(b) || a.line - b.line).slice(0, sobran));
    }
    return { hallazgos: enOrden(out) };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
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
  // la base es un commit: algo que git leería como opción no se le pasa
  if (base && String(base).startsWith('-')) { noMedida(`la base no es un commit (${String(base).slice(0, 40)})`); return; }
  if (!base) { noMedida(env.GITHUB_SHA ? `falta --base y no pude traer el padre de ${String(env.GITHUB_SHA).slice(0, 12)}` : 'falta --base'); return; }
  // una base que no está se trae por su sha antes de rendirse; si igual falta, el diff de abajo dice por qué
  traerBase(root, base, opciones);
  let diff;
  // `--text` y `--no-textconv`: el diff no respeta los atributos que trae el pedido; un archivo marcado como binario no
  // mostraría sus renglones, y sus hallazgos se callarían
  try {
    diff = execFileSync('git', ['-C', root, '-c', 'core.quotepath=false', 'diff', '-U0', '--no-color', '--no-ext-diff', '--text', '--no-textconv', base, 'HEAD'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  } catch (e) { noMedida(`no puedo comparar con la base ${String(base).slice(0, 12)}: ${String(e.stderr || e.message).trim().split('\n')[0]}`); return; }
  const cambiados = changedLines(diff);
  const tocados = newFindings(sarif, cambiados, { root });
  // lo que el pedido causa en renglones que no tocó (historia 10.9): sin poder medirlo, no medido
  const causados = causadosPorElPedido(root, base, { codeql: opciones.codeql !== undefined ? opciones.codeql : env.CODEQL, tope: opciones.tope, changed: cambiados });
  if (causados.problema) { noMedida(causados.problema); return; }
  const vistos = new Set(tocados.map((f) => `${f.file}\n${f.line}\n${f.rule}`));
  const fuera = causados.hallazgos.filter((f) => !vistos.has(`${f.file}\n${f.line}\n${f.rule}`)).map((f) => ({ ...f, fuera: true }));
  const nuevos = enOrden([...tocados, ...fuera]);
  console.log(`::notice title=${TITULO_MEDIDA}::${nuevos.length} hallazgo(s) de calidad nuevo(s) en los renglones del pedido o causados por él`);
  if (!nuevos.length) { resumen('### Calidad de CodeQL\n\nSin hallazgos de calidad nuevos en los renglones del pedido ni causados por él.'); return; }
  const texto = (f) => (f.fuera ? `${f.message} (en un renglón que el pedido no tocó: lo causa su cambio)` : f.message);
  for (const f of nuevos.slice(0, TOPE_DE_ANOTACIONES)) {
    console.log(`::warning file=${propiedad(f.file)},line=${f.line},title=${propiedad(`${TITULO_DE_CALIDAD}${f.rule})`)}::${dato(texto(f))}`);
  }
  const filas = nuevos.map((f) => `- \`${f.file}:${f.line}\` · ${f.rule} · ${texto(f).replace(/\s+/g, ' ')}`);
  resumen(`### Calidad de CodeQL\n\n${nuevos.length} hallazgo(s) de calidad nuevo(s) en los renglones del pedido o causados por él (con uno, el pedido no entra):\n\n${filas.join('\n')}`);
}

if (require.main === module) {
  try { main(process.argv.slice(2)); } catch (e) { noMedida(`el aviso falló: ${e.message}`); }
  process.exit(0);
}

module.exports = { changedLines, newFindings, modificados, causadosPorElPedido, rutaDelResultado, traerBase, main, TITULO_DE_CALIDAD, TITULO_MEDIDA, TITULO_NO_MEDIDA };
