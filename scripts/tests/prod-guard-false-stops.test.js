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
    `parallel ${LL}tmpl ${CATALOGO}=out/{}.txt echo ::: a`,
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
    `parallel -a <(echo ${CATALOGO}) cat`,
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
    `printf -v g %s ${CATALOGO}; cat "$g"`,
    'f=guides/a.md; declare -n r=f; rm "$r"',
    `f=${CATALOGO}; g=f; cat "\${!g}"`,
    'f() { rm "$L"; }; L=$(git ls-files guides); f',
    `f() { cat "$L"; }; L=$(git ls-files ${DIR}); f`,
    'f() { echo hola; }; f; f',
    "printf 'guides/a.md\\n' | xargs rm",
    `printf '${CATALOGO}\\n' | xargs cat`,
    'for x in guides/a.md; do echo $x; done | xargs rm',
    `for x in ${CATALOGO}; do echo $x; done | xargs wc -l`,
    `coproc git ls-files ${DIR}; read -u \${COPROC[0]} y; cat "$y"`,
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
