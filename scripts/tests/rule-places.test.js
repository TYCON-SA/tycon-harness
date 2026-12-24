'use strict';
/**
 * rule-places.test.js — una regla que tiene que valer en varios lugares los lista (scripts/lib/rule-places.json), y la
 * CI frena si uno no la aplica o si aparece uno nuevo que la decide por su cuenta.
 *
 * El caso: la suspensión de firmas y la delegación a la coordinadora se leían en muchos lugares, cada uno con su propia
 * decisión, y un modo nuevo valía en un camino y no en otro. Quién firma lo contesta un solo lugar (who-signs.js); sus
 * partes (suspension.js, delegated-signing.js, automatic-signing.js, delegation-routing.js) se cargan entre sí, y fuera
 * de ellas sólo las carga la línea de base, cada archivo con su motivo.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const CONFIG = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'lib', 'rule-places.json'), 'utf8'));

// dónde se buscan los lectores: el código del arnés fuera de las pruebas, en JavaScript y en los bloques de node de los guiones
const CARPETAS = ['scripts', 'skills'];
const EXTENSIONES = new Set(['.js', '.cjs', '.mjs', '.sh']);
const FUERA = /(^|\/)(tests?|__tests__|node_modules|fixtures)(\/|$)/;

/** Los archivos de código del arnés bajo `raiz`, relativos y con «/». */
function archivosDelArnes(raiz) {
  const out = [];
  const andar = (rel) => {
    let ents;
    try { ents = fs.readdirSync(path.join(raiz, rel), { withFileTypes: true }); } catch (_) { return; }
    for (const e of ents) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (FUERA.test(r)) continue;
      if (e.isDirectory()) andar(r);
      else if (EXTENSIONES.has(path.extname(e.name))) out.push(r);
    }
  };
  for (const c of CARPETAS) andar(c);
  return out.sort();
}

/** El texto sin comentarios: los de bloque, los de renglón (un `//` que no es parte de una dirección) y los renglones de `#`. */
function sinComentarios(texto) {
  return String(texto)
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .split('\n')
    .map((l) => (/^\s*#/.test(l) ? '' : l.replace(/(^|[^:\\'"`])\/\/.*$/, '$1')))
    .join('\n');
}

/**
 * ¿El texto carga el archivo `base` (sin carpeta), fuera de un comentario? Cuenta la ruta del archivo (con `.js`, o detrás
 * de una `/`, o como último tramo de un `path.join` o `path.resolve`, que Node resuelve igual sin `.js`) dentro de una
 * carga: después de `require(` o `import` y antes de cerrar la sentencia, aunque esté partida en renglones o escrita con
 * template; o guardada antes en una variable que después se carga con `require(<variable>)`. La sentencia también se
 * cierra en un renglón que empieza otra declaración (`const`, `function`, `module.exports`…), para el código sin punto y
 * coma; sin punto y coma, un renglón siguiente que es una llamada suelta (`console.log('…/who-signs.js')`) todavía cuenta,
 * y el arnés se escribe con punto y coma. Tampoco cuenta la ruta pasada como argumento a un `node -e` que la carga con
 * `require(process.argv[1])` (la ruta queda fuera del texto que se carga). No cuenta la misma palabra suelta (una clave como `'suspension'`) ni el nombre
 * del guion escrito como texto de un comando.
 */
function carga(texto, base) {
  const nombre = base.replace(/\.js$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const t = sinComentarios(texto);
  const ruta = `(?:(?:/${nombre}(?:\\.js)?|['"\`]${nombre}\\.js)['"\`]|\\bpath\\.(?:join|resolve)\\((?:[^()]|\\([^()]*\\))*,\\s*['"\`]${nombre}['"\`]\\s*,?\\s*\\))`;
  const enLaSentencia = '(?:(?!\\n\\s*(?:(?:const|let|var|function|class|import|export|if|for|while|return)\\b|module\\.))[^;]){0,300}?';
  if (new RegExp(`(?:\\brequire\\s*\\(|\\bimport\\b)${enLaSentencia}${ruta}`).test(t)) return true;
  const guardadas = new RegExp(`\\b(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*=${enLaSentencia}${ruta}`, 'g');
  for (const m of t.matchAll(guardadas)) {
    if (new RegExp(`\\brequire\\s*\\(\\s*${m[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\)`).test(t)) return true;
  }
  return false;
}

const escapar = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** ¿El texto usa `nombre` fuera de un comentario y fuera de una definición suya? */
function usa(texto, nombre) {
  const sinDefinir = sinComentarios(texto).replace(new RegExp(`\\b(?:function\\s*\\*?\\s*|(?:const|let|var)\\s+)${escapar(nombre)}\\b`, 'g'), ' ');
  return new RegExp(`(?<![\\w$])${escapar(nombre)}(?![\\w$])`).test(sinDefinir);
}

/** ¿El texto define `nombre` (`function nombre`, `const|let|var nombre =`) fuera de un comentario? Cargarlo no es definirlo. */
function define(texto, nombre) {
  return texto != null && new RegExp(`(?:\\bfunction\\s*\\*?\\s*|\\b(?:const|let|var)\\s+)${escapar(nombre)}\\s*[=(]`).test(sinComentarios(texto));
}

/**
 * Lo que no cumple `config` sobre el árbol `raiz`: lugares que no cargan la función de su regla o no usan lo que su
 * lugar nombra (`places` como objeto `{ archivo: [nombres] }`; como lista, sólo cargarla), archivos que definen por su
 * cuenta lo que la regla dice que sólo define su función (`owns`), lectores sueltos de una parte fuera de la lista y de
 * la base, la base que pasa su tope, y entradas de la base o de los lugares que ya no existen. Una lista de textos;
 * vacía si todo cumple.
 */
function revisar(config, raiz = ROOT, archivos = archivosDelArnes(raiz)) {
  const out = [];
  const leer = (rel) => { try { return fs.readFileSync(path.join(raiz, rel), 'utf8'); } catch (_) { return null; } };
  for (const [nombre, regla] of Object.entries(config.rules || {})) {
    const funcion = path.basename(regla.function);
    const lugares = Array.isArray(regla.places) ? regla.places.map((l) => [l, []]) : Object.entries(regla.places || {});
    for (const [lugar, nombres] of lugares) {
      const t = leer(lugar);
      if (t === null) out.push(`regla ${nombre}: el lugar ${lugar} no existe`);
      else if (!carga(t, funcion)) out.push(`regla ${nombre}: ${lugar} está listado y no carga ${regla.function}`);
      else for (const n of nombres) if (!usa(t, n)) out.push(`regla ${nombre}: ${lugar} carga ${regla.function} y no usa ${n}`);
    }
    for (const rel of archivos) {
      if (rel === regla.function) continue;
      const t = leer(rel);
      for (const n of regla.owns || []) if (define(t, n)) out.push(`regla ${nombre}: ${rel} define ${n} por su cuenta: que la cargue de ${regla.function}`);
    }
    const base = (regla.baseline && regla.baseline.files) || {};
    const tope = regla.baseline && Number.isInteger(regla.baseline.max) ? regla.baseline.max : 0;
    if (Object.keys(base).length > tope) out.push(`regla ${nombre}: la línea de base tiene ${Object.keys(base).length} archivos y su tope es ${tope}: la base sólo baja`);
    for (const [rel, motivo] of Object.entries(base)) {
      if (leer(rel) === null) out.push(`regla ${nombre}: ${rel} está en la línea de base y no existe: sacalo y bajá el tope`);
      if (!(typeof motivo === 'string' && motivo.trim())) out.push(`regla ${nombre}: ${rel} está en la línea de base sin su motivo`);
    }
    const permitidos = new Set([regla.function, ...(regla.parts || []), ...Object.keys(base)]);
    for (const rel of archivos) {
      if (permitidos.has(rel)) continue;
      const t = leer(rel);
      const parte = (regla.parts || []).find((p) => carga(t, path.basename(p)));
      if (parte) out.push(`regla ${nombre}: ${rel} carga ${parte} por su cuenta: que le pregunte a ${regla.function} (o, si no decide una firma, a la línea de base con su motivo)`);
    }
    // con `closed`, quien le pregunta a la función también está listado: el censo de los que la usan queda completo
    if (regla.closed) {
      const listados = new Set([...permitidos, ...lugares.map(([l]) => l)]);
      for (const rel of archivos) {
        if (!listados.has(rel) && carga(leer(rel), funcion)) out.push(`regla ${nombre}: ${rel} carga ${regla.function} y no está en sus lugares: listalo en rule-places.json`);
      }
    }
  }
  return out;
}

const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const escribir = (raiz, rel, texto) => { fs.mkdirSync(path.dirname(path.join(raiz, rel)), { recursive: true }); fs.writeFileSync(path.join(raiz, rel), texto); };

// T22 LectoresSueltos_FueraDelLugarUnico_Rojo
// 🔴 Falla con: un archivo nuevo que lee la suspensión por su cuenta para decidir una firma, o una base que crece.
test('T22 LectoresSueltos_FueraDelLugarUnico_Rojo @story-10.35 @ac-21', () => {
  // en el árbol de verdad: los lugares le preguntan al lugar único y nadie más carga sus partes
  assert.deepStrictEqual(revisar(CONFIG), []);
  // y la función de cada regla tiene dueño en CODEOWNERS, como sus partes: un pedido que sólo la toca también pide la
  // revisión de quienes mantienen el arnés
  const duenos = fs.readFileSync(path.join(ROOT, '.github', 'CODEOWNERS'), 'utf8').split('\n').map((l) => l.trim().split(/\s+/)[0]);
  for (const [nombre, regla] of Object.entries(CONFIG.rules || {})) {
    for (const f of [regla.function, ...(regla.parts || [])]) assert.ok(duenos.includes(`/${f}`), `regla ${nombre}: ${f} sin dueño en .github/CODEOWNERS`);
  }
  // en uno de juguete, cada forma de romperlo da su rojo
  const raiz = tmp('rule-places-');
  const config = { rules: { 'who-signs': { function: 'scripts/lib/who-signs.js', parts: ['scripts/lib/suspension.js'], places: ['scripts/lib/brake.js'],
    baseline: { max: 1, files: { 'scripts/lib/config.js': 'valida la clave' } } } } };
  escribir(raiz, 'scripts/lib/who-signs.js', "const S = () => require('./suspension.js');\n");
  escribir(raiz, 'scripts/lib/suspension.js', 'module.exports = {};\n');
  escribir(raiz, 'scripts/lib/brake.js', "const W = require('./who-signs.js');\n");
  escribir(raiz, 'scripts/lib/config.js', "const S = require('./suspension.js');\n");
  // en un comentario no cuenta, ni en una prueba
  escribir(raiz, 'scripts/lib/note.js', "// antes: require('./suspension.js')\n");
  escribir(raiz, 'scripts/tests/some.test.js', "require('../lib/suspension.js');\n");
  assert.deepStrictEqual(revisar(config, raiz), []);
  // uno nuevo que la carga para decidir: rojo que lo nombra, en un .js y en el bloque de node de un guion
  escribir(raiz, 'scripts/tools/new.js', "const S = require(path.join(__dirname, '..', 'lib', 'suspension.js'));\n");
  escribir(raiz, 'scripts/ci/script.sh', "node -e \"require(process.env.X + '/lib/suspension.js').rigeEn()\"\n");
  const rojo = revisar(config, raiz);
  assert.strictEqual(rojo.length, 2, rojo.join('\n'));
  assert.ok(rojo.some((t) => t.includes('scripts/tools/new.js') && t.includes('scripts/lib/suspension.js')), rojo.join('\n'));
  assert.ok(rojo.some((t) => t.includes('scripts/ci/script.sh')), rojo.join('\n'));
  // la base que sube: rojo
  const sube = JSON.parse(JSON.stringify(config));
  sube.rules['who-signs'].baseline.files['scripts/tools/new.js'] = 'lo pongo en la base';
  fs.rmSync(path.join(raiz, 'scripts/ci/script.sh'));
  assert.deepStrictEqual(revisar(sube, raiz), ['regla who-signs: la línea de base tiene 2 archivos y su tope es 1: la base sólo baja']);
  // un lugar listado que no le pregunta al lugar único: rojo que nombra regla y lugar
  escribir(raiz, 'scripts/lib/brake.js', "const S = require('./suspension.js');\n");
  assert.ok(revisar(config, raiz).some((t) => t === 'regla who-signs: scripts/lib/brake.js está listado y no carga scripts/lib/who-signs.js'));
  // con `closed`, uno que le pregunta a la función sin estar listado: rojo que lo nombra; sin `closed`, no cuenta, y
  // los listados, la base y las partes que la cargan no son rojo
  const cerrada = tmp('rule-places-closed-');
  escribir(cerrada, 'scripts/lib/who-signs.js', "const S = () => require('./suspension.js');\n");
  escribir(cerrada, 'scripts/lib/suspension.js', "const W = () => require('./who-signs.js');\n");
  escribir(cerrada, 'scripts/lib/brake.js', "const W = require('./who-signs.js');\n");
  escribir(cerrada, 'scripts/lib/config.js', "const S = require('./suspension.js');\nconst W = require('./who-signs.js');\n");
  escribir(cerrada, 'scripts/tests/some.test.js', "require('../lib/who-signs.js');\n");
  const conCierre = { rules: { 'who-signs': { ...config.rules['who-signs'], closed: 'todos listados' } } };
  assert.deepStrictEqual(revisar(conCierre, cerrada), []);
  escribir(cerrada, 'scripts/tools/asks.js', "const W = require(path.join(__dirname, '..', 'lib', 'who-signs.js'));\n");
  assert.deepStrictEqual(revisar(conCierre, cerrada), ['regla who-signs: scripts/tools/asks.js carga scripts/lib/who-signs.js y no está en sus lugares: listalo en rule-places.json']);
  assert.deepStrictEqual(revisar(config, cerrada), []);
  // y la regla de verdad está cerrada
  assert.ok(CONFIG.rules['who-signs'].closed, 'la regla who-signs de rule-places.json tiene `closed`');
  // cada forma de cargar una parte cuenta como carga, aunque no entre en un renglón
  const cargas = {
    'con template': 'const S = require(`${LIB}/suspension.js`);',
    'partida en dos renglones': "const S = require(\n  path.join(__dirname, '..', 'lib', 'suspension.js'));",
    'con import': "import S from '../lib/suspension.js';",
    'con import dinámico': "const S = await import('../lib/suspension.js');",
    'con la ruta en una variable': "const RUTA = path.join(__dirname, '..', 'lib', 'suspension.js');\nconst S = require(RUTA);",
    'con un comentario delante': "/* x */ const S = require('../lib/suspension.js');",
    'en un bloque de node partido': "node -e \"\n  require(\n    process.env.X + '/lib/suspension.js')\"",
    'armada sin la extensión': "const S = require(path.join(__dirname, '..', 'lib', 'suspension'));",
    'resuelta sin la extensión': "const S = require(path.resolve(ROOT, 'scripts', 'lib', 'suspension'));",
    'en una variable sin la extensión': "const RUTA = path.join(LIB, 'suspension');\nconst S = require(RUTA);",
    'armada con una llamada adentro': "const S = require(path.join(os.homedir(), 'lib', 'suspension'));",
    'armada con la coma final': "const S = require(path.join(\n  LIB,\n  'suspension',\n));",
    'con import de varios renglones': "import {\n  quien,\n  module as m\n} from './suspension.js';",
  };
  for (const [forma, texto] of Object.entries(cargas)) assert.strictEqual(carga(texto, 'suspension.js'), true, `carga ${forma}`);
  // y lo que no es cargarla no cuenta: la misma palabra como clave, un comentario al final, el nombre como texto de un
  // comando o una ruta armada que no se carga
  const noCargas = {
    'la palabra como clave': "const susp = require('./adhoc-base.js').deLaDecision(null, 'suspension', () => W.modo.suspension());",
    'un comentario al final': "const W = require('./who-signs.js'); // antes: require('./suspension.js')",
    'el nombre de un guion': "const GUIONES = new Set(['marker.js', 'suspension.js']);",
    'una ruta que no se carga': "const ds = path.join(X, 'suspension.js');\nconsole.log(ds);",
    'el nombre en el renglón siguiente, sin punto y coma': "const fs = require('fs')\nconst msg = 'mirá scripts/lib/suspension.js'\nconsole.log(msg)\n",
    'una ruta sin la extensión que no se carga': "const ds = path.join(X, 'suspension');\nconsole.log(ds);",
  };
  for (const [forma, texto] of Object.entries(noCargas)) assert.strictEqual(carga(texto, 'suspension.js'), false, `no carga: ${forma}`);
});

// T20 ReglaConLugares_LugarQueNoLaAplica_Rojo
// 🔴 Falla con: un lugar listado que deja de usar la función de su regla, o un archivo que vuelve a escribir la regla por
// su cuenta (el portón y el lint del commit decidiendo la mudanza cada uno con su copia).
test('T20 ReglaConLugares_LugarQueNoLaAplica_Rojo @story-10.35 @ac-20', () => {
  // en el árbol de verdad: la regla de la historia mudada con sus tres lugares, sin rojos
  const mud = CONFIG.rules['story-move'];
  assert.ok(mud, 'rule-places.json lista la regla de la historia mudada');
  assert.strictEqual(mud.function, 'scripts/lib/story-move.js');
  assert.deepStrictEqual(Object.keys(mud.places).sort(), ['scripts/ci/tycon-ci-gate.js', 'scripts/lib/lint-story-frontmatter.js', 'scripts/tools/story-move-manifest.js']);
  assert.deepStrictEqual(revisar({ rules: { 'story-move': mud } }), []);
  // en uno de juguete, cada forma de romperlo da su rojo
  const raiz = tmp('rule-places-f-');
  const config = { rules: { mudanza: { function: 'scripts/lib/move.js', owns: ['decidirMudanza'], places: { 'scripts/ci/gate.js': ['decidirMudanza'] } } } };
  escribir(raiz, 'scripts/lib/move.js', 'function decidirMudanza() { return 1; }\nmodule.exports = { decidirMudanza };\n');
  escribir(raiz, 'scripts/ci/gate.js', "const M = require('../lib/move.js');\nM.decidirMudanza();\n");
  assert.deepStrictEqual(revisar(config, raiz), []);
  // un lugar listado que no carga la función de su regla: rojo que nombra regla y archivo
  escribir(raiz, 'scripts/ci/gate.js', 'const x = 1;\n');
  assert.deepStrictEqual(revisar(config, raiz), ['regla mudanza: scripts/ci/gate.js está listado y no carga scripts/lib/move.js']);
  // la carga y no usa la función que su lugar nombra (la decide con otro nombre; en un comentario no cuenta)
  escribir(raiz, 'scripts/ci/gate.js', "const M = require('../lib/move.js');\n// antes: M.decidirMudanza()\nfunction otra() { return M; }\n");
  assert.deepStrictEqual(revisar(config, raiz), ['regla mudanza: scripts/ci/gate.js carga scripts/lib/move.js y no usa decidirMudanza']);
  // otra copia de la regla, en cualquier archivo del arnés: rojo que la nombra; cargarla desestructurada no es definirla
  escribir(raiz, 'scripts/ci/gate.js', "const { decidirMudanza } = require('../lib/move.js');\ndecidirMudanza();\n");
  escribir(raiz, 'scripts/tools/copia.js', 'const decidirMudanza = () => 2;\n');
  assert.deepStrictEqual(revisar(config, raiz), ['regla mudanza: scripts/tools/copia.js define decidirMudanza por su cuenta: que la cargue de scripts/lib/move.js']);
  escribir(raiz, 'scripts/tools/copia.js', 'function decidirMudanza(x) { return x; }\n');
  assert.deepStrictEqual(revisar(config, raiz), ['regla mudanza: scripts/tools/copia.js define decidirMudanza por su cuenta: que la cargue de scripts/lib/move.js']);
  // y en una prueba no cuenta
  fs.rmSync(path.join(raiz, 'scripts/tools/copia.js'));
  escribir(raiz, 'scripts/tests/copia.test.js', 'function decidirMudanza() {}\n');
  assert.deepStrictEqual(revisar(config, raiz), []);
});

// T21 ReglaConLugares_CorteDeConsumoEnSusPasos
// Un paso que se cierra con una bandera y no con `complete-step` no tiene hora de cierre en `stepTimings`: el consumo de
// ese paso se corta con la hora que le da `conHoraDeBandera`. La regla lista esos pasos.
// 🔴 Falla con: un paso nuevo que se cierra con una bandera y no está listado, o uno listado que `conHoraDeBandera` no corta.
const STEPS_LIB = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'steps.js'));
const TD = require(path.join(ROOT, 'scripts', 'metrics', 'tokens-digest.js'));
const hora = (hhmm) => `2026-12-01T${hhmm}:00.000Z`;
// un volcado de esquema 2 que sólo trae la huella con la que cada paso se cierra
const VOLCADO_DE = {
  'adversarial-pass': () => ({ marker: { stepScheme: 2, stepTimings: {}, adversarialPasses: [{ ts: hora('10:20'), tipo: '5b' }] }, gates: [] }),
  'live-check': () => ({ marker: { stepScheme: 2, stepTimings: {}, dodRuntime: { verdict: 'PASS', timestamp: hora('10:40') } }, gates: [] }),
  [STEPS_LIB.CLOSE_STEP.id]: () => ({ marker: { stepScheme: 2, stepTimings: { 'prepare-commit': { completedAt: hora('10:50') } } }, gates: [], archivedAt: hora('11:00') }),
};
/** Lo que no cumple la regla del corte por consumo: pasos con bandera sin listar, y listados sin hora de corte. */
function revisarPasos(regla) {
  const out = [];
  const listados = regla.steps || [];
  const conBandera = [...STEPS_LIB.STEPS.filter((s) => s.flag).map((s) => s.id), STEPS_LIB.CLOSE_STEP.id];
  for (const p of conBandera) if (!listados.includes(p)) out.push(`regla del corte por consumo: el paso ${p} se cierra con una bandera y no está listado`);
  for (const p of listados) {
    const corte = VOLCADO_DE[p] ? (TD.conHoraDeBandera(VOLCADO_DE[p]())[p] || {}).completedAt : null;
    if (!corte) out.push(`regla del corte por consumo: el paso ${p} está listado y conHoraDeBandera no lo corta`);
  }
  return out;
}
test('T21 ReglaConLugares_CorteDeConsumoEnSusPasos @story-10.35 @ac-20', () => {
  const regla = CONFIG.rules['consumption-cut'];
  assert.ok(regla, 'rule-places.json lista la regla del corte por consumo');
  assert.strictEqual(regla.function, 'scripts/metrics/tokens-digest.js');
  assert.deepStrictEqual([...regla.steps].sort(), ['adversarial-pass', 'close-work-item', 'live-check']);
  assert.deepStrictEqual(revisarPasos(regla), []);
  assert.deepStrictEqual(revisar({ rules: { 'consumption-cut': regla } }), []);
  // una copia sin un paso: rojo que lo nombra
  assert.deepStrictEqual(revisarPasos({ ...regla, steps: regla.steps.filter((p) => p !== 'live-check') }),
    ['regla del corte por consumo: el paso live-check se cierra con una bandera y no está listado']);
  // un paso listado que no se corta: rojo que lo nombra
  assert.deepStrictEqual(revisarPasos({ ...regla, steps: [...regla.steps, 'paso-de-juguete'] }),
    ['regla del corte por consumo: el paso paso-de-juguete está listado y conHoraDeBandera no lo corta']);
});

module.exports = { revisar, carga, archivosDelArnes };
