'use strict';

/**
 * instinct-model.test.js — la llamada al modelo de la noche (scripts/instincts/instinct-model.js).
 *
 * Lo que no se puede perder:
 *   · Que la llave no salga nunca: ni en la respuesta, ni en el error, ni en lo que la noche escribe.
 *   · Que un fallo del proveedor sea `fallo` con un código de una lista cerrada, nunca el texto del error.
 *   · Que el modelo vaya como lo dio la tabla de modelos de la noche (sin el sufijo `-cloud` en la API directa de Ollama).
 *
 * Sin red: `fetch` de prueba para Ollama y un `claude` de prueba en el PATH para Anthropic.
 *
 * Uso: node --test scripts/tests/instinct-model.test.js
 */

// la llamada única reintenta un 429, un 5xx o la red con espera: acá sin esperar
process.env.TYCON_NIGHTLY_RETRY_WAIT_MS = '0';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const RAIZ = path.resolve(__dirname, '..', '..');
const M = require(path.join(RAIZ, 'scripts', 'instincts', 'instinct-model.js'));
const { windowsShim } = require('./lib/fake-tool.js');

const LLAVE = 's3cr3t';
const OTRA = ['la', 'del', 'otro', 'proveedor'].join('-');
const ollama = { ok: true, provider: 'ollama', model: 'gemma4:31b-cloud', secret: { env: 'OLLAMA_API_KEY', present: true } };

function respuesta(status, cuerpo) {
  return { ok: status >= 200 && status < 300, status, text: async () => (typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo)) };
}

test('T45 Model_Ollama_HttpCall_KeyNeverLogged', async () => {
  const pedidos = [];
  const bueno = async (url, op) => { pedidos.push({ url, op }); return respuesta(200, { message: { content: 'texto del modelo' }, prompt_eval_count: 12, eval_count: 3 }); };
  const r = await M.llamar({ nightly: ollama, prompt: 'hola', env: { OLLAMA_API_KEY: LLAVE }, fetchImpl: bueno });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.texto, 'texto del modelo');
  assert.deepStrictEqual(r.tokens, { entrada: 12, salida: 3 });
  assert.match(pedidos[0].url, /^https:\/\//);
  assert.strictEqual(pedidos[0].op.headers.Authorization, `Bearer ${LLAVE}`);
  assert.strictEqual(JSON.parse(pedidos[0].op.body).model, 'gemma4:31b', 'el sufijo -cloud sale en la API directa (P3)');
  assert.strictEqual(M.nombreOllama('llama3:8b'), 'llama3:8b');

  const casos = [[401, 'http_401'], [429, 'http_429'], [500, 'http_5xx']];
  for (const [status, fallo] of casos) {
    const x = await M.llamar({ nightly: ollama, prompt: 'p', env: { OLLAMA_API_KEY: LLAVE }, fetchImpl: async () => respuesta(status, `error con la llave ${LLAVE}`) });
    assert.deepStrictEqual({ ok: x.ok, fallo: x.fallo }, { ok: false, fallo }, String(status));
    assert.ok(!JSON.stringify(x).includes(LLAVE));
  }
  const noJson = await M.llamar({ nightly: ollama, prompt: 'p', env: { OLLAMA_API_KEY: LLAVE }, fetchImpl: async () => respuesta(200, '<html>no es json</html>') });
  assert.strictEqual(noJson.fallo, 'respuesta_ilegible');
  const colgado = (url, op) => new Promise((_, rej) => { op.signal.addEventListener('abort', () => rej(Object.assign(new Error(`abort ${LLAVE}`), { name: 'AbortError' }))); });
  const t = await M.llamar({ nightly: ollama, prompt: 'p', env: { OLLAMA_API_KEY: LLAVE }, fetchImpl: colgado, timeoutMs: 30 });
  assert.strictEqual(t.fallo, 'tiempo');
  assert.ok(!JSON.stringify(t).includes(LLAVE));
  const red = await M.llamar({ nightly: ollama, prompt: 'p', env: { OLLAMA_API_KEY: LLAVE }, fetchImpl: async () => { throw new Error(`ECONNRESET ${LLAVE}`); } });
  assert.strictEqual(red.fallo, 'red');
  assert.ok(M.FALLOS.includes('red') && M.FALLOS.includes('tiempo'));
});

// la suscripción de Anthropic: la CLI con el token en CLAUDE_CODE_OAUTH_TOKEN (historia 4.15; antes, la llave de la API)
const suscripcion = { ok: true, access: 'subscription', provider: 'anthropic', model: 'haiku', secret: { env: 'NIGHTLY_MODEL_KEY', present: true } };

test('T46 Model_Anthropic_CliCall_AliasFromTable', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'model-claude-'));
  const anota = path.join(dir, 'anota.json');
  const bin = path.join(dir, 'claude');
  fs.writeFileSync(bin, `#!/usr/bin/env node
const fs = require('fs');
let input = ''; process.stdin.on('data', (c) => { input += c; }); process.stdin.on('end', () => {
  fs.writeFileSync(${JSON.stringify(anota)}, JSON.stringify({ args: process.argv.slice(2), llave: process.env.CLAUDE_CODE_OAUTH_TOKEN, api: process.env.ANTHROPIC_API_KEY || null, otra: process.env.OLLAMA_API_KEY || null, input }));
  if (input.includes('FALLA')) process.exit(3);
  process.stdout.write('respuesta de haiku\\n');
});
`);
  fs.chmodSync(bin, 0o755);
  // en Windows el programa busca `claude` por la consola, que encuentra un .exe y no un guion sin extensión: el de
  // juguete lleva su .exe (lib/fake-tool.js). Fuera de Windows no hace nada
  windowsShim(bin);
  const nightly = suscripcion;
  const env = { PATH: `${dir}${path.delimiter}${process.env.PATH}`, NIGHTLY_MODEL_KEY: LLAVE, ANTHROPIC_API_KEY: OTRA, OLLAMA_API_KEY: OTRA };
  // en Windows, lo que la lista blanca del programa deja pasar y la consola necesita para arrancar, como en una máquina
  if (process.platform === 'win32') for (const k of ['SYSTEMROOT', 'COMSPEC', 'PATHEXT']) if (process.env[k]) env[k] = process.env[k];
  const r = await M.llamar({ nightly, prompt: 'proponé', env });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.texto, 'respuesta de haiku');
  const a = JSON.parse(fs.readFileSync(anota, 'utf8'));
  assert.deepStrictEqual(a.args.slice(0, 2), ['--model', 'haiku']);
  assert.ok(a.args.includes('--safe-mode'));
  const i = a.args.indexOf('--tools');
  assert.ok(i >= 0 && a.args[i + 1] === '');
  assert.strictEqual(a.llave, LLAVE, 'el token en el ambiente del hijo');
  assert.strictEqual(a.api, null, 'la llave de la API no llega: la CLI cobraría por ella');
  assert.strictEqual(a.otra, null, 'la llave del otro proveedor no llega al hijo');
  assert.ok(!a.args.join(' ').includes(LLAVE), 'nunca en la línea de comandos');
  assert.strictEqual(a.input, 'proponé');
  const f = await M.llamar({ nightly, prompt: 'FALLA', env });
  assert.strictEqual(f.ok, false);
  assert.strictEqual(f.fallo, 'cli_fallo');
  const sinCli = await M.llamar({ nightly, prompt: 'p', env: { PATH: dir.replace(/$/, '-no'), NIGHTLY_MODEL_KEY: LLAVE } });
  assert.strictEqual(sinCli.fallo, 'cli_fallo');
});

test('T46b Model_Anthropic_OtherProviderKeysNeverReachTheCli @story-4.7', async () => {
  // ninguna llave de la noche llega a la CLI: ni las viejas por proveedor (nightly-model.js) ni la única
  const { NIGHTLY_SECRETS, NIGHTLY_MODEL_KEY } = require(path.join(RAIZ, 'scripts', 'lib', 'nightly-model.js'));
  let visto = null;
  const spawn = (cmd, args, op) => { visto = { cmd, args, op }; return { status: 0, stdout: 'ok\n' }; };
  const env = { PATH: '/bin', [NIGHTLY_MODEL_KEY]: LLAVE };
  for (const nombre of Object.values(NIGHTLY_SECRETS)) env[nombre] = OTRA;
  const r = await M.llamar({ nightly: suscripcion, prompt: 'p', env, spawnSync: spawn, platform: 'linux' });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(visto.op.env.CLAUDE_CODE_OAUTH_TOKEN, LLAVE);
  for (const nombre of [...Object.values(NIGHTLY_SECRETS), NIGHTLY_MODEL_KEY]) assert.strictEqual(visto.op.env[nombre], undefined, `${nombre} no llega al hijo`);
});

test('T46c Model_Anthropic_WindowsLauncher_RunsTheCmdWithoutTheKey @story-4.7', async () => {
  // en Windows npm deja `claude.cmd`: sin consola no se encuentra, así que va por la consola con un texto que no lleva la llave
  let visto = null;
  const spawn = (cmd, args, op) => { visto = { cmd, args, op }; return { status: 0, stdout: 'respuesta\r\n' }; };
  const nightly = suscripcion;
  const r = await M.llamar({ nightly, prompt: 'proponé', env: { NIGHTLY_MODEL_KEY: LLAVE }, spawnSync: spawn, platform: 'win32' });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.texto, 'respuesta');
  assert.strictEqual(visto.op.shell, true);
  assert.deepStrictEqual(visto.args, []);
  assert.strictEqual(visto.cmd, 'claude --model haiku --print --output-format text --safe-mode --tools ""');
  assert.ok(!visto.cmd.includes(LLAVE));
  assert.strictEqual(visto.op.env.NoDefaultCurrentDirectoryInExePath, '1', 'no corre un claude.cmd de la carpeta actual');
  assert.strictEqual(visto.op.input, 'proponé');
  // un modelo con caracteres de la consola no se lanza: la tabla de la organización no puede meter un comando
  visto = null;
  const raro = await M.llamar({ nightly: { ...nightly, model: 'haiku & calc' }, prompt: 'p', env: { NIGHTLY_MODEL_KEY: LLAVE }, spawnSync: spawn, platform: 'win32' });
  assert.strictEqual(raro.fallo, 'cli_fallo');
  assert.strictEqual(visto, null);
});

test('T46d Model_Anthropic_RealCmdLauncherOnWindows @story-4.7', { skip: process.platform !== 'win32' && 'sólo en Windows: el lanzador .cmd' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'model-claude-cmd-'));
  const anota = path.join(dir, 'anota.json');
  const js = path.join(dir, 'fake-claude.js');
  fs.writeFileSync(js, `const fs = require('fs'); let input = ''; process.stdin.on('data', (c) => { input += c; }); process.stdin.on('end', () => {
  fs.writeFileSync(${JSON.stringify(anota)}, JSON.stringify({ args: process.argv.slice(2), llave: process.env.CLAUDE_CODE_OAUTH_TOKEN, input }));
  process.stdout.write('respuesta del cmd\\n'); });
`);
  fs.writeFileSync(path.join(dir, 'claude.cmd'), `@"${process.execPath}" "${js}" %*\r\n`);
  const r = await M.llamar({ nightly: suscripcion, prompt: 'proponé', env: { ...process.env, PATH: `${dir};${process.env.PATH}`, NIGHTLY_MODEL_KEY: LLAVE } });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.texto, 'respuesta del cmd');
  const a = JSON.parse(fs.readFileSync(anota, 'utf8'));
  assert.deepStrictEqual(a.args.slice(0, 2), ['--model', 'haiku']);
  assert.strictEqual(a.llave, LLAVE);
});

test('T16 InstinctModel_AllCombos_SameContract @story-4.15 @ac-11', async () => {
  const pedidos = [];
  const fetchImpl = async (url, op) => {
    pedidos.push({ url, body: JSON.parse(op.body), signal: op.signal });
    return respuesta(200, { content: [{ type: 'text', text: 'a' }], choices: [{ message: { content: 'a' } }], message: { content: 'a' } });
  };
  const nadaDeProcesos = () => { throw new Error('no tenía que lanzar un proceso'); };
  const key = { env: 'NIGHTLY_MODEL_KEY', present: true };
  const env = { NIGHTLY_MODEL_KEY: LLAVE };

  // llave de API con Anthropic: HTTP, tope 4000 y temperatura 0.2
  const a = await M.llamar({ nightly: { ok: true, access: 'api_key', provider: 'anthropic', model: 'haiku', secret: key }, prompt: 'p', env, fetchImpl, spawnSync: nadaDeProcesos });
  assert.strictEqual(a.ok, true);
  assert.strictEqual(pedidos[0].url, 'https://api.anthropic.com/v1/messages');
  assert.deepStrictEqual([pedidos[0].body.max_tokens, pedidos[0].body.temperature], [4000, 0.2]);
  // llave de API con OpenAI: HTTP, tope 4000, sin temperatura
  await M.llamar({ nightly: { ok: true, access: 'api_key', provider: 'openai', model: 'gpt-5-mini', secret: key }, prompt: 'p', env, fetchImpl, spawnSync: nadaDeProcesos });
  assert.strictEqual(pedidos[1].body.max_completion_tokens, 4000);
  assert.ok(!('temperature' in pedidos[1].body));
  // Ollama, como hoy: Ollama Cloud y local, con la temperatura de siempre
  await M.llamar({ nightly: { ok: true, access: 'api_key', provider: 'ollama', model: 'gemma4:31b-cloud', secret: key }, prompt: 'p', env, fetchImpl, spawnSync: nadaDeProcesos });
  assert.deepStrictEqual([pedidos[2].url, pedidos[2].body.model, pedidos[2].body.options.temperature], ['https://ollama.com/api/chat', 'gemma4:31b', 0.2]);
  await M.llamar({ nightly: { ok: true, access: 'local', provider: 'ollama', model: 'llama3:8b', url: 'http://ollama.interno:11434', secret: null }, prompt: 'p', env: {}, fetchImpl, spawnSync: nadaDeProcesos });
  assert.strictEqual(pedidos[3].url, 'http://ollama.interno:11434/api/chat');
  // la forma vieja (sin `access`) es llave de API
  await M.llamar({ nightly: { ok: true, provider: 'anthropic', model: 'haiku', secret: { env: 'ANTHROPIC_API_KEY', present: true } }, prompt: 'p', env: { ANTHROPIC_API_KEY: LLAVE }, fetchImpl, spawnSync: nadaDeProcesos });
  assert.strictEqual(pedidos[4].url, 'https://api.anthropic.com/v1/messages', 'la vieja de Anthropic ya no va por la CLI');
  // la suscripción: la CLI, con el corte de 180 segundos
  let lanzado = null;
  const s = await M.llamar({ nightly: suscripcion, prompt: 'p', env, fetchImpl: () => { throw new Error('no va por HTTP'); }, spawnSync: (c, ar, op) => { lanzado = op; return { status: 0, stdout: 'cli' }; }, platform: 'linux' });
  assert.deepStrictEqual([s.ok, s.texto, lanzado.timeout], [true, 'cli', 180000]);

  for (const codigo of ['sin_tope', 'cortada', 'combinacion_no_soportada', 'cli_fallo']) assert.ok(M.FALLOS.includes(codigo), codigo);
  assert.ok(!M.FALLOS.includes('proveedor_desconocido'));
});
