'use strict';
/**
 * secret-scan-evidence-hashes.test.js — gitleaks no toma por claves las huellas de la evidencia del arnés, y sigue frenando
 * todo lo demás.
 *
 * La evidencia (.advisors/) guarda la huella git de cada archivo con su ruta como clave; la regla generic-api-key de
 * gitleaks la tomaba por clave cuando la ruta decía «api» o «credentials», y frenaba pedidos de producto. La excepción
 * vive en scripts/ci/secret-scan/evidence-hashes.toml: la usa scan-pr.sh y las plantillas del paquete bizuit la copian.
 *
 * Sin red ni docker: la prueba lee la excepción del archivo (sus rutas y su expresión) y la ejercita contra la expresión de
 * generic-api-key de gitleaks v8.30.1 (la versión fija de las plantillas), con el motor de expresiones de Node: las
 * formas que usan las dos (clases, cuantificadores, `(?-i:…)`) se leen igual en RE2 y en JavaScript.
 *
 * Los casos GitleaksMemoria corren el paso de cada plantilla del repo de historias, que llama a scan-pr.sh, en un repo de juguete y con un
 * `docker` de mentira que cuenta commits como gitleaks (los que sólo traen binarios no cuentan).
 * Correr: node --test scripts/tests/secret-scan-evidence-hashes.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { sinGitDelPadre } = require('../lib/clean-git-env.js');

const ROOT = path.join(__dirname, '..', '..');
const CANON = fs.readFileSync(path.join(ROOT, 'scripts', 'ci', 'secret-scan', 'evidence-hashes.toml'), 'utf8');
const BLOQUE = CANON.slice(CANON.indexOf('\n[[allowlists]]\n') + 1).trimEnd();
const GUION = path.join(ROOT, 'scripts', 'ci', 'secret-scan', 'scan-pr.sh');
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

// 🔴 Falla con: una plantilla del paquete que no lleva la excepción tal cual, o un paso que no le pasa la configuración a
// gitleaks. El guion toma la excepción del archivo: que llegue la mira el `docker` de mentira de los casos GitleaksMemoria.
// Las del paquete bizuit viven en el repo privado: se miran donde el árbol las trae (el armado sobre el público), y
// `TYCON_PACKS_DIR` apunta a otro lado para mirarlas desde su copia.
test('GitleaksHuellas_LasPlantillasLlevanLaExcepcion', (t) => {
  const paquete = path.join(process.env.TYCON_PACKS_DIR || path.join(ROOT, 'packs'), 'bizuit', 'templates', 'pipelines');
  const plantillas = [GUION];
  if (fs.existsSync(paquete)) plantillas.push(...['stories-gate.yml', 'forms-ci.yml', 'backend-ci.yml'].map((f) => path.join(paquete, f)));
  else t.diagnostic(`sin el paquete bizuit en ${paquete}: sus tres plantillas se miran en el árbol armado`);
  for (const ruta of plantillas) {
    const f = path.relative(ROOT, ruta);
    const texto = fs.readFileSync(ruta, 'utf8');
    if (texto.includes('/scripts/ci/secret-scan/scan-pr.sh"')) continue;   // llama al guion: no lleva copia
    const sinSangria = texto.split('\n').map((l) => l.trim()).join('\n');
    if (ruta !== GUION) assert.ok(sinSangria.includes(BLOQUE.split('\n').map((l) => l.trim()).join('\n')), `${f}: no lleva la excepción tal cual`);
    assert.match(texto, /--config \/cfg\/gitleaks\.toml/, `${f}: no le pasa la configuración a gitleaks`);
    assert.match(texto, /:\/cfg\/gitleaks\.toml:ro/, `${f}: no monta la configuración`);
    assert.match(texto, /path = "\/repo\/\.gitleaks\.toml"/, `${f}: el .gitleaks.toml del repo tiene que seguir valiendo`);
    assert.match(texto, /useDefault = true/, `${f}: sin .gitleaks.toml del repo, las reglas de fábrica`);
  }
});

// ---------------------------------------------------------------- un pedido que trae sólo memoria comprimida

/** El guion del paso de secretos de una plantilla, y si corre como lo corre GitHub (bash -e) o Azure. */
function pasoDe(ruta) {
  const lineas = fs.readFileSync(ruta, 'utf8').split('\n');
  const margen = (l) => l.match(/^ */)[0].length;
  const github = lineas.some((l) => /^ *runs-on:/.test(l));
  const desde = lineas.findIndex((l) => (github ? /- name: Secretos en lo que trae/ : /- job: SecretScan/).test(l));
  const abre = lineas.findLastIndex((l, i) => i > desde && (github ? /^ *run: \|$/ : /^ *- script: \|$/).test(l)) + 1;
  const hasta = lineas.findIndex((l, i) => i > abre && l.trim() && margen(l) < margen(lineas[abre]));
  return { github, guion: lineas.slice(abre, hasta < 0 ? undefined : hasta).map((l) => l.slice(margen(lineas[abre]))).join('\n') };
}

const MARCA = 'CLAVE-DE-MENTIRA';
const DOCKER = `#!/bin/bash
[ "$1" = pull ] && exit 0
for a in "$@"; do case "$a" in --log-opts=*) RANGO="\${a##* }" ;; *:/cfg/gitleaks.toml:ro) grep -qF '[[allowlists]]' "\${a%%:*}" || exit 3 ;; esac; done
N=0
for c in $(git rev-list --no-merges "$RANGO"); do [ -n "$(git show --format= --numstat "$c" | awk '$1 != "-" && $1 > 0')" ] && N=$((N + 1)); done
[ -n "\${NO_ESCANEA:-}" ] && N=0
echo "3:37PM INF $N commits scanned."
git log -p --no-merges "$RANGO" | grep -q '${MARCA}' && exit 1
exit 0
`;

const FECHA = '2026-12-01T12:00:00Z';   // fija: nada depende del reloj
const ENTORNO = { ...sinGitDelPadre(), GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_DATE: FECHA, GIT_COMMITTER_DATE: FECHA };
function git(repo, ...a) {
  const r = spawnSync('git', ['-C', repo, '-c', 'user.name=lab', '-c', 'user.email=lab@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...a], { env: ENTORNO, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`);
}
/** Un commit con esos archivos. */
function guardar(repo, archivos) {
  for (const [f, contenido] of Object.entries(archivos)) {
    const abs = path.join(repo, f);
    fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, contenido);
  }
  git(repo, 'add', '-A'); git(repo, 'commit', '-q', '-m', 'un cambio');
}

/** Corre el paso de una plantilla sobre un repo cuyo pedido trae `commits` (los archivos de cada commit). */
function correrPaso(t, ruta, commits, env = {}) {
  const casa = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'secretos-memoria-')));
  t.after(() => fs.rmSync(casa, { recursive: true, force: true }));
  const [repo, temporal, bin] = ['repo', 'tmp', 'bin'].map((d) => path.join(casa, d));
  for (const d of [repo, temporal, bin]) fs.mkdirSync(d);
  git(repo, 'init', '-q', '-b', 'main'); guardar(repo, { 'README.md': 'hola\n' });
  git(repo, 'remote', 'add', 'origin', '.'); git(repo, 'fetch', '-q', 'origin'); git(repo, 'checkout', '-q', '-b', 'pedido');
  for (const c of commits) guardar(repo, c);
  fs.writeFileSync(path.join(bin, 'docker'), DOCKER, { mode: 0o755 });
  fs.symlinkSync(ROOT, path.join(temporal, 'tcg'));   // el arnés que baja la plantilla: este árbol
  const { github, guion } = pasoDe(ruta);
  // las rutas llegan por el ambiente: el texto del guion no lleva ninguna
  fs.writeFileSync(path.join(casa, 'paso.sh'), guion.replaceAll('$(Build.SourcesDirectory)', '${GITHUB_WORKSPACE}').replaceAll('$(Agent.BuildDirectory)', '${RUNNER_TEMP}').replaceAll('$(System.PullRequest.TargetBranch)', 'refs/heads/main'));
  const r = spawnSync('bash', [...(github ? ['-e'] : []), path.join(casa, 'paso.sh')], {
    cwd: repo, encoding: 'utf8', env: { ...ENTORNO, PATH: `${bin}${path.delimiter}${process.env.PATH}`, BASE: 'main', GITHUB_WORKSPACE: repo, GITHUB_ACTIONS: github ? 'true' : '', RUNNER_TEMP: temporal, ...env },
  });
  return { sale: r.status, dice: `${r.stdout}${r.stderr}` };
}

const memoria = (n) => ({ [`.engram/chunks/${String(n).repeat(8)}.jsonl.gz`]: Buffer.from([0x1f, 0x8b, 8, 0, n, 0, 0, 0]) });
const SIN_ESCANEO = /no escaneó ninguno/;
const PASAN = [
  ['sólo memoria', [memoria(1), memoria(2)], /sólo memoria comprimida/],
  ['memoria y texto limpio', [{ ...memoria(1), 'notas.md': 'nada raro\n' }], /sin secretos/],
];
const FRENAN = [
  ['una clave en el texto, junto con memoria', [memoria(1), { 'notas.md': `${MARCA}\n` }], /trae secretos/],
  ['texto que gitleaks no escaneó', [memoria(1), { 'notas.md': 'nada raro\n' }], SIN_ESCANEO, { NO_ESCANEA: '1' }],
  ['otro binario, junto con memoria', [{ ...memoria(1), 'captura.png': Buffer.from([0, 1, 2]) }], SIN_ESCANEO],
];
const DE_HISTORIAS = ['azure', 'github'].map((p) => path.join(ROOT, 'scripts', 'setup', 'harness', 'team-stories', p, 'stories-gate.yml'));

// 🔴 Falla con: un paso que exige commits escaneados a un pedido de sólo memoria (gitleaks no cuenta binarios), o que deja
// de exigirlos cuando el pedido toca cualquier otro archivo.
for (const ruta of DE_HISTORIAS) {
  const nombre = path.relative(path.join(ruta, '..', '..'), ruta);
  for (const [sale, casos] of [[0, PASAN], [1, FRENAN]]) {
    for (const [caso, commits, dice, env] of casos) {
      test(`GitleaksMemoria_${sale ? 'Frena' : 'Pasa'} — ${nombre}: ${caso} (T-2188)`, { skip: process.platform === 'win32' && 'el paso corre en Linux' }, (t) => {
        const r = correrPaso(t, ruta, commits, env);
        assert.strictEqual(r.sale, sale, r.dice);
        assert.match(r.dice, dice);
      });
    }
  }
}
