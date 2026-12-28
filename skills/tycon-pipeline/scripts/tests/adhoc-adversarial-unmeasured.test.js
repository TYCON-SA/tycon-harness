#!/usr/bin/env node
'use strict';
/**
 * adhoc-adversarial-unmeasured.test.js — el pase adversarial de un camino corto que queda sin medir tiene salida (T-753).
 *
 * QUÉ CUIDA: en un camino corto de riesgo alto (una ruta de control), guardar exige la constancia del pase. Si una lente
 * no pudo correr (un freno no la dejó, o la función a sondear no está exportada), el pase queda no medido y no deja
 * constancia. Hoy no hay salida: el camino corto no congela ni lleva sellos, así que `juntar` rechaza repetir sólo esas
 * lentes, y `mark-adversarial-skipped` pide una ejecución del pipeline. Dos salidas:
 *   T1  `juntar` acepta la repetición de un camino corto sobre el mismo cambio: sin sellos, la misma huella del carril
 *       (`huella_del_carril`) hace las veces del sello; otra huella, o ninguna, no junta
 *   T2  `mark-adversarial-skipped` en un camino corto con el pase lanzado da el salteo que firma el dueño, no «no hay
 *       corrida»
 *   T3  `freeze-adversarial --adhoc` da los args del pase de un camino corto: el laboratorio, la base, la huella y la
 *       carpeta de las constancias (`runDir`)
 *   T4  la huella que viene en los args sale en el resultado: con la herramienta Workflow también se puede juntar
 *   T6  (T-867) una huella escrita a mano en el pase y en la repetición no alcanza: vale la que anotó el arnés al lanzar
 *   T7  (T-867) `juntar` por la línea de comandos toma la huella anotada en el carril y la pone en el resultado
 *   T8  (T-867) workflow-lite.js anota el lanzamiento en el carril, como `freeze-adversarial --adhoc`, y cuándo escribió
 *       el resultado
 *   T12 (T-1599) `apartarPruebas` deja cada lente con su carpeta limpia: todo, sólo las lentes pedidas (con sus
 *       verificadores), nunca lo escrito después del resultado, y quedan las últimas tres tandas
 *   T13 (T-1599) `freeze-adversarial --adhoc` de un pase nuevo aparta las pruebas del anterior; pedido otra vez sobre el
 *       mismo cambio, no toca nada
 *   T14 (T-1599) anotar un pase con una lente sin medir aparta la carpeta de esa lente y deja las de las medidas
 *   T9  (T-868) al juntar, lo que quedó de antes del lanzamiento anotado no cuenta
 *   T10 declarar el carril de nuevo (sumar un archivo) conserva el pase en vuelo: su hora y su huella (T-945)
 *   T11 un cambio que la constancia perdona (un comentario) no tira el pase en vuelo: los args dan la huella del
 *       lanzamiento, juntar acepta y el pase sin hallazgos se anota; un cambio de código sí lo tira (T-947)
 *   T16 (T-1610) con el modo suspendido, el portón del carril dice que el pase no corre y el salteo no pide firma; con el
 *       pase lanzado sobre el mismo cambio, dejarlo es abandonarlo y la firma se pide igual
 *   T17 (T-1610) en un carril de varios repos, uno que pregunta o espera a la persona no deja anotar el salteo
 *   T18 (T-2243) otra vuelta de workflow-lite del mismo pase, con el código ya arreglado y los args del lanzamiento, no
 *       mueve el lanzamiento anotado; sin hallazgos, el anotador sigue frenando; con args de otro lanzamiento, anota
 *
 * Nunca toca la casa real: la HOME, el estado y los repos son temporales.
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/adhoc-adversarial-unmeasured.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { emptyGitConfig } = require('../../../../scripts/tests/lib/empty-git-config.js');
const { execFileSync, spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const MARKER = path.join(SCRIPTS, 'marker.js');
const { juntarRepeticion, lanzamientoDelPase, LENTES_DEL_PASE, horaDeEscrito } = require(path.join(SCRIPTS, 'lib', 'adversarial-verdict.js'));

const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const BASE = { repo: '/r', base: 'b'.repeat(40) };
// la huella del carril es el texto que da adhoc-base.js huellaDelCarril
const HUELLA = 'c'.repeat(64);

/** Una carpeta con la prueba guardada de cada lente nombrada, como la deja el cazador. */
function carpetaDelPase(lentes) {
  const run = tmp('adhoc-pase-');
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

/** El pase del camino corto: sin sellos (no congela), con la base y la huella del carril que midió. */
function paseDelCarril(run, sinMedir, huella = HUELLA) {
  return {
    confirmed: [], all_lenses: [], hallazgos: 0, clases: 0, sin_veredicto: 0, hallazgos_sin_veredicto: 0, detalle: [],
    lentes: LENTES_DEL_PASE.map((k) => (sinMedir.includes(k) ? { lens: k, estado: 'sin-medir', count: 0, motivo: 'un freno no dejó correr hunter-lab.js test' } : medida(run, k))),
    lentes_sin_medir: sinMedir, medido: false, base_del_pase: BASE, ...(huella ? { huella_del_carril: huella } : {}),
  };
}

// T1 Juntar_CaminoCorto_MismaHuella
// 🔴 Falla con: la repetición de sólo las lentes sin medir de un camino corto rechazada por no traer sellos; la única
// salida era firmar el abandono del pase (T-753)
test('T1 Juntar_CaminoCorto_MismaHuella (T-753) — sin sellos, la huella anotada junta; otra, o sin anotar, no', () => {
  const k = 'false-positive-edge';
  const run = carpetaDelPase(LENTES_DEL_PASE);
  // la huella que anotó el arnés al lanzar el pase (T-867): es contra la que se junta
  const opciones = { resultado: path.join(run, 'step-05b-adversarial.json'), repo: run, desde: 0, lanzamiento: { huella: HUELLA } };
  const parte = (huella) => ({ lentes: [medida(run, k)], solo_lentes: [k], base_del_pase: BASE, confirmed: [], hallazgos: 0, hallazgos_sin_veredicto: 0, ...(huella ? { huella_del_carril: huella } : {}) });
  const r = juntarRepeticion(paseDelCarril(run, [k]), parte(HUELLA), opciones);
  assert.ok(!r.error, r.error);
  assert.equal(r.obj.medido, true);
  assert.deepEqual(r.obj.lentes_sin_medir, []);
  // otro cambio entre el pase y la repetición: no junta
  const otra = 'd'.repeat(64);
  assert.ok(juntarRepeticion(paseDelCarril(run, [k]), parte(otra), opciones).error, 'otra huella del carril no junta');
  // sin huella en los resultados, la anotada dice que es el mismo cambio, y el resultado la lleva (T-867)
  const sinHuella = juntarRepeticion(paseDelCarril(run, [k], null), parte(null), opciones);
  assert.ok(!sinHuella.error, sinHuella.error);
  assert.equal(sinHuella.obj.huella_del_carril, HUELLA);
  // sin sellos y sin lanzamiento anotado no hay con qué saber que es el mismo cambio
  assert.ok(juntarRepeticion(paseDelCarril(run, [k], null), parte(null), { ...opciones, lanzamiento: undefined }).error, 'sin sellos ni lanzamiento anotado no junta');
  // una huella incompleta (git no contestó al medir) no sirve
  assert.ok(juntarRepeticion(paseDelCarril(run, [k], `incompleta:${HUELLA}`), parte(`incompleta:${HUELLA}`), opciones).error, 'huella incompleta no junta');
});

// ── T2: el salteo firmable del pase en un camino corto ─────────────────────────────────────────────────────────────

function repo() {
  const dir = tmp('adhoc-repo-');
  const git = (...a) => execFileSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-C', dir, ...a], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    env: { ...process.env, GIT_CONFIG_GLOBAL: emptyGitConfig(), GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_DATE: '2026-01-01T10:00:00', GIT_COMMITTER_DATE: '2026-01-01T10:00:00' },
  });
  git('init', '-q', '-b', 'main');
  fs.mkdirSync(path.join(dir, 'scripts', 'lib'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'scripts', 'lib', 'plan-review.js'), 'module.exports = 1;\n');
  git('add', '.');
  git('-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-qm', 'base');
  return dir;
}

/** La HOME de prueba con un camino corto firmado de la sesión `sid` y sin marcador del pipeline. */
function conCarril(home, sid, archivo) {
  const state = path.join(home, '.claude', '.tycon-pipeline');
  fs.mkdirSync(path.join(state, 'adhoc'), { recursive: true });
  const ts = new Date(fs.statSync(archivo).mtimeMs).toISOString();
  const a = { reason: 'arreglo de prueba del laboratorio', maxFiles: 5, files: [archivo], declaredAt: ts, lastTouch: ts, firmadaEn: ts };
  fs.writeFileSync(path.join(state, 'adhoc', `${sid}.json`), JSON.stringify(a));
  fs.appendFileSync(path.join(state, 'gates.log'), `${JSON.stringify({ ts, name: 'adhoc-lane-signed', status: 'ok', destino: sid })}\n`);
  return state;
}

// T2 Salteo_CaminoCorto_Firmable
// 🔴 Falla con: `mark-adversarial-skipped` en un camino corto respondía «no hay corrida del pipeline en esta sesión» y
// no daba el salteo firmado: el dueño elegía saltear el pase y no había cómo anotarlo (T-753)
test('T2 Salteo_CaminoCorto_Firmable (T-753) — en un camino corto, el salteo del pase lo pide el arnés y lo firma el dueño', () => {
  const home = tmp('adhoc-home-');
  const dir = repo();
  const sid = 's-adhoc-753';
  conCarril(home, sid, path.join(dir, 'scripts', 'lib', 'plan-review.js'));
  const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: sid, TYCON_HOME: '', TYCON_LANE_LLM: '0', GIT_CONFIG_GLOBAL: emptyGitConfig(), GIT_CONFIG_NOSYSTEM: '1' };
  for (const k of ['NODE_TEST_CONTEXT', 'TYCON_SESSION_ID', 'CODEX_SESSION_ID', 'TYCON_STATE_DIR']) delete env[k];
  // el pase se lanzó sobre este cambio y una lente no pudo correr: dejarlo es abandonarlo, y eso lo firma una persona
  const congelado = spawnSync(process.execPath, [MARKER, 'freeze-adversarial', '--adhoc'], { cwd: dir, env, encoding: 'utf8', input: '', windowsHide: true });
  assert.equal(congelado.status, 0, congelado.stderr);
  const r = spawnSync(process.execPath, [MARKER, 'mark-adversarial-skipped', '--adhoc', '--reason', 'una lente no puede correr: el freno de escrituras frena su laboratorio'],
    { cwd: dir, env, encoding: 'utf8', input: '', windowsHide: true });
  const out = `${r.stdout}\n${r.stderr}`;
  assert.doesNotMatch(out, /no hay corrida del pipeline/, out);
  assert.match(out, /sign-adversarial-skip/, out);
  // la constancia es de este cambio: la ejecución lleva la huella del carril, y un cambio de código pide otra firma
  assert.match(out, /ejecución [^\n]*·[0-9a-f]{16}/, out);
});

// ── T3 y T4: los args del pase en un camino corto ──────────────────────────────────────────────────────────────────

const entornoDe = (home, sid, extra = {}) => {
  const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: sid, TYCON_HOME: '', TYCON_LANE_LLM: '0', GIT_CONFIG_GLOBAL: emptyGitConfig(), GIT_CONFIG_NOSYSTEM: '1', ...extra };
  for (const k of ['NODE_TEST_CONTEXT', 'TYCON_SESSION_ID', 'CODEX_SESSION_ID', 'TYCON_STATE_DIR']) delete env[k];
  return env;
};

// T3 Congelar_CaminoCorto_DaElLaboratorioYLaHuella
// 🔴 Falla con: el cazador de un camino corto que no sabe que el laboratorio existe, porque la ruta la daba sólo un
// comando que pide una ejecución abierta (T-753, T-873)
test('T3 Congelar_CaminoCorto_DaElLaboratorioYLaHuella (T-753) — sin ejecución, con el carril firmado; sin firma, no', () => {
  const home = tmp('adhoc-home-');
  const dir = repo();
  const sid = 's-adhoc-753-c';
  const state = conCarril(home, sid, path.join(dir, 'scripts', 'lib', 'plan-review.js'));
  const congelar = (s = sid) => spawnSync(process.execPath, [MARKER, 'freeze-adversarial', '--adhoc'], { cwd: dir, env: entornoDe(home, s), encoding: 'utf8', input: '', windowsHide: true });
  const r = congelar();
  assert.equal(r.status, 0, r.stderr);
  const o = JSON.parse(r.stdout);
  assert.ok(fs.existsSync(o.laboratorio) && /hunter-lab\.js$/.test(o.laboratorio), r.stdout);
  assert.match(o.huella_del_carril, /^[0-9a-f]{16,}$/);
  assert.deepEqual(o.repos.map((x) => x.repo), [dir]);
  // con base, cada repo lleva cuántos archivos muestra su diff: contra eso se compara lo que vio el cazador, que ya no
  // copia la base (adversarial-copied-data.test.js)
  // (sin base, sin el campo: el guion compara la base como antes)
  if (o.repos[0].base) assert.equal(o.repos[0].archivos_en_el_diff, require('../lib/frozen-tree.js').archivosEnElDiff(dir, o.repos[0].base), r.stdout);
  else assert.equal(o.repos[0].archivos_en_el_diff, undefined, r.stdout);
  // la carpeta de las constancias del pase va declarada: la que acepta la lista del carril, no la temporal de la sesión (T-1092)
  assert.equal(o.runDir, path.join(dir, '.advisors', 'pipeline-runs', 'adversarial-sin-corrida').replace(/\\/g, '/'));
  assert.equal(o.sellos, undefined, 'el camino corto no congela: no inventa sellos');
  // la hora del pase queda en el carril: la prueba de un pase anterior sobre otro código no cuenta
  const deLaHora = () => JSON.parse(fs.readFileSync(path.join(state, 'adhoc', `${sid}.json`), 'utf8')).paseLanzado;
  const primera = deLaHora();
  assert.ok(Number.isFinite(Date.parse(primera.at)));
  assert.equal(primera.huella, o.huella_del_carril);
  // pedirlo otra vez sobre el mismo cambio (para repetir una lente) no corre la hora
  assert.equal(congelar().status, 0);
  assert.deepEqual(deLaHora(), primera);
  const sin = congelar('otra-sesion');
  assert.equal(sin.status, 2);
  assert.match(sin.stderr, /camino rápido/);
});

// T4 Guion_LaHuellaDeLosArgsSaleEnElResultado
// 🔴 Falla con: un camino corto lanzado con la herramienta Workflow, cuyo resultado sale sin huella y `juntar` rechaza
test('T4 Guion_LaHuellaDeLosArgsSaleEnElResultado (T-753) — la que juntar compara (T1)', () => {
  const run = tmp('adhoc-guion-');
  const stub = path.join(run, 'stub.js');
  // ningún cazador contesta: alcanza para ver qué lleva el resultado
  fs.writeFileSync(stub, 'process.exit(1);\n');
  const out = path.join(run, 'salida.json');
  const args = { repo: run, files: ['scripts/x.js'], runDir: run, model: 'sonnet', base: BASE.base, huella_del_carril: HUELLA };
  const correr = (a) => {
    spawnSync(process.execPath, [path.join(SCRIPTS, 'workflow-lite.js'), path.join(SCRIPTS, 'adversarial-verify.workflow.js'), '--args', JSON.stringify(a), '--out', out],
      { cwd: run, env: entornoDe(run, 's-sin-carril', { TYCON_WFLITE_AGENT_CMD: `${process.execPath} ${stub}` }), encoding: 'utf8', timeout: 60000 });
    return JSON.parse(fs.readFileSync(out, 'utf8'));
  };
  assert.equal(correr(args).huella_del_carril, HUELLA);
  assert.equal(correr({ ...args, huella_del_carril: 'cualquier cosa' }).huella_del_carril, undefined, 'lo que no es una huella no pasa');
  // con sellos manda el sello: la huella no entra
  assert.equal(correr({ ...args, sellos: { [run]: 'a'.repeat(40) } }).huella_del_carril, undefined);
});

// T5 Anotar_CaminoCorto_ElCodigoCambioDespuesDelPase
// 🔴 Falla con (revisión de Fable, H4): un pase limpio sobre un cambio, anotado después de editar el carril, deja la
// constancia con la huella nueva: el freno de guardar deja pasar código que ningún cazador miró.
test('T5 Anotar_CaminoCorto_ElCodigoCambioDespuesDelPase (T-753) — sin hallazgos, otra huella no se anota; la misma, sí', () => {
  const home = tmp('adhoc-home-');
  const dir = repo();
  const sid = 's-adhoc-753-e';
  const archivo = path.join(dir, 'scripts', 'lib', 'plan-review.js');
  conCarril(home, sid, archivo);
  const correr = (...a) => spawnSync(process.execPath, [MARKER, ...a], { cwd: dir, env: entornoDe(home, sid), encoding: 'utf8', input: '', windowsHide: true });
  const args = JSON.parse(correr('freeze-adversarial', '--adhoc').stdout);
  // un pase entero: sus pruebas guardadas y su resultado; devuelve la ruta del resultado
  const escribir = (huella) => {
    const run = carpetaDelPase(LENTES_DEL_PASE);
    const resultado = path.join(run, 'step-05b-adversarial.json');
    fs.writeFileSync(resultado, JSON.stringify({ confirmed: [], hallazgos: 0, hallazgos_sin_veredicto: 0, detalle: [],
      lentes: LENTES_DEL_PASE.map((k) => medida(run, k)), lentes_sin_medir: [], medido: true, huella_del_carril: huella }));
    return resultado;
  };
  // el código cambió entre el pase y la anotación
  fs.writeFileSync(archivo, 'module.exports = 2;\n');
  const tarde = correr('mark-adversarial-result', '0', '--adhoc', '--result', escribir(args.huella_del_carril));
  assert.equal(tarde.status, 2, tarde.stdout + tarde.stderr);
  assert.match(tarde.stderr, /cambió después del pase/);
  // (A6) el resultado sin huella (args armados a mano): compara con la que anotó el lanzamiento en el carril
  const sinHuella = correr('mark-adversarial-result', '0', '--adhoc', '--result', escribir(undefined));
  assert.equal(sinHuella.status, 2, sinHuella.stdout + sinHuella.stderr);
  assert.match(sinHuella.stderr, /cambió después del pase/);
  // sobre el código de ahora, con el pase corrido otra vez, se anota
  const ahora = JSON.parse(correr('freeze-adversarial', '--adhoc').stdout).huella_del_carril;
  assert.notEqual(ahora, args.huella_del_carril);
  const bien = correr('mark-adversarial-result', '0', '--adhoc', '--result', escribir(ahora));
  assert.equal(bien.status, 0, bien.stdout + bien.stderr);
});

// ── T6 a T8: la huella del carril la pone el arnés, no la sesión (T-867) ──────────────────────────────────────────

const VERDICT = path.join(SCRIPTS, 'lib', 'adversarial-verdict.js');
/** El estado del carril de la sesión `sid`, como lo dejó el arnés. */
const carrilDe = (state, sid) => JSON.parse(fs.readFileSync(path.join(state, 'adhoc', `${sid}.json`), 'utf8'));

// T6 Juntar_CaminoCorto_HuellaAManoNoVale
// 🔴 Falla con: la sesión que escribe la misma huella en el pase y en la repetición, a mano, y `juntar` las junta aunque
// el arnés nunca anotó el lanzamiento de ese pase: la huella dice el cambio que la sesión quiso, no el que se midió (T-867)
test('T6 Juntar_CaminoCorto_HuellaAManoNoVale (T-867) — sin el lanzamiento anotado por el arnés, no junta', () => {
  const k = 'false-positive-edge';
  const run = carpetaDelPase(LENTES_DEL_PASE);
  const parte = { lentes: [medida(run, k)], solo_lentes: [k], base_del_pase: BASE, huella_del_carril: HUELLA };
  const r = juntarRepeticion(paseDelCarril(run, [k]), parte, { resultado: path.join(run, 'step-05b-adversarial.json'), repo: run, desde: 0 });
  assert.ok(r.error, 'una huella escrita en los dos archivos no alcanza');
  assert.match(r.error, /no anotó/);
});

// T7 Cli_Juntar_CaminoCorto_LaHuellaLaPoneElArnes
// 🔴 Falla con: un pase lanzado con la herramienta Workflow cuyo resultado no trae la huella, y `juntar` lo rechaza
// aunque el arnés anotó su lanzamiento sobre ese cambio; la sesión tenía que escribirla a mano (T-867)
test('T7 Cli_Juntar_CaminoCorto_LaHuellaLaPoneElArnes (T-867) — sin huella en los archivos junta con la anotada; otra, no', () => {
  const home = tmp('adhoc-home-');
  const dir = repo();
  const sid = 's-adhoc-867-a';
  const state = conCarril(home, sid, path.join(dir, 'scripts', 'lib', 'plan-review.js'));
  const congelado = spawnSync(process.execPath, [MARKER, 'freeze-adversarial', '--adhoc'], { cwd: dir, env: entornoDe(home, sid), encoding: 'utf8', input: '', windowsHide: true });
  assert.equal(congelado.status, 0, congelado.stderr);
  const anotada = carrilDe(state, sid).paseLanzado.huella;
  const k = 'false-positive-edge';
  const run = carpetaDelPase(LENTES_DEL_PASE);
  const previo = path.join(run, 'step-05b-adversarial.json');
  const rep = path.join(run, 'repeticion-del-pase.json');
  const juntar = (s, pase, repeticion) => {
    fs.writeFileSync(previo, JSON.stringify(pase));
    fs.writeFileSync(rep, JSON.stringify(repeticion));
    // la repetición escribió su prueba después del resultado del pase
    const despues = new Date(fs.statSync(previo).mtimeMs + 1000);
    for (const f of ['COMO-SE-CORRIO.txt', 'probe.js.txt']) fs.utimesSync(path.join(run, 'step-05b-probes', `caza-${k}`, f), despues, despues);
    return spawnSync(process.execPath, [VERDICT, 'juntar', previo, rep, '--out', previo], { cwd: run, env: entornoDe(home, s), encoding: 'utf8', windowsHide: true });
  };
  const sinHuella = { lentes: [medida(run, k)], solo_lentes: [k], base_del_pase: BASE };
  const bien = juntar(sid, paseDelCarril(run, [k], null), sinHuella);
  assert.equal(bien.status, 0, bien.stderr);
  const juntado = JSON.parse(fs.readFileSync(previo, 'utf8'));
  assert.equal(juntado.medido, true);
  assert.equal(juntado.huella_del_carril, anotada, 'el resultado juntado lleva la huella que anotó el arnés');
  // un archivo con otra huella es de otro cambio
  const otra = juntar(sid, paseDelCarril(run, [k], 'd'.repeat(64)), sinHuella);
  assert.equal(otra.status, 2, otra.stderr);
  assert.match(otra.stderr, /otra huella/);
  // otra sesión, sin carril: la misma huella escrita a mano en los dos no junta
  const ajena = juntar('s-sin-carril-867', paseDelCarril(run, [k], anotada), { ...sinHuella, huella_del_carril: anotada });
  assert.equal(ajena.status, 2, ajena.stderr);
  assert.match(ajena.stderr, /no anotó/);
  // el código cambió después del lanzamiento y nadie pidió los args otra vez: la repetición no es sobre lo medido
  fs.writeFileSync(path.join(dir, 'scripts', 'lib', 'plan-review.js'), 'module.exports = 2;\n');
  const cambiado = juntar(sid, paseDelCarril(run, [k], null), sinHuella);
  assert.equal(cambiado.status, 2, cambiado.stderr);
  assert.match(cambiado.stderr, /cambió después del lanzamiento/);
});

// T9 Cli_Juntar_CaminoCorto_PruebaAnteriorAlLanzamiento
// 🔴 Falla con: `juntar` en un camino corto que mide las pruebas desde la fecha del archivo del pase y no desde el
// lanzamiento anotado: lo que dejó un pase anterior, sobre otro cambio, cuenta (T-868)
test('T9 Cli_Juntar_CaminoCorto_PruebaAnteriorAlLanzamiento (T-868) — lo de antes del lanzamiento anotado no cuenta', () => {
  const home = tmp('adhoc-home-');
  const dir = repo();
  const sid = 's-adhoc-868-a';
  conCarril(home, sid, path.join(dir, 'scripts', 'lib', 'plan-review.js'));
  const k = 'false-positive-edge';
  // las pruebas de las lentes quedaron de antes; el pase se lanza (y se anota) después
  const run = carpetaDelPase(LENTES_DEL_PASE);
  // stable-data: la hora sólo sirve para fijar a mano la fecha de las pruebas una hora antes; ninguna prueba compara la hora
  const antes = new Date(Date.now() - 3600 * 1000);
  for (const lente of LENTES_DEL_PASE) {
    for (const f of ['COMO-SE-CORRIO.txt', 'probe.js.txt']) fs.utimesSync(path.join(run, 'step-05b-probes', `caza-${lente}`, f), antes, antes);
  }
  const congelado = spawnSync(process.execPath, [MARKER, 'freeze-adversarial', '--adhoc'], { cwd: dir, env: entornoDe(home, sid), encoding: 'utf8', input: '', windowsHide: true });
  assert.equal(congelado.status, 0, congelado.stderr);
  const previo = path.join(run, 'step-05b-adversarial.json');
  const rep = path.join(run, 'repeticion-del-pase.json');
  fs.writeFileSync(previo, JSON.stringify(paseDelCarril(run, [k], null)));
  fs.writeFileSync(rep, JSON.stringify({ lentes: [medida(run, k)], solo_lentes: [k], base_del_pase: BASE }));
  const r = spawnSync(process.execPath, [VERDICT, 'juntar', previo, rep, '--out', previo], { cwd: run, env: entornoDe(home, sid), encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 3, r.stderr);
  const juntado = JSON.parse(fs.readFileSync(previo, 'utf8'));
  assert.match(juntado.lentes.find((l) => l.lens === 'determinism-ordering').motivo, /pase anterior/);
});

// T8 Guion_WorkflowLite_AnotaElLanzamiento
// 🔴 Falla con: un pase de camino corto lanzado con workflow-lite que lleva la huella en su resultado pero no la deja
// anotada en el carril: `juntar` no tendría con qué compararla (T-867)
test('T8 Guion_WorkflowLite_AnotaElLanzamiento (T-867) — la huella del resultado es la anotada en el carril', () => {
  const home = tmp('adhoc-home-');
  const dir = repo();
  const sid = 's-adhoc-867-b';
  const state = conCarril(home, sid, path.join(dir, 'scripts', 'lib', 'plan-review.js'));
  const stub = path.join(home, 'stub.js');
  fs.writeFileSync(stub, 'process.exit(1);\n');
  // el resultado del pase, con su nombre: otra salida del guion (la de una prueba) no anota nada en el carril
  const out = path.join(home, 'step-05b-adversarial.json');
  const args = { repo: dir, files: ['scripts/lib/plan-review.js'], runDir: home, model: 'sonnet', base: BASE.base };
  spawnSync(process.execPath, [path.join(SCRIPTS, 'workflow-lite.js'), path.join(SCRIPTS, 'adversarial-verify.workflow.js'), '--args', JSON.stringify(args), '--out', out],
    { cwd: dir, env: entornoDe(home, sid, { TYCON_WFLITE_AGENT_CMD: `${process.execPath} ${stub}` }), encoding: 'utf8', timeout: 60000, windowsHide: true });
  const huella = JSON.parse(fs.readFileSync(out, 'utf8')).huella_del_carril;
  assert.match(String(huella), /^[0-9a-f]{16,}$/);
  const lanzado = carrilDe(state, sid).paseLanzado;
  assert.ok(lanzado, 'el carril anota el lanzamiento');
  assert.equal(lanzado.huella, huella);
  assert.ok(Number.isFinite(Date.parse(lanzado.at)));
  // y anota cuándo escribió el resultado, contra lo que `juntar` mide la repetición (T-875)
  assert.ok(Number.isFinite(horaDeEscrito(fs.readFileSync(out, 'utf8'), { stateDir: state })), 'el arnés anotó cuándo escribió el resultado');
  // otra salida del guion no toca el carril
  const otraCasa = tmp('adhoc-home-');
  const otroEstado = conCarril(otraCasa, sid, path.join(dir, 'scripts', 'lib', 'plan-review.js'));
  spawnSync(process.execPath, [path.join(SCRIPTS, 'workflow-lite.js'), path.join(SCRIPTS, 'adversarial-verify.workflow.js'), '--args', JSON.stringify(args), '--out', path.join(otraCasa, 'salida.json')],
    { cwd: dir, env: entornoDe(otraCasa, sid, { TYCON_WFLITE_AGENT_CMD: `${process.execPath} ${stub}` }), encoding: 'utf8', timeout: 60000, windowsHide: true });
  assert.equal(carrilDe(otroEstado, sid).paseLanzado, undefined);
});

// T18 JuntarDespuesDelArreglo_ConLaHuellaDelLanzamiento_NoMueveElPiso
// 🔴 Falla con: otra vuelta de workflow-lite del mismo pase, con el código ya arreglado, que anota el lanzamiento de
// nuevo con la huella de ahora: la hora se mueve, todas las pruebas de los cazadores quedan «de un pase anterior» y el
// resultado dice que vieron un código que nunca vieron (T-2243). O, al revés, que con args de otro lanzamiento no se
// anote, o que un pase sin hallazgos cuente para el código cambiado.
test('T18 JuntarDespuesDelArreglo_ConLaHuellaDelLanzamiento_NoMueveElPiso (T-2243)', () => {
  const home = tmp('adhoc-home-');
  const dir = repo();
  const sid = 's-adhoc-2243-a';
  const state = conCarril(home, sid, path.join(dir, 'scripts', 'lib', 'plan-review.js'));
  const stub = path.join(home, 'stub.js');
  fs.writeFileSync(stub, 'process.exit(1);\n');
  const out = path.join(home, 'step-05b-adversarial.json');
  const vuelta = (huella) => {
    const args = { repo: dir, files: ['scripts/lib/plan-review.js'], runDir: home, model: 'sonnet', base: BASE.base, ...(huella ? { huella_del_carril: huella } : {}) };
    spawnSync(process.execPath, [path.join(SCRIPTS, 'workflow-lite.js'), path.join(SCRIPTS, 'adversarial-verify.workflow.js'), '--args', JSON.stringify(args), '--out', out],
      { cwd: dir, env: entornoDe(home, sid, { TYCON_WFLITE_AGENT_CMD: `${process.execPath} ${stub}` }), encoding: 'utf8', timeout: 60000, windowsHide: true });
    return JSON.parse(fs.readFileSync(out, 'utf8')).huella_del_carril;
  };
  const h1 = vuelta(null);
  const lanzado = carrilDe(state, sid).paseLanzado;
  assert.equal(lanzado.huella, h1);
  // se arregla un hallazgo y se junta otra vez con los args del lanzamiento: el pase es el mismo
  fs.writeFileSync(path.join(dir, 'scripts', 'lib', 'plan-review.js'), 'module.exports = 2;\n');
  assert.equal(vuelta(h1), h1, 'el resultado lleva la huella del código que vieron los cazadores');
  assert.deepEqual(carrilDe(state, sid).paseLanzado, lanzado, 'el lanzamiento anotado no se mueve');
  // sin hallazgos, ese pase no cuenta para el código cambiado: el anotador sigue frenando
  const run = carpetaDelPase(LENTES_DEL_PASE);
  const resultado = path.join(run, 'step-05b-adversarial.json');
  fs.writeFileSync(resultado, JSON.stringify({ confirmed: [], hallazgos: 0, hallazgos_sin_veredicto: 0, detalle: [],
    lentes: LENTES_DEL_PASE.map((k) => medida(run, k)), lentes_sin_medir: [], medido: true, huella_del_carril: h1 }));
  const anotar = spawnSync(process.execPath, [MARKER, 'mark-adversarial-result', '0', '--adhoc', '--result', resultado],
    { cwd: dir, env: entornoDe(home, sid), encoding: 'utf8', input: '', windowsHide: true });
  assert.equal(anotar.status, 2, anotar.stdout + anotar.stderr);
  assert.match(anotar.stderr, /cambió después del pase/);
  // gemelo: args de otro lanzamiento, como hoy, anotan el código de ahora
  const h2 = vuelta('d'.repeat(64));
  assert.notEqual(h2, h1);
  assert.equal(carrilDe(state, sid).paseLanzado.huella, h2);
});

// ── T10 y T11: la hora y la huella del pase en vuelo (T-945, T-947) ─────────────────────────────────────────────────────

/** Una lente repetida, como la deja `juntar`: sólo `k`, con su prueba guardada y la huella que dieron los args. */
const repeticion = (huella, k = LENTES_DEL_PASE[0]) => {
  const run = carpetaDelPase([k]);
  return { lentes: [medida(run, k)], solo_lentes: [k], base_del_pase: BASE, confirmed: [], hallazgos: 0, hallazgos_sin_veredicto: 0, huella_del_carril: huella };
};

// T10 Redeclarar_CaminoCorto_ConservaLaHoraDelPase
// 🔴 Falla con (revisión de Fable, H5): `adhoc set` arma el carril con una lista fija de lo que conserva y `paseLanzado`
// no estaba: al sumar un archivo al carril la hora del pase pasa a ser la de ahora, y las lentes ya medidas salen «la
// prueba es de un pase anterior» (T-945)
test('T10 Redeclarar_CaminoCorto_ConservaLaHoraDelPase (T-945) — ampliar el carril no corre la hora del pase en vuelo', () => {
  const home = tmp('adhoc-home-');
  const dir = repo();
  const sid = 's-adhoc-945';
  const archivo = path.join(dir, 'scripts', 'lib', 'plan-review.js');
  const state = conCarril(home, sid, archivo);
  const ruta = path.join(state, 'adhoc', `${sid}.json`);
  const a = JSON.parse(fs.readFileSync(ruta, 'utf8'));
  fs.writeFileSync(ruta, JSON.stringify({ ...a, allowedFiles: [archivo], cwd: dir }));
  const env = entornoDe(home, sid);
  assert.equal(spawnSync(process.execPath, [MARKER, 'freeze-adversarial', '--adhoc'], { cwd: dir, env, encoding: 'utf8', input: '', windowsHide: true }).status, 0);
  const lanzado = JSON.parse(fs.readFileSync(ruta, 'utf8')).paseLanzado;
  assert.ok(lanzado && lanzado.at, 'el lanzamiento quedó anotado');
  // ampliar el carril con el click de la persona: suma una guía, el código no cambia
  const { conVentana } = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'tests', 'lib', 'window-passed.js'));
  const envSet = { ...env };
  delete envSet.NODE_OPTIONS;
  const amp = spawnSync(process.execPath, [MARKER, 'adhoc', 'set', JSON.stringify({ reason: 'arreglo de prueba del laboratorio', datos: 'sin-cambio', allowedFiles: ['scripts/lib/plan-review.js', 'docs/guia.md'] })],
    { cwd: dir, encoding: 'utf8', env: conVentana(envSet, { via: 'click' }), input: '', windowsHide: true });
  assert.equal(amp.status, 0, amp.stderr);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(ruta, 'utf8')).paseLanzado, lanzado, 'declarar el carril de nuevo conserva el pase en vuelo');
});

// T11 PaseEnVuelo_CambioQueNoVence_NoLoTira
// 🔴 Falla con (revisión de Fable, U1): con el pase en vuelo, un cambio que la constancia perdona (un comentario, T-872)
// movía la huella: pedir los args para repetir una lente corría la hora y daba otra huella (juntar rechazaba), y anotar
// el pase sin hallazgos frenaba «cambió después del pase». Había que repetir el pase entero (T-947)
test('T11 PaseEnVuelo_CambioQueNoVence_NoLoTira (T-947) — un comentario conserva el pase; un cambio de código, no', () => {
  const home = tmp('adhoc-home-');
  const dir = repo();
  const sid = 's-adhoc-947';
  const archivo = path.join(dir, 'scripts', 'lib', 'plan-review.js');
  fs.writeFileSync(archivo, 'module.exports = 3;\n');
  const state = conCarril(home, sid, archivo);
  const ruta = path.join(state, 'adhoc', `${sid}.json`);
  const correr = (...a) => spawnSync(process.execPath, [MARKER, ...a], { cwd: dir, env: entornoDe(home, sid), encoding: 'utf8', input: '', windowsHide: true });
  const args = JSON.parse(correr('freeze-adversarial', '--adhoc').stdout);
  const lanzado = JSON.parse(fs.readFileSync(ruta, 'utf8')).paseLanzado;
  // el pase corrió y quedó una lente sin medir; mientras, la sesión agrega un comentario
  const run = carpetaDelPase(LENTES_DEL_PASE);
  const previo = { ...paseDelCarril(run, [LENTES_DEL_PASE[0]], args.huella_del_carril) };
  fs.writeFileSync(archivo, 'module.exports = 3; // el porqué del 3\n');
  // pedir los args para repetir la lente: la misma huella y la misma hora, y juntar acepta
  const otra = JSON.parse(correr('freeze-adversarial', '--adhoc').stdout);
  assert.equal(otra.huella_del_carril, args.huella_del_carril, 'un comentario no cambia el pase en vuelo');
  assert.equal(JSON.parse(fs.readFileSync(ruta, 'utf8')).paseLanzado.at, lanzado.at, 'la hora del lanzamiento se conserva');
  assert.deepStrictEqual(otra.repos, args.repos, 'y la base: juntar exige la misma');
  // juntar con lo que anotó el arnés al lanzar, como la orden `juntar` (T-867): el código de ahora suma un comentario y
  // la constancia del lanzamiento lo perdona
  const lanzamiento = lanzamientoDelPase({ stateDir: state, sessionId: sid });
  assert.equal(lanzamiento.huella, lanzado.huella);
  const j = juntarRepeticion(previo, repeticion(otra.huella_del_carril), { lanzamiento });
  assert.ok(!j.error, j.error);
  // anotar el pase sin hallazgos sobre lo lanzado: vale, porque lo de ahora sólo suma un comentario
  const resultado = path.join(run, 'step-05b-adversarial.json');
  fs.writeFileSync(resultado, JSON.stringify({ ...previo, lentes: LENTES_DEL_PASE.map((k) => medida(run, k)), lentes_sin_medir: [], medido: true }));
  const anotado = correr('mark-adversarial-result', '0', '--adhoc', '--result', resultado);
  assert.equal(anotado.status, 0, anotado.stdout + anotado.stderr);
  // la constancia es la de lo que miraron los cazadores: la huella y el sello del lanzamiento, y sigue valiendo
  const pase = JSON.parse(fs.readFileSync(ruta, 'utf8')).pase;
  assert.equal(pase.huella, lanzado.huella);
  assert.deepStrictEqual(pase.sello, lanzado.sello);
  assert.ok(lanzado.sello, 'el lanzamiento guardó su sello');
  // un cambio de código sí lo tira: otra huella, otra hora, y anotar el pase viejo frena
  fs.writeFileSync(archivo, 'module.exports = 4; // el porqué del 3\n');
  const nueva = JSON.parse(correr('freeze-adversarial', '--adhoc').stdout);
  assert.notEqual(nueva.huella_del_carril, args.huella_del_carril);
  assert.notEqual(JSON.parse(fs.readFileSync(ruta, 'utf8')).paseLanzado.at, lanzado.at);
  const tarde = correr('mark-adversarial-result', '0', '--adhoc', '--result', resultado);
  // frena: las pruebas son de antes del lanzamiento nuevo, y lo lanzado ya no cubre lo de ahora
  assert.equal(tarde.status, 2, tarde.stdout + tarde.stderr);
  assert.match(tarde.stderr, /cambió después del pase|pase anterior/);
  // con pruebas de después del lanzamiento nuevo, un resultado con la huella vieja tampoco se anota: lo lanzado ahora no
  // es lo que miró ese pase
  const run2 = carpetaDelPase(LENTES_DEL_PASE);
  const viejo = path.join(run2, 'step-05b-adversarial.json');
  fs.writeFileSync(viejo, JSON.stringify({ ...previo, lentes: LENTES_DEL_PASE.map((k) => medida(run2, k)), lentes_sin_medir: [], medido: true }));
  const otraHuella = correr('mark-adversarial-result', '0', '--adhoc', '--result', viejo);
  assert.equal(otraHuella.status, 2, otraHuella.stdout + otraHuella.stderr);
  assert.match(otraHuella.stderr, /cambió después del pase/);
});

// ── T12 a T14: cada lente arranca en una carpeta limpia (T-1599) ──────────────────────────────────────────────────

const VIEJO_MS = Date.parse('2026-01-01T10:00:00Z');
/** Una carpeta de prueba con su constancia, con la hora `ms` en las dos (sin `ms`, la de ahora). */
function pruebaGuardada(probes, nombre, ms) {
  const d = path.join(probes, nombre);
  fs.mkdirSync(d, { recursive: true });
  const f = path.join(d, 'COMO-SE-CORRIO.txt');
  fs.writeFileSync(f, `node probe.js desde el laboratorio de ${nombre}: corrió el caso límite y dio lo esperado, sin diferencias\n`);
  fs.writeFileSync(path.join(d, 'probe.js.txt'), 'assert.deepEqual(recorrer([]), []) // la sonda\n');
  if (ms) {
    const t = new Date(ms);
    for (const x of fs.readdirSync(d)) fs.utimesSync(path.join(d, x), t, t);
    fs.utimesSync(d, t, t);
  }
  return d;
}

// T12 ApartarPruebas_CarpetaLimpiaPorLente
// 🔴 Falla con: la constancia del pase anterior que queda en la carpeta fija de la lente; el cazador nuevo no la pisa y
// la lente sale «de un pase anterior» aunque haya corrido sus pruebas (T-1599)
test('T12 ApartarPruebas_CarpetaLimpiaPorLente (T-1599) — todo, sólo las pedidas, nunca lo nuevo, tres tandas', () => {
  const { apartarPruebas } = require(VERDICT);
  const run = tmp('adhoc-apartar-');
  const probes = path.join(run, 'step-05b-probes');
  const anteriores = path.join(run, 'step-05b-probes-anteriores');
  pruebaGuardada(probes, 'caza-integration-contracts', VIEJO_MS);
  pruebaGuardada(probes, 'integration-contracts-1', VIEJO_MS);
  pruebaGuardada(probes, 'caza-traversal-completeness', VIEJO_MS);
  // sólo la del cazador de la lente pedida; la otra lente y la de su verificador (la prueba de un hallazgo) quedan
  const una = apartarPruebas(run, { lentes: ['integration-contracts'], anterioresA: VIEJO_MS + 60000, ahora: Date.parse('2026-02-01T00:00:00Z') });
  assert.equal(una.falla, null);
  assert.deepEqual(una.apartadas, ['caza-integration-contracts']);
  assert.deepEqual(fs.readdirSync(probes).sort(), ['caza-traversal-completeness', 'integration-contracts-1']);
  assert.ok(fs.existsSync(path.join(una.destino, 'caza-integration-contracts', 'COMO-SE-CORRIO.txt')), 'se aparta, no se borra');
  // lo escrito después del resultado (una repetición ya corrida) queda
  pruebaGuardada(probes, 'caza-integration-contracts');
  const nueva = apartarPruebas(run, { lentes: ['integration-contracts'], anterioresA: VIEJO_MS + 60000 });
  assert.deepEqual(nueva.apartadas, []);
  assert.ok(fs.existsSync(path.join(probes, 'caza-integration-contracts')));
  // un nombre que no es de lente no aparta nada
  assert.deepEqual(apartarPruebas(run, { lentes: ['../step-05b-probes', ''] }).apartadas, []);
  // un pase nuevo: todo, y la carpeta queda, vacía
  const todo = apartarPruebas(run, { ahora: Date.parse('2026-02-02T00:00:00Z') });
  assert.deepEqual(todo.apartadas.sort(), ['caza-integration-contracts', 'caza-traversal-completeness', 'integration-contracts-1']);
  assert.deepEqual(fs.readdirSync(probes), []);
  // quedan las últimas tres tandas
  for (const dia of ['03', '04']) {
    pruebaGuardada(probes, 'caza-x', VIEJO_MS);
    apartarPruebas(run, { ahora: Date.parse(`2026-02-${dia}T00:00:00Z`) });
  }
  assert.deepEqual(fs.readdirSync(anteriores).sort().map((t) => t.slice(0, 10)), ['2026-02-02', '2026-02-03', '2026-02-04']);
  // sin carpeta del pase, nada y sin falla
  assert.deepEqual(apartarPruebas(tmp('adhoc-apartar-vacia-')), { apartadas: [], destino: null, falla: null });
  // «todas» en la lista de las sin medir es todo
  pruebaGuardada(probes, 'caza-a', VIEJO_MS);
  pruebaGuardada(probes, 'b-1', VIEJO_MS);
  assert.deepEqual(apartarPruebas(run, { lentes: ['todas'], anterioresA: VIEJO_MS + 60000 }).apartadas.sort(), ['b-1', 'caza-a']);
});

// T12b ApartarPruebas_EnlacesYFallas
// 🔴 Falla con: una carpeta del pase que es un enlace a otra, cuyo contenido se mueve y después se borra con las tandas
// viejas; o un traslado que falla a mitad y deja sin nombrar las carpetas que quedaron (T-1599)
test('T12b ApartarPruebas_EnlacesYFallas (T-1599) — un enlace no se sigue; lo que no se pudo mover se nombra', { skip: process.platform === 'win32' }, () => {
  const { apartarPruebas } = require(VERDICT);
  // step-05b-probes es un enlace a otra carpeta: no mueve nada de ella
  const ajena = tmp('adhoc-apartar-ajena-');
  pruebaGuardada(ajena, 'caza-x', VIEJO_MS);
  const run = tmp('adhoc-apartar-enlace-');
  fs.symlinkSync(ajena, path.join(run, 'step-05b-probes'));
  const r = apartarPruebas(run);
  assert.deepEqual(r.apartadas, []);
  assert.match(r.falla, /no es una carpeta propia \(enlace\)/);
  assert.ok(fs.existsSync(path.join(ajena, 'caza-x', 'COMO-SE-CORRIO.txt')));
  // step-05b-probes-anteriores es un enlace: tampoco, y no se borra nada de adentro
  const run2 = tmp('adhoc-apartar-enlace2-');
  pruebaGuardada(path.join(run2, 'step-05b-probes'), 'caza-y', VIEJO_MS);
  const otra = tmp('adhoc-apartar-otra-');
  for (const dia of ['01', '02', '03', '04']) fs.mkdirSync(path.join(otra, `2026-03-${dia}T00-00-00-000Z`));
  fs.symlinkSync(otra, path.join(run2, 'step-05b-probes-anteriores'));
  const r2 = apartarPruebas(run2);
  assert.deepEqual(r2.apartadas, []);
  assert.match(r2.falla, /no es una carpeta propia \(enlace\)/);
  assert.equal(fs.readdirSync(otra).length, 4);
  // la limpieza de tandas viejas borra sólo carpetas con nombre de hora
  const run3 = tmp('adhoc-apartar-tandas-');
  const anteriores = path.join(run3, 'step-05b-probes-anteriores');
  fs.mkdirSync(path.join(anteriores, 'no-es-una-tanda'), { recursive: true });
  for (const dia of ['01', '02', '03']) fs.mkdirSync(path.join(anteriores, `2026-03-${dia}T00-00-00-000Z`));
  pruebaGuardada(path.join(run3, 'step-05b-probes'), 'caza-z', VIEJO_MS);
  apartarPruebas(run3, { ahora: Date.parse('2026-03-05T00:00:00Z') });
  assert.deepEqual(fs.readdirSync(anteriores).sort(), ['2026-03-02T00-00-00-000Z', '2026-03-03T00-00-00-000Z', '2026-03-05T00-00-00-000Z', 'no-es-una-tanda']);
  // un traslado que falla: nombra todas las que quedaron, y aparta las que pudo
  if (typeof process.getuid === 'function' && process.getuid() === 0) return;
  const run4 = tmp('adhoc-apartar-falla-');
  const probes4 = path.join(run4, 'step-05b-probes');
  pruebaGuardada(probes4, 'caza-p', VIEJO_MS);
  pruebaGuardada(probes4, 'caza-q', VIEJO_MS);
  fs.chmodSync(probes4, 0o555);
  try {
    const r4 = apartarPruebas(run4);
    assert.deepEqual(r4.apartadas, []);
    assert.match(r4.falla, /no pude apartar caza-p, caza-q de/);
  } finally {
    fs.chmodSync(probes4, 0o755);
  }
});

// T12c ApartarAlCongelar_PaseEnVuelo
// 🔴 Falla con: congelar otra vez una corrida con un pase lanzado y sin resultado, y apartar las carpetas de sus
// cazadores en marcha (T-1599)
test('T12c ApartarAlCongelar_PaseEnVuelo (T-1599) — lanzado sin resultado no toca nada; con resultado o sin lanzar, aparta', () => {
  const { apartarAlCongelar } = require(VERDICT);
  const lanzado = { runId: 'wf_x', sessionId: 's', launchedAt: '2026-01-01T10:00:00.000Z' };
  const conPrueba = () => { const run = tmp('adhoc-congelar-'); pruebaGuardada(path.join(run, 'step-05b-probes'), 'caza-a', VIEJO_MS); return run; };
  const enVuelo = conPrueba();
  assert.equal(apartarAlCongelar({ adversarial: lanzado }, enVuelo).enVuelo, true);
  assert.deepEqual(fs.readdirSync(path.join(enVuelo, 'step-05b-probes')), ['caza-a']);
  const relanzado = conPrueba();
  const conResultado = { adversarial: lanzado, adversarialPasses: [{ tipo: '5b', ts: '2026-01-01T11:00:00.000Z', veredicto: 'no-medido' }] };
  assert.deepEqual(apartarAlCongelar(conResultado, relanzado).apartadas, ['caza-a']);
  const primero = conPrueba();
  assert.deepEqual(apartarAlCongelar({}, primero).apartadas, ['caza-a']);
  // relanzado con resultados del lanzamiento anterior, y todavía sin el suyo: en curso
  const relanzadoEnVuelo = conPrueba();
  const delAnterior = { adversarial: lanzado, adversarialPasses: [{ tipo: '5b', ts: '2026-01-01T09:00:00.000Z', veredicto: 'no-medido' }] };
  assert.equal(apartarAlCongelar(delAnterior, relanzadoEnVuelo).enVuelo, true);
  // sin fecha legible: no se sabe, y no se toca
  assert.equal(apartarAlCongelar({ adversarial: { ...lanzado, launchedAt: 'ayer' } }, conPrueba()).enVuelo, true);
  // abandonado con su firma: no está en curso
  const abandonado = { adversarial: lanzado, adversarialSkip: { abandonado: true, runId: 'wf_x' } };
  assert.deepEqual(apartarAlCongelar(abandonado, conPrueba()).apartadas, ['caza-a']);
});

// T13 Congelar_CaminoCorto_ApartaLoDelPaseAnterior
// 🔴 Falla con: un pase nuevo de un camino corto cuyas lentes encuentran la constancia del pase anterior en su carpeta
// fija (adversarial-sin-corrida), o una repetición que aparta lo que midieron las demás lentes (T-1599)
test('T13 Congelar_CaminoCorto_ApartaLoDelPaseAnterior (T-1599) — un pase nuevo, sí; pedido otra vez, no', () => {
  const home = tmp('adhoc-home-');
  const dir = repo();
  const sid = 's-adhoc-1599-a';
  conCarril(home, sid, path.join(dir, 'scripts', 'lib', 'plan-review.js'));
  const probes = path.join(dir, '.advisors', 'pipeline-runs', 'adversarial-sin-corrida', 'step-05b-probes');
  pruebaGuardada(probes, 'caza-integration-contracts', VIEJO_MS);
  const congelar = () => spawnSync(process.execPath, [MARKER, 'freeze-adversarial', '--adhoc'], { cwd: dir, env: entornoDe(home, sid), encoding: 'utf8', input: '', windowsHide: true });
  const r = congelar();
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(fs.readdirSync(probes), [], 'el pase nuevo arranca con las carpetas de sus lentes limpias');
  assert.match(r.stderr, /aparté las pruebas viejas \(caza-integration-contracts\)/);
  // lo que midió este pase queda al pedir los args otra vez para repetir una lente
  pruebaGuardada(probes, 'caza-traversal-completeness');
  const otra = congelar();
  assert.equal(otra.status, 0, otra.stderr);
  assert.deepEqual(fs.readdirSync(probes), ['caza-traversal-completeness']);
  assert.doesNotMatch(otra.stderr, /aparté/);
});

// T14 Anotar_CaminoCorto_SinMedirApartaSuCarpeta
// 🔴 Falla con: la lente sin medir que se repite y su cazador encuentra la constancia vieja en su carpeta (T-1599)
test('T14 Anotar_CaminoCorto_SinMedirApartaSuCarpeta (T-1599) — la de la lente sin medir se aparta; las medidas quedan', () => {
  const home = tmp('adhoc-home-');
  const dir = repo();
  const sid = 's-adhoc-1599-b';
  conCarril(home, sid, path.join(dir, 'scripts', 'lib', 'plan-review.js'));
  const correr = (...a) => spawnSync(process.execPath, [MARKER, ...a], { cwd: dir, env: entornoDe(home, sid), encoding: 'utf8', input: '', windowsHide: true });
  const args = JSON.parse(correr('freeze-adversarial', '--adhoc').stdout);
  const probes = path.join(args.runDir, 'step-05b-probes');
  const [sinMedir, ...medidas] = LENTES_DEL_PASE;
  for (const k of medidas) pruebaGuardada(probes, `caza-${k}`);
  // la de la lente sin medir es de antes: la constancia que el cazador no pisó
  pruebaGuardada(probes, `caza-${sinMedir}`, Date.now() - 3600 * 1000);
  const resultado = path.join(args.runDir, 'step-05b-adversarial.json');
  fs.writeFileSync(resultado, JSON.stringify({ confirmed: [], hallazgos: 0, hallazgos_sin_veredicto: 0, detalle: [],
    lentes: LENTES_DEL_PASE.map((k) => (k === sinMedir ? { lens: k, estado: 'sin-medir', count: 0, motivo: 'la prueba es de un pase anterior' }
      : { lens: k, estado: 'medida', count: 0, probe_dir: path.join(probes, `caza-${k}`) })),
    lentes_sin_medir: [sinMedir], medido: false, huella_del_carril: args.huella_del_carril }));
  const r = correr('mark-adversarial-result', '0', '--adhoc', '--result', resultado);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /quedó sin medir/);
  assert.match(r.stderr, new RegExp(`aparté las pruebas viejas \\(caza-${sinMedir}\\)`));
  assert.deepEqual(fs.readdirSync(probes).sort(), medidas.map((k) => `caza-${k}`).sort());
});

// T15 Anotar_Corrida_SinMedirApartaSuCarpeta
// 🔴 Falla con: lo mismo que T14 en una corrida del pipeline: la lente que se repite encuentra la constancia vieja (T-1599)
test('T15 Anotar_Corrida_SinMedirApartaSuCarpeta (T-1599) — la de la lente sin medir se aparta; las medidas quedan', () => {
  const home = tmp('adhoc-home-');
  const dir = repo();
  const sid = 's-corrida-1599';
  fs.mkdirSync(path.join(dir, 'specs'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'specs', 'a.md'), '---\nstory: "A"\nstatus: in-progress\n---\n\n# Story A\n');
  const active = path.join(home, '.claude', '.tycon-pipeline', 'active');
  fs.mkdirSync(active, { recursive: true });
  const lanzado = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
  fs.writeFileSync(path.join(active, `${sid}.json`), JSON.stringify({
    storyId: 'A', storyPath: path.join(dir, 'specs', 'a.md'), repoPath: dir, sessionId: sid, startedAt: lanzado, lastTouch: lanzado,
    stepsCompleted: [0, 1, 2, 3, 4, 5, 6, 7], stepsPending: [8], filesTouched: [], iterations: {}, fileEvents: [],
    adversarial: { launchedAtStep: 6, runId: 'wf_1599', sessionId: sid, launchedAt: lanzado },
  }));
  const run = tmp('adhoc-corrida-run-');
  const probes = path.join(run, 'step-05b-probes');
  const [sinMedir, ...medidas] = LENTES_DEL_PASE;
  for (const k of medidas) pruebaGuardada(probes, `caza-${k}`);
  pruebaGuardada(probes, `caza-${sinMedir}`, Date.now() - 3600 * 1000);
  pruebaGuardada(probes, `${sinMedir}-1`, Date.now() - 3600 * 1000);
  const resultado = path.join(run, 'step-05b-adversarial.json');
  fs.writeFileSync(resultado, JSON.stringify({ confirmed: [], hallazgos: 0, hallazgos_sin_veredicto: 0, detalle: [],
    lentes: LENTES_DEL_PASE.map((k) => (k === sinMedir ? { lens: k, estado: 'sin-medir', count: 0, motivo: 'la prueba es de un pase anterior' }
      : { lens: k, estado: 'medida', count: 0, probe_dir: path.join(probes, `caza-${k}`) })),
    lentes_sin_medir: [sinMedir], medido: false }));
  const r = spawnSync(process.execPath, [MARKER, 'mark-adversarial-result', '0', '--type', '5b', '--result', resultado], { cwd: dir, env: entornoDe(home, sid), encoding: 'utf8', input: '', windowsHide: true });
  assert.match(r.stderr, new RegExp(`aparté las pruebas viejas \\(caza-${sinMedir}\\)`), r.stdout + r.stderr);
  // la del verificador queda: es la prueba de un hallazgo, que la repetición conserva
  assert.deepEqual(fs.readdirSync(probes).sort(), [...medidas.map((k) => `caza-${k}`), `${sinMedir}-1`].sort());
});

// T16 Salteo_CaminoCorto_Suspendido_SinFirma
// 🔴 Falla con: con el modo suspendido el portón del carril dice que el pase no corre, y `mark-adversarial-skipped
// --adhoc` igual anotaba la muestra y le pedía al dueño la firma del salteo (T-1610)
test('T16 Salteo_CaminoCorto_Suspendido_SinFirma (T-1610) — si el portón dice que no corre, no hay firma; con el pase lanzado, sí', () => {
  const home = tmp('adhoc-home-');
  const dir = repo();
  execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', 'https://example.invalid/org/tycon-harness.git'], { windowsHide: true });
  const archivo = path.join(dir, 'scripts', 'lib', 'plan-review.js');
  fs.writeFileSync(archivo, 'module.exports = 2;\n');
  const sid = 's-adhoc-1610';
  const state = conCarril(home, sid, archivo);
  // la suspensión de esta casa: la llave del dueño, hasta mañana y en este repo (suspension.js)
  const S = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'suspension.js'));
  const hoy = new Date();
  const manana = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() + 1);
  const hasta = `${manana.getFullYear()}-${String(manana.getMonth() + 1).padStart(2, '0')}-${String(manana.getDate()).padStart(2, '0')}`;
  const llave = S.rutaDeLaLlave(home);
  fs.mkdirSync(path.dirname(llave), { recursive: true });
  fs.writeFileSync(llave, JSON.stringify({ until: hasta, repos: ['tycon-harness'] }));
  const correr = (...a) => spawnSync(process.execPath, [MARKER, ...a], { cwd: dir, env: entornoDe(home, sid), encoding: 'utf8', input: '', windowsHide: true });
  const r = correr('mark-adversarial-skipped', '--adhoc', '--reason', 'el portón dice que no corre');
  const out = `${r.stdout}\n${r.stderr}`;
  assert.equal(r.status, 0, out);
  assert.doesNotMatch(out, /sign-adversarial-skip/, out);
  const o = JSON.parse(r.stdout);
  assert.equal(o.salteado, true);
  assert.equal(o.porton, true);
  assert.match(o.motivo, /modo suspendido/);
  // el salteo es el que el portón dejó en el carril, sin constancia firmada
  const pase = carrilDe(state, sid).pase;
  assert.equal(pase.salteado, true);
  assert.equal(pase.constancia, undefined);
  assert.match(pase.motivo, /modo suspendido/);
  // con un pase lanzado sobre este cambio, saltearlo es abandonarlo: eso lo firma una persona, aun suspendido
  assert.equal(correr('freeze-adversarial', '--adhoc').status, 0);
  const abandono = correr('mark-adversarial-skipped', '--adhoc', '--reason', 'una lente no puede correr');
  assert.equal(abandono.status, 2, abandono.stdout + abandono.stderr);
  assert.match(abandono.stderr, /sign-adversarial-skip/);
});

// T17 Carril_VariosRepos_PreguntarNoSaltea
// 🔴 Falla con: un carril de dos repos donde uno se saltea (suspendido) y el otro pregunta a la persona: el portón
// anotaba el salteo en el carril y el veredicto de arriba decía `skip`, así que el salteo pasaba sin firma (T-1610)
test('T17 Carril_VariosRepos_PreguntarNoSaltea (T-1610) — manda el que corre, después el que pregunta o espera', () => {
  const { veredictoDelCarril } = require(path.join(SCRIPTS, 'lib', 'pipeline-lane.js'));
  const salta = { repo: '/a', res: { run: false, decision: 'skip', reason: 'modo suspendido' } };
  const pregunta = { repo: '/b', res: { run: false, decision: 'ask', reason: 'se le pregunta a la persona' } };
  const espera = { repo: '/b', res: { run: false, decision: 'wait', reason: 'espera a la persona' } };
  const corre = { repo: '/c', res: { run: true, reason: 'corre' } };
  const conPregunta = veredictoDelCarril([salta, pregunta]);
  assert.equal(conPregunta.salteado, false);
  assert.equal(conPregunta.result.decision, 'ask');
  assert.equal(conPregunta.result.repo, '/b');
  assert.equal(veredictoDelCarril([salta, espera]).salteado, false);
  const conUnoQueCorre = veredictoDelCarril([salta, pregunta, corre]);
  assert.equal(conUnoQueCorre.salteado, false);
  assert.equal(conUnoQueCorre.result.run, true);
  const todos = veredictoDelCarril([salta, { repo: '/d', res: { run: false, reason: 'liviana' } }]);
  assert.equal(todos.salteado, true);
  assert.equal(todos.result.repo, '/a');
});

// 🔴 Falla con: el salteo del pase de un carril tomado por otra sesión se nombraba por la que lo lleva, no por la que
// lo abrió: la constancia del pase cambiaba de nombre en cada retomada (@story-10.34 T12)
test('Salteo_CaminoCortoTomado_SeNombraPorLaQueLoAbrio (@story-10.34)', () => {
  const home = tmp('adhoc-home-');
  const dir = repo();
  execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', 'https://example.invalid/org/tycon-harness.git'], { windowsHide: true });
  const archivo = path.join(dir, 'scripts', 'lib', 'plan-review.js');
  fs.writeFileSync(archivo, 'module.exports = 3;\n');
  const abrio = 'abrio1034-viejo';
  const lleva = 'lleva1034-nueva';
  const state = conCarril(home, abrio, archivo);
  // la toma: el carril pasa a la nueva, con la firma de la que lo abrió
  fs.writeFileSync(path.join(state, 'adhoc', `${lleva}.json`), JSON.stringify({ ...carrilDe(state, abrio), adoptedFrom: abrio, adoptedAt: new Date().toISOString() }));
  fs.unlinkSync(path.join(state, 'adhoc', `${abrio}.json`));
  // el portón del carril dice que el pase no corre (modo suspendido): el salteo queda anotado sin firma
  const S = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'suspension.js'));
  const hoy = new Date();
  const manana = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() + 1);
  const hasta = `${manana.getFullYear()}-${String(manana.getMonth() + 1).padStart(2, '0')}-${String(manana.getDate()).padStart(2, '0')}`;
  const llave = S.rutaDeLaLlave(home);
  fs.mkdirSync(path.dirname(llave), { recursive: true });
  fs.writeFileSync(llave, JSON.stringify({ until: hasta, repos: ['tycon-harness'] }));
  const r = spawnSync(process.execPath, [MARKER, 'mark-adversarial-skipped', '--adhoc', '--reason', 'el portón dice que no corre'], { cwd: dir, env: entornoDe(home, lleva), encoding: 'utf8', input: '', windowsHide: true });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const salteos = fs.readFileSync(path.join(state, 'gates.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((g) => g.name === 'adversarial-skip-adhoc');
  assert.deepEqual(salteos.map((g) => g.story), [`camino-corto-${abrio.slice(0, 8)}`]);
});
