'use strict';

/**
 * quick-suite-machine-independent.test.js — la suite rápida del arranque prueba el ARNÉS, no el disco del dev.
 *
 * El instalador corre en cada arranque cinco suites rápidas, y la actualización automática rechaza toda versión cuya
 * salida diga «FALLÓ» (vuelve sola a la anterior). Una de esas cinco, `config-lint.test.js`, tiene un caso que recorre
 * `~/SourceCode` y exige que la configuración de CADA proyecto de la máquina use sólo llaves conocidas. En una
 * notebook con un proyecto viejo (una llave `advisors:` en la raíz) ese caso fallaría siempre: la máquina rechazaría
 * cada versión nueva y quedaría atrás sin que el arnés tuviera nada roto. Una configuración vieja de un proyecto es un
 * aviso para ese proyecto, no un motivo para que el arnés no se actualice.
 *
 * Lo que sostiene:
 *   · la suite rápida —la lista EXACTA del instalador— pasa con una HOME que trae un proyecto con una llave
 *     desconocida;
 *   · el espejo: el caso que mira las configuraciones reales sigue existiendo (en su propia suite, fuera del
 *     arranque) y SÍ informa esa misma HOME, con el archivo y la llave, sin cambiar de color. Sacarlo del arranque no es
 *     apagarlo, y el color no depende de los repos de la máquina (T-1719);
 *   · la familia: ninguna prueba .js lee la raíz de repos de la máquina (`os.homedir()` + `SourceCode`) fuera de una
 *     lista cerrada de las que sólo informan o sólo buscan el arnés. Una nueva que decide su color con los repos que
 *     tiene cada Mac da verde en una y rojo en otra sin ningún cambio. Los guiones .sh no entran en la cuenta: arman
 *     una HOME de laboratorio;
 *   · lo mismo por el AMBIENTE: un dev que deja exportada una variable que el propio arnés le recomienda subir
 *     (`TYCON_STORY_SCAN_BUDGET_MS`, «subilo si el repo es grande») no voltea la suite. `story-discovery.test.js` no
 *     lee el presupuesto «por defecto» del ambiente;
 *   · lo mismo por el LUGAR: con las skills en un clon aparte (sólo skills/, agents/ y packs/, sin las guías ni los
 *     guiones del arnés), la suite rápida pasa. Una que lee algo de afuera daría rojo en cada arranque de esas máquinas.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { sinGitDelPadre } = require('../lib/clean-git-env');

const RAIZ = path.resolve(__dirname, '..', '..');
const INSTALADOR = path.join(RAIZ, 'scripts', 'install-tycon-hooks.sh');
const SKILLS = path.join(RAIZ, 'skills');
const REAL_CONFIGS = path.join(SKILLS, 'tycon-pipeline', 'scripts', 'tests', 'config-lint-real-configs.test.js');

/** Las suites rápidas tal como las lista el instalador (el bloque `UNIT_TESTS=( … )`). */
function quickSuites() {
  const sh = fs.readFileSync(INSTALADOR, 'utf8');
  const m = sh.match(/UNIT_TESTS=\(\n([\s\S]*?)\n\s*\)/);
  assert.ok(m, 'no encontré el bloque UNIT_TESTS=( … ) en el instalador');
  const rutas = [...m[1].matchAll(/"\$UT_SKILLS\/([^"]+)"/g)].map((x) => path.join(SKILLS, x[1]));
  assert.ok(rutas.length >= 5, `el instalador lista ${rutas.length} suites rápidas; esperaba al menos cinco`);
  for (const r of rutas) assert.ok(fs.existsSync(r), `el instalador lista una suite rápida que no existe: ${r}`);
  return rutas;
}

/** Una HOME con un proyecto cuya configuración usa una llave que el catálogo no conoce. */
function homeConProyectoViejo() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'quick-suite-home-'));
  const tycon = path.join(home, 'SourceCode', 'ProyectoViejo', 'Backend', '.tycon');
  fs.mkdirSync(tycon, { recursive: true });
  fs.writeFileSync(path.join(tycon, 'advisors.yaml'), 'advisors:\n  skip: []\n');
  return home;
}

function correr(archivos, home, extra) {
  // Sin NODE_TEST_CONTEXT: corriendo dentro de `node --test`, el hijo la hereda, se cree un subproceso del corredor y
  // sale 0 aunque falle (medido al escribir esta prueba: el primer caso dio verde con la suite en rojo).
  const env = sinGitDelPadre({ HOME: home, USERPROFILE: home, TYCON_SKILLS_DIR: SKILLS }, extra);
  delete env.NODE_TEST_CONTEXT;
  return spawnSync(process.execPath, ['--test', ...archivos], {
    cwd: os.tmpdir(),
    env,
    encoding: 'utf8',
    timeout: 180000,
  });
}

test('la suite rápida del arranque pasa aunque un proyecto de la máquina tenga una configuración vieja', () => {
  const home = homeConProyectoViejo();
  try {
    const r = correr(quickSuites(), home);
    assert.equal(r.status, 0,
      'la suite rápida falló por una configuración de proyecto: la actualización automática rechazaría toda versión nueva\n'
      + (r.stdout || '').split('\n').filter((l) => /not ok|✖|AssertionError|dispara/.test(l)).slice(0, 8).join('\n'));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('la suite rápida del arranque pasa con el presupuesto de escaneo subido en el ambiente del dev', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'quick-suite-home-'));
  try {
    const r = correr(quickSuites(), home, { TYCON_STORY_SCAN_BUDGET_MS: '2000' });
    assert.equal(r.status, 0,
      'la suite rápida falló por una variable que el arnés le recomienda al dev subir\n'
      + (r.stdout || '').split('\n').filter((l) => /not ok|✖|AssertionError/.test(l)).slice(0, 8).join('\n'));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('espejo: el caso de las configuraciones reales sigue vivo fuera del arranque, informa esa llave y no cambia de color', () => {
  // El color no depende de los repos de la máquina (T-1719): la llave vieja de un proyecto es un aviso para ese proyecto.
  // Se informa como diagnóstico, con el archivo y la llave; el catálogo se mide con copias guardadas.
  assert.ok(fs.existsSync(REAL_CONFIGS), `falta ${REAL_CONFIGS}: el caso de las configuraciones reales se perdió`);
  assert.ok(!quickSuites().includes(REAL_CONFIGS), 'el caso de las configuraciones reales volvió a la suite del arranque');
  const home = homeConProyectoViejo();
  try {
    const r = correr([REAL_CONFIGS], home);
    assert.equal(r.status, 0, `con una llave desconocida en un proyecto de la máquina, la prueba no cambia de color\n${(r.stdout || '').slice(0, 1200)}`);
    assert.match(r.stdout || '', /ProyectoViejo[^\n]*advisors/, 'el aviso tiene que nombrar la configuración y la llave que lo disparan');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('la suite rápida del arranque pasa con las skills en un clon aparte, sin el resto del arnés al lado', () => {
  // Un clon de skills aparte trae skills/, agents/ y packs/, y nada más: ni las guías ni los guiones del arnés. Una suite
  // rápida que lee algo de afuera (una guía, un guion de scripts/) da rojo en cada arranque de esas máquinas, y la
  // instalación queda a medias.
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'quick-suite-clon-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'quick-suite-home-'));
  try {
    const clon = path.join(base, 'agent-skills');
    for (const d of ['skills', 'agents', 'packs']) {
      if (fs.existsSync(path.join(RAIZ, d))) fs.cpSync(path.join(RAIZ, d), path.join(clon, d), { recursive: true });
    }
    const suites = quickSuites().map((r) => path.join(clon, path.relative(RAIZ, r)));
    // el arnés instalado está en otro lado, como en cada arranque (el que corre la suite es el instalador del arnés): lo
    // encuentra sólo quien lo busca por harness-path.js; una ruta relativa fuera de las skills sigue sin llegar.
    // Por el lanzador de verdad y con el ambiente del arranque: sin TYCON_GUIDES_DIR ni TCG, que el aplicador no
    // exporta, y con la casa vacía que el lanzador les da a las suites (ahí no está el enlace del arnés instalado).
    // Pasarles la variable a mano daba verde mientras cada arranque de esas máquinas salía «FALLÓ» (T-1033, #2744)
    const env = sinGitDelPadre({ HOME: home, USERPROFILE: home, TYCON_SKILLS_DIR: path.join(clon, 'skills') });
    for (const k of ['NODE_TEST_CONTEXT', 'TYCON_GUIDES_DIR', 'TCG', 'TYCON_HOME', 'TYCON_SUITE_TURN']) delete env[k];
    const runner = path.join(RAIZ, 'scripts', 'lib', 'quick-suite-run.js');
    const estado = path.join(base, 'estado');
    const r = spawnSync(process.execPath, [runner, '--state-dir', estado, '--watch', path.join(clon, 'skills', 'tycon-pipeline', 'scripts'), ...suites],
      { cwd: os.tmpdir(), env, encoding: 'utf8', timeout: 180000 });
    assert.equal(r.status, 0,
      'la suite rápida falló con las skills en un clon aparte, corrida como en el arranque: alguna lee algo de fuera de '
      + `las skills o no encuentra el arnés instalado. Diagnóstico: node --test ${suites.join(' ')}\n${(r.stderr || '').slice(0, 800)}`);
    // el lanzador también sale 0 sin correr (el candado o el turno de otro): la marca de corrida verde dice que corrió
    assert.ok(fs.existsSync(path.join(estado, 'quick-suite-ok')), `el lanzador salió 0 sin correr las suites: ${fs.existsSync(path.join(estado, 'quick-suite.log')) ? fs.readFileSync(path.join(estado, 'quick-suite.log'), 'utf8').slice(-400) : 'sin registro'}`);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// Las pruebas .js que leen la raíz de repos de la máquina, cada una con su motivo. Cerrada: una que no está hace fallar la
// prueba, y una que ya no la lee también (excepción muerta).
const LEEN_LOS_REPOS_DE_LA_MAQUINA = Object.freeze({
  'skills/tycon-pipeline/scripts/tests/config-lint-real-configs.test.js': 'informa los avisos de las configuraciones de la máquina; el catálogo se mide con copias guardadas',
  'skills/tycon-pipeline/scripts/tests/guard-config.test.js': 'informa los avisos de los repos de la máquina; el control se mide con un laboratorio',
  'skills/tycon-pipeline/scripts/tests/unit-steps-and-closure.test.js': 'busca el mapa de nombres del arnés entre sus lugares posibles; no juzga ningún repo',
});
const LEE_LA_RAIZ = /homedir\(\)\s*,\s*['"]SourceCode['"]/;

test('ninguna prueba decide su color con los repos que hay en la máquina (T-1719)', () => {
  const r = spawnSync('git', ['-C', RAIZ, 'ls-files', '-z', '--', 'scripts', 'skills'], { encoding: 'utf8', env: sinGitDelPadre() });
  assert.equal(r.status, 0, `no pude listar las pruebas: ${r.stderr}`);
  const pruebas = r.stdout.split('\0').filter((f) => /\.test\.js$/.test(f));
  assert.ok(pruebas.length > 100, `esperaba las pruebas del arnés, encontré ${pruebas.length}`);
  const leen = pruebas.filter((f) => { try { return LEE_LA_RAIZ.test(fs.readFileSync(path.join(RAIZ, f), 'utf8')); } catch (_) { return false; } });
  const nuevas = leen.filter((f) => !LEEN_LOS_REPOS_DE_LA_MAQUINA[f]);
  assert.deepEqual(nuevas, [], 'una prueba lee la raíz de repos de la máquina: su color dependería de los repos de cada Mac. '
    + 'Medí con un laboratorio o con copias guardadas, e informá lo de la máquina con t.diagnostic; si sólo informa, sumala con su motivo');
  const muertas = Object.keys(LEEN_LOS_REPOS_DE_LA_MAQUINA).filter((f) => !leen.includes(f));
  assert.deepEqual(muertas, [], 'una excepción que ya no lee la raíz de repos: sacala de la lista');
  // las que informan, informan: lo que encuentran en la máquina sale como diagnóstico
  for (const f of Object.keys(LEEN_LOS_REPOS_DE_LA_MAQUINA).filter((x) => /informa/.test(LEEN_LOS_REPOS_DE_LA_MAQUINA[x]))) {
    assert.match(fs.readFileSync(path.join(RAIZ, f), 'utf8'), /t\.diagnostic\(`aviso del/, `${f} tiene que informar lo de la máquina con t.diagnostic`);
  }
});
