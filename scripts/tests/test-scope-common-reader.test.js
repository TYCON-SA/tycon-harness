'use strict';
/**
 * test-scope-common-reader.test.js — lo que el freno de pruebas sin alcance necesita del lector común antes de leer con
 * él (U1c, pedido b, 12/12).
 *
 * El freno cuenta como acotada la suite de un proyecto con su propio `package.json`, y sabe en qué carpeta corre por el
 * `cwd` y por un `cd`. Hoy un `cd x` cambia la carpeta sólo si lo sigue un `&&`: con `;` el `cd` puede fallar y el
 * comando corre en la de antes, y con `||` el comando corre justamente porque el `cd` falló. Si el freno toma la carpeta
 * del lector común y el lector dice «x» en esos casos, una suite entera de la raíz pasa como si fuera la del proyecto.
 *
 * El lector común lo arregló en U1b. Desde U1c (pedido b) el freno lee con él: abajo, lo que cambió al pasarse (las
 * prohibiciones nuevas, el arreglo del ayudante que saca las sustituciones) y lo que el freno tapa hasta que T-998
 * arregle el lector (los casos `@T-998`: cuando el lector los lea bien, los parches del freno se van y estos quedan).
 *
 * Correr:   node --test scripts/tests/test-scope-common-reader.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sp = require('../lib/shell-parse.js');
const ts = require('../lib/test-scope.js');

const CWD = '/repo';
const PROYECTO = '/repo/forms/Alta';

/** La carpeta en la que el lector dice que corre el `npm test` del comando. */
function carpetaDeLaSuite(cmd) {
  const r = sp.leerComando(cmd, { cwd: CWD, home: '/casa' });
  const npm = r.comandos.filter((c) => c.programa === 'npm');
  assert.strictEqual(npm.length, 1, `${cmd}: esperaba un solo npm, hubo ${npm.length}`);
  return npm[0].carpeta;
}

test('CarpetaDelCd_ConY_EsLaDelCd — el caso que sí cambia la carpeta', () => {
  assert.strictEqual(carpetaDeLaSuite('cd forms/Alta && npm test'), PROYECTO);
});

test('CarpetaDelCd_ConOYConPuntoYComa_NoEsLaDelCd @U1c — el cd pudo fallar o no correr', () => {
  for (const cmd of [
    'cd forms/Alta || npm test',            // npm corre sólo si el cd falló
    'cd forms/Alta; npm test',               // si el cd falla, npm corre igual, en la de antes
    'true || cd forms/Alta && npm test',     // el cd no corre
  ]) {
    assert.notStrictEqual(carpetaDeLaSuite(cmd), PROYECTO, `${cmd}: el lector dice que corre en el proyecto`);
  }
});

// ── el freno leyendo con el lector común (U1c b) ──────────────────────────────────────────────────────────────────
/** Un repo de juguete con un proyecto propio en forms/Alta (su `package.json`, sin marcas de raíz). */
const juguetes = [];
test.after(() => { for (const d of juguetes) fs.rmSync(d, { recursive: true, force: true }); });
function repoDeJuguete() {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'ts-lector-'));
  juguetes.push(raiz);
  fs.mkdirSync(path.join(raiz, '.git'));
  fs.mkdirSync(path.join(raiz, 'forms', 'Alta'), { recursive: true });
  fs.writeFileSync(path.join(raiz, 'forms', 'Alta', 'package.json'), '{"scripts":{"test":"vitest run"}}');
  return raiz;
}
const veredicto = (cmd, cwd) => ts.analizar(cmd, { cwd }).veredicto;

test('ProhibicionNueva_LoEscritoYCorrido_SeLee @U1c — un guion escrito con una suite y corrido en el mismo comando', () => {
  const raiz = repoDeJuguete();
  // escrito a mano, el freno de hoy ya frenaba el mismo bucle (`node --test "$f"`: no se sabe qué archivo llega)
  assert.strictEqual(veredicto('while read -r f; do node --test "$f"; done < lista.txt', raiz), 'frena');
  assert.strictEqual(veredicto("cat > /tmp/l.sh <<'EOF'\nwhile read -r f; do node --test \"$f\"; done < lista.txt\nEOF\nchmod +x /tmp/l.sh; /tmp/l.sh", raiz), 'frena');
  assert.strictEqual(veredicto("cat > /tmp/l.sh <<'EOF'\nnpm test\nEOF\nbash /tmp/l.sh", raiz), 'frena');
  // escrito y no corrido: es texto
  assert.strictEqual(veredicto("cat > notas.md <<'EOF'\nnpm test\nEOF", raiz), 'nada');
});

test('ProhibicionNueva_ElTextoDeUnTrap_Corre @U1c — `trap` corre su texto al salir', () => {
  assert.strictEqual(veredicto("trap 'npm test' EXIT", repoDeJuguete()), 'frena');
});

test('ProhibicionNueva_CdConYDespuesPuntoYComa @U1c — en `cd x && A; B`, B corre en la de antes si el cd falla', () => {
  const raiz = repoDeJuguete();
  assert.strictEqual(veredicto('cd forms/Alta && npm test', raiz), 'pasa');
  assert.strictEqual(veredicto('cd forms/Alta && npm test; echo fin', raiz), 'pasa');
  for (const cmd of ['cd forms/Alta && ls; npm test', 'cd forms/Alta && ls\nnpm test', 'cd forms/Alta && ls || npm test',
    'cd forms/Alta && ls & npm test', 'cd forms/Alta && ls | wc -l; npm test']) {
    assert.strictEqual(veredicto(cmd, raiz), 'frena', cmd);
  }
});

test('Ayudante_SustitucionConParentesis_NoDejaUnArchivoFijo @U1c — `$(… "(a|b)\\.test\\.js$")` no es un archivo escrito', () => {
  const raiz = repoDeJuguete();
  assert.strictEqual(veredicto('node --test --test-concurrency=1 $(ls s/*.js | grep -E "/(a|b)[^/]*\\.test\\.js$")', raiz), 'frena');
  assert.strictEqual(veredicto('node --test $(ls s/*.js)', raiz), 'frena');
});

test('ComoHoy_LaCarpetaEnUnaAgrupacion @U1c — en un grupo, un bucle o una sustitución el cd no cuenta', () => {
  const raiz = repoDeJuguete();
  for (const cmd of ['echo $(cd forms/Alta && npm test)', 'if true; then cd forms/Alta && npm test; fi',
    'for x in 1 2; do cd forms/Alta && npm test; done', '{ cd forms/Alta && npm test; }']) {
    assert.strictEqual(veredicto(cmd, raiz), 'frena', cmd);
  }
});

test('ElEscape_ComoAntes @U1c — prefijo, exportado, asignación sola, y el del que lanza un `bash -c`', () => {
  const raiz = repoDeJuguete();
  for (const cmd of ['TYCON_FULL_SUITE=1 npm test', 'export TYCON_FULL_SUITE=1; npm test', 'TYCON_FULL_SUITE=1; npm test',
    'env TYCON_FULL_SUITE=1 npm test', 'TYCON_FULL_SUITE=1 bash -c "dotnet test"']) {
    assert.strictEqual(veredicto(cmd, raiz), 'escape', cmd);
  }
  assert.strictEqual(veredicto('export TYCON_FULL_SUITE=1; unset TYCON_FULL_SUITE; npm test', raiz), 'frena');
});

test('TapadoHastaT998 @T-998 — lo que el lector común lee mal y el freno tapa', () => {
  const raiz = repoDeJuguete();
  // `cat x | bash`: el lector no deja duda de qué le llega al shell
  assert.strictEqual(veredicto('cat guion.sh | bash; npm test -- Foo', raiz), 'frena');
  // `echo \ #`: el lector toma el `#` por un comentario y no ve lo que sigue
  assert.strictEqual(veredicto('echo \\ #; (cd forms/Alta) && npm test', raiz), 'frena');
  // `time -p`: las palabras escritas pierden el `time` y empiezan en `-p`
  assert.strictEqual(veredicto('time -p dotnet test', raiz), 'frena');
  // `pushd -n`, `pushd +1`, `pushd` solo y `CDPATH=… cd`: la carpeta que da el lector no es la de verdad
  for (const cmd of ['pushd -n forms/Alta && npm test', 'pushd +1 && npm test', 'pushd forms/Alta && npm test',
    'CDPATH=/otra cd forms/Alta && npm test']) {
    assert.strictEqual(veredicto(cmd, raiz), 'frena', cmd);
  }
});

test('LaRevisionDeFable_ComoMain @U1c — las formas que la primera versión decidía distinto de main', () => {
  const raiz = repoDeJuguete();
  const proyecto = path.join(raiz, 'forms', 'Alta');
  fs.mkdirSync(path.join(raiz, 'dotnet-api'));
  const casos = [
    // las asignaciones que ya van en las palabras no se repiten adelante (con comillas rompían la lectura)
    [raiz, "env 'CI=true' npm test", 'frena'], [raiz, 'env "A=b c" npm test', 'frena'], [raiz, "sudo 'A=1' npm test", 'frena'],
    // el cuerpo de una función o de un bucle corre donde se lo llama: la carpeta no se sabe
    [proyecto, 'f() { npm test; }; cd ../.. && f', 'frena'], [proyecto, 'for i in 1 2; do npm test; cd ../..; done', 'frena'],
    // un `cd` lanzado por otro programa no cambia la carpeta del shell
    [raiz, 'sudo cd forms/Alta && npm test', 'frena'], [raiz, 'env cd forms/Alta && npm test', 'frena'],
    // el escape, tramo por tramo
    [raiz, 'cd dotnet-api && export TYCON_FULL_SUITE=1 && dotnet test', 'escape'],
    [raiz, 'npm ci; export TYCON_FULL_SUITE=1; npm test', 'escape'],
    [raiz, 'export TYCON_FULL_SUITE=1; npm run lint; unset TYCON_FULL_SUITE; npm test', 'frena'],
    [raiz, 'echo "npm test"; export TYCON_FULL_SUITE=1; npm test', 'escape'],
    [raiz, 'TYCON_FULL_SUITE=1 bash <<< "npm test"', 'escape'], [raiz, "TYCON_FULL_SUITE=1 bash -c 'x=$(npm test)'", 'escape'],
    [raiz, 'TYCON_FULL_SUITE=1 echo $(npm test)', 'frena'], [raiz, 'export TYCON_FULL_SUITE=1; ls', 'nada'],
    // lo que el lector no pudo leer frena, como antes
    [raiz, 'echo "npm run lint" | bash; cat x.sh | bash', 'frena'], [raiz, 'echo ${l/ #*/}; npm test', 'frena'],
    [raiz, 'echo $(a=$(b=$(c=$(d=$(e=$(f=$(npm test)))))))', 'frena'], [raiz, 'ls *(#qN); npm test', 'frena'],
    // la segunda mirada: el mismo comando con y sin escape, `time -p` delante de un envoltorio, y la sustitución que no
    // corre adentro del shell lanzado con el escape
    [raiz, 'export TYCON_FULL_SUITE=1; npm test; unset TYCON_FULL_SUITE; npm test', 'frena'],
    [raiz, 'TYCON_FULL_SUITE=1 bash <<< "npm test"; bash <<< "npm test"', 'frena'],
    [raiz, "time -p env 'CI=true' npm test", 'frena'],
    [raiz, "TYCON_FULL_SUITE=1 bash -c 'npm test'; x=\"$(npm test)\"", 'frena'],
    [raiz, 'TYCON_FULL_SUITE=1 bash -c "echo $(npm test)"', 'frena'],
    [raiz, 'find . -exec cd forms/Alta \\; && npm test', 'frena'],
    // la tercera mirada: el `cd` de otro shell no cambia la carpeta, y lo que le llega a un shell es de su tramo
    [proyecto, "bash -c 'cd /tmp && ls'; npm test", 'pasa'],
    [raiz, 'bash <<< "npm test"; export TYCON_FULL_SUITE=1; echo "npm test"', 'frena'],
    [raiz, 'TYCON_FULL_SUITE=1 bash <<< "npm test"; echo "npm test listo"', 'escape'],
    [raiz, 'echo "npm test" | bash; export TYCON_FULL_SUITE=1; echo "npm test"', 'frena'],
    [raiz, 'cross-env A=1 cd forms/Alta && npm test', 'frena'],
  ];
  for (const [cwd, cmd, esperado] of casos) assert.strictEqual(veredicto(cmd, cwd), esperado, cmd);
});
