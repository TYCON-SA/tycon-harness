'use strict';
/**
 * save-brake-roots.test.js — adentro de una decisión, el freno de guardar le pregunta a git la raíz de cada carpeta una
 * sola vez (save-ok.js `conRaicesRecordadas`), y decide igual que preguntando cada vez.
 *
 * Cada comando se decide dos veces sobre el mismo estado: con las raíces recordadas (como corre) y preguntando cada vez
 * (`conRaicesRecordadas` cambiado por una que no recuerda). Las dos decisiones tienen que ser la misma. Los comandos son
 * los de save-brake.test.js que cambian según el repo donde corren: el de la corrida, otro repo y una carpeta que no es
 * un repo; con la corrida sin preparar y preparada. Vive aparte de save-brake.test.js porque esa suite es de las bajadas
 * (scripts/tests/slow-suites-goal.json): no se le suman casos.
 *
 *   T1 Raices_MismaDecision     — recordar las raíces no cambia ninguna decisión
 *   T2 Raices_UnaVezPorDecision — recordadas, git contesta una vez por carpeta; la decisión siguiente vuelve a preguntar
 *
 * 🔴 Falla con: una raíz recordada que es la de otra carpeta (el empuje desde otro repo juzgado como de la corrida), una
 *    raíz que se recuerda de una decisión a la siguiente, o un recuerdo que no ahorra preguntas.
 * stable-data: las horas de la corrida son fijas; ninguna se compara con el reloj.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

// Sin arnés instalado packs.default no se puede leer: la suite fija el valor del perfil del equipo, como save-brake.test.js.
process.env.TYCON_PACKS_DEFAULT = 'all';
const BRAKE_LIB = path.join(__dirname, '..', 'lib', 'save-brake.js');
const SO_LIB = path.join(__dirname, '..', 'lib', 'save-ok.js');

const ANTES = '2026-10-29T10:00:00.000Z';
const RAMA = 'story/la-prueba';
const SID = 'ses-freno';
const HASTA_EL_11 = ['start', 'validate-story', 'plan', 'approve-plan', 'implement', 'run-tests', 'reviewers', 'findings', 'prepare-commit'];

const GIT_ENV = { GIT_AUTHOR_NAME: 'p', GIT_AUTHOR_EMAIL: 'p@example.com', GIT_COMMITTER_NAME: 'p', GIT_COMMITTER_EMAIL: 'p@example.com' };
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
function escribir(d, r, c) {
  const f = path.join(d, r);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, c);
}
/** Un repo con `origin` (desnudo, local), `main` empujada y la rama de la story empujada con seguimiento. */
function repoConOrigin(t, nombre) {
  const base = tmp(t, `raices-${nombre}-`);
  const origen = path.join(base, 'origen.git');
  const d = path.join(base, nombre);
  sh(base, 'init', '-q', '--bare', '-b', 'main', origen);
  fs.mkdirSync(d);
  sh(d, 'init', '-q', '-b', 'main');
  escribir(d, 'LEEME.md', 'hola\n');
  escribir(d, 'specs/story-9.99.md', '---\nstory_id: "9.99"\nstatus: in-progress\n---\n');
  sh(d, 'add', '-A');
  sh(d, 'commit', '-q', '-m', 'base');
  sh(d, 'remote', 'add', 'origin', origen);
  sh(d, 'push', '-q', 'origin', 'main');
  sh(d, 'checkout', '-q', '-b', RAMA);
  sh(d, 'push', '-q', '-u', 'origin', RAMA);
  return d;
}
function home(t) {
  const h = tmp(t, 'raices-home-');
  fs.mkdirSync(path.join(h, '.claude', '.tycon-pipeline', 'active'), { recursive: true });
  return h;
}
const marcadorPath = (h) => path.join(h, '.claude', '.tycon-pipeline', 'active', `${SID}.json`);
function corrida(repo, extra = {}) {
  return {
    storyId: '9.99', startedAt: ANTES, sessionId: SID, repoPath: repo, storyPath: path.join(repo, 'specs', 'story-9.99.md'),
    stepScheme: 2, stepsCompleted: ['start', 'validate-story', 'plan', 'approve-plan', 'implement'], stepsPending: ['run-tests'],
    lastTouch: ANTES, ...extra,
  };
}
function preparada(a) {
  const so = require(SO_LIB);
  const m = corrida(a, {
    stepsCompleted: HASTA_EL_11, stepsPending: [], checks: { tests: 'green' }, checksProvenance: { tests: 'test-gate' },
    iterations: { 1: { ts: ANTES } }, stepTimings: { reviewers: { startedAt: ANTES, completedAt: ANTES } },
    adversarialSkip: { motivo: 'LOW', at: ANTES },
  });
  return { ...m, prepareCommitHuellas: so.huellas(so.reposDeLaCorrida({ marker: m })) };
}
const abrir = (h, m) => fs.writeFileSync(marcadorPath(h), JSON.stringify(m, null, 2));

/** La decisión del freno preguntando cada raíz cada vez: la de antes de recordarlas. */
function sinRecordar(fn) {
  const so = require(SO_LIB);
  const recordar = so.conRaicesRecordadas;
  so.conRaicesRecordadas = (f) => f();
  try { return fn(); } finally { so.conRaicesRecordadas = recordar; }
}
/** Cuántas veces `fn` le pregunta a git por la raíz de una carpeta: lo cuenta el rastro de git (`GIT_TRACE`). */
function preguntasDeRaiz(t, fn) {
  const rastro = path.join(tmp(t, 'raices-rastro-'), 'git.log');
  const antes = process.env.GIT_TRACE;
  process.env.GIT_TRACE = rastro;
  try { fn(); } finally { if (antes === undefined) delete process.env.GIT_TRACE; else process.env.GIT_TRACE = antes; }
  let texto = '';
  try { texto = fs.readFileSync(rastro, 'utf8'); } catch (_) { /* ninguna pregunta */ }
  return texto.split('\n').filter((l) => /built-in: git .*rev-parse --show-toplevel/.test(l)).length;
}

// 🔴 Falla con: una raíz recordada que es la de otra carpeta, o que sobrevive a su decisión: el comando de otro repo (o
// de una carpeta sin repo) juzgado como de la corrida, o al revés.
test('Raices_MismaDecision (T1)', (t) => {
  const h = home(t);
  const a = repoConOrigin(t, 'repo');
  const ajeno = repoConOrigin(t, 'ajeno');
  const suelta = tmp(t, 'raices-suelta-');
  const brake = require(BRAKE_LIB);
  const COMANDOS = ['git commit -m x', 'git push origin main', 'gh pr create --fill', `git -C ${ajeno} push origin main`,
    `cd ${ajeno} && git commit -m x`, 'G=git; $G push'];
  // por comando y estado, las decisiones de cada carpeta
  const porCarpeta = new Map();
  for (const [estado, marcador] of [['sin preparar', corrida(a)], ['preparada', preparada(a)]]) {
    abrir(h, marcador);
    // el repo de la corrida, otro repo y una carpeta que no es un repo
    for (const cwd of [a, ajeno, suelta]) {
      for (const command of COMANDOS) {
        const caso = { command, cwd, sid: SID, home: h };
        const antes = sinRecordar(() => brake.decidir(caso));
        const ahora = brake.decidir(caso);
        assert.deepStrictEqual(ahora, antes, `«${command}» desde ${path.basename(cwd)}, ${estado}: la misma decisión`);
        const k = `${estado} ${command}`;
        porCarpeta.set(k, [...(porCarpeta.get(k) || []), JSON.stringify(ahora)]);
      }
    }
  }
  // la matriz tiene decisiones que dependen de la carpeta: si todas fueran iguales, no probaría las raíces
  assert.ok([...porCarpeta.values()].some((ds) => new Set(ds).size > 1), 'ninguna decisión cambia con la carpeta del comando');
});

// 🔴 Falla con: un recuerdo que no ahorra preguntas, o una raíz que se recuerda de una decisión a la siguiente.
test('Raices_UnaVezPorDecision (T2)', (t) => {
  const h = home(t);
  const a = repoConOrigin(t, 'repo');
  const brake = require(BRAKE_LIB);
  abrir(h, corrida(a));
  const caso = { command: 'git push origin main', cwd: a, sid: SID, home: h };
  const sin = preguntasDeRaiz(t, () => sinRecordar(() => brake.decidir(caso)));
  const con = preguntasDeRaiz(t, () => brake.decidir(caso));
  assert.ok(con > 0 && con < sin, `recordadas, menos preguntas: ${con} contra ${sin}`);
  // la decisión siguiente vuelve a preguntar: el repo pudo dejar de serlo entre una y otra
  assert.strictEqual(preguntasDeRaiz(t, () => brake.decidir(caso)), con, 'cada decisión pregunta de nuevo');
});
