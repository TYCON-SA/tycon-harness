#!/usr/bin/env node
'use strict';
// review-round-holes.test.js — tres agujeros de la cuenta de vueltas de revisores que le costaron firmas al dueño.
//
//   T-752  una vuelta que un control frena antes de lanzar sus revisores (sin set, sin contexto, sin copia congelada) no
//          cuenta como servida: arreglado lo que frenó, la misma vuelta sale sin otra firma
//   T-784  pasado el tope, con la última vuelta extra firmada y lanzada entera, traer main con una mezcla limpia pide la
//          vuelta de main (sin firma), no otra vuelta extra
//   T-788  la foto de una vuelta tiene la hora de su sello (lo que leyeron los revisores), no la del disco al lanzar el
//          último revisor: lo cambiado entre servirla y lanzarla entra en el delta de la vuelta siguiente
//
// Todo corre con una HOME de laboratorio y repos temporales; nada toca la casa real. Las horas salen del reloj de los
// archivos y del sello, nunca de leer el reloj en la prueba.
//
// Correr: node --test skills/tycon-pipeline/scripts/tests/review-round-holes.test.js < /dev/null

const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const RAIZ = path.join(SCRIPTS, '..', '..', '..');

const tmpDirs = [];
function tmp(prefix) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  tmpDirs.push(d);
  return d;
}
// las copias congeladas son de sólo lectura: se devuelve el permiso antes de borrar
after(() => {
  for (const d of tmpDirs) {
    try { execFileSync('chmod', ['-R', 'u+w', d], { windowsHide: true }); } catch { /* ya no está */ }
    fs.rmSync(d, { recursive: true, force: true });
  }
});

const FECHA = '2026-01-01T10:00:00';
function repoDeJuguete(nombre, archivos) {
  const repo = path.join(tmp(`rrh-${nombre}-`), nombre);
  fs.mkdirSync(repo, { recursive: true });
  const git = (...a) => execFileSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-C', repo, ...a], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    env: { ...process.env, GIT_AUTHOR_DATE: FECHA, GIT_COMMITTER_DATE: FECHA, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1' },
  }).trim();
  git('init', '-q', '-b', 'feat/x');
  git('config', 'user.email', 't@t');
  git('config', 'user.name', 't');
  for (const [rel, txt] of Object.entries(archivos)) {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), txt);
  }
  git('add', '.');
  git('commit', '-qm', 'inicio');
  return { repo, git };
}

const CINCO = 'const uno = 1;\nconst dos = 2;\nconst tres = 3;\nconst cuatro = 4;\nmodule.exports = uno;\n';

// La corrida de juguete: la historia en un repo, el código en otro, una HOME propia, el tope de vueltas `tope`.
function corrida(sid, { tope = 3 } = {}) {
  const base = tmp('rrh-corrida-');
  const home = path.join(base, 'home');
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.symlinkSync(RAIZ, path.join(home, '.claude', 'agent-skills'));
  fs.symlinkSync(RAIZ, path.join(home, '.claude', 'tycon-harness'));
  const historias = repoDeJuguete('historias', {
    'specs/story-9.9-sello.md': ['---', 'story: "9.9"', 'title: "sello"', 'status: ready-for-dev', 'files_to_modify:', '  - src/a.js', '---',
      '# Story 9.9', '', '## Acceptance Criteria', '', '1. **Given** algo, **Then** resultado.', '', '### Tests', '',
      '| ID | Test | AC | Nivel | Escenario | Esperado |', '|---|---|---|---|---|---|', '| T1 | `a.caso1` | 1 | unit | x | y |', '',
      '## Tasks / Subtasks', '', '- [ ] Task 1: hacerlo (AC: 1)', '', '## Change Log', '', '- hoy: escrita', ''].join('\n'),
    'tasks/todo.md': '- nada\n',
  });
  const codigo = repoDeJuguete('codigo', {
    'src/a.js': CINCO, 'src/b.js': 'module.exports = 2;\n', 'test/a.test.js': "require('../src/a.js');\n", '.tycon/advisors.yaml': `review:\n  max_rounds: ${tope}\n`,
  });
  codigo.git('branch', 'main');
  const story = path.join(historias.repo, 'specs', 'story-9.9-sello.md');
  const env = {
    ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: sid, TYCON_LANE_LLM: '0', TYCON_HOME: '',
    TYCON_TIME_TRACKING: 'none', TYCON_MUTATION_CHECK: 'off', GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1',
  };
  for (const k of ['NODE_TEST_CONTEXT', 'TYCON_SESSION_ID', 'CODEX_SESSION_ID', 'TYCON_STATE_DIR', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[k];
  const correr = (script, args) => spawnSync(process.execPath, [path.join(SCRIPTS, script), ...args], { encoding: 'utf8', env, input: '', cwd: codigo.repo, windowsHide: true });
  // lo mismo desde otra sesión (la que adopta la ejecución, o la relanzada con otro id)
  const correrComo = (otra, script, args) => spawnSync(process.execPath, [path.join(SCRIPTS, script), ...args], { encoding: 'utf8', env: { ...env, CLAUDE_CODE_SESSION_ID: otra }, input: '', cwd: codigo.repo, windowsHide: true });
  const estado = () => [path.join(home, '.tycon', 'state'), path.join(home, '.claude', '.tycon-pipeline')].find((d) => fs.existsSync(path.join(d, 'active')));
  const marcador = () => JSON.parse(fs.readFileSync(path.join(estado(), 'active', `${sid}.json`), 'utf8'));
  const r = correr('pipeline.js', ['start', '--story', story, '--repo', codigo.repo, '--brief']);
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  const vuelta = (iter, extra = []) => {
    const v = correr('pipeline.js', [iter > 1 ? 'smart-reloop' : 'advisors', '--story', story, '--repo', codigo.repo, '--files', path.join(codigo.repo, 'src', 'a.js'), '--iter', String(iter), ...extra]);
    return { r: v, json: (() => { try { return JSON.parse(v.stdout); } catch { return {}; } })() };
  };
  const gates = () => {
    let txt = '';
    try { txt = fs.readFileSync(path.join(estado(), 'gates.log'), 'utf8'); } catch { return []; }
    return txt.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return {}; } });
  };
  return { home, historias, codigo, story, sid, correr, correrComo, estado, marcador, vuelta, gates };
}
const salida = (r) => `${r.stdout}\n${r.stderr}`;

// La hora del sello de la vuelta `n` (lo que leyeron sus revisores), del registro de vueltas congeladas de la sesión.
function horaDelSello(C, n) {
  const f = path.join(C.estado(), 'frozen', C.sid, 'vueltas.jsonl');
  const v = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((x) => x.etiqueta === `rev-iter${n}`).pop();
  assert.ok(v && v.ts, `la vuelta ${n} tiene su sello`);
  return Date.parse(v.ts);
}

// Los revisores de una vuelta, lanzados: el renglón que escribe el gancho de cada lanzamiento, a la hora `ms`
function lanzarLaVuelta(C, json, ms) {
  const nombres = json.rerun || json.all || [];
  assert.ok(nombres.length, 'la vuelta trae revisores');
  const reg = path.join(C.estado(), 'advisor-runs', `${C.sid}.jsonl`);
  fs.mkdirSync(path.dirname(reg), { recursive: true });
  for (const a of nombres) fs.appendFileSync(reg, `${JSON.stringify({ ts: new Date(ms).toISOString(), advisor: a })}\n`);
}

// La firma del dueño para la vuelta extra `iter`, como la anota la ventana
function firmarVueltaExtra(C, iter) {
  fs.appendFileSync(path.join(C.estado(), 'gates.log'), `${JSON.stringify({ ts: new Date(horaDelSello(C, 1)).toISOString(), name: 'extra-round', status: 'ok', story: '9.9', iter, quien: 'dueño', via: 'ventana' })}\n`);
}

// Un archivo editado (la hora es la de su reloj de archivo), y la edición anotada en el marcador, como la anota el gancho.
// Devuelve esa hora.
function editar(C, rel, txt) {
  const f = path.join(C.codigo.repo, rel);
  fs.writeFileSync(f, txt);
  const ms = Math.ceil(fs.statSync(f).mtimeMs);
  const m = C.marcador();
  const fileEvents = [...(m.fileEvents || []), { path: f, ts: new Date(ms).toISOString() }];
  const filesTouchedAt = { ...(m.filesTouchedAt || {}), [f]: { ts: ms } };
  const filesTouched = [...new Set([...(m.filesTouched || []), f])];
  const s = C.correr('marker.js', ['set', JSON.stringify({ storyId: m.storyId, fileEvents, filesTouchedAt, filesTouched })]);
  assert.strictEqual(s.status, 0, salida(s));
  return ms;
}

// Un gancho pre-commit en el repo del código que frena mientras exista `prohibido.txt` (como un control del commit)
function ganchoQueFrena(C) {
  const hooks = path.join(C.codigo.repo, '.git', 'hooks');
  fs.mkdirSync(hooks, { recursive: true });
  fs.writeFileSync(path.join(hooks, 'pre-commit'),
    '#!/bin/sh\nif git diff --cached --name-only | grep -q prohibido; then echo "control del commit: prohibido.txt" >&2; exit 1; fi\nexit 0\n', { mode: 0o755 });
}

// Las vueltas 1 (lanzada entera, con foto) y, si `hasta` es 2, la 2 (extra firmada, lanzada entera, con foto), con tope 1.
// `sinFoto2`: la foto automática de la vuelta 2 no se guardó (el gancho que la toma al lanzar el último revisor no pudo);
// queda la foto que pipeline.js toma al sellarla
function vueltasHechas(sid, hasta, { sinFoto2 = false } = {}) {
  const C = corrida(sid, { tope: 1 });
  const a = path.join(C.codigo.repo, 'src', 'a.js');
  assert.strictEqual(C.correr('marker.js', ['append-file', a]).status, 0);
  fs.writeFileSync(a, CINCO.replace('const uno = 1;', 'const uno = 10;'));
  C.codigo.git('commit', '-qam', 'la corrida');
  const v1 = C.vuelta(1);
  assert.strictEqual(v1.r.status, 0, salida(v1.r));
  lanzarLaVuelta(C, v1.json, horaDelSello(C, 1) + 1);
  assert.strictEqual(C.correr('marker.js', ['snapshot-iter', '1']).status, 0);
  if (hasta < 2) return C;
  // un arreglo propio después de la vuelta 1 y, pasado el tope de 1, la vuelta 2 firmada por el dueño
  const arreglo = editar(C, 'src/a.js', CINCO.replace('const uno = 1;', 'const uno = 11;'));
  C.codigo.git('commit', '-qam', 'el arreglo');
  firmarVueltaExtra(C, 2);
  const v2 = C.vuelta(2);
  assert.strictEqual(v2.r.status, 0, salida(v2.r));
  lanzarLaVuelta(C, v2.json, Math.max(horaDelSello(C, 2), arreglo) + 1);
  if (!sinFoto2) assert.strictEqual(C.correr('marker.js', ['snapshot-iter', '2']).status, 0);
  return C;
}

// 🔴 Falla con: la vuelta 2 firmada se anotaba como servida antes de que el control del commit la frenara; arreglado lo
// que frenó, el pedido de la misma vuelta contaba como la 3 y pedía otra firma del dueño (T-752)
test('T1 VueltaFrenadaAntesDeLanzar_NoGastaLaFirma (T-752) — un control que frena antes de lanzar no deja la vuelta como servida', () => {
  const C = vueltasHechas('s-rrh-752', 1);
  editar(C, 'src/a.js', CINCO.replace('const uno = 1;', 'const uno = 11;'));
  firmarVueltaExtra(C, 2);
  ganchoQueFrena(C);
  fs.writeFileSync(path.join(C.codigo.repo, 'prohibido.txt'), 'x\n');
  const frenada = C.vuelta(2);
  assert.strictEqual(frenada.r.status, 2, salida(frenada.r));
  assert.match(salida(frenada.r), /no se lanza/, salida(frenada.r));
  assert.ok(!C.gates().some((g) => g.name === 'review-served' && g.iter === 2), 'la vuelta frenada antes de lanzar no queda como servida');
  // el arreglo de lo que frenó (otra edición, como la del lint) y la misma vuelta otra vez: sale, con la misma firma
  fs.rmSync(path.join(C.codigo.repo, 'prohibido.txt'));
  editar(C, 'src/b.js', 'module.exports = 3;\n');
  const otraVez = C.vuelta(2);
  assert.strictEqual(otraVez.r.status, 0, salida(otraVez.r));
  assert.doesNotMatch(salida(otraVez.r), /vuelta 3/, salida(otraVez.r));
  assert.ok((otraVez.json.rerun || []).length > 0, 'la vuelta extra trae revisores');
  assert.deepStrictEqual(C.gates().filter((g) => g.name === 'review-served').map((g) => g.iter), [1, 2]);
});

// 🔴 Falla con: con la última vuelta extra firmada y lanzada entera, una mezcla limpia de main pedía otra vuelta extra
// con firma, en vez de la vuelta de main (T-784)
function vueltaDeMainDespuesDeLaExtra(sid, opciones) {
  const C = vueltasHechas(sid, 2, opciones);
  const g = C.codigo.git;
  g('checkout', '-q', 'main');
  fs.writeFileSync(path.join(C.codigo.repo, 'src', 'a.js'), CINCO.replace('const cuatro = 4;', 'const cuatro = 40;'));
  g('commit', '-qam', 'otro pedido');
  g('checkout', '-q', 'feat/x');
  g('merge', '-q', '--no-edit', 'main');
  const r = C.correr('marker.js', ['complete-step', 'prepare-commit', '--out-of-order']);
  assert.strictEqual(r.status, 2, salida(r));
  assert.match(salida(r), /vuelta de main/, salida(r));
  assert.doesNotMatch(salida(r), /--extra-round/, salida(r));
  const v3 = C.vuelta(3);
  assert.strictEqual(v3.r.status, 0, salida(v3.r));
  assert.strictEqual(v3.json.mode, 'main-merge-round', salida(v3.r));
  assert.ok(!C.gates().some((x) => x.name === 'extra-round' && x.iter === 3), 'la vuelta de main no pide firma');
}
test('T2 VueltaDeMain_DespuesDeUnaVueltaExtra_SinFirma (T-784) — pasado el tope con la extra lanzada, la mezcla limpia pide la vuelta de main', () => {
  vueltaDeMainDespuesDeLaExtra('s-rrh-784');
});

// 🔴 Falla con: la vuelta extra lanzada entera, sin la foto automática (el gancho no la pudo tomar) pero con la foto de
// su sello: no contaba como vista entera, y la mezcla limpia de main pedía la vuelta extra con firma (T-784)
test('T2b VueltaDeMain_SinLaFotoAutomatica_ConLaDelSello (T-784) — la vuelta lanzada entera cuenta como vista con la foto de su sello', () => {
  vueltaDeMainDespuesDeLaExtra('s-rrh-784b', { sinFoto2: true });
});

// 🔴 Falla con: en un clon sin origin/main (sólo sigue su propia rama) y con la rama main local atrasada, la mezcla limpia
// traída con `git pull origin main` no se reconocía como de main: el punto en común con la main local no cambiaba, y la
// mezcla contaba como cambio propio con firma (T-784, visto en otra máquina)
test('T2c VueltaDeMain_ClonSinOriginMain_MainLocalAtrasada (T-784) — la mezcla traída de origin se reconoce aunque la main local esté atrasada', () => {
  const C = vueltasHechas('s-rrh-784c', 2);
  const g = C.codigo.git;
  const bare = path.join(tmp('rrh-origen-'), 'origen.git');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare], { windowsHide: true });
  g('remote', 'add', 'origin', bare);
  g('push', '-q', 'origin', 'main');
  // el clon sigue sólo su rama: `origin/main` no existe, y la main local queda donde estaba
  g('config', 'remote.origin.fetch', '+refs/heads/feat/x:refs/remotes/origin/feat/x');
  try { g('update-ref', '-d', 'refs/remotes/origin/main'); } catch { /* no estaba */ }
  // otro pedido entra a main en el remoto
  const otro = path.join(tmp('rrh-otro-'), 'otro');
  execFileSync('git', ['clone', '-q', '-b', 'main', bare, otro], { windowsHide: true });
  const go = (...a) => execFileSync('git', ['-c', 'maintenance.auto=false', '-C', otro, ...a], { windowsHide: true, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_DATE: FECHA, GIT_COMMITTER_DATE: FECHA, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
  fs.writeFileSync(path.join(otro, 'src', 'a.js'), CINCO.replace('const cuatro = 4;', 'const cuatro = 40;'));
  go('commit', '-qam', 'otro pedido');
  go('push', '-q', 'origin', 'main');
  g('pull', '-q', '--no-edit', '--no-rebase', 'origin', 'main');
  const r = C.correr('marker.js', ['complete-step', 'prepare-commit', '--out-of-order']);
  assert.strictEqual(r.status, 2, salida(r));
  assert.match(salida(r), /vuelta de main/, salida(r));
  assert.doesNotMatch(salida(r), /--extra-round/, salida(r));
});

// 🔴 Falla con: con origin/main en el clon, una main local con commits propios mezclados movía el punto en común con main,
// y esos commits pasaban por «de main» sin revisores; lo mismo una main traída de otro clon (revisión del arreglo de T-784)
test('T2e PuntoComunConMain_ConOriginMain_LaLocalNoCuenta (T-784) — sólo origin/main y la main de origin del último pull', () => {
  const ft = require(path.join(SCRIPTS, 'lib', 'frozen-tree.js'));
  const r = repoDeJuguete('codigo', { 'src/a.js': CINCO });
  r.git('branch', 'main');
  const bare = path.join(tmp('rrh-origen-'), 'origen.git');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare], { windowsHide: true });
  r.git('remote', 'add', 'origin', bare);
  r.git('push', '-q', 'origin', 'main');
  r.git('fetch', '-q', 'origin');
  const antes = ft.puntoComunConMain(r.repo).sha;
  // un commit propio en la rama, mezclado a la main local: no es de main
  fs.writeFileSync(path.join(r.repo, 'src', 'a.js'), CINCO.replace('const uno = 1;', 'const uno = 10;'));
  r.git('commit', '-qam', 'propio');
  r.git('checkout', '-q', 'main');
  r.git('merge', '-q', '--ff-only', 'feat/x');
  r.git('checkout', '-q', 'feat/x');
  assert.strictEqual(ft.puntoComunConMain(r.repo).sha, antes, 'la main local con commits propios no mueve el punto en común');
  // la main de otro clon, traída con un pull, tampoco
  const otro = path.join(tmp('rrh-otro-'), 'otro');
  execFileSync('git', ['clone', '-q', '-b', 'feat/x', r.repo, otro], { windowsHide: true });
  const go = (...a) => execFileSync('git', ['-c', 'maintenance.auto=false', '-C', otro, ...a], { windowsHide: true, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_DATE: FECHA, GIT_COMMITTER_DATE: FECHA, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
  go('checkout', '-q', '-b', 'main');
  fs.writeFileSync(path.join(otro, 'src', 'b.js'), 'module.exports = 9;\n');
  go('add', '.');
  go('commit', '-qm', 'propio del otro clon');
  r.git('fetch', '-q', otro, 'main');
  assert.strictEqual(ft.puntoComunConMain(r.repo).sha, antes, 'la main de otro clon no mueve el punto en común');
});

// 🔴 Falla con: dos vueltas extra seguidas, firmadas y lanzadas enteras, sin la foto automática de ninguna de las dos:
// traer main limpio pedía otra vuelta firmada (T-784, el segundo caso)
test('T2d VueltaDeMain_DosExtrasSinFotoAutomatica (T-784) — con las dos vueltas extra lanzadas enteras, la mezcla limpia pide la vuelta de main', () => {
  const C = vueltasHechas('s-rrh-784d', 2, { sinFoto2: true });
  const arreglo = editar(C, 'src/a.js', CINCO.replace('const uno = 1;', 'const uno = 12;'));
  C.codigo.git('commit', '-qam', 'otro arreglo');
  firmarVueltaExtra(C, 3);
  const nota = C.correr('marker.js', ['rethink', '--iter', '3', '--repo', C.codigo.repo, '--story', C.story,
    '--repeated', 'Volvió el mismo hallazgo de cobertura en las dos vueltas, siempre sobre el mismo archivo',
    '--change', 'Cambia el enfoque: el cálculo pasa a una función pura y deja de leer el estado de la sesión']);
  assert.strictEqual(nota.status, 0, salida(nota));
  const v3 = C.vuelta(3);
  assert.strictEqual(v3.r.status, 0, salida(v3.r));
  lanzarLaVuelta(C, v3.json, Math.max(horaDelSello(C, 3), arreglo) + 1);
  const g = C.codigo.git;
  g('checkout', '-q', 'main');
  fs.writeFileSync(path.join(C.codigo.repo, 'src', 'a.js'), CINCO.replace('const cuatro = 4;', 'const cuatro = 40;'));
  g('commit', '-qam', 'otro pedido');
  g('checkout', '-q', 'feat/x');
  g('merge', '-q', '--no-edit', 'main');
  const r = C.correr('marker.js', ['complete-step', 'prepare-commit', '--out-of-order']);
  assert.strictEqual(r.status, 2, salida(r));
  assert.match(salida(r), /vuelta de main/, salida(r));
  assert.doesNotMatch(salida(r), /--extra-round/, salida(r));
  const v4 = C.vuelta(4);
  assert.strictEqual(v4.r.status, 0, salida(v4.r));
  assert.strictEqual(v4.json.mode, 'main-merge-round', salida(v4.r));
});

// Pasado el tope, con la vuelta extra lanzada entera, un cambio que sólo toca una prueba: «Preparar» no pide otra vuelta y
// el re-loop la cierra sola, sin firma
function soloUnaPruebaDespuesDeLaExtra(sid, opciones) {
  const C = vueltasHechas(sid, 2, opciones);
  editar(C, 'test/a.test.js', "require('../src/a.js');\n// no depende de la carpeta de las guías\n");
  C.codigo.git('commit', '-qam', 'la prueba');
  const r = C.correr('marker.js', ['complete-step', 'prepare-commit', '--out-of-order']);
  assert.doesNotMatch(salida(r), /lo que se guarda no es lo revisado|--extra-round/, salida(r));
  const v3 = C.vuelta(3);
  assert.strictEqual(v3.r.status, 0, salida(v3.r));
  assert.doesNotMatch(salida(v3.r), /--extra-round/, salida(v3.r));
  assert.deepStrictEqual(v3.json.rerun || [], [], salida(v3.r));
  assert.ok(!C.gates().some((x) => x.name === 'extra-round' && x.iter === 3), 'una vuelta sin código no pide firma');
}
test('T4 SoloUnaPrueba_PasadoElTope_SeCierraSola (T-790) — con la foto automática de la vuelta extra', () => {
  soloUnaPruebaDespuesDeLaExtra('s-rrh-790');
});
// 🔴 Falla con: pasado el tope, un cambio que sólo tocaba una prueba pedía la vuelta extra con firma, aunque la guía dice
// que una vuelta sin código se cierra sola; la vuelta extra anterior se había lanzado entera pero sin la foto automática
// (T-790, el mismo hueco que T-784)
test('T4b SoloUnaPrueba_SinLaFotoAutomatica_SeCierraSola (T-790) — la vuelta extra cuenta como vista con la foto de su sello', () => {
  soloUnaPruebaDespuesDeLaExtra('s-rrh-790b', { sinFoto2: true });
});

// 🔴 Falla con: pedir el set de una vuelta otra vez antes de lanzar sus revisores, con un archivo cambiado en el medio,
// la anotaba como una vuelta nueva: con una sola vuelta lanzada, la cuenta llegaba al tope (T-775)
test('T5 PedirElSetDosVecesSinLanzar_NoSumaVuelta (T-775) — la vuelta cuenta cuando lanza revisores, no cuando se pide', () => {
  const C = corrida('s-rrh-775');
  const a = path.join(C.codigo.repo, 'src', 'a.js');
  assert.strictEqual(C.correr('marker.js', ['append-file', a]).status, 0);
  const pedida = C.vuelta(1);
  assert.strictEqual(pedida.r.status, 0, salida(pedida.r));
  // antes de lanzar, un retoque, y el set otra vez
  editar(C, 'src/a.js', CINCO.replace('const uno = 1;', 'const uno = 10;'));
  const otraVez = C.vuelta(1);
  assert.strictEqual(otraVez.r.status, 0, salida(otraVez.r));
  // la misma vuelta pedida otra vez puede quedar anotada dos veces: lo que cuenta es que no aparece la 2
  assert.deepStrictEqual([...new Set(C.gates().filter((g) => g.name === 'review-served').map((g) => g.iter))], [1], 'pedir el set sin lanzarlo no suma');
});

// La vuelta 1 lanzada entera en la sesión de la corrida; después otra sesión la toma (`adopt-session`)
function vueltaLanzadaYAdoptada(sid, nueva) {
  const C = corrida(sid);
  const a = path.join(C.codigo.repo, 'src', 'a.js');
  assert.strictEqual(C.correr('marker.js', ['append-file', a]).status, 0);
  const v1 = C.vuelta(1);
  assert.strictEqual(v1.r.status, 0, salida(v1.r));
  lanzarLaVuelta(C, v1.json, horaDelSello(C, 1) + 1);
  return { C, v1 };
}

// 🔴 Falla con: después de `adopt-session`, check-count leía sólo el registro de revisores de la sesión nueva y fallaba
// cerrado; la única salida era --trust-ran con firma de la persona, aunque la ronda estaba registrada entera (T-781)
test('T6 AdoptSession_CheckCountVeLaRonda (T-781) — la sesión que adopta la ejecución cuenta los revisores ya lanzados', () => {
  const { C, v1 } = vueltaLanzadaYAdoptada('s-rrh-781');
  const nueva = 's-rrh-781-nueva';
  const ad = C.correrComo(nueva, 'marker.js', ['adopt-session', C.sid]);
  assert.strictEqual(ad.status, 0, salida(ad));
  const cc = C.correrComo(nueva, 'pipeline.js', ['check-count', '--story', C.story, '--repo', C.codigo.repo, '--ran', ...(v1.json.all || v1.json.rerun)]);
  assert.strictEqual(cc.status, 0, salida(cc));
});

// 🔴 Falla con: la sesión relanzada vuelve con otro id; check-count miraba sólo el registro del id nuevo y la vuelta
// corrida con el viejo pedía la firma de --trust-ran (T-783). El marcador lleva las sesiones que pasaron por la ejecución
test('T7 SesionRelanzada_CheckCountSigueLaCadena (T-783) — la vuelta lanzada con el id anterior de la ejecución cuenta', () => {
  const { C, v1 } = vueltaLanzadaYAdoptada('s-rrh-783');
  const nueva = 's-rrh-783-relanzada';
  // la relanzada retoma el mismo marcador con su id nuevo, y la lista de sesiones de la ejecución trae el anterior
  const m = C.marcador();
  const dir = path.join(C.estado(), 'active');
  fs.writeFileSync(path.join(dir, `${nueva}.json`), JSON.stringify({ ...m, sessionId: nueva, sesiones: [...(m.sesiones || []), { id: C.sid }, { id: nueva }] }));
  fs.rmSync(path.join(dir, `${C.sid}.json`));
  const cc = C.correrComo(nueva, 'pipeline.js', ['check-count', '--story', C.story, '--repo', C.codigo.repo, '--ran', ...(v1.json.all || v1.json.rerun)]);
  assert.strictEqual(cc.status, 0, salida(cc));
});

// 🔴 Falla con: en un clon compartido, la foto de lo revisado tomaba un archivo sin seguir de otra sesión; cuando esa
// sesión se lo llevó, «Preparar» lo contaba como cambio posterior a la revisión y no dejaba cerrar (T-782)
test('T8 FotoDeLoRevisado_SinLosSueltosDeOtraSesion (T-782) — un archivo sin seguir que no es de la ejecución no frena «Preparar»', () => {
  const C = corrida('s-rrh-782');
  const a = path.join(C.codigo.repo, 'src', 'a.js');
  assert.strictEqual(C.correr('marker.js', ['append-file', a]).status, 0);
  fs.writeFileSync(a, CINCO.replace('const uno = 1;', 'const uno = 10;'));
  C.codigo.git('commit', '-qam', 'la corrida');
  // la salida de humo de otra sesión, sin seguir, en el mismo clon
  fs.mkdirSync(path.join(C.codigo.repo, 'qa'), { recursive: true });
  fs.writeFileSync(path.join(C.codigo.repo, 'qa', 'humo-de-otra.log'), 'salida de la prueba de humo de otra historia\n');
  fs.writeFileSync(path.join(C.codigo.repo, 'qa', '9.9-evidencia.json'), '{"criterio":1,"paso":true}\n');
  fs.writeFileSync(path.join(C.codigo.repo, 'qa', '9.9-salida.md'), '# salida de la prueba en vivo de otra historia\n');
  const v1 = C.vuelta(1);
  assert.strictEqual(v1.r.status, 0, salida(v1.r));
  lanzarLaVuelta(C, v1.json, horaDelSello(C, 1) + 1);
  assert.strictEqual(C.correr('marker.js', ['snapshot-iter', '1']).status, 0);
  // la otra sesión se lleva su salida a su rama
  fs.rmSync(path.join(C.codigo.repo, 'qa', 'humo-de-otra.log'));
  // y otra historia cierra y borra su evidencia sin seguir (el segundo caso: un .json y un .md de su carpeta qa)
  for (const f of ['9.9-evidencia.json', '9.9-salida.md']) fs.rmSync(path.join(C.codigo.repo, 'qa', f));
  const r = C.correr('marker.js', ['complete-step', 'prepare-commit', '--out-of-order']);
  assert.doesNotMatch(salida(r), /lo que se guarda no es lo revisado/, salida(r));
});

// 🔴 Falla con: la foto de la vuelta se fechaba al lanzar el último revisor, sobre el disco de ese momento; lo mezclado
// entre servir la vuelta y lanzar sus revisores quedaba adentro de la foto y la vuelta siguiente salía con el delta
// vacío (T-788)
test('T3 FotoDeLaVuelta_ConLaHoraDelSello (T-788) — lo cambiado entre servir la vuelta y lanzarla entra en el delta siguiente', () => {
  const C = corrida('s-rrh-788');
  const a = path.join(C.codigo.repo, 'src', 'a.js');
  assert.strictEqual(C.correr('marker.js', ['append-file', a]).status, 0);
  const v1 = C.vuelta(1);
  assert.strictEqual(v1.r.status, 0, salida(v1.r));
  const sello = horaDelSello(C, 1);
  // la mezcla llega después de servir la vuelta y antes de lanzar sus revisores (que leen la copia congelada)
  const mezcla = editar(C, 'src/a.js', CINCO.replace('const cuatro = 4;', 'const cuatro = 40;'));
  assert.ok(mezcla > sello, 'la mezcla es posterior al sello');
  lanzarLaVuelta(C, v1.json, mezcla + 1);
  const foto = C.correr('marker.js', ['snapshot-iter', '1']);
  assert.strictEqual(foto.status, 0, salida(foto));
  const v2 = C.vuelta(2);
  assert.strictEqual(v2.r.status, 0, salida(v2.r));
  assert.ok(!v2.json.suspect_empty_delta, salida(v2.r));
  assert.ok((v2.json.delta_files || []).some((f) => String(f).endsWith(path.join('src', 'a.js'))), `src/a.js entra en el delta: ${salida(v2.r)}`);
});
