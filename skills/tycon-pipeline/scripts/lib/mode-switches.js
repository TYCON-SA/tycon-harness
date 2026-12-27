'use strict';
/**
 * mode-switches.js — con los modos de trabajo, una variable de la máquina no apaga un control.
 *
 * Qué corre lo decide el modo que eligió la persona. Una variable puesta en la máquina no aparece en ningún registro de
 * la tarea, así que con los modos decidiendo pierde el valor que apaga (o afloja) su control: cada puerta de entrada
 * llama a `dropMachineSwitches` antes de decidir, y ésta la saca del entorno del proceso: el lector de cada variable no
 * la encuentra. Cuáles pierden, y con qué valores, lo dice `with_modes` en la lista única
 * (scripts/lib/env-switches.json); `block`, que aprieta, vale igual. `warn` se pierde siempre, también en un repo que
 * tiene ese control apagado: ahí decide el archivo del repo. Sin modos no hace nada.
 *
 *   modesDecide({ marker, repo, live, casa })             → { decide, motivo, medido }
 *   dropMachineSwitches({ repo, marker, sessionId, … })   → { dropped: [nombres] }   nunca lanza
 *   switchesNotice({ repo, sessionId, … })                → el aviso de arranque, o null; sólo mira
 *
 * Corre en cada edición y en cada comando: sin ninguna de esas variables puesta no lee la lista, ni el modo, ni llama a
 * git. Por eso lo que carga, lo carga adentro.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const LIB = path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib');
// la búsqueda barata: las variables que la lista hace perder o avisar (una prueba la ata a la lista). Con otra variable
// del arnés puesta, que es lo común, no se lee nada
const COULD_BE_OURS = /^(?:DOD_BYPASS|TYCON_(?:(?:STORY|STORY_SKILL|ADVISORS|ROSTER|ATDD_PREEDIT|ATDD_COMMIT|STORY_EVIDENCE|STATUS|TEST)_GATE|LEDGER_VISIBLE|NO_LIVENESS_PRECOMMIT|SMOKE_REDACT|STORY_REVIEW|MUTATION_CHECK))$/i;

const ES = () => require(path.join(LIB, 'env-switches.js'));
const WMC = () => require(path.join(LIB, 'work-mode-choice.js'));
const primerRenglon = (e) => String((e && e.message) || e).split('\n')[0];

/** La raíz del repo de `p` (un archivo o una carpeta, exista o no), subiendo hasta el `.git`; o null. */
function raizDe(p) {
  if (typeof p !== 'string' || !p) return null;
  for (let d = path.resolve(p); ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.git'))) return d;
    if (path.dirname(d) === d) return null;
  }
}

/**
 * ¿Deciden los modos? Por orden: los modos prendidos para todos (`live`), una corrida con su modo en el marcador
 * (`workMode`), o un registro aceptado de la rama del repo (`registro`). `medido: false` si el registro no se pudo leer:
 * `falla` recibe entonces de qué fue y por qué. `live` y `casa` son para las pruebas.
 */
function modesDecide({ marker = null, repo = null, live, casa, falla = () => {} } = {}) {
  if (typeof live === 'boolean' ? live : WMC().LIVE) return { decide: true, motivo: 'live', medido: true };
  if (marker && marker.workMode) return { decide: true, motivo: 'workMode', medido: true };
  const no = { decide: false, motivo: 'ninguno', medido: true };
  const raiz = raizDe(repo);
  if (!raiz) return no;
  const sinMedir = (porQue) => { falla('modo', `no pude leer el modo de trabajo de ${raiz} (${porQue})`); return { ...no, medido: false }; };
  try {
    const { aceptados, rechazados } = WMC().read({ repo: raiz, casa });
    if (aceptados.length) {
      const rama = require('./run-mode.js').branchOf(raiz);
      if (!rama || rama === 'HEAD') return sinMedir('git no dice en qué rama está');
      if (aceptados.some((r) => r.cambio === rama)) return { decide: true, motivo: 'registro', medido: true };
    }
    // el rechazado puede ser el de esta rama, aunque haya uno aceptado de otra
    return rechazados.length ? sinMedir(rechazados[0].motivo) : no;
  } catch (e) { return sinMedir(primerRenglon(e)); }
}

/** Las entradas de la lista de variables. Rota lanza: leída como vacía, ninguna perdería su valor y nadie lo sabría. */
function entradas() {
  const l = ES().leer();
  if (!l.ok) throw new Error(`no pude leer la lista de variables (${l.error})`);
  return l.entradas;
}

/** Las variables puestas en `env` con un valor que pierden con los modos: `[{ nombre, valor }]`. */
function puestas(env) {
  if (!Object.keys(env).some((k) => COULD_BE_OURS.test(k))) return [];
  return entradas()
    .filter((e) => e.with_modes && e.with_modes.drops && e.with_modes.drops.includes(String(env[e.nombre] || '').toLowerCase()))
    .map((e) => ({ nombre: e.nombre, valor: env[e.nombre] }));
}

const estadoDe = (casa) => require('./state-dir.js').stateDir(casa || os.homedir());

/** El marcador de la sesión, o null: uno que falta no trae modo; uno que está y no se lee, tampoco, y va a `falla`. */
function marcadorDe(estado, sid, falla) {
  const archivo = path.join(estado, 'active', `${require('./session-id.js').sessionIdFileKey(sid)}.json`);
  try { return require('./path-resolver.js').nativeRecord(JSON.parse(fs.readFileSync(archivo, 'utf8'))); } catch (e) {
    if (e.code !== 'ENOENT') falla('marcador', `no pude leer el marcador de la corrida (${primerRenglon(e)})`);
    return null;
  }
}

/** ¿Deciden los modos en alguno de los repos? El de la corrida cuenta siempre. */
function deciden({ repo, marker, sid, live, casa, falla = () => {} }) {
  const m = marker || (sid ? marcadorDe(estadoDe(casa), sid, falla) : null);
  const repos = new Set([].concat(repo || [], (m && m.repoPath) || []).map(raizDe).filter(Boolean));
  for (const r of repos.size ? repos : [null]) if (modesDecide({ marker: m, repo: r, live, casa, falla }).decide) return r || (m && m.repoPath) || '';
  return null;
}

/**
 * Agrega `renglon` al registro `log` una vez por sesión, tema y día (la marca, en `escapes-anotados/`, como los de
 * env-switches.js). Sin poder escribirlo saca la marca y lanza: el próximo intento lo anota.
 */
function anotar({ estado, sid, tema, log, renglon }) {
  const seguro = (s) => String(s).replace(/[^A-Za-z0-9._-]/g, '_');
  const marca = path.join(estado, 'escapes-anotados', `machine-switch-${seguro(sid || '_nosession')}-${tema}-${new Date().toISOString().slice(0, 10)}`);
  fs.mkdirSync(path.dirname(marca), { recursive: true });
  try { fs.writeFileSync(marca, '', { flag: 'wx' }); } catch (e) { if (e.code === 'EEXIST') return; throw e; }
  try { fs.appendFileSync(path.join(estado, log), `${renglon}\n`); } catch (e) { fs.rmSync(marca, { force: true }); throw e; }
}

/**
 * Con los modos decidiendo, saca de `env` las variables que apagan un control, lo dice y lo anota. `repo`: una ruta o
 * varias (archivos o carpetas). No lanza: lo que no se pudo mirar queda en hook-errors.log, con la marca que cuenta el
 * aviso de fallas del arranque (hook-failures-notice.js), y el entorno sigue como estaba.
 */
function dropMachineSwitches({ repo = null, marker = null, sessionId = null, env = process.env, live, casa, say = (t) => process.stderr.write(`${t}\n`) } = {}) {
  const dropped = [];
  let sid = sessionId;
  const falla = (tema, porQue) => {
    try { anotar({ estado: estadoDe(casa), sid, tema: `falla-${tema}`, log: 'hook-errors.log', renglon: `[${new Date().toISOString()}] mode-switches FAILED OPEN: ${porQue}` }); } catch (e) {
      say(`⚠️  ${porQue}, y no pude anotarlo (${e.code || primerRenglon(e)})`);
    }
  };
  try {
    const hay = puestas(env);
    if (!hay.length || ES().esCI(env)) return { dropped };
    sid = sid || ES().sesionDe(env);
    const donde = deciden({ repo, marker, sid, live, casa, falla });
    if (donde === null) return { dropped };
    for (const { nombre, valor } of hay) {
      delete env[nombre];
      dropped.push(nombre);
      say(`ℹ️  ${nombre}=${valor} ya no tiene efecto: qué controles corren lo deciden el modo de trabajo y el repo, no la máquina. Sacala de tu máquina; para trabajar con menos controles, elegí otro modo.`);
      const renglon = JSON.stringify({ ts: new Date().toISOString(), sessionId: sid, repoPath: donde || null, name: 'machine-switch', status: 'ignored',
        variable: nombre, value: valor, reason: 'con los modos de trabajo, una variable de la máquina no apaga un control' });
      try { anotar({ estado: estadoDe(casa), sid, tema: nombre, log: 'gates.log', renglon }); } catch (e) { say(`⚠️  no pude anotar ${nombre} en gates.log (${e.code || primerRenglon(e)})`); }
    }
  } catch (e) { falla('pieza', primerRenglon(e)); }
  return { dropped };
}

/** El aviso de arranque por las variables que con los modos no hacen nada o sobran en la máquina; null si no hay qué decir. */
function switchesNotice({ repo = null, sessionId = null, env = process.env, live, casa } = {}) {
  const sinEfecto = puestas(env);
  const sobran = !Object.keys(env).some((k) => COULD_BE_OURS.test(k)) ? []
    : entradas().filter((e) => e.with_modes && e.with_modes.notice && e.apagan.includes(String(env[e.nombre] || '')));
  if (!sinEfecto.length && !sobran.length) return null;
  if (ES().esCI(env) || deciden({ repo, sid: sessionId, live, casa }) === null) return null;
  const out = [];
  if (sinEfecto.length) {
    const una = sinEfecto.length === 1;
    out.push(`⚙️ Tu máquina tiene ${sinEfecto.map((x) => `${x.nombre}=${x.valor}`).join(', ')}. Con los modos de trabajo ya no ${una ? 'tiene' : 'tienen'} efecto: qué controles corren lo decide el modo. ${una ? 'Sacala' : 'Sacalas'} del archivo de arranque de tu terminal; para trabajar con menos controles, elegí otro modo.`);
  }
  for (const e of sobran) out.push(`⚙️ Tu máquina tiene ${e.nombre} puesta. La pone sólo el arnés mientras corre las pruebas: sacala del archivo de arranque de tu terminal.`);
  return out.join('\n');
}

module.exports = { modesDecide, dropMachineSwitches, switchesNotice, COULD_BE_OURS };
