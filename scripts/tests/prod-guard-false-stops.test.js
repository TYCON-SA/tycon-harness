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
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const GUARD = path.join(ROOT, 'scripts', 'hooks', 'prod-access-guard.js');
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
  return { env: c.env, repo, w: w.replace(/\\/g, '/') };
}

function decide(m, command) {
  const ev = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: m.repo, session_id: 'freno-de-mas' });
  const r = spawnSync(process.execPath, [GUARD], { input: ev, env: { ...m.env, TYCON_PROD_SESSION_SINCE: '0' }, encoding: 'utf8', timeout: 20000 });
  return { status: r.status, err: (r.stderr || '').split('\n').slice(0, 3).join('\n') };
}

function todos(m, casos, esperado) {
  const mal = casos.map((cmd) => ({ cmd, ...decide(m, cmd) })).filter((x) => x.status !== esperado);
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
