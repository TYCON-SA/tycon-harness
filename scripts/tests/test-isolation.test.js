'use strict';
/**
 * test-isolation.test.js — la pieza común con que cada corredor aísla una suite de la máquina (scripts/lib/lab-home.js).
 *
 * Un rojo tiene que decir que algo se rompió, no qué máquina le tocó. Lo que sostiene esta suite:
 *   · la tabla única de marcas de la sesión: trae lo que pone una sesión de hoy y ninguna credencial; los corredores
 *     sacan todas, y la coordinadora sigue sacando sólo la identidad a las sesiones que abre;
 *   · la carpeta temporal de la casa de prueba (`casaDePrueba` y `fake_home_create`), adentro del laboratorio;
 *   · la carpeta propia de cada suite: sus tres variables en Windows y fuera de él, y el juicio de lo que deja.
 *
 * 🔴 REGLA DE ADMISIÓN: cada caso trae escrita la mutación que lo pone en rojo.
 */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const RAIZ = path.join(__dirname, '..', '..');
const LAB = require(path.join(RAIZ, 'scripts', 'lib', 'lab-home.js'));
const AWAY = require(path.join(RAIZ, 'scripts', 'lib', 'owner-away.js'));
const { sinPersonaDe } = require(path.join(RAIZ, 'scripts', 'lib', 'work-mode-choice.js'));
const { stateDir } = require(path.join(RAIZ, 'scripts', 'setup', 'harness', 'tycon-home.js'));
// lo que hay en la carpeta de una suite, sin la casa de la cuenta que le arma el entorno (no es algo que dejó)
const deLaSuite = (dir) => fs.readdirSync(dir).filter((n) => n !== LAB.CUENTA_DE_LA_SUITE);

// Lo que pone una sesión de Claude Code (la lista medida en una Mac), las del arnés en la sesión, y las que describen
// una corrida de la puerta o del carril.
const MEDIDAS = ['AI_AGENT', 'CLAUDECODE', 'CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR', 'CLAUDE_CODE_BRIDGE_SESSION_ID',
  'CLAUDE_CODE_CHILD_NOTES_DIR', 'CLAUDE_CODE_CHILD_SESSION', 'CLAUDE_CODE_EMIT_STARTUP_TIMING',
  'CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING', 'CLAUDE_CODE_ENABLE_TASKS', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_EXECPATH',
  'CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS', 'CLAUDE_CODE_HOST_HONORS_DEFAULT_TO_NO_IN_CHROME',
  'CLAUDE_CODE_HOST_HONORS_DEFAULT_TO_NO_IN_DIFF', 'CLAUDE_CODE_HOST_SHORT_TEMP_DIRS',
  'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_CODE_PLUGIN_DIRS', 'CLAUDE_CODE_SESSION_ATTENDED',
  'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CODE_STARTER_READS_FOLDER_SETTINGS', 'CLAUDE_CODE_STARTUP_FAILURE_RESULTS', 'CLAUDE_EFFORT',
  'CLAUDE_JOB_DIR', 'CLAUDE_PID', 'MCP_CONNECTION_NONBLOCKING', 'TYCON_INSTINCT_MINING', 'TYCON_INSTINCT_OBSERVER',
  'CLAUDE_AGENT_SDK_VERSION', 'TYCON_SESSION_ID', 'CODEX_SESSION_ID', 'CODEX_THREAD_ID'];
const DE_LA_CORRIDA = ['TYCON_EVIDENCE_KEY', 'TYCON_EVIDENCE_KEY_FAILED', 'TYCON_TEST_GATE_COMPANION', 'TYCON_TEST_GATE_STORY_REPO',
  'TYCON_TEST_GATE_CROSS_REPO', 'TYCON_TEST_GATE', 'TYCON_TEST_GATE_TREE_TOUCHED', 'TYCON_SUITE_HOMES_ROOT', 'TYCON_GATE_PROCESS',
  'TYCON_GATE_ALL_SUITES', 'TYCON_TEST_GATE_RUN', 'TYCON_TEST_GATE_PART', 'TYCON_TEST_GATE_OUT_FILE'];
// La identidad que la coordinadora le saca a las sesiones que abre: exactamente ésta.
const IDENTIDAD_DE_HOY = ['CLAUDECODE', 'CLAUDE_CODE_CHILD_SESSION', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_BRIDGE_SESSION_ID', 'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_CODE_CHILD_NOTES_DIR',
  'CLAUDE_CODE_SESSION_ATTENDED', 'CLAUDE_JOB_DIR', 'CLAUDE_PID', 'AI_AGENT', 'CLAUDE_AGENT_SDK_VERSION', 'CLAUDE_EFFORT',
  'TYCON_SESSION_ID', 'CODEX_SESSION_ID', 'CODEX_THREAD_ID'];
// Lo que nunca se le saca a una suite ni a una sesión nueva: las credenciales y el editor de git (sin él, un `git commit`
// sin mensaje de una suite abriría un editor y se colgaría).
const QUEDAN = ['ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_OAUTH_TOKEN',
  'CLAUDE_SECURESTORAGE_CONFIG_DIR', 'GIT_EDITOR', 'PATH', 'TYCON_MAILBOX', 'TYCON_SUITE_RUNNER'];

const nombres = (de) => LAB.MARCAS_DE_LA_SESION.filter((m) => !de || m.de === de).map((m) => m.nombre);

// 🔴 mutación: armar la tabla por prefijo (`CLAUDE_CODE_*`) o sacarle una de las medidas → una credencial entra a la
//    tabla, o una marca de la sesión llega a la suite.
test('Marcas_LaTablaTraeLoMedidoYNingunaCredencial @story-10.33 @ac-4 — nombres exactos, sin repetir, sin credenciales', () => {
  const todas = nombres();
  assert.strictEqual(new Set(todas).size, todas.length, 'un nombre repetido en la tabla');
  for (const n of todas) assert.match(n, /^[A-Z][A-Z0-9_]*[A-Z0-9]$/, `«${n}» no es un nombre exacto`);
  for (const n of [...MEDIDAS, ...DE_LA_CORRIDA]) assert.ok(todas.includes(n), `falta ${n}, que pone una sesión o una corrida de hoy`);
  for (const n of todas) assert.ok(!LAB.credencialDeClaude(n), `${n} es una credencial: no puede estar en la tabla`);
  for (const n of QUEDAN) assert.ok(!todas.includes(n), `${n} no es una marca de la sesión`);
  for (const m of LAB.MARCAS_DE_LA_SESION) assert.ok(['identidad', 'sesion', 'corrida'].includes(m.de), `${m.nombre}: «${m.de}» no es un origen`);
  assert.deepStrictEqual(nombres('identidad').sort(), [...IDENTIDAD_DE_HOY].sort(), 'la identidad es la que la coordinadora ya sacaba');
  assert.deepStrictEqual(nombres('corrida').sort(), [...DE_LA_CORRIDA].sort());
});

// 🔴 mutación: comparar con mayúsculas exactas → en Windows, una marca escrita en minúscula pasa.
test('Marcas_LosCorredoresSacanTodas_SinDistinguirMayusculas @story-10.33 @ac-4', () => {
  const env = { claudecode: '1', Claude_Code_Session_Id: 'x', TYCON_TEST_GATE: '1', CLAUDE_CODE_ENABLE_TASKS: '1' };
  for (const n of QUEDAN) env[n] = 'queda';
  const out = LAB.sinMarcasDeLaSesion(env);
  assert.deepStrictEqual(Object.keys(out).sort(), [...QUEDAN].sort());
  assert.strictEqual(env.claudecode, '1', 'no cambia el ambiente que recibe');
});

// 🔴 mutación: que la coordinadora use la tabla entera → a una sesión nueva le faltaría la configuración de la persona
//    (CLAUDE_CODE_ENABLE_TASKS y las demás); o que siga con su lista propia → dos listas.
test('Marcas_LaCoordinadoraSacaLaIdentidad_ComoHoy @story-10.33 @ac-4', () => {
  const env = { CLAUDE_CODE_ENABLE_TASKS: '1', CLAUDE_CODE_PLUGIN_DIRS: '/p', ANTHROPIC_API_KEY: 'k', claudecode: '1' };
  for (const n of IDENTIDAD_DE_HOY) env[n] = 'x';
  const out = LAB.sinIdentidadDeLaSesion(env);
  assert.deepStrictEqual(Object.keys(out).sort(), ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_ENABLE_TASKS', 'CLAUDE_CODE_PLUGIN_DIRS']);
  const coord = require(path.join(RAIZ, 'scripts', 'tools', 'coordination.js'));
  assert.deepStrictEqual(coord.launchEnv(env), out, 'la coordinadora saca lo mismo que la tabla');
  const fuente = fs.readFileSync(path.join(RAIZ, 'scripts', 'tools', 'coordination.js'), 'utf8');
  assert.ok(!/'CLAUDE_CODE_MESSAGING_TOKEN'/.test(fuente), 'coordination.js sigue con su lista propia de marcas');
});

// 🔴 mutación: no crear la carpeta, o dejarla en la carpeta temporal de la máquina → la casa de prueba comparte la
//    carpeta temporal con todo lo demás que corre.
test('T8 CasaDePrueba_TraeSuCarpetaTemporal @story-10.33 @ac-6 — casaDePrueba y fake_home_create', () => {
  const c = LAB.casaDePrueba('aislamiento');
  const real = LAB.casaDeLaCuenta();
  // en Windows la carpeta temporal del sistema vive adentro del perfil: es la única parte de la casa real que vale
  const temporal = process.platform === 'win32' ? path.join(real, 'AppData', 'Local', 'Temp') : null;
  try {
    for (const k of ['TMPDIR', 'TEMP', 'TMP']) {
      const v = c.env[k];
      assert.ok(v && fs.statSync(v).isDirectory(), `${k} no es una carpeta: ${v}`);
      assert.ok(LAB.adentro(v, c.dir), `${k} (${v}) no está adentro del laboratorio ${c.dir}`);
      assert.ok(!v.includes('//'), `${k} lleva doble barra: ${v}`);
      assert.ok(!LAB.adentro(v, real) || (temporal && LAB.adentro(v, temporal)), `${k} cae en la casa real: ${v}`);
    }
    assert.strictEqual(c.env.TEMP, c.env.TMPDIR);
    assert.strictEqual(c.env.TMP, c.env.TMPDIR);
    if (process.platform === 'win32') return;   // el resto es del guion de bash
    const casa = path.join(c.dir, 'fake');
    const fh = path.join(RAIZ, 'scripts', 'tests', 'lib', 'fake-home.sh');
    const sinTmp = { ...c.env };
    delete sinTmp.TMP;
    const r = spawnSync('bash', ['-c', 'source "$FH" && fake_home_create "$CASA/" && printf "%s\\n%s\\n%s\\n" "$TMPDIR" "$TEMP" "$TMP" && [ -d "$TMPDIR" ]'],
      { encoding: 'utf8', env: { ...sinTmp, FH: fh, CASA: casa } });
    assert.strictEqual(r.status, 0, r.stderr);
    const [tmpdir, temp, tmp] = r.stdout.trim().split('\n');
    assert.strictEqual(tmpdir, `${casa}/.tmp`, 'adentro de la casa que recibe, sin doble barra');
    assert.strictEqual(temp, tmpdir);
    assert.strictEqual(tmp, tmpdir);
    // la suite que llama TMP a su propia carpeta la conserva: TMPDIR y TEMP ya llevan la carpeta temporal a la casa
    const r2 = spawnSync('bash', ['-c', 'TMP="$RAIZ_T/mia"; source "$FH" && fake_home_create "$RAIZ_T/casa2" && printf "%s\\n%s\\n" "$TMP" "$TMPDIR"'],
      { encoding: 'utf8', env: { ...sinTmp, FH: fh, RAIZ_T: c.dir } });
    assert.strictEqual(r2.status, 0, r2.stderr);
    assert.deepStrictEqual(r2.stdout.trim().split('\n'), [path.join(c.dir, 'mia'), `${c.dir}/casa2/.tmp`]);
  } finally { c.limpiar(); }
});

// 🔴 mutación: aceptar en Windows cualquier carpeta del perfil (que `temporalDeWindows` mire la casa y no su Temp), o
//    aceptar la Temp del perfil fuera de Windows → una casa de laboratorio cae en la casa de quien corre.
test('CasaReal_EnWindows_SoloValeLaTemporalDelPerfil @ficha-T-2127 — otra carpeta de la casa real se sigue negando', () => {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aislamiento-casa-')));
  try {
    const casa = path.join(raiz, 'ana');
    const userInfo = () => ({ homedir: casa });
    const temporal = path.join(casa, 'AppData', 'Local', 'Temp');
    const otras = [casa, path.join(casa, 'Documents'), path.join(casa, 'AppData', 'Local'), `${temporal}-otra`];
    for (const d of [temporal, ...otras]) fs.mkdirSync(d, { recursive: true });
    const salida = (dir, platform) => {
      let code = 0;
      LAB.refuseRealHome('prueba', { env: { USERPROFILE: dir }, userInfo, platform, err: () => {}, exit: (n) => { code = n; } });
      return code;
    };
    assert.strictEqual(salida(path.join(temporal, 'lab'), 'win32'), 0, 'la temporal del perfil vale en Windows');
    for (const d of otras) assert.strictEqual(salida(d, 'win32'), 3, `en Windows se niega ${d}`);
    assert.strictEqual(salida(path.join(temporal, 'lab'), 'darwin'), 3, 'fuera de Windows se niega toda la casa');
    // y la casa de laboratorio no se crea ahí, en el sistema que corre
    for (const d of otras) {
      const antes = fs.readdirSync(d);
      assert.throws(() => LAB.labHouse('prueba', { env: { TMPDIR: d }, userInfo }), { code: 'LAB_HOUSE_INSIDE' }, d);
      assert.deepStrictEqual(fs.readdirSync(d), antes, `dejó algo en ${d}`);
    }
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});

// 🔴 mutación: poner TEMP/TMP sólo en Windows, o no borrar las variantes en minúscula de Windows →
//    `os.tmpdir()` de la suite sale de la variable vieja.
test('T3 Portables_CadaSuiteSuTEMPyTMP @story-10.33 @ac-1 @ac-10 — la carpeta de la suite, en Windows y fuera de él', () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'aislamiento-'));
  const suya = path.join(raiz, 't1');
  for (const plataforma of ['win32', 'linux', 'darwin']) {
    const env = { PATH: '/bin', Temp: 'C:\\vieja', tmp: '/vieja', TMPDIR: '/vieja' };
    const out = LAB.entornoDeSuite(env, suya, { plataforma });
    for (const k of ['TMPDIR', 'TEMP', 'TMP']) assert.strictEqual(out[k], suya, `${plataforma}: ${k}`);
    const variantes = Object.keys(out).filter((k) => /^(tmpdir|temp|tmp)$/i.test(k));
    if (plataforma === 'win32') assert.deepStrictEqual(variantes.sort(), ['TEMP', 'TMP', 'TMPDIR'], 'en Windows una variante en minúscula ganaría');
    assert.match(out.PATH, /(^|:)\/bin$/);
    assert.strictEqual(env.TMPDIR, '/vieja', 'no cambia el ambiente que recibe');
  }
  fs.rmSync(raiz, { recursive: true, force: true });
  // el corredor de la CI (`casaVacia`, dentro del heredoc de Node de portable-suites.test.sh) arma la carpeta con esta
  // pieza y juzga lo que queda con ella: sin eso, la prueba de arriba no vería al corredor
  const sh = fs.readFileSync(path.join(RAIZ, 'scripts', 'tests', 'portable-suites.test.sh'), 'utf8');
  const casaVacia = sh.slice(sh.indexOf('function casaVacia('), sh.indexOf('\n}\n', sh.indexOf('function casaVacia(')));
  assert.match(casaVacia, /entornoDeSuite\(/, 'casaVacia no usa entornoDeSuite de lab-home.js');
  assert.match(sh, /juzgarLoQueQueda\(/, 'el corredor de la CI no juzga lo que queda con lab-home.js');
  assert.doesNotMatch(casaVacia, /TYCON_PARITY_BENCH_DIR:\s*path\.join\(tmp\b/, 'el reporte de paridad cae adentro de la carpeta de la suite');
});

// El instalador lanza de fondo el chequeo de paridad (`nohup … &`). Si su reporte va a la carpeta de la suite y el chequeo
// termina después que ella, vuelve a crear la carpeta que la suite acaba de borrar, y la suite sale roja por un resto. El
// corredor le da a cada suite una carpeta de afuera para ese reporte: la suite la usa, y la propia queda para cuando se
// corre a mano.
// 🔴 mutación: en installer-shell-matcher.test.sh, volver a `TYCON_PARITY_BENCH_DIR="$T/bench"`.
test('Suites_ElReporteDeParidad_VaALaCarpetaDelCorredor — ninguna suite que instala lo manda a la suya', () => {
  // las que corren el chequeo ellas mismas y lo esperan, y las que prueban o son el corredor
  const SIN_FONDO = ['engram-autoheal.test.js', 'harness-parity.test.sh', 'harness-team-codex.test.sh',
    'portable-suites.test.sh', 'run-suites-json.test.js', path.basename(__filename)];
  const usaLaDelCorredor = /TYCON_PARITY_BENCH_DIR(="\$\{TYCON_PARITY_BENCH_DIR:-|['"]?: process\.env\.TYCON_PARITY_BENCH_DIR \|\| )/;
  const deLasSkills = path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'tests');
  const carpetas = [__dirname, path.join(__dirname, 'lib'), deLasSkills, path.join(deLasSkills, 'lib')].filter((d) => fs.existsSync(d));
  const miradas = [], mal = [];
  for (const d of carpetas) for (const f of fs.readdirSync(d).filter((n) => /\.(sh|js)$/.test(n) && !SIN_FONDO.includes(n))) {
    fs.readFileSync(path.join(d, f), 'utf8').split('\n').forEach((l, i) => {
      if (/^\s*(#|\/\/|\*)/.test(l) || !/TYCON_PARITY_BENCH_DIR['"]?\s*[=:]/.test(l)) return;
      miradas.push(f);
      if (!usaLaDelCorredor.test(l)) mal.push(`${f}:${i + 1}`);
    });
  }
  assert.ok(miradas.includes('installer-shell-matcher.test.sh') && miradas.includes('harness-snapshot.test.js'), `no encontré las suites que instalan: ${miradas.join(', ')}`);
  assert.deepStrictEqual(mal, [], 'pisa la carpeta que le da el corredor: usá "${TYCON_PARITY_BENCH_DIR:-<la propia>}", o process.env.TYCON_PARITY_BENCH_DIR || <la propia>');
});

// 🔴 mutación: dejar que el error de mkdtemp suba, o devolver la carpeta de la máquina → la suite corre con la de todos.
test('CarpetaDeSuite_SinCarpeta_DiceElMotivo @story-10.33 @ac-10', () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'aislamiento-'));
  try {
    const ok = LAB.carpetaDeSuite(raiz, 't1');
    assert.ok(ok.dir && fs.statSync(ok.dir).isDirectory() && LAB.adentro(ok.dir, raiz));
    assert.notStrictEqual(LAB.carpetaDeSuite(raiz, 't1').dir, ok.dir, 'cada pedido, una carpeta nueva');
    const mal = LAB.carpetaDeSuite(raiz, 't2', { mkdtemp: () => { const e = new Error('sin lugar'); e.code = 'ENOSPC'; throw e; } });
    assert.strictEqual(mal.dir, undefined);
    assert.match(mal.problem, /ENOSPC/);
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});

// 🔴 mutación: armar la carpeta con el nombre entero de la suite.
test('CarpetaDeSuite_NombreLargo_QuedaCorta @story-10.33 @ac-1 — el nombre de la suite no alarga la ruta temporal', () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'aisla-'));
  try {
    const { dir } = LAB.carpetaDeSuite(raiz, 'coordination-notice.test.js');
    assert.strictEqual(path.dirname(dir), raiz);
    assert.ok(path.basename(dir).length <= 13, `quedó larga: ${path.basename(dir)}`);
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});

// 🔴 mutación: no contar adentro de las carpetas, no borrar, perdonar con un número menor de la base, o no pedir que
//    salga una de la base que ya no deja nada.
test('JuzgarLoQueQueda_CuentaBorraYMiraLaBase @story-10.33 @ac-2 @ac-3', () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'aislamiento-'));
  try {
    const sembrar = () => {
      const d = LAB.carpetaDeSuite(raiz, 't').dir;
      fs.writeFileSync(path.join(d, 'a.txt'), 'x');
      fs.mkdirSync(path.join(d, 'sub'));
      fs.writeFileSync(path.join(d, 'sub', 'b.txt'), 'x');
      return d;
    };
    let d = sembrar();
    let j = LAB.juzgarLoQueQueda(d, 'tests/x.test.js', {});
    assert.strictEqual(j.dejo, 2, 'la carpeta cuenta una vez, sin lo de adentro');
    assert.ok(j.rojo);
    assert.deepStrictEqual(j.rutas, ['a.txt', 'sub']);
    assert.ok(!fs.existsSync(d), 'la carpeta se borra');
    assert.strictEqual(j.noBorrada, null);
    d = sembrar();
    j = LAB.juzgarLoQueQueda(d, 'tests/x.test.js', { 'tests/x.test.js': 2 });
    assert.ok(!j.rojo, 'con la base igual, no es rojo');
    d = sembrar();
    j = LAB.juzgarLoQueQueda(d, 'tests/x.test.js', { 'tests/x.test.js': 1 });
    assert.ok(j.rojo, 'con la base menor, es rojo');
    d = LAB.carpetaDeSuite(raiz, 't').dir;
    j = LAB.juzgarLoQueQueda(d, 'tests/x.test.js', { 'tests/x.test.js': 2 });
    assert.ok(!j.rojo && j.pideSalir, 'la de la base que ya no deja nada pide salir');
    d = LAB.carpetaDeSuite(raiz, 't').dir;
    for (let i = 0; i < 8; i++) fs.writeFileSync(path.join(d, `f${i}`), 'x');
    j = LAB.juzgarLoQueQueda(d, 'tests/x.test.js', {});
    assert.strictEqual(j.dejo, 8);
    assert.strictEqual(j.rutas.length, 5, 'las primeras cinco rutas');
    // el borrado que falla (EBUSY de Windows): se dice, y la cuenta queda
    d = sembrar();
    j = LAB.juzgarLoQueQueda(d, 'tests/x.test.js', {}, { rm: () => { const e = new Error('ocupada'); e.code = 'EBUSY'; throw e; } });
    assert.match(j.noBorrada, /EBUSY/);
    assert.strictEqual(j.dejo, 2);
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});

// 🔴 mutación: tomar una base ilegible como vacía en silencio, o tirar → el corredor se cae o perdona sin decirlo.
test('LeerBaseDeLoQueQueda_SinArchivoVacia_RotaLoDice @story-10.33 @ac-2', () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'aislamiento-'));
  try {
    assert.deepStrictEqual(LAB.leerBaseDeLoQueQueda(path.join(raiz, 'no-esta.json')), { suites: {} });
    const f = path.join(raiz, 'base.json');
    fs.writeFileSync(f, JSON.stringify({ __nota: 'x', suites: { 'tests/a.test.js': 2 } }));
    assert.deepStrictEqual(LAB.leerBaseDeLoQueQueda(f).suites, { 'tests/a.test.js': 2 });
    fs.writeFileSync(f, '{ roto');
    const r = LAB.leerBaseDeLoQueQueda(f);
    assert.deepStrictEqual(r.suites, {});
    assert.match(r.problem, /base\.json/);
    fs.writeFileSync(f, JSON.stringify({ suites: { 'tests/a.test.js': 'dos' } }));
    assert.match(LAB.leerBaseDeLoQueQueda(f).problem, /tests\/a\.test\.js/);
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});

// 🔴 mutación: borrar la base del repo o escribirla con otra forma → el corredor de la puerta la lee vacía.
test('LeftoverBaseline_DelRepo_SeLee @story-10.33 @ac-2', () => {
  const r = LAB.leerBaseDeLoQueQueda(path.join(RAIZ, 'scripts', 'tests', 'fixtures', 'leftover-tmp-baseline.json'));
  assert.strictEqual(r.problem, undefined, r.problem);
  assert.ok(fs.existsSync(path.join(RAIZ, 'scripts', 'tests', 'fixtures', 'leftover-tmp-baseline.json')));
});

// ── Lo que encontró el pase adversarial ──

// 🔴 mutación: dejar prendida la caché de compilación de Node → `npm` deja cientos de archivos en la carpeta temporal y
//    la suite que lo llama sale roja sin haber ensuciado nada.
test('EntornoDeSuite_SinCacheDeCompilacion @story-10.33 @ac-2 — la caché de Node no cae en la carpeta de la suite', () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'aislamiento-'));
  const { dir } = LAB.carpetaDeSuite(raiz, 't');
  try {
    const env = LAB.entornoDeSuite({ ...process.env, NODE_COMPILE_CACHE: path.join(dir, 'cache-de-quien-corre') }, dir);
    assert.ok(!('NODE_COMPILE_CACHE' in env), 'la caché de quien corre no llega a la suite');
    const r = spawnSync(process.execPath, ['-e', "const m = require('module'); if (m.enableCompileCache) m.enableCompileCache(); require('url'); if (m.flushCompileCache) m.flushCompileCache();"], { env, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual(deLaSuite(dir), [], 'queda la caché de compilación');
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});

// 🔴 mutación: no poner el `mktemp` del arnés adelante en el PATH → en Mac, `mktemp -d` sin plantilla escribe en la
//    carpeta temporal de la persona aunque TMPDIR diga otra, y lo que deja no se ve.
test('EntornoDeSuite_MktempEnMac_CaeEnLaDeLaSuite @story-10.33 @ac-1 @ac-2', { skip: process.platform !== 'darwin' && 'sólo el mktemp de Mac no mira TMPDIR' }, () => {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aislamiento-')));
  const { dir } = LAB.carpetaDeSuite(raiz, 't');
  try {
    const env = LAB.entornoDeSuite({ ...process.env, PATH: '/usr/bin:/bin' }, dir);
    const correr = (cmd) => {
      const r = spawnSync('/bin/sh', ['-c', cmd], { env, encoding: 'utf8' });
      assert.strictEqual(r.status, 0, `${cmd}: ${r.stderr}`);
      return r.stdout.trim();
    };
    for (const cmd of ['mktemp', 'mktemp -d', 'mktemp -d -t caso', 'mktemp -dt caso', 'mktemp -t caso']) {
      const p = correr(cmd);
      assert.strictEqual(path.dirname(p), dir, `${cmd} → ${p}`);
      assert.strictEqual(fs.statSync(p).isDirectory(), / -d/.test(cmd), cmd);
    }
    // con su plantilla, la de quien llama manda
    assert.match(correr(`mktemp -d "${dir}/propia.XXXXXX"`), /\/propia\.\w{6}$/);
    // un enlace al del arnés (una suite que arma su PATH con `command -v`) no se llama a sí mismo sin fin
    fs.mkdirSync(path.join(dir, 'bin'));
    correr(`ln -s "$(command -v mktemp)" "${dir}/bin/mktemp"`);
    assert.strictEqual(path.dirname(correr(`PATH="${dir}/bin" /bin/sh -c 'mktemp -d'`)), dir);
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});

// 🔴 mutación: buscar el `mktemp` que sigue como el primero del PATH que no es el del arnés → un `mktemp` falso puesto
//    antes en el PATH que llama al del arnés (safety-guard-sign.test.sh) es ese primero, y se llaman uno al otro sin fin.
test('EntornoDeSuite_MktempEnMac_UnEnvoltorioAdelanteNoLoEnciclaEnUnBucle @story-10.33 @ac-1', { skip: process.platform !== 'darwin' && 'sólo el mktemp de Mac no mira TMPDIR' }, () => {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aislamiento-')));
  const { dir } = LAB.carpetaDeSuite(raiz, 't');
  try {
    const env = LAB.entornoDeSuite({ ...process.env, PATH: '/usr/bin:/bin' }, dir);
    const delArnes = spawnSync('/bin/sh', ['-c', 'command -v mktemp'], { env, encoding: 'utf8' }).stdout.trim();
    const envoltorio = path.join(raiz, 'envoltorio');
    fs.mkdirSync(envoltorio);
    // como el de safety-guard-sign: sin argumentos falla, con argumentos le pasa todo al que encontró con `command -v`
    fs.writeFileSync(path.join(envoltorio, 'mktemp'), `#!/bin/sh\n[ "$#" -eq 0 ] && exit 1\nexec "${delArnes}" "$@"\n`, { mode: 0o755 });
    const correr = (cmd, PATH = `${envoltorio}:${env.PATH}`) => {
      // un bucle no termina nunca: el tope lo vuelve una falla en vez de una prueba colgada
      const r = spawnSync('/bin/sh', ['-c', cmd], { env: { ...env, PATH }, encoding: 'utf8', timeout: 20000, killSignal: 'SIGKILL' });
      assert.strictEqual(r.signal, null, `${cmd} con PATH=${PATH}: no terminó en 20 s`);
      return r;
    };
    const conPlantilla = correr(`mktemp "${dir}/propia.XXXXXX"`);
    assert.strictEqual(conPlantilla.status, 0, conPlantilla.stderr);
    assert.match(conPlantilla.stdout.trim(), /\/propia\.\w{6}$/);
    assert.strictEqual(correr('env -u TMPDIR mktemp').status, 1, 'sin argumentos, el envoltorio falla como pidió');
    // el envoltorio entre dos entradas del del arnés (una suite dentro de otra) tampoco lo encicla
    const entreDos = correr('mktemp -d', `${path.dirname(delArnes)}:${envoltorio}:${env.PATH}`);
    assert.strictEqual(entreDos.status, 0, entreDos.stderr);
    assert.strictEqual(path.dirname(entreDos.stdout.trim()), dir);
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});

// 🔴 mutación: seguir callado cuando no se pudo armar el `mktemp` de Mac → la suite escribe en la carpeta de la persona
//    y nadie se entera.
test('EntornoDeSuite_SinMktempDeMac_LoDiceUnaVez @story-10.33 @ac-10', () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'aislamiento-'));
  try {
    fs.copyFileSync(path.join(RAIZ, 'scripts', 'lib', 'lab-home.js'), path.join(raiz, 'lab-home.js')); // sin mac-temp-file.sh al lado
    const r = spawnSync(process.execPath, ['-e', `const L = require(${JSON.stringify(path.join(raiz, 'lab-home.js'))});
      for (const n of ['a', 'b']) console.log(L.entornoDeSuite({ PATH: '/bin' }, require('path').join(${JSON.stringify(raiz)}, n), { plataforma: 'darwin' }).PATH);`], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual(r.stdout.trim().split('\n'), ['/bin', '/bin']);
    assert.strictEqual(r.stderr.match(/mktemp sin plantilla escribe en la carpeta temporal de la persona/g).length, 1, r.stderr);
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});

// 🔴 mutación: tragar el error al listar → una carpeta que no se pudo mirar cuenta como limpia.
test('JuzgarLoQueQueda_SinPoderListar_NoEsLimpia @story-10.33 @ac-2', { skip: (process.platform === 'win32' || (process.getuid && process.getuid() === 0)) && 'chmod no saca el permiso de lectura acá' }, () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'aislamiento-'));
  const d = LAB.carpetaDeSuite(raiz, 't').dir;
  try {
    fs.writeFileSync(path.join(d, 'a.txt'), 'x');
    fs.chmodSync(d, 0o000);
    const j = LAB.juzgarLoQueQueda(d, 'tests/x.test.js', { 'tests/x.test.js': 0 }, { rm: () => {} });
    assert.ok(j.rojo, 'lo que no se pudo mirar no es limpio');
    assert.ok(!j.pideSalir);
    assert.match(j.rutas.join(' '), /no se pudo listar: EACCES/);
    // una de adentro cuenta como una, se pueda entrar o no
    const d3 = LAB.carpetaDeSuite(raiz, 'otra').dir;
    fs.mkdirSync(path.join(d3, 'cerrada'), { mode: 0o000 });
    const j3 = LAB.juzgarLoQueQueda(d3, 'tests/x.test.js', { 'tests/x.test.js': 1 }, { rm: () => {} });
    fs.chmodSync(path.join(d3, 'cerrada'), 0o700);
    assert.deepStrictEqual([j3.dejo, j3.rojo], [1, false]);
    assert.deepStrictEqual(j3.rutas, ['cerrada']);
    // la suite que borró su propia carpeta no dejó nada
    const j2 = LAB.juzgarLoQueQueda(path.join(raiz, 'no-esta'), 'tests/x.test.js', {});
    assert.strictEqual(j2.dejo, 0);
  } finally { fs.chmodSync(d, 0o700); fs.rmSync(raiz, { recursive: true, force: true }); }
});

// 🔴 mutación: sacar del mensaje de la roja en qué archivo y con qué número se anota.
test('CasoDeLoQueDejo_DiceDondeAnotarla @story-10.33 @ac-2', () => {
  const texto = LAB.casoDeLoQueDejo({ dejo: 7, rutas: ['a', 'b'] });
  assert.match(texto, /dejó 7 entradas/);
  assert.match(texto, /leftover-tmp-baseline\.json/);
  assert.strictEqual(texto.match(/^❌/gm).length, 1, 'la ayuda no es otro caso rojo');
});

// 🔴 mutación: callar en Windows que la suite corrió dentro del árbol de quien lanza, o decirlo en los demás.
test('AvisoDeWindows_SoloEnWindows @story-10.33 @ac-10', () => {
  assert.match(LAB.avisoDeWindows('win32'), /corrió dentro del árbol de quien lanza/);
  for (const p of ['linux', 'darwin']) assert.strictEqual(LAB.avisoDeWindows(p), null);
});

// ─── T-1700: la medida no depende de la carga ────────────────────────────────────────────────────────────────────
// Un proceso de fondo de la suite (el escritor del comentario de estado, una lectura de fondo) se va del grupo de la
// suite y sigue trabajando en su carpeta temporal después de que la suite terminó. Medir apenas termina la suite daba
// verde con la máquina libre y rojo con la máquina cargada. La carga se reemplaza acá por una puerta: el proceso de fondo
// no termina hasta que la prueba la abre, así que el caso es el de la máquina más lenta, siempre.
const SIN_VER_PROCESOS = process.platform === 'win32' && 'en Windows no se ve el ambiente de los procesos: el corredor no espera';
const NODO = process.execPath;
/** Lanza una «suite» de juguete con el ambiente de la suite de `dir` y espera a que salga. */
function suiteDeJuguete(dir, codigo) {
  return spawnSync(NODO, ['-e', codigo], { env: LAB.entornoDeSuite({ PATH: process.env.PATH }, dir), encoding: 'utf8', timeout: 20000 });
}
// el proceso de fondo: espera la puerta (o un tope propio, para no quedar suelto si la prueba falla) y hace `accion`
const DE_FONDO = (puerta, accion) => `const fs = require('fs'), path = require('path'), os = require('os');
  const t = setInterval(() => { if (fs.existsSync(${JSON.stringify(puerta)})) { clearInterval(t); ${accion} } }, 50);
  setTimeout(() => process.exit(0), 15000);`;
const lanzarDeFondo = (codigo) => `require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(codigo)}], { detached: true, stdio: 'ignore' }).unref();`;

// 🔴 mutación: medir apenas termina la suite, sin esperar a sus procesos de fondo → la copia que el de fondo borra al
//    arrancar cuenta como resto (el rojo de status-comment-* con la máquina cargada, T-1879).
test('T-1700 EsperarALaSuite_ElDeFondoBorraLoSuyo_SeMideDespues @story-10.33 @ac-2', { skip: SIN_VER_PROCESOS }, async () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'aislamiento-'));
  const d = LAB.carpetaDeSuite(raiz, 't').dir;
  const puerta = path.join(raiz, 'puerta');
  try {
    // tmp-de-la-maquina: la suite de juguete escribe en SU os.tmpdir(), que es la carpeta de la suite (`d`): es lo que se mide
    const r = suiteDeJuguete(d, `const fs = require('fs'), path = require('path'), os = require('os');
      fs.writeFileSync(path.join(os.tmpdir(), 'copia.json'), '{}');
      ${lanzarDeFondo(DE_FONDO(puerta, "fs.rmSync(path.join(os.tmpdir(), 'copia.json'), { force: true }); process.exit(0);"))}`);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual(deLaSuite(d), ['copia.json'], 'la suite ya salió y su proceso de fondo todavía no borró');
    const vivos = await LAB.procesosDeLaSuite(d);
    assert.strictEqual(vivos.length, 1, `se ve al proceso de fondo de la suite: ${JSON.stringify(vivos)}`);
    // la puerta se abre recién cuando la espera ya lo vio vivo: en su primera pausa
    const dormir = (ms) => { fs.writeFileSync(puerta, ''); return new Promise((ok) => setTimeout(ok, ms)); };
    const e = await LAB.esperarALaSuite(d, { dormir });
    assert.deepStrictEqual([e.visto, e.esperados.length, e.cortados.length], [true, 1, 0], JSON.stringify(e));
    const j = LAB.juzgarLoQueQueda(d, 'tests/x.test.js', {});
    assert.deepStrictEqual([j.dejo, j.rojo], [0, false], 'medida después de que terminó el de fondo: limpia');
    assert.match(LAB.detalleDeLaEspera(e, 'tests/x.test.js'), /esperé 1 proceso\(s\) de fondo/);
  } finally { await LAB.esperarALaSuite(d, { tope: 0 }); fs.rmSync(raiz, { recursive: true, force: true }); }
});

// 🔴 mutación: esperar sin tope, o cortar también a los de otra suite → una suite que deja un servidor vivo cuelga la
//    corrida, o una suite corta los procesos de la que corre al lado.
test('T-1700 EsperarALaSuite_ConTope_CortaSoloLosSuyos @story-10.33 @ac-2', { skip: SIN_VER_PROCESOS }, async () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'aislamiento-'));
  const d = LAB.carpetaDeSuite(raiz, 'mia').dir;
  const otra = LAB.carpetaDeSuite(raiz, 'otra').dir;
  const puerta = path.join(raiz, 'puerta');
  try {
    const colgado = lanzarDeFondo(DE_FONDO(puerta, 'process.exit(0);'));
    assert.strictEqual(suiteDeJuguete(d, colgado).status, 0);
    assert.strictEqual(suiteDeJuguete(otra, colgado).status, 0);
    const [mio] = await LAB.procesosDeLaSuite(d);
    const [ajeno] = await LAB.procesosDeLaSuite(otra);
    assert.ok(mio && ajeno, 'los dos de fondo están vivos');
    const e = await LAB.esperarALaSuite(d, { tope: 600 });
    assert.deepStrictEqual(e.cortados.map((p) => p.pid), [mio.pid], 'corta el suyo, pasado el tope');
    assert.match(LAB.detalleDeLaEspera(e, 'tests/x.test.js'), /seguían vivos .* los corté/);
    assert.deepStrictEqual(await LAB.procesosDeLaSuite(d), [], 'el suyo ya no está');
    assert.deepStrictEqual((await LAB.procesosDeLaSuite(otra)).map((p) => p.pid), [ajeno.pid], 'el de la otra suite sigue');
  } finally {
    // los de fondo se cortan antes de borrar la carpeta que tiene su puerta: si no, siguen vivos hasta su propio tope
    for (const dir of [d, otra]) await LAB.esperarALaSuite(dir, { tope: 0 });
    fs.rmSync(raiz, { recursive: true, force: true });
  }
});

// 🔴 mutación: reconocer sólo TMPDIR igual a la carpeta → un proceso al que la prueba le da su propia carpeta adentro de
//    la de la suite, o que la lleva en TEMP, no se espera; o reconocer una carpeta vecina con el mismo comienzo.
test('T-1700 ProcesosDeLaSuite_PorSuCarpetaTemporal @story-10.33 @ac-2', async () => {
  const d = path.join(path.sep, 'tmp', 'suite-tmps-1-x', 't3-abc');
  const leer = async () => [
    { pid: 10, cmd: 'en TEMP', env: [`TEMP=${d}`] },
    { pid: 11, cmd: 'de cero', env: ['PATH=/bin', `TMPDIR=${path.join(d, 'sandbox')}`] },
    { pid: 12, cmd: 'vecina', env: [`TMPDIR=${d}9`] },
    // casa-de-prueba: no cambia HOME; es el ambiente de juguete de un proceso, que la marca no tiene que reconocer
    { pid: 13, cmd: 'otra variable', env: [`HOME=${d}`] },
    { pid: process.pid, cmd: 'el corredor', env: [`TMPDIR=${d}`] },
  ];
  assert.deepStrictEqual((await LAB.procesosDeLaSuite(d, { leer })).map((p) => p.pid), [10, 11]);
  // sin poder ver los procesos, no se espera nada: igual que antes
  const e = await LAB.esperarALaSuite(d, { leer: async () => null });
  assert.deepStrictEqual(e, { visto: false, esperados: [], ms: 0, cortados: [] });
  assert.strictEqual(LAB.detalleDeLaEspera(e, 'x'), null);
  assert.deepStrictEqual(LAB.topeDeEspera({ TYCON_WAIT_TIMES: 'suites.background_wait_ms=700' }), 700, 'el tope va por TYCON_WAIT_TIMES');
  assert.strictEqual(LAB.topeDeEspera({}), 10000);
});

// 🔴 mutación: que un corredor juzgue lo que queda sin esperar antes a los procesos de la suite → en ese corredor el
//    resultado vuelve a depender de la carga.
test('T-1700 Corredores_EsperanALaSuiteAntesDeMedir @story-10.33 @ac-2', () => {
  const sh = fs.readFileSync(path.join(RAIZ, 'scripts', 'tests', 'portable-suites.test.sh'), 'utf8');
  const gate = fs.readFileSync(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'run-suites-json.js'), 'utf8');
  for (const [quien, texto] of [['portable-suites.test.sh', sh], ['run-suites-json.js', gate]]) {
    const espera = texto.indexOf('esperarALaSuite(');
    const juicio = texto.indexOf('juzgarLoQueQueda(');
    assert.ok(espera > 0 && espera < juicio, `${quien}: espera a los procesos de la suite antes de juzgar lo que queda`);
  }
});

// 🔴 mutación: leer el tope con un require de wait-times.js que tira si falta → una copia de lab-home.js en un árbol de
//    juguete (portable-suites-red.test.js) tumba al corredor en cada suite (rojo de la CI del #3120).
test('T-1700 TopeDeEspera_SinWaitTimesAlLado_DiezSegundos @story-10.33 @ac-2', () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'aislamiento-'));
  try {
    fs.copyFileSync(path.join(RAIZ, 'scripts', 'lib', 'lab-home.js'), path.join(raiz, 'lab-home.js')); // sin wait-times.js al lado
    const r = spawnSync(process.execPath, ['-e', `const L = require(${JSON.stringify(path.join(raiz, 'lab-home.js'))});
      console.log(L.topeDeEspera({ TYCON_WAIT_TIMES: 'suites.background_wait_ms=700' }));`], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(r.stdout.trim(), '10000');
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});

// 🔴 mutación: que la espera sincrónica (la de las reglas de test-changed) no corte pasado el tope, o corte también a
//    los de otra suite → una regla que deja un proceso vivo cuelga la tanda, o se corta lo ajeno (T-1893).
test('T-1893 EsperarALaSuiteSync_ConTope_CortaSoloLosSuyos @story-10.33 @ac-2', () => {
  const d = path.join(path.sep, 'tmp', 'suite-tmps-1-x', 't4-abc');
  const otra = path.join(path.sep, 'tmp', 'suite-tmps-1-x', 't5-abc');
  let reloj = 0;
  const muertos = [];
  const leer = () => [
    { pid: 21, cmd: 'mio', env: [`TMPDIR=${d}`] },
    { pid: 22, cmd: 'ajeno', env: [`TMPDIR=${otra}`] },
  ].filter((p) => !muertos.includes(p.pid));
  const e = LAB.esperarALaSuiteSync(d, { tope: 300, paso: 100, leer, dormir: (ms) => { reloj += ms; }, ahora: () => reloj,
    matar: (pid) => muertos.push(pid) });
  assert.deepStrictEqual([e.visto, e.esperados.map((p) => p.pid), e.cortados.map((p) => p.pid)], [true, [21], [21]]);
  assert.deepStrictEqual(muertos, [21], 'sólo el suyo');
  assert.match(LAB.detalleDeLaEspera(e, 'scripts/tests/x.test.js'), /seguían vivos .* los corté/);
  // sin poder ver los procesos, no espera nada
  assert.deepStrictEqual(LAB.esperarALaSuiteSync(d, { leer: () => null }), { visto: false, esperados: [], ms: 0, cortados: [] });
});

/** Corre `fn` con otro `ps`: el que lanza `execFile` y el que lanza `execFileSync`. */
async function conEstePs(execFile, execFileSync, fn) {
  const cp = require('child_process');
  const de = { execFile: cp.execFile, execFileSync: cp.execFileSync };
  Object.assign(cp, { execFile, execFileSync });
  try { return await fn(); } finally { Object.assign(cp, de); }
}
/** Corre `fn` con un `ps` que el sistema no deja lanzar: Node tira EPERM en el acto, sin avisarlo en la función. */
function sinPoderLanzarPs(fn) {
  const falla = () => { throw Object.assign(new Error('spawn EPERM'), { code: 'EPERM', syscall: 'spawn' }); };
  return conEstePs(falla, falla, fn);
}

// 🔴 mutación: leer un `ps` que salió con error como una lista vacía → «no quedó ninguno» sin haber mirado.
test('T-2477 EsperarALaSuite_PsSaleConError_NoSeSabe', async () => {
  const d = path.join(path.sep, 'tmp', 'suite-tmps-1-x', 't8-abc');
  const o = { plataforma: 'darwin', matar: () => assert.fail('sin saber, no se corta nada') };
  const [e, sync] = await conEstePs((p, a, op, avisar) => avisar(Object.assign(new Error('ps'), { code: 1 }), ''),
    () => { throw Object.assign(new Error('ps'), { status: 1 }); },
    async () => [await LAB.esperarALaSuite(d, o), LAB.esperarALaSuiteSync(d, o)]);
  for (const r of [e, sync]) assert.deepStrictEqual([r.visto, r.problema], [false, 'ps salió 1']);
});

// 🔴 mutación: tomar el renglón de `ps` entero como el comando → el renglón del registro no sale limpio.
test('T-2477 EsperarALaSuite_ElAvisoNoTraeElAmbiente', async () => {
  const d = path.join(path.sep, 'tmp', 'suite-tmps-1-x', 't9-abc');
  const texto = `  41 node server.js --port 80 LLAVE_FALSA=no-es-un-secreto con espacio TMPDIR=${d}\n`;
  const o = { plataforma: 'darwin', tope: 0, dormir: () => {}, matar: () => {} };
  const [e, sync] = await conEstePs((p, a, op, avisar) => avisar(null, texto), () => texto,
    async () => [await LAB.esperarALaSuite(d, o), LAB.esperarALaSuiteSync(d, o)]);
  for (const r of [e, sync]) {
    assert.deepStrictEqual(r.cortados, [{ pid: 41, cmd: 'node server.js' }], 'se lo reconoce por su ambiente, y el ambiente no sale');
    for (const aviso of [r, { ...r, cortados: [] }, { ...r, cortados: [], problema: 'ps: EPERM' }]) {
      assert.doesNotMatch(LAB.detalleDeLaEspera(aviso, 'x.test.js'), /LLAVE_FALSA|no-es-un-secreto|con espacio/);
    }
  }
});

// 🔴 mutación: lanzar `ps` sin atajar lo que tira en el acto → el corredor se cae y la actualización vuelve sola a la
//    versión anterior; o seguir sin decirlo → una corrida que no miró los procesos se lee como limpia.
test('T-2477 EsperarALaSuite_SinPoderLanzarPs_SigueYLoDice', async () => {
  const d = path.join(path.sep, 'tmp', 'suite-tmps-1-x', 't6-abc');
  const muertos = [];
  const o = { plataforma: 'darwin', matar: (pid) => muertos.push(pid) };
  const [lista, e, sync] = await sinPoderLanzarPs(async () => [
    await LAB.procesosDeLaSuite(d, o), await LAB.esperarALaSuite(d, o), LAB.esperarALaSuiteSync(d, o)]);
  assert.strictEqual(lista, null, 'no es una lista vacía: no se sabe');
  assert.deepStrictEqual(e, { visto: false, esperados: [], ms: 0, cortados: [], problema: 'ps: EPERM' });
  assert.deepStrictEqual(sync, e, 'la espera sincrónica dice lo mismo');
  assert.deepStrictEqual(muertos, [], 'sin saber, no se corta nada');
  assert.match(LAB.detalleDeLaEspera(e, 'scripts/tests/x.test.js'), /no pude mirar los procesos \(ps: EPERM\).*no esperé ni corté ninguno/);
  assert.strictEqual(LAB.detalleDeLaEspera(sync, 'scripts/tests/y.test.js'), null, 'un renglón por corrida, no uno por suite');
});

// 🔴 mutación: tomar «no pude volver a leerlos» como «ya no queda ninguno» → un proceso vivo se da por terminado.
test('T-2477 EsperarALaSuite_PsFallaEnElMedio_NoLosDaPorTerminados', async () => {
  const d = path.join(path.sep, 'tmp', 'suite-tmps-1-x', 't7-abc');
  const muertos = [];
  const armar = () => {
    let veces = 0;
    return { tope: 60000, paso: 1, dormir: () => {}, matar: (pid) => muertos.push(pid),
      leer: () => (veces++ ? { problema: 'ps: EPERM' } : [{ pid: 31, cmd: 'mio', env: [`TMPDIR=${d}`] }]) };
  };
  for (const e of [await LAB.esperarALaSuite(d, armar()), LAB.esperarALaSuiteSync(d, armar())]) {
    assert.deepStrictEqual([e.visto, e.esperados.map((p) => p.pid), e.cortados, e.problema], [false, [31], [], 'ps: EPERM']);
    assert.match(LAB.detalleDeLaEspera(e, 'scripts/tests/x.test.js'), /x\.test\.js: .*\(ps: EPERM\).*no sé si terminaron.*\(mio\)/);
  }
  assert.deepStrictEqual(muertos, [], 'sin saber, no se corta nada');
});

/**
 * Un `node` con el entorno de una suite (`entornoDeSuite`) y una casa verdadera de mentira: un arranque cargado antes que
 * todo hace que la base de usuarios devuelva `verdadera`, como si fuera la de la cuenta. Nunca se mira la de esta máquina.
 * → lo que ve ese proceso: la casa de la cuenta que lee el registro del modo, si las dos redes de la casa real frenan
 * `verdadera`, y la carpeta de la suite tal como la deja el entorno.
 */
function suiteConCasaVerdadera(env = {}) {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aislamiento-cuenta-')));
  const dir = path.join(raiz, 'suite');
  const verdadera = path.join(raiz, 'verdadera');
  fs.mkdirSync(dir);
  fs.mkdirSync(path.join(verdadera, '.tycon', 'state'), { recursive: true });
  const arranque = path.join(raiz, 'casa-verdadera.js');
  fs.writeFileSync(arranque, `'use strict';\nconst os = require('os');\nconst original = os.userInfo;\nos.userInfo = (...a) => ({ ...original.apply(os, a), homedir: ${JSON.stringify(verdadera)} });\n`);
  // adentro de las comillas de NODE_OPTIONS, la barra invertida es un escape: la ruta va con `/`
  const base = { ...process.env, ...env, NODE_OPTIONS: `--require "${arranque.replace(/\\/g, '/')}"` };
  if (!('TYCON_TEST_ACCOUNT_HOME' in env)) delete base.TYCON_TEST_ACCOUNT_HOME;
  const e = LAB.entornoDeSuite(base, dir);
  // casa-de-prueba: la HOME es la casa verdadera de mentira, sólo para preguntarle a refuseRealHome si la frena
  const guion = `const L = require(${JSON.stringify(path.join(RAIZ, 'scripts', 'lib', 'lab-home.js'))});
    const cuenta = require(${JSON.stringify(path.join(RAIZ, 'scripts', 'lib', 'real-home.js'))}).casaDeLaCuenta();
    const sobreLoReal = L.pruebaSobreLoReal(${JSON.stringify(path.join(verdadera, '.tycon', 'state'))}, { env: { TYCON_TEST_RUN: '1' } });
    let salida = null;
    L.refuseRealHome('prueba', { env: { HOME: ${JSON.stringify(verdadera)} }, exit: (c) => { salida = c; }, err: () => {} });
    const usuario = require('os').userInfo().homedir;
    console.log(JSON.stringify({ cuenta, sobreLoReal, salida, verdadera: L.casaDeLaCuenta(), usuario }));`;
  const r = spawnSync(process.execPath, ['-e', guion], { encoding: 'utf8', env: e, windowsHide: true });
  let visto = null;
  try { visto = JSON.parse(r.stdout); } catch (_) { visto = null; }
  return { raiz, dir, verdadera, e, r, visto };
}

// 🔴 mutación: que el entorno de la suite no arme su casa de la cuenta → con la llave de los modos prendida, el registro
//    del modo de una prueba sin la suya lee la marca de ausente y escribe en el estado real de la máquina (T-2420).
//    Y que lab-home.js pregunte sin decir a quién → las dos redes miran la casa de la suite y dejan pasar una prueba que
//    escribe la verdadera. Y que la casa nazca con algo más que la marca de que la persona no está, o sin ella, o con una
//    que owner-away.js no lee → una prueba hereda un estado que no pidió, o cada trabajo que abre espera un click.
test('T-2420 EntornoDeSuite_CasaDeLaCuentaSoloConLaMarcaDeAusente_YLasRedesSiguenMirandoLaVerdadera', () => {
  const s = suiteConCasaVerdadera();
  try {
    assert.ok(s.visto, `${s.r.stdout}${s.r.stderr}`);
    const cuenta = s.e.TYCON_TEST_ACCOUNT_HOME;
    assert.ok(cuenta && LAB.adentro(cuenta, s.dir) && fs.statSync(cuenta).isDirectory(), `la casa de la cuenta va adentro de la carpeta de la suite: ${cuenta}`);
    // la carpeta del estado y la marca, y nada más: cada tramo de su ruta es una entrada
    const marca = path.relative(cuenta, path.join(stateDir(cuenta), AWAY.ARCHIVO)).split(path.sep);
    assert.deepStrictEqual(fs.readdirSync(cuenta, { recursive: true }).sort(), marca.map((_, i) => path.join(...marca.slice(0, i + 1))), 'sólo la marca de que la persona no está');
    assert.strictEqual(sinPersonaDe({ casa: cuenta, sesion: 's-1' }), 'owner-away', 'el registro del modo lee que la persona no está');
    assert.strictEqual(LAB.real(s.visto.cuenta), LAB.real(cuenta), 'el registro del modo lee la casa de la suite, no la verdadera');
    assert.strictEqual(LAB.real(s.visto.verdadera), LAB.real(s.verdadera), 'lab-home.js sigue sabiendo cuál es la verdadera');
    assert.ok(s.visto.sobreLoReal, 'pruebaSobreLoReal sigue frenando el estado de la casa verdadera');
    assert.strictEqual(s.visto.salida, 3, 'refuseRealHome sigue frenando la casa verdadera');
    // la casa de la cuenta no cuenta como algo que dejó la suite
    assert.strictEqual(LAB.juzgarLoQueQueda(s.dir, 'x.test.js', {}, { rm: () => {} }).dejo, 0);
  } finally { fs.rmSync(s.raiz, { recursive: true, force: true }); }
});

// 🔴 mutación: que quien lanza la suite desde afuera herede la cuenta que ya venía → la suite lee y escribe la de otra
//    corrida. Y que siga cuando la cuenta no quedó armada → la suite corre con la de la máquina.
test('SuiteEnvWithOwnAccount_AlwaysANewAccount_ThrowsWithoutOne', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'own-account-')));
  try {
    const dir = path.join(root, 'suite');
    fs.mkdirSync(dir);
    const given = { ...process.env, TYCON_TEST_ACCOUNT_HOME: path.join(root, 'otra') };
    const env = LAB.suiteEnvWithOwnAccount(given, dir);
    assert.strictEqual(env.TYCON_TEST_ACCOUNT_HOME, path.join(dir, LAB.CUENTA_DE_LA_SUITE));
    assert.strictEqual(LAB.entornoDeSuite(given, dir).TYCON_TEST_ACCOUNT_HOME, given.TYCON_TEST_ACCOUNT_HOME, 'entornoDeSuite sigue respetando la que trae la suite');
    // sin poder armarla (su carpeta es un archivo) no hay entorno
    const file = path.join(root, 'archivo');
    fs.writeFileSync(file, 'x');
    assert.throws(() => LAB.suiteEnvWithOwnAccount(given, file), /no dio la cuenta de prueba/);
    // con una relativa el cambio de casa no corre, callado: la suite leería la cuenta de la máquina
    assert.throws(() => LAB.suiteEnvWithOwnAccount(given, 'suite'), /no es una ruta entera: suite/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// 🔴 mutación: que la casa de prueba respete la cuenta que ya venía → armada adentro de una suite, esa cuenta queda fuera
//    de su carpeta temporal, el cambio de casa la ignora callado y los hijos leen la cuenta de quien corre (T-2702).
test('T-2702 CasaDePrueba_AdentroDeUnaSuite_TraeSuPropiaCuenta', () => {
  const s = suiteConCasaVerdadera();
  let c = null;
  try {
    c = LAB.casaDePrueba('cuenta-propia', { env: s.e });
    const r = spawnSync(process.execPath, ['-e', 'process.stdout.write(require(process.argv[1]).casaDeLaCuenta())', path.join(RAIZ, 'scripts', 'lib', 'real-home.js')],
      { encoding: 'utf8', env: c.env, windowsHide: true });
    assert.strictEqual(r.status, 0, r.stderr);
    // se compara por sí o por no: un rojo no muestra la cuenta de nadie
    assert.ok(LAB.real(r.stdout) !== LAB.real(s.verdadera), 'el hijo de la casa de prueba lee la cuenta de quien corre');
    assert.ok(LAB.adentro(r.stdout, c.dir), 'la cuenta que lee es la de su propia casa de prueba');
    assert.ok(sinPersonaDe({ casa: c.env.TYCON_TEST_ACCOUNT_HOME, sesion: 's-1' }) === 'owner-away', 'en esa cuenta la persona no está, como en la de una suite');
  } finally {
    if (c) c.limpiar();
    fs.rmSync(s.raiz, { recursive: true, force: true });
  }
});

// 🔴 mutación: que fake_home_create mueva la carpeta temporal y deje la cuenta de la suite afuera de ella → el cambio de
//    casa la ignora callado, y los guiones de node que lanza una suite de shell leen la cuenta de quien corre (T-2702).
test('T-2702 FakeHome_AdentroDeUnaSuite_NoVuelveALaCuentaDeLaMaquina', { skip: process.platform === 'win32' && 'el guion es de bash' }, () => {
  const s = suiteConCasaVerdadera();
  try {
    const r = spawnSync('bash', ['-c', 'source "$FH" && fake_home_create "$CASA" && node -e "process.stdout.write(require(process.argv[1]).casaDeLaCuenta())" "$REAL_HOME_JS"'],
      { encoding: 'utf8', env: { ...s.e, FH: path.join(RAIZ, 'scripts', 'tests', 'lib', 'fake-home.sh'), CASA: path.join(s.dir, 'casa'), REAL_HOME_JS: path.join(RAIZ, 'scripts', 'lib', 'real-home.js') } });
    assert.strictEqual(r.status, 0, r.stderr);
    // se compara por sí o por no: un rojo no muestra la cuenta de nadie
    assert.ok(LAB.real(r.stdout) !== LAB.real(s.verdadera), 'con fake_home_create, el guion de node lee la cuenta de quien corre');
    assert.ok(LAB.adentro(r.stdout, path.join(s.dir, 'casa')), 'la cuenta que lee está adentro de la casa nueva');
    assert.ok(sinPersonaDe({ casa: r.stdout, sesion: 's-1' }) === 'owner-away', 'con lo que tenía la de la suite: la persona no está');
  } finally { fs.rmSync(s.raiz, { recursive: true, force: true }); }
});

// 🔴 mutación: copiar la cuenta de la casa anterior y no la de la suite → un caso hereda lo que dejó el de antes, o nace sin
//    la marca de ausente si esa casa ya no está; copiar otra vez sobre una casa ya armada → pisa lo que el caso dejó; o dejar
//    la copia a medias cuando falla → la llamada siguiente la da por buena (T-2702).
test('T-2702 FakeHome_VariasCasas_CadaUnaConLaCuentaDeLaSuite', { skip: process.platform === 'win32' && 'el guion es de bash' }, () => {
  const s = suiteConCasaVerdadera();
  const marca = path.relative(s.e.TYCON_TEST_ACCOUNT_HOME, path.join(stateDir(s.e.TYCON_TEST_ACCOUNT_HOME), AWAY.ARCHIVO));
  const correr = (guion) => spawnSync('bash', ['-c', `source "$FH"\n${guion}`],
    { encoding: 'utf8', env: { ...s.e, FH: path.join(RAIZ, 'scripts', 'tests', 'lib', 'fake-home.sh'), D: s.dir, MARCA: marca } });
  try {
    const r = correr(`fake_home_create "$D/a" || exit 9
      echo x > "$TYCON_TEST_ACCOUNT_HOME/de-a"; rm "$TYCON_TEST_ACCOUNT_HOME/$MARCA"
      fake_home_create "$D/b" || exit 9
      [ -e "$TYCON_TEST_ACCOUNT_HOME/de-a" ] && echo "b hereda lo de a"; [ -f "$TYCON_TEST_ACCOUNT_HOME/$MARCA" ] || echo "b sin la marca"
      fake_home_create "$D/a" || exit 9
      [ -f "$TYCON_TEST_ACCOUNT_HOME/de-a" ] || echo "a perdió lo suyo"; [ -e "$TYCON_TEST_ACCOUNT_HOME/$MARCA" ] && echo "a recuperó la marca"
      mv "$D/a" "$D/a-movida"; fake_home_create "$D/c" || exit 9
      [ -f "$TYCON_TEST_ACCOUNT_HOME/$MARCA" ] || echo "c sin la marca"; echo fin`);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(r.stdout, 'fin\n');
    // una cuenta que contiene a la casa no se copia adentro de sí misma: lo dice y no sigue
    const adentro = correr('export TYCON_TEST_ACCOUNT_HOME="$D"; fake_home_create "$D/d"; echo "sale $?"; [ -e "$D/d/.tmp/.casa-de-la-cuenta" ] && echo quedó; true');
    assert.strictEqual(adentro.stdout, 'sale 1\n', adentro.stderr);
    assert.match(adentro.stderr, /contiene a la casa/, 'se niega antes de copiar, no porque la copia falle');
    // una que no existe: no hay de dónde copiar, y la de la casa va vacía, también en un guion con `set -e`
    const ninguna = correr('set -e; export TYCON_TEST_ACCOUNT_HOME="$D/no-existe"; fake_home_create "$D/f"; echo "sale $?"; [ -d "$TYCON_TEST_ACCOUNT_HOME" ] && ls -A "$TYCON_TEST_ACCOUNT_HOME"');
    assert.strictEqual(ninguna.stdout, 'sale 0\n', ninguna.stderr);
    assert.strictEqual(ninguna.status, 0, 'la carpeta está, adentro de la casa');
    if (process.getuid && process.getuid() === 0) return;   // root lee lo que no tiene permiso: no hay copia que falle
    const falla = correr(`echo x > "$TYCON_TEST_ACCOUNT_HOME/cerrado"; chmod 000 "$TYCON_TEST_ACCOUNT_HOME/cerrado"; antes="$HOME"
      fake_home_create "$D/e"; echo "sale $?"; [ "$HOME" = "$antes" ] || echo "cambió HOME"
      fake_home_create "$D/e"; echo "sale $?"; [ -e "$D/e/.tmp/.casa-de-la-cuenta" ] && echo quedó; true`);
    assert.strictEqual(falla.stdout, 'sale 1\nsale 1\n', falla.stderr);
  } finally { fs.rmSync(s.raiz, { recursive: true, force: true }); }
});

// 🔴 mutación: guardar el renglón de `ps` o la línea de comando enteros → el ambiente (en Mac va pegado al comando) y los
//    argumentos de un proceso de la suite, con las claves que traigan, salen en el registro y en el resumen de la corrida.
//    Lo mismo si no se corta en la primera variable (el ambiente trae un archivo de código), o si no se parte por espacios
//    (en Linux, un programa que reescribe su título deja su línea en una sola pieza).
test('ProgramaYGuion_ConClavesDeMentira_NuncaSalen', () => {
  for (const [linea, sale] of [
    ['/opt/bin/node /x/y/a.test.js clave-de-mentira --token=clave-de-mentira', 'node a.test.js'],
    ['/opt/bin/node -e codigo A=/x/clave-de-mentira.js B=1', 'node'],
    ['npm exec servidor --api-key clave-de-mentira', 'npm'],
    ['npm exec servidor --api-key clave-de-mentira\0\0\0', 'npm'],
    ['/bin/bash\0/x/correr.sh\0clave-de-mentira\0', 'bash correr.sh'],
    ['A=clave-de-mentira node x.js', '?'],
    ['', '?'],
  ]) assert.strictEqual(LAB.programaYGuion(linea), sale, linea);
});
test('ProcesosDeLaSuite_SoloElProgramaYElGuion_NuncaElAmbienteNiLosArgumentos', { skip: SIN_VER_PROCESOS }, async () => {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ps-')));
  const clave = 'clave-de-mentira-7f3a';
  const guion = path.join(raiz, 'espera.js');
  fs.writeFileSync(guion, 'setTimeout(() => {}, 30000);\n');
  const hijo = require('child_process').spawn(process.execPath, [guion, clave, `--token=${clave}`],
    { env: { A_CLAVE: clave, TMPDIR: raiz, PATH: process.env.PATH }, stdio: 'ignore' });
  try {
    let vivos = [];
    for (let i = 0; i < 50 && !vivos.length; i++) { await new Promise((ok) => setTimeout(ok, 100)); vivos = await LAB.procesosDeLaSuite(raiz); }
    assert.deepStrictEqual(vivos.map((p) => p.pid), [hijo.pid], 'lo ve por su ambiente');
    assert.ok(!JSON.stringify(vivos).includes(clave), 'lo que se guarda del proceso trae la clave de mentira');
    assert.strictEqual(vivos[0].cmd, `${path.basename(process.execPath)} espera.js`);
    const e = LAB.esperarALaSuiteSync(raiz, { tope: 0 });
    assert.deepStrictEqual(e.cortados.map((p) => p.pid), [hijo.pid]);
    assert.ok(!`${JSON.stringify(e)}${LAB.detalleDeLaEspera(e, 'tests/x.test.js')}`.includes(clave), 'el renglón del registro trae la clave de mentira');
  } finally { hijo.kill('SIGKILL'); fs.rmSync(raiz, { recursive: true, force: true }); }
});

// 🔴 mutación: que el cambio de casa de las pruebas vuelva a cambiar os.userInfo() → toda red que lo mira para saber
//    cuál es la casa real (real-home-guard.js, sandbox-home.js, el examen periódico…) ve la de prueba y deja pasar la
//    verdadera. El cambio de casa cambia sólo la respuesta de real-home.js a quien pregunta sin decir a quién.
test('T-2420 CambioDeCasa_NoTocaOsUserInfo_SoloLaPreguntaSinQuien', () => {
  const s = suiteConCasaVerdadera();
  try {
    assert.ok(s.visto, `${s.r.stdout}${s.r.stderr}`);
    assert.match(s.e.NODE_OPTIONS, /account-home-stub/, 'la suite carga el cambio de casa');
    assert.strictEqual(LAB.real(s.visto.usuario), LAB.real(s.verdadera), 'os.userInfo() sigue dando la casa verdadera');
    assert.strictEqual(LAB.real(s.visto.cuenta), LAB.real(s.e.TYCON_TEST_ACCOUNT_HOME), 'real-home.js sin decir a quién da la de prueba');
  } finally { fs.rmSync(s.raiz, { recursive: true, force: true }); }
});

// 🔴 mutación: que el cambio de casa envuelva sólo el real-home.js que se carga después de él → una pieza que va antes
//    en NODE_OPTIONS y ya lo cargó (la ventana de las pruebas, window-passed.js) deja al registro del modo leyendo la
//    casa verdadera.
test('T-2420 CambioDeCasa_RealHomeYaCargado_TambienDaLaDePrueba', () => {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aislamiento-cuenta-')));
  try {
    const casa = path.join(raiz, 'cuenta');
    fs.mkdirSync(casa);
    const realHome = path.join(RAIZ, 'scripts', 'lib', 'real-home.js').replace(/\\/g, '/');
    const stub = path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'tests', 'lib', 'account-home-stub.js').replace(/\\/g, '/');
    const guion = "const os = require('os'); const r = require(" + JSON.stringify(realHome) + ");"
      + " console.log(JSON.stringify({ sinQuien: r.casaDeLaCuenta(), conQuien: r.casaDeLaCuenta({ userInfo: os.userInfo }), usuario: os.userInfo().homedir }));";
    const r = spawnSync(process.execPath, ['-e', guion], { encoding: 'utf8', windowsHide: true,
      env: { ...process.env, TMPDIR: raiz, TEMP: raiz, TMP: raiz, TYCON_TEST_ACCOUNT_HOME: casa, NODE_OPTIONS: `--require "${realHome}" --require "${stub}"` } });
    const v = JSON.parse(r.stdout);
    assert.strictEqual(LAB.real(v.sinQuien), LAB.real(casa), `real-home.js cargado antes da la de prueba: ${r.stdout}${r.stderr}`);
    assert.strictEqual(v.conQuien, v.usuario, 'diciendo a quién, la verdadera');
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});

// 🔴 mutación: que el cambio de casa no mire si la prueba cambió os.userInfo después de él → la prueba que arma su propia
//    cuenta así (signature-list.test.js, `linea`) lee la casa de la suite: la lista de firmas sale apagada, y en el
//    mismo proceso real-home.js y os.userInfo dan dos casas distintas. Lo cambiado antes de él no cuenta.
test('T-2420 CambioDeCasa_LaPruebaArmaSuCuenta_GanaLaDeLaPrueba', () => {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aislamiento-cuenta-')));
  try {
    const casa = path.join(raiz, 'cuenta');
    const suya = path.join(raiz, 'suya');
    fs.mkdirSync(casa);
    fs.mkdirSync(suya);
    const realHome = path.join(RAIZ, 'scripts', 'lib', 'real-home.js').replace(/\\/g, '/');
    const stub = path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'tests', 'lib', 'account-home-stub.js').replace(/\\/g, '/');
    const arma = path.join(raiz, 'arma su cuenta.js');
    // texto fijo: la carpeta «suya» está al lado del archivo, y el guion recibe la ruta de real-home.js como argumento
    fs.writeFileSync(arma, "require('os').userInfo = () => ({ homedir: require('path').join(__dirname, 'suya') });\n");
    const guion = "const os = require('os'); const r = require(process.argv[1]);"
      + ' console.log(JSON.stringify({ sinQuien: r.casaDeLaCuenta(), usuario: os.userInfo().homedir }));';
    const pideStub = `--require "${stub}"`;
    const pideArma = `--require "${arma.replace(/\\/g, '/')}"`;
    const correr = (nodeOptions, args = []) => {
      const r = spawnSync(process.execPath, [...args, '-e', guion, realHome], { encoding: 'utf8', windowsHide: true,
        env: { ...process.env, TMPDIR: raiz, TEMP: raiz, TMP: raiz, TYCON_TEST_ACCOUNT_HOME: casa, NODE_OPTIONS: nodeOptions } });
      try { return JSON.parse(r.stdout); } catch (_) { return assert.fail(`${r.stdout}${r.stderr}`); }
    };
    // con -r, que Node carga después de NODE_OPTIONS: la de la prueba, igual que os.userInfo
    const conR = correr(pideStub, ['-r', arma]);
    assert.strictEqual(LAB.real(conR.sinQuien), LAB.real(suya), 'la cuenta que arma la prueba con -r gana');
    assert.strictEqual(conR.sinQuien, conR.usuario, 'una sola casa de la cuenta en el proceso');
    // detrás en NODE_OPTIONS: también
    assert.strictEqual(LAB.real(correr(`${pideStub} ${pideArma}`).sinQuien), LAB.real(suya), 'detrás en NODE_OPTIONS gana');
    // antes del cambio de casa es la base de usuarios del sistema: sigue la casa de la suite
    assert.strictEqual(LAB.real(correr(`${pideArma} ${pideStub}`).sinQuien), LAB.real(casa), 'lo cambiado antes no cuenta');
    // sin cambiar nada: la casa de la suite
    assert.strictEqual(LAB.real(correr(pideStub).sinQuien), LAB.real(casa));
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});

// 🔴 mutación: que el cambio de casa calle cuando no toma la cuenta que recibe → la prueba lee la cuenta de quien corre y
//    sale verde. O que tire un error → quien lo atrapa sigue con otra casa. O que corte antes de la pregunta → se cae un
//    proceso que no mira la cuenta (T-2764).
test('T-2764 AccountStub_RejectedAccount_StopsAndSaysSo', () => {
  const s = suiteConCasaVerdadera();
  try {
    const other = path.join(s.raiz, 'otra');
    fs.mkdirSync(other);
    const moved = { TMPDIR: other, TEMP: other, TMP: other };
    const ask = (env, code) => {
      const r = spawnSync(process.execPath, ['-e', code, path.join(RAIZ, 'scripts', 'lib', 'real-home.js')], { encoding: 'utf8', env: { ...s.e, ...env }, windowsHide: true });
      // se compara por sí o por no: un rojo no muestra la cuenta de nadie
      return { status: r.status, out: r.stdout, err: r.stderr, machine: r.stdout !== '' && LAB.real(r.stdout) === LAB.real(s.verdadera) };
    };
    const plain = 'process.stdout.write(require(process.argv[1]).casaDeLaCuenta())';
    const caught = "const h = require(process.argv[1]); let c; try { c = h.casaDeLaCuenta(); } catch (_) { c = 'atrapado'; } process.stdout.write(c);";
    for (const [name, env, code] of [['afuera de la carpeta temporal', moved, plain], ['con quien atrapa el error', moved, caught],
      ['una ruta relativa', { TYCON_TEST_ACCOUNT_HOME: 'cuenta' }, plain],
      // la de la máquina, aunque la carpeta temporal esté al lado: sólo vale el nombre que arma lab-home.js
      ['la de la máquina', { ...moved, TYCON_TEST_ACCOUNT_HOME: s.verdadera }, plain]]) {
      const r = ask(env, code);
      assert.ok(!r.machine, `${name}: lee la cuenta de quien corre`);
      assert.strictEqual(r.status, 98, `${name}: ${r.err}`);
      assert.strictEqual(r.out, '', `${name}: no sigue`);
      assert.match(r.err, /account-home-stub: .*TYCON_TEST_ACCOUNT_HOME/, name);
    }
    // el que no pregunta por la cuenta, el que dice a quién y la prueba que arma la suya siguen como siempre
    assert.strictEqual(ask(moved, "require(process.argv[1]); process.stdout.write('sigue')").out, 'sigue');
    assert.ok(ask(moved, "process.stdout.write(require(process.argv[1]).casaDeLaCuenta({ userInfo: require('os').userInfo }))").machine, 'diciendo a quién, la verdadera');
    assert.strictEqual(ask(moved, "const os = require('os'); os.userInfo = () => ({ homedir: os.tmpdir() }); process.stdout.write(require(process.argv[1]).casaDeLaCuenta())").out, other);
    // una que todavía no existe, adentro de la carpeta temporal, vale: también si a la carpeta se llega por un enlace
    const link = path.join(s.raiz, 'enlace');
    fs.symlinkSync(s.dir, link, 'junction');
    const fresh = path.join(link, 'nueva', 'cuenta');
    const r = ask({ TMPDIR: link, TEMP: link, TMP: link, TYCON_TEST_ACCOUNT_HOME: fresh }, plain);
    assert.strictEqual(r.status, 0, r.err);
    assert.strictEqual(r.out, fresh);
  } finally { fs.rmSync(s.raiz, { recursive: true, force: true }); }
});

// 🔴 mutación: que el cambio de casa no haga nada sin la variable → la prueba que limpia las TYCON_ de su ambiente lee la cuenta
//    de quien corre, callada (lost-run-auto-close.test.js). O que le dé la de la suite → la que la sacó para ver a la persona
//    presente lee que no está (T-2764).
test('T-2764 AccountStub_NoAccountInTheEnvironment_AnEmptyOne', () => {
  const s = suiteConCasaVerdadera();
  try {
    const env = { ...s.e };
    delete env.TYCON_TEST_ACCOUNT_HOME;
    const other = path.join(s.dir, 'otra');
    fs.mkdirSync(other);
    for (const [tmp, extra] of [[s.dir, {}], [other, { TMPDIR: other, TEMP: other, TMP: other }]]) {
      const r = spawnSync(process.execPath, ['-e', 'process.stdout.write(require(process.argv[1]).casaDeLaCuenta())', path.join(RAIZ, 'scripts', 'lib', 'real-home.js')], { encoding: 'utf8', env: { ...env, ...extra }, windowsHide: true });
      assert.strictEqual(r.status, 0, r.stderr);
      // se compara por sí o por no: un rojo no muestra la cuenta de nadie
      assert.ok(LAB.real(r.stdout) !== LAB.real(s.verdadera), 'sin la variable lee la cuenta de quien corre');
      assert.ok(LAB.adentro(r.stdout, tmp), 'la que lee está adentro de su carpeta temporal');
      assert.strictEqual(fs.existsSync(r.stdout), false, 'y está vacía');
      // lo que una prueba escriba ahí no cuenta como algo que dejó
      fs.mkdirSync(r.stdout, { recursive: true });
      assert.strictEqual(LAB.juzgarLoQueQueda(tmp, 'x.test.js', {}, { rm: () => {} }).dejo, tmp === s.dir ? 1 : 0);
    }
  } finally { fs.rmSync(s.raiz, { recursive: true, force: true }); }
});

// 🔴 mutación: que la pieza tome sólo la cuenta que está adentro de la carpeta temporal del proceso → una prueba que se arma
//    la suya adentro de la de la suite (own-tmp.js, el laboratorio de instalación, un corredor adentro de otra suite) deja la
//    cuenta un tramo más arriba y se corta, o lee la de quien corre (T-2764).
test('T-2764 AccountStub_TmpInsideTheSuiteTmp_KeepsTheSuiteAccount', () => {
  const s = suiteConCasaVerdadera();
  try {
    const js = (...p) => path.join(RAIZ, ...p).replace(/\\/g, '/');
    const realHome = js('scripts', 'lib', 'real-home.js');
    const ask = `require('child_process').spawnSync(process.execPath, ['-e', 'process.stdout.write(require(process.argv[1]).casaDeLaCuenta())', ${JSON.stringify(realHome)}], { stdio: 'inherit' })`;
    const inner = path.join(s.dir, 'corredor', 't0');
    fs.mkdirSync(inner, { recursive: true });
    const cases = [
      ['own-tmp.js', [process.execPath, ['-e', `require(${JSON.stringify(js('skills', 'tycon-pipeline', 'scripts', 'tests', 'lib', 'own-tmp.js'))}); ${ask}`]], s.e],
      ['un corredor adentro de otra suite', [process.execPath, ['-e', ask]], LAB.entornoDeSuite(s.e, inner)],
      // el guion es de bash
      ...(process.platform === 'win32' ? [] : [['el laboratorio de instalación',
        ['bash', ['-c', 'source "$HL" && harness_lab_create "$D/lab" >/dev/null && node -e "$ASK"']], { ...s.e, HL: js('scripts', 'tests', 'lib', 'harness-lab.sh'), D: s.dir, ASK: ask }]]),
    ];
    for (const [name, [cmd, args], env] of cases) {
      const r = spawnSync(cmd, args, { encoding: 'utf8', env, windowsHide: true });
      // se compara por sí o por no: un rojo no muestra la cuenta de nadie
      assert.ok(r.stdout !== '' && LAB.real(r.stdout) !== LAB.real(s.verdadera), `${name}: lee la cuenta de quien corre, o no lee ninguna: ${r.stderr}`);
      assert.strictEqual(LAB.real(r.stdout), LAB.real(s.e.TYCON_TEST_ACCOUNT_HOME), name);
    }
  } finally { fs.rmSync(s.raiz, { recursive: true, force: true }); }
});

// 🔴 mutación: pedir el cambio de casa aunque no esté al lado (una copia de lab-home.js sola) → ningún Node de la suite
//    arranca, por un --require que no carga; o callar cuando no se puede armar la casa → la suite cae en la casa real
//    sin que nadie lo vea; o sumar el pedido otra vez → NODE_OPTIONS crece en cada suite anidada.
test('T-2420 CuentaDeLaSuite_SinElCambioAlLado_SinCarpeta_YConElPedidoYaPuesto', () => {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aislamiento-cuenta-')));
  try {
    // una copia de lab-home.js sola: no pide nada
    const copia = path.join(raiz, 'copia', 'scripts', 'lib');
    fs.mkdirSync(copia, { recursive: true });
    fs.copyFileSync(path.join(RAIZ, 'scripts', 'lib', 'lab-home.js'), path.join(copia, 'lab-home.js'));
    // con la regla de rutas al lado y sin el cambio de casa: falta sólo él
    const reglas = path.join(raiz, 'copia', 'skills', 'tycon-pipeline', 'scripts', 'lib');
    fs.mkdirSync(reglas, { recursive: true });
    for (const n of ['path-resolver.js', 'path-shape.js']) fs.copyFileSync(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', n), path.join(reglas, n));
    const sola = require(path.join(copia, 'lab-home.js')).entornoDeSuite({ PATH: process.env.PATH }, path.join(raiz, 's1'));
    assert.strictEqual(sola.TYCON_TEST_ACCOUNT_HOME, undefined);
    assert.doesNotMatch(String(sola.NODE_OPTIONS || ''), /account-home-stub/);
    // la carpeta de la suite no se puede crear (adentro de un archivo): lo dice y corre sin ella
    const archivo = path.join(raiz, 'un-archivo');
    fs.writeFileSync(archivo, 'x');
    const dicho = [];
    const escribir = process.stderr.write;
    process.stderr.write = (s) => { dicho.push(String(s)); return true; };
    let sinCarpeta;
    try { sinCarpeta = LAB.entornoDeSuite({ PATH: process.env.PATH }, path.join(archivo, 'suite')); } finally { process.stderr.write = escribir; }
    assert.strictEqual(sinCarpeta.TYCON_TEST_ACCOUNT_HOME, undefined);
    assert.doesNotMatch(String(sinCarpeta.NODE_OPTIONS || ''), /account-home-stub/);
    assert.match(dicho.join(''), /no pude armar la casa de la cuenta de la suite/);
    // con el pedido ya puesto (una suite adentro de otra), no se repite
    const primera = LAB.entornoDeSuite({ PATH: process.env.PATH }, path.join(raiz, 's2'));
    const { TYCON_TEST_ACCOUNT_HOME: _casa, ...sinCasa } = primera;
    const segunda = LAB.entornoDeSuite(sinCasa, path.join(raiz, 's3'));
    assert.strictEqual((segunda.NODE_OPTIONS.match(/account-home-stub/g) || []).length, 1, segunda.NODE_OPTIONS);
    assert.ok(LAB.adentro(segunda.TYCON_TEST_ACCOUNT_HOME, path.join(raiz, 's3')), 'la casa nueva es la de la suite de adentro');
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});

// 🔴 mutación: pisar la casa de la cuenta que trae la suite → una prueba que escribió el click del modo en su casa de
//    prueba ya no lo encuentra (mode-run.js, cuentaDePrueba). O ponerle también la marca de ausente → la prueba que mira
//    qué pasa con la persona presente mide el camino de la persona que no está.
test('T-2420 EntornoDeSuite_ConLaSuya_NoLaPisa_YLaPersonaEsta', () => {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aislamiento-cuenta-')));
  try {
    const suya = path.join(raiz, 'suya');
    const e = LAB.entornoDeSuite({ PATH: process.env.PATH, TYCON_TEST_ACCOUNT_HOME: suya, NODE_OPTIONS: '--require x.js' }, path.join(raiz, 'suite'));
    assert.strictEqual(e.TYCON_TEST_ACCOUNT_HOME, suya);
    assert.doesNotMatch(e.NODE_OPTIONS, /account-home-stub/);
    assert.strictEqual(fs.existsSync(suya), false, 'en la casa que trae la suite no se escribe nada');
    assert.strictEqual(sinPersonaDe({ casa: suya, sesion: 's-1' }), null, 'en la casa que trae la suite la persona está');
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});
