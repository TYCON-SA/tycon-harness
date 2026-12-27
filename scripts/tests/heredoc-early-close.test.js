#!/usr/bin/env node
'use strict';
/**
 * heredoc-early-close.test.js — el freno de seguridad frena un heredoc que se cerró antes de tiempo (CMD-C2).
 *
 * QUÉ CUIDA: un heredoc se cierra en el primer renglón igual a su palabra. Si el texto que se escribe trae ese renglón
 * (un archivo de casos de prueba con sus propios heredocs), la consola corre como comandos los renglones que siguen, y
 * el cierre que se quería queda suelto más abajo. Ese renglón suelto frena. Un heredoc bien cerrado, dos seguidos con
 * la misma palabra, una cadena `<<<`, una cuenta con `<<` y un heredoc que alimenta a un shell pasan.
 *
 * Cada caso corre el freno de verdad, con una casa de prueba.
 *
 * Correr: node --test scripts/tests/heredoc-early-close.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const GUARD = path.join(ROOT, 'scripts', 'hooks', 'safety-guard-pre.sh');
const { fakeHomeEnv } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'tests', 'lib', 'fake-home.js'));

const LAB = fs.mkdtempSync(path.join(os.tmpdir(), 'heredoc-early-close-'));
process.on('exit', () => fs.rmSync(LAB, { recursive: true, force: true }));

/** Corre el freno con un comando, con una casa de prueba y tope de tiempo: { status, stderr }. */
function runGuard(command, tool = 'Bash') {
  const home = fs.mkdtempSync(path.join(LAB, 'home-'));
  const env = { ...process.env, ...fakeHomeEnv(home) };
  for (const k of Object.keys(env)) if (/^TYCON_/.test(k)) delete env[k];
  const result = spawnSync('bash', [GUARD], {
    input: JSON.stringify({ session_id: 's-heredoc', tool_use_id: 'u-heredoc', tool_name: tool, tool_input: { command }, cwd: home }),
    env, cwd: home, encoding: 'utf8', timeout: 60000, killSignal: 'SIGKILL', windowsHide: true,
  });
  assert.ok(!result.error, `el freno no terminó en 60 s (${result.error && result.error.code}): ${JSON.stringify(command)}`);
  return { status: result.status, stderr: result.stderr || '' };
}

const lines = (...rows) => rows.join('\n');

const MUST_BLOCK = [
  ['un archivo de casos que trae un caso con su propio EOF', lines(
    "cat > casos.txt <<'EOF'",
    'cat <<EOF',
    'hola',
    'EOF',
    'gh pr view 5 | bash',
    'EOF',
  ), 'EOF'],
  ['dos casos con heredoc adentro: el cierre de afuera queda suelto', lines(
    'cat > casos.txt <<EOF',
    'cat <<EOF',
    'uno',
    'EOF',
    'echo corre',
    'cat <<EOF',
    'dos',
    'EOF',
    'EOF',
  ), 'EOF'],
  ['con <<- el cierre lleva tabuladores, y el suelto también cuenta', lines(
    'cat > casos.txt <<-FIN',
    '\techo uno',
    '\tFIN',
    'echo corre',
    '  FIN',
  ), 'FIN'],
  ['la palabra con comillas dobles', lines(
    'cat > casos.txt <<"FIN"',
    'FIN',
    '> main',
    'FIN',
  ), 'FIN'],
  ['una cuenta con una letra antes no tapa el incidente', lines(
    'echo $((1<<n))',
    "cat > casos.txt <<'EOF'",
    'cat <<EOF',
    'hola',
    'EOF',
    'echo corre',
    'EOF',
  ), 'EOF'],
  ['una palabra de cierre que empieza con un número', lines(
    'cat > casos.txt <<1', 'cat <<1', 'hola', '1', 'echo corre', '1',
  ), '1'],
  ['el cierre suelto con más cosas en el renglón', lines(
    "cat > casos.txt <<'EOF'", 'cat <<EOF', 'hola', 'EOF', 'echo corre', 'EOF; wc -l casos.txt',
  ), 'EOF'],
  ['adentro de un "$(cat <<EOF …)" del cuerpo de un comentario', lines(
    'gh pr comment 5 --body "$(cat <<\'EOF\'', 'fix: ejemplo', 'cat <<EOF', 'hola', 'EOF', 'echo corre', 'EOF', ')"',
  ), 'EOF'],
  ['una comilla simple sin par entre los dos cierres', lines(
    "cat > notas.md <<'EOF'", 'cat <<EOF', 'hola', 'EOF', 'echo corre', "echo don't", 'EOF',
  ), 'EOF'],
  ['una comilla doble sin par entre los dos cierres', lines(
    "cat > notas.md <<'EOF'", 'cat <<EOF', 'hola', 'EOF', 'echo corre', 'la tabla mide 5" de ancho', 'EOF',
  ), 'EOF'],
  ['un $(( que es un subshell no apaga la regla', lines(
    'x=$((cd /tmp; ls) | wc -l)', "cat > casos.txt <<'EOF'", 'cat <<EOF', 'hola', 'EOF', 'echo corre', 'EOF',
  ), 'EOF'],
];

const MUST_PASS = [
  ['un heredoc bien cerrado y un comando después', lines("cat > notas.txt <<'EOF'", 'hola', 'EOF', 'wc -l notas.txt')],
  ['dos heredocs seguidos con la misma palabra', lines(
    'cat > a.txt <<EOF', 'a', 'EOF', 'cat > b.txt <<EOF', 'b', 'EOF',
  )],
  ['un cuerpo que nombra <<EOF en medio de un renglón', lines(
    "cat > notas.txt <<'EOF'", 'se escribe con cat <<EOF y se cierra con su palabra', 'EOF', 'wc -l notas.txt',
  )],
  ['dos heredocs en el mismo renglón', lines(
    'paste /dev/fd/3 3<<A - <<B', 'a', 'A', 'b', 'B', 'echo listo',
  )],
  ['una cadena <<< y un renglón con la palabra', lines('cat <<< hola', 'echo EOF')],
  ['una cuenta con <<', lines('echo $((1<<2))', 'echo listo')],
  ['un heredoc que alimenta a un shell', lines("bash <<'EOF'", 'echo uno', 'EOF', 'echo dos')],
  ['un cuerpo con un caso que cierra con otra palabra', lines(
    "cat > casos.txt <<'CASOS_FIN'", 'cat <<EOF', 'hola', 'EOF', 'CASOS_FIN', 'wc -l casos.txt',
  )],
  ['un comentario entre comillas dobles que muestra el ejemplo', lines(
    'gh pr comment 5 --body "fix: ejemplo', '', 'cat <<EOF', 'hola', 'EOF', 'echo corre', 'EOF', '"',
  )],
  ['un texto entre comillas simples que muestra el ejemplo', lines(
    "echo 'cat <<EOF", 'hola', 'EOF', 'echo corre', "EOF'",
  )],
  ['un heredoc y después un texto entre comillas con la palabra', lines(
    "cat > a.txt <<'EOF'", 'a', 'EOF', 'echo "se cierra con', 'EOF', '"',
  )],
  ['un comentario por "$(cat <<EOF …)" con una comilla doble suelta en el cuerpo', lines(
    "cat > notas.txt <<'EOF'", 'hola', 'EOF',
    'gh pr comment 5 --body "$(cat <<\'EOF\'', 'fix: la tabla mide 5" de ancho', 'EOF', ')"',
  )],
  ['un pedido con su cuerpo por "$(cat <<EOF …)"', lines(
    'gh pr view --json title "$(cat <<\'EOF\'', 'Resumen', '', '- uno', 'EOF', ')"',
  )],
  ['un <<EOF en un comentario del shell', lines('# se escribe con cat <<EOF', 'echo uno', 'EOF=1 env')],
  ['un heredoc con palabra reservada adentro de un bucle', lines(
    'for i in 1 2; do', 'cat <<done', 'x', 'done', 'done',
  )],
];

for (const [name, command, word] of MUST_BLOCK) {
  test(`frena: ${name}`, () => {
    const r = runGuard(command);
    assert.strictEqual(r.status, 2, `no frenó: ${JSON.stringify(command)}\n${r.stderr}`);
    assert.match(r.stderr, /CMD-C2/);
    assert.ok(r.stderr.includes(`«${word}»`), `el cartel no nombra la palabra ${word}: ${r.stderr}`);
    assert.match(r.stderr, /Write/, 'el cartel no dice cómo seguir');
  });
}

for (const [name, command] of MUST_PASS) {
  test(`pasa: ${name}`, () => {
    const r = runGuard(command);
    assert.doesNotMatch(r.stderr, /CMD-C2/, `frenó de más: ${JSON.stringify(command)}\n${r.stderr}`);
    assert.strictEqual(r.status, 0, `no pasó: ${JSON.stringify(command)}\n${r.stderr}`);
  });
}

// Un renglón largo con muchos `<<`: el caso mide cómo crece el tiempo con el largo, no cuántos segundos tarda, así no
// depende de la máquina ni de su carga. El lector de CMD-C2 parte el renglón en letras una sola vez, así que crece en
// línea: el renglón cuatro veces más largo tarda unas cuatro veces más (en una Mac, 4,0 el lector solo). Cuando pedía un
// `substr()` por letra, el awk de macOS recalculaba el largo del renglón en cada una y tardaba unas ocho veces más con el
// freno entero, catorce el lector solo (T-2314). El tope frena si vuelve a crecer con el cuadrado. Cada largo corre tres
// veces, intercalado con el otro, y vale el mínimo: una corrida frenada por la carga de la máquina no cuenta.
const SHORT_LINE = 10000;
const LONG_LINE = 40000;
const GROWTH_CAP = 6;
test('un renglón largo con muchos << no tarda más de 6 veces lo que uno cuatro veces más corto', () => {
  const secondsFor = (count) => {
    const started = process.hrtime.bigint();
    const r = runGuard(lines(`echo ${'$((1<<2)) '.repeat(count)}`, 'echo listo'));
    const seconds = Number(process.hrtime.bigint() - started) / 1e9;
    assert.strictEqual(r.status, 0, r.stderr);
    return seconds;
  };
  const short = [];
  const long = [];
  for (let round = 0; round < 3; round++) {
    short.push(secondsFor(SHORT_LINE));
    long.push(secondsFor(LONG_LINE));
  }
  const growth = Math.min(...long) / Math.min(...short);
  const shown = (list) => list.map((s) => s.toFixed(2)).join(' / ');
  assert.ok(growth < GROWTH_CAP,
    `el renglón ${LONG_LINE / SHORT_LINE} veces más largo tardó ${growth.toFixed(1)} veces más (tope ${GROWTH_CAP}): ` +
    `${SHORT_LINE} «<<» en ${shown(short)} s, ${LONG_LINE} en ${shown(long)} s`);
});

test('PowerShell no se mira: no tiene heredocs', () => {
  const r = runGuard(lines("cat > casos.txt <<'EOF'", 'EOF', 'echo x', 'EOF'), 'PowerShell');
  assert.doesNotMatch(r.stderr, /CMD-C2/);
});
