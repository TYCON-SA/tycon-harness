'use strict';
/**
 * pr-open-tip.js — ¿un commit es la punta exacta de un pedido abierto del mismo repo?, preguntado a su plataforma.
 *
 * Traer a la rama de un camino corto otra rama que tiene su pedido abierto (apilar un arreglo sobre otro que todavía no
 * entró) es integración, no trabajo propio: sus archivos no cuentan contra la lista ni el tope del carril. Para eso hay
 * que saber que esa rama tiene un pedido abierto y que lo traído es su punta exacta. Las ramas del remoto que apuntan al
 * commit se le preguntan al conector de la plataforma del repo (`change-request.list` con la rama), con un tope de
 * tiempo. Lo que no se pudo leer —sin remoto de una plataforma, sin credencial, se acabó el tiempo— no es un pedido
 * abierto: quien llama cuenta los archivos como propios, como antes.
 *
 *   puntaDePedidoAbierto({ sha, ramas, cwd, timeoutMs, env }) → { pedido: number|null, rama: string|null, motivo: string|null }
 *
 * `ramas`: los nombres de las ramas del remoto que apuntan a `sha` (sin `origin/`).
 */
const path = require('path');
const { spawnSync } = require('child_process');

const TOPE_MS = 8000;
const PLATFORM = path.join(__dirname, 'platform', 'platform.js');
const ES_SHA = /^[0-9a-f]{40}$/;

function puntaDePedidoAbierto({ sha, ramas = [], cwd, timeoutMs = TOPE_MS, env = process.env } = {}) {
  if (!ES_SHA.test(String(sha || ''))) return { pedido: null, rama: null, motivo: 'el commit no se puede leer' };
  const candidatas = [...new Set(ramas.map(String).filter((r) => r && !r.startsWith('-')))];
  if (!candidatas.length) return { pedido: null, rama: null, motivo: 'ninguna rama del remoto apunta a ese commit' };
  let repo = null;
  try {
    const { hostOf } = require(path.join(__dirname, '..', 'tools', 'merge-pr.js'));
    const { identityFromRemote } = require(PLATFORM);
    const donde = hostOf(cwd || process.cwd());
    if (donde.problem) return { pedido: null, rama: null, motivo: donde.problem };
    repo = identityFromRemote(donde);
  } catch (e) {
    return { pedido: null, rama: null, motivo: `no pude leer el remoto: ${(e && e.message) || e}` };
  }
  if (!repo) return { pedido: null, rama: null, motivo: 'el repo de esta carpeta no es de una plataforma conocida' };
  let motivo = null;
  for (const rama of candidatas) {
    // stable-data: el tope de la lectura cuenta desde ahora; no se compara con nada guardado
    const args = JSON.stringify({ sourceBranch: rama, checks: false, deadlineMs: Date.now() + timeoutMs - 500 });
    const r = spawnSync(process.execPath, [PLATFORM, 'change-request.list', '--repo', JSON.stringify(repo), '--args', args],
      { cwd: cwd || process.cwd(), env, encoding: 'utf8', timeout: timeoutMs, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    if (r.error) { motivo = r.error.code === 'ETIMEDOUT' ? 'se acabó el tiempo' : r.error.message; continue; }
    let res = null;
    try { res = JSON.parse(String(r.stdout || '').trim().split('\n').pop()); } catch (_) { /* abajo */ }
    if (!res || typeof res !== 'object') { motivo = 'la plataforma no contestó'; continue; }
    if (!res.ok) { motivo = String(res.detail || res.reason || 'la plataforma dijo que no'); continue; }
    const abierto = (Array.isArray(res.value) ? res.value : []).find((p) => p && p.sourceBranch === rama && p.sourceCommit === sha);
    if (abierto) return { pedido: Number(abierto.number) || null, rama, motivo: null };
    motivo = motivo || `la rama ${rama} no tiene un pedido abierto con esa punta`;
  }
  return { pedido: null, rama: null, motivo };
}

module.exports = { puntaDePedidoAbierto, TOPE_MS };
