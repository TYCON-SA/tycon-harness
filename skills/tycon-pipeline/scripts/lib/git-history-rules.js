'use strict';
/**
 * git-history-rules.js — dos reglas de la historia de git que el freno del commit (on-pre-commit.js) hace cumplir.
 *
 *   · amend-empujado: `git commit --amend` sobre un commit que ya está en el remoto. Reescribe una historia que otros ya
 *     bajaron: para subirlo hace falta un empuje forzado, y en una rama compartida rompe las copias de los demás. Se
 *     arregla con un commit nuevo. Un `--amend` sobre un commit que no salió de la máquina pasa, y también uno que va
 *     después de otro git que mueve el HEAD en el mismo comando (`git commit -m … && git commit --amend`): el freno no
 *     sabe sobre qué commit cae, y no saber no es una violación.
 *   · merge-sin-no-ff: `git merge` (o `git pull <remoto> <rama>`) de otra rama sobre `main` o `master` sin `--no-ff`.
 *     Sin el commit de merge la historia de main no dice qué entró junto. Traer la remota de la MISMA rama
 *     (`git merge origin/main` o `git pull` sobre main, con cualquier remoto que tenga el repo), `--abort`, `--continue`,
 *     `--quit` y `git merge main` sobre main pasan: no mezclan trabajo. `--ff-only` de otra rama frena: adelanta main
 *     sin commit de merge, que es lo que la regla evita. Un repo sin remoto (un laboratorio) no se juzga.
 *
 * Medidas contra el último mes de esta máquina, con los registros de movimientos de cada repo (reflog): 22 commits
 * enmendados y ninguno ya estaba en el remoto; 2284 movimientos de main por merge, todos traer la remota (1496 merges y
 * 788 `pull`), ningún merge de una rama de trabajo sin `--no-ff`. Ninguna frenaría de más: frenan, y como reglas nuevas
 * pasan por el modo sombra (scripts/lib/shadow-mode.js), así el perfil del equipo las puede poner en sombra si frenan de más.
 *
 * Leen el comando con el lector del freno de guardar (`gitsDelShell` de save-brake.js): la carpeta de cada git sale de
 * su `-C` o del `cd` que lo precede. Un git cuya carpeta no se sabe con certeza (un `cd` que no se puede leer, como
 * `cd "$LAB"`, o uno a una carpeta que todavía no existe, que deja dos posibles) no se juzga acá: juzgarlo contra la
 * carpeta de la sesión frenaría un laboratorio. Si git no contesta, la regla no frena: no saber no es una violación.
 */
const { spawnSync } = require('child_process');

const RAMAS_PRINCIPALES = new Set(['main', 'master']);
const MERGE_QUE_PASA = new Set(['--no-ff', '--abort', '--continue', '--quit']);
// las opciones de `git merge`, `git pull` y de `git checkout`/`switch` con el valor en la palabra siguiente
const CON_VALOR = new Set(['-m', '-F', '--file', '-s', '--strategy', '-X', '--strategy-option', '--into-name', '--cleanup', '-b', '-B', '-c', '-C', '--orphan',
  '--depth', '--deepen', '--shallow-since', '--shallow-exclude', '-j', '--jobs', '--recurse-submodules-default', '-o', '--server-option']);
// los git que mueven el HEAD: después de uno, en el mismo comando, el freno no sabe sobre qué commit cae un `--amend`
const MUEVEN_HEAD = new Set(['commit', 'merge', 'pull', 'reset', 'checkout', 'switch', 'rebase', 'cherry-pick', 'revert', 'am']);
// la carpeta de un git, si se sabe con certeza; null si no
const carpeta = (g) => (!g.cdOpaco && Array.isArray(g.dirs) && g.dirs.length === 1 ? g.dirs[0] : null);

function git(dir, args) {
  const r = spawnSync('git', ['-C', dir, ...args], { windowsHide: true, encoding: 'utf8', timeout: 10000 });
  return { ok: !r.error && r.status === 0, out: String(r.stdout || '').trim() };
}

const gits = (command, cwd, home) => require('./save-brake.js').gitsDelShell(command, cwd, home);

// sin las opciones ni el valor de las que lo llevan aparte (`-m <mensaje>`, `-s <estrategia>`…): quedan los nombres
function nombres(resto) {
  const out = [];
  for (let k = 0; k < resto.length; k++) {
    if (resto[k] === '--') break;
    if (CON_VALOR.has(resto[k])) { k += 1; continue; }
    if (!resto[k].startsWith('-')) out.push(resto[k]);
  }
  return out;
}

/** `{ dir, sha, remotas }` del primer `git commit --amend` sobre un commit que ya está en el remoto, o null. */
function amendEmpujado(command, { cwd = process.cwd(), home, consultar = git } = {}) {
  if (!/--amend/.test(String(command || ''))) return null;
  const movido = new Set(); // carpetas donde un git anterior del mismo comando movió el HEAD
  for (const g of gits(command, cwd, home)) {
    const dirs = g.dirs || [];
    const una = carpeta(g);
    if (g.sub === 'commit' && (g.resto || []).includes('--amend') && una) {
      for (const dir of [una]) {
        if (movido.has(dir)) continue;
        const head = consultar(dir, ['rev-parse', '--verify', '--quiet', 'HEAD']);
        if (!head.ok || !head.out) continue;
        const remotas = consultar(dir, ['branch', '-r', '--contains', head.out]);
        if (remotas.ok && remotas.out) return { dir, sha: head.out, remotas: remotas.out.split('\n').map((x) => x.trim()).filter(Boolean) };
      }
    }
    if (MUEVEN_HEAD.has(g.sub)) for (const d of dirs) movido.add(d);
  }
  return null;
}

/**
 * `{ dir, rama, que }` del primer `git merge` (o `git pull <remoto> <rama>`) de otra rama sobre main o master sin
 * `--no-ff`, o null. La rama de destino es la de la carpeta, o la que pone un `git checkout`/`git switch` anterior en el
 * mismo comando (`git checkout main -- archivo` trae un archivo: no cambia de rama).
 */
function mergeSinNoFf(command, { cwd = process.cwd(), home, consultar = git } = {}) {
  if (!/merge|pull/.test(String(command || ''))) return null;
  const ramaPuesta = new Map(); // carpeta → rama que dejó un checkout/switch anterior del mismo comando
  const remotosDe = new Map();
  const remotos = (dir) => {
    if (!remotosDe.has(dir)) { const r = consultar(dir, ['remote']); remotosDe.set(dir, r.ok ? r.out.split('\n').map((x) => x.trim()).filter(Boolean) : null); }
    return remotosDe.get(dir);
  };
  for (const g of gits(command, cwd, home)) {
    const resto = g.resto || [];
    const una = carpeta(g);
    const dirs = una ? [una] : [];
    if (g.sub === 'checkout' || g.sub === 'switch') {
      if (resto.includes('--')) continue;   // trae archivos: la rama no cambia
      // con -b/-c (crear) la rama que queda es la nueva; `-` es la anterior; si no, la primera nombrada
      const k = resto.findIndex((x) => ['-b', '-B', '-c', '-C'].includes(x));
      let queda = k >= 0 ? resto[k + 1] : (resto.includes('-') ? '-' : nombres(resto)[0]);
      for (const d of dirs) {
        if (queda === '-') { const r = consultar(d, ['rev-parse', '--abbrev-ref', '@{-1}']); queda = r.ok ? r.out : null; }
        if (queda) ramaPuesta.set(d, queda);
      }
      continue;
    }
    if ((g.sub !== 'merge' && g.sub !== 'pull') || resto.some((x) => MERGE_QUE_PASA.has(x))) continue;
    const args = nombres(resto).filter((x) => x !== 'FETCH_HEAD');
    for (const dir of dirs) {
      const rs = remotos(dir);
      if (!rs || !rs.length) continue;   // sin remoto (o sin poder saberlo): nadie más bajó esta historia
      let rama = ramaPuesta.get(dir);
      if (!rama) {
        const r = consultar(dir, ['symbolic-ref', '--short', '-q', 'HEAD']);
        if (!r.ok) continue;
        rama = r.out;
      }
      if (!RAMAS_PRINCIPALES.has(rama)) continue;
      // lo que entra: en un pull, lo que sigue al remoto (sin nada, la remota de la misma rama); en un merge, cada nombre
      let entra;
      if (g.sub === 'pull') {
        const [remoto, ...refs] = args;
        if (!refs.length) continue;
        entra = refs.map((x) => (remoto === '.' ? x : `${remoto}/${x.replace(/^refs\/heads\//, '').split(':')[0]}`));
      } else entra = args;
      if (!entra.length) continue;
      // la remota de la misma rama (con cualquier remoto del repo, o una dirección en un pull), la misma rama, `HEAD` o la
      // de seguimiento (`@{u}`): no mezcla trabajo
      const sola = (x) => x.replace(/^.*\//, '');
      const misma = (x) => x === rama || /^(HEAD|@\{(u|upstream)\}|[\w./-]*@\{(u|upstream)\})$/.test(x)
        || rs.some((rm) => x === `${rm}/${rama}` || x === `refs/remotes/${rm}/${rama}`)
        || (g.sub === 'pull' && (sola(x) === rama || sola(x) === 'HEAD'));
      const otras = entra.filter((x) => !misma(x));
      if (otras.length) return { dir, rama, que: otras.join(' ') };
    }
  }
  return null;
}

module.exports = { amendEmpujado, mergeSinNoFf };
