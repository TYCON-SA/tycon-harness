'use strict';
/**
 * review-runner.js — con qué corre cada agente de la revisión del plan y de la del código. El núcleo no nombra a
 * ningún corredor: lo que es propio de cada uno (cómo se lanza, dónde deja la respuesta, de qué proveedor salen sus
 * modelos, cómo se reconoce su tope, si corre confinado) vive en `integrations/review-runner/integration.json`.
 *
 * La organización elige la lista en `team-repos.json` → `review_runner.order`; el primero es «el revisor» y los demás,
 * el orden de respaldo. En el modo código sólo se usa un corredor confinado: el verificador ejecuta pruebas.
 * `TYCON_REVIEW_RUNNER_FILE` cambia la integración: la usan sólo las pruebas.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const DEFAULT_ORDER = Object.freeze(['claude']);
// El tope de uso de un corredor (o de su proveedor): contra eso no sirve reintentar con el mismo.
const LIMIT_RE = /usage limit|rate[ _-]?limit|quota|too many requests|\b429\b/i;
const ANSWERS = Object.freeze(['stdout', 'stdout-json', 'file', 'file-env']);
const PROMPTS = Object.freeze(['stdin', 'arg', 'env']);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** La integración de los corredores: `{ runners }` o `{ runners: {}, problem }`. */
function loadIntegration({ env = process.env } = {}) {
  const file = String(env.TYCON_REVIEW_RUNNER_FILE || '').trim() || path.join(ROOT, 'integrations', 'review-runner', 'integration.json');
  let doc;
  try { doc = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {
    return { runners: {}, file, problem: `no pude leer los corredores de la revisión (${file}: ${(e && e.code) || (e && e.message) || e})` };
  }
  const runners = isObject(doc) && isObject(doc.runners) ? doc.runners : {};
  const malos = Object.entries(runners).filter(([, r]) => !isObject(r) || !ANSWERS.includes(r.answer) || !PROMPTS.includes(r.prompt)
    || (!r.from_profile && typeof r.bin !== 'string'));
  if (malos.length) return { runners: {}, file, problem: `los corredores ${malos.map(([n]) => n).join(', ')} de ${file} no se pueden usar (falta bin, prompt o answer)` };
  return { runners, file };
}

/** La lista elegida por la organización y su comando propio: `{ order, customCommand }`. Sin lista, la de fábrica. */
function runnerOrder(teamRepos) {
  const rr = isObject(teamRepos) && isObject(teamRepos.review_runner) ? teamRepos.review_runner : {};
  const order = Array.isArray(rr.order) && rr.order.length ? rr.order.slice() : DEFAULT_ORDER.slice();
  const customCommand = typeof rr.custom_command === 'string' && rr.custom_command.trim() ? rr.custom_command.trim() : null;
  return { order, customCommand };
}

/** Los corredores que se pueden usar, en orden, y los que no, con su motivo. `mode`: `plan` o `code`. */
function pickRunners({ order, mode, integration, customCommand }) {
  const usable = [];
  const skipped = [];
  for (const name of order || []) {
    const runner = integration && integration.runners ? integration.runners[name] : null;
    if (!runner) { skipped.push({ name, reason: 'no está en la integración de los corredores' }); continue; }
    if (runner.from_profile && !customCommand) { skipped.push({ name, reason: `falta el comando (${runner.from_profile})` }); continue; }
    if (mode === 'code' && runner.confined !== true) { skipped.push({ name, reason: 'no corre confinado, y el verificador del código ejecuta pruebas' }); continue; }
    usable.push({ name, runner });
  }
  return { usable, skipped };
}

/**
 * La línea de comando de un corredor: `{ bin, args, env, input, cwd, shell: false, answer, outFile, effort }`. `input` dice
 * por dónde va el pedido: `stdin` (con su `stdin_arg` al final de `args`, si lo declara), `arg` (ya puesto al final de
 * `args` si se pasa `prompt`) o `env` (`TYCON_WFLITE_PROMPT`). Nunca por un shell: el comando propio
 * se parte en palabras. En Windows la línea topa en unos 32.000 caracteres y el pedido de la revisión del plan pesa
 * más: un corredor que puede leerlo de la entrada estándar lo recibe por ahí. `effort` es el esfuerzo que va en la línea
 * (`effortArgs`), o null si no se pidió o el corredor no lo recibe. `lite` es el pedido de sistema de un agente que sólo
 * contesta sobre lo que recibe: el corredor que declara `lite_args` corre sin herramientas y sin las instrucciones de la
 * máquina, que son la mayor parte de lo que gasta una pregunta corta; el que no, corre como siempre.
 */
function commandFor(name, runner, { model, effort, schema, schemaFile, outFile, cwd, customCommand, prompt, lite = null } = {}) {
  let bin;
  let args;
  if (runner.from_profile) {
    const palabras = String(customCommand || '').trim().split(/\s+/).filter(Boolean);
    bin = palabras[0];
    args = palabras.slice(1);
  } else {
    bin = runner.bin;
    args = Array.isArray(runner.args) ? runner.args.slice() : [];
  }
  if (model && runner.model_flag) args.push(runner.model_flag, model);
  const esfuerzo = effortArgs(runner, effort);
  args.push(...esfuerzo.args);
  if (runner.settings_flag && isObject(runner.settings)) args.push(runner.settings_flag, JSON.stringify(runner.settings));
  if (lite && Array.isArray(runner.lite_args)) args.push(...runner.lite_args.map((x) => String(x).split('{lite}').join(lite)));
  else if (runner.tools_flag && Array.isArray(runner.tools) && runner.tools.length) args.push(runner.tools_flag, runner.tools.join(','));
  if (schema && runner.schema_flag) args.push(runner.schema_flag, runner.schema_inline ? JSON.stringify(schema) : schemaFile);
  if (outFile && runner.output_flag) args.push(runner.output_flag, outFile);
  if (cwd && runner.cwd_flag) args.push(runner.cwd_flag, cwd);
  if (runner.prompt === 'arg' && prompt !== undefined) args.push(String(prompt));
  // el corredor que lee el pedido de la entrada estándar sólo si se lo dice un argumento (`stdin_arg`), al final
  if (runner.prompt === 'stdin' && typeof runner.stdin_arg === 'string' && runner.stdin_arg) args.push(runner.stdin_arg);
  const env = { ...(isObject(runner.env) ? runner.env : {}) };
  if (runner.answer === 'file-env' && outFile) env.TYCON_REVIEW_OUT = outFile;
  return { name, label: runner.label || name, bin, args, env, input: runner.prompt, cwd, shell: false, answer: runner.answer, outFile, effort: esfuerzo.launched };
}

/**
 * Los argumentos con que un corredor recibe el esfuerzo: los de su `effort_args`, con `{effort}` cambiado por el esfuerzo
 * (traducido por su `effort_map`, si lo declara: un corredor que no tiene `max` lo recibe como su más alto). Sin esfuerzo
 * pedido, o con un corredor que no declara cómo recibirlo, ninguno. → `{ args, launched }` (`launched`: el esfuerzo que
 * va en la línea, o null).
 */
function effortArgs(runner, effort) {
  if (!effort || !isObject(runner) || !Array.isArray(runner.effort_args) || !runner.effort_args.length) return { args: [], launched: null };
  const map = isObject(runner.effort_map) ? runner.effort_map : {};
  const launched = typeof map[effort] === 'string' && map[effort] ? map[effort] : String(effort);
  return { args: runner.effort_args.map((a) => String(a).split('{effort}').join(launched)), launched };
}

const esArchivo = (p) => { try { return fs.statSync(p).isFile(); } catch (_) { return false; } };
const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Los archivos que cumplen `patron` (con `~` y `*` dentro de un tramo), del más nuevo al más viejo. */
function expandir(patron, home) {
  const tramos = String(patron).replace(/^~(?=$|[\\/])/, home).split(/[\\/]+/);
  // el primer tramo vacío es la raíz; en Windows, la unidad («C:»)
  let actuales = [tramos[0] === '' ? path.sep : `${tramos[0]}${path.sep}`];
  for (const t of tramos.slice(1).filter(Boolean)) {
    const siguientes = [];
    for (const base of actuales) {
      if (!t.includes('*')) { siguientes.push(path.join(base, t)); continue; }
      const re = new RegExp(`^${t.split('*').map(escRe).join('.*')}$`);
      let nombres = [];
      try { nombres = fs.readdirSync(base); } catch (_) { nombres = []; }
      for (const n of nombres) if (re.test(n)) siguientes.push(path.join(base, n));
    }
    actuales = siguientes;
  }
  const cuando = (f) => { try { return fs.statSync(f).mtimeMs; } catch (_) { return 0; } };
  return actuales.filter(esArchivo).sort((a, b) => cuando(b) - cuando(a));
}

/**
 * El programa de un corredor: `bin` tal cual si trae carpeta o está en el PATH (en Windows, con las extensiones de
 * PATHEXT); si no, el más nuevo de los lugares que declara su integración para este sistema (`bin_paths`, con `~` y
 * `*`). Una sesión de una extensión del editor no siempre tiene al corredor en el PATH. → `{ bin, desde }`, o
 * `{ bin: null, buscado }` con dónde se buscó.
 */
function resolveBin(runner, bin, { env = process.env, platform = process.platform, home = os.homedir() } = {}) {
  const nombre = String(bin || '');
  if (!nombre) return { bin: null, buscado: [] };
  if (/[\\/]/.test(nombre)) return { bin: nombre, desde: 'ruta' };
  const windows = platform === 'win32';
  const extensiones = windows ? ['', ...String(env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)] : [''];
  for (const dir of String(env.PATH || env.Path || '').split(windows ? ';' : ':').filter(Boolean)) {
    if (extensiones.some((e) => esArchivo(path.join(dir, `${nombre}${e}`)))) return { bin: nombre, desde: 'PATH' };
  }
  const buscado = ['el PATH'];
  const lugares = runner && isObject(runner.bin_paths) && Array.isArray(runner.bin_paths[platform]) ? runner.bin_paths[platform] : [];
  for (const patron of lugares) {
    buscado.push(String(patron));
    const hallado = expandir(patron, home)[0];
    if (hallado) return { bin: hallado, desde: String(patron) };
  }
  return { bin: null, buscado };
}

/** ¿El texto es el del tope de uso del corredor? Su patrón, o el de siempre. */
const patronesMalos = new Set();
function isLimit(runner, text) {
  let re = LIMIT_RE;
  if (runner && typeof runner.limit_pattern === 'string') {
    try { re = new RegExp(runner.limit_pattern, 'i'); } catch (e) {
      // un patrón malo usa el de siempre, y se dice una vez por corredor: con él el tope podría no reconocerse
      re = LIMIT_RE;
      const clave = `${runner.label || runner.bin || '?'}\u0000${runner.limit_pattern}`;
      if (!patronesMalos.has(clave)) {
        patronesMalos.add(clave);
        process.stderr.write(`review-runner: el limit_pattern de ${runner.label || runner.bin || 'un corredor'} no es una expresión válida (${e.message}): uso el de siempre\n`);
      }
    }
  }
  return re.test(String(text || ''));
}

const ultimoRenglon = (t) => String(t || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop() || '';

/** La suma de los tokens de un objeto de uso (`*_tokens` numéricos), o null si no trae ninguno. */
function tokensOf(usage) {
  if (!isObject(usage)) return null;
  const n = Object.entries(usage).filter(([k, v]) => /_tokens$/.test(k) && Number.isFinite(v)).reduce((s, [, v]) => s + v, 0);
  return Object.keys(usage).some((k) => /_tokens$/.test(k)) ? n : null;
}

/** El consumo por tipo (los `*_tokens` numéricos, con su nombre), o null si no trae ninguno. */
function usageOf(usage) {
  if (!isObject(usage)) return null;
  const porTipo = Object.fromEntries(Object.entries(usage).filter(([k, v]) => /_tokens$/.test(k) && Number.isFinite(v)));
  return Object.keys(porTipo).length ? porTipo : null;
}

/**
 * Lo que contestó un corredor: `{ raw, structured, tokens, usage, usd, failed, cause, limit }`; `usage`, el consumo por tipo;
 * `usd`, lo que costó según el corredor (`cost_field`), o null si no lo dice. `raw` es el texto de la respuesta
 * (el que se parsea si no vino estructurada); `structured`, la respuesta ya con forma, si el corredor la da; `tokens`,
 * el uso o null; `failed`, si salió con error; `cause`, el último renglón del error, sin tapar (lo tapa quien la guarda).
 */
function readAnswer(runner, { stdout = '', stderr = '', code = 0, fileText = null } = {}) {
  const out = { raw: '', structured: null, tokens: null, usage: null, usd: null, failed: code !== 0, cause: null, limit: false };
  if (runner.answer === 'stdout-json') {
    let j = null;
    try { j = JSON.parse(String(stdout).trim()); } catch (_) { j = null; }
    if (!isObject(j)) {
      out.failed = true;
      out.cause = ultimoRenglon(stderr) || ultimoRenglon(stdout) || `salió ${code} sin escribir nada`;
    } else {
      out.tokens = runner.usage_field ? tokensOf(j[runner.usage_field]) : null;
      out.usage = runner.usage_field ? usageOf(j[runner.usage_field]) : null;
      out.usd = runner.cost_field && Number.isFinite(j[runner.cost_field]) ? j[runner.cost_field] : null;
      out.raw = runner.text_field && typeof j[runner.text_field] === 'string' ? j[runner.text_field] : '';
      out.structured = runner.answer_field && isObject(j[runner.answer_field]) ? j[runner.answer_field] : null;
      if (runner.error_field && j[runner.error_field] === true) {
        out.failed = true;
        out.cause = ultimoRenglon(out.raw) || ultimoRenglon(stderr) || String(j.subtype || 'error');
      }
    }
  } else {
    out.raw = fileText !== null && fileText !== undefined ? String(fileText) : String(stdout || '');
    if (out.failed) out.cause = ultimoRenglon(stderr) || ultimoRenglon(out.raw) || `salió ${code} sin escribir nada`;
  }
  // el tope se mira en el error, nunca en toda la respuesta: un pedido que habla de «rate limit» no es un tope
  if (out.failed) out.limit = isLimit(runner, out.cause);
  out.ok = !out.failed;
  return out;
}

/**
 * Cómo se lanza sin shell el programa que dio `resolveBin` → `{ bin, pre }`, o `{ bin: null, motivo }`. Fuera de Windows,
 * tal cual. En Windows, Node no corre un `.cmd` sin shell (ENOENT por el nombre; EINVAL con la extensión, desde el
 * arreglo del CVE-2024-27980), y con shell los argumentos —el JSON de settings y del esquema— pasarían por cmd. Como con
 * `npm.cmd` (`scripts/ci/audit-dependencies.js`): un `.exe`/`.com` va con su ruta; un `.cmd`/`.bat` se lee, y si es el
 * atajo de npm (cmd-shim) se lanza su `.js` con este mismo Node, o el `.exe` al que apunta. Un atajo que no se entiende
 * no se lanza a ciegas: la causa lo dice.
 */
function launchable(bin, { platform = process.platform, env = process.env, separator = ';' } = {}) {
  const nombre = String(bin || '');
  if (platform !== 'win32' || !nombre) return { bin: nombre || null, pre: [] };
  const ctx = { env, separator };
  if (/[\\/]/.test(nombre)) return programaDelAtajo(nombre, ctx);
  let primerMotivo = null;
  for (const f of enElPath(nombre, ['.com', '.exe', '.bat', '.cmd'], ctx)) {
    // un atajo que no se entiende no corta la búsqueda: más adelante en el PATH puede estar el programa
    const l = programaDelAtajo(f, ctx);
    if (l.bin) return l;
    if (!primerMotivo) primerMotivo = l.motivo;
  }
  return primerMotivo ? { bin: null, motivo: primerMotivo } : { bin: nombre, pre: [] };
}

/**
 * Los archivos de `nombre` en el PATH de Windows, en orden: en cada carpeta, primero lo que Node lanza solo (.com,
 * .exe) y después los atajos, entre las extensiones de `permitidas` que están en PATHEXT. Un nombre que ya trae la
 * extensión se busca tal cual.
 */
function enElPath(nombre, permitidas, { env, separator }) {
  const exts = String(env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').map((e) => e.toLowerCase()).filter((e) => permitidas.includes(e));
  const orden = /\.(com|exe|bat|cmd)$/i.test(nombre)
    ? (permitidas.includes(path.extname(nombre).toLowerCase()) ? [''] : [])
    : [...exts.filter((e) => e === '.com' || e === '.exe'), ...exts.filter((e) => e === '.bat' || e === '.cmd')];
  const hallados = [];
  for (const dir of String(env.PATH || env.Path || '').split(separator).map((d) => d.trim().replace(/^"|"$/g, '')).filter(Boolean)) {
    for (const f of orden.map((e) => path.join(dir, `${nombre}${e}`))) if (esArchivo(f)) hallados.push(f);
  }
  return hallados;
}

/**
 * En Windows, el archivo `f` listo para lanzar sin shell: un `.cmd`/`.bat` por lo que dice el atajo de npm (cmd-shim),
 * lo demás tal cual. El renglón que lanza termina en `"%dp0%\<destino>" %*` (o `%~dp0`); lo que va delante es el
 * programa y las banderas de la primera línea del destino: `"%_prog%" <banderas>` (con el programa en
 * `SET "_prog=<prog>"`, el formato de hoy) o `<prog> <banderas>` (el de npm viejo). Sin nada delante, el destino se
 * lanza solo. Con Node va este mismo Node; otro programa (bun), el `.exe` que está al lado del atajo o el primero del
 * PATH que Node lanza solo. Lo que no viajaría sin shell —una variable del atajo, una bandera con comillas o
 * variables de cmd— no se lanza a ciegas: la causa lo dice.
 */
function programaDelAtajo(f, ctx) {
  if (!/\.(cmd|bat)$/i.test(f)) return { bin: f, pre: [] };
  let texto = '';
  try { texto = fs.readFileSync(f, 'utf8'); } catch (e) { return { bin: null, motivo: `no pude leer ${f} (${e.code || e.message})` }; }
  const carpeta = path.dirname(f);
  const ruta = (rel) => path.join(carpeta, ...rel.split(/[\\/]+/).filter(Boolean));
  const noSe = (por) => ({ bin: null, motivo: `${f} es un atajo de Windows que no sé lanzar sin shell (${por})` });
  const variable = /^\s*@?SET\s+"?([A-Za-z_][\w]*)=/gim;
  for (let m; (m = variable.exec(texto));) {
    if (!/^(dp0|_prog|PATHEXT)$/i.test(m[1])) return noSe(`pone la variable ${m[1]}, que sin shell no viajaría`);
  }
  // el primer renglón que lanza (en el formato viejo, la rama con el node.exe de al lado va primero)
  const lanza = texto.split(/\r?\n/).map((l) => /^(.*?)"%~?dp0%?\\?([^"%]+)"\s+%\*\s*$/.exec(l.trim())).find(Boolean);
  if (!lanza) return noSe('no es el atajo de npm');
  const destino = ruta(lanza[2]);
  if (!esArchivo(destino)) return noSe(`su programa no está: ${destino}`);
  let antes = lanza[1].trim().replace(/^@/, '');
  let prog;
  if (antes.includes('%_prog%')) {
    prog = (/SET "_prog=([^"%]+)"/i.exec(texto) || [])[1];
    if (!prog) return noSe('no dice su programa');
    antes = antes.slice(antes.lastIndexOf('%_prog%') + '%_prog%'.length).replace(/^"/, '').trim();
  } else if (/%_prog%/i.test(texto)) {
    return noSe('nombra su programa, pero no entiendo el renglón que lo lanza');
  } else if (antes) {
    const p = /^("[^"]*"|\S+)\s*(.*)$/.exec(antes);
    prog = p[1].replace(/^"|"$/g, '');
    antes = p[2];
    // el node.exe que está al lado del atajo: se usa el Node que corre el arnés
    if (/^%~?dp0%?\\?node\.exe$/i.test(prog)) prog = 'node';
  }
  if (!prog) {
    if (/\.(c|m)?js$/i.test(destino)) return { bin: process.execPath, pre: [destino] };
    if (/\.(exe|com)$/i.test(destino)) return { bin: destino, pre: [] };
    return noSe(`no dice con qué programa se corre ${destino}`);
  }
  if (prog.includes('=')) return noSe(`su primera línea pone una variable (${prog}): el atajo la toma por el programa`);
  if (/[\\/%"]/.test(prog)) return noSe(`no sé lanzar su programa (${prog})`);
  const banderas = antes.split(/\s+/).filter(Boolean);
  if (banderas.some((x) => /[%"^&|<>]/.test(x))) return noSe('sus banderas usan comillas o variables de cmd');
  let bin;
  if (/^node(\.exe)?$/i.test(prog)) bin = process.execPath;
  else {
    const alLado = path.join(carpeta, `${prog}.exe`);
    bin = esArchivo(alLado) ? alLado : enElPath(prog, ['.com', '.exe'], ctx)[0];
    if (!bin) return noSe(`corre con ${prog}, y no hay un ${prog}.exe al lado ni en el PATH`);
  }
  return { bin, pre: [...banderas, destino] };
}

module.exports = { DEFAULT_ORDER, LIMIT_RE, loadIntegration, runnerOrder, pickRunners, commandFor, effortArgs, resolveBin, launchable, readAnswer, isLimit, tokensOf, usageOf };
