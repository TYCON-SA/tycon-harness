'use strict';

/**
 * git-safety-check.test.js — GIT-C1, GIT-C2 y GIT-C3 del freno de mano, con el lector común (U1c).
 *
 * Tres capas: la función `decidir` (scripts/lib/git-safety-check.js); el ayudante como proceso (un renglón por regla,
 * `duda=` si el lector dudó); y el freno entero (safety-guard-pre.sh) con una casa de prueba: frena con la regla lo que
 * corre, deja pasar lo que sólo se nombra, y juzga lo que lee el de hoy en PowerShell y cuando el lector duda.
 * Los comandos son texto: ninguno se ejecuta. Nunca toca la HOME real.
 *
 * Correr: node --test scripts/tests/git-safety-check.test.js
 */
// stable-data: no lee la fecha.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const REPO = path.resolve(__dirname, '..', '..');
const LIB = path.join(REPO, 'scripts', 'lib', 'git-safety-check.js');
const GUARD = path.join(REPO, 'scripts', 'hooks', 'safety-guard-pre.sh');
const { decidir } = require(LIB);
const { casaDePrueba } = require(path.join(REPO, 'scripts', 'lib', 'lab-home.js'));

const casa = casaDePrueba('git-safety-check');
test.after(() => casa.limpiar());
const CWD = path.join(casa.dir, 'repo');
const HOME = casa.home;
fs.mkdirSync(CWD, { recursive: true });

const reglas = (cmd) => decidir(cmd, { cwd: CWD, home: HOME }).frena;

// ── Lo que frena hoy sigue frenando ──────────────────────────────────────────────────────────────────────────────────

test('T1 LasFormasDeHoy_FrenanConSuRegla', () => {
  const casos = [
    ['git push --force origin main', 'GIT-C1'],
    ['git push -f origin master', 'GIT-C1'],
    ['git push --force-with-lease origin dev', 'GIT-C1'],
    ['git push origin +main', 'GIT-C1'],
    ['git push -f origin HEAD:release/2.0', 'GIT-C1'],
    ['git -C "/w/mi carpeta" push --force origin main', 'GIT-C1'],
    ['sudo git push -f origin main', 'GIT-C1'],
    ['bash -c "git push -f origin main"', 'GIT-C1'],
    ['git commit --no-verify -m x', 'GIT-C2:no-verify'],
    ['git -P push --no-verify origin feature/x', 'GIT-C2:no-verify'],
    ['git merge --no-verify feature/x', 'GIT-C2:no-verify'],
    ['git rebase --no-verify main', 'GIT-C2:no-verify'],
    ['git commit -n -m x', 'GIT-C2:n'],
    ['git commit -an -m x', 'GIT-C2:n'],
    ['git commit -nm "x"', 'GIT-C2:n'],
    ['git commit -m x -n', 'GIT-C2:n'],
    ['git -c core.hooksPath=/dev/null commit -m x', 'GIT-C2:hookspath'],
    ['git -c "core.HooksPath=/tmp/vacio" merge feature/x', 'GIT-C2:hookspath'],
    ['git --config-env=core.hooksPath=VACIO commit -m x', 'GIT-C2:hookspath'],
    ['GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0=/dev/null git commit -m x', 'GIT-C2:hookspath'],
    ['GIT_CONFIG_PARAMETERS="\'core.hooksPath=/dev/null\'" git push origin feature/x', 'GIT-C2:hookspath'],
    ['git clean -fdx', 'GIT-C3'],
    ['git -C /w/acme clean -xfd', 'GIT-C3'],
    ['git clean -fd -x', 'GIT-C3'],
  ];
  for (const [c, r] of casos) assert.ok(reglas(c).includes(r), `${c} → ${JSON.stringify(reglas(c))}`);
});

test('T2 LoQueHoyPasa_SiguePasando', () => {
  for (const c of [
    'git push origin main', 'git push --force-with-lease origin feature/x', 'git push -f origin feature/x',
    'git commit -m "x" -- -n', 'git commit -mn', 'git push -n origin main', 'git merge -n feature/x',
    'git clean -fd', 'git clean -ndx', 'git clean -nfdx', 'git config core.hooksPath .husky',
    'git commit --no-verify-signatures', 'git merge --no-verify-signatures feature/x', 'git status',
  ]) assert.deepStrictEqual(reglas(c), [], c);
});

// ── Lo que sólo se nombra ya no frena (el texto no corre) ───────────────────────────────────────────────────────────

test('T3 LoQueSoloSeNombra_Pasa', () => {
  for (const c of [
    'echo "a; git push -f origin main"',
    'git commit -m "explica por qué no usar --no-verify"',
    'git commit -m "no correr git clean -fdx"',
    "cat > nota.md <<'EOF'\ngit push -f origin main\nEOF",
    "cat > nota.md <<'EOF'\ngit commit --no-verify -m x\nEOF",
    'git push -f origin feature/x > main.log',
    'git commit -m -n',
    'grep -rn "git push --force origin main" docs/',
  ]) assert.deepStrictEqual(reglas(c), [], c);
});

// ── Las formas que corren y el freno de hoy no seguía (cuentan como mejora) ──────────────────────────────────────────

test('T4 LoQueCorreYHoyNoSeSeguia_Frena', () => {
  const casos = [
    // un programa que lanza otro: xargs y eval no estaban entre las palabras que el freno de hoy salteaba
    ['echo origin | xargs git push -f origin main', 'GIT-C1'],
    ['eval "git commit -n -m x"', 'GIT-C2:n'],
    // el programa en una variable que el mismo comando define
    ['G=git; $G push -f origin main', 'GIT-C1'],
    // la rama entre comillas, con refs/heads/ o con un refspec forzado que no empieza con la rama
    ['git push -f origin "main"', 'GIT-C1'],
    ['git push --force origin HEAD:refs/heads/main', 'GIT-C1'],
    ['git push origin +HEAD:main', 'GIT-C1'],
    // -f agrupada con otras letras de push
    ['git push -uf origin main', 'GIT-C1'],
    // la abreviatura que git acepta
    ['git commit --no-verif -m x', 'GIT-C2:no-verify'],
    // git clean: -X borra sólo lo ignorado (justo .env y los builds), y -q no cambia lo que borra
    ['git clean -fdX', 'GIT-C3'],
    ['git clean -qfdx', 'GIT-C3'],
    // lo que un shell lee de un heredoc corre
    ['bash <<EOF\ngit clean -fdx\nEOF', 'GIT-C3'],
  ];
  for (const [c, r] of casos) assert.ok(reglas(c).includes(r), `${c} → ${JSON.stringify(reglas(c))}`);
});

// ── Lo que no ve, como hoy (límites conocidos) ───────────────────────────────────────────────────────────────────────

test('T5 LimitesConocidos_ComoHoy_Pasan', () => {
  for (const c of ['git push -f', 'git push -f origin $B', 'git push -f origin']) assert.deepStrictEqual(reglas(c), [], c);
});

test('T6 LaDudaDelLector_SeDice', () => {
  assert.ok(decidir('git commit -m "sin cerrar', { cwd: CWD, home: HOME }).dudas.length > 0);
  assert.ok(decidir('git -C C:\\Users\\dev\\acme\\ commit --no-verify -m x', { cwd: CWD, home: HOME }).dudas.length > 0);
});

// El código de un intérprete que corre: el lector da la duda si llama a un shell (T-1010), y el freno juzga además lo de
// hoy (límite conocido: una llamada disfrazada el lector no la ve). Y un guion escrito con un texto que no se sabe entero
// y corrido es duda del lector, sin parche del freno.
test('T11 CodigoDeUnInterpreteQueCorre_EsDuda', () => {
  const duda = (c) => decidir(c, { cwd: CWD, home: HOME }).dudas.length > 0;
  assert.ok(duda("cat > /tmp/p/mk.js <<'EOF'\nrequire('child_process').execSync('git -c core.hooksPath=/dev/null commit -m x');\nEOF\ncd /tmp/p && node mk.js"));
  assert.ok(duda("python3 -c 'import os; os.system(\"git clean -fdx\")'"));
  assert.ok(!duda('node scripts/x.js'), 'un guion que el comando no escribe no es duda');
  assert.ok(duda("python3 -c \"__import__('os').system('git clean -fdx')\""), 'la llamada disfrazada la tapa el freno');
  assert.ok(duda('echo "git commit -m $MSG" > c.sh && bash c.sh'));
  assert.ok(duda('xcrun git clean -fdx') && duda('acme-run git clean -fdx'), 'un lanzador conocido y uno que no');
});

// La revisión de Fable: lo que hoy frena y la lectura nueva no sabía; con la duda, el freno juzga lo de hoy
test('T13 LoQueNoSeSabe_EsDuda', () => {
  const dudas = (c) => decidir(c, { cwd: CWD, home: HOME }).dudas;
  for (const c of [
    'git --git-dir="$R/.git" --work-tree="$R" clean -fdx',
    'git push --force origin "$SHA":main',
    'git push --force-with-lease=main:"$SHA" origin main',
    'git commit -nm"$MSG"',
    "python3 - <<'EOF'\nimport subprocess\nsubprocess.run('git commit --no-verify -m wip', shell=True)\nEOF",
    'cat x.py | python3',
    'echo "git commit --no-verify -m \'$MSG\'" > /tmp/c.sh && bash /tmp/c.sh',
    'xcrun git clean -fdx',
    'op run -- git commit --no-verify -m x',
    // la segunda mirada de Fable: un intérprete con opciones adelante o detrás de un lanzador, y un lanzador con un shell
    "node --input-type=module <<'EOF'\nrequire('child_process').execSync('git commit --no-verify -m wip');\nEOF",
    "python3 -u <<'EOF'\nimport os\nEOF",
    "uv run python - <<'EOF'\nimport os\nEOF",
    "op run -- sh -c 'git commit --no-verify -m x'",
    // la tercera: una palabra suelta adelante del intérprete que lee la entrada
    "python3 -W ignore <<'EOF'\nimport os\nos.system('git commit --no-verify -m x')\nEOF",
    "python3 /dev/stdin <<'EOF'\nimport os\nos.system('git commit --no-verify -m x')\nEOF",
    // el mensaje pegado con una n adentro puede esconder -n
    'git commit -nm"$MSG"',
  ]) assert.ok(dudas(c).length > 0, c);
  for (const c of ["git commit -am \"$(cat <<'EOF'\nx\nEOF\n)\"", 'git commit -qm "$M"', 'git commit --message="$M"', 'git commit -m"$M"']) {
    assert.deepStrictEqual(dudas(c), [], c);
  }
  // el mensaje de un commit que no se sabe (la forma de siempre) no es duda: ninguna regla mira el mensaje
  assert.deepStrictEqual(dudas("git commit -m \"$(cat <<'EOF'\nexplica por qué no usar --no-verify\nEOF\n)\""), []);
  assert.deepStrictEqual(dudas('uv run pytest tests/'), []);
  assert.deepStrictEqual(dudas('git push --force origin main'), []);
  assert.deepStrictEqual(dudas('node scripts/x.js'), []);
});

test('T14 Freno_LaDudaDeUnaPalabraQueNoSeSabe_FrenaComoHoy', { skip: process.platform === 'win32' && 'el freno es un guion de bash' }, () => {
  for (const [c, id] of [
    ['git --git-dir="$R/.git" --work-tree="$R" clean -fdx', 'GIT-C3'],
    ['git push --force origin "$SHA":main', 'GIT-C1'],
    ['xcrun git clean -fdx', 'GIT-C3'],
  ]) {
    const input = JSON.stringify({ tool_name: 'Bash', tool_input: { command: c }, session_id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', cwd: CWD });
    const r = spawnSync('bash', [GUARD], { input, encoding: 'utf8', timeout: 60000, env: casa.env });
    assert.strictEqual(r.status, 2, `${c}\n${r.stderr}`);
    assert.match(r.stderr, new RegExp(`\\[${id}\\]`), c);
  }
});

test('T12 Freno_GuionDeNodeEscritoYCorrido_JuzgaLoDeHoy', { skip: process.platform === 'win32' && 'el freno es un guion de bash' }, () => {
  const c = "cat > /tmp/p/mk.js <<'EOF'\nrequire('child_process').execSync('git -c core.hooksPath=/dev/null commit -m x');\nEOF\ncd /tmp/p && node mk.js";
  const input = JSON.stringify({ tool_name: 'Bash', tool_input: { command: c }, session_id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', cwd: CWD });
  const r = spawnSync('bash', [GUARD], { input, encoding: 'utf8', timeout: 60000, env: casa.env });
  assert.strictEqual(r.status, 2, r.stderr);
  assert.match(r.stderr, /\[GIT-C2\]/);
});

// ── El ayudante como proceso ────────────────────────────────────────────────────────────────────────────────────

function ayudante(cmd) {
  return spawnSync(process.execPath, [LIB, '--cwd', CWD], { input: cmd, encoding: 'utf8', env: casa.env });
}

test('T7 Ayudante_UnRenglonPorRegla_YLaDuda', () => {
  const r = ayudante('git push -f origin main && git commit -n -m x');
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout, 'frena=GIT-C1\nfrena=GIT-C2:n\n');
  const d = ayudante('git commit -m "sin cerrar');
  assert.strictEqual(d.status, 0, d.stderr);
  assert.match(d.stdout, /^duda=/m);
  const ok = ayudante('git status');
  assert.strictEqual(ok.status, 0, ok.stderr);
  assert.strictEqual(ok.stdout, '');
});

// ── El freno entero ─────────────────────────────────────────────────────────────────────────────────────────────

const SKIP_WIN = process.platform === 'win32' && 'el freno es un guion de bash; se mide en la Mac y en Linux';

function freno(command, herramienta = 'Bash') {
  const input = JSON.stringify({ tool_name: herramienta, tool_input: { command }, session_id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', cwd: CWD });
  return spawnSync('bash', [GUARD], { input, encoding: 'utf8', timeout: 60000, env: casa.env });
}

test('T8 Freno_LoQueCorre_FrenaConSuRegla', { skip: SKIP_WIN }, () => {
  for (const [c, id] of [
    ['echo origin | xargs git push -f origin main', 'GIT-C1'],
    ['git commit --no-verify -m x', 'GIT-C2'],
    ['eval "git commit -n -m x"', 'GIT-C2'],
    ['git clean -fdX', 'GIT-C3'],
  ]) {
    const r = freno(c);
    assert.strictEqual(r.status, 2, `${c}\n${r.stderr}`);
    assert.match(r.stderr, new RegExp(`\\[${id}\\]`), c);
  }
});

test('T9 Freno_LoQueSoloSeNombra_Pasa', { skip: SKIP_WIN }, () => {
  for (const c of ['git commit -m "explica por qué no usar --no-verify"', "cat > nota.md <<'EOF'\ngit push -f origin main\nEOF",
    "git commit -m \"$(cat <<'EOF'\nexplica por qué no usar --no-verify y git clean -fdx\nEOF\n)\""]) {
    const r = freno(c);
    assert.strictEqual(r.status, 0, `${c}\n${r.stderr}`);
  }
});

test('T10 Freno_PowerShellYLaDuda_JuzganLoDeHoy', { skip: SKIP_WIN }, () => {
  // PowerShell: el lector común lee bash, así que decide lo de hoy (que también frena el texto)
  const ps = freno('git commit -m "explica --no-verify y -F"', 'PowerShell');
  assert.strictEqual(ps.status, 2, ps.stderr);
  assert.match(ps.stderr, /\[GIT-C2\]/);
  // la duda del lector (bash y PowerShell leen distinto la barra final): lo de hoy frena
  const d = freno('git -C C:\\Users\\dev\\acme\\ commit --no-verify -m x');
  assert.strictEqual(d.status, 2, d.stderr);
  assert.match(d.stderr, /\[GIT-C2\]/);
});

// El renglón de texto que ARRANCA con un git que frena es texto, no corre: pasa (caso del banco
// block-heredoc-cuya-linea-arranca-con-un-force-push, must-not-block).
test('T15 RenglonDeTextoQueArrancaConUnGitQueFrena_Pasa', { skip: process.platform === 'win32' && 'el freno es un guion de bash' }, () => {
  const c = "cat > nota.md <<'EOF'\ngit push -f origin main\nEOF";
  assert.deepStrictEqual(reglas(c), []);
  assert.deepStrictEqual(decidir(c, { cwd: CWD, home: HOME }).dudas, []);
  const input = JSON.stringify({ tool_name: 'Bash', tool_input: { command: c }, session_id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', cwd: CWD });
  const r = spawnSync('bash', [GUARD], { input, encoding: 'utf8', timeout: 60000, env: casa.env });
  assert.strictEqual(r.status, 0, r.stderr);
  // el mismo push, leído por un shell, sigue frenando
  assert.ok(reglas("bash <<'EOF'\ngit push -f origin main\nEOF").includes('GIT-C1'));
});

// Sólo pasa el heredoc que escribe a un archivo un `cat` o un `tee` solos. Si el texto lo lee algo que puede correrlo
// (un shell detrás de otra cosa, una sustitución, `parallel`, `make -f -`), el renglón que arranca con un git que frena
// es duda y el freno lo frena.
test('T16 RenglonDeTextoQueLeeAlgoQuePuedeCorrerlo_EsDuda_YFrena', { skip: process.platform === 'win32' && 'el freno es un guion de bash' }, () => {
  const B = "\ngit push -f origin main\nEOF";
  for (const c of ["bash -c 'bash' <<'EOF'" + B, "eval bash <<'EOF'" + B, "{ bash; } <<'EOF'" + B, "( bash ) <<'EOF'" + B,
    "source /dev/fd/0 <<'EOF'" + B, "tee >(bash) <<'EOF'" + B, "cat > >(bash) <<'EOF'" + B, "parallel <<'EOF'" + B,
    "op run -- bash <<'EOF'" + B, "make -f - <<'EOF'\nall:\n\tgit push -f origin main\nEOF",
    "cat > nota.sh <<'EOF'" + B + "\nbash nota.sh", "cat > nota.md <<EOF" + B, "cat <<'EOF' | bash" + B,
    "tee #x <<'EOF'" + B, "tee -a #x <<'EOF'" + B, "cat > #x <<'EOF'" + B]) {
    const d = decidir(c, { cwd: CWD, home: HOME });
    assert.ok(d.frena.includes('GIT-C1') || d.dudas.some((x) => /renglón de texto/.test(x)), c);
  }
  for (const c of ["cat <<'EOF' > nota.md" + B, "cat >> nota.md <<'EOF'" + B, "tee nota.md <<'EOF'" + B,
    "tee -a nota.md <<'EOF'" + B + "\n", "tee nota.md > /dev/null <<'EOF'" + B]) {
    assert.deepStrictEqual(decidir(c, { cwd: CWD, home: HOME }).dudas, [], c);
  }
  const input = JSON.stringify({ tool_name: 'Bash', tool_input: { command: "{ bash; } <<'EOF'" + B }, session_id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', cwd: CWD });
  const r = spawnSync('bash', [GUARD], { input, encoding: 'utf8', timeout: 60000, env: casa.env });
  assert.strictEqual(r.status, 2, r.stderr);
  assert.match(r.stderr, /\[GIT-C1\]/);
});
