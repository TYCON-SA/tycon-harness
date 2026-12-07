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
      const veUv = estado.uv && (veUvSinPath || /WinGet/.test(String((opts.env || {}).PATH || '')));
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
  const m = maquina({ gestores: ['winget'], veUvSinPath: false });
  const { r } = correr(t, m, { platform: 'win32', env: { PATH: 'C:\\Windows', USERPROFILE: 'C:\\Users\\x', LOCALAPPDATA: 'C:\\Users\\x\\AppData\\Local' } });
  assert.strictEqual(r.estado, 'instalado');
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
  assert.match(ps1, /& node \$uvEnsure \}/);
});
