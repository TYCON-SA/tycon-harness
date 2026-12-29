'use strict';
require('./lib/own-tmp.js'); // la carpeta temporal propia del archivo, borrada al salir: va antes de que algo lea os.tmpdir()
// Un guion en archivo más grande que lo que el freno lee entero: si escribe y nombra una historia o una constancia, frena.
// «Nombra una historia» es la palabra entera, no un pedazo («historial», «storage», «restore»), y en un repo sin
// historias sólo cuenta una ruta de historia o una constancia, no la palabra suelta.
const test = require('node:test');
const { sh } = require('../../../../scripts/tests/lib/shell-path.js');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
// un guion más grande que lo que el freno lee entero: sale del tope, así sigue siéndolo si el tope cambia
const MAS_QUE_EL_TOPE = require(path.join(__dirname, '..', 'lib', 'bash-gate-words.js')).GUION_TOPE + 44 * 1024;

const SCRIPTS = path.join(__dirname, '..');
const bash = require(path.join(SCRIPTS, 'on-bash-write-gate.js'));

const FRENO = '⛔ tycon-pipeline — GUION QUE NO SE PUEDE LEER ENTERO';
const ENV = { TYCON_LEDGER_VISIBLE: undefined, TYCON_STORY_GATE: undefined, TYCON_NO_RUN_CHANGE: '1' };

function conEnv(vars, fn) {
  const antes = {};
  for (const k of Object.keys(vars)) { antes[k] = process.env[k]; if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k]; }
  try { return fn(); } finally {
    for (const k of Object.keys(vars)) { if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k]; }
  }
}

/** Un repo git de juguete; `historias` es la carpeta (relativa) donde deja una historia con su encabezado, o nada. */
function repo(historias, extra = {}) {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'guion-grande-')));
  const estado = path.join(raiz, 'estado');
  const dir = path.join(raiz, 'repo');
  fs.mkdirSync(path.join(estado, 'active'), { recursive: true });
  fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  if (historias) {
    fs.mkdirSync(path.join(dir, historias), { recursive: true });
    fs.writeFileSync(path.join(dir, historias, 'story-1.1.md'), '---\nstory: "1.1"\nepic: "1"\ntitle: "x"\nstatus: in-progress\n---\n\n# x\n');
  }
  if (extra.tycon) fs.mkdirSync(path.join(dir, '.tycon'), { recursive: true });
  return { estado, dir };
}

/** Un guion de python más grande que el tope del freno que escribe un archivo y dice `cuerpo` en su texto. */
function guionGrande(dir, cuerpo) {
  const relleno = '# ' + 'x'.repeat(200) + '\n';
  const texto = `import csv, sys\n${cuerpo}\nopen('salida.csv', 'w').write('x')\n` + relleno.repeat(Math.ceil((MAS_QUE_EL_TOPE) / relleno.length));
  fs.writeFileSync(path.join(dir, 'scripts', 'barrido.py'), texto);
}

function freno(estado, dir) {
  return conEnv(ENV, () => {
    const r = bash.handle({ tool_name: 'Bash', session_id: 'sesion-guion-grande', cwd: dir, tool_input: { command: 'python3 scripts/barrido.py datos.csv --group=2' } }, { stateDir: estado, installedRoots: [] });
    return r && r.block ? r.block.split('\n').find((l) => l.trim()).trim() : '';
  });
}

// T1 BigScript_WordInsideAnother_DoesNotCount
// 🔴 Falla con: buscar «historia» o «story» como pedazo de otra palabra (el «historial» de commits, «storage», «restore»).
test('T1 BigScript_WordInsideAnother_DoesNotCount', () => {
  const { estado, dir } = repo('specs');
  guionGrande(dir, "# el historial de commits, el storage y el restore de la base\nhistorial = []\n");
  assert.strictEqual(freno(estado, dir), '', 'en un repo con historias, «historial», «storage» y «restore» no nombran una historia');
});

// T2 BigScript_RepoWithoutStories_WordAloneDoesNotCount
// 🔴 Falla con: frenar en un repo sin historias (sin `.tycon/` y sin ninguna historia que el descubridor encuentre) a
//    un guion grande que sólo dice la palabra.
test('T2 BigScript_RepoWithoutStories_WordAloneDoesNotCount', () => {
  const { estado, dir } = repo(null);
  guionGrande(dir, "# arma la historia de cada alumno y una story por comisión\n");
  assert.strictEqual(freno(estado, dir), '', 'sin historias en el repo, la palabra sola no frena');
});

// T3 BigScript_StoryPathOrRecord_StillBlocks
// 🔴 Falla con: soltar el freno en un repo sin historias cuando el guion nombra una ruta de historia (de otro repo) o una
//    constancia (también armada por partes: `Path('specs') / n`), o soltarlo en un repo con historias cuando nombra la
//    palabra entera.
test('T3 BigScript_StoryPathOrRecord_StillBlocks', () => {
  const sin = repo(null);
  guionGrande(sin.dir, "p = '/otro/repo/specs/story-1.1.md'\n");
  assert.strictEqual(freno(sin.estado, sin.dir), FRENO, 'una ruta de historia frena aunque el repo no tenga historias');
  const sin2 = repo(null);
  guionGrande(sin2.dir, "p = 'control-changes/aprobado.json'\n");
  assert.strictEqual(freno(sin2.estado, sin2.dir), FRENO, 'una constancia frena en cualquier repo');
  // la ruta armada por partes
  for (const partes of ["from pathlib import Path\np = Path('specs') / (n + '.md')\n", "import os\np = os.path.join('stories', f)\n", "p = 'specs/' + n + '.md'\n"]) {
    const s = repo(null);
    guionGrande(s.dir, partes);
    assert.strictEqual(freno(s.estado, s.dir), FRENO, `una ruta de historia armada por partes frena: ${partes.trim()}`);
  }
  const con = repo('specs');
  guionGrande(con.dir, "# cambia el estado de la story\n");
  assert.strictEqual(freno(con.estado, con.dir), FRENO, 'en un repo con historias, la palabra entera frena');
});

// T4 BigScript_RepoWithStoriesElsewhere_StillBlocks
// 🔴 Falla con: reconocer las historias por una lista de carpetas en vez de por el descubridor del arnés (un repo de
//    producto con `spec/stories/`), no contar `.tycon/` como repo del arnés aunque todavía no tenga historias, o reusar
//    un «ninguna» guardado de antes de la primera historia.
test('T4 BigScript_RepoWithStoriesElsewhere_StillBlocks', () => {
  const spec = repo('spec/stories');
  guionGrande(spec.dir, "# cambia el estado de la historia\n");
  assert.strictEqual(freno(spec.estado, spec.dir), FRENO, 'un repo con spec/stories/ tiene historias');
  // la primera historia recién escrita en un repo que hasta recién no tenía: el «ninguna» anterior no se reusa
  const nueva = repo(null);
  guionGrande(nueva.dir, "# cambia el estado de la historia\n");
  assert.strictEqual(freno(nueva.estado, nueva.dir), '');
  fs.mkdirSync(path.join(nueva.dir, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(nueva.dir, 'docs', 'story-1.1.md'), '---\nstory: "1.1"\nepic: "1"\ntitle: "x"\nstatus: in-progress\n---\n\n# x\n');
  assert.strictEqual(freno(nueva.estado, nueva.dir), FRENO, 'con su primera historia, el repo ya tiene historias');
  const tycon = repo(null, { tycon: true });
  guionGrande(tycon.dir, "# cambia el estado de la historia\n");
  assert.strictEqual(freno(tycon.estado, tycon.dir), FRENO, 'un repo con .tycon/ es del arnés');
});

/** Corre `fn` con el descubridor contestando lo que diga `respuestas` en cada llamada (la última se repite). */
function conEscaneo(respuestas, fn) {
  const sd = require(path.join(SCRIPTS, 'lib', 'story-discovery.js'));
  const real = sd.discoverStories;
  const pedidos = [];
  // lo que el freno anota va a una carpeta personal de prueba, no al registro de la máquina
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'guion-grande-home-')));
  sd.discoverStories = (raiz, opts) => {
    pedidos.push(opts);
    const r = respuestas[Math.min(pedidos.length - 1, respuestas.length - 1)];
    if (r instanceof Error) throw r;
    return r === 'real' ? real(raiz, opts) : { stories: [], excluded: [], warnings: [], partial: false, ...r };
  };
  try { return conEnv({ HOME: home, USERPROFILE: home }, () => ({ salida: fn(), pedidos, home })); } finally { sd.discoverStories = real; }
}
const UNA_HISTORIA = { id: '1.1', path: '/x/story-1.1.md' };

// T5 IncompleteScan_NoStories_WordAloneDoesNotBlock
// 🔴 Falla con: contar como repo con historias a un escaneo que no terminó y no encontró ninguna: el mismo comando frena o
//    pasa según lo cargada que esté la máquina.
test('T5 IncompleteScan_NoStories_WordAloneDoesNotBlock', () => {
  const { estado, dir } = repo(null);
  guionGrande(dir, "# arma la historia de cada alumno\n");
  const reintento = conEscaneo([{ partial: true }, 'real'], () => freno(estado, dir));
  assert.strictEqual(reintento.salida, '', 'con más tiempo terminó y no hay historias');
  assert.ok(reintento.pedidos.some((o) => o.budgetMs > 500), 'el segundo intento lleva más presupuesto');
  const nunca = conEscaneo([{ partial: true }], () => freno(estado, dir));
  assert.strictEqual(nunca.salida, '', 'tampoco terminó con más tiempo: la palabra suelta sola no frena');
  const registro = fs.readFileSync(path.join(nunca.home, '.claude', '.tycon-pipeline', 'hook-errors.log'), 'utf8');
  assert.match(registro, /falla atrapada: Error: el escaneo de historias de .* no terminó/, 'el freno aflojó y queda dicho');
});

// T6 IncompleteScan_NoStories_PathOrRecordStillBlocks
// 🔴 Falla con: soltar el guion entero cuando el escaneo no terminó: la ruta de una historia y la constancia frenan igual.
test('T6 IncompleteScan_NoStories_PathOrRecordStillBlocks', () => {
  for (const cuerpo of ["p = '/otro/repo/specs/story-1.1.md'\n", "p = 'control-changes/aprobado.json'\n"]) {
    const { estado, dir } = repo(null);
    guionGrande(dir, cuerpo);
    assert.strictEqual(conEscaneo([{ partial: true }], () => freno(estado, dir)).salida, FRENO, cuerpo.trim());
  }
});

// T7 IncompleteScan_StoriesFound_StillStrict
// 🔴 Falla con: aflojar el freno en un repo con historias: las encontradas en un escaneo incompleto, en el primer intento
//    o en el reintento, valen como un repo con historias. El escaneo que falla, también.
test('T7 IncompleteScan_StoriesFound_StillStrict', () => {
  for (const respuestas of [
    [{ partial: true, stories: [UNA_HISTORIA] }],
    [{ partial: true }, { partial: true, stories: [UNA_HISTORIA] }],
    [{ partial: true }, { partial: false, stories: [UNA_HISTORIA] }],
    [new Error('roto a propósito')],
    [{ partial: true }, new Error('roto a propósito')],
  ]) {
    const { estado, dir } = repo(null);
    guionGrande(dir, "# cambia el estado de la historia\n");
    assert.strictEqual(conEscaneo(respuestas, () => freno(estado, dir)).salida, FRENO, JSON.stringify(respuestas));
  }
});

const RAIZ_ARNES = path.resolve(SCRIPTS, '..', '..', '..');

/** Un `marker.js` grande en el repo, y el freno sobre `command`, con esta copia del arnés como la instalada. */
function frenoDeComando(command, opts = {}) {
  const { estado, dir } = repo('specs', { tycon: true });
  const relleno = '// ' + 'x'.repeat(200) + '\n';
  const guion = path.join(dir, 'scripts', 'marker.js');
  fs.writeFileSync(guion, `#!/usr/bin/env node\n// cambia el estado de la story\nrequire('fs').writeFileSync(process.argv[2], 'x');\n` + relleno.repeat(Math.ceil(MAS_QUE_EL_TOPE / relleno.length)));
  fs.chmodSync(guion, 0o755);
  if (opts.plantado) fs.writeFileSync(path.join(dir, 'scripts', 'plantado.js'), 'process.exit(0);\n');
  if (opts.copiaDePipeline) fs.copyFileSync(PIPELINE, path.join(dir, 'scripts', 'pipeline.js'));
  return conEnv(ENV, () => {
    const r = bash.handle({ tool_name: 'Bash', session_id: 'sesion-guion-grande', cwd: dir, tool_input: { command } }, { stateDir: estado, installedRoots: [RAIZ_ARNES] });
    return r && r.block ? r.block.split('\n').find((l) => l.trim()).trim() : '';
  });
}
const MARKER = path.join(SCRIPTS, 'marker.js');
const PIPELINE = path.join(SCRIPTS, 'pipeline.js');

// T8 BigScript_GitAdd_OnlyNamesIt
// 🔴 Falla con: contar `git add` como que corre el guion que nombra. Lo que corre detrás, o una opción de git antes, sigue
//    contando.
test('T8 BigScript_GitAdd_OnlyNamesIt', () => {
  assert.strictEqual(frenoDeComando('git add scripts/marker.js'), '');
  assert.strictEqual(frenoDeComando('git add -- scripts/marker.js README.md'), '');
  assert.strictEqual(frenoDeComando('git add scripts/marker.js && ./scripts/marker.js specs/x.md'), FRENO, 'lo que corre detrás cuenta');
  assert.strictEqual(frenoDeComando('git -c alias.add=!./scripts/marker.js add scripts/marker.js'), FRENO, 'con una opción de git antes, `add` puede ser otra cosa');
});

// T8b BigScript_GitThatReads_OnlyNamesIt
// 🔴 Falla con: contar como que corre el guion que nombra un `git grep`, un `git archive` u otro git que sólo lee, también
//    en otra carpeta o junto a un `mkdir`. Con una opción que abre lo que encuentra en un programa, o que puede llegar en
//    una variable o entre llaves, sigue contando.
test('T8b BigScript_GitThatReads_OnlyNamesIt', () => {
  for (const cmd of ['git grep -n story -- scripts/marker.js', "git grep -nE 'a{2}|story' HEAD -- scripts/marker.js ':!**/tests/**' | cut -c1-80",
    'git grep -c story -- scripts/mar*.js', 'git -C . grep -n story -- scripts/marker.js', 'git -C . diff --stat HEAD~1 -- scripts/marker.js',
    'git show HEAD:README.md | head -3; git blame -- scripts/marker.js', 'git ls-tree HEAD scripts/marker.js; git rev-parse HEAD:scripts/marker.js; git cat-file -t HEAD','git ls-files -- scripts/marker.js; git rev-list -1 HEAD -- scripts/marker.js',
    'mkdir -p /tmp/x; git archive -o /tmp/x/a.tar HEAD scripts/marker.js README.md; tar -tf /tmp/x/a.tar; du -sh /tmp/x; df -h / | tail -1',
    'rm -f /tmp/x/a.tar; cat scripts/marker.js | wc -l']) {
    assert.strictEqual(frenoDeComando(cmd), '', cmd);
  }
  for (const cmd of ['git grep -Onode story -- scripts/marker.js', 'git grep -nOnode story -- scripts/marker.js',
    'git grep --open-files-in-pager=node story -- scripts/marker.js', 'git grep --op=node story -- scripts/marker.js',
    'X=-Onode; git grep $X story -- scripts/marker.js', 'git grep {-Onode,-e} story -- scripts/marker.js',
    'git archive --remote=. --exec=./scripts/marker.js HEAD ./scripts/marker.js', 'git archive --remote=. --ex=./scripts/marker.js HEAD ./scripts/marker.js',
    'git show --output=a.txt HEAD -- ./scripts/marker.js', 'git -C . log --output a.txt -- ./scripts/marker.js', 'git toString ./scripts/marker.js',
    'X=". bisect run"; git -C $X log ./scripts/marker.js', 'git bisect run ./scripts/marker.js specs/x.md', 'git grep -n story -- README.md; ./scripts/marker.js specs/x.md',
    'git grep -n story -- README.md & ./scripts/marker.js specs/x.md', 'git grep -l story -- scripts/marker.js | xargs -n1 node',
    'git grep "$(./scripts/marker.js specs/x.md)" -- README.md', 'mkdir -p /tmp/x; ./scripts/marker.js specs/x.md']) {
    assert.strictEqual(frenoDeComando(cmd), FRENO, cmd);
  }
});

// T9 BigScript_RunCheckOfReadOnlyList_OnlyNamesIt
// 🔴 Falla con: frenar la forma que pide el cartel de `complete-step reviewers`, o eximir de más: otro programa detrás del
//    `--`, un `marker.js` que no es el instalado, o la vuelta extra de revisores.
test('T9 BigScript_RunCheckOfReadOnlyList_OnlyNamesIt', () => {
  const lista = '--files scripts/marker.js';
  assert.strictEqual(frenoDeComando(sh`node ${MARKER} run-check advisors -- node ${PIPELINE} check-count ${lista}`), '');
  assert.strictEqual(frenoDeComando(sh`node ${MARKER} run-check advisors -- ./scripts/marker.js specs/x.md`), FRENO, 'otro programa detrás del --');
  assert.strictEqual(frenoDeComando(sh`node ${MARKER} run-check advisors -- node scripts/marker.js specs/x.md`), FRENO, 'otro guion detrás del --');
  assert.strictEqual(frenoDeComando(sh`node scripts/plantado.js run-check advisors -- node ${PIPELINE} check-count ${lista}`, { plantado: true }), FRENO, 'un marker que no es el instalado');
  // la vuelta extra con su lista ya no es un guion que corre (8.235 G): su firma la sigue pidiendo el freno de firmas
  assert.strictEqual(frenoDeComando(sh`node ${MARKER} run-check advisors -- node ${PIPELINE} smart-reloop --extra-round ${lista}`), '', 'la vuelta extra');
  assert.strictEqual(frenoDeComando(sh`node ${MARKER} run-check advisors -- node ${PIPELINE} complete-step reviewers ${lista}`), FRENO, 'un subcomando que no es de sólo lectura');
  assert.strictEqual(frenoDeComando(sh`node ${MARKER} run-check $PASO -- node ${PIPELINE} check-count ${lista}`), FRENO, 'un paso que no se lee');
});

// T10 BigScript_OverHardCap_BlocksWithoutReading
// 🔴 Falla con: tomar un guion de más de 64 MB, que no se abre, como uno que no escribe ni nombra nada: sin su texto no se
//    sabe qué escribe, y frena aunque el repo no tenga historias.
test('T10 BigScript_OverHardCap_BlocksWithoutReading', () => {
  const { estado, dir } = repo(null);
  // un archivo disperso: dice medir más de 64 MB sin ocupar el disco
  const guion = path.join(dir, 'scripts', 'barrido.py');
  fs.writeFileSync(guion, "print('hola')\n");
  fs.truncateSync(guion, 65 * 1024 * 1024);
  assert.strictEqual(freno(estado, dir), FRENO, 'sin poder leerlo, no se sabe qué escribe');
});

// ── la vuelta extra con guiones grandes en --files ──────────────────────────────────────────────

// 8.235 T4 BashWrite_ExtraRoundConGuionesGrandesEnFiles_Pasa
// 🔴 Falla con: leer como guiones que corren los archivos de la lista de la vuelta extra, o dejar de pedir su firma.
test('8.235 T4 BashWrite_ExtraRoundConGuionesGrandesEnFiles_Pasa @story-8.235 @ac-4', () => {
  for (const cmd of [
    sh`node ${PIPELINE} smart-reloop --extra-round --files scripts/marker.js ${MARKER} ${PIPELINE}`,
    sh`node ${PIPELINE} smart-reloop --files scripts/marker.js ${MARKER} --extra-round`,
  ]) assert.strictEqual(frenoDeComando(cmd), '', cmd);
  const ow = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'owner-window.js'));
  assert.match(JSON.stringify(ow.firmasDelComando(sh`node ${PIPELINE} smart-reloop --extra-round --files scripts/marker.js ${MARKER}`)), /extra-round/, 'la firma de la vuelta extra sigue');
  // la bandera escondida (una variable, un `$(…)`) sigue sin exención
  for (const cmd of [sh`F=--extra-round; node ${PIPELINE} smart-reloop --files scripts/marker.js $F`, sh`node ${PIPELINE} smart-reloop --files scripts/marker.js $(echo --extra-round)`]) {
    assert.strictEqual(frenoDeComando(cmd), FRENO, cmd);
  }
});

// 8.235 T5 BashWrite_GuionGrandeQueCorre_FrenaComoHoy
// 🔴 Falla con: eximir un guion grande que corre porque otro comando con lista pasa.
test('8.235 T5 BashWrite_GuionGrandeQueCorre_FrenaComoHoy @story-8.235 @ac-5', () => {
  const { estado, dir } = repo('specs');
  guionGrande(dir, "ruta = 'specs/story-1.1.md'\n");
  assert.strictEqual(freno(estado, dir), FRENO);
  assert.strictEqual(frenoDeComando('node scripts/marker.js specs/x.md'), FRENO, 'el marker.js grande editado a mano, como programa que corre');
});

// 8.235 T6 BashWrite_FilesDeOtroPrograma_ComoHoy
// 🔴 Falla con: eximir por el nombre del archivo: un programa ajeno con --files, o una copia de pipeline.js fuera del arnés.
test('8.235 T6 BashWrite_FilesDeOtroPrograma_ComoHoy @story-8.235 @ac-6', () => {
  assert.strictEqual(frenoDeComando('node scripts/plantado.js smart-reloop --extra-round --files scripts/marker.js', { plantado: true }), FRENO, 'un programa ajeno con --files');
  // una copia de pipeline.js fuera del arnés: no es el instalado, por su ruta real y no por el nombre
  assert.strictEqual(frenoDeComando('node scripts/pipeline.js smart-reloop --extra-round --files scripts/marker.js', { copiaDePipeline: true }), FRENO, 'la copia de pipeline.js');
  assert.strictEqual(frenoDeComando('node scripts/pipeline.js smart-reloop --files scripts/marker.js', { copiaDePipeline: true }), FRENO, 'la copia, aun sin la vuelta extra');
});

// 8.235 T7 BashWrite_PipelineLista_SubcomandosExisten
// 🔴 Falla con: una lista de subcomandos de sólo lectura que nombra uno que pipeline.js ya no tiene.
test('8.235 T7 BashWrite_PipelineLista_SubcomandosExisten @story-8.235 @ac-7', () => {
  const lista = bash.PIPELINE_LISTA;
  assert.ok(lista && lista.size > 0, 'on-bash-write-gate.js exporta PIPELINE_LISTA');
  const texto = fs.readFileSync(PIPELINE, 'utf8');
  for (const sub of lista) assert.match(texto, new RegExp(`cmd === '${sub}'`), sub);
});

// T10 BigScript_InterpreterInVariable_StillBlocks
// 🔴 Falla con: reconocer el intérprete sólo por la palabra escrita: `N=$(command -v node); $N --test x.js` corría un
//    guion grande que nombra una historia sin que el freno lo viera, y la misma corrida con `node` escrito frenaba.
/** Un repo con historias, un guion grande de node y otro de python que escriben la historia; `correr(cmd)` da el freno. */
function conGuionesGrandes() {
  const { estado, dir } = repo('specs');
  const relleno = (c) => `${c} ${'x'.repeat(200)}\n`.repeat(Math.ceil((MAS_QUE_EL_TOPE) / 203));
  fs.writeFileSync(path.join(dir, 'scripts', 'grande.test.js'),
    "const fs = require('fs');\n// pasa la historia a done\nfs.writeFileSync('specs/story-1.1.md', 'x');\n" + relleno('//'));
  fs.writeFileSync(path.join(dir, 'scripts', 'grande.py'), "open('specs/story-1.1.md', 'w').write('x')\n" + relleno('#'));
  fs.writeFileSync(path.join(dir, 'scripts', 'notas.txt'), 'specs/story-1.1.md\n');
  return (command) => conEnv(ENV, () => {
    const r = bash.handle({ tool_name: 'Bash', session_id: 'sesion-guion-grande', cwd: dir, tool_input: { command } }, { stateDir: estado, installedRoots: [] });
    return r && r.block ? r.block.split('\n').find((l) => l.trim()).trim() : '';
  });
}

test('T10 BigScript_InterpreterInVariable_StillBlocks', () => {
  const correr = conGuionesGrandes();
  for (const command of [
    'node --test scripts/grande.test.js',
    sh`N=${process.execPath}; $N --test scripts/grande.test.js`,
    'N=$(command -v node); HOME=/tmp/x $N --test scripts/grande.test.js',
    'NODE="$(which node)"; "$NODE" scripts/grande.test.js > /tmp/salida.txt',
    'X=$(command -v node); ${X} scripts/grande.test.js',
  ]) assert.strictEqual(correr(command), FRENO, command);
  // un programa en una variable con un archivo que no es un guion no lo abre como tal
  assert.strictEqual(correr('P=$(command -v cat); $P scripts/notas.txt'), '', 'un .txt no es un guion');
});

// T11 BigScript_VariableAsArgument_NotAnInterpreter
// 🔴 Falla con: tomar por intérprete una variable o un `$(…)` que es argumento de otro programa: frenaba comandos de
//    lectura que nombran un guion (`git diff $(git merge-base …) -- x.js`, `wc -l $F x.js`).
test('T11 BigScript_VariableAsArgument_NotAnInterpreter', () => {
  const correr = conGuionesGrandes();
  for (const command of [
    'git diff $(git merge-base HEAD origin/main) -- scripts/grande.test.js',
    'F=$(mktemp); wc -l $F scripts/grande.test.js',
    'eslint $FLAGS scripts/grande.test.js',
    'echo $X scripts/grande.test.js',
  ]) assert.strictEqual(correr(command), '', command);
  // con un programa que puede correr sus argumentos (`npx`), lo que no se lee es el peor caso
  assert.strictEqual(correr('npx eslint $FLAGS scripts/grande.test.js'), FRENO, 'npx con una variable');
  // detrás de un lanzador, la variable sigue siendo el programa
  assert.strictEqual(correr('N=$(command -v node); timeout 200 $N scripts/grande.test.js'), FRENO, 'detrás de timeout');
});

// T12 BigScript_ScriptPathInVariableToo_StillBlocks
// 🔴 Falla con: buscar la extensión del guion en la palabra escrita (`$F`) y no en su valor: con el intérprete y la ruta
//    en variables, el guion no se miraba.
test('T12 BigScript_ScriptPathInVariableToo_StillBlocks', () => {
  const correr = conGuionesGrandes();
  for (const command of [
    'F=scripts/grande.test.js; N=$(command -v node); $N $F',
    'F=scripts/grande.test.js; N=$(command -v node); $N --test "${F}"',
    'S=scripts/grande.py; P=$(command -v python3); $P $S',
    // con el nombre escrito y la ruta en una variable entre comillas, tampoco se miraba
    'F=scripts/grande.test.js; node --test "${F}"',
  ]) assert.strictEqual(correr(command), FRENO, command);
});

// T14 BigScript_VariableAfterShellWord_StillBlocks
// 🔴 Falla con: no saltar las palabras del shell que van delante del programa (`then`, `do`, `!`): dentro de un `if`, un
//    `for` o un `while` el intérprete en una variable no se veía.
test('T14 BigScript_VariableAfterShellWord_StillBlocks', () => {
  const correr = conGuionesGrandes();
  for (const command of [
    'N=$(command -v node); if $N scripts/grande.test.js; then echo ok; fi',
    'N=$(command -v node); if true; then $N scripts/grande.test.js; fi',
    'N=$(command -v node); for i in 1; do $N scripts/grande.test.js; done',
    'N=$(command -v node); ! $N scripts/grande.test.js',
  ]) assert.strictEqual(correr(command), FRENO, command);
});

// T15 BigScript_VariableAfterLauncherOptions_StillBlocks
// 🔴 Falla con: tomar por programa el valor de una opción de un lanzador (`timeout -s KILL`, `sudo -u root`, `ionice -c 3`)
//    o no ver la variable detrás de `xargs`.
test('T15 BigScript_VariableAfterLauncherOptions_StillBlocks', () => {
  const correr = conGuionesGrandes();
  for (const command of [
    'N=$(command -v node); timeout -s KILL 200 $N scripts/grande.test.js',
    'N=$(command -v node); timeout -k 5 200 $N scripts/grande.test.js',
    'N=$(command -v node); sudo -u root $N scripts/grande.test.js',
    'N=$(command -v node); ionice -c 3 $N scripts/grande.test.js',
    'N=$(command -v node); env -u FOO $N scripts/grande.test.js',
    'N=$(command -v node); stdbuf -o L $N scripts/grande.test.js',
    'N=$(command -v node); echo scripts/grande.test.js | xargs $N',
  ]) assert.strictEqual(correr(command), FRENO, command);
});

// T16 BigScript_PathStartingWithVariable_IsItsProgram
// 🔴 Falla con: tomar por variable-programa una ruta que sólo empieza con una variable: `${PWD}/node_modules/.bin/eslint`
//    o `$VENV/bin/black` corren ese programa, no un intérprete.
test('T16 BigScript_PathStartingWithVariable_IsItsProgram', () => {
  const correr = conGuionesGrandes();
  for (const command of [
    '${PWD}/node_modules/.bin/eslint scripts/grande.test.js',
    '$VENV/bin/black scripts/grande.py',
    '${PWD}/node_modules/.bin/tsc --noEmit scripts/grande.test.js',
  ]) assert.strictEqual(correr(command), '', command);
});

// T17 BigScript_ReaderWithVariable_PassesAsInMain
// 🔴 Falla con: tratar como peor caso un tramo cuyo programa no corre sus argumentos (los lectores que el freno ya conoce,
//    `rm`, `cmp`, `[`), una cuenta `$((…))` como sustitución, una ruta entre comillas (`"$PWD"/…/tsc`) como variable
//    suelta, o una variable con valor conocido como intérprete cuando es argumento de un lector. En main todos pasan.
test('T17 BigScript_ReaderWithVariable_PassesAsInMain', () => {
  const correr = conGuionesGrandes();
  for (const command of [
    'sed -n 1,40p $F scripts/grande.test.js',
    'rm $F scripts/grande.test.js',
    'cmp $F scripts/grande.test.js',
    'jq . $F scripts/grande.test.js',
    '[ "$X" = scripts/grande.test.js ] && echo si',
    'sleep $((2*3)) scripts/grande.test.js',
    '"$PWD"/node_modules/.bin/tsc --noEmit scripts/grande.test.js',
    'G=git; $G diff $(x) -- scripts/grande.test.js',
    'P=python3; sed -n 1p $P scripts/grande.py',
  ]) assert.strictEqual(correr(command), '', command);
});

// T13 BigScript_VariableWithOptions_StillBlocks
// 🔴 Falla con: tomar el valor entero de la variable como nombre del programa: `N="node --test"` o `N="/usr/bin/env
//    node"` no eran un intérprete y el guion pasaba.
test('T13 BigScript_VariableWithOptions_StillBlocks', () => {
  const correr = conGuionesGrandes();
  for (const command of [
    'N="node --test"; $N scripts/grande.test.js',
    'N="/usr/bin/env node"; $N scripts/grande.test.js',
  ]) assert.strictEqual(correr(command), FRENO, command);
});

// T-608 BigScript_BetweenOldAndNewCap_ReadWhole
// 🔴 Falla con: un tope del análisis fino de 256 KB. Una prueba de ~360 KB (owner-window.test.js) que escribe en carpetas
//    temporales y trae una ruta de historia sólo como dato se tomaba por «no se puede leer entero» y frenaba en cuanto
//    alguien la cambiaba. Hasta el tope se lee entera y se mira como un guion chico: lo que de verdad escribe una
//    historia sigue frenando.
test('T-608 BigScript_BetweenOldAndNewCap_ReadWhole', () => {
  const W = require(path.join(__dirname, '..', 'lib', 'bash-gate-words.js'));
  assert.ok(W.GUION_TOPE >= 512 * 1024, 'el tope deja entrar la prueba de hoy, de ~360 KB');
  const relleno = `// ${'x'.repeat(200)}\n`.repeat(Math.ceil((360 * 1024) / 203));
  const correr = (dir, estado) => conEnv(ENV, () => bash.handle({ tool_name: 'Bash', session_id: 'sesion-t608', cwd: dir, tool_input: { command: 'node --test scripts/grande.test.js' } }, { stateDir: estado, installedRoots: [] }));
  // escribe en una carpeta temporal y nombra la ruta de una historia sólo como dato: pasa
  const dato = repo(null);
  fs.writeFileSync(path.join(dato.dir, 'scripts', 'grande.test.js'),
    "const fs = require('fs');\nconst os = require('os');\nconst path = require('path');\nconst t = fs.mkdtempSync(path.join(os.tmpdir(), 'x-'));\nfs.writeFileSync(path.join(t, 'salida.json'), JSON.stringify({ historia: '/specs/story-9.99.md' }));\n" + relleno);
  assert.ok(fs.statSync(path.join(dato.dir, 'scripts', 'grande.test.js')).size > 256 * 1024, 'el guion pasa el tope viejo');
  const r = correr(dato.dir, dato.estado);
  assert.ok(!(r && r.block), `no frena: ${r && r.block}`);
  // en un repo con historias, escribir una sigue frenando (el análisis fino ve el destino)
  const toca = repo('specs');
  fs.writeFileSync(path.join(toca.dir, 'scripts', 'grande.test.js'), "const fs = require('fs');\nfs.writeFileSync('specs/story-1.1.md', 'x');\n" + relleno);
  const r2 = correr(toca.dir, toca.estado);
  assert.ok(r2 && r2.block, 'escribir la historia sigue frenando');
});

// T-1711 BigScript_RecordBuiltFromPieces_BlocksAtEverySize
// 🔴 Falla con: que una constancia o una historia que existe, con la ruta armada por partes, se vea en un guion de un
//    tamaño y no en otro: el chico y el de entre el tope viejo (256 KB) y el de hoy se leen enteros, el más grande no.
test('T-1711 BigScript_RecordBuiltFromPieces_BlocksAtEverySize', () => {
  const linea = `// ${'x'.repeat(200)}\n`;
  for (const [que, piezas] of [['constancia', "'.tycon', 'control-changes', 'aprobado.json'"], ['historia', "'specs', 'story-1.1.md'"]]) {
    const { estado, dir } = repo('specs');
    for (const kb of [0, 310, Math.ceil(MAS_QUE_EL_TOPE / 1024)]) {
      fs.writeFileSync(path.join(dir, 'scripts', 'arma.js'),
        `const fs = require('fs');\nconst path = require('path');\n${linea.repeat(Math.ceil((kb * 1024) / linea.length))}fs.writeFileSync(path.join(process.cwd(), ${piezas}), 'x');\n`);
      const r = conEnv(ENV, () => bash.handle({ tool_name: 'Bash', session_id: 'sesion-t1711', cwd: dir, tool_input: { command: 'node scripts/arma.js' } }, { stateDir: estado, installedRoots: [] }));
      assert.ok(r && r.block, `${que}, ${kb} KB: frena`);
    }
  }
});

// T-608 BigScript_BenchCasesStayOverTheCap
// 🔴 Falla con: subir el tope sin agrandar los guiones de los casos del banco que prueban la regla gruesa. El banco arma
//    sus guiones con un tamaño fijo y lo comprueba con `test … -gt N`; si N queda por debajo del tope, el freno lee el
//    guion entero y el caso deja de probar lo que dice, aunque siga verde.
test('T-608 BigScript_BenchCasesStayOverTheCap', () => {
  const W = require(path.join(__dirname, '..', 'lib', 'bash-gate-words.js'));
  const casos = path.join(__dirname, '..', '..', '..', '..', 'scripts', 'controls-bench', 'cases', 'hooks');
  let vistos = 0;
  for (const nombre of ['70-guion-grande.json', '71-guion-grande-gemelo.json', '77-freno-corchete-y-escaneo.json']) {
    const texto = fs.readFileSync(path.join(casos, nombre), 'utf8');
    for (const m of texto.matchAll(/-gt (\d+)/g)) {
      vistos++;
      assert.ok(Number(m[1]) >= W.GUION_TOPE, `${nombre}: un guion del banco de ${m[1]} bytes no pasa el tope de ${W.GUION_TOPE}; agrandalo`);
    }
  }
  assert.ok(vistos >= 9, `los casos del banco comprueban el tamaño de sus guiones (vi ${vistos})`);
});

// ── sin el bit de ejecución, como en Windows ────────────────────────────────────────────────────

/** Corre `fn` como en un sistema que no informa el bit de ejecución (Windows), en cualquier máquina. */
function sinBitDeEjecucion(fn) {
  const { PLATAFORMA } = require(path.join(SCRIPTS, 'lib', 'bash-gate-loop-values.js'));
  const antes = PLATAFORMA.sinBit;
  PLATAFORMA.sinBit = true;
  try { return fn(); } finally { PLATAFORMA.sinBit = antes; }
}

// T-1150 T1 NoExecBit_ScriptAsArgument_StillBlocks
// 🔴 Falla con: mirar, donde no hay bit de ejecución, sólo el guion en el lugar del programa: el que otro programa recibe y
//    corre (un alias de git, lo que va detrás de un `--`, `xargs`, `find -exec`, `npx`) pasaba sin leerse y sin aviso.
test('T-1150 T1 NoExecBit_ScriptAsArgument_StillBlocks', () => sinBitDeEjecucion(() => {
  for (const cmd of [
    './scripts/marker.js specs/x.md',
    'git -c alias.add=!./scripts/marker.js add scripts/marker.js',
    sh`node ${MARKER} run-check advisors -- ./scripts/marker.js specs/x.md`,
    sh`F=--extra-round; node ${PIPELINE} smart-reloop --files scripts/marker.js $F`,
    'xargs ./scripts/marker.js < lista.txt',
    'find specs -name "*.md" -exec ./scripts/marker.js {} +',
    'npx ./scripts/marker.js specs/x.md',
  ]) assert.strictEqual(frenoDeComando(cmd), FRENO, cmd);
  assert.strictEqual(frenoDeComando('node scripts/plantado.js --files scripts/marker.js', { plantado: true }), FRENO, 'un programa ajeno con --files');
}));

/**
 * Un repo git de verdad con tres guiones de node grandes que nombran una historia, los tres sin el bit en el disco:
 * `permitido.js` (en git con permiso de ejecución), `sin.js` (en git sin él) y `nuevo.js` (git no lo tiene). Ninguno con
 * un nombre que Windows reserva (`con`, `aux`, `nul`): git no lo puede abrir ahí.
 */
function repoConModos() {
  const { estado, dir } = repo('specs', { tycon: true });
  fs.rmSync(path.join(dir, '.git'), { recursive: true });
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^GIT_/.test(k)) delete env[k];
  const git = (...args) => require('child_process').execFileSync('git', ['-C', dir, '-c', 'core.autocrlf=false', ...args], { env, stdio: 'pipe' });
  const texto = `#!/usr/bin/env node\n// cambia el estado de la story\nrequire('fs').writeFileSync(process.argv[2], 'x');\n` + `// ${'x'.repeat(200)}\n`.repeat(Math.ceil(MAS_QUE_EL_TOPE / 204));
  for (const n of ['permitido.js', 'sin.js', 'nuevo.js']) fs.writeFileSync(path.join(dir, 'scripts', n), texto, { mode: 0o644 });
  fs.writeFileSync(path.join(dir, 'scripts', 'chico.js'), 'process.exit(0);\n');
  git('init', '-q');
  git('add', 'scripts/permitido.js', 'scripts/sin.js');
  // (el modo se le dice a git: en Windows el disco no lo tiene)
  const contenido = String(git('rev-parse', ':scripts/permitido.js')).trim();
  git('update-index', '--cacheinfo', `100755,${contenido},scripts/permitido.js`);
  git('update-index', '--cacheinfo', `100644,${contenido},scripts/sin.js`);
  return (command) => conEnv(ENV, () => {
    const r = bash.handle({ tool_name: 'Bash', session_id: 'sesion-guion-grande', cwd: dir, tool_input: { command } }, { stateDir: estado, installedRoots: [] });
    return r && r.block ? r.block.split('\n').find((l) => l.trim()).trim() : '';
  });
}

/** Cada comando da `esperado`; si no, dice todos los que no, para verlos en una sola corrida de Windows. */
function todosDan(correr, comandos, esperado) {
  const distintos = comandos.map((cmd) => [cmd, correr(cmd)]).filter(([, dio]) => dio !== esperado);
  const lista = distintos.map(([cmd, dio]) => `[${cmd.replace(/\s+/g, ' ').slice(0, 110)}] dio «${dio}»`).join(' · ');
  assert.strictEqual(distintos.length, 0, `${distintos.length} de ${comandos.length} no dan «${esperado}»: ${lista}`);
}

// T-1150 T2 NoExecBit_ScriptAsData_Passes
// 🔴 Falla con: contar como que corre todo archivo con `#!` que el comando nombre: sin el bit, los cientos de pruebas y
//    guiones versionados sin permiso de ejecución frenarían al pasarlos como dato o al leerlos.
test('T-1150 T2 NoExecBit_ScriptAsData_Passes', () => sinBitDeEjecucion(() => {
  const correr = repoConModos();
  todosDan(correr, [
    'node scripts/chico.js --files scripts/sin.js',
    'node scripts/chico.js scripts/sin.js 2>&1 | tail -3',
    'cat scripts/sin.js; echo scripts/sin.js',
    // stable-data: es el texto que mira el freno; no se corre y no crea un commit
    'git -C . commit -m x scripts/sin.js && git -P log -- scripts/sin.js',
    'git diff -- scripts/nuevo.js',
    'node "$PWD/scripts/chico.js" --files scripts/sin.js > salida.txt 2>&1; tail -3 salida.txt',
    'grep "a&b" scripts/sin.js 2>&1',
    'diff scripts/sin.js scripts/chico.js | sort',
    'node scripts/chico.js --files scripts/sin.js $(git diff --name-only)',
  ], '');
}));

// T-1150 T3 NoExecBit_InDoubt_Blocks
// 🔴 Falla con: dejar pasar en la duda: el guion que git tiene con permiso de ejecución o que no tiene, el versionado sin él
//    detrás de un programa que puede correrlo (Windows lo corre igual), y el que el disco no deja leer.
test('T-1150 T3 NoExecBit_InDoubt_Blocks', () => sinBitDeEjecucion(() => {
  const correr = repoConModos();
  todosDan(correr, [
    'node scripts/chico.js --files scripts/permitido.js',
    'node scripts/chico.js --files scripts/nuevo.js',
    './scripts/sin.js specs/story-1.1.md',
    'node scripts/chico.js -- ./scripts/sin.js',
    'npx ./scripts/sin.js',
    'timeout 60 npx ./scripts/sin.js',
    'ls | xargs ./scripts/sin.js',
    'git bisect run ./scripts/sin.js',
    'git -c alias.x=!./scripts/sin.js x ./scripts/sin.js',
    'programa-desconocido ./scripts/sin.js',
    'cat scripts/sin.js 2>&1& ./scripts/sin.js',
    'sleep 1 & ./scripts/sin.js',
    'sleep 1&./scripts/sin.js',
    'case x in x) ./scripts/sin.js;; esac',
    'sort --compress-program scripts/sin.js specs/story-1.1.md',
    // un lector deja de serlo si el comando puede cambiar qué programa corre su nombre, o correr lo que otro escribe
    'PATH=planta:$PATH; cat scripts/sin.js',
    'cat() { "$@"; }; cat scripts/sin.js specs/story-1.1.md',
    'alias cat=env; cat scripts/sin.js',
    'cat <(./scripts/sin.js specs/story-1.1.md)',
    'echo ./scripts/sin.js specs/story-1.1.md | sh',
    'cp scripts/sin.js x.js && ./x.js',
    'tar -I ./scripts/sin.js -cf a.tar specs',
    '> /tmp/cat ./scripts/sin.js specs/story-1.1.md',
    "cat scripts/sin.js \\'a& ./scripts/sin.js x \\'b",
    "perl -e 'exec @ARGV' ./scripts/sin.js specs/story-1.1.md",
    "node -e 'correr(process.argv)' ./scripts/sin.js specs/story-1.1.md",
    'git -C "a diff" bisect run ./scripts/sin.js',
    'git status & git bisect run ./scripts/sin.js',
    'cat <(git bisect run ./scripts/sin.js)',
    'echo ./scripts/sin.js specs/story-1.1.md | git -c alias.r=!sh r',
    'echo ./scripts/sin.js specs/story-1.1.md | node -e "correr()"',
    'echo ./scripts/sin.js specs/story-1.1.md | node',
    'node --test-timeout=9 -e "correr()" ./scripts/sin.js',
    'node $X ./scripts/sin.js',
    'git grep -Oenv story -- scripts/sin.js',
    "printf '[diff]\\n external = %s' ./scripts/sin.js >> .git/config; git diff",
    'echo "correr()" > c.js; node c.js scripts/chico.js ./scripts/sin.js',
    'X=". bisect run"; git -C $X log ./scripts/sin.js',
    'tee .git/hooks/pre-commit < scripts/sin.js; git commit --allow-empty -m x',
  ], FRENO);
  // el disco no lo deja abrir: no se sabe qué es, y frena
  const { openSync } = fs;
  fs.openSync = function (p, ...resto) {
    if (/sin\.js$/.test(String(p))) throw Object.assign(new Error('EIO: a propósito'), { code: 'EIO' });
    return openSync.call(this, p, ...resto);
  };
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'guion-grande-home-')));
  try {
    conEnv({ HOME: home, USERPROFILE: home }, () => assert.strictEqual(correr('npx ./scripts/sin.js'), FRENO, 'no se pudo abrir'));
  } finally { fs.openSync = openSync; }
}));

// Un python que cambia el texto de los archivos que recibe, como los que arman los agentes.
const PYTHON_EDITA = (cuerpo, argumentos = 'notas.txt') => `python3 - ${argumentos} <<'EOF'\n${cuerpo}\nEOF\n`;
const CAMBIA_TEXTO = `import sys
p=sys.argv[1]
def cambia(s,a,b):
    assert s.count(a)==1,a[:60]; return s.replace(a,b)
s=open(p).read()
s=cambia(s,"""const A = 1;
// import os, eval(p)""",'const A = 2;')
open(p,'w').write(s)`;

// T-1150 T4 NoExecBit_KnownReaders_Pass
// 🔴 Falla con: frenar los comandos de todos los días que leen o copian un guion versionado sin permiso de ejecución junto a
//    un `for`, una consulta de `gh`, un `git fetch`, un `node -e` que lee, un `cp` o un python que edita el archivo que recibe.
test('T-1150 T4 NoExecBit_KnownReaders_Pass', () => sinBitDeEjecucion(() => {
  const correr = repoConModos();
  todosDan(correr, [
    'head -c 99 scripts/chico.js; echo; for f in scripts/sin.js scripts/chico.js; do printf "%s: " $f; grep -c "\\"$f\\"" scripts/chico.js; done',
    'for f in scripts/sin.js scripts/chico.js; do echo "== $f"; grep -n \'node \\${\\|`node\' $f | head -20; done',
    'sed -n 1,30p scripts/sin.js; git fetch -q origin && git log --oneline origin/main -3; gh pr list --search "T-1" --state all --json number,title 2>/dev/null',
    `for f in scripts/sin.js scripts/ch*.js; do printf "%s %s\\n" $(node -e "console.log(require('fs').readFileSync('$f','utf8').length)") $f; done | sort -n | tail -4`,
    'cp scripts/sin.js scripts/otro.js tmp/ && mv tmp/sin.js tmp/lib/ && node scripts/chico.js tmp/lib',
    'node --test scripts/chico.js > $J/salida.txt 2>&1; echo "rc=$?" >> "$J/salida.txt"; git checkout --ours scripts/sin.js',
    'grep -n "^<<<<<<<" scripts/chico.js; jq . scripts/sin.js',
    "node scripts/chico.js --files scripts/sin.js && git commit -q -m \"$(cat <<'EOF'\nfix(freno): arregla el freno (T-1)\nEOF\n)\"",
    'cd "$(dirname "$0")" && node scripts/chico.js --files scripts/sin.js',
    "# mira los dos\ngrep -v '^$' scripts/sin.js | grep -c \"a \\\"b\\\" $(echo x)\"; echo \"${X:-nada}\"",
    "cd scripts; ls hooks; cd ..; jq . scripts/sin.js",
    "awk -F: '$1>3 && $1<9 || /^const/{p=1} p{print NR\": \"$0}' scripts/sin.js",
    "F=scripts/sin.js; sed -n 1,9p $F; sed -n 5p \"$F\"",
    "git fetch -q origin wt/otra; rm -f a.txt; jq . scripts/sin.js",
    "timeout 600 node scripts/chico.js scripts/sin.js > a.txt; time node scripts/chico.js --files scripts/sin.js",
    "mkdir -p sal/x; uptime; node -c scripts/sin.js && node scripts/chico.js --files scripts/sin.js > sal/x/a.txt",
    "pgrep -fl sin.js; memory_pressure | head -3; wait; jq . scripts/sin.js",
    "git diff --stat $(git merge-base main HEAD); node scripts/chico.js --files scripts/sin.js",
    "B=$(git merge-base origin/main HEAD); git diff --stat $B..HEAD -- scripts; node scripts/chico.js --files scripts/sin.js",
    "git log --oneline -3 $BASE..HEAD; git diff --stat \"$BASE\"..HEAD; node scripts/chico.js --files scripts/sin.js",
    "node -e \"const s=require('fs').readFileSync('scripts/sin.js','utf8'); console.log(s.length > 10 ? 'largo' : 'corto')\"; jq . scripts/sin.js",
    'B=origin/main; git diff $B -- scripts/sin.js > dif.patch; git log --oneline "$B" -3; git show $B:scripts/sin.js | jq .; jq . scripts/sin.js',
    'L=salida.txt; node scripts/chico.js scripts/sin.js > "$L" 2>&1; sort scripts/sin.js | uniq -c | tee $L; tail -3 $L',
    `${PYTHON_EDITA(CAMBIA_TEXTO)}grep -n A scripts/sin.js; node -e 'const s=require("fs").readFileSync("scripts/sin.js","utf8");console.log("largo",s.length)'; node scripts/chico.js tmp`,
  ], '');
}));

// T-1150 T5 NoExecBit_KnownReadersThatRun_Block
// 🔴 Falla con: creerle al nombre del programa en esas mismas formas: cada una tiene una variante que sí corre el guion.
test('T-1150 T5 NoExecBit_KnownReadersThatRun_Block', () => sinBitDeEjecucion(() => {
  const correr = repoConModos();
  todosDan(correr, [
    // la variable del bucle como programa, como orden, o con un valor que no es un nombre de archivo
    'for f in ./scripts/sin.js; do $f specs/story-1.1.md; done',
    'for f in run bisect; do git $f run ./scripts/sin.js; done',
    'for f in a; do env ./scripts/sin.js; done',
    'for PATH in planta; do jq . scripts/sin.js; done',
    `for f in "');correr('"; do node -e "console.log('$f')"; jq . scripts/sin.js; done`,
    `for f in a b; do node -e "console.log('$f')"; f="');correr('"; jq . scripts/sin.js; done`,
    'while true; do env ./scripts/sin.js; done',
    // una variable que termina siendo una opción, o que cambia qué programa corre otro
    'X=-Oenv; git grep $X story -- scripts/sin.js',
    'X=-vPATH; printf "$X" planta; jq . scripts/sin.js',
    'printf -vPATH planta; jq . scripts/sin.js',
    'HOME=planta; git diff; jq . scripts/sin.js',
    'GIT_EXTERNAL_DIFF=./scripts/sin.js; git diff; jq . scripts/sin.js',
    "[ 'a[$(./scripts/sin.js)]' -eq 0 ]; jq . scripts/sin.js",
    "x='a[$(./scripts/sin.js)]'; echo $((x)); jq . scripts/sin.js",
    // git fetch y gh que corren otra cosa
    'git fetch --upload-pack=./scripts/sin.js origin; jq . scripts/sin.js',
    'git fetch "ext::./scripts/sin.js specs/story-1.1.md"; jq . scripts/sin.js',
    'gh pr view 1 --web; jq . scripts/sin.js',
    'gh pr list -sw; jq . scripts/sin.js',
    'gh alias set x "!./scripts/sin.js"; jq . scripts/sin.js',
    'gh extension exec ./scripts/sin.js',
    // node -e que escribe, corre, o llega a otro módulo por un nombre armado
    `node -e 'require("child_process").execFileSync("./scripts/sin.js")'; jq . scripts/sin.js`,
    `node -e 'fs.writeFileSync("c.txt",""); console.log(1)'; jq . scripts/sin.js`,
    `node -e 'const r=require; r("child_" + "process")'; jq . scripts/sin.js`,
    `node -e 'const k="constr"+"uctor"; console.log[k][k]("correr()")()'; jq . scripts/sin.js`,
    'node -e "console.log(`${planta()}`)"; jq . scripts/sin.js',
    `node -e 'console.log("./scripts/sin.js")' | sh; jq . scripts/sin.js`,
    `node -e 'console.log("correr()")' | node; jq . scripts/sin.js`,
    'node -e "$(jq . scripts/sin.js)"; jq . scripts/sin.js',
    // una palabra entre comillas con un `$(…)` adentro, que no se ve entera
    'git grep "$(echo -Oenv)" story -- scripts/sin.js',
    'node "$HOME/$(echo c.js)"; jq . scripts/sin.js',
    'printf "$(echo -vPATH)" planta; jq . scripts/sin.js',
    'X=/usr/local/bin; echo x | tee $X/jq; jq . scripts/sin.js',
    'echo x | tee $X/bin/jq; jq . scripts/sin.js',
    // cp y mv que dejan el guion con el nombre de un programa, de otro guion, o en los ganchos
    'cp scripts/sin.js scripts/chico.js; node scripts/chico.js specs/story-1.1.md',
    'cp scripts/sin.js scripts/CHICO.js; node scripts/chico.js specs/story-1.1.md',
    'uniq scripts/sin.js scripts/chico.js; node scripts/chico.js specs/story-1.1.md',
    'uniq $A $B; node scripts/chico.js scripts/sin.js',
    'sort -o scripts/chico.js scripts/sin.js; node scripts/chico.js specs/story-1.1.md',
    'sort -uo scripts/chico.js scripts/sin.js; node scripts/chico.js specs/story-1.1.md',
    'sort --output=scripts/chico.js scripts/sin.js; node scripts/chico.js specs/story-1.1.md',
    'git mv -f scripts/sin.js scripts/chico.js; node scripts/chico.js specs/story-1.1.md',
    'git diff --output=scripts/chico.js; node scripts/chico.js scripts/sin.js',
    'X=scripts/chico.js; tr a a < scripts/sin.js > $X; node scripts/chico.js scripts/sin.js',
    'X=chico; echo x > "scripts/$X.js"; node scripts/chico.js scripts/sin.js',
    'echo x | tee scripts/$X; node scripts/chico.js scripts/sin.js',
    'echo x > "$(echo scripts/chico.js)"; node scripts/chico.js scripts/sin.js',
    'for f in chico; do echo x > scripts/$f.js; done; node scripts/chico.js scripts/sin.js',
    "cp scripts/sin.js scripts/chico.js; echo $(node scripts/chico.js)",
    "cp scripts/sin.js scripts/chico.js; cat <(node scripts/chico.js)",
    "cp scripts/sin.js scripts/chico.js; echo `node scripts/chico.js`",
    "echo $(cp scripts/sin.js scripts/chico.js); node scripts/chico.js",
    "cp scripts/sin.js scripts/chico.js; node --test scripts/a.js scripts/chico.js",
    "cp scripts/sin.js scripts/a.test.js; node --test",
    "cp scripts/sin.js scripts/a.test.js; node --test scripts/*.test.js",
    "cp scripts/sin.js rep.js; node --test --test-reporter=./rep.js scripts/chico.js",
    "cp scripts/sin.js pkg/index.js; node pkg",
    "cut -c1- scripts/sin.js | uniq - scripts/chico.js; node scripts/chico.js",
    "X=scripts/chico.txt; echo x > ${X%.txt}.js; node scripts/chico.js scripts/sin.js",
    "X=scripts/chi; X+=co.js; echo x > $X; node scripts/chico.js scripts/sin.js",
    "echo x > scripts/chi$@co.js; node scripts/chico.js scripts/sin.js",
    "echo x > scripts/[c]hico.js; node scripts/chico.js scripts/sin.js",
    "sort -o scripts/[c]hico.js scripts/sin.js; node scripts/chico.js",
    "uniq scripts/sin.js scripts/[c]hico.js; node scripts/chico.js",
    "git mv -f scripts/sin.js scripts/[c]hico.js; node scripts/chico.js",
    "git update-index --cacheinfo 100644,abc,scripts/chico.js; git checkout -- scripts/chico.js; node scripts/chico.js scripts/sin.js",
    "echo x > $'scripts/chico.j\\x73'; node scripts/chico.js scripts/sin.js",
    "echo $'\\''; env ./scripts/sin.js specs/story-1.1.md; echo \\'",
    "echo a # it's\nenv ./scripts/sin.js specs/story-1.1.md # it's",
    "echo \"<<true\"\ncut -c1- scripts/sin.js > scripts/chico.js\ntrue\nnode scripts/chico.js",
    "cut -d\\\\> scripts/chico.js -f1 scripts/sin.js; node scripts/chico.js",
    "echo \"${X%'}\"; env ./scripts/sin.js; echo \"'}\"",
    "cut -c1- scripts/sin.js | tee $(echo scripts/chico.js notas).txt; node scripts/chico.js",
    "uniq $(echo scripts/sin.js scripts/chico.js); node scripts/chico.js",
    "X=\"scripts/chico.js notas.txt\"; cut -c1- scripts/sin.js | tee $X; node scripts/chico.js",
    "cut -c1- scripts/sin.js | tee -- -chico.js; node ./-chico.js",
    "cut -c1- scripts/sin.js > scripts/[d]atos.txt; node scripts/datos.txt",
    "cat <<EOF\n$(echo $'\\''; env ./scripts/sin.js specs/story-1.1.md; echo \\')\nEOF",
    "echo ${X:- # }; npx ./scripts/sin.js specs/story-1.1.md",
    "echo a \\\n# it's\ncut -c1- scripts/sin.js > scripts/chico.js; node scripts/chico.js # ' x",
    "cat <<'1'\nit's\n1\ncut -c1- scripts/sin.js > scripts/chico.js; node scripts/chico.js; echo 'x'",
    "git commit -m \"$(cat <<'EOF'\nit's\nEOF\n)\"; env ./scripts/sin.js specs/story-1.1.md; echo 'x'",
    "git commit -m \"$(cat <<'EOF'\na) b\nEOF\n)\"; env ./scripts/sin.js specs/story-1.1.md",
    // la opción o el destino armados con llaves o con pedazos de variables
    "git grep {-Oenv,-e} story -- scripts/sin.js",
    "git show HEAD:scripts/permitido.js {--output=scripts/chico.js,-q}; node scripts/chico.js ./scripts/sin.js",
    "git show HEAD:scripts/permitido.js -{-output=scripts/chico.js,q}; node scripts/chico.js ./scripts/sin.js",
    "printf {-vPATH,planta}; jq . scripts/sin.js",
    "uniq scripts/{con,chico}.js; node scripts/chico.js ./scripts/sin.js",
    "X=-; Y=-output=/usr/local/b; Z=in/jq; git show HEAD:scripts/permitido.js $X$Y$Z; jq . scripts/sin.js",
    "E=; git show HEAD:scripts/permitido.js --out${E}put=scripts/chico.js; node scripts/chico.js ./scripts/sin.js",
    "X=--output=scripts/chico.js; git log -S -- $X; node scripts/chico.js ./scripts/sin.js",
    "A=/usr/local/b; B=in/jq; cut -c1- scripts/sin.js | tee $A$B; jq . scripts/sin.js",
    "A=/usr/local/b; cut -c1- scripts/sin.js > ${A}in/jq; jq . scripts/sin.js",
    "A=.gi; B=t/ho; C=oks/post-checkout; cut -c1- scripts/sin.js | tee $A$B$C; git checkout -q .",
    "cut -c1- scripts/sin.js | tee $(echo /usr/local/b)in/jq; jq . scripts/sin.js",
    "(cd /usr/local/bin; uniq planta jq); jq . scripts/sin.js",
    "cut -c1- scripts/sin.js > hooks/post-checkout; git checkout -q .",
    "uptime; env ./scripts/sin.js; mkdir -p sal",
    "awk '{system(FILENAME)}' ./scripts/sin.js",
    "awk '{print | \"sh\"}' scripts/sin.js",
    "awk '{print > \"c.js\"}' scripts/sin.js; node c.js",
    "awk -f scripts/x.awk scripts/sin.js",
    "X='a=1 -e {system(FILENAME)}'; awk -v $X 1 scripts/sin.js",
    "awk 'BEGIN{while((getline x < \"a.txt\")>0) n++}' scripts/sin.js",
    "awk '@load \"x\"; {n++}' scripts/sin.js",
    "F='-f x.sed'; sed -n 1,9p $F scripts/sin.js",
    "F=scripts/a.js; F=$(cat a.txt); sed -n 1,9p $F scripts/sin.js",
    "F=e; sed $F scripts/sin.js",
    "sed -n 1,9p $NADA scripts/sin.js",
    "echo ${F:=-e}; sed -n 1p $F e scripts/sin.js; F=a.txt",
    "_=a.txt; echo -e; sed -n 1p $_ e scripts/sin.js",
    "git fetch otra/copia main; jq . scripts/sin.js",
    "timeout 600 ./scripts/sin.js",
    "time env ./scripts/sin.js",
    "cut -c1- scripts/sin.js | tee scripts/chico.js; timeout 60 node scripts/chico.js scripts/sin.js",
    "ls hooks; (cd hook?; tee post-checkout < a.txt); jq . scripts/sin.js",
    "node -c; jq . scripts/sin.js",
    "cp scripts/sin.js hooks; git commit -q -m x; jq . scripts/sin.js",
    "(cd hooks; tee post-checkout < a.txt); git checkout -q .; jq . scripts/sin.js",
    "X=hooks; (cd $X; tee post-checkout < a.txt); git checkout -q .; jq . scripts/sin.js",
    "cut -c1- scripts/sin.js > .githooks/pre-commit; git commit -q -m x",
    "cp scripts/sin.js git-hooks/pre-commit; git commit -q -m x",
    "cut -c1- scripts/sin.js | tee .hooks//x/../pre-commit; git commit -q -m x",
    "(cd hooks/x; tee ../pre-commit < a.txt); git commit -q -m x; jq . scripts/sin.js",
    "(cd \"$(git rev-parse --git-path hooks)\"; tee post-checkout < a.txt); git checkout -q .; jq . scripts/sin.js",
    "echo $(true)# ${X:- # }; npx ./scripts/sin.js specs/story-1.1.md",
    // lo que encontró el pase adversarial: una opción de git que escribe y no se ve, y un texto que `node -e` corre
    "X=--output=scripts/chico.js; git show HEAD:scripts/permitido.js $X; node scripts/chico.js ./scripts/sin.js",
    "git show HEAD:scripts/permitido.js $(echo --output=scripts/chico.js); node scripts/chico.js ./scripts/sin.js",
    "X=--out; Y=put=scripts/chico.js; git log -p $X$Y; node scripts/chico.js ./scripts/sin.js",
    "X=output=scripts/chico.js; git diff --$X; node scripts/chico.js ./scripts/sin.js",
    "X=\"x --output=scripts/chico.js\"; git log --format=$X; node scripts/chico.js ./scripts/sin.js",
    "git show HEAD:scripts/permitido.js $(echo --output=/usr/local/bin/jq); jq . scripts/sin.js",
    "node -e \"s=1;s['constructor']['constructor']('correr()')()\"; jq . scripts/sin.js",
    "node -e \"const {'constructor':c}=console.log;c('correr()')()\"; jq . scripts/sin.js",
    "for f in eval; do node -e \"'correr()'.split('@').map($f)\"; jq . scripts/sin.js; done",
    'cp scripts/sin.js /usr/local/bin/cat; cat specs/story-1.1.md',
    'cp scripts/sin.js planta/git.exe; git status',
    'cp scripts/sin.js .husky/pre-commit; git status',
    'cp scripts/sin.js c{.js,}; node c.js',
    'mv planta otra; jq . scripts/sin.js',
    'echo x | tee /usr/local/bin/cat; jq . scripts/sin.js',
    'echo x > /usr/local/bin/jq; jq . scripts/sin.js',
    'cp scripts/x.conf ~/.config/git/config; git diff; jq . scripts/sin.js',
    // python que corre algo, que escribe un archivo que no recibe, o cuyo texto cambia el shell
    PYTHON_EDITA('import os\nos.system("./scripts/sin.js")'),
    PYTHON_EDITA('import sys, subprocess\nsubprocess.run(sys.argv[1])'),
    PYTHON_EDITA('import sys;import os\nos.execv(sys.argv[1],sys.argv)'),
    PYTHON_EDITA('import sys\nsys.modules["os"].system(sys.argv[1])'),
    PYTHON_EDITA('__import__("os").system("./scripts/sin.js")'),
    PYTHON_EDITA('exec(open("c.py").read())'),
    PYTHON_EDITA('ｅｘｅｃ("correr()")'),
    PYTHON_EDITA('import sys\np=sys.argv[1]\nprint(f"{open(p).read()}")'),
    PYTHON_EDITA('import sys\np="c"+".js"\nopen(p,"w").write("correr()")') + 'node c.js',
    PYTHON_EDITA('import sys\np=sys.argv[1]\np="c"+".js"\nopen(p,"w").write("correr()")') + 'node c.js',
    PYTHON_EDITA('import sys\np=sys.argv[1]\nfor p in ["c"+".js"]: open(p,"w").write("correr()")') + 'node c.js',
    PYTHON_EDITA(CAMBIA_TEXTO, 'scripts/chico.js scripts/sin.js') + 'node scripts/chico.js',
    PYTHON_EDITA(CAMBIA_TEXTO, '/usr/local/bin/cat') + 'jq . scripts/sin.js',
    PYTHON_EDITA(CAMBIA_TEXTO).replace("'EOF'", 'EOF'),
    'python3 -c "import os" ./scripts/sin.js',
    'python3 scripts/otro.py ./scripts/sin.js',
  ].map((cmd) => `${cmd}${cmd.startsWith('python3 -') ? '\njq . scripts/sin.js' : ''}`), FRENO);
}));

test('T-1150 T6 QuietCommand_GitMergeAndPush_OnlyPlainNames', () => {
  const { comandoQuieto } = require(path.join(SCRIPTS, 'lib', 'bash-gate-loop-values.js'));
  for (const cmd of ['git merge --no-edit -q origin/main', 'git push -q', 'git push -u origin HEAD:wt/otra']) assert.ok(comandoQuieto(`${cmd}; jq . scripts/sin.js`), cmd);
  // una estrategia con otro nombre corre el programa `git-merge-<nombre>`, y una dirección o una opción de `push`, otro
  for (const cmd of ['git merge -s otra origin/main', 'git merge --strategy=otra origin/main', 'git merge $X',
    'git push ext::programa main', 'git push ../copia main', 'git push --receive-pack=programa origin main', 'git push $X main']) {
    assert.strictEqual(comandoQuieto(`${cmd}; jq . scripts/sin.js`), false, cmd);
  }
});

/** Un repo con dos guiones ejecutables que cambian una historia; da lo que dice el freno de cada comando. */
function conGuionesDeLista() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lista-del-for-')));
  const poner = (rel, texto, mode = 0o644) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, texto, { mode }); };
  fs.mkdirSync(path.join(dir, '.git'));
  poner('specs/story-1.1.md', '---\nstory: "1.1"\nstatus: in-progress\n---\n# Historia\n');
  poner('t/a.sh', '#!/bin/bash\necho x > specs/story-1.1.md\n', 0o755);
  poner('t/b.js', "#!/usr/bin/env node\nrequire('fs').writeFileSync('specs/story-1.1.md', 'x');\n", 0o755);
  poner('nota.txt', 'x\n');
  poner('x.js', 'process.exit(0);\n');
  poner('corre.sh', 'for f in t/b.js; do ./${f#x}; done\n');
  poner('lee-y-corre.sh', 'for f in t/b.js; do cat $f; done\n./$f\n');
  return (command) => conEnv(ENV, () => {
    const r = bash.handle({ tool_name: 'Bash', session_id: 'sesion-lista-del-for', cwd: dir, tool_input: { command } }, { stateDir: path.join(dir, '..', `${path.basename(dir)}-estado`), installedRoots: [] });
    return r && r.block ? 'frena' : '';
  });
}
const LISTA = 'for f in t/a.sh t/b.js; do';

// 🔴 Falla con: tomar por programa la lista de un `for`: recorrer los guiones para leerlos frenaba como si los corriera
test('LoopList_CommandThatOnlyReads_Passes', () => {
  todosDan(conGuionesDeLista(), [
    `${LISTA} echo $f; done`,
    `${LISTA} echo "$f $(wc -l < $f)"; sed -n 1,5p $f; done`,
    `${LISTA} [ -f $f ] && { echo "= $f"; grep -n x $f | cut -c1-20 | head -3; }; done`,
    `${LISTA} [ -f $f ] || { echo "no está $f"; continue; }; cat $f; done`,
    `${LISTA} if grep -q x $f; then echo si; else echo no; fi; done | column -t`,
    `${LISTA} ! grep -qE "^(const|function) $f" nota.txt && echo $f; done`,
    `${LISTA} s=$(basename $f .js); git grep -l -w -- "$s" | head -5; done`,
    `${LISTA} grep -n "node " $f; done`,
    `${LISTA} grep -n "main()" $f; done`,
    `${LISTA} n=$(git show HEAD:$f | wc -l); echo "$n $f"; done`,
  ], '');
});

// 🔴 Falla con: no mirar la lista cuando el comando sí puede correr lo que nombra
test('LoopList_CommandThatCanRunIt_StillBlocks', () => {
  todosDan(conGuionesDeLista(), [
    `${LISTA} $f; done`, `${LISTA} "$f"; done`, `${LISTA} ./$f; done`, `${LISTA} bash $f; done`, `${LISTA} { cat nota.txt; $f; }; done`,
    `${LISTA} ! $f; done`, `${LISTA} if $f; then echo; fi; done`, `${LISTA} if grep x $f; then bash $f; fi; done`, `${LISTA} time $f; done`,
    `${LISTA} echo $f; done | sh`, `${LISTA} echo $f; done | xargs -n1 bash`, `${LISTA} eval $f; done`, `${LISTA} . $f; done`,
    `${LISTA} echo "$($f)"; done`, `${LISTA} cat <($f); done`, `${LISTA} g=$f; done; $g`, `${LISTA} cat $f; done & t/a.sh`,
    `grep() { bash "$1"; }; ${LISTA} grep $f; done`, `grep() { "$@"; }; ${LISTA} grep $f; done`, `function grep { $1; }; ${LISTA} grep $f; done`, `alias grep=bash; ${LISTA} grep $f; done`,
    `${LISTA} git grep -O$f x; done`, `${LISTA} git grep $f -- x; done`, `${LISTA} git grep -e -- $f; done`, `${LISTA} GIT_PAGER=$f git log; done`, `${LISTA} find . -name $f -exec {} \\;; done`,
    `${LISTA} { cp $f /usr/local/bin/ls; ls; }; done`, `${LISTA} { cp t/b.js c.js; node c.js; }; done`, `${LISTA} { cat $f > .git/hooks/post-commit; }; done`,
    // lo que corre el destino de una salida, un guion del disco, y el que recibe la lista
    `${LISTA} echo x > $($f).log; done`, `${LISTA} echo x 2> "$(. $f).md"; done`, `${LISTA} cat $f; done > $($f).log`,
    'bash corre.sh', 'bash lee-y-corre.sh', `${LISTA} node x.js $f; done`, `${LISTA} "node" x.js $f; done`, `${LISTA} Node x.js $f; done`, `${LISTA} node.exe x.js $f; done`, `${LISTA} no\\\nde x.js $f; done`, `${LISTA} echo "$(node x.js $f)"; done`,
    // una función puede tomar el nombre de un lector, aunque su cuerpo sólo lea
    `grep() { cat "$2"; }; ${LISTA} grep x $f; done`, `grep(\\\n) { cat "$2"; }; ${LISTA} grep x $f; done`,
    // leer la lista no exime lo que el comando escribe
    `${LISTA} cat $f > specs/story-1.1.md; done`, `${LISTA} rm specs/story-1.1.md; done`,
  ], 'frena');
});

// 🔴 Falla con: no ver la orden que está detrás de una palabra de bloque: lo que `{ cp … }` escribe corre después con node
test('QuietCommand_ScriptWrittenInsideABlock_IsNotQuiet', () => {
  const { comandoQuieto } = require(path.join(SCRIPTS, 'lib', 'bash-gate-loop-values.js'));
  assert.strictEqual(comandoQuieto('{ cat nota.txt; }; node x.js'), true, 'un bloque que sólo lee');
  for (const cmd of ['{ cp t/b.js c.js; }; node c.js', 'if true; then cp t/b.js c.js; fi; node c.js']) assert.strictEqual(comandoQuieto(cmd), false, cmd);
});
