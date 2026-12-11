'use strict';

/**
 * instinct-observer-call.test.js — el observador local de instintos llama a Ollama por la llamada común
 * (scripts/lib/nightly-call.js, forma local), no por su cuenta (T-669).
 *
 * Lo que no se puede perder:
 *   · Que el pedido salga a la dirección del Ollama de la máquina, con el modelo del observador, su temperatura, el
 *     tope de respuesta y el contexto dimensionado con el prompt (contextoOllama).
 *   · Que una falla de la llamada común tire con su código, para que el observador la anote y salga, y nunca se use una
 *     respuesta a medias.
 *
 * Sin red: `fetch` de prueba. Requerir el observador no lo corre.
 *
 * Uso: node --test scripts/tests/instinct-observer-call.test.js
 */

process.env.TYCON_NIGHTLY_RETRY_WAIT_MS = '0';
delete process.env.TYCON_OLLAMA_URL;
delete process.env.TYCON_OBSERVER_OLLAMA_MODEL;

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const OBSERVER = require(path.join(ROOT, 'scripts', 'instincts', 'instinct-observer.js'));

const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) });
const recorder = (body, status = 200) => {
  const requests = [];
  const fn = async (url, op) => { requests.push({ url, body: JSON.parse(op.body) }); return reply(status, body); };
  return { fn, requests };
};

test('T669b Observer_Ollama_GoesThroughTheCommonCall @t-669', async () => {
  // 🔴 mutación: el observador vuelve a armar su pedido a mano (sin tope de respuesta), o deja de mandar el contexto
  const prompt = 'x'.repeat(30000);
  const rec = recorder({ message: { content: '  - trigger: algo  ' }, done_reason: 'stop' });
  const text = await OBSERVER.callModel(prompt, 'ollama', { fetchImpl: rec.fn });
  assert.strictEqual(text, '- trigger: algo');
  assert.strictEqual(rec.requests.length, 1);
  assert.strictEqual(rec.requests[0].url, 'http://localhost:11434/api/chat');
  const sent = rec.requests[0].body;
  assert.strictEqual(sent.model, 'llama3.2:3b');
  assert.strictEqual(sent.stream, false);
  assert.deepStrictEqual(sent.messages, [{ role: 'user', content: prompt }]);
  assert.deepStrictEqual(sent.options, { temperature: 0.2, num_predict: OBSERVER.OLLAMA_MAX_TOKENS, num_ctx: OBSERVER.contextoOllama(prompt) });
  assert.strictEqual(sent.options.num_ctx, 16384, 'un prompt de 30.000 caracteres pide 16384 de contexto');
});

test('T669c Observer_Ollama_FailureThrowsWithItsCode @t-669', async () => {
  // 🔴 mutación: una respuesta cortada o un Ollama caído devuelven texto vacío en vez de tirar
  const cut = recorder({ message: { content: 'a medias' }, done_reason: 'length' });
  await assert.rejects(OBSERVER.callModel('p', 'ollama', { fetchImpl: cut.fn }), /ollama call failed \(cortada\)/);
  const down = async () => { throw new Error('ECONNREFUSED'); };
  await assert.rejects(OBSERVER.callModel('p', 'ollama', { fetchImpl: down }), /ollama call failed \(red\)/);
});

test('T669d Observer_Ollama_OwnPostHasNoHeadersCut_ButHonorsTheCallCut @t-669', async () => {
  // 🔴 mutación: el observador usa el fetch de Node (corta a los 300 s sin encabezados, aunque la llamada pida 600), o su
  // pedido propio no respeta el corte de la llamada común
  const http = require('http');
  const NC = require(path.join(ROOT, 'scripts', 'lib', 'nightly-call.js'));
  let delayMs = 0;
  const server = http.createServer((req, res) => {
    const parts = [];
    req.on('data', (c) => parts.push(c));
    req.on('end', () => setTimeout(() => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ message: { content: `eco ${JSON.parse(Buffer.concat(parts).toString('utf8')).model}` }, done_reason: 'stop' }));
    }, delayMs));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}`;
  const choice = { access: 'local', provider: 'ollama', model: 'llama3.2:3b', url };
  try {
    const ok = await NC.call({ choice, secretEnv: null, env: {}, prompt: 'p', maxTokens: 10, timeoutMs: 5000, fetchImpl: OBSERVER.postSinCorte });
    assert.deepStrictEqual([ok.ok, ok.texto], [true, 'eco llama3.2:3b']);
    delayMs = 2000;
    const late = await NC.call({ choice, secretEnv: null, env: {}, prompt: 'p', maxTokens: 10, timeoutMs: 200, fetchImpl: OBSERVER.postSinCorte });
    assert.deepStrictEqual(late, { ok: false, fallo: 'tiempo' }, 'el corte de la llamada común manda');
  } finally { server.closeAllConnections(); await new Promise((r) => server.close(r)); }
});

test('T669e Observer_Ollama_DefaultsToItsOwnPost @t-669', async () => {
  // 🔴 mutación: sin un fetch de prueba, callModel vuelve al fetch de Node (el que corta a los 300 s): acá se mira que el
  // pedido que llega al servidor sea el del POST propio: el fetch de Node manda «User-Agent: node», http.request no manda ninguno
  const http = require('http');
  const { spawn } = require('child_process');
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push(String(req.headers['user-agent'] || ''));
    req.resume();
    req.on('end', () => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ message: { content: 'hola' }, done_reason: 'stop' })); });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}`;
  try {
    const script = `require(${JSON.stringify(path.join(ROOT, 'scripts', 'instincts', 'instinct-observer.js'))}).callModel('p', 'ollama').then((t) => process.stdout.write(t), (e) => { process.stdout.write('ERR ' + e.message); })`;
    const child = spawn(process.execPath, ['-e', script], { env: { ...process.env, TYCON_OLLAMA_URL: url, TYCON_NIGHTLY_RETRY_WAIT_MS: '0' }, windowsHide: true });
    let out = '';
    child.stdout.on('data', (c) => { out += c; });
    await new Promise((r) => child.on('close', r));
    assert.strictEqual(out, 'hola');
    assert.strictEqual(seen.length, 1);
    assert.strictEqual(seen[0], '', `el pedido salió por el fetch de Node (User-Agent «${seen[0]}»)`);
  } finally { server.closeAllConnections(); await new Promise((r) => server.close(r)); }
});

test('T669f Observer_Ollama_OwnPostCutsAt50MB_WithoutRetry @t-669 @t-727', async () => {
  // 🔴 mutación: el POST propio junta la respuesta sin tope (el curl de antes cortaba a los 50 MB), o el corte vuelve como
  // falla de red y la llamada común lo reintenta tres veces, o el error no dice la causa
  const http = require('http');
  const { spawn } = require('child_process');
  const chunk = Buffer.alloc(1024 * 1024, 0x20);
  let requests = 0;
  const server = http.createServer((req, res) => {
    requests += 1;
    req.resume();
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'application/json' });
      let sent = 0;
      const pump = () => { while (sent < 52) { sent += 1; if (!res.write(chunk)) { res.once('drain', pump); return; } } res.end(); };
      res.on('error', () => {});
      pump();
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}`;
  try {
    const cut = await OBSERVER.postSinCorte(url, { method: 'POST', body: '{}' });
    assert.deepStrictEqual([cut.ok, cut.status, cut.cortado], [false, 413, true], 'el corte vuelve como un rechazo, no como falla de red');
    requests = 0;
    const script = `require(${JSON.stringify(path.join(ROOT, 'scripts', 'instincts', 'instinct-observer.js'))}).callModel('p', 'ollama').then((t) => process.stdout.write('OK ' + t), (e) => { process.stdout.write('ERR ' + e.message); })`;
    const child = spawn(process.execPath, ['-e', script], { env: { ...process.env, TYCON_OLLAMA_URL: url, TYCON_NIGHTLY_RETRY_WAIT_MS: '0' }, windowsHide: true });
    let out = '';
    child.stdout.on('data', (c) => { out += c; });
    await new Promise((r) => child.on('close', r));
    assert.strictEqual(out, 'ERR ollama call failed (la respuesta pasó 52428800 bytes)');
    assert.strictEqual(requests, 1, 'no se reintenta');
  } finally { server.closeAllConnections(); await new Promise((r) => server.close(r)); }
});

test('T669g Observer_Ollama_EmptyReplyIsNoProposals @t-669 @t-727', async () => {
  // 🔴 mutación: una respuesta vacía del modelo («nada para proponer») hace salir al observador con error, o una
  // respuesta ilegible pasa como vacía
  const empty = recorder({ message: { content: '  ' }, done_reason: 'stop' });
  assert.strictEqual(await OBSERVER.callModel('p', 'ollama', { fetchImpl: empty.fn }), '');
  const reply = (status, text) => ({ ok: status >= 200 && status < 300, status, text: async () => text });
  await assert.rejects(OBSERVER.callModel('p', 'ollama', { fetchImpl: async () => reply(200, '{ roto') }), /ollama call failed \(respuesta_ilegible\)/);
  const cut = recorder({ message: { content: '' }, done_reason: 'length' });
  await assert.rejects(OBSERVER.callModel('p', 'ollama', { fetchImpl: cut.fn }), /ollama call failed/, 'vacía por largo no es «sin propuestas»');
});
