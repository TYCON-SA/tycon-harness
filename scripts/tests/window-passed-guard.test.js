'use strict';
/**
 * window-passed-guard.test.js — el ayudante que da la ventana de permiso por pasada en las pruebas
 * (tests/lib/window-passed.js) no lo nombra ningún guion fuera de una carpeta de pruebas, y con la HOME de la cuenta no
 * firma nada: fuera de una prueba, cada firma la da el dueño en la ventana.
 */
// Barre todo el código del repo: el camino corto la elige al tocar cualquiera (una prueba de abajo mira que alcance).
// lane-covers: *.js lane-covers: */*.js lane-covers: */*/*.js lane-covers: */*/*/*.js lane-covers: */*/*/*/*.js
// lane-covers: */*/*/*/*/*.js lane-covers: */*/*/*/*/*/*.js lane-covers: */*/*/*/*/*/*/*.js
// lane-covers: *.cjs lane-covers: */*.cjs lane-covers: */*/*.cjs lane-covers: */*/*/*.cjs lane-covers: */*/*/*/*.cjs
// lane-covers: */*/*/*/*/*.cjs lane-covers: */*/*/*/*/*/*.cjs lane-covers: */*/*/*/*/*/*/*.cjs
// lane-covers: *.mjs lane-covers: */*.mjs lane-covers: */*/*.mjs lane-covers: */*/*/*.mjs lane-covers: */*/*/*/*.mjs
// lane-covers: */*/*/*/*/*.mjs lane-covers: */*/*/*/*/*/*.mjs lane-covers: */*/*/*/*/*/*/*.mjs
// lane-covers: *.sh lane-covers: */*.sh lane-covers: */*/*.sh lane-covers: */*/*/*.sh lane-covers: */*/*/*/*.sh
// lane-covers: */*/*/*/*/*.sh lane-covers: */*/*/*/*/*/*.sh lane-covers: */*/*/*/*/*/*/*.sh
// lane-covers: *.ps1 lane-covers: */*.ps1 lane-covers: */*/*.ps1 lane-covers: */*/*/*.ps1 lane-covers: */*/*/*/*.ps1
// lane-covers: */*/*/*/*/*.ps1 lane-covers: */*/*/*/*/*/*.ps1 lane-covers: */*/*/*/*/*/*/*.ps1
// lane-covers: *.py lane-covers: */*.py lane-covers: */*/*.py lane-covers: */*/*/*.py lane-covers: */*/*/*/*.py
// lane-covers: */*/*/*/*/*.py lane-covers: */*/*/*/*/*/*.py lane-covers: */*/*/*/*/*/*/*.py
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const RAIZ = path.resolve(__dirname, '..', '..');
const AYUDANTE = path.join(__dirname, 'lib', 'window-passed.js');
const CODIGO = /\.(c?js|mjs|sh|ps1|py)$/;
// una carpeta de pruebas en cualquier depth del camino
const DE_PRUEBAS = /(^|\/)(tests?|__tests__)\//;
// la evidencia de las corridas (`.advisors/`): sus guiones de humo y en vivo cargan el ayudante a propósito, para
// ejercer la ventana como una prueba; no corren fuera de su corrida
const EVIDENCIA = /(^|\/)\.advisors\//;
/** Si el barrido mira esta ruta: código que no es de pruebas ni de la evidencia de las corridas. */
const seBarre = (rel) => CODIGO.test(rel) && !DE_PRUEBAS.test(rel) && !EVIDENCIA.test(rel);

function archivosDelRepo() {
  const r = spawnSync('git', ['-C', RAIZ, 'ls-files', '-co', '--exclude-standard'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  assert.strictEqual(r.status, 0, `git ls-files falló: ${r.stderr}`);
  return r.stdout.split('\n').filter(Boolean);
}

test('WindowPassed_SoloLoNombranLasPruebas — ningún guion fuera de una carpeta de pruebas nombra el ayudante', () => {
  const fuera = archivosDelRepo().filter(seBarre);
  assert.ok(fuera.length > 50, `muy pocos guiones para revisar (${fuera.length}): la lista no es la del repo`);
  const lo = fuera.filter((f) => {
    let txt = '';
    try { txt = fs.readFileSync(path.join(RAIZ, f), 'utf8'); } catch (_) { return false; }
    return /window-passed/.test(txt) || /conVentana\s*\(/.test(txt);
  });
  assert.deepStrictEqual(lo, [], `estos guiones nombran el ayudante de pruebas: ${lo.join(', ')}`);
});

test('T4 WindowPassed_EvidenceFolderOutsideOthersStillStop @story-8.268 @ac-3', () => {
  for (const rel of ['.advisors/dod-runtime/x.js', 'scripts/tests/lib/x.js', 'skills/x/__tests__/y.js']) {
    assert.strictEqual(seBarre(rel), false, `${rel}: no se barre`);
  }
  assert.strictEqual(seBarre('scripts/x.js'), true, 'un guion fuera de las pruebas y de la evidencia se barre');
  assert.strictEqual(seBarre('scripts/x.md'), false, 'lo que no es código no se barre');
});

test('WindowPassed_ElAyudanteViveEnPruebas — el ayudante está en una carpeta de pruebas', () => {
  const rel = path.relative(RAIZ, AYUDANTE).split(path.sep).join('/');
  assert.ok(fs.existsSync(AYUDANTE), `no encuentro ${rel}`);
  assert.match(rel, DE_PRUEBAS);
});

test('WindowPassed_ConLaCasaReal_NoFirma — con la HOME de la cuenta, el guion termina sin firmar', () => {
  const guion = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-guard-')), 'firma.js');
  fs.writeFileSync(guion, `const ow = require(${JSON.stringify(path.join(RAIZ, 'scripts', 'lib', 'owner-window.js'))});\n`
    + 'const r = ow.exigir({ firma: \'plan-approval\', argv: [], anotar: () => {} });\nconsole.log(r.via || \'sin-firma\');\n');
  const { conVentana } = require(AYUDANTE);
  const env = conVentana({ ...process.env, HOME: os.userInfo().homedir });
  const r = spawnSync(process.execPath, [guion], { encoding: 'utf8', env });
  assert.strictEqual(r.status, 3, `${r.stdout}${r.stderr}`);
  assert.doesNotMatch(r.stdout, /ventana/);
  assert.match(r.stderr, /sólo con una HOME de prueba/);
});

test('WindowPassed_TyconHomeEnLaCasaReal_NoFirma — con la HOME de prueba y TYCON_HOME dentro de la casa de la cuenta, el guion termina sin firmar', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-home-'));
  const guion = path.join(home, 'firma.js');
  fs.writeFileSync(guion, `const ow = require(${JSON.stringify(path.join(RAIZ, 'scripts', 'lib', 'owner-window.js'))});\n`
    + 'const r = ow.exigir({ firma: \'plan-approval\', argv: [], anotar: () => {} });\nconsole.log(r.via || \'sin-firma\');\n');
  const { conVentana } = require(AYUDANTE);
  // una carpeta que no existe: si el freno fallara, el estado igual caería en la HOME de prueba y no en el de la cuenta
  const tyconHome = path.join(os.userInfo().homedir, '.tycon', `wp-guard-no-existe-${process.pid}`);
  const r = spawnSync(process.execPath, [guion], { encoding: 'utf8', env: conVentana({ ...process.env, HOME: home, TYCON_HOME: tyconHome }) });
  assert.strictEqual(r.status, 3, `${r.stdout}${r.stderr}`);
  assert.doesNotMatch(r.stdout, /ventana/);
  assert.match(r.stderr, /casa de la cuenta/);
  assert.strictEqual(fs.existsSync(tyconHome), false);
});

test('WindowPassed_TocaLaCasaReal — el estado que usaría el guion no puede caer en la casa de la cuenta, ni por un enlace', () => {
  const { tocaLaCasaReal } = require(AYUDANTE);
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-casas-')));
  const real = path.join(base, 'cuenta');
  fs.mkdirSync(path.join(real, '.tycon'), { recursive: true });
  const prueba = path.join(base, 'prueba');
  fs.mkdirSync(prueba);
  const enlace = path.join(base, 'enlace');
  fs.symlinkSync(path.join(real, '.tycon'), enlace);
  const casos = [
    ['la HOME es la de la cuenta', { home: real, env: {} }, true],
    ['TYCON_HOME es la casa propia de la cuenta', { home: prueba, env: { TYCON_HOME: path.join(real, '.tycon') } }, true],
    ['TYCON_HOME adentro de la casa propia de la cuenta', { home: prueba, env: { TYCON_HOME: path.join(real, '.tycon', 'x', 'y') } }, true],
    ['TYCON_HOME es la casa de la cuenta', { home: prueba, env: { TYCON_HOME: real } }, true],
    ['TYCON_HOME por un enlace a la casa propia de la cuenta', { home: prueba, env: { TYCON_HOME: enlace } }, true],
    ['la HOME adentro de la carpeta de Claude Code de la cuenta', { home: path.join(real, '.claude', 'h'), env: {} }, true],
    ['la HOME de prueba sin TYCON_HOME', { home: prueba, env: {} }, false],
    ['la HOME de prueba adentro de la casa de la cuenta (un worktree)', { home: path.join(real, 'SourceCode', 'wt', 'h'), env: {} }, false],
    ['TYCON_HOME relativo no cuenta', { home: prueba, env: { TYCON_HOME: '.tycon' } }, false],
  ];
  for (const [que, o, esperado] of casos) assert.strictEqual(tocaLaCasaReal({ ...o, real }), esperado, que);
});

test('WindowPassed_ConCasaDePrueba_FirmaPorVentana — con una HOME de prueba, la firma queda con via ventana', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-home-'));
  const guion = path.join(home, 'firma.js');
  fs.writeFileSync(guion, `const ow = require(${JSON.stringify(path.join(RAIZ, 'scripts', 'lib', 'owner-window.js'))});\n`
    + 'const filas = [];\nconst r = ow.exigir({ firma: \'plan-approval\', argv: [], propia: \'s1\', anotar: (f) => filas.push(f) });\n'
    + 'console.log(JSON.stringify({ r, filas }));\n');
  const { conVentana } = require(AYUDANTE);
  const r = spawnSync(process.execPath, [guion], { encoding: 'utf8', env: conVentana({ ...process.env, HOME: home }) });
  assert.strictEqual(r.status, 0, r.stderr);
  const { r: res, filas } = JSON.parse(r.stdout);
  assert.deepStrictEqual([res.codigo, res.via, res.destino], [0, 'ventana', 's1']);
  assert.deepStrictEqual([filas[0].name, filas[0].via], ['plan-approval-signed', 'ventana']);
});

// ── la plataforma con que el guion juzga el árbol ────────────────────────────────────────────────────────────────

// Cada referencia de código a `exigir` (scripts/lib/owner-window.js) o a `firmaDelDueno`, que le lleva sus opciones: el
// nombre seguido de lo que lo usa como código (`(`, `.`, `?.`, `,`, `]`…), o escrito entre comillas (`ow['exigir']`)
const NOMBRES = /(?<![\w$])(exigir|firmaDelDueno)(?=\s*(?:[(,:;})|&\]?=]|\.[\w$(]|\/[*/]|$))|['"`](exigir|firmaDelDueno)['"`]/g;
/** `c` con el contenido de cada cadena en blanco, del mismo largo: lo que queda es código, en los mismos lugares. */
function sinCadenas(c) {
  let out = '';
  for (let i = 0; i < c.length; i++) {
    const q = c[i];
    if (q !== '"' && q !== "'" && q !== '`') { out += q; continue; }
    let k = i + 1;
    for (let depth = 0; k < c.length; k++) {
      if (c[k] === '\\') { k++; continue; }
      if (q === '`' && c[k] === '$' && c[k + 1] === '{') { depth++; k++; continue; }
      if (q === '`' && depth && c[k] === '}') { depth--; continue; }
      if (c[k] === q && !depth) break;
    }
    out += q + ' '.repeat(Math.max(0, Math.min(k, c.length) - i - 1)) + (k < c.length ? q : '');
    i = k;
  }
  return out;
}
/**
 * La llamada que abre en `desde` (su `(`) hasta su cierre, sin contar los paréntesis de las cadenas: `{ crudo, codigo }`,
 * el texto tal cual y el mismo sin cadenas. null si no cierra antes del tope: una comilla suelta (de una expresión
 * regular, de un comentario) puede abrir una «cadena» que se trague el resto, y eso no se da por visto.
 */
function textoDeLaLlamada(txt, desde) {
  const crudo = txt.slice(desde, desde + 4000);
  const c = sinCadenas(crudo);
  let depth = 0;
  for (let i = 0; i < c.length; i++) {
    if (c[i] === '(') depth++;
    else if (c[i] === ')' && --depth === 0) return { crudo: crudo.slice(0, i + 1), codigo: c.slice(0, i + 1) };
  }
  return null;
}
/** Si `a` es un solo objeto `{ … }` balanceado, de punta a punta. */
function unSoloObjeto(a) {
  if (!a || a[0] !== '{') return false;
  let depth = 0;
  for (let i = 0; i < a.length; i++) {
    if ('([{'.includes(a[i])) depth++;
    if (')]}'.includes(a[i]) && --depth === 0) return i === a.length - 1;
  }
  return false;
}
/** Los argumentos de una llamada sin cadenas (`(a, { b, c }, d)`), partidos por las comas de su depth. */
function argumentos(c) {
  const out = [''];
  let depth = 0;
  for (const ch of c.slice(1, -1)) {
    if ('([{'.includes(ch)) depth++;
    if (')]}'.includes(ch)) depth--;
    if (ch === ',' && depth === 0) out.push(''); else out[out.length - 1] += ch;
  }
  return out.map((a) => a.trim()).filter(Boolean);
}
/**
 * Las referencias de `txt`, sin las definiciones ni los renglones de comentario. `forma`: `plataforma` si la llamada nombra
 * una; `literal` si es una llamada que arma sus opciones a la vista (`exigir({ … })`, `firmaDelDueno(a, b)` o con un
 * tercer argumento `{ … }`, sin `...` ni claves calculadas); `otra` para todo lo demás (un alias, un parámetro, un spread,
 * una variable, `.call`, `?.`).
 */
function referencias(txt) {
  const out = [];
  let base = 0;
  for (const [n, r] of txt.split('\n').entries()) {
    // un comentario entre `/*` y `*/` en el renglón queda en blanco, del mismo largo: lo que sigue es código
    const sinBloques = r.replace(/\/\*.*?\*\//g, (x) => ' '.repeat(x.length));
    const codigo = /^\s*(\/\/|\*|#)/.test(sinBloques) ? '' : sinBloques;
    for (const m of codigo.matchAll(NOMBRES)) {
      const nombre = m[1] || m[2];
      const abs = base + m.index;
      if (m[1] && /function\s+$/.test(txt.slice(Math.max(0, abs - 12), abs))) continue;
      const abre = m[1] ? /^\s*\(/.exec(txt.slice(abs + nombre.length)) : null;
      let forma = 'otra';
      if (abre) {
        const t = textoDeLaLlamada(txt, abs + nombre.length + abre[0].length - 1);
        const args = t ? argumentos(t.codigo) : [];
        const opciones = nombre === 'exigir' ? args.length === 1 && args[0] : args.length <= 2 ? '{}' : args.length === 3 && args[2];
        // la plataforma se busca en el texto tal cual: escrita entre comillas (`'plataforma': p`) también cuenta
        if (/plataforma|platform/i.test(t ? t.crudo : txt.slice(abs, abs + 4000))) forma = 'plataforma';
        else if (t && unSoloObjeto(opciones) && !/\.\.\.|__proto__/.test(t.codigo) && !/[{,]\s*\[/.test(opciones)) forma = 'literal';
      }
      out.push({ renglon: n + 1, forma, texto: r.trim().replace(/\s+/g, ' ').slice(0, 160) });
    }
    base += r.length + 1;
  }
  return out;
}
// FIN-DEL-BARRIDO
// Lo que hoy llega a `exigir` sin ser una llamada a la vista, renglón por renglón: el export, los parámetros e
// importaciones, los pasamanos (`exigir: (o) => ow.exigir(o)`, `(exigir || ow.exigir)(…)`), las opciones de
// `firmaDelDueno` (`...opciones`), el `argv` del guion en un arreglo y la otra `firmaDelDueno` del freno de las pruebas
// rojas, que no llama a `exigir`. Uno nuevo, o uno que cambia aunque sea una letra, se mira acá: por un alias, un spread
// o una variable podría llegar otra plataforma
// stable-data: los renglones de abajo son texto copiado de otros archivos; esta prueba no lee el reloj ni crea commits
const OTRAS_REFERENCIAS = {
  'scripts/lib/delegated-signing.js': [
    "const r = require('./owner-window.js').exigir({ firma: 'designation-confirm', argv: [__filename, ...argv], resumen: `la sesión ${d.sesion} es la «${d.rol}» de e",
  ],
  'skills/tycon-pipeline/scripts/lib/adversarial-skip.js': [
    'function firmarSalteo({ story: dada, motivo, argv = [], sesion = null, casa, userInfo, ahora = Date.now(), maquina, exigir, aprobar } = {}) {',
  ],
  'skills/tycon-pipeline/scripts/lib/atdd-skip.js': [
    'function firmar({ story, motivo, argv = [], sesion = null, casa, userInfo, ahora = Date.now(), exigir, aprobar } = {}) {',
  ],
  'skills/tycon-pipeline/scripts/lib/marker-checks.js': [
    'firmaDelDueno, fs, markerStoryIsUi, motivoDe, nn, nowIso, opcion, os, path,',
  ],
  'skills/tycon-pipeline/scripts/lib/marker-complete-step.js': [
    'estado, firmaDelDueno, formasDeFirmarArchivo, fs, hermanosDeLaCorrida, PREVIO,',
  ],
  'skills/tycon-pipeline/scripts/lib/marker-sessions.js': [
    'cerrarEjecucion, conRutas, estado, firmaDelDueno, frenarSiIlegible,',
  ],
  'skills/tycon-pipeline/scripts/lib/marker-shared.js': [
    'const r = ow.exigir({ firma, argv: process.argv.slice(1), resumen, propia: PROPIA, anotar: anotarFirma, ...opciones });',
    'planVisto, anotarAprobacion, quienDeLasOpciones, CONTROLES_DEL_PASO, ORDER_REQUIRES_OLD, firmaDelDueno,',
  ],
  'skills/tycon-pipeline/scripts/lib/marker-signatures.js': [
    'delegatedSigning, esFecha, estado, fechaLocal, firmaDelDueno, fs,',
    'exigir: (o) => ow.exigir(o),',
    'exigir: (o) => ow.exigir(o),',
    'exigir: (o) => ow.exigir(o),',
    'exigir: (o) => ow.exigir(o),',
  ],
  'skills/tycon-pipeline/scripts/lib/marker-steps.js': [
    'firmaDelDueno, formasDeFirmarArchivo, fs, huellaDelPlan, nn, nowIso, os,',
  ],
  'skills/tycon-pipeline/scripts/on-red-test-edit.js': [
    'const f = firmaDelDueno(event, sessionId, archivo, opts.casa);',
  ],
  'skills/tycon-pipeline/scripts/owner-key.js': [
    "const r = (exigir || ow.exigir)({ firma: FIRMA, argv: process.argv.slice(1), resumen: p.valor ? resumenDe(p.valor) : '', propia, antes });",
    "const r = (exigir || ow.exigir)({ firma: FIRMA, argv: process.argv.slice(1), resumen: p.valor ? resumenDe(p.valor) : '', propia, antes });",
    'function on(argv, { home = os.homedir(), exigir, propia, aviso = avisar } = {}) {',
  ],
};

test('WindowPassed_FueraDeLasPruebas_LaPlataformaEsLaDeLaMaquina — ningún guion le da a `exigir` otra plataforma que la de la máquina', () => {
  // `exigir` juzga el árbol con la plataforma que le pasan; sin ella, con la de la máquina. Fuera de las pruebas nadie se
  // la pasa: ni escrita, ni por un alias, un spread o una variable, que quedan en una lista cerrada
  const conPlataforma = [];
  const otras = {};
  let literales = 0;
  for (const f of archivosDelRepo().filter(seBarre)) {
    let txt = '';
    try { txt = fs.readFileSync(path.join(RAIZ, f), 'utf8'); } catch (_) { continue; }
    for (const x of referencias(txt)) {
      if (x.forma === 'plataforma') conPlataforma.push(`${f}:${x.renglon}: ${x.texto}`);
      else if (x.forma === 'otra') (otras[f] = otras[f] || []).push(x.texto);
      else literales++;
    }
  }
  assert.ok(literales >= 20, `muy pocas llamadas a la vista (${literales}): el barrido no las encuentra`);
  assert.deepStrictEqual(conPlataforma, [], `estas llamadas le pasan una plataforma a exigir:\n${conPlataforma.join('\n')}`);
  // el export de owner-window.js cambia con cada función nueva del archivo: de él alcanza con que `exigir` salga con su
  // nombre, sin alias ni otro valor
  const OW = 'scripts/lib/owner-window.js';
  const exportDeOW = fs.readFileSync(path.join(RAIZ, OW), 'utf8').split('\n').find((l) => l.startsWith('module.exports = {'));
  assert.ok(exportDeOW, `${OW}: no encontré su module.exports`);
  assert.match(exportDeOW, /[{,]\s*exigir\s*[,}]/, `${OW}: exigir tiene que salir en el export con su nombre, sin alias`);
  if (otras[OW]) {
    otras[OW] = otras[OW].filter((t) => !t.startsWith('module.exports = {'));
    if (!otras[OW].length) delete otras[OW];
  }
  for (const l of Object.values(otras)) l.sort();
  assert.deepStrictEqual(otras, OTRAS_REFERENCIAS, 'cambió lo que llega a exigir sin estar a la vista; miralo y, si no trae otra plataforma, '
    + `anotalo en OTRAS_REFERENCIAS:\n${JSON.stringify(otras, null, 2)}`);
});

test('WindowPassed_ElBarridoVeLasFormasEscondidas — un alias, un spread, una variable o un paréntesis en una cadena no esconden la plataforma', () => {
  const formas = (txt) => referencias(txt).map((x) => x.forma);
  assert.deepStrictEqual(formas("const r = ow.exigir({ firma: 'x', argv, plataforma: 'win32' });"), ['plataforma']);
  assert.deepStrictEqual(formas("const r = ow.exigir({ firma: 'x', resumen: ')', plataforma: 'win32' });"), ['plataforma']);
  assert.deepStrictEqual(formas("const r = ow.exigir({ firma: 'x', argv });"), ['literal']);
  assert.deepStrictEqual(formas("const r = firmaDelDueno('x', `y ${z}`, { antes });"), ['literal']);
  // la plataforma entre comillas, o después de una comilla suelta que abre una «cadena» sin cerrar, también se ve
  for (const conComillas of ["ow.exigir({ firma, 'plataforma': p });", 'ow.exigir({ firma, "plataforma": p });',
    "firmaDelDueno('x', 'y', { 'plataforma': p });", "ow.exigir({ firma, resumen: x.replace(/\"/g, ''), plataforma: p });",
    "ow.exigir({ firma, // el pedido d'otro\n  plataforma: p });"]) {
    assert.deepStrictEqual(formas(conComillas), ['plataforma'], conComillas);
  }
  // una coma dentro de una cadena no es la de otro argumento
  assert.deepStrictEqual(formas("const f = firmaDelDueno('x', `a ${b.join(', ')}`);"), ['literal']);
  assert.deepStrictEqual(formas("const r = ow.exigir({ firma, resumen: `${a.join(', ')}` });"), ['literal']);
  for (const escondida of ['const e = ow.exigir;', 'const r = (exigir || ow.exigir)({ firma });', "const r = ow.exigir({ firma: 'x', ...o });",
    'const r = ow.exigir(o);', 'const r = firmaDelDueno(f, r, opciones);', "const r = ow['exigir']({ firma });", 'ow.exigir.call(null, o);',
    'ow.exigir?.({ firma });', 'x = [ow.exigir];', "const k = 'exigir'; ow[k](o);", 'ow.exigir /* x */ (o);', '/* c */ ow.exigir(o);',
    'ow.exigir({ firma, [clave]: p });', 'ow.exigir(Object.assign(o, x));', 'node -e "require(x).exigir(o)"', 'ow.exigir({ firma } && o);',
    'ow.exigir({ firma, __proto__: o });', 'const e = ow.exigir && otra;']) {
    assert.ok(formas(escondida).includes('otra'), `${escondida}: no se cuenta`);
  }
  assert.deepStrictEqual(formas('// ow.exigir({ plataforma })\n/** nada que exigir. */\n# exigir(o)\nfunction exigir(o) {}'), [], 'un comentario o la definición no cuentan');
  assert.deepStrictEqual(formas("decir('la revisión la va a exigir. Pedila')"), [], 'la palabra en un texto no es código');
});

test('WindowPassed_SoloLeeSusVariables — el ayudante no lee otras variables que las suyas: la plataforma viene sólo en el árbol de la prueba', () => {
  const txt = fs.readFileSync(AYUDANTE, 'utf8');
  const leidas = [...new Set([...txt.matchAll(/process\.env\.([A-Z_]+)/g)].map((m) => m[1]))].sort();
  assert.deepStrictEqual(leidas, ['CLAUDE_CODE_SESSION_ID', 'WINDOW_PASSED_DELEGATED_BY', 'WINDOW_PASSED_SESSION_OUT', 'WINDOW_PASSED_TREE', 'WINDOW_PASSED_VIA']);
  assert.match(txt, /deLaPrueba\.plataforma/);
});

test('WindowPassed_ConArbol_PasaLaPlataformaDeLaPrueba — el guion juzga el árbol con la plataforma que dice la prueba; sin ella, con la de la máquina', () => {
  const { conVentana, arbolDelGuion } = require(AYUDANTE);
  const { shellPath } = require(path.join(__dirname, 'lib', 'shell-path.js'));
  // el guion dentro del texto del comando: en Windows, con `/`
  const MARKER = shellPath(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'marker.js'));
  const cmd = `node ${MARKER} complete-step approve-plan --for-session ses-a --approved "el plan de 5 pasos"`;
  const argv = [MARKER, 'complete-step', 'approve-plan', '--for-session', 'ses-a', '--approved', 'el plan de 5 pasos'];
  const AHORA = Date.parse('2026-10-27T13:00:00Z');
  const req = (p) => `require(${JSON.stringify(p)})`;
  // el freno arma el pedido con el árbol de Mac y sus reglas; el guion lo verifica con lo que le da el ayudante
  const guion = [
    `const ow = ${req(path.join(RAIZ, 'scripts', 'lib', 'owner-window.js'))};`,
    `const { arbolDelFreno } = ${req(AYUDANTE)};`,
    `const { APPROVERS } = ${req(path.join(RAIZ, 'scripts', 'lib', 'approver.js'))};`,
    `const cmd = ${JSON.stringify(cmd)};`,
    "const d = ow.decidir({ evento: { session_id: 'ses-a', tool_use_id: 'toolu_01', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: cmd }, permission_mode: 'default' },",
    `  escapes: [], arbol: arbolDelFreno(), plataforma: 'darwin', pid: 201, casa: require('os').homedir(), ahora: ${AHORA}, delegacion: () => ({ ok: false, motivo: 'sin delegación' }),`,
    '  tramite: () => ({ ok: false, motivo: null }), clasificar: () => null, comprobar: () => null, aprobador: () => APPROVERS.maintainers });',
    `const e = ow.exigir({ firma: 'plan-approval', argv: ${JSON.stringify(argv)}, propia: 'ses-a' });`,
    'console.log(JSON.stringify({ decision: d.decision, codigo: e.codigo, via: e.via, motivo: e.motivo }));',
  ].join('\n');
  const firmar = (plataforma) => {
    const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-plataforma-')));
    try {
      const archivo = path.join(home, 'firma.js');
      fs.writeFileSync(archivo, guion);
      const arbol = { arbol: arbolDelGuion(home, cmd, 'darwin'), pid: 301, ahora: AHORA + 60000, ...(plataforma ? { plataforma } : {}) };
      const env = { ...process.env, HOME: home, USERPROFILE: home };
      for (const k of ['TYCON_HOME', 'NODE_OPTIONS', 'CLAUDE_CODE_SESSION_ID']) delete env[k];
      const r = spawnSync(process.execPath, [archivo], { encoding: 'utf8', env: conVentana(env, { arbol }) });
      assert.strictEqual(r.status, 0, `${r.stdout}${r.stderr}`);
      const res = JSON.parse(r.stdout.trim().split('\n').pop());
      assert.strictEqual(res.decision, 'ask', JSON.stringify(res));
      return res;
    } finally { fs.rmSync(home, { recursive: true, force: true }); }
  };
  // con la plataforma del árbol, firma en cualquier máquina
  const mac = firmar('darwin');
  assert.deepStrictEqual([mac.codigo, mac.via], [0, 'ventana'], mac.motivo);
  // el mismo árbol de Mac juzgado con las reglas de Windows no pasa: la plataforma llegó a la verificación
  assert.notStrictEqual(firmar('win32').codigo, 0, 'un árbol de Mac no tiene la forma de la consola de Windows');
  // sin la plataforma, la de la máquina: lo que corre fuera de las pruebas no cambia
  const sin = firmar(null);
  assert.strictEqual(sin.codigo === 0, process.platform !== 'win32', sin.motivo);
});

test('WindowPassed_LaneCoversAlcanza — los renglones «lane-covers:» de esta suite cubren cada guion que barre', () => {
  const { laneCovers } = require(path.join(RAIZ, 'scripts', 'tools', 'test-changed.js'));
  const cubre = laneCovers(fs.readFileSync(__filename, 'utf8'));
  const sinCubrir = archivosDelRepo().filter(seBarre).filter((f) => !cubre.some((re) => re.test(f)));
  assert.deepStrictEqual(sinCubrir, [], `sumá un renglón «lane-covers:» para: ${sinCubrir.join(', ')}`);
});
