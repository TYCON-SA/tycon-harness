'use strict';
/**
 * shared-clone-rule.js — la regla `copia-compartida` del freno del commit (on-pre-commit.js): el trabajo de una sesión
 * no se commitea ni se empuja desde la copia compartida de un repo.
 *
 * La copia compartida es la carpeta principal de un repo (la que no es un worktree) cuando de ella cuelgan worktrees de
 * trabajo: worktrees en una rama propia. Quien trabaja así deja esa carpeta para todas las sesiones de la máquina a la
 * vez. Una sesión que crea su rama ahí, commitea y empuja, deja la copia en esa rama, y las demás siguen trabajando
 * sobre ella sin saberlo. El trabajo de cada sesión va en un worktree propio.
 *
 * No son worktrees de trabajo, y no hacen compartida a la copia de un dev: los que el arnés cuelga por su cuenta (los
 * sueltos, sin rama, como la copia que compara con main; los de los subagentes, en la carpeta de copias que Claude Code
 * tiene dentro de cada repo, `<repo>/<carpeta de Claude Code>/worktrees/`), los que
 * tienen una rama compartida (`main`, `master`, `dev`, `release/*`, como el worktree de merge) y los que git marca como
 * borrables (su carpeta ya no está). Un repo sin worktrees de trabajo no tiene copia compartida: su única copia es la
 * del dev, y ahí se commitea como siempre.
 *
 * Qué se juzga en la copia compartida: `git commit` sobre una rama de trabajo (la rama del momento: un `switch -c` o un
 * `checkout -b` anterior del mismo comando cuenta), y `git push` de una rama de trabajo. Pasa lo demás: ponerla al día
 * (`git fetch`, `git merge origin/main`, `git pull`), volverla a main, el commit sobre una rama compartida y su empuje
 * (los cuida el freno de guardar, que pregunta en la ventana de permiso: así se pone `dev` al día), el empuje de
 * etiquetas, el borrado de una rama remota y `--dry-run`. Una rama o un destino que no se sabe con certeza no se juzga.
 *
 * Medida contra el último mes de esta máquina, con el registro de movimientos (reflog) de la carpeta principal de cada
 * repo con worktrees: 4 commits, todos de trabajo de una sesión en una rama de trabajo de una copia compartida. Los
 * otros movimientos del mes fueron puestas al día sobre main, que pasan.
 *
 * Lee el comando con el lector del freno de guardar (`gitsDelShell` de save-brake.js): la carpeta de cada git sale de su
 * `-C` o del `cd` que lo precede. Un git cuya carpeta no se sabe con certeza no se juzga, y si git no contesta, la regla
 * no frena: no saber no es una violación.
 */
const { spawnSync } = require('child_process');
const path = require('path');

// las opciones de `git commit`, `git push` y `git checkout`/`switch` con el valor en la palabra siguiente
const CON_VALOR = new Set(['-m', '--message', '-F', '--file', '-C', '--reuse-message', '-c', '--reedit-message',
  '--author', '--date', '-t', '--template', '--cleanup', '--fixup', '--squash', '--trailer', '--pathspec-from-file',
  '--repo', '--receive-pack', '--exec', '-o', '--push-option', '--conflict',
  '-b', '-B', '--orphan', '--create', '--force-create']);
const CREA = new Set(['-b', '-B', '-c', '-C', '--orphan', '--create', '--force-create']);
// la rama actual escrita como un comando (`$(git branch --show-current)`): es HEAD
const RAMA_ACTUAL = /^(?:\$\(|`)\s*git\s+(branch\s+--show-current|rev-parse\s+--abbrev-ref\s+HEAD|symbolic-ref\s+--short\s+(-q\s+)?HEAD)\s*(?:\)|`)$/;
const DE_CHECKOUT = new Set(['checkout', 'switch']);

function git(dir, args) {
  const r = spawnSync('git', ['-C', dir, ...args], { windowsHide: true, encoding: 'utf8', timeout: 10000 });
  return { ok: !r.error && r.status === 0, out: String(r.stdout || '').trim() };
}
const brake = () => require('./save-brake.js');
const esCompartida = (rama) => brake().RAMAS_COMPARTIDAS.includes(rama) || /^release\//.test(rama);
const carpeta = (g) => (!g.cdOpaco && Array.isArray(g.dirs) && g.dirs.length === 1 ? g.dirs[0] : null);

// las palabras que no son opciones ni el valor de una opción que lo lleva aparte; hasta `--`
function nombres(resto) {
  const out = [];
  for (let k = 0; k < resto.length; k++) {
    if (resto[k] === '--') break;
    if (CON_VALOR.has(resto[k])) { k += 1; continue; }
    if (!resto[k].startsWith('-') || resto[k] === '-') out.push(resto[k]);
  }
  return out;
}
// ¿la opción está escrita como opción, y no como el valor de otra (`-m "--dry-run"`)?
function tiene(resto, ...opciones) {
  for (let k = 0; k < resto.length; k++) {
    if (resto[k] === '--') return false;
    if (CON_VALOR.has(resto[k])) { k += 1; continue; }
    if (opciones.includes(resto[k])) return true;
  }
  return false;
}

/** ¿Es un worktree de trabajo? Un bloque de `git worktree list --porcelain` que no es el de la carpeta principal. */
function esDeTrabajo(bloque) {
  if (/^(prunable|bare|detached)\b/m.test(bloque)) return false;
  const dir = (bloque.match(/^worktree (.+)$/m) || [])[1] || '';
  if (dir.split(/[\\/]/).join('/').includes(`/${require('./state-dir.js').claudeDirName()}/worktrees/`)) return false;
  const rama = (bloque.match(/^branch refs\/heads\/(.+)$/m) || [])[1];
  return Boolean(rama) && !esCompartida(rama);
}

/**
 * ¿La carpeta está en la copia compartida? `{ raiz, rama, worktrees, principal }` si sí; null si no o si no se sabe. Es la
 * definición única de «copia compartida»: la usan esta regla y el arranque del pipeline. `worktrees`:
 * cuántos worktrees de trabajo cuelgan de ella; `rama`: la rama de antes del comando (null si está suelta).
 */
function copiaDe(dir, consultar = git) {
  const r = consultar(dir, ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-dir', '--git-common-dir', '--is-bare-repository']);
  if (!r.ok) return null;
  const [raiz, gitDir, comun, desnudo] = r.out.split('\n').map((x) => x.trim());
  if (!raiz || !gitDir || !comun || desnudo === 'true') return null;
  if (path.resolve(gitDir) !== path.resolve(comun)) return null;   // un worktree: es una copia propia
  const l = consultar(dir, ['worktree', 'list', '--porcelain']);
  if (!l.ok) return null;
  const bloques = l.out.split(/\n\s*\n/).filter((b) => /^worktree /m.test(b));
  const deTrabajo = bloques.slice(1).filter(esDeTrabajo).length;
  if (!deTrabajo) return null;
  const rama = consultar(dir, ['symbolic-ref', '--short', '-q', 'HEAD']);
  // la rama principal del remoto (`origin/HEAD`), para el mensaje; sin ella, se dice «la rama principal»
  const pr = consultar(dir, ['symbolic-ref', '--short', '-q', 'refs/remotes/origin/HEAD']);
  const principal = pr.ok && pr.out.startsWith('origin/') ? pr.out.slice('origin/'.length) : null;
  return { raiz, rama: rama.ok && rama.out ? rama.out : null, worktrees: deTrabajo, principal };
}

// Las formas que git acepta para crear una rama, escritas como `-b <rama>`: `-bwt/x` y `--create=wt/x` (pegadas), `-qb`
// (un grupo de cortas: la que crea va última) y `--cr` (una larga abreviada sin ambigüedad).
const LARGAS_QUE_CREAN = ['--create', '--force-create', '--orphan'];
const OTRAS_LARGAS = new Set(['--force', '--conflict', '--detach', '--discard-changes', '--merge', '--no-track', '--track',
  '--quiet', '--progress', '--guess', '--no-guess', '--ignore-other-worktrees', '--recurse-submodules', '--overlay', '--no-overlay']);
function separar(resto) {
  const out = [];
  for (const x of resto) {
    const conIgual = /^(--[a-z-]+)=(.+)$/.exec(x);
    // una abreviatura de las que crean, y no otra opción entera (`--force` es `--force`, no `--force-create`)
    const larga = (w) => (w.length >= 4 && !OTRAS_LARGAS.has(w) ? LARGAS_QUE_CREAN.filter((o) => o.startsWith(w)) : []);
    if (conIgual && larga(conIgual[1]).length === 1) { out.push(larga(conIgual[1])[0], conIgual[2]); continue; }
    if (/^--[a-z-]+$/.test(x) && !LARGAS_QUE_CREAN.includes(x) && larga(x).length === 1) { out.push(larga(x)[0]); continue; }
    // un grupo de cortas sin valor (`-q`, `-f`…) y la que crea, con su valor pegado o no: `-qb`, `-fbx`
    const grupo = /^-([a-zA-Z]+?)([bBcC])(.*)$/.exec(x);
    if (grupo && !/[bBcC]/.test(grupo[1])) {
      for (const l of grupo[1]) out.push(`-${l}`);
      out.push(`-${grupo[2]}`);
      if (grupo[3]) out.push(grupo[3]);
      continue;
    }
    const corta = /^-([bBcC])(.+)$/.exec(x);
    if (corta) { out.push(`-${corta[1]}`, corta[2]); continue; }
    out.push(x);
  }
  return out;
}

/**
 * A qué rama deja la copia un `checkout`/`switch`: el nombre, `null` si la deja suelta o no se sabe, o `undefined` si
 * no la mueve (trae archivos).
 */
function ramaDespuesDe(g, dir, consultar, movida) {
  const sigue = (g.resto || []).some((x) => x === '-t' || x === '--track');
  const resto = separar((g.resto || []).filter((x) => x !== '-t' && x !== '--track'));
  if (tiene(resto, '-p', '--patch')) return undefined;
  const corte = resto.indexOf('--');
  if (corte >= 0 && corte < resto.length - 1) return undefined;   // archivos después de `--`
  const k = resto.findIndex((x) => CREA.has(x));
  if (k >= 0) { const n = resto[k + 1] || ''; return n && !/[$`]/.test(n) ? n : null; }
  if (tiene(resto, '--detach', '-d')) return null;
  const ns = nombres(resto);
  if (!ns.length) return undefined;
  const n = ns[0];
  if (n === 'HEAD' || n === '@') return tiene(resto, '--detach', '-d') ? null : undefined;   // no cambia de rama
  if (n === '-' || n === '@{-1}') {
    if (movida) return null;   // la anterior es la que dejó el mismo comando: no se sigue
    const prev = consultar(dir, ['rev-parse', '--symbolic-full-name', '@{-1}']);
    return prev.ok && prev.out.startsWith('refs/heads/') ? prev.out.slice('refs/heads/'.length) : null;
  }
  if (/[$`]/.test(n)) return null;
  if (g.sub === 'checkout' && ns.length > 1) return undefined;   // `git checkout <rama> <archivo>`
  if (consultar(dir, ['show-ref', '--verify', '--quiet', `refs/heads/${n}`]).ok) return n;
  const remotos = consultar(dir, ['remote']);
  const rs = remotos.ok ? remotos.out.split('\n').map((x) => x.trim()).filter(Boolean) : [];
  if (rs.some((rm) => consultar(dir, ['show-ref', '--verify', '--quiet', `refs/remotes/${rm}/${n}`]).ok)) return n;   // git la crea
  const rm = sigue && rs.find((x) => n.startsWith(`${x}/`));
  if (rm) return n.slice(rm.length + 1);   // `--track origin/x` crea `x`
  if (g.sub === 'switch') return null;
  return consultar(dir, ['rev-parse', '--verify', '--quiet', `${n}^{commit}`]).ok ? null : undefined;   // un commit: suelta
}

/**
 * La rama que sube un `git push`, o null si no sube una rama de trabajo que se sepa: un borrado, etiquetas, todas las
 * ramas, una rama compartida o un destino que no se lee.
 */
function ramaDelEmpuje(g, dir, actual, movida, consultar) {
  const resto = g.resto || [];
  if (tiene(resto, '--dry-run', '-n', '--delete', '-d', '--all', '--mirror', '--branches')) return null;
  const ns = nombres(resto);
  const refspecs = ns.slice(1);
  if (!refspecs.length && tiene(resto, '--tags')) return null;
  if (refspecs.length > 1) {
    // varias: la primera de trabajo que sube
    for (const r of refspecs) { const x = ramaDelEmpuje({ resto: [ns[0], r] }, dir, actual, movida, consultar); if (x) return x; }
    return null;
  }
  const escrito = refspecs.length && RAMA_ACTUAL.test(refspecs[0]) ? 'HEAD' : refspecs[0];
  if (escrito && (/[$`*]/.test(escrito) || escrito.startsWith(':') || escrito.startsWith('refs/tags/'))) return null;
  let rama = escrito ? escrito.replace(/^\+/, '') : null;
  // una etiqueta (`git push origin v1`) no es una rama
  const origen = rama && rama.includes(':') ? rama.slice(0, rama.indexOf(':')) : rama;
  if (origen && !/^(HEAD|@)$/.test(origen) && !consultar(dir, ['show-ref', '--verify', '--quiet', `refs/heads/${origen.replace(/^refs\/heads\//, '')}`]).ok
    && consultar(dir, ['show-ref', '--verify', '--quiet', `refs/tags/${origen.replace(/^refs\/tags\//, '')}`]).ok) return null;
  if (rama && rama.includes(':')) rama = rama.slice(rama.indexOf(':') + 1);
  if (rama && rama.startsWith('refs/') && !rama.startsWith('refs/heads/')) return null;
  if (rama) rama = rama.replace(/^refs\/heads\//, '');
  if (rama === '@' || rama === 'HEAD') rama = actual;
  else if (rama === null) {
    // sin destino escrito: la rama de empuje de la actual, como la lee el freno de guardar
    if (!actual) return null;
    if (movida) return esCompartida(actual) ? null : actual;   // el comando cambió de rama: su configuración no se leyó
    const d = brake().destinoDelEmpuje({ dir, rama: null });
    if (!d || !d.rama) return esCompartida(actual) ? null : actual;
    rama = d.rama;
  }
  return rama && !esCompartida(rama) ? rama : null;
}

/**
 * `{ dir, raiz, sub, rama, worktrees, ramaDeAntes }` del primer `git commit` o `git push` de trabajo que el comando
 * hace en una copia compartida, o null.
 */
function copiaCompartida(command, { cwd = process.cwd(), home, consultar = git } = {}) {
  if (!/\b(commit|push)\b/.test(String(command || ''))) return null;
  const copias = new Map();
  const de = (dir) => { if (!copias.has(dir)) copias.set(dir, copiaDe(dir, consultar)); return copias.get(dir); };
  const ramas = new Map();   // raíz → la rama en la que la deja el comando hasta acá (null: no se sabe)
  for (const g of brake().gitsDelShell(command, cwd, home)) {
    if (g.otro !== undefined) continue;
    const una = carpeta(g);
    if (!una) continue;
    if (!DE_CHECKOUT.has(g.sub) && g.sub !== 'commit' && g.sub !== 'push') continue;
    const c = de(una);
    if (!c) continue;
    const actual = ramas.has(c.raiz) ? ramas.get(c.raiz) : c.rama;
    if (DE_CHECKOUT.has(g.sub)) {
      const r = ramaDespuesDe(g, una, consultar, ramas.has(c.raiz));
      if (r !== undefined) ramas.set(c.raiz, r);
      continue;
    }
    const resto = g.resto || [];
    let rama = null;
    if (g.sub === 'commit') rama = !tiene(resto, '--dry-run') && actual && !esCompartida(actual) ? actual : null;
    else rama = ramaDelEmpuje(g, una, actual, ramas.has(c.raiz), consultar);
    if (rama) {
      // ¿la rama ya existe (local o en el remoto)? El paso del worktree la usa, o la crea con -b
      const existe = consultar(una, ['show-ref', '--verify', '--quiet', `refs/heads/${rama}`]).ok
        || consultar(una, ['show-ref', '--verify', '--quiet', `refs/remotes/origin/${rama}`]).ok;
      return { dir: una, raiz: c.raiz, sub: g.sub, rama, worktrees: c.worktrees, ramaDeAntes: c.rama, principal: c.principal, existe };
    }
  }
  return null;
}

/**
 * El texto del freno: qué pasó y, paso por paso, cómo pasar ese trabajo a un worktree propio sin perder la rama ni lo
 * que está sin commitear. Lo sin commitear se guarda nombrando los archivos: el freno de los cambios escondidos
 * (GIT-C6) frena un stash de toda la copia, porque en la copia compartida puede haber cambios de otra sesión. Una
 * ejecución del pipeline abierta en esa copia guarda sus rutas en el marcador: no se mueve con estos pasos, y el texto
 * dice que se pare antes del primero y se avise.
 */
function mensaje(c) {
  const que = c.sub === 'commit' ? 'commit' : 'empuje';
  const volver = c.principal || '<rama principal>';
  const wt = `${path.dirname(c.raiz)}${path.sep}${path.basename(c.raiz)}--wt-<nombre>`;
  // el comando frenado no corrió: la copia sigue en `ramaDeAntes`, y una rama que el comando creaba todavía no existe
  const existe = c.existe !== undefined ? c.existe : c.ramaDeAntes === c.rama;
  const yaEnLaPrincipal = c.ramaDeAntes && esCompartida(c.ramaDeAntes);
  return [
    `🔒 ${que} de la rama ${c.rama} desde la copia compartida de ${c.raiz}: es la carpeta principal del repo y de ella `
      + `cuelgan ${c.worktrees} worktree(s) de trabajo. Esa carpeta es de todas las sesiones de la máquina: una rama de `
      + 'trabajo ahí le cambia el piso a las demás.',
    'Si en esta copia hay una ejecución del pipeline abierta, no sigas: avisá a la coordinadora o a la persona. El marcador '
      + 'de la ejecución guarda las rutas de esta copia y no se muda con estos pasos.',
    'Si no, cómo pasar este trabajo a un worktree propio, sin perder la rama ni lo que está sin commitear:',
    `  1. git -C ${c.raiz} stash push -u -m <nombre> -- <tus archivos>      (sólo si hay algo tuyo sin commitear; nombrá `
      + 'tus archivos uno por uno, archivos que existen: en la copia compartida puede haber cambios de otra sesión)',
    yaEnLaPrincipal
      ? `  2. la copia ya está en ${c.ramaDeAntes}: salteá este paso.`
      : `  2. git -C ${c.raiz} switch ${volver}      (la copia vuelve a la rama principal)`,
    existe
      ? `  3. git -C ${c.raiz} worktree add ${wt} ${c.rama}`
      : `  3. git -C ${c.raiz} worktree add -b ${c.rama} ${wt} origin/${volver}      (la rama todavía no existe)`,
    `  4. cd ${wt}, git stash list --format='%H %gs' (el tuyo es la línea con <nombre>) y git stash apply <ese %H>      `
      + '(por su identificador: el número cambia si otra sesión guarda algo en el medio)',
    '  5. commiteá y empujá desde el worktree (guides/git-worktrees.md §«La copia compartida»).',
    '',
  ].join('\n');
}

module.exports = { copiaCompartida, copiaDe, esDeTrabajo, mensaje, RULE: 'copia-compartida' };
