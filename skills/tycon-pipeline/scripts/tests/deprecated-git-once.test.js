'use strict';

/**
 * deprecated-git-once.test.js — el freno de lo deprecado le pregunta a git una vez por carpeta y por repo en cada
 * comando, no una vez por destino; y la lectura de un comando que se reusa entre rutas no se confunde de comando.
 *
 * Con la máquina cargada, cada llamada a git tarda: un comando que escribía en 60 archivos del mismo repo hacía 120
 * llamadas y el freno de escrituras no llegaba a contestar en su tope de 50 s.
 *
 * Cada caso con su casa de prueba y su carpeta de estado: nada toca el estado de la máquina.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPTS = path.resolve(__dirname, '..');
const { casaDePrueba } = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'lab-home.js'));

function corral(t) {
  const casa = casaDePrueba('deprecated-git-once');
  t.after(casa.limpiar);
  const raiz = fs.realpathSync(casa.dir);
  const env = { ...casa.env, GIT_AUTHOR_DATE: '2026-10-22T12:00:00Z', GIT_COMMITTER_DATE: '2026-10-22T12:00:00Z' };
  const git = (dir, ...args) => spawnSync('git', ['-C', dir, '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...args], { stdio: 'ignore', env, windowsHide: true });
  const repo = path.join(raiz, 'repo');
  const estado = path.join(raiz, 'estado');
  for (const d of [path.join(repo, '.tycon'), path.join(repo, 'src', 'legacy'), estado]) fs.mkdirSync(d, { recursive: true });
  git(repo, 'init', '-q', '-b', 'main', '.');
  fs.writeFileSync(path.join(repo, '.tycon', 'advisors.yaml'), [
    'deprecated:', '  edit: warn', '  paths:', '    - path: "src/legacy/**"', '      level: frozen', '      reason: "reemplazado por src/billing"', '',
  ].join('\n'));
  fs.writeFileSync(path.join(repo, 'src', 'legacy', 'viejo.js'), 'x\n');
  git(repo, 'add', '-A');
  git(repo, '-c', 'user.email=b@b', '-c', 'user.name=b', 'commit', '-q', '-m', 'base');
  // lo que corre el hijo antes de cargar el freno: cuenta las llamadas a git, sin cambiarlas
  const contador = path.join(raiz, 'count-git.js');
  fs.writeFileSync(contador, [
    "'use strict';",
    "const cp = require('child_process');",
    'const calls = [];',
    "for (const name of ['execFileSync', 'spawnSync']) {",
    '  const orig = cp[name];',
    "  cp[name] = function (bin, args, ...rest) { if (/(^|[\\\\/])git(\\.exe)?$/i.test(String(bin))) calls.push((args || []).join(' ')); return orig.call(this, bin, args, ...rest); };",
    '}',
    "process.on('exit', () => { process.stdout.write('\\nGIT_CALLS ' + JSON.stringify(calls) + '\\n'); });",
    '',
  ].join('\n'));
  return { raiz, repo, env, estado, contador };
}

/** Corre el freno de lo deprecado por la terminal en un hijo y devuelve lo que decidió y las llamadas a git. */
function porLaTerminal(c, cmd) {
  const guion = [
    "'use strict';",
    `const dep = require(${JSON.stringify(path.join(SCRIPTS, 'on-deprecated-edit.js'))});`,
    "const path = require('path');",
    `const repo = ${JSON.stringify(c.repo)};`,
    `const r = dep.porLaTerminal({ cmd: ${JSON.stringify(cmd)}, cwd: repo, sessionId: 'sesion-git-una-vez', stateDir: ${JSON.stringify(c.estado)},`,
    "  destinos: (texto) => [...texto.matchAll(/> (\\S+)/g)].map((m) => path.join(repo, m[1])) });",
    "process.stdout.write('RESULT ' + JSON.stringify(r) + '\\n');",
    '',
  ].join('\n');
  const archivo = path.join(c.raiz, 'run.js');
  fs.writeFileSync(archivo, guion);
  const r = spawnSync(process.execPath, ['-r', c.contador, archivo], {
    encoding: 'utf8', windowsHide: true, env: c.env, timeout: 60000,
  });
  const resultado = (r.stdout.match(/^RESULT (.*)$/m) || [])[1];
  const llamadas = (r.stdout.match(/^GIT_CALLS (.*)$/m) || [])[1];
  assert.ok(resultado && llamadas, `el hijo no contestó: ${r.stderr}`);
  return { resultado: JSON.parse(resultado), llamadas: JSON.parse(llamadas) };
}

// T1 MuchosDestinosEnUnRepo_UnaLlamadaPorCarpetaYPorRepo
// 🔴 Falla con: preguntarle a git la raíz del repo y si hay HEAD una vez por cada destino del comando.
test('T1 MuchosDestinosEnUnRepo_UnaLlamadaPorCarpetaYPorRepo — 40 destinos del mismo repo, git una vez', (t) => {
  const c = corral(t);
  const renglones = [];
  for (let i = 0; i < 40; i++) renglones.push(`echo ${i} > src/a${i}.txt`);
  const { resultado, llamadas } = porLaTerminal(c, renglones.join('\n'));
  assert.strictEqual(resultado, null, 'nada deprecado: pasa sin aviso');
  const raices = llamadas.filter((l) => l.includes('--show-toplevel'));
  const heads = llamadas.filter((l) => /rev-parse --verify HEAD$/.test(l));
  assert.strictEqual(raices.length, 1, `la raíz, una vez: ${raices.length}`);
  assert.strictEqual(heads.length, 1, `HEAD, una vez: ${heads.length}`);
});

// T2 MuchosDestinosConUnoDeprecado_SigueAvisando
// 🔴 Falla con: que la lista guardada para el comando se pierda o se reuse mal y el destino deprecado pase sin aviso.
test('T2 MuchosDestinosConUnoDeprecado_SigueAvisando — el deprecado entre otros 30, y en otra carpeta del repo', (t) => {
  const c = corral(t);
  const renglones = [];
  for (let i = 0; i < 30; i++) renglones.push(`echo ${i} > src/a${i}.txt`);
  renglones.push('echo x > src/legacy/viejo.js');
  const { resultado, llamadas } = porLaTerminal(c, renglones.join('\n'));
  assert.ok(resultado && resultado.aviso && resultado.aviso.includes('src/legacy/viejo.js'), JSON.stringify(resultado));
  // dos carpetas (src y src/legacy): la raíz se pregunta por cada una, la lista del repo una sola vez
  assert.strictEqual(llamadas.filter((l) => l.includes('--show-toplevel')).length, 2);
  assert.strictEqual(llamadas.filter((l) => /rev-parse --verify HEAD$/.test(l)).length, 1);
});

// T3 LecturaGuardada_NoSeConfundeDeComando
// 🔴 Falla con: guardar la lectura del comando sin mirar cuál es, y contestar por uno lo que valía para otro.
test('T3 LecturaGuardada_NoSeConfundeDeComando — alternar un comando que se lee con uno que no', () => {
  const cv = require('../lib/command-vars.js');
  const seLee = 'D=src; echo x > "$D/a.js"';
  const noSeLee = 'f() { D=otra; }; D=src; echo x > "$D/a.js"';
  for (let vuelta = 0; vuelta < 2; vuelta++) {
    assert.deepStrictEqual(cv.expandirRuta(seLee, '$D/a.js').valor, 'src/a.js', `vuelta ${vuelta}: el que se lee`);
    assert.deepStrictEqual(cv.expandirRuta(noSeLee, '$D/a.js').sinResolver, ['D'], `vuelta ${vuelta}: el de la función`);
  }
});
