'use strict';
// stop-cap.test.js — el tope de cierres seguidos de los frenos del cierre del turno cuando no pueden llevar su propia
// cuenta (scripts/lib/stop-cap.js), historia 8.159. Un freno del cierre que retiene porque no puede leer su estado (su
// contador, lo ya avisado, un repo que git no contesta) retendría en cada cierre y dejaría la sesión en un lazo.
// Todo en el laboratorio de la matriz de fallas: casa y carpeta del tope temporales.
// Correr: cd scripts/tests && HOME=$(mktemp -d) node --test stop-cap.test.js < /dev/null

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const HL = require('./lib/hook-failure-lab.js');
const { CASOS } = require('./lib/hook-failure-cases.js');

const P = (rel) => path.join(HL.ROOT, rel);
const STOP_DOD = P('skills/tycon-pipeline/scripts/on-stop-dod-gate.js');
const RETRO = P('scripts/hooks/retro-pending.js');
const UNPUSHED = P('scripts/hooks/unpushed-work-notice.js');
const SID = 's1';
const stop = (extra = {}) => JSON.stringify({ hook_event_name: 'Stop', session_id: SID, stop_hook_active: false, ...extra });
const MAX = 3;
// cada caso con su propia cuenta del tope, en su laboratorio: nunca la carpeta temporal compartida
function lab(t) {
  const L = HL.lab(t);
  process.env.TYCON_STOP_CAP_DIR = path.join(L.dir, "stop-cap");
  return L;
}
const CIERRES = 5;

// los seis caminos del cierre que retienen porque algo falla, cada uno armado con su caso de la matriz (que ya cierra una
// o dos veces) y con `cerrar` para volver a cerrar el mismo turno
const portón = (caso, evento = {}) => (L) => ({
  hechos: [].concat(CASOS['on-stop-dod-gate.js'][caso](L)),
  cerrar: (extra = {}) => L.correr(STOP_DOD, JSON.stringify({ session_id: SID, ...evento, ...extra })),
});
const retro = (caso) => (L) => {
  const dir = path.join(L.dir, 'no-es-repo');
  return {
    hechos: [].concat(CASOS['retro-pending.js'][caso](L)),
    cerrar: (extra = {}) => L.correr(RETRO, stop({ cwd: dir, ...extra }), { cwd: dir, extra: { TYCON_RETRO_ASK_PR: '0' } }),
  };
};
const unpushed = (caso) => (L) => ({
  hechos: [].concat(CASOS['unpushed-work-notice.js'][caso](L)),
  cerrar: (extra = {}) => L.correr(UNPUSHED, stop(extra)),
});
const CAMINOS = {
  'portón de la prueba en vivo, lista de corridas ilegible': portón('lista-de-corridas-ilegible-retiene'),
  'portón de la prueba en vivo, no pudo revisar las piezas': portón('no-pude-revisar-las-piezas-retiene', { cwd: 123 }),
  'portón de la prueba en vivo, contador ilegible': portón('contador-de-frenos-ilegible-retiene'),
  'retro-pending, contador de bloqueos ilegible': retro('contador-de-bloqueos-ilegible-frena-sin-tope'),
  'unpushed-work-notice, repo que git no contesta': unpushed('repo-no-escaneado-retiene'),
  'unpushed-work-notice, lo avisado no se guarda': unpushed('estado-de-avisados-no-anotable-retiene'),
};

/** Lo que hizo cada cierre seguido, del primero al quinto: `frena` (retuvo) o `pasa` (dejó cerrar). */
function cincoCierres(L, armar) {
  const { hechos, cerrar } = armar(L);
  const res = [...hechos];
  while (res.length < CIERRES) res.push(cerrar());
  return res.slice(0, CIERRES);
}

// 🔴 Falla con: un camino que retiene los cinco cierres seguidos (el lazo: la sesión no puede cerrar el turno).
test('StopCap_UnreadableState_HoldsAtMostThreeThenLetsClose @story-8.159 — sin poder leer su estado, retiene a lo sumo tres cierres seguidos y el siguiente deja cerrar, diciéndolo', (t) => {
  const medido = {};
  for (const [nombre, armar] of Object.entries(CAMINOS)) {
    const res = cincoCierres(lab(t), armar);
    medido[nombre] = res.map((r) => HL.resultado(r));
  }
  const lazos = [];
  for (const [nombre, seq] of Object.entries(medido)) {
    let seguidos = 0;
    let max = 0;
    for (const r of seq) { seguidos = r === 'frena' ? seguidos + 1 : 0; max = Math.max(max, seguidos); }
    if (max > MAX) lazos.push(`${nombre}: retuvo ${max} cierres seguidos (${seq.join(' ')})`);
  }
  assert.deepStrictEqual(lazos, [], `lo medido: ${JSON.stringify(medido)}`);
  // el que suelta por el tope lo dice
  for (const [nombre, armar] of Object.entries(CAMINOS)) {
    const res = cincoCierres(lab(t), armar);
    const i = res.findIndex((r, k) => k >= MAX && HL.resultado(r) === 'pasa' && res.slice(k - MAX, k).every((x) => HL.resultado(x) === 'frena'));
    if (i >= 0) assert.match(res[i].err + res[i].out, /cierres seguidos/, `${nombre}: dice por qué deja cerrar`);
  }
});

// los cuatro caminos que, sin el tope, retienen en cada cierre: sin la cuenta del tope, el cierre
// que ya viene de un freno del cierre (`stop_hook_active`) deja cerrar
const LAZOS = {
  'portón de la prueba en vivo, contador ilegible': { armar: (L) => CASOS['on-stop-dod-gate.js']['contador-de-frenos-ilegible-retiene'](L), args: (L, activo, extra) => [STOP_DOD, JSON.stringify({ session_id: SID, stop_hook_active: activo }), { extra }] },
  'retro-pending, contador de bloqueos ilegible': {
    armar: (L) => {
      const dir = path.join(L.dir, 'no-es-repo');
      fs.mkdirSync(dir, { recursive: true });
      // stable-data: el merge propio tiene que ser reciente para que el freno lo reclame; la hora no se compara
      fs.writeFileSync(path.join(L.estado, 'retro-pending.jsonl'), `${JSON.stringify({ ts: new Date().toISOString(), sessionId: SID, repoPath: dir, sha: 'a'.repeat(40), branch: 'main' })}\n`);
      fs.mkdirSync(path.join(L.estado, `retro-gate-${SID}.count`), { recursive: true });
    },
    args: (L, activo, extra) => {
      const dir = path.join(L.dir, 'no-es-repo');
      return [RETRO, stop({ cwd: dir, stop_hook_active: activo }), { cwd: dir, extra: { ...extra, TYCON_RETRO_ASK_PR: '0' } }];
    },
  },
  'unpushed-work-notice, repo que git no contesta': { armar: (L) => CASOS['unpushed-work-notice.js']['repo-no-escaneado-retiene'](L), args: (L, activo, extra) => [UNPUSHED, stop({ stop_hook_active: activo }), { extra }] },
  'unpushed-work-notice, lo avisado no se guarda': { armar: (L) => CASOS['unpushed-work-notice.js']['estado-de-avisados-no-anotable-retiene'](L), args: (L, activo, extra) => [UNPUSHED, stop({ stop_hook_active: activo }), { extra }] },
};

// 🔴 Falla con: sin poder anotar tampoco la cuenta del tope, el freno que retiene en cada cierre.
test('StopCap_CapDirUnwritable_LetsCloseWhenTheStopComesFromAHook @story-8.159 — sin la cuenta del tope, deja cerrar si el cierre ya viene de un freno del cierre', (t) => {
  for (const [nombre, c] of Object.entries(LAZOS)) {
    const L = lab(t);
    // la carpeta del tope es un archivo: no se puede anotar
    const noEsCarpeta = path.join(L.dir, 'tope-roto');
    fs.writeFileSync(noEsCarpeta, '');
    process.env.TYCON_STOP_CAP_DIR = noEsCarpeta;
    c.armar(L);
    const primero = L.correr(...c.args(L, false, { TYCON_STOP_CAP_DIR: noEsCarpeta }));
    const encadenado = L.correr(...c.args(L, true, { TYCON_STOP_CAP_DIR: noEsCarpeta }));
    assert.strictEqual(HL.resultado(primero), 'frena', `${nombre}: el primer cierre retiene`);
    assert.strictEqual(HL.resultado(encadenado), 'pasa', `${nombre}: un cierre que viene de un freno del cierre deja cerrar (${(encadenado.err || encadenado.out).replace(/\s+/g, ' ').slice(0, 200)})`);
  }
});

// 🔴 Falla con: el tope que toca lo que ya andaba: el contador legible de retro-pending y el aviso único de unpushed.
test('StopCap_NormalHolds_Untouched @story-8.159 — con su estado legible, cada freno retiene como siempre', (t) => {
  const L = lab(t);
  const dir = path.join(L.dir, 'no-es-repo');
  fs.mkdirSync(dir, { recursive: true });
  // stable-data: el merge propio tiene que ser reciente para que el freno lo reclame; la hora no se compara
  fs.writeFileSync(path.join(L.estado, 'retro-pending.jsonl'), `${JSON.stringify({ ts: new Date().toISOString(), sessionId: SID, repoPath: dir, sha: 'a'.repeat(40), branch: 'main' })}\n`);
  const r = [1, 2, 3, 4].map(() => HL.resultado(L.correr(RETRO, stop({ cwd: dir }), { cwd: dir, extra: { TYCON_RETRO_ASK_PR: '0' } })));
  assert.deepStrictEqual(r, ['frena', 'frena', 'frena', 'pasa'], 'retro-pending cuenta con su contador');
  assert.ok(!fs.existsSync(path.join(L.dir, 'stop-cap')) || fs.readdirSync(path.join(L.dir, 'stop-cap')).length === 0, 'con su contador legible no usa el tope');
  // unpushed-work-notice con trabajo sin subir: retiene una vez y después deja cerrar, como siempre
  const L2 = lab(t);
  const rp = L2.repo();
  const remoto = path.join(L2.dir, 'remoto.git');
  rp.git('init', '-q', '--bare', remoto);
  rp.git('remote', 'add', 'origin', remoto);
  rp.git('push', '-q', '-u', 'origin', 'main');
  fs.writeFileSync(path.join(rp.dir, 'b.txt'), 'b\n');
  rp.git('add', 'b.txt');
  rp.git('commit', '-q', '-m', 'sin subir');
  fs.writeFileSync(path.join(L2.estado, `unpushed-commits-${SID}.jsonl`), `${JSON.stringify({ kind: 'commit', repo: rp.dir, sha: rp.git('rev-parse', 'HEAD').stdout.trim() })}\n`);
  assert.deepStrictEqual([1, 2].map(() => HL.resultado(L2.correr(UNPUSHED, stop()))), ['frena', 'pasa'], 'unpushed avisa una vez por rama');
});

test('StopCap_Lib_CountsExpiresAndReleases @story-8.159 — la cuenta sube, vence a la media hora y se suelta', (t) => {
  const tope = require('../lib/stop-cap.js');
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'stop-cap-lib-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const env = { TYCON_STOP_CAP_DIR: dir };
  const AHORA = Date.parse('2026-11-21T12:00:00Z');
  const v = (ahora = AHORA) => tope.otraVuelta({ freno: 'f', sesion: 's', ahora, env });
  assert.deepStrictEqual([v().vuelta, v().vuelta, v().vuelta], [1, 2, 3]);
  assert.strictEqual(v().retener, false, 'el cuarto deja cerrar');
  assert.strictEqual(v().vuelta, 1, 'y la cuenta vuelve a empezar');
  assert.strictEqual(v(AHORA + 31 * 60 * 1000).vuelta, 1, 'una cuenta de hace más de media hora no se suma');
  v(); tope.soltar({ freno: 'f', sesion: 's', env });
  assert.strictEqual(v().vuelta, 1, 'soltar la pone en cero');
});

// 🔴 Falla con: el portón que no suelta la cuenta del tope cuando su contador vuelve a andar (una falla nueva, minutos
// después, se soltaría antes del tercer cierre).
test('StopCap_GateCounterWorksAgain_CountStartsOver @story-8.159 — con el contador sano de nuevo, la próxima falla vuelve a retener tres cierres', (t) => {
  const L = lab(t);
  CASOS['on-stop-dod-gate.js']['contador-de-frenos-ilegible-retiene'](L);   // dos cierres retenidos sin contador
  const contador = path.join(L.estado, 'lost-run-stop', `${SID}.json`);
  fs.rmSync(contador, { recursive: true, force: true });
  const cerrar = () => L.correr(STOP_DOD, JSON.stringify({ session_id: SID }));
  cerrar();                                                                   // con el contador sano
  fs.rmSync(contador, { recursive: true, force: true });
  fs.mkdirSync(contador, { recursive: true });                                // vuelve a fallar
  const r = [1, 2, 3, 4].map(() => HL.resultado(cerrar()));
  assert.deepStrictEqual(r, ['frena', 'frena', 'frena', 'pasa'], 'la cuenta empezó de cero');
});
