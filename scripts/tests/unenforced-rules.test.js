#!/usr/bin/env node
/**
 * unenforced-rules.test.js — el censo de reglas escritas que nada hace cumplir.
 *
 * Cada caso arma un arnés de juguete en una carpeta temporal: guías con «nunca» y «siempre», y los frenos, pruebas,
 * revisores y herramientas que las nombran. El censo tiene que contar la regla una vez, ver la evidencia que existe y
 * no ver la que no existe.
 *
 * 🔴 Las mutaciones que más pesan: T2 (contar como control un archivo nombrado que no existe, o un identificador que
 * ningún ejecutable cita), T3 (contar lo que está en un bloque de código, en un comentario o en una traducción) y T7
 * (que «no medido» salga 0).
 *
 * Correr: node --test scripts/tests/unenforced-rules.test.js
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const TOOL = path.join(ROOT, 'scripts', 'tools', 'unenforced-rules.js');
const { censo } = require(TOOL);

function arbol(t, archivos) {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'unenforced-rules-'));
  t.after(() => fs.rmSync(r, { recursive: true, force: true }));
  for (const [rel, texto] of Object.entries(archivos)) {
    fs.mkdirSync(path.dirname(path.join(r, rel)), { recursive: true });
    fs.writeFileSync(path.join(r, rel), texto);
  }
  return r;
}

const reglaDe = (c, fragmento) => c.detalle.find((x) => x.regla.includes(fragmento));

test('T1 una regla cuyo párrafo nombra un freno que existe queda con freno', (t) => {
  const r = arbol(t, {
    'guides/a.md': 'Nunca empujes a main.\nLo frena `scripts/hooks/push-guard.js` al empujar.\n',
    'scripts/hooks/push-guard.js': '// freno\n',
  });
  const c = censo(r);
  assert.strictEqual(c.reglas, 1);
  assert.strictEqual(reglaDe(c, 'empujes').estado, 'con-freno-o-prueba');
  assert.deepStrictEqual(reglaDe(c, 'empujes').evidencias, [{ nombre: 'scripts/hooks/push-guard.js', tipo: 'freno' }]);
});

test('T2 lo nombrado que no existe no es evidencia: ni el archivo ni el identificador sin código', (t) => {
  const r = arbol(t, {
    'guides/a.md': [
      '- **NUNCA** borres la rama: `scripts/hooks/no-existe.js`.',
      '- Siempre firmá el commit (GIT-C9).',
      '- Siempre avisá antes (GIT-C4).',
      '',
    ].join('\n'),
    'scripts/hooks/git-guard.sh': '# GIT-C4 frena\n',
  });
  const c = censo(r);
  assert.strictEqual(c.reglas, 3);
  assert.strictEqual(reglaDe(c, 'borres').estado, 'sin-nada');
  assert.strictEqual(reglaDe(c, 'firmá').estado, 'sin-nada');
  assert.deepStrictEqual(reglaDe(c, 'avisá').evidencias, [{ nombre: 'GIT-C4', tipo: 'freno' }]);
});

test('T3 no cuenta código, comentarios, traducciones ni las formas que no son absolutas', (t) => {
  const r = arbol(t, {
    'guides/a.md': [
      '```bash',
      '# nunca esto',
      '```',
      '<!-- siempre esto otro -->',
      '<!--',
      'nunca en un comentario largo',
      '-->',
      'Casi siempre anda. No siempre conviene. Como siempre. Casi nunca falla. Cuenta los «nunca» y los `siempre`.',
      'La única que vale: nunca sin permiso.',
      '',
    ].join('\n'),
    'guides/a.en.md': 'Never mind: nunca en la traducción.\n',
  });
  const c = censo(r);
  assert.strictEqual(c.archivos, 1);
  assert.deepStrictEqual(c.detalle.map((x) => x.regla), ['La única que vale: nunca sin permiso.']);
});

test('T4 el tipo sale de la carpeta y el nombre solo alcanza: prueba, revisor, herramienta', (t) => {
  const r = arbol(t, {
    'guides/a.md': [
      '- Nunca A: lo cubre `a.test.js`.',
      '- Nunca B: lo mira `mi-revisor`.',
      '- Nunca C: lo cuenta `contar.js`.',
      '- Nunca D: nada.',
      '',
    ].join('\n'),
    'scripts/tests/a.test.js': '',
    'agents/mi-revisor.md': '---\nname: mi-revisor\n---\n',
    'scripts/tools/contar.js': '',
  });
  const c = censo(r);
  assert.strictEqual(reglaDe(c, 'Nunca A').estado, 'con-freno-o-prueba');
  assert.strictEqual(reglaDe(c, 'Nunca B').estado, 'solo-revisor');
  assert.strictEqual(reglaDe(c, 'Nunca C').estado, 'solo-herramienta');
  assert.strictEqual(reglaDe(c, 'Nunca D').estado, 'sin-nada');
  assert.strictEqual(c.sinFrenoNiPrueba, 3);
  assert.strictEqual(c.porcentajeSinFrenoNiPrueba, 75);
});

test('T5 el título de la sección cuenta: una sección sobre una pieza la nombra ahí', (t) => {
  const r = arbol(t, {
    'guides/a.md': '## scripts/ci/gate.js\n\nLo que no se midió nunca sale verde.\n\n## Otra\n\nNunca suelto.\n',
    'scripts/ci/gate.js': '',
  });
  const c = censo(r);
  assert.strictEqual(reglaDe(c, 'verde').estado, 'con-freno-o-prueba');
  assert.strictEqual(reglaDe(c, 'suelto').estado, 'sin-nada');
});

test('T6 marcada: en mayúsculas, en negrita o al principio; no a mitad de la oración', (t) => {
  const r = arbol(t, {
    'guides/a.md': [
      '- NUNCA uno.',
      '- Hacé **siempre** dos.',
      '- Siempre tres.',
      '- La pieza nunca cuatro.',
      '',
    ].join('\n'),
  });
  const c = censo(r);
  assert.deepStrictEqual(c.detalle.map((x) => x.marcada), [true, true, true, false]);
  assert.strictEqual(c.marcadas, 3);
  assert.strictEqual(c.marcadasSinFrenoNiPrueba, 3);
});

test('T7 la consola: resumen, informe que no nombra las integraciones, --extra y «no medido» con salida 2', (t) => {
  const r = arbol(t, {
    'claude-md-blocks/b.md': '- **NUNCA** pegues lo que vive en un archivo.\n',
    'packs/go/guides/g.md': 'Siempre con contexto.\n',
    'plantillas/CLAUDE.md': 'Nunca sin la historia.\n',
    'guides/integrations/horas.md': 'Nunca sin MarcaDeHoras.\n',
    'guides/c.md': '- Nunca en Acmehub sin `integrations/acmehub/scripts/x.js`.\n',
    'integrations/acmehub/integration.json': '{ "name": "acmehub", "kind": "platform" }\n',
  });
  const extra = path.join(r, 'fuera', 'CLAUDE.md');
  fs.mkdirSync(path.dirname(extra));
  fs.writeFileSync(extra, 'Nunca sin turno.\n');
  const md = path.join(r, 'informe.md');
  const p = spawnSync(process.execPath, [TOOL, '--root', r, '--extra', extra, '--md', md], { encoding: 'utf8' });
  assert.strictEqual(p.status, 0, p.stderr);
  assert.match(p.stdout, /6 oraciones con «nunca» o «siempre» .* en 6 archivos/);
  assert.match(p.stdout, /sin freno ni prueba: 6 de 6 \(100 %\)/);
  const informe = fs.readFileSync(md, 'utf8');
  assert.match(informe, /`claude-md-blocks\/b\.md:1` \| ✱ \|/);
  assert.match(informe, /Nunca sin turno/);
  // una guía de integración nombra su herramienta: el informe, que vive en el núcleo, la cuenta sin nombrarla
  assert.match(informe, /\| las guías de integraciones \(1 archivos; .*\) \| 1 \| 1 \| 1 \|/);
  assert.doesNotMatch(informe, /MarcaDeHoras|horas\.md/);
  // en las demás, el nombre de una integración se tapa; la ruta a su carpeta queda, porque lleva al archivo
  assert.match(informe, /Nunca en ‹integración› sin `integrations\/acmehub\/scripts\/x\.js`/);

  const vacio = arbol(t, { 'README.md': 'nunca\n' });
  const q = spawnSync(process.execPath, [TOOL, '--root', vacio], { encoding: 'utf8' });
  assert.strictEqual(q.status, 2);
  assert.match(q.stderr, /NO MEDIDO/);
  const s = spawnSync(process.execPath, [TOOL, '--root', path.join(vacio, 'no-esta')], { encoding: 'utf8' });
  assert.strictEqual(s.status, 2);
});

test('T8 sobre el arnés de verdad mide y encuentra controles', () => {
  const c = censo(ROOT);
  assert.ok(c.archivos > 20, `archivos: ${c.archivos}`);
  assert.ok(c.reglas > 100, `reglas: ${c.reglas}`);
  assert.ok(c.cuenta['con-freno-o-prueba'] > 0);
  assert.ok(c.cuenta['sin-nada'] > 0);
});

test('T9 la marca «no es pauta» saca del censo las reglas de su párrafo, y sólo las de ése', (t) => {
  const r = arbol(t, {
    'guides/a.md': [
      'Al mirar el árbol vas a ver, **siempre**: <!-- censo: no es pauta -->',
      '',
      '- La pieza nunca imprime una ruta.',
      '  Lo dice su cabecera. <!-- censo: no es pauta -->',
      '- NUNCA empujes a main.',
      '',
      '<!-- censo: no es pauta -->',
      'Siempre firmá.',
      '',
    ].join('\n'),
  });
  const c = censo(r);
  // la marca vale en el párrafo donde está, aunque esté en su segundo renglón; sola en un renglón no marca nada
  assert.deepStrictEqual(c.detalle.map((x) => x.regla), ['- NUNCA empujes a main.', 'Siempre firmá.']);
  assert.strictEqual(c.reglas, 2);
  assert.strictEqual(c.noEsPauta, 2);
  assert.deepStrictEqual(c.detalleNoEsPauta.map((x) => `${x.archivo}:${x.linea}`), ['guides/a.md:1', 'guides/a.md:3']);
  const p = spawnSync(process.execPath, [TOOL, '--root', r], { encoding: 'utf8' });
  assert.match(p.stdout, /no cuentan: 2 marcadas «no es pauta» en su guía/);
});

test('T10 la zona de los comentarios: cuenta las reglas de los comentarios del código, no las de las cadenas ni las del código', (t) => {
  const r = arbol(t, {
    'scripts/hooks/push-guard.js': [
      '#!/usr/bin/env node',
      '/**',
      ' * push-guard.js — el freno de los empujes.',
      ' * Nunca deja empujar a main.',
      ' * Sale 0 y nunca frena lo que no es un empuje.',
      ' */',
      "const aviso = 'nunca en una cadena';",
      'const siempre = 1; // casi siempre llega vacío',
      '',
    ].join('\n'),
    'scripts/ci/check.sh': '#!/usr/bin/env bash\n# SIEMPRE corre en la CI\necho "nunca en el código"\n',
    'scripts/tests/push-guard.test.js': '// cada caso arma su casa y siempre la borra\n',
    'scripts/tools/README.md': 'Nunca se cuenta un markdown de una carpeta de código.\n',
    'guides/a.md': 'Nunca empujes a main.\n',
  });
  const { censoDeComentarios } = require(TOOL);
  const c = censoDeComentarios(r);
  assert.strictEqual(c.zona, 'comment');
  assert.strictEqual(c.archivos, 3, 'los tres archivos de código; ni el markdown ni la guía');
  assert.strictEqual(c.reglas, 4, JSON.stringify(c.detalle, null, 1));
  assert.ok(!c.detalle.some((x) => /cadena|código|casi siempre|markdown|empujes/.test(x.regla)), 'ni la cadena, ni el código, ni la forma que no es absoluta, ni el markdown');
  const de = (fragmento) => c.detalle.find((x) => x.regla.includes(fragmento));
  assert.strictEqual(de('deja empujar').marcada, true, 'al principio de la oración');
  assert.strictEqual(de('nunca frena').marcada, false, 'a mitad de la oración');
  assert.strictEqual(de('corre en la CI').marcada, true, 'en mayúsculas');
  assert.strictEqual(de('deja empujar').linea, 4, 'el renglón de la oración, no el del principio del párrafo');
  assert.strictEqual(de('nunca frena').linea, 5);
  assert.deepStrictEqual(c.porTipo, { freno: { reglas: 3, marcadas: 2 }, prueba: { reglas: 1, marcadas: 0 } });
  assert.deepStrictEqual(c.porArchivo.map((a) => [a.archivo, a.reglas]), [['scripts/hooks/push-guard.js', 2], ['scripts/ci/check.sh', 1], ['scripts/tests/push-guard.test.js', 1]]);
});

test('T11 la zona de los comentarios por consola: el resumen, el informe, una zona que no existe y «no medido» sin código', (t) => {
  const r = arbol(t, { 'scripts/hooks/a.js': '// Nunca frena dos veces.\n// El informe sale siempre.\n' });
  const correr = (...args) => spawnSync(process.execPath, [TOOL, '--root', r, ...args], { encoding: 'utf8' });

  const res = correr('--zone', 'comment');
  assert.strictEqual(res.status, 0, res.stderr);
  assert.match(res.stdout, /censo de reglas en los comentarios del código: 2 oraciones/);
  assert.match(res.stdout, /por carpeta: freno 2 \(1 marcadas\)/);
  assert.match(res.stdout, /los que más tienen: scripts\/hooks\/a\.js 2/);

  const md = path.join(r, 'informe.md');
  assert.strictEqual(correr('--zone', 'comment', '--md', md).status, 0);
  const texto = fs.readFileSync(md, 'utf8');
  assert.match(texto, /\| `scripts\/hooks\/a\.js` \| 2 \| 1 \|/);
  assert.match(texto, /\| `scripts\/hooks\/a\.js:1` \| Nunca frena dos veces\. \|/);

  const json = JSON.parse(correr('--zone', 'comment', '--json').stdout);
  assert.strictEqual(json.reglas, 2);

  const otra = correr('--zone', 'codigo');
  assert.strictEqual(otra.status, 2);
  assert.match(otra.stderr, /NO MEDIDO: no conozco la zona «codigo»/);

  const vacio = arbol(t, { 'guides/a.md': 'Nunca empujes.\n' });
  const sinCodigo = spawnSync(process.execPath, [TOOL, '--root', vacio, '--zone', 'comment'], { encoding: 'utf8' });
  assert.strictEqual(sinCodigo.status, 2, 'sin código no es «cero reglas»');
  assert.match(sinCodigo.stderr, /NO MEDIDO: no hay archivos de código/);
});

test('T12 la zona de los comentarios sobre el arnés de verdad mide', () => {
  const { censoDeComentarios } = require(TOOL);
  const c = censoDeComentarios(ROOT);
  assert.ok(c.archivos > 100, `archivos de código: ${c.archivos}`);
  assert.ok(c.reglas > 0 && c.marcadas <= c.reglas);
  assert.ok(c.porTipo.freno && c.porTipo.freno.reglas > 0, 'los ganchos y la CI tienen reglas en sus comentarios');
});

test('T13 la zona de los comentarios: un comentario al final de un renglón con código es una regla sola', (t) => {
  const r = arbol(t, {
    'scripts/hooks/a.js': [
      'const a = 1; // nunca vacío',
      'const b = 2; // siempre un número',
      '// Nunca frena dos veces',
      '// y sigue en este renglón.',
      'x(); /* siempre con su motivo */',
      '',
    ].join('\n'),
    'scripts/ci/b.sh': 'x=1 # nunca vacío\ny=2 # siempre un número\n# Nunca lo apaga\n',
  });
  const { censoDeComentarios } = require(TOOL);
  const c = censoDeComentarios(r);
  const de = (archivo) => c.detalle.filter((x) => x.archivo === archivo).map((x) => [x.linea, x.regla]);
  assert.deepStrictEqual(de('scripts/hooks/a.js'), [[1, 'nunca vacío'], [2, 'siempre un número'], [3, 'Nunca frena dos veces y sigue en este renglón.'], [5, 'siempre con su motivo']]);
  assert.deepStrictEqual(de('scripts/ci/b.sh'), [[1, 'nunca vacío'], [2, 'siempre un número'], [3, 'Nunca lo apaga']]);
});
