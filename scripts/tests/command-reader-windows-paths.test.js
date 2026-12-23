#!/usr/bin/env node
'use strict';
// command-reader-windows-paths.test.js — las rutas de Windows en el lector común de comandos (T-2043): con la plataforma
// `win32`, una ruta con unidad (`C:\…`, `C:/…`) o una relativa sobre una carpeta con unidad sale `C:/a/b`; la forma de
// Git Bash (`/c/…`, `/tmp/…`) sale como en las otras plataformas; y lo escrito con una forma y corrido o leído con otra
// se sigue emparejando. La plataforma va por parámetro: corre igual en la Mac, en Linux y en Windows.
// Sólo lee texto: no corre ningún comando.
// stable-data: no crea commits ni lee el reloj; los comandos de los casos son texto que el lector lee.
// tmp-de-la-maquina: los `/tmp/…` son texto de los comandos que el lector lee; ninguno se corre ni se escribe ahí.
const test = require('node:test');
const assert = require('node:assert');

const P = require('../lib/shell-parse');

const CASA = 'C:\\Users\\u';
const leer = (cmd, cwd, plataforma = 'win32', home = CASA) => P.leerComando(cmd, { cwd, home, plataforma, env: {} });
const carpetaDe = (r, prog) => r.comandos.find((c) => c.programa === prog).carpeta;
const rutas = (r) => r.escrituras.map((e) => e.ruta);
const ver = (r) => JSON.stringify({ comandos: r.comandos.map((c) => [c.programa, c.carpeta]), escrituras: rutas(r), eyc: r.escritoYCorrido.length, formas: r.formasSinLeer });

// ── la carpeta tras un cd ──────────────────────────────────────────────────────────────────────────────────────────

test('T2043_CdRelativo_SobreCarpetaConUnidad_SaleConLaUnidad', () => {
  for (const cwd of ['C:/u/repo', 'C:\\u\\repo', 'c:\\u\\repo']) {
    const r = leer('cd forms/Alta && npm test', cwd);
    assert.strictEqual(carpetaDe(r, 'npm'), 'C:/u/repo/forms/Alta', `${cwd}: ${ver(r)}`);
    // el comando de antes del cd sigue en la carpeta del evento, tal como llega
    assert.strictEqual(carpetaDe(r, 'cd'), cwd, ver(r));
  }
  assert.strictEqual(carpetaDe(leer('cd .. && npm test', 'C:/u/repo'), 'npm'), 'C:/u');
  assert.strictEqual(carpetaDe(leer('cd ./a/../b && npm test', 'C:\\u'), 'npm'), 'C:/u/b');
});

test('T2043_CdArribaDeLaUnidad_NoSacaLaUnidad', () => {
  assert.strictEqual(carpetaDe(leer('cd .. && npm test', 'C:/'), 'npm'), 'C:/');
  assert.strictEqual(carpetaDe(leer('cd ../../.. && npm test', 'D:\\x'), 'npm'), 'D:/');
});

test('T2043_CdConUnidad_EsAbsoluto', () => {
  assert.strictEqual(carpetaDe(leer('cd D:/otro && npm test', 'C:/u/repo'), 'npm'), 'D:/otro');
  assert.strictEqual(carpetaDe(leer('cd "D:\\otro\\x" && npm test', 'C:/u/repo'), 'npm'), 'D:/otro/x');
  // sobre una carpeta en la forma de Git Bash también
  assert.strictEqual(carpetaDe(leer('cd D:/otro && npm test', '/c/u/repo'), 'npm'), 'D:/otro');
  // sin carpeta (no se sabe si un cd anterior corrió) no se sabe, como en las otras plataformas
  assert.strictEqual(carpetaDe(leer('cd D:/otro && npm test', null), 'npm'), carpetaDe(leer('cd D:/otro && npm test', null, 'linux'), 'npm'));
});

test('T2043_CdALaCasa_ConUnidad_SaleConLaUnidad', () => {
  assert.strictEqual(carpetaDe(leer('cd ~/p && npm test', 'C:/u/repo'), 'npm'), 'C:/Users/u/p');
  // una casa en la forma de Git Bash sale como en las otras plataformas
  assert.strictEqual(carpetaDe(leer('cd ~/p && npm test', 'C:/u/repo', 'win32', '/c/Users/u'), 'npm'), '/c/Users/u/p');
});

test('T2043_FormaDeGitBash_SaleComoEnLasOtrasPlataformas', () => {
  for (const [cmd, cwd] of [
    ['cd /c/u/repo/forms && npm test', 'C:/u/repo'],
    ['cd /tmp/x && npm test', 'C:/u/repo'],
    ['cd forms && npm test', '/c/u/repo'],
    ['cd .. && npm test', '/c/u/repo'],
  ]) {
    assert.strictEqual(carpetaDe(leer(cmd, cwd), 'npm'), carpetaDe(leer(cmd, cwd, 'linux'), 'npm'), `${cmd} en ${cwd}`);
  }
});

// ── las rutas de lo escrito ────────────────────────────────────────────────────────────────────────────────────────

test('T2043_RutaConUnidad_EsAbsoluta', () => {
  const r = leer('echo x > C:/x/a.txt; echo y > "C:\\x\\b.txt"; echo z > c:/x/./c.txt; echo w > ../d.txt', 'C:/u/repo');
  assert.deepStrictEqual(rutas(r), ['C:/x/a.txt', 'C:/x/b.txt', 'C:/x/c.txt', 'C:/u/d.txt'], ver(r));
  // sin carpeta, como en las otras plataformas: se compara por el nombre
  const sin = 'echo x > C:/x/a.txt; echo z > a.txt';
  assert.deepStrictEqual(rutas(leer(sin, null)), rutas(leer(sin, null, 'linux')));
});

test('T2043_FormaDeGitBash_EnLoEscrito_SaleComoEnLasOtrasPlataformas', () => {
  const cmd = 'echo w > /c/x/d.txt; echo v > /tmp/e.txt';
  for (const cwd of ['C:/u/repo', '/c/u/repo', null]) {
    assert.deepStrictEqual(rutas(leer(cmd, cwd)), rutas(leer(cmd, cwd, 'linux')), String(cwd));
  }
});

test('T2043_SinUnidadPropia_SobreCarpetaConUnidad', () => {
  // sobre una carpeta con unidad: `C:x` (relativa a la carpeta de otra unidad) se une como cualquier relativa, como en
  // las otras plataformas; `\x` es la raíz de la unidad; una ruta de red (`\\srv\x`) es de otro equipo y no se sabe.
  // Entre comillas simples, para que bash no saque ninguna barra
  const cmd = "echo q > C:foo; echo k > '\\\\srv\\x'; echo r > '\\raiz\\x'";
  assert.deepStrictEqual(rutas(leer(cmd, 'C:/u/repo')), ['C:/u/repo/C:foo', null, 'C:/raiz/x']);
  assert.strictEqual(carpetaDe(leer("cd '\\sub' && npm test", 'D:\\u\\repo'), 'npm'), 'D:/sub');
  assert.strictEqual(carpetaDe(leer("cd '\\\\srv\\sh' && npm test", 'C:/u/repo'), 'npm'), null);
  for (const cwd of ['/c/u/repo', null]) {
    assert.deepStrictEqual(rutas(leer(cmd, cwd)), rutas(leer(cmd, cwd, 'linux')), String(cwd));
  }
  // y lo corrido con un comodín en la misma carpeta los alcanza
  assert.strictEqual(leer("printf 'ls' > C:c.sh; bash *.sh", 'C:/u/repo').escritoYCorrido.length, 1);
});

test('T2043_OtrasPlataformas_NoCambian', () => {
  // fuera de Windows una carpeta con unidad no es una carpeta: se une como siempre, con `/`
  for (const plataforma of ['darwin', 'linux']) {
    const r = leer('cd forms/Alta && echo x > C:/x/a.txt', 'C:/u/repo', plataforma, '/h');
    assert.strictEqual(carpetaDe(r, 'echo'), '/C:/u/repo/forms/Alta', `${plataforma}: ${ver(r)}`);
    assert.deepStrictEqual(rutas(r), ['/C:/u/repo/forms/Alta/C:/x/a.txt'], `${plataforma}: ${ver(r)}`);
  }
});

// ── lo escrito y después corrido o leído ───────────────────────────────────────────────────────────────────────────

test('T2043_EscritoConUnidad_CorridoConGitBash_SeEmpareja', () => {
  for (const [cmd, cwd] of [
    ["printf 'ls' > C:/x/c.sh; bash /c/x/c.sh", 'C:/u/repo'],
    ["printf 'ls' > 'C:\\x\\c.sh'; bash /c/x/c.sh", 'C:/u/repo'],
    ["cd x; printf 'ls' > C:/x/c.sh; bash /c/x/c.sh", 'C:/u/repo'],
    ["printf 'ls' > /c/x/c.sh; bash C:/x/c.sh", null],
    // la temporal: `/tmp` y la carpeta con unidad (con un nombre corto que no se puede unir) se emparejan por el nombre
    ["printf 'ls' > /tmp/c.sh; bash C:/Users/u/AppData/Local/Temp/c.sh", 'C:/u/repo'],
    // el mismo nombre en otra carpeta también: emparejar de más sólo frena de más
    ["printf 'ls' > C:/a/c.sh; bash /c/b/c.sh", 'C:/u/repo'],
  ]) {
    const r = leer(cmd, cwd);
    assert.strictEqual(r.escritoYCorrido.length, 1, `${cmd}: ${ver(r)}`);
  }
});

test('T2043_EscritoYCorrido_EnLaCarpetaDelEvento_SeEmpareja', () => {
  for (const cwd of ['C:/u/repo', 'C:\\u\\repo']) {
    for (const corre of ['bash c.sh', 'bash ./c.sh', 'bash C:/u/repo/c.sh', 'bash /c/u/repo/c.sh']) {
      const r = leer(`printf 'ls' > c.sh; ${corre}`, cwd);
      assert.strictEqual(r.escritoYCorrido.length, 1, `${corre} en ${cwd}: ${ver(r)}`);
    }
  }
  // lo corrido que no se sabe cuál es puede ser lo escrito: va con su duda
  const r = leer('printf \'ls\' > c.sh; bash "$F"', 'C:/u/repo');
  assert.strictEqual(r.escritoYCorrido.length, 1, ver(r));
  assert.strictEqual(r.escritoYCorrido[0].dudoso, true, ver(r));
});

test('T2043_EscritoConUnidad_LeidoConGitBash_EsArchivoIntermedio', () => {
  for (const [cmd, cwd] of [
    ['ls > C:/x/l; xargs rm < /c/x/l', 'C:/u/repo'],
    ["ls > 'C:\\x\\l'; xargs rm < /c/x/l", 'C:/u/repo'],
    ['cd x; ls > C:/x/l; xargs rm < /c/x/l', 'C:/u/repo'],
    ['ls > /tmp/l; xargs rm < C:/Users/u/AppData/Local/Temp/l', 'C:/u/repo'],
    // lo leído sin carpeta, con las barras de Windows en el nombre
    ['cd x && ls > "sub\\l"; xargs rm < "sub\\l"', 'C:/u/repo'],
    ['cd x && ls > ".\\l"; xargs rm < ".\\l"', 'C:/u/repo'],
    // una ruta de red no se sabe, y se compara por el nombre sin mayúsculas
    ["ls > '\\\\SRV\\X\\L'; xargs rm < '\\\\srv\\x\\l'", 'C:/u/repo'],
  ]) {
    const r = leer(cmd, cwd);
    assert.ok((r.formasSinLeer || []).some((f) => f.forma === 'archivo-intermedio'), `${cmd}: ${ver(r)}`);
  }
});

test('T2043_SinCarpeta_ElNombreSinMayusculas_SoloEnWindows', () => {
  // sin carpeta, lo escrito y lo leído se comparan por el nombre: en Windows sin mayúsculas, en las otras como siempre
  const cmd = 'cd x; ls > L; xargs rm < l';
  const intermedio = (r) => (r.formasSinLeer || []).some((f) => f.forma === 'archivo-intermedio');
  assert.strictEqual(intermedio(leer(cmd, 'C:/u/repo')), true, ver(leer(cmd, 'C:/u/repo')));
  for (const plataforma of ['darwin', 'linux']) {
    const r = leer(cmd, '/w', plataforma, '/h');
    assert.strictEqual(intermedio(r), false, `${plataforma}: ${ver(r)}`);
  }
  // sin decir la plataforma, vale la regla de esta máquina
  const sinDecirla = P.leerComando(cmd, { cwd: '/w', home: '/h', env: {} });
  assert.strictEqual(intermedio(sinDecirla), process.platform === 'win32', `${process.platform}: ${ver(sinDecirla)}`);
});
