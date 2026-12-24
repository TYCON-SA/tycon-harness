#!/usr/bin/env node
/**
 * ui-readability.test.js — la pantalla se revisa con ojos de usuario.
 *
 * Qué cubre: una pantalla puede pasar todos los controles y aun así ser «inentendible» para quien la
 * usa. Si la revisión de legibilidad sólo lee la guía del tester, sus marcas se resuelven reescribiendo la guía y el
 * texto malo sigue en la pantalla.
 *
 *   T1 story de pantalla sin `<clave>-legibilidad-ui.md` → `--check` falla nombrando el archivo
 *   T2 veredicto MARCAS / sin `captures:` / `screens:` incompleto → falla; el archivo completo pasa
 *   T3 una marca citada que sigue en la pantalla (literal o mensaje armado) → falla; `keep:` la deja y se imprime
 *   T4 story sin pantalla → no se exige nada
 *   T6 el banco del validador trae los dos casos de VAL-W16
 *   T7 el cierre del paso 8 muestra las capturas antes de pedir el commit
 *   T8 `visibleTexts` saca los textos visibles y deja afuera el código
 *   T9 VAL-W16 existe en el validador y el catálogo, y no auto-continúa en el paso 1
 *
 * El ejemplo es inventado a propósito (facturas): lo que se publica no lleva el rubro de un cliente.
 * Correr: node --test skills/tycon-pipeline/scripts/tests/ui-readability.test.js < /dev/null
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
// la ruta de Windows: con / dentro de un comando, y comparada como ruta en lo que imprime
const { shellPath } = require('../../../../scripts/tests/lib/shell-path.js');
const { hasPath } = require('../../../../scripts/tests/lib/path-forms.js');

const SK = path.join(__dirname, '..');
const RAIZ = path.join(SK, '..', '..', '..');
const QA = path.join(SK, 'qa-guide.js');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-readability-'));
process.on('exit', () => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* nada */ } });
// HOME falso: gates.log, marcadores y aprobaciones viven bajo el home.
const HOME = path.join(TMP, 'casa');
fs.mkdirSync(path.join(HOME, '.claude', '.tycon-pipeline', 'active'), { recursive: true });

let mundos = 0;
// mundo — un repo git propio en su carpeta padre propia (la matriz mira vecinos).
function mundo() {
  const repo = path.join(TMP, `m${++mundos}`, 'repo');
  fs.mkdirSync(path.join(repo, '.advisors', 'dod-runtime'), { recursive: true });
  spawnSync('git', ['init', '-q', '-b', 'trabajo', repo], { stdio: 'ignore' });
  return repo;
}
function escribir(file, txt) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, txt); }

// story — una story de un AC en llano; `archivos` va a files_to_modify.
function story(repo, archivos) {
  const p = path.join(repo, 'specs', 'stories', 'story-1.1-x.md');
  escribir(p, [
    '---', 'epic: 1', 'story: "1.1"', 'title: "La lista de facturas"', 'status: in-progress',
    'files_to_modify:', ...archivos.map((a) => `  - ${a}`), '---', '', '# Story 1.1', '',
    '## Acceptance Criteria', '', '1. **Given** un cliente con facturas **When** abre la lista **Then** ve cuántas le faltan pagar.', '',
    '### Tests', '', '| # | Test | AC | Nivel | Escenario | Resultado esperado |', '|---|---|---|---|---|---|',
    '| T1 | `ListaDeFacturas_MuestraPendientes` | 1 | e2e | x | y |', '',
  ].join('\n'));
  return p;
}
// guía lista: la guía HTML, pasos en llano + legibilidad de la guía OK (así lo único que puede fallar es lo nuevo).
function guiaLista(repo, legibilidad = 'veredicto: OK\n') {
  const qa = path.join(repo, 'specs', 'qa');
  escribir(path.join(qa, 'story-1.1-x-guia-qa.html'), '<!doctype html><title>guía</title>\n');
  escribir(path.join(qa, '1.1-pasos.md'), 'Usuario por defecto: cliente\n\n## AC 1\nAbrir la lista de facturas.\n→ Ver cuántas faltan pagar.\n');
  escribir(path.join(qa, '1.1-legibilidad.md'), legibilidad);
  return qa;
}
const UI_OK = (screens) => `veredicto: OK\nscreens:\n${screens.map((s) => `  - ${s}`).join('\n')}\ncaptures: ninguna — sin E2E en esta prueba\n`;

function check(storyPath) {
  const env = { ...process.env, HOME };
  delete env.NODE_TEST_CONTEXT; // vacía no es borrada: dentro de node --test cambia cómo sale el hijo
  const r = spawnSync('node', [QA, '--story', storyPath, '--check'], { encoding: 'utf8', input: '', env });
  return { rc: r.status, out: `${r.stdout}\n${r.stderr}` };
}

test('T1 UiReadability_StoryConPantalla_ExigeArchivo', () => {
  const repo = mundo();
  escribir(path.join(repo, 'src', 'components', 'Facturas.tsx'), 'export const F = () => <p>Te faltan pagar 2 facturas.</p>;\n');
  const s = story(repo, ['src/components/Facturas.tsx']);
  guiaLista(repo);
  const r = check(s);
  assert.strictEqual(r.rc, 2, r.out);
  assert.ok(hasPath(r.out, 'specs/qa/1.1-legibilidad-ui.md'), r.out);
});

test('T2 UiReadability_VeredictoMarcas_BloqueaEnLaPantalla', () => {
  const repo = mundo();
  escribir(path.join(repo, 'src', 'components', 'Facturas.tsx'), 'export const F = () => <p>Te faltan pagar 2 facturas.</p>;\n');
  escribir(path.join(repo, 'src', 'components', 'Detalle.tsx'), 'export const D = () => <h2>Detalle de la factura</h2>;\n');
  const s = story(repo, ['src/components/Facturas.tsx', 'src/components/Detalle.tsx']);
  const qa = guiaLista(repo);
  const ui = path.join(qa, '1.1-legibilidad-ui.md');
  const ambas = ['src/components/Facturas.tsx', 'src/components/Detalle.tsx'];

  escribir(ui, UI_OK(ambas).replace('veredicto: OK', 'veredicto: MARCAS'));
  let r = check(s);
  assert.strictEqual(r.rc, 2, r.out);
  assert.match(r.out, /en la pantalla/i, r.out);

  escribir(ui, UI_OK(ambas).replace(/captures:.*\n/, ''));
  r = check(s);
  assert.strictEqual(r.rc, 2, r.out);
  assert.match(r.out, /captures:/, r.out);

  escribir(ui, UI_OK(['src/components/Facturas.tsx']));
  r = check(s);
  assert.strictEqual(r.rc, 2, r.out);
  assert.match(r.out, /Detalle\.tsx/, r.out);

  // Una captura nombrada que no existe frena.
  escribir(ui, UI_OK(ambas).replace(/captures:.*\n/, 'captures:\n  - /no/existe/01-lista.png\n'));
  r = check(s);
  assert.strictEqual(r.rc, 2, r.out);
  assert.match(r.out, /01-lista\.png/, r.out);

  // Control positivo: con el archivo completo, pasa (si no, las de arriba no prueban nada).
  escribir(ui, UI_OK(ambas));
  r = check(s);
  assert.strictEqual(r.rc, 0, r.out);

  // Las formas que un revisor escribe de verdad también pasan:
  // la lista en una línea con comillas invertidas, y el veredicto en negrita.
  escribir(ui, '**veredicto**: OK\nscreens: `src/components/Facturas.tsx`, `src/components/Detalle.tsx`\ncaptures: ninguna — sin E2E en esta prueba\n');
  r = check(s);
  assert.strictEqual(r.rc, 0, r.out);
});

test('T11 UiTexts_CasosDelPaseAdversarial', () => {
  const ui = require('../lib/ui-texts.js');
  const textos = (src) => ui.visibleTexts(src).map((t) => t.text);
  // JSX dentro de una expresión (render condicional)
  assert.ok(textos('<div>{err && <p>Ocurrió un error al guardar</p>}</div>').includes('Ocurrió un error al guardar'));
  assert.ok(textos('<p>{ok ? <b>Todo salió bien</b> : null}</p>').includes('Todo salió bien'));
  // un mensaje en minúsculas no es una lista de clases CSS
  assert.ok(textos("setError('no se pudo guardar el cambio');").includes('no se pudo guardar el cambio'));
  assert.ok(!textos('<div className={cond ? "flex items-center" : "hidden md:block"} />').includes('flex items-center'));
  // una plantilla que cruza líneas
  assert.ok(textos('const m = `Error al guardar\n  el registro ahora`;').includes('Error al guardar el registro ahora'));
  // las entidades HTML se leen como la letra que ve el usuario
  assert.ok(textos('<p>Contrase&ntilde;a no v&aacute;lida</p>').includes('Contraseña no válida'));
  // la plantilla tiene que producir la cita ENTERA; una plantilla de puros huecos no produce nada
  assert.strictEqual(ui.quoteMatchesText('Tiene 1 facturas sin pagar', 'Tiene ${n} facturas sin pagar.'), true);
  assert.strictEqual(ui.quoteMatchesText('Tiene 1 facturas sin pagar desde marzo del año pasado', 'Tiene ${n} facturas'), false);
  assert.strictEqual(ui.quoteMatchesText('cualquier frase larga del revisor', '${a} ${b}'), false);
  // interpolación de Vue
  const tmp = fs.mkdtempSync(path.join(TMP, 'vue-'));
  const vue = path.join(tmp, 'Facturas.vue');
  fs.writeFileSync(vue, '<template>\n  <p>Tiene {{ n }} facturas pendientes</p>\n</template>\n');
  const hits = ui.whereInScreens('Tiene 1 facturas pendientes', [{ rel: 'Facturas.vue', abs: vue }]);
  assert.strictEqual(hits.length, 1, JSON.stringify(hits));
  // Una pantalla que no se puede leer no da la marca por resuelta: se dice.
  const nada = ui.whereInScreens('Tiene 1 facturas pendientes', [{ rel: 'NoEsta.vue', abs: path.join(tmp, 'NoEsta.vue') }]);
  assert.ok(nada.some((h) => h.unreadable), JSON.stringify(nada));

  // Ramas del extractor:
  assert.ok(textos('<p>Contrase&#241;a no v&#xE1;lida</p>').includes('Contraseña no válida'));   // entidades numéricas
  assert.ok(textos('<p>{"Pagar todas juntas"}</p>').includes('Pagar todas juntas'));             // {"texto"} es texto
  assert.ok(!textos('<p>{/* esto no lo ve nadie */}Pagar ahora</p>').some((t) => /nadie/.test(t)));  // comentario de JSX
  assert.ok(!textos("const a = './ruta/de/algo'; const b = '@empresa/paquete lindo';").length);     // rutas y paquetes
  // Seguridad: una entidad fuera de rango no tumba el candado; queda como está.
  assert.doesNotThrow(() => textos('<p>Valor raro &#x110000; y &#99999999; acá</p>'));
  // Seguridad: muchos huecos y una cita larga que no coincide terminan rápido (sin explosión de caminos).
  const huecos = Array.from({ length: 40 }, (_x, i) => `{v${i}}`).join(' ');
  const cita = Array.from({ length: 120 }, () => 'palabra').join(' ') + ' final';
  const t0 = Date.now();
  assert.strictEqual(ui.quoteMatchesText(cita, `Inicio ${huecos} fin del mensaje`), false);
  assert.ok(Date.now() - t0 < 1000, `tardó ${Date.now() - t0} ms`);
});

test('T12 UiReadability_PantallaDeclaradaQueNoEsta_Frena', () => {
  const repo = mundo();
  escribir(path.join(repo, 'src', 'components', 'Facturas.tsx'), 'export const F = () => <p>Te faltan pagar 2 facturas.</p>;\n');
  // files_to_create, files_to_modify y el File List cuentan; la que no está en el disco frena (no se puede revisar).
  const p = story(repo, ['src/components/Facturas.tsx']);
  fs.writeFileSync(p, fs.readFileSync(p, 'utf8')
    .replace('files_to_modify:', 'files_to_create:\n  - src/components/Nueva.tsx\nfiles_to_modify:')
    + '\n## Dev Agent Record\n\n### File List\n\n- src/components/Detalle.tsx\n');
  const qa = guiaLista(repo);
  escribir(path.join(qa, '1.1-legibilidad-ui.md'), UI_OK(['src/components/Facturas.tsx']));
  let r = check(p);
  assert.strictEqual(r.rc, 2, r.out);
  assert.match(r.out, /Nueva\.tsx/, r.out);
  assert.match(r.out, /Detalle\.tsx/, r.out);
  // Con las dos en el disco y leídas, pasa.
  escribir(path.join(repo, 'src', 'components', 'Nueva.tsx'), 'export const N = () => <h2>Factura nueva</h2>;\n');
  escribir(path.join(repo, 'src', 'components', 'Detalle.tsx'), 'export const D = () => <h2>Detalle de la factura</h2>;\n');
  escribir(path.join(qa, '1.1-legibilidad-ui.md'), UI_OK(['src/components/Facturas.tsx', 'src/components/Nueva.tsx', 'src/components/Detalle.tsx']));
  r = check(p);
  assert.strictEqual(r.rc, 0, r.out);

  // Una pantalla que está pero no se puede leer también frena, haya o no marcas. En Windows los
  // permisos de archivo no se pueden quitar así: se saltea con constancia.
  if (process.platform === 'win32') { console.log('# T12: sin chmod en Windows — el caso de la pantalla ilegible no se midió'); return; }
  const nueva = path.join(repo, 'src', 'components', 'Nueva.tsx');
  fs.chmodSync(nueva, 0o000);
  try {
    r = check(p);
    assert.strictEqual(r.rc, 2, r.out);
    assert.match(r.out, /Nueva\.tsx/, r.out);
  } finally { fs.chmodSync(nueva, 0o644); }
});

test('T14 UiReadability_ConfigDeAcompanantes_SeDice', () => {
  const repo = mundo();
  escribir(path.join(repo, 'src', 'components', 'Facturas.tsx'), 'export const F = () => <p>Te faltan pagar 2 facturas.</p>;\n');
  const s = story(repo, ['src/components/Facturas.tsx']);
  const qa = guiaLista(repo);
  escribir(path.join(qa, '1.1-legibilidad-ui.md'), UI_OK(['src/components/Facturas.tsx']));
  // Un repo acompañante declarado que no existe: las pantallas se buscan igual, pero se dice (no en silencio).
  escribir(path.join(repo, '.tycon', 'advisors.yaml'), 'evidence:\n  companion_repos:\n    - RepoQueNoExiste\n');
  let r = check(s);
  assert.strictEqual(r.rc, 0, r.out);
  assert.match(r.out, /RepoQueNoExiste/, r.out);
  if (process.platform === 'win32') { console.log('# T14: sin chmod en Windows — el yaml ilegible no se midió'); return; }
  const yaml = path.join(repo, '.tycon', 'advisors.yaml');
  fs.chmodSync(yaml, 0o000);
  try {
    r = check(s);
    assert.match(r.out, /no pude leer .*advisors\.yaml/i, r.out);
  } finally { fs.chmodSync(yaml, 0o644); }
});

test('T13 QaGuide_UiTexts_ListaPorPantalla', () => {
  const repo = mundo();
  escribir(path.join(repo, 'src', 'components', 'Facturas.tsx'), 'export const F = ({ n }) => <section className="p-4"><h2>Facturas del mes</h2><p>{`Te faltan pagar ${n} facturas.`}</p></section>;\n');
  const s = story(repo, ['src/components/Facturas.tsx']);
  const env = { ...process.env, HOME };
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync('node', [QA, '--story', s, '--ui-texts'], { encoding: 'utf8', input: '', env });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /## src\/components\/Facturas\.tsx/);
  assert.match(r.stdout, /- Facturas del mes/);
  assert.match(r.stdout, /- Te faltan pagar \$\{n\} facturas\./);
  assert.doesNotMatch(r.stdout, /p-4/);
});

test('T3 UiReadability_MarcaResueltaSoloEnGuia_Rechaza', () => {
  const repo = mundo();
  const tsx = path.join(repo, 'src', 'components', 'Facturas.tsx');
  const s = story(repo, ['src/components/Facturas.tsx']);
  const marca = '- «Tiene 1 facturas sin pagar» — no se entiende si es una o varias — resuelta en la guía\n';
  const qa = guiaLista(repo, `veredicto: OK\n${marca}`);
  escribir(path.join(qa, '1.1-legibilidad-ui.md'), UI_OK(['src/components/Facturas.tsx']));

  escribir(tsx, 'export const F = () => <p>Tiene 1 facturas sin pagar</p>;\n');
  let r = check(s);
  assert.strictEqual(r.rc, 2, r.out);
  assert.match(r.out, /Tiene 1 facturas sin pagar/, r.out);
  assert.match(r.out, /Facturas\.tsx/, r.out);

  // Mensaje armado: las partes fijas siguen en el código aunque el número salga de una variable.
  escribir(tsx, 'export const F = ({ n }) => <p>{`Tiene ${n} facturas sin pagar.`}</p>;\n');
  r = check(s);
  assert.strictEqual(r.rc, 2, r.out);
  assert.match(r.out, /Facturas\.tsx/, r.out);

  // Con la pantalla corregida, pasa.
  escribir(tsx, 'export const F = ({ n }) => <p>{`Te faltan pagar ${n} facturas.`}</p>;\n');
  r = check(s);
  assert.strictEqual(r.rc, 0, r.out);

  // `keep:` deja la marca, pero se dice.
  escribir(tsx, 'export const F = () => <p>Tiene 1 facturas sin pagar</p>;\n');
  guiaLista(repo, `veredicto: OK\n${marca.trim()} — keep: el dueño pidió este texto tal cual\n`);
  r = check(s);
  assert.strictEqual(r.rc, 0, r.out);
  assert.match(r.out, /Tiene 1 facturas sin pagar/, r.out);

  // Una cita de dos palabras (un botón nombrado en un paso) no es una marca sobre la pantalla.
  escribir(tsx, 'export const F = () => <button>Pagar ahora</button>;\n');
  guiaLista(repo, 'veredicto: OK\n- el paso dice «Pagar ahora» sin decir dónde está el botón — resuelta en la guía\n');
  r = check(s);
  assert.strictEqual(r.rc, 0, r.out);
});

test('T4 UiReadability_StorySinPantalla_NoExige', () => {
  const repo = mundo();
  escribir(path.join(repo, 'src', 'Facturas', 'FacturasService.cs'), 'public class FacturasService {}\n');
  const s = story(repo, ['src/Facturas/FacturasService.cs']);
  const r = check(s);
  assert.strictEqual(r.rc, 0, r.out);
  assert.doesNotMatch(r.out, /legibilidad-ui/, r.out);
});

test('T6 StoryValidator_ACConIdsAlUsuario_Warning — los dos casos del banco', () => {
  const banco = JSON.parse(fs.readFileSync(path.join(RAIZ, 'scripts', 'controls-bench', 'cases', 'advisors', 'tycon-story-validator.json'), 'utf8'));
  const deW16 = banco.cases.filter((c) => c.rule === 'VAL-W16');
  const marca = deW16.find((c) => c.type === 'must-flag');
  const limpio = deW16.find((c) => c.type === 'must-not-flag');
  assert.ok(marca && marca.expect_veredicto === 'hallazgos', 'falta el caso must-flag de VAL-W16');
  assert.ok(limpio && limpio.expect_veredicto === 'sin-la-regla', 'falta el caso must-not-flag de VAL-W16');
  const storyDe = (c) => Object.entries(c.files).find(([k]) => k.startsWith('specs/'))[1];
  assert.match(storyDe(marca), /idFactura/);
  assert.match(storyDe(limpio), /idFactura/);
});

test('T7 Step08_CierreConPantalla_MuestraCapturas', () => {
  const txt = fs.readFileSync(path.join(SK, '..', 'steps', 'step-11-prepare-commit.md'), 'utf8');
  assert.match(txt, /Así se ve: ¿se entiende\?/);
  assert.match(txt, /## Capturas/);
  assert.match(txt, /antes de pedir el commit/i);
});

test('T8 UiTexts_ExtraeTextosVisibles_SinCodigo', () => {
  const { visibleTexts } = require('../lib/ui-texts.js');
  const src = [
    "import { Boton } from './Boton';",
    "export function Lista({ n, onPagar }) {",
    "  return (",
    '    <div className="flex items-center gap-2" data-testid="lista-facturas" key="k1">',
    '      <h2>Facturas del mes</h2>',
    '      <input placeholder="Buscar por número" aria-label="Buscador de facturas" />',
    '      <p>{`Te faltan pagar ${n} facturas.`}</p>',
    '      <Boton title="Pagar todas juntas" onClick={onPagar}>Pagar</Boton>',
    "      {console.log('render de la lista')}",
    '    </div>',
    '  );',
    '}',
  ].join('\n');
  const textos = visibleTexts(src).map((t) => t.text);
  for (const esperado of ['Facturas del mes', 'Buscar por número', 'Buscador de facturas', 'Te faltan pagar ${n} facturas.', 'Pagar todas juntas', 'Pagar']) {
    assert.ok(textos.includes(esperado), `falta «${esperado}» en ${JSON.stringify(textos)}`);
  }
  for (const fuera of ['flex items-center gap-2', 'lista-facturas', 'k1', './Boton', 'render de la lista']) {
    assert.ok(!textos.includes(fuera), `no debía salir «${fuera}»: ${JSON.stringify(textos)}`);
  }
});

test('T10 PipelineQaReadability_ScopeUi_AnotaLaMarca', () => {
  const repo = mundo();
  const s = story(repo, ['src/components/Facturas.tsx']);
  const gates = path.join(HOME, '.claude', '.tycon-pipeline', 'gates.log');
  const env = { ...process.env, HOME };
  delete env.NODE_TEST_CONTEXT;
  const correr = (...extra) => spawnSync('node', [path.join(SK, 'pipeline.js'), 'qa-readability', '--story', s, '--repo', repo, '--marks', '2', ...extra], { encoding: 'utf8', input: '', env });
  let r = correr('--scope', 'ui');
  assert.strictEqual(r.status, 0, r.stderr);
  const lineas = fs.readFileSync(gates, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(lineas.some((l) => l.name === 'qa-legibilidad-ui' && l.marcas === 2 && l.storyId === '1.1'), JSON.stringify(lineas.slice(-2)));
  r = correr('--scope', 'pantalla');
  assert.strictEqual(r.status, 2, 'un --scope que no existe no se anota');
  // `--scope` sin valor no se anota como la marca de la guía
  r = correr('--scope');
  assert.strictEqual(r.status, 2, '--scope sin valor no se anota');
});

test('T9 Step01_ValW16_NoAutoContinua', () => {
  const paso1 = fs.readFileSync(path.join(SK, '..', 'steps', 'step-02-validate-story.md'), 'utf8');
  const lista = paso1.split('\n').find((l) => /whitelist de formato cosmético/.test(l)) || '';
  assert.ok(lista, 'no encontré la línea de la lista que auto-continúa');
  assert.doesNotMatch(lista, /VAL-W16/);
  const validador = fs.readFileSync(path.join(RAIZ, 'agents', 'tycon-story-validator.md'), 'utf8');
  const catalogo = fs.readFileSync(path.join(RAIZ, 'guides', 'advisor-rules-catalog.md'), 'utf8');
  assert.match(validador, /\[VAL-W16\]/);
  assert.match(catalogo, /\*\*VAL-W16\*\*/);
});

// ── lo construido se compara contra la maqueta aprobada con el plan ──────────────────────────
const MOCKUP = path.join(SK, 'mockup.js');
const PANTALLA_730 = 'src/components/Facturas.tsx';
// la maqueta la arma mockup.js; el archivo de aprobación lo escribe la prueba con la huella real (como marker.js)
function maquetaAprobada(storyPath, elements, { sha } = {}) {
  const model = JSON.stringify({ title: 'La lista de facturas', screens: [{ name: 'Lista de facturas', state: 'con facturas', elements }] });
  const r = spawnSync('node', [MOCKUP, 'render', '--data', '-', '--story', storyPath], { encoding: 'utf8', input: model, env: { ...process.env, HOME } });
  assert.strictEqual(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  const ap = path.join(path.dirname(out.out), '1.1-mockup-approval.json');
  escribir(ap, JSON.stringify({ schema: 1, story: '1.1', file: '1.1-mockup.html', sha256: sha || out.sha256, approvedAt: '2026-10-16T12:00:00Z' }));
  return { ...out, approval: ap };
}
function checkCon(storyPath, extra = []) {
  const env = { ...process.env, HOME };
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync('node', [QA, '--story', storyPath, '--check', ...extra], { encoding: 'utf8', input: '', env });
  return { rc: r.status, out: `${r.stdout}\n${r.stderr}` };
}
const UI_730 = (extra = '') => `${UI_OK([PANTALLA_730])}mockup: 1.1-mockup.html\n${extra}`;

// ── una capa de la maqueta se construye como capa: la evidencia de la prueba en vivo lo muestra ──────────────────
const LAYER_PROBE = path.join(SK, 'lib', 'layer-probe.js');
const SMOKE_RUN = path.join(SK, 'smoke-run.sh');
// la maqueta de ejemplo: «Probar» es una capa sobre «Editar plantilla»
const CAPA_EDITAR = { name: 'Editar plantilla', elements: [{ kind: 'heading', text: 'Editar plantilla' }, { kind: 'button', text: 'Probar' }, { kind: 'button', text: 'Guardar' }] };
const CAPA_PROBAR = { name: 'Probar', presentation: 'layer', over: 'Editar plantilla', trigger: 'Probar', elements: [{ kind: 'heading', text: 'Probar la plantilla' }, { kind: 'button', text: 'Generar' }] };
const PANTALLA_CAPA = 'export const P = () => <div><h1>Editar plantilla</h1><button>Probar</button><button>Guardar</button><h2>Probar la plantilla</h2><button>Generar</button></div>;\n';
function mundoConCapa(screens = [CAPA_EDITAR, CAPA_PROBAR], pantalla = PANTALLA_CAPA) {
  const repo = mundo();
  escribir(path.join(repo, PANTALLA_730), pantalla);
  const s = story(repo, [PANTALLA_730]);
  const qa = guiaLista(repo);
  const model = JSON.stringify({ title: 'Plantillas', screens });
  const r = spawnSync('node', [MOCKUP, 'render', '--data', '-', '--story', s], { encoding: 'utf8', input: model, env: { ...process.env, HOME } });
  assert.strictEqual(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  escribir(path.join(qa, '1.1-mockup-approval.json'), JSON.stringify({ schema: 1, story: '1.1', file: '1.1-mockup.html', sha256: out.sha256, approvedAt: '2026-10-16T12:00:00Z' }));
  escribir(path.join(qa, '1.1-legibilidad-ui.md'), UI_730());
  return { repo, s, qa, dod: path.join(repo, '.advisors', 'dod-runtime') };
}
// el humo de la prueba en vivo, corrido por smoke-run.sh (lo único que cuenta como evidencia): escribe la línea del probe
// (con `--project-test`, como lo pide la capa 12: la segunda corrida, sin la HOME ni las variables del arnés)
function humoDeCapa(m, resultado, { sale = 0, proyecto = true, js: propio = null } = {}) {
  const js = propio || `console.log(require(${JSON.stringify(shellPath(LAYER_PROBE))}).linea(${JSON.stringify(resultado)})); process.exit(${sale})`;
  const r = spawnSync('bash', [SMOKE_RUN, m.dod, '1.1', '--acs', '1', '--pass-if', 'layer-check', ...(proyecto ? ['--project-test'] : []), '--', 'node', '-e', js],
    { env: { ...process.env, HOME }, cwd: m.repo, encoding: 'utf8' });
  if (sale === 0) assert.strictEqual(r.status, 0, `${r.stdout}\n${r.stderr}`);
}

test('Capa_ConstruidaEnLaPagina_Frena (el caso de Probar sobre Editar plantilla) @capa-de-la-maqueta', () => {
  const m = mundoConCapa();
  humoDeCapa(m, { screen: 'Probar', trigger: 'Probar', dialog: false, texts: [] });
  const r = checkCon(m.s);
  assert.strictEqual(r.rc, 2, r.out);
  assert.match(r.out, /\(12\) «Probar» se abrió en la página, no encima de «Editar plantilla»/);
  assert.match(r.out, /«en la página» o «no modal»/);
});

test('Capa_SinEvidencia_DiceQueFaltaYComoDarla_ConYSinNavegador @capa-de-la-maqueta', () => {
  const m = mundoConCapa();
  const r = checkCon(m.s);
  assert.strictEqual(r.rc, 2, r.out);
  assert.match(r.out, /\(12\) la maqueta marca «Probar» como capa sobre «Editar plantilla» y ninguna prueba en vivo muestra que se abra encima/);
  assert.match(r.out, /smoke-run\.sh/);
  assert.match(r.out, /probeLayer\(page/, 'con Playwright: el ayudante que toca el botón');
  assert.match(r.out, /sin navegador/i);
  assert.match(r.out, /probeDocument\(document/, 'sin Playwright: la prueba de componente escribe la misma línea');
  // la prueba queda en el repo del proyecto: el mensaje no le da la ruta del arnés para cargar, sino cómo copiar el
  // ayudante al repo (#2156: con la ruta absoluta, la prueba pasa en la máquina y rompe la CI del proyecto)
  assert.match(r.out, /vendor-layer-probe --to/);
  assert.doesNotMatch(r.out, /scripts[\\/]lib[\\/]layer-probe\.js/, 'no nombra la copia del arnés como lo que se carga');
  assert.match(r.out, /nunca carga nada de la carpeta del arnés/);
});

test('Capa_CopiaDelAyudante_SinDependencias_EsmYCommonJS @capa-de-la-maqueta', () => {
  // #2156: el ayudante se copia al repo del proyecto, sin dependencias y con su versión, en el formato del proyecto
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lp-copia-'));
  try {
    const qa = path.join(SK, 'qa-guide.js');
    const cjs = path.join(d, 'tests', 'utils', 'layer-probe.cjs');
    let r = spawnSync(process.execPath, [qa, 'vendor-layer-probe', '--to', cjs], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    const txt = fs.readFileSync(cjs, 'utf8');
    const version = /layer-probe ([0-9a-f]{12})/.exec(txt);
    assert.ok(version, 'la cabecera lleva la versión');
    assert.doesNotMatch(txt.replace(/^\/\/.*$/gm, ''), /require\(/, 'sin dependencias');
    const lp = require(cjs);
    assert.match(lp.linea({ screen: 'Probar', trigger: 'Probar', dialog: true, texts: ['Generar'] }), /^layer-check \{/);
    // ESM: por la extensión, o por el package.json del proyecto
    const esm = path.join(d, 'tests', 'utils', 'layer-probe.js');
    fs.writeFileSync(path.join(d, 'package.json'), '{"type":"module"}');
    r = spawnSync(process.execPath, [qa, 'vendor-layer-probe', '--to', esm], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    const e = fs.readFileSync(esm, 'utf8');
    assert.match(e, /^export \{ PREFIJO, SELECTOR, linea, leer, antesDe, probeDocument, probeLayer \};$/m);
    assert.doesNotMatch(e, /module\.exports/);
    assert.strictEqual(/layer-probe ([0-9a-f]{12})/.exec(e)[1], version[1], 'la misma versión en los dos formatos');
    // un formato que no existe es un error de uso
    r = spawnSync(process.execPath, [qa, 'vendor-layer-probe', '--to', esm, '--format', 'amd'], { encoding: 'utf8' });
    assert.strictEqual(r.status, 2, r.stdout + r.stderr);
    r = spawnSync(process.execPath, [qa, 'vendor-layer-probe'], { encoding: 'utf8' });
    assert.strictEqual(r.status, 2, 'sin --to');
    r = spawnSync(process.execPath, [qa, 'vendor-layer-probe', '--to', '--format', 'esm'], { encoding: 'utf8' });
    assert.strictEqual(r.status, 2, '--to sin valor');
    r = spawnSync(process.execPath, [qa, 'vendor-layer-probe', '--to', path.join(SK, 'lib', 'copia.js')], { encoding: 'utf8' });
    assert.strictEqual(r.status, 2, 'dentro del arnés no');
    assert.ok(!fs.existsSync(path.join(SK, 'lib', 'copia.js')));
    // un proyecto en TypeScript: la copia no la revisa su tsc
    const ts = path.join(d, 'tests', 'utils', 'layer-probe.ts');
    r = spawnSync(process.execPath, [qa, 'vendor-layer-probe', '--to', ts], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.match(fs.readFileSync(ts, 'utf8'), /^\/\/ @ts-nocheck$/m);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('Capa_AbiertaEncimaConSusTextos_Pasa @capa-de-la-maqueta', () => {
  const m = mundoConCapa();
  humoDeCapa(m, { screen: 'Probar', trigger: 'Probar', dialog: true, texts: ['Probar la plantilla', 'Generar'] });
  const r = checkCon(m.s);
  assert.strictEqual(r.rc, 0, r.out);
});

test('Capa_SinLaSegundaCorridaSinArnes_NoCuentaYDiceQueFalta @capa-de-la-maqueta', () => {
  // #2156: la prueba queda en el repo del proyecto; un humo que no la corrió sin el arnés no muestra que ande en su CI
  const m = mundoConCapa();
  humoDeCapa(m, { screen: 'Probar', trigger: 'Probar', dialog: true, texts: ['Probar la plantilla', 'Generar'] }, { proyecto: false });
  const r = checkCon(m.s);
  assert.strictEqual(r.rc, 2, r.out);
  assert.match(r.out, /\(12\) una prueba muestra la capa «Probar», pero no se corrió sin el arnés/);
  assert.match(r.out, /--project-test/);
});

test('Capa_PruebaQueNecesitaLaHome_NoCuenta @capa-de-la-maqueta', () => {
  // la prueba carga el ayudante desde la HOME de quien la corre: verde con el arnés, roja sin él
  const m = mundoConCapa();
  const linea = JSON.stringify({ screen: 'Probar', trigger: 'Probar', dialog: true, texts: ['Probar la plantilla', 'Generar'] });
  const js = `const fs = require('fs'); const p = require('path').join(process.env.HOME, '.tycon', 'ayudante-de-capa.txt');`
    + ` if (!fs.existsSync(p)) process.exit(1); console.log(require(${JSON.stringify(shellPath(LAYER_PROBE))}).linea(${linea}))`;
  fs.mkdirSync(path.join(HOME, '.tycon'), { recursive: true });
  fs.writeFileSync(path.join(HOME, '.tycon', 'ayudante-de-capa.txt'), 'x');
  humoDeCapa(m, null, { js, sale: 1 });
  const r = checkCon(m.s);
  assert.strictEqual(r.rc, 2, r.out);
  assert.match(r.out, /ninguna prueba en vivo muestra que se abra encima/);
});

test('Capa_AbiertaSinUnTextoAdentro_Frena @capa-de-la-maqueta', () => {
  const m = mundoConCapa();
  humoDeCapa(m, { screen: 'Probar', trigger: 'Probar', dialog: true, texts: ['Probar la plantilla'] });
  const r = checkCon(m.s);
  assert.strictEqual(r.rc, 2, r.out);
  assert.match(r.out, /\(12\) la capa «Probar» se abrió encima, pero sin «Generar» adentro/);
});

test('Capa_SalidaDelHumoCambiadaDespues_NoCuenta @capa-de-la-maqueta', () => {
  const m = mundoConCapa();
  humoDeCapa(m, { screen: 'Probar', trigger: 'Probar', dialog: false, texts: [] });
  // alguien reescribe la salida del humo para que diga que se abrió encima. Un texto que ningún humo de este archivo
  // escribe: las pruebas comparten la HOME, y una salida igual a la de otro humo del mismo segundo calza en su registro
  const outs = path.join(m.dod, '1.1-smoke-outputs');
  for (const f of fs.readdirSync(outs)) {
    const p = path.join(outs, f);
    fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace('"dialog":false,"texts":[]', '"dialog":true,"texts":["Probar la plantilla","Generar","Reescrita a mano"]'));
  }
  const r = checkCon(m.s);
  assert.strictEqual(r.rc, 2, r.out);
  assert.match(r.out, /ninguna prueba en vivo muestra que se abra encima/);
});

test('Capa_HumoEnRojo_NoCuentaAunqueDigaEncima @capa-de-la-maqueta', () => {
  const m = mundoConCapa();
  humoDeCapa(m, { screen: 'Probar', trigger: 'Probar', dialog: true, texts: ['Probar la plantilla', 'Generar'] }, { sale: 1 });
  const r = checkCon(m.s);
  assert.strictEqual(r.rc, 2, r.out);
  assert.match(r.out, /ninguna prueba en vivo muestra que se abra encima/);
});

test('Capa_VariasLecturas_CuentaLaMejor @capa-de-la-maqueta', () => {
  const m = mundoConCapa();
  // una corrida vieja en la página y una incompleta: no alcanzan solas, pero la buena manda
  humoDeCapa(m, { screen: 'Probar', trigger: 'Probar', dialog: false, texts: [] });
  humoDeCapa(m, { screen: 'probar', trigger: 'Probar', dialog: true, texts: ['Generar'] });
  let r = checkCon(m.s);
  assert.strictEqual(r.rc, 2, r.out);
  assert.match(r.out, /sin «Probar la plantilla» adentro/, 'la incompleta dice lo que falta; el nombre de la pantalla no distingue mayúsculas');
  humoDeCapa(m, { screen: 'Probar', trigger: 'Probar', dialog: true, texts: ['probar  la plantilla', 'Generar'] });
  r = checkCon(m.s);
  assert.strictEqual(r.rc, 0, r.out);
});

test('Capa_MaquetaCambiada_LaDiceLaCapa9YNoLa12 @capa-de-la-maqueta', () => {
  const m = mundoConCapa();
  const ap = path.join(m.qa, '1.1-mockup-approval.json');
  fs.writeFileSync(ap, JSON.stringify({ ...JSON.parse(fs.readFileSync(ap, 'utf8')), sha256: 'f'.repeat(64) }));
  const r = checkCon(m.s);
  assert.strictEqual(r.rc, 2, r.out);
  assert.match(r.out, /\(9\) la maqueta cambió después de aprobada/);
  assert.doesNotMatch(r.out, /\(12\)/, 'sin maqueta aprobada e intacta, la capa 12 no repite lo de la 9');
});

test('LayerProbe_ConNavegador_TocaElBotonYMiraLaVentana @capa-de-la-maqueta', async () => {
  const lp = require(LAYER_PROBE);
  // un `page` de Playwright falso: anota los clics, y la ventana aparece o no
  const pagina = ({ aparece, textos = [] }) => {
    const clics = [];
    const boton = (rol, o) => ({ or: (otro) => ({ first: () => ({ click: async () => clics.push([rol, o.name, otro.rol]) }) }), rol });
    return {
      clics,
      getByRole: (rol, o) => boton(rol, o),
      locator: (sel) => ({ filter: () => ({
        first: () => ({ waitFor: async () => { if (!aparece) throw new Error('timeout'); } }),
        allInnerTexts: async () => textos, sel,
      }) }),
    };
  };
  let p = pagina({ aparece: true, textos: ['Probar la plantilla\nGenerar'] });
  let r = await lp.probeLayer(p, { screen: 'Probar', trigger: 'Probar', texts: ['Probar la plantilla', 'Generar', 'Cerrar'], timeout: 10 });
  assert.deepStrictEqual(p.clics, [['button', 'Probar', 'link']], 'toca el botón (o el enlace) con ese texto');
  assert.deepStrictEqual(r, { screen: 'Probar', trigger: 'Probar', dialog: true, texts: ['Probar la plantilla', 'Generar'] });
  p = pagina({ aparece: false });
  r = await lp.probeLayer(p, { screen: 'Probar', trigger: 'Probar', texts: ['Generar'], timeout: 10 });
  assert.deepStrictEqual([r.dialog, r.texts], [false, []], 'si no aparece una ventana, dialog false');
  // sin navegador: aria-hidden no cuenta; un <dialog open> sí
  const el = (attrs, text) => ({ getAttribute: (k) => attrs[k] ?? null, textContent: text, hidden: false });
  r = lp.probeDocument({ querySelectorAll: () => [el({ role: 'dialog', 'aria-hidden': 'true' }, 'Generar')] }, { screen: 'Probar', trigger: 'Probar', texts: ['Generar'] });
  assert.strictEqual(r.dialog, false);
  assert.match(lp.SELECTOR, /dialog\[open\]/);
});

test('Capa_MaquetaSinCapas_NoPideNada @capa-de-la-maqueta', () => {
  const m = mundoConCapa([{ ...CAPA_EDITAR, elements: [...CAPA_EDITAR.elements, { kind: 'heading', text: 'Probar la plantilla' }, { kind: 'button', text: 'Generar' }] }]);
  const r = checkCon(m.s);
  assert.strictEqual(r.rc, 0, r.out);
});

test('LayerProbe_DocumentoYLinea_IdaYVuelta @capa-de-la-maqueta', () => {
  const lp = require(LAYER_PROBE);
  // un documento mínimo: la ventana con role="dialog" y un texto que quedó afuera
  const el = (attrs, text, visible = true) => ({ getAttribute: (k) => attrs[k] ?? null, textContent: text, hidden: !visible, open: attrs.open });
  const doc = (els) => ({ querySelectorAll: () => els });
  let r = lp.probeDocument(doc([el({ role: 'dialog' }, 'Probar la plantilla Generar')]), { screen: 'Probar', trigger: 'Probar', texts: ['Probar la plantilla', 'Generar', 'Cerrar'] });
  assert.deepStrictEqual(r, { screen: 'Probar', trigger: 'Probar', dialog: true, texts: ['Probar la plantilla', 'Generar'] });
  r = lp.probeDocument(doc([]), { screen: 'Probar', trigger: 'Probar', texts: ['Generar'] });
  assert.deepStrictEqual([r.dialog, r.texts], [false, []], 'sin ventana encima: dialog false y ningún texto adentro');
  r = lp.probeDocument(doc([el({ 'aria-modal': 'true' }, 'Generar', false)]), { screen: 'Probar', trigger: 'Probar', texts: ['Generar'] });
  assert.strictEqual(r.dialog, false, 'una ventana escondida no cuenta');
  const linea = lp.linea({ screen: 'Probar', trigger: 'Probar', dialog: true, texts: ['Generar'] });
  assert.match(linea, /^layer-check /);
  assert.deepStrictEqual(lp.leer(`otra cosa\n${linea}\n`), [{ screen: 'Probar', trigger: 'Probar', dialog: true, texts: ['Generar'] }]);
  assert.deepStrictEqual(lp.leer('layer-check {roto'), []);
});

test('Pasos4y5_LaCapaDeLaMaquetaSeConstruyeCapa @capa-de-la-maqueta', () => {
  for (const f of ['step-04-approve-plan.md', 'step-05-implement.md']) {
    const t = fs.readFileSync(path.join(SK, '..', 'steps', f), 'utf8');
    assert.match(t.replace(/\s+/g, ' '), /donde la maqueta marca una capa[^.]*, se construye una capa/i, f);
    assert.match(t, /«en la página» o «no modal»/, f);
    assert.match(t, /«panel» o «sección»/, f);
  }
  const p10 = fs.readFileSync(path.join(SK, '..', 'steps', 'step-10-live-check.md'), 'utf8');
  assert.match(p10, /layer-check/);
  assert.match(p10, /lib\/layer-probe\.js/);
  // #2156: la regla y cómo llevar el ayudante al repo
  assert.match(p10.replace(/\s+/g, ' '), /una prueba que queda en el repo del proyecto nunca carga nada de la carpeta del arnés/i);
  assert.match(p10, /vendor-layer-probe --to/);
  const cab = fs.readFileSync(LAYER_PROBE, 'utf8').slice(0, 2500).replace(/\s+/g, ' ');
  assert.match(cab, /nunca carga nada de la carpeta del arnés/i, 'la cabecera del ayudante dice la regla');
  assert.doesNotMatch(cab, /require\('<skill>\/scripts\/lib\/layer-probe\.js'\)/, 'ni muestra cargarlo desde el arnés');
});
const BASICOS_730 = [{ kind: 'heading', text: 'Facturas pendientes' }, { kind: 'button', text: 'Pagar seleccionadas' }];
function mundoMaqueta(pantalla, elements, uiExtra) {
  const repo = mundo();
  escribir(path.join(repo, PANTALLA_730), pantalla);
  const s = story(repo, [PANTALLA_730]);
  const qa = guiaLista(repo);
  const mq = maquetaAprobada(s, elements);
  escribir(path.join(qa, '1.1-legibilidad-ui.md'), UI_730(uiExtra));
  return { repo, s, qa, mq };
}
const PANTALLA_OK = 'export const F = () => <div><h1>Facturas pendientes</h1><button>Pagar seleccionadas</button></div>;\n';
// mensaje armado con un hueco, una función `onPagar` y ningún botón
const PANTALLA_T20 = "export const F = ({ n }) => { const onPagar = () => n; return <p onClick={onPagar}>{`Tiene ${n} facturas sin pagar.`}</p>; };\n";
const MAQUETA_T20 = [{ kind: 'button', text: 'Dar de baja' }, { kind: 'button', text: 'Pagar' }, { kind: 'message', tone: 'info', text: 'Tiene 3 facturas sin pagar' }];

test('7.30-T18 UiReadability_MaquetaCambiada_PideReaprobar @story-7.30 @ac-16', () => {
  const { s, mq } = mundoMaqueta(PANTALLA_OK, BASICOS_730);
  let r = checkCon(s);
  assert.strictEqual(r.rc, 0, r.out);
  // la maqueta se vuelve a armar con otro texto y nadie la aprueba de nuevo
  const model = JSON.stringify({ title: 'X', screens: [{ name: 'Lista de facturas', state: 'e', elements: [{ kind: 'heading', text: 'Facturas por pagar' }] }] });
  spawnSync('node', [MOCKUP, 'render', '--data', '-', '--out', mq.out], { encoding: 'utf8', input: model });
  r = checkCon(s);
  assert.strictEqual(r.rc, 2, r.out);
  assert.match(r.out, /\(9\) la maqueta cambió después de aprobada \(aprobada [0-9a-f]{12}, hoy [0-9a-f]{12}\)/);
  assert.match(r.out, /marker\.js approve-mockup --approved/);
  fs.unlinkSync(mq.out);
  r = checkCon(s);
  assert.strictEqual(r.rc, 2, r.out);
  assert.ok(r.out.includes(mq.out), r.out);
});

test('7.30-T19 UiReadability_AprobacionAusenteOIlegible @story-7.30 @ac-17 @ac-18', () => {
  const { s, mq } = mundoMaqueta(PANTALLA_OK, BASICOS_730);
  fs.unlinkSync(mq.approval);
  let r = checkCon(s);
  assert.strictEqual(r.rc, 0, r.out);
  assert.match(r.out, /sin maqueta aprobada: no se compara \(story aprobada antes de la 7\.30, o fuera del pipeline\)/);
  r = checkCon(s, ['--mockup-sha', mq.sha256]);
  assert.strictEqual(r.rc, 2, r.out);
  assert.match(r.out, /el pipeline aprobó una maqueta \([0-9a-f]{12}\) y su aprobación no está en el repo/);
  escribir(mq.approval, '{roto');
  r = checkCon(s);
  assert.strictEqual(r.rc, 2, r.out);
  assert.match(r.out, /no pude leer la aprobación de la maqueta/);
  escribir(mq.approval, JSON.stringify({ schema: 1, story: '1.1', file: '1.1-mockup.html', sha256: mq.sha256, approvedAt: 'x' }));
  r = checkCon(s, ['--mockup-sha', 'b'.repeat(64)]);
  assert.strictEqual(r.rc, 2, r.out);
  assert.match(r.out, /y la del repo es otra \([0-9a-f]{12}\)/);
});

test('7.30-T20 UiReadability_TextoDeLaMaquetaQueFalta_Frena @story-7.30 @ac-19', () => {
  const { s, qa } = mundoMaqueta(PANTALLA_T20, MAQUETA_T20);
  let r = checkCon(s);
  assert.strictEqual(r.rc, 2, r.out);
  assert.match(r.out, /\(10\) la maqueta muestra el button «Dar de baja» \(pantalla «Lista de facturas»\) y no está en ninguna pantalla de la story/);
  assert.match(r.out, /\(10\) la maqueta muestra el button «Pagar»/);
  assert.doesNotMatch(r.out, /«Tiene 3 facturas sin pagar» \(pantalla/);
  assert.match(r.out, /differs:/);
  escribir(path.join(qa, '1.1-legibilidad-ui.md'), UI_OK([PANTALLA_730]));
  r = checkCon(s);
  assert.strictEqual(r.rc, 2, r.out);
  assert.match(r.out, /mockup: 1\.1-mockup\.html/);
});

test('7.30-T21 UiReadability_DiferenciaDeclarada_PasaYSeImprime @story-7.30 @ac-20', () => {
  const declaradas = '- «Dar de baja» — differs: el texto vive en el archivo de idioma\n- «Pagar» — differs: el botón sale del componente compartido\n';
  const { s, qa } = mundoMaqueta(PANTALLA_T20, MAQUETA_T20, declaradas);
  let r = checkCon(s);
  assert.strictEqual(r.rc, 0, r.out);
  assert.match(r.out, /diferencia declarada con la maqueta: «Dar de baja» — differs: el texto vive en el archivo de idioma/);
  escribir(path.join(qa, '1.1-legibilidad-ui.md'), UI_730('- «Dar de baja» — differs:\n- «Pagar» — differs: el botón sale del componente compartido\n'));
  r = checkCon(s);
  assert.strictEqual(r.rc, 2, r.out);
  assert.match(r.out, /«Dar de baja»/);
  // una diferencia declarada de un texto que SÍ está en la pantalla no es una marca de la capa 8
  escribir(path.join(qa, '1.1-legibilidad-ui.md'), UI_730(`${declaradas}- «Tiene 3 facturas sin pagar» — differs: quedó igual, por si cambia\n`));
  r = checkCon(s);
  assert.strictEqual(r.rc, 0, r.out);
  assert.doesNotMatch(r.out, /\(8\)/);
});

test('7.30-T22 UiReadability_SobranYPantallaIlegible @story-7.30 @ac-21 @ac-22', (t) => {
  const pantalla = 'export const F = () => <div><h1>Facturas pendientes</h1><button>Pagar seleccionadas</button><p>Ver el detalle de la factura</p></div>;\n';
  const { repo, s } = mundoMaqueta(pantalla, BASICOS_730);
  let r = checkCon(s);
  assert.strictEqual(r.rc, 0, r.out);
  assert.match(r.out, /en la pantalla y no en la maqueta: «Ver el detalle de la factura» \(src\/components\/Facturas\.tsx:\d+\)/);
  if (process.platform === 'win32' || (process.getuid && process.getuid() === 0)) { t.diagnostic('pantalla ilegible: no medible acá (constancia, no verde)'); return; }
  const abs = path.join(repo, PANTALLA_730);
  fs.chmodSync(abs, 0o000);
  try {
    r = checkCon(s);
    assert.strictEqual(r.rc, 2, r.out);
    assert.match(r.out, /\(10\) no pude leer la pantalla src\/components\/Facturas\.tsx/);
  } finally { fs.chmodSync(abs, 0o644); }
});

test('7.30-T23 QaGuide_UiTexts_TraeLaComparacion @story-7.30 @ac-23', () => {
  const pantalla = PANTALLA_T20.replace('</p>;', '</p> && <span>Ver el detalle de la factura</span>;');
  const { s } = mundoMaqueta(pantalla, MAQUETA_T20, '- «Pagar» — differs: el botón sale del componente compartido\n');
  const env = { ...process.env, HOME };
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync('node', [QA, '--story', s, '--ui-texts'], { encoding: 'utf8', input: '', env });
  assert.strictEqual(r.status, 0, r.stderr);
  const sec = r.stdout.slice(r.stdout.indexOf('## Maqueta aprobada (1.1-mockup.html)'));
  assert.ok(r.stdout.includes('## Maqueta aprobada (1.1-mockup.html)'), r.stdout);
  assert.ok(sec.includes('Dar de baja'), sec);
  assert.match(sec, /Ver el detalle de la factura/);
  assert.match(sec, /Pagar.*differs: el botón sale del componente compartido/);
});

test('7.30-T25 Pasos_Step03Step07cYStep08_DicenLaMaqueta @story-7.30 @ac-25', () => {
  const leer = (f) => fs.readFileSync(path.join(SK, '..', 'steps', f), 'utf8');
  const p3 = leer('step-04-approve-plan.md');
  for (const x of ['mockup.js status', 'mockup.js render', 'mockup.js texts', '--mockup-approved']) assert.ok(p3.includes(x), `paso 3 sin ${x}`);
  assert.match(p3, /LOW[^\n]*maqueta|maqueta[^\n]*LOW/);
  // la maqueta se aprueba en el mismo cuadro del freno que el plan, sin una pregunta propia antes
  assert.match(p3, /es el cuadro del plan, sin otra aparte/);
  assert.match(p3, /Sin otro cuadro tuyo antes: su click no firma/);
  assert.match(p3, /delegación/);
  const p7 = leer('step-10-live-check.md');
  for (const x of ['mockup:', 'differs:', 'mockup-compare: no', '(9)', '(10)']) assert.ok(p7.includes(x), `paso 7c sin ${x}`);
  const p8 = leer('step-11-prepare-commit.md');
  for (const x of ['-mockup.html', '-mockup-approval.json']) assert.ok(p8.includes(x), `paso 8 sin ${x}`);
});

test('7.30-T26 UiReadability_SinPantallasEnElDisco_TieneSalida @story-7.30 @ac-22', () => {
  // (a) la pantalla declarada no está en el disco
  {
    const repo = mundo();
    const s = story(repo, [PANTALLA_730]);
    const qa = guiaLista(repo);
    maquetaAprobada(s, BASICOS_730);
    escribir(path.join(qa, '1.1-legibilidad-ui.md'), UI_730());
    const r = checkCon(s);
    assert.strictEqual(r.rc, 2, r.out);
    assert.match(r.out, /no se puede comparar contra la maqueta: no encontré pantallas de la story en el disco/);
    assert.match(r.out, /mockup-compare: no — <motivo>/);
  }
  // (b) Razor y (c) un ítem `- path:`: el detector ve pantalla, el buscador de archivos no
  for (const archivo of ['frontend/Pages/Facturas.razor', 'path: src/components/Facturas.tsx']) {
    const repo = mundo();
    if (archivo.startsWith('path:')) escribir(path.join(repo, PANTALLA_730), PANTALLA_OK);
    else escribir(path.join(repo, archivo), '<h1>Facturas pendientes</h1>\n');
    const s = story(repo, [archivo]);
    const qa = guiaLista(repo);
    maquetaAprobada(s, BASICOS_730);
    const ui = path.join(qa, '1.1-legibilidad-ui.md');
    escribir(ui, `veredicto: OK\nscreens:\ncaptures: ninguna — sin E2E en esta prueba\nmockup: 1.1-mockup.html\n`);
    let r = checkCon(s);
    assert.strictEqual(r.rc, 2, `${archivo}\n${r.out}`);
    assert.match(r.out, /no encontré pantallas de la story en el disco \(busco \.tsx, \.jsx, \.vue, \.svelte en files_to_create, files_to_modify y la File List\)/);
    escribir(ui, `veredicto: OK\nscreens:\ncaptures: ninguna — sin E2E en esta prueba\nmockup: 1.1-mockup.html\nmockup-compare: no — las pantallas son Razor\n`);
    r = checkCon(s);
    assert.strictEqual(r.rc, 0, `${archivo}\n${r.out}`);
    assert.match(r.out, /comparación con la maqueta declarada imposible: las pantallas son Razor/);
    // un `mockup-compare: no —` sin motivo no toma la línea de abajo como motivo
    escribir(ui, `veredicto: OK\nscreens:\ncaptures: ninguna — sin E2E en esta prueba\nmockup: 1.1-mockup.html\nmockup-compare: no —\n- otra línea\n`);
    r = checkCon(s);
    assert.strictEqual(r.rc, 2, `${archivo}\n${r.out}`);
  }
});

// ── las pantallas del repo hermano, en el worktree de la rama de la story ───────────────

const GIT_ENV = { ...process.env, GIT_AUTHOR_DATE: '2026-10-19T12:00:00Z', GIT_COMMITTER_DATE: '2026-10-19T12:00:00Z' };
function gitEn(dir, ...args) {
  const r = spawnSync('git', ['-C', dir, '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...args], { encoding: 'utf8', env: GIT_ENV });
  assert.strictEqual(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
}
function commitTodo(dir, msg) {
  gitEn(dir, 'add', '-A');
  gitEn(dir, '-c', 'user.email=lab@lab', '-c', 'user.name=lab', 'commit', '-q', '-m', msg);
}
/**
 * Specs (la story de prueba, que declara a Front) y Front (el código), cada uno con su worktree en una rama de nombre distinto
 * que nombra la story. La pantalla nueva vive sólo en el worktree de Front; en el checkout principal hay otra versión.
 * `frontRama: null` → Front sin worktree (el principal queda en `main`).
 */
function hermanos({ declarada = 'Front/src/components/Facturas.tsx', frontRama = 'feat/facturas-1-1-pantalla' } = {}) {
  const dir = path.join(TMP, `h${++mundos}`);
  fs.mkdirSync(dir, { recursive: true });
  const raiz = fs.realpathSync(dir);
  const specs = path.join(raiz, 'Specs');
  const front = path.join(raiz, 'Front');
  for (const r of [specs, front]) { fs.mkdirSync(r, { recursive: true }); spawnSync('git', ['init', '-q', '-b', 'main', r], { stdio: 'ignore' }); }
  escribir(path.join(specs, '.tycon', 'advisors.yaml'), 'evidence:\n  companion_repos:\n    - Front\n');
  escribir(path.join(specs, 'README.md'), 'specs\n');
  commitTodo(specs, 'base');
  escribir(path.join(front, 'src', 'components', 'Vieja.tsx'), 'export const V = () => <p>La pantalla de main.</p>;\n');
  escribir(path.join(front, 'src', 'components', 'Facturas.tsx'), 'export const F = () => <p>Texto viejo del principal.</p>;\n');
  commitTodo(front, 'base');
  const specsWt = path.join(raiz, 'Specs-wt');
  gitEn(specs, 'worktree', 'add', '-q', '-b', 'docs/facturas-1-1-impl', specsWt);
  let frontWt = null;
  if (frontRama) {
    frontWt = path.join(raiz, 'Front-wt');
    gitEn(front, 'worktree', 'add', '-q', '-b', frontRama, frontWt);
    escribir(path.join(frontWt, 'src', 'components', 'Facturas.tsx'), 'export const F = () => <p>Te faltan pagar 2 facturas.</p>;\n');
    escribir(path.join(frontWt, 'src', 'components', 'Nueva.tsx'), 'export const N = () => <h2>Factura nueva</h2>;\n');
  }
  fs.mkdirSync(path.join(specsWt, '.advisors', 'dod-runtime'), { recursive: true });
  const s = story(specsWt, [declarada]);
  return { raiz, specsWt, front, frontWt, story: s };
}

test('UiReadability_PantallaEnElWorktreeDelHermano_Pasa @story-7.34 @ac-6 — la pantalla nueva del hermano se encuentra', () => {
  // 🔴 rojo si la guía busca en el checkout principal de Front (otra rama): «(7) pantallas que no están en el disco».
  const lab = hermanos({ declarada: 'Front/src/components/Nueva.tsx' });
  const qa = guiaLista(lab.specsWt);
  escribir(path.join(qa, '1.1-legibilidad-ui.md'), UI_OK(['Front/src/components/Nueva.tsx']));
  const r = check(lab.story);
  assert.strictEqual(r.rc, 0, r.out);
});

test('UiTexts_LasTresFormasDeNombrarAlHermano @story-7.34 @ac-6 — <hermano>/x, ../<hermano>/x y (<hermano>) x leen el worktree', () => {
  const env = { ...process.env, HOME };
  delete env.NODE_TEST_CONTEXT;
  for (const declarada of ['Front/src/components/Facturas.tsx', '../Front/src/components/Facturas.tsx', '(Front) src/components/Facturas.tsx']) {
    const lab = hermanos({ declarada });
    const r = spawnSync('node', [QA, '--story', lab.story, '--ui-texts'], { encoding: 'utf8', input: '', env });
    assert.strictEqual(r.status, 0, `${declarada}\n${r.stdout}\n${r.stderr}`);
    assert.match(r.stdout, /- Te faltan pagar 2 facturas\./, `${declarada}\n${r.stdout}`);
    assert.doesNotMatch(r.stdout, /Texto viejo del principal/, `${declarada}\n${r.stdout}`);
  }
  // Lo que nombra a un hermano no se busca en su checkout principal: la pantalla que falta en el worktree, falta.
  const lab = hermanos({ declarada: 'Front/src/components/Vieja.tsx' });
  fs.rmSync(path.join(lab.frontWt, 'src', 'components', 'Vieja.tsx'));
  const r = spawnSync('node', [QA, '--story', lab.story, '--ui-texts'], { encoding: 'utf8', input: '', env });
  assert.doesNotMatch(r.stdout, /La pantalla de main/, r.stdout);
});

test('QaGuide_HermanoEnOtraRama_AvisaEnUnaLinea @story-7.34 @ac-5 — sin worktree, la guía dice de qué rama lee', () => {
  const lab = hermanos({ frontRama: null });
  const env = { ...process.env, HOME };
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync('node', [QA, '--story', lab.story, '--ui-texts'], { encoding: 'utf8', input: '', env });
  assert.match(`${r.stdout}\n${r.stderr}`, /Front[^\n]*checkout principal[^\n]*rama main/, `${r.stdout}\n${r.stderr}`);
});

test('ScreenFiles_MismaRutaEnDosRepos_SeRevisanLasDos @story-7.34 @ac-6 — (A) x y (B) x son dos pantallas', () => {
  // 🔴 Sin el repo en la clave, se deduplicaría por la ruta y la segunda pantalla no se revisaba ni faltaba.
  const ui = require(path.join(SK, 'lib', 'ui-texts.js'));
  const dir = fs.mkdtempSync(path.join(TMP, 'dos-repos-'));
  escribir(path.join(dir, 'A', 'src', 'App.tsx'), 'export const A = () => <p>a</p>;\n');
  escribir(path.join(dir, 'B', 'src', 'App.tsx'), 'export const B = () => <p>b</p>;\n');
  const fm = 'files_to_modify:\n  - (A) src/App.tsx\n  - (B) src/App.tsx\n';
  const resolve = (e) => { const m = e.match(/^\((\w+)\)\s+(.+)$/); return m ? path.join(dir, m[1], m[2]) : undefined; };
  const r = ui.screenFiles(fm, '', [], resolve);
  assert.deepStrictEqual(r.found.map((s) => s.abs).sort(), [path.join(dir, 'A', 'src', 'App.tsx'), path.join(dir, 'B', 'src', 'App.tsx')]);
  fs.rmSync(path.join(dir, 'A', 'src', 'App.tsx'));
  const sinA = ui.screenFiles(fm, '', [], resolve);
  assert.deepStrictEqual(sinA.found.map((s) => s.abs), [path.join(dir, 'B', 'src', 'App.tsx')]);
  assert.strictEqual(sinA.missing.length, 1, JSON.stringify(sinA));
});

// Caso (T-1860, 2.12 de un cliente): las pruebas de la historia (`Tablero.test.tsx`) terminan en .tsx y se tomaban por
// pantallas: la capa 7 pedía nombrarlas en `screens:` y --ui-texts volcaba sus títulos de prueba como textos visibles.
// 🔴 Falla con: una prueba o una historia de Storybook que sale como pantalla, o una pantalla de verdad que deja de salir.
test('ScreenFiles_PruebasYStorybook_NoSonPantallas (T-1860)', () => {
  const ui = require(path.join(SK, 'lib', 'ui-texts.js'));
  const dir = fs.mkdtempSync(path.join(TMP, 'pruebas-no-pantallas-'));
  const archivos = ['src/Tablero.tsx', 'src/Tablero.test.tsx', 'src/Ingreso.spec.jsx', 'src/Boton.stories.tsx', 'src/Lista.vue'];
  for (const f of archivos) escribir(path.join(dir, f), 'export const X = () => <p>Hola</p>;\n');
  const fm = `files_to_create:\n${archivos.map((f) => `  - ${f}`).join('\n')}\n`;
  const r = ui.screenFiles(fm, '', [dir]);
  assert.deepStrictEqual(r.found.map((s) => s.rel).sort(), ['src/Lista.vue', 'src/Tablero.tsx']);
  assert.deepStrictEqual(r.missing, []);
  assert.strictEqual(ui.isScreenFile('src/BarrasPorResultado.test.tsx'), false);
  assert.strictEqual(ui.isScreenFile('src/BarrasPorResultado.tsx'), true);
  // en cualquier lenguaje: Storybook en Svelte o Vue, pruebas de componentes de Cypress, y la carpeta __tests__
  for (const f of ['src/Boton.stories.svelte', 'src/Boton.stories.vue', 'src/Tablero.cy.tsx', 'src/Lista.test.vue', 'src/__tests__/Tablero.tsx', 'src\\__tests__\\Tablero.tsx']) {
    assert.strictEqual(ui.isScreenFile(f), false, f);
  }
  assert.strictEqual(ui.isScreenFile('src/Lista.vue'), true);
});

test('QaGuide_RepoPropioEntreParentesis_LeeElWorktree @story-7.34 @ac-6 — (<repo de la story>) x desde su worktree', () => {
  // 🔴 `(Specs) x` caería a la carpeta vecina `Specs`, que puede ser el checkout principal en otra rama.
  const lab = hermanos({ declarada: '(Specs) src/Propia.tsx' });
  escribir(path.join(lab.raiz, 'Specs', 'src', 'Propia.tsx'), 'export const P = () => <p>La de main.</p>;\n');
  escribir(path.join(lab.specsWt, 'src', 'Propia.tsx'), 'export const P = () => <p>La de la rama.</p>;\n');
  const env = { ...process.env, HOME };
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync('node', [QA, '--story', lab.story, '--ui-texts'], { encoding: 'utf8', input: '', env });
  assert.match(r.stdout, /- La de la rama\./, r.stdout);
  assert.doesNotMatch(r.stdout, /La de main/, r.stdout);
});

test('QaGuide_RepoEntreParentesis_NoSaleDelRepo @story-7.34 @ac-6 — (<hermano>) ../../x no sale de su repo', () => {
  // 🔴 rojo si la forma con paréntesis une la raíz y la ruta sin la guarda de las otras dos formas.
  const lab = hermanos({ declarada: '(Front) ../Afuera.tsx' });
  escribir(path.join(lab.raiz, 'Afuera.tsx'), 'export const X = () => <p>Fuera del repo.</p>;\n');
  const env = { ...process.env, HOME };
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync('node', [QA, '--story', lab.story, '--ui-texts'], { encoding: 'utf8', input: '', env });
  assert.doesNotMatch(r.stdout, /Fuera del repo/, r.stdout);
});

test('QaGuide_RepoDeLaStorySinGit_LoDice @story-7.34 @ac-6 — si git no identifica el repo de la story, se dice', () => {
  // 🔴 rojo si, sin git, `(<repo propio>) x` cae a la carpeta vecina sin aviso.
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(TMP, 'sin-git-')));
  const repo = path.join(raiz, 'Proj');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true }); // una carpeta .git que git no reconoce
  escribir(path.join(repo, 'src', 'X.tsx'), 'export const X = () => <p>Hola.</p>;\n');
  const s = story(repo, ['(Proj) src/X.tsx']);
  const env = { ...process.env, HOME };
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync('node', [QA, '--story', s, '--ui-texts'], { encoding: 'utf8', input: '', env });
  assert.match(`${r.stdout}\n${r.stderr}`, /no pude identificar el repo git de la story/, `${r.stdout}\n${r.stderr}`);
});

// ── los otros casos de una capa salen de a uno: cada uno se acepta en su propia prueba ──────────────────────────────
const CAPA_PROBAR_CON_CASOS = { ...CAPA_PROBAR, variants: [
  { when: 'falta el nombre', elements: [{ kind: 'message', text: 'Falta el nombre' }] },
  { when: 'el nombre ya existe', elements: [{ kind: 'message', text: 'Ese nombre ya existe' }] },
] };
const PANTALLA_CON_CASOS = 'export const P = () => <div><h1>Editar plantilla</h1><button>Probar</button><button>Guardar</button><h2>Probar la plantilla</h2><button>Generar</button><p>Falta el nombre</p><p>Ese nombre ya existe</p></div>;\n';

test('Capa_CadaCasoEnSuPropiaPrueba_Pasa @capa-de-la-maqueta', () => {
  const m = mundoConCapa([CAPA_EDITAR, CAPA_PROBAR_CON_CASOS], PANTALLA_CON_CASOS);
  humoDeCapa(m, { screen: 'Probar', trigger: 'Probar', dialog: true, texts: ['Probar la plantilla', 'Generar', 'Falta el nombre'] });
  humoDeCapa(m, { screen: 'Probar', trigger: 'Probar', dialog: true, texts: ['Probar la plantilla', 'Generar', 'Ese nombre ya existe'] });
  const r = checkCon(m.s);
  assert.strictEqual(r.rc, 0, r.out);
});

test('Capa_UnCasoQueNingunaPruebaMuestra_Frena @capa-de-la-maqueta', () => {
  const m = mundoConCapa([CAPA_EDITAR, CAPA_PROBAR_CON_CASOS], PANTALLA_CON_CASOS);
  humoDeCapa(m, { screen: 'Probar', trigger: 'Probar', dialog: true, texts: ['Probar la plantilla', 'Generar', 'Falta el nombre', 'Otro texto del caso uno'] });
  const r = checkCon(m.s);
  assert.strictEqual(r.rc, 2, r.out);
  assert.match(r.out, /\(12\) la capa «Probar» se abrió encima, pero ninguna prueba muestra adentro el caso «el nombre ya existe» \(«Ese nombre ya existe»\)/);
  assert.match(r.out, /cada caso puede ir en su propia prueba/);
  assert.doesNotMatch(r.out, /sin «Falta el nombre»/);
});

test('Capa_LosTextosDeLaVentanaSiguenJuntos @capa-de-la-maqueta', () => {
  const m = mundoConCapa([CAPA_EDITAR, CAPA_PROBAR_CON_CASOS], PANTALLA_CON_CASOS);
  // lo de siempre de la ventana va en una misma lectura; partirlo entre dos no alcanza
  humoDeCapa(m, { screen: 'Probar', trigger: 'Probar', dialog: true, texts: ['Probar la plantilla', 'Falta el nombre'] });
  humoDeCapa(m, { screen: 'Probar', trigger: 'Probar', dialog: true, texts: ['Generar', 'Ese nombre ya existe'] });
  const r = checkCon(m.s);
  assert.strictEqual(r.rc, 2, r.out);
  assert.match(r.out, /\(12\) la capa «Probar» se abrió encima, pero sin «(Generar|Probar la plantilla)» adentro/);
});

test('LayerProbe_MenuListaYPopover_CuentanComoCapa @capa-de-la-maqueta', () => {
  const lp = require(LAYER_PROBE);
  const el = (attrs, text) => ({ getAttribute: (k) => attrs[k] ?? null, textContent: text, hidden: false });
  for (const role of ['menu', 'listbox']) {
    const r = lp.probeDocument({ querySelectorAll: (sel) => (sel.includes(`role="${role}"`) ? [el({ role }, 'Editar Borrar')] : []) }, { screen: 'Acciones', trigger: 'Más', texts: ['Editar', 'Borrar'], antes: lp.antesDe({ querySelectorAll: () => [] }) });
    assert.deepStrictEqual([r.dialog, r.texts], [true, ['Editar', 'Borrar']], role);
  }
  // un popover abierto cuenta; un documento que no sabe de popovers no rompe la prueba
  const pop = { querySelectorAll: (sel) => { if (sel.includes(':popover-open')) { if (sel.includes('role=')) throw new SyntaxError('unknown pseudo-class'); return [el({ popover: 'auto' }, 'Copiar enlace')]; } return []; } };
  let r = lp.probeDocument(pop, { screen: 'Compartir', trigger: 'Compartir', texts: ['Copiar enlace'] });
  assert.deepStrictEqual([r.dialog, r.texts], [true, ['Copiar enlace']]);
  const sinPopover = { querySelectorAll: (sel) => { if (sel.includes(':popover-open')) throw new SyntaxError('unknown pseudo-class'); return sel.includes('role="dialog"') ? [el({ role: 'dialog' }, 'Generar')] : []; } };
  r = lp.probeDocument(sinPopover, { screen: 'Probar', trigger: 'Probar', texts: ['Generar'] });
  assert.deepStrictEqual([r.dialog, r.texts], [true, ['Generar']]);
  assert.match(lp.SELECTOR, /role="menu"/);
  assert.match(lp.SELECTOR, /role="listbox"/);
  assert.match(lp.SELECTOR, /popover-open/);
});

test('Capa_ConstruidaEnLaPagina_NombraMenuYLista @capa-de-la-maqueta', () => {
  const m = mundoConCapa();
  humoDeCapa(m, { screen: 'Probar', trigger: 'Probar', dialog: false, texts: ['nombra-menu'] });
  const r = checkCon(m.s);
  assert.strictEqual(r.rc, 2, r.out);
  assert.match(r.out, /un menú, una lista desplegable o un popover/);
});

test('LayerProbe_MenuQueYaEstaba_NoCuentaComoAbierto @capa-de-la-maqueta', () => {
  const lp = require(LAYER_PROBE);
  const el = (attrs, text, padre = null) => ({ getAttribute: (k) => attrs[k] ?? null, textContent: text, hidden: false, parentElement: padre });
  const menu = el({ role: 'menu' }, 'Inicio Facturas Editar Borrar');
  const doc = (els) => ({ querySelectorAll: (sel) => (sel.includes('role="menu"') ? els : []) });
  // el menú de la barra ya estaba antes del click: no es lo que se abrió
  const antes = lp.antesDe(doc([menu]));
  let r = lp.probeDocument(doc([menu]), { screen: 'Acciones', trigger: 'Más', texts: ['Editar', 'Borrar'], antes });
  assert.deepStrictEqual([r.dialog, r.texts], [false, []]);
  // sin la foto de antes, un menú no se puede dar por abierto
  r = lp.probeDocument(doc([menu]), { screen: 'Acciones', trigger: 'Más', texts: ['Editar', 'Borrar'] });
  assert.strictEqual(r.dialog, false);
  // un menú nuevo, sí; uno dentro de un contenedor escondido, no
  const nuevo = el({ role: 'menu' }, 'Editar Borrar');
  r = lp.probeDocument(doc([menu, nuevo]), { screen: 'Acciones', trigger: 'Más', texts: ['Editar', 'Borrar'], antes });
  assert.deepStrictEqual([r.dialog, r.texts], [true, ['Editar', 'Borrar']]);
  const escondido = el({ role: 'menu' }, 'Editar Borrar', el({ 'aria-hidden': 'true' }, ''));
  r = lp.probeDocument(doc([escondido]), { screen: 'Acciones', trigger: 'Más', texts: ['Editar', 'Borrar'], antes: lp.antesDe(doc([])) });
  assert.strictEqual(r.dialog, false);
});

test('Capa_PantallaRepetida_EsOtroCasoDeLaCapa @capa-de-la-maqueta', () => {
  // un modelo que trae el caso de error como la pantalla entera repetida: es otro caso de la misma capa
  const conError = { ...CAPA_PROBAR, state: 'con error', elements: [{ kind: 'heading', text: 'Probar la plantilla' }, { kind: 'message', text: 'La plantilla tiene un error' }] };
  const m = mundoConCapa([CAPA_EDITAR, CAPA_PROBAR, conError], PANTALLA_CAPA.replace('</div>;', '<p>La plantilla tiene un error</p></div>;'));
  humoDeCapa(m, { screen: 'Probar', trigger: 'Probar', dialog: true, texts: ['Probar la plantilla', 'Generar', 'Repetida sola'] });
  const r = checkCon(m.s);
  assert.strictEqual(r.rc, 2, r.out);
  assert.match(r.out, /ninguna prueba muestra adentro el caso «con error» \(«(Probar la plantilla», «)?La plantilla tiene un error»\)/);
});

// 🔴 Falla con: leer el botón y la pantalla de abajo hasta el primer «»»: un botón «Siguiente »» deja la capa sin reconocer.
test('Capa_DisparadorConComilla_SeReconoce @capa-de-la-maqueta', () => {
  const mk = require(path.join(__dirname, '..', 'mockup.js'));
  const abajo = { name: 'Paso »', elements: [{ kind: 'heading', text: 'Paso uno' }, { kind: 'button', text: 'Siguiente »' }] };
  const capa = { name: 'Confirmar', presentation: 'layer', over: 'Paso »', trigger: 'Siguiente »', elements: [{ kind: 'heading', text: '¿Seguimos?' }] };
  const html = mk.renderMockup({ title: 'Pasos', screens: [abajo, capa] });
  const capas = mk.mockupLayers(html);
  assert.deepStrictEqual(capas.map((c) => [c.name, c.trigger, c.over]), [['Confirmar', 'Siguiente »', 'Paso »']]);
});

// 🔴 Falla con: exigir dentro de la ventana el texto de ayuda de un campo (placeholder): la prueba en vivo lee el texto, no
//    los atributos, y la capa salía «sin» él aunque estuviera.
test('Capa_PlaceholderNoSeExigeAdentro @capa-de-la-maqueta', () => {
  const conCampo = { ...CAPA_PROBAR, elements: [...CAPA_PROBAR.elements, { kind: 'field', label: 'Nombre', placeholder: 'Escribí el nombre' }] };
  const m = mundoConCapa([CAPA_EDITAR, conCampo], PANTALLA_CAPA.replace('</div>;', '<label>Nombre<input placeholder="Escribí el nombre" /></label></div>;'));
  humoDeCapa(m, { screen: 'Probar', trigger: 'Probar', dialog: true, texts: ['Probar la plantilla', 'Generar', 'Nombre'] });
  const r = checkCon(m.s);
  assert.doesNotMatch(r.out, /\(12\)[^\n]*Escribí el nombre/, r.out);
});

// 🔴 Falla con: sin navegador, dar por visible un menú escondido por CSS (display:none, visibility:hidden, una clase) y el
//    texto escondido dentro de la ventana.
test('LayerProbe_EscondidoPorCss_NoCuenta @capa-de-la-maqueta', () => {
  const lp = require(LAYER_PROBE);
  const estilos = new Map();
  const win = { getComputedStyle: (n) => estilos.get(n) || { display: 'block', visibility: 'visible' } };
  const ownerDocument = { defaultView: win };
  const texto = (t) => ({ nodeType: 3, textContent: t });
  const el = (attrs, hijos, padre = null) => {
    const e = { nodeType: 1, getAttribute: (k) => attrs[k] ?? null, hidden: false, parentElement: padre, ownerDocument, childNodes: hijos };
    Object.defineProperty(e, 'textContent', { get: () => hijos.map((h) => h.textContent).join('') });
    for (const h of hijos) if (h.nodeType === 1) h.parentElement = e;
    return e;
  };
  const doc = (els) => ({ querySelectorAll: (sel) => (sel.includes('role="menu"') ? els : []) });
  const antes = lp.antesDe(doc([]));
  const menu = el({ role: 'menu' }, [texto('Editar Borrar')]);
  estilos.set(menu, { display: 'none', visibility: 'visible' });
  let r = lp.probeDocument(doc([menu]), { screen: 'Acciones', trigger: 'Más', texts: ['Editar'], antes });
  assert.strictEqual(r.dialog, false, 'un menú con display:none no está abierto');
  estilos.set(menu, { display: 'block', visibility: 'hidden' });
  r = lp.probeDocument(doc([menu]), { screen: 'Acciones', trigger: 'Más', texts: ['Editar'], antes });
  assert.strictEqual(r.dialog, false, 'ni con visibility:hidden');
  // una ventana visible con una parte escondida: lo escondido no cuenta como adentro
  const oculto = el({}, [texto(' Borrar')]);
  const ventana = el({ role: 'menu' }, [texto('Editar'), oculto]);
  estilos.set(oculto, { display: 'none', visibility: 'visible' });
  r = lp.probeDocument(doc([ventana]), { screen: 'Acciones', trigger: 'Más', texts: ['Editar', 'Borrar'], antes });
  assert.deepStrictEqual([r.dialog, r.texts], [true, ['Editar']]);
});

test('Capa_MotivoDeUnaCasilla_NoSeExigeAdentro @capa-de-la-maqueta', () => {
  // el motivo de una casilla deshabilitada va como atributo title: la prueba en vivo lee el texto, no los atributos
  const conCasilla = { ...CAPA_PROBAR, elements: [...CAPA_PROBAR.elements, { kind: 'checkbox', label: 'Publicar', disabled: true, title: 'Requiere permiso de publicación' }] };
  const m = mundoConCapa([CAPA_EDITAR, conCasilla], PANTALLA_CAPA.replace('</div>;', '<input type="checkbox" disabled title="Requiere permiso de publicación" />Publicar</div>;'));
  humoDeCapa(m, { screen: 'Probar', trigger: 'Probar', dialog: true, texts: ['Probar la plantilla', 'Generar', 'Publicar'] });
  const r = checkCon(m.s);
  assert.doesNotMatch(r.out, /\(12\)[^\n]*Requiere permiso de publicación/, r.out);
});
