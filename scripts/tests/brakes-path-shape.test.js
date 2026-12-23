'use strict';
// brakes-path-shape.test.js — los frenos comparan rutas con una sola función, y leen igual las tres formas de Windows.
//
// En Windows la misma carpeta llega escrita `C:\a`, `C:/a` o `/c/a`. Un freno que compara con una regla propia (cambiar las
// barras, bajar mayúsculas, cortar `/c/`, `startsWith(raíz + '/')`) entiende una o dos de las tres, y con la que no entiende
// deja pasar lo que tiene que frenar. La regla común vive en `path-shape.js` (la forma nativa) y `path-resolver.js`
// (comparar y saber si está adentro).
//
// Esta prueba cuenta, en el árbol real, las comparaciones propias que quedan en cada freno y en cada biblioteca que un freno
// carga, contra la línea de base `fixtures/brakes-path-shape-baseline.json`. El número sólo baja.
//
// Qué es un freno lo dicen las listas del arnés, no esta prueba: cada `.js` con `effect: "blocks"` en `hooks-list.json`, los
// manejadores de `dispatch.js`, y las entradas únicas (`dispatch.js`, `pre-bash.js`, `pre-bash-group.js`). Una biblioteca es
// cada módulo de las dos carpetas `lib/` que un freno carga, directo o a través de otro. Una herramienta con comando propio
// (`scripts/tools/`, `scripts/setup/`, `scripts/ci/`, `marker.js`…) no es biblioteca, aunque un freno la cargue.
//
// Queda afuera el freno de producción (`prod-access-guard.js`) con las bibliotecas que copia
// (`scripts/production/guard-libs/sources.json`): se instala con contraseña, y cambiarlas pide reinstalarlo.
//
// Lo que recorre, para que el camino corto la elija al tocar cualquiera (una prueba de abajo mira que alcance):
// (los `require` de cada archivo recorrido deciden qué se mira, y llegan a casi todo el código del repo)
// lane-covers: *.js lane-covers: */*.js lane-covers: */*/*.js lane-covers: */*/*/*.js lane-covers: */*/*/*/*.js
// lane-covers: */*/*/*/*/*.js lane-covers: */*/*/*/*/*/*.js lane-covers: */*/*/*/*/*/*/*.js
// lane-covers: scripts/setup/hooks-list.json lane-covers: scripts/production/guard-libs/sources.json
// lane-covers: scripts/controls-bench/cases/hooks/*.json lane-covers: scripts/tests/fixtures/brakes-path-shape-baseline.json
//
// Uso: node --test scripts/tests/brakes-path-shape.test.js
//      node scripts/tests/brakes-path-shape.test.js --list    (imprime los renglones contados, sin correr la prueba)
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const SKILL = 'skills/tycon-pipeline/scripts';
const BASELINE_FILE = path.join(__dirname, 'fixtures', 'brakes-path-shape-baseline.json');
const SHAPES_FILE = path.join(ROOT, 'scripts', 'controls-bench', 'cases', 'hooks', '46-path-shapes.json');
const LIB_FOLDERS = [`${SKILL}/lib/`, 'scripts/lib/'];
// las dos que tienen la regla
const SHARED = new Set([`${SKILL}/lib/path-shape.js`, `${SKILL}/lib/path-resolver.js`]);
const PRODUCTION = 'scripts/hooks/prod-access-guard.js';

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const isFile = (rel) => { try { return fs.statSync(path.join(ROOT, rel)).isFile(); } catch (_) { return false; } };
const { posix } = path;

/**
 * Los renglones que parecen una comparación propia y no lo son, cada uno con su motivo: `text` es un trozo del renglón.
 * Una excepción que ya no encuentra su renglón da rojo: no queda tapando lo que venga después.
 */
const EXCEPTIONS = [
  { file: 'scripts/hooks/agile-pass-turn.js', text: 'const m = JSON.parse(fs.readFileSync(p', why: 'sólo mira si hay un marcador legible: no usa ninguna de sus rutas' },
  { file: 'scripts/hooks/retro-pending.js', text: 'String(origen.host', why: 'compara el servidor de un remoto de git, no una carpeta' },
  // el «no sé» del freno de escrituras busca si el TEXTO del comando nombra una zona, como sea que se la escriba: no
  // compara rutas del disco, y con la forma nativa dejaría de ver la zona escrita con la otra barra
  { file: `${SKILL}/lib/bash-gate-unread-forms.js`, text: "const casa = String(home || '').replace(", why: 'arma la casa como texto para buscarla escrita en el comando, no compara carpetas' },
  { file: `${SKILL}/lib/bash-gate-unread-forms.js`, text: 'for (const x of [t, junto, sinComillas, sinBarras', why: 'lecturas del texto del comando (con y sin barras), no rutas del disco' },
  { file: `${SKILL}/lib/bash-gate-unread-forms.js`, text: "const abs = String(z || '').replace(", why: 'arma cada zona como texto para buscarla escrita en el comando, no compara carpetas' },
  { file: `${SKILL}/lib/bash-gate-unread-forms.js`, text: 'abs.toLowerCase().startsWith(`${casa.toLowerCase()}/`)', why: 'arma la forma con ~ de la zona para buscarla en el texto del comando, no decide si una ruta está adentro' },
  // los respaldos de los frenos que viajan sueltos: sólo corren si falta path-resolver.js, y repiten la conducta de main
  { file: 'scripts/hooks/background-question-guard.js', text: "String(p || '').split('\\\\').join('/')", why: 'respaldo sin la regla de rutas: el slashPath de antes, sólo si falta la pieza' },
  { file: 'scripts/hooks/public-push-guard.js', text: "if (rel === '..' || rel.startsWith(`..", why: 'respaldo sin la regla de rutas: el adentro de antes, sólo si falta la pieza' },
  { file: 'scripts/hooks/retro-pending.js', text: "const caja = (x) => (process.platform === 'win32'", why: 'respaldo sin la regla de rutas: la comparación de main, sólo si falta la pieza' },
  { file: 'scripts/lib/bg-permission-shapes.js', text: "return rel === '' || (rel !== '..' && !rel.startsWith(`..", why: 'respaldo sin la regla de rutas: el adentro de antes, sólo si falta la pieza' },
  { file: 'scripts/lib/live-sessions.js', text: 'const claveWindows = (p) =>', why: 'respaldo sin la regla de rutas: la clave de main en Windows, sólo si falta la pieza' },
  { file: 'scripts/lib/live-sessions.js', text: 'String(p).startsWith(root + path.sep)', why: 'respaldo sin la regla de rutas: el adentro de main, sólo si falta la pieza' },
  { file: 'scripts/lib/retro-coverage.js', text: "let slashPath = (p) => String(p || '')", why: 'respaldo sin la regla de rutas: el slashPath de antes, sólo si falta la pieza' },
  { file: 'scripts/lib/canonical-path.js', text: '(sinMayusculasDeMain() && a.toLowerCase()', why: 'respaldo sin la regla de rutas: la comparación de main, sólo si falta la pieza' },
  { file: 'scripts/lib/canonical-path.js', text: 'const [x, y] = sinMayusculas && sinMayusculasDeMain()', why: 'respaldo sin la regla de rutas: el adentro de main, sólo si falta la pieza' },
  { file: 'scripts/lib/canonical-path.js', text: 'return (!estricto && x === y) || x.startsWith(y + path.sep)', why: 'respaldo sin la regla de rutas: el adentro de main, sólo si falta la pieza' },
  { file: 'scripts/lib/office-messages.js', text: 'isInside: (p, root) => p === root || p.startsWith(root + path.sep)', why: 'respaldo sin la regla de rutas: el adentro de main, sólo si falta la pieza' },
  { file: 'scripts/lib/shared-files.js', text: "const s = platform === 'win32' ? String(k).replace(", why: 'respaldo sin la regla de rutas: la clave de main, sólo si falta la pieza' },
  { file: 'scripts/lib/shared-files.js', text: "return platform === 'win32' || platform === 'darwin' ? s.toLowerCase() : s;", why: 'respaldo sin la regla de rutas: la clave de main, sólo si falta la pieza' },
  { file: 'scripts/lib/canonical-path.js', text: 'const sameFile = (a, b) => {', why: 'compara el nodo del disco de dos archivos (los enlaces duros), no dos rutas escritas' },
  { file: 'scripts/lib/canonical-path.js', text: 'f.path.startsWith(`${side}/`)', why: 'rutas relativas al árbol, con «/», del manifiesto de la versión' },
  { file: 'scripts/lib/dependency-project.js', text: 'String(label).startsWith(`${repoLabel(r)}/`)', why: 'etiquetas de repo de la configuración, no carpetas' },
  { file: 'scripts/lib/file-zones.js', text: 'const limpia = (r) => path.posix.normalize(', why: 'la ruta relativa que escribió el plan: la zona sale del nombre, no compara dos rutas' },
  { file: 'scripts/lib/maintainers-sync.js', text: 'a.startsWith(`${u}/`) || u.startsWith(`${a}/`)', why: 'rutas relativas al repo, con «/», como las da git' },
  { file: 'scripts/lib/owner-away.js', text: 'try { j = JSON.parse(l); } catch (_) { continue; }', why: 'sólo mira el nombre, la vía y la hora de una firma: no usa ninguna ruta' },
  { file: 'scripts/lib/ready-to-queue.js', text: "git('config', '--get', 'remote.origin.url')", why: 'es la dirección del remoto de git, no una carpeta' },
  { file: 'scripts/lib/signed-record-approval.js', text: 'const sinBarras = (ruta) => String(ruta', why: 'una ruta relativa al repo que se mira con una expresión del catálogo: no compara dos rutas' },
  { file: 'scripts/lib/suspension.js', text: 'susp.repos.some((r) => r.toLowerCase() === nombre.toLowerCase())', why: 'compara nombres de repo de la lista de la suspensión' },
  { file: 'scripts/lib/suspension.js', text: "const r = String((f && f.rel) || f || '').replace(", why: 'mira el nombre del archivo con una expresión: no compara dos rutas' },
  { file: 'scripts/lib/test-scope.js', text: 'resto[0].texto.replace(', why: 'una palabra del comando que se mira con una expresión, no una ruta para comparar' },
  { file: 'scripts/lib/git-bash.js', text: 'win.normalize(String(candidate', why: 'mira el nombre de la carpeta de un programa (System32, WindowsApps), no si dos rutas son la misma' },
  { file: 'scripts/lib/platform/platform.js', text: 'String(r.repo).toLowerCase() === wanted', why: 'compara nombres de repos de la plataforma' },
  { file: `${SKILL}/lib/atdd-order.js`, text: 'tasks\\/measurement-', why: 'las dos son relativas a la raíz del repo y ya están con «/»' },
  { file: `${SKILL}/lib/config-source.js`, text: 'function dentroDeGit(', why: 'busca un .git hacia arriba: no compara dos rutas' },
  { file: `${SKILL}/lib/controls-off.js`, text: "let c = String(cmd || '')", why: 'es el texto de un comando entero, no una ruta' },
  { file: `${SKILL}/lib/deprecated.js`, text: "if (!rel.startsWith('..')) out.push(rel);", why: 'relativa al repo, armada con «/» desde el texto de un archivo' },
  { file: `${SKILL}/lib/git-history-rules.js`, text: 'n.startsWith(`${x}/`)', why: 'un nombre de remoto adelante de una rama de git' },
  { file: `${SKILL}/lib/git-history-rules.js`, text: 'n.startsWith(`${rm}/`)', why: 'un nombre de remoto adelante de una rama de git' },
  { file: `${SKILL}/lib/marker-shared.js`, text: 'try { m = JSON.parse(txt); } catch (_e) { return null; }', why: 'sólo mira la hora del último toque: no usa ninguna de sus rutas' },
  { file: `${SKILL}/lib/open-runs.js`, text: "const m = JSON.parse(fs.readFileSync(p, 'utf8'));", why: 'sólo mira si hay un marcador legible: no usa ninguna de sus rutas' },
  { file: `${SKILL}/lib/plan-display.js`, text: 'const e = JSON.parse(l);', why: 'compara la sesión, la historia y la huella: no usa ninguna ruta' },
  { file: `${SKILL}/lib/portable-tools.js`, text: 'extname(', why: 'compara la extensión de un programa' },
  { file: `${SKILL}/lib/run-suites-json.js`, text: 'suiteDir.startsWith(`${dir}/`)', why: 'las dos son relativas a la raíz del repo y ya están con «/»' },
  { file: `${SKILL}/lib/save-brake.js`, text: 'empuje.startsWith(`${remoto}/`)', why: 'un nombre de remoto adelante de una rama de git' },
  { file: `${SKILL}/lib/save-ok.js`, text: 'startsWith(`${EVIDENCIA}/`)', why: 'rutas relativas a la raíz del repo, como las da git' },
  { file: `${SKILL}/lib/shared-clone-rule.js`, text: 'n.startsWith(`${x}/`)', why: 'un nombre de remoto adelante de una rama de git' },
  // lecturas de registros que no usan sus rutas, y textos que parecen una ruta y no lo son
  { file: `${SKILL}/lib/compare-waiver.js`, text: 'g = JSON.parse(linea)', why: 'compara el comando, la hora y la huella de la constancia: no usa ninguna ruta' },
  { file: `${SKILL}/lib/critical-waivers.js`, text: 'g = JSON.parse(linea)', why: 'compara la regla, la hora, la historia y la huella; el archivo eximido, como lo anotó el mismo comando' },
  { file: `${SKILL}/lib/marker-lifecycle.js`, text: 'const obj = JSON.parse(fs.readFileSync(LEGACY_MARKER_PATH', why: 'borra la entrada de esta sesión del marcador viejo y lo vuelve a escribir: no usa sus rutas' },
  { file: `${SKILL}/lib/marker-lifecycle.js`, text: 'm = crudo === null ? null : JSON.parse(crudo)', why: 'sólo mira si el marcador se lee y dice su historia: no usa ninguna de sus rutas' },
  { file: `${SKILL}/lib/marker-lifecycle.js`, text: "JSON.parse(fs.readFileSync(opt('--measured')", why: 'el resumen de la puerta de pruebas: sus suites son rutas relativas al repo y se comparan como se anotaron' },
  { file: `${SKILL}/lib/marker-lifecycle.js`, text: "JSON.parse(fs.readFileSync(opt('--summary')", why: 'el resumen de la puerta de pruebas: sus suites son rutas relativas al repo y se comparan como se anotaron' },
  { file: `${SKILL}/lib/marker-sessions.js`, text: 'const m = JSON.parse(fs.readFileSync(path.join(ACTIVE_DIR, f)', why: 'sólo mira de qué historia es el marcador y su sesión: no usa ninguna de sus rutas' },
  { file: `${SKILL}/lib/marker-sessions.js`, text: 'catch (_e) { m = podada || null; }', why: 'sólo mira la tanda del marcador: no usa ninguna de sus rutas' },
  { file: `${SKILL}/lib/marker-sessions.js`, text: 'prev = JSON.parse(fs.readFileSync(file', why: 'sólo conserva el texto y las horas de la nota de la sesión: no usa ninguna ruta' },
  { file: `${SKILL}/lib/marker-sessions.js`, text: "catch (e) { return !(e && e.code === 'ENOENT'); }", why: 'sólo mira si el marcador espera a una persona: no usa ninguna de sus rutas' },
  { file: `${SKILL}/lib/pipeline-models.js`, text: 'const m = JSON.parse(fs.readFileSync(markerPath', why: 'suma las claves de modelos avisadas y vuelve a escribir el marcador: no usa sus rutas' },
  { file: `${SKILL}/lib/pipeline-shared.js`, text: 'try { m = JSON.parse(fs.readFileSync(markerPath', why: 'cambia marcas y avisos del marcador y lo vuelve a escribir: no usa sus rutas' },
  { file: `${SKILL}/lib/review-rounds.js`, text: 'let g; try { g = JSON.parse(l); }', why: 'sólo mira la vuelta, la sesión, la vía y la hora de cada renglón: no usa ninguna ruta' },
  { file: `${SKILL}/lib/story-claim-check.js`, text: 'try { state = JSON.parse(fs.readFileSync(file', why: 'el conteo de vueltas del validador por historia: sus claves las arma este mismo freno, no vienen de afuera' },
  { file: `${SKILL}/lib/story-revalidation.js`, text: 'try { r = JSON.parse(l); }', why: 'sólo mira el veredicto, la historia, la hora y la sesión de la revisión del plan: no usa ninguna ruta' },
  { file: `${SKILL}/lib/code-files.js`, text: 's.startsWith(`${dir}/`) || s.includes(`/${dir}/`)', why: 'una ruta relativa al repo contra la carpeta de pruebas que declara el repo, las dos con «/»' },
  { file: `${SKILL}/lib/companion-repos.js`, text: 'if (d.startsWith(`${nombre}/`)) candidatos.push(d.slice(nombre.length + 1));', why: 'la ruta relativa que escribe la historia empieza con el nombre del repo hermano: un nombre, no una carpeta' },
  { file: `${SKILL}/lib/compare-previous.js`, text: "if (g.name === 'compare-previous' && g.huella) huellas.add(g.huella);", why: 'sólo mira el nombre y la huella de cada renglón de gates.log: no usa ninguna de sus rutas' },
  { file: `${SKILL}/lib/isolated-run.js`, text: '--require "${arranque.replace(', why: 'el texto de la opción --require de NODE_OPTIONS: node lee «\\» como escape adentro de las comillas' },
  { file: `${SKILL}/lib/pipeline-reports.js`, text: 's.startsWith(base + ', why: 'una ruta relativa al repo contra el nombre de su carpeta: no compara carpetas absolutas' },
  { file: `${SKILL}/lib/pipeline-reports.js`, text: 'f.startsWith(sp + ', why: 'rutas relativas de git, ya con «/», contra las rutas compartidas declaradas' },
  { file: `${SKILL}/lib/pipeline-reports.js`, text: 'f.startsWith(r + ', why: 'rutas relativas de git, ya con «/», contra la carpeta relativa de cada app' },
  { file: `${SKILL}/lib/pipeline-reports.js`, text: 'return JSON.parse(l); } catch { return null; } })', why: 'sólo mira la hora, el control y el estado de cada apertura de gates.log: no usa ninguna de sus rutas' },
  { file: `${SKILL}/lib/private-tree.js`, text: 'd.startsWith(`${nombre}/`)', why: 'una ruta declarada relativa que empieza con el nombre del repo público: compara un nombre de repo' },
  { file: `${SKILL}/lib/repo-group.js`, text: 'const partes = String(rel ||', why: 'parte una relativa escrita por una persona y mira si su primer tramo es «..»: no compara dos rutas' },
  { file: `${SKILL}/lib/runtime-waiver.js`, text: 'function dentroDeLaVentana()', why: 'anota la ventana de consola nueva: no es una comparación de rutas' },
  { file: `${SKILL}/lib/test-scope.js`, text: 'const isUnder = (dir, anc) =>', why: 'carpetas relativas de git, ya con «/»: no son carpetas absolutas' },
  { file: `${SKILL}/lib/test-scope.js`, text: 'const owner = dirs.find((d) =>', why: 'una relativa de git contra las carpetas relativas de cada proyecto' },
  { file: `${SKILL}/lib/test-scope.js`, text: 'const terr = terrDirs.find((d) =>', why: 'una relativa de git contra las carpetas relativas que declara el manifiesto' },
  { file: `${SKILL}/lib/test-scope.js`, text: 'const limpias = files.map((f) =>', why: 'relativas que pueden empezar con «../», y el código mira ese tramo: no compara dos rutas' },
  { file: `${SKILL}/lib/topics.js`, text: "if (c.startsWith('..') ||", why: 'una relativa posix ya normalizada que sale del repo: mira el «..», no compara carpetas' },
  { file: `${SKILL}/lib/topics.js`, text: 'sale del repo con «..»', why: 'rechaza un glob con «..»: slashPath lo colapsaría en Windows y el glob pasaría' },
  { file: `${SKILL}/lib/test-deps.js`, text: 'isInside: (p, root) => { const rel = path.relative(root, p);', why: 'respaldo sin la regla de rutas: el adentro de main, sólo si falta la pieza' },
  { file: `${SKILL}/lib/test-deps.js`, text: "slashPath: (p) => String(p || '')", why: 'respaldo sin la regla de rutas: las barras de main, sólo si falta la pieza' },
  { file: `${SKILL}/lib/validator-record.js`, text: "const s = String(t || '').split('\\\\').join('/');", why: 'el texto entero del pedido al validador, no una ruta: slashPath normalizaría su prosa y la historia desaparecería' },
  // las de la última parte: el freno de escrituras por consola, el camino corto y las firmas
  { file: `${SKILL}/lib/adhoc-list.js`, text: "const norm = (p) => String(p || '').replace(", why: 'da vuelta las barras sin normalizar: la lista y las constancias rechazan las relativas con «..» o tramos que la forma nativa colapsaría' },
  { file: `${SKILL}/lib/bash-gate-records.js`, text: "const norm = (p) => String(p || '').replace(", why: 'da vuelta las barras de una palabra del shell sin normalizar: `$(cat d)/../x` tiene que seguir mostrando su `$` y su `..`' },
  { file: `${SKILL}/lib/bash-gate-expansions.js`, text: 'function dentroDeUnRepo(p) {', why: 'busca un .git hacia arriba: no compara dos rutas' },
  { file: `${SKILL}/lib/bash-gate-expansions.js`, text: 'const cs = formas.map((f) => comodinDelShell(sinMayusculas', why: 'el patrón de -name de find contra el nombre de un archivo: no compara dos rutas' },
  { file: `${SKILL}/lib/bash-gate-expansions.js`, text: 'return (nombre) => cs.some((c) => c.test(sinMayusculas', why: 'el patrón de -name de find contra el nombre de un archivo: no compara dos rutas' },
  { file: `${SKILL}/lib/bash-gate-expansions.js`, text: 'const m = /^\\/([A-Za-z])(?:\\/([\\s\\S]*))?$/.exec(r);', why: 'resuelve una relativa como la resuelve el bash de Git, sin depender de la regla (un freno instalado a medias corre sin ella): no compara dos rutas' },
  { file: `${SKILL}/lib/bash-gate-expansions.js`, text: "const carpeta = deBash ? cwd.split('\\\\').join('/')", why: 'arma la carpeta en la forma del bash de Git para resolver una relativa como él: no compara dos rutas' },
  { file: `${SKILL}/lib/bash-gate-expansions.js`, text: ": `/${unidad[1].toLowerCase()}", why: 'arma la carpeta en la forma del bash de Git para resolver una relativa como él: no compara dos rutas' },
  { file: `${SKILL}/lib/bash-gate-git-batch.js`, text: 'const isInsideReal = (dir, p) =>', why: 'la pide a bash-gate-words.js, que compara con la regla común: se carga al usarla porque ese módulo carga éste' },
  { file: `${SKILL}/lib/bash-gate-shell-test.js`, text: 'RAIZ_DE_GIT_BASH.has(nombre.toLowerCase())', why: 'mira si un nombre de carpeta es de la raíz del bash de Git, sin mayúsculas como el disco: no compara dos rutas' },
  { file: `${SKILL}/lib/control-change-prints.js`, text: 'CARPETAS.some((c) => archivo.startsWith(`${c}/`))', why: 'rutas relativas al repo, con «/», como las da git' },
  { file: `${SKILL}/lib/story-gate-io.js`, text: 'return b.toLowerCase() === n.toLowerCase() ? b : n;', why: 'el nombre de un archivo contra el que da el disco, sin mayúsculas: no compara dos rutas' },
  { file: `${SKILL}/lib/story-gate-io.js`, text: 'try { j = JSON.parse(l); } catch (_) { continue; }', why: 'la lista de la parte que anotó el freno al aprobar el plan: rutas relativas a su repo, atadas a su huella' },
  { file: 'scripts/lib/owner-window-rules.js', text: "const msys = slashPath(String(ctx.casa), 'win32').replace(", why: 'escribe la casa en la forma de Git Bash (`/c/…`) para armar la expresión de la línea de la consola: no compara rutas' },
  { file: 'scripts/lib/signature-list.js', text: 'try { p = JSON.parse(w[3]); }', why: 'el texto de un pedido `adhoc set`: su lista es relativa y la resuelve adhoc-list.js; no es un registro guardado' },
  { file: 'scripts/lib/signature-sources.js', text: "try { p = JSON.parse(palabras[3] || ''); }", why: 'el texto de un pedido `adhoc set`: su lista es relativa y la resuelve adhoc-list.js; no es un registro guardado' },
];

/** Los frenos en JavaScript, con las rutas desde la raíz del arnés. */
function brakeFiles() {
  const { hooks } = JSON.parse(read('scripts/setup/hooks-list.json'));
  const fileOf = (spec) => (spec.startsWith('@tcg:') ? `scripts/hooks/${spec.slice(5)}` : `skills/${spec}`);
  const out = new Set(hooks.filter((h) => h.effect === 'blocks').map((h) => fileOf(h.spec)).filter((f) => f.endsWith('.js')));
  for (const m of read(`${SKILL}/dispatch.js`).matchAll(/'(on-[a-z0-9-]+\.js)'/g)) out.add(`${SKILL}/${m[1]}`);
  for (const f of [`${SKILL}/dispatch.js`, 'scripts/hooks/pre-bash.js', 'scripts/lib/pre-bash-group.js']) out.add(f);
  out.delete(PRODUCTION);
  return [...out].filter(isFile).sort();
}

/** Los archivos que carga `rel`: los `require` con ruta escrita y los que arman la ruta con `path.join`. */
function loadedBy(rel) {
  const text = read(rel);
  const found = [];
  for (const m of text.matchAll(/require\(\s*['"](\.[^'"]+)['"]\s*\)/g)) found.push(posix.join(posix.dirname(rel), m[1]));
  // las partes van separadas por una coma obligatoria (la final, opcional): con la coma opcional entre partes, los
  // blancos tenían dos formas de repartirse y la búsqueda podía volver atrás sin fin (CodeQL js/redos)
  for (const m of text.matchAll(/(?:path\.)?join\(\s*(?:__dirname|[A-Za-z_.]+)\s*,\s*('[^']+'(?:\s*,\s*'[^']+')*)(?:\s*,)?\s*\)/g)) {
    const parts = [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
    if (!parts[parts.length - 1].endsWith('.js')) continue;
    found.push(posix.join(posix.dirname(rel), ...parts), posix.join(...parts));
  }
  return found.map((f) => (isFile(f) ? f : isFile(`${f}.js`) ? `${f}.js` : null)).filter((f) => f && f.endsWith('.js'));
}

/** Los frenos y las bibliotecas que se miran, sin las dos que tienen la regla ni las que copia el freno de producción. */
function watchedFiles() {
  const copied = new Set(JSON.parse(read('scripts/production/guard-libs/sources.json')).files.map((f) => f.source));
  const brakes = brakeFiles();
  const seen = new Set(brakes);
  const queue = [...brakes];
  while (queue.length) {
    for (const f of loadedBy(queue.shift())) if (!seen.has(f) && f !== PRODUCTION) { seen.add(f); queue.push(f); }
  }
  const isLib = (f) => LIB_FOLDERS.some((d) => f.startsWith(d));
  return [...seen].filter((f) => (brakes.includes(f) || isLib(f)) && !copied.has(f) && !SHARED.has(f)).sort();
}

/** El texto sin comentarios, con los mismos renglones: lo que se explica no se cuenta. */
function codeLines(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).split('\n')
    .map((l) => (/^\s*\/\//.test(l) ? '' : l.replace(/\s\/\/ .*$/, '')));
}

const TO_SLASHES = /\.split\(\s*(?:'\\\\'|"\\\\"|(?:path\.)?sep)\s*\)\.join\(\s*['"]\/['"]\s*\)|\.replace\(\s*\/(?:\\\\|\[\\\\\/\]|\[\/\\\\\])\+?\/g\s*,\s*['"`]\/['"`]\s*\)/;
const CUTS_UNIT = /\^\\?\/\(\[[A-Za-z-]+\]\)|\^\[\\\\\/\]\(\[/;
const INSIDE = /startsWith\(\s*[\w.()]*\s*\+\s*(?:path\.)?sep\b|startsWith\(\s*`\$\{[^`]*\}(?:\/|\$\{(?:path\.)?sep\})`|startsWith\(\s*\w+\s*\+\s*'\/'|startsWith\(\s*['"]\.\.['"]\s*\)|startsWith\(\s*`\.\.\$/;
const HOME_MADE = /(?:function\s+|const\s+)(samePath|sameFile|mismaRuta|isInside\w*|dentroDe\w*|estaAdentro)\b\s*(?:\(|=\s*\(|=\s*\w+\s*=>)/;
const CALLS_SHARED = /\b(?:samePath|sameResolvedPath|sameFile|isInside|relativeInside|insideOf)\(/;
// lo guardado en disco que trae rutas de afuera: el marcador, el camino corto, las aperturas y el registro de empujes
const STORED = /'active'|'adhoc'|ACTIVE_DIR|ADHOC_DIR|marker(?:File)?Path\(|gates\.log|run-open\.json|unpushed-commits/;
// la lectura y el `JSON.parse` pueden ir en dos pasos, con el manejo del error en el medio
const STORED_LINES_BEFORE = 7;

/** El cuerpo de la función que empieza en `lines[i]`: hasta la llave que cierra con la misma sangría, o ese renglón. */
function bodyFrom(lines, i) {
  if (!/\{\s*$/.test(lines[i])) return lines[i];
  const indent = /^\s*/.exec(lines[i])[0];
  const end = lines.findIndex((l, j) => j > i && l.startsWith(`${indent}}`));
  return lines.slice(i, end < 0 ? i + 1 : end + 1).join('\n');
}

/** Qué clase de comparación propia hay en el renglón `i`, o null. */
function ownRule(lines, i) {
  const l = lines[i];
  if (!l.trim()) return null;
  // el último tramo de una ruta, o una relativa que ya salió de `path.relative`, no compara dos rutas
  const onlyName = /basename\(|split\('\/'\)\.pop\(\)/.test(l);
  const alreadyRelative = /path\.relative\(|\b(rel|capa|specRel)\w*\.split\(/.test(l);
  if (TO_SLASHES.test(l) && !onlyName && !alreadyRelative) return 'barras';
  if (CUTS_UNIT.test(l)) return 'unidad';
  if (INSIDE.test(l)) return 'adentro';
  const lower = /toLowerCase\(\)/.test(l);
  if (lower && !/basename/.test(l) && (/win32|darwin|enWindows|enWin\b|sinMayus|insensi|\bwin\b/i.test(l) || /path\.resolve\([^;]*toLowerCase/.test(l))) return 'mayúsculas';
  if (/toLowerCase\(\)\s*[!=]==?\s*.*toLowerCase\(\)/.test(l) && /path|ruta|dir|root|raiz|repo|file|real/i.test(l)) return 'igualdad';
  const own = HOME_MADE.exec(l);
  if (own) {
    const body = bodyFrom(lines, i);
    if (!CALLS_SHARED.test(body.slice(body.indexOf(own[0]) + own[0].length))) return 'función propia';
  }
  // el marcador o un registro leído crudo: sus rutas se usan sin pasar por la forma nativa
  if (/JSON\.parse\(/.test(l) && STORED.test(lines.slice(Math.max(0, i - STORED_LINES_BEFORE), i + 1).join('\n'))
    && !/nativeRecord|marcadorConRutas|conRutas\(/.test(lines.slice(i, i + 2).join('\n'))) return 'lectura cruda';
  return null;
}

/** Los renglones con una comparación propia en un texto: `[{ line, kind, text }]`. */
function ownComparisons(text) {
  const lines = codeLines(text);
  return lines.map((l, i) => ({ line: i + 1, kind: ownRule(lines, i), text: l.trim() })).filter((x) => x.kind);
}

/** La cuenta del árbol: `{ found: { archivo: renglones }, unused: excepciones que no encontraron su renglón }`. */
function countTree(files = watchedFiles(), exceptions = EXCEPTIONS, textOf = read) {
  const found = {};
  const used = new Set();
  for (const f of files) {
    const left = ownComparisons(textOf(f)).filter((x) => {
      const e = exceptions.find((y) => y.file === f && x.text.includes(y.text));
      if (e) used.add(e);
      return !e;
    });
    if (left.length) found[f] = left;
  }
  return { found, unused: exceptions.filter((e) => !used.has(e)) };
}

/** Los problemas de una cuenta contra la línea de base, en renglones para leer. Vacío = está igual. */
function problemsAgainst(counted, baseline) {
  const out = [];
  for (const f of new Set([...Object.keys(counted.found), ...Object.keys(baseline)])) {
    const now = (counted.found[f] || []).length;
    const before = baseline[f] || 0;
    if (now > before) {
      out.push(`${f}: ${now} comparaciones de rutas propias, la línea de base dice ${before}. Usá nativePath (path-shape.js) y samePath / isInside (path-resolver.js):`
        + counted.found[f].map((x) => `\n    ${f}:${x.line} (${x.kind}) ${x.text.slice(0, 140)}`).join(''));
    } else if (now < before) out.push(`${f}: bajó de ${before} a ${now}: bajá también la línea de base`);
  }
  for (const e of counted.unused) out.push(`${e.file}: la excepción «${e.text}» ya no encuentra su renglón: sacala`);
  return out;
}

/** La línea de base en una sola tabla: el archivo la agrupa por la parte de la historia que la baja. */
const flatBaseline = (doc) => Object.assign({}, ...Object.values(doc.pending));

if (process.argv.includes('--list')) {
  const { found, unused } = countTree();
  for (const [f, rows] of Object.entries(found)) for (const x of rows) process.stdout.write(`${f}:${x.line} (${x.kind}) ${x.text}\n`);
  for (const e of unused) process.stdout.write(`sin uso: ${e.file} «${e.text}»\n`);
  process.exit(0);
}

const test = require('node:test');
const assert = require('node:assert/strict');

const load = (rel) => require(path.join(ROOT, ...rel.split('/')));
const R = load(`${SKILL}/lib/path-resolver.js`);

// Mutación: sumar `a.startsWith(b + path.sep)` en un freno, o borrar un renglón de la línea de base.
test('@story-10.25 @ac-26 T25 Frenos_ComparacionesDeRutaPropias_SoloBajan', () => {
  const baseline = flatBaseline(JSON.parse(fs.readFileSync(BASELINE_FILE, 'utf8')));
  assert.deepEqual(problemsAgainst(countTree(), baseline), []);
  // un freno no espera a nadie, salvo el de escrituras por consola, que va en la última parte
  const brakes = brakeFiles().filter((f) => f !== `${SKILL}/on-bash-write-gate.js`);
  assert.deepEqual(Object.keys(baseline).filter((f) => brakes.includes(f)), [], 'un freno en la línea de base');
  for (const e of EXCEPTIONS) assert.ok(String(e.why || '').length > 10, `${e.file}: la excepción «${e.text}» no dice por qué`);
});

test('@story-10.25 @ac-26 T25 una comparación sembrada da rojo con su archivo y su renglón, y una de menos pide bajar la base', () => {
  const file = `${SKILL}/lib/de-juguete.js`;
  const count = (text, exceptions = []) => countTree([file], exceptions, () => text);
  const seeds = {
    barras: "const a = p.replace(/\\\\/g, '/');",
    unidad: "const a = p.replace(/^\\/([a-z])\\//, '$1:/');",
    adentro: 'const a = p.startsWith(root + path.sep);',
    mayúsculas: "const a = process.platform === 'win32' ? p.toLowerCase() : p;",
    igualdad: 'const a = file.toLowerCase() === root.toLowerCase();',
    'función propia': 'const mismaRuta = (a, b) => a === b;',
    'lectura cruda': "const m = JSON.parse(fs.readFileSync(path.join(dir, 'active', f), 'utf8'));",
  };
  for (const [kind, line] of Object.entries(seeds)) {
    const c = count(`'use strict';\n${line}\n`);
    assert.deepEqual((c.found[file] || []).map((x) => [x.line, x.kind]), [[2, kind]], line);
    assert.match(problemsAgainst(c, {})[0], /de-juguete\.js:2 /, line);
  }
  // la lectura en dos pasos, y con la carpeta en una constante
  for (const twoSteps of ["  try { t = fs.readFileSync(path.join(d, 'active', f), 'utf8'); } catch (e) {\n    return null;\n  }\n  try {\n    const m = JSON.parse(t);",
    "const m = JSON.parse(fs.readFileSync(path.join(ACTIVE_DIR, f), 'utf8'));"]) {
    assert.deepEqual((count(twoSteps).found[file] || []).map((x) => x.kind), ['lectura cruda'], twoSteps);
  }
  const one = count(seeds.adentro);
  assert.deepEqual(problemsAgainst(one, { [file]: 1 }), [], 'igual que la base');
  assert.match(problemsAgainst(one, { [file]: 2 })[0], /bajó de 2 a 1/);
  assert.match(problemsAgainst(count('', [{ file, text: 'nada', why: 'x' }]), {})[0], /ya no encuentra su renglón/);
  // lo que llama a la común, un comentario y una lectura que pasa por la forma nativa no cuentan
  for (const fine of ['const mismaRuta = (a, b) => R.samePath(a, b);', '// p.startsWith(root + path.sep)',
    "const m = nativeRecord(JSON.parse(fs.readFileSync(path.join(dir, 'active', f), 'utf8')));",
    'function isInside(root, file) {\n  return R.isInside(file, root);\n}']) {
    assert.deepEqual(count(fine).found, {}, fine);
  }
});

// La cuenta en cero: con la última parte de la historia adentro, ningún freno ni biblioteca (menos el de producción) compara
// rutas con una regla propia, y la línea de base queda vacía. Mutación: sumar un renglón a la línea de base, o una
// comparación propia en cualquier freno.
test('@story-10.25 @ac-26 T34 Frenos_LineaDeBaseDeRutas_EnCero', () => {
  const doc = JSON.parse(fs.readFileSync(BASELINE_FILE, 'utf8'));
  assert.deepEqual(flatBaseline(doc), {}, 'la línea de base tiene renglones');
  const { found, unused } = countTree();
  assert.deepEqual(Object.entries(found).map(([f, rows]) => `${f}: ${rows.length}`), []);
  assert.deepEqual(unused.map((e) => e.file), []);
});

// Las mismas rutas en las tres formas. Mutación: que una función deje de pasar por `nativePath` en Windows.
const THREE = { nativa: 'C:\\lab\\repo', barras: 'C:/lab/repo', 'Git Bash': '/c/lab/repo' };

// El marcador y el camino corto guardados por una consola de Git Bash, por un programa de Windows o a mano: el freno los
// lee con la regla común y decide igual. Sin hora guardada: un registro sin hora no vence. Mutación: que `readJson` o `leerArchivoDeCarril` de story-gate-io lean crudo, o que `carrilesQueLleva` no reenvíe la plataforma.
test('@story-10.25 @ac-28 T35 Frenos_RutaGuardadaDeGitBash_MismoVeredicto', () => {
  const os = require('os');
  const io = load(`${SKILL}/lib/story-gate-io.js`);
  const native = 'C:\\lab\\repo';
  const verdicts = {};
  for (const [name, p] of Object.entries(THREE)) {
    const state = fs.mkdtempSync(path.join(os.tmpdir(), 'bps-t35-'));
    try {
      fs.mkdirSync(path.join(state, 'active'), { recursive: true });
      fs.mkdirSync(path.join(state, 'adhoc'), { recursive: true });
      fs.writeFileSync(path.join(state, 'active', 'ses.json'), JSON.stringify({ storyId: '10.25', repoPath: p, allowedFiles: [`${p}/src/a.js`] }));
      fs.writeFileSync(path.join(state, 'adhoc', 'ses.json'), JSON.stringify({ reason: 'arreglo', repo: p, files: [`${p}/src/a.js`] }));
      const m = io.readMarker(state, 'ses', { platform: 'win32' });
      const a = io.carrilVigente(state, 'ses', { platform: 'win32' });
      assert.ok(m && a, `forma ${name}: no leyó el marcador o el carril`);
      assert.equal(m.repoPath, native, `marcador, forma ${name}`);
      assert.equal(a.repo, native, `carril, forma ${name}`);
      assert.deepEqual(m.allowedFiles, ['C:\\lab\\repo\\src\\a.js'], `lista del marcador, forma ${name}`);
      assert.deepEqual(a.files, ['C:\\lab\\repo\\src\\a.js'], `lista del carril, forma ${name}`);
      // el lector que usan los frenos (`readAdhoc` con la carpeta pasa por acá) lee igual
      const lleva = io.carrilesQueLleva(state, 'ses', { platform: 'win32' }).carriles;
      assert.deepEqual(lleva.map((c) => c.carril.repo), [native], `carriles que lleva, forma ${name}`);
      const elegido = io.carrilDeLaSesion(state, 'ses', { platform: 'win32' });
      assert.equal(elegido && elegido.carril.repo, native, `carril de la sesión, forma ${name}`);
      assert.deepEqual(elegido.carril.files, a.files, `lista del carril de la sesión, forma ${name}`);
      // el veredicto sobre el mismo archivo, escrito por la consola en cualquiera de las tres formas
      verdicts[name] = Object.values(THREE).map((q) => [
        R.isInside(`${q}/src/a.js`, m.repoPath, 'win32'),
        R.isInside(`${q}-otro/a.js`, a.repo, 'win32'),
        a.files.some((f) => R.samePath(f, `${q}/src/a.js`, 'win32')),
      ]);
    } finally { fs.rmSync(state, { recursive: true, force: true }); }
  }
  for (const v of Object.values(verdicts)) assert.deepEqual(v, [[true, false, true], [true, false, true], [true, false, true]]);
});

test('@story-10.25 @ac-27 T26 Frenos_TresFormasDeLaMismaRuta_MismoVeredicto: las funciones que comparan', () => {
  const root = 'C:\\lab\\repo';
  const homeOrder = {   // las que reciben (raíz, archivo)
    'installed-tree': load(`${SKILL}/lib/installed-tree.js`).isInside,
    'atdd-preedit': load(`${SKILL}/lib/atdd-preedit.js`).isInside,
    'coordination-writes': load('scripts/lib/coordination-writes.js').isInside,
  };
  const { mismaRuta } = load(`${SKILL}/lib/open-runs.js`);
  for (const [name, p] of Object.entries(THREE)) {
    const file = `${p}/src/a.js`;
    assert.ok(R.samePath(p, root, 'win32'), `samePath, forma ${name}`);
    assert.ok(R.isInside(file, root, 'win32'), `isInside, forma ${name}`);
    assert.ok(R.isInside('C:\\lab\\repo\\src\\a.js', p, 'win32'), `isInside con la raíz en forma ${name}`);
    assert.ok(!R.isInside('C:\\lab\\repo-otro\\a.js', p, 'win32'), `otra carpeta con el mismo principio, forma ${name}`);
    for (const [what, own] of Object.entries(homeOrder)) {
      assert.ok(own(root, file, 'win32'), `${what}, forma ${name}`);
      assert.ok(!own(root, `${p}-otro/a.js`, 'win32'), `${what}, otra carpeta en forma ${name}`);
    }
    assert.ok(mismaRuta(p, root, 'win32'), `open-runs, forma ${name}`);
  }
});

/**
 * Los frenos que no deciden por una ruta, con el motivo. Los demás tienen sus filas de las tres formas en
 * `46-path-shapes.json`, que el banco corre en la Windows de la CI.
 */
const NO_PATHS = {
  'on-advisor-cap.js': 'cuenta las vueltas de revisores de la sesión: la encuentra por su identificador, no por una carpeta',
  'session-cap-guard.js': 'cuenta las sesiones de fondo de la máquina: la carpeta del evento sólo se muestra en el aviso',
  'agile-pass-turn.js': 'da el turno del pase por el identificador de la sesión',
  'coordination-fill-gate.js': 'cuenta los puestos libres de la máquina, sin mirar la carpeta de la sesión',
  'background-question-guard.js': 'la única regla por ruta sale de la configuración administrada de la máquina, que un caso del banco no puede poner: la mide background-question-guard.test.js',
  'on-bash-write-after.js': 'compara rutas de la foto que sacó el propio arnés, no las del evento: las mide bash-write-after.test.js',
};

test('@story-10.25 @ac-27 T26 cada freno de la lista tiene en el banco sus filas de las tres formas, o dice por qué no mira rutas', () => {
  const rows = JSON.parse(fs.readFileSync(SHAPES_FILE, 'utf8')).hooks;
  const specs = [...new Set(JSON.parse(read('scripts/setup/hooks-list.json')).hooks.filter((h) => h.effect === 'blocks').map((h) => h.spec))];
  const nameOf = (spec) => posix.basename(spec.replace('@tcg:', ''));
  const missing = [];
  for (const name of specs.map(nameOf)) {
    if (name === posix.basename(PRODUCTION) || NO_PATHS[name]) continue;
    const cases = rows.filter((h) => h.script.endsWith(`/${name}`)).flatMap((h) => h.cases);
    for (const shape of ['BACKSLASH', 'SLASH', 'MSYS']) {
      const mine = cases.filter((c) => (c.so || []).includes('win32') && JSON.stringify(c.stdin).includes(`_${shape}}`));
      if (!mine.some((c) => c.type === 'must-block')) missing.push(`${name}: sin un caso que frene con \${FIXTURE_${shape}}`);
      if (!mine.some((c) => /^must-(not-block|stay-quiet)$/.test(c.type))) missing.push(`${name}: sin un caso que pase con \${FIXTURE_${shape}}`);
    }
  }
  assert.deepEqual(missing, []);
  for (const [name, why] of Object.entries(NO_PATHS)) {
    assert.ok(specs.some((s) => nameOf(s) === name), `${name}: declarado sin rutas y no está en la lista de ganchos`);
    assert.ok(why.length > 10, `${name}: no dice por qué`);
  }
});

// ── Los casos del banco escriben las rutas en la forma común ─────────────────────────────────────────────────────────
// Un caso que arma su registro con `pwd -W` o `cygpath -w` pasa en Windows porque le da al freno la ruta ya en la forma
// que el freno sabe comparar: tapa que el freno no lee las otras dos. En la forma común (`pwd`, `pwd -P`) el registro
// llega como lo escribe Git Bash (`/c/…`), y el freno tiene que leerlo con la regla común. `46-path-shapes.json` arma sus
// tres formas con `${FIXTURE_*}` y `${SANDBOX_HOME_*}`, que no son una ruta escrita: no los mira esta prueba.
const BANK_DIR = path.join(ROOT, 'scripts', 'controls-bench', 'cases', 'hooks');
// `pwd -W`, `cygpath` a la Windows (`-w`, `-m`, `-aw`, `--windows`, `--mixed`), `cmd //c cd` y una unidad escrita a mano
// (`C:\`, `C:/`), no precedida de `\` ni de una letra.
// Quedan afuera, a sabiendas, las que también le dan al freno la forma de Windows pero no se distinguen de un uso común:
// `process.cwd()` en un `node -e` y `$FIXTURE`, `${FIXTURE}` o `$HOME`, que el banco entrega como `C:/…`. Los usan cientos
// de casos para cosas que no son el registro de un freno; frenarlos pediría una lista que no se podría leer.
const WINDOWS_FORM = /pwd\s+-W|cygpath\s+(?:-[a-z]*[wm][a-z]*|--windows|--mixed)\b|cmd\s+\/\/c\s+cd\b|(?<![A-Za-z0-9_$\\])[A-Za-z]:[\\/]/;
// donde un caso le da rutas al freno; del evento sólo la carpeta y el archivo: el texto del comando es lo que el freno juzga
const CASE_FIELDS = ['setup', 'env', 'script', 'files'];
const EVENT_PATHS = (stdin) => [stdin && stdin.cwd, ...['file_path', 'notebook_path'].map((k) => stdin && stdin.tool_input && stdin.tool_input[k])];

/**
 * Los casos que escriben una ruta a la Windows y no se la dan al freno para comparar, cada uno con su motivo. Un caso de la
 * lista que ya no la usa da rojo: la lista no tapa lo que venga.
 */
const BANK_WAITING = [
  // las que no son una ruta para pasarle al freno
  { file: '49-harness-startup.json', id: 'copia-fija-que-no-arranca-cae-al-respaldo-y-sale-0', why: 'cygpath -w convierte la ruta del guion para lanzarlo con pwsh: no es una ruta que el freno compare' },
  { file: '01-frenos-duros.json', id: 'ps-git-add-A-en-agent-skills-con-cwd-de-windows', why: 'una carpeta inventada en el evento: prueba que el freno lee una carpeta de Windows escrita con «\\», no una carpeta del banco' },
];

/** Los casos con una ruta a la Windows: `[{ file, id, where }]`. `files` es `{ nombre: texto del archivo }`. */
function windowsFormCases(files) {
  const out = [];
  for (const [file, text] of Object.entries(files)) {
    let doc;
    try { doc = JSON.parse(text); } catch (_) { continue; }
    for (const h of doc.hooks || []) {
      for (const c of h.cases || []) {
        const where = CASE_FIELDS.filter((k) => c[k] !== undefined && WINDOWS_FORM.test(typeof c[k] === 'string' ? c[k] : JSON.stringify(c[k])));
        if (EVENT_PATHS(c.stdin).some((v) => typeof v === 'string' && WINDOWS_FORM.test(v))) where.push('stdin');
        // lo que el gancho prepara para todos sus casos también llega a cada uno
        for (const k of ['setup', 'env']) if (h[k] !== undefined && WINDOWS_FORM.test(JSON.stringify(h[k]))) where.push(`gancho.${k}`);
        if (where.length) out.push({ file, id: c.id, where });
      }
    }
  }
  return out;
}

/** Los problemas del banco contra la lista de los que esperan, en renglones para leer. Vacío = está bien. */
function bankProblems(files, waiting = BANK_WAITING) {
  const found = windowsFormCases(files);
  const listed = (x) => waiting.some((w) => w.file === x.file && w.id === x.id);
  const out = found.filter((x) => !listed(x)).map((x) => `${x.file} «${x.id}»: escribe la ruta a la Windows en ${x.where.join(', ')} (pwd -W, cygpath -w, una unidad a mano). Usá la forma común (pwd, pwd -P) y que el freno compare con la regla común`);
  for (const w of waiting) {
    if (!found.some((x) => x.file === w.file && x.id === w.id)) out.push(`${w.file} «${w.id}»: está en la lista de los que esperan y ya no escribe la ruta a la Windows: sacalo de la lista`);
  }
  return out;
}

const bankFiles = () => Object.fromEntries(fs.readdirSync(BANK_DIR).filter((f) => f.endsWith('.json')).sort().map((f) => [f, fs.readFileSync(path.join(BANK_DIR, f), 'utf8')]));

// Mutación: volver a `$(pwd -W 2>/dev/null || pwd -P)` en un caso de 70-freno-de-guardar.json, o sacar uno de la lista.
test('@story-10.25 @ac-28 T27 Banco_CasoConRutaALaWindows_Rojo', () => {
  assert.deepEqual(bankProblems(bankFiles()), []);
  for (const w of BANK_WAITING) assert.ok(String(w.why || '').length > 10, `${w.file} «${w.id}»: no dice por qué espera`);
});

test('@story-10.25 @ac-28 T27 un caso de juguete con la ruta a la Windows da rojo con su archivo y su id, y uno de la lista que ya no la usa también', () => {
  const caso = (id, extra) => JSON.stringify({ hooks: [{ script: 'x.js', cases: [Object.assign({ id, type: 'must-block', stdin: {} }, extra)] }] });
  const sembrados = {
    'pwd -W': { setup: ['R="$(pwd -W 2>/dev/null || pwd -P)"'] },
    'cygpath -w': { setup: ['R="$(cygpath -w "$PWD")"'] },
    'cygpath -m': { setup: 'R=$(cygpath -m .)' },
    'cygpath -aw': { setup: ['R="$(cygpath -aw .)"'] },
    'cygpath --windows': { setup: ['R="$(cygpath --windows "$PWD")"'] },
    'cmd //c cd': { setup: ['R=$(cmd //c cd)'] },
    'unidad en env': { env: { REPO: 'C:\\lab\\repo' } },
    'unidad en files': { files: { 'a.json': '{"repo":"D:/lab"}' } },
    'unidad en la carpeta del evento': { stdin: { cwd: 'C:\\lab' } },
    'unidad en el archivo del evento': { stdin: { tool_input: { file_path: 'C:/lab/a.js' } } },
  };
  for (const [what, extra] of Object.entries(sembrados)) {
    const p = bankProblems({ '99-de-juguete.json': caso('caso-de-juguete', extra) }, []);
    assert.equal(p.length, 1, what);
    assert.match(p[0], /^99-de-juguete\.json «caso-de-juguete»: escribe la ruta a la Windows/, what);
  }
  // lo que prepara el gancho para todos sus casos
  const delGancho = JSON.stringify({ hooks: [{ script: 'x.js', env: { REPO: 'C:/lab' }, cases: [{ id: 'caso-de-juguete', type: 'must-block', stdin: {} }] }] });
  assert.match(bankProblems({ '99-de-juguete.json': delGancho }, [])[0] || '', /«caso-de-juguete»: escribe la ruta a la Windows en gancho\.env/);
  // lo que no es una ruta para el freno: el texto del comando, un `\n:` dentro de un guion, `${FIXTURE_BACKSLASH}`
  for (const fine of [{ stdin: { tool_input: { command: 'git -C C:\\lab add -A' } } }, { setup: ['printf "a\\n:b"'] },
    { stdin: { cwd: '${FIXTURE_BACKSLASH}' } }, { setup: ['R="$(pwd -P)"'] }]) {
    assert.deepEqual(bankProblems({ '99-de-juguete.json': caso('limpio', fine) }, []), [], JSON.stringify(fine));
  }
  const listado = [{ file: '99-de-juguete.json', id: 'limpio', why: 'espera a su freno' }];
  assert.match(bankProblems({ '99-de-juguete.json': caso('limpio', { setup: ['R="$(pwd -P)"'] }) }, listado)[0], /ya no escribe la ruta a la Windows: sacalo de la lista/);
  assert.deepEqual(bankProblems({ '99-de-juguete.json': caso('limpio', { setup: ['R="$(pwd -W)"'] }) }, listado), []);
});

test('Frenos_LaneCoversAlcanza — los renglones «lane-covers:» de esta suite cubren cada freno, biblioteca y archivo que recorre', () => {
  const { laneCovers } = require(path.join(ROOT, 'scripts', 'tools', 'test-changed.js'));
  const cubre = laneCovers(fs.readFileSync(__filename, 'utf8'));
  const banco = fs.readdirSync(BANK_DIR).filter((f) => f.endsWith('.json')).map((f) => `scripts/controls-bench/cases/hooks/${f}`);
  // todo lo que lee el recorrido, no sólo lo que cuenta: un archivo intermedio decide con sus `require` qué se mira
  const leidos = new Set(brakeFiles());
  const cola = [...leidos];
  while (cola.length) for (const f of loadedBy(cola.shift())) if (!leidos.has(f) && f !== PRODUCTION) { leidos.add(f); cola.push(f); }
  // una ruta armada que sale del repo no es de este repo: no la elige ningún cambio suyo
  for (const f of leidos) if (f.startsWith('../')) leidos.delete(f);
  const recorre = [...new Set([...leidos, ...banco, 'scripts/setup/hooks-list.json',
    'scripts/production/guard-libs/sources.json', 'scripts/tests/fixtures/brakes-path-shape-baseline.json'])];
  assert.ok(recorre.length > 50, `muy pocos archivos (${recorre.length}): la lista no es la del repo`);
  const sinCubrir = recorre.filter((f) => !cubre.some((re) => re.test(f)));
  assert.deepStrictEqual(sinCubrir, [], `sumá un renglón «lane-covers:» para: ${sinCubrir.join(', ')}`);
});
