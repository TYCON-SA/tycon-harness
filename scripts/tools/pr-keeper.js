#!/usr/bin/env node
'use strict';
/*
 * pr-keeper.js — el cuidador de pedidos de una máquina (guides/coordination.md §«El cuidador de pedidos»).
 *
 * Después de abrir un pedido, nadie lo mira hasta que alguien se acuerda: la caída de la cola, el choque con main o un
 * control en rojo se ven tarde. El cuidador mira cada pedido abierto de los repos del arnés hasta que entra o se cierra, y
 * avisa a la coordinadora una vez por pedido, por causa y por punta. Lo mecánico lo arregla solo, con topes (abajo).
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
 * primera vez ni mezcla: eso es de la coordinadora. Tampoco re-encola con hallazgos de calidad abiertos en main, ni sin
 * poder leerlos (T-1002): el turno de la coordinadora dice por qué no. Ni uno que su título retiene con «No encolar».
 *
 * QUÉ AVISA, de cada pedido abierto que no es borrador ni de un bot, con lo que hay que hacer:
 *   conflict   choca con su destino
 *   behind     le falta lo último de su destino (la regla de la rama pide estar al día)
 *   ci-red     sus comprobaciones de la punta están en rojo
 *   codeql     su análisis de CodeQL está en rojo: una alerta de seguridad o un hallazgo de calidad nuevo
 * LO QUE ARREGLA SOLO (fase 2), con la capa de plataforma y sin correr nada en la máquina:
 *   · le falta lo último de su destino y no choca: lo trae en la plataforma (`change-request.update`, sólo con la punta
 *     que vio). Si el pedido lleva una constancia de cambio de control (las rutas de la lista `approvals` del inventario
 *     de los controles, scripts/ci/controls-from-base.json; sin esa lista, tampoco), no: traerlo cambia
 *     la huella y pide volver a firmar, y la firma es del dueño: avisa con el comando que la pide;
 *   · sus comprobaciones en rojo: lee por qué en el registro de la CI (`ci.why`). Si falta la constancia del dueño, avisa
 *     con el comando que la pide. Si ningún trabajo en rojo dice por qué (un rojo por azar: la máquina, un corte, la red)
 *     relanza lo que falló (`ci.rerun`), una vez por punta; antes trae main a su rama si no lleva constancia (traerlo
 *     corre la CI de nuevo y entonces no relanza; ya al día, relanza; si no lo pudo traer, avisa y no relanza:
 *     `traerAntesDeRelanzar`); si vuelve a salir en rojo, avisa que lo mire una persona. Un
 *     rojo que el informe explica (suites, controles, un paso) es del pedido: avisa con el motivo.
 *   A un pedido cuyo título empieza con «No encolar» no le trae main, ni atrasado ni antes de relanzar
 *   (`retenidoPorTitulo` de scripts/lib/ready-to-queue.js). Su choque y su rojo se avisan igual.
 *   Sólo toca los pedidos de la persona de esta máquina (los que la misma lectura deja en own-prs.json): el de otra
 *   persona, el de afuera o uno que no se sabe de quién es, lo avisa y no lo toca. Una ejecución cancelada no se relanza.
 *   Topes: cada tipo de arreglo, uno por pedido por hora; tres por vuelta en toda la máquina; cada uno una sola vez por punta. Cada
 *   intento se anota antes de hacerlo (`fixes.json`): uno que se corta no se repite. Nunca encola ni mezcla.
 *
 * Las caídas de la cola y los listos sin encolar ya salen en cada turno de la coordinadora: no se repiten acá. Un aviso
 * sale una vez por `<repo>#<número>:<causa>@<punta>`; una punta nueva con la misma causa es otra noticia. Cada aviso es un
 * archivo en `notices/` hasta que el turno de la coordinadora lo entrega: de a 20 por turno, y lo que no entró sale en el
 * siguiente, nunca se pierde.
 *
 * LAS FICHAS DEL PEDIDO QUE ENTRÓ: al ver que un pedido entró, cierra como hechas las fichas que declara con «Cierra: T-n»
 * (`cerrarFichasDelPedido`), y avisa a la coordinadora cada una que no pudo cerrar. Lo hacía sólo el latido de la retro,
 * que en un pedido traspasado no corre: su sesión ya terminó.
 *
 * LO QUE NO PUDO LEER también se avisa, una vez mientras siga igual: una vuelta sin foto nueva (la lectura se cayó o no
 * terminó) no procesa la foto vieja como de ahora; un repo que la lectura no trae, o cuya plataforma no lista pedidos, se
 * nombra. Callar se leería como «no hay nada».
 *
 * LA PAUSA DE LAS FIRMAS: mientras el dueño firma, el freno de firmas le pide una pausa y el cuidador saltea sus vueltas
 * hasta que vence (scripts/lib/pr-keeper-pause.js). Así no hay que pararlo para firmar.
 *
 * UNO POR MÁQUINA: `run` toma el puesto de la máquina de una vez (`keeper.lock`, creado con un enlace que falla si ya
 * existe) y, con el puesto de otro proceso vivo, sale sin hacer nada; el de un proceso muerto lo toma. Su latido va en
 * `keeper.json`. Lo lanza la coordinadora confirmada, de fondo (su turno le dice el comando cuando no corre), y termina
 * solo cuando la máquina lleva tres vueltas seguidas sin coordinadora confirmada y viva. Con
 * `coordination.pr_keeper_machine` en el perfil del equipo, corre sólo en esa máquina (`maquinaDelCuidador`, T-600).
 *
 *   run [--interval <s>]   una vuelta cada <s> segundos (540) hasta que no haya coordinadora
 *   once                   una vuelta y termina
 *   status [--json]        si corre, su última vuelta y lo que ve de cada pedido
 *   hand-off --repo <org/repo> --number <n> [--session <nombre>] [--task <T-n>] [--folder <carpeta>]
 *                          el traspaso (T-980, `handoff` abajo): la sesión de una ficha deja su pedido al cuidador y
 *                          termina; sale 1 si nadie lo miraría, y entonces la sesión sigue con su pedido
 *
 * Variables: TYCON_PR_KEEPER_INTERVAL_S (540). Sale 0 salvo argumentos mal escritos (2) y el traspaso que no se anotó (1).
 */
if (require.main === module) try { require('../lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..', '..');
const PAUSA = require(path.join(ROOT, 'scripts', 'lib', 'pr-keeper-pause.js'));
const { retenidoPorTitulo } = require(path.join(ROOT, 'scripts', 'lib', 'ready-to-queue.js'));
const { stateDir } = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js'));
const { writeAtomic, readJson: leerJson } = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'state.js'));

// cada 9 minutos: la foto queda siempre por debajo de los 10 que el aviso da por vigentes
const INTERVALO_S = 540;
// el cuidador se da por muerto si no late en dos vueltas y cinco minutos
const vencidoMs = (intervaloS) => (2 * intervaloS + 300) * 1000;
// un pedido cerrado se recuerda una semana: lo lee pr-wait de quien llega tarde
const CERRADO_DIAS = 7;
// las vueltas seguidas sin coordinadora que lo terminan
const SIN_COORDINADORA_MAX = 3;
// los avisos que entrega cada turno de la coordinadora; los demás esperan al siguiente
const POR_TURNO = 20;
// los pedidos que dejaron de estar abiertos que se leen uno por uno en una vuelta; los demás, en la siguiente
const CERRADOS_POR_VUELTA = 10;
// lo que puede durar, en una vuelta, leer los que entraron y cerrar sus fichas; lo que falta, en la siguiente
const CIERRES_MS = 120000;
// las vueltas que se vuelve a leer un pedido que entró sin los mensajes de sus commits, antes de avisar que no se pudo
const SIN_MENSAJES_MAX = 3;
// los arreglos: tres por vuelta, uno por pedido por hora
const ARREGLOS_POR_VUELTA = 3;
const ARREGLO_CADA_MS = 3600000;
// cuánto calla un pedido con la rama en otra máquina: pasado esto sin que cambie su punta, lo avisa y lo arregla ésta
const CALLA_MS = 2 * 3600000;
// dónde dicen los controles que viven las constancias de cambio de control (la lista `approvals` de su inventario)
const INVENTARIO = path.join('scripts', 'ci', 'controls-from-base.json');
const PENDING = 'bash scripts/ci/run-base-controls.sh pending --root . --base origin/main --range origin/main...HEAD';
const DIA_MS = 24 * 3600000;

const dirDe = (home) => path.join(stateDir(home), 'pr-keeper');
const latidoDe = (home) => path.join(dirDe(home), 'keeper.json');
const prsDe = (home) => path.join(dirDe(home), 'prs');
const avisosDe = (home) => path.join(dirDe(home), 'notices');
const arreglosDe = (home) => path.join(dirDe(home), 'fixes.json');
const enviadosDe = (home) => path.join(dirDe(home), 'sent.json');
// los avisos ya entregados mientras su clave siga en sent.json, uno por archivo: la coordinadora que llega después los
// oye (T-1402). Un archivo por clave: el turno que entrega y la vuelta que poda no se pisan
const entregadosDe = (home) => path.join(dirDe(home), 'delivered');
const entregadoArchivo = (home, k) => path.join(entregadosDe(home), `${crypto.createHash('sha256').update(String(k)).digest('hex').slice(0, 24)}.json`);
const puestoDe = (home) => path.join(dirDe(home), 'keeper.lock');
const fotoDe = (home) => path.join(stateDir(home), 'stuck-prs-photo.json');

const claveDe = (repo) => [repo.org, repo.project, repo.repo].filter((v) => v != null && v !== '').join('/');
// un archivo por pedido: la clave del repo sin barras ni espacios, y el número
const archivoDe = (home, clave, n) => path.join(prsDe(home), `${encodeURIComponent(clave)}#${Number(n)}.json`);
// el traspaso de un pedido (T-980): uno por pedido, con el mismo nombre que su estado
const traspasosDe = (home) => path.join(dirDe(home), 'handoffs');
const traspasoArchivo = (home, clave, n) => path.join(traspasosDe(home), `${encodeURIComponent(clave)}#${Number(n)}.json`);
// lo que llega de la plataforma va al contexto de un agente: en una línea, sin invisibles ni `<>`
/** «a», «a y b», «a, b y c». */
const asList = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}`);
const limpio = (t, n) => String(t || '').replace(/#{2,}/g, '#').replace(/\s+/g, ' ').replace(/[\p{Cc}\p{Cf}<>]/gu, '').trim().slice(0, n);
const esBot = (a) => /\[bot\]$|^app\/|^(dependabot|renovate)\b/i.test(String(a || ''));

const escribirJson = (archivo, valor) => writeAtomic(archivo, JSON.stringify(valor));
const procesoVivo = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const unico = () => `${process.pid}.${process.hrtime.bigint()}`;
const duenoDelPuesto = (home) => { try { const n = Number(fs.readFileSync(puestoDe(home), 'utf8').trim()); return Number.isInteger(n) && n > 0 ? n : 0; } catch { return null; } };

/**
 * Toma el puesto de la máquina para `pid`, de una vez: un enlace al archivo del puesto falla si ya existe, así que de
 * dos que lo intentan a la vez gana uno. El de un proceso muerto se aparta y se toma; si al apartarlo resulta que ya era
 * de otro (lo tomó entre medio), se devuelve. true si el puesto queda de `pid`.
 */
function reserve({ home = os.homedir(), pid = process.pid, vivo = procesoVivo } = {}) {
  const puesto = puestoDe(home);
  fs.mkdirSync(dirDe(home), { recursive: true });
  for (let intento = 0; intento < 3; intento++) {
    const tmp = `${puesto}.${unico()}.tmp`;
    fs.writeFileSync(tmp, String(pid));
    try { fs.linkSync(tmp, puesto); return true; } catch (e) { if (e.code !== 'EEXIST') throw e; } finally { fs.rmSync(tmp, { force: true }); }
    const dueno = duenoDelPuesto(home);
    if (dueno === null) continue;
    if (dueno === pid) return true;
    if (dueno && vivo(dueno)) return false;
    const apartado = `${puesto}.${unico()}.muerto`;
    try { fs.renameSync(puesto, apartado); } catch { continue; }
    let era = null;
    try { era = Number(fs.readFileSync(apartado, 'utf8').trim()); } catch { /* ilegible: se toma igual */ }
    if (era !== null && era !== dueno) { try { fs.linkSync(apartado, puesto); } catch { /* ya lo tiene otro */ } fs.rmSync(apartado, { force: true }); return false; }
    fs.rmSync(apartado, { force: true });
  }
  return false;
}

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
// (guides/constitution.md): lo mecánico lo hace el cuidador con las operaciones de la capa (`arreglar`).
const SEGUIR = {
  conflict: (p) => `traé ${limpio(p.baseBranch || 'main', 60)} a su rama y resolvé el choque`,
  behind: (p) => `traé ${limpio(p.baseBranch || 'main', 60)} a su rama`,
  'ci-red': () => 'mirá qué comprobación falló en su punta',
  codeql: () => 'mirá la alerta o el aviso de calidad en su punta',
};

const QUE = {
  conflict: 'choca con su destino',
  behind: 'le falta lo último de su destino',
  'ci-red': 'tiene sus comprobaciones en rojo',
  codeql: 'tiene su análisis de CodeQL en rojo',
};

/**
 * Las causas de un pedido abierto, en el orden en que se avisan. Un borrador o uno de un bot no avisa nada. A uno que su
 * título retiene («No encolar») no le hace falta lo último de su destino hasta que lo suelten: estar atrasado no es causa.
 */
function causesOf(p) {
  if (!p || p.draft || esBot(p.author)) return [];
  const causas = [];
  if (p.mergeState === 'conflict') causas.push('conflict');
  else if (String(p.mergeStatus || '').toUpperCase() === 'BEHIND' && (retenidoPorTitulo(p) || {}).codigo !== 'no-encolar') causas.push('behind');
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
 * Las fichas que declara un pedido que entró (un renglón «Cierra: T-n» en sus commits), cerradas como hechas por la puerta
 * de los pendientes, con los mensajes de los commits que dio la plataforma (`valor`, lo que contestó `change-request.read`).
 * Devuelve los renglones para la coordinadora: cada ficha que no pudo cerrar, una marca que no se entendió, o que la
 * plataforma no dio los mensajes. Una ficha que ya estaba cerrada no se avisa: la cerró el latido o una persona.
 * Sin esto, las fichas de un pedido cuya sesión terminó al traspasarlo quedaban abiertas sin ningún aviso.
 * Avisa también las fichas abiertas que el pedido nombra (en su título o en sus commits) y no declara: nombrarla no la
 * cierra, y un pedido que la resolvió sin el renglón la deja abierta sin que nadie lo vea.
 */
async function cerrarFichasDelPedido({ home, number, valor, run = null }) {
  if (!valor || !Array.isArray(valor.commitMessages)) {
    return ['no pude leer qué fichas declara con «Cierra:» (la plataforma no dio los mensajes de sus commits): si declaraba alguna, cerrala con pending.js close'];
  }
  const CM = require(path.join(ROOT, 'scripts', 'lib', 'pending', 'close-from-merge.js'));
  // `run`: la puerta de los pendientes, inyectada en las pruebas; sin pasarla, la de verdad
  const r = await CM.cerrarDelMerge({ home, merge: valor.mergeCommit || 'sin-commit', textos: valor.commitMessages, pedido: number, run });
  const yaCerradas = r.fallas.filter((f) => f.yaCerrada).map((f) => `${f.id}: no la cerré`);
  const lineas = r.notas.filter((n) => !yaCerradas.some((p) => n.startsWith(p)));
  const declaradas = new Set([...CM.fichasDe(valor.commitMessages), ...r.cerradas, ...r.fallas.map((f) => f.id)]);
  const nombradas = [...new Set([valor.title || '', ...valor.commitMessages].join('\n').match(/\bT-\d+\b/g) || [])]
    .map((x) => `T-${Number(x.slice(2))}`).filter((id) => !declaradas.has(id));
  if (!nombradas.length) return lineas;
  let l;
  try { l = await (run || require(path.join(ROOT, 'scripts', 'lib', 'pending', 'pending.js')).run)('pending.list', {}, { home }); } catch (e) { l = { ok: false, detail: (e && e.message) || String(e) }; }
  if (!l || !l.ok || !Array.isArray(l.value)) {
    lineas.push(`nombra ${nombradas.join(', ')} sin «Cierra:», y no pude ver si siguen abiertas (${limpio((l && (l.detail || l.reason)) || 'sin respuesta', 120)}): si las resolvió, cerralas con pending.js close`);
    return lineas;
  }
  const abiertas = new Set(l.value.filter((p) => p && p.id).map((p) => p.id));
  const siguen = nombradas.filter((id) => abiertas.has(id));
  if (siguen.length) lineas.push(`nombra ${siguen.join(', ')} sin «Cierra:» y siguen abiertas: si las resolvió, cerralas con pending.js close; si no, no hace falta nada`);
  return lineas;
}

/** Las operaciones con que arregla, por la capa de plataforma: cada una `(repo, args) => resultado del contrato`. */
function opsDe(tree) {
  const platform = () => require(path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js'));
  const op = (nombre) => (repo, args) => platform().run(nombre, args, { env: process.env, repo, tree });
  return { files: op('change-request.files'), update: op('change-request.update'), why: op('ci.why'), rerun: op('ci.rerun') };
}

const detalleDe = (x) => limpio((x && (x.detail || x.reason)) || 'sin respuesta', 160);

// lo que contesta la plataforma al traer el destino a una rama que ya lo tiene: no es un error, se relanza
const YA_AL_DIA = /no new commits|already up.to.date|is up to date/i;

/**
 * Trae main a la rama de un pedido antes de relanzar su CI (historia 10.9). `{ trajo: true }` si lo trajo (la CI corre de
 * nuevo); `{}` si hay que relanzar como siempre (ya estaba al día, lleva constancia —traerlo pide volver a firmar—, no se
 * pudo ver si la lleva, la plataforma no sabe traerlo, o ya se intentó con esta punta); `{ linea }` si traerlo falló por
 * otra cosa: entonces no se relanza, porque relanzar mediría lo mismo, y se dice qué hacer.
 */
async function traerAntesDeRelanzar({ e, ops, repo, reg, anotar, constancias }) {
  // ya falló con esta punta: sigue sin relanzar hasta que alguien traiga main (relanzar mediría lo mismo)
  if (reg.antesFallo === e.head) return { linea: 'y no pude traer main antes de relanzarlo: traelo a mano y empujá' };
  if (reg.antes === e.head || !constancias) return {};
  let archivos;
  try { archivos = await ops.files(repo, { number: e.number }); } catch (err) { archivos = { ok: false, detail: err.message }; }
  if (!archivos || !archivos.ok || !Array.isArray(archivos.value)) return {};
  if (archivos.value.some((f) => constancias.some((c) => (c.endsWith('/') ? String(f).startsWith(c) : String(f) === c)))) return {};
  anotar('antes');
  let r;
  try { r = await ops.update(repo, { number: e.number, expectedHead: e.head }); } catch (err) { r = { ok: false, detail: err.message }; }
  if (r && r.ok) { reg.updated = e.head; return { trajo: true }; }
  if (!r || r.reason === 'no_soportado' || YA_AL_DIA.test(String(r.detail || ''))) return {};
  reg.antesFallo = e.head;
  return { linea: `y no pude traer main antes de relanzarlo (${detalleDe(r)}): traelo a mano y empujá` };
}

/**
 * Los arreglos de un pedido abierto en esta vuelta: devuelve `{ lineas: { <causa>: renglón }, extras: [[clave, renglón]] }`
 * para los avisos, y anota cada intento en `arreglos` antes de hacerlo. `cupo` es `{ quedan }`, compartido en la vuelta.
 */
async function arreglar({ repo, clave, p, e, now, ops, arreglos, cupo, esMio, constancias }) {
  const lineas = {};
  const extras = [];
  const k = `${clave}#${e.number}`;
  const nombre = `pedido ${e.number} (${limpio(repo.repo, 60)})`;
  const rama = limpio(p.sourceBranch, 120);
  const reg = arreglos[k] && typeof arreglos[k] === 'object' ? arreglos[k] : (arreglos[k] = {});
  // el tope horario es de cada tipo de arreglo: relanzar no gasta el de traer el destino
  const puede = (que) => cupo.quedan > 0 && !(now - Date.parse(reg[`${que}At`] || 0) < ARREGLO_CADA_MS);
  const anotar = (que) => { reg[que] = e.head; reg[`${que}At`] = new Date(now).toISOString(); cupo.quedan -= 1; };
  // traer main dejó la CI en verde: un rojo que venga después es otro, y vuelve a contar como azar
  if (reg.rojoTraido && String(p.ciState || '').toUpperCase() === 'SUCCESS') reg.rojoTraido = null;
  // sólo los pedidos de la persona de esta máquina: el de otra persona o de afuera se avisa y no se toca
  if (esMio !== true) {
    const porQue = esMio === false ? 'no es de la persona de esta máquina, no lo toco' : 'no sé si es de la persona de esta máquina (su lista no es de esta vuelta), no lo toco';
    if (e.causes.includes('behind')) lineas.behind = `${nombre} le falta lo último de su destino: traé ${limpio(p.baseBranch || 'main', 60)} a su rama; ${porQue} · ${rama}`;
    return { lineas, extras };
  }
  // el motivo del rojo se lee una vez, antes de todo: con la CI de la punta cancelada a propósito (para dejarle lugar a la
  // cola) no se trae main, que la correría de nuevo (T-2047)
  let por = null;
  if (e.causes.includes('ci-red')) {
    try { por = await ops.why(repo, { commit: e.head }); } catch (err) { por = { ok: false, detail: err.message }; }
  }
  const v = por && por.ok && por.value ? por.value : null;
  // con «No encolar» en el título, o sin poder leerlo, no se le trae main solo
  const titulo = retenidoPorTitulo(p);
  if (e.causes.includes('behind') && titulo) {
    lineas.behind = `${nombre} le falta lo último de su destino; no lo traigo solo porque no pude leer su título, y puede decir «No encolar»: traé ${limpio(p.baseBranch || 'main', 60)} a su rama · ${rama}`;
  } else if (e.causes.includes('behind') && v && v.kind === 'cancelado') {
    lineas.behind = `${nombre} le falta lo último de su destino y tiene la CI cancelada: no traigo ${limpio(p.baseBranch || 'main', 60)} (la cortó alguien a propósito; correría de nuevo) · ${rama}`;
  } else if (e.causes.includes('behind')) {
    let archivos;
    try { archivos = await ops.files(repo, { number: e.number }); } catch (err) { archivos = { ok: false, detail: err.message }; }
    // una plataforma sin la operación avisa como siempre, sin arreglar
    if (archivos && archivos.reason === 'no_soportado') { /* el aviso de siempre */ } else if (!archivos || !archivos.ok || !Array.isArray(archivos.value)) {
      lineas.behind = `${nombre} le falta lo último de su destino; no lo traigo solo porque no pude ver si lleva constancia (${detalleDe(archivos)}): traé ${limpio(p.baseBranch || 'main', 60)} a su rama · ${rama}`;
    } else if (!constancias) {
      lineas.behind = `${nombre} le falta lo último de su destino; no lo traigo solo porque no pude leer qué archivos son constancias (${INVENTARIO}): traé ${limpio(p.baseBranch || 'main', 60)} a su rama · ${rama}`;
    } else if (archivos.value.some((f) => constancias.some((c) => (c.endsWith('/') ? String(f).startsWith(c) : String(f) === c)))) {
      lineas.behind = `${nombre} le falta lo último de su destino y lleva constancia: traer ${limpio(p.baseBranch || 'main', 60)} pide volver a firmar. Traelo en su copia y pedí la firma con ${PENDING} · ${rama}`;
    } else if (reg.update === e.head) {
      lineas.behind = `${nombre} le falta lo último de su destino y ya intenté traerlo con esta punta: traelo a mano · ${rama}`;
    } else if (puede('update')) {
      anotar('update');
      let r;
      try { r = await ops.update(repo, { number: e.number, expectedHead: e.head }); } catch (err) { r = { ok: false, detail: err.message }; }
      if (r && r.ok) reg.updated = e.head;
      lineas.behind = r && r.ok
        ? `${nombre} le faltaba lo último de su destino: lo traje a su rama (lo hizo el cuidador; corre su CI de nuevo) · ${rama}`
        : `${nombre} le falta lo último de su destino y no pude traerlo (${detalleDe(r)}): traelo a mano · ${rama}`;
    }
  }
  // el motivo del rojo se lee siempre; relanzar, sólo si el pedido no está atrasado ni choca (traer el destino ya corre la
  // CI de nuevo, y un choque lo decide una persona)
  const atrasado = e.causes.includes('behind') || e.causes.includes('conflict');
  if (e.causes.includes('ci-red')) {
    if (v && v.kind === 'constancia') {
      lineas['ci-red'] = `${nombre} tiene la CI en rojo porque falta la constancia del dueño: en su copia, ${PENDING}, y pedí la firma · ${rama}`;
    } else if (v && v.kind === 'azar' && atrasado) {
      lineas['ci-red'] = `${nombre} tiene un rojo que la CI no explica (${limpio(v.text, 120)}); no lo relanzo porque le falta lo último de su destino o choca · ${rama}`;
    } else if (v && v.kind === 'azar') {
      // ya trajo main por un rojo de azar y la punta nueva volvió a salir en rojo: tampoco es azar (historia 10.9)
      if (reg.rojoTraido && reg.rojoTraido !== e.head && reg.rerun !== e.head) {
        extras.push([`${k}:ci-red-again@${e.head}`, `${nombre} volvió a salir en rojo después de traer main por un rojo que la CI no explicaba: no es azar, miralo (${limpio(v.text, 120)}) · ${rama}`]);
        reg.rerun = e.head;
        reg.rojoTraido = null;
        lineas['ci-red'] = null;
      } else if (reg.rerunRunning === e.head) {
        // `ci.why` lee sólo ejecuciones terminadas: con lo relanzado todavía corriendo no contesta «azar». No hace falta
        // haberla visto correr, que entre dos vueltas puede fallar de nuevo
        extras.push([`${k}:ci-red-again@${e.head}`, `${nombre} volvió a salir en rojo después de relanzarlo: no es azar, miralo (${limpio(v.text, 120)}) · ${rama}`]);
        lineas['ci-red'] = null;
      } else if (reg.rerun === e.head) {
        lineas['ci-red'] = null;
      } else if (puede('rerun')) {
        // antes de relanzar, trae main (historia 10.9): un rojo de azar con main de hace horas vuelve a medir lo viejo, y
        // la cola lo mide con main igual. Traerlo corre la CI de nuevo, y entonces no se relanza además
        const traido = titulo ? {} : await traerAntesDeRelanzar({ e, ops, repo, reg, anotar, constancias });
        if (traido.linea) { lineas['ci-red'] = `${nombre} tiene un rojo que la CI no explica (${limpio(v.text, 120)}) ${traido.linea} · ${rama}`; return { lineas, extras }; }
        if (traido.trajo) {
          // cuenta como el relanzamiento de esta punta, con su tope horario
          reg.rerun = e.head;
          reg.rerunAt = new Date(now).toISOString();
          reg.rojoTraido = e.head;
          lineas['ci-red'] = `${nombre} tenía un rojo que la CI no explica (${limpio(v.text, 120)}): traje main a su rama antes de relanzar (lo hizo el cuidador; corre su CI de nuevo) · ${rama}`;
          return { lineas, extras };
        }
        // intentar traerlo gastó el último arreglo de la vuelta: relanza en la próxima (ya no intenta traerlo)
        if (cupo.quedan <= 0) return { lineas, extras };
        anotar('rerun');
        let r;
        try { r = await ops.rerun(repo, { number: e.number, commit: e.head, runs: Array.isArray(v.runs) ? v.runs : [] }); } catch (err) { r = { ok: false, detail: err.message }; }
        if (r && r.ok) reg.rerunRunning = e.head;
        lineas['ci-red'] = r && r.ok
          ? `${nombre} tenía un rojo que la CI no explica (${limpio(v.text, 120)}): relancé lo que falló (lo hizo el cuidador) · ${rama}`
          : `${nombre} tiene un rojo que la CI no explica (${limpio(v.text, 120)}) y no pude relanzarlo (${detalleDe(r)}) · ${rama}`;
      }
    } else if (v && v.kind === 'cancelado') {
      lineas['ci-red'] = `${nombre} tiene la CI cancelada: no la relanzo (${limpio(v.text, 120)}) · ${rama}`;
    } else if (v) {
      lineas['ci-red'] = `${nombre} tiene un rojo del pedido: ${limpio(v.text, 200)} · ${rama}`;
    }
  }
  return { lineas, extras };
}

/**
 * Una vuelta: la lectura única, el estado de cada pedido y los avisos nuevos. `refresh` y `readOne` se pasan en las
 * pruebas. `{ ok, problems, open, closed, notices }`.
 *
 * LA RAMA DE OTRA MÁQUINA: un pedido de la misma persona cuya rama no está en el clon de esta máquina lo avisa y
 * lo arregla el cuidador de la máquina que la tiene: acá no se puede hacer lo que el aviso pide. `enEstaMaquina(repo, p)`
 * lo contesta (true, false, o null si no se sabe: entonces se avisa). Que la rama no esté acá no prueba que esté en otra,
 * ni que la otra esté prendida: pasado CALLA_MS con la misma punta, se avisa y se arregla acá. Con un cuidador designado para la organización
 * (`designada`) no hay otro que lo avise: se avisa acá y se dice que la rama es de otra máquina.
 */
async function pass({ home = os.homedir(), tree = require(path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js')).teamTree({ env: process.env, home }), now = Date.now(), refresh, readOne = leerUno, ops, enEstaMaquina, designada, ramaDe = ramaDeLaCarpeta, cerrarFichas = cerrarFichasDelPedido, aLaPapelera = carpetaALaPapelera } = {}) {
  const SPN = require(path.join(ROOT, 'scripts', 'hooks', 'stuck-pr-notice.js'));
  const tieneLaRama = enEstaMaquina || SPN.ramaDeEstaMaquina({ reposRoot: SPN.raizDeLosRepos() });
  const hayDesignada = designada === undefined ? Boolean(maquinaDelCuidador({ home, arnes: tree }).designada) : designada;
  const problems = [];
  const declarados = SPN.reposDelArnes(tree);
  if (declarados.problema) return { ok: false, problems: [declarados.problema], open: 0, closed: 0, notices: 0 };
  const leido = leerJson(enviadosDe(home));
  const enviados = leido && typeof leido === 'object' && !Array.isArray(leido) ? leido : {};
  const vigentes = new Set();
  let nuevos = 0;
  // un aviso nuevo, una vez mientras siga vigente: su archivo espera en notices/ hasta que lo entrega la coordinadora. Lo
  // avisado antes del traspaso (`traspasado`, su hora) sale de nuevo, ahora con el traspaso: la coordinadora lo leyó
  // creyendo que la sesión seguía. sent.json lo escribe sólo la vuelta: el traspaso puede caer en medio de una
  const avisar = (k, linea, traspasado) => {
    vigentes.add(k);
    const desde = Date.parse(traspasado) || 0;
    if (Date.parse(enviados[k]) > desde) return;
    escribirJson(path.join(avisosDe(home), `${String(now).padStart(15, '0')}-${String(nuevos).padStart(4, '0')}-${unico()}.json`), { key: k, line: linea });
    // siempre después del traspaso, también si cayó con la vuelta empezada: si no, saldría otra vez
    enviados[k] = new Date(Math.max(now, desde + 1)).toISOString();
    nuevos += 1;
  };
  const cerrar = (r) => {
    // lo que no pudo leer, a la coordinadora: una vez mientras diga lo mismo
    if (problems.length) {
      const texto = limpio(problems.join(' · '), 600);
      try { avisar(`lectura:${texto}`, `el cuidador de pedidos no pudo leer: ${texto}`); } catch (e) { problems.push(`no pude guardar un aviso (${e.code || e.message})`); }
    }
    // lo enviado que ya no está vigente se olvida: si vuelve, es otra noticia
    try { escribirJson(enviadosDe(home), Object.fromEntries(Object.entries(enviados).filter(([k]) => vigentes.has(k)))); } catch (e) { problems.push(`no pude guardar los avisos enviados (${e.code || e.message})`); }
    try { podarEntregados(home, (k) => !vigentes.has(k)); } catch (e) { problems.push(`no pude guardar los avisos entregados (${e.code || e.message})`); }
    return { ok: problems.length === 0, problems, notices: nuevos, ...r };
  };
  const inicio = Date.now();
  try { await (refresh || ((t) => SPN.refrescar(t, home)))(tree); } catch (e) { problems.push(`la lectura se cayó (${limpio((e && e.message) || e, 160)})`); }
  const foto = leerJson(fotoDe(home));
  // una foto de antes de esta vuelta, aunque sea de un instante antes, es la de otra: no se procesa como de ahora
  if (!foto || !foto.lecturas || !(Date.parse(foto.at) >= inicio)) {
    problems.push('la lectura de esta vuelta no se hizo (sin foto nueva): no doy por visto ningún pedido');
    return cerrar({ open: 0, closed: 0 });
  }
  let abiertos = 0;
  let cerrados = 0;
  let lecturasDeCerrados = 0;
  // cuándo empezó a leer los que dejaron de estar abiertos en esta vuelta (el tope CIERRES_MS)
  let cierresDesde = null;
  const conQue = ops || opsDe(tree);
  // los pedidos de la persona de esta máquina, de la misma lectura: una lista de antes de esta vuelta no sirve
  const propios = leerJson(path.join(stateDir(home), 'own-prs.json'));
  const propiosDeAhora = Boolean(propios && propios.lecturas && Date.parse(propios.at) >= inicio);
  const esMioDe = (clave, n) => {
    const x = propiosDeAhora ? propios.lecturas[clave] : null;
    if (!x || !x.ok || !Array.isArray(x.value)) return null;
    return x.value.some((q) => q && Number(q.number) === Number(n));
  };
  // la lista de las constancias, la de los controles: la del árbol, o la del arnés si el árbol no la trae
  const constancias = (() => {
    let texto = null;
    for (const raiz of [tree, ROOT]) { try { texto = fs.readFileSync(path.join(raiz, INVENTARIO), 'utf8'); break; } catch (err) { if (err.code !== 'ENOENT') break; } }
    try { const l = JSON.parse(texto).approvals; return Array.isArray(l) && l.length && l.every((x) => typeof x === 'string' && x) ? l : null; } catch { return null; }
  })();
  const leidos = leerJson(arreglosDe(home));
  const arreglos = leidos && typeof leidos === 'object' && !Array.isArray(leidos) ? leidos : {};
  const cupo = { quedan: ARREGLOS_POR_VUELTA };
  // cada intento queda anotado antes de hacerlo: si no se puede anotar, no se arregla nada en esta vuelta
  const guardarArreglos = () => { try { escribirJson(arreglosDe(home), arreglos); return true; } catch (err) { problems.push(`no pude anotar los arreglos (${err.code || err.message})`); return false; } };
  if (!guardarArreglos()) cupo.quedan = 0;
  // los repos que no se pudieron leer, juntos por lo que dijo la lectura: sin un programa, todos los de esa plataforma
  // dicen lo mismo, y se dice una vez con la lista de repos
  const unread = new Map();
  for (const repo of declarados.repos) {
    const clave = claveDe(repo);
    // una lectura que quedó en la foto sin que la foto declare el repo es de otra vuelta
    const r = Array.isArray(foto.repos) && foto.repos.includes(clave) ? foto.lecturas[clave] : null;
    if (!r) { problems.push(`${limpio(repo.repo, 60)}: la lectura no lo trae`); continue; }
    if (r.reason === 'no_soportado') { problems.push(`${limpio(repo.repo, 60)}: su plataforma no lista pedidos, no lo miro`); continue; }
    if (!r.ok || !Array.isArray(r.value)) {
      const reason = limpio(r.detail || r.reason, 220);
      unread.set(reason, [...(unread.get(reason) || []), limpio(repo.repo, 60)]);
      continue;
    }
    const guardados = guardadosDe(home, clave);
    const vistos = new Set();
    for (const p of r.value) {
      if (!p || !Number.isInteger(Number(p.number))) continue;
      vistos.add(Number(p.number));
      const e = estadoAbierto(clave, p, now);
      const esMio = esMioDe(clave, e.number);
      const ajeno = e.causes.length > 0 && esMio === true && tieneLaRama(repo, p) === false;
      const antesDe = guardados[e.number];
      // desde cuándo calla: una punta nueva es que alguien la está trabajando, salvo la que trajo este cuidador. Mientras
      // la CI corre de nuevo el plazo sigue; en verde y sin causas se resolvió, y se olvida
      const traida = (arreglos[`${clave}#${e.number}`] || {}).updated;
      const sigue = antesDe && (antesDe.head === e.head || antesDe.head === traida) && Date.parse(antesDe.quietSince) <= now;
      const corriendo = ['PENDING', 'EXPECTED'].includes(String(e.ciState || '').toUpperCase());
      if (sigue && (ajeno || corriendo)) e.quietSince = antesDe.quietSince;
      else if (ajeno) e.quietSince = new Date(now).toISOString();
      escribirJson(archivoDe(home, clave, p.number), e);
      abiertos += 1;
      if (ajeno && !hayDesignada && now - Date.parse(e.quietSince) < CALLA_MS) {
        // lo ya avisado de esta punta sigue vigente: si la rama vuelve a esta máquina no se repite
        for (const k of Object.keys(enviados)) if (k.startsWith(`${clave}#${e.number}:`) && k.endsWith(`@${e.head}`)) vigentes.add(k);
        continue;
      }
      const deOtra = ajeno ? ' · su rama no está en esta máquina' : '';
      let hecho = { lineas: {}, extras: [] };
      // también sin causas, si tiene un arreglo anotado: así ve que lo relanzado volvió a correr
      if (!e.draft && !esBot(p.author) && (e.causes.length || arreglos[`${clave}#${e.number}`])) {
        const antes = JSON.stringify(arreglos);
        try { hecho = await arreglar({ repo, clave, p, e, now, ops: conQue, arreglos, cupo, esMio, constancias }); } catch (err) { problems.push(`pedido ${e.number}: el arreglo se cayó (${limpio(err.message, 120)})`); }
        if (JSON.stringify(arreglos) !== antes) guardarArreglos();
      }
      // un pedido traspasado (T-980): su sesión ya no está, y el aviso dice dónde abrir la que lo arregla
      const traspaso = traspasoDe(home, clave, e.number);
      const tras = traspaso ? textoDelTraspaso(traspaso, p.sourceBranch, ramaDe) : '';
      // un pedido traspasado que pasó a borrador ya no lo mira nadie: se avisa una vez por punta
      if (traspaso && e.draft) {
        try { avisar(`${clave}#${e.number}:traspaso-borrador@${e.head}`, `pedido ${e.number} (${limpio(repo.repo, 60)}) está en borrador y su sesión lo traspasó: el cuidador no mira borradores, que lo vigile una sesión · ${limpio(p.sourceBranch, 120)}${tras}`); } catch (err) { problems.push(`no pude guardar un aviso (${err.code || err.message})`); }
      }
      for (const causa of e.causes) {
        const linea = Object.prototype.hasOwnProperty.call(hecho.lineas, causa) ? hecho.lineas[causa] : lineaDe(repo, p, causa);
        if (linea === null) { vigentes.add(`${clave}#${e.number}:${causa}@${e.head}`); continue; }
        try { avisar(`${clave}#${e.number}:${causa}@${e.head}`, `${linea}${deOtra}${tras}`, traspaso && traspaso.at); } catch (err) { problems.push(`no pude guardar un aviso (${err.code || err.message})`); }
      }
      for (const [k, linea] of hecho.extras) {
        try { avisar(k, `${linea}${deOtra}${tras}`, traspaso && traspaso.at); } catch (err) { problems.push(`no pude guardar un aviso (${err.code || err.message})`); }
      }
    }
    // los arreglos anotados de los que ya no están abiertos se olvidan
    const antesDeOlvidar = Object.keys(arreglos).length;
    for (const k of Object.keys(arreglos)) if (k.startsWith(`${clave}#`) && !vistos.has(Number(k.slice(clave.length + 1)))) delete arreglos[k];
    if (Object.keys(arreglos).length !== antesDeOlvidar) guardarArreglos();
    // los que ya no están abiertos: entraron o se cerraron. Se lee cada uno; si no se puede, sigue como estaba
    for (const [n, e] of Object.entries(guardados)) {
      if (vistos.has(Number(n))) continue;
      if (e.state !== 'open') {
        if (now - Date.parse(e.closedAt || e.seenAt) > CERRADO_DIAS * DIA_MS) { try { fs.rmSync(archivoDe(home, clave, n), { force: true }); } catch { /* la próxima */ } }
        try { fs.rmSync(traspasoArchivo(home, clave, n), { force: true }); } catch { /* lo borra la vuelta siguiente */ }
        continue;
      }
      // con tope por vuelta: el resto sigue abierto y se lee en la siguiente. Cerrar las fichas de cada uno puede tardar
      // (la puerta, sin red, hasta ~45 s por pedido): pasado CIERRES_MS desde el primero de la vuelta, lo que falta espera
      // a la siguiente, así la vuelta no se estira hasta que el cuidador parezca muerto. Se cuenta desde el primero, no
      // desde el comienzo de la vuelta: con una lectura lenta, cada vuelta lee igual al menos uno y nada queda sin leer
      if (lecturasDeCerrados >= CERRADOS_POR_VUELTA || (cierresDesde !== null && Date.now() - cierresDesde > CIERRES_MS)) continue;
      if (cierresDesde === null) cierresDesde = Date.now();
      lecturasDeCerrados += 1;
      let x;
      try { x = await readOne(repo, Number(n), tree); } catch (err) { x = { ok: false, detail: (err && err.message) || String(err) }; }
      const estado = x && x.ok && x.value ? x.value.state : null;
      if (estado === 'merged' || estado === 'closed') {
        // las fichas que declara se cierran antes de anotarlo cerrado: si la vuelta se corta en el medio, la siguiente lo
        // vuelve a leer y a cerrar, y lo ya cerrado vuelve como «ya estaba cerrada», que no se avisa
        // con los mensajes en null (la plataforma no los pudo leer: un corte) no se sabe qué declara: se vuelve a leer en las
        // vueltas siguientes, y recién a la tercera se avisa y se anota
        const sinMensajes = estado === 'merged' && x.value.commitMessages === null;
        if (sinMensajes && (Number(e.unreadMessages) || 0) < SIN_MENSAJES_MAX - 1) {
          escribirJson(archivoDe(home, clave, n), { ...e, unreadMessages: (Number(e.unreadMessages) || 0) + 1 });
          continue;
        }
        if (estado === 'merged') {
          let lineas;
          try { lineas = await cerrarFichas({ home, number: Number(n), valor: x.value }); } catch (err) { lineas = [`el cierre de sus fichas se cayó (${limpio((err && err.message) || err, 120)}): cerralas con pending.js close`]; }
          for (const l of lineas || []) {
            const linea = `pedido ${Number(n)} (${limpio(repo.repo, 60)}) entró, y sus fichas: ${limpio(l, 300)}`;
            try { avisar(`${clave}#${Number(n)}:fichas:${linea}`, linea); } catch (err) { problems.push(`no pude guardar un aviso (${err.code || err.message})`); }
          }
          // la carpeta de la sesión que lo traspasó, con su trabajo ya en main, va a la Papelera (T-1905). La que
          // todavía tiene una sesión viva adentro, algo sin guardar o es un puesto fijo queda: la barre el arranque
          const t = traspasoDe(home, clave, n);
          if (t) { try { aLaPapelera(t.folder, { home }); } catch (err) { problems.push(`pedido ${Number(n)}: no pude mandar su carpeta a la Papelera (${limpio((err && err.message) || err, 120)})`); } }
        }
        escribirJson(archivoDe(home, clave, n), { ...e, state: estado, closedAt: new Date(now).toISOString(), mergeCommit: x.value.mergeCommit || null, causes: [] });
        try { fs.rmSync(traspasoArchivo(home, clave, n), { force: true }); } catch { /* lo borra la vuelta siguiente */ }
        cerrados += 1;
      } else if (estado !== 'open') problems.push(`pedido ${Number(n)} (${limpio(repo.repo, 60)}): no pude leer si entró (${limpio((x && (x.detail || x.reason)) || 'sin estado', 120)})`);
    }
  }
  problems.unshift(...[...unread].map(([reason, repos]) => `${asList(repos)}: ${reason}`));
  return cerrar({ open: abiertos, closed: cerrados });
}

/** Los avisos entregados: `[{ archivo, key, line }]`. */
function leerEntregados(home) {
  let nombres = [];
  try { nombres = fs.readdirSync(entregadosDe(home)).filter((f) => f.endsWith('.json')).sort(); } catch { return []; }
  return nombres.map((f) => ({ archivo: path.join(entregadosDe(home), f), ...(leerJson(path.join(entregadosDe(home), f)) || {}) }))
    .filter((x) => typeof x.key === 'string' && x.key && typeof x.line === 'string' && x.line);
}
/** Borra los entregados cuya clave `fuera(clave)` dice que ya no va. */
function podarEntregados(home, fuera) {
  for (const x of leerEntregados(home)) if (fuera(x.key)) fs.rmSync(x.archivo, { force: true });
}

/**
 * Los avisos que esperan a la coordinadora, los más viejos primero y de a 20, sin borrarlos: `{ lines, ack }`. `ack()`
 * los saca de `notices/` y los guarda entre los entregados, y se llama recién con los renglones ya puestos en el turno.
 * Si quedan más, un renglón lo dice y salen en el turno siguiente.
 */
function peekNotices({ home = os.homedir() } = {}) {
  let nombres = [];
  try { nombres = fs.readdirSync(avisosDe(home)).filter((f) => f.endsWith('.json')).sort(); } catch { return { lines: [], ack: () => {} }; }
  const tomados = nombres.slice(0, POR_TURNO);
  const lines = [];
  const entregar = {};
  for (const f of tomados) {
    const x = leerJson(path.join(avisosDe(home), f));
    if (x && typeof x.line === 'string' && x.line) {
      lines.push(x.line);
      if (typeof x.key === 'string' && x.key) entregar[x.key] = x.line;
    }
  }
  const quedan = nombres.length - tomados.length;
  if (quedan > 0) lines.push(`(+${quedan} avisos más del cuidador: salen en el próximo turno)`);
  return {
    lines,
    ack: () => {
      // primero se guardan, después se borran: un corte entre medio repite el aviso, nunca lo pierde
      for (const [k, line] of Object.entries(entregar)) escribirJson(entregadoArchivo(home, k), { key: k, line });
      for (const f of tomados) fs.rmSync(path.join(avisosDe(home), f), { force: true });
    },
  };
}

/**
 * Los avisos ya entregados que siguen vigentes (su clave sigue en sent.json: el problema no cambió): `[renglón]`. El turno
 * de la coordinadora los dice una vez a cada coordinadora, y otra vez después de compactar o limpiar su conversación: la
 * que llega con un relevo sabe del rojo que oyó la anterior (T-1402). Sólo con el cuidador vivo: parado, sent.json no se
 * pone al día y el rojo pudo haberse ido; al relanzarlo, su primera vuelta los poda.
 */
function currentNotices({ home = os.homedir(), now = Date.now() } = {}) {
  if (!alive({ home, now })) return [];
  const enviados = leerJson(enviadosDe(home));
  if (!enviados || typeof enviados !== 'object' || Array.isArray(enviados)) return [];
  return leerEntregados(home).filter((x) => enviados[x.key]).map((x) => x.line);
}

/** `peekNotices` y su confirmación juntos, para quien entrega en el mismo paso: `[renglón]`. */
function takeNotices({ home = os.homedir() } = {}) {
  const { lines, ack } = peekNotices({ home });
  ack();
  return lines;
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

/**
 * EL TRASPASO (T-980). La sesión de una ficha, con su pedido abierto y la CI lanzada, anota el pedido y su carpeta y
 * termina: esperar la CI y la cola en la misma conversación relee en cada paso todo lo que la ficha ya leyó. Desde ahí
 * lo mira el cuidador, y cada aviso suyo de ese pedido (un rojo, un choque, la constancia que falta) dice dónde abrir la
 * sesión nueva que lo arregla. Lo anota sólo si alguien lo va a mirar: con el cuidador vivo en esta máquina, el repo
 * entre los que mira y el pedido abierto y no borrador, leído en la plataforma en ese momento (el cuidador puede no
 * haberlo visto todavía). Si no, sale 1 y la sesión sigue con su pedido como antes. `{ code, text }`; 2 con argumentos
 * mal escritos. `maquina`, `vivo`, `arbol` y `leer` se pasan en las pruebas.
 */
async function handoff({ home = os.homedir(), repo, number, folder = process.cwd(), session = null, sid = null, task = null, now, vivo, maquina, arbol, leer } = {}) {
  const pedida = limpio(repo, 300);
  const n = Number(number);
  const seguirSin = 'no lo traspasé: seguí vos con tu pedido hasta que quede en verde o encolado';
  if (!pedida || !pedida.includes('/')) return { code: 2, text: `--repo va con la clave del repo como la muestra pr-keeper.js status (<org>/<repo>, o <org>/<proyecto>/<repo>): ${seguirSin}` };
  if (!Number.isInteger(n) || n <= 0) return { code: 2, text: `--number va con el número del pedido: ${seguirSin}` };
  let carpeta = path.resolve(String(folder));
  if (!fs.existsSync(carpeta)) return { code: 2, text: `la carpeta ${carpeta} no existe: ${seguirSin}` };
  let tree = arbol;
  try { if (!tree) tree = require(path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js')).teamTree({ env: process.env, home }); } catch { tree = null; }
  // el comando que se sugiere es uno que pr-wait lee (T-2412): el repo con su identidad entera, como lo resuelve pr-wait,
  // o el texto si la plataforma que lo atiende nombra un repo con esas partes (`org/repo`). Uno que no (<proyecto>/<repo>
  // donde la plataforma pide también la organización) se pide entero, sin un comando que fallaría
  const coordinacion = require(path.join(__dirname, 'coordination.js'));
  const opciones = tree ? { tree, home } : { home };
  // El repo va entre comillas en un comando que lee un agente: sólo con una forma que pr-wait acepta (sin comillas ni `$`)
  const tieneForma = (x) => coordinacion.ORG_REPO.test(x) || coordinacion.ORG_PROYECTO_REPO.test(x);
  const seguirCon = (k) => {
    let literal = null;
    let porQue = 'no está en team-repos.json y así pr-wait no lo lee';
    try {
      const e = coordinacion.prWaitRepo(k, opciones);
      if (e.repo && typeof e.repo === 'object') literal = claveDe(e.repo);
      else if (tieneForma(k)) {
        const c = require(path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js')).choose('change-request.read', { ...opciones, repo: k });
        const TR = require(path.join(ROOT, 'scripts', 'lib', 'team-repos.js'));
        const forma = c.ok ? TR.repoShape(Object.keys(TR.CONNECTORS).find((p) => TR.connectorOf(p) === c.value.connector)) : null;
        if (forma && forma.keys.length === k.split('/').length) literal = k;
      }
    } catch (err) { literal = null; porQue = `no lo pude resolver como lo lee pr-wait (${limpio((err && err.message) || String(err), 160)})`; }
    if (literal && !tieneForma(literal)) literal = null;
    const espera = `node "${path.join(__dirname, 'coordination.js')}" pr-wait --repo`;
    if (literal) return `${seguirSin} (la CI, de fondo: ${espera} "${literal}" --number ${n} --ci)`;
    return `${seguirSin} (la CI, de fondo: ${espera} <organización>/<proyecto>/<repo> --number ${n} --ci; «${k}» ${porQue})`;
  };
  let seguir = seguirCon(pedida);
  let m = null;
  try { m = (maquina || (() => maquinaDelCuidador({ home, arnes: tree })))(); } catch { m = null; }
  if (m && m.otra) return { code: 1, text: `el cuidador de pedidos corre en la máquina ${m.designada}, no en ésta: ${seguir}` };
  const ahora = () => (now == null ? Date.now() : now);
  if (!alive({ home, now: ahora(), ...(vivo ? { vivo } : {}) })) return { code: 1, text: `el cuidador de pedidos no corre en esta máquina: ${seguir}` };
  // mira sólo los repos del arnés: un pedido de otro repo no le llega. La clave se compara sin mayúsculas, y <org>/<repo>
  // vale para uno de Azure DevOps si un solo repo declarado tiene esa organización y ese nombre
  let declarados = null;
  try {
    const d = require(path.join(ROOT, 'scripts', 'hooks', 'stuck-pr-notice.js')).reposDelArnes(tree);
    declarados = d.problema ? null : d.repos;
  } catch { declarados = null; }
  if (!declarados) return { code: 1, text: `no pude leer qué repos mira el cuidador: ${seguir}` };
  const baja = pedida.toLowerCase();
  let elegidos = declarados.filter((r) => claveDe(r).toLowerCase() === baja);
  if (!elegidos.length) elegidos = declarados.filter((r) => `${r.org}/${r.repo}`.toLowerCase() === baja);
  if (elegidos.length !== 1) return { code: 1, text: `el cuidador no mira ${pedida} (mira ${asList(declarados.map(claveDe))}): ${seguir}` };
  const elegido = elegidos[0];
  const clave = claveDe(elegido);
  seguir = seguirCon(clave);
  // el pedido, leído ahora: el estado guardado por el cuidador puede no existir todavía o ser de antes
  let x;
  try { x = await (leer || ((r, num) => leerUno(r, num, tree)))(elegido, n); } catch (err) { x = { ok: false, detail: (err && err.message) || String(err) }; }
  if (!x || !x.ok || !x.value) return { code: 1, text: `no pude leer el pedido ${n} de ${clave} (${limpio((x && (x.detail || x.reason)) || 'sin respuesta', 160)}): ${seguir}` };
  if (x.value.state === 'merged' || x.value.state === 'closed') return { code: 0, text: `el pedido ${n} ya está ${x.value.state === 'merged' ? 'adentro' : 'cerrado'}: no hay nada que traspasar; terminá` };
  if (x.value.state !== 'open') return { code: 1, text: `no sé si el pedido ${n} de ${clave} está abierto: ${seguir}` };
  if (x.value.draft === true) return { code: 1, text: `el pedido ${n} es borrador y el cuidador no mira borradores: ${seguir}` };
  // la carpeta que se anota es la copia del pedido: si la sesión traspasa desde otra copia del mismo repo (la suya, con
  // otra rama), se busca la que tiene la rama del pedido. Sin eso, el aviso de un rojo mandaba la sesión nueva a una
  // carpeta que no tiene el pedido (T-1545)
  const delPedido = typeof x.value.sourceBranch === 'string' ? x.value.sourceBranch.replace(/^refs\/heads\//, '') : null;
  const desde = carpeta;
  let enCarpeta = ramaDeLaCarpeta(carpeta);
  if (delPedido && enCarpeta !== delPedido) {
    const suya = copiaConLaRama(carpeta, delPedido);
    if (suya) { carpeta = suya; enCarpeta = delPedido; }
  }
  // el repo principal de la carpeta: si la carpeta cambia de rama (un puesto que se soltó), el aviso ofrece una copia nueva
  let principal = null;
  try { principal = require(path.join(ROOT, 'scripts', 'lib', 'sibling-copy.js')).mainOf(carpeta) || null; } catch { principal = null; }
  // la rama de la carpeta al traspasar: con ella, `coordination.js close` deja cerrar la sesión aunque la rama no haya
  // entrado a main, porque la sigue el cuidador (T-1127). Sólo si es la rama del pedido: otra no la sigue nadie
  const rama = enCarpeta && (!delPedido || delPedido === enCarpeta) ? enCarpeta : null;
  // la sesión traspasó desde otra carpeta: se dice cuál quedó, y si no hay copia con la rama del pedido, que no la hay
  const donde = carpeta !== desde ? ` Quedó anotada ${limpio(carpeta, 300)}, la copia que tiene la rama ${limpio(delPedido, 200)} del pedido, no la carpeta desde la que lo traspasaste.`
    : delPedido && enCarpeta !== delPedido ? ` Esta carpeta no está en la rama ${limpio(delPedido, 200)} del pedido y ninguna copia de este repo la tiene: el arreglo iría a una copia nueva de esa rama. Si el pedido salió de otra carpeta, repetí el traspaso con --folder <esa carpeta>.` : '';
  // la hora es la de escribirlo, no la de empezar: lo que avisó una vuelta mientras se leía el pedido es de antes
  escribirJson(traspasoArchivo(home, clave, n), {
    repo: clave, number: n, folder: carpeta, main: principal, branch: rama ? limpio(rama, 200) : null, session: session ? limpio(session, 80) : null, sid: sid ? limpio(sid, 80) : null,
    task: task ? limpio(task, 40) : null, at: new Date(ahora()).toISOString(),
  });
  // lo ya avisado de este pedido lo vuelve a avisar la vuelta siguiente, con el traspaso (`avisar`, en `pass`); lo entregado
  // de antes no sale al lado del aviso nuevo
  try { podarEntregados(home, (k) => k.startsWith(`${clave}#${n}:`)); } catch { /* sale el de antes al lado del nuevo */ }
  return { code: 0, text: `traspaso anotado: el cuidador mira el pedido ${n} de ${clave} y le avisa a la coordinadora un rojo o un choque, con esta carpeta para arreglarlo.${donde} Avisale el número a la coordinadora y terminá.` };
}

/**
 * La carpeta de un pedido traspasado que entró, a la Papelera si su trabajo está en main y nada la frena
 * (scripts/hooks/worktree-sweep.js `trashIfEntered`). `{ trashed, why? }`.
 */
function carpetaALaPapelera(folder, { home = os.homedir() } = {}) {
  return require(path.join(ROOT, 'scripts', 'hooks', 'worktree-sweep.js')).trashIfEntered(folder, { home });
}

/** El traspaso anotado de un pedido, o null. */
function traspasoDe(home, clave, n) {
  const t = leerJson(traspasoArchivo(home, clave, n));
  return t && typeof t === 'object' && typeof t.folder === 'string' && Number.isInteger(t.number) ? t : null;
}

/** Los traspasos anotados de la máquina, sin los de más de una semana (los de un pedido que nadie volvió a ver). */
function handoffs({ home = os.homedir(), now = Date.now() } = {}) {
  let nombres = [];
  try { nombres = fs.readdirSync(traspasosDe(home)).filter((f) => f.endsWith('.json')); } catch { return []; }
  const out = [];
  for (const f of nombres) {
    const t = leerJson(path.join(traspasosDe(home), f));
    if (!t || typeof t.folder !== 'string' || !Number.isInteger(t.number)) continue;
    if (now - Date.parse(t.at) > CERRADO_DIAS * DIA_MS) { try { fs.rmSync(path.join(traspasosDe(home), f), { force: true }); } catch { /* la próxima */ } continue; }
    out.push(t);
  }
  return out;
}

/**
 * La carpeta de la copia de trabajo del repo de `carpeta` que tiene `rama`, o null: ninguna la tiene, la que la tiene ya
 * no está en el disco, o git no contestó.
 */
function copiaConLaRama(carpeta, rama) {
  try {
    const r = require(path.join(ROOT, 'scripts', 'lib', 'sibling-copy.js')).gitIn(carpeta, ['worktree', 'list', '--porcelain']);
    if (r.code !== 0 || !r.out) return null;
    for (const bloque of String(r.out).split(/\n\n+/)) {
      const c = /^worktree (.+)$/m.exec(bloque);
      const b = /^branch refs\/heads\/(.+)$/m.exec(bloque);
      if (c && b && b[1].trim() === rama && fs.existsSync(c[1].trim())) return path.resolve(c[1].trim());
    }
  } catch { /* sin copia que ofrecer */ }
  return null;
}

/** La rama en que está ahora una carpeta, o null. */
function ramaDeLaCarpeta(carpeta) {
  try {
    const r = require(path.join(ROOT, 'scripts', 'lib', 'sibling-copy.js')).gitIn(carpeta, ['symbolic-ref', '-q', '--short', 'HEAD']);
    return r.code === 0 && r.out ? String(r.out).trim() : null;
  } catch { return null; }
}

/**
 * Lo que agrega un traspaso al aviso de su pedido: quién lo dejó y cómo abrir la sesión nueva. En su carpeta si sigue en
 * la rama del pedido; si cambió (un puesto que se soltó y tomó otra ficha), una copia nueva de la rama desde su repo.
 */
function textoDelTraspaso(t, rama, ramaDe = ramaDeLaCarpeta) {
  if (!t) return '';
  const quien = t.session ? limpio(t.session, 80) : 'la sesión de su ficha';
  const ficha = t.task ? ` (${limpio(t.task, 40)})` : '';
  const coord = `node "${path.join(__dirname, 'coordination.js')}" open`;
  const r = limpio(rama, 200);
  let como;
  if (r && ramaDe(t.folder) === r) como = `en su carpeta — ${coord} --cwd "${limpio(t.folder, 300)}" -- <qué arreglar>`;
  else if (r && t.main) como = `en una copia nueva de su rama (su carpeta ya no está en ${r}) — ${coord} --repo "${limpio(t.main, 300)}" --branch ${r} -- <qué arreglar>`;
  else como = `en una copia de su rama${r ? ` ${r}` : ''} (su carpeta ${limpio(t.folder, 300)} ya no está en ella)`;
  return ` · lo traspasó ${quien}${ficha} al abrirlo: si ya cerró, el arreglo va a una sesión nueva ${como}`;
}

function latir(home, intervalo, extra = {}) {
  const previo = leerJson(latidoDe(home)) || {};
  escribirJson(latidoDe(home), { ...previo, pid: process.pid, interval: intervalo, beatAt: new Date().toISOString(), ...extra });
}

/**
 * UNO POR ORGANIZACIÓN (T-600): con `coordination.pr_keeper_machine` en el perfil, el cuidador corre sólo en esa máquina.
 * Las dos máquinas miraban los mismos pedidos de la misma cuenta, cada una por su lado. `{ designada, esta, otra }`:
 * `otra` es true sólo si las dos se saben y no son la misma (con o sin el código del final). Sin la clave, o sin saber el nombre de esta máquina, corre
 * como antes: no saberlo no deja a la organización sin cuidador. Sin la clave, `esta` es null: no se pregunta.
 */
function maquinaDelCuidador({ home = os.homedir(), env = process.env, arnes, nombre } = {}) {
  let designada = null;
  try {
    const T = require(path.join(ROOT, 'scripts', 'lib', 'tycon-config.js'));
    // el perfil del mismo árbol del que salen los repos (desde una copia de trabajo, el instalado: T-943)
    const arbol = arnes || require(path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js')).teamTree({ env, home });
    const v = T.coordinacion(T.cargar({ home, env, arnes: arbol })).pr_keeper_machine.value;
    designada = typeof v === 'string' && v.trim() ? v.trim() : null;
  } catch { designada = null; }
  // sin máquina designada, el nombre de ésta no cambia la respuesta y no se pregunta: en macOS sale de `scutil`, un
  // proceso por pregunta, y el aviso de la coordinadora lo pide en cada turno
  if (!designada) return { designada: null, esta: null, otra: false };
  let esta = null;
  try { esta = (nombre || require(path.join(ROOT, 'scripts', 'metrics', 'upload-runs.js')).nombreDeMaquina)() || null; } catch { esta = null; }
  // el nombre lleva al final el código de la máquina (`-b274e100`), que cambia si se regenera: con el mismo nombre sin el
  // código también es ésta: un código regenerado no deja a la organización sin cuidador
  const base = (x) => String(x).toLowerCase().replace(/-[0-9a-f]{8}$/, '');
  // acá ya hay máquina designada (sin ella se salió arriba): es otra sólo si además se sabe el nombre de ésta
  return { designada, esta, otra: Boolean(esta && base(designada) !== base(esta)) };
}

// el renglón con que termina cuando su código cambió en el disco: dice que no es una caída (T-2042)
const CODIGO_NUEVO = 'el arnés se actualizó mientras corría (mi código cambió en el disco): termino para que el turno de la coordinadora me relance con la versión nueva; no es una caída';

/**
 * El bucle de la máquina. `{ code, text }`. `coordinadora`, `maquina`, `vuelta`, `sleep`, `vueltas` y `codigoCambio` se
 * pasan en las pruebas.
 *
 * EL CÓDIGO NUEVO (T-2042): node carga los archivos una vez, al arrancar, y un cuidador vivo por días seguía con el código
 * de ese día aunque el arnés se actualizara. Antes de cada vuelta mira si su código cambió en el disco, con la misma pieza
 * que la espera de pedidos (coordination.js `codeChangedSince`). Si cambió, suelta el puesto y termina con `CODIGO_NUEVO`.
 * No se relanza solo: cada actualización dejaría otro proceso esperando al nuevo, por días.
 */
async function run({ home = os.homedir(), intervalo = INTERVALO_S, coordinadora, maquina = () => maquinaDelCuidador({ home }), vuelta = (h) => pass({ home: h }), sleep = (ms) => new Promise((ok) => setTimeout(ok, ms)), vueltas = Infinity, codigoCambio } = {}) {
  let m = null;
  try { m = maquina(); } catch { m = null; }
  if (m && m.otra) return { code: 0, text: `el cuidador de pedidos de la organización corre en la máquina ${m.designada} (coordination.pr_keeper_machine): en ésta no lanzo otro` };
  if (!reserve({ home })) return { code: 0, text: `ya hay un cuidador en esta máquina (proceso ${duenoDelPuesto(home) || 'sin leer'}): no lanzo otro` };
  const hayCoordinadora = coordinadora || (() => Boolean(require(path.join(__dirname, 'coordination.js')).confirmedCoordinator(home)));
  const cambio = codigoCambio || require(path.join(__dirname, 'coordination.js')).codeChangedSince();
  // `respetaPausa` con el propio número de proceso: el freno de firmas deja firmar sólo con un cuidador que mira la pausa
  // (uno de una versión anterior hereda el campo del archivo, pero no su número)
  latir(home, intervalo, { startedAt: new Date().toISOString(), respetaPausa: process.pid });
  const soltar = () => {
    try { const k = leerJson(latidoDe(home)); if (k && k.pid === process.pid) fs.rmSync(latidoDe(home), { force: true }); } catch { /* vence solo */ }
    try { if (duenoDelPuesto(home) === process.pid) fs.rmSync(puestoDe(home), { force: true }); } catch { /* lo toma el próximo */ }
  };
  process.once('SIGTERM', () => { soltar(); process.exit(0); });
  let sinCoordinadora = 0;
  try {
    for (let i = 0; i < vueltas; i++) {
      if (duenoDelPuesto(home) !== process.pid) return { code: 0, text: 'otro proceso tomó el puesto del cuidador: termino' };
      if (cambio()) return { code: 0, text: CODIGO_NUEVO };
      // con el dueño firmando, la vuelta espera a la siguiente (T-831, scripts/lib/pr-keeper-pause.js): una vuelta trae main
      // o encola, y eso cambiaría lo firmado
      const entra = PAUSA.entrar({ home });
      if (!entra.ok) {
        latir(home, intervalo, { paused: { at: new Date().toISOString(), why: entra.motivo } });
        // pausado, espera a que venza la pausa y no una vuelta entera más
        const falta = PAUSA.hasta({ home }) - Date.now();
        if (Number.isFinite(falta) && falta > 0 && falta < intervalo * 1000 && i + 1 < vueltas) { await sleep(falta + 1000); continue; }
      } else {
        let r;
        try { r = await vuelta(home); } finally { PAUSA.salir({ home }); }
        latir(home, intervalo, { paused: null, lastPass: { at: new Date().toISOString(), ok: r.ok, problems: r.problems.slice(0, 5), open: r.open, notices: r.notices } });
      }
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
  return { alive: k, lastPass: latido && latido.lastPass ? latido.lastPass : null, paused: latido && latido.paused && typeof latido.paused === 'object' ? latido.paused : null, prs };
}

function statusText(s) {
  const out = [s.alive ? `cuidador de pedidos: corre (proceso ${s.alive.pid}, último latido ${s.alive.beatAt})` : 'cuidador de pedidos: no corre'];
  if (s.lastPass) out.push(`última vuelta: ${s.lastPass.at}${s.lastPass.ok ? '' : ` con problemas: ${(s.lastPass.problems || []).join(' · ')}`}`);
  // la vuelta salteada: por la firma del dueño, o porque no pudo anotarla (scripts/lib/pr-keeper-pause.js)
  if (s.paused) out.push(`vuelta salteada a las ${s.paused.at}: ${s.paused.why}`);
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
  if (cmd === 'hand-off') {
    const valor = (k) => { const i = resto.indexOf(k); return i >= 0 ? resto[i + 1] : undefined; };
    return handoff({
      repo: valor('--repo'), number: valor('--number'), folder: valor('--folder') || process.cwd(), session: valor('--session') || null,
      task: valor('--task') || null, sid: require(path.join(ROOT, 'scripts', 'lib', 'live-sessions.js')).selfFromEnv() || null,
    }).then((r) => {
      (r.code === 2 ? process.stderr : process.stdout).write(`${r.code === 2 ? 'pr-keeper: ' : ''}${r.text}\n`);
      return r.code;
    });
  }
  process.stderr.write('uso: pr-keeper.js run [--interval <s>] | once | status [--json] | hand-off --repo <org/repo> --number <n> [--session <nombre>] [--task <T-n>] [--folder <carpeta>]\n');
  return Promise.resolve(2);
}

module.exports = { CALLA_MS, reserve, alive, maquinaDelCuidador, causesOf, lineaDe, pass, cerrarFichasDelPedido, peekNotices, takeNotices, currentNotices, prState, run, status, statusText, dirDe, archivoDe, handoff, handoffs, INTERVALO_S };
if (require.main === module) main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { process.stderr.write(`pr-keeper: ${(e && e.message) || e}\n`); process.exit(1); });
