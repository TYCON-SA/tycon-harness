#!/usr/bin/env node
/**
 * command-corpus.js — saca de los registros de sesiones de esta máquina cada comando de consola de los últimos días, y
 * lo deja en un archivo local, fuera de cualquier repo y de cualquier carpeta que se sincroniza.
 *
 * ── POR QUÉ EXISTE ───────────────────────────────────────────────────────────────────────────────────────────────
 * Varios frenos van a pasar a un lector común de comandos. Antes de que uno pase, hay que probar que no decide peor que
 * hoy en ningún comando real. Los comandos reales están en los registros de sesiones de Claude Code: esto los junta en
 * un corpus que la repetición (command-replay.js) le pasa al freno de hoy y al nuevo. La comparación se hace en cada
 * máquina, con el corpus de esa máquina.
 *
 * ── QUÉ HACE ─────────────────────────────────────────────────────────────────────────────────────────────────────
 * Recorre los registros de sesiones de la carpeta de Claude Code (cada proyecto, con sus subagentes) que cambiaron en
 * el período, y de cada uno saca los comandos de la herramienta de consola (Bash) que se pidieron en el período. Los
 * junta por comando y carpeta: cada renglón del corpus es `{ command, cwd, count, first, last }`, en JSON, uno por línea.
 * No ejecuta nada.
 *
 * 🔴 EL CORPUS NUNCA SE COMMITEA NI SE COPIA A UNA CARPETA QUE SE SINCRONIZA. Los comandos pueden traer secretos (una
 *    clave en una variable, una contraseña en una conexión). Por eso:
 *    · por omisión va a la carpeta del estado del arnés de esta máquina;
 *    · se niega a escribir adentro de un repo (una carpeta con `.git` arriba), en la nube (iCloud, OneDrive, Dropbox,
 *      Google Drive), en Documentos o el Escritorio de la casa, que la Mac sincroniza con iCloud, y en su Biblioteca,
 *      donde la Mac guarda iCloud Drive y las carpetas de la nube;
 *    · el archivo queda sólo para su dueño (permisos 600) y la salida de esta herramienta no muestra ningún comando.
 *
 * Uso:
 *   node scripts/tools/command-corpus.js [--days N] [--out <archivo>] [--now <fecha ISO>] [--json]
 *     --days  cuántos días hacia atrás (14 por omisión)
 *     --out   dónde escribir el corpus (por omisión, command-corpus/corpus.jsonl en la carpeta del estado)
 *     --now   hasta cuándo (por omisión, ahora): para repetir una extracción o para las pruebas
 * Salida: 0 escribió el corpus · 2 no pude (uso, lugar inseguro, sin registros o sin comandos en el período).
 * Un registro que no se puede leer entero se cuenta y se avisa. Los nombres cortos de Windows (DOCUME~1) no se resuelven.
 * Red: scripts/tests/command-corpus.test.js.
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');

const ROOT = path.join(__dirname, '..', '..');
const TH = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js'));

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_DAYS = 14;
// proyecto / sesión / subagents / workflows / flujo / registro: los revisores de un flujo quedan cinco carpetas abajo
const WALK_DEPTH = 6;
// los tramos de una ruta que dicen «esto se sincroniza con la nube»
const SYNCED_SEGMENT = /^(?:CloudStorage|iCloud Drive|iCloudDrive|OneDrive.*|Dropbox.*|Google Drive.*|My Drive|Mi unidad)$/i;

function usage(msg) {
  if (msg) process.stderr.write(`command-corpus.js: ${msg}\n`);
  process.stderr.write('uso: command-corpus.js [--days N] [--out <archivo>] [--now <fecha ISO>] [--json]\n');
  return 2;
}

function parseArgs(argv) {
  const o = {};
  const withValue = ['--days', '--out', '--now'];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (withValue.includes(a)) {
      if (i + 1 >= argv.length) return { error: `${a} necesita un valor` };
      o[a.slice(2)] = argv[++i];
    } else if (a === '--json') o.json = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else return { error: `no entiendo «${a}»` };
  }
  return o;
}

const defaultOut = (home) => path.join(TH.stateDir(home), 'command-corpus', 'corpus.jsonl');

/** La ruta con los enlaces resueltos hasta donde existe: un enlace no esconde un repo ni la nube. */
function realish(p) {
  const tail = [];
  let cur = path.resolve(p);
  for (;;) {
    try { return path.join(fs.realpathSync(cur), ...tail.reverse()); } catch { /* todavía no existe */ }
    const up = path.dirname(cur);
    if (up === cur) return path.resolve(p);
    tail.push(path.basename(cur));
    cur = up;
  }
}

/** Por qué no se puede escribir el corpus en `out`, o null si el lugar es seguro. */
function unsafePlace(out, home = os.homedir()) {
  const target = realish(out);
  const homeReal = realish(home);
  // sin distinguir mayúsculas: en el disco de la Mac y en Windows, `~/documents` es la misma carpeta que `~/Documents`
  const lower = target.toLowerCase();
  for (const [folder, why] of [['Documents', 'que la Mac sincroniza con iCloud'], ['Desktop', 'que la Mac sincroniza con iCloud'], ['Library', 'donde la Mac guarda lo que sincroniza con la nube (iCloud Drive y las demás)']]) {
    const synced = path.join(homeReal, folder).toLowerCase();
    if (lower === synced || lower.startsWith(synced + path.sep)) return `está en ${folder} de la casa, ${why}`;
  }
  const segment = target.split(path.sep).find((s) => SYNCED_SEGMENT.test(s));
  if (segment) return `está en una carpeta que se sincroniza con la nube («${segment}»)`;
  for (let dir = path.dirname(target); ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, '.git'))) return `está adentro de un repo (${dir})`;
    if (path.dirname(dir) === dir) break;
  }
  return null;
}

/** Los registros de sesiones que cambiaron desde `sinceMs`: cada `.jsonl` de cada proyecto, con sus subagentes. */
function sessionFiles(projectsDir, sinceMs) {
  const out = [];
  const walk = (dir, depth) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (depth > 0) walk(p, depth - 1); continue; }
      if (!e.isFile() || !e.name.endsWith('.jsonl')) continue;
      try { if (fs.statSync(p).mtimeMs >= sinceMs) out.push(p); } catch { /* se borró en el medio */ }
    }
  };
  walk(projectsDir, WALK_DEPTH);
  return out.sort();
}

/** Los comandos de consola de un renglón del registro: `[{ command, cwd, at }]` (vacío si no es un pedido de consola). */
function commandsOf(line, sinceMs, untilMs) {
  // la mayoría de los renglones no piden la consola: se descartan sin leer el JSON
  if (!line.includes('"tool_use"') || !line.includes('"Bash"')) return [];
  let rec;
  try { rec = JSON.parse(line); } catch { return []; }
  if (!rec || rec.type !== 'assistant' || !rec.message || !Array.isArray(rec.message.content)) return [];
  const at = Date.parse(rec.timestamp);
  if (Number.isNaN(at) || at < sinceMs || at > untilMs) return [];
  const out = [];
  for (const c of rec.message.content) {
    if (!c || c.type !== 'tool_use' || c.name !== 'Bash' || !c.input || typeof c.input.command !== 'string') continue;
    if (!c.input.command.trim()) continue;
    out.push({ command: c.input.command, cwd: typeof rec.cwd === 'string' ? rec.cwd : '', at: new Date(at).toISOString() });
  }
  return out;
}

/** Junta los comandos de todos los registros, por comando y carpeta. `{ entries, files, seen, unreadable }`. */
async function collect(files, sinceMs, untilMs) {
  const byKey = new Map();
  let seen = 0;
  let unreadable = 0;
  for (const file of files) {
    // se abre antes: el lector por renglones no avisa si el archivo no se puede leer, termina callado
    let fd;
    try { fd = fs.openSync(file, 'r'); } catch { unreadable += 1; continue; }
    const stream = fs.createReadStream(null, { fd, encoding: 'utf8' });
    let failed = false;
    stream.on('error', () => { failed = true; });
    const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
    try {
      for await (const line of rl) {
        for (const c of commandsOf(line, sinceMs, untilMs)) {
          seen += 1;
          const key = `${c.cwd}\u0000${c.command}`;
          const e = byKey.get(key);
          if (!e) byKey.set(key, { command: c.command, cwd: c.cwd, count: 1, first: c.at, last: c.at });
          else {
            e.count += 1;
            if (c.at < e.first) e.first = c.at;
            if (c.at > e.last) e.last = c.at;
          }
        }
      }
    } catch { failed = true; /* un registro que no se puede leer entero: queda lo leído, y se cuenta */ }
    if (failed) unreadable += 1;
  }
  const entries = [...byKey.values()].sort((a, b) => (a.first < b.first ? -1 : a.first > b.first ? 1 : 0));
  return { entries, files: files.length, seen, unreadable };
}

/** Escribe el corpus de una vez (temporal y renombrar), sólo para su dueño. */
function writeCorpus(out, entries) {
  fs.mkdirSync(path.dirname(out), { recursive: true, mode: 0o700 });
  const tmp = `${out}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, entries.map((e) => JSON.stringify(e)).join('\n') + (entries.length ? '\n' : ''), { mode: 0o600 });
  fs.renameSync(tmp, out);
  try { fs.chmodSync(out, 0o600); } catch { /* Windows: los permisos los da la carpeta de la persona */ }
}

/** Lee un corpus: `[{ command, cwd, count, first, last }]`. Tira si un renglón no se entiende. */
function readCorpus(file) {
  const out = [];
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    let e;
    try { e = JSON.parse(lines[i]); } catch { throw new Error(`el renglón ${i + 1} del corpus no es JSON`); }
    if (!e || typeof e.command !== 'string') throw new Error(`el renglón ${i + 1} del corpus no trae un comando`);
    out.push({ command: e.command, cwd: typeof e.cwd === 'string' ? e.cwd : '', count: Number.isInteger(e.count) && e.count > 0 ? e.count : 1, first: e.first || null, last: e.last || null });
  }
  return out;
}

async function main(argv, { home = os.homedir(), out: stdout = process.stdout } = {}) {
  const o = parseArgs(argv);
  if (o.error) return usage(o.error);
  if (o.help) { usage(); return 0; }
  const days = o.days === undefined ? DEFAULT_DAYS : Number(o.days);
  if (!Number.isFinite(days) || days <= 0) return usage('--days va con un número mayor que 0');
  const untilMs = o.now === undefined ? Date.now() : Date.parse(o.now);
  if (Number.isNaN(untilMs)) return usage('--now va con una fecha ISO (2026-12-12T00:00:00Z)');
  const sinceMs = untilMs - days * DAY_MS;
  const out = path.resolve(o.out || defaultOut(home));
  const unsafe = unsafePlace(out, home);
  if (unsafe) {
    process.stderr.write(`command-corpus.js: no escribo el corpus en ${out}: ${unsafe}. Los comandos pueden traer secretos; elegí con --out un archivo local fuera de los repos y de la nube.\n`);
    return 2;
  }
  const projectsDir = path.join(TH.claudeDir(home), 'projects');
  if (!fs.existsSync(projectsDir)) {
    process.stderr.write(`command-corpus.js: no hay registros de sesiones en ${projectsDir}\n`);
    return 2;
  }
  const files = sessionFiles(projectsDir, sinceMs);
  const r = await collect(files, sinceMs, untilMs);
  if (!r.entries.length) {
    process.stderr.write(`command-corpus.js: no hubo ningún comando de consola entre ${new Date(sinceMs).toISOString()} y ${new Date(untilMs).toISOString()} (${files.length} registro(s) mirados): no escribo un corpus vacío.\n`);
    return 2;
  }
  writeCorpus(out, r.entries);
  const summary = { out, since: new Date(sinceMs).toISOString(), until: new Date(untilMs).toISOString(), files: r.files, unreadable: r.unreadable, commands: r.seen, distinct: r.entries.length };
  if (o.json) stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  else {
    stdout.write(`Corpus escrito en ${out} (sólo para vos: no se commitea ni se copia a la nube).\n`
      + `Del ${summary.since.slice(0, 10)} al ${summary.until.slice(0, 10)}: ${r.seen} comando(s) de consola en ${r.files} registro(s) de sesión, ${r.entries.length} distinto(s) por comando y carpeta.\n`
      + (r.unreadable ? `Ojo: ${r.unreadable} registro(s) no se pudieron leer enteros; lo que quedó afuera no está en el corpus.\n` : '')
      + 'Para compararlos entre el freno de hoy y el nuevo: node scripts/tools/command-replay.js --corpus <ese archivo> --old … --new …\n');
  }
  return 0;
}

module.exports = { unsafePlace, sessionFiles, commandsOf, collect, writeCorpus, readCorpus, defaultOut, main };

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => {
    process.stderr.write(`command-corpus.js: no pude (${e && (e.code || e.message)})\n`);
    process.exitCode = 2;
  });
}
