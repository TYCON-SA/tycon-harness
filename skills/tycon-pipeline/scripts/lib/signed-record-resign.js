'use strict';
/**
 * signed-record-resign.js — firmar de nuevo, con el cuadro del dueño, una constancia que el pedido trae sin él (T-464).
 *
 * POR QUÉ: `run-base-controls.sh approve` reescribe con el cuadro la constancia de control que el pedido trae sin él. Sin
 * esta pieza, una exención, una exención en vivo o una aprobación manual firmada de nuevo suma otra línea, la vieja sin
 * cuadro sigue en el pedido y, con la regla del cuadro en freno, el pedido no entra.
 *
 * QUÉ HACE: lee el archivo y sus líneas en el ancestro común del repo con origin/main, y le pide a la biblioteca del
 * cuadro (scripts/lib/signed-record-approval.js `reemplazarSinCuadro`, que no lee nada) el texto con la línea nueva en el
 * lugar de la del pedido. Las del ancestro no se tocan. Sin git o sin origin/main, la línea se suma como siempre y, si ya
 * había una firma de lo mismo, lo dice.
 *
 * Lo usan exemptions.js, runtime-waiver.js y approvals.js. Red: scripts/tests/signed-record-approval.test.js (T16).
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const RAIZ_ARNES = path.join(__dirname, '..', '..', '..', '..');
const sra = () => require(path.join(RAIZ_ARNES, 'scripts', 'lib', 'signed-record-approval.js'));

function git(cwd, args) {
  const { sinGitDelPadre } = require(path.join(RAIZ_ARNES, 'scripts', 'lib', 'clean-git-env.js'));
  return spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env: sinGitDelPadre(), windowsHide: true, timeout: 30000 });
}

/**
 * `{ ruta, lineas }`: la ruta de `archivo` (absoluto) relativa a la raíz de su repo, y sus líneas en el ancestro común con
 * origin/main ([] si el ancestro no lo tiene). null si no se sabe: sin git, sin origin/main.
 */
function lineasDelAncestro(archivo) {
  const raiz = git(path.dirname(archivo), ['rev-parse', '--show-toplevel']);
  const dir = raiz.status === 0 ? String(raiz.stdout).trim() : '';
  if (!dir) return null;
  const mb = git(dir, ['merge-base', 'origin/main', 'HEAD']);
  const base = mb.status === 0 ? String(mb.stdout).trim() : '';
  if (!base) return null;
  let rel;
  try { rel = path.relative(fs.realpathSync(dir), fs.realpathSync(path.dirname(archivo))); } catch (_) { return null; }
  const ruta = [...(rel ? rel.split(path.sep) : []), path.basename(archivo)].join('/');
  if (git(dir, ['cat-file', '-e', `${base}:${ruta}`]).status !== 0) return { ruta, lineas: [] };
  const s = git(dir, ['show', `${base}:${ruta}`]);
  return s.status === 0 ? { ruta, lineas: String(s.stdout).split('\n') } : null;
}

/**
 * Reescribe `archivo` si `linea` (el texto JSON nuevo, con su cuadro) firma de nuevo una del pedido que no lo traía;
 * `mismo(obj)` dice si una línea firma lo mismo. true si reescribió; false si la línea se suma al final como siempre.
 */
function firmarDeNuevo({ archivo, linea, mismo, avisar = () => {} }) {
  let texto;
  try { texto = fs.readFileSync(archivo, 'utf8'); } catch (_) { return false; }
  const base = lineasDelAncestro(archivo);
  if (!base) {
    const yaHay = texto.split('\n').some((l) => { try { const o = JSON.parse(l); return Boolean(o) && typeof o === 'object' && mismo(o); } catch (_) { return false; } });
    if (yaHay) avisar(`⚠️ ${path.basename(archivo)} ya trae una firma de lo mismo, y sin origin/main no sé si es del pedido: sumo la nueva y la vieja queda como estaba.\n`);
    return false;
  }
  const nuevo = sra().reemplazarSinCuadro({ ruta: base.ruta, texto, linea, mismo, lineasDeLaBase: base.lineas });
  if (nuevo === null) return false;
  fs.writeFileSync(archivo, nuevo);
  return true;
}

module.exports = { lineasDelAncestro, firmarDeNuevo };
