'use strict';
// modes-launch-phases.test.js — lo que no cambia con la fecha de los modos de trabajo (scripts/lib/modes-launch.js).
//
// Lo que no se puede perder:
//   · un producto sin configuración propia, con el modo predeterminado de fábrica, da lo mismo que antes de la fecha;
//   · lo que ningún modo apaga corre igual antes de la fecha, en los días de aviso y después: el freno de producción y de
//     las credenciales, el de lo que no se deshace, los revisores de lo que cambia quién ve qué dato o borra datos, y la CI.
//
// La comparación de todos los casos del laboratorio es la segunda pasada de `product-lab.js --with-mode`, que corre
// run-mode.test.js; acá va el caso que abre un trabajo, en cada fase.
//
// stable-data: las fechas se fijan en cada proceso; la fase `aviso` va dos días adelante de hoy. Casas y repos temporales,
// sin red.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const SCRIPTS = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts');
const LAUNCH = path.join(ROOT, 'scripts', 'lib', 'modes-launch.js');
const ML = require(LAUNCH);
const lab = require('./lib/product-lab.js');
const MR = require('../../skills/tycon-pipeline/scripts/tests/lib/mode-run.js');
const { casaDePrueba } = require('../lib/lab-home.js');

const PHASES = ['antes', 'aviso', 'salida'];
const house = casaDePrueba('modes-phases');
process.on('exit', () => { house.limpiar(); MR.limpiar(); });

/** Corre `fn` en este proceso con las fechas de `phase` y las deja como estaban. */
function inPhase(phase, fn) {
  const before = { ...ML };
  Object.assign(ML, lab.fechasDeLaFase(phase));
  try { return fn(phase); } finally { Object.assign(ML, before); }
}
// cada proceso anota acá la fase con que corrió: sin eso, una fecha que no llega daría verde sin medir nada
const SEEN = path.join(house.dir, 'phases-seen');
/** El renglón que pone las fechas de `phase` en un proceso y anota la fase que ve ahí un producto. */
const setAndNote = (phase) => `Object.assign(require(${JSON.stringify(LAUNCH)}), ${JSON.stringify(lab.fechasDeLaFase(phase))}); `
  + `require('fs').appendFileSync(${JSON.stringify(SEEN)}, require(${JSON.stringify(LAUNCH)}).phase(null) + '\\n');`;
/** Corre `fn` y devuelve las fases con que corrieron los procesos que lanzó, sin repetir. */
function phasesSeen(fn) {
  fs.writeFileSync(SEEN, '');
  fn();
  return [...new Set(fs.readFileSync(SEEN, 'utf8').split('\n').filter(Boolean))].sort();
}
/** El entorno de un guion que carga antes las fechas de `phase`. */
function envIn(phase) {
  const pre = path.join(house.dir, `dates-${phase}.js`);
  fs.writeFileSync(pre, `${setAndNote(phase)}\n`);
  return { ...house.env, NODE_OPTIONS: `--require ${JSON.stringify(pre)}` };
}
const labCase = (id, options) => lab.correrCasos({ solo: [id], tmp: house.tmp, ...options }).resultados[0];

test('ProductLab_Fases_AbrirUnTrabajoDaLoMismo @story-9.24 @ac-14', () => {
  const open = (options) => {
    const r = labCase('arreglo-en-dos-hermanos', options);
    assert.deepEqual([r.estado, r.motivo], ['ok', ''], JSON.stringify(options));
    return r.detalle.pedido.salida;
  };
  const asks = /el modo no quedó elegido/;
  for (const fase of ['antes', 'aviso']) assert.doesNotMatch(open({ fase }), /modo de trabajo/, fase);
  assert.doesNotMatch(open({ fase: 'salida', conModo: true }), asks, 'con el predeterminado de fábrica no pregunta');
  // la fecha llega de verdad a los comandos del laboratorio: cumplida y sin modo elegido, muestra el cuadro, y abre igual
  assert.match(open({ fase: 'salida' }), asks);
});

test('CompareMatrix_Fases_NingunaHistoriaCambia @story-9.24 @ac-14', () => {
  // dos versiones del arnés que son ésta, cada una con sus fechas puestas mientras calcula
  const version = (phase) => {
    const dir = path.join(house.dir, `harness-${phase}`);
    const file = path.join(dir, 'skills', 'tycon-pipeline', 'scripts', 'runtime-matrix.js');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `const matrix = require(${JSON.stringify(path.join(SCRIPTS, 'runtime-matrix.js'))});
exports.compute = (o) => { ${setAndNote(phase)} return matrix.compute(o); };\n`);
    return dir;
  };
  lab.conBase({ tmp: house.tmp }, (base) => {
    for (const phase of ['aviso', 'salida']) {
      let r;
      const seen = phasesSeen(() => {
        r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'tools', 'compare-matrix.js'), '--before', version('antes'), '--after', version(phase),
          '--repo', `historias=${base.repos['Lab-Historias']}`, '--json'], { encoding: 'utf8', env: base.entorno(), windowsHide: true });
      });
      assert.deepEqual(seen, ['antes', phase], 'cada versión calculó en su fase');
      assert.equal(r.status, 0, r.stderr);
      const { total } = JSON.parse(r.stdout);
      assert.equal(total.historias, 2);
      assert.equal(total.verdeIgual, 1, `la que tiene evidencia sigue en verde: ${r.stdout}`);
      assert.equal(total.rojoARojoIgual, 1, `la que no tiene sigue en rojo: ${r.stdout}`);
    }
  });
});

test('CambioChico_EnSalida_UnaMigracionPideLosRevisoresIgual @story-9.24 @ac-14 @ac-17', () => {
  const before = labCase('migracion-sin-modo', { fase: 'antes' });
  const after = labCase('migracion-en-cambio-chico', { fase: 'salida' });
  const loose = labCase('sql-suelto-en-cambio-chico', { fase: 'salida' });
  for (const r of [before, after, loose]) assert.deepEqual([r.id, r.estado, r.motivo], [r.id, 'ok', '']);
  assert.equal(after.detalle.guardar.dijo, before.detalle.guardar.dijo, 'el freno dice lo mismo que antes de la fecha');
});

test('NingunModoApaga_ProduccionCredencialesNiLoQueNoSeDeshace @story-9.24 @ac-17', () => {
  const host = 'acme-sql.database.windows.net';
  const product = path.join(house.repos, 'backend-acme');
  fs.mkdirSync(path.join(product, '.git'), { recursive: true });
  fs.mkdirSync(path.join(product, '.tycon'), { recursive: true });
  fs.writeFileSync(path.join(product, '.tycon', 'production.json'), JSON.stringify({ servers: [{ host, environment: 'production', keychain: 'tycon-prod-acme' }] }));
  const hooks = path.join(ROOT, 'scripts', 'hooks');
  const guards = { production: [process.execPath, path.join(hooks, 'prod-access-guard.js')], undo: ['bash', path.join(hooks, 'safety-guard-pre.sh')] };
  const commands = [['production', `sqlcmd -S ${host} -Q "select 1"`, /PRODUCCI/], ['production', 'security find-generic-password -s tycon-prod-acme -w', /PRODUCCI/],
    ['undo', 'rm -rf /', /safety-guard/], ['undo', 'sqlcmd -S localhost -Q "DROP DATABASE acme"', /safety-guard/]];
  for (const [guard, command, says] of commands) {
    const answers = PHASES.map((phase) => {
      const input = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: product, session_id: `phase-${phase}` });
      let r;
      const seen = phasesSeen(() => { r = spawnSync(guards[guard][0], [guards[guard][1]], { input, encoding: 'utf8', windowsHide: true, env: { ...envIn(phase), TYCON_PROD_SESSION_SINCE: '0' } }); });
      assert.deepEqual(seen, [phase], `${command}: el freno corrió en su fase`);
      assert.equal(r.status, 2, `${phase}: ${command}\n${r.stderr}`);
      assert.match(r.stderr, says, `${phase}: ${command}`);
      return r.stderr.split(`phase-${phase}`).join('');
    });
    assert.equal(new Set(answers).size, 1, `${command}: dice lo mismo en las tres fases`);
  }
});

test('NingunModoApaga_LosRevisoresDeQuienVeQueDato @story-9.24 @ac-17', () => {
  const RM = require(path.join(SCRIPTS, 'lib', 'run-mode.js'));
  const R = MR.repoDePrueba();
  const base = MR.git(R.dir, 'rev-parse', 'HEAD');
  fs.writeFileSync(path.join(R.dir, 'src', 'permisos.sql'), 'GRANT SELECT ON Clientes TO invitado;\n');
  const signals = [{ id: 'permisos-sql', strength: 'strong', pattern: '\\bGRANT\\b', files: ['**/*.sql'], says: 'cambia un permiso de la base' }];
  const marker = { storyId: '9.9', repoPath: R.dir, stepsCompleted: ['start', 'implement', 'run-tests'], stepsPending: ['prepare-commit'],
    workMode: RM.workModeOf({ copia: MR.fabrica('small-change'), modo: 'small-change', nombre: 'Cambio chico', huella_modo: 'x', tanda: null }) };
  assert.ok(!marker.workMode.pasos.includes('reviewers'), 'el modo no los trae');
  for (const phase of PHASES) {
    const pending = inPhase(phase, () => RM.addCore(marker, RM.buscarEnCorrida({ repo: R.dir, base, hermanos: [] }, signals).hallazgos, { log: () => {} }).stepsPending);
    assert.deepEqual(pending, ['reviewers', 'findings', 'prepare-commit'], phase);
  }
});

test('NingunModoApaga_LaCI @story-9.24 @ac-17', () => {
  // qué pruebas corren y qué trabajos tiene la CI no se decide con el modo
  const workflows = path.join(ROOT, '.github', 'workflows');
  const files = [...fs.readdirSync(workflows).map((f) => path.join(workflows, f)), ...['public-ci.sh', 'suites-for-change.js'].map((f) => path.join(ROOT, 'scripts', 'ci', f))];
  assert.ok(files.length > 4, 'miró la CI');
  for (const f of files) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /work-mode-(choice|gate)|modes-launch\.js|run-mode\.js|workMode/, path.basename(f));
  // y el portón de cada pedido frena lo mismo: una historia terminada sin su evidencia ni sus revisores
  const gate = require(path.join(ROOT, 'scripts', 'ci', 'tycon-ci-gate.js'));
  const R = MR.repoDePrueba();
  const base = MR.git(R.dir, 'rev-parse', 'HEAD');
  fs.writeFileSync(R.story, fs.readFileSync(R.story, 'utf8').replace('status: ready-for-dev', 'status: done'));
  MR.git(R.dir, 'commit', '-q', '-am', 'historia terminada');
  for (const phase of PHASES) {
    const found = inPhase(phase, () => gate.revisar({ repo: R.dir, base }).hallazgos.map((h) => h.regla).sort());
    assert.deepEqual(found, ['sin-constancia-de-revisores', 'sin-evidencia-de-cierre'], phase);
  }
});
