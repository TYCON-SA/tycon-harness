'use strict';
/**
 * risk-paths.js — la regla de riesgo alto por ruta. La usan la historia (`computeDelicate` de pipeline.js) y el camino
 * rápido (el portón de carril, el registro de ediciones y el freno de guardar), para que las dos no se separen.
 *
 *   riesgoDeArchivos(files, { repo, raices, superficie, antesDeLosControles, carril, salida })
 *       → { value: true, rule, file, reason } · { value: false, rule: null, file: null, reason: 'ninguna' }
 *         · { value: true, rule: 'no-pude-saber', file: null, reason } (una lectura que falla: en duda, riesgo alto)
 *   riesgoDeRuta(abs, { repo, superficie, carril }) → lo mismo, para el conjunto de una ruta
 *
 * La precedencia es por regla sobre el conjunto, en este orden: rutas sensibles, superficie compartida, producción, un
 * pipeline con paso a producción, el portón/instalador/migración, lo sensible del arnés y los archivos de control. La
 * primera regla que se cumple en algún archivo decide. `antesDeLosControles` es un paso que pone el llamador entre el
 * portón y lo sensible del arnés (la historia pone ahí su `sensible:`). `carril: 'corto'` lo pasa el camino corto (el
 * freno de guardar y la marca al escribir): ahí, de lo sensible del arnés y los archivos de control cuenta sólo lo grave
 * (`esControlGrave`: lo que deja entrar a producción y las firmas del dueño). Lo sensible del arnés y sus archivos de
 * control existen sólo en el repo del arnés: el cambio vale sólo para su desarrollo. Las otras reglas (el portón, el
 * instalador, las migraciones, producción) valen también en los productos y no cambian con él. `salida` la pasa el
 * freno del empuje y del pedido con los commits que salen: ahí la copia exacta de una plantilla oficial de
 * `COPIAS_OFICIALES` no cuenta como portón (`esCopiaOficial`). Sin `salida`, cuenta como siempre.
 *
 * También: lo que la historia declara en `riesgo_alto_por:` (`leerRiesgoAltoPor`) y los archivos de dependencias
 * (`esManifiesto`), que son reglas de la historia y no de una ruta.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { relativeInside, slashPath } = require('./path-resolver.js');

// las expresiones y los lectores de lo que es riesgo alto viven en topics.js (una sola copia, @story-9.9): el tema de cada
// regla los usa igual que acá. El portón incluye una migración.
const {
  RE_RUTA_SENSIBLE, RE_PORTON, RE_PRODUCCION, RE_PIPELINE_YML, RE_STAGE_PROD, archivosDeControles, sensiblesDelArnes,
} = require('./topics.js');

// Los valores de `riesgo_alto_por:` en el frontmatter de una historia: lo que la máquina no lee en los archivos.
const VALORES_RIESGO_ALTO_POR = ['alcance', 'seguridad', 'dependencia-nueva', 'plata', 'clientes', 'personas'];

// Los manifiestos de dependencias: tocarlos puede traer una dependencia nueva.
const RE_MANIFIESTO = /^(package\.json|.+\.csproj|requirements[^/]*\.txt|pyproject\.toml|go\.mod|Gemfile|pom\.xml|build\.gradle[^/]*)$/i;

/** ¿La ruta es un manifiesto de dependencias? */
function esManifiesto(rel) {
  return RE_MANIFIESTO.test(path.posix.basename(String(rel || '').replace(/\\/g, '/')));
}

/**
 * Lo que declara `riesgo_alto_por:` en el texto del frontmatter: `{ valores, invalidos }`, o null sin el campo. Acepta
 * la lista entre corchetes, la lista en bloque y el escalar. `[]` es una lista vacía.
 */
function leerRiesgoAltoPor(fmTexto) {
  const txt = String(fmTexto || '');
  const m = txt.match(/^riesgo_alto_por[ \t]*:[ \t]*(.*)$/m);
  if (!m) return null;
  // sin el comentario del renglón: también el que empieza el valor (`riesgo_alto_por: # nota`)
  const limpiar = (v) => String(v).replace(/(^|\s+)#.*$/, '').trim().replace(/^['"]|['"]$/g, '').trim();
  const cab = limpiar(m[1]);
  let valores;
  const flow = cab.match(/^\[(.*)\]$/);
  if (flow) valores = flow[1].split(',').map(limpiar).filter(Boolean);
  else if (cab) valores = [cab];
  else {
    valores = [];
    for (const linea of txt.slice(m.index + m[0].length).split(/\r?\n/).slice(1)) {
      // la lista en bloque, con sangría o con el guion en la columna 0 (las dos son YAML válido)
      const it = linea.match(/^[ \t]*-[ \t]+(.+)$/);
      if (it) { const v = limpiar(it[1]); if (v) valores.push(v); continue; }
      if (linea.trim() === '') continue;
      break;
    }
  }
  return { valores, invalidos: valores.filter((v) => !VALORES_RIESGO_ALTO_POR.includes(v)) };
}

// Lo grave de los controles: lo único de «lo sensible del arnés» y de los archivos de control que en un camino corto
// (`carril: 'corto'`) sigue pidiendo los revisores y el pase. Lo decidió el dueño el 14/12: sólo lo que deja entrar a
// producción y las firmas. Lo demás de los controles del arnés (los otros frenos de comandos, el freno de guardar, la
// coordinación, el turno, la matriz, los avisos) va con la revisión de Fable, la CI entera y la constancia del dueño
// cuando cambia un control, no con revisores. El portón y el instalador siguen pidiéndolos por su propia regla
// (RE_PORTON), que vale también en los productos. Se compara en minúsculas, sobre la ruta relativa al repo.
const RE_CONTROL_GRAVE = Object.freeze([
  // esta regla misma: un camino corto que la achica no se revisa con la regla achicada
  /(^|\/)skills\/tycon-pipeline\/scripts\/lib\/(risk-paths|topics)\.js$/,
  // producción: sus frenos que viven entre los ganchos y el registro de lo que frenan
  /^scripts\/hooks\/prod-[^/]*$/,
  /(^|\/)guard-record\.js$/,
  // producción: los guiones que despliegan un producto, registran el despliegue o deciden la vuelta atrás. Sin carril
  // su edición frena desde la primera: si no, pasaban y los frenaba recién el guardar (T-1561)
  /^scripts\/ci\/(deploy-plugin|deploy-record|rollback-guard)\.sh$/,
  // las firmas del dueño: la lista y quién firma qué, su ventana, las aprobaciones delegadas, lo que saltea con firma, la
  // marca de ausente, el registro del modo de trabajo, el perfil del equipo, la constancia y los ganchos que las cobran
  /(^|\/)[^/]*(signature|signed-|-signed|signing|harness-sign|owner-|deleg|approv|save-ok|adversarial-skip|atdd-skip|work-mode-|profile-only)[^/]*$/,
  /(^|\/)(run-mode|dispatch)\.js$/,
  /(^|\/)sensitive-paths\.json$/,
  /^scripts\/ci\/(run-base-controls[^/]*|controls-from-base\.json)$/,
  // y la lista de los repos del arnés, que dice dónde la coordinadora puede pasar el tope del camino corto (T-1946)
  /(^|\/)(team-profile|perfil-equipo|team-repos)\.json$/,
  // el freno de mano y lo que decide qué saltea la cola o la CI: cobran las firmas que da sólo el dueño
  /(^|\/)safety-guard[^/]*$/,
  /(^|\/)ci-bypass\.js$/,
  // lo que lanza la revisión de la CI: entre los archivos de control, los YAML son los de la plataforma
  /\.ya?ml$/,
]);

// Lo que en el camino corto ya no pide revisores pero sí decide qué abre la coordinadora por su cuenta (adhoc-list.js):
// lo que lee el comando, lo que apaga un control, los permisos y los ganchos que se instalan, y lo que corre acciones
// de afuera. Achicar lo grave no le da a la coordinadora un camino corto que antes abría una persona.
const RE_CONTROL_DE_SEGURIDAD = Object.freeze([
  /(^|\/)(shell-parse|controls-off)\.js$/,
  /(^|\/)(settings[^/]*|hooks)\.json$/,
  /(^|\/)extra-actions\.js$/,
]);

const comoSeCompara = (rel) => slashPath(rel).toLowerCase();

/** ¿Un archivo de control es de lo grave (lo que deja entrar a producción o las firmas del dueño)? */
function esControlGrave(rel) {
  const r = comoSeCompara(rel);
  return RE_CONTROL_GRAVE.some((re) => re.test(r));
}

/** ¿Un archivo de control es de lo grave o de la seguridad del arnés? Lo usa la clasificación de un camino corto. */
function esControlGraveODeSeguridad(rel) {
  const r = comoSeCompara(rel);
  return esControlGrave(r) || RE_CONTROL_DE_SEGURIDAD.some((re) => re.test(r));
}

/** La superficie compartida de pipeline.js, pedida recién cuando hace falta (es un archivo grande). */
function superficiePorDefecto(repo, files) {
  return require('../pipeline.js').tocaSuperficieCompartida(repo, files);
}

/** Una ruta en la forma en que se compara: `{ rel, abs, base }`, con `/` y relativa al repo cuando está adentro. */
function comparable(f, repo) {
  if (f && typeof f === 'object' && 'rel' in f) return f;
  const s = slashPath(String(f));
  const absoluta = path.isAbsolute(s) || /^[A-Za-z]:\//.test(s);
  let rel = s.replace(/^\.\//, '');
  let fuera = false;
  if (absoluta && repo) {
    // la raíz del repo misma no es un archivo de adentro: cuenta como afuera
    const x = relativeInside(repo, s);
    if (x) rel = x;
    else fuera = true;
  }
  return { rel, abs: absoluta ? s : null, base: path.posix.basename(rel.replace(/\/$/, '')), fuera };
}

// ── La copia exacta de una plantilla oficial ──────────────────────────────────────────────────────────────────────────
// La receta del alta de un producto copia una plantilla del perfil del equipo, tal cual, en el repo nuevo. Esa copia no
// cuenta como portón/instalador al empujar o abrir un pedido: su contenido ya lo publicó el perfil. Vale sólo para esta
// lista: la ruta exacta en el repo y la plantilla de la que sale, en la carpeta de un paquete del perfil instalado
// (`packs/<paquete>/<plantilla>`, sin carpetas de más).
const COPIAS_OFICIALES = Object.freeze([
  Object.freeze({ ruta: '.githooks/pre-commit', plantilla: 'templates/stories/githooks-pre-commit.template' }),
]);
// el arnés instalado que corre este archivo: su capa del equipo trae la plantilla y el sello de lo que publicó el perfil
const ARNES_INSTALADO = path.resolve(__dirname, '..', '..', '..', '..');
const SELLO_DEL_PERFIL = '.tycon-team.json';
// un archivo común, con o sin permiso de ejecución: un enlace (120000) o un submódulo (160000) no son una copia
const MODOS_DE_COPIA = new Set(['100644', '100755']);
// más commits que esto en lo que sale no se recorren: cuenta como riesgo alto, como hoy
const TOPE_DE_COMMITS = 200;

// git lee los objetos reales: un reemplazo (`git replace`) o un injerto mostrarían otro contenido u otros padres que los
// que salen (T-1889)
function gitDe(raiz, args, input) {
  const env = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'clean-git-env.js')).objetosDeVerdad();
  const r = spawnSync('git', ['-C', raiz, ...args], { encoding: 'utf8', input, env, timeout: 15000, maxBuffer: 16 * 1024 * 1024, windowsHide: true });
  return r.status === 0 && !r.error ? r.stdout : null;
}

/**
 * Los bytes de la plantilla instalada que anota `anotada`, sólo si son los que publicó el perfil: su id de git es el
 * que anota el sello de la capa del equipo (`.tycon-team.json`), con un modo de archivo común. Las dos cosas viven en el arnés
 * instalado, que el freno de escritura no deja editar. Sin la plantilla, un enlace, algo que no se lee o un id distinto:
 * null, y la copia cuenta como riesgo alto.
 */
function plantillaVerificada(arnes, anotada) {
  try {
    if (!MODOS_DE_COPIA.has(anotada.mode) || !/^([0-9a-f]{40}|[0-9a-f]{64})$/.test(String(anotada.blob))) return null;
    const abs = path.join(arnes, ...anotada.path.split('/'));
    if (!fs.lstatSync(abs).isFile()) return null;
    const bytes = fs.readFileSync(abs);
    const algoritmo = anotada.blob.length === 64 ? 'sha256' : 'sha1';
    const id = crypto.createHash(algoritmo).update(Buffer.concat([Buffer.from(`blob ${bytes.length}\0`), bytes])).digest('hex');
    return id === anotada.blob ? bytes : null;
  } catch (_) { return null; }
}
/** Las plantillas verificadas de `plantilla` en los paquetes que anota el sello del perfil instalado (`[bytes]`). */
function plantillasVerificadas(plantilla, arnes) {
  let sello;
  try { sello = JSON.parse(fs.readFileSync(path.join(arnes, SELLO_DEL_PERFIL), 'utf8')); } catch (_) { return []; }
  const deUnPaquete = (p) => typeof p === 'string' && p.split('/').length === 2 + plantilla.split('/').length
    && p.startsWith('packs/') && p.endsWith(`/${plantilla}`);
  const anotadas = (Array.isArray(sello && sello.files) ? sello.files : []).filter((f) => f && deUnPaquete(f.path));
  return anotadas.map((f) => plantillaVerificada(arnes, f)).filter(Boolean);
}

/**
 * ¿`rel` sale, en todos los commits que manda el empuje o el pedido, como copia exacta de su plantilla oficial?
 * `salida`: `{ incluye, excluye }`, los commits que salen como los cuenta `git rev-list <incluye> --not <excluye>`.
 * Se mide lo commiteado, no la carpeta. Cada commit que sale y cada padre suyo tienen el archivo idéntico a la plantilla,
 * con modo común, o no lo tienen; y si un commit no lo tiene, sus padres tampoco: reemplazar o borrar otro gancho no es
 * copiar la plantilla. Lo que no se puede medir: false.
 */
function esCopiaOficial(raiz, rel, salida) {
  const copia = COPIAS_OFICIALES.find((c) => c.ruta === rel);
  if (!copia || !raiz || !salida) return false;
  const incluye = Array.isArray(salida.incluye) ? salida.incluye.map(String) : [];
  const excluye = Array.isArray(salida.excluye) ? salida.excluye.map(String) : [];
  if (!incluye.length || incluye.some((x) => !x || x.startsWith('-'))) return false;
  // en un clon superficial, el commit del borde no deja ver qué había antes de él
  if ((gitDe(raiz, ['rev-parse', '--is-shallow-repository']) || '').trim() !== 'false') return false;
  const plantillas = plantillasVerificadas(copia.plantilla, salida.arnes || ARNES_INSTALADO);
  if (!plantillas.length) return false;
  // el id de cada plantilla con el formato de objetos de este repo
  const ids = new Set(plantillas.map((bytes) => (gitDe(raiz, ['hash-object', '--no-filters', '--stdin'], bytes) || '').trim()));
  if (ids.has('')) return false;
  const lista = gitDe(raiz, ['rev-list', '--parents', ...incluye, '--not', ...excluye, '--']);
  if (lista === null) return false;
  const renglones = lista.split('\n').filter(Boolean);
  if (!renglones.length || renglones.length > TOPE_DE_COMMITS) return false;
  const carpetas = rel.split('/').slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join('/'));
  const estados = new Map();
  // 'plantilla', 'no está' u 'otro' (otro contenido, otro modo, una carpeta que es un enlace, lo que git no dice)
  const estado = (rev) => {
    if (estados.has(rev)) return estados.get(rev);
    let e = 'otro';
    const out = gitDe(raiz, ['ls-tree', '-z', '--full-tree', rev, '--', rel, ...carpetas]);
    if (out !== null) {
      const entradas = new Map(out.split('\0').filter(Boolean).map((l) => { const t = l.indexOf('\t'); return [l.slice(t + 1), l.slice(0, t).split(' ')]; }));
      const carpetaRara = carpetas.some((c) => entradas.has(c) && entradas.get(c)[1] !== 'tree');
      const f = entradas.get(rel);
      if (carpetaRara) e = 'otro';
      else if (!f) e = 'no está';
      else if (f[1] === 'blob' && MODOS_DE_COPIA.has(f[0]) && ids.has(f[2])) e = 'plantilla';
    }
    estados.set(rev, e);
    return e;
  };
  return renglones.every((r) => {
    const [commit, ...padres] = r.split(' ');
    const propio = estado(commit);
    if (propio === 'otro' || padres.some((p) => estado(p) === 'otro')) return false;
    return propio === 'plantilla' || padres.every((p) => estado(p) === 'no está');
  });
}

function riesgoDeArchivos(entrada, { repo = null, raices = null, superficie = superficiePorDefecto, antesDeLosControles = null, carril = null, salida = null } = {}) {
  // en un camino corto, de los controles cuenta sólo lo grave; en la historia (sin `carril`), todos
  const cuentaComoControl = (f) => carril !== 'corto' || esControlGrave(f.rel);
  const si = (rule, file, detalle) => ({ value: true, rule, file, reason: `${rule}: ${detalle || file}` });
  const noPude = (motivo) => ({ value: true, rule: 'no-pude-saber', file: null, reason: `no pude saber: ${motivo}` });
  // una ruta absoluta fuera del repo no es de este repo: sus carpetas de arriba (el home, la de la sesión) no dicen
  // nada del riesgo del cambio
  const files = (entrada || []).map((f) => comparable(f, repo)).filter((x) => x.rel && !x.fuera);
  const roots = raices || (repo ? [repo] : []);
  const sensible = files.find((f) => RE_RUTA_SENSIBLE.test(f.rel));
  if (sensible) return si('rutas-sensibles', sensible.rel);
  if (repo) {
    const cfg = path.join(repo, '.tycon', 'advisors.yaml');
    try { if (fs.existsSync(cfg)) fs.readFileSync(cfg, 'utf8'); } catch (e) { return noPude(`no pude leer ${cfg} (${e.code || e.message})`); }
    let sup;
    try { sup = superficie(repo, files.map((f) => f.abs || f.rel)); } catch (e) { return noPude(`no pude leer la superficie compartida (${e.message})`); }
    if (sup) return si('superficie-compartida', sup.file, `${sup.file} (${sup.pattern})`);
  }
  const prod = files.find((f) => RE_PRODUCCION.test(f.rel));
  if (prod) return si('produccion', prod.rel);
  for (const f of files.filter((x) => RE_PIPELINE_YML.test(x.rel))) {
    let txt = null;
    try { txt = repo ? fs.readFileSync(f.abs || path.join(repo, f.rel), 'utf8') : null; } catch (_) { txt = null; }
    if (txt === null) return si('produccion', f.rel, `${f.rel}: un pipeline que no pude leer`);
    if (RE_STAGE_PROD.test(txt)) return si('produccion', f.rel, `${f.rel}: tiene un paso a producción`);
  }
  // con `salida` (los commits de un empuje o un pedido), la copia exacta de una plantilla oficial no cuenta
  const porton = files.find((f) => RE_PORTON.test(f.rel) && !(salida && esCopiaOficial(repo, f.rel, salida)));
  if (porton) return si('porton-instalador-migracion', porton.rel);
  if (antesDeLosControles) {
    const r = antesDeLosControles();
    if (r) return r;
  }
  // lo sensible del ok de guardar (SENSITIVE de signatures.js): las firmas, los frenos y el perfil
  let sensibles;
  try { sensibles = sensiblesDelArnes(); } catch (e) { return noPude(`no pude leer la lista de lo sensible (${e.message})`); }
  const firmaOFreno = files.find((f) => cuentaComoControl(f) && sensibles.some((re) => re.test(f.rel.toLowerCase())));
  if (firmaOFreno) return si('controles', firmaOFreno.rel, `${firmaOFreno.rel} (firmas, frenos o perfil)`);
  for (const raiz of roots) {
    let ctl;
    try { ctl = archivosDeControles(raiz); } catch (e) { return noPude(`no pude leer la constancia de controles de ${path.basename(raiz)} (${e.message})`); }
    if (!ctl) continue;
    const bases = new Set([...ctl].map((c) => path.posix.basename(c)));
    // un nombre suelto (sin carpeta) cuenta si coincide con el de un archivo de control: en duda, riesgo alto
    const toca = files.find((f) => cuentaComoControl(f) && (ctl.has(f.rel) || (!f.rel.includes('/') && bases.has(f.base))));
    if (toca) return si('controles', toca.rel);
  }
  return { value: false, rule: null, file: null, reason: 'ninguna' };
}

/** La regla de una ruta absoluta en su repo (el conjunto de una). */
function riesgoDeRuta(abs, { repo, superficie, carril = null } = {}) {
  return riesgoDeArchivos([abs], { repo, superficie: superficie || superficiePorDefecto, carril });
}

module.exports = {
  riesgoDeArchivos, riesgoDeRuta, archivosDeControles, leerRiesgoAltoPor, esManifiesto, esControlGrave,
  esControlGraveODeSeguridad, esCopiaOficial, COPIAS_OFICIALES,
  VALORES_RIESGO_ALTO_POR, RE_RUTA_SENSIBLE, RE_PORTON, RE_PRODUCCION, RE_PIPELINE_YML, RE_STAGE_PROD,
};
