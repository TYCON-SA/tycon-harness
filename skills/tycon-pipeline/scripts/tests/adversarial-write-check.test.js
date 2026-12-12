'use strict';
/**
 * adversarial-write-check.test.js — el resultado del pase adversarial no declara limpia una lente sin su constancia (A462).
 *
 *   T1 AdversarialWrite_SeisLimpiasDosCarpetas_CuatroSinMedir — seis lentes declaradas limpias y sólo dos
 *                                                              carpetas de prueba; las cuatro sin carpeta quedan sin medir
 *   T2 AdversarialWrite_DijoQueCorrioSinConstancia             — una lente que nombró su carpeta y no la dejó: sin medir, con
 *                                                              el motivo «dijo que corrió y no dejó constancia»
 *   T3 AdversarialWrite_AlEscribirConWriteOEdit_Frena          — el control de antes de editar frena Write y Edit de un
 *                                                              resultado así, y uno que no es JSON; deja pasar el comprobado
 *   T4 AdversarialWrite_Comprobar_EscribeElComprobado          — el comando `comprobar` escribe el resultado con las
 *                                                              lentes comprobadas y sale 3 (no medido)
 *   T5 AdversarialWrite_WorkflowLite_ComprobadoAntesDeOut      — workflow-lite --out escribe el resultado ya comprobado
 *   T6 AdversarialWrite_CarpetaCompartida_NoCuenta             — una carpeta repartida entre lentes por un enlace, o con un
 *                                                              nombre de lente con «..», no cuenta, tampoco al cerrar; la
 *                                                              revisión del plan no se toca; una lente sin conteo se mira
 *
 * 🔴 Falla con: un pase que declara seis miradas limpias con dos carpetas y se
 *    escribe así: sin la comprobación al escribir, ese resultado queda en disco como limpio.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const V = require(path.join(SCRIPTS, 'lib', 'adversarial-verdict.js'));
const CONTROL = require(path.join(SCRIPTS, 'on-adversarial-result-write.js'));
const LENTES = ['traversal-completeness', 'false-negative-classification', 'algorithmic-correctness', 'false-positive-edge', 'determinism-ordering', 'integration-contracts'];
const CON_CARPETA = ['determinism-ordering', 'false-positive-edge'];

// Lo que cambia sobre las lentes que el resultado trae, sin las del pase que no trae (cada caso arma sólo las que mira).
const propias = (r) => r.cambiadas.filter((c) => !/el resultado no la trae/.test(c.motivo));

/** Una carpeta de corrida con seis lentes «medida» sin hallazgos y sólo dos carpetas de prueba. */
function corrida(t, conCarpeta = CON_CARPETA) {
  const run = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'a462-run-')));
  t.after(() => fs.rmSync(run, { recursive: true, force: true }));
  for (const l of conCarpeta) {
    const d = path.join(run, 'step-05b-probes', `caza-${l}`);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'COMO-SE-CORRIO.txt'), 'cd /tmp/lab && node --test probe.test.js\n✔ recorre las ramas anidadas (2 ms)\n✔ ningún caso queda afuera (1 ms)\n');
    // la sonda que corrió el cazador: una lente limpia no cuenta con la nota sola
    fs.writeFileSync(path.join(d, 'probe.js.txt'), 'assert.deepEqual(recorrer([]), []) // la sonda\n');
  }
  const resultado = path.join(run, 'step-05b-adversarial.json');
  const obj = {
    confirmed: [], probes_dir: path.join(run, 'step-05b-probes'), detalle: [], medido: true, lentes_sin_medir: [],
    all_lenses: LENTES.map((l) => ({ lens: l, count: 0 })),
    lentes: LENTES.map((l) => ({ lens: l, estado: 'medida', count: 0, base: 'abc1234', probe_dir: path.join(run, 'step-05b-probes', `caza-${l}`) })),
  };
  return { run, resultado, obj };
}

test('T1 AdversarialWrite_SeisLimpiasDosCarpetas_CuatroSinMedir — cuatro sin carpeta, cuatro sin medir', (t) => {
  const { run, resultado, obj } = corrida(t);
  const r = V.comprobarLentes(obj, { resultado, repo: run });
  assert.deepStrictEqual(r.cambiadas.map((c) => c.lens).sort(), LENTES.filter((l) => !CON_CARPETA.includes(l)).sort());
  assert.strictEqual(r.obj.medido, false, 'el pase queda no medido');
  assert.deepStrictEqual(r.obj.lentes_sin_medir.sort(), r.cambiadas.map((c) => c.lens).sort());
  assert.deepStrictEqual(r.obj.lentes.filter((l) => l.estado === 'medida').map((l) => l.lens).sort(), [...CON_CARPETA].sort(), 'las dos con carpeta siguen medidas');
  assert.ok(obj.medido === true && obj.lentes.every((l) => l.estado === 'medida'), 'el objeto de entrada no se toca');
  // y el cierre, con la misma regla, tampoco lo da por medido
  assert.strictEqual(V.medicionDelResultado(obj, { resultado, repo: run }).medido, false);
});

test('T2 AdversarialWrite_DijoQueCorrioSinConstancia — el motivo dice que corrió y no dejó constancia', (t) => {
  const { run, resultado, obj } = corrida(t, []);
  const una = { ...obj, lentes: [obj.lentes[0]], all_lenses: [obj.all_lenses[0]] };
  const r = V.comprobarLentes(una, { resultado, repo: run });
  assert.deepStrictEqual(propias(r).map((c) => c.lens), [LENTES[0]]);
  assert.match(r.obj.lentes[0].motivo, /^dijo que corrió y no dejó constancia \(sin prueba guardada en disco\)$/);
  // una carpeta ajena (la de otra lente) tampoco vale: repartir una carpeta entre lentes no cuenta
  fs.mkdirSync(path.join(run, 'step-05b-probes', 'caza-determinism-ordering'), { recursive: true });
  fs.writeFileSync(path.join(run, 'step-05b-probes', 'caza-determinism-ordering', 'COMO-SE-CORRIO.txt'), 'x\n');
  const ajena = { ...una, lentes: [{ ...una.lentes[0], probe_dir: path.join(run, 'step-05b-probes', 'caza-determinism-ordering') }] };
  assert.match(V.comprobarLentes(ajena, { resultado, repo: run }).obj.lentes[0].motivo, /no está en la carpeta de la lente/);
  // una lente con hallazgos también pide su carpeta: un hallazgo no reemplaza la búsqueda (A470)
  const conHallazgo = { ...una, detalle: [{ lens: LENTES[0] }], lentes: [{ ...una.lentes[0], count: 1 }] };
  assert.deepStrictEqual(propias(V.comprobarLentes(conHallazgo, { resultado, repo: run })).map((c) => c.lens), [LENTES[0]]);
});

test('T3 AdversarialWrite_AlEscribirConWriteOEdit_Frena — el control de antes de editar', (t) => {
  const { run, resultado, obj } = corrida(t);
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'a462-state-'));
  t.after(() => fs.rmSync(state, { recursive: true, force: true }));
  const escribir = (content, file = resultado) => CONTROL.handle({ tool_name: 'Write', cwd: run, session_id: 's-a462', tool_input: { file_path: file, content } }, { stateDir: state });
  const r = escribir(JSON.stringify(obj));
  assert.ok(r && r.block, 'frena');
  for (const l of LENTES.filter((x) => !CON_CARPETA.includes(x))) assert.match(r.block, new RegExp(`· ${l}: dijo que corrió y no dejó constancia`));
  assert.match(r.block, /comprobar <el JSON del pase> --out /, 'dice cómo escribirlo bien');
  // el comprobado pasa
  assert.strictEqual(escribir(JSON.stringify(V.comprobarLentes(obj, { resultado, repo: run }).obj)), null);
  // un resultado que no es JSON frena; otro archivo ni se mira
  assert.ok(escribir('{ no es json').block);
  assert.strictEqual(escribir(JSON.stringify(obj), path.join(run, 'otro.json')), null);
  // Edit: lo que se juzga es el archivo como queda. Subir una lente sin carpeta de sin-medir a medida frena
  const comprobado = V.comprobarLentes(obj, { resultado, repo: run }).obj;
  fs.writeFileSync(resultado, JSON.stringify(comprobado, null, 1));
  const texto = fs.readFileSync(resultado, 'utf8');
  const i = texto.indexOf('"sin-medir"');
  assert.ok(i > 0);
  const viejo = texto.slice(i, texto.indexOf('\n', i));
  const e = CONTROL.handle({ tool_name: 'Edit', cwd: run, session_id: 's-a462', tool_input: { file_path: resultado, old_string: viejo, new_string: viejo.replace('"sin-medir"', '"medida"') } }, { stateDir: state });
  assert.ok(e && e.block, 'el Edit que la declara medida frena');
  // queda anotado
  assert.ok(fs.readdirSync(state).length > 0, 'deja su renglón en el registro');
});

test('T4 AdversarialWrite_Comprobar_EscribeElComprobado — el comando escribe el resultado con las lentes comprobadas', (t) => {
  const { run, resultado, obj } = corrida(t);
  const entrada = path.join(run, 'del-pase.json');
  fs.writeFileSync(entrada, JSON.stringify(obj));
  // con una casa de prueba: `comprobar` anota en el estado cuándo escribió el resultado
  const c = spawnSync(process.execPath, [path.join(SCRIPTS, 'lib', 'adversarial-verdict.js'), 'comprobar', entrada, '--out', resultado], { cwd: run, encoding: 'utf8', env: { ...process.env, HOME: run, USERPROFILE: run, TYCON_HOME: '' } });
  assert.strictEqual(c.status, 3, c.stderr);
  const escrito = JSON.parse(fs.readFileSync(resultado, 'utf8'));
  assert.strictEqual(escrito.medido, false);
  assert.strictEqual(escrito.lentes.filter((l) => l.estado === 'sin-medir').length, 4);
  assert.match(c.stderr, /traversal-completeness → sin-medir: dijo que corrió y no dejó constancia/);
});

test('T5 AdversarialWrite_WorkflowLite_ComprobadoAntesDeOut — workflow-lite escribe el resultado ya comprobado', (t) => {
  const { run, resultado, obj } = corrida(t);
  const guion = path.join(run, 'toy.workflow.js');
  fs.writeFileSync(guion, `return ${JSON.stringify(obj)}\n`);
  const w = spawnSync(process.execPath, [path.join(SCRIPTS, 'workflow-lite.js'), guion, '--args', '{}', '--out', resultado], { cwd: run, encoding: 'utf8', env: { ...process.env, HOME: run } });
  assert.strictEqual(w.status, 3, `${w.stdout}\n${w.stderr}`);
  const escrito = JSON.parse(fs.readFileSync(resultado, 'utf8'));
  assert.strictEqual(escrito.medido, false, 'no sale «limpio» con cuatro lentes sin constancia');
  assert.strictEqual(escrito.lentes.filter((l) => l.estado === 'sin-medir').length, 4);
  assert.match(w.stderr, /false-negative-classification → sin-medir: dijo que corrió y no dejó constancia/);
});

test('T6 AdversarialWrite_CarpetaCompartida_NoCuenta — enlaces, nombres con «..», el plan y el conteo', (t) => {
  const { run, resultado, obj } = corrida(t);
  const probes = path.join(run, 'step-05b-probes');
  const dos = (a, b) => ({ ...obj, lentes: [a, b] });
  const lente = (lens, probe) => ({ lens, estado: 'medida', count: 0, base: 'abc1234', probe_dir: probe });
  // 🔴 Falla con: `ln -s caza-determinism-ordering caza-false-negative-classification` — dos nombres, una sola carpeta (el caso original)
  fs.symlinkSync(path.join(probes, 'caza-determinism-ordering'), path.join(probes, 'caza-false-negative-classification'));
  const enlace = V.comprobarLentes(dos(lente('determinism-ordering', path.join(probes, 'caza-determinism-ordering')), lente('false-negative-classification', path.join(probes, 'caza-false-negative-classification'))), { resultado, repo: run });
  assert.deepStrictEqual(propias(enlace).map((c) => c.lens), ['false-negative-classification']);
  assert.match(propias(enlace)[0].motivo, /enlace/);
  // el cierre, con la misma regla, tampoco lo da por medido
  assert.strictEqual(V.medicionDelResultado(enlace.obj, { resultado, repo: run }).medido, false);
  // el archivo de la prueba enlazado al de otra lente tampoco
  const otra = path.join(probes, 'caza-traversal-completeness');
  fs.mkdirSync(otra);
  fs.symlinkSync(path.join(probes, 'caza-determinism-ordering', 'COMO-SE-CORRIO.txt'), path.join(otra, 'COMO-SE-CORRIO.txt'));
  assert.match(propias(V.comprobarLentes(dos(lente('determinism-ordering', path.join(probes, 'caza-determinism-ordering')), lente('traversal-completeness', otra)), { resultado, repo: run }))[0].motivo, /enlace a otro archivo/);
  // un nombre de lente con «..» que cae en la carpeta de otra
  const rara = V.comprobarLentes(dos(lente('determinism-ordering', path.join(probes, 'caza-determinism-ordering')), lente('zz/../caza-determinism-ordering', path.join(probes, 'caza-determinism-ordering'))), { resultado, repo: run });
  assert.deepStrictEqual(propias(rara).map((c) => c.lens), ['zz/../caza-determinism-ordering']);
  // la revisión del plan (modo plan) no guarda pruebas: sus lentes limpias quedan como están
  const plan = { modo: 'plan', veredicto: 'aprobado', confirmed: [], lentes: [{ lens: 'suposicion-falsa', estado: 'medida', count: 0 }] };
  assert.deepStrictEqual(V.comprobarLentes(plan, { resultado, repo: run }), { obj: plan, cambiadas: [] });
  // una lente «medida» sin conteo legible también se mira: no esquiva la comprobación
  const sinConteo = V.comprobarLentes(dos(lente('determinism-ordering', path.join(probes, 'caza-determinism-ordering')), { lens: 'false-positive-edge', estado: 'medida', probe_dir: path.join(probes, 'caza-false-positive-edge') }), { resultado, repo: run });
  assert.match(propias(sinConteo)[0].motivo, /conteo ilegible/);
  // y el control de antes de editar mira el nombre sin distinguir mayúsculas
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'a462-state-'));
  t.after(() => fs.rmSync(state, { recursive: true, force: true }));
  const r = CONTROL.handle({ tool_name: 'Write', cwd: run, session_id: 's-a462', tool_input: { file_path: path.join(run, 'Step-05B-Adversarial.JSON'), content: JSON.stringify(obj) } }, { stateDir: state });
  assert.ok(r && r.block, 'otra forma del nombre también frena');
});

// ── A470 y A471: los huecos del cierre ───────────────────────────────────────────────────────────────────────────────
// 🔴 Falla con: un resultado con menos miradas que las del pase cerraba «listo»; una mirada con un hallazgo inventado
// (refutado, o confirmado y diferido) no pedía su carpeta; una constancia de un byte contaba; y el cartel de un
// resultado que no es JSON no daba la salida.

/** Las seis miradas medidas, cada una con su carpeta y su constancia. */
function completa(t) {
  const c = corrida(t, LENTES);
  for (const l of LENTES) fs.writeFileSync(path.join(c.run, 'step-05b-probes', `caza-${l}`, 'COMO-SE-CORRIO.txt'), 'cd /tmp/lab && node --test probe.test.js\n✔ recorre las ramas anidadas (2 ms)\n✔ ningún caso queda afuera (1 ms)\n');
  return c;
}

test('T7 AdversarialClose_FaltaUnaMirada_SinMedir (A470 1)', (t) => {
  const { run, resultado, obj } = completa(t);
  assert.strictEqual(V.medicionDelResultado(obj, { resultado, repo: run }).medido, true, 'las seis con su constancia: medido');
  const cinco = { ...obj, lentes: obj.lentes.filter((l) => l.lens !== 'false-positive-edge') };
  const m = V.medicionDelResultado(cinco, { resultado, repo: run });
  assert.strictEqual(m.medido, false);
  assert.deepStrictEqual(m.lentes_sin_medir, ['false-positive-edge']);
  assert.match(m.motivo, /false-positive-edge: el resultado no la trae/);
  // al escribir, igual: la que falta entra como sin medir
  const r = V.comprobarLentes(cinco, { resultado, repo: run });
  assert.strictEqual(r.obj.medido, false);
  assert.ok(r.obj.lentes.some((l) => l.lens === 'false-positive-edge' && l.estado === 'sin-medir' && /no la trae/.test(l.motivo)));
  // por nombre exacto: otro nombre parecido no la reemplaza
  const parecida = { ...obj, lentes: obj.lentes.map((l) => (l.lens === 'false-positive-edge' ? { ...l, lens: 'False-Positive-Edge' } : l)) };
  assert.ok(V.medicionDelResultado(parecida, { resultado, repo: run }).lentes_sin_medir.includes('false-positive-edge'));
});

test('T8 AdversarialClose_MiradaConHallazgosSinCarpeta_SinMedir (A470 2)', (t) => {
  const { run, resultado, obj } = completa(t);
  fs.rmSync(path.join(run, 'step-05b-probes', 'caza-false-negative-classification'), { recursive: true, force: true });
  for (const estado of ['refutado', 'confirmado', 'diferido']) {
    const con = {
      ...obj, confirmed: estado === 'confirmado' ? [{ lens: 'false-negative-classification' }] : [],
      detalle: [{ lens: 'false-negative-classification', estado, summary: 'x' }],
      lentes: obj.lentes.map((l) => (l.lens === 'false-negative-classification' ? { ...l, count: 1 } : l)),
    };
    const m = V.medicionDelResultado(con, { resultado, repo: run });
    assert.deepStrictEqual(m.lentes_sin_medir, ['false-negative-classification'], `con un hallazgo ${estado}, la carpeta igual hace falta`);
    assert.ok(V.comprobarLentes(con, { resultado, repo: run }).cambiadas.some((c) => c.lens === 'false-negative-classification'));
  }
});

test('T9 AdversarialClose_ConstanciaDeUnByte_SinMedir (A470 3)', (t) => {
  const { run, resultado, obj } = completa(t);
  const constancia = path.join(run, 'step-05b-probes', 'caza-determinism-ordering', 'COMO-SE-CORRIO.txt');
  // un byte, dieciséis saltos de línea, una frase vaga: ninguna dice el comando y lo que mostró
  for (const texto of ['x', '\n'.repeat(16), 'No encontré nada\n', `${' '.repeat(200)}ls\nok\n`]) {
    fs.writeFileSync(constancia, texto);
    const m = V.medicionDelResultado(obj, { resultado, repo: run });
    assert.deepStrictEqual(m.lentes_sin_medir, ['determinism-ordering'], JSON.stringify(texto.slice(0, 20)));
    assert.match(m.motivo, /constancia sin el comando o sin lo que mostró/);
  }
  // la más chica de las reales (86 bytes) pasa
  fs.writeFileSync(constancia, 'cd /repo && node --test x.test.js\nℹ tests 3\nℹ pass 3\nℹ fail 0\nℹ duration_ms 41.2\n');
  assert.strictEqual(V.medicionDelResultado(obj, { resultado, repo: run }).medido, true);
});

test('T12 AdversarialWrite_PaseSinLentes_NoInventaFaltantes (A470, revisión)', (t) => {
  // 🔴 Falla con: un pase sin archivos de código o sin base (`lentes: []`) recibía seis «el resultado no la trae» y el
  // control frenaba diciendo que declaraba limpias seis lentes
  const { run, resultado } = corrida(t);
  const vacio = { confirmed: [], lentes: [], lentes_sin_medir: [], detalle: [], medido: false, aviso: 'sin archivos de código' };
  assert.deepStrictEqual(V.comprobarLentes(vacio, { resultado, repo: run }).cambiadas, []);
  assert.match(V.medicionDelResultado(vacio, { resultado, repo: run }).motivo, /no revisó ninguna lente/);
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'a470-state-'));
  t.after(() => fs.rmSync(state, { recursive: true, force: true }));
  assert.strictEqual(CONTROL.handle({ tool_name: 'Write', cwd: run, session_id: 's-a470', tool_input: { file_path: resultado, content: JSON.stringify(vacio) } }, { stateDir: state }), null);
});

test('T10 AdversarialClose_LaListaEsLaDelGuion (A470 1)', () => {
  const guion = fs.readFileSync(path.join(SCRIPTS, 'adversarial-verify.workflow.js'), 'utf8');
  const desde = guion.indexOf('const LENSES = [');
  const bloque = guion.slice(desde, guion.indexOf('\n]\n', desde));
  const delGuion = [...bloque.matchAll(/key: '([a-z-]+)'/g)].map((m) => m[1]);
  assert.strictEqual(delGuion.length, 6);
  assert.deepStrictEqual([...V.LENTES_DEL_PASE], delGuion, 'la copia del cierre es la lista del guion');
});

test('T11 AdversarialWrite_NoEsJson_DiceLaSalida (A471)', (t) => {
  const { run, resultado } = corrida(t);
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'a470-state-'));
  t.after(() => fs.rmSync(state, { recursive: true, force: true }));
  const r = CONTROL.handle({ tool_name: 'Write', cwd: run, session_id: 's-a470', tool_input: { file_path: resultado, content: '{ no es json' } }, { stateDir: state });
  assert.ok(r && r.block);
  assert.match(r.block, /guardá lo que devolvió el pase en otro archivo/);
  assert.match(r.block, /comprobar <ese archivo> --out /);
});
