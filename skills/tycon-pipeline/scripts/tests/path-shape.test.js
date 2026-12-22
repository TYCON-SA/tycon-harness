#!/usr/bin/env node
/**
 * path-shape.test.js — una ruta de Windows llega escrita de tres formas, y los portones tienen que leer las tres.
 *
 * Los portones que deciden por la ruta de un
 * archivo dan el veredicto de siempre con `C:\a\b` y con `C:/a/b`, y con la forma de Git Bash,
 * `/c/a/b`, cuatro dejarían pasar lo que tienen que frenar: el portón de carril, el de frontmatter y el de story a mano en `hook-pre-edit.js`, y
 * el portón de la terminal (`on-bash-write-gate.js`). Para Node en Windows `/c/a/b` es `C:\c\a\b`: una carpeta que no
 * existe, fuera de cualquier repo — y un portón que no encuentra el repo deja pasar.
 *
 * La solución es UNA función (`lib/path-shape.js`) por la que pasa la ruta antes de que la mire cualquier portón: en el
 * despachador de Edit|Write y en el portón de la terminal. Acá se prueba con la plataforma inyectada (no se toca
 * `process.platform`); que los portones frenan de verdad con las tres formas lo mide el banco del arnés en Windows
 * (`46-path-shapes.json`).
 *
 * 🔴 REGLA DE ADMISIÓN: cada caso trae escrita la mutación que lo pone en rojo.
 */
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('path');

const { nativePath, nativeEvent } = require(path.join(__dirname, '..', 'lib', 'path-shape.js'));
const gate = require(path.join(__dirname, '..', 'on-bash-write-gate.js'));
const dispatch = require(path.join(__dirname, '..', 'dispatch.js'));

const { slashPath, nativeRecord } = require(path.join(__dirname, '..', 'lib', 'path-shape.js'));

const NATIVE = 'C:\\lab\\fixture\\src\\Foo.cs';

// Mutación: que `slashPath` sólo cambie las barras (la forma de Git Bash sale sin su unidad).
test('slashPath: la ruta nativa escrita con barras comunes, para mirarla con una expresión o mostrarla @story-10.25 @ac-27', () => {
  for (const p of [NATIVE, 'C:/lab/fixture/src/Foo.cs', '/c/lab/fixture/src/Foo.cs']) assert.strictEqual(slashPath(p, 'win32'), 'C:/lab/fixture/src/Foo.cs', p);
  assert.strictEqual(slashPath('src\\a\\b.js', 'win32'), 'src/a/b.js', 'una relativa');
  // fuera de Windows la barra invertida se cambia igual (una ruta de Windows guardada en un registro), y /c/lab no se toca
  assert.strictEqual(slashPath('src\\a\\b.js', 'linux'), 'src/a/b.js');
  assert.strictEqual(slashPath('/c/lab/x', 'darwin'), '/c/lab/x');
  for (const v of ['', null, undefined]) assert.strictEqual(slashPath(v, 'win32'), '', 'sin ruta, un texto vacío');
});

// 🔴 Falla con: que `driveSlashPath` cambie las barras de cualquier ruta (una de Mac con `\` en el nombre, o la de Git Bash
// sin unidad `\tmp`, dejarían de ser las que llegaron), o que no cambie todas las de una con unidad.
test('driveSlashPath: una carpeta con unidad se escribe con «/», y otra queda como está', () => {
  const { driveSlashPath } = require(path.join(__dirname, '..', 'lib', 'path-shape.js'));
  const R = require(path.join(__dirname, '..', 'lib', 'path-resolver.js'));
  for (const f of [driveSlashPath, R.driveSlashPath]) {
    assert.strictEqual(f('C:\\lab\\mi repo\\x'), 'C:/lab/mi repo/x');
    assert.strictEqual(f('d:\\'), 'd:/');
    assert.strictEqual(f('C:/lab/x'), 'C:/lab/x', 'ya con barras comunes');
    assert.strictEqual(f('/Users/x/a\\b'), '/Users/x/a\\b', 'una de Mac queda como está');
    assert.strictEqual(f('\\tmp'), '\\tmp', 'la de Git Bash sin unidad queda como está');
    assert.strictEqual(f('src\\a.js'), 'src\\a.js', 'una relativa queda como está');
    for (const v of ['', null, undefined]) assert.strictEqual(f(v), v);
  }
});

// Mutación: sacar una clave de la lista, o volver nativa una relativa (le cambia las barras y deja de ser la que se guardó).
test('nativeRecord: las rutas absolutas de un registro guardado, en una copia @story-10.25 @ac-27', () => {
  const R = '/c/lab/repo';
  const N = 'C:\\lab\\repo';
  const saved = {
    repoPath: R, storyPath: `${R}/specs/story-1.md`, runDir: `${R}/.advisors/x`, repo: 'frontend', cwd: R,
    allowedFiles: [`${R}/a.js`, 'src/b.js'], files: [`${R}/a.js`], rutas: [`${R}/a.js`], filesTouched: [`${R}/a.js`],
    fileEvents: [{ path: `${R}/a.js`, at: 1 }], prepareCommitHuellas: [{ repo: R, huella: 'h' }], bases: { [R]: 'abc' },
    mockup: { file: `${R}/m.png` }, capture: { file: `${R}/c.png` }, riesgoAlto: { archivo: `${R}/r.js` }, note: 'texto con /c/lab', branch: '/c/rama',
  };
  const copy = JSON.parse(JSON.stringify(saved));
  assert.deepStrictEqual(nativeRecord(saved, 'win32'), {
    repoPath: N, storyPath: `${N}\\specs\\story-1.md`, runDir: `${N}\\.advisors\\x`, repo: 'frontend', cwd: N,
    allowedFiles: [`${N}\\a.js`, 'src/b.js'], files: [`${N}\\a.js`], rutas: [`${N}\\a.js`], filesTouched: [`${N}\\a.js`],
    fileEvents: [{ path: `${N}\\a.js`, at: 1 }], prepareCommitHuellas: [{ repo: N, huella: 'h' }], bases: { [N]: 'abc' },
    mockup: { file: `${N}\\m.png` }, capture: { file: `${N}\\c.png` }, riesgoAlto: { archivo: `${N}\\r.js` }, note: 'texto con /c/lab', branch: '/c/rama',
  });
  assert.deepStrictEqual(saved, copy, 'lo que llegó no se modifica');
  assert.strictEqual(nativeRecord(saved, 'linux'), saved, 'fuera de Windows es el mismo objeto');
  for (const v of [null, undefined, 'texto', 3, [], {}]) assert.deepStrictEqual(nativeRecord(v, 'win32'), v);
});

// Mutación: devolver `p` sin tocar en Windows.
test('nativePath: las tres formas de Windows dan la misma ruta', () => {
  assert.strictEqual(nativePath('C:\\lab\\fixture\\src\\Foo.cs', 'win32'), NATIVE);
  assert.strictEqual(nativePath('C:/lab/fixture/src/Foo.cs', 'win32'), NATIVE);
  assert.strictEqual(nativePath('/c/lab/fixture/src/Foo.cs', 'win32'), NATIVE, 'la de Git Bash');
  assert.strictEqual(nativePath('/C/lab/fixture/src/Foo.cs', 'win32'), NATIVE, 'con la letra en mayúscula');
  assert.strictEqual(nativePath('/cygdrive/c/lab/fixture/src/Foo.cs', 'win32'), NATIVE, 'la de Cygwin');
  assert.strictEqual(nativePath('C:\\lab\\fixture/src/Foo.cs', 'win32'), NATIVE, 'mezclada');
  assert.strictEqual(nativePath('/d', 'win32'), 'D:\\', 'la raíz de una unidad');
  // la letra de la unidad, siempre en mayúscula: si no, `c:/a/b` y `/c/a/b` darían dos textos para el mismo archivo
  assert.strictEqual(nativePath('c:/lab/fixture/src/Foo.cs', 'win32'), NATIVE);
  assert.strictEqual(nativePath('c:\\lab\\fixture\\src\\Foo.cs', 'win32'), NATIVE);
  assert.strictEqual(nativePath('c:', 'win32'), 'C:.', 'la letra sola (para Windows, «la carpeta actual de esa unidad»), también');
});

// 🔴 Falla con (A212): las otras formas con que Git Bash escribe en la misma unidad leídas como otra carpeta — medido en
// Windows: todas escriben en `C:\Windows\Temp`. Con cualquiera, el freno del estado no veía la escritura.
test('nativePath: las otras formas de Git Bash y de Windows para la misma unidad', () => {
  const W = 'C:\\Windows\\Temp\\a.txt';
  for (const p of ['/./c/Windows/Temp/a.txt', '///c/Windows/Temp/a.txt', '/c/../c/Windows/Temp/a.txt', '/tmp/../c/Windows/Temp/a.txt',
    '/proc/cygdrive/c/Windows/Temp/a.txt', '\\\\?\\C:\\Windows\\Temp\\a.txt', '//?/C:/Windows/Temp/a.txt', '\\\\.\\C:\\Windows\\Temp\\a.txt',
    '//localhost/c$/Windows/Temp/a.txt', '\\\\127.0.0.1\\c$\\Windows\\Temp\\a.txt', '//[::1]/c$/Windows/Temp/a.txt',
    '//localhost//c$/Windows/Temp/a.txt', '//localhost/./c$/Windows/Temp/a.txt', '//127.0.0.2/c$/Windows/Temp/a.txt',
    '\\??\\C:\\Windows\\Temp\\a.txt', '/proc/self/root/c/Windows/Temp/a.txt', '/proc/self/root/cygdrive/c/Windows/Temp/a.txt']) {
    assert.strictEqual(nativePath(p, 'win32'), W, p);
  }
  assert.strictEqual(nativePath('\\\\?\\UNC\\servidor\\compartida\\x.md', 'win32'), '\\\\servidor\\compartida\\x.md', 'el prefijo largo de una ruta de red');
  for (const p of ['//192.168.1.10/c$/Windows/Temp/a.txt', '//localhost./c$/Windows/Temp/a.txt', '//localhost/c$/Windows/Temp/\n/../a.txt']) {
    assert.strictEqual(nativePath(p, 'win32'), W, `el recurso c$ de cualquier nombre de equipo, y con saltos de línea: ${JSON.stringify(p)}`);
  }
  assert.strictEqual(nativePath('//servidor/compartida/c$/x.md', 'win32'), '\\\\servidor\\compartida\\c$\\x.md', 'una carpeta «c$» dentro de un recurso común no es la unidad');
  // muchos prefijos repetidos: lineal (antes, cada vuelta renormalizaba todo el texto)
  const largo = '/proc/self/root'.repeat(40000) + '/c/Windows/Temp/a.txt';
  const t0 = process.hrtime.bigint();
  assert.strictEqual(nativePath(largo, 'win32'), W);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(ms < 2000, `tardó ${ms} ms`);
});

// 🔴 Falla con (A212): una relativa que sube más allá de la unidad, o una letra suelta desde la raíz de Git Bash, resuelta
// como la resuelve Node (`C:\c\…`) y no como bash (medido: las dos escriben en `C:\Windows\Temp`)
test('resolveTarget: las relativas en Windows, como las resuelve Git Bash', () => {
  assert.strictEqual(gate.resolveTarget('../../../../../c/Windows/Temp/a.txt', 'C:\\lab', 'win32'), 'C:\\Windows\\Temp\\a.txt', 'subir más allá de la unidad');
  assert.strictEqual(gate.resolveTarget('c/Windows/Temp/a.txt', '\\', 'win32'), 'C:\\Windows\\Temp\\a.txt', 'desde la raíz de Git Bash (`cd /`), la letra es la unidad');
  assert.strictEqual(gate.resolveTarget('../c/Windows/Temp/a.txt', '\\tmp', 'win32'), 'C:\\Windows\\Temp\\a.txt', 'desde una carpeta de Git Bash sin unidad (`cd /tmp`)');
  assert.strictEqual(gate.resolveTarget('../proc/self/root/cygdrive/c/Windows/Temp/a.txt', '\\tmp', 'win32'), 'C:\\Windows\\Temp\\a.txt', 'y subiendo a otra forma de la unidad');
  assert.strictEqual(gate.resolveTarget('../..', 'C:\\lab', 'win32'), '\\', 'un `cd` que sube más allá de la unidad queda en la raíz de Git Bash');
  assert.strictEqual(gate.resolveTarget('c/Windows/Temp/a.txt', gate.resolveTarget('../..', 'C:\\lab', 'win32'), 'win32'), 'C:\\Windows\\Temp\\a.txt', 'y desde ahí la letra es la unidad');
  assert.strictEqual(gate.resolveTarget('..\\..\\..\\Windows\\Temp\\a.txt', 'C:\\lab', 'win32'), 'C:\\Windows\\Temp\\a.txt', 'con contrabarras sube como Windows y no sale de la unidad');
  assert.strictEqual(gate.resolveTarget('../../c/Windows/Temp/a\\.txt', 'C:\\lab', 'win32'), 'C:\\Windows\\Temp\\a\\.txt', 'una contrabarra que puede ser un escape no cambia cómo sube');
  assert.strictEqual(gate.resolveTarget('.tycon/state\\f.json', 'C:\\Users\\me', 'win32'), 'C:\\Users\\me\\.tycon\\state\\f.json', 'mezclada, sin subir');
  assert.strictEqual(gate.resolveTarget('s/repo/a.md', 'C:\\', 'win32'), 'C:\\s\\repo\\a.md', 'parado en `C:\\` (= /c), una carpeta de una letra no es otra unidad');
  assert.strictEqual(gate.resolveTarget('../x/a.txt', 'C:\\lab\\fixture', 'win32'), 'C:\\lab\\x\\a.txt', 'una relativa común, igual que antes');
});

// Mutación: tratar como «/c/…» cualquier ruta que empiece con barra.
test('nativePath: lo que no es una ruta con unidad no se inventa', () => {
  assert.strictEqual(nativePath('src\\Foo.cs', 'win32'), 'src\\Foo.cs', 'una relativa sigue relativa');
  assert.strictEqual(nativePath('src/Foo.cs', 'win32'), 'src\\Foo.cs');
  assert.strictEqual(nativePath('\\\\servidor\\compartida\\x.md', 'win32'), '\\\\servidor\\compartida\\x.md', 'una ruta de red no es una unidad');
  assert.strictEqual(nativePath('//servidor/compartida/x.md', 'win32'), '\\\\servidor\\compartida\\x.md');
  assert.strictEqual(nativePath('/dev/null', 'win32'), '\\dev\\null', '«dev» no es una letra de unidad');
  for (const v of ['', null, undefined, 7]) assert.strictEqual(nativePath(v, 'win32'), v, 'lo que no es un texto con algo vuelve igual');
});

// Mutación: sacar el `if (platform !== 'win32') return p`.
test('nativePath: fuera de Windows no toca nada', () => {
  for (const platform of ['linux', 'darwin']) {
    for (const p of ['/c/lab/fixture/src/Foo.cs', 'C:\\lab\\x', '/a/b', 'src/Foo.cs', '/tmp/x y/z.md']) {
      assert.strictEqual(nativePath(p, platform), p, `${platform}: ${p}`);
    }
  }
  assert.strictEqual(nativePath('/c/lab/x'), process.platform === 'win32' ? 'C:\\lab\\x' : '/c/lab/x', 'sin plataforma, la de la máquina');
});

// Mutación: normalizar sólo `file_path` y dejar `cwd`.
test('nativeEvent: la ruta del archivo y la carpeta de trabajo, sin tocar el resto ni el evento original', () => {
  const event = { session_id: 's', cwd: '/c/lab/fixture', tool_name: 'Write', tool_input: { file_path: '/c/lab/fixture/src/Foo.cs', content: 'ruta en el texto: /c/lab' } };
  const out = nativeEvent(event, 'win32');
  assert.strictEqual(out.cwd, 'C:\\lab\\fixture');
  assert.strictEqual(out.tool_input.file_path, NATIVE);
  assert.strictEqual(out.tool_input.content, 'ruta en el texto: /c/lab', 'el contenido no es una ruta: no se toca');
  assert.strictEqual(nativeEvent({ tool_name: 'NotebookEdit', tool_input: { notebook_path: '/c/lab/fixture/n.ipynb' } }, 'win32').tool_input.notebook_path,
    'C:\\lab\\fixture\\n.ipynb', 'la ruta de un cuaderno también es una ruta');
  assert.strictEqual(event.tool_input.file_path, '/c/lab/fixture/src/Foo.cs', 'el evento que llegó no se modifica');
  assert.strictEqual(nativeEvent(event, 'linux'), event, 'fuera de Windows es el mismo objeto');
  for (const v of [null, undefined, {}, { tool_input: null }, { tool_input: { command: 'ls' } }]) assert.deepStrictEqual(nativeEvent(v, 'win32'), v, 'un evento sin rutas vuelve igual');
});

// Mutación: sacar `nativeEvent` de `prepareEvents` en dispatch.js (los portones de Edit|Write vuelven a recibir /c/a/b).
test('el despachador de Edit|Write le entrega a cada portón la ruta ya nativa', () => {
  assert.strictEqual(typeof dispatch.prepareEvents, 'function', 'dispatch.js exporta prepareEvents');
  const events = dispatch.prepareEvents({ cwd: '/c/lab/fixture', tool_name: 'Edit', tool_input: { file_path: '/c/lab/fixture/specs/story-1.md', old_string: 'a', new_string: 'b' } }, 'win32');
  assert.strictEqual(events.length, 1);
  assert.strictEqual(events[0].tool_input.file_path, 'C:\\lab\\fixture\\specs\\story-1.md');
  assert.strictEqual(events[0].cwd, 'C:\\lab\\fixture');
  const same = { cwd: '/c/lab', tool_name: 'Edit', tool_input: { file_path: '/c/lab/a.md' } };
  assert.deepStrictEqual(dispatch.prepareEvents(same, 'linux'), [same], 'fuera de Windows, el evento tal cual');
  assert.deepStrictEqual(dispatch.prepareEvents(null, 'win32'), [null], 'sin evento no revienta');
});

// Mutación: resolver el destino con `path.resolve(cwd, t)` sin pasar por nativePath.
test('el portón de la terminal resuelve el destino de una escritura igual con las tres formas', () => {
  assert.strictEqual(typeof gate.resolveTarget, 'function', 'on-bash-write-gate.js exporta resolveTarget');
  const cwd = 'C:\\lab\\fixture';
  for (const t of ['C:\\lab\\fixture\\src\\Foo.cs', 'C:/lab/fixture/src/Foo.cs', '/c/lab/fixture/src/Foo.cs']) {
    assert.strictEqual(gate.resolveTarget(t, cwd, 'win32'), NATIVE, t);
  }
  assert.strictEqual(gate.resolveTarget('src/Foo.cs', cwd, 'win32'), NATIVE, 'una relativa, contra la carpeta de trabajo');
  assert.strictEqual(gate.resolveTarget('src/Foo.cs', '/c/lab/fixture', 'win32'), NATIVE, 'también si la carpeta de trabajo llegó en la forma de Git Bash');
  assert.strictEqual(gate.resolveTarget('src/Foo.cs', 'C:/lab/fixture', 'win32'), NATIVE);
  // fuera de Windows, lo de siempre
  assert.strictEqual(gate.resolveTarget('src/Foo.cs', '/lab/fixture', 'linux'), '/lab/fixture/src/Foo.cs');
  assert.strictEqual(gate.resolveTarget('/c/lab/x.cs', '/lab/fixture', 'darwin'), '/c/lab/x.cs', 'en Mac `/c/lab` es una carpeta, no una unidad');
});

// Mutación: volver a `m.filesTouched.includes(event.filePath)` (comparar las dos rutas como texto).
test('el aviso de colisión entre sesiones reconoce el mismo archivo aunque esté escrito de otra forma', () => {
  const collision = require(path.join(__dirname, '..', 'on-write-collision.js'));
  assert.strictEqual(typeof collision.samePath, 'function', 'on-write-collision.js exporta samePath');
  // en Windows la otra sesión puede anotar `C:\\lab\\fixture/src/Foo.cs` y el evento
  // llegar como `C:\\lab\\fixture\\src\\Foo.cs` — el mismo archivo, dos textos, y el aviso no sale
  assert.strictEqual(collision.samePath('C:\\lab\\fixture/src/Foo.cs', NATIVE, 'win32'), true);
  assert.strictEqual(collision.samePath('C:/lab/fixture/src/Foo.cs', NATIVE, 'win32'), true);
  assert.strictEqual(collision.samePath('/c/lab/fixture/src/Foo.cs', NATIVE, 'win32'), true);
  assert.strictEqual(collision.samePath('c:\\LAB\\fixture\\src\\foo.cs', NATIVE, 'win32'), true, 'en Windows las mayúsculas no distinguen un archivo de otro');
  assert.strictEqual(collision.samePath('C:\\lab\\fixture\\src\\Bar.cs', NATIVE, 'win32'), false, 'otro archivo no es el mismo');
  // fuera de Windows no hay formas que traducir: la comparación de rutas del arnés (path-resolver.js), que resuelve los `..`
  assert.strictEqual(collision.samePath('/lab/fixture/src/Foo.cs', '/lab/fixture/src/Foo.cs', 'linux'), true);
  assert.strictEqual(collision.samePath('/lab/fixture/src/foo.cs', '/lab/fixture/src/Foo.cs', 'linux'), false);
  assert.strictEqual(collision.samePath('/lab/fixture/src/../src/Foo.cs', '/lab/fixture/src/Foo.cs', 'darwin'), true, 'es el mismo archivo, escrito con un rodeo');
});

// Mutación: volver al `require('./lib/path-shape.js')` sin respaldo en on-bash-write-gate.js.
test('sin la lib de rutas el portón de la terminal sigue cargando (y resuelve como antes)', () => {
  const fs = require('fs');
  const os = require('os');
  const { spawnSync } = require('child_process');
  // una copia de los guiones SIN lib/path-shape.js (un skill instalado a medias), con el lector común de comandos al lado,
  // donde lo deja el instalador (sin él el freno frena todo: bash-write-gate-failures-logged.test.js, T3)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-path-shape-'));
  const gate = JSON.stringify(path.join(dir, 'skills', 'tycon-pipeline', 'scripts', 'on-bash-write-gate.js'));
  try {
    fs.cpSync(path.join(__dirname, '..'), path.join(dir, 'skills', 'tycon-pipeline', 'scripts'), { recursive: true, filter: (src) => !/[\\/]tests([\\/]|$)/.test(src) && path.basename(src) !== 'path-shape.js' });
    fs.cpSync(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib'), path.join(dir, 'scripts', 'lib'), { recursive: true });
    // la copia escribe sus fallas en la carpeta de estado de su casa: la de la prueba, nunca la de quien la corre
    const env = { ...process.env, HOME: dir, USERPROFILE: dir, TYCON_HOME: '' };
    const r = spawnSync(process.execPath, ['-e', `const g = require(${gate}); process.stdout.write(g.resolveTarget('src/a.cs', ${JSON.stringify(dir)}));`], { encoding: 'utf8', env });
    assert.strictEqual(r.status, 0, `el portón carga sin la lib: ${r.stderr}`);
    assert.strictEqual(r.stdout, path.resolve(dir, 'src/a.cs'));
    // y cada freno y biblioteca que toma la función de forma carga igual: uno que se cae al cargar no frena
    // 🔴 Falla con: pedirle la función a path-shape.js en lugar de a path-resolver.js, que tiene el respaldo
    const guiones = path.join(dir, 'skills', 'tycon-pipeline', 'scripts');
    const sinRespaldo = [guiones, path.join(guiones, 'lib')].flatMap((d) => fs.readdirSync(d).filter((f) => f.endsWith('.js'))
      .filter((f) => fs.readFileSync(path.join(d, f), 'utf8').split('\n').some((l) => /^(const|let|var)\b.*require\([^)]*path-shape\.js'\)/.test(l))));
    assert.deepStrictEqual(sinRespaldo, [], 'nadie pide path-shape.js sin respaldo');
    // un heredoc a un intérprete sigue contando como programa: lo que escribe es un destino
    const cmd = "python3 - <<'EOF'\nopen('src/a.cs','w').write('x')\nEOF";
    const h = spawnSync(process.execPath, ['-e', `const g = require(${gate}); process.stdout.write(JSON.stringify(g.extractWriteTargets(${JSON.stringify(cmd)})));`], { encoding: 'utf8', env });
    assert.strictEqual(h.status, 0, h.stderr);
    assert.deepStrictEqual(JSON.parse(h.stdout), ['src/a.cs']);
    // el delimitador es cualquier palabra que el shell acepta: con guion o con punto también es un programa, y el
    // destino que arma con una variable se lee igual
    // 🔴 Falla con: un delimitador sólo de letras, números y `_` en el respaldo (`<<'END-DOC'` deja de ser un programa)
    for (const cab of ["<<'END-DOC'", '<<END-DOC', "<<-'END.DOC'"]) {
      const delim = cab.replace(/^<<-?'?|'$/g, '');
      const c = `python3 - ${cab}\np = 'specs/story-x.md'\nopen(p, 'w').write('x')\n${delim}`;
      const r2 = spawnSync(process.execPath, ['-e', `const g = require(${gate}); process.stdout.write(JSON.stringify(g.destinosArmados(${JSON.stringify(c)})));`], { encoding: 'utf8', env });
      assert.strictEqual(r2.status, 0, r2.stderr);
      assert.deepStrictEqual(JSON.parse(r2.stdout).flatMap((a) => a.literales || []), ['specs/story-x.md'], cab);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// 🔴 Falla con (T-1167): leer `/tmp/a.js` como `\tmp\a.js` de la unidad actual, que no es lo que abre el bash de Git (la
// carpeta temporal de la persona; `/home` y `/usr`, en la instalación de Git), o armar `\\c\…` (una ruta de red) desde
// la raíz de Git Bash. Mutación: devolver sólo `[nativePath(escrita)]` en formasDelGuion.
test('formasDelGuion: los montajes de Git Bash, en el orden de la consola del comando', () => {
  const os = require('os');
  const fs = require('fs');
  const { formasDelGuion, montajeDeGitBash, usarConsola } = require(path.join(__dirname, '..', 'lib', 'path-shape.js'));
  const { tmpdir } = os;
  const TEMP = 'C:\\Users\\x\\AppData\\Local\\Temp';
  const git = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), 'montajes-git-')));
  fs.mkdirSync(path.join(git, 'bin'));
  fs.writeFileSync(path.join(git, 'bin', 'bash.exe'), '');
  const antes = process.env.CLAUDE_CODE_GIT_BASH_PATH;
  os.tmpdir = () => TEMP;
  process.env.CLAUDE_CODE_GIT_BASH_PATH = path.join(git, 'bin', 'bash.exe');
  try {
    const f = (v, b, consola) => { usarConsola(consola); try { return formasDelGuion(v, b, 'win32'); } finally { usarConsola('Bash'); } };
    assert.deepStrictEqual(f('/tmp/a.js', 'C:\\repo'), [`${TEMP}\\a.js`, '\\tmp\\a.js'], 'Bash: primero la temporal');
    assert.deepStrictEqual(f('/tmp/a.js', 'C:\\repo', 'PowerShell'), ['\\tmp\\a.js', `${TEMP}\\a.js`], 'PowerShell: primero la unidad');
    assert.deepStrictEqual(f('/TMP/x/../a.js', 'C:\\repo')[0], `${TEMP}\\a.js`, 'sin distinguir mayúsculas y con `..`');
    assert.deepStrictEqual(f('a.js', '\\tmp')[0], `${TEMP}\\a.js`, 'parado en `/tmp`');
    assert.deepStrictEqual(f('c/x/a.js', '\\'), ['C:\\x\\a.js'], 'parado en la raíz de Git Bash, la letra es la unidad');
    assert.deepStrictEqual(f('/c/x/a.js', 'C:\\repo'), ['C:\\x\\a.js'], 'una unidad no tiene montaje');
    assert.deepStrictEqual(f('C:/x/a.js', '\\tmp'), ['C:/x/a.js'], 'con la letra del disco, desde `/tmp` también');
    assert.deepStrictEqual(f('\\tmp\\a.js', 'C:\\repo'), ['\\tmp\\a.js'], 'escrita con `\\`, bash no la traduce');
    assert.strictEqual(montajeDeGitBash('/home/u/a.js', 'win32'), path.win32.join(git, 'home', 'u', 'a.js'));
    assert.strictEqual(montajeDeGitBash('/bin/a.js', 'win32'), path.win32.join(git, 'usr', 'bin', 'a.js'), '`/bin` es `/usr/bin`');
    assert.strictEqual(montajeDeGitBash('//tmp/a.js', 'win32'), null, 'una carpeta de la red');
    assert.strictEqual(montajeDeGitBash('/tmp/a.js', 'linux'), null, 'fuera de Windows');
    assert.deepStrictEqual(formasDelGuion('/tmp/a.js', '/repo', 'linux'), ['/tmp/a.js'], 'fuera de Windows, la ruta de siempre');
    assert.deepStrictEqual(f('s/a.js', 'C:\\repo'), [`C:\\repo${path.sep}s/a.js`], 'una relativa común, como antes (con el separador de la máquina)');
    // T-1324: `/proc/self/root` es la raíz de Git Bash, para nativePath y para los montajes por igual. Mutación: sacar
    // el recorte de `/proc/self/root` de montajeDeGitBash
    assert.deepStrictEqual(f('/proc/self/root/tmp/a.js', 'C:\\repo'), f('/tmp/a.js', 'C:\\repo'), '`/proc/self/root/tmp` es `/tmp`');
    assert.deepStrictEqual(f('/proc/1/root/proc/self/root/tmp/a.js', 'C:\\repo')[0], `${TEMP}\\a.js`, 'varios prefijos seguidos');
    assert.strictEqual(montajeDeGitBash('/proc/self/root/home/u/a.js', 'win32'), path.win32.join(git, 'home', 'u', 'a.js'));
    assert.deepStrictEqual(f('/proc/self/root/c/x/a.js', 'C:\\repo'), ['C:\\x\\a.js'], 'una unidad sigue sin montaje');
  } finally {
    os.tmpdir = tmpdir;
    if (antes === undefined) delete process.env.CLAUDE_CODE_GIT_BASH_PATH; else process.env.CLAUDE_CODE_GIT_BASH_PATH = antes;
    fs.rmSync(git, { recursive: true, force: true });
  }
});

// Mutación: en Windows devolver sólo la lectura de PowerShell (la barra separa), o fuera de Windows dejar el escape.
test('lecturasDeLaRuta: comillas afuera; en Windows la barra invertida separa y también escapa, fuera de Windows escapa', () => {
  const { lecturasDeLaRuta } = require(path.join(__dirname, '..', 'lib', 'path-shape.js'));
  assert.deepStrictEqual(lecturasDeLaRuta('wt-"a"', 'darwin'), ['wt-a'], 'comillas pegadas a la palabra');
  assert.deepStrictEqual(lecturasDeLaRuta('repo-wt\\-a', 'darwin'), ['repo-wt-a'], 'fuera de Windows, el escape de bash');
  assert.deepStrictEqual(lecturasDeLaRuta('repo-wt\\-a', 'linux'), ['repo-wt-a']);
  // en Windows, primero la lectura de siempre (la barra separa) y después la del bash de Git (escapa)
  assert.deepStrictEqual(lecturasDeLaRuta('repo-wt\\-a', 'win32'), ['repo-wt\\-a', 'repo-wt-a']);
  assert.deepStrictEqual(lecturasDeLaRuta('C:/repo/wt-a', 'win32'), ['C:/repo/wt-a'], 'sin barra invertida, una sola');
  assert.deepStrictEqual(lecturasDeLaRuta("'C:/repo/wt a'", 'win32'), ['C:/repo/wt a']);
  // `\$` y `` \` `` en la lectura de bash quedan escritos: un nombre, no una variable que haga mirar la carpeta entera
  assert.deepStrictEqual(lecturasDeLaRuta('build\\$name', 'win32'), ['build\\$name']);
  assert.deepStrictEqual(lecturasDeLaRuta('a\\-b\\$x', 'win32'), ['a\\-b\\$x', 'a-b\\$x']);
  assert.deepStrictEqual(lecturasDeLaRuta('build\\$name', 'darwin'), ['build$name'], 'fuera de Windows, como siempre');
});
