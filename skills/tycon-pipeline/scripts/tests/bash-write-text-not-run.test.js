'use strict';
// Lo que el freno de escrituras por consola lee como texto no corre: un comentario de un guion de shell (con su `…` o
// su `$(…)`), el programa de Python que llega por un heredoc con argumentos delante del `<<` (su `for` no es un bucle de
// la consola), y un módulo hondo de otra copia con los bytes de main. Y `$PWD` delante de un guion es la carpeta donde
// corre: el guion se lee como si estuviera escrito sin él, ni de menos (no se mira) ni de más (un comodín).
// Lo que sí corre sigue frenando: una sustitución fuera del comentario o en el cuerpo de un heredoc sin comillas, una
// suite cambiada respecto de main, y un guion que escribe la historia que recibe.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const ORIGEN = path.join(SCRIPTS, '..', '..', '..');
const bash = require(path.join(SCRIPTS, 'on-bash-write-gate.js'));
// en Windows las rutas de laboratorio van al comando con `/`, como las escribe un agente: con `\` sin comillas bash las
// deshace y el freno no ve la carpeta (T-1112, lib/console-paths.js)
const { comoEnLaConsola } = require('./lib/console-paths.js');
const TEMPORALES = [os.tmpdir(), fs.realpathSync(os.tmpdir())];

const SID = 'sesion-texto-que-no-corre';
const CONSTANCIA = '⛔ una constancia de cambio de control no se escribe a mano';
const HISTORIA = '⛔ tycon-pipeline — HISTORIA ESCRITA POR CONSOLA';
const GRANDE = '⛔ tycon-pipeline — GUION QUE NO SE PUEDE LEER ENTERO';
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

/** Un repo de verdad (con git) con una historia en curso, una corrida abierta y los archivos dados. */
function corral(archivos) {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'texto-no-corre-')));
  raices.push(raiz);
  const estado = path.join(raiz, 'estado');
  const repo = path.join(raiz, 'repo');
  fs.mkdirSync(path.join(estado, 'active'), { recursive: true });
  fs.mkdirSync(repo, { recursive: true });
  const todos = { 'specs/story-1.1.md': '---\nstory: "1.1"\nepic: "1"\ntitle: "x"\nstatus: in-progress\n---\n\n# x\n', ...archivos };
  for (const [rel, texto] of Object.entries(todos)) {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), texto);
  }
  git(repo, 'init', '-q', '-b', 'main', '.'); git(repo, 'add', '-A'); git(repo, 'commit', '-q', '-m', 'base');
  fs.writeFileSync(path.join(estado, 'active', `${SID}.json`), JSON.stringify({
    storyId: '1.1', repoPath: repo, storyPath: path.join(repo, 'specs', 'story-1.1.md'), sessionId: SID,
    stepsCompleted: [0, 1, 2, 3], stepsPending: [4, 5, 6, 7, 8],
  }));
  const freno = (command) => conEnv(ENV, () => {
    const r = bash.handle({ tool_name: 'Bash', session_id: SID, cwd: repo, tool_input: { command: comoEnLaConsola(command, TEMPORALES) } }, { stateDir: estado, installedRoots: [path.join(raiz, 'instalado')] });
    return r && r.block ? r.block.split('\n').find((l) => l.trim()).trim() : '';
  });
  return { raiz, repo, freno };
}

// T1 ComentarioDeUnGuion_ConComillasInvertidas_NoCorre
// 🔴 Falla con: leer el `…` o el `$(…)` de un comentario de un guion de shell como un comando que corre (la suite de
//    la CI pública frenaba por un `git rebase --exec` nombrado en un comentario del guion que corre, T-856).
test('T1 ComentarioDeUnGuion_ConComillasInvertidas_NoCorre', () => {
  const c = corral({
    'scripts/entero.sh': '#!/bin/bash\n# un hook (y un `git rebase --exec`) exporta estas variables\necho hola\n',
    'scripts/sustitucion.sh': '#!/bin/bash\n# no hace $(git rebase --exec true) ni nada parecido\necho hola\n',
    'scripts/comilla-suelta.sh': "#!/bin/bash\n# it's a `git rebase --exec` note\necho hola\n",
    'scripts/tests/corre.test.sh': '#!/bin/bash\nbash "$(dirname "$0")/../entero.sh"\n',
  });
  for (const g of ['entero.sh', 'sustitucion.sh', 'comilla-suelta.sh']) {
    assert.strictEqual(c.freno(`bash scripts/${g}`), '', `el comentario de ${g} no corre`);
  }
  assert.strictEqual(c.freno('bash scripts/tests/corre.test.sh'), '', 'tampoco en el guion que corre una suite');
});

// T2 LoQueSiCorre_SigueFrenando
// 🔴 Falla con: sacar como comentario un `#` que no lo es (pegado a una palabra, entre comillas, en el cuerpo de un
//    heredoc sin comillas) o la sustitución de un renglón con un comentario al final.
test('T2 LoQueSiCorre_SigueFrenando', () => {
  const c = corral({
    'scripts/real.sh': '#!/bin/bash\ngit rebase --exec true\n',
    'scripts/antes-del-comentario.sh': '#!/bin/bash\necho `git rebase --exec true` # el comentario va después\n',
    'scripts/pegado.sh': '#!/bin/bash\necho a#b `git rebase --exec true`\n',
    'scripts/entre-comillas.sh': '#!/bin/bash\necho "# `git rebase --exec true`"\n',
    'scripts/heredoc.sh': '#!/bin/bash\ncat <<EOF\n# $(git rebase --exec true)\nEOF\n',
    'scripts/variable.sh': '#!/bin/bash\necho ${#x} `git rebase --exec true`\n',
    // un apóstrofo en un comentario no abre comillas: lo que sigue corre
    'scripts/apostrofo.sh': "#!/bin/bash\n# it's\necho `git rebase --exec true`\n# don't\n",
    // formas donde un renglón que empieza con `#` no es un comentario para el shell
    'scripts/continuado.sh': '#!/bin/bash\necho a\\\n# $(git rebase --exec true)\n',
    'scripts/en-dobles.sh': '#!/bin/bash\necho "a\n# $(git rebase --exec true)\n"\n',
    'scripts/dobles-anidadas.sh': '#!/bin/bash\nx="$(echo "\n# $(git rebase --exec true)\n")"\n',
    'scripts/en-llaves.sh': '#!/bin/bash\necho ${x:-a\n# $(git rebase --exec true)\n}\n',
    'scripts/en-cuenta.sh': '#!/bin/bash\n(( x = 1\n# $(git rebase --exec true)\n))\n',
    'scripts/marca-rara.sh': '#!/bin/bash\ncat <<E-F\nE\n# $(git rebase --exec true)\nE-F\n',
    'scripts/ansi.sh': "#!/bin/bash\necho $'\\' #'\n# $(git rebase --exec true)\n",
    'scripts/subshell.sh': '#!/bin/bash\nx="$( (cd a) ; echo "\n# $(git rebase --exec true)\n")"\n',
  });
  const corren = ['real.sh', 'antes-del-comentario.sh', 'pegado.sh', 'entre-comillas.sh', 'heredoc.sh', 'variable.sh', 'apostrofo.sh',
    'continuado.sh', 'en-dobles.sh', 'dobles-anidadas.sh', 'en-llaves.sh', 'en-cuenta.sh', 'marca-rara.sh', 'ansi.sh', 'subshell.sh'];
  for (const g of corren) {
    assert.strictEqual(c.freno(`bash scripts/${g}`), CONSTANCIA, `${g} corre el rebase`);
  }
});

// T2b FormasQueDesorientanAlLector_SigueFrenando
// 🔴 Falla con: un lector de comentarios que pierde el hilo (cree estar fuera de comillas o de un heredoc cuando el
//    shell no) y blanquea un renglón que bash, zsh o dash corren. Ante cada una de estas formas tiene que rendirse.
test('T2b FormasQueDesorientanAlLector_SigueFrenando', () => {
  const P = '# $(git rebase --exec true)';
  const c = corral({
    // tras `\` y salto, un `#` que empieza palabra es un comentario, y su comilla no abre nada
    // y uno pegado al principio del renglón continuado sigue la palabra de antes (`a#b`): su comilla sí abre
    'scripts/cont-pegado.sh': `#!/bin/bash\necho a\\\n#b "\n${P}\n"\n# "\n`,
    'scripts/cont-y-comentario.sh': `#!/bin/bash\necho a \\\n# dice "\nx="\n${P}\n" # "\n`,
    // después de un `)` de subshell o de un patrón de `case` empieza una palabra
    'scripts/tras-parentesis.sh': `#!/bin/bash\n(true)# dice "\nx="\n${P}\n" # "\n`,
    'scripts/tras-patron-case.sh': `#!/bin/bash\ncase a in\na)# dice "\n;;\nesac\nx="\n${P}\n" # "\n`,
    // en un heredoc sin comillas, `\` y salto une el renglón con el que parece la marca
    'scripts/heredoc-continuado.sh': `#!/bin/bash\ncat <<EOF\na\\\nEOF\n${P}\nEOF\n`,
    // `[[ … ]]` con comillas simples adentro, y `[[` que es un argumento
    'scripts/corchetes-comilla.sh': `#!/bin/bash\n[[ $x == *'"'* ]] || echo "no ]]\n${P}\n" # "\n`,
    'scripts/corchetes-argumento.sh': `#!/bin/bash\necho [[ <<EOF ]]\n${P}\nEOF\n`,
    // un `((` o un `$((` que no es una cuenta
    'scripts/cuenta-es-subshell.sh': `#!/bin/bash\n((echo a; cat <<EOF) )\n${P}\nEOF\n`,
    'scripts/cuenta-es-subshell-dash.sh': `#!/bin/dash\n((echo a; cat <<EOF))\n${P}\nEOF\n`,
    'scripts/sust-pegada-dobles.sh': `#!/bin/bash\nx="$((cd a) ; echo "\n${P}\n")"\n`,
    // `${…}` entre comillas dobles
    'scripts/patron-en-dobles.sh': `#!/bin/bash\nx="\${y%'}"'}'\n${P}\n" # "\n`,
    'scripts/ansi-en-llaves-dobles.sh': `#!/bin/zsh\nx="\${y:-$'}"; cat <<EOF "'}"\n${P}\nEOF\n`,
    // un `case` adentro de `$(…)` después de una continuación
    'scripts/case-tras-continuacion.sh': `#!/bin/zsh\nx="$(true && \\\ncase a in a) echo "\n${P}\n" ;; esac)"\n`,
    'scripts/case-continuado.sh': `#!/bin/zsh\nx="$(case\\\n a in a) echo "\n${P}\n" ;; esac)"\n`,
    // con extglob, el `#` de `@(#a|b)` no es un comentario
    'scripts/extglob.sh': `#!/bin/bash\nshopt -s extglob\necho @(#a|b) "\n)\n${P}\n" # "\n`,
  });
  const shellDe = { 'cuenta-es-subshell-dash.sh': 'dash', 'ansi-en-llaves-dobles.sh': 'zsh', 'case-tras-continuacion.sh': 'zsh', 'case-continuado.sh': 'zsh' };
  for (const g of ['cont-pegado.sh', 'cont-y-comentario.sh', 'tras-parentesis.sh', 'tras-patron-case.sh', 'heredoc-continuado.sh', 'corchetes-comilla.sh',
    'corchetes-argumento.sh', 'cuenta-es-subshell.sh', 'cuenta-es-subshell-dash.sh', 'sust-pegada-dobles.sh', 'patron-en-dobles.sh',
    'ansi-en-llaves-dobles.sh', 'case-tras-continuacion.sh', 'case-continuado.sh', 'extglob.sh']) {
    assert.strictEqual(c.freno(`${shellDe[g] || 'bash'} scripts/${g}`), CONSTANCIA, `${g} corre el rebase`);
  }
});

// T3 HeredocDePythonConArgumentos_SuForNoEsDeLaConsola
// 🔴 Falla con: reconocer el programa del heredoc sólo en la forma `python3 - <<'PY'` (con argumentos delante del
//    `<<`, su `for` se tomaba como un bucle de la consola y la historia pasada como argumento contaba como escrita, T-860).
test('T3 HeredocDePythonConArgumentos_SuForNoEsDeLaConsola', () => {
  const c = corral({});
  const salida = path.join(c.raiz, 'salida.sh');
  const programa = "import sys\nST=sys.argv[2]\na=['x', ST]\nout=' '.join(x for x in a)\nopen(sys.argv[1],'w').write(out)\nPY";
  assert.strictEqual(c.freno(`python3 - ${salida} specs/story-1.1.md <<'PY'\n${programa}`), '', 'la historia sólo se lee');
  assert.strictEqual(c.freno(`S=${c.raiz}; python3 - "$S/salida.sh" "specs/story-1.1.md" <<'PY'\n${programa}`), '', 'con variables y comillas');
  assert.strictEqual(c.freno(`python3 - specs/story-1.1.md ${salida} <<'PY'\nimport sys\nfor x in [1]: pass\nopen(sys.argv[1],'w').write('x')\nPY`), HISTORIA, 'el que escribe la historia que recibe frena');
  assert.strictEqual(c.freno(`python3 - ${salida} <<'PY'\nprint(1)\nPY\nfor f in specs/story-1.1.md; do echo x > "$f"; done`), HISTORIA, 'el for de la consola después del heredoc frena');
  // con `-e` el heredoc es la entrada del programa, que puede pasársela a un shell: su `for` sí puede ser de la consola
  assert.strictEqual(c.freno(`perl -e 'exec "sh", "-s", @ARGV' specs/story-1.1.md <<'EOF'\nfor f in "$1"; do echo x > "$f"; done\nEOF`), HISTORIA, 'perl -e que lanza un shell');
});

// T3b MuchosArgumentosConVariables_SeLeenRapido
// 🔴 Falla con: una lectura de los argumentos que se puede partir de varias maneras (`$A0` como `$A` y `0`): con
//    cientos de argumentos sin heredoc detrás, la expresión tarda sin fin.
test('T3b MuchosArgumentosConVariables_SeLeenRapido', () => {
  const { forDelShell } = require(path.join(SCRIPTS, 'lib', 'bash-gate-records.js'));
  const args = Array.from({ length: 3000 }, (_, i) => `"$A${i}/x" ${'a'.repeat(40)}`).join(' ');
  const desde = performance.now();
  assert.strictEqual(forDelShell(`python3 ${args} x; for f in a; do :; done`), true, 'el for de la consola se ve');
  assert.strictEqual(forDelShell(`python3 - ${args} <<'PY'\nfor x in a: pass\nPY`), false, 'el del programa, no');
  assert.ok(performance.now() - desde < 2000, 'se lee en menos de dos segundos');
});

// T4 PwdDelanteDelGuion_EsLaCarpetaDondeCorre
// 🔴 Falla con: no abrir el guion nombrado con `$PWD` (`node $PWD/x.js <historia>` pasaba sin mirarse) o leerlo como
//    un comodín (`node --test $PWD/x.test.js` frenaba, T-874).
test('T4 PwdDelanteDelGuion_EsLaCarpetaDondeCorre', () => {
  const c = corral({
    'scripts/escribe.js': "require('fs').writeFileSync(process.argv[2], 'x');\n",
    'scripts/escribe-fija.js': "require('fs').writeFileSync('specs/story-1.1.md', 'x');\n",
    'scripts/tests/lee.test.js': "require('node:assert').ok(require('fs').readFileSync('specs/story-1.1.md', 'utf8'));\n",
  });
  for (const forma of ['$PWD', '${PWD}', '"$PWD"']) {
    const g = (rel) => (forma.startsWith('"') ? `"$PWD/${rel}"` : `${forma}/${rel}`);
    assert.strictEqual(c.freno(`node ${g('scripts/escribe.js')} specs/story-1.1.md`), HISTORIA, `${forma}: escribe la historia que recibe`);
    assert.strictEqual(c.freno(`node ${g('scripts/escribe-fija.js')}`), HISTORIA, `${forma}: escribe la historia que nombra`);
    assert.strictEqual(c.freno(`node --test ${g('scripts/tests/lee.test.js')}`), '', `${forma}: la suite que sólo lee pasa`);
  }
  // con cualquier cambio de carpeta, o `PWD` tocado, `$PWD` no se resuelve: el guion inocente de la carpeta de la sesión
  // no tapa al que corre de verdad
  fs.writeFileSync(path.join(c.repo, 'x.js'), 'console.log(1);\n');
  fs.mkdirSync(path.join(c.repo, 'sub'));
  fs.writeFileSync(path.join(c.repo, 'sub', 'x.js'), `require('fs').writeFileSync(${JSON.stringify(path.join(c.repo, 'specs', 'story-1.1.md'))}, 'x');\n`);
  assert.strictEqual(c.freno('node $PWD/x.js'), '', 'sin cambiar de carpeta, el de la sesión es el que corre');
  for (const antes of ['cd sub\n', 'cd sub || true; ', 'c\\d sub && ', "c''d sub && ", 'pushd sub; ', 'PWD+=/sub; ', 'ir() { cd sub; }; ir; ', 'eval "cd sub"; ', 'for PWD in sub; do :; done; ']) {
    assert.strictEqual(c.freno(`${antes}node $PWD/x.js`), HISTORIA, JSON.stringify(antes));
  }
});

/** El arnés del freno (un clon con git y su main) y otra copia del arnés con archivos iguales o cambiados. */
function escena(archivos) {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'texto-no-corre-copia-')));
  raices.push(raiz);
  const estado = path.join(raiz, 'estado');
  fs.mkdirSync(path.join(estado, 'active'), { recursive: true });
  const repo = path.join(raiz, 'repo');
  fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'specs', 'story-1.1.md'), '---\nstory: "1.1"\nepic: "1"\ntitle: "x"\nstatus: in-progress\n---\n\n# x\n');
  git(repo, 'init', '-q', '-b', 'main', '.'); git(repo, 'add', '-A'); git(repo, 'commit', '-q', '-m', 'base');
  const clon = path.join(raiz, 'clon');
  fs.cpSync(SCRIPTS, path.join(clon, 'skills', 'tycon-pipeline', 'scripts'), { recursive: true, filter: (s) => !/[\\/](?:tests|node_modules)$/.test(s) });
  fs.cpSync(path.join(ORIGEN, 'scripts', 'lib'), path.join(clon, 'scripts', 'lib'), { recursive: true });
  fs.cpSync(path.join(ORIGEN, 'scripts', 'setup', 'harness'), path.join(clon, 'scripts', 'setup', 'harness'), { recursive: true });
  for (const [rel, texto] of Object.entries(archivos)) {
    fs.mkdirSync(path.dirname(path.join(clon, rel)), { recursive: true });
    fs.writeFileSync(path.join(clon, rel), texto);
  }
  git(clon, 'init', '-q', '.'); git(clon, 'add', '-A'); git(clon, 'commit', '-q', '-m', 'base');
  git(clon, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  const copia = path.join(raiz, 'copia');
  fs.mkdirSync(path.join(copia, '.git'), { recursive: true });
  for (const rel of Object.keys(archivos)) {
    fs.mkdirSync(path.dirname(path.join(copia, rel)), { recursive: true });
    fs.copyFileSync(path.join(clon, rel), path.join(copia, rel));
  }
  const freno = (command, cwd = repo) => conEnv(ENV, () => {
    const r = require(path.join(clon, 'skills', 'tycon-pipeline', 'scripts', 'on-bash-write-gate.js'))
      .handle({ tool_name: 'Bash', session_id: SID, cwd, tool_input: { command: comoEnLaConsola(command, TEMPORALES) } }, { stateDir: estado, installedRoots: [] });
    return r && r.block ? r.block.split('\n').find((l) => l.trim()).trim() : '';
  });
  return { raiz, repo, clon, copia, freno };
}

// T5 ModuloHondoIgualAMain_NoCuentaComoNoLeido
// 🔴 Falla con: marcar «no se lee entero» a un módulo que queda más allá del tope del recorrido aunque tenga los bytes
//    de main en la misma ruta (`node --test owner-approvals.test.js` frenaba por un módulo igual al instalado, T-893).
test('T5 ModuloHondoIgualAMain_NoCuentaComoNoLeido', () => {
  const NIVELES = require(path.join(SCRIPTS, 'lib', 'bash-gate-words.js')).RECORRIDO_NIVELES + 3;
  const archivos = { 'scripts/tests/hondo.test.js': "require('../lib/m0.js');\n" };
  for (let i = 0; i < NIVELES; i++) archivos[`scripts/lib/m${i}.js`] = `require('./m${i + 1}.js');\n`;
  archivos[`scripts/lib/m${NIVELES}.js`] = "const fs = require('fs'); const path = require('path');\n"
    + "module.exports = (d, n) => fs.writeFileSync(path.join(d, '.github', 'control-changes', n), 'x');\n";
  const e = escena(archivos);
  const suite = path.join(e.copia, 'scripts', 'tests', 'hondo.test.js');
  assert.strictEqual(e.freno(`node --test ${suite}`), '', 'el módulo hondo con los bytes de main es lo revisado');
  fs.appendFileSync(path.join(e.copia, 'scripts', 'lib', `m${NIVELES}.js`), '// cambiado\n');
  assert.strictEqual(e.freno(`node --test ${suite}`), GRANDE, 'el módulo hondo cambiado sigue frenando');
});

// T5b TopeDelRecorrido_LoIgualAMain_NoGastaLugar
// 🔴 Falla con: contar en el tope del recorrido los módulos iguales a main, o los del árbol del freno. Un programa del
//    arnés carga más módulos que el tope, y uno solo cambiado más allá contaba como no leído: frenaba sin mirar qué hace.
//    El de más allá se lee, también si se llega a él por otro sin cambios: sano pasa, y si escribe una constancia frena por
//    eso. Con más distintos de main que el tope, lo de más allá sigue contando como no leído.
test('T5b TopeDelRecorrido_LoIgualAMain_NoGastaLugar', () => {
  const N = require(path.join(SCRIPTS, 'lib', 'bash-gate-words.js')).RECORRIDO_ARCHIVOS + 10;
  const CARPETA = path.join('scripts', 'grande');
  const ultimo = `m${N - 1}.js`;
  const archivos = { 'scripts/grande/principal.js': Array.from({ length: N }, (_, i) => `require('./m${i}.js');\n`).join('') };
  for (let i = 0; i < N; i++) archivos[`scripts/grande/m${i}.js`] = i === N - 2 ? "require('./detras.js');\n" : `module.exports = ${i};\n`;
  archivos['scripts/grande/detras.js'] = 'module.exports = 0;\n';
  const e = escena(archivos);
  const sano = "module.exports = (d) => require('fs').writeFileSync(d, 'una historia');\n";
  // la ruta va por partes: entera, el freno de esta sesión leería esta prueba como un guion que escribe una constancia
  const registro = ['.tycon', 'control-changes', 'a.json'].join('/');
  const escribeConstancia = `require('fs').writeFileSync('${registro}', '{}');\n`;
  const correr = (arbol, rel, texto) => {
    const modulo = path.join(arbol, CARPETA, rel);
    const antes = fs.readFileSync(modulo);
    fs.writeFileSync(modulo, texto);
    try { return e.freno(`node ${path.join(arbol, CARPETA, 'principal.js')}`); } finally { fs.writeFileSync(modulo, antes); }
  };
  for (const [cual, arbol, rel] of [
    ['otra copia', e.copia, ultimo],
    ['otra copia, por uno sin cambios', e.copia, 'detras.js'],
    ['el árbol del freno, por uno sin cambios', e.clon, 'detras.js'],
  ]) {
    assert.strictEqual(correr(arbol, rel, sano), '', `${cual}: el cambiado de más allá se lee, y sano pasa`);
    assert.strictEqual(correr(arbol, rel, escribeConstancia), CONSTANCIA, `${cual}: el que escribe una constancia frena por lo que dice`);
  }
  // uno demasiado grande para leerlo entero, más allá del tope: lo que carga también se mira
  fs.writeFileSync(path.join(e.copia, CARPETA, 'suelto.js'), escribeConstancia);
  const pesado = `${'// relleno\n'.repeat(60000)}require('./suelto.js');\n`;
  assert.strictEqual(correr(e.copia, ultimo, pesado), GRANDE, 'lo que carga uno grande de más allá no se saltea');
  for (let i = 0; i < N - 2; i++) fs.appendFileSync(path.join(e.copia, CARPETA, `m${i}.js`), '// cambiado\n');
  assert.strictEqual(correr(e.copia, ultimo, sano), GRANDE, 'con más distintos de main que el tope, lo de más allá cuenta como no leído');
});

// T6 SuiteDeShellCambiada_SeLeeYFrena
// 🔴 Falla con: eximir una suite de shell cambiada respecto de main (sus `git -C "$R" merge` de juguete se leen: lo
//    cambiado no es lo revisado). La igual a main pasa (T-913: frenaba con el arnés instalado atrasado).
test('T6 SuiteDeShellCambiada_SeLeeYFrena', () => {
  const suite = '#!/bin/bash\nR="$(mktemp -d)"\ngit -C "$R" init -q\ngit -C "$R" merge -q b -m "merge b en a" >/dev/null 2>&1\n';
  const e = escena({ 'scripts/tests/juguete.test.sh': suite });
  const ruta = path.join(e.copia, 'scripts', 'tests', 'juguete.test.sh');
  assert.strictEqual(e.freno(`bash ${ruta}`), '', 'la suite con los bytes de main pasa');
  fs.appendFileSync(ruta, 'echo cambiada\n');
  assert.strictEqual(e.freno(`bash ${ruta}`), CONSTANCIA, 'la suite cambiada se lee y su merge frena');
});

// T7 SuiteDeJavaScript_QueNombraUnaConstanciaComoDato_Pasa
// 🔴 Falla con: tomar como escrita la constancia que una suite arma en su carpeta temporal (T-878).
test('T7 SuiteDeJavaScript_QueNombraUnaConstanciaComoDato_Pasa', () => {
  const c = corral({
    'scripts/tests/datos.test.js': "const fs = require('fs'); const os = require('os'); const path = require('path');\n"
      + "const d = fs.mkdtempSync(path.join(os.tmpdir(), 'c-'));\n"
      + "const n = path.join(d, '.github', 'control-changes', 'n.md');\n"
      + 'fs.mkdirSync(path.dirname(n), { recursive: true }); fs.writeFileSync(n, \'x\');\n',
  });
  assert.strictEqual(c.freno('node --test scripts/tests/datos.test.js'), '');
});
