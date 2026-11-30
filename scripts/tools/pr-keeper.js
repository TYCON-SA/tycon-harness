#!/usr/bin/env node
'use strict';
/*
 * pr-keeper.js — el cuidador de pedidos de una máquina (guides/coordination.md §«El cuidador de pedidos»).
 *
 * Después de abrir un pedido, nadie lo mira hasta que alguien se acuerda: la caída de la cola, el choque con main o un
 * control en rojo se ven tarde. El cuidador mira cada pedido abierto de los repos del arnés hasta que entra o se cierra, y
 * avisa a la coordinadora una vez por pedido, por causa y por punta. Esta es la fase 1: mira y avisa, no empuja.
 *
 * UNA SOLA LECTURA. Cada vuelta corre la lectura de fondo del aviso de arranque (`refrescar` de
 * scripts/hooks/stuck-pr-notice.js: la lista de pedidos abiertos de cada repo por la capa de plataforma, la cola, las
 * alertas de main, lo de afuera y los pedidos de la persona) y deja, además, un estado por pedido en
 * `<estado>/pr-keeper/prs/`. Con el cuidador vivo, el aviso de arranque y el turno de la coordinadora leen esa foto y no
 * salen a la red, y `coordination.js pr-wait --number` espera a que el cuidador vea el pedido cerrado. Sin cuidador vivo,
 * los tres hacen lo de siempre.
 *
 * EL RE-ENCOLADO: la lectura de fondo re-encola, una vez por punta, un pedido que ya había pedido entrar (se cayó de la
 * cola o tenía auto-merge) y quedó afuera después de un empuje, si está aprobado, limpio y en verde. El cuidador lo
 * conserva tal cual (decisión de la coordinadora del 30/11): un pedido que nunca pidió entrar, nunca. No encola por
 * primera vez ni mezcla: eso es de la coordinadora.
 *
 * QUÉ AVISA, de cada pedido abierto que no es borrador ni de un bot, con lo que hay que hacer:
 *   conflict   choca con su destino
 *   behind     le falta lo último de su destino (la regla de la rama pide estar al día)
 *   ci-red     sus comprobaciones de la punta están en rojo
 *   codeql     su análisis de seguridad está en rojo
 * Las caídas de la cola y los listos sin encolar ya salen en cada turno de la coordinadora: no se repiten acá. Un aviso
 * sale una vez por `<repo>#<número>:<causa>@<punta>`; una punta nueva con la misma causa es otra noticia.
 *
 * UNO POR MÁQUINA: `run` anota su proceso en `keeper.json` y, con otro cuidador vivo, sale sin hacer nada. Lo lanza la
 * coordinadora confirmada, de fondo (su turno le dice el comando cuando no corre), y termina solo cuando la máquina lleva
 * tres vueltas seguidas sin coordinadora confirmada y viva.
 *
 *   run [--interval <s>]   una vuelta cada <s> segundos (540) hasta que no haya coordinadora
 *   once                   una vuelta y termina
 *   status [--json]        si corre, su última vuelta y lo que ve de cada pedido
 *
 * Variables: TYCON_PR_KEEPER_INTERVAL_S (540). Sale 0 salvo argumentos mal escritos (2).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const { stateDir } = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js'));

// cada 9 minutos: la foto queda siempre por debajo de los 10 que el aviso da por vigentes
const INTERVALO_S = 540;
// el cuidador se da por muerto si no late en dos vueltas y cinco minutos
const vencidoMs = (intervaloS) => (2 * intervaloS + 300) * 1000;
// un pedido cerrado se recuerda una semana: lo lee pr-wait de quien llega tarde
const CERRADO_DIAS = 7;
// las vueltas seguidas sin coordinadora que lo terminan
const SIN_COORDINADORA_MAX = 3;
// los avisos que esperan a la coordinadora: los más viejos se caen
const PENDIENTES_MAX = 20;
const DIA_MS = 24 * 3600000;

const dirDe = (home) => path.join(stateDir(home), 'pr-keeper');
const latidoDe = (home) => path.join(dirDe(home), 'keeper.json');
const prsDe = (home) => path.join(dirDe(home), 'prs');
const avisosDe = (home) => path.join(dirDe(home), 'notices.json');
const fotoDe = (home) => path.join(stateDir(home), 'stuck-prs-photo.json');

const claveDe = (repo) => [repo.org, repo.project, repo.repo].filter((v) => v != null && v !== '').join('/');
// un archivo por pedido: la clave del repo sin barras ni espacios, y el número
const archivoDe = (home, clave, n) => path.join(prsDe(home), `${encodeURIComponent(clave)}#${Number(n)}.json`);
// lo que llega de la plataforma va al contexto de un agente: en una línea, sin invisibles ni `<>`
const limpio = (t, n) => String(t || '').replace(/#{2,}/g, '#').replace(/\s+/g, ' ').replace(/[\p{Cc}\p{Cf}<>]/gu, '').trim().slice(0, n);
const esBot = (a) => /\[bot\]$|^app\/|^(dependabot|renovate)\b/i.test(String(a || ''));

function leerJson(archivo) { try { return JSON.parse(fs.readFileSync(archivo, 'utf8')); } catch { return null; } }
function escribirJson(archivo, valor) {
  fs.mkdirSync(path.dirname(archivo), { recursive: true });
  const tmp = `${archivo}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(valor));
  fs.renameSync(tmp, archivo);
}
const procesoVivo = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

/**
 * El cuidador vivo de esta máquina: `{ pid, beatAt, interval }`, o null. Vivo es con su proceso en pie y un latido de
 * hace menos de dos vueltas y cinco minutos: un proceso colgado no cuenta.
 */
function alive({ home = os.homedir(), now = Date.now(), vivo = procesoVivo } = {}) {
  const k = leerJson(latidoDe(home));
  if (!k || !Number.isInteger(k.pid) || k.pid <= 0) return null;
  const intervalo = Number.isFinite(k.interval) && k.interval > 0 ? k.interval : INTERVALO_S;
  const beat = Date.parse(k.beatAt);
  if (!Number.isFinite(beat) || now - beat > vencidoMs(intervalo) || !vivo(k.pid)) return null;
  return { pid: k.pid, beatAt: k.beatAt, interval: intervalo };
}

// Qué hacer con cada causa. El núcleo dice qué se hace; el comando de cada plataforma es de su conector
// (guides/constitution.md), y lo trae la fase 2 junto con la operación que trae main.
const SEGUIR = {
  conflict: (p) => `traé ${limpio(p.baseBranch || 'main', 60)} a su rama y resolvé el choque`,
  behind: (p) => `traé ${limpio(p.baseBranch || 'main', 60)} a su rama`,
  'ci-red': () => 'mirá qué comprobación falló en su punta',
  codeql: () => 'mirá la alerta en su punta',
};

const QUE = {
  conflict: 'choca con su destino',
  behind: 'le falta lo último de su destino',
  'ci-red': 'tiene sus comprobaciones en rojo',
  codeql: 'tiene su análisis de seguridad en rojo',
};

/** Las causas de un pedido abierto, en el orden en que se avisan. Un borrador o uno de un bot no avisa nada. */
function causesOf(p) {
  if (!p || p.draft || esBot(p.author)) return [];
  const causas = [];
  if (p.mergeState === 'conflict') causas.push('conflict');
  else if (String(p.mergeStatus || '').toUpperCase() === 'BEHIND') causas.push('behind');
  if (['FAILURE', 'ERROR'].includes(String(p.ciState || '').toUpperCase())) causas.push('ci-red');
  if (p.codeScanning && p.codeScanning.estado === 'rojo') causas.push('codeql');
  return causas;
}

/** El renglón de un aviso, para la coordinadora. */
function lineaDe(repo, p, causa) {
  const motivo = causa === 'codeql' && p.codeScanning && p.codeScanning.motivo ? ` (${limpio(p.codeScanning.motivo, 120)})` : '';
  return `pedido ${Number(p.number)} (${limpio(repo.repo, 60)}) ${QUE[causa]}${motivo}: ${SEGUIR[causa](p)} · ${limpio(p.sourceBranch, 120)}`;
}

/** El estado de un pedido abierto como lo guarda el cuidador. */
function estadoAbierto(clave, p, ahora) {
  return {
    repo: clave, number: Number(p.number), state: 'open', seenAt: new Date(ahora).toISOString(),
    title: limpio(p.title, 200), branch: limpio(p.sourceBranch, 200), head: String(p.sourceCommit || ''),
    draft: p.draft === true, mergeState: p.mergeState || null, mergeStatus: p.mergeStatus || null,
    ciState: p.ciState || null, inQueue: p.inQueue === undefined ? null : p.inQueue, autoComplete: p.autoComplete === true,
    lastQueueDrop: p.lastQueueDrop || null, codeScanning: p.codeScanning || null, causes: causesOf(p),
  };
}

/** Los pedidos guardados de un repo: `{ <número>: estado }`. */
function guardadosDe(home, clave) {
  const out = {};
  let nombres = [];
  try { nombres = fs.readdirSync(prsDe(home)); } catch { return out; }
  const pre = `${encodeURIComponent(clave)}#`;
  for (const f of nombres) {
    if (!f.startsWith(pre) || !f.endsWith('.json')) continue;
    const e = leerJson(path.join(prsDe(home), f));
    if (e && Number.isInteger(e.number)) out[e.number] = e;
  }
  return out;
}

/** La lectura de un pedido por su número, por la capa de plataforma. */
function leerUno(repo, number, tree) {
  const platform = require(path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js'));
  return platform.run('change-request.read', { number }, { env: process.env, repo, tree });
}

/**
 * Una vuelta: la lectura única, el estado de cada pedido y los avisos nuevos. `refresh` y `readOne` se pasan en las
 * pruebas. `{ ok, problems, open, closed, notices }`.
 */
async function pass({ home = os.homedir(), tree = path.resolve(process.env.TYCON_TREE || ROOT), now = Date.now(), refresh, readOne = leerUno } = {}) {
  const SPN = require(path.join(ROOT, 'scripts', 'hooks', 'stuck-pr-notice.js'));
  const problems = [];
  const declarados = SPN.reposDelArnes(tree);
  if (declarados.problema) return { ok: false, problems: [declarados.problema], open: 0, closed: 0, notices: 0 };
  try { await (refresh || ((t) => SPN.refrescar(t, home)))(tree); } catch (e) { problems.push(`la lectura se cayó (${(e && e.message) || e})`); }
  const foto = leerJson(fotoDe(home));
  if (!foto || !foto.lecturas) return { ok: false, problems: [...problems, 'sin foto de la lectura'], open: 0, closed: 0, notices: 0 };
  const avisos = leerJson(avisosDe(home)) || {};
  const enviados = avisos.sent && typeof avisos.sent === 'object' ? avisos.sent : {};
  const pendientes = Array.isArray(avisos.pending) ? avisos.pending : [];
  const vigentes = new Set();
  let abiertos = 0;
  let cerrados = 0;
  let nuevos = 0;
  for (const repo of declarados.repos) {
    const clave = claveDe(repo);
    const r = foto.lecturas[clave];
    if (!r || r.reason === 'no_soportado') continue;
    if (!r.ok || !Array.isArray(r.value)) { problems.push(`${limpio(repo.repo, 60)}: ${limpio(r.detail || r.reason, 160)}`); continue; }
    const guardados = guardadosDe(home, clave);
    const vistos = new Set();
    for (const p of r.value) {
      if (!p || !Number.isInteger(Number(p.number))) continue;
      vistos.add(Number(p.number));
      const e = estadoAbierto(clave, p, now);
      escribirJson(archivoDe(home, clave, p.number), e);
      abiertos += 1;
      for (const causa of e.causes) {
        const k = `${clave}#${e.number}:${causa}@${e.head}`;
        vigentes.add(k);
        if (enviados[k]) continue;
        enviados[k] = new Date(now).toISOString();
        pendientes.push({ key: k, line: lineaDe(repo, p, causa), at: enviados[k] });
        nuevos += 1;
      }
    }
    // los que ya no están abiertos: entraron o se cerraron. Se lee cada uno; si no se puede, sigue como estaba
    for (const [n, e] of Object.entries(guardados)) {
      if (vistos.has(Number(n))) continue;
      if (e.state !== 'open') {
        if (now - Date.parse(e.closedAt || e.seenAt) > CERRADO_DIAS * DIA_MS) { try { fs.rmSync(archivoDe(home, clave, n), { force: true }); } catch { /* la próxima */ } }
        continue;
      }
      let x;
      try { x = await readOne(repo, Number(n), tree); } catch (err) { x = { ok: false, detail: (err && err.message) || String(err) }; }
      const estado = x && x.ok && x.value ? x.value.state : null;
      if (estado === 'merged' || estado === 'closed') {
        escribirJson(archivoDe(home, clave, n), { ...e, state: estado, closedAt: new Date(now).toISOString(), mergeCommit: x.value.mergeCommit || null, causes: [] });
        cerrados += 1;
      } else if (estado !== 'open') problems.push(`pedido ${Number(n)} (${limpio(repo.repo, 60)}): no pude leer si entró (${limpio((x && (x.detail || x.reason)) || 'sin estado', 120)})`);
    }
  }
  // lo enviado de pedidos o puntas que ya no tienen esa causa se olvida: si vuelve con otra punta, es otra noticia
  const sent = Object.fromEntries(Object.entries(enviados).filter(([k]) => vigentes.has(k)));
  try { escribirJson(avisosDe(home), { pending: pendientes.slice(-PENDIENTES_MAX), sent }); } catch (e) { problems.push(`no pude guardar los avisos (${e.code || e.message})`); }
  return { ok: problems.length === 0, problems, open: abiertos, closed: cerrados, notices: nuevos };
}

/** Los avisos que esperan a la coordinadora, y los da por entregados: `[renglón]`. */
function takeNotices({ home = os.homedir() } = {}) {
  const a = leerJson(avisosDe(home));
  if (!a || !Array.isArray(a.pending) || !a.pending.length) return [];
  escribirJson(avisosDe(home), { ...a, pending: [] });
  return a.pending.map((x) => String(x.line || '')).filter(Boolean);
}

/**
 * Lo que el cuidador vivo sabe de un pedido: `{ state, seenAt }`, o null si no corre, no lo mira o lo vio hace más de
 * lo que tarda en dar dos vueltas (entonces quien pregunta lee por su cuenta).
 */
function prState({ home = os.homedir(), repo, number, now = Date.now(), vivo } = {}) {
  const k = alive({ home, now, ...(vivo ? { vivo } : {}) });
  if (!k) return null;
  const e = leerJson(archivoDe(home, repo, number));
  if (!e || typeof e.state !== 'string') return null;
  const visto = Date.parse(e.state === 'open' ? e.seenAt : e.closedAt || e.seenAt);
  if (e.state === 'open' && !(now - visto <= vencidoMs(k.interval))) return null;
  return { state: e.state, seenAt: e.seenAt };
}

function latir(home, intervalo, extra = {}) {
  const previo = leerJson(latidoDe(home)) || {};
  escribirJson(latidoDe(home), { ...previo, pid: process.pid, interval: intervalo, beatAt: new Date().toISOString(), ...extra });
}

/** El bucle de la máquina. `{ code, text }`. `coordinadora`, `vuelta`, `sleep` y `vueltas` se pasan en las pruebas. */
async function run({ home = os.homedir(), intervalo = INTERVALO_S, coordinadora, vuelta = (h) => pass({ home: h }), sleep = (ms) => new Promise((ok) => setTimeout(ok, ms)), vueltas = Infinity } = {}) {
  const otro = alive({ home });
  if (otro && otro.pid !== process.pid) return { code: 0, text: `ya hay un cuidador en esta máquina (proceso ${otro.pid}): no lanzo otro` };
  const hayCoordinadora = coordinadora || (() => Boolean(require(path.join(__dirname, 'coordination.js')).confirmedCoordinator(home)));
  latir(home, intervalo, { startedAt: new Date().toISOString() });
  const soltar = () => { try { const k = leerJson(latidoDe(home)); if (k && k.pid === process.pid) fs.rmSync(latidoDe(home), { force: true }); } catch { /* vence solo */ } };
  process.once('SIGTERM', () => { soltar(); process.exit(0); });
  let sinCoordinadora = 0;
  try {
    for (let i = 0; i < vueltas; i++) {
      const r = await vuelta(home);
      latir(home, intervalo, { lastPass: { at: new Date().toISOString(), ok: r.ok, problems: r.problems.slice(0, 5), open: r.open, notices: r.notices } });
      let hay = false;
      try { hay = hayCoordinadora(); } catch { hay = false; }
      sinCoordinadora = hay ? 0 : sinCoordinadora + 1;
      if (sinCoordinadora >= SIN_COORDINADORA_MAX) return { code: 0, text: `sin coordinadora confirmada en ${SIN_COORDINADORA_MAX} vueltas seguidas: termino` };
      if (i + 1 < vueltas) await sleep(intervalo * 1000);
    }
    return { code: 0, text: 'terminé las vueltas pedidas' };
  } finally { soltar(); }
}

/** El estado para leer: `{ alive, lastPass, prs: [estado] }`. */
function status({ home = os.homedir(), now = Date.now() } = {}) {
  const k = alive({ home, now });
  const latido = leerJson(latidoDe(home));
  let prs = [];
  try { prs = fs.readdirSync(prsDe(home)).filter((f) => f.endsWith('.json')).map((f) => leerJson(path.join(prsDe(home), f))).filter(Boolean); } catch { /* sin pedidos */ }
  return { alive: k, lastPass: latido && latido.lastPass ? latido.lastPass : null, prs };
}

function statusText(s) {
  const out = [s.alive ? `cuidador de pedidos: corre (proceso ${s.alive.pid}, último latido ${s.alive.beatAt})` : 'cuidador de pedidos: no corre'];
  if (s.lastPass) out.push(`última vuelta: ${s.lastPass.at}${s.lastPass.ok ? '' : ` con problemas: ${(s.lastPass.problems || []).join(' · ')}`}`);
  for (const e of s.prs.filter((x) => x.state === 'open').sort((a, b) => String(a.repo).localeCompare(String(b.repo)) || a.number - b.number)) {
    out.push(`  ${e.repo}#${e.number}${e.draft ? ' (borrador)' : ''}: ${e.causes && e.causes.length ? e.causes.join(', ') : 'sin novedad'} · ${e.branch}`);
  }
  return out.join('\n');
}

function main(argv) {
  const [cmd, ...resto] = argv;
  if (cmd === 'status') {
    const s = status();
    process.stdout.write(resto.includes('--json') ? `${JSON.stringify(s, null, 2)}\n` : `${statusText(s)}\n`);
    return Promise.resolve(0);
  }
  if (cmd === 'once') return pass().then((r) => { process.stdout.write(`${r.ok ? 'vuelta hecha' : `vuelta con problemas: ${r.problems.join(' · ')}`} · ${r.open} abiertos, ${r.closed} cerrados, ${r.notices} avisos nuevos\n`); return 0; });
  if (cmd === 'run') {
    const i = resto.indexOf('--interval');
    const crudo = i >= 0 ? resto[i + 1] : (process.env.TYCON_PR_KEEPER_INTERVAL_S || String(INTERVALO_S));
    if (!/^[1-9]\d*$/.test(String(crudo)) || Number(crudo) > 86400) { process.stderr.write('pr-keeper: --interval va en segundos, un entero de 1 a 86400\n'); return Promise.resolve(2); }
    return run({ intervalo: Number(crudo) }).then((r) => { process.stdout.write(`${r.text}\n`); return r.code; });
  }
  process.stderr.write('uso: pr-keeper.js run [--interval <s>] | once | status [--json]\n');
  return Promise.resolve(2);
}

module.exports = { alive, causesOf, lineaDe, pass, takeNotices, prState, run, status, statusText, dirDe, archivoDe, INTERVALO_S };
if (require.main === module) main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { process.stderr.write(`pr-keeper: ${(e && e.message) || e}\n`); process.exit(1); });
