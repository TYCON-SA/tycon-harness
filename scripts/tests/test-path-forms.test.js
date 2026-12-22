#!/usr/bin/env node
'use strict';
/**
 * test-path-forms.test.js — una prueba compara rutas, no textos: la misma carpeta escrita de otra forma (`C:\x`, `C:/x`,
 * `C:\\x` en un JSON, `/c/x` del bash de Git, otra caja) es la misma (tests/lib/path-forms.js y los pares de bash de
 * tests/lib/native-path.sh).
 *
 * QUÉ CUIDA: en la noche de Windows del 21/12, más de cien suites salieron rojas porque buscaban `C:\Users\x` en una
 * salida que traía `C:/Users/x` (o al revés), o una ruta de bash en la salida de node. Las funciones de Windows se prueban
 * desde cualquier máquina con la plataforma como argumento; en Mac y Linux tienen que dejar todo como está.
 *
 * Correr: node --test scripts/tests/test-path-forms.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { spawnSync } = require('child_process');
const { slashPath, samePath, isInsidePath, slashText, hasPath } = require('./lib/path-forms.js');

const W = 'win32';

test('T1 SlashPath_Windows_EveryFormToOne — cada forma de Windows da la misma; la raíz conserva su barra', () => {
  for (const p of ['C:\\Users\\x', 'C:/Users/x', 'c:\\Users\\x\\', 'C:\\\\Users\\\\x', '/c/Users/x', 'C:/Users//x/', '\\\\?\\C:\\Users\\x']) {
    assert.strictEqual(slashPath(p, W), 'C:/Users/x', p);
  }
  assert.strictEqual(slashPath('C:\\', W), 'C:/');
  assert.strictEqual(slashPath('c:', W), 'C:/');
  assert.strictEqual(slashPath('/d', W), 'D:/');
  assert.strictEqual(slashPath('a\\b', W), 'a/b', 'una relativa sólo cambia la barra');
  // una carpeta de bash con nombre de más de una letra no es una unidad: queda como está (la lleva native_path, que le
  // pregunta a cygpath)
  assert.strictEqual(slashPath('/usr/x', W), '/usr/x');
  for (const v of ['', undefined, null, 7]) assert.strictEqual(slashPath(v, W), v);
});

test('T2 SlashPath_MacAndLinux_OnlyTheTrailingSlash — fuera de Windows sólo se va la barra del final', () => {
  for (const pl of ['darwin', 'linux']) {
    assert.strictEqual(slashPath('/srv/x/', pl), '/srv/x');
    assert.strictEqual(slashPath('/', pl), '/');
    assert.strictEqual(slashPath('C:\\Users\\x', pl), 'C:\\Users\\x', 'una barra invertida es parte del nombre');
    assert.strictEqual(slashPath('/c/Users', pl), '/c/Users');
  }
});

test('T3 SamePath_WindowsCaseAndSlash_SameFolder — en Windows la caja y la barra no cuentan; en Mac y Linux, sí', () => {
  assert.ok(samePath('C:\\Users\\X\\a', 'c:/users/x/A/', W));
  assert.ok(samePath('/c/Users/x', 'C:\\Users\\x', W));
  assert.ok(!samePath('C:\\Users\\x', 'C:\\Users\\xy', W));
  assert.ok(!samePath('C:\\Users\\x', 'D:\\Users\\x', W));
  assert.ok(samePath('/srv/x/', '/srv/x', 'linux'));
  assert.ok(!samePath('/srv/X', '/srv/x', 'linux'));
  for (const v of ['', null, undefined]) assert.ok(!samePath(v, v, W), 'una ruta vacía no es ninguna carpeta');
});

test('T4 IsInsidePath_ChildOrSelf — adentro o la misma, sin confundir un nombre que empieza igual', () => {
  assert.ok(isInsidePath('C:\\lab\\home\\.tycon', 'c:/lab', W));
  assert.ok(isInsidePath('C:/lab', 'C:\\lab\\', W));
  assert.ok(isInsidePath('C:\\x', 'C:\\', W), 'todo está dentro de la raíz de su unidad');
  assert.ok(!isInsidePath('C:\\lab2\\x', 'C:\\lab', W));
  assert.ok(isInsidePath('/srv/lab/a', '/srv/lab', 'darwin'));
  assert.ok(!isInsidePath('/srv/lab2', '/srv/lab', 'darwin'));
  assert.ok(!isInsidePath('', '/srv', 'darwin'));
});

test('T5 SlashText_Windows_EveryPathInTheText — las rutas del texto pasan a la forma única; el resto queda igual', () => {
  const t = 'casa: C:\\Users\\x\\.tycon · json {"r":"c:\\\\Users\\\\x\\\\a.json"} · bash cd /d/a/repo && git -C=/c/x · url https://x.dev/a/b · 3:\\0';
  assert.strictEqual(slashText(t, W),
    'casa: C:/Users/x/.tycon · json {"r":"C:/Users/x/a.json"} · bash cd D:/a/repo && git -C=C:/x · url https://x.dev/a/b · 3:\\0');
  // un nombre con espacio: la parte de después del espacio conserva su forma, pero hasPath la encuentra si se escribió igual
  assert.strictEqual(slashText('«C:\\Proyectos 1\\a»', W), '«C:/Proyectos 1\\a»');
  assert.strictEqual(slashText('C:\\x', 'darwin'), 'C:\\x', 'fuera de Windows el texto queda igual');
  assert.strictEqual(slashText(undefined, W), undefined);
});

test('T6 HasPath_AnyForm — el texto nombra la ruta de cualquier forma; un nombre que sólo empieza igual no alcanza', () => {
  const salida = 'no pude leer C:/Lab/Casa/Temp/t1/specs/a.md: no existe';
  assert.ok(hasPath(salida, 'C:\\Lab\\Casa\\Temp\\t1\\specs\\a.md', W));
  assert.ok(hasPath(salida, 'c:\\lab\\CASA\\temp\\t1', W));
  assert.ok(hasPath('{"carpeta":"C:\\\\lab\\\\home"}', 'C:/lab/home', W));
  assert.ok(hasPath('cd /c/lab/home && ls', 'C:\\lab\\home', W));
  assert.ok(!hasPath(salida, 'C:\\Lab\\Casa\\Temp\\t2', W));
  assert.ok(!hasPath('en C:/lab/t10/a', 'C:\\lab\\t1', W), 't1 no está en t10');
  assert.ok(hasPath('en C:/lab/t10/a y C:/lab/t1.', 'C:\\lab\\t1', W), 'pero sí más adelante, al final de la oración');
  assert.ok(!hasPath('en /srv/lab10', '/srv/lab', 'linux'));
  // un nombre que sigue con un punto y más letras es otro; la ruta buscada puede terminar en barra
  assert.ok(!hasPath('C:/lab/t1.bak/x', 'C:\\lab\\t1', W));
  assert.ok(!hasPath('en /srv/lab.old/x', '/srv/lab', 'darwin'));
  assert.ok(hasPath('en /srv/lab/x', '/srv/lab/', 'darwin'));
  // un nombre con espacio, escrito con la otra barra
  assert.ok(hasPath('en C:\\Program Files\\App\\bin', 'C:/Program Files/App', W));
  assert.ok(hasPath('en C:/Program Files/App/bin', 'C:\\Program Files\\App', W));
  // Mac y Linux: tal cual, sin dar por buena otra caja ni otra barra
  assert.ok(hasPath('vive en /srv/lab/x', '/srv/lab', 'darwin'));
  assert.ok(!hasPath('vive en /srv/LAB/x', '/srv/lab', 'darwin'));
  assert.ok(!hasPath('x', '', W));
});

test('T7 HasPath_RealMachine — una ruta de esta máquina, escrita con la otra barra o en un JSON, se encuentra', () => {
  // sólo el texto de la ruta: nada se crea en el disco
  const dir = path.resolve('lab-path-forms', 'a');
  assert.ok(hasPath(`aviso: ${dir.replace(/\\/g, '/')} listo`, dir));
  assert.ok(hasPath(JSON.stringify({ dir }), dir));
  assert.ok(samePath(`${dir}${path.sep}`, dir));
});

// Los pares de bash. Para medir la rama de Windows en cualquier máquina, el guion reemplaza `uname` y `cygpath` por
// funciones: `/srv` es una carpeta del bash de Git que cygpath lleva a otra de Windows, y `/c/…` la unidad C.
const FAKE_WINDOWS = [
  'uname() { echo MINGW64_NT-10.0; }',
  'cygpath() { local p="$2"; case "$p" in /srv*) printf "C:/Lab/Casa/Temp%s\\n" "${p#/srv}" ;; /c/*) printf "C:/%s\\n" "${p#/c/}" ;; *) printf "%s\\n" "$p" ;; esac; }',
].join('\n');

function bash(script) {
  // el guion va por la entrada y la carpeta del ayudante como cwd: ninguna ruta entra al texto del comando
  const r = spawnSync('bash', ['--noprofile', '--norc', '-s'], {
    cwd: path.join(__dirname, 'lib'), input: `. ./native-path.sh\n${script}\n`, encoding: 'utf8', windowsHide: true,
  });
  assert.strictEqual(r.status, 0, r.stderr);
  return r.stdout;
}

test('T8 SlashText_Shell_WindowsBranch — slash_text lleva las rutas del texto a C:/… y deja lo demás', () => {
  const out = bash(`${FAKE_WINDOWS}
printf '%s\\n' 'casa: C:\\Users\\x\\.tycon json "c:\\\\Users\\\\x\\\\a.json" bash cd /d/a/repo url https://x.dev/a/b' | slash_text`);
  assert.strictEqual(out, 'casa: C:/Users/x/.tycon json "c:/Users/x/a.json" bash cd d:/a/repo url https://x.dev/a/b\n');
});

test('T9 HasPath_Shell_WindowsBranch — has_path encuentra la ruta de bash en la salida de node, y no la de al lado', () => {
  const out = bash(`${FAKE_WINDOWS}
s='dio «vecino C:\\Lab\\Casa\\Temp\\lab\\home\\Proyectos»'
has_path "$s" /srv/lab/home && echo bash-en-node
has_path "$s" 'c:/lab/CASA/temp/lab' && echo otra-caja
has_path "$s" /srv/lab2 || echo no-la-de-al-lado
has_path "$s" /srv/la || echo no-la-que-empieza-igual
has_path 'cd /c/lab && ls' 'C:\\lab' && echo unidad-de-bash
has_path 'x' '' || echo vacia-no
has_path 'en C:\\Program Files\\App\\bin' 'C:/Program Files/App' && echo con-espacio
has_path 'C:/lab/t1.bak/x' 'C:\\lab\\t1' || echo punto-y-letras-no
has_path 'listo en C:\\lab\\t1.' 'C:/lab/t1' && echo punto-suelto`);
  assert.strictEqual(out, 'bash-en-node\notra-caja\nno-la-de-al-lado\nno-la-que-empieza-igual\nunidad-de-bash\nvacia-no\ncon-espacio\npunto-y-letras-no\npunto-suelto\n');
});

test('T10 PathForms_Shell_ThisMachine — en Mac y Linux slash_text no cambia nada y has_path compara tal cual', () => {
  if (process.platform === 'win32') {
    // en el bash de Git de verdad: la carpeta temporal de bash se encuentra en la forma de node
    const out = bash('d=$(mktemp -d); has_path "aviso $(cygpath -w "$d")" "$d" && echo ok; rmdir "$d"');
    assert.strictEqual(out, 'ok\n');
    return;
  }
  const out = bash(`printf '%s\\n' 'C:\\x /c/y' | slash_text
has_path 'en /srv/lab/x' /srv/lab && echo esta
has_path 'en /srv/LAB/x' /srv/lab || echo otra-caja-no
has_path 'en /srv/lab10' /srv/lab || echo empieza-igual-no
has_path 'en /srv/lab.old/x' /srv/lab || echo punto-y-letras-no
has_path 'en /srv/lab/x' /srv/lab/ && echo con-barra-final`);
  assert.strictEqual(out, 'C:\\x /c/y\nesta\notra-caja-no\nempieza-igual-no\npunto-y-letras-no\ncon-barra-final\n');
});
