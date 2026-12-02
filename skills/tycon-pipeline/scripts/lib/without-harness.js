'use strict';
// el piso de Node: con uno viejo, este guion se vuelve a lanzar con el Node del arnés o lo dice en una línea
if (require.main === module) { try { require('./node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
/**
 * without-harness.js — corre una prueba que queda en el repo del proyecto como la correría su CI: sin la HOME de quien la
 * lanza y sin las variables del arnés.
 *
 * Una prueba de evidencia que carga algo de la carpeta del arnés pasa en la máquina del dev y falla en la CI del proyecto
 * (#2156). `smoke-run.sh --project-test` la corre otra vez, después de un verde, con este ambiente:
 *   - `HOME` y `USERPROFILE` son una carpeta nueva y vacía;
 *   - no llega ninguna variable `TYCON_*` (salvo `TYCON_TEST_RUN`, la marca de prueba), `CLAUDE*` ni `CODEX_*`;
 *   - `NODE_OPTIONS` y `NODE_PATH` no llegan si nombran la carpeta del arnés o las suyas en la HOME (`.tycon`, `.claude`,
 *     `.codex`);
 *   - pasan el caché de npm (`npm_config_cache`) y los navegadores de Playwright (`PLAYWRIGHT_BROWSERS_PATH`), que viven
 *     en la HOME y que la CI también tiene: sin ellos, una HOME vacía daría rojos falsos.
 * Lo que no ve: una ruta absoluta a la carpeta del arnés sigue al alcance. La ataja, en los tres sistemas, el freno de
 * commit (scripts/ci/check-test-machine-paths.js).
 *
 * CLI (lo llama smoke-run.sh):
 *   without-harness.js exec -- <comando…>   corre el comando y sale con su código (2 si no lo pudo lanzar)
 *   without-harness.js limit                imprime el límite, en una línea
 * Casos: scripts/tests/smoke-without-harness.test.sh
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const LIMITE = 'sin la HOME ni las variables del arnés; una ruta absoluta a la carpeta del arnés sigue al alcance y la ataja el freno de commit (check-test-machine-paths.js)';
const RAIZ_ARNES = path.join(__dirname, '..', '..', '..', '..');

const fold = (s) => (process.platform === 'win32' || process.platform === 'darwin' ? s.toLowerCase() : s);
function nombraAlguna(valor, carpetas) {
  const v = fold(String(valor));
  return carpetas.some((c) => c && v.includes(fold(c)));
}
function realOIgual(p) { try { return fs.realpathSync(p); } catch { return p; } }

/** Dónde deja Playwright sus navegadores si nadie lo dice. */
function navegadoresPorDefecto(env, casa) {
  if (process.platform === 'win32') return env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'ms-playwright') : null;
  if (process.platform === 'darwin') return path.join(casa, 'Library', 'Caches', 'ms-playwright');
  return path.join(env.XDG_CACHE_HOME || path.join(casa, '.cache'), 'ms-playwright');
}
/** El caché de npm si nadie lo dice. */
function cacheNpmPorDefecto(env, casa) {
  if (process.platform === 'win32') return env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'npm-cache') : null;
  return path.join(casa, '.npm');
}

/**
 * El ambiente de la segunda corrida. `casaNueva`: la HOME vacía. `env`: el de quien la lanza.
 */
function ambiente(env, casaNueva) {
  const casa = env.HOME || env.USERPROFILE || os.homedir();
  // las carpetas del arnés, no la HOME entera: un NODE_OPTIONS que carga algo del repo del proyecto (que suele vivir bajo
  // la HOME) es del proyecto y llega
  const carpetas = [RAIZ_ARNES, realOIgual(RAIZ_ARNES)];
  for (const d of ['.tycon', '.claude', '.codex']) carpetas.push(path.join(casa, d), realOIgual(path.join(casa, d)));
  const out = {};
  for (const [k, v] of Object.entries(env)) {
    if (/^TYCON_/.test(k) && k !== 'TYCON_TEST_RUN') continue;
    if (/^CLAUDE/.test(k) || /^CODEX_/.test(k)) continue;
    if ((k === 'NODE_OPTIONS' || k === 'NODE_PATH') && nombraAlguna(v, carpetas)) continue;
    out[k] = v;
  }
  out.HOME = casaNueva;
  if (process.platform === 'win32' || env.USERPROFILE) out.USERPROFILE = casaNueva;
  const npm = env.npm_config_cache || env.NPM_CONFIG_CACHE || cacheNpmPorDefecto(env, casa);
  if (npm) out.npm_config_cache = npm;
  const nav = env.PLAYWRIGHT_BROWSERS_PATH || navegadoresPorDefecto(env, casa);
  if (nav && (env.PLAYWRIGHT_BROWSERS_PATH || fs.existsSync(nav))) out.PLAYWRIGHT_BROWSERS_PATH = nav;
  return out;
}

function exec(argv, { env = process.env } = {}) {
  if (!argv.length) { process.stderr.write('without-harness.js exec: falta el comando después de --\n'); return 2; }
  let casaNueva;
  try { casaNueva = fs.mkdtempSync(path.join(os.tmpdir(), 'sin-arnes-')); } catch (e) {
    process.stderr.write(`without-harness.js: no pude crear la HOME temporal (${e.message})\n`);
    return 2;
  }
  try {
    const r = spawnSync(argv[0], argv.slice(1), { env: ambiente(env, casaNueva), stdio: 'inherit', windowsHide: true });
    if (r.error) { process.stderr.write(`without-harness.js: no pude lanzar ${argv[0]} (${r.error.message})\n`); return 2; }
    if (r.status === null) return 128 + (os.constants.signals[r.signal] || 0);
    return r.status;
  } finally {
    try { fs.rmSync(casaNueva, { recursive: true, force: true }); } catch { /* una carpeta temporal que no se borra no cambia el resultado */ }
  }
}

if (require.main === module) {
  const [sub, ...resto] = process.argv.slice(2);
  if (sub === 'limit') { process.stdout.write(`${LIMITE}\n`); process.exit(0); }
  if (sub === 'exec' && resto[0] === '--') process.exit(exec(resto.slice(1)));
  process.stderr.write('uso: without-harness.js exec -- <comando…> | without-harness.js limit\n');
  process.exit(2);
}

module.exports = { ambiente, exec, LIMITE };
