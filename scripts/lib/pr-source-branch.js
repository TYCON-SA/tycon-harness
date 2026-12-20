'use strict';
/**
 * pr-source-branch.js — la rama de origen de un pedido, preguntada a su plataforma, para el freno de pedidos.
 *
 * Actualizar un pedido lo nombra por número y no dice su rama: sin ella, el freno no puede saber si
 * `--delete-source-branch true` borraría `dev`. Esto la pregunta con la operación `change-request.read` del conector
 * de la plataforma del repo donde corre el comando (el de su `origin`), con un tope de tiempo. Lo que no pudo leer
 * —sin remoto de una plataforma, sin credencial, otro repo, se acabó el tiempo— es `null` con su motivo: quien llama
 * decide como si no la tuviera.
 *
 *   ramaDeOrigen({ number, cwd, org, platform, byOrganization, timeoutMs, env }) → { rama: string|null, motivo: string|null, repo }
 *
 * `byOrganization`: con `org` y `platform`, se pregunta directo por la organización y el número, sin mirar el remoto de
 * la carpeta (en Azure DevOps el número es de toda la organización: un pedido de otro repo de la misma organización
 * también se lee).
 *
 * `repo`: el repo del pedido como lo dio la plataforma (`{ org, project, repo }`), o null. Con él el freno sabe si el
 * pedido es del repo que entra sólo con el sí del dueño, aunque la carpeta sea de otro repo.
 *
 * `platform`: la plataforma a la que va el comando. Si el `origin` es de otra, no se pregunta: el pedido con ese número
 * sería de otro lado.
 *
 * `org`: la organización que nombra el comando, si nombra una. Si es la del remoto, se pregunta en el repo de la carpeta.
 * Si no lo es, o la carpeta no es de un repo de esa plataforma, se le pregunta al conector de la plataforma del comando
 * en ESA organización, por el número (`byOrganization`); un conector que no sabe leerlo así contesta que no.
 */
const path = require('path');
const { spawnSync } = require('child_process');

const TOPE_MS = 8000;
const PLATFORM = path.join(__dirname, 'platform', 'platform.js');

// ¿La organización escrita en el comando es la del remoto? El nombre solo, o una dirección que termina en él. Cualquier
// otra forma no se da por la misma: sin verlo, no se pregunta.
function mismaOrg(texto, org) {
  const t = String(texto || '').trim().replace(/\/+$/, '').toLowerCase();
  const o = String(org || '').toLowerCase();
  return Boolean(o) && (t === o || t.endsWith(`/${o}`));
}

function ramaDeOrigen({ number, cwd, org = null, platform = null, byOrganization = false, timeoutMs = TOPE_MS, env = process.env } = {}) {
  const n = Number(number);
  if (!Number.isInteger(n) || n <= 0) return { rama: null, motivo: 'el número del pedido no se puede leer' };
  let repo = null;
  let motivo = null;
  // `byOrganization`: quien llama sabe que el número nombra un solo pedido en la organización (Azure DevOps) y quiere ESE
  // pedido, sea del repo de la carpeta o de otro: se pregunta directo por la organización, sin mirar el remoto
  const directo = byOrganization && org !== null && Boolean(platform);
  if (!directo) try {
    const { hostOf } = require(path.join(__dirname, '..', 'tools', 'merge-pr.js'));
    const { identityFromRemote } = require(PLATFORM);
    const donde = hostOf(cwd || process.cwd());
    if (donde.problem) motivo = donde.problem;
    else {
      repo = identityFromRemote(donde);
      if (!repo) motivo = 'el repo de esta carpeta no es de una plataforma conocida';
    }
  } catch (e) {
    motivo = `no pude leer el remoto: ${(e && e.message) || e}`;
  }
  if (repo && platform && repo.platform !== platform) {
    motivo = `el origin de esta carpeta es de ${repo.platform}, no de la plataforma del comando`; repo = null;
  }
  if (repo && org !== null && !mismaOrg(org, repo.org)) {
    motivo = `no veo que la organización del comando (${org}) sea la del repo de esta carpeta (${repo.org})`; repo = null;
  }
  // Sin el repo de la carpeta, un comando con su organización escrita va a ESA organización: se le pregunta al conector
  // de la plataforma del comando por la organización, tal como está escrita, y el número. El conector decide si la sabe
  // leer y si ahí el número nombra un solo pedido; si no, contesta que no y la rama queda sin leer. Sin organización
  // escrita no se pregunta: el comando tomaría la de la carpeta o la de su configuración.
  let porOrganizacion = false;
  if (!repo && org !== null && platform) {
    repo = { platform, org: String(org) };
    porOrganizacion = true;
  }
  if (!repo) return { rama: null, motivo };
  // stable-data: el tope de la lectura cuenta desde ahora; no se compara con nada guardado
  const args = JSON.stringify({ number: n, deadlineMs: Date.now() + timeoutMs - 500, ...(porOrganizacion ? { byOrganization: true } : {}) });
  const r = spawnSync(process.execPath, [PLATFORM, 'change-request.read', '--repo', JSON.stringify(repo), '--args', args],
    { cwd: cwd || process.cwd(), env, encoding: 'utf8', timeout: timeoutMs, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  if (r.error) return { rama: null, motivo: r.error.code === 'ETIMEDOUT' ? 'se acabó el tiempo' : r.error.message };
  let res = null;
  try { res = JSON.parse(String(r.stdout || '').trim().split('\n').pop()); } catch (_) { /* abajo */ }
  if (!res || typeof res !== 'object') return { rama: null, motivo: 'la plataforma no contestó' };
  // `noExiste`: la plataforma contestó, y el pedido no está ahí (no es que no se pudo preguntar)
  if (!res.ok) return { rama: null, motivo: String(res.detail || res.reason || 'la plataforma dijo que no'), noExiste: res.reason === 'no_encontrado' };
  const rama = res.value && typeof res.value.sourceBranch === 'string' && res.value.sourceBranch.trim() ? res.value.sourceBranch : null;
  const r0 = res.value && res.value.repository;
  const deRepo = r0 && typeof r0 === 'object' && typeof r0.repo === 'string' && r0.repo
    ? { org: r0.org ? String(r0.org) : null, project: r0.project ? String(r0.project) : null, repo: r0.repo } : null;
  return rama ? { rama, motivo: null, repo: deRepo } : { rama: null, motivo: 'la plataforma no dio la rama', repo: deRepo };
}

module.exports = { ramaDeOrigen, mismaOrg, TOPE_MS };
