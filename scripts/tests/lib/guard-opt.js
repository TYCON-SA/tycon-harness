'use strict';
// El /opt del freno de producción armado en una carpeta temporal, para cargar una de sus bibliotecas como la carga el
// freno instalado. Las copias propias del freno buscan a sus vecinas por la disposición de /opt (lib/ y setup/harness/);
// en el repo, las piezas armadas viven en scripts/lib/ y scripts/setup/harness/, no al lado de la copia, así que una
// copia cargada desde su lugar en el repo no las encuentra. Se arma con la lista de guard-libs/sources.json: de cada
// pieza armada (`built`) la compartida, y de cada copia la copia. La carpeta se borra al salir.
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const COPY_DIR = path.join(ROOT, 'scripts', 'production', 'guard-libs');
let optDir = null;

function buildGuardOpt() {
  if (optDir) return optDir;
  const sources = JSON.parse(fs.readFileSync(path.join(COPY_DIR, 'sources.json'), 'utf8'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-opt-'));
  process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* la temporal ya no está */ } });
  for (const f of sources.files) {
    const from = f.built === true ? path.join(ROOT, f.source) : path.join(COPY_DIR, f.copy);
    const to = path.join(dir, f.copy);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
  }
  optDir = dir;
  return dir;
}

/** Una biblioteca del freno (`lib/tycon-config.js`, `lib/repos-root.js`…) cargada desde el /opt armado. */
function guardLib(copy) {
  return require(path.join(buildGuardOpt(), copy));
}

module.exports = { buildGuardOpt, guardLib };
