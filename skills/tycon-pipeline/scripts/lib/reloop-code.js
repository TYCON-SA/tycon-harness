'use strict';
/**
 * reloop-code.js — qué edición pide otra vuelta de revisores. Es la única regla: la usan `pipeline.js next`, la marca
 * `code` que on-edit pone en cada edición y el re-loop reducido; el cartel decide con esa marca.
 *
 * Pide otra vuelta un archivo de código (la lista de suite-freshness) que no está en una carpeta del arnés
 * (`.advisors`, `.tycon` y las demás de abajo), ni en la carpeta qa de la historia, ni es una prueba del pase
 * adversarial, ni es una prueba del proyecto. La historia, sus marcas y su `runtime_not_verifiable:` son `.md`: no piden
 * otra vuelta.
 *
 * Una prueba se reconoce con `isTestPath` (lib/atdd-order.js) sobre la ruta desde la raíz de su repo, la carpeta con
 * `.git` más cercana: una carpeta `tests` por encima del repo no hace prueba al código. Sin raíz (fuera de todo repo),
 * no pide otra vuelta: no está en ningún pedido y el sello de lo guardado no lo mira (un guion de ayuda que la sesión
 * deja en una carpeta sin git). Un archivo borrado dentro de un repo sigue encontrando la raíz: la búsqueda sube por las
 * carpetas aunque la suya ya no exista.
 *
 * Un guion de medición o de evidencia (una carpeta `tasks/medicion-<x>/` o `tasks/evidencia-<x>/` en la raíz del repo) no
 * pide otra vuelta: no es código del producto (T-1332). Sí la pide si el producto usa su
 * carpeta (la nombra código que no es prueba ni otro guion de medición, o un `package.json`); si no se puede mirar, pide.
 * Sumarle la importación al producto es editar código del producto, y esa edición abre la vuelta igual.
 *
 * Con el repo de la corrida (`repoPath`), tampoco pide otra vuelta un archivo de un repo que no es el de la corrida, ni
 * el de la historia, ni un hermano declarado (`evidence.companion_repos`): una prueba del pase en un laboratorio con su
 * propio git. Un repo se reconoce por su carpeta git común, así que cualquier copia (worktree) de uno de ellos, en la
 * rama que sea, sigue contando. Si algo de eso no se puede leer, pide: ante la duda, se revisa.
 */
const fs = require('fs');
const path = require('path');
const R = require('./path-resolver.js');

// Sólo las carpetas del arnés y las dependencias. `bin`, `build`, `dist` y las demás salidas de compilación no están:
// un proyecto puede tener código propio en `scripts/bin/` o `src/build/`, y ese código pide otra vuelta.
const CARPETAS_DEL_ARNES = new Set(['node_modules', '.git', '.advisors', '.tycon', '.engram', '.dashboard', '.specs']);

// La raíz de repo de cada carpeta ya mirada: una vuelta por los eventos de un marcador repite carpetas.
const raices = new Map();

/** La carpeta con `.git` (carpeta o archivo, como en un worktree) más cercana a `abs`, o `null` si no hay. */
function raizDelRepo(abs) {
  const vistas = [];
  let dir = path.dirname(path.resolve(String(abs)));
  for (;;) {
    if (raices.has(dir)) { const r = raices.get(dir); for (const v of vistas) raices.set(v, r); return r; }
    vistas.push(dir);
    if (fs.existsSync(path.join(dir, '.git'))) { for (const v of vistas) raices.set(v, dir); return dir; }
    const padre = path.dirname(dir);
    if (padre === dir) { for (const v of vistas) raices.set(v, null); return null; }
    dir = padre;
  }
}

/**
 * La carpeta git común de una raíz de repo, la misma para todas sus copias: `.git` si es carpeta; si es archivo (una
 * copia), la que dice su `commondir`. Sin git (sólo el sistema de archivos: corre en cada edición). null si no se lee.
 */
function comunDe(raiz) {
  // en la forma en que se compara: en un disco que no distingue mayúsculas, «MiRepo» y «mirepo» son el mismo
  const realDe = (p) => R.pathKey(fs.realpathSync.native(p));
  try {
    const g = path.join(raiz, '.git');
    if (fs.statSync(g).isDirectory()) return realDe(g);
    const m = fs.readFileSync(g, 'utf8').match(/^gitdir:\s*(.+?)\s*$/m);
    if (!m) return null;
    const dir = path.resolve(raiz, m[1]);
    const comun = path.join(dir, 'commondir');
    return realDe(fs.existsSync(comun) ? path.resolve(dir, fs.readFileSync(comun, 'utf8').trim()) : dir);
  } catch (_) { return null; }
}

// La carpeta de un guion de medición o de evidencia: `tasks/medicion-<x>/` o `tasks/evidencia-<x>/` en la raíz del repo
// (T-1332). Otra carpeta `tasks` más adentro puede ser código del producto
const DE_MEDICION = /^tasks\/((?:medicion|evidencia)-[^/]+)\//i;

// Lo ya buscado, por repo y carpeta, por unos segundos: la regla corre en cada edición y el cartel la pide por cada
// evento; pasado el plazo se vuelve a mirar, por si el producto empezó a usarla
const importadas = new Map();
const VIGENCIA_MS = 5000;

/**
 * ¿Lo usa el producto? Se mira la carpeta entera del guion, no el archivo: un guion importado puede cargar otros de su
 * carpeta, o importarse por la carpeta (su `index.js`). Cuenta si nombra la carpeta (`medicion-10.27`) un archivo de
 * código del repo que no es una prueba ni otro guion de medición, o un `package.json` (un comando que lo corre). Mira
 * también lo que git todavía no sigue. true si no se puede buscar: ante la duda, se revisa.
 */
function loUsaElProducto(raiz, carpeta) {
  const clave = `${raiz}\0${carpeta}`;
  const guardada = importadas.get(clave);
  if (guardada && Date.now() - guardada.cuando < VIGENCIA_MS) return guardada.usa;
  const r = require('child_process').spawnSync('git', ['-C', raiz, '-c', 'core.quotePath=false', 'grep', '--untracked', '-l', '-F', '-e', carpeta], { encoding: 'utf8', windowsHide: true, timeout: 10000 });
  // git grep sale 1 sin coincidencias, 0 con ellas; otra cosa no se pudo mirar (y no se guarda: la próxima vuelve a mirar)
  if (r.error || (r.status !== 0 && r.status !== 1)) return true;
  const enCodigo = require('./suite-freshness.js').isCodeFile;
  const esPrueba = require('./atdd-order.js').isTestPath;
  const usa = String(r.stdout || '').split(/\r?\n/).filter(Boolean).some((f) => !DE_MEDICION.test(f)
    && (path.posix.basename(f) === 'package.json' || (enCodigo(path.join(raiz, f)) && !esPrueba(f))));
  importadas.set(clave, { usa, cuando: Date.now() });
  return usa;
}

/** ¿El repo de `raiz` no es ninguno de la corrida (companion-repos.js `runRepos`)? false si no se puede saber. */
function fueraDeLaCorrida(raiz, { storyPath, repoPath }) {
  const propio = comunDe(raiz);
  if (!propio) return false;
  // la carpeta de la corrida tal cual, no su raíz: el delta la pasa igual, y una historia relativa sale de ahí
  const corrida = path.resolve(String(repoPath));
  const historia = storyPath ? path.resolve(corrida, String(storyPath)) : null;
  if (!raizDelRepo(path.join(corrida, '_')) || (historia && !raizDelRepo(historia))) return false;
  // un hermano declarado que no está en disco: no se sabe dónde está su código, y un archivo de otro repo puede ser suyo
  let falta = false;
  const repos = require('./companion-repos.js').runRepos(corrida, historia, { asDeclared: true, onMissing: () => { falta = true; } });
  if (falta) return false;
  const comunes = new Set();
  for (const r of repos) {
    // un hermano que no está en disco: no se sabe si el archivo es suyo
    const rr = raizDelRepo(path.join(r, '_'));
    const c = rr && comunDe(rr);
    if (!c) return false;
    comunes.add(c);
  }
  return !comunes.has(propio);
}

/**
 * ¿`file` está en un repo de la corrida, en cualquiera de sus copias? Es la misma pregunta que se hace `pideOtraVuelta`:
 * lo que pide otra vuelta por su repo también entra al delta. Fuera de todo repo, no; si no se puede saber, sí.
 */
function inRunRepos(file, { storyPath, repoPath }) {
  const raiz = raizDelRepo(file);
  if (raiz === null) return false;
  try { return !fueraDeLaCorrida(raiz, { storyPath, repoPath }); } catch (_) { return true; }
}

function pideOtraVuelta(file, { storyPath, repoPath } = {}) {
  if (!file) return false;
  const abs = path.resolve(String(file));
  if (abs.split(/[\\/]/).slice(0, -1).some((seg) => CARPETAS_DEL_ARNES.has(seg))) return false;
  if (require('./ledger-honesty.js').PROBE_RE.test(path.basename(abs))) return false;
  // La carpeta qa de ESTA historia, la que elige qa-dir.js; otra carpeta qa del repo puede tener pruebas de verdad.
  if (storyPath) {
    const qa = require('./qa-dir.js').qaDirFor(String(storyPath));
    if (R.insideOf(qa, { strict: true })(abs)) return false;
  }
  if (!require('./suite-freshness.js').isCodeFile(abs)) return false;
  const raiz = raizDelRepo(abs);
  if (raiz === null) return false;
  const rel = path.relative(raiz, abs).split(path.sep).join('/');
  if (require('./atdd-order.js').isTestPath(rel)) return false;
  const medicion = rel.match(DE_MEDICION);
  if (medicion && !loUsaElProducto(raiz, medicion[1])) return false;
  if (repoPath) { try { if (fueraDeLaCorrida(raiz, { storyPath, repoPath })) return false; } catch (_) { /* pide */ } }
  return true;
}

// Lo que no es código y aun así cuenta para lo revisado: cambia lo que hace un agente o lo que acepta una prueba. Lo usan
// el portón de «Preparar» (marker-shared.js) y la vuelta sin código del re-loop: con uno de éstos, la vuelta no se cierra
// sola y el portón frena.
//   · una carpeta de instrucciones para un agente (skills, agents, commands, steps, prompts, rules, hooks, integrations,
//     packs, guides), en cualquier nivel. Una prueba del proyecto ahí adentro (`src/hooks/useX.test.ts` de una app
//     React, `skills/<x>/tests/` del arnés) no es una instrucción: es una prueba, y no pide otra vuelta. Ahí adentro vale
//     sólo la forma clara de una prueba (un nombre `.test.`/`.spec.`, o cualquier archivo de una carpeta `tests`,
//     `__tests__` o `X.Tests`, con sus datos y sus fotos de jest): un
//     `RunTests.cs` suelto o una carpeta `spec` pueden ser un comando o un gancho de verdad, y siguen contando;
//   · un archivo de instrucciones suelto (CLAUDE.md, CLAUDE.local.md, AGENTS.md, GEMINI.md);
//   · una imagen en una ruta de pruebas o de referencias, que una prueba visual compara (cada herramienta usa su carpeta:
//     `*-snapshots`, `__screenshots__`, `backstop_data`, `baseline_images`, `.loki/reference`, `.reg/expected`);
//   · lo sensible del catálogo de firmas.
const DE_INSTRUCCIONES = /(^|\/)(skills|agents|commands|steps|prompts|rules|hooks|integrations|packs|guides)\//i;
const INSTRUCCION_SUELTA = /^(claude|agents|gemini)(\.[\w-]+)?\.md$/i;
const IMAGENES = /\.(png|jpe?g|gif|webp)$/i;
const DE_PRUEBA_VISUAL = /(^|\/)[^/]*(test|spec|e2e|cypress|playwright|snapshot|screenshot|baseline|reference|golden|expected|backstop|visual|\.loki|\.reg)[^/]*\//i;
// la forma clara de una prueba, la que vale dentro de una carpeta de instrucciones (además de `isTestPath`)
const NOMBRE_CLARO_DE_PRUEBA = /(\.(test|spec)\.[cm]?[jt]sx?|\.(test|spec)\.sh|_test\.(go|py|rb))$|(^|\/)test_[^/]*\.py$/i;
const CARPETA_CLARA_DE_PRUEBAS = /(^|\/)(tests?|__tests__)\/|(^|[/.])Tests?\//;

/** ¿`file` cuenta siempre para lo revisado, aunque no sea código? La ruta se mira desde la raíz de su repo. */
function cuentaSiempre(file) {
  if (!file) return false;
  const abs = path.resolve(String(file));
  const raiz = raizDelRepo(abs);
  const rel = (raiz ? path.relative(raiz, abs) : abs).split(path.sep).join('/');
  // sin raíz de repo no se sabe si la carpeta de pruebas es del proyecto: cuenta como siempre
  // lo que vive en una carpeta clara de pruebas (también sus datos y sus fotos de jest) o un archivo con nombre claro de
  // prueba; una imagen que compara una prueba visual sigue contando, abajo
  const prueba = !!raiz && (CARPETA_CLARA_DE_PRUEBAS.test(rel)
    || (NOMBRE_CLARO_DE_PRUEBA.test(rel) && require('./atdd-order.js').isTestPath(rel)));
  if ((DE_INSTRUCCIONES.test(rel) && !prueba) || INSTRUCCION_SUELTA.test(path.posix.basename(rel))) return true;
  if (IMAGENES.test(rel) && DE_PRUEBA_VISUAL.test(rel)) return true;
  try { return require('./save-ok.js').esSensible(rel); } catch (_) { return true; }
}

module.exports = { pideOtraVuelta, inRunRepos, raizDelRepo, cuentaSiempre };
