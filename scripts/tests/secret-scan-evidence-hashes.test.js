'use strict';
/**
 * secret-scan-evidence-hashes.test.js — gitleaks no toma por claves las huellas de la evidencia del arnés, y sigue frenando
 * todo lo demás.
 *
 * La evidencia (.advisors/) guarda la huella git de cada archivo con su ruta como clave; la regla generic-api-key de
 * gitleaks la tomaba por clave cuando la ruta decía «api» o «credentials», y frenaba pedidos de producto. La excepción
 * vive en scripts/ci/secret-scan/evidence-hashes.toml y las plantillas de pipelines la copian tal cual.
 *
 * Sin red ni docker: la prueba lee la excepción del archivo (sus rutas y su expresión) y la ejercita contra la expresión de
 * generic-api-key de gitleaks v8.30.1 (la versión fija de las plantillas), con el motor de expresiones de Node: las
 * formas que usan las dos (clases, cuantificadores, `(?-i:…)`) se leen igual en RE2 y en JavaScript.
 *
 * El paso de secretos del repo de historias también mira la memoria comprimida de engram (.engram/chunks/*.gz), que
 * gitleaks saltea por binaria. Esa parte corre el paso entero, sacado de cada plantilla, en un repo de juguete y con un
 * `docker` de mentira que imita lo medido de gitleaks v8.30.1. Con REAL_SCANNER=1 corre los mismos casos con la
 * imagen de verdad (pide docker).
 * Correr: node --test scripts/tests/secret-scan-evidence-hashes.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { execFile } = require('child_process');
const { sinGitDelPadre } = require('../lib/clean-git-env.js');

const ROOT = path.join(__dirname, '..', '..');
const CANON = fs.readFileSync(path.join(ROOT, 'scripts', 'ci', 'secret-scan', 'evidence-hashes.toml'), 'utf8');
const BLOQUE = CANON.slice(CANON.indexOf('\n[[allowlists]]\n') + 1).trimEnd();
const literales = (clave) => {
  const m = BLOQUE.match(new RegExp(`^${clave} = \\[(.*)\\]$`, 'm'));
  return m ? [...m[1].matchAll(/'''(.*?)'''/g)].map((x) => x[1]) : [];
};
const RUTAS = literales('paths').map((r) => new RegExp(r));
const EXPRESIONES = literales('regexes').map((r) => new RegExp(r));

// generic-api-key de gitleaks v8.30.1 (cmd/generate/config/rules/generic.go, armada por GenerateSemiGenericRegex). Allá
// es toda sin mayúsculas salvo «api», con `(?i)` y `(?-i:…)`; Node 22 (el piso del arnés) no lee banderas por tramo, así
// que cada letra de lo que no distingue mayúsculas va como su clase: `[aA]`.
const sinMayusculas = (t) => t.replace(/[a-z]/g, (c) => `[${c}${c.toUpperCase()}]`);
const PALABRAS = ['access', 'auth', 'credential', 'creds', 'key', 'passw(?:or)?d', 'secret', 'token'].map(sinMayusculas);
const GENERIC = new RegExp(`[\\w.-]{0,50}?(?:${PALABRAS.slice(0, 2).join('|')}|[Aa]pi|API|${PALABRAS.slice(2).join('|')})`
  + `(?:[ \\t\\w.-]{0,20})[\\s'"]{0,3}(?:=|>|:{1,3}=|\\|\\||:|=>|\\?=|,)[\\x60'"\\s=]{0,5}`
  + `([\\w.=-]{10,150}|[a-zA-Z0-9][a-zA-Z0-9+/]{11,}={0,3})(?:[\\x60'"\\s;]|\\\\[nrNR]|$)`, 'g');

/** Lo que gitleaks frenaría en `renglon` del archivo `ruta`: cada tramo de generic-api-key que la excepción no cubre. */
function frena(ruta, renglon, { conExcepcion = true } = {}) {
  const tramos = [...renglon.matchAll(GENERIC)].map((m) => m[0]);
  const cubre = (tramo) => conExcepcion && RUTAS.some((r) => r.test(ruta)) && EXPRESIONES.some((r) => r.test(tramo));
  return tramos.filter((t) => !cubre(t));
}

const HUELLA = 'e031681306d9c4dae767c1478a64a61cf5e44952';
const LEDGER = '.advisors/dod-runtime/9.9-smoke-ledger.jsonl';
const renglonConHuellas = `{"ts":"2026-11-20T00:00:00Z","huellas":{"scripts/tests/lib/fake-ado-api.js":"${HUELLA}","config/credentials.json":"${HUELLA}"}}`;

test('GitleaksHuellas_LaExcepcionSeLee — una ruta y una expresión, con condición AND y sobre el tramo', () => {
  assert.strictEqual(RUTAS.length, 1);
  assert.strictEqual(EXPRESIONES.length, 1);
  assert.match(BLOQUE, /^condition = "AND"$/m);
  assert.match(BLOQUE, /^regexTarget = "match"$/m, 'sobre el renglón entero taparía un secreto de verdad en el mismo renglón');
});

// 🔴 Falla con: la excepción ausente o que no cubre la huella (rojo antes: sin ella, las dos rutas frenan).
test('GitleaksHuellas_HuellaConRutaApiBajoAdvisors_Pasa', () => {
  assert.strictEqual(frena(LEDGER, renglonConHuellas, { conExcepcion: false }).length, 2, 'sin la excepción, gitleaks frena las dos');
  assert.deepStrictEqual(frena(LEDGER, renglonConHuellas), []);
  assert.deepStrictEqual(frena('.advisors/dod-runtime/9.9-e2e-gate-20261120T000000Z.md', `- huellas: {"tests/api.test.ts":"${HUELLA}"}`), []);
});

// Caso (T-1790): un pipeline de producto sin la excepción frenaba la huella de un hermano (`"plugin-api.ts":"<40 hex>"`).
// La forma que escribe el arnés lleva el prefijo `git:`, y gitleaks no la toma por clave aunque falte la excepción.
// 🔴 Falla con: la forma con prefijo que gitleaks frena sin la excepción, o la escritura de las anclas que vuelve a la
// forma vieja.
test('GitleaksHuellas_ConPrefijoGit_NoFrenaNiSinLaExcepcion (T-1790)', () => {
  const conPrefijo = `{"target":{"hermanos":[{"repo":"Front","huellas":{"src/plugin-api.ts":"git:${HUELLA}","config/credentials.json":"git:${HUELLA}","src/token.ts":"git:${HUELLA}"}}]}}`;
  assert.deepStrictEqual(frena(LEDGER, conPrefijo, { conExcepcion: false }), []);
  assert.deepStrictEqual(frena('docs/fuera.jsonl', conPrefijo, { conExcepcion: false }), [], 'tampoco fuera de .advisors/');
  const fuente = fs.readFileSync(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'companion-repos.js'), 'utf8');
  assert.match(fuente, /const PREFIJO_DE_HUELLA = 'git:';/);
  assert.match(fuente, /huellas\[rel\] = `\$\{PREFIJO_DE_HUELLA\}/);
});

// 🔴 Falla con: una excepción que no mira la carpeta.
test('GitleaksHuellas_MismaHuellaFueraDeAdvisors_Frena', () => {
  assert.strictEqual(frena('docs/huellas.jsonl', renglonConHuellas).length, 2);
  assert.strictEqual(frena('src/.advisorsx/a.jsonl', renglonConHuellas).length, 2);
});

// 🔴 Falla con: una excepción que tapa el renglón entero o cualquier valor bajo .advisors/.
test('GitleaksHuellas_ClaveRealBajoAdvisors_Frena', () => {
  const real = 'sk_' + 'live_' + '4eC39HqLyjWDarjtT1zdp7dcAbCdEf';
  assert.strictEqual(frena(LEDGER, `{"cmd":"curl -H 'x'","api_key":"${real}"}`).length, 1);
  // en el mismo renglón que una huella: la huella pasa y la clave no
  const mixto = `{"huellas":{"scripts/tests/lib/fake-ado-api.js":"${HUELLA}"},"api_key":"${real}"}`;
  assert.deepStrictEqual(frena(LEDGER, mixto).map((t) => t.includes(real)), [true]);
});

// 🔴 Falla con: una excepción que deja pasar cualquier 40 hex, sin mirar que la clave sea un archivo.
test('GitleaksHuellas_40HexConClaveQueNoEsRuta_Frena', () => {
  for (const clave of ['api_key', 'token', 'auth', 'api.token', 'credentials']) {
    assert.strictEqual(frena(LEDGER, `{"${clave}":"${HUELLA}"}`).length, 1, clave);
  }
  // en mayúsculas no es una huella de git
  assert.strictEqual(frena(LEDGER, `{"scripts/tests/lib/fake-ado-api.js":"${HUELLA.toUpperCase()}"}`).length, 1);
});

// 🔴 Falla con: una plantilla que no lleva la excepción tal cual, o que no le pasa la configuración a gitleaks.
// Las del paquete bizuit viven en el repo privado: se miran donde el árbol las trae (el armado sobre el público), y
// `TYCON_PACKS_DIR` apunta a otro lado para mirarlas desde su copia.
test('GitleaksHuellas_LasPlantillasLlevanLaExcepcion', (t) => {
  const dir = path.join(ROOT, 'scripts', 'setup', 'harness', 'team-stories');
  const paquete = path.join(process.env.TYCON_PACKS_DIR || path.join(ROOT, 'packs'), 'bizuit', 'templates', 'pipelines');
  const plantillas = ['azure/stories-gate.yml', 'github/stories-gate.yml'].map((f) => path.join(dir, f));
  if (fs.existsSync(paquete)) plantillas.push(...['stories-gate.yml', 'forms-ci.yml', 'backend-ci.yml'].map((f) => path.join(paquete, f)));
  else t.diagnostic(`sin el paquete bizuit en ${paquete}: sus tres plantillas se miran en el árbol armado`);
  for (const ruta of plantillas) {
    const f = path.relative(ROOT, ruta);
    const texto = fs.readFileSync(ruta, 'utf8');
    const sinSangria = texto.split('\n').map((l) => l.trim()).join('\n');
    assert.ok(sinSangria.includes(BLOQUE.split('\n').map((l) => l.trim()).join('\n')), `${f}: no lleva la excepción tal cual`);
    assert.match(texto, /--config \/cfg\/gitleaks\.toml/, `${f}: no le pasa la configuración a gitleaks`);
    assert.match(texto, /:\/cfg\/gitleaks\.toml:ro/, `${f}: no monta la configuración`);
    assert.match(texto, /path = "\/repo\/\.gitleaks\.toml"/, `${f}: el .gitleaks.toml del repo tiene que seguir valiendo`);
    assert.match(texto, /useDefault = true/, `${f}: sin .gitleaks.toml del repo, las reglas de fábrica`);
  }
});

// ---------------------------------------------------------------- la memoria comprimida de engram

const DE_VERDAD = process.env.REAL_SCANNER === '1';
const PRIVADA = path.join(process.env.TYCON_PACKS_DIR || path.join(ROOT, 'packs'), 'bizuit', 'templates', 'pipelines', 'stories-gate.yml');
const DE_HISTORIAS = ['azure', 'github'].map((p) => path.join(ROOT, 'scripts', 'setup', 'harness', 'team-stories', p, 'stories-gate.yml'))
  .concat(fs.existsSync(PRIVADA) ? [PRIVADA] : []);
const sinMargen = (lineas) => {
  const n = Math.min(...lineas.filter((l) => l.trim()).map((l) => l.match(/^ */)[0].length));
  return lineas.map((l) => l.slice(n)).join('\n');
};

/** El guion del paso de secretos de una plantilla, y si corre como lo corre GitHub (bash -e) o Azure. */
function pasoDe(ruta) {
  const lineas = fs.readFileSync(ruta, 'utf8').split('\n');
  const github = lineas.some((l) => /^ *runs-on:/.test(l));
  const desde = lineas.findIndex((l) => (github ? /- name: Secretos en lo que trae/ : /- job: SecretScan/).test(l));
  const abre = lineas.findIndex((l, i) => i > desde && (github ? /^ *run: \|$/ : /^ *- script: \|$/).test(l));
  const margen = lineas[abre + 1].match(/^ */)[0].length;
  const hasta = lineas.findIndex((l, i) => i > abre && l.trim() && l.match(/^ */)[0].length < margen);
  return { github, guion: sinMargen(lineas.slice(abre + 1, hasta < 0 ? undefined : hasta)) };
}

/** Un `docker` de mentira con lo medido de gitleaks v8.30.1: qué cuenta, qué saltea y qué frena en cada modo. */
const DOCKER = `#!${process.execPath}
'use strict';
const fs = require('fs'); const path = require('path'); const { execFileSync } = require('child_process');
const a = process.argv.slice(2);
if (a[0] === 'pull') process.exit(0);
const montajes = a.flatMap((x, i) => (a[i - 1] === '-v' ? [x.split(':')] : []));
const enDisco = (r) => { const m = montajes.find((x) => r === x[1] || r.startsWith(x[1] + '/')); return m[0] + r.slice(m[1].length); };
const GENERIC = new RegExp(${JSON.stringify(GENERIC.source)}, 'g');
const cfg = fs.readFileSync(enDisco(a[a.indexOf('--config') + 1]), 'utf8');
const permisos = cfg.split('[[allowlists]]').slice(1).map((t) => {
  const lista = (k) => [...((t.match(new RegExp('^ *' + k + ' = \\\\[(.*)\\\\]$', 'm')) || [])[1] || '').matchAll(/'''(.*?)'''/g)].map((m) => new RegExp(m[1]));
  return { paths: lista('paths'), regexes: lista('regexes') };
});
const delRepo = cfg.includes('path = "/repo/.gitleaks.toml"') ? fs.readFileSync(enDisco('/repo/.gitleaks.toml'), 'utf8') : 'useDefault = true';
const conGenerica = delRepo.includes('useDefault = true') && !delRepo.includes('disabledRules');
if (!conGenerica && cfg.includes('targetRules')) { console.error("3:37PM FTL Failed to load config error=[[allowlists]] target rule ID 'generic-api-key' does not exist"); process.exit(1); }
const POR_RENGLON = /--mount=type=secret,|import[ \\t]+\\{[ \\t\\w,]+\\}[ \\t]+from[ \\t]+['"][^'"]+['"]/;
const hallazgos = [];
function mirar(ruta, texto) {
  for (const l of texto.split('\\n')) {
    if (conGenerica && !POR_RENGLON.test(l)) for (const m of l.matchAll(GENERIC)) if (!permisos.some((p) => (!p.paths.length || p.paths.some((r) => r.test(ruta))) && p.regexes.some((r) => r.test(m[0])))) hallazgos.push(ruta);
    if (/\\b(?:sk|rk)_live_[a-zA-Z0-9]{10,99}(?:[\\x60'"\\s;]|\\\\[nr]|$)/.test(l)) hallazgos.push(ruta);
  }
}
let bytes = 0;
if (a.includes('detect')) {
  const repo = enDisco('/repo'); const git = (...x) => execFileSync('git', ['-C', repo, ...x], { encoding: 'utf8' });
  const rango = a.find((x) => x.startsWith('--log-opts=')).slice(11).split(' ').pop();
  let commits = 0;
  for (const sha of git('rev-list', '--no-merges', rango).split('\\n').filter(Boolean)) {
    const mas = git('show', '--format=', '-U0', sha).split('\\n').filter((l) => /^\\+(?!\\+\\+ )/.test(l));
    if (mas.length) commits += 1;
    mirar(git('show', '--format=', '--name-only', sha).split('\\n')[0], mas.map((l) => l.slice(1)).join('\\n'));
  }
  console.error('3:37PM INF ' + commits + ' commits scanned.');
} else if (process.env.FAKE_SCANNER !== 'skips') {
  const raiz = a[a.indexOf('dir') + 1];
  for (const f of fs.readdirSync(enDisco(raiz), { recursive: true, withFileTypes: true }).filter((e) => e.isFile())) {
    const enBase = path.join(f.parentPath || f.path, f.name); const ruta = raiz + enBase.slice(enDisco(raiz).length);
    if (permisos.some((p) => p.paths.some((r) => r.test(ruta)))) continue;   // medido: en una carpeta, un permiso con ruta saltea el archivo
    const t = fs.readFileSync(enBase, 'utf8'); bytes += Buffer.byteLength(t); mirar(ruta, t);
  }
}
if (process.env.FAKE_SCANNER === 'crashes' && a.includes('dir')) process.exit(126);
for (const h of hallazgos) console.log('Secret:      REDACTED\\nFile:        ' + h);
console.error('3:37PM INF scanned ~' + bytes + ' bytes (x) in 1ms');
process.exit(hallazgos.length ? 1 : 0);
`;

const FECHA = '2026-12-01T12:00:00Z';   // fija: nada depende del reloj
const ENTORNO = { ...sinGitDelPadre(), GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_DATE: FECHA, GIT_COMMITTER_DATE: FECHA };
const correr = (cmd, args, opciones) => new Promise((listo) => {
  execFile(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opciones }, (e, stdout, stderr) => listo({ sale: e ? e.code : 0, dice: `${stdout}${stderr}` }));
});
async function git(repo, ...a) {
  const r = await correr('git', ['-C', repo, '-c', 'user.name=lab', '-c', 'user.email=lab@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...a], { env: ENTORNO });
  assert.strictEqual(r.sale, 0, `git ${a.join(' ')}: ${r.dice}`);
}
async function guardar(repo, archivos) {
  for (const [f, contenido] of Object.entries(archivos)) {
    const abs = path.join(repo, f);
    if (contenido === null) { fs.rmSync(abs); continue; }
    fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, contenido);
  }
  await git(repo, 'add', '-A'); await git(repo, 'commit', '-q', '-m', 'un cambio');
}

// el repo de juguete del que parte cada caso: la rama principal con una memoria vieja, y la rama del pedido
const CASAS = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'secretos-memoria-')));
test.after(() => fs.rmSync(CASAS, { recursive: true, force: true }));
let base;
function repoBase() {
  base = base || (async () => {
    const repo = path.join(CASAS, 'base'); fs.mkdirSync(repo);
    await git(repo, 'init', '-q', '-b', 'main');
    await guardar(repo, { 'README.md': 'hola\n', '.engram/chunks/0a0a0a0a.jsonl.gz': memoria({ content: 'una nota vieja' }) });
    await git(repo, 'remote', 'add', 'origin', '.'); await git(repo, 'fetch', '-q', 'origin');
    await git(repo, 'checkout', '-q', '-b', 'pedido');
    return repo;
  })();
  return base;
}

/** Corre el paso de una plantilla sobre un repo cuyo pedido trae `commits`: cada uno, `{ ruta: contenido | null }` o una función del repo. */
async function correrPaso(ruta, commits, env = {}) {
  const { github, guion } = pasoDe(ruta);
  const casa = fs.mkdtempSync(path.join(CASAS, 'caso-'));
  const [repo, temporal, bin] = ['repo', 'tmp', 'bin'].map((d) => path.join(casa, d));
  fs.cpSync(await repoBase(), repo, { recursive: true });
  for (const d of [temporal, bin]) fs.mkdirSync(d);
  for (const c of commits) await (typeof c === 'function' ? c(repo) : guardar(repo, c));
  if (!DE_VERDAD) fs.writeFileSync(path.join(bin, 'docker'), DOCKER, { mode: 0o755 });
  const archivo = path.join(casa, 'paso.sh');
  fs.writeFileSync(archivo, guion.replaceAll('$(Build.SourcesDirectory)', repo).replaceAll('$(Agent.TempDirectory)', temporal).replaceAll('$(System.PullRequest.TargetBranch)', 'refs/heads/main'));
  const r = await correr('bash', [...(github ? ['-e'] : []), archivo], {
    cwd: repo, env: { ...ENTORNO, PATH: `${bin}${path.delimiter}${process.env.PATH}`, BASE: 'main', GITHUB_WORKSPACE: repo, RUNNER_TEMP: temporal, ...env },
  });
  return { ...r, quedo: fs.readdirSync(temporal).filter((f) => f.startsWith('memoria.')) };
}

// la clave inventada, armada por partes: nunca entera en el repo
const CLAVE = ['q7Zt2', 'Lw9Xb', '4Rk8V', 'n3Hd6', 'Yp1Ms'].join('');
const DE_PROVEEDOR = ['sk', 'live', '4eC39HqLyjWDarjtT1zdp7dc'].join('_');
/** Una memoria como la que exporta engram: un solo renglón, con una nota (`campos`) y una relación. */
function memoria(campos = {}, relacion = {}) {
  return zlib.gzipSync(JSON.stringify({
    sessions: [{ id: 's-1', project: 'juguete' }],
    observations: [{ title: 'una nota', topic_key: 'tema-corto', content: 'nada raro', ...campos }],
    mutations: [{ seq: 0, entity: 'relation', entity_key: 'rel-0f1e2d3c4b5a6978', op: 'upsert', ...relacion }],
  }));
}
/** Un merge que, al guardarse, suma `archivos`: no están en ninguno de sus dos padres. */
const conUnMerge = (archivos) => async (repo) => {
  await git(repo, 'checkout', '-q', '-b', 'otra', 'main'); await guardar(repo, { 'specs/b.md': 'otra historia\n' });
  await git(repo, 'checkout', '-q', 'pedido'); await git(repo, 'merge', '-q', '--no-ff', '--no-commit', 'otra');
  await guardar(repo, archivos);
};
const M = '.engram/chunks/1b2c3d4e.jsonl.gz';
const TEXTO = { 'specs/a.md': 'una historia\n' };
const BINARIO = { 'a.bin': Buffer.from([0, 1, 2, 0]) };
const SIN_LA_GENERICA = { '.gitleaks.toml': '[extend]\nuseDefault = true\ndisabledRules = ["generic-api-key"]\n' };
const PASA = [
  ['memoria limpia en un repo que apaga la regla genérica', [{ [M]: memoria(), ...SIN_LA_GENERICA }]],
  ['sólo memoria limpia, con una relación rel-…', [{ [M]: memoria() }]],
  ['sólo memoria, con otra que se borra', [{ [M]: memoria(), '.engram/chunks/0a0a0a0a.jsonl.gz': null }]],
  ['un nombre de tema largo', [{ [M]: memoria({ topic_key: 't123-nombre-inventado' }) }]],
  ['memoria limpia y texto', [{ [M]: memoria() }, TEXTO]],
  ['sólo texto', [TEXTO]],
];
const EN_LA_MEMORIA = /File: .*1b2c3d4e\.jsonl/;
const FRENA = [
  ['una clave en la memoria, sola', [{ [M]: memoria({ api_key: CLAVE }) }], EN_LA_MEMORIA],
  ['una clave en la memoria, junto con texto', [{ [M]: memoria({ api_key: CLAVE }) }, TEXTO], EN_LA_MEMORIA],
  ['una clave en el mismo objeto que la relación', [{ [M]: memoria({}, { api_key: CLAVE }) }], EN_LA_MEMORIA],
  ['una clave citada dentro de una nota, con las comillas escapadas', [{ [M]: memoria({ content: `respondió ${JSON.stringify({ api_key: CLAVE })}` }) }], EN_LA_MEMORIA],
  ['una de proveedor en el renglón siguiente de una nota', [{ [M]: memoria({ content: `la clave:\n${DE_PROVEEDOR}\n` }) }], EN_LA_MEMORIA],
  ['una de proveedor entre signos que JSON escapa', [{ [M]: zlib.gzipSync(`{"content":"\\u003ckey\\u003e${DE_PROVEEDOR}\\n\\u003c/key\\u003e"}`) }], EN_LA_MEMORIA],
  ['una de proveedor en una nota dentro de otra', [{ [M]: memoria({}, { payload: JSON.stringify({ content: `la clave:\n${DE_PROVEEDOR}\n` }) }) }], EN_LA_MEMORIA],
  ['una de proveedor detrás de una barra de verdad', [{ [M]: memoria({ content: `x\\${DE_PROVEEDOR.replace('sk', 'rk')}` }) }], EN_LA_MEMORIA],
  ['una clave en una memoria que otro commit saca', [{ [M]: memoria({ api_key: CLAVE }) }, { [M]: null, ...TEXTO }], EN_LA_MEMORIA],
  ['una de proveedor en un repo que apaga la regla genérica', [{ [M]: memoria({ content: DE_PROVEEDOR }), ...SIN_LA_GENERICA }], EN_LA_MEMORIA],
  ['una clave en el renglón siguiente de un import', [{ [M]: memoria({ content: `import { useState } from 'react'\napi_key = "${CLAVE}"\n` }) }], EN_LA_MEMORIA],
  ['una clave en el campo siguiente de un import', [{ [M]: memoria({ content: "import { useState } from 'react'", api_key: CLAVE }) }], EN_LA_MEMORIA],
  ['una clave que entra al resolver un merge', [TEXTO, conUnMerge({ [M]: memoria({ api_key: CLAVE }) })], EN_LA_MEMORIA],
  ['una clave en una nota que nombra gitleaks:allow', [{ [M]: memoria({ api_key: CLAVE, content: 'el comentario gitleaks:allow' }) }], EN_LA_MEMORIA],
  ['entity_key con una clave', [{ [M]: memoria({}, { entity_key: CLAVE }) }], EN_LA_MEMORIA],
  ['entity_key con rel- y otra forma', [{ [M]: memoria({}, { entity_key: `rel-${CLAVE}` }) }], EN_LA_MEMORIA],
  ['topic_key con mayúsculas y números', [{ [M]: memoria({ topic_key: CLAVE }) }], EN_LA_MEMORIA],
  ['topic_key con letras y números sin palabras', [{ [M]: memoria({ topic_key: ['a1b2c3', 'd4e5f6', '7a8b9c', '0d1e2f'].join('-') }) }], EN_LA_MEMORIA],
  ['topic_key con una tira larga y una palabra', [{ [M]: memoria({ topic_key: [['q7zt2', 'lw9xb', '4rk8v', 'n3hd6'].join(''), 'prod'].join('-') }) }], EN_LA_MEMORIA],
  ['topic_key con una de proveedor', [{ [M]: memoria({ topic_key: DE_PROVEEDOR }) }], EN_LA_MEMORIA],
  ['un nombre de tema y una clave en otro campo', [{ [M]: memoria({ topic_key: 't123-nombre-inventado', api_key: CLAVE }) }], EN_LA_MEMORIA],
  ['un .gz roto', [{ [M]: Buffer.from('esto no es gzip') }], /1b2c3d4e\.jsonl\.gz: no se pudo descomprimir/],
  ['un .gz cortado, junto con texto', [{ [M]: memoria().subarray(0, 60), ...TEXTO }], /1b2c3d4e\.jsonl\.gz: no se pudo descomprimir/],
  ['un .gz que pasa el tope', [{ [M]: zlib.gzipSync(Buffer.alloc(65 * 1024 * 1024, '{')) }], /1b2c3d4e\.jsonl\.gz: descomprimido pasa el tope/],
  ['un .gz adentro de otro', [{ [M]: zlib.gzipSync(memoria()) }], /1b2c3d4e\.jsonl\.gz: descomprimido no tiene la forma/],
  ['un .gz con ceros entre las letras', [{ [M]: zlib.gzipSync(Buffer.from('{"a":"b"}', 'utf16le')) }], /1b2c3d4e\.jsonl\.gz: descomprimido no tiene la forma/],
  ['un nombre que gitleaks saltea', [{ '.engram/chunks/a.pdf.gz': memoria({ api_key: CLAVE }) }], /no es un nombre de memoria/],
  ['memoria limpia y otro binario', [{ [M]: memoria(), ...BINARIO }], /no escaneó ninguno/],
  ['otro binario, sin memoria', [BINARIO], /no escaneó ninguno/],
  ['una clave en el texto', [{ 'specs/a.md': `api_key = "${CLAVE}"\n` }], /trae secretos/],
];

// 🔴 Falla con: un paso que no descomprime la memoria, o que da por limpio lo que no pudo mirar.
for (const ruta of DE_HISTORIAS) {
  const cual = path.relative(ROOT, ruta).split(path.sep).slice(-2).join('/');
  const skip = process.platform === 'win32' ? 'NO MEDIDO: el paso corre en agentes Linux' : false;
  test(`GitleaksMemoria_ElPasoEntero — ${cual} (T-2188)`, { skip, concurrency: 4 }, async (t) => {
    const casos = PASA.map(([que, commits]) => t.test(`pasa: ${que}`, async () => {
      const r = await correrPaso(ruta, commits);
      assert.strictEqual(r.sale, 0, r.dice);
      assert.deepStrictEqual(r.quedo, [], 'la memoria descomprimida no queda en el disco');
    }));
    const frena = (que, commits, dice, env) => t.test(`frena: ${que}`, async () => {
      const r = await correrPaso(ruta, commits, env);
      assert.strictEqual(r.sale, 1, r.dice);
      assert.match(r.dice, dice);
      for (const clave of [CLAVE, DE_PROVEEDOR]) assert.ok(!r.dice.includes(clave), 'la clave no sale en el registro');
    });
    casos.push(...FRENA.map((c) => frena(...c)));
    // un gitleaks que no miró, o que no corrió, no es un «limpio»: sólo se puede simular
    if (!DE_VERDAD) {
      casos.push(frena('gitleaks no miró la memoria', [{ [M]: memoria(), ...TEXTO }], /miró 0 de \d+ bytes/, { FAKE_SCANNER: 'skips' }));
      casos.push(frena('gitleaks no corrió sobre la memoria', [{ [M]: memoria(), ...TEXTO }], /código 126/, { FAKE_SCANNER: 'crashes' }));
    }
    await Promise.all(casos);
  });
}

// 🔴 Falla con: una plantilla del repo de historias sin el bloque de la memoria, o con uno distinto del de las demás.
test('GitleaksMemoria_ElMismoBloqueEnTodasLasPlantillas (T-2188)', () => {
  const bloques = DE_HISTORIAS.map((ruta) => {
    const m = fs.readFileSync(ruta, 'utf8').match(/^ *# >>> MEMORIA COMPRIMIDA[\s\S]*?# <<< MEMORIA COMPRIMIDA$/m);
    assert.ok(m, `${path.relative(ROOT, ruta)}: no mira la memoria comprimida`);
    return sinMargen(m[0].split('\n'));
  });
  for (const b of bloques) assert.strictEqual(b, bloques[0]);
  // el de mentira no imita ese comentario: su efecto lo mide la imagen de verdad
  assert.match(bloques[0], / dir \/memoria .*--ignore-gitleaks-allow /, 'un gitleaks:allow en una nota taparía su renglón entero');
  assert.match(bloques[0], /^ *targetRules = \["generic-api-key"\]$/m, 'las excepciones valen sólo para generic-api-key');
});
