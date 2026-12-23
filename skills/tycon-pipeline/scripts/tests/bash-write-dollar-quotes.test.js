'use strict';
// El freno de escrituras por consola lee una ruta escrita en una cadena `$'…'` como la lee bash: decodifica sus escapes
// (`\x65` es la «e») y la corta en el primer NUL. Lo hacen los dos lectores que la juzgan: el del borrado y el truncado
// (`bash-gate-words.js`) y el del valor de una variable (`command-vars.js`), los dos con el decodificador compartido de
// `scripts/lib/shell-parse.js`. Una ruta así que nombra la historia frena; la que nombra otro archivo pasa.
// Los comandos de esta prueba son texto que el freno juzga: no corren.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const bash = require(path.join(SCRIPTS, 'on-bash-write-gate.js'));
const { sinEscapesDelShell } = require(path.join(SCRIPTS, 'lib', 'command-vars.js'));

const SID = 'sesion-ansi-c';
const HISTORIA = '⛔ tycon-pipeline — HISTORIA ESCRITA POR CONSOLA';
const ENV = { TYCON_LEDGER_VISIBLE: undefined, TYCON_STORY_GATE: undefined, TYCON_STORY_SKILL_GATE: undefined, TYCON_NO_RUN_CHANGE: '1' };
const GIT_ENV = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z', GIT_AUTHOR_NAME: 'b', GIT_AUTHOR_EMAIL: 'b@acme.test', GIT_COMMITTER_NAME: 'b', GIT_COMMITTER_EMAIL: 'b@acme.test' };
for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete GIT_ENV[k];

function conEnv(vars, fn) {
  const antes = {};
  for (const k of Object.keys(vars)) { antes[k] = process.env[k]; if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k]; }
  try { return fn(); } finally {
    for (const k of Object.keys(vars)) { if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k]; }
  }
}

const raices = [];
test.after(() => { for (const r of raices) fs.rmSync(r, { recursive: true, force: true }); });

const git = (dir, ...a) => execFileSync('git', ['-C', dir, '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...a], { stdio: 'ignore', env: GIT_ENV, windowsHide: true });

/** Un repo de verdad (con git) con una historia en curso, una corrida abierta y un archivo cualquiera al lado. */
function corral() {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ansi-c-')));
  raices.push(raiz);
  const estado = path.join(raiz, 'estado');
  const repo = path.join(raiz, 'repo');
  fs.mkdirSync(path.join(estado, 'active'), { recursive: true });
  const archivos = { 'specs/story-1.1.md': '---\nstory: "1.1"\nepic: "1"\ntitle: "x"\nstatus: in-progress\n---\n\n# x\n', 'notas/a.txt': 'x\n' };
  for (const [rel, texto] of Object.entries(archivos)) {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), texto);
  }
  git(repo, 'init', '-q', '-b', 'main', '.'); git(repo, 'add', '-A'); git(repo, 'commit', '-q', '-m', 'base');
  fs.writeFileSync(path.join(estado, 'active', `${SID}.json`), JSON.stringify({
    storyId: '1.1', repoPath: repo, storyPath: path.join(repo, 'specs', 'story-1.1.md'), sessionId: SID,
    stepsCompleted: [0, 1, 2, 3], stepsPending: [4, 5, 6, 7, 8],
  }));
  const freno = (command) => conEnv(ENV, () => {
    const r = bash.handle({ tool_name: 'Bash', session_id: SID, cwd: repo, tool_input: { command } }, { stateDir: estado, installedRoots: [path.join(raiz, 'instalado')] });
    return r && r.block ? r.block.split('\n').find((l) => l.trim()).trim() : '';
  });
  return { raiz, repo, freno };
}

// T1 Borrado_RutaConEscapeHexadecimal_Frena
// 🔴 Falla con: juzgar el borrado sobre el texto crudo de `$'…'` (`sp\x65cs/…` no es la carpeta de las historias).
test('T1 Borrado_RutaConEscapeHexadecimal_Frena', () => {
  const c = corral();
  assert.strictEqual(c.freno(String.raw`rm $'sp\x65cs/story-1.1.md'`), HISTORIA, 'el escape decodifica a la historia');
  assert.strictEqual(c.freno(String.raw`rm -f $'specs/story-1\x2e1.md'`), HISTORIA, 'también con opciones y otro escape');
  assert.strictEqual(c.freno(String.raw`rm sp$'\x65cs/story-1.1.md'`), HISTORIA, 'la cadena pegada a otro pedazo de la palabra');
  assert.strictEqual(c.freno(String.raw`rm not$'\x61s/a.txt'`), '', 'la pegada que decodifica a otro archivo pasa');
  assert.strictEqual(c.freno(String.raw`rm $'not\x61s/a.txt'`), '', 'el escape que decodifica a otro archivo pasa');
});

// T2 Variable_ValorConEscapeHexadecimal_Frena
// 🔴 Falla con: dar «no sé» al valor `$'…'` de una variable y dejar pasar la redirección a ella.
test('T2 Variable_ValorConEscapeHexadecimal_Frena', () => {
  const c = corral();
  assert.strictEqual(c.freno(String.raw`F=$'sp\x65cs/story-1.1.md'; echo x > $F`), HISTORIA, 'la variable vale la historia');
  assert.strictEqual(c.freno(String.raw`F=$'specs/story-1.1.md\0zz'; echo x > "$F"`), HISTORIA, 'el valor se corta en el NUL');
  assert.strictEqual(c.freno(String.raw`F=$'not\x61s/a.txt'; echo x > $F`), '', 'la variable que vale otro archivo pasa');
});

// T3 Borrado_RutaConNulYBasura_Frena
// 🔴 Falla con: leer entera la ruta de la historia seguida de un NUL y basura; bash corta en el NUL y borra la historia.
test('T3 Borrado_RutaConNulYBasura_Frena', () => {
  const c = corral();
  assert.strictEqual(c.freno(String.raw`rm $'specs/story-1.1.md\0zz'`), HISTORIA, 'rm con NUL y basura');
  assert.strictEqual(c.freno(String.raw`truncate -s0 $'specs/story-1.1.md\0zz'`), HISTORIA, 'truncate con NUL y basura');
  assert.strictEqual(c.freno(String.raw`rm specs/story-1.1.md$'\0'zz`), HISTORIA, 'zsh corta la palabra en el NUL y borra la historia');
  assert.strictEqual(c.freno(String.raw`rm $'notas/a.txt\0specs/story-1.1.md'`), '', 'lo que sigue al NUL no cuenta');
  assert.strictEqual(c.freno(String.raw`truncate -s0 $'notas/a.txt\x00zz'`), '', 'el truncado de otro archivo, con \\x00, pasa');
});

// T4 ValorDeUnaAsignacion_CadenaConEscapes_ComoBash
// 🔴 Falla con: un valor `$'…'` sin decodificar o sin cortar en el NUL, o uno que bash y zsh leen distinto tomado como
//    seguro (bash corta sólo el pedazo `$'…'`; zsh, la palabra entera).
test('T4 ValorDeUnaAsignacion_CadenaConEscapes_ComoBash', () => {
  assert.strictEqual(sinEscapesDelShell(String.raw`$'sp\x65cs/a'`), 'specs/a');
  assert.strictEqual(sinEscapesDelShell(String.raw`x$'a\0b'`), 'xa', 'el NUL al final de la palabra: los dos shells dejan lo mismo');
  assert.strictEqual(sinEscapesDelShell(String.raw`x$'a\0b'y`), null, 'con algo detrás del NUL bash deja xay y zsh xa: «no sé»');
  assert.strictEqual(sinEscapesDelShell(String.raw`"pre"$'\x41'`), 'preA');
  assert.strictEqual(sinEscapesDelShell(String.raw`"a$'b'"`), null, 'entre comillas dobles el $ es de verdad: «no sé»');
  assert.strictEqual(sinEscapesDelShell(String.raw`$'a\$b'`), null, 'un $ literal no se puede representar: «no sé»');
  assert.strictEqual(sinEscapesDelShell('plano'), 'plano', 'lo que no tiene $\'…\' sigue igual');
});

// T5 Variable_NulConAlgoDetras_NoPasa
// 🔴 Falla con: tomar la lectura de bash (la ruta de la historia con basura pegada, otro archivo) cuando zsh corta la
//    palabra en el NUL y escribe la historia.
test('T5 Variable_NulConAlgoDetras_NoPasa', () => {
  const c = corral();
  assert.notStrictEqual(c.freno(String.raw`F=specs/story-1.1.md$'\0'zz; echo x > $F`), '', 'zsh escribe la historia: no pasa');
  assert.strictEqual(c.freno(String.raw`F=notas/a.txt$'\0'; echo x > $F`), '', 'el NUL al final, en otro archivo, pasa');
});

// T6 EscapeQueBashNoConoce_ComoLoLeeZsh
// 🔴 Falla con: decodificar sólo como bash, que deja la contrabarra de `\p`; zsh deja la letra y escribe la historia.
test('T6 EscapeQueBashNoConoce_ComoLoLeeZsh', () => {
  const c = corral();
  assert.notStrictEqual(c.freno(String.raw`F=$'s\pecs/st\ory-1.1.md'; echo x > $F`), '', 'la variable con la lectura de zsh');
  assert.notStrictEqual(c.freno(String.raw`F=$'specs/story-1.1.\md'; cp /dev/null $F`), '', 'la copia a la variable');
  assert.strictEqual(c.freno(String.raw`rm $'s\pecs/st\ory-1.1.md'`), HISTORIA, 'el borrado con la lectura de zsh');
  assert.strictEqual(c.freno(String.raw`rm $'not\qas/a.txt'`), '', 'en otro archivo pasa con las dos lecturas');
});

// T7 VariableConBlanco_NoSeSabe
// 🔴 Falla con: tomar el valor con un salto de línea al final como una sola ruta; sin comillas bash parte `$F` y
//    escribe la historia.
test('T7 VariableConBlanco_NoSeSabe', () => {
  const c = corral();
  assert.notStrictEqual(c.freno(String.raw`F=$'specs/story-1.1.md\n'; echo x > $F`), '', 'un salto de línea al final');
  assert.notStrictEqual(c.freno(String.raw`F=$'specs/story-1.1.md\t'; echo x > $F`), '', 'un tabulador al final');
  assert.strictEqual(c.freno(String.raw`F=$'notas/a.txt'; echo x > "$F"`), '', 'sin blancos, otro archivo pasa');
});

// T8 NulConColaEntreComillas_YCarpetaDeCd
// 🔴 Falla con: dejar de cortar la palabra en el NUL al llegar a una comilla (zsh la corta entera), o no decodificar la
//    carpeta de un `cd`.
test('T8 NulConColaEntreComillas_YCarpetaDeCd', () => {
  const c = corral();
  assert.notStrictEqual(c.freno(String.raw`F=$'specs/story-1.1.md\0'"zz"; rm $F`), '', 'la variable con cola entre comillas');
  assert.notStrictEqual(c.freno(String.raw`rm specs/story-1.1.md$'\0'"zz"`), '', 'el borrado con cola entre comillas');
  assert.strictEqual(c.freno(String.raw`cd $'sp\x65cs'; rm story-1.1.md`), HISTORIA, 'la carpeta del cd decodificada');
  assert.strictEqual(c.freno(String.raw`cd $'specs\0zz'; rm story-1.1.md`), HISTORIA, 'la carpeta del cd cortada en el NUL');
  assert.strictEqual(c.freno(String.raw`cd $'not\x61s'; rm a.txt`), '', 'otra carpeta pasa');
});

// El freno con el lector común de otra versión, en un proceso aparte (el lector se cambia antes de cargar el freno): sin
// lector o sin sus decodificadores de `$'…'`, el freno no carga y frena todo, también lo que no los necesita
test('T9 LectorComunDeOtraVersion_NoCarga', () => {
  const lab = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'lab-home.js')).casaDePrueba('reader-version');
  raices.push(lab.dir);
  const home = fs.realpathSync(lab.home);
  fs.mkdirSync(path.join(home, '.claude', '.tycon-pipeline'), { recursive: true });
  const preload = path.join(lab.dir, 'other-reader.js');
  fs.writeFileSync(preload, [
    "'use strict';",
    "const Module = require('module');",
    "const load = Module._load;",
    "const tail = ['', 'scripts', 'lib', 'shell-parse.js'].join(require('path').sep);",
    'Module._load = function (request, parent, ...rest) {',
    "  let file = ''; try { file = Module._resolveFilename(request, parent); } catch { file = ''; }",
    '  if (!file.endsWith(tail)) return load.call(this, request, parent, ...rest);',
    "  if (process.env.OTHER_READER === 'missing') throw new Error('reader not loaded');",
    '  const m = load.call(this, request, parent, ...rest);',
    "  if (process.env.OTHER_READER === 'decoders') { delete m.decodeAnsiC32; delete m.decodeAnsiCZsh; }",
    '  return m;',
    '};',
  ].join('\n'));
  const verdict = (command, other) => {
    const r = spawnSync(process.execPath, ['-r', preload, path.join(SCRIPTS, 'on-bash-write-gate.js')], {
      input: JSON.stringify({ tool_name: 'Bash', hook_event_name: 'PreToolUse', cwd: home, tool_input: { command } }),
      encoding: 'utf8', cwd: home, env: { ...lab.env, OTHER_READER: other }, windowsHide: true,
    });
    return r.status === 2 ? (String(r.stderr).split('\n').find((l) => l.includes('⛔')) || 'frena') : '';
  };
  for (const command of [String.raw`echo $'a\x41'`, 'bash g.sh', 'echo hola']) {
    assert.match(verdict(command, 'decoders'), /NO PUDO CARGARSE ENTERO/, `sin sus decodificadores no carga: ${command}`);
  }
  assert.strictEqual(verdict(String.raw`echo $'hola'`, ''), '', 'con el lector al día pasa');
  assert.match(verdict('echo hola', 'missing'), /NO PUDO CARGARSE ENTERO/, 'sin lector no carga');
});
