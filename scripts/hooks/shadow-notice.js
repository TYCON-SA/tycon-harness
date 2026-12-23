#!/usr/bin/env node
'use strict';
/**
 * shadow-notice.js — SessionStart: avisa cuando una regla en sombra venció o está por vencer, con su ficha.
 *
 * Una regla en sombra (scripts/lib/shadow-mode.js) anota lo que habría frenado, sin frenar, hasta su fecha de salida. Al
 * vencer no cambia nada sola: sigue en sombra hasta que decide la persona que nombra el perfil del equipo. Sin este
 * aviso, la fecha pasa sin que nadie lo vea y la regla queda en sombra para siempre.
 *
 * Una línea por regla, sólo para las que vencieron o vencen en `DIAS_ANTES` días o menos:
 *   · vencida: cuántas veces habría frenado, en cuántas sesiones, desde cuándo, y quién decide entre frenar, retirar o
 *     prorrogar una vez;
 *   · por vencer: lo mismo, con los días que faltan.
 * Hasta `MAX_LINEAS` y «(+N más)». Sin reglas por vencer calla, y no abre el registro de frenos, que pesa megas.
 *
 * En una máquina sin historial (sin registro de frenos, o vacío) también calla: no tiene ninguna medición que mostrar, y
 * «habría frenado 0 veces» se leería como medido. Decide quien tiene los números; una instalación nueva no los tiene, y
 * su arranque tiene que ser callado (clean-machine). Se mira el tamaño del registro, no su texto.
 *
 * Fail-open total: un error sale 0 y mudo. Un aviso nunca frena el arranque.
 * Apagado: TYCON_SHADOW_NOTICE=0 · Para las pruebas: TYCON_SHADOW_NOTICE_TREE (el árbol con el perfil del equipo) y
 * TYCON_SHADOW_NOTICE_NOW (el reloj).
 */
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const DIAS_ANTES = 3;
const MAX_LINEAS = 5;
const readVar = (() => {
  try {
    const { readEnv } = require(path.join(ROOT, 'scripts', 'lib', 'legacy-names.js'));
    return (n) => readEnv(n, { where: 'scripts/hooks/shadow-notice.js' });
  } catch { return (n) => process.env[n]; }
})();

const veces = (n) => `${n} ${n === 1 ? 'vez' : 'veces'}`;
const sesiones = (n) => `${n} ${n === 1 ? 'sesión' : 'sesiones'}`;
const diasHasta = (until, hoy) => Math.round((Date.parse(`${until}T00:00:00Z`) - Date.parse(`${hoy}T00:00:00Z`)) / 864e5);

/** Las líneas del aviso: `[]` si no hay reglas en sombra vencidas o por vencer. */
function lines({ home = os.homedir(), tree = null, now = Date.now() } = {}) {
  const SM = require(path.join(ROOT, 'scripts', 'lib', 'shadow-mode.js'));
  const fichas = SM.report({ home, tree, now, which: (e, hoy) => diasHasta(e.until, hoy) <= DIAS_ANTES })
    .filter((f) => !f.ignored);
  if (!fichas.length || !SM.hasHistory(home)) return [];
  const out = fichas.map((f) => {
    const ficha = `habría frenado ${veces(f.times)} en ${sesiones(f.sessions)} desde el ${f.from}`;
    if (f.expired) {
      return `⏰ regla en sombra ${f.guard}/${f.rule}: venció el ${f.until} y sigue en sombra; ${ficha}; `
        + `decide ${f.decides}: frenar, retirar${f.extended ? ' (ya se prorrogó una vez)' : ' o prorrogar una vez'} (node scripts/lib/shadow-mode.js report)`;
    }
    const n = diasHasta(f.until, SM.today(now));
    return `⏳ regla en sombra ${f.guard}/${f.rule}: vence en ${n} ${n === 1 ? 'día' : 'días'} (${f.until}); ${ficha}; decide ${f.decides}`;
  });
  if (out.length <= MAX_LINEAS) return out;
  return [...out.slice(0, MAX_LINEAS), `(+${out.length - MAX_LINEAS} más: node scripts/lib/shadow-mode.js report)`];
}

function main() {
  if (readVar('TYCON_SHADOW_NOTICE') === '0') return;
  const tree = readVar('TYCON_SHADOW_NOTICE_TREE') || null;
  const fijo = Date.parse(readVar('TYCON_SHADOW_NOTICE_NOW') || '');
  const out = lines({ tree, now: Number.isNaN(fijo) ? Date.now() : fijo });
  if (out.length) process.stdout.write(`${out.join('\n')}\n`);
}

module.exports = { lines, DIAS_ANTES, MAX_LINEAS };

if (require.main === module) {
  try { main(); } catch (_) { /* un aviso nunca frena el arranque */ }
  process.exit(0);
}
