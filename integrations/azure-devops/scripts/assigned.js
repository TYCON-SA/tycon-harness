'use strict';
// assigned.js — lo asignado a la persona del az de esta máquina, en toda la organización de Azure DevOps
// (`assigned.list` con `mine: true`). Lo pide la máquina de cada dev con su propia sesión de az (my-assigned.js de la
// oficina), así el sitio de la organización no necesita una credencial con lectura de todo.
//
// Una WIQL de organización (`[System.AssignedTo] = @Me`, sin proyecto: el `@Me` ya acota a la persona), los campos en
// lotes de 200 y las categorías del estado de cada tipo en su proyecto, con la caché del aviso de dependencias. Abierto
// es la CATEGORÍA del estado (`Proposed` o `InProgress`), como la lectura de cada noche; cada fila es la `fila` de la
// noche. Si un proyecto que aparece no se puede medir, la respuesta entera es no_medido: una lista sin un proyecto no es
// «lo tuyo».
//
// La organización sale sólo de la configuración de la máquina (`ado.org`), como los despliegues: un argumento podría
// mandar la credencial de az a otro host. az corre con el entorno del conector y el comando de `TYCON_ADO_CMD` de ese
// entorno (por defecto `az`). Sin `mine` contesta no_soportado: lo de todos lo lee la noche con su propio código.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { azConsoleCall, internos: { orgDe, linkOrg, timeLeft, fromHarness } } = require('./work-items.js');

const LOTE = 200;
const ABIERTAS = new Set(['Proposed', 'InProgress']);
const CAMPOS = ['System.Id', 'System.TeamProject', 'System.WorkItemType', 'System.State', 'System.AssignedTo', 'Microsoft.VSTS.Common.StateChangeDate', 'System.Tags', 'System.Title', 'System.ChangedDate'];
const WIQL = 'SELECT [System.Id] FROM WorkItems WHERE [System.AssignedTo] = @Me ORDER BY [System.Id]';

const no = (reason, detail) => ({ ok: false, reason, detail });
const recortar = (t, n = 200) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, n) || '(sin salida)';

/** El motivo del contrato de una falla de az, por su texto. */
function motivoDe(texto) {
  if (/TF400813|TF401444|HTTP 401|\b401\b|az login|not authorized|unauthorized/i.test(texto)) return 'sin_credencial';
  if (/ENOTFOUND|ETIMEDOUT|ECONNREFUSED|ECONNRESET|getaddrinfo|timed out|Max retries exceeded|connection/i.test(texto)) return 'red';
  return 'no_medido';
}

/**
 * La llamada a az con el mismo contrato que `crearAz` del aviso de dependencias (`(args, { valida }) → { ok, valor,
 * motivo }`), pero con el entorno del conector y su comando: `crearAz` lanza con el del proceso.
 */
function azDe(ctx, org, platform = process.platform) {
  const env = ctx.env || process.env;
  const cmd = env.TYCON_ADO_CMD || 'az';
  return function az(args, { valida = null } = {}) {
    const timeout = timeLeft(ctx);
    if (timeout <= 0) return { ok: false, motivo: 'tope: se acabó el tiempo antes de preguntar' };
    // como la lectura: en Windows `az` es un az.cmd, que lanzado directo no se encuentra
    const call = azConsoleCall(cmd, [...args, '--org', org, '-o', 'json'], platform);
    if (call.problem) return { ok: false, motivo: call.problem };
    let r;
    try {
      r = spawnSync(call.file, call.args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout, env, shell: call.shell, windowsHide: true });
    } finally { call.cleanup(); }
    // cortada por la hora límite de quien llama: es una lectura que no se hizo, no la red
    if (r.error && r.error.code === 'ETIMEDOUT' && Number.isFinite(ctx.deadlineMs)) return { ok: false, motivo: `tope: ${path.basename(cmd)} tardó más de lo que había` };
    if (r.error) return { ok: false, motivo: `${path.basename(cmd)} no se pudo ejecutar (${r.error.code || r.error.message})` };
    if (r.status !== 0) return { ok: false, motivo: `az salió ${r.status}: ${recortar(r.stderr || r.stdout)}` };
    let valor;
    try { valor = JSON.parse(r.stdout); } catch { return { ok: false, motivo: `la respuesta no es JSON: ${recortar(r.stdout, 120)}` }; }
    const m = valida ? valida(valor) : null;
    return m ? { ok: false, motivo: m } : { ok: true, valor };
  };
}

function leerMios(args, ctx) {
  if (!args || args.mine !== true) return no('no_soportado', 'Azure DevOps atiende lo asignado sólo para la persona de esta máquina (mine); lo de todos lo lee la noche');
  const rota = ctx.configProblem('ado');
  if (rota) return no('no_medido', `no pude leer la configuración de esta máquina: ${rota}`);
  const escrita = ctx.configValue('ado.org');
  if (!escrita) return no('sin_credencial', 'falta la organización de Azure DevOps de esta máquina: harness.js config set ado.org <organización>');
  // az pide la dirección de la organización: un nombre suelto se la da. Un valor que no se reconoce va como está escrito
  const o = orgDe(escrita);
  const org = o.problem ? escrita : o.org;
  const enlazada = linkOrg(ctx, org);
  const { fila } = fromHarness(ctx, 'nightly', 'assigned', 'assigned-items.js');
  const { cacheDeCategorias } = require('./dependency-notices.js');
  const az = azDe(ctx, org);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'asignados-mios-'));
  try {
    const q = path.join(tmp, 'wiql.json');
    fs.writeFileSync(q, JSON.stringify({ query: WIQL }));
    const r = az(['devops', 'invoke', '--area', 'wit', '--resource', 'wiql', '--http-method', 'POST', '--in-file', q, '--api-version', '7.1'],
      { valida: (v) => (v && Array.isArray(v.workItems) ? null : 'la consulta no trae la lista de pedidos (workItems)') });
    if (!r.ok) return no(motivoDe(r.motivo), `lo asignado: ${r.motivo}`);
    const ids = r.valor.workItems.map((w) => Number(w && w.id)).filter(Number.isInteger);
    const hoy = new Date().toISOString().slice(0, 10);
    const categoriasDe = cacheDeCategorias(az);
    const value = [];
    for (let i = 0; i < ids.length; i += LOTE) {
      const b = path.join(tmp, 'lote.json');
      fs.writeFileSync(b, JSON.stringify({ ids: ids.slice(i, i + LOTE), fields: CAMPOS }));
      const l = az(['devops', 'invoke', '--area', 'wit', '--resource', 'workitemsbatch', '--http-method', 'POST', '--in-file', b, '--api-version', '7.1'],
        { valida: (v) => (v && Array.isArray(v.value) ? null : 'los campos de los pedidos no volvieron (value)') });
      if (!l.ok) return no(motivoDe(l.motivo), `los campos de lo asignado: ${l.motivo}`);
      for (const w of l.valor.value) {
        const f = (w && w.fields) || {};
        const p = fila(w, { hoy, org: enlazada });
        if (!Number.isInteger(p.id) || !p.asignado || !p.proyecto) continue;
        // el tipo y el estado ENTEROS para juzgar: la fila los guarda recortados
        const c = categoriasDe(f['System.TeamProject'], f['System.WorkItemType']);
        if (!c.categorias) return no('no_medido', c.motivo || `no pude leer las categorías de estado de ${p.proyecto}`);
        // un estado que su tipo ya no declara no está abierto para ese tipo
        if (!Object.prototype.hasOwnProperty.call(c.categorias, f['System.State'])) continue;
        if (ABIERTAS.has(c.categorias[f['System.State']])) value.push(p);
      }
    }
    return { ok: true, value };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

module.exports = { 'assigned.list': leerMios };
// para las pruebas: cómo se lanza az en cada plataforma, fuera del mapa de operaciones
Object.defineProperty(module.exports, 'azDe', { value: azDe, enumerable: false });
