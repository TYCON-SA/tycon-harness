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
 * de una `/`) dentro de una carga: después de `require(` o `import` y antes de cerrar la sentencia, aunque esté partida en
 * renglones o escrita con template; o guardada antes en una variable que después se carga con `require(<variable>)`. No
 * cuenta la misma palabra suelta (una clave como `'suspension'`) ni el nombre del guion escrito como texto de un comando.
 */
function carga(texto, base) {
  const nombre = base.replace(/\.js$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const t = sinComentarios(texto);
  const ruta = `(?:/${nombre}(?:\\.js)?|['"\`]${nombre}\\.js)['"\`]`;
  if (new RegExp(`(?:\\brequire\\s*\\(|\\bimport\\b)[^;]{0,300}?${ruta}`).test(t)) return true;
  const guardadas = new RegExp(`\\b(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*=[^;]{0,300}?${ruta}`, 'g');
  for (const m of t.matchAll(guardadas)) {
    if (new RegExp(`\\brequire\\s*\\(\\s*${m[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\)`).test(t)) return true;
  }
  return false;
}

/**
 * Lo que no cumple `config` sobre el árbol `raiz`: lugares que no cargan la función de su regla, lectores sueltos de una
 * parte fuera de la lista y de la base, la base que pasa su tope, y entradas de la base o de los lugares que ya no
 * existen. Una lista de textos; vacía si todo cumple.
 */
function revisar(config, raiz = ROOT, archivos = archivosDelArnes(raiz)) {
  const out = [];
  const leer = (rel) => { try { return fs.readFileSync(path.join(raiz, rel), 'utf8'); } catch (_) { return null; } };
  for (const [nombre, regla] of Object.entries(config.rules || {})) {
    const funcion = path.basename(regla.function);
    for (const lugar of regla.places || []) {
      const t = leer(lugar);
      if (t === null) out.push(`regla ${nombre}: el lugar ${lugar} no existe`);
      else if (!carga(t, funcion)) out.push(`regla ${nombre}: ${lugar} está listado y no carga ${regla.function}`);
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
  // cada forma de cargar una parte cuenta como carga, aunque no entre en un renglón
  const cargas = {
    'con template': 'const S = require(`${LIB}/suspension.js`);',
    'partida en dos renglones': "const S = require(\n  path.join(__dirname, '..', 'lib', 'suspension.js'));",
    'con import': "import S from '../lib/suspension.js';",
    'con import dinámico': "const S = await import('../lib/suspension.js');",
    'con la ruta en una variable': "const RUTA = path.join(__dirname, '..', 'lib', 'suspension.js');\nconst S = require(RUTA);",
    'con un comentario delante': "/* x */ const S = require('../lib/suspension.js');",
    'en un bloque de node partido': "node -e \"\n  require(\n    process.env.X + '/lib/suspension.js')\"",
  };
  for (const [forma, texto] of Object.entries(cargas)) assert.strictEqual(carga(texto, 'suspension.js'), true, `carga ${forma}`);
  // y lo que no es cargarla no cuenta: la misma palabra como clave, un comentario al final, el nombre como texto de un
  // comando o una ruta armada que no se carga
  const noCargas = {
    'la palabra como clave': "const susp = require('./adhoc-base.js').deLaDecision(null, 'suspension', () => W.modo.suspension());",
    'un comentario al final': "const W = require('./who-signs.js'); // antes: require('./suspension.js')",
    'el nombre de un guion': "const GUIONES = new Set(['marker.js', 'suspension.js']);",
    'una ruta que no se carga': "const ds = path.join(X, 'suspension.js');\nconsole.log(ds);",
  };
  for (const [forma, texto] of Object.entries(noCargas)) assert.strictEqual(carga(texto, 'suspension.js'), false, `no carga: ${forma}`);
});

module.exports = { revisar, carga, archivosDelArnes };
