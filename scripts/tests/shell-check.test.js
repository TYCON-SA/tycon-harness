'use strict';
/**
 * shell-check.test.js — los guiones de shell leídos antes de correr: shellcheck con línea de base, las formas de bash 4
 * y los `|| true` sin motivo en los guiones de control.
 *
 *   T1  Shell_NewWarning_Red — un aviso nuevo de shellcheck da rojo con archivo, renglón y código
 *   T2  Shell_InBaseline_Green — el mismo aviso, ya en la línea de base, no frena
 *   T3  Shell_UpdateRefusesIncrease — `update` no sube la línea de base sin --allow-increase
 *   T4  Shell_Bash4Form_Red — `${x,,}` en código da rojo; en un comentario o entre comillas simples, no
 *   T6  Shell_NoShellcheck_NotReviewed — sin shellcheck, u otra versión: sale 4 («no revisado») y con --ci sale 3
 *   T6d Shell_NoShellcheck_OwnRulesStillRed — sin shellcheck, bash 4 y «tolera» se miden igual: un hallazgo sale 1 (T-2149)
 *   T7  Shell_RealTree_BaselineGreen — el árbol del repo contra su línea de base: verde, sin SC2154, y cada regla con su motivo
 *   T8  Tolerate_NewOrTrue_Red — un `|| true` nuevo en un guion de control frena sin `# tolera:`; con la marca, no
 *   T9  Tolerate_OldLines_Green — los `|| true` de antes no cuentan: sólo los renglones que cambian
 *   T16 PreCommit_Shell_QuietAndFast — sin .sh calla; con diez, termina en menos de 3 s
 *   T5  Shell_Bash32Parse_NotOtherBash — un intérprete que no es bash 3.2 no mide nunca en verde
 *   T5c Shell_Bash32Parse_Real — `bash -n` con un bash 3.2 de verdad: verde si todos se leen, rojo con el archivo si uno no
 *   T5b Shell_Bash32_MismaHuellaDeOtraFuente — la imagen bajada de un respaldo se usa sólo con la misma huella (T-1782)
 *   (T17 vive en public-ci.test.sh)
 *
 * 🔴 Falla con: un aviso nuevo que pasa, uno viejo que frena, una forma de bash 4 que pasa, un `|| true` nuevo sin
 *    motivo que pasa, o un «no pude mirar» que sale verde.
 * Las pruebas que necesitan shellcheck usan el de la máquina con la versión de build/shellcheck/version, y T5c el bash
 * 3.2 de /bin/bash (macOS) o la imagen de bash 3.2 que baja el workflow. Sin ellos quedan pendientes («no medido»,
 * t.todo) y la suite lo dice al final; la CI los instala también en las partes de suites, así que ahí se miden. En Windows
 * la noche baja shellcheck, y T5c se saltea: ahí no hay un bash 3.2.
 * stable-data: repos de juguete con su propio git en el temporal; sin red.
 * tmp-de-la-maquina: los `/tmp/…` son texto de guiones de juguete que el control lee; ninguno se corre ni escribe ahí.
 * reloj: lo que se prueba es de reloj: que el tope corte un programa colgado (con margen: 85 s), y los 3 s del criterio de T16.
 * 0 deps (node:test).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
// en Windows Node no lanza un guion sin extensión: cada herramienta de juguete lleva su .exe al lado (fuera de Windows no hace nada)
const { windowsShim } = require('./lib/fake-tool.js');

const ROOT = path.join(__dirname, '..', '..');
// bash 3.2 por su huella (public-ci.sh): su copia de public.ecr.aws
const BASH32_ECR = 'public.ecr.aws/docker/library/bash:3.2@sha256:cf0cad9724a4ef6abc3a94e83bb3b7622770ed3063f4a4827339c0ab62d2b643';
const SCRIPT = path.join(ROOT, 'scripts', 'ci', 'shell-check.js');
const PINNED = fs.readFileSync(path.join(ROOT, 'build', 'shellcheck', 'version'), 'utf8').trim();
const lib = () => require(SCRIPT);

// Sin el shellcheck fijado (o sin un bash 3.2 en /bin/bash) esos casos quedan pendientes y lo dicen: no cuentan como
// verdes ni tiran la corrida de una máquina sin herramientas (la de las suites portables de la CI), como la referencia de
// shfmt en shell-readers-differential. Los mide cada máquina con shellcheck antes de guardar (test-changed --lane).
let skipped = 0;
process.on('exit', () => { if (skipped) console.log(`no medido shell-check: ${skipped} caso(s) sin shellcheck ${PINNED} o sin bash 3.2 (quedan pendientes)`); });

function realShellcheck() {
  for (const dir of String(process.env.PATH || '').split(path.delimiter).concat(['/opt/homebrew/bin', '/usr/local/bin'])) {
    const p = path.join(dir, process.platform === 'win32' ? 'shellcheck.exe' : 'shellcheck');
    if (!fs.existsSync(p)) continue;
    const r = spawnSync(p, ['--version'], { encoding: 'utf8' });
    const m = /^version:\s*(\S+)/m.exec(r.stdout || '');
    if (m && m[1] === PINNED) return p;
  }
  return null;
}
function needsShellcheck(t) {
  const p = realShellcheck();
  if (!p) { skipped++; t.todo(`no medido: sin shellcheck ${PINNED} en el PATH`); return null; }
  return p;
}

const tmp = (t, p = 'shell-check-') => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
};
const put = (dir, rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
const git = (dir, ...a) => {
  const r = spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=lab@example.invalid', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`);
  return r.stdout;
};
function toyRepo(t, { baseline = {}, files = {}, version = PINNED } = {}) {
  const d = tmp(t);
  git(d, 'init', '-q', '-b', 'main');
  put(d, 'build/shellcheck/version', `${version}\n`);
  put(d, 'build/shellcheck/baseline.json', JSON.stringify({ version: 1, files: baseline }, null, 2) + '\n');
  for (const [rel, text] of Object.entries(files)) put(d, rel, text);
  git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', 'base');
  return d;
}
function run(args, { cwd, bin, env = {} } = {}) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args, ...(bin ? ['--shellcheck', bin] : [])], {
    cwd, encoding: 'utf8', timeout: 120000,
    env: { ...process.env, ...env },
  });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}
const stage = (d, rel, text) => { put(d, rel, text); git(d, 'add', rel); };
const UNASSIGNED = '#!/usr/bin/env bash\necho "$no_asignada"\n';

test('@story-10.13 @ac-1 T1 Shell_NewWarning_Red — un aviso nuevo de shellcheck da rojo con archivo, renglón y código', (t) => {
  const bin = needsShellcheck(t); if (!bin) return;
  const d = toyRepo(t);
  stage(d, 'scripts/lib/nuevo.sh', UNASSIGNED);
  const r = run(['check', '--staged', '--root', d], { cwd: d, bin });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /scripts\/lib\/nuevo\.sh:2:\d+\s+SC2154/);
  assert.match(r.out, /← renglón del cambio/);
});

test('@story-10.13 @ac-2 T2 Shell_InBaseline_Green — el mismo aviso, ya en la línea de base, no frena', (t) => {
  const bin = needsShellcheck(t); if (!bin) return;
  const d = toyRepo(t, { baseline: { 'scripts/lib/nuevo.sh': { SC2154: 1 } } });
  stage(d, 'scripts/lib/nuevo.sh', UNASSIGNED);
  const r = run(['check', '--staged', '--root', d], { cwd: d, bin });
  assert.equal(r.code, 0, r.out);
});

test('@story-10.13 @ac-2 T3 Shell_UpdateRefusesIncrease — `update` no sube la línea de base sin --allow-increase', (t) => {
  const bin = needsShellcheck(t); if (!bin) return;
  const d = toyRepo(t, { files: { 'scripts/lib/nuevo.sh': UNASSIGNED } });
  const before = fs.readFileSync(path.join(d, 'build/shellcheck/baseline.json'), 'utf8');
  const r = run(['update', '--root', d], { cwd: d, bin });
  assert.equal(r.code, 1, r.out);
  assert.equal(fs.readFileSync(path.join(d, 'build/shellcheck/baseline.json'), 'utf8'), before);
  const r2 = run(['update', '--allow-increase', '--root', d], { cwd: d, bin });
  assert.equal(r2.code, 0, r2.out);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(d, 'build/shellcheck/baseline.json'), 'utf8')).files, { 'scripts/lib/nuevo.sh': { SC2154: 1 } });
  // bajar, siempre: arreglado el aviso, `update` baja la cuenta sin pedir permiso
  fs.writeFileSync(path.join(d, 'scripts/lib/nuevo.sh'), '#!/usr/bin/env bash\necho hola\n');
  assert.equal(run(['update', '--root', d], { cwd: d, bin }).code, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(d, 'build/shellcheck/baseline.json'), 'utf8')).files, {});
});

test('@story-10.13 @ac-2 T3b Shell_RenameCarriesBaseline — un guion que se mueve con `git mv` se lleva su línea de base', (t) => {
  const bin = needsShellcheck(t); if (!bin) return;
  const d = toyRepo(t, { baseline: { 'scripts/lib/viejo.sh': { SC2154: 1 } }, files: { 'scripts/lib/viejo.sh': UNASSIGNED } });
  git(d, 'mv', 'scripts/lib/viejo.sh', 'scripts/lib/nuevo.sh');
  const r = run(['check', '--staged', '--root', d], { cwd: d, bin });
  assert.equal(r.code, 0, r.out);
});

test('@story-10.13 @ac-5 T6b Shell_EmptyExitOne_NotMeasured — shellcheck que sale 1 sin decir nada no miró: nunca verde', (t) => {
  const fake = path.join(tmp(t, 'sc-mudo-'), 'shellcheck');
  fs.writeFileSync(fake, `#!/bin/sh\n[ "$1" = --version ] && { echo "version: ${PINNED}"; exit 0; }\nexit 1\n`, { mode: 0o755 });
  windowsShim(fake);
  const d = toyRepo(t, { files: { 'scripts/lib/a.sh': '#!/usr/bin/env bash\necho a\n' } });
  const r = run(['check', '--ci', '--root', d], { cwd: d, bin: fake });
  assert.equal(r.code, 3, r.out);
  assert.match(r.out, /salió 1 sin decir qué encontró/);
});

test('@story-10.13 @ac-3 T4 Shell_Bash4Form_Red — una forma de bash 4 en código da rojo; en un comentario o entre comillas simples, no', (t) => {
  const { bash4Findings } = lib();
  assert.equal(bash4Findings('x="${y,,}"\n').length, 1);
  assert.equal(bash4Findings('x=${y^^}\n').length, 1);
  assert.equal(bash4Findings('declare -A m\n').length, 1);
  assert.equal(bash4Findings('  local -n ref=$1\n').length, 1);
  assert.equal(bash4Findings('mapfile -t a < f\n').length, 1);
  assert.equal(bash4Findings('cmd |& tee log\n').length, 1);
  assert.equal(bash4Findings('# nada de ${v,,} ni declare -A\n').length, 0);
  assert.equal(bash4Findings("re='[;|&]|&&'\n").length, 0);
  assert.equal(bash4Findings('echo "a |& b"\n').length, 0);
  assert.equal(bash4Findings('declare -a lista\n').length, 0);
  assert.equal(bash4Findings("echo '${y,,}'\n").length, 0, 'entre comillas simples es texto');
  assert.equal(bash4Findings('declare -r -A m=()\n').length, 1, 'la A en un segundo grupo de opciones');
  assert.equal(bash4Findings('x="${1,,}"\n').length, 1, 'un posicional');
  assert.equal(bash4Findings('x="${@^^}"\n').length, 1, 'todos los argumentos');
  assert.equal(bash4Findings('a=${!y^^}\n').length, 1, 'la indirección');
  assert.equal(bash4Findings('echo "$(mapfile -t a)"\n').length, 1, 'dentro de una sustitución entre comillas dobles');
  assert.equal(bash4Findings('x=`mapfile a`\n').length, 1, 'entre comillas invertidas');
  assert.equal(bash4Findings('if x; then mapfile a; fi\n').length, 1, 'después de then');
  // lo que abre un comando también va antes de mapfile: el bash 3.2 lo parsea y recién falla al correr (pase adversarial)
  for (const s of ['if mapfile -t a < f; then :; fi', 'elif readarray a; then', 'while mapfile -t a; do :; done',
    'until mapfile a; do :; done', '! mapfile -t a < f', '{ mapfile -t a < f; }', 'case x in a) mapfile a;; esac',
    'time mapfile -t a', 'command mapfile a', 'if ! mapfile a; then :; fi',
    // con asignaciones delante, con exec o pegado a `f()` sigue siendo el comando (segundo pase)
    'FOO=1 mapfile -t a', 'IFS= mapfile -t a < f', 'LC_ALL=C readarray -t b < f', 'X="a b" mapfile a', 'exec mapfile -t a',
    'f(){ mapfile -t x; }']) {
    assert.equal(bash4Findings(`${s}\n`).length, 1, `como comando: ${s}`);
  }
  for (const s of ['echo mapfile is not available', 'grep -q mapfile file.sh', 'command -v mapfile >/dev/null', 'git log --grep readarray',
    'echo ${mapfile}', 'ifmapfile x', 'echo "while mapfile"', 'echo FOO=1 mapfile', 'x=mapfile', 'FOO=1 echo mapfile']) {
    assert.equal(bash4Findings(`${s}\n`).length, 0, `como argumento no es el comando: ${s}`);
  }
  assert.equal(bash4Findings('echo "${y^^}"\n').length, 1, 'entre comillas dobles se expande: es código');
  assert.equal(bash4Findings("[[ $a =~ ^[a-z]+$ ]] && grep -E 'x|&y' f\n").length, 0, 'una expresión regular entre comillas simples');
  const bin = needsShellcheck(t); if (!bin) return;
  const d = toyRepo(t);
  stage(d, 'scripts/lib/nuevo.sh', '#!/usr/bin/env bash\ny="${1:-}"\nx="${y,,}"\necho "$x"\n');
  const r = run(['check', '--staged', '--root', d], { cwd: d, bin });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /scripts\/lib\/nuevo\.sh:3:1\s+bash4/);
});

test('@story-10.13 @ac-4 T5 Shell_Bash32Parse_NotOtherBash — un intérprete que no es bash 3.2 no mide: nunca verde', (t) => {
  const d = toyRepo(t, { files: { 'scripts/lib/a.sh': '#!/usr/bin/env bash\necho a\n' } });
  const fake = path.join(tmp(t, 'bash5-'), 'bash');
  fs.writeFileSync(fake, '#!/bin/sh\necho "bash 5.2.15(1)-release"\nexit 0\n', { mode: 0o755 });
  windowsShim(fake);
  const r = run(['parse', '--bash', fake, '--root', d], { cwd: d });
  assert.equal(r.code, 3, r.out);
  assert.match(r.out, /no es bash 3\.2: bash 5\.2/);
});

// El bash 3.2 es el de la Mac, y la imagen que lo trae es de Linux: el Docker de la máquina de Windows de la CI no la corre.
const NO_BASH32 = process.platform === 'win32' ? 'en Windows no hay bash 3.2: es el de la Mac, y la imagen que lo trae es de Linux' : false;

test('@story-10.13 @ac-4 T5c Shell_Bash32Parse_Real — con un bash 3.2 de verdad: verde si todos se leen, rojo con el archivo si uno no', { skip: NO_BASH32 }, (t) => {
  const d = toyRepo(t, { files: { 'scripts/lib/a.sh': '#!/usr/bin/env bash\necho a\n' } });
  // en Linux (la CI) /bin/bash no es 3.2: ahí lee la imagen de bash 3.2 que baja el workflow, la misma que usa el paso
  // shell de public-ci.sh (de ahí se toma, para que sea una sola)
  const v = spawnSync('/bin/bash', ['-c', 'echo $BASH_VERSION'], { encoding: 'utf8' }).stdout || '';
  // bash 3.2 de su copia en public.ecr.aws, tal cual y nada más (T-1706)
  const imgs = [...new Set(fs.readFileSync(path.join(ROOT, 'scripts', 'ci', 'public-ci.sh'), 'utf8').match(/[\w./-]*bash:3\.2@sha256:[0-9a-f]+/g) || [])];
  // la imagen es del repo, no de la máquina: si public-ci.sh cambió de forma y no se encuentra, es un rojo, no un pendiente
  assert.deepEqual(imgs, [BASH32_ECR], `public-ci.sh nombra bash 3.2 así: ${imgs.join(', ') || 'de ninguna forma'}`);
  let how = null;
  if (/^3\.2\./.test(v)) how = ['--bash', '/bin/bash'];
  else {
    // la que esté bajada, con su nombre o con su huella desde otra fuente (el respaldo del workflow, T-1782: parse la
    // encuentra igual); con el servicio de docker colgado, ninguna (el tope corta la pregunta)
    const porHuella = (img) => (spawnSync('docker', ['images', '--digests', '--format', '{{.Repository}}@{{.Digest}}'], { encoding: 'utf8', timeout: 20000 }).stdout || '')
      .split('\n').some((l) => !l.startsWith('<none>@') && l.trim().endsWith(img.slice(img.indexOf('@'))));
    const bajada = imgs.find((img) => spawnSync('docker', ['image', 'inspect', img], { encoding: 'utf8', timeout: 20000 }).status === 0 || porHuella(img));
    if (bajada) how = ['--docker', bajada];
  }
  if (!how) { skipped++; t.todo('no medido: sin bash 3.2 en /bin/bash ni la imagen de bash 3.2'); return; }
  assert.equal(run(['parse', ...how, '--root', d], { cwd: d }).code, 0);
  put(d, 'scripts/lib/roto.sh', '#!/usr/bin/env bash\nif true; then\n'); git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', 'roto');
  const red = run(['parse', ...how, '--root', d], { cwd: d });
  assert.equal(red.code, 1, red.out);
  assert.match(red.out, /scripts\/lib\/roto\.sh/);
});

test('@story-10.13 @ac-5 T6 Shell_NoShellcheck_NotReviewed — sin shellcheck, u otra versión: «no revisado» (4); con --ci, no medido (3)', (t) => {
  // el shellcheck que instala la CI es el de build/shellcheck/version: con otro, la CI deja estos casos pendientes y el
  // paso shell no mide. Esto corre en cualquier máquina, con o sin shellcheck
  const ci = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  const tags = [...ci.matchAll(/koalaman\/shellcheck\/releases\/download\/v([0-9][^/\s]*)\/shellcheck-v\1\.linux\.x86_64\.tar\.xz/g)].map((m) => m[1]);
  assert.ok(tags.length > 0, 'ci.yml no instala shellcheck desde su publicación con su versión');
  assert.match(ci, /echo "[0-9a-f]{64}  \$\{RUNNER_TEMP\}\/shellcheck\.tar\.xz" \| sha256sum -c -/, 'ci.yml no comprueba la suma fija del binario de shellcheck');
  assert.deepEqual([...new Set(tags)], [PINNED], `ci.yml instala shellcheck ${tags.join(', ')} y build/shellcheck/version dice ${PINNED}`);
  // la noche de Windows, en sus dos trabajos con suites: la misma versión, y la suma comprobada antes de abrir el archivo
  const night = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'windows-nightly.yml'), 'utf8');
  const zips = [...night.matchAll(/koalaman\/shellcheck\/releases\/download\/v([0-9][^/\s]*)\/shellcheck-v\1\.zip/g)].map((m) => m[1]);
  assert.deepEqual(zips, [PINNED, PINNED], `windows-nightly.yml instala shellcheck ${zips.join(', ') || 'de ninguna forma'} y build/shellcheck/version dice ${PINNED}`);
  assert.equal((night.match(/echo "[0-9a-f]{64} {2}\$\{RUNNER_TEMP\}\/shellcheck\.zip" \| sha256sum -c -\n\s+mkdir [^\n]+\n\s+"\$\{SYSTEMROOT\}\/System32\/tar\.exe" -xf /g) || []).length, 2, 'windows-nightly.yml no comprueba la suma de shellcheck antes de abrirlo');
  const d = toyRepo(t);
  stage(d, 'scripts/lib/nuevo.sh', '#!/usr/bin/env bash\necho hola\n');
  const none = path.join(d, 'no-esta', 'shellcheck');
  const r = run(['check', '--staged', '--root', d], { cwd: d, bin: none });
  assert.equal(r.code, 4, r.out);
  assert.match(r.out, /no revisado: no encuentro shellcheck/);
  assert.doesNotMatch(r.out, /✅/);
  assert.equal(run(['check', '--staged', '--ci', '--root', d], { cwd: d, bin: none }).code, 3);
  // la segunda mitad pide el shellcheck fijado: sin él, el salteo se cuenta (NO MEDIDO), no pasa callado
  const bin = needsShellcheck(t); if (!bin) return;
  const old = toyRepo(t, { version: '0.1.0' });
  stage(old, 'scripts/lib/nuevo.sh', '#!/usr/bin/env bash\necho hola\n');
  const r2 = run(['check', '--staged', '--root', old], { cwd: old, bin });
  assert.equal(r2.code, 4, r2.out);
  assert.match(r2.out, /cuenta distinto que la 0\.1\.0/);
});

test('@ficha-T-2149 T6d Shell_NoShellcheck_OwnRulesStillRed — sin shellcheck, las formas de bash 4 y la regla «tolera» se miden igual: sale 1', (t) => {
  // la línea de base trae avisos de shellcheck que sin él no se ven: no son «más altos que lo que hay» ni verdes
  const d = toyRepo(t, { baseline: { 'scripts/lib/viejo.sh': { SC2154: 2 } }, files: { 'scripts/lib/viejo.sh': UNASSIGNED } });
  const none = path.join(d, 'no-esta', 'shellcheck');
  stage(d, 'scripts/hooks/freno.sh', '#!/usr/bin/env bash\nrm -f /tmp/x || true\n');
  stage(d, 'scripts/lib/nuevo.sh', '#!/usr/bin/env bash\nx=HOLA\necho "${x,,}"\n');
  const r = run(['check', '--staged', '--root', d], { cwd: d, bin: none });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /scripts\/hooks\/freno\.sh:2\s+tolera/);
  assert.match(r.out, /scripts\/lib\/nuevo\.sh:3:\d+\s+bash4/);
  assert.match(r.out, /no revisado: no encuentro shellcheck/);
  // con lo propio limpio: la parte de shellcheck sigue «no revisada» (4), sin verde, y la línea de base no se lee vieja
  stage(d, 'scripts/hooks/freno.sh', '#!/usr/bin/env bash\nrm -f /tmp/x || true   # tolera: el archivo puede no estar\n');
  stage(d, 'scripts/lib/nuevo.sh', '#!/usr/bin/env bash\necho hola\n');
  const clean = run(['check', '--staged', '--root', d], { cwd: d, bin: none });
  assert.equal(clean.code, 4, clean.out);
  assert.match(clean.out, /no revisado: no encuentro shellcheck/);
  assert.match(clean.out, /bash 4 y la regla «tolera».*sin nada nuevo/);
  assert.doesNotMatch(clean.out, /✅|más alta que lo que hay/);
  // en la CI todo sigue como hoy: sin shellcheck es «no medido» (3)
  stage(d, 'scripts/hooks/freno.sh', '#!/usr/bin/env bash\nrm -f /tmp/x || true\n');
  assert.equal(run(['check', '--staged', '--ci', '--root', d], { cwd: d, bin: none }).code, 3);
  // sobre el árbol entero, sin --staged: tampoco lee la línea de base de shellcheck como vieja
  const tree = run(['check', '--root', d], { cwd: d, bin: none });
  assert.equal(tree.code, 4, tree.out);
  assert.doesNotMatch(tree.out, /más alta que lo que hay/);
});

test('@story-10.13 @ac-6 T7 Shell_RealTree_BaselineGreen — el árbol del repo contra su línea de base: verde, sin variables sin asignar, y cada regla con su motivo', (t) => {
  const base = JSON.parse(fs.readFileSync(path.join(ROOT, 'build', 'shellcheck', 'baseline.json'), 'utf8'));
  for (const [file, rules] of Object.entries(base.files)) {
    assert.equal(rules.SC2154, undefined, `${file} todavía lee una variable sin asignar`);
    for (const rule of Object.keys(rules)) assert.ok(base.motivos[rule], `la regla ${rule} está en la línea de base sin motivo`);
  }
  const bin = needsShellcheck(t); if (!bin) return;
  const r = run(['check', '--root', ROOT], { cwd: ROOT, bin });
  assert.equal(r.code, 0, r.out);
});

test('@story-10.13 @ac-7 T8 Tolerate_NewOrTrue_Red — un `|| true` nuevo en un guion de control frena sin `# tolera:`', (t) => {
  const { tolerateFindings, isControl } = lib();
  const text = 'a || true\nb 2>/dev/null   # tolera: puede no estar\n# tolera: el directorio puede no existir\nrm -r x 2>/dev/null\necho "|| true"\n';
  assert.deepEqual(tolerateFindings(text, new Set([1, 2, 4, 5])).map((f) => f.line), [1]);
  // el motivo de un renglón de código es suyo: no cubre al siguiente (segundo pase)
  assert.deepEqual(tolerateFindings('a 2>/dev/null # tolera: x\nb 2>/dev/null\nc || true\n', new Set([1, 2, 3])).map((f) => f.line), [2, 3]);
  // adentro de una sustitución de comando, entre comillas dobles, también tapa la falla
  assert.deepEqual(tolerateFindings('x="$(ls 2>/dev/null)"\ny="$(ls || true)"\nz="`ls || true`"\necho "nada || true acá"\n', new Set([1, 2, 3, 4])).map((f) => f.line), [1, 2, 3]);
  assert.ok(isControl('scripts/hooks/x.sh') && isControl('.githooks/pre-commit-checks') && isControl('scripts/install-tycon-hooks.sh'));
  assert.ok(!isControl('scripts/lib/x.sh') && !isControl('scripts/hooks/sub/x.sh'));
  const bin = needsShellcheck(t); if (!bin) return;
  const d = toyRepo(t);
  stage(d, 'scripts/hooks/freno.sh', '#!/usr/bin/env bash\nrm -f /tmp/x || true\n');
  const r = run(['check', '--staged', '--root', d], { cwd: d, bin });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /scripts\/hooks\/freno\.sh:2\s+tolera/);
  stage(d, 'scripts/hooks/freno.sh', '#!/usr/bin/env bash\nrm -f /tmp/x || true   # tolera: el archivo puede no estar\n');
  assert.equal(run(['check', '--staged', '--root', d], { cwd: d, bin }).code, 0);
  stage(d, 'scripts/lib/otro.sh', '#!/usr/bin/env bash\nrm -f /tmp/x || true\n');
  assert.equal(run(['check', '--staged', '--root', d], { cwd: d, bin }).code, 0, 'fuera de los guiones de control no se mira');
});

test('@story-10.13 @ac-8 T9 Tolerate_OldLines_Green — los `|| true` de antes no cuentan: sólo los renglones que cambian', (t) => {
  const bin = needsShellcheck(t); if (!bin) return;
  const d = toyRepo(t, { files: { 'scripts/ci/viejo.sh': '#!/usr/bin/env bash\nrm -f /tmp/a || true\nrm -f /tmp/b 2>/dev/null\necho uno\n' } });
  stage(d, 'scripts/ci/viejo.sh', '#!/usr/bin/env bash\nrm -f /tmp/a || true\nrm -f /tmp/b 2>/dev/null\necho dos\n');
  const r = run(['check', '--staged', '--root', d], { cwd: d, bin });
  assert.equal(r.code, 0, r.out);
  // con --base: una base que no resuelve no mide (nunca verde); con una que resuelve, mira desde el ancestro común
  git(d, 'commit', '-q', '-m', 'dos');
  const blind = run(['check', '--ci', '--root', d, '--base', 'no-existe'], { cwd: d, bin });
  assert.equal(blind.code, 3, blind.out);
  assert.equal(run(['check', '--ci', '--root', d, '--base', 'HEAD~1'], { cwd: d, bin }).code, 0);
});

// En Windows un git o un bash falsos que se cuelgan corren por su lanzador .exe, y el tope corta el lanzador pero no lo
// que quedó colgado debajo: ahí la prueba no los puede cortar.
const NO_FAKES = process.platform === 'win32' ? 'en Windows el tope corta el lanzador del programa falso, no lo que quedó colgado debajo' : false;
const fakeBin = (t, name, body) => {
  const f = path.join(tmp(t, 'cuelga-'), name);
  fs.writeFileSync(f, `#!/bin/sh\n${body}`, { mode: 0o755 });
  return f;
};
/** Corre con cada tope de `caps` hasta que el motivo sea `why`; todas las corridas tienen que salir «no medido» a tiempo. */
function notMeasuredInTime(args, opts, why, caps) {
  let r;
  for (const cap of caps) {
    const since = Date.now();
    r = run([...args, '--cap-ms', String(cap)], opts);
    assert.ok(Date.now() - since < 85000, `el tope no cortó (${Date.now() - since} ms)`);
    assert.equal(r.code, 3, r.out);
    assert.doesNotMatch(r.out, /✅/);
    if (why.test(r.out)) return;
  }
  assert.match(r.out, why);
}
// El tope rige también para los git de verdad de la misma corrida. Con el git colgado alcanza uno corto. Donde el colgado
// es otro programa, un git lento en una máquina cargada se puede cortar primero: se repite con uno más largo.
const HUNG_GIT = [2000];
const HUNG_OTHER = [4000, 20000];

test('@story-10.13 @ac-5 T6c Shell_HungProcess_NotMeasured — un proceso que no termina corta en su tope: no medido, nunca verde', { skip: NO_FAKES }, (t) => {
  const d = toyRepo(t, { files: { 'scripts/lib/a.sh': '#!/usr/bin/env bash\necho a\n' } });
  stage(d, 'scripts/lib/nuevo.sh', '#!/usr/bin/env bash\necho hola\n');
  const real = spawnSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  const withGit = (pattern) => ({ PATH: `${path.dirname(fakeBin(t, 'git', `case " $* " in ${pattern}) exec sleep 90 ;; esac\nexec '${real}' "$@"\n`))}${path.delimiter}${process.env.PATH}` });
  const staged = ['check', '--staged', '--root', d];
  notMeasuredInTime(staged, { cwd: d, env: withGit('*" diff "*') }, /git pasó su tope de 2 s/, HUNG_GIT);
  // una lectura que tolera la falla: cortada, no se lee como «no hay línea de base en HEAD»
  notMeasuredInTime(staged, { cwd: d, env: withGit('*" HEAD:build/shellcheck/baseline.json "*') }, /git pasó su tope de 2 s/, HUNG_GIT);
  // la misma lectura, cortada por una señal y no por el tope: tampoco contestó
  const killed = fakeBin(t, 'git', `case " $* " in *" HEAD:build/shellcheck/baseline.json "*) kill -9 $$ ;; esac\nexec '${real}' "$@"\n`);
  notMeasuredInTime(staged, { cwd: d, env: { PATH: `${path.dirname(killed)}${path.delimiter}${process.env.PATH}` } }, /a git lo cortó una señal \(SIGKILL\)/, [60000]);
  // cortado al sacar del índice lo que se revisa, no deja su carpeta temporal atrás
  const own = tmp(t, 'temporal-');
  notMeasuredInTime(staged, { cwd: d, env: { ...withGit('*" :scripts/lib/nuevo.sh "*'), TMPDIR: own } }, /git pasó su tope de 2 s/, HUNG_GIT);
  assert.deepEqual(fs.readdirSync(own), [], 'quedó una carpeta temporal');
  // shellcheck, al decir la versión y al revisar, aunque no haga caso de la señal de cortar
  const deaf = "trap '' TERM\nwhile :; do sleep 1; done\n";
  notMeasuredInTime(staged, { cwd: d, bin: fakeBin(t, 'shellcheck', deaf) }, /shellcheck pasó su tope de \d+ s/, HUNG_OTHER);
  notMeasuredInTime(staged, { cwd: d, bin: fakeBin(t, 'shellcheck', `if [ "$1" = --version ]; then echo "version: ${PINNED}"; exit 0; fi\n${deaf}`) }, /shellcheck pasó su tope de \d+ s/, HUNG_OTHER);
  notMeasuredInTime(['parse', '--bash', fakeBin(t, 'bash', deaf), '--root', d], { cwd: d }, /bash pasó su tope de \d+ s/, HUNG_OTHER);
});

// T-1782: cuando public.ecr.aws niega, el workflow baja la misma huella de otra fuente, y la imagen queda con otro nombre.
// parse la usa sólo si la huella es la misma; con otra, o sin ninguna, es «no medido», nunca verde
test('@story-10.33 T5b Shell_Bash32_MismaHuellaDeOtraFuente — la imagen de un respaldo con la misma huella se usa; con otra, no medido', { skip: NO_FAKES }, (t) => {
  const d = toyRepo(t, { files: { 'scripts/lib/a.sh': '#!/usr/bin/env bash\necho a\n' } });
  const huella = BASH32_ECR.slice(BASH32_ECR.indexOf('@') + 1);
  const log = path.join(tmp(t, 'docker-log-'), 'run.txt');
  const conDocker = (listado) => {
    const f = fakeBin(t, 'docker', [
      'case "$1" in',
      '  image) exit 1 ;;',
      `  images) printf '%s\\n' ${listado.map((l) => `'${l}'`).join(' ')}; exit 0 ;;`,
      `  run) printf '%s\\n' "$@" > '${log}'`,
      '    for a in "$@"; do case "$a" in mirror.gcr.io/*) echo "bash 3.2.57(1)-release"; exit 0 ;; esac; done',
      '    echo "Unable to find image" >&2; exit 125 ;;',
      'esac',
      'exit 1',
      '',
    ].join('\n'));
    return { PATH: `${path.dirname(f)}${path.delimiter}${process.env.PATH}` };
  };
  const ok = run(['parse', '--docker', BASH32_ECR, '--root', d], { cwd: d, env: conDocker(['<none>@<none>', `mirror.gcr.io/library/bash@${huella}`]) });
  assert.equal(ok.code, 0, ok.out);
  assert.match(ok.out, /bash 3\.2 de mirror\.gcr\.io\/library\/bash@sha256:[0-9a-f]{64}: la misma huella/);
  assert.ok(fs.readFileSync(log, 'utf8').split('\n').includes(`mirror.gcr.io/library/bash@${huella}`), 'docker run no usó la imagen del respaldo');
  // otra huella con el mismo nombre de imagen: no es la misma imagen
  const otra = run(['parse', '--docker', BASH32_ECR, '--root', d], { cwd: d, env: conDocker([`mirror.gcr.io/library/bash@sha256:${'0'.repeat(64)}`]) });
  assert.equal(otra.code, 3, otra.out);
  assert.match(otra.out, /no medido/);
  assert.ok(fs.readFileSync(log, 'utf8').split('\n').includes(BASH32_ECR), 'con otra huella tenía que pedir la imagen tal cual');
});

// Cuántas veces los programas solos puede tardar el control: además lee la línea de base y el cambio, y pide la versión
const CHECK_OVER_PROGRAMS = 3;
/** Lo que tarda acá un Node que saca `files` del índice de `d`, uno por uno, y se los pasa juntos a shellcheck. */
function bareProgramsMs(d, bin, files) {
  const code = `const { spawnSync } = require('child_process'); const [bin, ...files] = process.argv.slice(1);
for (const f of files) if (spawnSync('git', ['show', ':' + f]).status !== 0) process.exit(8);
process.exit(spawnSync(bin, ['--norc', '-s', 'bash', '-S', 'warning', '-f', 'json1', ...files]).status === 0 ? 0 : 9);`;
  const t0 = Date.now();
  const r = spawnSync(process.execPath, ['-e', code, bin, ...files], { cwd: d, encoding: 'utf8' });
  const ms = Date.now() - t0;
  assert.equal(r.status, 0, `la vara no midió nada: ${r.stderr}`);
  return ms;
}

test('@story-10.13 @ac-16 T16 PreCommit_Shell_QuietAndFast — sin .sh calla; con diez, menos de 3 s', (t) => {
  const d = toyRepo(t);
  stage(d, 'scripts/lib/x.js', 'module.exports = 1;\n');
  const quiet = run(['check', '--staged', '--root', d], { cwd: d, bin: '' });
  assert.equal(quiet.code, 0);
  assert.equal(quiet.out.trim(), '');
  const bin = needsShellcheck(t); if (!bin) return;
  for (let i = 0; i < 10; i++) stage(d, `scripts/lib/g${i}.sh`, '#!/usr/bin/env bash\nset -euo pipefail\necho "hola ${1:-}"\n');
  const files = Array.from({ length: 10 }, (_, i) => `scripts/lib/g${i}.sh`);
  const checkMs = () => {
    const t0 = Date.now();
    const r = run(['check', '--staged', '--root', d], { cwd: d, bin });
    const ms = Date.now() - t0;
    assert.equal(r.code, 0, r.out);
    return ms;
  };
  // los 3 s son en la máquina de quien commitea. En una más lenta, o que corre otras suites a la vez, el tope sale de lo
  // que tardan ahí los mismos programas sin el control, y nunca pasa de 6 s. Cuenta el mejor de tres de cada uno, medidos
  // de a pares
  let ms = checkMs(); let vara = bareProgramsMs(d, bin, files);
  const tope = () => Math.min(6000, Math.max(3000, vara * CHECK_OVER_PROGRAMS));
  for (let i = 0; i < 2 && ms >= tope(); i++) { ms = Math.min(ms, checkMs()); vara = Math.min(vara, bareProgramsMs(d, bin, files)); }
  t.diagnostic(`el control ${ms} ms, los programas solos ${vara} ms, tope ${tope()} ms`);
  assert.ok(ms < tope(), `tardó ${ms} ms (el mejor de tres): con diez guiones tiene que tardar menos de ${tope()} ms (los programas solos: ${vara} ms)`);
});
