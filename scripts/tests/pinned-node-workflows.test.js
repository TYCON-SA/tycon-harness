'use strict';
require('../../skills/tycon-pipeline/scripts/tests/lib/own-tmp.js'); // la carpeta temporal propia del archivo, borrada al salir: va antes de que algo lea os.tmpdir()
// pinned-node-workflows.test.js — ningún flujo de GitHub ni pipeline de Azure del público instala un Node suelto (T-1908;
// la familia de T-1886 y T-1890).
//
// El instalador le da al arnés su propio Node, en la versión de scripts/production/node-official.json. Los flujos que
// publican (version-tag, npm-publish) y los modelos de operaciones instalaban «24» o «24.x», la última de la serie, que
// cambia sola: la noche y la publicación corrían con otro Node que el de las máquinas. Esto lee los YAML como texto (no
// hay biblioteca de YAML en el arnés, a propósito) y falla si alguno vuelve a escribir una versión:
//   · en GitHub, cada `actions/setup-node` instala `${{ steps.node-fijo.outputs.version }}`, y justo antes va el paso
//     `node-fijo` que la lee con jq de la lista (la del árbol que corre: `harness/` en los modelos de operaciones);
//   · en GitHub, cada trabajo que corre node lo instala así, o está en IMAGE_NODE_ALLOWED con su motivo (T-1911:
//     Windows por diseño, el análisis de código y la imagen del sitio);
//   · en Azure, `UseNode@1` sólo vive en la plantilla pipelines/operations/templates/pinned-node.yml, y todo modelo que
//     corre node la incluye (directo o por fetch-harness.yml);
//   · la plantilla, corrida con bash: lee la versión de la lista, sale roja sin ella y comprueba el node del camino.
// En `ci.yml` (T-1886) hay una excepción, el trabajo `installer-floor`: prueba el instalador con Node 22, el más viejo que
// acepta.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const LIST = path.join(ROOT, 'scripts', 'production', 'node-official.json');
const TEMPLATE = 'pipelines/operations/templates/pinned-node.yml';
const CI_WORKFLOW = '.github/workflows/ci.yml';
/** El piso del instalador, en su trabajo de ci.yml: el único Node escrito a mano. */
const FLOOR = /^( {2}installer-floor:\n(?: {4}.*\n)*?) {6}- uses: actions\/setup-node@\S+ # \S+\n {8}with:\n {10}node-version: 22\n/m;
const PINNED_VALUE = '${{ steps.node-fijo.outputs.version }}';

/** Los .yml bajo `rel`, con su ruta desde la raíz y barras normales. */
function yamlUnder(rel) {
  const out = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const child = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(child);
      else if (/\.ya?ml$/.test(e.name)) out.push(child);
    }
  };
  walk(rel);
  return out.sort();
}

/** El paso que lee la versión con jq, tal cual; `prefix` es dónde está el árbol del arnés (`harness/` o nada). */
function pinnedStep(prefix) {
  const list = `${prefix}scripts/production/node-official.json`;
  return [
    '      - name: El Node fijo del arnés',
    '        id: node-fijo',
    '        shell: bash',
    '        run: |',
    `          VERSION="$(jq -er '.version' ${list})" || { echo "::error::no pude leer la versión de ${list}"; exit 1; }`,
    `          [[ "\${VERSION}" =~ ^v[0-9]+\\.[0-9]+\\.[0-9]+$ ]] || { echo "::error::${list} no trae una versión (vN.N.N)"; exit 1; }`,
    '          echo "version=${VERSION}" >> "${GITHUB_OUTPUT}"',
  ];
}

/**
 * Las formas que vale el paso `node-fijo`: la de arriba, y la de una máquina de Windows, que suma una sola línea justo
 * después de leer la versión: el jq de Windows termina la línea con «\r\n», y el «\r» se saca antes de validarla.
 * Nada más cambia: la versión sigue saliendo de la lista y validándose igual.
 */
function pinnedSteps(prefix) {
  const plain = pinnedStep(prefix);
  return [plain, [...plain.slice(0, 5), `          VERSION="\${VERSION%$'\\r'}"`, ...plain.slice(5)]];
}

/**
 * Lo que instala un Node suelto en un flujo de GitHub: `[{ line, why }]`. Cada `actions/setup-node` lleva `with:` y
 * `node-version: <la del paso node-fijo>` y nada más, y justo antes el paso `node-fijo` tal cual (o su variante de
 * Windows, `pinnedSteps`). Una `node-version` o
 * una `node-version-file` en otro lado es suelta.
 */
function looseInGithub(text, prefix) {
  const lines = text.split('\n');
  const wants = pinnedSteps(prefix);
  const out = [];
  const used = new Set();
  lines.forEach((raw, i) => {
    if (/^\s*#/.test(raw)) return;
    if (/^\s*(-\s*)?uses:\s*actions\/setup-node@/.test(raw)) {
      const fits = (want) => i >= want.length && lines.slice(i - want.length, i).every((l, k) => l === want[k]);
      if (!wants.some(fits)) out.push({ line: i + 1, why: 'setup-node sin el paso node-fijo justo antes' });
      if (lines[i + 1] !== '        with:' || lines[i + 2] !== `          node-version: ${PINNED_VALUE}` || /^ {10}\S/.test(lines[i + 3] || '')) {
        out.push({ line: i + 1, why: `setup-node no instala sólo ${PINNED_VALUE}` });
      }
      used.add(i + 2);
      return;
    }
    if (/^\s*node-version(-file)?\s*:/.test(raw) && !used.has(i)) out.push({ line: i + 1, why: `una versión de Node suelta: ${raw.trim()}` });
  });
  return out;
}

/**
 * La plantilla de un árbol que trae sus propios pipelines y pone el público encima (una copia propia del árbol): instala
 * Node igual que la del público, con la versión que leyó de la lista oficial. Sólo vale si lo hace así (lo mira T2).
 */
const OWN_TEMPLATE = 'pipelines/templates/pinned-node.yml';
const INSTALLS_READ_VERSION = /^ {2}- task: UseNode@1\n {4}inputs:\n {6}version: '\$\(HARNESS_NODE_VERSION\)'$/m;

/** Lo que instala un Node fuera de la plantilla en un pipeline de Azure: `[{ line, why }]`. */
function looseInAzure(text, rel) {
  const out = [];
  const template = rel === TEMPLATE || (rel === OWN_TEMPLATE && INSTALLS_READ_VERSION.test(text));
  text.split('\n').forEach((raw, i) => {
    if (/^\s*#/.test(raw)) return;
    if (/^\s*-?\s*task:\s*(UseNode|NodeTool)@/.test(raw) && !template) out.push({ line: i + 1, why: `instala Node fuera de ${TEMPLATE}: ${raw.trim()}` });
    if (/\bnodeVersion\b/.test(raw)) out.push({ line: i + 1, why: `una versión de Node por parámetro: ${raw.trim()}` });
  });
  return out;
}

/**
 * Los trabajos de GitHub que corren node SIN instalar el fijo, cada uno con su motivo (T-1911). Uno que no está acá y
 * corre node tiene que instalarlo; uno de acá que ya no corre node (o no existe) también es rojo: la lista no se pudre.
 */
const IMAGE_NODE_ALLOWED = {
  '.github/workflows/ci.yml:windows-pr': 'por diseño: scripts/ci/windows-pr.js baja el node.exe de node-official.json, verifica su huella y corre los escenarios con él; el Node de la máquina sólo corre el guion',
  '.github/workflows/ci.yml:windows-bench': 'por diseño: el mismo guion que `windows-pr`',
  '.github/workflows/ci.yml:windows': 'por diseño: ensaya el instalador con el Node que trae la máquina, como un dev',
  '.github/workflows/ci.yml:coverage-xml': 'sólo pasa la cobertura ya medida a XML (lcov-to-xml.js, que pide el piso del arnés): no corre pruebas',
  '.github/workflows/ci.yml:public-ci': 'corre dos guiones de la base que leen respuestas de la plataforma (la herencia y la calidad): no corre pruebas',
  '.github/workflows/version-tag.yml:windows-short': 'por diseño: scripts/ci/windows-pr.js baja el node.exe de node-official.json, verifica su huella y corre los escenarios con él; el Node de la máquina sólo corre el guion',
  '.github/workflows/windows-nightly.yml:scenarios': 'por diseño: scripts/ci/windows-pr.js baja el node.exe de node-official.json, verifica su huella y corre las suites con él; el Node de la máquina sólo corre el guion, como un dev (los trabajos de Windows de ci.yml, igual)',
  '.github/workflows/windows-nightly.yml:named': 'por diseño: el mismo guion que `scenarios`, que baja el node.exe fijo, verifica su huella y corre las suites con él',
  '.github/workflows/windows-nightly.yml:rehearsal': 'por diseño: ensaya el instalador con el Node que trae la máquina, como un dev',
  '.github/workflows/code-scanning.yml:analyze': 'corre sólo new-quality-findings.js, que lee el informe del análisis: no corre pruebas',
  '.github/workflows/site-image.yml:imagen': 'dos lecturas chicas de JSON (el informe de vulnerabilidades y latest-release.js) y la sonda dentro de la imagen, con el Node de la imagen a propósito: no corre pruebas',
};

/** Los trabajos de un flujo de GitHub, sin comentarios: `[{ name, code }]`, cada clave de dos espacios bajo `jobs:`. */
function githubJobs(text) {
  const out = [];
  let inJobs = false;
  let cur = null;
  for (const raw of text.split('\n')) {
    if (/^\s*#/.test(raw)) continue;
    if (/^\S/.test(raw)) { inJobs = /^jobs:\s*$/.test(raw); cur = null; continue; }
    if (!inJobs) continue;
    const m = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(raw);
    if (m) { cur = { name: m[1], lines: [] }; out.push(cur); continue; }
    if (cur) cur.lines.push(raw);
  }
  return out.map((j) => ({ name: j.name, code: j.lines.join('\n') }));
}
const RUNS_NODE = /(^|[\s;|&(`"'=$])node(\s|$)/m;

const githubFiles = () => [
  ...yamlUnder('.github/workflows').map((f) => ({ rel: f, prefix: '' })),
  ...yamlUnder('pipelines/operations/github').map((f) => ({ rel: f, prefix: 'harness/' })),
];
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('T1 GithubWorkflows_InstallThePinnedNode: cada setup-node del público instala el Node fijo, leído de la lista', () => {
  let installs = 0;
  for (const { rel, prefix } of githubFiles()) {
    let text = read(rel);
    if (rel === CI_WORKFLOW) {
      assert.match(text, FLOOR, 'installer-floor prueba con Node 22, el piso del instalador');
      text = text.replace(FLOOR, '$1');
      const major = JSON.parse(read('scripts/production/node-official.json')).version.replace(/^v(\d+)\..*$/, '$1');
      assert.match(text, new RegExp(`^ {8}node: \\[${major}\\]$`, 'm'), 'el nombre de los trabajos dice el mayor del Node fijo');
    }
    const loose = looseInGithub(text, prefix);
    assert.deepStrictEqual(loose, [], `${rel} instala un Node suelto:\n${loose.map((l) => `  línea ${l.line}: ${l.why}`).join('\n')}`);
    installs += (text.match(/^\s*(-\s*)?uses:\s*actions\/setup-node@/gm) || []).length;
  }
  // los dos que publican y los siete trabajos de los modelos de operaciones: si la cuenta baja, la prueba no mira nada
  assert.ok(installs >= 9, `se leyeron los setup-node del público (vistos: ${installs})`);
  for (const rel of ['.github/workflows/version-tag.yml', '.github/workflows/npm-publish.yml']) assert.match(read(rel), /id: node-fijo/, `${rel} lee el Node fijo`);
});

test('T5 GithubJobs_RunningNodeInstallIt: el trabajo de GitHub que corre node instala el fijo, o está declarado con su motivo', () => {
  const seen = new Set();
  let checked = 0;
  for (const { rel } of githubFiles()) {
    for (const job of githubJobs(read(rel))) {
      const key = `${rel}:${job.name}`;
      if (!RUNS_NODE.test(job.code)) continue;
      checked += 1;
      if (IMAGE_NODE_ALLOWED[key]) { seen.add(key); continue; }
      assert.match(job.code, /^\s*node-version: \$\{\{ steps\.node-fijo\.outputs\.version \}\}$/m, `${key} corre node sin instalar el Node fijo del arnés (o declaralo con su motivo en IMAGE_NODE_ALLOWED)`);
    }
  }
  // los dos que publican, los siete de operaciones y los tres declarados: si la cuenta baja, la prueba no mira nada
  assert.ok(checked >= 12, `se leyeron los trabajos que corren node (vistos: ${checked})`);
  for (const key of Object.keys(IMAGE_NODE_ALLOWED)) assert.ok(seen.has(key), `${key} está declarado y ya no corre node (o no existe): sacalo de la lista`);
  // un trabajo que corre node sin instalarlo y sin declarar se ve, y uno que lo instala no
  const jobs = githubJobs('on: push\njobs:\n  a:\n    steps:\n      - run: node x.js\n  b:\n    steps:\n      - uses: actions/setup-node@x\n        with:\n          node-version: ${{ steps.node-fijo.outputs.version }}\n      - run: node y.js\n  c:\n    steps:\n      - run: echo node-version\n');
  assert.deepStrictEqual(jobs.map((j) => [j.name, RUNS_NODE.test(j.code)]), [['a', true], ['b', true], ['c', false]]);
  assert.doesNotMatch(jobs[0].code, /node-fijo/);
});

test('T2 AzurePipelines_InstallNodeOnlyThroughTheTemplate: UseNode sólo en pinned-node.yml, y cada modelo que corre node la incluye', () => {
  for (const rel of yamlUnder('pipelines')) {
    const loose = looseInAzure(read(rel), rel);
    assert.deepStrictEqual(loose, [], `${rel}:\n${loose.map((l) => `  línea ${l.line}: ${l.why}`).join('\n')}`);
  }
  assert.match(read(TEMPLATE), INSTALLS_READ_VERSION, 'la plantilla instala la versión que leyó');
  assert.match(read('pipelines/operations/templates/fetch-harness.yml'), /^ {2}- template: pinned-node\.yml$/m, 'fetch-harness.yml instala el Node fijo');
  assert.doesNotMatch(read('pipelines/operations/templates/fetch-harness.yml'), /^parameters:/m, 'fetch-harness.yml no recibe una versión de Node');
  // los modelos de Azure (no la carpeta github/ ni las plantillas): si corren node, lo instalan con la plantilla
  const models = fs.readdirSync(path.join(ROOT, 'pipelines', 'operations')).filter((f) => /\.ya?ml$/.test(f));
  assert.ok(models.length >= 5, `se leyeron los modelos de Azure (vistos: ${models.length})`);
  let jobsWithNode = 0;
  for (const m of models) {
    for (const job of azureJobs(read(`pipelines/operations/${m}`))) {
      if (!/\bnode\s/.test(job.code)) continue;
      jobsWithNode += 1;
      assert.match(job.code, /^\s*- template: pipelines\/operations\/templates\/(fetch-harness|pinned-node)\.yml@harness\s*$/m, `${m}, trabajo ${job.name}: corre node sin instalar el Node fijo del arnés`);
    }
  }
  assert.ok(jobsWithNode >= 5, `se leyeron los trabajos que corren node (vistos: ${jobsWithNode})`);
});

/** Los trabajos de un pipeline de Azure, sin comentarios: `[{ name, code }]`, desde cada `- job:` hasta el siguiente. */
function azureJobs(text) {
  const out = [];
  let cur = null;
  for (const raw of text.split('\n')) {
    if (/^\s*#/.test(raw)) continue;
    const m = /^\s*- (?:job|deployment):\s*(\S+)/.exec(raw);
    if (m) { cur = { name: m[1], lines: [] }; out.push(cur); }
    if (cur) cur.lines.push(raw);
  }
  return out.map((j) => ({ name: j.name, code: j.lines.join('\n') }));
}

test('T3 LooseNode_IsCaught: un número escrito, una versión por archivo, UseNode suelto o setup-node sin el paso son rojos', () => {
  const good = [...pinnedStep(''), '      - uses: actions/setup-node@0000000000000000000000000000000000000000 # v7', '        with:', `          node-version: ${PINNED_VALUE}`, ''].join('\n');
  assert.deepStrictEqual(looseInGithub(good, ''), []);
  assert.ok(looseInGithub(good.replace(PINNED_VALUE, '24'), '').length > 0, 'node-version: 24');
  assert.ok(looseInGithub(good.replace(`node-version: ${PINNED_VALUE}`, 'node-version-file: .nvmrc'), '').length > 0, 'node-version-file');
  assert.ok(looseInGithub(good.replace('        id: node-fijo\n', ''), '').length > 0, 'sin el paso node-fijo');
  // la variante de Windows saca sólo el «\r» del jq; cualquier otra línea en su lugar es roja
  const readLine = `          VERSION="$(jq -er '.version' scripts/production/node-official.json)"`;
  const atRead = good.indexOf('\n', good.indexOf(readLine)) + 1;
  const withLine = (l) => `${good.slice(0, atRead)}${l}\n${good.slice(atRead)}`;
  assert.deepStrictEqual(looseInGithub(withLine(`          VERSION="\${VERSION%$'\\r'}"`), ''), [], 'el jq de Windows: se saca el «\\r»');
  assert.ok(looseInGithub(withLine('          VERSION="v24.0.0"'), '').length > 0, 'una versión escrita en lugar de sacar el «\\r»');
  assert.ok(looseInGithub(good, 'harness/').length > 0, 'la lista de otro árbol que el que corre');
  assert.ok(looseInGithub(`${good}          check-latest: true\n`, '').length > 0, 'algo más bajo with:');
  assert.ok(looseInGithub('    steps:\n      - run: echo\n        env:\n          node-version: 24\n', '').length > 0, 'una node-version fuera de setup-node');
  assert.ok(looseInAzure("      - task: UseNode@1\n        inputs:\n          version: '24.x'\n", 'pipelines/operations/x.yml').length > 0, 'UseNode fuera de la plantilla');
  assert.ok(looseInAzure("      - task: NodeTool@0\n", 'pipelines/operations/x.yml').length > 0, 'NodeTool');
  assert.ok(looseInAzure("parameters:\n  - name: nodeVersion\n", 'pipelines/operations/templates/x.yml').length > 0, 'una versión por parámetro');
  assert.deepStrictEqual(looseInAzure("  - task: UseNode@1\n", TEMPLATE), []);
  // un segundo trabajo que corre node sin la plantilla se ve aparte del primero, que sí la tiene
  const twoJobs = azureJobs('jobs:\n  - job: A\n    steps:\n      - template: pipelines/operations/templates/fetch-harness.yml@harness\n      - script: node a.js\n  - job: B\n    steps:\n      - script: node b.js\n');
  assert.deepStrictEqual(twoJobs.map((j) => j.name), ['A', 'B']);
  assert.doesNotMatch(twoJobs[1].code, /pinned-node|fetch-harness/, 'el trabajo B no hereda la plantilla del A');
});

/** El cuerpo del paso `bash` número `n` de la plantilla, sin la sangría del YAML. */
function templateBash(n) {
  const lines = read(TEMPLATE).split('\n');
  const starts = lines.map((l, i) => (l === '  - bash: |' ? i : -1)).filter((i) => i >= 0);
  const body = [];
  for (let i = starts[n] + 1; i < lines.length && (lines[i] === '' || lines[i].startsWith('      ')); i++) body.push(lines[i].slice(6));
  return body.join('\n');
}
function runBash(script, env) {
  return spawnSync('bash', ['-c', script], { encoding: 'utf8', windowsHide: true, env: Object.assign({}, process.env, env) });
}

test('T4 Template_ReadsTheListAndChecksThePath: la plantilla lee la versión de la lista, sin ella es roja, y comprueba el node', () => {
  const pinned = JSON.parse(fs.readFileSync(LIST, 'utf8')).version.replace(/^v/, '');
  const box = fs.mkdtempSync(path.join(os.tmpdir(), 'pinned-node-'));
  const prod = path.join(box, 'scripts', 'production');
  fs.mkdirSync(prod, { recursive: true });
  const read0 = templateBash(0);
  // (a) la lista real: deja HARNESS_NODE_VERSION con su versión, sin la v
  fs.copyFileSync(LIST, path.join(prod, 'node-official.json'));
  let r = runBash(read0, { BUILD_SOURCESDIRECTORY: box });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.ok(r.stdout.split('\n').includes(`##vso[task.setvariable variable=HARNESS_NODE_VERSION]${pinned}`), r.stdout);
  // (b) una lista sin la forma vX.Y.Z: roja, sin dejar la variable
  fs.writeFileSync(path.join(prod, 'node-official.json'), '{\n  "version": "24"\n}\n');
  r = runBash(read0, { BUILD_SOURCESDIRECTORY: box });
  assert.notStrictEqual(r.status, 0, r.stdout);
  assert.match(r.stdout, /##vso\[task\.logissue type=error\].*vX\.Y\.Z/);
  assert.doesNotMatch(r.stdout, /setvariable/);
  // (c) sin la lista (el checkout del arnés no corrió): roja
  fs.rmSync(path.join(prod, 'node-official.json'));
  r = runBash(read0, { BUILD_SOURCESDIRECTORY: box });
  assert.notStrictEqual(r.status, 0, r.stdout);
  assert.match(r.stdout, /##vso\[task\.logissue type=error\]No encuentro la lista oficial/);
  // (d) el node del camino: el de esta prueba pasa si es el pedido y es rojo si no
  const pathWithNode = `${path.dirname(process.execPath)}${path.delimiter}${process.env.PATH}`;
  r = runBash(templateBash(1), { PATH: pathWithNode, HARNESS_NODE_VERSION: process.versions.node });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  r = runBash(templateBash(1), { PATH: pathWithNode, HARNESS_NODE_VERSION: '1.2.3' });
  assert.notStrictEqual(r.status, 0, r.stdout);
  assert.match(r.stdout, /##vso\[task\.logissue type=error\]El node del camino/);
  fs.rmSync(box, { recursive: true, force: true });
});
