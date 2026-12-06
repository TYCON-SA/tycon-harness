'use strict';
/**
 * save-ok-untracked.test.js — la foto de «Preparar el pull request» (la huella del disco) no cuenta lo que nunca sale en
 * un pedido: otra copia de trabajo de un repo anidada sin commitear, y lo de la carpeta de la corrida
 * (`.advisors/pipeline-runs/`). Con eso adentro, la huella no coincidía nunca con el árbol del commit empujado, y el freno
 * del pedido decía «lo empujado no es lo preparado» con la rama local y la remota en el mismo commit. Un archivo de
 * código sin commitear sigue contando: empujar sin él no es lo preparado.
 *
 * stable-data: repos de juguete en la carpeta temporal; sin red.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SO = require(path.join(__dirname, '..', 'lib', 'save-ok.js'));

function sh(dir, ...args) {
  const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 'p', GIT_AUTHOR_EMAIL: 'p@p', GIT_COMMITTER_NAME: 'p', GIT_COMMITTER_EMAIL: 'p@p' } });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}
function escribir(d, r, c) {
  const f = path.join(d, r);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, c);
}
/** Un repo con un commit de código y la rama de la historia sacada. */
function repo(t) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'save-ok-sueltos-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  sh(d, 'init', '-q', '-b', 'main');
  escribir(d, 'src/a.js', 'module.exports = 1;\n');
  sh(d, 'add', '-A');
  sh(d, 'commit', '-q', '-m', 'base');
  sh(d, 'checkout', '-q', '-b', 'story/la-prueba');
  return d;
}
/** Otra copia de un repo dentro de `d`, sin commitear: una carpeta con su propio `.git` y un commit. */
function copiaAnidada(d, nombre) {
  const c = path.join(d, nombre);
  fs.mkdirSync(c, { recursive: true });
  sh(c, 'init', '-q', '-b', 'main');
  escribir(c, 'x.js', 'module.exports = 2;\n');
  sh(c, 'add', '-A');
  sh(c, 'commit', '-q', '-m', 'otra');
}

test('Huella_CopiaAnidadaYCarpetaDeLaCorrida_NoCuentan — la foto coincide con el commit empujado', (t) => {
  const d = repo(t);
  copiaAnidada(d, '.publico-9.99');
  escribir(d, '.advisors/pipeline-runs/9.99-20261204/registro.txt', 'lo que corrió\n');
  escribir(d, '.advisors/pipeline-runs/9.99-20261204/captura.png', 'png');
  const foto = SO.huella(d);
  assert.ok(!foto.error, foto.error);
  const empujado = SO.arbolDelCommit(d, 'HEAD');
  assert.strictEqual(foto.arbol, empujado.arbol, 'lo que nunca sale no separa la foto del commit');
});

test('Huella_CodigoSinCommitear_SigueContando — empujar sin el archivo nuevo no es lo preparado', (t) => {
  const d = repo(t);
  escribir(d, 'src/b.js', 'module.exports = 3;\n');
  assert.notStrictEqual(SO.huella(d).arbol, SO.arbolDelCommit(d, 'HEAD').arbol, 'un archivo de código suelto cuenta');
  // un archivo de código adentro de la carpeta de evidencia, también en la carpeta de la corrida
  for (const guion of ['.advisors/otro/guion.js', '.advisors/pipeline-runs/9.99-20261204/atajo.js']) {
    const e = repo(t);
    escribir(e, guion, 'x\n');
    assert.notStrictEqual(SO.huella(e).arbol, SO.arbolDelCommit(e, 'HEAD').arbol, guion);
  }
  // y un repo anidado que ya está commiteado (un submódulo) sigue en la foto como en el commit
  const s = repo(t);
  copiaAnidada(s, 'vendor/lib');
  sh(s, 'add', 'vendor/lib');
  sh(s, 'commit', '-q', '-m', 'submódulo');
  assert.strictEqual(SO.huella(s).arbol, SO.arbolDelCommit(s, 'HEAD').arbol);
});
