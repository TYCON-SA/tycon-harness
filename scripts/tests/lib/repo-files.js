'use strict';
/**
 * repo-files.js — los archivos del repo como los ve git, para las pruebas que lo recorren entero.
 *
 * Lo guardado y lo nuevo sin guardar. Lo que git ignora no es del repo, como lo que deja una revisión a fondo en
 * `.advisors/` o una copia vieja en `scratchpad/`: una prueba que lo mira da rojo sin que nada esté mal. `node_modules` y
 * `.claude` tampoco, aunque una máquina no los ignore, ni las carpetas que otra prueba arma en la raíz mientras corre.
 */
const fs = require('fs');
const path = require('path');
const { gitOrThrow, sinGitDelPadre } = require('../../lib/clean-git-env.js');
const { isRepoArea } = require('./repo-test-area.js');

/** Las rutas de `root`, con `/`, que cumplen alguno de los `patterns` de git; sin ninguno, todas. Si git falla, tira. */
function repoFiles(root, ...patterns) {
  const out = gitOrThrow(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...patterns], { env: sinGitDelPadre() });
  return [...new Set(out.split('\0'))]
    .filter((f) => f && !/(^|\/)(node_modules|\.claude)\//.test(f) && !isRepoArea(f) && fs.existsSync(path.join(root, f)));
}

/** Hace de `dir`, una carpeta de juguete, un repo que `repoFiles` puede listar. */
const toyRepo = (dir) => { gitOrThrow(dir, ['init', '-q'], { env: sinGitDelPadre() }); };

module.exports = { repoFiles, toyRepo };
