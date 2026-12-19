'use strict';
/**
 * edit-check.js — control de después de editar: si lo que se acaba de editar en un repo del arnés no carga, se lo dice a
 * la sesión en el mismo turno. Sólo habla si hay algo.
 *
 * POR QUÉ EXISTE. Un error de sintaxis (un paréntesis sin cerrar, un U+2028 crudo dentro de una expresión regular)
 * aparecía una hora después, en la CI. `node --check` y `bash -n` lo ven en centésimas de segundo.
 *
 * QUÉ MIRA. Los .js y .cjs del alcance del lint (las cuatro carpetas, sin pruebas, fixtures, vendor ni guiones de la
 * herramienta Workflow) con `node --check`, y los .sh de las mismas carpetas, sin pruebas ni fixtures, con `bash -n`.
 * Si el .js carga y el repo trae el lint con su línea de base, mira también el lint de ese archivo, sin instalar nada:
 * sin las herramientas calla (las instala y las mira el commit).
 *
 * CÓMO FALLA. Nunca frena: la edición ya ocurrió. Lo que no pudo mirar (un programa que no arranca, el lint que no
 * midió, el tope de 3 s) queda en el registro de fallas de los ganchos, y no dice que está todo bien.
 * El aviso va sólo a la sesión (`reminder`), nunca a la pantalla de la persona.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { slashPath } = require('./path-resolver.js');

const NAME = 'edit-check';
const BUDGET_MS = 3000;
const SCOPE_DIRS = ['scripts/', 'skills/tycon-pipeline/scripts/', 'build/', 'integrations/'];
const MAX_TESTS = 5;
const MAX_ERROR_LINES = 12;
const MAX_LINT_LINES = 30;
// salidas del lint de un archivo: 0 sin hallazgos nuevos, 1 hallazgos nuevos, 3 no medido, 4 sin herramientas
const LINT_NEWS = 1;
const LINT_NO_TOOLS = 4;

/** Qué chequeo le toca a `rel` (relativa a la raíz del repo): 'js', 'sh' o null. */
function kindOf(rel) {
  const r = slashPath(rel);
  if (!SCOPE_DIRS.some((d) => r.startsWith(d))) return null;
  if (/(^|\/)(tests?|fixtures|vendor|node_modules)\//.test(r)) return null;
  if (/\.c?js$/.test(r)) return /\.workflow\.js$/.test(r) || /\.test\.c?js$/.test(r) ? null : 'js';
  if (/\.sh$/.test(r)) return /\.test\.sh$/.test(r) ? null : 'sh';
  return null;
}

/** Anota una falla del propio chequeo en hook-errors.log, con la forma de las del despachador. Nunca tira. */
function logFailure(home, motivo) {
  try {
    const { stateDir } = require('./state-dir.js');
    const dir = stateDir(home);
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'hook-errors.log'),
      `[${new Date().toISOString()}] dispatch handler "${NAME}" FAILED OPEN: ${motivo}\n\n`, 'utf8');
  } catch { /* el registro es ayuda, no la decisión */ }
}

/** Corre un programa con lo que queda del tope. `{ timedOut }`, `{ error }` o el resultado de spawnSync. */
function runWithin(cmd, args, { cwd, env, deadline, now }) {
  const left = Math.floor(deadline - now());
  if (left <= 0) return { timedOut: true };
  const r = spawnSync(cmd, args, { cwd, env, encoding: 'utf8', timeout: left, maxBuffer: 8 * 1024 * 1024, windowsHide: true });
  if (r.error && r.error.code === 'ETIMEDOUT') return { timedOut: true };
  if (r.error) return { error: r.error };
  if (r.signal) return { error: new Error(`terminó por la señal ${r.signal}`) };
  return r;
}

// sin la pila de Node ni su versión: a la sesión le sirven el archivo, el renglón y el error
const firstLines = (text, n) => {
  const lines = String(text || '').replace(/\s+$/, '').split('\n')
    .filter((l) => !/^\s+at /.test(l) && !/^Node\.js v\d/.test(l));
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  return lines.length > n ? [...lines.slice(0, n), `… (${lines.length - n} renglones más)`].join('\n') : lines.join('\n');
};

/** La línea de las pruebas que nombran el archivo: hasta 5 y cuántas más; sin ninguna, lo dice. null si no se pudo buscar. */
function coveringTestsLine(root, rel, opts) {
  const base = path.posix.basename(rel);
  const r = runWithin('git', ['-C', root, 'grep', '-l', '-F', '-e', base, '--', 'scripts/tests', 'skills/*/scripts/tests/*'], opts);
  if (r.timedOut || r.error || (r.status !== 0 && r.status !== 1)) return null;
  const tests = String(r.stdout).split('\n').filter(Boolean).filter((f) => f !== rel).sort();
  if (!tests.length) return `Pruebas que nombran ${base}: ninguna prueba lo nombra.`;
  const more = tests.length - MAX_TESTS;
  return `Pruebas que nombran ${base}: ${tests.slice(0, MAX_TESTS).join(', ')}${more > 0 ? ` y ${more} más` : ''}.`;
}

/** La raíz real del repo de `dir`, o null. */
function repoRoot(dir, opts) {
  const r = runWithin('git', ['-C', dir, 'rev-parse', '--show-toplevel'], opts);
  if (r.timedOut || r.error || r.status !== 0) return null;
  try { return fs.realpathSync(String(r.stdout).trim()); } catch { return null; }
}

/**
 * El chequeo, con lo que se puede cambiar en una prueba: `deps` = { isHarnessRepo, home, env, node, bash, budgetMs,
 * now, lintScript(root) }. Devuelve `{ reminder }` o null.
 */
function check(event, deps = {}) {
  const ti = event && event.tool_input;
  const filePath = ti && (ti.file_path || ti.path);
  if (typeof filePath !== 'string' || !/\.(c?js|sh)$/.test(filePath)) return null;
  const isHarness = deps.isHarnessRepo || ((p) => require('./story-gate-io.js').isHarnessRepo(p));
  if (!isHarness(filePath)) return null;

  const home = deps.home || os.homedir();
  const now = deps.now || (() => performance.now());
  const budget = deps.budgetMs || BUDGET_MS;
  const deadline = now() + budget;
  const env = deps.env || process.env;
  const fail = (motivo) => logFailure(home, motivo);

  let real;
  try { real = fs.realpathSync(filePath); } catch (e) {
    fail(`no pude leer ${filePath} (${e.code || e.message})`);
    return null;
  }
  const root = repoRoot(path.dirname(real), { env, deadline, now });
  if (!root) return null;
  const rel = path.relative(root, real).split(path.sep).join('/');
  const kind = kindOf(rel);
  if (!kind) return null;

  const opts = { cwd: root, env, deadline, now };
  const timedOut = (paso) => fail(`${rel}: pasó el tope de ${budget / 1000} s (${paso}); no se miró todo`);
  const parts = [];

  const [cmd, args, label] = kind === 'js'
    ? [deps.node || process.execPath, ['--check', real], 'node --check']
    : [deps.bash || 'bash', ['-n', real], 'bash -n'];
  const syn = runWithin(cmd, args, opts);
  if (syn.timedOut) { timedOut(label); return null; }
  if (syn.error) { fail(`${rel}: ${label} no arrancó (${syn.error.code || syn.error.message})`); return null; }
  if (syn.status !== 0) {
    parts.push(`⚠ edit-check — ${rel} no carga (${label}):\n${firstLines(syn.stderr || syn.stdout, MAX_ERROR_LINES)}`);
  } else if (kind === 'js') {
    const script = deps.lintScript ? deps.lintScript(root) : path.join(root, 'scripts', 'ci', 'lint-baseline.js');
    if (fs.existsSync(script)) {
      const lint = runWithin(deps.node || process.execPath, [script, 'check', '--file', rel, '--root', root], opts);
      if (lint.timedOut) timedOut('lint');
      else if (lint.error) fail(`${rel}: el lint no arrancó (${lint.error.code || lint.error.message})`);
      else if (lint.status === LINT_NEWS) parts.push(`⚠ edit-check — ${rel} suma hallazgos de lint que la línea de base no tiene:\n${firstLines(lint.stdout, MAX_LINT_LINES)}`);
      else if (lint.status !== 0 && lint.status !== LINT_NO_TOOLS) {
        fail(`${rel}: el lint no midió (exit ${lint.status}): ${firstLines(lint.stdout || lint.stderr, 3)}`);
      }
    }
  }
  if (!parts.length) return null;

  const tests = coveringTestsLine(root, rel, opts);
  if (tests) parts.push(tests);
  else fail(`${rel}: no pude buscar las pruebas que lo nombran`);
  return { reminder: parts.join('\n') };
}

/** El control de la cadena `post-edit` del despachador. */
function handle(event) {
  return check(event);
}

module.exports = { handle, check, kindOf, coveringTestsLine, BUDGET_MS };
