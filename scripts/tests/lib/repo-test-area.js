'use strict';
// repo-test-area.js — la carpeta que una prueba arma ADENTRO de la copia del repo, con un nombre que las demás pruebas
// reconocen.
//
// Por qué existe: dos pruebas del freno de producción necesitan sus archivos de juguete fuera de la carpeta temporal,
// porque ahí el freno los lee de otra forma y lo que miden no se ve; los ponen en la raíz de la copia. Y otra prueba mira
// que la raíz de la copia (en el repo unido, la de las skills) quede como estaba, para saber si ELLA escribió ahí.
// Corridas a la vez, veía la carpeta de la otra y salía roja sin haber escrito nada (la noche de Windows). Con un solo
// prefijo para esas carpetas, la que mira la raíz las saltea y sigue viendo cualquier otra cosa que aparezca.
//
// Uso desde JavaScript:
//   const { makeRepoArea, entriesWithoutAreas } = require('./lib/repo-test-area.js');
//   const AREA = makeRepoArea(ROOT, 'mi-suite');         // <ROOT>/.test-area-mi-suite-XXXXXX, que la prueba borra
//   entriesWithoutAreas(CARPETA)                          // los nombres de adentro, ordenados, sin las de las pruebas
// Uso desde shell (sale 2 mal llamado o con una carpeta que no se puede leer):
//   PREFIJO="$(node "$RAIZ/scripts/tests/lib/repo-test-area.js" prefix)"
//   AREA="$(mktemp -d "$BASE/${PREFIJO}mi-suite-XXXXXX")"
//   node "$RAIZ/scripts/tests/lib/repo-test-area.js" list "$CARPETA"
const fs = require('fs');
const path = require('path');

const PREFIX = '.test-area-';

const isRepoArea = (name) => String(name).startsWith(PREFIX);

/** Crea `<base>/.test-area-<suite>-XXXXXX` y devuelve su ruta. */
function makeRepoArea(base, suite) {
  if (!suite || !/^[a-z0-9-]+$/.test(suite)) throw new TypeError(`makeRepoArea: el nombre de la suite va en minúsculas y guiones (${suite})`);
  return fs.mkdtempSync(path.join(base, `${PREFIX}${suite}-`));
}

/** Los nombres de lo que hay en `dir`, ordenados, sin las carpetas de las pruebas. */
function entriesWithoutAreas(dir) {
  return fs.readdirSync(dir).filter((n) => !isRepoArea(n)).sort();
}

function main(argv) {
  const [what, dir] = argv;
  if (what === 'prefix' && argv.length === 1) { process.stdout.write(`${PREFIX}\n`); return 0; }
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
  process.stderr.write('uso: node repo-test-area.js prefix | list <carpeta>\n');
  return 2;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { PREFIX, isRepoArea, makeRepoArea, entriesWithoutAreas };
