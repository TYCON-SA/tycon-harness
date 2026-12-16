#!/usr/bin/env node
/**
 * owner-decisions.js — una decisión del dueño con un código: se pide, se muestra en un cuadro y se aplica al click, sin
 * que la sesión repita un comando.
 *
 *   pedir     → valida lo pedido con el chequeo previo de su guion (sin firmar nada) y guarda la decisión pendiente.
 *               Devuelve el cuadro: la pregunta termina en «(decisión <código> · sesión <id>)» y las opciones son
 *               «Sí, aprobar» y «No». El código sale de la huella de lo pedido (la pregunta y el comando): si algo cambia
 *               después de que la persona vio la pregunta, el código ya no coincide y no se aplica.
 *   alClick   → lo llama sólo el gancho de los clicks (owner-approval-record.js), después de anotar el click y sólo si lo
 *               lanzó la herramienta. Con «Sí, aprobar» recalcula la huella, toma la decisión una vez y corre el guion
 *               guardado con el pase de esa decisión; con «No» la cierra.
 *   paseDelGuion → lo llama `exigir` (owner-window.js) dentro de ese guion: el pase vale sólo con la decisión tomada por
 *               el gancho, el mismo comando y el click de la persona anotado por el gancho y sin usar, que se gasta acá.
 *               Sin huella del comando, sin vencimiento y sin mirar consolas de fondo: lo que garantiza que firmó la
 *               persona es lo mismo de siempre, que el click lo anota sólo el gancho de la herramienta.
 *
 * Las decisiones viven en `<estado>/owner-approvals/decisiones/`, que el freno de escrituras protege como el registro de
 * aprobaciones. La primera decisión es el arreglo rápido (`adhoc-lane`: `marker.js adhoc set`); el camino viejo de la
 * firma sigue andando al lado.
 *
 * Uso: node owner-decisions.js request adhoc-lane -- adhoc set '{"reason":"<qué y por qué>","datos":"sin-cambio","allowedFiles":["<ruta>"]}' [--for-session <id>] [--repo <carpeta>]
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..', '..');
const MARKER = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'marker.js');
const SESION = /^[\w-]+$/;
const CODIGO = /^[0-9a-f]{12}$/;
// el ambiente con que el gancho lanza el guion de la decisión; sin la decisión tomada por el gancho no vale nada
const PASE = 'TYCON_OWNER_DECISION';
const SELLO = /\(decisión ([0-9a-f]{12}) · sesión ([\w-]+)\)\s*$/;
// lo que tarda el guion de un arreglo rápido; el gancho tiene su propio tope (60 s)
const PLAZO_MS = 40 * 1000;

const TIPOS = {
  'adhoc-lane': {
    firma: 'adhoc-lane',
    // las firmas del mismo pedido que `adhoc set` puede pedir: el tope pasado y el rojo de CI son el mismo comando
    firmas: new Set(['adhoc-lane', 'adhoc-lane:sobre-cupo', 'adhoc-lane:ci-rojo']),
    forma: (args) => args[0] === 'adhoc' && args[1] === 'set',
    cuerpo: cuerpoDelArreglo,
  },
};

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const OA = () => require('./owner-approvals.js');
function carpeta(casa) { return path.join(OA().carpeta(casa), 'decisiones'); }
const archivo = (casa, codigo) => path.join(carpeta(casa), `${codigo}.json`);

/** La huella de lo pedido: el tipo, la sesión, la carpeta, el comando y la pregunta que ve la persona. */
function huella({ tipo, sesion, cwd, args, cuerpo }) {
  return sha(JSON.stringify({ tipo, sesion, cwd, args, cuerpo })).slice(0, 12);
}
const selloDe = (codigo, sesion) => `(decisión ${codigo} · sesión ${sesion})`;
function selloDeLaPregunta(pregunta) {
  const m = SELLO.exec(String(pregunta || ''));
  return m ? { codigo: m[1], sesion: m[2] } : null;
}

/** Lo que dice el cuadro de un arreglo rápido: el motivo, la lista y el cupo, como la ventana de hoy. */
function cuerpoDelArreglo(args) {
  // la forma JSON, la de una sesión: la de banderas va sólo con --terminal, y una decisión no va por la terminal
  let payload;
  try { payload = JSON.parse(String(args[2] || '')); } catch (e) { return { problema: `el pedido va en JSON, como desde una sesión (${e.message})` }; }
  const reason = String((payload && payload.reason) || '').replace(/\s+/g, ' ').trim();
  const lista = Array.isArray(payload && payload.allowedFiles) ? payload.allowedFiles.map(String) : [];
  if (!reason || !lista.length) return { problema: 'el arreglo rápido necesita el motivo y la lista de archivos' };
  const i = args.indexOf('--for-session');
  const para = i >= 0 ? ` para la sesión ${args[i + 1]}` : '';
  const archivos = `${lista.length} archivo${lista.length === 1 ? '' : 's'} (${lista.slice(0, 3).map((f) => path.basename(f)).join(', ')}${lista.length > 3 ? ', …' : ''})`;
  const cupo = payload.maxFiles !== undefined ? ` · hasta ${payload.maxFiles} de implementación` : '';
  return { texto: `¿Abro el arreglo rápido${para}? «${reason}» · ${archivos}${cupo}.` };
}

/**
 * Pide una decisión: `{ ok, codigo, pregunta, cuadro }` o `{ ok: false, motivo }`. `comprobar` corre el chequeo previo
 * del guion (las pruebas lo cambian); sin un sí del chequeo no se guarda nada: el dueño no aprueba algo que se va a negar.
 */
function pedir({ casa, tipo, args, cwd, sesion, ahora = Date.now(), comprobar = chequeoDelGuion } = {}) {
  const t = TIPOS[tipo];
  if (!t) return { ok: false, motivo: `no conozco la decisión «${tipo}»; las que hay: ${Object.keys(TIPOS).join(', ')}` };
  if (!SESION.test(String(sesion || ''))) return { ok: false, motivo: 'sin sesión no sé a qué pestaña va el cuadro' };
  args = (args || []).map(String);
  if (!t.forma(args)) return { ok: false, motivo: `la decisión ${tipo} es el comando ${tipo === 'adhoc-lane' ? 'adhoc set' : tipo}` };
  if (args.includes('--terminal')) return { ok: false, motivo: 'una decisión con código no va por la terminal: sacá --terminal' };
  const c = t.cuerpo(args);
  if (c.problema) return { ok: false, motivo: c.problema };
  cwd = path.resolve(cwd || process.cwd());
  const ch = comprobar({ firma: t.firma, args, cwd, sesion, casa });
  if (!ch || !ch.ok) return { ok: false, motivo: ch && ch.niega ? `el guion lo niega antes de preguntar: ${ch.niega}` : `no pude comprobar el pedido con su guion (${(ch && ch.sinRespuesta) || 'no contestó'}): no pregunto algo que no sé si se puede aplicar` };
  const codigo = huella({ tipo, sesion, cwd, args, cuerpo: c.texto });
  const pregunta = `${c.texto} ${selloDe(codigo, sesion)}`;
  const d = { codigo, tipo, sesion, cwd, args, cuerpo: c.texto, pregunta, estado: 'pendiente', pedida: new Date(ahora).toISOString() };
  fs.mkdirSync(carpeta(casa), { recursive: true });
  try { fs.writeFileSync(archivo(casa, codigo), `${JSON.stringify(d, null, 2)}\n`, { flag: 'wx' }); } catch (e) {
    if (e.code !== 'EEXIST') return { ok: false, motivo: `no pude guardar la decisión (${e.code || e.message})` };
    // el mismo pedido dos veces es la misma decisión: si ya se usó, se pide cambiando algo, o se espera su resultado
    const vieja = leer(casa, codigo);
    const estado = vieja.ok ? estadoDe(casa, codigo) : 'ilegible';
    if (estado !== 'pendiente') return { ok: false, motivo: `esa misma decisión ya está ${estado}: no se vuelve a preguntar` };
  }
  return { ok: true, codigo, pregunta, cuadro: cuadroDe(pregunta) };
}

/** El cuadro tal cual: la pregunta con su sello y las dos opciones, sin agregados. */
function cuadroDe(pregunta) {
  const oa = OA();
  return { questions: [{ question: pregunta, header: 'Decisión', multiSelect: false, options: [
    { label: oa.APRUEBA, description: 'Se aplica en el momento, sin otro paso.' },
    { label: oa.NIEGA, description: 'No se aplica nada.' },
  ] }] };
}

/** El chequeo previo del guion, el mismo que corre la ventana antes de la firma (owner-window.js `comprobarConElGuion`). */
function chequeoDelGuion({ firma, args, cwd, sesion, casa }) {
  return require('./owner-window.js').comprobarConElGuion({ firma, palabras: ['marker.js', ...args], cwd, sesion, casa });
}

function leer(casa, codigo) {
  if (!CODIGO.test(String(codigo || ''))) return { ok: false, motivo: 'el código de la decisión no se lee' };
  let d;
  try { d = JSON.parse(fs.readFileSync(archivo(casa, codigo), 'utf8')); } catch (e) {
    return { ok: false, motivo: e.code === 'ENOENT' ? `no hay una decisión ${codigo} pedida` : `no pude leer la decisión ${codigo} (${e.code || e.message})` };
  }
  if (!d || typeof d !== 'object' || !TIPOS[d.tipo] || !Array.isArray(d.args)) return { ok: false, motivo: `la decisión ${codigo} no se lee` };
  // la huella de lo guardado tiene que ser su código: un pedido cambiado después de mostrarse no es el que vio la persona
  if (huella(d) !== codigo || d.pregunta !== `${d.cuerpo} ${selloDe(codigo, d.sesion)}`) return { ok: false, motivo: `la decisión ${codigo} cambió desde que se preguntó: no es lo que vio la persona` };
  return { ok: true, d };
}

/** Cambia el estado de la decisión una sola vez: la marca `<código>.<estado>` se crea sólo si no existe. */
function marcar(casa, codigo, estado, extra = {}) {
  try { fs.writeFileSync(path.join(carpeta(casa), `${codigo}.${estado}`), `${JSON.stringify({ ts: new Date().toISOString(), ...extra })}\n`, { flag: 'wx' }); return true; } catch (_) { return false; }
}
const tiene = (casa, codigo, estado) => fs.existsSync(path.join(carpeta(casa), `${codigo}.${estado}`));
function estadoDe(casa, codigo) {
  for (const e of ['aplicada', 'fallida', 'negada', 'tomada']) if (tiene(casa, codigo, e)) return e;
  return 'pendiente';
}

/**
 * Lo que hace el gancho con un cuadro ya anotado: por cada pregunta con sello de decisión, aplica o cierra. Devuelve los
 * avisos para la sesión (uno por decisión). `correr` lanza el guion (las pruebas lo cambian). `sesion` es la del evento
 * del cuadro; `herramienta`, la que anotó el click.
 */
function alClick({ casa, sesion, salida, herramienta, correr = correrElGuion } = {}) {
  const oa = OA();
  const todas = oa.respuestasDelCuadro(salida);
  if (!todas.ok) return [];
  const avisos = [];
  for (const [pregunta, respuesta] of todas.respuestas) {
    const s = selloDeLaPregunta(pregunta);
    if (!s) continue;
    const no = (motivo) => avisos.push(`La decisión ${s.codigo} no se aplicó: ${motivo}. El click no aprobó nada más; si todavía hace falta, la sesión la pide de nuevo.`);
    if (s.sesion !== sesion) { no('el cuadro lo mostró otra sesión que la que la pidió'); continue; }
    const l = leer(casa, s.codigo);
    if (!l.ok) { no(l.motivo); continue; }
    const d = l.d;
    if (d.sesion !== sesion || d.pregunta !== String(pregunta)) { no('la pregunta del cuadro no es la que se guardó'); continue; }
    if (respuesta === oa.NIEGA) {
      if (marcar(casa, s.codigo, 'negada')) avisos.push(`La persona dijo que no a la decisión ${s.codigo}: no se aplicó nada.`);
      continue;
    }
    if (respuesta !== oa.APRUEBA) { no('la opción elegida no es «Sí, aprobar»'); continue; }
    if (estadoDe(casa, s.codigo) !== 'pendiente' || !marcar(casa, s.codigo, 'tomada', { herramienta: herramienta || null })) { no(`ya estaba ${estadoDe(casa, s.codigo)}`); continue; }
    const r = correr({ casa, d });
    const dijo = String(r.salida || '').split('\n').map((x) => x.trim()).filter(Boolean).slice(-4).join(' · ').slice(0, 600);
    if (r.ok) { marcar(casa, s.codigo, 'aplicada'); avisos.push(`Decisión ${s.codigo} aplicada con el click de la persona: ${dijo || 'listo'}. No hace falta correr nada.`); }
    else { marcar(casa, s.codigo, 'fallida', { motivo: dijo }); no(`su guion salió ${r.status}${dijo ? ` (${dijo})` : ''}`); }
  }
  return avisos;
}

/** Corre el guion de la decisión con su pase, en su carpeta, con la sesión que la pidió y la casa de la cuenta. */
function correrElGuion({ casa, d }) {
  const env = { ...process.env, HOME: casa, USERPROFILE: casa, CLAUDE_CODE_SESSION_ID: d.sesion, [PASE]: d.codigo };
  delete env[require('./owner-window.js').PRECHEQUEO];
  const r = require('child_process').spawnSync(process.execPath, [MARKER, ...d.args], { cwd: d.cwd, env, encoding: 'utf8', timeout: PLAZO_MS, windowsHide: true });
  const salida = `${r.stdout || ''}\n${r.stderr || ''}`;
  if (r.error) return { ok: false, status: r.error.code === 'ETIMEDOUT' ? `por tiempo (${PLAZO_MS / 1000} s)` : r.error.code || 'sin correr', salida };
  return { ok: r.status === 0, status: r.status, salida };
}

/**
 * El pase dentro del guion: `{ ok, codigo, sesion, herramienta, aprobadaTs }` o `{ ok: false, motivo }`. Vale con la
 * decisión tomada por el gancho y no aplicada, el mismo comando (`argv` del guion: su ruta y sus palabras) y el click de
 * la persona a esa pregunta, anotado por el gancho de la herramienta y sin usar; el click se gasta acá.
 */
function paseDelGuion({ codigo, firma, argv, casa, sesion, cwd }) {
  const l = leer(casa, codigo);
  if (!l.ok) return { ok: false, motivo: l.motivo };
  const d = l.d;
  if (!TIPOS[d.tipo].firmas.has(firma)) return { ok: false, motivo: `la decisión ${codigo} es de ${d.tipo}, no de ${firma}` };
  if (estadoDe(casa, codigo) !== 'tomada') return { ok: false, motivo: `la decisión ${codigo} no la tomó el gancho del click (está ${estadoDe(casa, codigo)})` };
  // la misma sesión y la misma carpeta que la pidieron: el pase no firma lo de otra pestaña ni de otra copia
  if (sesion !== d.sesion) return { ok: false, motivo: `la decisión ${codigo} es de la sesión ${d.sesion}, no de ${sesion || 'una sin sesión'}` };
  if (path.resolve(String(cwd || '')) !== d.cwd) return { ok: false, motivo: `la decisión ${codigo} se pidió en otra carpeta` };
  const palabras = (argv || []).map(String);
  if (path.basename(palabras[0] || '') !== 'marker.js' || JSON.stringify(palabras.slice(1)) !== JSON.stringify(d.args)) return { ok: false, motivo: `el comando no es el de la decisión ${codigo}` };
  const oa = OA();
  let clicks;
  try { clicks = oa.leerSesion(casa, d.sesion); } catch (e) { return { ok: false, motivo: e.message }; }
  const click = clicks.reverse().find((r) => r && r.tipo === 'click' && r.pregunta === d.pregunta && r.respuesta === oa.APRUEBA && r.herramienta);
  if (!click) return { ok: false, motivo: `no hay un click de la persona anotado por el gancho para la decisión ${codigo}` };
  const g = oa.consumir(casa, click, { firma, sesion: d.sesion });
  if (!g.ok) return { ok: false, motivo: g.motivo };
  return { ok: true, codigo, sesion: d.sesion, herramienta: click.herramienta, aprobadaTs: click.ts || null, controlRemoto: click.control_remoto };
}

function main(argv) {
  const [accion, tipo, sep, ...args] = argv;
  if (accion !== 'request' || !tipo || sep !== '--') {
    process.stderr.write(`Uso: node owner-decisions.js request adhoc-lane -- adhoc set '{"reason":"<qué y por qué>","datos":"sin-cambio","allowedFiles":["<ruta>"]}' [--for-session <id>] [--repo <carpeta>]\n`);
    return 2;
  }
  const sesion = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'session-id.js')).resolveSessionId();
  const casa = require('./real-home.js').casaDeLaCuenta();
  const r = pedir({ casa, tipo, args, cwd: process.cwd(), sesion });
  if (!r.ok) { process.stderr.write(`owner-decisions: no pregunté nada — ${r.motivo}\n`); return 1; }
  process.stdout.write(`${JSON.stringify(r.cuadro, null, 2)}\n`);
  process.stderr.write(`Mostrá este cuadro tal cual con la herramienta de preguntas (la pregunta entera, con su sello, y las dos opciones sin agregados). Al click, el gancho aplica la decisión ${r.codigo}: no corras el comando.\n`);
  return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { PASE, TIPOS, carpeta, huella, selloDeLaPregunta, pedir, cuadroDe, leer, estadoDe, alClick, correrElGuion, paseDelGuion, main };
