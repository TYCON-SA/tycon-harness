'use strict';
/**
 * ensure-uv-python.test.js — al instalar el arnés, uv y un Python 3.11 o más se instalan si faltan, sin pedir
 * administrador; si no se puede, se avisa con el paso exacto y la instalación sigue (T-599).
 *
 * stable-data: `run` y `has` armados (no corre ningún gestor ni el uv de la máquina); el sello, en la carpeta temporal.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ENSURE = () => require(path.join(__dirname, '..', 'setup', 'ensure-uv-python.js'));

/**
 * Una máquina de juguete: `uv` y `python` dicen si están; un comando de instalación que anda los pone. `veUvSinPath`:
 * uv queda instalado pero sólo se ve con las carpetas nuevas en el PATH (Windows recién instalado por winget).
 */
function maquina({ uv = false, python = false, gestores = [], instalaBien = true, veUvSinPath = true } = {}) {
  const estado = { uv, python, llamadas: [] };
  const run = (cmd, args, opts = {}) => {
    estado.llamadas.push([cmd, ...args].join(' '));
    if (cmd === 'uv') {
      const veUv = estado.uv && (veUvSinPath || /WinGet\\Packages\\astral-sh\.uv_/.test(String((opts.env || {}).PATH || '')));
      if (!veUv) return { status: null, error: Object.assign(new Error('no está'), { code: 'ENOENT' }) };
      if (args[0] === '--version') return { status: 0, stdout: 'uv 0.9.1 (abc)' };
      if (args[0] === 'python' && args[1] === 'find') return { status: estado.python ? 0 : 2, stdout: '', stderr: 'no python' };
      if (args[0] === 'python' && args[1] === 'install') { if (instalaBien) estado.python = true; return { status: instalaBien ? 0 : 1, stderr: instalaBien ? '' : 'failed to fetch' }; }
    }
    if (['brew', 'winget', 'pipx'].includes(cmd)) { if (instalaBien) estado.uv = true; return { status: instalaBien ? 0 : 1 }; }
    return { status: 1 };
  };
  const has = (c) => gestores.includes(c);
  return { estado, run, has };
}

function correr(t, m, extra = {}) {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ensure-uv-'));
  t.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  const salida = { log: [], warn: [] };
  const r = ENSURE().ensure(Object.assign({ env: { PATH: '/usr/bin', HOME: stateDir }, platform: 'darwin', run: m.run, has: m.has, stateDir, log: (x) => salida.log.push(x), warn: (x) => salida.warn.push(x) }, extra));
  return { r, salida, stateDir };
}

test('UvPython_YaEstan_NoDiceNada', (t) => {
  const m = maquina({ uv: true, python: true });
  const { r, salida } = correr(t, m);
  assert.strictEqual(r.estado, 'listo');
  assert.deepStrictEqual(salida, { log: [], warn: [] });
});

test('UvPython_MacConHomebrew_InstalaUvYPython', (t) => {
  const m = maquina({ gestores: ['brew'] });
  const { r, salida } = correr(t, m);
  assert.strictEqual(r.estado, 'instalado');
  assert.ok(m.estado.llamadas.includes('brew install uv'));
  assert.ok(m.estado.llamadas.includes('uv python install 3.12'));
  assert.deepStrictEqual(salida.warn, []);
});

test('UvPython_Windows_WingetSinAdministrador_YLoVeConElPathNuevo', (t) => {
  // sin permiso para enlazar, winget deja uv en la carpeta del paquete (WinGet\Packages\astral-sh.uv_…), no en Links
  const m = maquina({ gestores: ['winget'], veUvSinPath: false });
  const listar = () => ['astral-sh.uv_Microsoft.Winget.Source_8wekyb3d8bbwe', 'otro.paquete'];
  const { r, salida } = correr(t, m, { platform: 'win32', listar, env: { PATH: 'C:\\Windows', USERPROFILE: 'C:\\Users\\x', LOCALAPPDATA: 'C:\\Users\\x\\AppData\\Local' } });
  // instalado, y esta consola no lo ve: no se dice «instalado» a secas, se avisa que abra otra terminal
  assert.strictEqual(r.estado, 'fuera-del-path');
  assert.match(salida.warn.join('\n'), /abrí una terminal nueva/);
  const w = m.estado.llamadas.find((c) => c.startsWith('winget'));
  assert.match(w, /--id=astral-sh\.uv/);
  assert.doesNotMatch(w, /--scope machine/);
  assert.ok(m.estado.llamadas.includes('uv python install 3.12'), 'en Windows Python también va con uv, sin administrador');
});

test('UvPython_LinuxSinGestorSinSudo_AvisaConElPasoYNoCorreSudo', (t) => {
  const m = maquina({ gestores: ['dnf'] });
  const { r, salida } = correr(t, m, { platform: 'linux' });
  assert.strictEqual(r.estado, 'aviso');
  assert.strictEqual(r.falta, 'uv');
  assert.strictEqual(r.comando, 'sudo dnf install -y uv');
  assert.ok(!m.estado.llamadas.some((c) => /^(sudo|dnf)/.test(c)), 'un gestor que pide sudo no se corre');
  assert.match(salida.warn.join('\n'), /Instalalo a mano: sudo dnf install -y uv/);
  assert.match(salida.warn.join('\n'), /El resto del arnés se instaló igual/);
});

// Windows sin winget (T-717): no instala nada solo (scoop es un `.cmd` que el lanzador sin consola no arranca), y el
// aviso dice de dónde sale winget y las otras salidas. 🔴 Atrapa: el aviso que sólo manda a correr un winget que no está.
test('UvPython_WindowsSinWinget_NoInstalaSolo_AvisaComoSeguir @T-717', (t) => {
  const conScoop = maquina({ gestores: ['scoop'] });
  const a = correr(t, conScoop, { platform: 'win32', listar: () => [], env: { PATH: 'C:\\Windows' } });
  assert.strictEqual(a.r.estado, 'aviso');
  assert.deepStrictEqual(conScoop.estado.llamadas.filter((c) => !/^uv /.test(c)), [], 'con scoop tampoco corre un gestor');
  assert.match(a.salida.warn.join('\n'), /Instalalo a mano: scoop install uv/);
  const sinNada = maquina({});
  const b = correr(t, sinNada, { platform: 'win32', listar: () => [], env: { PATH: 'C:\\Windows' } });
  assert.strictEqual(b.r.estado, 'aviso');
  assert.strictEqual(b.r.falta, 'uv');
  const texto = b.salida.warn.join('\n');
  assert.match(texto, /falta `uv`/);
  assert.match(texto, /Instalador de aplicaciones/);
  assert.match(texto, /El resto del arnés se instaló igual/);
  assert.ok(!sinNada.estado.llamadas.some((c) => /^(winget|scoop) /.test(c)), 'sin gestor no corre ninguno');
});

test('UvPython_FaltaPythonYFallaLaDescarga_AvisaConUvPythonInstall', (t) => {
  const m = maquina({ uv: true, instalaBien: false });
  const { r, salida } = correr(t, m, { platform: 'win32', env: { PATH: 'C:\\Windows' } });
  assert.strictEqual(r.estado, 'aviso');
  assert.strictEqual(r.comando, 'uv python install 3.12');
  assert.match(salida.warn.join('\n'), /sin red/);
});

test('UvPython_UnIntentoPorDia_ElSegundoSoloAvisa', (t) => {
  const m = maquina({ gestores: ['brew'], instalaBien: false });
  const primero = correr(t, m);
  assert.strictEqual(primero.r.estado, 'aviso');
  const antes = m.estado.llamadas.filter((c) => c.startsWith('brew')).length;
  const segundo = ENSURE().ensure({ env: { PATH: '/usr/bin' }, platform: 'darwin', run: m.run, has: m.has, stateDir: primero.stateDir, log: () => {}, warn: () => {} });
  assert.strictEqual(segundo.estado, 'aviso');
  assert.strictEqual(m.estado.llamadas.filter((c) => c.startsWith('brew')).length, antes, 'no vuelve a correr brew el mismo día');
});

test('UvPython_Interruptores_ApagadoYSinInstalar', (t) => {
  const m = maquina({ gestores: ['brew'] });
  assert.strictEqual(correr(t, m, { env: { PATH: '/usr/bin', TYCON_NO_UV_CHECK: '1' } }).r.estado, 'apagado');
  const { r } = correr(t, m, { env: { PATH: '/usr/bin', TYCON_UV_AUTO_INSTALL: '0' } });
  assert.strictEqual(r.estado, 'aviso');
  assert.ok(!m.estado.llamadas.some((c) => c.startsWith('brew')));
});

test('UvPython_LosDosInstaladores_LoLlamanSinTaparElAviso', () => {
  const raiz = path.join(__dirname, '..');
  const sh = fs.readFileSync(path.join(raiz, 'install-tycon-hooks.sh'), 'utf8');
  const ps1 = fs.readFileSync(path.join(raiz, 'install-tycon-hooks.ps1'), 'utf8');
  assert.match(sh, /node "\$UV_ENSURE" \|\| true\n/);
  // sin una terminal no se lanza: en el arranque de cada sesión sumaba un proceso de Node sobre el tope
  assert.match(sh, /"\$CHECK_ONLY" != "1" && -t 1 \]\]/, 'el .sh lo lanza sólo con la salida en una terminal');
  assert.match(ps1, /-not \$Check -and -not \[Console\]::IsOutputRedirected -and/, 'el .ps1 lo lanza sólo con la salida en una consola');
  assert.match(ps1, /\$ErrorActionPreference = 'Continue'\n  try \{ & node \$uvEnsure \} catch \{ \} finally \{ \$ErrorActionPreference = \$eapU \}/, 'el aviso por stderr no se pierde con Stop');
  // la instalación de verdad la hace harness.js install, y sus renglones van al cierre que ve la persona
  const hj = fs.readFileSync(path.join(raiz, 'setup', 'harness.js'), 'utf8');
  assert.match(hj, /const uvLines = applied \? uvPythonInstall\(ctx, tree\) : \[\];/);
  assert.match(hj, /\.\.\.\(cgLine \? \[cgLine\] : \[\]\), \.\.\.uvLines\] \};/);
});

test('UvPython_UvInstaladoNoVisible_LaSegundaInstalacionSigueConPython @fable-H1', (t) => {
  // winget instaló uv y la consola no lo ve: la persona abre otra terminal y reinstala; ahí falta Python y se instala
  const m = maquina({ gestores: ['winget'], veUvSinPath: false });
  const primero = correr(t, m, { platform: 'win32', listar: () => [], env: { PATH: 'C:\\Windows' } });
  assert.strictEqual(primero.r.estado, 'aviso');
  assert.match(primero.salida.warn.join('\n'), /abrí una terminal nueva/);
  const m2 = maquina({ uv: true });
  const segundo = ENSURE().ensure({ env: { PATH: 'C:\\Windows' }, platform: 'win32', run: m2.run, has: m2.has, stateDir: primero.stateDir, log: () => {}, warn: () => {} });
  assert.strictEqual(segundo.estado, 'instalado');
  assert.ok(m2.estado.llamadas.includes('uv python install 3.12'));
});

test('UvPython_SinGestor_NoSellaYUvAMano_SigueConPython @fable-H1', (t) => {
  const m = maquina({ gestores: [] });
  const primero = correr(t, m, { platform: 'linux' });
  assert.strictEqual(primero.r.estado, 'aviso');
  assert.deepStrictEqual(require('fs').readdirSync(primero.stateDir), [], 'sin intento no hay sello');
  const m2 = maquina({ uv: true });
  const segundo = ENSURE().ensure({ env: { PATH: '/usr/bin' }, platform: 'linux', run: m2.run, has: m2.has, stateDir: primero.stateDir, log: () => {}, warn: () => {} });
  assert.strictEqual(segundo.estado, 'instalado');
});

test('UvPython_LaboratorioDePrueba_NoInstalaNada @fable-H3', () => {
  const E = ENSURE();
  assert.strictEqual(E.esLaCasaReal(os.userInfo().homedir), true);
  assert.strictEqual(E.esLaCasaReal(path.join(os.tmpdir(), 'casa-de-prueba')), false);
  assert.deepStrictEqual(E.paraInstalar({ home: path.join(os.tmpdir(), 'casa-de-prueba'), env: { PATH: '' } }), []);
});

test('UvPython_ElAplicadorSinTerminal_NoHaceNada @fable-H4', () => {
  // el aplicador corre en cada arranque y en las pruebas con la salida a un caño: ahí el guion sale 0 sin correr nada
  const { spawnSync } = require('child_process');
  // la HOME es la casa verdadera (el hijo no carga el cambio de casa de la suite): sale 0 por no tener terminal
  const verdadera = require(path.join(__dirname, '..', 'lib', 'lab-home.js')).casaDeLaCuenta();
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'setup', 'ensure-uv-python.js')], { encoding: 'utf8', env: { PATH: '', HOME: verdadera } });
  assert.strictEqual(r.status, 0);
  assert.strictEqual(`${r.stdout}${r.stderr}`, '');
});

test('UvPython_LinuxConPipx_SinSudo_YMacNuncaPipx', (t) => {
  const lin = maquina({ gestores: ['pipx', 'dnf'] });
  assert.strictEqual(correr(t, lin, { platform: 'linux' }).r.estado, 'instalado');
  assert.ok(lin.estado.llamadas.includes('pipx install uv'));
  const mac = maquina({ gestores: ['pipx'] });
  const { r } = correr(t, mac, { platform: 'darwin' });
  assert.strictEqual(r.estado, 'aviso', 'en Mac sin Homebrew no se usa pipx');
  assert.ok(!mac.estado.llamadas.some((c) => c.startsWith('pipx')));
});

test('UvPython_GestorSePasaDelTope_LoDice', (t) => {
  const m = maquina({ gestores: ['brew'] });
  const run = (cmd, args, opts) => (cmd === 'brew' ? { status: null, error: Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }) } : m.run(cmd, args, opts));
  const { r, salida } = correr(t, { run, has: m.has });
  assert.strictEqual(r.estado, 'aviso');
  assert.match(salida.warn.join('\n'), /se pasó de 5 minutos/);
});

test('UvPython_PythonUnIntentoPorDia', (t) => {
  const m = maquina({ uv: true, instalaBien: false });
  const primero = correr(t, m);
  assert.strictEqual(primero.r.estado, 'aviso');
  const antes = m.estado.llamadas.filter((c) => c === 'uv python install 3.12').length;
  const salida = [];
  const segundo = ENSURE().ensure({ env: { PATH: '/usr/bin' }, platform: 'darwin', run: m.run, has: m.has, stateDir: primero.stateDir, log: () => {}, warn: (x) => salida.push(x) });
  assert.strictEqual(segundo.estado, 'aviso');
  assert.match(salida.join('\n'), /Ya intenté instalarlo hoy/);
  assert.strictEqual(m.estado.llamadas.filter((c) => c === 'uv python install 3.12').length, antes);
});

test('UvPython_InstalaPythonYUvNoLoEncuentra_NoDiceInstalado', (t) => {
  const m = maquina({ uv: true });
  const run = (cmd, args, opts) => (cmd === 'uv' && args[0] === 'python' && args[1] === 'install' ? { status: 0 } : m.run(cmd, args, opts));
  const { r, salida } = correr(t, { run, has: m.has });
  assert.strictEqual(r.estado, 'aviso');
  assert.match(salida.warn.join('\n'), /uv todavía no lo encuentra/);
});

test('UvPython_HomebrewEnLinux_SeMiraSuCarpeta', () => {
  const e = ENSURE().conCarpetasNuevas({ PATH: '/usr/bin', HOME: '/h', HOMEBREW_PREFIX: '/hb' }, 'linux');
  assert.ok(e.PATH.split(':').includes('/hb/bin'));
  assert.strictEqual(e.PATH.split(':')[0], '/usr/bin', 'las carpetas nuevas van al final: no tapan a otro binario');
});

test('UvPython_ParaInstalar_ConLaCasaReal_JuntaLoQueDiceYNuncaTira', () => {
  const E = ENSURE();
  const m = maquina({ gestores: [] });
  const lineas = E.paraInstalar({ home: os.userInfo().homedir, env: { PATH: '/usr/bin' }, platform: 'linux', run: m.run, has: m.has });
  assert.match(lineas.join('\n'), /Instalalo a mano/);
  const rota = E.paraInstalar({ home: os.userInfo().homedir, env: { PATH: '/usr/bin' }, platform: 'linux', run: () => { throw new Error('se rompió'); }, has: () => false });
  assert.match(rota.join('\n'), /no pude revisar uv y Python \(se rompió\)/);
});

test('UvPython_InstalacionApagada_LoDiceAsi', (t) => {
  const m = maquina({ gestores: ['brew'] });
  const { salida } = correr(t, m, { env: { PATH: '/usr/bin', TYCON_UV_AUTO_INSTALL: '0' } });
  assert.match(salida.warn.join('\n'), /la instalación sola está apagada/);
  assert.doesNotMatch(salida.warn.join('\n'), /no lo pude instalar solo/);
});

test('UvPython_CasaReal_WindowsSinMayusculasYConEnlace @silent-Wn', (t) => {
  const E = ENSURE();
  assert.strictEqual(E.esLaCasaReal('c:\\users\\ana', { platform: 'win32', real: () => 'C:\\Users\\Ana' }), true);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'casa-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const enlace = `${dir}-enlace`;
  fs.symlinkSync(dir, enlace);
  t.after(() => fs.rmSync(enlace, { force: true }));
  assert.strictEqual(E.esLaCasaReal(enlace, { platform: 'darwin', real: () => dir }), true);
  assert.strictEqual(E.esLaCasaReal(path.join(dir, 'otra'), { platform: 'darwin', real: () => dir }), false);
});

test('UvPython_SelloVencidoOIlegible_SeReintenta', (t) => {
  for (const contenido of [String(Date.now() - 25 * 60 * 60 * 1000), 'basura']) {
    const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ensure-uv-'));
    t.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
    fs.writeFileSync(path.join(stateDir, ENSURE().SELLO.uv), contenido);
    const m = maquina({ gestores: ['brew'] });
    const r = ENSURE().ensure({ env: { PATH: '/usr/bin' }, platform: 'darwin', run: m.run, has: m.has, stateDir, log: () => {}, warn: () => {} });
    assert.strictEqual(r.estado, 'instalado', `con el sello «${contenido}» se reintenta`);
    assert.ok(m.estado.llamadas.includes('brew install uv'));
  }
});

test('UvPython_UvYaInstaladoFueraDelPath_NoReinstalaNiDiceQueFallo @adversarial-fnc-1', (t) => {
  const m = maquina({ gestores: ['winget'], uv: false });
  const enLinks = (e) => String(e.PATH || '').split(';').some((d) => /WinGet\\Links$/.test(d));
  const run = (cmd, args, opts) => {
    if (m.has(cmd) && cmd !== 'uv') return { status: -1978335189 };
    if (cmd === 'uv') return enLinks(opts.env) ? { status: 0, stdout: args[0] === 'python' ? '/x/python3.12\n' : 'uv 0.9.0\n' } : { status: null, error: Object.assign(new Error('nope'), { code: 'ENOENT' }) };
    return m.run(cmd, args, opts);
  };
  const { r, salida } = correr(t, { run, has: m.has }, { platform: 'win32', listar: () => [], env: { PATH: 'C:\\Windows', USERPROFILE: 'C:\\Users\\x', LOCALAPPDATA: 'C:\\Users\\x\\AppData\\Local' } });
  assert.notStrictEqual(r.estado, 'aviso', salida.warn.join('\n'));
  assert.ok(!m.estado.llamadas.some((c) => c.startsWith('winget')), 'no se corre el gestor');
  assert.doesNotMatch(salida.warn.join('\n'), /no terminó bien/);
});

// ── La actualización automática también los instala, de fondo ────────────────────────────────────────────────────────
// Una máquina que ya tenía el arnés no vuelve a correr la instalación: la actualización lanza este paso en un proceso
// aparte, que no traba el arranque y termina solo (separado de la consola que lo lanzó, sin entrada ni salida: el freno de
// firmas no lo ve como una consola de fondo viva). Sólo con la casa real, con los interruptores y con el sello de una vez
// por día. Lo que dice queda en un registro de la carpeta del estado.
// 🔴 Falla con: no lanzarlo, esperarlo, lanzarlo en un laboratorio o con la instalación apagada, relanzarlo el mismo día, o
// un proceso atado a la consola que lo lanzó.

/** Un lanzador de mentira: anota lo que se lanzó y devuelve un hijo que se puede soltar. */
function lanzador() {
  const hechas = [];
  const spawn = (cmd, args, opts) => { const hijo = { soltado: false, unref() { this.soltado = true; }, on() { return this; } }; hechas.push({ cmd, args, opts, hijo }); return hijo; };
  return { hechas, spawn };
}

test('UvPython_DeFondo_LaActualizacionLoLanzaSoltado', (t) => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ensure-uv-fondo-'));
  t.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  const L = lanzador();
  const casa = os.userInfo().homedir;
  const env = { PATH: '/usr/bin' };
  assert.strictEqual(ENSURE().lanzarDeFondo({ falta: 'uv', home: casa, stateDir, env, spawn: L.spawn }), true);
  assert.strictEqual(L.hechas.length, 1);
  const { cmd, args, opts, hijo } = L.hechas[0];
  assert.strictEqual(cmd, process.execPath);
  assert.ok(args[0].endsWith(path.join('setup', 'ensure-uv-python.js')) && args.includes('--background'), args.join(' '));
  assert.ok(args.includes(stateDir), 'le dice dónde está el sello');
  assert.strictEqual(opts.detached, true, 'separado de la consola que lo lanzó');
  assert.strictEqual(opts.stdio, 'ignore', 'sin entrada ni salida atadas');
  assert.strictEqual(opts.windowsHide, true);
  assert.strictEqual(opts.cwd, casa, 'corre desde la casa, no desde un repo');
  assert.strictEqual(opts.env, env);
  assert.strictEqual(hijo.soltado, true, 'no se lo espera');
});

test('UvPython_DeFondo_NoSeLanzaEnUnLaboratorioNiApagadoNiDosVecesPorDia', (t) => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ensure-uv-fondo-'));
  t.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  const E = ENSURE();
  const L = lanzador();
  const casa = os.userInfo().homedir;
  const lanzar = (o) => E.lanzarDeFondo({ falta: 'uv', home: casa, stateDir, env: { PATH: '/usr/bin' }, spawn: L.spawn, ...o });
  assert.strictEqual(lanzar({ home: path.join(os.tmpdir(), 'casa-de-prueba') }), false, 'un laboratorio');
  assert.strictEqual(lanzar({ env: { TYCON_NO_UV_CHECK: '1' } }), false, 'sin revisar');
  assert.strictEqual(lanzar({ env: { TYCON_UV_AUTO_INSTALL: '0' } }), false, 'sin instalar solo');
  assert.strictEqual(lanzar({ stateDir: null }), false, 'sin sello no se espacia: no se lanza');
  // ya se intentó hoy: el sello de esa cosa
  fs.writeFileSync(path.join(stateDir, E.SELLO.uv), `${Date.now()}\n`);
  assert.strictEqual(lanzar({}), false, 'uv ya se intentó hoy');
  assert.strictEqual(lanzar({ falta: 'python' }), true, 'Python no');
  // un lanzamiento por día, aunque el intento no deje sello (sin gestor, o con uv fuera del PATH)
  assert.strictEqual(lanzar({ falta: 'python' }), false, 'ya se lanzó hoy');
  assert.strictEqual(L.hechas.length, 1);
  // un lanzador que tira no sale de acá
  const otra = fs.mkdtempSync(path.join(os.tmpdir(), 'ensure-uv-fondo-'));
  t.after(() => fs.rmSync(otra, { recursive: true, force: true }));
  assert.strictEqual(lanzar({ falta: 'python', stateDir: otra, spawn: () => { throw new Error('sin node'); } }), false);
});

test('UvPython_DeFondo_ElProcesoInstalaYDejaLoQueDijoEnSuRegistro', (t) => {
  const m = maquina({ gestores: ['brew'] });
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ensure-uv-fondo-'));
  t.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  const r = ENSURE().deFondo({ env: { PATH: '/usr/bin' }, platform: 'darwin', run: m.run, has: m.has, stateDir });
  assert.strictEqual(r.estado, 'instalado');
  const registro = fs.readFileSync(path.join(stateDir, ENSURE().REGISTRO), 'utf8');
  assert.match(registro, /de fondo, en la actualización/);
  assert.match(registro, /uv instalado|Python 3\.12 instalado/);
  // un fallo también queda dicho, y sale igual
  const mal = maquina({ gestores: ['brew'], instalaBien: false });
  assert.strictEqual(ENSURE().deFondo({ env: { PATH: '/usr/bin' }, platform: 'darwin', run: mal.run, has: mal.has, stateDir, now: () => Date.now() + 2 * 24 * 3600000 }).estado, 'aviso');
  const dicho = fs.readFileSync(path.join(stateDir, ENSURE().REGISTRO), 'utf8');
  assert.match(dicho, /no lo pude instalar solo/);
  // de fondo no se dice lo de la instalación a mano
  assert.match(dicho, /La actualización lo reintenta mañana/);
  assert.doesNotMatch(dicho, /se instaló igual|volvé a instalar el arnés/);
  // el registro tiene tope: pasado, quedan las líneas enteras más nuevas, por bytes aunque haya tildes
  const renglones = Array.from({ length: 2000 }, (_, i) => `línea ${String(i).padStart(4, '0')} con tildes áéíóú y signos ¿¡`);
  fs.writeFileSync(path.join(stateDir, ENSURE().REGISTRO), `${renglones.join('\n')}\n`);
  ENSURE().deFondo({ env: { PATH: '/usr/bin' }, platform: 'darwin', run: mal.run, has: mal.has, stateDir, now: () => Date.now() + 4 * 24 * 3600000 });
  const recortado = fs.readFileSync(path.join(stateDir, ENSURE().REGISTRO), 'utf8');
  assert.ok(Buffer.byteLength(recortado) < ENSURE().REGISTRO_TOPE, `${Buffer.byteLength(recortado)} bytes`);
  assert.match(recortado.split('\n')[0], /^línea \d{4} con tildes áéíóú y signos ¿¡$/, 'empieza en una línea entera');
  assert.ok(recortado.includes('línea 1999'), 'quedan las más nuevas');
  assert.ok(!recortado.includes('línea 0000'), 'se van las más viejas');
});

test('UvPython_DeFondo_UnLanzamientoQueFalla_QuedaEnElRegistro', (t) => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ensure-uv-fondo-'));
  t.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  const r = ENSURE().lanzarDeFondo({ falta: 'uv', home: os.userInfo().homedir, stateDir, env: { PATH: '' }, spawn: () => { throw new Error('sin node'); } });
  assert.strictEqual(r, false);
  assert.match(fs.readFileSync(path.join(stateDir, ENSURE().REGISTRO), 'utf8'), /no pude lanzar la instalación de fondo \(sin node\); lo reintento mañana/);
});

test('UvPython_DeFondo_ElGuionEnUnLaboratorio_SaleSinHacerNada', () => {
  // el proceso de verdad, con una casa de prueba: sale 0, sin correr nada ni escribir en la carpeta del estado
  const { spawnSync } = require('child_process');
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'ensure-uv-lab-'));
  try {
    const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'setup', 'ensure-uv-python.js'), '--background', '--state-dir', casa], { encoding: 'utf8', env: { PATH: '', HOME: casa, USERPROFILE: casa }, timeout: 30000 });
    assert.strictEqual(r.status, 0);
    assert.strictEqual(`${r.stdout}${r.stderr}`, '');
    assert.deepStrictEqual(fs.readdirSync(casa), []);
  } finally { fs.rmSync(casa, { recursive: true, force: true }); }
});
