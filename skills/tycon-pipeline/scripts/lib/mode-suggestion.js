'use strict';
/**
 * mode-suggestion.js — el modo de trabajo que sugiere el cuadro, y por qué.
 *
 * Sugerir no elige: el modo lo elige el click de la persona (scripts/lib/work-mode-choice.js), que puede ser cualquiera de
 * los que ofrece el cuadro, y sin una persona corre el predeterminado. La sugerencia sale de lo que el arnés ya sabe al
 * abrir: los archivos y su riesgo, si hay historia y si corrige a otra. No llama a un modelo ni a la red.
 *
 * La regla. Vale la primera que se cumple:
 *   1. Toca accesos, claves, pagos, producción, el despliegue, datos o un control, o no se pudo medir → el modo con más pasos.
 *   2. Historia nueva → el de más pasos. Historia que corrige o extiende otra (`followup_of:`) → el más corto con revisores.
 *   3. Sólo pruebas o textos → el de menos pasos.
 *   4. Crea una pantalla → el de más pasos. Cambia una que ya existe → el más corto con revisores.
 *   5. Uno o dos archivos de programa → el de menos pasos. Tres o más → el más corto con revisores.
 *
 * Mira lo que cada modo hace y nunca su nombre: vale también para los que arma una organización. A igual cantidad de pasos,
 * va el de más controles. Un modo con prioridad no se sugiere: que algo no puede esperar lo sabe la persona. Si el motivo
 * dice que algo está roto y ese modo tiene los mismos pasos que el sugerido, `tip` se lo recuerda.
 *
 *   suggestMode({ modes, weigh, story, storyPath, repo, change, isNew }) → { mode, why, tip }
 *     `weigh(mode)` → { steps, controls }: cuántos pasos corre y cuántos controles tiene
 *     `change` → { files, risk?, data?, reason? }: rutas enteras o relativas a `repo`; `risk`, la clasificación del camino
 *     corto (adhoc-list.js `clasificarCarril`) si quien llama ya la tiene; `data`, el archivo que puede cambiar de dónde sale un dato
 *     `isNew(rel)`: si el archivo, desde la raíz de git, no estaba antes del cambio; sin ella, si no está en el disco
 */
const fs = require('fs');
const path = require('path');

const SMALL = 2;   // hasta cuántos archivos de programa es un cambio chico
const NAME_MAX = 40;
const STRONGEST = ', conviene el que más controla';
const UNMEASURED = 'no se pudo medir qué toca';
/** Lo que dice cada regla del riesgo (risk-paths.js, adhoc-list.js), en palabras de quien lee el cuadro. */
const RISK_SAYS = Object.freeze({
  'rutas-sensibles': 'toca accesos, claves o pagos',
  produccion: 'toca producción',
  'porton-instalador-migracion': 'toca una migración, un instalador o un control',
  controles: 'toca un control',
  'decide-el-carril': 'toca un control',
  'superficie-compartida': 'toca código que usan otros programas',
  datos: 'cambia de dónde sale un dato o quién lo ve, o no se dijo',
  'archivo-de-datos': 'puede cambiar de dónde sale un dato',
  sql: 'toca la base de datos',
  'claves-o-despliegue': 'toca una clave, la configuración de un entorno o el despliegue',
});
// en el motivo, que algo dejó de andar
const BROKEN = /(?<!\p{L})(?:rot[oa]s?|romp\p{L}+|ca[ií]d[oa]s?|fall(?:a|an|ó|aron)|en rojo|no (?:anda|funciona|abre|arranca|compila)n?|broken|fail(?:s|ed|ing))(?!\p{L})/iu;
const TEXT = /\.(?:md|markdown|rst|adoc)$/i;

const list = () => require('./adhoc-list.js');
/** El nombre de un archivo como entra en el cuadro: sin su carpeta, sin caracteres de control y corto. */
function short(file) {
  const name = path.basename(String(file)).replace(/[\p{Cc}\p{Cf}]+/gu, ' ');
  return name.length > NAME_MAX ? `${name.slice(0, NAME_MAX - 1)}…` : name;
}
const strongest = (why) => ({ size: 'most', why: `${why}${STRONGEST}` });
/** El riesgo alto `{ regla, archivo }` en una frase. Una regla sin su frase acá cuenta como no medida. */
const forRisk = ({ regla, archivo }) => strongest(RISK_SAYS[regla] ? `${RISK_SAYS[regla]}${archivo ? ` (${short(archivo)})` : ''}` : UNMEASURED);
/** La raíz de git de `file`, o `repo` si no está en un repo. `repo` puede ser una subcarpeta: las rutas se miden desde la raíz. */
const rootOf = (file, repo) => list().raizDe(file) || repo;
/** El riesgo alto de `files` con la regla de siempre (risk-paths.js), o null. */
function measuredRisk(files, repo) {
  const r = require('./risk-paths.js').riesgoDeArchivos(files, { repo: rootOf(repo, repo) });
  return r.value ? { regla: r.rule, archivo: r.file } : null;
}
/** ¿`file` es una prueba o un texto? La misma regla con que el camino corto dice que un arreglo es de riesgo bajo. */
const isTestOrText = (file, repo) => list().esPruebaODocumentacion(path.resolve(repo, file));
/**
 * Lo que la regla del riesgo no marca y acá cuenta: esta frase dice «nada delicado», y un cambio en la base, una clave o el
 * despliegue lo es. Cuenta de más antes que de menos: sólo cambia qué modo se sugiere.
 */
const DATABASE = /\.sql$|(?:^|\/)migrations?\//i;
const KEYS_OR_DEPLOY = /(?:^|\/)(?:\.env(?:\.[^/]*)?|dockerfile[^/]*|(?:docker-)?compose[^/]*\.ya?ml|appsettings\.[^/]+\.json|[^/]+\.(?:tf|tfvars|pem|pfx|key)|deploy[^/]*\.(?:sh|ps1|ya?ml))$|(?:^|\/)(?:deploy(?:ments?)?|infra(?:structure)?|terraform|k8s|kubernetes|helm)\//i;
function delicatePath(files, repo) {
  const rels = files.filter((f) => !isTestOrText(f, repo)).map((f) => (path.isAbsolute(f) ? path.relative(rootOf(f, repo), f) : f).split(path.sep).join('/'));
  for (const [regla, re] of [['sql', DATABASE], ['claves-o-despliegue', KEYS_OR_DEPLOY]]) {
    const archivo = rels.find((f) => re.test(f));
    if (archivo) return { regla, archivo };
  }
  return null;
}
/** Lo delicado de `change`, o null: el riesgo que ya midió quien llama (sin él se mide), un dato, y las rutas de arriba. */
function changeRisk({ change, repo }) {
  const { files = [], risk = null, data = null } = change || {};
  if (risk && risk.nivel === 'alto') return risk;
  if (data) return { regla: 'archivo-de-datos', archivo: data };
  const all = files.map((f) => path.resolve(repo, f));
  return all.length ? (risk ? null : measuredRisk(all, repo)) || delicatePath(all, repo) : null;
}

function forStory({ storyPath, repo, change }) {
  if (!storyPath) return { size: 'most', why: 'es una historia' };
  const text = fs.readFileSync(path.resolve(repo, String(storyPath)), 'utf8');
  const fm = require('./frontmatter-list.js').frontmatterOf(text) || '';
  const files = require('./run-size.js').declaredFiles(text);
  const [corrects] = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'followup-of.js')).idsDeFollowupOf(fm);
  if (!corrects) {
    const n = files.filter((f) => !isTestOrText(f, repo)).length;
    return { size: 'most', why: `es una historia nueva${n ? `, con ${n} ${n === 1 ? 'archivo' : 'archivos'} de programa` : ''}` };
  }
  // la que corrige a otra lleva menos pasos sólo si no dice que es delicada y no lo es lo que nombra ni lo que la rama ya cambió
  const declared = require('./risk-paths.js').leerRiesgoAltoPor(fm);
  if ((declared && declared.valores.length) || /^[ \t-]*sensible[ \t]*:[ \t]*(?!\[\]|#)\S/m.test(fm)) return strongest('la historia dice que es delicada');
  if (!files.length) return strongest('la historia no dice qué archivos toca');
  const risk = changeRisk({ change, repo }) || measuredRisk(files, repo) || delicatePath(files, repo);
  return risk ? forRisk(risk) : { size: 'reviewed', why: `corrige o extiende la historia ${short(corrects)}` };
}

/** «un solo archivo de prueba, sin programa». */
function onlyTestsOrTexts(files) {
  const texts = files.filter((f) => TEXT.test(f)).length;
  const kind = texts === files.length ? 'texto' : texts ? 'prueba o texto' : 'prueba';
  return files.length === 1 ? `un solo archivo de ${kind}, sin programa` : `${files.length} archivos de ${kind}, sin programa`;
}

/** Las pantallas entre `files`: `{ any, created }`, una cualquiera y una que no existía antes del cambio. */
function screensOf(files, { repo, isNew }) {
  const { fileTouchesUi } = require('./ui-signal.js');
  const screens = files.map((abs) => {
    const root = rootOf(abs, repo);
    return { abs, root, rel: path.relative(root, abs).split(path.sep).join('/') };
  }).filter(({ rel, root }) => fileTouchesUi(rel, root));
  // `isNew` mira la rama de `repo`; de otro repo se sabe sólo si el archivo está
  const created = screens.find(({ abs, root, rel }) => (isNew && path.relative(root, rootOf(repo, repo)) === '' ? isNew(rel) : !fs.existsSync(abs)));
  return { any: screens[0] && screens[0].abs, created: created && created.abs };
}

function forChange({ change, repo, isNew }) {
  const risk = changeRisk({ change, repo });
  if (risk) return forRisk(risk);
  const files = ((change && change.files) || []).map((f) => path.resolve(repo, f));
  if (!files.length) return strongest('todavía no se sabe qué archivos toca');
  const program = files.filter((f) => !isTestOrText(f, repo));
  const n = program.length;
  if (!n) return { size: 'least', why: onlyTestsOrTexts(files) };
  const screens = screensOf(program, { repo, isNew });
  if (screens.created) return { size: 'most', why: `crea una pantalla nueva (${short(screens.created)})` };
  if (screens.any) return { size: 'reviewed', why: `cambia una pantalla que ya se usa (${short(screens.any)})` };
  if (n <= SMALL) return { size: 'least', why: `${n === 1 ? 'un archivo' : 'dos archivos'} de programa, nada delicado` };
  return { size: 'reviewed', why: `${n} archivos de programa, nada delicado` };
}

/** El modo sugerido entre `modes`, su frase y, si corresponde, el recordatorio de la urgencia. */
function suggestMode(o) {
  const { modes, weigh } = o;
  const weight = new Map(modes.map((m) => [m, weigh(m)]));
  const by = (sign) => (a, b) => sign * (weight.get(a).steps - weight.get(b).steps) || weight.get(b).controls - weight.get(a).controls;
  const usual = modes.filter((m) => m.priority !== true);
  const pool = usual.length ? usual : modes;
  const most = [...pool].sort(by(-1))[0];
  let d;
  // lo que no se puede medir se dice, y no lleva menos pasos
  try { d = o.story == null ? forChange(o) : forStory(o); } catch (e) { d = strongest(`${UNMEASURED} (${e.code || String(e.message).split('\n')[0].slice(0, 60)})`); }
  const mode = d.size === 'most' ? most
    : d.size === 'least' ? [...pool].sort(by(1))[0]
    : pool.filter((m) => m.steps.reviewers.on === true).sort(by(1))[0] || most;
  const urgent = d.size === 'least' && BROKEN.test(String((o.change && o.change.reason) || ''))
    ? modes.find((m) => m.priority === true && m !== mode && weight.get(m).steps === weight.get(mode).steps) : null;
  return { mode, why: d.why, tip: urgent ? `Si está frenando a alguien, elegí ${urgent.name}` : null };
}

module.exports = { suggestMode };
