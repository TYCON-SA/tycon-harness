#!/usr/bin/env node
'use strict';
// stuck-pr-notice.js — SessionStart: en un repo del arnés, dice en una línea por pedido qué pedidos con auto-completar
// llevan más de una hora trabados. Un pedido con auto-completar que choca con su destino, o que está limpio y no entra,
// no avisa a nadie: se queda abierto días mientras todos creen que ya entró.
//
// A QUÉ REPOS MIRA: todos los del arnés que declara `team-repos.json` del árbol (`public`, `profile`, `operations`,
// `maintainers` y `harness_copies`, sin repetir). Los de `merge_suites` no: son de producto. Sumar un repo ahí lo suma
// al aviso. Los lee por la capa de plataforma (`change-request.list`, scripts/lib/platform/platform.js); un repo cuya
// plataforma no tiene esa operación (`no_soportado`) se calla.
//
// QUÉ ES TRABADO, con auto-completar puesto y visto en el mismo estado y con la misma punta de rama más de una hora:
//   · en choque con su destino, borrador o no;
//   · sin choque y no borrador: limpio, esperando o en un estado que la plataforma no aclara. Un borrador limpio no entra
//     a propósito.
// La plataforma no dice desde cuándo un pedido está así: el reloj es el de este aviso. Guarda por pedido su estado, su
// punta y desde cuándo lo ve así (`stuck-prs.json`); si cambia el estado o la punta, el reloj vuelve a cero. Los pedidos
// que ya no están se borran sólo con una lectura entera del repo.
//
// LA RED: un tope de 5 s para todos los repos juntos, y una foto de la lectura por 10 minutos (`stuck-prs-photo.json`):
// con la foto vigente no sale a la red. Lee sin los controles de cada pedido (`checks: false`) y con la cola donde la
// plataforma la tiene (`queue: true`). Lo que el tope cortó lo termina una lectura de fondo (`--refresh`, con un
// candado para no lanzar dos; TYCON_STUCK_PR_REFRESH_MS, 90 s) que deja la foto entera para el próximo arranque;
// mientras tanto vale la foto anterior de menos de 24 h, con su edad dicha. Sin foto, «no medido» y no toca el estado:
// nunca calla como si no hubiera nada.
//
// LA COLA: un pedido que la plataforma sacó de la cola (sin auto-completar y fuera de ella) sale enseguida y sin reloj,
// con la causa: la CI combinada en rojo (con lo que falló, cuando la lectura de fondo lo encontró en el registro de la
// corrida de la cola: la constancia que falta o las suites en rojo), el choque con main, o lo que la plataforma diga. Uno con auto-completar que no
// tiene lugar en la cola lo dice. «Todavía no calculado» no es un estado: conserva el anterior y su reloj.
//
// Muestra 5 pedidos como máximo, los más viejos primero, y el resto como «(+N más)». El texto que viene de la plataforma
// (la rama) se sanea: sin `##` (lo leería un pipeline como una orden) y en una sola línea.
//
// FUERA DE LA COLA DESPUÉS DE UN EMPUJE, en GitHub: uno que ya había pedido entrar (caído de la cola o con auto-merge) y
// recibió una punta nueva lo re-encola la lectura de fondo, una vez por punta, si está aprobado, limpio y en verde
// (`requeued-prs.json`); si no, sale por qué no. Uno caído por choque o porque la cola venció, también con la misma punta.
// Uno caído por pruebas en rojo, o por un motivo que no se conoce, con la misma punta no: volvería a caer; y si no se sabe
// con qué punta cayó, tampoco: no se adivina por fechas. Las dos cosas se dicen. Lo mismo, y las caídas de la cola, le
// llegan a la coordinadora en cada turno. Sólo los del equipo (T-529): uno de afuera o desde un fork no se re-encola nunca,
// y la mutación fija la punta revisada (`expectedHeadOid`). Tampoco uno cuyo título empieza con «No encolar», leído justo
// antes de encolar: ni vuelve a la cola ni se propone encolarlo, y su choque o su rojo se dicen igual (T-2749).
//
// LISTO Y SIN ENTRAR, en GitHub: un pedido limpio, no borrador, sin auto-merge, fuera de la cola y sin caída registrada,
// igual más de 10 minutos, sale con el comando para encolarlo: nadie lo va a mergear. Lo mismo le llega a la coordinadora en
// cada turno (`coordinatorLines`, desde scripts/tools/coordination.js), de la foto y sin salir a la red. Con una foto de
// más de 10 minutos (en la coordinadora, o en el arranque cuando la lectura en vivo llega a su tope) no se afirma que
// sigue fuera de la cola: pudo entrar después, y con cola GitHub no trae el auto-merge. Se dice de cuándo es la lectura.
//
// SIN CHOQUE Y SIN AUTO-COMPLETAR, en Azure: un pedido no borrador, sin choque y sin auto-completar, igual más de 10
// minutos, sale con el comando para ponerle auto-completar, también en el turno de la coordinadora. La lista de Azure no
// trae sus controles: no se dice «listo», sólo que nadie lo va a completar.
//
// LOS PEDIDOS DE LA PERSONA, para /office: la lectura de fondo deja en `own-prs.json` los pedidos abiertos cuyo autor es la
// persona, de todos sus repos, con una consulta por lugar: una búsqueda en GitHub y una por cada organización de Azure de los
// repos declarados. Quién es sale de las herramientas de la máquina; lo que no se puede saber o leer se dice en `fallos`.
//
// LO DE AFUERA, si el repo `public` es de GitHub: un renglón por cada pedido o issue abierto de gente de afuera del equipo
// («pedido de afuera esperando: #N de <cuenta>, hace X h; su CI espera aprobación»), de scripts/lib/outside-contributions.js
// con la regla del freno de pedidos de afuera. Lo lee la lectura de fondo y lo deja en `outside-contributions.json`; el
// arranque muestra esa foto (con su edad, si pasó de 10 minutos) y, si está vieja, lanza otra. Sin foto de menos de
// 24 h, o con una lectura que no se pudo hacer, «no medido».
//
// LAS ALERTAS DE SEGURIDAD ABIERTAS EN MAIN: el chequeo de antes de encolar mira las referencias del pedido, y una alerta
// que el análisis abre recién en main después de que el pedido entró (una línea que se movió) no la ve. La lectura de fondo
// pide a la capa las abiertas de la rama principal de cada repo (`security-alerts.list`) y deja la foto en
// `main-security-alerts.json`; el arranque y cada turno de la coordinadora dicen, por repo, cuántas hay y la más vieja. Un
// repo sin análisis o una plataforma sin la operación se callan; una lectura que falló es «no medido», y sin foto de las
// últimas 24 h también.
//
// LOS HALLAZGOS DE CALIDAD ABIERTOS EN MAIN, en la misma foto (`quality-findings.list`): la plataforma puede darlos sólo de
// la rama principal, y el chequeo de antes de encolar sólo ve los que el análisis del pedido anota en sus renglones. Con
// main en cero, cualquiera es nuevo: el renglón nombra el más nuevo, que apunta al último pedido que entró. Con alguno
// abierto, o sin poder leerlos, el re-encolado de fondo no encola y dice por qué (T-1002).
//
// LA CONSTANCIA DEL DUEÑO (T-1596, T-1688): un pedido que cambia controles puede estar en verde y limpio sin la firma, porque
// la CI no siempre la exige (una pausa con fecha). Antes de re-encolar, la lectura de fondo le pregunta al guion de la CI por
// la punta de cada pedido que ya pasa todo lo demás (`medirConstancia` de scripts/lib/ready-to-queue.js) y deja la respuesta
// en `control-approvals.json`. Si falta, o si no se pudo saber, no se re-encola y se dice; y ni el arranque ni el turno de la
// coordinadora piden encolarlo. La de una punta anterior no cuenta. En Azure no se mide: ahí el aviso no dice «listo».
//
// EL CUIDADOR DE PEDIDOS (scripts/tools/pr-keeper.js): con uno vivo en la máquina, la lectura de fondo la hace él en cada
// vuelta. El arranque y el turno de la coordinadora leen su foto de hoy sin salir a la red ni lanzar otra lectura, y el
// arranque dice de hace cuánto es si pasó de 10 minutos. Sin cuidador vivo, todo sigue como arriba.
//
// Nunca rompe el arranque: sale 0 siempre.
// CASA DE PRUEBA: con una HOME que no es la de la cuenta (la arman las pruebas y los laboratorios), lee y avisa igual,
// pero no re-encola nada.
//
// Variables: TYCON_STUCK_PR_HOURS (1), TYCON_GREEN_IDLE_MIN (10). Off: TYCON_STUCK_PR_NOTICE=0.
if (require.main === module) try { require('../lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
// el arranque no espera este aviso: dice lo que dejó la mirada anterior y lanza la de ahora de fondo (scripts/lib/deferred-notice.js)
if (require.main === module) try { if (require('../lib/deferred-notice.js').deferred({ name: 'stuck-pr-notice', script: __filename, perFolder: true, repeat: true })) return; } catch { /* sin la pieza, en línea */ }
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const TOPE_MS = 5000;
const FOTO_MS = 10 * 60000;
const MAX_LINEAS = 5;
// el tope de medir el perfil del equipo de un pedido antes de re-encolarlo: pasado, «no medido» (se encola como antes)
const PERFIL_TOPE_MS = 30000;
const HORA_MS = 3600000;
const stateDirOf = (() => { const lib = path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js'); return require('fs').existsSync(lib) ? require(lib).stateDir : (h) => path.join(h || require('os').homedir(), '.claude', '.tycon-pipeline'); })();
const readVar = (n) => process.env[n];

// Lo que llega de la plataforma va al contexto de un agente: en una línea, sin invisibles ni `<>` que armen o cierren un bloque.
const limpio = (t, n) => String(t || '').replace(/#{2,}/g, '#').replace(/\s+/g, ' ').replace(/[\p{Cc}\p{Cf}<>]/gu, '').trim().slice(0, n);

function cwdDelEvento() {
  try {
    const e = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
    if (e && typeof e.cwd === 'string' && e.cwd) return e.cwd;
  } catch { /* sin entrada: la carpeta del proceso */ }
  return process.cwd();
}

/** Los repos del arnés de team-repos.json: `{ repos }`, o `{ problema }` si el archivo está pero no se lee. */
function reposDelArnes(tree) {
  const archivo = path.join(tree, 'team-repos.json');
  if (!fs.existsSync(archivo)) return { repos: [] };
  const TR = require(path.join(ROOT, 'scripts', 'lib', 'team-repos.js'));
  const r = TR.load(archivo);
  if (!r.ok) { const p = r.problems[0] || {}; return { problema: `team-repos.json: ${p.path ? `${p.path}: ` : ''}${p.message || 'no se lee'}` }; }
  const d = r.data;
  const publico = d.public && d.public.platform === 'github' ? `${d.public.org}/${d.public.repo}` : null;
  const vistos = new Set();
  const repos = [];
  for (const x of [d.public, d.profile, d.operations, d.maintainers, ...(Array.isArray(d.harness_copies) ? d.harness_copies : [])]) {
    const k = TR.identityKey(x);
    if (!k || vistos.has(k)) continue;
    vistos.add(k);
    repos.push(x);
  }
  return { repos, publico };
}

/** «a», «a y b», «a, b y c». */
const asList = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}`);
const claveDe = (repo) => [repo.org, repo.project, repo.repo].filter((v) => v != null && v !== '').join('/');

function leerJson(archivo) { try { return JSON.parse(fs.readFileSync(archivo, 'utf8')); } catch { return null; } }
function escribirJson(archivo, valor) {
  fs.mkdirSync(path.dirname(archivo), { recursive: true });
  const tmp = `${archivo}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(valor));
  fs.renameSync(tmp, archivo);
}

// Una lectura que no llegó a hacerse porque se acabó el tope: la sigue la lectura de fondo
const esTope = (r) => Boolean(r && r.ok === false && r.reason === 'no_medido' && /^tope/.test(String(r.detail || '')));
// Una lectura incompleta: la lista cortada por el tope, o un pedido cuyo análisis de seguridad no llegó a leerse antes de
// la hora límite (`codeScanning.sinTiempo`). No es «no está listo»: lo dice la próxima lectura.
const lecturaIncompleta = (r) => esTope(r)
  || Boolean(r && r.ok && Array.isArray(r.value) && r.value.some((p) => p && p.codeScanning && p.codeScanning.sinTiempo === true));
const fotoDe = (dir) => path.join(dir, 'stuck-prs-photo.json');
const candadoDe = (dir) => path.join(dir, 'stuck-prs-refresh.lock');
const refrescoMs = () => { const v = Number(readVar('TYCON_STUCK_PR_REFRESH_MS')); return Number.isFinite(v) && v > 0 ? v : 90000; };

/**
 * Lee los repos con un tope (sin los controles de cada pedido, y con la cola donde la plataforma la tiene). `extra(repo)`
 * suma argumentos a la lectura de cada repo.
 */
async function leer(repos, tree, tope, extra = () => ({})) {
  const platform = require(path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js'));
  const deadlineMs = Date.now() + tope;
  const leidas = {};
  for (const repo of repos) {
    leidas[claveDe(repo)] = await platform.run('change-request.list', { deadlineMs, checks: false, queue: true, ...extra(repo) }, { env: process.env, repo, tree });
  }
  return leidas;
}

// POR QUÉ LA CI COMBINADA SALIÓ EN ROJO: lo lee la lectura de fondo, nunca el arranque. La plataforma lo busca en el
// registro de la corrida de la cola (`queueDropDetail`), y queda guardado por caída (`<repo>#<número>@<fecha>`) para no
// volver a leerlo; una caída de más de 14 días se olvida, salvo que la lectura la siga trayendo (si no, se leería una vez
// sí y otra no).
const motivosDe = (dir) => path.join(dir, 'queue-drop-reasons.json');
const MOTIVO_DIAS = 14;
function leerMotivos(dir) {
  const m = leerJson(motivosDe(dir));
  return m && typeof m === 'object' && !Array.isArray(m) ? m : {};
}
/** Guarda el motivo de cada caída que trajo la lectura y olvida los viejos que la lectura ya no trae. */
function guardarMotivos(dir, repos, leidas, motivos, ahora) {
  const nuevos = {};
  const siguen = new Set();
  for (const repo of repos) {
    const r = leidas[claveDe(repo)];
    if (!r || !r.ok || !Array.isArray(r.value)) continue;
    for (const p of r.value) {
      const d = p.lastQueueDrop;
      if (!d) continue;
      const clave = `${claveDe(repo)}#${p.number}@${d.at}`;
      siguen.add(clave);
      if (d.detail && typeof d.detail.text === 'string') nuevos[clave] = { kind: d.detail.kind, text: d.detail.text };
    }
  }
  for (const [k, v] of Object.entries(motivos)) {
    const at = Date.parse(String(k).split('@').pop());
    if (!(k in nuevos) && (siguen.has(k) || (Number.isFinite(at) && ahora - at < MOTIVO_DIAS * 24 * HORA_MS))) nuevos[k] = v;
  }
  escribirJson(motivosDe(dir), nuevos);
}

/**
 * Las lecturas de cada repo (`{clave: respuesta de la capa}`): de la foto si está vigente y es de estos repos. Si no,
 * lee con el tope; una lectura incompleta no se guarda como foto (la guarda la lectura de fondo) y devuelve la foto
 * anterior, si la hay, para lo que no llegó: `{ leidas, incompleta, anterior }`.
 */
async function lecturas(repos, tree, dir, ahora, leerAhora = (rs) => leer(rs, tree, TOPE_MS), { cuidador = false } = {}) {
  const claves = repos.map(claveDe);
  const foto = leerJson(fotoDe(dir));
  const deEstos = Boolean(foto && foto.lecturas && JSON.stringify(foto.repos) === JSON.stringify(claves));
  if (deEstos) {
    const edad = ahora - Date.parse(foto.at);
    if (edad >= 0 && edad < FOTO_MS) return { leidas: foto.lecturas, incompleta: false, anterior: null };
    // con el cuidador vivo, su foto de hoy sin salir a la red: la próxima vuelta la renueva
    if (cuidador && edad >= 0 && edad < 24 * HORA_MS) return { leidas: foto.lecturas, incompleta: false, anterior: null, deHace: edad };
  }
  const leidas = await leerAhora(repos);
  const incompleta = Object.values(leidas).some(lecturaIncompleta);
  if (!incompleta) {
    try { escribirJson(fotoDe(dir), { at: new Date(ahora).toISOString(), repos: claves, lecturas: leidas }); } catch { /* sin foto, la próxima lee otra vez */ }
  }
  return { leidas, incompleta, anterior: deEstos ? foto : null };
}

/**
 * Lo que no llegó a leerse entero, de la foto anterior de menos de 24 h que tenga ese repo leído: cambia `leidas` y
 * devuelve `{ leidas, fotoVieja, lecturaDeHace }` (la hora de esa foto y, por repo, su edad).
 */
function conLaFotoAnterior(repos, leidas, anterior, ahora) {
  let fotoVieja = null;
  const lecturaDeHace = {};
  for (const repo of repos) {
    const k = claveDe(repo);
    const vieja = anterior && anterior.lecturas[k];
    if (lecturaIncompleta(leidas[k]) && vieja && vieja.ok && ahora - Date.parse(anterior.at) < 24 * HORA_MS) {
      leidas[k] = vieja;
      fotoVieja = anterior.at;
      lecturaDeHace[k] = ahora - Date.parse(anterior.at);
    }
  }
  return { leidas, fotoVieja, lecturaDeHace };
}

// EL CUIDADOR DE PEDIDOS (scripts/tools/pr-keeper.js): con uno vivo en la máquina, él hace esta misma lectura cada
// vuelta y deja la foto; ni el arranque ni la coordinadora salen a la red ni lanzan la suya.
function cuidadorVivo(home) {
  try { return require(path.join(ROOT, 'scripts', 'tools', 'pr-keeper.js')).alive({ home: home || os.homedir() }); } catch { return null; }
}

/** Lanza la lectura de fondo, salvo que ya haya una corriendo o la haga el cuidador. Devuelve si quedó una corriendo. */
function lanzarRefresco(tree, dir, home) {
  if (cuidadorVivo(home)) return true;
  const candado = leerJson(candadoDe(dir));
  if (candado && Date.now() - Date.parse(candado.at) < refrescoMs() + 30000) return true;
  try {
    escribirJson(candadoDe(dir), { at: new Date().toISOString() });
    const { spawn } = require('child_process');
    // con la casa de quien lo pide: la lectura de fondo deja la foto en su carpeta del estado
    const env = home ? { ...process.env, HOME: home, USERPROFILE: home } : process.env;
    spawn(process.execPath, [__filename, '--refresh', tree], { detached: true, stdio: 'ignore', env, windowsHide: true }).unref();
    return true;
  } catch { return false; }
}

const propiosDe = (dir) => path.join(dir, 'own-prs.json');
const afueraDe = (dir) => path.join(dir, 'outside-contributions.json');
const alertasDe = (dir) => path.join(dir, 'main-security-alerts.json');

/**
 * Las alertas abiertas y los hallazgos de calidad abiertos en la rama principal de cada repo, por la capa:
 * `{ at, lecturas: { <repo>: respuesta }, calidad: { <repo>: respuesta } }`.
 */
async function leerAlertas(repos, tree, ahora) {
  const platform = require(path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js'));
  const lecturas = {};
  const calidad = {};
  for (const repo of repos) {
    lecturas[claveDe(repo)] = await platform.run('security-alerts.list', {}, { env: process.env, repo, tree });
    calidad[claveDe(repo)] = await platform.run('quality-findings.list', {}, { env: process.env, repo, tree });
  }
  return { at: new Date(ahora).toISOString(), lecturas, calidad };
}

/**
 * Los renglones de las alertas abiertas en main, de la foto: uno por repo con alguna (cuántas y la más vieja) y uno por
 * repo que no se pudo leer. `vieja` si no hay foto de las últimas 24 h: entonces sólo «no medido».
 */
function lineasDeAlertas(repos, dir, ahora) {
  const foto = leerJson(alertasDe(dir));
  const edad = foto && foto.lecturas ? ahora - Date.parse(foto.at) : NaN;
  if (!(edad >= 0 && edad < 24 * HORA_MS)) {
    return { vieja: true, lineas: ['alertas de seguridad de main: no medido (todavía no hay una lectura de hoy; sale en el próximo arranque)'] };
  }
  const lineas = [];
  for (const repo of repos) {
    const x = foto.lecturas[claveDe(repo)];
    // sin análisis, sin la operación o sin plataforma (eso último ya lo dice el aviso de los pedidos): nada que decir
    if (!x || x.reason === 'no_soportado' || x.reason === 'sin_plataforma') continue;
    const nombre = limpio(repo.repo, 60);
    if (!x.ok) { lineas.push(`alertas de seguridad de main: no medido en ${nombre} (${motivoBreve(x)})`); continue; }
    const abiertas = (Array.isArray(x.value) ? x.value : []).slice().sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)) || a.number - b.number);
    if (!abiertas.length) continue;
    const [a] = abiertas;
    const n = abiertas.length;
    const desde = Date.parse(a.createdAt);
    const lugar = `${limpio(a.path, 160)}${Number.isInteger(a.line) ? `:${a.line}` : ''}`;
    lineas.push(`⚠️ main de ${nombre}: ${n} ${n > 1 ? 'alertas de seguridad abiertas' : 'alerta de seguridad abierta'} — #${Number(a.number)} ${limpio(a.rule, 80)} en ${lugar}`
      + `${Number.isFinite(desde) ? ` (hace ${haceDe(ahora - desde)})` : ''}${n > 1 ? ` y ${n - 1} más` : ''}. El chequeo de antes de encolar no ${n > 1 ? 'las' : 'la'} ve: se arregla con un pedido`);
  }
  // los hallazgos de calidad: una foto de antes de que se leyeran no los trae, y entonces no se dice nada
  for (const repo of foto.calidad ? repos : []) {
    const x = foto.calidad[claveDe(repo)];
    if (!x || x.reason === 'no_soportado' || x.reason === 'sin_plataforma') continue;
    const nombre = limpio(repo.repo, 60);
    if (!x.ok) { lineas.push(`hallazgos de calidad de main: no medido en ${nombre} (${motivoBreve(x)})`); continue; }
    if (!Array.isArray(x.value)) { lineas.push(`hallazgos de calidad de main: no medido en ${nombre} (la lectura no trajo una lista)`); continue; }
    // el más nuevo primero: es el que metió el último pedido que entró
    const abiertos = x.value.slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)) || b.number - a.number);
    if (!abiertos.length) continue;
    const [h] = abiertos;
    const n = abiertos.length;
    const desde = Date.parse(h.createdAt);
    const lugar = `${limpio(h.path, 160)}${Number.isInteger(h.line) ? `:${h.line}` : ''}`;
    // la lectura trae una página de 100: llena, puede haber más
    lineas.push(`⚠️ main de ${nombre}: ${n >= 100 ? '100 o más' : n} ${n > 1 ? 'hallazgos de calidad abiertos' : 'hallazgo de calidad abierto'} — el más nuevo, #${Number(h.number)} ${limpio(h.rule, 80)} en ${lugar}`
      + `${Number.isFinite(desde) ? ` (hace ${haceDe(ahora - desde)})` : ''}${n > 1 ? ` y ${n - 1} más` : ''}. El chequeo de antes de encolar no ${n > 1 ? 'los' : 'lo'} vio: se arregla con un pedido`);
  }
  const reglas = lineaDeReglas(dir, ahora);
  if (reglas) lineas.push(reglas);
  return { vieja: false, lineas };
}

// LAS REGLAS DE LA RAMA (historia 10.9): una vez por día la lectura de fondo compara la regla de la rama principal del
// repo del arnés con lo declarado (scripts/ci/check-branch-rules.js) y deja la foto en `branch-rules-check.json`. El
// arranque dice el rojo o el «no medido»; con todo lo declarado calla. Una foto de más de dos días es «no medido»: la
// comparación dejó de correr. Sin foto todavía, calla: la primera lectura de fondo la deja.
const reglasDe = (dir) => path.join(dir, 'branch-rules-check.json');
const REGLAS_CADA_MS = 24 * HORA_MS;

/** El renglón de las reglas de la rama, de la foto, o null. */
function lineaDeReglas(dir, ahora) {
  const foto = leerJson(reglasDe(dir));
  if (!foto || !foto.r) return null;
  const edad = ahora - Date.parse(foto.at);
  if (!(edad >= 0)) return 'reglas de la rama: no medido (la última comparación no dice cuándo fue)';
  if (edad > 2 * REGLAS_CADA_MS) return `reglas de la rama: no medido (la última comparación es de hace ${haceDe(edad)})`;
  try { return require(path.join(ROOT, 'scripts', 'ci', 'check-branch-rules.js')).linea(foto.r); } catch (e) { return `reglas de la rama: no medido (${limpio(e.message, 120)})`; }
}

/** Compara las reglas de la rama si la foto tiene más de un día, y la guarda. `run` y `ahora` se pasan en las pruebas. */
async function compararReglas(dir, publico, tree, { ahora = Date.now(), run } = {}) {
  const foto = leerJson(reglasDe(dir));
  const edad = foto ? ahora - Date.parse(foto.at) : NaN;
  if (edad >= 0 && edad < REGLAS_CADA_MS) return foto;
  const correr = run || ((op, args, repo) => require(path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js')).run(op, args, { env: process.env, repo, tree }));
  let r;
  try { r = await require(path.join(ROOT, 'scripts', 'ci', 'check-branch-rules.js')).comparar({ publico, run: correr }); } catch (e) { r = { resultado: 'no-medido', faltan: [], motivo: limpio(e.message, 160) }; }
  const nueva = { at: new Date(ahora).toISOString(), r };
  escribirJson(reglasDe(dir), nueva);
  return nueva;
}

/** La foto de lo de afuera del repo público: `{ at, repo, medicion }`. */
function leerAfuera(publico, tree, ahora) {
  const OC = require(path.join(ROOT, 'scripts', 'lib', 'outside-contributions.js'));
  let medicion;
  try { medicion = OC.measure({ repo: publico, arnes: tree, cwd: tree, now: ahora }); } catch (e) { medicion = { ok: false, reason: `se cayó (${(e && e.message) || e})` }; }
  return { at: new Date(ahora).toISOString(), repo: publico, medicion };
}

/** Los renglones del arranque, de la foto; `vieja` si hace falta otra lectura. */
function lineasDeAfuera(publico, dir, ahora) {
  const OC = require(path.join(ROOT, 'scripts', 'lib', 'outside-contributions.js'));
  const foto = leerJson(afueraDe(dir));
  const edad = foto && foto.repo === publico ? ahora - Date.parse(foto.at) : NaN;
  if (!(edad >= 0 && edad < 24 * HORA_MS) || !foto.medicion) {
    return { vieja: true, lineas: ['pedidos e issues de afuera: no medido (todavía no hay una lectura de hoy; sale en el próximo arranque)'] };
  }
  const lineas = OC.lines(foto.medicion).map((l) => limpio(l, 300));
  if (lineas.length && edad >= FOTO_MS && foto.medicion.ok) lineas.push(`   (lectura de hace ${haceDe(edad)})`);
  return { vieja: edad >= FOTO_MS, lineas };
}
const PROPIOS_TOPE = 1000;
// los abiertos y, en la misma consulta, los que entraron desde las 0 de hoy (hora de la máquina), para «Terminados hoy» de /office
const queryPropios = (desde) => `query { viewer { login } search(query: "is:pr is:open author:@me archived:false", type: ISSUE, first: 100) { nodes { ... on PullRequest { number title isDraft headRefName isInMergeQueue mergeable autoMergeRequest { enabledAt } author { login } repository { nameWithOwner } } } } hoy: search(query: "is:pr is:merged author:@me merged:>=${desde}", type: ISSUE, first: 100) { nodes { ... on PullRequest { number title mergedAt repository { nameWithOwner } } } } }`;
const desdeHoy = (ahora) => { const d = new Date(ahora); d.setHours(0, 0, 0, 0); return d.toISOString().replace(/\.\d{3}Z$/, 'Z'); };

// En Windows `gh` es gh.exe y se lanza directo: por la consola, gh abre su propia ventana aunque la consola vaya oculta.
// `az` es az.cmd, que sólo corre por la consola: cada argumento entre comillas, y sólo con caracteres que la consola no
// interpreta adentro de ellas (una barra invertida al final escaparía la comilla de cierre). Lo mismo un doble que es un
// `.cmd` o un `.bat`; un doble `.js` corre con Node.
const seguroEnConsola = (args) => args.every((a) => /^[\p{L}\p{N}_ .:/=$@~\\-]+$/u.test(a) && !a.endsWith('\\'));
function llamadaDe(cmd, args, plataforma = process.platform) {
  if (/\.[cm]?js$/i.test(cmd)) return { file: process.execPath, args: [cmd, ...args], shell: false };
  if (plataforma !== 'win32' || !(cmd === 'az' || /\.(cmd|bat)$/i.test(cmd))) return { file: cmd, args, shell: false };
  if (!seguroEnConsola(args)) return { problem: `${path.basename(cmd)}: argumentos con caracteres no seguros para la consola` };
  return { file: cmd.includes(' ') ? `"${cmd}"` : cmd, args: args.map((a) => `"${a}"`), shell: true };
}

function salidaDe(cmd, args, { plataforma = process.platform, run = spawnSync } = {}) {
  const llamada = llamadaDe(cmd, args, plataforma);
  if (llamada.problem) return '';
  const r = run(llamada.file, llamada.args, { encoding: 'utf8', timeout: 30000, windowsHide: true, shell: llamada.shell, maxBuffer: 1 << 26 });
  return r.status === 0 ? String(r.stdout || '').trim() : '';
}
const jsonDe = (texto) => { try { return JSON.parse(texto); } catch { return null; } };

/**
 * Los pedidos de la persona, de todos sus repos: `{ at, lecturas: { <repo>: { ok, value } }, fallos, entraronHoy }`.
 * `entraronHoy` son los suyos que entraron desde las 0 de hoy: `{ desde, lecturas: { <repo>: [{ number, title, at }] },
 * fallos }`. En GitHub van en la misma consulta; en Azure, una consulta más por organización.
 */
function leerPropios({ repos = [], ahora = Date.now(), env = process.env, plataforma = process.platform, run = spawnSync } = {}) {
  const lecturas = {};
  const fallos = [];
  const anotar = (repo, p) => { (lecturas[repo] = lecturas[repo] || { ok: true, value: [] }).value.push(p); };
  const desde = desdeHoy(ahora);
  const entraronHoy = { desde, lecturas: {}, fallos: [] };
  const entro = (repo, p) => { (entraronHoy.lecturas[repo] = entraronHoy.lecturas[repo] || []).push(p); };
  if (repos.some((r) => r.platform === 'github')) {
    const d = jsonDe(salidaDe(env.TYCON_GH_CMD || 'gh', ['api', 'graphql', '-f', `query=${queryPropios(desde)}`], { plataforma, run }));
    if (!d || !d.data || !d.data.viewer) { fallos.push('GitHub'); entraronHoy.fallos.push('GitHub'); }
    else {
      for (const p of d.data.search.nodes) {
        if (p && p.repository) anotar(p.repository.nameWithOwner, { number: p.number, title: p.title, draft: p.isDraft === true, autoComplete: Boolean(p.autoMergeRequest), inQueue: p.isInMergeQueue === true, mergeState: p.mergeable === 'CONFLICTING' ? 'conflict' : '', sourceBranch: p.headRefName, author: p.author ? p.author.login : '' });
      }
      if (!d.data.hoy || !Array.isArray(d.data.hoy.nodes)) entraronHoy.fallos.push('GitHub');
      else for (const p of d.data.hoy.nodes) if (p && p.repository && p.mergedAt) entro(p.repository.nameWithOwner, { number: p.number, title: p.title, at: p.mergedAt });
    }
  }
  const organizaciones = [...new Set(repos.filter((r) => r.platform === 'azure').map((r) => r.org))];
  const az = env.TYCON_ADO_CMD || 'az';
  const yo = organizaciones.length ? salidaDe(az, ['account', 'show', '--query', 'user.name', '-o', 'tsv'], { plataforma, run }).toLowerCase() : '';
  // los pedidos de una organización con esos criterios: los abiertos, y los que se completaron desde las 0
  const pedidosDe = (org, criterios) => (yo ? jsonDe(salidaDe(az, ['devops', 'invoke', '--org', `https://dev.azure.com/${org}`, '--area', 'git', '--resource', 'pullRequests', '--query-parameters', ...criterios, `$top=${PROPIOS_TOPE}`, '--api-version', '7.1', '-o', 'json'], { plataforma, run })) : null);
  for (const org of organizaciones) {
    const c = pedidosDe(org, ['searchCriteria.status=completed', `searchCriteria.minTime=${desde}`, 'searchCriteria.queryTimeRangeType=closed']);
    if (!c || !Array.isArray(c.value)) entraronHoy.fallos.push(org);
    else {
      for (const p of c.value) {
        const r = p.repository;
        if (p.createdBy && String(p.createdBy.uniqueName || '').toLowerCase() === yo && r && r.project && p.closedDate) entro(`${org}/${r.project.name}/${r.name}`, { number: p.pullRequestId, title: p.title, at: p.closedDate });
      }
    }
    const d = pedidosDe(org, ['searchCriteria.status=active']);
    if (!d || !Array.isArray(d.value)) { fallos.push(org); continue; }
    if (d.value.length >= PROPIOS_TOPE) fallos.push(`${org} (puede faltar alguno: hay más de ${PROPIOS_TOPE} abiertos)`);
    for (const p of d.value) {
      const autor = p.createdBy && String(p.createdBy.uniqueName || '').toLowerCase();
      const r = p.repository;
      if (autor === yo && r && r.project) anotar(`${org}/${r.project.name}/${r.name}`, { number: p.pullRequestId, title: p.title, draft: p.isDraft === true, autoComplete: Boolean(p.autoCompleteSetBy), mergeState: p.mergeStatus === 'conflicts' ? 'conflict' : '', sourceBranch: String(p.sourceRefName || '').replace(/^refs\/heads\//, ''), author: autor });
    }
  }
  return { at: new Date(ahora).toISOString(), lecturas, fallos, entraronHoy };
}

/** La lectura de fondo: sin el apuro del arranque, deja la foto entera para el próximo. */
async function refrescar(tree, home = os.homedir()) {
  const dir = stateDirOf(home);
  try {
    const declarados = reposDelArnes(tree);
    if (declarados.problema || !declarados.repos.length) return;
    const ahora = Date.now();
    const motivos = leerMotivos(dir);
    const conocidos = (repo) => {
      const pre = `${claveDe(repo)}#`;
      return { queueDropDetail: { known: Object.keys(motivos).filter((k) => k.startsWith(pre)).map((k) => k.slice(pre.length)) } };
    };
    const leidas = await leer(declarados.repos, tree, refrescoMs(), conocidos);
    escribirJson(fotoDe(dir), { at: new Date(ahora).toISOString(), repos: declarados.repos.map(claveDe), lecturas: leidas });
    try { guardarMotivos(dir, declarados.repos, leidas, motivos, ahora); } catch { /* sin guardar, la próxima lectura los busca otra vez */ }
    escribirJson(propiosDe(dir), leerPropios({ repos: declarados.repos, ahora }));
    if (declarados.publico) escribirJson(afueraDe(dir), leerAfuera(declarados.publico, tree, ahora));
    const alertas = await leerAlertas(declarados.repos, tree, ahora);
    escribirJson(alertasDe(dir), alertas);
    // las reglas de la rama del repo del arnés, una vez por día (historia 10.9); una falla no corta lo demás
    try { await compararReglas(dir, declarados.repos.find((r) => r && `${r.org}/${r.repo}` === declarados.publico) || null, tree, { ahora }); } catch (e) {
      // sin foto, el arranque callaría: se deja una que dice «no medido» con el motivo
      try { escribirJson(reglasDe(dir), { at: new Date(ahora).toISOString(), r: { resultado: 'no-medido', faltan: [], motivo: limpio(e && e.message, 160) } }); } catch { /* la carpeta del estado no se escribe: lo dicen los demás avisos */ }
    }
    // medir las constancias puede tardar otro minuto: el candado se renueva para que no arranque otra lectura en el medio
    try { escribirJson(candadoDe(dir), { at: new Date().toISOString() }); } catch { /* vence solo */ }
    medirConstancias(declarados.repos, leidas, dir);
    // la calidad de main recién leída: con un hallazgo abierto, o sin saberlo, no se re-encola (T-1002)
    reencolarLosListos(dir, declarados.repos, leidas, ahora, { home, calidad: alertas.calidad });
  } finally {
    try { fs.rmSync(candadoDe(dir), { force: true }); } catch { /* vence solo */ }
  }
}

/** «hace 5 min» o «hace 2 h». */
const haceDe = (ms) => (ms < HORA_MS ? `${Math.max(0, Math.floor(ms / 60000))} min` : `${Math.floor(ms / HORA_MS)} h`);
const CAUSAS = { ci: 'la CI combinada salió en rojo', conflict: 'choca con main', timeout: 'la cola venció esperando sus controles' };

const estadoDe = (p) => `${p.mergeState}${p.draft ? '+borrador' : ''}`;

// LISTO Y SIN ENTRAR, en GitHub: abierto, no borrador, limpio (sin choque ni controles obligatorios pendientes), sin
// auto-merge, fuera de la cola y sin caída registrada. Nadie lo va a mergear: queda abierto mientras todos creen que ya
// entró. Se avisa con el comando para encolarlo pasados TYCON_GREEN_IDLE_MIN minutos (10) con la misma punta. En Azure no:
// sin leer sus controles, «limpio» sólo dice que no choca. Los de un bot tampoco: los decide una persona.
const VERDE = 'verde-sin-auto';
const esBot = (a) => /\[bot\]$|^app\/|^(dependabot|renovate)\b/i.test(String(a || ''));
const verdeMin = () => { const v = Number(readVar('TYCON_GREEN_IDLE_MIN')); return Number.isFinite(v) && v > 0 ? v : 10; };
// En un repo con cola de merge, `gh pr merge --merge` no encola (contesta que la cola decide la estrategia): con el
// identificador del pedido, va también la mutación que sí lo encola.
const comandoDeLaCola = (id) => `gh api graphql -f query='${MUTACION_ENCOLAR}' -f id=${id}`;
const comandoParaEncolar = (repo, n, id) => `gh pr merge ${Number(n)} -R ${repo.org}/${repo.repo} --merge`
  + (ID_PEDIDO.test(String(id || '')) ? ` (con cola de merge: ${comandoDeLaCola(id)})` : '');
// Los repos cuyos pedidos se re-encolan con esos comandos: la retención de un pedido con prioridad, el re-encolado y su
// aviso miran sólo éstos.
const seReencola = (repo) => repo.platform === 'github';

// UN PEDIDO CON PRIORIDAD, en un repo que se re-encola (`seReencola`): el de una rama con la ficha de un modo con prioridad (`ofChange` de
// work-priority.js). Listo y fuera de la cola, se avisa ya, sin esperar TYCON_GREEN_IDLE_MIN, y retiene a los demás del
// mismo repo: no se re-encolan ni se pide encolarlos hasta que él entre. Nunca se salta al frente de la cola ni se saca a
// nadie de ella: entra detrás de lo que ya corre. La retención termina si deja de estar listo o lleva una hora listo sin
// entrar; desde cuándo está listo lo anota `priority-prs.json` (`<repo>#<n>`: `{ listoDesde }`).
const prioridadesDe = (dir) => path.join(dir, 'priority-prs.json');
const RETIENE_MS = HORA_MS;
const conPrioridadTexto = (pr) => `(prioridad, modo ${limpio(pr.nombre, 40)})`;

/**
 * Listo para entrar a la cola, con las condiciones de re-encolar: limpio, aprobado o sin revisión exigida, en verde y sin
 * que le falte la constancia del dueño (uno que no puede entrar no retiene a los demás).
 */
function listoParaEntrar(p) {
  if (!p || p.draft || p.inQueue === true || esBot(p.author) || p.mergeState !== 'clean') return false;
  if (p.reviewDecision != null && p.reviewDecision !== 'APPROVED') return false;
  if (p.ciState != null && p.ciState !== 'SUCCESS') return false;
  return !analisisNoVerde(p) && !RTQ().constanciaQueFalta(p);
}

/**
 * Los pedidos con prioridad de las lecturas: `{ prioridades, porRepo, lineas, problemas }`. `prioridades` (`<repo>#<n>`:
 * `{ nombre }`) son todos los de una rama con prioridad; `porRepo` (`<repo>`: `{ number, nombre }`), el que retiene a los
 * demás de su repo (listo, fuera de la cola, de menos de una hora listo; con dos, el de la ficha más vieja); `lineas`,
 * los que ya no retienen por llevar una hora listos. Sin fichas, todo vacío y no escribe nada. Lo que no se pudo leer va
 * en `problemas` y no cuenta como prioridad.
 */
function retencion({ dir, casa = os.homedir(), repos, leidas, ahora = Date.now(), escribir = true }) {
  const vacio = { prioridades: {}, porRepo: {}, lineas: [], problemas: [] };
  let wp;
  try { wp = require(path.join(__dirname, '..', 'lib', 'work-priority.js')); } catch (e) { return { ...vacio, problemas: [`no pude cargar la prioridad de los modos (${limpio(e.message, 120)})`] }; }
  const archivo = prioridadesDe(dir);
  const guardado = leerJson(archivo);
  const previo = guardado && typeof guardado === 'object' && !Array.isArray(guardado) ? guardado : {};
  if (!wp.anyPriority({ casa, now: ahora })) {
    if (escribir && Object.keys(previo).length) { try { escribirJson(archivo, {}); } catch { /* sin prioridad no retiene igual */ } }
    return vacio;
  }
  const out = { prioridades: {}, porRepo: {}, lineas: [], problemas: [] };
  const estado = {};
  for (const repo of repos) {
    if (!seReencola(repo)) continue;
    const base = claveDe(repo);
    const r = leidas[base];
    // una lectura fallida conserva desde cuándo está listo cada uno de ese repo: no es un cambio de estado
    if (!r || !r.ok || !Array.isArray(r.value)) { for (const k of Object.keys(previo)) if (k.startsWith(`${base}#`)) estado[k] = previo[k]; continue; }
    const origen = wp.originOf(repo);
    const candidatos = [];
    for (const p of porNumero(r.value)) {
      // uno que su título retiene no puede entrar: no retiene a los demás
      if (!p || p.draft || esBot(p.author) || RTQ().retenidoPorTitulo(p)) continue;
      const pr = wp.ofChange({ casa, origen, rama: p.sourceBranch, now: ahora });
      if (pr.problema && !out.problemas.includes(pr.problema)) out.problemas.push(pr.problema);
      if (!pr.prioridad) continue;
      const k = `${base}#${p.number}`;
      out.prioridades[k] = { nombre: pr.nombre };
      const antes = previo[k];
      // la plataforma todavía calcula si se puede mezclar: no es un cambio de estado, sigue con su hora (como verdesSinEntrar)
      const calculando = p.mergeStateComputing === true || p.mergeState === 'unknown';
      if (calculando && antes && Number.isFinite(Date.parse(antes.listoDesde)) && p.inQueue !== true) {
        estado[k] = antes;
        candidatos.push({ number: p.number, nombre: pr.nombre, desdeFicha: pr.desde, listoMs: ahora - Date.parse(antes.listoDesde), nodeId: ID_PEDIDO.test(String(p.nodeId || '')) ? String(p.nodeId) : null });
        continue;
      }
      if (!listoParaEntrar(p)) continue;
      const desde = antes && Number.isFinite(Date.parse(antes.listoDesde)) ? antes.listoDesde : new Date(ahora).toISOString();
      estado[k] = { listoDesde: desde };
      candidatos.push({ number: p.number, nombre: pr.nombre, desdeFicha: pr.desde, listoMs: ahora - Date.parse(desde), nodeId: ID_PEDIDO.test(String(p.nodeId || '')) ? String(p.nodeId) : null });
    }
    for (const c of candidatos.filter((x) => x.listoMs >= RETIENE_MS)) {
      out.lineas.push(`⚠️ el pedido ${c.number} con prioridad lleva una hora listo sin encolar: ya no retengo los demás de ${limpio(repo.repo, 60)}.`);
    }
    const [head, ...resto] = wp.order(candidatos.filter((x) => x.listoMs < RETIENE_MS), (x) => ({ prioridad: true, desde: x.desdeFicha }));
    // `siguientes`: los otros con prioridad del repo, en orden, por si el primero ya entró a la cola
    if (head) out.porRepo[base] = { number: head.number, nombre: head.nombre, nodeId: head.nodeId, siguientes: resto.map((x) => ({ number: x.number, nombre: x.nombre, nodeId: x.nodeId })) };
  }
  if (escribir) { try { escribirJson(archivo, estado); } catch (e) { out.problemas.push(`no pude guardar desde cuándo está listo cada pedido con prioridad (${e.code || e.message})`); } }
  return out;
}

/** El renglón de un pedido retenido: espera al de prioridad de su repo. */
const esperaAlDePrioridad = (ret) => `esperá: primero el pedido ${Number(ret.number)} ${conPrioridadTexto(ret)}; encolalo después`;

/**
 * Por qué el análisis de seguridad de un pedido no deja darlo por listo, o null. Lo trae el conector de la plataforma
 * (`codeScanning`: `{ estado, motivo }`); una plataforma que no lo trae, o un repo sin análisis (`no-aplica`), no cambia
 * nada. Cualquier otro estado que no sea `verde` —en rojo, corriendo, sin correr o sin poder leerse— no es listo. La decide
 * el veredicto único de «¿listo para encolar?» (scripts/lib/ready-to-queue.js).
 */
const analisisNoVerde = (p) => RTQ().analisisNoVerde(p);
// el veredicto único de «¿listo para encolar?»: lo usan el re-encolado y scripts/tools/ready-to-queue.js
function RTQ() { return require(path.join(__dirname, '..', 'lib', 'ready-to-queue.js')); }

/**
 * Los repos cuyo análisis de seguridad la regla de la rama no exige: la cola deja entrar un pedido con él en rojo o sin
 * correr. Una línea por repo, sólo si la plataforma lo dijo (`codeScanningRequired: false`) y hay un pedido con el
 * análisis que no está en verde: sin uno afectado, la línea saldría en cada turno sin decir nada nuevo.
 */
function reglaSinAnalisis(repos, leidas) {
  const lineas = [];
  for (const repo of repos) {
    if (repo.platform !== 'github') continue;
    const r = leidas[claveDe(repo)];
    if (!r || !r.ok || !Array.isArray(r.value)) continue;
    const afectados = r.value.filter((p) => p && p.codeScanningRequired === false && !p.draft && analisisNoVerde(p) && p.codeScanning.estado !== 'sin-mirar');
    const ramas = [...new Set(afectados.map((p) => limpio(p.baseBranch || 'la principal', 60)))];
    const numeros = afectados.map((p) => Number(p.number)).filter(Number.isFinite).sort((a, b) => a - b).join(', ');
    if (ramas.length) lineas.push(`⚠️ ${limpio(repo.repo, 60)}: la regla de ${ramas.join(', ')} no exige el análisis de seguridad, así que la cola deja entrar un pedido con él en rojo o sin correr (hoy: ${numeros}). Exigirlo cambia las reglas del repo: lo decide el dueño.`);
  }
  return lineas;
}

/**
 * Los pedidos listos que nadie encoló, de las lecturas de cada repo: `{ trabados, estado }`. `estado` trae el reloj de
 * cada uno (`<repo>#<n>`), leído de `previo`: con otra punta o recién visto, vuelve a cero. Una lectura fallida conserva
 * los relojes de ese repo, y «todavía no calculado» el de ese pedido: no son un cambio de estado.
 * `lecturaDeHace` (`{ <repo>: ms }`): los repos leídos de una foto de más de FOTO_MS. De ésos no se afirma que el pedido
 * sigue fuera de la cola: pudo entrar después de la foto, y en un repo con cola GitHub no trae el auto-merge.
 */
/**
 * `(repo, pedido) => true | false | null`: ¿la rama del pedido está en el clon de este repo en esta máquina
 * (`<raíz de los repos>/<repo>`; un puesto comparte las ramas con su clon)? null si no se sabe (sin el clon, sin git):
 * entonces se avisa igual.
 */
function ramaDeEstaMaquina({ reposRoot = null, run = spawnSync } = {}) {
  return (repo, p) => {
    const rama = p && typeof p.sourceBranch === 'string' ? p.sourceBranch : '';
    if (!reposRoot || !rama || !repo || !repo.repo || /^-|\.\.|[\s~^:?*[\\]/.test(rama)) return null;
    const clon = path.join(reposRoot, String(repo.repo));
    if (!fs.existsSync(path.join(clon, '.git'))) return null;
    const r = run('git', ['-C', clon, 'rev-parse', '--verify', '-q', `refs/heads/${rama}`], { windowsHide: true, stdio: 'ignore', timeout: 5000 });
    if (r.error || (r.status !== 0 && r.status !== 1)) return null;
    return r.status === 0;
  };
}
/** La raíz de los repos de esta máquina (scripts/lib/repos-root.js), o null si no se sabe. */
function raizDeLosRepos() {
  try { const r = require(path.join(ROOT, 'scripts', 'lib', 'repos-root.js')).resolveReposRoot(); return (r && r.root) || null; } catch { return null; }
}

// LA ESPERA A PROPÓSITO: un pedido listo que no se encola a propósito (espera a otro, o una firma) se marca con su motivo
// y un plazo de hasta un día, y el aviso de «listo sin encolar» calla hasta que vence: `--hold <org/repo> <número>
// --reason "<motivo>" --hours <h>`, y `--unhold <org/repo> <número>` la saca. Va en `ready-pr-holds.json`.
const esperasDe = (dir) => path.join(dir, 'ready-pr-holds.json');
const ESPERA_MAX_HORAS = 24;
/** Las esperas vigentes: `{ '<repo>#<n>': { motivo, hasta, at } }`. Un archivo que no se lee no calla ninguna. */
function leerEsperas(dir, ahora = Date.now()) {
  const g = leerJson(esperasDe(dir));
  if (!g || typeof g !== 'object' || Array.isArray(g)) return {};
  const out = {};
  // el tope de un día se mira también al leer: una espera escrita a mano con un plazo más largo no calla
  for (const [k, v] of Object.entries(g)) {
    if (!v || typeof v.motivo !== 'string' || !v.motivo.trim()) continue;
    const hasta = Date.parse(v.hasta);
    const desde = Date.parse(v.at);
    if (hasta > ahora && Number.isFinite(desde) && desde <= ahora && hasta - desde <= ESPERA_MAX_HORAS * HORA_MS) out[k] = v;
  }
  return out;
}
/** Anota (o con `horas: null`, saca) la espera a propósito de `clave`. `{ ok, motivo? }`. */
function esperarAProposito({ dir, clave, motivo, horas, ahora = Date.now(), sacar = false }) {
  if (!/^[^#\s]+#\d+$/.test(String(clave || ''))) return { ok: false, motivo: 'va con <org/repo> <número>' };
  const todas = leerEsperas(dir, ahora);
  if (sacar) delete todas[clave];
  else {
    if (!String(motivo || '').trim()) return { ok: false, motivo: 'la espera va con su motivo (--reason)' };
    const h = Number(horas);
    if (!(h > 0 && h <= ESPERA_MAX_HORAS)) return { ok: false, motivo: `el plazo va en horas, de más de 0 a ${ESPERA_MAX_HORAS} (--hours)` };
    todas[clave] = { motivo: limpio(motivo, 200), hasta: new Date(ahora + h * HORA_MS).toISOString(), at: new Date(ahora).toISOString(),
      por: process.env.CLAUDE_CODE_SESSION_ID || process.env.CODEX_SESSION_ID || null };
  }
  try { escribirJson(esperasDe(dir), todas); } catch (e) { return { ok: false, motivo: `no pude guardar la espera (${e.code || e.message})` }; }
  return { ok: true };
}

function verdesSinEntrar(repos, leidas, previo, ahora, minutos = verdeMin(), { lecturaDeHace = {}, prioridades = {}, retenidos = {}, esperas = {}, esPropio = null } = {}) {
  const trabados = [];
  const estado = {};
  for (const repo of repos) {
    if (repo.platform !== 'github' && repo.platform !== 'azure') continue;
    const azure = repo.platform === 'azure';
    const base = claveDe(repo);
    const r = leidas[base];
    if (!r || !r.ok || !Array.isArray(r.value)) {
      for (const k of Object.keys(previo)) if (k.startsWith(`${base}#`) && previo[k] && previo[k].estado === VERDE) estado[k] = previo[k];
      continue;
    }
    for (const p of r.value) {
      if (p.draft || p.autoComplete || p.inQueue === true || p.lastQueueDrop || esBot(p.author)) continue;
      const k = `${base}#${p.number}`;
      const antes = previo[k];
      const mismo = antes && antes.estado === VERDE && antes.punta === p.sourceCommit && Number.isFinite(Date.parse(antes.vistoDesde));
      if (p.mergeStateComputing === true || p.mergeState === 'unknown') { if (mismo) estado[k] = antes; continue; }
      if (p.mergeState !== 'clean') continue;
      const desde = mismo ? antes.vistoDesde : new Date(ahora).toISOString();
      estado[k] = { estado: VERDE, punta: p.sourceCommit, vistoDesde: desde };
      const ms = ahora - Date.parse(desde);
      // el de prioridad no espera los minutos
      const prio = azure ? null : prioridades[k] || null;
      if (ms < minutos * 60000 && !prio) continue;
      // el de otra máquina lo avisa su máquina, y uno que espera a propósito calla hasta que vence su espera (el reloj sigue)
      // el de prioridad avisa igual: retiene a los demás de su repo, y esperarlo a propósito los dejaría trabados. Una rama
      // que ya no está en el clon (borrada después de empujar) da «de otra máquina»: el límite de esta señal
      const espera = esperas[k];
      if (!prio && ((espera && Date.parse(espera.hasta) > ahora) || (typeof esPropio === 'function' && esPropio(repo, p) === false))) continue;
      // con sus controles requeridos en verde pero el análisis de seguridad no: no está listo, y no se pide encolarlo
      const sinAnalisis = azure ? null : analisisNoVerde(p);
      // el que su título retiene («No encolar») no se propone encolar (el reloj sigue: al soltarlo se avisa ya). Su
      // análisis en rojo se dice igual
      const titulo = RTQ().retenidoPorTitulo(p);
      if (titulo && titulo.codigo === 'no-encolar' && !sinAnalisis) continue;
      const creado = Date.parse(p.createdAt);
      const vieja = lecturaDeHace[base];
      // en Azure la lista no trae sus controles: «limpio» sólo dice que no choca, así que no se afirma que está listo.
      // Sin auto-completar nadie lo completa; con él puesto, entra solo cuando sus controles pasen
      // el comando para ponérselo lo da el conector (`autoCompleteCommand`)
      if (azure) {
        trabados.push({ ms, creado: Number.isFinite(creado) ? creado : Infinity, number: p.number,
          linea: `⚠️ pedido ${p.number} (${limpio(repo.repo, 60)}) sin choque y sin auto-completar hace ${haceDe(ms)}${Number.isFinite(vieja) && vieja >= FOTO_MS ? ` según la lectura de hace ${haceDe(vieja)}` : ''}: ${titulo ? titulo.texto : `nadie lo va a completar — ponele auto-completar${p.autoCompleteCommand ? ` con ${limpio(p.autoCompleteCommand, 200)}` : ''}`} · ${limpio(p.sourceBranch, 120)}` });
        continue;
      }
      if (sinAnalisis) {
        trabados.push({ ms, creado: Number.isFinite(creado) ? creado : Infinity, number: p.number,
          linea: `⚠️ pedido ${p.number} (${limpio(repo.repo, 60)}) con los controles requeridos en verde hace ${haceDe(ms)}, pero no está listo: ${sinAnalisis}. No lo encoles hasta que su análisis de seguridad esté en verde y sin alertas · ${limpio(p.sourceBranch, 120)}` });
        continue;
      }
      // en verde pero sin la constancia del dueño, o sin saberlo: la CI no siempre la exige, y no se pide encolarlo
      const sinFirma = RTQ().porQueNoEncolar(p);
      if (sinFirma) {
        trabados.push({ ms, creado: Number.isFinite(creado) ? creado : Infinity, number: p.number,
          linea: `⚠️ pedido ${p.number} (${limpio(repo.repo, 60)}) en verde hace ${haceDe(ms)}, pero no lo encoles: ${sinFirma} · ${limpio(p.sourceBranch, 120)}` });
        continue;
      }
      const deLaFoto = Number.isFinite(vieja) && vieja >= FOTO_MS;
      // con prioridad, su modo; retenido por el de prioridad de su repo, espera en lugar del comando
      const quien = `pedido ${p.number} (${limpio(repo.repo, 60)})${prio ? ` ${conPrioridadTexto(prio)}` : ''}`;
      const ret = retenidos[base] && retenidos[base].number !== p.number ? retenidos[base] : null;
      trabados.push({ ms, creado: Number.isFinite(creado) ? creado : Infinity, number: p.number, prioridad: Boolean(prio),
        ...(!deLaFoto && ID_PEDIDO.test(String(p.nodeId || '')) ? { nodeId: String(p.nodeId) } : {}),
        linea: deLaFoto
          ? `⚠️ ${quien} listo hace ${haceDe(ms)} según la lectura de hace ${haceDe(vieja)}: no sé si ya entró a la cola; la lectura nueva corre de fondo. Si sigue afuera, ${ret ? esperaAlDePrioridad(ret) : `se encola con ${comandoParaEncolar(repo, p.number, p.nodeId)}`} · ${limpio(p.sourceBranch, 120)}`
          : `⚠️ ${quien} listo y sin auto-merge hace ${haceDe(ms)}, fuera de la cola: ${ret ? esperaAlDePrioridad(ret) : `nadie lo va a mergear — encolalo con ${comandoParaEncolar(repo, p.number, p.nodeId)}`} · ${limpio(p.sourceBranch, 120)}` });
    }
  }
  return { trabados, estado };
}

// FUERA DE LA COLA DESPUÉS DE UN EMPUJE, en GitHub: un pedido que ya había pedido entrar (se cayó de la cola, o tenía el
// auto-merge puesto) y al que después se le empujó una punta nueva no vuelve solo a la cola. La lectura de fondo lo
// re-encola UNA vez por punta, y sólo si está aprobado (o no exige revisión), limpio (CLEAN) y con todas sus comprobaciones
// en verde; si no, sólo avisa por qué no. Cada intento queda en `requeued-prs.json` (`<repo>#<n>`: punta, cuándo, si salió
// y lo que dijo GitHub). Los de un bot, los borradores y los que ya están en la cola no cuentan.
// SÓLO LOS DEL EQUIPO (T-529). Re-encolar no pasa por ningún click: un pedido de afuera del equipo (su autor no está en
// `pull_requests.team_authors`, o sin lista no es la cuenta del CLI; la regla de scripts/lib/external-pr.js) o desde una
// copia ajena del repo (un fork) no se re-encola nunca. Lo encola la persona con la firma del pedido de afuera, y un empuje
// nuevo suyo no entra solo. Sin saber quién es del equipo, no se re-encola nada. Y la mutación lleva `expectedHeadOid` con
// la punta que se revisó: un empuje que llega entre la lectura y la llamada no entra a la cola.
// el identificador opaco de GitHub (base64: también `+` y `/`); nunca empieza con `-`, así que no se lee como opción
const ID_PEDIDO = /^[A-Za-z0-9_=+/][A-Za-z0-9_=+/-]*$/;
// la punta de un pedido: un commit entero (sha-1 o sha-256)
const OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const reencoladosDe = (dir) => path.join(dir, 'requeued-prs.json');
// la que se le da a una persona para encolar a mano, y la del re-encolado de fondo, que fija la punta revisada
const MUTACION_ENCOLAR = 'mutation($id:ID!){enqueuePullRequest(input:{pullRequestId:$id}){mergeQueueEntry{state}}}';
const CONSULTA_TITULO = 'query($id:ID!){node(id:$id){... on PullRequest{title}}}';
const MUTACION_REENCOLAR = 'mutation($id:ID!,$oid:GitObjectID!){enqueuePullRequest(input:{pullRequestId:$id,expectedHeadOid:$oid}){mergeQueueEntry{state}}}';

// Las caídas que pueden volver a la cola con la misma punta: el choque (la destino pudo cambiar) y la cola vencida (sus
// controles no llegaron a terminar). Por pruebas en rojo, o por un motivo que no se conoce, la misma punta vuelve a caer.
const CAIDAS_QUE_VUELVEN = new Set(['conflict', 'timeout']);

/**
 * Qué hacer con un pedido que se cayó de la cola, o null si no se cayó: `{ vuelve: true, como }` si se puede re-encolar
 * (`como` dice por qué quedó afuera), `{ vuelve: false, porQueNo }` si no. Decide la punta con que cayó
 * (`lastQueueDrop.commit`): otra punta vuelve, caiga por lo que caiga; la misma, o una que no se sabe, sólo si cayó por
 * choque o porque la cola venció. Sin la punta de la caída no se adivina por las fechas del commit o del empuje.
 */
function decisionDeCaida(p) {
  const d = p.lastQueueDrop;
  if (!d) return null;
  if (d.commit && p.sourceCommit && p.sourceCommit !== d.commit) return { vuelve: true, como: 'después del empuje' };
  if (CAIDAS_QUE_VUELVEN.has(d.cause)) return { vuelve: true, como: `porque ${CAUSAS[d.cause]}` };
  if (d.commit) return { vuelve: false, porQueNo: 'tiene la misma punta con la que cayó; con una punta nueva, sí' };
  return { vuelve: false, porQueNo: 'GitHub no dice con qué punta cayó, y no lo adivino por fechas; si ya tiene el arreglo, encolalo a mano', aMano: true };
}

/**
 * Cuándo había pedido entrar antes de la punta de ahora, o null. Con una caída de la cola decide `decisionDeCaida`; sin
 * ella, el auto-merge puesto antes de la punta, que cuenta desde lo último entre la fecha del commit y la del último
 * empuje forzado (un commit viejo empujado después).
 */
function pidioEntrarAntes(p) {
  const caida = decisionDeCaida(p);
  if (caida) return caida.vuelve ? (p.lastQueueDrop.at || 'la caída') : null;
  if (!p.autoComplete) return null;
  const fechas = [Date.parse(p.headCommittedAt), Date.parse(p.headPushedAt)].filter(Number.isFinite);
  const t = Date.parse(p.autoMergeSince);
  return fechas.length && Number.isFinite(t) && t < Math.max(...fechas) ? p.autoMergeSince : null;
}

/**
 * Cómo quedó fuera de la cola uno que se puede re-encolar: por qué cayó, o el empuje (también el del auto-merge), con
 * hace cuánto llegó esa punta. Sin la hora, «después del empuje» se lee como algo de recién aunque haya sido hace días.
 */
const comoQuedoAfuera = (p, ahora) => {
  const c = decisionDeCaida(p);
  if (c && c.vuelve && c.como !== 'después del empuje') return c.como;
  const t = Math.max(...[Date.parse(p.headCommittedAt), Date.parse(p.headPushedAt)].filter(Number.isFinite));
  return Number.isFinite(t) && Number.isFinite(ahora) ? `después del empuje de hace ${haceDe(Math.max(0, ahora - t))}` : 'después del empuje';
};

/**
 * La línea de una caída de la cola que no vuelve sola: cuándo, por qué cayó (con lo que falló, si la lectura de fondo lo
 * encontró: `motivos`) y por qué no se re-encola.
 */
function lineaDeCaida(repo, p, ahora, motivos = {}) {
  const d = p.lastQueueDrop;
  const at = Date.parse(d.at);
  const ms = Number.isFinite(at) ? ahora - at : 0;
  const detalle = (d.detail && d.detail.text) || (motivos[`${claveDe(repo)}#${p.number}@${d.at}`] || {}).text;
  const por = `${CAUSAS[d.cause] || `la plataforma dice «${limpio(d.reason, 40)}»`}${detalle ? ` (${limpio(detalle, 220)})` : ''}`;
  const caida = decisionDeCaida(p);
  // el que su título retiene, o cuyo título no se pudo leer, no vuelve con una punta nueva ni se propone encolarlo a mano
  const titulo = RTQ().retenidoPorTitulo(p);
  const porQueNo = caida && !caida.vuelve && repo.platform === 'github'
    ? `. No lo re-encolo: ${titulo ? titulo.texto : caida.porQueNo}${titulo || !caida.aMano ? '' : RTQ().porQueNoEncolar(p) ? `, pero todavía no: ${RTQ().porQueNoEncolar(p)}` : ` con ${comandoParaEncolar(repo, p.number, p.nodeId)}`}` : '';
  return { ms, linea: `⚠️ pedido ${p.number} (${limpio(repo.repo, 60)}) se cayó de la cola hace ${haceDe(ms)}: ${por}${porQueNo} · ${limpio(p.sourceBranch, 120)}` };
}

// LA CONSTANCIA DEL DUEÑO de cada pedido, medida por la lectura de fondo: `control-approvals.json`, `<repo>#<n>` → lo que
// contestó `medirConstancia`, con la punta y la base que midió, y cuándo (`at`).
const constanciasDe = (dir) => path.join(dir, 'control-approvals.json');
// el tope de medirlas todas en una vuelta: lo que no llegó queda como «no se pudo» y se mide en la próxima
const CONSTANCIAS_MS = 60000;

/** Le pone a cada pedido de las lecturas lo medido (`constancia`). El veredicto mira si es de la punta de ahora. */
function conConstancias(repos, leidas, dir) {
  const guardado = leerJson(constanciasDe(dir));
  const medidas = guardado && typeof guardado === 'object' && !Array.isArray(guardado) ? guardado : {};
  for (const repo of repos) {
    const r = leidas[claveDe(repo)];
    if (!r || !r.ok || !Array.isArray(r.value)) continue;
    for (const p of r.value) if (p && medidas[`${claveDe(repo)}#${p.number}`]) p.constancia = medidas[`${claveDe(repo)}#${p.number}`];
  }
  return leidas;
}

// al pedido no le falta otra cosa para entrar: es el único en que la constancia decide algo
const soloLaConstancia = (p) => Boolean(p) && !esBot(p.author) && !RTQ().veredicto(p).motivos.some((m) => m.codigo !== 'constancia');

/** Si hay un pedido listo que todavía no se midió en la punta que tiene ahora. */
function faltaMedir(repos, leidas) {
  return repos.some((repo) => {
    const r = leidas[claveDe(repo)];
    return seReencola(repo) && Boolean(r && r.ok && Array.isArray(r.value))
      && r.value.some((p) => soloLaConstancia(p) && !(p.constancia && p.constancia.punta === p.sourceCommit));
  });
}

/**
 * Mide la constancia de los pedidos a los que no les falta otra cosa para entrar, la guarda y se la pone a cada uno. Con la
 * misma punta y la misma base vale lo medido; si no, mide de nuevo. Van primero los que nunca se midieron y después los de
 * la medición más vieja: con muchos listos, el tope de una vuelta no deja siempre afuera a los mismos. `medir` se pasa en
 * las pruebas.
 */
function medirConstancias(repos, leidas, dir, { medir = RTQ().medirConstancia, reposRoot = raizDeLosRepos(), tope = CONSTANCIAS_MS } = {}) {
  const hasta = Date.now() + tope;
  const guardado = leerJson(constanciasDe(dir));
  const antes = guardado && typeof guardado === 'object' && !Array.isArray(guardado) ? guardado : {};
  const medidas = {};
  const faltan = [];
  for (const repo of repos) {
    if (!seReencola(repo)) continue;
    const r = leidas[claveDe(repo)];
    if (!r || !r.ok || !Array.isArray(r.value)) continue;
    for (const p of porNumero(r.value)) {
      if (!p) continue;
      delete p.constancia;
      const clave = `${claveDe(repo)}#${p.number}`;
      if (soloLaConstancia(p)) faltan.push({ repo, p, clave, previa: antes[clave] || null });
    }
  }
  const cuando = ({ previa }) => (previa && Date.parse(previa.at)) || 0;
  for (const { repo, p, clave, previa } of faltan.sort((a, b) => cuando(a) - cuando(b))) {
    let c;
    const sinTiempo = Date.now() >= hasta;
    try { c = medir(repo, p, { reposRoot, previa, topeMs: Math.max(0, hasta - Date.now()) }); } catch (e) { c = { estado: 'no-se-pudo', punta: p.sourceCommit, motivo: limpio(e.message, 160) }; }
    // la que no llegó a empezar queda sin fecha y va primera en la próxima vuelta; la que se intentó, con la suya: una que
    // siempre tarda más que el tope no les saca el lugar a las demás
    c = { ...c, at: sinTiempo ? null : new Date().toISOString() };
    medidas[clave] = c;
    p.constancia = c;
  }
  try { escribirJson(constanciasDe(dir), medidas); } catch { /* sin guardarla, el aviso dice que no se midió: nunca «listo» */ }
  return leidas;
}

/** Los pedidos de una lectura por número: el orden de la respuesta de la plataforma no decide el del aviso. */
const porNumero = (lista) => [...lista].sort((a, b) => Number(a.number) - Number(b.number));

// lo que el re-encolado ya filtró antes de preguntar (borrador, en la cola) o dice en su propio renglón (el choque sale
// como «no está limpio»), y la calidad de main, que mira aparte después de los intentos
const YA_FILTRADO = new Set(['borrador', 'en-cola', 'choque']);

/**
 * Por qué no se re-encola uno que quedó fuera de la cola después del empuje, `{ codigo, texto }`, o null si se puede: el
 * primer motivo del veredicto único (scripts/lib/ready-to-queue.js), sin la calidad de main. Sólo aprobado o sin revisión
 * exigida, limpio, con la CI y el análisis en verde, sin «No encolar» en el título y con su identificador.
 */
const motivoParaNo = (p) => RTQ().veredicto(p).motivos.find((x) => !YA_FILTRADO.has(x.codigo)) || null;

/**
 * Por qué un pedido no es del equipo para re-encolarlo (T-529), o null si lo es. `equipo` es `{ cuentas }` o `{ error }`
 * (`cuentasDelEquipo` de external-pr.js); sin él no se sabe, y no se re-encola.
 */
function deAfuera(p, equipo) {
  if (p.fromFork === true) return 'viene de una copia ajena del repo (un fork): lo encola la persona con la firma del pedido de afuera';
  if (!equipo || !Array.isArray(equipo.cuentas)) return null;
  const EPR = require(path.join(__dirname, '..', 'lib', 'external-pr.js'));
  const cuentas = new Set(equipo.cuentas.map(EPR.cuentaComparable));
  return p.author && cuentas.has(EPR.cuentaComparable(p.author)) ? null
    : `es de ${limpio(p.author || 'una cuenta que la plataforma no dijo', 40)}, de afuera del equipo: lo encola la persona con la firma del pedido de afuera`;
}

// CON HALLAZGOS DE CALIDAD ABIERTOS EN MAIN NO SE RE-ENCOLA (T-1002). La regla: un hallazgo abierto en main se arregla
// con un pedido antes de encolar el siguiente; el chequeo de antes de encolar no lo ve, porque el análisis del pedido sólo
// anota los renglones que toca. El 12/12, con dos abiertos en main, la lectura de fondo re-encoló sola el #2688. Mira la
// lectura de `quality-findings.list` de la rama principal (la de la misma vuelta, o la foto de las alertas de main de las
// últimas 24 h). La lista que no se pudo leer es «no sé», nunca «cero»: sin saber, tampoco se re-encola. Sólo un repo con
// la calidad apagada (`no_soportado`) no tiene nada que mirar.

/** La lectura de calidad de main de la foto de las alertas, si es de las últimas 24 h; si no, undefined («no sé»). */
function calidadDeLaFoto(dir, ahora) {
  const foto = leerJson(alertasDe(dir));
  const edad = foto ? ahora - Date.parse(foto.at) : NaN;
  return edad >= 0 && edad < 24 * HORA_MS && foto.calidad && typeof foto.calidad === 'object' && !Array.isArray(foto.calidad) ? foto.calidad : undefined;
}

/** Por qué la calidad de main de un repo no deja re-encolar (abiertos, o no se sabe), o null si está en cero o apagada. */
function bloqueoDeCalidad(calidad, repo) {
  const nombre = limpio(repo.repo, 60);
  const noSe = (por) => `no sé si main de ${nombre} tiene hallazgos de calidad abiertos (${por}): sin saberlo no lo encolo`;
  if (!calidad || typeof calidad !== 'object') return noSe('no hay una lectura de hoy');
  const x = calidad[claveDe(repo)];
  if (!x) return noSe('la lectura no trajo este repo');
  // lo demás lo decide el veredicto único, con el mismo texto que da scripts/tools/ready-to-queue.js
  return RTQ().calidadDeMain(x, nombre);
}

/**
 * Los pedidos para re-encolar y los que quedaron afuera con su motivo: `{ encolar: [{ clave, repo, number, nodeId,
 * punta }], esperan: [{ clave, linea }] }`. Un pedido ya intentado con la misma punta no se vuelve a intentar, salvo que no
 * se haya encolado por no poder leer su título (`sinTitulo`). Sólo se encola con `equipo` leído (`{ cuentas }`): sin él, o
 * con `{ error }`, `encolar` sale vacío, y uno de afuera o de un fork sale en `esperan` sólo cuando se sabe. `calidad` es
 * la lectura de `quality-findings.list` de main por repo (`bloqueoDeCalidad`): sin ella, o con un hallazgo abierto,
 * `encolar` sale vacío y el pedido va a `esperan`. Uno que sólo su título retiene no sale en ninguna de las dos.
 */
function paraReencolar(repos, leidas, intentos = {}, ahora = Date.now(), { equipo, retenidos = {}, calidad } = {}) {
  const encolar = [];
  const esperan = [];
  const conEquipo = Boolean(equipo && Array.isArray(equipo.cuentas));
  for (const repo of repos) {
    if (!seReencola(repo)) continue;
    const r = leidas[claveDe(repo)];
    if (!r || !r.ok || !Array.isArray(r.value)) continue;
    for (const p of porNumero(r.value)) {
      if (p.draft || p.inQueue !== false || esBot(p.author) || !pidioEntrarAntes(p)) continue;
      const clave = `${claveDe(repo)}#${p.number}`;
      const propio = motivoParaNo(p);
      // sólo lo deja afuera su título: lo retienen a propósito, y no hay nada que decir en cada turno
      if (propio && propio.codigo === 'no-encolar') continue;
      const motivo = deAfuera(p, equipo) || (propio && propio.texto);
      if (motivo) {
        esperan.push({ clave, linea: `⚠️ pedido ${p.number} (${limpio(repo.repo, 60)}) quedó fuera de la cola ${comoQuedoAfuera(p, ahora)}: no lo re-encolo porque ${motivo} · ${limpio(p.sourceBranch, 120)}` });
        continue;
      }
      const antes = intentos[clave];
      if (antes && antes.punta === p.sourceCommit && !antes.sinTitulo) continue;
      // con hallazgos de calidad abiertos en main, o sin saberlo, espera al pedido que los arregla (T-1002)
      const sinCalidad = bloqueoDeCalidad(calidad, repo);
      if (sinCalidad) {
        esperan.push({ clave, linea: `⚠️ pedido ${p.number} (${limpio(repo.repo, 60)}) quedó fuera de la cola ${comoQuedoAfuera(p, ahora)}: no lo re-encolo porque ${sinCalidad} · ${limpio(p.sourceBranch, 120)}` });
        continue;
      }
      // el pedido con prioridad de su repo va primero: éste espera a que entre
      const ret = retenidos[claveDe(repo)];
      if (ret && ret.number !== p.number) {
        esperan.push({ clave, linea: `⚠️ pedido ${p.number} (${limpio(repo.repo, 60)}) quedó fuera de la cola ${comoQuedoAfuera(p, ahora)}: ${esperaAlDePrioridad(ret)} · ${limpio(p.sourceBranch, 120)}` });
        continue;
      }
      if (!conEquipo) continue;
      encolar.push({ clave, repo, number: p.number, nodeId: p.nodeId, punta: p.sourceCommit, fromFork: p.fromFork });
    }
  }
  return { encolar, esperan };
}

/**
 * Encola cada uno con la mutación de la cola, fijando la punta revisada (`expectedHeadOid`), y devuelve el intento de cada
 * uno (`{ <clave>: { punta, at, ok, detalle } }`). Una punta que no es un commit entero no se encola.
 *
 * El título se lee otra vez justo antes de encolar cada uno: desde la lista pasan minutos, y alguien pudo retenerlo con «No
 * encolar». Uno retenido no se encola ni deja intento: cuando lo suelten, entra. Sin poder leer el título tampoco se
 * encola: el intento queda con `sinTitulo`, y la lectura siguiente prueba otra vez.
 */
function reencolar(lista, { env = process.env, plataforma = process.platform, run = spawnSync, ahora = Date.now() } = {}) {
  const intentos = {};
  // `{ data, falla }`: `falla` es lo que contestó la plataforma, para cuando `data` no trae lo pedido
  const preguntar = (consulta, item, ...resto) => {
    const llamada = llamadaDe(env.TYCON_GH_CMD || 'gh', ['api', 'graphql', '-f', `query=${consulta}`, '-f', `id=${item.nodeId}`, ...resto], plataforma);
    if (llamada.problem) return { data: {}, falla: llamada.problem };
    const r = run(llamada.file, llamada.args, { encoding: 'utf8', timeout: 30000, windowsHide: true, shell: llamada.shell });
    const d = r && r.status === 0 ? jsonDe(String(r.stdout || '')) : null;
    return { data: (d && d.data) || {}, falla: limpio((r && (r.stderr || r.stdout)) || (r && r.error && r.error.message) || 'sin respuesta', 160) };
  };
  for (const item of lista) {
    const intento = { punta: item.punta, nodeId: item.nodeId, at: new Date(ahora).toISOString(), ok: false };
    if (!OID.test(String(item.punta || ''))) {
      intentos[item.clave] = { ...intento, detalle: 'la plataforma no dio la punta del pedido: sin ella no se fija lo que entra, y no se encola' };
      continue;
    }
    const deAhora = preguntar(CONSULTA_TITULO, item);
    const titulo = RTQ().retenidoPorTitulo(deAhora.data.node);
    if (titulo) {
      if (titulo.codigo !== 'no-encolar') intentos[item.clave] = { ...intento, sinTitulo: true, detalle: deAhora.falla };
      continue;
    }
    const r = preguntar(MUTACION_REENCOLAR, item, '-f', `oid=${item.punta}`);
    const entrada = r.data.enqueuePullRequest && r.data.enqueuePullRequest.mergeQueueEntry;
    intentos[item.clave] = { ...intento, ok: Boolean(entrada), detalle: entrada ? String(entrada.state || '') : r.falla };
  }
  return intentos;
}

/**
 * Los intentos anotados: `{ intentos }`, o `{ intentos: {}, problema }` si el archivo está pero no se lee. Ilegible no es
 * «nunca se intentó»: con eso se re-encolaría otra vez la misma punta.
 */
function leerIntentos(dir) {
  const archivo = reencoladosDe(dir);
  if (!fs.existsSync(archivo)) return { intentos: {} };
  const v = leerJson(archivo);
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { intentos: {}, problema: `no pude leer los pedidos re-encolados (${archivo})` };
  return { intentos: v };
}

/**
 * Re-encola los listos de la lectura, fallando cerrado: con los intentos ilegibles no hace nada, y cada intento se anota
 * ANTES de llamar a GitHub (si no se puede anotar, no se encola): un intento sin anotar se repetiría en cada lectura.
 * Quién es del equipo sale de external-pr.js (`opciones.equipo` en las pruebas); si no se sabe, no se encola nada. Con
 * hallazgos de calidad abiertos en main (`opciones.calidad`, o la foto de hoy), o sin saberlo, tampoco.
 */
function reencolarLosListos(dir, repos, leidas, ahora, opciones = {}) {
  // una casa de prueba (la HOME no es la de la cuenta, según el sistema) no re-encola: el pedido es real aunque la casa
  // no. Sin saber la carpeta de la cuenta, como siempre. Ver scripts/lib/sandbox-home.js
  try {
    const casa = require(path.join(__dirname, '..', 'lib', 'sandbox-home.js'));
    if (casa.isSandboxHome(opciones.home || os.homedir(), opciones.accountHome !== undefined ? opciones.accountHome : casa.accountHome())) return;
  } catch (_) { /* sin el ayudante: como siempre */ }
  const { intentos, problema } = leerIntentos(dir);
  if (problema) return;
  let equipo = opciones.equipo;
  if (!equipo) {
    const env = opciones.env || process.env;
    // la cuenta del CLI, si el perfil no lista el equipo, con el mismo `gh` que la lectura (TYCON_GH_CMD en las pruebas)
    const run = (_gh, args, o) => {
      const l = llamadaDe(env.TYCON_GH_CMD || 'gh', args, opciones.plataforma || process.platform);
      return l.problem ? { error: new Error(l.problem) } : spawnSync(l.file, l.args, { ...o, windowsHide: true, shell: l.shell });
    };
    try { equipo = require(path.join(__dirname, '..', 'lib', 'external-pr.js')).cuentasDelEquipo({ home: opciones.home, env, run }); } catch (e) { equipo = { error: e.message }; }
  }
  // el pedido con prioridad de un repo retiene a los demás de ese repo. Si la retención se cae, falla cerrado como con
  // los intentos ilegibles: sin saber qué retiene no re-encola nada, y el aviso de la próxima lectura (que corre la
  // misma retención) dice por qué
  let retenidos;
  try { retenidos = retencion({ dir, casa: opciones.home || os.homedir(), repos, leidas, ahora }).porRepo; } catch { return; }
  // la calidad de main de la misma vuelta; si quien llama no la trae, la de la foto de hoy, y sin foto no se sabe (T-1002)
  const calidad = opciones.calidad !== undefined ? opciones.calidad : calidadDeLaFoto(dir, ahora);
  const todos = paraReencolar(repos, leidas, intentos, ahora, { equipo, retenidos, calidad }).encolar;
  // el perfil del equipo contra la punta, como antes del primer encolado (ready-to-queue.js `perfilAca`, con tope): «no
  // vale» no se encola y queda anotado como el intento de esa punta, que no se mide ni se intenta otra vez; «no medido»
  // se encola como antes
  const perfil = opciones.perfil || ((repo, p) => require(path.join(__dirname, '..', 'tools', 'ready-to-queue.js')).perfilAca(repo, p, { home: opciones.home, topeMs: PERFIL_TOPE_MS }));
  const noVale = {};
  const encolar = todos.filter((e) => {
    let pf;
    try { pf = perfil(e.repo, { sourceCommit: e.punta, fromFork: e.fromFork }); } catch { pf = null; }
    if (!pf || pf.estado !== 'no-vale') return true;
    noVale[e.clave] = { punta: e.punta, nodeId: e.nodeId, at: new Date(ahora).toISOString(), ok: false, perfil: true, detalle: limpio(pf.motivo, 200) };
    return false;
  });
  if (Object.keys(noVale).length) { try { escribirJson(reencoladosDe(dir), { ...intentos, ...noVale }); Object.assign(intentos, noVale); } catch { return; } }
  if (!encolar.length) return;
  const pendientes = Object.fromEntries(encolar.map((e) => [e.clave, { punta: e.punta, nodeId: e.nodeId, at: new Date(ahora).toISOString(), ok: false, detalle: 'sin respuesta todavía' }]));
  try { escribirJson(reencoladosDe(dir), { ...intentos, ...pendientes }); } catch { return; }
  try { escribirJson(reencoladosDe(dir), { ...intentos, ...reencolar(encolar, { ahora, ...opciones }) }); } catch { /* queda el pendiente anotado: no se repite */ }
}

/** Lo que dice cada intento de re-encolar con la punta de ahora, para el aviso. */
function lineasDeReencolado(repos, leidas, intentos, ahora) {
  const lineas = [];
  for (const repo of repos) {
    if (!seReencola(repo)) continue;
    const r = leidas[claveDe(repo)];
    if (!r || !r.ok || !Array.isArray(r.value)) continue;
    for (const p of porNumero(r.value)) {
      const i = intentos[`${claveDe(repo)}#${p.number}`];
      if (!i || i.punta !== p.sourceCommit || p.inQueue === true || p.draft) continue;
      // se cayó otra vez después del intento: con la misma punta no se intenta de nuevo. Si esa caída no vuelve, ya la
      // dice su propia línea
      const despues = p.lastQueueDrop && Date.parse(p.lastQueueDrop.at) > Date.parse(i.at);
      if (despues && !pidioEntrarAntes(p)) continue;
      // un intento que no salió se dice con el comando para encolarlo a mano: al que su título retiene, no; ni al que no se le
      // pudo leer, que `paraReencolar` ya dice por qué espera
      if (!i.ok && RTQ().retenidoPorTitulo(p)) continue;
      const volvio = despues && i.ok;
      const que = i.perfil ? `no lo re-encolo: el perfil del equipo no vale con esta punta (${limpio(i.detalle, 120)}); con una punta nueva se mide otra vez`
        : i.sinTitulo ? `no lo re-encolo: no pude leer su título (${limpio(i.detalle, 120)}), y puede decir «No encolar»; pruebo otra vez en la próxima lectura`
        : volvio ? `lo re-encolé hace ${haceDe(ahora - Date.parse(i.at))} y volvió a caerse; con esta punta no lo intento otra vez`
        : i.ok ? `lo re-encolé hace ${haceDe(ahora - Date.parse(i.at))}`
          : `no pude re-encolarlo (${limpio(i.detalle, 120)}); encolalo a mano${ID_PEDIDO.test(String(i.nodeId || '')) ? ` con ${comandoDeLaCola(i.nodeId)}` : ''}`;
      lineas.push(`⚠️ pedido ${p.number} (${limpio(repo.repo, 60)}) quedó fuera de la cola ${comoQuedoAfuera(p, ahora)}: ${que} · ${limpio(p.sourceBranch, 120)}`);
    }
  }
  return lineas;
}

/** Los que se cayeron de la cola y no tienen una punta nueva después, con su causa: `[linea]`. */
function caidasDeLaCola(repos, leidas, ahora, motivos = {}) {
  const lineas = [];
  for (const repo of repos) {
    const r = leidas[claveDe(repo)];
    if (!r || !r.ok || !Array.isArray(r.value)) continue;
    for (const p of porNumero(r.value).filter((x) => x.lastQueueDrop && !x.draft && !x.autoComplete && x.inQueue !== true && !pidioEntrarAntes(x))) {
      lineas.push(lineaDeCaida(repo, p, ahora, motivos).linea);
    }
  }
  return lineas;
}

/** El motivo de una lectura fallida, en una línea: lo que contestó la plataforma sin su HTML. */
function motivoBreve(x) {
  const crudo = x ? String(x.detail || x.reason || '') : '';
  return limpio(crudo.replace(/<[^>]*>/g, ' '), 120) || 'sin motivo';
}

/**
 * El aviso de los repos que la última lectura no pudo leer: el motivo de cada uno, cuándo se vuelve a leer y la orden
 * para leerlo ahora. La misma falla sale una vez por hora, no en cada turno (`unread-prs-notice.json` guarda cuál salió y
 * cuándo); una falla distinta, o la misma después de una hora, sale de nuevo. null mientras no le toca.
 */
function avisoSinLeer(dir, sinLeer, tree, now) {
  const archivo = path.join(dir, 'unread-prs-notice.json');
  const firma = sinLeer.join(' · ');
  const previo = leerJson(archivo);
  if (previo && previo.firma === firma && now - Number(previo.at) < HORA_MS) return null;
  try { escribirJson(archivo, { firma, at: now }); } catch { /* sin poder guardarlo, sale en cada turno: mejor que callar */ }
  return `los pedidos listos sin encolar: la última lectura no pudo leer ${firma}. Se vuelve a leer sola cada `
    + `${Math.round(FOTO_MS / 60000)} min; para leer ahora: node "${__filename}" --refresh "${tree}" (no se repite hasta dentro de una hora si sigue igual)`;
}

/**
 * Para el aviso de cada turno de la coordinadora (scripts/tools/coordination.js): los verdes sin entrar, de la foto que
 * dejó la última lectura. No sale a la red: con la foto vencida o sin foto, lanza la lectura de fondo y usa la que hay
 * (o ninguna), y sin una lectura de la última hora lo dice en `problem`. Su reloj vive aparte (`green-prs.json`), para no mover el del arranque. `{ lines, problem }`.
 */
/**
 * Si cada pedido está ahora en la cola de merge de su plataforma: un mapa identificador → true/false, de una sola consulta; null
 * si no contestó. Lo que no vino no entra al mapa: queda como no sabido.
 */
function colaEnVivo(ids, { env = process.env, plataforma = process.platform, run = (f, a, o) => spawnSync(f, a, { ...o, env, windowsHide: true }) } = {}) {
  const lista = (ids || []).filter((id) => ID_PEDIDO.test(String(id)));
  if (!lista.length) return new Map();
  let dir;
  try {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cola-'));
    const cuerpo = path.join(dir, 'consulta.json');
    fs.writeFileSync(cuerpo, JSON.stringify({ query: 'query($ids:[ID!]!){nodes(ids:$ids){... on PullRequest{id mergeQueueEntry{state}}}}', variables: { ids: lista } }));
    const d = jsonDe(salidaDe(env.TYCON_GH_CMD || 'gh', ['api', 'graphql', '--method', 'POST', '--input', cuerpo], { plataforma, run }));
    const nodes = d && d.data && Array.isArray(d.data.nodes) ? d.data.nodes : null;
    if (!nodes) return null;
    const out = new Map();
    for (const n of nodes) if (n && typeof n.id === 'string' && 'mergeQueueEntry' in n) out.set(n.id, Boolean(n.mergeQueueEntry));
    return out;
  } catch { return null; } finally { if (dir) try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* temporal */ } }
}

function coordinatorLines({ home = os.homedir(), tree = path.resolve(process.env.TYCON_TREE || ROOT), now = Date.now(), enLaCola = colaEnVivo } = {}) {
  if (readVar('TYCON_STUCK_PR_NOTICE') === '0') return { lines: [], problem: null };
  const declarados = reposDelArnes(tree);
  if (declarados.problema) return { lines: [], problem: declarados.problema };
  if (!declarados.repos.length) return { lines: [], problem: null };
  const dir = stateDirOf(home);
  const foto = leerJson(fotoDe(dir));
  const deEstos = Boolean(foto && foto.lecturas && JSON.stringify(foto.repos) === JSON.stringify(declarados.repos.map(claveDe)));
  const edad = deEstos ? now - Date.parse(foto.at) : Infinity;
  const lanzada = edad >= 0 && edad < FOTO_MS ? true : lanzarRefresco(tree, dir, home);
  // Una foto de más de una hora no dice si el pedido sigue ahí: no avisa de ninguno, y lo dice, porque callar se leería como
  // «no hay pedidos listos sin encolar».
  if (!deEstos || !(edad < HORA_MS)) {
    return { lines: [], problem: `los pedidos listos sin encolar: sin lectura de la última hora${lanzada ? ', sigue midiendo de fondo' : ' y no pude lanzar la lectura de fondo'}` };
  }
  // lo mismo con un repo que la última lectura no pudo leer
  // (una plataforma sin la operación no es una lectura fallida: se calla, como en el arranque)
  const leida = (r) => { const x = foto.lecturas[claveDe(r)]; return Boolean(x && (x.ok || x.reason === 'no_soportado')); };
  conConstancias(declarados.repos, foto.lecturas, dir);
  const sinLeer = declarados.repos.filter((r) => (r.platform === 'github' || r.platform === 'azure') && !leida(r))
    .map((r) => `${limpio(r.repo, 60)} (${motivoBreve(foto.lecturas[claveDe(r)])})`);
  const relojArchivo = path.join(dir, 'green-prs.json');
  const previo = leerJson(relojArchivo) || {};
  // con la foto de más de FOTO_MS, ninguno se da por fuera de la cola (la lectura nueva ya se lanzó)
  const lecturaDeHace = edad >= FOTO_MS ? Object.fromEntries(declarados.repos.map((r) => [claveDe(r), edad])) : {};
  // los pedidos con prioridad y lo que retienen; si no se puede leer, se dice y no cuenta
  let ret = { prioridades: {}, porRepo: {}, lineas: [], problemas: [] };
  try { ret = retencion({ dir, casa: home, repos: declarados.repos, leidas: foto.lecturas, ahora: now }); } catch (e) { ret.problemas = [`no pude leer la prioridad de los pedidos (${limpio(e.message, 120)})`]; }
  let { trabados: segunLaFoto, estado } = verdesSinEntrar(declarados.repos, foto.lecturas, previo, now, verdeMin(), { lecturaDeHace, prioridades: ret.prioridades, retenidos: ret.porRepo, esperas: leerEsperas(dir, now), esPropio: ramaDeEstaMaquina({ reposRoot: raizDeLosRepos() }) });
  // la foto vale FOTO_MS: uno que entró a la cola después de ella saldría como afuera en cada turno. Antes de decirlo se
  // pregunta por la cola de esos (una consulta); si no contesta, se avisa como antes
  // también los pedidos con prioridad que retienen: uno con auto-merge no está entre los trabados y puede haber entrado
  const retienen = Object.values(ret.porRepo).flatMap((h) => [h, ...(h.siguientes || [])]).map((h) => h.nodeId).filter(Boolean);
  const aConfirmar = [...new Set([...segunLaFoto.filter((t) => t.nodeId).map((t) => t.nodeId), ...retienen])];
  let cola = null;
  if (aConfirmar.length) { try { cola = enLaCola(aConfirmar); } catch { cola = null; } }
  // el pedido con prioridad que ya entró a la cola no retiene más a los de su repo: retiene el siguiente con prioridad
  // que sigue afuera, y si no queda ninguno, los demás vuelven a pedir que los encolen
  const adentro = (h) => Boolean(h.nodeId && cola && cola.get(h.nodeId) === true);
  const soltar = cola ? Object.keys(ret.porRepo).filter((b) => adentro(ret.porRepo[b])) : [];
  if (soltar.length) {
    for (const b of soltar) {
      const sigue = (ret.porRepo[b].siguientes || []).find((h) => !adentro(h));
      if (sigue) ret.porRepo[b] = sigue; else delete ret.porRepo[b];
    }
    ({ trabados: segunLaFoto, estado } = verdesSinEntrar(declarados.repos, foto.lecturas, previo, now, verdeMin(), { lecturaDeHace, prioridades: ret.prioridades, retenidos: ret.porRepo, esperas: leerEsperas(dir, now), esPropio: ramaDeEstaMaquina({ reposRoot: raizDeLosRepos() }) }));
  }
  const trabados = cola ? segunLaFoto.filter((t) => !(t.nodeId && cola.get(t.nodeId) === true)) : segunLaFoto;
  let problem = sinLeer.length ? avisoSinLeer(dir, sinLeer, tree, now) : null;
  try { escribirJson(relojArchivo, estado); } catch (e) { problem = `no pude guardar desde cuándo está verde cada pedido (${e.code || e.message})`; }
  trabados.sort((a, b) => b.ms - a.ms || a.creado - b.creado || a.number - b.number);
  for (const p of ret.problemas) problem = problem ? `${problem} · ${p}` : p;
  // las caídas de la cola y lo que pasó con los que quedaron afuera después de un empuje, también en cada turno
  const { intentos, problema: sinIntentos } = leerIntentos(dir);
  if (sinIntentos) problem = problem ? `${problem} · ${sinIntentos}` : sinIntentos;
  // los pedidos con prioridad listos, primero de todo; después las alertas abiertas en main, de su foto:
  // ninguna otra cosa las dice
  const alertas = lineasDeAlertas(declarados.repos, dir, now);
  const todas = [...trabados.filter((t) => t.prioridad).map((t) => t.linea), ...(alertas.vieja ? [] : alertas.lineas), ...reglaSinAnalisis(declarados.repos, foto.lecturas),
    ...caidasDeLaCola(declarados.repos, foto.lecturas, now, leerMotivos(dir)),
    ...lineasDeReencolado(declarados.repos, foto.lecturas, intentos, now),
    ...paraReencolar(declarados.repos, foto.lecturas, intentos, now, { retenidos: ret.porRepo, calidad: calidadDeLaFoto(dir, now) }).esperan.map((e) => e.linea),
    ...ret.lineas,
    ...trabados.filter((t) => !t.prioridad).map((t) => t.linea)];
  const lines = todas.slice(0, MAX_LINEAS);
  if (todas.length > MAX_LINEAS) lines.push(`   (+${todas.length - MAX_LINEAS} más)`);
  return { lines, problem };
}

async function main() {
  if (readVar('TYCON_STUCK_PR_NOTICE') === '0') return;
  const cwd = cwdDelEvento();
  const { esRepoDelArnes } = require(path.join(ROOT, 'scripts', 'lib', 'harness-repo.js'));
  if (!esRepoDelArnes(cwd)) return;
  aplica = true;
  const tree = path.resolve(process.env.TYCON_TREE || ROOT);
  const declarados = reposDelArnes(tree);
  if (declarados.problema) { console.log(`pedidos trabados: no medido (${limpio(declarados.problema, 200)})`); return; }
  if (!declarados.repos.length) return;

  const ahora = Date.now();
  const dir = stateDirOf(os.homedir());
  const motivos = leerMotivos(dir);
  const { leidas, incompleta, anterior, deHace } = await lecturas(declarados.repos, tree, dir, ahora, undefined, { cuidador: Boolean(cuidadorVivo()) });
  // lo que no llegó a leerse sigue de fondo; mientras tanto vale la foto anterior, con su edad, si tiene esa lectura
  const deFondo = incompleta && lanzarRefresco(tree, dir);
  const { fotoVieja, lecturaDeHace } = conLaFotoAnterior(declarados.repos, leidas, anterior, ahora);
  conConstancias(declarados.repos, leidas, dir);
  // un pedido listo sin medir en su punta: lo mide la lectura de fondo, y el próximo arranque ya lo sabe
  if (!deFondo && faltaMedir(declarados.repos, leidas)) lanzarRefresco(tree, dir);
  const horas = (() => { const v = Number(readVar('TYCON_STUCK_PR_HOURS')); return Number.isFinite(v) && v > 0 ? v : 1; })();

  const estadoArchivo = path.join(dir, 'stuck-prs.json');
  const guardado = leerJson(estadoArchivo);
  const previo = guardado && typeof guardado === 'object' && !Array.isArray(guardado) ? guardado : {};
  // el estado nuevo es una copia: el reloj de cada pedido se lee del previo
  const estado = { ...previo };
  // los repos sin medir, juntos por lo que dijo la lectura: sin el programa de una plataforma, todos los de esa
  // plataforma dicen lo mismo, y se dice una vez con la lista de repos y el texto entero (cómo instalarlo, hasta 220 letras)
  const unmeasured = new Map();
  const notMeasured = (repo, reason) => unmeasured.set(reason, [...(unmeasured.get(reason) || []), limpio(repo.repo, 60)]);
  const trabados = [];
  for (const repo of declarados.repos) {
    const base = claveDe(repo);
    const r = leidas[base];
    if (r && r.reason === 'no_soportado') continue;
    if (!r) { notMeasured(repo, 'sin lectura'); continue; }
    if (!r.ok) {
      const sigue = esTope(r) && deFondo ? '; sigue midiendo de fondo: sale en el próximo arranque' : '';
      notMeasured(repo, `${limpio(r.detail || r.reason, 220)}${sigue}`);
      continue;
    }
    // una lectura entera: lo de este repo que ya no está se borra
    for (const k of Object.keys(estado)) if (k.startsWith(`${base}#`)) delete estado[k];
    // se cayó de la cola: un hecho, sale enseguida y sin reloj. Ni borrador, ni de vuelta con auto-completar o en la cola
    for (const p of r.value.filter((x) => x.lastQueueDrop && !x.draft && !x.autoComplete && x.inQueue !== true && !pidioEntrarAntes(x))) {
      const { ms, linea } = lineaDeCaida(repo, p, ahora, motivos);
      trabados.push({ ms, creado: Infinity, number: p.number, linea });
    }
    for (const p of r.value.filter((x) => x.autoComplete)) {
      const k = `${base}#${p.number}`;
      const antes = previo[k];
      // «todavía no calculado» no es un estado: conserva el de antes, y su reloj, si la punta es la misma
      const e = p.mergeStateComputing === true && antes && antes.punta === p.sourceCommit ? antes.estado : estadoDe(p);
      const desde = antes && antes.estado === e && antes.punta === p.sourceCommit && Number.isFinite(Date.parse(antes.vistoDesde))
        ? antes.vistoDesde : new Date(ahora).toISOString();
      estado[k] = { estado: e, punta: p.sourceCommit, vistoDesde: desde };
      const ms = ahora - Date.parse(desde);
      const mergeState = e.split('+')[0];
      const enChoque = mergeState === 'conflict';
      if (ms < horas * HORA_MS || (!enChoque && p.draft)) continue;
      // con el umbral bajado a menos de 1 h, la antigüedad va en minutos: «1 h» sería mentira
      const hace = ms < HORA_MS ? `${Math.floor(ms / 60000)} min` : `${Math.floor(ms / HORA_MS)} h`;
      const rama = limpio(p.sourceBranch, 120);
      const creado = Date.parse(p.createdAt);
      trabados.push({ ms, creado: Number.isFinite(creado) ? creado : Infinity, number: p.number, linea: enChoque
        ? `⚠️ pedido ${p.number} (${limpio(repo.repo, 60)}) en choque hace ${hace} · ${rama}`
        : `⚠️ pedido ${p.number} (${limpio(repo.repo, 60)}) con auto-completar no entró hace ${hace} (${limpio(mergeState, 20)}${p.inQueue === false ? ', sin lugar en la cola' : ''}) · ${rama}` });
    }
  }
  // los listos que nadie encoló, con su propio reloj en el mismo estado
  // los pedidos con prioridad y lo que retienen: el aviso de arranque dice lo mismo que el de la coordinadora
  let ret = { prioridades: {}, porRepo: {}, lineas: [], problemas: [] };
  try { ret = retencion({ dir, casa: os.homedir(), repos: declarados.repos, leidas, ahora }); } catch (e) { ret.problemas = [`no pude leer la prioridad de los pedidos (${limpio(e.message, 120)})`]; }
  for (const p of ret.problemas) console.log(`pedidos con prioridad: ${limpio(p, 200)}`);
  const verdes = verdesSinEntrar(declarados.repos, leidas, previo, ahora, verdeMin(), { lecturaDeHace, prioridades: ret.prioridades, retenidos: ret.porRepo, esperas: leerEsperas(dir, ahora), esPropio: ramaDeEstaMaquina({ reposRoot: raizDeLosRepos() }) });
  Object.assign(estado, verdes.estado);
  // los de prioridad, delante de todos
  trabados.push(...verdes.trabados.map((t) => (t.prioridad ? { ...t, ms: Number.MAX_SAFE_INTEGER, creado: -Infinity } : t)));
  // los que quedaron fuera de la cola después de un empuje: lo que hizo la lectura de fondo, o por qué no los re-encola
  const { intentos, problema: sinIntentos } = leerIntentos(dir);
  if (sinIntentos) console.log(`pedidos re-encolados: ${limpio(sinIntentos, 200)}`);
  for (const linea of [...reglaSinAnalisis(declarados.repos, leidas), ...lineasDeReencolado(declarados.repos, leidas, intentos, ahora), ...paraReencolar(declarados.repos, leidas, intentos, ahora, { retenidos: ret.porRepo, calidad: calidadDeLaFoto(dir, ahora) }).esperan.map((e) => e.linea), ...ret.lineas]) {
    trabados.push({ ms: Number.MAX_SAFE_INTEGER, creado: Infinity, number: 0, linea });
  }
  let sinGuardar = false;
  try { escribirJson(estadoArchivo, estado); } catch { sinGuardar = true; }

  if (unmeasured.size) console.log(`pedidos trabados: no medido (${[...unmeasured].map(([reason, repos]) => `${asList(repos)}: ${reason}`).join(' · ')})`);
  if (deHace) console.log(`pedidos trabados: con la lectura del cuidador de hace ${haceDe(deHace)}`);
  if (fotoVieja) console.log(`pedidos trabados: con la foto de hace ${haceDe(ahora - Date.parse(fotoVieja))} (la lectura de ahora no llegó a tiempo y sigue de fondo)`);
  // sin el estado guardado, el reloj vuelve a cero en cada arranque y nunca avisaría: se dice
  if (sinGuardar) console.log('pedidos trabados: no pude guardar desde cuándo está cada pedido (el reloj vuelve a cero)');
  // los más viejos primero; con el mismo reloj (la primera vez que se ven juntos) decide la creación, no el orden de
  // la respuesta de la plataforma
  trabados.sort((a, b) => b.ms - a.ms || a.creado - b.creado || a.number - b.number);
  for (const t of trabados.slice(0, MAX_LINEAS)) console.log(t.linea);
  if (trabados.length > MAX_LINEAS) console.log(`   (+${trabados.length - MAX_LINEAS} más)`);
  const alertas = lineasDeAlertas(declarados.repos, dir, ahora);
  if (alertas.vieja) lanzarRefresco(tree, dir);
  for (const l of alertas.lineas) console.log(l);
  if (declarados.publico) {
    const afuera = lineasDeAfuera(declarados.publico, dir, ahora);
    if (afuera.vieja) lanzarRefresco(tree, dir);
    for (const l of afuera.lineas) console.log(l);
  }
}

// Si algo falla después de saber que el repo aplica, se dice; antes, se calla. El arranque nunca se rompe.
let aplica = false;
module.exports = { compararReglas, lineaDeReglas, ramaDeEstaMaquina, raizDeLosRepos, leerEsperas, esperarAProposito, retencion, colaEnVivo, reposDelArnes, refrescar, lecturaIncompleta, lecturas, conLaFotoAnterior, verdesSinEntrar, analisisNoVerde, reglaSinAnalisis, coordinatorLines, comandoParaEncolar, leerPropios, llamadaDe, salidaDe, paraReencolar, reencolar, reencolarLosListos, medirConstancias, conConstancias };
if (require.main !== module) { /* lo usa la coordinadora: no corre el arranque */ } else if (process.argv[2] === '--hold' || process.argv[2] === '--unhold') {
  // la espera a propósito: `--hold <org/repo> <número> --reason "<motivo>" --hours <h>` · `--unhold <org/repo> <número>`
  const a = process.argv.slice(3);
  const opcion = (n) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
  const sacar = process.argv[2] === '--unhold';
  const r = esperarAProposito({ dir: stateDirOf(os.homedir()), clave: `${a[0] || ''}#${a[1] || ''}`, motivo: opcion('--reason'), horas: opcion('--hours'), sacar });
  if (!r.ok) { process.stderr.write(`stuck-pr-notice: ${r.motivo}: no anoté nada.\n`); process.exit(2); }
  process.stdout.write(sacar ? `pedido ${a[1]} (${a[0]}): ya no espera a propósito.\n` : `pedido ${a[1]} (${a[0]}): espera a propósito por ${opcion('--hours')} h («${opcion('--reason')}»); el aviso de listo sin encolar calla hasta entonces.\n`);
  process.exit(0);
} else if (process.argv[2] === '--refresh') {
  refrescar(path.resolve(process.argv[3] || ROOT)).catch(() => { /* la próxima lo intenta otra vez */ }).finally(() => process.exit(0));
} else main().catch((e) => {
  if (aplica) { try { console.log(`pedidos trabados: no medido (${limpio((e && e.message) || e, 160)})`); } catch { /* nada más que hacer */ } }
}).finally(() => process.exit(0));
