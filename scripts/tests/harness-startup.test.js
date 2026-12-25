'use strict';
/**
 * harness-startup.test.js — el hook de arranque de Codex lanza su respaldo de PowerShell de forma que corra en Windows.
 *
 * POR QUÉ. Cuando la copia fija de arranque no arranca, el hook lanza de fondo el respaldo `bootstrap-fallback.ps1`
 * (y, sin copia fija, el aplicador `install-tycon-hooks.ps1`). Lanzado como pwsh desprendido, el guion no llega a
 * correr; sin desprender, lo corta la salida del hook. Por `cmd /c start "" /b pwsh …` corre siempre.
 *
 * QUÉ FIJA
 *   · una ruta común va por cmd (el de ComSpec), con `start "" /b "<pwsh del PATH>" -NoProfile -ExecutionPolicy Bypass
 *     -File`, la ruta entre comillas, sin que Node vuelva a citar la línea, desprendido y con la ventana oculta;
 *   · sin pwsh en el PATH no va por cmd (`start` abriría un diálogo): pwsh directo, que falla callado;
 *   · sin ComSpec, `cmd.exe`;
 *   · una ruta con `%` o comilla doble no va por cmd (la leería como variable o cortaría el comando): pwsh directo;
 *   · en un Windows de verdad, un node que lanza así un .ps1 y sale enseguida deja que el guion corra.
 *
 * Correr:   node scripts/tests/harness-startup.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const HOOK = path.resolve(__dirname, '..', 'hooks', 'harness-startup.js');
const { pwshLaunch } = require(HOOK);
const ON_WINDOWS = process.platform === 'win32';
const PWSH = 'C:\\Program Files\\PowerShell\\7\\pwsh.exe';
const conPwsh = (p) => String(p).toLowerCase() === PWSH.toLowerCase();

test('T1 PwshLaunch_PorCmdStart — una ruta común va por cmd start, desprendida y sin volver a citar', () => {
  const file = 'C:\\Users\\Dev Uno\\.tycon\\state\\harness\\bootstrap-fallback.ps1';
  const env = { ComSpec: 'C:\\Windows\\System32\\cmd.exe', Path: 'C:\\Windows\\System32;"C:\\Program Files\\PowerShell\\7"' };
  const [bin, args, opts] = pwshLaunch(file, env, conPwsh);
  assert.strictEqual(bin, env.ComSpec);
  assert.deepStrictEqual(args, [`/d /s /c "start "" /b "${PWSH}" -NoProfile -ExecutionPolicy Bypass -File "${file}""`]);
  assert.strictEqual(opts.windowsVerbatimArguments, true, 'la línea va tal cual a cmd');
  assert.strictEqual(opts.detached, true);
  assert.strictEqual(opts.windowsHide, true);
  assert.strictEqual(opts.stdio, 'ignore');
  assert.strictEqual(opts.env, env);
});

test('T2 PwshLaunch_SinComSpec — sin ComSpec en el entorno, cmd.exe', () => {
  const [bin] = pwshLaunch('C:\\x\\f.ps1', { PATH: 'C:\\Program Files\\PowerShell\\7' }, conPwsh);
  assert.strictEqual(bin, 'cmd.exe');
});

test('T2b PwshLaunch_SinPwshEnElPath — sin pwsh en el PATH no va por cmd start: pwsh directo, que falla callado', () => {
  const [bin, args] = pwshLaunch('C:\\x\\f.ps1', { Path: 'C:\\Windows\\System32', ComSpec: 'cmd.exe' }, conPwsh);
  assert.strictEqual(bin, 'pwsh');
  assert.deepStrictEqual(args, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'C:\\x\\f.ps1']);
});

test('T3 PwshLaunch_RutaQueCmdLeeriaMal — con % o comilla doble, pwsh directo', () => {
  for (const file of ['C:\\a%USERNAME%\\f.ps1', 'C:\\a"b\\f.ps1']) {
    const [bin, args, opts] = pwshLaunch(file, { Path: 'C:\\Program Files\\PowerShell\\7' }, conPwsh);
    assert.strictEqual(bin, 'pwsh', file);
    assert.deepStrictEqual(args, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file]);
    assert.ok(!opts.windowsVerbatimArguments, file);
  }
});

test('T4 PwshLaunch_RealWindows — un node que lanza el .ps1 y sale enseguida deja que el guion corra', { skip: !ON_WINDOWS && 'sólo en un Windows de verdad' }, () => {
  if (spawnSync('pwsh', ['-NoProfile', '-Command', 'exit 0'], { windowsHide: true }).status !== 0) return;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-startup-'));
  const espera = new Int32Array(new SharedArrayBuffer(4));
  try {
    const ps1 = path.join(dir, 'respaldo.ps1');
    fs.writeFileSync(ps1, 'Set-Content -Path (Join-Path $PSScriptRoot "marca.txt") -Value corrido\n');
    const lanzador = [
      "const { spawn } = require('child_process');",
      `const { pwshLaunch } = require(${JSON.stringify(HOOK)});`,
      `const [bin, args, opts] = pwshLaunch(${JSON.stringify(ps1)}, process.env);`,
      'const c = spawn(bin, args, opts); c.on("error", () => {}); c.unref(); process.exit(0);',
    ].join('\n');
    const r = spawnSync(process.execPath, ['-e', lanzador], { windowsHide: true });
    assert.strictEqual(r.status, 0);
    const marca = path.join(dir, 'marca.txt');
    for (let i = 0; i < 300 && !fs.existsSync(marca); i++) Atomics.wait(espera, 0, 0, 100);
    assert.ok(fs.existsSync(marca), 'el respaldo corrió después de que el lanzador salió');
  } finally {
    // la marca aparece con PowerShell todavía cerrando, que tiene tomada la carpeta: se reintenta hasta 20 s, y si al
    // final sigue sin dejarse borrar, el error sale
    for (let i = 1; ; i++) {
      try { fs.rmSync(dir, { recursive: true, force: true }); break; } catch (e) { if (i >= 100) throw e; }
      Atomics.wait(espera, 0, 0, 200);
    }
  }
});

test('T5 Familia_NingunPwshDesprendido — ningún guion del arnés lanza pwsh o powershell desprendido', () => {
  // En Windows un programa de consola lanzado desprendido queda sin consola y no corre (lo mismo que cuenta
  // scripts/setup/harness/detach.js para node). Un .ps1 de fondo va por pwshLaunch.
  const raiz = path.resolve(__dirname, '..', '..');
  const malos = [];
  const recorrer = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (!['node_modules', 'tests', '.git'].includes(e.name)) recorrer(p); continue; }
      if (!/\.(c|m)?js$/.test(e.name)) continue;
      const texto = fs.readFileSync(p, 'utf8');
      // spawn con pwsh y desprendido, o una función que desprende (detach…) llamada con pwsh
      const directo = /\bspawn\w*\(\s*['"](?:pwsh|powershell)(?:\.exe)?['"][^;]*?detached:\s*true/;
      const porAyudante = /\b\w*detach\w*\(\s*[^;]*?['"](?:pwsh|powershell)(?:\.exe)?['"]/i;
      if (directo.test(texto) || porAyudante.test(texto)) malos.push(path.relative(raiz, p));
    }
  };
  for (const d of ['scripts', 'skills']) if (fs.existsSync(path.join(raiz, d))) recorrer(path.join(raiz, d));
  assert.deepStrictEqual(malos, [], 'lanzan pwsh desprendido; usá pwshLaunch de scripts/hooks/harness-startup.js');
});
