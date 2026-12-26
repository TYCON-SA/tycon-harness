'use strict';
/**
 * console-write-advice.test.js — los carteles del freno de escrituras no enseñan a escribir por consola.
 *
 * POR QUÉ. Decisión 285 del dueño: nadie escribe archivos por consola. Medido en 60 días de ejecuciones: después de un
 * freno de «historia escrita por consola», el modelo fue a la herramienta de editar en el comando siguiente sólo una vez
 * de cada tres, y tres de cada diez probaron otra forma de consola. Los propios carteles le mostraban esa forma: un
 * heredoc a un intérprete, un `cat >` con una variable, un `cat > /tmp/… <<'EOF'`, y que los `.md` pasaban «sin
 * fricción» por la consola. Los pasos del pipeline también le daban el JSON por la entrada con un heredoc.
 *
 * QUÉ MIDE. Cada cartel nombra la herramienta de editar de las dos herramientas (Edit o Write, y apply_patch en Codex) y
 * no trae ninguna receta de escritura por consola. Los pasos que arman un JSON lo pasan como archivo. El bloque de nombres
 * del CLAUDE.md dice qué herramienta escribe archivos, en Claude Code y en Codex. Lo que el freno decide no se mira acá:
 * eso lo cuidan sus suites; esto mira sólo el texto.
 *
 * Correr:   node --test skills/tycon-pipeline/scripts/tests/console-write-advice.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const LIB = path.join(__dirname, '..', 'lib');
const RAIZ = path.join(__dirname, '..', '..', '..', '..');
const leer = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');

// las recetas de escritura por consola que un cartel no puede mostrar
const RECETAS = [
  [/<<\s*['"]?[A-Z]+['"]?/, 'un heredoc'],
  [/\bcat\s+>/, '`cat >`'],
  [/\b(python3?|node)\s+-\s/, 'un intérprete por la entrada'],
  [/\bpython3?\s+-\s+"<ruta>"/, 'un guion que recibe la ruta por argumento'],
  [/sin fricción/, '«sin fricción» por la consola'],
  [/SP=\/ruta/, 'una variable con la ruta para escribir por consola'],
];

function sinRecetas(texto, nombre) {
  for (const [re, que] of RECETAS) assert.doesNotMatch(texto, re, `${nombre}: enseña ${que}`);
}

test('T1 «historia escrita por consola» nombra la herramienta de editar y no enseña otra forma de consola', () => {
  // 🔴 mutación: volver a la receta `python - "<ruta>" <<'PY'` con `sys.argv[1]`
  const sg = require(path.join(LIB, 'story-gate.js'));
  const t = sg.storyByConsoleMessage(['/repo/specs/story-1.md'], 'Bash');
  assert.match(t, /HISTORIA ESCRITA POR CONSOLA/);
  assert.match(t, /Edit o Write/);
  assert.match(t, /apply_patch/);
  assert.match(t, /update-story-status/, 'el comando del orquestador para el estado sigue');
  sinRecetas(t, 'historia');
});

test('T2 la constancia nombrada en un texto se escribe a un archivo con la herramienta de editar', () => {
  // 🔴 mutación: volver a `cat > /tmp/cuerpo.md <<'EOF'`
  const sg = require(path.join(LIB, 'story-gate.js'));
  const t = sg.blockMessage({ kind: 'control-approvals' }, { filePath: '/repo/.tycon/control-changes/a.json', via: 'Bash' });
  assert.match(t, /--body-file/);
  assert.match(t, /Edit o Write/);
  assert.match(t, /apply_patch/);
  sinRecetas(t, 'constancia');
});

test('T3 «no pude resolver la ruta» manda a la herramienta de editar, sin `cat >` con una variable', () => {
  // 🔴 mutación: volver a `D=/ruta/de/la/carpeta; cat > "$D/x"` como salida
  const bt = require(path.join(LIB, 'bash-gate-targets.js'));
  const sinResolver = bt.mensajeRutaSinResolver({ raw: '$D/x', sinResolver: ['D'] }, 'Bash');
  const sinSeguir = bt.mensajeCarpetaSinSeguir({ raw: 'x' }, 'Bash');
  for (const [nombre, t] of [['ruta sin resolver', sinResolver], ['carpeta sin seguir', sinSeguir]]) {
    assert.match(t, /NO PUDE RESOLVER LA RUTA/);
    assert.match(t, /Edit o Write/, `${nombre}: no nombra la herramienta de editar`);
    assert.match(t, /apply_patch/, `${nombre}: no nombra la de Codex`);
    sinRecetas(t, nombre);
  }
});

test('T4 «edición invisible» no dice que el resto pasa por la consola, en Claude Code ni en Codex', () => {
  // 🔴 mutación: volver a «El resto —`.md`, configuración…— sigue pasando por Bash sin fricción»
  const lv = require(path.join(LIB, 'ledger-visible.js'));
  const opts = { sinResolver: [{ file: '/repo/a.js', vars: ['D'] }] };
  const claude = lv.mensaje(['/repo/a.js'], '1.1', opts);
  const codex = lv.mensaje(['/repo/a.js'], '1.1', { ...opts, codex: true });
  assert.match(claude, /Edit o Write/);
  assert.match(codex, /apply_patch/);
  sinRecetas(claude, 'edición invisible (Claude Code)');
  // en Codex el parche va en un heredoc: es la forma de su herramienta de editar, y se queda
  for (const [re, que] of RECETAS.slice(1)) assert.doesNotMatch(codex, re, `edición invisible (Codex): enseña ${que}`);
});

test('T5 los pasos pasan el JSON como archivo, no por la entrada con un heredoc', () => {
  // 🔴 mutación: volver a `--data - … <<'JSON'` en el paso 4 o a `--findings <array.json | ->` en el paso 9
  const paso4 = leer('skills/tycon-pipeline/steps/step-04-approve-plan.md');
  const paso9 = leer('skills/tycon-pipeline/steps/step-09-findings.md');
  assert.doesNotMatch(paso4, /--data -(\s|$)/, 'paso 4: el JSON va por la entrada');
  assert.doesNotMatch(paso4, /<<'JSON'/, 'paso 4: un heredoc');
  assert.match(paso4, /mockup\.js render --data <modelo\.json>/);
  assert.match(paso4, /visual-plan\.js render[\s\S]{0,40}--data <plan\.json>/);
  assert.doesNotMatch(paso9, /--findings <array\.json \| ->/, 'paso 9: los hallazgos por la entrada');
  assert.match(paso9, /--findings <array\.json>/);
  assert.match(leer('skills/tycon-create-story/first-time.md'), /JSON en tu carpeta temporal[^\n]*\n?[^\n]*herramienta de editar/);
  // 🔴 mutación: volver a «guarda el JSON … en otro archivo» sin decir con qué herramienta en el paso 8
  assert.match(leer('skills/tycon-pipeline/steps/step-08-adversarial-pass.md'),
    /guarda el JSON que devolvió la herramienta\s+en otro archivo de su carpeta temporal, tal cual y con la herramienta de editar \(Write\)/);
});

test('T6 el bloque de nombres del CLAUDE.md dice qué herramienta escribe archivos, en las dos herramientas', () => {
  // 🔴 mutación: sacar el renglón de un bloque (Codex no lee el de Claude Code)
  const claude = leer('claude-md-blocks/tool-names.md');
  const codex = leer('claude-md-blocks/names/tool-names.codex.md');
  assert.match(claude, /^\| Escribir o cambiar un archivo[^|]*nunca por consola \| `Edit` · `Write` \|$/m);
  assert.match(codex, /^\| Escribir o cambiar un archivo[^|]*nunca por consola \| `apply_patch` \|$/m);
});
