'use strict';
// La ayuda de las pruebas para los sucesos del registro común (la designación de la coordinadora y las respuestas a una
// revisión): siembra como lo hace el arnés y vacía los registros como hace falta ahora. Vaciar sólo gates.log ya no saca
// a la coordinadora: la designación vive en el común, y la marca de la conversión dice hasta dónde se convirtió.
const fs = require('fs');
const path = require('path');

const log = () => require(path.join(__dirname, '..', '..', 'lib', 'signature-log.js'));

/** Siembra un suceso (`type`: designation o answer) como lo escribe el arnés: en el común, con su copia en gates.log. */
function seedEvent(stateDir, type, line) {
  return log().appendSuceso(stateDir, type, line);
}

/** Vacía gates.log y borra el común y la marca de la conversión: la carpeta queda sin designación ni respuestas. */
function emptyRecords(stateDir) {
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(path.join(stateDir, 'gates.log'), '');
  for (const name of [log().FILE, log().MARCA]) fs.rmSync(path.join(stateDir, name), { force: true });
}

/** Los renglones `type` del común, tal como se escribieron en gates.log. */
function readEvents(stateDir, type) {
  return log().sucesos(stateDir, type).map((s) => s.renglon);
}

module.exports = { seedEvent, emptyRecords, readEvents };
