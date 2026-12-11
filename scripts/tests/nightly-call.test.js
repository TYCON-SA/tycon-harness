'use strict';

/**
 * nightly-call.test.js — la llamada única al modelo de la noche (scripts/lib/nightly-call.js).
 *
 * Lo que no se puede perder:
 *   · Que cada combinación de la elección del equipo (forma, proveedor y modelo) llame como pide su proveedor, y que las
 *     que no existen o todavía no se hacen no llamen a nada.
 *   · Que la llave no salga nunca: ni en la respuesta, ni en el error, ni en la línea de comandos de la CLI.
 *   · Que la CLI de la suscripción reciba sólo un ambiente de lista blanca, sin las otras llaves de la máquina.
 *   · Que un fallo sea un código de la lista cerrada, nunca el texto del proveedor.
 *
 * Sin red ni procesos: `fetch` y `spawnSync` de prueba. Los reintentos esperan 0 ms (`TYCON_NIGHTLY_RETRY_WAIT_MS`), salvo
 * la prueba que mide las esperas, que las anota sin esperar.
 *
 * Uso: node --test scripts/tests/nightly-call.test.js
 */

process.env.TYCON_NIGHTLY_RETRY_WAIT_MS = '0';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const RAIZ = path.resolve(__dirname, '..', '..');
const NC = require(path.join(RAIZ, 'scripts', 'lib', 'nightly-call.js'));

const LLAVE = 's3cr3t-de-prueba';
const VAR = 'NIGHTLY_MODEL_KEY';
const ENV = { [VAR]: LLAVE };

const anthropicApi = { access: 'api_key', provider: 'anthropic', model: 'haiku' };
const anthropicSub = { access: 'subscription', provider: 'anthropic', model: 'haiku' };
const openaiApi = { access: 'api_key', provider: 'openai', model: 'gpt-5-mini' };
const ollamaCloud = { access: 'api_key', provider: 'ollama', model: 'gemma4:31b-cloud' };
const ollamaLocal = { access: 'local', provider: 'ollama', model: 'gemma4:31b-cloud' };

function respuesta(status, cuerpo) {
  return { ok: status >= 200 && status < 300, status, text: async () => (typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo)) };
}
const anota = (cuerpo, status = 200) => {
  const pedidos = [];
  const fn = async (url, op) => { pedidos.push({ url, op, body: op && op.body ? JSON.parse(op.body) : null }); return respuesta(status, cuerpo); };
  return { fn, pedidos };
};
const sinLlamar = () => { throw new Error('no tenía que llamar'); };
const nuncaLanza = () => { throw new Error('no tenía que lanzar un proceso'); };

test('T1 NightlyCall_AnthropicApiKey_PostsToMessagesWithApiId @story-4.15 @ac-1', async () => {
  const f = anota({ content: [{ type: 'text', text: 'hola ' }, { type: 'tool_use' }, { type: 'text', text: 'mundo' }], usage: { input_tokens: 11, output_tokens: 4 }, stop_reason: 'end_turn' });
  const r = await NC.call({ choice: anthropicApi, secretEnv: VAR, env: ENV, prompt: 'p', maxTokens: 300, temperature: 0.2, fetchImpl: f.fn, spawnSync: nuncaLanza });
  assert.deepStrictEqual(r, { ok: true, texto: 'hola mundo', tokens: { entrada: 11, salida: 4 } });
  const [p] = f.pedidos;
  assert.strictEqual(p.url, 'https://api.anthropic.com/v1/messages');
  assert.strictEqual(p.op.headers['x-api-key'], LLAVE);
  assert.strictEqual(p.op.headers['anthropic-version'], '2023-06-01');
  assert.strictEqual(p.body.model, 'claude-haiku-5-5', 'el apodo va como el identificador de la tabla');
  assert.strictEqual(p.body.max_tokens, 300);
  assert.strictEqual(p.body.temperature, 0.2);
  assert.deepStrictEqual(p.body.messages, [{ role: 'user', content: 'p' }]);
});

test('T2 NightlyCall_AnthropicApiKey_NoUsage_TokensNull @story-4.15 @ac-1', async () => {
  const f = anota({ content: [{ type: 'text', text: 'ok' }] });
  const r = await NC.call({ choice: anthropicApi, secretEnv: VAR, env: ENV, prompt: 'p', maxTokens: 10, fetchImpl: f.fn });
  assert.deepStrictEqual(r, { ok: true, texto: 'ok', tokens: null });
  assert.ok(!('temperature' in f.pedidos[0].body), 'sin temperatura pedida, no se manda');
});

test('T3 NightlyCall_ApiKey_NoMaxTokens_NoRequest @story-4.15 @ac-1', async () => {
  for (const choice of [anthropicApi, openaiApi]) {
    const r = await NC.call({ choice, secretEnv: VAR, env: ENV, prompt: 'p', fetchImpl: sinLlamar });
    assert.deepStrictEqual(r, { ok: false, fallo: 'sin_tope' }, choice.provider);
  }
});

test('R7 NightlyCall_Ollama_AsksTheCap @story-4.15 @ac-4 @ac-19 — decisión del dueño: Ollama lleva tope de respuesta', async () => {
  // con llave (Ollama Cloud) y local: el tope va como options.num_predict, igual que max_tokens en las demás
  for (const choice of [ollamaCloud, ollamaLocal]) {
    const f = anota({ message: { content: 'ok' } });
    const r = await NC.call({ choice, secretEnv: choice.access === 'local' ? null : VAR, env: ENV, prompt: 'p', maxTokens: 300, temperature: 0.2, fetchImpl: f.fn });
    assert.strictEqual(r.ok, true, choice.access);
    assert.deepStrictEqual(f.pedidos[0].body.options, { temperature: 0.2, num_predict: 300 }, choice.access);
    const sinTemp = anota({ message: { content: 'ok' } });
    await NC.call({ choice, secretEnv: choice.access === 'local' ? null : VAR, env: ENV, prompt: 'p', maxTokens: 40, fetchImpl: sinTemp.fn });
    assert.deepStrictEqual(sinTemp.pedidos[0].body.options, { num_predict: 40 }, `${choice.access} sin temperatura`);
    // sin tope no se pide nada
    for (const maxTokens of [undefined, 0, -1, 1.5]) {
      const sinTope = await NC.call({ choice, secretEnv: choice.access === 'local' ? null : VAR, env: ENV, prompt: 'p', maxTokens, fetchImpl: sinLlamar });
      assert.deepStrictEqual(sinTope, { ok: false, fallo: 'sin_tope' }, `${choice.access} con ${maxTokens}`);
    }
  }
});

test('T4 NightlyCall_AnthropicSubscription_LaunchesCliWithModel @story-4.15 @ac-2', async () => {
  const lanzados = [];
  const spawn = (cmd, args, op) => { lanzados.push({ cmd, args, op }); return { status: 0, stdout: 'respuesta de la cli\n' }; };
  const r = await NC.call({ choice: anthropicSub, secretEnv: VAR, env: ENV, prompt: 'proponé', json: true, maxTokens: 300, temperature: 0.2, timeoutMs: 1234, fetchImpl: sinLlamar, spawnSync: spawn, platform: 'linux' });
  assert.deepStrictEqual(r, { ok: true, texto: 'respuesta de la cli', tokens: null });
  const [l] = lanzados;
  assert.strictEqual(l.cmd, 'claude');
  assert.deepStrictEqual(l.args, ['--model', 'haiku', '--print', '--output-format', 'text', '--safe-mode', '--tools', '']);
  assert.strictEqual(l.op.input, 'proponé');
  assert.strictEqual(l.op.timeout, 1234);
  assert.ok(!l.args.some((a) => /json|300|0\.2|max|temperature/.test(a)), 'la CLI no recibe json, tope ni temperatura');
});

test('T5 NightlyCall_AnthropicSubscription_Failures @story-4.15 @ac-2', async () => {
  const con = (salida) => NC.call({ choice: anthropicSub, secretEnv: VAR, env: ENV, prompt: 'p', spawnSync: () => salida, platform: 'linux' });
  assert.deepStrictEqual(await con({ status: 1, stdout: '' }), { ok: false, fallo: 'cli_fallo' });
  assert.deepStrictEqual(await con({ status: null, error: Object.assign(new Error('x'), { code: 'ETIMEDOUT' }) }), { ok: false, fallo: 'tiempo' });
  assert.deepStrictEqual(await con({ status: null, error: Object.assign(new Error('x'), { code: 'ENOENT' }) }), { ok: false, fallo: 'cli_fallo' });

  const malo = await NC.call({ choice: { ...anthropicSub, model: 'haiku&calc' }, secretEnv: VAR, env: ENV, prompt: 'p', spawnSync: nuncaLanza, platform: 'win32' });
  assert.deepStrictEqual(malo, { ok: false, fallo: 'cli_fallo' }, 'en Windows un modelo con caracteres de la consola no se lanza');

  const lanzados = [];
  const bien = await NC.call({ choice: anthropicSub, secretEnv: VAR, env: ENV, prompt: 'p', platform: 'win32', spawnSync: (cmd, args, op) => { lanzados.push({ cmd, args, op }); return { status: 0, stdout: 'ok' }; } });
  assert.strictEqual(bien.ok, true);
  assert.match(lanzados[0].cmd, /^claude --model haiku --print/);
  assert.deepStrictEqual(lanzados[0].args, []);
  assert.strictEqual(lanzados[0].op.shell, true, 'en Windows va por la consola (claude.cmd)');
});

test('T6 NightlyCall_AnthropicSubscription_AllowlistEnvOnly @story-4.15 @ac-3', async () => {
  const lanzados = [];
  const spawn = (cmd, args, op) => { lanzados.push({ cmd, args, op }); return { status: 0, stdout: 'ok' }; };
  const env = { [VAR]: LLAVE, ANTHROPIC_API_KEY: 'otra-1', OLLAMA_API_KEY: 'otra-2', OTRA_LLAVE: 'otra-3', PATH: '/usr/bin', HTTPS_PROXY: 'http://proxy:8080' };
  await NC.call({ choice: anthropicSub, secretEnv: VAR, env, prompt: 'p', spawnSync: spawn, platform: 'linux' });
  const hijo = lanzados[0].op.env;
  assert.strictEqual(hijo.PATH, '/usr/bin');
  assert.strictEqual(hijo.HTTPS_PROXY, 'http://proxy:8080');
  assert.strictEqual(hijo.CLAUDE_CODE_OAUTH_TOKEN, LLAVE);
  assert.strictEqual(hijo.TYCON_EVAL_SANDBOX, '1');
  for (const k of ['ANTHROPIC_API_KEY', 'OLLAMA_API_KEY', 'OTRA_LLAVE', VAR]) assert.ok(!(k in hijo), `${k} no llega al hijo`);
  assert.ok(!lanzados[0].args.includes(LLAVE), 'la llave no va en la línea de comandos');

  // en Windows la ruta llega como `Path` y la raíz del sistema a veces como `SYSTEMROOT`
  lanzados.length = 0;
  await NC.call({ choice: anthropicSub, secretEnv: VAR, env: { [VAR]: LLAVE, Path: 'C:\\bin', SYSTEMROOT: 'C:\\Windows', OtraCosa: 'x' }, prompt: 'p', spawnSync: spawn, platform: 'win32' });
  const win = lanzados[0].op.env;
  assert.strictEqual(win.Path, 'C:\\bin');
  assert.strictEqual(win.SYSTEMROOT, 'C:\\Windows');
  assert.ok(!('OtraCosa' in win));
});

test('T7 NightlyCall_OllamaCloud_StripsCloudSuffixAndAsksJson @story-4.15 @ac-4', async () => {
  const f = anota({ message: { content: ' {"a":1} ' }, prompt_eval_count: 9, eval_count: 2 });
  const r = await NC.call({ choice: ollamaCloud, secretEnv: VAR, env: ENV, prompt: 'p', json: true, maxTokens: 300, temperature: 0.2, fetchImpl: f.fn, spawnSync: nuncaLanza });
  assert.deepStrictEqual(r, { ok: true, texto: '{"a":1}', tokens: { entrada: 9, salida: 2 } });
  const [p] = f.pedidos;
  assert.strictEqual(p.url, 'https://ollama.com/api/chat');
  assert.strictEqual(p.op.headers.Authorization, `Bearer ${LLAVE}`);
  assert.strictEqual(p.body.model, 'gemma4:31b', 'la API de Ollama Cloud pide el nombre sin -cloud');
  assert.strictEqual(p.body.stream, false);
  assert.strictEqual(p.body.format, 'json');
  assert.deepStrictEqual(p.body.options, { temperature: 0.2, num_predict: 300 });
});

test('T8 NightlyCall_OllamaCloud_WithoutJson_NoFormat @story-4.15 @ac-4', async () => {
  const f = anota({ message: { content: 'texto' } });
  await NC.call({ choice: ollamaCloud, secretEnv: VAR, env: ENV, prompt: 'p', maxTokens: 10, fetchImpl: f.fn });
  assert.ok(!('format' in f.pedidos[0].body));
});

test('T9 NightlyCall_HttpErrors_ClosedCodes @story-4.15 @ac-1 @ac-5', async () => {
  const con = (choice, fetchImpl, extra = {}) => NC.call({ choice, secretEnv: VAR, env: ENV, prompt: 'p', maxTokens: 50, fetchImpl, ...extra });
  for (const [status, fallo] of [[401, 'http_401'], [403, 'http_403'], [429, 'http_429'], [503, 'http_5xx'], [418, 'http_otro']]) {
    for (const choice of [anthropicApi, openaiApi, ollamaCloud, ollamaLocal]) {
      assert.deepStrictEqual(await con(choice, async () => respuesta(status, `error ${LLAVE}`)), { ok: false, fallo }, `${choice.provider} ${status}`);
    }
  }
  assert.deepStrictEqual(await con(anthropicApi, async () => { throw new Error('ECONNRESET'); }), { ok: false, fallo: 'red' });
  assert.deepStrictEqual(await con(anthropicApi, async () => respuesta(200, '<html>')), { ok: false, fallo: 'respuesta_ilegible' });
  assert.deepStrictEqual(await con(anthropicApi, async () => respuesta(200, { id: 'x' })), { ok: false, fallo: 'respuesta_ilegible' });
  assert.deepStrictEqual(await con(anthropicApi, async () => respuesta(200, { content: 'no es lista' })), { ok: false, fallo: 'respuesta_ilegible' });
  assert.deepStrictEqual(await con(anthropicApi, async () => respuesta(200, { content: [{ type: 'text', text: 'a medias' }], stop_reason: 'max_tokens' })), { ok: false, fallo: 'cortada' });

  // el corte cuenta hasta que llega el pedido entero, también el cuerpo
  const colgado = (url, op) => new Promise((_, rej) => { op.signal.addEventListener('abort', () => rej(Object.assign(new Error('abort'), { name: 'AbortError' }))); });
  assert.deepStrictEqual(await con(ollamaCloud, colgado, { timeoutMs: 20 }), { ok: false, fallo: 'tiempo' });
  const cuerpoLento = async (url, op) => ({ ok: true, status: 200, text: () => new Promise((_, rej) => { op.signal.addEventListener('abort', () => rej(Object.assign(new Error('abort'), { name: 'AbortError' }))); }) });
  assert.deepStrictEqual(await con(anthropicApi, cuerpoLento, { timeoutMs: 20 }), { ok: false, fallo: 'tiempo' });
});

test('T10 NightlyCall_NoKey_NoRequestNoCli @story-4.15 @ac-6', async () => {
  for (const choice of [anthropicApi, anthropicSub, openaiApi, ollamaCloud]) {
    for (const valor of [undefined, '', '   ', '$(cat x)']) {
      const env = valor === undefined ? {} : { [VAR]: valor };
      const r = await NC.call({ choice, secretEnv: VAR, env, prompt: 'p', maxTokens: 10, fetchImpl: sinLlamar, spawnSync: nuncaLanza });
      assert.deepStrictEqual(r, { ok: false, fallo: 'sin_llave' }, `${choice.access}/${choice.provider} con ${JSON.stringify(valor)}`);
    }
  }
  const f = anota({ message: { content: 'local' } });
  const local = await NC.call({ choice: ollamaLocal, secretEnv: null, env: {}, prompt: 'p', maxTokens: 10, fetchImpl: f.fn });
  assert.strictEqual(local.ok, true, 'Ollama local no pide llave');
});

test('T11 NightlyCall_UnsupportedCombos_NoCall @story-4.15 @ac-6 @ac-20', async () => {
  const malas = [
    { access: 'local', provider: 'anthropic', model: 'haiku' },
    { access: 'local', provider: 'openai', model: 'gpt-5-mini' },
    { access: 'subscription', provider: 'ollama', model: 'gemma4:31b' },
    { access: 'subscription', provider: 'openai', model: 'gpt-5-mini' },
    { access: 'otra', provider: 'anthropic', model: 'haiku' },
    { access: 'api_key', provider: 'otro', model: 'x' },
    null,
  ];
  for (const choice of malas) {
    const r = await NC.call({ choice, secretEnv: VAR, env: ENV, prompt: 'p', maxTokens: 10, fetchImpl: sinLlamar, spawnSync: nuncaLanza });
    assert.deepStrictEqual(r, { ok: false, fallo: 'combinacion_no_soportada' }, JSON.stringify(choice));
  }
  assert.ok(NC.FALLOS.includes('combinacion_no_soportada'));
  assert.ok(!NC.FALLOS.includes('proveedor_desconocido'));
});

test('T12 NightlyCall_ErrorBodyOrCliOutputWithKey_NeverLeaks @story-4.15 @ac-7', async () => {
  const conLlave = await NC.call({ choice: anthropicApi, secretEnv: VAR, env: ENV, prompt: 'p', maxTokens: 10, fetchImpl: async () => respuesta(500, `la llave es ${LLAVE}`) });
  const cli = await NC.call({ choice: anthropicSub, secretEnv: VAR, env: ENV, prompt: 'p', platform: 'linux', spawnSync: () => ({ status: 1, stdout: `token ${LLAVE}`, stderr: `token ${LLAVE}` }) });
  const tira = await NC.call({ choice: openaiApi, secretEnv: VAR, env: ENV, prompt: 'p', maxTokens: 10, fetchImpl: async () => { throw new Error(`falló con ${LLAVE}`); } });
  for (const r of [conLlave, cli, tira]) {
    const s = JSON.stringify(r);
    assert.ok(!s.includes(LLAVE), s);
    assert.deepStrictEqual(Object.keys(r).sort(), ['fallo', 'ok']);
    assert.ok(NC.FALLOS.includes(r.fallo), r.fallo);
  }
});

test('T13 NightlyCall_HttpCombos_NeverSpawn @story-4.15 @ac-8', async () => {
  for (const [choice, cuerpo] of [[anthropicApi, { content: [{ type: 'text', text: 'a' }] }], [openaiApi, { choices: [{ message: { content: 'a' } }] }], [ollamaCloud, { message: { content: 'a' } }], [ollamaLocal, { message: { content: 'a' } }]]) {
    const r = await NC.call({ choice, secretEnv: VAR, env: ENV, prompt: 'p', maxTokens: 10, fetchImpl: anota(cuerpo).fn, spawnSync: nuncaLanza });
    assert.strictEqual(r.ok, true, `${choice.access}/${choice.provider}`);
  }
});

test('T22 NightlyCall_OpenAiApiKey_ChatCompletions @story-4.15 @ac-18', async () => {
  const f = anota({ choices: [{ message: { content: ' {"x":1} ' }, finish_reason: 'stop' }], usage: { prompt_tokens: 20, completion_tokens: 5 } });
  const r = await NC.call({ choice: openaiApi, secretEnv: VAR, env: ENV, prompt: 'p', json: true, maxTokens: 300, temperature: 0.2, fetchImpl: f.fn });
  assert.deepStrictEqual(r, { ok: true, texto: '{"x":1}', tokens: { entrada: 20, salida: 5 } });
  const [p] = f.pedidos;
  assert.strictEqual(p.url, 'https://api.openai.com/v1/chat/completions');
  assert.strictEqual(p.op.headers.Authorization, `Bearer ${LLAVE}`);
  assert.strictEqual(p.body.model, 'gpt-5-mini');
  assert.strictEqual(p.body.max_completion_tokens, 300);
  assert.ok(!('temperature' in p.body), 'a OpenAI no se le manda temperatura');
  assert.deepStrictEqual(p.body.response_format, { type: 'json_object' });

  const sinJson = anota({ choices: [{ message: { content: 'a' } }] });
  await NC.call({ choice: openaiApi, secretEnv: VAR, env: ENV, prompt: 'p', maxTokens: 10, fetchImpl: sinJson.fn });
  assert.ok(!('response_format' in sinJson.pedidos[0].body));

  const cortada = await NC.call({ choice: openaiApi, secretEnv: VAR, env: ENV, prompt: 'p', maxTokens: 10, fetchImpl: anota({ choices: [{ message: { content: 'a me' }, finish_reason: 'length' }] }).fn });
  assert.deepStrictEqual(cortada, { ok: false, fallo: 'cortada' });
  const ilegible = await NC.call({ choice: openaiApi, secretEnv: VAR, env: ENV, prompt: 'p', maxTokens: 10, fetchImpl: anota({ id: 'x' }).fn });
  assert.deepStrictEqual(ilegible, { ok: false, fallo: 'respuesta_ilegible' });
});

test('T23 NightlyCall_OllamaLocal_UrlWithoutKey @story-4.15 @ac-19', async () => {
  const propio = anota({ message: { content: 'hola' } });
  const r = await NC.call({ choice: { ...ollamaLocal, url: 'http://ollama.interno:11434/' }, secretEnv: null, env: { [VAR]: LLAVE }, prompt: 'p', maxTokens: 10, fetchImpl: propio.fn });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(propio.pedidos[0].url, 'http://ollama.interno:11434/api/chat');
  assert.ok(!('Authorization' in propio.pedidos[0].op.headers), 'local no manda llave');
  assert.strictEqual(propio.pedidos[0].body.model, 'gemma4:31b-cloud', 'con local el nombre va tal cual');

  const fabrica = anota({ message: { content: 'hola' } });
  await NC.call({ choice: ollamaLocal, secretEnv: null, env: {}, prompt: 'p', maxTokens: 10, fetchImpl: fabrica.fn });
  assert.strictEqual(fabrica.pedidos[0].url, 'http://localhost:11434/api/chat');

  const caido = await NC.call({ choice: ollamaLocal, secretEnv: null, env: {}, prompt: 'p', maxTokens: 10, fetchImpl: async () => { throw new Error('ECONNREFUSED'); } });
  assert.deepStrictEqual(caido, { ok: false, fallo: 'red' });
});

test('T27 NightlyGuides_SayTheChoiceAndTheKey @story-4.15 @ac-17', () => {
  const leer = (r) => fs.readFileSync(path.join(RAIZ, r), 'utf8');
  const guias = ['guides/integrations/instinct-mining.md', 'guides/integrations/instinct-mining.en.md', 'guides/organization-site.md', 'guides/organization-site.en.md'];
  for (const g of guias) {
    const t = leer(g);
    assert.match(t, /NIGHTLY_MODEL_KEY/, `${g} nombra la llave única`);
    assert.match(t, /claude setup-token/, `${g} dice cómo se saca el token de la suscripción`);
    assert.match(t, /subscription|suscripci/i, g);
    assert.match(t, /local/i, g);
  }
  for (const g of ['guides/pieces/pipeline.md', 'guides/pieces/pipeline.en.md']) assert.match(leer(g), /nightly-call\.js/, `${g} nombra la pieza nueva`);
  assert.match(leer('pipelines/operations/README.md'), /NIGHTLY_MODEL_KEY/);
  const mining = leer('guides/integrations/instinct-mining.md');
  assert.doesNotMatch(mining, /Anthropic por la CLI `claude`, y la llave/, 'ya no dice que Anthropic va siempre por la CLI');
});

test('R5 NightlyCall_CutOrEmptyIsNotOk @story-4.15 @ac-5 — regresión de los revisores: lo cortado o vacío no pasa por bueno', async () => {
  // Ollama corta por largo: `done_reason: 'length'` es una respuesta cortada, como en Anthropic y OpenAI
  for (const choice of [ollamaCloud, ollamaLocal]) {
    const corto = anota({ message: { content: 'a med' }, done_reason: 'length' });
    assert.deepStrictEqual(await NC.call({ choice, secretEnv: choice.access === 'local' ? null : VAR, env: ENV, prompt: 'p', maxTokens: 10, fetchImpl: corto.fn }), { ok: false, fallo: 'cortada' }, choice.access);
  }
  const entero = anota({ message: { content: 'listo' }, done_reason: 'stop' });
  assert.strictEqual((await NC.call({ choice: ollamaCloud, secretEnv: VAR, env: ENV, prompt: 'p', maxTokens: 10, fetchImpl: entero.fn })).ok, true);
  // la CLI que sale bien y no escribe nada no es una respuesta
  for (const stdout of ['', '   \n']) {
    const r = await NC.call({ choice: anthropicSub, secretEnv: VAR, env: ENV, prompt: 'p', fetchImpl: sinLlamar, spawnSync: () => ({ status: 0, stdout }), platform: 'linux' });
    assert.deepStrictEqual(r, { ok: false, fallo: 'respuesta_ilegible' }, JSON.stringify(stdout));
  }
});

test('R8 NightlyCall_EmptyTextIsIllegible @story-4.15 @ac-1 @ac-4 @ac-18 — un 200 sin texto no es una respuesta, en ninguna combinación', async () => {
  const casos = [
    [anthropicApi, { content: [] }],
    [anthropicApi, { content: [{ type: 'tool_use' }] }],
    [anthropicApi, { content: [{ type: 'text', text: '  \n' }] }],
    [openaiApi, { choices: [{ message: { content: '' }, finish_reason: 'stop' }] }],
    [ollamaCloud, { message: { content: '   ' } }],
    [ollamaLocal, { message: { content: '' } }],
  ];
  for (const [choice, cuerpo] of casos) {
    const r = await NC.call({ choice, secretEnv: choice.access === 'local' ? null : VAR, env: ENV, prompt: 'p', maxTokens: 10, fetchImpl: anota(cuerpo).fn });
    assert.deepStrictEqual(r, { ok: false, fallo: 'respuesta_ilegible' }, `${choice.access}/${choice.provider} ${JSON.stringify(cuerpo)}`);
  }
});

test('R9 NightlyCall_InternalErrorIsNotNetwork @story-4.15 @ac-5 — una falla del propio programa no se lee como red', async () => {
  assert.ok(NC.FALLOS.includes('interno'));
  const roto = { access: 'api_key', provider: 'ollama', get model() { throw new Error('se rompió adentro'); } };
  const escrito = [];
  const original = process.stderr.write;
  process.stderr.write = (s) => { escrito.push(String(s)); return true; };
  let r;
  try { r = await NC.call({ choice: roto, secretEnv: VAR, env: ENV, prompt: 'p', maxTokens: 10, fetchImpl: sinLlamar }); } finally { process.stderr.write = original; }
  assert.deepStrictEqual(r, { ok: false, fallo: 'interno' });
  // deja rastro de la causa (el tipo de la excepción), nunca su mensaje: podría traer la llave
  const rastro = escrito.join('');
  assert.match(rastro, /nightly-call: falla interna \(Error\)/);
  assert.ok(!rastro.includes('se rompió adentro') && !rastro.includes(LLAVE), rastro);
  // un fetch que tira sigue siendo red
  const red = await NC.call({ choice: ollamaCloud, secretEnv: VAR, env: ENV, prompt: 'p', maxTokens: 10, fetchImpl: async () => { throw new Error('ECONNRESET'); } });
  assert.deepStrictEqual(red, { ok: false, fallo: 'red' });
});

test('R10 NightlyCall_RetriesWithGrowingWait @story-4.15 @ac-5 — 429, 5xx y red se reintentan, con espera creciente y dentro del corte', async () => {
  const secuencia = (estados) => {
    const pedidos = [];
    const fn = async () => { const s = estados[Math.min(pedidos.length, estados.length - 1)]; pedidos.push(s); if (s === 'red') throw new Error('ECONNRESET'); return respuesta(s, s === 200 ? { content: [{ type: 'text', text: 'ok' }] } : {}); };
    return { fn, pedidos };
  };
  const conBase = async (base, fn) => { const antes = process.env.TYCON_NIGHTLY_RETRY_WAIT_MS; process.env.TYCON_NIGHTLY_RETRY_WAIT_MS = base; try { return await fn(); } finally { process.env.TYCON_NIGHTLY_RETRY_WAIT_MS = antes; } };
  const llamar = (fetchImpl, extra = {}) => NC.call({ choice: anthropicApi, secretEnv: VAR, env: ENV, prompt: 'p', maxTokens: 10, fetchImpl, ...extra });

  // dos caídas y después bien: tres intentos, con esperas que crecen
  await conBase('1000', async () => {
    const s = secuencia([503, 429, 200]);
    const esperas = [];
    const r = await llamar(s.fn, { esperar: async (ms) => { esperas.push(ms); } });
    assert.strictEqual(r.ok, true);
    assert.strictEqual(s.pedidos.length, 3);
    assert.strictEqual(esperas.length, 2);
    assert.ok(esperas[1] > esperas[0] && esperas[0] >= 1000, JSON.stringify(esperas));
  });
  // a lo sumo tres intentos: el fallo que vuelve es el del último
  for (const [estados, fallo] of [[[503], 'http_5xx'], [[429], 'http_429'], [['red'], 'red']]) {
    const s = secuencia(estados);
    assert.deepStrictEqual(await llamar(s.fn), { ok: false, fallo }, fallo);
    assert.strictEqual(s.pedidos.length, 3, `${fallo}: tres intentos`);
  }
  // lo que no mejora reintentando no se reintenta
  for (const [estados, fallo] of [[[401], 'http_401'], [[403], 'http_403'], [[418], 'http_otro']]) {
    const s = secuencia(estados);
    assert.deepStrictEqual(await llamar(s.fn), { ok: false, fallo });
    assert.strictEqual(s.pedidos.length, 1, `${fallo}: un solo intento`);
  }
  // dentro del corte: si la espera no entra en lo que queda, no se reintenta
  await conBase('1000', async () => {
    const s = secuencia([503, 200]);
    const r = await llamar(s.fn, { timeoutMs: 500, esperar: async () => { throw new Error('no tenía que esperar'); } });
    assert.deepStrictEqual(r, { ok: false, fallo: 'http_5xx' });
    assert.strictEqual(s.pedidos.length, 1);
  });
  // la CLI no se reintenta: un cli_fallo no dice si gastó
  let lanzados = 0;
  await NC.call({ choice: anthropicSub, secretEnv: VAR, env: ENV, prompt: 'p', platform: 'linux', spawnSync: () => { lanzados += 1; return { status: 1, stdout: '' }; } });
  assert.strictEqual(lanzados, 1);
});

test('T669a NightlyCall_OllamaLocal_ContextOnlyWhenAsked @t-669 — el contexto de Ollama va sólo si quien llama lo pide', async () => {
  // 🔴 mutación: num_ctx siempre (cambia el contexto de la noche, que no lo pide) o nunca (el observador de instintos
  // pierde en silencio el principio de su prompt)
  const withContext = anota({ message: { content: 'hola' } });
  await NC.call({ choice: ollamaLocal, secretEnv: null, env: {}, prompt: 'p', maxTokens: 10, temperature: 0.2, contexto: 16384, fetchImpl: withContext.fn });
  assert.deepStrictEqual(withContext.pedidos[0].body.options, { temperature: 0.2, num_predict: 10, num_ctx: 16384 });
  const without = anota({ message: { content: 'hola' } });
  await NC.call({ choice: ollamaLocal, secretEnv: null, env: {}, prompt: 'p', maxTokens: 10, fetchImpl: without.fn });
  assert.deepStrictEqual(without.pedidos[0].body.options, { num_predict: 10 });
  const badValue = anota({ message: { content: 'hola' } });
  await NC.call({ choice: ollamaLocal, secretEnv: null, env: {}, prompt: 'p', maxTokens: 10, contexto: 'mucho', fetchImpl: badValue.fn });
  assert.ok(!('num_ctx' in badValue.pedidos[0].body.options), 'un contexto que no es un entero no viaja');
});
