'use strict';
// brake-clock-declared.test.js — la tabla de frenos dice el reloj de cada freno que corre con el reloj común (U10, del
// informe de unificación del 12/12: «un solo reloj para los guiones»).
//
// 🔴 POR QUÉ EXISTE. El reloj común de los frenos es skills/tycon-pipeline/scripts/lib/gate-clock.js (`vigilar`): el
// análisis corre en un hilo y, si no decide a tiempo, el freno lo dice y el comando no corre. La tabla de frenos
// (scripts/setup/hook-failure-policy.json, `reloj_propio_ms`) es lo que leen la matriz de fallas y la prueba que compara
// cada reloj con el corte de la herramienta. Al 12/12 seis frenos que ya corrían con el reloj común figuraban sin reloj
// (null): esa comparación no los miraba, y un timeout del instalador más corto que su reloj pasaba sin aviso.
//
// LA REGLA. Para cada freno de la tabla que es un guion de Node con `vigilar(`, `reloj_propio_ms` es el tope por defecto
// de su llamada, en milisegundos: el segundo argumento de `segundosDelReloj(…)`, 20 s si no lo lleva, o el del freno de
// escrituras (50 s) si la llamada no dice `segundos`.
//
// Correr: node --test scripts/tests/brake-clock-declared.test.js

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const POLICY = require(path.join(ROOT, 'scripts', 'setup', 'hook-failure-policy.json'));
const RELOJ = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'gate-clock.js'));

/** El guion de un renglón de la tabla, o null si no es de Node o no está en este repo. */
function guionDe(freno) {
  if (!/\.js$/.test(freno.guion)) return null;
  const candidatos = [];
  if (freno.spec && freno.spec.startsWith('@tcg:')) candidatos.push(path.join(ROOT, 'scripts', 'hooks', freno.spec.slice(5)));
  else if (freno.spec) candidatos.push(path.join(ROOT, 'skills', freno.spec));
  candidatos.push(path.join(ROOT, 'scripts', 'hooks', freno.guion));
  return candidatos.find((f) => fs.existsSync(f)) || null;
}

/** El tope por defecto del reloj común en el guion, en ms; null si el guion no corre con él. */
function relojDelGuion(texto) {
  const i = texto.search(/\bvigilar\(\s*\{/);
  if (i < 0) return null;
  const llamada = texto.slice(i, texto.indexOf('})', i) + 2);
  if (!/\bsegundos\s*:/.test(llamada)) return RELOJ.segundosDelFrenoDeEscrituras({}) * 1000;
  const m = /segundosDelReloj\([^,()]*(?:\([^()]*\))?[^,()]*(?:,\s*(\d+))?\s*\)/.exec(llamada);
  assert.ok(m, `no supe leer el tope de la llamada: ${llamada.slice(0, 200)}`);
  return (m[1] ? Number(m[1]) : RELOJ.segundosDelReloj(undefined)) * 1000;
}

// T1 FrenoConElRelojComun_DeclaraSuReloj
// 🔴 Falla con: un freno que corre con vigilar() y figura en la tabla sin reloj, o con otro.
test('T1 FrenoConElRelojComun_DeclaraSuReloj @U10 — la tabla dice el reloj de cada freno que corre con el reloj común', () => {
  const vistos = [];
  const mal = [];
  for (const freno of POLICY.frenos) {
    const f = guionDe(freno);
    if (!f) continue;
    const ms = relojDelGuion(fs.readFileSync(f, 'utf8'));
    if (ms === null) continue;
    vistos.push(freno.guion);
    if (freno.reloj_propio_ms !== ms) mal.push(`${freno.guion} (${freno.matcher || freno.evento}): la tabla dice ${freno.reloj_propio_ms}, corre con ${ms}`);
  }
  assert.ok(vistos.length >= 8, `pocos frenos con el reloj común: ${vistos.join(', ')}`);
  assert.deepStrictEqual(mal, [], `la tabla de frenos no dice su reloj:\n${mal.join('\n')}`);
});
