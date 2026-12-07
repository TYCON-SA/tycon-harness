#!/usr/bin/env node
'use strict';
/**
 * pre-push-ci-queue.js — el freno de empujes: no se empuja una rama de pedido al repo del arnés si ya hay 3 pedidos con
 * su CI corriendo o esperando máquina.
 *
 * EL CASO. Las sesiones de una máquina empujan cada una cuando termina. La plataforma tiene una cantidad fija de máquinas
 * para la CI: con muchos empujes a la vez, las ejecuciones se apilan, la cola se queda quieta una hora y ningún pedido
 * termina (21/11, 23/11 y 7/12, con 24 esperando). Este freno es el turno: con menos de 3 pedidos con la CI en marcha el
 * empuje sale; con 3 o más, no, y el aviso dice cuántos y cuáles. El primero que vuelve a empujar cuando baja, entra.
 *
 * QUÉ CUENTA. Los pedidos abiertos del repo, distintos, que tienen alguna ejecución de la CI en cola o en curso (también
 * las que nombran el pedido y no la rama). No cuenta el pedido de la rama que se empuja (su ejecución nueva reemplaza la
 * vieja), ni main, ni la cola de merge, que tiene su propio tope.
 *
 * CÓMO PREGUNTA. Por la capa de plataforma (scripts/lib/platform/platform.js), con el conector del repo: la cola de la CI
 * (`queue.read`, con la rama, el pedido y si es de la cola de merge de cada ejecución) y los pedidos abiertos
 * (`change-request.list`, sin leer los controles de cada uno). El núcleo no nombra la plataforma.
 *
 * CUÁNDO MIRA. Sólo en un empuje de una rama al repo del arnés (el mismo repo de donde viene el arnés instalado, por su
 * identidad), desde una máquina con el perfil del equipo que lo mantiene: otra organización, otro repo, borrar una rama
 * o empujar sólo una marca no lo tocan. No hay variable que lo apague ni excepción: el freno mismo es el turno.
 *
 * SIN RESPUESTA. Si no se puede preguntar (el repo no está declarado, el conector no lee la cola o no dice de qué pedido
 * es cada ejecución, sin red, una respuesta que no llega a tiempo), el empuje sale y lo dice en una línea: no frena a
 * ciegas.
 *
 * La llama el pre-push global (scripts/hooks/git-pre-push-global.sh) después de las reglas del repo, con el nombre y la
 * dirección del remoto como argumentos y la entrada de git. Sale 0 (sale el empuje) o 1 (no sale).
 * Casos: scripts/tests/pre-push-ci-queue.test.js
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
// el tope de pedidos con la CI en marcha; con éste o más, el empuje espera
const MAX_RUNNING = 3;
const ZERO = /^0+$/;

/** Las ramas que se empujan (no las que se borran ni las marcas), de la entrada de git. */
function pushedBranches(input) {
  const out = [];
  for (const line of String(input || '').split('\n')) {
    const [, localSha, remoteRef] = line.trim().split(/\s+/);
    if (!remoteRef || !localSha || ZERO.test(localSha)) continue;
    const m = /^refs\/heads\/(.+)$/.exec(remoteRef);
    if (m) out.push(m[1]);
  }
  return out;
}

/**
 * Los pedidos que cuentan: abiertos, distintos, con alguna ejecución en cola o en curso. `runs` es lo que devuelve
 * `queue.read` (`branch`, `changeRequest`, `mergeQueue`), `open` lo de `change-request.list` (`number`, `sourceBranch`),
 * `pushed` las ramas que se empujan. Devuelve `{ running: [{ number, branch }], unknown }`: `unknown` cuenta las
 * ejecuciones que no dicen de qué rama ni de qué pedido son.
 */
function countRunning({ runs, open, pushed }) {
  const byBranch = new Map(open.map((p) => [String(p.sourceBranch), Number(p.number)]));
  const branchOf = new Map(open.map((p) => [Number(p.number), String(p.sourceBranch)]));
  const found = new Map();
  let unknown = 0;
  for (const r of runs) {
    if (!r || r.mergeQueue === true || r.branch === 'main') continue;
    const n = r.changeRequest !== undefined ? Number(r.changeRequest) : (r.branch !== undefined ? byBranch.get(r.branch) : undefined);
    if (r.changeRequest === undefined && r.branch === undefined) { unknown++; continue; }
    if (n === undefined || !branchOf.has(n) || pushed.includes(branchOf.get(n))) continue;
    if (!found.has(n)) found.set(n, { number: n, branch: branchOf.get(n) });
  }
  return { running: [...found.values()].sort((a, b) => a.number - b.number), unknown };
}

/** El repo del arnés que corre, si el remoto es ése: su identidad en la capa de plataforma; si no, null. */
function harnessRepo(remoteUrl, { H = require(path.join(ROOT, 'scripts', 'lib', 'harness-repo.js')), P = require(path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js')), root = ROOT } = {}) {
  const id = H.identidadRemoto(remoteUrl);
  const own = H.resolverRemoto(root).id;
  if (!id || !own || !H.mismaIdentidad(id, own)) return null;
  try { return P.identityByName(id.ruta, { tree: root }) || { undeclared: id.ruta }; } catch (_) { return { undeclared: id.ruta }; }
}

/** ¿La máquina tiene el perfil del equipo que mantiene el arnés? Lo mismo que el freno de publicación. */
function ownerMachine(top) {
  try { return require(path.join(__dirname, 'public-push-guard.js')).machineOrg(top) === 'owner'; } catch (_) { return false; }
}

/** Le pregunta a la plataforma del repo por la cola de la CI y los pedidos abiertos. `{ ok, runs, open, why }`. */
async function askPlatform(repo, { env = process.env, P = require(path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js')), TR = require(path.join(ROOT, 'scripts', 'lib', 'team-repos.js')) } = {}) {
  const c = P.connector(TR.connectorOf(repo.platform), env);
  if (c.problem) return { ok: false, why: c.problem };
  const opts = { env, repo, tree: ROOT };
  const q = await P.call(c.manifest, 'queue.read', { repos: [P.nameOf(repo)] }, opts);
  if (!q.ok) return { ok: false, why: `la cola de la CI: ${q.detail || q.reason}` };
  const l = await P.run('change-request.list', { checks: false }, opts);
  if (!l.ok) return { ok: false, why: `los pedidos abiertos: ${l.detail || l.reason}` };
  if (!Array.isArray(q.value) || !Array.isArray(l.value)) return { ok: false, why: 'la plataforma contestó algo que no entiendo' };
  return { ok: true, runs: q.value, open: l.value };
}

/** La decisión, con lo que toca la máquina inyectable: `{ code, lines }`. `code` 0 = sale, 1 = no sale. */
async function decide({ remoteUrl, input, top, repoOf = harnessRepo, isOwner = ownerMachine, ask = askPlatform }) {
  const pushed = pushedBranches(input);
  if (!pushed.length || pushed.every((b) => b === 'main')) return { code: 0, lines: [] };
  const repo = repoOf(remoteUrl);
  if (!repo || !isOwner(top)) return { code: 0, lines: [] };
  const warn = (why) => ({ code: 0, lines: [`⚠ no pude contar los pedidos con la CI en marcha (${why}): el empuje sale igual.`] });
  if (repo.undeclared) return warn(`el repo ${repo.undeclared} no está declarado en team-repos.json`);
  let g;
  try { g = await ask(repo); } catch (e) { g = { ok: false, why: (e && e.message) || String(e) }; }
  if (!g.ok) return warn(g.why);
  const { running, unknown } = countRunning({ runs: g.runs, open: g.open, pushed });
  if (running.length < MAX_RUNNING) {
    return unknown ? warn(`${unknown} ejecución(es) no dicen de qué pedido son, y con ${running.length} no llega al tope`) : { code: 0, lines: [] };
  }
  const lista = running.map((p) => `#${p.number} (${p.branch})`).join(', ');
  return {
    code: 1,
    lines: [
      `⛔ EMPUJE EN ESPERA — hay ${running.length} pedidos del arnés con su CI corriendo o esperando máquina, y el tope es ${MAX_RUNNING}: ${lista}.`,
      '   Con más, las ejecuciones se apilan y ninguna termina. Esperá el turno de la coordinadora y volvé a empujar cuando baje: el primero que reintenta, entra.',
      '   Nada salió.',
    ],
  };
}

async function main(argv) {
  const remoteUrl = argv[1] || '';
  if (argv.includes('--input-unreadable')) return 0;   // sin saber qué se empuja, no se cuenta nada: decide el freno de publicación
  let input = '';
  try { input = fs.readFileSync(0, 'utf8'); } catch (_) { return 0; }
  const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8', windowsHide: true }).stdout;
  const d = await decide({ remoteUrl, input, top: String(top || '').trim() || null });
  for (const l of d.lines) process.stderr.write(`${l}\n`);
  return d.code;
}

if (require.main === module) main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { process.stderr.write(`⚠ el freno de empujes no pudo correr (${(e && e.message) || e}): el empuje sale igual.\n`); process.exit(0); });

module.exports = { pushedBranches, countRunning, harnessRepo, askPlatform, decide, MAX_RUNNING };
