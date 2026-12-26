'use strict';

/**
 * legacy-names.test.js — la biblioteca que muda la carpeta del arnés de lugar, y lo que viaja con el freno de producción.
 *
 * Lo que no se puede perder:
 *   · Todo `require` de un archivo que se copia a /opt con el freno de producción está en la lista de lo que se copia (T25),
 *     y el que falta a propósito se carga dentro de un try con respaldo (T25c).
 *   · Cada pieza que alguien le pide a scripts/lib/legacy-names.js existe: la que falta recién se nota cuando ese guion
 *     corre, y varios corren solos (T1).
 *   · Un instalador de scripts/setup/ que no encuentra scripts/hooks/ lo dice en vez de cortarse mudo (T10).
 *
 * La mudanza misma se mide en harness-reroot.test.js y harness-relocate.test.js.
 *
 * Correr: node --test scripts/tests/legacy-names.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { casaDePrueba } = require('../lib/lab-home.js');

const RAIZ = path.resolve(__dirname, '..', '..');
const LIB = path.join(RAIZ, 'scripts', 'lib', 'legacy-names.js');

/** Un texto escrito tal cual dentro de una expresión regular: todo carácter especial, la barra invertida incluida. */
function escRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ── T1 · lo que se le pide a la biblioteca existe ───────────────────────────────────────────────────────────────
/**
 * Las piezas que un texto le pide a la biblioteca: `alias.pieza`, `require(…).pieza` y `const { a, b } = require(…)`. Una
 * pieza por la que el archivo pregunta antes (`typeof alias.pieza`) no cuenta: tiene su respaldo.
 */
function piezasPedidas(text) {
  const carga = `require\\([^\\n]*?legacy-names(?:\\.js)?['"]\\s*\\)+`;
  const out = new Set();
  for (const m of text.matchAll(new RegExp(`${carga}\\s*\\.([A-Za-z_$][\\w$]*)`, 'g'))) out.add(m[1]);
  for (const m of text.matchAll(new RegExp(`(?:const|let|var)\\s*\\{([^}]*)\\}\\s*=\\s*${carga}`, 'g'))) {
    for (const p of m[1].split(',')) { const n = p.split(':')[0].trim(); if (n) out.add(n); }
  }
  for (const m of text.matchAll(new RegExp(`(?<![\\w$.])([A-Za-z_$][\\w$]*)\\s*=(?![=>])[^\\n]*?${carga}(?!\\s*\\.)`, 'g'))) {
    for (const x of text.matchAll(new RegExp(`(?<![\\w$.])${escRe(m[1])}\\.([A-Za-z_$][\\w$]*)`, 'g'))) {
      if (!new RegExp(`typeof\\s+${escRe(m[1])}\\.${escRe(x[1])}\\b`).test(text)) out.add(x[1]);
    }
  }
  return out;
}

test('T1 LegacyNames_EveryRequestedPieceExists — nadie le pide a la biblioteca una pieza que no tiene', () => {
  // cada forma de pedir, y la pregunta previa, sobre textos de juguete
  assert.deepStrictEqual([...piezasPedidas("require('./legacy-names.js').uno(1);")], ['uno']);
  assert.deepStrictEqual([...piezasPedidas("const { dos, tres: t } = require('../lib/legacy-names.js');")], ['dos', 'tres']);
  assert.deepStrictEqual([...piezasPedidas("const L = require(path.join(__dirname, 'legacy-names.js'));\nL.cuatro();\notro.cinco();")], ['cuatro']);
  assert.deepStrictEqual([...piezasPedidas("let lib;\ntry { lib = require(path.join(tree, 'legacy-names.js')); } catch (e) { throw e; }\nlib.siete();")], ['siete']);
  assert.deepStrictEqual([...piezasPedidas("const L = require('./legacy-names.js');\nif (typeof L.seis === 'function') L.seis();")], []);
  const tiene = new Set(Object.keys(require(LIB)));
  const faltan = [];
  let conPedidos = 0;
  const mirar = (rel) => {
    for (const d of fs.readdirSync(path.join(RAIZ, rel), { withFileTypes: true })) {
      const r = `${rel}/${d.name}`;
      if (d.isDirectory()) { if (!/^(node_modules|tests|fixtures)$/.test(d.name)) mirar(r); continue; }
      if (!/\.c?js$/.test(d.name) || r === 'scripts/lib/legacy-names.js') continue;
      const text = fs.readFileSync(path.join(RAIZ, r), 'utf8');
      if (!text.includes('legacy-names')) continue;
      const pide = piezasPedidas(text);
      if (pide.size) conPedidos += 1;
      for (const p of pide) if (!tiene.has(p)) faltan.push(`${r}: ${p}`);
    }
  };
  for (const c of ['scripts', 'skills', 'integrations', 'packs', 'build']) if (fs.existsSync(path.join(RAIZ, c))) mirar(c);
  // canonical-path.js y upload-runs.js; la mudanza (relocate.js) pregunta antes de usar cada una
  assert.ok(conPedidos >= 2, `encontré ${conPedidos} archivo(s) que le piden algo: la prueba no estaría midiendo nada`);
  assert.deepStrictEqual(faltan, [], `piezas que ya no están en scripts/lib/legacy-names.js: ${faltan.join(' · ')}`);
});

// ── T25 · todo require de lo que se copia a /opt está en lo que se copia ────────────────────────────────────────
// Las cargas que una pieza hace dentro de un try con respaldo: en /opt el archivo no está, la carga falla y la pieza
// sigue con su respaldo. Su `require` no cuenta para T25; que cada una siga dentro de su try, y que el catch no tire,
// lo mide T25c. `./signatures.js` es el catálogo de firmas: sin él, guard-record.js anota el nombre del salteo sólo si
// está en su lista fija, y el freno de producción no le pasa ninguno.
const OPCIONALES_EN_OPT = Object.freeze({ 'scripts/lib/guard-record.js': ['./signatures.js'] });
/**
 * El try que encierra la posición `i` de un texto, por llaves: el `try {` más cercano cuyo bloque sigue abierto en `i`,
 * cerrado por un `} catch`. Devuelve el cuerpo del catch, o null si `i` no está dentro de un try con catch. Por texto:
 * una llave dentro de un string la confunde, y ante la duda da null (la prueba da rojo, no verde).
 */
function tryDe(text, i) {
  for (let t = text.lastIndexOf('try {', i); t >= 0; t = text.lastIndexOf('try {', t - 1)) {
    let depth = 0; let k = text.indexOf('{', t);
    for (; k < i; k++) { if (text[k] === '{') depth++; else if (text[k] === '}') depth--; if (depth === 0) break; }
    if (k < i) continue;   // ese try se cerró antes de la carga
    if (/\bfunction\b|=>/.test(text.slice(t, i))) return null;   // una función en el medio: la carga corre fuera del try
    for (; k < text.length && depth > 0; k++) { if (text[k] === '{') depth++; else if (text[k] === '}') depth--; }
    const m = /^\s*catch\s*(\([^)]*\))?\s*\{/.exec(text.slice(k));
    if (!m) return null;
    const abre = k + m[0].length - 1; let d = 0; let j = abre;
    for (; j < text.length; j++) { if (text[j] === '{') d++; else if (text[j] === '}') { d--; if (d === 0) break; } }
    return { catchBody: text.slice(abre + 1, j) };
  }
  return null;
}
/** Los renglones de un archivo que cargan `req` con un require literal. */
function cargasDe(text, req) {
  const esc = escRe(req);
  return [...text.matchAll(new RegExp(`require\\(\\s*(['"])${esc}\\1\\s*\\)`, 'g'))].map((m) => m.index);
}

test('T25 ProdGuard_ArchivosRequireClosure', () => {
  const sh = fs.readFileSync(path.join(RAIZ, 'scripts', 'production', 'install-guard.sh'), 'utf8');
  const m = /\nARCHIVOS=\(\n([\s\S]*?)\n\)/.exec(sh);
  assert.ok(m, 'encuentro la lista ARCHIVOS');
  const files = m[1].split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  // la copia propia del freno: scripts/production/guard-libs/ ocupa en /opt el lugar de scripts/lib/ y
  // scripts/setup/ (lib/, setup/harness/), así que los require relativos se resuelven como si estuviera ahí
  const enOpt = (rel) => rel.replace(/^scripts\/production\/guard-libs\//, 'scripts/');
  const set = new Set(files.map(enOpt));
  // el nombre anterior de la biblioteca de constancias: el instalador deja en /opt la biblioteca misma con ese nombre
  // (el freno instalado lo carga así), fuera de ARCHIVOS porque en el repo es un reemplazo
  const r = /\nNOMBRE_VIEJO_CONSTANCIA=(\S+)/.exec(sh);
  if (r) {
    set.add(`scripts/${r[1]}`);
    assert.match(sh, /\ninstalar scripts\/lib\/guard-record\.js\s+"\$DESTINO\/\$NOMBRE_VIEJO_CONSTANCIA"/, 'se instala la biblioteca con el nombre de antes');
  }
  const missing = [];
  for (const rel of files) {
    const abs = path.join(RAIZ, rel);
    const text = fs.readFileSync(abs, 'utf8');
    if (!/\.js$/.test(rel) && !/^#!.*\bnode\b/.test(text)) continue;
    const reqs = [];
    const opcionales = OPCIONALES_EN_OPT[rel] || [];
    for (const r of text.matchAll(/require\(\s*(['"])(\.{1,2}\/[^'"]+)\1\s*\)/g)) if (!opcionales.includes(r[2])) reqs.push(path.join(path.dirname(enOpt(rel)), r[2]));
    for (const r of text.matchAll(/require\(\s*path\.join\(\s*__dirname\s*,([^)]*)\)\s*\)/g)) {
      const parts = [...r[1].matchAll(/(['"])([^'"]+)\1/g)].map((x) => x[2]);
      if (parts.length === r[1].split(',').filter((x) => x.trim()).length) reqs.push(path.join(path.dirname(enOpt(rel)), ...parts));
    }
    for (const q of reqs) {
      const n = path.normalize(q).replace(/\\/g, '/');
      // un require que ya trae su extensión no gana otra: «no existe en el repo» no es «le falta el .js»
      const withExt = /\.js$/.test(n) || fs.existsSync(path.join(RAIZ, n)) ? n : `${n}.js`;
      if (!set.has(withExt)) missing.push(`${rel} → ${withExt}`);
    }
  }
  assert.deepStrictEqual(missing, [], `lo que se copia a /opt requiere archivos que no se copian: ${missing.join(' · ')}`);
  // y cada módulo de la lista tiene su paso de copia: estar en ARCHIVOS sólo lo trae de lo publicado, no lo instala (las
  // plantillas y los datos del instalador se usan de otra forma)
  const sinPaso = files.filter((rel) => /\.js$/.test(rel)).filter((rel) => !new RegExp(`\\ninstalar ${escRe(rel)}\\s`).test(sh));
  assert.deepStrictEqual(sinPaso, [], `archivos de ARCHIVOS sin su línea «instalar»: ${sinPaso.join(' · ')}`);
});

// ── T25c · lo que T25 deja afuera por opcional, se carga dentro de un try con respaldo ───────────────────────────────
// Cada carga de OPCIONALES_EN_OPT está entre un `try {` y su `catch`, sin otra función en el medio, y el catch no tira:
// en /opt el archivo no está y la pieza tiene que seguir. Sin esta prueba, la lista dejaría pasar una carga suelta.
test('T25c ProdGuard_OpcionalesDentroDeSuTry', () => {
  const sh = fs.readFileSync(path.join(RAIZ, 'scripts', 'production', 'install-guard.sh'), 'utf8');
  const files = /\nARCHIVOS=\(\n([\s\S]*?)\n\)/.exec(sh)[1].split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  for (const [rel, opcionales] of Object.entries(OPCIONALES_EN_OPT)) {
    assert.ok(files.includes(rel), `${rel} está en OPCIONALES_EN_OPT pero no viaja a /opt: sacalo de la lista`);
    const text = fs.readFileSync(path.join(RAIZ, rel), 'utf8');
    for (const req of opcionales) {
      assert.ok(!files.some((f) => f.endsWith(req.replace(/^\.\//, '/'))), `${req} ya viaja a /opt: sacalo de OPCIONALES_EN_OPT`);
      const cargas = cargasDe(text, req);
      assert.ok(cargas.length > 0, `${rel} ya no carga ${req}: sacalo de OPCIONALES_EN_OPT`);
      for (const i of cargas) {
        const t = tryDe(text, i);
        assert.ok(t, `${rel}: la carga de ${req} no está dentro de un try con su catch`);
        assert.ok(!/\bthrow\b/.test(t.catchBody), `${rel}: el catch de ${req} tira: en /opt la pieza se cortaría`);
      }
    }
  }
});

// ── T10 · un instalador de scripts/setup/ que no encuentra scripts/hooks/ lo dice ───────────────────────────────
// Bajo `set -e`, un `cd` relativo que falla dentro de la asignación mataría el guion mudo, antes de su propio mensaje.
test('T10 R1_SetupScripts_MissingHooksDirSaysSo', () => {
  const casa = casaDePrueba('r1-hooks'); const lab = casa.home;
  try {
    const setup = path.join(lab, 'scripts', 'setup');
    const mining = path.join(setup, 'install-instinct-mining.sh');
    fs.mkdirSync(setup, { recursive: true });
    fs.copyFileSync(path.join(RAIZ, 'scripts', 'setup', 'install-instinct-mining.sh'), mining);
    const r = spawnSync('bash', [mining, '--check'], {
      encoding: 'utf8', timeout: 60000,
      env: { ...casa.env, TYCON_SETTINGS_PATH: path.join(lab, 'settings.json') } });
    assert.notStrictEqual(r.status, 0, 'sin scripts/hooks/ no sigue');
    assert.match(r.stderr, /scripts\/hooks/, `dice qué falta (stderr: «${r.stderr}»)`);
    const cg = fs.readFileSync(path.join(RAIZ, 'scripts', 'setup', 'install-codegraph.sh'), 'utf8');
    assert.match(cg, /HOOK_SCRIPT="\$\(cd "\$SCRIPT_DIR\/\.\.\/hooks" 2>\/dev\/null && pwd\)\/codegraph-session-hook\.sh" \|\| HOOK_SCRIPT=""/,
      'install-codegraph.sh: si scripts/hooks/ no resuelve, cae a su aviso «no encuentro» en vez de morir mudo');
  } finally { casa.limpiar(); }
});

// ── T11 · un comando mal escrito sale 2 y dice qué le falta, sin tocar nada ─────────────────────────────────────
test('T11 Cli_UsageErrors_Exit2AndSayWhat', () => {
  const casa = casaDePrueba('legacy-names-uso');
  try {
    const antes = fs.readdirSync(casa.home);
    for (const [args, dice] of [
      [['--no-such-option'], /opción desconocida: --no-such-option/],
      [['--migrate-machine', '--home'], /--home necesita un valor/],
      [['--reroot', '/lab/a', '/lab/b'], /van con --migrate-machine/],
      [['--migrate-machine'], /falta qué hacer/],
    ]) {
      const r = spawnSync(process.execPath, [LIB, ...args], { encoding: 'utf8', timeout: 60000, env: casa.env });
      assert.strictEqual(r.status, 2, `${args.join(' ')}: salió ${r.status} (${r.stderr})`);
      assert.match(r.stderr, dice, args.join(' '));
      assert.strictEqual(r.stdout, '', args.join(' '));
    }
    assert.deepStrictEqual(fs.readdirSync(casa.home), antes, 'no escribió nada en la casa');
  } finally { casa.limpiar(); }
});
