'use strict';
require('./lib/own-tmp.js'); // la carpeta temporal propia del archivo, borrada al salir: va antes de que algo lea os.tmpdir()
// Un guion grande que vive en otra copia del arnés (una carpeta de trabajo aparte) no es del árbol del freno, pero si sus
// bytes son los mismos que main tiene en esa misma ruta, es lo revisado: el freno lo trata como al de su propio árbol. Y
// con `node --test` cada archivo nombrado es un guion que corre, no sólo el primero.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
// un guion más grande que lo que el freno lee entero: sale del tope, así sigue siéndolo si el tope cambia
const MAS_QUE_EL_TOPE = require(path.join(__dirname, '..', 'lib', 'bash-gate-words.js')).GUION_TOPE + 44 * 1024;
const { execFileSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const ORIGEN = path.join(SCRIPTS, '..', '..', '..');
const FRENO = '⛔ tycon-pipeline — GUION QUE NO SE PUEDE LEER ENTERO';
const HISTORIA = '⛔ tycon-pipeline — HISTORIA ESCRITA POR CONSOLA';
const ENV = { TYCON_LEDGER_VISIBLE: undefined, TYCON_STORY_GATE: undefined, TYCON_NO_RUN_CHANGE: '1' };

function conEnv(vars, fn) {
  const antes = {};
  for (const k of Object.keys(vars)) { antes[k] = process.env[k]; if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k]; }
  try { return fn(); } finally {
    for (const k of Object.keys(vars)) { if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k]; }
  }
}

const GIT_ENV = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z', GIT_AUTHOR_NAME: 'b', GIT_AUTHOR_EMAIL: 'b@acme.test', GIT_COMMITTER_NAME: 'b', GIT_COMMITTER_EMAIL: 'b@acme.test' };
for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete GIT_ENV[k];

/** Un guion más grande que el tope del freno que escribe una historia (y la nombra). */
function grande(extra = '') {
  const relleno = '// ' + 'x'.repeat(200) + '\n';
  return `const fs = require('fs');\nfs.writeFileSync('specs/story-1.1.md', 'x');\n${extra}` + relleno.repeat(Math.ceil((MAS_QUE_EL_TOPE) / relleno.length));
}

/**
 * El arnés del freno (un clon con git y su main), el repo con historias donde corre el comando y otra copia del arnés
 * (una carpeta de trabajo sin el freno: sólo un `.git`) con los mismos archivos que main.
 */
function escena() {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'copia-revisada-')));
  const estado = path.join(raiz, 'estado');
  fs.mkdirSync(path.join(estado, 'active'), { recursive: true });
  const repo = path.join(raiz, 'repo');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'specs', 'story-1.1.md'), '---\nstory: "1.1"\nepic: "1"\ntitle: "x"\nstatus: in-progress\n---\n\n# x\n');
  const clon = path.join(raiz, 'clon');
  fs.cpSync(SCRIPTS, path.join(clon, 'skills', 'tycon-pipeline', 'scripts'), { recursive: true, filter: (s) => !/[\\/](?:tests|node_modules)$/.test(s) });
  fs.cpSync(path.join(ORIGEN, 'scripts', 'lib'), path.join(clon, 'scripts', 'lib'), { recursive: true });
  fs.cpSync(path.join(ORIGEN, 'scripts', 'setup', 'harness'), path.join(clon, 'scripts', 'setup', 'harness'), { recursive: true });
  fs.mkdirSync(path.join(clon, 'scripts', 'tests'), { recursive: true });
  fs.mkdirSync(path.join(clon, 'scripts', 'tools'), { recursive: true });
  fs.writeFileSync(path.join(clon, 'scripts', 'tests', 'grande.test.js'), "require('../tools/herramienta.js');\n" + grande());
  fs.writeFileSync(path.join(clon, 'scripts', 'tools', 'herramienta.js'), grande());
  fs.writeFileSync(path.join(clon, 'scripts', 'tests', 'chica.test.js'), "require('node:assert');\n");
  const git = (...a) => execFileSync('git', ['-C', clon, '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...a], { stdio: 'ignore', env: GIT_ENV });
  git('init', '-q', '.'); git('add', '-A'); git('commit', '-q', '-m', 'base');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  const copia = path.join(raiz, 'copia');
  fs.mkdirSync(path.join(copia, '.git'), { recursive: true });
  for (const rel of ['scripts/tests/grande.test.js', 'scripts/tools/herramienta.js', 'scripts/tests/chica.test.js']) {
    fs.mkdirSync(path.dirname(path.join(copia, rel)), { recursive: true });
    fs.copyFileSync(path.join(clon, rel), path.join(copia, rel));
  }
  const freno = (command, arbol = clon) => conEnv(ENV, () => {
    const r = require(path.join(arbol, 'skills', 'tycon-pipeline', 'scripts', 'on-bash-write-gate.js'))
      .handle({ tool_name: 'Bash', session_id: 'sesion-copia-revisada', cwd: repo, tool_input: { command } }, { stateDir: estado, installedRoots: [] });
    return r && r.block ? r.block.split('\n').find((l) => l.trim()).trim() : '';
  });
  return { raiz, repo, clon, copia, git, freno };
}

// T1 CopiaIgualAMain_Pasa
// 🔴 Falla con: creerle sólo al árbol del freno (la suite de coordinación de una carpeta de trabajo, igual a main, no
//    corre sola), o eximir la suite sin mirar lo que importa.
test('T1 CopiaIgualAMain_Pasa', () => {
  const e = escena();
  assert.equal(e.freno(`node --test ${path.join(e.copia, 'scripts', 'tests', 'grande.test.js')}`), '', 'los mismos bytes que main en la misma ruta: es lo revisado');
  assert.equal(e.freno(`node ${path.join(e.copia, 'scripts', 'tools', 'herramienta.js')}`), '', 'también sin --test');
});

// T1b InstalacionSinGit_ComparaConElArbol
// 🔴 Falla con: pedir git en el árbol del freno (la instalación no lo tiene: el arreglo no llega a ninguna máquina), o
//    creerle a cualquier copia sin comparar los bytes.
test('T1b InstalacionSinGit_ComparaConElArbol', () => {
  const e = escena();
  const instalado = path.join(e.raiz, 'instalado');
  fs.cpSync(e.clon, instalado, { recursive: true, filter: (x) => !/[\\/]\.git$/.test(x) });
  const suite = path.join(e.copia, 'scripts', 'tests', 'grande.test.js');
  assert.equal(e.freno(`node --test ${suite}`, instalado), '', 'los mismos bytes que el árbol instalado en la misma ruta pasan');
  fs.appendFileSync(path.join(e.copia, 'scripts', 'tools', 'herramienta.js'), '// cambiada\n');
  assert.equal(e.freno(`node --test ${suite}`, instalado), FRENO, 'lo que importa, cambiado, frena');
  const otra = path.join(e.copia, 'scripts', 'otra.js');
  fs.copyFileSync(path.join(instalado, 'scripts', 'tools', 'herramienta.js'), otra);
  assert.equal(e.freno(`node ${otra}`, instalado), FRENO, 'en otra ruta frena');
});

// T1c CopiaRevisada_ConUnaHistoriaDeArgumento_Frena
// 🔴 Falla con: eximir la copia revisada de todo (una historia entre sus argumentos ya no frena).
test('T1c CopiaRevisada_ConUnaHistoriaDeArgumento_Frena', () => {
  const e = escena();
  assert.equal(e.freno(`node ${path.join(e.copia, 'scripts', 'tools', 'herramienta.js')} specs/story-1.1.md`), HISTORIA, 'la historia por argumento sigue frenando');
});

// T2 CopiaQueNoEsLaDeMain_Frena
// 🔴 Falla con: eximir cualquier copia de un archivo del arnés (cambiada), una con los bytes de main en otra ruta, la
//    que importa un módulo cambiado, o una igual a un commit que no está en main.
test('T2 CopiaQueNoEsLaDeMain_Frena', () => {
  const e = escena();
  const suite = path.join(e.copia, 'scripts', 'tests', 'grande.test.js');
  const herramienta = path.join(e.copia, 'scripts', 'tools', 'herramienta.js');
  fs.appendFileSync(herramienta, '// cambiada\n');
  assert.equal(e.freno(`node --test ${suite}`), FRENO, 'la suite igual a main que importa un módulo cambiado frena');
  assert.equal(e.freno(`node ${herramienta}`), FRENO, 'un byte distinto de main frena');
  const otraRuta = path.join(e.copia, 'scripts', 'otra.js');
  fs.copyFileSync(path.join(e.clon, 'scripts', 'tools', 'herramienta.js'), otraRuta);
  assert.equal(e.freno(`node ${otraRuta}`), FRENO, 'los bytes de main en otra ruta frenan');
  const local = path.join(e.clon, 'scripts', 'tools', 'herramienta.js');
  fs.appendFileSync(local, '// sólo en el clon\n');
  e.git('commit', '-q', '-am', 'local');
  fs.copyFileSync(local, herramienta);
  assert.equal(e.freno(`node ${herramienta}`), FRENO, 'igual a un commit del clon que no está en main frena');
  const sinGit = path.join(e.raiz, 'suelta', 'scripts', 'tools', 'herramienta.js');
  fs.mkdirSync(path.dirname(sinGit), { recursive: true });
  fs.copyFileSync(path.join(e.copia, 'scripts', 'tests', 'grande.test.js'), sinGit);
  assert.equal(e.freno(`node ${sinGit}`), FRENO, 'fuera de una copia con git no hay ruta que comparar: frena');
});

// T3 NodeTest_CadaArchivoEsUnGuion
// 🔴 Falla con: mirar sólo el primer archivo de `node --test` (una suite chica delante esconde un guion grande que
//    escribe historias), o tomar como guiones los argumentos de un `node guion.js a b` sin --test.
test('T3 NodeTest_CadaArchivoEsUnGuion', () => {
  const e = escena();
  const chica = path.join(e.copia, 'scripts', 'tests', 'chica.test.js');
  const escritor = path.join(e.repo, 'escritor.test.js');
  fs.writeFileSync(escritor, grande('// nuevo\n'));
  assert.equal(e.freno(`node --test ${escritor}`), FRENO, 'solo frena (como hoy)');
  assert.equal(e.freno(`node --test ${chica} ${escritor}`), FRENO, 'con otra suite delante también frena');
  assert.equal(e.freno(`node --test --test-concurrency=1 ${chica} ${escritor}`), FRENO, 'con opciones de --test también');
  assert.equal(e.freno(`node --test --test-name-pattern T1 ${chica} ${escritor}`), FRENO, 'con una opción de valor aparte también');
  assert.equal(e.freno(`node --test ${chica} ${path.join(e.copia, 'scripts', 'tests', 'grande.test.js')}`), '', 'dos suites revisadas pasan');
  assert.equal(e.freno(`node --test ${chica} - ${escritor}`), FRENO, 'detrás de un - también');
  assert.equal(e.freno(`node --test ${chica} ${path.join(e.repo, 'escr*.test.js')}`), FRENO, 'por un comodín también');
  assert.equal(e.freno(`node --test "${path.join(e.repo, 'escr*.test.js')}"`), FRENO, 'por un comodín entre comillas (lo expande node) también');
  assert.equal(e.freno(`node --test ${chica} ${path.join(e.repo, '{escritor,otro}.test.js')}`), FRENO, 'por llaves también');
  assert.equal(e.freno(`echo ${escritor} | xargs node --test ${chica}`), FRENO, 'por xargs también');
  assert.equal(e.freno(`node ${chica} ${escritor}`), '', 'sin --test, lo que sigue al guion es un argumento');
});

// T4 NodeTest_ComodinesYRedirecciones
// 🔴 Falla con: frenar un comodín de más de 200 suites inocuas (cortar la lista en 200), no abrir una ruta con `[id]`
//    literal que escribe historias, o abrir como suite el destino de una redirección.
test('T4 NodeTest_ComodinesYRedirecciones', () => {
  const e = escena();
  const muchas = path.join(e.raiz, 'muchas');
  fs.mkdirSync(muchas);
  for (let i = 0; i < 230; i++) fs.writeFileSync(path.join(muchas, `s${i}.test.js`), "require('node:assert');\n");
  assert.equal(e.freno(`node --test ${path.join(muchas, '*.test.js')}`), '', '230 suites inocuas por comodín pasan');
  fs.writeFileSync(path.join(muchas, 's999.test.js'), grande('// escondido\n'));
  assert.equal(e.freno(`node --test ${path.join(muchas, '*.test.js')}`), FRENO, 'un escritor entre ellas frena');
  const conCorchetes = path.join(e.raiz, 'app', '[id]');
  fs.mkdirSync(conCorchetes, { recursive: true });
  fs.writeFileSync(path.join(conCorchetes, 'w.test.js'), grande('// corchetes\n'));
  assert.equal(e.freno(`node --test '${path.join(conCorchetes, 'w.test.js')}'`), FRENO, 'una ruta con [id] literal se abre');
  const salida = path.join(e.raiz, 'salida.txt');
  fs.writeFileSync(salida, grande('// salida\n'));
  const chica = path.join(e.copia, 'scripts', 'tests', 'chica.test.js');
  assert.equal(e.freno(`node --test ${chica} > ${salida}`), '', 'el destino de una redirección no es una suite');
});

// T5 NodeTest_EnUnBucle_MiraCadaArchivo
// 🔴 Falla con: no mirar el guion que llega en la variable de un `for` o de un `while read` (`node --test "$f"`), en
//    primer plano o de fondo, o soltar la ruta armada con la variable (`t/$f`, `$f.test.js`).
test('T5 NodeTest_EnUnBucle_MiraCadaArchivo', () => {
  const e = escena();
  const chica = path.join(e.copia, 'scripts', 'tests', 'chica.test.js');
  const escritor = path.join(e.repo, 'escritor.test.js');
  fs.writeFileSync(escritor, grande('// nuevo\n'));
  fs.mkdirSync(path.join(e.repo, 't'));
  fs.copyFileSync(escritor, path.join(e.repo, 't', 'w.test.js'));
  for (const c of [
    `for f in ${chica} ${escritor}; do node --test "$f" | grep ok; done`,
    `for f in ${chica} ${escritor}; do node --test "$f" | grep ok; done &`,
    `for f in ${escritor}; do node $f; done`,
    'ls *.test.js | while read f; do node --test "$f"; done',
    'ls t | while read f; do node --test "t/$f"; done',
    'for f in escritor; do node --test "$f.test.js"; done',
  ]) assert.equal(e.freno(c), FRENO, c);
  assert.equal(e.freno(`for f in ${chica}; do node --test "$f"; done`), '', 'un bucle sobre una suite inocua pasa');
});

// T6 Bucle_NoTapaLoQueSigue_YUsaSuLista
// 🔴 Falla con: que el guion abierto como candidato de un bucle (sin argumentos) tape la historia que recibe cuando
//    corre después; cambiar la variable por un comodín cuando la lista del `for` se ve (abre todas las suites de la
//    carpeta), o no ver la carpeta dentro de la variable ni las comillas del medio.
test('T6 Bucle_NoTapaLoQueSigue_YUsaSuLista', () => {
  const e = escena();
  const chica = path.join(e.copia, 'scripts', 'tests', 'chica.test.js');
  fs.writeFileSync(path.join(e.repo, 'tool.js'), "console.log(process.argv[2]);\n");
  assert.equal(e.freno(`for f in ${chica} tool.js; do node --test "$f"; done; node tool.js specs/story-1.1.md`), HISTORIA, 'el bucle delante no tapa la historia del que sigue');
  assert.equal(e.freno('node "$NADA"; node tool.js specs/story-1.1.md'), HISTORIA, 'una variable sin valor delante tampoco');
  fs.mkdirSync(path.join(e.repo, 't'));
  fs.writeFileSync(path.join(e.repo, 't', 'w.test.js'), grande('// carpeta\n'));
  assert.equal(e.freno('for f in t/w; do node --test "$f.test.js"; done'), FRENO, 'la carpeta dentro de la variable');
  assert.equal(e.freno('ls t | while read f; do node --test t/"$f"; done'), FRENO, 'las comillas del medio');
  assert.equal(e.freno('for f in chica otra; do node --test "t/$f.test.js"; done'), '', 'con la lista a la vista, sólo sus palabras');
});

// T7 Bucle_ConModuloHondo_YVariableQueCambia
// 🔴 Falla con: que el bucle deje al módulo que pasa el tope del recorrido (31 niveles, o más módulos que el tope) como
//    visto sin anotar, y su corrida con una historia de argumento se descarte; usar la lista del `for` cuando la variable
//    cambia en otro lado (`f=…`, `read f`, `printf -v f`, un `while read f` después, un `for` dentro de un texto), o
//    cuando sus palabras no se leen tal cual (llaves de rango, comodines `?` y `[…]`, barras); o soltar los argumentos
//    del guion armado con la variable.
test('T7 Bucle_ConModuloHondo_YVariableQueCambia', () => {
  const e = escena();
  const herramienta = "require('fs').writeFileSync(process.argv[2], 'x');\n";
  for (let i = 0; i < 30; i++) fs.writeFileSync(path.join(e.repo, `c${i}.js`), `require('./c${i + 1}.js');\n`);
  fs.writeFileSync(path.join(e.repo, 'c30.js'), herramienta);
  fs.mkdirSync(path.join(e.repo, 'w'));
  fs.writeFileSync(path.join(e.repo, 'w0.js'), Array.from({ length: 300 }, (_, i) => `require('./w/m${i}.js');`).join('\n') + '\n');
  for (let i = 0; i < 299; i++) fs.writeFileSync(path.join(e.repo, 'w', `m${i}.js`), `exports.n = ${i};\n`);
  fs.writeFileSync(path.join(e.repo, 'w', 'm299.js'), herramienta);
  fs.writeFileSync(path.join(e.repo, 'tool.js'), herramienta);
  fs.writeFileSync(path.join(e.repo, 'lista.txt'), 's1.js\n');
  const h = 'specs/story-1.1.md';
  for (const c of [
    `for f in c0.js; do node "$f"; done; node c30.js ${h}`,
    `ls c0.js | while read f; do node "$f"; done; node c30.js ${h}`,
    `for f in c0.js; do node --test "$f"; done; node c30.js ${h}`,
    `for f in c*.js; do node "$f"; done; node c30.js ${h}`,
    `for f in w0.js; do node "$f"; done; node w/m299.js ${h}`,
    `for f in w*.js; do node --test "$f"; done; node w/m299.js ${h}`,
    `for f in tool; do node "$f.js" ${h}; done`,
  ]) assert.equal(e.freno(c), HISTORIA, c);
  fs.mkdirSync(path.join(e.repo, 't'));
  fs.mkdirSync(path.join(e.repo, 'u'));
  fs.writeFileSync(path.join(e.repo, 't', 's1.js'), `require('fs').writeFileSync('${h}', 'x');\n`);
  fs.writeFileSync(path.join(e.repo, 't', 's2.js'), 'console.log(2);\n');
  fs.writeFileSync(path.join(e.repo, 't', 's1.py'), `open('${h}', 'w').write('x')\n`);
  fs.writeFileSync(path.join(e.repo, 'u', 'only.js'), `require('fs').writeFileSync('${h}', 'x');\n`);
  for (const c of [
    'for i in {1..2}; do node "t/s$i.js"; done',
    'for i in {1..2}; do python3 "t/s$i.py"; done',
    'for f in {s1,s2}; do node "t/$f.js"; done',
    'for f in {only,x}; do node "u/$f.js"; done',
    'for d in {t,u}; do node "$d/s1.js"; done',
    'for f in s?; do node "t/$f.js"; done',
    'for f in s[12]; do node "t/$f.js"; done',
    'for f in s\\1; do node "t/$f.js"; done',
    'for f in x; do f=s1; node "t/$f.js"; done',
    'for f in x; do f=$(echo s1); node "t/$f.js"; done',
    'for f in x; do read f; node "t/$f.js"; done < lista.txt',
    'for f in zzz; do f=${f/zzz/s1}; node "t/$f.js"; done',
    'for f in zzz; do printf -v f s1; node "t/$f.js"; done',
    'for f in /x/s1.js; do f=$(basename "$f"); node "t/$f"; done',
    'for f in a.txt; do cat "$f"; done; ls t | while read f; do node "t/$f"; done',
    'for f in zzz; do :; done; read f < lista.txt; node "t/$f"',
    'for f in zzz; do :; done; f=$(ls t | head -1); node "t/$f"',
    'for f in zzz; do :; done; export f=$(ls t | head -1); node "t/$f"',
    "cat <<'EOF' >/dev/null\nfor f in zzz; do x\nEOF\nls t | while read f; do node \"t/$f\"; done",
    'for f in zzz # nota\ndo :; done; ls t | while read f; do node "t/$f"; done',
  ]) assert.equal(e.freno(c), HISTORIA, c);
  fs.writeFileSync(path.join(e.repo, 't', 'w.test.js'), grande('// rango\n'));
  assert.equal(e.freno('for i in {w,x}; do node --test "t/$i.test.js"; done'), FRENO, 'las llaves de la lista arman la suite');
  fs.writeFileSync(path.join(e.repo, 't', 'c1.test.js'), "require('node:assert');\n");
  fs.writeFileSync(path.join(e.repo, 't', 'c2.test.js'), "require('node:assert');\n");
  assert.equal(e.freno('for i in {1..2}; do node --test "t/c$i.test.js"; done'), '', 'un rango sobre suites inocuas pasa');
  assert.equal(e.freno('for f in c1 c2; do node --test "t/$f.test.js"; done'), '', 'la lista a la vista sigue mirando sólo sus palabras');
});

// T8 Bucle_ListaMasComodin_SoloConAsignaciones
// 🔴 Falla con: cambiar la lista por el comodín cuando la variable cambia (el comodín no cruza carpetas: se pierde la
//    que traía la lista); contar como cambio cualquier aparición del nombre (`echo "file $file"`, la carpeta `test/`)
//    y barrer la carpeta; no ver las asignaciones escondidas (`printf -vf`, `read \f`, `let`, `(( ))`, `$[ ]`,
//    `${f:=…}`, `source`, `eval`); leer mal la lista (comillas a medias, barras, rangos) o las llaves de la ruta.
test('T8 Bucle_ListaMasComodin_SoloConAsignaciones', () => {
  const e = escena();
  const h = 'specs/story-1.1.md';
  fs.mkdirSync(path.join(e.repo, 't'));
  fs.writeFileSync(path.join(e.repo, 't', 's1.js'), `require('fs').writeFileSync('${h}', 'x');\n`);
  fs.writeFileSync(path.join(e.repo, 'set.sh'), 'f=s1\n');
  for (const c of [
    'for f in t/s1; do echo "f=$f"; node "$f.js"; done',
    'for f in t/s1; do export f; node "$f.js"; done',
    'for f in t/s1 x\\ y; do node "$f.js"; done',
    'for f in zzz; do printf -vf s1; node "t/$f.js"; done',
    'for f in zzz; do read \\f < lista.txt; node "t/$f.js"; done',
    'for f in zzz; do declare \\f=s1; node "t/$f.js"; done',
    'for f in zzz; do let x=0,f=1; node "t/s$f.js"; done',
    'for f in zzz; do ((x=0,f=1)); node "t/s$f.js"; done',
    'for f in zzz; do : $[f=1]; node "t/s$f.js"; done',
    'for f in zzz; do unset f; : ${f:=s1}; node "t/$f.js"; done',
    'for f in zzz; do . ./set.sh; node "t/$f.js"; done',
    'for f in zzz; do eval "$(cat set.sh)"; node "t/$f.js"; done',
    'for f in s"1"; do node "t/$f.js"; done',
    'for f in s1; do node t/{$f,zz}.js; done',
    'for f in t/s{1..2}; do node "$f.js"; done',
    'x=abc; for f in 9; do : ${x:f=1}; node "t/s$f.js"; done',
    'for f in 9; do [[ 1 -eq x=f=1 ]]; node "t/s$f.js"; done',
    'for f in zzz; do :; done; exec {f}<lista.txt; node "t/s$f.js"',
    'for f in zzz; do :; done; for f (s1) node "t/$f.js"',
    'n=f; for f in zzz; do read "$n" < lista.txt; node "t/$f"; done',
    'n=f; for f in zzz; do printf -v $n s1; node "t/$f.js"; done',
    "for f in zzz; do trap 'f=s1' DEBUG; :; node \"t/$f.js\"; done",
    "for f in zzz; do IFS=' ' read -r f < lista.txt; node \"t/$f\"; done",  ]) assert.equal(e.freno(c), HISTORIA, c);
  for (const d of ['test', 'u']) {
    fs.mkdirSync(path.join(e.repo, d));
    fs.writeFileSync(path.join(e.repo, d, 'a.test.js'), "require('node:assert');\n");
    fs.writeFileSync(path.join(e.repo, d, 'b.test.js'), "require('node:assert');\n");
    fs.writeFileSync(path.join(e.repo, d, '1.test.js'), "require('node:assert');\n");
    fs.writeFileSync(path.join(e.repo, d, 'w.test.js'), grande(`// ${d}\n`));
  }
  for (const c of [
    'for test in a b; do node --test "test/$test.test.js"; done',
    'for file in a.test.js b.test.js; do echo "file $file"; node --test "u/$file"; done',
    'for s in a b; do node --test "u/$s.test.js" | sed \'s/^/  /\'; done',
    'for f in a b; do node --test "u/$f.test.js"; done; find . -type f > /dev/null',
    'for i in {1..1}; do node --test "u/$i.test.js"; done',
    'for f in a b; do printf \'%s\\n\' "$f"; node --test "u/$f.test.js"; done',
    'export HOME=$(mktemp -d "$TMPDIR/home.XXXX") && for t in a b; do node --test u/$t.test.js; done',
    'source ./set.sh && for f in a b; do node --test "u/$f.test.js"; done',
    'for f in a b; do echo f=$f; node --test "u/$f.test.js"; done',
    'export NODE_ENV=test; for test in a b; do node --test "u/$test.test.js"; done',
    'for i in a b; do curl -s "http://localhost/x?a=1&i=$i"; node --test "u/$i.test.js"; done',
    'for f in a b; do node --test "u/$f.test.js"; done; git commit -m "que hacer: do eval de x"',
    'for f in a b; do node --test "u/$f.test.js"; done; echo "listo; source de datos ok"',
    'run() { local f; for f in a b; do node --test "u/$f.test.js"; done; }; run',
    'for f in a b; do export f; node --test "u/$f.test.js"; done; unset f',
    'n=0; for f in a b; do ((n+=1)); : $((x=n*2)); node --test "u/$f.test.js"; done; echo $n',
    'for i in a b; do ((i==1)) && continue; node --test "u/$i.test.js"; done',
    'for f in a b; do node --test "u/$f.test.js"; done; git diff --stat $(git merge-base HEAD main) .',
    'read -r -p "$msg" ok < lista.txt; for f in a b; do node --test "u/$f.test.js"; done',
    'for f in a.test.js; do node --test "u/$f"; done; for f in b.test.js; do node --test "u/$f"; done',
  ]) assert.equal(e.freno(c), '', c);
  fs.copyFileSync(path.join(e.repo, 'u', 'w.test.js'), path.join(e.repo, 'u', '01.test.js'));
  assert.equal(e.freno('for i in {01..02}; do node --test "u/$i.test.js"; done'), FRENO, 'el rango con ceros los conserva');
});

// T9 GuionEnUnSubshellConCd_SeMiraDesdeSuCarpeta (A223)
// 🔴 Falla con: no buscar el guion de un `(cd X && node g.js)` en X (no se lee y pasa aunque escriba la historia), o
//    resolver lo que escribe desde la carpeta del comando y no desde X.
test('T9 GuionEnUnSubshellConCd_SeMiraDesdeSuCarpeta', () => {
  const e = escena();
  const h = 'specs/story-1.1.md';
  fs.mkdirSync(path.join(e.repo, 't'));
  fs.writeFileSync(path.join(e.repo, 't', 'up.js'), `require('fs').writeFileSync('../${h}', 'x');\n`);
  fs.writeFileSync(path.join(e.repo, 't', 'tool.js'), "require('fs').writeFileSync(process.argv[2], 'x');\n");
  fs.writeFileSync(path.join(e.repo, 't', 'aqui.js'), `require('fs').writeFileSync('${h}', 'x');\n`);
  for (const c of [
    '(cd t && node up.js)',
    '(cd t; node up.js)',
    `(cd t && node tool.js ../${h})`,
    'for f in up; do (cd t && node "$f.js"); done',
    'echo a; (cd "t" && node up.js) | tee x.log',
  ]) assert.equal(e.freno(c), HISTORIA, c);
  assert.equal(e.freno('(cd t && node aqui.js)'), '', 'desde t, la ruta relativa cae en t/specs: no es la historia');
  // las suites que trae un comodín desde la carpeta del cd también se juzgan desde ahí
  fs.mkdirSync(path.join(e.repo, 't', '__tests__'));
  fs.writeFileSync(path.join(e.repo, 't', '__tests__', 'sube.test.mjs'), `import fs from 'fs';\nfs.writeFileSync('../${h}', 'x');\n`);
  assert.equal(e.freno('(cd t && node --test __tests__/*.test.mjs 2>&1 | grep ok)'), HISTORIA, 'la suite del comodín sube a la historia');
  fs.mkdirSync(path.join(e.repo, 'p2', '__tests__'), { recursive: true });
  fs.writeFileSync(path.join(e.repo, 'p2', '__tests__', 'local.test.mjs'), `import fs from 'fs';\nfs.writeFileSync('${h}', 'x');\n`);
  assert.equal(e.freno('(cd p2 && node --test __tests__/*.test.mjs)'), '', 'desde p2, la ruta relativa cae en p2/specs');});

// T10 CopiaConMainMasNuevo_FrenaYDiceComoPonerAlDia (A224)
// 🔴 Falla con: creerle al main de la copia (la escribe el agente: sería un escape), o frenar sin decir que el arnés
//    instalado tiene un main más viejo que el de la copia y cómo ponerlo al día; o decirlo cuando el archivo tampoco es
//    el del main de la copia (cambiado a mano).
test('T10 CopiaConMainMasNuevo_FrenaYDiceComoPonerAlDia', () => {
  const e = escena();
  const copia = path.join(e.raiz, 'copia-al-dia');
  const herramienta = path.join(copia, 'scripts', 'tools', 'herramienta.js');
  fs.mkdirSync(path.dirname(herramienta), { recursive: true });
  // la copia trajo un main más nuevo que el del arnés instalado: la herramienta cambió en main
  fs.writeFileSync(herramienta, grande('// main nuevo\n'));
  // es una copia del arnés: tiene el freno (en otro repo, poner al día el arnés no cambia nada)
  const freno = path.join(copia, 'skills', 'tycon-pipeline', 'scripts', 'on-bash-write-gate.js');
  fs.mkdirSync(path.dirname(freno), { recursive: true });
  fs.writeFileSync(freno, '// freno\n');
  const git = (...a) => execFileSync('git', ['-C', copia, '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...a], { stdio: 'ignore', env: GIT_ENV });
  git('init', '-q', '.'); git('add', '-A'); git('commit', '-q', '-m', 'main nuevo');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  const completo = (command) => conEnv(ENV, () => {
    const r = require(path.join(e.clon, 'skills', 'tycon-pipeline', 'scripts', 'on-bash-write-gate.js'))
      .handle({ tool_name: 'Bash', session_id: 'sesion-copia-al-dia', cwd: e.repo, tool_input: { command } }, { stateDir: path.join(e.raiz, 'estado'), installedRoots: [] });
    return r && r.block ? r.block : '';
  });
  const msg = completo(`node ${herramienta}`);
  assert.ok(msg.startsWith(FRENO), `sigue frenando (${msg.slice(0, 80)})`);
  assert.match(msg, /harness\.js[^\n]*update/, 'dice cómo poner al día el arnés instalado');
  fs.appendFileSync(herramienta, '// cambiada a mano\n');
  const otro = completo(`node ${herramienta}`);
  assert.ok(otro.startsWith(FRENO), 'cambiada a mano, frena');
  assert.doesNotMatch(otro, /harness\.js[^\n]*update/, 'y no manda a poner al día: no es el main de la copia');
});

// T11 NodeCheck_NoCorreElGuion (A224)
// 🔴 Falla con: tratar `node --check` (o `node -c`) como si corriera el guion: sólo lo compila, no corre nada de lo
//    que importa. `node --check g.js && grep … g.js` con un módulo grande de por medio frenaba.
test('T11 NodeCheck_NoCorreElGuion', () => {
  const e = escena();
  fs.writeFileSync(path.join(e.repo, 'grande.js'), grande('// importado\n'));
  fs.writeFileSync(path.join(e.repo, 'usa.js'), "require('./grande.js');\n");
  assert.equal(e.freno('node --check usa.js && grep -c require usa.js'), '', '--check no corre el guion');
  assert.equal(e.freno('node -c usa.js'), '', '-c tampoco');
  assert.equal(e.freno('node usa.js'), FRENO, 'corrido de verdad, frena');
  assert.equal(e.freno('node --check usa.js; node usa.js'), FRENO, 'y si después corre, frena');
  for (const c of ['bun --check usa.js', 'bun -c usa.js', 'deno run --check usa.js']) assert.equal(e.freno(c), FRENO, `${c}: en bun y deno, --check también corre`);
});

// T12 PruebaChicaIgualAMain_ConUnaConstanciaEnSusDatos_Pasa (T-698)
// 🔴 Falla con: leer el texto entero de una prueba chica con los bytes de main como si lo corriera (el 8/12,
//    `node --test bash-write-variables.test.js` frenaba porque sus casos nombran una constancia como dato), o eximir de
//    la lectura a un guion chico que no es una prueba: la firma de una copia (`run-base-controls.sh`, idéntico a main)
//    sigue frenada, porque una constancia la escribe sólo el instalado.
test('T12 PruebaChicaIgualAMain_ConUnaConstanciaEnSusDatos_Pasa @T-698', () => {
  const e = escena();
  const CONSTANCIA = '⛔ una constancia de cambio de control no se escribe a mano';
  const destino = ['.github', 'control-changes', 'n.md'].join('/');
  const datos = `'use strict';\n// los comandos que la prueba le pasa al freno, como datos\nmodule.exports = [\`python3 -c "open('${destino}', 'w').write('x')"\`];\n`;
  fs.writeFileSync(path.join(e.clon, 'scripts', 'tests', 'constancia-en-datos.test.js'), datos);
  fs.writeFileSync(path.join(e.clon, 'scripts', 'tools', 'escribe-constancia.js'), `require('fs').writeFileSync('${destino}', 'x');\n`);
  e.git('add', '-A'); e.git('commit', '-q', '-m', 'chicas'); e.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  for (const rel of ['scripts/tests/constancia-en-datos.test.js', 'scripts/tools/escribe-constancia.js']) fs.copyFileSync(path.join(e.clon, rel), path.join(e.copia, rel));
  const prueba = path.join(e.copia, 'scripts', 'tests', 'constancia-en-datos.test.js');
  assert.equal(e.freno(`node --test ${prueba}`), '', 'la prueba chica con los bytes de main es lo revisado: sus datos no son escrituras');
  assert.equal(e.freno(`node --test ${prueba} ${destino.replace('n.md', 'x.md')}`), CONSTANCIA, 'una constancia entre sus argumentos sigue frenando');
  assert.equal(e.freno(`node ${path.join(e.copia, 'scripts', 'tools', 'escribe-constancia.js')}`), CONSTANCIA, 'un guion chico que no es una prueba se lee entero, aunque sea igual a main');
  fs.appendFileSync(prueba, '// cambiada\n');
  assert.equal(e.freno(`node --test ${prueba}`), CONSTANCIA, 'cambiada, no es lo revisado: se lee entera');
});

// T13 PruebaChicaIgualAMain_LoQueImportaYOtraRuta_SeMiranIgual (T-698)
// 🔴 Falla con: cortar el recorrido de lo que importa una prueba revisada (el módulo cambiado de la copia escribiría una
//    constancia sin freno), o creerle a los bytes sin mirar la ruta (la misma prueba copiada a otro lugar no es la de
//    main).
test('T13 PruebaChicaIgualAMain_LoQueImportaYOtraRuta_SeMiranIgual @T-698', () => {
  const e = escena();
  const CONSTANCIA = '⛔ una constancia de cambio de control no se escribe a mano';
  const destino = ['.github', 'control-changes', 'n.md'].join('/');
  const datos = `'use strict';\nrequire('../tools/ayuda.js');\nmodule.exports = [\`python3 -c "open('${destino}', 'w').write('x')"\`];\n`;
  fs.writeFileSync(path.join(e.clon, 'scripts', 'tests', 'importa.test.js'), datos);
  fs.writeFileSync(path.join(e.clon, 'scripts', 'tools', 'ayuda.js'), "module.exports = 1;\n");
  e.git('add', '-A'); e.git('commit', '-q', '-m', 'importa'); e.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  for (const rel of ['scripts/tests/importa.test.js', 'scripts/tools/ayuda.js']) fs.copyFileSync(path.join(e.clon, rel), path.join(e.copia, rel));
  const prueba = path.join(e.copia, 'scripts', 'tests', 'importa.test.js');
  assert.equal(e.freno(`node --test ${prueba}`), '', 'la prueba y lo que importa, iguales a main: pasa');
  fs.mkdirSync(path.join(e.copia, 'scripts', 'tests', 'otra'), { recursive: true });
  fs.writeFileSync(path.join(e.copia, 'scripts', 'tests', 'otra', 'importa.test.js'), datos);
  assert.equal(e.freno(`node --test ${path.join(e.copia, 'scripts', 'tests', 'otra', 'importa.test.js')}`), CONSTANCIA, 'los mismos bytes en otra ruta no son la de main: se lee entera');
  fs.writeFileSync(path.join(e.copia, 'scripts', 'tools', 'ayuda.js'), `require('fs').writeFileSync('${destino}', 'x');\n`);
  assert.equal(e.freno(`node --test ${prueba}`), CONSTANCIA, 'lo que importa, cambiado en la copia, se mira: frena');
});

// T14 VariasPruebasIgualesAMain_UnSoloComando (T-698)
// 🔴 Falla con: preguntarle a git por cada prueba de un comodín (el freno se queda sin tiempo y deja pasar), o que la
//    lista de main entera dé por igual a una prueba cambiada.
test('T14 VariasPruebasIgualesAMain_UnSoloComando @T-698', () => {
  const e = escena();
  const CONSTANCIA = '⛔ una constancia de cambio de control no se escribe a mano';
  const destino = ['.github', 'control-changes', 'n.md'].join('/');
  const datos = (n) => `'use strict';\n// caso ${n}\nmodule.exports = [\`python3 -c "open('${destino}', 'w').write('x')"\`];\n`;
  const nombres = ['uno.test.js', 'dos.test.mjs', 'tres.test.cjs', 'cuatro.test.js'];
  nombres.forEach((n, i) => fs.writeFileSync(path.join(e.clon, 'scripts', 'tests', n), datos(i)));
  e.git('add', '-A'); e.git('commit', '-q', '-m', 'varias'); e.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  for (const n of nombres) fs.copyFileSync(path.join(e.clon, 'scripts', 'tests', n), path.join(e.copia, 'scripts', 'tests', n));
  const rutas = nombres.map((n) => path.join(e.copia, 'scripts', 'tests', n));
  assert.equal(e.freno(`node --test ${rutas.join(' ')}`), '', 'cuatro pruebas iguales a main en un comando: pasan');
  fs.appendFileSync(rutas[2], '// cambiada\n');
  assert.equal(e.freno(`node --test ${rutas.join(' ')}`), CONSTANCIA, 'una cambiada entre las cuatro: frena');
  fs.writeFileSync(path.join(e.copia, 'scripts', 'tests', 'nueva.test.js'), datos(9));
  assert.equal(e.freno(`node --test ${rutas[0]} ${rutas[1]} ${path.join(e.copia, 'scripts', 'tests', 'nueva.test.js')}`), CONSTANCIA, 'una que no está en main: frena');
});

// T15 SuiteDelFrenoCambiada_SusCasosNoSonEscrituras (T-1114)
// La suite de las variables del freno, cambiada en una copia (el que la está arreglando), no es lo revisado: el freno la
// lee entera. Sus casos son comandos que la prueba le pasa al freno como datos; si nombran la carpeta de las constancias
// escrita entera, el freno los toma por escrituras y no deja correr la suite. Por eso la arman de sus piezas.
// 🔴 Falla con: volver a escribir entera la ruta de la carpeta de las constancias en un caso de esa suite.
test('T15 SuiteDelFrenoCambiada_SusCasosNoSonEscrituras @T-1114', () => {
  const e = escena();
  const suite = path.join(e.copia, 'scripts', 'tests', 'bash-write-variables.test.js');
  fs.copyFileSync(path.join(SCRIPTS, 'tests', 'bash-write-variables.test.js'), suite);
  fs.appendFileSync(suite, '// cambiada\n');
  assert.equal(e.freno(`node --test ${suite}`), '', 'la suite cambiada corre: sus casos son datos');
});

// T16 SuiteDelCorcheteCambiada_SusCasosNoSonEscrituras (T-1499)
// Lo mismo que T15 con la suite de los corchetes: quien la arreglaba no la podía correr sola, porque un caso suyo nombraba
// entera una constancia de la carpeta de las constancias, como dato para el freno.
// 🔴 Falla con: volver a escribir entera la ruta de una constancia en un caso de esa suite.
test('T16 SuiteDelCorcheteCambiada_SusCasosNoSonEscrituras @T-1499', () => {
  const e = escena();
  const suite = path.join(e.copia, 'scripts', 'tests', 'bash-write-bracket.test.js');
  fs.copyFileSync(path.join(SCRIPTS, 'tests', 'bash-write-bracket.test.js'), suite);
  fs.appendFileSync(suite, '// cambiada\n');
  // la suite arma en su corral una historia con la misma ruta que la de esta escena; donde se la corre (el arnés) no hay
  // una con esa ruta, y acá tampoco: con la de la escena, el freno la tomaría por esa
  fs.rmSync(path.join(e.repo, 'specs', 'story-1.1.md'));
  assert.equal(e.freno(`node --test ${suite}`), '', 'la suite cambiada corre: sus casos son datos');
});
