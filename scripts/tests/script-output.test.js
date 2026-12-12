'use strict';
// script-output.test.js — la salida de los guiones de scripts/ llega entera aunque salgan en el acto (U10, del informe
// de unificación del 12/12: «una sola salida para los guiones»).
//
// 🔴 POR QUÉ EXISTE. Un guion que escribe y llama a `process.exit()` en el acto pierde lo que no salió todavía: en macOS
// el caño es asíncrono para Node. Medido en la Mac (12/12): 1 MB escrito y `process.exit(0)`, con el lector ocupado
// 400 ms, llegan 65.536 bytes. T-835 y T-959 lo arreglaron en el pipeline (`salidaGrande`); acá va el
// resto de scripts/, que tiene la misma forma en unos 70 guiones (ganchos, avisos, la configuración, la CI).
//
// EL ARREGLO. Cada guion con esa forma llama a `salidaEntera()` (scripts/lib/script-output.js) al arrancar: deja la
// salida y los errores bloqueantes, como ya son en Linux y en Windows, y `process.exit()` en el acto no pierde nada.
// Con el caño cerrado por el lector (`| head`) el guion sigue su trabajo sin traza y sale con su código.
//
// EL ROJO. T1 por un caño real: en una Mac da rojo sin el arreglo; en Linux el caño no corta y pasa igual. T2 (el caño
// cerrado) y la regla de texto (T3) dan rojo en cualquier sistema.
//
// Correr: node --test scripts/tests/script-output.test.js

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const MODULO = path.join(ROOT, 'scripts', 'lib', 'script-output.js');
const TOPE_MS = 30000;
const CARPETA = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'script-output-')));
process.on('exit', () => fs.rmSync(CARPETA, { recursive: true, force: true }));
// las rutas llegan a los guiones de prueba por el entorno, no escritas dentro de su código
const ENV_HIJO = { ...process.env, SCRIPT_OUTPUT_MODULE: MODULO };

/** Un guion que escribe `bytes` a stdout y sale en el acto, con o sin la salida entera. */
function guion(nombre, { conArreglo, bytes }) {
  const f = path.join(CARPETA, nombre);
  fs.writeFileSync(f, [
    "'use strict';",
    conArreglo ? 'require(process.env.SCRIPT_OUTPUT_MODULE).salidaEntera();' : '',
    `process.stdout.write('x'.repeat(${bytes}));`,
    'process.exit(3);',
  ].join('\n'));
  return f;
}

/**
 * Corre el guion por un caño con el lector ocupado `ocupadoMs` (el hilo de la prueba no atiende el caño), como un lector
 * real que tarda; devuelve los bytes leídos y el código de salida.
 */
function leerConLectorOcupado(f, ocupadoMs = 400) {
  return new Promise((resolve, reject) => {
    const c = spawn(process.execPath, [f], { env: ENV_HIJO, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const tope = setTimeout(() => { c.kill('SIGKILL'); reject(new Error('el guion no terminó a tiempo')); }, TOPE_MS);
    let n = 0;
    let err = '';
    c.stdout.on('data', (d) => { n += d.length; });
    c.stderr.on('data', (d) => { err += d; });
    c.on('close', (code) => { clearTimeout(tope); resolve({ n, code, err }); });
    // stable-data: el reloj sólo mide cuánto tiempo el lector no atiende el caño; ningún dato depende de la fecha
    const hasta = Date.now() + ocupadoMs;
    while (Date.now() < hasta) { /* el lector ocupado: el caño se llena y nadie lo vacía */ }
  });
}

// T1 SalidaGrande_SaleEnElActo_LlegaEntera
// 🔴 Falla con: un guion que escribe 1 MB y sale en el acto sin la salida entera. En la Mac llega lo que entró en el
// caño, 65.536 bytes; en Linux el caño no corta y pasa igual.
test('T1 SalidaGrande_SaleEnElActo_LlegaEntera @U10 — 1 MB escrito y salida en el acto llega entero, con su código', async () => {
  const r = await leerConLectorOcupado(guion('grande.js', { conArreglo: true, bytes: 1 << 20 }));
  assert.strictEqual(r.n, 1 << 20, `llegaron ${r.n} bytes de ${1 << 20}`);
  assert.strictEqual(r.code, 3, r.err);
});

// T2 LectorQueCierraAntes_ElGuionTerminaSuTrabajo
// 🔴 Falla con: sin el arreglo, la escritura que encuentra el caño cerrado tira EPIPE sin atender y el guion muere con
// traza y salida 1, con el trabajo a medias; con un arreglo que saliera en el acto, muere con 0 y el trabajo a medias.
// Con el arreglo sigue, termina su trabajo (deja la marca) y sale con su código.
test('T2 LectorQueCierraAntes_ElGuionTerminaSuTrabajo @U10 — con el caño cerrado por el lector, sigue sin traza y sale con su código', async () => {
  const marca = path.join(CARPETA, 'trabajo-hecho');
  const f = path.join(CARPETA, 'cerrado.js');
  fs.writeFileSync(f, [
    "'use strict';",
    'require(process.env.SCRIPT_OUTPUT_MODULE).salidaEntera();',
    "process.stdout.write('a'.repeat(100));",
    'setTimeout(() => {',
    "  process.stdout.write('b'.repeat(1 << 20));",
    "  setTimeout(() => { require('fs').writeFileSync(process.env.SCRIPT_OUTPUT_MARK, 'listo'); process.exitCode = 3; }, 100);",
    '}, 300);',
  ].join('\n'));
  const r = await new Promise((resolve, reject) => {
    const c = spawn(process.execPath, [f], { env: { ...ENV_HIJO, SCRIPT_OUTPUT_MARK: marca }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const tope = setTimeout(() => { c.kill('SIGKILL'); reject(new Error('el guion no terminó a tiempo')); }, TOPE_MS);
    let err = '';
    c.stdout.once('data', () => c.stdout.destroy());
    c.stderr.on('data', (d) => { err += d; });
    c.on('close', (code) => { clearTimeout(tope); resolve({ code, err }); });
  });
  assert.doesNotMatch(r.err, /EPIPE|Error/, r.err);
  assert.strictEqual(r.code, 3, r.err);
  assert.ok(fs.existsSync(marca), 'terminó su trabajo');
});

// T2b SinCano_NoCambiaNada
// 🔴 Falla con: un salidaEntera que rompe con la salida a un archivo (sin caño no hay nada que bloquear).
test('T2b SalidaAUnArchivo_LlegaEntera @U10 — a un archivo, llega igual y con su código', () => {
  const f = guion('archivo.js', { conArreglo: true, bytes: 200000 });
  const destino = path.join(CARPETA, 'salida.txt');
  const fd = fs.openSync(destino, 'w');
  const r = spawnSync(process.execPath, [f], { env: ENV_HIJO, stdio: ['ignore', fd, 'pipe'], encoding: 'utf8', timeout: TOPE_MS });
  fs.closeSync(fd);
  assert.strictEqual(r.status, 3, r.stderr);
  assert.strictEqual(fs.statSync(destino).size, 200000);
});

// Los guiones que quedan como estaban, con su motivo. Fuera de la regla, su salida queda como estaba.
const FUERA_DE_LA_REGLA = {
  // se copia a la carpeta del freno de producción (/opt) sin scripts/lib: legacy-names.test.js T25
  'scripts/hooks/prod-firewall-close.js': 'copiado al freno de producción',
  // la forma de máquina sólo carga módulos de Node, igual que upload-runs: team-repos.test.js T23
  'scripts/lib/operations-config.js': 'sólo módulos de Node',
  // una pieza nueva que carga la biblioteca del click del dueño pide decidir si firma: base-controls.test.sh T115c
  'scripts/lib/owner-window.js': 'biblioteca del click del dueño',
  // se copia al freno de producción (sources.json de guard-libs): cambiarla pide reinstalarlo
  'scripts/lib/legacy-names.js': 'copiado al freno de producción',
  // el lado skills del piso de Node: sin el árbol del arnés no hay pieza que cargar
  'skills/tycon-pipeline/scripts/lib/node-floor.js': 'puente sin el árbol del arnés',
  // cero `require` del árbol: corre desde la copia fija de la carpeta del estado (harness-bootstrap.test.sh)
  'scripts/setup/harness/bootstrap.js': 'sin require del árbol',
  // el puente de nombres viejos de la skill: sale en el proceso de cada guion que lo carga, que son decenas
  'skills/tycon-pipeline/scripts/lib/legacy-names.js': 'biblioteca de muchos guiones',
  // lee los argumentos de la ventana de firma al cargarse: es parte de la firma
  'skills/tycon-pipeline/scripts/lib/window-args.js': 'argumentos de la ventana de firma',
};
// Los frenos (deciden si un comando o una edición pasa): los pasan al lector común otras sesiones (U1c), y tocarlos
// ahora choca. Entran después, con su suite. T-993.
const FRENOS_PARA_DESPUES = [
  'scripts/hooks/pr-auto-complete-guard.js', 'scripts/hooks/pr-one-per-repo-guard.js', 'scripts/hooks/pre-push-ci-queue.js',
  'scripts/hooks/prod-access-guard.js', 'scripts/hooks/retro-pending.js', 'scripts/hooks/unpushed-work-notice.js',
  'scripts/lib/ci-bypass.js',
  'skills/tycon-pipeline/scripts/dispatch.js', 'skills/tycon-pipeline/scripts/hook-pre-edit.js',
  'skills/tycon-pipeline/scripts/on-adversarial-result-write.js', 'skills/tycon-pipeline/scripts/on-advisor-cap.js',
  'skills/tycon-pipeline/scripts/on-bash-write-gate.js', 'skills/tycon-pipeline/scripts/on-deprecated-edit.js',
  'skills/tycon-pipeline/scripts/on-dod-evidence-guard.js', 'skills/tycon-pipeline/scripts/on-frontmatter-write.js',
  'skills/tycon-pipeline/scripts/on-planning-artifact.js', 'skills/tycon-pipeline/scripts/on-pre-commit.js',
  'skills/tycon-pipeline/scripts/on-red-test-edit.js', 'skills/tycon-pipeline/scripts/on-stop-dod-gate.js',
  'skills/tycon-pipeline/scripts/on-story-gate.js', 'skills/tycon-pipeline/scripts/on-story-skill-gate.js',
  'skills/tycon-pipeline/scripts/on-write-collision.js',
];
// Lo que pide la constancia del dueño en cada cambio (`sign_on_change` en controls-from-base.json, o la lista de rutas
// sensibles, scripts/lib/sensitive-paths.json): va con los frenos, en un pedido que ya pide esa firma. T-993.
const FIRMADOS_PARA_DESPUES = [
  'scripts/ci/run-base-controls-window.js', 'scripts/ci/windows-pr.js', 'scripts/lib/machine-id.js',
  'skills/tycon-pipeline/scripts/lib/controls-off.js', 'skills/tycon-pipeline/scripts/lib/frozen-tree.js',
  'skills/tycon-pipeline/scripts/lib/smoke-secrets.js', 'skills/tycon-pipeline/scripts/lib/suite-freshness.js',
  'skills/tycon-pipeline/scripts/lib/test-gate-scope.js',
  'scripts/ci/check-staged-ci-rules.js', 'scripts/ci/check-unreplaced-placeholders.js', 'scripts/ci/control-size.js',
  'scripts/ci/queue-validation.js', 'scripts/ci/reviewer-rules.js', 'scripts/ci/suites-report.js',
  'scripts/ci/test-setup/jest.live-handles.config.js', 'scripts/lib/pass-open-tests.js', 'scripts/lib/test-output-cut.js',
  'scripts/nightly/dependencies/daily-summary.js', 'integrations/github/scripts/ci-fast-path.js',
  'skills/tycon-pipeline/scripts/lib/adversarial-verdict.js', 'skills/tycon-pipeline/scripts/lib/pr-build-wait.js',
  'skills/tycon-pipeline/scripts/lib/test-gate-report.js', 'skills/tycon-pipeline/scripts/lib/test-scope.js',
  'skills/tycon-pipeline/scripts/marker.js', 'skills/tycon-pipeline/scripts/pipeline.js',
  'skills/tycon-pipeline/scripts/runtime-matrix.js', 'skills/tycon-pipeline/scripts/on-advisor-done.js',
  'skills/tycon-pipeline/scripts/on-edit.js', 'skills/tycon-pipeline/scripts/same-test.js',
];
const AFUERA = new Set([...Object.keys(FUERA_DE_LA_REGLA), ...FRENOS_PARA_DESPUES, ...FIRMADOS_PARA_DESPUES]);

// renglón por renglón, sin comentarios: un `/*` dentro de un texto no abre un bloque que tape el resto
function sinComentarios(texto) {
  let dentro = false;
  return texto.split('\n').map((l) => {
    if (dentro) { if (/\*\//.test(l)) dentro = false; return ''; }
    if (/^\s*\/\//.test(l)) return '';
    if (/^\s*\/\*/.test(l)) { if (!/\*\//.test(l)) dentro = true; return ''; }
    return l;
  });
}

const ESCRIBE = /process\.(stdout|stderr)\.write\(|console\.(log|error|warn)\(/;

// Las partes que sólo exportan y nunca corren solas (sin `require.main`): salen en el proceso de quien las carga, y la
// llamada la lleva esa entrada. Una parte nueva que escribe y sale tiene que estar acá con sus entradas.
const PARTE_A_ENTRADAS = [
  [/^integrations\/solidtime\/scripts\/hook-event\.js$/, ['integrations/solidtime/scripts/on-activity.js', 'integrations/solidtime/scripts/on-prompt.js']],
  [/^skills\/tycon-pipeline\/scripts\/lib\/same-test\.js$/, ['skills/tycon-pipeline/scripts/same-test.js']],
  [/^skills\/tycon-pipeline\/scripts\/lib\/marker-[\w-]+\.js$/, ['skills/tycon-pipeline/scripts/marker.js']],
  [/^skills\/tycon-pipeline\/scripts\/lib\/pipeline-[\w-]+\.js$/, ['skills/tycon-pipeline/scripts/pipeline.js']],
  [/^scripts\/lib\/script-output\.js$/, []],
];

const llama = (rel) => sinComentarios(fs.readFileSync(path.join(ROOT, rel), 'utf8')).some((l) => /\.salidaEntera\(\)/.test(l));

/**
 * Los archivos que escriben (a la salida o a los errores) y, a menos de tres renglones, salen con process.exit() sin haber
 * llamado antes a salidaEntera(). Una parte (sólo exporta, sin `require.main`) cumple si cada entrada que la carga llama
 * a salidaEntera() o queda afuera con su motivo.
 */
function revisar(archivos) {
  const sinArreglo = [];
  const tarde = [];
  for (const rel of archivos) {
    const texto = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const lineas = sinComentarios(texto);
    const primera = lineas.findIndex((l, i) => /process\.exit\(/.test(l)
      && ESCRIBE.test(lineas.slice(Math.max(0, i - 3), i + 1).join('\n')));
    if (primera < 0) continue;
    if (/module\.exports/.test(texto) && !/require\.main/.test(texto)) {
      const parte = PARTE_A_ENTRADAS.find(([re]) => re.test(rel));
      if (!parte) { sinArreglo.push(`${rel}:${primera + 1} (parte sin entradas declaradas en PARTE_A_ENTRADAS)`); continue; }
      for (const e of parte[1]) if (!AFUERA.has(e) && !llama(e)) sinArreglo.push(`${e} (carga ${rel})`);
      continue;
    }
    const arreglo = lineas.findIndex((l) => /\.salidaEntera\(\)/.test(l));
    if (arreglo < 0) sinArreglo.push(`${rel}:${primera + 1}`);
    else if (arreglo > primera) tarde.push(`${rel}:${arreglo + 1} (sale en ${primera + 1})`);
  }
  return { sinArreglo, tarde };
}

const guiones = (patrones) => execFileSync('git', ['-C', ROOT, 'ls-files', ...patrones], { encoding: 'utf8' })
  .split('\n').filter(Boolean)
  .filter((f) => !/(^|\/)tests?\//.test(f) && !/^scripts\/production\//.test(f) && !/\.test\.js$/.test(f) && !/node_modules\//.test(f))
  .filter((f) => !AFUERA.has(f))
  .filter((f) => fs.existsSync(path.join(ROOT, f)));

// T3 NingunGuionDeScripts_EscribeYSaleSinSalidaEntera
// 🔴 Falla con: un guion de scripts/ que escribe a stdout o a stderr y, a menos de tres renglones, sale con
// process.exit() sin haber llamado antes a salidaEntera(). Fuera de la regla: las pruebas, scripts/production/ (la copia
// del freno de producción: cambiarla pide reinstalarlo con la contraseña del dueño) y las listas de arriba.
test('T3 NingunGuionDeScripts_EscribeYSaleSinSalidaEntera @U10 @T-993 — quien escribe (salida o errores) y sale en el acto llama antes a salidaEntera()', () => {
  const archivos = guiones(['scripts/*.js', 'scripts/**/*.js']);
  assert.ok(archivos.length > 300, `scripts/ no se leyó: ${archivos.length} archivos`);
  const { sinArreglo, tarde } = revisar(archivos);
  assert.deepStrictEqual(sinArreglo, [], `escriben y salen en el acto sin salidaEntera() (agregá require('…/lib/script-output.js').salidaEntera() al arrancar): ${sinArreglo.join(', ')}`);
  assert.deepStrictEqual(tarde, [], `llaman a salidaEntera() después de salir en el acto: ${tarde.join(', ')}`);
});

// T4 NingunGuionFueraDeScripts_EscribeYSaleSinSalidaEntera
// 🔴 Falla con: un guion fuera de scripts/ (la skill del pipeline, las integraciones, build/) que escribe y sale en el
// acto sin salidaEntera(). La skill la carga por su puente (skills/tycon-pipeline/scripts/lib/script-output.js), porque
// puede vivir en un clon aparte del arnés.
test('T4 NingunGuionFueraDeScripts_EscribeYSaleSinSalidaEntera @T-993 — skills, integraciones y build también llaman a salidaEntera()', () => {
  const archivos = guiones(['*.js', '*.mjs', '*.cjs']).filter((f) => !/^scripts\//.test(f) && !/\/vendor\//.test(f));
  assert.ok(archivos.length > 200, `fuera de scripts/ no se leyó: ${archivos.length} archivos`);
  const { sinArreglo, tarde } = revisar(archivos);
  assert.deepStrictEqual(sinArreglo, [], `escriben y salen en el acto sin salidaEntera(): ${sinArreglo.join(', ')}`);
  assert.deepStrictEqual(tarde, [], `llaman a salidaEntera() después de salir en el acto: ${tarde.join(', ')}`);
});

// T5 LasListasDeAfuera_NombranArchivosQueExisten
// 🔴 Falla con: un freno de la lista que se movió o se borró: la lista dejaría de decir qué falta.
test('T5 LasListasDeAfuera_NombranArchivosQueExisten @T-993 — cada archivo que queda afuera existe', () => {
  const faltan = [...AFUERA].filter((f) => !fs.existsSync(path.join(ROOT, f)));
  assert.deepStrictEqual(faltan, []);
});

// T6 PuenteDeLaSkill_CargaLaPiezaDelArbol
// 🔴 Falla con: un puente que no encuentra la pieza al lado y la skill queda con la salida como estaba sin decirlo.
test('T6 PuenteDeLaSkill_CargaLaPiezaDelArbol @T-993 — en el árbol, el puente de la skill es la misma pieza', () => {
  const puente = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'script-output.js'));
  assert.strictEqual(puente.salidaEntera, require(MODULO).salidaEntera);
});
