#!/usr/bin/env node
'use strict';
// review-round-holes.test.js — agujeros de la cuenta de vueltas de revisores que le costaron firmas al dueño.
//
//   T-752  una vuelta que un control frena antes de lanzar sus revisores (sin set, sin contexto, sin copia congelada) no
//          cuenta como servida: arreglado lo que frenó, la misma vuelta sale sin otra firma
//   T-784  pasado el tope, con la última vuelta extra lanzada entera (con o sin la foto automática, una o dos extra), traer
//          main con una mezcla limpia pide la vuelta de main (sin firma), no otra vuelta extra; también en un clon sin
//          origin/main; y una main local o de otro clon con commits propios no los da por «de main»
//   T-790  pasado el tope, un cambio que sólo toca una prueba se cierra solo, también sin la foto automática y también
//          con la prueba en una carpeta que se llama como una de instrucciones para un agente (`hooks`, `skills`)
//   T-788  la foto de una vuelta tiene la hora de su sello (lo que leyeron los revisores), no la del disco al lanzar el
//          último revisor: lo cambiado entre servirla y lanzarla entra en el delta de la vuelta siguiente
//   T-775  pedir el set otra vez sin lanzar revisores no suma una vuelta, y una vuelta sin revisores que lanzar tampoco
//   T-782  en «Preparar», lo suelto de otra sesión que estaba en el sello y se fue no cuenta como cambio
//   T-842  al tope, con lo abierto sólo como deuda y un cambio después de la última vuelta, smart-reloop da la vuelta
//          extra, como «Preparar»
//   T-2657 el código que entra ya guardado, por un merge de otra historia, vuelve a los revisores aunque ninguna edición
//          anotada lo diga; lo que trajo main en archivos ajenos a la rama, no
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
const { emptyGitConfig } = require('../../../../scripts/tests/lib/empty-git-config.js');
const { execFileSync, spawnSync } = require('child_process');
const { modoPredeterminado } = require('./lib/mode-run.js');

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
    env: { ...process.env, GIT_AUTHOR_DATE: FECHA, GIT_COMMITTER_DATE: FECHA, GIT_CONFIG_GLOBAL: emptyGitConfig(), GIT_CONFIG_NOSYSTEM: '1' },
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

// la vuelta extra que el laboratorio deja usada al arrancar (la primera de la ejecución, sin firma)
const VUELTA_YA_USADA = 99;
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
  // con la llave de los modos prendida, la ejecución abre con el modo predeterminado ya elegido en el repo del código
  const modo = modoPredeterminado({ casa: home, dir: codigo.repo });
  const env = {
    ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: sid, TYCON_LANE_LLM: '0', TYCON_HOME: '',
    TYCON_TIME_TRACKING: 'none', TYCON_MUTATION_CHECK: 'off', GIT_CONFIG_GLOBAL: emptyGitConfig(), GIT_CONFIG_NOSYSTEM: '1', ...modo.env,
  };
  for (const k of ['NODE_TEST_CONTEXT', 'TYCON_SESSION_ID', 'CODEX_SESSION_ID', 'TYCON_STATE_DIR', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[k];
  const correr = (script, args) => spawnSync(process.execPath, [path.join(SCRIPTS, script), ...args], { encoding: 'utf8', env, input: '', cwd: codigo.repo, windowsHide: true });
  const estado = () => [path.join(home, '.tycon', 'state'), path.join(home, '.claude', '.tycon-pipeline')].find((d) => fs.existsSync(path.join(d, 'active')));
  const marcador = () => JSON.parse(fs.readFileSync(path.join(estado(), 'active', `${sid}.json`), 'utf8'));
  const r = correr('pipeline.js', ['start', '--story', story, '--repo', codigo.repo, '--brief']);
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  // la primera vuelta extra de la ejecución sale sin firma (T-1026); estas pruebas miden desde la segunda, la que firma
  // una persona: la primera queda usada al arrancar, con una vuelta que ninguna prueba pide
  fs.appendFileSync(path.join(estado(), 'gates.log'), `${JSON.stringify({ ts: new Date(Date.parse(marcador().startedAt) + 1).toISOString(),
    name: 'extra-round', status: 'ok', story: String(marcador().storyId), iter: VUELTA_YA_USADA, via: 'primera-sin-firma' })}\n`);
  const vuelta = (iter, extra = []) => {
    const v = correr('pipeline.js', [iter > 1 ? 'smart-reloop' : 'advisors', '--story', story, '--repo', codigo.repo, '--files', path.join(codigo.repo, 'src', 'a.js'), '--iter', String(iter), ...extra]);
    return { r: v, json: (() => { try { return JSON.parse(v.stdout); } catch { return {}; } })() };
  };
  const gates = () => {
    let txt = '';
    try { txt = fs.readFileSync(path.join(estado(), 'gates.log'), 'utf8'); } catch { return []; }
    return txt.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return {}; } });
  };
  return { home, historias, codigo, story, sid, correr, estado, marcador, vuelta, gates };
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

// Las vueltas 1 (lanzada entera, con foto) y, si `hasta` es 2, la 2 (extra firmada, lanzada entera, con foto), con tope 1
// si no se dice otro. `sinFoto2`: la foto automática de la vuelta 2 no se guardó (el gancho que la toma al lanzar el
// último revisor no pudo); queda la foto que pipeline.js toma al sellarla
function vueltasHechas(sid, hasta, { sinFoto2 = false, tope = 1 } = {}) {
  const C = corrida(sid, { tope });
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
  const go = (...a) => execFileSync('git', ['-c', 'maintenance.auto=false', '-C', otro, ...a], { windowsHide: true, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: emptyGitConfig(), GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_DATE: FECHA, GIT_COMMITTER_DATE: FECHA, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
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
  const go = (...a) => execFileSync('git', ['-c', 'maintenance.auto=false', '-C', otro, ...a], { windowsHide: true, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: emptyGitConfig(), GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_DATE: FECHA, GIT_COMMITTER_DATE: FECHA, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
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
function soloUnaPruebaDespuesDeLaExtra(sid, opciones, rel = 'test/a.test.js') {
  const C = vueltasHechas(sid, 2, opciones);
  fs.mkdirSync(path.dirname(path.join(C.codigo.repo, rel)), { recursive: true });
  editar(C, rel, "require('../src/a.js');\n// no depende de la carpeta de las guías\n");
  C.codigo.git('add', rel);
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
// 🔴 Falla con: una prueba en una carpeta que se llama como una de instrucciones para un agente (`src/hooks/`, la de una
// app React; `skills/<x>/tests/`, la del arnés) contaba como instrucción: pasado el tope, «Preparar» frenaba con «lo que
// se guarda no es lo revisado» y la vuelta pedía la firma del dueño (T-790)
test('T4c SoloUnaPrueba_EnCarpetaDeInstrucciones_SeCierraSola (T-790) — una prueba no es una instrucción por la carpeta donde vive', () => {
  soloUnaPruebaDespuesDeLaExtra('s-rrh-790c', {}, 'src/hooks/a.test.js');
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

// 🔴 Falla con: una vuelta sin revisores que lanzar (la vuelta sin código, que se cierra sola) quedaba anotada como
// servida; la vuelta siguiente con código contaba como una más, y la última que el tope permite pedía la firma del dueño
// (T-775, visto en un producto: con tope 3, la tercera vuelta real contó como la cuarta)
test('T5b VueltaSinRevisores_NoSumaVuelta (T-775) — una vuelta que se cierra sola no gasta la vuelta del tope', () => {
  const C = corrida('s-rrh-775b', { tope: 2 });
  const a = path.join(C.codigo.repo, 'src', 'a.js');
  assert.strictEqual(C.correr('marker.js', ['append-file', a]).status, 0);
  fs.writeFileSync(a, CINCO.replace('const uno = 1;', 'const uno = 10;'));
  C.codigo.git('commit', '-qam', 'la corrida');
  const v1 = C.vuelta(1);
  assert.strictEqual(v1.r.status, 0, salida(v1.r));
  lanzarLaVuelta(C, v1.json, horaDelSello(C, 1) + 1);
  assert.strictEqual(C.correr('marker.js', ['snapshot-iter', '1']).status, 0);
  // sólo una prueba: la vuelta 2 se cierra sola, sin revisores
  editar(C, 'test/a.test.js', "require('../src/a.js');\n// otro caso\n");
  C.codigo.git('commit', '-qam', 'la prueba');
  const vacia = C.vuelta(2);
  assert.strictEqual(vacia.r.status, 0, salida(vacia.r));
  assert.deepStrictEqual(vacia.json.rerun || [], [], salida(vacia.r));
  assert.ok(!C.gates().some((g) => g.name === 'review-served' && g.iter === 2), 'una vuelta sin revisores no queda como servida');
  // un arreglo de código: es la vuelta 2, la última que el tope permite, sin firma
  editar(C, 'src/a.js', CINCO.replace('const uno = 1;', 'const uno = 11;'));
  C.codigo.git('commit', '-qam', 'el arreglo');
  const v2 = C.vuelta(2);
  assert.strictEqual(v2.r.status, 0, salida(v2.r));
  assert.doesNotMatch(salida(v2.r), /--extra-round/, salida(v2.r));
  assert.ok((v2.json.rerun || []).length > 0, 'la vuelta 2 trae revisores');
  assert.deepStrictEqual([...new Set(C.gates().filter((g) => g.name === 'review-served').map((g) => g.iter))], [1, 2]);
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

// 🔴 Falla con: al tope, con una deuda «tope» ya anotada en findings.json y un arreglo propio después de la última vuelta,
// smart-reloop decía «el recorrido sigue sin otra vuelta» y no daba el comando de la vuelta extra, pero «Preparar» la
// pedía por los archivos cambiados: había que armarla a mano y la firma se negaba sin el aviso del tope (T-842)
test('T9 DeudaTope_ConCambiosDespuesDeLaVuelta_DaLaVueltaExtra (T-842) — smart-reloop y «Preparar» usan la misma regla', () => {
  const C = vueltasHechas('s-rrh-842', 1);
  const deuda = path.join(C.codigo.repo, '..', 'deuda.json');
  fs.writeFileSync(deuda, JSON.stringify([{ rule_id: 'TEST-W2', severity: 'WARNING', advisor: 'orquestador', file: 'src/a.js',
    disposition: 'deferred', deuda: 'tope', reason: 'falta una prueba del borde' }]));
  const w = C.correr('pipeline.js', ['write-findings', '--story', C.story, '--repo', C.codigo.repo, '--findings', deuda]);
  assert.strictEqual(w.status, 0, salida(w));
  // un arreglo propio después de la vuelta 1: «Preparar» lo frena porque nadie lo revisó
  editar(C, 'src/a.js', CINCO.replace('const uno = 1;', 'const uno = 11;'));
  C.codigo.git('commit', '-qam', 'el arreglo');
  const prep = C.correr('marker.js', ['complete-step', 'prepare-commit', '--out-of-order']);
  assert.strictEqual(prep.status, 2, salida(prep));
  // la vuelta 2 pasa el tope de 1: frena, y da los pasos de la vuelta extra (no «sigue sin otra vuelta» a secas)
  const v2 = C.vuelta(2);
  assert.strictEqual(v2.r.status, 3, salida(v2.r));
  assert.match(salida(v2.r), /--extra-round/, salida(v2.r));
  assert.match(salida(v2.r), /cambió después de la última vuelta revisada/, salida(v2.r));
  // la deuda sigue nombrada como deuda
  assert.match(salida(v2.r), /TEST-W2/, salida(v2.r));
  // con el aviso del tope ya dado, la firma de la vuelta extra no se niega por «todavía no se avisó el tope»
  assert.ok(C.gates().some((g) => g.name === 'review-cap-shown' && g.iter === 2), 'el aviso del tope de la vuelta 2 quedó anotado');
});

// Sin cambios después de la última vuelta, la deuda «tope» sigue sin pedir otra vuelta (lo de siempre)
test('T9b DeudaTope_SinCambios_SigueSinOtraVuelta (T-842)', () => {
  const C = vueltasHechas('s-rrh-842b', 1);
  const deuda = path.join(C.codigo.repo, '..', 'deuda.json');
  fs.writeFileSync(deuda, JSON.stringify([{ rule_id: 'TEST-W2', severity: 'WARNING', advisor: 'orquestador', file: 'src/a.js',
    disposition: 'deferred', deuda: 'tope', reason: 'falta una prueba del borde' }]));
  const w = C.correr('pipeline.js', ['write-findings', '--story', C.story, '--repo', C.codigo.repo, '--findings', deuda]);
  assert.strictEqual(w.status, 0, salida(w));
  const v2 = C.vuelta(2);
  assert.strictEqual(v2.r.status, 3, salida(v2.r));
  assert.match(salida(v2.r), /sigue sin otra vuelta/, salida(v2.r));
  assert.doesNotMatch(salida(v2.r), /--extra-round/, salida(v2.r));
});

// Dentro del tope, con la vuelta 1 vista entera: otro clon guarda `trae` (dos archivos que esta rama no toca), y acá se
// juntan con `git merge`. Se hace en otro clon porque cambiar de rama en esta copia le cambia la hora a lo propio. `deMain`:
// la otra rama es main, y la main de acá queda al día; si no, es otra historia. Después, lo propio: una prueba.
function conLoDeOtroClon(sid, { deMain = false, propio = true, trae = { 'src/b.js': 'module.exports = 20;\n', 'src/c.js': 'module.exports = 30;\n' } } = {}) {
  const C = vueltasHechas(sid, 1, { tope: 3 });
  const g = C.codigo.git;
  const otro = path.join(tmp('rrh-otro-'), 'otro');
  g('clone', '-q', '-b', 'main', C.codigo.repo, otro);
  for (const [f, txt] of Object.entries(trae)) {
    fs.mkdirSync(path.dirname(path.join(otro, f)), { recursive: true });
    if (txt.enlaceA) fs.symlinkSync(txt.enlaceA, path.join(otro, f));
    else fs.writeFileSync(path.join(otro, f), txt);
  }
  const go = (...a) => g('-C', otro, '-c', 'user.email=t@t', '-c', 'user.name=t', ...a);
  go('add', '.');
  go('commit', '-qm', 'lo del otro clon');
  g('fetch', '-q', otro, deMain ? 'main:main' : 'main');
  g('merge', '-q', '--no-edit', deMain ? 'main' : 'FETCH_HEAD');
  if (propio) {
    editar(C, 'test/a.test.js', "require('../src/a.js');\n// otro caso\n");
    g('commit', '-qam', 'la prueba');
  }
  return C;
}
const delDelta = (v) => (v.json.delta_files || []).map((f) => path.basename(f)).sort();

// 🔴 Falla con: después de la vuelta 1 se juntó lo ya guardado de otra historia. La vuelta 2 decía «el cambio no trae
// código», se cerraba con cero revisores, y «Preparar» daba por revisados dos archivos que nadie leyó (T-2657)
test('T10 CodigoDeOtraHistoria_PorUnMerge_VaALosRevisores (T-2657)', () => {
  const C = conLoDeOtroClon('s-rrh-2657');
  const v2 = C.vuelta(2);
  assert.strictEqual(v2.r.status, 0, salida(v2.r));
  assert.deepStrictEqual(delDelta(v2), ['a.test.js', 'b.js', 'c.js'], salida(v2.r));
  assert.notStrictEqual(v2.json.no_code_delta, true);
  assert.ok((v2.json.rerun || []).includes('tycon-plugin-security-basics'), 'el revisor de código vuelve');
  assert.match(v2.r.stderr, /2 archivo\(s\) cambiaron desde la copia que leyeron los revisores de la vuelta 1.*: b\.js, c\.js/);
  // sin nada propio después, igual: no es un delta vacío; y una ruta con acentos se reconoce
  const solo = conLoDeOtroClon('s-rrh-2657b', { propio: false, trae: { 'src/añó/ñandú.js': 'module.exports = 1;\n' } }).vuelta(2);
  assert.deepStrictEqual(delDelta(solo), ['ñandú.js'], salida(solo.r));
  assert.ok(!solo.json.suspect_empty_delta);
  // un enlace que entró no es el archivo propio al que apunta: van los dos
  const E = conLoDeOtroClon('s-rrh-2657i', { propio: false, trae: { 'src/enlace.js': { enlaceA: 'a.js' } } });
  editar(E, 'src/a.js', CINCO.replace('const uno = 1;', 'const uno = 12;'));
  const enlace = E.vuelta(2);
  assert.deepStrictEqual(delDelta(enlace), ['a.js', 'enlace.js'], salida(enlace.r));
  // una instrucción para un agente no es código, y cuenta siempre: la vuelta no se cierra sola
  const instruccion = conLoDeOtroClon('s-rrh-2657j', { trae: { 'skills/x/SKILL.md': 'hacé esto\n' } }).vuelta(2);
  assert.deepStrictEqual(delDelta(instruccion), ['SKILL.md', 'a.test.js'], salida(instruccion.r));
  assert.notStrictEqual(instruccion.json.no_code_delta, true);
  assert.ok((instruccion.json.rerun || []).length > 0, 'alguien la mira');
});

// 🔴 Falla con: mandar a revisar lo que no es de la rama o no es código: lo que trajo main en archivos que la rama no toca,
// y un texto o una prueba de otra historia
test('T10b LoQueNoPideRevisores_NoVuelve (T-2657) — lo de main en archivos ajenos, un texto y una prueba', () => {
  const deMain = conLoDeOtroClon('s-rrh-2657c', { deMain: true }).vuelta(2);
  const textoYPrueba = conLoDeOtroClon('s-rrh-2657e', { trae: { 'docs/nota.md': 'una nota\n', 'test/b.test.js': "require('../src/b.js');\n" } }).vuelta(2);
  for (const v2 of [deMain, textoYPrueba]) {
    assert.strictEqual(v2.r.status, 0, salida(v2.r));
    assert.deepStrictEqual(delDelta(v2), ['a.test.js'], salida(v2.r));
    assert.strictEqual(v2.json.no_code_delta, true);
    assert.deepStrictEqual(v2.json.rerun, []);
  }
  // traer main sin nada propio después tampoco suma lo de main
  assert.deepStrictEqual(delDelta(conLoDeOtroClon('s-rrh-2657f', { deMain: true, propio: false }).vuelta(2)), []);
});

// 🔴 Falla con: una copia que no se puede comparar, o que es de otra historia, leída como «no cambió nada», y la vuelta
// cerrada sin revisores; o una vuelta sin copia que no lo dice
test('T10c SinPoderComparar_VaElSetCompleto_SinCopia_LoAvisa (T-2657)', () => {
  const conLaCopia = (sid, cambiar) => {
    const C = conLoDeOtroClon(sid);
    const f = path.join(C.estado(), 'frozen', C.sid, 'vueltas.jsonl');
    const vueltas = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    fs.writeFileSync(f, vueltas.map(cambiar).filter(Boolean).map((v) => `${JSON.stringify(v)}\n`).join(''));
    const v2 = C.vuelta(2);
    assert.strictEqual(v2.r.status, 0, salida(v2.r));
    return v2;
  };
  const rota = conLaCopia('s-rrh-2657d', (v) => ({ ...v, repos: v.repos.map((r) => ({ ...r, tree: 'f'.repeat(40) })) }));
  const deOtra = conLaCopia('s-rrh-2657g', (v) => ({ ...v, story: '1.1' }));
  for (const [v2, motivo] of [[rota, /no pude comparar/], [deOtra, /de otra historia/]]) {
    assert.strictEqual(v2.json.mode, 'force-full-reloop', salida(v2.r));
    assert.match(v2.json.ledger_blind_reason, motivo);
    assert.ok(v2.json.rerun.includes('tycon-plugin-security-basics'), 'el revisor de código vuelve');
  }
  const sinCopia = conLaCopia('s-rrh-2657h', () => null);
  assert.match(sinCopia.r.stderr, /no pude comparar el contenido con lo que leyeron los revisores de la vuelta 1 .*--force-full-reloop/);
});
