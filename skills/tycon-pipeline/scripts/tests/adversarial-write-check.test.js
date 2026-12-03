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
const LENTES = ['traversal-completitud', 'falso-negativo', 'correctitud-algoritmica', 'falso-positivo-edge', 'determinismo', 'integration-contracts'];
const CON_CARPETA = ['determinismo', 'falso-positivo-edge'];

/** Una carpeta de corrida con seis lentes «medida» sin hallazgos y sólo dos carpetas de prueba. */
function corrida(t, conCarpeta = CON_CARPETA) {
  const run = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'a462-run-')));
  t.after(() => fs.rmSync(run, { recursive: true, force: true }));
  for (const l of conCarpeta) {
    const d = path.join(run, 'step-05b-probes', `caza-${l}`);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'COMO-SE-CORRIO.txt'), 'node --test probe.test.js → 3 pasan\n');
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
  assert.strictEqual(r.cambiadas.length, 1);
  assert.match(r.obj.lentes[0].motivo, /^dijo que corrió y no dejó constancia \(sin prueba guardada en disco\)$/);
  // una carpeta ajena (la de otra lente) tampoco vale: repartir una carpeta entre lentes no cuenta
  fs.mkdirSync(path.join(run, 'step-05b-probes', 'caza-determinismo'), { recursive: true });
  fs.writeFileSync(path.join(run, 'step-05b-probes', 'caza-determinismo', 'COMO-SE-CORRIO.txt'), 'x\n');
  const ajena = { ...una, lentes: [{ ...una.lentes[0], probe_dir: path.join(run, 'step-05b-probes', 'caza-determinismo') }] };
  assert.match(V.comprobarLentes(ajena, { resultado, repo: run }).obj.lentes[0].motivo, /no está en la carpeta de la lente/);
  // una lente con hallazgos no se toca: los mira el verificador
  const conHallazgo = { ...una, detalle: [{ lens: LENTES[0] }], lentes: [{ ...una.lentes[0], count: 1 }] };
  assert.deepStrictEqual(V.comprobarLentes(conHallazgo, { resultado, repo: run }).cambiadas, []);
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
  const c = spawnSync(process.execPath, [path.join(SCRIPTS, 'lib', 'adversarial-verdict.js'), 'comprobar', entrada, '--out', resultado], { cwd: run, encoding: 'utf8' });
  assert.strictEqual(c.status, 3, c.stderr);
  const escrito = JSON.parse(fs.readFileSync(resultado, 'utf8'));
  assert.strictEqual(escrito.medido, false);
  assert.strictEqual(escrito.lentes.filter((l) => l.estado === 'sin-medir').length, 4);
  assert.match(c.stderr, /traversal-completitud → sin-medir: dijo que corrió y no dejó constancia/);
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
  assert.match(w.stderr, /falso-negativo → sin-medir: dijo que corrió y no dejó constancia/);
});

test('T6 AdversarialWrite_CarpetaCompartida_NoCuenta — enlaces, nombres con «..», el plan y el conteo', (t) => {
  const { run, resultado, obj } = corrida(t);
  const probes = path.join(run, 'step-05b-probes');
  const dos = (a, b) => ({ ...obj, lentes: [a, b] });
  const lente = (lens, probe) => ({ lens, estado: 'medida', count: 0, base: 'abc1234', probe_dir: probe });
  // 🔴 Falla con: `ln -s caza-determinismo caza-falso-negativo` — dos nombres, una sola carpeta (el caso original)
  fs.symlinkSync(path.join(probes, 'caza-determinismo'), path.join(probes, 'caza-falso-negativo'));
  const enlace = V.comprobarLentes(dos(lente('determinismo', path.join(probes, 'caza-determinismo')), lente('falso-negativo', path.join(probes, 'caza-falso-negativo'))), { resultado, repo: run });
  assert.deepStrictEqual(enlace.cambiadas.map((c) => c.lens), ['falso-negativo']);
  assert.match(enlace.cambiadas[0].motivo, /enlace/);
  // el cierre, con la misma regla, tampoco lo da por medido
  assert.strictEqual(V.medicionDelResultado(enlace.obj, { resultado, repo: run }).medido, false);
  // el archivo de la prueba enlazado al de otra lente tampoco
  const otra = path.join(probes, 'caza-traversal-completitud');
  fs.mkdirSync(otra);
  fs.symlinkSync(path.join(probes, 'caza-determinismo', 'COMO-SE-CORRIO.txt'), path.join(otra, 'COMO-SE-CORRIO.txt'));
  assert.match(V.comprobarLentes(dos(lente('determinismo', path.join(probes, 'caza-determinismo')), lente('traversal-completitud', otra)), { resultado, repo: run }).cambiadas[0].motivo, /enlace a otro archivo/);
  // un nombre de lente con «..» que cae en la carpeta de otra
  const rara = V.comprobarLentes(dos(lente('determinismo', path.join(probes, 'caza-determinismo')), lente('zz/../caza-determinismo', path.join(probes, 'caza-determinismo'))), { resultado, repo: run });
  assert.deepStrictEqual(rara.cambiadas.map((c) => c.lens), ['zz/../caza-determinismo']);
  // la revisión del plan (modo plan) no guarda pruebas: sus lentes limpias quedan como están
  const plan = { modo: 'plan', veredicto: 'aprobado', confirmed: [], lentes: [{ lens: 'suposicion-falsa', estado: 'medida', count: 0 }] };
  assert.deepStrictEqual(V.comprobarLentes(plan, { resultado, repo: run }), { obj: plan, cambiadas: [] });
  // una lente «medida» sin conteo legible también se mira: no esquiva la comprobación
  const sinConteo = V.comprobarLentes(dos(lente('determinismo', path.join(probes, 'caza-determinismo')), { lens: 'falso-positivo-edge', estado: 'medida', probe_dir: path.join(probes, 'caza-falso-positivo-edge') }), { resultado, repo: run });
  assert.match(sinConteo.cambiadas[0].motivo, /conteo ilegible/);
  // y el control de antes de editar mira el nombre sin distinguir mayúsculas
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'a462-state-'));
  t.after(() => fs.rmSync(state, { recursive: true, force: true }));
  const r = CONTROL.handle({ tool_name: 'Write', cwd: run, session_id: 's-a462', tool_input: { file_path: path.join(run, 'Step-05B-Adversarial.JSON'), content: JSON.stringify(obj) } }, { stateDir: state });
  assert.ok(r && r.block, 'otra forma del nombre también frena');
});
