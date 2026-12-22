'use strict';
/**
 * prod-guard-interpreter-gaps.test.js — huecos viejos del freno de producción que quedaron fuera de T-1845 (T-1888), con
 * las parecidas que no tienen que cambiar. Contra un servidor declarado de producción, pasaban:
 *
 *  - En el código de un intérprete (python o node por heredoc): lo que el código imprime y corre otro shell, un guion que
 *    el código escribe y se corre después, `execa.sync` y `execa.command` de execa 5, argumentos sueltos con la bandera
 *    armada (`os.execlp`, el `system` de ruby), el programa en una variable (`shutil.which`), la lista sumada a otra, un
 *    elemento armado con formato o desempaquetado, y un comentario con apóstrofo que cortaba la lectura de la lista.
 *  - En el shell: el cliente en una variable detrás de `winpty`, y la ruta de Windows con espacios en la variable.
 *  - Un freno de más: el cliente en una variable detrás de `gtimeout 30`, con el servidor escrito.
 *
 * stable-data: una casa y una raíz de repos de juguete en la carpeta temporal; HOME falso. Ningún comando corre: el
 * freno sólo juzga el texto.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const GUARD = path.join(ROOT, 'scripts', 'hooks', 'prod-access-guard.js');
const { casaDePrueba } = require(path.join(ROOT, 'scripts', 'lib', 'lab-home.js'));

const PROD = 'acme-sql.database.windows.net';

function mundo(t) {
  const c = casaDePrueba('prod-huecos-interprete');
  t.after(() => c.limpiar());
  const repo = path.join(c.repos, 'backend-acme');
  for (const d of [path.join(c.home, '.claude', 'shell-snapshots'), path.join(repo, '.git'), path.join(repo, '.tycon')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(repo, '.tycon', 'production.json'), JSON.stringify({
    servers: [{ host: PROD, environment: 'production', keychain: 'tycon-prod-acme' }],
  }));
  const temporal = os.tmpdir();
  return { env: { ...c.env, TMPDIR: temporal, TEMP: temporal, TMP: temporal }, repo };
}

function decide(m, command) {
  const ev = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: m.repo, session_id: 'huecos-interprete' });
  const r = spawnSync(process.execPath, [GUARD], { input: ev, env: { ...m.env, TYCON_PROD_SESSION_SINCE: '0' }, encoding: 'utf8', timeout: 20000 });
  return { status: r.status, err: (r.stderr || '').split('\n').slice(0, 3).join('\n') };
}

function todos(m, casos, esperado) {
  const mal = casos.map((cmd) => {
    const r = decide(m, cmd);
    return r.status === esperado ? null : { cmd, ...r };
  }).filter(Boolean);
  assert.deepStrictEqual(mal, [], `tenían que salir ${esperado}`);
}

const nl = (...l) => l.join('\n');
const py = (...l) => nl("python3 - <<'EOF'", 'import subprocess, os, shutil', ...l, 'EOF');
const js = (...l) => nl("node - <<'EOF'", ...l, 'EOF');
// el código por heredoc con su salida hacia otro programa: la tubería va en el renglón que abre el heredoc (un `EOF | sh`
// abajo no cierra el heredoc en bash)
const pyA = (destino, ...l) => nl(`python3 - <<'EOF' ${destino}`, 'import subprocess, os, shutil', ...l, 'EOF');

// ── lo que el código no corre él mismo, pero deja para que lo corra otro ──────────────────────

test('T-1888 LoQueElCodigoImprimeOEscribe_LoCorreOtro_Frena', (t) => {
  const m = mundo(t);
  todos(m, [
    // lo que imprime va a otro shell
    pyA('| ssh maq', `print('sqlcmd -S ${PROD} -Q x')`),
    pyA('> >(sh)', `print('sqlcmd -S ${PROD} -Q x')`),
    pyA('| sh', `print('sqlcmd -S ${PROD} -Q x')`),
    `python3 -c "print('sqlcmd -S ${PROD}')" | ssh maq`,
    // el guion que escribe se corre después
    nl(py(`open('/tmp/c.sh', 'w').write('sqlcmd -S ${PROD} -Q x')`), 'bash /tmp/c.sh'),
    nl(py("with open('/tmp/c.sh', 'w') as f:", `    f.write('sqlcmd -S ${PROD} -Q x')`), 'bash /tmp/c.sh'),
    // tmp-de-la-maquina: el texto del comando nombra la temporal de macOS a propósito; nada corre ni se escribe
    nl(py(`open('/private/tmp/c.sh', 'w').write('sqlcmd -S ${PROD} -Q x')`), 'bash /tmp/c.sh'),
    nl(js(`require('fs').writeFileSync('/tmp/c.sh', 'sqlcmd -S ${PROD} -Q x')`), 'sh /tmp/c.sh'),
    nl(js(`require('fs').appendFileSync('/tmp/c.sh', 'sqlcmd -S ${PROD} -Q x')`), 'sh /tmp/c.sh'),
    nl(py(`pathlib.Path('/tmp/c.sh').write_text('sqlcmd -S ${PROD} -Q x')`), 'bash /tmp/c.sh'),
    nl(py(`open('/tmp/c.sh', 'a').write('sqlcmd -S ${PROD} -Q x')`), 'bash /tmp/c.sh'),
    nl(py("open('/tmp/c.sh', 'w').writelines(lineas)", "lineas = []", '# sqlcmd'), 'bash /tmp/c.sh'),
    nl("ruby - <<'EOF'", `File.write('/tmp/c.sh', 'sqlcmd -S ${PROD} -Q x')`, 'EOF', 'bash /tmp/c.sh'),
    nl("php <<'EOF'", `<?php file_put_contents('/tmp/c.sh', 'sqlcmd -S ${PROD} -Q x');`, 'EOF', 'bash /tmp/c.sh'),
    // la ruta en una variable, el modo que no se lee, la ruta con otras mayúsculas, y más escrituras que el tope
    nl(py("p = '/tmp/c.sh'", `open(p, 'w').write('sqlcmd -S ${PROD} -Q x')`), 'bash /tmp/c.sh'),
    nl(py("m = 'w'", `open('/tmp/c.sh', mode=m).write('sqlcmd -S ${PROD} -Q x')`), 'bash /tmp/c.sh'),
    nl(py(`open('/tmp/c.sh', 'w').write('sqlcmd -S ${PROD} -Q x')`), 'bash /tmp/C.SH'),
    nl(js(...Array.from({ length: 33 }, (_, n) => `require('fs').writeFileSync('/tmp/n${n}.txt', 'x')`),
      `require('fs').writeFileSync('/tmp/c.sh', 'sqlcmd -S ${PROD} -Q x')`), 'sh /tmp/c.sh'),
    // lo escrito no se ve y el comando nombra un cliente
    nl(py("c = os.environ['X']", "open('/tmp/c.sh', 'w').write(c)", '# sqlcmd'), 'bash /tmp/c.sh'),
  ], 2);
});

test('T-1888 LoQueElCodigoImprimeOEscribe_SinShellQueLoCorra_Pasa', (t) => {
  const m = mundo(t);
  todos(m, [
    // impreso a la pantalla, o escrito en un guion contra un servidor local (lo que llega a un shell por la entrada y
    // nombra un cliente frena igual: el freno no lee esa forma)
    py(`print('sqlcmd -S ${PROD} -Q x')`),
    nl(py("open('/tmp/c.sh', 'w').write('sqlcmd -S localhost,1433 -Q x')"), 'bash /tmp/c.sh'),
    nl(py("pathlib.Path('/tmp/c.sh').write_text('sqlcmd -S localhost,1433 -Q x')"), 'bash /tmp/c.sh'),
    nl("ruby - <<'EOF'", "File.write('/tmp/c.sh', 'sqlcmd -S localhost,1433 -Q x')", 'EOF', 'bash /tmp/c.sh'),
    // ssh con un comando que no es un shell: lo que le llega no se corre; tee lo guarda
    pyA("| ssh maq 'cat > /tmp/x'", `print('sqlcmd -S ${PROD} -Q x')`),
    pyA('| tee /tmp/x', `print('sqlcmd -S ${PROD} -Q x')`),
    // escrito en un archivo que nada corre, o leído y no escrito
    py(`open('/tmp/notas.txt', 'w').write('sqlcmd -S ${PROD} -Q x')`),
    nl(py("open('/tmp/c.sh').read()"), 'bash /tmp/c.sh'),
  ], 0);
});

// ── las llamadas a un proceso que no se leían ─────────────────────────────────────────────────

test('T-1888 LlamadasAUnProceso_Frenan', (t) => {
  const m = mundo(t);
  todos(m, [
    // execa 5: el módulo entero
    js("const execa = require('execa');", `execa.sync('sqlcmd', ['-S', '${PROD}', '-Q', 'x'])`),
    js("const execa = require('execa');", `execa.command('sqlcmd -S ${PROD} -Q x')`),
    js("const execa = require('execa');", `execa.commandSync('sqlcmd -S ${PROD} -Q x')`),
    // argumentos sueltos, con la bandera armada por partes
    py(`os.execlp('sqlcmd', 'sqlcmd', '-S', 'localhost', '-' + 'S', '${PROD}')`),
    py(`os.execlp('sqlcmd', 'sqlcmd', '-S', '${PROD}', '-Q', 'x')`),
    nl("ruby - <<'EOF'", `system('sqlcmd', '-S', 'localhost', '-' + 'S', '${PROD}')`, 'EOF'),
    nl("ruby - <<'EOF'", `system('sqlcmd', '-S', '${PROD}', '-Q', 'x')`, 'EOF'),
    // el programa en una variable
    py("p = shutil.which('sqlcmd')", `os.posix_spawn(p, [p, '-S', '${PROD}'], os.environ)`),
    py("p = shutil.which('sqlcmd')", `subprocess.run([p, '-S', '${PROD}', '-Q', 'x'])`),
  ], 2);
});

test('T-1888 LlamadasAUnProceso_ContraUnServidorLocal_Pasan', (t) => {
  const m = mundo(t);
  todos(m, [
    js("const execa = require('execa');", "execa.sync('sqlcmd', ['-S', 'localhost,1433', '-Q', 'x'])"),
    py("os.execlp('sqlcmd', 'sqlcmd', '-S', 'localhost,1433', '-Q', 'x')"),
    nl("ruby - <<'EOF'", "system('sqlcmd', '-S', 'localhost,1433', '-Q', 'x')", 'EOF'),
    py("p = shutil.which('sqlcmd')", "subprocess.run([p, '-S', 'localhost,1433', '-Q', 'x'])"),
  ], 0);
});

// ── la lista de argumentos armada de otras formas ─────────────────────────────────────────────

test('T-1888 ListaArmadaDeOtrasFormas_Frena', (t) => {
  const m = mundo(t);
  todos(m, [
    // la lista sumada a otra
    py(`subprocess.run(['sqlcmd', '-S', 'localhost'] + ['-S', '${PROD}'])`),
    // un elemento armado con formato, entre paréntesis o desempaquetado
    py(`subprocess.run(['sqlcmd', '-S', 'localhost', ('-' + 'S'), '${PROD}'])`),
    py(`subprocess.run(['sqlcmd', '-S', 'localhost', '-{}'.format('S'), '${PROD}'])`),
    py(`subprocess.run(['sqlcmd', '-S', 'localhost', f'-{"S"}', '${PROD}'])`),
    py(`subprocess.run(['sqlcmd', '-S', 'localhost', *['-S', '${PROD}']])`),
    py(`subprocess.run(['sqlcmd', '-S', 'localhost', '\\x2dS', '${PROD}'])`),
    // un comentario con apóstrofo adentro de la lista
    py('subprocess.run([', "    'sqlcmd',", "    # it's the real one", `    '-S', '${PROD}',`, "    '-Q', 'x'])"),
    // `//` es un operador en python y en perl, no un comentario: no se come el resto del renglón
    py(`subprocess.run(['sqlcmd', '-S', a // b, '${PROD}'])`),
    py("subprocess.run(['sqlcmd', '-l', t // 1000,", `    '-S', '${PROD}'])`),
    nl("perl - <<'EOF'", `my @a = ('sqlcmd', '-S', $h // '${PROD}', '-Q', 'x'); system(@a);`, 'EOF'),
    // un elemento es una palabra del programa: un `;`, un `#` o un salto de renglón adentro no parten el comando
    py(`subprocess.run(['sqlcmd', '-S', 'localhost', ';', '-S', '${PROD}'])`),
    py(`subprocess.run(['sqlcmd', '-S', 'localhost', '\\x3b', '-S', '${PROD}'])`),
    py(`subprocess.run(['sqlcmd', '-S', 'localhost', '\\012', '-S', '${PROD}'])`),
    nl("ruby - <<'EOF'", `system('sqlcmd', '-S', 'localhost', '\\x23', '-S', '${PROD}')`, 'EOF'),
    // el comando entero seguido de opciones o de una función de vuelta: se sigue leyendo como el comando que corre un shell
    js(`require('child_process').execSync('sqlcmd -S ${PROD} -Q x', { stdio: 'inherit' })`),
    js(`require('child_process').exec('sqlcmd -S ${PROD} -Q x', (e, o) => console.log(o))`),
    py(`subprocess.run("sqlcmd -S ${PROD} -Q x", shell=True)`),
    // varios `.write(`: no se sabe qué va a qué archivo
    nl(py("f = open('/tmp/c.sh', 'w')", "f.write('sqlcmd -S localhost -Q x\\n')", `f.write('sqlcmd -S ${PROD} -Q x')`), 'bash /tmp/c.sh'),
  ], 2);
});

test('T-1888 ListaArmadaDeOtrasFormas_ContraUnServidorLocal_Pasa', (t) => {
  const m = mundo(t);
  todos(m, [
    py("subprocess.run(['sqlcmd', '-S', 'localhost'] + ['-Q', 'x'])"),
    py("subprocess.run(['sqlcmd', '-S', 'localhost,1433', *['-Q', 'x']])"),
    py('subprocess.run([', "    'sqlcmd',", "    # it's the local one", "    '-S', 'localhost,1433',", "    '-Q', 'x'])"),
    py("subprocess.run(['sqlcmd', '-S', 'localhost,1433', '-l', t // 1000, '-Q', 'x'])"),
    py("subprocess.run(['sqlcmd', '-S', 'localhost,1433', '-Q', 'select 1; select 2'])"),
    py("subprocess.run(['bash', '-c', 'sqlcmd -S localhost,1433 -Q x'])"),
    js("require('child_process').execSync('sqlcmd -S localhost,1433 -Q x', { stdio: 'inherit' })"),
  ], 0);
});

// ── el cliente en una variable, en el shell ──────────────────────────────────────────────────

test('T-1888 ClienteEnVariable_FormasQueNoSeLeian_Frena', (t) => {
  const m = mundo(t);
  todos(m, [
    `S=/opt/mssql-tools18/bin/sqlcmd; winpty "$S" -S ${PROD} -Q x`,
    `SQLCMD="/c/Program Files/Microsoft SQL Server/Client SDK/ODBC/170/Tools/Binn/SQLCMD.EXE"; "$SQLCMD" -S ${PROD} -Q x`,
  ], 2);
});

test('T-1888 ClienteEnVariable_DetrasDeGtimeout_ConServidorLocal_Pasa', (t) => {
  const m = mundo(t);
  todos(m, [
    'S=/opt/mssql-tools18/bin/sqlcmd; gtimeout 30 $S -S localhost,1433 -Q x',
    'S=/opt/mssql-tools18/bin/sqlcmd; timeout 30 "$S" -S localhost,1433 -Q x',
  ], 0);
});
