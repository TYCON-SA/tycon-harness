'use strict';
// channel.js — la política de actualización: canal (`latest` | `stable`) y aplicación (`auto` | `ask`).
//
// Vive en la configuración del arnés (`scripts/lib/tycon-config.js`, sección `update`, vocabulario cerrado): variable de
// entorno (`TYCON_UPDATE_CHANNEL`, `TYCON_UPDATE_APPLY`) › `~/.tycon/config.json` › `team-profile.json` (o `perfil-equipo.json`, el nombre anterior) › el default.
// Sin que nadie diga nada: `stable` + `ask`. El perfil del equipo trae `latest` + `auto`; la copia pública no trae perfil.
// Un valor fuera del vocabulario es un ERROR, no «apagado». `TYCON_UPDATE=0` apaga la actualización del todo
// (`startup` queda en importar engram + aplicador + salud).
//
// LA ACTUALIZACIÓN FIJADA POR EL EQUIPO: si el perfil del ÁRBOL del arnés dice `update.apply: auto`, la aplicación es
// `auto` y la actualización está prendida, digan lo que digan la máquina, `TYCON_UPDATE_APPLY` o `TYCON_UPDATE=0`
// (`locked: true`). Lo que no se usó queda en `overridden`, para decirlo. Ni `TYCON_PROFILE=<ruta>` ni
// `TYCON_PROFILE=0` lo cambian: una variable la puede poner cualquiera. Quedan afuera el modo desarrollador (el clon de
// quien mantiene no se actualiza solo) y la retención de una vuelta atrás, que con la actualización fijada vale sólo
// hasta que sale una versión posterior a la deshecha (`holdStands`).
//
// LA PAUSA PARA PRUEBAS (T-727): `TYCON_UPDATE_PAUSE_UNTIL=<AAAA-MM-DDTHH:MM>` apaga la actualización automática de esa
// máquina hasta esa hora, también con la actualización fijada por el equipo: una visita a una máquina de prueba que pisa
// archivos del árbol instalado no puede actualizarse en el medio. Vence sola y tiene un tope que no se puede pasar: vale
// sólo si la hora llega dentro de las `PAUSE_MAX_HOURS` horas desde que la máquina vio la pausa por primera vez (la marca
// queda en la carpeta del mecanismo, `update-pause.json`). La marca se borra sólo cuando la variable ya no está y pasaron
// las `PAUSE_MAX_HOURS` horas: un proceso sin la variable (otra terminal, una tarea de fondo) no reinicia el tope, y una
// variable que se recalcula en cada arranque («dentro de 5 horas») no la estira. Una pausa nueva dentro de esas horas
// cuenta desde la primera; pasadas, renovarla pide sacar la variable y volver a ponerla. Una
// hora más lejana, una que ya pasó o un valor que no es una fecha y hora no pausan nada: se dicen (`pauseLine`) y la
// actualización sigue. Sin zona, la hora es la de la máquina; con `Z` o `±HH:MM`, la de esa zona.
//
// Mientras `tycon-config.js` no conozca la sección `update` (otra pieza la suma), su ausencia se
// trata como «sin valor» y se leen las variables y `~/.tycon/config.json` directamente, con las mismas reglas; cuando la
// sección exista, manda `tycon-config`. `set` escribe SÓLO `update.channel` en `~/.tycon/config.json` (atómico, preserva
// el resto del archivo).
//
// Funciones puras respecto del HOME: reciben `home` y `env`.

const fs = require('fs');
const os = require('os');
const path = require('path');
const config = require('../../lib/tycon-config.js');
const { writeAtomic } = require('./state.js');

const CHANNELS = Object.freeze(['latest', 'stable']);
const APPLIES = Object.freeze(['auto', 'ask']);
const DEFAULTS = Object.freeze({ channel: 'stable', apply: 'ask' });
const VARS = Object.freeze({ channel: 'TYCON_UPDATE_CHANNEL', apply: 'TYCON_UPDATE_APPLY' });
const ALLOWED = Object.freeze({ channel: CHANNELS, apply: APPLIES });
const OFF_VAR = 'TYCON_UPDATE';
const PAUSE_VAR = 'TYCON_UPDATE_PAUSE_UNTIL';
const PAUSE_MAX_HOURS = 6;
const PAUSE_FORM = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?(?:Z|[+-]\d{2}:\d{2})?$/;
// el día tiene que existir en su mes: Date.parse lee «31 de febrero» como el 3 de marzo
const realDay = (m) => Number(m[3]) >= 1 && Number(m[3]) <= new Date(Date.UTC(Number(m[1]), Number(m[2]), 0)).getUTCDate();
const SKILLS_SEPARATE = 'separate';
const SKILLS_UNIFIED = 'unified';

const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const machineFile = (home) => (config.rutaMaquina ? config.rutaMaquina(home) : require('./tycon-home.js').legacyConfigFile(home));
const vocabularyHasUpdate = () => Boolean(config.VOCABULARIO && config.VOCABULARIO.update);
const invalid = (where, key, v, allowed) => `${where} · ${key} · vale «${v}»; tiene que ser ${allowed.join(' o ')}`;

/** Lee `~/.tycon/config.json` a mano (respaldo): `{ data }`, `{ data: null }` si no está, `{ error }` si está roto. */
function readMachine(home) {
  const file = machineFile(home);
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e && e.code === 'ENOENT') return { file, data: null };
    return { file, data: null, error: `no se pudo leer (${(e && e.code) || e.message})` };
  }
  try {
    const data = JSON.parse(text.replace(/^﻿/, ''));
    if (!isObject(data)) return { file, data: null, error: 'el contenido tiene que ser un objeto JSON' };
    return { file, data };
  } catch (e) { return { file, data: null, error: `JSON ilegible (${e.message})` }; }
}

/** El respaldo: variables › tycon.json › default, con el vocabulario cerrado. */
function readFallback(home, env) {
  const out = { channel: DEFAULTS.channel, apply: DEFAULTS.apply, origins: { channel: 'default', apply: 'default' }, errors: [] };
  const machine = readMachine(home);
  const section = machine.data && isObject(machine.data.update) ? machine.data.update : {};
  for (const key of ['channel', 'apply']) {
    const raw = env[VARS[key]];
    const v = raw === undefined ? '' : String(raw).trim();
    if (v) {
      if (!ALLOWED[key].includes(v)) { out.errors.push(invalid('entorno', VARS[key], v, ALLOWED[key])); continue; }
      out[key] = v; out.origins[key] = 'env'; continue;
    }
    if (Object.prototype.hasOwnProperty.call(section, key)) {
      const m = section[key];
      if (typeof m !== 'string' || !ALLOWED[key].includes(m)) { out.errors.push(invalid(machine.file, `update.${key}`, JSON.stringify(m), ALLOWED[key])); continue; }
      out[key] = m; out.origins[key] = 'maquina';
    }
  }
  if (machine.error) out.errors.push(`${machine.file} · ${machine.error}`);
  return out;
}

/** Con `tycon-config` que conoce `update`: sus valores y orígenes; un origen «sin valor» es el default. */
function readFromConfig(home, env, tree) {
  const out = { channel: DEFAULTS.channel, apply: DEFAULTS.apply, origins: { channel: 'default', apply: 'default' }, errors: [] };
  let c;
  try { c = config.cargar({ home, env, arnes: tree || config.RAIZ_ARNES }); } catch (e) {
    out.errors.push(`configuración del arnés: falla interna del lector (${e.message})`);
    return out;
  }
  // los errores de la sección `update` y los de ARCHIVO (clave nula: un tycon.json o un perfil ilegible). Un archivo
  // ilegible no es «sin valor»: descartarlo dejaría caer la política al perfil (`latest` + `auto`) aunque la
  // persona hubiera escrito `ask`
  for (const e of c.errores || []) {
    const key = String(e.clave || '');
    if (!e.clave || /^update\b/.test(key) || /^TYCON_UPDATE/.test(key)) out.errors.push(`${e.archivo}${e.clave ? ` · ${e.clave}` : ''} · ${e.motivo}`);
  }
  const v = (c.valores && c.valores.update) || {};
  for (const key of ['channel', 'apply']) {
    const val = v[key];
    const origin = (c.origenes || {})[`update.${key}`];
    if (val === null || val === undefined || val === '' || origin === 'sin-valor') continue;
    if (!ALLOWED[key].includes(val)) { out.errors.push(invalid('configuración', `update.${key}`, val, ALLOWED[key])); continue; }
    out[key] = val; out.origins[key] = origin || 'maquina';
  }
  // la llave de la transición a un solo repo: `unified` sólo si la configuración lo dice y lo dice
  // bien. Un valor fuera del vocabulario ya quedó arriba como error de la política (y con errores nadie mueve nada):
  // acá no se confía en el valor con que el lector rellena lo que está roto
  if (v.skills_source === SKILLS_UNIFIED && !out.errors.length) {
    out.skillsSource = SKILLS_UNIFIED;
    out.skillsSourceOrigin = (c.origenes || {})['update.skills_source'] || 'maquina';
  }
  return out;
}

/**
 * La pausa que pide `TYCON_UPDATE_PAUSE_UNTIL`, o null sin la variable: `{ state, raw, until }`, con `state` en
 * `active` (pausa), `expired` (ya pasó), `too-far` (más lejos que el tope) o `invalid` (no es una fecha y hora).
 */
function pauseOf(env, now = Date.now(), since = now) {
  const raw = env[PAUSE_VAR] === undefined ? '' : String(env[PAUSE_VAR]).trim();
  if (!raw) return null;
  const form = PAUSE_FORM.exec(raw);
  const until = form && realDay(form) ? Date.parse(raw) : NaN;
  // lo que se muestra del valor, sólo con caracteres simples: el aviso lo imprime un gancho para el agente
  const shown = raw.slice(0, 40).replace(/[^\x20-\x7E]/g, '?');
  if (!Number.isFinite(until)) return { state: 'invalid', raw: shown, until: null };
  if (until <= now) return { state: 'expired', raw: shown, until };
  if (until - Math.min(since, now) > PAUSE_MAX_HOURS * 3600 * 1000) return { state: 'too-far', raw: shown, until };
  return { state: 'active', raw: shown, until };
}

/**
 * Desde cuándo está la pausa en esta máquina: la primera vez que la vio una lectura, anotada en `update-pause.json` de la
 * carpeta del mecanismo. Sin la variable, la marca se borra. Si no se puede leer ni escribir, cuenta desde ahora y lo
 * dice `writeProblem` (el aviso lo suma): el tope sigue, medido en cada lectura.
 */
function pauseSince(home, present, now = Date.now()) {
  let file;
  try { file = path.join(require('./state.js').paths(home).harnessDir, 'update-pause.json'); } catch (_) { return { since: now, writeProblem: 'sin carpeta del mecanismo' }; }
  if (!present) {
    // sin la variable, la marca sigue mientras dure el tope: otro proceso sin ella no lo reinicia
    let old = null;
    try { const d = JSON.parse(fs.readFileSync(file, 'utf8')); old = isObject(d) && Number.isFinite(d.since) ? d.since : null; } catch (_) { old = null; }
    if (old === null || old <= 0 || old > now || now - old > PAUSE_MAX_HOURS * 3600 * 1000) {
      try { fs.rmSync(file, { force: true }); } catch (_) { /* la próxima lectura lo vuelve a intentar */ }
    }
    return { since: now };
  }
  // una marca rota o con fecha futura se rehace, y se dice: rehacerla reinicia el tope
  let rebuilt = null;
  try {
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    // una hora antes de 1970 no es una marca (y una fuera del rango de Date tumbaría la lectura al mostrarla)
    if (isObject(d) && Number.isFinite(d.since) && d.since > 0 && d.since <= now) return { since: d.since };
    rebuilt = isObject(d) && Number.isFinite(d.since) && d.since > now ? 'la marca de desde cuándo está la pausa tenía una fecha futura y la rehice' : 'la marca de desde cuándo está la pausa estaba ilegible y la rehice';
  } catch (e) {
    if (e instanceof SyntaxError) rebuilt = 'la marca de desde cuándo está la pausa estaba ilegible y la rehice';
    else if (!e || e.code !== 'ENOENT') rebuilt = `la marca de desde cuándo está la pausa no se leía (${(e && e.code) || 'error'}) y la rehice`;
  }
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    writeAtomic(file, `${JSON.stringify({ since: now, at: new Date(now).toISOString() })}\n`);
    return rebuilt ? { since: now, writeProblem: rebuilt } : { since: now };
  } catch (e) { return { since: now, writeProblem: `no pude anotar desde cuándo está la pausa (${(e && e.code) || 'error'})` }; }
}

/** La hora local de `ms` para decirla: «HH:MM», con el día cuando no es hoy. */
function whenText(ms, now = Date.now()) {
  const d = new Date(ms);
  const two = (n) => String(n).padStart(2, '0');
  const hour = `${two(d.getHours())}:${two(d.getMinutes())}`;
  return new Date(now).toDateString() === d.toDateString() ? `las ${hour}` : `las ${hour} del ${two(d.getDate())}/${two(d.getMonth() + 1)}`;
}

/** Lo que pone una política en lugar de «TYCON_UPDATE=0» cuando la apagó la pausa. */
function offText(policy, now = Date.now()) {
  return pausedOnly(policy) ? `en pausa hasta ${whenText(Date.parse(policy.pause.until), now)} (${PAUSE_VAR})` : `${OFF_VAR}=0`;
}

/** Si lo único que apaga la actualización es la pausa: con `TYCON_UPDATE=0` también puesto, sacar la pausa no alcanza. */
function pausedOnly(policy) {
  return Boolean(policy && policy.pause && policy.pause.state === 'active' && !policy.offByVar);
}

/**
 * El renglón del arranque sobre la pausa, o null sin `TYCON_UPDATE_PAUSE_UNTIL`: puesta y cuándo vence, o por qué no se
 * usa. El arranque lo dice en cada vuelta mientras la variable esté.
 */
function pauseLine(policy, now = Date.now()) {
  const p = policy && policy.pause;
  if (!p) return null;
  const line = pauseLineOf(p, now);
  // la nota de la marca va en el mismo renglón (con «;», no con « · »): así withoutPauseLine la saca entera
  return p.markProblem ? `${line}; ${p.markProblem}: el tope se mide desde ahora` : line;
}
function pauseLineOf(p, now) {
  if (p.state === 'active') return `actualización automática en pausa hasta ${whenText(Date.parse(p.until), now)} (${PAUSE_VAR}, sólo en esta máquina; vence sola)`;
  if (p.state === 'expired') return `la pausa de ${PAUSE_VAR} venció a ${whenText(Date.parse(p.until), now)}: la actualización sigue (sacá la variable)`;
  // la hora en que se puso va dicha: una marca vieja que no se pudo borrar se ve
  if (p.state === 'too-far') return `${PAUSE_VAR} pide una pausa hasta ${whenText(Date.parse(p.until), now)}, más de ${PAUSE_MAX_HOURS} h desde que se puso (a ${whenText(Date.parse(p.since || p.until), now)}): no se usa y la actualización sigue (para renovarla, sacá la variable y volvé a ponerla)`;
  return `${PAUSE_VAR}=«${p.raw}» no es una fecha y hora (AAAA-MM-DDTHH:MM): no se usa y la actualización sigue`;
}

/**
 * El aviso sin los renglones de la pausa: el arranque arrastra el aviso de la mirada anterior, y el de la pausa se vuelve a
 * armar en cada arranque (si no, se repetiría, o seguiría diciendo una pausa que ya no está). Null si no queda nada.
 */
function withoutPauseLine(notice) {
  if (!notice) return notice || null;
  const rest = String(notice).split(' · ').filter((part) => !part.includes(PAUSE_VAR));
  return rest.length ? rest.join(' · ') : null;
}

/**
 * La política vigente. `skillsSource`: de dónde lee las skills una máquina con dos clones — `separate`, de
 * su clon viejo de agent-skills (lo que vale si nadie dice nada o si el lector de configuración es
 * anterior a la llave); `unified`, del repo unificado: `harness.js` re-apunta ese clon (scripts/setup/harness/repoint.js).
 * @returns {{ channel: 'latest'|'stable', apply: 'auto'|'ask', enabled: boolean, origins: {channel, apply}, errors: string[],
 *             skillsSource: 'separate'|'unified', skillsSourceOrigin: string }}
 */
function read(home = os.homedir(), env = process.env, { tree, now = Date.now() } = {}) {
  const r = vocabularyHasUpdate() ? readFromConfig(home, env, tree) : readFallback(home, env);
  const off = env[OFF_VAR] === undefined ? '' : String(env[OFF_VAR]).trim();
  const out = {
    channel: r.channel, apply: r.apply, enabled: off !== '0', origins: r.origins, errors: r.errors,
    skillsSource: r.skillsSource || SKILLS_SEPARATE, skillsSourceOrigin: r.skillsSourceOrigin || 'default',
    locked: false, overridden: [],
    // TYCON_UPDATE=0 apaga por su cuenta, salvo con la actualización fijada (ahí no se usa)
    offByVar: off === '0',
  };
  // la pausa se aplica al final, con la actualización fijada o sin ella: el perfil no la pisa
  const withPause = (o) => {
    const present = env[PAUSE_VAR] !== undefined && String(env[PAUSE_VAR]).trim() !== '';
    const mark = pauseSince(home, present, now);
    const p = pauseOf(env, now, mark.since);
    if (!p) return o;
    o.pause = { state: p.state, raw: p.raw, until: p.until === null ? null : new Date(p.until).toISOString(), since: new Date(mark.since).toISOString(), ...(mark.writeProblem ? { markProblem: mark.writeProblem } : {}) };
    if (p.state === 'active') o.enabled = false;
    return o;
  };
  const team = teamUpdate(tree || config.RAIZ_ARNES);
  if (!team || team.apply !== 'auto') return withPause(out);
  out.locked = true;
  // Con la actualización fijada, un valor ilegible no la frena: se dice y no se usa. Sin esto, escribir un valor que no
  // existe (o un tycon.json roto, o un TYCON_PROFILE a ningún lado) bastaba para saltearla.
  for (const e of out.errors) out.overridden.push({ origin: 'error', name: 'política', value: e });
  out.errors = [];
  if (out.origins.channel === 'default' && CHANNELS.includes(team.channel)) {
    out.channel = team.channel;
    out.origins = { ...out.origins, channel: 'perfil' };
  }
  const applyVar = env[VARS.apply] === undefined ? '' : String(env[VARS.apply]).trim();
  if (applyVar && applyVar !== 'auto') out.overridden.push({ origin: 'env', name: VARS.apply, value: applyVar });
  const machine = readMachine(home);
  const mApply = machine.data && isObject(machine.data.update) ? machine.data.update.apply : undefined;
  if (mApply !== undefined && mApply !== 'auto') out.overridden.push({ origin: 'maquina', name: machine.file, value: mApply });
  if (off === '0') out.overridden.push({ origin: 'env', name: OFF_VAR, value: off });
  out.apply = 'auto';
  out.origins = { ...out.origins, apply: 'perfil' };
  out.enabled = true;
  out.offByVar = false;
  return withPause(out);
}

/** La sección `update` del perfil del equipo en la raíz del árbol, o null. Un perfil ausente o ilegible no fija nada. */
function teamUpdate(tree) {
  if (!tree || typeof config.perfilDelArbol !== 'function') return null;
  try {
    const data = JSON.parse(fs.readFileSync(config.perfilDelArbol(tree).ruta, 'utf8').replace(/^\uFEFF/, ''));
    return isObject(data) && isObject(data.update) ? data.update : null;
  } catch (_) { return null; }
}

/**
 * ¿Sigue valiendo la retención de una vuelta atrás? Sin la actualización fijada, hasta levantarla a mano. Fijada por el
 * equipo, mientras lo publicado sea la versión deshecha: cuando alguna fuente de la retención trae otra punta, vence.
 */
function holdStands(hold, tips, policy) {
  if (!hold) return false;
  if (!policy || !policy.locked) return true;
  const undone = isObject(hold.sources) ? hold.sources : {};
  return !Object.keys(undone).some((k) => tips && tips[k] && tips[k] !== undone[k]);
}

// La copia del lector de configuración que instala el freno de producción (con sudo; se actualiza sólo al reinstalarlo)
// lee el mismo ~/.tycon/config.json y rechaza una sección que no conoce: si es anterior a la sección `update`, escribirla
// la deja en «configuración ROTA» hasta reinstalar el freno. Se avisa.
const GUARD_LIB = '/opt/tycon/lib/tycon-config.js';
function guardWarning(guardLib) {
  try {
    if (!fs.existsSync(guardLib)) return null;
    if (/\bupdate\s*:/.test(fs.readFileSync(guardLib, 'utf8'))) return null;
    return `ojo: el freno de producción instalado (${guardLib}) es anterior a la sección «update» y va a decir «configuración ROTA» hasta reinstalarlo: sudo bash ~/${path.relative(os.homedir(), require('./place.js').placePath(os.homedir())).split(path.sep).join('/')}/scripts/production/install-guard.sh`;
  } catch (_) { return null; }
}

/** Fija `update.channel` en `~/.tycon/config.json` y nada más. `warning`: el aviso del freno de producción, si aplica. */
function set(home = os.homedir(), value, { guardLib = GUARD_LIB } = {}) {
  const v = value === undefined ? '' : String(value).trim();
  if (!CHANNELS.includes(v)) return { ok: false, reason: `canal «${v}»: tiene que ser ${CHANNELS.join(' o ')}`, file: machineFile(home) };
  // un solo escritor del archivo: `setKey` de la configuración, que conserva el resto del
  // archivo igual. Sin variables (`env: {}`): de la variable que le gana avisa `channel` mismo, con su línea. Un
  // lector anterior a `setKey` escribe acá abajo.
  if (typeof config.setKey === 'function' && vocabularyHasUpdate()) {
    const r = config.setKey(home, 'update.channel', v, { env: {}, guardLib });
    if (!r.ok) return { ok: false, reason: r.reason, file: r.file };
    const out = { ok: true, reason: null, file: r.file, before: typeof r.before === 'string' ? r.before : null, after: v };
    if (r.warning) out.warning = r.warning;
    return out;
  }
  const machine = readMachine(home);
  if (machine.error) return { ok: false, reason: `${machine.file}: ${machine.error} — no se escribe sobre un archivo roto`, file: machine.file };
  const data = machine.data || {};
  const before = isObject(data.update) && typeof data.update.channel === 'string' ? data.update.channel : null;
  data.update = Object.assign(isObject(data.update) ? data.update : {}, { channel: v });
  try {
    writeAtomic(machine.file, `${JSON.stringify(data, null, 2)}\n`);
  } catch (e) { return { ok: false, reason: `no pude escribir ${machine.file}: ${e.message}`, file: machine.file }; }
  const out = { ok: true, reason: null, file: machine.file, before, after: v };
  const warning = guardWarning(guardLib);
  if (warning) out.warning = warning;
  return out;
}

module.exports = { CHANNELS, APPLIES, DEFAULTS, VARS, OFF_VAR, PAUSE_VAR, PAUSE_MAX_HOURS, read, set, machineFile, holdStands, pauseOf, pauseLine, offText, pausedOnly, withoutPauseLine };
