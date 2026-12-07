'use strict';
/**
 * git-history-rules.js — dos reglas de la historia de git que el freno del commit (on-pre-commit.js) hace cumplir.
 *
 *   · amend-empujado: `git commit --amend` sobre un commit que ya está en el remoto. Reescribe una historia que otros ya
 *     bajaron: para subirlo hace falta un empuje forzado, y en una rama compartida rompe las copias de los demás. Se
 *     arregla con un commit nuevo. Un `--amend` sobre un commit que no salió de la máquina pasa.
 *   · merge-sin-no-ff: `git merge` de una rama de trabajo sobre `main` o `master` sin `--no-ff`. Sin el commit de merge
 *     la historia de main no dice qué entró junto. Traer la remota (`git merge origin/main` sobre main), `--ff-only`,
 *     `--abort`, `--continue` y `--quit` pasan: no mezclan trabajo.
 *
 * Medidas contra el último mes de esta máquina, con los registros de movimientos de cada repo (reflog): 22 commits
 * enmendados y ninguno ya estaba en el remoto; 2284 movimientos de main por merge, todos traer la remota (1496 merges y
 * 788 `pull`), ningún merge de una rama de trabajo sin `--no-ff`. Ninguna frenaría de más: frenan.
 *
 * Leen el comando con el lector del freno de guardar (`gitsDelShell` de save-brake.js): la carpeta de cada git sale de
 * su `-C` o del `cd` que lo precede. Un git cuya carpeta no se puede leer no se juzga acá (lo cuidan los frenos de
 * guardar y de las otras sesiones). Si git no contesta, la regla no frena: no saber no es una violación.
 */
const { spawnSync } = require('child_process');

const RAMAS_PRINCIPALES = new Set(['main', 'master']);
const MERGE_QUE_PASA = new Set(['--no-ff', '--ff-only', '--abort', '--continue', '--quit']);
// las opciones de `git merge` y de `git checkout`/`switch` con el valor en la palabra siguiente
const CON_VALOR = new Set(['-m', '-F', '--file', '-s', '--strategy', '-X', '--strategy-option', '--into-name', '--cleanup', '-b', '-B', '-c', '-C', '--orphan']);

function git(dir, args) {
  const r = spawnSync('git', ['-C', dir, ...args], { windowsHide: true, encoding: 'utf8', timeout: 10000 });
  return { ok: !r.error && r.status === 0, out: String(r.stdout || '').trim() };
}

const gits = (command, cwd, home) => require('./save-brake.js').gitsDelShell(command, cwd, home);

/** `{ dir, sha, remotas }` del primer `git commit --amend` sobre un commit que ya está en el remoto, o null. */
function amendEmpujado(command, { cwd = process.cwd(), home, consultar = git } = {}) {
  if (!/--amend/.test(String(command || ''))) return null;
  for (const g of gits(command, cwd, home)) {
    if (g.sub !== 'commit' || !(g.resto || []).includes('--amend')) continue;
    for (const dir of g.dirs || []) {
      const head = consultar(dir, ['rev-parse', '--verify', '--quiet', 'HEAD']);
      if (!head.ok || !head.out) continue;
      const remotas = consultar(dir, ['branch', '-r', '--contains', head.out]);
      if (remotas.ok && remotas.out) return { dir, sha: head.out, remotas: remotas.out.split('\n').map((x) => x.trim()).filter(Boolean) };
    }
  }
  return null;
}

/**
 * `{ dir, rama, que }` del primer `git merge` de una rama de trabajo sobre main o master sin `--no-ff`, o null. La rama
 * de destino es la de la carpeta, o la que pone un `git checkout`/`git switch` anterior en el mismo comando.
 */
function mergeSinNoFf(command, { cwd = process.cwd(), home, consultar = git } = {}) {
  if (!/merge/.test(String(command || ''))) return null;
  const ramaPuesta = new Map(); // carpeta → rama que dejó un checkout/switch anterior del mismo comando
  for (const g of gits(command, cwd, home)) {
    const resto = g.resto || [];
    // sin las opciones ni el valor de las que lo llevan aparte (`-m <mensaje>`, `-s <estrategia>`…): quedan las ramas
    const args = [];
    for (let k = 0; k < resto.length; k++) {
      if (CON_VALOR.has(resto[k])) { k += 1; continue; }
      if (!resto[k].startsWith('-')) args.push(resto[k]);
    }
    if (g.sub === 'checkout' || g.sub === 'switch') {
      // con -b/-c (crear) la rama que queda es la nueva; si no, la primera nombrada
      const k = resto.findIndex((x) => ['-b', '-B', '-c', '-C'].includes(x));
      const queda = k >= 0 ? resto[k + 1] : args[0];
      if (queda) for (const d of g.dirs || []) ramaPuesta.set(d, queda);
      continue;
    }
    if (g.sub !== 'merge' || resto.some((x) => MERGE_QUE_PASA.has(x))) continue;
    // traer la remota de una rama no mezcla trabajo
    const ramas = args.filter((x) => !/^-/.test(x) && x !== 'FETCH_HEAD');
    if (!ramas.length || ramas.every((x) => /^(origin|upstream)\//.test(x) || /^refs\/remotes\//.test(x))) continue;
    for (const dir of g.dirs || []) {
      let rama = ramaPuesta.get(dir);
      if (!rama) {
        const r = consultar(dir, ['symbolic-ref', '--short', '-q', 'HEAD']);
        if (!r.ok) continue;
        rama = r.out;
      }
      if (RAMAS_PRINCIPALES.has(rama)) return { dir, rama, que: ramas.join(' ') };
    }
  }
  return null;
}

module.exports = { amendEmpujado, mergeSinNoFf };
