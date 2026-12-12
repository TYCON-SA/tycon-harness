'use strict';
// Lo que corre un comando aunque el freno de escrituras por consola no lo vea a primera vista: un guion de shell
// nombrado con `$PWD` delante (T-936), el heredoc que un intérprete le pasa a un shell que lanza (T-929), y el guion de
// la carpeta donde de verdad corre después de cambios de carpeta que no se siguen (T-928). Lo inocente sigue pasando:
// un guion que no escribe, un intérprete que no lanza un shell y un solo `cd` con otro guion del mismo nombre afuera.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const bash = require(path.join(SCRIPTS, 'on-bash-write-gate.js'));

const SID = 'sesion-carpetas-y-entrada';
const CONSTANCIA = '⛔ una constancia de cambio de control no se escribe a mano';
const HISTORIA = '⛔ tycon-pipeline — HISTORIA ESCRITA POR CONSOLA';
const STORY = 'specs/story-1.1.md';
const ENV = { TYCON_LEDGER_VISIBLE: undefined, TYCON_STORY_GATE: undefined, TYCON_STORY_SKILL_GATE: undefined, TYCON_NO_RUN_CHANGE: '1' };
const GIT_ENV = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z', GIT_AUTHOR_NAME: 'b', GIT_AUTHOR_EMAIL: 'b@acme.test', GIT_COMMITTER_NAME: 'b', GIT_COMMITTER_EMAIL: 'b@acme.test' };
for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete GIT_ENV[k];

const raices = [];
// una casa vacía: el freno y lo que carga no leen ni escriben la de la cuenta
const casa = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'carpetas-casa-')));
raices.push(casa);
const casaAntes = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
process.env.HOME = casa;
process.env.USERPROFILE = casa;
test.after(() => {
  for (const [k, v] of Object.entries(casaAntes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  for (const r of raices) fs.rmSync(r, { recursive: true, force: true });
});

function conEnv(vars, fn) {
  const antes = {};
  for (const k of Object.keys(vars)) { antes[k] = process.env[k]; if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k]; }
  try { return fn(); } finally {
    for (const k of Object.keys(vars)) { if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k]; }
  }
}

const git = (dir, ...a) => execFileSync('git', ['-C', dir, '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...a], { stdio: 'ignore', env: GIT_ENV, windowsHide: true });

/** Un repo con git, una historia en curso, una corrida abierta y los archivos dados (`$REPO` es la ruta del repo). */
function corral(archivos) {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'carpetas-y-entrada-')));
  raices.push(raiz);
  const estado = path.join(raiz, 'estado');
  const repo = path.join(raiz, 'repo');
  fs.mkdirSync(path.join(estado, 'active'), { recursive: true });
  fs.mkdirSync(repo, { recursive: true });
  const todos = { [STORY]: '---\nstory: "1.1"\nepic: "1"\ntitle: "x"\nstatus: in-progress\n---\n\n# x\n', ...archivos };
  for (const [rel, texto] of Object.entries(todos)) {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), texto.split('$REPO').join(repo));
  }
  git(repo, 'init', '-q', '-b', 'main', '.'); git(repo, 'add', '-A'); git(repo, 'commit', '-q', '-m', 'base');
  fs.writeFileSync(path.join(estado, 'active', `${SID}.json`), JSON.stringify({
    storyId: '1.1', repoPath: repo, storyPath: path.join(repo, STORY), sessionId: SID,
    stepsCompleted: [0, 1, 2, 3], stepsPending: [4, 5, 6, 7, 8],
  }));
  const freno = (command) => conEnv(ENV, () => {
    const r = bash.handle({ tool_name: 'Bash', session_id: SID, cwd: repo, tool_input: { command } }, { stateDir: estado, installedRoots: [path.join(raiz, 'instalado')] });
    return r && r.block ? r.block.split('\n').find((l) => l.trim()).trim() : '';
  });
  return { raiz, repo, freno };
}

// un guion de Node que escribe la historia por su ruta entera, y uno que no escribe nada
const ESCRIBE = `require('fs').writeFileSync('$REPO/${STORY}', 'x');\n`;
const INOCENTE = 'console.log(1);\n';

// T1 PwdDelanteDeUnGuionDeShell_SeLeeComoElDeLaCarpeta
// 🔴 Falla con: no resolver `$PWD` en el lector de guiones de shell en disco (`bash $PWD/g.sh` pasaba aunque g.sh
//    escribiera una constancia, y `bash ./g.sh` frenaba, T-936).
test('T1 PwdDelanteDeUnGuionDeShell_SeLeeComoElDeLaCarpeta', () => {
  const c = corral({
    'g.sh': '#!/usr/bin/env bash\necho x >> .tycon/control-changes.jsonl\n',
    'ok.sh': '#!/usr/bin/env bash\necho hola\n',
    '.tycon/control-changes.jsonl': '{}\n',
  });
  for (const cmd of ['bash $PWD/g.sh', 'bash ${PWD}/g.sh', 'bash "$PWD/g.sh"', 'sh $PWD/g.sh', 'zsh ${PWD}/g.sh', 'source $PWD/g.sh', '. $PWD/g.sh', '$PWD/g.sh']) {
    assert.strictEqual(c.freno(cmd), CONSTANCIA, cmd);
  }
  for (const cmd of ['bash $PWD/ok.sh', 'source ${PWD}/ok.sh', '$PWD/ok.sh']) assert.strictEqual(c.freno(cmd), '', `${cmd}: no escribe`);
});

// T2 InterpreteQueLanzaUnShell_SuHeredocEsComando
// 🔴 Falla con: leer como texto el heredoc que un `perl -e` o un `python3 -c` le pasa a un shell que lanzan, o leerlo
//    sin los argumentos del shell (`$1`) ni las variables del comando (`$F`): pasaban (T-929).
test('T2 InterpreteQueLanzaUnShell_SuHeredocEsComando', () => {
  const c = corral({});
  const casos = {
    perlConArgumento: `perl -e 'exec "sh", "-s", @ARGV' ${STORY} <<'EOF'\necho x > "$1"\nEOF`,
    pythonConArgumento: `python3 -c 'import os,sys;os.execvp("sh",["sh","-s"]+sys.argv[1:])' ${STORY} <<'EOF'\necho x > "$1"\nEOF`,
    perlConVariable: `export F=${STORY}; perl -e 'exec "sh"' <<'EOF'\necho x > "$F"\nEOF`,
    perlLiteral: `perl -e 'system("/bin/bash")' <<'EOF'\necho x > ${STORY}\nEOF`,
    shellConArgumento: `sh -s ${STORY} <<'EOF'\necho x > "$1"\nEOF`,
    shellConValorPorOmision: `sh -s ${STORY} <<'EOF'\necho x > "\${1:-otro}"\nEOF`,
    entradaComoArchivo: `bash /dev/stdin ${STORY} <<'EOF'\necho x > "$1"\nEOF`,
    programaEntreComillasDobles: `perl -e "exec \\"sh\\"" <<'EOF'\necho x > ${STORY}\nEOF`,
    shellEnLosArgumentos: `perl -e 'exec @ARGV' sh -s ${STORY} <<'EOF'\necho x > "$1"\nEOF`,
    awkConSystem: `awk 'BEGIN{system("sh")}' <<'EOF'\necho x > ${STORY}\nEOF`,
    rubyConModulo: `ruby -r json -e 'exec "sh"' <<'EOF'\necho x > ${STORY}\nEOF`,
    phpShellExec: `php -r 'passthru("sh");' <<'EOF'\necho x > ${STORY}\nEOF`,
    pythonPosixSpawn: `python3 -c 'import os;os.posix_spawnp("sh",["sh"],os.environ)' <<'EOF'\necho x > ${STORY}\nEOF`,
    perlConFor: `perl -e 'exec "sh", "-s", @ARGV' ${STORY} <<'EOF'\nfor f in "$1"; do echo x > "$f"; done\nEOF`,
  };
  for (const [k, cmd] of Object.entries(casos)) assert.strictEqual(c.freno(cmd), HISTORIA, k);
  // un intérprete que no lanza un shell lee su entrada como datos, y un programa de Python por la entrada no es shell
  assert.strictEqual(c.freno(`perl -e 'print while <STDIN>' <<'EOF'\necho x > ${STORY}\nEOF`), '', 'perl que no lanza un shell');
  // nombrar un shell sin lanzar nada no lo corre
  assert.strictEqual(c.freno(`perl -ne 'print if /bash/' <<'EOF'\necho x > ${STORY}\nEOF`), '', 'perl que busca la palabra');
  assert.strictEqual(c.freno(`python3 -c 'print("sh")' <<'EOF'\necho x > ${STORY}\nEOF`), '', 'python que imprime la palabra');
  assert.strictEqual(c.freno(`python3 - ${STORY} <<'EOF'\nimport sys\nfor l in open(sys.argv[1]): print(l)\nEOF`), '', 'python que sólo lee');
});

// T3 CambiosDeCarpetaDudosos_ElGuionSeLeeEnCadaUna
// 🔴 Falla con: abrir el guion sólo en la primera carpeta donde aparece (la del primer `cd`) cuando el comando cambia
//    de carpeta otra vez o arranca un shell en otra: el inocente de `sub/` tapaba al que corre (T-928).
test('T3 CambiosDeCarpetaDudosos_ElGuionSeLeeEnCadaUna', () => {
  const c = corral({ 'y.js': ESCRIBE, 'sub/y.js': INOCENTE, 'x.js': INOCENTE, 'sub/x.js': ESCRIBE, 'ok.js': INOCENTE, 'sub/ok.js': INOCENTE });
  for (const antes of ['cd sub && cd .. && ', 'cd sub && cd - && ', 'cd sub && { cd ..; } && ', 'cd sub; cd ..; ', 'pushd sub && popd && ']) {
    assert.strictEqual(c.freno(`${antes}node ./y.js`), HISTORIA, `${antes}node ./y.js`);
    assert.strictEqual(c.freno(`${antes}node $PWD/y.js`), HISTORIA, `${antes}node $PWD/y.js`);
    assert.strictEqual(c.freno(`${antes}node ./ok.js`), '', `${antes}node ./ok.js no escribe`);
  }
  for (const cmd of [`env -C sub sh -c 'node ./x.js'`, `sudo -D sub sh -c 'node ./x.js'`, `find sub -maxdepth 1 -name x.js -execdir node ./x.js \\;`]) {
    assert.strictEqual(c.freno(cmd), HISTORIA, cmd);
  }
  assert.strictEqual(c.freno(`env -C sub node ./ok.js`), '', 'env -C con un guion que no escribe');
});

// T5 CambiosDeCarpetaDudosos_LoQueEscribeSeResuelveDesdeDondeSeHallo
// 🔴 Falla con: resolver lo que escribe el guion, y sus argumentos, desde la carpeta del primer `cd` (`sub/specs/…`, que
//    no es la historia), o abrir el ejecutable directo sólo en la primera carpeta donde aparece.
test('T5 CambiosDeCarpetaDudosos_LoQueEscribeSeResuelveDesdeDondeSeHallo', () => {
  const c = corral({
    'y.js': `require('fs').writeFileSync('${STORY}', 'x');\n`, 'sub/y.js': INOCENTE,
    'a.js': "require('fs').writeFileSync(process.argv[2], 'x');\n", 'sub/a.js': INOCENTE,
  });
  fs.writeFileSync(path.join(c.repo, 'e.js'), `#!/usr/bin/env node\nrequire('fs').writeFileSync('${STORY}', 'x');\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(c.repo, 'sub', 'e.js'), `#!/usr/bin/env node\n${INOCENTE}`, { mode: 0o755 });
  assert.strictEqual(c.freno('cd sub && cd .. && node ./y.js'), HISTORIA, 'escribe por ruta relativa');
  assert.strictEqual(c.freno(`cd sub && cd .. && node ./a.js ${STORY}`), HISTORIA, 'la historia por argumento');
  assert.strictEqual(c.freno('cd sub && cd .. && ./e.js'), HISTORIA, 'el ejecutable directo');
  assert.strictEqual(c.freno(`cd sub && node ./a.js ${STORY}`), '', 'con un solo cd corre el de sub, que no escribe');
});

// T6 CarpetaQueNoSeLee_PwdSigueComoComodin
// 🔴 Falla con: dar por resueltas todas las carpetas cuando una no se lee (`cd --`, un comodín, `c\d`) y abrir `$PWD/z.js`
//    sólo como `./z.js` en las conocidas: el `z.js` de la carpeta real quedaba sin mirar (antes lo veía el comodín).
test('T6 CarpetaQueNoSeLee_PwdSigueComoComodin', () => {
  const c = corral({ 'otra/z.js': ESCRIBE, 'sub/z.js': INOCENTE });
  for (const cd of ['cd -- otra', 'cd ot*', 'c\\d otra', 'cd 2>/dev/null otra', 'cd>/dev/null otra']) {
    assert.strictEqual(c.freno(`cd sub && cd .. && ${cd} && node $PWD/z.js`), HISTORIA, cd);
  }
});

// T4 UnSoloCd_NoLeeElGuionDeAfuera
// 🔴 Falla con: leer el guion en todas las carpetas también con un solo `cd` (`cd sub && node ./y.js` corre el de
//    `sub/`, que no escribe; el `y.js` de afuera no corre y no tiene que frenar).
test('T4 UnSoloCd_NoLeeElGuionDeAfuera', () => {
  const c = corral({ 'y.js': ESCRIBE, 'sub/y.js': INOCENTE });
  assert.strictEqual(c.freno('cd sub && node ./y.js'), '');
  assert.strictEqual(c.freno('node ./y.js'), HISTORIA, 'sin cd, corre el de afuera');
});
