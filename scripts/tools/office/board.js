#!/usr/bin/env node
'use strict';
/*
 * board.js — la única forma de escribir el tablero de la oficina (`<estado>/coordination/tablero.json`), en la máquina.
 *
 * Las reglas viven en board-core.js, que comparte con el sitio (historia 8.340): lo que hace cada comando, su uso y sus
 * salidas están descritos ahí. Esta herramienta suma lo que sólo tiene la máquina: las sesiones vivas, para avisar al
 * guardar una fila en curso cuyo `quien` no dice su número en lo que hace. Es también la línea de comandos.
 *
 * Casos: scripts/tests/office-task-numbers.test.js, scripts/tests/office-board-forecast.test.js,
 * scripts/tests/site-shared-board.test.js (T28)
 */
const fs = require('fs');
const path = require('path');

const core = require('./board-core.js');
const { claudeDir } = require(path.join(__dirname, '..', '..', 'setup', 'harness', 'tycon-home.js'));

/** Las sesiones vivas de la máquina con lo que dice cada una que hace: `[{ nombre, texto }]`. Sin dato, lista vacía. */
function liveSessions(home, sdir) {
  try {
    const map = require(path.join(__dirname, '..', 'work-in-progress.js')).sessionsBySid(path.join(claudeDir(home), 'sessions'), [], null);
    const out = [];
    for (const [sid, s] of map) {
      if (!s || !s.alive || !s.name) continue;
      let texto = '';
      try { texto = String(JSON.parse(fs.readFileSync(path.join(sdir, 'doing', `${sid}.json`), 'utf8')).text || ''); } catch { /* sin nota */ }
      out.push({ nombre: s.name, texto });
    }
    return out;
  } catch { return []; }
}

core.useLiveSessions(liveSessions);

module.exports = { ...core, liveSessions };

if (require.main === module) process.exitCode = core.main(process.argv.slice(2));
