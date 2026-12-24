#!/usr/bin/env node
'use strict';
// process-timeouts.test.js — todo proceso que lanzan los ganchos y los controles de la CI lleva tope de tiempo.
//
// Por qué (T-1585, 17/12): el control del inventario contra el privado, antes del commit, le daba tope sólo a su último
// paso; sus git corrían sin tope y uno se colgó 22 minutos con el commit esperando. Un gancho o un control que espera a un
// proceso sin tope puede dejar a la persona (o a la CI) esperando sin fin, y nadie lo ve hasta que pasa.
//
// La familia: los guiones de scripts/hooks/** y scripts/ci/**, más los módulos de scripts/lib que ellos requieren directo
// (ahí vivía el caso). En cada uno, cada llamada a spawnSync, execSync, execFileSync, spawn, execFile o exec:
//   · lleva `timeout` en sus opciones; o
//   · se lanza de fondo (`detached: true`): no la espera nadie; o
//   · declara en su renglón, o en el de arriba, `sin-tope: <motivo>` (un motivo de verdad, que se lee en la revisión).
// La función única de git con `timeout: 'none'` escrito espera sin fin igual: cuenta como sin tope, con la misma salida.
// Un tope opcional tampoco alcanza: si el `timeout` sale de un parámetro desestructurado sin valor por omisión, quien
// llama puede olvidarlo y el proceso corre sin tope (así era el caso de T-1585). Esa forma cuenta como sin tope.
//
// Un atajo de un nombre viejo (los conserva el repo privado hasta su retiro) no se mide: sólo corre su destino, que es el
// que se mide. Cuenta como atajo el que es idéntico a la plantilla que lo genera (`isGeneratedShim`), no el que lleva la marca.
//
// Lo que ya estaba al escribir la prueba queda en PENDIENTES, con su ficha y la cuenta de cada archivo. La lista sólo
// baja: un archivo que suma una llamada sin tope frena, y uno que ya bajó pide bajar su número (o salir de la lista).
//
// Lo que esta prueba no ve: es una lectura del texto, no del programa. Un `timeout` que llega con un valor que puede ser
// cero o indefinido por otro camino (una variable armada lejos) pasa por bueno; los casos que importan tienen su prueba
// de verdad con un proceso que no termina (private-inventory.test.js T4, check-staged-ci-rules.test.js «HungGit»).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const RAIZ = path.resolve(__dirname, '..', '..');
const { isGeneratedShim } = require(path.join(RAIZ, 'scripts', 'lib', 'legacy-names.js'));
const FICHA = 'T-1589';

// archivo → llamadas sin tope que ya estaban (17/12). Se arreglan con FICHA; la cuenta sólo baja.
const PENDIENTES = {
  'scripts/ci/affected-forms.js': 1,
  'scripts/ci/approvals-removed.js': 1,
  'scripts/ci/audit-dependencies.js': 2,
  'scripts/ci/bench-against-base.js': 2,
  'scripts/ci/bench-copied-deps.js': 2,
  'scripts/ci/harness-tree.js': 1,
  'scripts/ci/modeled-files.js': 1,
  'scripts/ci/push-nightly-data.js': 2,
  'scripts/ci/queue-validation.js': 1,
  'scripts/ci/run-capped.js': 1,
  'scripts/ci/suites-for-change.js': 1,
  'scripts/ci/tycon-ci-gate.js': 7,
  'scripts/ci/typecheck-forms.js': 2,
  'scripts/ci/windows-pr.js': 7,
  'scripts/ci/windows-rehearsal.js': 1,
  'scripts/hooks/disk-notice.js': 1,
  'scripts/hooks/engram-drift-notice.js': 1,
  'scripts/hooks/guard-auto-update.js': 1,
  'scripts/hooks/harness-startup.js': 1,
  'scripts/hooks/pre-bash.js': 1,
  'scripts/hooks/pre-push-ci-queue.js': 2,
  'scripts/hooks/pre-push-repo-rules.js': 1,
  'scripts/hooks/public-push-guard.js': 3,
  'scripts/hooks/push-phantom-ref-notice.js': 1,
  'scripts/hooks/stuck-pr-notice.js': 2,
  'scripts/hooks/wait-notice.js': 1,
  'scripts/lib/deferred-notice.js': 1,
  'scripts/lib/legacy-names.js': 9,
  'scripts/lib/node-floor.js': 1,
};

const FUNCIONES = ['spawnSync', 'execSync', 'execFileSync', 'spawn', 'execFile', 'exec'];
const CP = String.raw`require\(\s*['"](?:node:)?child_process['"]\s*\)`;

/**
 * La expresión de los lanzamientos de un archivo. Además de los nombres sueltos (`spawnSync(`), ve el módulo llamado
 * directo (`require('child_process').spawnSync(`), el módulo guardado con cualquier nombre (`const cp = require(…)`,
 * `cp.spawn(`) y los nombres cambiados al desestructurar (`{ spawnSync: sp } = require(…)`, `sp(`).
 */
/** El texto tal cual dentro de una expresión regular: todo carácter especial, la barra invertida incluida, escapado. */
function literal(s) { return s.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&'); }

function expresion(src) {
  const nombres = new Set(['child_process', 'childProcess', 'cp']);
  for (const m of src.matchAll(new RegExp(String.raw`\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*${CP}`, 'g'))) nombres.add(m[1]);
  const alias = new Map();
  for (const m of src.matchAll(new RegExp(String.raw`\{([^{}]*)\}\s*=\s*${CP}`, 'g'))) {
    for (const a of m[1].matchAll(/\b(\w+)\s*:\s*([A-Za-z_$][\w$]*)/g)) if (FUNCIONES.includes(a[1])) alias.set(a[2], a[1]);
  }
  const f = FUNCIONES.join('|');
  const sueltos = [...FUNCIONES, ...alias.keys()].map(literal).join('|');
  const re = new RegExp(String.raw`(^|[^.\w$])(${sueltos})\s*\(|(?:\b(?:${[...nombres].map(literal).join('|')})|${CP})\s*\.\s*(${f})\s*\(`, 'g');
  return { re, alias };
}

function familia() {
  const out = new Set();
  const recorrer = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (!['node_modules', 'fixtures'].includes(e.name)) recorrer(p); } else if (/\.(c|m)?js$/.test(e.name) && !/\.test\./.test(e.name)) out.add(p);
    }
  };
  recorrer(path.join(RAIZ, 'scripts', 'hooks'));
  recorrer(path.join(RAIZ, 'scripts', 'ci'));
  const lib = path.join(RAIZ, 'scripts', 'lib') + path.sep;
  for (const f of [...out]) {
    for (const m of fs.readFileSync(f, 'utf8').matchAll(/require\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g)) {
      let t = path.resolve(path.dirname(f), m[1]);
      if (!/\.(c|m)?js$/.test(t)) t += '.js';
      if (t.startsWith(lib) && fs.existsSync(t)) out.add(t);
    }
  }
  return [...out].sort();
}

/** Lo que va entre los paréntesis de la llamada que abre en `i`, salteando textos entre comillas. */
function argumentos(src, i) {
  let prof = 0; let q = null;
  for (let j = i; j < src.length; j++) {
    const c = src[j];
    if (q) { if (c === '\\') j++; else if (c === q) q = null; continue; }
    if (c === '"' || c === "'" || c === '`') { q = c; continue; }
    if (c === '(') prof++;
    else if (c === ')' && --prof === 0) return src.slice(i + 1, j);
  }
  return src.slice(i + 1);
}

/**
 * Cada lanzamiento del archivo con su clase: 'ok', 'fondo', 'declarado', 'opcional' o 'sin'. Con `rel` (su ruta en el
 * repo), un atajo generado no tiene ninguno propio.
 */
function lanzamientos(src, rel = null) {
  if (rel && isGeneratedShim(rel, src)) return [];
  const renglones = src.split('\n');
  const escritos = sinTopeEscrito(renglones);
  if (!/child_process/.test(src)) return escritos;
  // un parámetro desestructurado con `timeout` sin valor por omisión: `{ …, timeout } = {}`
  const topeOpcional = /\{[^{}]*\btimeout\b(?!\s*[=:])[^{}]*\}\s*=\s*\{\s*\}/.test(src);
  const out = [];
  const { re, alias } = expresion(src);
  for (const m of src.matchAll(re)) {
    const desde = m.index + (m[1] || '').length; // sin el carácter de antes que pide la expresión
    const renglon = src.slice(0, desde).split('\n').length;
    const texto = renglones[renglon - 1];
    if (/^\s*(\*|\/\/)/.test(texto)) continue; // un comentario
    if (/function\s*$/.test(src.slice(Math.max(0, desde - 12), desde))) continue; // una definición
    const a = argumentos(src, src.indexOf('(', m.index + m[0].length - 1));
    let clase;
    if (/\bsin-tope:\s*\S/.test(`${renglones[renglon - 2] || ''}\n${texto}`)) clase = 'declarado';
    else if (/\bdetached\s*:\s*true\b/.test(a)) clase = 'fondo';
    else if (/\btimeout\b/.test(a)) clase = topeOpcional && /(^|[\s,{])timeout\s*[,}]/.test(a) ? 'opcional' : 'ok';
    else clase = 'sin';
    out.push({ renglon, funcion: alias.get(m[2]) || m[2] || m[3], clase });
  }
  return [...out, ...escritos].sort((a, b) => a.renglon - b.renglon);
}

/**
 * La función única de git (scripts/lib/clean-git-env.js) con `timeout: 'none'` espera sin fin, como un spawnSync sin
 * tope: cuenta como sin tope, salvo que declare `sin-tope: <motivo>` en su renglón o en el de arriba. Sin esto, mudar a
 * la función una llamada sin tope la sacaría de la cuenta sin darle un tope.
 */
function sinTopeEscrito(renglones) {
  const out = [];
  renglones.forEach((texto, i) => {
    // `timeout: 'none'`, `'timeout': "none"`, `{ timeout = 'none' } = {}`, `opts.timeout = 'none'`, con comillas
    // invertidas; no `timeout === 'none'`, que es leerlo. Un valor que llega en una variable no se ve (es una lectura del texto)
    if (!/(?:^|[\s,{(.])(['"]?)timeout\1\s*[:=]\s*(['"`])none\2/.test(texto) || /^\s*(\*|\/\/)/.test(texto)) return;
    const declarado = /\bsin-tope:\s*\S/.test(`${renglones[i - 1] || ''}\n${texto}`);
    out.push({ renglon: i + 1, funcion: 'git sin tope', clase: declarado ? 'declarado' : 'sin' });
  });
  return out;
}

test('ProcessTimeouts_Reader — distingue con tope, de fondo, declarado, opcional y sin tope', () => {
  const pre = "const { spawnSync, spawn } = require('child_process');\n";
  const clases = (src) => lanzamientos(pre + src).map((l) => l.clase);
  assert.deepStrictEqual(clases("spawnSync('git', ['x'], { encoding: 'utf8', timeout: 5000 });\n"), ['ok']);
  assert.deepStrictEqual(clases("spawnSync('git', ['x'], { encoding: 'utf8' });\n"), ['sin']);
  assert.deepStrictEqual(clases("spawnSync('git', ['x']);\n"), ['sin']);
  assert.deepStrictEqual(clases("spawn('node', [f], { detached: true, stdio: 'ignore' }).unref();\n"), ['fondo']);
  assert.deepStrictEqual(clases("// sin-tope: lo corta el bucle de abajo con kill\nspawn('node', [f]);\n"), ['declarado']);
  assert.deepStrictEqual(clases("function g(a, { env, timeout } = {}) { return spawnSync('git', a, { env, timeout }); }\n"), ['opcional']);
  assert.deepStrictEqual(clases("function g(a, timeout, { env } = {}) { return spawnSync('git', a, { env, timeout }); }\n"), ['ok']);
  assert.deepStrictEqual(clases("const r = /x/.exec(s); re.exec(s);\n// spawnSync('git')\n"), []);
  assert.deepStrictEqual(clases("spawnSync('git', ['a)b'], { input: ')', timeout: 1 });\n"), ['ok']);
  // las formas que no nombran la función suelta (las encontró la revisión de T-1585)
  assert.deepStrictEqual(clases("require('child_process').spawnSync('git', ['ls-files']);\n"), ['sin']);
  assert.deepStrictEqual(clases("require('node:child_process').execFileSync('git', [], { timeout: 1 });\n"), ['ok']);
  assert.deepStrictEqual(clases("const { spawnSync: sp } = require('child_process');\nsp('sqlite3', [db]);\n"), ['sin']);
  assert.deepStrictEqual(clases("const proc = require('child_process');\nproc.spawnSync('git', []);\nproc.spawn('x', [], { timeout: 2 });\n"), ['sin', 'ok']);
  // la función única de git: «sin tope» escrito cuenta como sin tope, también en un archivo que no carga child_process
  const sinChildProcess = (src) => lanzamientos(src).map((l) => l.clase);
  assert.deepStrictEqual(sinChildProcess("spawnGit(dir, ['x'], { timeout: 'none' });\n"), ['sin']);
  assert.deepStrictEqual(sinChildProcess("// sin-tope: espera al empuje, que no tiene fin conocido\nspawnGit(dir, ['x'], { timeout: \"none\" });\n"), ['declarado']);
  assert.deepStrictEqual(sinChildProcess("spawnGit(dir, ['x'], { timeout: 5000 });\nrunGit(dir, ['y']);\n"), []);
  assert.deepStrictEqual(sinChildProcess("spawnGit(dir, ['x'], { 'timeout': `none` });\n"), ['sin']);
  assert.deepStrictEqual(sinChildProcess("function g(a, { timeout = 'none' } = {}) { return spawnGit(d, a, { timeout }); }\nopts.timeout = \"none\";\n"), ['sin', 'sin']);
  assert.deepStrictEqual(sinChildProcess("const limit = timeout === 'none' ? undefined : timeout;\n"), [], 'leer la palabra no es pedirla');
  assert.deepStrictEqual(clases("spawnSync('git', ['x'], { timeout: 1 });\nspawnGit(dir, ['y'], { timeout: 'none' });\n"), ['ok', 'sin']);
});

// 🔴 Falla con: medir los atajos de nombres viejos del repo privado como guiones del arnés (T-1704), o con un archivo que
// se escapa de la medición por llevar la marca escrita a mano
test('ProcessTimeouts_Shim — un atajo generado no se mide; uno tocado o en otra ruta, sí', () => {
  const L = require(path.join(RAIZ, 'scripts', 'lib', 'legacy-names.js'));
  const raiz = fs.mkdtempSync(path.join(require('os').tmpdir(), 'process-timeouts-'));
  try {
    const viejo = 'scripts/ci/guion-viejo.js';
    fs.mkdirSync(path.join(raiz, 'scripts', 'ci'), { recursive: true });
    fs.writeFileSync(path.join(raiz, 'scripts', 'ci', 'new-script.js'), '// el destino\n');
    L.writeShims({ map: { entries: [{ kind: 'file', old: viejo, new: 'scripts/ci/new-script.js', batch: 'X', callers: ['docs', 'machine'] }] }, root: raiz, skillsRoot: raiz });
    const atajo = fs.readFileSync(path.join(raiz, viejo), 'utf8');
    assert.match(atajo, /spawnSync\(/, 'el atajo lanza un proceso: sin eso esta prueba no mira nada');
    assert.deepStrictEqual(lanzamientos(atajo, viejo), []);
    const clases = (src, rel) => lanzamientos(src, rel).map((l) => l.clase);
    assert.deepStrictEqual(clases(atajo, 'scripts/ci/otra-ruta/guion.js'), ['sin'], 'en otra ruta no es el atajo que se generó');
    assert.deepStrictEqual(clases(`${atajo}require('child_process').spawnSync('git', ['x']);\n`, viejo), ['sin', 'sin'], 'tocado a mano, se mide entero');
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});

test(`ProcessTimeouts_Family — todo proceso de los ganchos y la CI lleva tope (lo de antes, en la lista con ${FICHA})`, () => {
  const archivos = familia();
  assert.ok(archivos.length > 50, `la familia salió con ${archivos.length} archivos: el recorrido no encontró las carpetas`);
  const nuevos = []; const bajaron = []; const hoy = {};
  for (const f of archivos) {
    const rel = path.relative(RAIZ, f).split(path.sep).join('/');
    const sin = lanzamientos(fs.readFileSync(f, 'utf8'), rel).filter((l) => l.clase === 'sin' || l.clase === 'opcional');
    if (sin.length) hoy[rel] = sin.length;
    const antes = PENDIENTES[rel] || 0;
    if (sin.length > antes) nuevos.push(`${rel}: ${sin.map((l) => `${l.renglon} ${l.funcion}${l.clase === 'opcional' ? ' (tope opcional)' : ''}`).join(', ')}${antes ? ` (la lista admite ${antes})` : ''}`);
    else if (sin.length < antes) bajaron.push(`${rel}: ${antes} → ${sin.length}`);
  }
  for (const rel of Object.keys(PENDIENTES)) if (!archivos.some((f) => path.relative(RAIZ, f).split(path.sep).join('/') === rel)) bajaron.push(`${rel}: ya no está en la familia`);
  assert.deepStrictEqual(nuevos, [], `procesos sin tope de tiempo en los ganchos o la CI. Cada uno lleva «timeout» en sus opciones, se lanza de fondo (detached: true) o declara «sin-tope: <motivo>» en su renglón:\n  ${nuevos.join('\n  ')}`);
  assert.deepStrictEqual(bajaron, [], `bien: bajaron procesos sin tope. Bajá su número en PENDIENTES (o sacalo de la lista):\n  ${bajaron.join('\n  ')}`);
});
