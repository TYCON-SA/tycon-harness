#!/usr/bin/env node
'use strict';
/**
 * owner-presence.js — la presencia del dueño entre sus máquinas. Cada máquina mide sola cuándo la persona
 * escribió o contestó un cuadro en ella (owner-away.js `noteTyped`, que ya deja afuera un mensaje reenviado por otra
 * sesión: es un dato, no la persona). Esa hora viaja al sitio de la organización por `POST /live/board` (comando
 * `presencia`, firmado con la clave de la máquina), y el sitio devuelve las horas de las otras máquinas de la MISMA
 * persona: la persona y la máquina las pone el sitio por la clave, nunca el cuerpo.
 *
 * Un mensaje viaja sólo si la conversación lo anota como tipeado por la persona (`mensajeDeLaPersona`): uno programado
 * no viene envuelto y el gancho no lo distingue. Un cuadro contestado y una firma en persona viajan siempre. Con la
 * marca de ausente puesta, la máquina manda «me fui» y el sitio borra su hora.
 *
 * Para qué sirve, y para qué no: sólo apaga el «ausente» por silencio de owner-away.js `status` (el dueño que escribe en
 * la Mac mini no está ausente para la coordinadora de la MacBook). Nunca firma ni habilita una firma: el freno de firmas
 * (owner-window.js) y las aprobaciones (owner-approvals.js) no leen esta pieza. Con el dueño presente, lo único que
 * cambia es que se muestra el cuadro en vez de mandarle un aviso; el cuadro lo contesta igual la persona.
 *
 * Archivos, en la carpeta de estado de la máquina:
 *   owner-presence.json         lo último que contestó el sitio: `{ leidoAt, yo, presencias: [{ maquina, at }] }`
 *   owner-presence-sent.json    la última vez que se lanzó el envío de fondo, para no lanzarlo más de una vez por minuto
 *   owner-presence-verified.json  la hora del último mensaje que la conversación confirmó como tipeado por la persona
 *   owner-presence-left.json   la hora de la última marca de ausente: lo de antes no vuelve a viajar
 *
 * Sin sitio, sin la clave aprobada o sin red, no pasa nada: el silencio se mide como siempre, sólo en esta máquina.
 *
 * Consola: `node owner-presence.js sync` — manda la hora propia y guarda la de las otras. Sale 0 si guardó lo que contestó
 * el sitio y 1 si no; lo que no pudo, a la salida de errores.
 */
if (require.main === module) try { require('./script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const CACHE = 'owner-presence.json';
const ENVIADO = 'owner-presence-sent.json';
const VERIFICADO = 'owner-presence-verified.json';
const IDO = 'owner-presence-left.json';
// el envío de fondo sale a lo sumo una vez por minuto: los minutos del «ausente» son decenas
const CADA_MS = 60 * 1000;
// lo que espera owner-next a que el sitio conteste antes de decidir que el dueño está ausente
const ESPERA_MS = 8 * 1000;

const estadoDe = (o) => o.estado || require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js')).stateDir(o.home);
const SL = () => require(path.join(__dirname, '..', 'tools', 'office', 'site-link.js'));
const BR = () => require(path.join(__dirname, '..', 'tools', 'office', 'board-remote.js'));

function escribirAparte(file, valor) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify(valor)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

/** La dirección del sitio con el que la máquina trabaja: la de la copia del tablero, o `site.url` de la configuración. */
function sitioDe(estado) {
  try {
    const c = BR().leerCopia(estado);
    if (c && typeof c.site === 'string' && c.site) return c.site;
  } catch (_) { /* sin copia */ }
  const r = spawnSync(process.execPath, [path.join(__dirname, 'tycon-config.js'), 'get', 'site.url'], { input: '', encoding: 'utf8', timeout: 5000, windowsHide: true });
  return r.status === 0 ? String(r.stdout || '').trim() : '';
}

/** ¿La máquina puede hablar con el sitio? Con la clave aprobada. */
function conClave(estado) {
  try { return SL().readLinkState(estado) === 'aprobada'; } catch (_) { return false; }
}

// Un mensaje anotado por el gancho viaja sólo si la conversación dice que lo tipeó la persona: un mensaje programado (el
// despertador de una coordinadora) no viene envuelto, y el gancho lo ve antes de que la conversación anote su origen. El
// envío corre de fondo, después del gancho: espera hasta este tope a que la conversación lo anote, y si no, no viaja.
const CONFIRMA_MS = 10 * 1000;
const CONFIRMA_PASO_MS = 500;
// el mensaje de la conversación es el de la hora que anotó el gancho, con este margen: uno igual de otra hora no lo prueba
const MARGEN_MS = 30 * 1000;
const sha = (t) => require('crypto').createHash('sha256').update(String(t)).digest('hex');
// Un comando con barra: la conversación lo anota con sus etiquetas, y el gancho lo vio como `/comando argumentos`
const ETIQUETA = (n) => new RegExp(`<${n}>([\\s\\S]*?)</${n}>`);
const SOLO_ETIQUETAS = /^\s*(?:<(command-message|command-name|command-args)>[\s\S]*?<\/\1>\s*)+$/;
function comoLoTipeo(t) {
  if (!SOLO_ETIQUETAS.test(t)) return t;
  const nombre = (ETIQUETA('command-name').exec(t) || [])[1];
  if (!nombre || !nombre.startsWith('/')) return t;
  return `${nombre} ${(ETIQUETA('command-args').exec(t) || [])[1] || ''}`.trim();
}
const textoDe = (r) => {
  const c = r && r.message && r.message.content;
  if (typeof c === 'string') return c;
  if (!Array.isArray(c) || c.some((b) => b && b.type === 'tool_result')) return null;
  return c.filter((b) => b && b.type === 'text').map((b) => b.text).join('\n');
};

// El texto llano de un mensaje: sin los bloques que la extensión del editor antepone (el archivo abierto, lo seleccionado)
// si queda algo después de ellos, y con los espacios juntados. La conversación guarda esos bloques aparte, y unirlos no da
// siempre el mismo texto que vio el gancho.
const BLOQUE_DEL_EDITOR = /^\s*<([a-z][\w-]*)\b[^>]*>[\s\S]*?<\/\1>\s*/i;
function llano(s) {
  let t = String(s);
  for (let m = BLOQUE_DEL_EDITOR.exec(t); m && t.slice(m[0].length).trim(); m = BLOQUE_DEL_EDITOR.exec(t)) t = t.slice(m[0].length);
  return t.replace(/\s+/g, ' ').trim();
}
/** La huella del texto llano de un mensaje (`llano`): la que se compara cuando la del texto entero no coincide. */
const huellaLlana = (texto) => sha(llano(texto));

// Lo que la persona escribe mientras la sesión trabaja queda como un adjunto `queued_command`, no como un renglón `user`
const textoDeBloques = (p) => (typeof p === 'string' ? p : Array.isArray(p) ? p.filter((b) => b && b.type === 'text').map((b) => b.text).join('\n') : null);
const enCola = (x) => x && x.type === 'attachment' && x.attachment && x.attachment.type === 'queued_command';

/**
 * ¿La conversación anotó el mensaje (`huella`, el sha256 de su texto; `llana`, la de su texto llano) como tipeado por la
 * persona? `'si'`, `'no'` (lo anotó como de un programa, o envuelto), `'todavia'` (no está) o `'ilegible'` (no se pudo
 * leer la conversación). El criterio del «aprobado» escrito (owner-approvals.js `TIPEADO`): origen humano, tipeado en la
 * consola o la extensión, nunca envuelto. Un turno que la conversación anota como no humano (`turnOrigin` programado, de
 * otra sesión, de un aviso; un `wakeupSource` del despertador o de un cron) no es de la persona aunque traiga el origen
 * humano. Un comando con barra queda anotado con sus etiquetas (`<command-name>`): se compara con el texto que vio el
 * gancho (`/comando argumentos`), y cuenta sólo con turno humano. Lo que escribe mientras la sesión trabaja cuenta con el
 * origen humano y `humanTurn` de su adjunto. En la app de escritorio, el aviso que la app pone adelante del mensaje no
 * cuenta como envoltura (owner-approvals.js `sinAvisoDeLaApp`): se mira lo que sigue.
 */
function mensajeDeLaPersona(o) {
  return mensajeConHora(o).v;
}

/**
 * Lo mismo que `mensajeDeLaPersona`, con la hora (ms) en que se escribió: `{ v, at }`, con `at` sólo si es `'si'` y la
 * conversación la anota. Es la de su renglón (la del adjunto, si quedó en cola), nunca posterior a `desde`: un mensaje que
 * se escribió con la sesión trabajando y se entregó después lleva la hora en que se escribió.
 */
function mensajeConHora({ transcript, huella, llana, desde }) {
  if (!transcript || !huella) return { v: 'todavia' };
  const OA = require('./owner-approvals.js');
  let rs;
  try {
    rs = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'jsonl-lines.js'))
      .leerDesdeElFinal(transcript, { tope: true, hasta: (_r, hora) => Number.isFinite(hora) && hora < desde - MARGEN_MS });
  } catch (_) { return { v: 'ilegible' }; }
  const cerca = (x) => { const t = Date.parse(x && x.timestamp); return Number.isFinite(t) && Math.abs(t - desde) <= MARGEN_MS; };
  const crudo = (x) => (enCola(x) ? textoDeBloques(x.attachment.prompt) : x && x.type === 'user' ? textoDe(x) : null);
  const coincide = (x) => {
    const t = crudo(x);
    if (t === null || !cerca(x)) return false;
    const tipeado = comoLoTipeo(t);
    return sha(tipeado.trim()) === huella || (Boolean(llana) && huellaLlana(tipeado) === llana);
  };
  const r = [...rs].reverse().find(coincide);
  if (!r) return { v: 'todavia' };
  if (!OA.turnoDeLaPersona(r)) return { v: 'no' };
  // la más vieja de las horas que anota la conversación y la del gancho
  const escrito = (h) => {
    const horas = [h, Date.parse(r.timestamp), desde].filter(Number.isFinite);
    return horas.length ? Math.min(...horas) : undefined;
  };
  if (enCola(r)) {
    const a = r.attachment;
    const texto = textoDeBloques(Array.isArray(a.prompt) ? OA.sinAvisoDeLaApp(r, a.prompt).contenido : a.prompt);
    return a.origin && a.origin.kind === 'human' && a.humanTurn === true && texto !== null && !OA.ENVUELTO.test(texto)
      ? { v: 'si', at: escrito(Date.parse(a.timestamp)) } : { v: 'no' };
  }
  if (r.isMeta === true || !r.origin || r.origin.kind !== 'human') return { v: 'no' };
  const c = r.message && r.message.content;
  const texto = Array.isArray(c) ? textoDe({ message: { content: OA.sinAvisoDeLaApp(r, c).contenido } }) : crudo(r);
  if (texto === null) return { v: 'no' };
  const comando = comoLoTipeo(texto) !== texto;
  const humano = comando ? r.turnOrigin === 'human' : (OA.TIPEADO[r.entrypoint] || []).includes(r.promptSource) && !OA.ENVUELTO.test(texto);
  return humano ? { v: 'si', at: escrito(NaN) } : { v: 'no' };
}

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * La hora propia (ms) que viaja, o null: la del último cuadro contestado, la del último mensaje que la conversación
 * confirma como tipeado por la persona (y queda en `owner-presence-verified.json`), o la de su última firma en persona
 * (ventana, terminal, click o mensaje: la de gates.log), la más nueva.
 */
async function horaPropia(estado, { esperaMs = CONFIRMA_MS } = {}) {
  const OA = require('./owner-away.js');
  const verificado = path.join(estado, VERIFICADO);
  const leerAt = (f) => { try { const t = Date.parse(JSON.parse(fs.readFileSync(f, 'utf8')).at); return Number.isFinite(t) ? t : null; } catch (_) { return null; } };
  let previa = leerAt(verificado);
  // lo ya confirmado se reconoce por la hora del gancho (`gancho`), no por la escrita, que puede ser anterior
  let ganchoPrevio = null;
  try { const g = Date.parse(JSON.parse(fs.readFileSync(verificado, 'utf8')).gancho); ganchoPrevio = Number.isFinite(g) ? g : null; } catch (_) { ganchoPrevio = null; }
  let j = null;
  try { j = JSON.parse(fs.readFileSync(path.join(estado, OA.TYPED_FILE), 'utf8')); } catch (_) { j = null; }
  const at = j && typeof j.at === 'string' ? Date.parse(j.at) : NaN;
  const yaVisto = ganchoPrevio !== null ? ganchoPrevio : previa;
  if (Number.isFinite(at) && (yaVisto === null || at > yaVisto)) {
    let si = j.origen === 'cuadro';
    // la hora que viaja es la de cuando se escribió el mensaje, no la de cuando llegó
    let hora = at;
    if (j.origen === 'mensaje') {
      for (let t = 0; ; t += CONFIRMA_PASO_MS) {
        const { v, at: escrito } = mensajeConHora({ transcript: j.transcript, huella: j.huella, llana: j.llana, desde: at });
        if ((v !== 'todavia' && v !== 'ilegible') || t >= esperaMs) { si = v === 'si'; if (si && Number.isFinite(escrito)) hora = escrito; break; }
        await esperar(CONFIRMA_PASO_MS);
      }
    }
    if (si) {
      const nueva = previa === null || hora > previa ? hora : previa;
      escribirAparte(verificado, { at: new Date(nueva).toISOString(), gancho: j.at });
      previa = nueva;
    }
  }
  const firma = OA.ultimaFirmaDelDueno(estado);
  const horas = [previa, firma].filter(Number.isFinite);
  return horas.length ? Math.max(...horas) : null;
}

/**
 * Manda la hora propia y guarda lo que contesta el sitio. `{ ok, motivo?, yo?, presencias? }`. Con la marca de ausente
 * puesta en esta máquina manda «me fui», y el sitio borra la hora de esta máquina: el «me voy» que la puso no tiene que
 * dar «presente» en las otras. `pedir` (las pruebas lo cambian): el pedido firmado de board-remote.js.
 */
async function sincronizar(o = {}) {
  const estado = estadoDe(o);
  const ahora = o.ahora == null ? Date.now() : o.ahora;
  if (!o.pedir && !conClave(estado)) return { ok: false, motivo: 'la máquina no tiene la clave aprobada en el sitio' };
  const site = o.site !== undefined ? o.site : sitioDe(estado);
  if (!site) return { ok: false, motivo: 'sin sitio (site.url)' };
  // la hora primero y la marca después: una marca puesta mientras se confirma el mensaje gana
  const propia = o.at !== undefined ? o.at : await horaPropia(estado, { esperaMs: o.esperaMs });
  let marca = null;
  try { marca = require('./owner-away.js').get({ estado, ahora }).mark; } catch (_) { marca = null; }
  const ido = path.join(estado, IDO);
  if (marca) escribirAparte(ido, { at: marca.setAt });
  // una hora de antes del último «me fui» no viaja: borrada la marca sin un mensaje nuevo, el «me voy» no vuelve a contar
  let fue = null;
  try { fue = Date.parse(JSON.parse(fs.readFileSync(ido, 'utf8')).at); } catch (_) { fue = null; }
  const at = marca || !Number.isFinite(propia) || (Number.isFinite(fue) && propia <= fue) ? null : propia;
  const pedir = o.pedir || BR().pedir;
  const r = await pedir(estado, site, { comando: 'presencia', ...(marca ? { ausente: true } : Number.isFinite(at) ? { at } : {}) });
  if (!r || r.clase !== 'ok') return { ok: false, motivo: (r && r.motivo) || 'el sitio no contestó' };
  const c = r.cuerpo || {};
  const yo = typeof c.yo === 'string' ? c.yo : null;
  const presencias = (Array.isArray(c.presencias) ? c.presencias : [])
    .filter((p) => p && typeof p.maquina === 'string' && Number.isFinite(p.at))
    .map((p) => ({ maquina: p.maquina.slice(0, 64), at: p.at }));
  if (!yo) return { ok: false, motivo: 'el sitio no dijo qué máquina es ésta' };
  escribirAparte(path.join(estado, CACHE), { leidoAt: new Date(ahora).toISOString(), yo, presencias });
  return { ok: true, yo, presencias };
}

/**
 * La presencia más nueva del dueño en OTRA máquina que esté en lo último leído del sitio: `{ maquina, at }` o null. Sólo
 * la de una máquina que no es ésta (`yo`, como la nombra el sitio), y sólo si es posterior a `desde` (ms).
 */
function otraMaquina(o = {}) {
  const estado = estadoDe(o);
  let j;
  try { j = JSON.parse(fs.readFileSync(path.join(estado, CACHE), 'utf8')); } catch (_) { return null; }
  if (!j || typeof j.yo !== 'string' || !Array.isArray(j.presencias)) return null;
  const desde = Number.isFinite(o.desde) ? o.desde : -Infinity;
  let mejor = null;
  for (const p of j.presencias) {
    if (!p || typeof p.maquina !== 'string' || p.maquina === j.yo || !Number.isFinite(p.at) || p.at <= desde) continue;
    if (!mejor || p.at > mejor.at) mejor = { maquina: p.maquina, at: p.at };
  }
  return mejor;
}

/** Corre `sync` y espera su fin, con tope: lo usa quien está por dar al dueño por ausente. true si terminó bien. */
function refrescar(o = {}) {
  const estado = estadoDe(o);
  if (!conClave(estado)) return false;
  // sin esperar a confirmar un mensaje propio: quien refresca quiere la hora de las otras máquinas, ya
  const r = spawnSync(process.execPath, [__filename, 'sync', '--state-dir', estado, '--no-wait'], { input: '', encoding: 'utf8', timeout: o.timeoutMs || ESPERA_MS, windowsHide: true });
  return r.status === 0;
}

/**
 * Lanza `sync` de fondo, sin esperarlo, a lo sumo una vez por minuto (`forzar`: aunque haya salido uno recién, como al
 * poner la marca de ausente). Lo llaman owner-away.js `noteTyped`, `set` y `status` con `refrescar` (owner-next y su
 * consola, que así mandan también una firma en persona): el gancho de cada mensaje no espera a la red.
 * Sin la clave aprobada no lanza nada. `lanzar` (las pruebas lo cambian): spawn.
 */
function avisar(o = {}) {
  const estado = estadoDe(o);
  const ahora = o.ahora == null ? Date.now() : o.ahora;
  if (!conClave(estado)) return false;
  const marca = path.join(estado, ENVIADO);
  // después de un envío forzado (la marca de ausente) el siguiente no espera el minuto: un «volví» enseguida tiene que salir
  if (!o.forzar) try {
    const j = JSON.parse(fs.readFileSync(marca, 'utf8'));
    const previa = Date.parse(j.at);
    if (j.forzado !== true && Number.isFinite(previa) && ahora - previa < CADA_MS && ahora >= previa) return false;
  } catch (_) { /* sin marca: se lanza */ }
  escribirAparte(marca, { at: new Date(ahora).toISOString(), ...(o.forzar ? { forzado: true } : {}) });
  const lanzar = o.lanzar || spawn;
  const hijo = lanzar(process.execPath, [__filename, 'sync', '--state-dir', estado], { detached: true, stdio: 'ignore', windowsHide: true });
  if (hijo && typeof hijo.unref === 'function') hijo.unref();
  return true;
}

module.exports = { CACHE, ENVIADO, VERIFICADO, IDO, CADA_MS, ESPERA_MS, sincronizar, otraMaquina, refrescar, avisar, horaPropia, mensajeDeLaPersona, mensajeConHora, huellaLlana, sha };

if (require.main === module) {
  const args = process.argv.slice(2);
  const i = args.indexOf('--state-dir');
  const estado = i >= 0 ? args[i + 1] : null;
  if (args[0] !== 'sync' || (i >= 0 && !estado)) {
    process.stderr.write('uso: owner-presence.js sync [--state-dir <carpeta>] [--no-wait]\n');
    process.exit(2);
  }
  const o = { ...(estado ? { estado } : { home: require('./real-home.js').casaDeLaCuenta() }), ...(args.includes('--no-wait') ? { esperaMs: 0 } : {}) };
  sincronizar(o).then((r) => {
    if (!r.ok) process.stderr.write(`owner-presence: ${r.motivo}\n`);
    process.exit(r.ok ? 0 : 1);
  }, (e) => { process.stderr.write(`owner-presence: ${e.message}\n`); process.exit(1); });
}
