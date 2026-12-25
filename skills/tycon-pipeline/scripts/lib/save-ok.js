'use strict';
/**
 * save-ok.js — el ok de guardar una story: la firma `save` y su constancia (@story-8.143). El freno de guardar la
 * pide antes de cada commit de la corrida sólo si el perfil dice `approvals.local_commit: coordinator`.
 *
 * `marker.js approve-save` lo firma y deja `saveOk` en el marcador de la corrida; `marker.js save-check` dice si
 * sigue valiendo. Acá vive todo lo que eso mide, sin depender de marker.js:
 *   · reposDeLaCorrida  el repo de la story más todo repo con cambios reales (los de `fileEvents` y los hermanos);
 *   · huellas           por repo, la rama, la base (su rama principal del remoto) y el árbol que produciría su cambio, armado con un
 *                       índice temporal: entran los archivos sin seguimiento y el índice de la persona no se toca;
 *   · vigente           si cada repo sigue en la rama y con el árbol de la huella (o ya commiteado);
 *   · controlesDelCommit el gancho pre-commit de cada repo sobre lo que guardaría el commit, en sólo lectura: lo que lo
 *                       frenaría después del ok se ve antes de firmar. Lo que otra sesión viva declara suyo queda afuera;
 *                       lo propio se mira entero (T-870);
 *   · antesDeFirmar     en toda vía, los controles del commit; por delegación, además, si la corrida terminó limpia, si
 *                       el cambio no toca nada sensible y el aviso al dueño; corre con el pedido de la ventana sin gastar
 *                       (owner-window.js `exigir({ antes })`);
 *   · constancia        el `saveOk` que se escribe después de la firma.
 *
 * Todo lo de afuera (los canales, el envío del aviso, los hallazgos, las firmas de la corrida) entra por parámetro.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const R = require('./path-resolver.js');
const { slashPath } = require('./path-resolver.js');

const RAIZ = path.join(__dirname, '..', '..', '..', '..');
const catalogo = () => require(path.join(RAIZ, 'scripts', 'lib', 'signatures.js'));
// git en inglés: `raizDe` reconoce «fuera de un repo» por el texto del error, que git traduce
const entornoDeGit = () => require(path.join(RAIZ, 'scripts', 'lib', 'clean-git-env.js'));

// la evidencia que escribe el pipeline (hallazgos, aprobaciones, la ronda de revisores): no es código de la story. Sólo
// sus datos y sus informes; cualquier otro archivo bajo `.advisors/` es código, y además sensible (ver `sensibles`)
const EVIDENCIA = '.advisors';
const PATRONES_EVIDENCIA = [`${EVIDENCIA}/**/*.json`, `${EVIDENCIA}/**/*.jsonl`, `${EVIDENCIA}/**/*.md`];
const esEvidencia = (rel) => rel.startsWith(`${EVIDENCIA}/`) && /\.(json|jsonl|md)$/i.test(rel);

/**
 * ¿`rel` es una salida o una captura de una prueba en vivo que su registro nombra con la misma huella? La deja
 * smoke-run.sh en `<carpeta>/<clave>-smoke-outputs/` o `-smoke-captures/`, y el registro `<carpeta>/<clave>-smoke-ledger.jsonl`
 * anota su ruta y su sha256. Una suelta, o una que cambió después de sellarla, no.
 */
function esEvidenciaEnVivo(repo, rel) {
  const m = /^(.*)\/([^/]+)-smoke-(outputs|captures)\/([^/]+)$/.exec(String(rel));
  if (!m || !m[1].startsWith(EVIDENCIA)) return false;
  const [, carpeta, clave, tipo, nombre] = m;
  const sub = `${clave}-smoke-${tipo}/${nombre}`;
  const [campo, huellaCampo] = tipo === 'outputs' ? ['output', 'output_sha'] : ['capture', 'capture_sha'];
  let lineas;
  try { lineas = fs.readFileSync(path.join(repo, carpeta, `${clave}-smoke-ledger.jsonl`), 'utf8').split('\n').filter(Boolean); } catch (_) { return false; }
  let sha;
  try { sha = require('crypto').createHash('sha256').update(fs.readFileSync(path.join(repo, rel))).digest('hex'); } catch (_) { return false; }
  return lineas.some((l) => { try { const o = JSON.parse(l); return o[campo] === sub && o[huellaCampo] === sha; } catch (_) { return false; } });
}
/**
 * ¿`rel` es una captura del portón de navegador (`<carpeta de .advisors>/<clave>-captures-<hora>/<nombre>`) que el índice
 * de esa carpeta (`captures.json`, lo escribe e2e-evidence.js) nombra con su sha256 de ahora? El portón corre después de
 * los revisores y cada corrida deja su carpeta con otra hora: no es código, y sin esto vencía el sello en cada vuelta.
 */
function esCapturaDelPorton(repo, rel) {
  const m = /^(.*\/[^/]+-captures-[^/]+)\/([^/]+)$/.exec(String(rel));
  // sólo una imagen o una grabación (lo que copia e2e-evidence.js), y un archivo común: un guion, otra extensión o un
  // enlace simbólico no son una captura aunque un índice los nombre
  if (!m || !m[1].startsWith(`${EVIDENCIA}/`) || !/\.(png|jpe?g|webp|gif|webm|mp4)$/i.test(m[2])) return false;
  try { if (!fs.lstatSync(path.join(repo, rel)).isFile()) return false; } catch (_) { return false; }
  let indice;
  try { indice = JSON.parse(fs.readFileSync(path.join(repo, m[1], 'captures.json'), 'utf8')); } catch (_) { return false; }
  if (!Array.isArray(indice)) return false;
  let sha;
  try { sha = require('crypto').createHash('sha256').update(fs.readFileSync(path.join(repo, rel))).digest('hex'); } catch (_) { return false; }
  return indice.some((c) => c && c.file === m[2] && c.sha256 === sha);
}
/**
 * ¿`rel` es el guion de la prueba en vivo de una historia (`<carpeta de .advisors>/<clave>-*.js`) que el registro de
 * humos de esa carpeta (`<clave>-smoke-ledger.jsonl`) nombra con su sha256 de ahora? Lo deja smoke-run.sh en `script` y
 * `script_sha` cuando el comando nombra el guion. Un guion que ningún renglón nombra, o que cambió después de correrlo,
 * no: cualquier otro `.js` de `.advisors` sigue siendo código.
 */
function esGuionEnVivo(repo, rel) {
  const m = /^(.*)\/([^/]+)$/.exec(String(rel));
  if (!m || !m[1].startsWith(`${EVIDENCIA}/`) || !/\.js$/.test(m[2])) return false;
  const [, carpeta, nombre] = m;
  let lineas;
  try { lineas = fs.readdirSync(path.join(repo, carpeta)).filter((f) => f.endsWith('-smoke-ledger.jsonl') && nombre.startsWith(`${f.slice(0, -'-smoke-ledger.jsonl'.length)}-`)); } catch (_) { return false; }
  let sha;
  try { sha = require('crypto').createHash('sha256').update(fs.readFileSync(path.join(repo, rel))).digest('hex'); } catch (_) { return false; }
  return lineas.some((ledger) => {
    let texto;
    try { texto = fs.readFileSync(path.join(repo, carpeta, ledger), 'utf8'); } catch (_) { return false; }
    return texto.split('\n').some((l) => { try { const o = JSON.parse(l); return o && o.script === rel && o.script_sha === sha; } catch (_) { return false; } });
  });
}
// el papeleo que no vence el ok de guardar: la evidencia, más las stories y su estado (`specs/`, con su
// `sprint-status.yaml`) y las tareas (`tasks/`), sólo en sus datos y sus informes. Nunca una carpeta oculta, un enlace, lo de la lista sensible ni la configuración de
// una herramienta (`package.json`, `tsconfig.json`): ésos cargan o deciden algo, y cambiarlos pide otro ok
const PAPELEO_DE_LA_HUELLA = ['specs', 'tasks'];
// los trozos de memoria que exporta el cierre antes del commit, después del ok: sólo los comprimidos, sin subcarpetas,
// y el índice que los lista (el exportador lo reescribe con cada trozo)
const MEMORIA = '.engram/chunks';
const INDICE_DE_MEMORIA = '.engram/manifest.json';
const esTrozoDeMemoria = (rel) => rel === INDICE_DE_MEMORIA || new RegExp(`^${MEMORIA.replace('.', '\\.')}/[^/]+\\.jsonl\\.gz$`).test(rel);
// el registro de las exenciones de runtime del repo (runtime-waiver.js): la exención se firma en la ventana y se anota
// después de la última vuelta, así que es papeleo como la evidencia. Sólo esa ruta exacta: el resto de `.tycon/` (la
// configuración del repo) y las demás carpetas ocultas siguen pidiendo otro ok
const EXENCIONES_DE_RUNTIME = '.tycon/runtime-waivers.jsonl';
// …y su carpeta, un archivo por firma (T-515)
const CARPETA_DE_EXENCIONES_DE_RUNTIME = '.tycon/runtime-waivers';
const CONFIGURACION = /^(package(-lock)?|npm-shrinkwrap|tsconfig[\w.-]*|jsconfig)\.json$/;
// un informe de la carpeta qa/: un `.md` hijo directo de una carpeta `qa`, en cualquier nivel
const ES_INFORME_DE_QA = /(^|\/)qa\/[^/]+\.md$/;
const INFORMES_DE_QA = ':(glob)**/qa/*.md';
// los registros y las capturas que deja una corrida en su carpeta, además de su evidencia (`.json`, `.jsonl`, `.md`)
const DATOS_DE_LA_CORRIDA = /\.(txt|log|png|jpe?g|gif|webp|csv)$/i;
function esPapeleoDeLaHuella(rel, modo) {
  if (modo === '120000') return false;
  // en la carpeta de una corrida, los registros y las capturas son papeleo: salen en un pedido sólo si alguien los commitea, y
  // no son código. Sólo esos tipos y como archivos comunes: un guion (un `.js` puesto ahí puede ser un atajo), un
  // ejecutable o un enlace siguen contando
  if (rel.startsWith(`${EVIDENCIA}/pipeline-runs/`) && DATOS_DE_LA_CORRIDA.test(rel)) return modo === '100644';
  if (rel.startsWith(`${EVIDENCIA}/`)) return /\.(json|jsonl|md)$/.test(rel);
  if (rel.startsWith(`${MEMORIA}/`) || rel === INDICE_DE_MEMORIA) return esTrozoDeMemoria(rel);
  if (rel === EXENCIONES_DE_RUNTIME) return true;
  if (path.posix.dirname(rel) === CARPETA_DE_EXENCIONES_DE_RUNTIME && rel.endsWith('.json')) return true;
  // el estado del sprint es papeleo como la story: cambiarlo después de preparar el pedido no es cambiar el código
  const estadoDelSprint = rel.startsWith('specs/') && path.posix.basename(rel) === 'sprint-status.yaml';
  // la carpeta qa/ de una historia puede vivir al lado de specs/ (qa-dir.js): sus informes son papeleo como la story
  const informeDeQa = ES_INFORME_DE_QA.test(rel);
  if (!informeDeQa && (!PAPELEO_DE_LA_HUELLA.some((d) => rel.startsWith(`${d}/`)) || (!/\.(json|jsonl|md)$/.test(rel) && !estadoDelSprint))) return false;
  if (rel.split('/').some((p) => p.startsWith('.')) || CONFIGURACION.test(path.posix.basename(rel))) return false;
  const pats = catalogo().SENSITIVE.map(patron);
  return !pats.some((re) => re.test(rel.toLowerCase()));
}
// las firmas que eximen algo en la corrida: con una de ellas la story no terminó limpia
const EXIMEN = ['critical-waiver', 'runtime-waiver', 'escape:force-manual'];

function git(repo, args, env, input) {
  // con tope y la entrada por un archivo (runGit): cortado, `status` es null y no está bien
  const r = entornoDeGit().runGit(repo, args, { env: entornoDeGit().idiomaFijo(process.env, env), input, maxBuffer: 64 * 1024 * 1024 });
  // `crudo` sin recortar: en `status --porcelain` el primer espacio es parte de la columna del estado
  // `status`: con `--verify --quiet`, 1 es «no existe» y cualquier otro fallo es «no pude preguntar»
  return { ok: r.status === 0, status: r.status, out: r.out, crudo: String(r.raw || ''), err: r.err };
}
const real = (p) => { try { return fs.realpathSync(p); } catch (_) { return path.resolve(p); } };

// los tres informes de la guía del tester que pide DODRT-C7 después de la última vuelta (qa-guide.js)
const INFORMES_DE_LA_GUIA = ['pasos', 'legibilidad', 'legibilidad-ui'];
const esArchivoComun = (modo) => modo === '100644' || modo === '100755';
const INFORME_DE_LA_GUIA = /^(.+)-(pasos|legibilidad|legibilidad-ui)\.md$/;
// `abs` relativa a la raíz real del repo, con `/`, o null si queda afuera. Resuelve la carpeta más cercana que existe y
// le suma lo que falta: un archivo o una carpeta qa que no existen todavía no se resuelven, y con el repo nombrado por un
// enlace (en macOS /var es /private/var) quedaban afuera (T-909)
function relEnElRepo(raiz, abs) {
  let dir = path.dirname(abs);
  const resto = [path.basename(abs)];
  while (!fs.existsSync(dir) && path.dirname(dir) !== dir) { resto.unshift(path.basename(dir)); dir = path.dirname(dir); }
  const r = path.relative(raiz, path.join(real(dir), ...resto));
  return !r || r.startsWith('..') || path.isAbsolute(r) ? null : r.split(path.sep).join('/');
}
// ¿El archivo declara ser una historia (un encabezado con `story:`)? Del disco. Uno que no se puede leer no lo es: la
// excepción de la foto falla hacia contar el cambio
function declaraHistoria(abs) {
  let t;
  try { t = fs.readFileSync(abs, 'utf8'); } catch (_) { return false; }
  return declaraHistoriaElTexto(t);
}
// La regla de story-discovery.js `declaresStoryIdentity`, copiada para no sumar ese módulo a lo que carga el
// despachador (split-contract.test.js T16): un encabezado `---` cerrado con un `story:` con valor
function declaraHistoriaElTexto(texto) {
  let t = String(texto || '').replace(/\r\n?/g, '\n');
  if (t.charCodeAt(0) === 0xfeff) t = t.slice(1);
  if (!t.startsWith('---')) return false;
  const fin = t.indexOf('\n---', 3);
  return fin !== -1 && /^[ \t]*story[ \t]*:[ \t]*\S/im.test(t.slice(3, fin));
}
// la historia que la foto puede sacar: un `.md` que declara ser una historia y no está en la lista de lo sensible. Un
// `storyPath` que apunta a código o a las instrucciones de un agente sigue contando
const historiaQueSeSaca = (abs, rel) => /\.md$/i.test(rel) && !esSensible(rel) && declaraHistoria(abs);
/**
 * El papeleo de la historia de la corrida en `repo`, por su ruta exacta: `{ historia, qa, sprint }`, relativas al repo
 * con `/`. `historia` es el archivo de la historia, o null si no vive en ese repo o no es una historia
 * (`historiaQueSeSaca`); `qa`, los tres informes de su guía del tester (`<carpeta qa>/<clave>-pasos.md`,
 * `-legibilidad.md`, `-legibilidad-ui.md`, con la carpeta y la clave de qa-dir.js `qaPlace`), o vacío si no se pueden
 * calcular; `sprint`, el `sprint-status.yaml` de su carpeta si existe. No mira si la carpeta es oculta: en un repo con
 * las historias en `.specs/`, la historia y su guía son papeleo por su ruta, y el resto de la carpeta oculta sigue
 * contando (T-861, T-866).
 */
function papeleoDeLaHistoria(repo, storyAbs) {
  const nada = { historia: null, qa: [], sprint: null };
  if (!repo || !storyAbs) return nada;
  const raiz = real(repo);
  const abs = path.resolve(storyAbs);
  const historia = relEnElRepo(raiz, abs);
  if (!historia || !historiaQueSeSaca(abs, historia)) return nada;
  let qa = [];
  try {
    const { qaDir, qk } = require('./qa-dir.js').qaPlace(abs);
    qa = INFORMES_DE_LA_GUIA.map((n) => relEnElRepo(raiz, path.join(qaDir, `${qk}-${n}.md`))).filter(Boolean);
  } catch (_) { qa = []; }
  // el estado del sprint de la historia: el cierre pasa su renglón a review. En `specs/` ya es papeleo entero
  const sprint = estadoDelSprintDe(historia, (rel) => fs.existsSync(path.join(raiz, rel)));
  return { historia, qa, sprint };
}
/**
 * El `sprint-status.yaml` de una historia (ruta relativa al repo, con `/`): el de su carpeta o, si no hay, el de la
 * carpeta más cercana hacia arriba, sin salir del repo (las historias en `.specs/base/` y el índice en
 * `.specs/sprint-status.yaml`). `existe(rel)` dice si una ruta está: en el disco o en un árbol de git. Null si no
 * hay ninguno.
 */
function estadoDelSprintDe(historiaRel, existe) {
  if (!historiaRel) return null;
  let dir = path.posix.dirname(historiaRel);
  for (;;) {
    const rel = dir === '.' ? 'sprint-status.yaml' : `${dir}/sprint-status.yaml`;
    if (existe(rel)) return rel;
    if (dir === '.') return null;
    dir = path.posix.dirname(dir);
  }
}
// ¿`rel` es un `sprint-status.yaml` en la carpeta de la historia o en una de arriba? Para validar una lista guardada
function esEstadoDelSprintDe(historiaRel, rel) {
  if (path.posix.basename(rel) !== 'sprint-status.yaml') return false;
  const dir = path.posix.dirname(rel);
  // rutas del repo, con `/`: se comparan como en Linux, la forma en que git las escribe
  return dir === '.' || R.isInside(path.posix.dirname(historiaRel), dir, 'linux');
}
// los archivos de la maqueta de una historia, al lado de su guía del tester: la maqueta, su aprobación, el informe de su
// revisión, sus capturas por ancho y las diferencias declaradas
const ARCHIVOS_DE_LA_MAQUETA = (qk) => new RegExp(`^${qk.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-mockup(\\.html|-approval\\.json|-review\\.json|-\\d+\\.png|-diferencias\\.md)$`);
/**
 * La maqueta de la historia en `repo`, por su ruta exacta: `{ html, aprobacion, es(rel) }` con rutas relativas al repo, o
 * null si no se puede ubicar. `es(rel)` dice si una ruta es uno de sus archivos. Quién la cuenta como papeleo
 * (sólo con su aprobación vigente) lo decide quien la usa.
 */
function maquetaDeLaHistoria(repo, storyAbs) {
  if (!repo || !storyAbs) return null;
  const raiz = real(repo);
  try {
    const { qaDir, qk } = require('./qa-dir.js').qaPlace(path.resolve(storyAbs));
    const html = relEnElRepo(raiz, path.join(qaDir, `${qk}-mockup.html`));
    if (!html) return null;
    const carpeta = path.posix.dirname(html);
    const re = ARCHIVOS_DE_LA_MAQUETA(qk);
    return {
      html, aprobacion: `${carpeta}/${qk}-mockup-approval.json`,
      es: (rel) => path.posix.dirname(rel) === carpeta && re.test(path.posix.basename(rel)),
    };
  } catch (_) { return null; }
}
// lo que la foto del pedido saca además del papeleo de siempre: la historia, su guía y su estado del sprint, por su ruta
// exacta. La historia va primera: `comoLaFoto` la usa para validar las demás
function sinLaHistoriaEn(repo, storyAbs) {
  const p = papeleoDeLaHistoria(repo, storyAbs);
  return p.historia ? [p.historia, ...p.qa, ...(p.sprint ? [p.sprint] : [])] : [];
}
/**
 * La regla con que se tomó una foto (su `sinLaHistoria`), para compararla con lo de ahora: `{ sinLaHistoria }`. La lista
 * guardada se valida, no se cree: la primera ruta tiene que ser una historia en el disco (`historiaQueSeSaca`), y cada
 * una de las demás, un informe de la guía en la carpeta qa de esa historia (qa-dir.js, con la clave de su nombre) o el
 * `sprint-status.yaml` de su carpeta. Lo que no cumple vuelve a contar: falla hacia «cambió». Una foto sin el campo (de
 * antes de esta regla) compara como entonces.
 */
// El número de una historia, con la regla de evidence-key.js `storyIdFrom` (copiada para no sumar ese módulo a lo que
// carga el despachador): el `story:` del encabezado o, sin él, el del nombre del archivo. Null si no se puede leer
function numeroDeLaHistoria(abs) {
  let t;
  try { t = fs.readFileSync(abs, 'utf8'); } catch (_) { return null; }
  if (t.charCodeAt(0) === 0xfeff) t = t.slice(1);
  const fm = (t.replace(/\r\n?/g, '\n').match(/^---\n([\s\S]*?)\n---/) || [])[1] || '';
  const m = fm.match(/^story:\s*["']?([A-Za-z0-9][\w.-]*)/m);
  if (m) return m[1];
  const base = path.basename(abs, '.md');
  const bm = base.match(/^(\d+)-(\d+(?:-\d+)?)/);
  return bm ? `${bm[1]}.${bm[2].replace(/-/g, '.')}` : base;
}
function comoLaFoto(foto) {
  const lista = foto && Array.isArray(foto.sinLaHistoria) ? foto.sinLaHistoria.filter((r) => typeof r === 'string' && r) : [];
  if (!lista.length || !foto.repo) return { sinLaHistoria: [] };
  const sinSubir = (r) => !r.split('/').includes('..') && !path.isAbsolute(r);
  const [historia, ...resto] = lista;
  const abs = path.join(String(foto.repo), historia);
  if (!sinSubir(historia) || !historiaQueSeSaca(abs, historia)) return { sinLaHistoria: [] };
  const raiz = real(String(foto.repo));
  // las claves con que qa-dir.js `qaPlace` ubica la carpeta qa: la del nombre del informe y el número de la historia.
  // Con un número repetido y una carpeta qa de antes, una sola clave elige otra carpeta y los informes volvían a contar
  const sid = numeroDeLaHistoria(abs);
  const valida = (r) => {
    if (!sinSubir(r) || esSensible(r)) return false;
    if (esEstadoDelSprintDe(historia, r)) return true;
    const m = INFORME_DE_LA_GUIA.exec(path.posix.basename(r));
    if (!m) return false;
    // un archivo de muestra adentro de la carpeta qa: la carpeta puede no existir todavía
    let dentro = null;
    try { dentro = relEnElRepo(raiz, path.join(require('./qa-dir.js').qaDirFor(abs, [m[1], sid].filter(Boolean)), r.split('/').pop())); } catch (_) { return false; }
    return dentro === r;
  };
  return { sinLaHistoria: [historia, ...resto.filter(valida)] };
}
// las carpetas temporales de la máquina: la del sistema y las de siempre de Unix
const CARPETAS_TEMPORALES = [os.tmpdir(), '/tmp', '/var/tmp'];

/**
 * La raíz del repo de git que contiene `p` (un archivo que puede no existir, o una carpeta), o null si no está en
 * ningún repo. Cualquier otro fallo de git tira: no poder preguntar no es «no hay repo».
 */
function raizDe(p, recordadas) {
  let d = path.resolve(String(p));
  for (;;) {
    try { if (fs.statSync(d).isDirectory()) break; } catch (_) { /* subo */ }
    const arriba = path.dirname(d);
    if (arriba === d) return null;
    d = arriba;
  }
  // una corrida trae cientos de archivos en pocas carpetas: con `recordadas` (un Map), git se pregunta una vez por
  // carpeta. Cualquier otra cosa se ignora: `.map(raizDe)` pasa el índice de segundo argumento
  if (!(recordadas instanceof Map)) return raizDeCarpeta(d);
  if (recordadas.has(d)) return recordadas.get(d);
  const raiz = raizDeCarpeta(d);
  recordadas.set(d, raiz);
  return raiz;
}

// La raíz de cada repo, por su entrada `.git` en el disco (T-1212, T-1266): una corrida trae archivos de muchas carpetas de
// pocos repos, y en Windows cada `rev-parse` cuesta un cuarto de segundo (13 carpetas, más de 4 s). Las carpetas de un mismo
// repo comparten la respuesta mientras su `.git` más cercano siga siendo el mismo, que se mira sin llamar a git: un
// `git init` o un repo borrado en la misma corrida vuelven a preguntar. Adentro de `.git` no hay árbol: pregunta siempre.
const RAICES = new Map();
function repoDeLaCarpeta(d) {
  let marca;
  try { marca = require('./path-resolver.js').nearestGitFolder(d); } catch (_) { return null; }
  if (!marca) return null;
  const rel = path.relative(marca, real(d));
  if (rel.split(path.sep).includes('.git')) return null;
  // un repo pelado entre la carpeta y su `.git` (tiene HEAD, objects y refs, sin `.git`): no es el repo de afuera
  const tramos = rel ? rel.split(path.sep) : [];
  for (let i = tramos.length; i > 0; i--) {
    const c = path.join(marca, ...tramos.slice(0, i));
    if (['HEAD', 'objects', 'refs'].every((n) => fs.existsSync(path.join(c, n)))) return null;
  }
  return marca;
}

function raizDeCarpeta(d) {
  const marca = repoDeLaCarpeta(d);
  if (marca && RAICES.has(marca)) return RAICES.get(marca);
  const r = git(d, ['rev-parse', '--show-toplevel']);
  if (r.ok && r.out) {
    const raiz = real(r.out);
    if (marca) RAICES.set(marca, raiz);
    return raiz;
  }
  if (/not a git repository/i.test(r.err)) return null;
  throw new Error(`no pude preguntarle a git por ${d} (${r.err || 'sin salida'})`);
}

/** ¿El repo tiene cambios: algo en `git status`, o commits propios contra su base? */
function tieneCambios(repo) {
  const st = git(repo, ['status', '--porcelain']);
  if (!st.ok || st.out) return true;   // «no pude mirar» cuenta como cambio: el repo entra y su huella dice qué hay
  const d = git(repo, ['diff', '--name-only', `${BASE(repo)}...HEAD`]);
  return !d.ok || !!d.out;
}

/**
 * Las rutas absolutas (o desde `~/`) que la story declara en `files_to_modify` y `files_to_create`: nombran archivos de
 * otro repo. Lee la lista con o sin sangría, y la lista en línea (`[a, b]`); una ruta entre comillas puede tener
 * espacios. Una story que no se puede leer, o que no está en el disco, tira: sin ella no se sabe qué repos declara.
 */
function rutasDeclaradas(storyPath) {
  if (!storyPath) return [];
  const texto = fs.readFileSync(storyPath, 'utf8');
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(texto);
  if (!fm) return [];
  const crudas = [];
  let enLista = false;
  for (const l of fm[1].split(/\r?\n/)) {
    const clave = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(l);
    if (clave) {
      enLista = /^files_to_(modify|create)$/.test(clave[1]);
      const enLinea = enLista && /^\[(.*)\]/.exec(clave[2].trim());
      if (enLinea) crudas.push(...enLinea[1].split(','));
      continue;
    }
    const item = enLista && /^\s*-\s+(.*)$/.exec(l);
    if (item) crudas.push(item[1]);
  }
  const out = [];
  for (const c of crudas) {
    const s = c.trim();
    const q = /^(['"])(.*?)\1/.exec(s);
    const ruta = q ? q[2] : s.replace(/\s+#.*$/, '').trim();
    if (!ruta) continue;
    if (ruta.startsWith('~/')) out.push(path.join(os.homedir(), ruta.slice(2)));
    else if (path.isAbsolute(ruta)) out.push(ruta);
  }
  return out;
}

/**
 * Los repos de la corrida: el de la story y el del código siempre; los de `fileEvents`, los `hermanos` (de
 * `evidence.companion_repos`) y los que nombra la story en `files_to_modify`, sólo con cambios reales. `fileEvents`
 * suma, nunca define: un cambio hecho por consola entra por el repo que lo tiene.
 */
function reposDeLaCorrida({ marker = {}, hermanos = [] } = {}) {
  const fijos = [];
  for (const p of [marker.storyPath, marker.repoPath].filter(Boolean)) {
    const r = raizDe(p);
    if (!r) throw new Error(`${p} no está en un repo de git`);
    fijos.push(r);
  }
  // un evento o un hermano fuera de todo repo no tiene qué guardar. Un repo que entra sólo por una edición, vive en una
  // carpeta temporal y no tiene `origin` (el `git init` de juguete con que la corrida midió algo) tampoco: el ok no lo
  // cubre, y un commit o un push ahí pide su propio ok (`vigente`). Un clon o un worktree de un repo real (con `origin`)
  // entra aunque esté ahí, y los hermanos y lo que declara la story, siempre. «Sin origin» es la salida 2 de git (no existe
  // el remoto): si git no pudo contestar, no se sabe, y el repo entra
  const temporales = CARPETAS_TEMPORALES.map(real);
  const enTemporal = (r) => temporales.some((d) => R.isInside(r, d));
  const deJuguete = (r) => enTemporal(r) && git(r, ['remote', 'get-url', 'origin']).status === 2;
  // la raíz de cada carpeta y si cada repo es de juguete, una vez por corrida de esta función: no entre corridas, porque
  // una carpeta puede pasar a ser un repo (`git init`) entre dos preguntas
  const recordadas = new Map();
  const raiz = (p) => raizDe(p, recordadas);
  const deEventos = new Set((Array.isArray(marker.fileEvents) ? marker.fileEvents : []).map((e) => e && e.path).filter(Boolean).map(raiz)
    .filter(Boolean));
  const posibles = [
    ...[...deEventos].filter((r) => !deJuguete(r)),
    ...hermanos.map(raiz),
    ...rutasDeclaradas(marker.storyPath).map(raiz),
  ].filter(Boolean);
  const out = [...new Set(fijos)];
  for (const r of new Set(posibles)) if (!out.includes(r) && tieneCambios(r)) out.push(r);
  return out;
}

/**
 * El índice aparte `indice` con el árbol de HEAD (o vacío, sin commits), listo para `add -A`: `{ ok }` o `{ ok: false,
 * err }`. Parte de una copia del índice real vuelta a HEAD con `read-tree --reset`, que conserva lo que git ya sabe de
 * cada archivo que no cambió: desde cero, `add -A` volvía a leer y hashear cada archivo del repo (12,8 s en un repo de
 * 15.600 archivos con la máquina cargada, y el freno del commit no alcanzaba a decidir). El árbol es el de siempre, con
 * la regla de git (la de `git status`): un archivo con el mismo tamaño, la misma fecha, el mismo instante del último
 * cambio y el mismo inodo que anotó el índice no se vuelve a leer. Un cambio del mismo tamaño con la fecha forzada hacia
 * atrás y hecho dentro del mismo segundo en que el archivo se preparó queda fuera; desde cero se veía.
 *   · lo preparado se descarta igual, también lo preparado y vuelto a editar (con `-m`, git se niega y volvía lo lento);
 *   · la copia conserva la fecha del índice real: con una fecha nueva, git dejaría de volver a mirar un archivo editado en
 *     el mismo segundo en que se escribió el índice, y un cambio del mismo tamaño quedaría fuera de la huella;
 *   · `env` trae la regla fija (conReglaDeGit): la configuración de la persona no la afloja;
 *   · un índice con archivos marcados para no mirarse (assume-unchanged, skip-worktree) se arma desde HEAD, como antes:
 *     la copia llevaría las marcas y `add -A` los saltearía;
 *   · en Windows, desde HEAD (copiaElIndiceReal).
 * Sin índice real, o si algo de lo anterior falla, desde HEAD como siempre.
 */
function indiceDesdeHead(repo, indice, env, tieneHead) {
  if (tieneHead && copiaElIndiceReal()) {
    const delRepo = git(repo, ['rev-parse', '--path-format=absolute', '--git-path', 'index']);
    let copiado = false;
    if (delRepo.ok && delRepo.out) {
      try {
        const st = fs.statSync(delRepo.out);
        fs.copyFileSync(delRepo.out, indice);
        fs.utimesSync(indice, st.atime, st.mtime);
        copiado = true;
      } catch (_) { copiado = false; }
    }
    if (copiado && git(repo, ['read-tree', '--reset', 'HEAD'], env).ok && sinMarcasDeNoMirar(repo, env)) return { ok: true };
  }
  const r = git(repo, tieneHead ? ['read-tree', 'HEAD'] : ['read-tree', '--empty'], env);
  return r.ok ? { ok: true } : { ok: false, err: r.err };
}
/**
 * ¿La huella puede partir de una copia del índice real en esta plataforma? En Windows no (T-1221): git de Windows anota
 * como «último cambio» la fecha de creación del archivo, que no se mueve al editarlo, y no anota inodo. Un cambio del
 * mismo tamaño con la fecha forzada hacia atrás pasaría por un archivo que no cambió, aun con la regla fija
 * (core.trustctime), y una firma de guardar seguiría valiendo después de ese cambio. Ahí la huella se arma desde HEAD:
 * más lenta, pero `add -A` vuelve a leer cada archivo.
 */
function copiaElIndiceReal(plataforma = process.platform) { return plataforma !== 'win32'; }
// El entorno del índice aparte con la regla de git fija, para que la configuración de la persona no deje fuera de la
// huella lo que desde cero entraba:
//   · git mira también el instante del último cambio de cada archivo (core.trustctime, core.checkStat): con `false` o
//     `minimal`, alcanzaría con forzar la fecha de un archivo hacia atrás para esconder un cambio del mismo tamaño;
//   · sin monitor de archivos (core.fsmonitor): uno que no avisa de un cambio lo dejaría fuera;
//   · sin la memoria de carpetas de los archivos nuevos (core.untrackedCache), que la copia traería del índice real y
//     desde cero no estaba: git vuelve a recorrer las carpetas.
// Sin lo que deja un `git -c` en el entorno (GIT_CONFIG_PARAMETERS), que gana sobre GIT_CONFIG_COUNT: un commit con
// `-c core.trustctime=false` aflojaría la regla. Vacío y no borrado, porque `git()` vuelve a sumar el entorno del proceso
function conReglaDeGit(env) {
  return entornoDeGit().conConfigDeGit({ ...process.env, ...env, GIT_CONFIG_PARAMETERS: '' }, {
    'core.trustctime': 'true', 'core.checkStat': 'default', 'core.fsmonitor': 'false', 'core.untrackedCache': 'false',
  });
}
// ¿Ninguna entrada del índice `env` marcada para no mirarse? En `ls-files -v`, una letra minúscula es assume-unchanged
// y una «S», skip-worktree. Sin poder preguntar, false: se arma desde HEAD
function sinMarcasDeNoMirar(repo, env) {
  const ls = git(repo, ['ls-files', '-v', '-z'], env);
  return ls.ok && !ls.crudo.split('\0').some((e) => e && (/^[a-z]/.test(e) || e[0] === 'S'));
}

/**
 * Los archivos de `repo` que declara como suyos otra sesión viva (scripts/lib/live-sessions.js `claimedByOthers`):
 * `{ rels, quienes }`, con `rels` relativas a la raíz y con `/`. Lo que declara también la propia sigue adentro. Sin poder
 * leer los marcadores, ninguno: se mira todo, como antes (T-870).
 */
function ajenosDe(repo, { sesion = null, casa = os.homedir() } = {}) {
  const raiz = git(repo, ['rev-parse', '--show-toplevel']);
  if (!raiz.ok || !raiz.out) return { rels: [], quienes: [] };
  let r;
  try { r = require(path.join(RAIZ, 'scripts', 'lib', 'live-sessions.js')).claimedByOthers({ selfSessionId: sesion || require('./session-id.js').resolveSessionId(), home: casa }); } catch (e) {
    process.stderr.write(`save-ok: no pude leer qué archivos declaran otras sesiones (${String((e && e.message) || e).split('\n')[0]}): los controles del commit miran todo\n`);
    return { rels: [], quienes: [] };
  }
  const base = real(raiz.out);
  const rels = new Set();
  const quienes = [];
  for (const s of r.sessions) {
    let suyos = 0;
    for (const f of s.files) {
      const rel = relEnElRepo(base, f);
      if (rel && rel !== '.git' && !rel.startsWith('.git/')) { rels.add(rel); suyos++; }
    }
    if (suyos) quienes.push(`la ${s.storyId} de ${String(s.sessionId).slice(0, 8)}`);
  }
  return { rels: [...rels].sort(), quienes };
}
// Saca del índice aparte `env` los archivos `rels`: quedan como en HEAD (o fuera, si HEAD no los tiene o no hay HEAD).
// Sólo una ruta que es un archivo del índice o de HEAD, tal cual: una carpeta declarada no se lleva lo que tiene adentro
// (lo propio y lo de nadie). Rutas literales, por la entrada: sin comodines ni el tope de la línea de comandos
function sacarAjenos(repo, env, tieneHead, rels) {
  if (!rels || !rels.length) return { ok: true };
  const enIndice = git(repo, ['ls-files', '-z'], env);
  if (!enIndice.ok) return { ok: false, err: enIndice.err };
  const archivos = new Set(enIndice.crudo.split('\0').filter(Boolean));
  if (tieneHead) {
    const enHead = git(repo, ['ls-tree', '-r', '-z', '--name-only', 'HEAD']);
    if (!enHead.ok) return { ok: false, err: enHead.err };
    for (const f of enHead.crudo.split('\0')) if (f) archivos.add(f);
  }
  const exactos = rels.filter((f) => archivos.has(f));
  if (!exactos.length) return { ok: true };
  const entrada = exactos.map((f) => `${f}\0`).join('');
  const r = tieneHead
    ? git(repo, ['reset', '-q', '--pathspec-from-file=-', '--pathspec-file-nul', 'HEAD'], { ...env, GIT_LITERAL_PATHSPECS: '1' }, entrada)
    : git(repo, ['update-index', '--force-remove', '-z', '--stdin'], env, entrada);
  return r.ok ? { ok: true } : { ok: false, err: r.err };
}

/**
 * La huella de un repo: `{ repo, rama, base, arbol }` (`base` null si su rama principal del remoto no se resuelve; `error` si no se pudo).
 * Con `{ conPapeleo: true }`, `arbol` es el del commit entero, papeleo incluido: lo que mira el gancho pre-commit.
 * `sinLaHistoria`: rutas exactas que también salen del árbol si son archivos comunes (la historia de la corrida y su guía,
 * `sinLaHistoriaEn`); la huella las trae para que quien la compare después saque las mismas. Con `conPapeleo`, no se usa.
 * `sinAjenos`: rutas del repo que quedan como en HEAD (las que declara otra sesión viva, `ajenosDe`).
 */
function huella(repo, opciones) {
  const conPapeleo = !!(opciones && typeof opciones === 'object' && opciones.conPapeleo === true);
  const sinLaHistoria = !conPapeleo && opciones && typeof opciones === 'object' && Array.isArray(opciones.sinLaHistoria) ? opciones.sinLaHistoria : [];
  const sinAjenos = opciones && typeof opciones === 'object' && Array.isArray(opciones.sinAjenos) ? opciones.sinAjenos : [];
  const rama = git(repo, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const base = git(repo, ['rev-parse', '--verify', '--quiet', `${BASE(repo)}^{commit}`]);
  const gitDir = git(repo, ['rev-parse', '--absolute-git-dir']);
  if (!rama.ok || !gitDir.ok) return { repo, rama: null, base: null, arbol: null, error: rama.err || gitDir.err || 'no es un repo de git' };
  // el árbol que produciría el commit de todo: un índice aparte, desde HEAD, con todo lo del disco (respeta .gitignore).
  // Sin el papeleo (esPapeleoDeLaHuella): approve-save escribe su propia aprobación en la evidencia después de tomar la
  // huella, y la story cambia de estado después del ok
  const indice = path.join(gitDir.out, `save-ok-index-${process.pid}-${Date.now()}`);
  try {
    const env = conReglaDeGit({ GIT_INDEX_FILE: indice });
    const falla = (p, r) => ({ repo, rama: rama.out, base: base.ok ? base.out : null, arbol: null, error: `git ${p}: ${r.err}` });
    // `cabeza`: el commit en que estaba la rama al tomar la foto. Empujarlo es empujar lo de antes de preparar. Sin
    // commits no hay; si git no pudo decirlo, no hay foto
    const head = git(repo, ['rev-parse', '--verify', '--quiet', 'HEAD']);
    if (!head.ok && head.status !== 1) return falla('rev-parse HEAD', head);
    const tieneHead = head.ok && !!head.out;
    const desde = indiceDesdeHead(repo, indice, env, tieneHead);
    if (!desde.ok) return falla('read-tree', desde);
    const add = git(repo, ['add', '-A'], env);
    if (!add.ok) return falla('add', add);
    const fuera = sacarAjenos(repo, env, tieneHead, sinAjenos);
    if (!fuera.ok) return falla('reset', fuera);
    // otra copia de un repo anidada sin commitear entra como un enlace a su commit (modo 160000): nunca sale en un pedido
    // y la foto no coincidiría con ningún commit de la rama. La que ya está commiteada (un submódulo) queda
    const anidados = reposAnidadosNuevos(repo, env, tieneHead);
    if (anidados.error) return falla(anidados.paso, anidados);
    if (anidados.rutas.length) {
      const rm = git(repo, ['update-index', '--force-remove', '-z', '--stdin'], env, anidados.rutas.map((f) => `${f}\0`).join(''));
      if (!rm.ok) return falla('update-index', rm);
    }
    const arbol = conPapeleo ? arbolEntero(repo, env) : arbolSinPapeleo(repo, env, sinLaHistoria);
    if (arbol.error) return falla(arbol.paso, arbol);
    return { repo, rama: rama.out, base: base.ok && base.out ? base.out : null, arbol: arbol.out, cabeza: tieneHead ? head.out : null,
      ...(sinLaHistoria.length ? { sinLaHistoria: [...sinLaHistoria] } : {}) };
  } finally {
    try { fs.unlinkSync(indice); } catch (_) { /* no llegó a existir */ }
  }
}
/** Las huellas de varios repos; con `story` (la ruta de la historia de la corrida), cada una sin su historia y su guía. */
function huellas(repos, { story = null } = {}) { return repos.map((r) => huella(r, { sinLaHistoria: story ? sinLaHistoriaEn(r, story) : [] })); }

// Las rutas del índice aparte `env` que son otra copia de un repo (modo 160000) y que HEAD no tiene así: `{ rutas }` o
// `{ error, paso, err }`.
function reposAnidadosNuevos(repo, env, tieneHead) {
  const ls = git(repo, ['ls-files', '-s', '-z'], env);
  if (!ls.ok) return { error: true, paso: 'ls-files', err: ls.err };
  const enlaces = ls.crudo.split('\0').filter((e) => e.startsWith('160000 ')).map((e) => e.slice(e.indexOf('\t') + 1));
  if (!enlaces.length) return { rutas: [] };
  if (!tieneHead) return { rutas: enlaces };
  const lt = git(repo, ['ls-tree', '-z', 'HEAD', '--', ...enlaces]);
  if (!lt.ok) return { error: true, paso: 'ls-tree', err: lt.err };
  const enHead = new Set(lt.crudo.split('\0').filter((e) => e.startsWith('160000 ')).map((e) => e.slice(e.indexOf('\t') + 1)));
  return { rutas: enlaces.filter((r) => !enHead.has(r)) };
}

// El árbol del índice aparte `env`, tal cual: `{ out }` o `{ error, paso, err }`.
function arbolEntero(repo, env) {
  const arbol = git(repo, ['write-tree'], env);
  return arbol.ok ? { out: arbol.out } : { error: true, paso: 'write-tree', err: arbol.err };
}

// El árbol del índice aparte `env`, sin el papeleo: `{ out }` o `{ error, paso, err }`. `sinLaHistoria`: además, esas
// rutas exactas si son archivos comunes (un enlace con su nombre sigue contando).
function arbolSinPapeleo(repo, env, sinLaHistoria = []) {
  const exactas = new Set(sinLaHistoria);
  const ls = git(repo, ['ls-files', '-s', '-z', '--', EVIDENCIA, MEMORIA, INDICE_DE_MEMORIA, EXENCIONES_DE_RUNTIME, CARPETA_DE_EXENCIONES_DE_RUNTIME, ...PAPELEO_DE_LA_HUELLA, INFORMES_DE_QA,
    ...[...exactas].map((r) => `:(literal)${r}`)], env);
  if (!ls.ok) return { error: true, paso: 'ls-files', err: ls.err };
  // cada entrada: «<modo> <blob> <etapa>\t<ruta>»
  const fuera = [...new Set(ls.crudo.split('\0').filter(Boolean).map((e) => { const t = e.indexOf('\t'); return [e.slice(0, 6), e.slice(t + 1)]; })
    .filter(([modo, rel]) => esPapeleoDeLaHuella(rel, modo) || (exactas.has(rel) && esArchivoComun(modo))).map(([, rel]) => rel))];
  if (fuera.length) {
    const rm = git(repo, ['update-index', '--force-remove', '-z', '--stdin'], env, fuera.map((f) => `${f}\0`).join(''));
    if (!rm.ok) return { error: true, paso: 'update-index', err: rm.err };
  }
  const arbol = git(repo, ['write-tree'], env);
  return arbol.ok ? { out: arbol.out } : { error: true, paso: 'write-tree', err: arbol.err };
}

/**
 * El árbol de un commit (una rama, `HEAD` o un hash), sin el papeleo, comparable con el de la huella: lo que manda un
 * empuje de ese commit. `{ commit, arbol }` o `{ error }`.
 */
function arbolDelCommit(repo, ref, { sinLaHistoria = [] } = {}) {
  const commit = git(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  // `falta`: el repo no lo tiene (salida 1), y un empuje de algo que no existe no manda nada (git lo rechaza). Cualquier
  // otro fallo es no haber podido preguntar
  if (commit.status === 1) return { error: `no encuentro lo que se empuja en ${repo}`, falta: true };
  if (!commit.ok || !commit.out) return { error: `git rev-parse: ${commit.err || 'sin respuesta'}` };
  const gitDir = git(repo, ['rev-parse', '--absolute-git-dir']);
  if (!gitDir.ok) return { error: gitDir.err || 'no es un repo de git' };
  const indice = path.join(gitDir.out, `save-ok-commit-${process.pid}-${Date.now()}`);
  try {
    const env = { GIT_INDEX_FILE: indice };
    const r = git(repo, ['read-tree', commit.out], env);
    if (!r.ok) return { error: `git read-tree: ${r.err}` };
    const arbol = arbolSinPapeleo(repo, env, sinLaHistoria);
    return arbol.error ? { error: `git ${arbol.paso}: ${arbol.err}` } : { commit: commit.out, arbol: arbol.out };
  } finally {
    try { fs.unlinkSync(indice); } catch (_) { /* no llegó a existir */ }
  }
}

/**
 * Los archivos sin seguir de ahora que explican la diferencia entre la foto (`arbol`) y lo que sale (`otro`): si la
 * foto sin ellos es `otro`, sus rutas; si no (o no hay ninguno), una lista vacía. La foto toma todo lo del disco que no
 * está ignorado, así que un archivo que nadie va a commitear (el tablero de otra herramienta) la separa del remoto.
 * Quien llama decide qué hacer: esto no dice si el archivo va o no en el pedido. `{ rutas }` o `{ error }`.
 */
function sinSeguirQueSeparan(repo, arbol, otro) {
  const sin = git(repo, ['ls-files', '-z', '--others', '--exclude-standard']);
  if (!sin.ok) return { error: `no pude listar los archivos sin seguimiento (${sin.err})` };
  // sólo los que están en la foto y no en lo que sale: el papeleo y los repos anidados, que la foto no toma, no se nombran
  const dif = git(repo, ['diff-tree', '-r', '-z', '--name-only', '--no-renames', otro, arbol]);
  if (!dif.ok) return { error: `git diff-tree: ${dif.err}` };
  const difieren = new Set(dif.crudo.split('\0').filter(Boolean));
  const rutas = sin.crudo.split('\0').filter((f) => f && difieren.has(f));
  if (!rutas.length) return { rutas: [] };
  const gitDir = git(repo, ['rev-parse', '--absolute-git-dir']);
  if (!gitDir.ok) return { error: gitDir.err || 'no es un repo de git' };
  const indice = path.join(gitDir.out, `save-ok-sueltos-${process.pid}-${Date.now()}`);
  try {
    const env = { GIT_INDEX_FILE: indice };
    const r = git(repo, ['read-tree', arbol], env);
    if (!r.ok) return { error: `git read-tree: ${r.err}` };
    const rm = git(repo, ['update-index', '--force-remove', '-z', '--stdin'], env, rutas.map((f) => `${f}\0`).join(''));
    if (!rm.ok) return { error: `git update-index: ${rm.err}` };
    const w = git(repo, ['write-tree'], env);
    if (!w.ok) return { error: `git write-tree: ${w.err}` };
    return { rutas: w.out === otro ? rutas : [] };
  } finally {
    try { fs.unlinkSync(indice); } catch (_) { /* no llegó a existir */ }
  }
}

// lo que puede tardar la lectura de la punta en el remoto antes de darla por perdida
const PUNTA_MS = Number(process.env.TYCON_SAVE_REMOTE_MS) > 0 ? Number(process.env.TYCON_SAVE_REMOTE_MS) : 15000;

/**
 * La punta de la rama actual en el remoto, leída en vivo (`git ls-remote`, con tope): lo que sale en un pull request es
 * eso, no la copia local de la rama remota, que puede estar vieja. La rama es la del mismo nombre en el remoto de
 * empuje (`branch.X.pushRemote`, `remote.pushDefault`, el del seguimiento, `origin`). `{ commit, arbol }`; `{ falta: true }` si la rama no está
 * en el remoto; `{ error }` si no se pudo leer, o si la punta no está en esta copia (sin ella no se conoce su árbol).
 */
function puntaRemota(repo, timeoutMs = PUNTA_MS, { sinLaHistoria = [] } = {}) {
  const rama = git(repo, ['symbolic-ref', '-q', '--short', 'HEAD']);
  if (!rama.ok || !rama.out) return { error: 'no estoy en una rama' };
  // la rama de un pedido es la del mismo nombre en el remoto de empuje: el seguimiento (`branch.X.merge`) no lo dice, y
  // una rama creada desde `origin/main` sigue a main. Un seguimiento a la copia misma (`.`) no es un remoto
  const conf = (k) => git(repo, ['config', '--get', k]).out;
  const seguido = conf(`branch.${rama.out}.remote`);
  const remoto = conf(`branch.${rama.out}.pushRemote`) || conf('remote.pushDefault') || (seguido && seguido !== '.' ? seguido : '') || 'origin';
  const ref = `refs/heads/${rama.out}`;
  const r = R.spawnGit(repo, ['ls-remote', '--', remoto, ref], {
    timeout: timeoutMs, env: entornoDeGit().idiomaFijo(process.env, { GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' }),
  });
  if (r.error || r.status !== 0) {
    const por = r.error ? (r.error.code === 'ETIMEDOUT' ? `no respondió en ${Math.round(timeoutMs / 1000)} s` : r.error.message)
      : (String(r.stderr || '').trim().split('\n').pop() || `git ls-remote salió ${r.status}`);
    return { error: `${remoto}: ${por}` };
  }
  const linea = String(r.stdout || '').split('\n').map((l) => l.split('\t')).find((p) => p[1] === ref);
  if (!linea) return { falta: true };
  const commit = linea[0].trim();
  const c = arbolDelCommit(repo, commit, { sinLaHistoria });
  if (c.falta) return { error: `la punta ${commit.slice(0, 9)} de ${remoto} no está en esta copia (\`git fetch\`)` };
  return c;
}

// lo que pueden tardar los controles del commit de todos los repos antes de darlos por colgados: los del arnés, ~30 s; con
// un revisor tocado, su chequeo de vida suma ~40 s, y hasta ~2 min si confirma un rojo. Debajo del plazo con que la
// ventana espera al chequeo (owner-window.js, 240 s)
/**
 * El público de la historia para los controles del privado adelgazado, o null. Su gancho toma los guiones del arnés
 * (`harness_dir()`, que lee `TYCON_GUIDES_DIR`); con el arnés instalado no encuentra el guion nuevo que trae el pedido
 * público hasta que entra. Es la misma regla que `private-tree.js findPublic` para el público de la historia (el hermano
 * declarado con `version.json` y `scripts/`, en una rama que no es `main` y que es la del privado o nombra la historia),
 * sin lo demás: esa función, con un público en otra rama, trae `origin/main` de la red, y estos controles son de sólo
 * lectura y con plazo. Sin la historia, vale sólo la rama del privado. Ante cualquier duda, null: el arnés instalado.
 */
function publicoDeLaHistoria(repo, story) {
  try {
    if (!require('./thin-private.js').isThinPrivate(repo)) return null;
    const cr = require('./companion-repos.js');
    const faltan = [];
    const base = cr.companionRoots(repo, story || null, { onMissing: (nombre) => faltan.push(nombre), onWarning: () => {} })
      .find((r) => fs.existsSync(path.join(r, 'version.json')) && fs.existsSync(path.join(r, 'scripts')));
    if (faltan.length) process.stderr.write(`save-ok: el hermano declarado ${faltan.join(', ')} no está en disco: los controles de ${path.basename(repo)} corren con el arnés instalado\n`);
    if (!base) return null;
    const rama = git(base, ['symbolic-ref', '-q', '--short', 'HEAD']);
    const suya = rama.ok ? rama.out : '';
    if (!suya || suya === 'main') return null;
    return suya === cr.ramaDe(repo) || (story && cr.ramaNombraLaStory(suya, cr.numeroDeLaStory(story))) ? base : null;
  } catch (e) {
    // no poder buscarlo no es «no hay»: los controles corren como siempre, pero se dice
    process.stderr.write(`save-ok: no pude buscar el público de la historia para ${path.basename(repo)} (${String((e && e.message) || e).split('\n')[0]}): sus controles corren con el arnés instalado\n`);
    return null;
  }
}

const CONTROLES_MS = 210000;
const ultimas = (texto, max = 1200) => {
  const l = String(texto || '').split('\n').map((x) => x.trim()).filter(Boolean);
  const frenos = l.filter((x) => /^(⛔|🔴|✖)/.test(x));
  const s = (frenos.length ? frenos : l.slice(-12)).join(' · ');
  return s.length > max ? `${s.slice(0, max)}…` : s;
};

/**
 * En Windows el árbol de procesos no une a git con el bash del gancho: el proceso del medio ya terminó. Se lo reconoce por
 * `marca`, el nombre del índice de esta vez, que todo el gancho hereda en GIT_INDEX_FILE; con cada bash que la tiene va su
 * grupo (los programas que lanzó), y con cada uno su árbol. Hasta tres cortes: uno puede lanzar otro mientras se corta.
 * El guion cierra con «fin» sólo si pudo leer el entorno de un proceso (el suyo): sin eso, o con un renglón que no es un
 * número, no se corta nada. Devuelve '' si cortó y ya no queda nada, o lo que hay que decir. `bash` y `correr` se inyectan en las pruebas.
 */
const PIDS_CON_LA_MARCA = `PATH=/usr/bin:$PATH; grupos=' '
for f in $(grep -lszF -- "$1" /proc/[0-9]*/environ); do read -r g < "$(dirname "$f")/pgid" && [ "$g" -gt 1 ] && grupos="$grupos$g "; done
for p in /proc/[0-9]*; do read -r g < "$p/pgid" && case "$grupos" in *" $g "*) cat "$p/winpid" ;; esac; done
grep -qzF = "/proc/$$/environ" && echo fin`;
function cortarBashDelGancho(marca, { bash, correr } = {}) {
  const sh = bash || require(path.join(RAIZ, 'scripts', 'lib', 'git-bash.js')).findGitBash().path;
  const lanzar = correr || ((cmd, args) => require('child_process').spawnSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, timeout: 5000 }));
  for (let cortes = 0; sh; cortes += 1) {
    const r = lanzar(sh, ['-c', PIDS_CON_LA_MARCA, 'marca', marca]);
    const pids = String(r.stdout || '').split(/\r?\n/).filter(Boolean);
    if (r.status !== 0 || pids.pop() !== 'fin' || pids.some((p) => !/^[1-9]\d*$/.test(p))) break;
    if (!pids.length && cortes) return '';
    if (!pids.length || cortes === 3) break;
    lanzar(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'), ['/T', '/F', ...pids.flatMap((p) => ['/PID', p])]);
  }
  return '. No pude confirmar que se cortó lo que lanzó el gancho: puede seguir corriendo';
}

/**
 * Los controles del commit de cada repo (el gancho pre-commit que git correría) sobre lo que guardaría el commit de todo:
 * un índice aparte desde HEAD con todo lo del disco, como la huella; el índice de la persona no se toca. Corren con
 * `TYCON_PRECOMMIT_READ_ONLY=1`: un control que escribe (regenerar un archivo, exportar la memoria) no escribe y frena si
 * hacía falta. Si el árbol cambió igual, el ok nacería vencido y no se firma. Colgados o sin poder correrlos, tampoco:
 * no poder mirar no es verde. `{ codigo: 0 }` o `{ codigo: 2, motivo }`. `para`: 'firma' (el ok de guardar) o 'pedido'
 * (el cierre de «Preparar el pull request», que toma la foto del pedido): cambia sólo lo que el motivo dice que hay que hacer.
 * Con 'revision', `volver` reemplaza el «volvé a lanzar» del motivo.
 * Lo que otra sesión viva declara suyo (`ajenosDe`: sus archivos y su historia) queda como en HEAD, en lo que se mira y
 * en las huellas de antes y después; lo dice en una línea. Lo propio y lo de nadie se mira entero (T-870). `sesion` (la
 * propia; por defecto, la del entorno) y `casa` (el HOME de los marcadores) se inyectan en las pruebas. `ajenos`: lo que
 * ya leyó quien llama con `ajenosDe` (con un solo repo), para dejar afuera lo mismo que su atajo.
 */
function controlesDelCommit({ repos, timeoutMs = CONTROLES_MS, para = 'firma', story = null, volver: volverPedido = null, sesion = null, casa = os.homedir(), ajenos: leidos = null }) {
  const pedido = para === 'pedido';
  // 'revision': antes de lanzar los revisores o el pase (lib/commit-checks-first.js). Mira todo el disco, como la foto
  // del pedido: lo que se revisa es el cambio entero, no lo preparado
  const revision = para === 'revision';
  // `volver` cambia qué hacer después en una revisión que no se lanza sino que cierra un paso (commit-checks-first.js)
  const volver = pedido ? 'commiteá lo regenerado y volvé a cerrar «Preparar el pull request»'
    : revision ? (volverPedido || 'volvé a lanzar') : 'volvé a pedir la firma';
  const vencido = pedido ? 'la foto del pull request nacería vieja'
    : revision ? 'lo revisado no sería lo que se guarda' : 'el ok nacería vencido';
  const limite = Date.now() + timeoutMs;
  for (const repo of repos) {
    const nombre = path.basename(repo);
    const no = (m) => ({ codigo: 2, motivo: `${nombre}: ${m}` });
    // el privado adelgazado corre sus controles con el arnés del público de la historia; los demás repos, como siempre
    const publico = publicoDeLaHistoria(repo, story);
    const gitDir = git(repo, ['rev-parse', '--absolute-git-dir']);
    if (!gitDir.ok) return no(`no pude correr los controles del commit (${gitDir.err || 'no es un repo de git'})`);
    const ajenos = leidos && repos.length === 1 && Array.isArray(leidos.rels) ? leidos : ajenosDe(repo, { sesion, casa });
    if (ajenos.rels.length) {
      const muestra = ajenos.rels.slice(0, 6).join(', ') + (ajenos.rels.length > 6 ? `, y ${ajenos.rels.length - 6} más` : '');
      process.stderr.write(`ℹ️  controles del commit (${nombre}): dejo afuera ${ajenos.rels.length === 1 ? 'un archivo' : `${ajenos.rels.length} archivos`} que declara otra sesión viva (${ajenos.quienes.join('; ')}): ${muestra}. Lo suyo lo miran sus controles y la CI de su pedido.\n`);
    }
    const antes = huella(repo, { sinAjenos: ajenos.rels });
    if (antes.error) return no(`no pude medirlo antes de los controles del commit (${antes.error})`);
    // un chequeo cortado de afuera (el plazo de la ventana) deja su índice: los de más de una hora se borran acá
    try {
      for (const f of fs.readdirSync(gitDir.out)) {
        const p = path.join(gitDir.out, f);
        if (f.startsWith('save-ok-controls-') && Date.now() - fs.statSync(p).mtimeMs > 3600000) fs.rmSync(p, { force: true });
      }
    } catch (_) { /* barrer es de cortesía: no cambia el veredicto */ }
    const indice = path.join(gitDir.out, `save-ok-controls-${process.pid}-${Date.now()}`);
    // con algo preparado, lo que guardaría el próximo commit es lo preparado: los controles miran una copia del índice
    // de la persona (un cambio que entra en dos commits se firma sin sacar del disco el resto). Sin nada preparado, el
    // commit de todo, como siempre
    let preparado = false;
    try {
      const env = conReglaDeGit({ GIT_INDEX_FILE: indice, TYCON_PRECOMMIT_READ_ONLY: '1' });
      const head = git(repo, ['rev-parse', '--verify', '--quiet', 'HEAD']);
      // sin commits se mira el árbol vacío; si git no pudo decirlo, no se mira nada
      if (!head.ok && head.status !== 1) return no(`no pude leer HEAD (${head.err || 'sin respuesta'})`);
      const tieneHead = head.ok;
      const delIndice = git(repo, ['rev-parse', '--path-format=absolute', '--git-path', 'index']);
      // la foto del pull request mide todo el disco, así que sus controles también: el cierre del paso prepara la memoria
      // antes, y mirar sólo eso dejaría afuera el código que el commit va a guardar
      const hayPreparado = !pedido && !revision && tieneHead && delIndice.ok && R.spawnGit(repo, ['diff', '--cached', '--quiet'], { timeout: 'none' }).status === 1;
      if (hayPreparado) {
        try { fs.copyFileSync(delIndice.out, indice); preparado = true; } catch (e) { return no(`no pude copiar lo preparado (${e.code || e.message})`); }
      } else {
        const desde = indiceDesdeHead(repo, indice, env, tieneHead);
        if (!desde.ok) return no(`no pude armar lo que guardaría el commit (git read-tree: ${desde.err})`);
        const add = git(repo, ['add', '-A'], env);
        if (!add.ok) return no(`no pude armar lo que guardaría el commit (git add: ${add.err})`);
      }
      const fuera = sacarAjenos(repo, env, tieneHead, ajenos.rels);
      if (!fuera.ok) return no(`no pude dejar afuera lo que declara otra sesión (git reset: ${fuera.err})`);
      const queda = limite - Date.now();
      // al vencer el plazo se corta también lo que lanzó el gancho, salvo lo que se puso en otro grupo de procesos: si no,
      // sigue corriendo sobre el repo después de la respuesta
      const r = queda <= 0 ? { timedOut: true, status: null } : entornoDeGit().spawnGitCuttingTree(['-C', repo, 'hook', 'run', '--ignore-missing', 'pre-commit'], {
        timeout: Math.ceil(queda), env: { ...process.env, ...env, ...(publico ? { TYCON_GUIDES_DIR: publico } : {}) },
        encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 * 1024 * 1024,
      });
      // el corte sale 124, igual que un gancho que usa `timeout` adentro: antes de que venza el plazo es un control que
      // frenó, y se cuenta lo que dijo
      const cortado = Boolean(r.timedOut) && Date.now() >= limite;
      const suelto = cortado && queda > 0 && process.platform === 'win32' ? cortarBashDelGancho(path.basename(indice)) : '';
      if (cortado || r.error || r.status === null) {
        const sinSaber = pedido ? 'sin saber si el commit pasa no hay foto del pull request'
          : revision ? 'no se revisa sin saber si el commit pasa' : 'no se firma sin saber si el commit pasa';
        return no(`los controles del commit no terminaron en ${Math.round(timeoutMs / 1000)} s (${cortado ? 'ETIMEDOUT' : r.error ? r.error.code || r.error.message : r.signal}): ${sinSaber}. Probá \`git hook run pre-commit\` en ${repo} y ${pedido ? 'volvé a cerrar «Preparar el pull request»' : volver}${suelto}`);
      }
      if (r.status !== 0) {
        const sobre = preparado ? 'los controles del commit, sobre lo preparado,' : 'los controles del commit, sobre todo lo del disco (no hay nada preparado),';
        const despues = pedido ? 'y el pull request frenaría después del commit'
          : revision ? 'y arreglarlo después de revisar cambiaría la huella y vencería las constancias de los revisores y del pase' : 'y arreglarlo después vencería el ok';
        return no(`${sobre} lo frenarían, ${despues}. Lo que dijeron: ${ultimas(`${r.stderr}\n${r.stdout}`)}. ${pedido ? `Arreglá eso (si es un archivo que hay que regenerar, regeneralo), ${volver}` : `Arreglá eso y ${volver}`}`);
      }
    } finally {
      try { fs.unlinkSync(indice); } catch (_) { /* no llegó a existir */ }
    }
    // los controles de la CI que corren en local (lib/ci-local-checks.js): un rojo que la compilación del pull request
    // daría después de la cola se ve antes de pedir la aprobación. Sólo en el cierre del paso: la firma de guardar no
    // abre un pull request
    if (pedido) {
      const ci = require('./ci-local-checks.js').correr(repo, { limite });
      if (ci.codigo !== 0) return { codigo: 2, motivo: `${ci.motivo}. Arreglalo y volvé a cerrar «Preparar el pull request»` };
      for (const a of ci.avisos) process.stderr.write(`save-ok: ${a}\n`);
    }
    const despues = huella(repo, { sinAjenos: ajenos.rels });
    if (despues.error || despues.arbol !== antes.arbol) {
      const cambios = despues.error ? despues.error : git(repo, ['diff-tree', '-r', '--name-only', antes.arbol, despues.arbol]).out.split('\n').filter(Boolean).join(', ');
      return no(`los controles del commit cambiaron el repo (${cambios || 'no sé qué'}), y ${vencido}. ${pedido ? `Si es un archivo regenerado, ${volver}; si no, descartalo y volvé a cerrar «Preparar el pull request»` : `Commiteá o descartá eso y ${volver}`}`);
    }
  }
  return { codigo: 0 };
}

/**
 * ¿El ok sigue valiendo? `{ ok, motivo }`. Cada repo de la huella, en su rama y con su árbol (sin commitear, o ya
 * commiteado igual). Con `push` (`{ remoto, rama }`), la rama de destino es la de la huella del repo de `repoActual`, y
 * nunca `main`.
 */
function vigente({ saveOk, push = null, repoActual = null } = {}) {
  const no = (motivo) => ({ ok: false, motivo });
  if (!saveOk || !Array.isArray(saveOk.huellas) || !saveOk.huellas.length) return no('la corrida no tiene un ok de guardar (saveOk): hay que pedirlo');
  for (const h of saveOk.huellas) {
    // con la misma regla con que se tomó: un ok tomado sin la historia la sigue sacando (comoLaFoto)
    const ahora = huella(h.repo, comoLaFoto(h));
    if (ahora.error) return no(`${h.repo}: no pude medirlo (${ahora.error})`);
    if (ahora.rama !== h.rama) return no(`${h.repo}: está en la rama ${ahora.rama}, y el ok es de ${h.rama}: hay que pedir otro ok`);
    // el árbol del disco (HEAD más todo lo que no está commiteado): commitear lo mismo no lo cambia, tocar algo sí
    if (ahora.arbol !== h.arbol) return no(`${h.repo}: cambió después del ok: hay que pedir otro ok`);
  }
  if (repoActual && !push) {
    let raiz;
    try { raiz = raizDe(repoActual); } catch (e) { return no(e.message); }
    if (!raiz) return no(`${repoActual} no está en un repo de git: no sé qué repo guarda`);
    if (!saveOk.huellas.some((x) => x.repo === raiz)) return no(`${raiz} no está en el ok de guardar`);
  }
  if (push) {
    if (push.rama === 'main' || push.rama === 'master') return no(`el ok no cubre empujar a ${push.rama}`);
    let raiz = null;
    try { raiz = repoActual ? raizDe(repoActual) : null; } catch (e) { return no(e.message); }
    const h = saveOk.huellas.find((x) => x.repo === raiz);
    if (!h) return no(`${repoActual || 'este repo'} no está en el ok de guardar`);
    if (push.rama !== h.rama) return no(`el ok es para la rama ${h.rama}, no para ${push.rama}`);
  }
  return { ok: true, motivo: null };
}

// ── lo sensible ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** Un patrón de SENSITIVE como expresión: `**` cualquier cosa, `*` un tramo sin `/`. */
function patron(p) {
  const re = String(p).toLowerCase().replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*\*\//g, '\u0001').replace(/\*\*/g, '\u0002').replace(/\*/g, '[^/]*')
    .replace(/\u0001/g, '(?:.*/)?').replace(/\u0002/g, '.*');
  return new RegExp(`^${re}$`);
}

/**
 * Los archivos que cambia un repo: el diff contra el punto donde la rama salió de su base (lo que `main` hizo después
 * no es de la story), sin renombres (origen y destino), y los sin seguimiento. Con `-z`: una ruta con acentos llega
 * tal cual, no entre comillas.
 */
function cambiados(repo) {
  const out = new Set();
  const mb = git(repo, ['merge-base', BASE(repo), 'HEAD']);
  if (!mb.ok || !mb.out) return { error: `no pude ubicar dónde salió la rama de ${BASE(repo)} (${mb.err || 'sin salida'})` };
  const d = git(repo, ['diff', '--name-only', '-z', '--no-renames', mb.out]);
  if (!d.ok) return { error: `no pude leer el cambio contra ${BASE(repo)} (${d.err})` };
  for (const f of d.crudo.split('\0').filter(Boolean)) out.add(f);
  const sin = git(repo, ['ls-files', '-z', '--others', '--exclude-standard']);
  if (!sin.ok) return { error: `no pude listar los archivos sin seguimiento (${sin.err})` };
  for (const f of sin.crudo.split('\0').filter(Boolean)) out.add(f);
  return { archivos: [...out] };
}

/**
 * ¿El texto hace `require` (o `import … from`) de uno de los archivos que definen firmas o avisos, con o sin `.js`,
 * literal o con la ruta armada por `path.join`/`path.resolve`? Cada nombre entra a la expresión con todos sus caracteres especiales escapados.
 */
function requiereSensible(texto, lista = catalogo().REQUIERE_SENSIBLE) {
  const nombres = lista.map((n) => n.replace(/\.js$/, '').replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')).join('|');
  const nombre = `['"\`](?:[^'"\`]*/)?(?:${nombres})(?:\\.js)?['"\`]`;
  if (new RegExp(`(?:require\\s*\\(\\s*|from\\s+)${nombre}`, 'i').test(texto)) return true;
  // la ruta armada: `require(path.join(raiz, 'lib', 'approvals.js'))`, con `path.resolve` o `join` suelto, o con `import(…)`;
  // el nombre es el último argumento (con o sin coma final), y los argumentos pueden traer llamadas adentro, hasta dos
  // niveles (`path.dirname(path.resolve(r))`)
  return new RegExp(`(?:require|import)\\s*\\(\\s*(?:path\\s*\\.\\s*)?(?:join|resolve)\\s*\\((?:[^()]|\\((?:[^()]|\\([^()]*\\))*\\))*?${nombre}\\s*,?\\s*\\)`, 'i').test(texto);
}

/**
 * Lo sensible que toca el cambio: `[{ repo, archivo, motivo }]`. Cada repo contra `origin/main`; las rutas sin
 * mayúsculas, también la ruta real del archivo (un enlace a un sensible cuenta), y la clausura de un nivel por `require`.
 */
/** ¿La ruta (relativa al repo) está en la lista de lo sensible del catálogo? Sin distinguir mayúsculas. */
function esSensible(rel) {
  return catalogo().SENSITIVE.map(patron).some((re) => re.test(slashPath(rel).toLowerCase()));
}

function sensibles({ repos = [] } = {}) {
  const es = esSensible;
  const out = [];
  for (const repo of repos) {
    const c = cambiados(repo);
    if (c.error) { out.push({ repo, archivo: '(el cambio)', motivo: `${repo}: ${c.error}` }); continue; }
    const raizReal = real(repo);
    for (const rel of c.archivos) {
      const abs = path.join(repo, rel);
      const relReal = R.relativeInside(raizReal, real(abs));
      if (es(rel) || (relReal && es(relReal))) { out.push({ repo, archivo: rel, motivo: 'está en la lista de lo sensible' }); continue; }
      // la huella y «el último cambio» no miran la evidencia: lo que no es evidencia ahí adentro no pasa sin verse. Las
      // salidas y capturas de una prueba en vivo que su registro nombra con la misma huella sí son evidencia
      if (rel.startsWith(`${EVIDENCIA}/`) && !esEvidencia(rel) && !esEvidenciaEnVivo(repo, rel) && !esCapturaDelPorton(repo, rel)) { out.push({ repo, archivo: rel, motivo: 'no es evidencia y está en la carpeta de la evidencia' }); continue; }
      let texto = null;
      try { texto = fs.readFileSync(abs, 'utf8'); } catch (e) {
        // borrado: no carga nada; no poder leerlo (permisos, una carpeta, un submódulo) no prueba que no cargue nada
        if (e.code !== 'ENOENT') { out.push({ repo, archivo: rel, motivo: `no pude leerlo (${e.code || e.message}): no sé qué carga` }); continue; }
      }
      if (texto && requiereSensible(texto)) out.push({ repo, archivo: rel, motivo: 'carga un archivo de firmas o de avisos' });
    }
  }
  return out;
}

// ── la story limpia ─────────────────────────────────────────────────────────────────────────────────────────────────

const ms = (t) => { const n = Date.parse(t); return Number.isFinite(n) ? n : NaN; };

/**
 * Lo que en `repo` es papeleo del pipeline y no código: la evidencia (`esEvidencia`), la story y, en el repo de la
 * story cuando el código vive en otro (los dos declarados), sus `.md` y el estado del sprint. `rutas` para `git`;
 * `es(rel)` para un archivo. Un `.yaml` de CI o de configuración no es papeleo.
 */
function papeleo(marker, repo) {
  const story = marker.storyPath ? raizDe(marker.storyPath) : null;
  const codigo = marker.repoPath ? raizDe(marker.repoPath) : null;
  const relStory = story === repo ? path.relative(repo, real(marker.storyPath)).split(path.sep).join('/') : null;
  const soloPapeles = !!story && !!codigo && story === repo && codigo !== repo;
  const es = (rel) => esEvidencia(rel) || rel === relStory
    || (soloPapeles && (/\.md$/i.test(rel) || path.posix.basename(rel) === 'sprint-status.yaml'));
  const rutas = [...PATRONES_EVIDENCIA.map((g) => `:(exclude,glob)${g}`), ...(relStory ? [`:(exclude,literal)${relStory}`] : []),
    ...(soloPapeles ? [':(exclude,glob)**/*.md', ':(exclude,glob)**/sprint-status.yaml'] : [])];
  return { es, rutas };
}

/**
 * La hora del último cambio de código: el último `fileEvent` de código, el último commit propio de cada repo y los
 * archivos que `git status` ve cambiados, uno por uno; sin el papeleo del pipeline. Lo que no se puede fechar (un git
 * que falla, un borrado, un renombre o un archivo sacado del índice, que conservan la hora vieja del disco) cuenta como
 * recién cambiado.
 */
function ultimoCambio(marker, repos) {
  let max = 0;
  for (const e of Array.isArray(marker.fileEvents) ? marker.fileEvents : []) {
    if (!e || e.code === false) continue;
    const t = ms(e.ts); if (t > max) max = t;
  }
  for (const repo of repos) {
    const p = papeleo(marker, repo);
    // un cambio por consola ya commiteado no deja archivo cambiado: lo fecha su commit
    const mb = git(repo, ['merge-base', BASE(repo), 'HEAD']);
    if (!mb.ok || !mb.out) return Infinity;
    const c = git(repo, ['log', '-1', '--format=%ct', `${mb.out}..HEAD`, '--', '.', ...p.rutas]);
    if (!c.ok) return Infinity;
    if (c.out && Number(c.out) * 1000 > max) max = Number(c.out) * 1000;
    const st = git(repo, ['status', '--porcelain', '-z', '--untracked-files=all']);
    if (!st.ok) return Infinity;
    const ents = st.crudo.split('\0').filter(Boolean);
    for (let i = 0; i < ents.length; i++) {
      const x = ents[i][0];
      const rel = ents[i].slice(3);
      if (/[RC]/.test(x)) i++;   // un renombre trae después su ruta de origen
      if (p.es(rel)) continue;
      if (/[RCD]/.test(x)) return Infinity;
      try { const t = fs.statSync(path.join(repo, rel)).mtimeMs; if (t > max) max = t; } catch (_) { return Infinity; }
    }
  }
  return max;
}

/**
 * De los renglones `-signed` del registro, los de esta corrida: firmados para su sesión, para la que adoptó
 * (`adoptedFrom`, después de un /clear), o para su story. La hora la mira `limpia`.
 */
function exencionesDeLaCorrida(lineas, marker = {}) {
  const sesiones = new Set([marker.sessionId, marker.adoptedFrom].filter(Boolean));
  const story = marker.storyPath ? path.resolve(marker.storyPath) : null;
  // un renglón sin destino no se sabe de quién es: cuenta
  return (lineas || []).filter((g) => g && (!g.destino || sesiones.has(g.destino) || (story && g.storyPath && path.resolve(g.storyPath) === story)));
}

/** Lo que le falta a la corrida para estar limpia (AC 4), o null; con el resumen para el aviso. */
function limpia({ marker, repos, ahora: hs, findings = [], firmasDeLaCorrida = [] }) {
  const falta = (m) => ({ falta: m });
  const pasos = Array.isArray(marker.stepsCompleted) ? marker.stepsCompleted : [];
  if (!pasos.includes('prepare-commit') || !Array.isArray(marker.prepareCommitHuellas)) return falta('la preparación del commit no está cerrada (complete-step prepare-commit)');
  const sinBase = hs.find((h) => !h.base);
  if (sinBase) return falta(`${sinBase.repo}: su base (${BASE(sinBase.repo)}) no se puede resolver`);
  const medida = hs.find((h) => h.error);
  if (medida) return falta(`${medida.repo}: no pude medirlo (${medida.error})`);
  const prev = new Map(marker.prepareCommitHuellas.map((h) => [h.repo, h]));
  // la foto del pedido se compara con su misma regla: la que sacó la historia y su guía, o la de antes (una foto tomada
  // sin `sinLaHistoria`, de una corrida abierta antes de esta regla), aunque `hs` se haya tomado con la de ahora
  let sinMedirComoLaFoto = null;
  const otra = hs.find((h) => {
    const p = prev.get(h.repo);
    if (!p) return true;
    const regla = comoLaFoto(p).sinLaHistoria;
    const a = JSON.stringify(regla) === JSON.stringify(h.sinLaHistoria || []) ? h : huella(h.repo, { sinLaHistoria: regla });
    // no poder medirla no es «cambió»: se dice qué falló, y no hay ok
    if (a.error) { sinMedirComoLaFoto = `${h.repo}: no pude medirlo con la regla de la foto del pedido (${a.error})`; return true; }
    return p.rama !== a.rama || p.arbol !== a.arbol;
  });
  if (sinMedirComoLaFoto) return falta(sinMedirComoLaFoto);
  if (otra || prev.size !== hs.length) return falta(`${otra ? otra.repo : 'la corrida'}: cambió después de preparar el pull request`);
  const ultimo = ultimoCambio(marker, repos);
  const checks = marker.checks || {};
  const prov = (marker.checksProvenance || {}).tests;
  if (checks.tests !== 'green' || prov !== 'test-gate') return falta(`las pruebas no están en verde por la suite completa (test-gate): ${checks.tests || 'sin correr'}, ${prov || 'sin procedencia'}`);
  if (!(ms((marker.checksAt || {}).tests) >= ultimo)) return falta('las pruebas son anteriores al último cambio de código');
  // el pase: cerrado con su resultado, o salteado por la regla del portón; nunca con firma ni abandonado
  const sk = marker.adversarialSkip && typeof marker.adversarialSkip === 'object' ? marker.adversarialSkip : null;
  let pase;
  if (sk && (sk.firmado || sk.forzado)) return falta('el pase adversarial se salteó con una firma');
  if (sk && sk.abandonado) return falta('el pase adversarial se abandonó');
  const del5b = (Array.isArray(marker.adversarialPasses) ? marker.adversarialPasses : []).filter((p) => p && p.tipo === '5b');
  if (marker.adversarial) {
    const desde = ms(marker.adversarial.launchedAt);
    const vig = del5b.filter((p) => ms(p.ts) >= desde);
    const ult = vig[vig.length - 1];
    if (!ult) return falta('el pase adversarial se lanzó y no tiene resultado');
    if (ult.veredicto === 'no-medido') return falta('el pase adversarial no midió todo');
    if (!(ms(ult.ts) >= ultimo)) return falta('el pase adversarial es anterior al último cambio de código');
    pase = `el pase cerrado con ${Number(ult.confirmados) || 0} confirmados`;
  } else if (sk) {
    if (!(ms(sk.at) >= ultimo)) return falta('el salteo del pase es anterior al último cambio de código');
    pase = `el pase salteado por la regla: ${/livian/i.test(String(sk.motivo || '')) || sk.sizeForced ? 'corrida liviana' : 'riesgo bajo'}`;
  } else return falta('el pase adversarial no corrió ni se salteó');
  const criticos = findings.filter((f) => f && String(f.severity).toUpperCase() === 'CRITICAL');
  if (criticos.length) return falta(`${criticos.length} hallazgo(s) CRITICAL en la corrida (${criticos.map((f) => f.rule_id).join(', ')}), aunque estén eximidos`);
  const desde = ms(marker.startedAt);
  const exime = firmasDeLaCorrida.find((g) => g && EXIMEN.some((f) => g.name === `${f}-signed`) && !(ms(g.ts) < desde));
  if (exime) return falta(`la corrida tiene una firma que exime algo (${exime.name.replace(/-signed$/, '')})`);
  return { falta: null, resumen: { criticos: 0, pase } };
}

// ── el aviso al dueño ───────────────────────────────────────────────────────────────────────────────────────────────

function lineaDelAviso({ marker, repos, resumen }) {
  const nombres = repos.map((r) => path.basename(r)).join(', ');
  return `Ok de guardar: la coordinadora dio el ok de la story ${marker.storyId} (${nombres}). `
    + `Comprobada limpia: ${resumen.criticos} críticos, ${resumen.pase}, las pruebas en verde.`;
}

/**
 * El aviso por los mismos canales que el resto del arnés: la lista del perfil o, sin lista, el de siempre (Telegram):
 * `{ ok, canales, motivo }`. Lo que protege es la entrega: vale sólo con una entrega real de al menos un canal, y la
 * lista vacía no avisa. `canales()`: notify.canalesDeLaSesion; `mandar(o)`: notify.avisar.
 */
function avisar({ texto, canales, mandar }) {
  const no = (motivo) => ({ ok: false, motivo });
  let c;
  try { c = canales(); } catch (e) { return no(`no pude leer los canales de aviso (${e.message})`); }
  if (!c || c.problema) return no(`los canales de aviso no se pudieron leer${c && c.problema ? ` (${c.problema})` : ''}`);
  if (!Array.isArray(c.canales) || !c.canales.length) return no('la lista de canales de aviso del perfil está vacía');
  let r;
  try { r = mandar({ canales: c.canales, texto, lado: 'sesion', mail: c.mail || null, chat: c.chat || null }); } catch (e) { return no(`el aviso falló (${e.message})`); }
  const entregados = ((r && r.resultados) || []).filter((x) => x && x.entregado === true && x.canal);
  if (!entregados.length) return no(`el aviso no llegó por ningún canal${((r && r.resultados) || []).map((x) => (x && x.motivo ? ` (${x.canal}: ${x.motivo})` : '')).join('')}`);
  return { ok: true, canales: entregados.map((x) => x.canal) };
}

// ── antes de la firma y la constancia ───────────────────────────────────────────────────────────────────────────────

/**
 * Lo que corre con el pedido a la vista y sin gastarlo: `{ codigo: 0, huellas, canales? }`, o `{ codigo, motivo }` sin
 * avisar ni escribir. Por delegación: limpia (2), nada sensible salvo con `save:sensible` delegado (2) y el aviso entregado (1). Por la ventana o la
 * terminal, sólo las huellas: el dueño decide.
 */
function antesDeFirmar({ via, marker, repos, findings = [], firmasDeLaCorrida = [], canales, mandar, controles = controlesDelCommit, sensibleDelegado = false, sesion = null }) {
  // sin la historia de la corrida ni su guía, como la foto del pedido: pasarla a review después del ok no lo vence
  // la ruta relativa se toma desde el repo de la corrida, como la foto del pedido (marker-shared.js resolveStoryPath): desde
  // la carpeta del comando, el ok se tomaba con la historia adentro y vencía al pasarla a review
  const crudo = marker && marker.storyPath ? String(marker.storyPath) : null;
  const story = crudo ? (path.isAbsolute(crudo) ? crudo : path.join((marker && marker.repoPath) || process.cwd(), crudo)) : null;
  const hs = huellas(repos, { story });
  // en toda vía: un ok con un repo que no se puede medir no valida nunca después (`vigente` no lo puede comparar)
  const sinMedir = hs.find((h) => h.error);
  if (sinMedir) return { codigo: 2, motivo: `${sinMedir.repo}: no pude medirlo (${sinMedir.error}): no se firma un ok que después no se puede comprobar` };
  // en toda vía: un control del commit que lo frenaría vence el ok al arreglarlo (el examen de un revisor tocado, los
  // datos estables, la versión pública del mapa): se ve antes de firmar
  // lo propio es lo de la sesión de la ejecución que se firma (`sesion`, o la del marcador), no lo de quien firma: con la
  // firma hecha para otra sesión o por la coordinadora, la del entorno es otra y lo firmado saldría de los controles
  const c = controles({ repos, story: (marker && marker.storyPath) || null, sesion: sesion || (marker && marker.sessionId) || null });
  if (c.codigo) return c;
  if (via !== 'delegacion') return { codigo: 0, huellas: hs };
  // lo sensible primero: el motivo nombra el archivo aunque además falte algo para estar limpia
  // con `save:sensible` delegado en el perfil (`sensibleDelegado`), la coordinadora firma también lo sensible
  const s = sensibleDelegado ? [] : sensibles({ repos });
  if (s.length) return { codigo: 2, motivo: `la coordinadora no puede dar el ok: el cambio toca ${s.map((x) => `${x.archivo} (${path.basename(x.repo)}: ${x.motivo})`).join(', ')}. Lo firma una persona: ni el agente ni la coordinadora` };
  const l = limpia({ marker, repos, ahora: hs, findings, firmasDeLaCorrida });
  if (l.falta) return { codigo: 2, motivo: `la coordinadora no puede dar el ok: ${l.falta}. Lo firma una persona: ni el agente ni la coordinadora` };
  const a = avisar({ texto: lineaDelAviso({ marker, repos, resumen: l.resumen }), canales, mandar });
  if (!a.ok) return { codigo: 1, motivo: `sin aviso a la persona no hay ok: ${a.motivo}` };
  return { codigo: 0, huellas: hs, canales: a.canales };
}

/** El `saveOk` que queda en el marcador de la corrida (y en el renglón `save-signed`). */
function constancia({ marker, via, por = null, previo, ahora }) {
  return {
    via, ...(por ? { por } : {}), ts: ahora, storyId: marker.storyId || null, startedAt: marker.startedAt || null,
    huellas: previo.huellas, ...(previo.canales ? { canales: previo.canales } : {}),
  };
}

// ── la foto y la evidencia del pedido ───────────────────────────────────────────────────────────────────────────────

/**
 * La foto que toma el cierre de «Preparar el pull request» (`prepareCommitHuellas`): `{ huellas }` o `{ codigo: 2, motivo }`.
 * Antes de la foto corren los controles del commit en sólo lectura: un pre-commit que regeneraría un archivo y lo sumaría
 * al commit vencería la foto después del commit, sin que nadie tocara nada.
 */
function fotoDelPedido({ repos, timeoutMs = CONTROLES_MS, story = null, sesion = null }) {
  const c = controlesDelCommit({ repos, timeoutMs, para: 'pedido', story, sesion });
  if (c.codigo) return c;
  // sin la historia y su guía, por su ruta exacta: pasarla a review o escribir la guía del tester después de preparar no es
  // cambiar el código (T-866). Lo que cambie de la historia lo cuida la foto de la vuelta (frozen-tree.js)
  const hs = huellas(repos, { story });
  const sin = hs.find((h) => h.error);
  if (sin) return { codigo: 2, motivo: `${sin.repo}: no pude medirlo (${sin.error}): sin la foto el pull request no sale. Volvé a cerrar «Preparar el pull request»` };
  return { huellas: hs };
}

const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
/**
 * La evidencia de la ventana del pedido, en un renglón y en este orden: pruebas, revisores, pase, hallazgos y riesgo. Sale de lo
 * que la corrida ya midió (el marcador y `findings.json`, como lista o como `{ findings }`); lo que no está, o no se
 * puede leer, dice «no medido». Nunca inventa un número.
 */
function evidenciaDelPedido({ marker = {}, findings = null } = {}) {
  const m = marker && typeof marker === 'object' ? marker : {};
  const checks = m.checks || {};
  const prov = (m.checksProvenance || {}).tests;
  let pruebas = 'no medido';
  if (checks.tests === 'green') pruebas = `en verde${prov ? ` (${prov})` : ''}`;
  else if (checks.tests) pruebas = String(checks.tests).slice(0, 40);
  const pasos = (Array.isArray(m.stepsCompleted) ? m.stepsCompleted : []).map(String);
  const vueltas = m.iterations && typeof m.iterations === 'object' ? Object.keys(m.iterations).length : 0;
  const cierre = ((m.stepTimings || {}).reviewers || {});
  const cerrada = cierre.lastCompletedAt || cierre.completedAt;
  let revisores = 'no medido';
  if (pasos.includes('reviewers') && vueltas) revisores = `${plural(vueltas, 'vuelta', 'vueltas')}${cerrada ? `, la última cerrada ${String(cerrada).slice(11, 16)} UTC` : ''}`;
  else if (pasos.includes('reviewers')) revisores = 'vuelta cerrada';
  let pase = 'no medido';
  const del5b = (Array.isArray(m.adversarialPasses) ? m.adversarialPasses : []).filter((p) => p && p.tipo === '5b');
  const sk = m.adversarialSkip && typeof m.adversarialSkip === 'object' ? m.adversarialSkip : null;
  if (m.adversarial && del5b.length) {
    const ult = del5b[del5b.length - 1];
    const n = ult.confirmados === undefined || ult.confirmados === null || ult.confirmados === '' ? NaN : Number(ult.confirmados);
    if (ult.veredicto === 'no-medido') pase = 'no midió todo';
    else pase = Number.isFinite(n) ? `cerrado con ${plural(n, 'confirmado', 'confirmados')}` : 'cerrado, sin el número de confirmados';
  } else if (m.adversarial) pase = 'lanzado, sin resultado';
  else if (sk) pase = sk.firmado || sk.forzado ? 'salteado con una firma' : 'salteado por la regla';
  let hallazgos = 'no medido';
  const lista = Array.isArray(findings) ? findings : findings && Array.isArray(findings.findings) ? findings.findings : null;
  if (lista) {
    const sev = (f) => String((f && f.severity) || '').trim().toUpperCase();
    const criticos = lista.filter((f) => sev(f) === 'CRITICAL').length;
    const avisos = lista.filter((f) => sev(f) === 'WARNING').length;
    const eximidos = lista.filter((f) => f && String(f.disposition || '').toLowerCase() === 'waived').length;
    // una severidad que no es de las tres no desaparece: se cuenta aparte
    const sinClasificar = lista.filter((f) => !['CRITICAL', 'WARNING', 'INFO'].includes(sev(f))).length;
    hallazgos = `${plural(criticos, 'crítico', 'críticos')}, ${plural(avisos, 'aviso', 'avisos')}${sinClasificar ? `, ${sinClasificar} sin clasificar` : ''}${eximidos ? `; eximidos: ${eximidos}` : ''}`;
  }
  // el puntaje de riesgo del cambio (lib/risk-score.js, T-566), que anotó el cierre de «Preparar el pull request»
  const rs = m.riskScore && typeof m.riskScore === 'object' ? m.riskScore : null;
  const riesgo = rs && rs.estado === 'medido' && typeof rs.linea === 'string' ? rs.linea.slice(0, 200)
    : `no medido${rs && rs.motivo ? ` (${String(rs.motivo).slice(0, 120)})` : ''}`;
  return `Pruebas: ${pruebas} · Revisores: ${revisores} · Pase: ${pase} · Hallazgos: ${hallazgos} · Riesgo: ${riesgo}`;
}

/**
 * La rama contra la que se mide un repo, y la principal que dice su remoto: la única lectura de esa rama, la del ok y la
 * del camino corto (adhoc-base.js `ramaPrincipal` la reusa, con memoria). No llama a la red. `{ rama, sabida, aviso, remota }`:
 *   · `remota`: la que nombra `refs/remotes/origin/HEAD` (la deja `git clone`), o null si no se puede leer.
 *   · `rama`: `main` si el repo tiene `origin/main`, como siempre: un repo que hoy se mide contra main no pasa a medirse
 *     contra otra. Sin `origin/main`, la `remota`; sin ninguna de las dos, `main`, con el `aviso` que lo dice.
 *     Que falte `origin/main` dice que el remoto no la tiene sólo si el clon trae todas las ramas (`remote.origin.fetch`
 *     con `refs/heads/*`): un clon de una sola rama no la ve aunque exista, y ahí sigue `main`, como hoy, con aviso.
 * Vive acá y no en adhoc-base.js: adhoc-base ya carga este archivo, y al revés alargaría la cadena de módulos que el freno
 * de la consola recorre con un tope de niveles.
 */
const PRINCIPAL = 'main';
function ramaPrincipal(repo) {
  // con los objetos de verdad, como el freno de guardar, que la usa (T-1775): un reemplazo no cambia lo que se lee
  const verdad = entornoDeGit().objetosDeVerdad();
  const ref = git(repo, ['symbolic-ref', '-q', 'refs/remotes/origin/HEAD'], verdad);
  const remota = ref.ok && ref.out.startsWith('refs/remotes/origin/') ? ref.out.slice('refs/remotes/origin/'.length) || null : null;
  const conMain = git(repo, ['rev-parse', '--verify', '-q', `refs/remotes/origin/${PRINCIPAL}`], verdad).ok;
  if (conMain || remota === PRINCIPAL) return { rama: PRINCIPAL, sabida: true, aviso: null, remota };
  const fetch = git(repo, ['config', '--get-all', 'remote.origin.fetch'], verdad);
  const todas = fetch.ok && fetch.out.split('\n').some((l) => /^\+?refs\/heads\/\*:refs\/remotes\/origin\/\*$/.test(l.trim()));
  if (remota && !todas) {
    return { rama: PRINCIPAL, sabida: false, remota,
      aviso: `el clon de ${repo} no trae todas las ramas del remoto: no sé si tiene ${PRINCIPAL}, y mido contra ${PRINCIPAL}, como siempre` };
  }
  if (remota) return { rama: remota, sabida: true, aviso: null, remota };
  return { rama: PRINCIPAL, sabida: false, remota: null,
    aviso: `no sé la rama principal del remoto de ${repo} (no tiene origin/HEAD): mido contra ${PRINCIPAL}. Se arregla con git -C "${repo}" remote set-head origin --auto` };
}
// la base de cada repo: `origin/<su rama principal>`
function BASE(repo) { return `origin/${ramaPrincipal(repo).rama}`; }

module.exports = { ramaPrincipal, FIRMA:'save', ajenosDe, raizDe, tieneCambios, esPapeleoDeLaHuella, papeleoDeLaHistoria, estadoDelSprintDe, maquetaDeLaHistoria,sinLaHistoriaEn, comoLaFoto, declaraHistoriaElTexto, esEvidenciaEnVivo, esCapturaDelPorton, esGuionEnVivo, rutasDeclaradas, reposDeLaCorrida, exencionesDeLaCorrida, requiereSensible, huella, huellas, copiaElIndiceReal, arbolDelCommit, sinSeguirQueSeparan, puntaRemota, controlesDelCommit, vigente, esSensible, sensibles, limpia, cortarBashDelGancho, lineaDelAviso, avisar, antesDeFirmar, constancia, fotoDelPedido, evidenciaDelPedido };
