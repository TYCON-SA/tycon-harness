'use strict';

/**
 * reviewer-lists.test.js — lo que un revisor dice que busca es lo mismo que lo que lo dispara.
 *
 * Lo que sostiene: un revisor que el pipeline lanza por un archivo de Python, Go, Java o Ruby sabe qué buscar en ese
 * archivo. Si el disparo reconoce un lenguaje o una marca que el texto del revisor no nombra, el revisor devuelve
 * «limpio» sin haber mirado (el «falso limpio»). Las listas viven en code-files.js; el texto de cada revisor las nombra
 * y esta prueba compara las dos.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.TYCON_PACKS_DEFAULT = (process.env.TYCON_PACKS_DEFAULT || '').trim() || 'all';

const SCRIPTS = path.resolve(__dirname, '..');
const RAIZ = path.resolve(SCRIPTS, '..', '..', '..');
const cf = () => require(path.join(SCRIPTS, 'lib', 'code-files.js'));
const revisor = (nombre) => fs.readFileSync(path.join(RAIZ, 'agents', `${nombre}.md`), 'utf8');
const setDe = (repo, files, story = null) => require(path.join(SCRIPTS, 'pipeline.js')).computeAdvisorSet({ repo, story, files }).all;
const repoCon = (archivos) => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'revisor-listas-'));
  for (const [rel, txt] of Object.entries(archivos)) {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), txt);
  }
  return repo;
};

// 🔴 Falla con: deferral-tracker se lanza por una prueba salteada de pytest o de Go, pero su texto sólo nombraba las de
//    JS y xUnit; y una prueba de Java, Kotlin, Ruby o Swift salteada no se reconocía como prueba ni como salteada.
test('DeferralTracker_LasMarcasDelTextoSonLasDelDisparo', () => {
  const { SKIP_MARKS, hasSkipMark, isTestFile } = cf();
  assert.ok(Array.isArray(SKIP_MARKS) && SKIP_MARKS.length, 'las marcas de prueba salteada, por lenguaje, en una lista');
  const texto = revisor('tycon-deferral-tracker');
  for (const g of SKIP_MARKS) {
    assert.ok(texto.includes(g.language), `el texto nombra ${g.language}`);
    for (const m of g.marks) {
      assert.ok(texto.includes(`\`${m}\``), `el texto nombra la marca ${m} (${g.language})`);
      assert.ok(hasSkipMark(m, g.example), `la marca ${m} se reconoce en ${g.example}`);
    }
    assert.ok(isTestFile(g.example), `${g.example} es una prueba`);
  }
  for (const lenguaje of ['Python', 'Go', 'Java', 'Kotlin', 'Ruby', 'Swift']) {
    assert.ok(SKIP_MARKS.some((g) => g.language.includes(lenguaje)), `hay marcas de ${lenguaje}`);
  }
  // las marcas de un lenguaje sólo valen en sus archivos: `@Disabled` en un .ts no es una prueba salteada
  assert.strictEqual(hasSkipMark('@Disabled', 'a.test.ts'), false);
  assert.strictEqual(hasSkipMark('  skip "falta"', 'a.test.ts'), false);
  assert.strictEqual(hasSkipMark('@Disabled', 'src/test/java/FooTest.java'), true);
  // en Ruby, `skip` y `pending` como clave o variable no son una marca; como opción de un `it`, sí
  for (const no of ['    pending: true,', '  skip: 10,', 'pending = create(:order)']) assert.strictEqual(hasSkipMark(no, 'spec/a_spec.rb'), false, no);
  for (const si of ['  it "x", skip: "motivo" do', '  it "x", :skip do', '  xspecify "y" do', '    skip("falta")']) assert.strictEqual(hasSkipMark(si, 'spec/a_spec.rb'), true, si);
  assert.ok(isTestFile('test/test_pedido.rb'), 'Minitest: test_*.rb');
});

test('DeferralTracker_SeLanzaConUnaPruebaSalteadaDeJava', () => {
  const f = 'src/test/java/PedidoTest.java';
  const repo = repoCon({ [f]: 'class PedidoTest {\n  @Disabled("falta el stock")\n  @Test void reserva() {}\n}\n' });
  assert.ok(setDe(repo, [f]).includes('tycon-deferral-tracker'), 'una prueba de Java salteada lanza al revisor');
});

// 🔴 Falla con: i18n se lanza con Python, Go, Ruby, Java, Vue o Svelte, pero su texto sólo sabía de JSX y de .NET.
test('I18n_CadaLenguajeDelDisparoTieneSuFormaEnElTexto', () => {
  const { byLanguage } = cf();
  const texto = revisor('i18n-hardcoded-text-reviewer');
  const tabla = texto.slice(texto.indexOf('<!-- lenguajes:inicio -->'), texto.indexOf('<!-- lenguajes:fin -->'));
  assert.ok(tabla.length > 30, 'el texto trae la tabla de lenguajes entre sus marcas');
  // los que no llevan texto visible propio: el proyecto .NET y los guiones
  for (const { language } of byLanguage().filter((g) => !['.NET (proyecto)', 'Shell'].includes(g.language))) {
    assert.ok(tabla.includes(`| ${language} |`), `la tabla tiene una fila para ${language}`);
  }
  assert.doesNotMatch(texto, /Ceibo/i, 'sin ejemplos de un cliente');
});

// 🔴 Falla con: e2e-realness sólo se lanzaba con `tests/e2e/*.spec.ts`: no veía `e2e/` en la raíz, `playwright/`,
//    `.spec.js`, ni la carpeta que el repo declara.
test('E2eRealness_SeLanzaConLaCarpetaYLasTerminacionesDeLaLista', () => {
  const { E2E_SPEC_EXTS, E2E_DIRS } = cf();
  assert.ok(Array.isArray(E2E_SPEC_EXTS) && E2E_SPEC_EXTS.includes('.spec.js'), 'las terminaciones de una prueba de punta a punta');
  assert.ok(Array.isArray(E2E_DIRS) && E2E_DIRS.includes('playwright'), 'las carpetas que el revisor reconoce sin que se declaren');
  const texto = revisor('tycon-e2e-realness-checker');
  for (const e of E2E_SPEC_EXTS) assert.ok(texto.includes(`\`${e}\``), `el texto nombra ${e}`);
  for (const d of E2E_DIRS) assert.ok(texto.includes(`\`${d}/\``), `el texto nombra la carpeta ${d}/`);
  assert.match(texto, /specs_dir/, 'el texto dice que lee la carpeta declarada');
  assert.doesNotMatch(texto, /ceibo/i, 'sin ejemplos de un cliente');
  const vacio = repoCon({});
  for (const f of ['e2e/login.spec.js', 'playwright/pedido.spec.ts', 'apps/web/tests/e2e/alta.spec.mjs']) {
    assert.ok(setDe(vacio, [f]).includes('tycon-e2e-realness-checker'), `${f} lanza al revisor`);
  }
  assert.ok(!setDe(vacio, ['src/util.spec.ts']).includes('tycon-e2e-realness-checker'), 'una prueba unitaria no es de punta a punta');
  assert.ok(!setDe(vacio, ['cypress/e2e/login.spec.ts']).includes('tycon-e2e-realness-checker'), 'una de Cypress no es de este revisor');
  const declarado = repoCon({ '.tycon/advisors.yaml': 'e2e:\n  specs_dir: qa/flujos\n' });
  assert.ok(setDe(declarado, ['qa/flujos/compra.spec.ts']).includes('tycon-e2e-realness-checker'), 'la carpeta declarada lanza al revisor');
  const { isE2eSpec } = cf();
  assert.ok(isE2eSpec('../Front/qa/flujos/a.spec.ts', { specsDir: 'qa/flujos/' }), 'con el repo adelante y la barra final');
  assert.ok(isE2eSpec('src/a.spec.ts', { specsDir: '.' }), '«.» es todo el repo');
  assert.ok(require(path.join(SCRIPTS, 'lib', 'path-forms.js')).isE2eSpecPath('C:\\r\\playwright\\a.spec.js'), 'el aviso del portón usa la misma lista');
});

// ── La guardiana: todo revisor del núcleo cubre los lenguajes que el núcleo sabe probar ─────────────────────────────
// Cada revisor de agents/ declara en su texto `<!-- lenguajes: <ids> | no-aplica: <ids> (motivo) -->`, o
// `<!-- lenguajes: no mira código (motivo) -->`. Por cada lenguaje que el núcleo prueba, el revisor lo cubre o dice por
// qué no aplica. Que lo cubre se mide con su disparo de verdad: el cálculo de revisores, con un archivo de ese
// lenguaje que el revisor tiene que ver (DISPAROS), y la lista de la vuelta siguiente (que lo relance si ese archivo
// cambia). Lo que falta hoy está en fixtures/reviewer-language-gaps.json y avisa; un faltante que no está ahí frena, y
// también frena un renglón del registro que ya no falta (sale del registro en el mismo commit que lo arregla: así una
// regresión posterior no queda tapada). Con el registro vacío, frena ante cualquier faltante.
const REGISTRO = path.join(__dirname, 'fixtures', 'reviewer-language-gaps.json');

/**
 * Cómo se mide el disparo de cada revisor que mira código: para un lenguaje, un repo de juguete con un archivo de ese
 * lenguaje que lo tiene que lanzar, o null si no hay forma de armarlo. Un revisor que declara lenguajes sin su
 * medición acá tiene el faltante «disparo sin medir».
 */
// La clave con que un disparo trae la historia de la corrida: va al repo de juguete como `HISTORIA_REL` y el cálculo
// de revisores la recibe como la historia, igual que en el pipeline. No es un archivo tocado.
const HISTORIA = '::historia';
const HISTORIA_REL = 'specs/story-9-9.md';
// Una historia GOLD mínima: criterios y tabla de pruebas.
const HISTORIA_GOLD = ['---', 'story: "9.9"', 'status: in-progress', '---', '', '# Story 9.9', '',
  '## Acceptance Criteria', '', '1. **Given** un pedido **Then** se guarda', '', '### Tests', '',
  '| ID | Nombre | AC |', '|---|---|---|', '| T1 | Pedido_SeGuarda | 1 |', ''].join('\n');
const DISPAROS = {
  // una prueba salteada con la marca de su lenguaje
  'tycon-deferral-tracker': (l) => {
    const { SKIP_MARKS, mayHaveSkips, hasSkipMark, extOf } = cf();
    for (const s of l.samples) {
      if (!mayHaveSkips(s)) continue;
      for (const g of SKIP_MARKS) {
        if (g.exts && !g.exts.includes(extOf(s))) continue;
        const txt = `${g.marks[0]}\n`;
        if (hasSkipMark(txt, s)) return { [s]: txt };
      }
    }
    return null;
  },
  // un archivo de código que no es prueba, en un proyecto que declara i18n
  'i18n-hardcoded-text-reviewer': (l) => {
    const s = l.samples.find((x) => !cf().isTestFile(x));
    return s ? { '.tycon/advisors.yaml': 'i18n:\n  required: true\n', [s]: 'x\n' } : null;
  },
  // un archivo de código (no de prueba) que importa un SDK de modelos en su lenguaje
  'llm-cost-reviewer': (l) => {
    const IMPORTS = {
      csharp: 'using Anthropic.SDK;\n', typescript: "import Anthropic from '@anthropic-ai/sdk';\n", python: 'import anthropic\n',
      go: 'import "github.com/anthropics/anthropic-sdk-go"\n', 'java-kotlin': 'import com.anthropic.client.AnthropicClient;\n',
      rust: 'use async_openai::Client;\n',
    };
    const s = l.samples.find((x) => !cf().isTestFile(x) && !cf().isE2eSpec(x));
    return s && IMPORTS[l.id] ? { [s]: IMPORTS[l.id] } : null;
  },
  // un archivo de código (no de prueba) que traga un error con la forma de su lenguaje; en bash, cualquier guion
  'tycon-silent-failure-hunter': (l) => {
    const TRAGA = {
      csharp: 'try { Guardar(); } catch { }\n', typescript: 'try { guardar(); } catch { }\n',
      python: 'try:\n    guardar()\nexcept Exception:\n    pass\n', go: 'if err := guardar(); err != nil {\n\treturn nil\n}\n',
      'java-kotlin': 'try { guardar(); } catch (Exception e) { }\n', rust: 'let _ = guardar();\n', bash: 'cp a b 2>/dev/null || true\n',
    };
    const s = l.samples.find((x) => !cf().isTestFile(x) && !cf().isE2eSpec(x));
    return s && TRAGA[l.id] ? { [s]: TRAGA[l.id] } : null;
  },
  // una prueba de punta a punta
  'tycon-e2e-realness-checker': (l) => {
    const s = l.samples.find((x) => cf().isE2eSpec(x));
    return s ? { [s]: 'test("x", async () => {})\n' } : null;
  },
  // la historia GOLD con un archivo de código del lenguaje: a los dos los lanza la historia, y leen el código del diff
  'tycon-ac-coverage-checker': (l) => {
    const s = l.samples.find((x) => !cf().isTestFile(x) && !cf().isE2eSpec(x));
    return s ? { [HISTORIA]: HISTORIA_GOLD, [s]: 'x\n' } : null;
  },
  'tycon-spec-first-checker': (l) => {
    const s = l.samples.find((x) => !cf().isTestFile(x) && !cf().isE2eSpec(x));
    return s ? { [HISTORIA]: HISTORIA_GOLD, [s]: 'x\n' } : null;
  },
  // un archivo de código que no es prueba: seguridad mira todo código ejecutable, también un guion
  'tycon-plugin-security-basics': (l) => {
    const s = l.samples.find((x) => !cf().isTestFile(x) && !cf().isE2eSpec(x));
    return s ? { [s]: 'x\n' } : null;
  },
  // un archivo de código que no es prueba: el revisor de pruebas va con todo diff de código fuente
  'tycon-plugin-tests-coverage': (l) => {
    const s = l.samples.find((x) => !cf().isTestFile(x) && !cf().isE2eSpec(x));
    return s ? { [s]: 'x\n' } : null;
  },
};

// Los revisores que no están en el set de revisores: los decide el pipeline aparte. Para un lenguaje, true si el
// pipeline lo lanza con un cambio de ese lenguaje, como lo decide de verdad (null si no hay forma de armarlo). No tienen
// «otra vuelta»: corren una vez, en su paso.
const { execFileSync } = require('child_process');
const WORKER_DE = {
  csharp: 'public class Cobros : BackgroundService { }\n',
  typescript: "import { Worker } from 'bullmq';\nnew Worker('cobros', async () => {});\n",
  python: 'from celery import shared_task\n\n@shared_task\ndef cobrar():\n    pass\n',
  go: 'package cobros\n\nimport "time"\n\nfunc Latir() {\n\tt := time.NewTicker(time.Minute)\n\tfor range t.C {\n\t}\n}\n',
  'java-kotlin': 'class Cobros {\n  @Scheduled(fixedRate = 60000)\n  void cobrar() {}\n}\n',
  rust: 'pub async fn latir() {\n    let mut t = tokio::time::interval(std::time::Duration::from_secs(60));\n    loop { t.tick().await; }\n}\n',
};
const LANZADORES = {
  // el checker de la DoD: un worker del lenguaje en el diff lo lanza. En bash no hay forma de worker que no confunda
  // un servicio con un bucle de reintentos: lo lanza una tanda en curso, que vale para cualquier lenguaje.
  'tycon-dod-runtime-checker': (l) => {
    const s = l.samples.find((x) => !cf().isTestFile(x) && !cf().isE2eSpec(x));
    if (!s) return null;
    const enBash = l.id === 'bash';
    if (!enBash && !WORKER_DE[l.id]) return null;
    const historia = ['---', 'story: "9.9"', 'status: in-progress', ...(enBash ? ['pipelines:', '  - name: A', '    status: in-progress'] : []),
      '---', '# Story 9.9', '', '## Acceptance Criteria', '', '1. **Given** un pedido **Then** se guarda', ''].join('\n');
    const repo = repoCon({ [HISTORIA_REL]: historia });
    // fecha fija y sin mantenimiento automático: el commit de juguete no cambia entre corridas ni deja procesos
    const env = { ...process.env, GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' };
    const g = (...a) => execFileSync('git', ['-C', repo, '-c', 'maintenance.auto=false', ...a], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    g('init', '-q'); g('add', '-A'); g('-c', 'user.email=lab@example.invalid', '-c', 'user.name=lab', 'commit', '-q', '-m', 'base');
    const base = g('rev-parse', 'HEAD');
    fs.mkdirSync(path.dirname(path.join(repo, s)), { recursive: true });
    fs.writeFileSync(path.join(repo, s), enBash ? 'echo x\n' : WORKER_DE[l.id]);
    const { computeDodCheckerNeeded } = require(path.join(SCRIPTS, 'lib', 'pipeline-findings.js'));
    const r = computeDodCheckerNeeded({ story: path.join(repo, HISTORIA_REL), repo, base }, { leerMarcador: () => ({ marker: null, error: null }) });
    // en bash lo lanza la tanda y no mide el lenguaje (dicho arriba); en los demás, que haya visto el worker: invocar
    // por duda (un archivo que no pudo leer) también daría `invoca`
    return enBash ? r.invoca === true : (r.invoca === true && r.preguntas.worker && r.preguntas.worker.respuesta === true);
  },
};

// «No mira código» se mide también por el texto: con superficie `always` o sin superficie el disparo no lo distingue
// (lo lanza todo, o lo lanza el pipeline aparte). Un revisor que busca formas de código las escribe entre comillas
// invertidas: una llamada (`Map()`, `.RequireAuthorization(`), un atributo o anotación (`[Trait(`, `@Scheduled(`), una
// palabra del lenguaje (`catch`, `def`, `func`, `class`, `import`). Uno que lee la historia o los registros puede citar
// un método que la historia nombra o una ruta, pero no las busca: hasta TOPE_FORMAS_NO_MIRA_CODIGO formas pasan.
// Medido sobre los textos de main: los cuatro que dicen no mirar código tienen 0 o 1; los que miran código, de 10 a 99;
// el de cobertura de pruebas, el día que se declaró «no mira código» (#2128), 8. El tope queda en el medio del hueco.
// Límite: mide lo que el texto escribe entre comillas invertidas; una forma de código escrita sin ellas, o en un
// bloque de tres comillas, no cuenta.
const TOPE_FORMAS_NO_MIRA_CODIGO = 4;
const CITA = /`([^`\n]+)`/g;
const ES_CODIGO = /\w+\(\)|\[\w+\(|@\w+\(|=>|\bcatch\b|\bdef\b|\bfunc\b|\bclass\b|\bimport\b|\brequire\(|\.\w+\(/;
/** Las formas de código que busca un texto (cada cita entre comillas invertidas que es código), sin repetir. Las citas
 *  se leen de a pares, de izquierda a derecha: la prosa que queda entre dos citas de un mismo renglón no es una cita. */
function formasDeCodigo(texto) {
  return [...new Set([...String(texto).matchAll(CITA)].filter((m) => ES_CODIGO.test(m[1])).map((m) => m[0]))];
}
/** Lo que le falta a una declaración «no mira código» por su texto: [] si el texto no busca formas de código. */
function noMiraCodigoFaltas(decl, texto) {
  if (!/^no mira código/.test(decl)) return [];
  const formas = formasDeCodigo(texto);
  return formas.length > TOPE_FORMAS_NO_MIRA_CODIGO
    ? [`dice que no mira código y su texto busca formas de código (${formas.length}: ${formas.slice(0, 3).join(', ')})`]
    : [];
}

/** Los faltantes de cada revisor del núcleo: `{ revisor: ['rust', 'go (disparo)', 'sin declarar', …] }`. */
function faltantes() {
  const { TESTED_LANGUAGES } = cf();
  const set = require(path.join(SCRIPTS, 'lib', 'pipeline-advisor-set.js'));
  const ids = TESTED_LANGUAGES.map((l) => l.id);
  const out = {};
  for (const f of fs.readdirSync(path.join(RAIZ, 'agents')).filter((x) => x.endsWith('.md')).sort()) {
    const nombre = f.replace(/\.md$/, '');
    const texto = fs.readFileSync(path.join(RAIZ, 'agents', f), 'utf8');
    const m = texto.match(/<!--\s*lenguajes:([\s\S]*?)-->/);
    const falta = [];
    if (!m) { out[nombre] = ['sin declarar']; continue; }
    const decl = m[1].trim();
    const surface = set.superficieDe(nombre);
    if (/^no mira código/.test(decl)) {
      if (!/^no mira código\s*\(.+\)$/.test(decl)) falta.push('no mira código sin motivo');
      // uno que dice no mirar código no puede lanzarse por un archivo de código
      const deCodigo = surface && !surface.always && TESTED_LANGUAGES.some((l) => l.samples.some((s) => set.advisorAffectedByDelta(nombre, [s]).affected));
      if (deCodigo) falta.push('dice que no mira código y su disparo es de código');
      falta.push(...noMiraCodigoFaltas(decl, texto));
      if (falta.length) out[nombre] = falta;
      continue;
    }
    const [cubre, noAplica = ''] = decl.split('|');
    const cubiertos = cubre.trim().split(/[\s,]+/).filter(Boolean);
    const na = noAplica.replace(/^\s*no-aplica:\s*/, '');
    const motivo = (na.match(/\((.+)\)\s*$/) || [])[1];
    const sinAplicar = na.replace(/\(.*\)\s*$/, '').split(/[\s,]+/).filter(Boolean);
    if (sinAplicar.length && !motivo) falta.push('no-aplica sin motivo');
    for (const x of [...cubiertos, ...sinAplicar]) if (!ids.includes(x)) falta.push(`${x} (no es un lenguaje de la lista)`);
    for (const l of TESTED_LANGUAGES) {
      if (sinAplicar.includes(l.id)) continue;
      if (!cubiertos.includes(l.id)) { falta.push(l.id); continue; }
      if (LANZADORES[nombre]) {
        if (LANZADORES[nombre](l) !== true) falta.push(`${l.id} (disparo)`);
        continue;
      }
      const armar = DISPAROS[nombre];
      if (!armar) { falta.push(`${l.id} (disparo sin medir)`); continue; }
      const armado = armar(l);
      const historia = armado ? armado[HISTORIA] : undefined;
      const archivos = armado ? Object.fromEntries(Object.entries(armado).filter(([k]) => k !== HISTORIA)) : null;
      const repo = archivos && repoCon(historia === undefined ? archivos : { ...archivos, [HISTORIA_REL]: historia });
      const story = historia === undefined ? null : path.join(repo, HISTORIA_REL);
      if (!archivos || !setDe(repo, Object.keys(archivos).filter((x) => !x.startsWith('.tycon/')), story).includes(nombre)) {
        falta.push(`${l.id} (disparo)`);
        continue;
      }
      // y la vuelta siguiente lo relanza si ese archivo cambia
      const relanza = surface && (surface.always || Object.keys(archivos).some((x) => !x.startsWith('.tycon/') && set.advisorAffectedByDelta(nombre, [x]).affected));
      if (!relanza) falta.push(`${l.id} (otra vuelta)`);
    }
    if (falta.length) out[nombre] = falta;
  }
  return out;
}

// A388 · 🔴 Falla con: un revisor con superficie `always` (o sin superficie) declara «no mira código» y su texto busca
//    formas de código (rutas con su autorización, aserciones, dobles): la guardiana lo aceptaba sólo por traer un motivo
//    entre paréntesis, y en Go o Rust el revisor devolvía «limpio» sin saber qué buscar. Lo vio Fable en el #2128 con el
//    revisor de cobertura de pruebas.
test('Guardiana_NoMiraCodigo_ElTextoQueBuscaFormasDeCodigoNoPasa (A388)', () => {
  // el texto del revisor de cobertura de pruebas como estaba cuando se declaró «no mira código» (lo frenó Fable)
  const buscaCodigo = [
    '| **TEST-C3** | `Map()` / endpoint registration sin test | Endpoint registrado con `.RequireAuthorization(roles)` sin un test |',
    'Fix: test de reflection sobre `Map()` que asserta metadata de autorización en cada ruta.',
    '3. **Mapear tests → ACs**: por contrato `[Trait("AC","N")]` / tag `@ac-N` (preferido).',
    'Métodos con branches (`if/else`, `try/catch`, early returns) donde solo el happy path tiene test.',
    'Ejemplo: `VoiceEndpoints.Map()` con `.RequireAuthorization(RoleConstants.Agent)` y un total con `.Values.Sum()`.',
  ].join('\n');
  // el texto de un revisor de la historia: cita archivos y un método por su nombre, no busca formas de código
  const leeLaHistoria = [
    'Para cada método/línea referenciada (`foo() linea NN`): Grep del método en el archivo correspondiente.',
    '`src/x.ts` existe» NO es un finding VAL-C1, es un OK.',
    'Mirar los bloques de código del plan, en cualquier lenguaje, dentro de `### Que hay que hacer`.',
  ].join('\n');
  assert.ok(formasDeCodigo(buscaCodigo).length > TOPE_FORMAS_NO_MIRA_CODIGO, JSON.stringify(formasDeCodigo(buscaCodigo)));
  assert.ok(formasDeCodigo(leeLaHistoria).length <= TOPE_FORMAS_NO_MIRA_CODIGO, JSON.stringify(formasDeCodigo(leeLaHistoria)));
  // la prosa entre dos citas de un renglón no es una cita; y citar tres métodos que nombra la historia no es buscar código
  assert.deepStrictEqual(formasDeCodigo('`a.ts` trae una class nueva y `b.md` la documenta'), []);
  assert.ok(formasDeCodigo('Grep de `guardar()`, `validar()` y `enviar()` en su archivo.').length <= TOPE_FORMAS_NO_MIRA_CODIGO);
  // y la guardiana lo usa: un revisor con «no mira código» y ese texto queda como faltante
  assert.deepStrictEqual(noMiraCodigoFaltas('no mira código (lee la historia)', buscaCodigo).map((x) => x.replace(/\s*\(\d+.*$/, '')),
    ['dice que no mira código y su texto busca formas de código']);
  assert.deepStrictEqual(noMiraCodigoFaltas('no mira código (lee la historia)', leeLaHistoria), []);
});

test('Guardiana_LaListaDeLenguajesSaleDeLoQueElNucleoSabeProbar', () => {
  const { TESTED_LANGUAGES } = cf();
  const runners = require(path.join(SCRIPTS, 'lib', 'test-runners.js'));
  // cada herramienta de fábrica dice qué lenguaje prueba; bash lo prueban las suites del arnés
  for (const f of runners.FACTORY) assert.ok(TESTED_LANGUAGES.some((l) => l.id === f.language), `${f.name}: su lenguaje (${f.language}) está en la lista`);
  const deHerramientas = new Set([...runners.FACTORY.map((f) => f.language), 'bash']);
  assert.deepStrictEqual([...deHerramientas].sort(), TESTED_LANGUAGES.map((l) => l.id).sort(), 'ni un lenguaje de más ni de menos');
  for (const l of TESTED_LANGUAGES) for (const s of l.samples) assert.ok(cf().isCode(s), `${s} es código`);
});

test('Guardiana_NingunRevisorDelNucleoSeQuedaAtras', () => {
  const ahora = faltantes();
  const conocidos = JSON.parse(fs.readFileSync(REGISTRO, 'utf8')).faltantes;
  const nuevos = [];
  const resueltos = [];
  // un revisor registrado «sin declarar» está en camino: mientras se alinea por partes, lo que le falta avisa
  const enCamino = (rev) => (conocidos[rev] || []).includes('sin declarar');
  for (const [rev, lista] of Object.entries(ahora)) for (const x of lista) if (!enCamino(rev) && !(conocidos[rev] || []).includes(x)) nuevos.push(`${rev}: ${x}`);
  for (const [rev, lista] of Object.entries(conocidos)) {
    const hoy = ahora[rev] || [];
    if (!hoy.length) { resueltos.push(`${rev}: ya no le falta nada`); continue; }
    for (const x of lista) if (x !== 'sin declarar' && !hoy.includes(x)) resueltos.push(`${rev}: ${x}`);
  }
  const avisos = Object.entries(ahora).filter(([rev]) => conocidos[rev]).flatMap(([rev, lista]) => lista.filter((x) => enCamino(rev) || (conocidos[rev] || []).includes(x)).map((x) => `${rev}: ${x}`));
  if (avisos.length) console.log(`AVISO — revisores del núcleo que todavía no cubren todos los lenguajes (${avisos.length}):\n  ${avisos.join('\n  ')}`);
  const reg = path.relative(RAIZ, REGISTRO);
  assert.deepStrictEqual(nuevos, [], `un revisor del núcleo se quedó atrás (no está en ${reg}): cubrí el lenguaje, o declaralo con su motivo`);
  assert.deepStrictEqual(resueltos, [], `ya no faltan: sacalos de ${reg} en este mismo commit (si quedaran, una regresión posterior no frenaría)`);
});

// 🔴 Falla con: clasificar el archivo de un hallazgo sin la lista del arnés (una prueba de Go, Python o Java contaba como
//    producción), sin quitarle el renglón que trae pegado (`x.test.js:67`, `x.test.sh#T6`) o sin las carpetas de pruebas
//    que el nombre no delata (`tests/helpers/db.ts`, `e2e/pages/Login.ts`) (A389)
test('ClasificarHallazgo_PruebasDeCadaLenguajeYCarpetas', () => {
  const { classifyFindingFile: k } = cf();
  const casos = {
    'pedido_test.go': 'tests', 'tests/test_pedido.py': 'tests', 'src/test/java/PedidoTest.java': 'tests',
    'src/a.test.js:67': 'tests', 'scripts/tests/x.test.sh#T6': 'tests', 'tests/helpers/db.ts': 'tests',
    'e2e/pages/Login.ts': 'tests', 'playwright/fixtures.ts': 'tests', 'Api.Tests/Helpers.cs': 'tests',
    'src/__tests__/util.ts': 'tests', 'src/test/resources/datos.json': 'tests',
    'src/main/java/Pedido.java': 'produccion', 'src/pedido.ts:12:3': 'produccion', 'lib/testing.js': 'produccion',
    'specs/story-1-2.md': 'story_spec', 'spec/api.md': 'story_spec', 'spec/pedido_spec.rb': 'tests',
    // el renglón pegado, sin una carpeta de pruebas que lo tape
    'pedido_test.go:12': 'tests', 'src/pedido.test.ts:12:3': 'tests', 'x.test.sh#T6': 'tests',
    // carpetas que no son de pruebas aunque se llamen parecido, y archivos que no son código
    'src/latest/x.js': 'produccion', 'config/app.json': 'produccion', 'src/main/java/com/acme/test/Motor.java': 'produccion',
    'src/pages/test/index.tsx': 'produccion', 'packages/playwright/src/server.ts': 'produccion',
    'test/helpers.js': 'tests', './test/helpers.js': 'tests', 'playwright/fixtures.js': 'tests', 'src/contests/x.js': 'produccion',
  };
  const mal = Object.entries(casos).filter(([f, v]) => k(f, { story: 'specs/story-1-2.md' }) !== v).map(([f, v]) => `${f}: ${k(f, { story: 'specs/story-1-2.md' })}, no ${v}`);
  assert.deepStrictEqual(mal, []);
  assert.strictEqual(k('C:\\repo\\pedido_test.go'), 'tests', 'una ruta de Windows');
  assert.strictEqual(k('specs/otra.md', { story: 'specs/story-1-2.md' }), 'produccion', 'el .md de otra historia, fuera de spec/, no es la de ésta');
  assert.strictEqual(k('specs/story-1-2.md', { story: '/repo/specs/story-1-2.md' }), 'story_spec', 'la historia con su ruta absoluta');
});

// 🔴 Falla con: la retrospectiva que clasifica con una lista propia de patrones, o con un comando que, tal como está
//    escrito en su texto, no corre o no da lo que la lista del arnés (A389). Se corre el comando de la fila tal cual
test('Retrospectiva_ClasificaConElComandoDelArnes', () => {
  const texto = revisor('tycon-retrospective-capturer');
  const fila = texto.split('\n').find((l) => l.startsWith('| `advisor_findings_on_verification_artifacts`')) || '';
  assert.ok(fila, 'la fila de la métrica está');
  assert.doesNotMatch(fila, /Patrones de test por stack/, 'sin una lista propia de patrones, que se queda atrás');
  const m = /`(node <arnés>\/skills\/tycon-pipeline\/scripts\/lib\/code-files\.js classify[^`]*)`/.exec(fila);
  assert.ok(m, `la fila trae el comando: ${fila.slice(0, 300)}`);
  // se parte el comando antes de poner las rutas: una raíz con espacios queda en una sola palabra
  const partes = m[1].replace(/\s*<archivos>.*$/, '').replace('<ruta de la story>', '<historia>').split(/\s+/)
    .map((w) => w.replace('<arnés>', RAIZ).replace('<historia>', 'specs/story-1-2.md'));
  const archivos = ['pedido_test.go', 'src/a.test.js:67', 'tests/helpers/db.ts', 'src/pedido.ts', 'specs/story-1-2.md'];
  const r = require('child_process').spawnSync(partes[0], [...partes.slice(1), ...archivos], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual(r.stdout.trim().split('\n'), ['tests\tpedido_test.go', 'tests\tsrc/a.test.js:67', 'tests\ttests/helpers/db.ts',
    'produccion\tsrc/pedido.ts', 'story_spec\tspecs/story-1-2.md']);
});
