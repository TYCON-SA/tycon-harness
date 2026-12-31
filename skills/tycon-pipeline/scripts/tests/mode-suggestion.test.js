'use strict';
// mode-suggestion.test.js — el modo de trabajo que sugiere el cuadro (lib/mode-suggestion.js), y lo que no cambia por
// sugerirlo: la pregunta, los nombres, el click y el modo que corre cuando no hay nadie.
//
// stable-data: sin red; cada prueba arma su casa, su perfil y su repo de git en temporales. La hora es fija.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MR = require('./lib/mode-run.js');
const { tmp, git, fabrica, perfil, clickear } = MR;
const WMC = require(path.join(MR.RAIZ, 'scripts', 'lib', 'work-mode-choice.js'));
const WM = require(path.join(MR.RAIZ, 'scripts', 'lib', 'work-modes.js'));
const SRA = require(path.join(MR.RAIZ, 'scripts', 'lib', 'signed-record-approval.js'));
const { clasificarCarril } = require(path.join(MR.SCRIPTS, 'lib', 'adhoc-list.js'));
const { suggestMode } = require(path.join(MR.SCRIPTS, 'lib', 'mode-suggestion.js'));

test.after(() => MR.limpiar());
const NOW = Date.parse('2026-12-30T21:00:00Z');
const DEFAULT_TREE = tmp('ms-tree-');   // sin sección: los cuatro de fábrica

/** Un producto con una pantalla, un archivo de permisos y otros de programa, y la rama `wt/a` recién nacida de main. */
function product() {
  const dir = tmp('ms-repo-');
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.name', 'Dev Uno');
  git(dir, 'config', 'user.email', 'lab@example.invalid');
  git(dir, 'config', 'commit.gpgsign', 'false');
  for (const f of ['tests/clientes.test.ts', 'src/pages/Clientes.tsx', 'src/auth/permisos.ts', 'src/services/precios.ts', 'src/services/a.ts', 'src/services/b.ts', 'README.md']) write(dir, f, 'x\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'base');
  git(dir, 'checkout', '-q', '-b', 'wt/a');
  return dir;
}
function write(dir, rel, text) {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
}
/** Lo que pasa `marker.js adhoc set`: los archivos, el riesgo que ya midió y el motivo. */
function changeOf(dir, files, { reason = 'un arreglo', datos = 'sin-cambio' } = {}) {
  const abs = files.map((f) => path.join(dir, f));
  return { files: abs, reason, risk: clasificarCarril({ lista: abs, datos, cwd: dir }) };
}
/** Una historia en `specs/`, con lo que lleve su encabezado. */
function story(dir, id, lines) {
  const rel = `specs/story-${id}.md`;
  write(dir, rel, ['---', `story: "${id}"`, ...lines, '---', `# Historia ${id}`, ''].join('\n'));
  return path.join(dir, rel);
}
const enter = (o) => WMC.atEntry({ live: true, ahora: NOW, presencia: null, casa: o.casa || tmp('ms-casa-'), tree: DEFAULT_TREE, sesion: 'ses-1', cambio: 'wt/a', ...o });
const optionsOf = (r) => r.cuadro.questions[0].options;
/** `[modo sugerido, su frase]`: la primera opción del cuadro, sin el «Sugerido: » ni lo que cuesta. */
function first(o) {
  const [{ label, description }] = optionsOf(enter(o));
  return [label, /^Sugerido: (.*?)\. · /.exec(description)[1]];
}

const CHICO = '4 pasos · no trae Validar la historia, Revisar el plan, Revisores, Revisión a fondo ni Probar en vivo';
const MEJORA = '9 pasos · no trae Revisar el plan, Revisión a fondo ni Probar en vivo';
const NOT_SUGGESTED = {
  'Funcionalidad nueva': 'Para algo nuevo que va a usar alguien. · 11 pasos',
  Mejora: `Para mejorar algo que ya existe y ya se usa. · ${MEJORA}`,
  'Cambio chico': `Para un arreglo chico que no necesita historia. · ${CHICO}`,
  Urgencia: `Para algo roto que no puede esperar: pasa primero. · ${CHICO}`,
};

test('T1 Cuadro_LosCuatroAprobados — el sugerido va primero, con su porqué, y los demás quedan como estaban', () => {
  const dir = product();
  const st = story(dir, '4.2', ['files_to_create:', '  - src/pages/Pagos.tsx', '  - src/services/facturas.ts', '  - tests/facturas.test.ts']);
  const cases = [
    [{ change: changeOf(dir, ['tests/clientes.test.ts']) }, 'Cambio chico', `Sugerido: un solo archivo de prueba, sin programa. · ${CHICO}`],
    [{ change: changeOf(dir, ['src/pages/Clientes.tsx', 'tests/clientes.test.ts']) }, 'Mejora', `Sugerido: cambia una pantalla que ya se usa (Clientes.tsx). · ${MEJORA}`],
    [{ change: changeOf(dir, ['src/auth/permisos.ts', 'tests/permisos.test.ts']) }, 'Funcionalidad nueva', 'Sugerido: toca accesos, claves o pagos (permisos.ts), conviene el que más controla. · 11 pasos'],
    [{ historia: '4.2', storyPath: st }, 'Funcionalidad nueva', 'Sugerido: es una historia nueva, con 2 archivos de programa. · 11 pasos'],
  ];
  for (const [o, name, says] of cases) {
    const options = optionsOf(enter({ repo: dir, ...o }));
    const others = ['Funcionalidad nueva', 'Mejora', 'Cambio chico', 'Urgencia'].filter((x) => x !== name);
    assert.deepEqual(options, [{ label: name, description: says }, ...others.map((x) => ({ label: x, description: NOT_SUGGESTED[x] }))], says);
    // entra en un teléfono, y no quedan dos marcas
    for (const x of options) assert.ok(x.description.length <= 200 && !/predeterminado/.test(x.description), x.description);
  }
});

test('T2 Regla_ValeLaPrimeraQueSeCumple', () => {
  const dir = product();
  const change = (files, o) => ({ repo: dir, change: changeOf(dir, files, o) });
  const strongest = ', conviene el que más controla';
  for (const [o, expected] of [
    // 1. lo delicado, aunque sea un solo archivo o una prueba al lado
    [change(['src/services/precios.ts'], { datos: 'cambia' }), ['Funcionalidad nueva', `cambia de dónde sale un dato o quién lo ve, o no se dijo${strongest}`]],
    [change(['src/services/precios.ts'], { datos: null }), ['Funcionalidad nueva', `cambia de dónde sale un dato o quién lo ve, o no se dijo${strongest}`]],
    [change(['.tycon/production.json']), ['Funcionalidad nueva', `toca producción (production.json)${strongest}`]],
    [change(['reportes/ventas.sql']), ['Funcionalidad nueva', /^toca (la base de datos|una migración, un instalador o un control) \(ventas\.sql\), conviene el que más controla$/]],
    // 3. pruebas y textos
    [change(['README.md']), ['Cambio chico', 'un solo archivo de texto, sin programa']],
    [change(['README.md', 'tests/clientes.test.ts']), ['Cambio chico', '2 archivos de prueba o texto, sin programa']],
    // 4. pantallas
    [change(['src/pages/Pagos.tsx']), ['Funcionalidad nueva', 'crea una pantalla nueva (Pagos.tsx)']],
    [change(['src/pages/Clientes.tsx', 'src/pages/Pagos.tsx']), ['Funcionalidad nueva', 'crea una pantalla nueva (Pagos.tsx)']],
    // 5. programa común
    [change(['src/services/precios.ts']), ['Cambio chico', 'un archivo de programa, nada delicado']],
    [change(['src/services/precios.ts', 'src/services/a.ts', 'tests/clientes.test.ts']), ['Cambio chico', 'dos archivos de programa, nada delicado']],
    [change(['src/services/precios.ts', 'src/services/a.ts', 'src/services/b.ts']), ['Mejora', '3 archivos de programa, nada delicado']],
  ]) {
    const [name, why] = first(o);
    assert.equal(name, expected[0], why);
    if (expected[1] instanceof RegExp) assert.match(why, expected[1]); else assert.equal(why, expected[1]);
  }
});

test('T3 Historia_NuevaOQueCorrigeAOtra', () => {
  const dir = product();
  const says = (id, lines) => first({ repo: dir, historia: id, storyPath: story(dir, id, lines) });
  const touches = (f) => ['files_to_modify:', `  - ${f}`];
  assert.deepEqual(says('5.1', touches('src/services/precios.ts')), ['Funcionalidad nueva', 'es una historia nueva, con 1 archivo de programa']);
  assert.deepEqual(says('5.2', ['followup_of: []', ...touches('README.md')]), ['Funcionalidad nueva', 'es una historia nueva']);
  assert.deepEqual(says('5.3', ['followup_of: ["4.2"]', ...touches('src/services/precios.ts')]), ['Mejora', 'corrige o extiende la historia 4.2']);
  // la que corrige algo delicado, la que se declara delicada y la que no dice qué toca no bajan de modo
  for (const [id, lines, why] of [
    ['5.4', touches('src/auth/permisos.ts'), 'toca accesos, claves o pagos (permisos.ts)'],
    ['5.5', ['sensible: cobros', ...touches('src/services/precios.ts')], 'la historia dice que es delicada'],
    ['5.6', ['riesgo_alto_por: [plata]', ...touches('src/services/precios.ts')], 'la historia dice que es delicada'],
    ['5.7', [], 'la historia no dice qué archivos toca'],
    ['5.8', touches('deploy/prod.yaml'), 'toca una clave, la configuración de un entorno o el despliegue (prod.yaml)'],
  ]) assert.deepEqual(says(id, ['followup_of: ["4.2"]', ...lines]), ['Funcionalidad nueva', `${why}, conviene el que más controla`], id);
  // y lo que la rama ya cambió pesa más que lo que la historia dice que toca
  const storyPath = story(dir, '5.9', ['followup_of: ["4.2"]', ...touches('src/services/precios.ts')]);
  for (const [change, why] of [
    [{ files: ['src/services/precios.ts'] }, 'corrige o extiende la historia 4.2'],
    [{ files: ['src/auth/permisos.ts'] }, 'toca accesos, claves o pagos (permisos.ts), conviene el que más controla'],
    [{ files: ['src/services/a.ts'], data: 'src/services/a.ts' }, 'puede cambiar de dónde sale un dato (a.ts), conviene el que más controla'],
    [{ risk: { nivel: 'alto', regla: 'no-pude-saber' } }, 'no se pudo medir qué toca, conviene el que más controla'],
  ]) assert.deepEqual(first({ repo: dir, historia: '5.9', storyPath, change }), [/^corrige/.test(why) ? 'Mejora' : 'Funcionalidad nueva', why]);
});

test('T3b ClavesDespliegueYBase_NuncaMenosPasos — también lo que la regla del riesgo no marca', () => {
  const dir = product();
  const says = (f) => first({ repo: dir, change: changeOf(dir, [f]) });
  const keys = 'toca una clave, la configuración de un entorno o el despliegue';
  for (const f of ['.env', 'src/web/.env.local', 'Dockerfile', 'deploy/prod.yaml', 'src/Api/appsettings.Production.json', 'infra/red.tf', 'scripts/deploy.sh', 'k8s/api.yaml']) {
    assert.deepEqual(says(f), ['Funcionalidad nueva', `${keys} (${path.basename(f)}), conviene el que más controla`], f);
  }
  assert.deepEqual(says('src/Data/Migrations/2026_Add.cs'), ['Funcionalidad nueva', 'toca la base de datos (2026_Add.cs), conviene el que más controla']);
  // un texto o una prueba en esas carpetas, y un nombre que sólo se parece, no
  for (const f of ['deploy/README.md', 'src/services/environment.ts', 'src/services/deployer.ts']) assert.equal(says(f)[0], 'Cambio chico', f);
  // la frase más larga entra en el teléfono
  const long = optionsOf(enter({ repo: dir, change: changeOf(dir, [`deploy/${'x'.repeat(60)}.yaml`]) }))[0].description;
  assert.ok(long.length <= 200, `${long.length}: ${long}`);
});

test('T4 ModosDeUnaOrganizacion — la regla mira los pasos de cada modo, no su nombre', () => {
  const dir = product();
  const off = { ...fabrica('new-feature'), archived: true, default: false };
  const own = (base, id, name, extra = {}) => ({ ...fabrica(base), id, name, default: false, ...extra });
  const archived = (id) => ({ ...fabrica(id), archived: true, default: false });
  const tree = perfil({
    'new-feature': off, improvement: archived('improvement'), 'small-change': archived('small-change'), urgent: archived('urgent'),
    rapido: own('small-change', 'rapido', 'Retoque', { default: true }),
    guardia: own('urgent', 'guardia', 'Guardia'),
    normal: own('improvement', 'normal', 'Con revisión'),
    completo: own('new-feature', 'completo', 'Entrega grande'),
  });
  const says = (files, o) => first({ repo: dir, tree, change: changeOf(dir, files, o) })[0];
  assert.equal(says(['src/auth/permisos.ts']), 'Entrega grande', 'lo delicado, el de más pasos, aunque el predeterminado sea otro');
  assert.equal(says(['src/pages/Clientes.tsx']), 'Con revisión');
  assert.equal(says(['tests/clientes.test.ts']), 'Retoque', 'el de prioridad tiene los mismos pasos y no se sugiere');
  // el recordatorio nombra el modo con prioridad de la organización
  const [broken] = optionsOf(enter({ repo: dir, tree, change: changeOf(dir, ['tests/clientes.test.ts'], { reason: 'la prueba está rota' }) }));
  assert.ok(broken.description.endsWith(' · Si está frenando a alguien, elegí Guardia'), broken.description);
  // sin un modo con revisores, lo del medio va al de más pasos; y a igual cantidad de pasos, al de más controles
  const weigh = (m) => m.w;
  const mode = (name, steps, controls, reviewers, priority = false) => ({ name, priority, w: { steps, controls }, steps: { reviewers: { on: reviewers } } });
  const screen = { modes: [mode('a', 4, 1, false), mode('b', 5, 1, false), mode('c', 5, 2, false), mode('p', 9, 9, false, true)], weigh, repo: dir, change: changeOf(dir, ['src/pages/Clientes.tsx']) };
  assert.equal(suggestMode(screen).mode.name, 'c');
  const text = { ...screen, modes: [mode('a', 4, 1, false), mode('b', 4, 3, false)], change: changeOf(dir, ['README.md']) };
  assert.equal(suggestMode(text).mode.name, 'b');
  // si todos los modos tienen prioridad, sugiere entre ésos
  assert.equal(suggestMode({ ...text, modes: [mode('p', 4, 1, false, true)] }).mode.name, 'p');
});

test('T5 LoQueNoSePudoMedir — va el modo con más pasos, y lo dice', () => {
  const dir = product();
  const strongest = ', conviene el que más controla';
  const none = ['Funcionalidad nueva', `todavía no se sabe qué archivos toca${strongest}`];
  assert.deepEqual(first({ repo: dir }), none, 'una entrada que no dice qué toca');
  assert.deepEqual(first({ repo: dir, change: { files: [], reason: 'x' } }), none);
  // un riesgo que la máquina no pudo medir, y una regla que esta pieza no conoce
  for (const regla of ['no-pude-saber', 'sin-lista', 'una-regla-nueva']) {
    assert.deepEqual(first({ repo: dir, change: { files: [path.join(dir, 'README.md')], risk: { nivel: 'alto', regla } } }), ['Funcionalidad nueva', `no se pudo medir qué toca${strongest}`], regla);
  }
  // la historia que no está, y la que no se dijo dónde está
  assert.deepEqual(first({ repo: dir, historia: '9.9', storyPath: path.join(dir, 'specs', 'no-esta.md') }), ['Funcionalidad nueva', `no se pudo medir qué toca (ENOENT)${strongest}`]);
  assert.deepEqual(first({ repo: dir, historia: '9.9' }), ['Funcionalidad nueva', 'es una historia']);
  // algo que falla adentro de la medición no tira el cuadro
  assert.deepEqual(first({ repo: dir, change: { files: [null] } }).slice(0, 1), ['Funcionalidad nueva']);
});

test('T6 ElClickDeUnCuadroSinSugerencia_SigueValiendo — la pregunta, el sello y los nombres no cambian', () => {
  const dir = product();
  const casa = tmp('ms-casa-');
  // la pregunta de un cuadro que no traía sugerencia, escrita acá letra por letra: su código sale de los modos, el cambio y la sesión
  const active = WM.readModes({ tree: DEFAULT_TREE }).active;
  const code = crypto.createHash('sha256').update(SRA.canonico({ modos: active.map((m) => [m.id, m.name]), cambio: 'wt/a', tanda: null, historia: null, sesion: 'ses-1' })).digest('hex').slice(0, 12);
  const old = `¿Con qué modo de trabajo va el cambio wt/a? Queda registrado con el cambio. (modo de trabajo · sesión ses-1 · código ${code})`;
  const o = { repo: dir, casa, change: changeOf(dir, ['src/pages/Clientes.tsx']) };
  const r = enter(o);
  assert.equal(r.cuadro.questions[0].question, old);
  assert.equal(r.cuadro.pregunta, old);
  assert.deepEqual(optionsOf(r).map((x) => x.label).sort(), active.map((m) => m.name).sort(), 'el click se reconoce por el nombre exacto');
  clickear(casa, 'ses-1', old, 'Funcionalidad nueva', NOW - 60000);
  const done = enter(o);
  assert.deepEqual([done.ok, done.registro.nombre, done.registro.como], [true, 'Funcionalidad nueva', 'click'], done.motivo);
});

test('T7 LaPersonaEligeMenosPasosQueElSugerido — vale con un click, sin avisos ni otra pregunta', () => {
  const dir = product();
  const casa = tmp('ms-casa-');
  const o = { repo: dir, casa, change: changeOf(dir, ['src/auth/permisos.ts']) };
  const r = enter(o);
  assert.equal(optionsOf(r)[0].label, 'Funcionalidad nueva');
  clickear(casa, 'ses-1', r.cuadro.pregunta, 'Cambio chico', NOW - 60000);
  for (const turn of ['con el click', 'al volver a entrar']) {
    const done = enter(o);
    assert.deepEqual([done.ok, done.registro.nombre, done.aviso, done.cuadro], [true, 'Cambio chico', undefined, undefined], turn);
    assert.equal(done.registro.nota, null, turn);
    assert.ok(!/sugeri/i.test(JSON.stringify(done)), 'lo registrado no dice que se sugería otro');
  }
});

test('T8 SinNadieQueElija_CorreElPredeterminado — la sugerencia no cambia lo que corre sin cuadro', () => {
  const dir = product();
  const o = { repo: dir, change: changeOf(dir, ['tests/clientes.test.ts']) };
  for (const presencia of [{ causa: 'owner-away' }, { causa: 'proceso' }]) {
    const r = enter({ ...o, repo: product(), presencia });
    assert.deepEqual([r.ok, r.registro.modo, r.registro.como], [true, 'new-feature', 'sin-persona'], presencia.causa);
  }
  // apagado, ni cuadro ni sugerencia; y quien arma el cuadro sin pedirla lo ve como sin ella, con el predeterminado marcado
  assert.equal(enter({ ...o, live: false }), null);
  const plain = WMC.askFor({ live: true, casa: tmp('ms-casa-'), tree: DEFAULT_TREE, repo: dir, sesion: 'ses-1', cambio: 'wt/a', change: o.change });
  assert.deepEqual([plain.questions[0].options[0].label, plain.sugerido], ['Funcionalidad nueva', undefined]);
  assert.match(plain.questions[0].options[0].description, /\(predeterminado\)/);
});

test('T8b LaReglaRota_NoSeLlevaElCuadro — sale como sin sugerencia, y lo dice', (t) => {
  const dir = product();
  const file = require.resolve('../lib/mode-suggestion.js');
  const good = require.cache[file];
  const said = [];
  t.mock.method(process.stderr, 'write', (s) => { said.push(String(s)); return true; });
  require.cache[file] = { ...good, exports: { suggestMode: () => { throw new Error('regla rota'); } } };
  let r;
  try { r = enter({ repo: dir, change: changeOf(dir, ['tests/clientes.test.ts']) }); } finally { require.cache[file] = good; t.mock.restoreAll(); }
  assert.deepEqual(optionsOf(r).map((x) => x.label), ['Funcionalidad nueva', 'Mejora', 'Cambio chico', 'Urgencia']);
  assert.match(optionsOf(r)[0].description, /\(predeterminado\)/);
  assert.equal(said.filter((s) => /sale sin uno sugerido \(regla rota\)/.test(s)).length, 1, said.join(''));
});

test('T9 Urgencia_SeRecuerdaYNoSeSugiere', () => {
  const dir = product();
  const TIP = ' · Si está frenando a alguien, elegí Urgencia';
  const says = (reason, files = ['src/services/precios.ts']) => optionsOf(enter({ repo: dir, change: changeOf(dir, files, { reason }) }))[0];
  for (const reason of ['La prueba está rota', 'main en rojo', 'el total no anda', 'los pedidos no abren', 'Se cayó: falló el cobro', 'rompió el listado', 'the build is broken']) {
    const o = says(reason);
    assert.equal(o.label, 'Cambio chico', reason);
    assert.ok(o.description.endsWith(TIP), `${reason}: ${o.description}`);
    assert.ok(o.description.length <= 200, `${o.description.length} letras`);
  }
  for (const reason of ['Cambiar el texto del botón', 'sumar un protocolo', 'el derrotero nuevo', '']) assert.ok(!says(reason).description.includes('Urgencia'), reason);
  // con uno sugerido de más pasos no lo recuerda: elegir la urgencia ahí es sacarse pasos
  for (const files of [['src/pages/Clientes.tsx'], ['src/auth/permisos.ts']]) assert.ok(!says('está roto', files).description.includes('Urgencia'), files[0]);
});

// 🔴 Falla con: rutas del diff (que van desde la raíz de git) resueltas contra la subcarpeta, y con un diff que esconde de
//    dónde salió un archivo movido.
const SIGNALS = [{ id: 'consulta', strength: 'strong', pattern: 'SELECT ', files: ['**/*.ts', '**/*.tsx'], exclude: [], says: 'consulta la base' }];
test('T10b RepoEnUnaSubcarpeta — las rutas se miden desde la raíz de git', () => {
  const dir = product();
  git(dir, 'checkout', '-q', 'main');
  write(dir, 'app/src/pages/Clientes.tsx', 'x\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'app');
  git(dir, 'checkout', '-q', '-B', 'wt/a');
  const app = path.join(dir, 'app');
  const says = () => WMC.choose({ casa: tmp('ms-casa-'), repo: app, tree: DEFAULT_TREE, sesion: 'ses-1', ahora: NOW, senales: SIGNALS, base: 'main' }).cuadro.questions[0].options[0].description;
  write(dir, 'app/src/pages/Clientes.tsx', 'y\n');
  assert.match(says(), /^Sugerido: cambia una pantalla que ya se usa \(Clientes\.tsx\)\./);
  // la que la rama ya creó y commiteó, nueva: al elegir de nuevo y al abrir un arreglo
  write(dir, 'app/src/pages/Pagos.tsx', 'x\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'pantalla');
  assert.match(says(), /^Sugerido: crea una pantalla nueva \(Pagos\.tsx\)\./);
  const change = { files: [path.join(app, 'src/pages/Pagos.tsx')], risk: { nivel: 'comun' } };
  assert.deepEqual(first({ repo: app, base: 'main', change }), ['Funcionalidad nueva', 'crea una pantalla nueva (Pagos.tsx)']);
  // lo delicado que está afuera de la subcarpeta también cuenta
  write(dir, 'src/auth/permisos.ts', 'y\n');
  assert.match(says(), /^Sugerido: toca accesos, claves o pagos \(permisos\.ts\)/);
});

test('T10c ArchivoDelicadoQueSeMueve — cuenta de dónde salió', () => {
  const dir = product();
  const says = () => WMC.choose({ casa: tmp('ms-casa-'), repo: dir, tree: DEFAULT_TREE, sesion: 'ses-1', ahora: NOW, senales: SIGNALS, base: 'main' }).cuadro.questions[0].options[0].description;
  git(dir, 'mv', 'src/auth/permisos.ts', 'src/services/z.ts');
  assert.match(says(), /^Sugerido: toca accesos, claves o pagos \(permisos\.ts\)/, 'sin commitear');
  git(dir, 'commit', '-q', '-m', 'movido');
  assert.match(says(), /^Sugerido: toca accesos, claves o pagos \(permisos\.ts\)/, 'commiteado');
});

test('T10 Choose_SugierePorLoQueLaRamaYaCambio', () => {
  const dir = product();
  const casa = tmp('ms-casa-');
  // la señal de un paquete que conoce esta tecnología: sin ninguna, todo archivo de programa cuenta como «puede cambiar un dato»
  const senales = [{ id: 'consulta', strength: 'strong', pattern: 'SELECT ', files: ['**/*.ts', '**/*.tsx'], exclude: [], says: 'consulta la base' }];
  const choose = (o = {}) => WMC.choose({ casa, repo: dir, tree: DEFAULT_TREE, sesion: 'ses-1', ahora: NOW, senales, base: 'main', ...o }).cuadro;
  const says = (o) => choose(o).questions[0].options[0].description;
  assert.match(says(), /^Sugerido: todavía no se sabe qué archivos toca/);
  // lo que escribe el arnés y las historias no cuentan; una prueba sin commitear, sí
  write(dir, '.tycon/work-mode-choices/x.json', '{}\n');
  assert.match(says(), /^Sugerido: todavía no se sabe qué archivos toca/);
  write(dir, 'tests/clientes.test.ts', 'y\n');
  assert.match(says(), /^Sugerido: un solo archivo de prueba, sin programa\./);
  // una pantalla que la rama ya creó y commiteó sigue siendo nueva: se mira contra la base
  write(dir, 'src/pages/Pagos.tsx', 'x\n');
  git(dir, 'add', 'src', 'tests');
  git(dir, 'commit', '-q', '-m', 'pantalla');
  assert.match(says(), /^Sugerido: crea una pantalla nueva \(Pagos\.tsx\)\./);
  // lo de accesos y lo que consulta la base, el que más controla
  write(dir, 'src/auth/permisos.ts', 'y\n');
  assert.match(says(), /^Sugerido: toca accesos, claves o pagos \(permisos\.ts\)/);
  write(dir, 'src/services/precios.ts', 'SELECT * FROM precios\n');
  assert.match(says(), /^Sugerido: puede cambiar de dónde sale un dato \(precios\.ts\), conviene el que más controla\./);
  // sin poder medir si toca un dato, también, y lo dice
  const blind = choose({ senales: null, packsDir: path.join(dir, 'README.md') }).questions[0].options[0];
  assert.deepEqual([blind.label, /^Sugerido: (?:no se pudo medir qué toca|puede cambiar de dónde sale un dato)/.test(blind.description)], ['Funcionalidad nueva', true], blind.description);
});
