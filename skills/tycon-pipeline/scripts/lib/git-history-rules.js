'use strict';
/**
 * git-history-rules.js — dos reglas de la historia de git que el freno del commit (on-pre-commit.js) hace cumplir.
 *
 *   · amend-empujado: `git commit --amend` sobre un commit que ya está en el remoto. Reescribe una historia que otros ya
 *     bajaron: para subirlo hace falta un empuje forzado, y en una rama compartida rompe las copias de los demás. Se
 *     arregla con un commit nuevo. Un `--amend` sobre un commit que no salió de la máquina pasa, y también uno que va
 *     después de otro git que crea un commit en el mismo comando (`git commit -m … && git commit --amend`): cae sobre un
 *     commit nuevo. Después de un `checkout`, `switch` o `reset` del mismo comando se juzga el commit al que dejaron el HEAD.
 *   · merge-sin-no-ff: `git merge` (o `git pull <remoto> <rama>`) de otra rama sobre `main` o `master` sin `--no-ff`.
 *     Sin el commit de merge la historia de main no dice qué entró junto. `git merge FETCH_HEAD` se juzga por la rama que
 *     trajo el fetch (el del mismo comando, o el que quedó anotado en FETCH_HEAD). Traer la remota de la MISMA rama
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
const RESET_MUEVE = new Set(['--soft', '--mixed', '--hard', '--keep', '--merge']);
// las opciones de `git checkout`/`switch` con el valor en la palabra siguiente (ahí `-m` es una opción sin valor)
const CHECKOUT_CON_VALOR = new Set(['-b', '-B', '-c', '-C', '--orphan']);
function nombresCheckout(resto) {
  const out = [];
  for (let k = 0; k < resto.length; k++) {
    if (resto[k] === '--') break;
    if (CHECKOUT_CON_VALOR.has(resto[k])) { k += 1; continue; }
    if (!resto[k].startsWith('-')) out.push(resto[k]);
  }
  return out;
}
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

/**
 * `{ dir, sha, remotas }` del primer `git commit --amend` sobre un commit que ya está en el remoto, o null. El commit es el
 * HEAD, o al que lo dejaron los git anteriores del mismo comando en el mismo repo (por su raíz, no por la carpeta):
 *   · `checkout`/`switch` de una rama o commit (también la que sólo existe en el remoto, que git crea en local), `-`
 *     (la anterior) y `-b`/`-c` con su punto de partida. `git checkout <rama> <archivo>`, `git checkout <archivo>` y la
 *     forma con `--` traen archivos: no mueven el HEAD;
 *   · `reset` con un modo, o con un solo nombre que es un commit (`git reset HEAD archivo` no lo mueve);
 *   · `merge`, `pull` y `rebase` que avanzan sin crear un commit (`--ff-only`, o el HEAD es antepasado de lo que entra)
 *     dejan el HEAD en lo que entró. `--squash`, `cherry-pick -n` y `revert -n` no lo mueven;
 *   · después de uno que crea un commit (un commit, un merge que no avanza, un cherry-pick, un am) el amend cae sobre un
 *     commit nuevo y no se juzga, hasta que otro de los de arriba vuelva a poner el HEAD en un lugar conocido.
 */
function amendEmpujado(command, { cwd = process.cwd(), home, consultar = git } = {}) {
  if (!/--amend/.test(String(command || ''))) return null;
  const raices = new Map();
  const raiz = (dir) => {
    if (!raices.has(dir)) { const r = consultar(dir, ['rev-parse', '--show-toplevel']); raices.set(dir, r.ok && r.out ? r.out : dir); }
    return raices.get(dir);
  };
  const objetivo = new Map();  // raíz → a qué commit quedó el HEAD (una expresión de git)
  const previo = new Map();    // raíz → dónde estaba antes del último cambio (para `-`)
  const incierto = new Set();  // raíz → el HEAD quedó en un commit nuevo: el amend no se juzga
  const actual = (r) => objetivo.get(r) || 'HEAD';
  // una expresión relativa al HEAD (`HEAD~1`, `@~1`, `@{u}`) se arma desde donde quedó el HEAD en este comando
  const desde = (r, rev) => {
    if (!objetivo.has(r)) return rev;
    const o = objetivo.get(r);
    if (/^(HEAD|@)(?=$|[~^])/.test(rev)) return o + rev.replace(/^(HEAD|@)/, '');
    if (/^@\{/.test(rev)) return o + rev;
    return rev;
  };
  const resuelve = (dir, rev) => consultar(dir, ['rev-parse', '--verify', '--quiet', `${rev}^{commit}`]).ok;
  const mover = (r, rev) => { previo.set(r, actual(r)); objetivo.set(r, rev); incierto.delete(r); };
  // avanza sin crear un commit si el HEAD es antepasado de lo que entra
  const avanza = (dir, r, rev) => consultar(dir, ['merge-base', '--is-ancestor', actual(r), rev]).ok;
  const remotosDe = new Map();
  const remotos = (dir) => {
    if (!remotosDe.has(dir)) { const x = consultar(dir, ['remote']); remotosDe.set(dir, x.ok ? x.out.split('\n').map((y) => y.trim()).filter(Boolean) : []); }
    return remotosDe.get(dir);
  };
  for (const g of gits(command, cwd, home)) {
    const una = carpeta(g);
    if (!una) continue;
    const r = raiz(una);
    const resto = g.resto || [];
    const sub = g.sub;
    if (sub === 'commit') {
      if (resto.includes('--amend') && !incierto.has(r)) {
        const rev = actual(r);
        const head = consultar(una, ['rev-parse', '--verify', '--quiet', `${rev}^{commit}`]);
        if (head.ok && head.out) {
          const remotas = consultar(una, ['branch', '-r', '--contains', head.out]);
          if (remotas.ok && remotas.out) return { dir: una, sha: head.out, remotas: remotas.out.split('\n').map((x) => x.trim()).filter(Boolean) };
        }
      }
      if (!resto.includes('--dry-run')) incierto.add(r);
      continue;
    }
    if (sub === 'checkout' || sub === 'switch') {
      if (resto.includes('--')) continue;   // trae archivos
      if (resto.includes('--orphan')) { incierto.add(r); continue; }
      const ns = nombresCheckout(resto);
      if (resto.some((x) => ['-b', '-B', '-c', '-C'].includes(x))) { mover(r, ns[0] ? desde(r, ns[0]) : actual(r)); continue; }
      if (resto.includes('-')) { mover(r, previo.has(r) ? previo.get(r) : '@{-1}'); continue; }
      if (!ns.length || (sub === 'checkout' && ns.length > 1)) continue;   // sin nombre, o una rama con archivos: no mueve
      const e = desde(r, ns[0]);
      if (resuelve(una, e)) { mover(r, e); continue; }
      const remota = remotos(una).map((rm) => `${rm}/${ns[0]}`).find((x) => resuelve(una, x));
      if (remota) { mover(r, remota); continue; }   // la rama que sólo existe en el remoto: git la crea ahí
      if (sub === 'switch') incierto.add(r);         // un switch que no se entiende: no se sabe dónde quedó
      continue;                                      // un checkout de un archivo: no mueve
    }
    if (sub === 'reset') {
      if (resto.includes('--')) continue;
      const ns = nombres(resto);
      const conModo = resto.some((x) => RESET_MUEVE.has(x));
      if (ns.length > 1) continue;
      const rev = ns[0] || (conModo ? 'HEAD' : null);
      if (!rev) continue;
      const e = desde(r, rev);
      if (resuelve(una, e)) mover(r, e);
      else if (conModo) incierto.add(r);
      continue;
    }
    if (sub === 'merge' || sub === 'pull' || sub === 'rebase') {
      if (resto.some((x) => ['--squash', '--abort', '--quit'].includes(x))) continue;   // no mueven el HEAD
      if (resto.some((x) => ['--no-commit', '--continue', '--onto', '-i', '--interactive', '--root'].includes(x))) { incierto.add(r); continue; }
      const ns = nombres(resto);
      let entra = null;
      if (sub === 'merge') entra = ns.length === 1 ? desde(r, ns[0]) : null;
      else if (sub === 'rebase') entra = ns.length === 0 ? desde(r, '@{u}') : (ns.length === 1 ? desde(r, ns[0]) : null);
      else if (!ns.length) entra = desde(r, '@{u}');
      else if (ns.length === 2 && remotos(una).includes(ns[0])) entra = `${ns[0]}/${ns[1].replace(/^refs\/heads\//, '').split(':')[0]}`;
      if (entra && resuelve(una, entra) && (resto.includes('--ff-only') || avanza(una, r, entra))) mover(r, entra);
      else incierto.add(r);
      continue;
    }
    if (sub === 'cherry-pick' || sub === 'revert') {
      if (resto.some((x) => ['-n', '--no-commit', '--abort', '--quit', '--skip'].includes(x))) continue;
      incierto.add(r);
      continue;
    }
    if (sub === 'am') incierto.add(r);
  }
  return null;
}

/**
 * `{ dir, rama, que, comando }` del primer `git merge` (o `git pull <remoto> <rama>`) de otra rama sobre main o master sin
 * `--no-ff`, o null. La rama de destino es la de la carpeta, o la que pone un `git checkout`/`git switch` anterior en el
 * mismo comando (`git checkout main -- archivo` trae un archivo: no cambia de rama).
 */
function mergeSinNoFf(command, { cwd = process.cwd(), home, consultar = git } = {}) {
  if (!/merge|pull/.test(String(command || ''))) return null;
  const ramaPuesta = new Map(); // carpeta → rama que dejó un checkout/switch anterior del mismo comando
  const traido = new Map();     // carpeta → lo que trajo un `git fetch <remoto> <ramas>` anterior del mismo comando
  // lo que está en FETCH_HEAD para mezclar (las líneas que no son `not-for-merge`: una rama, una etiqueta o cualquier
  // referencia, como la de un pedido), o null si no se sabe
  const deFetchHead = (dir) => {
    if (traido.has(dir)) return traido.get(dir);
    const r = consultar(dir, ['rev-parse', '--git-path', 'FETCH_HEAD']);
    if (!r.ok || !r.out) return null;
    let text = '';
    try { text = require('fs').readFileSync(require('path').resolve(dir, r.out), 'utf8'); } catch (_) { return null; }
    const out = text.split('\n').filter((l) => l.trim() && !/\tnot-for-merge\t/.test(l))
      .map((l) => { const m = /\t(?:branch |tag |remote-tracking branch )?'([^']+)' of /.exec(l); return m ? m[1].replace(/^refs\/heads\//, '') : '(una referencia que no sé leer)'; });
    return out.length ? out : null;
  };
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
      // una rama con archivos (`git checkout main app.js`) tampoco la cambia
      if (g.sub === 'checkout' && nombresCheckout(resto).length > 1 && !resto.some((x) => ['-b', '-B'].includes(x))) continue;
      // con -b/-c (crear) la rama que queda es la nueva; `-` es la anterior; si no, la primera nombrada
      const k = resto.findIndex((x) => ['-b', '-B', '-c', '-C'].includes(x));
      let queda = k >= 0 ? resto[k + 1] : (resto.includes('-') ? '-' : nombresCheckout(resto)[0]);
      for (const d of dirs) {
        if (queda === '-') { const r = consultar(d, ['rev-parse', '--abbrev-ref', '@{-1}']); queda = r.ok ? r.out : null; }
        if (queda) ramaPuesta.set(d, queda);
      }
      continue;
    }
    if (g.sub === 'fetch') {
      const [remoto, ...refs] = nombres(resto);
      if (remoto && refs.length) for (const d of dirs) traido.set(d, refs.map((x) => x.replace(/^\+/, '').replace(/^refs\/heads\//, '').split(':')[0]));
      else for (const d of dirs) traido.set(d, null);   // trae lo de siempre: no se sabe qué queda para mezclar
      continue;
    }
    if ((g.sub !== 'merge' && g.sub !== 'pull') || resto.some((x) => MERGE_QUE_PASA.has(x))) continue;
    const conFetchHead = g.sub === 'merge' && nombres(resto).includes('FETCH_HEAD');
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
      } else {
        entra = args;
        // `git merge FETCH_HEAD`: lo que trajo el fetch (de este comando, o el que quedó anotado en FETCH_HEAD)
        if (conFetchHead) { const f = deFetchHead(dir); if (f) entra = [...entra, ...f.map((x) => `FETCH_HEAD (${x})`)]; }
      }
      if (!entra.length) continue;
      // la remota de la misma rama (con cualquier remoto del repo, o una dirección en un pull), la misma rama, `HEAD` o la
      // de seguimiento (`@{u}`): no mezcla trabajo
      const sola = (x) => x.replace(/^.*\//, '');
      const misma = (x) => x === rama || x === `FETCH_HEAD (${rama})` || x === 'FETCH_HEAD (HEAD)' || /^(HEAD|@\{(u|upstream)\}|[\w./-]*@\{(u|upstream)\})$/.test(x)
        || rs.some((rm) => x === `${rm}/${rama}` || x === `refs/remotes/${rm}/${rama}`)
        || (g.sub === 'pull' && (sola(x) === rama || sola(x) === 'HEAD'));
      const otras = entra.filter((x) => !misma(x));
      // `comando`: lo que va después de `git merge --no-ff` para hacerlo bien (FETCH_HEAD se nombra así, sin la rama)
      if (otras.length) return { dir, rama, que: otras.join(' '), comando: [...new Set(otras.map((x) => (/^FETCH_HEAD \(/.test(x) ? 'FETCH_HEAD' : x)))].join(' ') };
    }
  }
  return null;
}

module.exports = { amendEmpujado, mergeSinNoFf };
