'use strict';
// el piso de Node: con uno viejo, este guion se vuelve a lanzar con el Node del arnés o lo dice en una línea
if (require.main === module) { try { require('./node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
if (require.main === module) try { require('./script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
/**
 * project-test-run.js — corre una prueba que queda en el repo del proyecto como la correría su CI: sin la HOME de quien la
 * lanza y sin las variables del arnés.
 *
 * Una prueba de evidencia que carga algo de la carpeta del arnés pasa en la máquina del dev y falla en la CI del proyecto
 * (#2156). `smoke-run.sh --project-test` la corre otra vez, después de un verde, con este ambiente:
 *   - `HOME` y `USERPROFILE` son una carpeta nueva y vacía;
 *   - no llega ninguna variable `TYCON_*` (salvo `TYCON_TEST_RUN`, la marca de prueba), `CLAUDE*` ni `CODEX_*`;
 *   - `NODE_OPTIONS` y `NODE_PATH` no llegan si nombran la carpeta del arnés o las suyas en la HOME (los nombres, de
 *     scripts/setup/harness/tycon-home.js, con la carpeta propia donde esté; también la de Codex);
 *   - pasan los cachés que viven en la HOME y que la CI también tiene: el de npm (`npm_config_cache`), los navegadores de
 *     Playwright (`PLAYWRIGHT_BROWSERS_PATH`) y los paquetes de NuGet (`NUGET_PACKAGES`). Sin ellos, una HOME vacía daría
 *     rojos falsos, y una restauración de .NET dejaría `obj/` apuntando a la HOME temporal, que se borra al terminar.
 * El comando lo corre el mismo shell que corrió la primera vez (`--shell`, el bash de smoke-run.sh): así `npx` y los
 * `.cmd` de Windows se resuelven igual en las dos corridas.
 * Lo que no ve: una ruta absoluta a la carpeta del arnés sigue al alcance. La ataja, en los tres sistemas, el freno de
 * commit (scripts/ci/check-test-machine-paths.js).
 *
 * CLI (lo llama smoke-run.sh):
 *   project-test-run.js exec [--shell <bash>] -- <comando…>   corre el comando y sale con su código (2 si no lo pudo lanzar)
 *   project-test-run.js limit                imprime el límite, en una línea
 * Casos: scripts/tests/smoke-without-harness.test.sh
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const LIMITE = 'sin la HOME ni las variables del arnés; una ruta absoluta a la carpeta del arnés sigue al alcance y la ataja el freno de commit (check-test-machine-paths.js)';
const RAIZ_ARNES = path.join(__dirname, '..', '..', '..', '..');

const fold = (s) => (process.platform === 'win32' || process.platform === 'darwin' ? s.toLowerCase() : s);
// con barras de un solo tipo: Git Bash deja `/` en NODE_OPTIONS y path.join pone `\` en Windows
const barras = (s) => fold(String(s)).replace(/\\/g, '/');
function nombraAlguna(valor, carpetas) {
  const v = barras(valor);
  return carpetas.some((c) => c && v.includes(barras(c)));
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
  // los nombres, de tycon-home.js; en un clon de skills sin scripts/ al lado, la carpeta de Claude Code la da
  // state-dir.js (que tiene su respaldo) y la propia, su nombre de siempre
  let th = null;
  try { th = require(path.join(RAIZ_ARNES, 'scripts', 'setup', 'harness', 'tycon-home.js')); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; }
  // la carpeta propia la dice tycon-home.js (con la variable que la mueve, si está); una mal puesta no frena esta corrida
  let propia = path.join(casa, th ? th.OWN_DIR_NAME : '.tycon');
  if (th) { try { propia = th.home({ env }); } catch (_e) { /* la de siempre */ } }
  const propias = [RAIZ_ARNES, path.join(casa, th ? th.OWN_DIR_NAME : '.tycon'), propia, require('./state-dir.js').claudeDir(casa), env.CODEX_HOME || path.join(casa, '.codex')];
  const carpetas = [];
  for (const d of propias) if (d) carpetas.push(d, realOIgual(d));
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
  out.NUGET_PACKAGES = env.NUGET_PACKAGES || path.join(casa, '.nuget', 'packages');
  return out;
}

function exec(argv, { env = process.env, shell = null } = {}) {
  if (!argv.length) { process.stderr.write('project-test-run.js exec: falta el comando después de --\n'); return 2; }
  let casaNueva;
  try { casaNueva = fs.mkdtempSync(path.join(os.tmpdir(), 'sin-arnes-')); } catch (e) {
    process.stderr.write(`project-test-run.js: no pude crear la HOME temporal (${e.message})\n`);
    return 2;
  }
  try {
    const [prog, args] = shell ? [shell, ['-c', '"$@"', 'sin-arnes', ...argv]] : [argv[0], argv.slice(1)];
    const r = spawnSync(prog, args, { env: ambiente(env, casaNueva), stdio: 'inherit', windowsHide: true });
    if (r.error) { process.stderr.write(`project-test-run.js: no pude lanzar ${prog} (${r.error.message})\n`); return 2; }
    if (r.status === null) return 128 + (os.constants.signals[r.signal] || 0);
    return r.status;
  } finally {
    try { fs.rmSync(casaNueva, { recursive: true, force: true }); } catch { /* una carpeta temporal que no se borra no cambia el resultado */ }
  }
}

if (require.main === module) {
  const [sub, ...resto] = process.argv.slice(2);
  if (sub === 'limit') { process.stdout.write(`${LIMITE}\n`); process.exit(0); }
  let shell = null;
  if (sub === 'exec' && resto[0] === '--shell' && resto[1]) { shell = resto[1]; resto.splice(0, 2); }
  if (sub === 'exec' && resto[0] === '--') process.exit(exec(resto.slice(1), { shell }));
  process.stderr.write('uso: project-test-run.js exec -- <comando…> | project-test-run.js limit\n');
  process.exit(2);
}

module.exports = { ambiente, exec, LIMITE };
