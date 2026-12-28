'use strict';

/**
 * config-lint.test.js — el chequeo determinístico de `.tycon/advisors.yaml`.
 *
 * Los tres modos de falla que cubre son todos SILENCIOSOS: una llave que nadie lee, una regla
 * declarada que no puede disparar, y una cobertura que se achica de a una línea por vez.
 *
 * 🔴 El caso que mide el catálogo contra las configuraciones REALES de la máquina vive aparte, en
 * `config-lint-real-configs.test.js`: depende del disco del dev, y en la suite del
 * arranque un proyecto viejo frenaba la actualización del arnés entero.
 *
 * Parte PURA (sin git, sin spawns, sin mirar el disco del dev) — corre en cada arranque.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const cl = require('../lib/config-lint.js');

function labConSpec(contenidoSpec) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'clint-'));
  fs.mkdirSync(path.join(d, 'tests', 'e2e'), { recursive: true });
  fs.writeFileSync(path.join(d, 'tests', 'e2e', 'a.spec.ts'), contenidoSpec);
  return d;
}

// ── (1) llaves que nadie lee ──────────────────────────────────────────────────────────────────
test('una llave de primer nivel que nadie lee se nombra', () => {
  // Un repo puede declarar `advisors:` con la lista de revisores.
  // Ninguna parte del arnés la consulta — el set lo computa el pipeline a partir del diff.
  const h = cl.lintEsquema('advisors:\n  - tycon-story-validator\ni18n:\n  required: false\n');
  assert.equal(h.length, 1);
  assert.equal(h[0].tipo, 'llave-desconocida');
  assert.match(h[0].mensaje, /advisors:/);
});

test('las siglas del rubro para la guía del tester son una llave que se lee', () => {
  assert.deepEqual(cl.lintEsquema('qa_guide_terms: [ACME, X&Y]\n'), []);
  assert.deepEqual(cl.lintEsquema('qa_guide_terms:\n  - ACME\n  - X&Y\n'), []);
});

test('una llave hija mal escrita se nombra con su bloque', () => {
  const h = cl.lintEsquema('e2e:\n  gate: x.sh\n  critical_manifiest: y.txt\n');
  assert.equal(h.length, 1);
  assert.match(h[0].llave, /^e2e\.critical_manifiest$/);
});

test('una llave anidada de más se reporta como fuera de lugar', () => {
  const h = cl.lintEsquema('e2e:\n  gate: x.sh\n  forms:\n    UTAU:\n      critical_manifest: y.txt\n');
  assert.ok(h.some((x) => x.tipo === 'llave-desconocida' && /forms/.test(x.llave)));
  assert.ok(h.some((x) => x.tipo === 'llave-anidada'));
});

test('un mapa que define el PROYECTO no se reporta como anidado', () => {
  // `i18n.audiences` es audiencia→idioma: lo de adentro lo elige el repo, no el arnés.
  assert.deepEqual(cl.lintEsquema('i18n:\n  required: true\n  audiences:\n    operator: es\n    lis_integration: en\n'), []);
});

test('merge.mode (modo PR) y pipeline.story_skill_gate son llaves conocidas', () => {
  // Un backend puede declarar `merge: mode: pr` (lo lee tycon-merge-to-main); si el catálogo no la tiene, es un
  // falso positivo en cada arranque. Ídem el kill-switch por repo del freno de story-a-mano.
  const h = cl.lintEsquema('merge:\n  mode: pr\npipeline:\n  story_gate: true\n  story_skill_gate: false\n');
  assert.deepEqual(h, []);
  // y una hija inventada dentro de merge sí se acusa
  assert.equal(cl.lintEsquema('merge:\n  strategy: squash\n').length, 1);
});

test('merge.check (el control que espera un pedido de GitHub) es una llave conocida', () => {
  // Un repo que vive en GitHub declara el nombre exacto del control de su validación (lo lee scripts/tools/merge-pr.js
  // del arnés). Sin la llave en el catálogo, cada repo que la declare vería «llave desconocida» en cada arranque.
  assert.deepEqual(cl.lintEsquema('merge:\n  mode: pr\n  check: "validacion (Veredicto del cambio)"\n'), []);
  // y la inventada de al lado se sigue acusando
  assert.equal(cl.lintEsquema('merge:\n  mode: pr\n  check: x\n  checks: [a, b]\n').length, 1);
  assert.deepEqual(cl.lintEsquema('merge:\n  mode: pr\n  owner_approval: true\n'), [], 'owner_approval es una llave conocida de merge');
});

test('las llaves del PORTÓN E2E no se acusan: bundle (con sus tres hijas) y required_env', () => {
  // 🔴 Sin las dos llaves en el catálogo, este mismo texto daría 5 hallazgos —dos «llave que nadie
  // lee» y TRES «movela al primer nivel» por las hijas de `bundle`—, o sea que el lint mandaría a
  // romper una config legítima. Las dos llaves las lee `e2e-gate.sh`, no `e2eConfig`, que es
  // exactamente el descuido que el catálogo tiene que atajar cuando el arnés crece.
  const yaml = 'e2e:\n  gate: scripts/e2e-gate.sh\n  frontend_dir: app\n  required_env:\n'
    + '    - E2E_AUDIT_REQUIRED\n  bundle:\n    artifact: dist/form.dev.js\n    sources: src\n'
    + '    rebuild: npm run build:dev\n';
  assert.deepEqual(cl.lintEsquema(yaml), []);
  // y una hija inventada dentro de e2e se sigue acusando (el arreglo no aflojó el bloque entero)
  assert.equal(cl.lintEsquema('e2e:\n  llave_inventada: 1\n').length, 1);
});

// ── el catálogo se audita a sí mismo ────────────────────────────────────────────
// 🔴 EL CASO: al catálogo se le pueden escapar llaves propias (`e2e.bundle`, `e2e.required_env`, leídas por
// `e2e-gate.sh`). Un repo que las declare se comería cinco avisos, tres diciéndole que moviera líneas que están
// bien. El caso de los configs reales no lo ve porque sólo mira lo que los repos YA declaran. Estos tres casos
// cierran eso: miden el catálogo contra el CÓDIGO que lee la config, no contra los repos.

function falsoArnes(contenido) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cfg-lint-'));
  fs.writeFileSync(path.join(dir, 'lector.sh'), contenido);
  return dir;
}

test('🔴 una llave nueva que el arnés parsea y el catálogo no registra sale en rojo', () => {
  // El lector falso hace lo mismo que `e2e-gate.sh`: awk anclado sobre el yaml de la config.
  const dir = falsoArnes('# lee .tycon/advisors.yaml\nawk \'/^[[:space:]]*llave_nueva:[[:space:]]*$/ { en=1 }\'\n');
  const faltan = cl.llavesSinRegistrar(dir);
  assert.deepEqual(faltan.map((f) => f.llave), ['llave_nueva']);
  assert.deepEqual(faltan[0].archivos, ['lector.sh'], 'el rojo tiene que decir DÓNDE se lee la llave');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('una llave ya registrada no molesta, y un archivo que no lee la config se ignora', () => {
  const ok = falsoArnes('# lee .tycon/advisors.yaml\nawk \'/^[[:space:]]*preconditions:[[:space:]]*$/ { en=1 }\'\n');
  assert.deepEqual(cl.llavesSinRegistrar(ok), []);
  fs.rmSync(ok, { recursive: true, force: true });
  // sin la mención de la config, el archivo no es un lector: no se le escanean llaves
  const ajeno = falsoArnes('awk \'/^[[:space:]]*otra_cosa:[[:space:]]*$/ { en=1 }\'\n');
  assert.deepEqual(cl.llavesSinRegistrar(ajeno), []);
  fs.rmSync(ajeno, { recursive: true, force: true });
});

test('el catálogo está al día contra el arnés de verdad', () => {
  const scripts = path.join(__dirname, '..');
  const faltan = cl.llavesSinRegistrar(scripts);
  assert.deepEqual(faltan, [],
    `hay llaves que el arnés lee y ESQUEMA no registra: ${faltan.map((f) => `${f.llave} (${f.archivos.join(', ')})`).join(' · ')}`
    + ' — agregalas al catálogo de config-lint.js con su lector, o a NO_SON_DE_LA_CONFIG si no vienen del yaml');
});

// ── (2) regla publicada y muerta ──────────────────────────────────────────────────────────────
test('un patrón de costura que no matchea ningún spec se reporta como regla muerta', () => {
  const d = labConSpec("test('x', async ({page}) => { await page.goto('/'); });\n");
  const h = cl.lintSeamMuerta("e2e_realness:\n  dev_seam_pattern: 'window\\.__ceibo\\w*Store'\n", d);
  assert.equal(h.length, 1);
  assert.equal(h[0].tipo, 'regla-muerta');
  assert.match(h[0].mensaje, /REAL-C3/);
});

test('si el patrón SÍ matchea, no se dice nada', () => {
  const d = labConSpec("await page.evaluate(() => window.__ceiboPanelStore.open());\n");
  assert.deepEqual(cl.lintSeamMuerta("e2e_realness:\n  dev_seam_pattern: 'window\\.__ceibo\\w*Store'\n", d), []);
});

test('un repo SIN specs no se acusa de tener una regla muerta', () => {
  // Sin specs no hay nada que afirmar: acusar ahí sería ruido en todo repo de backend.
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'clint-vacio-'));
  assert.deepEqual(cl.lintSeamMuerta("e2e_realness:\n  dev_seam_pattern: 'x'\n", d), []);
});

test('un patrón que no es una expresión regular válida se reporta', () => {
  const d = labConSpec('nada\n');
  const h = cl.lintSeamMuerta("e2e_realness:\n  dev_seam_pattern: '([unclosed'\n", d);
  assert.equal(h[0].tipo, 'seam-invalida');
});

// ── (3) la cobertura que se achica ────────────────────────────────────────────────────────────
const EXCL = (...xs) => `e2e_realness:\n  business_endpoint_excludes:\n${xs.map((x) => `    - ${x}`).join('\n')}\n`;

test('una exclusión nueva respecto de lo commiteado se nombra', () => {
  const h = cl.lintExclusionesQueCrecen(EXCL('/api/legacy/', '/api/pedidos/'), EXCL('/api/legacy/'));
  assert.equal(h.length, 1);
  assert.equal(h[0].tipo, 'cobertura-que-baja');
  assert.match(h[0].mensaje, /\/api\/pedidos\//);
  assert.match(h[0].mensaje, /REAL-C2 y REAL-C7/, 'tiene que decir QUÉ afloja, no sólo que cambió');
});

test('sacar una exclusión (subir cobertura) no dispara nada', () => {
  assert.deepEqual(cl.lintExclusionesQueCrecen(EXCL('/api/legacy/'), EXCL('/api/legacy/', '/api/pedidos/')), []);
});

test('sin versión commiteada contra la cual comparar, el chequeo no corre', () => {
  assert.deepEqual(cl.lintExclusionesQueCrecen(EXCL('/api/x/'), null), []);
});

// ── el disparador ─────────────────────────────────────────────────────────────────────────────
test('el hook sólo se activa sobre .tycon/advisors.yaml', () => {
  const { esConfigTycon } = require('../on-config-lint.js');
  assert.equal(esConfigTycon('/r/.tycon/advisors.yaml'), true);
  assert.equal(esConfigTycon('/r/.tycon/advisors.yml'), true);
  assert.equal(esConfigTycon('/r/.tycon/e2e-critical-specs.txt'), false);
  assert.equal(esConfigTycon('/r/src/advisors.yaml'), false, 'un yaml con el mismo nombre fuera de .tycon no es la config del arnés');
  assert.equal(esConfigTycon(''), false);
});

// ── la llave del dev (decisión 341): qué renglón afloja un control, comparando antes y después ──────────────────────
const YAML = '.tycon/advisors.yaml';
const claves = (archivo, viejo, nuevo, tipo = 'afloja') => cl.cambiosDeControl({ archivo, viejo, nuevo }).filter((c) => c.tipo === tipo).map((c) => c.clave);

test('Llave_RenglonesQueAflojan_SeNombranUnoPorUno', () => {
  const base = 'i18n:\n  required: false\n';
  assert.deepStrictEqual(claves(YAML, base, `${base}pipeline:\n  story_gate: false\n`), ['pipeline.story_gate']);
  assert.deepStrictEqual(claves(YAML, base, `${base}pipeline:\n  story_skill_gate: false\n`), ['pipeline.story_skill_gate']);
  assert.deepStrictEqual(claves(YAML, 'pipeline:\n  story_gate: true\n', 'pipeline:\n  story_gate: false\n'), ['pipeline.story_gate']);
  assert.deepStrictEqual(claves(YAML, base, `${base}deep_review: auto\n`), ['deep_review']);
  assert.deepStrictEqual(claves(YAML, EXCL('/api/legacy/'), EXCL('/api/legacy/', '/api/pedidos/')), ['e2e_realness.business_endpoint_excludes']);
  assert.deepStrictEqual(claves(YAML, base, `${base}auto_waive:\n  - REAL-W1\n`), ['auto_waive']);
  assert.deepStrictEqual(claves(YAML, 'auto_waive: [REAL-W1]\n', 'auto_waive: [REAL-W1, DOTNET-W2]\n'), ['auto_waive']);
  // un archivo nuevo cuenta desde cero; el valor queda dicho
  const [c] = cl.cambiosDeControl({ archivo: YAML, viejo: null, nuevo: 'pipeline:\n  story_gate: false\n' });
  assert.strictEqual(c.clave, 'pipeline.story_gate');
  assert.strictEqual(c.valor, 'false');
  assert.match(c.control, /\S/, 'dice qué control afloja');
  // los dos archivos de una palabra
  for (const f of ['.tycon/atdd-gate', '.tycon/story-evidence-gate']) {
    assert.deepStrictEqual(claves(f, null, 'off\n'), [f], `${f}: off`);
    assert.deepStrictEqual(claves(f, 'warn\n', 'OFF\n'), [f], `${f}: OFF, como lo lee el control`);
  }
  // la ruta llega como la escribe la herramienta: absoluta, con barras de Windows o con .yml
  assert.deepStrictEqual(claves('C:\\r\\.tycon\\advisors.yml', base, `${base}deep_review: auto\n`), ['deep_review']);
  assert.deepStrictEqual(claves('/r/.tycon/atdd-gate', '', 'off'), ['.tycon/atdd-gate'], 'la clave es la ruta dentro del repo');
});

test('Llave_SumarOLoQueYaEstaba_NoAfloja', () => {
  // lo que ya estaba (los dos repos de charlas): editar otra clave no cambia nada
  const charla = 'pipeline:\n  story_gate: false\n';
  assert.deepStrictEqual(cl.cambiosDeControl({ archivo: YAML, viejo: charla, nuevo: `${charla}i18n:\n  required: false\n` }), []);
  // sumar un control no afloja
  assert.deepStrictEqual(claves(YAML, '', 'deep_review: always\n'), []);
  assert.deepStrictEqual(claves(YAML, '', 'deep_review_always_paths:\n  - src/pagos/**\n'), []);
  assert.deepStrictEqual(claves('.tycon/atdd-gate', null, 'block\n'), []);
  // `off` del pase es un pedido que sin firma no saltea: no afloja
  assert.deepStrictEqual(claves(YAML, '', 'deep_review: off\n'), []);
  // sacar el renglón que aflojaba, tampoco
  assert.deepStrictEqual(claves(YAML, charla, ''), []);
  assert.deepStrictEqual(claves(YAML, EXCL('/api/legacy/', '/api/pedidos/'), EXCL('/api/legacy/')), []);
  // un comentario que nombra la clave no cuenta
  assert.deepStrictEqual(claves(YAML, '', '# pipeline:\n#   story_gate: false\n'), []);
  // otro archivo
  assert.deepStrictEqual(cl.cambiosDeControl({ archivo: 'src/advisors.yaml', viejo: '', nuevo: charla }), []);
});

// 🔴 Falla con (pase a fondo): pasar de lo que el repo sumaba a apagado da dos renglones, y el segundo dice «vuelve a lo
// de fábrica, sin firma», que es falso: es una sola cosa, que afloja
test('Llave_DeLoSumadoAApagado_UnSoloRenglon', () => {
  const tipos = (archivo, viejo, nuevo) => cl.cambiosDeControl({ archivo, viejo, nuevo }).map((c) => `${c.tipo} ${c.clave}`);
  assert.deepStrictEqual(tipos('.tycon/atdd-gate', 'block\n', 'off\n'), ['afloja .tycon/atdd-gate']);
  assert.deepStrictEqual(tipos('.tycon/story-evidence-gate', 'block\n', 'off\n'), ['afloja .tycon/story-evidence-gate']);
  assert.deepStrictEqual(tipos(YAML, 'deep_review: always\n', 'deep_review: auto\n'), ['afloja deep_review']);
  // volver a lo de fábrica sigue siendo eso
  assert.deepStrictEqual(tipos('.tycon/atdd-gate', 'block\n', null), ['saca-lo-sumado .tycon/atdd-gate']);
  assert.deepStrictEqual(tipos(YAML, 'deep_review: always\n', ''), ['saca-lo-sumado deep_review']);
});

test('Llave_SacarLoQueElRepoSumaba_NoPreguntaYSeNombra', () => {
  assert.deepStrictEqual(claves(YAML, 'deep_review: always\n', '', 'saca-lo-sumado'), ['deep_review']);
  assert.deepStrictEqual(claves(YAML, 'deep_review_always_paths:\n  - src/pagos/**\n  - db/**\n', 'deep_review_always_paths:\n  - db/**\n', 'saca-lo-sumado'), ['deep_review_always_paths']);
  assert.deepStrictEqual(claves('.tycon/atdd-gate', 'block\n', null, 'saca-lo-sumado'), ['.tycon/atdd-gate']);
  assert.deepStrictEqual(claves(YAML, 'deep_review: always\n', ''), [], 'no afloja: vuelve a lo de fábrica');
  // `always` que pasa a `auto`: saca lo sumado y además afloja
  assert.deepStrictEqual(claves(YAML, 'deep_review: always\n', 'deep_review: auto\n'), ['deep_review']);
});

test('Llave_ArchivosQueAflojan_PorSuRuta', () => {
  for (const p of ['/r/.tycon/advisors.yaml', '/r/.tycon/advisors.yml', 'C:\\r\\.tycon\\atdd-gate', '.tycon/story-evidence-gate']) assert.strictEqual(cl.esArchivoQueAfloja(p), true, p);
  for (const p of ['/r/src/advisors.yaml', '/r/.tycon/exemptions.jsonl', '/r/.tycon/atdd-gate.bak', '', null]) assert.strictEqual(cl.esArchivoQueAfloja(p), false, String(p));
});

// 🔴 Falla con: una lista escrita en otra forma de YAML (el `-` sin sangría, `[` en varios renglones, un valor suelto, un
// comentario en la llave, un mapa en un renglón) que suma una excepción sin que se la vea. Estas listas las lee un
// agente: cuenta cualquier forma
test('Llave_ListasEnCualquierForma_SeVenIgual', () => {
  const casos = [
    ['auto_waive', 'i18n:\n  required: false\n', 'i18n:\n  required: false\nauto_waive:\n- SEC-W1\n', 'SEC-W1'],
    ['auto_waive', '', 'auto_waive: [\n  SEC-W1,\n]\n', 'SEC-W1'],
    ['auto_waive', '', 'auto_waive: SEC-W1\n', 'SEC-W1'],
    ['auto_waive', 'auto_waive: [SEC-W1]\n', "auto_waive: [SEC-W1, 'SEC-W2']\n", 'SEC-W2'],
    ['e2e_realness.business_endpoint_excludes', 'e2e_realness:\n  business_endpoint_excludes: # lista\n    - /a\n', 'e2e_realness:\n  business_endpoint_excludes: # lista\n    - /a\n    - /b\n', '/b'],
    ['e2e_realness.business_endpoint_excludes', '', 'e2e_realness: {business_endpoint_excludes: [/x]}\n', '/x'],
    ['e2e_realness.business_endpoint_excludes', '', 'e2e_realness:\n  business_endpoint_excludes:\n  - /c\n', '/c'],
  ];
  for (const [clave, viejo, nuevo, valor] of casos) {
    const c = cl.cambiosDeControl({ archivo: YAML, viejo, nuevo }).filter((x) => x.tipo === 'afloja');
    assert.deepStrictEqual(c.map((x) => [x.clave, x.valor]), [[clave, valor]], JSON.stringify(nuevo));
  }
  // lo que ya estaba, otra llave o un comentario nuevo no aflojan
  assert.deepStrictEqual(claves(YAML, 'auto_waive:\n  - A\n', 'auto_waive:\n- A   # la misma\ni18n:\n  required: true\n'), []);
  assert.deepStrictEqual(claves(YAML, 'auto_waive: [A, B]\n', 'auto_waive:\n  - A\n'), []);
});

// 🔴 Falla con: la misma ruta escrita de otra forma no es el mismo archivo para la herramienta de edición
test('Llave_LaMismaRutaEscritaDeOtraForma_EsElMismoArchivo', () => {
  assert.strictEqual(cl.relQueAfloja('/r/.tycon/./atdd-gate'), '.tycon/atdd-gate');
  assert.strictEqual(cl.relQueAfloja('/r/otra/../.tycon/advisors.yaml'), '.tycon/advisors.yaml');
});

// 🔴 Falla con: un renglón de la llave que apaga el freno de producción, el de borrar datos o el de cambiar quién ve qué
// (decisión 354: esos no se apagan con la llave). Las claves que afloja son estas, y las leen sólo estos guiones: una
// clave nueva, o un guion nuevo que lee una de ellas, pide mirarlo acá antes de entrar.
// en un clon de las skills sin el resto del arnés (la suite rápida del arranque) no están los frenos que mira
const RAIZ_DEL_ARNES = path.join(__dirname, '..', '..', '..', '..');
const SIN_EL_ARNES = !fs.existsSync(path.join(RAIZ_DEL_ARNES, 'scripts', 'hooks')) && 'sólo con el arnés al lado de las skills';
test('Llave_NoTocaProduccionBorradoNiPermisos', { skip: SIN_EL_ARNES }, () => {
  const RAIZ = RAIZ_DEL_ARNES;
  const CLAVES = ['story_gate', 'story_skill_gate', 'business_endpoint_excludes', 'deep_review', 'auto_waive', 'atdd-gate', 'story-evidence-gate'];
  // todo lo que la llave puede aflojar sale de una de estas claves
  const todas = cl.cambiosDeControl({ archivo: '.tycon/advisors.yaml', viejo: 'deep_review_always_paths:\n  - x\n',
    nuevo: 'pipeline:\n  story_gate: false\n  story_skill_gate: false\ndeep_review: auto\ne2e_realness:\n  business_endpoint_excludes:\n    - a\nauto_waive:\n  - b\n' })
    .concat(cl.cambiosDeControl({ archivo: '.tycon/atdd-gate', viejo: null, nuevo: 'off' }), cl.cambiosDeControl({ archivo: '.tycon/story-evidence-gate', viejo: 'block', nuevo: 'off' }));
  for (const c of todas) assert.ok(CLAVES.concat('deep_review_always_paths').some((k) => c.clave.endsWith(k)), c.clave);
  // la llave misma: el gancho que pide el click y el portón que lo dice en el pedido
  const LECTORES = ['skills/tycon-pipeline/scripts/on-frontmatter-write.js', 'scripts/ci/tycon-ci-gate.js', 'scripts/lib/org-config.js', 'scripts/lib/team-repos.js', 'scripts/tools/coordination.js',
    // pasa `deep_review.default` del perfil de la organización a sus modos de trabajo
    'scripts/tools/convert-to-modes.js',
    ...['config-lint', 'config-source', 'story-gate-io', 'story-gate', 'story-claim-check', 'story-skill-gate-io', 'story-skill-gate',
      'adversarial-skip', 'pipeline-deep-review', 'pipeline-models', 'pipeline-shared', 'pipeline-start', 'plan-review', 'review-policy',
      'run-size', 'atdd-commit-gate', 'atdd-preedit', 'story-evidence-gate'].map((n) => `skills/tycon-pipeline/scripts/lib/${n}.js`),
    ...['on-story-gate', 'on-story-skill-gate', 'on-pre-commit', 'pipeline'].map((n) => `skills/tycon-pipeline/scripts/${n}.js`)];
  // los frenos de producción, de borrar datos y de cambiar quién ve qué: ninguno lee una clave de la llave
  const FRENOS = ['scripts/hooks/prod-access-guard.js', 'scripts/hooks/prod-firewall-close.js', 'scripts/hooks/production-notice.js',
    'scripts/hooks/safety-guard-pre.sh', 'skills/tycon-pipeline/scripts/lib/save-brake.js', 'skills/tycon-pipeline/scripts/lib/marker-adhoc.js'];
  const guiones = [];
  const recorrer = (dir) => {
    for (const e of fs.readdirSync(path.join(RAIZ, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) { if (!/^(tests?|fixtures|node_modules)$/.test(e.name)) recorrer(rel); } else if (/\.(js|sh)$/.test(e.name) && !/test/.test(e.name)) guiones.push(rel);
    }
  };
  recorrer('scripts');
  recorrer('skills');
  const deLaClave = (texto) => CLAVES.filter((k) => new RegExp(`(^|[^\\w-])${k.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')}(?![\\w-])`).test(texto));
  const lectores = guiones.filter((g) => deLaClave(fs.readFileSync(path.join(RAIZ, g), 'utf8')).length);
  for (const f of FRENOS) assert.ok(fs.existsSync(path.join(RAIZ, f)), `${f}: el freno sigue donde estaba`);
  assert.deepStrictEqual(lectores.filter((g) => FRENOS.includes(g)), [], 'un freno de producción, borrado o permisos lee una clave de la llave');
  assert.deepStrictEqual(lectores.filter((g) => !LECTORES.includes(g)), [], 'un guion nuevo lee una clave de la llave: mirá que no sea de producción, borrado o permisos y sumalo');
});
