'use strict';
/**
 * kept-shims.js — los reemplazos de nombre viejo que todavía hacen falta, y qué se le exige a cada entrada del mapa.
 *
 * Un reemplazo queda sólo si alguien de afuera usa el nombre viejo. Los demás se retiran: su entrada del mapa pasa a
 * `callers: ["same-repo"]` (sigue traduciendo el nombre) y su archivo sale. La lista va por el nombre NUEVO: estas
 * pruebas salen en la copia pública, y el nombre viejo lo dice el mapa.
 *
 * Lo que se exige, con el mapa de antes o de después del retiro:
 *   · un nombre de la lista: su entrada pide reemplazo y el archivo está, y lanza el nuevo;
 *   · cualquier otro: el archivo está si su entrada pide reemplazo, y si no lo pide no quedó en el disco.
 */
const fs = require('fs');
const path = require('path');

const RAIZ = path.resolve(__dirname, '..', '..', '..');
const L = require(path.join(RAIZ, 'scripts', 'lib', 'legacy-names.js'));

const KEPT_SHIMS = [
  // los nombran los pipelines de los productos
  'scripts/ci/affected-forms.js',
  'scripts/ci/audit-dependencies.js',
  'scripts/ci/check-conditional-writes.js',
  'scripts/ci/check-plugin-manifests.js',
  'scripts/ci/check-trigger-without-docs.js',
  'scripts/ci/deploy-plugin.sh',
  'scripts/ci/forms-to-version.sh',
  'scripts/ci/label-prs.sh',
  'scripts/ci/publish-bump.sh',
  'scripts/ci/recompute-zip-notes.sh',
  'scripts/ci/rollback-guard.sh',
  'scripts/ci/smoke-forms.sh',
  'scripts/ci/smoke-plugin.sh',
  // los corre el gancho del commit de algún producto
  'scripts/lib/lint-story-frontmatter.js',
  'scripts/tools/lint-wiki.sh',
  // una máquina lo corrió por el nombre viejo en el último mes
  'scripts/nightly/dashboard/dashboard.js',
  // lo pide el exportador de un commit de antes de la mudanza, que el freno de nombres vuelve a cargar (new-names.js)
  'scripts/publishing/detector.js',
  // el control de retiro no pudo medir su uso
  'scripts/hooks/production-notice.js',
];

const isKept = (e) => KEPT_SHIMS.includes(e.new);

/** Una entrada retirada: sólo la nombra su propio repo, y no es de las que quedan. */
const isRetired = (e) => !isKept(e) && Array.isArray(e.callers) && e.callers.length === 1 && e.callers[0] === 'same-repo';

/** Qué está mal con el reemplazo de una entrada (`kind: file`) del mapa en `root`, o `null`. `all`: el mapa entero. */
function shimProblem(root, e, all) {
  const old = path.join(root, e.old);
  if (isKept(e) && !L.needsShim(e)) return `${e.old}: su reemplazo tiene que quedar y el mapa lo da por retirado`;
  if (!L.needsShim(e)) return fs.existsSync(old) ? `${e.old} sigue en el disco y el mapa no le pide reemplazo` : null;
  if (!fs.existsSync(old)) return `${e.old}: falta su reemplazo`;
  if (!L.isGeneratedShim(e.old, fs.readFileSync(old, 'utf8'))) return `${e.old} no es el reemplazo generado`;
  const end = L.chainEnd(e, all);
  return path.resolve(L.shimTarget(old) || '') === path.resolve(root, end) ? null : `${e.old}: el reemplazo no lanza ${end}`;
}

module.exports = { KEPT_SHIMS, isKept, isRetired, shimProblem };
