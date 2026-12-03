#!/usr/bin/env node
'use strict';
if (require.main === module) { try { require('../lib/node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
/**
 * check-test-machine-paths.js — una prueba que queda en el repo del proyecto no carga nada de esta máquina ni del arnés.
 *
 * El pipeline escribe pruebas que quedan en el repo del proyecto (la evidencia de una capa de la maqueta, por ejemplo).
 * Si una carga un ayudante desde la carpeta del arnés o desde una ruta de la máquina
 * (un `require` de la ruta de la casa de la persona), pasa en esa máquina y en la CI del proyecto da `Cannot find module`:
 * la suite queda roja y el despliegue no sale. Este control mira los renglones que el commit AGREGA en los archivos de
 * prueba (`*.test.*`, `*.spec.*`, `*.cy.*`, `*.e2e.*`, `*_test.*`, y lo que está bajo `test/`, `tests/`, `__tests__/`, `spec/`,
 * `e2e/`, `playwright/`, `cypress/`)
 * y frena:
 *   · el argumento de un `require` (o del que arma `createRequire`), de un `import` o de un `from` que es una ruta de una
 *     máquina: `/home/…`, `/Users/…`, `/root/…`, `C:\Users\…`. `~/…` no: es el alias de la raíz en Nuxt, Vite o Remix, y
 *     Node no lo expande;
 *   · un texto que nombre la carpeta del arnés instalado (la casa propia, el lugar en la carpeta de Claude Code o las
 *     skills instaladas, con los nombres que da tycon-home.js; o `tycon-pipeline/scripts`) en un renglón que carga algo
 *     o arma una ruta (`require`, `import`, `from`, `path.join`,
 *     `homedir`, `HOME`). Como dato de la prueba (un mensaje esperado), no frena.
 * Un `import` de `/src/…` (la raíz de Vite) no es de la máquina y no frena; un renglón de comentario no se mira. En el
 * repo del arnés (su clon trae
 * `scripts/install-tycon-hooks.sh`, o `skills/tycon-pipeline`) no aplica: sus pruebas prueban esas rutas.
 *
 * El ayudante de la capa se copia al repo con `qa-guide.js vendor-layer-probe --to <ruta>`; la salida lo dice.
 *
 * Uso:
 *   node check-test-machine-paths.js --staged --repo <dir>          # lo que va a entrar en el commit
 *   node check-test-machine-paths.js --range <base>..<punta> --repo <dir>
 * Sale 0 si no hay nada (o no aplica) · 1 si una prueba carga algo de la máquina o del arnés · 2 si no se pudo mirar.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const DE_PRUEBA = /(^|\/)(test|tests|__tests__|spec|e2e|playwright|cypress)\/|[._](test|spec|cy|e2e)\.[cm]?[jt]sx?$/i;
const CODIGO = /\.(c|m)?(j|t)sx?$|\.vue$/i;
// el texto entre comillas de un renglón (sin volver a probar una barra: una comilla sin cerrar no cuelga el commit)
const TEXTOS = /(['"`])((?:\\.|(?!\1)[^\\])*)\1/g;
// lo que se carga: el argumento de un require (o del que arma createRequire, que se llama como sea: requerir, req…), de
// un import() o de un from, y el de un import sin nombres
const CARGADO = /(?:\b(?:\w*[Rr]equire|\w*[Rr]equerir|req)(?:\.resolve)?\s*\(\s*|\bimport\s*\(\s*|\bfrom\s*|^\s*import\s*)(['"`])((?:\\.|(?!\1)[^\\])*)\1/g;
const DE_MAQUINA = /^(\/(home|Users|root)\/|[A-Za-z]:(\\\\|\\|\/)Users(\\\\|\\|\/))/;
const COMENTARIO = /^\s*(\/\/|\/\*|\*|#)/;
// un renglón que carga algo o arma una ruta: ahí la carpeta del arnés es lo que se carga, no un dato de la prueba
const ARMA_RUTA = /\b(\w*[Rr]equire|\w*[Rr]equerir|req|import|from|createRequire|homedir|resolve|join)\b|\bHOME\b|\bprocess\.env\b/;
// los nombres de la carpeta del arnés instalado salen de tycon-home.js (la casa propia, el lugar y las skills), no de
// copias escritas acá
const DEL_ARNES = (() => {
  const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const S = '[\\\\/]+';
  try {
    const th = require('../setup/harness/tycon-home.js');
    const claude = esc(path.basename(th.claudeDir(path.sep)));
    const skills = esc(path.basename(th.installedSkillsDir(path.sep)));
    return new RegExp(`${esc(th.OWN_DIR_NAME)}${S}harness|${claude}${S}(${esc(th.PLACE_NAME)}|${esc(th.LEGACY_PLACE_NAME)}|${skills})|tycon-pipeline${S}scripts`, 'i');
  } catch (_) { return /tycon-pipeline[\\/]+scripts/i; }   // una copia suelta sin el arnés al lado: sólo lo de las skills
})();

/** Si `dir` es un clon del arnés: ahí las pruebas prueban sus propias rutas. */
function esElArnes(dir) {
  return fs.existsSync(path.join(dir, 'scripts', 'install-tycon-hooks.sh')) || fs.existsSync(path.join(dir, 'skills', 'tycon-pipeline'));
}

/** Los hallazgos de un renglón agregado: `null` o el motivo. */
function motivoDe(linea) {
  if (COMENTARIO.test(linea)) return null;
  const textos = [...linea.matchAll(TEXTOS)].map((m) => m[2]);
  if (ARMA_RUTA.test(linea) && textos.some((t) => DEL_ARNES.test(t))) return 'carga algo de la carpeta del arnés instalado';
  if ([...linea.matchAll(CARGADO)].some((m) => DE_MAQUINA.test(m[2]))) return 'carga código de una ruta de esta máquina';
  return null;
}

/** Los renglones agregados por archivo de un diff `-U0`: `[{ archivo, renglon, texto }]`. */
function agregados(diff) {
  const out = [];
  let archivo = null;
  let n = 0;
  for (const l of diff.split('\n')) {
    if (l.startsWith('+++ ')) { archivo = l.startsWith('+++ b/') ? l.slice(6) : null; continue; }
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
    if (h) { n = Number(h[1]); continue; }
    if (!archivo) continue;
    if (l.startsWith('+')) { out.push({ archivo, renglon: n, texto: l.slice(1) }); n += 1; }
  }
  return out;
}

function revisar({ repo, staged, rango }) {
  if (esElArnes(repo)) return { aplica: false, hallazgos: [] };
  const args = ['-C', repo, 'diff', '--no-color', '--no-ext-diff', '-U0', '--diff-filter=AMR'];
  if (staged) args.push('--cached'); else args.push(rango);
  const r = spawnSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`git diff falló: ${(r.stderr || '').trim().split('\n')[0]}`);
  const hallazgos = [];
  for (const a of agregados(r.stdout)) {
    if (!DE_PRUEBA.test(a.archivo) || !CODIGO.test(a.archivo)) continue;
    const motivo = motivoDe(a.texto);
    if (motivo) hallazgos.push({ ...a, motivo });
  }
  return { aplica: true, hallazgos };
}

function main(argv) {
  const opt = (n) => { const i = argv.indexOf(n); return i !== -1 ? argv[i + 1] : null; };
  const repo = path.resolve(opt('--repo') || '.');
  const staged = argv.includes('--staged');
  const rango = opt('--range');
  if (!staged && !rango) { process.stderr.write('uso: check-test-machine-paths.js (--staged | --range <base>..<punta>) --repo <dir>\n'); return 2; }
  if (rango && !/^[A-Za-z0-9_./~^-]+\.\.\.?[A-Za-z0-9_./~^-]+$/.test(rango)) { process.stderr.write(`--range «${rango}» no tiene la forma <base>..<punta>\n`); return 2; }
  let res;
  try { res = revisar({ repo, staged, rango }); } catch (e) {
    process.stderr.write(`⚠️ no pude mirar si las pruebas cargan algo de la máquina: ${e.message}\n`); return 2;
  }
  if (!res.hallazgos.length) return 0;
  const qa = path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'qa-guide.js');
  process.stderr.write('⛔ una prueba del repo carga algo de esta máquina o del arnés: pasa acá y en la CI del proyecto da «Cannot find module».\n');
  for (const h of res.hallazgos.slice(0, 20)) process.stderr.write(`   ${h.archivo}:${h.renglon} — ${h.motivo}: ${h.texto.trim().slice(0, 160)}\n`);
  if (res.hallazgos.length > 20) process.stderr.write(`   … y ${res.hallazgos.length - 20} más\n`);
  process.stderr.write('   Una prueba que queda en el repo del proyecto nunca carga nada de la carpeta del arnés. El ayudante de la capa se copia\n');
  process.stderr.write(`   al repo, sin dependencias: node "${qa}" vendor-layer-probe --to <carpeta de pruebas>/layer-probe.js\n`);
  process.stderr.write('   y la prueba lo carga con una ruta relativa.\n');
  return 1;
}

module.exports = { motivoDe, agregados, revisar, esElArnes, DE_PRUEBA };
if (require.main === module) process.exit(main(process.argv.slice(2)));
