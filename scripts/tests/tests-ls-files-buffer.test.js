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
// `ls-tree -r` también lista el árbol entero (A448): sin rutas, las banderas y a lo sumo el árbol que mira (`HEAD`).
// `helperAtRoot`: el ayudante `git` que hace la llamada ya pone `-C` con la raíz, así que la llamada no lo dice.
function listsWholeTree(args, rest, helperAtRoot = false) {
  let i = args.findIndex((a) => literal(a) === 'ls-files');
  const tree = i < 0 ? args.findIndex((a) => literal(a) === 'ls-tree') : -1;
  if (i < 0 && tree < 0) return false;
  if (i < 0) i = tree;
  const before = args.slice(0, i);
  const c = before.findIndex((a) => literal(a) === '-C');
  const atRoot = helperAtRoot || (c >= 0 && ROOT_NAMES.test(before[c + 1] || '')) || before.some((a) => ROOT_NAMES.test(a)) || /\bcwd:\s*(RAIZ|ROOT|root|raiz)\b/.test(rest);
  if (!atRoot) return false;
  const after = args.slice(i + 1);
  if (tree >= 0) {
    if (!after.some((a) => literal(a) === '-r')) return false;
    const values = after.map(literal);
    if (values.some((v) => v === null)) return false;
    return values.filter((v) => !v.startsWith('-')).length <= 1;
  }
  const dash = after.findIndex((a) => literal(a) === '--');
  if (dash >= 0) return after.slice(dash + 1).some((a) => literal(a) === '.' || literal(a) === ':/');
  return after.every((a) => { const v = literal(a); return v !== null && v.startsWith('-'); });
}

// El ayudante `git` que alcanza a una llamada: el último definido antes de ella, con sangría o sin ella (A448: uno
// local, dentro de una prueba, tapa al del archivo), hasta la próxima declaración de su mismo nivel.
function helperAt(text, at) {
  let found = null;
  for (const m of text.matchAll(/^([ \t]*)(?:const git = |function git\()/gm)) if (m.index < at) found = m;
  if (!found) return '';
  const resto = text.slice(found.index + 1);
  const fin = resto.search(new RegExp(`\\n${found[1]}(?:const |let |function |test\\(|\\/\\/ |\\})`));
  return fin < 0 ? resto : resto.slice(0, fin);
}
const helperHasBuffer = (helper) => /maxBuffer/.test(helper);
const helperSetsRoot = (helper) => /'-C',\s*(RAIZ|ROOT|root|raiz)\b/.test(helper);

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
    else if (args.length > 1 && /^\[/.test(args[1] || '')) args = [args[0], ...topLevel(args[1].slice(1, -1))];
    const helper = helperAt(text, m.index);
    if (listsWholeTree(args, '', helperSetsRoot(helper)) && !helperHasBuffer(helper)) found.push(`${rel}:${line(m.index)}`);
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
    // A448: `ls-tree -r` también es el árbol entero, y el ayudante puede recibir la lista entre corchetes
    lsTree: "function git(dir, args) {\n  return spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });\n}\nconst t = git(ROOT, ['ls-tree', '-r', '--name-only', '--full-tree', 'HEAD']);\n",
    // A448: un ayudante local, adentro de una prueba, que ya pone `-C ROOT`
    ayudanteLocal: "function git(dir, ...a) { return spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8', maxBuffer: 1 << 26 }); }\ntest('x', () => {\n  const git = (...a) => spawnSync('git', ['-C', ROOT, ...a], { encoding: 'utf8' });\n  const v = git('ls-files', '-z');\n});\n",
  };
  for (const [name, text] of Object.entries(casos)) assert.strictEqual(withoutBuffer(name, text).length, 1, `${name}: no lo vio`);
  const sanos = {
    conTope: "const r = spawnSync('git', [\n  '-C', ROOT, 'ls-files',\n], { encoding: 'utf8', maxBuffer: 1 << 26 });\n",
    acotada: "const r = spawnSync('git', ['-C', ROOT, 'ls-files', '-z', '--', 'scripts'], { encoding: 'utf8' });\n",
    otraCarpeta: "const r = spawnSync('git', ['-C', dir, 'ls-files'], { encoding: 'utf8' });\n",
    lsTreeSinR: "const r = spawnSync('git', ['-C', ROOT, 'ls-tree', '--name-only', 'HEAD'], { encoding: 'utf8' });\n",
    lsTreeAcotado: "const r = spawnSync('git', ['-C', ROOT, 'ls-tree', '-r', 'HEAD', 'scripts'], { encoding: 'utf8' });\n",
    ayudanteLocalConTope: "test('x', () => {\n  const git = (...a) => spawnSync('git', ['-C', ROOT, ...a], { encoding: 'utf8', maxBuffer: 1 << 26 });\n  const v = git('ls-files', '-z');\n});\n",
  };
  for (const [name, text] of Object.entries(sanos)) assert.deepStrictEqual(withoutBuffer(name, text), [], `${name}: lo vio de más`);
});
