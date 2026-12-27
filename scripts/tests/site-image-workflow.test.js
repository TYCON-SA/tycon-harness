'use strict';
// site-image-workflow.test.js — el control del workflow que publica la imagen del sitio de la organización
// (T1 a T3). Lee el archivo por TEXTO, como scripts/ci/check-public-workflow.js, y toma de ahí sólo las dos reglas que
// valen para cualquier workflow de un repo público (`pull-request-target` y `uses-by-sha`); las de `ci.yml`
// (disparadores, permisos, forma) no se le aplican: éste tiene las suyas, abajo.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const ARCHIVO = path.join(ROOT, '.github', 'workflows', 'site-image.yml');
const { check, WORKFLOWS } = require(path.join(ROOT, 'scripts', 'ci', 'check-public-workflow.js'));
const read = () => fs.readFileSync(ARCHIVO, 'utf8');
/** Las líneas de código (sin vacías ni comentarios). */
const codigo = (t) => t.split('\n').filter((l) => l.trim() && !/^\s*#/.test(l));
/** Las reglas propias, con su id; [] = cumple. */
function rotas(t) {
  const r = [];
  for (const b of check(t)) if (['pull-request-target', 'uses-by-sha'].includes(b.rule)) r.push(b.rule);
  const on = t.match(/^on:\n((?: {2}.*\n|\n)*)/m);
  const bloque = on ? on[1] : '';
  // sólo cuando termina el que numera, sobre main: la imagen es de la última versión numerada
  if (bloque.trimEnd() !== '  workflow_run:\n    workflows: [version-tag]\n    types: [completed]\n    branches: [main]') r.push('disparador');
  if (/pull_request/.test(t) || !/^ {4}if: github\.event\.workflow_run\.conclusion == 'success'$/m.test(t)) r.push('disparador');
  const perms = [...t.matchAll(/^( *)permissions:/gm)];
  const PERMISOS = 'permissions:\n  contents: read\n  packages: write\n  id-token: write\n  attestations: write\n';
  if (perms.length !== 1 || perms[0][1] !== '' || !t.includes(PERMISOS) || /^permissions:\n(?: {2}\S.*\n){5}/m.test(t)) r.push('permisos');
  // el contexto de secretos sólo como `secrets.GITHUB_TOKEN`: cualquier otra forma de nombrarlo (por índice, entero con
  // toJSON, o el contexto suelto) puede sacar otro secreto del repo
  const usos = [...t.matchAll(/\bsecrets\b(.{0,20})/g)].map((x) => x[1]);
  if (usos.some((u) => !/^\.GITHUB_TOKEN\b/.test(u))) r.push('secretos');
  return [...new Set(r)];
}

test('T1 Imagen_SoloDespuesDeNumerarEnMain @story-2.30 @ac-1 @ac-2', () => {
  const t = read();
  assert.deepStrictEqual(rotas(t), [], 'el workflow cumple sus reglas');
  assert.doesNotMatch(t, /pull_request/, 'ni pull_request ni pull_request_target');
  // copias alteradas que tienen que salir rojas
  assert.ok(rotas(t.replace('on:\n', 'on:\n  pull_request:\n')).includes('disparador'), 'correr en pull_request');
  assert.ok(rotas(t.replace('on:\n', 'on:\n  push:\n    branches: [main]\n')).includes('disparador'), 'en cada push: ese commit no tiene número');
  assert.ok(rotas(t.replace('    branches: [main]', '    branches: [main, dev]')).includes('disparador'), 'otra rama');
  assert.ok(rotas(t.replace("    if: github.event.workflow_run.conclusion == 'success'\n", '')).includes('disparador'), 'con el que numera en rojo');
  assert.match(fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'version-tag.yml'), 'utf8'), /^name: version-tag$/m, 'el que se espera se llama así');
  // el control de la lista cerrada de workflows lo conoce
  assert.ok(WORKFLOWS.includes('site-image.yml'), 'check-public-workflow.js lo tiene en su lista de workflows conocidos');
});

test('T2 Imagen_PermisosYAccionesFijadas @story-2.30 @ac-2', () => {
  const t = read();
  for (const l of codigo(t).filter((x) => /uses:/.test(x))) assert.match(l, /uses: [\w.-]+\/[\w.-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/, `fijada por el sha con el tag: ${l}`);
  assert.ok(rotas(t.replace('permissions:\n  contents: read', 'permissions: write-all\npermissions_viejo:\n  contents: read')).includes('permisos'), 'write-all');
  assert.ok(rotas(t.replace('  attestations: write\n', '  attestations: write\n  actions: write\n')).includes('permisos'), 'un permiso de más');
  assert.ok(rotas(t.replace(/uses: actions\/checkout@[0-9a-f]{40} # v[\d.]+/, 'uses: actions/checkout@v7')).includes('uses-by-sha'), 'una acción por tag');
  assert.ok(rotas(t.replace('${{ secrets.GITHUB_TOKEN }}', '${{ secrets.OTRO }}')).includes('secretos'), 'otro secreto');
  assert.ok(rotas(t.replace('${{ secrets.GITHUB_TOKEN }}', "${{ secrets['SITE_MAILBOX_SAS'] }}")).includes('secretos'), 'un secreto por índice');
  assert.ok(rotas(t.replace('${{ secrets.GITHUB_TOKEN }}', '${{ toJSON(secrets) }}')).includes('secretos'), 'todos los secretos con toJSON');
  assert.match(t, /\$\{\{ secrets\.GITHUB_TOKEN \}\}/, 'el token del workflow para empujar la imagen');
});

test('T3 Imagen_EtiquetasSinLatestYNombreDelContexto @story-2.30 @ac-1', () => {
  const t = read();
  // ninguna etiqueta `latest` (el `ubuntu-latest` del corredor no es una etiqueta de la imagen, ni el guion
  // `latest-release.js` que lee `stable`)
  assert.doesNotMatch(codigo(t).filter((l) => !/runs-on:/.test(l)).join('\n').replace(/latest-release\.js/g, ''), /latest/, 'nunca latest');
  assert.doesNotMatch(t, /ghcr\.io\/[a-z0-9-]+\//i, 'ningún ghcr.io/<org>/ escrito');
  assert.match(t, /IMAGEN="ghcr\.io\/\$\{GITHUB_REPOSITORY,,\}"/, 'el nombre sale del contexto, en minúsculas');
  assert.match(t, /-t "\$\{IMAGEN\}:\$\{VERSION\}"/);
  assert.match(t, /-t "\$\{IMAGEN\}:sha-\$\{COMMIT\}" "\$\{IMAGEN\}@\$\{HUELLA\}"/);
  // el Dockerfile del sitio pasa por la pieza común, y el build arma con su copia (T-1959)
  assert.match(t, /--file scripts\/site\/Dockerfile /);
  assert.match(t, /-f "\$RUNNER_TEMP\/sitio\/Dockerfile"/);
  assert.match(t, /uses: actions\/attest-build-provenance@[0-9a-f]{40} # v\d+\.\d+\.\d+/, 'la constancia de origen');
  assert.match(t, /subject-digest: \$\{\{ steps\.imagen\.outputs\.huella \}\}/);
  assert.match(t, /push-to-registry: true/);
});

test('T3b Imagen_VersionDelMergeYFirmaConLaSesionAbierta @story-2.30 @ac-1', () => {
  const t = read();
  // la versión es la última etiqueta v<número> de main, nunca el piso de version.json, y se arma ESE commit
  assert.doesNotMatch(t, /require\('\.\/version\.json'\)/, 'la versión no sale de version.json');
  const elegir = (t.match(/ULTIMA=\$\(.*\)\n\s*COMMIT=.*\n\s*VERSION=.*\n/) || [])[0];
  assert.ok(elegir, 'los renglones que eligen la versión');
  // los renglones tal cual del workflow, en un repo de juguete: la más alta que main contiene, sin las de afuera ni las anotadas
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'site-image-'));
  try {
    const run = (cmd, args) => require('child_process').spawnSync(cmd, args, { cwd: dir, encoding: 'utf8', env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: path.join(dir, 'sin-config'), GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_DATE: '2030-01-15T12:00:00Z', GIT_COMMITTER_DATE: '2030-01-15T12:00:00Z' } });
    const git = (...a) => { const r = run('git', ['-c', 'maintenance.auto=false', '-c', 'user.name=lab', '-c', 'user.email=lab@example.invalid', '-c', 'commit.gpgsign=false', ...a]); assert.strictEqual(r.status, 0, r.stderr); return r.stdout.trim(); };
    const commit = (m) => { git('commit', '-q', '--allow-empty', '-m', m); return git('rev-parse', 'HEAD'); };
    git('init', '-q', '-b', 'main');
    commit('a'); git('tag', 'v2030.01.16.9');
    const buena = commit('b'); git('tag', 'v2030.01.16.10');
    commit('punta'); git('tag', '-a', '-m', 'a mano', 'v2030.01.16.11');
    git('checkout', '-q', '-b', 'otra'); commit('afuera'); git('tag', 'v2030.01.17.1'); git('checkout', '-q', 'main');
    const r = run('bash', ['-c', `set -euo pipefail\n${elegir}echo "$COMMIT $VERSION"`]);
    assert.strictEqual(r.stdout.trim(), `${buena} 2030.01.16.10`, r.stderr);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  assert.ok(t.indexOf('git checkout --quiet --detach "$COMMIT"') > 0 && t.indexOf('git checkout --quiet --detach "$COMMIT"') < t.indexOf('docker build -f'), 'se arma el commit numerado, no la punta');
  assert.match(t, /printf '\{ "version": "%s", "image": "%s" \}\\n' "\$VERSION" "\$IMAGEN" > \.tycon-release\.json/, 'la versión viaja adentro de la imagen');
  // sin ninguna versión no se publica una imagen con otro número: se dice y no se firma
  assert.match(t, /::warning::main no tiene ninguna versión numerada/);
  assert.match(t, /echo "publicar=no" >> "\$GITHUB_OUTPUT"\n {12}exit 0/);
  assert.match(t, /attest-build-provenance@[0-9a-f]{40} # v[\d.]+\n {8}if: steps\.imagen\.outputs\.publicar == 'si'/);
  // la firma se sube con la sesión del registro abierta: el cierre va después, en su propio paso, pase lo que pase
  const firma = t.indexOf('actions/attest-build-provenance@');
  const cierre = t.indexOf('docker logout ghcr.io');
  assert.ok(firma > 0 && cierre > firma, 'docker logout después de la firma');
  assert.strictEqual(t.split('docker logout').length - 1, 1, 'una sola vez');
  assert.match(t, /- name: Cerrar la sesión del registro\n {8}if: always\(\)\n {8}run: docker logout ghcr\.io/);
  // y la imagen trae ese archivo: el Dockerfile lo copia y el contexto lo deja pasar
  assert.match(fs.readFileSync(path.join(ROOT, 'scripts', 'site', 'Dockerfile'), 'utf8'), /^COPY version\.json\* \.tycon-release\.json\* \.\/$/m);
  assert.match(fs.readFileSync(path.join(ROOT, 'scripts', 'site', 'Dockerfile.dockerignore'), 'utf8'), /^!\.tycon-release\.json$/m);
});

// 🔴 Falla con: una versión que queda sin imagen firmada y relanzar dice «ya está», o un corte de red leído como «no existe».
test('T3d Imagen_RelanzarReparaLaFirma_YUnCorteNoEsNoExiste', () => {
  const t = read();
  // los renglones tal cual del workflow, con lo que contesta docker en cada caso
  const pregunta = (t.match(/if HAY=\$\(docker manifest inspect "\$\{IMAGEN\}:sha-\$\{COMMIT\}" 2>&1\); then\n[\s\S]*?\n\s*case "\$HAY" in .* esac\n/) || [])[0];
  assert.ok(pregunta, 'los renglones que preguntan si la versión ya tiene imagen');
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'site-image-'));
  const preguntar = (rc, contesta) => {
    const r = require('child_process').spawnSync('bash', ['-c', `set -euo pipefail\ndocker() { printf '%s\\n' "$CONTESTA"; return ${rc}; }\n${pregunta}echo ARMA`], { cwd: dir, encoding: 'utf8', env: { PATH: process.env.PATH, IMAGEN: 'ghcr.io/acme/arnes', COMMIT: 'abc', VERSION: '2030.01.16.10', GITHUB_OUTPUT: 'salida', CONTESTA: contesta } });
    return { rc: r.status, arma: /^ARMA$/m.test(r.stdout), out: r.stdout + r.stderr };
  };
  try {
    const esta = preguntar(0, '{ "schemaVersion": 2 }');
    assert.deepStrictEqual([esta.rc, esta.arma], [0, false], `con su imagen no arma otra: ${esta.out}`);
    assert.strictEqual(fs.readFileSync(path.join(dir, 'salida'), 'utf8'), 'publicar=no\n');
    for (const no of ['manifest unknown', 'no such manifest: ghcr.io/acme/arnes:sha-abc']) assert.deepStrictEqual([preguntar(1, no).rc, preguntar(1, no).arma], [0, true], `no está, se arma: ${no}`);
    for (const corte of ['failed to configure transport: error pinging v2 registry: dial tcp: lookup ghcr.io: no such host', 'Get "https://ghcr.io/v2/acme/arnes/manifests/sha-abc": denied', '']) {
      const r = preguntar(1, corte);
      assert.deepStrictEqual([r.rc, r.arma], [1, false], `no se sabe, no se publica: ${corte}`);
      assert.match(r.out, /::error::no pude preguntar si la versión 2030\.01\.16\.10 ya tiene su imagen/);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  // la etiqueta por la que pregunta se pone una sola vez y al final: después de firmar, verificar y mover stable
  const marca = t.indexOf('imagetools create -t "${IMAGEN}:sha-${COMMIT}"');
  assert.ok(marca > t.indexOf('imagetools create -t "${IMAGEN}:stable"') && marca > t.indexOf('gh attestation verify'), 'va al final');
  assert.strictEqual(codigo(t).filter((l) => l.includes(':sha-$')).length, 2, 'sólo la pregunta y la marca: ni el build ni el push la ponen');
  const paso6 = paso(t, 'Marcar la versión como publicada');
  assert.match(paso6, /\n {8}if: steps\.imagen\.outputs\.publicar == 'si' && steps\.firma\.outcome == 'success'\n/);
  assert.match(paso6, /\n {10}COMMIT: \$\{\{ steps\.imagen\.outputs\.commit \}\}\n/);
  assert.match(t, /echo "commit=\$\{COMMIT\}" >> "\$GITHUB_OUTPUT"/);
});

test('T3c Imagen_EscaneoQueFrenaAntesDePublicar_YBaseFijada @story-2.30 @ac-1', () => {
  const t = read();
  // Trivy fijado por versión Y por huella (una etiqueta sola se puede mover)
  const trivy = (t.match(/TRIVY="([^"]+)"/) || [])[1] || '';
  // del espejo público, no del registro de origen: sin cuenta, éste corta con «429 Too Many Requests» (T-1460)
  assert.match(trivy, /^public\.ecr\.aws\/aquasecurity\/trivy:\d+\.\d+\.\d+@sha256:[0-9a-f]{64}$/, `Trivy del espejo, por versión y huella: ${trivy}`);
  // frena con una HIGH o CRITICAL que tenga arreglo; las sin arreglo, aviso
  assert.match(t, /--severity HIGH,CRITICAL/);
  assert.match(t, /"\$\{ESCANEAR\[@\]\}" --ignore-unfixed --exit-code 1\n/, 'el escaneo que frena');
  assert.match(t, /::warning::\$\{SIN_ARREGLO\} vulnerabilidad\(es\) HIGH o CRITICAL sin arreglo publicado/, 'las sin arreglo se avisan');
  // el orden: armar → escanear → iniciar sesión → publicar (nada se sube si el escaneo frena)
  const armar = t.indexOf('docker build -f "$RUNNER_TEMP/sitio/Dockerfile"');
  // la base baja antes por la pieza común, con su respaldo por huella, y el build arma con su copia (T-1959)
  const base = t.indexOf('bash scripts/ci/pull-pinned-image.sh --file scripts/site/Dockerfile "$RUNNER_TEMP/sitio/Dockerfile"');
  assert.ok(base > 0 && base < armar, `la base baja por la pieza común antes del build: ${base} < ${armar}`);
  const frena = t.indexOf('--ignore-unfixed --exit-code 1');
  const login = t.indexOf('docker login ghcr.io');
  const push = t.indexOf('docker push');
  assert.ok(armar > 0 && armar < frena && frena < login && login < push, `orden armar ${armar} < escanear ${frena} < login ${login} < push ${push}`);
  // la imagen le llega a Trivy como archivo: sin el socket de Docker adentro
  assert.doesNotMatch(t, /docker\.sock/);
  assert.match(t, /docker save "\$\{IMAGEN\}:\$\{VERSION\}" -o/);
  // la base, por etiqueta y huella, con los paquetes al día y sin las herramientas de paquetes de Node
  const docker = fs.readFileSync(path.join(ROOT, 'scripts', 'site', 'Dockerfile'), 'utf8');
  assert.match(docker, /^FROM public\.ecr\.aws\/docker\/library\/node:\d+\.\d+\.\d+-alpine\d+\.\d+@sha256:[0-9a-f]{64}$/m, 'la base fijada por huella, del espejo público');
  assert.equal((docker.match(/^FROM .*$/gm) || []).length, 1, 'un solo FROM: ninguna otra base baja de otro registro');
  assert.match(docker, /apk upgrade --no-cache/);
  for (const x of ['/usr/local/lib/node_modules/npm', '/usr/local/lib/node_modules/corepack', '/usr/local/bin/npx', '/usr/local/bin/yarn']) assert.ok(docker.includes(x), `la imagen saca ${x}`);
});

// Un docker de juguete: niega los registros de FAKE_DOCKER_DENY, y un `docker run` baja solo la imagen que no está
const FAKE_DOCKER = [
  '#!/bin/sh',
  'echo "$*" >> "$FAKE_DOCKER_LOG"',
  'pull() {',
  '  for d in $FAKE_DOCKER_DENY; do [ "$d" = "${1%%/*}" ] && { echo "error from registry: Data limit exceeded" >&2; return 1; }; done',
  '  echo "$1" >> "$FAKE_DOCKER_STORE"',
  '}',
  'has() { grep -qxF "$1" "$FAKE_DOCKER_STORE" 2>/dev/null; }',
  'case "$1" in',
  '  pull) pull "$2" || exit 1 ;;',
  '  image) if [ "$3" = --format ]; then has "$5" || exit 1; echo "x@${5##*@}"; else has "$3" || exit 1; fi ;;',
  '  run)',
  '    for a in "$@"; do case "$a" in */trivy:*) has "$a" || pull "$a" || exit 125 ;; esac; done',
  '    case "$*" in *"--exit-code 1"*) exit "$FAKE_SCAN_RC" ;; esac',
  '    echo \'{"Results":[]}\' ;;',
  '  login) cat > /dev/null ;;',
  'esac',
  'exit 0',
].join('\n');

// 🔴 Falla con: un solo registro corta la descarga del escáner y la imagen, ya armada, no se publica (27/12, corrida
// 52123409238); o ninguno lo da, o el escáner encuentra algo, y se publica igual.
test('T3e Imagen_ElEscanerBajaDeOtroRegistro_YSinEscanerNoSePublica @ficha-T-2340', { skip: process.platform === 'win32' ? 'el paso corre con bash, en la CI de Linux y en la Mac' : false }, () => {
  // los renglones tal cual del workflow, del escáner fijado a la publicación, con la pieza común real
  const steps = (read().match(/ {10}TRIVY="[\s\S]*?\n {10}docker push "\$\{IMAGEN\}:\$\{VERSION\}"\n/) || [])[0];
  assert.ok(steps, 'los renglones que escanean y publican');
  // también el renglón que corta el paso ante un error, el suyo: sin él, un escáner que no bajó no frenaría la publicación
  const strict = (paso(read(), 'Armar y publicar la imagen').match(/\n {8}run: \|\n {10}(set [^\n]+)\n/) || [])[1];
  assert.ok(strict, 'el paso arranca con su `set`');
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'site-image-'));
  const scan = (deny, scanRc = 0) => {
    const log = path.join(dir, 'log');
    const store = path.join(dir, 'store');
    for (const f of [log, store]) fs.rmSync(f, { force: true });
    const r = require('child_process').spawnSync('bash', ['-c', `${strict}\n${steps}`], {
      cwd: ROOT, encoding: 'utf8', timeout: 60000, windowsHide: true,
      env: { PATH: `${dir}${path.delimiter}${process.env.PATH}`, RUNNER_TEMP: dir, IMAGEN: 'ghcr.io/acme/arnes', VERSION: '2030.01.16.10', REGISTRO_TOKEN: 'x', GITHUB_ACTOR: 'lab', FAKE_DOCKER_DENY: deny, FAKE_SCAN_RC: String(scanRc), FAKE_DOCKER_LOG: log, FAKE_DOCKER_STORE: store },
    });
    const calls = fs.readFileSync(log, 'utf8').split('\n');
    return { rc: r.status, err: r.stderr, runs: calls.filter((l) => l.startsWith('run ')), published: calls.some((l) => /^(login|push) /.test(l)) };
  };
  try {
    fs.writeFileSync(path.join(dir, 'docker'), `${FAKE_DOCKER}\n`, { mode: 0o755 });
    fs.writeFileSync(path.join(dir, 'sleep'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    const pinned = (steps.match(/TRIVY="[^":]+(:[^"]+)"/) || [])[1];
    for (const [deny, source] of [['', 'public.ecr.aws/aquasecurity/trivy'], ['public.ecr.aws', 'ghcr.io/aquasecurity/trivy'], ['public.ecr.aws ghcr.io', 'docker.io/aquasec/trivy']]) {
      const r = scan(deny);
      assert.deepStrictEqual([r.rc, r.published], [0, true], `sin «${deny}» se escanea y se publica: ${r.err}`);
      assert.strictEqual(r.runs.length, 2);
      for (const l of r.runs) assert.ok(l.includes(` ${source}${pinned} image `), `el escáner, de ${source} y con la misma versión y huella: ${l}`);
    }
    const none = scan('public.ecr.aws ghcr.io docker.io');
    assert.notStrictEqual(none.rc, 0);
    assert.deepStrictEqual([none.runs, none.published], [[], false], 'ningún registro dio el escáner: no se publica nada');
    const found = scan('public.ecr.aws', 1);
    assert.deepStrictEqual([found.rc, found.published], [1, false], 'el escáner del respaldo también frena');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ── la etiqueta móvil `stable` ───────────────────────────────────────────────────────────────────────
const http = require('http');
const { spawn } = require('child_process');
/** El bloque `run:` de un paso por su nombre (sin sangría), o null. */
function paso(t, nombre) {
  const i = t.indexOf(`- name: ${nombre}`);
  if (i < 0) return null;
  const resto = t.slice(i);
  const fin = resto.slice(2).search(/\n {6}- /);
  return fin < 0 ? resto : resto.slice(0, fin + 2);
}

test('T2 2.33-Imagen_EtiquetasOciDelContexto @story-2.33 @ac-3 — las etiquetas OCI y el nombre adentro, del contexto', () => {
  // 🔴 rojo: la imagen sale sin versión legible desde el registro, o con un nombre de registro escrito en el código.
  const t = read();
  for (const [k, v] of [['version', '\\$VERSION'], ['revision', '\\$COMMIT'], ['source', '\\$\\{GITHUB_SERVER_URL\\}/\\$\\{GITHUB_REPOSITORY\\}'], ['created', '\\$CREADA']]) {
    assert.match(t, new RegExp(`--label "org\\.opencontainers\\.image\\.${k}=${v}"`), `la etiqueta OCI ${k}`);
  }
  assert.match(t, /CREADA=\$\(date -u \+%Y-%m-%dT%H:%M:%SZ\)/, 'created en UTC');
  assert.match(t, /printf '\{ "version": "%s", "image": "%s" \}\\n' "\$VERSION" "\$IMAGEN" > \.tycon-release\.json/, 'el nombre de la imagen viaja adentro');
  assert.doesNotMatch(codigo(t).join('\n'), /ghcr\.io\/[a-z0-9-]+\/[a-z0-9-]+/i, 'ningún nombre de registro escrito');
});

test('T3 2.33-Stable_SeMueveAlFinal @story-2.33 @ac-4 — stable se mueve después de firmar y verificar, antes de cerrar la sesión', () => {
  // 🔴 rojo: un `-t …:stable` en el docker build mueve la etiqueta antes del escaneo y de la firma.
  const t = read();
  assert.doesNotMatch(t, /docker build [^\n]*:stable/, 'stable nunca en el build');
  assert.doesNotMatch(t, /docker push[^\n]*:stable/, 'stable nunca se sube aparte (se apunta a la huella ya subida)');
  const firma = t.indexOf('actions/attest-build-provenance@');
  const verif = t.indexOf('gh attestation verify');
  const mover = t.indexOf('docker buildx imagetools create');
  const cierre = t.indexOf('docker logout ghcr.io');
  assert.ok(firma > 0 && verif > firma && mover > verif && cierre > mover, `el orden: firma ${firma}, verificación ${verif}, stable ${mover}, cierre ${cierre}`);
  assert.match(t, /gh attestation verify "oci:\/\/\$\{IMAGEN\}@\$\{HUELLA\}" --repo "\$GITHUB_REPOSITORY"/);
  assert.match(t, /docker buildx imagetools create -t "\$\{IMAGEN\}:stable" "\$\{IMAGEN\}@\$\{HUELLA\}"/, 'sin volver a subir capas: la misma huella');
});

test('T4 2.33-Stable_NoSeMueveSiFallaLaFirma @story-2.33 @ac-4 — mover stable depende de la publicación, la firma y la verificación', () => {
  const t = read();
  const verif = paso(t, 'Verificar la firma de la imagen');
  const mover = paso(t, 'Mover stable a la imagen nueva');
  assert.ok(verif && mover, 'los dos pasos existen');
  assert.match(verif, /\n {8}id: firma\n/);
  assert.match(verif, /\n {8}if: steps\.imagen\.outputs\.publicar == 'si'\n/);
  assert.match(mover, /\n {8}if: steps\.imagen\.outputs\.publicar == 'si' && steps\.firma\.outcome == 'success'\n/, 'sólo con la verificación en verde (y por lo tanto la firma y la publicación)');
  assert.match(mover, /GITHUB_STEP_SUMMARY/, 'el resumen del workflow dice qué pasó con stable');
});

/** Un registro de juguete: el token anónimo, el manifiesto de `stable` (o 404) y su configuración con la etiqueta. */
async function registro({ stable = null } = {}) {
  const config = stable ? JSON.stringify({ config: { Labels: { 'org.opencontainers.image.version': stable } } }) : null;
  const dConfig = config ? `sha256:${require('crypto').createHash('sha256').update(config).digest('hex')}` : null;
  const srv = http.createServer((req, res) => {
    if (req.url.startsWith('/token')) { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"token":"anonimo"}'); return; }
    if (req.headers.authorization !== 'Bearer anonimo') { res.writeHead(401); res.end(); return; }
    if (/\/manifests\/stable$/.test(req.url)) {
      if (!stable) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type': 'application/vnd.docker.distribution.manifest.v2+json', 'docker-content-digest': `sha256:${'b'.repeat(64)}` });
      res.end(JSON.stringify({ schemaVersion: 2, mediaType: 'application/vnd.docker.distribution.manifest.v2+json', config: { digest: dConfig } }));
      return;
    }
    if (dConfig && req.url.endsWith(`/blobs/${dConfig}`)) { res.writeHead(200); res.end(config); return; }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${srv.address().port}`, cerrar: () => new Promise((r) => srv.close(r)) };
}
const decidir = (args) => new Promise((resolve) => {
  const p = spawn(process.execPath, [path.join(ROOT, 'scripts', 'site', 'latest-release.js'), 'stable-decision', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  p.on('close', (status) => resolve({ status, out }));
});

test('T5 2.33-Stable_NuncaRetrocede @story-2.33 @ac-5 — sin stable la crea; mayor la mueve; igual o menor la deja y lo dice', async () => {
  // 🔴 rojo: una corrida vieja (re-ejecutada a mano) devuelve stable a una versión anterior y todos los sitios bajan.
  for (const [actual, nueva, esperado] of [[null, '2026.10.18.7', 'crear'], ['2026.10.18.7', '2026.10.18.8', 'mover'], ['2026.10.18.7', '2026.10.18.7', 'queda'], ['2026.10.18.7', '2026.10.17.40', 'queda']]) {
    const reg = await registro({ stable: actual });
    try {
      const r = await decidir(['--image', 'ghcr.io/acme/arnes', '--version', nueva, '--registry-url', reg.base]);
      assert.strictEqual(r.status, 0, r.out);
      assert.match(r.out, new RegExp(`^decision=${esperado}$`, 'm'), `${actual} → ${nueva}: ${r.out}`);
      if (esperado === 'queda') assert.match(r.out, /no es mayor que la de stable/);
    } finally { await reg.cerrar(); }
  }
  // sin poder leer stable no se mueve a ciegas: sale distinto de 0 y lo dice
  const r = await decidir(['--image', 'ghcr.io/acme/arnes', '--version', '2026.10.18.8', '--registry-url', 'http://127.0.0.1:9']);
  assert.notStrictEqual(r.status, 0);
  assert.match(r.out, /no se pudo leer stable/);
  assert.match(read(), /node scripts\/site\/latest-release\.js stable-decision --image "\$IMAGEN" --version "\$VERSION"/, 'el workflow decide con esta orden');
});

test('T6 2.33-SinNumero_NoPublicaNiMueve @story-2.33 @ac-6 — un commit sin número no publica ni mueve stable', () => {
  const t = read();
  assert.match(t, /echo "publicar=no" >> "\$GITHUB_OUTPUT"\n {12}exit 0/);
  for (const n of ['Verificar la firma de la imagen', 'Mover stable a la imagen nueva']) assert.match(paso(t, n), /if: steps\.imagen\.outputs\.publicar == 'si'/, `${n} no corre sin número`);
});

test('T4b 2.33-Rev_StableDiceQuePasoYLaFirmaEsDeEsteWorkflow @story-2.33 @ac-4 — el motivo de un rojo y de un «queda» se ve', () => {
  const t = read();
  assert.match(t, /\|\| \{ echo "\$SALIDA"; echo "::error::stable no se movió/, 'sin poder leer stable: el paso falla con el motivo a la vista');
  assert.match(t, /echo "::warning::stable no se movió/, 'un «queda» (igual, menor o incomparable) deja un aviso');
  assert.match(t, /--signer-workflow "\$\{GITHUB_REPOSITORY\}\/\.github\/workflows\/site-image\.yml"/, 'la firma tiene que ser de este workflow');
  assert.match(t, /--label "tycon\.image=site"/, 'la etiqueta con la que harness.js update reconoce la imagen del sitio');
});

test('T7 SiteImageWorkflow_LaSondaCorreAntesDePublicar @story-2.61.1 @ac-2 — la pestaña Cómo trabaja arma su modelo dentro de la imagen antes del escaneo', () => {
  const t = read();
  const armar = t.indexOf('docker build -f "$RUNNER_TEMP/sitio/Dockerfile"');
  const enImagen = t.search(/docker run --rm -v "\$PWD\/scripts\/tests\/lib:\/app\/scripts\/tests\/lib:ro" "\$\{IMAGEN\}:\$\{VERSION\}" node \/app\/scripts\/tests\/lib\/how-it-works-probe\.js/);
  const enArbol = t.search(/docker run --rm -v "\$PWD:\/arbol:ro" "\$\{IMAGEN\}:\$\{VERSION\}" node \/arbol\/scripts\/tests\/lib\/how-it-works-probe\.js \/arbol/);
  const escanear = t.indexOf('TRIVY=');
  assert.ok(armar > 0 && enImagen > armar && enArbol > armar, 'la sonda corre dentro de la imagen recién armada y en el checkout');
  assert.ok(enImagen < escanear && enArbol < escanear, 'antes del escaneo y de publicar: una imagen rota no se publica');
  // las dos salidas tienen que ser iguales; distinto, el paso falla con el motivo a la vista
  assert.match(t, /\[ "\$SONDA_IMAGEN" = "\$SONDA_ARBOL" \] \|\| \{ echo "::error::la pestaña Cómo trabaja no arma en la imagen lo mismo que en el árbol/, 'distinto, frena');
  assert.match(t, /set -euo pipefail/, 'una sonda que falla corta el paso');
  // iguales y rotas también frena: la de la imagen tiene que terminar sin problemas (un {error} no lo hace)
  const guarda = t.match(/case "\$SONDA_IMAGEN" in \*'"problems":\[\]\}'\) ;; \*\) echo "::error::[^"]*"; exit 1 ;; esac/);
  assert.ok(guarda && t.indexOf(guarda[0]) < escanear, 'rota en los dos lados también frena, antes del escaneo');
  // el renglón tal cual del workflow, corrido con bash
  const pasa = (salida) => require('child_process').spawnSync('bash', ['-c', guarda[0]], { env: { PATH: process.env.PATH, SONDA_IMAGEN: salida }, encoding: 'utf8' }).status === 0;
  assert.strictEqual(pasa('{"error":"x"}'), false, 'un error igual en los dos lados no pasa');
  assert.strictEqual(pasa('{"steps":[],"controls":[],"packs":[],"problems":["guides no se pudo leer"]}'), false, 'con problemas no pasa');
  // sana: la salida real de la sonda sobre este árbol
  const real = require('child_process').spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'tests', 'lib', 'how-it-works-probe.js'), ROOT], { encoding: 'utf8' });
  assert.strictEqual(real.status, 0, real.stderr);
  assert.strictEqual(pasa(real.stdout.trim()), true, 'la salida real de la sonda, sana, pasa');
});

test('T21 SiteImage_CopiesNightlyCall @story-4.15 @ac-16 — la pestaña Aprendizajes carga instinct-model.js, que pide la llamada única', () => {
  const docker = fs.readFileSync(path.join(ROOT, 'scripts', 'site', 'Dockerfile'), 'utf8');
  const ignore = fs.readFileSync(path.join(ROOT, 'scripts', 'site', 'Dockerfile.dockerignore'), 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  assert.match(docker, /^COPY scripts\/lib\/ scripts\/lib\/$/m, 'el Dockerfile copia scripts/lib/ entera (nightly-call.js)');
  assert.match(docker, /^COPY skills\/tycon-pipeline\/scripts\/ skills\/tycon-pipeline\/scripts\/$/m, 'y skills/tycon-pipeline/scripts/ (models.js)');
  assert.ok(ignore.includes('!scripts/lib/') && ignore.includes('!skills/tycon-pipeline/scripts/'), 'el dockerignore deja pasar las dos carpetas');
  for (const l of ignore.filter((x) => !x.startsWith('!'))) {
    assert.ok(!/nightly-call|models\.js|scripts\/lib\/\*|tycon-pipeline\/scripts\/lib/.test(l), `el dockerignore no saca la llamada ni los modelos: ${l}`);
  }
  assert.ok(fs.existsSync(path.join(ROOT, 'scripts', 'lib', 'nightly-call.js')), 'la llamada única existe donde la copia la imagen');
});
