#!/usr/bin/env node
'use strict';
/**
 * fake-tool.js — que Node pueda lanzar en Windows la herramienta falsa de una prueba (`az`, `gh`, `sqlcmd`, `npm`,
 * `engram`, `claude`…), igual que lanza la de verdad.
 *
 * ── POR QUÉ EXISTE ──────────────────────────────────────────────────────────────────────────────────────────────
 * Las pruebas imitan una herramienta con un guion de sh sin extensión. En Mac y Linux, Node lo lanza por su `#!`. En
 * Windows no: `spawnSync('sqlcmd')` y `spawnSync('C:\…\sqlcmd')` buscan sólo `sqlcmd.com` y `sqlcmd.exe` (el guion sin
 * extensión no lo prueban: ENOENT), y un guion con extensión (`doble.sh`) no es un programa (EFTYPE). Un `.cmd` al lado
 * tampoco sirve: desde Node 18.20.2 / 20.12.2, lanzar un `.cmd` sin shell sale con EINVAL. La herramienta de verdad es
 * un `.exe` (o la lanza el arnés por su `.cmd` con el bash de Git): la falsa tiene que ser un `.exe` también.
 *
 * ── QUÉ HACE ────────────────────────────────────────────────────────────────────────────────────────────────────
 * En Windows deja al lado del guion `<guion>.exe` (y, en la misma carpeta, el guion intermedio
 * `fake-tool-trampoline.sh`): un lanzador que corre ese guion con el bash de Git, con los mismos
 * argumentos (la línea de comando tal como llegó), la misma entrada y salida, y sale con su código. Lo que el guion
 * hace, anota o contesta no cambia. Un guion con `#!` corre por su `#!` (sh, bash o node); sin `#!`, con bash.
 * El lanzador se compila una vez por proceso, en una carpeta temporal que se borra al salir, con el compilador de C#
 * que trae Windows (.NET Framework 4, `%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe`), con la ruta del
 * bash de Git escrita adentro.
 * Fuera de Windows no hace nada: el guion ya se lanza solo.
 *
 * ── CÓMO SE USA ─────────────────────────────────────────────────────────────────────────────────────────────────
 *   Node:  const { fakeTool, windowsShim } = require('./lib/fake-tool.js');
 *          fakeTool(dir, 'az', '#!/bin/sh\n…')   escribe el guion (modo 755) y, en Windows, su `.exe`; devuelve la ruta
 *          windowsShim(rutaDeUnGuion)           sólo el `.exe` de un guion que ya existe
 *   bash:  node scripts/tests/lib/fake-tool.js shim <guion>…
 * Un guion que la prueba borra para simular «no está instalado» se borra con su `.exe` (`removeFakeTool`): si queda el
 * `.exe`, Windows lo sigue encontrando.
 * Si no hay bash de Git o compilador, `windowsShim` tira con el motivo: la prueba no mide, y lo dice.
 *
 * SALIDAS (a mano): 0 hecho (o nada que hacer fuera de Windows) · 1 no pudo · 2 uso.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const IS_WIN = process.platform === 'win32';

// El guion intermedio: corre el guion falso por su `#!`, o con bash si no tiene. La ruta va como argumento, nunca
// dentro de un texto entre comillas: así no depende de cómo lee las comillas el bash de Git.
const TRAMPOLINE = [
  's=$1; shift',
  'first=',
  'IFS= read -r -n 2 first < "$s" || true',
  'if [ "$first" = \'#!\' ]; then exec "$s" "$@"; fi',
  'exec bash "$s" "$@"',
  '',
].join('\n');
const TRAMPOLINE_NAME = 'fake-tool-trampoline.sh';

// El lanzador. Vuelve a escribir cada argumento SIEMPRE entre comillas dobles: el bash de Git, cuando lo lanza un programa
// de Windows, expande lo que llega sin comillas (`@archivo` por el contenido del archivo, `{a,b}`, `*`) y toma el
// apóstrofo como comilla; Node deja sin comillas todo argumento sin espacios. Las barras invertidas siguen la regla de
// Windows: sólo se duplican las que van delante de una comilla o al final.
// El guion intermedio lo busca al lado de sí mismo (TRAMPOLINE_NAME): la carpeta donde se compiló se borra al terminar
// el proceso que lo armó, y el `.exe` copiado se sigue usando después (el modo `shim` de un .sh).
function shimSource(bash) {
  const lit = (s) => '@"' + s.replace(/"/g, '""') + '"';
  return `using System;
using System.Diagnostics;
using System.IO;
using System.Text;
static class FakeToolShim {
  const string Bash = ${lit(bash)};
  static int Main() {
    string self = System.Reflection.Assembly.GetEntryAssembly().Location;
    if (!self.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) { Console.Error.WriteLine("fake-tool: no termina en .exe: " + self); return 127; }
    string script = self.Substring(0, self.Length - 4);
    if (!File.Exists(script)) { Console.Error.WriteLine("fake-tool: no está el guion " + script); return 127; }
    string Trampoline = Path.Combine(Path.GetDirectoryName(self), ${lit(TRAMPOLINE_NAME)});
    if (!File.Exists(Trampoline)) { Console.Error.WriteLine("fake-tool: no está el guion intermedio " + Trampoline); return 127; }
    string[] argv = Environment.GetCommandLineArgs();
    StringBuilder rest = new StringBuilder();
    for (int k = 1; k < argv.Length; k++) rest.Append(' ').Append(Quote(argv[k]));
    ProcessStartInfo psi = new ProcessStartInfo(Bash, Quote(Trampoline.Replace('\\\\', '/')) + " " + Quote(script.Replace('\\\\', '/')) + rest.ToString());
    psi.UseShellExecute = false;
    try {
      using (Process p = Process.Start(psi)) { p.WaitForExit(); return p.ExitCode; }
    } catch (Exception e) { Console.Error.WriteLine("fake-tool: no pude lanzar " + Bash + ": " + e.Message); return 127; }
  }
  static string Quote(string a) {
    StringBuilder sb = new StringBuilder("\\"");
    int bs = 0;
    foreach (char c in a) {
      if (c == '\\\\') { bs++; continue; }
      if (c == '"') { sb.Append('\\\\', bs * 2 + 1).Append('"'); bs = 0; continue; }
      sb.Append('\\\\', bs).Append(c); bs = 0;
    }
    return sb.Append('\\\\', bs * 2).Append('"').ToString();
  }
}
`;
}

/** El compilador de C# del .NET Framework de Windows, o `null`. */
function findCsc(env = process.env) {
  const win = env.WINDIR || env.windir || env.SystemRoot || 'C:\\Windows';
  for (const fw of ['Framework64', 'Framework']) {
    const p = path.win32.join(win, 'Microsoft.NET', fw, 'v4.0.30319', 'csc.exe');
    if (fs.existsSync(p)) return p;
  }
  return null;
}

let built = null;

/**
 * El lanzador compilado: una vez por proceso, en una carpeta propia de la temporal que se borra cuando el proceso
 * termina. Cada `.exe` que se deja al lado de un guion es una copia, así que borrarla no rompe nada. Una carpeta
 * compartida entre procesos quedaba en la temporal de la suite, y la suite salía en rojo por dejarla.
 * Tira con el motivo si no puede.
 */
function shimExe() {
  if (built && fs.existsSync(built.exe)) return built.exe;
  const found = require('../../lib/git-bash.js').findGitBash();
  if (!found || !found.path) throw new Error(`fake-tool: sin el bash de Git (${(found && found.reason) || 'sin motivo'})`);
  const csc = findCsc();
  if (!csc) throw new Error('fake-tool: sin el compilador de C# de Windows (Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe)');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-tool-shim-'));
  if (!built) process.on('exit', () => { if (built) fs.rmSync(built.dir, { recursive: true, force: true }); });
  built = { dir, exe: path.join(dir, 'fake-tool-shim.exe') };
  fs.writeFileSync(path.join(dir, 'shim.cs'), shimSource(found.path));
  try {
    execFileSync(csc, ['/nologo', '/target:exe', `/out:${built.exe}`, path.join(dir, 'shim.cs')], { stdio: 'pipe', windowsHide: true, timeout: 120000 });
  } catch (e) {
    throw new Error(`fake-tool: el compilador de C# no armó el lanzador: ${String((e.stdout || '') + (e.stderr || '') || e.message).trim().split('\n').slice(0, 3).join(' · ')}`);
  }
  return built.exe;
}

/** En Windows, deja `<guion>.exe` al lado del guion y devuelve su ruta; fuera de Windows, `null`. */
function windowsShim(script, opts = {}) {
  const windows = opts.platform ? opts.platform === 'win32' : IS_WIN;
  if (!windows) return null;
  if (!fs.existsSync(script)) throw new Error(`fake-tool: no está el guion ${script}`);
  const target = `${script}.exe`;
  fs.copyFileSync(shimExe(), target);
  // sólo si falta: reescribirlo mientras otro doble de la misma carpeta corre se lo dejaría a medio leer
  const trampoline = path.join(path.dirname(script), TRAMPOLINE_NAME);
  if (!fs.existsSync(trampoline)) fs.writeFileSync(trampoline, TRAMPOLINE);
  return target;
}

/** Escribe el guion falso `<dir>/<name>` con modo 755 y, en Windows, su `.exe`. Devuelve la ruta del guion. */
function fakeTool(dir, name, body) {
  fs.mkdirSync(dir, { recursive: true });
  const script = path.join(dir, name);
  fs.writeFileSync(script, body, { mode: 0o755 });
  fs.chmodSync(script, 0o755);
  windowsShim(script);
  return script;
}

/**
 * Borra ya la carpeta donde se compiló el lanzador, sin esperar a que el proceso termine: los `.exe` copiados siguen
 * andando, y si después hace falta otro se compila de nuevo. Para quien mira su carpeta temporal con el proceso vivo, o
 * puede terminar cortado. Fuera de Windows no hay nada que borrar.
 */
function releaseShim() {
  if (built) fs.rmSync(built.dir, { recursive: true, force: true });
}

/** Borra el guion falso y su `.exe` (para simular que la herramienta no está instalada). */
function removeFakeTool(script) {
  for (const p of [script, `${script}.exe`]) fs.rmSync(p, { force: true });
}

module.exports = { fakeTool, windowsShim, releaseShim, removeFakeTool, findCsc, shimSource, TRAMPOLINE };

if (require.main === module) {
  const [cmd, ...files] = process.argv.slice(2);
  if (cmd !== 'shim' || !files.length) { console.error('uso: node fake-tool.js shim <guion>…'); process.exit(2); }
  try { for (const f of files) windowsShim(path.resolve(f)); } catch (e) { console.error(e.message); process.exit(1); }
}
