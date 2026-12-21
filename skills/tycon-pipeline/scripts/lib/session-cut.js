'use strict';
/**
 * session-cut.js — cortar la sesión en los dos puntos de control de una ejecución («Aprobar el plan» y «Hallazgos»).
 *
 * Esos dos pasos esperan a una persona, y la espera puede durar horas: seguir en la misma sesión arrastra la
 * conversación entera a cada turno que viene. Con la clave `pipeline.cut_session` en `on`, `next` ofrece cortar; la
 * sesión corre `marker.js cut`, que deja un registro en `<estado>/cuts/<sesión>.json`; y al arrancar la sesión nueva
 * (tras /clear o abriendo otra), el gancho `pipeline-cut-notice.js` le dice qué ejecución adoptar y qué releer.
 *
 * No se corta con algo en vuelo, porque la sesión nueva no lo vería volver: un revisor sin su informe, el pase
 * adversarial sin resultado, la revisión del plan pedida o en curso, o un turno de tarea pesada de esta sesión. Lo
 * que no se puede leer no deja cortar.
 *
 *   puedeCortar(hechos)       → { ok: true, paso } | { ok: false, motivo }; los hechos los arma `hechos()`.
 *   evaluar({ ... })          → lo que suma `next`: `{}` con la clave apagada, `{ cut }` o `{ cut_aviso }`.
 *   escribirRegistro / registros / vigencia / borrarRegistro → el registro del corte.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const CD = require('./resume-state.js');
const { nativeRecord } = require('./path-resolver.js');

const SCRIPTS = path.resolve(__dirname, '..');
const RAIZ = path.resolve(SCRIPTS, '..', '..', '..');
const SKILL_DIR = path.resolve(SCRIPTS, '..');
// una revisión tomada que no anotó su resultado en este tiempo murió: el triple de lo que tarda una revisión
const TOMADO_VENCE_MIN = 120;
// un corte que nadie retomó en un día ya no vale: la ejecución se retoma a mano
const VIGENCIA_H = 24;
const CARPETA = 'cuts';
const NOMBRE_DEL_PASO = Object.freeze({ 'approve-plan': 'Aprobar el plan', findings: 'Hallazgos' });
const ARCHIVO_DEL_PASO = Object.freeze({ 'approve-plan': 'steps/step-04-approve-plan.md', findings: 'steps/step-09-findings.md' });

const seguro = (s) => String(s).replace(/[/\\]/g, '_');
// la ruta como se copia en cualquier consola: en Windows con `/` (el bash de Git lee la `\` como escape) y con comillas
// si hacen falta (portable-tools.js)
const comandoDe = (script, args) => `node ${require('./portable-tools.js').consolePath(path.join(SCRIPTS, script))} ${args}`;
const comandoDeCorte = () => comandoDe('marker.js', 'cut');
const estadoPorDefecto = (home) => require('./state-dir.js').stateDir(home);

/** La clave `pipeline.cut_session`: `{ value: 'off'|'on', origin }`. Un valor que el lector rechazó cuenta como `off`. */
function claveDeCorte({ home = os.homedir(), env = process.env, arnes } = {}) {
  const TC = require(path.join(RAIZ, 'scripts', 'lib', 'tycon-config.js'));
  const r = TC.pipelineDe(TC.cargar({ home, env, ...(arnes ? { arnes } : {}) })).cut_session;
  return { value: r.value === 'on' ? 'on' : 'off', origin: r.origin };
}

/**
 * En qué está la revisión del plan de esta corrida: `{ estado: 'en-vuelo' | 'ninguna' }`. Un pedido a la coordinadora
 * esperando o tomado está en vuelo; resuelto o vencido, no. Una revisión tomada (por la coordinadora o por la propia
 * sesión) vence a los `TOMADO_VENCE_MIN` de su hora: la del pedido en la carpeta de la coordinadora (`horaPedido`), la de
 * la propia en la de la sesión (`horaPropia`). Una hora ilegible no la vence. Un pedido vencido no tapa la revisión
 * propia: se mira igual.
 */
function estadoDeLaRevision({ designada, propia, pedido, horaPedido, horaPropia, horaPendiente, ahora = Date.now() } = {}) {
  const tomadaViva = (h) => !(Number.isFinite(h) && ahora - h > TOMADO_VENCE_MIN * 60000);
  const hPedido = horaPedido === undefined ? horaPendiente : horaPedido;
  const hPropia = horaPropia === undefined ? horaPendiente : horaPropia;
  if (designada && pedido) {
    if (pedido.estado === 'esperando') return { estado: 'en-vuelo' };
    if (pedido.estado === 'tomado' && tomadaViva(hPedido)) return { estado: 'en-vuelo' };
  }
  if (propia) return tomadaViva(hPropia) ? { estado: 'en-vuelo' } : { estado: 'ninguna' };
  return { estado: 'ninguna' };
}

/** Los datos de la revisión del plan de esta corrida, leídos del estado; `{ estado: 'error', motivo }` si no se pueden. */
function revisionDelPlan({ estado, sesion, marker }) {
  const PR = require('./plan-review.js');
  let designada;
  try { designada = PR.designadaDeVerdad(estado); } catch (e) {
    return { estado: 'error', motivo: `no pude leer la designación de la coordinadora (${e.message}): no se corta a ciegas` };
  }
  const plan = PR.planDe(marker);
  if (!plan.texto || !plan.texto.trim()) return { estado: 'ninguna' };
  const huellaPlan = PR.sha(plan.texto);
  const corrida = PR.corridaDe(marker);
  const hora = (a) => {
    try { return Date.parse(JSON.parse(fs.readFileSync(path.join(estado, PR.CARPETA, seguro(a), `${seguro(sesion)}.pending.json`), 'utf8')).hora); } catch (_) { return NaN; }
  };
  let pedido = null;
  if (designada && designada !== sesion) {
    const p = PR.pedidosA({ estado, a: designada }).find((j) => j.destino === sesion && j.huellaPlan === huellaPlan && PR.mismaCorrida(j.corrida, corrida));
    if (p) pedido = PR.estadoDelPedido({ estado, pedido: p, minutos: PR.configUsada().plan_review.coordinator_wait_minutes });
  }
  const propia = PR.revisionEnCurso({ estado, a: sesion, destino: sesion, huellaPlan, corrida });
  return estadoDeLaRevision({ designada: designada === sesion ? null : designada, propia, pedido,
    horaPedido: pedido ? hora(designada) : NaN, horaPropia: hora(sesion) });
}

/**
 * Lo que decide el corte, leído del disco: la clave, el paso, lo que falta en disco, los revisores en vuelo, el pase
 * adversarial, la revisión del plan y el turno pesado. Con la clave apagada, sólo la clave. Puede lanzar.
 */
function hechos({ home = os.homedir(), env = process.env, sesion, marker, paso, estado, deps = {} }) {
  const clave = (deps.clave || claveDeCorte)({ home, env });
  if (clave.value !== 'on') return { clave, paso };
  // Codex no tiene el aviso de arranque (decisión 6): ahí no se corta
  if (esCodex(env)) return { clave, paso, codex: true };
  // el corte que trajo la adopción, en este mismo punto: la sesión nueva ya es la que retoma, no corta otra vez
  const c = marker.cut;
  const heredado = !!(c && c.paso === paso && (c.sesion ? c.sesion !== sesion : !!marker.adoptedFrom));
  const dir = estado || estadoPorDefecto(home);
  let lineas = [];
  if (paso === 'findings') {
    // de toda la ejecución: después de adopt-session, los revisores en vuelo los lanzó la sesión de antes (T-1779)
    const ej = require('./advisor-round.js').lineasDeLaEjecucion({ marker, sid: seguro(sesion), dir: path.join(dir, 'advisor-runs') });
    if (ej.problemas.length) throw new Error(`no pude leer los revisores lanzados (${ej.problemas[0]})`);
    lineas = ej.lineas.map((d) => JSON.stringify(d));
  }
  const lanzados = CD.lanzadosDe({ lineas, marker });
  // un revisor sigue en vuelo hasta que el arnés deja su informe: uno escrito a mano no lo da por terminado
  const prints = marker.runDir && lanzados.length ? require('./reported-criticals.js').reportPrints(dir, marker.runDir) : null;
  // el que tiene un informe que no vale lleva el motivo: «en vuelo» solo no dice que hay que relanzarlo
  const noValen = {};
  const enVuelo = marker.runDir
    ? lanzados.filter((a) => {
      const st = CD.informeDelArnes(path.join(marker.runDir, CD.CARPETA_DE_INFORMES, `${a}.md`), { stateDir: dir, prints });
      if (!st.ok && st.motivo !== 'no está') noValen[a] = st.motivo;
      return !st.ok;
    })
    : lanzados;
  // lo demás que falta en disco (las condiciones del pedido): los informes ya los cuenta `enVuelo`
  const faltan = CD.faltantes({ marker, paso, lanzados: [] });
  const AV = require('./adversarial-verdict.js');
  const adversario = !!marker.adversarial && !AV.paseAtendido(AV.veredictoPaseAdversarial(marker));
  const revision = paso === 'approve-plan' ? revisionDelPlan({ estado: dir, sesion, marker }) : { estado: 'ninguna' };
  const HT = require(path.join(RAIZ, 'scripts', 'tools', 'heavy-turn.js'));
  const turno = HT.holders({ home, state: dir }).some((t) => t && t.sid === sesion);
  return { clave, paso, heredado, enVuelo, noValen, faltan, adversario, revision, turno };
}

/** Una sesión de Codex (la misma prueba que usan los avisos de las banderas externas). */
const esCodex = (env = {}) => !!env.CODEX_SESSION_ID && !env.CLAUDE_CODE_SESSION_ID;

/** ¿Se puede cortar con estos hechos? El primer motivo que lo impide, en el orden del plan. */
function puedeCortar(h = {}) {
  const no = (motivo) => ({ ok: false, motivo });
  if (!h.clave || h.clave.value !== 'on') return no('la clave pipeline.cut_session está apagada: la ejecución sigue en esta sesión');
  if (h.codex) return no('en Codex no hay aviso de arranque para la sesión nueva: la ejecución sigue en esta sesión');
  if (!CD.PUNTOS_DE_CONTROL.has(h.paso)) return no(`«${h.paso}» no es un punto de control: se corta sólo en «Aprobar el plan» o en «Hallazgos»`);
  if (h.heredado) return no('esta sesión ya es la que retomó el corte en este punto: sigue acá');
  if (h.enVuelo && h.enVuelo.length) {
    const motivo = (a) => (h.noValen && h.noValen[a] ? `${a} (su informe no vale: ${h.noValen[a]}; relanzá el revisor)` : a);
    return no(`revisores en vuelo: ${h.enVuelo.map(motivo).join(', ')}`);
  }
  if (h.faltan && h.faltan.length) return no(`falta en disco: ${h.faltan.map((f) => (f.comando ? `${f.que} — ${f.comando}` : f.que)).join(' · ')}`);
  if (h.adversario) return no('pase adversarial en vuelo');
  if (h.revision && h.revision.estado === 'en-vuelo') return no('revisión del plan en vuelo');
  if (h.revision && h.revision.estado === 'error') return no(h.revision.motivo);
  if (h.turno) return no('turno pesado tomado por esta sesión');
  return { ok: true, paso: h.paso };
}

/** Lo que suma `next` en un punto de control. Nunca lanza: un error sale en `cut_aviso`. */
function evaluar(opts) {
  let h;
  try { h = hechos(opts); } catch (e) { return { cut_aviso: `no pude mirar si se puede cortar la sesión (${e.message})` }; }
  if (h.clave.value !== 'on' || h.codex) return {};
  const r = puedeCortar(h);
  return { cut: r.ok ? { ...r, comando: comandoDeCorte() } : r };
}

/** La frase de `next` cuando se puede cortar. */
function notaDelCorte(cut) {
  return `Punto de control: podés cortar la sesión acá para no arrastrar esta conversación (pipeline.cut_session) — ${cut.comando}`;
}

/** La línea fija de `marker.js cut`. */
function lineaDelCorte({ paso, cwd }) {
  return `Corte anotado en «${NOMBRE_DEL_PASO[paso] || paso}». Escribí /clear (o abrí una sesión nueva en ${cwd}): `
    + 'la ejecución se retoma sola, con el aviso de arranque que dice qué adoptar y qué releer.';
}

const rutaDelRegistro = (estado, sesion) => path.join(estado, CARPETA, `${seguro(sesion)}.json`);

/** Escribe el registro del corte de una vez (un segundo corte de la misma sesión lo reemplaza). */
function escribirRegistro(estado, reg) {
  const archivo = rutaDelRegistro(estado, reg.sesion);
  fs.mkdirSync(path.dirname(archivo), { recursive: true });
  const tmp = `${archivo}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify(reg, null, 2)}\n`);
  fs.renameSync(tmp, archivo);
  return archivo;
}

/** Borra el registro de la sesión; no estar no es error. */
function borrarRegistro(estado, sesion) {
  try { fs.unlinkSync(rutaDelRegistro(estado, sesion)); } catch (e) { if (e.code !== 'ENOENT') throw e; }
}

/** Los registros de la carpeta: `[{ archivo, reg }]` (un archivo ilegible sale con `reg: null`). Sin carpeta, `[]`. */
function registros(estado) {
  let nombres;
  try { nombres = fs.readdirSync(path.join(estado, CARPETA)); } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw new Error(`no pude leer la carpeta de cortes (${e.code || e.message})`);
  }
  return nombres.filter((n) => n.endsWith('.json')).map((n) => {
    const archivo = path.join(estado, CARPETA, n);
    try { return { archivo, reg: JSON.parse(fs.readFileSync(archivo, 'utf8')) }; } catch (_) { return { archivo, reg: null }; }
  });
}

/**
 * ¿El registro sigue valiendo? `{ vigente, marker?, motivo? }`. Vale si el marcador viejo sigue en `active/` con este
 * mismo corte, la corrida no avanzó en la sesión vieja después del corte (ningún paso completado, ningún archivo
 * editado) y tiene menos de `VIGENCIA_H` horas. Que el marcador se haya escrito no cuenta: `cut` y `next` lo escriben.
 */
function vigencia(reg, { estado, ahora = Date.now() } = {}) {
  const no = (motivo) => ({ vigente: false, motivo });
  if (!reg || !reg.sesion || !reg.at || !reg.paso) return no('registro ilegible');
  const at = Date.parse(reg.at);
  if (!Number.isFinite(at)) return no('registro sin hora');
  if (ahora - at >= VIGENCIA_H * 3600000) return no(`tiene más de ${VIGENCIA_H} h`);
  let marker;
  try { marker = nativeRecord(JSON.parse(fs.readFileSync(path.join(estado, 'active', `${seguro(reg.sesion)}.json`), 'utf8'))); } catch (_) {
    return no('la ejecución ya no está en la sesión cortada');
  }
  if (!marker.cut || marker.cut.at !== reg.at) return no('la ejecución tiene otro corte');
  if ((marker.stepsCompleted || []).includes(reg.paso)) return no('la sesión cortada completó el paso');
  const despues = (t) => Number.isFinite(Date.parse(t)) && Date.parse(t) > at;
  for (const t of Object.values(marker.stepTimings || {})) {
    if (t && (despues(t.completedAt) || despues(t.lastCompletedAt))) return no('la sesión cortada completó un paso después del corte');
  }
  if ((marker.fileEvents || []).some((f) => f && despues(f.ts))) return no('la sesión cortada editó archivos después del corte');
  return { vigente: true, marker };
}

module.exports = {
  puedeCortar, estadoDeLaRevision, hechos, evaluar, claveDeCorte, notaDelCorte, lineaDelCorte, comandoDe, comandoDeCorte,
  escribirRegistro, borrarRegistro, registros, vigencia, rutaDelRegistro,
  TOMADO_VENCE_MIN, VIGENCIA_H, NOMBRE_DEL_PASO, ARCHIVO_DEL_PASO, SKILL_DIR,
};
