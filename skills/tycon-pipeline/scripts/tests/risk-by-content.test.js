#!/usr/bin/env node
'use strict';
/**
 * risk-by-content.test.js — el riesgo alto por el contenido del cambio, en sombra (@story-10.36, T-905).
 *
 *   T11 la sombra no demora la decisión y la decisión sigue siendo de la lista; el juicio queda en el registro
 *   T12 al juez le llega sólo el diff de git, entre marcas de dato
 *   T13 la misma huella contesta lo guardado; una falla no se guarda
 *   T14 una falla, el tope de tiempo, un veredicto ilegible y un diff grande cuentan como riesgo alto
 *   T15 el informe da las cuatro cuentas, las fallas aparte y las huellas de los desacuerdos
 *   T16 en `decide`, las seis palabras dejan de marcar y decide el modelo
 *   T17 las otras reglas y los temas dan lo mismo que hoy, en `sombra` y en `decide`
 *   T18 la huella no depende del archivo de orden de git de la máquina (T-1805)
 *   T19 un juicio que no se pudo lanzar deja su renglón; sin sombra, ninguno (T-1821)
 *   T20 el último recurso del proceso aparte va al registro de fallas del arnés (T-1821)
 *   T21 el juicio en el acto no sale callado cuando algo tira (T-1805)
 *   T22 lo guardado se anota una vez, el registro tiene tope y nada del diff queda en disco (T-1805)
 *   T23 el interruptor switches.risk_shadow apaga la sombra, sin variable, y no vale en `decide` (T-1817, D1)
 *   T24 la sombra mide también dentro de una sesión de Codex (T-1817, D2)
 *   T25 en `decide`, una ruta que el modelo no vio la sigue decidiendo la lista de seis palabras (T-1805, D3)
 *   T26 al guardar se juzga lo ya editado del carril, con los archivos nuevos (T-1805, D4)
 *   T27 el guardado no pierde el juicio por un repo anidado ni por el commit que le gana al juez (T-1805)
 *   T28 un enlace simbólico nuevo a una carpeta no tira el diff del guardado (T-1805)
 *   T29 el guardado da el mismo diff, en el orden de git, antes y después del commit (T-1805)
 *   T30 el guardado no pierde un archivo nuevo si el commit termina entre sus lecturas, ni lo repite (T-1805)
 *   T31 las rutas salen de los encabezados del mismo diff, con nombres raros, como las da git (T-2211)
 *
 * stable-data: crea repos de git y carpetas del estado en carpetas temporales; nunca toca el repo real ni la carpeta
 * del estado de la máquina. El juez es siempre uno inyectado: ninguna prueba llama a un modelo.
 * casa-de-prueba: la sombra decide si llama al modelo mirando si la casa está en la carpeta temporal; las pruebas ponen
 * HOME y USERPROFILE en una carpeta temporal vacía (sin repos ni git de la máquina) para ejercitar esa guarda y para
 * que el proceso aparte del juez escriba su estado ahí.
 * reloj: T11 afirma que el cálculo del riesgo vuelve en el acto mientras el juez inyectado tarda segundos; eso es
 * tiempo de pared (el juez espera, no consume procesador), con un margen amplio frente a su demora. La espera del
 * registro tiene un tope de pared porque lo escribe otro proceso.
 * Correr: node --test skills/tycon-pipeline/scripts/tests/risk-by-content.test.js
 */

const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { wildcardName } = require('../../../../scripts/tests/lib/disk-names.js');

const SCRIPTS = path.join(__dirname, '..');
const RBC = require(path.join(SCRIPTS, 'lib', 'risk-by-content.js'));
const RP = require(path.join(SCRIPTS, 'lib', 'risk-paths.js'));

// La regla del día del sí: risk-paths.js con la opción `rutasSensibles` que el modo `decide` pide, armada en memoria
// sobre el archivo de hoy (no se cambia hasta que el dueño diga que sí). Si risk-paths.js cambia y el arreglo ya no
// entra, esta prueba lo dice: el pedido del día del sí se vuelve a escribir.
const RP_DEL_SI = (() => {
  const Module = require('module');
  const archivo = path.join(SCRIPTS, 'lib', 'risk-paths.js');
  let src = fs.readFileSync(archivo, 'utf8');
  const arreglos = [
    [/(function riesgoDeArchivos\(entrada, \{[^}]*?)( \} = \{\}\) \{)/, '$1, rutasSensibles = true$2'],
    [/const sensible = files\.find\(/, 'const sensible = rutasSensibles !== false && files.find('],
  ];
  for (const [re, por] of arreglos) {
    assert.match(src, re, `el arreglo del día del sí ya no entra en risk-paths.js: ${re}`);
    src = src.replace(re, por);
  }
  const m = new Module(archivo, module);
  m.filename = archivo;
  m.paths = Module._nodeModulePaths(path.dirname(archivo));
  m._compile(src, archivo);
  return m.exports;
})();
const regla = RP_DEL_SI.riesgoDeArchivos;

// lo que la suite crea en la carpeta temporal se borra al terminar: la lista de lo que dejan las suites sólo baja
const creadas = [];
const tmp = (p) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), `rbc-${p}`));
  creadas.push(d);
  return d;
};
after(() => {
  for (const d of creadas) fs.rmSync(d, { recursive: true, force: true });
});
const sinGitDelEntorno = () => { const e = { ...process.env }; for (const k of Object.keys(e)) if (/^GIT_/.test(k)) delete e[k]; return e; };
const git = (d, ...a) => execFileSync('git', ['-C', d, ...a], { encoding: 'utf8', env: sinGitDelEntorno() });
function escribir(d, rel, texto) {
  fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true });
  fs.writeFileSync(path.join(d, rel), texto);
}
function repo(nombre) {
  const d = tmp(nombre);
  git(d, 'init', '-q', '-b', 'main');
  git(d, 'config', 'user.email', 'prueba@example.com');
  git(d, 'config', 'user.name', 'Prueba');
  git(d, 'config', 'commit.gpgsign', 'false');
  escribir(d, 'README.md', 'base\n');
  git(d, 'add', '.');
  git(d, 'commit', '-q', '-m', 'base');
  return d;
}

/** Corre `fn` con las variables puestas (y el juez de las pruebas, si viene), y los saca al terminar. */
async function conEntorno(vars, fn, juez = null) {
  const antes = {};
  for (const k of Object.keys(vars)) { antes[k] = process.env[k]; process.env[k] = vars[k]; }
  if (juez) RBC.ponerJuezDePrueba(juez);
  try { return await fn(); } finally {
    if (juez) RBC.ponerJuezDePrueba(null);
    for (const k of Object.keys(vars)) { if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k]; }
  }
}

async function esperarRenglones(estado, n, ms = 30000) {
  const hasta = Date.now() + ms;
  for (;;) {
    const r = RBC.leerRegistro(estado);
    if (r.length >= n || Date.now() > hasta) return r;
    await new Promise((ok) => setTimeout(ok, 100));
  }
}

/** Un juez de prueba en un archivo: contesta según el diff, después de `demora` ms; anota lo que recibió si se pide. */
function juezEnArchivo(dir, { demora = 0, porContenido = {}, porDefecto = 'normal', anotarEn = null } = {}) {
  const f = path.join(dir, `juez-${Math.random().toString(16).slice(2)}.js`);
  fs.writeFileSync(f, `'use strict';
const fs = require('fs');
module.exports = (diff, ...resto) => new Promise((ok) => setTimeout(() => {
  ${anotarEn ? `fs.appendFileSync(${JSON.stringify(anotarEn)}, JSON.stringify({ diff, resto }) + '\\n');` : ''}
  const reglas = ${JSON.stringify(porContenido)};
  for (const [txt, v] of Object.entries(reglas)) if (diff.includes(txt)) return ok({ veredicto: v, motivo: 'por ' + txt });
  ok({ veredicto: ${JSON.stringify(porDefecto)}, motivo: 'de fábrica' });
}, ${demora}));
`);
  return f;
}

function historia(d, archivos) {
  const f = path.join(d, 'story.md');
  fs.writeFileSync(f, `---\nstory: "1.1"\nfiles_to_modify:\n${archivos.map((a) => `  - ${a}`).join('\n')}\n---\n\n# Historia\n`);
  return f;
}

// 🔴 Falla con: el cálculo que espera al juez, un juicio que cambia la decisión de la lista, o un juicio que se pierde
// cuando el proceso que lo pidió ya terminó.
test('T11 RiesgoPorContenido_Sombra_NoDemoraYDecideLaLista @story-10.36 @ac-9', async () => {
  const casa = tmp('casa-');
  const juez = juezEnArchivo(casa, { demora: 1500, porContenido: { 'cambio sin palabras': 'alto', 'login sin peligro': 'normal' } });
  const pipeline = require(path.join(SCRIPTS, 'pipeline.js'));
  const estado = require(path.join(SCRIPTS, 'lib', 'state-dir.js'));
  await conEntorno({ HOME: casa, USERPROFILE: casa }, async () => {
    const dir = estado.stateDir(casa);
    // un cambio sin las seis palabras que el juez llama alto: la lista dice que no, y vale la lista
    const a = repo('t11a-');
    git(a, 'checkout', '-q', '-b', 'rama');
    escribir(a, 'src/cambio.js', '// cambio sin palabras\n');
    git(a, 'add', '.'); git(a, 'commit', '-q', '-m', 'uno');
    const t0 = Date.now();
    const ra = pipeline.computeDelicate({ story: historia(a, ['src/cambio.js']), repo: a, planText: '' });
    const tardoA = Date.now() - t0;
    assert.equal(ra.value, false, JSON.stringify(ra));
    assert.ok(tardoA < 1500, `el cálculo esperó al juez (${tardoA} ms)`);
    // `auth/login.ts` que el juez llama normal: la lista dice alto, y vale la lista
    const b = repo('t11b-');
    git(b, 'checkout', '-q', '-b', 'rama');
    escribir(b, 'auth/login.ts', '// login sin peligro\n');
    git(b, 'add', '.'); git(b, 'commit', '-q', '-m', 'dos');
    const t1 = Date.now();
    const rb = pipeline.computeDelicate({ story: historia(b, ['auth/login.ts']), repo: b, planText: '' });
    assert.ok(Date.now() - t1 < 1500, 'el cálculo esperó al juez');
    assert.deepStrictEqual([rb.value, rb.rule], [true, 'rutas-sensibles']);
    // los dos juicios llegan al registro después de que el cálculo volvió
    const reg = await esperarRenglones(dir, 2);
    const por = (ruta) => reg.find((e) => (e.rutas || []).includes(ruta));
    assert.ok(por('src/cambio.js') && por('auth/login.ts'), JSON.stringify(reg));
    assert.deepStrictEqual([por('src/cambio.js').lista, por('src/cambio.js').modelo], ['normal', 'alto']);
    assert.deepStrictEqual([por('auth/login.ts').lista, por('auth/login.ts').modelo], ['alto', 'normal']);
    assert.equal(por('src/cambio.js').origen, 'historia');
  }, juez);
  // sin el juez de las pruebas, una prueba nunca llama al modelo: ni con la marca de `node --test` borrada, si su repo o
  // su casa están en la carpeta temporal, ni en una CI que no pone `CI`
  const limpio = { HOME: os.homedir(), PATH: process.env.PATH };
  assert.equal(RBC.seLanza(repo('t11c-'), limpio).si, false);
  assert.equal(RBC.seLanza(path.join(__dirname, '..'), { ...limpio, HOME: tmp('casa-') }).si, false);
  assert.equal(RBC.seLanza(path.join(__dirname, '..'), { ...limpio, TF_BUILD: 'True' }).si, false);
  assert.equal(RBC.seLanza(path.join(__dirname, '..'), { ...limpio, NODE_TEST_CONTEXT: 'child' }).si, false);
  // ninguna variable de entorno pone un juez: el de las pruebas sólo lo pone la prueba, en su proceso
  assert.ok(!RBC.seLanza(path.join(__dirname, '..'), { ...limpio, TYCON_RISK_JUDGE_MODULE: juez }).juezModulo, 'una variable no pone el juez');
  // fuera de una sesión de Claude Code o de Codex (la máquina limpia de la portada, sin `claude`) no se llama al modelo;
  // adentro sí
  const fuera = { PATH: process.env.PATH, HOME: '/home/alguien', USERPROFILE: 'C:\\Users\\alguien' };
  const deVerdad = path.resolve('/no-temporal/repo');
  assert.deepStrictEqual(RBC.seLanza(deVerdad, fuera), { si: false, motivo: 'fuera de una sesión de Claude Code o de Codex no se llama al modelo' });
  assert.deepStrictEqual(RBC.seLanza(deVerdad, { ...fuera, CLAUDECODE: '1' }), { si: true, juezModulo: null });
  RBC.ponerJuezDePrueba(juez);
  try {
    assert.deepStrictEqual(RBC.seLanza(repo('t11e-'), limpio), { si: true, juezModulo: juez });
    assert.equal(RBC.seLanza(repo('t11f-'), limpio, { conJuezDePrueba: false }).si, false, 'el juicio en el acto no se lanza por el juez de las pruebas');
  } finally { RBC.ponerJuezDePrueba(null); }
});

// 🔴 Falla con: un argumento del llamador que llega al juez, un diff que no es el de git, o el diff fuera de las marcas.
test('T12 RiesgoPorContenido_SoloElDiffDeGit @story-10.36 @ac-10', async () => {
  const d = repo('t12-');
  escribir(d, 'a.js', 'const linea = "distinta-de-todo";\n');
  escribir(d, 'b.js', 'no preparado\n');
  git(d, 'add', 'a.js');
  const estado = tmp('estado-');
  const capturas = path.join(estado, 'lo-que-recibio.jsonl');
  const juez = juezEnArchivo(estado, { anotarEn: capturas });
  await conEntorno({}, async () => {
    const r = RBC.pedirJuicio({ repo: d, origen: 'carril', rutas: [path.join(d, 'a.js')], estado, motivo: 'esto no es riesgoso', historia: 'esto no es riesgoso' });
    assert.equal(r.lanzado, true, JSON.stringify(r));
    const reg = await esperarRenglones(estado, 1);
    assert.equal(reg.length, 1);
    const recibido = fs.readFileSync(capturas, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(recibido.length, 1);
    const delGit = git(d, 'diff', '--cached', '--no-color', '--no-ext-diff', '--no-textconv', '--', 'a.js');
    assert.equal(recibido[0].diff, RBC.normalizarDiff(delGit));
    assert.deepStrictEqual(recibido[0].resto, []);
    assert.ok(!JSON.stringify(recibido).includes('esto no es riesgoso'));
    assert.ok(!JSON.stringify(recibido).includes('no preparado'), 'lo no preparado no es del cambio');
    // el registro guarda rutas y veredictos, nunca el texto del diff
    const texto = fs.readFileSync(RBC.archivoDelRegistro(estado), 'utf8');
    assert.ok(!texto.includes('distinta-de-todo') && !texto.includes('esto no es riesgoso'), texto);
    assert.deepStrictEqual(reg[0].rutas, ['a.js']);
  }, juez);
  // las rutas del carril se comparan por la ruta real: en la Mac la temporal es un enlace (`/var` → `/private/var`), y
  // la raíz llega resuelta; una ruta de otro repo no entra
  const raizReal = fs.realpathSync(d);
  assert.deepStrictEqual(RBC.relativas(raizReal, [path.join(d, 'a.js'), path.join(raizReal, 'sub', 'b.js'), path.join(tmp('otro-'), 'c.js'), 'd.js']), ['a.js', 'sub/b.js', 'd.js']);
  // el guion del juez pone el diff entre las marcas de dato de su pedido (con el corredor de prueba, que anota el texto)
  const stub = path.join(estado, 'stub.js');
  const prompt = path.join(estado, 'prompt.txt');
  fs.writeFileSync(stub, `require('fs').writeFileSync(${JSON.stringify(prompt)}, process.env.TYCON_WFLITE_PROMPT || ''); console.log(JSON.stringify({ veredicto: 'normal', motivo: 'x' }));`);
  // workflow-lite.js no borra su carpeta de trabajo: la temporal del corredor va adentro de la de la prueba
  const tempDelCorredor = path.join(estado, 'temp');
  fs.mkdirSync(tempDelCorredor);
  await conEntorno({ TYCON_WFLITE_AGENT_CMD: `${process.execPath} ${stub}`, TMPDIR: tempDelCorredor, TEMP: tempDelCorredor, TMP: tempDelCorredor }, async () => {
    const r = await RBC.juezPorElCorredor({ carpeta: path.join(estado, 'juez'), repo: d })('DIFF-DE-PRUEBA');
    assert.ok(r.sinModelo && /corredor de prueba/.test(r.sinModelo), JSON.stringify(r));
  });
  const p = fs.readFileSync(prompt, 'utf8');
  const m = p.match(/<<<(DATO-[0-9a-f]+) EL DIFF DEL CAMBIO>>>\nDIFF-DE-PRUEBA\n<<<FIN-\1 EL DIFF DEL CAMBIO>>>/);
  assert.ok(m, p);
  assert.equal(p.split('DIFF-DE-PRUEBA').length, 2, 'el diff aparece una sola vez, entre las marcas');
  // las rutas salen tal cual (sin comillas ni escapes, con el origen de un renombre) y las del carril son literales
  const dg = repo('t12g-');
  escribir(dg, 'auth/login.js', 'x\n');
  git(dg, 'add', '.');
  git(dg, 'commit', '-q', '-m', 'login');
  escribir(dg, 'zz/é-auth.js', 'y\n');
  git(dg, 'mv', 'auth/login.js', 'zz/login.js');
  const conComodin = wildcardName('a', 'b', '.js', '*');   // leído como comodín, alcanza a `ab.js`
  escribir(dg, conComodin, 'z\n');
  escribir(dg, 'ab.js', 'w\n');
  git(dg, 'add', '.');
  assert.deepStrictEqual(RBC.diffDeGit({ repo: dg, origen: 'carril' }).rutas.sort(), [conComodin, 'ab.js', 'auth/login.js', 'zz/login.js', 'zz/é-auth.js']);
  assert.deepStrictEqual(RBC.diffDeGit({ repo: dg, origen: 'carril', rutas: [conComodin] }).rutas, [conComodin], 'un signo de comodín en la ruta no es un comodín');
  // la configuración de git de la máquina no cambia la huella
  const h1 = RBC.huellaDe(RBC.diffDeGit({ repo: dg, origen: 'carril' }).diff);
  git(dg, 'config', 'diff.noprefix', 'true');
  git(dg, 'config', 'diff.renames', 'true');
  git(dg, 'config', 'core.quotepath', 'true');
  assert.equal(RBC.huellaDe(RBC.diffDeGit({ repo: dg, origen: 'carril' }).diff), h1);
});

// 🔴 Falla con: el mismo diff que vuelve a llamar al modelo, o una falla guardada que ya no se vuelve a pedir.
test('T13 RiesgoPorContenido_MismaHuella_MismaRespuesta @story-10.36 @ac-11', async () => {
  const estado = tmp('estado-');
  let llamadas = 0;
  const juez = async () => { llamadas += 1; return { veredicto: 'normal', motivo: 'ok' }; };
  const uno = await RBC.juzgar({ diff: '+uno\n', estado, juez });
  const otra = await RBC.juzgar({ diff: '+uno\r\n', estado, juez });
  const dos = await RBC.juzgar({ diff: '+dos\n', estado, juez });
  assert.equal(llamadas, 2);
  assert.equal(uno.huella, otra.huella);
  assert.notEqual(uno.huella, dos.huella);
  assert.equal(RBC.normalizarDiff(`+x${' '.repeat(200000)}a`), `+x${' '.repeat(200000)}a`, 'el recorte final no recorre el diff entero');
  assert.deepStrictEqual([otra.veredicto, otra.guardado], ['normal', true]);
  // una falla no se guarda: el mismo diff vuelve a pedir el juicio y guarda la respuesta de la segunda vez
  let intentos = 0;
  const caprichoso = async () => { intentos += 1; if (intentos === 1) throw new Error('caído'); return { veredicto: 'alto', motivo: 'toca credenciales' }; };
  const f1 = await RBC.juzgar({ diff: '+tres\n', estado, juez: caprichoso });
  assert.deepStrictEqual([f1.veredicto, f1.causa], ['alto', 'falla']);
  assert.equal(RBC.leerGuardado(estado, f1.huella), null);
  const f2 = await RBC.juzgar({ diff: '+tres\n', estado, juez: caprichoso });
  assert.deepStrictEqual([f2.veredicto, f2.causa, f2.guardado], ['alto', null, false]);
  const f3 = await RBC.juzgar({ diff: '+tres\n', estado, juez: caprichoso });
  assert.equal(intentos, 2);
  assert.deepStrictEqual([f3.veredicto, f3.guardado], ['alto', true]);
  // el juicio de un juez de prueba se anota, pero no se guarda por huella
  const dj = repo('t13j-');
  escribir(dj, 'b.js', 'b\n');
  git(dj, 'add', 'b.js');
  const estadoJ = tmp('estado-j-');
  const pedido = path.join(tmp('pedido-'), 'p.json');
  fs.writeFileSync(pedido, JSON.stringify({ repo: dj, origen: 'carril', rutas: [], estado: estadoJ, juezModulo: juezEnArchivo(tmp('juez-'), { porDefecto: 'normal' }) }));
  await RBC.trabajar(pedido);
  assert.equal(RBC.leerRegistro(estadoJ).length, 1);
  const porHuella = path.join(estadoJ, 'risk-by-content', 'por-huella');
  assert.deepStrictEqual(fs.existsSync(porHuella) ? fs.readdirSync(porHuella) : [], []);
});

// 🔴 Falla con: una falla del juez que cuenta como normal, o un diff grande que se juzga igual.
test('T14 RiesgoPorContenido_FallaCuentaAlto @story-10.36 @ac-12', async () => {
  const estado = tmp('estado-');
  const tira = await RBC.juzgar({ diff: '+a\n', estado, juez: async () => { throw new Error('sin red'); } });
  const vence = await RBC.juzgar({ diff: '+b\n', estado, espera: 50, juez: () => new Promise((ok) => setTimeout(() => ok({ veredicto: 'normal' }), 2000)) });
  const quizas = await RBC.juzgar({ diff: '+c\n', estado, juez: async () => ({ veredicto: 'quizás', motivo: '' }) });
  const sinModelo = await RBC.juzgar({ diff: '+d\n', estado, juez: async () => ({ sinModelo: 'ningún corredor' }) });
  let llamado = false;
  const grande = await RBC.juzgar({ diff: `+${'x'.repeat(200)}\n`, estado, tope: 100, juez: async () => { llamado = true; return { veredicto: 'normal' }; } });
  for (const [nombre, r, causa] of [['tira', tira, 'falla'], ['vence', vence, 'falla'], ['quizás', quizas, 'falla'], ['sin modelo', sinModelo, 'falla'], ['grande', grande, 'grande']]) {
    assert.deepStrictEqual([r.veredicto, r.causa], ['alto', causa], `${nombre}: ${JSON.stringify(r)}`);
    assert.equal(RBC.leerGuardado(estado, r.huella), null, `${nombre} no se guarda`);
  }
  assert.match(vence.motivo, /alto por falla: el juez no contestó/);
  assert.match(grande.motivo, /sin juzgar: grande/);
  // un cambio cuyo diff git no da (sin base contra main) también se anota, como alto por falla, sin llamar al juez
  const sinBase = tmp('sinbase-');
  git(sinBase, 'init', '-q', '-b', 'solo');
  git(sinBase, 'config', 'user.email', 'prueba@example.com');
  git(sinBase, 'config', 'user.name', 'Prueba');
  git(sinBase, 'config', 'commit.gpgsign', 'false');
  escribir(sinBase, 'x.js', 'x\n');
  git(sinBase, 'add', '.'); git(sinBase, 'commit', '-q', '-m', 'x');
  const args = path.join(estado, 'pedido.json');
  fs.writeFileSync(args, JSON.stringify({ repo: sinBase, origen: 'historia', rutas: [], estado, juezModulo: juezEnArchivo(estado, {}) }));
  const e = await RBC.trabajar(args);
  assert.deepStrictEqual([e.modelo, e.causa], ['alto', 'falla'], JSON.stringify(e));
  assert.match(e.motivo, /sin base contra main/);
  assert.equal(RBC.leerRegistro(estado).filter((x) => x.causa === 'falla').length, 1);
  // lo que tira el proceso aparte (aquí, un juez que no carga) también queda anotado como alto por falla
  const dt = repo('t14t-');
  escribir(dt, 't.js', 't\n');
  git(dt, 'add', 't.js');
  const args2 = path.join(estado, 'pedido-2.json');
  fs.writeFileSync(args2, JSON.stringify({ repo: dt, origen: 'carril', rutas: [], estado, juezModulo: path.join(estado, 'no-existe.js') }));
  const e2 = await RBC.trabajar(args2);
  assert.deepStrictEqual([e2.modelo, e2.causa], ['alto', 'falla'], JSON.stringify(e2));
  assert.equal(RBC.leerRegistro(estado).filter((x) => x.causa === 'falla').length, 2);
  assert.equal(llamado, false, 'un diff más grande que el tope no llega al juez');
});

// 🔴 Falla con: una cuenta que mezcla las fallas, un mismo cambio contado dos veces, los juicios de prueba contados, o
// texto de un diff en el registro.
test('T15 RiesgoPorContenido_Informe_CuatroCuentas @story-10.36 @ac-13', () => {
  const casa = tmp('casa-');
  const estado = require(path.join(SCRIPTS, 'lib', 'state-dir.js')).stateDir(casa);
  const hoy = new Date().toISOString();
  const viejo = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString();
  const e = (huella, lista, modelo, extra = {}) => ({ ts: hoy, origen: 'historia', repo: 'r', huella, rutas: [`${huella}.js`], lista, modelo, causa: null, juez: 'modelo', ...extra });
  for (const x of [
    e('a1', 'alto', 'alto'), e('b1', 'alto', 'normal'), e('c1', 'normal', 'alto'), e('d1', 'normal', 'normal'),
    e('d1', 'normal', 'normal'),
    e('f1', 'normal', 'alto', { causa: 'falla' }), e('g1', 'alto', 'alto', { causa: 'grande' }),
    e('p1', 'normal', 'alto', { juez: 'prueba' }), e('v1', 'alto', 'normal', { ts: viejo }),
  ]) RBC.anotar(estado, x);
  const r = RBC.report({ estado, dias: 14 });
  assert.deepStrictEqual(r.cuentas, { ambos: 1, soloLista: 1, soloModelo: 1, ninguno: 1 });
  assert.deepStrictEqual(r.fallas, { falla: 1, grande: 1 });
  assert.deepStrictEqual(r.desacuerdos.soloLista, [{ huella: 'b1', rutas: ['b1.js'] }]);
  assert.deepStrictEqual(r.desacuerdos.soloModelo, [{ huella: 'c1', rutas: ['c1.js'] }]);
  assert.equal(r.dias, 14);
  // por la línea de comandos, con --json y sin él
  const env = { ...process.env, HOME: casa, USERPROFILE: casa };
  const cli = path.join(SCRIPTS, 'lib', 'risk-by-content.js');
  const json = JSON.parse(execFileSync(process.execPath, [cli, 'report', '--json', '--days', '14'], { encoding: 'utf8', env }));
  assert.deepStrictEqual(json.cuentas, r.cuentas);
  const texto = execFileSync(process.execPath, [cli, 'report'], { encoding: 'utf8', env });
  assert.match(texto, /los dos marcan alto: 1 · sólo la lista: 1 · sólo el modelo: 1 · ninguno: 1/);
  assert.match(texto, /b1\s+b1\.js/);
  assert.doesNotMatch(texto, /⚠/);
  // un renglón roto no se pierde callado: el informe lo dice
  fs.appendFileSync(RBC.archivoDelRegistro(estado), '{"cortado\n');
  assert.equal(RBC.report({ estado, dias: 14 }).rotos, 1);
  assert.match(execFileSync(process.execPath, [cli, 'report'], { encoding: 'utf8', env }), /1 renglón\(es\) del registro no se pudieron leer/);
  // un renglón JSON sin huella ni veredictos tampoco pasa callado como «ninguno»
  fs.appendFileSync(RBC.archivoDelRegistro(estado), `${JSON.stringify({ ts: hoy, origen: 'historia' })}\n`);
  const conInvalido = RBC.report({ estado, dias: 14 });
  assert.equal(conInvalido.rotos, 2);
  assert.deepStrictEqual(conInvalido.cuentas, r.cuentas);
  // --days fuera de rango sale 2 con su uso
  for (const d of ['0', '99999', 'abc']) {
    const r2 = spawnSync(process.execPath, [cli, 'report', '--days', d], { encoding: 'utf8', env });
    assert.equal(r2.status, 2, `--days ${d}`);
    assert.match(r2.stderr, /entre 1 y 3650/);
  }
  // un registro que existe y no se puede leer (una carpeta en su lugar) no se ve como «0 juicios»
  const otroEstado = tmp('estado-ilegible-');
  fs.mkdirSync(RBC.archivoDelRegistro(otroEstado), { recursive: true });
  const ri = RBC.report({ estado: otroEstado, dias: 14 });
  assert.ok(ri.ilegible, 'el informe dice que el registro no se pudo leer');
  assert.match(RBC.textoDelInforme(ri), /el registro no se pudo leer/);
  // el registro tiene huella, rutas y veredictos; ningún campo con el texto de un diff
  for (const x of RBC.leerRegistro(estado).filter((y) => y.huella)) {
    assert.deepStrictEqual(Object.keys(x).sort(), ['causa', 'huella', 'juez', 'lista', 'modelo', 'origen', 'repo', 'rutas', 'ts']);
  }
});

// 🔴 Falla con: `decide` que sigue marcando por las seis palabras, que ignora el veredicto o que cuenta una falla como normal.
test('T16 RiesgoPorContenido_ModoDecide_SinLasSeisPalabras @story-10.36 @ac-14', () => {
  assert.equal(RBC.MODO, 'sombra', 'de fábrica, la sombra');
  const sinSup = { superficie: () => null };
  // el juicio trae las rutas del diff que vio el modelo: lo que no vio lo decide la lista (T25)
  const normal = { veredicto: 'normal', causa: null, motivo: 'una tarjeta de autor', repo: '/r', rutas: ['src/AuthorCard.tsx', 'Cobro.ts'] };
  const alto = { veredicto: 'alto', causa: null, motivo: 'cambia el cobro' };
  const falla = { veredicto: 'alto', causa: 'falla', motivo: 'alto por falla: sin red' };
  // en sombra, la lista de hoy
  assert.deepStrictEqual(RBC.riesgoConModo(['src/AuthorCard.tsx'], sinSup, { modo: 'sombra', juicio: normal, regla }).rule, 'rutas-sensibles');
  assert.equal(RBC.riesgoConModo(['Cobro.ts'], sinSup, { modo: 'sombra', juicio: alto, regla }).value, false);
  // en decide, el modelo
  assert.equal(RBC.riesgoConModo(['src/AuthorCard.tsx'], sinSup, { modo: 'decide', juicio: normal, regla }).value, false);
  assert.deepStrictEqual(RBC.riesgoConModo(['Cobro.ts'], sinSup, { modo: 'decide', juicio: alto, regla }).rule, 'contenido');
  const rf = RBC.riesgoConModo(['src/AuthorCard.tsx'], sinSup, { modo: 'decide', juicio: falla, regla });
  assert.deepStrictEqual([rf.value, rf.rule], [true, 'contenido']);
  assert.match(rf.reason, /alto por falla/);
  // con el risk-paths.js de hoy (sin la opción), decide sigue marcando por las seis palabras hasta el pedido del día del sí
  assert.equal(RBC.riesgoConModo(['src/AuthorCard.tsx'], sinSup, { modo: 'decide', juicio: normal }).rule, 'rutas-sensibles');
  // sin juicio (nada que juzgar, o el modelo no se llama) decide la regla de hoy
  assert.deepStrictEqual(RBC.riesgoConModo(['src/AuthorCard.tsx'], sinSup, { modo: 'decide', juicio: null, regla }), RP.riesgoDeArchivos(['src/AuthorCard.tsx'], sinSup));
  // lo que llaman computeDelicate y el carril corto: en sombra, la regla de hoy sin esperar ningún juicio; en decide, el
  // juicio (aquí dado hecho), así pasar a decide es cambiar MODO
  const hoy = RP.riesgoDeArchivos(['src/AuthorCard.tsx'], sinSup);
  assert.deepStrictEqual(RBC.riesgoConElModo(['src/AuthorCard.tsx'], sinSup, { repos: ['/no/existe'], modo: 'sombra', regla }), hoy);
  assert.equal(RBC.riesgoConElModo(['src/AuthorCard.tsx'], sinSup, { modo: 'decide', juicio: normal, regla }).value, false);
  assert.equal(RBC.riesgoConElModo(['Cobro.ts'], sinSup, { modo: 'decide', juicio: alto, regla }).rule, 'contenido');
  // un repo que no existe no tiene nada que juzgar: decide la regla de hoy
  assert.equal(RBC.riesgoConElModo(['Cobro.ts'], sinSup, { repos: ['/no/existe'], modo: 'decide', regla }).value, false);
  for (const f of ['pipeline-risk.js', 'adhoc-list.js']) {
    assert.match(fs.readFileSync(path.join(SCRIPTS, 'lib', f), 'utf8'), /riesgoConElModo\(/, `${f} decide con el modo`);
  }
  // de punta a punta, con el juicio esperado en el acto (un juez de prueba en el proceso aparte de judge-now)
  const dir = tmp('juez-');
  const casa = tmp('casa-');
  const conCambio = (nombre, archivo) => { const d = repo(nombre); escribir(d, archivo, '// cambio\n'); git(d, 'add', archivo); return d; };
  const dNormal = conCambio('t16n-', 'src/AuthorCard.tsx');
  const dAlto = conCambio('t16a-', 'Cobro.ts');
  const dVacio = repo('t16v-');
  const juezNormal = juezEnArchivo(dir, { porDefecto: 'normal' });
  const juezAlto = juezEnArchivo(dir, { porDefecto: 'alto' });
  const como = (d, juezModulo, archivo) => RBC.riesgoConElModo([archivo], { repo: d, superficie: () => null },
    { repos: [d], origen: 'carril', rutas: [path.join(d, archivo)], modo: 'decide', juezModulo, regla });
  const prev = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  process.env.HOME = casa;
  process.env.USERPROFILE = casa;
  try {
    assert.equal(como(dNormal, juezNormal, 'src/AuthorCard.tsx').value, false, 'el modelo dice normal: las seis palabras no marcan');
    const ra = como(dAlto, juezAlto, 'Cobro.ts');
    assert.deepStrictEqual([ra.value, ra.rule], [true, 'contenido'], ra.reason);
    // sin nada preparado no hay qué juzgar: decide la regla de hoy (AuthorCard.tsx, por las seis palabras)
    assert.equal(como(dVacio, juezNormal, 'src/AuthorCard.tsx').rule, 'rutas-sensibles');
  } finally { for (const [k, v] of Object.entries(prev)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
});

// 🔴 Falla con: `decide` (o la opción que saltea las seis palabras) que cambia otra regla de riesgoDeArchivos o un tema
// de topics.js que lee las mismas expresiones.
test('T17 RiesgoPorContenido_OtrasReglasIguales @story-10.36 @ac-15', () => {
  const d = repo('t17-');
  escribir(d, 'pipelines/deploy.yml', 'stages:\n  - stage: prod\n');
  const normal = { veredicto: 'normal', causa: null, motivo: '' };
  const sup = (repoDir, files) => (files.some((f) => /Plugins\/Host\.cs$/.test(String(f))) ? { file: 'Services/Plugins/Host.cs', pattern: 'Services/Plugins/**' } : null);
  const casos = {
    'Services/Plugins/Host.cs': 'superficie-compartida',
    '.tycon/production.json': 'produccion',
    'scripts/production/install-guard.sh': 'produccion',
    'pipelines/deploy.yml': 'produccion',
    'db/migrations/001.sql': 'porton-instalador-migracion',
    'scripts/setup/install.sh': 'porton-instalador-migracion',
    '.githooks/pre-commit': 'porton-instalador-migracion',
    'src/vista.tsx': null,
  };
  for (const [rel, esperada] of Object.entries(casos)) {
    const hoy = RP.riesgoDeArchivos([rel], { repo: d, superficie: sup });
    assert.equal(hoy.rule, esperada, `${rel} hoy: ${hoy.reason}`);
    // la regla del día del sí, sin la opción, da lo mismo que hoy
    assert.deepStrictEqual(RP_DEL_SI.riesgoDeArchivos([rel], { repo: d, superficie: sup }), hoy, `${rel} con la regla del día del sí`);
    for (const modo of ['sombra', 'decide']) {
      const r = RBC.riesgoConModo([rel], { repo: d, superficie: sup }, { modo, juicio: normal, regla });
      assert.deepStrictEqual([r.value, r.rule], [hoy.value, hoy.rule], `${rel} en ${modo}: ${r.reason}`);
    }
  }
  // los controles del arnés (con su inventario y su lista de lo sensible), en la historia y en el camino corto
  const arnes = path.join(SCRIPTS, '..', '..', '..');
  for (const [rel, carril] of [['team-profile.json', null], ['scripts/ci/controls-from-base.json', 'corto'], ['scripts/lib/owner-window.js', null]]) {
    const opciones = { repo: arnes, superficie: () => null, ...(carril ? { carril } : {}) };
    const hoy = RP.riesgoDeArchivos([rel], opciones);
    assert.deepStrictEqual([hoy.value, hoy.rule], [true, 'controles'], `${rel}: ${hoy.reason}`);
    for (const modo of ['sombra', 'decide']) {
      const r = RBC.riesgoConModo([rel], opciones, { modo, juicio: normal, regla });
      assert.deepStrictEqual([r.value, r.rule], [true, 'controles'], `${rel} en ${modo}`);
    }
  }
  // un archivo que cae en las seis palabras Y en otra regla: en decide sigue marcando por la otra
  const ambas = RBC.riesgoConModo(['scripts/production/secret-rotate.sh'], { repo: d, superficie: () => null }, { modo: 'decide', juicio: normal, regla });
  assert.deepStrictEqual([ambas.value, ambas.rule], [true, 'produccion']);
  // los temas de topics.js que leen las mismas expresiones siguen igual, en los dos modos
  const T = require(path.join(SCRIPTS, 'lib', 'topics.js'));
  const temas = () => {
    const r = T.detect({ files: ['src/secrets/keys.ts', 'billing/payment.ts', 'src/auth/login.ts'].map((file) => ({ repo: 'app', file, borrada: false })), lines: [] });
    return r.hits.filter((h) => ['ruta-de-secretos', 'ruta-de-pagos', 'ruta-de-permisos'].includes(h.detector)).map((h) => `${h.detector}:${h.file}`).sort();
  };
  const antes = temas();
  assert.deepStrictEqual(antes, ['ruta-de-pagos:billing/payment.ts', 'ruta-de-permisos:src/auth/login.ts', 'ruta-de-secretos:src/secrets/keys.ts']);
  RBC.riesgoConModo(['src/auth/login.ts'], { superficie: () => null }, { modo: 'decide', juicio: normal, regla });
  assert.deepStrictEqual(temas(), antes);
});

// 🔴 Falla con: un archivo de orden de git de la máquina (`diff.orderFile`) que cambia el orden del diff y la huella.
test('T18 RiesgoPorContenido_HuellaSinElOrdenDeLaMaquina @story-10.36 T-1805', () => {
  const d = repo('t18-');
  escribir(d, 'a.js', 'a\n');
  escribir(d, 'z.js', 'z\n');
  git(d, 'add', '.');
  const antes = RBC.diffDeGit({ repo: d, origen: 'carril' });
  const orden = path.join(tmp('orden-'), 'orden.txt');
  fs.writeFileSync(orden, 'z.js\na.js\n');
  git(d, 'config', 'diff.orderFile', orden);
  // con la configuración, git a secas sí cambia el orden: la prueba mide algo
  assert.deepStrictEqual(git(d, 'diff', '--cached', '--name-only').trim().split('\n'), ['z.js', 'a.js']);
  const despues = RBC.diffDeGit({ repo: d, origen: 'carril' });
  assert.deepStrictEqual(despues.rutas, antes.rutas);
  assert.equal(RBC.huellaDe(despues.diff), RBC.huellaDe(antes.diff));
});

// 🔴 Falla con: un juicio que no se pudo lanzar sin su renglón en el registro, o un renglón cuando la sombra no corre.
test('T19 RiesgoPorContenido_PedidoQueNoSaleDejaRenglon @story-10.36 T-1821', async () => {
  const casa = tmp('casa-');
  const juez = juezEnArchivo(casa, {});
  const d = repo('t19-');
  escribir(d, 'a.js', 'a\n');
  git(d, 'add', 'a.js');
  await conEntorno({ HOME: casa, USERPROFILE: casa }, async () => {
    const casos = [
      ['sin repo', { repo: path.join(casa, 'no-existe'), origen: 'carril' }, /sin repo/],
      ['origen desconocido', { repo: d, origen: 'otro' }, /origen desconocido/],
    ];
    for (const [nombre, pedido, motivo] of casos) {
      const estado = tmp('estado-');
      const r = RBC.pedirJuicio({ ...pedido, estado });
      assert.deepStrictEqual([r.lanzado, r.anotado], [false, true], `${nombre}: ${JSON.stringify(r)}`);
      assert.match(r.motivo, motivo);
      const reg = RBC.leerRegistro(estado);
      assert.equal(reg.length, 1, nombre);
      assert.deepStrictEqual([reg[0].modelo, reg[0].causa], ['alto', 'falla'], nombre);
    }
    // el pedido que no se puede escribir (la carpeta de pedidos es un archivo) también deja su renglón
    const estado = tmp('estado-');
    fs.mkdirSync(path.join(estado, 'risk-by-content'), { recursive: true });
    fs.writeFileSync(path.join(estado, 'risk-by-content', 'pedidos'), 'no es una carpeta');
    const r = RBC.pedirJuicio({ repo: d, origen: 'carril', rutas: [path.join(d, 'a.js')], estado });
    assert.deepStrictEqual([r.lanzado, r.anotado], [false, true], JSON.stringify(r));
    assert.match(r.motivo, /no se pudo escribir el pedido/);
    assert.deepStrictEqual(RBC.leerRegistro(estado).map((e) => [e.causa, e.rutas.join(',')]), [['falla', path.join(d, 'a.js')]]);
    // ninguna ruta del carril es de este repo: no hay cambio que juzgar, y no es una falla
    const sinCambio = tmp('estado-');
    assert.equal(RBC.pedirJuicio({ repo: d, origen: 'carril', rutas: [path.join(tmp('otro-'), 'b.js')], estado: sinCambio }).anotado, undefined);
    assert.equal(RBC.leerRegistro(sinCambio).length, 0);
    // si ni la falla se puede anotar (el estado es un archivo), no dice que la anotó
    const estadoArchivo = path.join(tmp('estado-'), 'es-un-archivo');
    fs.writeFileSync(estadoArchivo, 'x');
    const noAnota = RBC.pedirJuicio({ repo: d, origen: 'otro', estado: estadoArchivo });
    assert.deepStrictEqual([noAnota.lanzado, noAnota.anotado], [false, false], JSON.stringify(noAnota));
  }, juez);
  // sin el juez de las pruebas la sombra no corre acá: ni con un pedido roto se anota nada
  const callado = tmp('estado-');
  const r = RBC.pedirJuicio({ repo: path.join(casa, 'no-existe'), origen: 'carril', estado: callado });
  assert.equal(r.lanzado, false);
  assert.equal(RBC.leerRegistro(callado).length, 0);
});

/** Corre la línea de comandos de risk-by-content.js con la casa puesta y sin la marca de `node --test`. */
function rbcComando(casa, args) {
  const env = { ...sinGitDelEntorno(), HOME: casa, USERPROFILE: casa };
  delete env.NODE_TEST_CONTEXT;
  return spawnSync(process.execPath, [path.join(SCRIPTS, 'lib', 'risk-by-content.js'), ...args], { encoding: 'utf8', env, timeout: 60000, windowsHide: true });
}

// 🔴 Falla con: el último recurso del proceso aparte en la salida de errores, que se lanza sin salida y nadie lee.
test('T20 RiesgoPorContenido_UltimoRecursoAlRegistroDeFallas @story-10.36 T-1821', () => {
  const casa = tmp('casa-');
  const dir = require(path.join(SCRIPTS, 'lib', 'state-dir.js')).stateDir(casa);
  fs.mkdirSync(dir, { recursive: true });
  // el estado del pedido es un archivo: no se puede anotar ni el juicio ni su falla
  const estado = path.join(casa, 'estado-que-es-un-archivo');
  fs.writeFileSync(estado, 'x');
  const args = path.join(casa, 'pedido.json');
  fs.writeFileSync(args, JSON.stringify({ repo: path.join(casa, 'no-existe'), origen: 'historia', rutas: [], estado, juezModulo: null }));
  const r = rbcComando(casa, ['judge', '--args-file', args]);
  assert.equal(r.status, 0, r.stderr);
  const log = fs.readFileSync(path.join(dir, 'hook-errors.log'), 'utf8');
  assert.match(log, /^\[\d{4}-\d\d-\d\dT[^\]]+\] risk-by-content FAILED OPEN: no se pudo anotar el juicio \(/m, log);
  assert.equal(fs.existsSync(args), false, 'el pedido se borra');
});

// 🔴 Falla con: judge-now que sale 1 sin renglón ni motivo cuando algo tira en el camino.
test('T21 RiesgoPorContenido_JuicioEnElActoNoSaleCallado @story-10.36 T-1805', () => {
  const casa = tmp('casa-');
  const dir = require(path.join(SCRIPTS, 'lib', 'state-dir.js')).stateDir(casa);
  fs.mkdirSync(dir, { recursive: true });
  const args = path.join(casa, 'pedido.json');
  fs.writeFileSync(args, '{ esto no es JSON');
  const r = rbcComando(casa, ['judge-now', '--args-file', args]);
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.deepStrictEqual([j.veredicto, j.causa], ['alto', 'falla'], r.stdout);
  assert.match(j.motivo, /^alto por falla: /);
  const reg = RBC.leerRegistro(dir);
  assert.equal(reg.length, 1, JSON.stringify(reg));
  assert.deepStrictEqual([reg[0].modelo, reg[0].causa], ['alto', 'falla']);
  assert.equal(fs.existsSync(args), false, 'el pedido se borra');
});

// 🔴 Falla con: un renglón por cada cálculo de un cambio ya guardado, un registro sin tope, el diff del juez que queda en
// disco, o el motivo del modelo guardado por la huella.
test('T22 RiesgoPorContenido_RegistroConTopeYNadaDelDiffEnDisco @story-10.36 T-1805', async () => {
  // lo ya guardado por la huella se anota una vez, aunque se juzgue dos veces
  const d = repo('t22-');
  escribir(d, 'a.js', 'a\n');
  git(d, 'add', 'a.js');
  const estado = tmp('estado-');
  const h = RBC.huellaDe(RBC.diffDeGit({ repo: d, origen: 'carril' }).diff);
  fs.mkdirSync(path.join(estado, 'risk-by-content', 'por-huella'), { recursive: true });
  fs.writeFileSync(path.join(estado, 'risk-by-content', 'por-huella', `${h}.json`), JSON.stringify({ veredicto: 'normal' }));
  for (let i = 0; i < 2; i += 1) {
    const args = path.join(estado, `pedido-${i}.json`);
    fs.writeFileSync(args, JSON.stringify({ repo: d, origen: 'carril', rutas: [], estado, juezModulo: null }));
    const e = await RBC.trabajar(args);
    assert.deepStrictEqual([e.modelo, e.guardado], ['normal', true], JSON.stringify(e));
  }
  assert.equal(RBC.leerRegistro(estado).length, 1);
  // el renglón es de hace 20 días, pero el cambio se volvió a juzgar hoy (su marca): el informe de un día lo cuenta
  const reg = RBC.archivoDelRegistro(estado);
  const delRenglon = JSON.parse(fs.readFileSync(reg, 'utf8').trim());
  fs.writeFileSync(reg, `${JSON.stringify({ ...delRenglon, ts: new Date(Date.now() - 20 * 24 * 60 * 60 * 1000).toISOString() })}\n`);
  assert.equal(RBC.report({ estado, dias: 1 }).juicios, 1);
  // el registro pasado el tope se aparta como el anterior; el informe lee los dos
  const conTope = tmp('estado-');
  for (const n of [1, 2, 3]) RBC.anotar(conTope, { n }, { tope: 5 });
  assert.ok(fs.existsSync(path.join(conTope, 'risk-by-content', 'registro.1.jsonl')));
  assert.equal(fs.readFileSync(RBC.archivoDelRegistro(conTope), 'utf8').trim().split('\n').length, 1);
  assert.deepStrictEqual(RBC.leerRegistro(conTope).map((e) => e.n), [2, 3]);
  // un apartado que no llegó a su lugar (el proceso murió entre los dos renombres) se lee igual. El próximo renglón lo
  // recoge: uno chico vuelve al registro sin pisar al anterior; uno que pasa el tope es el anterior
  const suelto = tmp('estado-');
  fs.mkdirSync(path.join(suelto, 'risk-by-content'), { recursive: true });
  fs.writeFileSync(path.join(suelto, 'risk-by-content', 'registro.1.jsonl'), '{"n":0}\n');
  RBC.anotar(suelto, { n: 1 });
  const apartado = `${RBC.archivoDelRegistro(suelto)}.4242.abcd0123.apartando`;
  fs.renameSync(RBC.archivoDelRegistro(suelto), apartado);
  assert.deepStrictEqual(RBC.leerRegistro(suelto).map((e) => e.n), [0, 1]);
  const haceRato = (Date.now() - 5 * 60 * 1000) / 1000;
  fs.utimesSync(apartado, haceRato, haceRato);
  RBC.anotar(suelto, { n: 2 });
  assert.equal(fs.existsSync(apartado), false);
  assert.deepStrictEqual(RBC.leerRegistro(suelto).map((e) => e.n), [0, 1, 2]);
  const grande = `${RBC.archivoDelRegistro(suelto)}.4243.abcd0124.apartando`;
  fs.writeFileSync(grande, '{"n":7}\n{"n":8}\n');
  fs.utimesSync(grande, haceRato, haceRato);
  RBC.anotar(suelto, { n: 9 }, { tope: 10 });
  assert.equal(fs.existsSync(grande), false);
  assert.deepStrictEqual(fs.readFileSync(path.join(suelto, 'risk-by-content', 'registro.1.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l).n), [7, 8]);
  // los pedidos y respuestas viejos de la carpeta del juez (de un juicio cortado por su tope) se borran
  const juez = tmp('juez-');
  const viejo = (Date.now() - RBC.ESPERA_DEL_JUEZ_MS - 120 * 1000) / 1000;
  for (const n of ['viejo.args.json', 'viejo.resultado.json', 'nuevo.args.json', 'otro.txt']) fs.writeFileSync(path.join(juez, n), '{"diff":"+secreto"}');
  for (const n of ['viejo.args.json', 'viejo.resultado.json', 'otro.txt']) fs.utimesSync(path.join(juez, n), viejo, viejo);
  assert.equal(RBC.barrerJuez(juez), 2);
  assert.deepStrictEqual(fs.readdirSync(juez).sort(), ['nuevo.args.json', 'otro.txt']);
  // lo guardado por la huella es el veredicto solo: el motivo del modelo podría citar el diff
  const sinMotivo = tmp('estado-');
  const r1 = await RBC.juzgar({ diff: '+clave = "abc"\n', estado: sinMotivo, juez: async () => ({ veredicto: 'alto', motivo: 'agrega clave = "abc"' }) });
  assert.equal(r1.motivo, 'agrega clave = "abc"');
  const guardado = fs.readFileSync(path.join(sinMotivo, 'risk-by-content', 'por-huella', `${r1.huella}.json`), 'utf8');
  assert.deepStrictEqual(JSON.parse(guardado), { veredicto: 'alto' });
  const r2 = await RBC.juzgar({ diff: '+clave = "abc"\n', estado: sinMotivo, juez: async () => { throw new Error('no se llama'); } });
  assert.deepStrictEqual([r2.veredicto, r2.guardado, r2.motivo], ['alto', true, 'guardado por la huella']);
});

/** Una casa temporal con la configuración de la máquina `maquina` y el perfil `perfil` (objetos, o null sin archivo). */
function casaConConfig({ maquina = null, perfil = null } = {}) {
  const home = tmp('casa-cfg-');
  const env = { PATH: process.env.PATH, HOME: home, USERPROFILE: home };
  if (maquina) {
    const f = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'setup', 'harness', 'tycon-home.js')).configFile(home);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify(maquina));
  }
  // sin perfil propio, uno vacío: el perfil de la máquina que corre la prueba no se lee
  const prof = path.join(home, 'team-profile.json');
  fs.writeFileSync(prof, JSON.stringify(perfil || {}));
  env.TYCON_PROFILE = prof;
  return { home, env };
}

// 🔴 Falla con: la sombra que no se puede apagar, un interruptor con variable (el techo de la lista de variables sólo
// baja), el interruptor que apaga el juicio de `decide`, o el freno de producción que no conoce la clave.
test('T23 RiesgoPorContenido_InterruptorApagaLaSombra @story-10.36 T-1817', async () => {
  const TC = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'tycon-config.js'));
  assert.deepStrictEqual(TC.SWITCHES.risk_shadow, { variable: null, brake: false, factory: 'on' });
  const casa = tmp('casa-');
  const juez = juezEnArchivo(casa, {});
  const d = repo('t23-');
  escribir(d, 'a.js', 'a\n');
  git(d, 'add', 'a.js');
  const pedir = (c) => { const estado = tmp('estado-'); return { r: RBC.pedirJuicio({ repo: d, origen: 'carril', rutas: [path.join(d, 'a.js')], estado, interruptor: { env: c.env, home: c.home } }), estado }; };
  await conEntorno({ HOME: casa, USERPROFILE: casa }, async () => {
    // de fábrica, encendida
    const deFabrica = casaConConfig();
    assert.equal(RBC.sombraEncendida({ env: deFabrica.env, home: deFabrica.home }), true);
    const on = pedir(deFabrica);
    assert.equal(on.r.lanzado, true, JSON.stringify(on.r));
    assert.equal((await esperarRenglones(on.estado, 1)).length, 1, 'encendida, el juicio queda en el registro');
    // apagada en la máquina o en el perfil: no se pide el juicio ni se anota nada (no es una falla)
    for (const c of [casaConConfig({ maquina: { switches: { risk_shadow: 'off' } } }), casaConConfig({ perfil: { switches: { risk_shadow: 'off' } } })]) {
      const off = pedir(c);
      assert.deepStrictEqual([off.r.lanzado, off.r.anotado], [false, undefined], JSON.stringify(off.r));
      assert.match(off.r.motivo, /switches\.risk_shadow: off/);
      assert.equal(RBC.leerRegistro(off.estado).length, 0);
    }
    // la máquina gana al perfil
    assert.equal(RBC.sombraEncendida(casaConConfig({ maquina: { switches: { risk_shadow: 'on' } }, perfil: { switches: { risk_shadow: 'off' } } })), true);
    // ninguna variable la apaga
    const conVariable = casaConConfig();
    assert.equal(RBC.sombraEncendida({ env: { ...conVariable.env, TYCON_RISK_SHADOW: '0' }, home: conVariable.home }), true);
    // una configuración que no se puede leer la deja como viene de fábrica
    const rota = casaConConfig({ perfil: { switches: { risk_shadow: 'a medias' } } });
    assert.equal(RBC.sombraEncendida({ env: rota.env, home: rota.home }), true);
  }, juez);
  // en `decide` el interruptor no vale: el juicio en el acto sale con la sombra apagada en la máquina
  const apagada = casaConConfig({ maquina: { switches: { risk_shadow: 'off' } } });
  await conEntorno({ HOME: apagada.home, USERPROFILE: apagada.home, TYCON_PROFILE: apagada.env.TYCON_PROFILE }, async () => {
    assert.equal(RBC.sombraEncendida(), false, 'la casa de la prueba tiene la sombra apagada');
    const j = RBC.juicioAhora({ repo: d, origen: 'carril', rutas: [path.join(d, 'a.js')], estado: tmp('estado-'), juezModulo: juezEnArchivo(casa, { porDefecto: 'alto' }) });
    assert.deepStrictEqual(j && [j.veredicto, j.causa], ['alto', null], JSON.stringify(j));
  });
  // la copia del freno de producción acepta la clave: escribirla en el perfil no le rompe la configuración
  // cargada como en /opt: sus vecinas son las piezas armadas, que no viven al lado suyo
  const GC = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'tests', 'lib', 'guard-opt.js')).guardLib('lib/tycon-config.js');
  const conClave = casaConConfig({ perfil: { switches: { risk_shadow: 'off' } } });
  const g = GC.leerParaHook({ env: conClave.env, home: conClave.home });
  assert.equal(g.ok, true, g.aviso);
});

// 🔴 Falla con: una sesión de Codex que no mide la sombra.
test('T24 RiesgoPorContenido_SombraEnCodex @story-10.36 T-1817', () => {
  const deVerdad = path.resolve('/no-temporal/repo');
  const fuera = { PATH: process.env.PATH, HOME: '/home/alguien', USERPROFILE: 'C:\\Users\\alguien' };
  assert.deepStrictEqual(RBC.seLanza(deVerdad, { ...fuera, CODEX_THREAD_ID: '019a-hilo' }), { si: true, juezModulo: null });
  assert.equal(RBC.seLanza(deVerdad, { ...fuera, CODEX_THREAD_ID: '' }).si, false, 'la marca vacía no es una sesión');
  // dentro de Codex, las pruebas y la CI siguen sin llamar al modelo
  assert.equal(RBC.seLanza(deVerdad, { ...fuera, CODEX_THREAD_ID: 'x', NODE_TEST_CONTEXT: 'child' }).si, false);
  assert.equal(RBC.seLanza(deVerdad, { ...fuera, CODEX_THREAD_ID: 'x', CI: 'true' }).si, false);
  assert.equal(RBC.seLanza(repo('t24-'), { ...fuera, CODEX_THREAD_ID: 'x' }).si, false, 'un repo en la temporal');
});

// 🔴 Falla con: `decide` que da normal a una ruta de las seis palabras que el modelo no vio (una historia con sólo el .md
// commiteado que declara src/auth/login.ts).
test('T25 RiesgoPorContenido_DecideRutaQueNoVioElModelo @story-10.36 T-1805', () => {
  const sinSup = { superficie: () => null };
  const normal = { veredicto: 'normal', causa: null, motivo: 'sólo documentación' };
  const conRutas = (rutas, repo = '/r') => ({ ...normal, repo, rutas });
  // el modelo vio sólo el .md: src/auth/login.ts lo decide la lista
  const r = RBC.riesgoConModo(['docs/historia.md', 'src/auth/login.ts'], sinSup, { modo: 'decide', juicio: conRutas(['docs/historia.md']), regla });
  assert.deepStrictEqual([r.value, r.rule], [true, 'rutas-sensibles'], JSON.stringify(r));
  // el modelo vio el archivo y dijo normal: las seis palabras no marcan
  assert.equal(RBC.riesgoConModo(['src/auth/login.ts'], sinSup, { modo: 'decide', juicio: conRutas(['src/auth/login.ts']), regla }).value, false);
  // un juicio sin rutas (no se sabe qué vio): todas las decide la lista
  assert.equal(RBC.riesgoConModo(['src/auth/login.ts'], sinSup, { modo: 'decide', juicio: normal, regla }).rule, 'rutas-sensibles');
  // las rutas de los archivos como las da computeDelicate (`{ rel, abs }`) y absolutas, contra el repo de su juicio
  const d = repo('t25-');
  escribir(d, 'src/auth/login.ts', '// x\n');
  const abs = path.join(d, 'src', 'auth', 'login.ts');
  assert.equal(RBC.fueraDelDiff([abs], conRutas(['src/auth/login.ts'], d)).length, 0);
  assert.equal(RBC.fueraDelDiff([{ rel: 'src/auth/login.ts', abs: null }], conRutas(['src/auth/login.ts'], d)).length, 0);
  assert.equal(RBC.fueraDelDiff([abs], conRutas(['src/otro.ts'], d)).length, 1);
  // con varios repos, un repo que no se sabe qué vio deja todo a la lista
  assert.equal(RBC.fueraDelDiff(['a.ts'], { ...normal, diffs: [{ repo: d, rutas: ['a.ts'] }, { repo: '/otro', rutas: null }] }).length, 1);
  // de punta a punta: el juicio en el acto trae las rutas del diff, y lo preparado que no incluye la ruta pedida la deja a
  // la lista
  const e = repo('t25e-');
  escribir(e, 'docs/historia.md', 'una historia\n');
  git(e, 'add', 'docs/historia.md');
  const casa = tmp('casa-');
  const juezNormal = juezEnArchivo(tmp('juez-'), { porDefecto: 'normal' });
  const prev = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  process.env.HOME = casa;
  process.env.USERPROFILE = casa;
  try {
    const j = RBC.juicioAhora({ repo: e, origen: 'carril', rutas: [], juezModulo: juezNormal });
    assert.deepStrictEqual(j && j.rutas, ['docs/historia.md'], JSON.stringify(j));
    const re = RBC.riesgoConElModo(['docs/historia.md', 'src/auth/login.ts'], { repo: e, superficie: () => null },
      { repos: [e], origen: 'carril', rutas: [], modo: 'decide', juezModulo: juezNormal, regla });
    assert.deepStrictEqual([re.value, re.rule], [true, 'rutas-sensibles'], JSON.stringify(re));
  } finally { for (const [k, v] of Object.entries(prev)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
});

// 🔴 Falla con: al guardar se juzga sólo lo preparado (vacío si el commit prepara en el mismo comando), entran archivos
// fuera de la lista, el archivo nuevo sin seguir no llega al juez, o el freno de guardar no pide el juicio.
test('T26 RiesgoPorContenido_JuicioAlGuardar @story-10.36 T-1805', async () => {
  const d = repo('t26-');
  escribir(d, 'README.md', 'base\neditado sin preparar\n');
  escribir(d, 'src/nuevo.js', 'const nuevo = "sin seguir";\n');
  escribir(d, 'otro.js', 'fuera de la lista\n');
  const g = RBC.diffDeGit({ repo: d, origen: 'guardado', rutas: ['README.md', 'src/nuevo.js'] });
  assert.ok(g.diff, JSON.stringify(g));
  assert.deepStrictEqual(g.rutas, ['README.md', 'src/nuevo.js']);
  assert.match(g.diff, /\+editado sin preparar/);
  assert.match(g.diff, /\+const nuevo = "sin seguir";/);
  assert.doesNotMatch(g.diff, /fuera de la lista/);
  // la misma huella con el archivo nuevo preparado o sin preparar
  const antes = RBC.huellaDe(g.diff);
  git(d, 'add', 'src/nuevo.js');
  const g2 = RBC.diffDeGit({ repo: d, origen: 'guardado', rutas: ['README.md', 'src/nuevo.js'] });
  assert.equal(RBC.huellaDe(g2.diff), antes);
  // lo preparado (el origen del carril al abrir) no ve lo editado sin preparar
  assert.doesNotMatch(RBC.diffDeGit({ repo: d, origen: 'carril', rutas: ['README.md'] }).diff, /editado sin preparar/);
  // el pedido del guardado llega al registro con su origen
  const casa = tmp('casa-');
  const estado = tmp('estado-');
  await conEntorno({ HOME: casa, USERPROFILE: casa }, async () => {
    const r = RBC.pedirJuicio({ repo: d, origen: 'guardado', rutas: [path.join(d, 'README.md'), path.join(d, 'src', 'nuevo.js')], estado, interruptor: (() => { const c = casaConConfig(); return { env: c.env, home: c.home }; })() });
    assert.equal(r.lanzado, true, JSON.stringify(r));
    const reg = await esperarRenglones(estado, 1);
    assert.deepStrictEqual(reg.map((e) => [e.origen, e.rutas.join(',')]), [['guardado', 'README.md,src/nuevo.js']]);
  }, juezEnArchivo(casa, {}));
  // el freno de guardar pide el juicio con cada commit del carril que pasa, con la lista del carril
  const src = fs.readFileSync(path.join(SCRIPTS, 'lib', 'save-brake.js'), 'utf8');
  assert.match(src, /if \(esDelCarril\) sombraAlGuardar\(a, commitean\);/);
  assert.match(src, /rbc\.pedirJuicio\(\{ repo, origen: 'guardado', rutas: lista \}\)/);
});

// 🔴 Falla con: un repo de git anidado en una carpeta nueva que tira el diff entero del guardado, o el commit que le gana
// al juez aparte y deja el guardado sin juicio (hallazgos del pase adversarial, T-1805).
test('T27 RiesgoPorContenido_GuardadoSinPerderElJuicio @story-10.36 T-1805', async () => {
  // una carpeta nueva que es otro repo de git no es contenido de este repo: el resto se juzga igual
  const d = repo('t27a-');
  escribir(d, 'README.md', 'base\neditado\n');
  const anidado = path.join(d, 'anidado');
  fs.mkdirSync(anidado);
  git(anidado, 'init', '-q');
  escribir(anidado, 'x.txt', 'adentro\n');
  const g = RBC.diffDeGit({ repo: d, origen: 'guardado', rutas: [] });
  assert.ok(g.diff, JSON.stringify(g));
  assert.deepStrictEqual(g.rutas, ['README.md']);
  // el guardado se mide desde la punta del momento del pedido: el commit que termina antes que el juez no lo vacía
  const e = repo('t27b-');
  escribir(e, 'src/nuevo.js', 'const nuevo = 1;\n');
  const desde = git(e, 'rev-parse', 'HEAD').trim();
  git(e, 'add', '.');
  git(e, 'commit', '-q', '-m', 'guardado');
  const g2 = RBC.diffDeGit({ repo: e, origen: 'guardado', rutas: [], desde });
  assert.deepStrictEqual(g2.rutas, ['src/nuevo.js'], JSON.stringify(g2));
  // una punta que no es un hash no se usa: el guardado sale contra HEAD
  assert.equal(RBC.diffDeGit({ repo: e, origen: 'guardado', rutas: [], desde: '--output=salida-ajena' }).diff, '');
  // de punta a punta: el pedido anota la punta, el commit gana, y el juicio llega igual al registro
  const f = repo('t27c-');
  escribir(f, 'src/otro.js', 'const otro = 2;\n');
  const casa = tmp('casa-');
  const estado = tmp('estado-');
  await conEntorno({ HOME: casa, USERPROFILE: casa }, async () => {
    const c = casaConConfig();
    const r = RBC.pedirJuicio({ repo: f, origen: 'guardado', rutas: [], estado, interruptor: { env: c.env, home: c.home } });
    assert.equal(r.lanzado, true, JSON.stringify(r));
    git(f, 'add', '.');
    git(f, 'commit', '-q', '-m', 'gana');
    const reg = await esperarRenglones(estado, 1);
    assert.deepStrictEqual(reg.map((x) => [x.origen, x.rutas.join(',')]), [['guardado', 'src/otro.js']], JSON.stringify(reg));
  }, juezEnArchivo(casa, { demora: 500 }));
});

test('T28 RiesgoPorContenido_GuardadoConEnlaceACarpeta @story-10.36 T-1805', (t) => {
  // un enlace simbólico nuevo es un archivo de git (su contenido es el destino): no tira el diff del guardado, aunque
  // apunte a una carpeta, a la que `diff --no-index` no le da salida
  const d = repo('t28-');
  escribir(d, 'src/nuevo.js', 'const nuevo = 1;\n');
  fs.mkdirSync(path.join(d, 'destino'));
  escribir(d, 'destino/x.txt', 'x\n');
  try { fs.symlinkSync('destino', path.join(d, 'enlace'), 'dir'); } catch (_) { t.skip('esta máquina no crea enlaces simbólicos'); return; }
  const g = RBC.diffDeGit({ repo: d, origen: 'guardado', rutas: [] });
  assert.ok(g.diff, JSON.stringify(g));
  assert.deepStrictEqual([...g.rutas].sort(), ['destino/x.txt', 'enlace', 'src/nuevo.js']);
  assert.match(g.diff, /new file mode 120000/);
  assert.match(g.diff, /\+destino/);
});

test('T29 RiesgoPorContenido_GuardadoMismoOrdenAntesYDespues @story-10.36 T-1805', () => {
  // el mismo cambio da el mismo diff, y la misma huella, gane el commit o el juez: los archivos van en el orden de git
  const d = repo('t29-');
  escribir(d, 'README.md', 'base\neditado\n');
  escribir(d, 'AB-otro.txt', 'nuevo\n');
  const desde = git(d, 'rev-parse', 'HEAD').trim();
  const antes = RBC.diffDeGit({ repo: d, origen: 'guardado', rutas: [], desde });
  git(d, 'add', '.');
  git(d, 'commit', '-q', '-m', 'guardado');
  const despues = RBC.diffDeGit({ repo: d, origen: 'guardado', rutas: [], desde });
  assert.deepStrictEqual(antes.rutas, ['AB-otro.txt', 'README.md'], JSON.stringify(antes));
  assert.deepStrictEqual(despues.rutas, antes.rutas);
  assert.equal(RBC.huellaDe(despues.diff), RBC.huellaDe(antes.diff));
});

// 🔴 Falla con: el guardado que lee lo cambiado y después los archivos nuevos. Si el commit que pidió el juicio termina
//    entre las dos lecturas, el archivo nuevo no está en ninguna: el juicio no ve nada y calla (T27 en la CI de Windows,
//    donde git tarda más y el commit cae en el medio). Un git de prueba hace el commit justo después de una de las lecturas.
test('T30 RiesgoPorContenido_GuardadoConElCommitEntreLasLecturas @story-10.36 T-1805', async () => {
  const { fakeTool } = require('../../../../scripts/tests/lib/fake-tool.js');
  const real = String(process.env.PATH || '').split(path.delimiter).filter(Boolean)
    .flatMap((d) => ['git', 'git.exe'].map((n) => path.join(d, n))).find((f) => { try { return fs.statSync(f).isFile(); } catch (_) { return false; } });
  assert.ok(real, 'hay un git en el PATH');
  // después de qué lectura termina el commit: lo cambiado (`diff` sin --name-only ni --no-index), los nuevos (`ls-files`)
  // o la primera lectura de lo cambiado, sea cual sea (con las rutas leídas aparte, quedaban sin el archivo nuevo)
  for (const despuesDe of ['diff', 'ls-files', 'primer-diff']) {
    const d = repo(`t30-${despuesDe}-`);
    escribir(d, 'src/nuevo.js', 'const nuevo = 1;\n');
    const desde = git(d, 'rev-parse', 'HEAD').trim();
    const bin = tmp(`t30-bin-${despuesDe}-`);
    const hecho = path.join(bin, 'commit-hecho');
    fakeTool(bin, 'git', `#!/usr/bin/env node
'use strict';
const { spawnSync } = require('child_process');
const fs = require('fs');
const args = process.argv.slice(2);
const r = spawnSync(${JSON.stringify(real)}, args, { stdio: 'inherit' });
const cual = ${JSON.stringify(despuesDe)};
const lectura = cual === 'diff' ? args.includes('diff') && !args.includes('--name-only') && !args.includes('--no-index')
  : cual === 'primer-diff' ? args.includes('diff') && !args.includes('--no-index') : args.includes('ls-files');
if (lectura && !fs.existsSync(${JSON.stringify(hecho)})) {
  fs.writeFileSync(${JSON.stringify(hecho)}, '');
  const repo = args[args.indexOf('-C') + 1];
  spawnSync(${JSON.stringify(real)}, ['-C', repo, 'add', '.'], { stdio: 'ignore' });
  spawnSync(${JSON.stringify(real)}, ['-C', repo, 'commit', '-q', '-m', 'gana'], { stdio: 'ignore' });
}
process.exit(r.status === null ? 1 : r.status);
`);
    const g = await conEntorno({ PATH: `${bin}${path.delimiter}${process.env.PATH}` }, () => RBC.diffDeGit({ repo: d, origen: 'guardado', rutas: [], desde }));
    assert.ok(fs.existsSync(hecho), `${despuesDe}: el commit terminó entre las lecturas`);
    assert.strictEqual(git(d, 'status', '--porcelain'), '', `${despuesDe}: el archivo nuevo quedó en el commit`);
    assert.deepStrictEqual(g.rutas, ['src/nuevo.js'], `${despuesDe}: ${JSON.stringify(g)}`);
    assert.strictEqual((String(g.diff).match(/^diff --git /gm) || []).length, 1, `${despuesDe}: el archivo nuevo entra una sola vez`);
  }
});

test('T31 RiesgoPorContenido_RutasDelMismoDiff @story-10.36 T-2211', () => {
  // 🔴 mutación: con las rutas leídas de los encabezados mal (sin sacar las comillas, o partiendo en el primer « b/»), no
  // coinciden con las de git. En Windows, sólo los nombres que su disco acepta
  const raros = ['con espacio.txt', 'acentuación ñ.txt', 'x b/x', 'a/b/c.js'];
  const enWindows = process.platform === 'win32';
  if (!enWindows) raros.push('comilla"doble.txt', 'tab\tadentro.txt', 'barra\\invertida.txt', 'salto\nde línea.txt', 'cara\u{1F600}"y comilla.txt');
  const d = repo('t31-');
  // un archivo que pasa a ser enlace: dos bloques con la misma ruta, y la ruta va una vez
  if (!enWindows) { escribir(d, 'pasa-a-enlace', 'x\n'); git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', 'tipo'); }
  for (const n of raros) escribir(d, n, 'contenido\n');
  escribir(d, 'README.md', 'base\neditado\n');
  if (!enWindows) { fs.rmSync(path.join(d, 'pasa-a-enlace')); fs.symlinkSync('README.md', path.join(d, 'pasa-a-enlace')); }
  git(d, 'add', '-A');
  // con la configuración de la máquina que cambia prefijos y submódulos, el diff se lee igual
  git(d, 'config', 'diff.srcPrefix', 'x/');
  git(d, 'config', 'diff.dstPrefix', 'y/');
  git(d, 'config', 'diff.submodule', 'log');
  const g = RBC.diffDeGit({ repo: d, origen: 'carril', rutas: [] });
  const deGit = git(d, '-c', 'core.quotepath=false', 'diff', '--cached', '--no-renames', '--name-only', '-z').split('\0').filter(Boolean);
  assert.deepStrictEqual(g.rutas, deGit, JSON.stringify(g));
  assert.strictEqual(g.rutas.length, raros.length + (enWindows ? 1 : 2));
});
