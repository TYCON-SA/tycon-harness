#!/usr/bin/env node
'use strict';
if (require.main === module) { try { require('./node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
/**
 * nightly-call.js — la llamada única al modelo de la noche. La usan los aprendizajes (scripts/instincts/instinct-model.js),
 * las fichas (scripts/nightly/findings/propose.js) y, por los aprendizajes, los temas de la oficina.
 *
 * Qué elección llama lo dice `resolveNightly` de nightly-model.js: la forma (`access`), el proveedor y el modelo, y la
 * dirección con Ollama local. Las combinaciones que existen y las que no viven en `NIGHTLY_COMBOS` de nightly-model.js;
 * acá se llama a las que existen:
 *   · Anthropic con suscripción: la CLI `claude`, con el token en `CLAUDE_CODE_OAUTH_TOKEN` y un ambiente de lista blanca.
 *   · Anthropic con llave de API: HTTP a la API de mensajes, con el identificador de la tabla (`anthropicApiId`).
 *   · OpenAI con llave de API: HTTP a la API de chat.
 *   · Ollama con llave de API (Ollama Cloud): HTTP a ollama.com, con el nombre sin el sufijo `-cloud`.
 *   · Ollama local: HTTP a la dirección del servidor, sin llave y con el nombre tal cual.
 *
 * Lo que cambia entre los procesos (`json`, `maxTokens`, `temperature`, `timeoutMs`) lo pasa quien llama; lo que una
 * combinación no admite se ignora (la CLI no recibe ninguno de los tres primeros; OpenAI no recibe temperatura). El
 * corte de tiempo abarca la respuesta entera, también la lectura del cuerpo.
 *
 * 🔴 LA LLAVE NO SALE NUNCA. Un fallo devuelve un código de la lista cerrada `FALLOS`, nunca el texto del proveedor ni
 *    la salida de la CLI (pueden repetir la llave). A la CLI la llave le llega por el ambiente, nunca por la línea de
 *    comandos.
 *
 * Nunca tira: `{ ok: true, texto, tokens }` o `{ ok: false, fallo }`. `tokens` es `{ entrada, salida }` si el proveedor
 * los informa, o `null`.
 *
 * Casos: scripts/tests/nightly-call.test.js
 */

const path = require('path');
const { spawnSync: spawnSyncDeFabrica } = require('child_process');
const { NIGHTLY_COMBOS } = require('./nightly-model.js');

const MODELS_JS = path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'models.js');
const URL_ANTHROPIC = 'https://api.anthropic.com/v1/messages';
const URL_OPENAI = 'https://api.openai.com/v1/chat/completions';
const URL_OLLAMA_CLOUD = 'https://ollama.com/api/chat';
const OLLAMA_LOCAL = 'http://localhost:11434';
const TIEMPO_MS = 180000;
const FALLOS = Object.freeze(['http_401', 'http_403', 'http_429', 'http_5xx', 'http_otro', 'tiempo', 'red', 'respuesta_ilegible', 'cortada', 'sin_llave', 'sin_tope', 'cli_fallo', 'combinacion_no_soportada', 'interno']);
// lo que puede mejorar con otro intento (el proveedor saturado o la red), y lo que no gastó: nunca un 401, un tope ni la CLI
const REINTENTABLES = new Set(['http_429', 'http_5xx', 'red']);
const INTENTOS = 3;
// la espera antes del segundo intento; la del tercero es el triple. Las pruebas la ponen en 0
const esperaBase = () => { const n = Number(process.env.TYCON_NIGHTLY_RETRY_WAIT_MS); return Number.isFinite(n) && n >= 0 ? n : 1000; };
const esperarDeFabrica = (ms) => new Promise((ok) => setTimeout(ok, ms));
// lo que la CLI necesita para arrancar y salir a la red; se compara sin distinguir mayúsculas (en Windows llega `Path`)
const AMBIENTE_CLI = new Set(['path', 'home', 'userprofile', 'appdata', 'localappdata', 'systemroot', 'comspec', 'pathext', 'temp', 'tmp', 'tmpdir', 'lang', 'https_proxy', 'http_proxy', 'no_proxy', 'node_extra_ca_certs']);

const fallo = (codigo) => ({ ok: false, fallo: codigo });
const numero = (x) => (Number.isFinite(x) ? x : null);
const tokensDe = (entrada, salida) => (numero(entrada) !== null || numero(salida) !== null ? { entrada: numero(entrada), salida: numero(salida) } : null);

/** El nombre del modelo para la API de Ollama Cloud: sin el sufijo `-cloud` del servicio local. */
function nombreOllama(model) {
  return String(model || '').replace(/-cloud$/, '');
}

function falloHttp(status) {
  if (status === 401) return 'http_401';
  if (status === 403) return 'http_403';
  if (status === 429) return 'http_429';
  if (status >= 500) return 'http_5xx';
  return 'http_otro';
}

/** Una llave usable: con valor, y no el `$(NOMBRE)` que deja Azure DevOps cuando la variable secreta no existe. */
function llaveDe(env, nombre) {
  const v = nombre && env ? String(env[nombre] || '').trim() : '';
  return v && !/^\$\([^)]*\)$/.test(v) ? v : null;
}

/** La combinación, si existe y se hace: `'cli'` o `'http'`; si no, null. */
function viaDe(choice) {
  if (!choice || typeof choice !== 'object') return null;
  const c = NIGHTLY_COMBOS[choice.provider] && NIGHTLY_COMBOS[choice.provider][choice.access];
  return c && c.status === 'ok' ? c.via : null;
}

/**
 * Un POST con corte de tiempo sobre la respuesta entera (encabezados y cuerpo). Devuelve `{ status, cuerpo }` con el
 * cuerpo ya leído como JSON, o `{ fallo }`.
 */
async function postear(fetchImpl, url, headers, body, timeoutMs) {
  const ctl = new AbortController();
  const reloj = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: ctl.signal });
    if (!res || !res.ok) return { fallo: falloHttp(res ? res.status : 0) };
    // el cuerpo como texto (una respuesta de fetch); si sólo sabe darlo como JSON, así
    if (typeof res.text === 'function') {
      const texto = await res.text();
      try { return { cuerpo: JSON.parse(texto) }; } catch (_) { return { fallo: 'respuesta_ilegible' }; }
    }
    try { return { cuerpo: await res.json() }; } catch (e) {
      if (ctl.signal.aborted) return { fallo: 'tiempo' };
      return { fallo: 'respuesta_ilegible' };
    }
  } catch (e) {
    return { fallo: ctl.signal.aborted || (e && (e.name === 'AbortError' || e.name === 'TimeoutError')) ? 'tiempo' : 'red' };
  } finally {
    clearTimeout(reloj);
  }
}

async function anthropicApi({ model, llave, prompt, maxTokens, temperature, fetchImpl, timeoutMs }) {
  const { anthropicApiId } = require(MODELS_JS);
  const body = { model: anthropicApiId(model), max_tokens: maxTokens, messages: [{ role: 'user', content: prompt }] };
  if (temperature !== undefined) body.temperature = temperature;
  const r = await postear(fetchImpl, URL_ANTHROPIC, { 'x-api-key': llave, 'anthropic-version': '2023-06-01' }, body, timeoutMs);
  if (r.fallo) return fallo(r.fallo);
  const c = r.cuerpo;
  if (!c || !Array.isArray(c.content)) return fallo('respuesta_ilegible');
  if (c.stop_reason === 'max_tokens') return fallo('cortada');
  const texto = c.content.filter((b) => b && b.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('').trim();
  // sin texto no es una respuesta: no se confunde con «el modelo no propuso nada»
  if (!texto) return fallo('respuesta_ilegible');
  return { ok: true, texto, tokens: tokensDe(c.usage && c.usage.input_tokens, c.usage && c.usage.output_tokens) };
}

async function openaiApi({ model, llave, prompt, json, maxTokens, fetchImpl, timeoutMs }) {
  // sin temperatura: hay modelos que sólo aceptan la de fábrica
  const body = { model, messages: [{ role: 'user', content: prompt }], max_completion_tokens: maxTokens };
  if (json) body.response_format = { type: 'json_object' };
  const r = await postear(fetchImpl, URL_OPENAI, { Authorization: `Bearer ${llave}` }, body, timeoutMs);
  if (r.fallo) return fallo(r.fallo);
  const elegida = r.cuerpo && Array.isArray(r.cuerpo.choices) ? r.cuerpo.choices[0] : null;
  const texto = elegida && elegida.message && typeof elegida.message.content === 'string' ? elegida.message.content.trim() : null;
  if (elegida && elegida.finish_reason === 'length') return fallo('cortada');
  if (!texto) return fallo('respuesta_ilegible');
  const u = r.cuerpo.usage || {};
  return { ok: true, texto, tokens: tokensDe(u.prompt_tokens, u.completion_tokens) };
}

async function ollama({ url, model, llave, prompt, json, maxTokens, temperature, contexto, fetchImpl, timeoutMs }) {
  const body = { model, stream: false, messages: [{ role: 'user', content: prompt }] };
  // el tope de respuesta de Ollama es options.num_predict, como max_tokens en Anthropic y OpenAI; el contexto
  // (options.num_ctx) va sólo si quien llama lo pide: Ollama descarta en silencio el principio de un prompt que no entra
  body.options = { ...(temperature !== undefined ? { temperature } : {}), num_predict: maxTokens, ...(Number.isInteger(contexto) && contexto > 0 ? { num_ctx: contexto } : {}) };
  if (json) body.format = 'json';
  const r = await postear(fetchImpl, url, llave ? { Authorization: `Bearer ${llave}` } : {}, body, timeoutMs);
  if (r.fallo) return fallo(r.fallo);
  const c = r.cuerpo;
  const texto = c && c.message && typeof c.message.content === 'string' ? c.message.content.trim() : null;
  // Ollama corta por largo (el contexto o num_predict del servidor): como el tope en Anthropic y OpenAI
  if (texto !== null && c.done_reason === 'length') return fallo('cortada');
  if (!texto) return fallo('respuesta_ilegible');
  return { ok: true, texto, tokens: tokensDe(c.prompt_eval_count, c.eval_count) };
}

/** El ambiente del proceso hijo: la lista blanca, el token de la suscripción y la marca que calla el arranque del arnés. */
function ambienteDeLaCli(env, llave) {
  const out = {};
  for (const [k, v] of Object.entries(env || {})) if (AMBIENTE_CLI.has(k.toLowerCase()) && typeof v === 'string') out[k] = v;
  out.CLAUDE_CODE_OAUTH_TOKEN = llave;
  out.TYCON_EVAL_SANDBOX = '1';
  return out;
}

function anthropicSuscripcion({ model, llave, prompt, env, timeoutMs, spawn, platform }) {
  // sin herramientas ni contexto del arnés: --safe-mode no carga CLAUDE.md, skills, plugins, ganchos ni MCP
  const args = ['--model', model, '--print', '--output-format', 'text', '--safe-mode', '--tools', ''];
  const comun = { input: prompt, encoding: 'utf-8', maxBuffer: 10 * 1024 * 1024, timeout: timeoutMs, windowsHide: true, env: ambienteDeLaCli(env, llave) };
  let r;
  if (platform === 'win32') {
    // npm deja `claude.cmd`, que sólo se encuentra por la consola: un modelo con caracteres de la consola no se lanza
    if (!/^[A-Za-z0-9._:-]+$/.test(String(model || ''))) return fallo('cli_fallo');
    const linea = ['claude', ...args.map((a) => (a === '' ? '""' : a))].join(' ');
    r = spawn(linea, [], { ...comun, shell: true, windowsHide: true, env: { ...comun.env, NoDefaultCurrentDirectoryInExePath: '1' } });
  } else {
    r = spawn('claude', args, { ...comun, windowsHide: true });
  }
  if (r && r.error && r.error.code === 'ETIMEDOUT') return fallo('tiempo');
  if (!r || r.error || r.status !== 0) return fallo('cli_fallo');
  const texto = String(r.stdout || '').trim();
  // salir bien sin escribir nada no es una respuesta: no se confunde con «el modelo no propuso nada»
  if (!texto) return fallo('respuesta_ilegible');
  return { ok: true, texto, tokens: null };
}

/**
 * Llama al modelo de la elección. opts: choice (`{ access, provider, model, url? }`) · secretEnv (el nombre de la
 * variable de la llave; null con local) · env (de donde se lee la llave, y el ambiente que filtra la CLI) · prompt ·
 * json · maxTokens · temperature · contexto (sólo Ollama: el tamaño del contexto, `num_ctx`) · timeoutMs · fetchImpl ·
 * spawnSync y platform (para las pruebas: cómo se lanza la CLI
 * y en qué sistema) · esperar (para las pruebas: cómo se espera entre intentos).
 *
 * Por HTTP, un 429, un 5xx o un error de red se reintentan hasta `INTENTOS` veces, con espera creciente y sin pasarse
 * del corte (`timeoutMs` es el de la llamada entera, con sus esperas): una noche no se pierde por un tropiezo del
 * proveedor. La CLI no se reintenta. Una falla del propio programa es `interno`, no `red`.
 */
async function call({ choice, secretEnv = null, env = process.env, prompt, json = false, maxTokens, temperature, contexto, timeoutMs = TIEMPO_MS, fetchImpl = globalThis.fetch, spawnSync: spawn = spawnSyncDeFabrica, platform = process.platform, esperar = esperarDeFabrica } = {}) {
  try {
    const via = viaDe(choice);
    if (!via) return fallo('combinacion_no_soportada');
    const local = choice.access === 'local';
    const llave = local ? null : llaveDe(env, secretEnv);
    if (!local && !llave) return fallo('sin_llave');
    // toda llamada por HTTP lleva tope de respuesta; sólo la CLI de la suscripción no lo recibe (D4)
    if (via !== 'cli' && !(Number.isInteger(maxTokens) && maxTokens > 0)) return fallo('sin_tope');
    const comun = { model: choice.model, llave, prompt: String(prompt == null ? '' : prompt), json, maxTokens, temperature, contexto, fetchImpl, timeoutMs };
    if (via === 'cli') return anthropicSuscripcion({ ...comun, env, spawn, platform });
    let pedir;
    if (choice.provider === 'anthropic') pedir = anthropicApi;
    else if (choice.provider === 'openai') pedir = openaiApi;
    else if (local) { const url = `${String(choice.url || OLLAMA_LOCAL).replace(/\/+$/, '')}/api/chat`; pedir = (o) => ollama({ ...o, url }); }
    else { const model = nombreOllama(choice.model); pedir = (o) => ollama({ ...o, model, url: URL_OLLAMA_CLOUD }); }
    const inicio = Date.now();
    let r = null;
    for (let intento = 1; intento <= INTENTOS; intento++) {
      const queda = timeoutMs - (Date.now() - inicio);
      r = await pedir({ ...comun, timeoutMs: queda });
      if (r.ok || !REINTENTABLES.has(r.fallo) || intento === INTENTOS) break;
      const espera = esperaBase() * (intento === 1 ? 1 : 3);
      // la espera y un intento razonable tienen que entrar en lo que queda del corte; si no, vuelve este fallo
      if (Date.now() - inicio + espera + Math.min(1000, timeoutMs / 10) >= timeoutMs) break;
      if (espera > 0) await esperar(espera);
    }
    return r;
  } catch (e) {
    // una excepción acá es del propio programa (un módulo que no carga, una elección rota): la red ya la mira postear.
    // Deja rastro del tipo y el código, nunca del mensaje: podría traer la llave
    const tipo = /^[A-Za-z_]+$/.test(String(e && e.name)) ? e.name : 'excepción';
    const codigo = /^[A-Z0-9_]+$/.test(String(e && e.code)) ? ` ${e.code}` : '';
    try { process.stderr.write(`nightly-call: falla interna (${tipo}${codigo})\n`); } catch (_) { /* sin salida de errores */ }
    return fallo('interno');
  }
}

module.exports = { call, nombreOllama, FALLOS, OLLAMA_LOCAL, TIEMPO_MS };
