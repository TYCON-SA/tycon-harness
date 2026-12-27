#!/usr/bin/env node
'use strict';
/**
 * console-write-notice.js — el aviso de escritura por consola. Cuando una sesión escribió por consola un archivo que git
 * sigue en un repo del arnés, se le dice, una vez por sesión y en un renglón, que los archivos se escriben con Edit o
 * Write (en Codex, apply_patch). No frena, no pregunta y no cambia lo que decide ningún freno.
 *
 * Lo aprobó el dueño del arnés el 27/12/2026 (decisión 305), por 14 días desde que entra a main: pasado `UNTIL` no avisa
 * ni cuenta más. `UNTIL` es el único lugar con la fecha; si el merge se demora, se corre en el mismo pedido.
 *
 * Corre después del comando, desde el gancho de avisos de después de cada comando (extension-notices.js, en Claude Code
 * y en Codex): si el comando corrió, ningún freno lo paró. Qué escribe lo lee el mismo lector del freno de escrituras,
 * sin cambiarlo. No avisa por:
 *   · lo que cae en una carpeta temporal, fuera de un repo, o en un archivo que git no sigue (uno nuevo o uno ignorado);
 *   · una ruta que el lector no resuelve: no se sabe qué archivo es;
 *   · lo que sale de un programa o de un guion (`node x.js > a.md`, `npm run …`, `git show … > a`): no se escribió a mano;
 *   · un repo de producto: un control nuevo empieza por el arnés.
 *
 * Cada vez que habría avisado anota en el registro de frenos una línea del freno de escrituras con la regla `escritura` y
 * el veredicto `aviso` (el freno, antes del comando, anota esa regla sólo como `paso`): la huella del comando y la
 * sesión, nunca su texto, porque ese registro sube al buzón. El aviso a la sesión sale una vez; lo recuerda el gancho.
 * El conteo: `node console-write-notice.js report [--json]` (veces, sesiones, desde cuándo y hasta cuándo).
 */
if (require.main === module) try { require('./script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
const fs = require('fs');
const os = require('os');
const path = require('path');

// el último día que avisa: el merge previsto (27/12/2026) más 14 días
const UNTIL = '2027-01-10';
// la marca de «ya se dijo en esta sesión», entre las del gancho de avisos
const KEY = 'console-write/tracked-file';
const GUARD = 'on-bash-write-gate';
const RULE = 'escritura';
const VERDICT = 'aviso';

const GATE_LIB = path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib');

const today = (now) => new Date(now).toISOString().slice(0, 10);
/** ¿Ya venció? Desde el día siguiente a `UNTIL`, no avisa ni cuenta. */
const expired = (now = Date.now()) => today(now) > UNTIL;

// Sin ninguna de estas formas el lector no ve una escritura: no se lo carga (pesa unas decenas de milisegundos)
const MAY_WRITE = /[>]|\b(?:tee|cp|mv|sed|perl|dd|install|rsync|curl|wget|python[0-9.]*|node|ruby|truncate|ln|tar|unzip|patch|awk|Set-Content|Add-Content|Out-File|Copy-Item|Move-Item|New-Item)\b/i;

// lo que va antes del programa: variables, prefijos que no cambian quién escribe
const PREFIXES = /^(?:(?:[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\S*)\s+)|(?:sudo|env|time|nohup|command|exec|nice|builtin|then|do|else|!)\s+|timeout\s+\S+\s+)+/;
// los programas cuya salida es la que generan ellos: lo que escriben no se escribió a mano
const PROGRAMS = new Set(['npm', 'npx', 'pnpm', 'pnpx', 'yarn', 'bun', 'bunx', 'make', 'dotnet', 'go', 'cargo', 'git', 'gh', 'az', 'docker']);
// los intérpretes: generan cuando corren un guion de un archivo, no cuando el código va en el comando (`-c`, `-e`, `-`)
const RUNNERS = new Set(['node', 'nodejs', 'python', 'python3', 'bash', 'sh', 'zsh', 'ruby', 'deno', 'tsx', 'ts-node', 'pwsh', 'powershell', 'perl']);
const SCRIPT = /\.(?:m?js|cjs|ts|py|sh|rb|ps1|pl)$/i;

const programOf = (words) => path.posix.basename(String(words[0] || '').replace(/\\/g, '/')).toLowerCase().replace(/\.exe$/, '');

/** ¿El tramo es un programa o un guion que genera lo que escribe? */
function generates(text, sp) {
  let words;
  try { words = sp.tokens(String(text).trim().replace(PREFIXES, '')); } catch (_) { return false; }
  const prog = programOf(words);
  if (PROGRAMS.has(prog)) return true;
  // un guion corrido directo (`./scripts/gen.sh`, `scripts\gen.ps1`)
  if (SCRIPT.test(prog) && /[\\/]/.test(String(words[0]))) return true;
  if (!RUNNERS.has(prog)) return false;
  // `python3 -m modulo`: un módulo que genera
  if (words.slice(1).includes('-m')) return true;
  const first = words.slice(1).find((w) => !w.startsWith('-'));
  // `node -e "…"`: la primera palabra sin guion es el código, no un guion
  const inline = words.slice(1).some((w) => /^-(?:[A-Za-z]*[ce]|-eval)$/.test(w));
  return !inline && Boolean(first) && SCRIPT.test(first);
}

// las carpetas temporales de la máquina (también un clon descartable que viva ahí): lo que cae ahí no se avisa. Lo que
// cae en otra carpeta sin repo ya no se avisa por eso
function tempRoots() {
  const roots = [os.tmpdir(), process.env.TEMP, process.env.TMP].filter(Boolean);
  const out = new Set();
  for (const r of roots) {
    out.add(path.resolve(r));
    try { out.add(fs.realpathSync(r)); } catch (_) { /* no existe en esta máquina */ }
  }
  return [...out];
}
const inside = (file, dir) => {
  const rel = path.relative(dir, file);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

/** La raíz del repo git que contiene la ruta (la primera carpeta con `.git`), o null. Sin correr git. */
function repoRootOf(file) {
  let dir = path.dirname(file);
  for (let i = 0; i < 64; i++) {
    if (fs.existsSync(path.join(dir, '.git'))) return dir;
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
  return null;
}

/** De estas rutas relativas a `root`, las que git sigue; `null` si git no contestó (no se sabe). */
function trackedIn(root, rels) {
  // la copia la armó quien escribe el comando: se lee como lee un freno una copia ajena
  const r = require('./clean-git-env.js').gitEnCopiaAjena(root, ['ls-files', '-z', '--', ...rels], { timeout: 5000 });
  if (!r.ok || typeof r.raw !== 'string') return null;
  return new Set(r.raw.split('\0').filter(Boolean));
}

/**
 * Los archivos que el comando escribe a mano y git sigue en un repo del arnés: `[{ abs, root, rel }]`. Las pruebas
 * cambian `isHarnessRepo` (la raíz → ¿es del arnés?) y `tempDirs` (las carpetas temporales).
 */
function trackedWrites(command, { cwd = process.cwd(), platform = process.platform, isHarnessRepo = null, tempDirs = null } = {}) {
  const cmd = String(command || '');
  // lo que sólo tira la salida o la junta (`2>/dev/null`, `2>&1`) no escribe nada
  if (!cmd.trim() || !MAY_WRITE.test(cmd.replace(/\d*>>?\s*(?:&\d|\/dev\/null\b)/g, ''))) return [];
  const sp = require('./shell-parse.js');
  const { nativePath } = require(path.join(GATE_LIB, 'path-shape.js'));
  const { resolverCd } = require(path.join(GATE_LIB, 'bash-gate-commands.js'));
  const { leadingCd } = require(path.join(GATE_LIB, 'bash-gate-words.js'));
  const { destinosResueltos } = require(path.join(GATE_LIB, 'bash-gate-scripts.js'));
  const { extractWriteTargets } = require(path.join(GATE_LIB, 'bash-gate-targets.js'));
  const keep = () => true;
  const base = nativePath(cwd, platform);
  // la carpeta donde caen las rutas relativas, si el `cd` del comando se sigue (la misma regla del freno de escrituras);
  // si no se sigue (`cd "$T"` con T de un `mktemp`), una ruta relativa puede caer en cualquier lado y no se avisa
  const cd = resolverCd(cmd, base);
  // sin los cuerpos de los heredocs (`s`, como lo lee el freno) ni el texto entre comillas: un `cd` escrito ahí no corre
  const sinTextos = String(cd.s || cmd).replace(/'[^']*'|"[^"]*"/g, '""');
  const conCd = /(^|[^\w./-])(?:cd|pushd|popd)(?=[\s;&|)]|$)/.test(sinTextos);
  const followed = !conCd || cd.forma === 'minima' || cd.forma === 'medio'
    || (cd.forma === 'hoy' && Boolean(leadingCd(cmd)) && !/(?:pushd|popd)/.test(sinTextos));
  const dir = (followed && cd.dir) || base;
  const relative = (raw) => !/^(?:[\\/~$]|[A-Za-z]:)/.test(String(raw));
  // lo que escribe un programa o un guion, y la copia de eso a otro lado (`gen.sh > /tmp/x && cp /tmp/x a`)
  const generated = new Set();
  for (const seg of sp.segmentos(cmd)) {
    let copiesGenerated = false;
    if (!generates(seg.texto, sp)) {
      let words = [];
      try { words = sp.tokens(String(seg.texto).trim().replace(PREFIXES, '')); } catch (_) { words = []; }
      copiesGenerated = ['cp', 'mv'].includes(programOf(words)) && words.slice(1, -1).some((w) => generated.has(w));
      if (!copiesGenerated) continue;
    }
    for (const raw of extractWriteTargets(seg.texto, { keep })) generated.add(raw);
  }
  const temps = tempDirs || tempRoots();
  const byRoot = new Map();
  for (const d of destinosResueltos(cmd, dir, platform, { keep })) {
    if ((d.sinResolver && d.sinResolver.length) || d.temporal || d.alternativa || generated.has(d.raw)) continue;
    if (!followed && relative(d.raw)) continue;
    const abs = path.resolve(String(d.abs || ''));
    if (!d.abs || /^\/dev\//.test(abs) || temps.some((t) => inside(abs, t))) continue;
    const root = repoRootOf(abs);
    if (!root) continue;
    const rel = path.relative(root, abs).split(path.sep).join('/');
    if (!rel || rel.startsWith('.git/')) continue;
    if (!byRoot.has(root)) byRoot.set(root, new Set());
    byRoot.get(root).add(rel);
  }
  const harness = isHarnessRepo || ((root) => require('./harness-repo.js').esRepoDelArnes(root));
  const out = [];
  for (const [root, rels] of byRoot) {
    const tracked = trackedIn(root, [...rels]);
    // git que no contesta no es «no lo sigue»: en un repo del arnés se dice (el gancho lo avisa una vez por sesión), y el
    // conteo de esos días no queda en cero callado
    if (!tracked) {
      if (harness(root)) throw new Error(`git no contestó qué archivos sigue en ${path.basename(root)}`);
      continue;
    }
    if (!tracked.size || !harness(root)) continue;
    for (const rel of rels) if (tracked.has(rel)) out.push({ abs: path.join(root, rel), root, rel });
  }
  return out;
}

/** El aviso, en un renglón. */
function noticeText(found) {
  const more = found.length > 1 ? ` y ${found.length - 1} más` : '';
  return `ℹ️ TYCON: escribiste por consola ${found[0].rel}${more}, un archivo que git sigue en el repo del arnés. `
    + 'Los archivos del repo se escriben con Edit o Write (en Codex, apply_patch); un temporal, con Write en tu carpeta temporal. '
    + 'Esto no frena y no se repite en esta sesión.';
}

/**
 * Para el evento de después de un comando: `null` (no hay nada que contar) o `{ found, text }`. `text` es null si ya se
 * dijo en la sesión (`alreadySaid`): igual se cuenta.
 */
function decide(event, { now = Date.now(), alreadySaid = false, isHarnessRepo = null, platform = process.platform, tempDirs = null } = {}) {
  if (expired(now)) return null;
  const e = event && typeof event === 'object' ? event : {};
  const cmd = e.tool_input && e.tool_input.command;
  if (typeof cmd !== 'string' || !cmd.trim()) return null;
  const found = trackedWrites(cmd, { cwd: e.cwd || process.cwd(), platform, isHarnessRepo, tempDirs });
  if (!found.length) return null;
  return { found, text: alreadySaid ? null : noticeText(found) };
}

/** Anota que habría avisado: la huella del comando y la sesión, nunca su texto. Nunca tira. */
function record(event, { home } = {}) {
  try {
    const e = event || {};
    require('./guard-record.js').anotar({ freno: GUARD, regla: RULE, veredicto: VERDICT, cmd: e.tool_input && e.tool_input.command, sesion: e.session_id, home });
  } catch (_) { /* anotar nunca cambia el aviso */ }
}

/**
 * El conteo: `{ times, sessions, from, until, expired, unreadable }`, desde el registro de frenos de la máquina. Sin
 * registro es cero; un registro que no se puede leer no es cero: `unreadable` dice por qué.
 */
function report({ home = os.homedir(), now = Date.now() } = {}) {
  const dir = require('../setup/harness/tycon-home.js').stateDir(home);
  let lines = [];
  let unreadable = null;
  try {
    lines = fs.readFileSync(path.join(dir, 'frenos.jsonl'), 'utf8').split('\n').filter((l) => l.includes(`"${GUARD}"`) && l.includes(`"${VERDICT}"`))
      .map((l) => { try { return JSON.parse(l); } catch (_) { return null; } })
      .filter((l) => l && l.freno === GUARD && l.regla === RULE && l.veredicto === VERDICT);
  } catch (e) {
    lines = [];
    if (!e || e.code !== 'ENOENT') unreadable = (e && (e.code || e.message)) || 'error';
  }
  const days = lines.map((l) => String(l.ts).slice(0, 10)).sort();
  return { times: lines.length, sessions: new Set(lines.map((l) => l.sesion).filter(Boolean)).size, from: days[0] || null, until: UNTIL, expired: expired(now), unreadable };
}

module.exports = { UNTIL, KEY, GUARD, RULE, VERDICT, expired, generates, trackedWrites, noticeText, decide, record, report };

if (require.main === module) {
  if (process.argv[2] !== 'report') {
    process.stderr.write('uso: console-write-notice.js report [--json]\n');
    process.exit(2);
  }
  const r = report();
  process.stdout.write(`${process.argv.includes('--json') ? JSON.stringify(r)
    : r.unreadable ? `aviso de escritura por consola: no pude leer el registro de frenos (${r.unreadable}); avisa hasta el ${r.until}`
    : `aviso de escritura por consola: habría avisado ${r.times} ${r.times === 1 ? 'vez' : 'veces'} en ${r.sessions} ${r.sessions === 1 ? 'sesión' : 'sesiones'}${r.from ? ` desde el ${r.from}` : ''}; ${r.expired ? 'venció' : 'avisa hasta'} el ${r.until}`}\n`);
}
