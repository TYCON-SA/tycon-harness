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
 *   T2  `mark-adversarial-skipped` en un camino corto da el salteo que firma el dueño, no «no hay corrida»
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
const { execFileSync, spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const MARKER = path.join(SCRIPTS, 'marker.js');
const { juntarRepeticion, LENTES_DEL_PASE } = require(path.join(SCRIPTS, 'lib', 'adversarial-verdict.js'));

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
test('T1 Juntar_CaminoCorto_MismaHuella (T-753) — sin sellos, la misma huella del carril junta; otra o ninguna, no', () => {
  const k = 'false-positive-edge';
  const run = carpetaDelPase(LENTES_DEL_PASE);
  const opciones = { resultado: path.join(run, 'step-05b-adversarial.json'), repo: run, desde: 0 };
  const parte = (huella) => ({ lentes: [medida(run, k)], solo_lentes: [k], base_del_pase: BASE, confirmed: [], hallazgos: 0, hallazgos_sin_veredicto: 0, ...(huella ? { huella_del_carril: huella } : {}) });
  const r = juntarRepeticion(paseDelCarril(run, [k]), parte(HUELLA), opciones);
  assert.ok(!r.error, r.error);
  assert.equal(r.obj.medido, true);
  assert.deepEqual(r.obj.lentes_sin_medir, []);
  // otro cambio entre el pase y la repetición: no junta
  const otra = 'd'.repeat(64);
  assert.ok(juntarRepeticion(paseDelCarril(run, [k]), parte(otra), opciones).error, 'otra huella del carril no junta');
  // sin sellos y sin huella no hay con qué saber que es el mismo cambio
  assert.ok(juntarRepeticion(paseDelCarril(run, [k], null), parte(null), opciones).error, 'sin sellos ni huella no junta');
  // una huella incompleta (git no contestó al medir) no sirve
  assert.ok(juntarRepeticion(paseDelCarril(run, [k], `incompleta:${HUELLA}`), parte(`incompleta:${HUELLA}`), opciones).error, 'huella incompleta no junta');
});

// ── T2: el salteo firmable del pase en un camino corto ─────────────────────────────────────────────────────────────

function repo() {
  const dir = tmp('adhoc-repo-');
  const git = (...a) => execFileSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-C', dir, ...a], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    env: { ...process.env, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_DATE: '2026-01-01T10:00:00', GIT_COMMITTER_DATE: '2026-01-01T10:00:00' },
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
  const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: sid, TYCON_HOME: '', TYCON_LANE_LLM: '0', GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1' };
  for (const k of ['NODE_TEST_CONTEXT', 'TYCON_SESSION_ID', 'CODEX_SESSION_ID', 'TYCON_STATE_DIR']) delete env[k];
  const r = spawnSync(process.execPath, [MARKER, 'mark-adversarial-skipped', '--adhoc', '--reason', 'una lente no puede correr: el freno de escrituras frena su laboratorio'],
    { cwd: dir, env, encoding: 'utf8', input: '', windowsHide: true });
  const out = `${r.stdout}\n${r.stderr}`;
  assert.doesNotMatch(out, /no hay corrida del pipeline/, out);
  assert.match(out, /sign-adversarial-skip/, out);
  // la constancia es de este cambio: la ejecución lleva la huella del carril, y un cambio de código pide otra firma
  assert.match(out, /ejecución [^\n]*·[0-9a-f]{16}/, out);
});
