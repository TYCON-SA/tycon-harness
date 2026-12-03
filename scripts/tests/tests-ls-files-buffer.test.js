'use strict';
// tests-ls-files-buffer.test.js — una prueba que lista el árbol entero con `git ls-files` lo hace con un tope de salida
// propio (`maxBuffer`).
//
// Por qué: `spawnSync` y `execFileSync` cortan la salida en 1 MiB y dan ENOBUFS. En el árbol que arma la noche (el
// privado con el público encima) la lista ya pasa ese tamaño: la prueba falla sin medir nada, y se lee como un rojo.
// Una lista acotada (una carpeta, un patrón después de `--`) es chica y no entra acá; un `--` con «.» es el árbol entero.
// El código del arnés también: lista el repo donde corre, que puede ser igual de grande. Lo que no está en el
// árbol (sin seguimiento, en conflicto) no es la lista entera.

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
    // el árbol en una variable (`ref`) es una posición más, como `'HEAD'`; una lista desparramada (`...rutas`) no se sabe
    if (after.some((a) => /^\.\.\./.test(a))) return false;
    return after.filter((a) => { const v = literal(a); return v === null || !v.startsWith('-'); }).length <= 1;
  }
  // sin seguimiento, en conflicto, modificados, borrados: no es el árbol entero, salvo que también pida `--cached`
  const flags = after.map(literal).filter(Boolean);
  if (flags.some((v) => /^(-o|--others|-u|--unmerged|-m|--modified|-d|--deleted|-k|--killed)$/.test(v)) && !flags.some((v) => v === '-c' || v === '--cached')) return false;
  const dash = after.findIndex((a) => literal(a) === '--');
  if (dash >= 0) return after.slice(dash + 1).some((a) => literal(a) === '.' || literal(a) === ':/');
  return after.every((a) => { const v = literal(a); return v !== null && v.startsWith('-'); });
}

// Un nombre dentro de una expresión regular, con todo carácter especial escapado (también la barra invertida)
const escRe = (n) => String(n).replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');

// Los bloques `{…}` del texto, como [apertura, cierre], salteando cadenas y comentarios: el alcance de una declaración es
// el bloque más chico que la contiene (el archivo entero si no hay ninguno).
function blocks(text) {
  const out = [];
  const open = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\'' || c === '"' || c === '`') {
      for (i++; i < text.length && text[i] !== c; i++) if (text[i] === '\\') i++;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
    } else if (c === '/' && text[i + 1] === '*') {
      const fin = text.indexOf('*/', i + 2);
      i = fin < 0 ? text.length : fin + 1;
    } else if (c === '{') open.push(i);
    else if (c === '}' && open.length) out.push([open.pop(), i]);
  }
  return out;
}
const scopeOf = (bs, at) => bs.filter(([a, b]) => a < at && at < b).reduce((best, x) => (!best || x[0] > best[0] ? x : best), null) || [-1, Infinity];

// Los ayudantes de git del texto, con cualquier nombre: una función o una flecha cuyo cuerpo llama a git por
// `spawnSync`/`execFileSync` (o un alias suyo: `const spawn = require('child_process').spawnSync`), o a otro ayudante
// (`gitDe` → `gitEn`). Cada uno con su nombre, su cuerpo, dónde se declara, su alcance y, si llama a otro, a cuál.
function helpers(text) {
  const bs = blocks(text);
  const runners = new Set(['spawnSync', 'execFileSync', 'execSync']);
  for (const m of text.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*require\(\s*['"](?:node:)?child_process['"]\s*\)\s*\.\s*(spawnSync|execFileSync|execSync)\b/g)) runners.add(m[1]);
  for (const m of text.matchAll(/\{([^{}]*)\}\s*=\s*require\(\s*['"](?:node:)?child_process['"]\s*\)/g)) {
    for (const par of m[1].matchAll(/\b(spawnSync|execFileSync|execSync)\s*:\s*([A-Za-z_$][\w$]*)/g)) runners.add(par[2]);
  }
  const gitCall = new RegExp(`(?<![\\w$])(?:${[...runners].map(escRe).join('|')})\\(\\s*['"]git['"]`);
  const defs = [];
  for (const m of text.matchAll(/(?:\bfunction\s+([A-Za-z_$][\w$]*)\s*\(|\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:\(|[A-Za-z_$][\w$]*\s*=>))/g)) {
    const name = m[1] || m[2];
    let body = null;
    if (m[1]) {
      const params = callText(text, m.index + m[0].length - 1);
      const brace = params ? text.indexOf('{', m.index + m[0].length - 1 + params.length) : -1;
      body = brace >= 0 ? callText(text, brace) : null;
    } else {
      const arrow = text.indexOf('=>', m.index);
      const nl = text.indexOf('\n', m.index);
      if (arrow < 0 || (nl >= 0 && arrow > nl + 200)) continue;
      const rest = text.slice(arrow + 2);
      const k = rest.search(/\S/);
      if (k < 0) continue;
      if (rest[k] === '{') body = callText(text, arrow + 2 + k);
      else { const p = rest.indexOf('('); body = p >= 0 ? rest.slice(0, p) + (callText(text, arrow + 2 + p) || '') : null; }
    }
    // una `function` se puede llamar antes de su declaración (se eleva); una flecha, no
    if (body) defs.push({ name, body, at: m[1] ? -1 : m.index, pos: m.index, scope: scopeOf(bs, m.index) });
  }
  const out = defs.filter((d) => gitCall.test(d.body));
  // los que llaman a un ayudante ya conocido también lo son, hasta que no aparece ninguno más
  for (let nuevo = true; nuevo;) {
    nuevo = false;
    for (const d of defs) {
      if (out.includes(d)) continue;
      const via = out.find((h) => h !== d && new RegExp(`(?<![.\\w$])${escRe(h.name)}\\(`).test(d.body));
      if (via) { out.push({ ...d, via: via.name }); defs[defs.indexOf(d)] = out[out.length - 1]; nuevo = true; }
    }
  }
  return out;
}

// El ayudante que alcanza a una llamada: entre los de su nombre declarados antes y cuyo alcance la contiene, el del
// alcance más chico (uno local, dentro de una prueba, tapa al del archivo, y sólo adentro de esa prueba).
function helperAt(list, name, at) {
  const reach = list.filter((h) => h.name === name && h.at < at && h.scope[0] < at && at < h.scope[1]);
  const best = reach.reduce((b, h) => (!b || h.scope[0] > b.scope[0] || (h.scope[0] === b.scope[0] && h.at > b.at) ? h : b), null);
  // si ninguno alcanza (una expresión regular con comillas confunde al lector de llaves), el último declarado antes:
  // una llamada no se saltea callada
  return best || list.filter((h) => h.name === name && h.pos < at).pop() || null;
}
// el tope y la raíz siguen la cadena: `gitDe` pone `-C` y `gitEn`, el tope
function chain(list, h) {
  const out = [];
  for (let x = h; x && !out.includes(x) && out.length < 8; x = x.via ? helperAt(list, x.via, x.pos) : null) out.push(x);
  return out;
}
const helperHasBuffer = (list, h) => chain(list, h).some((x) => /maxBuffer/.test(x.body));
const helperSetsRoot = (list, h) => chain(list, h).some((x) => /'-C',\s*(RAIZ|ROOT|root|raiz)\b/.test(x.body));

// Las llamadas que listan el árbol entero sin tope de salida, como «archivo:línea». `anyDir`: para el código del arnés,
// que lista el repo donde corre o el que recibe (no la raíz de las pruebas): cualquier carpeta cuenta.
function withoutBuffer(rel, text, { anyDir = false } = {}) {
  const found = [];
  const line = (at) => text.slice(0, at).split('\n').length;
  for (const m of text.matchAll(/\b(spawnSync|execFileSync)\(/g)) {
    const call = callText(text, m.index + m[0].length - 1);
    if (!call) continue;
    const top = topLevel(call.slice(1, -1));
    if (literal(top[0] || '') !== 'git' || !/^\[/.test(top[1] || '')) continue;
    const rest = top.slice(2).join(',');
    if (listsWholeTree(topLevel(top[1].slice(1, -1)), rest, anyDir) && !/maxBuffer/.test(rest)) found.push(`${rel}:${line(m.index)}`);
  }
  const list = helpers(text);
  const names = [...new Set(list.map((h) => h.name))];
  if (!names.length) return found;
  for (const m of text.matchAll(new RegExp(`(?<![.\\w$])(${names.map(escRe).join('|')})\\(`, 'g'))) {
    const helper = helperAt(list, m[1], m.index);
    if (!helper) continue;
    const call = callText(text, m.index + m[0].length - 1);
    if (!call) continue;
    let args = topLevel(call.slice(1, -1));
    if (/^\[/.test(args[0] || '')) args = topLevel(args[0].slice(1, -1));
    else if (args.length > 1 && /^\[/.test(args[1] || '')) args = [args[0], ...topLevel(args[1].slice(1, -1))];
    if (listsWholeTree(args, '', anyDir || helperSetsRoot(list, helper)) && !helperHasBuffer(list, helper)) found.push(`${rel}:${line(m.index)}`);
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

test('LsFilesDelArbol_AlcanceYNombres (A476): el ayudante es el que alcanza a la llamada, con cualquier nombre', () => {
  const casos = {
    // 🔴 el ayudante local de otra prueba, ya cerrada, no alcanza a ésta: vale el del archivo, sin tope
    otraPrueba: "function git(dir, ...a) { return spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' }); }\ntest('a', () => {\n  const git = (...a) => spawnSync('git', ['-C', ROOT, ...a], { encoding: 'utf8', maxBuffer: 1 << 26 });\n  git('status');\n});\ntest('b', () => {\n  const l = git(ROOT, 'ls-files');\n});\n",
    // 🔴 un ayudante con otro nombre
    otroNombre: "function gitDe(dir, args) { return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }); }\nconst l = gitDe(ROOT, ['ls-files']);\n",
    // 🔴 `ls-tree -r` con el árbol en una variable
    arbolEnVariable: "const r = spawnSync('git', ['-C', ROOT, 'ls-tree', '-r', '--name-only', ref], { encoding: 'utf8' });\n",
    // 🔴 un alias de spawnSync y un ayudante que llama a otro: el tope falta en el de adentro
    encadenado: "const spawn = require('child_process').spawnSync;\nconst gitEn = (args) => spawn('git', args, { encoding: 'utf8' });\nconst gitDe = (repo, args) => gitEn(['-C', repo, ...args]);\nconst ls = gitDe(ROOT, ['ls-tree', '-r', '-z', '--name-only', sha]);\n",
    // con `--cached` también va la lista del árbol, aunque pida los sin seguimiento
    conCached: "const r = spawnSync('git', ['-C', ROOT, 'ls-files', '--cached', '--others'], { encoding: 'utf8' });\n",
  };
  for (const [name, text] of Object.entries(casos)) assert.strictEqual(withoutBuffer(name, text).length, 1, `${name}: no lo vio`);
  const sanos = {
    otroNombreConTope: "function gitDe(dir, args) { return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', maxBuffer: 1 << 26 }); }\nconst l = gitDe(ROOT, ['ls-files']);\n",
    arbolYCarpeta: "const r = spawnSync('git', ['-C', ROOT, 'ls-tree', '-r', ref, carpeta], { encoding: 'utf8' });\n",
    encadenadoConTope: "const spawn = require('child_process').spawnSync;\nconst gitEn = (args) => spawn('git', args, { encoding: 'utf8', maxBuffer: 1 << 26 });\nconst gitDe = (repo, args) => gitEn(['-C', repo, ...args]);\nconst ls = gitDe(ROOT, ['ls-tree', '-r', '-z', '--name-only', sha]);\n",
    // lo que no está en el árbol (sin seguimiento, en conflicto) no es la lista entera
    sinSeguimiento: "function git(dir, args) { return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }); }\nconst u = git(ROOT, ['ls-files', '--others', '--exclude-standard']);\nconst c = git(ROOT, ['ls-files', '-u', '-z']);\n",
  };
  for (const [name, text] of Object.entries(sanos)) assert.deepStrictEqual(withoutBuffer(name, text), [], `${name}: lo vio de más`);
});

test('LsFilesDelArbol_ElCodigoTambien (A476): los guiones del arnés que listan el árbol entero pasan maxBuffer', () => {
  // 🔴 batch-scope.js y push-phantom-ref-notice.js listaban el árbol entero sin tope: el árbol armado ya pasa 1 MiB
  const files = execFileSync('git', ['-C', ROOT, 'ls-files', '-z', '--', 'scripts/*.js', 'skills/*/scripts/*.js'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\0').filter(Boolean).filter((f) => !/\/tests\//.test(f));
  assert.ok(files.length > 100, `no encontró los guiones: ${files.length}`);
  const sinTope = files.flatMap((f) => withoutBuffer(f, fs.readFileSync(path.join(ROOT, f), 'utf8'), { anyDir: true }));
  assert.deepStrictEqual(sinTope, []);
});
