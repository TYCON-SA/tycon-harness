'use strict';
// Una parte de scripts/tests/windows-guided-lab.test.js: carga el archivo entero y corre sólo sus pruebas (scripts/tests/lib/suite-parts.js;
// cuáles, lo dice scripts/tests/suite-parts.json). Para correr todo: env -u NODE_TEST_CONTEXT node --test scripts/tests/windows-guided-lab.test.js
require('./lib/suite-parts.js').runPart(__filename);
