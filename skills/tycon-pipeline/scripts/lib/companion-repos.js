#!/usr/bin/env node
/**
 * companion-repos.js — el repo hermano de una story.
 *
 * Una story puede vivir en un repo y cambiar otro, declarado en `.tycon/advisors.yaml → evidence.companion_repos` (el
 * repo hermano). Sin esto, el pipeline mira sólo `--repo` en seis lugares: la detección de React, los
 * disparadores por líneas agregadas, el contexto de los revisores, el portón de pruebas, el delta de las vueltas y las
 * pruebas propias (una story de un producto del equipo, con el código en otro repo). Este módulo es lo
 * que esos lugares comparten: quiénes son los hermanos, a qué repo pertenece cada archivo y cómo se escribe uno del
 * hermano.
 *
 * 🔴 Los hermanos se leen de la CARPETA (`parseEvidenceConfig` sin modo freno), no sólo de lo commiteado: en estos
 * usos un hermano sólo SUMA revisión (un revisor, un diff, una suite, un archivo del delta), nunca afloja un control.
 * La evidencia de cierre, que sí afloja, los sigue leyendo de lo commiteado (`lib/evidence-config.js`).
 *
 * El bloque `evidence:` lo parsea UN solo lugar, `lib/evidence-config.js`: acá no hay otro parser.
 *
 * CLI (lo usa test-gate.sh):
 *   node companion-repos.js targets <repo> <story.md>
 *     → una línea por hermano que la story toca: `<raíz>\x1f<alcance o vacío>\x1f<archivos separados por coma>`.
 *   node companion-repos.js declared-here <repo> <story.md>
 *     → los `files_to_create` de la story que NO viven en un hermano (uno por línea): el cruce de cobertura del repo.
 *   node companion-repos.js declared-in <repo-de-la-story> <story.md> <hermano>
 *     → los `files_to_create` que viven en ESE hermano, relativos a él: el cruce de cobertura de su corrida.
 *   Una story ilegible sale 2 con el motivo (nunca «ninguno»); un hermano declarado que no existe se avisa por stderr.
 */
'use strict';

if (require.main === module) try { require('./script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { parseEvidenceConfig, discoverRepoRoot } = require('./evidence-config.js');

// Las preguntas de ruta, repo y copia las contesta el resolvedor de rutas: el entorno limpio de cada git (sin el GIT_DIR
// de un gancho o de otro repo, con el idioma fijo), la ruta real (la del ancestro que existe más el resto, si todavía no
// existe), la misma ruta y si una ruta está adentro de una raíz. Estos nombres quedan como reenvío.
const R = require('./path-resolver.js');
// el entorno del resolvedor ya trae el idioma fijo; se repite acá a la vista porque este archivo compara una frase de
// error de git (`not a git repository`) y el control del idioma lo mira en el texto (git-language-inventory.js)
const entornoDeGit = () => {
  try {
    return require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'clean-git-env.js')).idiomaFijo(R.gitEnv());
  } catch (e) {
    if (!e || e.code !== 'MODULE_NOT_FOUND') throw e;
    return R.gitEnv();
  }
};
const real = R.realPath;
const mismo = (a, b) => R.samePath(real(a), real(b));
const adentro = (p, raiz) => R.isInside(real(p), real(raiz));
function esDir(p) { try { return fs.statSync(p).isDirectory(); } catch { return false; } }
function esArchivo(p) { try { return fs.statSync(p).isFile(); } catch { return false; } }

/**
 * Los hermanos de una corrida: los que declara `--repo` más los que declara el repo que contiene la story, sin el
 * propio `--repo`, sin repetidos (por ruta real), en el orden en que aparecen.
 * `opts.onMissing(nombre, repoQueLoDeclara)`: un hermano declarado que no está en disco. Sin el aviso, «lo declaré y no
 * existe» se leería igual que «no hay hermanos». Un error al leer la config
 * NO se traga: sube a quien llama.
 * `opts.onWarning(aviso, repoQueLoDeclara)`: cómo se resolvió un hermano que no está al lado (lo encontró en la raíz de
 * repos, o por qué no).
 */
function companionRoots(repo, storyPath, opts) {
  if (!repo) return [];
  const fuentes = [repo];
  const repoDeLaStory = storyPath ? discoverRepoRoot(storyPath) : null;
  if (repoDeLaStory && !mismo(repoDeLaStory, repo)) fuentes.push(repoDeLaStory);
  const vistos = new Set([real(repo)]);
  const out = [];
  const rama = ramaDe(repoDeLaStory || repo);
  const numero = numeroDeLaStory(storyPath);
  // con historia, los avisos de cada hermano se guardan hasta saber cuáles toca; sin ella, salen como siempre
  const propia = storyPath && !CAPTURA ? [] : null;
  const deQuien = new Map();
  if (propia) CAPTURA = propia;
  try {
    for (const f of fuentes) {
      const cfg = parseEvidenceConfig(f);
      if (opts && typeof opts.onMissing === 'function') for (const m of cfg.missing) opts.onMissing(m, f);
      if (opts && typeof opts.onWarning === 'function') for (const w of cfg.warnings) opts.onWarning(w, f);
      for (const r of cfg.roots) {
        HERMANO_ACTUAL = real(r);
        const k = enLaMismaRama(real(r), rama, numero);
        deQuien.set(real(r), k);
        if (vistos.has(k)) continue;
        vistos.add(k);
        out.push(k);
      }
    }
  } catch (e) {
    // si algo tira a mitad de camino, los avisos guardados salen igual: no se sabe cuáles hermanos toca la historia
    HERMANO_ACTUAL = null;
    if (propia) { CAPTURA = null; for (const a of propia) avisar(a.texto); }
    throw e;
  } finally {
    HERMANO_ACTUAL = null;
    if (propia) CAPTURA = null;
  }
  if (propia) {
    const tocados = hermanosDeLaStory(repo, storyPath, out);
    for (const a of propia) {
      const k = a.de ? deQuien.get(a.de) : null;
      if (!tocados || !k || tocados.has(real(k))) avisar(a.texto);
    }
  }
  return out;
}

/**
 * Los repos de una corrida, cada uno una vez (por ruta real): el de la corrida, el de la historia y los hermanos que
 * declaran los dos. Es la única lista: la usan el delta de la vuelta (pipeline-rounds.js) y la regla de qué edición pide
 * otra (reloop-code.js). Con dos listas, el código de un repo que está en una sola queda sin revisar.
 * Con `repo` en una subcarpeta, los hermanos que declara la raíz de su repo también cuentan. El repo de la historia no se
 * suma si es el de la corrida: en su otra copia (la historia en el clon compartido y la corrida en un worktree) trabajan
 * otras sesiones, y sus cambios sin guardar no son de esta corrida.
 * `opts.asDeclared`: los hermanos como están declarados, sin elegir su copia por la rama ni llamar a git (la regla corre
 * en cada edición y compara por la carpeta de git común, igual para todas las copias). `opts.onMissing`, como en
 * `companionRoots`; un error al leer la configuración también sube a quien llama.
 */
function runRepos(repo, historia, opts = {}) {
  if (!repo) return [];
  // una historia relativa es del repo de la corrida: buscada desde la carpeta del proceso, sumaría el repo donde corre
  const storyPath = historia ? path.resolve(repo, historia) : null;
  const out = [real(repo)];
  const sumar = (r) => { if (!out.some((x) => mismo(x, r))) out.push(real(r)); };
  // la raíz se busca por la ruta como está escrita, sin tope de carpetas, igual que la de cada archivo (raizDelRepo)
  const raizDe = (p) => R.nearestGitFolder(p, { real: false });
  const raiz = raizDe(repo);
  const deLaStory = storyPath ? raizDe(storyPath) : null;
  const otroRepo = deLaStory && !(raiz && (mismo(raiz, deLaStory) || (!opts.asDeclared && R.sameRepo(raiz, deLaStory))));
  if (otroRepo) sumar(deLaStory);
  const deLaCorrida = raiz && !mismo(raiz, repo) ? [repo, raiz] : [repo];
  if (!opts.asDeclared) { for (const d of deLaCorrida) companionRoots(d, storyPath, opts).forEach(sumar); return out; }
  for (const f of otroRepo ? [...deLaCorrida, deLaStory] : deLaCorrida) {
    const cfg = parseEvidenceConfig(f);
    if (typeof opts.onMissing === 'function') for (const m of cfg.missing) opts.onMissing(m, f);
    cfg.roots.forEach(sumar);
  }
  return out;
}

// el nombre de una carpeta como lo compara el disco (en Windows y en Mac sin mayúsculas): `front/x` nombra al hermano `Front`
const sinMayusculas = (s) => R.pathKey(String(s));

/**
 * Los hermanos que la historia toca, de `roots`: un `Set` de rutas reales, o null si no hay con qué elegir (la historia
 * no se puede leer o no declara ningún archivo). Un hermano está tocado si:
 *   · la historia declara un archivo en él (`files_to_create`, `files_to_modify` o `files_to_delete`): donde el archivo
 *     existe (como `companionTargets`); si no existe todavía (o ya no), por el nombre del hermano adelante (`<hermano>/x`,
 *     `../<hermano>/x`) o por `(<repo>) x`, con `<repo>` como lo resuelve `resolveRepoRef`;
 *   · o tiene cambios propios (`conCambiosPropios`): un hermano que la corrida cambió sin declararlo también se sella y se
 *     mira, porque su código no puede quedar sin revisar.
 */
function hermanosDeLaStory(repo, storyPath, roots) {
  let contenido;
  try { contenido = fs.readFileSync(storyPath, 'utf8'); } catch (_) { return null; }
  const ts = require('./test-scope.js');
  const declarados = [...ts.parseDeclaredFiles(contenido), ...ts.parseFilesToDelete(contenido)];
  if (!declarados.length) return null;
  const out = new Set();
  const porNombre = new Map(roots.map((c) => [sinMayusculas(label(c)), real(c)]));
  for (const decl of declarados) {
    const r = resolveDeclared(decl, repo, roots);
    if (r.where === 'companion') { out.add(real(r.root)); continue; }
    const conRepo = parseRepoPrefixed(decl);
    if (conRepo) {
      const { root } = resolveRepoRef(conRepo.ref, repo, roots);
      const raiz = root ? roots.find((c) => real(c) === real(root)) : null;
      if (raiz) { out.add(real(raiz)); continue; }
      const nombre = porNombre.get(sinMayusculas(path.basename(conRepo.ref)));
      if (nombre) out.add(nombre);
      continue;
    }
    const d = R.slashPath(String(decl)).replace(/^(\.\.?\/)+/, '');
    const primero = sinMayusculas(d.split('/')[0]);
    if (porNombre.has(primero)) out.add(porNombre.get(primero));
    // `../<carpeta>/<hermano declarado como subcarpeta>/x`: adentro de la raíz del hermano o de su carpeta declarada
    const abs = path.resolve(repo, R.slashPath(String(decl)));
    for (const c of roots) {
      const decl0 = DECLARADO.get(real(c));
      if (adentro(abs, c) || (decl0 && adentro(abs, decl0))) out.add(real(c));
    }
  }
  for (const c of roots) if (!out.has(real(c)) && conCambiosPropios(c)) out.add(real(c));
  return out;
}

/**
 * ¿El repo hermano tiene cambios propios? Sin commitear, o commits que su rama principal (la de `origin/HEAD`,
 * `origin/main`, `origin/master`, `main` o `master`, la primera que exista) no tiene. Sin ninguna rama principal no hay
 * contra qué medir, y cuenta como cambiado (se sella de más, nunca de menos). Una carpeta que no es un repo git, no.
 */
function conCambiosPropios(dir) {
  const correr = (args) => spawnSync('git', ['-C', dir, ...args], { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000, env: entornoDeGit() });
  const estado = correr(['status', '--porcelain']);
  if (estado.error || estado.status !== 0) return false;
  if (String(estado.stdout || '').trim()) return true;
  const cabeza = correr(['symbolic-ref', '-q', 'refs/remotes/origin/HEAD']);
  const candidatas = [cabeza.status === 0 ? String(cabeza.stdout || '').trim() : null,
    'refs/remotes/origin/main', 'refs/remotes/origin/master', 'refs/heads/main', 'refs/heads/master'].filter(Boolean);
  const principal = candidatas.find((ref) => correr(['show-ref', '--verify', '--quiet', ref]).status === 0);
  if (!principal) return true;
  const r = correr(['rev-list', '--count', `${principal}..HEAD`]);
  return r.error || r.status !== 0 ? true : Number(String(r.stdout || '').trim()) > 0;
}

/**
 * Los hermanos que la historia toca (`hermanosDeLaStory`), de los que da `companionRoots`. Es lo que miran los pasos que
 * sólo trabajan sobre el código de la historia: el congelado del pase y de los revisores, y dep-gate. La evidencia y el
 * portón de pruebas siguen con `companionRoots` y `companionTargets`. Sin historia, o si no hay con qué elegir, todos.
 */
function touchedRoots(repo, storyPath, opts) {
  const todos = companionRoots(repo, storyPath, opts);
  if (!storyPath || !todos.length) return todos;
  const tocados = hermanosDeLaStory(repo, storyPath, todos);
  return tocados ? todos.filter((r) => tocados.has(real(r))) : todos;
}

/**
 * La rama en que está un repo, o null (cabeza suelta, o git que no contesta). Con la cabeza suelta, la rama de la
 * corrida que dejó anotada quien armó el clon (`RAMA_DE_LA_CORRIDA`, la escribe cloneWithDisk de lib/private-tree.js):
 * sin ella, una copia en un commit suelto no tiene rama. Se recuerda por carpeta y huella (lib/git-stamp.js): varios
 * lugares de un mismo comando preguntan por los mismos hermanos. Un fallo no se recuerda.
 */
const RAMA_DE_LA_CORRIDA = 'tycon.runBranch';
const RAMAS = new Map();
function ramaDe(dir) {
  if (!dir) return null;
  return require('./git-stamp.js').memo(RAMAS, dir, 'rama', () => {
    const r = spawnSync('git', ['-C', dir, 'symbolic-ref', '-q', '--short', 'HEAD'], { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000, env: entornoDeGit() });
    // salida 1 con -q = cabeza suelta; cualquier otra cosa es git que no contestó, y se dice
    if (r.error || (r.status !== 0 && r.status !== 1)) {
      avisar(`no pude leer la rama de ${dir} (${(r.error && (r.error.code || r.error.message)) || String(r.stderr || '').trim().split('\n')[0] || `git salió ${r.status}`}): los repos hermanos se leen como están declarados`);
      return { valor: null, recordar: false };
    }
    if (r.status === 0) return { valor: String(r.stdout || '').trim() || null, recordar: true };
    const anotada = spawnSync('git', ['-C', dir, 'config', '--local', '--get', RAMA_DE_LA_CORRIDA], { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 15000, env: entornoDeGit() });
    return { valor: (!anotada.error && anotada.status === 0 && String(anotada.stdout || '').trim()) || null, recordar: true };
  });
}

/**
 * Si otra sesión viva trabaja en `ruta`, en una frase; null si no. El criterio es el de scripts/lib/live-sessions.js (su
 * transcripción, sus subagentes o su corrida abierta), sin contar la propia. Lo que no se puede mirar también se dice:
 * sin esa lib (las skills instaladas aparte del arnés) o sin poder leer las transcripciones, no se elige a ciegas.
 */
function otraSesionEn(ruta) {
  let live;
  try { live = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'live-sessions.js')); } catch (_) {
    return 'no pude ver si otra sesión trabaja ahí (las skills están instaladas aparte del arnés)';
  }
  let r;
  try { r = live.others({ root: ruta, selfSessionId: live.selfFromEnv() }); } catch (e) { return `no pude ver si otra sesión trabaja ahí (${e.message})`; }
  if (r.sessions.length) return `ahí trabaja otra sesión (${String(r.sessions[0].id).slice(0, 8)}: ${r.sessions[0].why})`;
  if (!r.seen.transcripts || !r.seen.markers) return `no pude ver si otra sesión trabaja ahí (${r.problems[0] || 'no pude leer las transcripciones'})`;
  return null;
}
/** Olvida las ramas recordadas (para las pruebas: la huella ya cubre un repo que cambia). */
function limpiarRamas() { RAMAS.clear(); }

// Cada aviso, una vez por proceso: varios lugares de un mismo comando preguntan por los mismos hermanos.
const AVISADOS = new Set();
// Mientras `companionRoots` resuelve los hermanos de una historia, el aviso de cada uno espera a saber si la historia lo
// toca (`hermanosDeLaStory`): el de un hermano declarado que la historia no toca no se dice.
let CAPTURA = null;
let HERMANO_ACTUAL = null;
function avisar(texto) {
  if (CAPTURA) { CAPTURA.push({ texto, de: HERMANO_ACTUAL }); return; }
  if (AVISADOS.has(texto)) return;
  AVISADOS.add(texto);
  process.stderr.write(`[hermanos] ⚠️  ${texto}\n`);
}

/**
 * El número de la story (`1.4`, `CA-3`), o null: sin story legible, o sin número. El campo `story:` manda; sin él, el
 * número del nombre del archivo (`story-1-4-x.md`, `1.4-x.md` → `1.4`). Un nombre sin número no se busca en las ramas.
 */
function numeroDeLaStory(storyPath) {
  if (!storyPath) return null;
  let fm;
  try { fm = (fs.readFileSync(storyPath, 'utf8').match(/^﻿?---\r?\n([\s\S]*?)\r?\n---/) || [])[1] || ''; } catch { return null; }
  const campo = fm.match(/^story:\s*["']?([A-Za-z0-9][\w.-]*)/m);
  if (campo) return /\d/.test(campo[1]) ? campo[1] : null;
  const nombre = path.basename(storyPath, '.md').match(/^(?:story[-_])?(\d+(?:[.-]\d+)+)(?:$|[-_])/i);
  return nombre ? nombre[1].replace(/-/g, '.') : null;
}

/**
 * ¿La rama nombra a la story? Las partes del número, con `.`, `-` o `_` indistintos entre ellas y sin distinguir
 * mayúsculas (`1.4` en `feature/<nombre>-1-4-<nombre>`, `CA-3` en `feature/<nombre>-ca-3`), como palabra entera y no como parte de un
 * número más largo: `1.4` no es `11-4`, `1-45`, `1.4.2` ni `2-1-4`.
 */
function ramaNombraLaStory(rama, numero) {
  if (!rama || !numero || !/\d/.test(numero)) return false;
  const partes = String(numero).toLowerCase().split(/[._-]+/).filter(Boolean)
    .map((p) => p.replace(/[^a-z0-9]/g, ''));
  if (!partes.length || partes.some((p) => !p)) return false;
  const re = new RegExp(`(?:^|[^a-z0-9])${partes.join('[._-]')}(?=$|[^a-z0-9])`, 'g');
  const r = String(rama).toLowerCase();
  for (let m = re.exec(r); m; m = re.exec(r)) {
    const desde = m.index + (/^[a-z0-9]/.test(m[0]) ? 0 : 1);
    const hasta = m.index + m[0].length;
    if (/\d[._-]$/.test(r.slice(0, desde)) || /^[._-]\d/.test(r.slice(hasta))) continue;
    return true;
  }
  return false;
}

// La carpeta de un worktree → la ruta con que la declara `.tycon/advisors.yaml` (su `label` es el nombre de ésa, y las
// rutas `../<hermano>/x` de la story se resuelven contra ella).
const DECLARADO = new Map();

/**
 * El hermano declarado, o su worktree en la rama de la story. Desde el worktree de una story, `../<hermano>` es el
 * checkout compartido (en `main`), no el código que la story cambió: el portón probaba otra cosa.
 * Primero, el worktree de la rama de mismo nombre. Si no hay, el ÚNICO worktree en disco cuya rama nombra la story
 * (`numero`): las ramas de las specs y del código suelen llamarse distinto (`docs/…-1-4-impl` y `feat/…-1-4-…`). Con dos
 * o más candidatos no se adivina: el mismo número se repite entre carpetas de specs de un producto. Toda elección que
 * no sea la de mismo nombre se dice en una línea, y también la caída al declarado cuando está en otra rama.
 * El número no elige una copia donde trabaja otra sesión viva (otraSesionEn): es de otra corrida, y el portón pisaba
 * sus informes. Con la cabeza suelta no se adivina: sin la rama de la corrida (ramaDe) no hay con qué atar la copia a
 * esta corrida, y se usa el declarado, dicho si había una copia que nombraba la story. El clon del árbol armado sí la
 * lleva (lib/private-tree.js cloneWithDisk).
 */
function enLaMismaRama(declarado, rama, numero) {
  if (!rama && !numero) return declarado;
  const deLaStory = rama ? `la rama ${rama}` : `la story ${numero}`;
  // Un declarado que no es un repo git no tiene ramas ni worktrees: se usa tal cual y se dice una vez, con el motivo
  // exacto (suele ser una ruta mal declarada). Cualquier otra falla de git (un .git roto) sigue al aviso de abajo.
  const env = entornoDeGit();
  const repo = spawnSync('git', ['-C', declarado, 'rev-parse', '--git-dir'], { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000, env });
  if (!repo.error && repo.status !== 0 && /not a git repository/i.test(String(repo.stderr || ''))) {
    avisar(`no pude listar los worktrees de ${declarado}: no es un repo git, uso la carpeta tal cual (¿la ruta de companion_repos está bien declarada?)`);
    return declarado;
  }
  const r = spawnSync('git', ['-C', declarado, 'worktree', 'list', '--porcelain'], { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000, env });
  if (r.error || r.status !== 0) {
    avisar(`no pude listar los worktrees de ${declarado} (${(r.error && (r.error.code || r.error.message)) || String(r.stderr || '').trim().split('\n')[0] || `git salió ${r.status}`}): uso el declarado, que puede no ser el código de ${deLaStory}`);
    return declarado;
  }
  // Un hermano declarado como subcarpeta de su repo es esa subcarpeta también en el worktree.
  const top = spawnSync('git', ['-C', declarado, 'rev-parse', '--show-toplevel'], { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000, env });
  if (top.error || top.status !== 0) {
    avisar(`no pude leer la raíz git de ${declarado} (${(top.error && (top.error.code || top.error.message)) || String(top.stderr || '').trim().split('\n')[0] || `git salió ${top.status}`}): uso el declarado, que puede no ser el código de ${deLaStory}`);
    return declarado;
  }
  const raiz = real(String(top.stdout || '').trim());
  const sub = path.relative(raiz, declarado);
  const elegir = (ruta) => {
    const wt = real(path.join(ruta, sub));
    if (wt !== declarado) DECLARADO.set(wt, declarado);
    return wt;
  };
  const worktrees = String(r.stdout || '').split(/\n\s*\n/).map((bloque) => ({
    ruta: (bloque.match(/^worktree (.+)$/m) || [])[1],
    rama: (bloque.match(/^branch refs\/heads\/(.+)$/m) || [])[1],
  })).filter((w) => w.ruta && esDir(path.join(w.ruta, sub)));
  const nombre = path.basename(declarado);
  let mismoNombre = rama && worktrees.find((w) => w.rama === rama);
  // `main` no nombra a ninguna historia: el worktree en `main` suele ser el checkout compartido. Se elige por el nombre
  // sólo si está al día con su `origin/main` local y limpio; si no, como si la rama no tuviera nombre
  if (mismoNombre && rama === 'main' && !mainAlDia(mismoNombre.ruta)) {
    avisar(`${nombre}: el worktree en main ${real(mismoNombre.ruta)} no está al día con origin/main o tiene cambios: no lo elijo por el nombre de la rama`);
    mismoNombre = null;
  }
  if (mismoNombre) return rama === 'main' ? elegir(mismoNombre.ruta) : alDiaOVieja(mismoNombre, worktrees, nombre, elegir, null);
  // la copia donde editó la corrida de esta sesión va antes que el número: con varias copias que nombran la historia
  // (una por tanda, cada una con su corrida) el número no elige, y la suya puede estar en una rama que no la nombra
  const deLaSesion = rama ? copiaDeLaSesion(worktrees, raiz, numero, rama) : null;
  if (deLaSesion) {
    return alDiaOVieja(deLaSesion, worktrees, nombre, elegir,
      (wt) => `${nombre} se lee del worktree ${wt} (rama ${deLaSesion.rama}): es donde editó la corrida de esta sesión`);
  }
  // un número con el prefijo de su producto (`BCRA-1.1`) cuya rama nombra sólo el número (`feature/1-1-…`): si ninguna lo
  // nombra entero, se busca sin el prefijo, con la misma regla de un único candidato
  let candidatos = worktrees.filter((w) => ramaNombraLaStory(w.rama, numero));
  const prefijo = !candidatos.length && /^([a-z]+)[._-](?=\d)/i.exec(String(numero || ''));
  if (prefijo) {
    const sinPrefijo = String(numero).slice(prefijo[0].length);
    candidatos = worktrees.filter((w) => ramaNombraLaStory(w.rama, sinPrefijo));
    if (candidatos.length) numero = `${sinPrefijo} (sin el prefijo ${prefijo[1]})`;
  }
  if (!rama) {
    if (candidatos.length) avisar(`${nombre}: la story ${numero} corre en un commit suelto, sin la rama de la corrida: no elijo por su número (${candidatos.map((w) => `${real(w.ruta)} en ${w.rama}`).join(' · ')}), uso el declarado ${declarado}`);
    return declarado;
  }
  const otra = candidatos.length === 1 ? otraSesionEn(candidatos[0].ruta) : null;
  if (otra) {
    avisar(`${nombre}: el worktree ${real(candidatos[0].ruta)} (rama ${candidatos[0].rama}) nombra la story ${numero}, pero ${otra}: no lo elijo, uso el declarado ${declarado}`);
    return declarado;
  }
  if (candidatos.length === 1) {
    return alDiaOVieja(candidatos[0], worktrees, nombre, elegir,
      (wt) => `${nombre} se lee del worktree ${wt} (rama ${candidatos[0].rama}): es el único cuya rama nombra la story ${numero}`);
  }
  if (candidatos.length > 1) {
    avisar(`${nombre}: ${candidatos.length} worktrees nombran la story ${numero} (${candidatos.map((w) => `${real(w.ruta)} en ${w.rama}`).join(' · ')}): no elijo, uso el declarado ${declarado}`);
    return declarado;
  }
  const propio = worktrees.find((w) => real(w.ruta) === raiz);
  if (rama && propio && propio.rama && propio.rama !== rama) {
    avisar(`${nombre} se lee del checkout principal ${declarado}, que está en la rama ${propio.rama} (la story está en ${rama}): si el código de la story está en otro worktree, que su rama nombre la story`);
  }
  return declarado;
}

/**
 * El worktree de `worktrees` donde editó la corrida de esta sesión, o null. Vale sólo con el marcador de esta sesión, de
 * la historia `numero` y de la corrida por la que se pregunta: su repo está en `rama`, la de la corrida. Si se pregunta
 * por la corrida de otra sesión (otra copia, otra rama) o por otro producto, el marcador no elige. Y sólo si sus archivos
 * tocados (`fileEvents` y `filesTouched`) caen en UNA copia con rama que no es el checkout principal (`raiz`). Con dos
 * o más copias, o con ninguna, se sigue eligiendo por la rama. Es lo que ata una copia a esta corrida cuando el número
 * no alcanza: el congelado del pase, la matriz y el portón eligen la misma.
 */
function copiaDeLaSesion(worktrees, raiz, numero, rama) {
  // `main` no es la rama de ninguna corrida: dos sesiones con la historia en el clon compartido la tienen las dos
  if (!numero || !rama || rama === 'main') return null;
  let m = null;
  try {
    const sid = require('./session-id.js').sessionIdFileKey();
    m = sid === '_nosession' ? null : require('./repo-attrib.js').readMarkerFile(sid);
  } catch (_) { return null; }
  if (!m || typeof m.repoPath !== 'string' || !m.repoPath) return null;
  const suya = typeof m.storyPath === 'string' && m.storyPath ? numeroDeLaStory(path.resolve(m.repoPath, m.storyPath)) : null;
  if (![String(m.storyId), suya].includes(String(numero))) return null;
  const deLaHistoria = typeof m.storyPath === 'string' && m.storyPath ? path.dirname(path.resolve(m.repoPath, m.storyPath)) : null;
  if (![m.repoPath, deLaHistoria].some((d) => d && esDir(d) && ramaDe(d) === rama)) return null;
  const tocadas = new Set([
    ...(Array.isArray(m.fileEvents) ? m.fileEvents.map((e) => e && e.path) : []),
    ...(Array.isArray(m.filesTouched) ? m.filesTouched : []),
  ].filter((p) => typeof p === 'string' && p).map((p) => real(path.resolve(m.repoPath, p))));
  const copias = worktrees.map((w) => ({ w, dir: real(w.ruta) })).filter((x) => x.dir !== raiz);
  const donde = new Set();
  for (const p of tocadas) {
    // la copia más honda que la contiene: una copia puede vivir adentro de la carpeta de otra
    let mejor = null;
    for (const x of copias) if (R.isInside(p, x.dir) && (!mejor || x.dir.length > mejor.dir.length)) mejor = x;
    if (mejor) donde.add(mejor);
  }
  // una copia con la cabeza suelta no es la de una corrida: no se elige
  const unica = donde.size === 1 ? [...donde][0].w : null;
  return unica && unica.rama ? unica : null;
}

/**
 * El worktree elegido por la rama de la story, salvo que esa rama ya haya entrado entera a `main` y quedado atrás: un
 * portón que mide contra ella da rojos ya arreglados en `main`. Entonces, si hay un worktree en `main` al día
 * (`mainAlDia`), se usa ése y se dice. Una rama atrás con commits que `main` no tiene es el código de la story sin
 * mergear: se usa igual, y se dice cuánto está atrás. `porNumero(wt)` es el aviso de la elección por número, o null.
 */
function alDiaOVieja(w, worktrees, nombre, elegir, porNumero) {
  const d = atrasDeMain(w.ruta);
  if (d && d.atras > 0 && d.propios === 0 && d.limpio) {
    const alDia = worktrees.find((x) => x.rama === 'main' && mainAlDia(x.ruta));
    if (alDia) {
      const wt = elegir(alDia.ruta);
      avisar(`${nombre}: la rama ${w.rama} ya entró a main y está atrás de origin/main (${d.atras} commits): uso ${wt}, al día con main`);
      return wt;
    }
  }
  const wt = elegir(w.ruta);
  if (porNumero) avisar(porNumero(wt));
  if (!d) avisar(`${nombre}: no pude medir si la rama ${w.rama} está atrás de main: la uso igual`);
  else if (d.atras > 0) avisar(`${nombre} está ${d.atras} commits atrás de main (rama ${w.rama}, en ${wt}): un rojo puede ser algo ya arreglado`);
  return wt;
}

/**
 * El hermano declarado visto desde la copia donde corre la ejecución (`codeRepo`, la del marcador): si `codeRepo` es de
 * ese mismo repo (la misma carpeta de git compartida), la copia, con la subcarpeta si el hermano se declara como
 * subcarpeta. Ahí está el código de la historia, aunque el checkout compartido esté en `main` y al día.
 * Sólo si tiene trabajo propio (`conCambiosPropios`): en una copia vieja todos los archivos son anteriores a la
 * evidencia, y la que ya venció en `main` volvería a contar. Es la misma regla de alDiaOVieja: una rama que ya entró a
 * `main` no se usa. Una rama que entró con squash conserva commits propios y pasa: por eso `atras`, para decirlo.
 * Devuelve `{ copia, atras }`; `{ motivo }` si es de este hermano y no se usa; `null` si es de otro repo o git no
 * contestó. Sin copia se elige por la rama (enLaMismaRama).
 */
function copiaDeLaEjecucion(declarado, codeRepo) {
  const a = gitDe(declarado);
  const b = a && gitDe(codeRepo);
  if (!b || a.comun !== b.comun) return null;
  const copia = real(path.join(b.raiz, path.relative(a.raiz, real(declarado))));
  if (!esDir(copia)) return { motivo: `no tiene la carpeta ${path.relative(a.raiz, real(declarado))}` };
  if (!conCambiosPropios(b.raiz)) return { motivo: 'no tiene trabajo propio' };
  if (copia !== real(declarado)) DECLARADO.set(copia, real(declarado));
  const d = atrasDeMain(b.raiz);
  return { copia, atras: d ? d.atras : null };
}

/** `{ comun, raiz }`: la carpeta de git compartida por un repo y sus copias, y la raíz de `dir`. `null` si no es un repo. */
function gitDe(dir) {
  const g = R.gitIdentity(dir);
  return g ? { comun: g.common, raiz: g.root } : null;
}

/**
 * La copia de un hermano que no es el de `codeRepo`: con `codeRepo` en `<Repo>--wt-<s>` (las que arma
 * scripts/tools/tycon-worktree.sh), la carpeta `<Hermano>--wt-<s>` al lado del hermano, si es la raíz de una copia de
 * verdad y tiene trabajo propio (copiaDeLaEjecucion). `null` si no hay: se elige por la rama.
 */
function copiaDelMismoSufijo(declarado, codeRepo) {
  const SUFIJO = /--wt-[A-Za-z0-9._-]+$/;
  const suya = gitDe(codeRepo);
  const sufijo = suya && SUFIJO.exec(path.basename(suya.raiz));
  const base = sufijo && gitDe(declarado);
  if (!base || base.comun === suya.comun) return null;
  const candidata = path.join(path.dirname(base.raiz), `${path.basename(base.raiz).replace(SUFIJO, '')}${sufijo[0]}`);
  // una carpeta suelta adentro de otro repo no es una copia
  if (!esDir(candidata) || (gitDe(candidata) || {}).raiz !== real(candidata)) return null;
  const r = copiaDeLaEjecucion(declarado, candidata);
  return r && r.copia ? r : null;
}

/**
 * Las copias donde corre la ejecución, sobre las ya elegidas por la rama: `{ elegidas, avisos }`, en el orden de
 * `declarados`. El hermano de `codeRepo` se lee en esa copia; los demás, en la suya del mismo sufijo, salvo que la rama ya
 * haya elegido otra o que el declarado esté en la rama de la historia. La usan la matriz y el ancla de la evidencia: si
 * eligieran distinto, la evidencia se compararía contra un commit que no se probó.
 */
function enLaEjecucion(declarados, elegidas, codeRepo, { rama = null, numero = null } = {}) {
  const avisos = [];
  if (!codeRepo || !declarados.length) return { elegidas, avisos };
  const pedida = path.resolve(codeRepo);
  if (!esDir(pedida)) return { elegidas, avisos: [`La copia de la ejecución ${pedida} no está en disco: cada hermano se elige por la rama.`] };
  const enSuRama = (d) => { const suya = ramaDe(d); return Boolean(suya && suya !== 'main' && (suya === rama || ramaNombraLaStory(suya, numero))); };
  const nuevas = declarados.map((declarado, i) => {
    const d = real(declarado);
    const elegida = elegidas[i] || d;
    let r = copiaDeLaEjecucion(d, pedida);
    if (!r && elegida === d && !enSuRama(d)) r = copiaDelMismoSufijo(d, pedida);
    if (r && r.motivo && real(pedida) !== elegida) avisos.push(`La copia de la ejecución ${pedida} ${r.motivo}: ${label(d)} se lee de ${elegida}.`);
    if (!r || !r.copia || r.copia === elegida) return elegida;
    avisos.push(`${label(d)} se lee de la copia de la ejecución ${r.copia}${r.atras > 0 ? `, ${r.atras} commits atrás de main` : ''}.`);
    return r.copia;
  });
  return { elegidas: nuevas, avisos };
}

/**
 * La copia del repo de la historia donde se trabaja en ella, cuando la historia se lee del clon compartido, en `main`
 * (ahí no se la toca hasta el pedido): la de la ejecución (`codeRepo`), si es de ese mismo repo; si no, el único worktree
 * cuya rama nombra la historia (`numero`) y que la trae en la misma ruta. Las dos, sólo con trabajo propio, y sólo si la
 * historia es la misma que se lee acá (`mismaHistoria`, de lib/same-story.js): con un criterio o un archivo de más en la
 * copia, se mediría un texto con la evidencia de otro. `{ copia, atras }`; `{ distinta }`, la ruta de la historia en la
 * copia, si no es la misma; `{ varias }` con más de una candidata: no se adivina; null si no hay, o sin con qué comparar.
 * Una sesión viva en ella no la descarta: acá sólo se lee, y la evidencia nombra a la historia.
 * La comparación la trae quien llama: este archivo lo carga el sitio, y la lectura de historias arrastra media caja de
 * herramientas que la imagen del sitio no lleva.
 */
function copiaDeLaHistoria(repo, storyPath, { codeRepo = null, numero = null, mismaHistoria = null } = {}) {
  const propio = real(repo);
  if (typeof mismaHistoria !== 'function' || ramaDe(propio) !== 'main') return null;
  const rel = path.relative(propio, real(storyPath));
  const siEsLaMisma = (c) => (mismaHistoria(storyPath, path.join(c.copia, rel)) ? { ...c, historia: path.join(c.copia, rel) } : { distinta: path.join(c.copia, rel) });
  const deLaCorrida = codeRepo && esDir(codeRepo) ? copiaDeLaEjecucion(propio, path.resolve(codeRepo)) : null;
  if (deLaCorrida && deLaCorrida.copia && deLaCorrida.copia !== propio) return siEsLaMisma(deLaCorrida);
  if (!numero) return null;
  const r = spawnSync('git', ['-C', propio, 'worktree', 'list', '--porcelain'], { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000, env: entornoDeGit() });
  if (r.error || r.status !== 0) return null;
  const candidatas = String(r.stdout || '').split(/\n\s*\n/).map((b) => ({
    ruta: (b.match(/^worktree (.+)$/m) || [])[1],
    rama: (b.match(/^branch refs\/heads\/(.+)$/m) || [])[1],
  })).filter((w) => w.ruta && w.rama && esDir(w.ruta) && real(w.ruta) !== propio && ramaNombraLaStory(w.rama, numero)
    && numeroDeLaStory(path.join(w.ruta, rel)) === numero)
    .map((w) => copiaDeLaEjecucion(propio, w.ruta)).filter((c) => c && c.copia);
  if (candidatas.length > 1) return { varias: candidatas.map((c) => c.copia) };
  return candidatas.length ? siEsLaMisma(candidatas[0]) : null;
}

/** El checkout principal del repo de `dir` (la carpeta que tiene `.git`), o null: sin repo, o con un repo sin carpeta. */
function checkoutPrincipal(dir) {
  const g = gitDe(dir);
  return g && path.basename(g.comun) === '.git' ? path.dirname(g.comun) : null;
}

/**
 * El repo del código que anota el marcador de esta sesión, si es de esta historia: el mismo número, y la historia vive en
 * el repo de la evidencia (o la evidencia, en el del código). Sin marcador, o con el de otra historia, null.
 */
function repoDeLaEjecucion(repo, historia) {
  const sid = require('./session-id.js').sessionIdFileKey();
  const m = sid === '_nosession' ? null : require('./repo-attrib.js').readMarkerFile(sid);
  if (!m || typeof m.repoPath !== 'string' || typeof m.storyPath !== 'string') return null;
  const storyPath = path.resolve(m.repoPath, m.storyPath);
  const pedido = /\.md$/.test(historia || '') ? numeroDeLaStory(historia) : String(historia || '').split('__').pop();
  if (!pedido || ![String(m.storyId), numeroDeLaStory(storyPath)].includes(pedido)) return null;
  const aca = gitDe(repo);
  const suyos = [path.dirname(storyPath), m.repoPath].map(gitDe);
  return aca && suyos.some((g) => g && g.comun === aca.comun) ? m.repoPath : null;
}

/**
 * Cuánto está `dir` atrás de su `origin/main` local, cuántos commits tiene que `main` no tiene y si está sin cambios:
 * `{ atras, propios, limpio }`, con lo que trajo el último `fetch` (no sale a la red). Sin `origin/main` no hay contra
 * qué medir: `atras` y `propios` en 0. Git que no contesta, null.
 */
function atrasDeMain(dir) {
  const env = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'clean-git-env.js')).sinGitDelPadre();
  const correr = (args) => spawnSync('git', ['-C', dir, ...args], { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000, env });
  const estado = correr(['status', '--porcelain']);
  if (estado.error || estado.status !== 0) return null;
  const limpio = !String(estado.stdout || '').trim();
  const conOrigen = correr(['show-ref', '--verify', '--quiet', 'refs/remotes/origin/main']);
  if (!conOrigen.error && conOrigen.status === 1) return { atras: 0, propios: 0, limpio };
  if (conOrigen.error || conOrigen.status !== 0) return null;
  const r = correr(['rev-list', '--left-right', '--count', 'refs/remotes/origin/main...HEAD']);
  const m = !r.error && r.status === 0 ? /^(\d+)\s+(\d+)\s*$/.exec(String(r.stdout || '')) : null;
  return m ? { atras: Number(m[1]), propios: Number(m[2]), limpio } : null;
}

/**
 * ¿El checkout en `dir` está en el mismo commit que su `origin/main` local y sin cambios? Sin `fetch`: la elección no
 * sale a la red. Un repo sin `origin/main` (local, sin nada contra qué comparar) es «sí», como antes. Cualquier otra falla
 * de git es «no».
 */
function mainAlDia(dir) {
  // sin las variables de git del proceso: dentro de un gancho del commit, `GIT_INDEX_FILE` es el índice de otro repo
  const env = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'clean-git-env.js')).sinGitDelPadre();
  const correr = (args) => spawnSync('git', ['-C', dir, ...args], { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000, env });
  const conOrigen = correr(['show-ref', '--verify', '--quiet', 'refs/remotes/origin/main']);
  // `show-ref --verify --quiet` sale 1 si la referencia no está; otra salida es git que no contestó
  if (!conOrigen.error && conOrigen.status === 1) return true;
  if (conOrigen.error || conOrigen.status !== 0) return false;
  const commits = correr(['rev-parse', 'HEAD', 'refs/remotes/origin/main']);
  if (commits.error || commits.status !== 0) return false;
  const [head, origen] = String(commits.stdout || '').trim().split('\n');
  if (!head || head !== origen) return false;
  const estado = correr(['status', '--porcelain']);
  return !estado.error && estado.status === 0 && !String(estado.stdout || '').trim();
}

/**
 * ¿Su `origin/main` local cambió el archivo `abs` en commits que el checkout donde está no tiene? Sin `fetch`.
 * `{ commit }` con el más nuevo de esos commits, `{ commit: null }` si no (o sin `origin/main`: nada contra qué comparar),
 * `{ error }` si git no contestó: no se sabe si la copia es vieja.
 */
function mainCambioDespues(abs) {
  const env = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'clean-git-env.js')).sinGitDelPadre();
  const dir = path.dirname(abs);
  const correr = (args) => spawnSync('git', ['-C', dir, ...args], { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000, env });
  const conOrigen = correr(['show-ref', '--verify', '--quiet', 'refs/remotes/origin/main']);
  if (!conOrigen.error && conOrigen.status === 1) return { commit: null };
  const motivo = (r) => (r.error && (r.error.code || r.error.message)) || String(r.stderr || '').trim().split('\n')[0] || `git salió ${r.status}`;
  if (conOrigen.error || conOrigen.status !== 0) return { error: motivo(conOrigen) };
  // `:(literal)`: un nombre con `[ ] * ?` (una ruta `[id].tsx`) es ese archivo, no un comodín que nombra otros
  const r = correr(['log', '-1', '--format=%h', 'HEAD..refs/remotes/origin/main', '--', `:(literal)${path.basename(abs)}`]);
  if (r.error || r.status !== 0) return { error: motivo(r) };
  return { commit: String(r.stdout || '').trim() || null };
}

/** La raíz git que contiene un archivo o carpeta (la carpeta con `.git`), o null. */
function gitRootOf(p) {
  const r = R.nearestGitFolder(p, { real: false, levels: 12 });
  return r ? real(r) : null;
}

/** Cómo se nombra un repo hermano para una persona y para el paso «Pase adversarial»: el nombre de su carpeta. */
function label(root) { const r = real(root); return path.basename(DECLARADO.get(r) || r); }

/**
 * A qué repo pertenece un archivo de `--files` (relativo a `--repo`, o absoluto): `{ root, rel, abs, propio }`.
 * `propio`: el archivo cae dentro de la raíz git de `--repo` (aunque `--repo` sea una subcarpeta). Fuera de ella, la
 * raíz es la del repo git que lo contiene; sin ninguno, `root: null`.
 */
function ownerOf(file, repo) {
  return R.ownerOf(file, repo);
}

/** Agrupa una lista de archivos por repo dueño, el de `--repo` primero. `[{ root, propio, files: [{rel, abs, original}] }]`. */
function groupByRepo(files, repo) {
  const grupos = new Map();
  for (const f of files || []) {
    const o = ownerOf(f, repo);
    const k = o.root || '(sin repo git)';
    if (!grupos.has(k)) grupos.set(k, { root: o.root, propio: o.propio, files: [] });
    grupos.get(k).files.push({ rel: o.rel, abs: o.abs, original: f });
  }
  return [...grupos.values()].sort((a, b) => Number(b.propio) - Number(a.propio));
}

/**
 * Dónde vive una ruta que la story declara: en el repo, o en un hermano escrita relativa a él, con `<nombre>/` o
 * `../<nombre>/` adelante. `{ where: 'repo'|'companion'|null, root, rel }`. Sólo se cuenta lo que EXISTE: una ruta que
 * no está en ningún lado sigue siendo del repo (el cruce de cobertura la lista como «declarada que no existe»).
 */
function resolveDeclared(decl, repo, companions) {
  const d = R.slashPath(String(decl || '')).replace(/^\.\//, '').trim();
  if (!d) return { where: null, root: null, rel: d };
  // Del repo sólo si cae ADENTRO: `path.join(repo, '../Front/x')` sale del repo y encuentra el archivo del hermano;
  // sin esta guarda, `../<hermano>/ruta` —una forma que se promete en el contrato— se tomaría como del repo.
  const enRepo = path.join(repo, d);
  if (adentro(enRepo, repo) && esArchivo(enRepo)) return { where: 'repo', root: real(repo), rel: d };
  for (const c of companions || []) {
    const nombre = label(c);
    const candidatos = [d];
    if (d.startsWith(`${nombre}/`)) candidatos.push(d.slice(nombre.length + 1));
    const deRepo = path.resolve(repo, d);
    if (adentro(deRepo, c)) candidatos.push(path.relative(real(c), real(deRepo)).split(path.sep).join('/'));
    // Con el hermano en su worktree, `../<hermano>/x` apunta a la carpeta declarada: se traduce al worktree.
    const decl = DECLARADO.get(real(c));
    if (decl && adentro(deRepo, decl)) candidatos.push(path.relative(decl, real(deRepo)).split(path.sep).join('/'));
    for (const rel of candidatos) {
      // Adentro del hermano, como la guarda del repo: `sub/../../x` no empieza con `../` y sale de su raíz.
      const enHermano = path.join(c, rel);
      if (rel && adentro(enHermano, c) && esArchivo(enHermano)) {
        return { where: 'companion', root: real(c), rel: path.relative(real(c), real(enHermano)).split(path.sep).join('/') };
      }
    }
  }
  return { where: null, root: null, rel: d };
}

/** `(<repo>) <ruta>` → `{ ref, rest }`; cualquier otra forma → null. */
function parseRepoPrefixed(entry) {
  const m = String(entry || '').match(/^\(([^()]+)\)\s+(.+)$/);
  return m ? { ref: m[1].trim(), rest: m[2].trim() } : null;
}

/**
 * La raíz de `<repo>` en `(<repo>) <ruta>`, probando en orden: un hermano declarado con
 * ese nombre, una ruta relativa a la base (`../FrontEnd`) o absoluta, y una carpeta vecina de la base con ese nombre.
 * `{ root, tried }` — `root` es la raíz git, o null; `tried` dice qué se probó (para el mensaje de error).
 */
function resolveRepoRef(ref, base, companions) {
  const tried = [];
  const prueba = (p, como) => {
    tried.push(`${como}: ${p}`);
    if (!esDir(p)) return null;
    const r = gitRootOf(p);
    return r && mismo(r, p) ? r : null;
  };
  for (const c of companions || []) {
    if (label(c) === ref) {
      const r = prueba(c, 'hermano declarado');
      if (r) return { root: r, tried };
    }
  }
  const comoRuta = path.isAbsolute(ref) ? ref : path.resolve(base, ref);
  const r1 = prueba(comoRuta, 'ruta');
  if (r1) return { root: r1, tried };
  if (!ref.includes('/') && !ref.includes(path.sep)) {
    const r2 = prueba(path.join(path.dirname(real(base)), ref), 'carpeta vecina');
    if (r2) return { root: r2, tried };
  }
  return { root: null, tried };
}

/** El texto de la story. Una story ilegible NO es «la story no declara nada»: falla, con la ruta y el motivo. */
function leerStory(storyPath) {
  try { return fs.readFileSync(storyPath, 'utf8'); } catch (e) {
    throw new Error(`no pude leer la story ${storyPath}: ${(e && e.code) || (e && e.message) || e}`);
  }
}

/**
 * Los hermanos que la story toca, con los archivos que declara en cada uno y el alcance de pruebas deducido sobre esos
 * archivos (si el hermano tiene más de un proyecto con pruebas y se puede deducir; si no, vacío y lo decide el propio
 * test-gate del hermano). Con un solo proyecto .NET en una subcarpeta (la solución un nivel abajo), el alcance es esa
 * carpeta: sin él, el test-gate del hermano corre `dotnet test` en la raíz, donde no hay solución, y frena con 4. Un
 * proyecto de node en una subcarpeta no lo necesita: el test-gate encuentra su `package.json` solo.
 * `opts.onMissing` como en `companionRoots`; `opts.warn(texto)` para los avisos.
 */
function companionTargets(repo, storyPath, opts) {
  const ts = require('./test-scope.js');
  const contenido = leerStory(storyPath);
  const warn = (opts && opts.warn) || (() => {});
  const companions = companionRoots(repo, storyPath, opts);
  if (!companions.length) return [];
  const porRaiz = new Map();
  for (const decl of ts.parseDeclaredFiles(contenido)) {
    const r = resolveDeclared(decl, repo, companions);
    if (r.where !== 'companion') continue;
    if (!porRaiz.has(r.root)) porRaiz.set(r.root, []);
    if (!porRaiz.get(r.root).includes(r.rel)) porRaiz.get(r.root).push(r.rel);
  }
  return [...porRaiz.entries()].map(([root, files]) => {
    let scope = '';
    try {
      const candidatos = ts.discoverCandidates(root);
      const d = ts.deduceScope({ files, candidates: candidatos });
      if (d.multi && !d.ambiguous && d.scope) scope = d.scope;
      else if (candidatos.length === 1 && candidatos[0].dir !== '.' && candidatos[0].runner === 'dotnet') scope = candidatos[0].dir;
    } catch (e) {
      // Sin alcance deducido, el test-gate del hermano deduce el suyo (o frena con 4): se avisa, no se calla.
      warn(`no pude deducir el alcance de pruebas en ${label(root)} (${(e && e.message) || e}): lo decide su propio test-gate`);
    }
    return { root, scope, files };
  });
}

/** Los `files_to_create` de la story que no viven en un hermano: lo que el cruce de cobertura del repo mira. */
function declaredHere(repo, storyPath) {
  const ts = require('./test-scope.js');
  const contenido = leerStory(storyPath);
  const companions = companionRoots(repo, storyPath);
  return ts.parseFilesToCreate(contenido).filter((d) => resolveDeclared(d, repo, companions).where !== 'companion');
}

/**
 * En la corrida de UN hermano: los `files_to_create` de la story que viven en ese hermano, vistos desde el repo de la
 * story y relativos al hermano. Sin esto, el artefacto del hermano listaba como «declarados que no existen» los que la
 * story crea en el repo de la story, y no encontraba los suyos escritos con `<nombre>/`.
 */
function declaredIn(storyRepo, storyPath, companionRoot) {
  const ts = require('./test-scope.js');
  const contenido = leerStory(storyPath);
  const companions = companionRoots(storyRepo, storyPath);
  const destino = real(companionRoot);
  const out = [];
  for (const d of ts.parseFilesToCreate(contenido)) {
    const r = resolveDeclared(d, storyRepo, companions);
    if (r.where === 'companion' && r.root === destino && !out.includes(r.rel)) out.push(r.rel);
  }
  return out;
}

/**
 * Todos los archivos que la story declara (crear y modificar) que son de `targetRepo`, relativos a él. `targetRepo` es
 * el repo de la story o uno de sus hermanos. Un archivo que todavía no existe se ubica por su carpeta: es del repo
 * donde existe la carpeta que lo contiene (y, si no existe en ninguno, del repo de la story, como antes). Lo usa el
 * chequeo de mutantes: sin esto, una story que toca dos repos le pedía a cada uno las pruebas del otro y no medía en
 * ninguno.
 */
function declaredFor(storyRepo, storyPath, targetRepo) {
  const ts = require('./test-scope.js');
  const contenido = leerStory(storyPath);
  const propio = real(storyRepo);
  const objetivo = real(targetRepo);
  const comunDe = (dir) => R.gitCommonDir(dir);
  const comunObjetivo = objetivo === propio ? null : comunDe(objetivo);
  // otra copia (un worktree) del repo de la story: se mide con lo del repo de la story
  if (comunObjetivo && comunObjetivo === comunDe(propio)) return declaredFor(storyRepo, storyPath, storyRepo);
  // los hermanos que declaran el repo de la story y el medido (como el portón); el medido, si es otra copia de un
  // hermano, toma su lugar; y si no es ninguno de ellos, también cuenta: el portón lo eligió porque la story lo toca
  let companions = [...companionRoots(storyRepo, storyPath), ...(objetivo === propio ? [] : companionRoots(objetivo, storyPath))]
    .map((c) => real(c)).filter((c, i, a) => a.indexOf(c) === i && c !== propio);
  if (objetivo !== propio) {
    const i = companions.findIndex((c) => c === objetivo || (comunObjetivo && comunDe(c) === comunObjetivo));
    if (i >= 0) companions[i] = objetivo; else companions = [objetivo, ...companions];
  }
  const out = [];
  for (const d of ts.parseDeclaredFiles(contenido)) {
    let r;
    const prefijada = parseRepoPrefixed(d);
    if (prefijada) {
      // `(<repo>) <ruta>`: el repo lo dice la entrada
      const raiz = resolveRepoRef(prefijada.ref, storyRepo, companions).root;
      const rr = raiz ? real(raiz) : null;
      const deObjetivo = rr && (rr === objetivo || (comunObjetivo && comunDe(rr) === comunObjetivo));
      r = { where: rr === propio ? 'repo' : 'companion', root: deObjetivo ? objetivo : rr, rel: R.slashPath(prefijada.rest).replace(/^\.\//, '') };
    } else {
      r = resolveDeclared(d, storyRepo, companions);
      if (r.where === null) r = porCarpeta(r.rel, storyRepo, companions);
    }
    const raiz = r.where === 'companion' ? r.root : propio;
    if (raiz === objetivo && r.rel && !out.includes(r.rel)) out.push(r.rel);
  }
  return out;
}

/** Un archivo declarado que todavía no existe: del repo donde está su carpeta, con las mismas formas que resolveDeclared. */
function porCarpeta(d, repo, companions) {
  const carpetaEn = (raiz, rel) => adentro(path.join(raiz, rel), raiz) && esDir(path.dirname(path.join(raiz, rel)));
  if (carpetaEn(repo, d)) return { where: 'repo', root: real(repo), rel: d };
  for (const c of companions || []) {
    const nombre = label(c);
    const candidatos = [d];
    if (d.startsWith(`${nombre}/`)) candidatos.push(d.slice(nombre.length + 1));
    const deRepo = path.resolve(repo, d);
    if (adentro(deRepo, c)) candidatos.push(path.relative(real(c), deRepo).split(path.sep).join('/'));
    for (const rel of candidatos) if (rel && carpetaEn(c, rel)) return { where: 'companion', root: real(c), rel };
  }
  return { where: null, root: null, rel: d };
}

const TOPE_DE_HUELLAS = 50;

/**
 * El nombre de un repo, igual en su checkout principal y en sus worktrees: la carpeta que tiene `.git`. Sin rutas absolutas,
 * porque el ancla viaja con la evidencia.
 */
function nombreDelRepo(dir) {
  return R.repoName(dir);
}

// Lo que el hermano tiene sin commitear, con la huella que tendría en git; `null` si el archivo se borró. Las rutas van desde la
// raíz del repo, como las da git: un hermano declarado como subcarpeta mira sólo lo suyo.
const PREFIJO_DE_HUELLA = 'git:';
function huellasSinCommitear(raiz) {
  const top = spawnSync('git', ['-C', raiz, 'rev-parse', '--show-toplevel'], { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 15000, env: entornoDeGit() });
  if (top.error || top.status !== 0) return { motivo: 'no pude leer su raíz' };
  const repo = String(top.stdout).trim();
  const git = (...a) => spawnSync('git', ['-C', repo, ...a], { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 15000, env: entornoDeGit() });
  const estado = git('status', '--porcelain', '-z', '--no-renames', '--untracked-files=all', '--', path.relative(repo, raiz) || '.');
  if (estado.error || estado.status !== 0) return { motivo: 'no pude leer sus cambios' };
  const lineas = String(estado.stdout).split('\0').filter(Boolean);
  if (lineas.length > TOPE_DE_HUELLAS) return { motivo: `tiene más de ${TOPE_DE_HUELLAS} archivos sin commitear` };
  const huellas = {};
  for (const linea of lineas) {
    const rel = linea.slice(3);
    // borrado es lo que git dice borrado; un archivo que no se puede leer no es un archivo borrado
    if (linea[0] === 'D' || linea[1] === 'D') { huellas[rel] = null; continue; }
    if (!esArchivo(path.join(repo, rel))) return { motivo: `no pude leer ${rel}` };
    const h = git('hash-object', '--', rel);
    if (h.error || h.status !== 0) return { motivo: `no pude leer ${rel}` };
    // con el prefijo: una ruta con «api», «key» o «token» seguida de 40 hex es lo que los buscadores de secretos toman
    // por una clave (`"plugin-api.ts":"<40 hex>"`), y la evidencia viaja en los pedidos de producto. Los lectores
    // aceptan las dos formas (evidence-vs-commit.js `huellaDelAncla`)
    huellas[rel] = `${PREFIJO_DE_HUELLA}${String(h.stdout).trim()}`;
  }
  return { huellas };
}

/**
 * Lo que la evidencia probó en cada hermano del repo de la evidencia: `{ repo, commit, huellas? }`, o `{ repo, sinAncla }`.
 * Los hermanos salen de la configuración del repo, así que alcanza con el id de la historia. `historia`, su id o su ruta, sólo
 * sirve para elegir el worktree de su rama. `codeRepo`, el repo del código de la ejecución: cada hermano se lee en su copia,
 * como lo juzga la matriz (enLaEjecucion).
 */
function anclasDeLaEvidencia(repo, historia, { codeRepo = null } = {}) {
  const numero = /\.md$/.test(historia || '') ? numeroDeLaStory(historia) : String(historia || '').split('__').pop();
  const rama = ramaDe(repo);
  const conNumero = /\d/.test(numero || '') ? numero : null;
  const declarados = parseEvidenceConfig(repo).roots.map(real);
  const porRama = declarados.map((d) => enLaMismaRama(d, rama, conNumero));
  const { elegidas, avisos } = enLaEjecucion(declarados, porRama, codeRepo, { rama, numero: conNumero });
  avisos.forEach(avisar);
  return elegidas.map((raiz) => {
    const nombre = nombreDelRepo(raiz) || path.basename(raiz);
    const head = spawnSync('git', ['-C', raiz, 'rev-parse', '--verify', '-q', 'HEAD'], { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 15000, env: entornoDeGit() });
    const commit = head.status === 0 ? String(head.stdout).trim() : '';
    if (!commit) return { repo: nombre, sinAncla: 'no pude leer su commit' };
    const { huellas, motivo } = huellasSinCommitear(raiz);
    if (motivo) return { repo: nombre, sinAncla: motivo };
    return Object.keys(huellas).length ? { repo: nombre, commit, huellas } : { repo: nombre, commit };
  });
}

module.exports = {
  anclasDeLaEvidencia, nombreDelRepo, PREFIJO_DE_HUELLA,
  companionRoots, runRepos, touchedRoots, hermanosDeLaStory, ramaDe, RAMA_DE_LA_CORRIDA, limpiarRamas, enLaMismaRama, enLaEjecucion, copiaDeLaHistoria, checkoutPrincipal, mainAlDia, mainCambioDespues, ramaNombraLaStory, numeroDeLaStory, gitRootOf, label, ownerOf, groupByRepo, resolveDeclared, parseRepoPrefixed, resolveRepoRef,
  companionTargets, declaredHere, declaredIn, declaredFor, real,
};

if (require.main === module) {
  const [cmd, repo, story, otro] = process.argv.slice(2);
  if (cmd === 'anchors' && repo) {
    // Imprime el JSON de las anclas, y dice en stderr qué hermano quedó sin ancla. Falla callado hacia `[]`: la evidencia se lee como la vieja, y da rojo.
    let anclas = [];
    try { anclas = anclasDeLaEvidencia(repo, story, { codeRepo: repoDeLaEjecucion(repo, story) }); } catch (e) { process.stderr.write(`[hermanos] sin ancla: ${(e && e.message) || e}\n`); }
    for (const a of anclas) if (a.sinAncla) process.stderr.write(`[hermanos] ${a.repo} queda sin ancla: ${a.sinAncla}\n`);
    process.stdout.write(JSON.stringify(anclas));
    process.exit(0);
  }
  if (!['targets', 'declared-here', 'declared-in'].includes(cmd) || !repo || !story || (cmd === 'declared-in' && !otro)) {
    process.stderr.write('uso: companion-repos.js targets|declared-here <repo> <story.md>  ·  declared-in <repo-de-la-story> <story.md> <hermano>  ·  anchors <repo> [<id o ruta de la historia>]\n');
    process.exit(2);
  }
  try {
    if (cmd === 'targets') {
      const avisar = (t) => process.stderr.write(`[test-gate] ⚠️  ${t}\n`);
      const ts = companionTargets(repo, story, {
        warn: avisar,
        onMissing: (nombre, quien) => avisar(`el repo hermano «${nombre}» que declara ${label(quien)}/.tycon/advisors.yaml no está en disco: su suite NO se corre`),
      });
      for (const t of ts) process.stdout.write([t.root, t.scope, t.files.join(',')].join('\x1f') + '\n');
    } else {
      const xs = cmd === 'declared-here' ? declaredHere(repo, story) : declaredIn(repo, story, otro);
      process.stdout.write(xs.join('\n') + (xs.length ? '\n' : ''));
    }
  } catch (e) {
    process.stderr.write(`companion-repos.js ${cmd}: ${(e && e.message) || e}\n`);
    process.exit(2);
  }
}
