#!/usr/bin/env node
'use strict';

/**
 * on-frozen-list-write.js — una lista de pendientes congelada no se escribe con Edit ni Write.
 *
 * Corre en la cadena de antes de editar del despachador (`dispatch.js`), en cualquier paso. Si el archivo trae en su
 * renglón 1 la marca `tycon:congelada`, frena y manda al tablero (`board.js add`). El criterio vive en
 * scripts/lib/frozen-lists.js; la consola la mira on-bash-write-gate.js con el mismo criterio.
 *
 * Si algo falla al mirar, pasa y lo anota. Se apaga con TYCON_FROZEN_LIST_GUARD=0.
 */

const path = require('path');

const LIB = path.join(__dirname, '..', '..', '..', 'scripts', 'lib', 'frozen-lists.js');

/** Para el despachador: `{ block }` si el archivo es una lista congelada; null si no. */
function handle(event, opts = {}) {
  const file = event && event.tool_input && event.tool_input.file_path;
  if (!file) return null;
  const abs = path.isAbsolute(String(file)) ? String(file) : path.resolve(String(event.cwd || process.cwd()), String(file));
  const r = require(LIB).judge({ files: [abs], stateDir: opts.stateDir, home: opts.home });
  return r && r.block ? { block: r.block } : null;
}

module.exports = { handle };
