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
const { relativeInside, slashPath, spawnGit } = require('./path-resolver.js');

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
  const r = spawnGit(raiz, args, { input, env, timeout: 15000, maxBuffer: 16 * 1024 * 1024 });
  return r.status === 0 && !r.error ? r.stdout : null;
}
// ¿La carpeta no es un repo? Lo tienen que decir el disco y git. El disco: su `.git` no está, o es una carpeta que se lee
// y no tiene ni `HEAD` ni `objects`. Un repo roto también le contesta «not a git repository» a git (una copia de trabajo
// cuyo `.git` apunta a una carpeta que no está, un `.git` sin permiso, un `HEAD` vacío), y ése no es «no es un repo». Git,
// con el idioma fijo (el texto se lee en inglés) y sin las variables que cambian dónde busca el repo
function noEsUnRepo(raiz) {
  let entradas = null;
  try { entradas = fs.readdirSync(path.join(raiz, '.git')); } catch (e) { if (e.code !== 'ENOENT') return false; }
  if (entradas && (entradas.includes('HEAD') || entradas.includes('objects'))) return false;
  const CG = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'clean-git-env.js'));
  const env = CG.idiomaFijo(CG.objetosDeVerdad(CG.sinGitDelPadre()));
  delete env.GIT_CEILING_DIRECTORIES;
  delete env.GIT_DISCOVERY_ACROSS_FILESYSTEM;
  const r = spawnGit(raiz, ['rev-parse', '--git-dir'], { env, timeout: 15000 });
  return !r.error && r.status === 128 && /not a git repository/i.test(r.stderr || '');
}
// lo mismo, en bytes: el contenido de un archivo en UTF-16 no sobrevive a leerlo como texto
function bytesDeGit(raiz, args) {
  const env = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'clean-git-env.js')).objetosDeVerdad();
  const r = spawnGit(raiz, args, { binary: true, env, timeout: 15000, maxBuffer: 16 * 1024 * 1024 });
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

// ── el .sql suelto (T-2136, decisión 63 del dueño: «Sí, sólo las migraciones») ─────────────────────────────────────
// En el camino corto y en el empuje, un .sql deja de ser riesgo alto si se prueba que es suelto: no es una migración y
// nada que construye, instala o despliega lo carga. En duda, riesgo alto, como siempre. Una historia no cambia.
const CARPETA_DE_MIGRACIONES = /(^|\/)(migrations|drizzle|database|db|bd|flyway)\//i;
// una carpeta con número de versión (scripts/5.0.3/…): los scripts que se aplican al subir esa versión
const CARPETA_DE_VERSION = /(^|\/)v?\d+(\.\d+){1,3}\//i;
const NOMBRE_VERSIONADO = /(^|\/)(v\d+(?:[._]\d+)*__[^/]*|\d{8,14}[_-][^/]*)\.sql$/i;
// lo que cambia el esquema, fuera de los comentarios: una migración aunque nada la cargue. Un usuario, un login o un rol
// no son del esquema: los permisos los ve el control de datos, en la pregunta de abrir
const CAMBIA_EL_ESQUEMA = /\b(create|alter|drop)(\s+(or\s+(alter|replace)|definer\s*=\s*\S+|unique|clustered|nonclustered|columnstore|fulltext|spatial|materialized|temporary|temp|global|external|if\s+not\s+exists))*\s+(table|view|proc|procedure|function|trigger|index|schema|type|sequence|synonym|database|statistics)\b/i;
// lo que no construye, instala ni despliega: documentación, las listas de lo ignorado, los controles del commit
const NO_DESPLIEGA = /\.(md|txt)$|(^|\/)\.advisors\/|(^|\/)\.(git|docker|npm|prettier|eslint)ignore$|(^|\/)\.gitattributes$|(^|\/)\.tycon\/|(^|\/)\.githooks\/|(^|\/)\.husky\/|(^|\/)pre-commit$/i;
// un guion que se corre a mano: cuenta sólo si lo alcanza algo que construye o despliega
const GUION_A_MANO = /\.(ps1|psm1|sh|bash|cmd|bat|sql)$/i;
// los formatos conocidos cuyas secciones se llaman como carpetas comunes: sus claves no despliegan nada
const CLAVES_QUE_NO_SON_RUTAS = /(^|\/)(package|dotnet-tools)\.json$/i;
const TOPE_DE_TEXTO = 64 * 1024 * 1024;
const TOPE_POR_ARCHIVO = 2 * 1024 * 1024;
const TOPE_DE_SQL = 5000;

// sin los comentarios, recorriendo el texto: un `--` o un `/*` dentro de un texto entre comillas no es un comentario, y
// un apóstrofo dentro de un comentario no abre un texto. Lo de adentro de las comillas queda tal cual: el SQL dinámico
// (`EXEC('CREATE PROCEDURE …')`, `sp_executesql N'ALTER TABLE …'`) también cambia el esquema
function sinComentariosSql(t) {
  const s = String(t);
  let out = '';
  for (let i = 0; i < s.length;) {
    const c = s[i];
    if (c === "'" || c === '"' || c === '[' || c === '`') {
      const fin = c === '[' ? ']' : c;
      let j = i + 1;
      for (; j < s.length; j++) {
        if (s[j] === fin) { if (fin !== ']' && s[j + 1] === fin) { j++; continue; } break; }
      }
      // sin cerrar: lo que sigue se mira tal cual (esconderlo sería perder un cambio del esquema)
      if (j >= s.length) { out += s.slice(i); break; }
      out += s.slice(i, j + 1);
      i = j + 1;
    } else if (c === '-' && s[i + 1] === '-') {
      const j = s.indexOf('\n', i);
      out += ' ';
      i = j < 0 ? s.length : j;
    } else if (c === '/' && s[i + 1] === '*') {
      const j = s.indexOf('*/', i + 2);
      if (j < 0) { out += s.slice(i + 2); break; }
      out += ' ';
      i = j + 2;
    } else { out += c; i++; }
  }
  return out;
}
const escaparRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// una ruta escrita en un texto, con cualquiera de las dos barras: el texto no se reescribe, se busca con las dos
const enTexto = (s) => escaparRe(s).split('/').join('[\\\\/]');
// del portón por otra cosa que ser un .sql (el instalador, los ganchos, drizzle): esas reglas no cambian
const delPortonPorOtraCosa = (rel) => RE_PORTON.test(String(rel).replace(/\.sql$/i, '.x'));

// el texto de un archivo con el lector común de las señales (UTF-8, UTF-16 por su marca o Latin-1; null con nulos sin
// marca): la regla del .sql suelto y el control de datos leen igual el mismo archivo
const decodificar = (buf) => require('./source-signals.js').leerTexto(buf);

// la regla inversa, con una carpeta de un solo nombre en un archivo de código fuente (`isSource` de code-files.js): cuenta
// escrita como ruta (una barra antes o después, cualquiera de las dos), como el texto entero entre comillas o en un renglón
// con un comando que copia o corre SQL. La palabra suelta de un comentario, un mensaje o un nombre no cuenta; en lo que no
// es código fuente (un pipeline, un Dockerfile, un package.json) sigue contando. Límite: en un archivo de código no cuenta
// el comando armado en dos renglones (la carpeta en una variable, el comando en otro) ni el de una herramienta que no está
// en esta lista
const COPIA_O_CORRE_SQL = /(^|[^\w-])(cp|mv|copy|xcopy|robocopy|rsync|scp|tar|zip|copy-item|sqlcmd|invoke-sqlcmd|psql|pg_restore|mysql|mariadb|sqlite3|sqlplus|sqlpackage|bcp|flyway|liquibase)($|[^\w-])/;
function nombraComoRuta(t, d) {
  const re = new RegExp(`(^|[^\\w.-])${escaparRe(d)}($|[/\\\\"'\\s\`;,)\\]])`, 'g');
  // cada renglón se mira una vez: en un archivo de un solo renglón largo, la carpeta puede aparecer miles de veces
  let finDelVisto = -1;
  for (let m = re.exec(t); m; m = re.exec(t)) {
    const at = m.index + m[1].length;
    const antes = t[at - 1] || '';
    const despues = t[at + d.length] || '';
    if (/[/\\]/.test(antes + despues) || (antes && '"\'`'.includes(antes) && despues === antes)) return true;
    if (at > finDelVisto) {
      const fin = t.indexOf('\n', at);
      finDelVisto = fin < 0 ? t.length : fin;
      if (COPIA_O_CORRE_SQL.test(t.slice(t.lastIndexOf('\n', at) + 1, finDelVisto))) return true;
    }
    re.lastIndex = at + d.length;
  }
  return false;
}

/** Los comodines de .sql de un texto, como la carpeta desde donde cubren ('' = todo el repo). */
function comodinesDeSql(t) {
  const out = [];
  const re = /([\w./\\-]*)\*\*?(?:[\\/]\*\*?)*[\\/]?\*?\.sql/g;
  let m;
  while ((m = re.exec(t))) out.push(slashPath(m[1]).replace(/^\.?\//, '').replace(/\*.*$/, ''));
  return out;
}

/**
 * ¿El texto (en minúsculas, con cualquiera de las dos barras) nombra a `rel`? 'nombrado', 'carpeta', 'comodin' o null. `desde`: el
 * archivo que nombra; su carpeta cuenta como raíz de lo que escribe (un `.csproj` con `Scripts\**\*.sql`, un guion con
 * `sql/*.sql`), además de la raíz del repo. `palabraSuelta: false` (la regla inversa): en un archivo de código fuente, una
 * carpeta de un solo nombre cuenta sólo como dice `nombraComoRuta`.
 */
function nombraA(t, rel, desde = null, memo = null, { palabraSuelta = true } = {}) {
  const r = slashPath(rel).toLowerCase();
  if (new RegExp(`(^|[^\\w.-])${escaparRe(path.posix.basename(r))}($|[^\\w.-])`).test(t)) return 'nombrado';
  const dir = desde ? path.posix.dirname(slashPath(desde).toLowerCase()) : '.';
  const enSuCarpeta = dir !== '.' ? relativeInside(dir, r) : null;
  const rutas = [r, ...(enSuCarpeta ? [enSuCarpeta] : [])];
  const conClaves = !!desde && CLAVES_QUE_NO_SON_RUTAS.test(slashPath(desde));
  const soloRutas = !palabraSuelta && !!desde && require('./code-files.js').isSource(desde);
  for (const x of rutas) {
    for (let d = path.posix.dirname(x); d && d !== '.'; d = path.posix.dirname(d)) {
      // en un package.json o un dotnet-tools.json, la carpeta como clave exacta de un objeto (`"scripts": {`,
      // `"tools": {`) es una sección del formato, no una ruta: no cuenta. Como valor, como parte de una ruta
      // (`"./sql": {`) o en otro archivo (un manifiesto propio puede desplegar por sus claves), sí
      const texto = conClaves ? t.replace(new RegExp(`"${enTexto(d)}"\\s*:\\s*\\{`, 'g'), ' ') : t;
      if (soloRutas && !d.includes('/')) { if (nombraComoRuta(texto, d)) return 'carpeta'; continue; }
      if (new RegExp(`(^|[^\\w.-])${enTexto(d)}($|[/\\\\"'\\s\`;,)\\]])`).test(texto)) return 'carpeta';
    }
  }
  // los comodines de un texto se buscan una vez: el mismo texto se pregunta por cada guion del repo
  const comodines = r.endsWith('.sql') ? (memo ? (memo.comodines || (memo.comodines = comodinesDeSql(t))) : comodinesDeSql(t)) : [];
  if (comodines.some((p) => !p || rutas.some((x) => x.startsWith(p)))) return 'comodin';
  return null;
}

// lo leído de cada repo, una vez por proceso: el freno decide en un proceso corto
// el plazo de la regla del .sql en un repo, en total (leer y buscar): pasado, no se sabe. El freno tiene su propio reloj, y
// un repo con miles de guiones no puede comérselo. El reloj, cambiable sólo desde las pruebas
const PLAZO_DE_SQL_MS = 5000;
const SIN_PLAZO = `la regla del .sql suelto pasó su plazo de ${PLAZO_DE_SQL_MS / 1000} s leyendo el repo`;
const paraPruebas = { reloj: () => Date.now() };
const lecturasDeSql = new Map();
const listasDeSql = new Map();
/** Los .sql que el repo sigue, sin leer nada más: `{ seguidos, sqls }` o `{ error }`. */
function sqlsDelRepo(repo) {
  if (listasDeSql.has(repo)) return listasDeSql.get(repo);
  const out = gitDe(repo, ['-c', 'core.quotepath=false', 'ls-files', '-z']);
  let r;
  // una carpeta que no es un repo no sigue ningún .sql: no hay qué empezar a nombrar. Que git falle en un repo, sí es no saber
  if (out === null && noEsUnRepo(repo)) r = { seguidos: [], sqls: [] };
  else if (out === null) r = { error: 'git no dijo qué archivos sigue el repo' };
  else {
    const seguidos = out.split('\0').filter(Boolean);
    const sqls = seguidos.filter((f) => /\.sql$/i.test(f));
    r = sqls.length > TOPE_DE_SQL ? { error: `tiene más de ${TOPE_DE_SQL} .sql` } : { seguidos, sqls };
  }
  listasDeSql.set(repo, r);
  return r;
}
/**
 * Lo que el repo tiene para decidir si un .sql es suelto: `{ sqls, proyectos, alcanzados }`, o `{ error }` si no se
 * pudo leer entero (git no contestó, o pasa los topes). `alcanzados`: el texto de lo que construye, instala o despliega
 * y de los guiones que eso alcanza, directo o por otro guion alcanzado.
 */
function lecturaDeSql(repo) {
  if (lecturasDeSql.has(repo)) return lecturasDeSql.get(repo);
  const inicio = paraPruebas.reloj();
  const vencido = () => paraPruebas.reloj() - inicio > PLAZO_DE_SQL_MS;
  const leer = () => {
    // lo que construye o despliega se lee también sin seguir (un Makefile nuevo que corre el .sql); los .sql de la regla
    // inversa son los que el repo ya sigue: los nuevos del cambio se miden ellos mismos, como sueltos o no
    const lista = sqlsDelRepo(repo);
    if (lista.error) return { error: lista.error };
    const { seguidos, sqls } = lista;
    const nuevos = gitDe(repo, ['-c', 'core.quotepath=false', 'ls-files', '-z', '--others', '--exclude-standard']);
    if (nuevos === null) return { error: 'git no dijo qué archivos sigue el repo' };
    const archivos = [...seguidos, ...nuevos.split('\0').filter(Boolean)];
    let total = 0;
    const textos = [];
    for (const rel of archivos) {
      if (vencido()) return { error: SIN_PLAZO };
      if (NO_DESPLIEGA.test(rel)) continue;
      let st;
      try { st = fs.statSync(path.join(repo, rel)); } catch (_) { continue; }
      if (!st.isFile()) continue;
      if (st.size > TOPE_POR_ARCHIVO) { if (!GUION_A_MANO.test(rel)) continue; return { error: `${rel} pasa el tope de lectura` }; }
      total += st.size;
      if (total > TOPE_DE_TEXTO) return { error: 'el repo pasa el tope de lectura' };
      let t;
      try { t = decodificar(fs.readFileSync(path.join(repo, rel))); } catch (e) { return { error: `no pude leer ${rel} (${e.code || e.message})` }; }
      // un binario (una imagen, una biblioteca) no nombra nada; un guion que no se puede leer puede: sin leerlo no se sabe
      if (t === null) { if (GUION_A_MANO.test(rel)) return { error: `no pude decodificar ${rel}` }; continue; }
      textos.push({ rel, t: t.toLowerCase() });
    }
    const alcanzados = textos.filter((x) => !GUION_A_MANO.test(x.rel));
    const aMano = textos.filter((x) => GUION_A_MANO.test(x.rel));
    // cada texto alcanzado se mira una vez contra los guiones que faltan: un guion que pasa a alcanzado entra en la cola
    for (let k = 0; k < alcanzados.length && aMano.length; k++) {
      if (vencido()) return { error: SIN_PLAZO };
      const x = alcanzados[k];
      for (let i = aMano.length - 1; i >= 0; i--) {
        if (x.rel !== aMano[i].rel && nombraA(x.t, aMano[i].rel, x.rel, x)) alcanzados.push(aMano.splice(i, 1)[0]);
      }
    }
    return { vence: inicio + PLAZO_DE_SQL_MS, sqls, proyectos: archivos.filter((f) => /\.sqlproj$/i.test(f)).map((f) => path.posix.dirname(slashPath(f))), alcanzados };
  };
  const r = leer();
  lecturasDeSql.set(repo, r);
  return r;
}

/**
 * ¿El .sql `rel` del repo es suelto? `{ suelto: true }`, o `{ suelto: false, por }` con la regla que lo deja en riesgo
 * alto: 'migraciones', 'cambia-el-esquema', 'proyecto', 'nombrado', 'carpeta', 'comodin' o 'no-pude-saber: …'.
 */
function sqlSuelto(repo, rel) {
  const r = slashPath(rel);
  if (CARPETA_DE_MIGRACIONES.test(r) || CARPETA_DE_VERSION.test(r) || NOMBRE_VERSIONADO.test(r)) return { suelto: false, por: 'migraciones' };
  let contenido;
  try { contenido = decodificar(fs.readFileSync(path.join(repo, rel))); } catch (e) {
    // borrado: lo que se borra se mide por lo que era, y eso no se lee acá
    return { suelto: false, por: `no-pude-saber: no pude leer ${rel} (${e.code || e.message})` };
  }
  if (contenido === null) return { suelto: false, por: `no-pude-saber: no pude decodificar ${rel} (ni UTF-8 ni UTF-16 con su marca)` };
  if (CAMBIA_EL_ESQUEMA.test(sinComentariosSql(contenido))) return { suelto: false, por: 'cambia-el-esquema' };
  const l = lecturaDeSql(repo);
  if (l.error) return { suelto: false, por: `no-pude-saber: ${l.error}` };
  if (l.proyectos.some((d) => d === '.' || relativeInside(d, r) !== null)) return { suelto: false, por: 'proyecto' };
  for (const x of l.alcanzados) {
    if (paraPruebas.reloj() > l.vence) return { suelto: false, por: `no-pude-saber: ${SIN_PLAZO}` };
    if (x.rel === rel) continue;
    const k = nombraA(x.t, rel, x.rel, x);
    if (k) return { suelto: false, por: `${k} (${x.rel})` };
  }
  return { suelto: true };
}

/**
 * La regla inversa: un archivo del cambio que empieza a nombrar un .sql del repo (su nombre, su carpeta o un comodín)
 * es riesgo alto, aunque el .sql no esté en el cambio. Sin ella, un pedido sube el .sql suelto y otro, que sólo toca el
 * pipeline, lo empieza a desplegar sin revisores. `base`: el commit contra el que se compara; sin él, o sin poder leer
 * lo de antes, cuenta lo que nombra ahora. `{ rel, sql }` del primero que encuentra, `{ error }`, o null.
 */
function baseDeLaRama(repo) {
  try {
    const mb = gitDe(repo, ['merge-base', `origin/${require('./adhoc-base.js').ramaPrincipal(repo).rama}`, 'HEAD']);
    return mb ? mb.trim() : null;
  } catch (_) { return null; }
}

function empiezaANombrarUnSql(repo, files, base) {
  const candidatos = files.filter((f) => !NO_DESPLIEGA.test(f.rel) && !/\.sql$/i.test(f.rel));
  if (!candidatos.length) return null;
  // sólo la lista de los .sql: lo que el cambio empieza a nombrar se lee del cambio, no del repo entero
  const l = sqlsDelRepo(repo);
  if (l.error) return { error: l.error };
  if (!l.sqls.length) return null;
  // sin base pasada, la de la rama: donde salió de la principal, la misma contra la que mide el freno de guardar. Sin
  // poder ubicarla, todo lo que nombra cuenta como nuevo
  const desde = base || baseDeLaRama(repo);
  for (const f of candidatos) {
    let ahora;
    try { ahora = decodificar(fs.readFileSync(f.abs || path.join(repo, f.rel))); } catch (_) { continue; }
    // un binario no nombra nada; un guion que no se puede leer, puede
    if (ahora === null) { if (GUION_A_MANO.test(f.rel)) return { error: `no pude decodificar ${f.rel}` }; continue; }
    ahora = ahora.toLowerCase();
    // un archivo nuevo, o lo de antes que no se lee: todo lo que nombra es nuevo
    const antes = desde ? bytesDeGit(repo, ['show', `${desde}:${f.rel}`]) : null;
    const viejo = antes === null ? '' : (decodificar(antes) || '').toLowerCase();
    for (const s of l.sqls) {
      const nombra = (t) => nombraA(t, s, f.rel, null, { palabraSuelta: false });
      if (nombra(ahora) && !nombra(viejo)) return { rel: f.rel, sql: s };
    }
  }
  return null;
}

function riesgoDeArchivos(entrada, { repo = null, raices = null, superficie = superficiePorDefecto, antesDeLosControles = null, carril = null, salida = null, base = null } = {}) {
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
  // en el camino corto y el empuje, un .sql suelto no es del portón (T-2136): lo que lo deja en alto va en el motivo
  const sueltoDelPorton = (f) => {
    if (carril !== 'corto' || !repo || !/\.sql$/i.test(f.rel) || delPortonPorOtraCosa(f.rel)) return false;
    return sqlSuelto(repo, f.rel).suelto;
  };
  const porton = files.find((f) => RE_PORTON.test(f.rel) && !(salida && esCopiaOficial(repo, f.rel, salida)) && !sueltoDelPorton(f));
  if (porton) {
    const por = carril === 'corto' && repo && /\.sql$/i.test(porton.rel) && !delPortonPorOtraCosa(porton.rel) ? sqlSuelto(repo, porton.rel).por : null;
    return si('porton-instalador-migracion', porton.rel, por ? `${porton.rel} (${por})` : null);
  }
  if (carril === 'corto' && repo) {
    const n = empiezaANombrarUnSql(repo, files, base);
    if (n && n.error) return noPude(`no pude saber si el cambio empieza a cargar un .sql (${n.error})`);
    if (n) return si('porton-instalador-migracion', n.rel, `${n.rel} empieza a nombrar ${n.sql}: lo puede instalar o desplegar`);
  }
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
  esControlGraveODeSeguridad, esCopiaOficial, COPIAS_OFICIALES, sqlSuelto, empiezaANombrarUnSql, PLAZO_DE_SQL_MS, paraPruebas,
  VALORES_RIESGO_ALTO_POR, RE_RUTA_SENSIBLE, RE_PORTON, RE_PRODUCCION, RE_PIPELINE_YML, RE_STAGE_PROD,
};
