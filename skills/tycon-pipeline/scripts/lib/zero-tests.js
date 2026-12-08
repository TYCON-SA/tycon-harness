'use strict';
/**
 * zero-tests.js — cuántas pruebas corrió un comando de pruebas, leído de su salida (@story-9.3).
 *
 * Un comando que sale 0 sin correr ninguna prueba no es verde: «sin pruebas». Lo usa `adhoc test` (marker-adhoc.js),
 * que guarda los últimos `TOPE` caracteres de la salida, y el freno de guardar (`frenoDeLasPruebas` de save-brake.js).
 *
 *   cuantasPruebas(salida, comando, { entera })  un número (las que corrieron), `0` si no corrió ninguna, o `null` si no lo puedo
 *                                    saber: un corredor que no reconozco, o una salida recortada en la que no se puede
 *                                    decidir (`go test` con más paquetes de los que entran en lo guardado). Con `entera`, la salida no se recortó.
 *
 * Se reconoce por la salida, no sólo por el comando: `npm test` puede correr cualquier corredor. Los que conoce:
 * `node --test` (`# tests N` en tap, `ℹ tests N` en spec), vitest y jest («No test files found», «No tests found» y sus
 * resúmenes), `dotnet test` («No test is available» y el total), pytest («no tests ran» y «N passed») y `go test` (las
 * líneas de cada paquete: todas «[no test files]» o «[no tests to run]» es cero). Varios resúmenes en una salida se suman.
 */

const TOPE = 4000;
// los colores de la consola: vitest y jest los ponen aunque la salida no sea una terminal
const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;

const todos = (re, texto) => [...texto.matchAll(re)].map((m) => Number(m[1]));
const suma = (ns) => ns.reduce((a, b) => a + b, 0);
// el renglón de una prueba (un título, que puede decir cualquier cosa): con la marca de pasó o falló, un número de
// mocha o un renglón de tap; una frase de «sin pruebas» ahí no es la del corredor
const DE_UNA_PRUEBA = /^\s*(?:[✓✔✗✖×√]|\d+\)|(?:not )?ok\b)/;
/** ¿Alguna línea de la salida, que no sea el título de una prueba, dice la frase? */
const frase = (re, texto) => texto.split('\n').some((l) => re.test(l) && !DE_UNA_PRUEBA.test(l));

/**
 * Los archivos que `node --test` cuenta como una prueba porque no corrió ninguna de las suyas (un archivo vacío, o con
 * todas filtradas por `--test-name-pattern`): en tap, `ok N - <archivo>` justo después de su `# Subtest: <archivo>`, sin
 * pruebas adentro; en spec, `✔ <archivo> (…)` fuera de todo grupo. Lo que el archivo escribió sin salto de línea puede
 * quedar pegado delante (`cargando…✔ a.test.js (46ms)`, o sólo espacios), y lo que escribió antes puede terminar con
 * sangría (una pila de error): por eso en spec no se mira el renglón de arriba sino los grupos. Un grupo (`describe`, o
 * una prueba con pruebas adentro) abre con `▶ <nombre>`, con su primer hijo justo debajo y con sangría, y cierra más
 * abajo con `✔`, `✖` o (node 18) `▶ <nombre> (…)`, con menos sangría que sus hijos y quizás una marca (`# TODO`). Lo de
 * adentro, y su cierre aunque se llame como un archivo, no es un archivo sin pruebas. Un `▶` sin hijo debajo o sin su
 * cierre es texto del archivo (un cartel de un corredor), no un grupo. Es un archivo todo lo que termina en `.js`, `.ts`
 * y parecidos, con la ruta que sea (relativa, absoluta en node 18 y 20, de un comodín o de `npm test`). Límites
 * conocidos, que frenan de más: una prueba de primer nivel cuyo título termina así (`test('carga a.test.js')`) se toma
 * por archivo, igual que un `describe` vacío con ese nombre, un renglón que imprime una prueba con la forma de un
 * resultado (`✔ compilado a.ts (12ms)`) y las pruebas de un grupo cuyo nombre tiene un salto de línea; un archivo sin
 * esas terminaciones (`.snapshot`, sin extensión) no se descuenta.
 */
function archivosSinPruebasDeNode(texto) {
  const esArchivo = (n) => /\.(?:c|m)?[jt]sx?$/i.test(n);
  const lineas = texto.split('\n');
  // spec: el renglón de un resultado (marca y nombre, con lo que haya quedado pegado delante, aunque traiga otra marca:
  // vale la última) y su sangría
  const resultados = lineas.map((l) => /^.*([✔✖▶]) (.+) \([\d.]+m?s\)(?: # .*)?\s*$/.exec(l));
  const sangria = (l) => /^[ \t]*/.exec(l)[0].length;
  // el último resultado de cada nombre: «¿tiene su cierre más abajo?» se contesta sin volver a recorrer la salida
  const ultimo = new Map();
  resultados.forEach((r, i) => { if (r) ultimo.set(r[2], i); });
  const abiertos = [];
  let n = 0;
  for (let i = 0; i < lineas.length; i++) {
    const m = /^(?:not )?ok \d+ - (.+?)\s*$/.exec(lineas[i]);
    if (m && i > 0 && esArchivo(m[1]) && lineas[i - 1].trimEnd().endsWith(`# Subtest: ${m[1]}`)) { n++; continue; }
    const r = resultados[i];
    if (!r) {
      const e = /^.*▶ (.+?)\s*$/.exec(lineas[i]);
      const hijo = i + 1 < lineas.length ? lineas[i + 1] : '';
      if (e && /^[ \t]+\S/.test(hijo) && (ultimo.get(e[1]) ?? -1) > i + 1) abiertos.push({ nombre: e[1], hijos: sangria(hijo) });
      continue;
    }
    const s = sangria(lineas[i]);
    // de adentro del último grupo abierto
    if (abiertos.length && s >= abiertos[abiertos.length - 1].hijos) continue;
    // el cierre de un grupo abierto (los de adentro que hayan quedado sin cerrar se cierran con él)
    let k = abiertos.length - 1;
    while (k >= 0 && !(abiertos[k].nombre === r[2] && s < abiertos[k].hijos)) k--;
    if (k >= 0) { abiertos.length = k; continue; }
    if (r[1] !== '▶' && esArchivo(r[2])) n++;
  }
  return n;
}

/** Los resúmenes de cada corredor que aparece en la salida: `[{ corredor, n, porPartes }]`. */
function resumenes(texto, { esGo = false, comando = '' } = {}) {
  const out = [];
  // node --test: las pruebas que corrieron (pasaron o fallaron: una salteada por un filtro no corrió), sin los archivos
  // que contó como prueba sin correr ninguna; sin esos renglones, el total
  const node = todos(/^(?:#|ℹ) tests (\d+)\s*$/gm, texto);
  if (node.length) {
    const corrieron = todos(/^(?:#|ℹ) (?:pass|fail|cancelled) (\d+)\s*$/gm, texto);
    const total = corrieron.length ? suma(corrieron) : suma(node);
    out.push({ corredor: 'node', n: Math.max(0, total - archivosSinPruebasDeNode(texto)), porPartes: node.length > 1 });
  }
  // vitest
  const vitest = todos(/^\s*Tests\s+[^\n]*\((\d+)\)\s*$/gm, texto);
  if (vitest.length) out.push({ corredor: 'vitest', n: suma(vitest) });
  else if (frase(/No test files found/, texto)) out.push({ corredor: 'vitest', n: 0 });
  // jest
  const jest = todos(/^Tests:\s+[^\n]*?(\d+) total/gm, texto);
  if (jest.length) out.push({ corredor: 'jest', n: suma(jest) });
  else if (frase(/No tests found/, texto)) out.push({ corredor: 'jest', n: 0 });
  // dotnet test: «Total tests: N», «Passed! - Failed: 0, Passed: 5, Skipped: 0, Total: 5» o «Test summary: total: 5»;
  // sin pruebas, en inglés o en castellano, y con un filtro que no coincide con ninguna
  const dotnet = todos(/(?:Total tests:|\bTotal:|Test summary: total:)\s*(\d+)/g, texto);
  if (dotnet.length) out.push({ corredor: 'dotnet', n: suma(dotnet) });
  else if (frase(/No test is available|No test matches the given testcase filter|No hay ninguna prueba disponible|Ninguna prueba coincide con el filtro/i, texto)) out.push({ corredor: 'dotnet', n: 0 });
  // pytest
  const pytest = todos(/^=+ [^\n]*?\b(\d+) passed\b[^\n]* in [\d.]+s\b/gm, texto);
  if (pytest.length) out.push({ corredor: 'pytest', n: suma(pytest) });
  else if (frase(/\bno tests ran\b/, texto)) out.push({ corredor: 'pytest', n: 0 });
  // go test: una línea por paquete
  // (con tab entre las columnas; sin tab, sólo si el comando es `go test`)
  const paquetes = texto.split('\n').filter((l) => /^(?:ok|\?|FAIL)\s+\S+/.test(l) && (/\t/.test(l) || esGo));
  if (paquetes.length) {
    const conPruebas = paquetes.filter((l) => /^ok\s/.test(l) && !/\[no tests to run\]/.test(l)).length;
    const corridas = /^(?:=== RUN|--- (?:PASS|FAIL))/m.test(texto);
    out.push({ corredor: 'go', n: conPruebas || (corridas ? 1 : 0), porPartes: true });
  }
  return out;
}

/** Cuántas pruebas corrió el comando, según su salida: un número, `0` (ninguna) o `null` (no se sabe). */
function cuantasPruebas(salida, comando, { entera = false } = {}) {
  const texto = String(salida || '').replace(ANSI, '').replace(/\r\n?/g, '\n');
  const r = resumenes(texto, { esGo: /\bgo\s+test\b/.test(String(comando || '')), comando });
  if (!r.length) return null;
  const n = suma(r.map((x) => x.n));
  // recortada: un cero que sale de sumar partes (los paquetes de go, varias corridas de node) puede haber perdido las
  // primeras, que tenían pruebas. Se mide lo guardado tal cual, con colores y \r: lo que se recorta son esos caracteres
  if (n === 0 && !entera && String(salida || '').length >= TOPE && r.some((x) => x.porPartes || x.corredor === 'node')) return null;
  return n;
}

module.exports = { cuantasPruebas, TOPE };
