#!/usr/bin/env node
'use strict';
/**
 * pr-build-wait.js — espera la compilación de CI de cada pedido de una corrida y avisa si están listos para aprobar.
 *
 * Un pedido no está listo porque se abrió: está listo cuando su compilación terminó en verde. El cierre de la corrida
 * (`marker.js clear`) lanza esta espera de fondo con la lista de sus pedidos y no dice «listo» en ningún lado. La espera
 * lee la CI de cada pedido por la capa de plataforma (`ci.read`, con `pullRequest`: en Azure DevOps la compilación de un
 * pedido corre sobre su fusión de prueba; y con `commit`, la punta empujada: la compilación de un empuje anterior no
 * cuenta) y termina en uno de tres avisos, por los canales de la sesión:
 *
 *   · todos en verde → «listos para aprobar», con cada pedido;
 *   · uno en rojo    → «en rojo», con la etapa que falló; no espera a los demás;
 *   · sin respuesta de la plataforma, o pasado el tope → «no medido», con el motivo. Nunca «listo».
 *
 * Una lectura `ninguna` (la compilación todavía no arrancó) o `corriendo` sigue esperando. Un «no» de la plataforma que no
 * se arregla esperando (sin plataforma, sin credencial, la operación no la atiende) termina enseguida en «no medido».
 *
 * El resultado queda además en `<estado>/pr-build-wait/<sesión>-resultado.json` y en `gates.log` (`pr-build`). La espera
 * del camino corto común (`origen: 'adhoc'`) lo deja en `<sesión>-adhoc-resultado.json`, y la del arreglo de un rojo
 * después de empujar (`closeAdhoc`), en `<sesión>-ci-red-<huella del repo>-<pedido>-resultado.json`: ninguna pisa el rojo de otra, que el arreglo de
 * la CI en rojo sigue pudiendo abrir.
 *
 *   node pr-build-wait.js --file <lista>   la lista que escribe el cierre: { session, storyId, pedidos: [{ repo, nombre, numero, rama }] }
 *   node pr-build-wait.js --branches <lista>  la que escribe el cierre de un camino corto común (`marker.js adhoc clear`):
 *                                          { session, origen: 'adhoc', ramas: [{ repo, nombre, rama }] }. Por cada rama mira
 *                                          si está en el servidor y busca su pedido abierto (`change-request.list`), con
 *                                          10 s para todo eso junto; los pedidos que encuentra los espera como arriba, y el
 *                                          aviso dice «Camino corto (rama …)». Lo que no espera (sin empujar, sin pedido, no
 *                                          medido) deja `{ name: 'pr-build-wait', status: 'skipped', reason, rama }` en gates.log.
 *
 * Lo lanzan de fondo `lanzarDeFondo` de ci-red-lane.js (el cierre de la corrida, `adhoc ci-wait` y el cierre del camino
 * corto común), por su ruta: los marcadores no lo cargan.
 *
 * Topes: TYCON_PR_BUILD_WAIT_MIN (90 minutos) y TYCON_PR_BUILD_WAIT_POLL_S (60 s entre lecturas).
 */
if (require.main === module) try { require('./script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
const fs = require('fs');
const path = require('path');

const { nativeRecord } = require('./path-resolver.js');
const RAIZ = path.resolve(__dirname, '..', '..', '..', '..');
const SIN_ARREGLO_ESPERANDO = new Set(['sin_plataforma', 'sin_credencial', 'no_soportado', 'rechazado', 'no_encontrado']);
const MALOS = /^(failed|failure|canceled|cancelled|timed_out|action_required|startup_failure|partiallysucceeded)$/i;

function entero(v, porDefecto) {
  const n = Number(v);
  return v !== undefined && v !== '' && Number.isInteger(n) && n > 0 ? n : porDefecto;
}

const nombreDe = (p) => `#${p.numero} de ${p.nombre}`;

/** La etapa que falló de una lectura en rojo, o null. */
function etapaQueFallo(r) {
  const etapas = r && r.value && Array.isArray(r.value.stages) ? r.value.stages : [];
  const mala = etapas.find((e) => e && e.result && MALOS.test(String(e.result)));
  return mala ? [mala.pipeline, mala.name].filter(Boolean).join(' · ') : null;
}

/**
 * Espera hasta que todos den verde, uno dé rojo, o pase el tope. `leer(pedido)` devuelve la respuesta de `ci.read`.
 * `{ estado: 'listos'|'rojo'|'no-medido', pedidos: [{ ...pedido, veredicto, etapa?, motivo? }] }`.
 */
async function esperar({ pedidos, leer, dormir = (ms) => new Promise((ok) => setTimeout(ok, ms)), ahora = () => Date.now(), topeMs, cadaMs }) {
  const { verdictOf } = require(path.join(RAIZ, 'scripts', 'lib', 'platform', 'contract.js'));
  const estado = pedidos.map((p) => ({ ...p, veredicto: 'sin-leer', motivo: null }));
  const fin = ahora() + topeMs;
  for (;;) {
    for (const p of estado.filter((x) => x.veredicto !== 'verde')) {
      let r;
      try { r = await leer(p); } catch (e) { r = { ok: false, reason: 'no_medido', detail: e.message }; }
      const v = verdictOf(r);
      if (v === 'verde') { p.veredicto = 'verde'; p.motivo = null; continue; }
      if (v === 'rojo') {
        p.veredicto = 'rojo';
        p.etapa = etapaQueFallo(r);
        return { estado: 'rojo', pedidos: estado };
      }
      if (r && r.ok === false && SIN_ARREGLO_ESPERANDO.has(r.reason)) {
        p.veredicto = 'no-medido';
        p.motivo = `${r.reason}: ${r.detail || 'sin detalle'}`;
        return { estado: 'no-medido', pedidos: estado };
      }
      p.veredicto = v === 'corriendo' || v === 'ninguna' ? v : 'no-medido';
      p.motivo = v === 'no_medido' ? String((r && r.detail) || 'la plataforma no contestó') : null;
    }
    if (estado.every((x) => x.veredicto === 'verde')) return { estado: 'listos', pedidos: estado };
    if (ahora() + cadaMs > fin) {
      for (const p of estado.filter((x) => x.veredicto !== 'verde')) p.motivo = `${p.motivo ? `${p.motivo}; ` : ''}pasó el tope de ${Math.round(topeMs / 60000)} min ${p.veredicto === 'ninguna' ? 'sin que arrancara la compilación' : p.veredicto === 'corriendo' ? 'con la compilación corriendo' : 'sin poder leerla'}`;
      return { estado: 'no-medido', pedidos: estado };
    }
    await dormir(cadaMs);
  }
}

/** El texto del aviso: una línea de título y una por pedido. `encabezado`, el título sin historia (un camino corto). */
function texto({ storyId, resultado, encabezado = null }) {
  const h = encabezado || `Historia ${storyId}`;
  const renglon = (p) => {
    if (p.veredicto === 'verde') return `· ${nombreDe(p)}: compilación en verde`;
    if (p.veredicto === 'rojo') return `· ${nombreDe(p)}: compilación en ROJO${p.etapa ? ` (${p.etapa})` : ''}`;
    return `· ${nombreDe(p)}: ${p.veredicto === 'corriendo' ? 'corriendo' : p.veredicto === 'ninguna' ? 'sin compilación' : 'no medido'}${p.motivo ? ` (${p.motivo})` : ''}`;
  };
  if (resultado.estado === 'listos') return [`${h}: pedidos listos para aprobar.`, ...resultado.pedidos.map(renglon)].join('\n');
  if (resultado.estado === 'rojo') {
    const rojo = resultado.pedidos.find((p) => p.veredicto === 'rojo');
    const corto = rojo ? `Un rojo chico se arregla sin otra corrida: marker.js adhoc set --ci-red ${rojo.numero} --check "<el control que falló>" --reason "<qué se arregla>" --data sin-cambio --file <ruta> (la sesión de este pedido lo abre sin firma).` : null;
    return [`${h}: un pedido tiene la compilación en rojo. No está listo: arreglá el rojo y volvé a empujar.`, ...resultado.pedidos.map(renglon), ...(corto ? [corto] : [])].join('\n');
  }
  return [`${h}: no pude ver la compilación de todos los pedidos. No están listos hasta verla en verde.`, ...resultado.pedidos.map(renglon)].join('\n');
}

/** La lectura de verdad: la identidad del repo por su remoto y `ci.read` por la capa de plataforma. */
function lectorReal({ env = process.env } = {}) {
  const platform = require(path.join(RAIZ, 'scripts', 'lib', 'platform', 'platform.js'));
  const { hostOf } = require(path.join(RAIZ, 'scripts', 'tools', 'merge-pr.js'));
  return async (p) => {
    // sin el commit de la punta no se sabe cuál es la compilación del último empuje: una vieja en verde diría «listo»
    if (!p.commit) return { ok: false, reason: 'no_medido', detail: `${p.nombre}: no sé el commit de la punta del pedido` };
    const where = hostOf(p.repo);
    if (where.problem) return { ok: false, reason: 'no_medido', detail: where.problem };
    const repo = platform.identityFromRemote(where);
    if (!repo) return { ok: false, reason: 'sin_plataforma', detail: `${p.nombre}: su remoto no es de una plataforma conocida` };
    return platform.run('ci.read', { pullRequest: p.numero, commit: p.commit, ...(p.rama ? { branch: p.rama } : {}), deadlineMs: Date.now() + 120000 }, { env, repo, tree: RAIZ });
  };
}

/**
 * Cómo se distingue el archivo del resultado de una lista de `--file`: la espera de después de empujar el arreglo de un
 * rojo (`closeAdhoc`) deja uno por pedido, con la huella de su repo (`ci-red-<huella>-<número>`: el mismo número puede
 * ser de dos repos de la historia); la de la corrida, el de siempre (null).
 */
function sufijoDeLaLista(lista) {
  if (!lista || !lista.closeAdhoc) return null;
  const p = (lista.pedidos || [])[0] || {};
  let repo = String(p.repo || '');
  try { repo = fs.realpathSync(repo); } catch (_) { /* queda la escrita */ }
  const huella = require('crypto').createHash('sha1').update(repo).digest('hex').slice(0, 12);
  return `ci-red-${huella}-${Number(p.numero) || 0}`;
}

/**
 * ¿El resultado de la CI de un camino corto queda sin aviso por los canales (T-2200)? Sí sólo si cada pedido es de uno de
 * los repos del arnés que nombra team-repos.json (quién firma, `porQueNoSonDelArnes`) y hay una coordinadora viva: ella lo
 * recibe del cuidador de pedidos. Un producto entre los repos, un pedido sin repo, sin coordinadora viva o lo que no se
 * pudo leer: el aviso de siempre. `porQueNo` y `viva` los cambian las pruebas. Nunca tira.
 */
function soloAlCuidador(pedidos, {
  porQueNo = (repos) => require(path.join(RAIZ, 'scripts', 'lib', 'who-signs.js')).delegacion.porQueNoSonDelArnes(repos),
  viva = () => require(path.join(RAIZ, 'scripts', 'lib', 'signature-list.js')).coordinadoraViva(require('os').homedir()),
} = {}) {
  try {
    const lista = Array.isArray(pedidos) ? pedidos : [];
    if (!lista.length || lista.some((p) => !p || typeof p.repo !== 'string' || !p.repo)) return false;
    if (porQueNo([...new Set(lista.map((p) => p.repo))]) !== null) return false;
    return Boolean(viva());
  } catch (_) { return false; }
}

/** La lista de la espera de un arreglo de un rojo (`closeAdhoc`), la de un camino corto, sólo al cuidador; la de una corrida, nunca. */
const alCuidadorDeLaLista = (lista, deps) => Boolean(lista && lista.closeAdhoc) && soloAlCuidador(lista.pedidos, deps);

/**
 * Deja el resultado en el estado, en `gates.log` y en los canales de la sesión. Con `alCuidador` (`soloAlCuidador`), no
 * en los canales: el renglón de `gates.log` lo dice con `aviso: 'cuidador'`. Nunca tira.
 */
function avisar({ stateDir, session, storyId, resultado, origen = null, encabezado = null, notificar = true, sufijo = origen, alCuidador = false }) {
  const t = texto({ storyId, resultado, encabezado });
  const deDonde = origen ? { origen } : {};
  try {
    // aparte y con un renombre: quien espera el archivo lo lee apenas aparece, y nunca lo ve a medio escribir
    const { writeAtomic } = require(path.join(RAIZ, 'scripts', 'setup', 'harness', 'state.js'));
    writeAtomic(path.join(stateDir, 'pr-build-wait', `${session}${sufijo ? `-${sufijo}` : ''}-resultado.json`), JSON.stringify({ ts: new Date().toISOString(), storyId, ...deDonde, ...resultado, texto: t }, null, 2));
  } catch (_) { /* el aviso sale igual */ }
  try {
    fs.appendFileSync(path.join(stateDir, 'gates.log'), `${JSON.stringify({ ts: new Date().toISOString(), session, name: 'pr-build', story: storyId, ...deDonde, estado: resultado.estado,
      pedidos: resultado.pedidos.map((p) => ({ repo: p.nombre, numero: p.numero, veredicto: p.veredicto, ...(p.etapa ? { etapa: p.etapa } : {}) })), ...(alCuidador ? { aviso: 'cuidador' } : {}) })}\n`);
  } catch (_) { /* el aviso sale igual */ }
  if (notificar && !alCuidador) try {
    const notify = require(path.join(RAIZ, 'scripts', 'lib', 'notify.js'));
    const via = notify.canalesListos({ texto: t });
    if (!via.problema && via.canales.length) notify.avisar({ canales: via.canales, texto: t, lado: 'sesion', mail: via.mail, chat: via.chat, reintentar: false });
  } catch (_) { /* sin canales, queda el archivo y el registro */ }
  return t;
}

/**
 * Cierra el arreglo del rojo de CI de la sesión con `marker.js adhoc clear`, en nombre de esa sesión, si sigue siendo el
 * de ese pedido (`pedido`): otro carril que la sesión abrió después no se toca. Con el pedido, busca entre los carriles
 * de la sesión (el almacén, story-gate-io.js) el que arregla ese rojo y lo cierra con `--repo` de su carpeta de la lista:
 * una sesión con dos caminos cortos cierra ése y nunca el otro (@story-10.34 B4). Nunca tira.
 */
function cerrarArreglo(session, { pedido = null, stateDir = null, correr = require('child_process').spawnSync } = {}) {
  const args = [path.join(__dirname, '..', 'marker.js'), 'adhoc', 'clear'];
  if (pedido !== null) {
    let el = null;
    try {
      const IO = require('./story-gate-io.js');
      // también uno vencido: el verde lo cierra aunque lleve horas sin tocarse, como siempre
      el = IO.carrilesQueLleva(stateDir || require('./state-dir.js').stateDir(), session, { todos: true }).carriles
        .find((c) => c.carril && c.carril.ciRojo && Number(c.carril.ciRojo.pedido) === Number(pedido)) || null;
    } catch (_) { el = null; }
    if (!el) return false;
    // la carpeta guardada puede venir con la forma de otra consola: se pasa a la de esta máquina
    const cwd = nativeRecord(el.carril).cwd;
    if (cwd) args.push('--repo', String(cwd));
  }
  const env = { ...process.env, CLAUDE_CODE_SESSION_ID: session, TYCON_SESSION_ID: session };
  const r = correr(process.execPath, args, { env, encoding: 'utf8', windowsHide: true, timeout: 60000 });
  return Boolean(r && r.status === 0);
}

/** `promesa`, o `{ ok: false, reason: 'no_medido' }` si no contesta en `ms`. */
function conTope(promesa, ms) {
  let reloj;
  const vencida = new Promise((ok) => { reloj = setTimeout(() => ok({ ok: false, reason: 'no_medido', detail: 'pasó el tope de la consulta' }), Math.max(0, ms)); });
  return Promise.race([Promise.resolve().then(() => promesa), vencida]).finally(() => clearTimeout(reloj));
}

/**
 * La espera de un camino corto: busca el pedido abierto de cada rama (`puntaDe(repo, rama, ms)` → `{ sha }`, `{ falta }` o
 * `{ problema }`; `listar(rama, ms)` → la respuesta de `change-request.list`), con `topeMs` para todo eso junto, y espera
 * los que encuentra. `{ estado: 'sin-pedidos', saltadas }` si no hay ninguno, o el resultado de la espera.
 */
async function esperarRamas({ lista, stateDir, listar, leer, puntaDe, topeMs = 10000, esperaMs = 90 * 60000, cadaMs = 60000, notificar = true, cuidador = soloAlCuidador }) {
  const fin = Date.now() + topeMs;
  const pedidos = [];
  const saltadas = [];
  for (const r of (lista && lista.ramas) || []) {
    const saltar = (reason) => saltadas.push({ ...r, reason });
    const queda = () => fin - Date.now();
    if (queda() <= 0) { saltar('no-medido'); continue; }
    let punta;
    try { punta = puntaDe(r.repo, r.rama, queda()); } catch (e) { punta = { problema: e.message }; }
    if (punta && punta.falta) { saltar('sin-empujar'); continue; }
    if (!punta || !punta.sha || queda() <= 0) { saltar('no-medido'); continue; }
    let l;
    try { l = await conTope(listar(r, queda()), queda()); } catch (e) { l = { ok: false, detail: e.message }; }
    if (!l || l.ok === false || !Array.isArray(l.value)) { saltar('no-medido'); continue; }
    const p = l.value.find((x) => x && x.sourceBranch === r.rama);
    if (!p) { saltar('sin-pedido'); continue; }
    pedidos.push({ repo: r.repo, nombre: r.nombre, numero: Number(p.number), rama: r.rama, commit: punta.sha });
  }
  for (const x of saltadas) {
    try { fs.appendFileSync(path.join(stateDir, 'gates.log'), `${JSON.stringify({ ts: new Date().toISOString(), session: lista.session, name: 'pr-build-wait', status: 'skipped', origen: 'adhoc', reason: x.reason, rama: x.rama, repo: x.nombre })}\n`); } catch (_) { /* sin registro, sigue */ }
  }
  if (!pedidos.length) return { estado: 'sin-pedidos', saltadas };
  const resultado = await esperar({ pedidos, leer, topeMs: esperaMs, cadaMs });
  const encabezado = `Camino corto (rama ${[...new Set(pedidos.map((p) => p.rama))].join(', ')})`;
  avisar({ stateDir, session: lista.session, storyId: null, resultado, origen: 'adhoc', encabezado, notificar, alCuidador: notificar && cuidador(pedidos) });
  return resultado;
}

/** Las lecturas de verdad del modo `--branches`: la punta en el servidor y los pedidos abiertos del repo. */
function lectoresDeRamas({ env = process.env } = {}) {
  const platform = require(path.join(RAIZ, 'scripts', 'lib', 'platform', 'platform.js'));
  const { hostOf } = require(path.join(RAIZ, 'scripts', 'tools', 'merge-pr.js'));
  return {
    puntaDe: (repo, rama, ms) => require('./ci-red-lane.js').leerPunta(repo, rama, ms),
    listar: async (r, ms) => {
      const where = hostOf(r.repo);
      if (where.problem) return { ok: false, reason: 'no_medido', detail: where.problem };
      const repo = platform.identityFromRemote(where);
      if (!repo) return { ok: false, reason: 'sin_plataforma', detail: `${r.nombre}: su remoto no es de una plataforma conocida` };
      return platform.run('change-request.list', { deadlineMs: Date.now() + ms, checks: false }, { env, repo, tree: RAIZ });
    },
  };
}

/**
 * ¿La lista está en `<estado>/pr-build-wait/`, donde la escribe `lanzarDeFondo`? El resultado de la espera es lo que
 * dice «el pedido que esta sesión vio en rojo» (ci-red-lane.js): una lista armada en otra carpeta haría que una sesión
 * se lo diera sola. El motivo, o null.
 */
function listaAjena(archivo) {
  const real = (p) => { try { return fs.realpathSync(p); } catch (_) { return null; } };
  const carpeta = real(path.join(require('./state-dir.js').stateDir(), 'pr-build-wait'));
  const dir = archivo ? real(path.dirname(path.resolve(archivo))) : null;
  return carpeta && dir === carpeta ? null : `pr-build-wait: sólo lee las listas que escribe el arnés en la carpeta de estado (${archivo || 'sin lista'} no es una)\n`;
}

async function main(argv) {
  const b = argv.indexOf('--branches');
  if (b >= 0) {
    const archivo = argv[b + 1];
    const ajena = listaAjena(archivo);
    if (ajena) { process.stderr.write(ajena); return 2; }
    let lista;
    try { lista = JSON.parse(fs.readFileSync(archivo, 'utf8')); } catch (e) { process.stderr.write(`pr-build-wait: no pude leer ${archivo} (${e.message})\n`); return 2; }
    try { fs.rmSync(archivo, { force: true }); } catch (_) { /* queda; no cambia la espera */ }
    const { stateDir } = require('./state-dir.js');
    const r = await esperarRamas({ lista, stateDir: stateDir(), leer: lectorReal(), ...lectoresDeRamas(),
      esperaMs: entero(process.env.TYCON_PR_BUILD_WAIT_MIN, 90) * 60000, cadaMs: entero(process.env.TYCON_PR_BUILD_WAIT_POLL_S, 60) * 1000 });
    return r.estado === 'listos' || r.estado === 'sin-pedidos' ? 0 : 1;
  }
  const k = argv.indexOf('--file');
  const archivo = k >= 0 ? argv[k + 1] : null;
  if (!archivo) { process.stderr.write('uso: pr-build-wait.js --file <lista de pedidos> | --branches <lista de ramas>\n'); return 2; }
  const ajena = listaAjena(archivo);
  if (ajena) { process.stderr.write(ajena); return 2; }
  let lista;
  try { lista = JSON.parse(fs.readFileSync(archivo, 'utf8')); } catch (e) { process.stderr.write(`pr-build-wait: no pude leer ${archivo} (${e.message})\n`); return 2; }
  try { fs.rmSync(archivo, { force: true }); } catch (_) { /* queda; no cambia la espera */ }
  const { stateDir } = require('./state-dir.js');
  const resultado = await esperar({
    pedidos: lista.pedidos || [], leer: lectorReal(),
    topeMs: entero(process.env.TYCON_PR_BUILD_WAIT_MIN, 90) * 60000, cadaMs: entero(process.env.TYCON_PR_BUILD_WAIT_POLL_S, 60) * 1000,
  });
  // el arreglo de un rojo de CI: si la punta del pedido se movió mientras esperaba, el verde es de un commit que ya no es
  // el del pedido; no se da por listo
  const movida = lista.closeAdhoc && resultado.estado === 'listos' ? puntaMovida(lista) : null;
  const final = movida ? { estado: 'no-medido', pedidos: resultado.pedidos.map((p) => ({ ...p, veredicto: 'no-medido', motivo: movida })) } : resultado;
  // el arreglo de un rojo de CI es un camino corto: en los repos del arnés con coordinadora viva, sin aviso (T-2200)
  process.stdout.write(`${avisar({ stateDir: stateDir(), session: lista.session, storyId: lista.storyId, resultado: final, sufijo: sufijoDeLaLista(lista), alCuidador: alCuidadorDeLaLista(lista) })}\n`);
  // el arreglo de un rojo de CI (marker.js adhoc ci-wait): con verde se cierra, como lo cerraría la sesión
  if (lista.closeAdhoc && final.estado === 'listos') cerrarArreglo(lista.session, { pedido: (lista.pedidos[0] || {}).numero, stateDir: stateDir() });
  return final.estado === 'listos' ? 0 : 1;
}

/** ¿La punta del pedido esperado cambió en el servidor? El motivo, o null si sigue siendo la esperada. */
function puntaMovida(lista) {
  const p = (lista && lista.pedidos && lista.pedidos[0]) || {};
  const ahora = require('./ci-red-lane.js').puntaEmpujada(p.repo, p.rama);
  if (!ahora) return `no pude leer en el servidor la rama del pedido #${p.numero} para ver si su punta sigue siendo la esperada`;
  return ahora === p.commit ? null : `la punta del pedido #${p.numero} cambió mientras esperaba (${String(p.commit).slice(0, 12)} → ${ahora.slice(0, 12)}): corré marker.js adhoc ci-wait de nuevo`;
}

if (require.main === module) main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { process.stderr.write(`pr-build-wait: ${e.message}\n`); process.exit(2); });

module.exports = { esperar, texto, avisar, etapaQueFallo, lectorReal, cerrarArreglo, puntaMovida, main, esperarRamas, sufijoDeLaLista, soloAlCuidador, alCuidadorDeLaLista };
