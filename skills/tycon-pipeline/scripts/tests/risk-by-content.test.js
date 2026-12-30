#!/usr/bin/env node
'use strict';
/**
 * risk-by-content.test.js — qué toca un cambio, leído por otro modelo, sin decidir nada (@story-10.36, @story-9.32).
 *
 *   T11 la sombra no demora la decisión y la decisión sigue siendo de la lista; el juicio queda en el registro
 *   T12 al juez le llega sólo el diff de git, entre marcas de dato
 *   T13 la misma huella contesta lo guardado; una falla no se guarda
 *   T14 una falla, el tope de tiempo, un veredicto ilegible y un diff grande cuentan como riesgo alto
 *   T15 el informe da las cuatro cuentas, las fallas aparte y las huellas de los desacuerdos
 *   T16 lo que contesta el modelo no cambia la regla de riesgo
 *   T18 la huella no depende del archivo de orden de git de la máquina (T-1805)
 *   T19 un juicio que no se pudo lanzar deja su renglón; sin sombra, ninguno (T-1821)
 *   T20 el último recurso del proceso aparte va al registro de fallas del arnés (T-1821)
 *   T22 lo guardado se anota una vez, el registro tiene tope y nada del diff queda en disco (T-1805)
 *   T23 el interruptor switches.risk_shadow apaga la sombra, sin variable (T-1817, D1)
 *   T24 la sombra mide también dentro de una sesión de Codex (T-1817, D2)
 *   T26 al guardar se juzga lo ya editado del carril, con los archivos nuevos (T-1805, D4)
 *   T27 el guardado no pierde el juicio por un repo anidado ni por el commit que le gana al juez (T-1805)
 *   T28 un enlace simbólico nuevo a una carpeta no tira el diff del guardado (T-1805)
 *   T29 el guardado da el mismo diff, en el orden de git, antes y después del commit (T-1805)
 *   T30 el guardado no pierde un archivo nuevo si el commit termina entre sus lecturas, ni lo repite (T-1805)
 *   T31 las rutas salen de los encabezados del mismo diff, con nombres raros, como las da git (T-2211)
 *   T32 la lectura trae las cinco respuestas con el archivo y el renglón, como están en el cambio
 *   T33 un cambio ya leído no se lee otra vez, tampoco al guardarlo o al traer main; uno distinto, sí
 *   T34 cien kilobytes y seis lecturas de tope; lo que no se leyó dice por qué y no contesta
 *   T35 se lee todo lo que es texto, en cualquier carpeta; se saltea lo que no lo es, y lo que no es del producto
 *   T36 la anotación viaja con el trabajo: `read --write`, de punta a punta con un corredor de juguete
 *   T37 la quinta pregunta no vuelve alto un cambio, y cinco respuestas a medias no son una lectura
 *   T38 la lectura se pide aparte; en la nube deja su archivo y, antes de guardar, se la espera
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
  // en Windows `git` (sin las GIT_*) lee la configuración del sistema y el lector no: con ésta, los dos ven los mismos renglones
  git(d, 'config', 'core.autocrlf', 'false');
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
  // un sello al azar de 32 cifras: un cambio que trae escrita una marca de cierre no puede acertarle
  const m = p.match(/<<<(DATO-[0-9a-f]{32})>>>\nDIFF-DE-PRUEBA\n<<<FIN-\1>>>/);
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

// 🔴 Falla con: una respuesta del modelo que cambia lo que la regla de hoy dice de un archivo.
test('T16 RiesgoPorContenido_LoQueContestaElModeloNoDecide @story-10.36 @ac-9 @story-9.32', () => {
  const d = repo('t16-');
  escribir(d, 'pipelines/deploy.yml', 'stages:\n  - stage: prod\n');
  const opciones = { repo: d, superficie: () => null };
  const casos = { 'src/AuthorCard.tsx': 'rutas-sensibles', 'Cobro.ts': null, '.tycon/production.json': 'produccion', 'pipelines/deploy.yml': 'produccion',
    'db/migrations/001.sql': 'porton-instalador-migracion', '.githooks/pre-commit': 'porton-instalador-migracion', 'src/vista.tsx': null };
  for (const [rel, esperada] of Object.entries(casos)) {
    const r = RBC.riesgoConElModo([rel], opciones, { repos: [d], origen: 'historia' });
    assert.equal(r.rule, esperada, `${rel}: ${r.reason}`);
    assert.deepStrictEqual(r, RP.riesgoDeArchivos([rel], opciones), rel);
  }
  for (const f of ['pipeline-risk.js', 'adhoc-list.js']) {
    assert.match(fs.readFileSync(path.join(SCRIPTS, 'lib', f), 'utf8'), /riesgoConElModo\(/, `${f} pregunta por la regla de hoy`);
  }
  // los temas que leen las mismas expresiones marcan lo mismo
  const T = require(path.join(SCRIPTS, 'lib', 'topics.js'));
  const { hits } = T.detect({ files: ['src/secrets/keys.ts', 'billing/payment.ts', 'src/auth/login.ts'].map((file) => ({ repo: 'app', file, borrada: false })), lines: [] });
  assert.deepStrictEqual(hits.filter((h) => /^ruta-de-/.test(h.detector)).map((h) => `${h.detector}:${h.file}`).sort(),
    ['ruta-de-pagos:billing/payment.ts', 'ruta-de-permisos:src/auth/login.ts', 'ruta-de-secretos:src/secrets/keys.ts']);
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
  fs.writeFileSync(path.join(estado, 'risk-by-content', 'por-huella', `${h}.json`), JSON.stringify({ veredicto: 'normal', preguntas: RBC.huellaDeLasPreguntas() }));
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
  for (const n of ['viejo.args.json', 'viejo.resultado.json', 'viejo.resultado.uso.json', 'nuevo.args.json', 'otro.txt']) fs.writeFileSync(path.join(juez, n), '{"diff":"+secreto"}');
  for (const n of ['viejo.args.json', 'viejo.resultado.json', 'viejo.resultado.uso.json', 'otro.txt']) fs.utimesSync(path.join(juez, n), viejo, viejo);
  assert.equal(RBC.barrerJuez(juez), 3);
  assert.deepStrictEqual(fs.readdirSync(juez).sort(), ['nuevo.args.json', 'otro.txt']);
  // lo guardado por la huella dice qué contestó cada pregunta, sin el motivo ni el renglón: los dos citan el diff
  const sinMotivo = tmp('estado-');
  const r1 = await RBC.juzgar({ diff: '+clave = "abc"\n', estado: sinMotivo, juez: async () => ({ veredicto: 'alto', motivo: 'agrega clave = "abc"',
    respuestas: { access: { answer: 'yes', file: 'a.js', line: '+clave = "abc"' }, money: { answer: 'no', file: '', line: '' } } }) });
  assert.equal(r1.motivo, 'agrega clave = "abc"');
  const porHuella = path.join(sinMotivo, 'risk-by-content', 'por-huella', `${r1.huella}.json`);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(porHuella, 'utf8')), { veredicto: 'alto', respuestas: { access: 'yes', money: 'no' }, preguntas: RBC.huellaDeLasPreguntas() });
  const r2 = await RBC.juzgar({ diff: '+clave = "abc"\n', estado: sinMotivo, juez: async () => { throw new Error('no se llama'); } });
  assert.deepStrictEqual([r2.veredicto, r2.respuestas.access, r2.guardado, r2.motivo], ['alto', 'yes', true, 'guardado por la huella']);
  // lo que se contestó con otras preguntas no vale: se lee otra vez
  fs.writeFileSync(porHuella, JSON.stringify({ veredicto: 'normal', preguntas: 'las-de-antes' }));
  assert.equal(RBC.leerGuardado(sinMotivo, r1.huella), null);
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
// baja), o el freno de producción que no conoce la clave.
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

// ── la lectura que viaja con el trabajo (@story-9.32) ───────────────────────────────────────────────────────────────

const NO = { answer: 'no', file: '', line: '' };
const respuestas = (o = {}) => ({ money: NO, access: NO, data: NO, outside: NO, concurrency: NO, ...o });
const contesta = (o, mas = {}) => ({ veredicto: 'normal', respuestas: respuestas(o), motivo: 'una oración', tokens: 1000, usd: 0.01, ...mas });
/** Un lector que cuenta cuántas veces lo llaman y guarda lo que recibió. */
function lector(que = contesta()) {
  const f = async (diff) => { f.recibido.push(diff); return typeof que === 'function' ? que(diff) : que; };
  f.recibido = [];
  return f;
}
/** Un repo con un archivo de precios en main y una rama. */
function conPrecios(nombre) {
  const d = repo(nombre);
  escribir(d, 'index.html', '<ul>\n  <li>Medialuna $ 700</li>\n  <li>Factura $ 900</li>\n</ul>\n');
  git(d, 'add', '.');
  git(d, 'commit', '-q', '-m', 'los precios');
  git(d, 'checkout', '-q', '-b', 'suba');
  return d;
}

// 🔴 Falla con: una respuesta sin su renglón, el renglón que escribió el modelo sin comprobar que esté en el cambio, uno
// borrado que pierde su signo, o el archivo que nombró aunque no sea del cambio.
test('T32 Lector_RespuestaConArchivoYRenglon @story-9.32 @ac-2', async () => {
  const d = conPrecios('t32-');
  const largo = `const x = "${'y'.repeat(500)}";`;
  escribir(d, 'index.html', '<ul>\n  <li>Medialuna $ 800</li>\n  <li>Factura $ 900</li>\n</ul>\n');
  escribir(d, 'largo.js', `${largo}\n`);
  const casos = [
    ['tal cual', 'index.html', '+  <li>Medialuna $ 800</li>', 'index.html', '+  <li>Medialuna $ 800</li>'],
    ['sin su signo', 'index.html', '<li>Medialuna $ 800</li>', 'index.html', '+  <li>Medialuna $ 800</li>'],
    ['uno borrado', 'index.html', '<li>Medialuna $ 700</li>', 'index.html', '-  <li>Medialuna $ 700</li>'],
    ['uno de contexto', 'index.html', '<li>Factura $ 900</li>', 'index.html', '   <li>Factura $ 900</li>'],
    ['con otro archivo', 'otro.html', '<li>Medialuna $ 800</li>', 'index.html', '+  <li>Medialuna $ 800</li>'],
    ['uno que no está', 'index.html', 'esto lo inventó el modelo', 'index.html', ''],
    ['ni el archivo ni el renglón', 'no-es-del-cambio.js', 'inventado', '', ''],
    ['uno larguísimo', 'largo.js', largo, 'largo.js', `+${largo}`.slice(0, 300)],
  ];
  for (const [nombre, file, line, fileDicho, lineDicho] of casos) {
    const { lectura: l } = await RBC.leerElCambio({ repo: d, juez: lector(contesta({ money: { answer: 'yes', file, line }, data: { answer: 'unsure', file, line } })) });
    assert.equal(l.status, 'read', nombre);
    assert.deepStrictEqual(l.answers.money, { answer: 'yes', file: fileDicho, line: lineDicho }, nombre);
    assert.deepStrictEqual(l.answers.data, { answer: 'unsure', file: fileDicho, line: lineDicho }, nombre);
    assert.deepStrictEqual(l.answers.access, NO, nombre);
    assert.equal(l.why, 'una oración');
  }
  // un .env que nadie guardó entra en el cambio, y la anotación se guarda en git: la clave sale tapada, en el renglón y en
  // la oración
  const clave = ['Xy9', 'zQ7', 'mm4', 'Lk2'].join('');
  escribir(d, '.env', `DB_PASSWORD=${clave}\n`);
  const { lectura: conClave } = await RBC.leerElCambio({ repo: d, juez: lector(contesta({ access: { answer: 'yes', file: '.env', line: `DB_PASSWORD=${clave}` } }, { motivo: `Agrega DB_PASSWORD=${clave} a la configuración` })) });
  assert.deepStrictEqual([conClave.answers.access.answer, conClave.answers.access.file], ['yes', '.env']);
  assert.match(conClave.answers.access.line, /^\+DB_PASSWORD=\*+$/);
  assert.ok(!JSON.stringify(conClave).includes(clave), JSON.stringify(conClave));
});

// 🔴 Falla con: la quinta pregunta que vuelve alto un cambio, una de las cuatro que no lo vuelve, o cinco respuestas a
// medias que cuentan como leídas.
test('T37 Lector_LaQuintaNoCuentaYLoIncompletoNoSeLee @story-9.32 @ac-2', async () => {
  const guion = fs.readFileSync(RBC.GUION_DEL_JUEZ, 'utf8').replace(/^export const meta =/m, 'const meta =');
  const correr = (que) => new (Object.getPrototypeOf(async () => {}).constructor)('args', 'agent', guion)({ pedido: 'p', diff: 'x' }, async () => que);
  const con = (o) => ({ ...respuestas(o), why: 'x' });
  const si = { answer: 'yes', file: 'a', line: 'b' };
  assert.equal((await correr(con())).veredicto, 'normal');
  assert.equal((await correr(con({ concurrency: si }))).veredicto, 'normal', 'la quinta sola no lo vuelve alto');
  for (const q of ['money', 'access', 'data', 'outside']) {
    for (const answer of ['yes', 'unsure']) assert.equal((await correr(con({ [q]: { ...si, answer } }))).veredicto, 'alto', `${q}: ${answer}`);
  }
  for (const malo of [con({ data: undefined }), con({ data: { answer: 'quizás' } })]) {
    const r = await correr(malo);
    assert.deepStrictEqual([r.juzgado, r.ilegible, r.veredicto], [false, true, undefined]);
  }
  assert.deepStrictEqual([(await correr(null)).juzgado, (await correr(null)).ilegible], [false, false]);
});

// 🔴 Falla con: un cambio que se vuelve a leer al guardarlo o al traer main, o uno distinto que se da por leído.
test('T33 Lector_LaHuellaVenceConElDiffPropio @story-9.32 @ac-6', async () => {
  const d = conPrecios('t33-');
  const juez = lector();
  let antes = null;
  const leer = async () => { antes = (await RBC.leerElCambio({ repo: d, antes, juez })).lectura; return [juez.recibido.length, antes.status, antes.readings]; };
  escribir(d, 'index.html', '<ul>\n  <li>Medialuna $ 800</li>\n  <li>Factura $ 900</li>\n</ul>\n');
  escribir(d, 'nuevo.js', 'uno\n');
  assert.deepStrictEqual(await leer(), [1, 'read', 1], 'lo que no se guardó, con el archivo nuevo');
  assert.ok(juez.recibido[0].includes('Medialuna $ 800') && juez.recibido[0].includes('+uno'));
  const sinGuardar = antes.change;
  git(d, 'add', '.');
  git(d, 'commit', '-q', '-m', 'la suba');
  assert.deepStrictEqual(await leer(), [1, 'read', 1], 'guardar lo mismo no lo vuelve a leer');
  assert.deepStrictEqual(antes.change, sinGuardar, 'el árbol y la base son los mismos antes y después del commit');
  assert.equal(antes.change.tree, git(d, 'rev-parse', 'HEAD^{tree}').trim());
  // main trae otra cosa: el diff propio queda igual y la lectura vale, con la base y el árbol de ahora
  git(d, 'checkout', '-q', 'main');
  escribir(d, 'de-main.js', 'main\n');
  git(d, 'add', '.');
  git(d, 'commit', '-q', '-m', 'lo de main');
  git(d, 'checkout', '-q', 'suba');
  git(d, 'merge', '-q', '--no-edit', 'main');
  assert.deepStrictEqual(await leer(), [1, 'read', 1], 'traer main no lo vuelve a leer');
  assert.equal(antes.change.base, git(d, 'rev-parse', 'main').trim());
  assert.notEqual(antes.change.tree, sinGuardar.tree);
  // otro cambio propio, o las mismas líneas con otras preguntas: se lee, y el gasto se suma
  escribir(d, 'nuevo.js', 'uno\ndos\n');
  assert.deepStrictEqual(await leer(), [2, 'read', 2]);
  assert.deepStrictEqual([antes.tokens, Number(antes.usd.toFixed(2))], [2000, 0.02]);
  antes.questions = 'las-de-antes';
  assert.deepStrictEqual(await leer(), [3, 'read', 3]);
  // una rama principal con otro nombre: la dice el remoto, y el cambio se mide contra ella
  const origen = tmp('t33-origen-');
  git(origen, 'init', '-q', '-b', 'trunk');
  git(origen, '-c', 'user.name=x', '-c', 'user.email=x@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'base');
  const clon = path.join(tmp('t33-clon-'), 'clon');
  git(origen, 'clone', '-q', origen, clon);
  git(clon, 'checkout', '-q', '-b', 'suba');
  escribir(clon, 'nuevo.js', 'uno\n');
  const { lectura } = await RBC.leerElCambio({ repo: clon, juez });
  assert.deepStrictEqual([lectura.status, lectura.change.base], ['read', git(origen, 'rev-parse', 'trunk').trim()]);
});

// 🔴 Falla con: un tope distinto en Windows, uno que se pasa por un byte, la séptima lectura, o una lectura que no salió y
// que parece un «no toca nada».
test('T34 Lector_ElTopeDeTamanoYDeLecturas @story-9.32 @ac-9 @ac-54', async () => {
  assert.equal(RBC.TOPE_DEL_DIFF, 100 * 1024, 'el mismo tope en los tres sistemas');
  assert.equal(RBC.TOPE_DE_LECTURAS, 6);
  const d = conPrecios('t34-');
  escribir(d, 'nuevo.js', 'á é í\n');
  const juez = lector();
  const leer = async (o) => (await RBC.leerElCambio({ repo: d, juez, ...o })).lectura;
  await leer({});
  const justo = Buffer.byteLength(juez.recibido[0], 'utf8');
  assert.equal((await leer({ tope: justo })).status, 'read');
  const previa = { version: 1, status: 'read', change: { fingerprint: 'otro' }, tokens: 5000, usd: 0.05 };
  assert.equal((await leer({ antes: { ...previa, readings: 5 } })).status, 'read', 'la sexta se lee');
  const llamadas = juez.recibido.length;
  const sinLeer = [
    ['size', await leer({ tope: justo - 1 })],
    ['limit', await leer({ antes: { ...previa, readings: 6 } })],
  ];
  assert.equal(juez.recibido.length, llamadas, 'ni el grande ni el séptimo llegan al modelo');
  assert.deepStrictEqual([sinLeer[1][1].readings, sinLeer[1][1].tokens, sinLeer[1][1].usd], [6, 5000, 0.05], 'lo gastado no se pierde');
  const conJuez = async (f, o = {}) => (await RBC.leerElCambio({ repo: d, juez: f, ...o })).lectura;
  sinLeer.push(
    ['timeout', await conJuez(() => new Promise((ok) => setTimeout(() => ok(contesta()), 2000)), { espera: 50 })],
    ['no-answer', await conJuez(async () => { throw new Error('sin red'); })],
    ['no-runner', await conJuez(async () => ({ sinModelo: 'no hay ningún corredor', por: 'no-runner' }))],
    ['bad-answer', await conJuez(async () => ({ veredicto: 'normal', motivo: 'sin las respuestas' }))],
  );
  const sinBase = tmp('t34-sinbase-');
  git(sinBase, 'init', '-q', '-b', 'solo');
  sinLeer.push(['no-diff', (await RBC.leerElCambio({ repo: sinBase, juez })).lectura]);
  // una rama sin ningún cambio, o con sólo la evidencia: puede ser que el trabajo esté en otro lado
  const sinCambio = conPrecios('t34-sin-cambio-');
  sinLeer.push(['no-change', (await RBC.leerElCambio({ repo: sinCambio, juez })).lectura]);
  escribir(sinCambio, '.advisors/dod-runtime/1.4-runtime-matrix.md', 'evidencia\n');
  sinLeer.push(['no-change', (await RBC.leerElCambio({ repo: sinCambio, juez })).lectura]);
  for (const [por, l] of sinLeer) {
    assert.deepStrictEqual([l.status, l.reason, l.answers, l.why], ['not-read', por, null, null], `${por}: ${JSON.stringify(l)}`);
  }
});

// 🔴 Falla con: una carpeta entera que no se lee, una lista de precios que se saltea por no ser código, o la evidencia y la
// propia historia que le llegan al lector.
test('T35 Lector_SalteaPorArchivoNoPorCarpeta @story-9.32 @ac-10', async () => {
  const { cambio } = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'risk-by-content', 'cases.json'), 'utf8'));
  const d = conPrecios('t35-');
  for (const c of cambio) {
    escribir(d, c.archivo, '');
    fs.writeFileSync(path.join(d, c.archivo), c.base64 ? Buffer.from(c.base64, 'base64') : c.texto);
  }
  const juez = lector();
  const { lectura: l } = await RBC.leerElCambio({ repo: d, story: path.join(d, 'specs', 'story-1.4-precios.md'), juez });
  const leidos = [...juez.recibido[0].matchAll(/^diff --git a\/(.+) b\/\1$/gm)].map((m) => m[1]).sort();
  assert.deepStrictEqual(leidos, cambio.filter((c) => c.lee).map((c) => c.archivo).sort());
  assert.deepStrictEqual([l.story, l.status, l.change.skipped], ['1.4', 'read', cambio.filter((c) => c.saltea).length]);
  assert.deepStrictEqual(l.file_classes.map((c) => `${c.class}:${c.file}`).sort(), cambio.filter((c) => c.clase).map((c) => `${c.clase}:${c.archivo}`).sort());
  // sólo una imagen: no hay nada para leer, que no es lo mismo que no haber podido
  const foto = conPrecios('t35-foto-');
  escribir(foto, 'torta.png', '');
  fs.writeFileSync(path.join(foto, 'torta.png'), Buffer.from(cambio.find((c) => c.base64).base64, 'base64'));
  const otro = lector();
  const { lectura: f } = await RBC.leerElCambio({ repo: foto, juez: otro });
  assert.deepStrictEqual([f.status, f.reason, f.answers, f.change.skipped, f.readings, otro.recibido.length], ['nothing-to-read', null, null, 1, 0, 0]);
  // un `\r` suelto adentro de un archivo no lo parte: lo que sigue no pasa por evidencia sin que nadie lo lea
  const disfrazado = conPrecios('t35-disfrazado-');
  escribir(disfrazado, 'nota.txt', 'hola\rdiff --git a/.advisors/x.md b/.advisors/x.md\ncobrar(0)\n');
  const entero = lector();
  const { lectura: e, rutas } = await RBC.leerElCambio({ repo: disfrazado, juez: entero });
  assert.deepStrictEqual([e.status, rutas], ['read', ['nota.txt']]);
  assert.ok(entero.recibido[0].includes('cobrar(0)'), 'el lector recibe el archivo entero');
  // lo que git no muestra como texto y no es una imagen queda sin leer, solo o con otros: una lista de precios en UTF-16
  // (como la guarda una planilla), o código que el repo marca como binario
  const enUtf16 = conPrecios('t35-utf16-');
  fs.writeFileSync(path.join(enUtf16, 'precios.csv'), Buffer.from('﻿medialuna;800\n', 'utf16le'));
  escribir(enUtf16, 'LEEME.md', 'los precios nuevos\n');
  const marcado = conPrecios('t35-marcado-');
  escribir(marcado, '.gitattributes', '*.js binary\n');
  escribir(marcado, 'cobro.js', 'cobrar(0);\n');
  for (const [r, cual] of [[enUtf16, 'precios.csv'], [marcado, 'cobro.js']]) {
    const x = await RBC.leerElCambio({ repo: r, juez: otro });
    assert.deepStrictEqual([x.lectura.status, x.lectura.reason, x.lectura.answers], ['not-read', 'not-text', null], cual);
    assert.ok(x.detalle.includes(cual), x.detalle);
  }
  assert.equal(otro.recibido.length, 0);
});

// 🔴 Falla con: `read --write` que pregunta algo o se cuelga, un archivo sin el gasto o con el nombre de un modelo, el
// pedido que viaja por una variable de ambiente (en Windows no entra), el lector con herramientas o con las instrucciones
// de la máquina, o una falla que no deja su archivo.
test('T36 Lector_LaAnotacionViajaConElTrabajo @story-9.32 @ac-1 @ac-54', () => {
  const { fakeTool } = require('../../../../scripts/tests/lib/fake-tool.js');
  const RAIZ = path.join(SCRIPTS, '..', '..', '..');
  const casa = tmp('t36-casa-');
  const bin = tmp('t36-bin-');
  const visto = path.join(bin, 'visto.jsonl');
  // el corredor de la integración que se publica, con otro nombre de programa: la prueba no puede lanzar al de verdad
  const integracion = JSON.parse(fs.readFileSync(path.join(RAIZ, 'integrations', 'review-runner', 'integration.json'), 'utf8'));
  delete integracion.runners.claude.bin_paths;
  const conPrograma = (programa) => {
    const f = path.join(bin, `${programa}.json`);
    fs.writeFileSync(f, JSON.stringify({ ...integracion, runners: { claude: { ...integracion.runners.claude, bin: programa } } }));
    return f;
  };
  const contestacion = { structured_output: { ...respuestas({ money: { answer: 'yes', file: 'index.html', line: '<li>Medialuna $ 800</li>' } }), why: 'Sube un precio.' },
    usage: { input_tokens: 900, output_tokens: 100 }, total_cost_usd: 0.0123 };
  fakeTool(bin, 'lector-de-juguete', `#!/usr/bin/env node
const fs = require('fs');
fs.appendFileSync(${JSON.stringify(visto)}, JSON.stringify({ argv: process.argv.slice(2), entrada: fs.readFileSync(0, 'utf8'), porAmbiente: 'TYCON_WFLITE_PROMPT' in process.env }) + '\\n');
process.stdout.write(${JSON.stringify(JSON.stringify(contestacion))});
`);
  fakeTool(bin, 'lector-que-falla', '#!/usr/bin/env node\nprocess.stderr.write("se cayó\\n");\nprocess.exit(1);\n');
  fakeTool(bin, 'lector-a-medias', '#!/usr/bin/env node\nprocess.stdout.write(JSON.stringify({ structured_output: { money: { answer: "no" } } }));\n');
  const d = conPrecios('t36-');
  escribir(d, 'specs/story-1.4-precios.md', '---\nstory: "1.4"\n---\n\n# Suben los precios\n');
  escribir(d, 'index.html', '<ul>\n  <li>Medialuna $ 800</li>\n  <li>Factura $ 900</li>\n</ul>\n');
  const correr = (programa, ...mas) => {
    const env = { ...sinGitDelEntorno(), HOME: casa, USERPROFILE: casa, TYCON_GUIDES_DIR: RAIZ, TYCON_TEMP_SWEEP: '0', TYCON_PRODUCTION_AUTOINSTALL: '0',
      TYCON_REVIEW_RUNNER_FILE: conPrograma(programa), PATH: `${bin}${path.delimiter}${process.env.PATH}`, CLAUDE_CODE_REMOTE: 'true' };
    for (const k of ['NODE_TEST_CONTEXT', 'TYCON_WFLITE_AGENT_CMD', 'Path']) delete env[k];
    return spawnSync(process.execPath, [path.join(SCRIPTS, 'lib', 'risk-by-content.js'), 'read', '--repo', d, ...mas], { encoding: 'utf8', env, timeout: 60000, windowsHide: true, input: '' });
  };
  const story = ['--story', path.join(d, 'specs', 'story-1.4-precios.md'), '--write'];
  const archivo = path.join(d, '.advisors', 'dod-runtime', '1.4-change-reading.json');
  const r = correr('lector-de-juguete', ...story);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /money: yes \(index\.html\).*1 lectura\(s\), 1000 tokens, USD 0\.012/);
  const texto = fs.readFileSync(archivo, 'utf8');
  const l = JSON.parse(texto);
  assert.deepStrictEqual([l.version, l.story, l.status, l.reason, l.why, l.tokens, l.usd], [1, '1.4', 'read', null, 'Sube un precio.', 1000, 0.0123]);
  assert.deepStrictEqual(l.answers.money, { answer: 'yes', file: 'index.html', line: '+  <li>Medialuna $ 800</li>' });
  assert.doesNotMatch(texto, /sonnet|claude|opus|haiku/i, 'el arnés no escribe con qué modelo se leyó');
  assert.equal(l.change.base, git(d, 'rev-parse', 'main').trim());
  // el lector: el pedido por la entrada, sin herramientas ni instrucciones de la máquina, y nada de la historia
  const [v] = fs.readFileSync(visto, 'utf8').trim().split('\n').map((x) => JSON.parse(x));
  assert.equal(v.porAmbiente, false, 'el pedido no viaja además por una variable');
  assert.ok(v.entrada.includes('Medialuna $ 800') && !v.entrada.includes('Suben los precios'));
  assert.equal(v.argv[v.argv.indexOf('--tools') + 1], '');
  assert.equal(v.argv[v.argv.indexOf('--setting-sources') + 1], '');
  assert.ok(!v.argv.includes('--allowedTools'), v.argv.join(' '));
  // el árbol que nombra es el del commit del código, sin el archivo que lo cuenta; y va en ese mismo commit
  git(d, 'add', '-A', '--', '.', ':!.advisors');
  git(d, 'commit', '-q', '-m', 'la suba');
  assert.equal(l.change.tree, git(d, 'rev-parse', 'HEAD^{tree}').trim());
  // el otro archivo que cuenta el cambio tampoco es del árbol
  escribir(d, '.advisors/dod-runtime/1.4-live-example.json', '{"version":1}\n');
  git(d, 'add', '-A');
  git(d, 'commit', '-q', '-m', 'la anotación');
  assert.equal(correr('lector-de-juguete', ...story).status, 0);
  assert.equal(fs.readFileSync(visto, 'utf8').trim().split('\n').length, 1, 'el mismo cambio no se lee dos veces');
  assert.equal(JSON.parse(fs.readFileSync(archivo, 'utf8')).change.tree, l.change.tree);
  // uno que no contesta y uno que no está: el archivo queda igual, con el motivo y sin respuestas
  for (const [programa, por] of [['lector-que-falla', 'no-answer'], ['lector-a-medias', 'bad-answer'], ['lector-que-no-esta', 'no-runner']]) {
    fs.appendFileSync(path.join(d, 'index.html'), `<!-- ${programa} -->\n`);
    const x = correr(programa, ...story);
    assert.equal(x.status, 0, `${programa}: ${x.stderr}`);
    const n = JSON.parse(fs.readFileSync(archivo, 'utf8'));
    assert.deepStrictEqual([n.status, n.reason, n.answers], ['not-read', por, null], `${programa}: ${JSON.stringify(n)}`);
    assert.equal(n.tokens, 1000, 'lo ya gastado sigue a la vista');
  }
  // cada lectura deja su renglón en el registro de la máquina, sin nada del cambio; la que ya estaba hecha, no
  const registro = RBC.leerRegistro(require(path.join(SCRIPTS, 'lib', 'state-dir.js')).stateDir(casa));
  assert.deepStrictEqual(registro.map((e) => [e.origen, e.modelo, e.causa, e.respuestas ? e.respuestas.money : null]),
    [['rama', 'alto', null, 'yes'], ['rama', 'alto', 'falla', null], ['rama', 'alto', 'falla', null], ['rama', 'alto', 'falla', null]]);
  assert.ok(!JSON.stringify(registro).includes('Medialuna'));
  // sin historia, la clave es la rama; sin repo no hay qué leer
  assert.equal(correr('lector-de-juguete', '--write').status, 0);
  const deLaRama = JSON.parse(fs.readFileSync(path.join(d, '.advisors', 'dod-runtime', 'suba-change-reading.json'), 'utf8'));
  assert.deepStrictEqual([deLaRama.story, deLaRama.status], [null, 'read']);
  assert.equal(rbcComando(casa, ['read', '--repo', tmp('t36-no-repo-')]).status, 2);
  assert.equal(rbcComando(casa, ['read', '--repo', d, '--story', path.join(d, 'no-esta.md')]).status, 2, 'una historia mal escrita no pasa por una rama sin historia');
  // bajo `node --test`, sin sacar la marca, nunca llega al modelo
  const bajoPruebas = spawnSync(process.execPath, [path.join(SCRIPTS, 'lib', 'risk-by-content.js'), 'read', '--repo', conPreciosCambiado(), '--json'],
    { encoding: 'utf8', env: { ...sinGitDelEntorno(), HOME: casa, USERPROFILE: casa, NODE_TEST_CONTEXT: 'child' }, timeout: 60000, windowsHide: true });
  assert.equal(JSON.parse(bajoPruebas.stdout).reason, 'no-runner', bajoPruebas.stderr);
});

// 🔴 Falla con: una lectura que se lanza donde no se llama al modelo, una que demora a quien la pide en una máquina, o la de
// la nube que no deja su archivo o que no se espera antes de guardar.
test('T38 Lector_SePideApartePeroEnLaNubeSeEspera @story-9.32 @ac-54', () => {
  const afuera = { PATH: process.env.PATH, HOME: '/home/alguien', USERPROFILE: 'C:\\Users\\alguien', CLAUDECODE: '1', TYCON_PROFILE: casaConConfig().env.TYCON_PROFILE };
  const repoDeVerdad = path.resolve('/no-temporal/repo');
  const pedir = (o, env) => {
    const visto = [];
    const lanzar = { spawn: (p, args, op) => { visto.push(['aparte', args.slice(1), op.detached]); return { on() {}, unref() {} }; },
      spawnSync: (p, args) => { visto.push(['esperando', args.slice(1)]); return { status: 0, stdout: 'lectura del cambio: x\n' }; } };
    return { r: RBC.pedirLectura({ repo: repoDeVerdad, lanzar, env: { ...afuera, ...env }, ...o }), visto };
  };
  assert.deepStrictEqual(pedir({ story: '/h.md', esperar: true }).visto, [['aparte', ['read', '--repo', repoDeVerdad, '--story', '/h.md'], true]], 'en una máquina no se espera ni se escribe');
  assert.deepStrictEqual(pedir({}, { CLAUDE_CODE_REMOTE: 'true' }).visto, [['aparte', ['read', '--repo', repoDeVerdad, '--write'], true]]);
  const nube = pedir({ esperar: true }, { CLAUDE_CODE_REMOTE: 'true' });
  assert.deepStrictEqual([nube.visto, nube.r], [[['esperando', ['read', '--repo', repoDeVerdad, '--write']]], { lanzado: true, motivo: 'lectura del cambio: x' }]);
  for (const env of [{ NODE_TEST_CONTEXT: 'child' }, { CI: 'true' }, { CLAUDECODE: '' }]) {
    const no = pedir({}, env);
    assert.deepStrictEqual([no.r.lanzado, no.visto.length], [false, 0], JSON.stringify(env));
  }
  // apagada en el perfil, no se pide; que falle el lanzamiento no tira a quien la pidió
  const apagada = pedir({}, { TYCON_PROFILE: casaConConfig({ perfil: { switches: { risk_shadow: 'off' } } }).env.TYCON_PROFILE });
  assert.deepStrictEqual([apagada.r.lanzado, apagada.visto.length], [false, 0], JSON.stringify(apagada.r));
  assert.equal(RBC.pedirLectura({ repo: repoDeVerdad, env: afuera, lanzar: { spawn() { throw new Error('sin procesos'); } } }).motivo, 'sin procesos');
});

function conPreciosCambiado() {
  const d = conPrecios('t36-pruebas-');
  escribir(d, 'nuevo.js', 'x\n');
  return d;
}
