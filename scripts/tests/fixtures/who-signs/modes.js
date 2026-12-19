'use strict';
/**
 * modes.js — los seis modos de la tabla de quién firma (table.json), armados en una casa y un repo de juguete.
 *
 * Cada modo es una casa con su carpeta de estado, la coordinadora designada (confirmada o no), la llave del dueño (sólo
 * en «suspendido por la llave»), la marca de dueño ausente (sólo en ese modo) y las listas del perfil. El repo de juguete
 * se llama `juguete` por su origin: es el que nombra la suspensión. Cada firma se pide como la pide el arnés (`pedido`).
 *
 * `hoy(pedido)` es lo que decide el arnés sin el lugar único: la regla de la firma que no se corre desde otra sesión, la
 * de trámite y la delegación del freno (owner-window.js `delegacionDelFreno`, con su regla del click y del cuadro de la
 * CI), compuestas como en `decidir`. Lo usa la prueba de la tabla para que una celda distinta de lo de hoy lleve su marca
 * `corregida`, y el guion que llena la tabla (`node modes.js --write`).
 *
 * `conElModo(pedido, fn)` pone la máquina en el modo del pedido por las tres raíces por donde se lee: el perfil del
 * equipo, la casa y la huella. Así la tabla no depende de la máquina que corre la prueba.
 */
// stable-data: la suspensión se escribe a tres días de hoy porque suspension.js la compara con el reloj de verdad
// (`vigente`, sin fecha inyectada en los caminos de hoy); la tabla no guarda fechas, sólo quién firma.
// casa-de-prueba: `conElModo` cambia HOME a propósito: es una de las tres raíces por donde los frenos leen la máquina
// (la llave del dueño sin casa), y la prueba mide que ningún camino la lea por otra vía. La casa es una carpeta temporal.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const LIB = path.join(ROOT, 'scripts', 'lib');
const TABLA = path.join(__dirname, 'table.json');

const MODOS = Object.freeze(['normal', 'suspended-by-profile', 'suspended-by-key', 'delegated-confirmed', 'delegated-unconfirmed', 'owner-away']);
const COORD = 'coordinator-0001';
const OBRERA = 'worker-0002';
const HUELLA = 'toy-machine';

// las listas del perfil delegado, como las de un perfil de equipo de verdad, sin `adhoc-lane`: así el camino corto lo
// firma la coordinadora de fábrica y no el trámite (con la lista que lo nombra, uno de rutina sale como trámite)
const DELEGADAS = Object.freeze(['plan-approval', 'refresh-after-main', 'pending-approval', 'save', 'adhoc-lane:ci-rojo', 'compare-waiver',
  'lost-run:particion', 'save:sensible', 'escape:rojo-esperado-de-la-matriz', 'escape:TYCON_STATUS_GATE', 'escape:cambiar-el-estado', 'escape:set-autonomous',
  'adhoc-lane:guardado-ajeno', 'critical-waiver', 'write-after-release']);
const SOLO_DUENO = Object.freeze(['adversarial-skip', 'escape:TYCON_SAFETY_OFF', 'escape:TYCON_PROD_LINT', 'escape:TYCON_NEW_NAMES', 'escape:TYCON_TEST_GATE',
  'escape:DOD_BYPASS', 'escape:TYCON_NO_DEEP_REVIEW', 'escape:no-deep-review', 'escape:dod_runtime_exempt']);

const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const dia = (d) => d.toISOString().slice(0, 10);

/** Un repo de juguete cuyo origin se llama `nombre`, con un archivo de documentación commiteado. */
function repoDeJuguete(nombre) {
  const dir = path.join(tmp('who-signs-repo-'), nombre);
  execFileSync('git', ['init', '-q', dir]);
  execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', `https://example.invalid/acme/${nombre}.git`]);
  fs.mkdirSync(path.join(dir, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'docs', 'nota.md'), 'una nota\n');
  execFileSync('git', ['-C', dir, 'add', '.']);
  const fecha = '2026-01-01T00:00:00Z';
  execFileSync('git', ['-C', dir, '-c', 'maintenance.auto=false', '-c', 'user.email=lab@example.invalid', '-c', 'user.name=lab', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'base'],
    { stdio: 'ignore', env: { ...process.env, GIT_AUTHOR_DATE: fecha, GIT_COMMITTER_DATE: fecha } });
  return dir;
}

/** La casa de un modo: el estado con la designación de la coordinadora (confirmada o no), la llave y la marca si van. */
function casaDelModo(modo, { ahora = new Date() } = {}) {
  const casa = tmp(`who-signs-${modo}-`);
  const estado = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js')).stateDir(casa);
  fs.mkdirSync(estado, { recursive: true });
  // el dueño ausente va con su marca escrita en el estado, como la pone el dueño (owner-away.js), no inyectada
  if (modo === 'owner-away') {
    const r = require(path.join(LIB, 'owner-away.js')).set({ estado, frase: 'me voy hasta mañana', quien: 'el dueño' });
    if (r && r.codigo) throw new Error(`no pude poner la marca de ausente: ${r.motivo}`);
  }
  const ds = require(path.join(LIB, 'delegated-signing.js'));
  const d = { name: 'relay-designation', status: 'ok', ts: '2026-12-18T09:00:00.000Z', sesion: COORD, rol: 'coordinadora', quien: 'el dueño', via: 'click' };
  const lineas = [d];
  if (modo !== 'delegated-unconfirmed') lineas.push(ds.confirmationRecord({ ...d, cita: null }, '2026-12-18T09:01:00.000Z', { via: 'click' }));
  fs.writeFileSync(path.join(estado, 'gates.log'), lineas.map((l) => `${JSON.stringify(l)}\n`).join(''));
  if (modo === 'suspended-by-key') {
    const ruta = require(path.join(LIB, 'suspension.js')).rutaDeLaLlave(casa);
    fs.mkdirSync(path.dirname(ruta), { recursive: true });
    fs.writeFileSync(ruta, JSON.stringify({ until: dia(new Date(ahora.getTime() + 3 * 86400000)), repos: ['juguete'] }));
  }
  return { casa, estado };
}

/** Las listas del perfil de un modo. */
function perfilDelModo(modo, { ahora = new Date() } = {}) {
  if (modo === 'normal') return {};
  const a = { relay_session: 'coordinadora', delegated_signing: [...DELEGADAS], owner_only: [...SOLO_DUENO], delegated_machines: [{ id: HUELLA }] };
  if (modo === 'suspended-by-profile') a.suspended_until = { until: dia(new Date(ahora.getTime() + 3 * 86400000)), repos: ['juguete'] };
  return a;
}

/** Los escenarios de los seis modos, armados una vez: `{ repo, modos: { <modo>: { casa, estado, perfil, ausente } } }`. */
function armar({ ahora = new Date() } = {}) {
  const repo = repoDeJuguete('juguete');
  const modos = {};
  for (const modo of MODOS) {
    const { casa, estado } = casaDelModo(modo, { ahora });
    const a = perfilDelModo(modo, { ahora });
    modos[modo] = { casa, estado, perfil: () => a, ausente: modo === 'owner-away' };
  }
  return { repo, modos };
}

/**
 * El pedido de la firma `firma` en el modo `modo` de un escenario. Cada firma se pide como la pide el arnés: un escape
 * (kind 'freno') lo corre una sesión para sí misma (su destino es siempre esa sesión, owner-window.js `destinoDe`), y la
 * de guion que no se corre desde otra sesión (otherSession distinto de 'yes') se pide en la propia, porque pedida para
 * otra la ventana niega el comando. Las demás, la coordinadora para la obrera. `perfil`, `huella` y `ausente` son los del
 * modo: los usa `conElModo`, no se le pasan a `quienFirma`.
 */
function pedido(esc, modo, firma, extra = {}) {
  const m = esc.modos[modo];
  const s = require(path.join(LIB, 'signatures.js')).SIGNATURES.find((x) => x.id === firma);
  const propia = Boolean(s && (s.kind === 'freno' || s.otherSession !== 'yes'));
  return { firma, sesion: COORD, destino: propia ? COORD : OBRERA, repo: esc.repo, casa: m.casa, estado: m.estado, perfil: m.perfil, huella: () => ({ huella: HUELLA }),
    ausente: m.ausente, plataforma: 'darwin', ...extra };
}

/**
 * Lo que decide el arnés sin el lugar único, compuesto como en `decidir` (owner-window.js): la firma que no se corre
 * desde otra sesión, la de trámite y la delegación del freno, con la máquina puesta en el modo del pedido.
 *
 * No llama a `decidir` porque `decidir` necesita el evento entero de la herramienta (el comando leído, la ventana, la
 * aprobación anotada) y contesta qué hace la ventana, no quién firma. Las dos piezas que deciden quién firma sí son las
 * de verdad: `esDeTramite` y `delegacionDelFreno`, con su regla del click y del cuadro de la CI. Lo único rearmado acá es
 * el orden en que `decidir` las mira y la regla de la firma que no se corre desde otra sesión.
 */
function hoy(p) {
  const cat = require(path.join(LIB, 'signatures.js'));
  const OW = require(path.join(LIB, 'owner-window.js'));
  const s = cat.SIGNATURES.find((x) => x.id === p.firma);
  if (!s) return 'dueno';
  const otra = p.destino !== p.sesion;
  if (otra && s.kind === 'guion' && s.otherSession !== 'yes') return 'dueno';
  return conElModo(p, () => {
    // la de trámite, como en `decidir`: un escape solo sale sin mirar la huella; una de guion, con ella
    let t;
    try { t = require(path.join(LIB, 'automatic-signing.js')).esDeTramite({ firma: p.firma, home: p.casa }); } catch (_) { t = { ok: false }; }
    const sinTramite = new Set(['escape:cerrar-como-deuda', 'escape:rojo-esperado-de-la-matriz', 'escape:set-autonomous', 'write-after-release']);
    let huella = true;
    if (s.kind === 'guion') { try { const fp = require(path.join(LIB, 'machine-id.js')).huella(); huella = Boolean(fp && !fp.error && fp.huella); } catch (_) { huella = false; } }
    if (t.ok && !(otra && sinTramite.has(p.firma)) && !OW.pideCuadroDe([p.firma]) && huella) return 'tramite';
    const carril = (p.contexto && p.contexto.carril) || {};
    // la delegación de verdad, sin inyectarle nada: lee el perfil, la llave y la huella por sus raíces, puestas en el modo
    const dl = OW.delegacionDelFreno({ pendientes: [p.firma], firmaGuion: p.firma, sesion: p.sesion, destino: p.destino, casa: p.casa, repo: p.repo,
      palabras: carril.palabras || null, cwd: carril.cwd || null, topes: carril.topes || null, enWindows: p.plataforma === 'win32' });
    return dl.delegada ? 'coordinadora' : 'dueno';
  });
}

/**
 * Corre `fn` con la máquina puesta en el modo del pedido `p`, en las tres raíces por donde todo lo que decide quién firma
 * lee la máquina, y las devuelve después:
 * - el perfil del equipo (tycon-config.js `cargar`): lo de verdad, con `approvals` reemplazado por el perfil del modo
 *   (`p.perfil()`; si tira, `cargar` tira, como un perfil que no se lee);
 * - la casa (`HOME`): la de juguete, así la llave que se lee sin casa (adhoc-list.js) es la del modo;
 * - la huella (machine-id.js `huella`): la del modo.
 * Las tres se buscan en el objeto del módulo (o en el ambiente) al usarlas, así que reemplazarlas alcanza a todos los
 * caminos.
 */
function conElModo(p, fn) {
  const TC = require(path.join(LIB, 'tycon-config.js'));
  const MID = require(path.join(LIB, 'machine-id.js'));
  const antes = { cargar: TC.cargar, huella: MID.huella, home: process.env.HOME };
  TC.cargar = (o) => {
    const r = antes.cargar(o) || {};
    const approvals = p.perfil ? (p.perfil() || {}) : {};
    return { ...r, valores: { ...(r.valores || {}), approvals }, errores: (r.errores || []).filter((e) => !/^approvals(\.|$)/.test(String(e.clave || ''))) };
  };
  MID.huella = () => (p.huella ? p.huella() : { huella: HUELLA });
  process.env.HOME = p.casa;
  try { return fn(); } finally {
    TC.cargar = antes.cargar;
    MID.huella = antes.huella;
    if (antes.home === undefined) delete process.env.HOME; else process.env.HOME = antes.home;
  }
}

/** La tabla de hoy: una fila por firma del catálogo, una columna por modo. */
function tablaDeHoy(esc) {
  const cat = require(path.join(LIB, 'signatures.js'));
  const filas = {};
  for (const s of cat.SIGNATURES) {
    filas[s.id] = {};
    for (const modo of MODOS) filas[s.id][modo] = hoy(pedido(esc, modo, s.id));
  }
  return filas;
}

module.exports = { MODOS, COORD, OBRERA, HUELLA, DELEGADAS, SOLO_DUENO, TABLA, armar, pedido, hoy, conElModo, tablaDeHoy, repoDeJuguete, casaDelModo, perfilDelModo };

// `node modes.js --write`: llena la tabla con lo de hoy. Una celda con su marca `corregida` conserva lo que pide y anota
// lo de hoy en `hoy`; una celda con su `fuente` la conserva, con lo de hoy
if (require.main === module && process.argv.includes('--write')) {
  require(path.join(__dirname, '..', '..', 'lib', 'without-team-profile.js'));
  const filas = tablaDeHoy(armar());
  let previa = {};
  // sin tabla se arma de cero; una tabla que existe y no se lee frena, para no perder sus celdas con fuente
  try { previa = JSON.parse(fs.readFileSync(TABLA, 'utf8')).filas || {}; } catch (e) { if (e.code !== 'ENOENT') throw e; previa = {}; }
  for (const [id, fila] of Object.entries(filas)) {
    for (const modo of MODOS) {
      const antes = previa[id] && previa[id][modo];
      if (antes && typeof antes === 'object') filas[id][modo] = antes.corregida ? { ...antes, hoy: fila[modo] } : { ...antes, quien: fila[modo] };
    }
  }
  const out = { _: 'quién firma cada firma del catálogo en cada modo (who-signs.js quienFirma). Lo llena `node scripts/tests/fixtures/who-signs/modes.js --write` con lo que decide hoy el arnés; una celda que cambia lleva `corregida` con su motivo y su fuente, y `hoy` con lo de antes.',
    modos: MODOS, filas };
  fs.writeFileSync(TABLA, `${JSON.stringify(out, null, 2)}\n`);
  console.log(`tabla escrita: ${Object.keys(filas).length} filas × ${MODOS.length} modos`);
}
