'use strict';

/**
 * control-changes-false-readings.test.js — lecturas falsas del freno de las constancias (T-1021): comandos que no
 * escriben ninguna constancia y que el freno frenaba porque leía mal qué corre.
 *
 *   · `git archive <rama> <rutas> | tar -x -C <carpeta>`: lo que trae se puede listar antes con `git ls-tree`, como el
 *     freno ya lista un archivo `.tar` que existe. Sin una constancia adentro, pasa; con una, o si no se puede listar,
 *     frena como antes.
 *   · un texto entre comillas simples que va a un `.md` y nombra un comando entre comillas invertidas o `$( … )`: ahí
 *     no corre nada.
 *   · el texto de un argumento de la herramienta de pendientes del arnés (`pending.js create --detail "…"`): la
 *     herramienta lo guarda, no lo corre.
 * Lo que sí corre (comillas dobles, un shell, `eval`, otro programa, otra copia de la herramienta) sigue frenando.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const SCRIPTS = path.resolve(__dirname, '..');
const GATE = path.join(SCRIPTS, '..', 'skills', 'tycon-pipeline', 'scripts', 'on-bash-write-gate.js');
const { sinGitDelPadre } = require(path.join(SCRIPTS, 'lib', 'clean-git-env.js'));
// la ruta de Windows dentro del comando va con `/`, como la escribe un agente: bash se come cada `\` sin comillas
const { sh, shellPath } = require('./lib/shell-path.js');
const PENDING = shellPath(path.join(SCRIPTS, 'tools', 'pending.js'));

/** Un repo con una rama `otra` que trae código, guías y una constancia. */
function repoDePrueba() {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lecturas-falsas-')));
  const env = { ...sinGitDelPadre(process.env), GIT_AUTHOR_NAME: 'p', GIT_AUTHOR_EMAIL: 'p@p', GIT_COMMITTER_NAME: 'p', GIT_COMMITTER_EMAIL: 'p@p', GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' };
  const git = (...a) => execFileSync('git', ['-c', 'maintenance.auto=false', ...a], { cwd: repo, env, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  git('init', '-q');
  for (const f of ['skills/a.js', 'guides/b.md', '.github/control-changes/c.json', '.github/workflows/w.yml']) {
    fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true });
    fs.writeFileSync(path.join(repo, f), 'x');
  }
  git('add', '-A');
  git('commit', '-qm', 'x');
  git('branch', 'otra');
  fs.mkdirSync(path.join(repo, 'sub'));
  return repo;
}

function corredor(repo) {
  const gate = require(GATE);
  return (command) => {
    // la carpeta temporal de la sesión no está en el entorno del freno: `$T` armado con ella cae en el repo
    const antes = process.env.CLAUDE_JOB_DIR;
    delete process.env.CLAUDE_JOB_DIR;
    try {
      return gate.handle({ tool_name: 'Bash', tool_input: { command }, cwd: repo, session_id: 'prueba' }, { stateDir: path.join(repo, '.estado'), installedRoots: [] });
    } finally { if (antes !== undefined) process.env.CLAUDE_JOB_DIR = antes; }
  };
}

const frena = (r) => !!(r && r.block);
const motivo = (r) => (r && r.block ? String(r.block).split('\n').join(' / ') : '');

// la suite corre con su propia casa: el freno lee las ejecuciones abiertas de la casa, y las de la máquina de quien
// corre la prueba cambian lo que decide (T-2166)
const { ponerCarpetaPersonal } = require(path.join(SCRIPTS, '..', 'skills', 'tycon-pipeline', 'scripts', 'tests', 'lib', 'fake-home.js'));
const testHome = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lecturas-falsas-casa-')));
const restoreHome = ponerCarpetaPersonal(testHome);
test.after(() => { restoreHome(); fs.rmSync(testHome, { recursive: true, force: true }); });

// 🔴 Falla con (T-1021, caso 2): `git archive origin/main <rutas sin .github> | tar -x -C $T` frenaba con «no se puede
// ver si trae una constancia»: el freno no listaba lo que llega por la entrada. Lo que trae `git archive` se lista con
// `git ls-tree`; lo que no se puede listar sigue frenando.
test('Constancias_GitArchiveATar_SeListaAntes', () => {
  const repo = repoDePrueba();
  try {
    const correr = corredor(repo);
    const pasan = [
      'T=$CLAUDE_JOB_DIR/tmp/main-tree && git archive otra skills guides | tar -x -C $T',
      'git archive otra skills guides | tar -x -C sub',
      'git archive otra -- skills | tar -xf - -C sub',
      'git archive --format=tar --prefix=copia/ otra skills | tar -x -C sub',
      sh`git -C ${repo} archive otra guides | tar -x -C sub`,
      'git archive otra .github/workflows | tar -x -C sub',
    ];
    for (const c of pasan) { const r = correr(c); assert.ok(!frena(r), `pasa: ${c}: ${motivo(r)}`); }
    const frenan = [
      // trae una constancia
      'git archive otra .github | tar -x -C sub',
      'git archive otra | tar -x -C sub',
      'git archive otra skills .github/control-changes | tar -x -C sub',
      'git archive --prefix=.github/control-changes/ otra guides | tar -x -C sub',
      'T=$CLAUDE_JOB_DIR/tmp/main-tree && git archive otra | tar -x -C $T',
      // no se puede listar: otro repo, un comodín, una variable, archivos agregados, otra salida, la entrada cambiada
      'git archive --remote=srv:repo otra skills | tar -x -C sub',
      "git archive otra 'sk*' | tar -x -C sub",
      'git archive $REF skills | tar -x -C sub',
      'git archive --add-file=falta.json otra skills | tar -x -C sub',
      'git archive -o falta.tar otra skills | tar -x -C sub',
      'git archive otra skills | tar -x -C sub < falta.tar',
      'GIT_DIR=/otro/.git git archive otra skills | tar -x -C sub',
      'git --git-dir=/otro/.git archive otra skills | tar -x -C sub',
      'git archive otra skills | gzip -d | tar -x -C sub',
      '{ git archive otra skills; cat falta.tar; } | tar -x -C sub',
      'git archive falta-esta-rama skills | tar -x -C sub',
      // tar con otra carpeta de destino que la del único `-C` (el pase adversarial): lo listado cae en otro lado
      'git archive otra skills | tar -x -C sub --one-top-level=.github/control-changes',
      'git archive otra skills | tar -x --one-top-level=.github/control-changes',
      'git archive otra skills | tar -x -C sub -C ../.github/control-changes',
      'git archive otra skills | tar -x -C sub --directory=../.github/control-changes',
      'git archive otra skills | tar -xP -C sub',
      'git archive otra skills | tar -x -C sub skills/a.js --to-command=sh',
      // una redirección de entrada del grupo que contiene al tar gana a la tubería (segunda vuelta del pase)
      'git archive otra skills | { tar -x -C sub; } < falta.tar',
      'git archive otra skills | { tar -x -C sub; } 0< falta.tar',
      'git archive otra skills | ( tar -x -C sub ) < falta.tar',
      'git archive otra skills | { tar -x -C sub; }',
      // un formato que pasa por un programa que la configuración del repo puede cambiar
      'git archive --format=tgz otra skills | tar -x -C sub',
      'git archive --format zip otra skills | tar -x -C sub',
    ];
    for (const c of frenan) assert.ok(frena(correr(c)), `frena: ${c}`);
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
});

// 🔴 Falla con (T-1021, caso 3): `printf '<texto>' >> notas.md` con el texto entre comillas simples que nombra
// `git archive … | tar -x …` entre comillas invertidas o `$( … )` frenaba: entre comillas simples nada de eso corre. Las
// comillas dobles, un shell, `eval` o un `$'…'` siguen frenando.
test('Constancias_TextoEntreComillasSimplesAUnMd_NoCorre', () => {
  const repo = repoDePrueba();
  try {
    const correr = corredor(repo);
    const pasan = [
      "printf '- (2) `git archive origin/main skills | tar -x -C $T`: el freno no lista\\n' >> notas.md",
      "printf '- (2) $(git archive origin/main skills | tar -x -C $T): no lista\\n' >> notas.md",
      "printf '%s\\n' 'el caso: `git archive otra skills | tar -x -C sub` y `.github/control-changes`' >> notas.md",
      "echo 'nota: `tar -xf falta.tar -C sub`' >> notas.md && echo listo",
    ];
    for (const c of pasan) { const r = correr(c); assert.ok(!frena(r), `pasa: ${c}: ${motivo(r)}`); }
    const frenan = [
      // entre comillas dobles, la sustitución corre (también con comillas simples adentro de las dobles)
      'printf "- `tar -xf falta.tar -C sub`\\n" >> notas.md',
      'printf "- $(tar -xf falta.tar -C sub)\\n" >> notas.md',
      "printf \"'`tar -xf falta.tar -C sub`'\" >> notas.md",
      // el texto va a un programa que lo corre
      "printf '`tar -xf falta.tar -C sub`' | sh",
      "eval '`tar -xf falta.tar -C sub`'",
      "bash -c 'printf x; tar -xf falta.tar -C sub'",
      // fuera de las comillas simples, corre
      "printf 'a' `tar -xf falta.tar -C sub` >> notas.md",
      "printf 'a'$(tar -xf falta.tar -C sub)'b' >> notas.md",
      // un valor entre comillas simples que el shell vuelve a expandir después (el pase adversarial)
      "x='$(tar -xf falta.tar -C sub)'; echo \"${x@P}\"",
      "x='$(tar -xf falta.tar -C sub)'; echo \"${(e)x}\"",
      "x='`tar -xf falta.tar -C sub`'; printf '%s' \"${x@P}\"",
      // un subíndice de arreglo que el shell evalúa (printf -v, test -v, [ -v ]): la tercera vuelta del pase
      "printf -v 'a[$(tar -xf falta.tar -C sub)]' hola",
      "test -v 'a[$(tar -xf falta.tar -C sub)]'",
      "[ -v 'a[`tar -xf falta.tar -C sub`]' ]",
      "x='$(tar -xf falta.tar -C sub)'; echo listo",
      // la opción de printf escrita con comillas o barra (la quinta vuelta del pase)
      "printf '-v' 'a[$(tar -xf falta.tar -C sub)]' x",
      "printf \"-v\" 'a[$(tar -xf falta.tar -C sub)]' x",
      "printf \\-v 'a[$(tar -xf falta.tar -C sub)]' x",
      "printf -'v' 'a[`tar -xf falta.tar -C sub`]' x",
      "printf ''-v 'a[$(tar -xf falta.tar -C sub)]' x",
      "printf -- '-v' 'a[$(tar -xf falta.tar -C sub)]' x",
      // una primera palabra que el shell expande a la opción (la sexta vuelta del pase)
      "printf $V 'a[$(tar -xf falta.tar -C sub)]' x",
      "printf -[v] 'a[$(tar -xf falta.tar -C sub)]' x",
      "printf ~ 'a[$(tar -xf falta.tar -C sub)]' x",
    ];
    for (const c of frenan) assert.ok(frena(correr(c)), `frena: ${c}`);
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
});

// 🔴 Falla con (T-1021, caso 4): `node pending.js create --detail "…"` con un detalle que describe el caso 2 frenaba:
// el texto de un argumento se leía como comando. La herramienta de pendientes del arnés lo guarda; no lo corre. Otra
// copia de la herramienta, `node` con opciones, una variable delante o una sustitución que corre siguen frenando.
test('Constancias_DetalleDeUnPendiente_NoCorre', () => {
  const repo = repoDePrueba();
  try {
    const correr = corredor(repo);
    const detalle = '"(2) git archive origin/main skills | tar -x -C $T: no lista y frena con «no se puede ver si trae una constancia» (.github/control-changes)"';
    const pasan = [
      `node ${PENDING} create --title "lecturas falsas" --detail ${detalle}`,
      sh`cd ${repo} && node ${PENDING} create --title x --detail ${detalle} && echo listo`,
    ];
    for (const c of pasan) { const r = correr(c); assert.ok(!frena(r), `pasa: ${c}: ${motivo(r)}`); }
    const otra = path.join(repo, 'otra-copia');
    fs.mkdirSync(path.join(otra, 'scripts', 'tools'), { recursive: true });
    fs.writeFileSync(path.join(otra, 'scripts', 'tools', 'pending.js'), '');
    const frenan = [
      `node ${PENDING} create --detail "$(tar -xf falta.tar -C sub)"`,
      `node ${PENDING} create --detail "\`tar -xf falta.tar -C sub\`"`,
      sh`node ${path.join(otra, 'scripts', 'tools', 'pending.js')} create --detail "tar -xf falta.tar -C sub"`,
      `node --require ./x.js ${PENDING} create --detail "tar -xf falta.tar -C sub"`,
      `NODE_OPTIONS=--require=./x.js node ${PENDING} create --detail "tar -xf falta.tar -C sub"`,
      `node ${PENDING} create --detail "tar -xf falta.tar -C sub" | sh`,
      'node -e "require(\'child_process\').execSync(process.argv[1])" "tar -xf falta.tar -C sub"',
      // la casa cambiada antes en el comando: el shell corre otro guion (el pase adversarial)
      // casa-de-prueba: el HOME= de abajo es el texto del comando que se le da al freno; no corre ni cambia la casa
      'HOME=/tmp/otra; node $HOME/.tycon/harness/scripts/tools/pending.js create --detail "tar -xf falta.tar -C sub"',
      'printf -v HOME /tmp/otra; node ~/.tycon/harness/scripts/tools/pending.js create --detail "tar -xf falta.tar -C sub"',
      // otra variable que cambia qué `node` corre o qué carga, asignada antes (la cuarta vuelta del pase)
      `PATH=/tmp/x:$PATH; node ${PENDING} create --detail "tar -xf falta.tar -C sub"`,
      `PATH=/tmp/x:$PATH && node ${PENDING} create --detail "tar -xf falta.tar -C sub"`,
      `NODE_OPTIONS=--require=./x.js; node ${PENDING} create --detail "tar -xf falta.tar -C sub"`,
    ];
    for (const c of frenan) assert.ok(frena(correr(c)), `frena: ${c}`);
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
});

// 🔴 Falla con (T-1087): `tar -xOf copia.tar scripts/hooks/x.js > <carpeta temporal>/x.js` desde un repo frenaba «trae
// una constancia»: el freno leía que el archivo entero caía en el repo, y la copia traía pruebas con «control-changes»
// en el nombre. `-O` (`--to-stdout`) no escribe ningún archivo: lo que escribe es la redirección, que se mira aparte.
// Una constancia como destino (redirección, `tee`, `cp`, `mv`), `tar` sin `-O`, la `O` como valor de `-C` o con una
// opción que corre un programa siguen frenando.
test('Constancias_TarALaSalida_NoEscribeEnElRepo', () => {
  const repo = repoDePrueba();
  const carpeta = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lab-tar-salida-')));
  const lab = shellPath(carpeta);
  try {
    for (const f of ['scripts/hooks/guard.js', 'scripts/tests/control-changes-x.test.js']) {
      fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true });
      fs.writeFileSync(path.join(repo, f), 'x');
    }
    // el archivo va por su nombre, desde su carpeta: el tar de Git lee `C:` en el valor de `-f` como otro equipo
    execFileSync('tar', ['-cf', 'copia.tar', '-C', shellPath(repo), 'scripts', '.github'], { cwd: carpeta, stdio: 'ignore', windowsHide: true });
    const T = `${lab}/copia.tar`;
    const correr = corredor(repo);
    const pasan = [
      `tar -xOf ${T} scripts/hooks/guard.js > ${lab}/guard.js`,
      `tar -xf ${T} -O scripts/hooks/guard.js > ${lab}/guard.js`,
      `tar --to-stdout -xf ${T} scripts/hooks/guard.js > ${lab}/guard.js`,
      `tar xOf ${T} scripts/hooks/guard.js > ${lab}/guard.js`,
      `bsdtar -xOf ${T} scripts/hooks/guard.js | head -5`,
    ];
    for (const c of pasan) { const r = correr(c); assert.ok(!frena(r), `pasa: ${c}: ${motivo(r)}`); }
    const frenan = [
      `tar -xf ${T}`,
      `tar -xf ${T} scripts/tests`,
      // la `O` pegada a `-C` es la carpeta «O», dentro del repo
      `tar -xCO -f ${T}`,
      `tar -xOf ${T} --to-command='sh -c x'`,
      `tar -xOf ${T} --use-compress-program=sh`,
      `tar -xf ${T} --exclude -O`,
      `tar -xf ${T} -- .github -O`,
      `tar -xOf ${T} .github/control-changes/c.json > .github/control-changes/c.json`,
      `tar -xOf ${T} .github/control-changes/c.json | tee .github/control-changes/c.json`,
      // la vuelta desde la carpeta temporal a una constancia
      `cp ${lab}/c.json .github/control-changes/c.json`,
      `mv ${lab}/c.json .github/control-changes/c.json`,
    ];
    for (const c of frenan) assert.ok(frena(correr(c)), `frena: ${c}`);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
    fs.rmSync(lab, { recursive: true, force: true });
  }
});

test('Constancias_TarALaSalida_LeeLasLetras', () => {
  const { aLaSalida } = require(path.join(SCRIPTS, '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'bash-gate-archives.js'));
  for (const args of [['-xOf', 'a.tar'], ['xOf', 'a.tar'], ['-x', '-O', '-f', 'a.tar'], ['--to-stdout', '-xf', 'a.tar'], ['-xvOf', 'a.tar']]) {
    assert.strictEqual(aLaSalida('tar', args), true, args.join(' '));
  }
  const noSalen = [
    ['-xf', 'a.tar'], ['-xfO.tar'], ['-xCO', '-f', 'a.tar'], ['-xf', 'a.tar', 'O'],
    ['-xOf', 'a.tar', '--to-command=sh'], ['-xOf', 'a.tar', '-I', 'sh'], ['-xOI', 'sh', '-f', 'a.tar'],
    // abreviadas, que GNU tar acepta (la revisión de Fable)
    ['-xOf', 'a.tar', '--use-compress-prog=sh'], ['-xOf', 'a.tar', '--verb'],
    // «-O» como valor de otra opción o como nombre después de `--`: tar escribe a disco (la revisión de Fable)
    ['-xf', 'a.tar', '--exclude', '-O'], ['-xf', 'a.tar', '-C', '-O'], ['-xf', 'a.tar', '-X', '-O'], ['-xf', 'a.tar', '-T', '-O'],
    ['-xf', 'a.tar', '-b', '-O'], ['-xf', 'a.tar', '--', '.github', '-O'], ['-x', '-f', '-O'],
    // bsdtar deja de leer opciones en el primer nombre; una palabra que cambia el shell puede ser cualquier opción
    ['-xf', 'a.tar', '.github', '-O'], ['-xf', 'a.tar', '$(echo --exclude)', '-O'], ['-xf', 'a.tar', '$X', '-O'],
    ['-xf', 'a.tar', '`echo --`', '.github', '-O'],
    // el valor de la `f` que el shell puede borrar: el `-O` de después pasa a ser el archivo
    ['-xf', '$E', '-O'], ['-xf', '$(true)', '-O'], ['xf', '$E', '-O'], ['-x', '--file', '$E', '-O'], ['-xf', '', '-O'], ['-xOf'],
  ];
  for (const args of noSalen) {
    assert.strictEqual(aLaSalida('tar', args), false, args.join(' '));
  }
  assert.strictEqual(aLaSalida('unzip', ['-xOf', 'a.zip']), false);
});

// 🔴 Falla con (T-1140): las suites copiaban el árbol con `( … tar cf - … ) | ( cd "$1" && tar xf - )` y, con un byte
// distinto de main, el freno las frenaba: «no se puede ver si trae una constancia». Copian con
// scripts/tests/lib/copy-tree.sh. Un `tar | tar` que extrae en el repo sigue frenando; uno al laboratorio de la suite,
// no (`Constancias_TarAlLaboratorioDeLaSuite_Pasa`).
test('Constancias_SuitesDelInstaladorCambiadas_SePuedenCorrer', () => {
  const repo = repoDePrueba();
  try {
    const correr = corredor(repo);
    fs.mkdirSync(path.join(repo, 'scripts', 'tests'), { recursive: true });
    const cambiada = (nombre, renglon) => {
      fs.writeFileSync(path.join(repo, 'scripts', 'tests', nombre), `${fs.readFileSync(path.join(__dirname, nombre), 'utf8')}\n${renglon}\n`);
      return `bash scripts/tests/${nombre} > /dev/null 2>&1`;
    };
    for (const nombre of ['harness-uninstall.test.sh', 'harness-tools.test.sh', 'harness-plan.test.sh', 'harness-update.test.sh',
      'legacy-names-install.test.sh', 'installer-ps1.test.sh', 'bench-git-deterministic.test.sh']) {
      const r = correr(cambiada(nombre, '# cambiada'));
      assert.ok(!frena(r), `pasa: ${nombre}: ${motivo(r)}`);
    }
    // una suite de ésas que escribe una constancia sigue frenando (con la más corta: cada lectura de una larga tarda 2 s)
    for (const escribe of [
      "echo '{}' > .github/control-changes/nueva.json",
      'cp /tmp/nueva.json .github/control-changes/nueva.json',
      '( cd /tmp/falsa && tar cf - .github ) | tar xf -',
    ]) {
      assert.match(motivo(correr(cambiada('bench-git-deterministic.test.sh', escribe))), /nueva\.json|tar xf -/, `frena: ${escribe}`);
    }
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
});

// 🔴 Falla con (T-1141): una suite que copia el árbol a su laboratorio con un `tar | tar` frenaba con «no se puede ver si
// trae una constancia» apenas era distinta de main: la carpeta de destino es una variable que el guion arma con `mktemp
// -d` (asignada varias veces, con una subcarpeta, pasada a una función), y el freno la resolvía contra el repo.
test('Constancias_TarAlLaboratorioDeLaSuite_Pasa', () => {
  const repo = repoDePrueba();
  try {
    const correr = corredor(repo);
    fs.mkdirSync(path.join(repo, 'scripts', 'tests'), { recursive: true });
    const guion = (nombre, texto) => {
      fs.writeFileSync(path.join(repo, 'scripts', 'tests', nombre), `${texto}\n`);
      return `bash scripts/tests/${nombre}`;
    };
    // las suites del arnés que copian así, con un renglón distinto de main
    for (const nombre of ['harness-profile.test.sh', 'harness-parity.test.sh', 'profile-equivalence.test.sh', 'installer-ps1-codex-only.test.sh',
      'claude-md-blocks.test.sh', 'installer-shared-pieces.test.sh']) {
      const r = correr(guion(nombre, `${fs.readFileSync(path.join(__dirname, nombre), 'utf8')}\n# cambiada`));
      assert.ok(!frena(r), `pasa: ${nombre}: ${motivo(r)}`);
    }
    const pasan = [
      'LAB=$(mktemp -d); mkdir -p "$LAB/a"\nLAB=$(mktemp -d)\ntar -C sub -cf - . | tar -C "$LAB/tree" -xf -',
      'T="$(mktemp -d "${TMPDIR:-/tmp}/x.XXXXXX")" && T="$(cd "$T" && pwd -P)"\nCLONE="$T/clone"\n( cd sub && tar cf - . ) | ( cd "$CLONE" && tar xf - )',
      'T=$(mktemp -d)\ncopia() { # copia <dir>\n  ( cd sub && tar cf - . ) | ( cd "$1" && tar xf - )\n}\nA="$T/a"; copia "$A"\ncopia "$T/b"',
      'T=$(mktemp -d)\nfor f in "$T"/*; do echo "$f"; done\nD="$T/eq/repo"\ntar -C sub -cf - . | tar -xf - -C "$D"',
    ];
    for (const [i, t] of pasan.entries()) { const r = correr(guion(`pasa-${i}.test.sh`, t)); assert.ok(!frena(r), `pasa: ${t}: ${motivo(r)}`); }
    const frenan = [
      // la carpeta puede ser el repo: otra asignación, un `read`, un `for` que la cambia, un `cd` sin subcarpeta
      'LAB=$(mktemp -d)\nLAB=.\ntar -C sub -cf - . | tar -C "$LAB/tree" -xf -',
      'LAB=$(mktemp -d)\nread -r LAB < lista\ntar -C sub -cf - . | tar -C "$LAB/tree" -xf -',
      'for LAB in . sub; do tar -C sub -cf - . | tar -C "$LAB/tree" -xf -; done',
      'T=$(mktemp -d)\n( cd sub && tar cf - . ) | ( cd "$T" && tar xf - )',
      'T=$(mktemp -d)\nD="$T/../sub"\n( cd sub && tar cf - . ) | ( cd "$D" && tar xf - )',
      'T=$(mktemp -d "$PWD/x.XXXXXX")\ntar -C sub -cf - . | tar -C "$T/a" -xf -',
      'D="$X/repo"\ntar -C sub -cf - . | tar -xf - -C "$D"',
      // la función también se llama con una carpeta que no es del laboratorio
      'T=$(mktemp -d)\ncopia() {\n  ( cd sub && tar cf - . ) | ( cd "$1" && tar xf - )\n}\ncopia "$T/a"\ncopia "$PWD/b"',
      // el mismo `tar` también sin el `cd` delante
      'T=$(mktemp -d)\n( cd sub && tar cf - . ) | ( cd "$T/a" && tar xf - )\n( cd sub && tar cf - . ) | tar xf - )',
      // otra asignación en el mismo renglón, entre comillas, un `select`, o un `shift` en la función (revisión de Fable)
      'LAB=$(mktemp -d) || LAB=.\ntar -C sub -cf - . | tar -C "$LAB/tree" -xf -',
      'T=$(mktemp -d); D="$T/a"; D=sub\ntar -C sub -cf - . | tar -xf - -C "$D"',
      'LAB=$(mktemp -d)\nexport "LAB=$PWD"\ntar -C sub -cf - . | tar -C "$LAB/tree" -xf -',
      'LAB=$(mktemp -d)\nselect LAB in . sub; do break; done\ntar -C sub -cf - . | tar -C "$LAB/tree" -xf -',
      'T=$(mktemp -d)\ncopia() {\n  shift\n  ( cd sub && tar cf - . ) | ( cd "$1" && tar xf - )\n}\ncopia "$T/a" "$PWD/b"',
    ];
    for (const [i, t] of frenan.entries()) assert.ok(frena(correr(guion(`frena-${i}.test.sh`, t))), `frena: ${t}`);
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
});

// 🔴 Falla con (T-1142): una copia de carpeta con un origen que no se puede ver pasaba, y la CI la miraba recién después:
// una `.github` o `.tycon` copiada adentro de un repo, o el contenido entero de una carpeta (`"$V/."`, `"$V/"`) copiado a
// la raíz de un repo, pueden traer constancias. Una subcarpeta cualquiera, un archivo, o una copia a otra subcarpeta o a
// una carpeta temporal siguen pasando.
test('Constancias_CopiaDeCarpetaSinOrigen_Frena', () => {
  const repo = repoDePrueba();
  try {
    const correr = corredor(repo);
    const frenan = [
      'cp -R "$F/.github" .',
      'V="$(mktemp -d)"; cp -R "$V/.github" .',
      'V="$(mktemp -d)"; cp -R "$V/." .',
      'V="$(mktemp -d)"; rsync -a "$V/" ./',
      'cp -R "$F" .',
      'cp -R "$F/.tycon" sub/',
    ];
    for (const c of frenan) assert.ok(frena(correr(c)), `frena: ${c}`);
    const pasan = [
      'cp -R "$F/scripts" .',
      'cp "$F/plantilla.md" .',
      'cp -R "$F/." sub/',
      'cp -R /tmp/no-existe/x .',
      'V=$(mktemp -d); cp -R "$V/." "$V/copia"',
      // mover o enlazar no es copiar una carpeta entera, y un comodín no trae una carpeta con punto (revisión de Fable)
      'mv "$F" .',
      'ln -s "$X" .',
      'mv build/* .',
      'cp -r plantillas/* .',
    ];
    for (const c of pasan) assert.ok(!frena(correr(c)), `pasa: ${c} — ${motivo(correr(c))}`);
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
});

// 🔴 Falla con (T-1955): en Windows, una palabra `/a` de un guion (la expresión `/a medias/` de una suite) se leía como
// la carpeta `\a` de la unidad de node, que en la CI es la de arriba del repo (`D:\a`): el freno la recorría entera y
// frenaba por lo que había adentro, y daba por existente la primera parte de `"$V/a"`. Bash la lee como la unidad `A:`.
// Se mide en las tres plataformas haciéndose pasar por Windows: qué ruta se mira en el disco.
test('Windows_PalabraSinUnidad_SeLeeComoLaLeeBash', () => {
  const lib = path.join(SCRIPTS, '..', 'skills', 'tycon-pipeline', 'scripts', 'lib');
  const io = require(path.join(lib, 'story-gate-io.js'));
  const { carpetaTemporal } = require(path.join(lib, 'bash-gate-archives.js'));
  require(path.join(lib, 'path-shape.js'));
  require(path.join(lib, 'path-resolver.js'));
  const nodeRoot = path.join(path.parse(process.cwd()).root, 'a');
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  const { existsSync, statSync } = fs;
  const Module = require('module');
  const load = Module._load;
  const cwd = process.cwd();
  const emptyDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lecturas-falsas-raiz-')));
  const seen = [];
  try {
    process.chdir(emptyDir);
    Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
    // la carpeta `\a` de la unidad de node existe, como en la CI
    fs.existsSync = (p) => p === nodeRoot || existsSync(p);
    fs.statSync = (p, ...rest) => { seen.push(String(p)); return statSync(p, ...rest); };
    assert.ok(carpetaTemporal('V=$(mktemp -d)', '"$V/a"'), '"$V/a" con V temporal es del laboratorio');
    assert.strictEqual(io.primeraGraveSinCarril(['/a']), null);
    assert.ok(!seen.includes('/a'), `miró /a en la unidad de node: ${seen.join(', ')}`);
    assert.ok(seen.includes('A:\\'), `no miró A:\\ (${seen.join(', ')})`);
    // 🔴 Falla con: la pieza de rutas que no carga tira abajo el freno, en vez de dejarlo decidir
    Module._load = function (p, ...rest) { if (p.endsWith('path-shape.js')) throw new Error('roto: path-shape.js'); return load.call(this, p, ...rest); };
    seen.length = 0;
    assert.strictEqual(io.primeraGraveSinCarril(['/a']), null);
    assert.ok(seen.includes('/a'), `sin la pieza, mira la ruta como viene escrita (${seen.join(', ')})`);
    assert.strictEqual(carpetaTemporal('V=$(mktemp -d)', '"$V/zz"'), null, 'sin la pieza, no cuenta como temporal');
  } finally {
    Module._load = load;
    Object.defineProperty(process, 'platform', platform);
    Object.assign(fs, { existsSync, statSync });
    process.chdir(cwd);
    fs.rmSync(emptyDir, { recursive: true, force: true });
  }
});
