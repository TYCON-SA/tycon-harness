'use strict';
// tests-ls-files-buffer.test.js — una prueba que lista el árbol entero con `git ls-files` lo hace con un tope de salida
// propio (`maxBuffer`).
//
// Por qué: `spawnSync` y `execFileSync` cortan la salida en 1 MiB y dan ENOBUFS. En el árbol que arma la noche (el
// privado con el público encima) la lista ya pasa ese tamaño: la prueba falla sin medir nada, y se lee como un rojo.
// Una lista acotada (una carpeta, un patrón después de `--`) es chica y no entra acá; un `--` con «.» es el árbol entero.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const ROOT_NAMES = /^(RAIZ|ROOT|root|raiz)$/;

// El texto de una llamada desde su paréntesis de apertura hasta el que la cierra, salteando cadenas y comentarios:
// así se lee igual una llamada escrita en una línea que una repartida en varias.
function callText(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (c === '\'' || c === '"' || c === '`') {
      for (i++; i < text.length && text[i] !== c; i++) if (text[i] === '\\') i++;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
    } else if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') { depth--; if (depth === 0) return text.slice(open, i + 1); }
  }
  return null;
}

// Los argumentos de primer nivel de un texto «(…)» o «[…]», separados por comas.
function topLevel(inner) {
  const out = [];
  let depth = 0;
  let cur = '';
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (c === '\'' || c === '"' || c === '`') {
      const j = i;
      for (i++; i < inner.length && inner[i] !== c; i++) if (inner[i] === '\\') i++;
      cur += inner.slice(j, i + 1);
      continue;
    }
    if (c === '(' || c === '[' || c === '{') depth++;
    if (c === ')' || c === ']' || c === '}') depth--;
    if (c === ',' && depth === 0) { out.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const literal = (t) => { const m = /^'([^']*)'$/.exec(t); return m ? m[1] : null; };

// ¿Estos argumentos de git listan el árbol entero? Después de `ls-files`: sólo banderas, o un `--` con «.» o «:/» entre
// las rutas (lo demás de esa lista no achica nada). ¿Y miran la raíz del repo? Por `-C` o por la carpeta de la llamada.
function listsWholeTree(args, rest) {
  const i = args.findIndex((a) => literal(a) === 'ls-files');
  if (i < 0) return false;
  const before = args.slice(0, i);
  const c = before.findIndex((a) => literal(a) === '-C');
  const atRoot = (c >= 0 && ROOT_NAMES.test(before[c + 1] || '')) || before.some((a) => ROOT_NAMES.test(a)) || /\bcwd:\s*(RAIZ|ROOT|root|raiz)\b/.test(rest);
  if (!atRoot) return false;
  const after = args.slice(i + 1);
  const dash = after.findIndex((a) => literal(a) === '--');
  if (dash >= 0) return after.slice(dash + 1).some((a) => literal(a) === '.' || literal(a) === ':/');
  return after.every((a) => { const v = literal(a); return v !== null && v.startsWith('-'); });
}

// el ayudante `git` del archivo, hasta la próxima declaración de nivel superior
function helperHasBuffer(text) {
  const i = text.search(/^(?:const git = |function git\()/m);
  if (i < 0) return false;
  const resto = text.slice(i + 1);
  const fin = resto.search(/\n(?:const |let |function |test\(|\/\/ )/);
  return /maxBuffer/.test(fin < 0 ? resto : resto.slice(0, fin));
}

// Las llamadas que listan el árbol entero sin tope de salida, como «archivo:línea».
function withoutBuffer(rel, text) {
  const found = [];
  const line = (at) => text.slice(0, at).split('\n').length;
  for (const m of text.matchAll(/\b(spawnSync|execFileSync)\(/g)) {
    const call = callText(text, m.index + m[0].length - 1);
    if (!call) continue;
    const top = topLevel(call.slice(1, -1));
    if (literal(top[0] || '') !== 'git' || !/^\[/.test(top[1] || '')) continue;
    const rest = top.slice(2).join(',');
    if (listsWholeTree(topLevel(top[1].slice(1, -1)), rest) && !/maxBuffer/.test(rest)) found.push(`${rel}:${line(m.index)}`);
  }
  for (const m of text.matchAll(/(?<![.\w])git\(/g)) {
    const call = callText(text, m.index + 3);
    if (!call) continue;
    let args = topLevel(call.slice(1, -1));
    if (/^\[/.test(args[0] || '')) args = topLevel(args[0].slice(1, -1));
    if (listsWholeTree(args, '') && !helperHasBuffer(text)) found.push(`${rel}:${line(m.index)}`);
  }
  return found;
}

test('LsFilesDelArbol_ConTopeDeSalida: toda prueba que lista el árbol entero pasa maxBuffer', () => {
  const files = execFileSync('git', ['-C', ROOT, 'ls-files', '-z', '--', 'scripts/tests/*.test.js', 'skills/*/scripts/tests/*.test.js'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\0').filter(Boolean).filter((f) => !f.endsWith('tests-ls-files-buffer.test.js'));
  assert.ok(files.length > 50, `la prueba no encontró las suites: ${files.length}`);
  const sinTope = files.flatMap((f) => withoutBuffer(f, fs.readFileSync(path.join(ROOT, f), 'utf8')));
  assert.deepStrictEqual(sinTope, []);
});

test('LsFilesDelArbol_LeeLasFormas: una llamada repartida en varias líneas y un «--» con «.» también cuentan', () => {
  const casos = {
    varias: "const r = spawnSync('git', [\n  '-C', ROOT,\n  'ls-files', '-z',\n], { encoding: 'utf8' });\n",
    punto: "const r = spawnSync('git', ['-C', root, 'ls-files', '-z', '--', '.', ...OTRAS], { encoding: 'utf8' });\n",
    ayudante: "const git = (d, ...a) => spawnSync('git', ['-C', d, ...a], { encoding: 'utf8' });\nconst l = git(RAIZ, 'ls-files');\n",
  };
  for (const [name, text] of Object.entries(casos)) assert.strictEqual(withoutBuffer(name, text).length, 1, `${name}: no lo vio`);
  const sanos = {
    conTope: "const r = spawnSync('git', [\n  '-C', ROOT, 'ls-files',\n], { encoding: 'utf8', maxBuffer: 1 << 26 });\n",
    acotada: "const r = spawnSync('git', ['-C', ROOT, 'ls-files', '-z', '--', 'scripts'], { encoding: 'utf8' });\n",
    otraCarpeta: "const r = spawnSync('git', ['-C', dir, 'ls-files'], { encoding: 'utf8' });\n",
  };
  for (const [name, text] of Object.entries(sanos)) assert.deepStrictEqual(withoutBuffer(name, text), [], `${name}: lo vio de más`);
});
