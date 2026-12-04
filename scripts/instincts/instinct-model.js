#!/usr/bin/env node
'use strict';
/**
 * instinct-model.js — la llamada al modelo de la noche que propone aprendizajes. La usan instinct-nightly.js y los temas
 * de la oficina (scripts/tools/office/topics.js).
 *
 * Qué forma, qué proveedor y qué modelo lo dice `resolveNightly` de scripts/lib/nightly-model.js (el equipo lo elige
 * una vez en el sitio, para toda la noche); la llamada es la única de la noche, scripts/lib/nightly-call.js. Acá queda
 * lo propio de los aprendizajes: el corte de tres minutos, el tope de la respuesta (`TOKENS_APRENDIZAJE`, la API de
 * Anthropic y la de OpenAI lo exigen) y la temperatura baja.
 *
 * 🔴 LA LLAVE NO SALE NUNCA: un fallo es un código de la lista cerrada `FALLOS` (la de nightly-call.js).
 *
 * Nunca tira: `{ ok: true, texto, tokens }` o `{ ok: false, fallo }`.
 *
 * Casos: scripts/tests/instinct-model.test.js
 */

const { spawnSync } = require('child_process');
const NC = require('../lib/nightly-call.js');

const TIEMPO_MS = 180000;
// la respuesta más larga de la noche, medida del 14/11 al 4/12, rondó 1.340 tokens (historia 4.15, Task 0)
const TOKENS_APRENDIZAJE = 4000;
const TEMPERATURA = 0.2;
const { FALLOS, nombreOllama } = NC;

/** La elección de un resultado de `resolveNightly`: la forma vieja (sin `access`) es llave de API. */
function eleccionDe(nightly) {
  if (!nightly || typeof nightly !== 'object') return null;
  return { access: nightly.access || 'api_key', provider: nightly.provider, model: nightly.model, url: nightly.url || undefined };
}

/**
 * Llama al modelo que resolvió la noche. opts: nightly (el resultado de `resolveNightly`, con `ok: true`) · prompt ·
 * env (de donde se lee la llave: la variable que nombra `secret.env`) · fetchImpl · timeoutMs · maxTokens (sin él, el
 * de los aprendizajes; los temas de la oficina piden uno más chico) · spawnSync y platform (para las pruebas: cómo se
 * lanza la CLI y en qué sistema).
 */
async function llamar({ nightly, prompt, env = process.env, fetchImpl = globalThis.fetch, timeoutMs = TIEMPO_MS, maxTokens = TOKENS_APRENDIZAJE, spawnSync: spawn = spawnSync, platform = process.platform } = {}) {
  return NC.call({
    choice: eleccionDe(nightly),
    secretEnv: nightly && nightly.secret ? nightly.secret.env : null,
    env, prompt, maxTokens, temperature: TEMPERATURA, timeoutMs, fetchImpl, spawnSync: spawn, platform,
  });
}

module.exports = { llamar, nombreOllama, FALLOS, TOKENS_APRENDIZAJE };
