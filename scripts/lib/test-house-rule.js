'use strict';
// test-house-rule.js — la regla «una prueba nueva no arma su casa a mano», en un solo lugar.
// casa-de-prueba: este archivo nombra las formas de cambiar HOME en sus patrones a propósito; no arma ninguna casa.
//
// Una prueba que cambia `HOME` a mano se olvida casi siempre de algo: `USERPROFILE` (Windows lee ésa), las casas mudadas
// (`TYCON_HOME`, `CODEX_HOME`, `CLAUDE_CONFIG_DIR`), la carpeta de repos, la configuración global de git o las variables
// que git les pasa a sus ganchos. Así pasaba en una máquina y fallaba en otra (el porqué, en la cabecera de
// scripts/tests/test-house.test.js). La casa de prueba es una sola: `casaDePrueba()` de scripts/lib/lab-home.js, o los
// ayudantes de la carpeta personal (tests/lib/fake-home.js y scripts/tests/lib/fake-home.sh).
//
// La usan dos: la prueba que mira el repo entero (scripts/tests/test-house.test.js) y el freno de antes del commit
// (scripts/ci/check-staged-ci-rules.js), que mira sólo las pruebas que el commit trae.
const fs = require('fs');
const path = require('path');
const { isTestFile, codeLines, comments } = require('./stable-test-data.js');

// Dos listas, como la regla de los datos estables: la del repo público y, si existe, la del repo del equipo.
const BASELINES = ['test-house-baseline.json', 'test-house-baseline.team.json'].map((f) => `scripts/tests/fixtures/${f}`);

// Cambiar HOME, en JS: la clave de un objeto (`HOME: x`, `'HOME': x`, o sin valor: `{ ...process.env, HOME }`), una
// asignación (`env.HOME = x`, `env['HOME'] = x`) o un texto de shell (`HOME=${x} node …`). No ve `TYCON_HOME`, `FAKE_HOME`
// ni `CODEX_HOME` (un nombre que termina en HOME), ni leerla (`process.env.HOME`), ni compararla (`e.HOME === x`), ni un
// `case 'HOME':`, un `? HOME :` o una expresión regular que la busca en una salida (`/HOME=…/`).
const SETS_HOME_JS = /(?<![\w$.?'"]\s*|case\s+)['"]?HOME['"]?\s*:(?!:)|[{,]\s*HOME\s*[,}]|\.HOME\s*=(?!=)|\[\s*['"]HOME['"]\s*\]\s*=(?!=)|(?<![\w$/])HOME=/;
// En shell: `HOME=x cmd`, `export HOME=x`, `env HOME=x …`, `local HOME=x`, `( HOME=x; … )`. Se mira cada tramo del
// renglón (cortado en `|`, `;` y `&&`): uno que sólo lo muestra (`echo …`, `printf …`) no lo cambia, pero
// `printf '%s' "$x" | HOME="$T" node …` sí.
const SETS_HOME_SH = /(?:^|[\s;(&|])HOME=/;
const SHOWS_SH = /^[\s(]*(echo|printf)\b/;
const setsHomeSh = (line) => line.split(/\|\|?|;|&&/).some((tramo) => SETS_HOME_SH.test(tramo) && !SHOWS_SH.test(tramo));
const DECLARED = /casa-de-prueba:[ \t]*\S/;

/**
 * Lo que le falta a una prueba: `{ casa, casaLine }`. `casa` es true si cambia HOME a mano en el código (no en un
 * comentario) y no lo declara con un comentario `casa-de-prueba: <motivo>`; `casaLine`, el primer renglón donde lo hace.
 * Mira renglón por renglón: usar la casa en un lugar no salva un HOME a mano en otro.
 */
function faltas(text, rel) {
  const isShell = String(rel).endsWith('.sh');
  const none = { casa: false, casaLine: null };
  if (comments(text, isShell).some((l) => DECLARED.test(l))) return none;
  const hit = codeLines(text, isShell).find((l) => (isShell ? setsHomeSh(l.text) : SETS_HOME_JS.test(l.text)));
  return hit ? { casa: true, casaLine: hit.line } : none;
}

const FIX = 'usá la casa de prueba: `casaDePrueba()` de scripts/lib/lab-home.js (HOME, repos y git sin la máquina), o '
  + '`fakeHomeEnv` / `conCarpetaPersonal` / `ponerCarpetaPersonal` (tests/lib/fake-home.js) o `fake_home_create` '
  + '(scripts/tests/lib/fake-home.sh); si de verdad hace falta HOME a mano, decílo con un comentario «casa-de-prueba: <motivo>»';

/** Las listas de las que ya existían, desde un lector de archivos relativo a la raíz: [{ file, casa }]. */
function readBaselines(readRel) {
  const out = [];
  for (const rel of BASELINES) {
    const text = readRel(rel);
    if (text === null) continue;
    out.push({ file: rel, casa: JSON.parse(text).casa || [] });
  }
  return out;
}
function readBaselinesFromDisk(root) {
  return readBaselines((rel) => {
    const abs = path.join(root, rel);
    return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
  });
}

module.exports = { BASELINES, FIX, isTestFile, faltas, readBaselines, readBaselinesFromDisk };
