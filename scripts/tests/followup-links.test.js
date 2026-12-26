#!/usr/bin/env node
/**
 * followup-links.test.js — lo que contestan el gancho de enlaces y la herramienta de enlaces sobre los mismos casos.
 *
 * ── POR QUÉ EXISTE ───────────────────────────────────────────────────────────────────────────
 * Dos programas leen el campo `followup_of:` (qué historia corrige a cuál): el gancho que avisa al crear la historia
 * (skills/tycon-story-followup-link/scripts/on-story-create.js) y la herramienta que completa los enlaces de vuelta
 * de un repo entero (scripts/tools/tycon-backfill-followups.js). Esta prueba fija, caso por caso, el texto entero que
 * da cada uno: si los dos pasan a usar una sola lectura, el texto tiene que quedar igual, y lo que cambie se ve acá.
 *
 * Los casos: la madre en la misma carpeta, en otra, una madre que no existe, el enlace de vuelta ya puesto, un
 * frontmatter sin cerrar, los mismos archivos con fin de renglón de Windows, una lista en una sola línea, dos formas
 * que no nombran a la madre por su número (su ruta, o un texto suelto), y el gancho con las skills en una carpeta
 * aparte, con el arnés a la vista y sin él.
 *
 * El texto esperado vive en fixtures/followup-links.json. Lo escribe `node scripts/tests/followup-links.test.js
 * --write-snapshot` con el código de ese momento: se escribe una vez, se revisa a mano, y queda fijo.
 *
 * Correr: node --test scripts/tests/followup-links.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const REPO = path.join(__dirname, '..', '..');
const HOOK = path.join(REPO, 'skills', 'tycon-story-followup-link', 'scripts', 'on-story-create.js');
const TOOL = path.join(REPO, 'scripts', 'tools', 'tycon-backfill-followups.js');
const SNAPSHOT = path.join(__dirname, 'fixtures', 'followup-links.json');
const { fakeHomeEnv } = require(path.join(REPO, 'skills', 'tycon-pipeline', 'scripts', 'tests', 'lib', 'fake-home.js'));

const MOTHER = ['story: "4.33"', 'epic: 4', 'status: done', 'title: "La madre"'];
const CHILD = [
  'story: "4.43"', 'epic: 4', 'status: ready-for-dev', 'title: "La hija"',
  'followup_of:', '  - id: "4.33"', '    type: fix', '    summary: "lo que faltó"',
];
const LINKED_MOTHER = [...MOTHER,
  'followed_up_by:', '  - id: "4.43"', '    date: "2026-12-01"', '    type: fix', '    summary: "lo que faltó"'];

/**
 * Cada caso: qué archivos hay (ruta relativa → renglones del frontmatter, o el texto entero si es una cadena), cuál
 * es la hija que se acaba de escribir, y el fin de renglón.
 */
const CASES = {
  'madre-misma-carpeta': { files: { 'specs/4-33-madre.md': MOTHER, 'specs/4-43-hija.md': CHILD }, child: 'specs/4-43-hija.md' },
  'madre-otra-carpeta': { files: { 'specs/a/4-33-madre.md': MOTHER, 'specs/b/4-43-hija.md': CHILD }, child: 'specs/b/4-43-hija.md' },
  'madre-no-existe': {
    files: { 'specs/4-33-madre.md': MOTHER, 'specs/4-43-hija.md': CHILD.map((l) => l.replace('"4.33"', '"9.99"')) },
    child: 'specs/4-43-hija.md',
  },
  'enlace-ya-puesto': { files: { 'specs/4-33-madre.md': LINKED_MOTHER, 'specs/4-43-hija.md': CHILD }, child: 'specs/4-43-hija.md' },
  'frontmatter-sin-cerrar': {
    files: { 'specs/4-33-madre.md': MOTHER, 'specs/4-43-hija.md': `---\n${CHILD.join('\n')}\n\n# story\n` },
    child: 'specs/4-43-hija.md',
  },
  'windows-crlf': { files: { 'specs/4-33-madre.md': MOTHER, 'specs/4-43-hija.md': CHILD }, child: 'specs/4-43-hija.md', eol: '\r\n' },
  'lista-en-una-linea': {
    files: {
      'specs/4-33-madre.md': MOTHER,
      'specs/4-43-hija.md': ['story: "4.43"', 'epic: 4', 'status: ready-for-dev', 'title: "La hija"', 'followup_of: ["4.33"]'],
    },
    child: 'specs/4-43-hija.md',
  },
  // dos formas que no nombran a la madre por su número: hoy no dan aviso
  'madre-por-ruta': {
    files: {
      'specs/4-33-madre.md': MOTHER,
      'specs/4-43-hija.md': ['story: "4.43"', 'epic: 4', 'status: ready-for-dev', 'title: "La hija"', 'followup_of:', '  - specs/4-33-madre.md'],
    },
    child: 'specs/4-43-hija.md',
  },
  'texto-en-prosa': {
    files: {
      'specs/4-33-madre.md': MOTHER,
      'specs/4-43-hija.md': ['story: "4.43"', 'epic: 4', 'status: ready-for-dev', 'title: "La hija"',
        'followup_of: los avisos de la semana pasada, los de ayer y los de hoy'],
    },
    child: 'specs/4-43-hija.md',
  },
  // el mismo `story:` en dos carpetas: gana la primera que da el buscador de historias (por id y ruta), no la vecina
  'misma-historia-en-dos-carpetas': {
    files: { 'specs/a/4-33-madre.md': MOTHER, 'specs/b/4-33-madre.md': MOTHER, 'specs/b/4-43-hija.md': CHILD },
    child: 'specs/b/4-43-hija.md',
  },
  // las skills en una carpeta aparte: con el arnés a la vista contesta lo mismo; sin él, o con un arnés viejo, nada
  'skills-aparte-con-arnes': { files: { 'specs/4-33-madre.md': MOTHER, 'specs/4-43-hija.md': CHILD }, child: 'specs/4-43-hija.md', skillsApart: true },
  'skills-aparte-sin-arnes': {
    files: { 'specs/4-33-madre.md': MOTHER, 'specs/4-43-hija.md': CHILD }, child: 'specs/4-43-hija.md', skillsApart: true, noHarness: true,
  },
  'skills-aparte-arnes-viejo': {
    files: { 'specs/4-33-madre.md': MOTHER, 'specs/4-43-hija.md': CHILD }, child: 'specs/4-43-hija.md', skillsApart: true, oldHarness: true,
  },
};

/**
 * Un arnés de antes de la lectura común: un clon (con su instalador) cuyo followup-of.js no trae la búsqueda de la
 * madre. Se arma una vez por ejecución.
 */
let oldHarness = null;
function oldHarnessDir() {
  if (oldHarness) return oldHarness;
  oldHarness = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fl-old-')));
  fs.mkdirSync(path.join(oldHarness, 'scripts', 'lib'), { recursive: true });
  fs.writeFileSync(path.join(oldHarness, 'scripts', 'install-tycon-hooks.sh'), '#!/bin/sh\n', 'utf8');
  fs.writeFileSync(path.join(oldHarness, 'scripts', 'lib', 'followup-of.js'),
    "'use strict';\nmodule.exports = { tieneFollowupOf: () => true, idsDeFollowupOf: () => ['4.33'] };\n", 'utf8');
  process.on('exit', () => fs.rmSync(oldHarness, { recursive: true, force: true }));
  return oldHarness;
}

function makeRepo(spec) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fl-')));
  fs.mkdirSync(path.join(root, '.git'), { recursive: true });
  const eol = spec.eol || '\n';
  const texts = {};
  for (const [rel, body] of Object.entries(spec.files)) {
    const text = (typeof body === 'string' ? body : `---\n${body.join('\n')}\n---\n\n# story\n`).replace(/\n/g, eol);
    const abs = path.join(root, ...rel.split('/'));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text, 'utf8');
    texts[rel] = text;
  }
  return { root, childAbs: path.join(root, ...spec.child.split('/')), childText: texts[spec.child] };
}

/** Una casa vacía y las skills de este repo: nada de la máquina entra en la respuesta. */
function isolatedEnv(home) {
  const env = { ...process.env, ...fakeHomeEnv(home), TYCON_SKILLS_DIR: path.join(REPO, 'skills'), TYCON_GUIDES_DIR: REPO };
  delete env.TCG;
  return env;
}

/** La fecha de hoy y la carpeta del caso cambian en cada corrida; las barras de Windows, por máquina. */
function normalize(text, root) {
  return String(text)
    .split(root).join('<RAIZ>')
    .split(root.replace(/\\/g, '/')).join('<RAIZ>')
    .replace(/\\/g, '/')
    .replace(/\r\n/g, '\n')
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, (d) => (d === '2026-12-01' ? d : '<FECHA>'));
}

/**
 * El gancho con las skills en una carpeta aparte, sin el arnés al lado (un clon de skills suelto): la skill del gancho
 * y las bibliotecas de tycon-pipeline, copiadas afuera una vez por ejecución.
 */
let separateHook = null;
function hookInSeparateSkills() {
  if (separateHook) return separateHook;
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fl-skills-')));
  fs.cpSync(path.join(REPO, 'skills', 'tycon-story-followup-link'), path.join(dir, 'tycon-story-followup-link'), { recursive: true });
  fs.cpSync(path.join(REPO, 'skills', 'tycon-pipeline', 'scripts', 'lib'), path.join(dir, 'tycon-pipeline', 'scripts', 'lib'), { recursive: true });
  process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
  separateHook = path.join(dir, 'tycon-story-followup-link', 'scripts', 'on-story-create.js');
  return separateHook;
}

function runCase(name) {
  const spec = CASES[name];
  const { root, childAbs, childText } = makeRepo(spec);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-home-'));
  const env = isolatedEnv(home);
  if (spec.noHarness) delete env.TYCON_GUIDES_DIR;
  if (spec.oldHarness) env.TYCON_GUIDES_DIR = oldHarnessDir();
  try {
    const event = JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { file_path: childAbs, content: childText } });
    const hookPath = spec.skillsApart ? hookInSeparateSkills() : HOOK;
    const hook = spawnSync(process.execPath, [hookPath], { input: event, env, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    const tool = spawnSync(process.execPath, [TOOL, '--dir', root], { cwd: root, env, encoding: 'utf8', windowsHide: true, timeout: 60000 });
    return {
      hook: { status: hook.status, stdout: normalize(hook.stdout, root) },
      tool: { status: tool.status, stdout: normalize(tool.stdout, root), stderr: normalize(tool.stderr, root) },
    };
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
}

if (process.argv.includes('--write-snapshot')) {
  const out = {};
  for (const name of Object.keys(CASES)) out[name] = runCase(name);
  fs.writeFileSync(SNAPSHOT, `${JSON.stringify(out, null, 2)}\n`, 'utf8');
  process.stdout.write(`escrito: ${path.relative(REPO, SNAPSHOT)}\n`);
} else {
  const expected = JSON.parse(fs.readFileSync(SNAPSHOT, 'utf8'));

  test('T1 cada caso tiene su texto fijado, y nada más', () => {
    assert.deepStrictEqual(Object.keys(expected).sort(), Object.keys(CASES).sort());
  });

  test('T4 con las skills aparte y el arnés a la vista, el gancho dice lo mismo que en el repo unido; sin el arnés, nada', () => {
    assert.deepStrictEqual(expected['skills-aparte-con-arnes'].hook, expected['madre-misma-carpeta'].hook);
    assert.deepStrictEqual(expected['skills-aparte-sin-arnes'].hook, { status: 0, stdout: '' });
    assert.deepStrictEqual(expected['skills-aparte-arnes-viejo'].hook, { status: 0, stdout: '' });
  });

  for (const name of Object.keys(CASES)) {
    test(`T2 ${name}: el gancho contesta el texto fijado`, () => {
      assert.deepStrictEqual(runCase(name).hook, expected[name].hook);
    });
    test(`T3 ${name}: la herramienta contesta el texto fijado`, () => {
      assert.deepStrictEqual(runCase(name).tool, expected[name].tool);
    });
  }
}
