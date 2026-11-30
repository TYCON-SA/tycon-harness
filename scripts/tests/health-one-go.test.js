'use strict';
// health-one-go.test.js — la salud compila los hooks de Node en un solo proceso, y lo que no compila se mira de a uno.
//
// Lo que no se puede perder:
//   · los `.js` y `.cjs` que compilan (también con `#!` en la primera línea o con BOM) salen de UN solo proceso de Node:
//     en Windows lanzar Node de a uno cuesta casi medio segundo por hook (~14 s de salud con unos 30 hooks);
//   · un hook con un error de sintaxis NO sale como compilado: la salud lo sigue dando por falla, con el mensaje de
//     `node --check`;
//   · un `.mjs` y un `.js` que es un módulo ES no se dan por buenos en la tanda: se miran de a uno, como antes (un
//     módulo ES sano no es una falla).
// Archivos en una carpeta temporal; la casa es temporal, nunca la del usuario.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const H = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'health.js'));

function lab() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'health-one-go-'));
  const hooks = path.join(dir, 'tree', 'scripts', 'hooks');
  fs.mkdirSync(hooks, { recursive: true });
  const put = (name, text) => { fs.writeFileSync(path.join(hooks, name), text); return path.join(hooks, name); };
  return {
    dir,
    tree: path.join(dir, 'tree'),
    good: put('bueno.js', "'use strict';\nconst x = require('path');\nmodule.exports = () => x;\n"),
    shebang: put('con-shebang.js', '#!/usr/bin/env node\nconsole.log(1);\n'),
    bom: put('con-bom.cjs', '﻿module.exports = 1;\n'),
    broken: put('roto.js', 'const = ;\n'),
    esm: put('modulo.mjs', 'export const a = 1;\n'),
    esmJs: put('modulo-es.js', "import fs from 'fs';\nexport default fs;\n"),
  };
}

test('los hooks sanos compilan de una vez; el roto y los módulos ES no', () => {
  const l = lab();
  try {
    const ok = H.compiledInOneGo([l.good, l.shebang, l.bom, l.broken, l.esm, l.esmJs], process.env);
    assert.ok(ok.has(l.good), 'el hook sano compiló en la tanda');
    assert.ok(ok.has(l.shebang), 'el hook con #! compiló en la tanda');
    assert.ok(ok.has(l.bom), 'el .cjs con BOM compiló en la tanda');
    assert.ok(!ok.has(l.broken), 'el hook roto NO sale como compilado');
    assert.ok(!ok.has(l.esm), 'el .mjs no entra a la tanda');
    assert.ok(!ok.has(l.esmJs), 'el .js que es un módulo ES no sale como compilado de la tanda');
  } finally { fs.rmSync(l.dir, { recursive: true, force: true }); }
});

test('la salud sigue dando por falla el hook roto, y no el sano ni el módulo ES', () => {
  const l = lab();
  try {
    const home = path.join(l.dir, 'home');
    fs.mkdirSync(home);
    const report = ['bueno.js', 'con-shebang.js', 'roto.js', 'modulo.mjs'].map((f, i) => ({ kind: 'hook', id: `${['SessionStart', 'Stop', 'PreToolUse', 'PostToolUse'][i]}:@tcg:${f}` }));
    const r = H.check({ home, env: Object.assign({}, process.env, { HOME: home, USERPROFILE: home }) }, { tree: l.tree, report, harnessJs: null });
    const about = (f) => r.failures.filter((t) => t.includes(f));
    assert.strictEqual(about('roto.js').length, 1, `el hook roto es una falla: ${JSON.stringify(r.failures)}`);
    assert.match(about('roto.js')[0], /node --check falló/, 'con el veredicto de node --check');
    assert.deepStrictEqual(about('bueno.js'), [], 'el sano no es una falla');
    assert.deepStrictEqual(about('con-shebang.js'), [], 'el del #! no es una falla');
    assert.deepStrictEqual(about('modulo.mjs'), [], 'el módulo ES sano no es una falla');
  } finally { fs.rmSync(l.dir, { recursive: true, force: true }); }
});
