'use strict';
/**
 * ci-red-lane.js — el arreglo de un rojo de CI de un pedido abierto y ya revisado (la firma `adhoc-lane:ci-rojo`).
 *
 * Un rojo chico de la compilación de un pedido (una clave mal puesta en un manifiesto) no paga una corrida entera: se
 * abre un camino corto atado al pedido y al control que falló, sin plan ni revisores, con un tope de 3 archivos, pruebas
 * incluidas. Lo que lo protege es su alcance y los controles de CI corridos otra vez en local antes de guardar.
 *
 *   · `validarApertura(...)`  `{ ciRojo }` o `{ problema }`. Abre sólo sobre un pedido que la espera de la compilación
 *                             de ESTA sesión vio en rojo (la de la corrida o la del camino corto común), con la lista dentro del
 *                             repo de ese pedido, sin archivos sensibles (van con su firma de control), sin la compilación
 *                             ni la configuración del arnés del repo, sin ninguna ruta de la lista de riesgo alto
 *                             (risk-paths.js, la misma que frena la delegación: ni con el click de una persona), con el
 *                             control declarado para correr en local y con la punta del repo en el commit que dio rojo.
 *                             Anota la punta: el carril mide desde ahí, no desde `main`. Un pedido tiene hasta 2 arreglos
 *                             por este carril y hasta 3 archivos entre todos (los topes fijos del arnés): los cuenta el
 *                             registro del pedido. Devuelve también `archivos`, la lista relativa al repo con `/`.
 *   · `leerRegistro` / `anotarApertura` el registro de los arreglos de un pedido, `<estado>/ci-red-lane/<huella>-<pedido>.json`
 *                             (`<huella>`: 12 caracteres del sha1 de la raíz real del repo), con
 *                             `{ v: 1, pedido, repo, aperturas: [{ at, commit, archivos }] }`. Sobrevive al cierre del carril:
 *                             el tope es del pedido. Lo que no se lee o no se escribe no abre.
 *   · `frenoAlGuardar(carril)` `{ texto }` o null. Corre todos los controles de CI que el repo declara para correr en local
 *                             (lib/ci-local-checks.js), no sólo el que nombró la sesión: el nombre no se puede cotejar con
 *                             la etapa que falló en la compilación. Sin el control nombrado no abre, y si deja de estar, no guarda.
 *   · `esperaTrasEmpujar(...)` la lista para relanzar la espera de la compilación del pedido con la punta nueva; con
 *                             verde, la espera cierra el carril.
 *   · `lanzarDeFondo(...)`    escribe la lista y lanza de fondo lib/pr-build-wait.js por su ruta (el cierre de la corrida,
 *                             `adhoc ci-wait` y el cierre del camino corto común); `ramasDelCarril(adhoc)`, las ramas de un
 *                             camino corto que espera ese cierre.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const git = (repo, args) => spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', windowsHide: true });
const real = (p) => { try { return fs.realpathSync(p); } catch (_) { return path.resolve(p); } };

// la compilación del repo y la configuración del arnés (donde se declaran los controles locales y sus paquetes): tocarlas
// apagaría el control en rojo en vez de arreglarlo
// de cada plataforma del arnés, con sus plantillas y las carpetas que sus pipelines incluyen (`azure-pipelines/` en cualquier
// nivel; las demás, en la raíz): los `.yml` de `templates/` (y sus subcarpetas) en la raíz o en `ci/` o `build/`. Un
// `templates/` más adentro (los de un chart de Helm) no es de la compilación. Los nombres de las plataformas van en un
// solo renglón: el núcleo no los suma
const DE_LA_COMPILACION = [/^\.tycon\//i, /^\.github\/(?:workflows|actions)\//i, /(?:^|\/)\.gitlab-ci\.ya?ml$/i, /^\.gitlab\//i,
  /(?:^|\/)azure-pipelines[^/]*\.ya?ml$/i, /^pipelines\/.*\.ya?ml$/i, /(?:^|\/)\.?azure-pipelines\//i, /^\.pipelines\//i,
  /^(?:(?:ci|build)\/)?templates\/(?:.*\/)?[^/]*\.ya?ml$/i];

// los arreglos por este carril que admite un pedido (D19: fijo, no se configura)
const TOPE_ARREGLOS = 2;

/** El archivo del registro de los arreglos de un pedido de `repo`. */
function archivoDelRegistro(stateDir, repo, pedido) {
  const huella = require('crypto').createHash('sha1').update(real(repo)).digest('hex').slice(0, 12);
  return path.join(stateDir, 'ci-red-lane', `${huella}-${Number(pedido)}.json`);
}

/** El registro de los arreglos de un pedido: `{ registro }` (vacío si no hubo ninguno) o `{ problema }`. */
function leerRegistro(stateDir, repo, pedido) {
  const vacio = { v: 1, pedido: Number(pedido), repo: real(repo), aperturas: [] };
  let texto;
  try { texto = fs.readFileSync(archivoDelRegistro(stateDir, repo, pedido), 'utf8'); } catch (e) {
    return e.code === 'ENOENT' ? { registro: vacio } : { problema: `no pude leer los arreglos anteriores de este pedido (${e.code || e.message})` };
  }
  try {
    const r = JSON.parse(texto);
    if (!r || !Array.isArray(r.aperturas) || r.aperturas.some((a) => !a || !Array.isArray(a.archivos))) throw new Error('no tiene la forma del registro');
    return { registro: r };
  } catch (e) { return { problema: `no pude leer los arreglos anteriores de este pedido (${e.message})` }; }
}

/**
 * Anota un arreglo que abre (o vuelve a abrir) en el registro de su pedido, en un archivo aparte que se renombra. Va
 * antes del marcador del carril: `{ ok: true }` o `{ problema }`, y sin anotarlo el carril no abre.
 */
function anotarApertura({ stateDir, ciRojo, archivos }) {
  const l = leerRegistro(stateDir, ciRojo.repo, ciRojo.pedido);
  if (l.problema) return { problema: `no pude anotar este arreglo en el pedido: ${l.problema}` };
  const archivo = archivoDelRegistro(stateDir, ciRojo.repo, ciRojo.pedido);
  const registro = { ...l.registro, aperturas: [...l.registro.aperturas, { at: new Date().toISOString(), commit: (ciRojo.puntas || {})[ciRojo.repo] || null, archivos }] };
  const tmp = `${archivo}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(path.dirname(archivo), { recursive: true });
    fs.writeFileSync(tmp, `${JSON.stringify(registro, null, 2)}\n`);
    fs.renameSync(tmp, archivo);
    return { ok: true };
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch (_) { /* no quedó */ }
    return { problema: `no pude anotar este arreglo en el pedido (${e.code || e.message})` };
  }
}

/** Los topes del pedido con la lista nueva: `{ problema }` o null. */
function topesDelPedido(stateDir, repo, pedido, rels, tope) {
  const l = leerRegistro(stateDir, repo, pedido);
  if (l.problema) return { problema: `${l.problema}: sin medir no abre` };
  const { aperturas } = l.registro;
  if (aperturas.length >= TOPE_ARREGLOS) return { problema: `llegó al tope de ${TOPE_ARREGLOS} arreglos de la CI en este pedido (#${pedido}); lo mira una persona` };
  const usados = [...new Set(aperturas.flatMap((a) => a.archivos))];
  const union = new Set([...usados, ...rels]);
  if (union.size > tope) return { problema: `con esta lista pasaría de ${tope} archivos en el pedido #${pedido} entre sus arreglos de la CI (ya usados: ${usados.join(', ')}): esto va por el camino corto común o por una historia` };
  return null;
}

/**
 * Los resultados de las esperas de la compilación de la sesión: la de la corrida (`<sesión>-resultado.json`), la del
 * camino corto común (`<sesión>-adhoc-resultado.json`) y las de después de empujar el arreglo de un rojo, una por pedido
 * (`<sesión>-ci-red-<huella del repo>-<pedido>-resultado.json`), cada una en su archivo para que una no pise el rojo de otra.
 * `{ resultados }` con al menos uno, o `{ problema }`.
 */
function resultadosDeLaSesion(stateDir, sesion) {
  const resultados = [];
  let delArreglo = [];
  try { delArreglo = fs.readdirSync(path.join(stateDir, 'pr-build-wait')).filter((f) => f.startsWith(`${sesion}-ci-red-`) && f.endsWith('-resultado.json')).sort(); } catch (_) { /* sin carpeta: no hay ninguna */ }
  for (const nombre of [`${sesion}-resultado.json`, `${sesion}-adhoc-resultado.json`, ...delArreglo]) {
    try { resultados.push(JSON.parse(fs.readFileSync(path.join(stateDir, 'pr-build-wait', nombre), 'utf8'))); } catch (e) {
      if (e.code !== 'ENOENT') return { problema: `no pude leer la espera de la compilación de esta sesión (${e.message})` };
    }
  }
  if (!resultados.length) return { problema: 'esta sesión no tiene una espera de compilación terminada: el arreglo de un rojo de CI se abre sobre un pedido que la espera vio en rojo (marker.js clear la lanza)' };
  return { resultados };
}

/**
 * La ruta real de la carpeta de `f`, aunque todavía no exista: la de su carpeta más cercana que existe (con los enlaces
 * resueltos, como `/tmp` en la Mac) con lo que falta agregado, más el nombre del archivo.
 */
function rutaReal(f) {
  const resto = [path.basename(f)];
  let carpeta = path.resolve(path.dirname(f));
  for (;;) {
    try { return path.join(fs.realpathSync(carpeta), ...resto); } catch (_) {
      const arriba = path.dirname(carpeta);
      if (arriba === carpeta) return path.resolve(f);
      resto.unshift(path.basename(carpeta));
      carpeta = arriba;
    }
  }
}

/** ¿`f` queda fuera de `repo`? Una carpeta del repo que se llama «..algo» es del repo. */
function fueraDelRepo(repo, f) {
  const rel = path.relative(repo, rutaReal(f));
  return rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel);
}

const POR_OTRO_LADO = 'esto no va por el arreglo de la CI: abrilo como camino corto común, que pide revisores y pase';

/**
 * `{ problema, regla }` si la lista toca una ruta de riesgo alto (`riesgoDeArchivos` de risk-paths.js), o null. Lo que no
 * se pudo medir cuenta como riesgo alto: en duda, no abre.
 */
function riesgoAlto(riesgo, rels, repo) {
  let r;
  try { r = riesgo(rels, repo); } catch (e) { r = { value: true, rule: 'no-pude-saber', file: null, reason: e.message }; }
  if (!r || !r.value) return null;
  if (!r.file) return { regla: r.rule || 'no-pude-saber', problema: `no pude saber si la lista toca riesgo alto (${r.reason || 'sin respuesta'}): sin medir no abre; ${POR_OTRO_LADO}` };
  return { regla: r.rule, problema: `la lista toca riesgo alto (regla: ${r.rule}, ${r.file}): ${POR_OTRO_LADO}` };
}

/**
 * ¿Se puede abrir el arreglo? `pedido` (número), `control` (el nombre del control que falló), `allowedFiles` (absolutas),
 * `tope` (de archivos, pruebas incluidas).
 */
function validarApertura({ stateDir, sesion, pedido, control, allowedFiles = [], tope, controlesDe = (repo) => require('./ci-local-checks.js').controlesDe(repo),
  tieneArchivo = (repo, nombre) => require('./ci-local-checks.js').tieneArchivo(repo, nombre),
  riesgo = (rels, repo) => require('./risk-paths.js').riesgoDeArchivos(rels, { repo }) }) {
  const rs = resultadosDeLaSesion(stateDir, sesion);
  if (rs.problema) return { problema: rs.problema };
  const todos = rs.resultados.flatMap((r) => (r.pedidos || []).map((p) => ({ r, p })));
  // el mismo pedido visto por varias esperas cuenta una vez: la lectura firme (rojo o verde) gana a la que no leyó (una
  // espera que cortó o no midió no tapa un rojo), y entre las dos firmes o las dos no, la más nueva
  const firme = (x) => (x.p.veredicto === 'rojo' || x.p.veredicto === 'verde' ? 1 : 0);
  const gana = (a, b) => firme(a) !== firme(b) ? firme(a) > firme(b) : String(a.r.ts || '') > String(b.r.ts || '');
  const porRepo = new Map();
  for (const x of todos.filter(({ p }) => Number(p.numero) === Number(pedido))) {
    const k = real(x.p.repo);
    if (!porRepo.has(k) || gana(x, porRepo.get(k))) porRepo.set(k, x);
  }
  let candidatos = [...porRepo.values()];
  if (!candidatos.length) return { problema: `el pedido #${pedido} no es de la espera de compilación de esta sesión (${todos.map(({ p }) => `#${p.numero}`).join(', ') || 'ninguno'}): el arreglo de un rojo de CI va en la sesión que abrió el pedido` };
  // el mismo número en repos distintos (una historia con pedidos en varios repos): vale el del repo de los archivos
  if (candidatos.length > 1) {
    const delRepo = candidatos.filter(({ p }) => allowedFiles.length && allowedFiles.every((f) => !fueraDelRepo(real(p.repo), f)));
    if (delRepo.length !== 1) return { problema: `hay ${candidatos.length} pedidos #${pedido} en la espera de esta sesión (${candidatos.map(({ p }) => p.nombre).join(', ')}) y la lista de archivos no es de uno solo de sus repos: nombrá archivos de un solo repo` };
    candidatos = delRepo;
  }
  const { r, p } = candidatos[0];
  if (r.estado !== 'rojo' || p.veredicto !== 'rojo') return { problema: `la compilación del pedido #${pedido} no está en rojo (la espera dijo: ${p.veredicto}): no hay rojo que arreglar por esta vía` };
  if (!String(control || '').trim()) return { problema: '--check "<control que falló>" va con el nombre del control' };
  if (!allowedFiles.length) return { problema: 'la lista de archivos va con --file <ruta>, al menos uno' };
  if (allowedFiles.length > tope) return { problema: `la lista nombra ${allowedFiles.length} archivos y el arreglo de un rojo de CI llega hasta ${tope}, pruebas incluidas: esto va por el camino corto de siempre o por una historia` };
  const repo = real(p.repo);
  const fuera = allowedFiles.filter((f) => fueraDelRepo(repo, f));
  if (fuera.length) return { problema: `${fuera.length} archivo(s) de la lista no son del repo del pedido (${p.nombre}): ${fuera.slice(0, 3).join(', ')}` };
  const so = require('./save-ok.js');
  const rels = allowedFiles.map((f) => path.relative(repo, rutaReal(f)).split(path.sep).join('/'));
  const sensibles = rels.filter((rel) => so.esSensible(rel));
  if (sensibles.length) return { problema: `la lista toca lo sensible (${sensibles.join(', ')}): eso va con su firma de control, no por el arreglo de un rojo de CI` };
  const deLaCompilacion = rels.filter((rel) => DE_LA_COMPILACION.some((re) => re.test(rel)));
  if (deLaCompilacion.length) return { problema: `la lista toca la compilación o los controles del repo (${deLaCompilacion.join(', ')}): cambiarlos no arregla el rojo, lo apaga; va por el camino corto de siempre, con revisores` };
  // la lista entera de riesgo alto (la que frena la delegación), lo pida quien lo pida: este carril no tiene revisores
  const alto = riesgoAlto(riesgo, rels, repo);
  if (alto) return alto;
  const topes = topesDelPedido(stateDir, repo, pedido, rels, tope);
  if (topes) return topes;
  // el control que falló tiene que poder correr en local: es lo único que frena el arreglo antes de empujar
  const { controles, errores } = controlesDe(repo);
  if (errores.length) return { problema: `no pude leer los controles de CI que corren en local en ${p.nombre}: ${errores.join('; ')}` };
  const nombrado = controles.find((x) => x.nombre === String(control).trim());
  if (!nombrado) {
    const hay = controles.map((x) => `«${x.nombre}»`).join(', ');
    return { problema: `«${String(control).trim()}» no es un control de CI que ${p.nombre} declare para correr en local (${hay || 'no declara ninguno'}): sin él nada frena el arreglo antes de empujar, y va por el camino corto de siempre` };
  }
  // declarado con una condición que el repo no cumple: al guardar no correría, y nada frenaría el arreglo
  if (nombrado.whenFile && tieneArchivo(repo, nombrado.whenFile) !== true) {
    return { problema: `«${nombrado.nombre}» no corre en ${p.nombre}: pide ${nombrado.whenFile} en la raíz del repo, y sin correr no frena el arreglo; va por el camino corto de siempre` };
  }
  const punta = git(repo, ['rev-parse', 'HEAD']);
  if (punta.status !== 0) return { problema: `no pude leer la punta de ${p.nombre} (${String(punta.stderr || '').trim() || 'git no contestó'})` };
  const sha = punta.stdout.trim();
  if (p.commit && sha !== p.commit) return { problema: `la punta de ${p.nombre} (${sha.slice(0, 12)}) no es la que dio rojo (${String(p.commit).slice(0, 12)}): el arreglo se abre sobre el commit de la compilación en rojo` };
  return { ciRojo: { pedido: Number(pedido), control: String(control).trim(), repo, nombre: p.nombre, rama: p.rama || null, etapa: p.etapa || null, puntas: { [repo]: sha }, storyId: r.storyId || null }, archivos: rels };
}

/** El freno de guardar del arreglo: los controles de CI del repo, otra vez, en local. `{ texto }` o null. */
function frenoAlGuardar(carril, { correr = (repo, o) => require('./ci-local-checks.js').correr(repo, o), controlesDe = (repo) => require('./ci-local-checks.js').controlesDe(repo) } = {}) {
  const c = carril && carril.ciRojo;
  if (!c) return null;
  const { controles, errores } = controlesDe(c.repo);
  if (errores.length) return { texto: `🔒 GUARDAR: el arreglo del rojo de CI del pedido #${c.pedido} no puede correr el control que falló: ${errores.join('; ')}` };
  const declarado = controles.find((x) => x.nombre === c.control);
  // al abrir estaba declarado: si el repo dejó de declararlo, no hay con qué frenar el arreglo
  if (!declarado) return { texto: `🔒 GUARDAR: el control «${c.control}» ya no está declarado para correr en local en ${c.nombre}: sin él no se guarda el arreglo del rojo de CI del pedido #${c.pedido}` };
  const r = correr(c.repo, {});
  if (r.codigo !== 0) return { texto: `🔒 GUARDAR: el arreglo del rojo de CI del pedido #${c.pedido} todavía no pasa los controles de CI que corren en local: ${r.motivo}` };
  // uno que se saltó por su condición (`whenFile`) no es un verde
  if (!(r.corridos || []).includes(c.control)) return { texto: `🔒 GUARDAR: el control «${c.control}» no corrió en local en ${c.nombre} (su condición no se cumple en el repo): sin él no se guarda el arreglo del rojo de CI del pedido #${c.pedido}` };
  return null;
}

/**
 * La punta de `rama` en el servidor (`origin`), con `timeoutMs` de tope: `{ sha }`, `{ falta: true }` si la rama no está
 * en el servidor, o `{ problema }` si no se pudo leer.
 */
function leerPunta(repo, rama, timeoutMs = 60000) {
  if (!rama) return { problema: 'sin rama' };
  const r = spawnSync('git', ['-C', repo, 'ls-remote', 'origin', `refs/heads/${rama}`], { encoding: 'utf8', windowsHide: true, timeout: Math.max(1, timeoutMs) });
  if (r.status !== 0) return { problema: String(r.stderr || (r.error && r.error.message) || 'git no contestó').trim().split('\n')[0] };
  const sha = (String(r.stdout).match(/^([0-9a-f]{40})\s/m) || [])[1];
  return sha ? { sha } : { falta: true };
}

/** La punta de `rama` en el servidor (`origin`), o null si no se puede leer. */
function puntaEmpujada(repo, rama, timeoutMs = 60000) {
  return leerPunta(repo, rama, timeoutMs).sha || null;
}

/**
 * La lista de la espera de la compilación tras empujar el arreglo: el pedido con la punta empujada. La copia tiene que
 * estar parada en ella: el verde de otro commit (main, uno sin empujar) no dice nada del pedido. `{ problema }` si no.
 */
function esperaTrasEmpujar(carril) {
  const c = carril && carril.ciRojo;
  if (!c) return null;
  const punta = git(c.repo, ['rev-parse', 'HEAD']);
  if (punta.status !== 0) return { problema: `no pude leer la punta de ${c.nombre}` };
  const local = punta.stdout.trim();
  const empujada = puntaEmpujada(c.repo, c.rama);
  if (!empujada) return { problema: `no pude leer en el servidor la rama del pedido #${c.pedido} (${c.rama || 'sin rama anotada'})` };
  if (empujada !== local) return { problema: `la punta de la copia (${local.slice(0, 12)}) no es la empujada del pedido #${c.pedido} (${empujada.slice(0, 12)}): empujá el arreglo a ${c.rama}, pará la copia ahí y corré ci-wait de nuevo` };
  return [{ repo: c.repo, nombre: c.nombre, numero: c.pedido, rama: c.rama, commit: local }];
}

/**
 * Escribe la lista en `<estado>/pr-build-wait/` y lanza este guion de fondo con `modo` (`--file` o `--branches`). Devuelve
 * la ruta de la lista; si no puede, tira (quien llama dice que no la lanzó).
 */
function lanzarDeFondo({ stateDir, session, lista, modo = '--file' }) {
  const dir = path.join(stateDir, 'pr-build-wait');
  fs.mkdirSync(dir, { recursive: true });
  const archivo = path.join(dir, `${session}-${Date.now()}.json`);
  fs.writeFileSync(archivo, JSON.stringify(lista), 'utf8');
  require('child_process').spawn(process.execPath, [path.join(__dirname, 'pr-build-wait.js'), modo, archivo], { detached: true, stdio: 'ignore', windowsHide: true, env: process.env }).unref();
  return archivo;
}

/** Las ramas de un camino corto: cada repo del carril con la rama en la que está parado (sin rama, no va). */
function ramasDelCarril(adhoc) {
  const out = [];
  for (const repo of require('./adhoc-base.js').reposDelCarril(adhoc)) {
    const r = spawnSync('git', ['-C', repo, 'symbolic-ref', '-q', '--short', 'HEAD'], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
    const rama = r.status === 0 ? String(r.stdout).trim() : '';
    if (rama) out.push({ repo, nombre: path.basename(repo), rama });
  }
  return out;
}

module.exports = { lanzarDeFondo, ramasDelCarril, validarApertura, frenoAlGuardar, esperaTrasEmpujar, puntaEmpujada, leerPunta, resultadosDeLaSesion, fueraDelRepo, archivoDelRegistro, leerRegistro, anotarApertura, TOPE_ARREGLOS };
