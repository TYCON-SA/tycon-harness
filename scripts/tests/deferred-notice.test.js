'use strict';
require('./lib/real-home-guard.js');
// deferred-notice.test.js — los avisos de arranque lentos, mirados de fondo (T-997): el arranque dice lo que dejó la
// mirada anterior y no espera la de ahora. Corre un aviso de mentira (espera una señal antes de imprimir, así se ve que el
// arranque no lo espera) y los seis avisos reales enganchados, cada caso en su propia casa de prueba.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const LIB = path.join(ROOT, 'scripts', 'lib', 'deferred-notice.js');
const DN = require(LIB);
const { casaDePrueba } = require(path.join(ROOT, 'scripts', 'lib', 'lab-home.js'));
const casas = [];
process.on('exit', () => { for (const c of casas) c.limpiar(); });
/** Una casa de prueba nueva (scripts/lib/lab-home.js): HOME, repos y git sin la máquina. */
function nuevaCasa(nombre) { const c = casaDePrueba(nombre); casas.push(c); return c; }
const NOW = '2026-12-12T15:00:00Z';

/** Una casa de prueba con un aviso de mentira adentro. */
function casa({ perFolder = false, repeat = false } = {}) {
  const cp = nuevaCasa('deferred-notice');
  const home = cp.home;
  const aviso = path.join(home, 'fake-notice.js');
  fs.writeFileSync(aviso, [
    "'use strict';",
    `if (require.main === module) try { if (require(${JSON.stringify(LIB)}).deferred({ name: 'fake-notice', script: __filename, perFolder: ${perFolder}, repeat: ${repeat} })) return; } catch { /* en línea */ }`,
    "const fs = require('fs');",
    "const ev = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');",
    'const gate = process.env.FAKE_GATE;',
    'if (gate) while (!fs.existsSync(gate)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);',
    "if (process.env.FAKE_SILENT === '1') process.exit(0);",
    "process.stdout.write(`aviso de mentira: sesión ${ev.session_id} en ${fs.realpathSync(process.cwd())} ${process.env.FAKE_TEXT || ''}\\n`);",
    "process.exitCode = Number(process.env.FAKE_EXIT || 0);",
    '',
  ].join('\n'));
  const env = (extra = {}) => ({ ...cp.env, TYCON_EVAL_SANDBOX: '', TYCON_DEFERRED_RUN: '', TYCON_DEFERRED_NOTICES: '', TYCON_DEFERRED_NOW: NOW, CLAUDE_PROJECT_DIR: home, ...extra });
  const evento = (extra = {}) => JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', session_id: 'sesion-1', cwd: home, ...extra });
  const correr = ({ extraEnv = {}, ev = {} } = {}) => spawnSync(process.execPath, [aviso], { input: evento(ev), encoding: 'utf8', env: env(extraEnv), windowsHide: true, timeout: 30000 });
  const carpeta = DN.folderOf(home);
  const archivos = (cwd = home) => DN.filesOf({ home, name: 'fake-notice', perFolder, cwd });
  return { home, aviso, env, correr, carpeta, archivos };
}

/** Espera hasta que la condición se cumpla (la vuelta de fondo es otro proceso), con un tope. */
async function hasta(cond, ms = 20000) {
  const fin = performance.now() + ms;
  while (performance.now() < fin) { if (cond()) return true; await new Promise((r) => setTimeout(r, 50)); }
  return cond();
}

test('T1 FueraDeUnGancho_CorreEnLinea @t-997 — sin CLAUDE_PROJECT_DIR el aviso imprime como siempre y no guarda nada', () => {
  const C = casa();
  const r = C.correr({ extraEnv: { CLAUDE_PROJECT_DIR: '' } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^aviso de mentira: sesión sesion-1 /);
  assert.equal(fs.existsSync(C.carpeta), false, 'en línea no deja la carpeta de los textos');
});

test('T2 Arranque_NoEsperaLaMirada_YLaDiceElSiguiente @t-997 — el primero no espera; el siguiente dice lo que dejó, con la edad', async () => {
  const C = casa();
  const gate = path.join(C.home, 'seguir');
  const r1 = C.correr({ extraEnv: { FAKE_GATE: gate, FAKE_TEXT: 'primera' } });
  assert.equal(r1.status, 0, r1.stderr);
  assert.equal(r1.stdout, '', 'sin texto guardado no dice nada');
  // el arranque ya terminó y la mirada sigue esperando la señal: no la esperó
  assert.equal(fs.existsSync(C.archivos().lock), true, 'la vuelta de fondo sigue viva, con su candado');
  assert.equal(fs.existsSync(C.archivos().photo), false);
  fs.writeFileSync(gate, '');
  assert.ok(await hasta(() => fs.existsSync(C.archivos().photo) && !fs.existsSync(C.archivos().lock)), 'la vuelta deja su texto y suelta el candado');
  const r2 = C.correr({ extraEnv: { FAKE_GATE: gate, FAKE_TEXT: 'segunda' } });
  assert.equal(r2.status, 0, r2.stderr);
  assert.match(r2.stdout, /^ℹ️ fake-notice: esto se miró hace menos de un minuto; lo de ahora se mira de fondo y sale en el próximo arranque\.\n/);
  assert.match(r2.stdout, new RegExp(`aviso de mentira: sesión sesion-1 en ${fs.realpathSync(C.home).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} primera`), 'la vuelta corrió con el evento y en la carpeta de la sesión');
  assert.ok(await hasta(() => fs.existsSync(C.archivos().photo) && !fs.existsSync(C.archivos().lock)));
});

test('T3 TextoGuardado_SeEntregaUnaVez @t-997 — el arranque que lo toma lo saca; con una vuelta en curso, el otro no dice nada ni lanza otra', async () => {
  const C = casa();
  const f = C.archivos();
  fs.mkdirSync(f.dir, { recursive: true });
  fs.writeFileSync(f.photo, JSON.stringify({ ts: Date.parse(NOW), salida: 'una sola vez\n' }));
  // una vuelta en curso (candado fresco): ninguna de las dos lanza otra
  fs.writeFileSync(f.lock, JSON.stringify({ pid: 1, ts: Date.parse(NOW) }));
  const a = C.correr();
  const b = C.correr();
  assert.match(a.stdout, /una sola vez/);
  assert.equal(b.stdout, '', 'el segundo arranque no lo repite');
  assert.equal(fs.existsSync(f.photo), false);
  assert.deepEqual(fs.readdirSync(f.dir).sort(), [path.basename(f.lock)], 'no quedan restos ni evento de una vuelta nueva');
});

test('T4 TextoViejo_SeDiceConSuEdad @t-997 — un aviso de una sola vez dice lo guardado aunque sea de hace días: la vuelta ya lo anotó como dicho', async () => {
  const C = casa();
  const f = C.archivos();
  fs.mkdirSync(f.dir, { recursive: true });
  fs.writeFileSync(f.photo, JSON.stringify({ ts: Date.parse(NOW) - 3 * 86400000, salida: 'del viernes\n' }));
  const r = C.correr();
  assert.match(r.stdout, /^ℹ️ fake-notice: esto se miró hace 3 días; .*\ndel viernes\n$/);
  assert.ok(await hasta(() => fs.existsSync(f.photo) && !fs.existsSync(f.lock)));
  assert.match(JSON.parse(fs.readFileSync(f.photo, 'utf8')).salida, /aviso de mentira/);
});

test('T5 RevisionDeSalud_CorreEnLineaConSuCodigo @t-997 — la salud del arnés mira el aviso de verdad, no un texto guardado', () => {
  const C = casa();
  const r = C.correr({ extraEnv: { FAKE_EXIT: '3' }, ev: { session_id: 'tycon-harness-health' } });
  assert.equal(r.status, 3, 'sale con el código del aviso');
  assert.match(r.stdout, /^aviso de mentira: sesión tycon-harness-health /);
  assert.equal(fs.existsSync(C.archivos().photo), false);
});

test('T6 VueltaConError_LoDejaDicho @t-997 — si la mirada de fondo sale distinto de 0, el próximo arranque lo dice', async () => {
  const C = casa();
  C.correr({ extraEnv: { FAKE_EXIT: '4' } });
  assert.ok(await hasta(() => fs.existsSync(C.archivos().photo) && !fs.existsSync(C.archivos().lock)));
  const r = C.correr();
  assert.match(r.stdout, /🟠 fake-notice: la mirada de fondo salió 4\./);
  assert.ok(await hasta(() => !fs.existsSync(C.archivos().lock)));
});

test('T7 PorCarpeta_UnTextoPorCarpeta @t-997 — un aviso que depende de la carpeta no dice en una lo que vio en otra', async () => {
  const C = casa({ perFolder: true });
  const otra = fs.mkdtempSync(path.join(C.home, 'otra-'));
  C.correr();
  assert.ok(await hasta(() => fs.existsSync(C.archivos().photo) && !fs.existsSync(C.archivos().lock)));
  const enOtra = C.correr({ ev: { cwd: otra } });
  assert.equal(enOtra.stdout, '', 'la otra carpeta no tiene texto propio todavía');
  assert.ok(await hasta(() => fs.existsSync(C.archivos(otra).photo) && !fs.existsSync(C.archivos(otra).lock)));
  assert.match(JSON.parse(fs.readFileSync(C.archivos(otra).photo, 'utf8')).salida, new RegExp(path.basename(otra)));
  assert.notEqual(C.archivos().photo, C.archivos(otra).photo);
});

test('T8 CandadoVencido_SePisa @t-997 — una vuelta que murió con el candado tomado no traba las siguientes', async () => {
  const C = casa();
  const f = C.archivos();
  fs.mkdirSync(f.dir, { recursive: true });
  fs.writeFileSync(f.lock, JSON.stringify({ pid: 1, ts: Date.parse(NOW) - DN.LOCK_STALE_MS - 1000 }));
  C.correr();
  assert.ok(await hasta(() => fs.existsSync(f.photo) && !fs.existsSync(f.lock)), 'pisó el candado viejo y miró');
});

test('T9 Apagado_CorreEnLinea @t-997 — con TYCON_DEFERRED_NOTICES=0 el aviso corre como siempre', () => {
  const C = casa();
  const r = C.correr({ extraEnv: { TYCON_DEFERRED_NOTICES: '0' } });
  assert.match(r.stdout, /^aviso de mentira/);
  assert.equal(fs.existsSync(C.carpeta), false);
});

test('T10 LosAvisosLentos_Enganchados @t-997 — cada uno difiere dentro de un gancho y corre en línea fuera de él', async () => {
  const avisos = { 'bench-notice': false, 'production-notice': false, 'dependencies-notice': false, 'stuck-pr-notice': true, 'unclosed-runs-notice': false, 'pending-outside-notice': true };
  for (const [nombre, porCarpeta] of Object.entries(avisos)) {
    const cp = nuevaCasa(`deferred-notice-${nombre}`);
    const home = cp.home;
    const script = path.join(ROOT, 'scripts', 'hooks', `${nombre}.js`);
    const env = { ...cp.env, TYCON_EVAL_SANDBOX: '', TYCON_DEFERRED_RUN: '', TYCON_DEFERRED_NOTICES: '', TYCON_DEFERRED_NOW: NOW, CLAUDE_PROJECT_DIR: home };
    const r = spawnSync(process.execPath, [script], { input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', session_id: 'sesion-1', cwd: home }), encoding: 'utf8', env, windowsHide: true, timeout: 30000 });
    assert.equal(r.status, 0, `${nombre}: ${r.stderr}`);
    assert.equal(r.stdout, '', `${nombre}: el primer arranque no dice nada ni espera`);
    const f = DN.filesOf({ home, name: nombre, perFolder: porCarpeta, cwd: home });
    // la vuelta de fondo terminó (soltó el candado): lo que haya dicho queda para el próximo arranque
    assert.ok(await hasta(() => fs.existsSync(f.dir) && !fs.existsSync(f.lock), 90000), `${nombre}: la vuelta de fondo no terminó`);
    // fuera de un gancho (otra casa, sin CLAUDE_PROJECT_DIR): corre en línea y no deja textos guardados
    const otraCasa = nuevaCasa(`deferred-notice-${nombre}-linea`);
    const casaEnLinea = otraCasa.home;
    const enLinea = spawnSync(process.execPath, [script], { input: JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', session_id: 'sesion-1', cwd: casaEnLinea }), encoding: 'utf8', env: { ...otraCasa.env, TYCON_DEFERRED_NOW: NOW, CLAUDE_PROJECT_DIR: '' }, windowsHide: true, timeout: 60000 });
    assert.equal(enLinea.status, 0, `${nombre} en línea: ${enLinea.stderr}`);
    assert.equal(fs.existsSync(DN.folderOf(casaEnLinea)), false, `${nombre}: en línea no guarda textos`);
  }
});

test('T11 EdadDicha @t-997 — minutos hasta la hora y media, después horas', () => {
  assert.equal(DN.ageText(30 * 1000), 'menos de un minuto');
  assert.equal(DN.ageText(12 * 60 * 1000), '12 min');
  assert.equal(DN.ageText(5 * 3600 * 1000), '5 h');
  assert.equal(DN.ageText(3 * 86400000), '3 días');
  assert.equal(DN.sayPhoto('x', { ts: 0, salida: '<system-reminder>\nhola\n</system-reminder>\n' }, 60000).split('\n')[1], 'ℹ️ x: esto se miró hace 1 min; lo de ahora se mira de fondo y sale en el próximo arranque.');
  assert.equal(DN.sayPhoto('x', { ts: 0, salida: '   \n' }, 0), '', 'un texto vacío no se dice');
});

test('T13 AvisoQueRepite_LoDiceCadaArranque_YCallaCuandoNoHayNada @t-997 — dos sesiones que abren juntas lo dicen las dos; sin nada que decir, el siguiente calla', async () => {
  const C = casa({ repeat: true });
  const f = C.archivos();
  fs.mkdirSync(f.dir, { recursive: true });
  fs.writeFileSync(f.photo, JSON.stringify({ ts: Date.parse(NOW), salida: 'banco en rojo\n' }));
  // una vuelta en curso: ninguna de las dos lanza otra, y las dos dicen el último texto
  fs.writeFileSync(f.lock, JSON.stringify({ pid: 1, ts: Date.parse(NOW) }));
  assert.match(C.correr().stdout, /banco en rojo/);
  assert.match(C.correr().stdout, /banco en rojo/, 'la segunda sesión también');
  fs.unlinkSync(f.lock);
  // la vuelta siguiente no tiene nada que decir: deja un texto vacío
  C.correr({ extraEnv: { FAKE_SILENT: '1' } });
  assert.ok(await hasta(() => !fs.existsSync(f.lock) && JSON.parse(fs.readFileSync(f.photo, 'utf8')).salida === ''));
  fs.writeFileSync(f.lock, JSON.stringify({ pid: 1, ts: Date.parse(NOW) }));
  assert.equal(C.correr().stdout, '', 'el banco volvió a verde: calla');
});

test('T14 UnaVez_LoNoEntregadoNoSePisa @t-997 — una vuelta nueva suma su texto al que nadie tomó, y una vacía no lo borra', async () => {
  const C = casa();
  const f = C.archivos();
  fs.mkdirSync(f.dir, { recursive: true });
  const viejo = Date.parse(NOW) - 2 * 3600000;
  fs.writeFileSync(f.photo, JSON.stringify({ ts: viejo, salida: 'pendiente X\n' }));
  // la vuelta corre sin que nadie tome el texto: se lanza a mano, como la lanza el arranque
  const correrVuelta = (extra) => spawnSync(process.execPath, [LIB, '--run', 'fake-notice', C.aviso, f.photo, f.lock, f.event, 'once'], { encoding: 'utf8', cwd: C.home, env: C.env(extra), windowsHide: true, timeout: 30000 });
  correrVuelta({ FAKE_SILENT: '1' });
  assert.deepEqual(JSON.parse(fs.readFileSync(f.photo, 'utf8')), { ts: viejo, salida: 'pendiente X\n' }, 'la vacía no lo borra');
  correrVuelta({ FAKE_TEXT: 'Y' });
  const junto = JSON.parse(fs.readFileSync(f.photo, 'utf8'));
  assert.equal(junto.ts, viejo, 'con la edad de lo más viejo');
  assert.match(junto.salida, /^pendiente X\naviso de mentira: .* Y\n$/);
});

test('T15 Foto_SeLeeSoloEntera_SeGuardaDeUnaVez_YElIntentoIlegibleEsNulo @T-2068', () => {
  // 🔴 mutación: que leerFoto acepte una foto sin `ts` numérico, que guardarFoto deje el temporal cuando falla, o que
  //    ultimoIntento devuelva algo de un archivo ilegible
  const S = DN.snapshot;
  const dir = path.join(nuevaCasa('snapshot-foto').home, 'estado');
  assert.equal(S.leerFoto(dir, 'aviso'), null, 'sin foto');
  assert.equal(S.guardarFoto(dir, 'aviso', { salida: 'hola' }), true);
  const f = S.leerFoto(dir, 'aviso');
  assert.equal(f.version, 1);
  assert.equal(f.salida, 'hola');
  assert.ok(Number.isFinite(f.ts));
  assert.equal(S.guardarFoto(dir, 'aviso', { ts: 5, salida: 'vieja' }), true);
  assert.equal(S.leerFoto(dir, 'aviso').ts, 5, 'el ts que trae quien guarda gana');
  fs.writeFileSync(path.join(dir, 'aviso.json'), JSON.stringify({ ts: 'ayer', salida: 'x' }));
  assert.equal(S.leerFoto(dir, 'aviso'), null, 'sin ts numérico no es una foto');
  fs.writeFileSync(path.join(dir, 'aviso.json'), '{ roto');
  assert.equal(S.leerFoto(dir, 'aviso'), null);
  // la carpeta del estado es un archivo: no se puede guardar, y no queda el temporal
  const archivo = path.join(dir, 'no-carpeta');
  fs.writeFileSync(archivo, '');
  assert.equal(S.guardarFoto(archivo, 'aviso', { salida: 'x' }), false);
  assert.deepEqual(fs.readdirSync(dir).filter((n) => n.endsWith('.tmp')), []);
  // el intento
  assert.equal(S.ultimoIntento(dir, 'aviso'), null, 'sin intento');
  fs.writeFileSync(path.join(dir, 'aviso.attempt'), '{ roto');
  assert.equal(S.ultimoIntento(dir, 'aviso'), null, 'ilegible');
  fs.writeFileSync(path.join(dir, 'aviso.attempt'), JSON.stringify({ ts: 1234 }));
  assert.equal(S.ultimoIntento(dir, 'aviso'), 1234);
});

test('T16 Candado_UnaVueltaALaVez_ElDeUnMuertoOVencidoSeToma_ElAjenoNoSeSuelta @T-2068', () => {
  // 🔴 mutación: que tomarCandado tome el de un proceso vivo o uno recién creado sin número, que no tome el de un
  //    proceso muerto o uno vencido, o que soltarCandado borre el de otro proceso
  const S = DN.snapshot;
  const dir = path.join(nuevaCasa('snapshot-candado').home, 'estado');
  const candado = path.join(dir, 'aviso.lock');
  const VENCE = 10 * 60 * 1000;
  const viejo = 1700000000; // en segundos: muy anterior a cualquier vencimiento
  assert.equal(S.tomarCandado(dir, 'aviso', VENCE), true, 'libre: se toma');
  assert.equal(fs.readFileSync(candado, 'utf8'), String(process.pid));
  assert.equal(S.tomarCandado(dir, 'aviso', VENCE), false, 'el de un proceso vivo no se toma');
  // un proceso que ya terminó
  const muerto = spawnSync(process.execPath, ['-e', ''], { windowsHide: true }).pid;
  fs.writeFileSync(candado, String(muerto));
  assert.equal(S.tomarCandado(dir, 'aviso', VENCE), true, 'el de un proceso muerto se toma');
  // reciente y sin número: otro lo está creando
  fs.writeFileSync(candado, '');
  assert.equal(S.tomarCandado(dir, 'aviso', VENCE), false, 'el que se está creando no se toca');
  // sin número pero vencido
  fs.utimesSync(candado, viejo, viejo);
  assert.equal(S.tomarCandado(dir, 'aviso', VENCE), true, 'el vencido se toma');
  // vivo pero vencido: también se toma (una vuelta que quedó colgada)
  fs.utimesSync(candado, viejo, viejo);
  assert.equal(S.tomarCandado(dir, 'aviso', VENCE), true, 'el vencido de un proceso vivo se toma');
  // soltar: el ajeno queda, el propio se va
  fs.writeFileSync(candado, String(muerto));
  S.soltarCandado(dir, 'aviso');
  assert.ok(fs.existsSync(candado), 'el de otro proceso no se suelta');
  fs.writeFileSync(candado, String(process.pid));
  S.soltarCandado(dir, 'aviso');
  assert.ok(!fs.existsSync(candado), 'el propio se suelta');
});

test('T17 LanzarDeFondo_AnotaElIntento_YCorreAparteEnLaCarpetaDelEstado @T-2068', async () => {
  // 🔴 mutación: que lanzarDeFondo no anote el intento, que no pase --background por omisión, o que el hijo no corra
  //    en la carpeta del estado (en Windows, una carpeta de trabajo tomada no se deja borrar)
  const S = DN.snapshot;
  const casaFondo = nuevaCasa('snapshot-lanzar').home;
  const dir = path.join(casaFondo, 'estado');
  const marca = path.join(casaFondo, 'marca.js');
  fs.writeFileSync(marca, "require('fs').writeFileSync(require('path').join(process.cwd(), 'marca.json'), JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd() }));\n");
  S.lanzarDeFondo(dir, 'aviso', marca);
  assert.ok(Number.isFinite(S.ultimoIntento(dir, 'aviso')), 'el intento queda anotado');
  const salida = path.join(dir, 'marca.json');
  assert.ok(await hasta(() => fs.existsSync(salida) && fs.readFileSync(salida, 'utf8')), 'el hijo de fondo no corrió');
  const r = JSON.parse(fs.readFileSync(salida, 'utf8'));
  assert.deepEqual(r.args, ['--background']);
  assert.equal(fs.realpathSync(r.cwd), fs.realpathSync(dir));
});

test('T12 NadaEnLaCasaReal @t-997', () => {
  assert.deepEqual(require('./lib/real-home-guard.js').attempts(), []);
});
