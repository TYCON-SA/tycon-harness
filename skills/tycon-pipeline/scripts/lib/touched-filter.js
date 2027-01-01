#!/usr/bin/env node
'use strict';
/**
 * touched-filter.js — el filtro con el que «Correr las pruebas» corre sólo las pruebas de lo tocado.
 *
 * El paso «Correr las pruebas» corre el portón con `--touched`: en vez de la suite entera, las pruebas que leen lo que la
 * historia cambió. La suite completa corre una sola vez, al salir de los revisores (suite-freshness.js da «con filtro»
 * y el portón vuelve a correr sin `--touched`), y «Preparar el pull request» no cierra sin ella. Así un arreglo del pase
 * o de los revisores no hace repetir la completa: se paga una vez, con el código final.
 *
 * El filtro de cada herramienta:
 *   - vitest: `vitest related --run <archivos>` (las pruebas que importan lo tocado, y las tocadas).
 *   - jest: `--findRelatedTests <archivos>`.
 *   - dotnet: `--filter` por nombre de clase: una prueba tocada (`FooTests.cs`) por su nombre, un archivo de código
 *     (`Foo.cs`) por `FooTests`. Una clase partida en varios archivos (`Foo.Alta.cs`) va por `FooTests` y `FooAltaTests`;
 *     una clase de pruebas partida (`FooTests.Alta.cs`), por `FooTests`; una interfaz (`IFoo.cs`), por `IFooTests` y
 *     `FooTests`. Lo generado (`Foo.g.cs`, `Foo.Designer.cs`), un nombre sin esa forma (`Index.cshtml.cs`) y una prueba
 *     que no dice su clase (`App.Tests/Foo.Spec.cs`) corren enteros.
 * En .NET se busca por el nombre, no por lo que cada prueba lee. Con cero pruebas encontradas: ninguna prueba se llama
 * como lo tocado; no se sabe si alguna lo prueba, y la suite completa corre antes del pedido.
 * Las demás herramientas (suites.json, node --test, pytest, Go…) corren entero: el portón no sabe filtrarlas. suites.json
 * ya se acota por su cuenta cuando el repo lo declara (`.test-gate.yaml`).
 *
 * Corre entero, con el motivo, cuando no se puede filtrar bien: no se sabe qué se tocó, no se tocó código en este
 * proyecto, o se tocó algo que cambia todas las pruebas (la configuración de la herramienta, un paquete, un proyecto
 * .NET, una migración).
 *
 * Uso: node touched-filter.js <runner> <repo-run> <touched.json> → imprime `{ mode: 'filtered', args, files, describe }`
 * o `{ mode: 'full', reason }`; sale 0 siempre (un error es «entero», con el motivo).
 */
if (require.main === module) try { require('./script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
const fs = require('fs');
const path = require('path');

const JS_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.vue', '.svelte']);
// lo que cambia todas las pruebas de la herramienta: con uno de éstos tocado, corre entero
const GLOBAL_RE = /(^|\/)(package\.json|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|tsconfig[^/]*\.json|(vitest|vite|jest)\.[^/]*config\.[^/]+|(vitest|vite|jest)\.config\.[^/]+|jest\.setup\.[^/]+|vitest\.setup\.[^/]+|setupTests\.[^/]+|[^/]+\.csproj|[^/]+\.sln|Directory\.(Build|Packages)\.(props|targets)|global\.json|nuget\.config|appsettings[^/]*\.json|[^/]+\.sql)$/i;
const FILTERED = new Set(['vitest', 'jest', 'dotnet']);
// un nombre de clase que sirve en `FullyQualifiedName~`: sin caracteres que el filtro de dotnet lea como operadores
const CLASS_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
// la parte de una clase partida (`Alta` en `Foo.Alta.cs`): con mayúscula. En minúscula es otra cosa: lo generado (`.g`) o
// lo que acompaña a una página (`.cshtml`), donde la clase puede no llamarse como el archivo
const PART_RE = /^(?!(?:Designer|Generated)$)[A-Z][A-Za-z0-9_]*$/;
const TEST_CLASS_RE = /Tests?$/;
// una carpeta de pruebas de .NET: `tests/`, `App.Tests/`, `App.UnitTests/`, `AppTests/`, `App.Specs/`, `App.Tests.Unit/`
const TEST_FOLDER_RE = /(?:^|\/)(?:tests?|specs?|[^/]*(?:Tests?|Specs?)(?:\.[^/]*)?)\//;
// más de esto, el filtro deja de ser barato de leer y de pasar por la línea de comandos: corre entero
const MAX_FILES = 200;

/** Las rutas de lo tocado relativas a la carpeta que corre, sólo las de adentro. `null` si no se puede saber. */
function insideRun(repoRun, files) {
  const top = require('./path-resolver.js').gitOut(repoRun, ['rev-parse', '--show-toplevel'], { maxBuffer: 1024 * 1024 });
  if (top === null) return null;
  const root = fs.realpathSync(top);
  const run = fs.realpathSync(repoRun);
  const prefix = path.relative(root, run).split(path.sep).join('/');
  const out = [];
  for (const f of files) {
    const rel = String(f).replace(/\\/g, '/');
    if (!prefix) out.push(rel);
    else if (rel.startsWith(`${prefix}/`)) out.push(rel.slice(prefix.length + 1));
  }
  return out;
}

const full = (reason) => ({ mode: 'full', reason });

/**
 * Las clases de prueba que le tocan a un `.cs` tocado, por su nombre; `null` si el nombre no alcanza para saber la clase.
 * Ante la duda suma un nombre de más: sobrar es barato, faltar deja una prueba sin correr.
 */
function dotnetTestClasses(file) {
  const [name, ...parts] = path.basename(file, path.extname(file)).split('.');
  if (!CLASS_RE.test(name) || !parts.every((p) => PART_RE.test(p))) return null;
  // `Foo.AltaTests.cs` es una prueba, y su clase puede ser `AltaTests` o `FooAltaTests`
  if (parts.some((p) => TEST_CLASS_RE.test(p))) return null;
  if (TEST_CLASS_RE.test(name)) return [name];
  // `Foo.Spec.cs` en un proyecto de pruebas: es una prueba, y su clase no se sabe por el nombre
  if (parts.length && TEST_FOLDER_RE.test(file)) return null;
  // `Foo`, `FooAlta`, `FooAltaInterna`: la clase y cada parte pegada a lo anterior
  const names = parts.reduce((acc, p) => [...acc, acc[acc.length - 1] + p], [name]);
  // las pruebas de `IFoo` suelen ser las de `Foo`, la clase que la implementa
  if (/^I[A-Z]/.test(name)) names.push(...names.map((n) => n.slice(1)));
  return names.map((n) => `${n}Tests`);
}

/**
 * El filtro para una herramienta y lo tocado (rutas relativas a la carpeta que corre). `runDir`: el nombre de esa carpeta,
 * para saber si el portón corre parado adentro de un proyecto de pruebas.
 */
function filterFor(runner, relFiles, runDir = '') {
  if (!FILTERED.has(runner)) return full(`el portón no sabe filtrar ${runner}: corre entero`);
  const vivos = relFiles.filter(Boolean);
  const global = vivos.find((f) => GLOBAL_RE.test(f));
  if (global) return full(`se tocó ${global}, que cambia todas las pruebas`);
  if (runner === 'dotnet') {
    const cs = vivos.filter((f) => path.extname(f).toLowerCase() === '.cs');
    if (!cs.length) return full('no se tocó código .NET en este proyecto');
    const classes = new Set();
    for (const f of cs) {
      const names = dotnetTestClasses(`${runDir}/${f}`);
      if (!names) return full(`${f} no tiene un nombre de clase que se pueda filtrar`);
      for (const n of names) classes.add(n);
    }
    if (classes.size > MAX_FILES) return full(`el filtro pide ${classes.size} clases de prueba: corre entero`);
    const list = [...classes].sort();
    return { mode: 'filtered', files: cs, classes: list, args: ['--filter', list.map((c) => `FullyQualifiedName~${c}`).join('|')],
      describe: `las pruebas de ${list.join(', ')}` };
  }
  const js = vivos.filter((f) => JS_EXTS.has(path.extname(f).toLowerCase()));
  if (!js.length) return full('no se tocó código JavaScript ni TypeScript en este proyecto');
  if (js.length > MAX_FILES) return full(`se tocaron ${js.length} archivos de código: corre entero`);
  const files = [...new Set(js)].sort();
  return { mode: 'filtered', files, args: files, describe: `las pruebas que leen ${files.length} archivo(s) tocado(s)` };
}

/** La decisión entera: lee lo tocado (lib/touched-files.js) y arma el filtro. */
function decide(runner, repoRun, touchedPath) {
  let t;
  try { t = JSON.parse(fs.readFileSync(touchedPath, 'utf8')); } catch (e) { return full(`no pude leer lo tocado (${e.message})`); }
  if (!t || t.known !== true || !Array.isArray(t.files)) return full(`no se sabe qué se tocó${t && t.reason ? ` (${t.reason})` : ''}`);
  if (t.must_measure) return full('lo tocado no alcanza para filtrar: la rama trae commits que hay que medir');
  const rel = insideRun(repoRun, t.files);
  if (!rel) return full('no pude ubicar la carpeta en su repo de git');
  return filterFor(runner, rel, path.basename(path.resolve(repoRun)));
}

module.exports = { filterFor, decide, insideRun, GLOBAL_RE };

if (require.main === module) {
  const [runner, repoRun, touched] = process.argv.slice(2);
  let r;
  try {
    r = (!runner || !repoRun || !touched) ? full('uso: touched-filter.js <runner> <repo-run> <touched.json>') : decide(runner, repoRun, touched);
  } catch (e) { r = full(`el filtro falló (${e.message})`); }
  process.stdout.write(`${JSON.stringify(r)}\n`);
}
