'use strict';
/**
 * bash-gate-repeated-work.test.js — el freno de escrituras no repite el mismo trabajo dentro de una decisión (T-1130).
 *
 * QUÉ CUIDA: un comando con cabeceras de bloque sin `;` se lee varias veces, una por cada lectura posible, y en cada una
 * se analizaban de nuevo los mismos guiones y los módulos que importan (120 guiones, diez veces: 16 a 19 s de
 * procesador). Y el que edita en el lugar con muchos `cd` miraba en el disco cada palabra desde cada carpeta, también las
 * repetidas (96.000 consultas para 10.800 distintas). Se cuenta el trabajo, no los segundos: no depende de la carga.
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/bash-gate-repeated-work.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { conCarpetaPersonal } = require('./lib/fake-home.js');
const bash = require(path.join(__dirname, '..', 'on-bash-write-gate.js'));
const lector = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'shell-parse.js'));

const HISTORIA = '---\nstory: "1.1"\nstatus: ready-for-dev\n---\n# Historia\n';
// cuatro cabeceras de bloque sin `;` detrás: el comando se lee tal cual y con el `;` de varias maneras
const CON_LECTURAS = (cuerpo) => `${cuerpo}; for n in 1 2; do echo "$(echo $n) d=(x) (y) (z)"; done; if (true) then echo a; fi; if (true) then echo b; fi`;

function laboratorio(t) {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'repeated-work-')));
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'repeated-work-casa-'));
  t.after(() => { for (const d of [raiz, casa]) fs.rmSync(d, { recursive: true, force: true }); });
  const poner = (rel, texto) => { const f = path.join(raiz, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, texto); };
  const juzgar = (command, cwd = raiz) => conCarpetaPersonal(casa, () => bash.handle(
    { tool_name: 'Bash', session_id: 'repeated-work', cwd, tool_input: { command } }, { stateDir: path.join(casa, 'estado') }));
  return { raiz, poner, juzgar };
}

/** Cuántas veces el lector común lee un texto que contiene `marca`, mientras corre `fn`. */
function lecturasDe(marca, fn) {
  const orig = lector.leerComando;
  let n = 0;
  lector.leerComando = function (texto) { if (String(texto).includes(marca)) n++; return orig.apply(this, arguments); };
  try { fn(); } finally { lector.leerComando = orig; }
  return n;
}

test('GuionNombrado_VariasLecturasDelComando_SeAnalizaUnaVez', (t) => {
  const l = laboratorio(t);
  l.poner('t.js', "const m = require('./m.js');\nconsole.log('MARCA_GUION', m);\n");
  l.poner('m.js', "module.exports = 'MARCA_MODULO';\n");
  const unaLectura = [lecturasDe('MARCA_GUION', () => l.juzgar('node t.js')), lecturasDe('MARCA_MODULO', () => l.juzgar('node t.js'))];
  assert.ok(unaLectura.every((n) => n >= 1), `el guion y su módulo se analizan: ${unaLectura}`);
  const varias = [lecturasDe('MARCA_GUION', () => l.juzgar(CON_LECTURAS('node t.js'))), lecturasDe('MARCA_MODULO', () => l.juzgar(CON_LECTURAS('node t.js')))];
  assert.deepStrictEqual(varias, unaLectura, 'con varias lecturas del comando, cada guion se analiza las mismas veces que con una');
});

test('GuionQueEscribeUnaHistoria_VariasLecturas_SigueFrenando_YLaDecisionSiguienteLeeElArchivoDeNuevo', (t) => {
  const l = laboratorio(t);
  l.poner('specs/story-1-1.md', HISTORIA);
  l.poner('t.js', "require('fs').writeFileSync('specs/story-1-1.md', 'x');\n");
  const r = l.juzgar(CON_LECTURAS('node t.js'));
  assert.ok(r && r.block, 'un guion que escribe una historia frena');
  l.poner('t.js', "console.log('nada');\n");
  assert.strictEqual(l.juzgar(CON_LECTURAS('node t.js')), null, 'el guion cambió: la decisión siguiente no usa lo guardado');
  l.poner('t.js', "require('fs').writeFileSync(process.argv[2], 'x');\n");
  assert.strictEqual(l.juzgar(CON_LECTURAS('node t.js salida.txt')), null);
  assert.ok((l.juzgar(CON_LECTURAS('node t.js salida.txt; node t.js specs/story-1-1.md')) || {}).block, 'el mismo guion con otros argumentos se analiza aparte');
});

test('EditaEnElLugar_ConMuchosCd_NoMiraDosVecesLaMismaPalabraDesdeLaMismaCarpeta', (t) => {
  const l = laboratorio(t);
  for (const d of ['a', 'b']) l.poner(`${d}/x.txt`, 'x\n');
  const vueltas = 20;
  const command = `${Array.from({ length: vueltas }, () => 'cd a; cd ../b; sed -i "" s/uno/dos/ x.txt; awk 1 x.txt').join('; ')} | cut -c1-9`;
  const orig = fs.statSync;
  const veces = new Map();
  fs.statSync = function (p) { const k = String(p); if (path.basename(k) === 'x.txt') veces.set(k, (veces.get(k) || 0) + 1); return orig.apply(this, arguments); };
  try { l.juzgar(command); } finally { fs.statSync = orig; }
  const total = [...veces.values()].reduce((a, b) => a + b, 0);
  // 40 veces la palabra por 41 carpetas (3 distintas): 1.640 consultas por lectura del comando; sin repetir, 3
  assert.ok(total >= 1, 'el archivo que edita se mira');
  assert.ok(total < 200, `la misma palabra desde la misma carpeta se mira una vez por lectura: ${total} consultas`);
});

test('EditaEnElLugar_UnaHistoriaDetrasDeVariosCd_SigueFrenando', (t) => {
  const l = laboratorio(t);
  l.poner('a/x.txt', 'x\n');
  l.poner('specs/story-1-1.md', HISTORIA);
  const r = l.juzgar('cd a; cd ..; cd a; cd ../specs; sed -i "" s/ready-for-dev/done/ story-1-1.md; sed -i "" s/a/b/ story-1-1.md | cat');
  assert.ok(r && r.block, 'la historia que edita el sed frena');
});

/** Cuántas veces se mira en el disco una ruta que termina en `nombre`, mientras corre `fn`. */
function consultasA(nombre, fn) {
  const orig = fs.statSync;
  let n = 0;
  fs.statSync = function (p) { if (String(p).endsWith(nombre)) n++; return orig.apply(this, arguments); };
  try { fn(); } finally { fs.statSync = orig; }
  return n;
}

// 🔴 Falla con: el mismo texto partido en sus comandos una vez por cada regla que lo mira (T-1106, T-1213). Un guion largo
//    corrido por nombre pasaba el plazo del freno con la máquina cargada; cada lectura repetida mira además en el disco
//    las carpetas que le pasa a un `xargs`, y eso es lo que se cuenta: no depende de la carga
test('LecturaPorOtroPrograma_VariasReglasElMismoTexto_MiraLaCarpetaUnaVezPorLectura', (t) => {
  const l = laboratorio(t);
  l.poner('carpeta_marca/a.txt', 'a\n');
  assert.strictEqual(consultasA('carpeta_marca', () => l.juzgar('ls carpeta_marca | xargs cat')), 1, 'una lectura del comando: una consulta');
  // la decisión siguiente no recibe lo de la anterior: la carpeta puede haber cambiado entre dos comandos
  assert.strictEqual(consultasA('carpeta_marca', () => l.juzgar('ls carpeta_marca | xargs cat')), 1, 'la decisión siguiente mira de nuevo');
  // con un comentario apagado, el comando se lee dos veces, y la segunda lectura no recibe lo de la primera
  const conComentario = consultasA('carpeta_marca', () => l.juzgar('x=$(ls carpeta_marca | xargs cat); echo "$x" > /tmp/z # nota'));
  assert.ok(conComentario >= 2 && conComentario <= 4, `dos lecturas, cada una con el texto y su \`$(…)\`: ${conComentario} consultas`);
});

test('LecturaPorOtroPrograma_SegundaLecturaConElComentario_SigueFrenando', (t) => {
  const l = laboratorio(t);
  l.poner('specs/story-1-1.md', HISTORIA);
  // la primera lectura apaga el comentario y no ve el `xargs`; la segunda, sin apagarlo, ve el que borra la historia. Si
  // recibiera lo que leyó la primera, no lo vería
  const r = l.juzgar('echo x # ; ls specs | xargs -I{} cp /tmp/a specs/{}');
  assert.ok(r && r.block, `el borrado de la historia frena: ${r && r.block}`);
});

test('UnaVezPorLectura_LoRecordadoQueApagoUnComentario_LoVuelveADecir', () => {
  const { unaVezPorLectura } = require(path.join(__dirname, '..', 'lib', 'bash-gate-once.js'));
  const { modoDeLectura } = require(path.join(__dirname, '..', 'lib', 'bash-gate-targets.js'));
  const { unaDecision } = require(path.join(__dirname, '..', 'lib', 'bash-gate-decision-memo.js'));
  const antes = modoDeLectura().apagoAlgo;
  try {
    unaDecision(() => {
      let lecturas = 0;
      const leer = () => { lecturas++; modoDeLectura({ apagoAlgo: true }); return ['a']; };
      modoDeLectura({ apagoAlgo: false });
      unaVezPorLectura('prueba', 'x', leer);
      // una lectura de adentro (el guion que corre otro guion) empieza con la marca apagada y recibe lo recordado
      modoDeLectura({ apagoAlgo: false });
      assert.deepStrictEqual(unaVezPorLectura('prueba', 'x', leer), ['a']);
      assert.strictEqual(lecturas, 1, 'se leyó una vez');
      assert.strictEqual(modoDeLectura().apagoAlgo, true, 'lo recordado vuelve a decir que apagó un comentario: si no, no hay segunda lectura');
    });
  } finally {
    modoDeLectura({ apagoAlgo: antes });
  }
});

// ── si el repo tiene historias, una vez por comando (T-1175) ─────────────────────────────────────────────────────────

const descubridor = require(path.join(__dirname, '..', 'lib', 'story-discovery.js'));
const { GUION_TOPE } = require(path.join(__dirname, '..', 'lib', 'bash-gate-words.js'));
// más grande que lo que el freno lee entero: si escribe y dice «historia», el freno pregunta si el repo tiene historias
const GUION_GRANDE = `# arma la historia de cada alumno\nopen('salida.csv', 'w').write('x')\n${`# ${'x'.repeat(200)}\n`.repeat(Math.ceil((GUION_TOPE + 44 * 1024) / 203))}`;

/** Las raíces que se recorren buscando historias mientras corre `fn`; `contestar`, si está, reemplaza al recorrido. */
function recorridosDe(fn, contestar) {
  const orig = descubridor.discoverStories;
  const raices = [];
  descubridor.discoverStories = function (raiz) {
    raices.push(raiz);
    return contestar ? { stories: [], excluded: [], warnings: [], partial: false, ...contestar(raices.length) } : orig.apply(this, arguments);
  };
  try { return { salida: fn(), raices }; } finally { descubridor.discoverStories = orig; }
}

/** Un repo con `n` guiones grandes, cada uno en su carpeta, y el comando que los corre a todos. */
function conGuionesGrandes(t, n) {
  const l = laboratorio(t);
  fs.mkdirSync(path.join(l.raiz, '.git'));
  const guiones = Array.from({ length: n }, (_, i) => `g${i}/barrido.py`);
  for (const g of guiones) l.poner(g, GUION_GRANDE);
  return { ...l, command: guiones.map((g) => `python3 ${g}`).join('; ') };
}

test('GuionesGrandes_VariosEnUnComando_ElRepoSeRecorreUnaVez', (t) => {
  const l = conGuionesGrandes(t, 6);
  const { salida, raices } = recorridosDe(() => l.juzgar(l.command));
  assert.strictEqual(salida, null, 'en un repo sin historias, la palabra suelta no frena');
  assert.deepStrictEqual(raices, [l.raiz], 'seis guiones del mismo repo, en seis carpetas: un solo recorrido');
});

test('GuionesGrandes_DosRepos_CadaUnoSeRecorreUnaVez_YElQueTieneHistoriasFrena', (t) => {
  const l = conGuionesGrandes(t, 2);
  const otro = conGuionesGrandes(t, 2);
  otro.poner('specs/story-1-1.md', HISTORIA);
  const command = `${l.command}; python3 ${otro.raiz}/g0/barrido.py`;
  const { salida, raices } = recorridosDe(() => l.juzgar(command));
  assert.ok(salida && salida.block, 'lo contestado de un repo no vale para otro');
  assert.deepStrictEqual(raices, [l.raiz, otro.raiz]);
});

test('GuionesGrandes_LaPrimeraHistoriaEntreDosComandos_SeVe', (t) => {
  const l = conGuionesGrandes(t, 2);
  assert.strictEqual(l.juzgar(l.command), null);
  l.poner('docs/story-1-1.md', HISTORIA);
  assert.ok((l.juzgar(l.command) || {}).block, 'lo guardado dura un comando: el siguiente recorre de nuevo');
});

test('GuionesGrandes_UnRecorridoQueNoTermino_NoSeGuarda', (t) => {
  const l = conGuionesGrandes(t, 2);
  // el primero y su reintento no terminan; el siguiente encuentra una historia
  const { salida } = recorridosDe(() => l.juzgar(l.command), (n) => (n <= 2 ? { partial: true } : { stories: [{ id: '1.1', path: '/x/story-1.1.md' }] }));
  assert.ok(salida && salida.block, 'un «ninguna» de un recorrido cortado no contesta por los demás guiones');
});

test('GuionesGrandes_UnRecorridoCortadoQueSoloVioEjemplos_NoSeGuarda', (t) => {
  const l = conGuionesGrandes(t, 2);
  // el primero se corta y sólo vio una historia de ejemplo, que no cuenta; el siguiente encuentra una de verdad
  const { salida } = recorridosDe(() => l.juzgar(l.command), (n) => (n === 1
    ? { partial: true, stories: [{ id: '9.9', path: '/x/tests/fixtures/story-9.9.md' }] }
    : { stories: [{ id: '1.1', path: '/x/story-1.1.md' }] }));
  assert.ok(salida && salida.block, 'lo que vio un recorrido cortado no alcanza para decir que no hay historias');
});

test('GuionesGrandes_LaCarpetaTyconCreadaEnElMedio_SeVe', (t) => {
  const l = conGuionesGrandes(t, 2);
  const { salida } = recorridosDe(() => l.juzgar(l.command), () => { fs.mkdirSync(path.join(l.raiz, '.tycon'), { recursive: true }); return {}; });
  assert.ok(salida && salida.block, 'si hay `.tycon/` se mira en el disco cada vez: sólo se guarda el recorrido');
});

// ── los archivos de control, una vez por comando (T-1698) ────────────────────────────────────────────────────────────

/** Un repo del arnés de juguete (lo es por el nombre de su carpeta: no tiene remoto), con su constancia de controles. */
function repoDelArnes(t) {
  const l = laboratorio(t);
  const nombre = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'harness-repo.js')).SEGMENTOS_DEL_ARNES[0];
  const raiz = path.join(l.raiz, nombre, 'clon');
  const poner = (rel, texto) => l.poner(path.join(nombre, 'clon', rel), texto);
  fs.mkdirSync(path.join(raiz, '.git'), { recursive: true });
  poner('scripts/ci/controls-from-base.json', JSON.stringify({ controls: [{ script: 'lib/freno.js' }] }));
  poner('lib/freno.js', "require('./uno.js');\n");
  poner('lib/uno.js', '1;\n');
  // de lo grave por su nombre, pero sólo mientras sea un archivo de control
  poner('lib/nueva-signature.js', '2;\n');
  return { raiz, poner, juzgar: (command) => l.juzgar(command, raiz) };
}

// 🔴 Falla con: los archivos de control mirados de nuevo por cada destino del comando. Con cientos de archivos y un guion
//    que nombra muchas rutas eran casi un millón de miradas, y con la máquina cargada el freno se acercaba a su plazo
test('ArchivosDeControl_UnComandoConMuchosDestinos_SeMiranUnaVez', (t) => {
  const l = repoDelArnes(t);
  // un guion que escribe muchas notas y al final un control: el riesgo se pregunta ruta por ruta hasta encontrarlo
  l.poner('lib/uno.js', "require('./nueva-signature.js');\n");
  l.poner('notas.js', `const fs = require('fs');\n${Array.from({ length: 12 }, (_, i) => `fs.appendFileSync('docs/${i}.txt', 'x');\n`).join('')}fs.appendFileSync('lib/nueva-signature.js', 'x');\n`);
  const muchos = Array.from({ length: 12 }, (_, i) => `rm docs/${i}.md; echo x >> docs/${i}.txt`).join('; ');
  for (const [cual, command, frena] of [['muchos destinos', muchos, false], ['el guion', 'node notas.js', true], ['el guion otra vez', 'node notas.js', true]]) {
    const orig = fs.statSync;
    const veces = {};
    fs.statSync = function (p, ...r) {
      const rel = path.relative(l.raiz, String(p)).split(path.sep).join('/');
      if (r[0] && r[0].bigint && /^lib\/(freno|uno)\.js$/.test(rel)) veces[rel] = (veces[rel] || 0) + 1;
      return orig.call(this, p, ...r);
    };
    let r;
    try { r = l.juzgar(command); } finally { fs.statSync = orig; }
    assert.strictEqual(/RUTA DE RIESGO ALTO DEL ARNÉS/.test((r || {}).block || ''), frena, `${cual}: ${r && r.block}`);
    assert.deepStrictEqual(veces, { 'lib/freno.js': 1, 'lib/uno.js': 1 }, cual);
  }
});

// 🔴 Falla con: lo mirado para un comando usado en el siguiente: un archivo que pasó a ser de control se escribiría sin freno
test('ArchivosDeControl_UnoQueCambiaEntreDosComandos_ElSegundoLoVe', (t) => {
  const l = repoDelArnes(t);
  const command = 'echo x >> lib/nueva-signature.js';
  assert.strictEqual(l.juzgar(command), null, 'todavía no es un archivo de control');
  l.poner('lib/freno.js', "require('./uno.js');\nrequire('./nueva-signature.js');\n");
  assert.match((l.juzgar(command) || {}).block || '', /RUTA DE RIESGO ALTO DEL ARNÉS/, 'ahora lo carga un guion de control');
  l.poner('lib/freno.js', "require('./uno.js');\n");
  assert.strictEqual(l.juzgar(command), null, 'dejó de serlo');
});

// ── lo guardado de un guion ──────────────────────────────────────────────────────────────────────────────────────────

const memo = require(path.join(__dirname, '..', 'lib', 'bash-gate-decision-memo.js'));

/** Un `modoDeLectura` de prueba, con su estado a la vista. */
function modoDePrueba() {
  const estado = { leerComentarios: true, apagoAlgo: false };
  return Object.assign((cambios = {}) => Object.assign(estado, cambios), { estado });
}

test('GuionUnaVez_SiApagoUnComentario_LoDiceTambienCuandoSaleDeLoGuardado', () => {
  const modo = modoDePrueba();
  let n = 0;
  const analizar = (g) => { n++; if (g.texto.includes('#')) modo({ apagoAlgo: true }); return { rutas: [g.texto] }; };
  memo.unaDecision(() => {
    for (const _ of [1, 2, 3]) {
      modo({ apagoAlgo: false });
      memo.guionUnaVez({ interprete: 'sh', argv: [], texto: 'a # b' }, analizar, modo);
      assert.strictEqual(modo.estado.apagoAlgo, true, 'la segunda lectura del comando depende de este aviso');
    }
    assert.strictEqual(n, 1);
    modo({ apagoAlgo: false });
    memo.guionUnaVez({ interprete: 'sh', argv: [], texto: 'sin' }, analizar, modo);
    assert.strictEqual(modo.estado.apagoAlgo, false, 'uno que no apagó nada no lo dice');
    modo({ apagoAlgo: true });
    memo.guionUnaVez({ interprete: 'sh', argv: [], texto: 'otro' }, analizar, modo);
    assert.strictEqual(modo.estado.apagoAlgo, true, 'y no borra lo que ya estaba dicho');
  });
});

test('GuionUnaVez_OtroInterprete_OtrosArgumentos_OtroTexto_OtraLecturaDeComentarios_SeAnalizanAparte', () => {
  const modo = modoDePrueba();
  let n = 0;
  const ver = (g) => memo.guionUnaVez({ interprete: 'node', argv: ['a'], texto: 't', ...g }, () => ++n, modo);
  memo.unaDecision(() => {
    assert.deepStrictEqual([ver({}), ver({}), ver({ interprete: 'python3' }), ver({ argv: ['a', 'b'] }), ver({ argv: ['a\0b'] }), ver({ texto: 'u' })], [1, 1, 2, 3, 4, 5]);
    modo({ leerComentarios: false });
    assert.strictEqual(ver({}), 6);
    assert.throws(() => memo.guionUnaVez({ interprete: 'x', argv: [], texto: '' }, () => { modo({ apagoAlgo: true }); throw new Error('cae'); }, modo), /cae/);
    assert.strictEqual(modo.estado.apagoAlgo, true, 'un error no se guarda ni pierde el aviso');
  });
  assert.strictEqual(ver({}), 7, 'fuera de una decisión se analiza siempre');
});

// 🔴 Falla con (T-2168): que un argumento con un salto de renglón (una nota de varios renglones) esconda la apertura del
//    guion en la forma de lectura, y el código entero se lea como comandos de la terminal: más lento, y con destinos
//    falsos (`copy = c;` se leía como una copia a `c`). Y con que lo que el guion escribe de verdad deje de verse.
test('GuionEnArchivo_ArgumentoConRenglones_ElCuerpoNoSeLeeComoComandos @T-2168', () => {
  const { escritosDelGuion } = require(path.join(__dirname, '..', 'lib', 'bash-gate-targets.js'));
  const texto = "let copia = null;\nfor (const c of lista) {\n  copy = c;\n}\nrequire('fs').writeFileSync('salida.txt', String(copia));\n";
  const rutas = (nota) => escritosDelGuion({ interprete: 'node', argv: ['note', nota], texto, archivo: '/x/t.js' }).rutas;
  for (const nota of ['uno\ndos', 'uno\r\ndos', 'uno dos']) assert.deepStrictEqual(rutas(nota), ['salida.txt'], JSON.stringify(nota));
});
