#!/usr/bin/env node
'use strict';
require('../../skills/tycon-pipeline/scripts/tests/lib/own-tmp.js'); // la carpeta temporal propia del archivo, borrada al salir
/**
 * secret-read-linear.test.js — la regla de lectura de secretos del freno de seguridad (SEC-C1, en su forma de bash y en
 * la de PowerShell) decide lo mismo que su expresión de siempre, `<programa>[[:space:]]+.*<ruta>`, sin el `.*`.
 *
 * QUÉ CUIDA: con el `.*`, la expresión regular de Linux (la de glibc, que usa bash) recorre el comando hasta el final
 * desde cada `cat`; con mil `cat` (`V=…; cat > $V/f; …`) el freno crecía con el cuadrado del largo (brakes-growth.test.js
 * lo midió en la CI: 3,97× al duplicar). Ahora la decide una pasada de awk renglón por renglón; sin awk, las expresiones
 * de siempre. Esta prueba fija que la decisión no cambió: cada caso corre el freno de verdad y lo compara con la
 * expresión de antes, escrita acá. Cubre el programa antes y después de la ruta, en otra sentencia o en otro renglón,
 * pegado a otra palabra, con tabulador, en mayúsculas, con las dos barras de Windows, una ruta seguida de un texto largo
 * y los mismos casos con un awk roto.
 * Diferencia conocida: la expresión de antes, con un idioma UTF-8, tomaba también los espacios de Unicode (un espacio
 * duro entre `cat` y la ruta) como separador; awk sólo los de ASCII. Bash no separa palabras con esos caracteres, así
 * que ese comando no lee nada.
 * tmp-de-la-maquina: los `/tmp/…` son texto de los comandos que el freno juzga; ninguno se corre ni escribe ahí.
 *
 * Correr: node --test scripts/tests/secret-read-linear.test.js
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

const LAB = fs.mkdtempSync(path.join(os.tmpdir(), 'secret-read-linear-'));
process.on('exit', () => fs.rmSync(LAB, { recursive: true, force: true }));

// un awk que falla y uno que sale bien sin contestar: el freno tiene que caer a las expresiones de siempre y decidir igual
const AWK_ROTO = {};
for (const [modo, cuerpo] of [['falla', 'exit 1'], ['mudo', 'exit 0']]) {
  AWK_ROTO[modo] = fs.mkdtempSync(path.join(LAB, `awk-${modo}-`));
  fs.writeFileSync(path.join(AWK_ROTO[modo], 'awk'), `#!/bin/sh\n${cuerpo}\n`, { mode: 0o755 });
}

/** Corre el freno con un comando, con una casa de prueba y tope de tiempo: { status, stderr }. */
function runGuard(command, tool = 'Bash', { awkRoto = false } = {}) {
  const home = fs.mkdtempSync(path.join(LAB, 'home-'));
  const env = { ...process.env, ...fakeHomeEnv(home) };
  for (const k of Object.keys(env)) if (/^TYCON_/.test(k)) delete env[k];
  if (awkRoto) env.PATH = `${AWK_ROTO[awkRoto]}${path.delimiter}${env.PATH}`;
  const input = { session_id: 's-secret-read', tool_use_id: 'u-secret-read', tool_name: tool, tool_input: { command }, cwd: home };
  const result = spawnSync('bash', [GUARD], {
    input: JSON.stringify(input),
    env, cwd: home, encoding: 'utf8', timeout: 60000, killSignal: 'SIGKILL', windowsHide: true,
  });
  assert.ok(!result.error, `el freno no terminó en 60 s (${result.error && result.error.code}): ${JSON.stringify(command)}`);
  return { status: result.status, stderr: result.stderr || '' };
}

// Las expresiones de antes, como las lee una expresión POSIX sin REG_NEWLINE: el `.` también cruza renglones.
const ESP = '[ \\t\\n\\r\\f\\v]';
const ANTES_BASH = new RegExp(`(^|${ESP})(cat|less|more|head|tail)${ESP}+[\\s\\S]*(~/\\.ssh/|/\\.ssh/id_|/\\.aws/credentials|/\\.aws/config)`);
const ANTES_PS = new RegExp(`(^|${ESP})(get-content|gc|type|cat)${ESP}+(-(literal)?path${ESP}+)?[\\s\\S]*`
  + '((~|\\$home|\\$env:userprofile)[\\\\/]\\.ssh[\\\\/]|[\\\\/]\\.ssh[\\\\/]id_|[\\\\/]\\.aws[\\\\/](credentials|config))', 'i');
const frenabaAntes = (c) => ANTES_BASH.test(c) || ANTES_PS.test(c);

// [qué mira, comando, herramienta, ¿frena?]: lo esperado se escribe a mano y además se compara con la expresión de antes.
const CASOS = [
  ['cat de una llave', 'cat ~/.ssh/id_rsa', 'Bash', true],
  ['less con ruta absoluta a una llave', 'less /home/u/.ssh/id_ed25519', 'Bash', true],
  ['head con opción', 'head -5 ~/.aws/credentials', 'Bash', true],
  ['tail de la configuración de aws', 'tail /root/.aws/config', 'Bash', true],
  ['cat de otro archivo de ~/.ssh', 'cat ~/.ssh/known_hosts', 'Bash', true],
  ['el cat antes, en otra sentencia', 'cat notas.txt; ls /root/.ssh/id_rsa', 'Bash', true],
  ['el cat antes, en otro renglón', 'more a.txt\nls ~/.aws/credentials', 'Bash', true],
  ['el cat sólo después de la ruta', 'ls ~/.ssh/; cat notas.txt', 'Bash', false],
  ['la ruta sin ~ ni id_', 'cat /x/.ssh/known_hosts', 'Bash', false],
  ['cat pegado a otra palabra', 'concat ~/.ssh/x', 'Bash', false],
  ['cat seguido de ; y no de un espacio', 'echo cat; ls ~/.ssh/', 'Bash', false],
  ['cat seguido de un espacio y un ;', 'echo cat ; ls ~/.ssh/', 'Bash', true],
  ['en mayúsculas (lo mira la forma de PowerShell)', 'CAT ~/.SSH/id_rsa', 'Bash', true],
  ['la ruta dos veces y el cat entre las dos', 'ls ~/.ssh/a; cat b; ls ~/.ssh/c', 'Bash', true],
  ['la ruta y después un texto largo, sin programa', `ls ~/.ssh/ ; echo ${'a'.repeat(100000)}`, 'Bash', false],
  ['el programa, la ruta y un texto largo', `cat x; ls ~/.ssh/ ; echo ${'a'.repeat(100000)}`, 'Bash', true],
  ['cat y la ruta separados por un tabulador', 'cat\t~/.ssh/id_rsa', 'Bash', true],
  ['Get-Content en un renglón y la ruta en el siguiente', 'Get-Content a.txt\ndir $HOME\\.ssh\\id_rsa', 'PowerShell', true],
  ['la ruta en un renglón y Get-Content en el siguiente', 'dir $HOME\\.ssh\\id_rsa\nGet-Content a.txt', 'PowerShell', false],
  ['el programa al final de un renglón y la ruta en el siguiente', 'echo cat\nls ~/.ssh/', 'Bash', true],
  ['el programa y la ruta en el mismo renglón, la ruta antes', 'ls ~/.aws/config; tail x\necho fin', 'Bash', false],
  ['mil cat y la ruta sólo al principio', `ls ~/.ssh/; ${Array.from({ length: 1000 }, (_, i) => `cat > /tmp/v${i}`).join('; ')}`, 'Bash', false],
  ['mil cat sin ninguna ruta de secretos', Array.from({ length: 1000 }, (_, i) => `V${i}=/tmp/v${i}; cat > $V${i}/f`).join('; '), 'Bash', false],
  ['Get-Content de una llave con barra invertida', 'Get-Content $HOME\\.ssh\\id_rsa', 'PowerShell', true],
  ['gc -Path de las credenciales de aws', 'gc -Path C:\\Users\\a\\.aws\\credentials', 'PowerShell', true],
  ['type con $env:USERPROFILE', 'type $env:USERPROFILE\\.ssh\\config', 'PowerShell', true],
  ['Get-Content antes, la ruta en otra sentencia', 'Get-Content notas.txt; dir C:\\x\\.ssh\\id_rsa', 'PowerShell', true],
  ['sólo listar la carpeta', 'Get-ChildItem $HOME\\.ssh', 'PowerShell', false],
  ['Get-Content después de la ruta', 'dir $HOME\\.ssh\\; Get-Content notas.txt', 'PowerShell', false],
];

// los mismos casos con un awk que falla (el camino de respaldo), salvo los largos
const CON_AWK_ROTO = [
  ['con awk roto: cat de una llave', 'cat ~/.ssh/id_rsa', 'Bash', true],
  ['con awk roto: Get-Content de una llave', 'Get-Content $HOME\\.ssh\\id_rsa', 'PowerShell', true],
  ['con awk roto: el cat sólo después de la ruta', 'ls ~/.ssh/; cat notas.txt', 'Bash', false],
].flatMap((c) => [[`${c[0]} (falla)`, c[1], c[2], c[3], 'falla'], [`${c[0]} (mudo)`, c[1], c[2], c[3], 'mudo']]);

for (const [nombre, comando, herramienta, frena, awkRoto] of [...CASOS, ...CON_AWK_ROTO]) {
  test(`SecretRead_${herramienta}_${nombre.replace(/[^A-Za-z0-9áéíóúñ]+/g, '_')}`, { skip: awkRoto && process.platform === 'win32' && 'el awk de mentira es un guion de sh' }, () => {
    assert.strictEqual(frenabaAntes(comando), frena, `la expresión de antes también ${frena ? 'frenaba' : 'dejaba pasar'}: ${comando.slice(0, 120)}`);
    const r = runGuard(comando, herramienta, { awkRoto });
    if (frena) {
      assert.strictEqual(r.status, 2, `frena (salió ${r.status}): ${comando.slice(0, 120)}\n${r.stderr.slice(0, 400)}`);
      assert.match(r.stderr, /SEC-C1/, `frena por SEC-C1: ${r.stderr.slice(0, 400)}`);
    } else {
      assert.doesNotMatch(r.stderr, /SEC-C1/, `no frena por SEC-C1: ${comando.slice(0, 120)}\n${r.stderr.slice(0, 400)}`);
    }
  });
}
