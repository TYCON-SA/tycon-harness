#!/usr/bin/env node
'use strict';
/**
 * owner-key.js — la llave del dueño (T-1275): suspende al instante los controles del arnés en esta máquina, sin pedido al
 * perfil, sin pruebas ni pase. Es la misma suspensión que `approvals.suspended_until` del perfil (scripts/lib/suspension.js),
 * con lo mismo afuera: los frenos de producción y de seguridad, borrar y forzar, saltear la CI de main y nombrar o retirar
 * a la coordinadora siguen como siempre.
 *
 *   on --until <AAAA-MM-DD> --repos <repo>[,<repo>] [--reason <motivo>]
 *        pone la llave. La firma `owner-key` es sólo del dueño: su click en el cuadro de una decisión con código
 *        (`node scripts/lib/owner-decisions.js request owner-key -- on …`), o su terminal (`--terminal`). Nunca la
 *        ventana, un «aprobado» escrito ni la delegación, tampoco con la suspensión puesta.
 *   off  la saca antes de la fecha. No pide firma: vuelve a como estaba, que es lo más estricto.
 *   status  dice si hay llave, hasta cuándo y en qué repos.
 *
 * La llave vive en `<estado>/owner-approvals/llave.json`, en la carpeta que el freno de escrituras protege: sólo este
 * guion la escribe. Vale en esta máquina; en otra, otro click. Cada cambio queda anotado en
 * `<estado>/suspension/llave.jsonl` y en el registro común de firmas, y se avisa por los canales de la sesión.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const RAIZ = path.join(__dirname, '..', '..', '..');
const SUS = () => require(path.join(RAIZ, 'scripts', 'lib', 'suspension.js'));
const FIRMA = 'owner-key';
// las vías de una persona: el click anotado por el gancho de la herramienta, o su terminal
const DE_UNA_PERSONA = new Set(['click', 'terminal']);

function opcion(argv, nombre) {
  const i = argv.indexOf(nombre);
  return i >= 0 && argv[i + 1] !== undefined && !String(argv[i + 1]).startsWith('--') ? String(argv[i + 1]) : undefined;
}

/** Lo pedido por `on`, como lo escribe la llave: `{ valor }` o `{ problema }`. */
function pedido(argv, ahora = new Date()) {
  const until = opcion(argv, '--until');
  const lista = opcion(argv, '--repos');
  const repos = lista === undefined ? [] : lista.split(',').map((r) => r.trim()).filter(Boolean);
  const valor = { until, repos };
  const reason = opcion(argv, '--reason');
  const m = SUS().motivo(valor, ahora);
  if (m) return { problema: `la llave no vale: ${m}` };
  if (!SUS().vigente({ suspended_until: valor }, ahora).activa) {
    return { problema: `${until} ya pasó: una llave vencida no suspende nada` };
  }
  return { valor: { ...valor, ...(reason ? { reason: reason.replace(/\s+/g, ' ').trim().slice(0, 300) } : {}) } };
}

/** El texto en una línea que dice lo que hace la llave pedida. */
const resumenDe = (v) => `poner la llave en esta máquina hasta el ${v.until} en ${v.repos.join(', ')}${v.reason ? `: «${v.reason}»` : ''}`;

/**
 * Lo que dice el cuadro de la decisión (owner-decisions.js, tipo `owner-key`): `{ texto }` o `{ problema }`. `args` son
 * las palabras del guion: `on --until … --repos …`.
 */
function cuerpoDelCuadro(args) {
  if (!Array.isArray(args) || args[0] !== 'on') return { problema: 'la llave se pide con owner-key.js on --until <AAAA-MM-DD> --repos <repo>' };
  const p = pedido(args.slice(1));
  if (p.problema) return { problema: p.problema };
  const v = p.valor;
  return { texto: `¿Pongo la llave en esta máquina hasta el ${v.until} en ${v.repos.join(', ')}? Los controles del arnés quedan suspendidos ahí (no producción, borrado ni forzado)${v.reason ? `. «${v.reason}»` : ''}.` };
}

/** Anota un cambio de la llave en su historial; nunca tira. */
function anotar(home, fila) {
  try {
    const dir = SUS().carpeta(home);
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'llave.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), ...fila })}\n`);
    return true;
  } catch (_) { return false; }
}

/** Avisa por los canales de la sesión; sin canales, lo dice en pantalla. Nunca tira. */
function avisar(texto) {
  try {
    const notify = require(path.join(RAIZ, 'scripts', 'lib', 'notify.js'));
    const c = notify.canalesDeLaSesion();
    if (c.problema || !c.canales || !c.canales.length) { console.error(`⚠️ owner-key: el aviso no salió (${c.problema || 'la sesión no tiene canales'}); queda en el historial de la llave`); return; }
    const r = notify.avisar({ canales: c.canales, mail: c.mail, chat: c.chat, texto, lado: 'sesion' });
    if (!r || !r.entregado) console.error('⚠️ owner-key: el aviso no salió por ningún canal; queda en el historial de la llave');
  } catch (e) { console.error(`⚠️ owner-key: el aviso no salió (${e.message}); queda en el historial de la llave`); }
}

/** Escribe la llave de una vez (temporal y renombrar), con permisos sólo de la cuenta. */
function escribir(home, llave) {
  const ruta = SUS().rutaDeLaLlave(home);
  fs.mkdirSync(path.dirname(ruta), { recursive: true });
  const tmp = `${ruta}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify(llave, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, ruta);
  return ruta;
}

function on(argv, { home = os.homedir(), exigir, propia, aviso = avisar } = {}) {
  const p = pedido(argv);
  const antes = (via, registro) => {
    if (p.problema) return { codigo: 2, motivo: p.problema };
    // con la suspensión puesta la delegación no la firma (suspension.js SIGUEN_DEL_DUENO); acá, tampoco nada sin persona
    if (registro && !DE_UNA_PERSONA.has(registro.via)) return { codigo: 1, motivo: `la llave la pone sólo una persona, con su click (en Codex, su terminal) (volvió por ${registro.via})` };
    if (['delegacion', 'revision', 'avisado', 'automatica'].includes(via)) return { codigo: 1, motivo: `la llave la pone sólo una persona, con su click (en Codex, su terminal) (no por ${via})` };
    return null;
  };
  // un pedido que no vale no llega a la firma, tampoco en el chequeo previo: el guion lo niega antes de preguntar
  if (p.problema) { console.error(`🔒 owner-key on: ${p.problema}`); return 2; }
  const ow = require(path.join(RAIZ, 'scripts', 'lib', 'owner-window.js'));
  const r = (exigir || ow.exigir)({ firma: FIRMA, argv: process.argv.slice(1), resumen: p.valor ? resumenDe(p.valor) : '', propia, antes });
  if (r.codigo !== 0) { console.error(`🔒 owner-key on: la llave no se puso — ${r.motivo}`); return r.codigo === 2 ? 2 : 1; }
  if (!DE_UNA_PERSONA.has(r.via)) { console.error(`🔒 owner-key on: la llave la pone sólo una persona, con su click (en Codex, su terminal), y volvió por ${r.via}; no puse nada`); return 1; }
  const llave = { ...p.valor, puesta: new Date().toISOString(), via: r.via, sesion: r.sesion || propia || null, ...(r.registro && r.registro.decision ? { decision: r.registro.decision } : {}) };
  let ruta;
  try { ruta = escribir(home, llave); } catch (e) { console.error(`🔒 owner-key on: no pude escribir la llave (${e.code || e.message})`); return 1; }
  anotar(home, { accion: 'on', ...llave });
  const texto = `La llave puesta en esta máquina hasta el ${llave.until} en ${llave.repos.join(', ')}: los controles del arnés quedan suspendidos ahí (no producción, borrado ni forzado). Se saca antes con owner-key.js off.`;
  aviso(texto);
  console.log(`${texto}\n(${ruta})`);
  return 0;
}

function off({ home = os.homedir(), propia, aviso = avisar } = {}) {
  const ruta = SUS().rutaDeLaLlave(home);
  const antes = SUS().leerLlave(home);
  if (!antes) { console.log('No hay llave en esta máquina: no cambié nada.'); return 0; }
  try { fs.unlinkSync(ruta); } catch (e) { if (e.code !== 'ENOENT') { console.error(`owner-key off: no pude sacar la llave (${e.code || e.message})`); return 1; } }
  anotar(home, { accion: 'off', sesion: propia || null, era: antes });
  const texto = `La llave sacada en esta máquina (era hasta el ${antes.until} en ${(antes.repos || []).join(', ')}): los controles vuelven a como estaban.`;
  aviso(texto);
  console.log(texto);
  return 0;
}

function status({ home = os.homedir() } = {}) {
  const l = SUS().leerLlave(home);
  const v = SUS().deLaLlave({ home });
  if (!l) console.log('Sin llave en esta máquina.');
  else if (!v.activa) console.log(`La llave de esta máquina no rige (era hasta el ${l.until} en ${(l.repos || []).join(', ')}).`);
  else console.log(`La llave puesta hasta el ${v.hasta} en ${v.repos.join(', ')} (desde ${l.puesta || '?'}, por ${l.via || '?'}).`);
  return 0;
}

function main(argv) {
  const propia = require('./lib/session-id.js').resolveSessionId();
  const [accion, ...resto] = argv;
  if (accion === 'on') return on(resto, { propia });
  if (accion === 'off' && !resto.length) return off({ propia });
  if (accion === 'status' && !resto.length) return status();
  console.error('Uso: owner-key.js on --until <AAAA-MM-DD> --repos <repo>[,<repo>] [--reason <motivo>] [--terminal]\n     owner-key.js off\n     owner-key.js status\nLa llave se pide con: node scripts/lib/owner-decisions.js request owner-key -- on --until <AAAA-MM-DD> --repos <repo>');
  return 2;
}

module.exports = { FIRMA, pedido, resumenDe, cuerpoDelCuadro, on, off, status, main };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
