#!/usr/bin/env node
'use strict';
/**
 * product-scripts-retire.js — los guiones de los pipelines de productos que salen del núcleo, y la fecha en que salen.
 *
 * Estos guiones los corren sólo los pipelines de los productos de una organización, desde el artefacto `arnes-ci` (la
 * carpeta `scripts/ci` del arnés público). Su lugar es el paquete de productos del perfil del equipo, como plantillas
 * (`packs/<paquete>/templates/ci/<guion>.template`: la capa del equipo no trae nada que la máquina ejecute). La plantilla
 * de pipeline del paquete los suma al artefacto y deja al lado la marca `.from-team-profile`.
 *
 * El día del retiro no alcanza con sacar los guiones: lo que todavía los lee desde el núcleo está en `ON_RETIRE`.
 *
 * Hasta la fecha de retiro la copia del núcleo sigue entera: un pipeline que todavía baja sólo el arnés público no se
 * rompe. En cada corrida de Azure sin la marca, cada guion avisa que se va, menos el de las notas de versión (`SILENT`).
 * Desde esa fecha, la prueba (scripts/tests/product-scripts-retire.test.js) frena mientras quede uno en scripts/ci.
 *
 *   node scripts/ci/product-scripts-retire.js [--today AAAA-MM-DD]   lo que falta; sale 1 si falta algo
 *   node scripts/ci/product-scripts-retire.js --insert               pone el aviso en los guiones que no lo tienen
 */
const fs = require('fs');
const path = require('path');

// desde este día ningún guion de la lista puede seguir en scripts/ci (A492, decisión del dueño del 3/12/2026)
const PRODUCT_SCRIPTS_RETIRE_FROM = '2027-01-15';
// No está check-plugin-manifests.js, que un paquete corre además como control en la máquina de cada dev (`checks` de su
// pack.json), desde el arnés instalado
const SCRIPTS = Object.freeze([
  'affected-forms.js', 'backend-to-version.sh', 'deploy-plugin.sh', 'deploy-record.sh',
  'forms-to-version.sh', 'inject-release-notes.sh', 'label-prs.sh', 'publish-bump.sh', 'recompute-zip-notes.sh',
  'release-notes.sh', 'rollback-guard.sh', 'run-base.sh', 'smoke-forms.sh', 'smoke-plugin.sh', 'typecheck-forms.js',
]);
// se retira con los otros pero no avisa: los pipelines de backend juntan sus dos salidas para armar la nota de versión, y
// el aviso quedaría publicado en ella. En esa corrida avisa el guion que despliega
const SILENT = 'release-notes.sh';
const MARK = '.from-team-profile';
// lo que el día del retiro hay que mover o ajustar además de sacar los guiones (revisión de Fable, 4/12/2026)
// (las suites de los 15 guiones ya no están acá: viven en el repo privado que corre la validación de la organización y
// prueban las plantillas del perfil)
const ON_RETIRE = Object.freeze([
  'scripts/tools/release-notes-parity.js y el caso 33 del banco (33-release-notes-parity.json): comparan las copias de release-notes.sh de los productos, inject-release-notes.sh y recompute-zip-notes.sh contra su canónico del núcleo',
  'scripts/tests/dev-behind-main-notice.test.sh T21: lee los patrones de label-prs.sh',
  'scripts/tests/legacy-retire.test.js: hace require de affected-forms.js',
  'scripts/tests/platform-ci-queue.test.js: corre label-prs.sh',
  'scripts/ci/growth-census.json, «code-lines»: el techo vuelve a 472209 y su margen a 2000, en el mismo pedido que saca los guiones',
  'los ayudantes que se quedan y desde ese día sólo usan las copias del perfil: legacy-files.js, azure-only.js',
]);
const OPEN = '>>> product-script-retiring';
const CLOSE = '<<< product-script-retiring';

// el día en la hora de la máquina: el retiro empieza a la medianoche de quien lo corre, no a la de Greenwich
const localDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dayText = () => { const [y, m, d] = PRODUCT_SCRIPTS_RETIRE_FROM.split('-').map(Number); return `${d}/${m}/${y}`; };
const notice = (name) => `${name} sale del arnés público el ${dayText()}: cambiá el pipeline a la plantilla del paquete de productos del perfil del equipo, que trae este guion de ahí`;

/** El aviso que lleva cada guion, tal cual. En shell no avisa cargado con `.` (lo avisa el guion que lo carga). */
function blockFor(name) {
  const msg = `##vso[task.logissue type=warning]${notice(name)}`;
  if (name.endsWith('.js')) {
    return [
      `// ${OPEN} (scripts/ci/product-scripts-retire.js): en Azure y sin la marca del perfil, avisa que sale del núcleo`,
      `if (require.main === module && /^true$/i.test(process.env.TF_BUILD || '') && !require('fs').existsSync(require('path').join(__dirname, '${MARK}'))) {`,
      `  process.stderr.write(${JSON.stringify(`${msg}\n`)});`,
      '}',
      `// ${CLOSE}`,
      '',
    ].join('\n');
  }
  return [
    `# ${OPEN} (scripts/ci/product-scripts-retire.js): en Azure y sin la marca del perfil, avisa que sale del núcleo`,
    'case "${TF_BUILD:-}" in [Tt][Rr][Uu][Ee])',
    `  if [ "\${BASH_SOURCE[0]}" = "$0" ] && [ ! -f "$(cd "$(dirname "\${BASH_SOURCE[0]}")" && pwd)/${MARK}" ]; then`,
    `    printf '%s\\n' '${msg}' >&2`,
    '  fi ;;',
    'esac',
    `# ${CLOSE}`,
    '',
  ].join('\n');
}

/** Dónde va el aviso: antes del primer renglón de código, después de la cabecera (y de 'use strict' en JS). */
function insertAt(lines, isJs) {
  let inBlock = false;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (i === 0 && t.startsWith('#!')) continue;
    if (inBlock) { if (t.includes('*/')) inBlock = false; continue; }
    if (t === '') continue;
    if (isJs) {
      if (t === "'use strict';") continue;
      if (t.startsWith('//')) continue;
      if (t.startsWith('/*')) { if (!t.includes('*/')) inBlock = true; continue; }
    } else if (t.startsWith('#')) continue;
    return i;
  }
  return lines.length;
}

/** Lo que falta, como renglones: antes del día, un guion sin su aviso; desde el día, cada guion que sigue. */
function problems({ root, today }) {
  const out = [];
  for (const name of SCRIPTS) {
    const file = path.join(root, 'scripts', 'ci', name);
    if (!fs.existsSync(file)) continue;
    if (today >= PRODUCT_SCRIPTS_RETIRE_FROM) out.push(`scripts/ci/${name} sigue en el núcleo y se retiraba el ${PRODUCT_SCRIPTS_RETIRE_FROM}`);
    else if (name !== SILENT && !fs.readFileSync(file, 'utf8').includes(blockFor(name))) out.push(`scripts/ci/${name} no avisa que sale del núcleo: corré node scripts/ci/product-scripts-retire.js --insert`);
  }
  return out;
}

/** Pone el aviso en los guiones que no lo tienen, y cambia el que quedó viejo. Devuelve los que tocó. */
function insert(root) {
  const touched = [];
  for (const name of SCRIPTS) {
    const file = path.join(root, 'scripts', 'ci', name);
    if (name === SILENT || !fs.existsSync(file)) continue;
    const text = fs.readFileSync(file, 'utf8');
    if (text.includes(blockFor(name))) continue;
    const old = new RegExp(`^[^\\n]*${OPEN}[\\s\\S]*?${CLOSE}\\n`, 'm');
    if (old.test(text)) {
      // un aviso viejo (otro texto u otra fecha) se reemplaza en su lugar
      fs.writeFileSync(file, text.replace(old, () => blockFor(name)));
      touched.push(name);
      continue;
    }
    const lines = text.split('\n');
    const at = insertAt(lines, name.endsWith('.js'));
    lines.splice(at, 0, ...blockFor(name).split('\n').slice(0, -1), '');
    fs.writeFileSync(file, lines.join('\n'));
    touched.push(name);
  }
  return touched;
}

module.exports = { PRODUCT_SCRIPTS_RETIRE_FROM, SCRIPTS, SILENT, MARK, ON_RETIRE, blockFor, problems, insert, localDay };

if (require.main === module) {
  const args = process.argv.slice(2);
  const root = path.join(__dirname, '..', '..');
  if (args.includes('--insert')) {
    const t = insert(root);
    process.stdout.write(t.length ? `puse el aviso en ${t.length}: ${t.join(', ')}\n` : 'todos tenían el aviso\n');
  } else {
    const i = args.indexOf('--today');
    const today = i >= 0 ? args[i + 1] : localDay(new Date());
    if (!/^\d{4}-\d\d-\d\d$/.test(String(today))) { process.stderr.write('⛔ --today va con una fecha AAAA-MM-DD\n'); process.exitCode = 2; return; }
    const ps = problems({ root, today });
    for (const p of ps) process.stderr.write(`⛔ ${p}\n`);
    if (!ps.length) process.stdout.write(`✅ los ${SCRIPTS.length} guiones de productos están en regla (retiro ${PRODUCT_SCRIPTS_RETIRE_FROM})\n`);
    process.exitCode = ps.length ? 1 : 0;
  }
}
