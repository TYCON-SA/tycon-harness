'use strict';
/**
 * shared-clone-rule.js — la regla `copia-compartida` del freno del commit (on-pre-commit.js): `git commit` y `git push`
 * no se hacen desde la copia compartida de un repo.
 *
 * La copia compartida es la carpeta principal de un repo (la que no es un worktree) cuando de ella cuelgan worktrees.
 * Quien trabaja con worktrees deja esa carpeta para todas las sesiones de la máquina a la vez: las que la ponen al día
 * y las que leen de ahí. Una sesión que crea su rama ahí, commitea y empuja, deja la copia en esa rama, y las demás
 * siguen trabajando sobre ella sin saberlo. El trabajo de cada sesión va en un worktree propio. Un repo sin worktrees
 * no tiene copia compartida: su única copia es la del dev, y ahí se commitea como siempre.
 *
 * Pasa todo lo que no es commit ni empuje: ponerla al día (`git fetch`, `git merge origin/main`, `git pull`), volverla
 * a main (`git checkout main`) y leer. También pasa el commit que termina una puesta al día con conflictos (un merge a
 * medias, MERGE_HEAD, sobre main o master) y el commit que sigue a un merge o un pull en el mismo comando, sobre esas
 * mismas ramas. `--dry-run` no commitea ni empuja: pasa.
 *
 * Medida contra el último mes de esta máquina, con el registro de movimientos (reflog) de la carpeta principal de cada
 * repo con worktrees: 4 commits, todos de trabajo de una sesión en una copia compartida. Los otros movimientos del mes
 * fueron puestas al día sobre main, que pasan.
 *
 * Lee el comando con el lector del freno de guardar (`gitsDelShell` de save-brake.js): la carpeta de cada git sale de su
 * `-C` o del `cd` que lo precede. Un git cuya carpeta no se sabe con certeza no se juzga, y si git no contesta, la regla
 * no frena: no saber no es una violación.
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const RAMAS_PRINCIPALES = new Set(['main', 'master']);
const JUZGA = new Set(['commit', 'push']);
const PONE_AL_DIA = new Set(['merge', 'pull']);

function git(dir, args) {
  const r = spawnSync('git', ['-C', dir, ...args], { windowsHide: true, encoding: 'utf8', timeout: 10000 });
  return { ok: !r.error && r.status === 0, out: String(r.stdout || '').trim() };
}
const carpeta = (g) => (!g.cdOpaco && Array.isArray(g.dirs) && g.dirs.length === 1 ? g.dirs[0] : null);

/**
 * ¿La carpeta está en la copia compartida? `{ raiz, rama, worktrees, mergeAMedias }` si sí; null si no o si no se sabe.
 * `worktrees`: cuántos cuelgan de ella (sin contar los que git marca como borrables, porque su carpeta ya no está).
 */
function copiaDe(dir, consultar) {
  const r = consultar(dir, ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-dir', '--git-common-dir', '--is-bare-repository']);
  if (!r.ok) return null;
  const [raiz, gitDir, comun, desnudo] = r.out.split('\n').map((x) => x.trim());
  if (!raiz || !gitDir || !comun || desnudo === 'true') return null;
  if (path.resolve(gitDir) !== path.resolve(comun)) return null;   // un worktree: es una copia propia
  const l = consultar(dir, ['worktree', 'list', '--porcelain']);
  if (!l.ok) return null;
  const bloques = l.out.split(/\n\s*\n/).filter((b) => /^worktree /m.test(b));
  const otros = bloques.slice(1).filter((b) => !/^prunable/m.test(b) && !/^bare$/m.test(b));
  if (!otros.length) return null;
  const rama = consultar(dir, ['symbolic-ref', '--short', '-q', 'HEAD']);
  return {
    raiz, rama: rama.ok && rama.out ? rama.out : null, worktrees: otros.length,
    mergeAMedias: fs.existsSync(path.join(gitDir, 'MERGE_HEAD')),
  };
}

const gits = (command, cwd, home) => require('./save-brake.js').gitsDelShell(command, cwd, home);

/**
 * `{ dir, raiz, sub, rama, worktrees }` del primer `git commit` o `git push` del comando que corre en una copia
 * compartida, o null.
 */
function copiaCompartida(command, { cwd = process.cwd(), home, consultar = git } = {}) {
  if (!/\b(commit|push)\b/.test(String(command || ''))) return null;
  const copias = new Map();
  const de = (dir) => { if (!copias.has(dir)) copias.set(dir, copiaDe(dir, consultar)); return copias.get(dir); };
  const puestas = new Set();   // las raíces donde el comando ya puso al día la rama principal
  for (const g of gits(command, cwd, home)) {
    if (g.otro !== undefined) continue;
    const una = carpeta(g);
    if (!una) continue;
    const resto = g.resto || [];
    if (PONE_AL_DIA.has(g.sub)) {
      const c = de(una);
      if (c && RAMAS_PRINCIPALES.has(c.rama)) puestas.add(c.raiz);
      continue;
    }
    if (!JUZGA.has(g.sub) || resto.includes('--dry-run') || resto.includes('-n') && g.sub === 'push') continue;
    const c = de(una);
    if (!c) continue;
    if (g.sub === 'commit' && RAMAS_PRINCIPALES.has(c.rama) && (c.mergeAMedias || puestas.has(c.raiz))) continue;
    return { dir: una, raiz: c.raiz, sub: g.sub, rama: c.rama, worktrees: c.worktrees };
  }
  return null;
}

/** El texto del freno: qué pasó y desde dónde trabajar en su lugar. */
function mensaje(c) {
  const que = c.sub === 'commit' ? 'commit' : 'empuje';
  const enRama = c.rama && !RAMAS_PRINCIPALES.has(c.rama);
  return `🔒 ${que} desde la copia compartida de ${c.raiz}: es la carpeta principal del repo y de ella cuelgan ${c.worktrees} `
    + 'worktree(s). Ahí trabajan todas las sesiones de la máquina; una rama o un commit de una sesión en esa carpeta le '
    + 'cambian el piso a las demás.\n'
    + 'Cómo seguir: trabajá en un worktree propio, `git -C <copia> worktree add ../<repo>--wt-<nombre> -b <rama> origin/main`, '
    + 'y commiteá y empujá desde ahí (guides/git-worktrees.md).\n'
    + (enRama
      ? `La copia quedó en la rama ${c.rama}: volvela a main (\`git -C ${c.raiz} checkout main\`) y seguí esa rama desde un `
        + `worktree (\`git -C ${c.raiz} worktree add ../<repo>--wt-<nombre> ${c.rama}\`).\n`
      : '');
}

module.exports = { copiaCompartida, copiaDe, mensaje, RULE: 'copia-compartida' };
