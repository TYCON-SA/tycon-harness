'use strict';
/**
 * git-history-rules.js — dos reglas de la historia de git que el freno del commit (on-pre-commit.js) hace cumplir.
 *
 *   · amend-empujado: `git commit --amend` sobre un commit que ya está en el remoto (o que un `git push` anterior del
 *     mismo comando sube). Reescribe una historia que otros ya bajaron: para subirlo hace falta un empuje forzado, y en
 *     una rama compartida rompe las copias de los demás. Se arregla con un commit nuevo. Sobre un commit que no salió de
 *     la máquina, pasa.
 *   · merge-sin-no-ff: `git merge` o `git pull <remoto> <rama>` de otra rama sobre `main` o `master` sin `--no-ff` (o sin
 *     `merge.ff = false` en el repo), y `git rebase` de otra rama sobre ellas (con o sin `--no-ff`). Sin el commit de merge la historia de main no dice qué entró
 *     junto. `git merge FETCH_HEAD` se juzga por lo que trajo el fetch (el del mismo comando, o lo anotado en
 *     FETCH_HEAD), y `git merge -` por la rama anterior. Traer la remota de la MISMA rama (`git merge origin/main`,
 *     `git pull` o `git rebase origin/main` sobre main, con cualquier remoto del repo), lo que main ya contiene,
 *     `--abort`, `--continue` y `--quit` pasan: no mezclan trabajo. `--ff-only` de otra rama frena: adelanta main sin
 *     commit de merge. Un repo sin remoto (un laboratorio) no se juzga.
 *
 * Los git anteriores del mismo comando se siguen, por la raíz del repo: a qué rama y a qué commit dejan el HEAD. El
 * criterio es uno solo: se juzga sólo lo que se sabe con certeza, y en la duda no se frena. Por eso:
 *   · un `checkout`/`switch` de una rama o commit (también la rama que sólo existe en el remoto, que git crea en local),
 *     `-` y `-b`/`-c` con su punto de partida mueven el HEAD; uno que trae archivos (`git checkout <rama> <archivo>`,
 *     `git checkout <archivo>`, `-p`, o con archivos después de `--`) y `git checkout HEAD` no lo mueven; un nombre con
 *     una variable no se sabe; `--detach` deja el HEAD suelto;
 *   · `reset` con un modo, o con un solo nombre que es un commit, lo mueve; `git reset HEAD archivo` no;
 *   · un `merge` de algo que ya está en el HEAD no cambia nada, y uno que avanza sin crear commit deja el HEAD en lo que
 *     entró; `--squash`, `cherry-pick -n` y `revert -n` no lo mueven;
 *   · un `rebase`, un `pull`, un `commit`, lo que crea un commit (también `npm version` y parecidos) y lo que se decide
 *     con referencias que un `fetch` o un `pull` del mismo comando acaban de mover dejan el HEAD en un lugar que no se
 *     sabe: el amend que sigue no se juzga, hasta que un nombre que no depende de eso (una rama que el comando no tocó,
 *     un commit) lo vuelva a poner en un lugar conocido. Lo relativo al HEAD (`HEAD~1`, `-b` sin punto de partida,
 *     `ORIG_HEAD`, `HEAD@{1}`) no lo devuelve.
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
// las opciones de `git merge`, `git pull`, `git reset`, `git rebase` y `git push` con el valor en la palabra siguiente
const CON_VALOR = new Set(['-m', '-F', '--file', '-s', '--strategy', '-X', '--strategy-option', '--into-name', '--cleanup',
  '--depth', '--deepen', '--shallow-since', '--shallow-exclude', '-j', '--jobs', '--recurse-submodules-default', '-o', '--server-option', '--onto', '-x', '--exec',
  '--push-option', '--repo', '--receive-pack', '--exec']);
// las de `git checkout`/`switch` (ahí `-m` es una opción sin valor)
const CHECKOUT_CON_VALOR = new Set(['-b', '-B', '-c', '-C', '--orphan', '--conflict']);
const CREA = new Set(['-b', '-B', '-c', '-C']);
const RESET_MUEVE = new Set(['--soft', '--mixed', '--hard', '--keep', '--merge']);
// los programas que crean un commit por su cuenta (`npm version patch`): después de uno el HEAD no se sabe
const VERSIONAN = new Set(['npm', 'yarn', 'pnpm']);
const CREAN_COMMITS_OTROS = new Set(['standard-version', 'release-it', 'cz', 'commitizen', 'gitmoji']);
// la carpeta de un git, si se sabe con certeza; null si no
const carpeta = (g) => (!g.cdOpaco && Array.isArray(g.dirs) && g.dirs.length === 1 ? g.dirs[0] : null);
const relativo = (rev) => /^(HEAD|@|ORIG_HEAD|FETCH_HEAD)(?=$|[~^{@])/.test(rev);
const conVariable = (x) => /[$`]/.test(x);

function git(dir, args) {
  const r = spawnSync('git', ['-C', dir, ...args], { windowsHide: true, encoding: 'utf8', timeout: 10000 });
  return { ok: !r.error && r.status === 0, out: String(r.stdout || '').trim(), error: Boolean(r.error) };
}

const gits = (command, cwd, home) => require('./save-brake.js').gitsDelShell(command, cwd, home);

function nombresCon(resto, conValor) {
  const out = [];
  for (let k = 0; k < resto.length; k++) {
    if (resto[k] === '--') break;
    if (conValor.has(resto[k])) { k += 1; continue; }
    if (!resto[k].startsWith('-') || resto[k] === '-') out.push(resto[k]);
  }
  return out;
}
// sin las opciones ni el valor de las que lo llevan aparte (`-m <mensaje>`, `-s <estrategia>`…): quedan los nombres
const nombres = (resto) => nombresCon(resto, CON_VALOR).filter((x) => x !== '-');

/** Lo que consulta cada regla de un repo, con memoria por comando: su raíz, sus remotos y si un nombre es un commit. */
function repo(consultar) {
  const raices = new Map(); const remotosDe = new Map(); const ramaDe = new Map(); const ffDe = new Map();
  return {
    raiz: (dir) => {
      if (!raices.has(dir)) { const r = consultar(dir, ['rev-parse', '--show-toplevel']); raices.set(dir, r.ok && r.out ? r.out : dir); }
      return raices.get(dir);
    },
    remotos: (dir) => {
      if (!remotosDe.has(dir)) { const r = consultar(dir, ['remote']); remotosDe.set(dir, r.ok ? r.out.split('\n').map((x) => x.trim()).filter(Boolean) : null); }
      return remotosDe.get(dir);
    },
    // la rama de la carpeta antes de correr nada; null si el HEAD está suelto o no se sabe
    rama: (dir) => {
      if (!ramaDe.has(dir)) { const r = consultar(dir, ['symbolic-ref', '--short', '-q', 'HEAD']); ramaDe.set(dir, r.ok && r.out ? r.out : null); }
      return ramaDe.get(dir);
    },
    // `merge.ff` del repo: 'false' hace de cada merge un --no-ff
    sinAvance: (dir) => {
      if (!ffDe.has(dir)) { const r = consultar(dir, ['config', '--get', 'merge.ff']); ffDe.set(dir, r.ok && r.out === 'false'); }
      return ffDe.get(dir);
    },
    // ¿es un commit? `{ ok, sinRespuesta }`: git que no contesta no es «no»
    resuelveX: (dir, rev) => { const r = consultar(dir, ['rev-parse', '--verify', '--quiet', `${rev}^{commit}`]); return { ok: r.ok, sinRespuesta: Boolean(r.error) }; },
    resuelve: (dir, rev) => consultar(dir, ['rev-parse', '--verify', '--quiet', `${rev}^{commit}`]).ok,
    esRama: (dir, n) => consultar(dir, ['show-ref', '--verify', '--quiet', `refs/heads/${n}`]).ok,
    antepasado: (dir, a, b) => consultar(dir, ['merge-base', '--is-ancestor', a, b]).ok,
  };
}

/**
 * A dónde deja el HEAD un `checkout`/`switch`: `{ no: true }` (trae archivos, no lo mueve), `{ incierto: true }`,
 * `{ anterior: true }` (`-`), o `{ rev, rama, relativo }` (`rev` null: el mismo commit; `rama` null: suelto).
 * `desde` arma una expresión relativa al HEAD desde donde quedó en este comando.
 */
function leerCheckout(g, dir, R, desde) {
  let resto = g.resto || [];
  if (resto.some((x) => x === '-p' || x === '--patch')) return { no: true };
  const corte = resto.indexOf('--');
  if (corte >= 0 && corte < resto.length - 1) return { no: true };   // archivos después de `--`
  if (corte >= 0) resto = resto.slice(0, corte);                     // `git checkout main --`: cambia de rama
  if (resto.includes('--orphan')) return { incierto: true };
  const suelto = resto.some((x) => x === '--detach' || x === '-d');
  const ns = nombresCon(resto, CHECKOUT_CON_VALOR);
  if (ns.some(conVariable) || resto.some((x, i) => CREA.has(x) && conVariable(resto[i + 1] || ''))) return { incierto: true };
  const k = resto.findIndex((x) => CREA.has(x));
  if (k >= 0) {
    const punto = ns.find((x) => x !== '-');
    return { rev: punto ? desde(punto) : null, rama: resto[k + 1] || null, relativo: !punto || relativo(punto) };
  }
  if (ns[0] === '-' || ns[0] === '@{-1}') return { anterior: true, suelto };
  if (!ns.length || (g.sub === 'checkout' && ns.length > 1)) return { no: true };
  const n = ns[0];
  if (n === 'HEAD' && !suelto) return { no: true };   // git no cambia de rama
  const rs = R.remotos(dir) || [];
  // `--track origin/main` crea `main` en la punta remota
  if (resto.some((x) => x === '-t' || x === '--track')) {
    const rm = rs.find((x) => n.startsWith(`${x}/`));
    if (rm && R.resuelve(dir, n)) return { rev: n, rama: n.slice(rm.length + 1), relativo: false };
  }
  const e = desde(n);
  const x = R.resuelveX(dir, e);
  if (x.sinRespuesta) return { incierto: true };
  if (x.ok) return { rev: e, rama: !suelto && !relativo(n) && R.esRama(dir, n) ? n : null, relativo: relativo(n) };
  const remota = rs.map((rm) => `${rm}/${n}`).find((y) => R.resuelve(dir, y));
  if (remota) return { rev: remota, rama: suelto ? null : n, relativo: false };   // la rama que sólo existe en el remoto
  return g.sub === 'switch' ? { incierto: true } : { no: true };                  // un checkout de un archivo no mueve
}

/** `{ dir, sha, remotas }` del primer `git commit --amend` sobre un commit que ya está en el remoto, o null. */
function amendEmpujado(command, { cwd = process.cwd(), home, consultar = git } = {}) {
  if (!/--amend/.test(String(command || ''))) return null;
  const R = repo(consultar);
  // raíz → { objetivo, rama, previo, incierto, traido, tocadas, empuja }: a qué commit quedó el HEAD y en qué rama; dónde
  // estaba antes del último checkout (para `-`); si un fetch o pull movió las remotas; las ramas que el comando movió;
  // si un `git push` anterior sube la rama
  const est = new Map();
  const de = (r, dir) => {
    if (!est.has(r)) est.set(r, { objetivo: 'HEAD', rama: R.rama(dir), previo: '@{-1}', incierto: false, traido: false, tocadas: new Set(), empuja: false });
    return est.get(r);
  };
  const todas = [];   // cada raíz que se vio, para lo que corre sin carpeta (npm version)
  for (const g of gits(command, cwd, home)) {
    if (g.otro !== undefined) {
      const ps = g.ps || [];
      if ((VERSIONAN.has(g.otro) && ps.includes('version')) || CREAN_COMMITS_OTROS.has(g.otro)) {
        const dirs = g.dirs && g.dirs.length === 1 ? g.dirs : [cwd];
        for (const s of [...todas, de(R.raiz(dirs[0]), dirs[0])]) { if (s.rama) s.tocadas.add(s.rama); s.incierto = true; }
      }
      continue;
    }
    const una = carpeta(g);
    if (!una) continue;
    const s = de(R.raiz(una), una);
    if (!todas.includes(s)) todas.push(s);
    const resto = g.resto || [];
    const sub = g.sub;
    const desde = (rev) => {
      if (s.objetivo === 'HEAD' || !relativo(rev)) return rev;
      return /^@\{/.test(rev) ? s.objetivo + rev : s.objetivo + rev.replace(/^(HEAD|@)/, '');
    };
    // ¿un nombre depende de algo que el comando movió? Lo relativo después de un movimiento, una rama que el comando
    // tocó, o una remota después de un fetch o pull
    const movido = (n) => (relativo(n) && (s.incierto || /^(ORIG_HEAD|FETCH_HEAD|HEAD@|@@)/.test(n) && s.objetivo !== 'HEAD'))
      || s.tocadas.has(n.replace(/@\{.*$/, '')) || (s.traido && (R.remotos(una) || []).some((rm) => n === rm || n.startsWith(`${rm}/`)));
    // `previo` es la rama de antes del último checkout/switch (lo que usa `-`): sólo esos dos la cambian
    const cambiarRama = (rama) => { s.previo = s.incierto ? null : (s.rama || s.objetivo); s.rama = rama; };
    const mover = (rev) => { s.objetivo = rev; s.incierto = false; };
    const sinSaber = () => { if (s.rama) s.tocadas.add(s.rama); s.incierto = true; };
    if (sub === 'commit') {
      if (resto.includes('--amend') && !s.incierto && !resto.includes('--dry-run')) {
        const head = consultar(una, ['rev-parse', '--verify', '--quiet', `${s.objetivo}^{commit}`]);
        if (head.ok && head.out) {
          if (s.empuja) return { dir: una, sha: head.out, remotas: ['(lo sube un git push anterior de este mismo comando)'] };
          const remotas = consultar(una, ['branch', '-r', '--contains', head.out]);
          if (remotas.ok && remotas.out) return { dir: una, sha: head.out, remotas: remotas.out.split('\n').map((x) => x.trim()).filter(Boolean) };
        }
      }
      if (!resto.includes('--dry-run')) sinSaber();
      continue;
    }
    if (sub === 'push') {
      // sube la rama del HEAD: sin nombres, o con ella, HEAD o `--all` entre lo que nombra
      const ns = nombres(resto).slice(1);
      // borrar una rama remota o subir sólo etiquetas no sube la rama
      if (!resto.some((x) => ['--dry-run', '-n', '--delete', '-d', '--tags'].includes(x)) && !s.incierto
        && (!ns.length || resto.includes('--all') || ns.some((x) => { const de2 = x.replace(/^\+/, '').split(':')[0]; return de2 === 'HEAD' || (s.rama && de2 === s.rama); }))) s.empuja = true;
      continue;
    }
    if (sub === 'fetch' || (sub === 'remote' && resto[0] === 'update')) { s.traido = true; continue; }
    if (sub === 'checkout' || sub === 'switch') {
      const c = leerCheckout(g, una, R, desde);
      if (c.no) continue;
      if (c.incierto) { cambiarRama(null); s.incierto = true; s.empuja = false; continue; }
      if (c.anterior) {
        if (s.previo === null) { cambiarRama(null); s.incierto = true; s.empuja = false; continue; }
        const vuelve = s.previo;
        const esRama = vuelve !== '@{-1}' && R.esRama(una, vuelve);
        cambiarRama(c.suelto ? null : (esRama ? vuelve : null));
        if (movido(vuelve) && vuelve !== '@{-1}') { s.incierto = true; continue; }
        mover(vuelve); s.empuja = false;
        continue;
      }
      if (c.rev === null) { cambiarRama(c.rama); continue; }   // `-b` sin punto de partida: el mismo commit, otra rama
      const nombre = (g.resto || []).find((x) => x === c.rev) || c.rev;
      if (s.incierto && c.relativo) { cambiarRama(c.rama); continue; }
      if (movido(nombre)) { cambiarRama(c.rama); s.incierto = true; continue; }
      cambiarRama(c.rama);
      mover(c.rev); s.empuja = false;
      continue;
    }
    if (sub === 'reset') {
      if (resto.includes('--')) continue;
      const ns = nombres(resto);
      const conModo = resto.some((x) => RESET_MUEVE.has(x));
      if (ns.length > 1 || !ns.length) continue;   // archivos, o `git reset --hard`: el mismo commit
      if (conVariable(ns[0]) || movido(ns[0])) { if (conModo || R.resuelve(una, desde(ns[0]))) sinSaber(); continue; }
      if (s.incierto && relativo(ns[0])) continue;
      const e = desde(ns[0]);
      const x = R.resuelveX(una, e);
      if (x.ok) { mover(e); if (s.rama) s.tocadas.add(s.rama); s.empuja = false; }
      else if (conModo || x.sinRespuesta) sinSaber();
      continue;
    }
    if (sub === 'merge') {
      if (resto.some((x) => ['--squash', '--abort', '--quit'].includes(x))) continue;   // no mueven el HEAD
      if (s.incierto) continue;
      if (resto.some((x) => ['--no-ff', '--no-commit', '--continue'].includes(x)) || R.sinAvance(una)) { sinSaber(); continue; }
      const ns = nombres(resto);
      const t = ns.length === 1 && !conVariable(ns[0]) ? desde(ns[0]) : null;
      if (!t || movido(ns[0]) || !R.resuelve(una, t)) { sinSaber(); continue; }
      if (R.antepasado(una, t, s.objetivo)) continue;                        // ya estaba: no cambia nada
      if (R.antepasado(una, s.objetivo, t)) { mover(t); if (s.rama) s.tocadas.add(s.rama); continue; }   // avanza
      sinSaber();                                                             // crea un commit de merge
      continue;
    }
    if (sub === 'rebase' || sub === 'pull' || sub === 'am') {
      if (sub === 'pull') s.traido = true;
      sinSaber();
      continue;
    }
    if (sub === 'cherry-pick' || sub === 'revert') {
      if (resto.some((x) => ['-n', '--no-commit', '--quit'].includes(x))) continue;
      sinSaber();
    }
  }
  return null;
}

/**
 * `{ dir, rama, que, comando }` del primer `git merge`, `git pull <remoto> <rama>` o `git rebase` de otra rama sobre
 * main o master sin `--no-ff`, o null. La rama de destino es la de la carpeta, o la que deja un `git checkout`/`git
 * switch` anterior del mismo comando en el mismo repo. `comando`: lo que va después de `git merge --no-ff`.
 */
function mergeSinNoFf(command, { cwd = process.cwd(), home, consultar = git } = {}) {
  if (!/merge|pull|rebase/.test(String(command || ''))) return null;
  const R = repo(consultar);
  const rama = new Map();     // raíz → { actual, previo }: la rama que dejó un checkout/switch anterior (null: no se sabe)
  const traido = new Map();   // raíz → lo que trajo un `git fetch <remoto> <ramas>` anterior del mismo comando
  // lo que está en FETCH_HEAD para mezclar (las líneas que no son `not-for-merge`: una rama, una etiqueta, cualquier
  // referencia, como la de un pedido, o la rama por defecto del remoto, que va sin nombre), o null si no se sabe
  const deFetchHead = (dir, r) => {
    if (traido.has(r)) return traido.get(r);
    const x = consultar(dir, ['rev-parse', '--git-path', 'FETCH_HEAD']);
    if (!x.ok || !x.out) return null;
    let text = '';
    try { text = require('fs').readFileSync(require('path').resolve(dir, x.out), 'utf8'); } catch (_) { return null; }
    const out = text.split('\n').filter((l) => l.trim() && !/\tnot-for-merge\t/.test(l)).map((l) => {
      const m = /\t(?:branch |tag |remote-tracking branch )?'([^']+)' of /.exec(l);
      if (m) return m[1].replace(/^refs\/heads\//, '');
      return /^[0-9a-f]{7,}\t\t[^']*$/.test(l) ? 'HEAD' : '(una referencia que no sé leer)';
    });
    return out.length ? out : null;
  };
  const ramaDe = (dir, r) => (rama.has(r) ? rama.get(r).actual : R.rama(dir));
  const previoDe = (dir, r) => {
    if (rama.has(r)) return rama.get(r).previo;
    const x = consultar(dir, ['rev-parse', '--abbrev-ref', '@{-1}']);
    return x.ok && x.out ? x.out : null;
  };
  for (const g of gits(command, cwd, home)) {
    if (g.otro !== undefined) continue;
    const resto = g.resto || [];
    const una = carpeta(g);
    if (!una) continue;
    const r = R.raiz(una);
    if (g.sub === 'checkout' || g.sub === 'switch') {
      const c = leerCheckout(g, una, R, (x) => x);
      if (c.no) continue;
      const antes = ramaDe(una, r);
      let nueva = null;
      if (c.incierto) nueva = null;
      else if (c.anterior) nueva = c.suelto ? '(suelto)' : previoDe(una, r);
      else nueva = c.rama || '(suelto)';
      rama.set(r, { actual: nueva, previo: antes });
      continue;
    }
    if (g.sub === 'fetch') {
      const [remoto, ...refs] = nombres(resto);
      if (remoto && refs.length) traido.set(r, refs.map((x) => x.replace(/^\+/, '').replace(/^refs\/heads\//, '').split(':')[0]));
      else traido.set(r, null);   // trae lo de siempre: no se sabe qué queda para mezclar
      continue;
    }
    // en un rebase, `--no-ff` no crea un commit de merge (sólo fuerza a reescribir): no lo deja pasar
    if (!['merge', 'pull', 'rebase'].includes(g.sub) || resto.some((x) => MERGE_QUE_PASA.has(x) && !(g.sub === 'rebase' && x === '--no-ff'))) continue;
    if (g.sub === 'rebase' && resto.some((x) => ['--skip', '--show-current-patch'].includes(x))) continue;
    if (g.sub === 'merge' && R.sinAvance(una) && !resto.some((x) => x === '--ff' || x === '--ff-only')) continue;   // merge.ff = false
    const rs = R.remotos(una);
    if (!rs || !rs.length) continue;   // sin remoto (o sin poder saberlo): nadie más bajó esta historia
    const destino = ramaDe(una, r);
    if (!destino || !RAMAS_PRINCIPALES.has(destino)) continue;
    const todos = nombresCon(resto, CON_VALOR);
    const ns = todos.filter((x) => x !== '-');
    const conFetchHead = g.sub === 'merge' && ns.includes('FETCH_HEAD');
    const args = ns.filter((x) => x !== 'FETCH_HEAD');
    // lo que entra: en un pull, lo que sigue al remoto (sin nada, la remota de la misma rama); en un rebase, su base (sin
    // nada, la de seguimiento); en un merge, cada nombre, y `-` es la rama anterior
    let entra;
    if (g.sub === 'pull') {
      const [remoto, ...refs] = args;
      if (!refs.length) continue;
      entra = refs.map((x) => (remoto === '.' ? x : `${remoto}/${x.replace(/^refs\/heads\//, '').split(':')[0]}`));
    } else if (g.sub === 'rebase') {
      entra = args.length ? [args[0]] : [];
    } else {
      entra = args;
      if (g.sub === 'merge' && todos.includes('-')) { const p = previoDe(una, r); entra = [...entra, p || '(la rama anterior)']; }
      // `git merge FETCH_HEAD`: lo que trajo el fetch (de este comando, o lo que quedó anotado en FETCH_HEAD)
      if (conFetchHead) { const f = deFetchHead(una, r); if (f) entra = [...entra, ...f.map((x) => `FETCH_HEAD (${x})`)]; }
    }
    if (!entra.length || entra.some(conVariable)) continue;
    // la remota de la misma rama (con cualquier remoto del repo, su rama por defecto, o una dirección en un pull), la misma
    // rama, `HEAD` o la de seguimiento: no mezcla trabajo
    const sola = (x) => x.replace(/^.*\//, '');
    const misma = (x) => x === destino || x === `FETCH_HEAD (${destino})` || x === 'FETCH_HEAD (HEAD)'
      || x === 'HEAD' || x === '@{u}' || x === '@{upstream}' || x === `${destino}@{u}` || x === `${destino}@{upstream}`
      || rs.some((rm) => x === rm || x === `${rm}/HEAD` || x === `${rm}/${destino}` || x === `refs/remotes/${rm}/${destino}`)
      || (g.sub === 'pull' && (sola(x) === destino || sola(x) === 'HEAD'));
    // lo que main ya contiene tampoco mezcla nada (git dice «Already up to date»)
    const yaEsta = (x) => !/^FETCH_HEAD \(|^\(/.test(x) && R.antepasado(una, x, destino);
    const otras = entra.filter((x) => !misma(x) && !yaEsta(x));
    if (otras.length) return { dir: una, rama: destino, que: otras.join(' '), comando: [...new Set(otras.map((x) => (/^FETCH_HEAD \(/.test(x) ? 'FETCH_HEAD' : x)))].join(' ') };
  }
  return null;
}

module.exports = { amendEmpujado, mergeSinNoFf };
