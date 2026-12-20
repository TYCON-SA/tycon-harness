#!/usr/bin/env node
'use strict';
/**
 * touched-files.js — ¿qué archivos toca la story, y SE SABE?
 *
 * El test-gate del arnés difiere las suites que declaran `gate_only_when_touching` (por ejemplo
 * exportador-real, 24-41 min) cuando la story no toca esas carpetas. Esta lib junta lo tocado de tres
 * fuentes y, sobre todo, dice si se pudo mirar:
 *   · `git diff --name-only <base>` — lo que cambió desde el commit en que arrancó la corrida;
 *   · `git ls-files --others --exclude-standard` — lo nuevo sin agregar al índice;
 *   · lo que la story DECLARA (`files_to_create` + `files_to_modify`) sólo como dato en `sources.declared`:
 *     no cuenta como tocado: el corte es el cambio real (ver `touchedFiles`).
 * Sin base, o con git fallando, `known: false` con el motivo: el que llama corre todo. Lo mismo si el diff no trae
 * ningún archivo con seguimiento que no sea documentación (vacío, sólo sin seguimiento, sólo `.md`) y la rama trae
 * commits que la principal no tiene: pueden ser de la story, commiteados antes de la base.
 * El árbol armado del privado pasa `onlyCommitsBeforeBase`: ahí sólo los commits que la base contiene dejan el «no sé»,
 * porque el diff ve todos los posteriores. Con esa opción, una rama con commits propios sale con `must_measure: true`: lo
 * tocado se sabe, pero sin correr alguna suite no vale como medido. Con esa misma opción, lo que llegó sólo por main
 * (main traído durante la corrida) sale del diff y queda en `sources.from_main`: igual a `origin/main` en el disco y sin
 * commits propios de la rama que lo toquen; sin `origin/main` cuenta todo. Las demás llamadas siguen sin la opción.
 * En un repo que declara otra rama troncal (`trunk_branch`, lib/trunk-branch.js), «main» es esa rama.
 * Límites conocidos:
 *   · en un repo sin remoto, con los commits de la story sobre la propia `main` local, `main..HEAD` da 0 y no se ven
 *     como propios. Pedir el remoto haría correr todo en cualquier repo sin él; un clon real tiene `origin/main`;
 *   · con commits propios, una tanda que sólo crea archivos nuevos (sin agregarlos ni cambiar nada con seguimiento)
 *     corre todo: frena de más, aceptado, porque un archivo suelto no prueba que la story esté a la vista;
 *   · con lo de la story commiteado antes de la base, un cambio ajeno a ella que no sea documentación (un `.json`, un
 *     lockfile, un borrado) se toma como lo tocado y las suites de la story no corren. Cerrarlo pide saber si hubo
 *     commits de la story antes de la base, y eso lo sabe la corrida, no git.
 * 🔴 No se reusa `changedFiles` de test-scope.js: traga los errores de git y devuelve [], así que
 *    «git falló» y «no hay cambios» se ven igual — justo lo que este corte no puede confundir.
 *
 * CLI: node touched-files.js <repo> [story-path] [base-ref] [base-source]  → imprime el JSON, siempre exit 0.
 *   base-source es el `source` de lib/coverage-base.js; con «HEAD» (base por defecto) la respuesta es «no sé».
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { parseDeclaredFiles } = require('./test-scope');
const { trunkOf } = require('./trunk-branch.js');
const { slashPath } = require('./path-resolver.js');

// «<carpeta>/**»: ruta relativa, sin comodines antes del /** final. Otra forma no se interpreta.
// Cada segmento excluye «/» (una barra doble no calza) y no puede ser «.» ni «..»: «scripts//<carpeta>/**»
// dejaría la suite diferida para siempre.
const PATTERN_RE = /^(?!(?:.*\/)?\.{1,2}\/)(?:[^*?[\]{}\s/]+\/)*[^*?[\]{}\s/]+\/\*\*$/;
// Documentación: un cambio sólo de esto no muestra el código de la story.
const DOCS_RE = /\.(md|markdown)$/i;
// La constancia que reescribe el propio portón: con seguimiento en el privado, aparece en el diff después de cada corrida.
const CONSTANCIA_DEL_PORTON_RE = /(^|\/)\.advisors\/dod-runtime\/[^/]+-tests-result\.json$/;

function isValidPattern(p) {
  return typeof p === 'string' && PATTERN_RE.test(p);
}

/** true si algún archivo cae bajo alguna carpeta `<carpeta>/**` válida. */
function touches(files, patterns) {
  const prefixes = (patterns || []).filter(isValidPattern).map((p) => p.slice(0, -2));   // «a/b/»
  return (files || []).some((f) => prefixes.some((pre) => slashPath(String(f)).startsWith(pre)));
}

function git(repo, args) {
  const r = spawnSync('git', ['-C', repo, '-c', 'core.quotePath=false', ...args],
    { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000 });
  if (r.error) return { error: `git no se pudo ejecutar (${r.error.code || r.error.message})` };
  if (r.status !== 0) return { error: `git ${args[0]} salió ${r.status}: ${(r.stderr || '').trim().split('\n')[0]}` };
  return { out: r.stdout };
}

/**
 * Cuántos commits tiene HEAD que la rama principal no tiene; la principal es la primera que exista de la lista. La
 * troncal que declara el repo va primero: sin eso, un repo sin `origin/main` no tiene contra qué contar.
 */
function branchCommits(repo, baseRef) {
  const troncal = trunkOf(repo, baseRef);
  const declarada = troncal.declared && troncal.short ? [troncal.short] : [];
  for (const main of [...new Set([...declarada, 'origin/main', 'origin/master', 'main', 'master'])]) {
    if (git(repo, ['rev-parse', '--verify', '-q', `${main}^{commit}`]).error) continue;
    const c = git(repo, ['rev-list', '--count', `${main}..HEAD`]);
    if (c.error) return { error: `no pude contar los commits propios de la rama (${c.error})` };
    return { main, count: Number(c.out.trim()) || 0 };
  }
  const buscadas = `${declarada.map((d) => `${d}, `).join('')}origin/main, origin/master, main ni master`;
  return { error: `no hay rama principal (${buscadas}) contra la que contar los commits propios de la rama` };
}

/**
 * Cuántos commits de la rama contiene la base: los que el diff contra ella no ve. Comprueba antes que la base sea un
 * commit, porque `git rev-list <main>..<árbol>` no falla: sale 0.
 */
function commitsBeforeBase(repo, baseRef, main) {
  if (git(repo, ['rev-parse', '--verify', '-q', `${baseRef}^{commit}`]).error) {
    return { error: `la base ${String(baseRef).slice(0, 12)} no es un commit` };
  }
  const c = git(repo, ['rev-list', '--count', `${main}..${baseRef}`]);
  if (c.error) return { error: `no pude contar los commits anteriores a la base (${c.error})` };
  return { count: Number(c.out.trim()) || 0 };
}

const lines = (s) => String(s || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);

// Lo que en el registro de HEAD no crea un commit sino que lo trae: un checkout, un clon, un reset (también el de un
// worktree nuevo), una rama nueva o renombrada, un fetch, el arranque, el cierre o el abandono de un rebase, y un merge o
// un pull que avanzan sin commit. Todo lo demás cuenta como creado en la copia: un verbo que esta lista no conoce (el de
// otra versión de git, el `GIT_REFLOG_ACTION` de una herramienta) frena de más en vez de descontar de más.
const TRAE_RE = /^(?:checkout|clone|reset|branch|fetch)\b|^(?:rebase|pull)\b.* \((?:start|finish|abort)\): |^(?:merge|pull)\b.*: fast-forward$/i;

/**
 * Los commits de `baseRef..HEAD` (sin los de fusión) que se crearon en esta copia: `{ shas }`, o `{ error }` si no se
 * puede saber. Sale del registro de HEAD (`git reflog`): cuenta todo renglón que no sea de los que traen (`TRAE_RE`), así
 * que un commit, un amend, un cherry-pick, un revert, un am y cada paso de un rebase o de un `pull --rebase` (con los
 * argumentos que sea, también tras un choque) son de la copia. Distingue lo que la topología no puede: una corrida que
 * trabaja sobre la misma rama que se usa de troncal y empuja, o cuya rama ya se mezcló, deja sus commits dentro de la
 * troncal, igual que los que trajo un pull. No mira la troncal, así que vale para cualquiera.
 * Un registro vacío es «no sé»: un clon de verdad empieza con su renglón `clone:`; vacío, se venció o está apagado.
 * Límites conocidos:
 *   · no sigue ramas: lo que la copia commiteó en otra rama y después trajo cuenta como suyo (frena de más). Un commit de
 *     la copia que arrastra lo de main (aplastar contra la base vieja con main adentro, `merge --squash`, un
 *     cherry-pick de main) también: lo de main sale como tocado;
 *   · lo commiteado en OTRA copia (el worktree de un subagente) no está en este registro: no se ve como propio;
 *   · lo que la corrida cambió sólo dentro de un commit de fusión (la resolución de un choque) no se ve como propio;
 *   · un clon recién hecho no tiene registro de lo creado antes: nada se ve como propio, como hasta ahora.
 */
function ownCommitsSince(repo, baseRef) {
  // con tope propio: el registro de un clon de años puede pasar el megabyte que spawnSync da por defecto
  const r = spawnSync('git', ['-C', repo, 'reflog', 'show', '--format=%H%x09%gs', 'HEAD', '--'],
    { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000, maxBuffer: 256 * 1024 * 1024 });
  if (r.error || r.status !== 0) {
    return { error: `no pude leer qué commits se crearon en la copia (${r.error ? r.error.code || r.error.message : `git reflog salió ${r.status}`})` };
  }
  const renglones = lines(r.stdout);
  if (!renglones.length) return { error: 'el registro de la copia (git reflog) está vacío: no sé qué commits se crearon acá' };
  const creados = new Set();
  for (const l of renglones) {
    const tab = l.indexOf('\t');
    if (tab > 0 && !TRAE_RE.test(l.slice(tab + 1))) creados.add(l.slice(0, tab));
  }
  const d = git(repo, ['rev-list', '--no-merges', `${baseRef}..HEAD`]);
  if (d.error) return { error: `no pude listar los commits desde la base (${d.error})` };
  return { shas: lines(d.out).filter((c) => creados.has(c)) };
}

/**
 * Lo que llegó sólo por main: de `files`, los que main cambió desde la base, que en el disco son iguales a `origin/main`
 * y que ningún commit propio de la rama tocó. Ante cualquier duda (sin `origin/main`, git que falla) no saca nada.
 * Propios son los commits que descienden de la base y llegan a HEAD sin estar en la línea principal de `origin/main`
 * (sus primeros padres): así un commit de la corrida que ya entró a main por un merge sigue siendo propio. También lo
 * son los que se crearon en esta copia (`ownCommitsSince`): los de una corrida que commitea sobre la troncal y empuja
 * quedan en esa línea. Un pedido que entró a main sin commit de fusión (squash o rebase) y no se creó en esta copia
 * queda en esa línea y se toma como de main.
 * «main» es la troncal del repo: la que declara (`lib/trunk-branch.js`) o, sin declarar, `origin/main`. Con una
 * declarada que no se puede usar o no está en la copia del remoto no saca nada.
 */
function soloDeMain(repo, baseRef, files) {
  const MAIN = trunkOf(repo, baseRef).ref;
  if (!files.length || !MAIN || git(repo, ['rev-parse', '--verify', '-q', `${MAIN}^{commit}`]).error) return new Set();
  const deMain = git(repo, ['diff', '--name-only', '--no-renames', baseRef, MAIN, '--']);
  const distintos = git(repo, ['diff', '--name-only', '--no-renames', MAIN, '--']);
  const desdeLaBase = git(repo, ['rev-list', '--ancestry-path', '--no-merges', `${baseRef}..HEAD`]);
  const lineaDeMain = git(repo, ['rev-list', '--first-parent', `${baseRef}..${MAIN}`]);
  if (deMain.error || distintos.error || desdeLaBase.error || lineaDeMain.error) return new Set();
  const deLaLinea = new Set(lines(lineaDeMain.out));
  const creados = ownCommitsSince(repo, baseRef);
  if (creados.error) return new Set();
  const propios = [...new Set([...lines(desdeLaBase.out).filter((c) => !deLaLinea.has(c)), ...creados.shas])];
  let tocadosPorLaRama = [];
  if (propios.length) {
    const t = git(repo, ['log', '--no-walk=unsorted', '--no-renames', '--name-only', '--format=', ...propios, '--']);
    if (t.error) return new Set();
    tocadosPorLaRama = lines(t.out);
  }
  const noIgual = new Set([...lines(distintos.out), ...tocadosPorLaRama]);
  return new Set(lines(deMain.out).filter((f) => !noIgual.has(f)));
}

function touchedFiles({ repo, storyPath, baseRef, baseSource, onlyCommitsBeforeBase = false } = {}) {
  const sources = { declared: [], diff: [], untracked: [] };
  let storyError = null;
  if (storyPath) {
    try {
      // Las entradas `(otro-repo) ruta` son de OTRO repo: no se comparan contra carpetas de éste.
      sources.declared = parseDeclaredFiles(fs.readFileSync(storyPath, 'utf8'))
        .filter((f) => !/^\(/.test(f)).map((f) => slashPath(f));
    } catch (e) {
      storyError = `no pude leer la story ${storyPath} (${e.code || e.message})`;
    }
  }
  const unknown = (reason) => ({ known: false, files: [...new Set(sources.declared)], sources, reason });

  if (!baseRef) {
    return unknown(`no hay base de git contra la que comparar${storyError ? `; ${storyError}` : ''}`);
  }
  // Base = HEAD por defecto (sin marcador ni TYCON_COVERAGE_BASE: el gate corrido a mano sobre un commit
  // hecho): el diff no ve lo commiteado, así que «no aparece» no significa «no toca».
  if (baseSource === 'HEAD') {
    return unknown('la base de la corrida cayó a HEAD por defecto: lo ya commiteado no se ve en el diff');
  }
  // --no-renames: un archivo movido aparece como borrado en su ruta vieja + agregado en la nueva. Con la
  // detección de renombres por defecto, `--name-only` muestra sólo la ruta destino, y mover algo FUERA de
  // una carpeta con `gate_only_when_touching` se leería como «no la toca».
  const d = git(repo, ['diff', '--name-only', '--no-renames', baseRef, '--']);
  if (d.error) return unknown(d.error);
  const u = git(repo, ['ls-files', '--others', '--exclude-standard']);
  if (u.error) return unknown(u.error);
  sources.diff = lines(d.out);
  sources.untracked = lines(u.out);
  // Main traído durante la ejecución no es de la historia: lo que llegó sólo por main sale del diff. Pasa en el árbol armado y
  // con la base del marcador (el commit donde arrancó la ejecución): si después la rama trajo main, el diff contra esa base
  // trae todo lo que main cambió desde entonces. Con la bifurcación como base no hace falta: ya es la de main.
  if (onlyCommitsBeforeBase || baseSource === 'marcador') {
    const ajenos = soloDeMain(repo, baseRef, sources.diff);
    if (ajenos.size) {
      sources.from_main = sources.diff.filter((f) => ajenos.has(f));
      sources.diff = sources.diff.filter((f) => !ajenos.has(f));
    }
  }
  // Lo declarado NO entra: una story de varias tandas declara los
  // archivos de las que vienen, y sumarlos correría suites de 10+ min en tandas que no las tocan. Queda en
  // `sources.declared` como dato. Lo commiteado antes de la base es de una tanda anterior con su control hecho.
  const files = [...new Set([...sources.diff, ...sources.untracked])];
  // Con lo de la story commiteado antes de la base, el diff no ve nada de ella: lo que muestre (un archivo sin
  // seguimiento, un .md) no es la story. Sin un cambio de código con seguimiento, si la rama trae commits propios no se
  // sabe; tampoco si no hay rama principal contra la que contarlos.
  // Con la bifurcación como base no hace falta: el diff ya ve todos los commits propios de la rama.
  // En el árbol armado la constancia del portón no cuenta: si contara, la respuesta cambiaría entre dos corridas iguales.
  const muestraCodigo = (f) => !DOCS_RE.test(f) && !(onlyCommitsBeforeBase && CONSTANCIA_DEL_PORTON_RE.test(f));
  const sinCodigoALaVista = baseSource !== 'bifurcacion' && !sources.diff.some(muestraCodigo);
  let mustMeasure = false;
  if (sinCodigoALaVista || onlyCommitsBeforeBase) {
    const que = files.length ? 'lo tocado no trae código con seguimiento' : 'lo tocado sale vacío';
    const propios = branchCommits(repo, baseRef);
    if (propios.error) {
      if (sinCodigoALaVista) return unknown(`${que} y ${propios.error}`);
      mustMeasure = true;
    } else if (propios.count > 0) {
      if (!onlyCommitsBeforeBase) {
        return unknown(`${que} pero la rama trae ${propios.count} commit(s) que ${propios.main} no tiene: pueden ser de la story`);
      }
      const antes = commitsBeforeBase(repo, baseRef, propios.main);
      if (sinCodigoALaVista && antes.error) return unknown(`${que} y ${antes.error}`);
      if (sinCodigoALaVista && antes.count > 0) {
        return unknown(`${que} pero la base trae ${antes.count} commit(s) de la rama que ${propios.main} no tiene: pueden ser de la story`);
      }
      mustMeasure = true;
    } else if (onlyCommitsBeforeBase) {
      // ningún commit fuera de la troncal, pero la corrida pudo commitear sobre la troncal misma
      const o = ownCommitsSince(repo, baseRef);
      if (o.error || o.shas.length) mustMeasure = true;
    }
  }
  // Una story ilegible con git sano: lo tocado de verdad sí se vio; se deja dicho igual.
  return { known: true, files, sources, reason: storyError || null, base: { ref: baseRef, source: baseSource || null },
    ...(mustMeasure ? { must_measure: true } : {}) };
}

if (require.main === module) {
  const [repo, storyPath, baseRef, baseSource] = process.argv.slice(2);
  let out;
  try {
    out = touchedFiles({ repo: path.resolve(repo || '.'), storyPath: storyPath || '', baseRef: baseRef || null,
      baseSource: baseSource || null });
  } catch (e) {
    out = { known: false, files: [], sources: {}, reason: `touched-files falló: ${e.message}` };
  }
  process.stdout.write(`${JSON.stringify(out)}\n`);
}

module.exports = { touchedFiles, touches, isValidPattern, ownCommitsSince, branchCommits };
