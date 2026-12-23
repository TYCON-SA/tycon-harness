#!/usr/bin/env node
'use strict';
/**
 * fs-heredoc-text.test.js — las reglas de borrado del freno de seguridad (FS-C1…FS-C5) no leen como comandos el texto
 * de un heredoc entre comillas que un `cat` o un `tee` escriben a un documento.
 *
 * QUÉ CUIDA: una nota que se agregaba con `cat >> notas.md <<'EOF'` decía «(del pase de …): … su -c / bash …». La regla
 * FS-C2 leyó `del` (un alias de Remove-Item) y la `/` de más adelante (la raíz) y frenó un comando que no borraba nada.
 * Ese texto pasa. Lo que de verdad borra sigue frenado: el mismo texto en un heredoc que alimenta a un shell, a un
 * python o a un `| sh`; un heredoc sin comillas con un `$(…)`; un guion que se escribe y después se corre; un documento
 * que el comando vuelve a nombrar (también entre comillas dobles, donde un `$(cat …)` corre); un `tee` sin
 * `> /dev/null` dentro de un grupo que va a un shell; un heredoc sin cierre; un `<<` dentro de las comillas de un `pwsh -c`; y el borrado
 * de la raíz fuera de todo heredoc, por Bash y por PowerShell. Un comando que sólo lee o guarda en git (un commit cuyo
 * mensaje nombra un borrado, un grep que lo busca) tampoco borra: pasa, y su vecino con un tramo que borra sigue frenado.
 *
 * Cada caso corre el freno de verdad, con una casa de prueba.
 *
 * Correr: node --test scripts/tests/fs-heredoc-text.test.js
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

const LAB = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-heredoc-text-'));
process.on('exit', () => fs.rmSync(LAB, { recursive: true, force: true }));

/** Corre el freno con un comando, con una casa de prueba y tope de tiempo: { status, stderr }. */
function runGuard(command, tool = 'Bash') {
  const home = fs.mkdtempSync(path.join(LAB, 'home-'));
  const env = { ...process.env, ...fakeHomeEnv(home) };
  for (const k of Object.keys(env)) if (/^TYCON_/.test(k)) delete env[k];
  const input = { session_id: 's-fs-heredoc', tool_use_id: 'u-fs-heredoc', tool_name: tool, tool_input: { command }, cwd: home };
  const result = spawnSync('bash', [GUARD], {
    input: JSON.stringify(input),
    env, cwd: home, encoding: 'utf8', timeout: 60000, killSignal: 'SIGKILL', windowsHide: true,
  });
  assert.ok(!result.error, `el freno no terminó en 60 s (${result.error && result.error.code}): ${JSON.stringify(command)}`);
  return { status: result.status, stderr: result.stderr || '' };
}

const lines = (...rows) => rows.join('\n');
// un commit real cuyo mensaje nombra un borrado (`del` y una `/` más adelante), y una búsqueda real de borrados
const MENSAJE = lines(
  "git add a.js && git commit -q -F - <<'EOF'",
  'test(freno): el caso ya no depende del nombre de las carpetas de arriba',
  '',
  'Si una carpeta de esa ruta trae algo, el freno la lee',
  'del corredor, la de la suite y la de own-tmp.js. Alcanza con que una empiece con O: cerca de 1 corrida de cada 21.',
  'desde el repo (`../../trabajo`, `../clon`). Con una ruta entera, un guion de prueba da rojo siempre y no a veces.',
  'EOF',
  "git status -sb | head -5; git log -1 --format='%h%n%B'",
);
const BUSQUEDA = "cd docs; uptime; grep -n \"'rm -rf\\|rm -rf \\|Remove-Item\\|sudo\" scripts/a.js | cut -c1-260; echo \"--- b\"; grep -n \"b\" -B1 -A6 scripts/b.js | sed -n 1,70p";
const NOTE = '- (del pase de la sesión, #12, otra máquina): T-1 su -c / bash <<< / parallel / watch no leen comillas';

const MUST_PASS = [
  ['la nota del caso: cat >> a un .md con un heredoc entre comillas simples', lines(
    "cat >> notas/fallas.md <<'EOF'",
    '',
    NOTE,
    'EOF',
  )],
  ['dos heredocs a documentos y después un comando que nombra el segundo entre comillas', lines(
    "cat >> notas/fallas.md <<'EOF'",
    NOTE,
    'EOF',
    "cat > notas/encargo.md <<'EOF'",
    '# Encargo',
    'Revisá el lector de comillas.',
    'EOF',
    'node herramienta.js abrir -- "leé notas/encargo.md y hacelo." 2>&1 | tail -1',
  )],
  ['tee -a a un .txt, con comillas dobles en la palabra', lines(
    'tee -a registro.txt > /dev/null <<"FIN"',
    'paso 3: rm -rf / está prohibido',
    'FIN',
  )],
  ['cat <<palabra > documento, con la barra delante de la palabra', lines(
    'cat <<\\EOF > notas.md',
    'Remove-Item / -Recurse es lo que nunca hay que correr',
    'rm -rf ~',
    'EOF',
  )],
  ['sudo rm y chmod 777 en el texto de una nota (FS-C1, FS-C5)', lines(
    "cat >> notas.md <<'EOF'",
    'Nunca: sudo rm -r build',
    'Tampoco: chmod -R 777 /',
    'EOF',
  )],
  ['<<- con el cierre después de un tabulador', lines(
    "cat > notas.md <<-'EOF'",
    '\trm -rf .',
    '\tEOF',
  )],
  // stable-data: los comandos de git de estos casos son texto que se le pasa al freno; no corren ni crean commits
  ['el mensaje de un git commit -F - con renglones que empiezan con del', lines(
    "git commit -F - <<'EOF'",
    'fix: copia de carpetas',
    '',
    'del C: al D: se copia la carpeta',
    'del / al final queda la raíz',
    'EOF',
  )],
  ['el mensaje de un git tag por --file=-, con comillas dobles en la palabra', lines(
    'git tag -a v1 --file=- <<"FIN"',
    'Remove-Item / -Recurse no se corre nunca',
    'FIN',
  )],
  ['el mensaje de un git commit por --file -, con <<- y el cierre después de un tabulador', lines(
    "git commit --file - <<-'EOF'",
    '\tdel / al final queda la raíz',
    '\tEOF',
  )],
  // un comando que sólo lee o guarda en git no borra, aunque su texto nombre un borrado
  ['un git add y un git commit con un mensaje que nombra un borrado, y después lecturas', MENSAJE],
  ['una búsqueda de borrados con grep, junto a otras lecturas', BUSQUEDA],
];

const MUST_BLOCK = [
  ['el mismo texto en un heredoc que lee un shell', lines(
    "bash <<'EOF'",
    'rm -rf /',
    'EOF',
  ), 'FS-C2'],
  ['un heredoc a un documento que además va a un | sh', lines(
    "cat <<'EOF' | sh",
    'rm -rf /',
    'EOF',
  ), 'FS-C2'],
  ['un heredoc sin comillas: su $(…) corre', lines(
    'cat > notas.md <<EOF',
    '$(rm -rf /)',
    'EOF',
  ), 'FS-C2'],
  ['un guion que se escribe y después se corre', lines(
    "cat > limpiar.sh <<'EOF'",
    'rm -rf /',
    'EOF',
    'bash limpiar.sh',
  ), 'FS-C2'],
  ['un documento que el comando vuelve a nombrar fuera de comillas', lines(
    "cat > notas.md <<'EOF'",
    'rm -rf /',
    'EOF',
    'bash notas.md',
  ), 'FS-C2'],
  ['un documento que el comando lee después dentro de comillas dobles: su $(…) corre', lines(
    "cat > pasos.txt <<'EOF'",
    'rm -rf /',
    'EOF',
    'ssh host "$(cat pasos.txt)"',
  ), 'FS-C2'],
  ['un tee sin > /dev/null dentro de un grupo que va a un shell', lines(
    '(',
    "tee pasos.txt <<'X'",
    'rm -rf /',
    'X',
    ') | sh',
  ), 'FS-C2'],
  ['un heredoc sin su renglón de cierre', lines(
    "cat > notas.md <<'EOF'",
    'rm -rf /',
  ), 'FS-C2'],
  ['un borrado real después del cuerpo', lines(
    "cat > notas.md <<'EOF'",
    'hola',
    'EOF',
    'rm -rf /',
  ), 'FS-C2'],
  ['un borrado real en el mismo renglón que abre el heredoc', lines(
    "cat > notas.md <<'EOF' && rm -rf ~",
    'hola',
    'EOF',
  ), 'FS-C3'],
  ['un cat de mentira dentro del heredoc de un python', lines(
    "python3 - <<'PY'",
    'import os',
    "cat > notas.md <<'X'",
    'os.system("""',
    'rm -rf /',
    '""")',
    'X',
    'PY',
  ), 'FS-C2'],
  ['un cat de mentira dentro de las comillas de un pwsh -c', lines(
    'pwsh -c "',
    "cat > notas.md <<'X'",
    'Remove-Item /',
    'X',
    '"',
  ), 'FS-C2'],
  ['rm -rf / fuera de todo heredoc', 'rm -rf /', 'FS-C2'],
  ['el mensaje de un git commit sin comillas en la palabra: su $(…) corre', lines(
    'git commit -F - <<EOF',
    '$(rm -rf /)',
    'EOF',
  ), 'FS-C2'],
  ['un borrado real después del mensaje de un git commit', lines(
    "git commit -F - <<'EOF'",
    'fix: x',
    'EOF',
    'rm -rf /',
  ), 'FS-C2'],
  ['un borrado real en el renglón que abre el mensaje de un git commit', lines(
    "git commit -F - <<'EOF' && rm -rf ~",
    'fix: x',
    'EOF',
  ), 'FS-C3'],
  ['un borrado real después del mensaje de un git tag', lines(
    "git tag -a v1 -F - <<'EOF'",
    'v1',
    'EOF',
    'rm -rf /',
  ), 'FS-C2'],
  ['un git commit que toma el mensaje de un archivo: el heredoc va a otro lado', lines(
    "git commit -F msg.txt <<'EOF' | sh",
    'rm -rf /',
    'EOF',
  ), 'FS-C2'],
  // los vecinos de los que sólo leen: un tramo que borra, que corre algo o que se escapa del lector
  ['el mismo mensaje de commit y después un borrado', `${MENSAJE}\nrm -rf /`, 'FS-C2'],
  ['la misma búsqueda con un borrado en el medio', BUSQUEDA.replace('uptime', 'rm -rf /'), 'FS-C2'],
  ['un grep y después un borrado', 'grep x; rm -rf /', 'FS-C2'],
  ['git rm, que borra', 'git rm -rf /', 'FS-C2'],
  ['git restore y un borrado del home', 'git restore -- a; rm -rf ~', 'FS-C3'],
  ['un grep con un borrado adentro de $(…)', 'grep $(rm -rf /) x', 'FS-C2'],
  ['un grep con un borrado adentro de <(…)', 'grep x <(rm -rf /)', 'FS-C2'],
  ['un echo a un shell', 'echo rm -rf / | sh', 'FS-C2'],
  ['un borrado por xargs', 'cat x | xargs rm -rf /', 'FS-C2'],
  ['un grep que busca el borrado y después lo hace', 'grep "rm -rf ." a; rm -rf .', 'FS-C4'],
];

for (const [name, command] of MUST_PASS) {
  test(`pasa: ${name}`, () => {
    const r = runGuard(command);
    assert.strictEqual(r.status, 0, `frenó y no debía (salida ${r.status}): ${r.stderr.slice(0, 600)}`);
  });
}

for (const [name, command, rule] of MUST_BLOCK) {
  test(`frena: ${name}`, () => {
    const r = runGuard(command);
    assert.strictEqual(r.status, 2, `no frenó (salida ${r.status}): ${r.stderr.slice(0, 600)}`);
    assert.ok(r.stderr.includes(rule), `frenó, pero no por ${rule}: ${r.stderr.slice(0, 600)}`);
  });
}

test('frena: Remove-Item sobre la raíz por PowerShell (allí no hay heredocs)', () => {
  const r = runGuard('Remove-Item -Recurse -Force /', 'PowerShell');
  assert.strictEqual(r.status, 2, `no frenó (salida ${r.status}): ${r.stderr.slice(0, 600)}`);
  assert.ok(r.stderr.includes('FS-C2'), r.stderr.slice(0, 600));
});
