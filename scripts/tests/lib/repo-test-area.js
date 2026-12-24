'use strict';
// repo-test-area.js — las carpetas que una prueba arma ADENTRO de la copia del repo, reconocidas en un solo lugar.
//
// Por qué existe: dos pruebas del freno de producción necesitan sus archivos de juguete fuera de la carpeta temporal,
// porque ahí el freno los lee de otra forma y lo que miden no se ve; los ponen en la raíz de la copia. Y otra prueba mira
// que la raíz de la copia (en el repo unido, la de las skills) quede como estaba, para saber si ELLA escribió ahí.
// Corridas a la vez, veía la carpeta de la otra y salía roja sin haber escrito nada (la noche de Windows). La que mira la
// raíz saltea las carpetas de esta lista y sigue viendo cualquier otra cosa que aparezca.
//
// Una prueba nueva que arma su carpeta en la raíz de la copia suma acá el principio de su nombre.
//
// Uso desde JavaScript:
//   const { isRepoArea, entriesWithoutAreas } = require('./lib/repo-test-area.js');
//   entriesWithoutAreas(CARPETA)          // los nombres de adentro, ordenados, sin las carpetas de las pruebas
// Uso desde shell (sale 2 mal llamado o con una carpeta que no se puede leer):
//   node "$RAIZ/scripts/tests/lib/repo-test-area.js" list "$CARPETA"
const fs = require('fs');

// el principio del nombre de cada carpeta, con la prueba que la arma
const AREAS = [
  '.prod-saved-',                // prod-saved-scripts.test.sh: su repo de juguete con guiones guardados
  '.prod-guard-stale-content-',  // prod-guard-stale-content.test.js: los archivos que el comando escribe y corre
];

const isRepoArea = (name) => AREAS.some((a) => String(name).startsWith(a));

/** Los nombres de lo que hay en `dir`, ordenados, sin las carpetas de las pruebas. */
function entriesWithoutAreas(dir) {
  return fs.readdirSync(dir).filter((n) => !isRepoArea(n)).sort();
}

function main(argv) {
  const [what, dir] = argv;
  if (what === 'list' && argv.length === 2) {
    try {
      const names = entriesWithoutAreas(dir);
      process.stdout.write(names.length ? `${names.join('\n')}\n` : '');
      return 0;
    } catch (e) {
      process.stderr.write(`repo-test-area: no pude leer ${dir}: ${e.code || e.message}\n`);
      return 2;
    }
  }
  process.stderr.write('uso: node repo-test-area.js list <carpeta>\n');
  return 2;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { AREAS, isRepoArea, entriesWithoutAreas };
