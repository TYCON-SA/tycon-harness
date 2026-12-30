#!/usr/bin/env node
'use strict';
// machine-chrome.test.js — el Google Chrome que ya está en la máquina, manejado sin bajar nada (scripts/lib/machine-chrome.js).
//
// Por qué existe: el arnés mira las maquetas con su Playwright fijado, que hay que instalar. En una máquina que se estrena
// en cada sesión no está, y la maqueta no se podía mirar aunque la máquina trajera un Chrome.
//
// Lo que no se puede perder:
//   · encuentra Chrome en su lugar de siempre en Linux, macOS y Windows, y sin Chrome dice null (T1, T2);
//   · abre una página, la lee y la captura entera, con un perfil nuevo que se borra al cerrar (T3);
//   · la página no sale a la red, tampoco a la de la propia máquina, por ningún camino (T4);
//   · una página que no termina nunca, o un Chrome que no arranca, dan un error con su motivo: no cuelgan (T5, T6).
// Las que abren Chrome se saltean con constancia donde no está.
//
// Correr: node --test scripts/tests/machine-chrome.test.js < /dev/null
require('../../skills/tycon-pipeline/scripts/tests/lib/own-tmp.js');
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('child_process');
const dgram = require('dgram');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const MC = require('../lib/machine-chrome.js');

const NO_CHROME = !MC.find() && 'en esta máquina no está Google Chrome';
const REAL = { skip: NO_CHROME, timeout: 120000 };
const VIEW = { viewport: { width: 800, height: 600 } };
const profiles = () => fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('machine-chrome-'));

function page(name, html) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pagina-')), name);
  fs.writeFileSync(file, `<!doctype html><meta charset="utf-8">${html}`);
  return pathToFileURL(file).href;
}

test('T1 MachineChrome_Find_EachPlatform — lo encuentra donde lo deja su instalador en cada sistema', () => {
  const only = (place) => (p) => p === place;
  const linux = '/usr/bin/google-chrome';
  const mac = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const windows = 'C:\\Users\\Prueba\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe';
  assert.strictEqual(MC.find({ platform: 'linux', env: {}, exists: only(linux) }), linux);
  assert.strictEqual(MC.find({ platform: 'darwin', env: {}, exists: only(mac) }), mac);
  const env = { ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)', LOCALAPPDATA: 'C:\\Users\\Prueba\\AppData\\Local' };
  assert.strictEqual(MC.find({ platform: 'win32', env, exists: only(windows) }), windows);
  assert.strictEqual(MC.find({ platform: 'win32', env, exists: () => true }), 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe');
});

test('T2 MachineChrome_NotInstalled_Null — sin Chrome no hay con qué abrir, y no se inventa uno', () => {
  for (const platform of ['linux', 'darwin', 'win32']) assert.strictEqual(MC.find({ platform, env: {}, exists: () => false }), null);
  assert.strictEqual(MC.load({ bin: null }), null);
});

test('T3 MachineChrome_OpensReadsAndShoots — lee lo que se ve, captura la página entera y no deja su perfil', REAL, async () => {
  const before = profiles();
  const browser = await MC.load().chromium.launch({ headless: true });
  try {
    const p = await browser.newPage(VIEW);
    await p.goto(page('con espacio #1.html', '<body style="margin:0"><p id="t">Medialuna ñandú</p><div style="height:1500px"></div><script>document.title = "corrió"</script>'));
    const seen = await p.evaluate((extra) => [globalThis.document.getElementById('t').textContent, globalThis.document.title, globalThis.innerWidth, extra], 'dato');
    assert.deepStrictEqual(seen, ['Medialuna ñandú', 'corrió', 800, 'dato']);
    const shot = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'captura-')), 'entera.png');
    await p.screenshot({ path: shot, fullPage: true });
    const png = fs.readFileSync(shot);
    assert.strictEqual(png.readUInt32BE(16), 800, 'el ancho de la ventana');
    assert.ok(png.readUInt32BE(20) >= 1500, 'la captura es de la página entera, no de la ventana');
    await assert.rejects(p.evaluate(() => { throw new Error('falla de la página'); }), /falla de la página/);
    await p.close();
    assert.ok(profiles().length > before.length, 'mientras está abierto hay un perfil suyo');
  } finally { await browser.close(); }
  assert.deepStrictEqual(profiles(), before, 'el perfil se borra al cerrar');
});

test('T4 MachineChrome_NoNetwork — la página intenta salir de siete maneras y no llega nada', REAL, async () => {
  const hits = [];
  const server = http.createServer((q, s) => { hits.push(q.url); s.end('ok'); });
  server.on('upgrade', (q, s) => { hits.push(q.url); s.destroy(); });
  await new Promise((ok) => { server.listen(0, '127.0.0.1', ok); });
  // las llamadas de video van por otra vía, sin pasar por el proxy
  const calls = dgram.createSocket('udp4').on('message', () => hits.push('llamada'));
  await new Promise((ok) => { calls.bind(0, '127.0.0.1', ok); });
  const at = `127.0.0.1:${server.address().port}`;
  const browser = await MC.load().chromium.launch();
  try {
    const p = await browser.newPage(VIEW);
    await p.goto(page('sale.html', `<p id="t">Se lee igual</p><img src="http://${at}/img"><iframe src="http://localhost:${server.address().port}/marco"></iframe><script>
      window.tries = [];
      const note = (n) => (e) => window.tries.push(n + ':' + (e && e.type || 'error'));
      window.all = Promise.all([
        fetch('http://${at}/fetch').then(() => window.tries.push('fetch:SALIO'), note('fetch')),
        new Promise((ok) => { const w = new WebSocket('ws://${at}/socket'); w.onopen = () => { window.tries.push('socket:SALIO'); ok(); }; w.onerror = (e) => { note('socket')(e); ok(); }; }),
      ]);
      navigator.sendBeacon('http://${at}/aviso', 'x');
      window.open('http://${at}/ventana');
      try {
        const call = new RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:${calls.address().port}' }] });
        call.createDataChannel('x');
        window.all = window.all.then(() => call.createOffer()).then((o) => call.setLocalDescription(o)).then(() => new Promise((ok) => setTimeout(ok, 1500)));
      } catch (e) { window.tries.push('llamada:sin función'); }
    </script>`));
    const tries = await p.evaluate(async () => { await globalThis.all; return [globalThis.document.getElementById('t').textContent, ...globalThis.tries.sort()]; });
    // la página lo intentó de verdad: sin esto, «no llegó nada» no probaría nada
    assert.deepStrictEqual(tries, ['Se lee igual', 'fetch:error', 'llamada:sin función', 'socket:error']);
    assert.deepStrictEqual(hits, [], 'algo llegó al servidor');
  } finally { await browser.close(); }
  await fetch(`http://${at}/prueba`);
  assert.deepStrictEqual(hits, ['/prueba'], 'el servidor sí contesta a quien llega');
  server.close();
  calls.close();
});

// 🔴 Falla con: una página que queda esperando un pedido que nadie contestó, o que alguien cierre su cartel
test('T7 MachineChrome_AnswersTheRequests — contesta quien la abre, sin red; un cartel o una respuesta que falla no la cuelgan', { ...REAL, timeout: 60000 }, async () => {
  const browser = await MC.load().chromium.launch({ timeout: 20000 });
  try {
    const p = await browser.newPage(VIEW);
    const asked = [];
    await p.route('**/*', (route) => {
      const r = route.request();
      const name = new URL(r.url()).pathname;
      asked.push(`${r.method()} ${r.resourceType()} ${name}`);
      if (name === '/falla') throw new Error('quien contesta falló');
      if (name === '/dato.json') return route.fulfill({ status: 200, contentType: 'application/json', body: Buffer.from('{"que":"ñandú"}') });
      if (name !== '/') return route.fulfill({ status: 404, contentType: 'text/plain', body: '' });
      return route.fulfill({ status: 200, contentType: 'text/html', body: `<!doctype html><meta charset="utf-8"><script>
        alert('hola');
        window.got = Promise.all([fetch('/dato.json').then((x) => x.json()), fetch('/nada').then((x) => x.status), fetch('/falla', { method: 'POST' }).catch(() => 'negado')]);
      </script>` });
    });
    await p.goto('https://page.invalid/');
    assert.deepStrictEqual(await p.evaluate(() => globalThis.got), [{ que: 'ñandú' }, 404, 'negado']);
    // un `fetch` lo llama «xhr» o «fetch» según la versión de Chrome
    assert.deepStrictEqual(asked.filter((x) => !/favicon/.test(x)).map((x) => x.replace(/ (xhr|fetch) /, ' dato ')).sort(), ['GET dato /dato.json', 'GET dato /nada', 'GET document /', 'POST dato /falla']);
  } finally { await browser.close(); }
});

test('T5 MachineChrome_NeverEnds_Timeout — una página que no termina se corta con su motivo y no deja nada corriendo', REAL, async () => {
  const before = profiles();
  const browser = await MC.load().chromium.launch({ timeout: 10000 });
  const p = await browser.newPage(VIEW);
  await assert.rejects(p.goto(page('sinfin.html', '<p>x</p><script>while (true) {}</script>')), /no terminó en 10 s/);
  await assert.rejects(p.evaluate(() => 1), /no terminó en 10 s/, 'después del corte tampoco queda esperando');
  await browser.close();
  assert.deepStrictEqual(profiles(), before);
  // ni Chrome ni sus hijos: todos llevan en su línea la carpeta de este archivo de prueba. En Windows no hay `pgrep`; ahí
  // lo dice el perfil borrado, que con un proceso vivo no se deja borrar
  const alive = spawnSync('pgrep', ['-f', `user-data-dir=${os.tmpdir()}`], { encoding: 'utf8', timeout: 10000 });
  if (!alive.error) assert.strictEqual(alive.stdout.trim(), '', 'quedó algo corriendo');
});

// 🔴 Falla con: en una máquina de Windows recién hecha, la primera vez que se abre Chrome no contesta nunca y las
// siguientes sí. Acá lo hace un guion que la primera vez se queda quieto
test('T8 MachineChrome_FirstTimeHangs_OpensAgain — si no contesta al abrirse, se lo corta y se abre otra vez', { ...REAL, skip: NO_CHROME || (process.platform === 'win32' && 'un guion no se lanza como programa') }, async () => {
  const before = profiles();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'primera-'));
  const bin = path.join(dir, 'chrome');
  fs.writeFileSync(bin, `#!/bin/sh\nif [ ! -f '${dir}/ya' ]; then touch '${dir}/ya'; exec sleep 300; fi\nexec '${MC.find()}' "$@"\n`, { mode: 0o755 });
  const browser = await MC.load({ bin }).chromium.launch({ timeout: 16000 });
  try {
    const p = await browser.newPage(VIEW);
    assert.strictEqual(await p.evaluate(() => 1 + 1), 2);
  } finally { await browser.close(); }
  assert.deepStrictEqual(profiles(), before, 'tampoco queda el perfil del que se cortó');
});

test('T6 MachineChrome_DoesNotStart_SaysWhy — un programa que no es Chrome, que no está o que contesta cualquier cosa da error en vez de esperar', { timeout: 60000 }, async () => {
  const before = profiles();
  // hace de Chrome que contesta algo ilegible. En Windows un guion no se lanza como programa: ahí quedan los otros dos
  const noise = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ruido-')), 'chrome');
  fs.writeFileSync(noise, `#!${process.execPath}\nrequire('fs').writeSync(4, 'esto no es un mensaje\\0');\nsetInterval(() => {}, 1000);\n`, { mode: 0o755 });
  const others = process.platform === 'win32' ? [] : [[noise, /no se entiende/]];
  for (const [bin, why] of [...others, [process.execPath, /se cerró/],[path.join(__dirname, 'no-existe', 'chrome'), /no pude abrir/]]) {
    const browser = await MC.load({ bin }).chromium.launch();
    await assert.rejects(browser.newPage(VIEW), why);
    await browser.close();
  }
  assert.deepStrictEqual(profiles(), before);
});
