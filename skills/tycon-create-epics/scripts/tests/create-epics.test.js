'use strict';

/**
 * create-epics.test.js — las épicas del arnés (`tycon-create-epics`), derivada de `bmad-create-epics-and-stories`.
 *
 * Lo que no se puede perder:
 *   - La skill escribe en el formato del equipo: un archivo por historia, nacido como borrador, con el número que da
 *     `story-number.js` y la plantilla de `tycon-create-story`; el mapa de épicas no reemplaza a las historias.
 *   - La historia de ejemplo que trae el paso 3 pasa el lint de historias del arnés: lo que la skill enseña a escribir
 *     es lo que los controles aceptan.
 *   - No depende de BMAD: la configuración de BMAD 6 o de BMAD 7 se lee si está, y sin ninguna hay valores propios.
 *   - No nombra skills que la 7 borró (`bmad-help`, `bmad-create-epics-and-stories`).
 *   - El origen y la licencia quedan acreditados (MIT de BMad Code, LLC), y los textos del arnés nombran la nuestra.
 *
 * Todo corre sobre los archivos del árbol y en carpetas temporales: nunca toca la casa de quien la corre.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SKILL = path.resolve(__dirname, '..', '..');
const RAIZ = path.resolve(SKILL, '..', '..');
const LINT = path.join(RAIZ, 'scripts', 'lib', 'lint-story-frontmatter.js');
const leer = (...p) => fs.readFileSync(path.join(SKILL, ...p), 'utf8');
const existe = (...p) => fs.existsSync(path.join(SKILL, ...p));

test('T1 la skill existe con su nombre y la piden en castellano', () => {
  assert.ok(existe('SKILL.md'), 'falta skills/tycon-create-epics/SKILL.md');
  const s = leer('SKILL.md');
  assert.match(s, /^---\nname: tycon-create-epics\n/);
  assert.match(s, /épicas/i, 'la descripción tiene que reconocer un pedido en castellano («armá las épicas»)');
  assert.match(s, /\.\/workflow\.md/);
});

test('T2 origen y licencia acreditados: LICENSE de BMad sin cambios, NOTICE con commit y ruta', () => {
  assert.ok(existe('LICENSE'), 'falta LICENSE');
  assert.match(leer('LICENSE'), /MIT License[\s\S]*Copyright \(c\) 2025 BMad Code, LLC/);
  assert.ok(existe('NOTICE.md'), 'falta NOTICE.md');
  const n = leer('NOTICE.md');
  assert.match(n, /31ae226bb43f8435352562edf6d94839dd3119dd/);
  assert.match(n, /src\/bmm-skills\/3-solutioning\/bmad-create-epics-and-stories/);
  const manifiesto = JSON.parse(fs.readFileSync(path.join(RAIZ, 'scripts', 'publishing', 'third-party-skills.json'), 'utf8'));
  const d = manifiesto.derived.find((e) => e.target === 'skills/tycon-create-epics');
  assert.ok(d, 'el manifiesto de terceros no tiene la entrada derived de skills/tycon-create-epics');
  assert.equal(d.based_on.commit, '31ae226bb43f8435352562edf6d94839dd3119dd');
  assert.equal(d.license, 'MIT');
  assert.match(fs.readFileSync(path.join(RAIZ, 'NOTICE'), 'utf8'), /^\* skills\/tycon-create-epics — /m);
});

test('T3 un archivo por historia, borrador, con el número del arnés y la plantilla del equipo', () => {
  const p3 = leer('steps', 'step-03-create-stories.md');
  assert.match(p3, /one file per story/i);
  assert.match(p3, /tycon-create-story\/template\.md/);
  assert.match(p3, /story-format\.md/);
  assert.match(p3, /story-number\.js next/);
  assert.match(p3, /status: draft/);
  assert.match(p3, /story-index\.js --repo/, 'con índice generado no se toca sprint-status.yaml ni epics.md a mano');
  assert.doesNotMatch(p3, /Append it to \{planning_artifacts\}\/epics\.md/, 'las historias no van sólo adentro del mapa de épicas');
});

test('T4 la historia de ejemplo del paso 3 pasa el lint de historias del arnés', () => {
  const p3 = leer('steps', 'step-03-create-stories.md');
  const m = /<!-- story-example -->\s*```markdown\n([\s\S]*?)\n```/.exec(p3);
  assert.ok(m, 'el paso 3 tiene que traer la historia de ejemplo entre <!-- story-example --> y un bloque markdown');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'epicas-lint-'));
  try {
    const f = path.join(dir, 'story-1.1-ejemplo.md');
    fs.writeFileSync(f, m[1] + '\n');
    const r = spawnSync(process.execPath, [LINT, f], { encoding: 'utf8', cwd: dir });
    assert.equal(r.status, 0, `el lint frena la historia de ejemplo:\n${r.stdout}${r.stderr}`);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('T5 el cierre valida cada archivo y pasa cada historia por tycon-create-story', () => {
  const p4 = leer('steps', 'step-04-final-validation.md');
  assert.match(p4, /lint-story-frontmatter\.js/);
  assert.match(p4, /tycon-create-story/);
  assert.match(p4, /ready-for-dev/);
});

test('T6 no depende de BMAD: lee la configuración de la 6 o de la 7 si está, y si no hay valores propios', () => {
  const w = leer('workflow.md');
  assert.match(w, /_bmad\/config\.toml/);
  assert.match(w, /_bmad\/bmm\/config\.yaml/);
  assert.match(w, /neither/i, 'tiene que decir qué hace sin ninguna de las dos');
});

test('T7 no nombra skills que BMAD 7 borró', () => {
  for (const f of ['SKILL.md', 'workflow.md', ...fs.readdirSync(path.join(SKILL, 'steps')).map((s) => path.join('steps', s))]) {
    const t = leer(f);
    assert.doesNotMatch(t, /bmad-help|bmad-create-epics-and-stories|bmad-create-story\b/, `${f} nombra una skill que la 7 ya no trae`);
  }
});

test('T8 los textos del arnés nombran la nuestra, no la de BMAD', () => {
  const r = spawnSync('git', ['grep', '-n', 'bmad-create-epics-and-stories', '--', '.', ':!skills/tycon-create-epics', ':!scripts/publishing/third-party-skills.json', ':!.gitignore', ':!NOTICE', ':!**/tests/**'], { cwd: RAIZ, encoding: 'utf8' });
  if (r.status === 128) return; // sin git (una copia suelta): no hay a quién preguntarle
  assert.equal(r.stdout.trim(), '', `textos que todavía nombran la skill de BMAD:\n${r.stdout}`);
  const gate = require(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'story-skill-gate.js'));
  assert.equal(gate.isCreatorSkill('tycon-create-epics'), true, 'la skill nueva escribe historias: el freno tiene que reconocerla');
});
