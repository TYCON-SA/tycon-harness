'use strict';
// Correr una prueba de shell del arnés (`bash scripts/tests/x.test.sh`) no es escribir lo que sus renglones nombran: la
// prueba arma su propia casa (`HOME=$(mktemp -d)`) y escribe ahí el registro de los revisores, o tiene un `git pull`
// dentro de un texto que prueba. Si sus bytes son los de main en la misma ruta, es lo revisado: sus renglones no se leen
// como comandos de la consola (T-728, T-730). Lo demás sigue frenando: la prueba cambiada, los mismos bytes con otro
// nombre, lo escrito en el mismo comando, en un `-c` o en un heredoc, y el guion cambiado que la prueba corre.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const ORIGEN = path.join(SCRIPTS, '..', '..', '..');
// en Windows las rutas de laboratorio van al comando con `/`, como las escribe un agente: con `\` sin comillas bash las
// deshace y el freno no ve la carpeta (T-1112, lib/console-paths.js)
const { comoEnLaConsola } = require('./lib/console-paths.js');
const TEMPORALES = [os.tmpdir(), fs.realpathSync(os.tmpdir())];
const ENV = { TYCON_LEDGER_VISIBLE: undefined, TYCON_STORY_GATE: undefined, TYCON_NO_RUN_CHANGE: '1' };

function conEnv(vars, fn) {
  const antes = {};
  for (const k of Object.keys(vars)) { antes[k] = process.env[k]; if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k]; }
  try { return fn(); } finally {
    for (const k of Object.keys(vars)) { if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k]; }
  }
}

const GIT_ENV = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z', GIT_AUTHOR_NAME: 'b', GIT_AUTHOR_EMAIL: 'b@acme.test', GIT_COMMITTER_NAME: 'b', GIT_COMMITTER_EMAIL: 'b@acme.test' };
for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete GIT_ENV[k];

// el registro de corridas de los revisores, en la casa que la prueba arma (como prune.test.sh, T-730)
const ESCRIBE_EL_REGISTRO = '#!/usr/bin/env bash\nHOME="$(mktemp -d)"; export HOME\n'
  + 'mkdir -p "${HOME}/.claude/.tycon-pipeline/advisor-runs"\n'
  + 'printf \'{"subagent_type":"adv-a"}\\n\' > "${HOME}/.claude/.tycon-pipeline/advisor-runs/s.jsonl"\n';
// un `git pull` dentro del texto de un `bash -c` (como harness-release.test.sh, T-728)
const BAJA_CAMBIOS = '#!/usr/bin/env bash\nT="$(mktemp -d)"\n'
  + 'out="$(bash -c \'_tcg_root="$1"; echo "     git -C x pull --ff-only && git -C $_tcg_root pull --ff-only"\' _ "$T")"\n'
  + 'echo "$out"\n';
// una prueba que corre un guion de ayuda de la copia
const CORRE_AYUDA = '#!/usr/bin/env bash\nbash scripts/tools/ayuda.sh\n';
const AYUDA = '#!/usr/bin/env bash\necho ayuda\n';
// una prueba de más de 256 KB que escribe una constancia en su laboratorio (como base-controls.test.sh, T-1156): el
// freno no la lee entera
const GRANDE = '#!/usr/bin/env bash\nR="$(mktemp -d)"\nmkdir -p "$R/.tycon"\nprintf x >> "$R/.tycon/control-changes.jsonl"\n'
  + '# relleno para pasar el tope de lectura de un guion de shell\n'.repeat(5000);

/**
 * El arnés del freno (un clon con git y su main) y otra copia del arnés (una carpeta de trabajo: sólo un `.git`) con
 * los mismos archivos que main. El comando corre desde la copia.
 */
function escena() {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'prueba-sh-revisada-')));
  const estado = path.join(raiz, 'estado');
  fs.mkdirSync(path.join(estado, 'active'), { recursive: true });
  const clon = path.join(raiz, 'clon');
  fs.cpSync(SCRIPTS, path.join(clon, 'skills', 'tycon-pipeline', 'scripts'), { recursive: true, filter: (s) => !/[\\/](?:tests|node_modules)$/.test(s) });
  fs.cpSync(path.join(ORIGEN, 'scripts', 'lib'), path.join(clon, 'scripts', 'lib'), { recursive: true });
  fs.cpSync(path.join(ORIGEN, 'scripts', 'setup', 'harness'), path.join(clon, 'scripts', 'setup', 'harness'), { recursive: true });
  const archivos = {
    'scripts/tests/registro.test.sh': ESCRIBE_EL_REGISTRO,
    'scripts/tests/baja.test.sh': BAJA_CAMBIOS,
    'scripts/tests/corre-ayuda.test.sh': CORRE_AYUDA,
    'scripts/tools/ayuda.sh': AYUDA,
    'scripts/tests/grande.test.sh': GRANDE,
    // los mismos bytes que la prueba del registro, con un nombre que no es de prueba
    'scripts/tools/registro.sh': ESCRIBE_EL_REGISTRO,
  };
  // las dos pruebas reales de los casos que motivaron la excepción, tal como están en el repo
  for (const real of ['prune.test.sh', 'harness-release.test.sh', 'public-ci.test.sh']) archivos[`scripts/tests/${real}`] = fs.readFileSync(path.join(ORIGEN, 'scripts', 'tests', real), 'utf8');
  for (const [rel, texto] of Object.entries(archivos)) {
    fs.mkdirSync(path.dirname(path.join(clon, rel)), { recursive: true });
    fs.writeFileSync(path.join(clon, rel), texto);
  }
  const git = (...a) => execFileSync('git', ['-C', clon, '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...a], { stdio: 'ignore', env: GIT_ENV });
  git('init', '-q', '.'); git('add', '-A'); git('commit', '-q', '-m', 'base');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  const copia = path.join(raiz, 'copia');
  fs.mkdirSync(path.join(copia, '.git'), { recursive: true });
  for (const rel of Object.keys(archivos)) {
    fs.mkdirSync(path.dirname(path.join(copia, rel)), { recursive: true });
    fs.copyFileSync(path.join(clon, rel), path.join(copia, rel));
  }
  const aviso = (command) => conEnv(ENV, () => {
    const r = require(path.join(clon, 'skills', 'tycon-pipeline', 'scripts', 'on-bash-write-gate.js'))
      .handle({ tool_name: 'Bash', session_id: 'sesion-prueba-sh', cwd: copia, tool_input: { command: comoEnLaConsola(command, TEMPORALES) } }, { stateDir: estado, installedRoots: [] });
    return r && r.block ? r.block : '';
  });
  const freno = (command) => { const b = aviso(command); return b ? b.split('\n').find((l) => l.trim()).trim() : ''; };
  return { raiz, clon, copia, freno, aviso };
}

// T1 PruebaDeShellIgualAMain_Pasa
// 🔴 Falla con: leer cada renglón de una prueba de shell revisada como un comando de la consola (el registro que escribe
//    en su casa de mktemp frenaba como el registro de verdad, T-730; el `git pull` de un texto, T-728).
test('T1 PruebaDeShellIgualAMain_Pasa', () => {
  const e = escena();
  const log = path.join(e.raiz, 'salida.log');
  for (const c of [
    `bash scripts/tests/registro.test.sh > ${log} 2>&1`,
    `bash scripts/tests/registro.test.sh > ${log} 2>&1; echo "rc=$?"`,
    `bash scripts/tests/baja.test.sh > ${log} 2>&1; echo "rc=$?" >> ${log}; tail -3 ${log}`,
    `bash ${path.join(e.copia, 'scripts', 'tests', 'registro.test.sh')}`,
    'sh scripts/tests/baja.test.sh',
    'bash scripts/tests/corre-ayuda.test.sh',
    'bash scripts/tests/registro.test.sh 2>&1 | tail -5',
    'bash scripts/tests/registro.test.sh > /dev/null 2>&1 && echo ok || echo mal',
  ]) assert.equal(e.freno(c), '', c);
});

// T1b ComandosRealesDeT728YT730_Pasan
// 🔴 Falla con: que los comandos que frenaban (T-728 y T-730, con sus guiones reales del repo) sigan frenando.
test('T1b ComandosRealesDeT728YT730_Pasan', () => {
  const e = escena();
  const tmp = path.join(e.raiz, 'tmp');
  fs.mkdirSync(tmp);
  const release = path.join(tmp, 'release.txt');
  assert.equal(e.freno(`bash scripts/tests/harness-release.test.sh > ${release} 2>&1; echo "rc=$?" >> ${release}; tail -3 ${release}`), '', 'T-728');
  assert.equal(e.freno(`bash scripts/tests/prune.test.sh > ${path.join(tmp, 'v-prune.log')} 2>&1; echo "reductor=$?"`), '', 'T-730');
  // el `git rebase --exec` de la prueba frenaba como una constancia escrita a mano
  assert.equal(e.freno('bash scripts/tests/public-ci.test.sh'), '', 'public-ci.test.sh');
  // cambiada, se lee: el `git rebase --exec` que sólo nombra un comentario no corre (T-856), uno de verdad frena. Así el
  // escenario sí ve lo que la prueba corre
  const suite = path.join(e.copia, 'scripts', 'tests', 'public-ci.test.sh');
  fs.appendFileSync(suite, '# cambiada, con un `git rebase --exec true` en el comentario\n');
  assert.equal(e.freno('bash scripts/tests/public-ci.test.sh'), '', 'public-ci.test.sh cambiada sólo en un comentario pasa');
  // (al principio: lo que va después de su `exit` final no corre)
  fs.writeFileSync(suite, `git rebase --exec true\n${fs.readFileSync(suite, 'utf8')}`);
  assert.match(e.freno('bash scripts/tests/public-ci.test.sh'), /⛔/, 'public-ci.test.sh cambiada con un rebase de verdad frena');
});

// T2 PruebaCambiada_Frena
// 🔴 Falla con: eximir una prueba de shell por su nombre, sin comparar sus bytes con main.
test('T2 PruebaCambiada_Frena', () => {
  const e = escena();
  fs.appendFileSync(path.join(e.copia, 'scripts', 'tests', 'registro.test.sh'), '# cambiada\n');
  assert.match(e.freno('bash scripts/tests/registro.test.sh'), /⛔/, 'un byte distinto de main frena');
  fs.appendFileSync(path.join(e.copia, 'scripts', 'tests', 'baja.test.sh'), '# cambiada\n');
  assert.match(e.freno('bash scripts/tests/baja.test.sh'), /⛔/, 'el git pull de una prueba cambiada frena');
});

// T3 MismosBytesSinNombreDePrueba_Frena
// 🔴 Falla con: eximir todo guion de shell igual a main (uno que no es una prueba y escribe una constancia se lee igual:
//    la firma de una copia, `run-base-controls.sh`, la escribe sólo el instalado).
test('T3 MismosBytesSinNombreDePrueba_Frena', () => {
  const e = escena();
  assert.match(e.freno('bash scripts/tools/registro.sh'), /⛔/, 'los mismos bytes sin nombre de prueba frenan');
});

// T4 LoEscritoEnElComando_Frena
// 🔴 Falla con: eximir el comando entero porque corre una prueba revisada, o dejar de leer un `-c` o un heredoc.
test('T4 LoEscritoEnElComando_Frena', () => {
  const e = escena();
  const registro = '"$HOME/.claude/.tycon-pipeline/advisor-runs/s.jsonl"';
  for (const c of [
    `bash scripts/tests/registro.test.sh; printf x > ${registro}`,
    `bash -c 'printf x > ${registro}'`,
    `bash <<'EOF'\nprintf x > ${registro}\nEOF`,
    `bash scripts/tests/registro.test.sh && bash <<'EOF'\nprintf x > ${registro}\nEOF`,
  ]) assert.match(e.freno(c), /⛔/, c);
});

// T5 GuionQueCorreLaPrueba_SeMiraIgual
// 🔴 Falla con: dejar de mirar los guiones que corre una prueba revisada (uno cambiado en la copia escribe el registro).
test('T5 GuionQueCorreLaPrueba_SeMiraIgual', () => {
  const e = escena();
  assert.equal(e.freno('bash scripts/tests/corre-ayuda.test.sh'), '', 'con la ayuda de main pasa');
  fs.writeFileSync(path.join(e.copia, 'scripts', 'tools', 'ayuda.sh'), ESCRIBE_EL_REGISTRO.replace(/^HOME=.*\n/m, ''));
  assert.match(e.freno('bash scripts/tests/corre-ayuda.test.sh'), /⛔/, 'la ayuda cambiada que escribe el registro frena');
});

// T6 LaPruebaQueCorreNoEsLaComparada_Frena
// 🔴 Falla con: comparar con main un archivo distinto del que corre (otra carpeta por un `cd`), o comparar antes de
//    que el mismo comando cambie la prueba (`sed -i`, `git switch`), o eximir lo que no es correrla tal cual
//    (`source`, una variable delante, opciones del shell, un `>` dentro de la copia, un enlace, una prueba nueva).
test('T6 LaPruebaQueCorreNoEsLaComparada_Frena', () => {
  const e = escena();
  const otra = path.join(e.raiz, 'otra');
  fs.mkdirSync(path.join(otra, '.git'), { recursive: true });
  fs.mkdirSync(path.join(otra, 'scripts', 'tests'), { recursive: true });
  fs.writeFileSync(path.join(otra, 'scripts', 'tests', 'registro.test.sh'), ESCRIBE_EL_REGISTRO.replace(/^HOME=.*\n/m, ''));
  fs.symlinkSync(path.join(e.copia, 'scripts', 'tools', 'registro.sh'), path.join(e.copia, 'scripts', 'tests', 'enlace.test.sh'));
  fs.writeFileSync(path.join(e.copia, 'scripts', 'tests', 'nueva.test.sh'), ESCRIBE_EL_REGISTRO);
  // `registro.test.sh""2` corre este otro archivo, no la prueba que se compara con main
  fs.writeFileSync(path.join(e.copia, 'scripts', 'tests', 'registro.test.sh2'), ESCRIBE_EL_REGISTRO.replace(/^HOME=.*\n/m, ''));
  const prueba = path.join(e.copia, 'scripts', 'tests', 'registro.test.sh');
  const enlace = path.join(e.raiz, 'enlace');
  fs.symlinkSync(prueba, enlace);
  const duro = path.join(e.raiz, 'duro');
  fs.linkSync(prueba, duro);
  const fuente = path.join(e.raiz, 'fuente.sh');
  const sub = path.join(e.raiz, 'sub');
  fs.symlinkSync(path.join(e.copia, 'scripts', 'tests'), sub);
  for (const c of [
    `cat ${fuente} > '/'${prueba.slice(1)}; bash scripts/tests/registro.test.sh`,
    `cat ${fuente} > "${e.copia}"/scripts/tests/registro.test.sh; bash scripts/tests/registro.test.sh`,
    'bash scripts/tests/registro.test.sh""2',
    `cat ${fuente} > ${enlace}; bash scripts/tests/registro.test.sh`,
    `cat ${fuente} > ${duro}; bash scripts/tests/registro.test.sh`,
    `cat ${fuente} > ${path.join(sub, 'registro.test.sh')}; bash scripts/tests/registro.test.sh`,
    `cat ${fuente} >| ${prueba}; bash scripts/tests/registro.test.sh`,
    // (un subshell, `(cd X && bash …)`, y `env -C X bash …` no los resuelve el lector de guiones, con o sin esta
    // excepción: quedan aparte)
    `cd ${otra} && bash scripts/tests/registro.test.sh`,
    `D=${otra}; cd "$D" && bash scripts/tests/registro.test.sh`,
    `cd ${otra}\nbash scripts/tests/registro.test.sh`,
    `pushd ${otra} && bash scripts/tests/registro.test.sh`,
    "sed -i '' '/^HOME=/d' scripts/tests/registro.test.sh && bash scripts/tests/registro.test.sh",
    'git switch otra-rama && bash scripts/tests/registro.test.sh',
    'git checkout otra-rama -- scripts/tests/registro.test.sh && bash scripts/tests/registro.test.sh',
    'TEST_HOME="$HOME" bash scripts/tests/registro.test.sh',
    'source scripts/tests/registro.test.sh',
    '. scripts/tests/registro.test.sh',
    'bash -x scripts/tests/registro.test.sh',
    'bash -s < scripts/tests/registro.test.sh',
    `echo x > ${path.join(e.copia, 'scripts', 'tests', 'dato.txt')}; bash scripts/tests/registro.test.sh`,
    'bash scripts/tests/enlace.test.sh',
    'bash scripts/tests/nueva.test.sh',
  ]) assert.match(e.freno(c), /⛔/, c);
});

// Una prueba de shell que mergea en su laboratorio de mktemp (como C-19 de githook-livefire.test.sh). La prueba es nueva,
// así que se lee renglón por renglón: el merge se juzga en la copia, donde `rama` no existe.
const LAB = (grupo, extra = '') => `#!/usr/bin/env bash\nLAB=$(mktemp -d)\n${extra}git init -q -b main "$LAB/repo"\n${grupo}\nrm -rf "$LAB"\n`;
const MERGE_EN_EL_LAB = '( cd "$LAB/repo" && git checkout -q -b rama \\\n  && git commit -q --allow-empty -m x \\\n'
  + '  && git checkout -q main && git merge -q --no-ff --no-commit rama >/dev/null 2>&1; echo listo )';
function conLaPrueba(e, nombre, texto) {
  const archivo = path.join(e.copia, 'scripts', 'tests', nombre);
  fs.mkdirSync(path.dirname(archivo), { recursive: true });
  fs.writeFileSync(archivo, texto);
  return `bash ${path.relative(e.copia, archivo)}`;
}

// T7 MergeEnElLaboratorioDeLaPrueba_Pasa
// 🔴 Falla con: juzgar en la copia desde la que corre la prueba el merge que la prueba hace dentro de un grupo que entra
//    a su carpeta de `mktemp -d` («no pude ver qué constancias trae rama»): una prueba cambiada no se puede correr.
test('T7 MergeEnElLaboratorioDeLaPrueba_Pasa', () => {
  const e = escena();
  const log = path.join(e.raiz, 'salida.log');
  const c = conLaPrueba(e, 'lab.test.sh', LAB(MERGE_EN_EL_LAB));
  for (const forma of [c, `${c} > ${log} 2>&1; echo "rc=$?"`, `O=${e.raiz}; ${c} > $O/salida.log 2>&1`, `cd ${e.copia} && ${c}`]) {
    assert.equal(e.freno(forma), '', forma);
  }
  // también la variable entre llaves, el reset del laboratorio y una subcarpeta de dos partes (las llaves van armadas
  // por partes: el texto es de shell, no una plantilla de JS)
  const conLlaves = '( cd "$' + '{LAB}/repo/sub" && git reset -q --hard rama && git merge -q rama )';
  assert.equal(e.freno(conLaPrueba(e, 'lab2.test.sh', LAB(conLlaves))), '');
});

// T8 MergeFueraDelLaboratorio_Frena
// 🔴 Falla con: eximir un merge de una prueba de shell que puede correr en un repo real: fuera del grupo del `cd`,
//    después de un `;`, en una carpeta que no es una `mktemp -d` asignada una sola vez, con una señal de otro repo, o en
//    un guion que no es una prueba.
test('T8 MergeFueraDelLaboratorio_Frena', () => {
  const e = escena();
  const casos = {
    'sin-grupo.test.sh': LAB('git merge -q rama'),
    'con-C.test.sh': LAB('git -C "$LAB/repo" merge -q rama'),
    'tras-punto-y-coma.test.sh': LAB('( cd "$LAB/repo"; git merge -q rama )'),
    'tras-o.test.sh': LAB('( cd "$LAB/repo" || git merge -q rama )'),
    'carpeta-escrita.test.sh': LAB(`( cd ${e.copia} && git merge -q rama )`),
    'dos-asignaciones.test.sh': LAB(MERGE_EN_EL_LAB, `LAB=${e.copia}\n`),
    'no-es-mktemp.test.sh': LAB(MERGE_EN_EL_LAB).replace('LAB=$(mktemp -d)', `LAB=${e.raiz}`),
    'borrada.test.sh': LAB(MERGE_EN_EL_LAB, 'unset LAB\n'),
    'sube.test.sh': LAB('( cd "$LAB/../x" && git merge -q rama )'),
    'raiz-del-disco.test.sh': LAB('( cd "$LAB/usr/local" && git merge -q rama )'),
    'git-dir.test.sh': LAB(MERGE_EN_EL_LAB, 'export GIT_DIR=/otro/.git\n'),
    'enlace.test.sh': LAB(MERGE_EN_EL_LAB, `ln -s ${e.copia} "$LAB/repo"\n`),
    'worktree.test.sh': LAB(MERGE_EN_EL_LAB, `git -C ${e.copia} worktree add "$LAB/repo"\n`),
    'variable-delante.test.sh': LAB('( cd "$LAB/repo" && GIT_INDEX_FILE=x git merge -q rama )'),
    'rebase-exec.test.sh': LAB('( cd "$LAB/repo" && git rebase -q --exec "bash otro.sh" rama )'),
    // otro cambio de carpeta en la cadena: el merge corre en la otra
    'otro-cd.test.sh': LAB(`( cd "$LAB/repo" && git commit -qm x && cd ${e.copia} && git merge -q rama )`),
    'cd-menos.test.sh': LAB('( cd "$LAB/repo" && cd - && git merge -q rama )'),
    'pushd.test.sh': LAB(`( cd "$LAB/repo" && pushd ${e.copia} && git merge -q rama )`),
    'oldpwd.test.sh': LAB('( cd "$LAB/repo" && cd "$OLDPWD" && git merge -q rama )'),
    'bash-c.test.sh': LAB(`( cd "$LAB/repo" && git merge -q rama && bash -c "cd ${e.copia} && git merge -q rama" )`),
    'env-C.test.sh': LAB(`( cd "$LAB/repo" && git merge -q rama && env -C ${e.copia} git merge -q rama )`),
    'worktree-partido.test.sh': LAB(MERGE_EN_EL_LAB, `git -C ${e.copia} worktree add -q \\\n  "$LAB/repo" -b t\n`),
    // sin subcarpeta: con `$LAB` vacío, `cd ""` no falla y se queda en la copia
    'sin-subcarpeta.test.sh': LAB('( cd "$LAB" && git merge -q rama )'),
    // una `\` al final de un comentario o del cuerpo de un heredoc no une el renglón siguiente
    'comentario.test.sh': LAB('( cd "$LAB/repo" && git checkout -q main ) # C:\\\ngit merge -q rama'),
    'heredoc.test.sh': LAB('cat > /dev/null <<\'FIN\'\n( cd "$LAB/repo" && git checkout -q main \\\nFIN\ngit merge -q rama'),
  };
  for (const [nombre, texto] of Object.entries(casos)) assert.match(e.freno(conLaPrueba(e, nombre, texto)), /⛔/, nombre);
  // el mismo laboratorio en un guion que no es una prueba, y la prueba buena corrida con un repo puesto por variable
  const guion = path.join(e.copia, 'scripts', 'tools', 'lab.sh');
  fs.writeFileSync(guion, LAB(MERGE_EN_EL_LAB));
  assert.match(e.freno('bash scripts/tools/lab.sh'), /⛔/, 'guion que no es una prueba');
  assert.match(e.freno(`GIT_DIR=${e.copia}/.git ${conLaPrueba(e, 'lab.test.sh', LAB(MERGE_EN_EL_LAB))}`), /⛔/, 'GIT_DIR en el comando');
});

// T8b RaizDeGitBash_NoEsDelLaboratorio
// 🔴 Falla con: mirar sólo la raíz del disco (`C:\`) en Windows. En el bash de Git `/` es la carpeta de Git (`/usr`,
//    `/mingw64`, `/tmp`…) y cada letra es un disco (`/c` es `C:\`): con `$LAB` vacío, `cd "$LAB/mingw64/x"` entra y el merge
//    corre ahí. En Windows la prueba `raiz-del-disco.test.sh` de T8 pasaba sin frenar (T-1112). Se imita Windows en
//    cualquier sistema cambiando la plataforma del proceso; la carpeta de la Mac o de Linux no tiene ni `/mingw64` ni `/c`.
test('T8b RaizDeGitBash_NoEsDelLaboratorio', () => {
  const { sinIntegracionesDelLaboratorio } = require(path.join(SCRIPTS, 'lib', 'bash-gate-shell-test.js'));
  const plataforma = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { ...plataforma, value: 'win32' });
  try {
    for (const sub of ['mingw64/x', 'c/Users', 'USR/local', 'tmp']) {
      const texto = LAB(`( cd "$LAB/${sub}" && git merge -q rama )`);
      assert.equal(sinIntegracionesDelLaboratorio('lab.test.sh', texto), texto, sub);
    }
    // una subcarpeta propia del laboratorio sigue valiendo
    const propio = LAB('( cd "$LAB/repo" && git merge -q rama )');
    assert.notEqual(sinIntegracionesDelLaboratorio('lab.test.sh', propio), propio, 'repo');
  } finally {
    Object.defineProperty(process, 'platform', plataforma);
  }
});

// T9 PruebaGrandeIgualAMain_SalidaConVariable_Pasa
// 🔴 Falla con: no eximir la prueba de main cuando su salida va a una carpeta nombrada con una variable de la consola
//    (`> "$CLAUDE_JOB_DIR/tmp/x.log"`, la carpeta que se les da a las sesiones de fondo): frenaba como una constancia
//    escrita a mano (T-1156).
test('T9 PruebaGrandeIgualAMain_SalidaConVariable_Pasa', () => {
  const e = escena();
  const tmp = path.join(e.raiz, 'tmp');
  fs.mkdirSync(tmp);
  conEnv({ T1156_OUTPUT_DIR: comoEnLaConsola(tmp, TEMPORALES) }, () => {
    assert.equal(e.freno(`bash scripts/tests/grande.test.sh > ${path.join(tmp, 'x.log')} 2>&1`), '', 'con la ruta escrita');
    assert.equal(e.freno('bash scripts/tests/grande.test.sh > "$T1156_OUTPUT_DIR/x.log" 2>&1; echo "rc=$?"'), '', 'con comillas');
    assert.equal(e.freno('bash scripts/tests/grande.test.sh > $T1156_OUTPUT_DIR/x.log 2>&1'), '', 'sin comillas');
  });
});

// T10 PruebaGrandeCambiada_MismaSalida_Frena_YDiceComoCorrerla
// 🔴 Falla con: eximir también la prueba cambiada (puede escribir una constancia de verdad, y el freno no la lee
//    entera), o frenarla sin decir cómo se corre (T-1156).
test('T10 PruebaGrandeCambiada_MismaSalida_Frena_YDiceComoCorrerla', () => {
  const e = escena();
  const tmp = path.join(e.raiz, 'tmp');
  fs.mkdirSync(tmp);
  fs.appendFileSync(path.join(e.copia, 'scripts', 'tests', 'grande.test.sh'), '# cambiada\n');
  conEnv({ T1156_OUTPUT_DIR: comoEnLaConsola(tmp, TEMPORALES) }, () => {
    for (const c of [
      'bash scripts/tests/grande.test.sh > "$T1156_OUTPUT_DIR/x.log" 2>&1; echo "rc=$?"',
      `bash scripts/tests/grande.test.sh > ${path.join(tmp, 'x.log')} 2>&1`,
    ]) {
      const a = e.aviso(c);
      assert.match(a, /constancia/, c);
      assert.match(a, /no es la de main.*test-changed\.js/s, `dice cómo correrla: ${c}`);
    }
  });
});

// T11 SalidaConVariableQueNoSeSabe_Frena
// 🔴 Falla con: eximir la salida a una variable sin valor, con llaves, o de las que mueve la consola (`$PWD` puede ser
//    la copia de la prueba).
test('T11 SalidaConVariableQueNoSeSabe_Frena', () => {
  const e = escena();
  conEnv({ T1156_OUTPUT_DIR: undefined }, () => {
    for (const c of [
      'bash scripts/tests/grande.test.sh > "$T1156_OUTPUT_DIR/x.log" 2>&1',
      'bash scripts/tests/grande.test.sh > "${HOME}/x.log" 2>&1',
      'bash scripts/tests/grande.test.sh > "$PWD/x.log" 2>&1',
      'bash scripts/tests/grande.test.sh > "$HOME"/x.log 2>&1',
    ]) assert.match(e.freno(c), /⛔/, c);
  });
});

// T12 PrintfVCambiaLaVariableDelDestino_Frena
// 🔴 Falla con: eximir la salida a una variable que el mismo comando cambia antes con `printf -v`: la consola escribe
//    donde el freno no miró (la copia de la prueba) y la segunda corrida es otra prueba (hallazgo de la revisión, T-1156).
test('T12 PrintfVCambiaLaVariableDelDestino_Frena', () => {
  const e = escena();
  const tmp = path.join(e.raiz, 'tmp');
  fs.mkdirSync(tmp);
  const pruebas = comoEnLaConsola(path.join(e.copia, 'scripts', 'tests'), TEMPORALES);
  const ayudas = comoEnLaConsola(path.join(e.copia, 'scripts', 'tools'), TEMPORALES);
  conEnv({ T1156_OUTPUT_DIR: comoEnLaConsola(tmp, TEMPORALES) }, () => {
    for (const c of [
      `printf -v T1156_OUTPUT_DIR %s ${pruebas}; bash scripts/tests/grande.test.sh > /dev/null; cat /tmp/p > $T1156_OUTPUT_DIR/grande.test.sh; bash scripts/tests/grande.test.sh > /dev/null`,
      `printf -v T1156_OUTPUT_DIR %s ${ayudas}; bash scripts/tests/grande.test.sh > "$T1156_OUTPUT_DIR/ayuda.sh" 2>&1`,
      `printf -vT1156_OUTPUT_DIR %s ${ayudas}; bash scripts/tests/grande.test.sh > "$T1156_OUTPUT_DIR/ayuda.sh" 2>&1`,
    ]) assert.match(e.freno(c), /⛔/, c);
    // leerla después no la cambia
    assert.equal(e.freno('bash scripts/tests/grande.test.sh > "$T1156_OUTPUT_DIR/x.log" 2>&1; tail -3 $T1156_OUTPUT_DIR/x.log'), '', 'leer la salida');
  });
});
