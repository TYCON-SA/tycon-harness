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
  for (const id of ['plan-approval', 'escape:TYCON_NEW_NAMES', 'lost-run', 'control-change']) {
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
// 🔴 Falla con: mandarle al dueño un camino corto porque su motivo nombra varias fichas (T-1567), o dejar de mandarle
// uno de riesgo alto por delegación.
test('T6 TablaModosPorFirma_AdhocConVariasFichas @story-10.35 @ac-6', () => {
  const celda = TABLA.filas['adhoc-lane']['suspended-by-profile'];
  assert.strictEqual(quienDe(celda), 'coordinadora');
  assert.match(String(celda.fuente || (celda.corregida || {}).fuente || ''), /15\/12/, 'la celda de T-1567 trae la fuente: la decisión del dueño del 15/12');
  // un `adhoc set` de verdad, pedido por la coordinadora para la obrera, con su lista en el repo suspendido
  const carril = (reason, lista = ['docs/nota.md']) => ({ palabras: ['marker.js', 'adhoc', 'set', JSON.stringify({ reason, datos: 'sin-cambio', allowedFiles: lista, maxFiles: 1 }), '--repo', ESC.repo, '--for-session', M.OBRERA], cwd: ESC.repo });
  // el motivo no cambia quién firma: con varias fichas o con una, lo mismo
  const esperado = { 'suspended-by-profile': { varias: 'coordinadora', una: 'coordinadora' }, 'suspended-by-key': { varias: 'coordinadora', una: 'coordinadora' },
    'delegated-confirmed': { varias: 'coordinadora', una: 'coordinadora' } };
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
  // con una ruta de riesgo alto, por delegación lo sigue firmando el dueño, con varias fichas o con una
  for (const [cual, reason] of [['varias', 'T-1; T-2; T-3: arreglo de juguete'], ['una', 'T-1: arreglo de juguete']]) {
    for (const lista of [['src/auth/login.js'], ['scripts/lib/signatures.js']]) {
      const p = M.pedido(ESC, 'delegated-confirmed', 'adhoc-lane', { contexto: { carril: carril(reason, lista) } });
      const [r, hoy] = [QF(p), M.hoy(p)];
      assert.strictEqual(r.quien, 'dueno', `delegated-confirmed, ${lista[0]}, motivo con ${cual}: ${JSON.stringify(r)}`);
      assert.strictEqual(r.quien, hoy, `delegated-confirmed, ${lista[0]}, motivo con ${cual}: igual que delegacionDelFreno con esas palabras`);
    }
  }
});

// 🔴 Falla con: la llave del dev firmada por la coordinadora en algún modo, también con la suspensión del perfil o la
// llave del dueño puestas (decisiones 338 y 341). Que cada celda sea lo que decide el código lo mide T5
test('Llave_NuncaLaFirmaLaCoordinadora_NiConLaSuspension', () => {
  const fila = TABLA.filas['escape:aflojar-el-repo'];
  assert.ok(fila, 'la firma tiene su fila');
  assert.deepStrictEqual(Object.keys(fila).sort(), [...M.MODOS].sort(), 'una celda por modo');
  assert.deepStrictEqual(Object.entries(fila).filter(([, q]) => quienDe(q) !== 'dueno'), [], 'en cada modo la da una persona');
  // directo: ni un perfil que la delega ni la marca de dueño ausente se la dan a la coordinadora
  const DS = require(path.join(__dirname, '..', 'lib', 'delegated-signing.js'));
  const d = DS.delegaSinVentana({ firma: 'escape:aflojar-el-repo', sesion: 'ses-coord', destino: 'ses-a', ausente: true,
    perfil: () => ({ delegated_signing: ['escape:aflojar-el-repo'], owner_only: [], delegated_machines: [] }), huella: () => ({ huella: 'a1b2c3d4e5f60718' }) });
  assert.strictEqual(d.ok, false, JSON.stringify(d));
  assert.strictEqual(d.motivo, DS.NUNCA_DELEGABLES.get('escape:aflojar-el-repo'));
});

// T7 TablaModosPorFirma_FirmaSinFila_Rojo
// 🔴 Falla con: sumar una firma al catálogo sin su fila, o dejar la fila de una firma retirada.
test('T7 TablaModosPorFirma_FirmaSinFila_Rojo @story-10.35 @ac-7', () => {
  const ids = [...cat.SIGNATURES.map((s) => s.id).filter((id) => id !== 'escape:aflojar-el-repo'), 'firma-nueva-de-juguete'];
  const rojo = validarTabla(TABLA, { ids, decide: () => ({ quien: 'dueno' }), hoy: () => 'dueno' }).filter((t) => /fila/.test(t));
  assert.ok(rojo.some((t) => t.includes('firma-nueva-de-juguete') && /no tiene su fila/.test(t)), rojo.join('\n'));
  assert.ok(rojo.some((t) => t.includes('escape:aflojar-el-repo') && /ya no está en el catálogo/.test(t)), rojo.join('\n'));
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

// T27 QuienFirma_SobreCupo_ConLasDosMitades_LaCoordinadora — T-1946, decisión 35 del dueño (21/12)
// 🔴 Falla con: pasar el tope escrito como sólo de la persona (la coordinadora no lo firma ni en los repos del arnés), o
// con una sola mitad alcanzando: el perfil que la delega sin el repo en team-repos.json, el repo sin la delegación, la
// lista en un producto pedida desde una sesión del arnés, `owner_only`, o un `origin` que es una carpeta del arnés.
test('T27 QuienFirma_SobreCupo_ConLasDosMitades_LaCoordinadora — T-1946', () => {
  const { execFileSync } = require('child_process');
  const conOrigen = (nombre, origen = `https://github.com/acme/${nombre}.git`) => {
    const d = M.repoDeJuguete(nombre);
    execFileSync('git', ['-C', d, 'remote', 'set-url', 'origin', origen], { windowsHide: true });
    return d;
  };
  // el árbol del perfil: team-repos.json nombra los cuatro repos del arnés de la organización
  const arnesDir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'who-signs-arnes-'));
  const ref = (repo) => ({ platform: 'github', org: 'acme', repo });
  fs.writeFileSync(path.join(arnesDir, 'team-repos.json'), JSON.stringify({ version: 1, public: ref('tycon-harness'), profile: ref('harness-team-profile'),
    operations: ref('harness-team-operations'), maintainers: ref('harness-maintainers') }));
  const arnes = conOrigen('tycon-harness');
  const producto = conOrigen('juguete-producto');
  // un clon cuyo origin es la carpeta del arnés: se podría reapuntar, no cuenta
  const conOrigenLocal = conOrigen('copia-local', arnes);
  const conDelegada = (modo, extra = {}) => () => ({ ...M.perfilDelModo(modo), delegated_signing: [...M.DELEGADAS, 'adhoc-lane', cat.SOBRE_CUPO], ...extra });
  const sinDelegada = (modo) => () => ({ ...M.perfilDelModo(modo), delegated_signing: [...M.DELEGADAS, 'adhoc-lane'] });
  const nueve = Array.from({ length: 9 }, (_, i) => `src/f${i}.js`);
  const carril = (repo, allowedFiles) => ({ palabras: ['marker.js', 'adhoc', 'set', JSON.stringify({ reason: 'T-1: arreglo de juguete', datos: 'sin-cambio', allowedFiles, maxFiles: 10 }),
    '--repo', repo, '--for-session', M.OBRERA], cwd: repo });
  const pide = (modo, repo, perfil, { allowedFiles = nueve, conCarril = true, repoDeLaLista = repo, arnes: elArnes = arnesDir } = {}) =>
    M.pedido(ESC, modo, cat.SOBRE_CUPO, { repo, perfil, arnes: elArnes, contexto: conCarril ? { carril: carril(repoDeLaLista, allowedFiles) } : {} });
  const quien = (p) => QF(p).quien;
  const MODO = 'delegated-confirmed';
  // las dos mitades: el perfil la delega por su nombre y el repo es uno de los del arnés en team-repos.json
  assert.strictEqual(quien(pide(MODO, arnes, conDelegada(MODO))), 'coordinadora', 'con las dos mitades la firma la coordinadora');
  // una sola mitad: como hoy
  assert.strictEqual(quien(pide(MODO, producto, conDelegada(MODO))), 'dueno', 'en un producto, la persona aunque el perfil la delegue');
  assert.strictEqual(quien(pide(MODO, arnes, sinDelegada(MODO))), 'dueno', 'en el arnés sin la delegación en el perfil, la persona');
  // la mitad del repo se mide en la lista, no en la sesión: una sesión del arnés que pide la lista de un producto
  assert.strictEqual(quien(pide(MODO, arnes, conDelegada(MODO), { repoDeLaLista: producto })), 'dueno', 'la lista en un producto, aunque la sesión sea del arnés');
  // owner_only la devuelve al dueño
  assert.strictEqual(quien(pide(MODO, arnes, conDelegada(MODO, { owner_only: [cat.SOBRE_CUPO] }))), 'dueno', 'owner_only: la persona');
  // un origin que es una carpeta no es un repo del arnés
  assert.strictEqual(quien(pide(MODO, conOrigenLocal, conDelegada(MODO))), 'dueno', 'origin local: la persona');
  // un producto con una reescritura de direcciones que lo muestra como el arnés (git remote get-url ya la aplica): la persona
  const disfrazado = conOrigen('juguete-disfrazado');
  execFileSync('git', ['-C', disfrazado, 'config', 'url.https://github.com/acme/tycon-harness.git.insteadOf', 'https://github.com/acme/juguete-disfrazado.git'], { windowsHide: true });
  assert.strictEqual(quien(pide(MODO, disfrazado, conDelegada(MODO))), 'dueno', 'insteadOf en el repo: la persona');
  // el origin del arnés con una dirección de empujar ajena (pushurl) o una reescritura sólo de empujar (pushInsteadOf): la persona
  const empujaAfuera = conOrigen('tycon-harness');
  execFileSync('git', ['-C', empujaAfuera, 'config', 'remote.origin.pushurl', 'https://github.com/acme/juguete-producto.git'], { windowsHide: true });
  assert.strictEqual(quien(pide(MODO, empujaAfuera, conDelegada(MODO))), 'dueno', 'pushurl ajeno: la persona');
  const reescribeAlEmpujar = conOrigen('harness-team-profile');
  execFileSync('git', ['-C', reescribeAlEmpujar, 'config', 'url.https://github.com/acme/juguete-producto.git.pushInsteadOf', 'https://github.com/acme/harness-team-profile.git'], { windowsHide: true });
  assert.strictEqual(quien(pide(MODO, reescribeAlEmpujar, conDelegada(MODO))), 'dueno', 'pushInsteadOf: la persona');
  // el freno (owner-window.js `delegacionDelFreno`) le pasa a quién firma la lista del pedido también al pasar el tope: sin
  // ella, quién firma no sabe en qué repos cae y siempre manda a la persona
  const OW = require(path.join(LIB, 'owner-window.js'));
  let contexto = null;
  const palabrasDelPedido = carril(arnes, nueve).palabras;
  const dl = OW.delegacionDelFreno({ pendientes: [cat.SOBRE_CUPO], firmaGuion: cat.SOBRE_CUPO, sesion: M.OBRERA, destino: M.OBRERA,
    casa: fs.mkdtempSync(path.join(require('os').tmpdir(), 'who-signs-freno-')), repo: arnes, palabras: palabrasDelPedido, cwd: arnes, topes: { maximo: 8 },
    quienFirma: (q) => { contexto = q.contexto; return { quien: 'coordinadora', delegacion: { ok: true } }; } });
  assert.ok(dl.delegada, 'el freno la desvía a la coordinadora');
  assert.deepStrictEqual(contexto && contexto.carril, { palabras: palabrasDelPedido, cwd: arnes, topes: { maximo: 8 } }, 'el freno le pasa la lista a quién firma');
  // con GIT_CONFIG apuntando a un archivo vacío, `git config` no vería la reescritura del repo que `get-url` aplica: no cuenta
  const vacio = path.join(fs.mkdtempSync(path.join(require('os').tmpdir(), 'who-signs-gitconfig-')), 'vacio');
  fs.writeFileSync(vacio, '');
  const previo = process.env.GIT_CONFIG;
  process.env.GIT_CONFIG = vacio;
  try {
    assert.strictEqual(quien(pide(MODO, disfrazado, conDelegada(MODO))), 'dueno', 'insteadOf en el repo con GIT_CONFIG vacío: la persona');
  } finally { if (previo === undefined) delete process.env.GIT_CONFIG; else process.env.GIT_CONFIG = previo; }
  // la misma reescritura inyectada por el entorno no se lee: el producto sigue siendo un producto
  const otroProducto = conOrigen('juguete-otro');
  const inyectada = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'url.https://github.com/acme/tycon-harness.git.insteadOf', GIT_CONFIG_VALUE_0: 'https://github.com/acme/juguete-otro.git' };
  const antes = Object.fromEntries(Object.keys(inyectada).map((k) => [k, process.env[k]]));
  Object.assign(process.env, inyectada);
  try {
    assert.strictEqual(quien(pide(MODO, otroProducto, conDelegada(MODO))), 'dueno', 'insteadOf por el entorno: la persona');
  } finally { for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
  // team-repos.json ausente, roto o sin los repos: no se sabe cuáles son del arnés, la persona
  const arnesRoto = (contenido) => {
    const d = fs.mkdtempSync(path.join(require('os').tmpdir(), 'who-signs-arnes-roto-'));
    if (contenido !== null) fs.writeFileSync(path.join(d, 'team-repos.json'), contenido);
    return d;
  };
  for (const [caso, contenido] of [['ausente', null], ['roto', '{ no es json'], ['sin repos', JSON.stringify({ version: 1 })]]) {
    assert.strictEqual(quien(pide(MODO, arnes, conDelegada(MODO), { arnes: arnesRoto(contenido) })), 'dueno', `team-repos.json ${caso}: la persona`);
  }
  // un repo sin origin propio no se cubre con un origin puesto en otro archivo de configuración (GIT_CONFIG_GLOBAL)
  const sinOrigen = conOrigen('juguete-sin-origen');
  execFileSync('git', ['-C', sinOrigen, 'remote', 'remove', 'origin'], { windowsHide: true });
  const globalFalso = path.join(fs.mkdtempSync(path.join(require('os').tmpdir(), 'who-signs-global-')), 'gitconfig');
  fs.writeFileSync(globalFalso, '[remote "origin"]\n\turl = https://github.com/acme/tycon-harness.git\n');
  const globalPrevio = process.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_GLOBAL = globalFalso;
  try {
    assert.strictEqual(quien(pide(MODO, sinOrigen, conDelegada(MODO))), 'dueno', 'origin sólo en el global: la persona');
  } finally { if (globalPrevio === undefined) delete process.env.GIT_CONFIG_GLOBAL; else process.env.GIT_CONFIG_GLOBAL = globalPrevio; }
  // sin la lista que se pide no se sabe dónde pasa el tope: la persona
  assert.strictEqual(quien(pide(MODO, arnes, conDelegada(MODO), { conCarril: false })), 'dueno', 'sin la lista del carril, la persona');
  // riesgo alto (producción, firmas, el perfil, team-repos.json): en los repos del arnés, la coordinadora (decisión 98,
  // T-2195); en un producto, la persona aunque rija la suspensión en ese repo, como hoy
  const SUSP = 'suspended-by-profile';
  const suspendido = conDelegada(SUSP, { suspended_until: { until: '2099-01-01', repos: ['tycon-harness', 'juguete-producto'] } });
  for (const sensible of ['team-repos.json', ['team', 'profile.json'].join('-'), 'scripts/lib/signatures.js', 'scripts/production/guard-libs/lib/tycon-config.js']) {
    assert.strictEqual(quien(pide(SUSP, arnes, suspendido, { allowedFiles: [...nueve, sensible] })), 'coordinadora', `${sensible}: riesgo alto en el arnés, la coordinadora`);
    assert.strictEqual(quien(pide(MODO, arnes, conDelegada(MODO), { allowedFiles: [...nueve, sensible] })), 'coordinadora', `${sensible}: riesgo alto en el arnés sin suspensión, la coordinadora`);
    assert.strictEqual(quien(pide(SUSP, producto, suspendido, { allowedFiles: [...nueve, sensible] })), 'dueno', `${sensible}: riesgo alto en un producto, la persona aunque rija la suspensión`);
    assert.strictEqual(quien(pide(MODO, arnes, conDelegada(MODO), { allowedFiles: [...nueve, sensible], arnes: arnesRoto(null) })), 'dueno', `${sensible}: sin team-repos.json, la persona`);
  }
  assert.strictEqual(quien(pide(SUSP, arnes, suspendido)), 'coordinadora', 'sin riesgo alto, con la suspensión, la coordinadora');
  // sin las dos mitades, la suspensión contesta igual que hoy: pasar el tope sigue del dueño
  const suspendidoSinDelegada = () => ({ ...sinDelegada(SUSP)(), suspended_until: { until: '2099-01-01', repos: ['tycon-harness', 'juguete-producto'] } });
  assert.strictEqual(quien(pide(SUSP, arnes, suspendidoSinDelegada)), 'dueno', 'suspendido en el arnés sin la delegación: como hoy');
  assert.strictEqual(quien(pide(SUSP, producto, conDelegada(SUSP, { suspended_until: { until: '2099-01-01', repos: ['juguete-producto'] } }))), 'dueno',
    'suspendido en un producto con la delegación: como hoy');
});

// 🔴 Falla con: un producto que pasa por repo del arnés y le saca el aviso al dueño (solo, o mezclado con uno del arnés),
// o un pedido sin repos o sin team-repos.json que se da por del arnés.
test('T29 ReposDelArnes_TodosONinguno_ElCriterioDeLosAvisos — T-2200', () => {
  const { execFileSync } = require('child_process');
  const conOrigen = (nombre) => {
    const d = M.repoDeJuguete(nombre);
    execFileSync('git', ['-C', d, 'remote', 'set-url', 'origin', `https://github.com/acme/${nombre}.git`], { windowsHide: true });
    return d;
  };
  const arnesDir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'who-signs-arnes-'));
  const ref = (repo) => ({ platform: 'github', org: 'acme', repo });
  fs.writeFileSync(path.join(arnesDir, 'team-repos.json'), JSON.stringify({ version: 1, public: ref('tycon-harness'), profile: ref('harness-team-profile'),
    operations: ref('harness-team-operations'), maintainers: ref('harness-maintainers') }));
  const publico = conOrigen('tycon-harness');
  const perfil = conOrigen('harness-team-profile');
  const producto = conOrigen('juguete-producto');
  const no = (raices, arnes = arnesDir) => WS.delegacion.porQueNoSonDelArnes(raices, { arnes });
  assert.strictEqual(no([publico, perfil]), null, 'los dos son del arnés');
  assert.match(String(no([producto])), /no es uno de los repos del arnés/, 'un producto');
  assert.match(String(no([publico, producto])), /juguete-producto no es uno de los repos del arnés/, 'mezclado con un producto cuenta como producto');
  assert.match(String(no([])), /no sé en qué repos cae/, 'sin repos');
  assert.match(String(no(null)), /no sé en qué repos cae/, 'sin lista');
  const sinArchivo = fs.mkdtempSync(path.join(require('os').tmpdir(), 'who-signs-sin-repos-'));
  assert.match(String(no([publico], sinArchivo)), /no pude leer los repos del arnés/, 'sin team-repos.json');
});

// T28 QuienFirma_SobreCupo_NuncaDeTramite — T-1946
// 🔴 Falla con: pasar el tope nombrado en approvals.delegated_signing y firmado por el arnés solo, sin nadie (la firma de
// trámite), en vez de por la coordinadora: sería menos que lo de hoy, no más.
test('T28 QuienFirma_SobreCupo_NuncaDeTramite — T-1946', () => {
  const r = require(path.join(LIB, 'automatic-signing.js')).esDeTramite({ firma: cat.SOBRE_CUPO, perfil: () => ({ delegated_signing: ['adhoc-lane', cat.SOBRE_CUPO] }) });
  assert.strictEqual(r.ok, false);
  assert.match(r.motivo, /no sale como trámite/, 'la niega por ser siempre de una persona, no por no estar delegada');
});

// ── La tabla de main contra el pedido de la decisión 98 (T-2195) ─────────────────────────────────────────────────────
// Quién firma abrir un camino corto (al) y pasar su tope (sc), forma por forma: el repo de la lista (uno del arnés o un
// producto), la lista y el modo de la máquina. Cada celda: T (trámite: el arnés solo), C (la coordinadora por
// delegación) o D (el dueño). Las columnas: normal, delegada con la coordinadora confirmada, sin confirmar, dueño
// ausente, suspendida por el perfil, y el perfil sin nombrar el camino corto (la delegación de fábrica). La lista que
// mezcla repos sólo se arma con un grupo de repos declarado: la regla que la niega la mide T7c de
// adhoc-suspension-sensitive.test.js.
const MODOS_DE_LA_TABLA = ['normal', 'delegated-confirmed', 'delegated-unconfirmed', 'owner-away', 'suspended-by-profile', 'factory-default'];
// lo que contestaba main antes del pedido, medido con el mismo armado
const EN_MAIN = Object.freeze({
  'al arnes pruebas': 'DTTTTC', 'al arnes codigo': 'DTTTTC', 'al arnes produccion': 'DDDDDD', 'al arnes quien-firma': 'DDDDCD',
  'al arnes sensible': 'DDDDDD', 'al arnes seis': 'DDDDDD',
  'al producto pruebas': 'DTTTTC', 'al producto codigo': 'DTTTTD', 'al producto produccion': 'DDDDDD', 'al producto quien-firma': 'DDDDCD',
  'al producto sensible': 'DDDDDD', 'al producto seis': 'DDDDDD',
  'sc arnes pruebas': 'DCDCCD', 'sc arnes codigo': 'DCDCCD', 'sc arnes produccion': 'DDDDDD', 'sc arnes quien-firma': 'DDDDDD',
  'sc arnes sensible': 'DDDDDD', 'sc arnes seis': 'DCDCCD',
  'sc producto pruebas': 'DDDDDD', 'sc producto codigo': 'DDDDDD', 'sc producto produccion': 'DDDDDD', 'sc producto quien-firma': 'DDDDDD',
  'sc producto sensible': 'DDDDDD', 'sc producto seis': 'DDDDDD',
});
// lo único que cambia la decisión 98: en el arnés, lo de riesgo alto pasa a la coordinadora donde ya delegaba lo demás.
// Sin confirmar, la persona; pasar el tope con el perfil de fábrica (que no lo nombra), la persona. En un producto, nada.
// De 6 a 8 archivos de programa en el arnés («seis»), también la coordinadora, salvo lo que toca producción o datos (T32)
const CON_LA_98 = Object.freeze({
  'al arnes seis': 'DCDCCC',
  'al arnes produccion': 'DCDCCC', 'al arnes quien-firma': 'DCDCCC', 'al arnes sensible': 'DCDCCC',
  'sc arnes produccion': 'DCDCCD', 'sc arnes quien-firma': 'DCDCCD', 'sc arnes sensible': 'DCDCCD',
});

// 🔴 Falla con: un repo del arnés con dos copias de trabajo que no cuenta como del arnés (git no contestó: `--worktree`
//    sale 128 sin la extensión), o un origin ajeno en la configuración de la copia que cuenta como del arnés.
test('T29b ReposDelArnes_ConDosCopiasDeTrabajo_ConYSinLaExtension', () => {
  const os = require('os');
  const { execFileSync } = require('child_process');
  const g = (d, ...a) => execFileSync('git', ['-C', d, ...a], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const conDosCopias = (nombre) => {
    const d = M.repoDeJuguete(nombre);
    g(d, 'remote', 'set-url', 'origin', `https://github.com/acme/${nombre}.git`);
    const copia = path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'who-signs-copia-'))), nombre);
    g(d, 'worktree', 'add', '-q', '-b', 'otra', copia);
    return { d, copia };
  };
  const arnesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'who-signs-copias-arnes-'));
  const ref = (repo) => ({ platform: 'github', org: 'acme', repo });
  fs.writeFileSync(path.join(arnesDir, 'team-repos.json'), JSON.stringify({ version: 1, public: ref('tycon-harness'), profile: ref('harness-team-profile'),
    operations: ref('harness-team-operations'), maintainers: ref('harness-maintainers') }));
  const no = (raices) => WS.delegacion.porQueNoSonDelArnes(raices, { arnes: arnesDir });
  // sin la extensión: las dos copias del arnés cuentan como del arnés, y un producto con dos copias sigue sin contar
  const publico = conDosCopias('tycon-harness');
  assert.strictEqual(no([publico.d]), null, 'la copia principal, sin la extensión');
  assert.strictEqual(no([publico.copia]), null, 'la segunda copia, sin la extensión');
  const producto = conDosCopias('juguete-producto');
  assert.match(String(no([producto.d])), /juguete-producto no es uno de los repos del arnés/, 'un producto con dos copias');
  assert.match(String(no([producto.copia])), /juguete-producto no es uno de los repos del arnés/, 'la segunda copia de un producto');
  // con la extensión: se lee también la configuración de la copia, y un origin ajeno puesto ahí no la hace del arnés
  const perfil = conDosCopias('harness-team-profile');
  g(perfil.d, 'config', '--local', 'extensions.worktreeConfig', 'true');
  assert.strictEqual(no([perfil.d]), null, 'con la extensión y sin nada en la copia');
  g(perfil.copia, 'config', '--worktree', 'remote.origin.url', 'https://github.com/otra/juguete-producto.git');
  assert.match(String(g(perfil.copia, 'config', '--get-all', 'remote.origin.url')), /github\.com\/otra\/juguete-producto/, 'git lee el de la copia');
  assert.match(String(no([perfil.copia])), /harness-team-profile no es uno de los repos del arnés/, 'un origin ajeno en la copia');
  assert.strictEqual(no([perfil.d]), null, 'la copia principal no lee la configuración de la otra');
  // una extensión ilegible es un error de git: como cualquier otro, va a la persona (git ya no abre el repo, así que la
  // primera lectura sale 128; esto mide la conducta, no cuál de las lecturas falla)
  g(publico.d, 'config', '--local', 'extensions.worktreeConfig', 'quizas');
  assert.match(String(no([publico.d])), /git no contestó en tycon-harness/, 'la extensión ilegible');
  // y cada lectura nueva por su lado, en un repo que git abre bien: si git no contesta la de la extensión, o la de la
  // copia con la extensión prendida, va a la persona (no se toma como «sin extensión» ni como «sin nada en la copia»)
  const CGE = require('../lib/clean-git-env.js');
  const runGit = CGE.runGit;
  const fallaSi = (cual) => { CGE.runGit = (d, a, o) => (cual(a) ? { status: 128, raw: '', error: null } : runGit(d, a, o)); };
  try {
    fallaSi((a) => a.includes('extensions.worktreeConfig'));
    assert.match(String(no([perfil.d])), /git no contestó en harness-team-profile/, 'git no contesta la extensión');
    fallaSi((a) => a.includes('--worktree'));
    assert.match(String(no([perfil.d])), /git no contestó en harness-team-profile/, 'git no contesta la configuración de la copia');
  } finally { CGE.runGit = runGit; }
  assert.strictEqual(no([perfil.d]), null, 'con git de vuelta, sigue siendo del arnés');
});

/** La tabla que contesta este árbol, con el freno entero: el trámite y su cupo, y después la delegación con quién firma.
 *  Con `dosCopias`, cada repo de juguete suma una segunda copia de trabajo, como los repos reales de una máquina.
 *  `listas` cambia las listas de la tabla; con ellas, cada una se pide con la firma que le toca por su tamaño. */
function tablaDeQuienFirma({ dosCopias = false, listas = null, modos = MODOS_DE_LA_TABLA } = {}) {
  const os = require('os');
  const { execFileSync } = require('child_process');
  const OW = require(path.join(LIB, 'owner-window.js'));
  const TR = require(path.join(LIB, 'automatic-signing.js'));
  const padre = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'who-signs-98-')));
  const conOrigen = (nombre) => {
    const d = path.join(padre, nombre);
    fs.renameSync(M.repoDeJuguete(nombre), d);
    execFileSync('git', ['-C', d, 'remote', 'set-url', 'origin', `https://github.com/acme/${nombre}.git`], { windowsHide: true });
    if (dosCopias) execFileSync('git', ['-C', d, 'worktree', 'add', '-q', '-b', 'otra', path.join(padre, `${nombre}-otra`)], { windowsHide: true, stdio: 'ignore' });
    return d;
  };
  const ref = (repo) => ({ platform: 'github', org: 'acme', repo });
  const arnesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'who-signs-98-arnes-'));
  fs.writeFileSync(path.join(arnesDir, 'team-repos.json'), JSON.stringify({ version: 1, public: ref('tycon-harness'), profile: ref('harness-team-profile'),
    operations: ref('harness-team-operations'), maintainers: ref('harness-maintainers') }));
  const REPOS = { arnes: conOrigen('tycon-harness'), producto: conOrigen('juguete-producto') };
  const LISTAS = listas || {
    pruebas: ['scripts/tests/x.test.js'], codigo: ['src/f0.js', 'src/f1.js'], produccion: ['src/f0.js', 'scripts/production/install-guard.sh'],
    'quien-firma': ['src/f0.js', 'scripts/lib/signatures.js'], sensible: ['src/f0.js', 'team-repos.json'], seis: Array.from({ length: 6 }, (_, i) => `src/f${i}.js`),
  };
  const perfilCon = (modo) => () => {
    if (modo === 'factory-default') return { ...M.perfilDelModo('delegated-confirmed'), delegated_signing: [...M.DELEGADAS] };
    const p = M.perfilDelModo(modo);
    return modo === 'normal' ? p : { ...p, delegated_signing: [...M.DELEGADAS, 'adhoc-lane', cat.SOBRE_CUPO],
      ...(p.suspended_until ? { suspended_until: { ...p.suspended_until, repos: ['tycon-harness', 'juguete-producto'] } } : {}) };
  };
  const out = {};
  for (const firma of ['adhoc-lane', cat.SOBRE_CUPO]) {
    for (const [rk, repo] of Object.entries(REPOS)) {
      for (const [lk, lista] of Object.entries(LISTAS)) {
        if (listas && firma !== (lista.length > 8 ? cat.SOBRE_CUPO : 'adhoc-lane')) continue;
        const k = `${firma === 'adhoc-lane' ? 'al' : 'sc'} ${rk} ${lk}`;
        out[k] = modos.map((modo) => {
          const payload = { reason: 'T-1: arreglo de juguete', datos: 'sin-cambio', allowedFiles: lista, ...(firma === cat.SOBRE_CUPO ? { maxFiles: 10 } : listas ? { maxFiles: Math.max(lista.length, 5) } : {}) };
          const palabras = ['marker.js', 'adhoc', 'set', JSON.stringify(payload), '--repo', repo, '--for-session', M.OBRERA];
          const topes = { maximo: 8, delegado: 5 };
          const p = M.pedido(ESC, modo === 'factory-default' ? 'delegated-confirmed' : modo, firma, { repo, perfil: perfilCon(modo), arnes: arnesDir, contexto: { carril: { palabras, cwd: repo, topes } } });
          return M.conElModo(p, () => {
            const t = TR.esDeTramite({ firma, home: p.casa });
            if (t.ok && OW.rutinaSinPermisos({ guion: firma, pendientes: [firma], palabras, destino: M.OBRERA, casa: p.casa, topes, cwd: repo, sesion: M.OBRERA }).ok) return 'T';
            const dl = OW.delegacionDelFreno({ pendientes: [firma], firmaGuion: firma, sesion: p.sesion, destino: p.destino, casa: p.casa, repo: p.repo, palabras, cwd: repo, topes, enWindows: false,
              quienFirma: (q) => WS.quienFirma({ ...q, perfil: p.perfil, huella: p.huella, arnes: p.arnes, ausente: p.ausente }) });
            return dl.delegada ? 'C' : 'D';
          });
        }).join('');
      }
    }
  }
  return out;
}

// T30 LaTabla_MainContraElPedido — decisión 98, T-2195
// 🔴 Falla con: una celda de un producto que cambia, una del arnés que cambia fuera de lo de riesgo alto y del tamaño, una
//    de ésas que sigue en el dueño con la coordinadora confirmada, o la coordinadora sin confirmar que firma.
test('T30 LaTabla_MainContraElPedido — decisión 98: en un producto nada cambia; en el arnés, lo de riesgo alto y el tamaño', () => {
  const hoy = tablaDeQuienFirma();
  const esperada = { ...EN_MAIN, ...CON_LA_98 };
  const distintas = Object.keys(esperada).filter((k) => hoy[k] !== esperada[k]).map((k) => `${k}: se esperaba ${esperada[k]} y da ${hoy[k]}`);
  assert.deepStrictEqual(distintas, []);
  // lo que cambia contra main es sólo del arnés
  const cambian = Object.keys(EN_MAIN).filter((k) => EN_MAIN[k] !== hoy[k]);
  assert.ok(cambian.length && cambian.every((k) => / arnes /.test(k)), cambian.join(', '));
});

// T31 LaTabla_ConDosCopiasDeTrabajo_EsLaMisma
// 🔴 Falla con: un repo con una segunda copia de trabajo que contesta otra tabla que con una sola (en el arnés, todo al
//    dueño porque git no contestó; en un producto, cualquier celda que cambia).
test('T31 LaTabla_ConDosCopiasDeTrabajo_EsLaMisma — los repos reales tienen más de una copia', () => {
  const hoy = tablaDeQuienFirma({ dosCopias: true });
  const esperada = { ...EN_MAIN, ...CON_LA_98 };
  const distintas = Object.keys(esperada).filter((k) => hoy[k] !== esperada[k]).map((k) => `${k}: se esperaba ${esperada[k]} y da ${hoy[k]}`);
  assert.deepStrictEqual(distintas, []);
});

// T32 LaTabla_PorTamano — decisión 98: el permiso para empezar, de 5 a 9 archivos de programa
// 🔴 Falla con: 6, 7 u 8 archivos en el arnés que le siguen llegando al dueño; 5 o 9 que cambian de firmante; un producto en
//    el que cambia algo; o la coordinadora que pasa a dar, con 6 a 8 archivos, lo que toca producción o datos.
test('T32 LaTabla_PorTamano — en el arnés, de 6 a 8 archivos abre la coordinadora, salvo producción y datos', () => {
  // un archivo que decide el tipo, sumado a los comunes. El freno de producción no es de riesgo alto en un repo sin el
  // inventario de los controles: igual lo sigue dando una persona
  const tipos = { comun: null, control: 'scripts/lib/signatures.js', produccion: 'scripts/production/install-guard.sh',
    'freno-de-produccion': 'scripts/hooks/prod-access-guard.js', migracion: 'db/001.sql', permisos: 'src/auth/login.js' };
  // con la coordinadora confirmada; los demás modos, en la fila «seis» de T30
  const modos = ['delegated-confirmed'];
  const listas = {};
  const esperada = {};
  for (const n of [5, 6, 7, 8, 9]) {
    for (const [tipo, uno] of Object.entries(tipos)) {
      listas[`${n} ${tipo}`] = [...Array.from({ length: uno ? n - 1 : n }, (_, i) => `src/f${i}.js`), ...(uno ? [uno] : [])];
      const firma = n > 8 ? 'sc' : 'al';
      const sigueDelDueno = n >= 6 && n <= 8 && !['comun', 'control'].includes(tipo);
      const deTramite = n === 5 && ['comun', 'freno-de-produccion'].includes(tipo);
      esperada[`${firma} arnes ${n} ${tipo}`] = sigueDelDueno ? 'D' : deTramite ? 'T' : 'C';
      esperada[`${firma} producto ${n} ${tipo}`] = deTramite ? 'T' : 'D';
    }
  }
  const hoy = tablaDeQuienFirma({ listas, modos });
  const distintas = Object.keys(esperada).filter((k) => hoy[k] !== esperada[k]).map((k) => `${k}: se esperaba ${esperada[k]} y da ${hoy[k]}`);
  assert.deepStrictEqual(distintas, []);
  assert.deepStrictEqual(Object.keys(hoy).sort(), Object.keys(esperada).sort());
});

// T32b LoQueLaCopiaYaCambio — decisión 98
// 🔴 Falla con: el freno que le ofrece a la coordinadora 6 archivos comunes cuando la copia ya cambió algo de producción: el
//    guion mide lo que la copia cambió y se lo niega, y el pedido no le llega a nadie.
test('T32b LoQueLaCopiaYaCambio — con producción ya cambiada en la copia, 6 archivos comunes los abre una persona', () => {
  const { execFileSync } = require('child_process');
  const repo = M.repoDeJuguete('tycon-harness');
  execFileSync('git', ['-C', repo, 'remote', 'set-url', 'origin', 'https://github.com/acme/tycon-harness.git'], { windowsHide: true });
  const arnes = fs.mkdtempSync(path.join(require('os').tmpdir(), 'who-signs-copia-'));
  const ref = (r) => ({ platform: 'github', org: 'acme', repo: r });
  fs.writeFileSync(path.join(arnes, 'team-repos.json'), JSON.stringify({ version: 1, public: ref('tycon-harness'), profile: ref('harness-team-profile'),
    operations: ref('harness-team-operations'), maintainers: ref('harness-maintainers') }));
  const seis = Array.from({ length: 6 }, (_, i) => `src/f${i}.js`);
  const palabras = ['marker.js', 'adhoc', 'set', JSON.stringify({ reason: 'T-1: arreglo de juguete', datos: 'sin-cambio', allowedFiles: seis })];
  const niega = () => require(path.join(LIB, 'owner-window.js')).pasaDelCupoDelegado(palabras, 5, repo, { porDelegacion: true, arnes });
  assert.strictEqual(niega(), null, 'sin nada cambiado, la coordinadora');
  fs.mkdirSync(path.join(repo, 'scripts', 'production'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'scripts', 'production', 'x.js'), '// x\n');
  execFileSync('git', ['-C', repo, 'add', '.'], { windowsHide: true });
  assert.match(String(niega()), /sin una persona se abren hasta 5/);
});

// T33 EmpezarNoEsEntrar — decisión 98. Un candado: hoy ninguna de las dos mira la lista del pedido, y así tienen que seguir
// 🔴 Falla con: la coordinadora que, por abrir más en el arnés, firma también la entrada a main de un control, o deja pasar
//    un cambio de datos o de permisos sin la suspensión (con ella ya lo firmaba: table.json).
test('T33 EmpezarNoEsEntrar — en el arnés, la entrada a main de un control y el cambio de datos siguen del dueño', () => {
  const repo = M.repoDeJuguete('tycon-harness');
  require('child_process').execFileSync('git', ['-C', repo, 'remote', 'set-url', 'origin', 'https://github.com/acme/tycon-harness.git'], { windowsHide: true });
  const arnes = fs.mkdtempSync(path.join(require('os').tmpdir(), 'who-signs-entrar-'));
  const ref = (r) => ({ platform: 'github', org: 'acme', repo: r });
  fs.writeFileSync(path.join(arnes, 'team-repos.json'), JSON.stringify({ version: 1, public: ref('tycon-harness'), profile: ref('harness-team-profile'),
    operations: ref('harness-team-operations'), maintainers: ref('harness-maintainers') }));
  const seis = Array.from({ length: 6 }, (_, i) => `src/f${i}.js`);
  const palabras = ['marker.js', 'adhoc', 'set', JSON.stringify({ reason: 'T-1: arreglo de juguete', datos: 'sin-cambio', allowedFiles: seis }), '--repo', repo, '--for-session', M.OBRERA];
  const quien = (modo, firma) => {
    // un perfil que nombra las dos que nunca se delegan; el camino corto, de fábrica (nombrado, sale primero como trámite)
    const perfil = () => ({ ...M.perfilDelModo(modo), delegated_signing: [...M.DELEGADAS, 'control-change', 'adhoc-lane:datos'] });
    return QF(M.pedido(ESC, modo, firma, { repo, arnes, perfil, contexto: { carril: { palabras, cwd: repo, topes: { maximo: 8, delegado: 5 } } } }));
  };
  // el mismo pedido, en el mismo repo: empezar lo da la coordinadora
  const empezar = quien('delegated-confirmed', 'adhoc-lane');
  assert.strictEqual(empezar.quien, 'coordinadora', JSON.stringify(empezar));
  for (const modo of M.MODOS) {
    for (const firma of ['control-change', ...(modo.startsWith('suspended') ? [] : ['adhoc-lane:datos'])]) {
      const r = quien(modo, firma);
      assert.strictEqual(r.quien, 'dueno', `${firma} × ${modo}: ${JSON.stringify(r)}`);
    }
  }
});

module.exports = { validarTabla };
