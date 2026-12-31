#!/usr/bin/env node
'use strict';
// el piso de Node: con uno viejo, este guion se vuelve a lanzar con el Node del arnés o lo dice en una línea
if (require.main === module) { try { require('../lib/node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
/**
 * test-changed.js — «probá lo que toqué»: las pruebas de un cambio al arnés, como las va a correr la CI de su pedido.
 *
 * ── POR QUÉ EXISTE ───────────────────────────────────────────────────────────────────────────────────────────────
 * Sin esto nada corre las pruebas de lo tocado antes de la CI, y el primer aviso de un rojo llega entre 30 y 70 minutos
 * después de la edición. Hacerlo bien a mano pide acordarse de varias cosas: qué suites dependen del cambio, que van
 * con la casa vacía, que las del pipeline se corren por el corredor portable, que el TMPDIR no puede caer donde el
 * guardián de los laboratorios lo rechaza, el turno, el banco de los ganchos tocados y las reglas del repo. Este
 * comando hace todo eso.
 *
 * ── QUÉ HACE ─────────────────────────────────────────────────────────────────────────────────────────────────────
 *   1. Lo tocado: el rango `<base>...HEAD` más lo que el árbol tiene sin commitear (también lo nuevo sin seguimiento),
 *      con los dos nombres de un renombrado. La base es `origin/main` si no se pasa otra. Con un merge a medias (hay un
 *      MERGE_HEAD), el árbol contra la base común de la base y lo que quedará mezclado: lo que trae main no es del cambio.
 *   2. Las suites: el selector de la CI (scripts/ci/suites-for-change.js) con los mismos argumentos que un pedido de la
 *      CI pública (`pr_skips` de scripts/ci/public-ci.sh), y las mismas reglas para pasar de su plan a las portables. Si
 *      el cambio toca cómo se eligen o corren las pruebas, o el plan no deja ninguna portable, la CI corre todas: lo dice.
 *   3. El presupuesto (`--budget`, 120 s): ordena por lo que tardó cada suite en esta máquina (o lo que llevaba cuando un
 *      corte la agarró: `knownTimes`; y si nunca corrió, por el peso que usa la CI pública) y corre las que entran. Las demás quedan nombradas para la CI, nunca como verdes.
 *   4. El banco de controles de cada gancho tocado (`--only '<gancho>::'`), con una casa temporal. En el empuje, hasta un
 *      tercio del tope.
 *   5. Las suites, por el corredor portable (`TYCON_PORTABLE_ONLY`): casa vacía por suite, PATH sin herramientas de afuera.
 *   6. Las reglas del repo, con la lista del pre-push (no con una copia), y de una suite que no es entera una regla,
 *      sólo su caso (`ONLY_CASE`). Con `--pre-push`, no: ya las corrió él.
 *   7. Con coordinadora: menos de 100 suites no piden turno y se anotan como portón mientras corren; al lado de un pase
 *      corren sólo si `besidePass` lo deja. Con 100 o más, piden el turno. Si no se puede, «no medido»; desde el empuje,
 *      respetan la fila pero sin anotarse en ella: el empuje sale igual y esperar la CI no es pedir el turno.
 *   8. Una línea al registro de portones con el resultado (sin nombres de archivos), y la salida real.
 *
 * ── EL CAMINO CORTO (`--lane`) ───────────────────────────────────────────────────────────────────────────────────
 * Para guardar un camino corto (`marker.js adhoc test -- node scripts/tools/test-changed.js --lane`) alcanzan las pruebas
 * de lo tocado: de la lista del pedido, sólo las suites tocadas y las que nombran un archivo de código tocado (la regla
 * `names` del selector, o un renglón `lane-covers: <patrón>` de la suite, o `lane-covers-launches` si lo tocado lanza procesos),
 * las que leen la carpeta donde cae un .md tocado (`readsTouchedFolder` del selector) y las que usan lo tocado por un
 * comando de pipeline.js o marker.js, o por una copia del arnés (`reach`, en scripts/ci/suite-deps.js). Las que recorren el repo entero o se eligen porque el cambio toca cómo
 * corren las pruebas no van: las corre la CI de cada pedido, y la cola de merge corre todas antes de main. Avisa además,
 * sin cambiar el resultado, si a un freno que trae la rama le falta su caso de Windows en el banco (el paso
 * brake-windows-case de la parte `checks`, que en la CI es rojo). Sale 0 en
 * verde aunque la lista del pedido sea más larga: lo demás no queda pendiente acá, lo mide el pedido. Si ninguna suite
 * nombra lo tocado, no hay con qué guardar: «sin pruebas», no medido.
 *
 * Lo tocado, para guardar, es lo que cambió desde la última ejecución del camino corto en verde (T-1795), no la rama
 * entera contra main: su árbol queda anotado en la carpeta de estado, con la rama y la base contra la que se midió. Lo que
 * trajo main no cuenta. Empujar no es probar (T-2024): una rama sin una verde anotada de esta máquina, empujada o no, se
 * prueba entera contra la base. Nada cambió desde la verde, o lo que cambió no es código (guías, la lista de suites):
 * verde sin correr, porque eso ya se probó. Código que ninguna suite nombra: la rama entera. Sin una verde y sin ninguna
 * prueba que correr, «sin pruebas»: sale 77, nunca verde.
 * Un rojo deja lo tocado pendiente hasta la próxima verde, aunque se empuje; una verde con algo que esta máquina no midió
 * no se anota. El tope es de `LANE_MAX_SUITES`: las suites tocadas corren siempre; de las que nombran lo tocado, primero
 * las que llevan el nombre de un programa cambiado y después las más cortas por el peso de la CI; lo demás lo corre la CI
 * del pedido. La lista de suites y sus pesos (`LANE_NO_NAMES`) no
 * eligen suites por nombre. `--all` vuelve a la rama entera, sin tope y sin lo anotado.
 *
 * Una ejecución del camino corto que termina en rojo deja anotado qué suites dieron verde y cuáles no, con la huella de
 * lo tocado (la base común con la base, el contenido de cada archivo tocado y la lista de suites). La siguiente, con la
 * misma huella y antes de `LANE_RECORD_MAX_MS`, repite sólo las que no quedaron en verde: las verdes de antes valen,
 * porque se midieron con lo mismo. Un rojo de azar ya no obliga a repetir todas. Si algo de lo tocado cambió, o con
 * `--all`, corre todas. Verde se dice sólo cuando cada suite de lo tocado dio verde con esa huella, en una ejecución o
 * en la otra; lo anotado se borra al llegar al verde.
 *
 * ── EL NODE FIJO DEL ARNÉS ───────────────────────────────────────────────────────────────────────────────────────
 * Las pruebas corren con la versión de scripts/production/node-official.json, la lista de la que el instalador baja el
 * Node propio del arnés y con la que la CI instala el suyo (T-1886). Si este comando arranca con otra (el del PATH: en
 * una sesión de fondo de la Mac puede ser uno de Homebrew más nuevo), se vuelve a lanzar con el Node propio del arnés
 * que dice esa versión, y lo dice en una línea. Sus suites, el corredor portable y el banco corren con ese mismo Node: su
 * carpeta va primera en el PATH de cada hijo. Lo elige scripts/lib/pinned-node.js (cabecera): sin esa versión en la
 * máquina, el Node propio del arnés con otra (el de los ganchos) o, sin Node propio, el que arrancó, y lo dice.
 *
 * Lo que NO hace: no elige las suites con un criterio propio, no toca el corredor ni la CI, no frena nada.
 *
 * Uso:   node scripts/tools/test-changed.js [--base <ref>] [--budget <segundos> | --lane [--all]] [--repo <carpeta>] [--pre-push]
 * Salida: 0 todo lo elegido en verde · 1 algo en rojo · 3 verde en lo que corrió, con suites que quedan para la CI ·
 *         77 no medido (no se pudo elegir, no hubo lugar, el tope cortó antes de que terminara ninguna, o una regla del repo
 *         pasó su tope de 5 min, `test_changed.repo_rule_cap_ms` del lector de los tiempos de espera) · 2 mal llamado, o la carpeta no es el arnés.
 * Casos: scripts/tests/test-changed.test.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const LAB = require('../lib/lab-home.js');
const { SUITES: REPO_RULES, ARGS: REPO_RULES_ARGS, ONLY_CASE: REPO_RULES_ONLY_CASE, casesNotRun: repoRuleCasesNotRun } = require('../hooks/pre-push-repo-rules.js');

// el tope del camino corto en local: las suites tocadas corren siempre; de las que nombran lo tocado, las que llevan el
// nombre de un programa cambiado y las más cortas hasta completarlo. Lo demás lo corre la CI del pedido (T-1795: una biblioteca compartida elegía 74 suites)
const LANE_MAX_SUITES = 30;
// la lista de suites y sus pesos: sumarle un renglón no es tocar lo que leen las suites que la nombran (110 por suites.json)
const LANE_NO_NAMES = /^scripts\/(tests\/suites\.json|ci\/(suites-weights|heavy-suites)\.json)$/;
// un programa cambiado y el final del nombre de una prueba (con su parte, si está partida): `x.test.js`, `x.p2.test.sh`
const LANE_PROGRAM = /\.(c?js|mjs|sh|ps1)$/;
const LANE_TEST = /(\.p[1-9]\d*)?\.test\.(js|sh)$/;
const USO = `Uso: node scripts/tools/test-changed.js [--base <ref>] [--budget <segundos> | --lane [--all]] [--repo <carpeta>] [--pre-push]
  --base      contra qué se compara lo tocado (origin/main si no se dice)
  --budget    cuántos segundos de suites corre como mucho (120); las que no entran quedan para la CI
  --lane      el camino corto: las suites tocadas y las que nombran lo que cambió desde la última verde (sin una, la
              rama entera), hasta ${LANE_MAX_SUITES}; lo demás, la CI del pedido.
              Después de un rojo, con lo tocado igual, repite sólo las que no quedaron en verde
  --all       con --lane: la rama entera contra la base, sin tope y sin usar lo anotado
  --repo      el clon del arnés (la carpeta de git donde se lo llama, si no se dice)
  --pre-push  lo llama el empuje: sólo suites de menos de 15 s y sin las reglas del repo, que el empuje ya corrió
Sale 0 verde · 1 rojo · 3 verde con suites para la CI · 77 no medido · 2 mal llamado.`;

const TURN_FROM_SUITES = 100;           // la misma línea que los portones (run-suites-json.js)
const PRE_PUSH_MAX_EACH_MS = 15000;     // en el empuje, sólo las de menos de 15 s cada una
// el tope de cada regla del repo (T-1916): enteras tardan de 0 a 4 min y acá corren sólo sus casos de regla. Pasado, se
// corta la regla y lo que lanzó, y queda «no medida»: una colgada retenía el turno de la máquina (21 min el 21/12)
const REPO_RULE_CAP_MS = 5 * 60000;
// el caso de Windows de los frenos (el paso brake-windows-case de la parte `checks`): en el camino corto, un aviso antes de
// subir. Tarda menos de un segundo; pasado su tope queda «no medido» y lo mide la CI del pedido
const WINDOWS_CASE = 'scripts/ci/check-brake-windows-case.js';
const WINDOWS_CASE_CAP_MS = 20000;
// lo que corre las portables en la CI pública: tocarlo corre todas (la misma lista que `pr_skips`)
const RUNNER_FILES = /^(scripts\/tests\/portable-suites\.test\.sh|scripts\/ci\/(public-ci\.sh|suites-shard\.js|suites-weights\.json|v8-coverage\.js)|skills\/tycon-pipeline\/scripts\/lib\/suite-times\.js)$/;
// cuánto valen las verdes anotadas de una ejecución del camino corto que terminó en rojo: lo que dura un carril sin tocarse
const LANE_RECORD_MAX_MS = 6 * 3600000;
const TAIL = 8;
const LEFT_SHOWN = 8;                   // de las que quedan para la CI se nombran las más cortas; el resto, cuántas son

/** Los argumentos, con lectura estricta: una opción desconocida o sin valor es un error, no se adivina. */
function parseArgs(argv) {
  const opts = { base: 'origin/main', budget: 120, repo: null, prePush: false, lane: false, all: false };
  let conBudget = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') return { ok: true, help: true };
    if (a === '--pre-push') { opts.prePush = true; continue; }
    if (a === '--lane') { opts.lane = true; continue; }
    if (a === '--all') { opts.all = true; continue; }
    if (a === '--base' || a === '--budget' || a === '--repo') {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith('--')) return { ok: false, error: `${a} pide un valor` };
      i += 1;
      if (a === '--budget') {
        if (!/^[0-9]+$/.test(v) || Number(v) <= 0) return { ok: false, error: `--budget pide segundos (un número entero mayor que 0), no «${v}»` };
        opts.budget = Number(v);
        conBudget = true;
      } else if (a === '--base') opts.base = v;
      else opts.repo = v;
      continue;
    }
    return { ok: false, error: `no conozco «${a}»` };
  }
  // el camino corto corre todas las suites de lo tocado: un tope o el empuje lo contradicen
  if (opts.all && !opts.lane) return { ok: false, error: '--all va con --lane: corre las suites de la rama entera, sin tope y sin usar lo anotado' };
  if (opts.lane && (conBudget || opts.prePush)) return { ok: false, error: `--lane corre todas las suites de lo tocado, sin tope: no va con ${opts.prePush ? '--pre-push' : '--budget'}` };
  return { ok: true, opts };
}

function git(repo, args, env) {
  return require('../lib/clean-git-env.js').spawnGit(repo, ['-c', 'core.quotePath=false'].concat(args), { timeout: 'none', env: env || process.env, maxBuffer: 64 * 1024 * 1024 });
}
const lineas = (s) => String(s || '').split('\n').map((l) => l.trim()).filter(Boolean);

/**
 * Los commits que mezcla un merge a medias (`git merge --no-commit`, o uno parado por un choque), de su MERGE_HEAD: `[]`
 * sin merge, o `{ error }` si git no dice dónde está ese archivo o no se puede leer.
 */
function mergeHeads(repo, env) {
  const r = git(repo, ['rev-parse', '--git-path', 'MERGE_HEAD'], env);
  if (r.status !== 0) return { error: `git no dice si hay un merge a medias: ${lineas(r.stderr).pop() || `salió ${r.status}`}` };
  const file = path.resolve(repo, lineas(r.stdout)[0] || 'MERGE_HEAD');
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return [];
    return { error: `no pude leer el merge a medias (${e.code || e.message})` };
  }
  return lineas(text).filter((l) => /^[0-9a-f]{40,64}$/.test(l));
}

/**
 * Lo tocado: el rango contra la base más lo que el árbol tiene sin commitear. `{ files }` o `{ error }`. Con un merge a
 * medias, lo que trae la otra rama ya está en el índice y no es del cambio: se compara el árbol contra la base de merge
 * entre la base y lo que quedará mezclado (HEAD más lo que se mezcla), lo que va a cambiar el pedido contra main.
 */
function changedFiles({ repo, base, env }) {
  const v = git(repo, ['rev-parse', '--verify', '--quiet', `${base}^{commit}`], env);
  if (v.status !== 0) return { error: `la base ${base} no resuelve a un commit (¿falta un git fetch?)` };
  const heads = mergeHeads(repo, env);
  if (heads.error) return { error: heads.error };
  let pedidos;
  if (heads.length) {
    // `merge-base A B C`: la base común de A con un merge de B y C, el que va a quedar al commitear
    const mb = git(repo, ['merge-base', base, 'HEAD', ...heads], env);
    const desde = mb.status === 0 ? lineas(mb.stdout)[0] : null;
    if (!desde) return { error: `hay un merge a medias y no encontré la base común con ${base}: ${lineas(mb.stderr).pop() || `salió ${mb.status}`}` };
    pedidos = [
      ['diff', '--name-only', '--no-renames', desde],
      ['ls-files', '--others', '--exclude-standard'],
    ];
  } else {
    pedidos = [
      ['diff', '--name-only', '--no-renames', `${base}...HEAD`],
      ['diff', '--name-only', '--no-renames', 'HEAD'],
      ['ls-files', '--others', '--exclude-standard'],
    ];
  }
  const files = new Set();
  for (const args of pedidos) {
    const r = git(repo, args, env);
    if (r.status !== 0) return { error: `git ${args[0]} no pudo listar el cambio: ${lineas(r.stderr).pop() || `salió ${r.status}`}` };
    for (const f of lineas(r.stdout)) files.add(f);
  }
  return { files: [...files] };
}

/**
 * El árbol de git de lo que hay en el disco ahora, con lo sin commitear y lo nuevo sin seguimiento (respetando lo que git
 * ignora), sin tocar el índice de verdad: una copia del índice en `tmpDir`. `{ tree }` o `{ error }`. Escribe los objetos
 * del contenido en el repo, como un `git add`; no cambia ninguna rama ni el índice.
 */
function worktreeTree({ repo, env, tmpDir }) {
  const r = git(repo, ['rev-parse', '--git-path', 'index'], env);
  if (r.status !== 0) return { error: `git no dice dónde está el índice: ${lineas(r.stderr).pop() || `salió ${r.status}`}` };
  const real = path.resolve(repo, lineas(r.stdout)[0] || '.git/index');
  let carpeta;
  try { carpeta = fs.mkdtempSync(path.join(tmpDir, 'indice-')); } catch (e) { return { error: `no pude crear la carpeta del índice (${(e && e.code) || e})` }; }
  const copia = path.join(carpeta, 'index');
  try {
    try { fs.copyFileSync(real, copia); } catch (e) { if (!e || e.code !== 'ENOENT') return { error: `no pude copiar el índice (${(e && e.code) || e})` }; }
    const conCopia = Object.assign({}, env, { GIT_INDEX_FILE: copia });
    const add = git(repo, ['add', '-A', '--', '.'], conCopia);
    if (add.status !== 0) return { error: `git add no pudo leer el disco: ${lineas(add.stderr).pop() || `salió ${add.status}`}` };
    const w = git(repo, ['write-tree'], conCopia);
    const tree = lineas(w.stdout)[0];
    if (w.status !== 0 || !/^[0-9a-f]{40,64}$/.test(tree || '')) return { error: `git write-tree no dio un árbol: ${lineas(w.stderr).pop() || `salió ${w.status}`}` };
    return { tree };
  } finally {
    try { fs.rmSync(carpeta, { recursive: true, force: true }); } catch (_) { /* una copia temporal: la limpia la máquina */ }
  }
}

/**
 * Lo que cambió desde la última ejecución del camino corto en verde (`green`: `{ tree, branch, base, at }`), contra el
 * árbol del disco `tree`. Lo empujado no cuenta: empujar no es probar (T-2024). La verde sirve si es de esta rama, si se
 * midió contra la misma `base` (con otra, probó otra cosa) y si git tiene su árbol. Lo que dio rojo después de esa verde
 * (`green.pendientes`) se suma. `{ files, desde }`; null si no hay una verde que sirva: se prueba la rama entera;
 * `{ error }` si git no contestó. Un renombrado da sus dos nombres.
 */
function sinceSaved({ repo, env, tree, green, base }) {
  const s = git(repo, ['symbolic-ref', '--short', '-q', 'HEAD'], env);
  const rama = s.status === 0 ? lineas(s.stdout)[0] : null;
  if (!rama || !green || green.branch !== rama || green.base !== base || !/^[0-9a-f]{40,64}$/.test(String(green.tree))
    || git(repo, ['cat-file', '-e', `${green.tree}^{tree}`], env).status !== 0) return null;
  const at = new Date(Number(green.at));
  const hora = Number.isFinite(at.getTime()) ? ` de las ${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}` : '';
  const desde = `la ejecución en verde${hora}`;
  const d = git(repo, ['diff', '--name-only', '--no-renames', green.tree, tree], env);
  if (d.status !== 0) return { error: `git diff no pudo comparar con ${desde}: ${lineas(d.stderr).pop() || `salió ${d.status}`}` };
  const files = lineas(d.stdout);
  const pendientes = Array.isArray(green.pendientes) ? green.pendientes.filter((f) => typeof f === 'string' && !files.includes(f)) : [];
  return pendientes.length ? { files: files.concat(pendientes), desde: `${desde}, más lo que dio rojo después` } : { files, desde };
}

/**
 * El tope del camino corto: hasta `max` suites. Las tocadas (`propias`) corren siempre; después, las que llevan el
 * nombre de un programa cambiado de `files` (`x.js` → `x.test.js`, `x.p2.test.sh`), que son las que lo prueban (la de
 * una biblioteca cambiada quedaba afuera por larga y daba rojo recién en la CI); después, las que nombran lo tocado; y al
 * final las que lo usan sin nombrarlo (`alcanzadas`), que pueden ser cien y no le sacan el lugar a ninguna. Dentro de
 * cada grupo, de la más corta a la más larga por el peso de la CI pública (no por los tiempos de esta máquina, que cambian con cada
 * ejecución y harían otra lista en la siguiente). `{ run, left }`, cada una en el orden de `run`.
 */
function laneCap({ run, propias = [], alcanzadas = [], weights, max, files = [] }) {
  if (run.length <= max) return { run: run.slice(), left: [] };
  const programas = new Set(files.filter((f) => LANE_PROGRAM.test(f) && !LANE_TEST.test(f))
    .map((f) => path.posix.basename(f).replace(/\.[^.]+$/, '')));
  const delNombre = (ruta) => programas.has(path.posix.basename(ruta).replace(LANE_TEST, ''));
  const fijas = run.filter((s) => propias.includes(s));
  const resto = run.filter((s) => !propias.includes(s)).map((ruta, i) => ({ ruta, i, nombre: delNombre(ruta), lejos: alcanzadas.includes(ruta), ms: estimateMs(ruta, {}, weights || {}) }))
    .sort((a, b) => b.nombre - a.nombre || a.lejos - b.lejos || a.ms - b.ms || a.i - b.i);
  const entran = new Set(fijas.concat(resto.slice(0, Math.max(0, max - fijas.length)).map((x) => x.ruta)));
  return { run: run.filter((s) => entran.has(s)), left: run.filter((s) => !entran.has(s)) };
}

/** La lista de código (sin los .md) y la entera: el selector elige con la primera; las pesadas que leen prosa, con la segunda. */
function splitLists(files) {
  return { code: files.filter((f) => !/\.md$/.test(f)), all: files.slice() };
}
// los .md de lo tocado: eligen sólo la suite que lee su carpeta (T-1831)
const mdTocados = (files) => files.filter((f) => /\.md$/.test(f));

/** Los argumentos del selector, los de un pedido de la CI pública. */
function selectorArgs({ repo, skillsRepo, codeFile, docsFile }) {
  return [
    '--suites', path.join(repo, 'scripts', 'tests', 'suites.json'),
    '--scripts', path.join(repo, 'scripts'),
    '--skills', path.join(skillsRepo, 'skills'),
    '--heavy', path.join(repo, 'scripts', 'ci', 'heavy-suites.json'),
    '--changed', codeFile,
    '--changed-with-docs', docsFile,
    '--direct', '--net-queue',
  ];
}

/**
 * Del plan del selector a las portables que el pedido corre, con las reglas de `pr_skips`: lo que sale RUN nunca se
 * saltea; un nombre que es de más de una portable no se saltea (no se sabe de cuál habla).
 */
function portablesToRun({ planText, suites, scriptsDir, skillsDir }) {
  const portables = [].concat(suites.diarias || [], suites.semanales || [])
    .filter((e) => e && typeof e.ruta === 'string' && Array.isArray(e.requiere) && e.requiere.length === 0);
  const ls = String(planText || '').split('\n');
  const runs = new Set(ls.filter((l) => l.startsWith('RUN\t')).map((l) => path.resolve(l.slice(4))));
  const names = new Set(ls.filter((l) => l.startsWith('SKIP\t')).map((l) => l.split('\t')[1]));
  const abs = (e) => path.resolve(e.raiz === 'agent-skills' ? skillsDir : scriptsDir, e.ruta);
  const skip = new Set();
  for (const n of names) {
    const of = portables.filter((e) => path.posix.basename(e.ruta) === n);
    if (of.length === 1 && !runs.has(abs(of[0]))) skip.add(of[0].ruta);
  }
  return {
    all: portables.map((e) => e.ruta),
    run: portables.filter((e) => !skip.has(e.ruta)).map((e) => e.ruta),
    noRun: runs.size === 0,
    allSkipped: skip.size > 0 && skip.size >= portables.length,
  };
}

/**
 * El camino corto (`--lane`): de las suites del pedido, las tocadas y las que nombran un archivo de código tocado, con
 * la regla del selector (`names`). Una suite partida (`x.p1.test.js`) se lee también por su entero (`x.test.js`), donde
 * viven sus casos, y tocar el entero la elige. Una suite que no se deja leer corre: ante la duda, corre. `read(abs)`
 * devuelve el texto o tira; `exists(abs)` dice si el entero está. Con `readsFolder` (la regla de las carpetas del
 * selector), también la que lee la carpeta donde cae un .md tocado (`docs`); `isDir(abs)` dice si la carpeta está
 * (T-1831). Con `reach` (la del selector), también la que usa lo tocado por un comando o una copia. Los archivos de código no entran en esa regla acá: la que lee una carpeta de código la elige la CI del
 * pedido, y sumarla multiplicaba por cinco las suites del camino corto (de 27 a 154 al tocar una parte de marker.js).
 * Devuelve las rutas elegidas, en el orden de `rutas`; con `tocadas` (una lista), suma ahí las que fueron tocadas, que
 * el tope no deja afuera; con `alcanzadas`, las que sólo eligió `reach`, que el tope deja para el final. La lista de suites y sus pesos (`LANE_NO_NAMES`) no eligen por nombre: sumarles un renglón no
 * cambia lo que leen las suites que los nombran.
 */
function laneSuites({ rutas, files, docs = [], suites, dirs, repo, read, exists, names, ambiguous, readsFolder = null, reach = null, isDir = exists, tocadas = null, alcanzadas = null, coversLaunches = require('../ci/suites-for-change.js').coversTouchedLaunches }) {
  const porRuta = new Map([].concat(suites.diarias || [], suites.semanales || []).filter((e) => e && typeof e.ruta === 'string').map((e) => [e.ruta, e]));
  const tocados = new Set(files);
  const nombrables = files.filter((f) => !LANE_NO_NAMES.test(f));
  const rel = (abs) => path.relative(repo, abs).split(path.sep).join('/');
  const out = [];
  const carpetas = new Map();
  // lo tocado que lanza procesos (carga child_process): lo eligen las suites que revisan todos los lanzamientos (T-1293),
  // con la regla del selector de la CI (`coversTouchedLaunches`), la misma para los dos
  const lanzamientos = {};
  const cubreLanzamientos = (texto) => coversLaunches(texto, files, (f) => read(path.resolve(repo, f)), lanzamientos);
  // los ayudantes de las pruebas (tests/lib/): uno que lee una familia de archivos lo declara con `lane-covers:`, y la
  // suite que lo carga cubre lo mismo (marker-source.js lee todas las partes de marker.js, T-1436)
  const ayudantes = [path.join(dirs.skillsDir, 'tycon-pipeline', 'scripts', 'tests', 'lib'), path.join(dirs.scriptsDir, 'tests', 'lib')];
  const cubreDe = new Map();
  const deAyudantes = (texto) => {
    const out = [];
    for (const m of String(texto).matchAll(/([\w.-]+\.c?js)\b/g)) {
      for (const dir of ayudantes) {
        const abs = path.join(dir, m[1]);
        if (!cubreDe.has(abs)) {
          let re = [];
          // un ayudante que está pero no se deja leer cubre todo: ante la duda, la suite corre
          if (exists(abs)) { try { re = laneCovers(read(abs)); } catch (_) { re = [/(?:)/]; } }
          cubreDe.set(abs, re);
        }
        out.push(...cubreDe.get(abs));
      }
    }
    return out;
  };
  for (const ruta of rutas) {
    const e = porRuta.get(ruta);
    const abs = path.resolve(e && e.raiz === 'agent-skills' ? dirs.skillsDir : dirs.scriptsDir, ruta);
    const propias = [abs];
    const parte = /^(.*)\.p[1-9]\d*\.test\.(js|sh)$/.exec(abs);
    if (parte && exists(`${parte[1]}.test.${parte[2]}`)) propias.push(`${parte[1]}.test.${parte[2]}`);
    if (propias.some((a) => tocados.has(rel(a)))) { out.push(ruta); if (tocadas) tocadas.push(ruta); continue; }
    let nombra = false;
    for (const a of propias) {
      let texto = null;
      try { texto = read(a); } catch (_) { texto = null; }
      const cubre = texto === null ? [] : [...laneCovers(texto), ...deAyudantes(texto)];
      if (texto === null || files.some((f) => (nombrables.includes(f) && names(texto, f, { rel: rel(a), ambiguous })) || cubre.some((re) => re.test(f)))) { nombra = true; break; }
      if (cubreLanzamientos(texto)) { nombra = true; break; }
      // la que lee una carpeta entera sin nombrar cada archivo (pieces-cards con guides/pieces/, T-1831)
      if (readsFolder && readsFolder({ text: texto, rel: rel(a), code: [], docs, cache: carpetas, isDir: (d) => isDir(path.resolve(repo, d)) })) { nombra = true; break; }
    }
    // la que lo usa sin nombrarlo: por un comando de una parte tocada, o porque copia su carpeta (T-2661)
    if (!nombra && reach && propias.some((a) => reach.elects(read(a), rel(a)))) { nombra = true; if (alcanzadas) alcanzadas.push(ruta); }
    if (nombra) out.push(ruta);
  }
  return out;
}

/**
 * Lo que una suite declara cubrir sin nombrarlo: un renglón `lane-covers: <patrón>` (en un comentario), con la ruta
 * desde la raíz del repo y `*` como un tramo sin barras. Es para la suite que lee una familia de archivos por su forma
 * (el tope de letras de los módulos del freno los lista con readdir): sin esto, tocar uno no la elige y su rojo sale
 * recién en la CI (T-1252). Devuelve una expresión por patrón.
 */
function laneCovers(texto) {
  const out = [];
  for (const m of String(texto).matchAll(/lane-covers:[ \t]*([\w./*-]+)/g)) {
    const esc = m[1].split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*');
    out.push(new RegExp(`^${esc}$`));
  }
  return out;
}

/** Lo tocado que cambia cómo corren las portables en la CI: con eso, la CI corre todas. */
function touchesRunner(files) {
  return files.filter((f) => RUNNER_FILES.test(f));
}

/**
 * Los ms de cada suite en el registro de tiempos, en orden. Una que se cortó en curso no tiene medida, pero se sabe que
 * tarda al menos lo que llevaba: si es más que su mediana, vale eso hasta que una corrida la termine. Con la máquina
 * cargada (más carga que núcleos) ese mínimo sólo vale para la que no tiene ninguna medida: una suite corta que el corte
 * agarró en un mal momento no queda fuera del empuje, y nadie la volvería a medir.
 */
function knownTimes(raw) {
  const out = {};
  const atLeast = {};
  const valid = (x) => x && typeof x.s === 'string' && typeof x.ms === 'number';
  for (const l of String(raw).split('\n')) {
    let j;
    try { j = JSON.parse(l); } catch (_) { continue; }
    for (const x of ((j && j.suites) || []).filter(valid)) { (out[x.s] = out[x.s] || []).push(x.ms); delete atLeast[x.s]; }
    const cargada = typeof j.carga === 'number' && typeof j.nucleos === 'number' && j.carga > j.nucleos;
    for (const x of ((j && j.unfinished) || []).filter(valid)) {
      const prev = atLeast[x.s] || { ms: 0, cargada: true };
      atLeast[x.s] = { ms: Math.max(prev.ms, x.ms), cargada: prev.cargada && cargada };
    }
  }
  for (const [s, a] of Object.entries(atLeast)) {
    if (!out[s]) out[s] = [a.ms];
    else if (!a.cargada && estimateMs(s, out, {}) < a.ms) out[s] = [a.ms];
  }
  return out;
}

/** Lo que tarda una suite: la mediana de sus últimas 5 corridas en esta máquina; si no, el peso de la CI pública. */
function estimateMs(ruta, times, weights) {
  const ms = times[ruta];
  if (ms && ms.length) {
    const a = ms.slice(-5).sort((x, y) => x - y);
    const m = Math.floor(a.length / 2);
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }
  const w = (weights.weights || {})[path.posix.basename(ruta)];
  return 1000 * (typeof w === 'number' ? w : (typeof weights.default === 'number' ? weights.default : 3));
}

/** Las que entran en el presupuesto, de la más corta a la más larga; con `maxEachMs`, ninguna más larga que eso. */
function pickByBudget({ items, budgetMs, maxEachMs }) {
  const run = [];
  const left = [];
  let used = 0;
  for (const it of items.slice().sort((a, b) => a.ms - b.ms)) {
    if ((maxEachMs && it.ms >= maxEachMs) || used + it.ms > budgetMs) { left.push(it.ruta); continue; }
    used += it.ms;
    run.push(it.ruta);
  }
  return { run, left };
}

/**
 * Una carpeta temporal donde los laboratorios de las suites aceptan trabajar: la regla es la del guardián de los
 * laboratorios (scripts/tests/lib/lab-guard.js, `fallsIn`), no una copia.
 */
function safeTmp(env) {
  let fallsIn = null;
  try { fallsIn = require('../tests/lib/lab-guard.js').fallsIn; } catch (_) { fallsIn = null; }
  const malo = (p) => !p || (fallsIn ? Boolean(fallsIn(p)) : /agent-skills/.test(p));
  let t = env.TMPDIR || os.tmpdir();
  if (malo(t)) t = process.platform === 'win32' ? (env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'Temp') : os.tmpdir()) : '/tmp';
  t = path.normalize(t);
  while (t.length > 1 && /[\\/]$/.test(t)) t = t.slice(0, -1);
  return t;
}

/**
 * El entorno del corredor: sin las variables de git ni del arnés de quien llama, con las suites elegidas y, en `redsFile`,
 * el archivo donde deja la salida entera de cada suite roja.
 */
function runnerEnv(env, { only, redsFile = null }) {
  const out = {};
  // la carpeta interna de git al final del PATH: el corredor enlaza el primer git, y el de ahí no encuentra sus plantillas
  const base = require('../lib/clean-git-env.js').gitCoreLast(env);
  for (const k of Object.keys(base)) if (!/^(GIT_|TYCON_)/.test(k)) out[k] = base[k];
  out.TYCON_PORTABLE_ONLY = only.join(',');
  if (redsFile) out.TYCON_PORTABLE_REDS_FILE = redsFile;
  out.TMPDIR = safeTmp(env);
  // el corredor enlaza el primer `node` del PATH: el de este proceso, no otro
  return sameNodeFirst(out);
}

/** Las suites que miran el diff toman su base de la rama que sigue la actual: si no es origin/main, se dice. */
function upstreamWarning(upstream) {
  if (!upstream || upstream === 'origin/main') return null;
  return `⚠️  test-changed: esta rama sigue a ${upstream}, no a origin/main; las suites que miran el diff comparan contra esa (la CI compara contra main). Para alinearlas: git branch --set-upstream-to=origin/main`;
}

/**
 * Los guiones del banco que son un archivo tocado, por el nombre de su archivo y sin repetir: la clave de un caso del
 * banco es `<archivo del guion>::<id>` (runner.js, `claveDeCaso`), no la descripción del gancho, que se repite y cambia.
 */
function touchedHooks({ hooks, files }) {
  const tocados = new Set(files);
  const out = [];
  for (const h of hooks) {
    if (!h || typeof h.script !== 'string') continue;
    const rel = h.script.replace(/^\$\{TCG\}\//, '').replace(/^\$\{SKILLS\}\//, '').replace(/^\$\{FIXTURE\}\/tcg\//, '');
    const nombre = path.posix.basename(rel);
    if (rel.startsWith('$') || !tocados.has(rel) || out.includes(nombre)) continue;
    out.push(nombre);
  }
  return out;
}

/** Los argumentos del banco para un guion: con el separador, para no arrastrar a otro cuyo nombre termine igual. */
function benchArgs(script, jsonFile) {
  return ['--tool', 'claude', '--only', `${script}::`, '--baseline', 'check', '--json', jsonFile];
}

function exitCode({ red, left, notMeasured }) {
  if (red > 0) return 1;
  if (notMeasured) return 77;
  if (left > 0) return 3;
  return 0;
}

/**
 * Lo que dice la salida del corredor portable: las rojas con el final de su salida, las que no pudo medir y las que no
 * llegaron a terminar (las que nadie nombró; sólo importan si lo cortaron).
 */
function readRunner(stdout, only) {
  const out = String(stdout || '').split('\n');
  const red = [];
  const green = [];
  const notMeasured = [];
  const unfinished = only.slice();
  for (let i = 0; i < out.length; i++) {
    const m = /^(✅|❌|⏭) (\S+) (?:— |\()/.exec(out[i]);
    if (!m) continue;
    const at = unfinished.findIndex((o) => path.posix.basename(o) === m[2]);
    const ruta = at >= 0 ? unfinished.splice(at, 1)[0] : (only.find((o) => path.posix.basename(o) === m[2]) || m[2]);
    if (m[1] === '⏭') notMeasured.push(m[2]);
    if (m[1] === '✅') green.push(ruta);
    if (m[1] !== '❌') continue;
    const tail = [];
    for (let j = i + 1; j < out.length && /^ {5}/.test(out[j]); j++) tail.push(out[j]);
    red.push({ ruta, tail: [out[i].replace(/^❌ \S+ — /, '')].concat(tail).join('\n') });
  }
  return { red, green, notMeasured, unfinished };
}

/**
 * Lo que una ejecución del camino corto deja anotado para la siguiente (T-1446): `{ fingerprint, at, green, again, skipped }`, o null
 * si no hay con qué. `green`: las que dieron verde, en ésta o en la anterior con la misma huella; `again`: las demás de
 * lo tocado. Verde es sólo la que el corredor nombró con su ✅: la que no nombró no se da por medida.
 */
function laneRecord({ fingerprint, suites, greens, skipped = [], earlier, now }) {
  if (!fingerprint) return null;
  const green = suites.filter((s) => greens.includes(s) || (earlier && earlier.green.includes(s)));
  // la que esta máquina no pudo medir en una ejecución entera queda para la CI del pedido, como siempre; en una
  // repetición no se suma ninguna: la que antes no dio verde y ahora no se mide, no está medida
  const left = suites.filter((s) => !green.includes(s) && (earlier ? earlier.skipped.includes(s) : skipped.includes(path.posix.basename(s))));
  const again = suites.filter((s) => !green.includes(s) && !left.includes(s));
  return green.length && again.length ? { fingerprint, at: now, green, again, skipped: left } : null;
}

/**
 * ¿Sirve lo anotado para repetir sólo las que faltan? `{ green, again }` o null. Con la misma huella, anotado hace menos
 * de `LANE_RECORD_MAX_MS`, y con las suites de hoy repartidas enteras entre sus dos listas: una suite que lo anotado no
 * conoce, o una lista que no cuadra, y se corren todas.
 */
function laneRetry({ record, fingerprint, suites, now }) {
  if (!record || !fingerprint || record.fingerprint !== fingerprint) return null;
  if (!Number.isFinite(record.at) || now - record.at < 0 || now - record.at >= LANE_RECORD_MAX_MS) return null;
  const skipped = record.skipped === undefined ? [] : record.skipped;
  const lists = [record.green, record.again, skipped];
  if (!lists.every((l) => Array.isArray(l) && l.every((x) => typeof x === 'string')) || !record.green.length || !record.again.length) return null;
  const known = new Set(lists.flat());
  if (known.size !== suites.length || lists.flat().length !== known.size || !suites.every((s) => known.has(s))) return null;
  return { green: suites.filter((s) => record.green.includes(s)), again: suites.filter((s) => record.again.includes(s)), skipped: suites.filter((s) => skipped.includes(s)), at: record.at };
}

/** El aviso del caso de Windows de los frenos (scripts/ci/check-brake-windows-case.js), en el camino corto. */
function windowsCaseNotice(d, base, say) {
  let w;
  try { w = d.windowsCase({ base }); } catch (e) { w = { code: 2, tail: String((e && e.message) || e).split('\n')[0] }; }
  if (!w || w.absent || w.code === 0) return;
  const cmd = `node ${WINDOWS_CASE} --range ${base}...HEAD`;
  if (w.code === 1) {
    say('⚠️  caso de Windows del banco: falta en un freno que trae la rama; la CI del pedido lo da rojo (parte checks)');
    for (const l of String(w.tail || '').split('\n').slice(-TAIL)) if (l.trim()) say(`     ${l.trim()}`);
    say(`   Para correrlo solo: ${cmd}`);
    return;
  }
  say(`🟡 caso de Windows del banco: no medido (${String(w.tail || `salió ${w.code}`).split('\n').filter((l) => l.trim()).pop() || `salió ${w.code}`}); lo mide la CI del pedido. Para correrlo solo: ${cmd}`);
}

/**
 * La corrida entera. `d` trae cada cosa que toca afuera (git, el selector, el corredor, el banco, las reglas, el turno,
 * el registro), para poder probarla sin lanzar nada. Devuelve `{ code, lines }`.
 */
function runAll(opts, d) {
  const lines = [];
  const say = (l) => { lines.push(l); d.out(l); };
  const mode = opts.prePush ? 'pre-push' : opts.lane ? 'lane' : 'manual';
  const cuenta = { files: 0, ran: 0, red: 0, left: 0, bench: 0, cut: false, load: Math.round(os.loadavg()[0] * 100) / 100 };
  const terminar = (code, last) => {
    say(last);
    try { d.gates({ ts: new Date().toISOString(), name: 'test-changed', mode, code, files: cuenta.files, ran: cuenta.ran, red: cuenta.red, left: cuenta.left, bench: cuenta.bench, cut: cuenta.cut, load: cuenta.load, ...(cuenta.kept ? { kept: cuenta.kept } : {}), ...(cuenta.capped ? { capped: cuenta.capped } : {}) }); } catch (_) { /* anotar no cambia el resultado */ }
    return { code, lines };
  };
  const noMedido = (why) => terminar(77, `⏸ test-changed: no medido — ${why}. No cuenta como verde.`);
  // sin suites que correr desde lo guardado, las reglas del repo corren igual: miran la lista de suites y los contratos
  const conLasReglas = (verde) => {
    const r = d.runRules();
    if (r.code === 77) return noMedido(`la regla del repo ${r.failed} ${r.tail}`);
    if (r.code !== 0) {
      cuenta.red = 1;
      say(`❌ ${`regla del repo ${r.failed || ''}`.trim()}`);
      for (const l of String(r.tail || `salió ${r.code}`).split('\n').slice(-TAIL)) if (l.trim()) say(`     ${l.trim()}`);
      if (r.failed) say(`   Para correrla sola: node ${r.failed}`);
      return terminar(1, '❌ test-changed: rojo — una regla del repo');
    }
    if (!r.ran) return noMedido('no encontré ninguna de las reglas del repo en este árbol');
    say(`✅ reglas del repo: ${r.ran} en verde`);
    return terminar(0, verde);
  };

  const ch = d.changedFiles({ base: opts.base });
  if (ch.error) return noMedido(ch.error);
  const files = ch.files;
  // lo que se prueba en el camino corto: lo de la rama que cambió desde la última verde (sin una, la rama entera)
  let tocado = files;
  let guardado = null;
  cuenta.files = files.length;
  if (!files.length && opts.lane) return noMedido(`sin pruebas: nada tocado contra ${opts.base}, no hay con qué guardar`);
  if (!files.length) return terminar(0, `✅ test-changed: nada tocado contra ${opts.base}: no hay pruebas que correr`);
  const aviso = upstreamWarning(d.upstream());
  if (aviso) say(aviso);
  say(`test-changed: base ${opts.base} · ${files.length} archivo(s) tocado(s)${opts.prePush ? ' · desde el empuje' : ''}`);
  // el caso de Windows de los frenos que trae la rama: el mismo control que corre la parte `checks` de la CI, que tarda
  // menos de un segundo. Es un aviso antes de subir y no cambia el resultado: en la CI del pedido es rojo igual
  if (opts.lane && d.windowsCase) windowsCaseNotice(d, opts.base, say);
  // el camino corto guarda con lo que cambió desde su última ejecución en verde (T-1795). Lo que trajo main no es de la
  // rama; lo que ya dio verde lo repite la CI del pedido. Sin una verde (aunque la rama esté empujada, T-2024), con
  // `--all` o si git no contesta, la rama entera
  if (opts.lane && d.savedPoint) {
    let s;
    try { s = d.savedPoint.since({ base: opts.base }); } catch (e) { s = { error: String((e && e.message) || e).split('\n')[0] }; }
    if (!opts.all && s && s.error) say(`⚠️  test-changed --lane: no pude saber qué cambió desde la última verde (${s.error}): pruebo la rama entera`);
    else if (!opts.all && s && Array.isArray(s.files)) {
      const nuevos = new Set(s.files);
      tocado = files.filter((f) => nuevos.has(f));
      guardado = s;
      cuenta.files = tocado.length;
      say(`test-changed --lane: desde ${s.desde}: ${tocado.length} de los ${files.length} archivo(s) de la rama; lo demás ya dio verde (la rama entera: --lane --all)`);
      if (!tocado.length) return conLasReglas(`✅ test-changed: nada cambió desde ${s.desde}: no hay pruebas de lo tocado que correr; el resto de las pruebas lo corre la CI del pedido`);
    }
  }

  const plan = d.plan(files);
  if (plan.error) return noMedido(`el selector no pudo elegir: ${plan.error}`);
  if (!String(plan.planText || '').trim()) return noMedido('el selector no devolvió ninguna línea');
  const pick = portablesToRun(Object.assign({ planText: plan.planText, suites: d.suites() }, d.dirs()));
  const corredor = touchesRunner(files);
  const porQue = corredor.length ? `el cambio toca cómo corren: ${corredor.join(', ')}`
    : pick.noRun ? 'el selector no eligió ninguna' : pick.allSkipped ? 'el plan saltearía todas' : null;
  if (porQue) say(`test-changed: la CI va a correr todas las portables (${porQue}); ${opts.lane ? 'corro las de lo tocado' : `corro las que entran en ${opts.budget} s`}`);
  // lo que el selector no pudo saber: qué no leyó, y cuántas pueden usar lo tocado por un comando y tampoco corren en el
  // pedido: las mide recién la cola (T-2661)
  if (!porQue) for (const n of plan.notes || []) say(n);
  const candidatas = porQue ? pick.all : pick.run;
  let elegidas;
  // el camino corto con lo anotado de su ejecución anterior: las suites de lo tocado, la huella y lo que sirve de antes
  let laneRun = null;
  if (opts.lane) {
    // el camino corto: las de lo tocado, todas; el resto de las pruebas lo corre la CI del pedido, no queda pendiente acá
    let lane = d.laneSuites(candidatas, splitLists(tocado).code, mdTocados(tocado));
    if (lane.error) return noMedido(`no pude elegir las suites de lo tocado: ${lane.error}`);
    if (!lane.run.length && guardado) {
      // lo nuevo no elige ninguna suite: si no es código (guías, la lista de suites), no hay qué probar acá; si es código
      // que nadie nombra, la rama entera, como antes de T-1795 (no se pide más que antes)
      if (!splitLists(tocado).code.filter((f) => !LANE_NO_NAMES.test(f)).length) {
        return conLasReglas(`✅ test-changed: lo que cambió desde ${guardado.desde} no es código que elija pruebas (guías o la lista de suites): no hay pruebas de lo tocado que correr; el resto lo corre la CI del pedido`);
      }
      say(`test-changed --lane: ninguna suite nombra lo que cambió desde ${guardado.desde}: pruebo la rama entera`);
      tocado = files;
      guardado = null;
      cuenta.files = tocado.length;
      lane = d.laneSuites(candidatas, splitLists(tocado).code, mdTocados(tocado));
      if (lane.error) return noMedido(`no pude elegir las suites de lo tocado: ${lane.error}`);
    }
    if (!lane.run.length) return noMedido('sin pruebas: ninguna suite del pedido nombra lo tocado ni fue tocada: no hay con qué guardar (sumá la prueba de lo que cambiaste)');
    // el tope en local (T-1795): las tocadas siempre; de las demás, las más cortas. Con `--all`, sin tope
    let deLoTocado = lane.run;
    if (!opts.all && lane.run.length > LANE_MAX_SUITES) {
      const cap = laneCap({ run: lane.run, propias: lane.propias || [], alcanzadas: lane.alcanzadas || [], weights: d.weights(), max: LANE_MAX_SUITES, files: splitLists(tocado).code });
      deLoTocado = cap.run;
      cuenta.capped = cap.left.length;
      const muestra = cap.left.slice(0, LEFT_SHOWN).join(', ') + (cap.left.length > LEFT_SHOWN ? ` y ${cap.left.length - LEFT_SHOWN} más` : '');
      say(`test-changed --lane: tope de ${LANE_MAX_SUITES} en local: quedan ${cap.left.length} para la CI del pedido: ${muestra} (todas: --lane --all)`);
    }
    elegidas = { run: deLoTocado, left: [] };
    say(`test-changed --lane: ${candidatas.length} suite(s) del pedido · corro las ${deLoTocado.length} de lo tocado; las demás las corre la CI del pedido`);
    // después de un rojo, con lo tocado igual, sólo las que no quedaron en verde (T-1446); lo anotado no frena ni da verde solo
    if (d.laneRecord) {
      laneRun = { suites: deLoTocado.slice(), fingerprint: null, earlier: null };
      try {
        laneRun.fingerprint = d.laneRecord.fingerprint({ files: tocado, base: opts.base, suites: deLoTocado });
        laneRun.earlier = opts.all ? null : laneRetry({ record: d.laneRecord.read(), fingerprint: laneRun.fingerprint, suites: deLoTocado, now: d.now ? d.now() : Date.now() });
      } catch (_) { laneRun.fingerprint = null; laneRun.earlier = null; }
      if (laneRun.earlier) {
        elegidas = { run: laneRun.earlier.again, left: [] };
        const when = new Date(laneRun.earlier.at);
        say(`test-changed --lane: lo tocado no cambió desde la ejecución de las ${String(when.getHours()).padStart(2, '0')}:${String(when.getMinutes()).padStart(2, '0')}: repito sólo las ${laneRun.earlier.again.length} que no quedaron en verde; las ${laneRun.earlier.green.length} verdes de esa ejecución valen (todas de nuevo: --lane --all)`);
      }
    }
  } else {
    const times = d.times();
    const weights = d.weights();
    elegidas = pickByBudget({
      items: candidatas.map((r) => ({ ruta: r, ms: estimateMs(r, times, weights) })),
      budgetMs: opts.budget * 1000,
      maxEachMs: opts.prePush ? PRE_PUSH_MAX_EACH_MS : null,
    });
    cuenta.left = elegidas.left.length;
    const muestra = elegidas.left.slice(0, LEFT_SHOWN).join(', ') + (elegidas.left.length > LEFT_SHOWN ? ` y ${elegidas.left.length - LEFT_SHOWN} más` : '');
    say(`test-changed: ${candidatas.length} suite(s) del pedido · corro ${elegidas.run.length} · quedan ${elegidas.left.length} para la CI${elegidas.left.length ? `: ${muestra}` : ''}`);
  }

  // el turno: lo pesado va con turno; lo chico, anotado para la coordinadora
  const n = elegidas.run.length;
  const what = `test-changed: ${n} suite(s)`;
  let suelta = null;
  if (d.turn && n > 0) {
    if (n >= TURN_FROM_SUITES) {
      // desde el empuje respeta la fila sin anotarse: con 77 el empuje sale igual y nadie espera el «arrancá» (T-1044)
      const t = d.turn.take({ what, enqueue: !opts.prePush });
      if (!t || !t.ok) return noMedido((t && t.message) || 'no hubo turno');
      if (t.taken) suelta = () => d.turn.release({});
      // con el modo suspendido corre sin turno: se anota sólo para que se vea, no frena a nadie
      else if (t.suspended) {
        const l = d.turn.lightStarted({ what });
        if (l && l.error) say(`🟡 no pude anotar esta ejecución (${l.error}): sigue igual, y la coordinadora no la ve`);
        suelta = () => d.turn.lightEnded({});
      }
    } else {
      const b = d.turn.besidePass({ suites: n });
      if (b && !b.ok) return noMedido(b.message || 'hay un pase en vuelo');
      const g = d.turn.gateStarted({ what, suites: n });
      if (g && g.file) {
        suelta = () => d.turn.gateEnded({});
        if (b && (b.pass || b.reserve)) {
          const again = d.turn.besideRecheck({});
          if (!again.ok) { suelta(); return noMedido(again.message || 'otro portón tomó el lugar al lado del pase o de lo reservado'); }
        }
      }
    }
  }
  const rojas = [];
  let sinMedir = null;
  // las que el corredor nombró en verde, y si lo que dijo alcanza para anotarlas (cortado o sin poder correr, no)
  let greens = [];
  let notMeasuredNow = [];
  let runnerWhole = n === 0;
  // algo de lo tocado que esta máquina no midió (una suite, un banco): la verde no se anota, la próxima lo vuelve a probar
  let sinMedirEnLaMaquina = false;
  const queda = () => (opts.deadline ? opts.deadline - Date.now() : null);
  try {
    const hooks = touchedHooks({ hooks: d.benchHooks(), files: opts.lane ? tocado : files });
    cuenta.bench = hooks.length;
    if (!hooks.length) say('test-changed: banco: lo tocado no es el guion de ningún gancho del banco');
    // primero, y con un tercio del tope: es lo que mide el gancho tocado, y detrás de las suites se quedaba sin tiempo
    const topeBanco = opts.deadline ? Date.now() + Math.floor(queda() / 3) : null;
    for (const h of hooks) {
      const t = topeBanco === null ? null : topeBanco - Date.now();
      if (t !== null && t <= 0) { cuenta.left += 1; say(`🟡 banco · ${h}: no quedó tiempo de su parte del tope; lo corre la CI`); continue; }
      const b = d.runBench(h, t);
      if (b.code === 0) say(`✅ banco · ${h}: ${b.cases} caso(s)`);
      // en el camino corto, lo que esta máquina no puede medir lo mide la CI del pedido: no deja el carril sin guardar
      else if (b.code === 3 || b.code === 77) { if (!opts.lane) cuenta.left += 1; else sinMedirEnLaMaquina = true; say(`🟡 banco · ${h}: ${b.code === 77 ? (b.message || 'no medido') : 'el filtro no dejó ningún caso en esta máquina'}${opts.lane ? '; lo mide la CI del pedido' : ''}`); }
      else rojas.push({ ruta: `banco · ${h}`, tail: b.message || `salió ${b.code}`, sola: false, cmd: `node scripts/controls-bench/runner.js ${benchArgs(h, '<archivo>').join(' ')}` });
    }
    if (n > 0) {
      const res = d.runPortables(elegidas.run, queda());
      for (const r of res.red || []) rojas.push(r);
      greens = Array.isArray(res.green) ? res.green : [];
      notMeasuredNow = Array.isArray(res.notMeasured) ? res.notMeasured : [];
      runnerWhole = !(res.unfinished || []).length && (res.code === 0 || (res.red || []).length > 0);
      // cortado por el tope: lo que terminó vale (un rojo es rojo) y lo demás queda para la CI. Si no terminó ninguna, no
      // hay nada medido
      const cortadas = res.unfinished || [];
      cuenta.ran = n - cortadas.length - (cortadas.length ? (res.notMeasured || []).length : 0);
      if (cortadas.length) {
        cuenta.cut = true;
        cuenta.left += cortadas.length;
        say(`🟡 test-changed: ${res.message}; sin terminar, para la CI: ${cortadas.slice(0, LEFT_SHOWN).join(', ')}${cortadas.length > LEFT_SHOWN ? ` y ${cortadas.length - LEFT_SHOWN} más` : ''}`);
      }
      // todas no medidas (p. ej. topes vencidos con la máquina saturada, T-1207): el «cero no es verde» del corredor no
      // es un rojo de lo tocado; lo cuentan las líneas de las no medidas, abajo
      const todasSinMedir = (res.notMeasured || []).length >= n && /no se corrió ninguna/.test(String(res.message || ''));
      if (res.code !== 0 && !(res.red || []).length && !(cortadas.length && cuenta.ran > 0) && !todasSinMedir) {
        if (res.code === 77) sinMedir = res.message || 'el corredor no pudo medir';
        else rojas.push({ ruta: 'el corredor portable', tail: res.message || `salió ${res.code}`, sola: false });
      }
      if (res.notMeasured && res.notMeasured.length) {
        // en el camino corto la mide la CI del pedido; si no se midió ninguna de lo tocado, no hay con qué guardar
        if (!opts.lane) cuenta.left += res.notMeasured.length;
        // en una repetición, la que antes no dio verde y ahora no se mide no cuenta como medida: no hay verde
        else if (laneRun && laneRun.earlier) sinMedir = sinMedir || `esta máquina no pudo medir ${res.notMeasured.length} de las que se repetían: sin medirlas no hay verde (todas de nuevo: --lane --all)`;
        else if (res.notMeasured.length >= n) sinMedir = sinMedir || 'esta máquina no pudo medir ninguna suite de lo tocado';
        say(`🟡 test-changed: ${res.notMeasured.length} no medida(s) por el corredor: ${res.notMeasured.join(', ')}${opts.lane ? '; las mide la CI del pedido' : ''}`);
      }
    }
    if (!opts.prePush) {
      const r = d.runRules();
      for (const nota of r.notes || []) say(`⚠️  ${nota}`);
      if (r.code === 77) sinMedir = sinMedir || `la regla del repo ${r.failed} ${r.tail}`;
      else if (r.code !== 0) rojas.push({ ruta: `regla del repo ${r.failed || ''}`.trim(), tail: r.tail || `salió ${r.code}`, sola: false, cmd: r.failed ? `node ${r.failed}` : null });
      else if (!r.ran) sinMedir = sinMedir || 'no encontré ninguna de las reglas del repo en este árbol';
      else say(`✅ reglas del repo: ${r.ran} en verde`);
    }
  } finally {
    if (suelta) { try { suelta(); } catch (_) { /* el registro se descarta con el proceso */ } }
  }
  // En el camino corto, una suite roja que ya estaba roja antes del cambio (en la foto nocturna o en la base) avisa y no
  // frena: el juez es el mismo de la puerta (inherited-reds.js). La que sólo falla en la rama, sigue frenando; si el juez
  // no decide, el rojo frena como siempre.
  const deSuite = rojas.filter((r) => r.sola !== false);
  if (opts.lane && deSuite.length && d.inheritedReds) {
    const j = d.inheritedReds(deSuite, { notMeasured: notMeasuredNow });
    if (j.code === 0 || j.code === 1) {
      const viejas = new Set((j.inherited || []).filter((s) => s.measured_on === 'snapshot' || s.measured_on === 'base').map((s) => s.ruta));
      for (const r of deSuite.filter((x) => viejas.has(x.ruta))) {
        rojas.splice(rojas.indexOf(r), 1);
        say(`🟡 ${r.ruta} ya estaba roja antes del cambio — avisa, no frena`);
      }
      for (const l of j.lines || []) say(`   ${l}`);
    } else say(`🟡 test-changed: el juez de los rojos heredados no decidió (salió ${j.code}): lo rojo frena como siempre${(j.lines || []).length ? ` — ${j.lines[j.lines.length - 1]}` : ''}`);
  }
  cuenta.red = rojas.length;
  for (const r of rojas) {
    say(`❌ ${r.ruta}`);
    // con el bloque de los casos rojos del corredor (T-954), desde ahí hasta el final; sin él, la cola de siempre
    const cola = String(r.tail || '').split('\n');
    const desde = cola.findIndex((l) => /^ {5}lo que falló \(/.test(l));
    for (const l of (desde >= 0 ? cola.slice(desde) : cola.slice(-TAIL))) if (l.trim()) say(`     ${l.trim()}`);
    if (r.sola !== false) say(`   Para correrla sola: cd scripts && TYCON_PORTABLE_ONLY=${r.ruta} bash tests/portable-suites.test.sh < /dev/null`);
    else if (r.cmd) say(`   Para correrla sola: ${r.cmd}`);
  }
  const code = exitCode({ red: rojas.length, left: cuenta.left, notMeasured: sinMedir });
  // lo que queda anotado para la próxima: sólo de un rojo con el corredor entero; en verde, o sin poder fiarse, se borra
  if (laneRun && d.laneRecord) {
    try {
      const rec = code === 1 && runnerWhole ? laneRecord({ fingerprint: laneRun.fingerprint, suites: laneRun.suites, greens, skipped: notMeasuredNow, earlier: laneRun.earlier, now: d.now ? d.now() : Date.now() }) : null;
      if (rec) {
        d.laneRecord.write(rec);
        say(`test-changed --lane: anotadas ${rec.green.length} en verde con lo tocado de ahora; si no cambiás nada, la próxima ejecución repite sólo las ${rec.again.length} que faltan`);
      } else d.laneRecord.clear();
    } catch (e) {
      // lo anotado de antes no puede quedar valiendo: una verde vieja que ahora dio rojo se daría por medida. Se pisa
      // con uno vacío, que no sirve para repetir; si tampoco se puede, se dice
      let voided = false;
      try { d.laneRecord.write({}); voided = true; } catch (_) { voided = false; }
      say(`⚠️  test-changed --lane: no pude ${voided ? 'anotar' : 'anotar ni anular'} lo de esta ejecución (${String((e && (e.code || e.message)) || e).split('\n')[0]})${voided ? ': la próxima corre todas' : ': corré la próxima con --lane --all, que no usa lo anotado'}`);
    }
  }
  // la verde del camino corto queda anotada con el árbol que se probó: la próxima prueba sólo lo que cambie desde acá (T-1795)
  // un rojo deja lo tocado pendiente: la próxima lo vuelve a probar aunque se empuje en el medio
  if (opts.lane && d.savedPoint && (code === 0 || code === 1)) {
    try {
      if (code === 1 && typeof d.savedPoint.markRed === 'function') d.savedPoint.markRed(tocado);
      else if (code === 0 && !sinMedirEnLaMaquina && notMeasuredNow.length === 0 && typeof d.savedPoint.markGreen === 'function') d.savedPoint.markGreen({ base: opts.base, conservarPendientes: Boolean(cuenta.capped) });
    } catch (e) { say(`⚠️  test-changed --lane: no pude anotar ${code === 0 ? 'esta verde' : 'este rojo'} (${String((e && (e.code || e.message)) || e).split('\n')[0]})${code === 0 ? ': la próxima no la cuenta' : ': la próxima, con --lane --all'}`); }
  }
  const keptBefore = laneRun && laneRun.earlier ? laneRun.earlier.green.length : 0;
  if (keptBefore) cuenta.kept = keptBefore;
  if (code === 1) return terminar(1, `❌ test-changed: rojo — ${rojas.length} con problemas de ${cuenta.ran} suite(s), banco y reglas`);
  if (code === 77) return noMedido(sinMedir);
  if (code === 3) return terminar(3, `🟡 test-changed: verde en lo que corrió (${cuenta.ran} suite(s)); quedan ${cuenta.left} para la CI — no cuentan como verdes`);
  return terminar(0, `✅ test-changed: verde — ${cuenta.ran} suite(s)${opts.lane ? ' de lo tocado' : ''}${keptBefore ? ` repetida(s) y ${keptBefore} que ya estaban en verde con lo mismo tocado` : ''}, ${cuenta.bench} gancho(s) del banco${opts.prePush ? '' : ' y las reglas del repo'}${opts.lane ? '; el resto de las pruebas lo corre la CI del pedido' : ''}`);
}

// ── lo que toca afuera, para la corrida de verdad ─────────────────────────────────────────────────────────────────

function isHarness(repo) {
  return ['scripts/ci/suites-for-change.js', 'scripts/tests/suites.json', 'scripts/tests/portable-suites.test.sh']
    .every((f) => fs.existsSync(path.join(repo, f)));
}

function skillsRepoOf(repo) {
  if (fs.existsSync(path.join(repo, 'skills', 'tycon-pipeline'))) return repo;
  try { return require(path.join(repo, 'scripts', 'lib', 'skills-dir.js')).resolveSkillsDirs('').repo; } catch (_) { return repo; }
}

function stateDirOf() {
  return require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js')).stateDir();
}

/**
 * El entorno de un proceso hijo sin lo que git le pone a un gancho ni lo que apunta el arnés a otra carpeta, y con la
 * carpeta interna de git al final del PATH (clean-git-env.js `gitCoreLast`).
 */
function cleanEnv(env) {
  const out = {};
  const base = require('../lib/clean-git-env.js').gitCoreLast(env);
  for (const k of Object.keys(base)) if (!/^(GIT_|TYCON_)/.test(k) && k !== 'NODE_TEST_CONTEXT') out[k] = base[k];
  return sameNodeFirst(out);
}

/** El entorno con la carpeta de este Node primera en el PATH: un `node` a secas en un hijo es el mismo que corre esto. */
function sameNodeFirst(env, execPath) {
  const dir = path.dirname(execPath || process.execPath);
  const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
  const resto = String(env[key] || '').split(path.delimiter).filter((d) => d && path.resolve(d) !== path.resolve(dir));
  return { ...env, [key]: [dir].concat(resto).join(path.delimiter) };
}

/**
 * Con qué Node correr: `{ relaunch: <bin>, line }` si este proceso no corre con el que elige scripts/lib/pinned-node.js
 * (la versión fija del arnés), `{ relaunch: null, line }` si sigue acá con algo que decir, o null.
 * Compara las rutas reales, con la caja del disco (`realpathSync.native`): `current` es un enlace a la versión, y una
 * casa escrita con otras mayúsculas no puede hacer que el hijo vuelva a decidir relanzar sin fin.
 */
function harnessNodeChoice({ env, execPath, version, realpath, exists, probe, root }) {
  const c = require('../lib/pinned-node.js').choose({ env: env || process.env, execPath: execPath || process.execPath, version: version || process.version, exists, probe, root });
  const real = realpath || ((p) => fs.realpathSync.native(p));
  let same;
  try { same = real(c.bin) === real(execPath || process.execPath); } catch (_) { same = true; }
  if (!same) return { relaunch: c.bin, line: c.line };
  return c.line ? { relaunch: null, line: c.line } : null;
}

/** Vuelve a lanzar este comando con el Node fijo del arnés, si corresponde. Devuelve el código de salida, o null si sigue acá. */
function relaunchWithHarnessNode(argv, env) {
  const c = harnessNodeChoice({ env });
  if (!c) return null;
  if (c.line) console.error(`test-changed: ${c.line.replace(/^pinned-node: /, '')}`);
  if (!c.relaunch) return null;
  const r = spawnSync(c.relaunch, [__filename].concat(argv), { stdio: 'inherit', env, windowsHide: true });
  if (r.error) { console.error(`⏸ test-changed: no medido — no pude lanzar el Node del arnés (${r.error.code || r.error.message})`); return 77; }
  return r.status === null ? 77 : r.status;
}

/** Las opciones del tope de un proceso hijo: con un tope (el empuje), SIGKILL al vencer; sin tope, ninguna. */
function tope(ms) {
  return ms !== null && ms !== undefined ? { timeout: Math.max(1, ms), killSignal: 'SIGKILL' } : {};
}

/**
 * La salida entera de cada suite roja, por su ruta, como la dejó el corredor (TYCON_PORTABLE_REDS_FILE). Un renglón que no
 * se lee (el corredor cortado a mitad de escribirlo) no suma: esa suite queda sin su salida y el juez no la perdona.
 */
function wholeOutputs(file) {
  const out = new Map();
  let texto = '';
  try { texto = fs.readFileSync(file, 'utf8'); } catch (_) { return out; }
  for (const l of texto.split('\n')) {
    if (!l) continue;
    try { const x = JSON.parse(l); if (x && typeof x.salida === 'string') out.set(x.ruta, x.salida); } catch (_) { /* cortado a mitad: queda sin salida */ }
  }
  return out;
}

function realDeps(repo, env) {
  // antes de crear la carpeta: si la lista no se deja leer, esto corta acá y nadie borraría lo creado
  const suitesJson = JSON.parse(fs.readFileSync(path.join(repo, 'scripts', 'tests', 'suites.json'), 'utf8'));
  const skillsRepo = skillsRepoOf(repo);
  const tmpRoot = fs.mkdtempSync(path.join(safeTmp(env), 'test-changed-'));
  // el bash con el que el arnés corre sus guiones: en Windows, `bash` a secas puede ser el lanzador de WSL
  let bash = 'bash';
  let bashWhy = '';
  try {
    const f = require(path.join(__dirname, '..', 'lib', 'git-bash.js')).findGitBash({ env });
    bash = f.path;
    bashWhy = f.reason || '';
  } catch (_) { bash = process.platform === 'win32' ? null : 'bash'; bashWhy = 'no pude cargar scripts/lib/git-bash.js'; }
  let turn = null;
  try { turn = require(path.join(__dirname, 'heavy-turn.js')); } catch (_) { turn = null; }
  const turnApi = turn && typeof turn.gateStarted === 'function' ? {
    take: (o) => turn.take(Object.assign({ env, process: process.pid }, o)),
    release: () => turn.release({ process: process.pid }),
    besidePass: (o) => (typeof turn.besidePass === 'function' ? turn.besidePass(Object.assign({ env }, o)) : { ok: true }),
    besideRecheck: () => (typeof turn.besideRecheck === 'function' ? turn.besideRecheck({}) : { ok: true }),
    gateStarted: (o) => turn.gateStarted(Object.assign({ env }, o)),
    gateEnded: () => turn.gateEnded({}),
    lightStarted: (o) => turn.lightStarted(Object.assign({ env }, o)),
    lightEnded: () => turn.lightEnded({}),
  } : null;
  return {
    tmpRoot,
    changedFiles: ({ base }) => changedFiles({ repo, base, env: cleanEnv(env) }),
    upstream: () => {
      const r = git(repo, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], cleanEnv(env));
      return r.status === 0 ? r.stdout.trim() : null;
    },
    plan: (files) => {
      const { code, all } = splitLists(files);
      const codeFile = path.join(tmpRoot, 'code.txt');
      const docsFile = path.join(tmpRoot, 'all.txt');
      fs.writeFileSync(codeFile, code.join('\n') + (code.length ? '\n' : ''));
      fs.writeFileSync(docsFile, all.join('\n') + (all.length ? '\n' : ''));
      const r = spawnSync(process.execPath, [path.join(repo, 'scripts', 'ci', 'suites-for-change.js')].concat(selectorArgs({ repo, skillsRepo, codeFile, docsFile })),
        { cwd: repo, env: cleanEnv(env), encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
      if (r.error) return { error: r.error.message };
      if (r.status !== 0) return { error: lineas(r.stderr).pop() || `salió ${r.status}` };
      const { LANE_NOTES } = require('../ci/suites-for-change.js');
      return { planText: r.stdout, notes: lineas(r.stderr).filter((l) => l.startsWith('ℹ️') && LANE_NOTES.some((n) => l.includes(n))) };
    },
    suites: () => suitesJson,
    laneSuites: (rutas, codeFiles, docFiles = []) => {
      const sel = require(path.join(repo, 'scripts', 'ci', 'suites-for-change.js'));
      if (typeof sel.names !== 'function') return { error: 'el selector no exporta su regla de nombres (names)' };
      const ambiguous = typeof sel.repeatedNames === 'function' ? sel.repeatedNames(repo) : null;
      const propias = [];
      const alcanzadas = [];
      const run = laneSuites({
        rutas, files: codeFiles, docs: docFiles, suites: suitesJson, repo, names: sel.names, ambiguous,
        readsFolder: typeof sel.readsTouchedFolder === 'function' ? sel.readsTouchedFolder : null,
        reach: typeof sel.reach === 'function' ? sel.reach(repo, codeFiles) : null,
        ...(typeof sel.coversTouchedLaunches === 'function' ? { coversLaunches: sel.coversTouchedLaunches } : {}),
        isDir: (abs) => { try { return fs.statSync(abs).isDirectory(); } catch (_) { return false; } },
        dirs: { scriptsDir: path.join(repo, 'scripts'), skillsDir: path.join(skillsRepo, 'skills') },
        read: (abs) => fs.readFileSync(abs, 'utf8'), exists: (abs) => fs.existsSync(abs), tocadas: propias, alcanzadas,
      });
      return { run, propias, alcanzadas };
    },
    savedPoint: realSavedPoint(repo, env, tmpRoot),
    dirs: () => ({ scriptsDir: path.join(repo, 'scripts'), skillsDir: path.join(skillsRepo, 'skills') }),
    times: () => {
      try { return knownTimes(fs.readFileSync(path.join(stateDirOf(), 'suite-times.jsonl'), 'utf8')); } catch (_) { return {}; }
    },
    weights: () => {
      try {
        const w = JSON.parse(fs.readFileSync(path.join(repo, 'scripts', 'ci', 'suites-weights.json'), 'utf8'));
        // el juego que reparte el corredor portable de la CI de los pedidos, leído de su código para no repetir su
        // nombre; si no se encuentra, el de la validación de cada rama
        let set = 'pr';
        try {
          const m = /readWeights\(.*'suites-weights\.json'\),\s*'([A-Za-z0-9_-]+)'\)/.exec(fs.readFileSync(path.join(repo, 'scripts', 'tests', 'portable-suites.test.sh'), 'utf8'));
          if (m && w[m[1]] && w[m[1]].weights) set = m[1];
        } catch (_) { /* sin el corredor, el de la validación */ }
        return w[set] && w[set].weights ? w[set] : w;
      } catch (_) { return { default: 3, weights: {} }; }
    },
    benchHooks: () => {
      const dir = path.join(repo, 'scripts', 'controls-bench', 'cases', 'hooks');
      const out = [];
      let names = [];
      try { names = fs.readdirSync(dir).filter((f) => f.endsWith('.json')); } catch (_) { return out; }
      for (const f of names) {
        try { for (const h of JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).hooks || []) out.push({ hook: h.hook, script: h.script }); } catch (_) { /* un archivo roto lo marca su propia prueba */ }
      }
      return out;
    },
    runPortables: (only, ms) => {
      if (!bash) return { code: 77, message: `no encontré bash para el corredor portable (${bashWhy})` };
      // con un tope (el empuje), SIGKILL al bash: el vigía del corredor ve que su bash ya no está y corta las suites
      // el avance, una línea por suite terminada, por un descriptor aparte (el 3 del corredor es nuestra salida de
      // errores): la salida normal se lee al final, y una corrida de cientos de suites no decía cuánto faltaba (T-1207).
      // En Windows el bash de Git no pasa ese descriptor: ahí no hay avance.
      const conAvance = process.platform !== 'win32';
      const redsFile = path.join(fs.mkdtempSync(path.join(tmpRoot, 'rojas-')), 'rojas.jsonl');
      const r = spawnSync(bash, [path.join(repo, 'scripts', 'tests', 'portable-suites.test.sh')].concat(conAvance ? ['--progress-fd', '3'] : []),
        { cwd: path.join(repo, 'scripts'), env: runnerEnv(env, { only, redsFile }), encoding: 'utf8', windowsHide: true, input: '', maxBuffer: 256 * 1024 * 1024, ...(conAvance ? { stdio: ['pipe', 'pipe', 'pipe', 2] } : {}), ...tope(ms) });
      const cut = Boolean(r.error && r.error.code === 'ETIMEDOUT');
      if (r.error && !cut) return { code: 77, message: `no pude lanzar el corredor portable: ${r.error.message}` };
      const { red, green, notMeasured, unfinished } = readRunner(r.stdout, only);
      const salidas = wholeOutputs(redsFile);
      for (const x of red) if (salidas.has(x.ruta)) x.salida = salidas.get(x.ruta);
      if (cut) return { code: 77, red, green, notMeasured, unfinished, message: 'pasó el tope con las suites corriendo: las corté' };
      const last = lineas(r.stdout).concat(lineas(r.stderr)).slice(-3).join(' · ');
      return { code: r.status === null ? 1 : r.status, red, green, notMeasured, message: last };
    },
    // El juez de la puerta sobre las suites rojas del camino corto: `{ code, lines, inherited: [{ ruta, measured_on }] }`.
    // Arma un resumen como el del corredor de la puerta (cada roja con su entrada de suites.json y sus casos rojos) y lo
    // juzga. Sin el juez, sin el lector de casos, sin la lista de suites o sin la salida entera de una roja, 10: no decide
    // y lo rojo frena. Los casos salen de la salida entera: con un extracto, uno nuevo que no entró pasaría por heredado.
    // `notMeasured` (las que el corredor no midió) va en el resumen: con alguna sin medir, el juez no perdona nada.
    inheritedReds: (reds, { notMeasured = [] } = {}) => {
      const noDecide = (motivo) => ({ code: 10, lines: [motivo], inherited: [] });
      const lib = path.join(repo, 'skills', 'tycon-pipeline', 'scripts', 'lib');
      let ir;
      let failedCases;
      try { ir = require(path.join(lib, 'inherited-reds.js')); } catch (e) { return noDecide(`no encontré el juez de los rojos heredados (${e.code || e.message})`); }
      try { ({ failedCases } = require(path.join(lib, 'run-suites-json.js'))); } catch (e) { return noDecide(`no pude cargar el lector de los casos rojos (${e.code || e.message})`); }
      if (typeof failedCases !== 'function') return noDecide('run-suites-json.js no exporta el lector de los casos rojos (failedCases)');
      let lista;
      try {
        const j = JSON.parse(fs.readFileSync(path.join(repo, 'scripts', 'tests', 'suites.json'), 'utf8'));
        lista = [...(j.diarias || []), ...(j.semanales || [])];
      } catch (e) { return noDecide(`no pude leer scripts/tests/suites.json (${e.code || e.message})`); }
      const sinSalida = reds.filter((r) => typeof r.salida !== 'string').map((r) => r.ruta);
      if (sinSalida.length) return noDecide(`${sinSalida.join(', ')}: no tengo su salida entera, y sin ella un caso nuevo pasaría por heredado`);
      const dir = fs.mkdtempSync(path.join(tmpRoot, 'heredados-'));
      try {
        const resumen = path.join(dir, 'resumen.json');
        const fallas = reds.map((r) => {
          const e = lista.find((x) => x && x.ruta === r.ruta);
          return { ruta: r.ruta, casos: failedCases(r.salida), ...(e ? { entrada: { raiz: e.raiz, ruta: e.ruta } } : {}) };
        });
        fs.writeFileSync(resumen, JSON.stringify({ fallas, ausentes: [], unmeasured_suites: notMeasured.map((s) => ({ suite: s, reason: 'el corredor portable no la midió' })) }));
        const res = ir.apply(repo, resumen);
        let suites = [];
        try { suites = (JSON.parse(fs.readFileSync(resumen, 'utf8')).inherited || {}).suites || []; } catch (_) { /* sin heredadas */ }
        return { code: res.code, lines: res.lines || [], inherited: suites.map((s) => ({ ruta: (s.entrada && s.entrada.ruta) || s.ruta, measured_on: s.measured_on })) };
      } catch (e) {
        return { code: 2, lines: [`el juez de los rojos heredados falló (${e.message})`], inherited: [] };
      } finally {
        try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* se va con la carpeta de la corrida */ }
      }
    },
    // el caso de Windows de los frenos que trae la rama: sin el guion (otro repo), no hay aviso
    windowsCase: ({ base }) => {
      if (!fs.existsSync(path.join(repo, WINDOWS_CASE))) return { absent: true };
      const r = spawnSync(process.execPath, [WINDOWS_CASE, '--range', `${base}...HEAD`], { cwd: repo, env: cleanEnv(env), encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024, timeout: WINDOWS_CASE_CAP_MS, killSignal: 'SIGKILL' });
      if (r.error) return { code: 2, tail: r.error.code === 'ETIMEDOUT' ? `pasó su tope de ${WINDOWS_CASE_CAP_MS / 1000} s` : r.error.message };
      return { code: r.status === null ? 2 : r.status, tail: lineas(String(r.stdout || '') + String(r.stderr || '')).slice(-TAIL).join('\n') };
    },
    runBench: (hook, ms) => {
      const home = fs.mkdtempSync(path.join(tmpRoot, 'banco-'));
      const json = path.join(home, 'banco.json');
      const r = spawnSync(process.execPath, [path.join(repo, 'scripts', 'controls-bench', 'runner.js')].concat(benchArgs(hook, json)),
        { cwd: repo, env: Object.assign(cleanEnv(env), { HOME: home, USERPROFILE: home, TMPDIR: safeTmp(env) }), encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024, ...tope(ms) });
      if (r.error && r.error.code === 'ETIMEDOUT') return { code: 77, cases: 0, message: 'pasó el tope; lo corre la CI' };
      let cases = 0;
      try { cases = JSON.parse(fs.readFileSync(json, 'utf8')).ran || 0; } catch (_) { /* sin reporte, lo dice su salida */ }
      return { code: r.status === null ? 1 : r.status, cases, message: lineas(r.stdout).concat(lineas(r.stderr)).slice(-TAIL).join('\n') };
    },
    // Cada regla corre como las demás suites: con su carpeta temporal propia, sin las marcas de la sesión, y roja si deja
    // algo que la línea de base no perdona.
    runRules: () => {
      const capMs = require('../lib/wait-times.js').waitTime('test_changed.repo_rule_cap_ms', REPO_RULE_CAP_MS, { env });
      const base = LAB.leerBaseDeLoQueQueda(path.join(repo, 'scripts', 'tests', 'fixtures', 'leftover-tmp-baseline.json')).suites;
      let ran = 0;
      const notes = [];
      for (const s of REPO_RULES) {
        if (!fs.existsSync(path.join(repo, s))) continue;
        const carpeta = LAB.carpetaDeSuite(tmpRoot, path.basename(s));
        if (carpeta.problem) return { code: 1, failed: s, tail: carpeta.problem };
        const suyo = LAB.entornoDeSuite(LAB.sinMarcasDeLaSesion(cleanEnv(env)), carpeta.dir);
        const r = spawnSync(process.execPath, [...(REPO_RULES_ONLY_CASE[s] || []), s, ...((REPO_RULES_ARGS || {})[s] || [])], { cwd: repo, env: suyo, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: capMs, killSignal: 'SIGKILL' });
        // pasado su tope se corta la regla; lo que lanzó queda vivo y lo corta la espera de abajo, sin esperarlo. Si la
        // regla ya había terminado y lo que lanzó le retenía la salida, vale su código: no es una cortada
        const vencida = !!(r.error && r.error.code === 'ETIMEDOUT');
        const cortada = vencida && r.status === null;
        // los procesos de fondo de la regla terminan antes de medir (o se cortan pasado el tope, y se dice): lo que
        // escriben o borran tarde no cambia el veredicto según la carga (T-1893)
        const espera = LAB.esperarALaSuiteSync ? LAB.esperarALaSuiteSync(carpeta.dir, { tope: vencida ? 0 : LAB.topeDeEspera(env) }) : null;
        const dijoEspera = LAB.detalleDeLaEspera ? LAB.detalleDeLaEspera(espera, s) : null;
        const queda = LAB.juzgarLoQueQueda(carpeta.dir, s.replace(/^(scripts|skills)\//, ''), base);
        if (queda.noBorrada) notes.push(`no pude borrar la carpeta temporal de ${s} (${carpeta.dir}): ${queda.noBorrada}`);
        if (dijoEspera) notes.push(dijoEspera.trim());
        // cortada no es roja ni verde: lo que dejó en su carpeta no se juzga, y las reglas que siguen no corren
        if (cortada) {
          // lo que lanzó se ve y se corta sólo donde se leen los procesos con su ambiente: si no, se dice
          const loLanzado = espera && espera.visto ? `, con lo que vi que había lanzado${espera.cortados.length ? ` (${espera.cortados.length} proceso(s) más)` : ''}` : '; lo que haya lanzado puede seguir vivo: en esta máquina no veo sus procesos';
          return { code: 77, failed: s, notes, tail: `pasó su tope de ${Math.round(capMs / 1000)} s: la corté${loLanzado}` };
        }
        if (r.error && !vencida) return { code: 1, failed: s, notes, tail: `no pude lanzarla: ${r.error.message}` };
        // una regla que sale sola con 77 es roja: el 77 de acá es sólo el de la cortada por su tope
        if (r.status !== 0) return { code: r.status === null || r.status === 77 ? 1 : r.status, failed: s, notes, tail: lineas(String(r.stdout || '') + String(r.stderr || '')).slice(-TAIL).join('\n') };
        if (queda.rojo) return { code: 1, failed: s, notes, tail: LAB.detalleDeLoQueDejo(queda) };
        // un filtro que no encuentra su caso sale 0 sin correr nada
        if (repoRuleCasesNotRun(s, String(r.stdout || '') + String(r.stderr || '')).length) return { code: 1, failed: s, notes, tail: 'salió 0 sin correr su caso: ¿se renombró?' };
        ran += 1;
      }
      return { code: 0, ran, notes };
    },
    laneRecord: realLaneRecord(repo, env),
    turn: turnApi,
    gates: (line) => {
      const p = path.join(stateDirOf(), 'gates.log');
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.appendFileSync(p, `${JSON.stringify(line)}\n`);
    },
    out: (l) => console.log(l),
  };
}

/**
 * Lo anotado de la ejecución anterior del camino corto de este clon, en la carpeta de estado, y la huella de lo tocado:
 * la base común con la base, cada archivo tocado con su contenido de ahora (o que ya no está), las suites y el Node. Un
 * commit del mismo contenido no la cambia; traer la base, tocar un archivo o cambiar la lista de suites, sí.
 */
/** El archivo de estado del camino corto de este clon, en la carpeta de estado (`.json` el del rojo, `.green.json` la verde). */
function laneStateFile(repo, ext) {
  const crypto = require('crypto');
  return path.join(stateDirOf(), 'test-changed-lane', `${crypto.createHash('sha256').update(path.resolve(repo)).digest('hex').slice(0, 24)}${ext}`);
}

/**
 * La última verde de este clon (T-1795): `since()` dice qué cambió desde ella contra el árbol del disco de ahora;
 * `markGreen()` anota ese mismo árbol, el de antes de correr, con la rama y la base contra la que se midió.
 * El árbol se toma una vez por ejecución: lo que se anota es lo que se probó, aunque las pruebas escriban algo.
 */
function realSavedPoint(repo, env, tmpRoot, file = laneStateFile(repo, '.green.json')) {
  let snap = null;
  const tree = () => snap || (snap = worktreeTree({ repo, env: cleanEnv(env), tmpDir: tmpRoot }));
  // lo anotado: null si no hay; un archivo que no se lee o no es JSON se dice, no se toma por «nada anotado»
  const leer = () => {
    let texto;
    try { texto = fs.readFileSync(file, 'utf8'); } catch (e) { if (e && e.code === 'ENOENT') return { rec: null }; return { error: `no pude leer lo anotado (${(e && e.code) || e})` }; }
    try { const rec = JSON.parse(texto); return rec && typeof rec === 'object' ? { rec } : { error: 'lo anotado está roto' }; } catch (_) { return { error: 'lo anotado está roto (no es JSON)' }; }
  };
  return {
    since: ({ base }) => {
      const t = tree();
      if (t.error) return { error: t.error };
      const l = leer();
      if (l.error) return { error: l.error };
      return sinceSaved({ repo, env: cleanEnv(env), tree: t.tree, green: l.rec, base });
    },
    // `conservarPendientes`: con el tope, la suite de un rojo pendiente pudo quedar afuera; lo pendiente sigue
    markGreen: ({ base, conservarPendientes = false }) => {
      const t = tree();
      if (t.error) throw new Error(t.error);
      const s = git(repo, ['symbolic-ref', '--short', '-q', 'HEAD'], cleanEnv(env));
      const branch = s.status === 0 ? lineas(s.stdout)[0] : null;
      if (!branch) { try { fs.unlinkSync(file); } catch (e) { if (!e || e.code !== 'ENOENT') throw e; } return; }
      const l = conservarPendientes ? leer() : { rec: null };
      const previos = l.rec && l.rec.branch === branch && Array.isArray(l.rec.pendientes) ? l.rec.pendientes : [];
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ tree: t.tree, branch, base, at: Date.now(), ...(previos.length ? { pendientes: previos } : {}) }));
    },
    // lo que dio rojo queda pendiente hasta la próxima verde, sumado a lo anotado de la misma rama
    markRed: (files) => {
      const s = git(repo, ['symbolic-ref', '--short', '-q', 'HEAD'], cleanEnv(env));
      const branch = s.status === 0 ? lineas(s.stdout)[0] : null;
      if (!branch) return;
      // lo anotado roto se reemplaza por este rojo solo (sin árbol: la próxima prueba la rama entera)
      const antes = leer().rec || null;
      const misma = antes && typeof antes === 'object' && antes.branch === branch;
      const previos = misma && Array.isArray(antes.pendientes) ? antes.pendientes : [];
      const rec = { ...(misma ? antes : {}), branch, pendientes: [...new Set(previos.concat(files))] };
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(rec));
    },
  };
}

function realLaneRecord(repo, env) {
  const crypto = require('crypto');
  const file = laneStateFile(repo, '.json');
  return {
    fingerprint: ({ files, base, suites }) => {
      const mb = git(repo, ['merge-base', base, 'HEAD'], cleanEnv(env));
      const from = mb.status === 0 ? mb.stdout.trim() : null;
      if (!from) return null;
      const h = crypto.createHash('sha256');
      h.update(`${from}\0${process.version}\0`);
      for (const f of files.slice().sort()) {
        let body = null;
        try { body = fs.readFileSync(path.join(repo, f)); } catch (e) { if (!e || (e.code !== 'ENOENT' && e.code !== 'ENOTDIR' && e.code !== 'EISDIR')) return null; }
        h.update(`${f}\0${body === null ? '-' : crypto.createHash('sha256').update(body).digest('hex')}\0`);
      }
      h.update(`\0${suites.slice().sort().join('\0')}`);
      return h.digest('hex');
    },
    read: () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return null; } },
    write: (rec) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(rec)); },
    clear: () => { try { fs.unlinkSync(file); } catch (e) { if (!e || e.code !== 'ENOENT') throw e; } },
  };
}

function main(argv, env) {
  const a = parseArgs(argv);
  if (!a.ok) { console.error(`test-changed: ${a.error}\n\n${USO}`); return 2; }
  if (a.help) { console.log(USO); return 0; }
  const opts = a.opts;
  let repo = opts.repo ? path.resolve(opts.repo) : null;
  if (!repo) {
    const r = git(process.cwd(), ['rev-parse', '--show-toplevel'], cleanEnv(env));
    if (r.status !== 0) { console.error('test-changed: no estoy en un repo de git; el comando es para un clon del arnés (--repo <carpeta>)'); return 2; }
    repo = r.stdout.trim();
  }
  if (!isHarness(repo)) { console.error(`test-changed: ${repo} no es un clon del arnés (le falta el selector, la lista de suites o el corredor portable): el comando es para el repo del arnés`); return 2; }
  // un error del propio comando no es un rojo de las pruebas: sale 77 (no medido), y el empuje no lo cuenta como lo que
  // habría frenado
  let d = null;
  try {
    d = realDeps(repo, env);
    // en el empuje el presupuesto es también un tope: lo que no terminó a tiempo se corta y queda para la CI; lo terminado cuenta
    if (opts.prePush) opts.deadline = Date.now() + opts.budget * 1000;
    return runAll(opts, d).code;
  } catch (e) {
    console.error(`⏸ test-changed: no medido — el comando falló (${String((e && e.message) || e).split('\n')[0]}). No cuenta como verde ni como rojo.`);
    return 77;
  } finally {
    if (d) { try { fs.rmSync(d.tmpRoot, { recursive: true, force: true }); } catch (_) { /* lo limpia la máquina */ } }
  }
}

if (require.main === module) {
  const otro = relaunchWithHarnessNode(process.argv.slice(2), process.env);
  process.exitCode = otro === null ? main(process.argv.slice(2), process.env) : otro;
}

module.exports = {
  REPO_RULES, TURN_FROM_SUITES, PRE_PUSH_MAX_EACH_MS, parseArgs, changedFiles, splitLists, selectorArgs, portablesToRun,
  touchesRunner, laneSuites, laneCovers, estimateMs, pickByBudget, runnerEnv, safeTmp, upstreamWarning, touchedHooks, benchArgs, exitCode, runAll,
  knownTimes, readRunner, laneRecord, laneRetry, LANE_RECORD_MAX_MS, isHarness, main, sameNodeFirst, harnessNodeChoice, realDeps,
  worktreeTree, sinceSaved, laneCap, LANE_MAX_SUITES, realSavedPoint, windowsCaseNotice, WINDOWS_CASE,
};
