#!/usr/bin/env node
/**
 * on-publish-write.js — handler PostToolUse (Edit|Write) del despachador: el aviso temprano de los frenos de nombres
 *
 * POR QUÉ EXISTE. Los frenos de nombres en castellano, de nombres reales nuevos y de historia interna corren al
 * commitear: lo que traen se descubre tarde, con el trabajo ya armado, y hay que rehacer el commit. Este handler corre
 * esos mismos controles apenas se escribe o se edita un archivo del arnés, sobre ese archivo solo, y AVISA en el momento.
 * Nunca frena: el freno del commit y el del empuje siguen igual, con sus mismas reglas.
 *
 * CÓMO MIRA. Arma un índice aparte (la foto del commit de ahora más este archivo como está en el disco), sin tocar el
 * índice de la persona, y le corre a los controles su modo de commit con `--preview`: miran igual que en el commit y no
 * anotan nada en el registro de frenos (un aviso no es un freno). Sólo en un árbol del arnés (trae
 * scripts/install-tycon-hooks.sh) y con un archivo que git no ignora. Los controles son los del propio árbol, como en
 * el control del commit.
 *
 * QUÉ DICE. Sólo cuando un control encontró algo (código 1): qué control y lo que él mismo dice (archivo, línea y
 * categoría; nunca el texto encontrado). «No pude mirar» (código 2), un tope de tiempo o un error propio callan: lo
 * dice el commit, que vuelve a mirar todo.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const TREE_MARK = path.join('scripts', 'install-tycon-hooks.sh');
// cada control con los argumentos con que lo corre el control del commit (.githooks/pre-commit-checks), más --preview.
// Los de nombres corren una vez por fuente, como en el commit: en el repo unido cada corrida mira la mitad de SU fuente
// (la de las skills: skills/, agents/, packs/…); en la copia publicada la del arnés mira todo y la otra calla
const CHECKS = [
  { label: 'nombres en castellano en lo que ejecuta la máquina', script: 'spanish-names.js', args: [] },
  { label: 'nombres en castellano en lo que ejecuta la máquina', script: 'spanish-names.js', args: ['--source', 'agent-skills'] },
  { label: 'nombres reales nuevos', script: 'new-names.js', args: [] },
  { label: 'nombres reales nuevos', script: 'new-names.js', args: ['--source', 'agent-skills'] },
  { label: 'historia interna en la prosa que se publica', script: 'internal-history.js', args: [] },
  { label: 'historia interna en un comentario del código', script: 'internal-history.js', args: ['--zone', 'comment'] },
];
const CHECK_TIMEOUT_MS = 20000;
const MAX_LINES = 12;

function git(cwd, args, env) {
  return spawnSync('git', args, { cwd, env: env || process.env, encoding: 'utf8', windowsHide: true, timeout: CHECK_TIMEOUT_MS });
}

/** La raíz del árbol del arnés que contiene `file`, o null (no es un repo, o no es el arnés). */
function harnessTopOf(file) {
  const r = git(path.dirname(file), ['rev-parse', '--show-toplevel']);
  if (r.error || r.status !== 0) return null;
  const top = String(r.stdout).trim();
  return top && fs.existsSync(path.join(top, TREE_MARK)) ? top : null;
}

/** Las líneas que un control dijo, sin la línea final de cuentas ni renglones vacíos, con tope. */
function linesOf(r) {
  const text = `${r.stdout || ''}\n${r.stderr || ''}`;
  const lines = text.split('\n').map((l) => l.replace(/\s+$/, '')).filter((l) => l && !/^internal-history: findings=/.test(l));
  return lines.length > MAX_LINES ? [...lines.slice(0, MAX_LINES), `  … (${lines.length - MAX_LINES} renglón(es) más)`] : lines;
}

/**
 * Corre los controles sobre `file` con un índice aparte. Devuelve `[{ label, lines }]` de los que encontraron algo.
 * `checksDir`: de dónde salen los controles (por defecto, scripts/publishing/ del propio árbol).
 */
function review(file, top, { checksDir } = {}) {
  const rel = path.relative(top, file);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return [];
  const relGit = rel.split(path.sep).join('/');
  if (relGit === '.git' || relGit.startsWith('.git/')) return [];
  const ignored = git(top, ['check-ignore', '-q', '--', relGit]);
  if (ignored.status === 0) return [];   // git lo ignora: no se commitea, no se publica
  const dir = checksDir || path.join(top, 'scripts', 'publishing');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-write-'));
  try {
    const env = { ...process.env, GIT_INDEX_FILE: path.join(tmp, 'index') };
    // la foto del commit de ahora (sin el índice de la persona), y este archivo como está en el disco
    const head = git(top, ['rev-parse', '--verify', '-q', 'HEAD']);
    const base = head.status === 0 ? git(top, ['read-tree', 'HEAD'], env) : git(top, ['read-tree', '--empty'], env);
    if (base.error || base.status !== 0) return [];
    const add = fs.existsSync(file) ? git(top, ['add', '-f', '--', relGit], env) : git(top, ['rm', '-q', '--cached', '--ignore-unmatch', '--', relGit], env);
    if (add.error || add.status !== 0) return [];
    const found = [];
    for (const c of CHECKS) {
      const script = path.join(dir, c.script);
      if (!fs.existsSync(script)) continue;
      const r = spawnSync(process.execPath, [script, '--repo', top, ...c.args, '--preview'], { cwd: top, env, encoding: 'utf8', windowsHide: true, timeout: CHECK_TIMEOUT_MS });
      if (r.status === 1) found.push({ label: c.label, lines: linesOf(r) });
    }
    return found;
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* una carpeta temporal que queda no cambia el aviso */ }
  }
}

function handle(event) {
  const raw = event && event.tool_input && event.tool_input.file_path;
  if (typeof raw !== 'string' || !raw) return null;
  try {
    // la carpeta por su ruta real: git da la raíz real, y una ruta por un enlace (/var → /private/var en macOS) quedaría
    // «fuera del repo»
    const given = path.resolve(event.cwd || process.cwd(), raw);
    let file = given;
    try { file = path.join(fs.realpathSync(path.dirname(given)), path.basename(given)); } catch (_) { /* sin la carpeta: la ruta dada */ }
    const top = harnessTopOf(file);
    if (!top) return null;
    const found = review(file, top);
    if (!found.length) return null;
    const body = found.map((f) => [`· ${f.label}:`, ...f.lines.map((l) => `    ${l}`)].join('\n')).join('\n');
    return {
      reminder:
        `⚠ aviso temprano — lo que acabás de escribir en ${path.relative(top, file)} va a frenar el commit:\n${body}\n` +
        'Arreglalo ahora, antes de commitear. Esto sólo avisa: el freno del commit y el del empuje siguen igual.',
    };
  } catch (_) {
    return null;   // un aviso que rompe una edición es peor que un aviso ausente
  }
}

module.exports = { handle, review, harnessTopOf, CHECKS };
