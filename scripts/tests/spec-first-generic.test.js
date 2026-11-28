'use strict';
// spec-first-generic.test.js — el revisor spec-first sirve para cualquier organización y cualquier lenguaje.
//
// El revisor, su sección del catálogo y sus traducciones a Codex no nombran a una organización, a un cliente ni a un
// tipo de su framework: lo propio de una organización vive en su paquete. Lo específico de cada lenguaje vive en una
// sola sección del revisor, «Patrones por familia de lenguaje», con un bloque `###` por familia. Cada familia tiene que
// seguir nombrando sus frameworks y sus patrones dentro de su propio bloque (y, donde importa, dentro de su renglón):
// buscarlos en toda la sección deja pasar un recorte fino, porque «Svelte» aparece en «SvelteKit» y `@Get` en
// `@GetMapping`. La última prueba lo comprueba en memoria: quitar uno solo de esos nombres pone la verificación en rojo.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const AGENT = path.join(ROOT, 'agents', 'tycon-spec-first-checker.md');
const CATALOG = path.join(ROOT, 'guides', 'advisor-rules-catalog.md');
const TRANSLATIONS = ['agents', 'agents-native'].map((d) => path.join(ROOT, 'adapters', 'codex', d, 'tycon-spec-first-checker.toml'));
const PATTERNS_HEADING = '## Patrones por familia de lenguaje';

// nombres de una organización, de un cliente o de tipos de su framework: no van en el núcleo. «tycon» seguido de un
// guion es el prefijo de los nombres de revisor, y `.tycon/` es la carpeta donde se instala el arnés: ninguno de los
// dos nombra a la organización.
const BANNED = [/(?<![.\w])tycon(?![\w-])/i, /bizuit/i, /ceibo/i, /IPluginEndpointBuilder/, /SafeQueryBuilder/, /BizuitUserContext/];

// Cada familia: el comienzo de su título `###`, lo que su bloque tiene que nombrar (`block`), los renglones que tiene
// que tener (`bullets`, por el comienzo de su etiqueta en negrita) y lo que cada renglón tiene que nombrar.
const BACKEND = ['Endpoint (C1)', 'Error (C5)', 'Servicio (C7)', 'Pruebas excluidas'];
const FAMILIES = [
  { family: '.NET', block: ['Minimal API', 'controladores'], bullets: {
    'Endpoint (C1)': ['MapGet(', '[HttpGet]'], 'Error (C5)': [], 'Servicio (C7)': ['*Service'], 'Pruebas excluidas': ['*Tests.cs'] } },
  { family: 'Node', block: [], bullets: {
    'Endpoint (C1)': ['Express', 'app.get(', 'Fastify', 'Nest', '@Get('], 'Error (C5)': [], 'Servicio (C7)': ['*Service'], 'Pruebas excluidas': ['*.test.ts'] } },
  { family: 'Python', block: [], bullets: {
    'Endpoint (C1)': ['FastAPI', '@app.get(', '@router.post(', 'Flask', '@app.route(', 'Django', 'path(', 'urlpatterns', 'DRF', 'APIView', '@api_view'],
    'Error (C5)': [], 'Servicio (C7)': ['services.py'], 'Pruebas excluidas': ['test_*.py'] } },
  { family: 'Go', block: [], bullets: {
    'Endpoint (C1)': ['http.HandleFunc(', 'gin', 'r.GET(', 'echo', 'e.GET(', 'chi', 'r.Get('], 'Error (C5)': [], 'Servicio (C7)': ['*Service'],
    'Pruebas excluidas': ['*_test.go'] } },
  { family: 'Java y Kotlin', block: ['Spring', 'Kotlin'], bullets: {
    'Endpoint (C1)': ['@GetMapping(', '@PostMapping(', '@RequestMapping('], 'Error (C5)': [], 'Servicio (C7)': ['@Service'], 'Pruebas excluidas': ['src/test/'] } },
  { family: 'Ruby', block: ['Rails'], bullets: {
    'Endpoint (C1)': ['config/routes.rb', 'resources', "get '"], 'Error (C5)': [], 'Servicio (C7)': ['app/services/'], 'Pruebas excluidas': ['*_spec.rb'] } },
  { family: 'PHP', block: ['Laravel'], bullets: {
    'Endpoint (C1)': ['Route::get('], 'Error (C5)': [], 'Servicio (C7)': ['app/Services/'], 'Pruebas excluidas': ['*Test.php'] } },
  { family: 'Frontend', block: [], bullets: {
    'Componente (C2)': ['React', '.tsx', '.jsx', 'Vue', '.vue', 'Svelte', '.svelte'], 'Llamada a un endpoint (C1': ['fetch('],
    'Hook, store o acción (C7)': ['use[A-Z]'], 'Contratos (C3, C8)': ['*Request'], 'Pruebas excluidas': ['*.test.*'] } },
  { family: 'Contratos y modelos', block: [], bullets: {
    '.NET': ['record', '*Request'], 'Node y TypeScript': ['interface', 'zod'], Python: ['BaseModel', '@dataclass', 'serializers', 'DRF'],
    Go: ['struct', 'json:'], 'Java y Kotlin': ['record', 'DTO'], Ruby: ['strong params'], PHP: ['Form Request'] } },
  { family: 'Predicados', block: [], bullets: {
    '.NET': ['.Where('], 'Node y TypeScript': ['.where('], Python: ['Django', '.filter(', 'SQLAlchemy'], Go: ['GORM'],
    'Java y Kotlin': ['JPA', 'Spring Data'], Ruby: ['ActiveRecord', '.where('], PHP: ['Eloquent', '->where('], 'SQL en texto': ['WHERE'] } },
];
for (const f of FAMILIES.slice(0, 7)) for (const b of BACKEND) assert.ok(b in f.bullets, `${f.family}: la lista fija su renglón ${b}`);

const RULE_IDS = ['SPEC-C1', 'SPEC-C2', 'SPEC-C3', 'SPEC-C4', 'SPEC-C5', 'SPEC-C6', 'SPEC-C7', 'SPEC-C8', 'SPEC-C9',
  'SPEC-W1', 'SPEC-W2', 'SPEC-W3', 'SPEC-W4', 'SPEC-W5', 'SPEC-W6', 'SPEC-W7'];

/** El texto de una sección de nivel 2: desde su título hasta el siguiente título de nivel 2, o null. */
function section(text, heading) {
  const start = text.indexOf(heading);
  if (start < 0) return null;
  const rest = text.slice(start + heading.length);
  const end = rest.search(/\n## /);
  return heading + (end < 0 ? rest : rest.slice(0, end));
}

/** Los bloques `###` de una sección, como [título, texto]. */
function blocks(text) {
  return text.split(/\n(?=### )/).filter((b) => b.startsWith('### ')).map((b) => [b.split('\n')[0], b]);
}

/** ¿El texto nombra el patrón como palabra suelta? «chi» no cuenta dentro de «archivo», ni «Svelte» dentro de «SvelteKit». */
function names(text, token) {
  const esc = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pre = /^\w/.test(token) ? '(?<![\\w])' : '';
  const post = /\w$/.test(token) ? '(?![\\w])' : '';
  return new RegExp(pre + esc + post).test(text);
}

/** El renglón de un bloque cuya etiqueta en negrita empieza con `label`, o null. */
function bullet(block, label) {
  return block.split('\n').find((l) => l.startsWith(`- **${label}`)) || null;
}

/** Lo que falta en la sección de patrones de un texto del revisor: familias, renglones o nombres, como lista legible. */
function missingPatterns(agentText) {
  const s = section(agentText, PATTERNS_HEADING);
  if (!s) return [`la sección «${PATTERNS_HEADING.slice(3)}»`];
  const bs = blocks(s);
  const out = [];
  for (const f of FAMILIES) {
    const b = bs.find(([h]) => h.startsWith(`### ${f.family}`));
    if (!b) { out.push(`${f.family}: el bloque`); continue; }
    for (const w of f.block) if (!names(b[1], w)) out.push(`${f.family}: ${w}`);
    for (const [label, words] of Object.entries(f.bullets)) {
      const line = bullet(b[1], label);
      if (!line) { out.push(`${f.family} / ${label}: el renglón`); continue; }
      for (const w of words) if (!names(line, w)) out.push(`${f.family} / ${label}: ${w}`);
    }
  }
  return out;
}

/** Los renglones de un texto que nombran algo de BANNED, con su número. */
function bannedLines(text) {
  return text.split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => BANNED.some((re) => re.test(l)))
    .map(([n, l]) => `${n}: ${l.trim().slice(0, 120)}`);
}

const agent = () => fs.readFileSync(AGENT, 'utf8');
const catalogSection = () => section(fs.readFileSync(CATALOG, 'utf8'), '## Spec-First Checker — `tycon-spec-first-checker`');

test('SpecFirst_RevisorSinNombresDeOrganizacion', () => {
  assert.deepStrictEqual(bannedLines(agent()), [], 'el revisor nombra a una organización, un cliente o un tipo de su framework');
});

test('SpecFirst_CatalogoSinNombresDeOrganizacion', () => {
  const s = catalogSection();
  assert.ok(s, 'el catálogo tiene la sección del revisor spec-first');
  assert.deepStrictEqual(bannedLines(s), [], 'la sección del catálogo nombra a una organización, un cliente o un tipo de su framework');
});

test('SpecFirst_TraduccionesSinNombresDeOrganizacion', () => {
  for (const t of TRANSLATIONS) {
    assert.deepStrictEqual(bannedLines(fs.readFileSync(t, 'utf8')), [], `${path.relative(ROOT, t)} nombra a una organización, un cliente o un tipo de su framework`);
  }
});

test('SpecFirst_PatronesCubrenCadaFamilia', () => {
  assert.deepStrictEqual(missingPatterns(agent()), [], 'familias, renglones o patrones que faltan en la sección de patrones');
});

test('SpecFirst_ReglasYCatalogoRemitenALosPatrones', () => {
  const a = agent();
  const tabla = section(a, '## Catálogo de reglas');
  assert.ok(tabla, 'el revisor tiene su tabla de reglas');
  for (const id of RULE_IDS) assert.ok(tabla.includes(`**${id}**`), `la tabla del revisor conserva ${id}`);
  assert.ok(tabla.includes('Patrones por familia de lenguaje'), 'la tabla remite a la sección de patrones');
  const s = catalogSection();
  for (const id of RULE_IDS) assert.ok(s.includes(`**${id}**`), `el catálogo conserva ${id}`);
  assert.ok(s.includes('Patrones por familia de lenguaje'), 'el catálogo remite a la sección de patrones del revisor');
});

// Quita, en memoria, cada nombre de la lista de su bloque o de su renglón, y cada renglón entero: una sola omisión
// tiene que dejar la verificación en rojo. Si alguna pasa, la lista dejó de frenar ese recorte.
test('SpecFirst_UnaSolaOmisionPoneLaPruebaEnRojo', () => {
  const text = agent();
  const s = section(text, PATTERNS_HEADING);
  assert.ok(s, 'hay sección de patrones para recortar');
  const bs = blocks(s);
  const quedanVerdes = [];
  const probar = (que, original, recortado) => {
    const mutado = text.replace(original, recortado);
    assert.notStrictEqual(mutado, text, `${que}: el recorte cambia el texto`);
    if (missingPatterns(mutado).length === 0) quedanVerdes.push(que);
  };
  let probados = 0;
  for (const f of FAMILIES) {
    const [, b] = bs.find(([h]) => h.startsWith(`### ${f.family}`));
    for (const w of f.block) { probar(`${f.family}: ${w}`, b, b.split(w).join('')); probados++; }
    for (const [label, words] of Object.entries(f.bullets)) {
      const line = bullet(b, label);
      probar(`${f.family} / ${label}: el renglón`, line + '\n', ''); probados++;
      for (const w of words) { probar(`${f.family} / ${label}: ${w}`, line, line.split(w).join('')); probados++; }
    }
  }
  assert.ok(probados > 100, `se probaron ${probados} recortes`);
  assert.deepStrictEqual(quedanVerdes, [], 'recortes que la verificación deja pasar');
});
