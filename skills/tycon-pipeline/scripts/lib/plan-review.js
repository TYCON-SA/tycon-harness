'use strict';
/**
 * plan-review.js — la revisión automática del plan. La lanza la coordinadora sobre el plan de otra sesión, o la propia
 * sesión sobre el suyo. Su veredicto «aprobado» aprueba un plan de rutina: por delegación, si la lanzó la coordinadora;
 * sin click, si la lanzó la propia sesión (`plan_review.routine_approval: review`, de fábrica). Con `person`, o con una
 * story delicada, la revisión que lanza la propia sesión es informativa: sólo informa, y el plan lo firma una persona.
 *
 * Va en dos tiempos, porque el pase lo corre la herramienta Workflow (o workflow-lite.js), no este proceso:
 *   preparar → lee el plan y la story UNA vez, guarda sus huellas y si la story es delicada, y devuelve los args del
 *              pase en modo plan (adversarial-verify.workflow.js), con las lentes, los verificadores y el corte de
 *              gravedad de la organización. El pedido queda en `plan-review/<sesión que lanza>/<destino>.pending.json`.
 *   anotar   → con el resultado del pase (o sin herramienta para correrlo): el veredicto, la constancia en
 *              `plan-review/<sesión que lanza>/<destino>.json` (temporal y renombre) y un renglón `plan-review` en gates.log
 *              con la huella de la constancia, la del plan, los hallazgos, la corrida y si es informativa. Si el plan
 *              cambió mientras corría el pase, el veredicto es `sin-veredicto` y se pide un reintento, una sola vez.
 *
 * La constancia vive en la carpeta de la sesión que lanzó, nunca en la del destino. Al aprobar, `antesDeAprobar` la lee de
 * la carpeta de la sesión que firma, la contrasta con su renglón de gates.log y vuelve a calcular la huella del plan, la de
 * la story y si es delicada. Todas las sesiones corren con el mismo usuario del sistema: esto cierra el camino fácil, no
 * una falsificación coordinada de los dos archivos (el límite de toda la delegación).
 *
 * La pregunta de si revisar queda en gates.log (`review-ask`) y su respuesta en el registro común (`review-answer`, con su
 * copia en gates.log para las versiones de antes; scripts/lib/signature-log.js `appendSuceso`): los minutos sin respuesta
 * se cuentan desde la pregunta, y «seguir sin revisión» sobre un plan hace que la delegación no lo firme.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { nativeRecord, spawnGit } = require('./path-resolver.js');

const CARPETA = 'plan-review';
const PLAN_FILE = 'step-02-bmad-plan.md';
const MODELO = 'opus';

/**
 * El modelo (y, con modo de trabajo, el esfuerzo) de la revisión del plan de la corrida de `marker`: `{ model }` como
 * siempre; con modo, el nivel y el esfuerzo del paso «Revisar el plan» (lib/step-runners.js), y `{ model, disponible }`,
 * con el modelo de siempre y el motivo, si la herramienta no los deja fijar. Con `runDir`, el lanzamiento queda en su
 * `models-launched.jsonl`. Nunca tira.
 * opts: casa (la de la cuenta, para leer el registro del modo) · runDir · env.
 */
function modeloDeLaRevision(marker, { casa, runDir, env = process.env } = {}) {
  try {
    if (!marker || !marker.workMode) return { model: MODELO };
    const pm = require('./pipeline-models.js');
    const modo = pm.modoDeLaCorrida(marker, { casa, env });
    if (!modo) return { model: MODELO };
    const SR = require('./step-runners.js');
    const warnings = [];
    const l = SR.resolveStep({ copia: modo.copia, step: 'plan-review', type: 'workflow', agent: 'adversarial-verify', tool: modo.tool,
      org: pm.orgModels({ env }).data, requests: pm.pedidosDeModelos(marker), effortRequest: modo.effortRequest, warnings });
    // los avisos (el techo, el máximo sin pedido) que la corrida no dijo todavía: no pasan por la salida de otro comando
    for (const w of pm.avisosSinDecir(marker, warnings)) process.stderr.write(`⚠️  revisión del plan: ${w.message}\n`);
    const err = runDir ? SR.writeLaunches(runDir, [SR.launchRow(l)]) : null;
    if (err) process.stderr.write(`⚠️  no pude anotar el lanzamiento de la revisión del plan (${err}): el pedido no lo va a mostrar\n`);
    return l.disponible === true ? { model: l.model, ...(l.effort ? { effort: l.effort } : {}) } : { model: MODELO, disponible: l.disponible };
  } catch (e) {
    process.stderr.write(`⚠️  el modo de la ejecución está en el marcador, pero no pude resolver el modelo de la revisión del plan (${String((e && e.message) || e).split('\n')[0]}): va como hoy (${MODELO})\n`);
    return { model: MODELO };
  }
}
const VEREDICTOS = Object.freeze(['aprobado', 'aprobado-con-notas', 'rechazado', 'sin-veredicto']);
const APROBADOS = Object.freeze(['aprobado', 'aprobado-con-notas']);
const LA_COORDINADORA = 'la revisión automática para otra sesión la lanza la coordinadora';
const ESPERA = 'la revisión no dio aprobado: el plan espera a una persona';
const CAMBIO = 'el plan cambió mientras corría la revisión';
const CAMBIO_HISTORIA = 'la historia cambió mientras corría la revisión';
// el plan o la historia cambiaron mientras corría: los dos cuentan para el reintento, que es uno solo por corrida
const esCambio = (motivo) => motivo === CAMBIO || motivo === CAMBIO_HISTORIA;
const KINDS = Object.freeze(['plan', 'code']);
const CHOICES = Object.freeze(['review', 'skip', 'wait']);

const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const SESION = /^[\w-]+$/;

// lo que de la historia no define lo que se construye: el registro de después (story-format.md, «Dev Agent Record» y
// sus partes, el «Change Log» y los «Follow-ups»), y del frontmatter el estado y los enlaces a las que la siguen
// «Ajustes después de la firma» guarda los ajustes de redacción que se pasan al cuerpo después de firmar el plan: los
// revisores y el cierre la leen, y el control del encabezado frena el `done` con uno sin pasar (lint-story-frontmatter.js)
const SECCIONES_DE_REGISTRO = new Set(['dev agent record', 'change log', 'follow-ups y cambios post-firma', 'agent model used',
  'debug log references', 'completion notes list', 'file list', 'ajustes después de la firma']);
const CLAVES_DE_REGISTRO = new Set(['status', 'followed_up_by']);

/**
 * La historia como la ata la revisión del plan: todo lo que define lo que se construye, sin el registro de después
 * (`SECCIONES_DE_REGISTRO`, de nivel 2 o 3, y `CLAVES_DE_REGISTRO` del frontmatter). Ante la duda, cuenta: con una forma
 * que el corte no lee con certeza (un título con sangría o subrayado, un comentario HTML, un bloque de código sin cerrar,
 * una sección de registro de nivel 1) se usa la historia entera. Sólo se igualan el BOM y los fines de renglón.
 */
function textoDeConstruccion(texto) {
  const entero = String(texto).replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const lineas = entero.split('\n');
  const salida = [];
  let i = 0;
  if (lineas[0] === '---') {
    const fin = lineas.indexOf('---', 1);
    if (fin > 0) {
      salida.push('---');
      for (let k = 1; k < fin; k++) {
        const clave = /^([\w-]+)\s*:/.exec(lineas[k]);
        if (clave && CLAVES_DE_REGISTRO.has(clave[1].toLowerCase())) {
          // el valor de la clave, también el que sigue en renglones con sangría o como lista
          while (k + 1 < fin && /^(\s|-\s)/.test(lineas[k + 1])) k++;
          continue;
        }
        salida.push(lineas[k]);
      }
      salida.push('---');
      i = fin + 1;
    }
  }
  // un bloque de código abre con 3 o más ` o ~ (hasta 3 espacios de sangría) y cierra con el mismo signo, al menos igual de
  // largo y sin nada después; el de ` no lleva ` en su etiqueta
  let cerco = null;
  let salteando = 0;
  let anterior = '';
  for (; i < lineas.length; i++) {
    const l = lineas[i];
    if (cerco) {
      const cierre = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(l);
      if (cierre && cierre[1][0] === cerco[0] && cierre[1].length >= cerco.length) cerco = null;
      if (!salteando) salida.push(l);
      anterior = l;
      continue;
    }
    const apertura = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(l);
    if (apertura && !(apertura[1][0] === '`' && apertura[2].includes('`'))) {
      cerco = apertura[1];
      if (!salteando) salida.push(l);
      anterior = l;
      continue;
    }
    // lo que el corte no lee con certeza: la historia entera
    if (/^ {1,3}#{1,6}(\s|$)/.test(l) || /<!--/.test(l) || (/^ {0,3}(=+|-+)\s*$/.test(l) && anterior.trim() !== '')) return entero;
    const titulo = /^(#{1,6})(?:\s+(.*?))?\s*#*\s*$/.exec(l);
    if (titulo) {
      const nivel = titulo[1].length;
      const nombre = (titulo[2] || '').replace(/[*_`]/g, '').trim().toLowerCase();
      if (salteando && nivel <= salteando) salteando = 0;
      if (SECCIONES_DE_REGISTRO.has(nombre)) {
        if (nivel === 1) return entero;
        if (!salteando) salteando = nivel;
      }
    }
    if (!salteando) salida.push(l);
    anterior = l;
  }
  if (cerco) return entero;
  return salida.join('\n');
}

const huellaDeConstruccion = (texto) => sha(textoDeConstruccion(texto));

/**
 * ¿La historia de ahora es la que se revisó? Con la huella de construcción, lo que define la construcción; una
 * revisión anotada sin ella (de antes) se compara con el archivo entero. Sin texto, no.
 */
function mismaHistoria(texto, huellas) {
  if (texto === null || texto === undefined || !huellas) return false;
  if (huellas.construccion) return huellaDeConstruccion(texto) === huellas.construccion;
  return sha(texto) === huellas.story;
}
const no = (motivo) => ({ codigo: 2, motivo });
// el resultado es el de esta revisión: trae el número del pedido
const esDeLaRevision = (resultado, pedido) => !!(resultado && pedido && pedido.numero && resultado.pedido === pedido.numero);
const pipeline = () => require('../pipeline.js');
// «delicada» como hoy; con modo de trabajo, el motivo dice qué regla pide el plan aprobado por una persona (rule-check.js)
const delicadaDe = (marker, args) => require('./rule-check.js').delicada(marker, args);
const policy = () => require('./review-policy.js');
const RAIZ = path.join(__dirname, '..', '..', '..', '..');

/**
 * La configuración de la organización para las revisiones: `{ values, problems, raw }`. `values` sale de
 * `review-policy.normalize` (con los valores de fábrica clave por clave). Sin arnés o sin archivo, la de fábrica.
 */
function configDeLaOrganizacion({ leer, arnes } = {}) {
  let raw = null;
  const problems = [];
  try {
    if (leer) raw = leer();
    else {
      // `arnes`: el árbol que nombra quien llama (el aviso de la coordinadora recibe el suyo); sin él, el de la máquina
      const TCG = arnes || require('./harness-path.js').rutaArnes();
      const file = path.join(TCG, 'team-repos.json');
      if (fs.existsSync(file)) {
        const r = require(path.join(RAIZ, 'scripts', 'lib', 'team-repos.js')).parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
        raw = r && r.data ? r.data : null;
        // un archivo que no se lee no es uno vacío: se dice, y quien aprueba lo mira
        if (!raw) problems.push({ path: 'team-repos.json', message: `no se pudo leer (${((r && r.problems) || []).map((p) => p.message).join('; ') || 'sin datos'}): uso la de fábrica` });
        // el lector ya sacó cada clave mala de `data`: sus problemas se dicen acá, porque normalize ya no las ve
        const sp = (r && r.sectionProblems) || {};
        for (const sec of ['plan_review', 'review', 'review_runner', 'deep_review']) {
          for (const p of sp[sec] || []) problems.push({ path: p.path, message: `${p.message}; uso el valor de fábrica` });
        }
      } else {
        // la variable del arnés apunta a otro lado y ahí no está la configuración que sí tiene el lugar del arnés:
        // no se toma por vacía (una sesión podría esconderla así delante de su propio comando)
        // con el árbol nombrado por quien llama, su falta de configuración es la de fábrica: no se mira la de la máquina
        const canonica = path.join(require('./harness-path.js').enlace(), 'team-repos.json');
        if (!arnes && (process.env.TYCON_GUIDES_DIR || process.env.TCG) && fs.existsSync(canonica)) {
          problems.push({ path: 'team-repos.json', message: `no está en ${TCG} (la variable del arnés) y sí en ${canonica}: no la tomo por vacía` });
        }
      }
    }
  } catch (e) {
    // sin arnés instalado no hay configuración de la organización que leer: la de fábrica es la que vale. Si la variable
    // del arnés apunta a algo que no lo es y el lugar del arnés tiene la configuración, no es «sin arnés»
    const escondida = (process.env.TYCON_GUIDES_DIR || process.env.TCG) && fs.existsSync(path.join(require('./harness-path.js').enlace(), 'team-repos.json'));
    problems.push({ path: 'team-repos.json', sinArnes: !!(e && e.name === 'RutaArnesError') && !escondida,
      message: `no pude leer la configuración de la organización (${String((e && e.message) || e).split('\n')[0]}): uso la de fábrica` });
  }
  if (policy().nombreViejo(raw)) {
    problems.push({ path: 'team-repos.json', message: 'plan_review.coordinator_approves es el nombre viejo: usá plan_review.routine_approval (review · person)' });
  }
  // la variable de la máquina sólo aprieta: `person` pide el click aunque la organización diga `review`; `review` no saca
  // el click que la organización pide (la sesión podría ponerla delante de su propio comando). Un valor que no es de la
  // lista no cuenta
  const deLaMaquina = process.env.TYCON_PLAN_ROUTINE_APPROVAL;
  const conVariable = deLaMaquina === 'person'
    ? { ...(raw || {}), plan_review: { ...((raw && raw.plan_review) || {}), routine_approval: deLaMaquina } } : raw;
  if (deLaMaquina === 'review') {
    if (policy().normalize(raw || {}).values.plan_review.routine_approval !== 'review') {
      problems.push({ path: 'TYCON_PLAN_ROUTINE_APPROVAL', message: 'en review no cuenta: la variable sólo puede pedir el click, no sacar el que pide la organización' });
    }
  } else if (deLaMaquina !== undefined && deLaMaquina !== '' && conVariable === raw) {
    problems.push({ path: 'TYCON_PLAN_ROUTINE_APPROVAL', message: `tiene que ser review o person (es ${JSON.stringify(deLaMaquina)}): uso el de la organización` });
  }
  const n = policy().normalize(conVariable || {});
  return { values: n.values, problems: [...problems, ...n.problems], raw };
}

/** La configuración que se usa: la inyectada pasa por `normalize` (una sin la llave vale como de fábrica). */
const configUsada = (config) => (config ? policy().normalize(config).values : configDeLaOrganizacion().values);

/** ¿La organización, sin contar la variable de la máquina, pide que el plan lo apruebe una persona? */
const orgPidePersona = (raw) => policy().normalize(raw || {}).values.plan_review.routine_approval !== 'review';

/**
 * La configuración con que se decide quién aprueba el plan: `{ values, problems, raw }`. La dicen dos arneses, el que
 * corre y el instalado en su lugar; las variables que nombran un arnés no cuentan. Si cualquiera de los dos pide una
 * persona, vale ése: una copia de trabajo no trae la configuración de la organización, y el instalado sí. Los problemas
 * son los de los dos. Si no hay ninguno instalado y en su lugar hay algo que no es un arnés, también es uno: sin saber
 * qué pide, una persona. Con el lugar roto y un arnés en el nombre viejo, vale el del nombre viejo.
 */
function configDelAprobador() {
  const HP = require('./harness-path.js');
  const problems = [];
  let instalado = HP.soloEnlace().dir;
  if (!instalado) {
    const hayAlgo = (p) => { try { fs.lstatSync(p); return true; } catch (e) { return !['ENOENT', 'ENOTDIR'].includes(e.code); } };
    instalado = [HP.enlace(), HP.legacyLink()].find(hayAlgo) || null;
    if (instalado) problems.push({ path: 'team-repos.json', message: `en ${instalado} no hay un arnés que se pueda leer: no sé qué pide la organización` });
  }
  const leidas = [RAIZ, instalado].filter(Boolean).map((arnes) => configDeLaOrganizacion({ arnes }));
  const { values, raw } = leidas.find((c) => orgPidePersona(c.raw)) || leidas[0];
  return { values, problems: [...problems, ...leidas.flatMap((c) => c.problems)], raw };
}
const delAprobador = (config) => (config ? policy().normalize(config) : configDelAprobador());

/**
 * ¿El problema es de quién aprueba? Todo lo de la sección `plan_review` (un valor malo, también del nombre viejo; una
 * llave mal escrita; la sección que no es un objeto), la variable, o el archivo de la organización que no se lee. El
 * nombre viejo bien escrito es sólo un aviso, y sin arnés instalado vale la del que corre.
 */
function esProblemaDelAprobador(x) {
  const ruta = String((x && x.path) || '');
  if (/^plan_review(\.|$)/.test(ruta) || ruta === 'TYCON_PLAN_ROUTINE_APPROVAL') return true;
  return ruta === 'team-repos.json' && !x.sinArnes && !/nombre viejo/.test(String(x.message));
}

/**
 * El problema de la configuración de quién aprueba un plan de rutina, o null. Con uno, el valor cae al de fábrica, que
 * aprueba solo: por eso el plan espera a una persona.
 */
function problemaDelAprobador(config) {
  const p = delAprobador(config).problems.find(esProblemaDelAprobador);
  return p ? `${p.path} ${p.message}` : null;
}

/** El motivo de pedir el click en rutina, con el nombre de la llave que lo pidió. */
const PIDE_EL_CLICK = (cfg) => `la organización o la máquina piden el click en rutina (plan_review.routine_approval: person${cfg.plan_review.coordinator_approves === false ? ', o su nombre viejo plan_review.coordinator_approves: false' : ''})`;

/** ¿El pase corrió con el corredor de prueba de workflow-lite.js (`TYCON_WFLITE_AGENT_CMD`)? */
const deUnCorredorDePrueba = (r) => !!(r && r.corredor && r.corredor.de_prueba);
const DE_PRUEBA = 'el pase corrió con el corredor de prueba (TYCON_WFLITE_AGENT_CMD): no es una revisión';

/**
 * El veredicto de un resultado del pase en modo plan, con el corte de gravedad: «rechazado» sólo con un confirmado en
 * el corte o por encima; los demás confirmados dan «aprobado-con-notas». Medido y sin nada pendiente; un resultado que
 * no es del modo plan, o que contradice su propio `veredicto`, queda sin veredicto. El que corrió con el corredor de
 * prueba (`corredor.de_prueba`) también: ese corredor contesta lo que le escriban, no revisa nada.
 */
function veredictoDe(r, corte = 'all') {
  if (!r || typeof r !== 'object' || r.medido !== true || r.modo !== 'plan') return 'sin-veredicto';
  if (deUnCorredorDePrueba(r)) return 'sin-veredicto';
  const propio = calcular(r, corte);
  if (r.veredicto !== undefined && r.veredicto !== propio) return 'sin-veredicto';
  return propio;
}
function calcular(r, corte) {
  if ((r.hallazgos_sin_veredicto || 0) > 0 || (r.a_verificar_aparte || 0) > 0 || (Array.isArray(r.lentes_sin_medir) && r.lentes_sin_medir.length)) return 'sin-veredicto';
  if (!Array.isArray(r.confirmed)) return 'sin-veredicto';
  const { blocks } = policy();
  if (r.confirmed.some((c) => blocks(c && (c.adjusted_severity || c.severity), corte))) return 'rechazado';
  return r.confirmed.length ? 'aprobado-con-notas' : 'aprobado';
}

function carpetaDe(estado, lanza) { return path.join(estado, CARPETA, lanza); }
function rutaConstancia(estado, lanza, destino) { return path.join(carpetaDe(estado, lanza), `${destino}.json`); }
function rutaPedido(estado, lanza, destino) { return path.join(carpetaDe(estado, lanza), `${destino}.pending.json`); }
// el pedido de la revisión de un cambio sin historia, aparte: una versión anterior no lo lee como el de una corrida
function rutaPedidoSinHistoria(estado, lanza, destino) { return path.join(carpetaDe(estado, lanza), `${destino}.storyless.pending.json`); }
const sinHistoria = () => require('./storyless-plan.js');

function escribirDeUnaVez(archivo, texto) {
  fs.mkdirSync(path.dirname(archivo), { recursive: true });
  const tmp = `${archivo}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, texto, { mode: 0o600 });
  fs.renameSync(tmp, archivo);
}

const esObjeto = (x) => !!x && typeof x === 'object' && !Array.isArray(x);

/** El marcador abierto de una sesión: null si no existe; lanza si existe y no se puede leer o no es un objeto. */
function marcadorDe(estado, sid) {
  let texto;
  try { texto = fs.readFileSync(path.join(estado, 'active', `${sid}.json`), 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw new Error(`no pude leer el marcador de la sesión ${sid} (${e.code || e.message})`);
  }
  let m;
  try { m = nativeRecord(JSON.parse(texto)); } catch (e) { throw new Error(`no pude leer el marcador de la sesión ${sid} (${e.message})`); }
  if (!esObjeto(m)) throw new Error(`no pude leer el marcador de la sesión ${sid} (no es un marcador)`);
  return m;
}

function storyDe(marker) {
  const raw = marker && marker.storyPath;
  if (!raw) return null;
  return path.isAbsolute(raw) ? raw : path.join(marker.repoPath || process.cwd(), raw);
}

/**
 * El plan escrito de la corrida: `{ file, texto, error }`; `texto` es null si no está escrito, y `error` dice por qué no se
 * pudo saber (el archivo o la carpeta de las corridas que no se lee), que no es lo mismo que no estar.
 */
function planDe(marker) {
  const repo = (marker && marker.repoPath) || process.cwd();
  const found = require('./run-dir.js').resolveRunDirInfo(repo, String(marker.storyId), false, storyDe(marker) || undefined, { marker });
  const runDir = found.dir;
  if (!runDir) return { file: null, texto: null, error: found.error ? found.motivo : null };
  const file = path.join(runDir, PLAN_FILE);
  let texto = null;
  let error = null;
  try { texto = fs.readFileSync(file, 'utf8'); } catch (e) { texto = null; if (e.code !== 'ENOENT') error = e.code || e.message; }
  return { file, texto, runDir, error };
}

/** Los renglones que salieron (`- …`) y entraron (`+ …`) del plan desde la copia aprobada, hasta seis; null sin esa copia. */
function changedPlanLines({ runDir, texto, planSha }) {
  let before;
  try { before = fs.readFileSync(path.join(runDir, require('./approvals.js').PLAN_APROBADO), 'utf8'); } catch (_) { return null; }
  // la copia es la de otra aprobación: mostrar sus diferencias sería decir un cambio que no es
  if (sha(before) !== planSha) return null;
  const linesOf = (t) => t.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const missingIn = (from, other) => {
    const left = new Map();
    for (const l of other) left.set(l, (left.get(l) || 0) + 1);
    return from.filter((l) => { const n = left.get(l) || 0; if (n) left.set(l, n - 1); return !n; });
  };
  const a = linesOf(before);
  const b = linesOf(texto);
  const all = [...missingIn(a, b).map((l) => `- ${l}`), ...missingIn(b, a).map((l) => `+ ${l}`)];
  if (!all.length) return ['(cambió el orden de los renglones o los espacios)'];
  return [...all.slice(0, 6).map((l) => (l.length > 160 ? `${l.slice(0, 159)}…` : l)), ...(all.length > 6 ? [`(y ${all.length - 6} renglones más)`] : [])];
}

/** La maqueta que hoy le toca a la historia (una historia renombrada se la lleva con ella), o null si no está ahí. */
function currentMockupFile(marker) {
  try {
    const { qaDir, qk } = require('./qa-dir.js').qaPlace(storyDe(marker));
    const file = path.join(qaDir, `${qk}-mockup.html`);
    return fs.existsSync(file) ? file : null;
  } catch (_) { return null; }
}

/**
 * ¿Falta la carpeta que anotó la ejecución? Sin ella se leería el plan de otra ejecución de la misma historia. Una de otro
 * repo no cuenta: `planDe` no la usa (run-dir.js `carpetaDelMarcador`), y el plan va en el repo de la ejecución.
 */
function runDirIsGone(marker) {
  const { rutasDeLaCorrida, bajoElRepo } = require('./run-dir.js');
  const { runDir, repoPath } = rutasDeLaCorrida(marker);
  return Boolean(runDir) && path.isAbsolute(runDir) && !fs.existsSync(runDir) && bajoElRepo(runDir, repoPath || process.cwd());
}

/**
 * ¿Falta el plan escrito de la ejecución? Null si está, o si su modo no lo arma; si no, `{ file, text, unreadable }`: dónde
 * va (null si la ejecución no tiene carpeta), qué pasa con él, en palabras, y si es que no se pudo leer (puede que esté). Sin
 * plan escrito la aprobación no deja programar, así que lo miran el cierre de «Armar el plan» y el cuadro de la firma, antes
 * de que la persona dé su click. `read`: lo que ya leyó quien llama, con la forma de `planDe`.
 */
function missingPlan(marker, read = null) {
  const steps = marker.workMode && Array.isArray(marker.workMode.pasos) ? marker.workMode.pasos : null;
  if (steps && !steps.includes('plan')) return null;
  let plan = read;
  if (!plan) {
    try { plan = planDe(marker); } catch (e) { plan = { file: null, texto: null, error: String((e && e.message) || e).split('\n')[0] }; }
  }
  if (plan.error) return { file: plan.file, text: `no pude leer el plan (${plan.error})`, unreadable: true };
  // sin su carpeta, el plan que se encuentra es el de otra ejecución
  if (runDirIsGone(marker)) return { file: path.join(require('./run-dir.js').rutasDeLaCorrida(marker).runDir, PLAN_FILE), text: 'el plan no está escrito' };
  if (plan.texto == null) return { file: plan.file, text: 'el plan no está escrito' };
  return plan.texto.trim() ? null : { file: plan.file, text: 'el archivo del plan está vacío' };
}

/**
 * ¿El plan y la maqueta de ahora son los que se aprobaron? Null si lo son, o si todavía no hay nada que comparar; si no,
 * `{ plan, mockup, detail, lines, mockupFile, noPrint, otherRun }`: `plan` es `changed`, `unreadable`, `not-written` (se aprobó sin un
 * plan escrito), `not-recorded` (el paso figura hecho y no hay ninguna aprobación anotada, o la que hay es de otra ejecución) o null, `mockup` es `changed`,
 * `unreadable` o null, y `noPrint` dice que un `plan` en null no es «igual»: la aprobación no tiene con qué compararse. Es la
 * única comparación: la usan el cierre de «Armar el plan», `next`, el freno de código, `set-batch`, `adopt-session` y
 * `restore`.
 *
 * Se compara el texto entero: dejar afuera una parte abriría un lugar para sumar trabajo que nadie aprobó. Una aprobación
 * sin huella ni `planNotWritten` es de una versión que no la guardaba: no hay con qué compararla y no da cambio (ver
 * `approvalWithoutPrint`). La maqueta no se mira si la historia ya no cambia una pantalla: no hay nada que aprobar. No mira un
 * «Aprobar el plan» pendiente ni un modo que no lo tenga; con `always`, la aprobación que haya.
 */
function approvedPlanChange(marker, { always = false } = {}) {
  const ap = (marker && marker.planApproval) || {};
  // la aprobación de otra ejecución (`run`, cuándo empezó) no es de ésta: `set` a otra historia se lleva la que había
  const otherRun = Boolean(ap.run && marker.startedAt && ap.run !== marker.startedAt);
  const recorded = !otherRun && Boolean(ap.planSha || ap.planNotWritten || ap.mode);
  if (!marker || (always && !recorded && !otherRun)) return null;
  if (!always) {
    const pasos = marker.workMode && Array.isArray(marker.workMode.pasos) ? marker.workMode.pasos : null;
    // pendiente, y no «sin hacer»: un marcador que perdió el paso de sus dos listas no apaga la comparación
    if ((pasos && !pasos.includes('approve-plan')) || require('./run-facts.js').isPending(marker, 'approve-plan')) return null;
    // sin aprobación anotada: toda ejecución que trae «Corrió con» (`ranWith`) nació con un arnés que la anota al aprobar. Una
    // de antes no lo trae, y ahí no tenerla no dice nada
    if (!recorded && !otherRun && (!marker.ranWith || !require('./run-facts.js').isDone(marker, 'approve-plan'))) return null;
  }
  const out = { plan: null, mockup: null, detail: null, lines: null, mockupFile: null, noPrint: !ap.planSha && !ap.planNotWritten, otherRun };
  if (!recorded) out.plan = 'not-recorded';
  else if (ap.planNotWritten) out.plan = 'not-written';
  else if (ap.planSha) {
    let now;
    try { now = runDirIsGone(marker) ? { texto: null, error: 'no está la carpeta de la ejecución' } : planDe(marker); } catch (e) { now = { texto: null, error: String((e && e.message) || e).split('\n')[0] }; }
    if (!now.texto || !now.texto.trim()) Object.assign(out, { plan: 'unreadable', detail: now.error || 'no hay plan escrito' });
    else if (sha(now.texto) !== ap.planSha) Object.assign(out, { plan: 'changed', lines: changedPlanLines({ ...now, planSha: ap.planSha }) });
  }
  const mockup = marker.mockupApproval;
  if (mockup && mockup.sha256) {
    out.mockupFile = currentMockupFile(marker) || mockup.file || null;
    // la misma cuenta que mockup.js `mockupHash`, sin cargar ese guion: esto corre en cada edición de código
    try {
      if (sha(fs.readFileSync(out.mockupFile, 'utf8').replace(/\r\n/g, '\n')) !== mockup.sha256) out.mockup = 'changed';
    } catch (_) { out.mockup = 'unreadable'; }
    if (out.mockup && !always && pantallaDe(marker).screen === false) out.mockup = null;
  }
  return out.plan || out.mockup ? out : null;
}

/** ¿El plan se aprobó con una versión que no guardaba la huella? Sigue valiendo, y `next` lo dice. */
const approvalWithoutPrint = (marker) => Boolean(marker && marker.planApproval && marker.planApproval.mode && !marker.planApproval.planSha && !marker.planApproval.planNotWritten
  && require('./run-facts.js').isDone(marker, 'approve-plan'));

/** Lo que cambió desde la aprobación, en renglones para una persona. */
function approvedPlanNotice(change) {
  const out = [];
  if (change.plan === 'changed') {
    out.push('El plan cambió desde que se aprobó, y por eso la aprobación de antes ya no vale.');
    if (change.lines) out.push('Lo que cambió:', ...change.lines.map((l) => `  ${l}`));
    else out.push('No tengo la copia del plan aprobado para mostrar qué renglones cambiaron.');
    out.push('Las notas de avance van en la historia, no en el plan.');
  } else if (change.plan === 'not-written') out.push('El plan se aprobó sin estar escrito, y no hay con qué comprobar qué se aprobó. Escribilo y que se apruebe.');
  else if (change.plan === 'not-recorded' && change.otherRun) out.push('La aprobación del plan que hay anotada es de otra ejecución, y no vale para ésta. «Aprobar el plan» se aprueba ahora.');
  else if (change.plan === 'not-recorded') out.push('«Aprobar el plan» figura hecho, pero no hay ninguna aprobación anotada: no se sabe quién aprobó ni qué. Se aprueba ahora.');
  else if (change.plan === 'unreadable') out.push(`No pude leer el plan aprobado (${change.detail}), y sin él no sé si es el mismo.`);
  else if (change.plan === 'no-print') out.push('El plan se aprobó con una versión del arnés que no guardaba con qué compararlo, y la ejecución cambió de sesión: se aprueba de nuevo.');
  const where = change.mockupFile ? ` (${change.mockupFile})` : '';
  if (change.mockup === 'changed') out.push(`La maqueta cambió desde que se aprobó${where}, y por eso su aprobación de antes ya no vale.`);
  else if (change.mockup === 'unreadable') out.push(`No pude leer la maqueta aprobada${where}, y sin ella no sé si es la misma.`);
  if (change.mockup === 'changed' && !change.plan) {
    out.push(`${change.noPrint ? 'No puedo decir si el plan cambió, porque se aprobó con una versión del arnés que no guardaba con qué compararlo. Su aprobación sigue valiendo' : 'El plan es el mismo'}: alcanza con aprobar la maqueta, con \`marker.js approve-mockup --approved "<quién la aprobó y por qué vía>"\`.`);
  }
  return out;
}

/**
 * ¿El cambio borra la aprobación del plan? Sólo si el plan es otro, o si no hay una aprobación que valga. Lo que no se pudo leer puede volver igual (otra rama, el
 * archivo a medio escribir), y con sólo la maqueta cambiada la del plan sigue siendo buena: ahí `next` y el freno de código
 * lo dicen y esperan, sin borrar lo que aprobó una persona.
 */
const voidsPlanApproval = (change) => Boolean(change && ['changed', 'not-written', 'not-recorded'].includes(change.plan));

/**
 * Deja «Aprobar el plan» pendiente otra vez, en los dos esquemas de pasos, y borra la aprobación del plan. La de la maqueta
 * se borra sólo si la maqueta cambió: sin cambios, lo que aprobó una persona sigue protegido de una firma sin persona. Lo que
 * cambió queda en `planReopened`, con la corrida, para que `next` lo diga hasta que se apruebe. Muta el marcador.
 */
function reopenPlanApproval(marker, change) {
  require('./batch-scope.js').volverAlPlan(marker);
  // en el esquema viejo de pasos `volverAlPlan` no toca nada: el paso del plan es el 3
  if (require('./run-facts.js').schemeOf(marker) === 1) {
    marker.stepsCompleted = (marker.stepsCompleted || []).filter((s) => String(s) !== '3');
    if (!(marker.stepsPending || []).map(String).includes('3')) marker.stepsPending = ['3', ...(marker.stepsPending || [])];
  }
  delete marker.planApproval;
  if (!change) return;
  if (change.mockup === 'changed') delete marker.mockupApproval;
  marker.planReopened = { at: new Date().toISOString(), run: marker.startedAt || null, notice: approvedPlanNotice(change) };
}

/**
 * La parte de la corrida (la tanda que anotó `set-batch`), como la ve la revisión del plan: `{ nombre, valida, files,
 * huella }`, o null sin parte. Se vuelve a calcular con la historia de ahora: la del marcador no se usa para medir.
 */
function parteDe(marker, storyTexto) {
  if (!marker || !marker.batch) return null;
  const scope = require('./batch-scope.js');
  const p = scope.validarParte(storyTexto || '', marker.batch);
  const files = p.files || [];
  return { nombre: String(marker.batch), valida: !!(p.valid && !p.done), files, huella: scope.huellaDeLaLista(files) };
}
/** El argumento de la parte para medir la delicada: sólo si vale. */
const batchDe = (parte) => (parte && parte.valida ? parte.nombre : undefined);
const mismaParte = (a, b) => JSON.stringify(a || null) === JSON.stringify(b || null);

const corridaDe = (m) => ({ storyId: String(m.storyId), startedAt: m.startedAt || null });
const mismaCorrida = (a, b) => !!(a && b && a.storyId === b.storyId && a.startedAt === b.startedAt);

/**
 * La sesión designada de la máquina (sin confirmar: la confirmación la mira la delegación), o null si no hay. Si el
 * registro no se puede leer, lanza con la causa: «no se pudo saber» no es «no hay designada».
 */
function designadaDeVerdad(estado) {
  const d = require('./critical-waivers.js').designacionVigente({ dir: estado });
  if (d && d.error) throw new Error(d.error);
  return d ? d.sesion : null;
}

// El pedido a la coordinadora de revisar un plan: lo anota el arnés la primera vez que le toca a ella, y desde ahí se
// cuentan los minutos que tiene para tomarlo (lanzar la revisión).
const PEDIDO = 'plan-review-request';

/** El id de la última revisión terminada que lanzó `a` sobre `destino` en esta corrida, o null. */
function ultimaTerminada({ estado, a, destino, corrida }) {
  const r = leerConstancia({ estado, lanza: a, destino });
  return r.ok && mismaCorrida(r.constancia.corrida, corrida) ? r.constancia.id : null;
}

/** ¿`a` tiene preparada, y todavía sin resultado, una revisión de ESTE plan de `destino` en esta corrida? */
function revisionEnCurso({ estado, a, destino, huellaPlan, corrida }) {
  let p = null;
  try { p = JSON.parse(fs.readFileSync(rutaPedido(estado, a, destino), 'utf8')); } catch (_) { return false; }
  return !!p && !!p.huellas && p.huellas.plan === huellaPlan && mismaCorrida(p.corrida, corrida);
}

/** Los pedidos de revisión que el arnés le anotó a la coordinadora `a`: el último por destino. */
function pedidosA({ estado, a }) {
  const ultimos = new Map();
  for (const j of renglones(estado)) if (j.name === PEDIDO && j.a === a) ultimos.set(j.destino, j);
  return [...ultimos.values()];
}

/**
 * En qué está un pedido a la coordinadora: `{ estado: 'tomado' }` (tiene la revisión de este plan en curso), `'resuelto'`
 * (terminó una revisión suya después del pedido: lo que sigue lo dice la constancia), `'esperando'` (con `quedan`
 * minutos) o `'vencido'` (con `vencio`, la hora en que se cumplió el plazo).
 */
function estadoDelPedido({ estado, pedido, minutos, ahora = Date.now() }) {
  const base = { estado, a: pedido.a, destino: pedido.destino, huellaPlan: pedido.huellaPlan, corrida: pedido.corrida };
  if (revisionEnCurso(base)) return { estado: 'tomado' };
  if (ultimaTerminada(base) !== (pedido.tras || null)) return { estado: 'resuelto' };
  const desde = Date.parse(pedido.ts);
  if (!Number.isFinite(desde)) return { estado: 'esperando', quedan: minutos };
  if (ahora - desde < minutos * 60000) return { estado: 'esperando', quedan: Math.max(1, Math.ceil(minutos - (ahora - desde) / 60000)) };
  return { estado: 'vencido', vencio: desde + minutos * 60000 };
}

/**
 * La coordinadora que atiende la revisión del plan de `sesion`: `{ coordinadora, motivo, pedido, tras }`, con
 * `coordinadora` null si la sesión sigue sola. Lo decide el arnés, nunca la sesión:
 *   · sin designada, o la designada es la propia sesión → sola;
 *   · la designada no vive (Claude Code borra su archivo de sesión al cerrarla, o su proceso ya no está) → sola;
 *   · no se sabe si vive (la carpeta de sesiones no se lee) → la espera, y la rescata el tope de minutos;
 *   · tiene en curso la revisión de este plan → la espera, aunque la haya lanzado antes del pedido;
 *   · el pedido de este plan (después de su última revisión terminada) lleva `minutos` sin que ella lo tome → sola.
 * `pedido`: si ya está anotado; `tras`: la última revisión terminada de ella, a la que se ata un pedido nuevo (así un
 * relanzamiento del mismo plan tiene su propio plazo). Lo anota `anotarPedido` cuando a ella le toca lanzar, no antes.
 */
function coordinadoraQueAtiende({ estado, home, sesion, huellaPlan, corrida, minutos, ahora = Date.now(), avisos = [] }) {
  let d = null;
  try { d = designadaDeVerdad(estado); } catch (e) { avisos.push(`no pude leer la designación de la coordinadora (${e.message}): cuenta como que no hay`); }
  if (!d || d === sesion) return { coordinadora: null, motivo: null };
  let vive = null;
  try {
    const sl = require(path.join(RAIZ, 'scripts', 'lib', 'signature-list.js'));
    vive = sl.vive(sl.sesiones(home), d);
  } catch (e) { vive = null; }
  if (vive === false) return { coordinadora: null, motivo: `la coordinadora designada (${d}) no está viva: la revisión la lanza esta sesión` };
  if (vive === null) avisos.push(`no pude saber si la coordinadora (${d}) está viva: la espera, hasta ${minutos} min (plan_review.coordinator_wait_minutes)`);
  const base = { estado, a: d, destino: sesion, huellaPlan, corrida };
  if (revisionEnCurso(base)) return { coordinadora: d, motivo: null, pedido: true };
  const tras = ultimaTerminada(base);
  const pedido = renglones(estado).filter((j) => j.name === PEDIDO && j.destino === sesion && j.a === d && j.huellaPlan === huellaPlan
    && mismaCorrida(j.corrida, corrida) && (j.tras || null) === tras).pop();
  if (!pedido) return { coordinadora: d, motivo: null, pedido: false, tras };
  const e = estadoDelPedido({ estado, pedido, minutos, ahora });
  if (e.estado !== 'vencido') return { coordinadora: d, motivo: null, pedido: true, tras };
  return { coordinadora: null, motivo: `la coordinadora (${d}) no tomó el pedido en ${minutos} min (plan_review.coordinator_wait_minutes): la revisión la lanza esta sesión`, pedido: true, tras };
}
/** Anota el pedido a la coordinadora `a` de revisar el plan de `destino`: desde acá corren sus minutos. */
function anotarPedido({ estado, a, destino, huellaPlan, corrida, tras = null, ahora = Date.now() }) {
  anotarRenglon(estado, { name: PEDIDO, status: 'ok', a, destino, huellaPlan, corrida, tras }, ahora);
}

/**
 * Los renglones de gates.log, ya leídos (los rotos no cuentan), con las respuestas y las firmas del registro común en su
 * lugar entre ellos. Sin los archivos, ninguno. Si uno existe y no se puede leer, el motivo va a `problemas` cuando quien
 * llama lo pide, y queda lo de gates.log que no es ni respuesta ni firma: un registro ilegible no es uno vacío.
 */
function renglones(estado, problemas) {
  const log = firmasDelComun();
  try { return log.bitacoraConSucesos(estado, { tipos: ['answer', 'signature'] }).renglones.map(nativeRecord); } catch (e) {
    if (Array.isArray(problemas)) problemas.push(`no pude leer ${e.archivo === 'gates.log' ? 'gates.log' : 'el registro común de firmas'}: ${e.code || e.message}`);
  }
  const suceso = (o) => log.SUCESOS.answer.es(o) || log.SUCESOS.signature.es(o);
  try { return log.leerConPosicion(path.join(estado, 'gates.log')).map((x) => x.renglon).filter((o) => !suceso(o)).map(nativeRecord); } catch (_) { return []; }
}
const firmasDelComun = () => require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'signature-log.js'));

const anotarRenglon = (estado, r, ahora = Date.now()) => {
  fs.mkdirSync(estado, { recursive: true });
  fs.appendFileSync(path.join(estado, 'gates.log'), `${JSON.stringify({ ts: new Date(ahora).toISOString(), ...r })}\n`);
};

/**
 * Prepara la revisión del plan de `destino`, pedida por `lanza`: `{ codigo: 0, args, pedido, informativa }` o
 * `{ codigo: 2, motivo }` sin escribir nada. Sin `destino` (o con el propio), la propia sesión prepara la revisión de su
 * plan: informativa sólo si no puede firmar (una story delicada, o `routine_approval: person`). Para otra sesión, sólo la
 * designada. Lanzar no pide la delegación: se mira al firmar. `designada()` y `config` se inyectan en las pruebas.
 */
function preparar({ lanza, destino, estado, designada, config, juez = null, home = require('os').homedir(), cwd = process.cwd() } = {}) {
  if (!lanza || !SESION.test(lanza)) return no('falta la sesión que lanza la revisión');
  // de la propia sesión: decide el destino y que no se pide ser la designada; si es informativa se decide después
  const propia = !destino || destino === lanza;
  const dest = propia ? lanza : destino;
  if (!SESION.test(dest)) return no('la sesión destino no se puede leer');
  if (!propia) {
    let d;
    try { d = designada ? designada() : designadaDeVerdad(estado); } catch (e) { return no(`${LA_COORDINADORA}: no pude leer la designación (${e.message})`); }
    if (d !== lanza) return no(`${LA_COORDINADORA}: esta sesión no es la designada (sin --for-session, la propia sesión prepara la revisión de su plan)`);
  }
  let marker;
  try { marker = marcadorDe(estado, dest); } catch (e) { return no(e.message); }
  if (!marker) {
    // sin corrida, el camino corto de la propia sesión con un modo que trae «Revisar el plan»: la misma revisión, que sólo informa
    const sh = propia ? sinHistoria().planParaRevisar({ estado, sesion: dest, cwd }) : null;
    if (sh && sh.error) return no(`${sh.error}: no preparo la revisión del plan del cambio sin historia`);
    if (!sh) return no(`la sesión ${dest} no tiene una ejecución abierta`);
    return prepararSinHistoria({ lanza, dest, estado, config, sh });
  }
  // sin «Revisar el plan» en el modo, sólo la que suma una regla (approverOf `sumaRevision`)
  const sinRevision = sinRevisionDelModo(marker);
  if (sinRevision && !module.exports.aprobadorDe(marker, { config }).sumaRevision) return no(sinRevision);
  // la revisión es del plan cerrado: con «Armar el plan» abierto, el plan todavía cambia y la revisión se pierde
  if (!require('./steps.js').isDone(marker, 'plan')) return no(`el plan de la sesión ${dest} no está cerrado: se lanza la revisión después de cerrar «Armar el plan» (complete-step plan)`);
  // una pregunta a la persona sin contestar sobre la revisión de este plan: primero su respuesta, salvo que cuente como ausente
  {
    const sinRegistro = [];
    const pregunta = preguntasAbiertas({ estado, problemas: sinRegistro }).find((p) => p.sesion === dest && p.kind === 'plan');
    if (sinRegistro.length) return no(`no pude leer las preguntas a la persona (${sinRegistro[0]}): sin saber si hay una abierta no se lanza`);
    if (pregunta) {
      const cfgPregunta = configUsada(config);
      let marca = null;
      try { marca = require(path.join(RAIZ, 'scripts', 'lib', 'owner-away.js')).get({ estado }).mark; } catch (_) { marca = null; }
      const away = policy().ownerAway({ mark: marca, askedAt: Date.parse(pregunta.ts), now: Date.now(), minutes: cfgPregunta.plan_review.owner_away_minutes });
      if (!away.away) return no(`hay una pregunta abierta a la persona sobre la revisión de este plan (desde ${pregunta.ts}): se lanza con su respuesta (review-answer) o cuando cuente como ausente`);
    }
  }
  // el plan cambió después de una revisión aprobada: un modelo juzga si el cambio sólo responde a lo que ella pidió. Si
  // dice que sí, la revisión sigue valiendo para el plan de ahora y no se lanza otra vuelta; si no, o sin modelo, la
  // revisión se repite entera y se dice por qué (`juez` en lo que devuelve). Va después de la pregunta abierta a la persona
  // y antes de la cuarta vuelta: no es otra vuelta
  let delJuez = null;
  if (juez) {
    const j = cambioQueSoloResponde({ lanza, destino: dest, estado, marker, juez });
    if (j.constancia) return { codigo: 0, sinPase: true, constancia: j.constancia, destino: dest };
    delJuez = j.motivo || null;
  }
  // la cuarta vuelta de la misma historia no se lanza sola: la decide una persona, aunque esté ausente
  {
    const v = cuartaVuelta({ estado, destino: dest, marker });
    if (v.falta) return no(v.vueltas === null ? `no pude leer el registro de vueltas (${v.motivo}): sin saber cuántas van no se lanza`
      : `${delJuez ? `${delJuez}; ` : ''}ya van ${v.vueltas} vueltas de la revisión del plan de esta historia: la próxima la decide una persona. La sesión ${dest} le pregunta (marker.js review-ask --kind plan, antes del cuadro), se anota su respuesta (marker.js review-answer --kind plan --choice review${dest === lanza ? '' : ` --for-session ${dest}`}) y recién ahí se lanza`);
  }
  let plan;
  try { plan = planDe(marker); } catch (e) { return no(`no pude encontrar el plan de la corrida (${e.message})`); }
  if (plan.error) return no(`no pude leer el plan de la corrida (${plan.file ? `${plan.file}: ` : ''}${plan.error})`);
  if (!plan.texto || !plan.texto.trim()) return no(`no hay plan que revisar en la corrida de la sesión ${dest}${plan.file ? ` (${plan.file})` : ''}`);
  const storyFile = storyDe(marker);
  let storyTexto;
  try { storyTexto = fs.readFileSync(storyFile, 'utf8'); } catch (e) { return no(`no pude leer la story de la corrida (${storyFile}: ${e.code || e.message})`); }
  // la parte: el revisor la ve con su lista, y la delicada se mide con ella si vale
  const parte = parteDe(marker, storyTexto);
  const delicate = delicadaDe(marker, { story: storyFile, repo: marker.repoPath, planText: plan.texto, batch: batchDe(parte) });
  const cfg = configUsada(config);
  // la revisión de la propia sesión firma el plan que puede aprobar la revisión (approverOf); el que aprueba una persona
  // nunca: ahí informa
  const aprobador = module.exports.approverOf({ marker, storyFile, planText: plan.texto, batch: batchDe(parte), config, delicate });
  const informativa = propia && aprobador.quien === 'persona';
  // con modo de trabajo, las miradas son las casillas de «Revisar el plan» del modo; sin modo, las de la organización
  // la que suma una regla en un modo sin «Revisar el plan» mira como hoy sin modos: las miradas de la organización
  const sumada = Boolean(aprobador.sumaRevision);
  let lenses = cfg.plan_review.lenses.slice();
  if (marker.workMode && !sumada) {
    let delModo;
    try { delModo = miradasDelModo(marker); } catch (e) { return no(`no pude leer las miradas de «Revisar el plan» del modo (${String((e && e.message) || e).split('\n')[0]})`); }
    if (!delModo.length) return no(`el modo de esta corrida (${marker.workMode.nombre || marker.workMode.id}) no tiene ninguna mirada prendida en «Revisar el plan»: sin miradas la revisión no revisa nada`);
    lenses = delModo;
  }
  // el número al azar que ata el resultado del pase a esta revisión: un resultado sin él, o con el de otra, no se anota
  const numero = crypto.randomBytes(16).toString('hex');
  const corte = cfg.review.blocking_severity;
  // la historia cambiada sólo en lo técnico después de un plan rechazado: esta vuelta la revalida con el cambio a la vista,
  // y si aprueba escribe las constancias nuevas (story-revalidation.js). Si no se puede saber, la vuelta es la de siempre
  let revalida = null;
  try {
    const pr = require('./story-revalidation.js').porRevalidar({ home, storyPath: storyFile, estado });
    if (pr.aplica) revalida = pr;
  } catch (_) { revalida = null; }
  // con modo de trabajo, el nivel y el esfuerzo del paso «Revisar el plan»; sin modo, el modelo de siempre
  const { disponible, ...delModo } = sumada ? { model: MODELO } : modeloDeLaRevision(marker, { runDir: plan.runDir });
  const args = { modo: 'plan', repo: marker.repoPath || path.dirname(storyFile), storyTexto, planTexto: plan.texto, ...delModo, runDir: plan.runDir, pedido: numero,
    // el cambio de la historia va aparte: lo juzga su propia lente (`cambio-de-historia`), no se lee como parte de la historia
    ...(revalida ? { cambioDeHistoria: require('./story-revalidation.js').textoDelCambio(revalida.cambios) } : {}),
    lenses, verifiers: cfg.review_runner.verifiers, blocking_severity: corte, ...(parte ? { parte } : {}),
    // los hallazgos de las vueltas anteriores de esta historia, con su número: el revisor marca el que sigue sin resolver
    ...(() => { const previos = previosDe(estado, String(marker.storyId), historiaDe(marker)); return previos.length ? { previos } : {}; })() };
  const pedido = {
    numero, lanzo: lanza, destino: dest, informativa, corte, corrida: corridaDe(marker), storyId: String(marker.storyId), planFile: plan.file, storyFile,
    // el plan que ve el pase, entero: si después cambia, el juez del cambio lo compara con éste
    planTexto: plan.texto,
    huellas: { plan: sha(plan.texto), story: sha(storyTexto), construccion: huellaDeConstruccion(storyTexto) }, delicate, hora: new Date().toISOString(), ...(parte ? { parte } : {}),
    ...(revalida ? { revalidacion: {
      // las constancias que esta vuelta revalida: la de validación sólo si era verde (si no, el validador vuelve a correr)
      kinds: [...(revalida.validacion.estado === 'por-revalidar' && revalida.validacion.record.resultado === 'verde' ? ['validacion'] : []),
        ...(revalida.revision.estado === 'por-revalidar' ? ['revision'] : [])],
      validadores: revalida.validacion.record ? revalida.validacion.record.validadores : null,
      riesgo: revalida.revision.record ? revalida.revision.record.riesgo : null,
      huella: require('./story-review-record.js').huella(storyTexto),
      partes: revalida.cambios.map((c) => c.parte),
      // las constancias que vio esta vuelta: si otra se escribe mientras corre el pase, no se pisa
      horas: { validacion: revalida.validacion.record ? revalida.validacion.record.hora : null, revision: revalida.revision.record ? revalida.revision.record.hora : null },
    } } : {}),
  };
  const argsFile = escribirElPedido({ estado, lanza, dest, pedido, args, ruta: rutaPedido(estado, lanza, dest),
    renglon: { name: LANZADA, status: 'ok', sesion: lanza, destino: dest, story: String(marker.storyId), historia: historiaDe(marker), corrida: pedido.corrida, pedido: numero } });
  return { codigo: 0, args, argsFile, pedido: rutaPedido(estado, lanza, dest), delicate, informativa, aprobador, conModo: Boolean(marker.workMode), destino: dest, ...(disponible ? { disponible } : {}), ...(delJuez ? { juez: delJuez } : {}) };
}

/** Escribe el pedido, su renglón y los args del pase, y guarda con fecha lo de la revisión anterior. Devuelve los args. */
function escribirElPedido({ estado, lanza, dest, pedido, args, ruta, renglon }) {
  escribirDeUnaVez(ruta, `${JSON.stringify(pedido, null, 2)}\n`);
  anotarRenglon(estado, renglon);
  const argsFile = path.join(carpetaDe(estado, lanza), `${dest}.args.json`);
  escribirDeUnaVez(argsFile, `${JSON.stringify(args, null, 2)}\n`);
  // el resultado de la revisión anterior, antes de que el corredor lo pise: si no se puede guardar, se dice y se sigue
  try { guardarResultado(estado, lanza, dest); } catch (e) { process.stderr.write(`⚠️  no pude guardar con fecha el resultado de la revisión anterior (${e.code || e.message}): el corredor lo va a pisar\n`); }
  try { guardarUso(estado, lanza, dest); } catch (e) { process.stderr.write(`⚠️  no pude guardar con fecha el consumo de la revisión anterior (${e.code || e.message}): el corredor lo va a pisar\n`); }
  return argsFile;
}

// los renglones de la revisión de un cambio sin historia: con otro nombre, las cuentas de las corridas no los leen
const LANZADA_SIN_HISTORIA = 'plan-review-storyless-launch';
const REVISION_SIN_HISTORIA = 'plan-review-storyless';

/**
 * La revisión del plan de un cambio sin historia (storyless-plan.js planParaRevisar): el mismo pase en modo plan, con el
 * motivo del camino corto en lugar de la historia. Sólo informa: sin historia el plan lo aprueba siempre una persona, y
 * ni la delegación ni la coordinadora leen esta constancia. Sin la pregunta a la persona, el juez del cambio ni el tope
 * de vueltas: son de una corrida, y esta revisión no aprueba ni frena.
 */
function prepararSinHistoria({ lanza, dest, estado, config, sh }) {
  if (!sh.plan.texto || !sh.plan.texto.trim()) return no(`no hay plan que revisar en el cambio sin historia (${sh.plan.file})`);
  const delCarril = { workMode: sh.modo, repoPath: sh.repo };
  let lenses;
  try { lenses = miradasDelModo(delCarril); } catch (e) { return no(`no pude leer las miradas de «Revisar el plan» del modo (${String((e && e.message) || e).split('\n')[0]})`); }
  if (!lenses || !lenses.length) return no(`el modo de este cambio (${sh.modo.nombre || sh.modo.id}) no tiene ninguna mirada prendida en «Revisar el plan»: sin miradas la revisión no revisa nada`);
  const cfg = configUsada(config);
  const numero = crypto.randomBytes(16).toString('hex');
  const corte = cfg.review.blocking_severity;
  const storyTexto = `Cambio sin historia (camino corto): no hay historia ni criterios de aceptación. El motivo del cambio: ${sh.motivo}`;
  const { disponible, ...delModo } = modeloDeLaRevision(delCarril, { runDir: sh.plan.runDir });
  const args = { modo: 'plan', repo: sh.repo, storyTexto, planTexto: sh.plan.texto, ...delModo, runDir: sh.plan.runDir,
    pedido: numero, lenses, verifiers: cfg.review_runner.verifiers, blocking_severity: corte };
  const pedido = { numero, lanzo: lanza, destino: dest, informativa: true, corte, corrida: { storyId: null, startedAt: sh.firma, carril: sh.numero }, storyId: null,
    planFile: sh.plan.file, storyFile: null, planTexto: sh.plan.texto, huellas: { plan: sha(sh.plan.texto), story: null }, delicate: null, hora: new Date().toISOString(),
    sinHistoria: { carril: sh.numero, carrilFirmado: sh.firma, repo: sh.repo } };
  const argsFile = escribirElPedido({ estado, lanza, dest, pedido, args, ruta: rutaPedidoSinHistoria(estado, lanza, dest),
    renglon: { name: LANZADA_SIN_HISTORIA, status: 'ok', sesion: lanza, destino: dest, carril: sh.numero, pedido: numero } });
  return { codigo: 0, args, argsFile, pedido: rutaPedidoSinHistoria(estado, lanza, dest), delicate: null, informativa: true, conModo: true, destino: dest, sinHistoria: true, ...(disponible ? { disponible } : {}),
    aprobador: { quien: 'persona', motivo: 'sin historia, el plan lo aprueba siempre una persona' } };
}

/** La constancia de la revisión de un cambio sin historia: junto a la aprobación del plan del camino corto. */
function anotarSinHistoria({ estado, lanza, dest, fp, pedido, constancia, ahora }) {
  const c = { ...constancia, informativa: true, storyId: null, sinHistoria: pedido.sinHistoria };
  const texto = `${JSON.stringify(c, null, 2)}\n`;
  escribirDeUnaVez(sinHistoria().reviewPath(estado, pedido.sinHistoria.carril), texto);
  try { fs.unlinkSync(fp); } catch (_) { /* ya no estaba */ }
  anotarRenglon(estado, { name: REVISION_SIN_HISTORIA, status: 'ok', sesion: lanza, destino: dest, carril: pedido.sinHistoria.carril, veredicto: c.veredicto, motivo: c.motivo,
    huella: sha(texto), huellaPlan: pedido.huellas.plan, hallazgos: c.hallazgos.length, notas: c.notas.length, informativa: true }, ahora);
  return c;
}

/**
 * El comando de workflow-lite.js que corre el pase en modo plan: los args van por la ruta de su archivo (`--args-file`),
 * no pegados en la línea de comando, que en Windows tiene tope y no los aguanta. Con la lista
 * de corredores de la organización (`order`), la nombra; el comentario dice con qué revisor corre.
 */
function comandoLite(argsFile, out, { order, integration } = {}) {
  const q = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;
  const sc = path.join(__dirname, '..');
  let lista = order;
  let integ = integration;
  if (!lista || !integ) {
    try {
      const RR = require('./review-runner.js');
      if (!integ) integ = RR.loadIntegration();
      if (!lista) lista = RR.runnerOrder(configDeLaOrganizacion().raw).order;
    } catch (_) { /* sin la lista, el comando corre con la de la organización que lea workflow-lite */ }
  }
  const nombres = Array.isArray(lista) && lista.length ? lista : null;
  const labels = nombres ? nombres.map((n) => (integ && integ.runners && integ.runners[n] && integ.runners[n].label) || n) : [];
  return `node ${q(path.join(sc, 'workflow-lite.js'))} ${q(path.join(sc, 'adversarial-verify.workflow.js'))} --args-file ${q(argsFile)} --out ${q(out)}` +
    (nombres ? ` --runners ${nombres.join(',')}  # revisor: ${labels.join(', luego ')}` : '');
}

/** Los renglones `plan-review` de un destino (o de varios: las sesiones de una corrida adoptada) y una corrida, en orden. */
function revisionesDe(estado, destino, corrida, problemas) {
  const destinos = [].concat(destino);
  return renglones(estado, problemas).filter((j) => j.name === 'plan-review' && destinos.includes(j.destino) && mismaCorrida(j.corrida, corrida));
}

/**
 * Las sesiones de la corrida de `marker`: la de ahora y, si adoptó la corrida de otra (`adopt-session`), la anterior.
 * La revisión que se hizo para la anterior es de esta misma corrida: se hereda, y sigue atada a la huella del plan.
 * Un solo salto: el marcador guarda sólo la última adopción, así que después de A→B→C lo hecho para A no se ve y se
 * pide de nuevo (falla cerrado).
 */
function sesionesDeLaCorrida(destino, marker) {
  const previa = marker && typeof marker.adoptedFrom === 'string' && marker.adoptedFrom && marker.adoptedFrom !== destino ? marker.adoptedFrom : null;
  return previa ? [destino, previa] : [destino];
}

/** La constancia más nueva de esta corrida sobre alguna de `destinos` (las sesiones de la corrida), o null. */
function ultimaDeLaCorrida({ estado, destinos, corrida }) {
  return destinos.map((d) => ultimaDelDestino({ estado, destino: d })).filter((c) => c && c.corrida && mismaCorrida(c.corrida, corrida))
    .sort((a, b) => Date.parse(b.hora) - Date.parse(a.hora))[0] || null;
}

// las vueltas de la revisión del plan de una historia que se lanzan sin preguntar: la siguiente la decide una persona
const VUELTAS_SIN_PREGUNTAR = 3;
const LANZADA = 'plan-review-launch';

/**
 * ¿La próxima vuelta de la revisión del plan de la historia de `marker` necesita la respuesta de una persona? `{ vueltas,
 * falta }`: las vueltas lanzadas de esa historia (por cualquier motivo y desde cualquier sesión, también las cortadas o
 * rechazadas), y `falta` si ya van `VUELTAS_SIN_PREGUNTAR` y, después de la última en el registro, no hay un «review» de
 * la persona para `destino` ni una vuelta extra de esa historia firmada por una persona para esta corrida (otra tanda de
 * la misma historia tiene las suyas). Sin el registro legible, falta.
 */
function cuartaVuelta({ estado, destino, marker }) {
  const problemas = [];
  const todos = renglones(estado, problemas);
  if (problemas.length) return { vueltas: null, falta: true, motivo: problemas[0] };
  const storyId = String(marker.storyId);
  const historia = historiaDe(marker);
  const deEsta = (j) => j.name === LANZADA && j.story === storyId && (j.historia || null) === historia;
  let ultima = -1;
  let vueltas = 0;
  todos.forEach((j, k) => { if (deEsta(j)) { vueltas++; ultima = k; } });
  if (vueltas < VUELTAS_SIN_PREGUNTAR) return { vueltas, falta: false };
  // después de la última vuelta en el orden del registro, no por la hora
  // la respuesta vale si la anotó la coordinadora para la sesión, o si la contestó una persona; la que la sesión se anotó
  // sola, no
  const deUnaPersona = (j) => String(j.quien || '').startsWith('coordinadora ') || VIAS_DE_PERSONA.includes(j.via);
  const sesiones = require('./advisor-round.js').sesionesDeLaEjecucion(marker, destino);
  const respondio = todos.slice(ultima + 1).some((j) => (j.name === 'review-answer' && j.kind === 'plan' && j.sesion === destino && j.choice === 'review' && deUnaPersona(j))
    || (j.name === 'extra-round-signed' && j.status === 'ok' && String(j.story) === storyId && sesiones.includes(j.destino) && VIAS_DE_PERSONA.includes(j.via)));
  return { vueltas, falta: !respondio };
}

// las vías de una firma que dio una persona: la delegación, el aviso y la de trámite no son su respuesta
const VIAS_DE_PERSONA = ['ventana', 'terminal', 'click', 'mensaje'];

/**
 * ¿La respuesta «review» que la sesión `sesion` se anota a sí misma pide la firma del dueño? Sí con la 4.ª vuelta del plan
 * pendiente, o si no se puede leer (ante la duda, la persona). Sin ejecución abierta no hay vuelta que contestar.
 */
function pideLaFirmaDeLaVuelta({ estado, sesion }) {
  let marker;
  try { marker = marcadorDe(estado, sesion); } catch (_) { return true; }
  if (!marker) return false;
  return cuartaVuelta({ estado, destino: sesion, marker }).falta === true;
}

/** El archivo de la historia de la corrida, sin su carpeta: la misma historia en otra copia es la misma. */
const historiaDe = (marker) => { try { return path.basename(storyDe(marker)); } catch (_) { return null; } };

// ── la convergencia: cada hallazgo con un número estable entre vueltas ──────────────────────────────────────────────
//
// La numeración es de la historia (su id y su archivo, como las vueltas de `cuartaVuelta`), no de la sesión: la
// coordinadora y la propia sesión revisan la misma historia y numeran en el mismo registro,
// `plan-review-numeracion/<huella>.json`. Un hallazgo conserva su número si el revisor lo marca con `previo` y ese
// número existe, o si es de la misma lente, el mismo archivo y dice casi lo mismo; si no, toma el siguiente.

// desde esta vuelta, un rechazo con hallazgos nuevos propone partir la historia en vez de otra vuelta
const VUELTA_PARA_PARTIR = 3;
/** La vuelta en que se propone partir la historia: el tope de «Revisar el plan» del modo, o la de siempre. */
function vueltaParaPartir(marker) {
  const delModo = require('./run-mode.js').capOf(marker, 'plan-review');
  return delModo ? delModo.value : VUELTA_PARA_PARTIR;
}
/**
 * La vuelta en que se propone partir para la sesión `sid`: la del modo, o la de siempre si el marcador no se puede leer.
 * Ese caso se dice: sin el aviso, el tope del modo se ignoraría sin dejar rastro.
 */
function partirDe(estado, sid) {
  try { return vueltaParaPartir(marcadorDe(estado, sid)); } catch (e) {
    process.stderr.write(`⚠️  no pude leer el tope de «Revisar el plan» del modo (${String((e && e.message) || e).split('\n')[0]}): la propuesta de partir sale en la vuelta ${VUELTA_PARA_PARTIR}, la de siempre\n`);
    return VUELTA_PARA_PARTIR;
  }
}
/** Con un modo de trabajo sin «Revisar el plan», el motivo para no armar la revisión; si no, null. */
function sinRevisionDelModo(marker) {
  const wm = marker && marker.workMode;
  if (!wm || !wm.topes || wm.topes['plan-review'] !== null) return null;
  return `el modo de esta corrida no tiene Revisar el plan (${wm.nombre}): el plan lo aprueba una persona`;
}
const CARPETA_NUMERACION = 'plan-review-numeracion';
// lo que se guarda y se le muestra al revisor de cada hallazgo anterior
const RESUMEN_MAXIMO = 300;
// la parte de las palabras de un resumen que tiene que estar en el otro para ser el mismo hallazgo
const PARECIDO_MINIMO = 0.6;

const rutaNumeracion = (estado, storyId, historia) => path.join(estado, CARPETA_NUMERACION, `${sha(`${storyId}|${historia || ''}`).slice(0, 16)}.json`);

/** El registro de la numeración de una historia: `{ hallazgos: [], vueltas: [] }` si todavía no hay. */
function leerNumeracion(estado, storyId, historia) {
  try {
    const r = JSON.parse(fs.readFileSync(rutaNumeracion(estado, storyId, historia), 'utf8'));
    if (esObjeto(r) && Array.isArray(r.hallazgos) && Array.isArray(r.vueltas)) return r;
  } catch (_) { /* sin registro, o ilegible: se empieza de nuevo */ }
  return { storyId: String(storyId), historia: historia || null, hallazgos: [], vueltas: [] };
}

const palabrasDe = (s) => new Set(String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .split(/[^a-z0-9_.]+/).filter((w) => w.length > 3));
function parecido(a, b) {
  const A = palabrasDe(a);
  const B = palabrasDe(b);
  if (!A.size || !B.size) return 0;
  let comunes = 0;
  for (const w of A) if (B.has(w)) comunes++;
  return comunes / Math.min(A.size, B.size);
}

/**
 * Le pone a cada hallazgo (`{ lente, archivo, resumen, previo }`) su número: el `previo` que marcó el revisor si existe
 * en `conocidos` y nadie lo tomó en esta vuelta; si no, el del conocido de la misma lente y el mismo archivo que más se
 * le parece; si no, el siguiente libre. Devuelve los números en el orden de `hallazgos` y los conocidos nuevos.
 */
function numerar(conocidos, hallazgos) {
  const tomados = new Set();
  let siguiente = conocidos.reduce((m, h) => Math.max(m, Number(String(h.numero).slice(1)) || 0), 0) + 1;
  const nuevos = [];
  const asignados = hallazgos.map((h) => {
    const marcado = typeof h.previo === 'string' ? h.previo.trim().toUpperCase() : '';
    if (marcado && !tomados.has(marcado) && conocidos.some((c) => c.numero === marcado)) { tomados.add(marcado); return marcado; }
    let mejor = null;
    let puntos = 0;
    for (const c of conocidos) {
      if (tomados.has(c.numero) || c.lente !== h.lente || (c.archivo || '') !== (h.archivo || '')) continue;
      const p = parecido(c.resumen, h.resumen);
      if (p >= PARECIDO_MINIMO && p > puntos) { mejor = c.numero; puntos = p; }
    }
    if (mejor) { tomados.add(mejor); return mejor; }
    const n = `H${siguiente++}`;
    tomados.add(n);
    nuevos.push({ numero: n, lente: h.lente || null, archivo: h.archivo || null, resumen: String(h.resumen || '').slice(0, RESUMEN_MAXIMO) });
    return n;
  });
  return { asignados, nuevos };
}

/**
 * La vuelta de la revisión `pedido` de la historia: su lugar entre las lanzadas de esa historia en gates.log (las mismas
 * que cuenta `cuartaVuelta`); sin su renglón, la siguiente a las anotadas en la numeración.
 */
function vueltaDe(estado, storyId, historia, pedido, registro) {
  const lanzadas = renglones(estado).filter((j) => j.name === LANZADA && j.story === String(storyId) && (j.historia || null) === (historia || null));
  const k = lanzadas.findIndex((j) => j.pedido === pedido);
  return k >= 0 ? k + 1 : registro.vueltas.length + 1;
}

/**
 * Numera los hallazgos y las notas de una revisión con veredicto y la compara con la última vuelta con veredicto de la
 * misma historia: `{ vuelta, resueltos, siguen, nuevos, partir }`. Resueltos: los que frenaban en esa vuelta y ya no
 * aparecen; siguen: los que frenaban y frenan; nuevos: los que frenan y nunca se habían visto. Anota la vuelta en el
 * registro. Si no se puede escribir, se dice y la revisión sigue sin números.
 */
function convergenciaDe({ estado, storyId, historia, pedido, veredicto, hallazgos, notas, ahora, partirEn = VUELTA_PARA_PARTIR }) {
  const registro = leerNumeracion(estado, storyId, historia);
  const vuelta = vueltaDe(estado, storyId, historia, pedido, registro);
  const conocidos = registro.hallazgos.slice();
  const { asignados, nuevos: altas } = numerar(conocidos, [...hallazgos, ...notas]);
  const deHallazgos = asignados.slice(0, hallazgos.length);
  const deNotas = asignados.slice(hallazgos.length);
  const anterior = registro.vueltas.filter((v) => v.pedido !== pedido && v.veredicto !== 'sin-veredicto').pop() || null;
  const antes = new Set(anterior ? anterior.hallazgos : []);
  const vistos = new Set(conocidos.map((c) => c.numero));
  const ahoraTodos = new Set(asignados);
  const conv = {
    vuelta,
    resueltos: [...antes].filter((n) => !ahoraTodos.has(n)),
    siguen: deHallazgos.filter((n) => antes.has(n)),
    nuevos: deHallazgos.filter((n) => !vistos.has(n)),
    ...(anterior ? { comparada_con: anterior.vuelta } : {}),
  };
  conv.partir = veredicto === 'rechazado' && vuelta >= partirEn && conv.nuevos.length > 0;
  registro.hallazgos = [...conocidos, ...altas];
  registro.vueltas = [...registro.vueltas.filter((v) => v.pedido !== pedido),
    { vuelta, pedido, hora: new Date(ahora).toISOString(), veredicto, hallazgos: deHallazgos, notas: deNotas }];
  fs.mkdirSync(path.join(estado, CARPETA_NUMERACION), { recursive: true });
  escribirDeUnaVez(rutaNumeracion(estado, storyId, historia), `${JSON.stringify(registro, null, 2)}\n`);
  return { conv, deHallazgos, deNotas };
}

/**
 * La convergencia en palabras, para la salida de la revisión y el cuadro de la firma; null en la primera vuelta, que no
 * tiene con qué compararse.
 */
function textoDeConvergencia(conv) {
  if (!conv || !conv.vuelta || conv.vuelta < 2) return null;
  const lista = (ns) => ns.join(', ');
  const partes = [conv.resueltos.length ? `resueltos ${lista(conv.resueltos)}` : 'ninguno resuelto'];
  if (conv.siguen.length) partes.push(`siguen ${lista(conv.siguen)}`);
  partes.push(conv.nuevos.length ? `nuevos ${lista(conv.nuevos)}` : 'sin nuevos');
  const base = `vuelta ${conv.vuelta}: ${partes.join('; ')}`;
  if (!conv.partir) return base;
  return `${base}. A la ${conv.vuelta}.ª vuelta aparecieron ${conv.nuevos.length} ${conv.nuevos.length === 1 ? 'hallazgo nuevo' : 'hallazgos nuevos'} (${lista(conv.nuevos)}): `
    + 'el plan no converge. Propuesta: partir la historia (lo resuelto queda en ésta; lo nuevo va a una historia aparte, con followup_of) '
    + 'en vez de otra vuelta. Lo decide una persona';
}

/** Los hallazgos ya numerados de la historia, para que el revisor de la vuelta siguiente marque el mismo con su número. */
function previosDe(estado, storyId, historia) {
  return leerNumeracion(estado, storyId, historia).hallazgos.map((h) => ({ numero: h.numero, lente: h.lente, archivo: h.archivo, resumen: h.resumen }));
}

/**
 * Anota el resultado de la revisión preparada: devuelve la constancia escrita, o `{ codigo: 2, motivo }` si no hay pedido.
 * `resultado`: lo que devolvió el pase en modo plan. `sinHerramienta`: el motivo de no poder correrlo (sin veredicto).
 */
function anotar({ lanza, destino, estado, resultado, sinHerramienta, noVale = null, modelo = MODELO, proveedor = 'anthropic', ahora = Date.now(), home = require('os').homedir() } = {}) {
  const dest = destino || lanza;
  let fp = rutaPedido(estado, lanza, dest);
  let pedido;
  // sin una corrida abierta, el pedido de un cambio sin historia manda sobre uno viejo de una corrida que se cerró; con una
  // corrida abierta, el de siempre (prepararSinHistoria sólo prepara sin corrida)
  let sinH = null;
  // un marcador que no se lee cuenta como corrida abierta: el de siempre
  let conCorrida;
  try { conCorrida = marcadorDe(estado, dest) !== null; } catch (_) { conCorrida = true; }
  if (!conCorrida) {
    try { sinH = JSON.parse(fs.readFileSync(rutaPedidoSinHistoria(estado, lanza, dest), 'utf8')); } catch (e) {
      if (e.code !== 'ENOENT') return no(`no pude leer el pedido de la revisión del cambio sin historia (${e.code || e.message})`);
      sinH = null;
    }
  }
  if (sinH && sinH.sinHistoria) { pedido = sinH; fp = rutaPedidoSinHistoria(estado, lanza, dest); } else {
    try { pedido = JSON.parse(fs.readFileSync(fp, 'utf8')); } catch (e) {
      return no(e.code === 'ENOENT' ? `no hay una revisión preparada por esta sesión para ${dest}: primero marker.js plan-review${dest === lanza ? '' : ` --for-session ${dest}`}` : `no pude leer el pedido de la revisión (${e.message})`);
    }
  }
  const corte = pedido.corte || 'all';
  let veredicto = sinHerramienta ? 'sin-veredicto' : veredictoDe(resultado, corte);
  let motivo = sinHerramienta ? `sin herramienta para correr el pase: ${sinHerramienta}` : (veredicto === 'sin-veredicto' ? 'el pase no midió todo' : null);
  if (!sinHerramienta && deUnCorredorDePrueba(resultado)) motivo = DE_PRUEBA;
  if (!sinHerramienta && resultado && (!pedido.numero || resultado.pedido !== pedido.numero)) { veredicto = 'sin-veredicto'; motivo = 'el resultado no es el de esta revisión'; }
  // `noVale`: el resultado no se puede usar aunque traiga el número del pedido (no vino de la ruta que nombró la preparación)
  if (noVale) { veredicto = 'sin-veredicto'; motivo = String(noVale); }
  let ahoraPlan = null;
  try { ahoraPlan = fs.readFileSync(pedido.planFile, 'utf8'); } catch (_) { ahoraPlan = null; }
  let reintentar = false;
  let ahoraHistoria = null;
  try { ahoraHistoria = pedido.storyFile ? fs.readFileSync(pedido.storyFile, 'utf8') : null; } catch (_) { ahoraHistoria = null; }
  const cambioElPlan = ahoraPlan === null || sha(ahoraPlan) !== pedido.huellas.plan;
  const cambioLaHistoria = !!(pedido.huellas && pedido.huellas.story) && !mismaHistoria(ahoraHistoria, pedido.huellas);
  if (cambioElPlan || cambioLaHistoria) {
    veredicto = 'sin-veredicto';
    motivo = cambioElPlan ? CAMBIO : CAMBIO_HISTORIA;
    // se reintenta una sola vez por corrida sobre el plan cerrado; la segunda llega al dueño con este motivo. Sin el
    // registro no se sabe si ya se reintentó: no se reintenta
    const sinRegistro = [];
    const yaReintento = revisionesDe(estado, dest, pedido.corrida, sinRegistro).some((j) => esCambio(j.motivo));
    reintentar = !yaReintento && !sinRegistro.length;
  }
  const confirmados = (!sinHerramienta && !noVale && resultado && Array.isArray(resultado.confirmed)) ? resultado.confirmed : [];
  const { blocks } = policy();
  const aHallazgo = (h) => ({ lente: h.lens || null, severidad: h.adjusted_severity || h.severity || null, archivo: h.file || null, linea: h.line ?? null, resumen: h.summary || '' });
  // el resultado de esta revisión, con fecha y sin pisar el de la anterior; y cuánto costó, por agente y por tipo
  let guardado = null;
  try { guardado = guardarResultado(estado, lanza, dest); } catch (e) { process.stderr.write(`⚠️  no pude guardar con fecha el resultado de la revisión (${e.code || e.message})\n`); }
  // el consumo del resultado vale sólo si el resultado es de esta revisión: la ruta fija puede tener todavía el de la anterior
  const esDeEsta = !!(resultado && !noVale && pedido.numero && resultado.pedido === pedido.numero);
  let uso = esDeEsta && resultado.corredor && resultado.corredor.tokens && typeof resultado.corredor.tokens === 'object' ? resultado.corredor.tokens : null;
  // una revisión cortada no deja resultado, pero el corredor dejó su consumo al momento: vale sólo el de esta revisión
  let usoGuardado = null;
  if (!uso) {
    const parcial = usoDe(estado, lanza, dest);
    if (parcial && pedido.numero && parcial.pedido === pedido.numero && parcial.tokens && typeof parcial.tokens === 'object') {
      uso = { ...parcial.tokens, cortada: !parcial.completo };
      try { usoGuardado = guardarUso(estado, lanza, dest); } catch (e) { process.stderr.write(`⚠️  no pude guardar con fecha el consumo de la revisión (${e.code || e.message})\n`); }
    }
  }
  const id = sha(`${lanza}|${dest}|${ahora}`).slice(0, 12);
  // la vuelta que revalidaba la historia (story-revalidation.js): aprobada, con la lente del cambio medida y con la historia
  // tal como la vio, escribe las constancias nuevas. Rechazada, sin veredicto, sin esa lente o con la historia cambiada
  // otra vez, no escribe nada y siguen a revalidar
  let revalidacion = null;
  const rv = pedido.revalidacion;
  // la lente medida y SIN ningún hallazgo propio, antes de verificar: su verificador no ve el cambio, y un hallazgo que
  // refuta o al que le baja la gravedad no puede volver revalidada a la historia
  const lenteDelCambio = !!(esDeLaRevision(resultado, pedido) && Array.isArray(resultado.lentes)
    && resultado.lentes.some((l) => l && l.lens === 'cambio-de-historia' && l.estado === 'medida' && l.count === 0));
  if (rv && Array.isArray(rv.kinds) && rv.kinds.length && APROBADOS.includes(veredicto) && lenteDelCambio && ahoraHistoria !== null
    && require('./story-review-record.js').huella(ahoraHistoria) === rv.huella) {
    try {
      const escritas = require('./story-revalidation.js').revalidar({ home, storyPath: pedido.storyFile,
        kinds: rv.kinds, validadores: rv.validadores, riesgo: rv.riesgo, revisionDelPlan: id, horas: rv.horas || {} });
      revalidacion = { kinds: rv.kinds, partes: rv.partes, escritas };
    } catch (e) { revalidacion = { kinds: rv.kinds, partes: rv.partes, error: e.message }; }
  }
  const frenan = confirmados.filter((h) => blocks(h.adjusted_severity || h.severity, corte));
  const noFrenan = confirmados.filter((h) => !blocks(h.adjusted_severity || h.severity, corte));
  const hallazgos = frenan.map(aHallazgo);
  const notas = noFrenan.map(aHallazgo);
  // sin historia: sin numeración ni revalidación, y la constancia va junto a la aprobación del plan del camino corto
  if (pedido.sinHistoria) {
    return anotarSinHistoria({ estado, lanza, dest, fp, pedido, ahora, constancia: { id, veredicto, motivo, hallazgos, notas, corte, modelo, proveedor,
      hora: new Date(ahora).toISOString(), lanzo: lanza, destino: dest, corrida: pedido.corrida, huellas: pedido.huellas, uso, resultado_guardado: guardado,
      ...(usoGuardado ? { uso_guardado: usoGuardado } : {}) } });
  }
  // con veredicto, cada hallazgo y cada nota llevan su número de la historia, y la vuelta se compara con la anterior
  let convergencia = null;
  if (veredicto !== 'sin-veredicto') {
    try {
      // el número que marcó el revisor (`previo`) sirve para numerar; en la constancia queda sólo el número
      const conPrevio = (fuente, lista) => lista.map((h, k) => ({ ...h, previo: fuente[k].previo }));
      // con modo de trabajo, la propuesta de partir sale al tope de «Revisar el plan» del modo (lib/run-mode.js)
      const partirEn = partirDe(estado, dest);
      const r = convergenciaDe({ estado, storyId: pedido.storyId, historia: pedido.storyFile ? path.basename(pedido.storyFile) : null, pedido: pedido.numero,
        veredicto, hallazgos: conPrevio(frenan, hallazgos), notas: conPrevio(noFrenan, notas), ahora, partirEn });
      r.deHallazgos.forEach((n, k) => { hallazgos[k].numero = n; });
      r.deNotas.forEach((n, k) => { notas[k].numero = n; });
      convergencia = r.conv;
    } catch (e) { process.stderr.write(`⚠️  no pude numerar los hallazgos de la revisión (${e.code || e.message}): esta vuelta queda sin números\n`); }
  }
  const constancia = {
    id,
    veredicto, motivo, informativa: !!pedido.informativa,
    hallazgos, notas,
    ...(convergencia ? { convergencia } : {}),
    corte, modelo, proveedor, hora: new Date(ahora).toISOString(), lanzo: lanza, destino: dest,
    corrida: pedido.corrida, storyId: pedido.storyId, huellas: pedido.huellas, delicate: pedido.delicate, uso, resultado_guardado: guardado,
    ...(usoGuardado ? { uso_guardado: usoGuardado } : {}),
    // la parte y su lista, congeladas: el portón lee de acá la lista que vale con el plan aprobado por delegación
    ...(pedido.parte ? { parte: pedido.parte } : {}),
    ...(revalidacion ? { revalidacion } : {}),
    // el plan que revisó el pase: el juez del cambio compara contra él (sólo si es el de la huella)
    ...(typeof pedido.planTexto === 'string' && sha(pedido.planTexto) === pedido.huellas.plan ? { plan_revisado: pedido.planTexto } : {}),
  };
  const texto = `${JSON.stringify(constancia, null, 2)}\n`;
  escribirDeUnaVez(rutaConstancia(estado, lanza, dest), texto);
  try { fs.unlinkSync(fp); } catch (_) { /* ya no estaba */ }
  anotarRenglon(estado, {
    name: 'plan-review', status: 'ok', sesion: lanza, destino: dest, story: pedido.storyId, veredicto, motivo, huella: sha(texto),
    huellaPlan: pedido.huellas.plan, hallazgos: constancia.hallazgos.length, notas: constancia.notas.length, corrida: pedido.corrida, informativa: !!pedido.informativa,
    ...(convergencia ? { vuelta: convergencia.vuelta, nuevos: convergencia.nuevos.length, resueltos: convergencia.resueltos.length, partir: convergencia.partir } : {}),
  }, ahora);
  return reintentar ? { ...constancia, reintentar: true } : constancia;
}

// ── el plan cambió después de la revisión: el juez del cambio ───────────────────────────────────────────────────────
//
// Un cambio al plan después de una revisión aprobada no la repite si sólo responde a lo que ella pidió (sumar la nota que
// la misma revisión pidió, por ejemplo): un modelo lo juzga, sin cambiar lo que el plan hace. Si dice que sí, la revisión
// vale para el plan de ahora (una constancia nueva, con el cambio y el juicio a la vista del cuadro de la firma); si
// cambia lo que el plan hace, o no hay modelo, se repite entera. Sin tope de renglones: el juez ve el cambio entero.

const SE_REPITE = 'se repite la revisión entera';
const VEREDICTOS_DEL_JUEZ = Object.freeze(['solo-responde', 'cambia-el-plan']);
const GUION_DEL_JUEZ = path.join(__dirname, '..', 'plan-change-judge.workflow.js');
// el juez es una sola llamada; el tope sólo corta un corredor colgado
const ESPERA_DEL_JUEZ_MS = 10 * 60 * 1000;

/**
 * Los renglones que se sacaron y los que se sumaron entre el plan revisado y el de ahora: `{ quitadas, sumadas }`. Lo
 * común del principio y del final se saca antes de comparar: un plan largo con un agregado chico no cae en el «todo
 * cambió» de la comparación completa.
 */
function cambioDelPlan(viejo, nuevo) {
  const a = String(viejo).replace(/\r\n?/g, '\n').split('\n');
  const b = String(nuevo).replace(/\r\n?/g, '\n').split('\n');
  let ini = 0;
  while (ini < a.length && ini < b.length && a[ini] === b[ini]) ini++;
  let fin = 0;
  while (fin < a.length - ini && fin < b.length - ini && a[a.length - 1 - fin] === b[b.length - 1 - fin]) fin++;
  return require('./story-revalidation.js').diferencia(a.slice(ini, a.length - fin), b.slice(ini, b.length - fin));
}

/**
 * El juez de verdad: workflow-lite.js corre `plan-change-judge.workflow.js` con la lista de corredores de la organización
 * (`review_runner.order`) y la tabla de modelos de su proveedor, como la revisión del plan: anda con cualquier proveedor
 * del arnés. `{ veredicto, motivo, modelo, corredor }`, o `{ sinModelo: <motivo> }` si ningún modelo contestó (el
 * corredor de prueba no es un modelo). Nunca tira.
 * o: carpeta (donde quedan sus args y su resultado) · destino · repo · modelo · effort · planRevisado · planNuevo ·
 *    sumadas · quitadas · hallazgos · notas.
 */
function juezPorElCorredor(o) {
  try {
    process.stderr.write('ℹ️  el plan cambió después de la revisión: le pregunto a un modelo si sólo responde a lo que ella pidió (puede tardar unos minutos)\n');
    const pedido = crypto.randomBytes(16).toString('hex');
    const args = { modo: 'plan', pedido, model: o.modelo || MODELO, ...(o.effort ? { effort: o.effort } : {}), repo: o.repo || null,
      planRevisado: o.planRevisado, planNuevo: o.planNuevo, sumadas: o.sumadas, quitadas: o.quitadas, hallazgos: o.hallazgos || [], notas: o.notas || [] };
    fs.mkdirSync(o.carpeta, { recursive: true });
    const argsFile = path.join(o.carpeta, `${o.destino}.cambio.args.json`);
    const out = path.join(o.carpeta, `${o.destino}.cambio.resultado.json`);
    escribirDeUnaVez(argsFile, `${JSON.stringify(args, null, 2)}\n`);
    try { fs.rmSync(out, { force: true }); } catch (_) { /* no estaba */ }
    const r = require('child_process').spawnSync(process.execPath, [path.join(__dirname, '..', 'workflow-lite.js'), GUION_DEL_JUEZ, '--args-file', argsFile, '--out', out],
      { cwd: o.repo && fs.existsSync(o.repo) ? o.repo : o.carpeta, encoding: 'utf8', timeout: ESPERA_DEL_JUEZ_MS, windowsHide: true });
    let res;
    try { res = JSON.parse(fs.readFileSync(out, 'utf8')); } catch (_) {
      const causa = String((r.error && r.error.message) || r.stderr || '').trim().split('\n').filter(Boolean).pop();
      return { sinModelo: `el corredor no dejó su respuesta${causa ? ` (${causa.slice(0, 200)})` : ''}` };
    }
    if (deUnCorredorDePrueba(res)) return { sinModelo: 'contestó el corredor de prueba (TYCON_WFLITE_AGENT_CMD), que no es un modelo' };
    if (!res || res.pedido !== pedido) return { sinModelo: 'la respuesta no es la de este pedido' };
    if (!res.juzgado) return { sinModelo: res.motivo || 'el modelo no juzgó' };
    const usados = res.corredor && res.corredor.usado ? Object.values(res.corredor.usado) : [];
    return { veredicto: res.veredicto, motivo: res.motivo, modelo: args.model, corredor: usados[0] || null };
  } catch (e) {
    return { sinModelo: `no pude lanzar al juez (${String((e && e.message) || e).split('\n')[0]})` };
  }
}

/**
 * ¿El plan de `destino` cambió después de una revisión aprobada de `lanza`, y el cambio sólo responde a lo que ella pidió?
 * `{ constancia }` si el juez dice que sí (escrita, con su renglón en gates.log); `{ motivo }` si el cambio se juzgó y no
 * pasa, o no se pudo juzgar (se repite la revisión entera); `{}` si no aplica (no hay una revisión aprobada de esta corrida
 * sobre otra versión del plan). El juicio es contra el plan que revisó el pase, no contra uno ya juzgado: los cambios no
 * se encadenan.
 */
function cambioQueSoloResponde({ lanza, destino, estado, marker, juez }) {
  const r = leerConstancia({ estado, lanza, destino });
  if (!r.ok) return {};
  const c = r.constancia;
  const corrida = corridaDe(marker);
  if (!mismaCorrida(c.corrida, corrida) || !APROBADOS.includes(c.veredicto)) return {};
  // la de esta sesión tiene que ser la última revisión de la corrida: una vuelta más nueva de otra sesión manda
  const ultima = ultimaDeLaCorrida({ estado, destinos: sesionesDeLaCorrida(destino, marker), corrida });
  if (!ultima || ultima.id !== c.id) return {};
  let plan;
  try { plan = planDe(marker); } catch (_) { return {}; }
  if (plan.error || !plan.texto || !plan.texto.trim() || sha(plan.texto) === c.huellas.plan) return {};
  const fallo = (por) => ({ motivo: `el plan cambió después de la revisión y ${por}: ${SE_REPITE}` });
  const revisado = typeof c.plan_revisado === 'string' ? c.plan_revisado : null;
  const huellaRevisada = c.cambio ? c.cambio.revisado : c.huellas.plan;
  if (!revisado || sha(revisado) !== huellaRevisada) return fallo('la revisión no guardó el plan que revisó');
  const sinRegistro = [];
  if (!tieneRenglon(estado, lanza, destino, r.texto, sinRegistro) && !(c.informativa === true && tieneRenglonInformativo(estado, lanza, destino, r.texto))) {
    return fallo(sinRegistro[0] || 'la constancia de la revisión no tiene su renglón en gates.log');
  }
  let storyTexto = null;
  try { storyTexto = fs.readFileSync(storyDe(marker), 'utf8'); } catch (_) { storyTexto = null; }
  if (!mismaHistoria(storyTexto, c.huellas)) return fallo('la historia también cambió');
  const parte = parteDe(marker, storyTexto);
  if (!mismaParte(c.parte, parte)) return fallo('la parte o su lista también cambiaron');
  let delicate;
  try { delicate = delicadaDe(marker, { story: storyDe(marker), repo: marker.repoPath, planText: plan.texto, batch: batchDe(parte) }); } catch (_) { delicate = { value: true }; }
  if (delicate.value !== c.delicate.value) return fallo('el cambio vuelve delicada a la historia');
  // el juicio es contra el plan que revisó el pase (su huella): un «cambia» anotado no se vuelve a preguntar, ni con el plan
  // retocado ni repitiendo el pase sobre el mismo plan revisado
  const base = huellaRevisada;
  const nego = juezYaNego({ estado, lanza, destino, corrida, base });
  if (nego) return fallo(nego);
  const { quitadas, sumadas } = cambioDelPlan(revisado, plan.texto);
  let j;
  try {
    const delModo = modeloDeLaRevision(marker);
    j = juez({ carpeta: carpetaDe(estado, lanza), destino, repo: marker.repoPath || null, modelo: delModo.model, effort: delModo.effort || null,
      planRevisado: revisado, planNuevo: plan.texto, sumadas, quitadas, hallazgos: c.hallazgos || [], notas: c.notas || [], storyId: c.storyId });
  } catch (e) { j = { sinModelo: `el juez se cayó (${String((e && e.message) || e).split('\n')[0]})` }; }
  if (!j || j.sinModelo || !VEREDICTOS_DEL_JUEZ.includes(j.veredicto)) {
    return fallo(`no hubo un modelo que lo juzgara (${(j && j.sinModelo) || 'sin veredicto que se pueda leer'})`);
  }
  const motivoDelJuez = String(j.motivo || 'sin motivo').replace(/\s+/g, ' ').trim().slice(0, 500);
  anotarRenglon(estado, { name: JUICIO, status: 'ok', sesion: lanza, destino, corrida, base, huellaPlan: sha(plan.texto), veredicto: j.veredicto, motivo: motivoDelJuez });
  if (j.veredicto !== 'solo-responde') return fallo(`un modelo juzgó que cambia lo que el plan hace (${motivoDelJuez})`);
  const ahora = Date.now();
  const id = sha(`${lanza}|${destino}|${ahora}|cambio`).slice(0, 12);
  const constancia = {
    ...c,
    id,
    hora: new Date(ahora).toISOString(),
    huellas: { ...c.huellas, plan: sha(plan.texto) },
    plan_revisado: revisado,
    cambio: { revisado: huellaRevisada, de: c.id, base, quitadas, sumadas,
      juez: { veredicto: j.veredicto, motivo: motivoDelJuez, modelo: j.modelo || null, corredor: j.corredor || null } },
  };
  const texto = `${JSON.stringify(constancia, null, 2)}\n`;
  escribirDeUnaVez(rutaConstancia(estado, lanza, destino), texto);
  anotarRenglon(estado, {
    name: 'plan-review', status: 'ok', sesion: lanza, destino, story: c.storyId, veredicto: c.veredicto, motivo: null, huella: sha(texto),
    huellaPlan: constancia.huellas.plan, hallazgos: (c.hallazgos || []).length, notas: (c.notas || []).length, corrida: c.corrida, informativa: !!c.informativa,
    cambio: true, sumadas: sumadas.length, quitadas: quitadas.length,
  }, ahora);
  return { constancia };
}

const JUICIO = 'plan-change-judge';

/**
 * Si un modelo ya juzgó que un cambio al plan revisado (`base`, su huella) cambia lo que el plan hace, el motivo; si no, null.
 * Con el registro ilegible no se sabe: cuenta como que sí.
 */
function juezYaNego({ estado, lanza, destino, corrida, base }) {
  const problemas = [];
  const n = renglones(estado, problemas).filter((j) => j.name === JUICIO && j.sesion === lanza && j.destino === destino && j.base === base
    && mismaCorrida(j.corrida, corrida) && j.veredicto !== 'solo-responde').pop();
  if (problemas.length) return `no pude leer los juicios anteriores (${problemas[0]})`;
  return n ? `un modelo ya juzgó que un cambio a este plan cambia lo que hace (${n.motivo || 'sin motivo'})` : null;
}

/** ¿La constancia informativa tiene su renglón en gates.log? `tieneRenglon` cuenta sólo las que firman. */
function tieneRenglonInformativo(estado, lanza, destino, texto) {
  const h = sha(texto);
  return renglones(estado).some((j) => j.name === 'plan-review' && j.sesion === lanza && j.destino === destino && j.huella === h && j.informativa === true);
}

/**
 * Las revisiones que `lanza` preparó sobre el plan de otra sesión y cuyo plan cambió después: `{ viejas, problemas }`.
 * Cada vieja es `{ destino, hora, storyId }`. No cuenta un pedido de una corrida que ya no es la abierta del destino ni el
 * de un plan ya aprobado; un pedido, un marcador o un plan que no se pueden leer van a `problemas`, nunca como «igual».
 */
function revisionesViejas({ estado, lanza }) {
  const viejas = [];
  const problemas = [];
  let archivos;
  try { archivos = fs.readdirSync(carpetaDe(estado, lanza)); } catch (e) {
    if (e.code !== 'ENOENT') problemas.push(`las revisiones del plan preparadas (${e.code || e.message})`);
    return { viejas, problemas };
  }
  for (const f of archivos.filter((x) => x.endsWith('.pending.json')).sort()) {
    const dest = f.slice(0, -'.pending.json'.length);
    if (dest === lanza) continue;
    let pedido;
    try { pedido = JSON.parse(fs.readFileSync(path.join(carpetaDe(estado, lanza), f), 'utf8')); } catch (e) {
      problemas.push(`el pedido de revisión del plan ${dest} (${e.code || e.message})`);
      continue;
    }
    // un pedido con otra forma no se puede comparar: sin corrida no se sabe si es de la abierta
    if (!esObjeto(pedido)) { problemas.push(`el pedido de revisión del plan ${dest} (no es un pedido)`); continue; }
    if (!esObjeto(pedido.corrida)) { problemas.push(`el pedido de revisión del plan ${dest} (sin la corrida)`); continue; }
    let marker;
    try { marker = marcadorDe(estado, dest); } catch (e) { problemas.push(e.message); continue; }
    if (!marker || !mismaCorrida(pedido.corrida, corridaDe(marker))) continue;
    if (require('./steps.js').isDone(marker, 'approve-plan')) continue;
    if (!esObjeto(pedido.huellas) || !pedido.huellas.plan) { problemas.push(`el pedido de revisión del plan ${dest} (sin la huella del plan)`); continue; }
    let texto;
    try { texto = fs.readFileSync(pedido.planFile, 'utf8'); } catch (e) {
      problemas.push(`el plan de la revisión del plan de ${dest} (${e.code || e.message})`);
      continue;
    }
    if (sha(texto) !== pedido.huellas.plan) viejas.push({ destino: dest, hora: pedido.hora, storyId: pedido.storyId });
  }
  return { viejas, problemas };
}

const CAMPOS = ['veredicto', 'lanzo', 'destino', 'corrida', 'storyId', 'huellas', 'delicate', 'hora'];
/** La constancia de `lanza` sobre `destino`: `{ ok, constancia, texto }`, `{ ok: false, ausente }` o `{ ok: false, motivo }`. */
function leerConstancia({ estado, lanza, destino }) {
  let texto;
  try { texto = fs.readFileSync(rutaConstancia(estado, lanza, destino), 'utf8'); } catch (e) {
    return e.code === 'ENOENT' ? { ok: false, ausente: true } : { ok: false, motivo: e.code || e.message };
  }
  let c;
  try { c = JSON.parse(texto); } catch (e) { return { ok: false, motivo: e.message }; }
  const falta = CAMPOS.find((k) => !c || c[k] == null);
  if (falta) return { ok: false, motivo: `le falta «${falta}»` };
  if (!VEREDICTOS.includes(c.veredicto) || !c.huellas.plan || !c.huellas.story || typeof c.delicate.value !== 'boolean') return { ok: false, motivo: 'tiene campos que no se pueden leer' };
  return { ok: true, constancia: c, texto };
}

/**
 * La constancia más nueva sobre `destino`, de cualquier sesión que la haya lanzado (la que muestra `next` y el cuadro),
 * o null. Si alguna no se puede leer, lo dice en `aviso`: la que se muestra puede no ser la última.
 */
function ultimaDelDestino({ estado, destino }) {
  let lanzadores = [];
  try { lanzadores = fs.readdirSync(path.join(estado, CARPETA)); } catch (e) {
    return e.code === 'ENOENT' ? null : { aviso: `no pude leer las revisiones (${e.code || e.message})` };
  }
  let mejor = null;
  const ilegibles = [];
  for (const l of lanzadores) {
    const r = leerConstancia({ estado, lanza: l, destino });
    if (r.ok) { if (!mejor || Date.parse(r.constancia.hora) > Date.parse(mejor.hora)) mejor = r.constancia; } else if (!r.ausente) ilegibles.push(l);
  }
  if (!ilegibles.length) return mejor;
  return { ...(mejor || {}), aviso: `hay ${ilegibles.length} constancia ilegible (de ${ilegibles.join(', ')}): la que se muestra puede no ser la última` };
}

/**
 * ¿La constancia tiene su renglón en gates.log, con la misma huella y sin ser informativa? Con el registro ilegible no
 * lo tiene, y el motivo va a `problemas` si quien llama lo pide.
 */
function tieneRenglon(estado, firmante, destino, texto, problemas) {
  const h = sha(texto);
  return renglones(estado, problemas).some((j) => j.name === 'plan-review' && j.sesion === firmante && j.destino === destino && j.huella === h && j.informativa !== true);
}

// ── la pregunta de si revisar, y su respuesta ─────────────────────────────────────────────────────────────────────

/**
 * La huella de lo que se pregunta revisar en la corrida de `sesion`: el plan escrito (`plan`) o el diff contra HEAD del
 * repo de la corrida (`code`). `{ huella }` o `{ codigo: 2, motivo }`.
 */
function huellaDe({ estado, sesion, kind }) {
  if (!KINDS.includes(kind)) return no(`--kind es ${KINDS.join(' o ')}`);
  let marker;
  try { marker = marcadorDe(estado, sesion); } catch (e) { return no(e.message); }
  if (!marker) return no(`la sesión ${sesion} no tiene una ejecución abierta`);
  if (kind === 'plan') {
    let plan;
    try { plan = planDe(marker); } catch (e) { return no(`no pude encontrar el plan de la corrida (${e.message})`); }
    if (!plan.texto || !plan.texto.trim()) return no(`no hay plan escrito en la corrida de la sesión ${sesion}`);
    return { codigo: 0, huella: sha(plan.texto) };
  }
  // el error se reconoce por el texto: git va con el idioma fijo
  const env = require(path.join(RAIZ, 'scripts', 'lib', 'clean-git-env.js')).idiomaFijo();
  const git = (base) => spawnGit(marker.repoPath, ['diff', base], { timeout: 'none', maxBuffer: 64 * 1024 * 1024, env });
  let r = git('HEAD');
  // un repo sin commits no tiene HEAD: el diff se mide contra el árbol vacío, para que la pregunta se pueda contestar
  if (r.status !== 0 && /unknown revision|ambiguous argument 'HEAD'/.test(r.stderr || '')) r = git('4b825dc642cb6eb9a060e54bf8d69288fbee4904');
  if (r.status !== 0) return no(`no pude leer el diff del repo de la corrida (${(r.stderr || '').trim().split('\n')[0] || r.status})`);
  return { codigo: 0, huella: sha(r.stdout) };
}

/** Anota la pregunta de si revisar (`kind`: plan o code) sobre la huella del plan o del diff. */
function anotarPregunta({ estado, sesion, kind, huella, ahora = Date.now() }) {
  if (!KINDS.includes(kind)) return no(`--kind es ${KINDS.join(' o ')}`);
  if (!huella) return no('falta la huella del plan o del diff');
  anotarRenglon(estado, { name: 'review-ask', status: 'ok', sesion, kind, huella }, ahora);
  return { codigo: 0 };
}

/**
 * Anota la respuesta: la elección (`review`, `skip`, `wait`) y quién contestó. `via`: la vía de la firma del dueño que
 * la dio (`skip` del código); `por: 'perfil'`: la contestó la coordinadora por la celda de «dueño ausente».
 */
function anotarRespuesta({ estado, sesion, kind, choice, quien, huella, motivo = null, via = null, por = null, ahora = Date.now() }) {
  if (!KINDS.includes(kind)) return no(`--kind es ${KINDS.join(' o ')}`);
  if (!CHOICES.includes(choice)) return no(`--choice es ${CHOICES.join(', ')}`);
  const linea = { ts: new Date(ahora).toISOString(), name: 'review-answer', status: 'ok', sesion, kind, choice, quien, huella: huella || null, motivo, ...(via ? { via } : {}), ...(por ? { por } : {}) };
  // en el registro común, con su copia en gates.log; si no quedó, el comando falla y se repite
  try { firmasDelComun().appendSuceso(estado, 'answer', linea); } catch (e) { return no(`no pude anotar la respuesta en el registro del arnés (${e.code || e.message}): volvé a correr el comando`); }
  return { codigo: 0 };
}

/**
 * ¿La celda de «dueño ausente» contesta «skip» por el dueño a la pregunta del código de `sesion` sobre `huella`? El dueño
 * tiene que contar como ausente (la marca, o la pregunta de ese diff con `plan_review.owner_away_minutes` minutos sin
 * respuesta) y la matriz del portón del pase (pipeline.js), con el dueño ausente, tiene que decir `skip` para ese diff.
 * `{ codigo: 0, motivo }` o `{ codigo: 2, motivo }`: lo que no se puede leer no contesta por el dueño.
 */
function skipPorElPerfil({ estado, sesion, huella, ahora = Date.now() }) {
  let marker;
  try { marker = marcadorDe(estado, sesion); } catch (e) { return no(e.message); }
  if (!marker) return no(`la sesión ${sesion} no tiene una ejecución abierta`);
  const cfg = configDeLaOrganizacion().values;
  const g = require(path.join(RAIZ, 'scripts', 'lib', 'owner-away.js')).get({ estado, ahora });
  if (g.problem) return no(`no pude leer la marca de ausente (${g.problem})`);
  const problemas = [];
  const pregunta = preguntasAbiertas({ estado, problemas }).find((p) => p.sesion === sesion && p.kind === 'code' && p.huella === huella);
  if (problemas.length) return no(`no pude leer las preguntas de revisar (${problemas[0]})`);
  const aus = require('./review-policy.js').ownerAway({ mark: g.mark, askedAt: pregunta ? Date.parse(pregunta.ts) : null, now: ahora, minutes: cfg.plan_review.owner_away_minutes });
  if (!aus.away) return no(`la persona no cuenta como ausente (${aus.reason}): «skip» lo contesta ella, con su firma`);
  // los archivos del cambio entero, como los ve el portón con --files: lo commiteado desde la base de la ejecución, lo
  // que falta commitear y los archivos nuevos sin seguir. Uno que falta achicaría el diff y daría «chica» a una grande
  const repo = marker.repoPath || process.cwd();
  const env = require(path.join(RAIZ, 'scripts', 'lib', 'clean-git-env.js')).idiomaFijo();
  const git = (args) => spawnGit(repo, args, { timeout: 'none', maxBuffer: 1024 * 1024, env });
  const archivos = new Set();
  for (const args of [['diff', '--name-only', marker.baseSha || 'HEAD'], ['ls-files', '--others', '--exclude-standard']]) {
    const d = git(args);
    if (d.status !== 0) return no(`no pude leer los archivos del cambio (${(d.stderr || '').trim().split('\n')[0] || d.status})`);
    for (const f of d.stdout.split('\n')) if (f) archivos.add(f);
  }
  let r;
  try {
    r = pipeline().computeDeepReviewGate({ story: storyDe(marker), repo, files: [...archivos], reviewConfig: cfg, ownerAway: true, codeAnswer: null });
  } catch (e) { return no(`no pude calcular la celda de ausencia (${(e && e.message) || e})`); }
  if (!r || r.decision !== 'skip') return no(`la celda de ausencia para este diff dice ${(r && r.decision) || 'otra cosa'} (${(r && r.reason) || 'sin motivo'}): no contesta «skip»`);
  return { codigo: 0, motivo: `${aus.reason}; ${r.reason}` };
}

/**
 * Las preguntas sin respuesta: `[{ sesion, kind, huella, ts }]`, la más vieja primero. `problemas` (opcional) recibe el
 * motivo si el registro no se puede leer; las consultas de abajo hacen lo mismo.
 */
function preguntasAbiertas({ estado, problemas }) {
  const abiertas = new Map();
  for (const j of renglones(estado, problemas)) {
    const clave = `${j.sesion}|${j.kind}`;
    if (j.name === 'review-ask') abiertas.set(clave, { sesion: j.sesion, kind: j.kind, huella: j.huella, ts: j.ts });
    else if (j.name === 'review-answer' && abiertas.has(clave)) abiertas.delete(clave);
  }
  return [...abiertas.values()].sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
}

/** La última respuesta (`review`, `skip` o `wait`) de la pregunta de una sesión sobre esa huella, o null. */
function respuestaDe({ estado, sesion, kind, huella, problemas }) {
  const r = renglones(estado, problemas).filter((j) => j.name === 'review-answer' && j.kind === kind && j.sesion === sesion && j.huella === huella);
  return r.length ? r[r.length - 1].choice : null;
}

/**
 * ¿Para este plan (su huella) se eligió seguir sin revisión? La última respuesta sobre esa huella manda; `destino` puede
 * ser varias sesiones (las de una corrida adoptada), y entonces manda la última de todas.
 */
function eligioSeguir({ estado, destino, huellaPlan, problemas }) {
  const destinos = [].concat(destino);
  const r = renglones(estado, problemas).filter((j) => j.name === 'review-answer' && j.kind === 'plan' && destinos.includes(j.sesion) && j.huella === huellaPlan);
  return r.length ? r[r.length - 1].choice === 'skip' : false;
}

/**
 * Los rechazos seguidos de la corrida, contados en los renglones `plan-review`: uno por huella de plan; un «aprobado»
 * (o con notas) pone la cuenta en cero; un «sin veredicto» no suma ni la pone en cero. Las de la propia sesión cuentan:
 * sin coordinadora son la única revisión, y el tope tiene que poder llegar al dueño igual.
 */
function rechazosSeguidos({ estado, destino, corrida, problemas }) {
  let huellas = new Set();
  for (const j of revisionesDe(estado, destino, corrida, problemas)) {
    if (APROBADOS.includes(j.veredicto)) huellas = new Set();
    else if (j.veredicto === 'rechazado' && j.huellaPlan) huellas.add(j.huellaPlan);
  }
  return huellas.size;
}

/**
 * El tope de rechazos seguidos: el mismo número que las vueltas de revisores del código. El `review.max_rounds` del
 * `.tycon/advisors.yaml` commiteado del repo manda; si no lo trae o no se puede leer, el de la organización.
 */
function topeDeRechazos(cfg, repo, marker = null, avisos = null) {
  // un valor del repo que no se usa se dice: en la consola de la sesión, o en `avisos` para el cuadro de la persona
  const decir = (m) => (Array.isArray(avisos) ? avisos.push(m) : process.stderr.write(`⚠️  ${m}\n`));
  // con modo de trabajo, el mismo orden que las vueltas de revisores (review-rounds.js topeSinMaquina): el repo, el tope
  // de «Revisar el plan» del modo, la organización y el de fábrica
  if (marker && marker.workMode) {
    const t = require('./review-rounds.js').topeSinMaquina({ repo, marker, paso: 'plan-review' });
    for (const p of t.problems || []) decir(p);
    return t.value;
  }
  if (repo) {
    try {
      const RR = require('./review-rounds.js');
      const v = RR.delYaml(require('./config-source.js').leerCommiteado(repo));
      const n = Number(v);
      if (v !== undefined && Number.isInteger(n) && n >= RR.MINIMO && n <= RR.MAXIMO) return n;
      if (v !== undefined) decir(`review.max_rounds de ${repo} vale «${String(v).slice(0, 40)}», que no es un número entre ${RR.MINIMO} y ${RR.MAXIMO}: vale el de la organización (${cfg.review.max_rounds}).`);
    } catch (e) {
      // sin el ajuste del repo vale el de la organización, el mismo que usan las vueltas del código; se dice, porque el
      // número del repo puede ser otro
      decir(`no pude leer review.max_rounds de ${repo} (${String((e && e.message) || e).split('\n')[0]}): vale el de la organización (${cfg.review.max_rounds}).`);
    }
  }
  return cfg.review.max_rounds;
}

/** Cuántos hallazgos sumaron los rechazos de la corrida (la N de «N hallazgos corregidos»). */
function hallazgosCorregidos({ estado, destino, corrida, problemas }) {
  return revisionesDe(estado, destino, corrida, problemas).filter((j) => j.veredicto === 'rechazado').reduce((s, j) => s + (Number(j.hallazgos) || 0), 0);
}

/**
 * La línea del cuadro de la firma con el resultado de la revisión de este plan, y las notas o hallazgos que la siguen.
 * `{ linea, detalle: [] }`.
 */
function lineaDelCuadro(o) {
  const r = lineaDelCuadroSola(o);
  // la historia cambió después de validarla y ninguna vuelta del plan la revalidó: quien firma lo ve, con el cambio
  try {
    const sr = require('./story-revalidation.js');
    const pr = sr.porRevalidar({ home: o.home || require('os').homedir(), storyPath: storyDe(o.marker), estado: o.estado });
    if (pr.aplica) {
      // en palabras, no con «-» y «+»: el cuadro le saca el guion a cada renglón y uno que se va se leería como afirmado
      const detalle = pr.cambios.flatMap((c) => [`cambió ${c.parte}:`, ...c.quitadas.map((l) => `se va: ${l}`), ...c.sumadas.map((l) => `llega: ${l}`)]);
      return { linea: `${r.linea}; la historia cambió después de validarla y ninguna vuelta del plan la revalidó (${pr.cambios.map((c) => c.parte).join('; ')})`,
        detalle: [...r.detalle, ...detalle] };
    }
  } catch (_) { /* sin poder saberlo, el cuadro dice lo de siempre */ }
  return r;
}

function lineaDelCuadroSola({ estado, destino, marker, config }) {
  const cfg = configUsada(config);
  const plan = planDe(marker);
  const huellaPlan = plan.texto ? sha(plan.texto) : null;
  const corrida = corridaDe(marker);
  // sin el registro no se sabe si se eligió seguir ni cuántas veces se rechazó: se dice, no se muestra «sin revisión»
  const sinRegistro = [];
  renglones(estado, sinRegistro);
  if (sinRegistro.length) return { linea: `${sinRegistro[0]}: no sé cómo quedó la revisión`, detalle: [] };
  const destinos = sesionesDeLaCorrida(destino, marker);
  if (huellaPlan && eligioSeguir({ estado, destino: destinos, huellaPlan })) return { linea: 'sin revisión (se eligió seguir)', detalle: [] };
  const deEsta = destinos.map((d) => ultimaDelDestino({ estado, destino: d })).filter((c) => c && c.veredicto && mismaCorrida(c.corrida, corrida))
    .sort((a, b) => Date.parse(b.hora) - Date.parse(a.hora))[0] || null;
  if (!deEsta) {
    const delicate = delicadaDe(marker, { story: storyDe(marker), repo: marker.repoPath, planText: plan.texto || '' });
    if (!delicate.value && cfg.plan_review.routine === 'never') return { linea: 'sin revisión (el perfil no revisa)', detalle: [] };
    return { linea: 'sin revisión (todavía no corrió sobre este plan)', detalle: [] };
  }
  if (!huellaPlan || deEsta.huellas.plan !== huellaPlan) return { linea: 'la revisión es de otra versión del plan', detalle: [] };
  // con su número de la historia, y arriba qué quedó resuelto y qué es nuevo desde la vuelta anterior
  const conv = textoDeConvergencia(deEsta.convergencia);
  const lista = (hs) => [...(conv ? [conv] : []), ...(hs || []).map((h) => `- ${h.numero ? `${h.numero} ` : ''}[${h.lente || '?'}] ${h.resumen}`)];
  if (deEsta.veredicto === 'sin-veredicto') return { linea: `no se pudo revisar: ${deEsta.motivo || 'el pase no midió todo'}`, detalle: [] };
  if (deEsta.veredicto === 'rechazado') {
    const n = rechazosSeguidos({ estado, destino: destinos, corrida });
    // un tope de rechazos mal escrito en el repo: la persona lo ve acá, no sólo la consola de la sesión
    const avisos = [];
    try { topeDeRechazos(cfg, marker.repoPath, marker, avisos); } catch (_) { /* sin el tope, el cuadro dice lo de siempre */ }
    return { linea: `revisado, rechazado ${n} ${n === 1 ? 'vez' : 'veces seguidas'}`, detalle: [...lista(deEsta.hallazgos), ...avisos.map((a) => `aviso: ${a}`)] };
  }
  const corregidos = hallazgosCorregidos({ estado, destino: destinos, corrida });
  const base = corregidos ? `revisado, ${corregidos} hallazgos corregidos` : 'revisado, sin hallazgos';
  // el plan cambió después de la revisión y un modelo juzgó que sólo responde a lo que pidió: quien firma ve lo agregado,
  // en palabras (el cuadro le saca el guion a cada renglón)
  const cambio = esObjeto(deEsta.cambio) ? deEsta.cambio : null;
  const conCambio = (r) => (!cambio ? r : {
    linea: `${r.linea}; el plan cambió después de la revisión y un modelo juzgó que sólo responde a lo que pidió (${(cambio.juez && cambio.juez.motivo) || 'sin motivo'})`,
    detalle: [...r.detalle, 'lo que cambió después de la revisión:', ...(cambio.quitadas || []).map((l) => `se va: ${l}`), ...(cambio.sumadas || []).map((l) => `llega: ${l}`)],
  });
  if (deEsta.veredicto === 'aprobado-con-notas') {
    const k = (deEsta.notas || []).length;
    return conCambio({ linea: `${base}; con ${k} ${k === 1 ? 'nota' : 'notas'} para implementar`, detalle: lista(deEsta.notas) });
  }
  return conCambio({ linea: base, detalle: [] });
}

/**
 * Lo que la aprobación del plan de una corrida mide ahora: su plan, su historia, su parte y si es delicada (risk-class,
 * `computeDelicate`). Con la historia ilegible, delicada. Lo usan `antesDeAprobar` y `planParaDelegar`: el desvío a la
 * coordinadora y owner-next miden igual que la firma.
 */
function medirElPlan(marker, { config } = {}) {
  const plan = planDe(marker);
  const storyFile = storyDe(marker);
  let storyTexto = null;
  try { storyTexto = fs.readFileSync(storyFile, 'utf8'); } catch (_) { storyTexto = null; }
  const parte = parteDe(marker, storyTexto);
  const delicate = delicadaDe(marker, { story: storyFile, repo: marker.repoPath, planText: plan.texto || '', batch: batchDe(parte) });
  const aprobador = module.exports.approverOf({ marker, storyFile: storyTexto == null ? null : storyFile,
    planText: plan.error ? null : (plan.texto || ''), batch: batchDe(parte), config, delicate });
  return { plan, storyFile, storyTexto, parte, delicate, aprobador };
}

// lo que ninguna casilla del modo ni una regla editada apaga: producción, borrar datos y cambiar quién ve qué
const SIEMPRE_UNA_PERSONA = Object.freeze(['produccion', 'base-de-datos', 'permisos']);
const unaPersona = (fuente, motivo, extra = {}) => ({ quien: 'persona', fuente, motivo, ...extra });

/**
 * ¿La organización deja que el plan de una historia delicada lo apruebe su revisión (`plan_review.delicate_approval:
 * review`)? Sin modo de trabajo, en cualquier máquina. Con modo, sólo en la nube de Claude, donde no hay una persona que
 * conteste, y en una historia sin pantalla: la maqueta la aprueba siempre una persona. De fábrica, con un valor malo en
 * cualquier clave de `plan_review` o sin poder leer la configuración, no: lo aprueba una persona. Como afloja, los valores
 * y sus problemas salen de una sola lectura, la del árbol de este arnés, igual que las listas de firmas: TYCON_GUIDES_DIR,
 * que un comando puede poner delante de sí mismo, ni la prende ni tapa lo que está mal escrito. Es el único lugar que lo
 * contesta: le preguntan quién aprueba el plan y el freno del cierre (batch-scope.js). Para el cierre, un plan delicado que
 * ya aprobó su revisión no vuelve a mirar la pantalla: si la historia la sumó después, igual se anota qué tocó el cambio, y
 * la maqueta se pide aparte.
 */
const delicadaPorSuRevision = (marker, opts) => claveDeLoDelicado(marker, { ...opts, alCerrar: true }).deja;

/** Lo mismo, con el porqué: `{ deja, ignorada }`. `ignorada` dice qué problema la anula cuando la organización la escribió. */
function claveDeLoDelicado(marker, { config, alCerrar = false } = {}) {
  const conModo = Boolean(marker && marker.workMode);
  if (conModo && !inClaudeCloud()) return { deja: false, ignorada: null };
  try {
    const { values, problems, raw = config } = config ? policy().normalize(config) : configDeLaOrganizacion({ arnes: RAIZ });
    const malos = problems.filter(esProblemaDelAprobador);
    if (malos.length) {
      const escrita = (raw && raw.plan_review && raw.plan_review.delicate_approval === 'review') || malos.some((p) => p.path === 'plan_review.delicate_approval');
      return { deja: false, ignorada: escrita ? `la configuración está mal escrita y plan_review.delicate_approval no se usó: ${malos[0].path} ${malos[0].message}` : null };
    }
    // la organización o la máquina que piden siempre una persona mandan sobre esta clave
    const deja = values.plan_review.delicate_approval === 'review' && values.plan_review.routine_approval === 'review';
    const ap = marker && marker.planApproval;
    if (!deja || !conModo || (alCerrar && ap && ap.mode === 'revision' && ap.delicada === true)) return { deja, ignorada: null };
    const p = pantallaDe(marker);
    return { deja: p.screen === false, ignorada: p.error ? `no pude saber si la historia cambia una pantalla (${p.error}) y plan_review.delicate_approval no se usó` : null };
  } catch (_) { return { deja: false, ignorada: null }; }
}

/**
 * ¿La sesión corre en la nube de Claude? Las dos cosas: su variable y Linux. La variable sola no alcanza: en una Mac o en
 * Windows la puede poner cualquier comando. `PLATFORM` la cambian sólo las pruebas, adentro del proceso.
 */
const inClaudeCloud = () => module.exports.PLATFORM === 'linux' && process.env.CLAUDE_CODE_REMOTE === 'true';

/**
 * ¿La historia de la corrida cambia una pantalla? `{ screen }`, o `{ error }` si no se puede saber. Es la misma detección con
 * que se pide la maqueta (mockup.js `screenStory`). Sin un encabezado que se reconozca (una marca invisible o un espacio en
 * su primer renglón alcanza), la detección no ve los archivos que declara y contesta que no: acá eso es no saber.
 */
function pantallaDe(marker) {
  try {
    const story = storyDe(marker);
    if (!story) return { error: 'la ejecución no dice cuál es' };
    const texto = fs.readFileSync(story, 'utf8');
    const encabezado = texto.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!encabezado) return { error: 'no reconozco su encabezado' };
    return { screen: require('./ui-signal.js').touchesUiParts(encabezado[1], texto, require('./evidence-config.js').discoverRepoRoot(story)) !== false };
  } catch (e) { return { error: String((e && e.code) || (e && e.message) || e).split('\n')[0] }; }
}

/** ¿El archivo existe y se puede leer? */
const seLee = (f) => { try { return Boolean(f) && fs.readFileSync(f) !== null; } catch (_) { return false; } };

/**
 * Quién aprueba el plan de la corrida de `marker`: `{ quien: 'persona' | 'revision', fuente, motivo }`. Es el único lugar
 * que lo decide; `preparar`, `antesDeAprobar`, `planParaDelegar` y `accionDelPlan` le preguntan a ella.
 *
 * Sin modo de trabajo: una historia delicada o que no se pudo medir (`delicada`), salvo que la organización la deje a su
 * revisión (`claveDeLoDelicado`); `plan_review.routine_approval: person` de la organización (`organizacion`) o de la
 * máquina (`maquina`), y si no la revisión. Con modo, el primero que aplica:
 *   0. el freno del cierre lo devolvió a una persona (el diff entero salió delicado) → persona (`cierre`)
 *      en la nube de Claude, con la organización que deja lo delicado a la revisión (`claveDeLoDelicado`) y la historia y el
 *      plan leídos → la revisión (`cloud`), pidan lo que pidan las reglas y el modo; si el modo no la trae, con `sumaRevision`
 *   1. una regla que pide el plan de una persona, o sin medir       → persona (`regla:<id>` o `no-medido`); si el modo no
 *      tiene «Revisar el plan», con `sumaRevision` ({ regla, nombre, archivo, por }): la regla le suma la revisión
 *      informativa, como hoy sin modos la trae toda historia delicada
 *   2. el modo no tiene «Revisar el plan»                          → persona (`sin-revisar-el-plan`)
 *   3. la casilla «lo aprueba una persona» prendida, o que falta    → persona (`modo`)
 *   4. `plan_review.routine_approval: person` de la organización     → persona (`organizacion`): manda sobre el modo
 *   5. TYCON_PLAN_ROUTINE_APPROVAL=person en la máquina             → persona (`maquina`)
 *   6. ninguna                                                      → la revisión (`modo`)
 * Producción, base de datos y permisos van a una persona aunque la regla diga otra cosa, salvo en `cloud`. Sin poder leer
 * la historia o el plan, una persona (`no-medido`): sin medir, nunca la revisión. `delicate` y `evaluar` evitan medir dos
 * veces y los inyectan las pruebas.
 */
function approverOf({ marker, storyFile = null, planText = null, batch, config, delicate = null, evaluar = null, log } = {}) {
  if (!marker || !marker.workMode) {
    let d = delicate;
    if (!d) {
      try { d = delicadaDe(marker, { story: storyFile || (marker ? storyDe(marker) : null), repo: marker && marker.repoPath, planText: planText || '', ...(batch ? { batch } : {}) }); } catch (e) {
        d = { value: true, reason: `no pude saber si es delicada (${String((e && e.message) || e).split('\n')[0]})` };
      }
    }
    const clave = d.value ? claveDeLoDelicado(marker, { config }) : { deja: false, ignorada: null };
    // la clave alcanza también a lo que no se pudo saber si es delicado (`no-pude-saber`): lo mira una persona antes de
    // publicarlo. Una historia o un plan que no se leen no son eso: no hay qué aprobar
    const leidos = planText != null && seLee(storyFile);
    const porSuRevision = clave.deja && leidos;
    if (d.value && !porSuRevision) {
      const porque = clave.ignorada || (clave.deja ? 'no pude leer la historia o el plan: no hay qué aprobar' : null);
      return unaPersona('delicada', `${d.reason || 'historia delicada'}${porque ? ` — ${porque}` : ''}`, porque ? { porque } : {});
    }
    const { values: cfg, raw } = delAprobador(config);
    if (cfg.plan_review.routine_approval !== 'review') {
      // la variable de la máquina sólo cuenta sin configuración inyectada: ahí la organización sola decía `review`
      return unaPersona(config || orgPidePersona(raw) ? 'organizacion' : 'maquina', PIDE_EL_CLICK(cfg));
    }
    if (porSuRevision) {
      return { quien: 'revision', fuente: 'organizacion',
        motivo: `plan delicado (${d.reason || 'historia delicada'}): la organización lo deja a la revisión automática (plan_review.delicate_approval: review)` };
    }
    return { quien: 'revision', fuente: 'organizacion', motivo: 'plan de rutina: lo aprueba el «aprobado» de la revisión automática' };
  }
  const wm = marker.workMode;
  // al guardar, el diff entero salió delicado y el plan volvió a una persona (batch-scope.js frenoDelCierre): la misma
  // revisión no lo vuelve a aprobar, y el paso no figura aprobado mientras el guardado espera ese click
  if (require('./batch-scope.js').planEsperaPersona(marker)) return unaPersona('cierre', 'el diff entero salió delicado al guardar y el plan volvió a una persona');
  // sin «Revisar el plan» en el modo, las reglas se miden igual: una que pide el plan de una persona le suma la revisión
  // informativa (`sumaRevision`), como hoy sin modos la trae toda historia delicada
  const sinRevision = sinRevisionDelModo(marker);
  if (planText == null || !storyFile) {
    if (sinRevision) return unaPersona('sin-revisar-el-plan', sinRevision);
    return unaPersona('no-medido', `no pude leer ${!storyFile ? 'la historia' : 'el plan'} de la corrida: sin medir, el plan lo aprueba una persona`);
  }
  const clave = claveDeLoDelicado(marker, { config });
  // si la opción está escrita y no se pudo usar, el motivo de siempre lo dice a quien espera; el pedido lleva el de siempre (`por`)
  const persona = (fuente, motivo, extra = {}) => unaPersona(fuente, clave.ignorada ? `${motivo} — ${clave.ignorada}` : motivo, clave.ignorada ? { ...extra, por: motivo } : extra);
  // el arnés instalado y la variable de la máquina también tienen que dejarlo, como sin modo: si piden una persona, sigue abajo
  if (clave.deja && seLee(storyFile) && !problemaDelAprobador(config) && delAprobador(config).values.plan_review.routine_approval === 'review') {
    const que = delicate && delicate.value ? `plan delicado (${delicate.reason || 'historia delicada'})` : 'plan de una historia sin pantalla';
    return { quien: 'revision', fuente: 'cloud',
      motivo: `${que}: en la nube, la organización lo deja a la revisión automática (plan_review.delicate_approval: review)`,
      ...(sinRevision ? { sumaRevision: { regla: null, texto: 'en la nube la suma la organización, y el modo no la trae' } } : {}) };
  }
  let res;
  try {
    res = (evaluar || require('./rule-check.js').evaluate)({ story: storyFile, repo: marker.repoPath, planText, batch, pasos: wm.pasos, modeId: wm.id });
  } catch (e) {
    const por = String((e && e.message) || e).split('\n')[0];
    return persona('no-medido', `no pude medir las reglas (${por}): el plan lo aprueba una persona`,
      sinRevision ? { sumaRevision: { regla: null, nombre: 'no medido', archivo: null, por: `no pude saber: ${por}` } } : {});
  }
  const deUna = ((res && res.hits) || []).filter((h) => !h.regla || SIEMPRE_UNA_PERSONA.includes(h.regla) || (h.adds || []).includes('human-plan'));
  if (deUna.length) {
    const h = deUna.find((x) => x.regla && SIEMPRE_UNA_PERSONA.includes(x.regla)) || deUna.find((x) => !x.regla) || deUna[0];
    // con varios archivos, el primero y cuántos más: el motivo va entero al renglón del pedido
    const suyos = [...new Set(deUna.filter((x) => x.regla === h.regla && x.archivo).map((x) => x.archivo))];
    const donde = suyos.length ? ` (${suyos[0]}${suyos.length > 1 ? ` y ${suyos.length - 1} más` : ''})` : '';
    const motivo = h.regla ? `lo exige la regla ${h.nombre || h.regla}${donde}`
      : `no medido (${String(h.por || '').replace(/^no pude saber: /, '')}): el plan lo aprueba una persona`;
    return persona(h.regla ? `regla:${h.regla}` : 'no-medido', motivo, { reglas: deUna.map((x) => x.regla),
      ...(sinRevision ? { sumaRevision: { regla: h.regla || null, nombre: h.nombre || h.regla || 'no medido', archivo: suyos[0] || null, por: h.por || null } } : {}) });
  }
  if (sinRevision) return persona('sin-revisar-el-plan', sinRevision);
  let porPersona;
  try { porPersona = require('./run-mode.js').checkOn(marker, 'by_person', log ? { log } : undefined); } catch (e) {
    return unaPersona('no-medido', `no pude leer la casilla «lo aprueba una persona» del modo (${String((e && e.message) || e).split('\n')[0]}): el plan lo aprueba una persona`);
  }
  if (porPersona !== false) return persona('modo', `el modo ${wm.nombre || wm.id} pide una persona`);
  // la organización que pide siempre una persona manda sobre el modo: con modo no se pide menos que hoy
  // si no se sabe qué pide (un valor mal escrito, el archivo que no se lee), tampoco: una persona
  let cfgOrg;
  let rota;
  try { rota = problemaDelAprobador(config); cfgOrg = delAprobador(config).values; } catch (e) { rota = String((e && e.message) || e).split('\n')[0]; }
  if (rota) return unaPersona('no-medido', `no pude saber si la organización pide una persona (${rota}): el plan lo aprueba una persona`);
  if (cfgOrg.plan_review.routine_approval !== 'review') return unaPersona('organizacion', PIDE_EL_CLICK(cfgOrg));
  if (process.env.TYCON_PLAN_ROUTINE_APPROVAL === 'person') return unaPersona('maquina', 'la máquina pide el click (TYCON_PLAN_ROUTINE_APPROVAL=person)');
  return { quien: 'revision', fuente: 'modo', motivo: `el modo ${wm.nombre || wm.id} lo deja a la revisión automática` };
}

/** `approverOf` medido con el marcador (el plan, la historia y la parte de la corrida). */
function aprobadorDe(marker, { config } = {}) {
  let m;
  try { m = medirElPlan(marker, { config }); } catch (e) { return unaPersona('no-medido', `no pude medir el plan (${String((e && e.message) || e).split('\n')[0]})`); }
  return m.aprobador;
}

/**
 * Lo que anota el renglón `plan-approval` de quién aprobó: la `fuente` de approverOf y, con una regla, su motivo. Si
 * aprobó otro que el que pedía approverOf (una persona aunque el modo dejaba la revisión, que siempre puede; o la revisión
 * lo que pedía una persona), lo dice así, no con el motivo de approverOf.
 */
function fuenteDeLoAprobado(ap, aprobo) {
  if (aprobo === 'persona' && ap.quien !== 'persona') return { fuente: ap.fuente === 'cloud' ? 'cloud' : 'persona-sin-esperar', por: null };
  if (aprobo === 'revision' && ap.quien !== 'revision') return { fuente: 'revision-sin-persona', por: ap.motivo || null };
  return { fuente: ap.fuente, por: /^regla:/.test(String(ap.fuente)) ? ap.por || ap.motivo || null : null };
}

/** Las miradas de «Revisar el plan» que corren en una corrida con modo (sus casillas, en el orden de PLAN_LENSES); sin modo, null. */
function miradasDelModo(marker, { log } = {}) {
  if (!marker || !marker.workMode) return null;
  const casillas = require('./run-facts.js').MODE_CHECKS.filter((c) => c.step === 'plan-review' && c.lens);
  const prendidas = new Set(casillas.filter((c) => require('./run-mode.js').checkOn(marker, c.id, log ? { log } : undefined) !== false).map((c) => c.lens));
  return policy().PLAN_LENSES.filter((l) => prendidas.has(l));
}

const PLAN_DE_UNA_PERSONA = 'el plan de una historia delicada lo aprueba una persona';

/**
 * ¿El plan de la sesión `destino` (o su maqueta, que se firma como el plan) puede ir a la coordinadora por delegación?
 * null si su historia es de rutina; `{ codigo: 2, motivo }` si es delicada o si no se puede saber (sin marcador, con el
 * marcador o el plan ilegibles, con la historia ilegible): entonces lo aprueba una persona, como en `antesDeAprobar`.
 * Lo preguntan el desvío y owner-next antes de ofrecerle la firma (scripts/lib/delegation-routing.js `deUnaPersona`).
 */
function planParaDelegar({ estado, destino } = {}) {
  const sinSaber = (por) => no(`${PLAN_DE_UNA_PERSONA}, y no sé si ésta lo es: ${por}`);
  if (!estado || !SESION.test(String(destino || ''))) return sinSaber('no sé de qué sesión es el plan');
  let marker;
  try { marker = marcadorDe(estado, String(destino)); } catch (e) { return sinSaber(e.message); }
  if (!marker || marker.storyId == null) return sinSaber(`la sesión ${destino} no tiene una ejecución abierta`);
  let m;
  try { m = medirElPlan(marker); } catch (e) { return sinSaber(`no pude medir su historia (${e.message})`); }
  if (m.plan.error) return sinSaber(`no pude leer su plan (${m.plan.error})`);
  // sin modo, como siempre: sólo la delicada no va a la coordinadora (la rutina con `person` la frena antesDeAprobar);
  // con modo, todo lo que approverOf manda a una persona, con su motivo
  if (!marker.workMode && m.aprobador.porque) return no(`el plan lo aprueba una persona: ${m.aprobador.porque}`);
  if (!marker.workMode) return m.aprobador.fuente === 'delicada' ? no(`${PLAN_DE_UNA_PERSONA} (${m.aprobador.motivo})`) : null;
  return m.aprobador.quien === 'persona' ? no(`el plan lo aprueba una persona: ${m.aprobador.motivo}`) : null;
}

/**
 * Las condiciones de la aprobación del plan sin persona (la delegación, la firma de trámite, «hecho y avisado», la
 * revisión de la propia sesión): `{ codigo: 2, motivo }` para no firmar (el pedido no se gasta), o
 * `{ codigo: 0, via: 'revision', constancia }`. Primero si el plan lo aprueba una persona (approverOf): entonces no, liste
 * lo que liste `approvals`; después si el perfil deja que la coordinadora apruebe, y la constancia. Todo se vuelve a calcular ahora: el
 * plan, la story y si es delicada. `delegacion(o)` (opcional) mira la delegación del perfil; sin ella, la miró antes el
 * freno de la firma.
 */
function antesDeAprobar({ estado, firmante, destino, marker, config, delegacion, home }) {
  const { plan, storyTexto, parte, delicate, aprobador } = medirElPlan(marker, { config });
  // un plan que aprueba una persona (approverOf), con su click o su «aprobado» (o en su terminal): ni la revisión de la
  // propia sesión, ni la coordinadora por delegación, ni el arnés como trámite. El perfil no lo cambia:
  // `plan-approval:delicada` en approvals.delegated_signing no lo vuelve trámite ni lo delega
  if (aprobador.quien === 'persona') {
    // lo que frena no es que sea delicado: no hay qué aprobar, o la configuración está mal escrita
    if (aprobador.porque) return no(`${aprobador.porque}: ${ESPERA}`);
    if (aprobador.fuente === 'delicada') return no(`plan delicado (nivel 2): lo aprueba el dev con su click o su «aprobado», no la revisión ni la delegación (${aprobador.motivo})`);
    if (aprobador.fuente === 'organizacion' || (aprobador.fuente === 'maquina' && !marker.workMode)) return no(`${aprobador.motivo}: ${ESPERA}`);
    return no(`el plan lo aprueba una persona: ${aprobador.motivo}`);
  }
  const malEscrita = problemaDelAprobador(config);
  if (malEscrita) return no(`la configuración de quién aprueba tiene un problema (${malEscrita}): ${ESPERA}`);
  if (delegacion) {
    let d;
    try { d = delegacion({ firma: 'plan-approval', sesion: firmante, destino, home, estado }); } catch (e) { d = { ok: false, motivo: e.message }; }
    if (!d || !d.ok) return no(`el perfil no delega la aprobación del plan (${(d && d.motivo) || 'sin respuesta'}): ${ESPERA}`);
  }
  // la constancia de esta corrida: la de la sesión de ahora o, en una corrida adoptada, la de la anterior. Si ninguna es
  // de esta corrida, la primera que se lee dice por qué no
  const destinos = sesionesDeLaCorrida(destino, marker);
  const hoyCorrida = corridaDe(marker);
  const leidas = destinos.map((d) => ({ d, r: leerConstancia({ estado, lanza: firmante, destino: d }) }));
  const deEsta = leidas.find((x) => x.r.ok && x.r.constancia.corrida && mismaCorrida(x.r.constancia.corrida, hoyCorrida));
  const elegida = deEsta || leidas.find((x) => x.r.ok || !x.r.ausente) || leidas[0];
  const r = elegida.r;
  const deQuien = elegida.d;
  if (!r.ok && r.ausente) return no(`no hay una revisión automática de este plan lanzada por esta sesión (marker.js plan-review${firmante === destino ? '' : ` --for-session ${destino}`}): ${ESPERA}`);
  if (!r.ok) return no(`la constancia de la revisión no se puede leer (${r.motivo}): ${ESPERA}`);
  const c = r.constancia;
  if (c.informativa === true) return no(`la revisión es informativa (la lanzó la propia sesión cuando no podía firmar): sólo informa: ${ESPERA}`);
  if (c.lanzo !== firmante || c.destino !== deQuien) return no(`la revisión la lanzó otra sesión (${c.lanzo}), no la que firma: ${ESPERA}`);
  const sinRegistro = [];
  if (!tieneRenglon(estado, firmante, deQuien, r.texto, sinRegistro)) return no(`${sinRegistro[0] || 'la constancia de la revisión no tiene su renglón en gates.log'}: ${ESPERA}`);
  const hoy = corridaDe(marker);
  if (c.storyId !== hoy.storyId || c.corrida.storyId !== hoy.storyId || c.corrida.startedAt !== hoy.startedAt) return no(`la revisión es de otra corrida (${c.corrida.storyId}, ${c.corrida.startedAt}): ${ESPERA}`);
  if (!plan.texto || sha(plan.texto) !== c.huellas.plan) return no(`el plan cambió después de la revisión: ${ESPERA}`);
  if (!mismaHistoria(storyTexto, c.huellas)) return no(`la story cambió después de la revisión en lo que define la construcción: ${ESPERA}`);
  // con lo delicado en manos de la revisión da igual si lo era al revisarse: el plan y la historia son los mismos
  if (c.delicate.value !== delicate.value && !delicadaPorSuRevision(marker, { config })) return no(`la story era delicada cuando se revisó y ya no lo es: ${ESPERA}`);
  // la coordinadora aprueba lo que se revisó: la misma parte, igual de válida y con la misma lista
  if (!mismaParte(c.parte, parte)) return no(`la parte o su lista cambiaron desde la revisión (${c.parte ? c.parte.nombre : 'sin parte'} → ${parte ? parte.nombre : 'sin parte'}): ${ESPERA}`);
  if (eligioSeguir({ estado, destino: destinos, huellaPlan: c.huellas.plan })) return no(`para este plan se eligió seguir sin revisión: lo firma una persona`);
  if (!APROBADOS.includes(c.veredicto)) return no(`${ESPERA} (la revisión dijo ${c.veredicto})`);
  return { codigo: 0, via: 'revision', constancia: c };
}

// En la aprobación por la revisión (la delegación, la firma de trámite), `--approved` sólo dice que es la revisión: el
// texto de la aprobación lo arma el arnés con quién lanzó la revisión y su veredicto. Un texto propio podría atribuir
// una firma que nadie dio («firma del dueño con el cuadro»), y la constancia lo guardaría como cierto.
const PALABRA_DE_LA_REVISION = /^(?:la\s+)?revisi[oó]n$/i;

/** null si el `--approved` de una aprobación por la revisión es la palabra «revisión» (o falta); si no, el motivo. */
function textoPropioPorLaRevision(dado) {
  if (dado == null || PALABRA_DE_LA_REVISION.test(String(dado).trim())) return null;
  return 'en la aprobación por la revisión el texto lo arma el arnés (quién lanzó la revisión y su veredicto): '
    + `cerrá con --approved revisión, sin «${String(dado).replace(/\s+/g, ' ').slice(0, 80)}»`;
}

/** El texto de una aprobación por la revisión, armado por el arnés con su constancia. */
function textoDeLaAprobacion(c) {
  return `revisión ${c.id} ${c.veredicto} (${c.modelo}), lanzada por la sesión ${c.lanzo}${c.cambio ? ', con un cambio posterior al plan que un modelo juzgó que sólo responde a lo que pidió' : ''}`;
}

/**
 * ¿La última revisión CON VEREDICTO de esta corrida, de cualquier sesión, está en rechazo, y la historia es delicada?
 * `{ codigo: 2, motivo }` para no aprobar, por ninguna vía: un plan delicado no se aprueba con su revisión en contra.
 * null si no. Se lee de gates.log, que no se pisa: ni cambiar el plan después del rechazo ni anotar encima una revisión
 * sin veredicto lo destapan; lo destapa una revisión aprobada posterior.
 */
function revisionEnContra({ estado, destino, marker }) {
  const plan = planDe(marker);
  const problemas = [];
  // en una corrida adoptada, el rechazo de la sesión anterior cuenta como su aprobación
  const conVeredicto = revisionesDe(estado, sesionesDeLaCorrida(destino, marker), corridaDe(marker), problemas)
    .filter((j) => j.veredicto === 'rechazado' || APROBADOS.includes(j.veredicto));
  const u = conVeredicto[conVeredicto.length - 1];
  // con el registro ilegible no se sabe si hay una revisión en contra: cuenta como si la hubiera
  if (!problemas.length && (!u || u.veredicto !== 'rechazado')) return null;
  const storyFile = storyDe(marker);
  let storyTexto = null;
  try { storyTexto = fs.readFileSync(storyFile, 'utf8'); } catch (_) { storyTexto = null; }
  // sin poder saber si es delicada, cuenta como delicada
  let delicada;
  try {
    delicada = delicadaDe(marker, { story: storyFile, repo: marker.repoPath, planText: plan.texto || '', batch: batchDe(parteDe(marker, storyTexto)) }).value !== false;
  } catch (_) { delicada = true; }
  if (!delicada) return null;
  if (problemas.length) return no(`plan delicado y no pude leer sus revisiones (${problemas[0]}): no sé si alguna está en contra`);
  return { ...no(`plan delicado con su última revisión (${u.ts || 'sin fecha'}) en rechazo: un plan delicado no se aprueba con la revisión en contra. `
    + 'Corregí el plan con lo que encontró la revisión y lanzala de nuevo: la aprueba una revisión aprobada posterior'),
  revision: { ts: u.ts || null, veredicto: u.veredicto, sesion: u.sesion || null } };
}

/**
 * El control previo mínimo de una firma de rutina que el perfil puede delegar y no tiene uno propio (eximir de la
 * comparación con main, preparar la prueba con navegador, cerrar una ejecución que la partición dejó sin objeto): la
 * historia del destino no es delicada. null para firmar, o `{ codigo: 2, motivo }`. La historia y su repo salen del
 * marcador, o de `story` y `repo` (sin marcador); con el marcador, también su plan y su tanda, como `antesDeAprobar`.
 * Si no se puede saber, cuenta como delicada.
 */
function rutinaParaDelegar({ marker = null, story = null, repo = null } = {}) {
  const storyFile = story || (marker ? storyDe(marker) : null);
  if (!storyFile) return no('historia delicada o sin saber: la firma no dice de qué historia es, y sin persona no sale');
  let planTexto = '';
  let batch;
  if (marker && marker.storyId != null) {
    let plan;
    try { plan = planDe(marker); } catch (e) { plan = { error: e.message }; }
    if (plan.error) return no(`historia delicada o sin saber: no pude leer su plan (${plan.error}), y sin persona no sale`);
    planTexto = plan.texto || '';
    let storyTexto;
    try { storyTexto = fs.readFileSync(storyFile, 'utf8'); } catch (e) {
      return no(`historia delicada o sin saber: no pude leer la historia (${e.code || e.message}), y sin persona no sale`);
    }
    batch = batchDe(parteDe(marker, storyTexto));
  }
  const delicate = delicadaDe(marker, { story: storyFile, repo: repo || (marker && marker.repoPath) || undefined, planText: planTexto, batch });
  return delicate.value ? no(`historia delicada (nivel 2): por delegación no se firma; la firma una persona (${delicate.reason})`) : null;
}

/**
 * `rutinaParaDelegar` medido con el marcador de la sesión `destino`, como lo corre marker.js al eximir de la comparación
 * con main por delegación. El freno lo pregunta antes de desviarle esa firma a la coordinadora: con la historia delicada,
 * marker.js la niega y el dueño se quedaba sin renglón en su lista (T-542). null para delegar, o `{ codigo: 2, motivo }`;
 * sin poder leer el marcador, cuenta como delicada.
 */
function rutinaDelDestino({ estado, destino } = {}) {
  if (!estado || !SESION.test(String(destino || ''))) return no('historia delicada o sin saber: no sé de qué sesión es la firma, y sin persona no sale');
  let marker;
  try { marker = marcadorDe(estado, String(destino)); } catch (e) { return no(`historia delicada o sin saber: ${e.message}, y sin persona no sale`); }
  return rutinaParaDelegar({ marker });
}

/**
 * Lo que la aprobación del plan comprueba con el pedido sin gastar: sólo por delegación; la ventana y la terminal, no.
 * La aprobación sin click de la propia sesión no pasa por acá: `complete-step approve-plan` llama a `antesDeAprobar`
 * directo, con la propia sesión como firmante y destino.
 */
function antesDelPlan({ via, ...o }) {
  return via === 'delegacion' ? antesDeAprobar(o) : null;
}

/**
 * Qué toca con la revisión del plan de una sesión, al cerrar el plan (`next` en «Aprobar el plan»): `{ decision,
 * approves, reason, comando?, estado }`. `decision` sale de la matriz; si toca revisar y este plan no tiene revisión, el
 * comando para lanzarla (la coordinadora, si la hay; si no, la propia sesión), y también si la revisión de esta corrida
 * es de otra versión del plan. `ahora` y `config` se inyectan en las pruebas.
 */
function accionDelPlan({ estado, sesion, marker, config, home, ahora = Date.now() }) {
  const cfg = configUsada(config);
  const P = policy();
  const plan = planDe(marker);
  if (!plan.texto || !plan.texto.trim()) return { decision: null, reason: 'todavía no hay plan escrito' };
  const huellaPlan = sha(plan.texto);
  let storyTexto = '';
  try { storyTexto = fs.readFileSync(storyDe(marker), 'utf8'); } catch (_) { storyTexto = ''; }
  const delicate = delicadaDe(marker, { story: storyDe(marker), repo: marker.repoPath, planText: plan.texto, batch: batchDe(parteDe(marker, storyTexto)) });
  const aprobador = module.exports.approverOf({ marker, storyFile: storyTexto ? storyDe(marker) : null, planText: plan.texto,
    batch: batchDe(parteDe(marker, storyTexto)), config, delicate });
  // un modo sin «Revisar el plan» no la lanza ni la pregunta, salvo la que suma una regla: ésa decide como una historia
  // delicada de hoy, sin modos
  const sinRevision = sinRevisionDelModo(marker);
  if (sinRevision && !aprobador.sumaRevision) {
    return { decision: 'skip', approves: 'owner', asker: 'session', reason: sinRevision, delicate: delicate.value, huellaPlan, aprobador };
  }
  const delicada = delicate.value || Boolean(aprobador.sumaRevision);
  // lo que no se pudo leer se decide del lado conservador (sin coordinadora, dueño presente) y se dice en el motivo
  const avisos = [];
  // la coordinadora cuenta sólo si atiende: viva y tomando el pedido a tiempo (si no, la sesión no queda esperándola)
  const atiende = coordinadoraQueAtiende({ estado, home, sesion, huellaPlan, corrida: corridaDe(marker), minutos: cfg.plan_review.coordinator_wait_minutes, ahora, avisos });
  const hayCoordinadora = !!atiende.coordinadora;
  let marca = null;
  try {
    const leida = require(path.join(RAIZ, 'scripts', 'lib', 'owner-away.js')).get({ estado, home, ahora });
    marca = leida.mark;
    if (leida.problem) avisos.push(`${leida.problem}: la persona cuenta como presente`);
  } catch (e) { avisos.push(`no pude leer la marca de ausente (${e.message}): la persona cuenta como presente`); }
  const sinRegistro = [];
  const pregunta = preguntasAbiertas({ estado, problemas: sinRegistro }).find((p) => p.sesion === sesion && p.kind === 'plan' && p.huella === huellaPlan);
  const away = P.ownerAway({ mark: marca, askedAt: pregunta ? Date.parse(pregunta.ts) : null, now: ahora, minutes: cfg.plan_review.owner_away_minutes });
  const r = P.planReview({ delicate: delicada, coordinator: hayCoordinadora, ownerAway: away.away, config: cfg, persona: aprobador.quien === 'persona' });
  const out = { ...r, delicate: delicada, ownerAway: away, huellaPlan, aprobador };
  if (atiende.motivo) { out.reason = `${out.reason}; ${atiende.motivo}`; out.sinCoordinadora = atiende.motivo; }
  if (sinRegistro.length) avisos.push(sinRegistro[0]);
  if (avisos.length) { out.reason = `${out.reason} (${avisos.join('; ')})`; out.problems = avisos; }
  // sin el registro no se sabe si se eligió seguir ni se cuentan los rechazos o los cambios del plan, que son los topes
  // que llevan el caso al dueño: llega al dueño ahora, sin relanzar
  if (sinRegistro.length) return { ...out, corrio: null, alDueno: { llega: true, motivo: `${sinRegistro[0]}: lo decide una persona` } };
  // en una corrida adoptada cuentan también la revisión, los rechazos y la elección de seguir de la sesión anterior
  const destinos = sesionesDeLaCorrida(sesion, marker);
  // las dos sesiones juntas: manda la última respuesta, no cualquier «seguir» de una de ellas
  if (eligioSeguir({ estado, destino: destinos, huellaPlan })) return { ...out, corrio: false, decision: 'skip', reason: 'se eligió seguir sin revisión para este plan' };
  const c = ultimaDeLaCorrida({ estado, destinos, corrida: corridaDe(marker) }) || ultimaDelDestino({ estado, destino: sesion });
  // con coordinadora, una informativa no tapa la revisión que ella tiene que lanzar; la de la propia sesión que puede
  // firmar (rutina con `review`) sí cuenta: aprueba en los dos casos
  const informativa = !!c && c.informativa === true;
  const revisado = c && c.huellas && c.huellas.plan === huellaPlan && mismaCorrida(c.corrida, corridaDe(marker))
    && !(hayCoordinadora && informativa && r.approves === 'coordinator');
  // `corrio`: si una revisión corrió sobre este plan (el pedido lo dice cuando la sumó una regla); null si no se sabe
  out.corrio = Boolean(revisado);
  if (revisado && c.veredicto === 'rechazado') {
    // rechazado: la sesión corrige y vuelve a cerrar el plan; llega al dueño con O5 en sí o al tope de rechazos seguidos
    const n = rechazosSeguidos({ estado, destino: destinos, corrida: corridaDe(marker) });
    // el mismo tope que las vueltas de revisores del código: el repo manda sobre la organización
    const tope = topeDeRechazos(cfg, marker.repoPath, marker);
    // a la 3.ª vuelta con hallazgos nuevos, el plan no converge: llega a una persona con la propuesta de partir la historia
    const partir = !!(c.convergencia && c.convergencia.partir);
    const llega = cfg.plan_review.rejected_reaches_owner || n >= tope || partir;
    const motivo = partir ? textoDeConvergencia(c.convergencia)
      : cfg.plan_review.rejected_reaches_owner ? 'el perfil manda los rechazos a una persona (plan_review.rejected_reaches_owner: true)'
      : n >= tope ? `rechazado ${n} ${n === 1 ? 'vez' : 'veces seguidas'}, el tope es ${tope} (review.max_rounds): decide una persona, partir la historia o firmar una vuelta extra`
        : `rechazado ${n} de ${tope} (review.max_rounds): corregí el plan y volvé a cerrarlo`;
    return { ...out, revisado: c.veredicto, rechazos: n, alDueno: { llega, motivo }, ...(partir ? { partir: true } : {}) };
  }
  if (revisado && c.veredicto !== 'sin-veredicto') return { ...out, revisado: c.veredicto };
  // sin veredicto sobre este mismo plan porque cambió la historia mientras corría: se relanza como un plan cambiado
  const deUnCambio = revisado && esCambio(c.motivo);
  // sin veredicto sobre este mismo plan: llega al dueño con el motivo
  if (revisado && !deUnCambio) return { ...out, revisado: c.veredicto, alDueno: { llega: true, motivo: `no se pudo revisar: ${c.motivo || 'el pase no midió todo'}` } };
  // ya se revisó otra versión del plan en esta corrida: se vuelve a lanzar sobre el plan cerrado, sin volver a preguntar
  const deOtraVersion = !!(c && c.huellas && c.huellas.plan !== huellaPlan && mismaCorrida(c.corrida, corridaDe(marker)) && c.veredicto);
  if (r.decision === 'run' || ((deOtraVersion || deUnCambio) && r.decision === 'ask')) {
    // el plan cambió mientras corría: se reintenta una sola vez sobre el plan cerrado; la segunda llega al dueño
    const deCambio = revisionesDe(estado, destinos, corridaDe(marker)).filter((j) => esCambio(j.motivo));
    const cambios = deCambio.length;
    if (cambios >= 2) return { ...out, alDueno: { llega: true, motivo: `no se pudo revisar: ${deCambio[deCambio.length - 1].motivo}, dos veces` } };
    out.comando = hayCoordinadora ? `marker.js plan-review --for-session ${sesion}` : 'marker.js plan-review';
    out.lanza = hayCoordinadora ? 'coordinator' : 'session';
    // le toca lanzar a la coordinadora: desde ahora corren sus minutos para tomarlo
    if (hayCoordinadora && !atiende.pedido) {
      try { anotarPedido({ estado, a: atiende.coordinadora, destino: sesion, huellaPlan, corrida: corridaDe(marker), tras: atiende.tras || null, ahora }); } catch (e) {
        out.problems = [...(out.problems || []), `no pude anotar el pedido a la coordinadora (${e.code || e.message}): si no lo toma, la sesión sigue esperándola`];
      }
    }
    if (cambios === 1) out.reintento = true;
    const v = cuartaVuelta({ estado, destino: sesion, marker });
    if (v.falta) {
      out.cuartaVuelta = { vueltas: v.vueltas };
      out.comando = 'marker.js review-ask --kind plan';
      out.alDueno = { llega: true, motivo: v.vueltas === null ? `no pude leer el registro de vueltas (${v.motivo}): lo decide una persona` : `ya van ${v.vueltas} vueltas de la revisión del plan de esta historia: la próxima la decide una persona` };
    }
  } else if (r.decision === 'ask' && !pregunta) {
    out.comando = 'marker.js review-ask --kind plan';
  }
  return out;
}

/** La ruta donde el corredor deja el resultado de la revisión que preparó `lanza` sobre `destino` (el `--out` del comando). */
const rutaResultado = (estado, lanza, destino) => path.join(carpetaDe(estado, lanza), `${destino}.resultado.json`);

// Cada revisión deja su resultado con fecha, en `resultados/`: el corredor escribe siempre en la ruta fija, y la siguiente
// revisión de la misma sesión lo pisaba. La fecha es la del archivo y la huella de su texto evita guardar dos veces el mismo.
const carpetaResultados = (estado, lanza) => path.join(carpetaDe(estado, lanza), 'resultados');

/** Los resultados guardados de las revisiones de `lanza` sobre `destino`, del más viejo al más nuevo. */
function resultadosGuardados(estado, lanza, destino) {
  let archivos;
  try { archivos = fs.readdirSync(carpetaResultados(estado, lanza)); } catch (_) { return []; }
  return archivos.filter((f) => f.startsWith(`${destino}.`) && f.endsWith('.resultado.json')).sort().map((f) => path.join(carpetaResultados(estado, lanza), f));
}

/**
 * Guarda con fecha el resultado de la ruta fija, si hay uno y no está guardado; devuelve su ruta guardada o null. Lo
 * llaman la preparación (antes de que el corredor lo pise) y la anotación.
 */
function guardarResultado(estado, lanza, destino) {
  const fijo = rutaResultado(estado, lanza, destino);
  let texto;
  let cuando;
  try { texto = fs.readFileSync(fijo, 'utf8'); cuando = fs.statSync(fijo).mtime; } catch (_) { return null; }
  const huella = sha(texto).slice(0, 8);
  const ya = resultadosGuardados(estado, lanza, destino).find((f) => f.endsWith(`.${huella}.resultado.json`));
  if (ya) return ya;
  const fecha = cuando.toISOString().replace(/:/g, '-').replace(/\.\d+Z$/, 'Z');
  const destinoArchivo = path.join(carpetaResultados(estado, lanza), `${destino}.${fecha}.${huella}.resultado.json`);
  fs.mkdirSync(carpetaResultados(estado, lanza), { recursive: true });
  escribirDeUnaVez(destinoArchivo, texto);
  return destinoArchivo;
}

/**
 * La ruta donde el corredor deja, al momento, lo que lleva gastado la revisión de `lanza` sobre `destino`: queda aunque la
 * revisión se corte (workflow-lite.js, `usoDe`).
 */
const rutaUso = (estado, lanza, destino) => path.join(carpetaDe(estado, lanza), `${destino}.resultado.uso.json`);

/** El consumo al momento de la última revisión, o null si no hay uno legible. */
function usoDe(estado, lanza, destino) {
  try { return JSON.parse(fs.readFileSync(rutaUso(estado, lanza, destino), 'utf8')); } catch (_) { return null; }
}

/**
 * Guarda con fecha el consumo al momento, si hay uno y no está guardado; devuelve su ruta guardada o null. Va junto a los
 * resultados, terminado en `.uso.json`: la revisión siguiente lo pisa, y una cortada no tiene otro lugar donde quede.
 */
function guardarUso(estado, lanza, destino) {
  const fijo = rutaUso(estado, lanza, destino);
  let texto;
  let cuando;
  try { texto = fs.readFileSync(fijo, 'utf8'); cuando = fs.statSync(fijo).mtime; } catch (_) { return null; }
  const huella = sha(texto).slice(0, 8);
  let archivos = [];
  try { archivos = fs.readdirSync(carpetaResultados(estado, lanza)); } catch (_) { archivos = []; }
  const ya = archivos.find((f) => f.startsWith(`${destino}.`) && f.endsWith(`.${huella}.uso.json`));
  if (ya) return path.join(carpetaResultados(estado, lanza), ya);
  const fecha = cuando.toISOString().replace(/:/g, '-').replace(/\.\d+Z$/, 'Z');
  const destinoArchivo = path.join(carpetaResultados(estado, lanza), `${destino}.${fecha}.${huella}.uso.json`);
  fs.mkdirSync(carpetaResultados(estado, lanza), { recursive: true });
  escribirDeUnaVez(destinoArchivo, texto);
  return destinoArchivo;
}

module.exports = {
  pideLaFirmaDeLaVuelta,
  modeloDeLaRevision,
  rutaResultado, resultadosGuardados, guardarResultado, rutaUso, guardarUso, configUsada, CARPETA, VEREDICTOS, APROBADOS, KINDS, CHOICES, configDeLaOrganizacion, veredictoDe, comandoLite, preparar, anotar, leerConstancia,
  ultimaDelDestino, antesDeAprobar, planParaDelegar, rutinaParaDelegar, rutinaDelDestino, antesDelPlan, planDe, rutaConstancia, anotarPregunta, anotarRespuesta, skipPorElPerfil, preguntasAbiertas,
  eligioSeguir, respuestaDe, rechazosSeguidos, hallazgosCorregidos, lineaDelCuadro, accionDelPlan, coordinadoraQueAtiende, anotarPedido, pedidosA, estadoDelPedido, revisionEnCurso, PEDIDO, huellaDe, designadaDeVerdad, sha,
  tieneRenglon, sesionesDeLaCorrida, ultimaDeLaCorrida, mismaCorrida, corridaDe, parteDe, problemaDelAprobador, textoPropioPorLaRevision, textoDeLaAprobacion, revisionEnContra, esProblemaDelAprobador, revisionesViejas, textoDeConstruccion, huellaDeConstruccion, cuartaVuelta, VUELTAS_SIN_PREGUNTAR,
  textoDeConvergencia, previosDe, VUELTA_PARA_PARTIR, vueltaParaPartir, partirDe, sinRevisionDelModo,
  approverOf, aprobadorDe, delicadaPorSuRevision, fuenteDeLoAprobado, miradasDelModo, SIEMPRE_UNA_PERSONA, PLATFORM: process.platform,
  cambioQueSoloResponde, juezPorElCorredor, cambioDelPlan, GUION_DEL_JUEZ,
  missingPlan, approvedPlanChange, approvalWithoutPrint, approvedPlanNotice, voidsPlanApproval, reopenPlanApproval,
};

// el tope de rechazos, para sus pruebas (start-silences.test.js)
module.exports.topeDeRechazos = topeDeRechazos;
