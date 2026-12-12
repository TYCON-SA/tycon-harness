#!/usr/bin/env node
/**
 * pipeline-cut-notice.js — gancho de SessionStart (se registra con `startup|resume|clear`, como todo aviso de arranque, y avisa sólo en
 * `startup` y `clear`): el aviso a la sesión nueva que arranca después
 * de un corte de sesión en un punto de control de una ejecución (marker.js cut, lib/session-cut.js).
 *
 * Busca los registros de corte vigentes cuya carpeta contiene la de la sesión, avisa el más nuevo (la historia, el
 * paso, el comando para adoptar la ejecución, qué releer, las condiciones del pedido y las órdenes del dueño) y nombra
 * los demás. Los registros que ya no valen (la sesión vieja siguió, o pasó un día) se borran.
 *
 * Calla al retomar o compactar (el corte es para una sesión nueva), sin id de sesión, sin registro, y con
 * TYCON_PIPELINE_CUT_NOTICE=0. Un error propio sale 0 con una línea a stderr: un aviso nunca frena el arranque.
 */
'use strict';

try { require('../lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
const fs = require('fs');
const path = require('path');

const RAIZ = path.resolve(__dirname, '..', '..');
const LIB = path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib');

function leerEvento() {
  try {
    const stdin = fs.readFileSync(0, 'utf8');
    return stdin ? JSON.parse(stdin) : null;
  } catch (_) { return null; }
}

// las dos carpetas con sus enlaces resueltos: en macOS /var es /private/var, y un lado puede venir de cada forma
const real = (d) => { try { return fs.realpathSync(d); } catch (_) { return path.resolve(d); } };
const contiene = (padre, hijo) => {
  const p = real(padre);
  const h = real(hijo);
  return h === p || h.startsWith(p.endsWith(path.sep) ? p : p + path.sep);
};
const hora = (iso) => { const d = new Date(iso); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

function aviso({ reg, marker, otros }, SC) {
  const paso = SC.NOMBRE_DEL_PASO[reg.paso] || reg.paso;
  const renglones = [
    `Corte de sesión del pipeline: la ejecución de la historia ${reg.story} se cortó en «${paso}» a las ${hora(reg.at)} para seguir en una sesión nueva.`,
    'Si vas a seguirla, antes de cualquier otra cosa:',
    `1. ${SC.comandoDe('marker.js', `adopt-session ${reg.sesion}`)}`,
    `2. Releé ${path.join(SC.SKILL_DIR, 'SKILL.md')} y ${path.join(SC.SKILL_DIR, SC.ARCHIVO_DEL_PASO[reg.paso] || '')}, y seguí con \`pipeline.js next\`.`,
  ];
  const c = marker.requestConditions;
  // cada texto anotado en un solo renglón: un salto de línea adentro no arma un renglón que parezca del aviso
  const plano = (t) => t.replace(/\s*[\r\n]+\s*/g, ' ').trim();
  if (c && typeof c.texto === 'string' && c.texto.trim()) renglones.push(`Condiciones del pedido: ${plano(c.texto)}`);
  const ordenes = Array.isArray(marker.ownerOrders) ? marker.ownerOrders.filter((o) => o && typeof o.texto === 'string') : [];
  if (ordenes.length) {
    renglones.push('Órdenes del dueño durante la ejecución, en orden:');
    ordenes.forEach((o, i) => renglones.push(`  ${i + 1}) ${o.paso ? `[en «${SC.NOMBRE_DEL_PASO[o.paso] || o.paso}»] ` : ''}${plano(o.texto)}`));
  }
  if (otros.length) {
    const lista = otros.map((o) => `${o.reg.story} (en «${SC.NOMBRE_DEL_PASO[o.reg.paso] || o.reg.paso}», sesión ${o.reg.sesion})`).join(', ');
    renglones.push(`Hay ${otros.length} corte${otros.length > 1 ? 's' : ''} más en esta carpeta: ${lista}.`);
  }
  return renglones.join('\n');
}

function main() {
  if (process.env.TYCON_EVAL_SANDBOX === '1' || process.env.TYCON_PIPELINE_CUT_NOTICE === '0') return;
  const ev = leerEvento();
  if (!ev) return;
  const sesion = ev.session_id || ev.sessionId || null;
  if (!sesion || !['startup', 'clear'].includes(ev.source)) return;
  const cwd = ev.cwd || process.cwd();
  const SC = require(path.join(LIB, 'session-cut.js'));
  const home = process.env.HOME || process.env.USERPROFILE || require('os').homedir();
  const estado = require(path.join(LIB, 'state-dir.js')).stateDir(home);
  const vigentes = [];
  for (const { archivo, reg } of SC.registros(estado)) {
    const v = SC.vigencia(reg, { estado });
    if (!v.vigente) {
      try { fs.unlinkSync(archivo); } catch (_) { /* otra sesión lo borró */ }
      continue;
    }
    if (reg.sesion === sesion || !reg.cwd || !contiene(reg.cwd, cwd)) continue;
    vigentes.push({ reg, marker: v.marker });
  }
  if (!vigentes.length) return;
  vigentes.sort((a, b) => Date.parse(b.reg.at) - Date.parse(a.reg.at));
  const [el, ...otros] = vigentes;
  process.stdout.write(`<system-reminder>\n${aviso({ ...el, otros }, SC)}\n</system-reminder>\n`);
}

try { main(); } catch (e) {
  try { process.stderr.write(`pipeline-cut-notice: ${String((e && e.message) || e).split('\n')[0]}\n`); } catch (_) { /* nada */ }
}
process.exit(0);
