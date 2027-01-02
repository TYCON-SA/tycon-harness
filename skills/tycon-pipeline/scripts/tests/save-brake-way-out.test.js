'use strict';
/**
 * save-brake-way-out.test.js — el pedido sin preparar, cuando no es de la historia (el arreglo que destraba su cierre, por
 * ejemplo), dice la salida en una línea: la coordinadora cierra la ejecución con el comando exacto. El freno no se afloja.
 *
 * Vive aparte de save-brake.test.js porque esa suite es de las bajadas (scripts/tests/slow-suites-goal/): no se le
 * suman casos. Laboratorio por prueba: una HOME vacía, un repo con su `origin` (un repo desnudo local) y la rama de la
 * story empujada con seguimiento, y el marcador de la corrida en el estado de esa HOME; el freno se llama directo.
 *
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

const ANTES = '2026-10-29T10:00:00.000Z';
const RAMA = 'story/la-prueba';
const SID = 'ses-freno';
const SIN_PREPARAR = /el pull request sale después de preparar/;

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
function repoConOrigin(t, nombre = 'repo') {
  const base = tmp(t, `salida-${nombre}-`);
  const origen = path.join(base, 'origen.git');
  const d = path.join(base, nombre);
  spawnSync('git', ['init', '-q', '--bare', '-b', 'main', origen]);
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

/** La HOME vacía de la prueba, con la carpeta del estado. */
function home(t) {
  const h = tmp(t, 'salida-home-');
  fs.mkdirSync(path.join(h, '.claude', '.tycon-pipeline', 'active'), { recursive: true });
  return h;
}

/** Abre la corrida de prueba sobre `repo`, con «Ejecutar las pruebas» sin cerrar. */
function abrir(h, repo) {
  const m = {
    storyId: '9.99', startedAt: ANTES, sessionId: SID, repoPath: repo, storyPath: path.join(repo, 'specs', 'story-9.99.md'),
    stepScheme: 2, stepsCompleted: ['start', 'validate-story', 'plan', 'approve-plan', 'implement'], stepsPending: ['run-tests'],
    lastTouch: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(h, '.claude', '.tycon-pipeline', 'active', `${SID}.json`), JSON.stringify(m, null, 2));
}
const decide = (h, command, cwd) => require(BRAKE_LIB).decidir({ command, cwd, sid: SID, home: h });

// 🔴 Falla con: el pedido sin preparar que frena sin decir la salida cuando no es de la historia (el arreglo que destraba
// su cierre, por ejemplo): la coordinadora cierra la ejecución con el comando exacto, en una línea. El freno no se afloja.
test('PedidoSinPreparar_DiceLaSalidaSiNoEsDeLaHistoria', (t) => {
  const h = home(t);
  const a = repoConOrigin(t);
  const otro = repoConOrigin(t, 'otro');
  abrir(h, a);
  for (const cwd of [a, otro]) {
    const r = decide(h, 'gh pr create --fill', cwd) || {};
    assert.match(r.texto || '', SIN_PREPARAR, JSON.stringify(r));
    const salida = (r.texto || '').split('\n').filter((l) => /no es de la historia 9\.99/.test(l));
    assert.strictEqual(salida.length, 1, r.texto);
    assert.ok(salida[0].includes(`marker.js" clear-session ${SID}`), salida[0]);
  }
  // con un empuje a una rama compartida antes del pedido en la misma línea, la salida también aparece
  assert.match((decide(h, 'git push origin main && gh pr create --fill', a) || {}).texto || '', /no es de la historia 9\.99/);
  // el empuje a una rama compartida no lleva la salida: no es un pedido
  assert.doesNotMatch((decide(h, 'git push origin main', a) || {}).texto || '', /no es de la historia/);
});

// 🔴 Falla con: el `-c` de lo que recibe un guion después de `--` tomado como el del shell que corre el guion. Medir un
// criterio con `smoke-run.sh … -- bash -c '…'` pedía permiso para guardar sin guardar nada. Lo que guarda, lo que no se
// lee y lo que llega por otro lado siguen preguntando.
test('ElComandoQueRecibeUnGuion_SeLeeComoSiEstuvieraSolo', (t) => {
  const h = home(t);
  const a = repoConOrigin(t);
  abrir(h, a);
  const medir = (cmd) => decide(h, cmd.replace('MEDIR', "bash guiones/smoke-run.sh evidencia specs/story-9.99.md --acs 2 --pass-if 'es la misma hora' --"), a);
  for (const cmd of ["MEDIR bash -c 'true'", "MEDIR sh -c 'curl -s localhost:3000/hora; sleep 2; curl -s localhost:3000/hora'", "MEDIR env X=1 timeout 5 bash -lc 'echo $X'",
    'MEDIR grep -c hola src/uno.js', "MEDIR python3 -c 'print(1)'"]) assert.strictEqual(medir(cmd), null, cmd);
  for (const cmd of ["MEDIR bash -c 'git push'", "MEDIR bash -c 'git add -A && git commit -m x'", "MEDIR bash -c 'gh pr create --fill'", "MEDIR bash -c 'bash -c \"git push\"'",
    'MEDIR bash -c "$X"', "MEDIR bash -c '$X push'", 'MEDIR bash -c "$(cat x)"', 'MEDIR bash -c', "MEDIR python3 -c 'import os; os.system(\"git push\")'",
    "echo push | xargs MEDIR bash -c 'git \"$@\"'", "bash guiones/smoke-run.sh bash -c 'true'",
    // el `-c` que recibe el guion antes de su `--` no es de lo que va después: nadie lo leyó
    "bash guiones/retry.sh -c 'gh pr create --fill' -- 3", "bash guiones/retry.sh -c 'git push origin main' -- true", "bash -x guiones/retry.sh bash -c 'git push' -- true",
    "bash guiones/retry.sh 'git push origin main' -- bash -c 'true'", 'bash -s -- bash -c true', 'bash -c "$X" guion.sh -- true']) {
    assert.match((medir(cmd) || {}).pregunta || '', /no pude leer este comando/, cmd);
  }
});

// 🔴 Falla con: el freno de la lista al guardar que no dice cómo sacar del cambio lo que una prueba regrabó: la sesión
// cerraba el carril y pedía otro, otra firma del dueño, cuando `git restore` solo ya lo deja (T-1342). En los dos perfiles.
test('FueraDeLaLista_DiceComoDevolverALaBase', () => {
  for (const harness of [true, false]) {
    const texto = require(BRAKE_LIB).textoFueraDeLaLista({ harness, archivos: ['/r/capturas/a.png'] });
    assert.match(texto, /`git restore -- <ruta o carpeta>`,\n {2}corrido solo/, texto);
    assert.match(texto, /sin otra firma/, texto);
  }
});

// 🔴 Falla con: ofrecer `git restore` sin firma para un archivo que está en otra carpeta que la de la sesión: ahí el
// freno no lo deja (borraría lo que otra sesión no guardó), y la salida mandaba a un comando que frena (T-1519).
test('FueraDeLaLista_EnOtraCarpeta_DiceQueElRestoreNoVale', () => {
  const fs = require('fs');
  const os = require('os');
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'otra-carpeta-')));
  const [own, other] = ['propio', 'ajeno'].map((n) => { const d = path.join(raiz, n); require('child_process').execFileSync('git', ['init', '-q', '-b', 'main', d], { windowsHide: true }); return d; });
  const lib = require(BRAKE_LIB);
  for (const harness of [true, false]) {
    const texto = lib.textoFueraDeLaLista({ harness, archivos: [path.join(other, 'azure-pipelines.yml')], copia: own });
    assert.match(texto, /están en otra carpeta que la de esta sesión: ahí el `git restore` sin firma no vale/, texto);
    assert.match(texto, /sesión parada en ese repo/, texto);
    assert.ok(texto.includes(other), texto);
    // lo de la carpeta propia no lleva ese renglón, tampoco sin saber la carpeta
    for (const args of [{ archivos: [path.join(own, 'a.png')], copia: own }, { archivos: [path.join(other, 'a.png')] }]) {
      assert.doesNotMatch(lib.textoFueraDeLaLista({ harness, ...args }), /otra carpeta que la de esta sesión/);
    }
  }
});
