#!/usr/bin/env node
'use strict';

/**
 * on-adversarial-result-write.js — el resultado del pase adversarial no declara limpia una lente sin su constancia.
 *
 * El resultado del pase (`<RUN_DIR>/step-05b-adversarial.json`) dice, lente por lente, si se midió. Una lente `medida`
 * sin hallazgos vale sólo con su carpeta `step-05b-probes/caza-<lente>` y un `COMO-SE-CORRIO.txt` no vacío al lado del
 * resultado: es la prueba de que se buscó. El cierre (`mark-adversarial-result`) ya lo exige, pero recién al cerrar;
 * este control lo mira al ESCRIBIR el archivo, con la misma regla (`comprobarLentes` de lib/adversarial-verdict.js).
 * Un resultado que declara limpia una lente sin constancia se frena ahí, con las lentes y el motivo, y con la forma de
 * escribirlo bien: esas lentes como `sin-medir`, con su motivo, que es un resultado válido.
 *
 * Mira las escrituras de la herramienta (Write, Edit, MultiEdit) cuyo archivo se llama `step-05b-adversarial.json`;
 * de Edit y MultiEdit, el archivo como queda después del cambio. Corre antes de editar, en el despachador
 * (`dispatch.js`, cadena `pre-edit`), y frena; un resultado que no es JSON también frena: no se puede decir qué
 * declara. La terminal la cubre workflow-lite.js, que escribe el archivo ya comprobado, y el cierre.
 */

const fs = require('fs');
const path = require('path');
if (require.main === module) try { require('./lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto

const io = require('./lib/story-gate-io.js');
const { comprobarLentes } = require('./lib/adversarial-verdict.js');

const ARCHIVO = 'step-05b-adversarial.json';
const EDITORES = new Set(['Edit', 'Write', 'MultiEdit']);
const VERDICT = path.join(__dirname, 'lib', 'adversarial-verdict.js');

function anotar(stateDir, sessionId, obj) {
  io.appendLog(stateDir, 'gates.log', sessionId, { name: 'adversarial-result-write', ...obj });
}

/** El texto del archivo como queda después de la escritura, o null si no se puede saber. */
function textoFinal(event, abs) {
  const ti = event.tool_input || {};
  if (event.tool_name === 'Write') return typeof ti.content === 'string' ? ti.content : null;
  let texto;
  try { texto = fs.readFileSync(abs, 'utf8'); } catch (_) { return null; }
  const cambios = event.tool_name === 'MultiEdit' ? (Array.isArray(ti.edits) ? ti.edits : []) : [ti];
  for (const c of cambios) {
    if (!c || typeof c.old_string !== 'string' || typeof c.new_string !== 'string') return null;
    texto = c.replace_all ? texto.split(c.old_string).join(c.new_string) : texto.replace(c.old_string, () => c.new_string);
  }
  return texto;
}

/** La hora del lanzamiento del pase de la corrida de esta sesión, en ms, o NaN. */
function lanzamiento(stateDir, sessionId) {
  try {
    const m = io.readMarker(stateDir, sessionId);
    return m && m.adversarial && m.adversarial.launchedAt ? Date.parse(m.adversarial.launchedAt) : NaN;
  } catch (_) { return NaN; }
}

function handle(event, opts = {}) {
  if (!event || !EDITORES.has(event.tool_name)) return null;
  const fp = event.tool_input && event.tool_input.file_path;
  // sin distinguir mayúsculas: en un disco que no las distingue, otra forma del nombre es el mismo archivo
  if (!fp || path.basename(String(fp)).toLowerCase() !== ARCHIVO) return null;
  const stateDir = opts.stateDir || io.DEFAULT_STATE_DIR;
  const sessionId = event.session_id || null;
  const cwd = (event.cwd && String(event.cwd)) || process.cwd();
  const abs = path.resolve(cwd, String(fp));
  const texto = textoFinal(event, abs);
  let obj = null;
  try { obj = texto === null ? null : JSON.parse(texto); } catch (_) { obj = null; }
  if (!obj) {
    anotar(stateDir, sessionId, { status: 'blocked', file: abs, reason: 'no-json' });
    return {
      block: [
        `🔴 FRENADO: ${abs} no queda como un JSON legible: no se puede decir qué lentes declara medidas.`,
        '   Salida: guardá lo que devolvió el pase en otro archivo, tal cual, y escribilo con las lentes comprobadas:',
        `     node ${VERDICT} comprobar <ese archivo> --out ${abs}`,
        '   Si lo que devolvió el pase tampoco es JSON (cortado, mezclado con otro texto), el pase no terminó: relanzalo.',
      ].join('\n') + '\n',
    };
  }
  const r = comprobarLentes(obj, { resultado: abs, repo: cwd, desde: lanzamiento(stateDir, sessionId) });
  if (!r.cambiadas.length) return null;
  anotar(stateDir, sessionId, { status: 'blocked', file: abs, lentes: r.cambiadas.map((c) => c.lens) });
  return {
    block: [
      `🔴 FRENADO: el resultado del pase declara limpia(s) ${r.cambiadas.length} lente(s) sin su constancia en disco:`,
      ...r.cambiadas.map((c) => `   · ${c.lens}: ${c.motivo}`),
      '   Una lente limpia vale sólo con step-05b-probes/caza-<lente>/COMO-SE-CORRIO.txt al lado del resultado.',
      '   «sin-medir», con su motivo, es un resultado válido: escribilo así, con las lentes comprobadas, desde un archivo aparte:',
      `     node ${VERDICT} comprobar <el JSON del pase> --out ${abs}`,
      '   El pase queda no medido: relanzalo, o anotalo como no medido. No escribas limpia una lente que no se buscó.',
    ].join('\n') + '\n',
  };
}

module.exports = { handle };

if (require.main === module) {
  let event = null;
  try { event = JSON.parse(fs.readFileSync(0, 'utf8') || 'null'); } catch (_e) { event = null; }
  let r = null;
  try { r = handle(event || {}); } catch (e) {
    // falla cerrado: no poder mirar el resultado no lo deja pasar
    r = { block: `🔴 FRENADO: no pude comprobar el resultado del pase (${(e && e.message) || e}).\n` };
  }
  if (r && r.block) { process.stderr.write(r.block); process.exit(2); }
  process.exit(0);
}
