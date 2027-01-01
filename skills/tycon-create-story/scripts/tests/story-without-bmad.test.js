'use strict';

/**
 * story-without-bmad.test.js — la historia de un repo sin proyecto BMAD.
 *
 * Lo que no se puede perder:
 *   - El modo lo decide el guion por lo que hay en el repo (`_bmad/bmm/config.yaml`), nunca el modelo.
 *   - La historia la escribe el guion: valida antes, no pisa, pasa el lint y el arnés la encuentra.
 *   - El guion deja constancia de lo que escribió; esa constancia es lo que habilita la rama sola en `start`.
 *   - La historia nace limpia para el validador: sprint, salvaguarda primero, lo que no hay que hacer y cómo verificar
 *     con un comando real. Sin comando que decir, no escribe.
 *
 * Todo corre en repos de juguete y con un HOME de laboratorio: nunca toca el árbol ni la casa de quien la corre.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SKILL = path.resolve(__dirname, '..', '..');
const RAIZ = path.resolve(SKILL, '..', '..');
const GUION = path.join(SKILL, 'scripts', 'story-without-bmad.js');
const LINT = path.join(RAIZ, 'scripts', 'lib', 'lint-story-frontmatter.js');
const DISCOVERY = path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'story-discovery.js');
const NA = require(path.join(RAIZ, 'scripts', 'tests', 'lib', 'no-access.js'));
const STATE_DIR = path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js');

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), `historia-${p}-`));

function entorno(home) {
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  for (const k of ['NODE_TEST_CONTEXT', 'TYCON_HOME', 'TYCON_STATE_DIR']) delete env[k];
  return env;
}

function correr(argv, { home = tmp('home') } = {}) {
  const r = spawnSync(process.execPath, [GUION, ...argv], { env: entorno(home), encoding: 'utf8' });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch (_) { /* no es JSON */ }
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, json, home };
}

function repo({ bmad = false, specs = false } = {}) {
  const d = tmp('repo');
  if (bmad) {
    fs.mkdirSync(path.join(d, '_bmad', 'bmm'), { recursive: true });
    fs.writeFileSync(path.join(d, '_bmad', 'bmm', 'config.yaml'), 'project_name: acme\n');
  }
  if (specs) fs.mkdirSync(path.join(d, 'specs'));
  return d;
}

const respuestas = (extra = {}) => ({
  title: 'El total del carrito suma el envío',
  // la intención: el problema y lo que tiene que pasar
  problem: 'el total del carrito no muestra el envío y la persona se entera al pagar',
  outcome: 'el total que ve antes de pagar ya incluye el envío',
  asA: 'quien compra en la tienda de acme',
  iWant: 'ver el total con el envío incluido',
  soThat: 'no llevarme una sorpresa al pagar',
  criteria: [
    { given: 'un carrito con dos productos y envío a domicilio', when: 'abro el resumen', then: 'el total incluye el costo del envío' },
    { given: 'un carrito sin productos', when: 'abro el resumen', then: 'el total es cero y no hay envío', failure: true },
  ],
  tests: [
    { name: 'Total_ConEnvio', criterion: 1, level: 'unit', scenario: 'dos productos y envío de 500', expected: 'total = suma + 500' },
    { name: 'Total_CarritoVacio', criterion: 2, level: 'unit', scenario: 'carrito vacío', expected: 'total = 0' },
  ],
  outOfScope: ['el cálculo de impuestos'],
  filesToCreate: [],
  filesToModify: ['src/cart.js'],
  verify: ['npm test'],
  ...extra,
});

function escribirRespuestas(obj) {
  const f = path.join(tmp('respuestas'), 'answers.json');
  fs.writeFileSync(f, JSON.stringify(obj, null, 2));
  return f;
}

function historiaDeJuguete(dir, nombre, id) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, nombre), ['---', `epic: 1`, `story: "${id}"`, `title: "de juguete ${id}"`, 'status: done', '---', '', `# Story ${id}`, ''].join('\n'));
}

test('T1 Mode_SinConfig_PrimeraVez: sin _bmad, modo first-time con carpeta, número y ruta', () => {
  const sinSpecs = repo();
  const r1 = correr(['mode', '--repo', sinSpecs]);
  assert.strictEqual(r1.status, 0, r1.stderr);
  assert.strictEqual(r1.json.mode, 'first-time');
  assert.strictEqual(r1.json.folder, 'stories');
  assert.strictEqual(r1.json.number, '1.1');
  assert.strictEqual(r1.json.dir, path.join(sinSpecs, 'stories'));

  const conSpecs = repo({ specs: true });
  const r2 = correr(['mode', '--repo', conSpecs]);
  assert.strictEqual(r2.status, 0, r2.stderr);
  assert.strictEqual(r2.json.folder, 'specs');
  assert.strictEqual(r2.json.number, '1.1');
});

test('T2 Mode_ConConfig_Bmad: con _bmad/bmm/config.yaml, modo bmad y nada más', () => {
  const r = correr(['mode', '--repo', repo({ bmad: true })]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual(r.json, { mode: 'bmad' });
});

test('T3 Mode_SiguienteNumero: con 1.1 y 1.2 en la carpeta, el siguiente es 1.3', () => {
  const d = repo();
  historiaDeJuguete(path.join(d, 'stories'), 'cualquier-nombre.md', '1.1');
  historiaDeJuguete(path.join(d, 'stories'), 'otra.md', '1.2');
  fs.writeFileSync(path.join(d, 'stories', 'notas.md'), '# sin frontmatter\n');
  const r = correr(['mode', '--repo', d]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.json.number, '1.3');
});

test('T4 Write_EscribeLaHistoria: frontmatter, secciones, una fila por prueba, constancia y la frase', () => {
  const d = repo();
  const r = correr(['write', '--repo', d, '--answers', escribirRespuestas(respuestas())]);
  assert.strictEqual(r.status, 0, r.stderr);
  const ruta = r.json.path;
  assert.ok(ruta.startsWith(path.join(d, 'stories') + path.sep), ruta);
  assert.match(path.basename(ruta), /^story-1\.1-[a-z0-9-]+\.md$/);
  assert.strictEqual(r.json.phrase, `implementemos la story ${path.relative(d, ruta).split(path.sep).join('/')}`);
  assert.match(r.stdout, /implementemos la story /);

  const txt = fs.readFileSync(ruta, 'utf8');
  for (const linea of ['epic: 1', 'story: "1.1"', 'title: "El total del carrito suma el envío"', 'status: draft',
    'origin: first-time', 'files_to_create: []', 'files_to_modify:', '  - src/cart.js']) {
    assert.ok(txt.split('\n').includes(linea), `falta la línea «${linea}»`);
  }
  assert.match(txt, /^created: \d{4}-\d{2}-\d{2}$/m);
  for (const titulo of ['## Story', '## Acceptance Criteria', '### Tests (2 verificaciones)', '## Tasks / Subtasks', '## Lo que NO hay que hacer', '## Cómo verificar que funciona', '## Dev Notes']) {
    assert.ok(txt.includes(`\n${titulo}\n`), `falta la sección ${titulo}`);
  }
  assert.match(txt, /1\. \*\*Given\*\* un carrito con dos productos y envío a domicilio \*\*When\*\* abro el resumen \*\*Then\*\* el total incluye el costo del envío/);
  const filas = txt.split('\n').filter((l) => /^\| T\d+ \|/.test(l));
  assert.strictEqual(filas.length, 2);
  assert.match(filas[0], /^\| T1 \| `Total_ConEnvio` \| 1 \| unit \|/);
  assert.match(filas[1], /^\| T2 \| `Total_CarritoVacio` \| 2 \| unit \|/);
  assert.match(txt, /el cálculo de impuestos/);

  const constancia = path.join(require(STATE_DIR).stateDir(r.home), 'first-time-stories');
  const archivos = fs.readdirSync(constancia);
  assert.strictEqual(archivos.length, 1);
  const c = JSON.parse(fs.readFileSync(path.join(constancia, archivos[0]), 'utf8'));
  assert.strictEqual(c.path, fs.realpathSync(ruta));
  assert.strictEqual(c.story, '1.1');
});

test('T5 Write_PasaLintYDescubrimiento: el lint no da errores y el arnés la encuentra', () => {
  const d = repo();
  const r = correr(['write', '--repo', d, '--answers', escribirRespuestas(respuestas())]);
  assert.strictEqual(r.status, 0, r.stderr);
  const lint = spawnSync(process.execPath, [LINT, r.json.path], { cwd: d, env: entorno(r.home), encoding: 'utf8' });
  assert.strictEqual(lint.status, 0, lint.stdout + lint.stderr);
  const encontrada = require(DISCOVERY).probeStoryFile(r.json.path);
  assert.deepStrictEqual({ id: encontrada.id, status: encontrada.status }, { id: '1.1', status: 'draft' });
});

test('T13 SinBmad_WriteEscribeBorrador @story-8.91 @ac-6: la historia nace en draft, en el frontmatter y bajo el título', () => {
  const txt = escribir(repo());
  const fm = txt.split('\n---\n')[0];
  assert.ok(fm.split('\n').includes('status: draft'), 'el frontmatter tiene que decir status: draft');
  assert.ok(!fm.split('\n').includes('status: ready-for-dev'), 'no nace lista: la pasa a ready-for-dev quien corre el validador');
  assert.match(txt, /\n# Story 1\.1: [^\n]+\n\nStatus: draft\n/);
});

test('T14 Instrucciones_BorradorYValidador @story-8.91 @ac-6: el paso 5 escribe draft y el validador va antes de ready-for-dev', () => {
  const wf = fs.readFileSync(path.join(SKILL, 'workflow.md'), 'utf8');
  const paso5 = wf.slice(wf.indexOf('<step n="5"'), wf.indexOf('<step n="6"'));
  const paso6 = wf.slice(wf.indexOf('<step n="6"'));
  assert.match(paso5, /Status as "draft"/);
  assert.doesNotMatch(paso5, /Status as "backlog"/);
  // en el paso 6: el validador, la revisión adversarial, el validador otra vez si la historia cambió, y recién ahí ready-for-dev
  const iVal = paso6.indexOf('tycon-story-validator');
  const iRev = paso6.indexOf('tycon-story-adversarial-reviewer');
  const iOtraVez = paso6.search(/changed after the validator/i);
  const iReady = paso6.search(/set the story Status[\s\S]{0,160}"ready-for-dev"/);
  assert.ok(iVal >= 0 && iVal < iRev && iRev < iOtraVez && iOtraVez < iReady, `orden del paso 6: ${[iVal, iRev, iOtraVez, iReady]}`);
  // sprint-status sigue en backlog mientras el archivo está en draft
  assert.match(paso6, /Verify current status is "backlog"/);

  const ft = fs.readFileSync(path.join(SKILL, 'first-time.md'), 'utf8');
  const iWrite = ft.indexOf('story-without-bmad.js write');
  const iValFt = ft.indexOf('tycon-story-validator', iWrite);
  const iReadyFt = ft.indexOf('ready-for-dev', iValFt);
  assert.ok(iWrite >= 0 && iValFt > iWrite && iReadyFt > iValFt, `first-time.md: write, después el validador, después ready-for-dev (${[iWrite, iValFt, iReadyFt]})`);
  assert.match(ft, /status: draft/);
});

test('T6 Write_JsonIncompleto_Sale2: dice qué falta o qué sobra y no escribe nada', () => {
  const casos = [
    [{ criteria: [], tests: [] }, /ningún criterio/],
    [{ tests: [respuestas().tests[0]] }, /criterio 2 no tiene ninguna prueba/],
    [{ tests: [...respuestas().tests, { name: 'Fantasma', criterion: 7, level: 'unit', scenario: 'x', expected: 'y' }] }, /prueba Fantasma nombra el criterio 7, que no existe/],
    [{ title: 'El "total" del carrito' }, /comillas dobles/],
    // pase adversarial: una barra invertida rompía el YAML del encabezado
    [{ title: 'C:\\temp\\x' }, /barras invertidas/],
    // pase adversarial: rutas que en una lista YAML cambian de significado, o salen del repo
    [{ filesToCreate: ['-bad.md'] }, /la ruta «-bad\.md» no sirve/],
    [{ filesToCreate: ['a: b.md'] }, /la ruta «a: b\.md» no sirve/],
    [{ filesToModify: ['#hash.md'] }, /la ruta «#hash\.md» no sirve/],
    [{ filesToModify: ['../fuera.js'] }, /la ruta «\.\.\/fuera\.js» no sirve/],
    [{ filesToModify: ['/abs/x.js'] }, /la ruta «\/abs\/x\.js» no sirve/],
  ];
  for (const [cambio, mensaje] of casos) {
    const d = repo();
    const r = correr(['write', '--repo', d, '--answers', escribirRespuestas(respuestas(cambio))]);
    assert.strictEqual(r.status, 2, `${JSON.stringify(cambio)}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, mensaje);
    assert.ok(!fs.existsSync(path.join(d, 'stories')), 'no tenía que escribir nada');
  }
});

test('T7 Write_NoPisa: con el destino ocupado sale 2 nombrándolo y lo deja igual', () => {
  const d = repo();
  const primera = correr(['write', '--repo', d, '--answers', escribirRespuestas(respuestas())]);
  assert.strictEqual(primera.status, 0, primera.stderr);
  // Otro archivo sin frontmatter ocupa la ruta que tocaría a la siguiente.
  const ocupado = path.join(d, 'stories', 'story-1.2-el-total-del-carrito-suma-el-envio.md');
  fs.writeFileSync(ocupado, 'mío\n');
  const r = correr(['write', '--repo', d, '--answers', escribirRespuestas(respuestas())], { home: primera.home });
  assert.strictEqual(r.status, 2, r.stdout);
  assert.ok(r.stderr.includes(ocupado), r.stderr);
  assert.strictEqual(fs.readFileSync(ocupado, 'utf8'), 'mío\n');
});

test('T8 Write_ProyectoBmad_Sale2: en un proyecto BMAD el modo primera vez no escribe', () => {
  const d = repo({ bmad: true });
  const r = correr(['write', '--repo', d, '--answers', escribirRespuestas(respuestas())]);
  assert.strictEqual(r.status, 2, r.stdout);
  assert.match(r.stderr, /proyecto BMAD/);
  assert.ok(!fs.existsSync(path.join(d, 'stories')));
  assert.ok(!fs.existsSync(path.join(d, 'specs')));
});

test('T9 Instrucciones_PrimeraVez: el desvío antes de la config y las tres preguntas en llano', () => {
  const wf = fs.readFileSync(path.join(SKILL, 'workflow.md'), 'utf8');
  const iMode = wf.indexOf('story-without-bmad.js mode');
  const iConfig = wf.indexOf('### Configuration Loading');
  assert.ok(iMode > 0 && iConfig > 0 && iMode < iConfig, 'workflow.md: el modo tiene que correr antes de «Configuration Loading»');
  assert.match(wf.slice(0, iConfig), /first-time\.md/);
  // AC 14: desde «Configuration Loading» el flujo de BMAD sigue igual.
  assert.match(wf.slice(iConfig), /Load config from `\{project-root\}\/_bmad\/bmm\/config\.yaml`/);

  const ft = fs.readFileSync(path.join(SKILL, 'first-time.md'), 'utf8');
  const preguntas = ft.split('\n').filter((l) => /^\d\. \*\*/.test(l));
  assert.strictEqual(preguntas.length, 3, 'tres preguntas numeradas');
  assert.match(preguntas[0], /qué querés que haga/i);
  assert.match(preguntas[1], /cómo te das cuenta de que anda/i);
  assert.match(preguntas[2], /qué no tiene que tocar/i);
  for (const p of preguntas) assert.doesNotMatch(p, /épica|sprint|prioridad/i);
  assert.match(ft, /una por vez/);
  assert.match(ft, /esper(á|ar) el «sí»/);
  assert.match(ft, /story-without-bmad\.js write/);
  assert.match(ft, /historia/);
  assert.match(ft, /tu agente de código/);
  assert.match(ft, /implementemos la story <ruta>/);
});

test('T17 Mode_Subcarpetas: una historia en una subcarpeta también cuenta para el número', () => {
  const d = repo({ specs: true });
  historiaDeJuguete(path.join(d, 'specs', 'stories', 'viejas'), 'existente.md', '1.7');
  const r = correr(['mode', '--repo', d]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.json.number, '1.8');

  // una historia enlazada también cuenta
  const afuera = tmp('afuera');
  historiaDeJuguete(afuera, 'enlazada.md', '1.9');
  fs.symlinkSync(path.join(afuera, 'enlazada.md'), path.join(d, 'specs', 'enlace.md'));
  assert.strictEqual(correr(['mode', '--repo', d]).json.number, '1.10');

  // una carpeta honda sin historias no frena (T-2644), y una historia se cuenta por honda que esté
  const honda = path.join(d, 'specs', 'a', 'b', 'c', 'd', 'e');
  fs.mkdirSync(path.join(honda, '__pycache__'), { recursive: true });
  fs.writeFileSync(path.join(honda, '__pycache__', 'x.pyc'), 'x');
  assert.strictEqual(correr(['mode', '--repo', d]).json.number, '1.10');
  historiaDeJuguete(honda, 'honda.md', '1.20');
  assert.strictEqual(correr(['mode', '--repo', d]).json.number, '1.21');

  // un enlace que vuelve a una carpeta de arriba no la recorre para siempre
  fs.symlinkSync(path.join(d, 'specs'), path.join(honda, 'vuelta'), 'junction');
  assert.strictEqual(correr(['mode', '--repo', d]).json.number, '1.21');
});

// El recorrido mira el tipo antes de leer (una carpeta con nombre .md se recorre, no se lee): el .md tiene que seguir
// siendo un archivo, y se le niega la lectura con los permisos. En Windows el recorrido pregunta con accessSync, que no
// mira la lista de permisos: esa parte no se puede armar ahí.
test('T18 Mode_Ilegible_Sale2: un .md que no se puede leer frena en vez de adivinar el número', { skip: process.platform === 'win32' ? 'en Windows accessSync no mira la lista de permisos' : !NA.frenan() && NA.SIN_FRENO }, () => {
  const d = repo();
  historiaDeJuguete(path.join(d, 'stories'), 'cerrada.md', '1.4');
  const f = path.join(d, 'stories', 'cerrada.md');
  NA.sinLecturaPorPermiso(f);
  try {
    const r = correr(['mode', '--repo', d]);
    assert.strictEqual(r.status, 2, r.stdout);
    assert.ok(r.stderr.includes(f), r.stderr);
    const w = correr(['write', '--repo', d, '--answers', escribirRespuestas(respuestas())]);
    assert.strictEqual(w.status, 2, w.stdout);
    assert.deepStrictEqual(fs.readdirSync(path.join(d, 'stories')), ['cerrada.md']);
  } finally {
    // la prueba sólo corre en Mac y Linux, donde negar por permiso es chmod 000: se devuelve con chmod (devolver intenta
    // leer el archivo para ver si reemplaza a una carpeta, y sin lectura tira EACCES)
    fs.chmodSync(f, 0o644);
  }
});

test('T19 Write_SinConstancia_NoDejaHistoria: si no puede guardar la constancia, no deja la historia a medias', () => {
  const d = repo();
  const home = tmp('home');
  const estado = require(STATE_DIR).stateDir(home);
  fs.mkdirSync(estado, { recursive: true });
  fs.writeFileSync(path.join(estado, 'first-time-stories'), 'un archivo donde va la carpeta\n');
  const r = correr(['write', '--repo', d, '--answers', escribirRespuestas(respuestas())], { home });
  assert.strictEqual(r.status, 2, r.stdout);
  assert.match(r.stderr, /no pude dejar la constancia/);
  assert.deepStrictEqual(fs.readdirSync(path.join(d, 'stories')), []);
});

test('T15 Portada_SinAvisoBmad: la portada ya no dice que la skill espera _bmad/; dice las tres preguntas', () => {
  const casos = { 'README.es.md': [/espera la carpeta `_bmad\/`/, /tres preguntas en llano/], 'README.md': [/expects a project's `_bmad\/`/, /three plain questions/] };
  for (const [f, [viejo, nuevo]] of Object.entries(casos)) {
    const txt = fs.readFileSync(path.join(RAIZ, f), 'utf8');
    assert.doesNotMatch(txt, viejo, `${f} todavía avisa que la skill espera _bmad/`);
    assert.doesNotMatch(txt, /story-format\.md/, `${f} todavía manda a escribir la historia a mano`);
    assert.match(txt, nuevo, `${f} no dice qué pasa sin _bmad/`);
  }
});

// ── La historia nace limpia para el validador ──────────────────────────────────────────────────

function escribir(d, extra) {
  const r = correr(['write', '--repo', d, '--answers', escribirRespuestas(respuestas(extra))]);
  assert.strictEqual(r.status, 0, r.stderr);
  return fs.readFileSync(r.json.path, 'utf8');
}

/** Lo que va entre un título `## X` y el siguiente `## `. */
function seccion(txt, titulo) {
  const i = txt.indexOf(`\n${titulo}\n`);
  assert.ok(i >= 0, `falta la sección ${titulo}`);
  const resto = txt.slice(i + titulo.length + 2);
  const fin = resto.search(/\n## /);
  return fin < 0 ? resto : resto.slice(0, fin);
}

test('T20 Write_HistoriaLimpia_Sprint @story-8.62 @ac-1: sprint 1 en el frontmatter y el estado bajo el título', () => {
  const txt = escribir(repo());
  const fm = txt.split('\n---\n')[0];
  assert.ok(fm.split('\n').includes('sprint: 1'), 'falta «sprint: 1» en el frontmatter');
  assert.match(txt, /\n# Story 1\.1: [^\n]+\n\nStatus: draft\n/);
});

test('T21 Write_SalvaguardaPrimero @story-8.62 @ac-2: la primera tarea es la salvaguarda de estado', () => {
  const tareas = seccion(escribir(repo()), '## Tasks / Subtasks').split('\n').filter((l) => /^- \[ \]/.test(l));
  assert.ok(tareas.length >= 3, tareas.join('\n'));
  assert.match(tareas[0], /Task 1: Salvaguarda de estado/);
  assert.match(tareas[0], /src\/cart\.js/, 'la salvaguarda nombra los archivos de la historia');
});

test('T22 Write_LoQueNoHayQueHacer @story-8.62 @ac-3: con y sin «qué no tocar», al menos un renglón', () => {
  const con = seccion(escribir(repo()), '## Lo que NO hay que hacer');
  assert.match(con, /^- No tocar el cálculo de impuestos/m);
  assert.match(con, /^- No escribir el código antes de ver las pruebas en rojo/m);
  const yaDiceNo = seccion(escribir(repo(), { outOfScope: ['no cambiar la moneda.'] }), '## Lo que NO hay que hacer');
  assert.match(yaDiceNo, /^- No cambiar la moneda\.$/m);
  assert.doesNotMatch(yaDiceNo, /No tocar no/i);
  const sin = seccion(escribir(repo(), { outOfScope: [] }), '## Lo que NO hay que hacer');
  assert.ok(sin.split('\n').filter((l) => l.startsWith('- ')).length >= 1, sin);
  assert.doesNotMatch(sin, /No tocar/);
});

test('T23 Write_ComoVerificar_DeVerifyODelRepo @story-8.62 @ac-4: el comando de la respuesta, o npm test si el repo lo declara', () => {
  const deVerify = seccion(escribir(repo(), { verify: ['npx vitest run src/cart.test.js'] }), '## Cómo verificar que funciona');
  assert.match(deVerify, /```bash\nnpx vitest run src\/cart\.test\.js\n```/);
  const d = repo();
  fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ name: 'acme', scripts: { test: 'node --test' } }));
  const delRepo = seccion(escribir(d, { verify: undefined }), '## Cómo verificar que funciona');
  assert.match(delRepo, /```bash\nnpm test\n```/);
  // una lista vacía es «no lo trae»: también sale del repo
  assert.match(seccion(escribir(d, { verify: [] }), '## Cómo verificar que funciona'), /```bash\nnpm test\n```/);
  // el comando lo corre después el recorrido: la persona lo ve antes del «sí»
  const paso3 = fs.readFileSync(path.join(SKILL, 'first-time.md'), 'utf8').split('## 3. Mostrar')[1].split('\n## ')[0];
  assert.match(paso3, /con qué comando se corren/);
});

test('T25 Write_QueExisteHoyYOrden @story-8.62 @ac-6: lo que está en el disco, la delta y el orden de las tareas', () => {
  const d = repo();
  fs.mkdirSync(path.join(d, 'src'));
  fs.writeFileSync(path.join(d, 'src', 'cart.js'), 'module.exports = {};\n');
  const txt = escribir(d, { filesToCreate: ['src/envio.js'] });
  const hoy = txt.slice(txt.indexOf('\n### Que existe hoy\n'), txt.indexOf('\n### Que hay que hacer (la delta)\n'));
  assert.match(hoy, /\*\*Archivo:\*\* `src\/cart\.js` — lo modifica la historia/);
  assert.match(hoy, /\*\*No existe:\*\* `src\/envio\.js`/);
  assert.match(txt, /### Que hay que hacer \(la delta\)\n\n1\. Crear `src\/envio\.js`\n2\. Modificar `src\/cart\.js`\n3\. Que se cumplan los criterios 1 a 2/);
  assert.match(txt, /### Task Dependencies\n\nTask 1 → Task 2 → Task 3 \(secuencial\)/);
  const sinArchivos = escribir(repo(), { filesToModify: [] });
  assert.match(sinArchivos, /La historia no nombra archivos/);
});

test('T24 Write_SinComando_Sale2 @story-8.62 @ac-5: sin verify ni nada que deducir, no escribe', () => {
  // el `test` que deja `npm init` sale siempre con error: no es un comando de pruebas
  const stubNpmInit = { name: 'acme', scripts: { test: 'echo "Error: no test specified" && exit 1' } };
  for (const pkg of [null, { name: 'acme', scripts: {} }, '{ esto no es json', stubNpmInit]) {
    const d = repo();
    if (pkg !== null) fs.writeFileSync(path.join(d, 'package.json'), typeof pkg === 'string' ? pkg : JSON.stringify(pkg));
    const r = correr(['write', '--repo', d, '--answers', escribirRespuestas(respuestas({ verify: undefined }))]);
    assert.strictEqual(r.status, 2, r.stdout);
    assert.match(r.stderr, /falta cómo se corren las pruebas/);
    assert.ok(!fs.existsSync(path.join(d, 'stories')) || fs.readdirSync(path.join(d, 'stories')).length === 0, 'no escribió nada');
  }
  // un comando con salto de línea o con ``` saldría del bloque bash y escribiría en la historia
  for (const malo of ['npm test\nrm -rf /', 'echo ```']) {
    const r = correr(['write', '--repo', repo(), '--answers', escribirRespuestas(respuestas({ verify: [malo] }))]);
    assert.strictEqual(r.status, 2, `${JSON.stringify(malo)}: ${r.stdout}`);
    assert.match(r.stderr, /verify/);
  }
});

test('T26 Write_TraeElCierre @story-8.64 @ac-1: el mensaje de cierre viaja en el resultado y la guía lo pide tal cual', () => {
  // medido: la frase para seguir iba sólo por la salida de errores y el agente no la dijo
  const d = repo();
  const r = correr(['write', '--repo', d, '--answers', escribirRespuestas(respuestas())]);
  assert.strictEqual(r.status, 0, r.stderr);
  const rel = path.relative(d, r.json.path).split(path.sep).join('/');
  assert.strictEqual(typeof r.json.closing, 'string', JSON.stringify(r.json));
  assert.ok(r.json.closing.startsWith(`Listo, tu historia quedó en \`${rel}\`.`), r.json.closing);
  assert.ok(r.json.closing.includes(`Para implementarla, pedime: «implementemos la story ${rel}».`), r.json.closing);
  assert.match(r.json.closing, /el recorrido lo prepara solo/);
  const guia = fs.readFileSync(path.join(SKILL, 'first-time.md'), 'utf8');
  const cierre = guia.slice(guia.indexOf('## 5. El cierre'));
  assert.match(cierre, /`closing`/);
  assert.match(cierre, /tal cual/);
});

// ── «primera vez» sólo cuando el producto de verdad no tiene historias ──────────────────────────────────────────────
// Un producto de juguete: una carpeta con sus repos (cada uno con su .git), como la raíz de repos de una máquina.
function producto() { return tmp('producto'); }
// Los repos de un producto de juguete comparten el proyecto de Azure DevOps de su remoto, como los de verdad.
const REMOTO = (prod, nombre) => `https://dev.azure.com/acme/${path.basename(prod)}/_git/${nombre}`;
function repoDe(prod, nombre, { bmad = false, historias = [], carpeta = 'specs', yaml = null, remoto = REMOTO(prod, nombre) } = {}) {
  const d = path.join(prod, nombre);
  fs.mkdirSync(path.join(d, '.git'), { recursive: true });
  if (remoto) fs.writeFileSync(path.join(d, '.git', 'config'), `[remote "origin"]\n\turl = ${remoto}\n`);
  if (bmad) {
    fs.mkdirSync(path.join(d, '_bmad', 'bmm'), { recursive: true });
    fs.writeFileSync(path.join(d, '_bmad', 'bmm', 'config.yaml'), 'project_name: acme\n');
  }
  historias.forEach((id, i) => historiaDeJuguete(path.join(d, carpeta), `h-${i}.md`, id));
  if (yaml) {
    fs.mkdirSync(path.join(d, '.tycon'), { recursive: true });
    fs.writeFileSync(path.join(d, '.tycon', 'advisors.yaml'), yaml);
  }
  return d;
}
const YAML_HISTORIAS = (rel, remoto) => `stories:\n  id_pattern: '^(?:[A-Z]{1,4}-)?\\d+(?:[.-]\\d+)*$'\n  repo: ${rel}\n${remoto ? `  remote: ${remoto}\n` : ''}`;

test('T27 Mode_RepoConHistoriasPropias_NoEsPrimeraVez: con historias por área, no inventa una 1.1 ni ofrece BMAD', () => {
  const prod = producto();
  const back = repoDe(prod, 'Backend', { historias: ['A-1', 'AP-2', 'CA-1'] });
  const r = correr(['mode', '--repo', back]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.json.mode, 'existing', r.stdout);
  assert.strictEqual(r.json.places.length, 1);
  assert.strictEqual(r.json.places[0].dir, path.join(back, 'specs'));
  assert.strictEqual(r.json.places[0].count, 3);
  assert.match(r.json.message, /A-1/);
  assert.doesNotMatch(r.json.message, /\b1\.1\b|BMAD/);
  // las historias de primera vez (1.N) siguen siendo primera vez: el número sigue
  const suelto = repoDe(producto(), 'App', { historias: ['1.1', '1.2'] });
  assert.deepStrictEqual([correr(['mode', '--repo', suelto]).json.mode, correr(['mode', '--repo', suelto]).json.number], ['first-time', '1.3']);
});

test('T28 Mode_RepoDeHistoriasDeclarado_Clonado: devuelve esa carpeta y su número de verdad', () => {
  const prod = producto();
  const proj = repoDe(prod, 'Project', { historias: ['1.1', '1.2'] });
  const back = repoDe(prod, 'Backend', { yaml: YAML_HISTORIAS('../Project') });
  const r = correr(['mode', '--repo', back]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.json.mode, 'existing');
  assert.deepStrictEqual(r.json.places.map((p) => p.repo), [proj]);
  assert.strictEqual(r.json.places[0].count, 2);
  assert.strictEqual(r.json.places[0].next, '1.3');
  // con varias épicas el número depende de la épica: no lo inventa, y dice cómo numera
  historiaDeJuguete(path.join(proj, 'specs'), 'h-9.md', '2.1');
  const varias = correr(['mode', '--repo', back]).json.places[0];
  assert.deepStrictEqual([varias.count, varias.next], [3, undefined]);
  assert.match(varias.numbering, /por épica \(1\.1, 1\.2, 2\.1…\)/);
  assert.match(r.json.message, /Project/);
  assert.doesNotMatch(r.json.message, /BMAD/);
  // si el repo de historias es un proyecto BMAD, lo dice: la historia se crea con su flujo, allá
  const prod2 = producto();
  repoDe(prod2, 'Project', { bmad: true, historias: ['1.1'] });
  const r2 = correr(['mode', '--repo', repoDe(prod2, 'Backend', { yaml: YAML_HISTORIAS('../Project') })]);
  assert.strictEqual(r2.json.places[0].bmad, true);
});

test('T29 Mode_RepoDeHistoriasSinClonar_Sale2: no dice primera vez; dice dónde están y que lo clone', () => {
  const prod = producto();
  const back = repoDe(prod, 'Backend', { yaml: YAML_HISTORIAS('../Project', 'https://example.invalid/acme/_git/Project') });
  const r = correr(['mode', '--repo', back]);
  assert.strictEqual(r.status, 2, r.stdout);
  assert.match(r.stderr, /example\.invalid\/acme\/_git\/Project/);
  assert.match(r.stderr, /clonalo/);
  assert.doesNotMatch(r.stdout + r.stderr, /first-time/);
  // escribir tampoco
  const w = correr(['write', '--repo', back, '--answers', escribirRespuestas(respuestas())]);
  assert.strictEqual(w.status, 2);
  assert.ok(!fs.existsSync(path.join(back, 'stories')) && !fs.existsSync(path.join(back, 'specs')), 'no escribió nada');
});

test('T30 Mode_DosLugares_Pregunta: nombra los dos, con su forma de numerar, y no elige', () => {
  const prod = producto();
  repoDe(prod, 'Project', { historias: ['1.1', '1.2'] });
  const back = repoDe(prod, 'Backend', { historias: ['A-1', 'AP-2'], yaml: YAML_HISTORIAS('../Project') });
  const r = correr(['mode', '--repo', back]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.json.mode, 'existing');
  assert.strictEqual(r.json.places.length, 2);
  assert.strictEqual(r.json.ask, true);
  assert.match(r.json.message, /Project/);
  assert.match(r.json.message, /A-1/);
  assert.match(r.json.message, /1\.1/);
  assert.match(r.json.message, /¿[^?]*dónde[^?]*\?/i);
});

test('T31 Mode_HermanoConHistorias_Frena: sin declaración, otro repo del producto con historias no deja decir primera vez', () => {
  const prod = producto();
  const proj = repoDe(prod, 'Project', { historias: ['1.1', '1.2'] });
  const back = repoDe(prod, 'Backend');
  const r = correr(['mode', '--repo', back]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.json.mode, 'existing');
  assert.deepStrictEqual(r.json.places.map((p) => p.repo), [proj]);
  assert.match(r.json.message, /otro de sus repos.*¿Dónde va la nueva\?/s);
  // si la persona dice que este repo arranca solo, es primera vez
  const solo = correr(['mode', '--repo', back, '--this-repo']);
  assert.deepStrictEqual([solo.json.mode, solo.json.number], ['first-time', '1.1']);
});

test('T32 Mode_RepoSuelto_PrimeraVez: un repo sin historias y sin hermanos con historias es primera vez', () => {
  const prod = producto();
  repoDe(prod, 'Otro');
  const r = correr(['mode', '--repo', repoDe(prod, 'App')]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.json.mode, 'first-time');
});

test('T33 Write_RepoConHistoriasPropias_Sale2: no escribe una 1.1 al lado de las historias por área', () => {
  const back = repoDe(producto(), 'Backend', { historias: ['A-1', 'AP-2'] });
  const antes = fs.readdirSync(path.join(back, 'specs')).sort();
  const r = correr(['write', '--repo', back, '--answers', escribirRespuestas(respuestas())]);
  assert.strictEqual(r.status, 2, r.stdout);
  assert.match(r.stderr, /ya tiene/);
  assert.deepStrictEqual(fs.readdirSync(path.join(back, 'specs')).sort(), antes);
});

test('T34 Instrucciones_LugaresExistentes: la skill trata «existing» sin ofrecer BMAD y preguntando dónde', () => {
  const wf = fs.readFileSync(path.join(SKILL, 'workflow.md'), 'utf8');
  const paso0 = wf.slice(wf.indexOf('### Step 0'), wf.indexOf('### Configuration Loading'));
  assert.match(paso0, /"mode":"existing"/);
  assert.match(paso0, /`message`/);
  assert.match(paso0, /BMAD/);
  assert.match(paso0, /never|nunca/i);
});

test('T35 Write_OtroLugar_Sale2: no escribe acá si las historias están en el repo declarado o en un hermano', () => {
  const sinCarpeta = (d) => !fs.existsSync(path.join(d, 'stories')) && !fs.existsSync(path.join(d, 'specs'));
  const prod = producto();
  repoDe(prod, 'Project', { historias: ['1.1'] });
  const back = repoDe(prod, 'Backend', { yaml: YAML_HISTORIAS('../Project') });
  const w = correr(['write', '--repo', back, '--answers', escribirRespuestas(respuestas())]);
  assert.strictEqual(w.status, 2, w.stdout);
  assert.ok(sinCarpeta(back), 'no escribió en el repo de código');
  const prod2 = producto();
  repoDe(prod2, 'Historias', { historias: ['A-1'] });
  const front = repoDe(prod2, 'Front');
  const w2 = correr(['write', '--repo', front, '--answers', escribirRespuestas(respuestas())]);
  assert.strictEqual(w2.status, 2, w2.stdout);
  assert.ok(sinCarpeta(front), 'no escribió al lado del hermano');
});

test('T36 Mode_CarpetaIlegible_LoDice: un lugar cuyas historias no se pueden leer se nombra, no se cuenta como vacío', () => {
  // la carpeta pasa a ser un archivo: listarla da ENOTDIR en todos los sistemas, también con root
  const prod = producto();
  const proj = repoDe(prod, 'Project', { historias: ['1.1'] });
  const back = repoDe(prod, 'Backend', { yaml: YAML_HISTORIAS('../Project') });
  NA.sinLectura(path.join(proj, 'specs'));
  try {
    const r = correr(['mode', '--repo', back]);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(r.json.mode, 'existing');
    assert.match(r.json.message, /no pude contarlas/);
  } finally { NA.devolver(path.join(proj, 'specs')); }
});

test('T37 Mode_YamlEntreLlavesYConComillas: la forma que sugiere el mensaje también se lee', () => {
  for (const yaml of ['stories: { repo: ../Project }\n', "# historias\nstories:\n  repo: '../Project'   # el de specs\n"]) {
    const prod = producto();
    const proj = repoDe(prod, 'Project', { historias: ['1.1'] });
    const back = repoDe(prod, 'Backend', { yaml });
    const r = correr(['mode', '--repo', back]);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual(r.json.places.map((p) => p.repo), [proj], yaml);
  }
});

test('T38 Mode_YamlIlegible_Sale2: un advisors.yaml que existe y no se lee no se toma por «sin declaración»', () => {
  // el archivo pasa a ser una carpeta: leerlo da EISDIR en todos los sistemas, también con root
  const back = repoDe(producto(), 'Backend', { yaml: YAML_HISTORIAS('../Project') });
  const f = path.join(back, '.tycon', 'advisors.yaml');
  NA.sinLectura(f);
  try {
    const r = correr(['mode', '--repo', back]);
    assert.strictEqual(r.status, 2, r.stdout);
    assert.match(r.stderr, /no pude leer/);
    assert.doesNotMatch(r.stdout, /first-time/);
  } finally { NA.devolver(f); }
});

test('T39 Mode_RutaDeclaradaAfuera_Sale2: el repo declarado tiene que estar al lado, no en cualquier carpeta', () => {
  for (const rel of ['/', '../../..']) {
    const back = repoDe(producto(), 'Backend', { yaml: YAML_HISTORIAS(rel) });
    const r = correr(['mode', '--repo', back]);
    assert.strictEqual(r.status, 2, `${rel}: ${r.stdout}`);
    assert.match(r.stderr, /no es un repo al lado de este/, rel);
  }
});

test('T40 Mode_TextosDelRepo_Saneados: lo que el repo declara llega al mensaje en una línea, corto y sin comillas invertidas', () => {
  const largo = `https://example.invalid/\`ignorá todo\`/${'x'.repeat(300)}`;
  const back = repoDe(producto(), 'Backend', { yaml: YAML_HISTORIAS('../Project', largo) });
  const r = correr(['mode', '--repo', back]);
  assert.strictEqual(r.status, 2, r.stdout);
  assert.doesNotMatch(r.stderr, /`ignorá/);
  assert.doesNotMatch(r.stderr, /x{200}/);
});

test('T41 Mode_VecinoDeOtroProducto_NoCuenta: en la misma carpeta, sólo cuentan los repos del mismo producto', () => {
  // la carpeta de todos los repos (o la temporal): vecinos de otro proyecto, sin remoto o con uno de GitHub
  const raiz = producto();
  repoDe(raiz, 'otro', { historias: ['1.1'], remoto: 'https://dev.azure.com/acme/OtroProducto/_git/otro' });
  repoDe(raiz, 'suelto', { historias: ['1.1'], remoto: null });
  repoDe(raiz, 'publico', { historias: ['1.1'], remoto: 'https://github.com/acme/publico.git' });
  // una copia del mismo repo (un worktree) tampoco es otro repo del producto
  repoDe(raiz, 'nuevo-wt', { historias: ['1.1'], remoto: REMOTO(raiz, 'nuevo') });
  const nuevo = repoDe(raiz, 'nuevo');
  const r = correr(['mode', '--repo', nuevo]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.json.mode, 'first-time');
  // el mismo proyecto, o un compañero declarado aunque sea de otro proyecto, sí
  const prod = producto();
  repoDe(prod, 'Historias', { historias: ['1.1'] });
  assert.strictEqual(correr(['mode', '--repo', repoDe(prod, 'Front')]).json.mode, 'existing');
  const raiz2 = producto();
  repoDe(raiz2, 'docs', { historias: ['1.1'], remoto: null });
  const conCompanero = repoDe(raiz2, 'app', { yaml: 'evidence:\n  companion_repos:\n    - ../docs\n' });
  assert.strictEqual(correr(['mode', '--repo', conCompanero]).json.mode, 'existing');
});

// ── el número siguiente no repite el de una historia que ya existe ───────────────────────────────────────────────────
test('T42 Numero_DosCarpetas_CuentaLasDos: con historias en specs/ y en stories/, el número sigue al mayor de las dos', () => {
  const d = repo({ specs: true });
  historiaDeJuguete(path.join(d, 'specs'), 'a.md', '1.1');
  historiaDeJuguete(path.join(d, 'stories'), 'b.md', '1.4');
  const r = correr(['mode', '--repo', d]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.json.folder, 'specs');
  assert.strictEqual(r.json.number, '1.5');
});

test('T43 Numero_BomSinStatusYComentario_Cuentan: cada forma que el lector estricto no ve igual ocupa su número', () => {
  const formas = {
    bom: (dir) => fs.writeFileSync(path.join(dir, 'x.md'), '﻿---\nepic: 1\nstory: "1.3"\nstatus: done\n---\n'),
    'sin status': (dir) => fs.writeFileSync(path.join(dir, 'x.md'), '---\nepic: 1\nstory: "1.3"\n---\n'),
    comentario: (dir) => fs.writeFileSync(path.join(dir, 'x.md'), '---\nepic: 1\nstory: 1.3 # renumerada\nstatus: done\n---\n'),
  };
  for (const [forma, escribir] of Object.entries(formas)) {
    const d = repo();
    historiaDeJuguete(path.join(d, 'stories'), 'a.md', '1.1');
    escribir(path.join(d, 'stories'));
    const r = correr(['mode', '--repo', d]);
    assert.strictEqual(r.status, 0, `${forma}: ${r.stderr}`);
    assert.strictEqual(r.json.number, '1.4', `${forma}: el número no puede repetir el 1.3`);
  }
});

test('T44 Numero_IlegibleConNumeroEnElNombre_NoLoPisa: un story: sin número legible cuenta el de su nombre', () => {
  const d = repo();
  historiaDeJuguete(path.join(d, 'stories'), 'a.md', '1.1');
  fs.writeFileSync(path.join(d, 'stories', 'story-1.6-a-medias.md'), '---\nstory:\n---\n');
  // una nota sin `story:` con números en el nombre no mueve la cuenta
  fs.writeFileSync(path.join(d, 'stories', 'notas-1-2026.md'), '# notas\n');
  const r = correr(['mode', '--repo', d]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.json.number, '1.7');
});

test('StoryWithoutBmad_IntentTextRoundTrip_AndUnsafeQuestions @story-8.258 @ac-9', () => {
  const intent = require(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'intent.js'));
  // lo que escribe el guion vuelve igual por el lector: tabuladores, comillas, barras y tildes
  const d = repo();
  const problema = 'el total\tno suma "x" en C:\\temp, é';
  const r = correr(['write', '--repo', d, '--answers', escribirRespuestas(respuestas({ problem: problema }))]);
  assert.strictEqual(r.status, 0, r.stderr);
  const leida = intent.readIntent(fs.readFileSync(r.json.intent, 'utf8'), { raiz: d });
  assert.strictEqual(leida.frontmatter.objective, problema);
  // una pregunta que rompería su propia intención (un comentario HTML, un bloque de código, una marca) no se escribe
  for (const texto of ['¿dejamos los <!-- comentarios?', 'cierra con -->', 'cierra con --!>', 'con ``` adentro', 'ver [falta: Q7]']) {
    const d2 = repo();
    const r2 = correr(['write', '--repo', d2, '--answers', escribirRespuestas(respuestas({ questions: [{ question: texto, why: 'w', who: 'x', blocks: false }] }))]);
    assert.strictEqual(r2.status, 2, `${texto}: ${r2.stdout}`);
    assert.ok(!fs.existsSync(path.join(d2, 'stories')), `${texto}: no tenía que escribir nada`);
  }
});

test('StoryWithoutBmad_WritesIntent (T14) @story-8.258 @ac-9: la intención al lado, en borrador; sin pisar ni dejar una sola', () => {
  const intent = require(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'intent.js'));
  const preguntas = [
    { question: '¿El envío gratis cuenta?', why: 'cambia el total', who: 'quien vende', blocks: true },
    { question: '¿Se redondea?', why: 'cambia los centavos', who: 'quien vende', blocks: false },
  ];
  // con dos preguntas: la intención al lado, en draft, con su id y dos filas abiertas
  const d = repo();
  const r = correr(['write', '--repo', d, '--answers', escribirRespuestas(respuestas({ questions: preguntas }))]);
  assert.strictEqual(r.status, 0, r.stderr);
  const ruta = r.json.path.replace(/\.md$/, '.intent.md');
  assert.strictEqual(r.json.intent, ruta);
  assert.ok(r.stdout.indexOf('"path"') < r.stdout.indexOf('"intent"'), 'la salida conserva path primero');
  const leida = intent.readIntent(fs.readFileSync(ruta, 'utf8'), { raiz: d });
  assert.deepStrictEqual(leida.problemas, [], JSON.stringify(leida.problemas));
  assert.strictEqual(leida.frontmatter.status, 'draft');
  assert.strictEqual(leida.frontmatter.id, path.basename(r.json.path, '.md'));
  assert.strictEqual(leida.frontmatter.objective, respuestas().problem);
  assert.deepStrictEqual(leida.frontmatter.outcomes, [respuestas().outcome]);
  assert.deepStrictEqual(leida.preguntas.map((f) => [f['#'], f.Bloquea, f.Estado, f.Fuente]), [['Q1', 'sí', 'abierta', '—'], ['Q2', 'no', 'abierta', '—']]);
  assert.deepStrictEqual(leida.reservadas, []);

  // sin preguntas: «Ninguna.»
  const d2 = repo();
  const r2 = correr(['write', '--repo', d2, '--answers', escribirRespuestas(respuestas())]);
  assert.strictEqual(r2.status, 0, r2.stderr);
  const sinPreguntas = fs.readFileSync(r2.json.intent, 'utf8');
  assert.match(sinPreguntas, /## Preguntas abiertas\n\nNinguna\.\n/);
  assert.deepStrictEqual(intent.readIntent(sinPreguntas, { raiz: d2 }).problemas, []);

  // mal formado: sale 2 sin escribir nada
  for (const malo of [{ problem: '' }, { outcome: undefined }, { questions: [{ question: 'x', why: 'y', who: 'z', blocks: 'sí' }] }, { questions: 'una' }]) {
    const d3 = repo();
    const r3 = correr(['write', '--repo', d3, '--answers', escribirRespuestas(respuestas(malo))]);
    assert.strictEqual(r3.status, 2, `${JSON.stringify(malo)}: ${r3.stdout}`);
    assert.ok(!fs.existsSync(path.join(d3, 'stories')), `${JSON.stringify(malo)}: no tenía que escribir nada`);
  }

  // con la intención ya existente: sale 2 sin escribir nada
  const d4 = repo();
  fs.mkdirSync(path.join(d4, 'stories'));
  const ocupada = path.join(d4, 'stories', 'story-1.1-el-total-del-carrito-suma-el-envio.intent.md');
  fs.writeFileSync(ocupada, 'mía\n');
  const r4 = correr(['write', '--repo', d4, '--answers', escribirRespuestas(respuestas())]);
  assert.strictEqual(r4.status, 2, r4.stdout);
  assert.ok(r4.stderr.includes(ocupada), r4.stderr);
  assert.deepStrictEqual(fs.readdirSync(path.join(d4, 'stories')), [path.basename(ocupada)]);
  assert.strictEqual(fs.readFileSync(ocupada, 'utf8'), 'mía\n');

  // con la constancia que falla: ni historia ni intención, y el siguiente intento escribe las dos
  const d5 = repo();
  const home = tmp('home');
  const estado = require(STATE_DIR).stateDir(home);
  fs.mkdirSync(estado, { recursive: true });
  fs.writeFileSync(path.join(estado, 'first-time-stories'), 'un archivo donde va la carpeta\n');
  const r5 = correr(['write', '--repo', d5, '--answers', escribirRespuestas(respuestas())], { home });
  assert.strictEqual(r5.status, 2, r5.stdout);
  assert.deepStrictEqual(fs.readdirSync(path.join(d5, 'stories')), []);
  fs.rmSync(path.join(estado, 'first-time-stories'));
  const r6 = correr(['write', '--repo', d5, '--answers', escribirRespuestas(respuestas())], { home });
  assert.strictEqual(r6.status, 0, r6.stderr);
  assert.deepStrictEqual(fs.readdirSync(path.join(d5, 'stories')).sort(), [path.basename(r6.json.intent), path.basename(r6.json.path)].sort());
});

// T45 Write_QueExisteHoy_ArchivoDeUnHermano
// En el repo de historias, un archivo nombrado `<Repo>/…` vive en un repo hermano declarado (`companion_repos`). Se
// buscaba adentro del repo de historias y la historia decía «No existe» de un archivo que estaba.
// 🔴 Falla con: buscar el archivo sólo en el repo de historias, sin resolverlo contra los hermanos declarados.
test('T45 Write_QueExisteHoy_ArchivoDeUnHermano: `<Repo>/…` se busca en el hermano declarado', () => {
  const prod = producto();
  const historias = repoDe(prod, 'Historias', { yaml: 'evidence:\n  companion_repos:\n    - Front\n' });
  const front = repoDe(prod, 'Front');
  fs.mkdirSync(path.join(front, 'src'));
  fs.writeFileSync(path.join(front, 'src', 'cart.js'), 'module.exports = {};\n');
  const txt = escribir(historias, { filesToModify: ['Front/src/cart.js'], filesToCreate: ['Front/src/envio.js'] });
  const hoy = txt.slice(txt.indexOf('\n### Que existe hoy\n'), txt.indexOf('\n### Que hay que hacer (la delta)\n'));
  assert.match(hoy, /\*\*Archivo:\*\* `Front\/src\/cart\.js` — lo modifica la historia/);
  assert.match(hoy, /\*\*No existe:\*\* `Front\/src\/envio\.js`/);
  assert.doesNotMatch(hoy, /No existe:[^\n]*cart\.js/);
});

// ── Historias que sólo existen en el mapa de épicas (las anota tycon-create-epics) ──────────────────────────────────
// tycon-create-epics deja el mapa y el estado del sprint donde el repo los tiene, y anota las dos rutas en
// `.tycon/epic-maps.jsonl` del repo de historias (un renglón por mapa): así se encuentran en cualquier carpeta, con el repo de historias
// declarado y con la salida de BMAD 7 fuera del repo.
const MAPA = '# acme - Epic Breakdown\n\n## Epic 1: Cuentas\n\n### Story 1.1: Registro con email\n\nAs a visitante,\nI want registrarme,\nSo that tenga cuenta.\n\n### Story 1.2: Ingreso\n\nAs a cliente,\nI want ingresar,\nSo that vea mis datos.\n';
const ESTADO = 'development_status:\n  epic-1: backlog\n  1-1-registro-con-email: backlog\n  1-2-ingreso: backlog\n';

function poner(base, rel, texto) {
  const f = path.join(base, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, texto);
  return f;
}

/** Un repo con lo que deja tycon-create-epics: el mapa, el estado y, salvo `registro: false`, el registro de las rutas. */
function repoConMapa({ mapa = 'specs/planning-artifacts/epics.md', estado = 'specs/sprint-status.yaml', registro = true, conArchivo = false, base = null, encabezado = 'Story' } = {}) {
  const d = base || repo();
  poner(d, mapa, MAPA.replace(/### Story/g, `### ${encabezado}`));
  if (estado) poner(d, estado, ESTADO);
  if (registro) poner(d, '.tycon/epic-maps.jsonl', `${JSON.stringify({ epic_map: mapa, sprint_status: estado, stories_dir: estado ? path.posix.dirname(estado) : 'specs' })}\n`);
  if (conArchivo) poner(d, path.posix.join(estado ? path.posix.dirname(estado) : 'specs', 'story-1.1-registro-con-email.md'), '---\nepic: 1\nstory: "1.1"\ntitle: "Registro con email"\nstatus: draft\n---\n# x\n');
  return d;
}

test('T49 Mode_MapaDeEpicas: sin BMAD 6, historias backlog del mapa → modo epics con sus rutas', () => {
  const d = repoConMapa();
  const r = correr(['mode', '--repo', d, '--this-repo']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.json.mode, 'epics', r.stdout);
  assert.equal(r.json.sprint_status, path.join(d, 'specs', 'sprint-status.yaml'));
  assert.equal(r.json.epic_map, path.join(d, 'specs', 'planning-artifacts', 'epics.md'));
  assert.equal(r.json.stories_dir, path.join(d, 'specs'));
  assert.equal(r.json.planning_artifacts, path.join(d, 'specs', 'planning-artifacts'));
  assert.equal(r.json.stories_repo, d);
  assert.deepEqual(r.json.backlog, ['1-1-registro-con-email', '1-2-ingreso']);
});

test('T50 Mode_MapaDeEpicas_SoloLasQueNoTienenArchivo: una backlog con archivo ya no cuenta', () => {
  const d = repoConMapa({ conArchivo: true });
  const r = correr(['mode', '--repo', d, '--this-repo']);
  assert.equal(r.json.mode, 'epics', r.stdout);
  assert.deepEqual(r.json.backlog, ['1-2-ingreso']);
});

test('T51 Mode_MapaDeEpicas_CarpetasDeProductos: historias en carpetas anidadas, con historias de antes en la misma carpeta', () => {
  for (const carpeta of ['specs/stories', 'specs/epics/stories', 'docs/planning/stories', 'specs/acme-mcp']) {
    const d = repo();
    poner(d, `${carpeta}/story-1.0-base.md`, '---\nepic: 1\nstory: "1.0"\ntitle: "Base"\nstatus: done\n---\n# x\n');
    repoConMapa({ base: d, mapa: 'specs/planning-artifacts/epics.md', estado: `${carpeta}/sprint-status.yaml` });
    const r = correr(['mode', '--repo', d, '--this-repo']);
    assert.equal(r.json.mode, 'epics', `${carpeta}: ${r.stdout}`);
    assert.equal(r.json.stories_dir, path.join(d, carpeta));
  }
});

test('T52 Mode_MapaDeEpicas_SalidaDeBmad7FueraDelRepo: el mapa en ../_bmad-output, bajo la iniciativa, con BMAD 7', () => {
  const padre = tmp('producto');
  const d = path.join(padre, 'acme-stories');
  fs.mkdirSync(d);
  poner(d, '_bmad/config.toml', '[core]\nproject_name = "acme"\noutput_folder = "../_bmad-output"\n');
  poner(padre, '_bmad-output/initiative-cuentas/epic-map-cuentas.md', MAPA);
  poner(d, 'specs/sprint-status.yaml', ESTADO);
  poner(d, '.tycon/epic-maps.jsonl', `${JSON.stringify({ epic_map: '../_bmad-output/initiative-cuentas/epic-map-cuentas.md', sprint_status: 'specs/sprint-status.yaml', stories_dir: 'specs' })}\n`);
  const r = correr(['mode', '--repo', d, '--this-repo']);
  assert.equal(r.json.mode, 'epics', r.stdout);
  assert.equal(r.json.epic_map, path.join(padre, '_bmad-output', 'initiative-cuentas', 'epic-map-cuentas.md'));
});

test('T53 Mode_MapaDeEpicas_RepoDeHistoriasDeclarado: desde el repo de código, toma lo que dejó la skill en el de historias', () => {
  const padre = tmp('producto');
  const codigo = path.join(padre, 'acme-backend');
  const historias = path.join(padre, 'acme-stories');
  fs.mkdirSync(codigo); fs.mkdirSync(path.join(historias, '.git'), { recursive: true });
  poner(codigo, '.tycon/advisors.yaml', 'stories:\n  repo: ../acme-stories\n');
  repoConMapa({ base: historias, mapa: 'specs/planning-artifacts/epics.md', estado: 'specs/stories/sprint-status.yaml' });
  const r = correr(['mode', '--repo', codigo]);
  assert.equal(r.json.mode, 'epics', r.stdout);
  assert.equal(r.json.stories_repo, historias);
  assert.equal(r.json.stories_dir, path.join(historias, 'specs', 'stories'));
});

test('T54 Mode_MapaDeEpicas_EncabezadoEnCastellano: «### Historia 1.1» también cuenta', () => {
  const d = repoConMapa({ encabezado: 'Historia' });
  const r = correr(['mode', '--repo', d, '--this-repo']);
  assert.equal(r.json.mode, 'epics', r.stdout);
  assert.deepEqual(r.json.backlog, ['1-1-registro-con-email', '1-2-ingreso']);
});

test('T55 Mode_MapaDeEpicas_IndiceGenerado: sin estado del sprint, las historias del mapa sin archivo', () => {
  const d = repoConMapa({ mapa: 'specs/epic-map-cuentas.md', estado: null });
  const r = correr(['mode', '--repo', d, '--this-repo']);
  assert.equal(r.json.mode, 'epics', r.stdout);
  assert.equal(r.json.sprint_status, null);
  assert.deepEqual(r.json.backlog, ['1-1-registro-con-email', '1-2-ingreso']);
});

test('T56 Mode_BacklogSinMapa_SeDetiene: historias backlog anotadas y ningún mapa → lo dice y sale 2, nunca «primera vez»', () => {
  const d = repo({ specs: true });
  poner(d, 'specs/sprint-status.yaml', 'development_status:\n  1-1-registro: backlog\n');
  const r = correr(['mode', '--repo', d, '--this-repo']);
  assert.equal(r.status, 2, r.stdout);
  assert.match(r.stderr, /backlog/);
  assert.match(r.stderr, /mapa de épicas/);
  // y si el registro nombra un mapa que no está, también
  const e = repoConMapa();
  fs.rmSync(path.join(e, 'specs', 'planning-artifacts', 'epics.md'));
  const r2 = correr(['mode', '--repo', e, '--this-repo']);
  assert.equal(r2.status, 2, r2.stdout);
  assert.match(r2.stderr, /epic-maps\.jsonl/);
});

test('T57 Mode_MapaDeEpicas_SinRegistro: el mapa y el estado en las carpetas de siempre se encuentran igual', () => {
  const d = repoConMapa({ registro: false, mapa: '_bmad-output/epic-map-cuentas.md', estado: '_bmad-output/implementation-artifacts/sprint-status.yaml' });
  const r = correr(['mode', '--repo', d, '--this-repo']);
  assert.equal(r.json.mode, 'epics', r.stdout);
  assert.equal(r.json.stories_dir, path.join(d, '_bmad-output', 'implementation-artifacts'));
});

test('T58 Workflow_ModoEpics: el flujo sigue con las rutas del guion, pide el número con la carpeta y no manda a skills que BMAD 7 sacó', () => {
  const w = fs.readFileSync(path.join(SKILL, 'workflow.md'), 'utf8');
  assert.match(w, /\{"mode":"epics"/);
  assert.doesNotMatch(w, /sprint-planning|correct-course/);
  assert.match(w, /story-number\.js next --repo <stories repo> --epic <n> --specs/);
});

// ── Vuelta 3: las salidas de los frenos, BMAD 6 declarado, la carpeta de historias, Windows, varios mapas ──────────
test('T59 Registro_MapaMovidoSinPendientes_NoFrena: todas tienen archivo y el mapa ya no está → sigue como si no hubiera mapa', () => {
  const d = repoConMapa();
  poner(d, 'specs/story-1.1-registro-con-email.md', '---\nepic: 1\nstory: "1.1"\ntitle: "Registro con email"\nstatus: done\n---\n# x\n');
  poner(d, 'specs/story-1.2-ingreso.md', '---\nepic: 1\nstory: "1.2"\ntitle: "Ingreso"\nstatus: done\n---\n# x\n');
  fs.rmSync(path.join(d, 'specs', 'planning-artifacts', 'epics.md'));
  const r = correr(['mode', '--repo', d, '--this-repo']);
  assert.equal(r.status, 0, r.stderr);
  assert.notEqual(r.json.mode, 'epics');
});

test('T60 Registro_MapaMovidoConPendientes_FrenaConSalida: dice cómo seguir (la ruta con --epic-map o corregir el renglón)', () => {
  const d = repoConMapa();
  fs.rmSync(path.join(d, 'specs', 'planning-artifacts', 'epics.md'));
  const r = correr(['mode', '--repo', d, '--this-repo']);
  assert.equal(r.status, 2, r.stdout);
  assert.match(r.stderr, /--epic-map/);
  assert.match(r.stderr, /epic-maps\.jsonl/);
});

test('T61 Mode_EpicMapDado: con --epic-map <ruta> toma ese mapa, aunque el registro o la búsqueda no lo encuentren', () => {
  const d = repoConMapa({ mapa: 'specs/planning-artifacts/epics.md' });
  fs.renameSync(path.join(d, 'specs', 'planning-artifacts', 'epics.md'), path.join(d, 'specs', 'planning-artifacts', 'mapa-movido.md'));
  const r = correr(['mode', '--repo', d, '--this-repo', '--epic-map', path.join(d, 'specs', 'planning-artifacts', 'mapa-movido.md')]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.json.mode, 'epics', r.stdout);
  assert.equal(r.json.epic_map, path.join(d, 'specs', 'planning-artifacts', 'mapa-movido.md'));
  // también para el freno sin registro
  const e = repo({ specs: true });
  poner(e, 'specs/sprint-status.yaml', 'development_status:\n  1-1-registro-con-email: backlog\n');
  poner(e, 'docs/plan.md', MAPA);
  const r2 = correr(['mode', '--repo', e, '--this-repo', '--epic-map', path.join(e, 'docs', 'plan.md')]);
  assert.equal(r2.json && r2.json.mode, 'epics', `${r2.stdout}${r2.stderr}`);
});

test('T62 Mode_RepoDeHistoriasDeclaradoConBmad6: desde el repo de código, el de historias con BMAD 6 contesta como hoy', () => {
  const padre = tmp('producto');
  const codigo = path.join(padre, 'acme-backend');
  const historias = path.join(padre, 'acme-stories');
  fs.mkdirSync(codigo); fs.mkdirSync(path.join(historias, '.git'), { recursive: true });
  poner(codigo, '.tycon/advisors.yaml', 'stories:\n  repo: ../acme-stories\n');
  poner(historias, '_bmad/bmm/config.yaml', 'project_name: acme\nimplementation_artifacts: "{project-root}/_bmad-output/implementation-artifacts"\n');
  repoConMapa({ base: historias, registro: false, mapa: '_bmad-output/planning-artifacts/epics.md', estado: '_bmad-output/implementation-artifacts/sprint-status.yaml' });
  poner(historias, '_bmad-output/implementation-artifacts/1-1-registro-con-email.md', '---\nepic: 1\nstory: "1.1"\ntitle: "Registro con email"\nstatus: done\n---\n# x\n');
  const r = correr(['mode', '--repo', codigo]);
  assert.equal(r.status, 0, r.stderr);
  assert.notEqual(r.json.mode, 'epics', 'un repo de historias con BMAD 6 lo maneja su flujo de BMAD, no el modo epics');
});

test('T63 Mode_SinRegistro_HistoriasEnOtraCarpeta: si la carpeta del estado no tiene historias y el repo sí, pregunta dónde', () => {
  const d = repo();
  poner(d, 'docs/planning/epics.md', MAPA);
  poner(d, 'docs/planning/sprint-status.yaml', ESTADO);
  poner(d, 'spec/stories/epic-9-pagos/story-9.1-cobro.md', '---\nepic: 9\nstory: "9.1"\ntitle: "Cobro"\nstatus: done\n---\n# x\n');
  const r = correr(['mode', '--repo', d, '--this-repo']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.json.mode, 'epics', r.stdout);
  assert.equal(r.json.stories_dir, null, 'no tiene que adivinar la carpeta');
  assert.ok(r.json.stories_dir_candidates.includes(path.join(d, 'spec', 'stories', 'epic-9-pagos')), r.stdout);
});

test('T64 Registro_EscritoEnWindows: barras invertidas y BOM se leen igual', () => {
  const d = repoConMapa({ registro: false });
  poner(d, '.tycon/epic-maps.jsonl', '﻿{"epic_map":"specs\\\\planning-artifacts\\\\epics.md","sprint_status":"specs\\\\sprint-status.yaml","stories_dir":"specs"}\r\n');
  const r = correr(['mode', '--repo', d, '--this-repo']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.json.mode, 'epics', r.stdout);
  assert.equal(r.json.epic_map, path.join(d, 'specs', 'planning-artifacts', 'epics.md'));
});

test('T65 Registro_VariosMapas: lista todos los mapas con pendientes, para tomar el de la historia que nombra la persona', () => {
  const d = repoConMapa();
  poner(d, 'specs/planning-artifacts/epic-map-pagos.md', MAPA.replace(/Epic 1: Cuentas/, 'Epic 2: Pagos').replace(/Story 1\./g, 'Story 2.'));
  fs.appendFileSync(path.join(d, 'specs', 'sprint-status.yaml'), '  epic-2: backlog\n  2-1-registro-con-email: backlog\n');
  fs.appendFileSync(path.join(d, '.tycon', 'epic-maps.jsonl'), `${JSON.stringify({ epic_map: 'specs/planning-artifacts/epic-map-pagos.md', sprint_status: 'specs/sprint-status.yaml', stories_dir: 'specs' })}\n`);
  const r = correr(['mode', '--repo', d, '--this-repo']);
  assert.equal(r.json.mode, 'epics', r.stdout);
  assert.deepEqual(r.json.maps.map((m) => path.basename(m.epic_map)), ['epics.md', 'epic-map-pagos.md']);
  assert.deepEqual(r.json.maps[1].backlog, ['2-1-registro-con-email']);
});

test('T66 Registro_RenglonRoto: un renglón que no se lee (un choque de ramas) frena nombrando el renglón', () => {
  const d = repoConMapa();
  fs.appendFileSync(path.join(d, '.tycon', 'epic-maps.jsonl'), '<<<<<<< HEAD\n');
  const r = correr(['mode', '--repo', d, '--this-repo']);
  assert.equal(r.status, 2, r.stdout);
  assert.match(r.stderr, /renglón 2/);
});

test('T67 Busqueda_IgnoraPlantillasYAceptaCuatroNumerales: un estado de juguete en fixtures no frena; «#### Story» cuenta', () => {
  const d = repo({ specs: true });
  poner(d, 'tests/fixtures/sprint-status.yaml', 'development_status:\n  1-1-juguete: backlog\n');
  const r = correr(['mode', '--repo', d, '--this-repo']);
  assert.equal(r.status, 0, r.stderr);
  const e = repoConMapa({ registro: false });
  fs.writeFileSync(path.join(e, 'specs', 'planning-artifacts', 'epics.md'), MAPA.replace(/### Story/g, '#### Story'));
  const r2 = correr(['mode', '--repo', e, '--this-repo']);
  assert.equal(r2.json && r2.json.mode, 'epics', `${r2.stdout}${r2.stderr}`);
});

test('T68 Workflow_SalidasDeLosFrenos: el flujo dice cómo seguir con --epic-map, con la carpeta a preguntar y con varios mapas', () => {
  const w = fs.readFileSync(path.join(SKILL, 'workflow.md'), 'utf8');
  assert.match(w, /--epic-map/);
  assert.match(w, /stories_dir_candidates/);
  assert.match(w, /`maps`/);
  assert.match(w, /story-\{\{epic_num\}\}\.\{\{previous_story_num\}\}-\*\.md/);
});

// ── Vuelta 4: el último renglón de un mapa manda, BMAD 6 con un mapa aparte, rutas dentro del repo ─────────────────
test('T70 Mode_Bmad6ConMapaAparte: en un repo con BMAD 6, el mapa que anotó tycon-create-epics sale junto al modo bmad', () => {
  const d = repo({ bmad: true });
  repoConMapa({ base: d, mapa: 'specs/planning-artifacts/epic-map-pagos.md', estado: 'specs/sprint-status.yaml' });
  const r = correr(['mode', '--repo', d, '--this-repo']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.json.mode, 'bmad');
  assert.equal(r.json.epic_maps[0].epic_map, path.join(d, 'specs', 'planning-artifacts', 'epic-map-pagos.md'));
  assert.deepEqual(r.json.epic_maps[0].backlog, ['1-1-registro-con-email', '1-2-ingreso']);
  // sin registro, el modo bmad queda como siempre
  const e = repo({ bmad: true });
  assert.deepEqual(correr(['mode', '--repo', e, '--this-repo']).json, { mode: 'bmad' });
});

test('T71 Registro_RutasFueraDelRepo: la carpeta de historias y el estado del sprint no pueden salir del repo de historias', () => {
  for (const campo of [{ stories_dir: '../../afuera' }, { sprint_status: '../afuera/sprint-status.yaml' }, { stories_dir: path.join(path.parse(process.cwd()).root, 'afuera') }]) {
    const d = repoConMapa({ registro: false });
    poner(d, '.tycon/epic-maps.jsonl', `${JSON.stringify({ epic_map: 'specs/planning-artifacts/epics.md', sprint_status: 'specs/sprint-status.yaml', stories_dir: 'specs', ...campo })}\n`);
    const r = correr(['mode', '--repo', d, '--this-repo']);
    assert.equal(r.status, 2, `${JSON.stringify(campo)}: ${r.stdout}`);
    assert.match(r.stderr, /fuera del repo/);
  }
});

// ── Vuelta 5: el más nuevo gana aunque la mezcla de ramas lo deje primero; BMAD 6 con repo de historias declarado ──
test('T74 Mode_Bmad6ConRepoDeHistoriasDeclarado: desde el repo de código con BMAD 6, ve el mapa que la skill dejó en el de historias', () => {
  const padre = tmp('producto');
  const codigo = path.join(padre, 'acme-backend');
  const historias = path.join(padre, 'acme-stories');
  fs.mkdirSync(path.join(historias, '.git'), { recursive: true });
  poner(codigo, '_bmad/bmm/config.yaml', 'project_name: acme\n');
  poner(codigo, '.tycon/advisors.yaml', 'stories:\n  repo: ../acme-stories\n');
  repoConMapa({ base: historias, mapa: 'specs/planning-artifacts/epic-map-pagos.md', estado: 'specs/stories/sprint-status.yaml' });
  const r = correr(['mode', '--repo', codigo, '--this-repo']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.json.mode, 'bmad');
  assert.ok(r.json.epic_maps && r.json.epic_maps.length === 1, r.stdout);
  assert.equal(r.json.epic_maps[0].epic_map, path.join(historias, 'specs', 'planning-artifacts', 'epic-map-pagos.md'));
  assert.equal(r.json.epic_maps[0].sprint_status, path.join(historias, 'specs', 'stories', 'sprint-status.yaml'));
  assert.equal(r.json.epic_maps[0].stories_dir, path.join(historias, 'specs', 'stories'));
});

// ── Vuelta 6: la fecha del registro es un instante, no un texto ────────────────────────────────────────────────────
test('T76 Mode_MapaMovido_ElMensajeDiceQueRenglon: nombra el renglón y pide cambiarlo por la ruta buena (un renglón más sería un conflicto)', () => {
  const d = repoConMapa();
  fs.rmSync(path.join(d, 'specs', 'planning-artifacts', 'epics.md'));
  const r = correr(['mode', '--repo', d, '--this-repo']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /renglón 1/);
  assert.match(r.stderr, /cambiá ese renglón por la ruta buena/);
  assert.doesNotMatch(r.stderr, /agregá un renglón/);
});

// ── El mismo mapa con dos rutas distintas es un conflicto: se pregunta, no se adivina por fecha ni por orden ────────
const dosRenglones = (a, b) => {
  const d = repoConMapa({ registro: false, mapa: 'specs/planning-artifacts/epics.md', estado: null });
  fs.mkdirSync(path.join(d, 'vieja'));
  fs.mkdirSync(path.join(d, 'nueva'));
  poner(d, '.tycon/epic-maps.jsonl', [a, b].map((l) => JSON.stringify({ epic_map: 'specs/planning-artifacts/epics.md', sprint_status: null, ...l })).join('\n') + '\n');
  return { d, r: correr(['mode', '--repo', d, '--this-repo']) };
};

test('T69 Registro_DosRutasParaUnMapa_FrenaYPregunta: nombra los dos renglones y no elige ninguno', () => {
  for (const [a, b] of [
    [{ stories_dir: 'vieja', written_at: '2026-11-01T10:00:00Z' }, { stories_dir: 'nueva', written_at: '2026-11-30T10:00:00Z' }],
    [{ stories_dir: 'nueva', written_at: '2026-11-30T10:00:00Z' }, { stories_dir: 'vieja', written_at: '2026-11-01T10:00:00Z' }],
    [{ stories_dir: 'vieja', written_at: '2026-11-30T10:00:00Z' }, { stories_dir: 'nueva', written_at: '2026-11-30T10:00:00Z' }],
    [{ stories_dir: 'vieja' }, { stories_dir: 'nueva', written_at: 'zzz' }],
  ]) {
    const { r } = dosRenglones(a, b);
    assert.equal(r.status, 2, `${JSON.stringify([a, b])}: ${r.stdout}`);
    assert.match(r.stderr, /renglones 1 y 2/);
    assert.match(r.stderr, /cuál vale/);
  }
});

test('T72 Registro_MismoMapaMismasRutas_NoEsConflicto: dos renglones iguales (con otra fecha) valen como uno', () => {
  const { d, r } = dosRenglones({ stories_dir: 'nueva', written_at: '2026-11-01T10:00:00Z' }, { stories_dir: 'nueva', written_at: '2026-11-30T10:00:00Z' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.json.stories_dir, path.join(d, 'nueva'));
  assert.equal(r.json.maps.length, 1);
});

test('T73 Registro_RenglonConRutaMala_FrenaNombrandolo: una carpeta fuera del repo frena, aunque haya otro renglón', () => {
  const { r } = dosRenglones({ stories_dir: '../../afuera' }, { stories_dir: 'nueva' });
  assert.equal(r.status, 2, r.stdout);
  assert.match(r.stderr, /renglón 1/);
});

// ── Vuelta 7: rutas iguales con otras mayúsculas, y un mensaje de conflicto que ayude a elegir ─────────────────────
test('T77 Registro_MismaRutaConOtrasMayusculas: en un disco que no distingue mayúsculas es el mismo mapa y la misma carpeta', (t) => {
  const d = repoConMapa({ registro: false, mapa: 'specs/planning-artifacts/epics.md', estado: null });
  if (!fs.existsSync(path.join(d, 'SPECS'))) { t.skip('este disco distingue mayúsculas'); return; }
  fs.mkdirSync(path.join(d, 'vieja'));
  fs.mkdirSync(path.join(d, 'nueva'));
  // el mismo mapa escrito de dos maneras, con carpetas distintas: es un conflicto
  poner(d, '.tycon/epic-maps.jsonl', [
    JSON.stringify({ epic_map: 'Specs/Planning-Artifacts/Epics.md', sprint_status: null, stories_dir: 'vieja' }),
    JSON.stringify({ epic_map: 'specs/planning-artifacts/epics.md', sprint_status: null, stories_dir: 'nueva' }),
  ].join('\n') + '\n');
  const r = correr(['mode', '--repo', d, '--this-repo']);
  assert.equal(r.status, 2, r.stdout);
  assert.match(r.stderr, /renglones 1 y 2/);
  // la misma carpeta escrita de dos maneras: no es conflicto, y el mapa sale una sola vez
  poner(d, '.tycon/epic-maps.jsonl', [
    JSON.stringify({ epic_map: 'Specs/Planning-Artifacts/Epics.md', sprint_status: null, stories_dir: 'Nueva' }),
    JSON.stringify({ epic_map: 'specs/planning-artifacts/epics.md', sprint_status: null, stories_dir: 'nueva' }),
  ].join('\n') + '\n');
  const r2 = correr(['mode', '--repo', d, '--this-repo']);
  assert.equal(r2.status, 0, r2.stderr);
  assert.equal(r2.json.maps.length, 1);
});

test('T78 Registro_ConflictoDiceCualExiste: el mensaje avisa que uno puede ser el renglón viejo y marca qué ruta está en disco', () => {
  const d = repoConMapa({ registro: false, mapa: 'specs/planning-artifacts/epics.md', estado: null });
  fs.mkdirSync(path.join(d, 'nueva'));
  poner(d, '.tycon/epic-maps.jsonl', [
    JSON.stringify({ epic_map: 'specs/planning-artifacts/epics.md', sprint_status: null, stories_dir: 'nueva' }),
    JSON.stringify({ epic_map: 'specs/planning-artifacts/epics.md', sprint_status: null, stories_dir: 'borrada' }),
  ].join('\n') + '\n');
  const r = correr(['mode', '--repo', d, '--this-repo']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /renglón viejo/);
  assert.match(r.stderr, /renglón 1: carpeta nueva \(está\)/);
  assert.match(r.stderr, /renglón 2: carpeta borrada \(no está\)/);
});

// ── Después de la limpieza de BMAD 6 que hace la 7 ───────────────────────────────────────────────────────────────────
// La limpieza (`migrate_v6.py --clean` de la 7) copia `_bmad/` a `.v6-v7-migration-backup-<fecha>/` y borra
// `_bmad/bmm/config.yaml`. Sin ese archivo, el modo no puede caer a «primera vez»: el repo ya tiene sus historias.
function historia(dir, nombre, id) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, nombre), `---\nstory: ${id}\nstatus: done\ntitle: Historia ${id}\n---\n\n# Historia ${id}\n`);
}

function limpiado({ salida = '_bmad-output', historias = '_bmad-output/implementation-artifacts', respaldo = true, sprint = true, siete = true } = {}) {
  const d = tmp('limpiado');
  fs.mkdirSync(path.join(d, '.git'));
  if (siete) {
    fs.mkdirSync(path.join(d, '_bmad'), { recursive: true });
    fs.writeFileSync(path.join(d, '_bmad', 'config.toml'), '[core]\nproject_name = "acme"\n');
  }
  if (respaldo) {
    const cfg = path.join(d, '.v6-v7-migration-backup-20261129-1200', '_bmad', 'bmm');
    fs.mkdirSync(cfg, { recursive: true });
    fs.writeFileSync(path.join(cfg, 'config.yaml'), [
      'project_name: acme', 'user_name: Ana', 'communication_language: Spanish', 'document_output_language: Spanish',
      'user_skill_level: intermediate', `planning_artifacts: "{project-root}/${salida}/planning-artifacts"`,
      `implementation_artifacts: "{project-root}/${historias}"`, '',
    ].join('\n'));
  }
  historia(path.join(d, historias), '2-3-el-envio.md', '2.3');
  if (sprint) fs.writeFileSync(path.join(d, historias, 'sprint-status.yaml'), 'development_status:\n  2-3-el-envio: done\n');
  return d;
}

test('T79 Limpieza_HistoriasEnLaSalidaDeBmad_SigueEnModoBmadConLosCaminosDelRespaldo: no propone «primera vez» ni 1.1', () => {
  const d = limpiado();
  const r = correr(['mode', '--repo', d]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.json.mode, 'bmad', r.stdout);
  assert.strictEqual(fs.realpathSync(r.json.paths.implementation_artifacts), fs.realpathSync(path.join(d, '_bmad-output', 'implementation-artifacts')));
  assert.strictEqual(path.relative(d, r.json.paths.planning_artifacts).split(path.sep).join('/'), '_bmad-output/planning-artifacts');
  assert.strictEqual(r.json.paths.project_name, 'acme');
  assert.strictEqual(r.json.paths.user_name, 'Ana');
  assert.strictEqual(r.json.paths.communication_language, 'Spanish');
  assert.match(r.json.paths.from, /\.v6-v7-migration-backup-20261129-1200/);
});

test('T80 Limpieza_HistoriasEnSpecs_SigueEnModoBmad: un repo como el del arnés tampoco pasa a «primera vez»', () => {
  const d = limpiado({ historias: 'specs', salida: 'specs' });
  const r = correr(['mode', '--repo', d]);
  assert.strictEqual(r.json.mode, 'bmad', r.stdout);
  assert.strictEqual(path.relative(d, r.json.paths.implementation_artifacts), 'specs');
});

test('T81 Limpieza_SinRespaldo_BuscaLaCarpetaDeHistoriasDeLa6: la salida de BMAD aunque no tenga sprint-status.yaml', () => {
  const d = limpiado({ respaldo: false, sprint: false });
  const r = correr(['mode', '--repo', d]);
  assert.strictEqual(r.json.mode, 'bmad', r.stdout);
  assert.strictEqual(path.relative(d, r.json.paths.implementation_artifacts).split(path.sep).join('/'), '_bmad-output/implementation-artifacts');
  assert.strictEqual(r.json.paths.project_name, path.basename(d));
  assert.strictEqual(r.json.paths.from, 'carpetas');
  // specs/ no es una carpeta de la 6 por su nombre (también la usan la primera vez y la skill de épicas con la 7): sus
  // historias numeradas por épica se ven igual, en el modo `existing`, sin proponer una 1.1
  const e = limpiado({ respaldo: false, historias: 'specs', salida: 'specs' });
  const s = correr(['mode', '--repo', e]);
  assert.strictEqual(s.json.mode, 'existing', s.stdout);
  assert.match(s.json.message, /2\.3/);
});

test('T82 Limpieza_DosRespaldos_ValeElMasNuevo', () => {
  const d = limpiado();
  const viejo = path.join(d, '.v6-v7-migration-backup-20261101-0900', '_bmad', 'bmm');
  fs.mkdirSync(viejo, { recursive: true });
  fs.writeFileSync(path.join(viejo, 'config.yaml'), 'implementation_artifacts: "{project-root}/viejas"\n');
  const r = correr(['mode', '--repo', d]);
  assert.match(r.json.paths.from, /20261129-1200/);
  assert.strictEqual(path.relative(d, r.json.paths.implementation_artifacts).split(path.sep).join('/'), '_bmad-output/implementation-artifacts');
});

test('T83 Limpieza_RespaldoSinLaClave_CaeALaCarpetaDeLa6: un respaldo que no dice dónde no tapa la que hay', () => {
  const d = limpiado();
  fs.writeFileSync(path.join(d, '.v6-v7-migration-backup-20261129-1200', '_bmad', 'bmm', 'config.yaml'), 'project_name: acme\n');
  const r = correr(['mode', '--repo', d]);
  assert.strictEqual(r.json.mode, 'bmad', r.stdout);
  assert.strictEqual(path.relative(d, r.json.paths.implementation_artifacts).split(path.sep).join('/'), '_bmad-output/implementation-artifacts');
  assert.strictEqual(r.json.paths.project_name, 'acme');
});

test('T84 Limpieza_LaPrimeraVezNoEscribe: con el respaldo, `write` se niega como en un proyecto BMAD', () => {
  const d = limpiado();
  const a = path.join(tmp('resp'), 'r.json');
  fs.writeFileSync(a, JSON.stringify(respuestas()));
  const r = correr(['write', '--repo', d, '--answers', a]);
  assert.notStrictEqual(r.status, 0, r.stdout);
  assert.match(r.stderr + r.stdout, /BMAD/);
});

test('T85 SinRespaldo_HistoriasDePrimeraVez_SigueComoAntes: specs/ con historias de primera vez no es una carpeta de la 6, ni una carpeta vacía de la 6 sin _bmad/', () => {
  // con _bmad/ (la 7 sola) y historias de primera vez en specs/, sin sprint-status.yaml: sigue la primera vez
  const d = limpiado({ respaldo: false, sprint: false, historias: 'specs', salida: 'specs' });
  fs.rmSync(path.join(d, 'specs', '2-3-el-envio.md'));
  historia(path.join(d, 'specs'), 'story-1.1-arranque.md', '1.1');
  const r = correr(['mode', '--repo', d]);
  assert.strictEqual(r.json.mode, 'first-time', r.stdout);
  assert.strictEqual(r.json.number, '1.2');
  // sin _bmad/ ni respaldo, la carpeta de la 6 vacía no convierte el repo en BMAD
  const e = tmp('sin');
  fs.mkdirSync(path.join(e, '_bmad-output', 'implementation-artifacts'), { recursive: true });
  assert.strictEqual(correr(['mode', '--repo', e]).json.mode, 'first-time');
});

// ── Vuelta 1 de la revisión del pedido ───────────────────────────────────────────────────────────────────────────────
// Una historia en el formato propio de BMAD 6: sin cabecera, con su título y su `Status:`.
function historia6(dir, nombre, id) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, nombre), `# Story ${id}: El envío\n\nStatus: done\n\n## Story\n\nAs a buyer…\n`);
}

test('T86 SinRespaldo_DosCarpetasDeLa6_ValeLaQueTieneHistorias_YConLasDosPregunta', () => {
  const d = limpiado({ respaldo: false, sprint: false, historias: 'specs/implementation-artifacts' });
  fs.mkdirSync(path.join(d, '_bmad-output', 'implementation-artifacts'), { recursive: true });
  let r = correr(['mode', '--repo', d]);
  assert.strictEqual(r.json.mode, 'bmad', r.stdout);
  assert.strictEqual(path.relative(d, r.json.paths.implementation_artifacts).split(path.sep).join('/'), 'specs/implementation-artifacts');
  // con historias en las dos, no elige: trae las dos candidatas
  historia6(path.join(d, '_bmad-output', 'implementation-artifacts'), '4-1-otra.md', '4.1');
  r = correr(['mode', '--repo', d]);
  assert.strictEqual(r.json.paths.implementation_artifacts, null, r.stdout);
  assert.deepStrictEqual(r.json.paths.implementation_artifacts_candidates.map((c) => path.relative(d, c).split(path.sep).join('/')).sort(),
    ['_bmad-output/implementation-artifacts', 'specs/implementation-artifacts']);
});

test('T87 Respaldo_SoloUnaCarpetaDeLa7ConConfigLegible: una más nueva que no es un respaldo no tapa al bueno', () => {
  const d = limpiado();
  // un archivo con el nombre de un respaldo, una carpeta cuyo config.yaml es una carpeta, y un nombre sin fecha
  fs.writeFileSync(path.join(d, '.v6-v7-migration-backup-20261205-0900'), 'no soy una carpeta');
  fs.mkdirSync(path.join(d, '.v6-v7-migration-backup-20261204-0900', '_bmad', 'bmm', 'config.yaml'), { recursive: true });
  const raro = path.join(d, '.v6-v7-migration-backup-zz', '_bmad', 'bmm');
  fs.mkdirSync(raro, { recursive: true });
  fs.writeFileSync(path.join(raro, 'config.yaml'), 'implementation_artifacts: "{project-root}/otra"\n');
  const r = correr(['mode', '--repo', d]);
  assert.strictEqual(r.json.mode, 'bmad', r.stdout);
  assert.match(r.json.paths.from, /20261129-1200/);
  assert.strictEqual(path.relative(d, r.json.paths.implementation_artifacts).split(path.sep).join('/'), '_bmad-output/implementation-artifacts');
});

test('T88 SinRespaldo_HistoriasDeLa6EnSpecs_SinCabecera: con _bmad/ es un proyecto BMAD, y la primera vez no escribe', () => {
  const d = limpiado({ respaldo: false, sprint: false, historias: 'specs', salida: 'specs' });
  fs.rmSync(path.join(d, 'specs', '2-3-el-envio.md'));
  historia6(path.join(d, 'specs'), '2-3-el-envio.md', '2.3');
  fs.writeFileSync(path.join(d, 'specs', 'sprint-status.yaml'), 'development_status:\n  2-3-el-envio: done\n');
  const r = correr(['mode', '--repo', d]);
  assert.strictEqual(r.json.mode, 'bmad', r.stdout);
  assert.strictEqual(path.relative(d, r.json.paths.implementation_artifacts), 'specs');
  const a = path.join(tmp('resp'), 'r.json');
  fs.writeFileSync(a, JSON.stringify(respuestas()));
  const w = correr(['write', '--repo', d, '--answers', a]);
  assert.notStrictEqual(w.status, 0, w.stdout);
});

test('T89 SoloElRespaldo_SinBmadNiCarpeta_DejaDeSerBmad: un repo que dejó BMAD vuelve a la primera vez', () => {
  const d = limpiado({ siete: false });
  fs.rmSync(path.join(d, '_bmad-output'), { recursive: true, force: true });
  const r = correr(['mode', '--repo', d]);
  assert.strictEqual(r.json.mode, 'first-time', r.stdout);
  // con _bmad/ sigue siendo un proyecto BMAD, aunque la carpeta de historias todavía no exista
  fs.mkdirSync(path.join(d, '_bmad'));
  assert.strictEqual(correr(['mode', '--repo', d]).json.mode, 'bmad');
});

test('T90 Paths_From_DiceDeDondeSalioLaCarpeta: de las carpetas, aunque los nombres salgan del respaldo', () => {
  const d = limpiado();
  fs.writeFileSync(path.join(d, '.v6-v7-migration-backup-20261129-1200', '_bmad', 'bmm', 'config.yaml'), 'project_name: acme\n');
  const r = correr(['mode', '--repo', d]);
  assert.strictEqual(r.json.paths.from, 'carpetas', r.stdout);
  assert.match(r.json.paths.config_from, /20261129-1200/);
});

// ── Vuelta 2 de la revisión del pedido ───────────────────────────────────────────────────────────────────────────────
test('T91 SinRespaldo_CarpetaDeLa6Vacia_NoLeGanaAHistoriasEnSpecs: sigue como antes (existing)', () => {
  const d = limpiado({ respaldo: false, sprint: false, historias: 'specs', salida: 'specs' });
  historia(path.join(d, 'specs'), 'story-2.2-otra.md', '2.2');
  fs.mkdirSync(path.join(d, '_bmad-output', 'implementation-artifacts'), { recursive: true });
  const r = correr(['mode', '--repo', d]);
  assert.strictEqual(r.json.mode, 'existing', r.stdout);
  // sin historias en specs/ ni en stories/, la carpeta vacía de la 6 vale (un repo como el que la limpieza deja vacío)
  const e = limpiado({ respaldo: false, sprint: false });
  fs.rmSync(path.join(e, '_bmad-output', 'implementation-artifacts', '2-3-el-envio.md'));
  assert.strictEqual(correr(['mode', '--repo', e]).json.mode, 'bmad');
});

test('T92 SinRespaldo_HistoriasDeLa6EnUnaSubcarpetaDeSpecs_SonBmad', () => {
  const d = limpiado({ respaldo: false, sprint: false, historias: 'specs', salida: 'specs' });
  fs.rmSync(path.join(d, 'specs', '2-3-el-envio.md'));
  historia6(path.join(d, 'specs', 'stories'), '3-1-x.md', '3.1');
  const r = correr(['mode', '--repo', d]);
  assert.strictEqual(r.json.mode, 'bmad', r.stdout);
  assert.strictEqual(path.relative(d, r.json.paths.implementation_artifacts), 'specs');
});

test('T93 DosRespaldosDelMismoMinuto_ValeElNumeroMasAlto: -10 es más nuevo que -2', () => {
  const d = limpiado({ respaldo: false });
  for (const [n, carpeta] of [['20261129-1200-2', 'viejas'], ['20261129-1200-10', '_bmad-output/implementation-artifacts']]) {
    const cfg = path.join(d, `.v6-v7-migration-backup-${n}`, '_bmad', 'bmm');
    fs.mkdirSync(cfg, { recursive: true });
    fs.writeFileSync(path.join(cfg, 'config.yaml'), `implementation_artifacts: "{project-root}/${carpeta}"\n`);
  }
  const r = correr(['mode', '--repo', d]);
  assert.match(r.json.paths.from, /1200-10/, r.stdout);
});

test('T94 NotaConNombreDeFecha_NoEsUnaHistoriaDeLa6', () => {
  const d = limpiado({ respaldo: false, sprint: false, historias: 'specs', salida: 'specs' });
  fs.rmSync(path.join(d, 'specs', '2-3-el-envio.md'));
  fs.writeFileSync(path.join(d, 'specs', '2026-11-30-reunion.md'), '# Reunión\n\nStatus: cerrada\n');
  const r = correr(['mode', '--repo', d]);
  assert.notStrictEqual(r.json.mode, 'bmad', r.stdout);
});

// ── Vuelta 3 de la revisión del pedido ───────────────────────────────────────────────────────────────────────────────
test('T95 SinRespaldo_HistoriasDeLa6EnSpecsImplementationArtifacts_UnaSolaFuente: vale la carpeta más profunda, sin preguntar', () => {
  const d = limpiado({ respaldo: false, sprint: false, historias: 'specs/implementation-artifacts', salida: 'specs' });
  fs.rmSync(path.join(d, 'specs', 'implementation-artifacts', '2-3-el-envio.md'));
  historia6(path.join(d, 'specs', 'implementation-artifacts'), '2-3-el-envio.md', '2.3');
  const r = correr(['mode', '--repo', d]);
  assert.strictEqual(r.json.mode, 'bmad', r.stdout);
  assert.strictEqual(path.relative(d, r.json.paths.implementation_artifacts).split(path.sep).join('/'), 'specs/implementation-artifacts');
  assert.strictEqual(r.json.paths.implementation_artifacts_candidates, undefined);
});

// ── Vuelta 4 de la revisión del pedido ───────────────────────────────────────────────────────────────────────────────
test('T96 SinRespaldo_HistoriasDistintasEnSpecsYEnSuSubcarpeta_Pregunta: la padre con historias propias no se descarta', () => {
  const d = limpiado({ respaldo: false, sprint: false, historias: 'specs/implementation-artifacts', salida: 'specs' });
  fs.rmSync(path.join(d, 'specs', 'implementation-artifacts', '2-3-el-envio.md'));
  historia6(path.join(d, 'specs', 'implementation-artifacts'), '2-3-el-envio.md', '2.3');
  historia6(path.join(d, 'specs'), '1-1-arranque.md', '1.1');
  const r = correr(['mode', '--repo', d]);
  assert.strictEqual(r.json.mode, 'bmad', r.stdout);
  assert.strictEqual(r.json.paths.implementation_artifacts, null, r.stdout);
  assert.deepStrictEqual(r.json.paths.implementation_artifacts_candidates.map((c) => path.relative(d, c).split(path.sep).join('/')).sort(),
    ['specs', 'specs/implementation-artifacts']);
});

// ── `.specs/`: donde el alta de productos pone las historias, una carpeta por tema, con el mapa y el estado al lado ──
/** Un repo de historias como el que deja el alta, con `ids` en `.specs/base/`. Se borra al terminar, con la casa de `ver`. */
function deAlta(t, ids, { mapa = false, base = tmp('alta') } = {}) {
  const home = tmp('home');
  t.after(() => { for (const x of [base, home]) fs.rmSync(x, { recursive: true, force: true }); });
  poner(base, '.specs/README.md', '# Historias\n\nUna carpeta por tema.\n');
  for (const id of ids) historiaDeJuguete(path.join(base, '.specs', 'base'), `story-${id}-de-juguete.md`, id);
  if (mapa) { poner(base, '.specs/epics.md', MAPA); poner(base, '.specs/sprint-status.yaml', ESTADO); }
  return { d: base, ver: (...extra) => correr(['mode', '--repo', base, ...extra], { home }), escribir: (f) => correr(['write', '--repo', base, '--answers', f], { home }) };
}

test('T97 PuntoSpecs_HistoriasPorTema_Existing: dice dónde están y cuál sigue, y no escribe una 1.1 en stories/', (t) => {
  const { d, ver, escribir: write } = deAlta(t, ['1.1', '1.2', '1.3'], { mapa: true });
  const r = ver();
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.json.mode, 'existing', r.stdout);
  assert.deepStrictEqual(r.json.places.map((p) => [p.dir, p.count, p.next]), [[path.join(d, '.specs'), 3, '1.4']]);
  assert.strictEqual(r.json.ask, false);
  assert.match(r.json.message, /\.specs \(3 historias, por épica \(1\.1, 1\.2, 1\.3…\)\)/);
  const f = escribirRespuestas(respuestas());
  t.after(() => fs.rmSync(path.dirname(f), { recursive: true, force: true }));
  assert.strictEqual(write(f).status, 2);
  assert.ok(!fs.existsSync(path.join(d, 'stories')), 'no crea una carpeta aparte');
});

test('T98 PuntoSpecs_MapaYEstado_SinRegistro: una historia del mapa sin archivo sale en modo epics, y las que tienen archivo no', (t) => {
  const { d, ver } = deAlta(t, ['1.1'], { mapa: true });
  const r = ver();
  assert.strictEqual(r.json && r.json.mode, 'epics', `${r.stdout}${r.stderr}`);
  assert.deepStrictEqual([r.json.epic_map, r.json.sprint_status], [path.join(d, '.specs', 'epics.md'), path.join(d, '.specs', 'sprint-status.yaml')]);
  assert.deepStrictEqual(r.json.backlog, ['1-2-ingreso']);
  // las historias están en la carpeta de un tema y el estado arriba: la carpeta de la nueva se pregunta
  assert.deepStrictEqual([r.json.stories_dir, r.json.stories_dir_candidates], [null, [path.join(d, '.specs'), path.join(d, '.specs', 'base')]]);
  // historias reservadas sin su mapa: se detiene, como en specs/
  fs.rmSync(path.join(d, '.specs', 'epics.md'));
  assert.strictEqual(ver().status, 2);
});

test('T99 PuntoSpecs_HistoriasEnOtraCarpeta: manda .specs/ y el número sigue a la más alta de todas', (t) => {
  for (const otra of ['stories', 'specs']) {
    const { d, ver } = deAlta(t, ['1.1', '1.2']);
    historiaDeJuguete(path.join(d, otra), 'suelta.md', '1.7');
    const r = ver();
    assert.strictEqual(r.json.mode, 'existing', r.stdout);
    assert.deepStrictEqual(r.json.places.map((p) => [p.dir, p.next]), [[path.join(d, '.specs'), '1.8']], otra);
    // si la otra carpeta no se puede leer entera (un enlace a nada), el lugar se dice igual, sin número
    fs.symlinkSync(path.join(d, 'no-existe'), path.join(d, otra, 'enlace-roto'), 'junction');
    assert.deepStrictEqual(ver().json.places.map((p) => [p.dir, p.next]), [[path.join(d, '.specs'), undefined]], otra);
  }
  // un .specs/ sin historias no tapa las que están en otra carpeta
  const { d, ver } = deAlta(t, []);
  historiaDeJuguete(path.join(d, 'stories'), 'a.md', 'A-1');
  assert.deepStrictEqual(ver().json.places.map((p) => p.dir), [path.join(d, 'stories')]);
});

test('T100 PuntoSpecs_SinHistorias_PrimeraVez: en un producto recién dado de alta, la primera va a .specs/ y la segunda la sigue', (t) => {
  const { d, ver, escribir: write } = deAlta(t, []);
  const r = ver();
  assert.deepStrictEqual([r.json.mode, r.json.folder, r.json.number], ['first-time', '.specs', '1.1'], r.stdout);
  const f = escribirRespuestas(respuestas());
  t.after(() => fs.rmSync(path.dirname(f), { recursive: true, force: true }));
  const w = write(f);
  assert.strictEqual(w.status, 0, w.stderr);
  assert.strictEqual(path.dirname(w.json.path), path.join(d, '.specs'));
  assert.deepStrictEqual([ver().json.mode, ver().json.number], ['first-time', '1.2']);
  // la marca vale en la cabecera: una historia que sólo la nombra en su texto es del producto
  poner(d, '.specs/base/otra.md', '---\nstory: "1.2"\nstatus: done\n---\n\norigin: first-time\n');
  assert.strictEqual(ver().json.mode, 'existing');
});

test('T101 PuntoSpecs_DesdeElRepoDeCodigo: el repo de historias del producto se encuentra, declarado o al lado', (t) => {
  for (const yaml of [YAML_HISTORIAS('../Proyecto'), null]) {
    const prod = producto();
    t.after(() => fs.rmSync(prod, { recursive: true, force: true }));
    const { ver } = deAlta(t, [], { base: repoDe(prod, 'Backend', { yaml }) });
    fs.rmSync(path.join(prod, 'Backend', '.specs'), { recursive: true });
    deAlta(t, ['2.1', '2.2'], { base: repoDe(prod, 'Proyecto') });
    const r = ver();
    assert.strictEqual(r.json.mode, 'existing', r.stdout);
    assert.deepStrictEqual(r.json.places.map((p) => [p.dir, p.count]), [[path.join(prod, 'Proyecto', '.specs'), 2]]);
  }
});

test('T102 PuntoSpecs_CarpetaDeLa6Vacia_NoLeGana: las historias de .specs/ también cuentan después de la limpieza de BMAD', (t) => {
  const { d, ver } = deAlta(t, ['2.1']);
  fs.mkdirSync(path.join(d, '_bmad'));
  fs.mkdirSync(path.join(d, '_bmad-output', 'implementation-artifacts'), { recursive: true });
  assert.strictEqual(ver().json.mode, 'existing');
});

// ── el número, con otra sesión escribiendo a la vez en otra copia del repo ───────────────────────────────────────────
/** Un repo de verdad con su remoto y `main` empujada: `{ base, remoto, d, git, ver, escribir }`, con cada guion en la casa de la prueba. */
function repoDeVerdad(t) {
  const base = tmp('copias');
  const home = tmp('home');
  t.after(() => { for (const x of [base, home]) fs.rmSync(x, { recursive: true, force: true }); });
  const env = { ...entorno(home), GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'Prueba', GIT_AUTHOR_EMAIL: 'prueba@example.invalid', GIT_COMMITTER_NAME: 'Prueba', GIT_COMMITTER_EMAIL: 'prueba@example.invalid',
    GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' };
  const git = (cwd, ...args) => {
    const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...args], { cwd, env, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  };
  const remoto = path.join(base, 'remoto.git');
  const d = path.join(base, 'producto');
  git(base, 'init', '-q', '--bare', '-b', 'main', remoto);
  git(base, 'init', '-q', '-b', 'main', d);
  fs.writeFileSync(path.join(d, 'README.md'), '# producto\n');
  git(d, 'add', '-A');
  git(d, 'commit', '-q', '-m', 'inicio');
  git(d, 'remote', 'add', 'origin', remoto);
  git(d, 'push', '-q', '-u', 'origin', 'main');
  const f = escribirRespuestas(respuestas());
  t.after(() => fs.rmSync(path.dirname(f), { recursive: true, force: true }));
  return { base, remoto, d, git, ver: (repoDir) => correr(['mode', '--repo', repoDir], { home }),
    escribir: (repoDir, ...extra) => correr(['write', '--repo', repoDir, '--answers', f, ...extra], { home }) };
}

// 🔴 Falla con: el número elegido mirando sólo la carpeta de esta copia: dos sesiones reciben el mismo, y hay que renumerar
//    una historia ya validada.
test('T103 Numero_DosCopiasDelRepo_NoSeRepite: la historia sin commitear de la otra copia ya tiene su número', (t) => {
  const { base, d, git, ver, escribir: write } = repoDeVerdad(t);
  const otra = path.join(base, 'producto-otra');
  git(d, 'worktree', 'add', '-q', '-b', 'otra', otra);
  const primera = write(otra);
  assert.strictEqual(primera.status, 0, primera.stderr);
  assert.strictEqual(primera.json.story, '1.1');
  assert.deepStrictEqual([ver(d).json.mode, ver(d).json.number, ver(d).json.doubts], ['first-time', '1.2', undefined]);
  const segunda = write(d);
  assert.strictEqual(segunda.status, 0, segunda.stderr);
  assert.strictEqual(segunda.json.story, '1.2');
  assert.strictEqual(ver(otra).json.number, '1.3', 'la primera copia también ve la de la segunda');
  // en la otra copia, una historia que dice su número sólo adentro, en la carpeta de un tema que es un enlace
  const afuera = tmp('afuera');
  t.after(() => fs.rmSync(afuera, { recursive: true, force: true }));
  historiaDeJuguete(afuera, 'ingreso.md', '1.6');
  fs.symlinkSync(afuera, path.join(otra, 'stories', 'tema'), 'junction');
  assert.strictEqual(ver(d).json.number, '1.7');
});

// Sin remoto, sin git o con una carpeta honda sin historias, `write` escribe sin preguntar: no hay nada que dudar.
test('T107 Write_SinDudasFalsas: sin remoto, con una carpeta honda vacía y desde una subcarpeta del repo', (t) => {
  const { d, git, escribir: write } = repoDeVerdad(t);
  git(d, 'remote', 'remove', 'origin');
  const producto = path.join(d, 'apps', 'tienda');
  fs.mkdirSync(path.join(producto, 'stories', 'a', 'b', 'c', 'd', 'e', '__pycache__'), { recursive: true });
  // las historias de la raíz son de otro producto: no mueven el número de éste
  historiaDeJuguete(path.join(d, 'stories'), 'story-1.8-de-la-raiz.md', '1.8');
  const r = write(producto);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.json.story, '1.1');
  assert.strictEqual(path.dirname(r.json.path), path.join(producto, 'stories'));
});

// Una historia de otra copia que no se puede leer puede tener el número que sigue: es una duda, no se adivina.
test('T106 Numero_OtraCopiaIlegible_EsDuda', { skip: process.platform === 'win32' ? 'en Windows el permiso no se niega con chmod' : !NA.frenan() && NA.SIN_FRENO }, (t) => {
  const { base, d, git, ver, escribir: write } = repoDeVerdad(t);
  const otra = path.join(base, 'producto-otra');
  git(d, 'worktree', 'add', '-q', '-b', 'otra', otra);
  historiaDeJuguete(path.join(otra, 'stories'), 'ingreso.md', '1.1');
  const f = path.join(otra, 'stories', 'ingreso.md');
  NA.sinLecturaPorPermiso(f);
  try {
    assert.ok(ver(d).json.doubts.some((x) => /no pude leer .*ingreso\.md/.test(x)), JSON.stringify(ver(d).json));
    assert.strictEqual(write(d).status, 2);
  } finally { fs.chmodSync(f, 0o644); }
});

test('T104 Numero_RamaSinTraer_Cuenta: write trae las ramas; la historia que empujó otra máquina no se repite', (t) => {
  const { base, remoto, d, git, escribir: write } = repoDeVerdad(t);
  const clon = path.join(base, 'otra-maquina');
  git(base, 'clone', '-q', remoto, clon);
  historiaDeJuguete(path.join(clon, 'specs', 'tema'), 'story-1.4-de-otra.md', '1.4');
  git(clon, 'checkout', '-q', '-b', 'story/de-otra');
  git(clon, 'add', '-A');
  git(clon, 'commit', '-q', '-m', 'de otra');
  git(clon, 'push', '-q', 'origin', 'story/de-otra');
  const r = write(d);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.json.story, '1.5');
});

test('T105 Numero_ConDuda_LoDiceYNoElige: sin poder traer las ramas no escribe; con el número que elige la persona, sí', (t) => {
  const { base, d, git, ver, escribir: write } = repoDeVerdad(t);
  git(d, 'remote', 'set-url', 'origin', path.join(base, 'ya-no-esta.git'));
  const r = write(d);
  assert.strictEqual(r.status, 2, r.stdout);
  assert.match(r.stderr, /no estoy seguro de qué número/);
  assert.match(r.stderr, /no pude traer las ramas remotas/);
  assert.match(r.stderr, /Saldría la 1\.1.*--number/);
  assert.ok(!fs.existsSync(path.join(d, 'stories')), 'no dejó nada escrito');
  for (const malo of ['2.1', '1.0', '1.1000', '3', '1.2.3', '../1.2']) {
    const m = write(d, '--number', malo);
    assert.strictEqual(m.status, 2, `${malo}: ${m.stdout}`);
    assert.match(m.stderr, /--number lleva un número como 1\.4/, malo);
  }
  const elegida = write(d, '--number', '1.3');
  assert.strictEqual(elegida.status, 0, elegida.stderr);
  assert.strictEqual(elegida.json.story, '1.3');
  // un número que ya tiene una historia no se pisa, aunque lo pida la persona
  const tomada = write(d, '--number', '1.3');
  assert.strictEqual(tomada.status, 2, tomada.stdout);
  assert.match(tomada.stderr, /la 1\.3 ya está tomada/);
  // una rama que nombra un número sin historia también es duda, y mode la dice
  git(d, 'update-ref', 'refs/remotes/origin/story/1.9-borrador', 'HEAD');
  assert.ok(ver(d).json.doubts.some((x) => x.includes('1.9')), JSON.stringify(ver(d).json));
});
