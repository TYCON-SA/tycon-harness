'use strict';
/**
 * machine-chrome.js — el Google Chrome que ya está en la máquina, para mirar una página sin bajar nada.
 *
 * El Playwright fijado (pinned-playwright.js) hay que instalarlo. Donde no está, como en una máquina que se estrena en
 * cada sesión, sirve el Chrome de la máquina: se le habla por una tubería con su protocolo de depuración, sin abrir un
 * puerto. Arranca sin ventana y con un perfil nuevo, que se borra al cerrar. La página no tiene red, tampoco la de la
 * propia máquina: ve sólo archivos, o lo que le contesta quien la abre.
 *
 * `load()` devuelve lo justo de la forma de Playwright: `chromium.launch({ timeout })`, `newPage({ viewport })` y, de la
 * página, `route`, `goto`, `evaluate`, `screenshot` y `close`. `timeout` es para todo lo que se haga con ese navegador.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const FLAGS = ['--headless', '--remote-debugging-pipe', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars',
  '--disable-extensions', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--password-store=basic',
  '--use-mock-keychain', '--proxy-server=http://127.0.0.1:1', '--proxy-bypass-list=<-loopback>', '--host-resolver-rules=MAP * ~NOTFOUND'];
// las llamadas de video no pasan por el proxy: la página se abre sin esa función
const NO_CALLS = 'delete globalThis.RTCPeerConnection';

/** El programa de Chrome, donde lo deja su instalador en cada sistema, o null. */
function find({ platform = process.platform, env = process.env, exists = fs.existsSync } = {}) {
  const places = {
    darwin: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'],
    win32: [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter(Boolean)
      .map((dir) => path.win32.join(dir, 'Google', 'Chrome', 'Application', 'chrome.exe')),
  }[platform] || ['/usr/bin/google-chrome', '/opt/google/chrome/chrome'];
  return places.find((p) => exists(p)) || null;
}

function open(bin, timeout) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'machine-chrome-'));
  // como administrador, Chrome no arranca con su encierro; en los demás casos queda puesto
  const asRoot = process.getuid && process.getuid() === 0 ? ['--no-sandbox'] : [];
  // sin-tope: lo corta `clock`
  const child = spawn(bin, [...FLAGS, ...asRoot, `--user-data-dir=${profile}`, 'about:blank'], { windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  // con sus hijos: el que dibuja una página que no termina sigue vivo y escribe en el perfil. En Windows mueren con él.
  // Si al grupo no se lo puede cortar, al menos a Chrome: sin su salida, nadie se entera de que terminó
  const kill = () => { try { process.kill(process.platform === 'win32' ? child.pid : -child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); } };
  const [input, output] = child.stdio.slice(3);
  const waiting = new Map();
  const listeners = [];
  let last = 0;
  let rest = '';
  let ended = null;
  const gone = new Promise((ok) => {
    const end = (why) => {
      ended = ended || new Error(why);
      for (const w of waiting.values()) w.no(ended);
      waiting.clear();
      ok();
    };
    child.on('error', (e) => end(`no pude abrir ${bin} (${e.code || e.message})`));
    child.on('exit', (code) => end(`Chrome se cerró solo (salida ${code})`));
  });
  const stop = (why) => { ended = ended || new Error(why); kill(); };
  const clock = setTimeout(() => stop(`la página no terminó en ${Math.round(timeout / 1000)} s`), timeout);
  input.on('error', () => { /* se cerró: lo dice «exit» */ });
  output.on('error', () => { /* igual */ });
  output.setEncoding('utf8').on('data', (text) => {
    const parts = (rest + text).split('\0');
    rest = parts.pop();
    let messages = [];
    try { messages = parts.map((x) => JSON.parse(x)); } catch { stop('Chrome contestó algo que no se entiende'); }
    for (const m of messages) {
      const w = waiting.get(m.id);
      waiting.delete(m.id);
      if (w && m.error) w.no(new Error(m.error.message));
      else if (w) w.ok(m.result);
      else for (const listen of listeners) listen(m);
    }
  });
  const send = (method, params = {}, sessionId = undefined) => new Promise((ok, no) => {
    if (ended) { no(ended); return; }
    waiting.set(++last, { ok, no });
    input.write(`${JSON.stringify({ id: last, method, params, sessionId })}\0`);
  });

  async function newPage({ viewport }) {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const say = (method, params) => send(method, params, sessionId);
    const on = (method, fn) => listeners.push((m) => { if (m.sessionId === sessionId && m.method === method) fn(m.params); });
    await say('Page.enable');
    await say('Page.addScriptToEvaluateOnNewDocument', { source: NO_CALLS });
    const errors = []; // lo que la página no atajó
    on('Runtime.exceptionThrown', ({ exceptionDetails: bad }) => errors.push(bad.text));
    await say('Runtime.enable');
    // un cartel (`alert`) también la deja esperando: se cierra solo
    on('Page.javascriptDialogOpening', () => { say('Page.handleJavaScriptDialog', { accept: false }).catch(() => { /* igual */ }); });
    await say('Emulation.setDeviceMetricsOverride', { ...viewport, deviceScaleFactor: 1, mobile: false });
    return {
      errors,
      // el patrón no se mira: pasa por `handler` todo lo que pide la página
      async route(pattern, handler) {
        on('Fetch.requestPaused', ({ requestId, request, resourceType }) => {
          const r = {
            request: () => ({ url: () => request.url, method: () => request.method, resourceType: () => resourceType.toLowerCase() }),
            continue: () => say('Fetch.continueRequest', { requestId }),
            abort: () => say('Fetch.failRequest', { requestId, errorReason: 'Aborted' }),
            fulfill: ({ status, contentType, body }) => say('Fetch.fulfillRequest', { requestId, responseCode: status, responseHeaders: [{ name: 'Content-Type', value: contentType }], body: Buffer.from(body).toString('base64') }),
          };
          // un pedido sin respuesta deja a la página esperando: si `handler` falla, se niega
          (async () => handler(r))().catch(r.abort).catch(() => { /* la página se cerró con un pedido en curso */ });
        });
        await say('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
      },
      async goto(url) {
        const loaded = new Promise((ok) => { on('Page.loadEventFired', ok); });
        const { errorText } = await say('Page.navigate', { url });
        if (errorText) throw new Error(`no pude abrir la página (${errorText})`);
        await Promise.race([loaded, gone]);
        if (ended) throw ended;
      },
      async evaluate(fn, arg) {
        const { result, exceptionDetails: bad } = await say('Runtime.evaluate', { expression: `(${fn})(${JSON.stringify(arg)})`, returnByValue: true, awaitPromise: true });
        if (bad) throw new Error((bad.exception && bad.exception.description) || bad.text);
        return result.value;
      },
      /** Siempre la página entera. */
      async screenshot({ path: file }) {
        const { cssContentSize: { width, height } } = await say('Page.getLayoutMetrics');
        const { data } = await say('Page.captureScreenshot', { captureBeyondViewport: true, clip: { x: 0, y: 0, width, height, scale: 1 } });
        fs.writeFileSync(file, Buffer.from(data, 'base64'));
      },
      close: () => send('Target.closeTarget', { targetId }),
    };
  }

  async function close() {
    clearTimeout(clock);
    send('Browser.close').catch(() => { /* ya estaba cerrado */ });
    const hard = setTimeout(kill, 5000);
    await gone;
    clearTimeout(hard);
    kill();
    // en Windows el sistema tarda en soltar el perfil; si no se puede, lo borra el barrido de la carpeta temporal
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* queda para el barrido */ }
  }
  // ¿contesta? Si en `ms` no lo hizo, se lo corta
  const answers = (ms) => {
    const late = setTimeout(() => stop('Chrome no contestó al abrirse'), ms);
    return send('Browser.getVersion').then(() => true, () => false).finally(() => clearTimeout(late));
  };
  return { newPage, close, answers };
}

/** En una máquina de Windows recién hecha, la primera vez que se abre no contesta nunca y las siguientes sí: se abre otra vez. */
async function launch(bin, { timeout = 60000 } = {}) {
  const start = Date.now();
  const first = open(bin, timeout);
  if (await first.answers(Math.min(20000, timeout / 2))) return first;
  await first.close();
  return open(bin, Math.max(1000, timeout - (Date.now() - start)));
}

/** Lo que maneja al Chrome de `bin`, o null si en la máquina no hay uno. */
const load = ({ bin = find() } = {}) => (bin ? { chromium: { launch: (options) => launch(bin, options) } } : null);

module.exports = { find, load };
