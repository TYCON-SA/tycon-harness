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

// Los guiones que no pueden cargar otra pieza del arnés, con su motivo. Fuera de la regla, su salida queda como estaba.
const FUERA_DE_LA_REGLA = {
  // se copia a la carpeta del freno de producción (/opt) sin scripts/lib: legacy-names.test.js T25
  'scripts/hooks/prod-firewall-close.js': 'copiado al freno de producción',
  // la forma de máquina sólo carga módulos de Node, igual que upload-runs: team-repos.test.js T23
  'scripts/lib/operations-config.js': 'sólo módulos de Node',
};

// T3 NingunGuionDeScripts_EscribeYSaleSinSalidaEntera
// 🔴 Falla con: un guion de scripts/ que escribe a stdout y, a menos de tres renglones, sale con process.exit() sin
// haber llamado antes a salidaEntera(). Fuera de la regla: las pruebas y scripts/production/ (la copia del freno de
// producción: cambiarla pide reinstalarlo con la contraseña del dueño).
test('T3 NingunGuionDeScripts_EscribeYSaleSinSalidaEntera @U10 — quien escribe y sale en el acto llama antes a salidaEntera()', () => {
  const archivos = execFileSync('git', ['-C', ROOT, 'ls-files', 'scripts/*.js', 'scripts/**/*.js'], { encoding: 'utf8' })
    .split('\n').filter(Boolean)
    .filter((f) => !/^scripts\/tests\//.test(f) && !/^scripts\/production\//.test(f) && !/\.test\.js$/.test(f))
    .filter((f) => !Object.prototype.hasOwnProperty.call(FUERA_DE_LA_REGLA, f))
    .filter((f) => fs.existsSync(path.join(ROOT, f)));
  assert.ok(archivos.length > 300, `scripts/ no se leyó: ${archivos.length} archivos`);
  // renglón por renglón, sin comentarios: un `/*` dentro de un texto no abre un bloque que tape el resto
  const sinComentarios = (texto) => {
    let dentro = false;
    return texto.split('\n').map((l) => {
      if (dentro) { if (/\*\//.test(l)) dentro = false; return ''; }
      if (/^\s*\/\//.test(l)) return '';
      if (/^\s*\/\*/.test(l)) { if (!/\*\//.test(l)) dentro = true; return ''; }
      return l;
    });
  };
  const sinArreglo = [];
  const tarde = [];
  for (const rel of archivos) {
    const lineas = sinComentarios(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
    const primera = lineas.findIndex((l, i) => /process\.exit\(/.test(l)
      && /process\.stdout\.write\(|console\.log\(/.test(lineas.slice(Math.max(0, i - 3), i + 1).join('\n')));
    if (primera < 0) continue;
    const arreglo = lineas.findIndex((l) => /\.salidaEntera\(\)/.test(l));
    if (arreglo < 0) sinArreglo.push(`${rel}:${primera + 1}`);
    else if (arreglo > primera) tarde.push(`${rel}:${arreglo + 1} (sale en ${primera + 1})`);
  }
  assert.deepStrictEqual(sinArreglo, [], `escriben y salen en el acto sin salidaEntera() (agregá require('…/lib/script-output.js').salidaEntera() al arrancar): ${sinArreglo.join(', ')}`);
  assert.deepStrictEqual(tarde, [], `llaman a salidaEntera() después de salir en el acto: ${tarde.join(', ')}`);
});
