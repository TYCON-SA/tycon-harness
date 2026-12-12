#!/usr/bin/env node
'use strict';
/**
 * adversarial-repeat.test.js — un pase con una lente sin medir se completa repitiendo sólo esa lente.
 *
 * QUÉ CUIDA: que la repetición de un pase no vuelva a pagar las seis lentes cuando sólo una quedó sin medir: el guion
 * corre sólo las de `solo_lentes`, y `adversarial-verdict.js juntar` las suma al pase, sólo sobre lo mismo congelado
 * (mismos sellos y misma base) y sólo para lentes que no estaban medidas.
 *
 * Nunca toca la casa real: todo en carpetas temporales.
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/adversarial-repeat.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { fakeHomeEnv } = require('./lib/fake-home.js');

const SCRIPTS = path.join(__dirname, '..');
const VERDICT = path.join(SCRIPTS, 'lib', 'adversarial-verdict.js');
const { juntarRepeticion, LENTES_DEL_PASE, anotarEscrito, horaDeEscrito } = require(VERDICT);

const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
/** `juntar` por la línea de comandos lee lo que anotó el arnés al lanzar: con una casa de prueba, nunca la real. */
function entornoDePrueba() {
  const home = tmp('adv-repeat-home-');
  const env = { ...process.env, ...fakeHomeEnv(home), CLAUDE_CODE_SESSION_ID: 's-adv-repeat', TYCON_HOME: '' };
  for (const k of ['NODE_TEST_CONTEXT', 'TYCON_SESSION_ID', 'CODEX_SESSION_ID', 'TYCON_STATE_DIR']) delete env[k];
  return env;
}
/** La carpeta del estado que ve un proceso con ese entorno: se le pregunta a él, no se arma con el entorno de la prueba. */
function estadoDe(env) {
  const r = spawnSync(process.execPath, ['-e', "process.stdout.write(require(process.argv[1]).stateDir(require('os').homedir()))", path.join(SCRIPTS, 'lib', 'state-dir.js')], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.startsWith(env.HOME), `el estado de la prueba queda en su casa: ${r.stdout}`);
  return r.stdout;
}
const SELLOS = { '/r': 'a'.repeat(40) };
const BASE = { repo: '/r', base: 'b'.repeat(40) };

/** Una carpeta de corrida con la prueba guardada de cada lente nombrada. */
function corrida(lentes) {
  const run = tmp('adv-repeat-');
  for (const k of lentes) {
    const d = path.join(run, 'step-05b-probes', `caza-${k}`);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'COMO-SE-CORRIO.txt'), `node probe.js desde el laboratorio de ${k}: corrió el caso límite y dio lo esperado, sin diferencias\n`);
    // la sonda que corrió el cazador: una lente limpia no cuenta con la nota sola
    fs.writeFileSync(path.join(d, 'probe.js.txt'), 'assert.deepEqual(recorrer([]), []) // la sonda\n');
  }
  return run;
}
const medida = (run, k) => ({ lens: k, estado: 'medida', count: 0, probe_dir: path.join(run, 'step-05b-probes', `caza-${k}`) });

function pase(run, sinMedir) {
  return {
    confirmed: [], all_lenses: [], hallazgos: 0, clases: 0, sin_veredicto: 0, hallazgos_sin_veredicto: 0, detalle: [],
    lentes: LENTES_DEL_PASE.map((k) => (sinMedir.includes(k) ? { lens: k, estado: 'sin-medir', count: 0, motivo: 'su cazador no contestó' } : medida(run, k))),
    lentes_sin_medir: sinMedir, medido: false, sellos: SELLOS, base_del_pase: BASE,
  };
}

// T1 Juntar_CompletaElPaseConLaLenteRepetida
// 🔴 Falla con: el pase que queda no medido aunque la lente que faltaba ya se midió, o que pierde lo de las otras cinco.
test('T1 Juntar_CompletaElPaseConLaLenteRepetida — medido, con las cinco de antes y la repetida', () => {
  const k = 'false-positive-edge';
  const run = corrida(LENTES_DEL_PASE);
  const parte = { lentes: [medida(run, k)], solo_lentes: [k], sellos: SELLOS, base_del_pase: BASE, confirmed: [], hallazgos: 0, hallazgos_sin_veredicto: 0 };
  const r = juntarRepeticion(pase(run, [k]), parte, { resultado: path.join(run, 'step-05b-adversarial.json'), repo: run, desde: 0 });
  assert.ok(!r.error, r.error);
  assert.equal(r.obj.medido, true);
  assert.equal(r.obj.lentes.length, LENTES_DEL_PASE.length);
  assert.deepEqual(r.obj.lentes_sin_medir, []);
  assert.deepEqual(r.obj.repeticion, { lentes: [k] });
  assert.equal(r.obj.solo_lentes, undefined);
});

// T2 Juntar_SoloSobreLoMismoCongelado
// 🔴 Falla con: una lente medida sobre otro árbol (otro sello u otra base) sumada a este pase.
test('T2 Juntar_SoloSobreLoMismoCongelado — otro sello, otra base o sin solo_lentes: no junta', () => {
  const k = 'false-positive-edge';
  const run = corrida(LENTES_DEL_PASE);
  const parte = { lentes: [medida(run, k)], solo_lentes: [k], sellos: SELLOS, base_del_pase: BASE };
  assert.match(juntarRepeticion(pase(run, [k]), { ...parte, sellos: { '/r': 'c'.repeat(40) } }).error, /otros `sellos`/);
  assert.match(juntarRepeticion(pase(run, [k]), { ...parte, base_del_pase: { repo: '/r', base: 'd'.repeat(40) } }).error, /misma base/);
  assert.match(juntarRepeticion(pase(run, [k]), { ...parte, solo_lentes: undefined }).error, /solo_lentes/);
});

// T3 Juntar_NoRepiteLoMedido
// 🔴 Falla con: una lente ya medida pagada otra vez, y sin saber cuál de las dos vale.
test('T3 Juntar_NoRepiteLoMedido — una lente medida no se reemplaza', () => {
  const run = corrida(LENTES_DEL_PASE);
  const parte = { lentes: [medida(run, 'determinism-ordering')], solo_lentes: ['determinism-ordering'], sellos: SELLOS, base_del_pase: BASE };
  assert.match(juntarRepeticion(pase(run, ['false-positive-edge']), parte).error, /ya había medido determinism-ordering/);
});

// T4 Juntar_LaRepetidaSinConstanciaSigueSinMedir
// 🔴 Falla con: una lente repetida que dice medida sin su prueba en disco, aceptada al juntar.
test('T4 Juntar_LaRepetidaSinConstanciaSigueSinMedir — y el pase sigue no medido', () => {
  const k = 'false-positive-edge';
  const run = corrida(LENTES_DEL_PASE.filter((x) => x !== k));
  const parte = { lentes: [medida(run, k)], solo_lentes: [k], sellos: SELLOS, base_del_pase: BASE };
  const r = juntarRepeticion(pase(run, [k]), parte, { resultado: path.join(run, 'step-05b-adversarial.json'), repo: run, desde: 0 });
  assert.equal(r.obj.medido, false);
  assert.deepEqual(r.obj.lentes_sin_medir, [k]);
});

// T5 Cli_Juntar
// 🔴 Falla con: la orden que no escribe el resultado juntado o que lo escribe con un error.
test('T5 Cli_Juntar — escribe el resultado y sale 0; con otro sello sale 2 sin escribir', () => {
  const k = 'false-positive-edge';
  const run = corrida(LENTES_DEL_PASE);
  const previo = path.join(run, 'step-05b-adversarial.json');
  const rep = path.join(run, 'repeticion-del-pase.json');
  fs.writeFileSync(previo, JSON.stringify(pase(run, [k])));
  fs.writeFileSync(rep, JSON.stringify({ lentes: [medida(run, k)], solo_lentes: [k], sellos: SELLOS, base_del_pase: BASE }));
  // la repetición escribió su prueba después del resultado del pase
  const despues = new Date(fs.statSync(previo).mtimeMs + 1000);
  for (const f of ['COMO-SE-CORRIO.txt', 'probe.js.txt']) fs.utimesSync(path.join(run, 'step-05b-probes', `caza-${k}`, f), despues, despues);
  const r = spawnSync(process.execPath, [VERDICT, 'juntar', previo, rep, '--out', previo], { encoding: 'utf8', cwd: run, env: entornoDePrueba() });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(fs.readFileSync(previo, 'utf8')).medido, true);
  fs.writeFileSync(rep, JSON.stringify({ lentes: [medida(run, k)], solo_lentes: [k], sellos: { '/r': 'e'.repeat(40) }, base_del_pase: BASE }));
  const antes = fs.readFileSync(previo, 'utf8');
  const mal = spawnSync(process.execPath, [VERDICT, 'juntar', previo, rep, '--out', previo], { encoding: 'utf8', cwd: run, env: entornoDePrueba() });
  assert.equal(mal.status, 2);
  assert.equal(fs.readFileSync(previo, 'utf8'), antes);
});

// T6 Guion_CorreSoloLasLentesPedidas
// 🔴 Falla con: un pase repetido que vuelve a lanzar los seis cazadores.
test('T6 Guion_CorreSoloLasLentesPedidas — un solo pedido de cazador, y el resultado dice cuál', () => {
  const dir = tmp('adv-repeat-ag-');
  const args = path.join(dir, 'args.json');
  fs.writeFileSync(args, JSON.stringify({ repo: '/tmp/x', base: 'abcdef1234567', files: ['a.js'], storyPath: '/tmp/s.md', runDir: path.join(dir, 'run'), solo_lentes: ['determinism-ordering'] }));
  const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'workflow-lite.js'), path.join(SCRIPTS, 'adversarial-verify.workflow.js'), '--args-file', args, '--agents-dir', path.join(dir, 'ag'), '--out', path.join(dir, 'out.json')], { encoding: 'utf8', env: entornoDePrueba() });
  const pedidos = fs.readdirSync(path.join(dir, 'ag')).filter((f) => f.endsWith('.prompt.txt'));
  assert.deepEqual(pedidos.map((f) => f.replace(/-[0-9a-f]+\.prompt\.txt$/, '')), ['hunt_determinism-ordering'], r.stderr);
});

// T7 Juntar_LaRepetidaNoValeConLaPruebaDelPrimerIntento
// 🔴 Falla con: una lente repetida que el cazador da por medida sin escribir nada, aceptada con el `COMO-SE-CORRIO.txt`
// que dejó el cazador cortado del primer intento (es posterior al lanzamiento, que la repetición no mueve).
test('T7 Juntar_LaRepetidaNoValeConLaPruebaDelPrimerIntento — la prueba vieja no cuenta; una nueva sí', () => {
  const k = 'false-positive-edge';
  const run = corrida(LENTES_DEL_PASE);
  const caza = path.join(run, 'step-05b-probes', `caza-${k}`, 'COMO-SE-CORRIO.txt');
  // stable-data: la hora sólo sirve de punto de partida para fijar a mano las fechas de los archivos; ninguna prueba compara la hora
  const escrito = Date.now();
  // la prueba del cazador cortado, de antes del resultado del primer intento
  fs.utimesSync(caza, new Date(escrito - 60000), new Date(escrito - 60000));
  const parte = { lentes: [medida(run, k)], solo_lentes: [k], sellos: SELLOS, base_del_pase: BASE };
  const opts = { resultado: path.join(run, 'step-05b-adversarial.json'), repo: run, desde: 0, previoEscrito: escrito };
  const vieja = juntarRepeticion(pase(run, [k]), parte, opts);
  assert.equal(vieja.obj.medido, false);
  assert.deepEqual(vieja.obj.lentes_sin_medir, [k]);
  assert.match(vieja.obj.lentes.find((l) => l.lens === k).motivo, /primer intento/);
  // la repetición escribe su prueba: ahora vale
  for (const f of [caza, path.join(path.dirname(caza), 'probe.js.txt')]) fs.utimesSync(f, new Date(escrito + 1000), new Date(escrito + 1000));
  assert.equal(juntarRepeticion(pase(run, [k]), parte, opts).obj.medido, true);
  // por la línea de comandos, la hora sale del archivo del pase
  const previo = path.join(run, 'step-05b-adversarial.json');
  const rep = path.join(run, 'repeticion-del-pase.json');
  fs.writeFileSync(previo, JSON.stringify(pase(run, [k])));
  fs.writeFileSync(rep, JSON.stringify(parte));
  const st = fs.statSync(previo);
  fs.utimesSync(caza, new Date(st.mtimeMs - 60000), new Date(st.mtimeMs - 60000));
  const r = spawnSync(process.execPath, [VERDICT, 'juntar', previo, rep, '--out', previo], { encoding: 'utf8', cwd: run, env: entornoDePrueba() });
  assert.equal(r.status, 3, r.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(previo, 'utf8')).lentes_sin_medir, [k]);
});

// T8 Cli_Juntar_ElPisoEsElLanzamientoAnotado
// 🔴 Falla con: `juntar` que toma como piso del pase la fecha del archivo del resultado (12 h antes de ella), sin la hora
// del lanzamiento: un resultado tocado al día siguiente vence la prueba de todas las lentes (T-868)
test('T8 Cli_Juntar_ElPisoEsElLanzamientoAnotado (T-868) — tocar el resultado después no vence las pruebas', () => {
  const k = 'false-positive-edge';
  const run = corrida(LENTES_DEL_PASE);
  const previo = path.join(run, 'step-05b-adversarial.json');
  const rep = path.join(run, 'repeticion-del-pase.json');
  // stable-data: la hora sólo sirve de punto de partida para fijar a mano las fechas; ninguna prueba compara la hora
  const ahora = Date.now();
  const caza = (lente) => path.join(run, 'step-05b-probes', `caza-${lente}`);
  const juntar = (env, pase) => {
    fs.writeFileSync(previo, JSON.stringify(pase));
    fs.writeFileSync(rep, JSON.stringify({ lentes: [medida(run, k)], solo_lentes: [k], sellos: SELLOS, base_del_pase: BASE }));
    // el resultado del pase se tocó 13 h después de escrito; la repetición escribió su prueba después de eso
    const tocado = new Date(ahora + 13 * 3600 * 1000);
    fs.utimesSync(previo, tocado, tocado);
    const despues = new Date(tocado.getTime() + 1000);
    for (const f of ['COMO-SE-CORRIO.txt', 'probe.js.txt']) fs.utimesSync(path.join(caza(k), f), despues, despues);
    return spawnSync(process.execPath, [VERDICT, 'juntar', previo, rep, '--out', previo], { encoding: 'utf8', cwd: run, env });
  };
  // en una corrida, el lanzamiento que anotó el pipeline
  const env = entornoDePrueba();
  const estado = path.join(estadoDe(env), 'active');
  fs.mkdirSync(estado, { recursive: true });
  fs.writeFileSync(path.join(estado, `${env.CLAUDE_CODE_SESSION_ID}.json`), JSON.stringify({ storyId: '1.1', adversarial: { launchedAt: new Date(ahora - 60000).toISOString() } }));
  const conCorrida = juntar(env, pase(run, [k]));
  assert.equal(conCorrida.status, 0, conCorrida.stderr);
  assert.equal(JSON.parse(fs.readFileSync(previo, 'utf8')).medido, true);
  // sin lanzamiento anotado, 12 h antes de la hora en que el arnés escribió el resultado (su registro, no el archivo)
  const sinCorrida = entornoDePrueba();
  fs.writeFileSync(previo, JSON.stringify(pase(run, [k])));
  anotarEscrito(fs.readFileSync(previo, 'utf8'), { stateDir: estadoDe(sinCorrida), ahora: new Date(ahora).toISOString() });
  const conHora = juntar(sinCorrida, pase(run, [k]));
  assert.equal(conHora.status, 0, conHora.stderr);
  // y con un lanzamiento posterior a las pruebas, no cuentan: son de un pase anterior
  fs.writeFileSync(path.join(estado, `${env.CLAUDE_CODE_SESSION_ID}.json`), JSON.stringify({ storyId: '1.1', adversarial: { launchedAt: new Date(ahora + 3600 * 1000).toISOString() } }));
  const anterior = juntar(env, pase(run, [k]));
  assert.equal(anterior.status, 3, anterior.stderr);
  assert.match(JSON.parse(fs.readFileSync(previo, 'utf8')).lentes.find((l) => l.lens === 'determinism-ordering').motivo, /pase anterior/);
});

// T9 Cli_Comprobar_AnotaLaHoraDelResultado
// 🔴 Falla con: un resultado escrito por el arnés sin su hora anotada: `juntar` sólo tendría la fecha del archivo, que
// cambia con cualquier retoque, o una hora dentro del resultado, que puede escribir la sesión (T-868)
test('T9 Cli_Comprobar_AnotaLaHoraDelResultado (T-868) — la anota una vez; comprobar otra vez el mismo texto la conserva', () => {
  const run = corrida(LENTES_DEL_PASE);
  const crudo = path.join(run, 'crudo.json');
  const out = path.join(run, 'step-05b-adversarial.json');
  const env = entornoDePrueba();
  fs.writeFileSync(crudo, JSON.stringify(pase(run, [])));
  const r = spawnSync(process.execPath, [VERDICT, 'comprobar', crudo, '--out', out], { encoding: 'utf8', cwd: run, env });
  assert.ok([0, 3].includes(r.status), r.stderr);
  const texto = fs.readFileSync(out, 'utf8');
  assert.equal(JSON.parse(texto).escrito_at, undefined, 'la hora no va dentro del resultado: la puede escribir la sesión');
  const hora = horaDeEscrito(texto, { stateDir: estadoDe(env) });
  assert.ok(Number.isFinite(hora), 'el arnés anotó cuándo escribió el resultado');
  const otra = spawnSync(process.execPath, [VERDICT, 'comprobar', out, '--out', out], { encoding: 'utf8', cwd: run, env });
  assert.ok([0, 3].includes(otra.status), otra.stderr);
  assert.equal(fs.readFileSync(out, 'utf8'), texto);
  assert.equal(horaDeEscrito(texto, { stateDir: estadoDe(env) }), hora, 'el mismo texto conserva su primera hora');
  // otro nombre de salida no es el resultado del pase: no anota
  const crudo2 = path.join(run, 'crudo2.json');
  const suelto = path.join(run, 'suelto.json');
  fs.writeFileSync(crudo2, JSON.stringify(pase(run, [LENTES_DEL_PASE[0]])));
  spawnSync(process.execPath, [VERDICT, 'comprobar', crudo2, '--out', suelto], { encoding: 'utf8', cwd: run, env });
  assert.ok(Number.isNaN(horaDeEscrito(fs.readFileSync(suelto, 'utf8'), { stateDir: estadoDe(env) })));
});

// T10 Cli_Juntar_LaRepeticionSeMideContraLaHoraEscrita
// 🔴 Falla con: `juntar` que mide la prueba de una lente repetida contra la fecha del archivo del pase: si el archivo se
// retocó después de la repetición, su prueba parece del primer intento y no cuenta (T-875)
test('T10 Cli_Juntar_LaRepeticionSeMideContraLaHoraEscrita (T-875) — un retoque al resultado no vence la repetición', () => {
  const k = 'false-positive-edge';
  const run = corrida(LENTES_DEL_PASE);
  const previo = path.join(run, 'step-05b-adversarial.json');
  const rep = path.join(run, 'repeticion-del-pase.json');
  const caza = path.join(run, 'step-05b-probes', `caza-${k}`);
  // stable-data: la hora sólo sirve de punto de partida para fijar a mano las fechas; ninguna prueba compara la hora
  const escrito = Date.now();
  const env = entornoDePrueba();
  const juntar = (prueba, { editado = false } = {}) => {
    fs.writeFileSync(previo, JSON.stringify(pase(run, [k])));
    // el arnés anotó cuándo escribió el resultado; si la sesión lo editó después, ese texto ya no es el anotado
    anotarEscrito(fs.readFileSync(previo, 'utf8'), { stateDir: estadoDe(env), ahora: new Date(escrito).toISOString() });
    if (editado) fs.writeFileSync(previo, JSON.stringify({ ...pase(run, [k]), nota: 'editado a mano' }));
    fs.writeFileSync(rep, JSON.stringify({ lentes: [medida(run, k)], solo_lentes: [k], sellos: SELLOS, base_del_pase: BASE }));
    // la sesión retocó el resultado del pase un minuto después de escrito
    fs.utimesSync(previo, new Date(escrito + 60000), new Date(escrito + 60000));
    for (const f of ['COMO-SE-CORRIO.txt', 'probe.js.txt']) fs.utimesSync(path.join(caza, f), new Date(prueba), new Date(prueba));
    return spawnSync(process.execPath, [VERDICT, 'juntar', previo, rep, '--out', previo], { encoding: 'utf8', cwd: run, env });
  };
  // la repetición escribió su prueba después del resultado y antes del retoque: vale
  const bien = juntar(escrito + 30000);
  assert.equal(bien.status, 0, bien.stderr);
  assert.equal(JSON.parse(fs.readFileSync(previo, 'utf8')).medido, true);
  // la que dejó el cazador cortado, de antes del resultado, sigue sin valer
  const vieja = juntar(escrito - 30000);
  assert.equal(vieja.status, 3, vieja.stderr);
  assert.match(JSON.parse(fs.readFileSync(previo, 'utf8')).lentes.find((l) => l.lens === k).motivo, /primer intento/);
  // un resultado editado a mano no es el texto anotado: vale la fecha del archivo, que falla cerrado
  const editado = juntar(escrito + 30000, { editado: true });
  assert.equal(editado.status, 3, editado.stderr);
  // y una hora escrita dentro del resultado no cuenta
  fs.writeFileSync(previo, JSON.stringify({ ...pase(run, [k]), escrito_at: new Date(escrito - 3600 * 1000).toISOString() }));
  fs.utimesSync(previo, new Date(escrito + 60000), new Date(escrito + 60000));
  const aMano = spawnSync(process.execPath, [VERDICT, 'juntar', previo, rep, '--out', previo], { encoding: 'utf8', cwd: run, env });
  assert.equal(aMano.status, 3, aMano.stderr);
});
