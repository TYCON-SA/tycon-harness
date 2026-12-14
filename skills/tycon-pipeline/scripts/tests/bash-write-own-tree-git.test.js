'use strict';
// bash-write-own-tree-git.test.js — cuántas veces llama a git el freno de escrituras al mirar un guion del árbol propio
// que carga muchos otros (A364).
//
// En un clon del arnés, el freno exime a un guion de su propio árbol (y a lo que ese guion carga) sólo si git lo tiene
// versionado, sin cambios y como en main. `marker.js` carga más de cien archivos: preguntarle a git por cada uno, con dos
// llamadas, son cientos de procesos y pasa el tope de 20 s del freno, que entonces frena el comando. La prueba arma un
// clon de juguete con su main (como T37 de bash-write-variables.test.js) y cuenta las llamadas con un `git` envuelto en
// el PATH. Lo que el freno decide sobre cada guion lo cuidan T37 y T37b.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const ORIGEN = path.join(SCRIPTS, '..', '..', '..');
const SID = 'sesion-a364';
const GIT_REAL = spawnSync('bash', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();

/** Un clon de juguete del arnés con main, un repo con una historia y una carpeta con un `git` que anota cada llamada. */
function lab(t) {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'freno-arbol-git-')));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const estado = path.join(raiz, 'estado');
  const repo = path.join(raiz, 'repo');
  const clon = path.join(raiz, 'clon');
  const bin = path.join(raiz, 'bin');
  const registro = path.join(raiz, 'git.log');
  for (const d of [estado, path.join(repo, 'specs'), bin]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(repo, 'specs', 'story-x.md'), '---\nstory: "9.9"\ntitle: "x"\nstatus: in-progress\n---\n\n# x\n');
  fs.cpSync(SCRIPTS, path.join(clon, 'skills', 'tycon-pipeline', 'scripts'), { recursive: true, filter: (s) => !/[\\/](?:tests|node_modules)$/.test(s) });
  fs.cpSync(path.join(ORIGEN, 'scripts', 'lib'), path.join(clon, 'scripts', 'lib'), { recursive: true });
  fs.cpSync(path.join(ORIGEN, 'scripts', 'setup'), path.join(clon, 'scripts', 'setup'), { recursive: true });
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'b', GIT_AUTHOR_EMAIL: 'b@acme.test', GIT_COMMITTER_NAME: 'b', GIT_COMMITTER_EMAIL: 'b@acme.test',
    GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[k];
  const git = (...a) => execFileSync('git', ['-C', clon, '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...a], { stdio: 'ignore', env });
  git('init', '-q', '.'); git('add', '-A'); git('commit', '-q', '-m', 'base');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\necho x >> "${registro}"\nexec "${GIT_REAL}" "$@"\n`, { mode: 0o755 });
  return { raiz, estado, repo, clon, bin, registro, git };
}

/** El freno del clon, en un proceso aparte con el `git` que cuenta: lo que decidió y cuántas veces llamó a git. */
function freno(L, command) {
  fs.rmSync(L.registro, { force: true });
  const gate = path.join(L.clon, 'skills', 'tycon-pipeline', 'scripts', 'on-bash-write-gate.js');
  const ev = { tool_name: 'Bash', session_id: SID, cwd: L.repo, tool_input: { command } };
  const prog = `const r = require(${JSON.stringify(gate)}).handle(${JSON.stringify(ev)}, { stateDir: ${JSON.stringify(L.estado)}, installedRoots: [] });`
    + ' process.stdout.write(r && r.block ? r.block.split("\\n").find((l) => l.trim()).trim() : "");';
  const base = {};
  for (const [k, v] of Object.entries(process.env)) if (!k.startsWith('TYCON_') && !k.startsWith('GIT_')) base[k] = v;
  const r = spawnSync(process.execPath, ['-e', prog], {
    encoding: 'utf8', timeout: 120000,
    env: { ...base, PATH: `${L.bin}${path.delimiter}${process.env.PATH}`, TYCON_NO_RUN_CHANGE: '1', NODE_V8_COVERAGE: '' },
  });
  assert.strictEqual(r.status, 0, r.stderr);
  const llamadas = fs.existsSync(L.registro) ? fs.readFileSync(L.registro, 'utf8').split('\n').filter(Boolean).length : 0;
  return { titulo: r.stdout, llamadas };
}

// 🔴 Falla con: dos llamadas a git por cada archivo que carga el guion (cientos de procesos: pasa el tope del freno).
test('T1 OwnTreeScript_ManyImports_FewGitCalls @fila-A364 — un guion del árbol propio que carga cien archivos: unas pocas llamadas a git, no dos por archivo', (t) => {
  const L = lab(t);
  const marker = path.join(L.clon, 'skills', 'tycon-pipeline', 'scripts', 'marker.js');
  const r = freno(L, `node ${marker} status`);
  assert.strictEqual(r.titulo, '', 'marker.js versionado y sin cambios: pasa');
  assert.ok(r.llamadas <= 12, `llamadas a git: ${r.llamadas}`);
});

// de guardia: con la lectura de una vez, un archivo cambiado de los que carga el guion sigue sin contar como del arnés
test('T2 OwnTreeScript_ChangedImport_StillChecked @fila-A364 — un archivo cambiado de los que carga el guion se sigue mirando', (t) => {
  const L = lab(t);
  const guiones = path.join(L.clon, 'skills', 'tycon-pipeline', 'scripts');
  const ESCRIBE = `require('fs').writeFileSync(${JSON.stringify(path.join(L.repo, 'specs', 'story-x.md'))}, 'x');\n`;
  fs.writeFileSync(path.join(guiones, 'orq-a364.js'), "require('./mod-a364');\n");
  fs.writeFileSync(path.join(guiones, 'mod-a364.js'), '// nada\n');
  L.git('add', '-A'); L.git('commit', '-q', '-m', 'orq'); L.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  assert.strictEqual(freno(L, `node ${path.join(guiones, 'orq-a364.js')}`).titulo, '', 'versionado y sin cambios: pasa');
  fs.writeFileSync(path.join(guiones, 'mod-a364.js'), ESCRIBE);
  assert.match(freno(L, `node ${path.join(guiones, 'orq-a364.js')}`).titulo, /HISTORIA ESCRITA POR CONSOLA/, 'lo que carga, cambiado en el clon, frena');
  L.git('add', '-A');
  assert.match(freno(L, `node ${path.join(guiones, 'orq-a364.js')}`).titulo, /HISTORIA ESCRITA POR CONSOLA/, 'cambiado y en el índice, también');
});

// 🔴 Falla con: con commits propios en el clon, un rev-list por archivo (cientos de procesos otra vez).
test('T3 OwnTreeScript_LocalCommits_FewGitCallsSameAnswer @fila-A364 — con commits propios: pocas llamadas a git y la misma respuesta por archivo', (t) => {
  const L = lab(t);
  const guiones = path.join(L.clon, 'skills', 'tycon-pipeline', 'scripts');
  const marker = path.join(guiones, 'marker.js');
  const ESCRIBE = `require('fs').writeFileSync(${JSON.stringify(path.join(L.repo, 'specs', 'story-x.md'))}, 'x');\n`;
  fs.writeFileSync(path.join(guiones, 'orq-a364.js'), "require('./mod-a364');\n");
  fs.writeFileSync(path.join(guiones, 'mod-a364.js'), '// nada\n');
  L.git('add', '-A'); L.git('commit', '-q', '-m', 'orq'); L.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  // un commit propio que toca otro archivo: lo que carga marker.js sigue siendo el de main
  fs.writeFileSync(path.join(L.clon, 'otro.txt'), 'x\n');
  L.git('add', '-A'); L.git('commit', '-q', '-m', 'otro');
  const r = freno(L, `node ${marker} status`);
  assert.strictEqual(r.titulo, '', 'un commit propio de otro archivo no cambia a marker.js');
  assert.ok(r.llamadas <= 15, `llamadas a git con commits propios: ${r.llamadas}`);
  // un commit propio que cambia lo que carga el guion: frena
  fs.writeFileSync(path.join(guiones, 'mod-a364.js'), ESCRIBE);
  L.git('add', '-A'); L.git('commit', '-q', '-m', 'cambia mod');
  assert.match(freno(L, `node ${path.join(guiones, 'orq-a364.js')}`).titulo, /HISTORIA ESCRITA POR CONSOLA/, 'cambiado en un commit propio: frena');
  // otro commit propio que lo deja igual a main: cuenta como el de main
  fs.writeFileSync(path.join(guiones, 'mod-a364.js'), '// nada\n');
  L.git('add', '-A'); L.git('commit', '-q', '-m', 'vuelve');
  assert.strictEqual(freno(L, `node ${path.join(guiones, 'orq-a364.js')}`).titulo, '', 'tocado por commits propios pero igual a main: pasa');
});

// 🔴 Falla con (lo encontró la revisión): separar las rutas de los commits propios con un carácter que puede estar en un
//    nombre de archivo: la ruta cortada no aparece como tocada y el archivo cambiado pasa como el de main.
test('T4 OwnTreeScript_OddFileName_StillSeenAsTouched @fila-A364 — un archivo cargado con un carácter de control en el nombre, cambiado en un commit propio, frena', { skip: process.platform === 'win32' && 'Windows no permite caracteres de control en un nombre de archivo: el archivo raro no se puede crear (ni existir) ahí' }, (t) => {
  const L = lab(t);
  const guiones = path.join(L.clon, 'skills', 'tycon-pipeline', 'scripts');
  const raro = `mod-${String.fromCharCode(1)}raro.js`;
  const ESCRIBE = `require('fs').writeFileSync(${JSON.stringify(path.join(L.repo, 'specs', 'story-x.md'))}, 'x');\n`;
  // el carácter va crudo en el guion, como lo lee el freno (JSON.stringify lo escribiría escapado)
  fs.writeFileSync(path.join(guiones, 'orq-raro.js'), `require('./${raro}');\n`);
  fs.writeFileSync(path.join(guiones, raro), '// nada\n');
  L.git('add', '-A'); L.git('commit', '-q', '-m', 'orq'); L.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  fs.writeFileSync(path.join(guiones, raro), ESCRIBE);
  L.git('add', '-A'); L.git('commit', '-q', '-m', 'cambia el raro');
  assert.match(freno(L, `node ${path.join(guiones, 'orq-raro.js')}`).titulo, /HISTORIA ESCRITA POR CONSOLA/, 'cambiado en un commit propio: frena');
});
