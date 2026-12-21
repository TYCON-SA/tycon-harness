'use strict';
/**
 * modes.js — los seis modos de la tabla de quién firma (table.json), armados en una casa y un repo de juguete.
 *
 * Cada modo es una casa con su carpeta de estado, la coordinadora designada (confirmada o no), la llave del dueño (sólo
 * en «suspendido por la llave»), la marca de dueño ausente (sólo en ese modo) y las listas del perfil. El repo de juguete
 * se llama `juguete` por su origin: es el que nombra la suspensión. Cada firma se pide como la pide el arnés (`pedido`).
 *
 * `hoy(pedido)` es lo que decide la ventana, pieza por pieza: la regla de la firma que no se corre desde otra sesión, la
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
 *
 * `delegacionDelFreno` le pregunta al lugar único, así que en la mitad de la delegación esta función no es una referencia
 * aparte: ahí la referencia fija son table.json y delegation-before.json. La del trámite sí lo es.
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

// ── La delegación del freno, firma por firma ───────────────────────────────────────────────────────────────────────
// delegation-before.json guarda la respuesta entera de owner-window.js `delegacionDelFreno`, grabada antes de que le
// preguntara al lugar único. Es la referencia fija de esa función: `hoy`, que la llama, no puede serlo.

const DELEGACION = path.join(__dirname, 'delegation-before.json');
const A_FAVOR = () => ({ ok: true, maquina: HUELLA });

/**
 * Le hace a git cada pregunta sobre el repo y las casas de juguete una sola vez, con un minuto para contestar: la suspensión y
 * la medición del camino corto preguntan en cada caso, nada cambia, y con la máquina cargada el corte de 5 segundos
 * de esos caminos daría «no pude saber». Va antes de cargar las bibliotecas del arnés, que toman `execFileSync` al
 * cargarse.
 */
function recordarLoDeGit() {
  const cp = require('child_process');
  const correr = cp.execFileSync;
  const sabidas = new Map();
  // lo que no es el git de las carpetas de juguete sigue a la función original tal cual, con sus mismos argumentos; el git
  // de juguete corre con el programa escrito y sin consola: la envoltura no arma ningún comando
  cp.execFileSync = function envoltura(programa, args, opciones) {
    const delJuguete = programa === 'git' && Array.isArray(args) && args[0] === '-C' && String(args[1]).includes('who-signs-');
    if (!delJuguete) return Reflect.apply(correr, this, arguments);
    const clave = JSON.stringify([args, (opciones && opciones.encoding) || null]);
    if (!sabidas.has(clave)) {
      try { sabidas.set(clave, { r: correr('git', args, { ...opciones, shell: false, timeout: 60000 }) }); } catch (e) {
        // lo que git contesta que no, también se recuerda; si no llegó a contestar, no
        if (typeof e.status !== 'number') throw e;
        sabidas.set(clave, { e });
      }
    }
    const s = sabidas.get(clave);
    if (s.e) throw s.e;
    return s.r;
  };
}

/** El `adhoc set` de juguete que corre la coordinadora, con su lista en el repo del escenario. */
function carrilDe(esc, pedido, { paraOtra = true } = {}) {
  const json = typeof pedido === 'string' ? pedido : JSON.stringify({ reason: 'T-1: arreglo de juguete', datos: 'sin-cambio', allowedFiles: ['docs/nota.md'], maxFiles: 1, ...pedido });
  return { palabras: ['marker.js', 'adhoc', 'set', json, '--repo', esc.repo, ...(paraOtra ? ['--for-session', OBRERA] : [])], cwd: esc.repo, topes: { delegado: 5 } };
}

/**
 * Los casos de la delegación: `{ id, modo, args, antes? }`. `args` son los de `delegacionDelFreno`; `antes` reemplaza
 * algo en un módulo mientras corre el caso y devuelve cómo deshacerlo. Cada firma del catálogo va en los seis modos,
 * pedida para la propia sesión y para otra, también las que la ventana niega antes (owner-next pregunta por todas).
 */
function casosDeLaDelegacion(esc) {
  const ids = require(path.join(LIB, 'signatures.js')).SIGNATURES.map((s) => s.id);
  const casos = [];
  const para = (destino, pendientes, extra = {}) => ({ pendientes, firmaGuion: pendientes[0], sesion: COORD, destino, repo: esc.repo, ...extra });
  for (const firma of ids) {
    for (const modo of MODOS) {
      casos.push({ id: `${firma} × ${modo} × propia`, modo, args: para(COORD, [firma]) });
      casos.push({ id: `${firma} × ${modo} × otra`, modo, args: para(OBRERA, [firma]) });
    }
    // con la delegación del perfil a favor, para que se vean las reglas que niegan antes de preguntarle (el click, lo que
    // es sólo del dueño, el cuadro de la CI): con el perfil de juguete casi todo sale negado por la delegación misma. La
    // suspensión es lo único del modo que cambia la respuesta con la delegación inyectada
    for (const modo of ['normal', 'suspended-by-profile', 'suspended-by-key']) {
      casos.push({ id: `${firma} × ${modo} × propia × a favor`, modo, args: para(COORD, [firma], { delegacion: A_FAVOR }) });
      casos.push({ id: `${firma} × ${modo} × otra × a favor`, modo, args: para(OBRERA, [firma], { delegacion: A_FAVOR }) });
    }
  }
  const suelto = (id, modo, args, antes) => casos.push({ id: `suelto: ${id} × ${modo}`, modo, args, antes });
  const SRA = require(path.join(LIB, 'signed-record-approval.js'));
  const AL = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'adhoc-list.js'));
  const SL = require(path.join(LIB, 'signature-list.js'));
  const cambiar = (modulo, nombre, valor) => () => { const previo = modulo[nombre]; modulo[nombre] = valor; return () => { modulo[nombre] = previo; }; };
  const tira = (texto) => () => { throw new Error(texto); };

  // varias firmas en un comando
  const comunes = ['escape:TYCON_STATUS_GATE', 'escape:cambiar-el-estado'];
  const conSinDelegar = ['escape:dod_runtime_exempt', 'escape:TYCON_STATUS_GATE'];
  for (const modo of ['normal', 'delegated-confirmed', 'suspended-by-profile']) suelto('dos escapes comunes', modo, para(COORD, comunes, { firmaGuion: null }));
  suelto('par con una que no se delega, a favor', 'suspended-by-profile', para(COORD, conSinDelegar, { firmaGuion: null, delegacion: A_FAVOR }));
  suelto('par con una que no se delega, en contra', 'delegated-confirmed', para(COORD, conSinDelegar, { firmaGuion: null, delegacion: () => ({ ok: false, motivo: 'en contra' }) }));
  suelto('par con una que pide el cuadro, a favor', 'delegated-confirmed', para(COORD, ['control-change', 'escape:TYCON_STATUS_GATE'], { delegacion: A_FAVOR }));
  suelto('par con una de sólo click, a favor', 'delegated-confirmed', para(COORD, ['adversarial-skip', 'escape:TYCON_STATUS_GATE'], { delegacion: A_FAVOR }));
  suelto('par en Windows, a favor', 'delegated-confirmed', para(COORD, comunes, { firmaGuion: null, delegacion: A_FAVOR, enWindows: true }));
  // la compuerta del grupo mira todas las firmas, no sólo la primera
  suelto('par con una que no se delega al final, a favor', 'normal', para(COORD, [...conSinDelegar].reverse(), { firmaGuion: null, delegacion: A_FAVOR }));
  // cada firma con su respuesta: la delegada es la de la primera
  suelto('par, cada una con su respuesta', 'delegated-confirmed', para(COORD, comunes, { firmaGuion: null, delegacion: ({ firma }) => ({ ...A_FAVOR(), firma }) }));
  suelto('par, cada una con su respuesta, al revés', 'delegated-confirmed', para(COORD, [...comunes].reverse(), { firmaGuion: null, delegacion: ({ firma }) => ({ ...A_FAVOR(), firma }) }));

  // el camino corto con su pedido entero
  const pedidos = { 'una ficha': {}, 'varias fichas': { reason: 'T-1; T-2; T-3: arreglo de juguete' }, 'sobre el tope': { maxFiles: 99 }, 'riesgo alto': { allowedFiles: ['scripts/ci/run-base-controls.sh'] },
    'sin lista': { allowedFiles: [] }, 'no es JSON': 'esto no es JSON' };
  for (const modo of ['delegated-confirmed', 'suspended-by-profile']) {
    for (const [nombre, pedido] of Object.entries(pedidos)) {
      suelto(`camino corto, ${nombre}, otra`, modo, para(OBRERA, ['adhoc-lane'], carrilDe(esc, pedido)));
      suelto(`camino corto, ${nombre}, propia`, modo, para(COORD, ['adhoc-lane'], carrilDe(esc, pedido, { paraOtra: false })));
    }
  }
  // de fábrica, la coordinadora abre sólo el de riesgo bajo: uno que cambia datos no
  suelto('camino corto que cambia datos, otra', 'delegated-confirmed', para(OBRERA, ['adhoc-lane'], carrilDe(esc, { datos: 'con-cambio' })));
  // sin --repo, la lista se resuelve en la carpeta del comando
  const carrilSinRepo = carrilDe(esc, {}, { paraOtra: false });
  carrilSinRepo.palabras = carrilSinRepo.palabras.filter((w, i, a) => w !== '--repo' && a[i - 1] !== '--repo');
  suelto('camino corto sin --repo, propia, a favor', 'delegated-confirmed', para(COORD, ['adhoc-lane'], { ...carrilSinRepo, delegacion: A_FAVOR }));
  suelto('camino corto y un escape, varias fichas', 'delegated-confirmed', para(OBRERA, ['adhoc-lane', 'escape:TYCON_STATUS_GATE'], carrilDe(esc, pedidos['varias fichas'])));
  // la medición del camino corto que falla: el error sale de la función, y la ventana niega
  const sinMedir = cambiar(AL, 'carpetaDeLaLista', tira('no pude medir'));
  suelto('camino corto, la medición falla', 'delegated-confirmed', para(OBRERA, ['adhoc-lane'], carrilDe(esc, {})), sinMedir);
  suelto('camino corto, la medición falla', 'suspended-by-profile', para(OBRERA, ['adhoc-lane'], carrilDe(esc, {})), sinMedir);
  // sin delegar no se mide: la medición rota no cambia la respuesta
  suelto('camino corto sin delegar, la medición falla', 'delegated-unconfirmed', para(OBRERA, ['adhoc-lane'], carrilDe(esc, {})), sinMedir);
  suelto('camino corto y un escape sin delegar, la medición falla', 'delegated-confirmed', para(OBRERA, ['adhoc-lane', 'escape:TYCON_STATUS_GATE'],
    { ...carrilDe(esc, {}), delegacion: ({ firma }) => (firma === 'adhoc-lane' ? A_FAVOR() : { ok: false, motivo: 'el escape, en contra' }) }), sinMedir);

  // lo que contesta la delegación
  suelto('pasar el tope, a favor', 'delegated-confirmed', para(OBRERA, ['adhoc-lane:sobre-cupo'], { delegacion: A_FAVOR }));
  // con la suspensión, la regla del click no contesta antes: la que niega es la del tope
  suelto('pasar el tope, a favor', 'suspended-by-profile', para(OBRERA, ['adhoc-lane:sobre-cupo'], { delegacion: A_FAVOR }));
  suelto('pasar el tope, a favor, propia', 'suspended-by-profile', para(COORD, ['adhoc-lane:sobre-cupo'], { delegacion: A_FAVOR }));
  suelto('la delegación tira', 'delegated-confirmed', para(OBRERA, ['lost-run'], { delegacion: tira('la delegación se rompió') }));
  suelto('niega sin motivo', 'delegated-confirmed', para(OBRERA, ['lost-run'], { delegacion: () => ({ ok: false }) }));
  suelto('no contesta', 'delegated-confirmed', para(OBRERA, ['lost-run'], { delegacion: () => undefined }));
  suelto('niega con motivo', 'delegated-confirmed', para(OBRERA, ['lost-run'], { delegacion: () => ({ ok: false, motivo: 'un motivo que se dice' }) }));
  suelto('niega de fábrica, sin coordinadora', 'delegated-confirmed', para(OBRERA, ['lost-run'], { delegacion: () => ({ ok: false, motivo: 'un motivo que se calla', deFabrica: true }) }));
  suelto('niega porque el perfil no delega', 'delegated-confirmed', para(OBRERA, ['lost-run'], { delegacion: () => ({ ok: false, motivo: 'el perfil no delega esta firma' }) }));
  suelto('dos motivos, el primero se calla', 'delegated-confirmed', para(COORD, comunes, { firmaGuion: null, delegacion: ({ firma }) => ({ ok: false, motivo: firma === comunes[0] ? 'es sólo del dueño' : 'el segundo motivo' }) }));

  // dónde corre
  suelto('en Windows', 'delegated-confirmed', para(OBRERA, ['lost-run'], { enWindows: true }));
  suelto('en Windows, a favor', 'suspended-by-profile', para(OBRERA, ['lost-run'], { enWindows: true, delegacion: A_FAVOR }));
  const sinRepo = (destino, extra) => { const a = para(destino, ['review-skip'], extra); delete a.repo; return a; };
  suelto('sin repo, la propia en el suspendido', 'suspended-by-profile', sinRepo(COORD, { cwd: esc.repo }));
  suelto('sin repo, la otra sin carpeta conocida', 'suspended-by-profile', sinRepo(OBRERA, { cwd: esc.repo }));
  suelto('sin repo, la otra en el suspendido', 'suspended-by-profile', sinRepo(OBRERA), cambiar(SL, 'sesiones', () => ({ mapa: new Map([[OBRERA, { cwd: esc.repo }]]) })));
  suelto('sin repo, la lista de sesiones ilegible', 'suspended-by-profile', sinRepo(OBRERA), cambiar(SL, 'sesiones', tira('ilegible')));
  suelto('repo nulo', 'suspended-by-profile', para(OBRERA, ['review-skip'], { repo: null }));

  // lo que no se puede leer, o está mal escrito
  suelto('la regla del cuadro ilegible', 'suspended-by-profile', para(OBRERA, ['review-skip']), cambiar(SRA, 'pideCuadro', tira('ilegible')));
  suelto('la regla del cuadro ilegible, dos firmas', 'delegated-confirmed', para(COORD, comunes, { firmaGuion: null }), cambiar(SRA, 'pideCuadro', tira('ilegible')));
  suelto('la CI en aviso', 'delegated-confirmed', para(OBRERA, ['control-change'], { delegacion: A_FAVOR }), cambiar(SRA, 'MODO', 'aviso'));
  const nueveDias = { suspended_until: { until: dia(new Date(Date.now() + 9 * 86400000)), repos: ['juguete'] } };
  for (const firma of ['critical-waiver', 'review-skip', 'plan-approval', 'adhoc-lane']) {
    casos.push({ id: `suelto: suspensión mal escrita, ${firma} × delegated-confirmed`, modo: 'delegated-confirmed', perfil: nueveDias,
      args: para(OBRERA, [firma], firma === 'adhoc-lane' ? carrilDe(esc, pedidos['varias fichas']) : {}) });
  }
  casos.push({ id: 'suelto: suspensión mal escrita, sin confirmar × delegated-unconfirmed', modo: 'delegated-unconfirmed', perfil: nueveDias, args: para(OBRERA, ['lost-run']) });
  casos.push({ id: 'suelto: perfil ilegible × delegated-confirmed', modo: 'delegated-confirmed', perfilRoto: true, args: para(OBRERA, ['lost-run']) });
  suelto('fuera del catálogo', 'delegated-confirmed', para(OBRERA, ['firma-que-no-existe']));
  return casos;
}

/**
 * La respuesta entera de `delegacionDelFreno` a un caso, o `{ error }` si tira, lista para guardar: sin las carpetas
 * temporales ni las fechas, que cambian en cada corrida. La regla del cuadro de la CI corre en freno, la de verdad.
 */
function delegacionDe(esc, caso) {
  const OW = require(path.join(LIB, 'owner-window.js'));
  const SRA = require(path.join(LIB, 'signed-record-approval.js'));
  const m = esc.modos[caso.modo];
  const perfil = caso.perfilRoto ? () => { throw new Error('roto'); } : () => ({ ...m.perfil(), ...(caso.perfil || {}) });
  const modoDeLaCI = SRA.MODO;
  SRA.MODO = 'freno';
  const deshacer = caso.antes ? caso.antes() : () => {};
  let r;
  try {
    r = conElModo({ casa: m.casa, perfil, huella: () => ({ huella: HUELLA }) }, () => {
      try { return OW.delegacionDelFreno({ casa: m.casa, ...caso.args }); } catch (e) { return { error: e.message }; }
    });
  } finally { deshacer(); SRA.MODO = modoDeLaCI; }
  const texto = JSON.stringify(r).split(esc.repo).join('<repo>').split(m.casa).join('<casa>').replace(/\d{4}-\d{2}-\d{2}/g, '<fecha>');
  return JSON.parse(texto);
}

/** La tabla grabada: `{ <caso>: <respuesta> }`. Tira si no se puede leer. */
function delegacionGrabada() {
  const t = JSON.parse(fs.readFileSync(DELEGACION, 'utf8'));
  return Object.fromEntries(Object.entries(t.casos).map(([id, n]) => [id, t.respuestas[n]]));
}

module.exports = { MODOS, COORD, OBRERA, HUELLA, DELEGADAS, SOLO_DUENO, TABLA, DELEGACION, armar, pedido, hoy, conElModo, tablaDeHoy, repoDeJuguete, casaDelModo, perfilDelModo,
  recordarLoDeGit, casosDeLaDelegacion, delegacionDe, delegacionGrabada };

// `node modes.js --write-delegation`: suma a delegation-before.json los casos que le faltan (una firma nueva del
// catálogo) con lo que contesta el código de ese momento. Lo ya grabado no se pisa: un caso que tiene que cambiar se
// borra a mano del archivo, con su motivo en el commit. Una tabla que existe y no se lee frena
if (require.main === module && process.argv.includes('--write-delegation')) {
  recordarLoDeGit();
  require(path.join(__dirname, '..', '..', 'lib', 'without-team-profile.js'));
  let grabada = {};
  try { grabada = delegacionGrabada(); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const esc = armar();
  const respuestas = [];
  const casos = {};
  let nuevos = 0;
  for (const caso of casosDeLaDelegacion(esc)) {
    const habia = Object.prototype.hasOwnProperty.call(grabada, caso.id);
    if (!habia) nuevos += 1;
    const texto = JSON.stringify(habia ? grabada[caso.id] : delegacionDe(esc, caso));
    if (!respuestas.includes(texto)) respuestas.push(texto);
    casos[caso.id] = respuestas.indexOf(texto);
  }
  const nota = 'lo que contesta owner-window.js delegacionDelFreno en cada caso (modes.js casosDeLaDelegacion), grabado antes de que le preguntara al lugar único. Cada caso nombra el número de su respuesta en `respuestas`. Suma casos nuevos `node scripts/tests/fixtures/who-signs/modes.js --write-delegation`; lo grabado no se pisa.';
  fs.writeFileSync(DELEGACION, `${JSON.stringify({ _: nota, respuestas: respuestas.map((t) => JSON.parse(t)), casos }, null, 2)}\n`);
  console.log(`delegación escrita: ${Object.keys(casos).length} casos (${nuevos} nuevos), ${respuestas.length} respuestas distintas`);
}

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
