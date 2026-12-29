'use strict';
/**
 * marker-prepare-commit-controls.test.js — la foto del paso 11 es de lo que el commit va a guardar.
 *
 * Al cerrar «Preparar el pedido», `marker.js` corre antes de la foto los controles del commit de cada repo de la corrida,
 * en sólo lectura (`fotoDelPedido` de `lib/save-ok.js`). Un pre-commit que regeneraría un archivo y lo sumaría al
 * commit vencería la foto después del commit, sin que nadie haya tocado nada: el paso no cierra y dice qué commitear.
 * Lo que no se puede mirar (un control colgado) tampoco cierra.
 *
 * Laboratorio por prueba: un repo de git descartable con su `origin/main` y un gancho pre-commit propio
 * (`core.hooksPath`).
 *
 * stable-data: ninguna prueba compara con el reloj.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SO = require('../lib/save-ok.js');
const MR = require('./lib/mode-run.js');

const GIT_ENV = { GIT_AUTHOR_NAME: 'p', GIT_AUTHOR_EMAIL: 'p@p', GIT_COMMITTER_NAME: 'p', GIT_COMMITTER_EMAIL: 'p@p' };
// Ningún paquete activo: estas pruebas miden el pre-commit del repo antes de la foto, no los controles de CI de los
// paquetes. Con paquetes en el árbol (el de la noche trae los del equipo), sin esto los controles de CI en local buscan
// el arnés instalado para saber cuáles activar, y la HOME de la prueba no lo trae.
process.env.TYCON_PACKS_DEFAULT = 'none';
function sh(dir, ...args) {
  const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: { ...process.env, ...GIT_ENV } });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}
const tmp = (t, pre) => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), pre)));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
};
function repo(t) {
  const d = tmp(t, 'foto-pedido-');
  sh(d, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(d, 'LEEME.md'), 'hola\n');
  sh(d, 'add', '-A');
  sh(d, 'commit', '-q', '-m', 'base');
  sh(d, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  sh(d, 'checkout', '-q', '-b', 'story/la-prueba');
  fs.writeFileSync(path.join(d, 'app.js'), 'module.exports = 1;\n');
  return d;
}
/** El gancho pre-commit del repo, fuera de él: `cuerpo` es bash. */
function gancho(t, d, cuerpo) {
  const dir = tmp(t, 'foto-gancho-');
  fs.writeFileSync(path.join(dir, 'pre-commit'), `#!/usr/bin/env bash\n${cuerpo}\n`, { mode: 0o755 });
  sh(d, 'config', 'core.hooksPath', dir);
}

// 🔴 Falla con: un paso 11 que toma la foto aunque el pre-commit regeneraría un archivo (el pedido frenaría después del
// commit sin que nadie toque nada), un control colgado tomado por verde, o un mensaje que pide una firma en lugar de
// decir qué commitear.
test('8.242-PrepararElPedido_ControlesDelCommitAntesDeLaFoto (T29) @story-8.242 @ac-20', (t) => {
  // un pre-commit que regenera un archivo: en sólo lectura no escribe y frena porque hacía falta
  const a = repo(t);
  gancho(t, a, '[ "${TYCON_PRECOMMIT_READ_ONLY:-}" = 1 ] && { echo "mapa público viejo: hay que regenerarlo (generado.html)" >&2; exit 1; }\necho x > generado.html; git add generado.html');
  let r = SO.fotoDelPedido({ repos: [a] });
  assert.ok(!r.huellas, `sin foto: ${JSON.stringify(r)}`);
  assert.strictEqual(r.codigo, 2);
  assert.match(r.motivo, /generado\.html/, 'nombra el control y el archivo');
  assert.match(r.motivo, /commiteá lo regenerado y volvé a cerrar «Preparar el pull request»/, r.motivo);
  assert.doesNotMatch(r.motivo, /firma/, 'no pide una firma');
  assert.ok(!fs.existsSync(path.join(a, 'generado.html')), 'el chequeo no escribe en el repo');
  // un pre-commit que pasa: la foto se toma, igual a la huella de ahora
  const b = repo(t);
  gancho(t, b, 'exit 0');
  r = SO.fotoDelPedido({ repos: [b] });
  assert.ok(Array.isArray(r.huellas), JSON.stringify(r));
  assert.strictEqual(r.huellas[0].arbol, SO.huella(b).arbol);
  // un pre-commit que no termina en el plazo: no poder mirar no es verde
  const c = repo(t);
  gancho(t, c, 'sleep 5');
  r = SO.fotoDelPedido({ repos: [c], timeoutMs: 500 });
  assert.strictEqual(r.codigo, 2);
  assert.match(r.motivo, /no terminaron/);
  assert.match(r.motivo, /volvé a cerrar «Preparar el pull request»/);
});

/**
 * Una ejecución de laboratorio que llega al cierre de «Preparar el pull request» con los portones de antes en verde (las
 * pruebas, la prueba en vivo con su humo, los hallazgos y el pase): sólo queda la foto. `ganchoLectura` es lo que hace
 * el pre-commit del repo en sólo lectura; `extra` pisa campos del marcador antes del cierre. `fechas`, [al arrancar, al
 * cerrar]: si los modos de trabajo están prendidos en cada momento, con la casa de prueba como la de la cuenta. `orden`: con
 * qué opciones se cierra.
 */
function cierrePorMarker(t, { ganchoLectura = 'exit 0', extra = {}, antes = null, previo = null, fechas = null, orden = ['--out-of-order'] } = {}) {
  const SCRIPTS = path.join(__dirname, '..');
  const RAIZ = path.resolve(SCRIPTS, '..', '..', '..');
  const base = tmp(t, 'foto-cierre-');
  const home = path.join(base, 'home');
  const d = path.join(base, 'repo');
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.symlinkSync(RAIZ, path.join(home, '.claude', 'agent-skills'));
  fs.symlinkSync(RAIZ, path.join(home, '.claude', 'tycon-harness'));
  fs.mkdirSync(path.join(d, 'specs'), { recursive: true });
  fs.mkdirSync(path.join(d, 'src'));
  sh(base, 'init', '-q', '-b', 'feat/x', d);
  const story = path.join(d, 'specs', 'story-9.9-foto.md');
  fs.writeFileSync(story, ['---', 'story: "9.9"', 'title: "foto"', 'status: ready-for-dev', 'files_to_modify:', '  - src/a.js', '---',
    '# Story 9.9', '', '## Acceptance Criteria', '', '1. **Given** algo, **Then** resultado.', '', '### Tests', '',
    '| ID | Test | AC | Nivel | Escenario | Esperado |', '|---|---|---|---|---|---|', '| T1 | `a.caso1` | 1 | unit | x | y |', '',
    '## Tasks / Subtasks', '', '- [x] Task 1: hacerlo (AC: 1)', '', '## Change Log', '', '- escrita', ''].join('\n'));
  fs.writeFileSync(path.join(d, 'src', 'a.js'), '1\n');
  sh(d, 'add', '-A');
  sh(d, 'commit', '-q', '-m', 'inicio');
  gancho(t, d, `[ "\${TYCON_PRECOMMIT_READ_ONLY:-}" = 1 ] && { ${ganchoLectura}; }\nexit 0`);
  const env = { ...process.env, ...GIT_ENV, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: 's-foto', TYCON_LANE_LLM: '0', TYCON_HOME: '', TYCON_TIME_TRACKING: 'none', TYCON_MUTATION_CHECK: 'off', TYCON_WAIT_NOTICE: '' };
  for (const k of ['NODE_TEST_CONTEXT', 'TYCON_SESSION_ID', 'CODEX_SESSION_ID']) delete env[k];
  const conFechas = (prendida) => { if (fechas) Object.assign(env, MR.cuentaDePrueba(home, MR.llave({ dir: base, prendida }).NODE_OPTIONS)); };
  conFechas(fechas && fechas[0]);
  const correr = (args, input = '') => spawnSync(process.execPath, args, { encoding: 'utf8', env, input, cwd: d });
  if (previo) previo(d, home);
  let r = correr([path.join(SCRIPTS, 'pipeline.js'), 'start', '--story', story, '--repo', d, '--brief']);
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  fs.writeFileSync(path.join(d, 'src', 'a.js'), '2\n');
  r = correr([path.join(SCRIPTS, 'pipeline.js'), 'write-findings', '--story', story, '--findings', '-'], '[]');
  assert.strictEqual(r.status, 0, r.stderr);
  r = spawnSync('bash', [path.join(SCRIPTS, 'smoke-run.sh'), path.join(d, '.advisors', 'dod-runtime'), story, '--acs', '1', '--pass-if', 'sale 0', '--', 'true'], { encoding: 'utf8', env, cwd: d });
  assert.strictEqual(r.status, 0, r.stderr);
  const estado = path.join(home, '.claude', '.tycon-pipeline');
  const activo = path.join(estado, 'active', 's-foto.json');
  const m = JSON.parse(fs.readFileSync(activo, 'utf8'));
  Object.assign(m, {
    dodRuntimeChecked: true, dodRuntimeEvidence: { verdict: 'PASS', evidencePath: 'humo' }, adversarialSkip: { motivo: 'LOW', at: '2026-01-01T00:00:00Z' },
    checks: { tests: 'green', acmatrix: 'green', advisors: 'green' }, checksProvenance: { tests: 'run-check', acmatrix: 'run-check', advisors: 'run-check' },
  }, extra);
  fs.writeFileSync(activo, JSON.stringify(m));
  if (antes) antes(d, home);
  conFechas(fechas && fechas[1]);
  r = correr([path.join(SCRIPTS, 'marker.js'), 'complete-step', 'prepare-commit', ...orden]);
  const marcador = JSON.parse(fs.readFileSync(activo, 'utf8'));
  let gates = [];
  try { gates = fs.readFileSync(path.join(estado, 'gates.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (_) { /* sin registro */ }
  return { r, salida: `${r.stdout}\n${r.stderr}`, marcador, gates: gates.filter((g) => g.name === 'prepare-commit-controls'), repo: d, base, home, correr };
}

// 🔴 Falla con: un cierre por `marker.js` que toma la foto aunque el pre-commit frenaría, que deja la foto vieja de un
// cierre anterior, que no lo anota, o que cierra con salida 0 sin foto cuando no pudo ubicar los repos.
test('8.242-PrepararElPedido_CierrePorMarker_SinFotoSale2_ConVerdeLaToma (T29) @story-8.242 @ac-20', { skip: process.platform === 'win32' }, (t) => {
  // el pre-commit frenaría: sale 2, sin foto (tampoco la vieja), con su renglón en el registro
  let c = cierrePorMarker(t, { ganchoLectura: 'echo "regenerar generado.html" >&2; exit 1', extra: { prepareCommitHuellas: [{ repo: '/vieja', arbol: 'x' }] } });
  assert.strictEqual(c.r.status, 2, c.salida);
  assert.match(c.salida, /generado\.html/);
  assert.ok(!c.marcador.prepareCommitHuellas, 'la foto vieja no queda');
  assert.ok(!(c.marcador.stepsCompleted || []).includes('prepare-commit'), 'el paso no cierra');
  assert.strictEqual(c.gates.length, 1, 'un renglón del cierre frenado');
  assert.strictEqual(c.gates[0].status, 'blocked');
  // no pude ubicar los repos de la ejecución: tampoco cierra
  const fuera = tmp(t, 'foto-fuera-');
  c = cierrePorMarker(t, { extra: { repoPath: fuera, prepareCommitHuellas: [{ repo: '/vieja', arbol: 'x' }] } });
  assert.strictEqual(c.r.status, 2, c.salida);
  assert.match(c.salida, /no pude ubicar los repos/);
  assert.ok(!c.marcador.prepareCommitHuellas, 'sin repos, sin foto');
  assert.ok(!(c.marcador.stepsCompleted || []).includes('prepare-commit'), 'sin repos, el paso no cierra');
  // el pre-commit pasa: el paso cierra con la foto de lo de ahora
  c = cierrePorMarker(t);
  assert.strictEqual(c.r.status, 0, c.salida);
  assert.ok((c.marcador.stepsCompleted || []).includes('prepare-commit'), c.salida);
  assert.strictEqual(c.marcador.prepareCommitHuellas.length, 1);
  assert.strictEqual(c.marcador.prepareCommitHuellas[0].arbol, SO.huella(c.repo).arbol);
});

// 🔴 Falla con: un cierre de «Preparar» que toma la foto con un archivo sin seguir adentro (un tablero de otra
// herramienta): el remoto nunca lo tiene y el freno de guardar lo descubre recién al abrir el pedido (T-604). El paso no
// cierra, lo nombra y dice las tres salidas; sumado al índice, o ignorado, cierra.
test('T605-PrepararElPedido_SinSeguirEnLaFoto_NoCierraYLosNombra', { skip: process.platform === 'win32' }, (t) => {
  // el archivo ya estaba antes de arrancar: no es de la corrida, y el control de lo no declarado no lo mira
  let suelto = null;
  const c = cierrePorMarker(t, { previo: (d) => { suelto = d; fs.writeFileSync(path.join(d, 'board.json'), '{}\n'); } });
  assert.strictEqual(c.r.status, 2, c.salida);
  assert.match(c.salida, /board\.json/, 'nombra el archivo');
  assert.match(c.salida, /sin seguir/);
  assert.match(c.salida, /git add/);
  // la ruta real del exclude de la copia (en un worktree no es `.git/info/exclude`)
  assert.match(c.salida, /para ignorarlos: \S*info\/exclude/);
  assert.ok(!c.marcador.prepareCommitHuellas, 'sin foto');
  assert.ok(!(c.marcador.stepsCompleted || []).includes('prepare-commit'), 'el paso no cierra');
  assert.strictEqual(c.gates.length, 1);
  assert.strictEqual(c.gates[0].status, 'blocked');
  assert.ok(suelto);
  // ignorado en la copia: cierra
  const i = cierrePorMarker(t, { previo: (d) => fs.writeFileSync(path.join(d, 'board.json'), '{}\n'), antes: (d) => {
    fs.appendFileSync(path.join(d, '.git', 'info', 'exclude'), 'board.json\n');
  } });
  assert.strictEqual(i.r.status, 0, i.salida);
  // sumado al índice (va en el pedido): cierra, con el archivo en la foto
  const g = cierrePorMarker(t, { previo: (d) => fs.writeFileSync(path.join(d, 'nuevo.js'), '1\n'), antes: (d) => sh(d, 'add', 'nuevo.js') });
  assert.strictEqual(g.r.status, 0, g.salida);
});

// 🔴 Falla con: con los modos de trabajo prendidos, «Preparar» frenado por el registro del modo que escribió el arnés
// («sin seguir de antes de arrancar» si se eligió antes, «sin declarar» si se eligió después), o cerrado sin ese registro
// en el commit: el pedido saldría sin decir con qué modo se hizo.
test('PrepararElPedido_ElRegistroDelModo_VaSoloEnElCommit @story-9.24', { skip: process.platform === 'win32' }, (t) => {
  const elige = (nombre) => (d, home) => MR.elegir({ casa: home, dir: d, nombre });
  const registros = (rutas) => rutas.split('\n').filter((f) => /^\.tycon\/work-mode-choices\/[^/]+\.json$/.test(f));
  for (const [caso, cuantos, o] of [
    ['elegido antes de arrancar, sin guardar', 1, { fechas: [true, true], previo: elige('Funcionalidad nueva') }],
    ['abierto antes de prender, elige a mitad de camino', 1, { fechas: [false, true], antes: elige('Funcionalidad nueva') }],
    ['cambia de modo a mitad de camino', 2, { fechas: [true, true], previo: elige('Mejora'), antes: elige('Funcionalidad nueva') }],
    ['vuelve a elegir el mismo modo', 2, { fechas: [true, true], previo: elige('Mejora'), antes: elige('Mejora') }],
    ['cambia de modo con el registro y la constancia ya en un commit', 2, { fechas: [true, true], previo: elige('Mejora'), antes: (d, home) => {
      sh(d, 'add', '.tycon');
      sh(d, 'commit', '-q', '-m', 'el modo');
      elige('Funcionalidad nueva')(d, home);
    } }],
  ]) {
    const c = cierrePorMarker(t, o);
    assert.strictEqual(c.r.status, 0, `${caso}: ${c.salida}`);
    assert.strictEqual(registros(sh(c.repo, 'ls-tree', '-r', '--name-only', c.marcador.prepareCommitHuellas[0].arbol)).length, cuantos, `${caso}: en la foto`);
    sh(c.repo, 'commit', '-q', '-m', 'la historia');
    assert.strictEqual(registros(sh(c.repo, 'ls-tree', '-r', '--name-only', 'HEAD')).length, cuantos, `${caso}: en el commit`);
  }
});

// 🔴 Falla con: sumado al commit, o perdonado, un registro que no es de este trabajo o que no escribió el arnés: el de otra
// rama, uno a mano (sin el click de la persona), y uno ya guardado que cambió. Con un registro que git no pudo sumar y el
// cierre que sigue sin decirlo. O con el que se eligió en otra máquina frenado sin decir cómo seguir.
test('PrepararElPedido_OtroRegistroDelModo_FrenaYNoSeSuma @story-9.24', { skip: process.platform === 'win32' }, (t) => {
  const elige = (nombre) => (d, home) => MR.elegir({ casa: home, dir: d, nombre });
  const carpeta = (d) => path.join(d, '.tycon', 'work-mode-choices');
  const registros = (d) => fs.readdirSync(carpeta(d)).filter((f) => f.endsWith('.json'));
  const preparados = (c) => sh(c.repo, 'diff', '--cached', '--name-only').split('\n').filter((f) => /^"?\.tycon\/work-mode-choices\/[^/]+\.json"?$/.test(f));
  const enOtraRama = (d, home) => { sh(d, 'checkout', '-q', '-b', 'otra'); elige('Mejora')(d, home); sh(d, 'checkout', '-q', 'feat/x'); };
  const otra = cierrePorMarker(t, { fechas: [true, true], previo: (d, home) => { enOtraRama(d, home); elige('Funcionalidad nueva')(d, home); } });
  assert.strictEqual(otra.r.status, 2, otra.salida);
  assert.match(otra.salida, /sin seguir de antes de arrancar.*work-mode-choices/);
  assert.strictEqual(preparados(otra).length, 1, 'sólo el de esta rama se suma');
  // con los modos prendidos y apagados. `*.json` es un registro bueno copiado con un nombre que git lee como «todos»
  for (const prendidos of [true, false]) {
    const mano = cierrePorMarker(t, { fechas: [prendidos, prendidos], previo: (d, home) => {
      fs.mkdirSync(carpeta(d), { recursive: true });
      if (prendidos) { elige('Funcionalidad nueva')(d, home); fs.copyFileSync(path.join(carpeta(d), registros(d)[0]), path.join(carpeta(d), '*.json')); }
      fs.writeFileSync(path.join(carpeta(d), 'mano.json'), '{"cambio":"feat/x"}\n');
    } });
    assert.strictEqual(mano.r.status, 2, mano.salida);
    assert.match(mano.salida, /sin seguir de antes de arrancar.*mano\.json/);
    assert.ok(!preparados(mano).some((f) => f.includes('mano.json')), preparados(mano).join(', '));
  }
  // después de arrancar: el de otra rama, uno ya en un commit que cambia, y uno bien armado sin el click de la persona:
  // suelto, el pedido saldría sin él y sin decirlo; preparado con `git add`, entraría y la CI no lo distingue
  const guardadoYCambiado = (d) => { sh(d, 'add', '.tycon'); sh(d, 'commit', '-q', '-m', 'el modo'); fs.appendFileSync(path.join(carpeta(d), registros(d)[0]), '\n'); };
  const sinElClick = (d) => {
    const bueno = JSON.parse(fs.readFileSync(path.join(carpeta(d), registros(d)[0]), 'utf8'));
    const renglon = JSON.stringify({ ...bueno, cuadro: { ...bueno.cuadro, aprobacion: 'inventada' } });
    fs.writeFileSync(path.join(carpeta(d), require('../lib/signed-record-folder.js').nombreDe(renglon)), `${renglon}\n`);
  };
  const sinElClickPreparado = (d) => { const antes = registros(d); sinElClick(d); sh(d, 'add', '--', ...registros(d).filter((f) => !antes.includes(f)).map((f) => `.tycon/work-mode-choices/${f}`)); };
  for (const [antes, ya] of [[enOtraRama, 0], [guardadoYCambiado, 0], [sinElClick, 0], [sinElClickPreparado, 1]]) {
    const c = cierrePorMarker(t, { fechas: [true, true], previo: elige('Funcionalidad nueva'), antes });
    assert.notStrictEqual(c.r.status, 0, `${antes.name}: ${c.salida}`);
    assert.match(c.salida, /BLOQUEADO[^\n]*sin declarar[\s\S]*work-mode-choices/, antes.name);
    assert.strictEqual(preparados(c).length, ya, antes.name);
  }
  // el modo elegido en otra máquina, que llega en un commit con el trabajo ya abierto acá: frena, y el cartel dice qué pasó
  // y la salida, que no es revertirlo; sumado al File List de la historia, cierra y va en el pedido
  let suyo = null;
  const deOtraMaquina = cierrePorMarker(t, { fechas: [true, true], previo: elige('Funcionalidad nueva'), antes: (d) => {
    const antes = registros(d);
    sinElClick(d);
    suyo = `.tycon/work-mode-choices/${registros(d).find((f) => !antes.includes(f))}`;
    sh(d, 'add', '--', suyo);
    sh(d, 'commit', '-q', '-m', 'el modo, elegido en la otra máquina');
  } });
  assert.notStrictEqual(deOtraMaquina.r.status, 0, deOtraMaquina.salida);
  assert.match(deOtraMaquina.salida, /el modo se eligió en otra[^\n]*No lo reviertas[^\n]*sumalo al File List/);
  fs.appendFileSync(path.join(deOtraMaquina.repo, 'specs', 'story-9.9-foto.md'), `\n## Dev Agent Record\n\n### File List\n\n- \`${suyo}\`\n`);
  const otraVez = deOtraMaquina.correr([path.join(__dirname, '..', 'marker.js'), 'complete-step', 'prepare-commit', '--out-of-order']);
  assert.strictEqual(otraVez.status, 0, otraVez.stderr);
  const cerrado = JSON.parse(fs.readFileSync(path.join(deOtraMaquina.home, '.claude', '.tycon-pipeline', 'active', 's-foto.json'), 'utf8'));
  assert.ok(sh(deOtraMaquina.repo, 'ls-tree', '-r', '--name-only', cerrado.prepareCommitHuellas[0].arbol).includes(suyo), 'en la foto del pedido');
  // otro git tiene tomado lo que se prepara: el registro no entra al commit, y el cierre lo dice con su causa
  const tomado = cierrePorMarker(t, { fechas: [true, true], previo: elige('Funcionalidad nueva'), antes: (d) => fs.writeFileSync(path.join(d, '.git', 'index.lock'), '') });
  assert.strictEqual(tomado.r.status, 2, tomado.salida);
  assert.match(tomado.salida, /no pude sumar al commit el modo de trabajo \(git add: .*index\.lock/);
});

// 🔴 Falla con: el modo de trabajo cambiado después de la vuelta de revisores contado como código sin revisar: «Preparar»
// pediría otra vuelta, y los humos comparados con main vencerían, por lo que escribe el arnés. O con una constancia de otra
// tanda de la historia tocada a mano que pasa: el cierre sólo corrige y mira la de la suya. Un registro que la vuelta ya
// tenía, cambiado o borrado, la constancia de otra historia, un enlace y otro archivo ahí también cuentan.
test('LoRevisado_ElModoCambiadoDespues_EsPapeleo @story-9.24', { skip: process.platform === 'win32' }, (t) => {
  const c = cierrePorMarker(t, { fechas: [true, true], previo: (d, home) => MR.elegir({ casa: home, dir: d, nombre: 'Mejora' }) });
  assert.strictEqual(c.r.status, 0, c.salida);
  const storyAbs = path.join(c.repo, 'specs', 'story-9.9-foto.md');
  const carpeta = path.join(c.repo, '.tycon', 'work-mode-choices');
  const deCarpeta = (sub = '') => fs.readdirSync(path.join(carpeta, sub)).filter((f) => f.endsWith('.json')).map((f) => path.posix.join('.tycon/work-mode-choices', sub, f));
  const [viejo] = deCarpeta();
  const [constancia] = deCarpeta('historias');
  const abs = path.join(c.repo, constancia);
  const deOtraTanda = require('../lib/run-mode.js').stampPath({ storyPath: storyAbs, tanda: '2' }).file;
  const otraTanda = path.relative(c.repo, deOtraTanda).split(path.sep).join('/');
  fs.writeFileSync(deOtraTanda, `${JSON.stringify({ ...JSON.parse(fs.readFileSync(abs, 'utf8')), tanda: '2' })}\n`);
  const sellar = () => require('../lib/frozen-tree.js').seal(c.repo).tree;
  const revisado = sellar();
  const laDeLaVuelta = JSON.parse(fs.readFileSync(abs, 'utf8'));
  // las dos comparaciones del cierre: contra lo que vieron los revisores, y si un humo comparado con main sigue valiendo
  const loQueCambio = (batch = null, sello = revisado) => {
    const r = require('../lib/reviewed-diff.js').comparar({ marker: { ...c.marcador, batch }, v: { repos: [{ repo: c.repo, tree: sello }] }, storyAbs, stateDir: c.base, cierre: null });
    assert.ok(!r.error, r.error);
    const humo = require('../lib/compare-previous.js').delCodigoDeAhora([{ resultado: 'igual', repo: c.repo, sello }], storyAbs, batch);
    assert.deepStrictEqual([humo.vigentes.length, humo.sinComparar], [r.distintos.length ? 0 : 1, []], 'el humo vence por lo mismo');
    return [r.distintos.map((x) => x.f).sort(), r.papeleo.sort()];
  };
  MR.elegir({ casa: c.home, dir: c.repo, nombre: 'Funcionalidad nueva' });
  const n = c.correr([path.join(__dirname, '..', 'pipeline.js'), 'next']);
  assert.strictEqual(n.status, 0, n.stderr + n.stdout);
  const nuevo = deCarpeta().find((f) => f !== viejo);
  assert.deepStrictEqual(loQueCambio(), [[], [constancia, nuevo].sort()]);
  assert.deepStrictEqual(loQueCambio('2')[0], [constancia], 'al cerrar otra tanda, ésta es la ajena');
  // el mismo modo, elegido otra vez: cada elección escribe un registro nuevo, nunca pisa uno
  const laDeAntes = fs.readFileSync(abs, 'utf8');
  MR.elegir({ casa: c.home, dir: c.repo, nombre: 'Funcionalidad nueva' });
  assert.strictEqual(c.correr([path.join(__dirname, '..', 'pipeline.js'), 'next']).status, 0);
  assert.notStrictEqual(fs.readFileSync(abs, 'utf8'), laDeAntes, 'la constancia se reescribe');
  assert.deepStrictEqual(loQueCambio(), [[], [constancia, ...deCarpeta().filter((f) => f !== viejo)].sort()]);
  assert.strictEqual(deCarpeta().length, 3);
  // de la suya sólo se perdona el modo elegido: cuentan lo que sumaron las reglas, la base, un dato que el arnés todavía no
  // escribe, el mismo modo con otros pasos, que no se pueda leer y que ya no esté
  const deAhora = JSON.parse(fs.readFileSync(abs, 'utf8'));
  const dejar = (j) => fs.writeFileSync(abs, `${JSON.stringify(j)}\n`);
  const base = 'b'.repeat(40);
  for (const [que, j] of [['sumados', { ...deAhora, sumados: ['reviewers', 'findings'] }], ['base', { ...deAhora, base }], ['un dato inventado', { ...deAhora, inventado: 1 }],
    ['el mismo modo, tocada', { ...laDeLaVuelta, pasos: [] }], ['ilegible', '{']]) {
    if (j === '{') fs.writeFileSync(abs, j); else dejar(j);
    assert.ok(loQueCambio()[0].includes(constancia), que);
  }
  const rota = sellar(); // la última del recorrido, la ilegible: así la vieron los revisores
  dejar(deAhora);
  assert.deepStrictEqual(loQueCambio(null, rota), [[constancia], []], 'ilegible en lo que vieron los revisores');
  fs.chmodSync(abs, 0o755);
  assert.ok(loQueCambio()[0].includes(constancia), 'con permiso de ejecución');
  fs.rmSync(abs);
  assert.ok(loQueCambio()[0].includes(constancia), 'borrada');
  // la que recién aparece puede traer su base; ni lo que sumaron las reglas ni un dato inventado
  const sinElla = sellar();
  fs.symlinkSync(path.join(c.repo, nuevo), abs);
  assert.deepStrictEqual(loQueCambio(null, sinElla), [[constancia], []], 'un enlace');
  fs.rmSync(abs);
  const { registro: _r, ...sinRegistro } = deAhora;
  for (const [que, j, cuenta] of [['nueva', deAhora, false], ['nueva con base', { ...deAhora, base }, false], ['nueva con sumados', { ...deAhora, base, sumados: ['reviewers', 'findings'] }, true],
    ['nueva con un dato inventado', { ...deAhora, inventado: 1 }, true], ['nueva sin su registro', sinRegistro, true]]) {
    dejar(j);
    assert.deepStrictEqual(loQueCambio(null, sinElla), cuenta ? [[constancia], []] : [[], [constancia]], que);
  }
  // con la misma base y lo mismo sumado, cambiar el modo sigue sin pedir otra vuelta
  dejar({ ...laDeLaVuelta, sumados: ['reviewers', 'findings'], base });
  const conDatos = sellar();
  dejar({ ...deAhora, sumados: ['reviewers', 'findings'], base });
  assert.deepStrictEqual(loQueCambio(null, conDatos), [[], [constancia]]);
  dejar(deAhora);
  // la de otra tanda, tocada a mano: sin «Probar en vivo», para que la historia pase a hecha sin probarla
  const buena = fs.readFileSync(deOtraTanda, 'utf8');
  fs.writeFileSync(deOtraTanda, `${JSON.stringify({ ...JSON.parse(buena), pasos: [] })}\n`);
  assert.deepStrictEqual(loQueCambio()[0], [otraTanda]);
  fs.writeFileSync(deOtraTanda, buena);
  // el registro de antes, cambiado o borrado; la constancia de otra historia, un enlace y otro archivo en la carpeta
  fs.appendFileSync(path.join(c.repo, viejo), '\n');
  fs.writeFileSync(path.join(carpeta, 'historias', 'otra.json'), `${JSON.stringify({ ...JSON.parse(fs.readFileSync(abs, 'utf8')), historia: 'specs/story-1.1.md' })}\n`);
  fs.symlinkSync(abs, path.join(carpeta, `${'a'.repeat(64)}.json`));
  fs.writeFileSync(path.join(carpeta, 'nota.md'), 'x\n');
  fs.copyFileSync(path.join(c.repo, nuevo), path.join(carpeta, 'mano.json'));
  const otros = [`.tycon/work-mode-choices/${'a'.repeat(64)}.json`, '.tycon/work-mode-choices/historias/otra.json', '.tycon/work-mode-choices/mano.json', '.tycon/work-mode-choices/nota.md'];
  assert.deepStrictEqual(loQueCambio()[0], [viejo, ...otros].sort());
  fs.rmSync(path.join(c.repo, viejo));
  assert.deepStrictEqual(loQueCambio()[0], [viejo, ...otros].sort());
});

// 🔴 Falla con: la constancia del modo de la historia, donde el portón lee qué controles pedir, tocada a mano y guardada en
// el pedido. El cierre la reescribe como la escribe el arnés (run-mode.js `sync`); si no puede, porque ni ella ni el
// registro que la respalda se dejan leer, frena (`checkStamp`).
test('PrepararElPedido_ConstanciaDelModoTocadaAMano_NoLlegaAlPedido @story-9.24', { skip: process.platform === 'win32' }, (t) => {
  const previo = (d, home) => MR.elegir({ casa: home, dir: d, nombre: 'Mejora' });
  const carpeta = (d) => path.join(d, '.tycon', 'work-mode-choices');
  const suya = (d) => path.join(carpeta(d), 'historias', fs.readdirSync(path.join(carpeta(d), 'historias'))[0]);
  const menosPasos = (j) => ({ ...j, pasos: j.pasos.filter((p) => p !== 'reviewers') });
  let buena = null;
  for (const mano of [menosPasos, (j) => ({ ...j, nombre: 'Urgencia' }), (j) => ({ ...j, en: '2026-01-01T00:00:00.000Z' })]) {
    const c = cierrePorMarker(t, { fechas: [true, true], previo, antes: (d) => { buena = fs.readFileSync(suya(d), 'utf8'); fs.writeFileSync(suya(d), `${JSON.stringify(mano(JSON.parse(buena)))}\n`); } });
    assert.strictEqual(c.r.status, 0, c.salida);
    const rel = path.relative(c.repo, suya(c.repo)).split(path.sep).join('/');
    assert.strictEqual(sh(c.repo, 'show', `${c.marcador.prepareCommitHuellas[0].arbol}:${rel}`), buena.trim(), 'en la foto va la del arnés');
  }
  const sin = cierrePorMarker(t, { fechas: [true, true], previo, antes: (d) => {
    for (const f of fs.readdirSync(carpeta(d)).filter((x) => x.endsWith('.json'))) fs.writeFileSync(path.join(carpeta(d), f), '{');
    fs.writeFileSync(suya(d), '{');
  } });
  assert.strictEqual(sin.r.status, 2, sin.salida);
  assert.match(sin.salida, /la constancia del modo no vale/);
  // antes de comparar lo que se guarda con lo revisado, que perdona la constancia: si alguien los da vuelta, nadie la mira
  assert.match(cierrePorMarker(t).salida, /lo que se guarda con lo revisado/, 'esa comparación lo dice cuando corre');
  assert.doesNotMatch(sin.salida, /lo que se guarda con lo revisado/);
});

// 🔴 Falla con: un modo cambiado a mitad de camino por uno que pide más, y «Preparar» cerrado sin lo que ese modo suma
test('PrepararElPedido_ModoQuePideMas_NoCierraSinSusPasos @story-9.24', { skip: process.platform === 'win32' }, (t) => {
  const elige = (nombre) => (d, home) => MR.elegir({ casa: home, dir: d, nombre });
  const hechos = require('../lib/run-mode.js').stepsFor(MR.fabrica('improvement')).filter((p) => p !== 'prepare-commit');
  const o = { fechas: [true, true], orden: [], previo: elige('Mejora'), extra: { stepsCompleted: hechos, stepsPending: ['prepare-commit'], adversarialSkip: undefined, dodRuntimeChecked: false, dodRuntimeEvidence: null } };
  const igual = cierrePorMarker(t, o);
  assert.strictEqual(igual.r.status, 0, igual.salida);
  const mas = cierrePorMarker(t, { ...o, antes: elige('Funcionalidad nueva') });
  assert.strictEqual(mas.r.status, 2, mas.salida);
  assert.match(mas.salida, /el pase adversarial no está atendido/);
  assert.match(mas.salida, /«Probar en vivo» no se ejecutó/);
  assert.ok(!mas.marcador.stepsCompleted.includes('prepare-commit'), mas.salida);
});

// 🔴 Falla con: un hermano que la historia no toca, y que sólo tiene archivos sueltos de antes, frenando el cierre (el
// checkout compartido de otro repo con 123 archivos sin seguir, T-1200). Con un cambio propio, o tocado por la ejecución,
// sus sueltos se siguen mirando.
test('T1200-SinSeguirEnLaFoto_HermanoNoTocado_NoFrena', { skip: process.platform === 'win32' }, (t) => {
  const { sinSeguirEnLaFoto } = require('../lib/marker-complete-step.js');
  const hermano = repo(t);
  sh(hermano, 'add', 'app.js');
  sh(hermano, 'commit', '-q', '-m', 'app');
  sh(hermano, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  fs.writeFileSync(path.join(hermano, 'viejo.txt'), 'de antes\n');
  const desde = new Date(Date.now() + 60 * 1000).toISOString();
  const foto = () => [SO.huella(hermano)];
  assert.strictEqual(sinSeguirEnLaFoto(foto(), desde, { tocados: new Set() }), null, 'sin nada propio y sin tocar: no frena');
  assert.match(String(sinSeguirEnLaFoto(foto(), desde, { tocados: new Set([hermano]) })), /viejo\.txt/, 'tocado por la ejecución: frena');
  assert.match(String(sinSeguirEnLaFoto(foto(), desde)), /viejo\.txt/, 'sin saber qué toca: frena, como antes');
  fs.writeFileSync(path.join(hermano, 'app.js'), 'module.exports = 2;\n');
  assert.match(String(sinSeguirEnLaFoto(foto(), desde, { tocados: new Set() })), /viejo\.txt/, 'con un cambio propio: frena');
});

/**
 * Un privado adelgazado de juguete con su hermano público declarado, y un gancho que corre `scripts/x.js` del arnés que
 * le toque (`TYCON_GUIDES_DIR` o el «instalado», que no lo trae). `ramaPublica` es la rama del público.
 */
function privadoConPublico(t, ramaPublica) {
  const instalado = tmp(t, 'foto-instalado-');
  fs.mkdirSync(path.join(instalado, 'scripts'));
  const pub = repo(t);
  fs.writeFileSync(path.join(pub, 'version.json'), '{"version":"0.0.0"}\n');
  fs.mkdirSync(path.join(pub, 'scripts'));
  fs.writeFileSync(path.join(pub, 'scripts', 'x.js'), '// el guion nuevo del pedido público\n');
  sh(pub, 'checkout', '-q', '-b', ramaPublica);
  const priv = repo(t);
  for (const [rel, txt] of [['.tycon/internal-forms.json', JSON.stringify({ layout: 'thin' })], ['scripts/ci/overlay-harness.js', '// de juguete\n'],
    ['.tycon/advisors.yaml', `evidence:\n  companion_repos:\n    - ../${path.basename(pub)}\n`], ['specs/story-9.1-la-foto.md', '---\nstory: "9.1"\n---\n']]) {
    fs.mkdirSync(path.dirname(path.join(priv, rel)), { recursive: true });
    fs.writeFileSync(path.join(priv, rel), txt);
  }
  const anota = path.join(instalado, 'uso.txt');
  gancho(t, priv, `d="\${TYCON_GUIDES_DIR:-${instalado}}"; printf '%s' "$d" > ${JSON.stringify(anota)}
[ -f "$d/scripts/x.js" ] || { echo "falta scripts/x.js en $d" >&2; exit 1; }`);
  return { priv, pub, instalado, story: path.join(priv, 'specs', 'story-9.1-la-foto.md'), uso: () => fs.readFileSync(anota, 'utf8') };
}

// 🔴 Falla con: un cierre de «Preparar» que no le pasa la historia a la foto (el guion nuevo de un público en una rama
// que nombra la historia no se encuentra hasta el merge público), que la pasa tal cual sin resolver una ruta relativa, o
// que con una rama que no nombra la historia toma ese público igual.
test('PrepareCommit_PassesStoryToThePhoto @story-8.309 @ac-2 — con la historia, la foto encuentra el público de la rama que la nombra', (t) => {
  const antes = process.env.TYCON_GUIDES_DIR;
  delete process.env.TYCON_GUIDES_DIR;
  t.after(() => { if (antes === undefined) delete process.env.TYCON_GUIDES_DIR; else process.env.TYCON_GUIDES_DIR = antes; });
  // la rama pública se llama distinto que la privada (story/la-prueba) y nombra la historia
  const p = privadoConPublico(t, 'wt/retoma-9.1');
  let r = SO.fotoDelPedido({ repos: [p.priv], story: p.story });
  assert.ok(Array.isArray(r.huellas), `con la historia: ${JSON.stringify(r)}`);
  assert.strictEqual(p.uso(), p.pub, 'corre con el público de la historia');
  // sin la historia, como hoy: el arnés instalado, que no trae el guion
  r = SO.fotoDelPedido({ repos: [p.priv] });
  assert.strictEqual(r.codigo, 2, JSON.stringify(r));
  assert.strictEqual(p.uso(), p.instalado);
  // una rama que no se llama como la privada ni nombra la historia no se toma, aunque venga la historia
  const q = privadoConPublico(t, 'wt/acme-3');
  r = SO.fotoDelPedido({ repos: [q.priv], story: q.story });
  assert.strictEqual(r.codigo, 2, JSON.stringify(r));
  assert.strictEqual(q.uso(), q.instalado);
  // el cierre de «Preparar» le pasa la historia, resuelta como en el resto de marker.js (también relativa al repo), y la
  // sesión de la ejecución: lo que otra sesión viva declara suyo sale de los controles, lo de ésta no
  const marker = require('./lib/marker-source.js')(path.join(__dirname, '..'));
  assert.match(marker, /so\.fotoDelPedido\(\{ repos, story: resolveStoryPath\(marker\.storyPath, marker\) \|\| null, sesion: estado\.SID \|\| null \}\)/);
});

// 🔴 Falla con: un cierre que se cae, o que no toma la foto, cuando el marcador guarda la historia con una ruta relativa.
test('PrepareCommit_RelativeStoryPath_PhotoTaken @story-8.309 @ac-2 — con la ruta de la historia relativa al repo, el paso cierra con su foto', { skip: process.platform === 'win32' }, (t) => {
  const c = cierrePorMarker(t, { extra: { storyPath: path.join('specs', 'story-9.9-foto.md') } });
  assert.strictEqual(c.r.status, 0, c.salida);
  assert.ok((c.marcador.stepsCompleted || []).includes('prepare-commit'), c.salida);
  assert.strictEqual(c.marcador.prepareCommitHuellas[0].arbol, SO.huella(c.repo).arbol);
});

// 🔴 Falla con: un marcador del esquema de números que cierra el paso 8 sin tomar la foto (el pull request frena para
// siempre), o un cierre de otro paso que la toma.
test('8.242-PrepararElPedido_EsquemaViejo_ElPaso8TomaLaFoto @story-8.242 @ac-4', () => {
  const S = require('../lib/steps.js');
  const viejo = { stepsCompleted: ['0', '1', '2', '3', '4', '5', '6', '7'] };
  const nuevo = { stepScheme: S.SCHEME, stepsCompleted: ['start'] };
  assert.strictEqual(S.closesStep(viejo, S.resolveStepArg(viejo, '8').ids || S.resolveStepArg(viejo, '8'), 'prepare-commit'), true);
  assert.strictEqual(S.closesStep(nuevo, ['prepare-commit'], 'prepare-commit'), true);
  assert.strictEqual(S.closesStep(viejo, ['7'], 'prepare-commit'), false);
  assert.strictEqual(S.closesStep(nuevo, ['8'], 'prepare-commit'), false, 'en el esquema nuevo, «8» no es un paso');
  // marker.js toma la foto con la misma pregunta, no con el nombre suelto
  const marker = require('./lib/marker-source.js')(path.join(__dirname, '..'));
  assert.match(marker, /STEPS_LIB\.closesStep\(marker, ids, 'prepare-commit'\)/);
});
