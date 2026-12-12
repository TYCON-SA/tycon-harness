'use strict';
// T-940: el freno de historias lee los guiones de shell que ya están en el disco y el comando corre (`bash g.sh`,
// `sh ./g.sh`, `source g.sh`, `. g.sh`, `./g.sh`), y los guiones de Node o Python que esos guiones lanzan. Antes pasaban
// aunque escribieran la historia, mientras `node w.js` frenaba. T-946: también la historia que el guion recibe como
// argumento, la de un `for` y la que escribe después de un `cd` propio.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SCRIPTS = path.join(__dirname, '..');
const bash = require(path.join(SCRIPTS, 'on-bash-write-gate.js'));
const MAS_QUE_EL_TOPE = 256 * 1024 + 4096;

const SID = 'sesion-guion-de-shell';
const HISTORIA = '⛔ tycon-pipeline — HISTORIA ESCRITA POR CONSOLA';
const ENV = { TYCON_LEDGER_VISIBLE: undefined, TYCON_STORY_GATE: undefined, TYCON_NO_RUN_CHANGE: '1' };

function conEnv(vars, fn) {
  const antes = {};
  for (const k of Object.keys(vars)) { antes[k] = process.env[k]; if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k]; }
  try { return fn(); } finally {
    for (const k of Object.keys(vars)) { if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k]; }
  }
}

/** Un repo con una historia en curso, los guiones que la escriben y uno que no, y una instalación del arnés. */
function corral() {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'guion-shell-')));
  const estado = path.join(raiz, 'estado');
  const repo = path.join(raiz, 'repo');
  const instalado = path.join(raiz, 'instalado');
  for (const d of [path.join(estado, 'active'), path.join(repo, '.git'), path.join(repo, '.tycon'), path.join(repo, 'specs'), instalado]) {
    fs.mkdirSync(d, { recursive: true });
  }
  fs.writeFileSync(path.join(repo, 'specs', 'story-1.1.md'), '---\nstory: "1.1"\nepic: "1"\ntitle: "x"\nstatus: in-progress\n---\n\n# x\n');
  const ejecutable = { mode: 0o755 };
  fs.writeFileSync(path.join(repo, 'g.sh'), '#!/bin/sh\necho x > specs/story-1.1.md\n', ejecutable);
  // editada en el lugar, y la ruta en una variable que se escribe en otro renglón
  fs.writeFileSync(path.join(repo, 'sed.sh'), "#!/bin/sh\nsed -i '' 's/in-progress/done/' specs/story-1.1.md\n", ejecutable);
  fs.writeFileSync(path.join(repo, 'var.sh'), '#!/bin/sh\nF=specs/story-1.1.md\necho hola\necho x > "$F"\n', ejecutable);
  fs.writeFileSync(path.join(repo, 'w.js'), "require('fs').writeFileSync('specs/story-1.1.md', 'x');\n");
  fs.writeFileSync(path.join(repo, 'w.py'), "open('specs/story-1.1.md', 'w').write('x')\n");
  fs.writeFileSync(path.join(repo, 'h.sh'), '#!/bin/sh\nnode ./w.js\n', ejecutable);
  fs.writeFileSync(path.join(repo, 'p.sh'), '#!/bin/sh\npython3 w.py\n', ejecutable);
  // un guion que corre a otro guion de shell que escribe la historia
  fs.writeFileSync(path.join(repo, 'n.sh'), '#!/bin/sh\nbash g.sh\n', ejecutable);
  fs.writeFileSync(path.join(repo, 'ok.sh'), '#!/bin/sh\necho hola > notas.txt\nnode -e 1\n', ejecutable);
  // uno que sólo nombra la historia en un comentario
  fs.writeFileSync(path.join(repo, 'comenta.sh'), '#!/bin/sh\n# antes: echo x > specs/story-1.1.md\necho hola > notas.txt\n', ejecutable);
  // una prueba que arma historias de muestra en su carpeta temporal: entra con un `cd` que no se resuelve
  fs.writeFileSync(path.join(repo, 'muestra.test.sh'), '#!/bin/sh\nT="$(mktemp -d)"\ncd "$T"\nmkdir -p specs\nprintf -- "---\\nstatus: done\\n---\\n" > "$T/specs/story-9.9.md"\ncat "$T/specs/story-9.9.md"\n', ejecutable);
  const relleno = `# ${'x'.repeat(200)}\n`;
  fs.writeFileSync(path.join(repo, 'grande.sh'), `#!/bin/sh\n${relleno.repeat(Math.ceil(MAS_QUE_EL_TOPE / relleno.length))}echo x > specs/story-1.1.md\n`, ejecutable);
  fs.writeFileSync(path.join(instalado, 'arnes.sh'), '#!/bin/sh\necho x > specs/story-1.1.md\n', ejecutable);
  // T-946: la historia que llega como argumento, la de un `for` y la que se escribe después de un `cd` del guion
  fs.writeFileSync(path.join(repo, 'specs', '1-2-algo.md'), '---\nstory: "1.2"\nepic: "1"\ntitle: "y"\nstatus: in-progress\n---\n\n# y\n');
  fs.writeFileSync(path.join(repo, 'specs', 'notas.md'), '# notas\n');
  fs.mkdirSync(path.join(repo, 'docs'));
  fs.writeFileSync(path.join(repo, 'arg.sh'), '#!/bin/sh\necho x > "$1"\n', ejecutable);
  fs.writeFileSync(path.join(repo, 'todos.sh'), '#!/bin/sh\nfor f in "$@"; do\n  sed -i \'\' \'s/a/b/\' "$f"\ndone\n', ejecutable);
  fs.writeFileSync(path.join(repo, 'llama.sh'), '#!/bin/sh\nbash arg.sh "$1"\n', ejecutable);
  fs.writeFileSync(path.join(repo, 'for.sh'), "#!/bin/sh\nfor f in specs/*.md; do sed -i '' 's/a/b/' \"$f\"; done\n", ejecutable);
  fs.writeFileSync(path.join(repo, 'cd.sh'), '#!/bin/sh\ncd specs && echo x > story-1.1.md\n', ejecutable);
  fs.writeFileSync(path.join(repo, 'cd-renglon.sh'), '#!/bin/sh\ncd specs\necho hola\necho x > 1-2-algo.md\n', ejecutable);
  // el `cd` de un `( … )` no sigue afuera, y en otra carpeta un `.md` que no es una historia pasa
  // la revisión de Fable: la variable propia de una función, la del `for` reusada después de su `done` y el `cd` de una
  // función que no se llamó no son lo que parecen; `for f; do`, `${1:-x}` y un `cd` con su salida a otro lado, sí
  fs.writeFileSync(path.join(repo, 'funcion.sh'), '#!/bin/sh\nemit() { echo "$2" > "$1"; }\ngrep -q done "$1" && emit build/rep.txt ok\n', ejecutable);
  fs.writeFileSync(path.join(repo, 'for-reusa.sh'), '#!/bin/sh\nfor f in specs/*.md; do grep -c status "$f"; done\nf=build/resumen.txt\necho listo > "$f"\nfor f in $(find build -name "*.tmp"); do rm "$f"; done\n', ejecutable);
  fs.writeFileSync(path.join(repo, 'cd-funcion.sh'), '#!/bin/sh\nentrar() {\n  cd specs\n}\necho x > 1-2-algo.md\n', ejecutable);
  fs.writeFileSync(path.join(repo, 'for-args.sh'), '#!/bin/sh\nfor f; do\n  echo x > "$f"\ndone\n', ejecutable);
  fs.writeFileSync(path.join(repo, 'defecto.sh'), '#!/bin/sh\necho x > "${1:-notas.txt}"\n', ejecutable);
  fs.writeFileSync(path.join(repo, 'cd-callado.sh'), '#!/bin/sh\ncd specs >/dev/null\necho x > story-1.1.md\n', ejecutable);
  fs.writeFileSync(path.join(repo, 'cd-ok.sh'), '#!/bin/sh\n(cd specs && cat 1-2-algo.md)\necho x > 1-2-algo.md\ncd docs\necho x > notas.md\n', ejecutable);
  return { raiz, estado, repo, instalado };
}

function juzgador({ estado, repo, instalado }) {
  return (c) => conEnv(ENV, () => {
    const r = bash.handle({ tool_name: 'Bash', session_id: SID, cwd: repo, tool_input: { command: c } }, { stateDir: estado, installedRoots: [instalado] });
    return r && r.block ? r.block.split('\n').find((l) => l.trim()).trim() : '';
  });
}

// T1 GuionDeShellEnDisco_EscribeLaHistoria_Frena
// 🔴 Falla con: el freno de historias sin leer el guion de shell del disco que el comando corre, de cualquiera de las
// cinco formas, o sin ver la edición en el lugar o la ruta guardada en una variable del guion.
test('T1 GuionDeShellEnDisco_EscribeLaHistoria_Frena — bash, sh, source, el punto y como programa', () => {
  const c = corral();
  try {
    const freno = juzgador(c);
    assert.strictEqual(freno('echo x > specs/story-1.1.md'), HISTORIA, 'la línea suelta, como siempre');
    for (const cmd of ['bash g.sh', 'sh ./g.sh', 'source g.sh', '. g.sh', './g.sh', 'env FOO=1 bash g.sh', 'bash n.sh', 'bash sed.sh', 'bash var.sh']) {
      assert.strictEqual(freno(cmd), HISTORIA, cmd);
    }
  } finally { fs.rmSync(c.raiz, { recursive: true, force: true }); }
});

// T2 GuionDeShellEnDisco_LanzaGuionQueEscribe_Frena
// 🔴 Falla con: el guion de Node o de Python que lanza un guion de shell del disco sin mirar.
test('T2 GuionDeShellEnDisco_LanzaGuionQueEscribe_Frena — el guion de Node o Python que corre el guion de shell', () => {
  const c = corral();
  try {
    const freno = juzgador(c);
    assert.strictEqual(freno('node w.js'), HISTORIA, 'el guion de Node nombrado, como siempre');
    for (const cmd of ['bash h.sh', './h.sh', 'sh p.sh']) assert.strictEqual(freno(cmd), HISTORIA, cmd);
  } finally { fs.rmSync(c.raiz, { recursive: true, force: true }); }
});

// T3 GuionDeShellEnDisco_NoTocaHistorias_Pasa
// 🔴 Falla con: frenar un guion de shell que no escribe ninguna historia, uno que la nombra sólo en un comentario, la
// prueba que arma historias de muestra en su carpeta temporal, o el de la instalación del arnés.
test('T3 GuionDeShellEnDisco_NoTocaHistorias_Pasa — lo que no escribe la historia y lo del arnés instalado', () => {
  const c = corral();
  try {
    const freno = juzgador(c);
    for (const cmd of ['bash ok.sh', './ok.sh', 'bash comenta.sh', 'bash -n g.sh', 'bash muestra.test.sh', `bash ${path.join(c.instalado, 'arnes.sh')}`]) {
      assert.strictEqual(freno(cmd), '', cmd);
    }
  } finally { fs.rmSync(c.raiz, { recursive: true, force: true }); }
});

// T4 GuionDeShellGrande_NombraHistoriaYEscribe_Frena
// 🔴 Falla con: dejar pasar un guion de shell que no se lee entero y escribe la ruta de una historia.
test('T4 GuionDeShellGrande_NombraHistoriaYEscribe_Frena — el que no se lee entero', () => {
  const c = corral();
  try {
    assert.strictEqual(juzgador(c)('bash grande.sh'), HISTORIA);
  } finally { fs.rmSync(c.raiz, { recursive: true, force: true }); }
});

// T5 GuionDeShellEnDisco_HistoriaPorArgumento_Frena
// 🔴 Falla con: el guion de shell que escribe lo que recibe como argumento (`"$1"`, `"$@"` en un `for`, o pasado a otro
// guion) sin mirar qué le pasó el comando (T-946).
test('T5 GuionDeShellEnDisco_HistoriaPorArgumento_Frena — la ruta que el guion recibe', () => {
  const c = corral();
  try {
    const freno = juzgador(c);
    for (const cmd of ['bash arg.sh specs/story-1.1.md', './arg.sh specs/story-1.1.md', 'F=specs/story-1.1.md; bash arg.sh "$F"', 'bash todos.sh specs/notas.md specs/1-2-algo.md', 'bash llama.sh specs/story-1.1.md']) {
      assert.strictEqual(freno(cmd), HISTORIA, cmd);
    }
    for (const cmd of ['bash for-args.sh specs/story-1.1.md', 'bash defecto.sh specs/story-1.1.md']) assert.strictEqual(freno(cmd), HISTORIA, cmd);
    for (const cmd of ['bash arg.sh notas.txt', 'bash arg.sh specs/notas.md', 'bash todos.sh specs/notas.md', 'bash ok.sh specs/story-1.1.md', 'bash funcion.sh specs/story-1.1.md', 'bash defecto.sh']) {
      assert.strictEqual(freno(cmd), '', cmd);
    }
  } finally { fs.rmSync(c.raiz, { recursive: true, force: true }); }
});

// T6 GuionDeShellEnDisco_ForYCdPropio_Frena
// 🔴 Falla con: no poner las palabras de un `for` donde el guion usa su variable, o mirar desde la carpeta del comando el
// renglón que viene después de un `cd` del guion (T-946).
test('T6 GuionDeShellEnDisco_ForYCdPropio_Frena — el for con comodín y el cd del guion', () => {
  const c = corral();
  try {
    const freno = juzgador(c);
    for (const cmd of ['bash for.sh', 'bash cd.sh', 'bash cd-renglon.sh', 'bash cd-callado.sh']) assert.strictEqual(freno(cmd), HISTORIA, cmd);
    assert.strictEqual(freno('bash cd-ok.sh'), '', 'el cd de un ( … ) no sigue afuera, y en docs/ un .md que no es historia pasa');
    assert.strictEqual(freno('bash for-reusa.sh'), '', 'la variable del for vale hasta su done');
    assert.strictEqual(freno('bash cd-funcion.sh'), '', 'el cd de una función no sigue afuera de su cuerpo');
  } finally { fs.rmSync(c.raiz, { recursive: true, force: true }); }
});
