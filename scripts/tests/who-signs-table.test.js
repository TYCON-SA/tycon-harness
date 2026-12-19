'use strict';
/**
 * who-signs-table.test.js — el lugar único que decide quién firma (scripts/lib/who-signs.js `quienFirma`) y la tabla de
 * modos por firma que fija lo que contesta (fixtures/who-signs/table.json).
 *
 * La suspensión y la delegación se leen en varios lugares: si cada uno decidiera por su cuenta, un modo nuevo valdría en
 * un camino y no en otro. La tabla tiene una fila por firma del catálogo y una columna por modo (normal, suspendido
 * por el perfil o por la llave del dueño, delegado con la coordinadora confirmada o sin confirmar, dueño ausente). Cada
 * celda es lo que el arnés decide hoy: una celda distinta de lo de hoy lleva la marca `corregida` con su motivo y su
 * fuente.
 */
// stable-data: las suspensiones de la trampa se escriben a días de hoy porque suspension.js las compara con el reloj de
// verdad; la tabla no guarda fechas, sólo quién firma.
// casa-de-prueba: la trampa cambia HOME a propósito, a una casa temporal con la llave del dueño, para medir que ningún
// camino lea la casa por fuera de las tres raíces que pone el modo.
require('./lib/without-team-profile.js');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const LIB = path.join(ROOT, 'scripts', 'lib');
const WS = require(path.join(LIB, 'who-signs.js'));
const cat = require(path.join(LIB, 'signatures.js'));
const S = require(path.join(LIB, 'suspension.js'));
const DSG = require(path.join(LIB, 'delegated-signing.js'));
const M = require('./fixtures/who-signs/modes.js');
const TABLA = JSON.parse(fs.readFileSync(M.TABLA, 'utf8'));
const ESC = M.armar();

const quienDe = (celda) => (celda && typeof celda === 'object' ? celda.quien : celda);

// `quienFirma` con la máquina puesta en el modo del pedido (modes.js `conElModo`): el perfil, la huella y la marca de
// ausente no se le inyectan, los lee por sus raíces, como en la máquina de verdad
const QF = (p) => {
  const { perfil: _perfil, huella: _huella, ausente: _ausente, ...pedido } = p;
  return M.conElModo(p, () => WS.quienFirma(pedido));
};

// cada celda se pregunta una vez por prueba de la tabla: la suspensión mira el origin del repo con git en cada pregunta
const recordar = (fn) => {
  const memo = new Map();
  return (p) => {
    const k = JSON.stringify([p.firma, p.casa, p.plataforma, p.repo, p.contexto || null]);
    if (!memo.has(k)) memo.set(k, fn(p));
    return memo.get(k);
  };
};
const DECIDE = recordar((p) => QF(p));
const HOY = recordar((p) => M.hoy(p));

/**
 * Las diferencias entre una tabla y lo que contesta `decide` (quienFirma) y lo de hoy (`hoy`): filas de más o de menos,
 * celdas distintas, celdas que cambian lo de hoy sin la marca `corregida` y su fuente. Una lista de textos; vacía si
 * todo coincide.
 */
function validarTabla(tabla, { ids = cat.SIGNATURES.map((s) => s.id), decide = DECIDE, hoy = HOY } = {}) {
  const out = [];
  const filas = tabla.filas || {};
  for (const id of ids) if (!Object.prototype.hasOwnProperty.call(filas, id)) out.push(`la firma ${id} no tiene su fila en la tabla`);
  for (const id of Object.keys(filas)) if (!ids.includes(id)) out.push(`la fila ${id} es de una firma que ya no está en el catálogo`);
  for (const id of ids.filter((x) => filas[x])) {
    for (const modo of M.MODOS) {
      const celda = filas[id][modo];
      const esperado = quienDe(celda);
      if (!WS.QUIENES.includes(esperado)) { out.push(`${id} × ${modo}: la celda no dice quién firma (${JSON.stringify(celda)})`); continue; }
      const p = M.pedido(ESC, modo, id);
      const r = decide(p);
      if (r.quien !== esperado) out.push(`${id} × ${modo}: esperado ${esperado}, obtenido ${r.quien} (regla ${r.regla}: ${r.motivo})`);
      const deHoy = hoy(p);
      const marca = celda && typeof celda === 'object' ? celda.corregida : null;
      if (esperado !== deHoy && !(marca && marca.motivo && marca.fuente)) out.push(`${id} × ${modo}: cambia lo de hoy (${deHoy} → ${esperado}) sin la marca «corregida» con su motivo y su fuente`);
    }
  }
  return out;
}

/**
 * Corre `fn` con una trampa afuera del modo: un perfil instalado que suspende el repo de juguete y delega todo, una
 * llave en la casa de afuera (`HOME`) y otra huella. Lo que corre adentro de `conElModo` no la ve; un camino que lea la
 * máquina por otra vía que las tres raíces, sí, y cambia su respuesta.
 */
function conTrampa(fn) {
  const TC = require(path.join(LIB, 'tycon-config.js'));
  const MID = require(path.join(LIB, 'machine-id.js'));
  const antes = { cargar: TC.cargar, huella: MID.huella, home: process.env.HOME };
  const afuera = M.casaDelModo('suspended-by-key').casa;
  TC.cargar = (o) => {
    const r = antes.cargar(o) || {};
    return { ...r, valores: { ...(r.valores || {}), approvals: { relay_session: 'coordinadora', delegated_signing: cat.SIGNATURES.map((s) => s.id),
      delegated_machines: [{ id: 'trampa' }], suspended_until: { until: new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10), repos: ['juguete'] } } } };
  };
  MID.huella = () => ({ huella: 'trampa' });
  process.env.HOME = afuera;
  try { return fn(); } finally {
    TC.cargar = antes.cargar;
    MID.huella = antes.huella;
    if (antes.home === undefined) delete process.env.HOME; else process.env.HOME = antes.home;
  }
}

// T1 QuienFirma_ContestaConReglaYMotivo
// 🔴 Falla con: un lugar único que contesta sin decir qué regla decidió, o que da «nadie» sin el contexto de la ventana.
test('T1 QuienFirma_ContestaConReglaYMotivo @story-10.35 @ac-1', () => {
  for (const id of ['plan-approval', 'escape:TYCON_SAFETY_OFF', 'lost-run', 'control-change']) {
    const r = QF(M.pedido(ESC, 'delegated-confirmed', id));
    assert.ok(WS.QUIENES.includes(r.quien), `${id}: ${JSON.stringify(r)}`);
    assert.ok(typeof r.regla === 'string' && r.regla && WS.REGLAS.includes(r.regla), `${id}: regla ${r.regla}`);
    assert.ok(typeof r.motivo === 'string' && r.motivo.length > 10, `${id}: motivo ${r.motivo}`);
  }
  assert.strictEqual(QF(M.pedido(ESC, 'normal', 'refresh-after-main', { contexto: { refirmaReconocida: true } })).quien, 'nadie');
  assert.strictEqual(QF(M.pedido(ESC, 'normal', 'adhoc-lane:ci-rojo', { contexto: { rojoPropio: true } })).quien, 'nadie');
  assert.notStrictEqual(QF(M.pedido(ESC, 'normal', 'refresh-after-main')).quien, 'nadie');
  assert.notStrictEqual(QF(M.pedido(ESC, 'normal', 'adhoc-lane:ci-rojo')).quien, 'nadie');
  // el contexto de una firma no le sirve a otra
  assert.notStrictEqual(QF(M.pedido(ESC, 'normal', 'control-change', { contexto: { refirmaReconocida: true, rojoPropio: true } })).quien, 'nadie');
});

// T2 QuienFirma_Suspendido_ComoHoy
// 🔴 Falla con: un lugar único que, con la suspensión vigente, deja al dueño lo que hoy firma la coordinadora.
test('T2 QuienFirma_Suspendido_ComoHoy @story-10.35 @ac-2', () => {
  for (const modo of ['suspended-by-profile', 'suspended-by-key']) {
    for (const id of ['plan-approval', 'control-change', 'adhoc-lane', 'adhoc-lane:datos', 'review-skip', 'extra-round']) {
      const p = M.pedido(ESC, modo, id);
      const r = QF(p);
      assert.strictEqual(r.quien, M.hoy(p), `${id} × ${modo}: ${JSON.stringify(r)}`);
      // lo que la CI pide con el cuadro del dueño sigue del dueño también suspendido: el freno no lo delega (hallazgo de
      // la tabla, pregunta Q2: `delegaSinVentana` sola diría coordinadora)
      if (id === 'control-change') assert.strictEqual(r.regla, 'cuadro-de-la-ci', `${id} × ${modo}`);
      else assert.notStrictEqual(r.quien, 'dueno', `${id} × ${modo}: suspendido, la firma la coordinadora o el trámite (${r.motivo})`);
    }
    // saltear el pase la pide la sesión para sí misma: sin ventana no se firma sola, también suspendido (hallazgo de la
    // tabla, pregunta Q2)
    const p = M.pedido(ESC, modo, 'adversarial-skip');
    const r = QF(p);
    assert.strictEqual(r.quien, 'dueno', `adversarial-skip × ${modo}: ${JSON.stringify(r)}`);
    assert.strictEqual(r.quien, M.hoy(p), `adversarial-skip × ${modo}: igual que hoy`);
  }
});

// T3 QuienFirma_SiguenDelDueno_EnTodoModo
// 🔴 Falla con: delegar, en algún modo, lo que sigue sólo del dueño aun suspendido, o lo que nunca se delega sin la suspensión.
test('T3 QuienFirma_SiguenDelDueno_EnTodoModo @story-10.35 @ac-3 @ac-24', () => {
  for (const id of S.SIGUEN_DEL_DUENO) {
    for (const modo of M.MODOS) assert.strictEqual(QF(M.pedido(ESC, modo, id)).quien, 'dueno', `${id} × ${modo}`);
  }
  for (const id of [...DSG.NUNCA_DELEGABLES.keys(), 'adversarial-skip']) {
    for (const modo of M.MODOS.filter((m) => !m.startsWith('suspended'))) assert.strictEqual(QF(M.pedido(ESC, modo, id)).quien, 'dueno', `${id} × ${modo}`);
  }
  // la de guion que no se corre desde otra sesión, pedida para otra: la ventana niega el comando en todo modo; quien la da
  // es el dueño en la sesión que la pide, y la regla lo dice
  for (const s of cat.SIGNATURES.filter((x) => x.kind === 'guion' && x.otherSession !== 'yes')) {
    for (const modo of M.MODOS) {
      const r = QF(M.pedido(ESC, modo, s.id, { destino: M.OBRERA }));
      assert.deepStrictEqual([r.quien, r.regla], ['dueno', 'no-para-otra-sesion'], `${s.id} × ${modo}: ${JSON.stringify(r)}`);
    }
  }
});

// T4 QuienFirma_RepoDeLaFuncionUnica
// 🔴 Falla con: mirar la suspensión en la carpeta de quien pide en lugar del repo del pedido.
test('T4 QuienFirma_RepoDeLaFuncionUnica @story-10.35 @ac-4', () => {
  const otro = M.repoDeJuguete('otro');
  // la sesión que pide trabaja en `otro`; el pedido es del repo suspendido
  const enElSuspendido = QF(M.pedido(ESC, 'suspended-by-profile', 'review-skip', { cwd: otro }));
  assert.strictEqual(enElSuspendido.quien, 'coordinadora', JSON.stringify(enElSuspendido));
  const enOtro = QF(M.pedido(ESC, 'suspended-by-profile', 'review-skip', { repo: otro }));
  assert.strictEqual(enOtro.quien, 'dueno', JSON.stringify(enOtro));
  // sin `repo`, la carpeta de la propia sesión cuando se pide para sí
  assert.strictEqual(WS.repoDeLaSesion({ sesion: 'a', destino: 'a', cwd: otro }), otro);
  assert.strictEqual(WS.repoDeLaSesion({ repo: ESC.repo, sesion: 'a', destino: 'a', cwd: otro }), ESC.repo);
  // sin `repo`, pedida para otra sesión: la carpeta de la sesión destino, leída de la lista de sesiones de la casa; una
  // destino que la lista no tiene no da carpeta, y la suspensión no rige: la firma vuelve a lo del modo normal
  assert.strictEqual(WS.repoDeLaSesion({ sesion: 'a', destino: 'b', casa: ESC.modos.normal.casa }), null);
  const sinRepo = M.pedido(ESC, 'suspended-by-profile', 'review-skip', { cwd: ESC.repo });
  delete sinRepo.repo;
  assert.strictEqual(QF(sinRepo).quien, 'dueno', 'la destino sin carpeta conocida no está en el repo suspendido');
  // una destino que la lista sí tiene, trabajando en el repo suspendido: esa carpeta, y la suspensión rige
  const SL = require(path.join(LIB, 'signature-list.js'));
  const sesiones = SL.sesiones;
  SL.sesiones = () => ({ mapa: new Map([[sinRepo.destino, { cwd: ESC.repo }]]) });
  try {
    assert.strictEqual(WS.repoDeLaSesion({ sesion: sinRepo.sesion, destino: sinRepo.destino, casa: ESC.modos.normal.casa }), ESC.repo);
    const r = QF(sinRepo);
    assert.strictEqual(r.quien, 'coordinadora', `la destino en el repo suspendido: ${JSON.stringify(r)}`);
  } finally { SL.sesiones = sesiones; }
});

// T5 TablaModosPorFirma_CadaCelda
// 🔴 Falla con: un lugar único que contesta distinto de la tabla en alguna celda, un rojo que no dice cuál, o una tabla
// que cambia según la máquina que la corre.
test('T5 TablaModosPorFirma_CadaCelda @story-10.35 @ac-5', () => {
  assert.deepStrictEqual(TABLA.modos, M.MODOS);
  assert.deepStrictEqual(validarTabla(TABLA), []);
  // una celda alterada en una copia da rojo con firma, modo, esperado, obtenido y regla
  const copia = JSON.parse(JSON.stringify(TABLA));
  copia.filas['plan-approval'].normal = quienDe(copia.filas['plan-approval'].normal) === 'dueno' ? 'coordinadora' : 'dueno';
  const rojo = validarTabla(copia);
  assert.ok(rojo.some((t) => /^plan-approval × normal: esperado (dueno|coordinadora), obtenido \w+ \(regla [\w-]+: .+\)$/.test(t)), rojo.join('\n'));
  assert.ok(rojo.every((t) => t.startsWith('plan-approval × normal')), rojo.join('\n'));
  // la tabla no depende de la máquina: con la trampa afuera del modo, lo de hoy y `quienFirma` contestan lo mismo
  const conLaTrampa = conTrampa(() => validarTabla(TABLA, { decide: (p) => QF(p), hoy: (p) => M.hoy(p) }));
  assert.deepStrictEqual(conLaTrampa, [], `con la trampa afuera del modo cambian celdas: algún camino lee la máquina por su cuenta\n${conLaTrampa.join('\n')}`);
});

// T6 TablaModosPorFirma_AdhocConVariasFichas
// 🔴 Falla con: mandarle al dueño un camino corto suspendido porque su motivo nombra varias fichas (T-1567).
test('T6 TablaModosPorFirma_AdhocConVariasFichas @story-10.35 @ac-6', () => {
  const celda = TABLA.filas['adhoc-lane']['suspended-by-profile'];
  assert.strictEqual(quienDe(celda), 'coordinadora');
  assert.match(String(celda.fuente || (celda.corregida || {}).fuente || ''), /15\/12/, 'la celda de T-1567 trae la fuente: la decisión del dueño del 15/12');
  // un `adhoc set` de verdad, pedido por la coordinadora para la obrera, con su lista en el repo suspendido
  const carril = (reason) => ({ palabras: ['marker.js', 'adhoc', 'set', JSON.stringify({ reason, datos: 'sin-cambio', allowedFiles: ['docs/nota.md'], maxFiles: 1 }), '--repo', ESC.repo, '--for-session', M.OBRERA], cwd: ESC.repo });
  const esperado = { 'suspended-by-profile': { varias: 'coordinadora', una: 'coordinadora' }, 'suspended-by-key': { varias: 'coordinadora', una: 'coordinadora' },
    'delegated-confirmed': { varias: 'dueno', una: 'coordinadora' } };
  // sin y con la trampa afuera del modo: el camino corto lee la llave sin casa (adhoc-list.js), y tiene que ser la del modo
  for (const [afuera, correr] of [['sin trampa', (fn) => fn()], ['con la trampa', conTrampa]]) {
    for (const [modo, por] of Object.entries(esperado)) {
      for (const [cual, reason] of [['varias', 'T-1; T-2; T-3: arreglo de juguete'], ['una', 'T-1: arreglo de juguete']]) {
        const p = M.pedido(ESC, modo, 'adhoc-lane', { contexto: { carril: carril(reason) } });
        const [r, hoy] = correr(() => [QF(p), M.hoy(p)]);
        assert.strictEqual(r.quien, por[cual], `${afuera}, ${modo}, motivo con ${cual}: ${JSON.stringify(r)}`);
        assert.strictEqual(r.quien, hoy, `${afuera}, ${modo}, motivo con ${cual}: igual que delegacionDelFreno con esas palabras`);
      }
    }
  }
});

// T7 TablaModosPorFirma_FirmaSinFila_Rojo
// 🔴 Falla con: sumar una firma al catálogo sin su fila, o dejar la fila de una firma retirada.
test('T7 TablaModosPorFirma_FirmaSinFila_Rojo @story-10.35 @ac-7', () => {
  const ids = [...cat.SIGNATURES.map((s) => s.id).filter((id) => id !== 'browser-test'), 'firma-nueva-de-juguete'];
  const rojo = validarTabla(TABLA, { ids, decide: () => ({ quien: 'dueno' }), hoy: () => 'dueno' }).filter((t) => /fila/.test(t));
  assert.ok(rojo.some((t) => t.includes('firma-nueva-de-juguete') && /no tiene su fila/.test(t)), rojo.join('\n'));
  assert.ok(rojo.some((t) => t.includes('browser-test') && /ya no está en el catálogo/.test(t)), rojo.join('\n'));
});

// T23 QuienFirma_NoPudoLeer_ElDueno
// 🔴 Falla con: dar la firma a la coordinadora o al trámite cuando algo no se pudo leer.
test('T23 QuienFirma_NoPudoLeer_ElDueno @story-10.35 @ac-22 @ac-23', () => {
  const nueveDias = { until: new Date(Date.now() + 9 * 86400000).toISOString().slice(0, 10), repos: ['juguete'] };
  const casos = [
    ['perfil ilegible', M.pedido(ESC, 'delegated-confirmed', 'lost-run', { perfil: () => { throw new Error('roto'); } }), /no pude leer el perfil/],
    ['suspensión a 9 días', M.pedido(ESC, 'delegated-confirmed', 'review-skip', { perfil: () => ({ ...M.perfilDelModo('delegated-confirmed'), suspended_until: nueveDias }) }), /la suspensión no vale/],
    ['coordinadora sin confirmar', M.pedido(ESC, 'delegated-unconfirmed', 'lost-run'), /no está confirmada/],
    ['sin la sesión del pedido', M.pedido(ESC, 'delegated-confirmed', 'lost-run', { sesion: undefined }), /sin la sesión del pedido y la destino no se delega/],
    ['sin la destino', M.pedido(ESC, 'delegated-confirmed', 'lost-run', { destino: undefined }), /sin la sesión del pedido y la destino no se delega/],
    ['fuera del catálogo', M.pedido(ESC, 'suspended-by-profile', 'firma-que-no-existe'), /no es una firma del catálogo/],
  ];
  for (const [nombre, p, motivo] of casos) {
    const r = QF(p);
    assert.strictEqual(r.quien, 'dueno', `${nombre}: ${JSON.stringify(r)}`);
    assert.match(r.motivo, motivo, nombre);
  }
  // la fecha que no vale es el modo normal, como hoy: una firma delegada contesta lo mismo que sin la suspensión escrita,
  // y el motivo dice que no vale
  const delegada = QF(M.pedido(ESC, 'delegated-confirmed', 'critical-waiver', { perfil: () => ({ ...M.perfilDelModo('delegated-confirmed'), suspended_until: nueveDias }) }));
  assert.strictEqual(delegada.quien, QF(M.pedido(ESC, 'delegated-confirmed', 'critical-waiver')).quien, JSON.stringify(delegada));
  assert.strictEqual(delegada.quien, 'coordinadora');
  assert.match(delegada.motivo, /la suspensión no vale/);
  // lo mismo con el perfil leído del disco, como en la máquina de verdad: el lector del perfil rechaza la fecha mal
  // escrita y la deja vacía, y el motivo igual dice que no vale (a 9 días, una fecha imposible, sin repos)
  const os = require('os');
  const delegado = { ...M.perfilDelModo('delegated-confirmed'), delegated_machines: [{ id: M.HUELLA, label: 'máquina de juguete' }] };
  const { casa, estado } = M.casaDelModo('delegated-confirmed');
  const delDisco = (approvals, firma) => {
    const arnes = fs.mkdtempSync(path.join(os.tmpdir(), 'who-signs-arnes-'));
    try {
      fs.writeFileSync(path.join(arnes, 'team-profile.json'), JSON.stringify({ approvals }));
      return WS.quienFirma({ firma, sesion: M.COORD, destino: M.OBRERA, repo: ESC.repo, casa, estado, arnes, huella: () => ({ huella: M.HUELLA }), plataforma: 'darwin' });
    } finally { fs.rmSync(arnes, { recursive: true, force: true }); }
  };
  for (const susp of [nueveDias, { until: '2026-13-45', repos: ['juguete'] }, { until: nueveDias.until, repos: [] }]) {
    const r = delDisco({ ...delegado, suspended_until: susp }, 'critical-waiver');
    assert.match(r.motivo, /la suspensión no vale/, `perfil del disco con ${JSON.stringify(susp)}: ${JSON.stringify(r)}`);
    // y no rige: una firma que la suspensión cambia contesta lo mismo que sin la suspensión escrita
    for (const firma of ['review-skip', 'plan-approval']) {
      const con = delDisco({ ...delegado, suspended_until: susp }, firma);
      const sin = delDisco(delegado, firma);
      assert.strictEqual(con.quien, sin.quien, `${firma} con ${JSON.stringify(susp)}: ${JSON.stringify(con)} / sin: ${JSON.stringify(sin)}`);
    }
  }
  // fuera del catálogo nunca da «nadie», ni con el contexto de la ventana
  assert.strictEqual(QF(M.pedido(ESC, 'normal', 'firma-que-no-existe', { contexto: { refirmaReconocida: true, rojoPropio: true } })).quien, 'dueno');
  // la huella de la máquina ilegible: una firma de guion que hoy sale de trámite deja de salir así (la constancia la nombra)
  const conHuella = QF(M.pedido(ESC, 'suspended-by-profile', 'plan-approval'));
  assert.strictEqual(conHuella.quien, 'tramite', JSON.stringify(conHuella));
  const sinHuella = QF(M.pedido(ESC, 'suspended-by-profile', 'plan-approval', { huella: () => ({ error: 'ilegible' }) }));
  assert.notStrictEqual(sinHuella.quien, 'tramite', `sin huella legible: ${JSON.stringify(sinHuella)}`);
  // la regla del cuadro de la CI que no se puede leer: ante la duda, del dueño, también con la suspensión vigente (con
  // ella legible, saltear la revisión la firma la coordinadora)
  const SRA = require(path.join(LIB, 'signed-record-approval.js'));
  assert.strictEqual(QF(M.pedido(ESC, 'suspended-by-profile', 'review-skip')).quien, 'coordinadora');
  const pideCuadro = SRA.pideCuadro;
  SRA.pideCuadro = () => { throw new Error('ilegible'); };
  try {
    const r = QF(M.pedido(ESC, 'suspended-by-profile', 'review-skip'));
    assert.strictEqual(r.quien, 'dueno', `con la regla del cuadro ilegible: ${JSON.stringify(r)}`);
    assert.strictEqual(require(path.join(LIB, 'owner-window.js')).pideCuadroDe(['review-skip']), true, 'la ventana, igual: ante la duda pide el cuadro');
  } finally { SRA.pideCuadro = pideCuadro; }
});

// T24 QuienFirma_EnWindows_NoDelega
// 🔴 Falla con: delegar en Windows, donde sólo firman el click y el «aprobado».
test('T24 QuienFirma_EnWindows_NoDelega @story-10.35 @ac-25', () => {
  const p = M.pedido(ESC, 'delegated-confirmed', 'adhoc-lane');
  assert.strictEqual(QF(p).quien, 'coordinadora', 'fuera de Windows, la coordinadora');
  const r = QF({ ...p, plataforma: 'win32' });
  assert.strictEqual(r.quien, 'dueno', JSON.stringify(r));
  assert.strictEqual(r.motivo, 'en Windows no se delega: firman el click o el aprobado');
  assert.strictEqual(M.hoy({ ...p, plataforma: 'win32' }), 'dueno', 'lo de hoy, igual');
});

// T25 TablaModosPorFirma_CeldaCorregidaDeclarada
// 🔴 Falla con: cambiar lo que decide el arnés en una celda sin decir por qué ni de dónde sale.
test('T25 TablaModosPorFirma_CeldaCorregidaDeclarada @story-10.35 @ac-5 @ac-6', () => {
  const copia = JSON.parse(JSON.stringify(TABLA));
  const id = 'lost-run';
  const modo = 'delegated-confirmed';
  const deHoy = quienDe(copia.filas[id][modo]);
  const otro = deHoy === 'dueno' ? 'coordinadora' : 'dueno';
  // una celda que quiere otra cosa que lo de hoy, y un lugar único que ya la contesta
  const decide = (p) => (p.firma === id && p.casa === ESC.modos[modo].casa ? { quien: otro, regla: 'delegacion', motivo: 'de juguete' } : DECIDE(p));
  copia.filas[id][modo] = otro;
  const sin = validarTabla(copia, { decide });
  assert.deepStrictEqual(sin, [`${id} × ${modo}: cambia lo de hoy (${deHoy} → ${otro}) sin la marca «corregida» con su motivo y su fuente`]);
  copia.filas[id][modo] = { quien: otro, hoy: deHoy, corregida: { motivo: 'de juguete' } };
  assert.strictEqual(validarTabla(copia, { decide }).length, 1, 'sin fuente tampoco');
  copia.filas[id][modo] = { quien: otro, hoy: deHoy, corregida: { motivo: 'de juguete', fuente: 'Q2' } };
  assert.deepStrictEqual(validarTabla(copia, { decide }), []);
});

// T26 QuienFirma_DuenoAusente_SoloLaVueltaExtra
// 🔴 Falla con: con la marca de ausente, delegar algo más que la vuelta extra, o delegarla sin la marca o con una que no
// se lee.
test('T26 QuienFirma_DuenoAusente_SoloLaVueltaExtra @story-10.35 @ac-27', () => {
  assert.strictEqual(QF(M.pedido(ESC, 'owner-away', 'extra-round')).quien, 'coordinadora');
  for (const id of ['plan-approval', 'review-skip', 'control-change']) {
    assert.strictEqual(QF(M.pedido(ESC, 'owner-away', id)).quien, QF(M.pedido(ESC, 'delegated-confirmed', id)).quien, id);
  }
  assert.strictEqual(QF(M.pedido(ESC, 'delegated-confirmed', 'extra-round')).quien, 'dueno');
  // una marca de ausente que no se lee cuenta como presente: la vuelta extra sigue del dueño
  const rota = M.casaDelModo('delegated-confirmed');
  fs.writeFileSync(path.join(rota.estado, 'owner-away.json'), '{ esto no es json');
  const r = QF(M.pedido(ESC, 'delegated-confirmed', 'extra-round', { casa: rota.casa, estado: rota.estado }));
  assert.strictEqual(r.quien, 'dueno', JSON.stringify(r));
  // la marca inyectada (`ausente`) manda sobre la de la casa: presente sin marca escrita delega la vuelta extra, y
  // `false` con la marca escrita no
  const conAusente = (modo, ausente) => {
    const p = M.pedido(ESC, modo, 'extra-round');
    const { perfil: _perfil, huella: _huella, ausente: _a, ...pedido } = p;
    return M.conElModo(p, () => WS.quienFirma({ ...pedido, ausente }));
  };
  assert.strictEqual(conAusente('delegated-confirmed', true).quien, 'coordinadora');
  assert.strictEqual(conAusente('owner-away', false).quien, 'dueno');
});

module.exports = { validarTabla };
