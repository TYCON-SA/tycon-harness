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

// T7 GuionDeShellEnDisco_EnvConCualquierAsignacion_Frena
// 🔴 Falla con: `env` con una asignación que no es un nombre válido del shell (`BASH_FUNC_x%%=…`, `A%=1`, `'A B=1'`,
// `A\ B=1`) o con una opción que lleva valor (`-u X`, `-P dir`) tomada como el programa, sin leer el guion que corre
// detrás; o una función o un guion de arranque pasados por el entorno (`BASH_FUNC_…`, `BASH_ENV`, un nombre armado detrás
// de `env`) que pasan, aunque pueden cambiar lo que hace cualquier comando del guion (T-1095).
test('T7 GuionDeShellEnDisco_EnvConCualquierAsignacion_Frena — env no corta la lectura y la función por el entorno frena', () => {
  const c = corral();
  try {
    const freno = juzgador(c);
    fs.writeFileSync(path.join(c.repo, 'o.sh'), '#!/bin/sh\ngit remote set-url origin https://example.invalid/otro.git\n');
    const ORIGIN = '⛔ cambiar a dónde apunta origin, así escrito, no se puede firmar';
    const ENTORNO = '⛔ tycon-pipeline — FUNCIÓN O GUION DE ARRANQUE POR EL ENTORNO';
    for (const cmd of ['env A%=1 bash g.sh', "env 'A B=1' bash g.sh", 'env -u X bash g.sh', 'env -- A%=1 bash g.sh', 'env A\\=1 sh g.sh']) {
      assert.strictEqual(freno(cmd), HISTORIA, cmd);
    }
    for (const cmd of ['bash o.sh', 'env A%=1 bash o.sh', 'env "A B=1" bash o.sh', 'env -u X bash o.sh', 'env A\\ B=1 bash o.sh',
      'env "a\\"b c=1" bash o.sh', 'env -iu X bash o.sh', 'env -P /usr/bin bash o.sh', 'env "A\\=1" bash o.sh']) {
      assert.strictEqual(freno(cmd), ORIGIN, cmd);
    }
    for (const cmd of ["env 'BASH_FUNC_x%%=() { :; }' bash o.sh", 'env BASH_FUNC_x%%=1 bash ok.sh', "env -u X 'BASH_FUNC_y()=() { :; }' sh ok.sh",
      'env BASH_"FUNC"_git%%=1 bash ok.sh', "env $'BASH_\\x46UNC_git%%=1' bash ok.sh", 'P=BASH_FUN; env "${P}C_git%%=1" bash ok.sh',
      'env "$(cat f)" bash ok.sh', 'BASH_ENV=o.sh bash ok.sh', 'export BASH_ENV=o.sh; bash ok.sh', 'bash -c "env BASH_FUNC_x%%=1 bash ok.sh"',
      'env -S "BASH_FUNC_x%%=1 bash ok.sh"', 'BASH_ENV+=o.sh bash ok.sh', '(BASH_ENV=o.sh bash ok.sh)', '/usr/bin/[e]nv "$(cat f)" bash ok.sh',
      // una cadena `$'…'` detrás de `env` se lee como un nombre armado: frena aunque sea una asignación común
      "env $'A\\=1' bash o.sh", "N='BASH_FUNC_x%%=() { :; }'; env \"$N\" bash ok.sh"]) {
      assert.strictEqual(freno(cmd), ENTORNO, cmd);
    }
    // nombrarla en un texto que no es una asignación no frena, y una asignación común tampoco
    // stable-data: los comandos sólo se le pasan al freno como texto; ninguno corre ni crea un commit
    for (const cmd of ['grep -rn BASH_FUNC_ .', 'rg BASH_FUNC_ lib', 'env | grep BASH_FUNC_', 'git commit -q -m "frena BASH_FUNC_"',
      'env A%=1 bash ok.sh', 'ENV=prod node -e 1', 'env FOO=$(pwd) node -e 1', 'T=bash; env -u X "$T" ok.sh']) {
      assert.strictEqual(freno(cmd), '', cmd);
    }
  } finally { fs.rmSync(c.raiz, { recursive: true, force: true }); }
});

// T8 GuionDeShellEnDisco_EnvConCarpeta_Frena
// 🔴 Falla con: el guion de un `env -C carpeta` (también `--chdir`, pegado, detrás de otras letras, repetido, anidado o
// con otro envoltorio) buscado sólo en la carpeta del comando, sin leerlo en la del `-C`; lo que escribe con su ruta
// relativa resuelto desde la carpeta del comando; el guion que ese guion corre buscado fuera de la carpeta del `-C`;
// `env --unset X` o `--chdir sub` (también abreviadas) tomando el valor por el programa; o una carpeta que no se lee tal
// cual (`"$D"`, `$(…)`, un comodín), también detrás de `then`, `while` o `!` o con un `nice -n 5` delante del shell, que
// deja correr el guion sin mirarlo (T-1096).
test('T8 GuionDeShellEnDisco_EnvConCarpeta_Frena — el guion se busca en la carpeta de env -C, y si no se lee, frena', () => {
  const c = corral();
  try {
    const freno = juzgador(c);
    const sub = path.join(c.repo, 'sub');
    fs.mkdirSync(path.join(sub, 'otra'), { recursive: true });
    // stable-data: ningún guion corre; el freno sólo los lee
    fs.writeFileSync(path.join(sub, 'o.sh'), '#!/bin/sh\ngit remote set-url origin https://example.invalid/otro.git\n');
    fs.writeFileSync(path.join(sub, 'otra', 'o2.sh'), '#!/bin/sh\ngit remote set-url origin https://example.invalid/otro.git\n');
    fs.writeFileSync(path.join(sub, 'h.sh'), '#!/bin/sh\necho x > ../specs/story-1.1.md\n');
    fs.writeFileSync(path.join(sub, 'bien.sh'), '#!/bin/sh\necho hola > notas.txt\n');
    // el que corre otro guion de su carpeta (segundo nivel)
    fs.writeFileSync(path.join(sub, 'a.sh'), '#!/bin/sh\nbash b.sh\n');
    fs.writeFileSync(path.join(sub, 'b.sh'), '#!/bin/sh\ngit remote set-url origin https://example.invalid/otro.git\n');
    // uno inocente con el mismo nombre en la carpeta del comando no tapa al de la del `-C`
    fs.writeFileSync(path.join(c.repo, 'o.sh'), '#!/bin/sh\necho hola\n', { mode: 0o755 });
    const ORIGIN = '⛔ cambiar a dónde apunta origin, así escrito, no se puede firmar';
    const SIN_CARPETA = '⛔ tycon-pipeline — GUION EN UNA CARPETA QUE NO SE PUEDE LEER';
    // el env de GNU acepta una opción larga abreviada mientras no sea ambigua: la entera, recortada
    const abbreviate = (option) => option.slice(0, 5);
    for (const cmd of ['env -C sub bash o.sh', 'env --chdir=sub bash o.sh', 'env --chdir sub bash o.sh', 'env -Csub bash o.sh',
      'env -i -C sub bash o.sh', 'env -iC sub sh o.sh', 'env -C sub A=1 bash o.sh', 'env -C sub ./o.sh', "env -C 'sub' bash o.sh",
      'env -C sub -- bash o.sh', 'env -u X -C sub bash o.sh', 'env -C sub/otra bash o2.sh', 'env -C sub bash otra/o2.sh',
      'env -C sub env -C otra bash o2.sh', 'nice env -C sub bash o.sh', 'env -C sub nice bash o.sh', 'cd sub && env -C otra bash o2.sh',
      'env -C x -C sub bash o.sh', 'bash -c "env -C sub bash o.sh"', 'cd sub && env --unset X bash o.sh', 'cd x && cd ../sub && bash o.sh',
      'env -C sub bash a.sh', `env ${abbreviate('--chdir')}=sub bash o.sh`, `env ${abbreviate('--chdir')} sub bash o.sh`,
      `cd sub && env ${abbreviate('--unset')} X bash o.sh`, 'if true; then env -C sub bash o.sh; fi']) {
      assert.strictEqual(freno(cmd), ORIGIN, cmd);
    }
    for (const cmd of ['env -C sub bash h.sh', 'env --chdir=sub sh h.sh']) assert.strictEqual(freno(cmd), HISTORIA, cmd);
    for (const cmd of ['env -C "$D" bash o.sh', 'env -C $(echo sub) bash o.sh', 'env -C "$D" ./o.sh', 'env --chdir="$D" sh o.sh',
      'env -C sub env -C "$D" bash o2.sh', 'env -C sub* bash o.sh', 'env -C "$D" A=1 nohup bash o.sh',
      'if true; then env -C "$D" bash o.sh; fi', 'env -C "$D" nice -n 5 bash o.sh', 'env -C "$D" timeout 5 bash o.sh',
      'while env -C "$D" bash o.sh; do :; done', '! env -C "$D" ./o.sh', 'env -C $(git rev-parse --show-toplevel)/sub bash o.sh',
      'env -C "$(cd "$(dirname x)" && pwd)" bash o.sh', 'sleep 1 & env -C "$D" bash o.sh', 'case x in x) env -C "$D" bash o.sh;; esac',
      'f() { env -C "$D" bash o.sh; }; f', 'echo o.sh | env -C "$D" xargs bash', '\\env -C "$D" bash o.sh', '"env" -C "$D" bash o.sh',
      "en''v -C \"$D\" bash o.sh"]) {
      assert.strictEqual(freno(cmd), SIN_CARPETA, cmd);
    }
    // lo inocente pasa: el guion que no escribe nada que importe, y otro programa en una carpeta que no se lee
    for (const cmd of ['env -C sub bash bien.sh', 'env -C sub true; bash ok.sh', 'env -C "$D" ls', 'env -C "$D" node -e 1',
      'grep -rn "env -C" .', 'bash o.sh', 'env -C "$D" nice -n 5 ls',
      'env -C "$(git rev-parse --show-toplevel)" npm test -- tests/x.test.js', 'env -C $(echo sub) ls', 'env -C "$D" xargs ls',
      'env CI=1 npm test --coverage', "echo 'env -C \"$D\" ./run.sh' >> notas.md",
      // stable-data: el comando sólo se le pasa al freno como texto; no corre ni crea un commit
      "git commit -q -m 'usar env -C \"$D\" bash o.sh'"]) {
      assert.strictEqual(freno(cmd), '', cmd);
    }
  } finally { fs.rmSync(c.raiz, { recursive: true, force: true }); }
});

// T9 GuionDeShellEnDisco_CdALaCarpeta_SeVuelveALeer
// 🔴 Falla con: el `cd` que el lector pone delante de un guion de otra carpeta lleva la ruta de Windows con `\`
// (`cd 'C:\lab\sub'`), o entera con un `~`, un `$` o una comilla en una carpeta de arriba: el lector de carpetas no la
// sigue, el guion que ese guion corre no se lee, y pasa (T-1134).
test('T9 GuionDeShellEnDisco_CdALaCarpeta_SeVuelveALeer — el cd a la carpeta del guion se puede seguir', () => {
  const { cdDeLaCarpeta, carpetasPosibles } = require(path.join(SCRIPTS, 'lib', 'bash-gate-cd-parts.js'));
  assert.strictEqual(cdDeLaCarpeta('C:\\lab\\sub', 'C:\\lab', 'win32'), 'cd C:/lab/sub');
  assert.strictEqual(cdDeLaCarpeta('C:\\mi lab\\sub', 'C:\\mi lab', 'win32'), "cd 'C:/mi lab/sub'");
  assert.strictEqual(cdDeLaCarpeta('C:\\RUNNER~1\\lab\\sub', 'C:\\RUNNER~1\\lab', 'win32'), 'cd sub');
  assert.strictEqual(cdDeLaCarpeta('/lab/sub', '/lab', 'linux'), 'cd /lab/sub');
  // en Mac y Linux la barra invertida es parte del nombre: no se cambia por `/`
  assert.strictEqual(cdDeLaCarpeta('/lab/a\\b', '/lab', 'darwin'), "cd '/lab/a\\b'");
  for (const arriba of ['/lab', '/mi lab', '/RUNNER~1', '/a$b', "/o'b", '/a{b', '/a[b']) {
    const r = carpetasPosibles([`${cdDeLaCarpeta(`${arriba}/sub`, arriba, 'linux')}\nbash b.sh`], arriba);
    assert.ok(!r.sinResolver && r.carpetas.some((d) => path.basename(d) === 'sub'), `${arriba}: ${JSON.stringify(r)}`);
  }
});

// 🔴 Falla con: el mismo hueco, visto desde el freno entero.
test('T10 GuionDeShellEnDisco_CarpetaDeArribaRara_SegundoNivelFrena — con un ~, un $, una comilla o un espacio arriba del repo', () => {
  const c = corral();
  try {
    for (const nombre of ['RUNNER~1', 'a$b', "o'b", 'mi lab', 'a[b']) {
      const repo = path.join(c.raiz, nombre, 'repo');
      const sub = path.join(repo, 'sub');
      for (const d of [path.join(repo, '.git'), path.join(repo, '.tycon'), sub]) fs.mkdirSync(d, { recursive: true });
      // stable-data: ningún guion corre; el freno sólo los lee
      fs.writeFileSync(path.join(sub, 'a.sh'), '#!/bin/sh\nbash b.sh\n');
      fs.writeFileSync(path.join(sub, 'b.sh'), '#!/bin/sh\ngit remote set-url origin https://example.invalid/otro.git\n');
      fs.writeFileSync(path.join(sub, 'bien.sh'), '#!/bin/sh\necho hola > notas.txt\n');
      const freno = juzgador({ ...c, repo });
      assert.strictEqual(freno('env -C sub bash a.sh'), '⛔ cambiar a dónde apunta origin, así escrito, no se puede firmar', nombre);
      assert.strictEqual(freno('env -C sub bash bien.sh'), '', nombre);
    }
  } finally { fs.rmSync(c.raiz, { recursive: true, force: true }); }
});

// T11 GuionDeShellEnDisco_EntornoComoSiempre_Frena
// 🔴 Falla con: un comando que pasa una función o un guion de arranque por el entorno, o corre un guion desde un `env -C`
// que no se lee, que pasa aunque no sólo lee: con un programa entre dos `env`, anidado, con varios `-S`, o con el valor de
// una opción de un programa que lee; o un comando que sólo nombra esas palabras, que frena
test('T11 GuionDeShellEnDisco_EntornoComoSiempre_Frena — la regla del entorno en todas sus formas', () => {
  const c = corral();
  try {
    const freno = juzgador(c);
    const ENTORNO = '⛔ tycon-pipeline — FUNCIÓN O GUION DE ARRANQUE POR EL ENTORNO';
    const CARPETA = '⛔ tycon-pipeline — GUION EN UNA CARPETA QUE NO SE PUEDE LEER';
    // stable-data: los comandos sólo se le pasan al freno como texto; ninguno corre
    for (const prog of ['chrt 1', 'taskset -c 0', 'flock f', 'chroot /', 'xargs', 'ssh host', 'watch', 'A=1 xargs']) {
      assert.strictEqual(freno(`env ${prog} env -C "$D" bash g.sh`), CARPETA, prog);
    }
    for (const cmd of ["env -S 'chrt 1 env -C \"$D\" bash g.sh'", 'env -S x -S x -S x -S x env -C "$D" bash g.sh',
      String.raw`bash -c 'bash -c "bash -c \"env -C \\\"\$D\\\" bash g.sh\""'`]) {
      assert.strictEqual(freno(cmd), CARPETA, cmd);
    }
    for (const cmd of ['echo $($($($($($($(env BASH_ENV=g.sh bash ok.sh)))))))', "ag --pager 'BASH_ENV=g.sh bash' foo",
      "ack --pager='BASH_ENV=g.sh bash' foo", "rg --pre 'BASH_ENV=g.sh' foo", "sort --compress-program='BASH_ENV=g.sh' f",
      "grep -r 'BASH_ENV=' . | sh", "grep -r 'BASH_ENV=' $D", "X=1 grep -r 'BASH_ENV=' .", "nice grep -r 'BASH_ENV=' ."]) {
      assert.strictEqual(freno(cmd), ENTORNO, cmd);
    }
    // nombrar esas palabras sin asignarlas no frena
    for (const cmd of ['grep -rn BASH_FUNC_ .', "rg 'BASH_ENV' lib", 'env | grep BASH_ENV']) {
      assert.strictEqual(freno(cmd), '', cmd);
    }
  } finally { fs.rmSync(c.raiz, { recursive: true, force: true }); }
});
