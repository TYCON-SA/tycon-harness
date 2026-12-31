'use strict';
/**
 * bash-gate-merge-records.js — una parte de on-bash-write-gate.js, el freno de escrituras por consola: las constancias
 * que un comando de git trae de otra ref. bash-gate-expansions.js la re-exporta con el mismo nombre.
 */
const fs = require('fs');
const path = require('path');
// si el repo de un `git remote add origin` ya tiene origin, o es uno de juguete que el mismo comando acaba de crear
const origen = require('./bash-gate-origin.js');
const { ACCIONES_QUE_ESCRIBEN_CONFIG, formaDeGitConfig, opcionDesconocida } = origen;
const { recordado } = require('./bash-gate-decision-memo.js');

// los git que no traen nada de otro repo ni arman una versión con archivos elegidos de a uno
const SIN_NADA_DE_AFUERA = /^(?:cat-file|commit-tree|diff|grep|log|ls-files|ls-remote|ls-tree|merge-base|merge-tree|read-tree|rev-list|rev-parse|show|status|symbolic-ref|update-ref)$/;
// lo que nombra una carpeta guardada en git: el control que usa las constancias, o la del salteo del pase, que vale donde
// esté; y las carpetas que empiezan con punto, donde viven las demás (detrás de cada nombre viene su id, en binario)
const CONTROL_O_SALTEO = / (?:run-base-controls\.sh|controls-from-base\.json|adversarial-skips\.jsonl)\0/i;
const CARPETA_CON_PUNTO = /40000 (\.[\w.-]+)\0/g;

/**
 * ¿Ninguna versión guardada en el repo de `base` tiene una constancia (`esConstancia`) ni el control que las usa? Mira
 * todo lo que git guarda ahí: de cualquier rama, de ninguna o prestado de otro repo, con un solo git para todas las
 * carpetas. Contesta que no si git falla, o si ese repo baja al correr lo que le falta o mueve sus submódulos: no se sabe.
 */
function repoSinConstancias(base, esConstancia) {
  const hasta = Date.now() + 10000;
  const leer = (argv, input) => {
    const r = require('./path-resolver.js').spawnGit(base, ['--no-replace-objects', ...argv], { timeout: 5000, maxBuffer: 64 * 1024 * 1024, binary: true, input });
    if (r.error || r.status !== 0 || Date.now() > hasta) throw new Error('git no contestó');
    return r.stdout.toString('latin1');
  };
  try {
    if (/^(?:extensions\.partialclone|remote\..*\.promisor|submodule\.recurse)=/im.test(leer(['config', '--list']))) return false;
    const carpetas = [...leer(['cat-file', '--batch-all-objects', '--unordered', '--batch-check=%(objecttype) %(objectname)']).matchAll(/^tree (\w+)$/gm)].map((m) => m[1]);
    const [conPunto, ids] = [new Set(), new Set()];
    for (let i = 0; i < carpetas.length; i += 2000) {
      const texto = leer(['cat-file', '--batch'], `${carpetas.slice(i, i + 2000).join('\n')}\n`);
      if (CONTROL_O_SALTEO.test(texto)) return false;
      for (const m of texto.matchAll(CARPETA_CON_PUNTO)) { conPunto.add(m[1]); ids.add(Buffer.from(texto.substr(m.index + m[0].length, carpetas[i].length / 2), 'latin1').toString('hex')); }
    }
    const vacia = leer(['hash-object', '-t', 'tree', '--stdin'], '').trim();
    const rutas = new Set(leer(['diff-tree', '--stdin', '-r', '-z', '--name-only', '--no-renames'], [...ids].map((id) => `${vacia} ${id}\n`).join('')).split('\0').map((r) => r.replace(/^(?:\w+ \w+\n)+/, '')));
    return ![...rutas].some((r) => [...conPunto].some((carpeta) => esConstancia(`${carpeta}/${r}`)));
  } catch (_) { return false; }
}

/** ¿Se lee lo que corre `tramo`, y no cambia de repo ni de carpeta sin que se vea, ni trae algo de otro lado? */
function nadaDeAfuera(tramo) {
  const { nombreDeComando, palabrasEnteras, pelarEnv, sinPalabrasDelShell } = require('./bash-gate-expansions.js');
  if (/\bGIT_(?!(?:AUTHOR|COMMITTER)_)[A-Z_]+|\bobjects\//.test(tramo)) return false;
  // lo de adentro de un `$(…)` es otro tramo de la lista: acá cuenta como una palabra
  let t = String(tramo);
  for (let antes = ''; antes !== t;) { antes = t; t = t.replace(/\$\(\([^()]*\)\)|\$\([^()]*\)/g, '_'); }
  const w = palabrasEnteras(sinPalabrasDelShell(pelarEnv(t).resto)).filter((x) => x !== '');
  if (/^(?:popd|source|\.|eval|alias)$|^[$`]/.test(w[0] || '') || (w[0] === '_' && w.length > 1)) return false;
  return nombreDeComando(w[0]) !== 'git' || SIN_NADA_DE_AFUERA.test(w.find((x, k) => k > 0 && !x.startsWith('-') && !/^-[Cc]$/.test(w[k - 1])) || '');
}

/**
 * ¿Se sabe que este `git read-tree` o `git update-ref` no trae una constancia, aunque la versión se arme al correr
 * (`"$arbol"`)? Sí, cuando se ve la carpeta donde corre, nada en el comando trae algo de otro lado y en ese repo no hay de
 * dónde sacarla. Una variable donde podría ir una opción frena: en `read-tree`, la versión va detrás de `--`.
 */
function noHayDeDondeTraerla(c, args, base, esConstancia, { tramo, todos, bases }) {
  if (!todos || !bases || bases.sinResolver) return false;
  const hastaLosGuiones = args.includes('--') ? args.slice(0, args.indexOf('--')) : args;
  const aLaVista = c === 'git read-tree' ? hastaLosGuiones.every((w) => /^(?:-[imnquv]+|--reset|\w[\w.@^~/-]*)$/.test(w))
    : c === 'git update-ref' && args.length === 2 && /^refs\/heads\//.test(args[0]);
  return aLaVista && !require('./bash-gate-git-batch.js').repoDeOtroLadoEn(require('./bash-gate-expansions.js').sinPalabrasDelShell(tramo))
    && recordado('nada-de-afuera', todos, () => todos.every(nadaDeAfuera)) && recordado('repo-sin-constancias', base, () => repoSinConstancias(base, esConstancia));
}

/**
 * Las constancias que un comando de git trae de otra ref al árbol, al índice o a la historia de una rama, con el motivo:
 * `merge`, `reset`, `cherry-pick`, `revert`, `read-tree`, `rebase` (también lo que corre con `-x` y la lista de tareas
 * de un `--continue`), `pull`, `stash apply|pop|branch`, el cambio de rama con constancias sin commitear, y lo que mueve
 * una rama por fuera (`branch -f|-M|-C`, `update-ref`, `fetch . a:b`, `push . a:b`). Las que la rama principal del
 * remoto ya tiene iguales pasan, porque llegaron por un pedido; esa rama vale sólo si su copia la escribió git al bajarla
 * (su registro), y por eso escribir a mano las copias del remoto o cambiar a dónde apunta `origin` no pasa. Si git no
 * contesta, la ref no se pudo mirar y no pasa (salvo `noHayDeDondeTraerla`). Fuera de alcance: editar a mano los archivos
 * de `.git`. `extra.tramo`: el tramo entero, con lo de antes del comando · `extra.todos`: los de todo lo que corre ·
 * `extra.anidado(cmd)`: lo mismo para un comando adentro.
 */
function constanciasDeOtraRama(c, args, base, isControlApproval, extra = {}) {
  const { spawnGit } = require('./path-resolver.js');
  // todas son lecturas: dentro de una decisión, la misma pregunta se contesta una vez (lib/bash-gate-decision-memo.js, T-1106)
  const git = (argv) => recordado('git', [base, ...argv].join('\0'), () => {
    // (con lugar para la lista de un repo de formularios, donde main trae miles de archivos: pasado el tope, no contesta)
    const r = spawnGit(base, argv, { timeout: 5000, maxBuffer: 64 * 1024 * 1024 });
    return r.error || r.status !== 0 ? null : String(r.stdout);
  });
  const tramo = String(extra.tramo || '');
  // en una carpeta donde git no puede correr no trae nada (`cd /repo; git merge …` desde fuera de todo repo, T-1223)
  if (require('./bash-gate-no-repo.js').fueraDeTodoRepo({ c, carpeta: base, tramo, comando: extra.comando, unico: (extra.bases || {}).unico })) return [];
  const anidado = extra.anidado || (() => []);
  const commit = (ref) => (git(['rev-parse', '--verify', '-q', '--end-of-options', `${ref}^{commit}`]) || '').trim() || null;
  const out = [];
  // la rama principal del remoto, si su copia la escribió git al bajarla (fetch, pull o push); una copia sin registro
  // (recién clonada, o escrita a mano) no prueba nada hasta el próximo `git fetch`
  const principal = (() => {
    for (const r of ['refs/remotes/origin/main', 'refs/remotes/origin/master']) {
      const sha = commit(r);
      if (!sha) continue;
      const ultimo = (git(['reflog', 'show', '-n1', '--format=%H%x09%gs', r]) || '').trim().split('\t');
      return ultimo[0] === sha && /^(?:fetch|pull|update by push)\b/.test(ultimo[1] || '') ? sha : null;
    }
    return null;
  })();
  const blob = (ref, p) => (git(['rev-parse', '--verify', '-q', `${ref}:${p}`]) || '').trim() || null;
  // un `git ls-tree` por ref y tanda de rutas, no un `rev-parse` por cada una (T-1560); una ref con `:` (un árbol), una por una
  const blobs = (ref, rutas) => {
    const objetos = new Map();
    for (let i = 0; i < rutas.length; i += 200) {
      const r = rutas.length > 1 && !String(ref).includes(':') ? git(['--literal-pathspecs', 'ls-tree', '-r', '-z', '--full-tree', '--end-of-options', ref, '--', ...rutas.slice(i, i + 200)]) : null;
      if (r === null) return (p) => blob(ref, p);
      for (const m of r.split('\0').map((x) => /^\d+ \w+ (\w+)\t([\s\S]+)$/.exec(x))) if (m) objetos.set(m[2], m[1]);
    }
    return (p) => objetos.get(p) || null;
  };
  // las rutas de constancias que quedan distintas al pasar de `desde` a `hasta`, salvo las que se borran
  // `acepta(p)`: la constancia `p` que trae `hasta` ya se sabe buena (el avance hasta la rama del remoto, más abajo)
  const comparar = (desde, hasta, nombre, rutas = [], acepta = null) => {
    if (/^-/.test(desde) || /^-/.test(hasta)) { out.push(`no pude ver qué constancias trae ${nombre}`); return; }
    const r = git(['diff', '--name-only', '--no-renames', '--diff-filter=d', '--end-of-options', desde, hasta, ...(rutas.length ? ['--', ...rutas] : [])]);
    if (r === null && noHayDeDondeTraerla(c, args, base, isControlApproval, extra)) return;
    if (r === null) { out.push(`no pude ver qué constancias trae ${nombre}${principal ? '' : ' (la rama principal no está confirmada: git fetch)'}`); return; }
    const traidas = r.split(/\r?\n/).filter(Boolean).filter((x) => isControlApproval(x));
    const deHasta = blobs(hasta, traidas);
    const dePrincipal = principal ? blobs(principal, traidas) : null;
    for (const p of traidas) {
      const traida = deHasta(p);
      if (principal && traida && dePrincipal(p) === traida) continue;
      if (acepta && acepta(p)) continue;
      out.push(`${p} desde ${nombre}${principal ? '' : ' (la rama principal no está confirmada: corré git fetch)'}`);
    }
  };
  // el avance hasta la copia de la propia rama de origin con constancias firmadas en otra máquina (A211)
  const delRemoto = (ref, mb) => require('./bash-gate-remote-copy.js').aceptaDelRemoto({ git, commit, blob, args, sueltas, comando: extra.comando ?? tramo, ref, mb });
  const fusion = (ref, desde = 'HEAD', { avanceDelRemoto = false } = {}) => {
    const mb = (git(['merge-base', '--end-of-options', desde, ref]) || '').trim() || null;
    if (!mb) { out.push(`no pude ver qué constancias trae ${ref}`); return; }
    comparar(mb, ref, ref, [], avanceDelRemoto && desde === 'HEAD' ? delRemoto(ref, mb) : null);
  };
  // mover la rama `nombre` (o crearla) a `ref`: lo que trae es lo que cambia en su historia
  const mover = (nombre, ref) => {
    if (/^refs\/remotes\//.test(nombre)) { out.push(`${nombre}: la copia del remoto la escribe git fetch, no a mano`); return; }
    if (!commit(ref) && noHayDeDondeTraerla(c, args, base, isControlApproval, extra)) return;
    if (!commit(ref)) { out.push(`no pude ver qué constancias trae ${ref}`); return; }
    const antes = commit(nombre) || commit(/^refs\//.test(nombre) ? nombre : `refs/heads/${nombre}`);
    if (antes) comparar(antes, ref, ref); else fusion(ref);
  };
  const config = c === 'git config' ? formaDeGitConfig(args) : null;
  // `-c remote.origin.url=…` o `GIT_CONFIG_*` en el tramo: lo que se baja ya no es del remoto. Un `git config` que sólo
  // lee (`--get remote.origin.url`) no cambia a dónde apunta, aunque lo nombre
  const soloLee = config && config.lee && !args.some((w) => ACCIONES_QUE_ESCRIBEN_CONFIG.test(w));
  if (!soloLee && /\bremote\.origin\.(?:url|fetch|pushurl)\b|\bGIT_CONFIG_(?:PARAMETERS|COUNT|KEY_\d+)=/i.test(tramo) && ['git fetch', 'git pull', 'git remote', 'git config'].includes(c)) {
    out.push('cambiar a dónde apunta origin deja de probar qué está en la rama principal');
    return out;
  }
  if (config) {
    const { sueltos, sub, clave, lee, quita } = config;
    const pone = !lee && !quita && (sub ? sub === 'set' : sueltos.length >= 2) && /^remote\.origin\./i.test(clave || '');
    // borrar la sección de origin, o renombrarla (desde o hacia origin), también cuenta: sin origin, después
    // `git remote add origin` lo pone a apuntar a otro lado
    const seccion = sub ? /^(?:remove-section|rename-section)$/.test(sub) : args.some((w) => /^--(?:remove-section|rename-section)$/.test(w));
    const nombres = sub ? sueltos.slice(1, 3) : sueltos.slice(0, 2);
    // con una opción que no conozco antes del subcomando, la palabra del subcomando vale donde esté
    const suelta = sueltos.findIndex((w) => /^(?:remove-section|rename-section)$/.test(w));
    const deOrigin = (ns) => ns.some((n) => /^remote\.origin$/i.test(n));
    const dudosa = !lee && opcionDesconocida(args) && sueltos.some((n) => /^remote\.origin(?:\.|$)/i.test(n));
    if (pone || dudosa || (seccion && deOrigin(nombres)) || (suelta >= 0 && deOrigin(sueltos.slice(suelta + 1, suelta + 3)))) out.push('cambiar a dónde apunta origin deja de probar qué está en la rama principal');
    return out;
  }
  if (c === 'git remote') {
    const sub = args.find((w) => !w.startsWith('-'));
    const resto = args.slice(args.indexOf(sub) + 1).filter((w) => !w.startsWith('-'));
    const automatico = args.some((w) => /^(?:-a|--auto|-d|--delete)$/.test(w));
    // `add origin` en un repo sin origin no cambia a dónde apunta: no apuntaba a ningún lado. Como sacar origin frena
    // (`remove`, `rename origin …`, `git config`), un repo sin origin no lo tuvo, o lo perdió editando .git a mano.
    const nuevo = (sub === 'add' && resto[0] === 'origin'
      && (origen.yaHayOrigin(base) === false || origen.recienIniciado(extra.previos, tramo)))
      // `set-url origin <url>` solo y a la vista: lo firma la persona por su cuadro (GIT-C8 del freno de seguridad, T-546)
      || (sub === 'set-url' && Boolean(origen.cambioDeOriginALaVista(extra.comando)));
    if ((/^(?:set-url|add|remove|rm)$/.test(sub || '') && resto[0] === 'origin' && !nuevo) || (sub === 'rename' && (resto[0] === 'origin' || resto[1] === 'origin')) || (sub === 'set-head' && resto[0] === 'origin' && !automatico)) {
      out.push('cambiar a dónde apunta origin deja de probar qué está en la rama principal');
    }
    return out;
  }
  // retomar: la lista de tareas que queda se mira como si se corriera ahora; abandonar o saltear no trae nada
  if (args.some((w) => /^--(?:abort|quit|skip|edit-todo|show-current-patch)$/.test(w))) return out;
  if (args.includes('--continue')) {
    if (c === 'git rebase') {
      const dir = ['rebase-merge', 'rebase-apply'].map((d) => (git(['rev-parse', '--git-path', d]) || '').trim()).map((d) => (d && !path.isAbsolute(d) ? path.join(base, d) : d)).find((d) => d && fs.existsSync(d));
      if (!dir) return out;
      let lista = '';
      try { lista = fs.readFileSync(path.join(dir, 'git-rebase-todo'), 'utf8'); } catch (_) { return out; }
      let propia = '';
      try { propia = fs.readFileSync(path.join(dir, 'orig-head'), 'utf8').trim(); } catch (_) { /* sin la punta de antes, todo commit se mira */ }
      for (const linea of lista.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))) {
        const m = /^(?:p|pick|r|reword|e|edit|s|squash|f|fixup)\s+(?:-[Cc]\s+)?(\S+)/.exec(linea);
        const x = /^(?:x|exec)\s+(.+)$/.exec(linea);
        if (x) { out.push(...anidado(x[1])); continue; }
        if (m) {
          // los commits de la rama que se rebasa ya están en ella; uno de afuera, agregado a la lista, se mira
          if (propia && git(['merge-base', '--is-ancestor', '--end-of-options', m[1], propia]) !== null) continue;
          comparar(`${m[1]}^`, m[1], m[1]);
        } else if (!/^(?:d|drop|b|break|l|label|t|reset|u|update-ref|noop)\b/.test(linea)) out.push(`la lista de tareas tiene «${linea.slice(0, 60)}»: no pude ver qué trae`);
      }
    } else if (c === 'git cherry-pick' || c === 'git revert') {
      let lista = '';
      try { lista = fs.readFileSync((p => (path.isAbsolute(p) ? p : path.join(base, p)))((git(['rev-parse', '--git-path', 'sequencer/todo']) || '').trim()), 'utf8'); } catch (_) { return out; }
      for (const linea of lista.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))) {
        const m = /^(pick|revert|p)\s+(\S+)/.exec(linea);
        if (!m) { out.push(`la lista de tareas tiene «${linea.slice(0, 60)}»: no pude ver qué trae`); continue; }
        if (m[1] === 'revert') comparar(m[2], `${m[2]}^`, m[2]); else comparar(`${m[2]}^`, m[2], m[2]);
      }
    }
    return out;
  }
  // las opciones que llevan su valor en la palabra siguiente, para no tomarlo por una ref; una que no está acá y se lleva
  // el valor deja una palabra de más, que se mira como ref y, si no lo es, no pasa: frena de más, nunca de menos
  const conValor = {
    'git merge': /^(?:-m|-F|-s|-X|--message|--file|--strategy|--strategy-option|--into-name)$/,
    'git cherry-pick': /^(?:-X|--strategy|--strategy-option)$/,
    'git revert': /^(?:-X|--strategy|--strategy-option)$/,
    'git rebase': /^(?:-s|-X|--strategy|--strategy-option)$/,
    'git pull': /^(?:-s|-X|--strategy|--strategy-option|--depth|--deepen|--shallow-since|--shallow-exclude|-j|--jobs|-o|--server-option|--upload-pack|--negotiation-tip|--refmap|--recurse-submodules)$/,
    'git fetch': /^(?:--depth|--deepen|--shallow-since|--shallow-exclude|-j|--jobs|-o|--server-option|--upload-pack|--negotiation-tip|--refmap|--recurse-submodules)$/,
    'git push': /^(?:-o|--push-option|--receive-pack|--exec|--repo)$/,
    'git switch': /^(?:-c|-C|--create|--force-create|--orphan)$/,
    'git checkout': /^(?:-b|-B|--orphan)$/,
    'git branch': /^(?:-u|--set-upstream-to|--contains|--no-contains|--merged|--no-merged|--points-at|--sort|--format)$/,
    'git update-ref': /^-m$/,
    'git symbolic-ref': /^-m$/,
  }[c] || /^$/;
  const sueltas = [];
  const rutas = [];
  let onto = null;
  let padre = 1;
  const execs = [];
  const creada = [];
  for (let i = 0; i < args.length; i++) {
    const w = args[i];
    if (w === '--') {
      // en reset lo de después son rutas; en los otros, todavía refs
      if (c === 'git reset' || c === 'git checkout') { rutas.push(...args.slice(i + 1)); break; }
      sueltas.push(...args.slice(i + 1)); break;
    }
    if (c === 'git rebase' && w === '--onto') { onto = args[++i]; continue; }
    if (c === 'git rebase' && /^--onto=/.test(w)) { onto = w.slice(7); continue; }
    if (c === 'git rebase' && /^(?:-x|--exec)$/.test(w)) { execs.push(args[++i] || ''); continue; }
    if (c === 'git rebase' && /^(?:--exec=|-x.)/.test(w)) { execs.push(w.replace(/^(?:--exec=|-x)/, '')); continue; }
    if ((c === 'git cherry-pick' || c === 'git revert') && /^(?:-m|--mainline)$/.test(w)) { padre = Number(args[++i]) || 0; continue; }
    if ((c === 'git cherry-pick' || c === 'git revert') && /^(?:-m\d+|--mainline=\d+)$/.test(w)) { padre = Number(w.replace(/\D/g, '')); continue; }
    if ((c === 'git switch' && /^(?:-c|-C|--create|--force-create|--orphan)$/.test(w)) || (c === 'git checkout' && /^(?:-b|-B|--orphan)$/.test(w))) { creada.push(args[++i]); continue; }
    if (conValor.test(w)) { i++; continue; }
    // `-` es la rama de antes
    if (w === '-' && c !== 'git stash') { sueltas.push('@{-1}'); continue; }
    if (!w.startsWith('-')) sueltas.push(w);
  }
  // lo que no se ve en la línea: las refs por la entrada estándar, o rutas puestas bajo otro prefijo
  if ((c === 'git cherry-pick' || c === 'git revert' || c === 'git update-ref') && args.includes('--stdin')) { out.push('las refs vienen por la entrada estándar: no pude ver qué trae'); return out; }
  if (c === 'git read-tree' && args.some((w) => /^--prefix(?:=|$)/.test(w))) { out.push('con --prefix las rutas quedan en otra carpeta: no pude ver qué constancias trae'); return out; }
  for (const e of execs) out.push(...anidado(e));
  if (c === 'git merge') {
    for (const ref of sueltas.length ? sueltas : ['@{upstream}']) fusion(ref, 'HEAD', { avanceDelRemoto: true });
  } else if (c === 'git rebase') {
    // la rama queda encima de la de arriba y trae todo lo que esa tiene; con `<arriba> <rama>`, se rebasa esa rama
    if (args.some((w) => /^(?:-i|--interactive)$/.test(w) || /^-[A-Za-z]*i[A-Za-z]*$/.test(w))) {
      const editor = /(?:\bGIT_SEQUENCE_EDITOR=|\bsequence\.editor=)(['"]?)([^'"\s]*)\1/.exec(tramo);
      const configurado = (git(['config', '--get', 'sequence.editor']) || '').trim();
      const quieto = (v) => /^(?::|true|cat)$/.test(v);
      if ((editor && !quieto(editor[2])) || (!editor && configurado && !quieto(configurado))) out.push('el editor de la lista de tareas puede agregar cualquier commit: no pude ver qué trae');
    }
    fusion(onto || sueltas[0] || '@{upstream}', sueltas[1] || 'HEAD');
  } else if (c === 'git pull') {
    // `.` es este repo y se mira la rama tal cual; de un remoto, lo que trae se baja recién al correr: sólo pasa su rama
    // principal (entró por un pedido), mirada en la copia; cualquier otra, primero `git fetch` y después `git merge`
    const remotos = (git(['remote']) || '').split(/\r?\n/).filter(Boolean);
    const remoto = sueltas.length && (sueltas[0] === '.' || remotos.includes(sueltas[0])) ? sueltas[0] : sueltas.length ? '?' : null;
    const refs = (remoto ? sueltas.slice(1) : sueltas).map((r) => r.replace(/^\+/, '').replace(/:.*$/, '').replace(/^refs\/heads\//, ''));
    const arriba = refs.length ? null : (git(['rev-parse', '--symbolic-full-name', '@{upstream}']) || '').trim();
    const destino = remoto === '.' ? refs : refs.length ? refs.map((r) => `refs/remotes/${remoto}/${r}`) : remoto === '?' ? [`refs/remotes/?/${sueltas[0]}`] : [arriba || '@{upstream}'];
    for (const ref of destino) {
      const local = /^refs\/heads\//.test(ref) || remoto === '.';
      const esPrincipal = /^refs\/remotes\/origin\/(?:main|master)$/.test(ref) && remoto !== '?';
      // la de origin se trae con un fetch y el avance rápido hasta su copia, que el freno mira (y deja pasar si sus
      // constancias coinciden con su huella)
      const corto = ref.replace(/^refs\/remotes\//, '');
      if (!local && !esPrincipal) { out.push(/^refs\/remotes\/origin\//.test(ref) && remoto !== '?' ? `${corto} se baja recién al correr: traela con git fetch origin y después git merge --ff-only ${corto}, que el freno puede mirar` : `${corto} se baja recién al correr: traela con git fetch y git merge, que el freno puede mirar`); continue; }
      if (!commit(ref)) { out.push(`no pude ver qué constancias trae ${ref}: traela con git fetch y git merge, que el freno puede mirar`); continue; }
      fusion(ref);
    }
  } else if (c === 'git reset') {
    // cualquier forma mueve la rama, el índice o el árbol a lo de la ref; con rutas, sólo esas
    const ref = sueltas[0];
    if (ref && commit(ref)) comparar('HEAD', ref, ref, rutas);
    else if (ref && args.includes('--')) out.push(`no pude ver qué constancias trae ${ref}`);
  } else if (c === 'git cherry-pick' || c === 'git revert') {
    for (const s of sueltas) {
      const rango = /^(.+?)\.\.\.?(.+)$/.exec(s);
      // un rango: lo que agrega de A a B (cherry-pick), o lo que deshace, que vuelve (revert: de B a A)
      if (rango) { if (c === 'git cherry-pick') comparar(rango[1], rango[2], s); else comparar(rango[2], rango[1], s); continue; }
      // un commit contra el padre que se elige (`-m N`, el primero si no se dice)
      const p = `${s}^${padre || 1}`;
      if (c === 'git cherry-pick') comparar(p, s, s); else comparar(s, p, s);
    }
  } else if (c === 'git read-tree') {
    for (const s of sueltas) comparar('HEAD', s, s);
  } else if (c === 'git stash') {
    // lo guardado vuelve al árbol de la rama de ahora
    const sub = sueltas[0] || 'push';
    if (sub === 'apply' || sub === 'pop') comparar('HEAD', sueltas[1] || 'stash@{0}', sueltas[1] || 'stash@{0}');
    else if (sub === 'branch') comparar('HEAD', sueltas[2] || 'stash@{0}', sueltas[2] || 'stash@{0}');
  } else if (c === 'git switch' || c === 'git checkout') {
    // cambiar de rama lleva lo que no está commiteado: una constancia suelta pasaría a la otra rama. La que falta en el
    // disco (un clon sin archivos) no pasa a ningún lado: sigue en el último commit
    if (rutas.length || (c === 'git checkout' && args.includes('--'))) return out;
    const destino = creada.length ? (sueltas[0] || 'HEAD') : sueltas[0];
    const sha = destino ? commit(destino) : null;
    if (!sha || sha === commit('HEAD')) return out;
    const sueltasDelArbol = [...(git(['diff', '--name-only', '--no-renames', '--diff-filter=d', 'HEAD']) || '').split(/\r?\n/), ...(git(['ls-files', '--others', '--exclude-standard']) || '').split(/\r?\n/)]
      .filter(Boolean).filter((p) => isControlApproval(p));
    for (const p of [...new Set(sueltasDelArbol)]) {
      const ahora = (git(['hash-object', '--', p]) || '').trim() || null;
      if (ahora && (blob(sha, p) === ahora || (principal && blob(principal, p) === ahora))) continue;
      if (!ahora && !blob(sha, p)) continue;
      out.push(`${p} sin commitear pasa a ${destino}`);
    }
  } else if (c === 'git branch') {
    // `-f <rama> <ref>` la mueve; `-M|-C <vieja> <nueva>` pone la vieja en el lugar de la nueva
    if (args.some((w) => /^(?:-f|--force)$/.test(w) || /^-[A-Za-z]*f[A-Za-z]*$/.test(w)) && !args.some((w) => /^(?:-[dDmMcC]|--delete|--move|--copy)$/.test(w)) && sueltas.length >= 2) mover(sueltas[0], sueltas[1]);
    else if (args.some((w) => /^(?:-M|-C)$/.test(w) || (/^(?:-m|-c|--move|--copy)$/.test(w) && args.some((x) => /^(?:-f|--force)$/.test(x)))) && sueltas.length >= 2) mover(sueltas[1], sueltas[0]);
  } else if (c === 'git update-ref') {
    if (args.some((w) => /^(?:-d|--delete)$/.test(w))) return out;
    if (sueltas.length < 2) return out;
    // una ref con nombre propio fuera de `refs/heads/` (`refs/base/<sha>`, una etiqueta) no mueve ninguna rama: lo que
    // traiga lo mira después el merge, el reset o el avance que mueva una rama hasta ella (T-485). Salvo que sea una ref
    // simbólica, que `update-ref` sigue hasta la rama a la que apunta
    const nombre = sueltas[0];
    const simbolica = /^refs\//.test(nombre) ? (git(['symbolic-ref', '-q', '--end-of-options', nombre]) || '').trim() : '';
    if (/^refs\/(?!heads\/|remotes\/)[\w.-]+\//.test(nombre) && !simbolica) return out;
    mover(simbolica || nombre, sueltas[1]);
  } else if (c === 'git symbolic-ref') {
    if (args.some((w) => /^(?:-d|--delete)$/.test(w)) || sueltas.length < 2) return out;
    if (/^refs\/remotes\//.test(sueltas[0])) out.push(`${sueltas[0]}: la copia del remoto la escribe git fetch, no a mano`);
  } else if (c === 'git fetch' || c === 'git push') {
    // con un destino explícito (`a:b`): de este repo (`.`) se mira como mover b a a; a la copia del remoto sólo llega lo
    // que el mismo remoto tiene con ese nombre; a una rama local, desde un remoto, no se ve antes de bajar
    const remotos = (git(['remote']) || '').split(/\r?\n/).filter(Boolean);
    const remoto = sueltas[0] || null;
    for (const spec of sueltas.slice(1).filter((s) => s.includes(':')).map((s) => s.replace(/^\+/, ''))) {
      const [src, dst] = spec.split(':');
      if (!dst) continue;
      if (c === 'git push' && remoto !== '.') continue;
      const dstRef = /^refs\//.test(dst) ? dst : `refs/heads/${dst}`;
      if (remoto === '.') { mover(dstRef, src); continue; }
      const enCopia = /^refs\/remotes\/([^/]+)\/(.+)$/.exec(dstRef);
      if (enCopia) {
        const mismo = enCopia[1] === remoto && remotos.includes(remoto) && (src.replace(/^refs\/heads\//, '') === enCopia[2]);
        if (!mismo) out.push(`${dstRef}: la copia del remoto la escribe git fetch desde ese remoto y con ese nombre`);
        continue;
      }
      out.push(`${dstRef} se baja recién al correr: traela con git fetch y git merge, que el freno puede mirar`);
    }
  }
  return out;
}

module.exports = { constanciasDeOtraRama };
