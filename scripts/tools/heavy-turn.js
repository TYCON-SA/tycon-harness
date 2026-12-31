#!/usr/bin/env node
'use strict';
/*
 * heavy-turn.js — el turno de tarea pesada de una máquina con coordinadora (guides/coordination.md), del lado de las
 * ejecuciones grandes de pruebas.
 *
 * Un pase adversarial y una ejecución grande de pruebas no van juntos, porque las sondas del pase corren en la máquina y,
 * juntos, la saturan. Una ejecución es grande por cuántas suites corre, no por estar acotada o no: el corte lo pone quien
 * pide el turno (`TURN_FROM_SUITES` de run-suites-json.js; las portables enteras siempre). Los revisores son llamadas al
 * modelo y no piden turno. El corredor toma el turno al arrancar y lo suelta al terminar; con un pase en vuelo de
 * cualquier sesión viva (también la propia) no arranca y dice de quién es. El pase no deja archivo propio: está en vuelo
 * mientras su marcador lo dice (`heavyPassesInFlight` de coordination.js), y se libera al anotar su resultado o su
 * salteo. Al tomar el turno se borra la espera que esa sesión anotó: ya no espera. Una espera anotada después, con la
 * prueba ya corriendo, pierde contra este registro: la fila de la coordinadora y /wip (y con ella la oficina) leen quién
 * corre con `runningSids`.
 *
 * El turno tiene dos lugares de fábrica, cada uno en su archivo (`slotFiles`); la máquina o el perfil cambian cuántos con
 * `coordination.max_heavy_runs` (`heavyRunLimit`, decisión 134), y de la segunda en adelante cada una pide la memoria en
 * el piso. Lo que sigue cuenta los dos de fábrica. Sin ninguna ejecución grande corriendo se toma uno
 * como siempre. Con una corriendo, la segunda toma el otro lugar sólo si la memoria libre del sistema está en el piso o
 * arriba (`secondTurnFloor`: `coordination.second_heavy_min_free_pct`, o `SECOND_HEAVY_MIN_FREE_PCT`): la memoria es lo
 * que se cuida, porque la CPU ya se reparte sola (suite-times.js). Se mide una vez, al decidir; sin poder medirla no se da
 * (es un extra), y una que ya corre no se corta si la memoria baja después. Con dos corriendo, la tercera espera. Lo que
 * decide es cuántas corren, no qué archivo queda libre, y quien pierde la publicación de un lugar vuelve a contar.
 *
 *   take --what <qué corre> --process <pid>     0 = turno tomado (o no hay coordinadora) · 77 = no hay lugar, y dice por qué
 *   release --process <pid>                     suelta el lugar de ese proceso (el de otro no lo toca) y saca de la fila
 *                                               la espera de la sesión que lo llama, si quedó
 *   release --reserve                           suelta la reserva (la coordinadora, la sesión que la puso o la sesión
 *                                               para la que es)
 *   ask --for "<qué>"                           la sesión se anota en la fila del turno sin correr nada: es como se pide
 *                                               el turno (un pedido que sólo va en un mensaje no queda en la fila, T-1458)
 *   ask --to <sesión> --for "<qué>"             la coordinadora anota en la fila a la sesión que le pidió el turno por
 *                                               mensaje (2 = no se puede, y dice por qué)
 *   drop-wait [--session <sesión>]              saca de la fila la espera propia; la de otra sesión, sólo la coordinadora
 *   next --for "<qué>"                          la sesión que corre con turno guarda su lugar para su paso siguiente: al
 *                                               soltarlo queda suyo 10 min (2 = no se puede, y dice por qué; T-1123)
 *   release --held                              la sesión suelta su lugar guardado antes de que venza
 *   grant --to <sesión> [--replace]             el «arrancá» de la coordinadora para una sesión de la fila (2 = no se puede;
 *                                               con la primera de la fila esperando un pase, sólo con --replace, T-1349)
 *   grant --to <sesión> --session-wide [--hours N]
 *                                               el turno de sesión (T-1255): cubre todas las tandas pesadas de esa sesión
 *                                               mientras viva, hasta N horas (8 de fábrica y de tope); entre tandas no
 *                                               ocupa lugar, y se renueva dándolo de nuevo
 *   release --grant [--to <sesión>]             suelta el «arrancá» (el propio; el de otra, la coordinadora)
 *   wait-grant [--minutes N]                    la sesión que quedó en la fila lo deja corriendo de fondo: termina con 0
 *                                               apenas tiene el «arrancá», la reserva o el pase extra a su nombre, y dice
 *                                               qué hacer (77 = pasaron los N minutos, 60 de fábrica; 2 = no está en la
 *                                               fila; T-1498)
 *   reserve --for "<qué>" [--to <sesión>] [--replace]
 *                                               la coordinadora reserva el turno para revisores o un pase, de una sesión;
 *                                               la sesión con el turno de sesión vigente reserva para lo suyo, sin --to
 *                                               ni --replace (T-1498)
 *                                               (77 = ya corre una, o hay una reserva de otra sesión viva, vigente o
 *                                               vencida sin soltar: se pisa sólo con --replace, y dice a quién avisarle)
 *   extra-pass --to <sesión> [--for "<qué>"]   la coordinadora da un pase extra: el de esa sesión corre al lado de
 *                                               otro pase (77 = no hay lugar ahora, y dice por qué)
 *   release --extra-pass [--to <sesión>]        suelta el pase extra (el propio; el de otra, la coordinadora)
 *   passes [--json]                             cuántos pases ocupan la máquina, el tope, el piso y la memoria libre
 *   holder [--json]                         la ejecución grande más vieja que corre, o nadie
 *   holders [--json]                        lo que corre cada sesión, de cualquier tamaño (sin ocupar el turno, lo dice), y
 *                                               la reserva escrita (de quién, para qué, hasta cuándo o cuándo venció); el
 *                                               --json, sólo las ejecuciones grandes
 *
 * Con una coordinadora designada y viva, el turno libre no se toma solo: quien recibió un 77 queda en la fila
 * (`suite-waits/`) y lo toma sólo con el «arrancá» a su nombre (`suite-grant.json`, vence a los 10 min o con su sesión
 * cerrada; la que lo deja vencer sin tomarlo sale de la fila hasta anotarse de nuevo); mientras un «arrancá» está
 * vigente, nadie más lo toma. La reserva (`suite-reserve.json`) lo toma a nombre de
 * lo que la coordinadora lanzó y no tiene proceso: vence a los 90 min, o a los 10 con sus sesiones cerradas (la que la
 * puso y la de `--to`: la de un pase sobrevive al relevo de la coordinadora). Con una vigente para otra sesión no se da el
 * «arrancá», que esa sesión no podría tomar. Quien no es un portón (la suite rápida, `queue: false`) no entra a la fila
 * ni gasta el «arrancá» de su sesión. Las pruebas de lo tocado del empuje (`enqueue: false`) respetan la fila y el
 * «arrancá», pero su «no» no anota a la sesión: esperar la CI no es pedir el turno.
 * El pase frenado por falta de turno también entra a la fila (scripts/hooks/agile-pass-turn.js). Con el turno libre del
 * todo, owner-wait de la coordinadora se lo da a la primera de la fila (`giveTurn`: la reserva para un pase, el «arrancá»
 * para un portón), y la despierta cuando una reserva vence sin soltarse o se reemplaza por la de otra sesión
 * (`lastReserve`), para que le avise a la sesión dueña (@T-580).
 *
 * Una sesión que encadena dos tareas pesadas guarda su lugar para la segunda mientras corre la primera (`next`, T-1123):
 * al soltarlo, el lugar queda suyo diez minutos sin proceso (`hold`), cuenta como una ejecución grande suya y su próxima
 * toma lo usa sin mirar la reserva, el «arrancá» ni la memoria. Es para un solo paso siguiente, nunca para un pase, y sin
 * usarse se libera solo y la toma siguiente lo dice.
 *
 * Un portón que no toma el turno (acotado, de menos suites que el corte) igual borra la espera anotada de su sesión al
 * arrancar (`gateStarted`) y, con coordinadora, se anota en `<estado>/coordination/gates/<pid>.json` mientras corre: la
 * fila de la coordinadora lo ve (`gatesRunning`) y no da el «arrancá» encima. Se borra al terminar (`gateEnded`); el de
 * un proceso que ya no vive se descarta al leer.
 *
 * Al lado de un pase en vuelo corre un solo portón acotado, de hasta `BESIDE_PASS_MAX_SUITES` suites, y sólo con la
 * memoria libre del sistema en `BESIDE_PASS_MIN_FREE_PCT` o más (`besidePass`): el pase pesa como una sesión más, y un
 * portón chico dura menos que él. Uno más largo, uno segundo o la memoria justa esperan al resultado del pase. Lo mismo
 * con el turno reservado para otra sesión: su pase puede estar arrancando sin anotarse todavía. Mirar y
 * anotarse no es un solo paso: después de anotarse, `besideRecheck` deja seguir sólo al primero de los anotados. La
 * memoria se mira una vez, al decidir; no poder medirla no frena, y se dice. Sin pase en vuelo ni reserva ajena, nada de esto se mira.
 *
 * Varios pases a la vez (T-977, T-978): el primero lleva la reserva o su marcador del pipeline; los demás, el «pase
 * extra» que da la coordinadora (`extraPass`), hasta el tope de pases de la máquina (`passLimit`: uno cada
 * `PASS_MEMORY_GB` de memoria total, o `coordination.max_passes`) y con la memoria libre en el piso al darlo
 * (`passFloor`: `coordination.pass_min_free_pct`, 40 % de fábrica). Al lanzarlo, el pase espera sólo con menos de
 * `PASS_WAIT_FREE_PCT` (30 %). Ninguna ejecución grande va al lado de un pase, extra o no.
 *
 * Sin coordinadora designada (la nube, la CI, una máquina sin coordinar) no se toma nada y todo corre como siempre. Con
 * una designada cuya sesión se cerró (el hueco del relevo, T-1348), el turno se toma igual, sin fila ni «arrancá». Un turno cuyo proceso ya no
 * vive (una suite cortada con kill -9), o de más de tres horas, se libera solo. El primer lugar vive en
 * `<estado>/coordination/suite-turn.json` y el segundo, al lado, en `suite-turn-2.json`. El corredor carga este archivo
 * del repo que prueba: una copia de antes del segundo lugar sigue pidiendo un solo turno, del lado seguro.
 * Off: TYCON_SUITE_TURN=0. Con TYCON_SUITE_TURN=1 se pide el turno aunque no haya coordinadora (sólo puede frenar de más:
 * es lo que usan las pruebas, que no pueden designar una coordinadora en el perfil del árbol).
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const SKILL_LIB = path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib');
const { stateDir, claudeDir } = require(path.join(SKILL_LIB, 'state-dir.js'));
const { writeAtomic } = require('../setup/harness/state.js');
const { mkdirExclusive } = require('../setup/harness/lock.js');
const { rolDeCoordinar, designacionVigente } = require(path.join(SKILL_LIB, 'critical-waivers.js'));
const { sessionsBySid } = require('./work-in-progress.js');

// Las portables tardan cerca de una hora: tres ya no es una suite que corre.
const TURN_MAX_MS = 3 * 3600000;
// El 75 del portón de pruebas es de `run-check`, que reescribe el de un hijo como rojo: el turno tiene su propio código, y
// test-gate.sh lo da como su 75 («otra corrida en marcha, esperá»; steps/step-06-run-tests.md).
const BUSY_EXIT = 77;
// cuánto espera `wait-grant` de fábrica y como mucho, en minutos
const WAIT_GRANT_MIN = 60;
const WAIT_GRANT_MAX_MIN = 180;
const EVICT_LOCK_MS = 10000;
// Al lado de un pase: hasta cuántas suites (las de un portón que dura menos que un pase) y con cuánta memoria libre.
const BESIDE_PASS_MAX_SUITES = 40;
const BESIDE_PASS_MIN_FREE_PCT = 40;
// El segundo trabajo pesado (la segunda ejecución grande, o el segundo lugar al lado de una reserva), con cuánta memoria
// libre como mínimo: el 40 % que decidió el dueño el 12/12 (T-1015), el mismo piso que el del pase extra. Es el valor de
// fábrica de la configuración (tycon-config.js `coordinacion`); éste vale sólo si el lector de configuración falla. Cada
// máquina, o el perfil del equipo, lo cambia con `coordination.second_heavy_min_free_pct`.
const SECOND_HEAVY_MIN_FREE_PCT = 40;
// Varios pases a la vez (T-977, T-978). Cuántos: uno cada PASS_MEMORY_GB de memoria total, al menos uno (una de 16 GB corre
// dos; una de 264 GB, 33), salvo que la máquina o el perfil digan otro número (`coordination.max_passes`). El pase extra,
// el segundo en adelante, lo da la coordinadora con la memoria libre en PASS_MIN_FREE_PCT o más
// (`coordination.pass_min_free_pct`); al lanzarlo, espera sólo si bajó de PASS_WAIT_FREE_PCT: el piso ya se miró al darlo,
// y la memoria se mueve entre el aviso y el lanzamiento.
const PASS_MEMORY_GB = 8;
const PASS_MIN_FREE_PCT = 40;
const PASS_WAIT_FREE_PCT = 30;
// La memoria que no alcanzó para el segundo lugar (T-1507): con una ejecución grande corriendo sube y baja, y el 17/12 tres
// «arrancá» seguidos a la misma sesión salieron 77 (58 % al ofrecerlo, 32 % al tomarlo). Cada vez que no alcanza queda
// anotada, y el segundo lugar no se vuelve a ofrecer hasta que pasen MEMORY_SETTLE_MS sin otra baja.
const MEMORY_SETTLE_MS = 5 * 60000;
// El segundo lugar que owner-wait da solo (T-2192): con el primero tomado hace SECOND_AUTO_MS, para que la memoria medida
// sea la de la primera ya corriendo, y con la carga de la máquina en AUTO_LOAD_PER_CORE por núcleo o menos (el 23/12 el
// límite fue la carga: 122 con 59 % de memoria libre).
const SECOND_AUTO_MS = 5 * 60000;
const AUTO_LOAD_PER_CORE = 2;
const dipFile = (home) => path.join(stateDir(home), 'coordination', 'second-turn-dip.json');
const turnFile = (home) => path.join(stateDir(home), 'coordination', 'suite-turn.json');
// Los lugares del turno: el primero, el de siempre (`suite-turn.json`), y los de al lado (`suite-turn-2.json` …). Van
// `heavyRunLimit` a la vez (2 de fábrica, decisión 134); se leen siempre los MAX_HEAVY_SLOTS, así bajar el tope no
// esconde una ejecución que ya corre en un lugar de número mayor, y se escriben sólo los primeros del tope.
// `slotFilesIn` los cuenta desde la carpeta de estado, para quien ya la tiene.
const MAX_HEAVY_RUNS = 2;
const MAX_HEAVY_SLOTS = 8;
const slotFilesIn = (state) => Array.from({ length: MAX_HEAVY_SLOTS }, (_, i) => path.join(state, 'coordination', i ? `suite-turn-${i + 1}.json` : 'suite-turn.json'));
const slotFiles = (home) => slotFilesIn(stateDir(home));
const oneLine = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').replace(/[\p{Cc}\p{Cf}<>]/gu, '').trim().slice(0, 80);
// una ruta en un renglón, con la misma limpieza que oneLine: si es larga, «…» y su final, que es lo que la distingue de
// sus hermanas (dos copias del mismo repo comparten el principio)
const finalDeRuta = (s) => {
  const limpia = String(s == null ? '' : s).replace(/\s+/g, ' ').replace(/[\p{Cc}\p{Cf}<>]/gu, '').trim();
  return limpia.length <= 80 ? limpia : `…${limpia.slice(-79)}`;
};
const hhmm = (ms) => { const d = new Date(ms); return Number.isNaN(d.getTime()) ? '?' : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const alive = (pid) => { if (!Number.isInteger(pid) || pid <= 0) return false; try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

// El rol sale del perfil del equipo, que viaja con el arnés instalado. Un clon de trabajo del repo público no lo trae: se
// pregunta primero al árbol de este archivo y, sin respuesta, al instalado. Sin rol en ninguno, el de fábrica: la
// coordinadora ordena igual. Esta lectura sólo nombra a quién pedirle el turno.
function roleOf({ home, env, arnes }) {
  const own = rolDeCoordinar({ env, home, ...(arnes ? { arnes } : {}) });
  if (own.firma || arnes) return own.rol;
  try {
    const { harnessDir } = require(path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js'));
    return rolDeCoordinar({ env, home, arnes: harnessDir(home) }).rol;
  } catch { return own.rol; }
}

/**
 * El rol de la coordinadora si hay una designada; null si no (y entonces no hay turno que pedir). La designada que se
 * cerró también cuenta (T-1348): es el hueco del relevo, la vieja cerrada y la nueva sin designar. Ahí el turno se sigue
 * pidiendo como con TYCON_SUITE_TURN=1: se cuentan los dos lugares, se publica el propio y nada va al lado de un pase,
 * pero sin fila ni «arrancá», que nadie podría dar (`designatedAlive`). Corriendo libre, sin lugar publicado, pasarían
 * de dos, o una arrancaría al lado del pase, y la coordinadora nueva vería el turno libre.
 */
function coordinator({ home, env, arnes }) {
  if (env.TYCON_SUITE_TURN === '0') return null;
  // prenderlo a mano sólo puede frenar de más: no hace falta la coordinadora para pedirlo
  if (env.TYCON_SUITE_TURN === '1') return 'coordinadora';
  const d = designacionVigente({ home });
  // no poder leerla no es «no hay coordinadora»: la suite corre igual, pero se dice que no se pudo mirar
  if (d && d.error) process.stderr.write(`heavy-turn: no pude saber cuál es la coordinadora (${d.error}): no pido turno\n`);
  if (!d || d.error || !d.sesion) return null;
  return roleOf({ home, env, arnes }) || null;
}

/**
 * ¿Es el hueco del relevo (T-1348)? Hay una coordinadora designada con rol, pero su sesión se cerró. El turno se pide igual
 * (`coordinator`); quien decide sin él (el pase ágil, el turno del pase) mira esto para no arrancar al lado de una
 * ejecución grande.
 */
function relayGap({ home = require('os').homedir(), env = process.env, arnes } = {}) {
  if (env.TYCON_SUITE_TURN === '0' || env.TYCON_SUITE_TURN === '1') return false;
  return Boolean(coordinator({ home, env, arnes })) && !designatedAlive(home);
}

// sin la marca de orden de bytes del principio: un archivo escrito en Windows (PowerShell, un editor) la puede traer
const readTurn = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; } };
// Vale el turno de un proceso vivo y de menos de TURN_MAX_MS: una suite colgada o un pid reusado no frenan para siempre.
// El lugar guardado para el paso siguiente de una sesión (`hold`, T-1123) no tiene proceso: vale hasta su `until`.
const inForce = (t, now) => Boolean(t && (t.hold ? Number.isFinite(t.until) && now < t.until
  : alive(Number(t.pid)) && !(Number.isFinite(t.at) && now - t.at >= TURN_MAX_MS)));

// Un lugar del turno: `{ file, turn, unreadable }`. Un archivo que está y no se puede leer no es lo mismo que «no hay
// turno»: con `problems`, se anota ahí.
function readSlot(file, problems) {
  try { return { file, turn: JSON.parse(fs.readFileSync(file, 'utf8')), unreadable: false }; } catch (e) {
    if (e.code === 'ENOENT') return { file, turn: null, unreadable: false };
    if (problems) problems.push(`el turno de las ejecuciones grandes (${file}) no se puede leer (${e.code || oneLine(e.message)})`);
    return { file, turn: null, unreadable: true };
  }
}
// De la más vieja a la más nueva; a igual hora, el proceso menor.
const byAge = (a, b) => (Number(a.at) - Number(b.at)) || (Number(a.pid) - Number(b.pid));

/**
 * Las ejecuciones grandes que corren: `[{ pid, sid, session, what, at }]`, de la más vieja a la más nueva. Con `problems`,
 * el lugar que no se puede leer se anota ahí. Con `state`, se leen de esa carpeta de estado en vez de la de `home`.
 */
function holders({ home = require('os').homedir(), now = Date.now(), problems = null, state = null } = {}) {
  return (state ? slotFilesIn(state) : slotFiles(home)).map((f) => readSlot(f, problems).turn).filter((t) => inForce(t, now)).sort(byAge);
}

/** La ejecución grande más vieja que corre, `{ pid, sid, session, what, at }`, o null; `problems` como en `holders`. */
function holder(opts = {}) {
  return holders(opts)[0] || null;
}

const FLOOR_ORIGIN = { perfil: 'del perfil del equipo', maquina: 'de esta máquina', env: 'de una variable', 'sin-valor': 'de fábrica' };
const floorText = (f) => `piso ${f.value} %, ${FLOOR_ORIGIN[f.origin] || oneLine(f.origin)}`;

/**
 * Un valor de la receta de la coordinadora (`coordination.<clave>`): `{ value, origin, problem }`. Sale de la configuración
 * con el orden de siempre (variable › máquina › perfil), con el perfil resuelto como `roleOf`: el del árbol de este archivo
 * y, si no trae, el del arnés instalado. Un valor roto o el lector caído dan `factory` con origen `sin-valor` y el motivo
 * en `problem`; `what` nombra el valor en ese motivo.
 */
function configured(clave, factory, what, { home = require('os').homedir(), env = process.env, arnes } = {}) {
  const fallback = (problem) => ({ value: factory, origin: 'sin-valor', problem });
  try {
    const TC = require(path.join(__dirname, '..', 'lib', 'tycon-config.js'));
    const load = (a) => TC.cargar({ home, env, ...(a ? { arnes: a } : {}) });
    let cfg = load(arnes);
    if (!arnes && cfg.archivos && cfg.archivos.perfil && cfg.archivos.perfil.estado === 'ausente') {
      try { cfg = load(require(path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js')).harnessDir(home)); } catch { /* sin arnés instalado: vale el de este árbol */ }
    }
    const key = `coordination.${clave}`;
    const errores = cfg.errores || [];
    // el error de un archivo trae la clave; el de la variable, el nombre de la variable
    const names = new Set([key, ...((TC.VARIABLES && TC.VARIABLES[key]) || [])]);
    const own = errores.find((e) => names.has(e.clave));
    if (own) return fallback(`${what} no vale (${oneLine(own.clave)}: ${oneLine(own.motivo)})`);
    const r = TC.coordinacion(cfg)[clave];
    const broken = errores.find((e) => !e.clave);
    if (broken && r.origin === 'sin-valor') return fallback(`la configuración no se pudo leer entera (${oneLine(broken.archivo)}: ${oneLine(broken.motivo)})`);
    return { value: r.value == null ? factory : r.value, origin: r.value == null ? 'sin-valor' : r.origin, problem: null };
  } catch (e) { return fallback(`el lector de configuración falló (${oneLine(e.message)})`); }
}

/**
 * El piso de memoria libre del segundo turno: `{ value, origin, problem }` (`coordination.second_heavy_min_free_pct`, con
 * `configured`). Un valor roto o el lector caído dan `SECOND_HEAVY_MIN_FREE_PCT` y el motivo en `problem`.
 */
function secondTurnFloor(opts = {}) {
  return configured('second_heavy_min_free_pct', SECOND_HEAVY_MIN_FREE_PCT, 'el piso configurado', opts);
}

/**
 * Cuántas ejecuciones grandes de pruebas corren a la vez en la máquina: `{ value, origin, problem }`
 * (`coordination.max_heavy_runs`, con `configured`; decisión 134 del dueño). Un valor roto o el lector caído dan
 * MAX_HEAVY_RUNS y el motivo en `problem`. De la segunda en adelante, cada una con la memoria en el piso.
 */
function heavyRunLimit(opts = {}) {
  const r = configured('max_heavy_runs', MAX_HEAVY_RUNS, 'el tope configurado', opts);
  return Number.isInteger(r.value) && r.value >= 1 && r.value <= MAX_HEAVY_SLOTS ? r : { value: MAX_HEAVY_RUNS, origin: 'sin-valor', problem: `el tope configurado no vale (${oneLine(r.value)})` };
}
// cuántos van a la vez, en palabras: «los dos lugares», «el lugar», «los 3 lugares»
const placesText = (n) => (n === 1 ? 'el lugar' : n === 2 ? 'los dos lugares' : `los ${n} lugares`);
const limitOf = (o) => {
  const l = heavyRunLimit(o);
  if (l.problem) process.stderr.write(`heavy-turn: ${l.problem}: uso el tope de fábrica, ${l.value}\n`);
  return l.value;
};

// Por qué el lugar de al lado no entra (coordination.js secondTurnOf `st`), para el texto: la medida y el piso, o lo que
// lo cierra sin medir. Nunca un porcentaje vacío.
function closedText(st) {
  if (st && st.closedBy === 'oscila' && st.dip) return `memoria libre ${st.freePct} %, piso ${st.minFreePct} %, pero a las ${hhmm(st.dip.at)} bajó a ${st.dip.pct} %: se ofrece cuando lleve 5 min sin bajar del piso, a las ${hhmm(st.dip.until)}`;
  if (st && st.freePct != null) return `memoria libre ${st.freePct} %, piso ${st.minFreePct} %`;
  if (st && st.closedBy === 'pase') return 'hay un pase adversarial en vuelo';
  if (st && st.closedBy === 'ilegible') return 'el otro lugar del turno no se puede leer';
  if (st && st.closedBy === 'tope') return st.limit === 1 ? 'en esta máquina va una ejecución grande por vez' : `en esta máquina van ${st.limit} ejecuciones grandes a la vez como mucho`;
  return 'no pude medir la memoria libre';
}

/**
 * Cuántos pases adversariales pueden correr a la vez en la máquina: `{ value, origin, problem }`. El configurado
 * (`coordination.max_passes`, con `configured`) pisa lo automático; sin él, o roto, uno cada PASS_MEMORY_GB de la memoria
 * total (`totalMemory`, en bytes), al menos uno, con origen `auto`.
 */
function passLimit({ totalMemory = require('os').totalmem(), ...opts } = {}) {
  const c = configured('max_passes', null, 'el tope de pases configurado', opts);
  if (c.value != null) return c;
  // redondeada: una máquina de 16 GB informa un poco menos (Linux resta lo del núcleo), y cortada quedaría con un pase
  const gb = Math.round(Number(totalMemory) / (1024 ** 3));
  return { value: Number.isFinite(gb) && gb > 0 ? Math.max(1, Math.floor(gb / PASS_MEMORY_GB)) : 1, origin: 'auto', problem: c.problem };
}
/** El piso de memoria libre para dar un pase extra: `{ value, origin, problem }` (`coordination.pass_min_free_pct`). */
function passFloor(opts = {}) {
  return configured('pass_min_free_pct', PASS_MIN_FREE_PCT, 'el piso del pase extra configurado', opts);
}
/** Debajo de cuánta memoria libre espera un pase extra al lanzarse: PASS_WAIT_FREE_PCT, o el piso si es menor. */
function passWaitFloor(opts = {}) {
  return Math.min(PASS_WAIT_FREE_PCT, passFloor(opts).value);
}
const limitText = (l) => (l.origin === 'auto' ? `automático, por la memoria de la máquina (uno cada ${PASS_MEMORY_GB} GB)` : FLOOR_ORIGIN[l.origin] || oneLine(l.origin));

function sessionName(home, sid) {
  if (!sid) return null;
  const s = sessionsBySid(path.join(claudeDir(home), 'sessions'), [], null).get(sid);
  return (s && s.name && oneLine(s.name)) || oneLine(String(sid).slice(0, 8));
}

// Lo que dice el registro se sanea al leerlo: el archivo queda en la carpeta del estado y su texto llega al contexto de un agente.
const describe = (t) => (t.grant
  ? `${oneLine(t.session) || 'una sesión sin nombre'} («arrancá» sin tomar, vence a las ${hhmm(t.until)})`
  : t.hold
  ? `${oneLine(t.session) || 'una sesión sin nombre'} (guarda el lugar para «${oneLine(t.what) || 'su paso siguiente'}», hasta las ${hhmm(t.until)})`
  : `${oneLine(t.session) || 'una sesión sin nombre'} (${oneLine(t.what) || 'ejecución grande'}, desde las ${hhmm(t.at)})`);

// Publica el turno entero y de una: `link` falla si el archivo ya está, y nadie puede leerlo a medio escribir.
function publish(file, turn) {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(turn));
  try { fs.linkSync(tmp, file); return true; } catch (e) {
    if (e.code === 'EEXIST') return false;
    throw e;
  } finally { try { fs.unlinkSync(tmp); } catch { /* ya no está */ } }
}

// Saca un turno vencido sin pisar al que lo acaba de tomar: de a uno por vez, y mirándolo de nuevo con el candado puesto.
// Un candado de una toma que murió a mitad de camino vence solo.
function evict(file, now) {
  const lock = `${file}.evict`;
  if (!mkdirExclusive(lock)) {
    try { if (Date.now() - fs.statSync(lock).mtimeMs > EVICT_LOCK_MS) fs.rmdirSync(lock); } catch { /* otro lo sacó */ }
    return;
  }
  try {
    // Ya no está: otro lo sacó, y borrar ahora se llevaría el turno que alguien esté publicando. Con el candado puesto,
    // lo que se leyó vencido sigue siendo eso al borrarlo: nadie publica sobre un archivo que existe.
    if (!fs.existsSync(file) || inForce(readTurn(file), now)) return;
    try { fs.unlinkSync(file); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  } finally { try { fs.rmdirSync(lock); } catch { /* vence solo */ } }
}

// Corre `fn` con el candado de `file` puesto, el mismo de `evict`: lo usan quienes reescriben un lugar que ya existe (el
// lugar guardado para el paso siguiente, T-1123), para que nadie lo saque o lo publique en el medio. Espera un poco a que
// se suelte; uno de una toma que murió vence solo. `{ ran, value }`: ran false = no se pudo poner.
function underLock(file, fn) {
  const lock = `${file}.evict`;
  for (let i = 0; i < 40; i += 1) {
    if (!mkdirExclusive(lock)) {
      try { if (Date.now() - fs.statSync(lock).mtimeMs > EVICT_LOCK_MS) fs.rmdirSync(lock); } catch { /* otro lo sacó */ }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
      continue;
    }
    try { return { ran: true, value: fn() }; } finally { try { fs.rmdirSync(lock); } catch { /* vence solo */ } }
  }
  return { ran: false, value: undefined };
}

// La sesión que toma el turno ya no lo espera: su espera anotada (`marker.js doing --waiting-for`) se va, para que /wip y
// la oficina no la sigan mostrando esperando mientras corre. Con texto propio, la nota queda sin la espera. No poder
// borrarla no frena la suite.
function clearWait(home, sid) {
  if (!sid) return;
  const file = path.join(stateDir(home), 'doing', `${String(sid).replace(/[/\\]/g, '_')}.json`);
  try {
    const note = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!note || !note.waitingFor) return;
    if (!note.text) { fs.unlinkSync(file); return; }
    const { waitingFor: _w, waitingSince: _s, waitingKind: _k, ...rest } = note;
    fs.writeFileSync(file, JSON.stringify(rest));
  } catch { /* sin nota, o ilegible: no hay espera que borrar */ }
}

const hhmmIso = (iso) => hhmm(Date.parse(iso));

// El pase en vuelo que frena la ejecución grande, o null; `note` es lo que se dice aunque no frene (un pase de más de una
// hora, o no haber podido mirar). Un pase cuyo Workflow ya terminó no frena aunque nadie haya anotado su resultado: el
// mismo criterio que el turno entre pases (coordination.js passOccupiesMachine). Se carga acá y no al cargar el módulo:
// coordination.js ya carga éste.
function passHolder({ home, env, now, sid }) {
  let r;
  try { r = require('./coordination.js').heavyPassesInFlight({ home, env, now, sessionId: sid, includeOwn: true }); } catch (e) {
    return { pass: null, passes: [], failed: e, note: `no pude ver si hay un pase en vuelo: ${oneLine(e.message)}` };
  }
  // un pase cuya sesión no se sabe si vive (no se pudo leer todo) no frena: no poder mirar no frena, pero se dice
  const pass = r.passes.find((p) => !p.stale && !p.uncertain) || null;
  const stale = r.passes.filter((p) => p.stale);
  const unsure = r.passes.filter((p) => !p.stale && p.uncertain);
  const notes = [];
  if (r.problems.length) notes.push(`no pude ver si hay un pase en vuelo: ${oneLine(r.problems.join(' · '))}`);
  if (unsure.length) notes.push(`no sé si vive la sesión del pase de ${unsure.map((p) => `la ${oneLine(p.storyId) || 'sin story'} (${oneLine(p.session)})`).join(' · ')}: no frena`);
  if (!pass && stale.length) notes.push(`hay un pase adversarial anotado hace más de una hora (de tres, con su sesión viva) (${stale.map((p) => `la ${oneLine(p.storyId) || 'sin story'}, ${oneLine(p.session)}`).join(' · ')}): puede estar terminado o colgado, así que no frena`);
  return { pass, passes: r.passes, failed: null, note: notes.length ? notes.join('; ') : null };
}

/**
 * El segundo lugar al lado de la reserva `reserve` de otra sesión (T-1015): `{ open, why, mem, floor }`. El dueño decidió
 * el 12/12 dos trabajos pesados a la vez por máquina con la memoria libre en el piso o arriba (`secondTurnFloor`, 40 % de
 * fábrica): la reserva ocupa un lugar, y la coordinadora da el otro con el «arrancá» (`grant`). La reserva para un pase
 * cuenta como una ejecución grande mientras su pase no está en vuelo (T-1217): su dueña
 * todavía corre sus pruebas, y la máquina no queda con una sola cosa. Cuando la dueña lanza el pase con una ejecución
 * grande ajena corriendo, el freno del pase la hace esperar (agile-pass-turn.js). No se da: con un pase en vuelo, o sin
 * poder mirar si lo hay (una ejecución grande no va al lado de un pase; el segundo pase va con el pase extra), con dos
 * trabajos ya corriendo (la reserva cuenta uno, y la ejecución grande de su dueña es la de la reserva), sin poder medir
 * la memoria (es un extra) o con la memoria debajo del piso: ahí sigue de a uno, como siempre. `running` son las
 * ejecuciones grandes que corren, si quien llama ya las leyó; `passInFlight`, el pase en vuelo, si quien llama ya lo miró
 * (null = ninguno).
 */
/**
 * ¿La reserva `r` para un pase deja una ejecución grande a su lado? Por qué no, o null (no es para un pase, o su pase no
 * arrancó). No la deja: el pase ya se lanzó con la herramienta, que no deja marcador (el freno del pase marca la reserva al
 * dejarlo pasar, `markReserveLaunched`); es el pase propio de la coordinadora (sin --to, o con --to a ella misma), que no
 * pasa por el freno del pase y no esperaría a la ejecución de al lado; está en vuelo, o no se pudo mirar. `passInFlight`, el
 * pase en vuelo si quien llama ya lo miró (null = ninguno).
 */
function passReserveBlocks({ home, env, now, reserve: r, passInFlight }) {
  if (!r || !PARA_UN_PASE.test(String(r.what || ''))) return null;
  if (r.launchedAt) return 'la reserva es para un pase que ya se lanzó, y una ejecución grande no va al lado de un pase (un segundo pase va con el pase extra: heavy-turn.js extra-pass)';
  if (!r.to || reserveRelation(r, r.to) === 'for' && reserveRelation(r, r.sid) === 'for') return 'la reserva es para un pase de la coordinadora, que no espera a una ejecución grande al lado';
  let p = passInFlight === undefined ? null : { pass: passInFlight, failed: null };
  if (!p) p = passHolder({ home, env, now, sid: reserveOwner(r) });
  if (p.failed) return `la reserva es para un pase y no pude ver si ya está en vuelo (${oneLine(p.failed.message)}): una ejecución grande no va al lado de un pase`;
  if (p.pass) return 'la reserva es para un pase que ya está en vuelo, y una ejecución grande no va al lado de un pase (un segundo pase va con el pase extra: heavy-turn.js extra-pass)';
  return null;
}

function besideReserve({ home, env, arnes, now = Date.now(), reserve: r, readMemory = freeMemory, running = null, passInFlight, to = null }) {
  const floor = secondTurnFloor({ home, env, arnes });
  if (floor.problem) process.stderr.write(`heavy-turn: ${floor.problem}: uso el piso de fábrica, ${floor.value} %\n`);
  const base = { open: false, why: null, mem: null, floor };
  const passWhy = passReserveBlocks({ home, env, now, reserve: r, passInFlight });
  if (passWhy) return { ...base, why: passWhy };
  const owner = reserveOwner(r);
  const foreign = (running || holders({ home, now })).filter((t) => !(t.sid && t.sid === owner));
  // un portón anotado de otra sesión también ocupa el lugar; el de la dueña es de la reserva, y el de quien recibe el
  // lugar (`to`), de lo que va a correr (T-1773)
  const gates = gatesRead({ home, now }).filter((g) => !(g.sid && (g.sid === owner || g.sid === to)));
  // la reserva ocupa un lugar del tope
  const limit = limitOf({ home, env, arnes });
  if (limit === 1) return { ...base, why: 'va una ejecución grande por vez en esta máquina, y la reserva ya ocupa el lugar' };
  if (foreign.length + gates.length + 1 >= limit) return { ...base, why: `ya hay ${limit === 2 ? 'dos' : limit} trabajos pesados: la reserva y ${[...foreign.map(describe), ...gates.map(describeGate)].join(' y ')}` };
  let mem;
  try { mem = readMemory() || { pct: null, why: 'sin motivo' }; } catch (e) { mem = { pct: null, why: oneLine(e.message) }; }
  if (mem.pct == null) return { ...base, mem, why: `no pude medir la memoria libre (${oneLine(mem.why) || 'sin motivo'}), y sin medirla no se da el segundo lugar` };
  if (mem.pct < floor.value) return { ...base, mem, why: `la memoria libre está en ${mem.pct} % (${floorText(floor)})` };
  return { ...base, open: true, mem };
}

/**
 * ¿Entra ahora una ejecución grande más? La única pregunta del lugar, la de take y la de grant (T-2192): van dos como
 * mucho, y la segunda con la memoria libre en el piso o arriba. `taken` son los lugares que cuentan: lo que corre y, para
 * grant, los «arrancá» de un uso sin tomar de otras sesiones. `mem`, la memoria si quien llama ya la midió. Con `auto` (el
 * que da owner-wait solo), la segunda va además con la primera tomada hace SECOND_AUTO_MS y la carga (`load`) en
 * AUTO_LOAD_PER_CORE por núcleo o menos. `{ ok, code, why, until, mem, floor }`: `code` es 'full', 'memory' o 'settle', y
 * `until`, la hora en que se libera lo que frena, si se sabe.
 */
function fits({ home, env, arnes, now = Date.now(), taken, readMemory = freeMemory, mem = null, auto = false, load = () => require('os').loadavg()[0] }) {
  const ends = taken.map((t) => t.until);
  const limit = limitOf({ home, env, arnes });
  if (taken.length >= limit) return { ok: false, code: 'full', why: `${placesText(limit)} ${limit === 1 ? 'está ocupado' : 'están ocupados'}: ${taken.map(describe).join(' y ')}`, until: ends.every(Number.isFinite) ? Math.min(...ends) : null };
  if (!taken.length) return { ok: true, code: null, mem: null, floor: null };
  // la más nueva de las que corren: con `auto`, la siguiente va recién cuando ella lleva SECOND_AUTO_MS
  const t = [...taken].sort(byAge)[taken.length - 1];
  if (auto && !(now - Number(t.at) >= SECOND_AUTO_MS)) return { ok: false, code: 'settle', why: `${describe(t)} todavía no lleva ${SECOND_AUTO_MS / 60000} min`, until: Number(t.at) + SECOND_AUTO_MS };
  const cores = require('os').cpus().length || 1;
  if (auto && !(load() <= AUTO_LOAD_PER_CORE * cores)) return { ok: false, code: 'settle', why: `la carga de la máquina pasa de ${AUTO_LOAD_PER_CORE} por núcleo`, until: null };
  const floor = secondTurnFloor({ home, env, arnes });
  if (floor.problem) process.stderr.write(`heavy-turn: ${floor.problem}: uso el piso de fábrica, ${floor.value} %\n`);
  let m = mem;
  if (!m) { try { m = readMemory() || { pct: null, why: 'sin motivo' }; } catch (e) { m = { pct: null, why: oneLine(e.message) }; } }
  if (m.pct == null) return { ok: false, code: 'memory', mem: m, floor, why: `corre ${describe(t)} y no pude medir la memoria libre (${oneLine(m.why) || 'sin motivo'}); sin medirla no se da el segundo lugar` };
  if (m.pct < floor.value) return { ok: false, code: 'memory', mem: m, floor, why: `corre ${describe(t)} y la memoria libre está en ${m.pct} % (${floorText(floor)})`, until: null };
  return { ok: true, code: null, mem: m, floor };
}

/**
 * La regla del segundo turno, una sola para el aviso de la coordinadora y las puertas (T-1176): con una ejecución grande
 * corriendo, el otro lugar es sólo para otra ejecución grande de pruebas. Lo que espera un pase o un Workflow (`pass`, o un
 * `what` que lo dice) no entra: un pase no va al lado de una ejecución grande, y la reserva que lo lanza no se pone
 * mientras una corre. El 14/12 el aviso mandaba reservar el segundo turno para el Workflow de una sesión y `reserve` lo
 * negaba. Devuelve por qué no entra, o null si lo que espera es una ejecución grande.
 */
function secondTurnBlocked({ what, pass = false } = {}) {
  return pass || PARA_UN_PASE.test(String(what || '')) ? 'un pase no va al lado de una ejecución grande' : null;
}

/**
 * Las otras sesiones que esperan en la fila del turno, de la más vieja a la más nueva: las que un `take` frenó
 * (`suite-waits/`) y las que declararon la espera de turno con su nota (`marker.js doing --waiting-for … --kind turno`,
 * `isTurnWait`), como en la fila de la coordinadora. Vivas, sin una ejecución grande corriendo y sin un «arrancá» suyo que
 * dejaron vencer (esas pasan detrás). `[{ sid, session, what, at }]`. Lo que no se puede leer no cuenta. No mira si la
 * sesión trabajó después de anotarse (eso lo pregunta la coordinadora): quien frena por ella queda en la fila, y la
 * coordinadora le da el «arrancá».
 */
function queueAhead(home, sid, now, { includeSelf = false } = {}) {
  const list = (dir) => { try { return fs.readdirSync(dir).filter((n) => n.endsWith('.json')); } catch { return []; } };
  let running = new Set();
  try { running = runningSids({ state: stateDir(home), now }); } catch { /* sin el registro, cuenta la espera */ }
  const written = grantsWritten({ home, now });
  const found = new Map();
  const add = (wsid, what, at) => {
    if (!wsid || (!includeSelf && String(wsid) === String(sid)) || !Number.isFinite(at) || now - at >= TURN_MAX_MS) return;
    // la hora más vieja ordena y se muestra; la más nueva dice si volvió a pedir después de un «arrancá» vencido
    const prev = found.get(String(wsid));
    if (!prev) found.set(String(wsid), { sid: String(wsid), what: oneLine(what), at, last: at });
    else found.set(String(wsid), { ...prev, ...(at < prev.at ? { at, what: oneLine(what) } : {}), last: Math.max(prev.last, at) });
  };
  for (const n of list(waitsDir(home))) {
    const w = readTurn(path.join(waitsDir(home), n));
    if (w) add(w.sid, w.what, w.at);
  }
  const doing = path.join(stateDir(home), 'doing');
  for (const n of list(doing)) {
    const note = readTurn(path.join(doing, n));
    if (isTurnWait(note)) add(n.slice(0, -5), note.waitingFor, Date.parse(note.waitingSince || note.at));
  }
  const out = [];
  for (const w of found.values()) {
    if (running.has(w.sid) || !sessionAlive(home, w.sid)) continue;
    const g = written.find((x) => grantRelation(x, w.sid) === 'for');
    if (grantLapsedUntaken(g) && w.last <= g.at) continue;
    out.push({ sid: w.sid, what: w.what, at: w.at, session: sessionName(home, w.sid) });
  }
  return out.sort((a, b) => a.at - b.at);
}
// con qué deja de ocupar el turno un pase. El que no es de una historia puede ser el de un relevo (`relayPassStarted`), y su
// resultado no lo suelta
const passEnds = (p) => `anote el resultado${p.storyId ? '' : ' o, si lo lanzó en un relevo y ya terminó, lo suelte (heavy-turn.js release --reserve)'}`;
const queueText = (q) => `${q.length === 1 ? 'espera' : 'esperan'} ${q.map((w) => `${oneLine(w.session)} (desde las ${hhmm(w.at)})`).join(', ')}`;

/**
 * ¿Rige el modo suspendido del perfil del equipo (scripts/lib/suspension.js) en el repo desde donde se corre? `{ hasta }`
 * o null. Lo anota como freno salteado. Sólo con la casa real: una casa de prueba no lee la suspensión del perfil
 * instalado, que haría que las pruebas del turno dependan de la fecha. Nunca tira.
 */
function suspendedHere({ home, env, arnes, now, note = true, cwd, detail } = {}) {
  try {
    if (path.resolve(home || '') !== path.resolve(require('os').homedir())) return null;
    const S = require(path.join(__dirname, '..', 'lib', 'who-signs.js')).modo;
    const r = S.rigeAqui({ env, home, arnes, ahora: new Date(now || Date.now()), ...(cwd ? { cwd } : {}) });
    if (r && note) S.anotarSalteado({ freno: 'turno-pesado', home, ...(cwd ? { cwd } : {}), ...(detail ? { detalle: detail } : {}) });
    return r;
  } catch (_) { return null; }
}

/**
 * Un pase en un repo con el modo suspendido (T-1304, decisión del dueño del 15/12): no pide turno ni reserva; el único
 * límite es el piso de memoria del pase (`passWaitFloor`). null si la suspensión no rige ahí; si rige, `{ hasta, ok, pct,
 * floor, message }`: ok false sólo con la memoria libre medida debajo del piso (sin poder medirla, lanza, como el pase
 * extra). Nunca tira.
 */
function suspendedPass({ home = require('os').homedir(), env = process.env, arnes, now = Date.now(), cwd, readMemory = freeMemory, suspended = suspendedHere } = {}) {
  let susp = null;
  try { susp = suspended({ home, env, arnes, now, cwd, detail: 'pase' }); } catch (_) { susp = null; }
  if (!susp) return null;
  let mem = null;
  try { mem = readMemory(); } catch (_) { mem = null; }
  let floor;
  try { floor = passWaitFloor({ home, env, arnes }); } catch (_) { floor = PASS_WAIT_FREE_PCT; }
  const pct = mem && mem.pct != null ? mem.pct : null;
  if (pct != null && pct < floor) {
    return { hasta: susp.hasta, ok: false, pct, floor,
      message: `Modo suspendido hasta el ${susp.hasta} en este repo: el pase no pide turno, pero la memoria libre está en ${pct} % y con menos de ${floor} % espera, para no dejar la máquina sin memoria. Lanzalo cuando suba (termina otro pase o se cierra algo).` };
  }
  return { hasta: susp.hasta, ok: true, pct, floor, message: null };
}

/**
 * Toma un lugar del turno para `pid`. `{ ok, taken, message, note }`: ok false = no hay lugar (dos corriendo, una y la
 * memoria debajo del piso o sin medir, o un pase en vuelo), y el mensaje dice por qué y quién corre; `note` es lo que hay
 * que decir aunque se haya tomado (también va a la salida de errores). `readMemory` mide la memoria libre (`freeMemory`).
 */
function take({ home = require('os').homedir(), env = process.env, arnes, pid = process.pid, what, now = Date.now(), readMemory = freeMemory, queue = true, enqueue = true, suspended = suspendedHere } = {}) {
  const role = coordinator({ home, env, arnes });
  if (!role) return { ok: true, taken: false, message: null };
  // el modo suspendido del perfil en el repo desde donde se corre (T-1295): las pruebas no piden turno. Un pase tampoco
  // (T-1304): su único límite es el piso de memoria del pase
  if (PARA_UN_PASE.test(String(what || ''))) {
    const sp = suspendedPass({ home, env, arnes, now, readMemory, suspended });
    if (sp && !sp.ok) return { ok: false, taken: false, message: sp.message, suspended: sp.hasta };
    if (sp) {
      process.stderr.write(`heavy-turn: modo suspendido hasta el ${sp.hasta} en este repo: el pase corre sin turno (approvals.suspended_until del perfil del equipo)\n`);
      return { ok: true, taken: false, message: null, suspended: sp.hasta };
    }
  }
  const susp = PARA_UN_PASE.test(String(what || '')) ? null : suspended({ home, env, arnes, now });
  if (susp) {
    process.stderr.write(`heavy-turn: modo suspendido hasta el ${susp.hasta} en este repo: corre sin turno (approvals.suspended_until del perfil del equipo)\n`);
    return { ok: true, taken: false, message: null, suspended: susp.hasta };
  }
  const sid = env.CLAUDE_CODE_SESSION_ID || env.CODEX_SESSION_ID || null;
  // La fila del «arrancá» vale sólo con una coordinadora designada y viva, que es quien lo da: con el turno prendido a
  // mano (TYCON_SUITE_TURN=1) y nadie designado, un portón anotado quedaría frenado sin nadie que lo destrabe.
  const lined = queue && Boolean(sid) && designatedAlive(home);
  if (relayGap({ home, env, arnes })) process.stderr.write('heavy-turn: la coordinadora designada se cerró (relevo): pido el turno igual, sin fila, hasta que haya una nueva\n');
  // todo «no» a un portón lo anota en la fila: desde ahí, el turno libre lo toma con el «arrancá» de la coordinadora
  // con `enqueue: false` (las pruebas de lo tocado del empuje) respeta la fila y el «arrancá», pero su «no» no la anota:
  // el empuje sale igual y nadie va a esperar el «arrancá»
  // la que tiene el turno de sesión no va a la fila: sus tandas no esperan el «arrancá»
  const refuse = (r) => { if (lined && enqueue && !(view.grantIs === 'for' && view.grant.wide)) noteWait(home, sid, what, now); return r; };
  if (lined) renoteAfterLapsedGrant({ home, sid, what, now, enqueue });
  const view = turnView({ home, env, now, sid });
  const { pass } = view;
  // el lugar guardado que venció sin usarse se dice una vez y se saca (T-1123)
  const note = [view.passNote, lapsedHolds(home, now)].filter(Boolean).join('; ') || null;
  if (note) process.stderr.write(`heavy-turn: ${note}\n`);
  if (view.reserveNote) process.stderr.write(`heavy-turn: ${view.reserveNote}\n`);
  if (pass) {
    return refuse({ ok: false, taken: false, note, holder: { kind: 'pass', storyId: pass.storyId, session: pass.session, since: pass.since },
      message: `Hay un pase adversarial en vuelo en esta máquina: pase adversarial de la ${oneLine(pass.storyId) || 'sin story'} (${oneLine(pass.session)}, desde las ${hhmmIso(pass.since)}). Va una tarea pesada por vez (guides/coordination.md, «Lo pesado, con turno»): esperá que su sesión ${passEnds(pass)}, o pedile turno a la ${role}.` });
  }
  // el lugar que esta sesión guardó para su paso siguiente (T-1123) es suyo: no mira la reserva, el «arrancá» ni la
  // memoria, porque nunca dejó de ocupar ese lugar. La suite rápida (`queue: false`) no lo gasta: es del paso guardado.
  // Un pase no entra por ahí: no va al lado de una ejecución grande, y va con la reserva
  const held = queue && sid ? heldPlace(home, sid, now) : null;
  if (held && PARA_UN_PASE.test(String(what || ''))) {
    return refuse({ ok: false, taken: false, note, holder: held.turn,
      message: `El lugar que guardaste es para «${oneLine(held.turn.what)}», no para un pase: un pase no ocupa un lugar del turno ni va al lado de una ejecución grande. Soltalo (heavy-turn.js release --held) y pedile a la ${role} la reserva para el pase (heavy-turn.js reserve --for "${oneLine(what)}" --to ${sid}).` });
  }
  if (held) {
    const claimed = underLock(held.file, () => {
      const t = readTurn(held.file);
      if (!(t && t.hold && t.sid === sid && inForce(t, Date.now()))) return false;
      writeWhole(held.file, { pid, sid, session: sessionName(home, sid), what: oneLine(what) || 'ejecución grande', at: now, fromHold: true });
      return true;
    });
    if (claimed.value) {
      clearWait(home, sid);
      if (lined) dropWait(home, sid);
      process.stderr.write(`heavy-turn: paso siguiente: uso el lugar que esta sesión guardó para «${oneLine(held.turn.what)}»\n`);
      return { ok: true, taken: true, message: null, note };
    }
  }
  const reserved = view.reserve;
  // la reserva con `--to` es de esa sesión: la toma ella como la toma la coordinadora, sin «arrancá» aparte
  const mineReserve = view.reserveIs === 'for';
  // el «arrancá» de sesión (T-1255): cada tanda de esta sesión toma un lugar libre sin mirar la fila. Se mira en la vuelta
  // de abajo, con lo que corre ahora y la memoria (`fits`): no gasta el «arrancá»
  const mineWide = view.grantIs === 'for' && Boolean(view.grant && view.grant.wide);
  // el segundo lugar al lado de la reserva de otra sesión (T-1015): lo da la coordinadora con el «arrancá» (`grant`), y
  // al tomarlo se vuelve a mirar que haya lugar y memoria (`besideReserve`)
  const besideRsv = !mineWide && view.reserveIs === 'other' && view.grantIs === 'for' && Boolean(view.grant && view.grant.second);
  // frena la de otra sesión: la que puso esta sesión (para ella o para otra) no la frena
  if (view.reserveIs === 'other' && !besideRsv && !mineWide) {
    return refuse({ ok: false, taken: false, note, holder: { kind: 'reserve', ...reserved },
      message: `El turno de tarea pesada está ${describeReserve(home, reserved)}: esperá que lo suelte, o pedile turno a la ${role} (guides/coordination.md, «Lo pesado, con turno»).` });
  }
  // el pase extra de otra sesión frena como una reserva: su pase puede estar arrancando (T-977)
  const extraOther = view.extras.find((e) => e.rel === 'other');
  if (extraOther) {
    return refuse({ ok: false, taken: false, note, holder: { kind: 'extra', ...extraOther },
      message: `Hay un ${describeExtra(home, extraOther)}: una ejecución grande no va al lado de un pase. Esperá que se suelte, o pedile turno a la ${role} (guides/coordination.md, «Lo pesado, con turno»).` });
  }
  // el «arrancá»: quien ya está en la fila toma el turno sólo con el suyo; quien no, no toma el que se le dio a otra
  const mineGrant = view.grantIs === 'for';
  // el «arrancá» de un uso de otra sesión, el más nuevo: el de sesión de otra no se le adelanta a nadie
  const grant = mineGrant ? null : grantsInForce({ home, now }).filter((g) => !g.wide && grantRelation(g, sid) !== 'for').pop() || null;
  const waited = lined ? readWait(home, sid, now) : null;
  const notYours = waited && !mineGrant && !mineReserve
    ? `Esperá el «arrancá» de la ${role}: anotaste que esperabas turno a las ${hhmm(waited.at)}, y con coordinadora el turno libre no se toma solo. Avisale que estás lista; ella lo da con heavy-turn.js grant --to ${sid}.`
    : !waited && grant && !mineReserve
      ? `La ${role} le dio el «arrancá» a ${sessionName(home, grant.to)} a las ${hhmm(grant.at)}: el turno es suyo hasta que lo tome o venza (${GRANT_MS / 60000} min). Esperá, o pedile turno a la ${role}.`
      : null;
  // quien no está en la fila ni tiene «arrancá» o reserva no se adelanta a las que esperan: el turno que se libera es de la
  // primera de la fila (el 14/12 una sesión encadenó otra tanda con otra esperando desde hacía media hora, T-1176)
  // la coordinadora no: ella reparte el turno
  const ahead = lined && !waited && !grant && !mineGrant && !mineReserve && coordinatorSession({ home, env, arnes, sid }).why ? queueAhead(home, sid, now) : [];
  const queued = ahead.length
    ? `En la fila ${queueText(ahead)}: el turno que se libera es para la fila, y lo da la ${role} con el «arrancá».${enqueue ? ' Quedaste anotada detrás; avisale que estás lista.' : ''}`
    : null;
  const files = slotFiles(home);
  fs.mkdirSync(path.dirname(files[0]), { recursive: true });
  // el lugar tomado al lado de una reserva queda marcado: la dueña de la reserva toma el suyo sin mirar la memoria
  const mine = { pid, sid, session: sessionName(home, sid), what: oneLine(what) || 'ejecución grande', at: now, ...(besideRsv ? { second: true, beside: reserveOwner(reserved) } : {}) };
  // quien no es un portón (la suite rápida) no toca la espera de su sesión: es la del portón que todavía espera
  const taken = () => {
    if (queue) clearWait(home, sid);
    // el «arrancá» de sesión sirve para la tanda siguiente: no se gasta (T-1255)
    if (lined) { dropWait(home, sid); if (mineGrant && !mineWide) dropGrant(home, sid); }
    return { ok: true, taken: true, message: null, note };
  };
  const wait = `esperá que termine, o pedile turno a la ${role} (guides/coordination.md, «Lo pesado, con turno»)`;
  // el lugar guardado (T-1123) no tiene proceso que se cuelgue: vence solo, o lo suelta su sesión
  const unstick = (ts) => ts.map((t) => (t.hold
    ? `El lugar guardado de ${oneLine(t.session) || 'una sesión'} vence solo a las ${hhmm(t.until)}, o lo suelta su sesión con heavy-turn.js release --held.`
    : `Si quedó colgada, se destraba con heavy-turn.js release --process ${Number(t.pid)}.`)).join(' ');
  let mem = null;
  // unos pocos intentos: entre contar, sacar un lugar vencido y publicar el propio puede entrar otro
  for (let i = 0; i < 20; i += 1) {
    if (i) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    const slots = files.map((f) => readSlot(f));
    // el turno de sesión de otra que está entre tandas no ocupa lugar (T-2192): toma uno al correr cada tanda
    const running = slots.filter((s) => inForce(s.turn, now)).map((s) => s.turn).sort(byAge);
    // quien ya tiene un lugar no es otra ejecución: no mide ni ocupa el otro
    if (running.some((t) => !t.hold && Number(t.pid) === pid)) return taken();
    if (mineWide) {
      // el lugar de esta sesión es uno: con una tanda suya corriendo, la otra espera
      const own = running.filter((t) => t.sid === sid && !t.hold);
      if (own.length) return refuse({ ok: false, taken: false, note, holder: own[0], holders: running, message: `Tu turno de sesión es un lugar, y ya lo usa ${own.map(describe).join(' y ')}: ${wait.replace('que termine', 'que termine esa tanda')}.` });
      // al lado de la reserva de un pase que ya se lanzó (o que no espera), la tanda no va
      const passWhy = view.reserveIs === 'other' ? passReserveBlocks({ home, env, now, reserve: reserved, passInFlight: null }) : null;
      if (passWhy) return refuse({ ok: false, taken: false, note, holder: { kind: 'reserve', ...reserved }, message: `Tenés el turno de sesión, pero el turno está ${describeReserve(home, reserved)}: ${passWhy}. ${wait.replace('que termine', 'que se suelte la reserva')}.` });
      // la reserva de otra sesión ocupa un lugar, salvo que lo que corre sea de su dueña (es el suyo)
      const foreign = running.filter((t) => t.sid !== sid);
      const rsv = view.reserveIs === 'other' && !foreign.some((t) => t.sid && t.sid === reserveOwner(reserved)) ? [{ session: reserveWho(home, reserved), what: `reserva para «${oneLine(reserved.what)}»`, at: reserved.at }] : [];
      // el «arrancá» sin tomar de otra también ocupa un lugar: owner-wait se lo dio con la misma pregunta
      const f = fits({ home, env, arnes, now, taken: [...foreign, ...rsv, ...pendingGrants(home, now, sid)], readMemory });
      if (!f.ok) return refuse({ ok: false, taken: false, note, holder: foreign[0] || null, holders: running, message: `Tenés el turno de sesión, pero ${f.why}. ${wait.replace('que termine', 'que termine una')}. ${unstick(foreign)}` });
      const free = slots.slice(0, limitOf({ home, env, arnes })).find((sl) => !inForce(sl.turn, now) && !sl.unreadable);
      if (!free) return refuse({ ok: false, taken: false, note, message: `Tenés el turno de sesión, pero no encontré un lugar del turno que se pueda escribir: ${wait}.` });
      evict(free.file, now);
      if (publish(free.file, mine)) {
        process.stderr.write(`heavy-turn: turno de sesión: esta tanda usa tu lugar (vale hasta las ${hhmm(grantEnds(view.grant))})\n`);
        return taken();
      }
      continue;
    }
    // al lado de la reserva, la reserva ocupa un lugar: se mira de nuevo, con lo que corre ahora, si queda el otro
    if (besideRsv) {
      const b = besideReserve({ home, env, arnes, now, reserve: reserved, readMemory, running, to: sid });
      // la memoria debajo del piso (o sin medir) no la dejó: el «arrancá» queda marcado, como en el segundo lugar de abajo
      if (!b.open && mineGrant && lined && b.mem && (b.mem.pct == null || b.mem.pct < b.floor.value)) markGrantMemoryBlocked(home, sid, now);
      if (!b.open && b.mem && b.mem.pct != null) noteMemoryDip(home, now, b.mem.pct, b.floor.value);
      if (!b.open) return refuse({ ok: false, taken: false, note, holder: { kind: 'reserve', ...reserved }, message: `El turno de tarea pesada está ${describeReserve(home, reserved)}, y el segundo lugar que te dio la ${role} ya no está: ${b.why}. ${wait.replace('que termine', 'que se suelte la reserva')}.` });
      // la memoria ya se midió: la ejecución de la dueña, si corre, no la vuelve a medir
      mem = b.mem;
      if (running.length === 0) {
        // como con el turno libre: los lugares vencidos se sacan antes de publicar el primero
        for (const sl of slots) evict(sl.file, now);
        if (publish(files[0], mine)) {
          process.stderr.write(`heavy-turn: segundo lugar, al lado de la reserva de ${reserveWho(home, reserved)}: memoria libre ${b.mem.pct} %, ${floorText(b.floor)}\n`);
          return taken();
        }
        continue;
      }
    }
    // el tope de la máquina (decisión 134): se escriben sólo sus primeros lugares; lo que corre se cuenta en todos
    const limit = limitOf({ home, env, arnes });
    if (running.length >= limit) {
      const many = running.length === 1 ? 'Ya corre una ejecución grande' : `Ya corren ${running.length === 2 ? 'dos' : running.length} ejecuciones grandes`;
      const most = limit === 1 ? 'Va una por vez' : `Van ${limit === 2 ? 'dos' : limit} como mucho`;
      return refuse({ ok: false, taken: false, note, holder: running[0], holders: running,
        message: `${many} de pruebas en esta máquina: ${running.map(describe).join(' y ')}. ${most}: ${wait.replace('que termine', 'que termine una')}. ${unstick(running)}` });
    }
    if (running.length >= 1) {
      const [t] = running;
      const one = running.length === 1;
      const head = one ? `Ya corre una ejecución grande de pruebas en esta máquina: ${describe(t)}.` : `Ya corren ${running.length} ejecuciones grandes de pruebas en esta máquina: ${running.map(describe).join(' y ')}.`;
      const next = one ? 'La segunda' : 'La siguiente';
      const turnName = one ? 'el segundo turno' : 'otro turno';
      const second = (why) => refuse({ ok: false, taken: false, note, holder: t, holders: running, message: `${head} ${why}: ${wait}. ${unstick(running)}` });
      const other = slots.slice(0, limit).find((s) => !(s.turn && inForce(s.turn, now)));
      if (!other) return second(`No encontré un lugar libre entre los ${limit} del tope, así que no doy ${turnName}`);
      // un lugar que no se lee puede ser de alguien que corre: el segundo no se da a ciegas
      if (other.unreadable) return second(`El otro lugar del turno (${oneLine(path.basename(other.file))}) no se puede leer, así que no doy ${turnName}`);
      // la que corre es el segundo lugar dado al lado de esta reserva: el lugar de la reserva es suyo, sin medir la memoria.
      // Es suya con `--to` o, la de la coordinadora para lo suyo, sin él; el de otra reserva anterior no cuenta
      const besideThis = running.find((x) => x.second && reserved && x.beside === reserveOwner(reserved));
      if (besideThis && (mineReserve || view.reserveIs === 'own')) {
        evict(other.file, now);
        if (publish(other.file, mine)) return taken();
        continue;
      }
      // la misma pregunta que grant (T-2192)
      const room = fits({ home, env, arnes, now, taken: running, readMemory, mem });
      ({ mem } = room);
      const { floor } = room;
      if (!room.ok) {
        if (mineGrant && lined) markGrantMemoryBlocked(home, sid, now);
        if (mem.pct != null) noteMemoryDip(home, now, mem.pct, floor.value);
        if (mem.pct == null) return second(`${next} no arranca: no pude medir la memoria libre: ${oneLine(mem.why) || 'sin motivo'}; sin medirla no se da ${turnName}`);
        return second(`${next} corre con la memoria libre en el piso o arriba, y está en ${mem.pct} % (${floorText(floor)})`);
      }
      if (notYours || queued) return refuse({ ok: false, taken: false, note, holder: t, holders: running, message: `${head} Hay lugar para ${one ? 'una segunda' : 'otra'}, pero: ${notYours || queued}` });
      evict(other.file, now);
      if (publish(other.file, mine)) {
        process.stderr.write(`heavy-turn: ${one ? 'segunda ejecución grande' : `ejecución grande número ${running.length + 1}`}: memoria libre ${mem.pct} %, ${floorText(floor)}\n`);
        return taken();
      }
      continue;
    }
    // ninguna corre: los lugares vencidos se sacan y se publica el primero, sólo ése. Quien pierde la publicación vuelve a
    // contar: si probara el otro lugar, quedaría segundo sin medir la memoria.
    if (notYours || queued) return refuse({ ok: false, taken: false, note, message: `El turno de las ejecuciones grandes está libre. ${notYours || queued}` });
    for (const s of slots) evict(s.file, now);
    if (publish(files[0], mine)) return taken();
  }
  return refuse({ ok: false, taken: false, message: `No pude tomar el turno de las ejecuciones grandes (${files[0]} vuelve a aparecer): no la corrí.` });
}

// ── El «arrancá» de la coordinadora, la fila de los portones que esperan y la reserva (guides/coordination.md) ──────
// Con coordinadora, un portón que recibió 77 queda anotado en `suite-waits/<sesión>.json` y toma el turno libre sólo con
// el «arrancá» (`suite-grant.json`) a su nombre: si no, el primero que reintenta se lo lleva encima de lo que la
// coordinadora ya lanzó. La reserva (`suite-reserve.json`) es el turno tomado a nombre de unos revisores o un pase, que no
// tienen proceso propio: su dueña es la sesión de la coordinadora y sus topes se cuentan desde `at`.
const GRANT_MS = 10 * 60000;
// El turno de sesión (T-1255): una tarea de horas en tandas, con un tope que la coordinadora renueva.
const WIDE_GRANT_MAX_H = 8;
const RESERVE_MS = 90 * 60000;
const coordDir = (home) => path.join(stateDir(home), 'coordination');
const waitsDir = (home) => path.join(coordDir(home), 'suite-waits');
const grantFile = (home) => path.join(coordDir(home), 'suite-grant.json');
const reserveFile = (home) => path.join(coordDir(home), 'suite-reserve.json');
const safeSid = (sid) => String(sid).replace(/[/\\]/g, '_');
// El archivo de la espera de `sid` en la fila. Además de `/` y `\`, los caracteres que Windows no deja en un nombre
// (`:*?"<>|`) van como `_`: con `:`, Windows no escribe el archivo que se pide. La espera anotada antes con el nombre de
// `safeSid` (`oldWaitFile`) se sigue leyendo y sacando.
const waitFile = (home, sid) => path.join(waitsDir(home), `${String(sid).replace(/[/\\:*?"<>|]/g, '_')}.json`);
const oldWaitFile = (home, sid) => path.join(waitsDir(home), `${safeSid(sid)}.json`);
const waitFileOf = (home, sid) => (fs.existsSync(waitFile(home, sid)) || !fs.existsSync(oldWaitFile(home, sid)) ? waitFile(home, sid) : oldWaitFile(home, sid));
const sessionAlive = (home, sid) => { const s = sid && sessionsBySid(path.join(claudeDir(home), 'sessions'), [], null).get(String(sid)); return Boolean(s && s.alive); };

// Entero y de una, como el turno: escrito directo, se vería vacío mientras se escribe. No usa writeAtomic: la oficina
// vigila coordination/ e ignora second-turn-dip.json y los temporales que terminan en `.tmp`; el de writeAtomic no termina
// así, y cada anotación con poca memoria dispararía una foto (T-1503).
function writeWhole(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try { fs.writeFileSync(tmp, JSON.stringify(value)); fs.renameSync(tmp, file); } finally { try { fs.unlinkSync(tmp); } catch { /* ya renombrado */ } }
}

/**
 * La espera anotada de `sid` (`{ sid, what, at }`), o null. Una de más de TURN_MAX_MS ya no cuenta, y se borra; con
 * `keep` (quien sólo lee, como la fila de la coordinadora) no se borra.
 */
function readWait(home, sid, now = Date.now(), { keep = false } = {}) {
  const file = waitFileOf(home, sid);
  const w = readTurn(file);
  if (!w) return null;
  if (!Number.isFinite(w.at) || now - w.at >= TURN_MAX_MS) {
    if (!keep) { try { fs.unlinkSync(file); } catch { /* otro la borró */ } }
    return null;
  }
  return w;
}
// Anotar no frena el 77: una espera que no se puede escribir se dice y el portón espera igual.
function noteWait(home, sid, what, now) {
  if (readWait(home, sid, now)) return;
  try { writeWhole(waitFile(home, sid), { sid, what: oneLine(what) || 'ejecución grande', at: now }); } catch (e) {
    process.stderr.write(`heavy-turn: no pude anotar la espera de esta sesión en la fila (${e.code || oneLine(e.message)})\n`);
  }
}
function dropWait(home, sid) {
  // con los dos nombres a la vez, se sacan los dos: la fila lee la carpeta entera y mostraría el que queda
  let saco = false;
  for (const f of new Set([waitFile(home, sid), oldWaitFile(home, sid)])) {
    try { fs.unlinkSync(f); saco = true; } catch { /* no estaba */ }
  }
  return saco;
}

// La espera anotada antes de un «arrancá» suyo que venció sin tomarse ya no la pone en la fila (coordination.js
// turnQueue): si vuelve a pedir, se anota de nuevo con la hora de ahora, detrás de las que esperan; con `enqueue` false,
// sólo se borra (T-1044).
function renoteAfterLapsedGrant({ home, sid, what, now, enqueue }) {
  const old = readWait(home, sid, now);
  const g = old ? lastGrant({ home, now, sid }) : null;
  if (!grantLapsedUntaken(g) || grantRelation(g, sid) !== 'for' || old.at > g.at) return;
  dropWait(home, sid);
  if (enqueue) noteWait(home, sid, what, now);
}

/**
 * Saca de la fila a una sesión que ya no va a correr: la propia (la de `env`), o con `session` otra, y eso sólo la
 * coordinadora. `{ ok, code, message }` (code 2 = no se puede).
 */
function leaveQueue({ home = require('os').homedir(), env = process.env, arnes, session } = {}) {
  const me = env.CLAUDE_CODE_SESSION_ID || env.CODEX_SESSION_ID || null;
  let sid = me;
  if (session !== undefined) {
    const found = resolveSession(home, session);
    sid = found.sid || String(session || '').trim();
    if (!sid) return { ok: false, code: 2, message: 'drop-wait: falta la sesión de --session' };
    if (sid !== me) {
      const { why } = coordinatorSession({ home, env, arnes, sid: me });
      if (why) return { ok: false, code: 2, message: `drop-wait: sólo la coordinadora saca de la fila a otra sesión (${why})` };
    }
  }
  if (!sid) return { ok: false, code: 2, message: 'drop-wait: no sé de qué sesión es la espera: pasá --session <sesión>' };
  const name = sessionName(home, sid);
  return { ok: true, code: 0, message: dropWait(home, sid) ? `espera de ${name} borrada de la fila` : `${name} no estaba en la fila` };
}

/**
 * Anotarse en la fila del turno sin correr nada (T-1458): la sesión que lo va a pedir (`ask`), o la coordinadora por la
 * sesión que se lo pidió por mensaje (`ask --to`). Un pedido que sólo va en un mensaje no deja nada en la fila, y al
 * liberarse el turno nadie se lo da. La espera queda en `suite-waits/`, como la de un `take` frenado: la fila de la
 * coordinadora la lee y el turno libre le llega con el «arrancá». Una espera ya anotada conserva su hora.
 * `{ ok, code, message }` (code 2 = no se puede).
 */
function joinQueue({ home = require('os').homedir(), env = process.env, arnes, to, what, now = Date.now() } = {}) {
  const me = env.CLAUDE_CODE_SESSION_ID || env.CODEX_SESSION_ID || null;
  const cmd = 'ask';
  const label = oneLine(what);
  if (!label) return { ok: false, code: 2, message: `${cmd}: falta --for "<qué va a correr>"` };
  let sid = me;
  if (to !== undefined) {
    const found = resolveSession(home, to);
    if (found.error) return { ok: false, code: 2, message: `ask: ${found.error}` };
    sid = found.sid;
    if (sid !== me) {
      const { why } = coordinatorSession({ home, env, arnes, sid: me });
      if (why) return { ok: false, code: 2, message: `ask: sólo la coordinadora anota en la fila a otra sesión (${why})` };
    }
  }
  if (!sid) return { ok: false, code: 2, message: `${cmd}: no sé de qué sesión es el pedido (falta la sesión en el entorno)` };
  const role = coordinator({ home, env, arnes });
  // sin coordinadora designada y viva no hay fila ni quien dé el «arrancá»: el turno se toma al correr
  if (!role || !designatedAlive(home)) return { ok: true, code: 0, queued: false, message: `${cmd}: en esta máquina no hay una coordinadora viva que dé el turno: no hay fila; lo pesado toma su turno al correr` };
  const name = sessionName(home, sid);
  let running = new Set();
  try { running = runningSids({ state: stateDir(home), now }); } catch { /* sin el registro, se anota igual */ }
  if (running.has(String(sid))) return { ok: true, code: 0, queued: false, message: `${cmd}: ${name} ya corre una ejecución grande: no espera el turno` };
  const g = grantInForce({ home, now, sid });
  if (g && grantRelation(g, sid) === 'for') return { ok: true, code: 0, queued: false, message: `${cmd}: ${name} ya tiene el «arrancá» de la ${role}: el turno es suyo, no hace falta anotarse` };
  const rv = reserveInForce({ home, now });
  if (rv && reserveRelation(rv, sid) === 'for') return { ok: true, code: 0, queued: false, message: `${cmd}: ${name} ya tiene el turno reservado a su nombre («${oneLine(rv.what)}»): no hace falta anotarse` };
  renoteAfterLapsedGrant({ home, sid, what: label, now, enqueue: true });
  noteWait(home, sid, label, now);
  const mine = readWait(home, sid, now, { keep: true });
  if (!mine) return { ok: false, code: 2, message: `${cmd}: no pude anotar a ${name} en la fila del turno` };
  let ahead = [];
  try { ahead = queueAhead(home, sid, now).filter((w) => w.at <= mine.at); } catch { /* sin la fila, se dice sólo la propia */ }
  const where = ahead.length ? `detrás de ${ahead.map((w) => `${oneLine(w.session)} (desde las ${hhmm(w.at)})`).join(', ')}` : 'primera';
  const next = sid === me ? `Cuando el turno quede libre, la ${role} te da el «arrancá»; si ya no lo vas a usar, salí con heavy-turn.js drop-wait.`
    : `Cuando el turno quede libre, le llega con el «arrancá» (heavy-turn.js grant --to ${sid}).`;
  return { ok: true, code: 0, queued: true, message: `${name} en la fila del turno desde las ${hhmm(mine.at)} («${oneLine(mine.what)}»), ${where}. ${next}` };
}

// Los «arrancá» escritos, uno por sesión (`{ grants: [{ to, by, at, second? }] }`): con dos turnos a la vez, la
// coordinadora da dos y ninguno pisa al otro (T-1183). El archivo de antes, con uno solo (`{ to, by, at }`), se lee igual.
function readGrants(home) {
  const g = readTurn(grantFile(home));
  if (!g || typeof g !== 'object') return [];
  const list = Array.isArray(g.grants) ? g.grants : [g];
  return list.filter((x) => x && x.to);
}
/** ¿El archivo de los «arrancá» está y no se puede leer? `readGrants` lo da por vacío: quien decide con la fila mira esto antes. */
const grantsUnreadable = ({ home = require('os').homedir() } = {}) => readSlot(grantFile(home)).unreadable;
// Hasta cuándo vale un «arrancá»: el de sesión (`wide`, T-1255) hasta su `until`; el de un uso, GRANT_MS desde que se dio.
const grantEnds = (g) => (g && g.wide ? Number(g.until) : Number(g && g.at) + GRANT_MS);
const grantLive = (home, g, now) => Number.isFinite(g.at) && Number.isFinite(grantEnds(g)) && now < grantEnds(g) && sessionAlive(home, g.to);
// El de `sid` si lo hay; si no, el más nuevo de la lista (`pick` elige entre ellos).
const grantFor = (list, sid) => (sid && list.find((x) => grantRelation(x, sid) === 'for')) || [...list].sort((a, b) => b.at - a.at)[0] || null;

/**
 * El «arrancá» vigente (`{ to, by, at }`): su sesión vive y no pasaron GRANT_MS. Con `sid`, el suyo si lo tiene; si no, el
 * más nuevo de los vigentes. Uno vencido queda escrito y no cuenta.
 */
function grantInForce({ home = require('os').homedir(), now = Date.now(), sid = null } = {}) {
  return grantFor(readGrants(home).filter((g) => grantLive(home, g, now)), sid);
}
/** Los «arrancá» vigentes, del más viejo al más nuevo. */
function grantsInForce({ home = require('os').homedir(), now = Date.now() } = {}) {
  return readGrants(home).filter((g) => grantLive(home, g, now)).sort((a, b) => a.at - b.at);
}
/**
 * Un «arrancá» escrito, vigente o no, para la fila: `{ to, by, at, inForce }` o null. Con `sid`, el suyo si lo tiene; si
 * no, el más nuevo de los vigentes y, sin vigentes, el más nuevo escrito.
 */
function lastGrant({ home = require('os').homedir(), now = Date.now(), sid = null } = {}) {
  const all = readGrants(home).map((g) => ({ ...g, inForce: grantLive(home, g, now) }));
  return (sid && all.find((g) => grantRelation(g, sid) === 'for')) || grantFor(all.filter((g) => g.inForce), null) || grantFor(all, null);
}
/** Todos los «arrancá» escritos, con `inForce` cada uno, del más viejo al más nuevo. */
function grantsWritten({ home = require('os').homedir(), now = Date.now() } = {}) {
  return readGrants(home).map((g) => ({ ...g, inForce: grantLive(home, g, now) })).sort((a, b) => a.at - b.at);
}
// Escribe la lista con `change` aplicado, bajo el candado: dos grant o un take y un grant a la vez no se pisan. Un
// «arrancá» de más de RESERVE_MS ya no lo mira nadie (ni la fila, que saca a quien dejó vencer el suyo) y se saca; el de
// sesión, RESERVE_MS después de su `until`.
function writeGrants(home, now, change) {
  const file = grantFile(home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const r = underLock(file, () => {
    const next = change(readGrants(home)).filter((g) => Number.isFinite(g.at) && now - (g.wide ? grantEnds(g) : g.at) < RESERVE_MS);
    // uno solo se escribe como antes (`{ to, by, at }`): una copia del arnés de antes lo sigue leyendo
    if (next.length === 1) writeWhole(file, next[0]);
    else if (next.length) writeWhole(file, { grants: next });
    else { try { fs.unlinkSync(file); } catch { /* no estaba */ } }
    return true;
  });
  if (!r.ran) throw new Error('no pude escribir el «arrancá»: el candado de su archivo no se soltó');
}
// Los «arrancá» de un uso vigentes de otras sesiones que `sid`, sin tomar: cada uno ocupa un lugar (T-2192).
const pendingGrants = (home, now, sid) => grantsInForce({ home, now }).filter((g) => !g.wide && grantRelation(g, sid) !== 'for')
  .map((g) => ({ session: sessionName(home, g.to), at: g.at, until: grantEnds(g), grant: true }));
function dropGrant(home, sid) {
  if (!readGrants(home).some((g) => grantRelation(g, sid) === 'for')) return;
  try { writeGrants(home, Date.now(), (list) => list.filter((g) => grantRelation(g, sid) !== 'for')); } catch (e) {
    process.stderr.write(`heavy-turn: ${oneLine(e.message)}\n`);
  }
}
// El «arrancá» de `sid` que la memoria no dejó tomar queda marcado (`memoryBlocked`, la hora del primer intento): al
// vencer no la saca de la fila, porque no lo dejó vencer ella. Si la memoria sube y baja cada vez que se lo dan, sacarla y
// anotarla atrás la dejaría esperando para siempre (modelo HeavyTurn.tla, T4)
function markGrantMemoryBlocked(home, sid, now) {
  if (!readGrants(home).some((g) => grantRelation(g, sid) === 'for' && !g.wide && !g.memoryBlocked)) return;
  try { writeGrants(home, now, (list) => list.map((g) => (grantRelation(g, sid) === 'for' && !g.wide && !g.memoryBlocked ? { ...g, memoryBlocked: now } : g))); } catch (e) {
    process.stderr.write(`heavy-turn: ${oneLine(e.message)}\n`);
  }
}
/** Anota que la memoria libre (`pct`) no llegó al piso del segundo lugar (`floor`). No poder anotar no frena nada. */
function noteMemoryDip(home, now, pct, floor) {
  if (!Number.isFinite(pct) || !Number.isFinite(floor) || !(pct < floor)) return;
  try { writeWhole(dipFile(home), { at: now, pct, floor }); } catch (e) { process.stderr.write(`heavy-turn: ${oneLine(e.message)}\n`); }
}
/**
 * La última baja de la memoria debajo del piso, si fue hace menos de MEMORY_SETTLE_MS: `{ at, pct, floor, until }`, o null.
 * Una ilegible o con la hora adelantada no cuenta: no cierra el segundo lugar sin una baja medida.
 */
function recentMemoryDip(home, now = Date.now()) {
  let d;
  try { d = JSON.parse(fs.readFileSync(dipFile(home), 'utf8')); } catch { return null; }
  if (!d || !Number.isFinite(d.at) || !Number.isFinite(d.pct) || d.at > now || now - d.at >= MEMORY_SETTLE_MS) return null;
  return { at: d.at, pct: d.pct, floor: Number.isFinite(d.floor) ? d.floor : null, until: d.at + MEMORY_SETTLE_MS };
}
const dipText = (d) => `a las ${hhmm(d.at)} la memoria libre no alcanzó para la segunda (${d.pct} %${d.floor == null ? '' : `, piso ${d.floor} %`}), y con una ejecución grande corriendo sube y baja`;
/** ¿El «arrancá» escrito `g` venció sin tomarse por su sesión? Ésos la sacan de la fila; el que frenó la memoria, no. */
const grantLapsedUntaken = (g) => Boolean(g) && !g.inForce && Number.isFinite(g.at) && !g.memoryBlocked;

// ¿Vive alguna sesión de la reserva? La que la puso o la sesión para la que es (`--to`): la de un pase vive con quien lo
// lanzó, aunque la coordinadora que la puso se cierre en un relevo (T-854). La que la coordinadora puso para lo suyo, sin
// `--to`, vive con ella: lo que lanzó se cierra con su sesión.
const reserveAlive = (home, r) => sessionAlive(home, r.sid) || Boolean(r.to && sessionAlive(home, r.to));

// Cuánto vale una reserva desde que se puso: RESERVE_MS; la de un pase ya lanzado, mientras viva la sesión del pase (la
// dueña de la reserva, no la coordinadora que la puso), hasta TURN_MAX_MS. El turno no sabe si el pase sigue corriendo, sólo si su sesión vive: con el tope de 90 min, un pase
// largo (de 967 pases medidos, 4 pasaron de 90 min) dejaba arrancar una ejecución grande a su lado (modelo HeavyTurn.tla,
// T3). Uno colgado con la sesión abierta frena hasta ese tope, o hasta release --reserve
const reserveSpan = (home, r) => (r.launchedAt && PARA_UN_PASE.test(String(r.what || '')) && sessionAlive(home, reserveOwner(r)) ? TURN_MAX_MS : RESERVE_MS);

/**
 * La reserva escrita, vista con las sesiones de hoy (@story-10.34): si el registro de retomadas dice que la sesión que la
 * puso, o aquella para la que es, se retomó con otro número, la reserva es de la última de esa cadena. No reescribe el
 * archivo. Una cadena ambigua (una sesión retomada por dos) o con un ciclo no se sigue, y queda dicho en `cadena`.
 */
function readReserve(home) {
  const r = readTurn(reserveFile(home));
  return r ? reserveToday(home, r) : r;
}
function reserveToday(home, r) {
  let R;
  let filas;
  try {
    R = require(path.join(__dirname, '..', 'lib', 'resumed-sessions.js'));
    filas = R.leer(stateDir(home));
  } catch (e) { return { ...r, cadena: `no sigo la cadena de retomadas: no pude cargar su lector (${(e && e.message) || e})` }; }
  if (filas.problema) return { ...r, cadena: `no sigo la cadena de retomadas: ${filas.problema}` };
  if (!filas.length) return r;
  const notas = [];
  const follow = (s) => {
    if (!s) return s;
    const v = R.vigenteDe(stateDir(home), s, filas);
    if (v.vigente) return v.vigente;
    notas.push(v.ambigua || v.ciclo);
    return s;
  };
  // sólo traduce los números de sesión por la cadena: de quién es la reserva lo sigue diciendo reserveRelation
  const { sid: quien, to: para } = r;
  const sid = follow(quien);
  const to = para ? follow(para) : para;
  const cambioQuien = sid !== quien;
  const cambioPara = to !== para;
  if (!cambioQuien && !cambioPara && !notas.length) return r;
  return {
    ...r,
    ...(cambioQuien ? { sid, session: sessionName(home, sid), retomadaDe: quien } : {}),
    ...(cambioPara ? { to, toSession: sessionName(home, to), paraRetomadaDe: para } : {}),
    ...(notas.length ? { cadena: `no sigo la cadena de retomadas: ${notas.join('; ')}` } : {}),
  };
}

/** La reserva vigente (`{ sid, session, what, at }`): menos de `reserveSpan`, y menos de GRANT_MS si sus sesiones ya no viven. */
function reserveInForce({ home = require('os').homedir(), now = Date.now() } = {}) {
  const r = readReserve(home);
  if (!r || !Number.isFinite(r.at) || now - r.at >= reserveSpan(home, r)) return null;
  return now - r.at < GRANT_MS || reserveAlive(home, r) ? r : null;
}

// De quién es una reserva: de la sesión para la que se puso (`--to`) o, sin ella, de la sesión que la puso.
const reserveOwner = (r) => (r && (r.to || r.sid)) || null;
const reserveWho = (home, r) => (r.to ? oneLine(r.toSession) || sessionName(home, r.to) : oneLine(r.session) || 'la coordinadora');
/**
 * Una reserva en palabras: para qué, de quién, quién la puso y desde cuándo; la vigente, hasta cuándo vale (el mismo
 * plazo que `reserveInForce`); la vencida sin soltar (`inForce` false, de `lastReserve`), cuándo venció.
 */
function describeReserve(home, r) {
  const by = r.to ? `la puso ${oneLine(r.session) || 'la coordinadora'}, ` : '';
  // el trabajo de la reserva (la carpeta de la que salió su clave), o que es por sesión
  const deQue = r.trabajo && r.trabajo.carpeta ? `, trabajo en ${finalDeRuta(r.trabajo.carpeta)}` : '';
  const head = `«${oneLine(r.what)}» de ${reserveWho(home, r)}${deQue} (${by}desde las ${hhmm(r.at)}${r.cadena ? `; ${oneLine(r.cadena)}` : ''}`;
  if (r.inForce === false) {
    const when = r.vencio === 'tiempo' ? `a las ${hhmm(r.at + reserveSpan(home, r))}` : 'porque se cerró su sesión';
    return `reserva para ${head}) vencida ${when} sin soltarse: ya no frena a los portones, pero lo reservado puede seguir corriendo (release --reserve la saca)`;
  }
  const until = r.at + (reserveAlive(home, r) ? reserveSpan(home, r) : GRANT_MS);
  return `turno reservado para ${head}; vale hasta las ${hhmm(until)} o hasta release --reserve)`;
}

/**
 * La última reserva escrita, vigente o no, para quien mira (el estado de la coordinación, owner-wait): `{ ...r, inForce,
 * venceAt, vencio }` o null. `vencio`: 'tiempo' (pasaron RESERVE_MS) o 'sesion' (su sesión se cerró y pasaron GRANT_MS);
 * null si sigue vigente. Una vencida queda escrita hasta que la sueltan: nadie sabe si lo reservado terminó (@T-580).
 */
function lastReserve({ home = require('os').homedir(), now = Date.now() } = {}) {
  const r = readReserve(home);
  if (!r || !Number.isFinite(r.at)) return null;
  const inForce = Boolean(reserveInForce({ home, now }));
  const span = reserveSpan(home, r);
  const vencio = inForce ? null : now - r.at >= span ? 'tiempo' : 'sesion';
  return { ...r, inForce, venceAt: r.at + span, vencio };
}

/**
 * Para quién es la reserva `r`, vista desde la sesión `sid`: la única regla de a quién frena una reserva. `'for'`: se
 * puso para esa sesión (`--to`). `'own'`: la puso esa sesión para lo suyo, sin `--to`. `'setter'`: la puso esa sesión
 * para otra (la coordinadora que reservó el pase de una sesión). `'other'`: es de otra sesión. null: no hay reserva. Lo
 * que hace cada puerta con cada respuesta lo dice la puerta: take y grant frenan sólo con `'other'`; el portón chico
 * (`besidePass`) y la fila de la coordinadora cuentan también `'setter'` como ajena, porque lo reservado corre igual.
 */
function reserveRelation(r, sid) {
  if (!r) return null;
  if (r.to && r.to === sid) return 'for';
  if (r.sid === sid) return r.to ? 'setter' : 'own';
  return 'other';
}
/** ¿La reserva `r` es de `sid`: puesta para ella (`--to`) o puesta por ella para lo suyo? */
const ownsReserve = (r, sid) => ['for', 'own'].includes(reserveRelation(r, sid));
/** Para quién es el «arrancá» `g`, vista desde `sid`: `'for'` (es suyo), `'other'` o null (no hay). */
const grantRelation = (g, sid) => (!g ? null : (sid && g.to === sid ? 'for' : 'other'));

/**
 * La única lectura del turno de tarea pesada para quien lo pide o lo mira: take, grant, besidePass, el gancho del pase sin
 * pipeline (agile-pass-turn.js) y el estado de la coordinadora leen por acá el pase en vuelo, la reserva vigente y el
 * «arrancá» vigente, vistos desde `sid`. Devuelve `{ pass, passNote, passes, passFailed, reserve, reserveIs, reserveNote,
 * grant, grantIs, extras, extraIs }`. `pass` es el que frena: de una sesión viva, de menos de una hora, también el de `sid`. `passes` son
 * todos los anotados y `passFailed`, el error si no se pudieron mirar. `reserveIs` y `grantIs` salen de `reserveRelation`
 * y `grantRelation`. `extras` son los pases extra vigentes, cada uno con su `rel` (la misma regla); `extraIs` es `'for'` si
 * alguno es de `sid`, si no `'other'`, `'setter'` o null. Las ejecuciones grandes que corren y los portones anotados no van acá: cada puerta los cuenta a su
 * hora.
 */
function turnView({ home = require('os').homedir(), env = process.env, now = Date.now(), sid = null } = {}) {
  const p = passHolder({ home, env, now, sid });
  // no poder mirar la reserva o el «arrancá» no frena: queda sin ellos y se dice en `reserveNote`
  let reserve = null;
  let grant = null;
  let reserveNote = null;
  try { reserve = reserveInForce({ home, now }); } catch (e) { reserveNote = `no pude ver si el turno está reservado: ${oneLine(e.message)}`; }
  try { grant = grantInForce({ home, now, sid }); } catch (e) { reserveNote = [reserveNote, `no pude ver el «arrancá» dado: ${oneLine(e.message)}`].filter(Boolean).join('; '); }
  // los pases extra (T-977), cada uno con su relación con `sid` en `rel`; un archivo que no se lee no cuenta, y se dice
  const extraProblems = [];
  const extras = extrasInForce({ home, now, problems: extraProblems }).map((e) => ({ ...e, rel: reserveRelation(e, sid) }));
  if (extraProblems.length) reserveNote = [reserveNote, `no pude ver todos los pases extra: ${oneLine(extraProblems.join(' · '))}`].filter(Boolean).join('; ');
  const rels = extras.map((e) => e.rel);
  const extraIs = ['for', 'other', 'setter'].find((r) => rels.includes(r)) || null;
  return { pass: p.pass, passNote: p.note, passes: p.passes, passFailed: p.failed, reserve, reserveIs: reserveRelation(reserve, sid), reserveNote, grant, grantIs: grantRelation(grant, sid), extras, extraIs };
}

// lo que se espera para un pase o un abanico de agentes: el turno se le da con la reserva, no con el «arrancá» (un pase no
// tiene proceso que tome el turno, y el «arrancá» vence a los 10 minutos con el pase corriendo)
const PARA_UN_PASE = /\b(pase|adversari\w*|workflow)\b/i;

/**
 * Le da el turno libre a la primera de la fila, a nombre de la coordinadora (lo llama owner-wait, que corre en su
 * sesión): la reserva para ella si espera un pase, el «arrancá» si espera un portón. `{ ok, code, message, como }` (@T-580).
 */
function giveTurn({ home = require('os').homedir(), env = process.env, arnes, to, what, now = Date.now(), priorityHead, turnStatus } = {}) {
  if (PARA_UN_PASE.test(String(what || ''))) {
    const r = reserve({ home, env, arnes, what: oneLine(what) || 'pase adversarial', to, now, priorityHead });
    return { ...r, como: 'reserva' };
  }
  return { ...grant({ home, env, arnes, to, now, turnStatus }), como: 'arranca' };
}

/**
 * La sesión con prioridad que va primero en la fila: la de `priorityHead` si quien llama ya la calculó (aun
 * null), o la que da coordination.js, con la misma fila que el aviso y owner-wait. `{ head, problem }`: si no se puede
 * mirar, no frena y se dice.
 */
function priorityGate({ home, env, arnes, now, priorityHead }) {
  if (priorityHead !== undefined) return { head: priorityHead, problem: null };
  try { return { head: require('./coordination.js').priorityHead({ home, env, arnes, now }), problem: null }; } catch (e) {
    return { head: null, problem: oneLine(e.message) };
  }
}
const priorityText = (h) => `en la fila hay una sesión con prioridad: ${oneLine(h.session)} (modo ${oneLine(h.nombre)}, desde ${hhmm(h.desde)})`;

// ¿Hay una coordinadora designada y viva? Sin ella no hay quien dé el «arrancá».
function designatedAlive(home) {
  const d = designacionVigente({ home });
  return Boolean(d && !d.error && d.sesion && sessionAlive(home, d.sesion));
}

// ¿`sid` es la coordinadora designada y viva? Sólo ella da el «arrancá» y reserva el turno.
function coordinatorSession({ home, env, arnes, sid }) {
  const role = coordinator({ home, env, arnes });
  if (!role) return { role: null, why: 'no hay coordinadora designada y viva en esta máquina' };
  const d = designacionVigente({ home });
  if (!d || d.error || d.sesion !== sid) return { role, why: `sólo la ${role} da el «arrancá» o reserva el turno` };
  return { role, why: null };
}

/** La sesión viva que nombra `to`: su id entero, el comienzo de su id (8 o más) o su nombre. `{ sid }` o `{ error }`. */
function resolveSession(home, to) {
  const all = [...sessionsBySid(path.join(claudeDir(home), 'sessions'), [], null)].filter(([, s]) => s.alive);
  const key = String(to || '').trim();
  if (!key) return { error: 'falta --to <sesión>' };
  const exact = all.find(([sid]) => sid === key);
  if (exact) return { sid: exact[0] };
  const hits = all.filter(([sid, s]) => (key.length >= 8 && sid.startsWith(key)) || (s.name && s.name === key));
  if (hits.length === 1) return { sid: hits[0][0] };
  if (hits.length > 1) return { error: `«${oneLine(key)}» nombra a ${hits.length} sesiones vivas: pasá su id` };
  return { error: `ninguna sesión viva se llama «${oneLine(key)}»` };
}

/**
 * La fila del turno, en orden: las que esperan y no trabajaron después de anotarse, sin `sid` (la coordinadora), de la más
 * vieja a la más nueva (la usan el aviso y owner-wait). La que dejó vencer su «arrancá» sin tomarlo sale de la fila: si
 * no, con ella sola el turno se le vuelve a dar en cada vuelta sin que corra nada (T-1044). Vuelve a entrar cuando
 * se anota de nuevo después de ese «arrancá» (otra espera, u otro `take` frenado). `s` es el estado de coordination.js.
 */
function turnQueue(s, sid, grant) {
  const pr = s.priorities || {};
  let queue = (s.suiteWaiting || []).filter((x) => x.sid !== sid && !x.worked).sort((a, b) => a.since - b.since);
  // con prioridad: las que esperan su pase entran a la fila, con el turno por reserva, y las de prioridad van
  // primero, por la hora de su elección; las demás quedan en el orden de su espera
  for (const p of s.passWaiting || []) {
    const v = pr[p.sid];
    if (p.sid !== sid && v && v.prioridad && !priorityPassCeded(p, s.now) && !queue.some((q) => q.sid === p.sid)) queue.push({ ...p, since: v.desde, worked: false, what: 'pase adversarial', pass: true });
  }
  if (Object.keys(pr).length) queue = require(path.join(__dirname, '..', 'lib', 'work-priority.js')).order(queue, (x) => pr[x.sid]);
  // cada sesión con su «arrancá» (T-1183): la lista del estado, o el que pasa quien llama
  const lapsed = (Array.isArray(s.turnGrants) ? s.turnGrants : grant ? [grant] : []).filter((g) => grantLapsedUntaken(g));
  if (lapsed.length) {
    queue = queue.filter((x) => !lapsed.some((g) => grantRelation(g, x.sid) === 'for' && Number.isFinite(x.since) && Math.max(x.since, x.noted || 0) <= g.at));
  }
  return queue;
}

/**
 * Una sesión con prioridad que debe su pase y lleva una hora quieta cede el turno pesado, como las otras esperas que vencen
 * a la hora: si no, frenaría todo lo pesado hasta que su elección cumpla 12 horas. La prioridad no se borra: cuando
 * vuelve a moverse sale de esta espera, y al quedar quieta otra vez entra con la hora de su elección, primera en la fila.
 * Sin la hora en que quedó quieta, no cede.
 */
const PRIORITY_PASS_QUIET_MS = 60 * 60000;
function priorityPassCeded(p, now) {
  const n = now == null ? Date.now() : Number(now);
  if (p.ceded) return true;
  if (p.turnBusy) return false;
  const desde = Math.max(Number.isFinite(p.quietSince) ? p.quietSince : NaN, Number.isFinite(p.busySeenAt) ? p.busySeenAt : -Infinity);
  return Number.isFinite(desde) && n - desde >= PRIORITY_PASS_QUIET_MS;
}

/**
 * La fila con que se da el turno: la de `turnQueue` sin `me` (la coordinadora) ni las que tienen el turno de sesión, que no
 * esperan el «arrancá» y taparían a las de atrás.
 */
function giveQueue(s, me) {
  const wide = new Set((s.turnGrants || []).filter((g) => g && g.inForce && g.wide).map((g) => g.to));
  return turnQueue(s, me, s.turnGrant).filter((x) => !wide.has(x.sid));
}
/** De `rows` (`{ sid }`), las que no están en esa fila. Tira si no se puede leer el archivo de los «arrancá»: sin él no se sabe. */
function notQueued(rows, { home, suiteWaiting, turnGrants, now }) {
  if (grantsUnreadable({ home })) throw new Error('el archivo de los «arrancá» no se puede leer');
  const enLaFila = new Set(giveQueue({ suiteWaiting, turnGrants, now }, null).map((x) => x.sid));
  return rows.filter((r) => !enLaFila.has(r.sid));
}

// ¿La sesión trabajó después de anotar que espera turno? La misma regla que la oficina (`workedAfterWait`): tocó archivos,
// su ejecución se movió, o está ocupada desde después. Se carga sólo con una espera anotada: el aviso de cada turno tiene tope.
// Lo que no se pudo leer de la actividad se dice: sin eso, una sesión que trabajó saldría esperando turno.
function waitWorked(home, sid, s, m, since, now, problems, name) {
  const { workedAfterWait } = require('./office.js');
  const { touchedField } = require('./work-in-progress.js');
  const activityAt = m ? Date.parse(m.lastTouch) : NaN;
  const unreadable = [];
  const x = { waitingFor: 'turno', waitingSince: since, activityAt, ...touchedField(stateDir(home), sid, home, now, unreadable) };
  if (unreadable.length) problems.push(`la actividad de ${name} (${unreadable.join(' · ').replace(/\s+/g, ' ').replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 160)}): no sé si sigue esperando`);
  return workedAfterWait(x, s && s.busy ? s.statusAt : undefined, s && s.status);
}

/**
 * Las que van antes que `to` en la fila con que se da el turno, en orden (todas, si `to` no está en ella): `{ sid, session,
 * what, since, pass }`, y en las de prioridad además `nombre` y `desde`, la hora de su elección. La pide `grant`:
 * owner-wait da el turno a la primera de `giveQueue`, y así `grant` nunca niega a la que él eligió. Con `turnStatus`, el
 * estado que ya armó quien llama.
 */
function turnAhead({ home, env, arnes, now, turnStatus }, to) {
  const C = require('./coordination.js');
  const s = turnStatus || C.status({ home, env, arnes, now, noTranscripts: true, readMemory: C.MUTE_MEMORY });
  const pr = s.priorities || {};
  const queue = giveQueue(s, env.CLAUDE_CODE_SESSION_ID || null);
  const at = queue.findIndex((x) => x.sid === to);
  return (at < 0 ? queue : queue.slice(0, at)).map((x) => ({
    sid: x.sid, session: x.session, what: x.what || null, since: x.since, pass: Boolean(x.pass) || PARA_UN_PASE.test(String(x.what || '')),
    ...(pr[x.sid] && pr[x.sid].prioridad ? { nombre: pr[x.sid].nombre, desde: pr[x.sid].desde } : {}),
  }));
}

/**
 * El «arrancá» de la coordinadora para `to`: `{ ok, code, message }` (code 2 = no se puede dar). Con `wide` es el turno de
 * sesión (T-1255): cubre todos los procesos pesados de esa sesión, tanda tras tanda,
 * mientras siga viva y por `hours` (WIDE_GRANT_MAX_H de fábrica y de tope); entre tandas no ocupa lugar (T-2192), la
 * coordinadora lo renueva dándolo de nuevo y `release --grant` lo suelta. Se da con la misma pregunta que take (`fits`):
 * el que no entra se niega con el motivo y la hora en que se libera lo que frena; `auto` es el que da owner-wait solo.
 * Quién va antes lo dice `turnAhead`, la misma fila con que reparte owner-wait: con otro orden acá, el
 * turno queda libre y nadie lo recibe. `turnStatus` es el estado que ya armó quien llama.
 */
function grant({ home = require('os').homedir(), env = process.env, arnes, to, now = Date.now(), turnStatus, readMemory = freeMemory, wide = false, hours, replace = false, auto = false, load } = {}) {
  const by = env.CLAUDE_CODE_SESSION_ID || env.CODEX_SESSION_ID || null;
  const c = coordinatorSession({ home, env, arnes, sid: by });
  if (c.why) return { ok: false, code: 2, message: c.why };
  const h = hours == null ? WIDE_GRANT_MAX_H : Number(hours);
  if (wide && !(Number.isFinite(h) && h > 0 && h <= WIDE_GRANT_MAX_H)) return { ok: false, code: 2, message: `--hours va con un número de horas mayor que 0 y de ${WIDE_GRANT_MAX_H} como mucho` };
  if (!wide && hours != null) return { ok: false, code: 2, message: '--hours va sólo con --session-wide' };
  // un «arrancá» de un uso pisaría el turno de sesión, que se gastaría en la toma siguiente
  if (!wide) {
    const target = resolveSession(home, to);
    if (target.sid && grantsInForce({ home, now }).some((g) => g.wide && grantRelation(g, target.sid) === 'for')) {
      return { ok: false, code: 2, message: `${sessionName(home, target.sid)} ya tiene el turno de sesión: no le hace falta un «arrancá»; para renovarlo, grant --to ${target.sid} --session-wide` };
    }
  }
  const r = resolveSession(home, to);
  if (r.error) return { ok: false, code: 2, message: r.error };
  // con un pase en vuelo, `take` frena toda tarea pesada: un «arrancá» dado ahora no se puede tomar (T-789)
  // lo que ve la sesión que recibiría el «arrancá»: con lo que la frena, no lo podría tomar
  const view = turnView({ home, env, now, sid: r.sid });
  const { pass } = view;
  if (pass) {
    return { ok: false, code: 2, message: `Hay un pase adversarial en vuelo en esta máquina: pase adversarial de la ${oneLine(pass.storyId) || 'sin story'} (${oneLine(pass.session)}, desde las ${hhmmIso(pass.since)}). Con el pase en vuelo no se puede tomar el turno: el «arrancá» para ${sessionName(home, r.sid)} se da cuando la sesión del pase ${passEnds(pass)}.` };
  }
  // las que van antes en la fila; no poder leerla no frena, y se dice
  let ahead = [];
  let queueProblem = null;
  try { ahead = turnAhead({ home, env, arnes, now, turnStatus }, r.sid); } catch (e) { queueProblem = oneLine(e.message); }
  // una sesión con prioridad: el «arrancá» va primero para ella. A la que espera su pase le sirve una reserva
  const first = ahead.find((x) => x.nombre);
  if (first) {
    return { ok: false, code: 2, message: first.pass
      ? `${priorityText(first)}: el turno va primero para su pase (heavy-turn.js reserve --for "pase adversarial" --to ${first.sid})`
      : `${priorityText(first)}: el «arrancá» va primero para ella (heavy-turn.js grant --to ${first.sid})` };
  }
  // con un pase extra de otra sesión, `take` también frena (T-977)
  const ex = view.extras.find((e) => e.rel === 'other');
  if (ex) return { ok: false, code: 2, message: `No doy el «arrancá»: hay un ${describeExtra(home, ex)}. Con un pase arrancando, ${sessionName(home, r.sid)} no puede tomar el turno: se lo das cuando se suelte.` };
  // un pase va antes en la fila, primero o detrás de un portón (T-1349, modelo HeavyTurn.tla, T2): su reserva sale sólo con
  // el turno libre del todo, y cada «arrancá» a quien va después lo vuelve a ocupar. Dos portones que se turnan lo
  // dejarían esperando para siempre. Pasarlo es una decisión explícita: --replace
  const passFirst = replace ? null : ahead.find((x) => x.pass);
  if (passFirst) {
    return { ok: false, code: 2, message: `No doy el «arrancá»: en la fila primero espera ${oneLine(passFirst.session)} su pase («${oneLine(passFirst.what)}», desde las ${hhmm(passFirst.since)}), y una ejecución grande más no deja libre el turno que su pase necesita. Cuando quede libre, reservaselo (heavy-turn.js reserve --for "${oneLine(passFirst.what)}" --to ${passFirst.sid}); para pasar igual a ${sessionName(home, r.sid)}, repetí con --replace.` };
  }
  // con el turno reservado para otra sesión, el «arrancá» es el segundo lugar, al lado de la reserva, si hay lugar y
  // memoria (T-1015); si no, `take` frena y se da cuando la reserva se suelte (T-789)
  const rv = view.reserve;
  let beside = null;
  if (view.reserveIs === 'other') {
    const b = besideReserve({ home, env, arnes, now, reserve: rv, readMemory, passInFlight: null, to: r.sid });
    if (!b.open) return { ok: false, code: 2, message: `No doy el «arrancá»: ya hay ${describeReserve(home, rv)}, y no hay segundo lugar: ${b.why}. ${sessionName(home, r.sid)} no lo puede tomar: se lo das cuando la reserva se suelte o termine lo que corre al lado.` };
    const dipR = replace ? null : recentMemoryDip(home, now);
    if (dipR) return { ok: false, code: 2, message: `No doy el «arrancá»: ya hay ${describeReserve(home, rv)}, y ${dipText(dipR)}: un «arrancá» dado ahora puede volver a salir 77. El segundo lugar se da cuando lleve ${MEMORY_SETTLE_MS / 60000} min sin bajar del piso (a las ${hhmm(dipR.until)}) o cuando la reserva se suelte; para darlo igual, repetí con --replace.` };
    // un pase no tiene proceso que tome el turno: al lado de la reserva va con el pase extra, que lo cuenta mientras corre
    const w = wide ? null : readWait(home, r.sid, now, { keep: true });
    if (w && PARA_UN_PASE.test(String(w.what || ''))) return { ok: false, code: 2, message: `${sessionName(home, r.sid)} espera un pase: al lado de la reserva va con el pase extra (heavy-turn.js extra-pass --to ${r.sid}), no con el «arrancá».` };
    beside = b;
  }
  // sin reserva ajena, la misma pregunta que take (T-2192): lo que corre de otras sesiones y los «arrancá» de un uso sin
  // tomar de otras ocupan un lugar cada uno. La que espera un pase no va de segunda (secondTurnBlocked, T-1176)
  let room = null;
  if (!beside) {
    const runs = holders({ home, now }).filter((t) => !(t.sid && t.sid === r.sid));
    const pending = pendingGrants(home, now, r.sid);
    const what = wide ? 'el turno de sesión' : 'el «arrancá»';
    const w = !wide && runs.length ? readWait(home, r.sid, now, { keep: true }) : null;
    const no = w ? secondTurnBlocked({ what: w.what }) : null;
    if (no) return { ok: false, code: 2, message: `No doy el «arrancá»: corre ${runs.map(describe).join(' y ')}, y ${sessionName(home, r.sid)} espera «${oneLine(w.what)}»: ${no}. Cuando termine, reservale el turno para lanzarlo (heavy-turn.js reserve --for "${oneLine(w.what)}" --to ${r.sid}).` };
    const dip = !wide && runs.length && !replace ? recentMemoryDip(home, now) : null;
    if (dip) return { ok: false, code: 2, message: `No doy el «arrancá»: corre ${runs.map(describe).join(' y ')}, y ${dipText(dip)}: un «arrancá» dado ahora puede volver a salir 77. El segundo lugar se da cuando lleve ${MEMORY_SETTLE_MS / 60000} min sin bajar del piso (a las ${hhmm(dip.until)}) o cuando termine la que corre; para darlo igual, repetí con --replace.` };
    room = fits({ home, env, arnes, now, taken: [...runs, ...pending], readMemory, auto, ...(load ? { load } : {}) });
    if (!room.ok) return { ok: false, code: 2, message: `No doy ${what}: ${room.why}. ${sessionName(home, r.sid)} no lo podría tomar: se lo das ${room.until ? `a las ${hhmm(room.until)}, cuando se libera` : 'cuando se libere un lugar'}.` };
  }
  const until = wide ? now + Math.round(h * 3600000) : null;
  const renews = wide && grantsInForce({ home, now }).some((g) => g.wide && grantRelation(g, r.sid) === 'for');
  try {
    writeGrants(home, now, (list) => [...list.filter((g) => grantRelation(g, r.sid) !== 'for'), { to: r.sid, by, at: now, ...(beside ? { second: true } : {}), ...(wide ? { wide: true, until } : {}) }]);
  } catch (e) { return { ok: false, code: 2, message: oneLine(e.message) }; }
  if (wide) {
    return { ok: true, code: 0, message: `turno de sesión ${renews ? 'renovado ' : ''}para ${sessionName(home, r.sid)}: cubre todas sus tandas pesadas hasta las ${hhmm(until)} (${h} h) mientras la sesión siga viva; cada tanda toma un lugar libre al correr, y entre tandas no ocupa ninguno. Se renueva repitiendo grant --to ${r.sid} --session-wide; se suelta con heavy-turn.js release --grant${queueProblem ? ` (no pude mirar la fila: ${queueProblem})` : ''}` };
  }
  // con dos «arrancá» vigentes, las dos sesiones toman su lugar: el segundo no pisa al primero (T-1183)
  const others = grantsInForce({ home, now }).filter((g) => grantRelation(g, r.sid) !== 'for');
  const how = beside ? `el segundo lugar, al lado de la reserva de ${reserveWho(home, rv)} (memoria libre ${beside.mem.pct} %, ${floorText(beside.floor)}), es suyo`
    : room.mem ? `${holders({ home, now }).filter((t) => !(t.sid && t.sid === r.sid)).length + pendingGrants(home, now, r.sid).length > 1 ? 'otro lugar' : 'el segundo lugar'} (memoria libre ${room.mem.pct} %, ${floorText(room.floor)}) es suyo` : 'el turno libre es suyo';
  return { ok: true, code: 0, message: `«arrancá» para ${sessionName(home, r.sid)}: ${how} por ${GRANT_MS / 60000} min${others.length ? ` (sigue vigente el de ${others.map((g) => sessionName(home, g.to)).join(' y ')})` : ''}${queueProblem ? ` (no pude mirar la fila: ${queueProblem})` : ''}` };
}

/**
 * La reserva del turno para «what» (revisores, un pase): `{ ok, code, message }`; 77 si corre una ejecución grande o si
 * hay una reserva escrita de otra sesión viva, vigente o vencida sin soltar (lo reservado puede seguir corriendo). Esa
 * se reemplaza sólo con `replace` (`--replace`), y el mensaje dice a quién avisarle: el 8/12, sin este freno, la
 * coordinadora pisó callada la reserva de otra sesión. La de la misma sesión, o la propia de la coordinadora sin `--to`,
 * se cambia como siempre; la de una sesión cerrada se reemplaza diciéndolo.
 */
function reserve({ home = require('os').homedir(), env = process.env, arnes, what, to, replace = false, now = Date.now(), priorityHead, cwd = process.cwd() } = {}) {
  const sid = env.CLAUDE_CODE_SESSION_ID || env.CODEX_SESSION_ID || null;
  const c = coordinatorSession({ home, env, arnes, sid });
  // El tramo de una sesión (T-1498): pruebas, revisores y pase de corrido. La coordinadora se lo da una vez, con el turno
  // de sesión y sus horas (grant --session-wide --hours N); con él vigente, la sesión reserva para sus propios revisores o
  // su pase sin pedirlo de nuevo. Sólo para ella, sin pisar la reserva de otra, y con las mismas reglas que la reserva de
  // la coordinadora: no con una ejecución grande corriendo, ni delante de una sesión con prioridad.
  const ownStretch = Boolean(c.why && c.role && sid && grantsInForce({ home, now }).some((g) => g.wide && grantRelation(g, sid) === 'for'));
  if (c.why && !ownStretch) return { ok: false, code: 2, message: c.why };
  if (ownStretch && (to != null || replace)) {
    return { ok: false, code: 2, message: `Con tu turno de sesión reservás sólo para lo tuyo, sin --to ni --replace: la reserva para otra sesión, o encima de la de otra, la pone la ${c.role}.` };
  }
  if (!oneLine(what)) return { ok: false, code: 2, message: 'falta --for "<qué>"' };
  // `--to <sesión>`: la sesión que lanza lo reservado (su pase en modo ágil; agile-pass-turn.js la reconoce por esto)
  const para = ownStretch ? { sid } : to == null ? null : resolveSession(home, to);
  if (para && para.error) return { ok: false, code: 2, message: para.error };
  // una sesión con prioridad esperando turno (de suite o de pase): la reserva es para ella
  const pg = priorityGate({ home, env, arnes, now, priorityHead });
  if (pg.head && !(para && para.sid === pg.head.sid)) {
    // la reserva que se propone es para lo que espera ella, no para lo que pidió quien llama
    const suyo = pg.head.pass ? 'pase adversarial' : (pg.head.what || what);
    if (ownStretch) return { ok: false, code: BUSY_EXIT, message: `${priorityText(pg.head)}: el turno va primero para ${oneLine(pg.head.session)}. Esperá, o pedíselo a la ${c.role}.` };
    return { ok: false, code: 2, message: `${priorityText(pg.head)}: el turno es para ${oneLine(pg.head.session)}. Reservaselo con heavy-turn.js reserve --for "${oneLine(suyo)}" --to ${pg.head.sid}` };
  }
  const running = holders({ home, now });
  if (running.length) {
    // el paso siguiente de la sesión que corre lo guarda ella mientras corre (T-1123): la reserva no lo puede tomar
    const self = para && running.some((t) => t.sid && t.sid === para.sid)
      ? ` Si es el paso siguiente de ${sessionName(home, para.sid)}, que guarde su lugar mientras corre: heavy-turn.js next --for "${oneLine(what)}".` : '';
    return { ok: false, code: BUSY_EXIT, message: `No reservo: ya corre ${running.map(describe).join(' y ')}. La reserva no la pisa: esperá que termine.${self}` };
  }
  // la escrita, vigente o vencida sin soltar: lo que reservó puede seguir corriendo (@T-580)
  const prev = lastReserve({ home, now });
  const owner = para ? para.sid : sid;
  // la de esta misma sesión (o la propia de la coordinadora, sin --to) la cambia ella; la de una sesión cerrada ya no
  // tiene a quién avisarle
  const own = Boolean(prev && (ownsReserve(prev, owner) || reserveRelation(prev, sid) === 'own'));
  const gone = Boolean(prev && !own && !sessionAlive(home, reserveOwner(prev)));
  const foreign = prev && !own ? prev : null;
  if (foreign && !gone && !replace) {
    const who = reserveWho(home, foreign);
    return { ok: false, code: BUSY_EXIT, message: foreign.inForce
      ? `No reservo: ya hay ${describeReserve(home, foreign)}. Pisarla le saca el turno a ${who} sin que se entere: esperá que la suelte, o avisale y repetí con --replace.`
      : `No reservo: hay una ${describeReserve(home, foreign)}. Preguntale a ${who} si terminó: si terminó, soltala (release --reserve) o repetí con --replace.` };
  }
  // renovar la reserva de la misma dueña no borra la marca de su pase ya lanzado: volvería a dar el segundo lugar
  const launched = prev && prev.inForce && ownsReserve(prev, owner) && prev.launchedAt ? { launchedAt: prev.launchedAt } : {};
  // el trabajo de la sesión para la que es (@story-10.34): el repo y la rama de su carpeta. Sin trabajo, la reserva es de
  // la sesión, como siempre, y se dice
  const trabajo = reserveWork({ home, cwd, para, sid });
  writeWhole(reserveFile(home), { sid, session: sessionName(home, sid), what: oneLine(what), at: now, ...(para ? { to: para.sid, toSession: sessionName(home, para.sid) } : {}), ...launched, ...(trabajo.clave ? { trabajo: { clave: trabajo.clave, carpeta: trabajo.carpeta } } : {}) });
  // la sesión para la que se reserva ya no espera: sale de la fila, o la próxima vuelta se la daría de nuevo
  if (para) dropWait(home, para.sid);
  const replaced = foreign
    ? `; reemplaza la de «${oneLine(foreign.what)}» de ${reserveWho(home, foreign)}${gone ? ', cuya sesión ya se cerró' : ': avisale que ya no tiene el turno'}`
    : prev && !ownsReserve(prev, owner) ? `; reemplaza tu reserva para «${oneLine(prev.what)}»` : '';
  const porSesion = trabajo.clave ? '' : `; reserva por sesión: no sé de qué trabajo es, ${String(trabajo.problema || '').replace(/\s+/g, ' ').slice(0, 300)}; si la sesión cambia de número, la pierde`;
  return { ok: true, code: 0, message: `turno reservado para «${oneLine(what)}»${para ? ` de ${sessionName(home, para.sid)}` : ''} hasta release --reserve, o ${RESERVE_MS / 60000} min${replaced}${porSesion}${pg.problem ? ` (no pude mirar la prioridad de la fila: ${pg.problem})` : ''}` };
}

/**
 * El trabajo de la carpeta de la sesión para la que es la reserva: la propia (`cwd`), o con `--to` la de esa sesión.
 * `{ clave, carpeta }` o `{ problema }`; nunca tira.
 */
function reserveWork({ home, cwd, para, sid }) {
  try {
    const lista = require(path.join(SKILL_LIB, 'adhoc-list.js'));
    const donde = lista.carpetaDeLaLista({ forSession: para ? para.sid : undefined, sesion: sid, cwd, casa: home });
    if (!donde.carpeta) return { problema: donde.problema || 'no sé la carpeta de la sesión' };
    const t = require(path.join(SKILL_LIB, 'work-id.js')).trabajoDe(donde.carpeta);
    return t.clave ? { clave: t.clave, carpeta: donde.carpeta } : { problema: t.problema };
  } catch (e) { return { problema: oneLine((e && e.message) || String(e)) }; }
}

/**
 * Una mirada de la espera del «arrancá» (T-1498): `{ done, code, message }`. Termina (`done`) con 0 si la sesión ya tiene
 * a su nombre el «arrancá», el turno de sesión, la reserva o el pase extra, o si ya no hay coordinadora que lo dé; con 2 si
 * no está en la fila (nadie se lo va a dar). Si sigue esperando, `done: false`.
 */
function grantWaitLook({ home = require('os').homedir(), env = process.env, arnes, now = Date.now() } = {}) {
  const sid = env.CLAUDE_CODE_SESSION_ID || env.CODEX_SESSION_ID || null;
  if (!sid) return { done: true, code: 2, message: 'No sé de qué sesión es este comando: la espera del «arrancá» se corre desde la sesión que espera.' };
  const role = coordinator({ home, env, arnes });
  if (!role || !designatedAlive(home)) return { done: true, code: 0, message: 'No hay coordinadora designada y viva en esta máquina: el turno libre se toma sin «arrancá». Corré lo que esperabas.' };
  const view = turnView({ home, env, now, sid });
  if (view.grant && view.grantIs === 'for') {
    return { done: true, code: 0, message: view.grant.wide
      ? `Tenés el turno de sesión hasta las ${hhmm(grantEnds(view.grant))}: corré ahora lo que esperabas.`
      : `Tenés el «arrancá» de la ${role} hasta las ${hhmm(grantEnds(view.grant))}: corré ahora lo que esperabas. Si no lo tomás, vence y el turno sigue con la próxima de la fila.` };
  }
  if (view.reserve && view.reserveIs === 'for') {
    return { done: true, code: 0, message: `Tenés el turno reservado para «${oneLine(view.reserve.what)}»: lanzalo ahora, sin take, y al terminar soltalo (heavy-turn.js release --reserve).` };
  }
  if (view.extras.some((e) => e.rel === 'for')) return { done: true, code: 0, message: 'Tenés el pase extra: lanzá tu pase ahora, y al terminar soltalo (heavy-turn.js release --extra-pass).' };
  if (!queueAhead(home, sid, now, { includeSelf: true }).some((x) => x.sid === String(sid))) {
    return { done: true, code: 2, message: `No estás en la fila del turno pesado, así que nadie te va a dar el «arrancá» (si te lo dieron, venció sin tomarse). Anotate de nuevo: corré lo pesado (su «esperá» te anota) o pedile turno a la ${role}.` };
  }
  return { done: false, code: null, message: null };
}

/**
 * La espera del «arrancá» (T-1498). El 16/12 la coordinadora le dio el «arrancá» sola a una sesión que esperaba, y la
 * sesión siguió esperando «el sí de la coordinadora»: el «arrancá» queda en un archivo, vence a los 10 minutos y nadie se
 * lo decía. La sesión que quedó en la fila corre esto de fondo: mira cada `pollMs` y termina apenas tiene el turno a su
 * nombre, con lo que tiene que hacer. `{ code, message }`: 0 lo tiene, 2 no está en la fila, 77 pasaron los `minutes`.
 */
function waitGrant({ home = require('os').homedir(), env = process.env, arnes, minutes = WAIT_GRANT_MIN, pollMs = 5000, clock = Date.now, sleep = null } = {}) {
  const m = Number(minutes);
  if (!(Number.isFinite(m) && m > 0 && m <= WAIT_GRANT_MAX_MIN)) return { code: 2, message: `--minutes va con un número mayor que 0 y de ${WAIT_GRANT_MAX_MIN} como mucho` };
  const pause = sleep || ((ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms));
  const until = clock() + m * 60000;
  for (;;) {
    const r = grantWaitLook({ home, env, arnes, now: clock() });
    if (r.done) return { code: r.code, message: r.message };
    if (clock() >= until) return { code: BUSY_EXIT, message: `Pasaron ${m} min y seguís en la fila sin «arrancá»: repetí la espera, o preguntale a la coordinadora.` };
    pause(Math.min(pollMs, Math.max(1, until - clock())));
  }
}

/**
 * Marca la reserva de `sid` como lanzada (el freno del pase la deja pasar): desde ahí, `besideReserve` la cuenta como un
 * pase en vuelo aunque el pase no deje marcador. true si la marcó.
 */
function markReserveLaunched({ home = require('os').homedir(), sid, now = Date.now() } = {}) {
  const file = reserveFile(home);
  const r = underLock(file, () => {
    const cur = readTurn(file);
    // de quién es se mira con las sesiones de hoy; lo escrito queda como estaba, más la marca
    if (!cur || !ownsReserve(reserveToday(home, cur), sid) || cur.launchedAt) return false;
    writeWhole(file, { ...cur, launchedAt: now });
    return true;
  });
  return Boolean(r.value);
}

/**
 * Suelta la reserva; la suelta la coordinadora, la sesión que la puso o la sesión para la que es (@T-580). También el lugar
 * que publicó el pase propio en un relevo (`relayPassStarted`), que hace de reserva cuando no hay quien la dé.
 */
function releaseReserve({ home = require('os').homedir(), env = process.env, arnes } = {}) {
  const sid = env.CLAUDE_CODE_SESSION_ID || env.CODEX_SESSION_ID || null;
  let relay = false;
  if (sid) { try { fs.unlinkSync(relayPassFile(home, sid)); relay = true; } catch (e) { if (e.code !== 'ENOENT') throw e; } }
  const r = readReserve(home);
  if (!r) return relay;
  if (reserveRelation(r, sid) === 'other' && coordinatorSession({ home, env, arnes, sid }).why) return relay;
  try { fs.unlinkSync(reserveFile(home)); return true; } catch { return false; }
}

/**
 * Suelta el «arrancá» (el de sesión o el de un uso, T-1255): el propio, o con `to` el de otra sesión, que sólo suelta la
 * coordinadora. `{ ok, code, message }`.
 */
function releaseGrant({ home = require('os').homedir(), env = process.env, arnes, to } = {}) {
  const me = env.CLAUDE_CODE_SESSION_ID || env.CODEX_SESSION_ID || null;
  let sid = me;
  if (to !== undefined) {
    const found = resolveSession(home, to);
    sid = found.sid || String(to || '').trim();
    if (!sid) return { ok: false, code: 2, message: 'release --grant: falta la sesión de --to' };
  }
  if (!sid) return { ok: false, code: 2, message: 'release --grant: no sé de qué sesión es el «arrancá»: pasá --to <sesión>' };
  if (sid !== me) {
    const { why } = coordinatorSession({ home, env, arnes, sid: me });
    if (why) return { ok: false, code: 2, message: `release --grant: el «arrancá» de otra sesión lo suelta sólo la coordinadora (${why})` };
  }
  if (!readGrants(home).some((g) => grantRelation(g, sid) === 'for')) return { ok: true, code: 0, message: `${sessionName(home, sid)} no tenía «arrancá»` };
  try { writeGrants(home, Date.now(), (list) => list.filter((g) => grantRelation(g, sid) !== 'for')); } catch (e) { return { ok: false, code: 2, message: oneLine(e.message) }; }
  return { ok: true, code: 0, message: `«arrancá» de ${sessionName(home, sid)} suelto` };
}

// ── El paso siguiente de una misma sesión (T-1123) ─────────────────────────────────────────────────────────────────
// Una sesión que encadena dos tareas pesadas (la repetición del corpus y después las pruebas de lo tocado) toma y suelta
// un lugar con cada proceso: el «arrancá» se gastaba en la primera y la segunda competía por el lugar, que otra podía
// tomar en el medio o que pedía memoria para un segundo. Mientras corre la primera, la sesión guarda su lugar para el paso
// siguiente (`keepNext`, `next --for`): al soltarlo (`release`), queda suyo HOLD_MS sin proceso, y su próxima toma lo usa
// sin mirar la reserva, el «arrancá» ni la memoria. Las tres condiciones que puso la coordinadora: es para un solo paso
// siguiente (la tarea que entró con él, `fromHold`, no lo guarda de nuevo); no se guarda para un pase, y el guardado
// cuenta como una ejecución grande de la sesión, así que su pase espera y, con su pase en vuelo, la segunda no arranca;
// sin usarse en HOLD_MS se libera solo, y la toma siguiente lo dice (`lapsedHolds`).
const HOLD_MS = GRANT_MS;

/** El lugar guardado vigente de `sid`, `{ file, turn }`, o null. Quien lo usa lo vuelve a mirar con el candado puesto. */
function heldPlace(home, sid, now) {
  return slotFiles(home).map((f) => readSlot(f)).find((s) => s.turn && s.turn.hold && s.turn.sid === sid && inForce(s.turn, now)) || null;
}

/** Suelta el lugar guardado de la sesión de `env` antes de que venza: true si había uno. */
function releaseHeld({ home = require('os').homedir(), env = process.env } = {}) {
  const sid = env.CLAUDE_CODE_SESSION_ID || env.CODEX_SESSION_ID || null;
  if (!sid) return false;
  let done = false;
  for (const file of slotFiles(home)) {
    const r = underLock(file, () => {
      const t = readTurn(file);
      if (!(t && t.hold && t.sid === sid)) return false;
      fs.unlinkSync(file);
      return true;
    });
    if (r.value) done = true;
  }
  return done;
}

/** Los lugares guardados que vencieron sin usarse: los saca y devuelve qué decir, o null. */
function lapsedHolds(home, now) {
  const said = [];
  for (const s of slotFiles(home).map((f) => readSlot(f))) {
    if (!s.turn || !s.turn.hold || inForce(s.turn, now)) continue;
    said.push(`el lugar que ${oneLine(s.turn.session) || 'una sesión'} guardó para «${oneLine(s.turn.what) || 'su paso siguiente'}» venció sin usarse a las ${hhmm(s.turn.until)}: quedó libre`);
    evict(s.file, now);
  }
  return said.length ? said.join('; ') : null;
}

/**
 * Guarda el lugar de la sesión que corre (la de `env`) para su paso siguiente, `what`: `{ ok, code, message }` (code 2 = no
 * se puede). Sin coordinadora no hay turno que guardar y sale bien sin hacer nada.
 */
function keepNext({ home = require('os').homedir(), env = process.env, arnes, what, now = Date.now(), priorityHead } = {}) {
  const role = coordinator({ home, env, arnes });
  if (!role) return { ok: true, code: 0, message: 'sin coordinadora no hay turno que guardar: el paso siguiente corre como siempre' };
  const sid = env.CLAUDE_CODE_SESSION_ID || env.CODEX_SESSION_ID || null;
  if (!sid) return { ok: false, code: 2, message: 'next: no sé de qué sesión es el lugar (falta la sesión en el entorno)' };
  const next = oneLine(what);
  if (!next) return { ok: false, code: 2, message: 'next: falta --for "<qué corre después>"' };
  if (PARA_UN_PASE.test(next)) {
    return { ok: false, code: 2, message: `next: no guardo el lugar para un pase: un pase no va al lado de una ejecución grande ni ocupa un lugar del turno. Cuando termine lo que corre, pedile a la ${role} la reserva para lanzarlo (heavy-turn.js reserve --for "${next}" --to ${sid}).` };
  }
  const mine = slotFiles(home).map((f) => readSlot(f)).filter((s) => s.turn && !s.turn.hold && s.turn.sid === sid && inForce(s.turn, now)).sort((a, b) => byAge(a.turn, b.turn));
  if (!mine.length) return { ok: false, code: 2, message: `next: no tenés una ejecución grande corriendo con turno: el lugar se guarda mientras corre la primera tarea. Si ya terminó, pedile turno a la ${role}.` };
  const last = mine[mine.length - 1];
  if (last.turn.fromHold) return { ok: false, code: 2, message: `next: esta tarea ya entró con el lugar guardado, y se guarda para un solo paso siguiente. Para otra tarea más, pedile turno a la ${role}.` };
  const pg = priorityGate({ home, env, arnes, now, priorityHead });
  if (pg.head && pg.head.sid !== sid) return { ok: false, code: 2, message: `next: ${priorityText(pg.head)}: cuando termine lo tuyo, el turno va para ella; no guardo el lugar.` };
  // con otras en la fila, el lugar que se libera es de la primera: guardarlo sería adelantarse (T-1176). Como en `take`:
  // la coordinadora no frena, y sin ella viva no hay fila
  const ahead = designatedAlive(home) && coordinatorSession({ home, env, arnes, sid }).why ? queueAhead(home, sid, now) : [];
  if (ahead.length) return { ok: false, code: 2, message: `next: en la fila ${queueText(ahead)}: cuando termine lo tuyo, el turno va para la fila; no guardo el lugar. Para tu paso siguiente, pedile turno a la ${role}.` };
  // con el candado: si la primera terminó en el medio y otra sesión publicó en ese archivo, no se pisa su turno
  const kept = underLock(last.file, () => {
    const t = readTurn(last.file);
    if (!(t && !t.hold && t.sid === sid && Number(t.pid) === Number(last.turn.pid) && t.at === last.turn.at)) return false;
    writeWhole(last.file, { ...t, next: { what: next, at: now } });
    return true;
  });
  if (!kept.value) return { ok: false, code: 2, message: `next: ${kept.ran ? 'la tarea terminó mientras guardaba el lugar' : 'no pude poner el candado del lugar'}: no quedó guardado. Pedile turno a la ${role}.` };
  return { ok: true, code: 0, message: `lugar guardado para «${next}»: cuando termine ${oneLine(last.turn.what) || 'lo que corre'}, el lugar queda tuyo ${HOLD_MS / 60000} min para arrancarlo; sin usarse, se libera solo. Es para un solo paso siguiente${pg.problem ? ` (no pude mirar la prioridad de la fila: ${pg.problem})` : ''}.` };
}

// ── El pase extra: varios pases a la vez (T-977, T-978) ─────────────────────────────────────────────────────────────
// El primer pase lleva la reserva (el modo ágil) o su marcador (el pipeline). Los demás corren con el «pase extra» que da
// la coordinadora (`extraPass`), uno por sesión en `pass-extra/<sesión>.json`: con lugar debajo del tope de pases
// (`passLimit`), sin ejecución grande corriendo y con la memoria libre en el piso (`passFloor`), medida una vez al darlo.
// Vale como una reserva (RESERVE_MS, o GRANT_MS con sus sesiones cerradas) y se termina antes cuando su pase del pipeline
// anota el resultado, o con `release --extra-pass`. Para las ejecuciones grandes y el «arrancá» de las demás sesiones, un
// pase extra frena como una reserva: su pase puede estar arrancando.
const extrasDir = (home) => path.join(coordDir(home), 'pass-extra');
const extraFile = (home, sid) => path.join(extrasDir(home), `${safeSid(sid)}.json`);

// El marcador del pipeline de una sesión, o null.
const markerOf = (home, sid) => { try { return JSON.parse(fs.readFileSync(path.join(stateDir(home), 'active', `${safeSid(sid)}.json`), 'utf8')); } catch { return null; } };

// ¿Ya se usó el extra? El de una sesión del pipeline (`story`, la historia de su marcador al darlo) se termina cuando su
// pase anota el resultado, cuando lo saltea o da por hecha la revisión (`deepReviewDone`), o cuando el marcador ya no es
// el de esa historia (se cerró, o empezó otra): si no, volvería a valer y frenaría la máquina hasta vencer. El de una
// sesión sin marcador al darlo (el modo ágil) vive hasta soltarse o vencer.
function extraUsed(home, e) {
  const m = markerOf(home, e.to);
  if (e.story) {
    if (!m || String(m.storyId) !== String(e.story) || m.deepReviewDone === true) return true;
  }
  const passes = m && Array.isArray(m.adversarialPasses) ? m.adversarialPasses : [];
  return passes.some((x) => x && x.tipo === '5b' && Date.parse(x.ts) >= e.at);
}

/**
 * Los pases extra vigentes: `[{ sid, session, what, at, to, toSession, extra: true }]`, del más viejo al más nuevo. Un
 * archivo que no se lee no cuenta y va a `problems`.
 */
function extrasInForce({ home = require('os').homedir(), now = Date.now(), problems = null } = {}) {
  let names = [];
  try { names = fs.readdirSync(extrasDir(home)).filter((n) => n.endsWith('.json')); } catch (e) {
    if (e.code !== 'ENOENT' && problems) problems.push(`los pases extra (${extrasDir(home)}) no se pueden leer (${e.code || oneLine(e.message)})`);
    return [];
  }
  const out = [];
  for (const n of names) {
    const e = readTurn(path.join(extrasDir(home), n));
    if (!e || !e.to || !Number.isFinite(e.at)) { if (problems) problems.push(`el pase extra ${n} no se puede leer`); continue; }
    if (now - e.at >= extraSpan(home, e) || (now - e.at >= GRANT_MS && !reserveAlive(home, e)) || extraUsed(home, e)) continue;
    out.push({ ...e, extra: true });
  }
  return out.sort((a, b) => a.at - b.at);
}

// Cuánto vale un pase extra: como la reserva de un pase (`reserveSpan`), hasta TURN_MAX_MS ya lanzado y con la sesión del
// pase viva; si no, RESERVE_MS
const extraSpan = (home, e) => (e.launchedAt && sessionAlive(home, e.to) ? TURN_MAX_MS : RESERVE_MS);
/** Anota que el pase del extra de `sid` se lanzó (el freno del pase ágil, al dejarlo pasar): desde ahí vale `extraSpan`. */
function markExtraLaunched({ home = require('os').homedir(), sid, now = Date.now() } = {}) {
  const file = extraFile(home, sid);
  const r = underLock(file, () => {
    const cur = readTurn(file);
    if (!cur || reserveRelation(cur, sid) !== 'for' || cur.launchedAt) return false;
    writeWhole(file, { ...cur, launchedAt: now });
    return true;
  });
  return Boolean(r.value);
}

/** Un pase extra en palabras: de quién, quién lo dio, desde cuándo y hasta cuándo vale. */
function describeExtra(home, e) {
  const until = e.at + (reserveAlive(home, e) ? extraSpan(home, e) : GRANT_MS);
  return `pase extra para «${oneLine(e.what) || 'pase adversarial'}» de ${oneLine(e.toSession) || sessionName(home, e.to)} (lo dio ${oneLine(e.session) || 'la coordinadora'}, desde las ${hhmm(e.at)}; vale hasta las ${hhmm(until)} o hasta release --extra-pass)`;
}

/**
 * Los pases que ocupan la máquina, para el tope: `{ sids, list, view }`. Cuenta una vez cada sesión con un pase en vuelo
 * (de menos de una hora), la dueña de una reserva para un pase y cada sesión con su pase extra. `list` los dice en
 * palabras. `view` es la vista del turno (`turnView`) de la que salen.
 */
function passesInUse({ home = require('os').homedir(), env = process.env, now = Date.now() } = {}) {
  const view = turnView({ home, env, now });
  const sids = new Set();
  const list = [];
  const add = (k, text) => { if (sids.has(k)) return; sids.add(k); list.push(text); };
  for (const p of view.passes.filter((x) => !x.stale)) add(p.sid || `${p.storyId}@${p.since}`, `el pase de ${p.storyId ? `la ${oneLine(p.storyId)}` : 'una sesión sin story'} (${oneLine(p.session)})`);
  if (view.reserve && PARA_UN_PASE.test(String(view.reserve.what || ''))) add(reserveOwner(view.reserve), `la reserva para «${oneLine(view.reserve.what)}» de ${reserveWho(home, view.reserve)}`);
  for (const e of view.extras) add(e.to, `el pase extra de ${oneLine(e.toSession) || sessionName(home, e.to)}`);
  return { sids, list, view };
}

/**
 * El pase extra de la coordinadora para `to`: `{ ok, code, message, already }` (code 2 = no se puede; 77 = no hay lugar
 * ahora). Lo da sólo la coordinadora, con algún pase ya ocupando la máquina (si no, va la reserva de siempre), sin
 * ejecución grande corriendo, con lugar debajo del tope (`passLimit`) y con la memoria libre en el piso (`passFloor`),
 * medida una vez; sin poder medirla no se da. Darlo de nuevo a la misma sesión renueva el suyo, sin ocupar otro lugar.
 */
function extraPass({ home = require('os').homedir(), env = process.env, arnes, to, what, now = Date.now(), readMemory = freeMemory, totalMemory = require('os').totalmem(), priorityHead } = {}) {
  const sid = env.CLAUDE_CODE_SESSION_ID || env.CODEX_SESSION_ID || null;
  const c = coordinatorSession({ home, env, arnes, sid });
  if (c.why) return { ok: false, code: 2, message: c.why.replace('da el «arrancá» o reserva el turno', 'da el pase extra') };
  const para = resolveSession(home, to);
  if (para.error) return { ok: false, code: 2, message: para.error };
  const name = sessionName(home, para.sid);
  const running = holders({ home, now });
  if (running.length) return { ok: false, code: BUSY_EXIT, message: `No doy el pase extra: corre ${running.map(describe).join(' y ')}. El pase no va al lado de una ejecución grande: esperá que termine.` };
  const used = passesInUse({ home, env, now });
  const had = used.view.extras.find((e) => reserveRelation(e, para.sid) === 'for') || null;
  const others = new Set([...used.sids].filter((k) => k !== para.sid));
  const besideText = used.list.filter((_, i) => [...used.sids][i] !== para.sid).join(' · ');
  // la reserva de otra sesión para algo que no es un pase no deja lugar a un pase: lo reservado puede ser una ejecución
  // grande, que no va al lado de un pase, y el extra frenaría a su dueña (T-1015)
  const rsvOther = used.view.reserve && !PARA_UN_PASE.test(String(used.view.reserve.what || '')) && !ownsReserve(used.view.reserve, para.sid) ? used.view.reserve : null;
  if (!others.size && rsvOther) return { ok: false, code: BUSY_EXIT, message: `No doy el pase extra: ya hay ${describeReserve(home, rsvOther)}. Lo reservado puede ser una ejecución grande, y un pase no va a su lado: se lo das cuando la reserva se suelte.` };
  if (!others.size) return { ok: false, code: 2, message: `No hay ningún pase en vuelo ni reservado: el primero va con la reserva de siempre (heavy-turn.js reserve --for "pase adversarial" --to ${para.sid}).` };
  if (used.sids.has(para.sid) && !had) return { ok: false, code: 2, message: `${name} ya tiene su pase en vuelo o reservado: no necesita un pase extra.` };
  const p = priorityGate({ home, env, arnes, now, priorityHead });
  if (p.head && p.head.sid !== para.sid && p.head.pass) return { ok: false, code: 2, message: `${priorityText(p.head)}: el pase extra va primero para ella (heavy-turn.js extra-pass --to ${p.head.sid})` };
  const limit = passLimit({ home, env, arnes, totalMemory });
  if (limit.problem) process.stderr.write(`heavy-turn: ${limit.problem}: uso el tope automático, ${limit.value}\n`);
  const inUse = others.size + 1;
  if (inUse > limit.value) {
    return { ok: false, code: BUSY_EXIT, message: `No doy el pase extra: ${limit.value === 1 ? 'va un pase por vez' : `van ${limit.value} pases a la vez como mucho`} (${limitText(limit)}) y ya ocupan la máquina ${others.size}: ${used.list.filter((_, i) => [...used.sids][i] !== para.sid).join(' · ')}. Esperá que termine uno.` };
  }
  const floor = passFloor({ home, env, arnes });
  if (floor.problem) process.stderr.write(`heavy-turn: ${floor.problem}: uso el piso de fábrica, ${floor.value} %\n`);
  let mem;
  try { mem = readMemory() || { pct: null, why: 'sin motivo' }; } catch (e) { mem = { pct: null, why: oneLine(e.message) }; }
  if (mem.pct == null) return { ok: false, code: BUSY_EXIT, message: `No doy el pase extra: no pude medir la memoria libre: ${oneLine(mem.why) || 'sin motivo'}; sin medirla no se da.` };
  if (mem.pct < floor.value) return { ok: false, code: BUSY_EXIT, message: `No doy el pase extra: la memoria libre está en ${mem.pct} %, y el pase extra se da con ${floor.value} % o más (${floorText(floor)}). Esperá que termine uno de los pases.` };
  // la historia del marcador de la sesión, si tiene: el extra se termina con ella (`extraUsed`)
  const mk = markerOf(home, para.sid);
  writeWhole(extraFile(home, para.sid), { sid, session: sessionName(home, sid), what: oneLine(what) || 'pase adversarial', at: now, to: para.sid, toSession: name, ...(mk && mk.storyId ? { story: String(mk.storyId) } : {}) });
  // la sesión ya no espera: sale de la fila, o la próxima vuelta se lo daría de nuevo
  dropWait(home, para.sid);
  return { ok: true, code: 0, already: Boolean(had), message: `pase extra para ${name}${had ? ' (renovado)' : ''}: lanza su pase al lado de ${besideText} (${inUse} de ${limit.value} pases, ${limitText(limit)}; memoria libre ${mem.pct} %, ${floorText(floor)}). Vale hasta que su pase anote el resultado, release --extra-pass, o ${RESERVE_MS / 60000} min; si al lanzarlo la memoria libre bajó de ${Math.min(PASS_WAIT_FREE_PCT, floor.value)} %, espera.` };
}

/** Suelta el pase extra de `to` (sin él, el propio): lo suelta su sesión, la que lo dio o la coordinadora. */
function releaseExtra({ home = require('os').homedir(), env = process.env, arnes, to } = {}) {
  const sid = env.CLAUDE_CODE_SESSION_ID || env.CODEX_SESSION_ID || null;
  const target = to == null ? sid : (resolveSession(home, to).sid || String(to).trim());
  if (!target) return false;
  const file = extraFile(home, target);
  const e = readTurn(file);
  if (!e) return false;
  if (reserveRelation(e, sid) === 'other' && coordinatorSession({ home, env, arnes, sid }).why) return false;
  try { fs.unlinkSync(file); return true; } catch { return false; }
}

/**
 * El lugar para pases, para quien mira (el estado de la coordinadora, el comando `passes`): `{ inUse, list, limit, floor,
 * room }`. `room` es si cabe uno más por el tope; la memoria no se mide acá.
 */
function passRoom({ home = require('os').homedir(), env = process.env, arnes, now = Date.now(), totalMemory = require('os').totalmem() } = {}) {
  const used = passesInUse({ home, env, now });
  const limit = passLimit({ home, env, arnes, totalMemory });
  const floor = passFloor({ home, env, arnes });
  return { inUse: used.sids.size, list: used.list, limit, floor, room: used.sids.size < limit.value };
}

const gatesDirIn = (state) => path.join(state, 'coordination', 'gates');
const gatesDir = (home) => gatesDirIn(stateDir(home));

/**
 * Un portón que corre sin el turno: borra la espera de su sesión (la nota y, con coordinadora, la de la fila) y, con
 * coordinadora, se anota. `{ file, error }`: `file`
 * es lo anotado (null sin coordinadora); `error`, por qué no se pudo anotar. No poder anotarlo no frena el portón, pero
 * se dice: sin la anotación, la fila pediría el «arrancá» encima de él.
 */
function gateStarted({ home = require('os').homedir(), env = process.env, arnes, pid = process.pid, what, suites, now = Date.now() } = {}) {
  const sid = env.CLAUDE_CODE_SESSION_ID || env.CODEX_SESSION_ID || null;
  clearWait(home, sid);
  if (!coordinator({ home, env, arnes })) return { file: null, error: null };
  // la espera de la fila también (T-2192): corre sus pruebas, y su «ask» le daría después un «arrancá» que no va a usar
  if (sid) dropWait(home, sid);
  const file = path.join(gatesDir(home), `${pid}.json`);
  // entera y de una, como el turno: escrita directo, se vería vacía mientras se escribe
  try {
    writeAtomic(file, JSON.stringify({ pid, sid, session: sessionName(home, sid), what: oneLine(what) || 'portón acotado', ...(Number.isInteger(suites) ? { suites } : {}), at: now }));
    return { file, error: null };
  } catch (e) {
    return { file: null, error: e.code || oneLine(e.message) };
  }
}

/** Borra la anotación del portón de `pid`. */
function gateEnded({ home = require('os').homedir(), pid = process.pid } = {}) {
  try { fs.unlinkSync(path.join(gatesDir(home), `${pid}.json`)); } catch { /* no estaba */ }
}

// Una suite liviana (menos suites que las que toman el turno, y no un portón) que corre: no ocupa el turno ni frena el
// «arrancá», pero su sesión ya está probando. La espera de suite que anotó («que termine mi suite») no la pone en la fila
// de la coordinadora mientras corre: `runningSids` la cuenta. Se anota sólo con coordinadora, que es quien la lee.
const lightDirIn = (state) => path.join(state, 'coordination', 'light');
function lightStarted({ home = require('os').homedir(), env = process.env, arnes, pid = process.pid, what, now = Date.now() } = {}) {
  const sid = env.CLAUDE_CODE_SESSION_ID || env.CODEX_SESSION_ID || null;
  if (!sid || !coordinator({ home, env, arnes })) return { file: null, error: null };
  const file = path.join(lightDirIn(stateDir(home)), `${pid}.json`);
  try {
    writeWhole(file, { pid, sid, session: sessionName(home, sid), what: oneLine(what) || 'suite liviana', at: now });
    return { file, error: null };
  } catch (e) { return { file: null, error: e.code || oneLine(e.message) }; }
}
// El pase adversarial que corre por consola (workflow-lite.js con adversarial-verify.workflow.js), fuera de la herramienta
// Workflow y sin corrida del pipeline: nada lo contaba, y el turno se repartía como si no corriera (T-1214). Se anota con
// su proceso en `passes-running/<pid>.json`, y cuenta como pase en vuelo (coordination.js heavyPassesInFlight) mientras
// el proceso vive y por menos de TURN_MAX_MS. Se anota sólo con coordinadora, que es quien reparte el turno.
const passRunDir = (home) => path.join(coordDir(home), 'passes-running');
function passStarted({ home = require('os').homedir(), env = process.env, arnes, pid = process.pid, what, now = Date.now() } = {}) {
  const sid = env.CLAUDE_CODE_SESSION_ID || env.CODEX_SESSION_ID || null;
  if (!coordinator({ home, env, arnes })) return { file: null, error: null };
  const file = path.join(passRunDir(home), `${pid}.json`);
  try {
    writeWhole(file, { pid, sid, session: sessionName(home, sid), what: oneLine(what) || 'pase adversarial', at: now });
    return { file, error: null };
  } catch (e) { return { file: null, error: e.code || oneLine(e.message) }; }
}
/**
 * El pase sin proceso propio (una herramienta Agent o Workflow) que arranca en el hueco del relevo (T-1348): no hay
 * coordinadora que le dé reserva, así que deja su lugar en `passes-running/relay-<sesión>.json` como un lugar guardado
 * (`hold`) por TURN_MAX_MS, lo que cuenta un pase de una sesión viva. Así el `take` de otra sesión lo ve y no arranca a
 * su lado. Es uno por sesión (cada agente del abanico lo pisa). Deja de contar al cerrarse la sesión (`passesRunning`) o
 * cuando ella lo suelta con `release --reserve` (`releaseReserve`). `{ file, error }`.
 */
const relayPassFile = (home, sid) => path.join(passRunDir(home), `relay-${safeSid(sid)}.json`);
function relayPassStarted({ home = require('os').homedir(), sid, what, now = Date.now() } = {}) {
  if (!sid) return { file: null, error: 'sin sesión' };
  const file = relayPassFile(home, sid);
  try {
    writeWhole(file, { pid: 0, sid, session: sessionName(home, sid), what: oneLine(what) || 'pase adversarial', at: now, hold: true, until: now + TURN_MAX_MS });
    return { file, error: null };
  } catch (e) { return { file: null, error: e.code || oneLine(e.message) }; }
}
/** Borra la anotación del pase por consola de `pid`. */
function passEnded({ home = require('os').homedir(), pid = process.pid } = {}) {
  try { fs.unlinkSync(path.join(passRunDir(home), `${pid}.json`)); } catch { /* no estaba */ }
}
/**
 * Los pases por consola que corren: `[{ pid, sid, session, what, at }]`, del más viejo al más nuevo. Los de un proceso que
 * ya no vive, o de más de TURN_MAX_MS, se descartan (y se borran). Con `problems`, la carpeta que no se lee se anota.
 */
function passesRunning({ home = require('os').homedir(), now = Date.now(), problems = null } = {}) {
  const dir = passRunDir(home);
  let names;
  try { names = fs.readdirSync(dir).filter((n) => /^(\d+|relay-[^/\\]+)\.json$/.test(n)); } catch (e) {
    if (e.code !== 'ENOENT' && problems) problems.push(`los pases por consola (${dir}) no se pueden leer (${e.code || oneLine(e.message)})`);
    return [];
  }
  const out = [];
  // el del pase del relevo no tiene proceso: vale mientras viva su sesión. Si las sesiones no se pudieron leer todas (un
  // archivo a medio escribir), la que no aparece cuenta, en la duda, como viva: como `uncertain` en heavyPassesInFlight
  let sessions = null;
  const unreadable = [];
  const relayAlive = (sid) => {
    if (!sessions) sessions = sessionsBySid(path.join(claudeDir(home), 'sessions'), unreadable, null);
    const s = sid && sessions.get(String(sid));
    return s ? s.alive : unreadable.length > 0;
  };
  for (const n of names) {
    const t = readTurn(path.join(dir, n));
    const relay = n.startsWith('relay-');
    if (inForce(t, now) && (!relay || relayAlive(t.sid))) out.push(t);
    else if (!t && alive(Number(n.split('.')[0]))) continue;
    else { try { fs.unlinkSync(path.join(dir, n)); } catch { /* otro lo borró */ } }
  }
  return out.sort((a, b) => a.at - b.at);
}

/** Borra la anotación de la suite liviana de `pid`. */
function lightEnded({ home = require('os').homedir(), pid = process.pid } = {}) {
  try { fs.unlinkSync(path.join(lightDirIn(stateDir(home)), `${pid}.json`)); } catch { /* no estaba */ }
}

/**
 * Los portones sin turno que corren: `[{ pid, sid, session, what, at }]`, del más viejo al más nuevo. Los de un proceso
 * que ya no vive, o de más de TURN_MAX_MS, se descartan (y se borran). Con `problems`, la carpeta que no se lee se anota.
 */
const gatesRunning = ({ home = require('os').homedir(), ...o } = {}) => runsIn(gatesDir(home), 'los portones en curso', o);
/** Las suites livianas que corren, igual. Sólo se muestran: no frenan nada ni ocupan el turno. */
const lightRunning = ({ home = require('os').homedir(), ...o } = {}) => runsIn(lightDirIn(stateDir(home)), 'las suites livianas en curso', o);
function runsIn(dir, which, { now = Date.now(), problems = null, unread = null } = {}) {
  let names;
  try { names = fs.readdirSync(dir).filter((n) => /^\d+\.json$/.test(n)); } catch (e) {
    if (e.code !== 'ENOENT' && problems) problems.push(`${which} (${dir}) no se pueden leer (${e.code || oneLine(e.message)})`);
    return [];
  }
  const out = [];
  for (const n of names) {
    const { turn: t, unreadable } = readSlot(path.join(dir, n));
    if (inForce(t, now)) out.push(t);
    // una que no se pudo leer de un proceso vivo se deja y se dice en `unread`: algo corre y no se sabe qué
    else if (unreadable && alive(Number(n.split('.')[0]))) { if (unread) unread.push(`${which}: ${n} no se puede leer`); } else { try { fs.unlinkSync(path.join(dir, n)); } catch { /* otro lo borró */ } }
  }
  return out.sort((a, b) => a.at - b.at);
}

// La espera anotada (`marker.js doing --waiting-for`) que es de un turno de prueba pesada: la que la sesión declaró así,
// con `--kind turno`. No se adivina por las palabras de la nota: «espera turno de empuje» o «que termine la suite de
// otro» no piden el turno, y adivinarlo por las palabras le da el «arrancá» a quien no lo pide. La de un pase
// tampoco: su lugar lo dice el marcador del pase, no este registro. Recibe la nota (`{ waitingFor, waitingKind }`).
const PASS_WAIT = /pase|adversarial/i;
const isTurnWait = (note) => Boolean(note) && typeof note === 'object' && note.waitingKind === 'turno'
  && typeof note.waitingFor === 'string' && Boolean(note.waitingFor.trim()) && !PASS_WAIT.test(note.waitingFor);

/**
 * Las sesiones que corren ahora una prueba pesada según el registro de turnos: la de cada lugar del turno y la de cada
 * portón anotado, vivos. La espera de turno que anotó una de ellas quedó vieja (la anotó después de arrancar, o nadie la
 * borró): quien lee la nota prefiere este registro. Sólo lee, desde la carpeta de estado `state`; con `problems`, lo que
 * no se puede leer se anota ahí.
 */
function runningSids({ state, now = Date.now(), problems = null } = {}) {
  const out = new Set();
  const add = (t) => { if (inForce(t, now) && t.sid) out.add(String(t.sid)); };
  for (const f of slotFilesIn(state)) add(readSlot(f, problems).turn);
  const dir = gatesDirIn(state);
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => /^\d+\.json$/.test(n)); } catch (e) {
    if (e.code !== 'ENOENT' && problems) problems.push(`los portones en curso (${dir}) no se pueden leer (${e.code || oneLine(e.message)})`);
  }
  // un portón ilegible deja a su sesión con la espera de la nota: se dice, como el lugar del turno que no se lee
  for (const n of names) add(readSlot(path.join(dir, n), problems).turn);
  // la suite liviana que corre (`lightStarted`): su sesión ya prueba, aunque no ocupe el turno
  let light = [];
  try { light = fs.readdirSync(lightDirIn(state)).filter((n) => /^\d+\.json$/.test(n)); } catch (e) {
    if (e.code !== 'ENOENT' && problems) problems.push(`las suites livianas en curso (${lightDirIn(state)}) no se pueden leer (${e.code || oneLine(e.message)})`);
  }
  for (const n of light) add(readSlot(path.join(lightDirIn(state), n), problems).turn);
  return out;
}

/**
 * Cuántas suites corre un portón anotado: el campo `suites`, o el número con que empieza su `what` («N suites de …», como
 * lo arma run-suites-json.js). Cualquier otra cosa es null: no se sabe, y quien decide lo cuenta como largo.
 */
function suitesOf(g) {
  if (g && Number.isInteger(g.suites)) return g.suites;
  const m = /^(\d+) suites de /.exec(String((g && g.what) || ''));
  return m ? Number(m[1]) : null;
}

// Los portones en curso para decidir al lado del pase: la carpeta que no se lee no frena, pero se dice.
function gatesRead({ home, now }) {
  const problems = [];
  const out = gatesRunning({ home, now, problems });
  if (problems.length) process.stderr.write(`heavy-turn: no pude ver los portones en curso (${oneLine(problems.join(' · '))}): lo que no leí no frena\n`);
  return out;
}

const describeGate = (g) => `${oneLine(g.session) || 'una sesión sin nombre'} (${suitesOf(g) == null ? 'sin cantidad conocida de' : suitesOf(g)} suites, desde las ${hhmm(g.at)})`;

/**
 * La memoria libre del sistema, en porcentaje: `{ pct, why }`, con `pct` null y el motivo cuando no se puede leer. En macOS,
 * «System-wide memory free percentage» de `memory_pressure -Q`; en Linux, `MemAvailable` sobre `MemTotal`. En otro
 * sistema no se mide.
 */
function freeMemory({ platform = process.platform, run, readFile } = {}) {
  try {
    if (platform === 'darwin') {
      const text = (run || (() => require('child_process').execFileSync('memory_pressure', ['-Q'], { encoding: 'utf8', timeout: 5000, windowsHide: true })))();
      const m = /memory free percentage:\s*(\d+)\s*%/i.exec(String(text));
      return m ? { pct: Number(m[1]), why: null } : { pct: null, why: 'memory_pressure no dio el porcentaje' };
    }
    if (platform === 'linux') {
      const text = String((readFile || ((p) => fs.readFileSync(p, 'utf8')))('/proc/meminfo'));
      const kb = (k) => { const m = new RegExp(`^${k}:\\s*(\\d+)\\s*kB`, 'm').exec(text); return m ? Number(m[1]) : null; };
      const total = kb('MemTotal');
      const avail = kb('MemAvailable');
      return total && avail != null ? { pct: Math.round((avail / total) * 100), why: null } : { pct: null, why: '/proc/meminfo no trae MemTotal y MemAvailable' };
    }
    return { pct: null, why: `no sé medirla en ${platform}` };
  } catch (e) { return { pct: null, why: oneLine(e.message) }; }
}

/**
 * La memoria de intercambio libre, en porcentaje: `{ pct, why, none }`. Es lo que se acaba antes de que Claude Code cierre
 * sesiones quietas, aunque la memoria libre del sistema parezca de sobra. En macOS, `sysctl vm.swapusage`; sin
 * intercambio en uso (total 0), `none: true` y `pct` null. En otro sistema no se mide: `pct` null con el motivo.
 */
function swapFree({ platform = process.platform, run } = {}) {
  if (platform !== 'darwin') return { pct: null, why: `no sé medirla en ${platform}`, none: false };
  try {
    // con el idioma fijo: en castellano, sysctl escribe el decimal con coma («7168,00M»); igual se aceptan las dos formas
    const text = String((run || (() => require('child_process').execFileSync('sysctl', ['vm.swapusage'], { encoding: 'utf8', timeout: 5000, windowsHide: true, env: require('../lib/clean-git-env.js').idiomaFijo(process.env) })))());
    const mb = (k) => { const m = new RegExp(`${k}\\s*=\\s*(\\d+(?:[.,]\\d+)?)([KMGT])`, 'i').exec(text); return m ? Number(m[1].replace(',', '.')) * ({ K: 1 / 1024, M: 1, G: 1024, T: 1048576 }[m[2].toUpperCase()]) : null; };
    const total = mb('total');
    const free = mb('free');
    if (total == null || free == null) return { pct: null, why: 'sysctl vm.swapusage no dio el total y lo libre', none: false };
    if (total === 0) return { pct: null, why: 'sin memoria de intercambio en uso', none: true };
    // hacia abajo: un 14,6 % libre es menos del 15 %, y redondeado diría 15 y no avisaría
    return { pct: Math.floor((free / total) * 100), why: null, none: false };
  } catch (e) { return { pct: null, why: oneLine(e.message), none: false }; }
}

/**
 * Los procesos del usuario contra su tope: `{ used, max, pct, why }`. Con el tope no arranca ningún comando, ni los
 * ganchos ni los frenos. En macOS, `sysctl -n kern.maxprocperuid` y `ps -U <uid>`; `run(cmd, args)` reemplaza la consola
 * en las pruebas. En otro sistema no se mide: `pct` null con el motivo.
 */
function userProcs({ platform = process.platform, run, uid = typeof process.getuid === 'function' ? process.getuid() : null } = {}) {
  const none = (why) => ({ used: null, max: null, pct: null, why });
  if (platform !== 'darwin') return none(`no sé medirlos en ${platform}`);
  try {
    const exec = run || ((cmd, args) => require('child_process').execFileSync(cmd, args, { encoding: 'utf8', timeout: 5000, windowsHide: true }));
    const max = Number(String(exec('sysctl', ['-n', 'kern.maxprocperuid'])).trim());
    if (!Number.isInteger(max) || max <= 0) return none('sysctl kern.maxprocperuid no dio un número');
    const used = String(exec('ps', ['-U', String(uid), '-o', 'pid='])).split('\n').filter((l) => /^\s*\d+\s*$/.test(l)).length;
    if (!used) return none('ps no listó ningún proceso del usuario');
    // hacia abajo: un 69,9 % no es el 70 %
    return { used, max, pct: Math.floor((used / max) * 100), why: null };
  } catch (e) { return none(oneLine(e.message)); }
}

// Los procesos huérfanos que comen CPU (9/12: 32 «yes» de una carga de prueba suelta, con padre 1, llevaron la MacBook a
// carga 100 durante casi una hora). Cuenta los de la persona sin padre: padre 1 en Mac y Linux, o en Linux el gestor de
// usuario de systemd (que adopta los huérfanos de su sesión); en Windows, un padre que ya no existe o que nació después
// (su pid se reusó), de la misma sesión de Windows. Con 5 minutos de vida o más y comiendo CPU: SOSTENIDA (tiempo de CPU
// ÷ vida, ORPHAN_MIN_CPU o más) o AHORA (el % de `ps`, que en Mac es el del último minuto, ORPHAN_MIN_CPU o más, con
// ORPHAN_MIN_CPU_S de CPU acumulada): la sostenida sola no ve uno viejo que se trabó hace poco, ni el que la Mac dormida
// diluyó. En Mac, lo del sistema y lo de una app (`/System/`, `/usr/libexec/`, dentro de un `.app`) no cuenta: también
// tiene padre 1 (lo lanza launchd) y puede trabajar de verdad. Sólo el nombre del programa, nunca sus argumentos.
// `{ groups: [{ name, count, minAgeMin, maxAgeMin, cpuPct, pids }], why }`; sin poder medir, `groups: null` con el motivo.
const ORPHAN_MIN_AGE_S = 5 * 60;
const ORPHAN_MIN_CPU = 0.5;
const ORPHAN_MIN_CPU_S = 5 * 60;
/** `[[dd-]hh:]mm:ss[.xx]` (el `etime` y el `time` de `ps`, en Mac y en Linux) a segundos, o null. */
function psSeconds(text) {
  const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$/.exec(String(text).trim());
  if (!m) return null;
  return Number(m[1] || 0) * 86400 + Number(m[2] || 0) * 3600 + Number(m[3]) * 60 + Number(m[4]);
}
/** El nombre del programa para la línea: sin la carpeta, sin caracteres de control ni comillas angulares, corto. */
function programName(raw) {
  const base = String(raw).trim().replace(/\s*<defunct>$/, '').split(/[\\/]/).pop();
  return base.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}«»]/gu, '').slice(0, 40) || '?';
}
// Lo que en Mac lanza launchd y puede trabajar de verdad: el sistema y las apps.
const MAC_LEGIT = /^\/System\/|^\/usr\/libexec\/|\.app\//;
// El pid 1 que hace de init del sistema: con otro (un contenedor, donde el pid 1 es el punto de entrada), «padre 1» no
// quiere decir huérfano.
const INIT_NAMES = new Set(['launchd', 'systemd', 'init']);
function orphanHogs({ platform = process.platform, run, uid = typeof process.geteuid === 'function' ? process.geteuid() : null } = {}) {
  const none = (why) => ({ groups: null, why });
  const exec = run || ((cmd, args) => require('child_process').execFileSync(cmd, args, {
    encoding: 'utf8', timeout: platform === 'win32' ? 15000 : 5000, windowsHide: true, maxBuffer: 16 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'], env: require('../lib/clean-git-env.js').idiomaFijo(process.env),
  }));
  const rows = [];
  try {
    if (platform === 'win32') {
      // sin CommandLine: el nombre, los tiempos de CPU (en unidades de 100 ns) y la fecha de inicio. Un error de la
      // consulta corta (Stop), y la primera línea dice cuántos procesos vio: sin ella, o con cero, no se midió
      const ps = "$ErrorActionPreference='Stop'; $s=(Get-Process -Id $PID).SessionId; $all=@(Get-CimInstance Win32_Process);"
        + " '#{0}' -f $all.Count; $born=@{}; foreach($p in $all){$born[[int64]$p.ProcessId]=$p.CreationDate}; $now=Get-Date;"
        + " foreach($p in $all){ if($p.SessionId -eq $s -and $p.CreationDate){ $pp=[int64]$p.ParentProcessId;"
        + " if(-not $born.ContainsKey($pp) -or ($born[$pp] -and $born[$pp] -gt $p.CreationDate)){"
        + " '{0}|{1}|{2}|{3}' -f $p.ProcessId, $p.Name, [int64](($p.UserModeTime+$p.KernelModeTime)/10000000), [int64]($now-$p.CreationDate).TotalSeconds } } }";
      const out = String(exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps])).split(/\r?\n/);
      const seen = out.map((l) => /^#(\d+)$/.exec(l.trim())).find(Boolean);
      if (!seen || Number(seen[1]) === 0) return none('PowerShell no listó ningún proceso');
      for (const line of out) {
        const m = /^(\d+)\|(.+)\|(\d+)\|(\d+)$/.exec(line.trim());
        if (m) rows.push({ pid: Number(m[1]), name: m[2], cpuS: Number(m[3]), ageS: Number(m[4]), nowPct: null });
      }
    } else if (platform === 'darwin' || platform === 'linux') {
      if (uid == null) return none('no sé el usuario de este proceso');
      const procs = [];
      let unread = 0;
      for (const line of String(exec('ps', ['-A', '-o', 'pid=,ppid=,uid=,etime=,time=,pcpu=,stat=,comm='])).split('\n')) {
        if (!line.trim()) continue;
        const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+([\d.,]+)\s+(\S+)(?:\s+([^\n]*))?$/.exec(line);
        if (!m) { unread++; continue; }
        procs.push({ pid: Number(m[1]), ppid: Number(m[2]), uid: Number(m[3]), ageS: psSeconds(m[4]), cpuS: psSeconds(m[5]), nowPct: Number(m[6].replace(',', '.')), stat: m[7], comm: m[8] || '' });
      }
      if (!procs.length) return none('ps no listó ningún proceso');
      const init = procs.find((p) => p.pid === 1);
      if (init && !INIT_NAMES.has(programName(init.comm))) return none(`el pid 1 no es el init del sistema (${programName(init.comm)})`);
      // en Linux, el gestor de usuario de systemd (hijo del init) adopta los huérfanos de la sesión
      const adopters = new Set([1]);
      if (platform === 'linux') for (const p of procs) if (p.ppid === 1 && p.uid === Number(uid) && programName(p.comm) === 'systemd') adopters.add(p.pid);
      let candidates = 0;
      let badTimes = 0;
      for (const p of procs) {
        if (!adopters.has(p.ppid) || p.uid !== Number(uid) || p.pid === 1 || adopters.has(p.pid) || /^Z/.test(p.stat)) continue;
        if (platform === 'darwin' && MAC_LEGIT.test(p.comm)) continue;
        candidates++;
        if (p.ageS == null || p.cpuS == null) { badTimes++; continue; }
        rows.push({ pid: p.pid, name: p.comm, cpuS: p.cpuS, ageS: p.ageS, nowPct: p.nowPct });
      }
      // con candidatos y ninguno con la edad y la CPU legibles (un formato de `ps` que no se entiende), no se midió
      if (candidates && badTimes === candidates) return none('no entendí la edad ni la CPU que da ps');
      if (unread && unread > procs.length) return none('no entendí la salida de ps');
    } else return none(`no sé medirlos en ${platform}`);
  } catch (e) { return none(oneLine(e.message)); }
  const hogs = rows.filter((r) => r.ageS >= ORPHAN_MIN_AGE_S
    && (r.cpuS / r.ageS >= ORPHAN_MIN_CPU || (r.nowPct != null && r.nowPct >= ORPHAN_MIN_CPU * 100 && r.cpuS >= ORPHAN_MIN_CPU_S)));
  const byName = new Map();
  for (const r of hogs) {
    const name = programName(r.name);
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push(r);
  }
  const groups = [...byName].map(([name, rs]) => ({
    name,
    count: rs.length,
    minAgeMin: Math.floor(Math.min(...rs.map((r) => r.ageS)) / 60),
    maxAgeMin: Math.floor(Math.max(...rs.map((r) => r.ageS)) / 60),
    // la CPU de ahora si se sabe, si no la sostenida; hacia abajo, como los otros porcentajes
    cpuPct: Math.floor(rs.reduce((a, r) => a + (r.nowPct != null ? Math.max(r.nowPct / 100, r.cpuS / r.ageS) : r.cpuS / r.ageS), 0) / rs.length * 100),
    pids: rs.map((r) => r.pid).sort((a, b) => a - b),
  })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  return { groups, why: null };
}

/**
 * Si un portón acotado de `suites` suites puede correr ahora: `{ ok, message, pass, reserve, note }`. Sin coordinadora, o
 * sin un pase en vuelo ni una reserva de otra sesión, sí, y la memoria no se mira. Con un pase en vuelo, o con el turno
 * reservado para otra sesión (su pase o sus revisores pueden estar arrancando, todavía sin anotarse: T-853), sólo si son
 * `BESIDE_PASS_MAX_SUITES` o menos, no hay otro portón al lado y la memoria libre llega al piso. `pass` es el pase al
 * lado y `reserve` la reserva al lado, para la relectura.
 */
function besidePass({ home = require('os').homedir(), env = process.env, arnes, pid = process.pid, suites, now = Date.now(), readMemory = freeMemory, suspended = suspendedHere } = {}) {
  const role = coordinator({ home, env, arnes });
  if (!role) return { ok: true, pass: null, reserve: null };
  // con el modo suspendido en este repo (T-1295), el portón corre al lado de lo que haya, como sin turno
  const susp = suspended({ home, env, arnes, now, note: false });
  if (susp) return { ok: true, pass: null, reserve: null, suspended: susp.hasta };
  const sid = env.CLAUDE_CODE_SESSION_ID || env.CODEX_SESSION_ID || null;
  const view = turnView({ home, env, now, sid });
  const { pass, passNote } = view;
  // no poder mirar la reserva no frena, pero se dice, como con el pase
  const note = [passNote, !pass && view.reserveNote].filter(Boolean).join('; ') || null;
  if (note) process.stderr.write(`heavy-turn: ${note}\n`);
  // la reserva de esta sesión no la frena: es su turno. La dueña es la de `--to`; la coordinadora que la puso para otra
  // sesión no es la dueña, y su portón grande pesa igual al lado de lo reservado
  // un pase extra de otra sesión (o dado por ésta para otra) cuenta igual: su pase puede estar arrancando (T-977)
  const reserve = pass ? null : (view.reserveIs === 'setter' || view.reserveIs === 'other') ? view.reserve : (view.extras.find((e) => e.rel !== 'for') || null);
  if (!pass && !reserve) return { ok: true, pass: null, reserve: null, note };
  const what = pass
    ? `Hay un pase adversarial en vuelo en esta máquina: pase adversarial de la ${oneLine(pass.storyId) || 'sin story'} (${oneLine(pass.session)}, desde las ${hhmmIso(pass.since)})`
    : `Hay ${reserve.extra ? `un ${describeExtra(home, reserve)}` : describeReserve(home, reserve)}`;
  const beside = pass ? 'del pase' : 'de lo reservado';
  const tail = pass
    ? `Esperá su resultado, o pedile turno a la ${role} (guides/coordination.md, «Lo pesado, con turno»).`
    : `Esperá que se suelte, o pedile turno a la ${role} (guides/coordination.md, «Lo pesado, con turno»).`;
  const no = (message) => ({ ok: false, pass, reserve, note, message });
  if (!(Number.isInteger(suites) && suites <= BESIDE_PASS_MAX_SUITES)) {
    return no(`${what}, y este portón corre ${Number.isInteger(suites) ? suites : 'una cantidad desconocida de'} suites: al lado ${beside} corre uno de ${BESIDE_PASS_MAX_SUITES} suites o menos. ${tail}`);
  }
  const others = gatesRead({ home, now }).filter((g) => Number(g.pid) !== pid);
  if (others.length) return no(`${what}, y al lado ya corre otro portón: ${describeGate(others[0])}. Al lado ${beside} va uno solo: esperá que termine. ${tail}`);
  let mem;
  try { mem = readMemory(); } catch (e) { mem = { pct: null, why: oneLine(e.message) }; }
  if (!mem || mem.pct == null) process.stderr.write(`heavy-turn: no pude medir la memoria libre: ${oneLine(mem && mem.why) || 'sin motivo'}; no frena\n`);
  else if (mem.pct < BESIDE_PASS_MIN_FREE_PCT) return no(`${what}, y la memoria libre está en ${mem.pct} %: al lado ${beside} se corre con ${BESIDE_PASS_MIN_FREE_PCT} % o más. ${tail}`);
  return { ok: true, pass, reserve, note };
}

/**
 * Después de anotarse al lado de un pase o de una reserva ajena: sigue sólo el primero de los portones anotados (menor
 * `at`; a igual hora, menor proceso). El que pierde borra su registro y dice cuál sigue: `{ ok, message }`.
 */
function besideRecheck({ home = require('os').homedir(), pid = process.pid, now = Date.now() } = {}) {
  const all = gatesRead({ home, now });
  const mine = all.find((g) => Number(g.pid) === pid);
  if (!mine) return { ok: true };
  const first = all.filter((g) => g.at < mine.at || (g.at === mine.at && Number(g.pid) < pid))[0];
  if (!first) return { ok: true };
  gateEnded({ home, pid });
  return { ok: false, message: `Al lado del pase adversarial o de lo reservado ya arrancó otro portón: ${describeGate(first)}. Al lado va uno solo: esperá que termine (guides/coordination.md, «Lo pesado, con turno»).` };
}

/**
 * Suelta el lugar del turno de `pid`, el que sea. El de otro proceso no se toca, ni un lugar guardado (ése se suelta con
 * `releaseHeld`). El que tiene guardado el paso siguiente (`next`, T-1123) no se borra: queda guardado para esa sesión
 * HOLD_MS. Su `pid` pasa a ser el del proceso de la sesión, que sigue vivo: una copia del arnés de antes de este cambio
 * (el corredor carga el heavy-turn.js del repo que prueba) lo ve como una ejecución que corre y no lo saca, y un proceso
 * nuevo que reciba el número del primer paso no se confunde con él.
 */
function release({ home = require('os').homedir(), pid = process.pid, now = Date.now() } = {}) {
  let done = false;
  for (const file of slotFiles(home)) {
    const t = readTurn(file);
    if (!t || t.hold || Number(t.pid) !== pid) continue;
    if (t.next && t.sid) {
      const s = sessionsBySid(path.join(claudeDir(home), 'sessions'), [], null).get(String(t.sid));
      const keeper = s && s.alive && Number.isInteger(Number(s.pid)) && Number(s.pid) > 0 ? Number(s.pid) : null;
      const r = keeper ? underLock(file, () => {
        const cur = readTurn(file);
        if (!(cur && !cur.hold && Number(cur.pid) === pid)) return false;
        writeWhole(file, { pid: keeper, step: pid, sid: cur.sid, session: cur.session, what: oneLine(cur.next ? cur.next.what : t.next.what), after: oneLine(cur.what), at: now, hold: true, until: now + HOLD_MS });
        return true;
      }) : { ran: false, value: false };
      if (r.value) { done = true; continue; }
      process.stderr.write(`heavy-turn: no pude guardar el lugar para el paso siguiente (${keeper ? 'no pude poner el candado del lugar' : 'no encontré viva la sesión que lo guardó'}): lo suelto\n`);
    }
    try { fs.unlinkSync(file); done = true; } catch (e) {
      // ya no está: otro lo sacó. Si está y no se pudo borrar, queda tomado hasta vencer: se dice
      if (e.code !== 'ENOENT') process.stderr.write(`heavy-turn: no pude soltar el lugar del turno ${file} (${e.code || oneLine(e.message)}): queda tomado hasta que el proceso termine o venza\n`);
    }
  }
  return done;
}

// ── El tope de pruebas de un dev de producto (historia 9.29) ────────────────────────────────────────────────────────
// Sin coordinadora viva, dos o tres sesiones de un dev pueden correr las pruebas de sus productos juntas y congelarle la
// máquina. Si el dev escribe la misma clave de la coordinadora, `coordination.max_heavy_runs` (en su máquina o en el
// perfil; gana la máquina), el portón de pruebas de un producto (test-gate.sh) toma un lugar del turno antes de correr y
// lo suelta al terminar (`capWait`). Con el tope lleno espera, dice quién corre y desde qué hora, y arranca solo cuando
// se libera un lugar. Sin la clave escrita no hay tope y no se dice nada; con coordinadora viva tampoco cambia nada: ahí
// las pruebas de un producto siguen sin turno, como antes. Las suites del arnés no pasan por acá (piden `take`).
//
// La espera mira cada CAP_POLL_MS y queda anotada en la fila (`suite-waits/tope/espera-<llave>.json`), una por sesión,
// repo y proyecto, con su hora y un latido. Un comando cortado (la herramienta de la sesión corta los largos) y repetido
// sigue la cuenta si su espera latió hace menos de CAP_BEAT_MS; otra tanda empieza de cero. Toma el lugar la espera viva
// más vieja: una sesión que encadena tandas no se adelanta a la que espera. A los CAP_WAIT_MS corre igual, ocupa un lugar
// de más (así las otras cuentan bien) y deja un renglón `heavy-run-cap` en gates.log. Nunca se corta lo que ya corre.
const CAP_WAIT_MS = 30 * 60000;
const CAP_BEAT_MS = 2 * 60000;
// el latido se escribe cada tanto, no en cada vuelta: la oficina vigila la carpeta de la coordinación
const CAP_BEAT_EVERY_MS = 30000;
const CAP_POLL_MS = 5000;
// Lo que contesta `take --wait`: 0 = tomó un lugar (soltarlo al terminar); RUN_FREE = corre sin lugar (sin tope, con
// coordinadora o vencida sin lugar que tomar); DONT_RUN = no corre (el portón que esperaba ya no está, u otra corrida
// del mismo portón siguió su espera).
const CAP_RUN_FREE = 10;
const CAP_DONT_RUN = 11;
const capWaitsDir = (home) => path.join(waitsDir(home), 'tope');
const capKey = (s) => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 16);

/**
 * El tope de pruebas a la vez de un dev de producto: `{ limit, problem }`. `limit` null = sin tope: la clave no está
 * escrita, hay coordinadora viva (manda la suya, que no toca las pruebas de un producto) o el turno está apagado
 * (TYCON_SUITE_TURN=0). Un valor roto también es sin tope, con el motivo en `problem`.
 */
function productCap({ home = require('os').homedir(), env = process.env, arnes } = {}) {
  if (env.TYCON_SUITE_TURN === '0') return { limit: null, problem: null };
  const r = configured('max_heavy_runs', null, 'el tope de pruebas a la vez', { home, env, arnes });
  // sin escribir, la configuración da el valor de fábrica de la coordinadora (origen `sin-valor`): para un producto es «sin tope»
  if (!r.problem && (r.value == null || r.origin === 'sin-valor')) return { limit: null, problem: null };
  // una máquina con coordinadora designada (viva o en el hueco del relevo), o con el turno del arnés prendido a mano, sigue
  // con su turno de siempre: un lugar del producto ahí haría esperar a las suites del arnés
  if (env.TYCON_SUITE_TURN === '1') return { limit: null, problem: null };
  const d = designacionVigente({ home });
  if (d && !d.error && d.sesion) return { limit: null, problem: null };
  if (r.problem) return { limit: null, problem: r.problem };
  if (!(Number.isInteger(r.value) && r.value >= 1 && r.value <= MAX_HEAVY_SLOTS)) return { limit: null, problem: `el tope de pruebas a la vez no vale (${oneLine(r.value)})` };
  return { limit: r.value, origin: r.origin, problem: null };
}

// El valor roto se dice una vez por sesión; sin sesión (una terminal), cada vez.
function capWarnOnce(home, sid, problem, out) {
  const file = sid ? path.join(capWaitsDir(home), `aviso-${capKey(sid)}.json`) : null;
  if (file && fs.existsSync(file)) return;
  out(`heavy-turn: ${problem}: las pruebas corren sin tope (coordination.max_heavy_runs va de 1 a ${MAX_HEAVY_SLOTS})`);
  if (file) { try { writeWhole(file, { sid, problem: oneLine(problem), at: Date.now() }); } catch { /* se vuelve a decir */ } }
}

/**
 * Las esperas del tope que siguen vivas: `[{ key, sid, session, at, pid }]`, de la más vieja a la más nueva. Una que no
 * latió en CAP_BEAT_MS se borra; la de un portón que ya no vive no cuenta, pero queda hasta vencer su latido: es la que
 * sigue un comando repetido.
 */
function capWaiters(home, now) {
  let names = [];
  try { names = fs.readdirSync(capWaitsDir(home)).filter((n) => /^espera-[0-9a-f]+\.json$/.test(n)); } catch { return []; }
  const out = [];
  for (const n of names) {
    const file = path.join(capWaitsDir(home), n);
    const w = readTurn(file);
    if (!w || !Number.isFinite(w.beat) || now - w.beat >= CAP_BEAT_MS) { try { fs.unlinkSync(file); } catch { /* otro la sacó */ } continue; }
    if (alive(Number(w.pid)) && Number.isFinite(w.at)) out.push({ key: n.slice(7, -5), sid: w.sid || null, session: w.session, at: w.at, pid: Number(w.pid) });
  }
  return out.sort((a, b) => (a.at - b.at) || a.key.localeCompare(b.key));
}

// La espera también va en la nota de la sesión, como cualquier espera de turno: así /wip y la oficina la muestran. Una
// espera que la sesión ya declaró no se pisa; una del tope sí. Devuelve si la escribió.
const CAP_NOTE = 'tope de pruebas: ';
const capNoteFile = (home, sid) => path.join(stateDir(home), 'doing', `${String(sid).replace(/[/\\]/g, '_')}.json`);
function capNoteDoing(home, sid, text, at) {
  if (!sid) return false;
  const file = capNoteFile(home, sid);
  let prev = null;
  try { prev = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { prev = null; }
  if (prev && prev.waitingFor && !String(prev.waitingFor).startsWith(CAP_NOTE)) return false;
  try {
    writeWhole(file, { ...(prev || {}), ...(prev && prev.at ? {} : { at: new Date(at).toISOString() }), waitingFor: text, waitingSince: new Date(at).toISOString(), waitingKind: 'turno' });
    return true;
  } catch { return false; }
}
function capClearDoing(home, sid, text) {
  try {
    const note = JSON.parse(fs.readFileSync(capNoteFile(home, sid), 'utf8'));
    if (note && note.waitingFor === text) clearWait(home, sid);
  } catch { /* sin nota: nada que sacar */ }
}

// Una espera cortada por una señal no alcanza a sacar su nota (duerme sin ceder el control). La saca el portón siguiente
// de la misma sesión, si ninguna otra espera viva de esa sesión la sostiene.
function capClearLeftover(home, sid, key, now) {
  if (!sid) return;
  try {
    const note = JSON.parse(fs.readFileSync(capNoteFile(home, sid), 'utf8'));
    if (!note || !String(note.waitingFor || '').startsWith(CAP_NOTE)) return;
    if (capWaiters(home, now).some((w) => w.sid === sid && w.key !== key)) return;
    clearWait(home, sid);
  } catch { /* sin nota: nada que sacar */ }
}

/**
 * La espera del tope de pruebas de un producto para el portón `pid` (el número de test-gate.sh): `{ code, took,
 * overdue, message }`, con `code` en 0, CAP_RUN_FREE o CAP_DONT_RUN. Sin tope contesta enseguida y sin decir nada. El
 * primer renglón de la espera sale enseguida, por `out`. `clock` y `sleep` son para las pruebas.
 */
function capWait({ home = require('os').homedir(), env = process.env, arnes, pid, what, repo = process.cwd(), scope = '', clock = Date.now, sleep = null, pollMs = CAP_POLL_MS, out = (s) => process.stderr.write(`${s}\n`) } = {}) {
  const sid = env.CLAUDE_CODE_SESSION_ID || env.CODEX_SESSION_ID || null;
  const cap = productCap({ home, env, arnes });
  if (!cap.limit) {
    if (cap.problem) capWarnOnce(home, sid, cap.problem, out);
    return { code: CAP_RUN_FREE, took: false, overdue: false, message: null };
  }
  const pause = sleep || ((ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms));
  let repoKey;
  try { repoKey = fs.realpathSync(repo); } catch { repoKey = path.resolve(String(repo)); }
  const sameGate = `${sid || 'sin-sesion'}\n${repoKey}\n${scope || ''}`;
  // la espera de otro portón vivo con la misma clave (dos terminales sin id de sesión en el mismo repo) no es un comando
  // cortado y repetido: ésta espera aparte, con su propio archivo, y la otra sigue la suya. Un comando cortado y repetido
  // sigue la espera de su portón muerto, esté en el archivo común o en uno aparte (la más vieja, si hay varias)
  const gate = capKey(sameGate);
  const t0 = clock();
  let orphan = null;
  let twinAlive = false;
  let names = [];
  try { names = fs.readdirSync(capWaitsDir(home)).filter((n) => /^espera-[0-9a-f]+\.json$/.test(n)); } catch { names = []; }
  for (const n of names) {
    const k = n.slice(7, -5);
    const w = readTurn(path.join(capWaitsDir(home), n));
    if (!w || (k !== gate && w.gate !== gate) || !Number.isFinite(w.at) || !Number.isFinite(w.beat) || t0 - w.beat >= CAP_BEAT_MS) continue;
    const wPid = Number(w.pid);
    if (wPid !== pid && alive(wPid)) { if (k === gate) twinAlive = true; continue; }
    if (!orphan || w.at < orphan.at) orphan = { key: k, at: w.at };
  }
  const key = orphan ? orphan.key : (twinAlive ? capKey(`${sameGate}\n${pid}`) : gate);
  const file = path.join(capWaitsDir(home), `espera-${key}.json`);
  const label = oneLine(what) || 'pruebas de un producto';
  const session = sessionName(home, sid) || 'una terminal';
  const files = slotFiles(home);
  fs.mkdirSync(path.dirname(files[0]), { recursive: true });
  const ours = () => { const w = readTurn(file); return Boolean(w) && Number(w.pid) === pid; };
  let rec = null;
  let noteText = null;
  const finish = () => {
    if (ours()) { try { fs.unlinkSync(file); } catch { /* ya no está */ } }
    if (noteText) capClearDoing(home, sid, noteText);
  };
  const start = clock();
  capClearLeftover(home, sid, key, start);
  const prev = readTurn(file);
  let at = null;
  if (prev && Number.isFinite(prev.at) && Number.isFinite(prev.beat) && start - prev.beat < CAP_BEAT_MS) {
    // un comando cortado y repetido: sigue la cuenta de la espera de antes, que deja de ser de su portón viejo
    at = prev.at;
    rec = { ...prev, pid, beat: start };
    writeWhole(file, rec);
    const text = `${CAP_NOTE}sigo la espera que empezó a las ${hhmm(at)}`;
    noteText = capNoteDoing(home, sid, text, at) ? text : null;
    out(`heavy-turn: tope de pruebas: sigo la espera que empezó a las ${hhmm(at)}; a las ${hhmm(at + CAP_WAIT_MS)} corre igual`);
  } else if (prev) {
    try { fs.unlinkSync(file); } catch { /* otro la sacó */ }
  }
  let lastBeat = start;
  const place = (now, extra) => ({ pid, sid, session, what: label, at: now, cap: true, ...extra });
  const tryPlace = (list, now, extra) => {
    const free = list.map((f) => readSlot(f)).find((s) => !s.unreadable && !inForce(s.turn, now));
    if (!free) return false;
    evict(free.file, now);
    return publish(free.file, place(now, extra));
  };
  for (;;) {
    const now = clock();
    if (!alive(pid)) { finish(); return { code: CAP_DONT_RUN, took: false, overdue: false, message: 'el portón que esperaba el tope de pruebas ya no corre' }; }
    if (rec && !ours() && fs.existsSync(file)) return { code: CAP_DONT_RUN, took: false, overdue: false, message: 'otra ejecución de este mismo portón siguió la espera del tope de pruebas' };
    let running = holders({ home, now });
    const ahead = capWaiters(home, now).filter((w) => w.key !== key && (at == null || w.at < at || (w.at === at && w.key < key)));
    if (running.length < cap.limit && !ahead.length && tryPlace(files.slice(0, cap.limit), now)) {
      // dos portones que contaron a la vez pueden pasar el tope cuando una espera vencida ocupa un lugar de más: quien lo
      // ve pasado suelta el suyo y sigue en la fila, por hora
      const after = holders({ home, now: clock() });
      if (after.length <= cap.limit) {
        finish();
        if (rec) out(`heavy-turn: tope de pruebas: arranco (esperé desde las ${hhmm(at)})`);
        return { code: 0, took: true, overdue: false, message: null };
      }
      release({ home, pid });
      running = after.filter((x) => Number(x.pid) !== pid);
    }
    if (at != null && now - at >= CAP_WAIT_MS) {
      // vencida: corre igual, con un lugar de más si queda alguno de los MAX_HEAVY_SLOTS, para que las otras cuenten bien
      const took = tryPlace(files, now, { overdue: true });
      try {
        fs.appendFileSync(path.join(stateDir(home), 'gates.log'), `${JSON.stringify({ ts: new Date(now).toISOString(), name: 'heavy-run-cap', status: 'overdue', sesion: sid, repo: repoKey, scope: scope || '', waitedMin: Math.round((now - at) / 60000), limit: cap.limit, running: running.length })}\n`);
      } catch { /* un registro que no se escribe no frena las pruebas */ }
      finish();
      out(`heavy-turn: tope de pruebas: pasaron ${Math.round(CAP_WAIT_MS / 60000)} min esperando (desde las ${hhmm(at)}): corro igual${took ? ', con un lugar de más' : ''}, y queda anotado`);
      return { code: took ? 0 : CAP_RUN_FREE, took, overdue: true, message: null };
    }
    if (!rec) {
      at = at == null ? now : at;
      rec = { sid, session, pid, gate, repo: repoKey, scope: scope || '', what: label, at, beat: now };
      try { writeWhole(file, rec); } catch (e) { out(`heavy-turn: no pude anotar la espera del tope de pruebas (${e.code || oneLine(e.message)}): espero igual`); }
      const who = running.length >= cap.limit
        ? `corren ${running.length} de ${cap.limit} (${running.map((t) => `${oneLine(t.session) || 'una sesión sin nombre'}, desde las ${hhmm(t.at)}`).join('; ')})`
        : ahead.length
          ? `hay lugar, pero antes ${ahead.length === 1 ? 'espera' : 'esperan'} ${ahead.map((w) => `${oneLine(w.session) || 'una sesión sin nombre'} (desde las ${hhmm(w.at)})`).join(', ')}`
          : `hay lugar, pero no lo pude tomar todavía (otro portón lo tomó a la vez, o un lugar no se pudo leer)`;
      noteText = capNoteDoing(home, sid, `${CAP_NOTE}${who}`, at) ? `${CAP_NOTE}${who}` : null;
      out(`heavy-turn: tope de pruebas — espera: ${who}. Arranca sola cuando se libere un lugar; a las ${hhmm(at + CAP_WAIT_MS)} corre igual. Si la herramienta corta los comandos largos, corré el portón de fondo.`);
    } else if (now - lastBeat >= CAP_BEAT_EVERY_MS) {
      rec = { ...rec, pid, beat: now };
      try { writeWhole(file, rec); } catch { /* el próximo latido lo intenta de nuevo */ }
      lastBeat = now;
    }
    pause(Math.min(pollMs, Math.max(1, at + CAP_WAIT_MS - now)));
  }
}

function main(argv) {
  const [cmd, ...rest] = argv;
  const val = (k) => { const i = rest.indexOf(k); return i >= 0 ? rest[i + 1] : undefined; };
  // `take` y `release` piden el proceso que corre lo pesado: sin él, el lugar quedaría atado a la consola de este comando,
  // que termina enseguida, y el turno se soltaría solo sin que nadie se entere (o `release` no soltaría nada)
  if (cmd === 'take' && val('--process') === undefined) {
    process.stderr.write('heavy-turn.js take: falta --process <pid>, el proceso que corre lo pesado (en un guion, --process $$). Sin él, el turno quedaría atado a la consola de este comando, que termina enseguida, y se soltaría solo.\n');
    return 2;
  }
  if (cmd === 'release' && rest.includes('--held')) {
    const done = releaseHeld();
    process.stdout.write(done ? 'lugar guardado suelto\n' : 'no había un lugar guardado de esta sesión\n');
    return 0;
  }
  if (cmd === 'release' && rest.includes('--grant')) {
    const r = releaseGrant({ to: rest.includes('--to') ? (/^--/.test(val('--to') || '--') ? '' : val('--to')) : undefined });
    (r.ok ? process.stdout : process.stderr).write(`${r.message}\n`);
    return r.code;
  }
  if (cmd === 'release' && !rest.includes('--reserve') && !rest.includes('--extra-pass') && val('--process') === undefined) {
    process.stderr.write('heavy-turn.js release: falta --process <pid>, el proceso que tomó el turno (el mismo de su take). Sin él no se suelta nada.\n');
    return 2;
  }
  const pid = val('--process') !== undefined ? Number(val('--process')) : process.ppid;
  if ((cmd === 'take' || cmd === 'release') && !(Number.isInteger(pid) && pid > 0)) { process.stderr.write('heavy-turn.js: --process va con un número de proceso\n'); return 2; }
  // el tope de pruebas de un dev de producto (historia 9.29): espera, toma y contesta 0, 10 u 11 (capWait)
  if (cmd === 'take' && rest.includes('--wait')) {
    const r = capWait({ pid, what: val('--what'), repo: val('--repo') || process.cwd(), scope: val('--scope') || '' });
    if (r.message) process.stderr.write(`heavy-turn: ${r.message}\n`);
    return r.code;
  }
  if (cmd === 'take') {
    const r = take({ pid, what: val('--what') });
    if (!r.ok) process.stderr.write(`${r.message}\n`);
    // la que quedó en la fila se entera sola del «arrancá» si lo espera de fondo (T-1498)
    if (!r.ok) {
      const me = process.env.CLAUDE_CODE_SESSION_ID || process.env.CODEX_SESSION_ID || null;
      let queued = false;
      try { queued = Boolean(me) && queueAhead(require('os').homedir(), me, Date.now(), { includeSelf: true }).some((x) => x.sid === String(me)); } catch { queued = false; }
      if (queued) process.stderr.write(`heavy-turn: quedaste en la fila del turno. Para enterarte apenas te lo den, dejá corriendo de fondo: node "${__filename}" wait-grant\n`);
    }
    return r.ok ? 0 : BUSY_EXIT;
  }
  if (cmd === 'wait-grant') {
    const r = waitGrant({ minutes: rest.includes('--minutes') ? val('--minutes') : undefined });
    (r.code === 0 ? process.stdout : process.stderr).write(`${r.message}\n`);
    return r.code;
  }
  if (cmd === 'release' && rest.includes('--reserve')) {
    const done = releaseReserve();
    process.stdout.write(done ? 'reserva suelta\n' : 'no había reserva tuya que soltar\n');
    return 0;
  }
  if (cmd === 'release' && rest.includes('--extra-pass')) {
    const done = releaseExtra({ to: rest.includes('--to') ? val('--to') : undefined });
    process.stdout.write(done ? 'pase extra suelto\n' : 'no había pase extra que pudieras soltar\n');
    return 0;
  }
  if (cmd === 'extra-pass') {
    const r = extraPass({ to: val('--to'), what: val('--for') });
    (r.ok ? process.stdout : process.stderr).write(`${r.message}\n`);
    return r.code;
  }
  if (cmd === 'passes') {
    const r = passRoom();
    const mem = freeMemory();
    if (rest.includes('--json')) { process.stdout.write(`${JSON.stringify({ ...r, freePct: mem.pct })}\n`); return 0; }
    process.stdout.write(`pases a la vez: ${r.inUse} de ${r.limit.value} (${limitText(r.limit)})${r.list.length ? `: ${r.list.join(' · ')}` : ''}\n`
      + `pase extra: se da con ${r.floor.value} % de memoria libre o más (${floorText(r.floor)}); al lanzarlo espera con menos de ${Math.min(PASS_WAIT_FREE_PCT, r.floor.value)} %; memoria libre ahora: ${mem.pct == null ? `no pude medirla (${oneLine(mem.why)})` : `${mem.pct} %`}\n`);
    return 0;
  }
  // la sesión que suelta no espera más turno: su espera sale de la fila, si quedó
  if (cmd === 'release') {
    release({ pid });
    const sid = process.env.CLAUDE_CODE_SESSION_ID || process.env.CODEX_SESSION_ID;
    if (sid) dropWait(require('os').homedir(), sid);
    return 0;
  }
  if (cmd === 'next') {
    const r = keepNext({ what: val('--for') });
    (r.ok ? process.stdout : process.stderr).write(`${r.message}\n`);
    return r.code;
  }
  // anotarse en la fila sin correr nada (T-1458): la propia sesión (`ask`), o la coordinadora por otra (`ask --to`)
  if (cmd === 'ask') {
    const to = rest.includes('--to') ? (/^--/.test(val('--to') || '--') ? '' : val('--to')) : undefined;
    const r = joinQueue({ to, what: /^--/.test(val('--for') || '--') ? '' : val('--for') });
    (r.ok ? process.stdout : process.stderr).write(`${r.message}\n`);
    return r.code;
  }
  if (cmd === 'drop-wait') {
    const r = leaveQueue({ session: rest.includes('--session') ? (/^--/.test(val('--session') || '--') ? '' : val('--session')) : undefined });
    (r.ok ? process.stdout : process.stderr).write(`${r.message}\n`);
    return r.code;
  }
  if (cmd === 'grant' || cmd === 'reserve') {
    // `--to` sin su sesión (al final, o seguido de otra opción) no es «sin --to»: falla en vez de reservar sin sesión
    const toOf = () => (rest.includes('--to') ? (/^--/.test(val('--to') || '--') ? '' : val('--to')) : undefined);
    const r = cmd === 'grant' ? grant({ to: val('--to'), wide: rest.includes('--session-wide'), hours: rest.includes('--hours') ? val('--hours') : undefined, replace: rest.includes('--replace') }) : reserve({ what: val('--for'), to: toOf(), replace: rest.includes('--replace') });
    (r.ok ? process.stdout : process.stderr).write(`${r.message}\n`);
    return r.code;
  }
  if (cmd === 'holder') {
    const t = holder();
    process.stdout.write(rest.includes('--json') ? `${JSON.stringify(t)}\n` : `${t ? describe(t) : 'nadie'}\n`);
    return 0;
  }
  if (cmd === 'holders') {
    const all = holders();
    if (rest.includes('--json')) { process.stdout.write(`${JSON.stringify(all)}\n`); return 0; }
    // la reserva también ocupa el turno (la vencida sin soltar, para owner-wait): sin ella, «nadie» invita a reservar encima
    const home = require('os').homedir();
    const rv = lastReserve({ home });
    // el pase en vuelo también ocupa el turno: sin él, «nadie» con un pase corriendo (T-1214)
    let passes = [];
    try { passes = turnView({ home }).passes.filter((p) => !p.stale); } catch { /* sin poder mirarlos, quedan los demás */ }
    // lo que corre sin ocupar el turno (de menos suites, o en modo suspendido) también se ve (T-1584, T-1590)
    const problems = [];
    const sinTurno = [...gatesRunning({ home, problems, unread: problems }), ...lightRunning({ home, problems, unread: problems })].map((g) => `${describe(g)}, sin ocupar el turno`);
    const lines = [...all.map(describe), ...sinTurno, ...problems.map((p) => `no medido: ${p}`),...passes.map((p) => `pase adversarial de ${p.storyId ? `la ${oneLine(p.storyId)}` : 'una sesión sin story'} (${oneLine(p.session)}, desde las ${hhmmIso(p.since)})`), ...(rv ? [describeReserve(home, rv)] : []), ...extrasInForce({ home }).map((e) => describeExtra(home, e))];
    process.stdout.write(`${lines.length ? lines.join('\n') : 'nadie'}\n`);
    return 0;
  }
  process.stderr.write('uso: heavy-turn.js take --what <qué> --process <pid> | release --process <pid> | release --held | release --reserve | ask --for "<qué>" [--to <sesión>] | drop-wait [--session <sesión>] | next --for "<qué>" | grant --to <sesión> [--replace] [--session-wide [--hours N]] | release --grant [--to <sesión>] | wait-grant [--minutes N] | reserve --for "<qué>" [--to <sesión>] [--replace] | extra-pass --to <sesión> [--for "<qué>"] | release --extra-pass [--to <sesión>] | passes [--json] | holder [--json] | holders [--json]\n');
  return 2;
}

// las exportaciones van antes del comando: `grant` y `reserve` piden la fila a coordination.js, que carga este módulo de
// vuelta; con el comando primero, recibiría un módulo vacío y la prioridad no frenaría desde la consola
module.exports = { capWait, productCap, capWaiters, CAP_WAIT_MS, CAP_BEAT_MS, CAP_RUN_FREE, CAP_DONT_RUN, capWaitsDir, turnQueue, giveQueue, notQueued, waitWorked, priorityPassCeded, waitGrant,grantWaitLook, noteMemoryDip, recentMemoryDip, MEMORY_SETTLE_MS, markExtraLaunched, grantLapsedUntaken, relayPassStarted, relayGap, designatedAlive, markReserveLaunched, WIDE_GRANT_MAX_H, grantEnds, fits, SECOND_AUTO_MS, releaseGrant, suspendedPass, secondTurnBlocked, queueAhead, keepNext, releaseHeld, HOLD_MS, besideReserve, passLimit, passFloor, passWaitFloor, passRoom, passesInUse, extraPass, releaseExtra, extrasInForce, describeExtra, PASS_MEMORY_GB, PASS_MIN_FREE_PCT, PASS_WAIT_FREE_PCT, turnView, reserveRelation, ownsReserve, reserveOwner, grantRelation, take, release, leaveQueue, joinQueue, holder, holders, coordinator, secondTurnFloor, heavyRunLimit, closedText, MAX_HEAVY_RUNS, grant, reserve, releaseReserve, grantInForce, grantsInForce, lastGrant, grantsWritten, grantsUnreadable, reserveInForce, lastReserve, giveTurn, PARA_UN_PASE, noteWait, dropWait, readWait, swapFree, userProcs, orphanHogs, GRANT_MS, RESERVE_MS, describe, describeReserve, turnFile, slotFiles, SECOND_HEAVY_MIN_FREE_PCT, clearWait, gateStarted, gateEnded, passStarted, passEnded, passesRunning, lightStarted, lightEnded, gatesRunning, lightRunning, runningSids, isTurnWait, besidePass, besideRecheck, freeMemory, suitesOf, describeGate, BUSY_EXIT, BESIDE_PASS_MAX_SUITES, BESIDE_PASS_MIN_FREE_PCT };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
