#!/usr/bin/env node
/**
 * tycon-story-followup-link — PostToolUse hook (matcher: Write).
 *
 * Cuando el agente hace Write de un archivo `.md` que es una story Mary+GOLD
 * nueva CON campo `followup_of:` en el frontmatter, detecta las stories padre,
 * verifica si ya tienen el back-link `followed_up_by:` apuntando a esta story,
 * y emite un system-reminder para que el agente actualice las padres que
 * falten.
 *
 * El hook NO escribe los back-links — corre no-interactivo, solo dispara. La
 * escritura efectiva (con confirmación del dev) la hace el agente al leer el
 * reminder.
 *
 * Convención: `~/.tycon/harness/story-format.md` §1.2.
 *
 * La lectura del campo, la búsqueda de la madre (en todas las carpetas del repo, con el buscador de historias del
 * pipeline) y la comprobación del enlace de vuelta son las de `scripts/lib/followup-of.js` del arnés: las mismas
 * que usan la herramienta de enlaces y el control del frontmatter. Si el gancho no encuentra esa biblioteca, no dice
 * nada: el despachador ya avisa que no encuentra el arnés, y una copia del lector acá sería una segunda lectura.
 *
 * Output: system-reminder en stdout o nada. Exit 0 siempre (no bloqueante).
 *
 * Schema del evento Claude Code PostToolUse Write (stdin):
 *   {
 *     "hook_event_name": "PostToolUse",
 *     "tool_name": "Write",
 *     "tool_input": { "file_path": "/abs/path/file.md", "content": "..." },
 *     "session_id": "..."
 *   }
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

function readEvent() {
  try {
    const stdin = fs.readFileSync(0, 'utf8');
    if (!stdin) return null;
    return JSON.parse(stdin);
  } catch {
    return null;
  }
}

function emit(reminder) {
  process.stdout.write(`<system-reminder>\n${reminder}\n</system-reminder>\n`);
}

/**
 * La lectura de los enlaces del arnés: en el repo unido, tres carpetas arriba; con las skills en un clon aparte, en el
 * arnés que encuentra `harness-path.js` (de tycon-pipeline, en la misma carpeta de skills). Sólo vale una que ya trae
 * la búsqueda de la madre: un arnés viejo junto a skills nuevas cuenta como sin arnés. `null` si no hay ninguna.
 */
function cargarLectura() {
  const conBusqueda = (cargar) => {
    try {
      const fo = cargar();
      return fo && typeof fo.buscarMadres === 'function' && typeof fo.listaDeEnlaces === 'function' ? fo : null;
    } catch { return null; }
  };
  return conBusqueda(() => require(path.join(__dirname, '..', '..', '..', 'scripts', 'lib', 'followup-of.js')))
    || conBusqueda(() => require(path.join(__dirname, '..', '..', 'tycon-pipeline', 'scripts', 'lib', 'harness-path.js')).lib('scripts/lib/followup-of.js'));
}

/** El buscador de historias del pipeline, que vive al lado en la carpeta de skills. `null` si no está. */
function cargarBuscador() {
  try { return require(path.join(__dirname, '..', '..', 'tycon-pipeline', 'scripts', 'lib', 'story-discovery.js')); } catch { return null; }
}

// ============================================================
// Main
// ============================================================

const event = readEvent();
if (!event) process.exit(0);
if (event.tool_name !== 'Write') process.exit(0);

const ti = event.tool_input || {};
const filePath = ti.file_path || '';
const content = ti.content || '';

if (!filePath.endsWith('.md')) process.exit(0);

const home = os.homedir();
// la carpeta de Claude Code, de la definición de las skills (state-dir.js de tycon-pipeline, en la misma carpeta de skills)
const claudeDir = (() => { try { return require(path.join(__dirname, '..', '..', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js')).claudeDir(home); } catch (_) { return null; } })();
if (claudeDir && filePath.startsWith(claudeDir)) process.exit(0);
// el arnés por cualquiera de sus dos nombres, como segmento de ruta (escritos acá: las skills pueden
// vivir en un clon aparte sin scripts/ al lado — copia declarada en scripts/tests/fixtures/harness-place-names.json)
if (/(^|[\\/])(tycon-claude-guides|tycon-harness)([\\/]|$)/.test(filePath)) process.exit(0);

const FO = cargarLectura();
if (!FO) process.exit(0);

const partes = FO.partesDeHistoria(content);
if (!partes) process.exit(0);
const fm = partes.fm;

const hasStory = /^story:\s*\S/m.test(fm);
const hasEpic = /^epic:\s*\S/m.test(fm);
const hasStatus = /^status:\s*\S/m.test(fm);
if (!(hasStory && hasEpic && hasStatus)) process.exit(0);

const items = FO.listaDeEnlaces(fm, 'followup_of');
if (items.length === 0) process.exit(0);

const childStoryId = FO.escalarDe(fm, 'story') || path.basename(filePath, '.md');
const childTitle = FO.escalarDe(fm, 'title') || '(sin título)';

// una búsqueda que tira no rompe la sesión: sin búsqueda, no hay aviso
let busqueda;
try { busqueda = FO.buscarMadres(filePath, items, cargarBuscador()); } catch { process.exit(0); }
const storyDir = busqueda.donde;
const parentsNotFound = busqueda.noEncontradas;
const parentsMissingBacklink = busqueda.encontradas.filter((p) => {
  let madre = null;
  try { madre = FO.partesDeHistoria(fs.readFileSync(p.path, 'utf8')); } catch { /* sin leer: sin enlace */ }
  return !(madre && FO.tieneEnlaceDeVuelta(madre.fm, childStoryId));
});

if (parentsMissingBacklink.length === 0 && parentsNotFound.length === 0) {
  process.exit(0);
}

const today = new Date().toISOString().slice(0, 10);
const out = [];
out.push(
  `tycon-story-followup-link STORY-FOLLOWUP-detect: se creó una story con \`followup_of:\` ` +
    `pero las stories PADRE todavía no tienen el back-link \`followed_up_by:\`.\n`,
);
out.push(`   • Story hija: ${childStoryId} — ${childTitle}`);
out.push(`   • Archivo: ${filePath}\n`);

if (parentsMissingBacklink.length > 0) {
  out.push(`Padres a actualizar (agregar back-link \`followed_up_by:\` en su frontmatter):`);
  for (const p of parentsMissingBacklink) {
    const sumExcerpt = (p.item.summary || '').slice(0, 90);
    out.push(`   • ${p.id} → ${p.path}`);
    out.push(`     type: ${p.item.type || '(falta — pedir al dev)'} · summary: ${sumExcerpt}`);
  }
  out.push('');
  out.push(`Acción: para CADA padre, agregar este entry al campo \`followed_up_by:\` del frontmatter:`);
  out.push('');
  out.push('```yaml');
  out.push('followed_up_by:');
  out.push(`  - id: "${childStoryId}"`);
  out.push(`    date: "${today}"`);
  const firstItem = parentsMissingBacklink[0].item;
  out.push(`    type: "${firstItem.type || 'fix'}"`);
  const sum = (firstItem.summary || '...').replace(/"/g, "'");
  out.push(`    summary: "${sum}"`);
  out.push('```');
  out.push('');
  out.push(
    `Notas para el agente:\n` +
      `  1. Si la padre YA tiene un campo \`followed_up_by:\` con OTROS entries, ` +
      `AGREGÁ esta entry como nuevo bullet (no reemplaces el bloque entero).\n` +
      `  2. Si la padre NO tiene \`followed_up_by:\`, agregá el campo nuevo al frontmatter ` +
      `(después de \`followup_of:\` si la padre lo tiene, o después de \`depends_on:\` en ` +
      `cualquier caso).\n` +
      `  3. PEDÍ CONFIRMACIÓN al dev antes de editar cada padre — mostrale el patch propuesto. ` +
      `Si la padre es de un sprint firmado con cliente, el dev puede preferir loguear el ` +
      `cambio en su Change Log también.\n` +
      `  4. Si el \`summary\` del followup_of de la hija no describe bien el cambio, pedí al ` +
      `dev que lo aclare antes de propagarlo a la padre (single-source-of-truth — la prosa ` +
      `del back-link sale del followup_of, no se inventa).`,
  );
}

if (parentsNotFound.length > 0) {
  out.push('');
  out.push(
    `⚠ Padres declarados en \`followup_of:\` pero no encontrados en ${storyDir}: ${parentsNotFound.join(', ')}`,
  );
  out.push(
    `Verificá: (a) el id en \`followup_of:\` está bien escrito y matchea el campo ` +
      `\`story:\` del frontmatter de la padre (NO el filename), (b) la padre está dentro de ` +
      `esa carpeta. Si la padre vive en otro repo/path, el back-link no se puede ` +
      `mantener automáticamente — documentalo en prosa en la sección "Follow-ups y cambios ` +
      `post-firma" de la padre.`,
  );
}

out.push('');
out.push(
  `Si esto es un falso positivo (la story NO es follow-up sino solo dependency normal), ` +
    `remové el campo \`followup_of:\` y dejá solo \`depends_on:\`. Ver story-format.md §1.2 ` +
    `para la diferencia.`,
);

emit(out.join('\n'));
process.exit(0);
