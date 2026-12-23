'use strict';
/**
 * prod-guard-false-stops.test.js — comandos de todos los días que nombran algo de producción sin tocarlo.
 *
 * Tres formas que el freno tomaba por una escritura o una consulta, cada una con las parecidas que sí tienen que frenar:
 *  - un programa de node o python por la entrada estándar que nombra el catálogo adentro de una oración que escribe en
 *    otro archivo;
 *  - el cuerpo de un heredoc que sólo va a un archivo, con otro comando después;
 *  - una lista de archivos de git que un guion recibe como argumento.
 *
 * stable-data: una casa y una raíz de repos de juguete en la carpeta temporal; HOME falso. Ningún comando corre: el
 * freno sólo juzga el texto.
 */
// partida sin mover sus pruebas: cada parte es prod-guard-false-stops.p<k>.test.js (cuáles, suite-parts.json de esta carpeta)
const test = require('./lib/suite-parts.js').test;
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const GUARD = path.join(ROOT, 'scripts', 'hooks', 'prod-access-guard.js');
const BATCH = path.join(ROOT, 'scripts', 'tests', 'lib', 'brake-batch.js');
const { casaDePrueba } = require(path.join(ROOT, 'scripts', 'lib', 'lab-home.js'));

const PROD = 'acme-sql.database.windows.net';
const CATALOGO = '.tycon/production.json';

function mundo(t) {
  const c = casaDePrueba('prod-freno-de-mas');
  t.after(() => c.limpiar());
  const repo = path.join(c.repos, 'backend-acme');
  const w = path.join(c.dir, 'w');
  for (const d of [path.join(c.home, '.claude', 'shell-snapshots'), path.join(repo, '.git'), path.join(repo, '.tycon'), path.join(repo, 'guides'), path.join(repo, 'scripts'), w]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(repo, 'guides', 'a.md'), 'x\n');
  fs.writeFileSync(path.join(repo, 'scripts', 'lint.js'), 'console.log(process.argv)\n');
  fs.writeFileSync(path.join(repo, 'scripts', 'lint.py'), 'import sys\nprint(sys.argv)\n');
  // un guion recién hecho en la carpeta temporal: puede correr lo que recibe
  fs.writeFileSync(path.join(w, 'g.js'), 'console.log(process.argv)\n');
  fs.writeFileSync(path.join(repo, '.tycon', 'production.json'), JSON.stringify({
    servers: [{ host: PROD, environment: 'production', keychain: 'tycon-prod-acme' }],
  }));
  // la temporal del freno es la que contiene a la casa, y no la de la casa: en Windows sólo reconoce la del ambiente
  const temporal = os.tmpdir();
  return { env: { ...c.env, TMPDIR: temporal, TEMP: temporal, TMP: temporal }, repo, w: w.replace(/\\/g, '/'), t };
}

// Lo que espera la prueba a que el freno conteste un caso. Vencido, el caso dice «no contestó a tiempo»: la máquina
// lenta, y no un freno que dejó pasar.
const TIMEOUT_MS = 20000;
const event = (m, command) => JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: m.repo, session_id: 'freno-de-mas' });
const firstLines = (s) => (s || '').split('\n').slice(0, 3).join('\n');

// El freno suelto, como lo lanza la herramienta: un proceso por comando (y, si nombra algo protegido, el proceso vigilado
// que el freno lanza detrás). Lo usa sólo la prueba que compara la tanda con él.
function decideAlone(m, command) {
  const r = spawnSync(process.execPath, [GUARD], { input: event(m, command), env: { ...m.env, TYCON_PROD_SESSION_SINCE: '0' }, encoding: 'utf8', timeout: TIMEOUT_MS, windowsHide: true });
  const timedOut = !!(r.error && r.error.code === 'ETIMEDOUT');
  return { status: timedOut ? null : r.status, err: firstLines(r.stderr), timedOut };
}

// Todos los comandos de un `todos` en UNA lanzada de node (scripts/tests/lib/brake-batch.js): cada uno en un hilo propio que
// carga el freno desde cero. Con un proceso por comando la suite lanza unos 800, y en Windows, donde el antivirus revisa
// cada uno, no entra en su tope de 600 s.
function decideBatch(m, commands) {
  const job = { guard: GUARD, argv: ['--under-watch'], timeoutMs: TIMEOUT_MS, events: commands.map((c) => event(m, c)) };
  const r = spawnSync(process.execPath, [BATCH], { input: JSON.stringify(job), env: { ...m.env, TYCON_PROD_SESSION_SINCE: '0' }, encoding: 'utf8', timeout: commands.length * TIMEOUT_MS + 60000, windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  assert.strictEqual(r.status, 0, `la tanda de ${commands.length} comandos no terminó: ${r.error || ''} ${firstLines(r.stderr)}`);
  return JSON.parse(r.stdout).map((x) => ({ status: x.status, err: firstLines(x.stderr), timedOut: x.timedOut, ms: x.ms }));
}

// Qué le pasó a un caso que no salió como se esperaba: «no contestó a tiempo» (cortado a los TIMEOUT_MS) no es lo mismo que
// «dejó pasar» (contestó 0 donde tenía que frenar) ni que «frenó de más».
function outcome(r, expected) {
  if (r.timedOut) return `no contestó a tiempo (cortado a los ${TIMEOUT_MS / 1000} s)`;
  if (expected === 2 && r.status === 0) return 'dejó pasar';
  if (expected === 0 && r.status === 2) return 'frenó de más';
  return `salió ${r.status}`;
}

// Un caso que usa una forma del shell que el lector común no lee (`FORMAS_SIN_LEER`) y nombra el catálogo: el freno no
// la sigue y frena con «no sé», también cuando el comando sólo leía. Cada uno va marcado, a la vista. Las formas y la
// regla: scripts/tests/unread-forms.test.js.
const noSe = (cmd) => ({ noSe: cmd });
// Un caso que pasa y es tan largo que, con la máquina cargada, el reloj de 5 s del freno puede vencerse antes de leerlo
// entero: el freno frena entonces con su «no sé» del reloj, a propósito (prod-guard-answers-in-time.test.js). Se aceptan
// las dos respuestas: que pase, o ese «no sé» del reloj, que queda a la vista como NO MEDIDO. Cualquier otro motivo, un
// freno que no contesta o que muere, sigue en rojo.
const slow = (cmd) => ({ slow: cmd });
const CLOCK_RAN_OUT = /^Motivo: no sé: el freno no pudo decidir: su reloj de 5 s se venció y quedó sin leer /m;
function todos(m, casos, esperado) {
  const cmds = casos.map((c) => (c && c.noSe ? c.noSe : c && c.slow ? c.slow : c));
  const res = decideBatch(m, cmds);
  const mal = casos.map((c, i) => {
    const marcado = !!(c && c.noSe);
    const r = res[i];
    if (c && c.slow && r.status === 2 && CLOCK_RAN_OUT.test(r.err)) {
      m.t.diagnostic(`NO MEDIDO: el reloj del freno se venció (${Math.round(r.ms)} ms) — ${cmds[i].slice(0, 60)}…`);
      return null;
    }
    const bien = marcado ? r.status === 2 && /Motivo: no sé: /.test(r.err) : r.status === esperado;
    return bien ? null : { cmd: cmds[i], ...(marcado ? { esperaba: '«no sé»' } : {}), desenlace: outcome(r, marcado ? 2 : esperado), status: r.status, err: r.err, ms: r.ms };
  }).filter(Boolean);
  assert.deepStrictEqual(mal, [], `tenían que salir ${esperado}`);
}

const nl = (...l) => l.join('\n');
const porEntrada = (interprete, ...l) => nl(`${interprete} <<'EOF'`, ...l, 'EOF');

// ── un programa por la entrada estándar ───────────────────────────────────────────────────────

test('ProgramaPorEntrada_NombraElCatalogoEnUnaOracion — edita una guía, y pasa', (t) => {
  const m = mundo(t);
  todos(m, [
    porEntrada('node -', "const fs = require('fs');", "const f = 'guides/a.md';", "let t = fs.readFileSync(f, 'utf8');",
      `t = t.replace('x', 'El catálogo ${CATALOGO} se edita con el editor');`, 'fs.writeFileSync(f, t);'),
    porEntrada('node', "const fs = require('fs');", `fs.writeFileSync('guides/a.md', "El catálogo \`${CATALOGO}\` se edita con el editor\\n");`),
    porEntrada('python3 -', "p = 'guides/a.md'", `open(p, 'w').write('El catálogo ${CATALOGO} se edita con el editor')`),
    porEntrada('python3 -', "p = 'guides/a.md'", 's = """', `- El catálogo \`${CATALOGO}\` se edita con el editor.`, '"""', "open(p, 'w').write(s)"),
    porEntrada('node -', `// el catálogo ${CATALOGO} queda como está`, "require('fs').writeFileSync('guides/a.md', 'hola');"),
    // una división en el renglón siguiente a `i++` o `i--` no abre una expresión regular (T-1308)
    porEntrada('node -', 'let i = 1; let x = i++', `/ 2; console.log('El catálogo ${CATALOGO} es una guía de ayuda');`),
    porEntrada('node -', 'let i = 1; let x = i--', '', `  / 2; console.log('El catálogo ${CATALOGO} es una guía de ayuda');`),
    porEntrada('node -', 'let i = 1; let x = i++', '', `  / 2; console.log('El catálogo ${CATALOGO} es una guía de ayuda');`),
  ], 0);
});

test('ProgramaPorEntrada_PuedeTocarElCatalogo — la ruta suelta, la lista o un comando adentro siguen frenados', (t) => {
  const m = mundo(t);
  todos(m, [
    porEntrada('node -', `require('fs').writeFileSync('${CATALOGO}', '{}');`),
    porEntrada('node -', `const f = "${CATALOGO}";`, "require('fs').writeFileSync(f, 'el catálogo nuevo de la casa');"),
    porEntrada('node -', `const f = \`\${process.cwd()}/${CATALOGO}\`;`, "require('fs').writeFileSync(f, '{}');"),
    porEntrada('python3 -', `open('${CATALOGO}', 'w').write('{}')`),
    // una oración y, además, la ruta suelta
    porEntrada('python3 -', `print('El catálogo ${CATALOGO} se edita con el editor')`, `open('${CATALOGO}', 'w').write('{}')`),
    // una lista de rutas no es una oración
    porEntrada('python3 -', `for f in 'guides/a.md ${CATALOGO} docs/b.md'.split():`, "    open(f, 'w').write('')"),
    porEntrada('python3 -', 's = """', 'guides/a.md', CATALOGO, '"""', 'for f in s.split():', "    open(f, 'w').write('')"),
    // el texto es un comando que el programa corre
    porEntrada('node -', `require('child_process').execSync('cp otro catalogo nuevo ${CATALOGO}');`),
    porEntrada('python3 -', 'import os', `os.system('rm -f este archivo viejo ${CATALOGO}')`),
    // la ruta entre comillas adentro de otra comilla, y una expresión regular con una comilla
    porEntrada('node -', `const r = /"/; require('fs').writeFileSync('${CATALOGO}', 'uno dos tres'); const z = "fin";`),
    // una división detrás de `i--` o `i++` no abre una expresión regular que se coma las comillas
    porEntrada('node -', `let i = 4; i-- / '/'; require('fs').writeFileSync("${CATALOGO}", '{}'); // el archivo de datos '`),
    porEntrada('node -', `let i = 4; i++ / 2; require('fs').writeFileSync("${CATALOGO}", '{}'); // el archivo de datos '`),
    porEntrada('node -', 'let i = 4; let x = i++', `/ 2; require('fs').writeFileSync("${CATALOGO}", '{}'); // el archivo de datos '`),
    // el `--` de la cola de un comentario no es un `i--`: lo que sigue es una expresión regular con una comilla
    porEntrada('node -', '// fin --', `/"/.test(x); require('fs').writeFileSync('${CATALOGO}', '{}'); const z = "el texto de antes";`),
    // ni la de un renglón que node toma por comentario y el lector no corta
    porEntrada('node -', '#!/usr/bin/env node --', `/"/.test(''); require('fs').writeFileSync('${CATALOGO}', '{}'); const zeta = "a"; // "`),
    porEntrada('node -', '<!-- nota --', `/"/.test(''); require('fs').writeFileSync('${CATALOGO}', '{}'); const zeta = "a"; // "`),
    porEntrada('node -', 'var nota', '--> nota --', `/"/.test(''); require('fs').writeFileSync('${CATALOGO}', '{}'); const zeta = "a"; // "`),
    // sin comillas en el delimitador, el shell expande el cuerpo
    nl('node - <<EOF', `require('fs').writeFileSync('guides/a.md', 'El catálogo ${CATALOGO} $(date) se edita');`, 'EOF'),
    // un intérprete que el freno no sabe leer
    porEntrada('ruby', `File.write('guides/a.md', 'El catálogo ${CATALOGO} se edita con el editor')`),
    // la mención es la cola de una ruta con blancos: las palabras de la carpeta no hacen una oración
    porEntrada('python3 -', `open('/Volumes/Disco de Ana Maria/repo/${CATALOGO}', 'w').write('{}')`),
    porEntrada('python3 -', 'import shutil', `shutil.copy('nuevo.json', 'copia de respaldo/${CATALOGO}')`),
    // un programa que corre otro con un nombre que lleva el verbo adentro
    porEntrada('python3 -', 'import os', `os.posix_spawn('/bin/sh', ['sh', '-c', 'cp el archivo nuevo ${CATALOGO}'], os.environ)`),
  ], 2);
});

// ── un heredoc a un archivo, con otro comando después ─────────────────────────────────────────

const aArchivo = (m, cuerpo, cola, destino = `${m.w}/x.md`) => nl(`cat > ${destino} <<'EOF'`, cuerpo, 'EOF', cola);

test('HeredocAArchivo_ConOtroComandoDespues — el cuerpo es texto, y pasa', (t) => {
  const m = mundo(t);
  const tabla = '| cliente | sqlcmd (el de siempre) |';
  todos(m, [
    aArchivo(m, '| a | (constructor y corte) |', 'git status --short'),
    // sin nada después: una tabla que nombra un cliente con un paréntesis tampoco es un cliente que corre
    nl(`cat > ${m.w}/x.md <<'EOF'`, tabla, 'EOF'),
    nl(`cat > ${m.w}/x.md <<'EOF' && git status --short`, '| a | (constructor y corte) |', 'EOF'),
    aArchivo(m, tabla, 'git status --short'),
    aArchivo(m, tabla, 'git diff --stat && git log --oneline -3'),
    aArchivo(m, tabla, `wc -l ${m.w}/x.md | tail -1`),
    aArchivo(m, tabla, `node scripts/lint.js ${m.w}/x.md`),
    aArchivo(m, tabla, `node scripts/lint.js ${m.w}/x.md && git status --short`),
  ], 0);
});

test('HeredocAArchivo_QueDespuesCorre — el cuerpo que algo puede correr sigue frenado', (t) => {
  const m = mundo(t);
  const consulta = `sqlcmd -S ${PROD} -Q "select 1"`;
  todos(m, [
    aArchivo(m, consulta, `bash ${m.w}/x.md`),
    aArchivo(m, consulta, `git status; sh < ${m.w}/x.md`),
    aArchivo(m, consulta, `cat ${m.w}/x.md | bash`),
    aArchivo(m, consulta, `bash -c 'bash ${m.w}/x.md'`),
    aArchivo(m, consulta, `git -c core.pager='sh ${m.w}/x.md' log`),
    aArchivo(m, consulta, `GIT_PAGER='sh ${m.w}/x.md' git log`),
    aArchivo(m, consulta, `find ${m.w} -name x.md -exec sh {} \\;`),
    aArchivo(m, consulta, `node ${m.w}/x.md`),
    aArchivo(m, consulta, `node -e 'require("child_process").execSync("sh ${m.w}/x.md")'`),
    aArchivo(m, consulta, `node --require ${m.w}/x.md scripts/lint.js`),
    // un archivo de código al lado de un intérprete: lo puede cargar
    aArchivo(m, consulta, 'node scripts/lint.js', `${m.w}/x.js`),
    // un guion de la carpeta temporal, recién hecho, puede correr el archivo que recibe
    aArchivo(m, consulta, `node ${m.w}/g.js ${m.w}/x.md`),
    nl("bash <<'EOF'", consulta, 'EOF', 'git status --short'),
  ], 2);
});

test('PalabraConstructor — el nombre de una propiedad de todo objeto no es un cliente ni un intérprete', (t) => {
  const m = mundo(t);
  todos(m, [
    'constructor -c sqlcmd',
    nl("bash <<'EOF'", 'constructor -c x sqlcmd', 'EOF'),
    nl("bash <<'EOF'", 'echo a | (constructor y corte)', 'EOF'),
    'echo sqlcmd; __proto__ -c x',
  ], 0);
});

// ── una lista de archivos como argumento ──────────────────────────────────────────────────────

test('ListaDeGitComoArgumento — un guion que recibe los nombres de git no escribe sobre ellos, y pasa', (t) => {
  const m = mundo(t);
  todos(m, [
    `F=$(git diff --name-only origin/main -- .tycon); node scripts/lint.js --files "$F" > ${m.w}/o.json`,
    `F=$(git diff --name-only origin/main...HEAD -- src .tycon | tr '\\n' ','); node scripts/lint.js --files "$F" > ${m.w}/o.json`,
    'F=$(git ls-files .tycon) && python3 scripts/lint.py "$F"',
    'node scripts/lint.js --files "$(git diff --name-only -- .tycon)"',
  ], 0);
});

test('NombreQueSaleDeUnaVariable_YSeEscribe — sigue frenado', (t) => {
  const m = mundo(t);
  todos(m, [
    `F=$(ls ${CATALOGO}); rm "$F"`,
    'F=$(git ls-files .tycon); rm $F',
    'F=$(git ls-files .tycon); echo x > "$F"',
    'F=$(git ls-files .tycon); tee "$F" < otro.json',
    `F=$(git ls-files ${CATALOGO}); node scripts/lint.js "$F"`,
    'F=$(git ls-files .tycon/*); node scripts/lint.js "$F"',
    'F=$(ls .tycon); node scripts/lint.js ".tycon/$F"',
    `F=$(git ls-files .tycon); node -e 'require("fs").writeFileSync(process.argv[1], "")' "$F"`,
    'F=$(git ls-files .tycon); sed -i "" s/a/b/ "$F"',
    'F=$(git ls-files .tycon); bash -c "rm $F"',
    // un salto de renglón adentro de la sustitución es otro comando, no parte de la lista
    'node scripts/lint.js "$(git ls-files .tycon\ntouch .tycon/x)"',
    'F=$(git ls-files .tycon\ncp otro.json .tycon/x); node scripts/lint.js "$F"',  ], 2);
});

// ── una lista que llega a la variable de un read ──────────────────────────────────────────────

test('ListaDeGitPorRead_YSeEscribe — un while read que borra la lista de git sigue frenado (T-1302)', (t) => {
  const m = mundo(t);
  todos(m, [
    'git ls-files .tycon | while read f; do rm "$f"; done',
    'git ls-files .tycon | while IFS= read -r f; do rm -- "$f"; done',
    'git ls-files .tycon | while read -r f; do echo x > "$f"; done',
    'while read f; do rm "$f"; done < <(git ls-files .tycon)',
    'while read -r a b; do rm "$b"; done < <(git ls-files -s .tycon)',
    'git ls-files .tycon | { read f; rm "$f"; }',
    'read f <<< "$(git ls-files .tycon)"; rm "$f"',
    'mapfile -t L < <(git ls-files .tycon); rm "${L[@]}"',
    'git ls-files .tycon | while read; do rm "$REPLY"; done',
    'ls .tycon | while read f; do mv ".tycon/$f" /tmp/; done',
    // un lazo adentro del cuerpo no corta la lectura
    'git ls-files .tycon | while read f; do for x in 1; do :; done; rm "$f"; done',
    // el read no es el primer comando del grupo o del lazo que recibe la lista
    'git ls-files .tycon | { echo hola; read f; rm "$f"; }',
    'git ls-files .tycon | while true; do read f; rm "$f"; done',
    'git ls-files .tycon | while read a; do read f; rm "$f"; done',
    'git ls-files .tycon | ( cd . ; while read f; do rm "$f"; done )',
    '{ read f; rm "$f"; } < <(git ls-files .tycon)',
    'if read f; then rm "$f"; fi < <(git ls-files .tycon)',
    // un arreglo de read, un read de otra variable y una entrada que abre exec
    `IFS=$'\\n' read -d '' -r -a L < <(git ls-files .tycon); rm "\${L[@]}"`,
    'git ls-files .tycon | while read f; do read -r g <<< "$f"; rm "$g"; done',
    'exec 3< <(git ls-files .tycon); read f <&3; rm "$f"',
    // un read que puede no correr no borra de dónde salió la variable
    'F=$(git ls-files .tycon); if false; then read F; fi; rm $F',
    'F=$(git ls-files .tycon); while false; do read F; done; rm $F',
    'F=$(git ls-files .tycon); case x in y) read F;; esac; rm $F',
    'F=$(git ls-files .tycon); g() { read F; }; rm $F',
    'F=$(git ls-files .tycon); false && { read F; }; rm $F',
    // ni uno que corre en otro shell, en segundo plano o detrás de una tubería
    'F=$(git ls-files .tycon); echo guides/a.md | read F; rm $F',
    'F=$(git ls-files .tycon); echo guides/a.md | while read F; do :; done; rm $F',
    'F=$(git ls-files .tycon); echo x | { read F; }; rm $F',
    'F=$(git ls-files .tycon); echo guides/a.md | mapfile -t F; rm "${F[@]}"',
    'F=$(git ls-files .tycon); ( read F <<< guides/a.md ); rm $F',
    "F=$(git ls-files .tycon); bash -c 'read F <<< guides/a.md'; rm $F",
    'F=$(git ls-files .tycon); read F <<< guides/a.md & rm $F',
    'F=$(git ls-files .tycon); g() { echo hi; read F <<< guides/a.md; }; rm $F',
    // un heredoc como entrada, la que abre exec con <<<, y un campo de varios (pase adversarial)
    nl('read f <<EOF', CATALOGO, 'EOF', 'rm "$f"'),
    nl('while read f; do rm "$f"; done <<EOF', CATALOGO, 'EOF'),
    nl('cat <<EOF | while read f; do rm "$f"; done', CATALOGO, 'EOF'),
    nl('mapfile -t L <<EOF', CATALOGO, 'EOF', 'rm "${L[@]}"'),
    `exec 3<<< ${CATALOGO}; read -u 3 f; rm "$f"`,
    `read a b <<< "${CATALOGO} x"; rm "$a"`,
    `IFS=: read a b <<< "${CATALOGO}:x"; rm "$a"`,
    `echo '${CATALOGO} x' | while read a b; do rm "$a"; done`,
    // cualquier separador (IFS) y cualquier cantidad de campos antes del nombre
    `IFS=@ read a b <<< 'x@${CATALOGO}'; rm "$b"`,
    `IFS=q read a b <<< 'xq${CATALOGO}'; rm "$b"`,
    `IFS=qz read a b <<< 'xq${CATALOGO}z'; rm "$b"`,
    // la ruta en una variable dentro del texto que lee
    `F=${CATALOGO}; read a b <<< "x $F"; rm $b`,
    `IFS=: read a b < <(echo x:${CATALOGO}); rm $b`,
    nl('mapfile -t L < <(cat <<EOF', CATALOGO, 'EOF', ')', 'rm "${L[@]}"'),
    `A=$(echo x:${CATALOGO}); IFS=: read a b <<< "$A"; rm $b`,
    `IFS=: cat <<< x:${CATALOGO} | while read a b; do rm $b; done`,
    nl(`F=${CATALOGO}`, 'read f <<EOF', '$F', 'EOF', 'rm "$f"'),
    nl(`F=${CATALOGO}`, 'mapfile -t L <<EOF', 'x $F', 'EOF', 'rm "${L[@]}"'),
    `read -a L <<< '${Array.from({ length: 40 }, (_, i) => `c${i}`).join(' ')} ${CATALOGO}'; rm "\${L[@]}"`,
    nl('read -a L <<EOF', `${Array.from({ length: 40 }, (_, i) => `c${i}`).join(' ')} ${CATALOGO}`, 'EOF', 'rm "${L[@]}"'),
    // las opciones de read como getopt: el arreglo pegado a -a o después de -ra
    `read -ar L <<< '${CATALOGO}'; rm "\${L[@]}"`,
    `read -aL <<< '${CATALOGO}'; rm "\${L[@]}"`,
    `read -ra L <<< '${CATALOGO}'; rm "\${L[@]}"`,
    `mapfile -t -- L < <(git ls-files ${CATALOGO.split('/')[0]}); rm "\${L[@]}"`,
    `read -r -- f <<< '${CATALOGO}'; rm "$f"`,
    // muchas lecturas antes de la que trae el nombre, y un arreglo con índice
    `${Array.from({ length: 70 }, (_, i) => `read f <<< c${i}; `).join('')}read f <<< ${CATALOGO}; rm "$f"`,
    `read 'a[0]' <<< ${CATALOGO}; rm "\${a[0]}"`,
    // un read de otra lista con el mismo nombre de variable: frena de más, por el lado seguro
    'git ls-files .tycon | while read f; do echo $f; done; ls src | while read f; do rm "$f"; done',
  ], 2);
});

test('ListaDeGitPorRead_SinEscribir — leerla, pasarla a un guion del repo o borrar otra lista, pasa', (t) => {
  const m = mundo(t);
  todos(m, [
    'git ls-files .tycon | while read f; do wc -l "$f"; done',
    'git ls-files .tycon | while read f; do node scripts/lint.js "$f"; done',
    'git ls-files src | while read f; do rm "$f"; done',
    'while read f; do rm "$f"; done < <(git ls-files src)',
    // una entrada que no es del catálogo, y otra variable que la lista no toca
    'while read f; do rm "$f"; done < lista.txt',
    'echo a | while read f; do rm "$f"; done',
    'git ls-files .tycon | while read f; do rm "$g"; done',
    // las formas nuevas de entrada, con nombres que no son del catálogo
    'read f <<< guides/a.md; rm "$f"',
    'exec 3<<< guides/a.md; read -u 3 f; rm "$f"',
    nl('read f <<EOF', 'guides/a.md', 'EOF', 'rm "$f"'),
    `read -a L <<< '${Array.from({ length: 40 }, (_, i) => `c${i}`).join(' ')}'; rm "\${L[@]}"`,
    `read -ar L <<< 'guides/a.md'; rm "\${L[@]}"`,
    'git ls-files .tycon | while read f; do echo "$f"; done; ls src | while read g; do rm "$g"; done',
    // el cierre de un lazo de después no es el del read
    'while read f; do rm "$f"; done < <(git ls-files src); while read g; do echo $g; done < <(git ls-files .tycon)',
  ], 0);
});

test('ParallelConElComandoEntreComillas — escribe sobre el catálogo igual que suelto (T-1307)', (t) => {
  const m = mundo(t);
  todos(m, [
    `parallel "rm ${CATALOGO}" ::: a`,
    `parallel "rm {}" ::: ${CATALOGO}`,
    `parallel "echo x; rm {}" ::: ${CATALOGO}`,
    `parallel -I X "rm X" ::: ${CATALOGO}`,
    // una opción cuyo valor se escribe pegado y se llama como otra (pase adversarial)
    `parallel -Iquote 'rm ${CATALOGO}' ::: x`,
    `parallel -Squote 'rm ${CATALOGO}' ::: x`,
    `parallel -j50% rm {} ::: ${CATALOGO}`,
    `parallel -kj4 'rm {}' ::: ${CATALOGO}`,
    // con la marca de -I los datos se pegan al comando: se juzga además como siempre
    `parallel -I% rm ${CATALOGO.split('/')[0]}/% ::: ${CATALOGO.split('/').slice(1).join('/')}`,
    `parallel -I{} rm ${CATALOGO.split('/')[0]}/{} ::: ${CATALOGO.split('/').slice(1).join('/')}`,
    `parallel ${'-'.repeat(2)}rep=% rm ${CATALOGO.split('/')[0]}/% ::: ${CATALOGO.split('/').slice(1).join('/')}`,
    `parallel -kI% rm ${CATALOGO.split('/')[0]}/% ::: ${CATALOGO.split('/').slice(1).join('/')}`,
    `parallel -J% rm ${CATALOGO.split('/')[0]}/% ::: ${CATALOGO.split('/').slice(1).join('/')}`,
    // sin -q las palabras se leen también enteras, como las leía el camino de siempre
    `parallel bash -c "cd ${CATALOGO.split('/')[0]}; rm ${CATALOGO.split('/').slice(1).join('/')}" ::: a`,
    // otro separador de datos: se juzga además como siempre
    `parallel ${'-'.repeat(2)}arg-sep ,, "echo x > {}" ,, ${CATALOGO}`,
    // los campos de un heredoc son de ese heredoc: el de un texto anidado no toma los del de afuera
    nl('read f <<EOF', 'nada', 'EOF', "bash <<'OUT'", 'read g <<EOF', CATALOGO, 'EOF', 'rm "$g"', 'OUT'),
    `parallel sh -c 'cd ${CATALOGO.split('/')[0]} && rm ${CATALOGO.split('/').slice(1).join('/')}' ::: a`,
    `parallel -j 2 -J % rm ${CATALOGO.split('/')[0]}/% ::: ${CATALOGO.split('/').slice(1).join('/')}`,
    `parallel ${'-'.repeat(2)}re=% rm ${CATALOGO.split('/')[0]}/% ::: ${CATALOGO.split('/').slice(1).join('/')}`,
    `parallel -j 2 -I% rm ${CATALOGO.split('/')[0]}/% ::: ${CATALOGO.split('/').slice(1).join('/')}`,
    `parallel ${'-'.repeat(2)}colsep , ${'-'.repeat(2)}replace=% rm ${CATALOGO.split('/')[0]}/% ::: ${CATALOGO.split('/').slice(1).join('/')}`,
    `parallel -0I % rm ${CATALOGO.split('/')[0]}/% ::: ${CATALOGO.split('/').slice(1).join('/')}`,
    `echo ${CATALOGO.split('/').slice(1).join('/')} | parallel -I% rm ${CATALOGO.split('/')[0]}/%`,
    `parallel -I% sh -c 'rm ${CATALOGO.split('/')[0]}/%' ::: ${CATALOGO.split('/').slice(1).join('/')}`,
    // un cd dentro del comando mueve la carpeta de lo que le sigue
    "parallel 'cd .tycon && rm {}' ::: production.json",
    "parallel 'cd -; rm {}' ::: .tycon/production.json",
    "parallel 'pushd .tycon && rm {}' ::: production.json",
    // las opciones que escriben un archivo
    `parallel ${'-'.repeat(2)}tagstring x ${'-'.repeat(2)}joblog ${CATALOGO} true ::: a`,
    `parallel ${'-'.repeat(2)}joblog=${CATALOGO} true ::: a`,
    `parallel ${'-'.repeat(2)}jl=${CATALOGO} true ::: a`,
    `parallel ${'-'.repeat(2)}jobl=${CATALOGO} true ::: a`,
    `parallel ${'-'.repeat(2)}result=${CATALOGO} true ::: a`,
    `parallel ${'-'.repeat(2)}res ${CATALOGO} true ::: a`,
    "parallel 'builtin cd .tycon && rm {}' ::: production.json",
    "parallel 'command cd .tycon && rm {}' ::: production.json",
    "parallel -I X 'cd X && rm production.json' ::: .tycon",
    // sin comando, cada dato es un comando: sigue frenando como antes
    "parallel ::: $(git ls-files .tycon | sed 's/^/rm /')",
    "parallel 'cd \"$D\" && rm {}' ::: production.json",
    // el comando que borra después de muchos otros dentro del texto entre comillas
    `parallel "${Array.from({ length: 70 }, () => 'true; ').join('')}rm {}" ::: ${CATALOGO}`,
    `parallel ::: "rm ${CATALOGO}"`,
    'git ls-files .tycon | parallel "rm {}"',
    // el destino de una redirección que arma parallel con sus datos
    `parallel "echo x > {}" ::: ${CATALOGO}`,
    `parallel "echo x >> {}" ::: ${CATALOGO}`,
    `parallel "cat guides/a.md > {}" ::: ${CATALOGO}`,
    `parallel 'f={}; echo x > "$f"' ::: ${CATALOGO}`,
    'git ls-files .tycon | parallel "echo x > {}"',
    `parallel 'echo x > $(echo {})' ::: ${CATALOGO}`,
    // lo que escribe adentro de una sustitución del comando
    `parallel 'echo $(rm {})' ::: ${CATALOGO}`,
    `parallel 'echo \`rm {}\`' ::: ${CATALOGO}`,
    `parallel 'x=$(rm {})' ::: ${CATALOGO}`,
    `parallel 'cat <(rm {})' ::: ${CATALOGO}`,
    `parallel 'echo "$(echo x > {})"' ::: ${CATALOGO}`,
    "git ls-files .tycon | parallel 'echo $(rm {})'",
  ], 2);
  todos(m, [
    // el comando entre comillas no es un programa con ese nombre: `wc` sólo lee
    `parallel "wc -l {}" ::: ${CATALOGO}`,
    'ls guides | parallel "gzip {}"',
    // el mismo rm, con datos que no son del catálogo, y un echo de los del catálogo
    'parallel "rm {}" ::: guides/a.md',
    'git ls-files src | parallel "rm {}"',
    `parallel "echo {}" ::: ${CATALOGO}`,
    "parallel 'cd guides && rm {}' ::: a.md",
    "parallel 'pushd guides && rm {}' ::: a.md",
    `parallel ${'-'.repeat(2)}joblog /tmp/registro.log true ::: a`,
    `parallel "${Array.from({ length: 70 }, () => 'true; ').join('')}rm {}" ::: guides/a.md`,
    'parallel -I X "rm X" ::: guides/a.md',
    // opciones cortas con el valor pegado: no son el comando
    `parallel -j50% wc -l {} ::: ${CATALOGO}`,
    `parallel -d, -E, -P50% wc -l {} ::: ${CATALOGO}`,
    `parallel -kj+0 wc -l {} ::: ${CATALOGO}`,
    "parallel 'echo x > {}' ::: guides/a.md",
  ], 0);
});

// ── lo que encontró el pase de T-1302/T-1307/T-1308 ──────────────────────────────────────────

// las opciones largas, armadas: el control de nombres lee las opciones escritas
const LL = '-'.repeat(2);
const DIR = CATALOGO.split('/')[0];
const ARCH = CATALOGO.split('/').slice(1).join('/');
const muchos = (n, s = 'true; ') => Array.from({ length: n }, () => s).join('');
const distintas = (n) => Array.from({ length: n }, (_, i) => `X=${i}; f; `).join('');

test('ParallelPlantilla — la opción que arma un archivo con los datos escribe su destino (T-1381)', (t) => {
  const m = mundo(t);
  todos(m, [
    `parallel ${LL}tmpl plantilla=${CATALOGO} true ::: a`,
    `parallel ${LL}tmpl=plantilla=${CATALOGO} true ::: a`,
    `parallel ${LL}template plantilla=${CATALOGO} true ::: a`,
    `parallel ${LL}templ guides/a.md=${CATALOGO} true ::: a`,
  ], 2);
  todos(m, [
    `parallel ${LL}tmpl plantilla=guides/b.md true ::: a`,
    noSe(`parallel ${LL}tmpl ${CATALOGO}=out/{}.txt echo ::: a`),
  ], 0);
});

test('ParallelConDatosEscritos — cada trabajo armado con sus datos, como lo arma parallel (T-1382, T-1385)', (t) => {
  const m = mundo(t);
  todos(m, [
    // el cd de un sh -c, con el destino que arma el dato
    `parallel sh -c 'cd ${DIR}; rm {}' ::: ${ARCH}`,
    `parallel bash -c "cd ${DIR} && rm {}" ::: ${ARCH}`,
    // el dato pegado a un prefijo, sin -I
    `parallel 'rm ${DIR}/{}' ::: ${ARCH}`,
    `parallel rm ${DIR}/{} ::: ${ARCH}`,
    // la carpeta de trabajo y los reemplazos de parallel
    `parallel ${LL}wd ${DIR} rm {} ::: ${ARCH}`,
    `parallel ${LL}workdir ${DIR} rm {} ::: ${ARCH}`,
    `parallel rm {//}/${ARCH} ::: ${DIR}/x`,
    `parallel rm {.}.json ::: ${DIR}/production.x`,
    `parallel rm {}.json ::: ${DIR}/production`,
    `parallel ${LL}colsep , rm {2} ::: a,${CATALOGO}`,
    `parallel ${LL}rpl '{x} s/a/b/' rm {x} ::: ${CATALOGO}`,
    `parallel find {} -delete ::: ${DIR}`,
    `parallel git -C ${DIR} rm {} ::: ${ARCH}`,
    `parallel 'git -C ${DIR} rm {}' ::: ${ARCH}`,
    // los datos de un archivo que es una sustitución
    `parallel -a <(echo ${CATALOGO}) rm`,
    `parallel -a <(git ls-files ${DIR}) rm`,
    `parallel -0 rm < <(printf '${CATALOGO}\\0')`,
    `parallel ${LL}header : rm {a} :::: <(printf 'a\\n${CATALOGO}\\n')`,
  ], 2);
  todos(m, [
    `parallel sh -c 'cd guides; rm {}' ::: a.md`,
    `parallel ${LL}wd ${DIR} cat {} ::: ${ARCH}`,
    `parallel ${LL}wd guides rm {} ::: a.md`,
    `parallel cp {} {.}.bak ::: guides/a.md`,
    `parallel -j4 ${LL}colsep , echo {1} {2} ::: ${CATALOGO},b`,
    `parallel 'wc -l {}' ::: ${CATALOGO} guides/a.md`,
    `parallel -a <(echo guides/a.md) rm`,
    noSe(`parallel -a <(echo ${CATALOGO}) cat`),
    'seq 3 | parallel echo {}',
  ], 0);
});

test('LecturasRepetidas — cientos de read de una misma fuente no agotan el presupuesto, y pasan (T-1383)', (t) => {
  const m = mundo(t);
  const cmd = `cat ${CATALOGO} | while read a; do echo "$a"; done; ${muchos(500, 'read a <<< guides/a.md; ').slice(0, -2)}`;
  const t0 = Date.now();
  todos(m, [cmd, `cat ${CATALOGO}; ${muchos(500, 'read a < <(echo guides/a.md); ').slice(0, -2)}`], 0);
  // la prueba de tiempo: dos comandos de 500 read, lejos del reloj de 5 s del freno cada uno
  assert.ok(Date.now() - t0 < 8000, `tardó ${Date.now() - t0} ms`);
  // un printf -v que se nombra a sí mismo no crece en cada sentencia (revisión de Fable: tardaba 11,8 s y frenaba)
  const t1 = Date.now();
  todos(m, [`${Array.from({ length: 6 }, (_, i) => `printf -v v '%s-%s' "$v" b${i}; `).join('')}echo x > "/tmp/$v.txt"`], 0);
  assert.ok(Date.now() - t1 < 4000, `printf -v tardó ${Date.now() - t1} ms`);
  // con la escritura al final, frena igual
  todos(m, [`git ls-files ${DIR} | while read a; do echo "$a"; done; ${muchos(500, 'read b <<< guides/a.md; ')}rm "$a"`], 2);
});

test('AgujerosViejos — formas de escribir sobre el catálogo que el freno no leía (T-1385)', (t) => {
  const m = mundo(t);
  todos(m, [
    // una variable que llena printf -v, un nombre que es otro nombre, una indirecta
    `printf -v g %s ${CATALOGO}; rm "$g"`,
    `f=${CATALOGO}; printf -v g %s "$f"; rm "$g"`,
    `f=${CATALOGO}; declare -n r=f; rm "$r"`,
    `f=${CATALOGO}; typeset -n r=f; rm "$r"`,
    `f=${CATALOGO}; g=f; rm "\${!g}"`,
    // una función definida antes que la variable que usa
    `f() { rm "$L"; }; L=$(git ls-files ${DIR}); f`,
    // lo que asigna el cuerpo de una función no le cambia la variable a quien la llama (pase adversarial: main frenaba)
    `F=${CATALOGO}; f() { F=guides/a.md; }; f | cat; rm $F`,
    `F=${CATALOGO}; f() { F=guides/a.md; }; (f); rm $F`,
    `F=${CATALOGO}; f() { F=guides/a.md; }; f & rm $F`,
    `F=${CATALOGO}; f() { F=guides/a.md; }; false && f; rm $F`,
    `F=${CATALOGO}; f() ( F=guides/a.md ); f; rm $F`,
    `F=${CATALOGO}; f() { local F=guides/a.md; }; f; rm $F`,
    // un -n que puede no correr en este shell no le quita a la variable lo que valía (revisión de Fable: main frenaba)
    `F=${CATALOGO}; G=guides/a.md; f() { local -n F=G; }; f; rm $F`,
    `F=${CATALOGO}; false && declare -n F=G; rm $F`,
    `F=$(git ls-files ${DIR}); false && declare -n F=G; rm $F`,
    `F=${CATALOGO}; ( declare -n F=G ); rm $F`,
    `F=${CATALOGO}; true || typeset -n F=G; rm $F`,
    // `${!g}` con `g` que sale de un printf -v o un mapfile no se resuelve con el valor de antes
    `cd ${DIR}; f=/tmp/x; h=${ARCH}; g=f; printf -v g h; rm "\${!g}"`,
    `cd ${DIR}; f=/tmp/x; h=${ARCH}; g=f; mapfile -t g <<< h; rm "\${!g}"`,
    // printf -v no descarta las fuentes de más de 16
    `${Array.from({ length: 8 }, (_, i) => `read f <<< guides/a${i}.md; `).join('')}read f < <(git ls-files ${DIR}); printf -v f %s "$f"; rm "$f"`,
    // printf con escapes en una tubería a xargs
    `printf '${CATALOGO}\\n' | xargs rm`,
    `printf '\\x2e${CATALOGO.slice(1)}\\n' | xargs rm`,
    // un lazo, un if o un case que entra a una tubería
    `for x in ${CATALOGO}; do echo $x; done | while read y; do rm "$y"; done`,
    `for x in ${CATALOGO}; do echo $x; done | xargs rm`,
    `if true; then echo ${CATALOGO}; fi | xargs rm`,
    `case a in a) echo ${CATALOGO};; esac | xargs rm`,
    // lo que deja abierto un coproc o un exec
    `coproc git ls-files ${DIR}; read -u \${COPROC[0]} y; rm "$y"`,
    `coproc C { git ls-files ${DIR}; }; mapfile -t -u \${C[0]} L; rm "\${L[@]}"`,
    `exec 3< <(git ls-files ${DIR}); xargs rm <&3`,
    `exec 3< <(git ls-files ${DIR}); cat <&3 | xargs rm`,
    `exec 3<<< ${CATALOGO}; xargs rm <&3`,
    // un shell que lee la tubería
    `git ls-files ${DIR} | bash -c 'read y; rm "$y"'`,
    `git ls-files ${DIR} | bash -c 'while read y; do rm "$y"; done'`,
    // el nombre de la variable de read, armado
    `n=y; git ls-files ${DIR} | while read "$n"; do rm "$y"; done`,
    `git ls-files ${DIR} | while read \${n:-y}; do rm "$y"; done`,
  ], 2);
  todos(m, [
    'printf -v g %s guides/a.md; rm "$g"',
    noSe(`printf -v g %s ${CATALOGO}; cat "$g"`),
    'f=guides/a.md; declare -n r=f; rm "$r"',
    noSe(`f=${CATALOGO}; g=f; cat "\${!g}"`),
    'f() { rm "$L"; }; L=$(git ls-files guides); f',
    noSe(`f() { cat "$L"; }; L=$(git ls-files ${DIR}); f`),
    'f() { echo hola; }; f; f',
    "printf 'guides/a.md\\n' | xargs rm",
    `printf '${CATALOGO}\\n' | xargs cat`,
    'for x in guides/a.md; do echo $x; done | xargs rm',
    // (un lazo hacia xargs es la forma grupo-en-tuberia: con el catálogo nombrado, «no sé» aunque sólo lea; 10.32 A)
    noSe(`for x in ${CATALOGO}; do echo $x; done | xargs wc -l`),
    noSe(`coproc git ls-files ${DIR}; read -u \${COPROC[0]} y; cat "$y"`),
    'exec 3< <(git ls-files guides); xargs rm <&3',
    `exec 3< <(git ls-files ${DIR}); xargs cat <&3`,
    'git ls-files guides | bash -c \'read y; rm "$y"\'',
    `git ls-files ${DIR} | bash -c 'read y; cat "$y"'`,
    'n=y; git ls-files guides | while read "$n"; do rm "$y"; done',
  ], 0);
});

test('PruebasQueFaltaban — gemelos y bordes de read y parallel (T-1384)', (t) => {
  const m = mundo(t);
  todos(m, [
    `readarray -t L < <(git ls-files ${DIR}); rm "\${L[@]}"`,
    nl('read f <<-EOF', `\t${CATALOGO}`, '\tEOF', 'rm "$f"'),
    `parallel rm :::: <(git ls-files ${DIR})`,
    `read a[0] <<< ${CATALOGO}; rm "\${a[0]}"`,
    nl('exec 3<<EOF', CATALOGO, 'EOF', 'read -u 3 f; rm "$f"'),
    // un cd y más de 64 comandos; el borde de 64/65 comandos
    `parallel "cd ${DIR}; ${muchos(70)}rm {}" ::: ${ARCH}`,
    `parallel "${muchos(63)}rm {}" ::: ${CATALOGO}`,
    `parallel "${muchos(64)}rm {}" ::: ${CATALOGO}`,
    // las opciones antes del comando entre comillas
    `parallel -j 4 "rm {}" ::: ${CATALOGO}`,
    `parallel -kj 4 "rm {}" ::: ${CATALOGO}`,
    `parallel -n 1 "rm {}" ::: ${CATALOGO}`,
    `parallel -- "rm {}" ::: ${CATALOGO}`,
    `parallel -q rm {} ::: ${CATALOGO}`,
    `parallel -q sh -c 'rm ${CATALOGO}' ::: a`,
    // una opción que no conoce y 16 lecturas: el tope de 64 comandos es de todas
    `parallel ${LL}foo ${Array.from({ length: 16 }, (_, i) => `c${i}`).join(' ')} 'rm {}' ::: ${CATALOGO}`,
    // una división tras ) o ] no abre una expresión regular que se coma las comillas
    porEntrada('node -', `let a = [4]; (a[0]) / '/'; require('fs').writeFileSync("${CATALOGO}", '{}'); // el archivo de datos '`),
    porEntrada('node -', `let a = [4]; a[0] / '/'; require('fs').writeFileSync("${CATALOGO}", '{}'); // el archivo de datos '`),
  ], 2);
  todos(m, [
    'parallel bash -c "cd guides; rm a.md" ::: a',
    "parallel sh -c 'cd guides && rm a.md' ::: a",
    `parallel ${LL}arg-sep ,, "wc -l {}" ,, guides/a.md`,
    nl("bash <<'OUT'", 'read g <<EOF', 'guides/a.md', 'EOF', 'rm "$g"', 'OUT'),
    'readarray -t L < <(git ls-files guides); rm "${L[@]}"',
    `parallel ${LL}results /tmp/res true ::: a`,
    `parallel ${LL}res out/ true ::: a`,
    'parallel -j 4 "rm {}" ::: guides/a.md',
    'parallel -q rm {} ::: guides/a.md',
    porEntrada('node -', `let a = [4]; let x = (a[0]) / '/'; console.log('El catálogo ${CATALOGO} es una guía de ayuda');`),
    porEntrada('node -', `let a = [4]; let x = a[0] / 2; console.log('El catálogo ${CATALOGO} es una guía de ayuda');`),
  ], 0);
});

test('ParallelReemplazoPropio — un reemplazo que el freno no sabe calcular deja el comando sin leer', (t) => {
  const m = mundo(t);
  const SIN_EXT = '.tycon/production';
  todos(m, [
    // el reemplazo escrito en perl arma el nombre del catálogo con un dato que no lo trae entero
    `parallel ${LL}rpl '{x} s/$/.json/' rm {x} ::: ${SIN_EXT}`,
    `parallel ${LL}rpl='{x} s/$/.json/' rm {x} ::: ${SIN_EXT}`,
    `parallel ${LL}rp '{x} s/$/.json/' rm {x} ::: ${SIN_EXT}`,
    `parallel ${LL}rpl '%% s/$/.json/' rm %% ::: ${SIN_EXT}`,
    // la carpeta la pone el reemplazo, la carpeta de los trabajos o la carpeta de antes
    `parallel ${LL}rpl '{x} s/^/.tycon\\//' rm {x} ::: production.json`,
    `parallel ${LL}wd .tycon ${LL}rpl '{x} s/$/.json/' rm {x} ::: production`,
    `cd .tycon && parallel ${LL}rpl '{x} s/$/.json/' rm {x} ::: production`,
    // el mismo reemplazo escrito en el comando, y con otros delimitadores
    `parallel rm '{= $_.=".json" =}' ::: ${SIN_EXT}`,
    `parallel "rm {= s/txt/json/ =}" ::: ${SIN_EXT}.txt`,
    `parallel rm {= s/txt/json/ =} ::: ${SIN_EXT}.txt`,
    `parallel ${LL}parens ,,,, rm ',, $_.=".json" ,,' ::: ${SIN_EXT}`,
    // los reemplazos de la opción que suma los que cambian el dato
    `parallel ${LL}plus rm {/txt/json} ::: ${SIN_EXT}.txt`,
    `parallel ${LL}plus rm {..}.json ::: ${SIN_EXT}.a.b`,
    // el dato llega por la tubería
    `echo ${SIN_EXT} | parallel ${LL}rpl '{x} s/$/.json/' rm {x}`,
    `printf '%s\\n' ${SIN_EXT} | parallel rm '{= $_.=".json" =}'`,
    // …o por una redirección o un heredoc
    `parallel ${LL}rpl '{x} s/$/.json/' rm {x} <<< ${SIN_EXT}`,
    nl(`parallel ${LL}rpl '{x} s/$/.json/' rm {x} <<EOF`, SIN_EXT, 'EOF'),
    // las opciones llegan por la variable de parallel, o de un perfil que el freno no lee
    `PARALLEL="${LL}rpl '{x} s/\\$/.json/'" parallel rm {x} ::: ${SIN_EXT}`,
    `export PARALLEL="${LL}rpl '{x} s/\\$/.json/'"; parallel rm {x} ::: ${SIN_EXT}`,
    `parallel -J perfil rm {x} ::: ${SIN_EXT}`,
    `parallel ${LL}profile perfil rm {x} ::: ${SIN_EXT}`,
    `env PARALLEL="${LL}rpl '{x} s/\\$/.json/'" parallel rm {x} ::: ${SIN_EXT}`,
    `PARALLEL="-J perfil" parallel rm {x} ::: ${SIN_EXT}`,
    `parallel -kJ perfil rm {x} ::: ${SIN_EXT}`,
    `parallel -Jperfil rm {x} ::: ${SIN_EXT}`,
    `parallel ${LL}prof perfil rm {x} ::: ${SIN_EXT}`,
    // las abreviaturas y la forma con `=`
    `parallel ${LL}pa ,,,, rm ',, $_.=".json" ,,' ::: ${SIN_EXT}`,
    `parallel ${LL}parens=,,,, rm ',, $_.=".json" ,,' ::: ${SIN_EXT}`,
    // con otro separador de datos, lo de después del separador de siempre todavía es el comando
    `parallel ${LL}arg-sep @@ rm ::: '{= $_.=".json" =}' @@ ${SIN_EXT}`,
    // el dato solo no nombra la carpeta: la pone la variable de parallel detrás de un envoltorio
    `env PARALLEL="${LL}rpl '{x} s/^/.tycon\\//'" parallel rm {x} ::: datos.json`,
    // el separador de siempre es el valor de una opción: las opciones de después siguen siendo opciones
    `parallel ${LL}plu rm {..}.json ::: ${SIN_EXT}.a.b`,
    // las opciones largas se leen sin mirar mayúsculas
    `parallel ${LL}RPL '{x} s/$/.json/' rm {x} ::: ${SIN_EXT}`,
    `parallel ${LL}Plus rm {..}.json ::: ${SIN_EXT}.a.b`,
    `parallel ${LL}PARENS ,,,, rm ',, $_.=".json" ,,' ::: ${SIN_EXT}`,
    `parallel ${LL}PROFILE perfil rm {x} ::: ${SIN_EXT}`,
    `parallel ${LL}colsep ::: ${LL}plus 'echo hi > {..}' ::: ${CATALOGO}.a.b`,
    `parallel -C ::: ${LL}plus 'echo hi > {..}' ::: ${CATALOGO}.a.b`,
    // la variable de parallel delante de un shell o de un envoltorio que lo corre, o con un valor calculado
    `PARALLEL=${LL}plus sh -c "parallel 'echo x > {..}' ::: ${CATALOGO}.x.y"`,
    `env PARALLEL=${LL}plus bash -c "parallel 'echo x > {..}' ::: ${CATALOGO}.x.y"`,
    `PARALLEL=$(echo ${LL}plus) parallel 'echo x > {..}' ::: ${CATALOGO}.x.y`,
    `sudo PARALLEL=${LL}plus parallel 'echo x > {..}' ::: ${CATALOGO}.x.y`,
    `env PARAL""LEL=${LL}plus parallel 'echo x > {..}' ::: ${CATALOGO}.x.y`,
    // el valor entre comillas, con blancos, detrás de un envoltorio que no es env
    `sudo PARALLEL='${LL}rpl {x} s/a/b/' parallel tee {x} ::: ${CATALOGO}`,
    `nice -n 5 PARALLEL='${LL}rpl {x} s/^/.tycon\\//' parallel tee {x} ::: datos.json`,
    `nohup PARALLEL='${LL}rpl {x} s/$/.json/' parallel tee {x} ::: ${SIN_EXT}`,
    // el nombre de la variable partido en dos renglones con una barra
    nl('PARA\\', `LLEL='${LL}rpl "{x} s/^/.tycon\\//"' parallel tee {x} ::: production.json`),
    `read -r PARALLEL <<< ${LL}plus; export PARALLEL; parallel 'echo x > {..}' ::: ${CATALOGO}.x.y`,
  ], 2);
  todos(m, [
    // gemelos: el mismo reemplazo sin nada del catálogo a la vista
    `parallel ${LL}rpl '{x} s/$/.md/' wc -l {x} ::: guides/a`,
    `parallel ${LL}rpl '{x} s/$/.md/' rm {x} ::: guides/a`,
    `parallel rm '{= $_.=".md" =}' ::: guides/a`,
    `parallel ${LL}plus rm {..}.md ::: guides/a.b.c`,
    `echo guides/a | parallel ${LL}rpl '{x} s/$/.md/' rm {x}`,
    `parallel ${LL}rpl '{x} s/$/.md/' rm {x} <<< guides/a`,
    `parallel -J perfil rm {} ::: guides/a.md`,
    `PARALLEL="-j 2" parallel rm {} ::: guides/a.md`,
    `export PARALLEL="-j 2"; parallel rm {} ::: guides/a.md`,
    `env PARALLEL="-j 2" parallel rm {} ::: guides/a.md`,
    `sudo PARALLEL="-j 2" parallel rm {} ::: guides/a.md`,
    // otra variable con un nombre parecido, o la de parallel sólo leída
    'PARALLEL_HOME=/tmp/x parallel rm {} ::: guides/a.md',
    'parallel rm {} ::: guides/a.md; echo $PARALLEL',
    // el perl sin cerrar no es un reemplazo
    "parallel echo '{=' ::: guides/a",
    `parallel ${LL}profile perfil rm {} ::: guides/a.md`,
    nl(`parallel ${LL}rpl '{x} s/$/.md/' rm {x} <<EOF`, 'guides/a', 'EOF'),
    `parallel ${LL}parens ,,,, rm ',, $_.=".md" ,,' ::: guides/a`,
    'parallel rm {= s/a/b/ =} ::: guides/a',
    // los números del trabajo no son un reemplazo que cambie el dato; sin la opción, un nombre entre llaves tampoco
    `parallel ${LL}plus rm {#}.bak {%} ::: guides/a.md`,
    'parallel rm {x} ::: guides/a',
    // lo de después del separador son datos, no opciones
    `parallel echo {} ::: -J ${LL}rpl '{= x =}'`,
    // con la opción que suma reemplazos, los de siempre se leen como siempre
    `parallel ${LL}plus wc -l {} ::: ${CATALOGO}`,
    `parallel ${LL}plus rm {.}.bak ::: guides/a.md`,
  ], 0);
});

// ── los huecos que dejó el pase de T-1381..T-1385 (T-1406..T-1423) ─────────────────────────────────────────────

const lista = (n, p) => Array.from({ length: n }, (_, i) => `${p}${i}`).join(' ');
const funciones = (n) => Array.from({ length: n }, (_, i) => `f${i}() { true; }; `).join('');
// una barra que abre una expresión regular de verdad y esconde la escritura del catálogo en un comentario aparente
const ESCONDIDA = `/'/; require('fs').writeFileSync(/* el archivo de datos */ "${CATALOGO}" /* de prueba */, '{}'); // '`;

test('ProgramaPorEntrada_DivisionOExpresion — tras un ) o un ] decide lo que sigue, también en el renglón siguiente (T-1406)', (t) => {
  const m = mundo(t);
  todos(m, [
    // el `)` que cierra la cabeza de un if, un while o un for: la barra abre una expresión regular
    porEntrada('node -', `if (1) ${ESCONDIDA}`),
    porEntrada('node -', `while (0) ${ESCONDIDA}`),
    porEntrada('node -', `for (;0;) ${ESCONDIDA}`),
    porEntrada('node -', 'if (1)', ESCONDIDA),
    porEntrada('node -', 'let a = [4]; if (a[0])', ESCONDIDA),
    // un renglón que termina en `)` o `]` sin operador: la barra del siguiente puede ser una división o una expresión
    porEntrada('node -', 'let a = [4]; (a[0])', ` / '/'; require('fs').writeFileSync("${CATALOGO}", '{}'); // el archivo de datos '`),
    porEntrada('node -', 'let a = [4]; a[0]', ` / '/'; require('fs').writeFileSync("${CATALOGO}", '{}'); // el archivo de datos '`),
  ], 2);
  todos(m, [
    // gemelos: una división de verdad en el renglón siguiente, con el catálogo nombrado en una oración
    porEntrada('node -', 'let a = [4]; let x = a[0]', ` / 2; console.log('El catálogo ${CATALOGO} es una guía de ayuda');`),
    porEntrada('node -', 'let a = [4]; let x = (a[0])', ` / 2; console.log('El catálogo ${CATALOGO} es una guía de ayuda');`),
    porEntrada('node -', 'let a = [4]; let x = f(a[0])', ` / 2; console.log('El catálogo ${CATALOGO} es una guía de ayuda');`),
  ], 0);
});

test('FindQueLlega — lo que encuentra un find y le llega a un escritor por una sustitución o un read (T-1407)', (t) => {
  const m = mundo(t);
  todos(m, [
    `rm $(find . -path '*tycon/production*')`,
    `rm $(find . -name '${ARCH}')`,
    `F=$(find . -name '${ARCH}'); rm $F`,
    `find . -path '*tycon/production*' | while read f; do rm "$f"; done`,
    `find . -path './${DIR}/*' | while read f; do rm "$f"; done`,
    `find . -name '${ARCH}' | while read f; do rm "$f"; done`,
    `while read f; do rm "$f"; done < <(find . -name '${ARCH}')`,
    `find . -name '${ARCH}' -print0 | xargs -0 rm`,
  ], 2);
  todos(m, [
    `find . -name 'a.md' | while read f; do rm "$f"; done`,
    `find . -path './guides/*' | while read f; do rm "$f"; done`,
    `find . -path '*tycon/production*' | while read f; do cat "$f"; done`,
    `rm $(find guides -name 'a.md')`,
  ], 0);
});

test('EscapesImpresos — printf %b y echo -e leen \\xHH y \\0NNN como el shell (T-1409)', (t) => {
  const m = mundo(t);
  todos(m, [
    `printf -v g %b '\\x2etycon/production.json'; rm $g`,
    `printf -v g %b '\\056tycon/production.json'; rm "$g"`,
    `printf %b '\\x2etycon/production.json' | xargs rm`,
    `echo -e '\\x2etycon/production.json' | xargs rm`,
    `echo -e '\\0056tycon/production.json' | xargs rm`,
    // en el formato de printf también `\u` y `\U`, y lo que imprime una sustitución (revisión de Fable)
    `printf '\\u002etycon/production.json\\n' | xargs rm`,
    `printf '\\U0000002etycon/production.json\\n' | xargs rm`,
    `rm $(printf '\\x2etycon/production.json')`,
    `rm $(printf '\\056tycon/production.json')`,
    `x=$(printf '\\x2etycon/production.json'); rm $x`,
    `rm $(echo -e '\\x2etycon/production.json')`,
  ], 2);
  todos(m, [
    noSe(`printf %b '\\x2etycon/production.json' | xargs cat`),
    `echo -e 'guides/a.md' | xargs rm`,
    `rm $(printf '\\x2eguides/a.md')`,
    // (printf arma la palabra con los escapes de su formato, sin `%b`: la misma forma)
    noSe(`cat $(printf '\\x2etycon/production.json')`),
    noSe(`echo "$(printf '\\x2etycon/production.json')"`),
  ], 0);
});

test('EntradaPorDescriptorYNombreIndirecto — coproc por su variable y ${!g} con un elemento (T-1410)', (t) => {
  const m = mundo(t);
  todos(m, [
    `coproc C { echo ${CATALOGO}; }; xargs rm <&\${C[0]}`,
    `coproc C { git ls-files ${DIR}; }; xargs rm <&\${C[0]}`,
    `a=(${CATALOGO}); g='a[0]'; rm "\${!g}"`,
    `a[0]=${CATALOGO}; g='a[0]'; rm \${!g}`,
  ], 2);
  todos(m, [
    `coproc C { echo guides/a.md; }; xargs rm <&\${C[0]}`,
    noSe(`a=(${CATALOGO}); g='a[0]'; cat "\${!g}"`),
    // bash da el NOMBRE de la variable a la que apunta una referencia, no su valor
    noSe(`f=${CATALOGO}; declare -n r=f; echo \${!r}`),
  ], 0);
});

test('ParallelSinSeparador — {} es el dato aunque llegue por la tubería o por -a, con su carpeta de trabajo y su plantilla (T-1411)', (t) => {
  const m = mundo(t);
  todos(m, [
    `echo ${ARCH} | parallel rm ${DIR}/{}`,
    `echo ${ARCH} | parallel 'cd ${DIR}; rm {}'`,
    `echo ${ARCH} | parallel ${LL}wd ${DIR} rm {}`,
    `parallel -a <(echo ${ARCH}) rm ${DIR}/{}`,
    `parallel -a <(echo ${ARCH}) 'cd ${DIR}; rm {}'`,
    `parallel ${LL}wd ${DIR} -a <(echo ${ARCH}) rm {}`,
    `parallel rm ${DIR}/{} :::: <(echo ${ARCH})`,
    `parallel ${LL}tmpl x={}/${ARCH} true ::: ${DIR}`,
    `echo ${DIR} | parallel ${LL}tmpl x={}/${ARCH} true`,
    `xargs -a <(echo ${CATALOGO}) rm`,
    // el dato trae la mitad del nombre y el argumento el resto (revisión de Fable)
    `echo ${DIR}/production | parallel rm {}.json`,
    `echo ${DIR}/production | xargs -I{} rm {}.json`,
    `echo ${DIR}/production | xargs -I@ rm "@.json"`,
    `echo production | parallel rm ${DIR}/{}.json`,
  ], 2);
  todos(m, [
    'parallel -a <(echo a.md) rm guides/{}',
    'echo a.md | parallel rm guides/{}',
    'echo guides/a | parallel rm {}.md',
    'echo guides/a | xargs -I{} rm {}.md',
    `echo ${DIR}/production | parallel cat {}.json`,
    `parallel ${LL}tmpl x={}/a.md true ::: guides`,
    'xargs -a <(echo guides/a.md) rm',
  ], 0);
});

test('FuncionesLlamadas — una función que escribe, llamada por donde se la llame (T-1412)', (t) => {
  const m = mundo(t);
  todos(m, [
    `f() { rm "$L"; }; L=$(git ls-files ${DIR}); ( f )`,
    `f() { rm "$L"; }; L=$(git ls-files ${DIR}); { f; }`,
    `f() { rm "$L"; }; L=$(git ls-files ${DIR}); x=$(f)`,
    `f() { rm "$L"; }; g() { f; }; L=$(git ls-files ${DIR}); g`,
    `f() { rm "$L"; }; trap f EXIT; L=$(git ls-files ${DIR})`,
    `f() { read y; rm "$y"; }; f <<< ${CATALOGO}`,
    `f() { read y; rm "$y"; }; git ls-files ${DIR} | f`,
    `f() { xargs rm; }; git ls-files ${DIR} | f`,
    `f() { read y; rm "$y"; }; f < <(git ls-files ${DIR})`,
    `f() ( case a in a) rm "$L";; esac ); L=$(git ls-files ${DIR}); f`,
    nl("f() { # it's a comment", ` rm "$L"; }; L=$(git ls-files ${DIR}); f`),
    `f() { echo ${CATALOGO}; }; rm $(f)`,
    `f() { echo ${CATALOGO}; }; f | xargs rm`,
    `f() { rm "$L"; f; }; L=$(git ls-files ${DIR}); f`,
    // el texto de una trampa corre al terminar, con las variables de entonces
    `trap 'rm ${CATALOGO}' EXIT`,
    `L=${CATALOGO}; trap 'rm $L' EXIT`,
    `trap 'rm $L' EXIT; L=${CATALOGO}`,
    `trap 'rm "$L"' EXIT; L=$(git ls-files ${DIR})`,
  ], 2);
  todos(m, [
    'f() { rm "$L"; }; L=$(git ls-files guides); ( f )',
    'f() { read y; rm "$y"; }; f <<< guides/a.md',
    noSe(`f() { read y; cat "$y"; }; git ls-files ${DIR} | f`),
    'f() { echo guides/a.md; }; rm $(f)',
    'f() { f; }; f',
    `trap 'rm -f /tmp/x' EXIT; L=${CATALOGO}; cat $L`,
  ], 0);
});

test('TopesComoTextoSinLeer — lo que pasa un tope se juzga, no se descarta (T-1413)', (t) => {
  const m = mundo(t);
  todos(m, [
    `${funciones(260)}g() { rm "$L"; }; L=$(git ls-files ${DIR}); g`,
    // más de 64 llamadas distintas (cada una con otra X): la de g se juzga sin leer, con el valor de su L
    `f() { true; }; ${distintas(70)}g() { rm "$L"; }; L=$(git ls-files ${DIR}); g`,
    `for f in ${CATALOGO}; do ${muchos(70)}echo $f; done | xargs rm`,
    `parallel rm {1}/{2} ::: ${DIR} ${lista(8, 'x')} ::: ${ARCH} ${lista(8, 'y')}`,
    `L="${muchos(17, '$(echo a)')}$(git ls-files ${DIR})"; rm $L`,
    `echo ${lista(70, 'a')} ${CATALOGO} | xargs rm`,
    // la trampa 17 se juzga al final, con la L que se puso después de ella
    `${muchos(16, "trap 'true' EXIT; ")}trap 'rm $L' EXIT; L=${CATALOGO}`,
    // y con la función que llama definida después, con su variable
    `${muchos(16, "trap 'true' EXIT; ")}trap 'g' EXIT; g() { rm "$L"; }; L=$(git ls-files ${DIR})`,
  ], 2);
  todos(m, [
    `${funciones(260)}g() { rm "$L"; }; L=$(git ls-files guides); g`,
    `for f in guides/a.md; do ${muchos(70)}echo $f; done | xargs rm`,
    `parallel rm {1}/{2} ::: guides ${lista(8, 'x')} ::: a.md ${lista(8, 'y')}`,
    `L="${muchos(17, '$(echo a)')}$(git ls-files guides)"; rm $L`,
    `echo ${lista(70, 'a')} guides/a.md | xargs rm`,
    `f() { true; }; ${distintas(70)}g() { rm "$L"; }; L=$(git ls-files guides); g`,
    `${muchos(16, "trap 'true' EXIT; ")}trap 'rm $L' EXIT; L=guides/a.md`,
    `${muchos(16, "trap 'true' EXIT; ")}trap 'g' EXIT; g() { rm guides/a.md; }`,
  ], 0);
});

test('LecturaDeCuerposConReloj — muchas llamadas a una cadena de funciones dentro de un bash -c anidado no matan al freno', (t) => {
  const m = mundo(t);
  // 10 variables largas, 40 funciones que se llaman dos veces cada una y 150 llamadas: sin el estado de cada variable
  // calculado una vez por lectura y sin mirar el reloj, tardaba de 14 s a más de 50 s (si el gancho muere, el comando corre)
  const vars = Array.from({ length: 10 }, (_, i) => `V${i}=out/${'a'.repeat(400)}${i}; `).join('');
  const fns = Array.from({ length: 40 }, (_, i) => `g${i}(){ echo ${Array.from({ length: 10 }, (_, j) => `$V${(i + j) % 10}`).join(' ')} <(g${i + 1}) <(g${i + 1}); }; `).join('') + 'g40(){ echo x; }; ';
  const llamadas = Array.from({ length: 150 }, (_, i) => `echo $(g${i % 3}) `).join('');
  const t0 = Date.now();
  todos(m, [slow(`bash -c 'bash -c "${vars}${fns}${llamadas}"'`)], 0);
  assert.ok(Date.now() - t0 < 12000, `tardó ${Date.now() - t0} ms`);
  // detrás de 600 llamadas, un eval con el nombre armado por partes: leer los cuerpos no se come el reloj ni el presupuesto
  // de expansiones del resto del comando (pasaba en 2,5 s; main lo frena)
  const muchas = Array.from({ length: 600 }, (_, i) => `echo $(g${i % 40}) x${i}; `).join('');
  const partes = 'A=.ty; B=con; C=produc; D=tion; E=.json; ';
  const gemelo = 'A=gui; B=des; C=a; D=.m; E=d; ';
  const nido = (s) => `bash -c 'bash -c "${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"'`;
  todos(m, [
    nido(`${vars}${fns}${muchas}${partes}eval "rm $A$B/$C$D$E"`),
    `${vars}${fns}${muchas}${partes}eval "rm $A$B/$C$D$E"`,
    // el cuerpo que escribe se lee pasado el tiempo de leer funciones: juzgado sin leer, con los valores del momento
    nido(`f() { eval "rm $A$B/$C$D$E"; }; ${vars}${fns}${muchas}${partes}f`),
    nido(`f() { rm "$A$B/$C$D$E"; }; ${vars}${fns}${muchas}${partes}f`),
    nido(`f() { A=.ty; B=con; C=produc; D=tion; E=.json; eval "rm $A$B/$C$D$E"; }; ${vars}${fns}${muchas}f`),
  ], 2);
  // los anidados tardan casi la mitad del reloj en una máquina descargada: con la máquina cargada pueden vencerlo
  todos(m, [
    slow(nido(`${vars}${fns}${muchas}${gemelo}eval "rm $A$B/$C$D$E"`)),
    `${vars}${fns}${muchas}${gemelo}eval "rm $A$B/$C$D$E"`,
    slow(nido(`f() { eval "rm $A$B/$C$D$E"; }; ${vars}${fns}${muchas}${gemelo}f`)),
    slow(nido(`f() { rm "$A$B/$C$D$E"; }; ${vars}${fns}${muchas}${gemelo}f`)),
  ], 0);
});

test('XargsCortaSuEntrada — con -I sin la marca, -0 o -d, una frase que nombra el catálogo no es un archivo (T-1422)', (t) => {
  const m = mundo(t);
  todos(m, [
    `echo "see ${CATALOGO}" | xargs -I{} touch /tmp/x`,
    `echo "see ${CATALOGO}" | xargs -0 touch /tmp/x`,
    `printf 'see ${CATALOGO}\\n' | xargs -d '\\n' -I{} echo hola`,
    `printf 'see ${CATALOGO}\\n' | xargs -d '\\n' rm`,
    `xargs -0 touch /tmp/x <<< "see ${CATALOGO}"`,
    `echo "'${CATALOGO}'" | xargs cat`,
    `echo "'guides/a.md'" | xargs rm`,
  ], 0);
  todos(m, [
    `echo ${CATALOGO} | xargs -I{} rm {}`,
    `echo "see ${CATALOGO}" | xargs rm`,
    `printf '${CATALOGO}\\0' | xargs -0 rm`,
    `printf 'a\\n${CATALOGO}\\n' | xargs -d '\\n' rm`,
    `printf '${CATALOGO}\\n' | xargs -d'\\n' rm`,
    `printf '${CATALOGO}\\n' | xargs ${LL}delimiter='\\n' rm`,
    `printf '${CATALOGO}\\n' | xargs -d "$D" rm`,
    `printf 'x,${CATALOGO},y' | xargs -d , rm`,
    `printf 'x\\t${CATALOGO}\\ty' | xargs -d '\\t' rm`,
    // sin -0 ni -d, xargs saca las comillas y las barras de lo que lee
    `echo "'${CATALOGO}'" | xargs rm`,
    `echo '"${CATALOGO}"' | xargs -I{} rm {}`,
    `echo '${DIR}\\/${ARCH}' | xargs rm`,
    `xargs rm <<< "'${CATALOGO}'"`,
    `xargs rm < <(echo "'${CATALOGO}'")`,
    `printf '%s\\n' "'${CATALOGO}'" | xargs rm`,
  ], 2);
});

test('PrintfVSobreSiMisma — printf -v v con v de una sustitución (T-1423)', (t) => {
  const m = mundo(t);
  todos(m, [
    `v=$(echo .); printf -v v "%s/%s" "$v" ${CATALOGO}; rm "$v"`,
    `v=.; printf -v v "%s/%s" "$v" ${CATALOGO}; rm "$v"`,
  ], 2);
  todos(m, [`v=$(echo .); printf -v v "%s/%s" "$v" guides/a.md; rm "$v"`], 0);
});

// ── lo que encontraron los revisores del arreglo ────────────────────────────────────────────────

// una división que el lector toma por una expresión regular corre las comillas: el catálogo queda dentro de lo que parece
// una oración. JavaScript válido que escribe el catálogo
const CORRIDA = `/ 2 + "'/".length; f = require('fs'); f.writeFileSync('${CATALOGO}', 'es una prueba muy seria') // "`;
const SUMA_LARGA = Array.from({ length: 2100 }, () => '1').join('+');
const ORACION = `console.log('El catálogo ${CATALOGO} es una guía de ayuda');`;

test('ProgramaPorEntrada_BarraDudosa — una / que el lector no sabe leer no deja una oración detrás', (t) => {
  const m = mundo(t);
  todos(m, [
    // el `(` del `)` lejos (más de 4000 caracteres) o con un comentario de html en el camino
    porEntrada('node -', `x = (${SUMA_LARGA}) ${CORRIDA}`),
    porEntrada('node -', `x = (1 /* --> */ + 1) ${CORRIDA}`),
    porEntrada('node -', `x = (1 + "<!--".length) ${CORRIDA}`),
    // detrás de una `}`: el fin de un bloque o de un objeto
    porEntrada('node -', `x = {a: 1} ${CORRIDA}`),
    // en el renglón siguiente a un renglón que termina en un operando
    porEntrada('node -', `x = (${SUMA_LARGA})`, CORRIDA),
    porEntrada('node -', 'x = (1+1)', CORRIDA),
    porEntrada('node -', `x = [${SUMA_LARGA}][0]`, CORRIDA),
    porEntrada('node -', 'x = y // nota', CORRIDA),
    porEntrada('node -', 'x = "a"', CORRIDA),
    porEntrada('node -', 'x = 1 <!-- (', CORRIDA),
    // la cabeza de un if con un comentario o muchos blancos antes del `(`, o un comentario antes de la barra
    porEntrada('node -', `if /**/ (1) ${ESCONDIDA}`),
    porEntrada('node -', `if${' '.repeat(20)}(1) ${ESCONDIDA}`),
    porEntrada('node -', `if (1) /* c */ ${ESCONDIDA}`),
    // detrás de `throw` va una expresión
    porEntrada('node -', `let c = 0; if (c) throw /'/; else {require('fs').writeFileSync("${CATALOGO}",'{}')} // '`),
    porEntrada('node -', `let c = 0, x = 1; if (c) x instanceof /'/; else {require('fs').writeFileSync("${CATALOGO}",'{}')} // '`),
    porEntrada('node -', `let c = 0; if (c) delete /'/; else {require('fs').writeFileSync("${CATALOGO}",'{}')} // '`),
    porEntrada('node -', `let c = 0; if (c) new /'/; else {require('fs').writeFileSync("${CATALOGO}",'{}')} // '`),
    // detrás de una división, otra barra abre una expresión regular
    porEntrada('node -', `x = 4 / ${CORRIDA.replace('/ 2 + ', "/'/.lastIndex + ")}`),
    // …y detrás del cierre de una expresión regular, aunque haya un comentario en el medio, es una división
    porEntrada('node -', `x = /a/ /**/ ${CORRIDA}`),
    porEntrada('node -', `x = /a/ /* c */ /* d */ ${CORRIDA}`),
  ], 2);
  todos(m, [
    // gemelos: divisiones y expresiones regulares que el lector sí sabe leer, con el catálogo en una oración
    porEntrada('node -', `x = 4 / 2; ${ORACION}`),
    porEntrada('node -', `x = (1+1) / 2; ${ORACION}`),
    porEntrada('node -', `let a = 6; if ((a) / 2 > 1) ${ORACION}`),
    porEntrada('node -', `let s = 'a'; if (s) /re/.test(s); ${ORACION}`),
    porEntrada('node -', 'const a = 1; // nota', `/x/.test('y'); ${ORACION}`),
    porEntrada('node -', `let a = 6; if /* c */ ((a) / 2 > 1) ${ORACION}`),
    porEntrada('node -', `let a = 6; let x = a /* c */ / 2; ${ORACION}`),
    porEntrada('node -', `try { throw /x/ } catch (e) {} ${ORACION}`),
    // una variable o una propiedad con el nombre de la palabra es un operando: lo que sigue es una división
    porEntrada('node -', `let ainstanceof = 4; let x = ainstanceof / 2; ${ORACION}`),
    porEntrada('node -', `let o = {delete: 4}; let x = o.delete / 2; ${ORACION}`),
    porEntrada('node -', `let a = 8, b = 2; let x = a / b / 2; ${ORACION}`),
    porEntrada('node -', `let x = /a/.source.length / 2; ${ORACION}`),
    // una mención ANTES de la primera barra dudosa sigue contando como oración: sólo las de después dejan de contar
    porEntrada('node -', ORACION, 'x = {a: 1} / 2 / 1;'),
    porEntrada('node -', ORACION, `x = (${SUMA_LARGA}) / 2 / 1;`),
    porEntrada('node -', ORACION, 'x = (1 /* --> */ + 1) / 2 / 1;'),
  ], 0);
});

test('XargsMarcaArmada — la marca de -I armada con comillas o una variable no deja la entrada afuera', (t) => {
  const m = mundo(t);
  todos(m, [
    `echo ${CATALOGO} | xargs -I@@ rm @"@"`,
    `M=@; echo ${CATALOGO} | xargs -I@ rm "$M"`,
    `echo ${CATALOGO} | xargs -I@ rm \\@`,
    // con comillas, una barra o un `$` en el comando el freno no sabe si arman la marca: no descarta la entrada y frena,
    // aunque el comando no la use (frena de más, a propósito)
    `echo ${CATALOGO} | xargs -I@ rm "guides/a.md"`,
  ], 2);
  todos(m, [
    `echo ${CATALOGO} | xargs -I@ rm guides/a.md`,
    // con comillas y una entrada que no nombra nada protegido, pasa
    'M=x; echo guides/a.md | xargs -I@ rm "$M"',
    `echo guides/a.md | xargs -I@ rm "@"`,
  ], 0);
});

test('FuncionesQueLlamanFunciones — lo que imprime una función que otra llama, a cualquier profundidad', (t) => {
  const m = mundo(t);
  todos(m, [
    `g() { echo ${CATALOGO}; }; f() { g; }; rm $(f)`,
    `h() { echo ${CATALOGO}; }; g() { h; }; f() { g; }; rm $(f)`,
    `g() { echo ${CATALOGO}; }; f() { g; }; f | xargs rm`,
    `g() { echo ${CATALOGO}; }; f() { echo $(g); }; rm $(f)`,
    // la función que llama una sustitución del comando que entra a la tubería
    `g() { echo ${CATALOGO}; }; echo $(g) | xargs rm`,
    `g() { echo ${CATALOGO}; }; f() { echo "$(g)"; }; echo "$(f)" | xargs rm`,
    // dentro del lazo, el if o el case que entra a la tubería, y por una variable
    `g() { echo ${CATALOGO}; }; for i in 1; do g; done | xargs rm`,
    `g() { echo ${CATALOGO}; }; while true; do g; break; done | xargs rm`,
    `g() { echo ${CATALOGO}; }; case a in a) g;; esac | xargs rm`,
    `g() { echo ${CATALOGO}; }; for i in 1; do echo $(g); done | xargs rm`,
    `g() { echo ${CATALOGO}; }; x=$(g); echo "$x" | xargs rm`,
    // por una redirección, un archivo de xargs o de parallel, un exec o un coproc
    `g() { echo ${CATALOGO}; }; xargs rm < <(g)`,
    `g() { echo ${CATALOGO}; }; xargs -a <(g) rm`,
    `g() { echo ${CATALOGO}; }; parallel -a <(g) rm`,
    `g() { echo ${CATALOGO}; }; exec 3< <(g); xargs rm <&3`,
    'g() { echo ' + CATALOGO + '; }; coproc C { g; }; xargs rm <&${C[0]}',
    `g() { echo ${CATALOGO}; }; f() { f; g; }; xargs rm < <(f)`,
  ], 2);
  todos(m, [
    'g() { echo guides/a.md; }; for i in 1; do g; done | xargs rm',
    'g() { echo guides/a.md; }; x=$(g); echo "$x" | xargs rm',
    'g() { echo guides/a.md; }; xargs rm < <(g)',
    'g() { echo guides/a.md; }; f() { f; g; }; xargs -a <(f) rm',
    'g() { echo guides/a.md; }; echo $(g) | xargs rm',
    noSe(`g() { echo ${CATALOGO}; }; echo $(g) | xargs cat`),
    'g() { echo guides/a.md; }; f() { g; }; rm $(f)',
    'g() { echo guides/a.md; }; f() { g; }; f | xargs rm',
    'f() { g; }; g() { f; }; rm $(f)',
    noSe(`g() { echo ${CATALOGO}; }; f() { g; }; cat $(f)`),
  ], 0);
});

test('CadenasDeFunciones — funciones que se llaman por sustituciones, en ciclo o en cadena larga, no disparan el costo', (t) => {
  const m = mundo(t);
  const funciones = (n, cuerpo) => Array.from({ length: n }, (_, i) => `h${i}() { ${cuerpo(i, n)}; }; `).join('');
  const t0 = Date.now();
  // sin leer cada cuerpo una vez por consulta, estos tardaban de 47 s a más de 90 s (el freno se pasaba de su tiempo)
  todos(m, [
    `${funciones(6, (i, n) => `echo <(h${(i + 1) % n})`)}xargs rm < <(h0)`,
    `${funciones(6, (i, n) => `h${(i + 1) % n}; echo <(h${(i + 2) % n})`)}xargs rm < <(h0)`,
    `${funciones(40, (i) => `echo <(h${i + 1}) $(h${i + 1})`)}h40() { echo guides/a.md; }; xargs rm < <(h0)`,
    `${funciones(40, (i) => `echo $(h${i + 1})`)}h40() { echo guides/a.md; }; h0 | xargs rm`,
  ], 0);
  assert.ok(Date.now() - t0 < 12000, `tardó ${Date.now() - t0} ms`);
  // con el catálogo al final de la cadena, o en el ciclo, frena igual
  todos(m, [
    `${funciones(6, (i, n) => (i === 5 ? `echo ${CATALOGO}; ` : '') + `echo <(h${(i + 1) % n})`)}xargs rm < <(h0)`,
    `${funciones(40, (i) => `echo <(h${i + 1}) $(h${i + 1})`)}h40() { echo ${CATALOGO}; }; xargs rm < <(h0)`,
    `${funciones(40, (i) => `echo $(h${i + 1})`)}h40() { echo ${CATALOGO}; }; h0 | xargs rm`,
    `${funciones(6, (i) => `echo $(h${i + 1}) $(h${i + 1})`)}h6() { echo ${CATALOGO}; }; rm $(h0)`,
  ], 2);
});

test('FuncionesConElEstadoDeSuLlamada — una función se lee con las variables del momento en que la llaman', (t) => {
  const m = mundo(t);
  // `g` corre cuando `L` vale el catálogo, aunque después `f` le cambie el valor
  todos(m, [
    `f() { L=${CATALOGO}; echo $(g); L=guides/a.md; }; g() { echo $L; }; rm $(f)`,
    `f() { L=${CATALOGO}; echo $(g); L=guides/a.md; }; g() { echo $(h); }; h() { echo $L; }; rm $(f)`,
    `f() { L=guides/a.md; echo $(g); L=${CATALOGO}; echo $(g); }; g() { echo $L; }; rm $(f)`,
  ], 2);
  // …y lo que asigna el cuerpo no queda afuera: `$(f)` corre en una subshell
  todos(m, [
    `f() { L=x; echo y; }; L=${CATALOGO}; rm -f $(f); rm $L`,
    `f() { L=x; echo y; }; L=${CATALOGO}; rm $(f) $L`,
  ], 2);
  todos(m, [
    'f() { L=guides/a.md; echo $(g); L=guides/b.md; }; g() { echo $L; }; rm $(f)',
    noSe(`f() { L=${CATALOGO}; echo $(g); L=guides/a.md; }; g() { echo $L; }; cat $(f)`),
    noSe(`f() { L=${CATALOGO}; echo y; }; L=guides/a.md; rm -f $(f); rm $L`),
  ], 0);
});

test('RevisionAntesDelPedido — formas que main frenaba y el arreglo dejaba pasar', (t) => {
  const m = mundo(t);
  todos(m, [
    // el `-J` del xargs de macOS pega la entrada al final aunque el comando no use la marca, y la corta en blancos
    `printf '%s\\n' ${CATALOGO} | xargs -J % rm`,
    `xargs -J % rm <<< ${CATALOGO}`,
    `echo "x ${CATALOGO}" | xargs -J % rm %`,
    // las llaves arman la marca de -I sin escribirla
    `echo ${CATALOGO} | xargs -I{} rm {{,}}`,
    `echo ${CATALOGO} | xargs -Iab rm a{,}b`,
    // la misma función llamada otra vez con otro arreglo
    'f() { rm "${A[@]}"; }; A=(); f; A=(.tycon/*.json); f',
    `f() { rm "\${A[@]}"; }; A=(); f; A[0]=${CATALOGO}; f`,
    `f() { rm "\${A[@]}"; }; A=(); f; A+=(${CATALOGO}); f`,
    // un `f()` en un comentario o entre comillas no es una definición: la llamada de después corre
    `f() { rm "$L"; }\nL=${CATALOGO}\n# luego f() borra\nf`,
    `f() { rm "$L"; }; L=${CATALOGO}; echo "f()" \\\nx; f`,
    // un `-path` de después de la acción no acota lo que la acción ya vio
    "find .tycon -delete -path './guides/*'",
    "find .tycon -exec rm {} + -path './guides/*'",
    // ni un nombre de después de la escritura, ni el de después del `-print` que entra a una tubería
    'find . -delete -name zzz',
    'find . -delete -iname "zzz*"',
    'find . -exec rm {} + -name zzz',
    'find . -print0 -name zzz | xargs -0 rm',
    'find . -exec echo {} \\; -name zzz | xargs rm',
    'find . -fprint /dev/stdout -name zzz | xargs rm',
    'find . -ok echo {} \\; -name zzz | xargs rm',
    "find . -delete -regex '.*zzz'",
    // con `-o`, la segunda rama borra lo suyo aunque la primera tenga otro nombre
    'find . -name zzz -delete -o -name production.json -delete',
    'find . -name zzz -exec rm {} + -o -name production.json -delete',
    // una rama que escribe sin un nombre antes toma todo, aunque otra rama tenga uno
    'find . -delete -o -name zzz',
    'find . -print -o -name zzz | xargs rm',
    'find . -name zzz -prune -o -print | xargs rm',
    'find . \\( -name zzz -o -true \\) -delete',
    'find . -name zzz -delete , -delete',
    'find . -exec rm {} + -o -name zzz',
    'find . ! -name zzz -delete -o -name yyy',
    // frena de más, como main: el freno no lee la expresión de -regex
    "find . -regex '.*zzz' -delete -o -name yyy -delete",
    // el archivo de `--tmpl`, contado por posición como cuenta parallel
    `parallel -N2 ${LL}tmpl x={2} echo ::: a ${CATALOGO}`,
    `parallel -N2 ${LL}tmpl x={1}/{2} echo ::: .tycon production.json`,
    `parallel -N2 ${LL}wd {1} ${LL}tmpl x={2} echo ::: .tycon production.json`,
    // el nombre armado por posición en el trabajo 150, pasado el tope de 128
    `parallel -N2 rm {1}{2} ::: ${lista(298, 'a')} .tyc on/production.json`,
  ], 2);
  todos(m, [
    `echo ${CATALOGO} | xargs -I{} touch guides/x.md`,
    'echo a.md | xargs -I{} rm guides/{{,}}',
    "find . -path './guides/*' -delete",
    'find . -name zzz -delete',
    'find guides -print -name zzz -delete',
    'find . -name zzz -print0 | xargs -0 rm',
    'find . -name zzz -exec rm {} +',
    'find . -name zzz -exec echo {} \\; | xargs rm',
    'find . -name zzz -fprint /dev/stdout | xargs rm',
    "find guides -regex '.*zzz' -delete",
    'find . -name zzz -delete -o -name yyy -delete',
    'find . -name zzz -delete -or -name yyy -delete',
    'find . -name zzz -delete , -name yyy -delete',
    "find . -path ./node_modules -prune -o -name '*.js' -print | xargs rm",
    "find . \\( -name '*.bak' -o -name '*.tmp' \\) -delete",
    'f() { rm "${A[@]}"; }; A=(guides/a.md); f; A=(guides/b.md); f',
    'f() { rm "$L"; }\nL=guides/a.md\n# luego f() borra\nf',
    'f() { rm "$L"; }; L=guides/a.md; echo "f()" \\\nx; f',
    'printf "%s\\n" guides/a.md | xargs -J % rm',
    `parallel -N2 ${LL}tmpl x={2} echo ::: a guides/a.md`,
    `parallel -N2 ${LL}wd {1} ${LL}tmpl x={2} echo ::: guides a.md`,
    `parallel -N2 rm {1}{2} ::: ${lista(298, 'a')} gui des/a.md`,
  ], 0);
});

test('FindQueSigueEnlaces — con -L el -path no acota: un enlace de abajo puede llevar al catálogo', { skip: process.platform === 'win32' }, (t) => {
  const m = mundo(t);
  fs.symlinkSync('.tycon', path.join(m.repo, 'lnk'));
  todos(m, [
    "find -L . -path './lnk/*' -delete",
    "find -L . -path './lnk/*' -exec rm {} +",
    "find . -follow -path './lnk/*' -delete",
    "find -HL . -path './lnk/*' -delete",
    "find -LX . -path './lnk/*' -delete",
    // frena de más, como main: con -L el freno no sabe qué enlaces hay debajo de guides
    "find -L . -path './guides/*' -delete",
  ], 2);
  // opciones juntas sin L: no siguen enlaces, y el -path acota
  todos(m, ["find . -path './guides/*' -delete", 'find -L guides -delete', "find -HX . -path './guides/*' -delete", 'find -HX guides -delete', 'find guides -follow -delete'], 0);
});

test('CamposPasadoElTope — pasado el campo 64, un campo con comillas que xargs saca también se juzga (T-1413)', (t) => {
  const m = mundo(t);
  todos(m, [`echo ${lista(70, 'a')} "x/.t'y'con/prod'u'ction.json" | xargs rm`], 2);
  todos(m, [`echo ${lista(70, 'a')} "guides/a.md" | xargs rm`], 0);
});

test('GemelosQueNoEscriben — find, printf y echo sobre otra ruta siguen pasando (T-1407, T-1409)', (t) => {
  const m = mundo(t);
  todos(m, [
    `F=$(find guides -name 'a.md'); rm $F`,
    `while read f; do rm "$f"; done < <(find guides -name 'a.md')`,
    `find guides -name 'a.md' -print0 | xargs -0 rm`,
    `echo -e '\\0056guides/a.md' | xargs cat`,
    `printf -v g %b '\\x2eguides/a.md'; rm $g`,
    noSe(`printf -v g %b '\\x2etycon/production.json'; cat $g`),
  ], 0);
});

test('EnvoltoriosDeParallel — sem, env_parallel y parset se leen como parallel (T-1497)', (t) => {
  const m = mundo(t);
  todos(m, [
    // el comando entre comillas, que para el freno era un programa desconocido con un texto
    'sem --fg "cd .tycon && rm production.json"',
    "sem -j1 --id k 'cd .tycon; rm production.json'",
    // con los datos de después del separador, como un parallel
    'env_parallel tee .tycon/{} ::: production.json',
    "env_parallel 'echo x > .tycon/{}' ::: production.json",
    "env_parallel.bash 'echo x > .tycon/{}' ::: production.json",
    "/usr/local/bin/env_parallel.zsh 'rm .tycon/{}' ::: production.json",
    "sudo env_parallel 'rm .tycon/{}' ::: production.json",
    "echo production.json | env_parallel 'rm .tycon/{}'",
    // de un parset, la primera palabra es el nombre de su variable
    'parset salida tee .tycon/{} ::: production.json',
    "parset salida 'echo x > .tycon/{}' ::: production.json",
    "parset a,b 'rm .tycon/{}' ::: production.json",
    "parset salida -j2 'rm .tycon/{}' ::: production.json",
    "parset -j2 salida 'rm .tycon/{}' ::: production.json",
    "env_parset salida 'rm .tycon/{}' ::: production.json",
    // lo que ya se leía de parallel: el reemplazo propio, la variable de opciones, las posiciones, el nombre en mayúsculas
    `env_parallel ${LL}rpl '{x} s/$/.json/' tee .tycon/{x} ::: production`,
    `PARALLEL=${LL}plus env_parallel 'echo x > {..}' ::: ${CATALOGO}.x.y`,
    `PARALLEL='${LL}rpl {x} s/$/.json/' sem tee .tycon/production`,
    'env_parallel -N2 tee .tycon/{2} ::: a production.json',
    'parset salida -N2 tee .tycon/{2} ::: a production.json',
    "SEM 'rm .tycon/production.json'",
    // un cliente de base detrás de un envoltorio
    `env_parallel sqlcmd -S ${PROD} -Q {} ::: 'select 1'`,
    `echo 'select 1' | env_parallel sqlcmd -S ${PROD}`,
    `parset r sqlcmd -S ${PROD} -Q {} ::: 'select 1'`,
    `parset r -j2 sqlcmd -S ${PROD} -Q {} ::: 'select 1'`,
    // el valor de una opción de parallel no es el nombre de la variable ni el cliente
    `echo ${PROD} | parset -j 4 r sqlcmd -S {}`,
    `echo ${PROD} | parallel -j 4 sqlcmd -S {}`,
    "parset -j 4 salida 'rm .tycon/{}' ::: production.json",
    `sem "sqlcmd -S ${PROD} -Q 'select 1'"`,
  ], 2);
});

test('EnvoltoriosDeParallelSanos — los mismos envoltorios sobre otra carpeta, y pasan (T-1497)', (t) => {
  const m = mundo(t);
  todos(m, [
    'sem wc -l guides/a.md',
    'sem rm guides/a.md',
    "sem --fg 'cd guides && rm a.md'",
    'env_parallel wc -l {} ::: guides/a.md',
    'env_parallel rm {} ::: guides/a.md',
    'parset salida wc -l {} ::: guides/a.md',
    'parset salida rm {} ::: guides/a.md',
    'parset salida -N2 wc -l {1} {2} ::: guides/a.md guides/a.md',
    // los nombres sueltos, como datos de otro programa
    'echo sem; echo parset; echo env_parallel',
    'grep -n2 sem guides/a.md',
    // los gemelos de la variable de opciones, las mayúsculas, la ruta con el shell en el nombre y el cliente de base
    'PARALLEL=-j2 env_parallel rm {} ::: guides/a.md',
    'SEM rm guides/a.md',
    '/usr/local/bin/env_parallel.zsh rm {} ::: guides/a.md',
    'parset -j 4 salida rm {} ::: guides/a.md',
    // (con datos que se le agregan, un cliente de base frena siempre, igual que detrás de parallel: su gemelo es sin datos)
    `sem "sqlcmd -S localhost -Q 'select 1'"`,
  ], 0);
});

test('ParallelPorPosicion — la posición negativa y los datos agrupados arman el nombre del catálogo (T-1509)', (t) => {
  const m = mundo(t);
  todos(m, [
    // la posición negativa cuenta desde el final: de las columnas, o de las fuentes
    `parallel ${LL}colsep , tee .tycon/{-1} ::: a,production.json`,
    `parallel ${LL}colsep , tee .tycon/{-2} ::: production.json,a`,
    "parallel -C , 'echo x > .tycon/{-1}' ::: a,production.json",
    'parallel tee .tycon/{-1} ::: a ::: production.json',
    `parallel ${LL}colsep , tee {-2}/{-1} ::: .tycon,production.json`,
    // las columnas de todas las fuentes van en fila
    `parallel ${LL}colsep , tee {2}/{3} ::: x ::: .tycon,production.json`,
    // un archivo de datos que no se lee no corre de lugar a las otras fuentes
    'parallel tee .tycon/{-1} :::: lista.txt ::: production.json',
    // los datos de a varios por trabajo, con cada forma de pedirlo
    'parallel -N2 tee .tycon/{2} ::: a production.json',
    'parallel -N 2 tee .tycon/{2} ::: a production.json',
    'parallel -n2 tee .tycon/{2} ::: a production.json',
    'parallel -L2 tee .tycon/{2} ::: a production.json',
    'parallel -l2 tee .tycon/{2} ::: a production.json',
    'parallel -kN2 tee .tycon/{2} ::: a production.json',
    `parallel ${LL}max-args 2 tee .tycon/{2} ::: a production.json`,
    `parallel ${LL}max-args=2 tee .tycon/{2} ::: a production.json`,
    `parallel ${LL}MAX-ARGS 2 tee .tycon/{2} ::: a production.json`,
    `parallel ${LL}max-replace-args 2 tee .tycon/{2} ::: a production.json`,
    'parallel -N2 tee .tycon/{-1} ::: a production.json',
    'parallel -N2 tee .tycon/{2} ::: a b c production.json',
    'parallel -N4 tee .tycon/{4} ::: a b ::: c production.json',
    // el nombre armado con dos o tres datos del mismo trabajo
    "parallel -N2 'echo x > {1}/{2}' ::: .tycon production.json",
    'parallel -N2 rm {1}{2} ::: .tycon/produc tion.json',
    'parallel -N3 rm {1}{2}{3} ::: .tycon/produc tion .json',
    'parallel -N2 tee {1}/{2.}.json ::: .tycon production.x',
    'parallel -N2 -I% rm % ::: -f .tycon/production.json',
    'parallel -N2 tee {-2}/{-1} ::: .tycon production.json',
    // todos los datos en un solo trabajo
    'parallel -X tee {1}/{2} ::: .tycon production.json',
    'parallel -m rm {1}{2} ::: .tycon/produc tion.json',
    `parallel ${LL}xargs tee {1}/{2} ::: .tycon production.json`,
    // los datos por la entrada, escritos en el comando: un renglón por trabajo
    'echo production.json | parallel tee .tycon/{}',
    "printf 'a\\nproduction.json\\n' | parallel -N2 tee .tycon/{2}",
    `echo a,production.json | parallel ${LL}colsep , tee .tycon/{2}`,
    `echo a,production.json | parallel ${LL}colsep , tee .tycon/{-1}`,
    `echo a production.json | parallel ${LL}colsep ' ' tee .tycon/{-1}`,
    'parallel tee .tycon/{} <<< production.json',
    // con otro separador de datos, cada pedazo de la entrada es un dato
    "printf 'a,production.json' | parallel -d, tee .tycon/{}",
    "printf 'a,production.json' | parallel -d , tee .tycon/{}",
    `echo a,production.json | parallel ${LL}delimiter , tee .tycon/{}`,
    `echo a,production.json | parallel ${LL}delimiter=, tee .tycon/{}`,
    "printf 'a production.json' | parallel -d ' ' tee .tycon/{}",
    "echo 'a production.json' | parallel -kd ' ' tee .tycon/{}",
    "printf 'a\\tproduction.json' | parallel -d '\\t' tee .tycon/{}",
    "parallel -d, tee .tycon/{} <<< a,production.json",
    nl('parallel tee .tycon/{} <<EOF', 'production.json', 'EOF'),
    nl('cat <<EOF | parallel -N2 tee .tycon/{2}', 'a', 'production.json', 'EOF'),
    // muchos renglones delante no dejan afuera al que arma el nombre
    nl('parallel tee .tycon/{} <<EOF', ...Array.from({ length: 150 }, (_, i) => `dato${i}`), 'production.json', 'EOF'),
  ], 2);
});

test('ParallelPorPosicionSano — las mismas posiciones y grupos sobre otra carpeta, y pasan (T-1509)', (t) => {
  const m = mundo(t);
  todos(m, [
    'parallel -N2 echo {1} {2} ::: a b c d',
    `parallel ${LL}colsep , echo {-1} ::: a,b`,
    `parallel ${LL}colsep , wc -l guides/{-1} ::: x,a.md`,
    'parallel -N2 wc -l {1} {2} ::: guides/a.md guides/a.md',
    'parallel -N2 rm guides/{2} ::: x a.md',
    'parallel -N2 rm guides/{-1} ::: x a.md',
    'parallel -X rm guides/{} ::: a.md',
    'parallel rm guides/{-1} :::: lista.txt ::: a.md',
    'echo a.md | parallel rm guides/{}',
    "printf 'x\\na.md\\n' | parallel -N2 rm guides/{2}",
    nl('parallel rm guides/{} <<EOF', 'a.md', 'EOF'),
    "printf 'x,a.md' | parallel -d, rm guides/{}",
    `echo x,a.md | parallel ${LL}delimiter , wc -l guides/{}`,
    // una opción del comando que corre no agrupa los datos de parallel
    'parallel grep -n2 x guides/{} ::: a.md',
    // la posición que no existe queda vacía: no arma el nombre del catálogo
    'parallel -N2 tee guides/{3} ::: a production.json',
    // el catálogo sólo leído
    'parallel -N2 wc -l {1}/{2} ::: .tycon production.json',
  ], 0);
});

// ── la tanda decide lo mismo que el freno suelto ──────────────────────────────────────────────

test('TandaIgualAlFrenoSuelto — cada comando juzgado en la tanda sale con la misma salida y el mismo motivo que lanzado solo', (t) => {
  const m = mundo(t);
  const reason = (err) => (err.split('\n').find((l) => l.startsWith('Motivo:')) || '');
  const cmds = [
    // pasa: no nombra nada protegido, y nombra el catálogo en una oración
    'git status --short',
    porEntrada('node -', `// el catálogo ${CATALOGO} queda como está`, "require('fs').writeFileSync('guides/a.md', 'hola');"),
    // frena: escribe sobre el catálogo nombrado tal cual, y armado por partes
    porEntrada('python3 -', `open('${CATALOGO}', 'w').write('{}')`),
    `A=.ty; B=con; eval "rm $A$B/${ARCH}"`,
    // frena con «no sé»: una forma que el lector no sigue
    `printf -v g %s ${CATALOGO}; cat "$g"`,
  ];
  const batch = decideBatch(m, cmds);
  const alone = cmds.map((c) => decideAlone(m, c));
  assert.deepStrictEqual(batch.map((r) => r.status), [0, 0, 2, 2, 2], 'lo que se espera de cada uno');
  assert.deepStrictEqual(batch.map((r) => [r.status, reason(r.err)]), alone.map((r) => [r.status, reason(r.err)]));
});
