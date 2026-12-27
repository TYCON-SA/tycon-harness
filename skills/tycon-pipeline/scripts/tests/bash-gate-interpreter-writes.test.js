#!/usr/bin/env node
require('./lib/own-tmp.js'); // la carpeta temporal propia del archivo, borrada al salir: va antes de que algo lea os.tmpdir()
/**
 * bash-gate-interpreter-writes.test.js — lo que escribe el programa de un intérprete, sin camino rápido, en el repo del
 * arnés (T-1894, historia 10.32).
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/bash-gate-interpreter-writes.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { casaDePrueba } = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'lab-home.js'));

const SCRIPTS = path.join(__dirname, '..');
const GATE = path.join(SCRIPTS, 'on-bash-write-gate.js');
const IO = path.join(SCRIPTS, 'lib', 'story-gate-io.js');
const GRAVE = /RUTA DE RIESGO ALTO DEL ARNÉS/;
const CONTROL = 'scripts/hooks/prod-access-guard.js';

// un arnés cuyo criterio es «es del arnés si la ruta dice ES-ARNES» (como tcgDeMentira de story-gate-cli.test.js)
function tcgDeMentira() {
  const tcg = fs.mkdtempSync(path.join(os.tmpdir(), 'tcg-stub-'));
  fs.mkdirSync(path.join(tcg, 'scripts', 'lib'), { recursive: true });
  fs.writeFileSync(path.join(tcg, 'scripts', 'lib', 'harness-repo.js'), 'module.exports={esRutaDelArnes:(p)=>/ES-ARNES/.test(String(p))};\n');
  fs.writeFileSync(path.join(tcg, 'scripts', 'install-tycon-hooks.sh'), '#!/usr/bin/env bash\nexit 0\n');
  return tcg;
}

// un clon del arnés con un control grave y archivos comunes, como el repo de verdad
function clonDelArnes() {
  const clon = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'porton-')), 'ES-ARNES', 'clon');
  fs.mkdirSync(path.join(clon, '.tycon'), { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main', clon], { stdio: 'ignore' });
  fs.mkdirSync(path.join(clon, 'scripts', 'ci'), { recursive: true });
  fs.copyFileSync(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'ci', 'controls-from-base.json'), path.join(clon, 'scripts', 'ci', 'controls-from-base.json'));
  for (const rel of [CONTROL, '.githooks/pre-commit', 'scripts/tools/background-stall.js', 'scripts/tools/coordination.js',
    'scripts/tests/coordination-notice.test.js', 'scripts/tests/portable-suites.test.sh', 'scripts/tests/portable-suites-red.test.js']) {
    fs.mkdirSync(path.dirname(path.join(clon, rel)), { recursive: true });
    fs.writeFileSync(path.join(clon, rel), 'a\n');
  }
  return clon;
}

/**
 * Lo que decide el freno para `command` en `cwd`, en un proceso hijo con su casa. `carril`: un camino rápido firmado con
 * esa lista de archivos (o sin firma, con `sinFirma`).
 */
function consola(tcg, cwd, command, { carril = null, sinFirma = false } = {}) {
  const casa = casaDePrueba('t1894');
  const st = path.join(casa.home, 'st');
  if (carril) {
    fs.mkdirSync(st, { recursive: true });
    // stable-data: la firma del camino corto es de ahora: el freno la busca en su registro y la compara con la hora
    const ts = new Date().toISOString();
    const f = execFileSync(process.execPath, ['-e', `process.stdout.write(require(${JSON.stringify(IO)}).adhocPath(process.argv[1],'s-h'))`, st], { encoding: 'utf8' });
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify({ reason: 'arreglo de prueba', datos: 'sin-cambio', maxFiles: 5, files: [], allowedFiles: carril, declaredAt: ts, lastTouch: ts, ...(sinFirma ? {} : { firmadaEn: ts }) }));
    if (!sinFirma) fs.appendFileSync(path.join(st, 'gates.log'), `${JSON.stringify({ ts, name: 'adhoc-lane-signed', status: 'ok', destino: 's-h' })}\n`);
  }
  const codigo = `const b=require(${JSON.stringify(GATE)});const r=b.handle({tool_name:'Bash',session_id:'s-h',cwd:process.argv[1],tool_input:{command:process.argv[2]}},{stateDir:process.argv[3]});process.stdout.write(JSON.stringify(r&&r.block?{block:String(r.block)}:{pasa:true}))`;
  const r = spawnSync(process.execPath, ['-e', codigo, cwd, command, st], {
    encoding: 'utf8', env: { ...casa.env, TYCON_GUIDES_DIR: tcg, TCG: '' },
  });
  casa.limpiar();
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

const heredoc = (interprete, cuerpo) => `${interprete} - <<'EOF'\n${cuerpo}\nEOF`;

// 🔴 Falla con: sin camino rápido, el programa de un intérprete que escribe un control grave pasaba si el freno no podía
//    leer adónde escribe: un `os.system` o un `subprocess`, un `exec`, una ruta armada con `os.path.join`, `glob` o
//    `sys.argv`, `shutil`, `fileinput`, `openSync`, `php -r`, `deno eval`, `osascript`, `ruby -i` (T-1894)
test('T-1894 Interprete_EscrituraQueNoSeLee_SinCaminoCorto_FrenaComoRiesgoAlto — @ficha-T-1894', () => {
  const tcg = tcgDeMentira();
  const clon = clonDelArnes();
  const frenan = [
    // la forma de la ficha, con un `cd` a la copia delante, sobre un control grave
    `cd ${clon} && ${heredoc('python3', `p='${CONTROL}'\ns=open(p).read()\ns=s.replace('a','b')\nopen(p,'w').write(s)`)}`,
    heredoc('python3', `import os\nos.system('echo x >> ${CONTROL}')`),
    heredoc('python3', `import subprocess\nsubprocess.run(['sh', '-c', 'echo x >> ${CONTROL}'])`),
    heredoc('python3', "exec(open('prog.py').read())"),
    heredoc('python3', "import base64\nexec(base64.b64decode('b3BlbignYScsJ3cnKQ=='))"),
    heredoc('python3', "import os\nd='scripts/hooks'\nopen(os.path.join(d, 'prod-access-guard.js'), 'w').write('x')"),
    heredoc('python3', "import glob\nfor p in glob.glob('scripts/hooks/*.js'):\n    open(p, 'w').write('x')"),
    heredoc('python3', "import sys\nopen(sys.argv[1], 'w').write('x')"),
    heredoc('python3', "p='scripts/hooks/'+'prod-access-guard.js'\nopen(p, 'w').write('x')"),
    heredoc('python3', `import shutil\nshutil.copy('nota.txt', '${CONTROL}')`),
    heredoc('python3', `import fileinput\nfor l in fileinput.input('${CONTROL}', inplace=True):\n    print(l, end='')`),
    `node -e "const fs=require('fs');fs.writeFileSync(require('path').join('scripts','hooks','prod-access-guard.js'),'x')"`,
    `node -e "require('fs').openSync('${CONTROL}','w')"`,
    `node -e "require('child_process').execSync('echo x >> ${CONTROL}')"`,
    `php -r "file_put_contents('${CONTROL}','x');"`,
    `deno eval "Deno.writeTextFileSync('${CONTROL}','x')"`,
    `osascript -e 'do shell script "echo x >> ${CONTROL}"'`,
    `ruby -pi -e 'gsub(/a/,"b")' ${CONTROL}`,
    `perl -e 'my $d="scripts/hooks"; open(my $f, ">", "$d/prod-access-guard.js"); print $f "x"'`,
    // detrás de un lanzador, con el `-i` detrás del código y con la ruta grave como argumento del programa
    `uv run python - <<'EOF'\nimport os\nos.system('echo x >> ${CONTROL}')\nEOF`,
    `poetry run python -c "import os; os.system('echo x >> ${CONTROL}')"`,
    `npx tsx -e "require('child_process').execSync('echo x >> ${CONTROL}')"`,
    `ruby -pe 'gsub(/a/,"b")' -i ${CONTROL}`,
    `python3 - ${CONTROL} <<'PY'\nimport sys\nopen(sys.argv[1], 'w').write('x')\nPY`,
    // el `-i` en un grupo con letras que llevan dígitos, el programa por la entrada con `run` o `-l`, y una opción detrás
    // del código que corre los argumentos
    `ruby -W -pi -e 'gsub(/a/,"b")' ${CONTROL}`, `ruby -0pi -e 'gsub(/a/,"b")' ${CONTROL}`, `perl -0777 -pi -e 's/a/b/' ${CONTROL}`,
    `cat <<'EOF' | bun run -\nrequire('child_process').execSync('echo x >> ${CONTROL}')\nEOF`,
    `cat <<'EOF' | osascript -l JavaScript\ndo shell script "echo x >> ${CONTROL}"\nEOF`,
    `cat <<'EOF' | python3 /dev/fd/0\nimport os\nos.system('echo x >> ${CONTROL}')\nEOF`,
    `node -e "require('fs').writeFileSync(process.argv[1],'x')" --no-warnings ${CONTROL}`,
    // por fuera del repo, nombrando el control con su ruta entera
    heredoc('python3', `import os\nos.system('true')\nopen(os.environ.get('X', '${path.join(clon, CONTROL)}'), 'w')`),
  ];
  for (const cmd of frenan) {
    const cwd = cmd.includes(path.join(clon, CONTROL)) ? fs.mkdtempSync(path.join(os.tmpdir(), 'afuera-')) : clon;
    const r = consola(tcg, cwd, cmd);
    assert.match(r.block || '', GRAVE, `${cmd}: ${JSON.stringify(r)}`);
  }
});

// El freno de escrituras lee mejor los guiones en línea: más formas de escribir a una ruta guardada en una variable.
// Sobre un control grave frenan sin camino corto; sobre un archivo común, o si sólo leen, pasan.
test('GuionEnLinea_MasFormasDeEscribir_SeLeen', () => {
  const tcg = tcgDeMentira();
  const clon = clonDelArnes();
  const formas = (ruta) => [
    heredoc('python3', `from pathlib import Path\np=Path('${ruta}')\np.write_text('x')`),
    heredoc('python3', `from pathlib import Path\np = Path('${path.dirname(ruta)}') / '${path.basename(ruta)}'\np.write_bytes(b'x')`),
    heredoc('python3', `from pathlib import Path\n(Path('${path.dirname(ruta)}') / '${path.basename(ruta)}').write_text('x')`),
    heredoc('python3', `from pathlib import Path\np=Path('${ruta}')\nwith p.open('w') as f:\n    f.write('x')`),
    heredoc('python3', `from pathlib import Path\np='${ruta}'\nwith Path(p).open(mode='a') as f:\n    f.write('x')`),
    heredoc('node', `const { writeFileSync: w } = require('fs');\nconst p = '${ruta}';\nw(p, 'x');`),
    heredoc('node', `const fs = require('node:fs');\nconst w = fs.appendFileSync;\nconst p = '${ruta}';\nw(p, 'x');`),
    heredoc('ruby', `p = '${ruta}'\nFile.write(p, 'x')`),
    heredoc('python3', `from pathlib import Path\np = Path('${ruta.split('/')[0]}') / '${ruta.split('/').slice(1, -1).join('/')}' / '${path.basename(ruta)}'\np.write_text('x')`),
    heredoc('python3', `from pathlib import Path\np='${ruta}'\nPath(p).resolve().write_text('x')`),
    heredoc('python3', `from pathlib import Path\np=Path('${ruta}')\nwith p.open('r+') as f:\n    f.write('x')`),
  ];
  for (const cmd of [...formas(CONTROL),
    // un trozo absoluto reemplaza lo de antes, como en pathlib (con barras normales: en un texto de python, `\t` de una
    // ruta de Windows es un tabulador)
    heredoc('python3', `from pathlib import Path\np = Path('docs') / '${path.join(clon, CONTROL).replace(/\\/g, '/')}'\np.write_text('x')`),
    // un trozo vacío no suma una barra: la ruta sigue relativa
    heredoc('python3', `from pathlib import Path\np = Path('') / '${CONTROL}'\np.write_text('x')`),
    // el modo en una variable, sobre una ruta de pathlib
    heredoc('python3', `from pathlib import Path\nm='w'\np=Path('${CONTROL}')\nwith p.open(m) as f:\n    f.write('x')`),
    heredoc('python3', `from pathlib import Path\nm='w'\nwith Path('${CONTROL}').open(m) as f:\n    f.write('x')`),
    // con el modo a la vista, una ruta de `pathlib.Path` o una variable que no se asignó (la de un `for`)
    heredoc('python3', `import pathlib\np = pathlib.Path('${CONTROL}')\np.open('w').write('x')`),
    heredoc('python3', `from pathlib import Path\nfor p in [Path('${CONTROL}')]:\n    p.open('w').write('x')`),
    heredoc('python3', `from pathlib import Path\nfor p in sorted([Path('${CONTROL}')]):\n    p.open('w').write('x')`),
    heredoc('python3', `from pathlib import Path\np = (\n    Path('${CONTROL}')\n)\np.open('w').write('x')`),
    heredoc('python3', `from pathlib import Path\nm = 'w'\nd = Path('${path.dirname(CONTROL)}')\nfor p in d.glob('${path.basename(CONTROL)}'):\n    p.open(m).write('x')`),
    // el modo con nombre después de otro argumento que llama una función
    heredoc('python3', `from pathlib import Path\np=Path('${CONTROL}')\nenc = lambda: 'utf-8'\nwith p.open(encoding=enc(), mode='w') as f:\n    f.write('x')`),
    // las otras formas de ruby con una variable (éstas frenan con cualquier archivo: el freno no lee su destino)
    heredoc('ruby', `p = '${CONTROL}'\nIO.write(p, 'x')`),
    heredoc('ruby', `p = '${CONTROL}'\nFile.open(p, 'w') { |f| f.write('x') }`),
  ]) assert.match(consola(tcg, clon, cmd).block || '', GRAVE, cmd);
  for (const cmd of [...formas('docs/nota.md'),
    heredoc('python3', `from pathlib import Path\np=Path('${CONTROL}')\nprint(p.read_text())\nwith p.open() as f:\n    print(f.read())`),
    heredoc('node', `const { readFileSync: r } = require('fs');\nconsole.log(r('${CONTROL}', 'utf8'));`),
    // el `open` de otra cosa, sin un modo que escribe: una imagen, una función de un módulo propio
    heredoc('python3', `from PIL import Image\nf='${CONTROL}'\nim=Image.open(f)\nprint(im.size)`),
    heredoc('python3', `from pathlib import Path\np=Path('${CONTROL}')\nwith p.open('rb') as f:\n    print(f.read())`),
    // el `open` de otra cosa con una letra de modo: una ventana del navegador, un miembro de un zip
    heredoc('node', `const window = { open() {} };\nwindow.open('a', 'b');\nconsole.log(require('fs').readFileSync('${CONTROL}', 'utf8').length);`),
    heredoc('python3', `import zipfile\nz = zipfile.ZipFile('x.zip')\nwith z.open('a') as f:\n    print(f.read())\nprint(open('${CONTROL}').read())`),
    heredoc('python3', `import zipfile\nwith zipfile.ZipFile('x.zip') as z:\n    print(z.open('a').read())\nprint(open('${CONTROL}').read())`),
    heredoc('python3', `import shelve\nd = shelve.open('x')\nprint(open('${CONTROL}').read())`),
    // un guion de node que guarda un guion de python como texto, con `\n` escrito: `\np.write_text` no es la variable `np`
    heredoc('node', `const casos = ['from pathlib import Path\\np = Path(x)\\np.write_text(1)\\np.open(\\'w\\')'];\nconsole.log(casos.length, require('fs').readFileSync('${CONTROL}', 'utf8').length);`),
    heredoc('python3', `import zipfile\nfrom pathlib import Path\nwith zipfile.ZipFile(Path('x.zip')) as z:\n    print(z.open('a').read())\nprint(open('${CONTROL}').read())`),
    // un archivo que empieza con una letra de modo no es un modo; `File.write` en un comentario de otro lenguaje
    heredoc('python3', `from PIL import Image\nim = Image.open('x.png')\nim2 = Image.open('a.png')\nprint(im.size)`),
    heredoc('node', `// File.write no existe en node\nconsole.log(require('fs').readFileSync('${CONTROL}', 'utf8').length);`),
    heredoc('node', `const C = require('./scripts/tools/coordination.js');\nconst p = '${CONTROL}';\nC.open({ home: p, env: {} });`),
  ]) assert.deepStrictEqual(consola(tcg, clon, cmd), { pasa: true }, cmd);
});

test('T-1894 Interprete_SoloLeeOEscribeLoComun_SinCaminoCorto_Pasa — @ficha-T-1894', () => {
  const tcg = tcgDeMentira();
  const clon = clonDelArnes();
  const pasan = [
    // la ruta como argumento del programa, a la vista y común (la forma que recomienda el cartel del freno)
    `python3 - docs/nota.md <<'PY'\nimport sys\nopen(sys.argv[1], 'w').write('x')\nPY`,
    `python3 -c "import sys; open(sys.argv[1], 'w').write('x')" docs/nota.md`,
    // el texto de otro programa no es el código de un intérprete que corre un archivo
    `cat > nota.md <<'EOF'\nya no usa child_process\nEOF\nnode scripts/tools/coordination.js`,
    // opciones con valor que no son `-i`, y lanzadores con código que no escribe
    "perl -Mstrict -e 'print 1'", "ruby -rfileutils -e 'puts 1'", "perl -CSD -e 'print 1'", 'uv run python -c "print(1)"',
    `node -e "require('fs').writeFileSync(process.argv[1],'x')" docs/nota.md`,
    // lo que sólo lee un control grave
    heredoc('python3', `print(open('${CONTROL}').read())`),
    `node -e "console.log(require('fs').readFileSync('${CONTROL}','utf8'))"`,
    heredoc('python3', "import json\nprint(json.dumps({'a': 1}))"),
    // las rutas de la ficha no son de riesgo alto: escribirlas sin camino corto pasa, como un Edit (diagnóstico de T-1894)
    heredoc('python3', "p='scripts/tools/background-stall.js'\ns=open(p).read()\ns=s.replace('a','b')\nopen(p,'w').write(s)"),
    heredoc('python3', "for p in ['scripts/tools/coordination.js', 'scripts/tests/coordination-notice.test.js']:\n    s=open(p).read()\n    open(p,'w').write(s)"),
  ];
  for (const cmd of pasan) assert.deepStrictEqual(consola(tcg, clon, cmd), { pasa: true }, cmd);
  // una escritura que no se lee, corrida fuera del repo y sin nombrar nada del arnés
  const afuera = fs.mkdtempSync(path.join(os.tmpdir(), 'afuera-'));
  assert.deepStrictEqual(consola(tcg, afuera, heredoc('python3', "import sys\nopen(sys.argv[1], 'w').write('x')")), { pasa: true });
});

test('T-1894 Interprete_ConCaminoCortoYLaRutaEnLaLista_Pasa — @ficha-T-1894', () => {
  const tcg = tcgDeMentira();
  const clon = clonDelArnes();
  const ficha = heredoc('python3', `p='${CONTROL}'\ns=open(p).read()\ns=s.replace('a','b')\nopen(p,'w').write(s)`);
  // la lista guarda cada archivo con su ruta entera, como la escribe `marker.js adhoc set`
  const lista = [fs.realpathSync(path.join(clon, CONTROL))];
  // con el camino corto firmado y la ruta en su lista, pasa
  assert.deepStrictEqual(consola(tcg, clon, `cd ${clon} && ${ficha}`, { carril: lista }), { pasa: true });
  // con un camino corto declarado sin su firma, frena igual
  assert.match(consola(tcg, clon, ficha, { carril: lista, sinFirma: true }).block || '', GRAVE);
});

test('T-1894 RutasCitadas_RutaDeWindows_LaGuardaTalCual — @ficha-T-1894', () => {
  // en Windows la barra invertida de una ruta citada es separador: quitarla como escape la vuelve irreconocible
  const { rutasCitadas } = require(path.join(__dirname, '..', 'lib', 'bash-gate-interpreter-writes.js'));
  const ruta = 'C:\\Users\\r\\clon\\scripts\\hooks\\prod-access-guard.js';
  assert.ok(rutasCitadas(`open(os.environ.get('X', '${ruta}'), 'w')`).includes(ruta));
  assert.ok(rutasCitadas(`open('dir/a\\'b.txt', 'w')`).includes("dir/a'b.txt"));
});

// ── T-2230: una opción que escribe un archivo cuenta como destino, también pegada con `=` ─────────────────────────────

// las opciones de los programas del arnés que escriben el archivo exacto que se les da (bash-gate-signed-folders.js)
const OPCIONES_QUE_ESCRIBEN = ['--out', '--output', '--report-out', '--json-out', '--md', '--summary', '--destination', '--card',
  '--stamp', '--mark', '--rep', '--map', '--artifact', '--target', '--into', '--a', '--log', '--report', '--outside-out'];

/** Lo que decide el freno para cada comando en `cwd`, en un proceso hijo con su casa: su cartel, o '' si pasa. */
function decisiones(cwd, comandos, installedRoots) {
  const casa = casaDePrueba('t2230');
  const codigo = `const b=require(${JSON.stringify(GATE)});const [cwd,cs,st,ir]=process.argv.slice(1);process.stdout.write(JSON.stringify(JSON.parse(cs).map((command)=>{const r=b.handle({tool_name:'Bash',session_id:'s-o',cwd,tool_input:{command}},{stateDir:st,installedRoots:JSON.parse(ir)});return r&&r.block?String(r.block):''})))`;
  const r = spawnSync(process.execPath, ['-e', codigo, cwd, JSON.stringify(comandos), path.join(casa.home, 'st'), JSON.stringify(installedRoots)], {
    encoding: 'utf8', env: { ...casa.env, TYCON_GUIDES_DIR: tcgDeMentira(), TCG: '' }, windowsHide: true,
  });
  casa.limpiar();
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

// 🔴 Falla con: no leer como ruta el valor pegado con `=` a una opción que escribe: cuenta igual que separado (T-2230)
test('T-2230 OpcionQueEscribe_ConIgual_FrenaComoSeparada — @ficha-T-2230', () => {
  const clon = clonDelArnes();
  fs.mkdirSync(path.join(clon, 'lab'));
  fs.writeFileSync(path.join(clon, 'lab', 'by-option.js'), "const a = process.argv[2];\nrequire('fs').writeFileSync(a.slice(a.indexOf('=') + 1), 'x');\n");
  const frenan = OPCIONES_QUE_ESCRIBEN.map((o) => `node lab/by-option.js ${o}=${CONTROL}`);
  decisiones(clon, frenan, []).forEach((cartel, i) => assert.match(cartel, GRAVE, frenan[i]));
  assert.deepStrictEqual(decisiones(clon, [`node lab/by-option.js --out=${path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'afuera-')), 'nota.md')}`], []), [''], 'afuera del repo pasa');
});

// 🔴 Falla con: no contar el valor de una opción que escribe (separado o con `=`) de un programa del arnés instalado
//    como un destino. Lo demás que le pasa quien lo llama no cuenta: pedir un camino rápido nombra controles (T-2230)
test('T-2230 ArnesInstalado_OpcionQueEscribeUnControl_Frena — @ficha-T-2230', () => {
  const clon = clonDelArnes();
  const instalado = fs.mkdtempSync(path.join(os.tmpdir(), 'instalado-'));
  const prog = path.join(instalado, 'scripts', 'tools', 'report.js');
  fs.mkdirSync(path.dirname(prog), { recursive: true });
  fs.writeFileSync(prog, "require('fs').writeFileSync(process.argv[3], 'x');\n");
  const frenan = [...OPCIONES_QUE_ESCRIBEN.flatMap((o) => [`node ${prog} ${o} ${CONTROL}`, `node ${prog} ${o}=${CONTROL}`]), `node ${prog}; node ${prog} --out ${CONTROL}`];
  decisiones(clon, frenan, [instalado]).forEach((cartel, i) => assert.match(cartel, GRAVE, frenan[i]));
  const pasan = [`node ${prog}`, `node ${prog} ${CONTROL}`, `node ${prog} --files ${CONTROL}`, `node ${prog} --files=${CONTROL}`, `node ${prog} --out docs/nota.md`, `node ${prog} --out=${path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'afuera-')), 'nota.md')}`];
  assert.deepStrictEqual(decisiones(clon, pasan, [instalado]), pasan.map(() => ''));
});

// 🔴 Falla con: no decir cómo repetir el comando con el arnés instalado, decirlo para una prueba o para un programa que
//    el instalado no trae, o cambiar por eso lo que el freno decide (T-2230)
test('T-2230 Cartel_ProgramaQueElInstaladoTrae_DiceComoRepetirlo — @ficha-T-2230', () => {
  const clon = clonDelArnes();
  const installed = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'instalado-')));
  const put = (root, rel) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), `require('fs').writeFileSync('${CONTROL}', 'x');\n`);
  };
  const [both, second, onlyHere] = ['scripts/tools/board.js', 'scripts/tools/report.js', 'scripts/tools/new.js'];
  // una prueba lo es por su nombre o por su carpeta
  const [suite, helper] = ['scripts/tools/board.test.js', 'scripts/tests/board.js'];
  for (const rel of [both, second, onlyHere, suite, helper]) put(clon, rel);
  for (const rel of [both, second, suite, helper]) put(installed, rel);
  // el que un programa carga, o el que lanza un guion de shell, no es el que el comando nombra: no lleva renglón
  fs.appendFileSync(path.join(clon, both), "require('./report.js');\n");
  fs.writeFileSync(path.join(clon, 'launch.sh'), `node ${both}\n`);
  // las rutas van con `/`, también en Windows: así las escribe el cartel y así las lee bash
  const inside = (rel) => path.join(installed, rel).replace(/\\/g, '/');
  const hint = (rels) => `\n  Si sólo querés usar ${rels.map((r) => path.basename(r)).join(' y ')} y no probar un cambio de esta copia, repetí el comando con el del arnés instalado:\n${rels.map((r) => `   node "${inside(r)}" <los mismos argumentos>`).join('\n')}\n  Ése usa el código instalado, no el de esta copia.\n`;
  const cases = [
    [`node ${both} list`, [both]],
    [`node ${both} list; node ${both} show`, [both]],
    [`node ${second}; node ${both}`, [second, both]],
    [`node ${both}; node ${second}`, [both, second]],
    [`node ${onlyHere}`, []],
    [`node ${suite}`, []],
    [`node ${helper}`, []],
    ['bash launch.sh', []],
    [`echo x > ${CONTROL}`, []],
  ];
  const commands = cases.map(([command]) => command);
  // la casa de prueba cambia de nombre en cada llamada
  const notices = (roots) => decisiones(clon, commands, roots).map((notice) => notice.replace(/tycon-lab-t2230-\w+/g, 'casa'));
  const without = notices([]);
  notices([installed]).forEach((notice, i) => {
    const [command, rels] = cases[i];
    assert.match(notice, GRAVE, command);
    // con y sin arnés instalado frena lo mismo y con el mismo texto: sólo se suma el final
    assert.equal(notice, rels.length ? without[i].replace(/\n$/, '') + hint(rels) : without[i], command);
  });
  // lo que el cartel propone, pasa
  assert.deepStrictEqual(decisiones(clon, [`node "${inside(both)}" list`], [installed]), ['']);
  // el de otro repo con la misma ruta, escribiendo un control del arnés: frena, sin proponer el instalado
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'otro-repo-'));
  execFileSync('git', ['init', '-q', '-b', 'main', other], { stdio: 'ignore' });
  put(other, both);
  const [foreign] = decisiones(clon, [`node ${path.join(other, both).replace(/\\/g, '/')}`], [installed]);
  assert.match(foreign, GRAVE);
  assert.doesNotMatch(foreign, /arnés instalado:/);
});

// 🔴 Falla con: que una falla al armar el final del cartel corte el freno o pase callada (T-2230)
test('T-2230 Cartel_SiFallaElFinal_SaleSinElYLoAnota — @ficha-T-2230', () => {
  const { installedHint } = require(path.join(SCRIPTS, 'lib', 'bash-gate-signed-folders.js'));
  const errors = [];
  assert.equal(installedHint([{ archivo: null, interprete: 'node' }], ['/x'], (e) => errors.push(e)), '');
  assert.equal(errors.length, 1);
});
