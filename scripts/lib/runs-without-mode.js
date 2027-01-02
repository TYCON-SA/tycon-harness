'use strict';
/**
 * runs-without-mode.js — los trabajos de esta máquina abiertos sin modo, con su carpeta y cuándo se tocaron por última vez.
 *
 * Se mira antes de poner una fecha en modes-launch.js: desde ese día, esos trabajos piden el modo. Va aparte porque el
 * sitio de la organización usa las fechas y no esta lista, que carga archivos que su imagen no trae.
 *
 * Uso: node scripts/lib/runs-without-mode.js
 * Sale 0 si no hay ninguno, 1 si hay o si algo no se pudo leer, y 2 mal llamado. No escribe nada.
 */
// el piso de Node: con uno viejo, este guion se vuelve a lanzar con el Node del arnés o lo dice en una línea
if (require.main === module) { try { require('./node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
const fs = require('fs');
const path = require('path');

/**
 * Las ejecuciones con historia y los caminos cortos de esta máquina que no llevan modo, primero lo último que se tocó:
 * `{ runs: [{ what, folder, touched }], expired, unreadable }`. `expired`: cuántos caminos cortos ya vencieron; seguirlos es
 * abrirlos otra vez, y ahí piden el modo. `unreadable`: los archivos que no se leyeron, que no son «no hay».
 */
function openRuns() {
  const IO = require('../../skills/tycon-pipeline/scripts/lib/story-gate-io.js');
  const dir = IO.DEFAULT_STATE_DIR;
  const active = path.join(dir, 'active');
  const lanes = IO.todosLosCarriles(dir);
  const unreadable = [...lanes.ilegibles];
  let files = [];
  try { files = fs.readdirSync(active).filter((f) => f.endsWith('.json')).sort(); } catch (e) { if (e.code !== 'ENOENT') unreadable.push(active); }
  const runs = [];
  for (const f of files) {
    const m = IO.readMarker(dir, f.slice(0, -'.json'.length));
    if (!m) unreadable.push(path.join(active, f));
    else if (!m.workMode) runs.push({ what: `historia ${m.storyId}`, folder: m.repoPath, touched: m.lastTouch || m.startedAt });
  }
  let expired = 0;
  for (const { archivo, carril: c, vigente } of lanes.carriles) {
    if (c.workMode) continue;
    if (!c.reason) unreadable.push(archivo); // le falta lo que dice qué es: no se sabe si venció
    else if (vigente) runs.push({ what: `camino corto «${c.reason}»`, folder: c.cwd, touched: c.lastTouch || c.declaredAt });
    else expired++;
  }
  const at = (r) => Date.parse(r.touched) || 0;
  return { runs: runs.sort((a, b) => at(b) - at(a)), expired, unreadable };
}

/**
 * Un renglón por trabajo y uno por archivo sin leer; sin ninguno, lo dice. El motivo de un camino corto lo escribió otro:
 * va sin caracteres de control, que en la terminal pueden tapar un renglón.
 */
function openRunsText({ runs, expired, unreadable }) {
  const clean = (t) => t.replace(/[\s\p{Cc}\p{Cf}]+/gu, ' ');
  const when = (t) => (Number.isFinite(Date.parse(t)) ? `tocado por última vez el ${new Date(t).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23' })}` : 'sin fecha');
  const lines = runs.map((r) => `  ${clean(`${r.what} · ${r.folder || 'sin carpeta'} · ${when(r.touched)}`)}`);
  lines.unshift(runs.length ? `Trabajos abiertos sin modo: ${runs.length}` : 'No hay trabajos abiertos sin modo.');
  if (expired) lines.push(`Caminos cortos vencidos sin modo: ${expired}. No cuentan: para seguirlos se abren otra vez, y ahí piden el modo.`);
  lines.push(...unreadable.map((f) => clean(`No pude leer ${f}: puede ser un trabajo sin modo.`)));
  return lines.join('\n');
}

if (require.main === module) {
  if (process.argv.length !== 2) {
    process.stderr.write('uso: runs-without-mode.js (sin opciones)\n');
    process.exitCode = 2;
  } else {
    const found = openRuns();
    process.stdout.write(`${openRunsText(found)}\n`);
    process.exitCode = found.runs.length || found.unreadable.length ? 1 : 0;
  }
}
