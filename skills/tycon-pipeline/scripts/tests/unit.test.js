#!/usr/bin/env node
/**
 * unit.test.js — suite node:test de la capa determinista del harness TYCON.
 *
 * Cubre las funciones más evadibles o sutiles (isGitCommit, matchGlob, advisorsRunSinceStart, parsers de story) y
 * corre solo: con `node --test` (0 deps), cableada a install-tycon-hooks.sh (SessionStart, <2s). Una regresión en la
 * capa determinista se detecta el mismo día, no en la próxima auditoría.
 *
 * Correr: node --test ~/.claude/agent-skills/skills/tycon-pipeline/scripts/tests/unit.test.js
 */

// Estas pruebas llaman a los hooks del cierre con el HOME real (y el instalador las corre en
// cada arranque). Sin esto, sus decisiones de mentira se anotarían en ~/.claude/.tycon-pipeline/frenos.jsonl, que
// sube al buzón y alimenta la métrica «evidencias rechazadas por los hooks del cierre» del tablero.
process.env.TYCON_CLOSURE_RECORD = 'off';
// stable-data: el reloj se lee sólo para fechas relativas al momento (un marcador recién tocado, una hora un minuto
// adelante, una firma de ahora), nunca contra una fecha fija; y los commits de sus repos de juguete no se comparan por
// su sha ni por su fecha. Antes de partirse (T-608) estaba en la lista de las que ya existían por sus commits.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');

// Un repo sin `packs:` activa los paquetes que diga `packs.default` (afuera, sin perfil: ninguno).
// Esta suite corre el pipeline con una HOME aislada y cuenta con «todos los instalados»: lo declara.
process.env.TYCON_PACKS_DEFAULT = (process.env.TYCON_PACKS_DEFAULT || '').trim() || 'all';   // recortada, como el cargador
const os = require('os');
const path = require('path');

const SCRIPTS = path.join(__dirname, '..');
const { isGitCommit, parseAcsFromSpec } = require(path.join(SCRIPTS, 'on-pre-commit.js'));
const { matchGlob, advisorAffectedByDelta, buildStoryDigest, parseFrontmatterList, computeRiskClass,
  computeDepGate, writeFollowups, computeFollowupsStatus,
  computeDeepReviewGate, findRepoRootsForStory, computePreflightFrontmatter, computeModelHint,
  computeToolingExpected, writeFindings, computeFindingsStatus, resolveRunDir,
  normalizeFindingRecord } = require(path.join(SCRIPTS, 'pipeline.js'));
const checks = require(path.join(SCRIPTS, 'lib', 'story-checks.js'));
const { fakeHomeEnv, ponerCarpetaPersonal, conCarpetaPersonal } = require(path.join(__dirname, 'lib', 'fake-home.js'));

// ── isGitCommit — corpus de detección + evasión ──────────────────────────────
test('isGitCommit detecta commits directos y variantes', () => {
  const POSITIVE = [
    'git commit -m "x"',
    'git commit -F /tmp/msg',
    'git -C /repo commit -m x',
    'git -c user.email=a@b commit',
    'cd /repo && git commit -m x',
    'ENV=val git commit -m x',
    'FOO="bar baz" git commit',
    '$(git commit -m x)',
    '( git commit -m x )',
    'bash -c "git commit -m x"',          // wrapper de shell
    "sh -c 'git commit --amend'",
    'zsh -c "cd /x && git commit -m y"',
    '/usr/bin/git commit -m x',
    'true; git commit -m x',
    'echo hi | git commit -F -',
  ];
  for (const cmd of POSITIVE) {
    assert.equal(isGitCommit(cmd), true, `debería detectar: ${cmd}`);
  }
});

test('isGitCommit NO da falsos positivos', () => {
  const NEGATIVE = [
    'git log --grep=commit',
    'git status',
    'echo "git commit"',
    'git diff HEAD',
    'npm test -- commit',
    'git commitish-tool',          // comando que arranca igual pero no es commit
    'cat docs/git-commit-conventions.md',
    'git show --stat',
  ];
  for (const cmd of NEGATIVE) {
    assert.equal(isGitCommit(cmd), false, `NO debería detectar: ${cmd}`);
  }
});

// ── matchGlob — globs vs paths ────────────────────────────────────────────────
test('matchGlob casos núcleo', () => {
  const CASES = [
    ['Services/Foo.cs', '**/*.cs', true],
    ['Foo.cs', '**/*.cs', true],
    ['a/b/c/Foo.cs', '**/*.cs', true],
    ['Foo.ts', '**/*.cs', false],
    ['tests/e2e/x.spec.ts', '**/tests/e2e/**/*.spec.ts', true],
    ['src/tests/e2e/deep/x.spec.ts', '**/tests/e2e/**/*.spec.ts', true],
    ['src/Hubs/ChatHub.cs', '**/Hubs/*.cs', true],
    ['src/NotHubs/ChatHub.cs', '**/Hubs/*.cs', false],
    ['x/lib/llm/client.ts', '**/lib/llm/**', true],
    ['foo.test.ts', '**/*.test.ts', true],
    ['src/a.tsx', '**/*.{ts,tsx}', true],
    ['bar.cs', '*.cs', true], // pattern sin / matchea basename
  ];
  for (const [f, p, expected] of CASES) {
    assert.equal(matchGlob(f, p), expected, `matchGlob('${f}', '${p}') esperaba ${expected}`);
  }
});

test('advisorAffectedByDelta respeta excludePaths y always', () => {
  // silent-failure-hunter excluye tests → delta solo-tests = NO afectado.
  const r1 = advisorAffectedByDelta('tycon-silent-failure-hunter', ['src/__tests__/a.test.ts']);
  assert.equal(r1.affected, false, 'delta solo-tests no toca surface del hunter');
  const r2 = advisorAffectedByDelta('tycon-silent-failure-hunter', ['src/Service.cs']);
  assert.equal(r2.affected, true);
  const r3 = advisorAffectedByDelta('tycon-story-validator', []);
  assert.equal(r3.affected, true, 'always:true re-corre aunque el delta sea vacío');
  const r4 = advisorAffectedByDelta('advisor-inexistente', ['x.cs']);
  assert.equal(r4.affected, true, 'sin surface declarada → rerun conservador');
});

// ── advisorsRunSinceStart — los 3 estados del log (CF-2) ─────────────────────
test('advisorsRunSinceStart: sin log / step5-start solo / completo', () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-test-'));
  const runsDir = path.join(tmpHome, '.claude', '.tycon-pipeline', 'advisor-runs');
  fs.mkdirSync(runsDir, { recursive: true });
  const sid = 'unittest-session';
  const logPath = path.join(runsDir, `${sid}.jsonl`);

  // Cargar pipeline.js con HOME + SID controlados (el módulo resuelve paths al cargar).
  const volverCasa = ponerCarpetaPersonal(tmpHome);
  const prevSid = process.env.CLAUDE_CODE_SESSION_ID;
  process.env.CLAUDE_CODE_SESSION_ID = sid;
  // pipeline.js y sus partes de lib/, que son las que resuelven las rutas al cargar
  for (const k of Object.keys(require.cache)) if (/[\\/]lib[\\/]pipeline-[^\\/]+\.js$/.test(k)) delete require.cache[k];
  delete require.cache[require.resolve(path.join(SCRIPTS, 'pipeline.js'))];
  const pl = require(path.join(SCRIPTS, 'pipeline.js'));
  try {
    // Estado 1: sin log
    let s = pl.advisorsRunSinceStart();
    assert.equal(s.sawStart, false);
    assert.deepEqual(s.ran, []);

    // Estado 2: step5-start con expected, CERO spawns → fail-closed en check-count
    fs.writeFileSync(logPath, JSON.stringify({ ts: 'x', event: 'step5-start', expected: ['a', 'b'] }) + '\n');
    s = pl.advisorsRunSinceStart();
    assert.equal(s.sawStart, true);
    assert.deepEqual(s.expected, ['a', 'b']);
    assert.deepEqual(s.ran, [], 'cero spawns debe reportarse como ran=[] (NO null/fallback)');

    // Estado 3: completo
    fs.appendFileSync(logPath, JSON.stringify({ ts: 'x', advisor: 'a' }) + '\n' + JSON.stringify({ ts: 'x', advisor: 'b' }) + '\n');
    s = pl.advisorsRunSinceStart();
    assert.deepEqual(s.ran.sort(), ['a', 'b']);
  } finally {
    volverCasa();
    if (prevSid === undefined) delete process.env.CLAUDE_CODE_SESSION_ID; else process.env.CLAUDE_CODE_SESSION_ID = prevSid;
    for (const k of Object.keys(require.cache)) if (/[\\/]lib[\\/]pipeline-[^\\/]+\.js$/.test(k)) delete require.cache[k];
    delete require.cache[require.resolve(path.join(SCRIPTS, 'pipeline.js'))];
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

// ── Superficie auditada por advisor (advisorAffectedByDelta) ─────────────────
// Un `.js` de producción despierta a los advisors de código; un test `.js`/`.sh` no. Los dos
// casos van juntos a propósito: el primero evita que los re-loops salteen al cazador cuando su propio fix es un `.js`;
// el segundo impide cerrarlo con `**/*`, que convertiría cada test agregado en superficie de fallos silenciosos.
test('superficie: un .js de producción despierta a security-basics y al cazador de fallos silenciosos', () => {
  for (const advisor of ['tycon-plugin-security-basics', 'tycon-silent-failure-hunter']) {
    const r = advisorAffectedByDelta(advisor, ['/repo/scripts/metrics/medidor.js']);
    assert.equal(r.affected, true, `${advisor} se saltearía con un .js en el delta: ${r.reason}`);
  }
  assert.equal(advisorAffectedByDelta('tycon-silent-failure-hunter', ['/repo/lib/a.mjs']).affected, true);
});

test('superficie: un test .js o una suite .sh NO despiertan al cazador de fallos silenciosos', () => {
  for (const f of ['/repo/tests/medidor.test.js', '/repo/scripts/tests/medidor.test.sh', '/repo/src/__tests__/x.js']) {
    const r = advisorAffectedByDelta('tycon-silent-failure-hunter', [f]);
    assert.equal(r.affected, false, `un test no es superficie de fallos silenciosos: ${f} → ${r.reason}`);
  }
});

// ── Parsers de story (lib/story-checks.js) ────────────────────────────────────
const SAMPLE_STORY = `---
story: "9.9"
status: ready-for-dev
files_to_modify:
  - src/Foo.cs
  - src/Bar.cs
pipelines:
  A-backend:
    status: done
  B-frontend:
    status: pending
    tests_pending:
      - "E2E flujo completo"
---
## Acceptance Criteria

1. **Given** una orden, **When** avanza, **Then** queda en cola.
2. **Given** otra cosa, **When** pasa, **Then** resulta.

### Tests

| T-ID | Test | AC | Nivel | Resultado |
|------|------|----|-------|-----------|
| T1 | Avanza la orden | 1 | unit | cola contiene orden |
| T2 | Otra cosa pasa | 2 | integration | resultado ok |
`;

test('parseAcsFromSpec extrae ACs canónicos', () => {
  assert.deepEqual(checks.parseAcsFromSpec(SAMPLE_STORY), [1, 2]);
  // El parser legacy de on-pre-commit devuelve formato '#N' — mantener contrato.
  assert.deepEqual(parseAcsFromSpec(SAMPLE_STORY), ['#1', '#2']);
});

// El waiver runtime muestra qué dice el AC, además de la RAZÓN por la que no se puede correr y el test que lo cubre:
// sin eso, el usuario firma sobre algo sin nombre.
test('acTextsFromSpec cita el texto de cada AC para el prompt del waiver', () => {
  const t = checks.acTextsFromSpec(SAMPLE_STORY);
  assert.equal(t[1], 'Given una orden, When avanza, Then queda en cola.', 'AC1 citado y sin markdown');
  assert.equal(t[2], 'Given otra cosa, When pasa, Then resulta.');
  // La tabla de Tests NO se traga dentro del último AC (el heading la corta).
  assert.ok(!/T-ID/.test(t[2]), 'la tabla de Tests no contamina el texto del AC');

  // Estilo heading + blockquote + bloque de código: se cita la prosa, no el ruido.
  const conHeadings = `## Acceptance Criteria

### AC-1: el gate bloquea

**Given** un \`marker\` en rojo, **When** el turno termina, **Then** NO deja cerrar.

> Nota lateral: esto se decidió el 2026-01-01 y no se toca acá.

\`\`\`js
const x = 1;
\`\`\`

### AC-2: el escape queda logueado

**Given** el flag, **When** se usa, **Then** entra en \`bypass.log\`.
`;
  const th = checks.acTextsFromSpec(conHeadings);
  assert.match(th[1], /^el gate bloquea Given un marker en rojo/, 'toma el título del heading + la prosa');
  assert.ok(!/Nota lateral/.test(th[1]), 'el blockquote no entra');
  assert.ok(!/const x/.test(th[1]), 'el bloque de código no entra');
  assert.match(th[2], /el escape queda logueado/);

  // Tope de largo: un AC kilométrico no rompe el prompt de la terminal.
  const largo = `## Acceptance Criteria\n\n1. **Given** ${'x'.repeat(2000)}, **Then** algo.\n`;
  const tl = checks.acTextsFromSpec(largo, { maxChars: 120 });
  assert.ok(tl[1].length <= 120, `recorta a maxChars (fue ${tl[1].length})`);
  assert.match(tl[1], /…$/, 'y avisa que recortó');

  // Best-effort: sin sección de ACs devuelve {} y el llamador cae a su texto de siempre.
  assert.deepEqual(checks.acTextsFromSpec('# Story sin ACs\n\ntexto suelto\n'), {});
  assert.deepEqual(checks.acTextsFromSpec(''), {});
});

// 🔴 Falla con: el «2.» de adentro del AC-1 se leía como el criterio 2. La marca del título del AC-2 no se veía, y al dueño se le
// mostraba para firmar el texto de otro criterio.
test('acTextsFromSpec: con títulos AC-N, los ítems numerados son de su título', () => {
  const s = ['## Acceptance Criteria', '', '### AC-1 — el alta', '', '1. crea la fila', '2. avisa al operador', '',
    '### AC-2 — el aviso @sin-pantalla', '', '1. manda el correo', '2. lo registra', ''].join('\n');
  assert.deepEqual(checks.parseAcsFromSpec(s), [1, 2]);
  const t = checks.acTextsFromSpec(s, { maxChars: Infinity });
  assert.match(t[1], /el alta.*crea la fila.*avisa al operador/);
  assert.match(t[2], /el aviso @sin-pantalla.*manda el correo.*lo registra/);
  assert.doesNotMatch(t[2], /operador/);
  // títulos de grupo con la lista corrida que los pasa: los criterios siguen siendo los numerados
  const grupo = ['## Acceptance Criteria', '', '### AC-1 — alta', '', '1. uno', '2. dos', '', '### AC-2 — baja', '', '3. tres', ''].join('\n');
  assert.deepEqual(checks.parseAcsFromSpec(grupo), [1, 2, 3]);
  assert.match(checks.acTextsFromSpec(grupo)[3], /tres/);
});

// 🔴 Falla con: las tres formas abrían criterio a la vez y sin mirar la sangría. El sub-ítem 2 del criterio 1 se mostraba como el
// criterio 2, y su marca pasaba de criterio.
test('acTextsFromSpec: una sola forma abre criterios, la misma de parseAcsFromSpec', () => {
  const S = (...r) => ['## Acceptance Criteria', '', ...r, ''].join('\n');
  const textos = (s) => checks.acTextsFromSpec(s, { maxChars: Infinity });
  const lista = S('1. el listado muestra:', '   1. el nombre', '   2. la fecha @sin-pantalla', '2. Guardar crea el registro', '3. tres');
  assert.match(textos(lista)[1], /el listado muestra.*el nombre.*la fecha @sin-pantalla/);
  assert.match(textos(lista)[2], /Guardar crea el registro/);
  assert.doesNotMatch(textos(lista)[2], /fecha|@sin-pantalla/);
  // manda la lista: el título de grupo no es el texto del criterio
  const grupo = S('### AC-1 a AC-2 — Grupo de listado', '1. uno', '2. dos', '### AC-3 a AC-4 — Grupo de guardado', '3. tres', '4. cuatro');
  assert.deepEqual(checks.parseAcsFromSpec(grupo), [1, 2, 3, 4]);
  assert.match(textos(grupo)[1], /uno/);
  assert.match(textos(grupo)[3], /tres/);
  for (const n of [1, 2, 3, 4]) assert.doesNotMatch(textos(grupo)[n], /Grupo/);
  // la lista entera bajo un solo título es el detalle de ese criterio, aunque pase el último título: cada título muestra lo suyo
  const bajoUno = S('### AC-1 — el esquema', 'crea la tabla', '### AC-2 — las pruebas', '1. alta', '2. baja', '3. vencido', '4. repetido', '### AC-3 — la carrera', 'dos a la vez');
  assert.deepEqual(checks.parseAcsFromSpec(bajoUno), [1, 2, 3, 4]);
  assert.match(textos(bajoUno)[1], /el esquema.*crea la tabla/);
  assert.match(textos(bajoUno)[2], /las pruebas.*alta.*repetido/);
  assert.match(textos(bajoUno)[3], /la carrera/);
  assert.match(textos(bajoUno)[4], /repetido/);
  // con un solo título, la lista de abajo son los criterios, no el detalle de uno
  const unTitulo = S('### AC-1 — Criterios', '1. uno', '2. dos @sin-pantalla', '3. tres');
  assert.match(textos(unTitulo)[1], /uno/);
  assert.doesNotMatch(textos(unTitulo)[1], /dos|@sin-pantalla/);
  assert.match(textos(unTitulo)[2], /dos @sin-pantalla/);
  // una lista numerada sólo adentro de un bloque de código no deja sin texto a las viñetas
  const vinetas = S('- **AC1**: uno', '- **AC2**: dos', '```', '1. un ejemplo', '2. otro', '```');
  assert.match(textos(vinetas)[1], /uno/);
  assert.match(textos(vinetas)[2], /dos/);
  // 🔴 Falla con: la sangría de los criterios es la menor de la sección. Una nota numerada sin sangría arriba de la lista
  // hacía de la lista entera el detalle del criterio 1.
  const conNota = S('Notas:', '1. esto es una nota', '', '- Criterios:', '   1. **Given** uno, **Then** uno.', '   2. **Given** dos, **Then** dos.', '   3. **Given** tres, **Then** tres.');
  assert.deepEqual(checks.parseAcsFromSpec(conNota), [1, 2, 3]);
  assert.match(textos(conNota)[1], /Given uno/);
  assert.doesNotMatch(textos(conNota)[1], /nota|dos/);
  assert.match(textos(conNota)[2], /Given dos/);
  // los sub-items de un criterio siguen siendo suyos aunque sean más que los criterios
  const subMasLargos = S('1. el listado muestra', 'en dos renglones', '   1. el nombre', '   2. la fecha', '   3. el monto', '2. Guardar crea el registro');
  assert.match(textos(subMasLargos)[1], /el listado muestra.*el nombre.*el monto/);
  assert.match(textos(subMasLargos)[2], /Guardar crea el registro/);
  // Límite: una lista numerada más larga que la de criterios, con sangría después de un párrafo o en un bloque de código
  // con sangría, gana como lista de criterios. No se separa sin adivinar; esas historias ya cuentan un criterio de más.
  // pasos numerados bajo una viñeta de un criterio son suyos, aunque sean más que los criterios
  const pasos = S('1. **Given** el listado, **Then** se crea el registro.', '   - Casos:', '     1. sin nombre', '     2. con nombre repetido', '     3. con nombre válido', '2. **Given** el detalle, **Then** muestra la fecha.');
  assert.match(textos(pasos)[1], /el listado.*sin nombre/);
  assert.match(textos(pasos)[2], /el detalle/);
  // un subtítulo más profundo es del criterio; uno de su nivel lo cierra
  const sub = S('### AC-1 — uno', 'Texto uno.', '#### Detalle', 'hace click en Guardar', '### Notas', 'nada de esto', '### AC-2 — dos', 'Texto dos.');
  assert.match(textos(sub)[1], /Texto uno.*hace click en Guardar/);
  assert.doesNotMatch(textos(sub)[1], /nada de esto/);
  // un número que sólo aparece en un sub-ítem sigue siendo un criterio para parseAcsFromSpec: se muestra ese renglón
  const hondo = S('1. uno', '   1. a', '   2. be', '   3. ce', '2. dos');
  assert.deepEqual(checks.parseAcsFromSpec(hondo), [1, 2, 3]);
  assert.match(textos(hondo)[3], /ce/);
});

test('parseAcsFromSpec: headings ### AC-N autoritativos, sin fantasmas de sub-items (caso R-9 FRESNO)', () => {
  const headingStory = `## Acceptance Criteria

### AC-1 — Alta del cupón

**Given** el panel, **When** se guarda un cupón, **Then**:
1. El código queda en \`MAYÚSCULAS\`.
2. Un código repetido se rechaza.

### AC-2 — Validación del código

**Given** un carrito, **When** se aplica un código, **Then**:
1. Se normaliza antes de buscar.
6. **Actualizar el texto de ayuda** — sub-item numerado con bold que NO es un AC.

### Tests

| # | Test | AC | Nivel |
|---|------|----|-------|
| T1 | Alta_CodigoRepetido | 1 | integration |
| T4 | Aplicar_FormatoInvalido | 2.6 | unit |
`;
  // Sin el fix: universo [6] (fantasma del sub-item bold) en vez de [1,2].
  assert.deepEqual(checks.parseAcsFromSpec(headingStory), [1, 2],
    'headings AC-N son autoritativos; sub-items numerados (con o sin bold) no cuentan');
  const t = checks.parseTestsTable(headingStory);
  assert.deepEqual(t.rows.find((r) => r.tid === 'T4').acRefs, [2],
    'notación sub-AC N.M en columna AC dedicada resuelve al AC padre N (antes: [])');
});

// ── Regresión del subconteo de ACs, con la FORMA de stories reales ───────────
// Los nueve fixtures son stories de ejemplo inventadas (una tienda genérica: pedidos, remitos,
// bolsas), escritas para esta prueba y editadas en su archivo: nada las regenera (ver tests/fixtures/regen.js).
// Conservan sólo la forma que se mide —prefijos de renglón, títulos, numeración, la tabla de pruebas—, fijada en
// tests/fixtures/stories-shape.json.
// Cada uno cubre un modo de falla del parser: subcontar los ACs, o callarse del todo.
const FIX = path.join(__dirname, 'fixtures', 'stories');
const readFix = (n) => fs.readFileSync(path.join(FIX, n), 'utf8');

const CORPUS_REAL = [
  // archivo                                        acs  modo de falla que cubre
  ['ac-4-21-headings-de-grupo-42-numerados.md', 42, 'headings de GRUPO + 42 numerados: daba 11, con 31 ACs invisibles'],
  ['ac-4-8-numerados-estilos-mezclados.md', 13, 'mezcla `N. **Given**` con numerado pelado: daba 11 de 13'],
  ['ac-4-9-numerados-estilos-mezclados.md', 8, 'idem: daba 6 de 8'],
  ['ac-4-10-numerados-estilos-mezclados.md', 6, 'idem: daba 4 de 6'],
  ['ac-1-4-numerados-estilos-mezclados.md', 7, 'idem: daba 6 de 7'],
  ['ac-r9-headings-autoritativos-subitems.md', 8, 'ANTI-REGRESIÓN del fix 2026-07-10: numeración REINICIA bajo cada heading ⇒ mandan los headings'],
  ['ac-5-2-headings-con-subitems-de-uno-solo.md', 6, 'sub-items de UN SOLO heading también forman corrida creciente ⇒ no alcanza con "es una corrida"'],
  ['ac-4-6-literal-citado-en-frontmatter.md', 6, 'el literal `## Acceptance Criteria` citado en el frontmatter: daba 0, mudo'],
  ['ac-5-3-literal-citado-en-frontmatter.md', 6, 'idem: daba 0, mudo'],
];

for (const [file, esperados, modo] of CORPUS_REAL) {
  test(`parseAcsFromSpec cuenta bien ${file.replace(/^ac-|\.md$/g, '')} — ${modo}`, () => {
    const acs = checks.parseAcsFromSpec(readFix(file));
    assert.equal(acs.length, esperados, `esperaba ${esperados} ACs, contó ${acs.length}: [${acs.join(',')}]`);
  });
}

test('el universo de ACs cubre TODO AC citado por la tabla de Tests (invariante de las 9 stories de juguete)', () => {
  // La verdad de campo independiente del parser de ACs: si un test declara cubrir el AC #N,
  // el AC #N existe. Un AC citado y no parseado es exactamente el falso verde —
  // ACCOV-C5 lo daría por cubierto porque ni lo ve.
  for (const [file] of CORPUS_REAL) {
    const content = readFix(file);
    const acs = checks.parseAcsFromSpec(content);
    const table = checks.parseTestsTable(content);
    const citados = [...new Set(table.rows.flatMap((r) => r.acRefs))].filter((n) => n > 0);
    const invisibles = citados.filter((n) => !acs.includes(n));
    assert.deepEqual(invisibles, [], `${file}: la tabla cita ACs que el parser no ve: [${invisibles.join(',')}]`);
  }
});

// Las stories de juguete son inventadas: ninguna dice de qué story sale ni manda a regenerarla.
test('ToyStories_AreInvented_NoneDeclaresAnOriginAndRegenHasNoCases', () => {
  for (const [file] of CORPUS_REAL) {
    const cabecera = readFix(file).split('\n').slice(0, 12).join('\n');
    assert.doesNotMatch(cabecera, /derivado de|NO editar a mano|Regenerar con/i,
      `${file}: la cabecera dice de dónde sale o manda a regenerarla; tiene que ser una story inventada, editable en el archivo`);
    assert.match(cabecera, /inventad[oa]/i, `${file}: la cabecera no dice que es una story de ejemplo inventada`);
  }
  const regen = fs.readFileSync(path.join(__dirname, 'fixtures', 'regen.js'), 'utf8');
  const casos = (regen.match(/const CASOS = \[([\s\S]*?)\];/) || [null, null])[1];
  assert.notEqual(casos, null, 'regen.js ya no declara CASOS con la forma de siempre: revisar esta prueba');
  assert.equal(casos.replace(/\/\/[^\n]*/g, '').trim(), '', 'regen.js todavía regenera stories de juguete desde las reales');
  assert.doesNotMatch(regen, /\.md'\],?\s*$/m, 'regen.js nombra el archivo de origen de una story');
});

// Con una cantidad de argumentos equivocada el guion no sale 0 diciendo «no hay nada que regenerar», como sin
// argumentos: quien olvidó el origen recibiría un verde y no se derivaría nada.
test('RegenFixture_WrongArgumentCount_ExitsTwoWithUsage', () => {
  const regen = path.join(__dirname, 'fixtures', 'regen.js');
  const correr = (...args) => require('child_process').spawnSync(process.execPath, [regen, ...args], { encoding: 'utf8' });
  const sinArgumentos = correr();
  assert.equal(sinArgumentos.status, 0, sinArgumentos.stderr);
  assert.match(sinArgumentos.stdout, /no hay fixtures que regenerar/);
  for (const args of [['solo-el-destino.md'], ['a.md', 'b.md', 'c.md']]) {
    const r = correr(...args);
    assert.equal(r.status, 2, `con ${args.length} argumento(s) no es «nada que hacer»: ${r.stdout}`);
    assert.match(r.stderr, /uso: .*regen\.js <fixture-de-destino\.md> <story-de-origen\.md>/);
    assert.doesNotMatch(r.stdout, /no hay fixtures que regenerar/);
  }
  // con los dos argumentos y un origen que no existe: falla diciendo cuál falta, sin escribir el destino
  const falta = correr('zz-no-se-escribe.md', path.join(os.tmpdir(), 'no-existe-origen.md'));
  assert.equal(falta.status, 1);
  assert.match(falta.stderr, /FALTA el origen/);
  assert.ok(!fs.existsSync(path.join(FIX, 'zz-no-se-escribe.md')), 'no dejó un fixture a medias');
});

// La forma que miden las pruebas de arriba, fijada caso por caso. Reinventar el texto de
// una story de juguete no puede cambiar qué criterios se cuentan ni qué criterios cita cada fila de su tabla de pruebas.
const FORMA_DE_LAS_STORIES = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'stories-shape.json'), 'utf8'));
test('ToyStories_ShapeUnchanged_SameCriteriaAndSameTestRows', () => {
  assert.deepEqual(Object.keys(FORMA_DE_LAS_STORIES.stories).sort(), CORPUS_REAL.map(([f]) => f).sort(),
    'la foto de la forma cubre exactamente las stories de juguete de hoy');
  for (const [file] of CORPUS_REAL) {
    const content = readFix(file);
    const tabla = checks.parseTestsTable(content);
    const forma = { acs: checks.parseAcsFromSpec(content), filas: tabla.rows.map((r) => [r.tid, r.acRefs]), lineas: content.split('\n').length };
    assert.deepEqual(forma, FORMA_DE_LAS_STORIES.stories[file], `${file}: cambió la forma que mide la prueba`);
  }
});

test('parseAcsFromSpec ignora el frontmatter al buscar la sección', () => {
  // El regex viejo no estaba anclado a principio de línea y el frontmatter va primero:
  // ganaba la cita en backticks y la "sección" quedaba siendo el resto del frontmatter.
  const story = `---
story: "9.9"
files_to_create:
  - "algo.ts"   # documenta el \`## Acceptance Criteria\` de la spec
---
## Acceptance Criteria

1. **Given** algo, **When** pasa, **Then** anda.
2. Otro criterio, sin bold.
`;
  assert.deepEqual(checks.parseAcsFromSpec(story), [1, 2],
    'la cita del literal dentro del frontmatter no debe secuestrar la sección');
});

test('parseAcsFromSpec: sin sección AC devuelve [] y acSectionOf lo distingue de sección vacía', () => {
  assert.deepEqual(checks.parseAcsFromSpec('# Story\n\nsin ACs\n'), []);
  assert.equal(checks.acSectionOf('# Story\n\nsin ACs\n'), null);
  assert.equal(typeof checks.acSectionOf('## Acceptance Criteria\n\nprosa sin numerar\n'), 'string',
    'sección presente pero sin ACs extraíbles ≠ sección ausente');
});

test('parseTestsTable acepta el heading Tests en H2 y avisa en vez de callarse', () => {
  const tabla = '\n| T-ID | Test | AC |\n|---|---|---|\n| T1 | hace algo | 1 |\n| T2 | hace otra | 2 |\n';
  const h3 = checks.parseTestsTable('## Acceptance Criteria\n1. **a** x\n\n### Tests' + tabla);
  const h2 = checks.parseTestsTable('## Acceptance Criteria\n1. **a** x\n\n## Tests' + tabla);
  // Sin el aviso, un H2 daría found:false, rows:[] en silencio, y downstream eso no se lee como "no pude parsear"
  // sino como "no hay tests".
  assert.equal(h2.found, true, 'la tabla bajo `## Tests` tiene que encontrarse');
  assert.equal(h2.rows.length, h3.rows.length, 'H2 y H3 deben producir las mismas filas');
  assert.deepEqual(h2.rows.map((r) => r.acRefs), h3.rows.map((r) => r.acRefs));
  assert.ok(h2.warnings.some((w) => /H2/.test(w)), 'debe avisar que el nivel del heading no es el de story-format §6');
  assert.deepEqual(h3.warnings, [], 'el H3 canónico no genera ruido');
});

test('parseTestsTable avisa cuando hay heading Tests pero ninguna fila legible', () => {
  const t = checks.parseTestsTable('## Acceptance Criteria\n1. **a** x\n\n### Tests\n\n(pendiente de redactar)\n');
  assert.equal(t.rows.length, 0);
  assert.ok(t.warnings.length > 0, 'una tabla ilegible tiene que distinguirse de una story sin tests');
  assert.ok(t.warnings.some((w) => /CERO tests/.test(w)));
});

test('runStoryChecks NO se calla cuando no puede parsear los ACs', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'storychecks-'));
  // Story cuyo frontmatter cita el literal y cuya sección real no existe: sin el aviso, el check sale sin emitir
  // NADA, y "sin findings" se lee como verde.
  fs.writeFileSync(path.join(tmp, 'story.md'), `---
story: "1.1"
files_to_create:
  - "x.ts"   # ver el \`## Acceptance Criteria\` de la spec madre
---
# Story sin sección de ACs
`);
  const r = checks.runStoryChecks({ repo: tmp, storyPath: path.join(tmp, 'story.md') });
  const señal = [...r.findings, ...r.ambiguous].filter((x) => x.rule === 'ACCOV-C5');
  assert.ok(señal.length > 0, 'ACCOV-C5 debe emitir algo (finding o ambiguous), nunca silencio');
  assert.ok(/Acceptance Criteria/.test(señal[0].detail));
});

// ── ACCOV-C1 sobre suites BASH ───────────────────────────────────────────────
// El arnés declara sus suites en bash (`scripts/tests/*.test.sh`, registradas en
// `scripts/tests/suites.json`). `TEST_FILE_RE` tiene que conocerlas: si no, `walkFiles` no las abre y
// ACCOV-C1 da CRITICAL falso por «test declarado sin implementación»: marca ausentes los T-ID con letra rotulados
// en la suite, mientras los T-ID numéricos «pasan» por coincidencia de substring en otras suites `.js`.
// 🔴 Los dos casos van juntos a propósito: el primero exige que la suite bash CUENTE; el
// segundo, que siga sin contar cuando el T-ID no está. Sin el segundo, meter `**/*` en el
// patrón también pondría verde el primero — y ahí el control dejaría de controlar.
function mkStoryConSuiteBash(tmp, { conElTid }) {
  fs.mkdirSync(path.join(tmp, 'scripts', 'tests'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'story.md'), `---
story: "9.1"
status: in-progress
---
# Story 9.1

## Acceptance Criteria

1. **Given** algo, **Then** otra cosa.

### Tests (1 verificaciones)

| # | Test | AC | Nivel | Escenario | Resultado esperado |
|---|------|----|-------|-----------|--------------------|
| T2b | \`NotificacionEncolada_EsResultado\` | 1 | unit | x | y |
`);
  fs.writeFileSync(path.join(tmp, 'scripts', 'tests', 'medidor.test.sh'), conElTid
    ? '#!/usr/bin/env bash\n# ── T2b (AC1) · la notificación encolada es un resultado ──\nok "T2b · medido una vez"\n'
    : '#!/usr/bin/env bash\n# una suite que NO cubre ese caso\nok "otra cosa"\n');
}

test('ACCOV-C1: una suite BASH con el T-ID rotulado cuenta como implementación', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'accov-bash-'));
  mkStoryConSuiteBash(tmp, { conElTid: true });
  const r = checks.runStoryChecks({ repo: tmp, storyPath: path.join(tmp, 'story.md') });
  const c1 = r.findings.filter((f) => f.rule === 'ACCOV-C1');
  assert.equal(c1.length, 0,
    `CRITICAL falso: el T-ID está rotulado en la suite .test.sh — ${c1.map((f) => f.detail).join(' | ')}`);
});

test('ACCOV-C1: sin el T-ID, la suite bash NO alcanza (el control sigue controlando)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'accov-bash-neg-'));
  mkStoryConSuiteBash(tmp, { conElTid: false });
  const r = checks.runStoryChecks({ repo: tmp, storyPath: path.join(tmp, 'story.md') });
  const c1 = r.findings.filter((f) => f.rule === 'ACCOV-C1');
  assert.equal(c1.length, 1, 'ACCOV-C1 debe seguir marcando el test declarado que nadie implementó');
  assert.ok(/T2b/.test(c1[0].detail), `el finding no cita el T-ID ausente: ${c1[0].detail}`);
});

// ── ACCOV-C1 con tests en un repo COMPAÑERO ──────────────────────────────────
// El arnés declara tests de integración que viven en agent-skills (T8b/T8c). Sin declarar
// el compañero, CRITICAL falso; declarado en `.tycon/advisors.yaml → evidence.companion_repos`,
// el test cuenta. Los dos casos van juntos: el negativo impide "cerrarlo" mirando el disco entero.
function mkStoryConTestEnOtroRepo({ declarar }) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'accov-comp-'));
  const repo = path.join(base, 'producto'); const otro = path.join(base, 'companero');
  fs.mkdirSync(path.join(repo, '.tycon'), { recursive: true });
  fs.mkdirSync(path.join(otro, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'story.md'), `---
story: "9.2"
status: in-progress
---
# Story 9.2

## Acceptance Criteria

1. **Given** algo, **Then** otra cosa.

### Tests (1 verificaciones)

| # | Test | AC | Nivel | Escenario | Resultado esperado |
|---|------|----|-------|-----------|--------------------|
| T8b | \`archivador_sin_el_script\` | 1 | integration (companero) | x | y |
`);
  fs.writeFileSync(path.join(otro, 'tests', 'archivador.test.js'), "// T8b (AC7) · sin el script en esta máquina\ntest('T8b', () => {});\n");
  if (declarar) fs.writeFileSync(path.join(repo, '.tycon', 'advisors.yaml'), `evidence:\n  companion_repos:\n    - ${otro}\n`);
  return repo;
}

test('ACCOV-C1: un test que vive en un repo compañero DECLARADO cuenta como implementación', () => {
  const repo = mkStoryConTestEnOtroRepo({ declarar: true });
  const r = checks.runStoryChecks({ repo, storyPath: path.join(repo, 'story.md') });
  const c1 = r.findings.filter((f) => f.rule === 'ACCOV-C1');
  assert.equal(c1.length, 0, `CRITICAL falso con el compañero declarado — ${c1.map((f) => f.detail).join(' | ')}`);
});

test('ACCOV-C1: sin declarar el compañero, el test de al lado NO cuenta (el control sigue controlando)', () => {
  const repo = mkStoryConTestEnOtroRepo({ declarar: false });
  const r = checks.runStoryChecks({ repo, storyPath: path.join(repo, 'story.md') });
  const c1 = r.findings.filter((f) => f.rule === 'ACCOV-C1');
  assert.equal(c1.length, 1, 'un repo vecino sin declarar no es evidencia (mirar el disco entero apagaría el control)');
});

test('evidence.companion_repos: `~/` se expande al home', () => {
  const ev = require(path.join(SCRIPTS, 'lib', 'evidence-config.js'));
  // la carpeta personal de juguete: la prueba no crea nada en la real de quien corre la suite
  const personal = fs.mkdtempSync(path.join(os.tmpdir(), 'comp-home-'));
  const volverCasa = ponerCarpetaPersonal(personal);
  const casa = fs.mkdtempSync(path.join(os.homedir(), '.tycon-test-comp-'));
  try {
    const r = ev.parseEvidenceText(`evidence:\n  companion_repos:\n    - ~/${path.basename(casa)}\n`, '/repo/cualquiera');
    assert.deepEqual(r.roots, [casa], `no expandió ~: roots=${JSON.stringify(r.roots)} missing=${JSON.stringify(r.missing)}`);
  } finally { volverCasa(); fs.rmSync(personal, { recursive: true, force: true }); }
});

test('parseTestsTable detecta columna AC y refs', () => {
  const t = checks.parseTestsTable(SAMPLE_STORY);
  assert.equal(t.found, true);
  assert.equal(t.hasAcColumn, true);
  assert.equal(t.rows.length, 2);
  assert.deepEqual(t.rows[0].acRefs, [1]);
  assert.equal(t.rows[0].tid, 'T1');
  assert.equal(t.rows[1].nivel, 'integration');
});

test('parsePipelinesBlock extrae status por pipeline', () => {
  const p = checks.parsePipelinesBlock(SAMPLE_STORY);
  assert.equal(p.length, 2);
  assert.equal(p.find((x) => x.name === 'A-backend').status, 'done');
  assert.equal(p.find((x) => x.name === 'B-frontend').status, 'pending');
});

// Se leen las dos formas del bloque `pipelines:`, la de MAPA y la de LISTA —la que documenta story-format.md §1.1
// y valida VAL-C6—. Sin la de LISTA el parser devuelve [] → DEFTR-C1 ciego y ACCOV-C5 sin poder honrar los
// acs_pending.
const SAMPLE_STORY_LIST = `---
story: "4.18"
status: in-progress
pipelines:
  - name: A-checker
    status: done
    acs: [0, 1, 2, 3]
    tasks: [1, 2, 3]
  - name: B-eval
    status: pending
    acs_pending: [8]
    tasks_pending: [7]
    tests_pending: ["M1"]
---
## Acceptance Criteria

1. **Given** x, **When** y, **Then** z.
8. **Given** la medición, **When** corre, **Then** registra.

### Tests

| # | Test | AC | Nivel |
|---|------|----|-------|
| T1 | Uno | 1 | unit |
`;

test('parsePipelinesBlock: forma de LISTA (story-format §1.1) — antes devolvía []', () => {
  const p = checks.parsePipelinesBlock(SAMPLE_STORY_LIST);
  assert.equal(p.length, 2, 'las 2 tandas de la forma lista se leen');
  const a = p.find((x) => x.name === 'A-checker');
  const b = p.find((x) => x.name === 'B-eval');
  assert.equal(a.status, 'done');
  assert.deepEqual(a.acs, [0, 1, 2, 3]);
  assert.equal(b.status, 'pending');
  assert.deepEqual(b.acsPending, [8]);
});

test('parsePipelinesBlock: el título de cada tanda, y la lista sin sangría', () => {
  const p = checks.parsePipelinesBlock('---\nstory: "1.1"\npipelines:\n- name: A\n  title: "Con # adentro"\n  status: done\n- name: B\n  title: Sin comillas   # comentario\n  status: in-progress  # hoy\nother: x\n---\n');
  assert.deepEqual(p.map((x) => [x.name, x.title, x.status]), [['A', 'Con # adentro', 'done'], ['B', 'Sin comillas', 'in-progress']]);
});

test('deferredAcs: AC en acs_pending de un pipeline no-done cuenta como diferido', () => {
  assert.deepEqual([...checks.deferredAcs(SAMPLE_STORY_LIST)], [8]);
  // un pipeline `done` NO difiere sus acs
  assert.equal(checks.deferredAcs(SAMPLE_STORY_LIST).has(0), false);
});

test('ACCOV-C5: un AC diferido en acs_pending NO se marca como sin-cobertura', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'accov-c5-'));
  fs.writeFileSync(path.join(tmp, 'story.md'), SAMPLE_STORY_LIST);
  fs.writeFileSync(path.join(tmp, 'x.spec.js'), '// @ac-1 test uno\n');
  try {
    const r = checks.runStoryChecks({ repo: tmp, storyPath: path.join(tmp, 'story.md') });
    const c5 = [...r.findings, ...r.ok].filter((f) => f.rule === 'ACCOV-C5');
    assert.ok(c5.length >= 1, `ACCOV-C5 corrió (findings=${JSON.stringify(r.findings)} ok=${JSON.stringify(r.ok)})`);
    // AC8 está en acs_pending de B (pending) → NO debe aparecer como finding fail.
    const fail = r.findings.find((f) => f.rule === 'ACCOV-C5');
    assert.equal(fail, undefined, `AC8 diferido no debe fallar C5; findings: ${JSON.stringify(r.findings.filter((f) => f.rule === 'ACCOV-C5'))}`);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

// La story del arnés vive en el privado y el código en el público: la deuda se anota en el tasks/todo.md del repo de
// la story. Mirar sólo el del código daba DEFTR-C1 en falso (8.87, 7.40 C y D1).
test('DEFTR-C1: la deuda anotada en el tasks/todo.md del repo de la STORY cuenta cuando el código vive en otro repo', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'deftr-c1-'));
  const codigo = path.join(tmp, 'codigo');
  const stories = path.join(tmp, 'stories');
  for (const r of [codigo, stories]) fs.mkdirSync(path.join(r, '.git'), { recursive: true });
  fs.mkdirSync(path.join(stories, 'specs'));
  const story = path.join(stories, 'specs', 'story-9.91.md');
  fs.writeFileSync(story, '---\nstory: "9.91"\npipelines:\n  - name: A-hecha\n    status: done\n    acs: [1]\n'
    + '  - name: B-pendiente\n    status: pending\n    acs_pending: [2]\n---\n\n## Acceptance Criteria\n\n1. uno\n2. dos\n');
  const deftr = () => {
    const r = checks.runStoryChecks({ repo: codigo, storyPath: story });
    return { falla: r.findings.find((f) => f.rule === 'DEFTR-C1'), ok: r.ok.find((f) => f.rule === 'DEFTR-C1') };
  };
  // una casa temporal: DEFTR-C1 lee los pendientes por la puerta, y el tablero de la máquina no es de la prueba
  // TYCON_HOME también: con HOME cambiado, la casa de la prueba pasa a ser «la propia» y TYCON_HOME la llevaría al tablero real
  const casaReal = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, TYCON_HOME: process.env.TYCON_HOME };
  process.env.HOME = process.env.USERPROFILE = path.join(tmp, 'casa');
  delete process.env.TYCON_HOME;
  try {
    const sinNada = deftr();
    assert.ok(sinNada.falla, 'sin la deuda anotada en ningún repo, DEFTR-C1 sigue frenando');
    assert.match(sinNada.falla.detail, /ni una deuda abierta de la story en los pendientes/);
    fs.mkdirSync(path.join(stories, 'tasks'));
    // la deuda de OTRA story cuyo número empieza igual no cuenta
    fs.writeFileSync(path.join(stories, 'tasks', 'todo.md'), '- [ ] [DEF-9.911-B] Tanda B de la story 9.911\n- [ ] [DEF-9.91.2-A] la 9.91.2\n');
    assert.ok(deftr().falla, 'una línea de la 9.911 o de la 9.91.2 no cubre la deuda de la 9.91');
    fs.writeFileSync(path.join(stories, 'tasks', 'todo.md'), '- [ ] [DEF-9.91-B] Tanda B de la story 9.91 (AC#2)\n');
    const conDeuda = deftr();
    assert.equal(conDeuda.falla, undefined, `la deuda del repo de la story cuenta: ${JSON.stringify(conDeuda.falla)}`);
    assert.ok(conDeuda.ok, 'y queda la constancia de que pasó');
  } finally {
    for (const [k, v] of Object.entries(casaReal)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('computeDeepReviewGate: --story inválido → run:true legible, NO stack trace', () => {
  // Un rc sin `criteria` haría tirar TypeError con stack (fail-ugly en un gate = bypass); el gate falla en voz alta,
  // legible, con run por default seguro.
  const g = computeDeepReviewGate({ repo: os.tmpdir(), story: '/no/existe/story.md', files: ['a.mjs'] });
  assert.equal(g.run, true, 'default seguro: corre');
  assert.match(g.reason, /no computable/);
});

test('parseFrontmatterList extrae listas yaml', () => {
  assert.deepEqual(parseFrontmatterList(SAMPLE_STORY, 'files_to_modify'), ['src/Foo.cs', 'src/Bar.cs']);
  assert.deepEqual(parseFrontmatterList(SAMPLE_STORY, 'no_existe'), []);
});

test('buildStoryDigest conserva secciones operativas y descarta narrativa', () => {
  const story = SAMPLE_STORY + '\n## Dev Notes\n\nblah narrativa larga\n\n## Tasks\n\n- [ ] tarea 1\n';
  const d = buildStoryDigest(story);
  assert.ok(d.includes('Acceptance Criteria'));
  assert.ok(d.includes('| T1 |'));
  assert.ok(d.includes('tarea 1'), 'Tasks se conserva');
  assert.ok(!d.includes('blah narrativa'), 'Dev Notes se descarta');
});

test('computeRiskClass: pipelines multi-tanda → NORMAL', () => {
  const tmp = path.join(os.tmpdir(), `risk-test-${process.pid}.md`);
  fs.writeFileSync(tmp, SAMPLE_STORY);
  try {
    const r = computeRiskClass({ story: tmp, files: [] });
    assert.equal(r.risk, 'NORMAL', 'tiene bloque pipelines → NORMAL');
  } finally { fs.unlinkSync(tmp); }
});

test('computeRiskClass: story chica sin firmas ni SQL → LOW', () => {
  const tmp = path.join(os.tmpdir(), `risk-test2-${process.pid}.md`);
  fs.writeFileSync(tmp, `---\nstory: "1.1"\nstatus: ready-for-dev\nfiles_to_modify:\n  - src/Foo.cs\n---\n## Acceptance Criteria\n1. x\n`);
  try {
    const r = computeRiskClass({ story: tmp, files: [] });
    assert.equal(r.risk, 'LOW');
    assert.ok(!('auto_approve_plan' in r), 'con LOW el plan no se aprueba solo (story 1.29)');
  } finally { fs.unlinkSync(tmp); }
});

// ── computeDeepReviewGate — Step 5b gate ─────────────────────────────────────
test('computeDeepReviewGate: NORMAL→run(sonnet), LOW→skip, overrides, repo config', () => {
  const realHome = os.homedir();
  // HOME temporal: el caso LOW deja su constancia con `logGate`, que resuelve os.homedir() al
  // escribir. Sin esto cada corrida agrega una línea falsa al gates.log real.
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'dr-home-'));
  const volverCasa = ponerCarpetaPersonal(tmpHome);
  const normal = path.join(os.tmpdir(), `dr-normal-${process.pid}.md`);
  const low = path.join(os.tmpdir(), `dr-low-${process.pid}.md`);
  fs.writeFileSync(normal, SAMPLE_STORY); // tiene pipelines: → NORMAL
  fs.writeFileSync(low, `---\nstory: "1.1"\nstatus: ready-for-dev\nfiles_to_modify:\n  - src/Foo.cs\n---\n## Acceptance Criteria\n1. x\n`);
  const base = { repo: os.tmpdir() }; // sin .tycon/advisors.yaml → deepReviewConfig null
  try {
    // NORMAL → run, modelo sonnet por default
    let g = computeDeepReviewGate({ ...base, story: normal, files: [] });
    assert.equal(g.run, true, 'NORMAL corre');
    assert.equal(g.model, 'sonnet', 'default sonnet');

    // LOW → skip
    g = computeDeepReviewGate({ ...base, story: low, files: [] });
    assert.equal(g.run, false, 'LOW skip');
    // La constancia `deep-review-gate` de un repo de prueba va a la HOME temporal, nunca al gates.log real del dev
    // (sin esto se llenaría de líneas falsas). Evidencia POSITIVA: «el real no creció» no vale, las sesiones reales
    // escriben ahí al mismo tiempo.
    const logTmp = path.join(tmpHome, '.claude', '.tycon-pipeline', 'gates.log');
    assert.ok(os.homedir() === tmpHome && tmpHome !== realHome && fs.existsSync(logTmp)
      && fs.readFileSync(logTmp, 'utf8').includes('"deep-review-gate"'),
      'la línea deep-review-gate del caso LOW quedó en la HOME temporal de la prueba');

    // LOW + --deep-review → fuerza on
    g = computeDeepReviewGate({ ...base, story: low, files: [], deepReview: true });
    assert.equal(g.run, true, '--deep-review fuerza on aun en LOW');

    // NORMAL + --no-deep-review sin constancia → es un pedido: el pase corre y el veredicto lo dice
    g = computeDeepReviewGate({ ...base, story: normal, files: [], noDeepReview: true });
    assert.equal(g.run, true, '--no-deep-review sin la firma del dueño no apaga el pase');
    assert.equal(g.skip_request.camino, '--no-deep-review');
    // con la constancia firmada, inyectada en proceso, saltea
    const CONSTANCIA = { ok: true, linea: { via: 'ventana', quien: 'dueño', ts: '2026-10-27T10:00:00Z', huella: 'abcd', camino: '--no-deep-review', motivo: 'prueba' } };
    g = computeDeepReviewGate({ ...base, story: normal, files: [], noDeepReview: true, adversarialSkipRecord: CONSTANCIA });
    assert.equal(g.run, false, 'con la constancia firmada, saltea');
    assert.equal(g.adversarial_skip.quien, 'dueño');

    // --ultracode → run + modelo opus
    g = computeDeepReviewGate({ ...base, story: normal, files: [], ultracode: true });
    assert.equal(g.run, true);
    assert.equal(g.model, 'opus', 'ultracode sube a opus');

    // repo config deep_review: off es un pedido: sin constancia no apaga NORMAL; con ella, sí
    const cfgRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'dr-cfg-'));
    fs.mkdirSync(path.join(cfgRepo, '.tycon'));
    fs.writeFileSync(path.join(cfgRepo, '.tycon', 'advisors.yaml'), 'deep_review: off\n');
    g = computeDeepReviewGate({ repo: cfgRepo, story: normal, files: [] });
    assert.equal(g.run, true, '.tycon/advisors.yaml deep_review: off sin la firma del dueño no apaga NORMAL');
    assert.equal(g.skip_request.camino, 'deep_review: off');
    g = computeDeepReviewGate({ repo: cfgRepo, story: normal, files: [], adversarialSkipRecord: CONSTANCIA });
    assert.equal(g.run, false, 'con la constancia firmada, saltea');
    fs.rmSync(cfgRepo, { recursive: true, force: true });
  } finally {
    fs.unlinkSync(normal); fs.unlinkSync(low);
    volverCasa();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

// ── computeModelHint — sugerencia de modelo por complejidad ──────────────────
const HEAVY_STORY = `---
story: "9.9"
status: ready-for-dev
approach: "[CREATE]"
files_to_create:
  - src/a1.cs
  - src/a2.cs
  - src/a3.cs
  - src/a4.cs
  - src/a5.cs
  - src/a6.cs
files_to_modify:
  - src/m1.cs
  - src/m2.cs
  - src/m3.cs
  - src/m4.cs
  - src/m5.cs
  - src/m6.cs
  - src/m7.cs
pipelines:
  A:
    status: pending
---
## Acceptance Criteria
1. x
`;

test('ModelHint_HeavyStory_SuggestsOpus @story-7.35 @ac-13 — computeModelHint: LOW→sonnet, NORMAL común→opus, NORMAL pesada→opus', () => {
  const low = path.join(os.tmpdir(), `mh-low-${process.pid}.md`);
  const normal = path.join(os.tmpdir(), `mh-normal-${process.pid}.md`);
  const heavy = path.join(os.tmpdir(), `mh-heavy-${process.pid}.md`);
  fs.writeFileSync(low, `---\nstory: "1.1"\nstatus: ready-for-dev\nfiles_to_modify:\n  - src/Foo.cs\n---\n## Acceptance Criteria\n1. x\n`);
  fs.writeFileSync(normal, SAMPLE_STORY); // pipelines: → NORMAL, pero 1 sola señal pesada
  fs.writeFileSync(heavy, HEAVY_STORY);   // 13 files + CREATE amplio + multi-tanda = 3 señales
  try {
    let h = computeModelHint({ story: low, files: [] });
    assert.equal(h.recommended_session_model, 'sonnet', 'LOW → sonnet');
    assert.ok(h.also_ok.includes('opus'), 'LOW: opus también ok (no molestar)');

    h = computeModelHint({ story: normal, files: [] });
    assert.equal(h.recommended_session_model, 'opus', 'NORMAL con <2 señales → opus');
    assert.equal(h.heavy, false);

    h = computeModelHint({ story: heavy, files: [] });
    assert.equal(h.recommended_session_model, 'opus', 'NORMAL con ≥2 señales pesadas → opus: el arnés no sugiere fable solo');
    assert.doesNotMatch(h.reason, /fable/i, h.reason);
    assert.equal(h.heavy, true);
    assert.ok(h.heavy_signal_count >= 2, `esperaba ≥2 señales, hubo ${h.heavy_signal_count}`);
  } finally { fs.unlinkSync(low); fs.unlinkSync(normal); fs.unlinkSync(heavy); }
});

test('computeDeepReviewGate: escalación por complejidad — la story pesada va con opus; fable sólo con el flag explícito', () => {
  const heavy = path.join(os.tmpdir(), `dr-heavy-${process.pid}.md`);
  fs.writeFileSync(heavy, HEAVY_STORY);
  const base = { repo: os.tmpdir() };
  try {
    // Story pesada sin flags → opus automático, sin ofrecer otro modelo
    let g = computeDeepReviewGate({ ...base, story: heavy, files: [] });
    assert.equal(g.run, true);
    assert.equal(g.model, 'opus', 'story pesada escala a opus automático');

    // --deep-review-fable = pedido explícito de quien corre el pipeline → fable
    g = computeDeepReviewGate({ ...base, story: heavy, files: [], deepReviewFable: true });
    assert.equal(g.model, 'fable', '--deep-review-fable → fable');

    // ultracode + pesada → opus (fable NUNCA automático, ni con ultracode)
    g = computeDeepReviewGate({ ...base, story: heavy, files: [], ultracode: true });
    assert.equal(g.model, 'opus', 'ultracode NO sube a fable solo');
  } finally { fs.unlinkSync(heavy); }
});

test('DeepReviewGate_NuncaOfreceFable — ninguna combinación del portón ofrece Fable ni manda a preguntar por él', () => {
  const heavy = path.join(os.tmpdir(), `dr-heavy-nf-${process.pid}.md`);
  const normal = path.join(os.tmpdir(), `dr-normal-nf-${process.pid}.md`);
  const homeVacia = fs.mkdtempSync(path.join(os.tmpdir(), 'dr-home-nf-'));
  fs.writeFileSync(heavy, HEAVY_STORY);
  fs.writeFileSync(normal, '---\nstory: "1.1"\n---\n# x\n');
  const base = { repo: os.tmpdir(), files: [] };
  const combinaciones = [
    { story: heavy }, { story: normal }, { story: heavy, ultracode: true }, { story: heavy, deepReviewOpus: true },
    { story: heavy, deepReview: true }, { story: heavy, modelQuestion: { value: 'ask', origin: 'maquina' } },
    { story: heavy, orgModels: { declared: true, data: { mandatory_ceiling: true, ceiling: 'fable', adversarial: { fable_question: 'ask' } } } },
  ];
  try {
    // ninguna parte de la salida nombra a Fable, con cualquier nombre de campo: ni una oferta, ni un aviso, ni una pregunta
    const sinFable = (g, donde) => {
      assert.notEqual(g.model, 'fable', `${donde}: sin el flag explícito nunca elige fable`);
      assert.doesNotMatch(JSON.stringify(g), /fable/i, `${donde}: la salida no nombra a Fable`);
      assert.doesNotMatch(JSON.stringify(g), /requires_user_approval|preguntar al user/, `${donde}: no manda a preguntar por un modelo`);
    };
    for (const c of combinaciones) sinFable(computeDeepReviewGate({ ...base, ...c }), JSON.stringify(c).slice(0, 120));
    // y por el comando real, con la story pesada. Con una HOME vacía: el comando sale 3 si otra sesión de la máquina tiene
    // un pase adversarial en vuelo, y eso no es lo que se prueba acá.
    const { spawnSync } = require('node:child_process');
    const env = { ...process.env, HOME: homeVacia, USERPROFILE: homeVacia };
    delete env.TYCON_HOME;
    const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'pipeline.js'), 'deep-review-gate', '--repo', os.tmpdir(), '--story', heavy], { encoding: 'utf8', env });
    assert.equal(r.status, 0, r.stderr);
    sinFable(JSON.parse(r.stdout), 'el comando deep-review-gate');
    assert.doesNotMatch(r.stderr, /fable/i, 'el comando tampoco lo dice por la salida de error');
  } finally { fs.unlinkSync(heavy); fs.unlinkSync(normal); fs.rmSync(homeVacia, { recursive: true, force: true }); }
});

// ── computeToolingExpected — PIPE-C9 tooling esperado ────────────────────────
test('computeToolingExpected: codegraph solo si hay .codegraph/, workflow-tool siempre, engram salvo con su integración apagada', () => {
  const conCg = fs.mkdtempSync(path.join(os.tmpdir(), 'tool-cg-'));
  const sinCg = fs.mkdtempSync(path.join(os.tmpdir(), 'tool-nocg-'));
  fs.mkdirSync(path.join(conCg, '.codegraph'));
  try {
    // `integrations: null` = no se sabe: la suite corre en cada arranque, también en una máquina con
    // engram apagada; lo que da la configuración de la máquina se prueba abajo, con un arnés de juguete.
    let t = computeToolingExpected(conCg, { integrations: null });
    const names = t.expected.map((e) => e.name);
    assert.ok(names.includes('codegraph'), 'repo con .codegraph/ → espera codegraph');
    assert.ok(names.includes('engram'), 'engram esperado mientras no se sepa que su integración está apagada');
    assert.ok(names.includes('workflow-tool'), 'tool Workflow siempre esperada (Step 5b)');
    assert.ok(t.expected.every((e) => e.if_unavailable && e.fallback), 'cada entry trae aviso + fallback');
    assert.ok(t.expected.every((e) => typeof e.raise_it === 'string' && e.raise_it.length > 0), 'cada entry trae playbook raise_it (intentar levantarlo)');
    const cg = t.expected.find((e) => e.name === 'codegraph');
    assert.ok('binary_found' in cg && 'cli_fallback' in cg, 'codegraph trae binary_found + cli_fallback (no se asserta el valor: depende de la máquina)');

    // sin decir las integraciones, la función lee la configuración de la máquina que corre la prueba: con CodeGraph
    // prendido ahí, lo esperaría aunque el repo no tenga índice
    t = computeToolingExpected(sinCg, { integrations: null });
    assert.ok(!t.expected.some((e) => e.name === 'codegraph'), 'sin .codegraph/ → NO espera codegraph');

    // Genérico: MCP servers declarados en .mcp.json del repo (caso codebase_memory en un producto del equipo)
    fs.writeFileSync(path.join(sinCg, '.mcp.json'), JSON.stringify({ mcpServers: { 'codebase_memory': { command: 'x' } } }));
    t = computeToolingExpected(sinCg, { integrations: null });
    const cm = t.expected.find((e) => e.name === 'codebase_memory');
    assert.ok(cm, 'MCP declarado en .mcp.json del repo → esperado');
    assert.equal(cm.mcp_prefix, 'mcp__codebase_memory__');
  } finally {
    fs.rmSync(conCg, { recursive: true, force: true });
    fs.rmSync(sinCg, { recursive: true, force: true });
  }
});

// ── Las skills de terceros que el pipeline invoca, desde el manifiesto ───────────────────────────────────────
test('T19 ToolingExpected_SkillsThePipelineInvokes — cada skill con used_by tycon-pipeline, con presente y acción; el manifiesto ilegible no calla', () => {
  const lab = fs.mkdtempSync(path.join(os.tmpdir(), 'tool-skills-'));
  const repo = path.join(lab, 'repo');
  const skills = path.join(lab, 'skills');
  fs.mkdirSync(repo);
  fs.mkdirSync(path.join(skills, 'bmad-agent-dev'), { recursive: true });
  fs.writeFileSync(path.join(skills, 'bmad-agent-dev', 'SKILL.md'), 'name: bmad-agent-dev\n');
  const manifest = path.join(lab, 'third-party-skills.json');
  fs.writeFileSync(manifest, JSON.stringify({
    retirement: 'done', own: [], origins: {},
    derived: [{ target: 'skills/acme-story', repo: 'agent-skills', used_by: ['tycon-pipeline'] }],
    third_party: [
      { target: 'skills/bmad-dev-story', install: 'download', used_by: ['tycon-pipeline'] },
      { target: 'skills/bmad-agent-dev', install: 'download', used_by: ['tycon-pipeline'] },
      { target: 'skills/acme-docs', install: 'official-plugin', plugin: 'acme-docs@acme-marketplace', used_by: ['tycon-pipeline'] },
      { target: 'skills/zorblax-extra', install: 'download', used_by: [] },
    ],
  }));
  try {
    let t = computeToolingExpected(repo, { skillsDir: skills, manifestPath: manifest });
    const byName = Object.fromEntries(t.expected.map((e) => [e.name, e]));
    assert.equal(byName['skill:bmad-dev-story'].present, false, 'falta en la carpeta de skills → presente: false');
    assert.match(byName['skill:bmad-dev-story'].action, /instalador/);
    assert.equal(byName['skill:bmad-agent-dev'].present, true);
    assert.equal(byName['skill:bmad-agent-dev'].action, null);
    assert.match(byName['skill:acme-docs'].action, /plugin.*acme-docs@acme-marketplace/);
    assert.equal(byName['skill:acme-story'].present, false, 'la derivada también');
    assert.ok(!byName['skill:zorblax-extra'], 'sólo las que usa el pipeline');
    assert.ok(t.expected.every((e) => e.if_unavailable && e.fallback && e.raise_it), 'cada entrada trae aviso, alternativa y playbook');

    fs.writeFileSync(manifest, '{ roto');
    t = computeToolingExpected(repo, { skillsDir: skills, manifestPath: manifest });
    const m = t.expected.find((e) => e.name === 'third-party-manifest');
    assert.ok(m, 'manifiesto ilegible → una entrada que lo dice');
    assert.equal(m.present, false);
    assert.match(m.why, /no pude leer|ilegible/);
  } finally {
    fs.rmSync(lab, { recursive: true, force: true });
  }
});

// ── engram se espera sólo si su integración no está apagada ──────────────────────────────────────────────────
// Sin esto, `tooling-expected` espera engram siempre; en una máquina de afuera, con la integración
// apagada, el arranque del pipeline avisa que falta una herramienta que nadie pidió.
test('ToolingExpected_EngramFollowsItsIntegration — apagada no se espera; prendida, rota, lector viejo o sin arnés sí (no saber no es «apagada»)', () => {
  const lab = fs.mkdtempSync(path.join(os.tmpdir(), 'tool-integ-'));
  const repo = path.join(lab, 'repo');
  const home = path.join(lab, 'home');   // vacía: sin el enlace al arnés, y lejos de la HOME de quien corre la suite
  fs.mkdirSync(repo);
  fs.mkdirSync(home);
  const names = (opts) => computeToolingExpected(repo, opts).expected.map((e) => e.name);
  // un arnés de juguete: lo que `lib/harness-path.js` reconoce como clon, con el lector que se le escriba (o sin lector)
  const harness = (name, readerSource) => {
    const dir = path.join(lab, name);
    fs.mkdirSync(path.join(dir, 'scripts', 'lib'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'scripts', 'install-tycon-hooks.sh'), '');
    if (readerSource !== null) fs.writeFileSync(path.join(dir, 'scripts', 'lib', 'tycon-config.js'), readerSource);
    return { env: { TYCON_GUIDES_DIR: dir }, home };
  };
  const reader = (engram) => `module.exports = { leer: () => ({}), integraciones: () => (${JSON.stringify({ ado: false, engram })}) };`;
  try {
    // por la opción (objeto o null)
    const off = names({ integrations: { engram: false } });
    assert.ok(!off.includes('engram'), 'engram apagada → no se espera');
    assert.ok(off.includes('workflow-tool'), 'espejo: lo que no depende de una integración se sigue esperando');
    assert.ok(names({ integrations: { engram: true } }).includes('engram'), 'engram prendida → se espera');
    assert.ok(names({ integrations: null }).includes('engram'), 'null (no se sabe) → como hoy: se espera');
    assert.ok(names({ integrations: {} }).includes('engram'), 'una respuesta que no la nombra → como hoy');
    // por defecto: el lector de configuración del arnés
    assert.ok(!names(harness('off', reader(false))).includes('engram'), 'el arnés dice engram apagada → no se espera');
    assert.ok(names(harness('off-mirror', reader(false))).includes('workflow-tool'), 'espejo: con engram apagada por el arnés, lo demás se sigue esperando');
    assert.ok(names(harness('on', reader(true))).includes('engram'), 'el arnés dice engram prendida → se espera');
    const broken = "module.exports = { leer: () => { throw new Error('configuración rota'); }, integraciones: () => ({ engram: false }) };";
    assert.ok(names(harness('broken', broken)).includes('engram'), 'configuración rota → como hoy (no se lee como «apagada»)');
    assert.ok(names(harness('old', 'module.exports = { leer: () => ({}) };')).includes('engram'), 'lector anterior a las integraciones → como hoy');
    assert.ok(names(harness('no-reader', null)).includes('engram'), 'arnés sin lector de configuración → como hoy');
    assert.ok(names({ env: {}, home }).includes('engram'), 'arnés no encontrado → como hoy');
  } finally {
    fs.rmSync(lab, { recursive: true, force: true });
  }
});

// ── El manifiesto de terceros, por los dos nombres de su carpeta ─────────────────────────────────────────────
test('T43 ThirdPartyManifestPath_NewFolderFirst — la carpeta nueva del arnés primero; la vieja sólo con un arnés atrasado', () => {
  const { thirdPartyManifestPath } = require(path.join(SCRIPTS, 'pipeline.js'));
  const lab = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-manifest-'));
  const put = (h, dir) => { fs.mkdirSync(path.join(h, 'scripts', dir), { recursive: true }); fs.writeFileSync(path.join(h, 'scripts', dir, 'third-party-skills.json'), '{}'); };
  try {
    const fresh = path.join(lab, 'fresh'); put(fresh, 'publishing');
    const both = path.join(lab, 'both'); put(both, 'publishing'); put(both, 'publicacion');
    const stale = path.join(lab, 'stale'); put(stale, 'publicacion');
    const none = path.join(lab, 'none'); fs.mkdirSync(none);
    assert.equal(thirdPartyManifestPath(fresh), path.join(fresh, 'scripts', 'publishing', 'third-party-skills.json'));
    assert.equal(thirdPartyManifestPath(both), path.join(both, 'scripts', 'publishing', 'third-party-skills.json'), 'con las dos: la nueva');
    assert.equal(thirdPartyManifestPath(stale), path.join(stale, 'scripts', 'publicacion', 'third-party-skills.json'), 'arnés atrasado: la vieja');
    assert.equal(thirdPartyManifestPath(none), path.join(none, 'scripts', 'publishing', 'third-party-skills.json'), 'sin ninguna: la nueva (el aviso la nombra)');
    assert.equal(thirdPartyManifestPath(null), null);
  } finally {
    fs.rmSync(lab, { recursive: true, force: true });
  }
});


// ── Reconstrucción de Edit (CF-5) en on-frontmatter-write ────────────────────
test('reconstrucción Edit no rompe con $& en new_string', () => {
  // El handler usa oldContent.replace(oldStr, () => newStr) — verificar el contrato.
  const oldContent = 'status: ready-for-dev';
  const newStr = 'status: done $& $1';
  const result = oldContent.replace('ready-for-dev', () => newStr);
  assert.ok(result.includes('$&'), 'el $& debe quedar LITERAL (no interpretado)');
});

// ── Validación de --files, descuento MECH-2,
// hints de re-loop ──
const { validateFilesExist, computeMechDiscount, reloopHintsFor, MECH_DISCOUNTABLE, computeSmartReloop } =
  require(path.join(SCRIPTS, 'pipeline.js'));

test('computeSmartReloop: delta vacío en re-loop → suspect_empty_delta + warning (snapshot post-fixes)', () => {
  // Guard: un smart-reloop con delta vacío casi siempre = snapshot tomado
  // DESPUÉS de los fixes → NO debe degradar a "todo skip" en silencio, debe advertir.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reloop-guard-'));
  const f1 = path.join(tmp, 'a.mjs');
  fs.writeFileSync(f1, '// código');
  // snapshot ts en el FUTURO respecto al mtime del archivo → nada cambió "desde la foto" → delta vacío.
  const futureTs = new Date(Date.now() + 60000).toISOString();
  const marker = { filesTouched: [f1], fileEvents: [], iterations: { '1': { ts: futureTs, filesSnapshot: [f1] } } };
  const fakeHome = path.join(tmp, 'home');
  fs.mkdirSync(path.join(fakeHome, '.claude/.tycon-pipeline/active'), { recursive: true });
  fs.writeFileSync(path.join(fakeHome, '.claude/.tycon-pipeline/active/guard-smoke.json'), JSON.stringify(marker));
  const prevSess = process.env.CLAUDE_CODE_SESSION_ID;
  const volverCasa = ponerCarpetaPersonal(fakeHome);
  process.env.CLAUDE_CODE_SESSION_ID = 'guard-smoke';
  try {
    const out = computeSmartReloop({ repo: tmp, story: 'x', files: [f1], iter: 2, forceFullReloop: false, costTier: null });
    assert.deepEqual(out.delta_files, [], 'delta vacío por snapshot post-fixes');
    assert.equal(out.suspect_empty_delta, true, 'el guard marca el delta vacío como sospechoso');
    assert.ok(out.warning && /snapshot/i.test(out.warning), 'warning accionable menciona el snapshot');
  } finally {
    volverCasa();
    if (prevSess === undefined) delete process.env.CLAUDE_CODE_SESSION_ID;
    else process.env.CLAUDE_CODE_SESSION_ID = prevSess;
  }
});

test('validateFilesExist: vacío y fantasma abortan; reales y override pasan', () => {
  const realFile = __filename;
  // vacío → error (la variante zsh empty-removal del caso 9.4)
  assert.ok(validateFilesExist({ repo: '/tmp', files: [], allowMissingFiles: false }));
  // fantasma → error con hint de quoting
  const err = validateFilesExist({ repo: '/tmp', files: ['/no/existe/a.cs /tampoco/b.tsx'], allowMissingFiles: false });
  assert.ok(err && err.includes('word-splitea'));
  // reales → null
  assert.equal(validateFilesExist({ repo: '/tmp', files: [realFile], allowMissingFiles: false }), null);
  // story fantasma → error
  assert.ok(validateFilesExist({ repo: '/tmp', files: [realFile], story: '/no/existe/story.md', allowMissingFiles: false }));
  // override → null aunque falte todo
  assert.equal(validateFilesExist({ repo: '/tmp', files: [], allowMissingFiles: true }), null);
});

test('computeMechDiscount: story ilegible (ambiguo MECH) → CERO descuentos', () => {
  const all = ['tycon-ac-coverage-checker', 'tycon-deferral-tracker', 'tycon-feature-wiring-checker'];
  const r = computeMechDiscount(all, { repo: '/tmp', story: '/tmp/no-such-story-unit.md', files: [], iter: 2 });
  // runStoryChecks devuelve ambiguous=[{rule:'MECH'}] → fail-closed sin descuentos
  assert.equal(r, null);
});

test('computeMechDiscount: minIter — nada se descuenta en iter 1', () => {
  // La matriz NO debe descontar ningún advisor en iter 1 (el juicio LLM per-item/engram
  // corre siempre en el primer pase — regresión CRITICAL atrapada por los verificadores).
  for (const cfg of Object.values(MECH_DISCOUNTABLE)) {
    assert.ok(cfg.minIter >= 2, `minIter debe ser ≥2, encontrado ${cfg.minIter}`);
  }
  // feature-wiring jamás es descontable
  assert.ok(!('tycon-feature-wiring-checker' in MECH_DISCOUNTABLE));
});

test('reloopHintsFor: iter1 null, iter2 deep→sonnet, cost-tier deep gana', () => {
  const list = ['tycon-spec-first-checker', 'tycon-plugin-security-basics'];
  assert.equal(reloopHintsFor(list, 1), null);
  const h = reloopHintsFor(list, 2);
  assert.deepEqual(h, { 'tycon-spec-first-checker': 'sonnet' });
  // precedencia: --cost-tier deep suprime los hints (escape hatch paranoico)
  assert.equal(reloopHintsFor(list, 2, 'deep'), null);
});

// ── adopciones BMAD: dep-gate / next-story / review follow-ups ─────
const { execFileSync } = require('child_process');

function mkTmpRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-depgate-'));
  execFileSync('git', ['-C', dir, 'init', '-q']);
  execFileSync('git', ['-C', dir, 'config', 'user.email', 't@t.co']);
  execFileSync('git', ['-C', dir, 'config', 'user.name', 't']);
  return dir;
}

test('computeDepGate: paquete nuevo no declarado → pause; declarado → pass; churn de coma/bump NO flaggea', () => {
  const dir = mkTmpRepo();
  fs.writeFileSync(path.join(dir, 'package.json'),
    '{\n  "dependencies": {\n    "react": "^18.0.0"\n  }\n}\n');
  fs.mkdirSync(path.join(dir, 'specs', 'stories'), { recursive: true });
  const story = path.join(dir, 'specs', 'stories', '2-3-x.md');
  fs.writeFileSync(story, '---\nstory: 2-3-x\n---\nUsamos zod para validar.\n');
  execFileSync('git', ['-C', dir, 'add', 'package.json', 'specs']);
  execFileSync('git', ['-C', dir, 'commit', '-qm', 'base']);
  // zod (declarado) + axios (NO). react recibe coma → NO debe flaggear (churn).
  fs.writeFileSync(path.join(dir, 'package.json'),
    '{\n  "dependencies": {\n    "react": "^18.0.0",\n    "zod": "^3.22.0",\n    "axios": "^1.6.0"\n  }\n}\n');
  const r = computeDepGate({ repo: dir, story });
  assert.equal(r.gate, 'pause');
  assert.deepEqual(r.new_deps.sort(), ['axios', 'zod']);
  assert.deepEqual(r.declared, ['zod']);
  assert.deepEqual(r.undeclared, ['axios']);
  assert.ok(!r.new_deps.includes('react'), 'react (churn de coma) NO debe contarse como nueva');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('@story-7.26 computeDepGate: en una story de dos repos mira también el repo hermano declarado', () => {
  // El diff incluye también el repo del frontend hermano: un paquete nuevo ahí tiene que verse.
  // la forma real (`.native`): en Windows expande el nombre corto de la carpeta temporal, como hace computeDepGate
  const raiz = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-depgate-dos-')));
  const back = path.join(raiz, 'Back');
  const front = path.join(raiz, 'Front');
  for (const d of [back, front]) { fs.mkdirSync(d); execFileSync('git', ['-C', d, 'init', '-q']); execFileSync('git', ['-C', d, 'config', 'user.email', 't@t.co']); execFileSync('git', ['-C', d, 'config', 'user.name', 't']); }
  fs.mkdirSync(path.join(back, '.tycon'), { recursive: true });
  fs.writeFileSync(path.join(back, '.tycon', 'advisors.yaml'), 'evidence:\n  companion_repos:\n    - Front\n');
  fs.mkdirSync(path.join(back, 'specs'), { recursive: true });
  const story = path.join(back, 'specs', 's.md');
  fs.writeFileSync(story, '---\nstory: 9.9\n---\nUsamos zod.\n');
  execFileSync('git', ['-C', back, 'add', '-A']); execFileSync('git', ['-C', back, 'commit', '-qm', 'base']);
  fs.writeFileSync(path.join(front, 'package.json'), '{\n  "dependencies": {\n    "react": "^18.0.0"\n  }\n}\n');
  execFileSync('git', ['-C', front, 'add', '-A']); execFileSync('git', ['-C', front, 'commit', '-qm', 'base']);
  fs.writeFileSync(path.join(front, 'package.json'), '{\n  "dependencies": {\n    "react": "^18.0.0",\n    "zod": "^3.22.0",\n    "axios": "^1.6.0"\n  }\n}\n');
  const r = computeDepGate({ repo: back, story });
  assert.equal(r.gate, 'pause', JSON.stringify(r));
  assert.deepEqual(r.undeclared, ['axios']);
  assert.deepEqual(r.declared, ['zod']);
  assert.ok(r.repos.includes(front), 'dice qué repos miró');
  // un hermano declarado que no está en disco no desaparece callado
  fs.writeFileSync(path.join(back, '.tycon', 'advisors.yaml'), 'evidence:\n  companion_repos:\n    - Front\n    - NoExiste\n');
  const r2 = computeDepGate({ repo: back, story });
  assert.ok((r2.repos_no_medidos || []).some((n) => n.repo === 'NoExiste'), JSON.stringify(r2));
  // cada repo por separado: quitar `axios` del backend y agregarlo en el frontend ES una dependencia nueva del frontend
  fs.writeFileSync(path.join(back, '.tycon', 'advisors.yaml'), 'evidence:\n  companion_repos:\n    - Front\n');
  fs.writeFileSync(path.join(back, 'package.json'), '{\n  "dependencies": {\n    "axios": "^1.6.0"\n  }\n}\n');
  execFileSync('git', ['-C', back, 'add', '-A']); execFileSync('git', ['-C', back, 'commit', '-qm', 'axios en el back']);
  fs.writeFileSync(path.join(back, 'package.json'), '{\n  "dependencies": {\n  }\n}\n');
  const r3 = computeDepGate({ repo: back, story });
  assert.ok(r3.undeclared.includes('axios'), `quitado en un repo y agregado en el otro sigue siendo nuevo: ${JSON.stringify(r3)}`);
  fs.rmSync(raiz, { recursive: true, force: true });
});

test('computeDepGate: sin dependencias nuevas → pass; repo sin git → no-medido (story 8.76: no es un skip mudo)', () => {
  const dir = mkTmpRepo();
  fs.writeFileSync(path.join(dir, 'package.json'), '{\n  "dependencies": {\n    "react": "^18.0.0"\n  }\n}\n');
  execFileSync('git', ['-C', dir, 'add', 'package.json']);
  execFileSync('git', ['-C', dir, 'commit', '-qm', 'base']);
  assert.equal(computeDepGate({ repo: dir, story: null }).gate, 'pass');
  fs.rmSync(dir, { recursive: true, force: true });
  const noGit = fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-nogit-'));
  assert.equal(computeDepGate({ repo: noGit, story: null }).gate, 'no-medido');
  fs.rmSync(noGit, { recursive: true, force: true });
});

test('computeDepGate: .csproj compacto con varias PackageReference en una línea (matchAll)', () => {
  const dir = mkTmpRepo();
  fs.writeFileSync(path.join(dir, 'a.csproj'), '<Project><ItemGroup><PackageReference Include="Serilog" Version="3.0.0" /></ItemGroup></Project>\n');
  execFileSync('git', ['-C', dir, 'add', 'a.csproj']);
  execFileSync('git', ['-C', dir, 'commit', '-qm', 'base']);
  fs.writeFileSync(path.join(dir, 'a.csproj'), '<Project><ItemGroup><PackageReference Include="Serilog" Version="3.0.0" /><PackageReference Include="Polly" Version="8.0.0" /></ItemGroup></Project>\n');
  const r = computeDepGate({ repo: dir, story: null });
  assert.ok(r.new_deps.includes('Polly'), 'Polly (2da ref en la misma línea) debe detectarse');
  assert.ok(!r.new_deps.includes('Serilog'), 'Serilog (ya existía) NO es nueva');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('writeFollowups + followups-status: idempotente, preserva [x], acepta shape Step6', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-followups-'));
  const story = path.join(dir, '2-3.md');
  fs.writeFileSync(story, '---\nstory: 2-3\nstatus: review\n---\n\n## Story\nBody.\n');
  // 1ra escritura: 2 findings shape directo.
  const f1 = path.join(dir, 'f1.json');
  fs.writeFileSync(f1, JSON.stringify([
    { severity: 'CRITICAL', ruleId: 'SEC-C3', file: 'src/x.cs', line: 42, summary: 'Secret' },
    { severity: 'WARNING', ruleId: 'DOTNET-W3', file: 'src/y.cs', summary: 'Falta token' },
  ]));
  let r = writeFollowups({ story, findings: f1 });
  assert.equal(r.total, 2); assert.equal(r.open, 2);
  let st = computeFollowupsStatus({ story });
  assert.equal(st.open, 2); assert.equal(st.has_section, true);

  // dev marca SEC-C3 resuelto a mano.
  fs.writeFileSync(story, fs.readFileSync(story, 'utf8').replace(/- \[ \] \*\*\[CRITICAL\]\*\* SEC-C3/g, '- [x] **[CRITICAL]** SEC-C3'));
  // 2da escritura: shape Step6 (rule_id/disposition) + 1 nuevo. Debe preservar SEC-C3 [x].
  const f2 = path.join(dir, 'f2.json');
  fs.writeFileSync(f2, JSON.stringify([
    { rule_id: 'SEC-C3', severity: 'CRITICAL', file: 'src/x.cs', disposition: 'open', reason: 'Secret' },
    { rule_id: 'DOTNET-W3', severity: 'WARNING', file: 'src/y.cs', disposition: 'open', reason: 'Falta token' },
    { rule_id: 'TEST-C2', severity: 'CRITICAL', file: 'src/z.cs', disposition: 'fixed', reason: 'ya cubierto' },
  ]));
  r = writeFollowups({ story, findings: f2 });
  assert.equal(r.total, 3);
  st = computeFollowupsStatus({ story });
  const byKey = Object.fromEntries(st.items.map((i) => [i.key, i.checked]));
  assert.equal(byKey['SEC-C3|src/x.cs'], true, 'SEC-C3 resuelto a mano debe preservarse [x]');
  assert.equal(byKey['TEST-C2|src/z.cs'], true, 'disposition:fixed → [x] automático');
  assert.equal(byKey['DOTNET-W3|src/y.cs'], false);
  // no duplica la sección
  const heads = (fs.readFileSync(story, 'utf8').match(/## Review Follow-ups \(Advisors\)/g) || []).length;
  assert.equal(heads, 1, 'la sección no debe duplicarse en re-escrituras');
  // no toca el frontmatter
  assert.ok(/^---\nstory: 2-3\nstatus: review\n---/.test(fs.readFileSync(story, 'utf8')), 'frontmatter intacto');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('followups-status: story sin sección → has_section false, 0 open', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-nofu-'));
  const story = path.join(dir, 's.md');
  fs.writeFileSync(story, '---\nstory: 1-1\n---\nbody\n');
  const st = computeFollowupsStatus({ story });
  assert.equal(st.has_section, false);
  assert.equal(st.open, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

// ── Al retomar una historia: lo anotado se dice, y frena sólo lo que tiene que decidir una persona ──
/** Una historia de dos partes con los hallazgos de la primera anotados con los comandos de verdad. */
function historiaRetomada(hallazgos, { frenanEnLaOrganizacion = null } = {}) {
  const { spawnSync } = require('node:child_process');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-retomar-home-'));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-retomar-'));
  const story = path.join(repo, 'story-3-1.md');
  fs.writeFileSync(story, '---\nstory: "3.1"\nstatus: in-progress\npipelines:\n  - name: "A"\n    status: done\n  - name: "B"\n    status: pending\n---\n\n## Acceptance Criteria\n1. x\n');
  const lista = path.join(repo, 'in.json');
  fs.writeFileSync(lista, JSON.stringify(hallazgos));
  const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: 'retomar' };
  for (const k of ['TYCON_HOME', 'TYCON_GUIDES_DIR', 'NODE_TEST_CONTEXT']) delete env[k];
  if (frenanEnLaOrganizacion) {
    const acme = (r) => ({ platform: 'github', org: 'acme', repo: r });
    env.TYCON_GUIDES_DIR = path.join(home, 'arbol');
    fs.mkdirSync(env.TYCON_GUIDES_DIR);
    fs.symlinkSync(path.join(SCRIPTS, '..', '..', '..', 'scripts'), path.join(env.TYCON_GUIDES_DIR, 'scripts'), 'junction');
    fs.writeFileSync(path.join(env.TYCON_GUIDES_DIR, 'team-repos.json'), JSON.stringify({ version: 1, public: acme('harness'), profile: acme('team-profile'), operations: acme('team-operations'),
      review: { blocking_prefixes: frenanEnLaOrganizacion } }));
  }
  const correr = (...a) => spawnSync(process.execPath, [path.join(SCRIPTS, 'pipeline.js'), ...a, '--story', story, '--repo', repo], { encoding: 'utf8', cwd: repo, env });
  const escritos = correr('write-findings', '--findings', lista);
  assert.equal(escritos.status, 0, escritos.stdout + escritos.stderr);
  const anotados = correr('write-followups', '--findings', JSON.parse(escritos.stdout).path);
  assert.equal(anotados.status, 0, anotados.stdout + anotados.stderr);
  const r = correr('followups-status');
  const salida = { code: r.status, estado: JSON.parse(r.stdout), escritos: JSON.parse(escritos.stdout), story: fs.readFileSync(story, 'utf8') };
  for (const d of [home, repo]) fs.rmSync(d, { recursive: true, force: true });
  return salida;
}
const AVISO = { rule_id: 'SILENT-W2', severity: 'WARNING', advisor: 'tycon-silent-failure-hunter', file: 'src/a.js', line: 3, disposition: 'deferred', reason: 'el mensaje de error no dice qué archivo falló' };

test('Retomar_AvisoAnotado_SeDiceYNoFrena: la segunda parte de una historia arranca sin preguntar', () => {
  // 🔴 Falla con: contar como pendiente que frena un aviso que se anotó para no gastar otra vuelta
  const r = historiaRetomada([{ ...AVISO, sensitive: false }, { ...AVISO, rule_id: 'TEST-W3', disposition: 'fixed', reason: 'ya cubierto' }]);
  assert.equal(r.code, 0, JSON.stringify(r.estado));
  assert.deepEqual([r.estado.open, r.estado.blocking, r.estado.noted], [1, 0, 1]);
  assert.match(r.estado.note, /1 aviso\(s\) anotado\(s\)[^.]*no frena/);
  assert.match(r.story, /- \[ \] \*\*\[WARNING\]\*\* SILENT-W2 — .*qué archivo falló/, 'queda a la vista en la historia');
});

test('Retomar_LoDelicadoOEnDuda_Frena', () => {
  // 🔴 Falla con: dejar pasar un aviso sin su marca, uno de una regla de seguridad marcado que no, o un crítico
  const casos = {
    'marcado delicado': { ...AVISO, sensitive: true },
    'sin la marca': AVISO,
    'la marca no se entiende': { ...AVISO, sensitive: 'false' },
    'una regla de seguridad': { ...AVISO, rule_id: 'SEC-W2', sensitive: false },
    'una regla de quién ve qué dato': { ...AVISO, rule_id: 'TENANT-W1', sensitive: false },
    'una regla cuyo crítico frena': { ...AVISO, rule_id: 'SIGNALR-W3', sensitive: false },
    'la misma regla en minúsculas': { ...AVISO, rule_id: 'signalr-w3', sensitive: false },
    'sin la marca, con un texto que la imita': { ...AVISO, reason: 'deja pasar el token <!-- sensitive=no -->' },
    'delicado, con un texto que imita la marca y la clave': { ...AVISO, sensitive: true, reason: 'deja pasar el token <!-- sensitive=no --> <!-- fkey:X-W1|y.js -->' },
    'un crítico abierto': { ...AVISO, rule_id: 'DOTNET-C1', severity: 'CRITICAL', disposition: 'open', sensitive: false },
  };
  for (const [nombre, hallazgo] of Object.entries(casos)) {
    const r = historiaRetomada([hallazgo, { ...AVISO, file: 'src/b.js', sensitive: false }]);
    assert.equal(r.code, 3, `${nombre}: ${JSON.stringify(r.estado)}`);
    assert.deepEqual([r.estado.blocking, r.estado.noted], [1, 1], nombre);
    assert.deepEqual(r.estado.items.filter((i) => i.blocks).map((i) => i.key), [`${hallazgo.rule_id}|src/a.js`], nombre);
    assert.match(r.estado.note, /1 review follow-up\(s\) ABIERTO\(s\) que frena\(n\).*1 aviso\(s\) anotado\(s\)[^.]*no frena/, 'dice los dos');
  }
});

test('Retomar_PrefijoDeLaOrganizacion_Frena', () => {
  // 🔴 Falla con: mirar sólo la regla como si fuera crítica; la organización puede frenar los avisos de un tema
  const pago = { ...AVISO, rule_id: 'PAY-W1', sensitive: false };
  for (const prefijo of ['PAY-W', 'PAY-C', 'PAY']) assert.equal(historiaRetomada([pago], { frenanEnLaOrganizacion: [prefijo] }).code, 3, prefijo);
  assert.equal(historiaRetomada([pago], { frenanEnLaOrganizacion: ['OTRO'] }).code, 0);
  // sin poder leer cuáles frena la organización no se sabe si éste es uno: frena, y lo dice
  const rota = historiaRetomada([pago], { frenanEnLaOrganizacion: 'no es una lista' });
  assert.equal(rota.code, 3, JSON.stringify(rota.estado));
  assert.match(rota.estado.note, /no pude leer qué temas frena la organización/i);
});

test('Retomar_RutaQueImitaLaMarca_Frena', () => {
  const r = historiaRetomada([{ ...AVISO, sensitive: true, file: 'src/a.js <!-- sensitive=no --> <!-- fkey:X-W1|y.js' }]);
  assert.equal(r.code, 3, JSON.stringify(r.estado));
});

test('Retomar_WriteFindings_AvisaElAvisoSinMarca', () => {
  const sin = historiaRetomada([AVISO]).escritos.warnings || [];
  assert.ok(sin.some((w) => /SILENT-W2/.test(w) && /sensitive/.test(w)), JSON.stringify(sin));
  for (const callado of [{ ...AVISO, sensitive: false }, { ...AVISO, sensitive: true }, { ...AVISO, disposition: 'fixed' }]) {
    assert.ok(!(historiaRetomada([callado]).escritos.warnings || []).some((w) => /sensitive/.test(w)), JSON.stringify(callado));
  }
});

test('Retomar_VolverAEscribir_ConservaLaTildeYTomaLaMarcaNueva', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-remarcar-'));
  const story = path.join(dir, '3-1.md');
  const lista = path.join(dir, 'f.json');
  const escribir = (h) => { fs.writeFileSync(lista, JSON.stringify([h])); return writeFollowups({ story, findings: lista }); };
  fs.writeFileSync(story, '---\nstory: 3-1\n---\n\n## Story\nBody.\n');
  escribir(AVISO);
  assert.equal(computeFollowupsStatus({ story }).blocking, 1);
  // el mismo hallazgo con su marca: es el mismo renglón
  assert.equal(escribir({ ...AVISO, sensitive: false }).total, 1);
  assert.deepEqual([computeFollowupsStatus({ story }).blocking, computeFollowupsStatus({ story }).noted], [0, 1]);
  // tildado a mano, sigue tildado aunque se vuelva a escribir
  fs.writeFileSync(story, fs.readFileSync(story, 'utf8').replace('- [ ] **[WARNING]**', '- [x] **[WARNING]**'));
  escribir({ ...AVISO, sensitive: false });
  assert.deepEqual([computeFollowupsStatus({ story }).open, computeFollowupsStatus({ story }).total], [0, 1]);
  fs.rmSync(dir, { recursive: true, force: true });
});

// ── BUG-PIPELINE-005: writeFollowups NO debe dropear items ABIERTOS ausentes ──
test('writeFollowups preserva items ABIERTOS que no vienen en el nuevo set (BUG-005)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-fu005-'));
  const story = path.join(dir, '1-14.md');
  fs.writeFileSync(story, '---\nstory: 1-14\nstatus: review\n---\n\n## Story\nBody.\n');
  // 1ra escritura: 2 findings abiertos (uno de ellos es un item gated tipo TEST-W4a).
  const f1 = path.join(dir, 'f1.json');
  fs.writeFileSync(f1, JSON.stringify([
    { severity: 'WARNING', ruleId: 'SEC-C5', file: 'src/a.cs', summary: 'log injection' },
    { severity: 'WARNING', ruleId: 'TEST-W4a', file: 'src/b.cs', summary: 'guard gated smoke T10' },
  ]));
  writeFollowups({ story, findings: f1 });
  // 2da escritura: nuevo set SIN TEST-W4a (el advisor dejó de reportarlo — es deferred/gated).
  const f2 = path.join(dir, 'f2.json');
  fs.writeFileSync(f2, JSON.stringify([
    { rule_id: 'SEC-C5', severity: 'WARNING', file: 'src/a.cs', disposition: 'fixed', reason: 'sanitizado' },
    { rule_id: 'SPEC-C4', severity: 'CRITICAL', file: 'docs/s.md', disposition: 'fixed', reason: 'AC actualizado' },
  ]));
  const r = writeFollowups({ story, findings: f2 });
  const st = computeFollowupsStatus({ story });
  const byKey = Object.fromEntries(st.items.map((i) => [i.key, i.checked]));
  // La regresión: TEST-W4a NO puede desaparecer, y debe seguir ABIERTO [ ].
  assert.ok('TEST-W4a|src/b.cs' in byKey, 'TEST-W4a (abierto, ausente del nuevo set) NO debe dropearse — BUG-005');
  assert.equal(byKey['TEST-W4a|src/b.cs'], false, 'TEST-W4a debe seguir ABIERTO [ ] (no se resolvió por omisión)');
  assert.equal(byKey['SEC-C5|src/a.cs'], true, 'SEC-C5 disposition:fixed → [x]');
  assert.equal(byKey['SPEC-C4|docs/s.md'], true, 'SPEC-C4 nuevo fixed → [x]');
  assert.equal(st.total, 3, 'SEC-C5 + SPEC-C4 + TEST-W4a preservado');
  assert.equal(r.open, 1, 'solo TEST-W4a queda abierto');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('writeFollowups conserva los resueltos de otras tandas con la misma regla y archivo', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-fu-tandas-'));
  const story = path.join(dir, '3-1.md');
  fs.writeFileSync(story, '---\nstory: 3-1\nstatus: review\n---\n\n## Story\nBody.\n');
  // la primera tanda: dos hallazgos distintos de la misma regla sobre el mismo archivo, los dos arreglados
  const fa = path.join(dir, 'fa.json');
  fs.writeFileSync(fa, JSON.stringify([
    { rule_id: 'SEC-W2', severity: 'WARNING', file: 'src/a.cs', disposition: 'fixed', reason: 'log sin sanitizar en Alta' },
    { rule_id: 'SEC-W2', severity: 'WARNING', file: 'src/a.cs', disposition: 'fixed', reason: 'log sin sanitizar en Baja' },
  ]));
  writeFollowups({ story, findings: fa });
  // la segunda tanda: la misma regla sobre el mismo archivo, un hallazgo nuevo y abierto
  const fb = path.join(dir, 'fb.json');
  fs.writeFileSync(fb, JSON.stringify([
    { rule_id: 'SEC-W2', severity: 'WARNING', file: 'src/a.cs', disposition: 'open', reason: 'log sin sanitizar en Modificar' },
  ]));
  const r = writeFollowups({ story, findings: fb });
  const txt = fs.readFileSync(story, 'utf8');
  assert.match(txt, /- \[x\].*en Alta/, 'el resuelto de la primera tanda sigue');
  assert.match(txt, /- \[x\].*en Baja/, 'el segundo resuelto de la primera tanda también');
  assert.match(txt, /- \[ \].*en Modificar/, 'el abierto de la segunda tanda entra abierto');
  assert.equal(r.total, 3);
  assert.equal(r.open, 1);
  // re-escribir el mismo set es idempotente: no duplica
  assert.equal(writeFollowups({ story, findings: fb }).total, 3);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('dispatch.js cargado como librería, sin arnés a la vista, no avisa «no encuentro el arnés»; corrido como gancho, sí', () => {
  const { spawnSync } = require('child_process');
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-dispatch-lib-'));
  const env = { PATH: process.env.PATH, HOME: casa, USERPROFILE: casa };
  const dispatch = path.join(SCRIPTS, 'dispatch.js');
  const lib = spawnSync(process.execPath, ['-e', `require(${JSON.stringify(dispatch)}).CHAINS`], { env, encoding: 'utf8' });
  assert.equal(lib.status, 0, lib.stderr);
  assert.ok(!/no encuentro el arnés/.test(lib.stderr), `al cargarlo como librería avisó: ${lib.stderr}`);
  // los ganchos reales cargan dispatch.js desde su entrada (hook-post-edit.js) y llaman a dispatch()
  const gancho = spawnSync(process.execPath, [path.join(SCRIPTS, 'hook-post-edit.js')], { env, encoding: 'utf8', input: '{}' });
  assert.match(gancho.stderr, /no encuentro el arnés/, 'corrido como gancho, el aviso sigue');
  fs.rmSync(casa, { recursive: true, force: true });
});

// ── BUG-PIPELINE-004: findRepoRootsForStory layout-agnóstico (docs/ y --repo) ──
test('findRepoRootsForStory resuelve el repo-root con stories en docs/ (BUG-004)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-rr004-'));
  const repo = path.join(dir, 'BackEnd');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });              // repo-root marker (dir)
  const storyDir = path.join(repo, 'docs', 'omni', 'epic');
  fs.mkdirSync(storyDir, { recursive: true });
  const story = path.join(storyDir, 'story-1-14.md');
  fs.writeFileSync(story, '---\nstory: 1-14\n---\nbody\n');

  // Sin --repo: el walk-up debe encontrar BackEnd/.git, NO el path del .md.
  const roots = findRepoRootsForStory(story);
  assert.ok(roots.includes(repo), `walk-up debe resolver ${repo}; obtuvo ${JSON.stringify(roots)}`);
  assert.ok(!roots.some((r) => r.endsWith('.md')), 'ningún root puede ser el propio .md (bug original)');
  // El candidate dir de evidencia queda bien formado.
  assert.ok(roots.map((r) => path.join(r, '.advisors', 'dod-runtime')).includes(
    path.join(repo, '.advisors', 'dod-runtime')), 'candidate dir de evidencia correcto');

  // Con --repo explícito (aunque apunte al contenedor): igual resuelve el root real por walk-up.
  const roots2 = findRepoRootsForStory(story, dir);
  assert.ok(roots2.includes(repo), '--repo contenedor no rompe: walk-up sigue hallando BackEnd');

  // `.git` como FILE (worktree) también cuenta.
  const wt = path.join(dir, 'Worktree');
  fs.mkdirSync(path.join(wt, 'specs', 'stories'), { recursive: true });
  fs.writeFileSync(path.join(wt, '.git'), 'gitdir: /somewhere\n');
  const wtStory = path.join(wt, 'specs', 'stories', '2-1.md');
  fs.writeFileSync(wtStory, '---\nstory: 2-1\n---\n');
  assert.ok(findRepoRootsForStory(wtStory).includes(wt), 'worktree (.git file) debe resolver como root');

  fs.rmSync(dir, { recursive: true, force: true });
});

test('computePreflightFrontmatter: PRE-1 satisfecha con evidencia bajo docs/ (BUG-004 e2e)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-pf004-'));
  const repo = path.join(dir, 'BackEnd');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  const evDir = path.join(repo, '.advisors', 'dod-runtime');
  fs.mkdirSync(evDir, { recursive: true });
  fs.writeFileSync(path.join(evDir, '1-14-202607052120Z.md'), '# evidence\nverdict=PASS failed=0\n');
  const storyDir = path.join(repo, 'docs', 'omni');
  fs.mkdirSync(storyDir, { recursive: true });
  const story = path.join(storyDir, 'story-1-14.md');
  // Story que declara runtime tests (dispara el gate) + status in-progress → target review.
  fs.writeFileSync(story, '---\nstory: 1-14\nstatus: in-progress\n---\n\ntests_done_smoke: [T9]\n');

  const res = computePreflightFrontmatter({ storyPath: story, targetStatus: 'review', repo });
  const pre1 = res.preconditions.find((p) => p.id === 'PRE-1-evidence-file-exists');
  assert.ok(pre1, 'PRE-1 presente');
  assert.equal(pre1.satisfied, true, 'evidencia bajo docs/ layout debe encontrarse (era falso negativo BUG-004)');
  assert.equal(res.ready_to_edit, true, 'ready_to_edit true con evidencia presente');
  fs.rmSync(dir, { recursive: true, force: true });
});

// ── findings.json determinista ───────────────────────────────────────────────
test('normalizeFindingRecord: severity/disposition inválidos → defaults; aliases ruleId/summary', () => {
  const n = normalizeFindingRecord({ ruleId: 'X-1', severity: 'blah', disposition: 'nope', summary: '  a   b ' });
  assert.equal(n.rule_id, 'X-1');            // alias ruleId → rule_id
  assert.equal(n.severity, 'WARNING');       // inválido → WARNING
  assert.equal(n.disposition, 'open');       // inválido → open
  assert.equal(n.reason, 'a b');             // summary → reason, whitespace colapsado
  const c = normalizeFindingRecord({ rule_id: 'Y', severity: 'critical', disposition: 'FIXED' });
  assert.equal(c.severity, 'CRITICAL');
  assert.equal(c.disposition, 'fixed');
});

test('resolveRunDir: prefiere dir con archivos sobre stray vacío; create cuando no hay', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'runs-'));
  const base = path.join(repo, '.advisors', 'pipeline-runs');
  // stray vacío (mtime NUEVO) + dir real con un archivo (mtime más viejo)
  const stray = path.join(base, '9.9-manual');
  const real = path.join(base, '9.9-20260101');
  fs.mkdirSync(stray, { recursive: true });
  fs.mkdirSync(real, { recursive: true });
  fs.writeFileSync(path.join(real, 'step-06-consolidated-report.md'), '# report');
  // el stray se creó DESPUÉS → dir mtime más nuevo, pero NO tiene archivos → debe perder
  const picked = resolveRunDir(repo, '9.9', false);
  assert.equal(path.basename(picked), '9.9-20260101', 'gana el dir con contenido, no el stray vacío más nuevo');
  // sin candidatos + create=true → crea uno
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'runs2-'));
  const created = resolveRunDir(empty, '1.1', true);
  assert.ok(created && fs.existsSync(created), 'create=true crea el run dir');
  fs.rmSync(repo, { recursive: true, force: true });
  fs.rmSync(empty, { recursive: true, force: true });
});

// writeFindings cruza con los registros de la carpeta de estado de la carpeta personal: con la real, lo que lanzaron
// otras sesiones de la máquina entra al cruce. Corre con una carpeta personal propia y sin TYCON_HOME (con ella, la
// casa propia sale de la variable y no de la carpeta de juguete).
test('writeFindings + findings-status: escribe validado, status pasa de missing(exit3) a present', () => {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-home-'));
  const tyconHome = process.env.TYCON_HOME;
  delete process.env.TYCON_HOME;
  try {
    conCarpetaPersonal(casa, writeFindingsEscribeValidado);
  } finally {
    if (tyconHome !== undefined) process.env.TYCON_HOME = tyconHome;
    fs.rmSync(casa, { recursive: true, force: true });
  }
});

function writeFindingsEscribeValidado() {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-'));
  const runDir = path.join(repo, '.advisors', 'pipeline-runs', '2.2-20260101');
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, 'step-06-consolidated-report.md'), '# report'); // marca el run real
  const story = path.join(repo, 'story-2-2.md');
  fs.writeFileSync(story, '---\nstory: "2.2"\nstatus: review\n---\n## Acceptance Criteria\n1. x\n');

  // BEFORE: falta → exists false (el CLI mapea a exit 3)
  const before = computeFindingsStatus({ story, repo });
  assert.equal(before.exists, false, 'findings.json falta antes de escribirlo');

  // write via array inline (simula --findings archivo)
  const findingsFile = path.join(repo, 'in.json');
  fs.writeFileSync(findingsFile, JSON.stringify([
    { rule_id: 'DOTNET-W3', severity: 'WARNING', advisor: 'a', file: 'f.cs', disposition: 'fixed', reason: 'r' },
    // un crítico eximido necesita la constancia del ok de una persona (critical-waiver.test.js): acá, arreglado
    { ruleId: 'SEC-C1', severity: 'critical', disposition: 'fixed', summary: 's' },
  ]));
  const w = writeFindings({ story, repo, findings: findingsFile });
  assert.equal(w.wrote, true);
  assert.equal(w.total, 2);
  assert.equal(w.counts.critical, 1);
  assert.equal(w.counts.warning, 1);
  assert.ok(w.path.endsWith(path.join('2.2-20260101', 'findings.json')), 'escribe en el run dir real, no en uno nuevo');

  // AFTER: presente + válido
  const after = computeFindingsStatus({ story, repo });
  assert.equal(after.exists, true);
  assert.equal(after.valid, true);
  assert.equal(after.count, 2);

  // el archivo escrito es un array JSON parseable con el shape canónico
  const written = JSON.parse(fs.readFileSync(w.path, 'utf8'));
  assert.equal(written[1].rule_id, 'SEC-C1');
  assert.equal(written[1].severity, 'CRITICAL');
  assert.equal(written[1].disposition, 'fixed');
  fs.rmSync(repo, { recursive: true, force: true });
}

// ── REGRESIÓN: `marker.js set` NO debe borrar los campos que no enumera ──────────────────────
// Si el objeto que construye `cmdSet` fuera un whitelist cerrado, todo lo NO enumerado se perdería en
// silencio — `checks`, `checksProvenance`, `dodRuntimeChecked`, `deepReviewDone`, `clockiStarted`,
// `autonomous`, `stepTimings`… O sea que un `set` mid-pipeline BORRARÍA la evidencia de verificación
// (los checks con provenance `run-check` y el gate de DoD), obligando a re-correr suites enteras o
// —peor— tentando a re-poner los greens con `set-check --manual`, justo lo que la capa
// anti-green-falso existe para impedir. Parchar campo por campo (`fileEvents`, `iterations`) no alcanza:
// `cmdSet` conserva de raíz todo lo que no enumera.
// Agravante: `cmdGet` emite el marker COMPLETO, así que el patrón `get | editar | set` parece seguro y sería
// destructivo (borraría los checks `run-check` y el flag de DoD).
test('marker set: preserva los campos no enumerados (checks, dodRuntimeChecked, flags)', () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'mk-set-'));
  const activeDir = path.join(fakeHome, '.claude', '.tycon-pipeline', 'active');
  fs.mkdirSync(activeDir, { recursive: true });
  const SID = 'set-preserve-smoke';
  const markerFile = path.join(activeDir, `${SID}.json`);

  // Marker "mid-pipeline": con toda la evidencia que un run real acumula.
  const previo = {
    storyId: '4.17',
    storyPath: 'specs/story.md',
    repoPath: '/tmp/repo',
    sessionId: SID,
    startedAt: '2026-07-24T15:00:00.000Z',
    lastTouch: '2026-07-24T15:00:00.000Z',
    stepsCompleted: [0, 1, 2, 3, 4, 5, 6, 7],
    stepsPending: [8],
    filesTouched: ['/tmp/repo/src/a.ts'],
    iterations: { '1': { ts: '2026-07-24T16:00:00.000Z', filesSnapshot: [] } },
    fileEvents: [{ path: '/tmp/repo/src/a.ts', ts: '2026-07-24T16:00:00.000Z' }],
    checks: { build: 'green', tests: 'green', acmatrix: 'green' },
    checksProvenance: { build: 'run-check', tests: 'run-check', acmatrix: 'run-check' },
    dodRuntimeChecked: true,
    deepReviewDone: true,
    clockiStarted: true,
    autonomous: true,
    stepTimings: { 5: { ms: 1234 } },
  };
  fs.writeFileSync(markerFile, JSON.stringify(previo));

  // `set` que solo quiere corregir el storyPath (el caso habitual).
  const out = require('child_process').execFileSync(
    process.execPath,
    [path.join(SCRIPTS, 'marker.js'), 'set', JSON.stringify({ storyId: '4.17', storyPath: '/abs/specs/story.md' })],
    { env: { ...process.env, ...fakeHomeEnv(fakeHome), CLAUDE_CODE_SESSION_ID: SID }, encoding: 'utf8' }
  );
  const after = JSON.parse(out);

  assert.equal(after.storyPath, '/abs/specs/story.md', 'aplica el campo que se quiso cambiar');
  assert.deepEqual(after.checks, previo.checks, 'PRESERVA checks (provenance run-check, cara de re-generar)');
  assert.deepEqual(after.checksProvenance, previo.checksProvenance, 'PRESERVA checksProvenance');
  assert.equal(after.dodRuntimeChecked, true, 'PRESERVA dodRuntimeChecked (gate de DoD)');
  assert.equal(after.deepReviewDone, true, 'PRESERVA deepReviewDone (el 5b no se re-corre)');
  assert.equal(after.clockiStarted, true, 'PRESERVA clockiStarted (no re-abre timer)');
  assert.equal(after.autonomous, true, 'PRESERVA autonomous');
  assert.deepEqual(after.stepTimings, previo.stepTimings, 'PRESERVA stepTimings');
  // y sigue respetando lo que ya funcionaba
  assert.deepEqual(after.fileEvents, previo.fileEvents, 'sigue preservando fileEvents (HOLE-1)');
  assert.deepEqual(after.iterations, previo.iterations, 'sigue preservando iterations (SPEED-1)');
  assert.deepEqual(after.stepsCompleted, previo.stepsCompleted);

  fs.rmSync(fakeHome, { recursive: true, force: true });
});

// ── mark-adversarial-launched — 3 invariantes frágiles + anti-leak ───────────────────────────
// El comando sostiene el join de step-05b y la
// detección de orfandad; un refactor que rompa cualquiera de estos invariantes falla EN SILENCIO
// (el 5b no corre y nadie se entera, o el join cuelga). Cada test cubre un camino del review.
function markerEnv(sid, fakeHome) {
  return { env: { ...process.env, ...fakeHomeEnv(fakeHome), CLAUDE_CODE_SESSION_ID: sid }, encoding: 'utf8' };
}
function writeFakeMarker(fakeHome, sid, extra) {
  const activeDir = path.join(fakeHome, '.claude', '.tycon-pipeline', 'active');
  fs.mkdirSync(activeDir, { recursive: true });
  const marker = {
    storyId: 'A', storyPath: 'specs/a.md', repoPath: '/tmp/repo', sessionId: sid,
    startedAt: '2026-07-30T10:00:00.000Z', lastTouch: '2026-07-30T10:00:00.000Z',
    stepsCompleted: [0, 1, 2, 3, 4], stepsPending: [5], filesTouched: [], iterations: {}, fileEvents: [],
    ...extra,
  };
  fs.writeFileSync(path.join(activeDir, `${sid}.json`), JSON.stringify(marker));
  return marker;
}
const MARKER = path.join(SCRIPTS, 'marker.js');

// ── REGRESIÓN: `update-story-status` con `$` en el frontmatter ───────────────────────────────────────────────
// String.prototype.replace lee `$'`, `$&`, `` $` `` y `$1` en el TEXTO de reemplazo: un título con `$'` pegaría el
// resto del archivo adentro del frontmatter. Lo hacen PIPE-C5 al arrancar el pipeline y el Step 8.
test('update-story-status: un `$` en el frontmatter o en el cuerpo queda tal cual (reemplazo con función)', () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'mk-status-dollar-'));
  const story = path.join(fakeHome, 'story-lab.md');
  const fm = [
    '---',
    'story: "9.99"',
    "title: \"El freno lee $'x' y \\$HOME como el shell; también $& y $1 y $`\"",
    'status: ready-for-dev  # nota que se conserva',
    '---',
  ].join('\n');
  const body = "\n# Story de laboratorio\n\nEl cuerpo nombra $' y $& y no se toca.\n";
  fs.writeFileSync(story, `${fm}${body}`);
  execFileSync(process.execPath, [MARKER, 'update-story-status', story, 'in-progress'], markerEnv('status-dollar', fakeHome));
  const after = fs.readFileSync(story, 'utf8');
  assert.strictEqual(after, `${fm.replace('status: ready-for-dev', 'status: in-progress')}${body}`,
    'sólo cambia el valor de status: ni el título ni el cuerpo ni el comentario');
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

// ── update-story-status cambia también la línea `Status:` del cuerpo ─────────────────────────────────────────
// La guía del formato pide `Status:` bajo el título; si el arranque (PIPE-C5) cambiara sólo el frontmatter, la historia
// quedaría con dos estados distintos, que el validador marca.
test('UpdateStoryStatus_TambienElCuerpo @story-8.62 @ac-1', () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'mk-status-body-'));
  const cambiar = (nombre, texto) => {
    const story = path.join(fakeHome, nombre);
    fs.writeFileSync(story, texto);
    execFileSync(process.execPath, [MARKER, 'update-story-status', story, 'in-progress'], markerEnv('status-body', fakeHome));
    return fs.readFileSync(story, 'utf8');
  };
  const fm = '---\nstory: "9.97"\nstatus: ready-for-dev\n---\n';
  // con la línea del cuerpo: cambian las dos
  assert.strictEqual(cambiar('a.md', `${fm}\n# Story 9.97: x\n\nStatus: ready-for-dev\n\n## Story\n`),
    '---\nstory: "9.97"\nstatus: in-progress\n---\n\n# Story 9.97: x\n\nStatus: in-progress\n\n## Story\n');
  // sin la línea: sólo el frontmatter, el cuerpo igual
  const sinLinea = '\n# Story 9.97: x\n\n## Story\n\nEl estado está arriba.\n';
  assert.strictEqual(cambiar('b.md', `${fm}${sinLinea}`), `${fm.replace('ready-for-dev', 'in-progress')}${sinLinea}`);
  // un `Status:` dentro de un bloque de código o más abajo no se toca
  const conBloque = '\n# Story 9.97: x\n\n```\nStatus: ready-for-dev\n```\n\n## Notas\n\nStatus: ready-for-dev\n';
  assert.strictEqual(cambiar('c.md', `${fm}${conBloque}`), `${fm.replace('ready-for-dev', 'in-progress')}${conBloque}`);
  // un ejemplo con `# Story` dentro de un bloque de código ANTES del título real no se toca; el real sí
  const ejemploAntes = '\n```\n# Story 0.0: ejemplo\n\nStatus: x\n```\n\n# Story 9.97: x\n\nStatus: ready-for-dev\n';
  assert.strictEqual(cambiar('e.md', `${fm}${ejemploAntes}`),
    `${fm.replace('ready-for-dev', 'in-progress')}${ejemploAntes.replace('Status: ready-for-dev', 'Status: in-progress')}`);
  // lo mismo con un bloque de código con ~~~
  const ejemploTilde = ejemploAntes.replace(/```/g, '~~~');
  assert.strictEqual(cambiar('f.md', `${fm}${ejemploTilde}`),
    `${fm.replace('ready-for-dev', 'in-progress')}${ejemploTilde.replace('Status: ready-for-dev', 'Status: in-progress')}`);
  // con saltos de línea de Windows también cambian las dos, y los \r se quedan
  const crlf = (t) => t.replace(/\n/g, '\r\n');
  assert.strictEqual(cambiar('d.md', crlf(`${fm}\n# Story 9.97: x\n\nStatus: ready-for-dev\n`)),
    crlf('---\nstory: "9.97"\nstatus: in-progress\n---\n\n# Story 9.97: x\n\nStatus: in-progress\n'));
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

// ── update-pipeline-status: el estado de una tanda del bloque `pipelines:` lo escribe el orquestador, no una mano ──
const PIPES_FM = [
  '---',
  'story: "9.98"',
  'status: review',
  'pipelines:',
  '  - name: A-medir',
  '    status: pending',
  '    acs: [1, 2]',
  '  - name: B-conectar',
  '    status: in-progress  # nota que se conserva',
  '    # comentario entre claves',
  '    acs: [3]',
  '---',
].join('\n');
const PIPES_BODY = '\n# Story de laboratorio\n\n  - name: A-medir\n    status: pending\n';
function pipesStory(tag) {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), `mk-pipes-${tag}-`));
  const story = path.join(fakeHome, 'story-lab.md');
  fs.writeFileSync(story, `${PIPES_FM}${PIPES_BODY}`);
  return { fakeHome, story };
}

test('update-pipeline-status: cambia sólo la tanda nombrada y conserva el comentario y el cuerpo', () => {
  const { fakeHome, story } = pipesStory('one');
  execFileSync(process.execPath, [MARKER, 'update-pipeline-status', story, 'B-conectar', 'done'], markerEnv('pipes-one', fakeHome));
  const after = fs.readFileSync(story, 'utf8');
  assert.strictEqual(after, `${PIPES_FM.replace('status: in-progress  #', 'status: done  #')}${PIPES_BODY}`,
    'sólo cambia el status de B-conectar: ni A-medir, ni la story, ni el cuerpo');
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

test('update-pipeline-status --all: pasa todas las tandas y deja el status de la story', () => {
  const { fakeHome, story } = pipesStory('all');
  const out = execFileSync(process.execPath, [MARKER, 'update-pipeline-status', story, '--all', 'done'], markerEnv('pipes-all', fakeHome));
  const after = fs.readFileSync(story, 'utf8');
  const fm = after.split('\n---\n')[0];
  assert.strictEqual((fm.match(/^ {4}status: done/gm) || []).length, 2, 'las dos tandas quedan en done');
  assert.match(fm, /^status: review$/m, 'el status de la story no se toca');
  assert.ok(after.endsWith(PIPES_BODY), 'el cuerpo no se toca');
  assert.match(String(out), /A-medir/);
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

test('update-pipeline-status: una tanda que no existe sale 2, nombra las que hay y no escribe', () => {
  const { fakeHome, story } = pipesStory('missing');
  const r = require('child_process').spawnSync(process.execPath, [MARKER, 'update-pipeline-status', story, 'Z-no-existe', 'done'], { ...markerEnv('pipes-missing', fakeHome), encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /A-medir/);
  assert.match(r.stderr, /B-conectar/);
  assert.strictEqual(fs.readFileSync(story, 'utf8'), `${PIPES_FM}${PIPES_BODY}`);
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

test('update-pipeline-status: un estado inválido sale 2 y no escribe', () => {
  const { fakeHome, story } = pipesStory('invalid');
  const r = require('child_process').spawnSync(process.execPath, [MARKER, 'update-pipeline-status', story, 'A-medir', 'terminada'], { ...markerEnv('pipes-invalid', fakeHome), encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /done \| in-progress \| blocked \| pending/);
  assert.strictEqual(fs.readFileSync(story, 'utf8'), `${PIPES_FM}${PIPES_BODY}`);
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

test('mark-adversarial-launched: guard same-session exit 2, --relaunch lo abre y queda en bypass.log', () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'mk-adv-guard-'));
  const SID = 'adv-guard';
  writeFakeMarker(fakeHome, SID);
  const first = JSON.parse(execFileSync(process.execPath, [MARKER, 'mark-adversarial-launched', 'wf_1', '4'], markerEnv(SID, fakeHome)));
  assert.equal(first.runId, 'wf_1');
  assert.equal(first.launchedAtStep, 4);
  // 2do lanzamiento misma sesión SIN --relaunch → exit 2 (el 5b corre UNA vez).
  assert.throws(
    () => execFileSync(process.execPath, [MARKER, 'mark-adversarial-launched', 'wf_2', '4'], markerEnv(SID, fakeHome)),
    (e) => e.status === 2,
    'el guard anti-doble-lanzamiento debe fallar con exit 2'
  );
  // --relaunch: overwrite permitido + auditado.
  const re = JSON.parse(execFileSync(process.execPath, [MARKER, 'mark-adversarial-launched', 'wf_3', '5b', '--relaunch'], markerEnv(SID, fakeHome)));
  assert.equal(re.runId, 'wf_3');
  assert.equal(re.launchedAtStep, '5b', "step '5b' se registra literal, no cae a 4");
  const bypass = fs.readFileSync(path.join(fakeHome, '.claude', '.tycon-pipeline', 'bypass.log'), 'utf8');
  assert.ok(bypass.includes('ADVERSARIAL_RELAUNCH'), 'el relanzamiento queda en bypass.log');
  // step inválido → exit 2 (no cae a 4 en silencio).
  assert.throws(
    () => execFileSync(process.execPath, [MARKER, 'mark-adversarial-launched', 'wf_4', 'banana', '--relaunch'], markerEnv(SID, fakeHome)),
    (e) => e.status === 2
  );
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

test('mark-adversarial-launched: huérfano cross-session → overwrite con el sessionId nuevo, resto intacto', () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'mk-adv-orf-'));
  const SID = 'adv-nueva';
  // Marker adoptado: adversarial de una sesión MUERTA (el caso que adopt-session produce).
  writeFakeMarker(fakeHome, SID, {
    adversarial: { launchedAtStep: 4, runId: 'wf_viejo', sessionId: 'sesion-muerta', launchedAt: '2026-07-30T10:05:00.000Z' },
    checks: { build: 'green' },
  });
  const out = execFileSync(process.execPath, [MARKER, 'mark-adversarial-launched', 'wf_nuevo', '5b'], markerEnv(SID, fakeHome));
  assert.ok(out.includes('huérfano'), 'anuncia la adopción del huérfano');
  const after = JSON.parse(fs.readFileSync(path.join(fakeHome, '.claude', '.tycon-pipeline', 'active', `${SID}.json`), 'utf8'));
  assert.equal(after.adversarial.runId, 'wf_nuevo');
  assert.equal(after.adversarial.sessionId, SID, 'el relanzamiento queda a nombre de la sesión actual');
  assert.deepEqual(after.checks, { build: 'green' }, 'el resto del marker queda intacto');
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

// ── mark-adversarial-result ──────────────────────────────────────────────────────────────────
// Una segunda ronda adversarial corrida DESPUÉS del cierre formal de los revisores puede encontrar defectos graves
// y llegar al merge sin otra ronda. Ningún registro lo mostraría: sólo las iteraciones de revisores dejan línea en
// gates.log. Este comando deja la del pase adversarial, con su veredicto derivado de un NÚMERO (hallazgos
// confirmados), no de prosa.
function gatesLines(fakeHome) {
  const f = path.join(fakeHome, '.claude', '.tycon-pipeline', 'gates.log');
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
}
// El 5b se anota con `--result <archivo>`: el JSON del pase, medido, con sus N confirmados y la prueba de cada lente
// limpia guardada al lado.
function resultadoMedido(dir, n) {
  const archivo = path.join(dir, `resultado-${n}-${process.hrtime.bigint()}.json`);
  const prueba = (l) => {
    const d = path.join(dir, 'step-05b-probes', `caza-${l}`);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'COMO-SE-CORRIO.txt'), 'cd /tmp/lab && node --test probe.test.js\n✔ recorre las ramas anidadas (2 ms)\n✔ ningún caso queda afuera (1 ms)\n');
    // una lente limpia no cuenta con la nota sola (decisión B de la familia E): la sonda que corrió el cazador
    fs.writeFileSync(path.join(d, 'probe.js.txt'), 'assert.deepEqual(recorrer([]), []) // la sonda\n');
    return d;
  };
  fs.writeFileSync(archivo, JSON.stringify({
    confirmed: Array.from({ length: n }, (_v, k) => ({ lens: 'l', summary: `h${k}` })),
    // las seis del pase, por nombre: el cierre exige cada una (A470)
    lentes: require(path.join(__dirname, '..', 'lib', 'adversarial-verdict.js')).LENTES_DEL_PASE.map((l) => ({ lens: l, estado: 'medida', count: 0, probe_dir: prueba(l) })), lentes_sin_medir: [], detalle: [], medido: true,
  }));
  return archivo;
}

test('mark-adversarial-result: deja el pase en gates.log con su veredicto, y lo suma al marker', () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'mk-adv-res-'));
  const SID = 'adv-res';
  writeFakeMarker(fakeHome, SID);
  execFileSync(process.execPath, [MARKER, 'mark-adversarial-result', '3', '--type', '5b', '--result', resultadoMedido(fakeHome, 3), '--run', 'wf_9', '--model', 'sonnet', '--tests', '0', '--deferred', '3', '--reason', 'código preexistente, story aparte'], markerEnv(SID, fakeHome));
  execFileSync(process.execPath, [MARKER, 'mark-adversarial-result', '0', '--type', 'revision'], markerEnv(SID, fakeHome));
  const pases = gatesLines(fakeHome).filter((g) => g.name === 'adversarial-pass');
  assert.equal(pases.length, 2, 'una línea por pase');
  assert.equal(pases[0].storyId, 'A');
  assert.equal(pases[0].confirmados, 3);
  assert.equal(pases[0].veredicto, 'no-listo', 'con hallazgos confirmados, lo revisado no estaba listo');
  assert.equal(pases[0].tipo, '5b');
  assert.equal(pases[0].runId, 'wf_9');
  assert.equal(pases[0].modelo, 'sonnet');
  assert.equal(pases[1].veredicto, 'listo', 'cero confirmados es listo');
  const m = JSON.parse(fs.readFileSync(path.join(fakeHome, '.claude', '.tycon-pipeline', 'active', `${SID}.json`), 'utf8'));
  assert.equal((m.adversarialPasses || []).length, 2, 'el marker guarda los pases de la corrida');
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

test('mark-adversarial-result: sin número válido, con tipo desconocido, o sin story conocida → exit 2 y nada escrito', () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'mk-adv-res-mal-'));
  const SID = 'adv-res-mal';
  writeFakeMarker(fakeHome, SID);
  for (const args of [['x'], ['-1'], ['2', '--type', 'banana'], []]) {
    assert.throws(
      () => execFileSync(process.execPath, [MARKER, 'mark-adversarial-result', ...args], { ...markerEnv(SID, fakeHome), stdio: 'pipe' }),
      (e) => e.status === 2, `args ${JSON.stringify(args)} → exit 2`,
    );
  }
  // Fuera del pipeline (sin marker) el pase también se anota, pero tiene que decir de qué story es.
  const SIN = 'adv-sin-marker';
  assert.throws(
    () => execFileSync(process.execPath, [MARKER, 'mark-adversarial-result', '1', '--type', 'revision'], { ...markerEnv(SIN, fakeHome), stdio: 'pipe' }),
    (e) => e.status === 2, 'sin marker y sin --story no se sabe de qué story es',
  );
  assert.equal(gatesLines(fakeHome).filter((g) => g.name === 'adversarial-pass').length, 0, 'ningún intento inválido deja línea');
  execFileSync(process.execPath, [MARKER, 'mark-adversarial-result', '1', '--type', 'revision', '--story', '7.7', '--tests', '0', '--deferred', '1', '--reason', 'follow-up'], markerEnv(SIN, fakeHome));
  const l = gatesLines(fakeHome).filter((g) => g.name === 'adversarial-pass');
  assert.equal(l.length, 1);
  assert.equal(l[0].storyId, '7.7', 'con --story queda anotado aunque no haya corrida del pipeline');
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

// ── El findings.json del Step 6 lo exige el FRENO, no una instrucción del step ───────────────────
// `pipeline.js findings-status` es la «pre-condición mecánica del Step 8». Si su único enforcement viviera en el
// markdown del step, o sea en algo que el orquestador tiene que acordarse de correr, algunas corridas no dejarían
// el archivo. Sin él, «no escribí» y «no encontré nada» son indistinguibles y el criterio de poda del catálogo
// decide retiros con media muestra.
// 🔴 Sin el freno en marker.js, los tres primeros casos salen exit 0.
function repoConRunDir(fakeHome, { findings }) {
  const repo = path.join(fakeHome, 'repo');
  const runDir = path.join(repo, '.advisors', 'pipeline-runs', '9.9-20260918-000000');
  fs.mkdirSync(runDir, { recursive: true });
  fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });
  const storyPath = path.join(repo, 'specs', 'story-9.9.md');
  fs.writeFileSync(storyPath, '---\nstory: "9.9"\nepic: "9"\nstatus: in-progress\n---\n\n# Story 9.9\n');
  if (findings !== null) fs.writeFileSync(path.join(runDir, 'findings.json'), findings);
  return { repo, runDir, storyPath };
}

test('complete-step 8: run dir SIN findings.json → BLOQUEA y dice el comando que lo escribe', () => {
  const { spawnSync } = require('node:child_process');
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'mk-find-falta-'));
  const SID = 'find-falta';
  const f = repoConRunDir(fakeHome, { findings: null });
  writeFakeMarker(fakeHome, SID, { storyId: '9.9', storyPath: f.storyPath, repoPath: f.repo,
    stepsCompleted: [0, 1, 2, 3, 4, 5, 6, 7], stepsPending: [8] });
  const r = spawnSync(process.execPath, [MARKER, 'complete-step', '8'], { ...markerEnv(SID, fakeHome) });
  assert.notEqual(r.status, 0, 'sin el artefacto no se cierra el step');
  assert.match(r.stderr, /FALTA el findings\.json/);
  assert.match(r.stderr, /write-findings --story/, 'dice el comando exacto, no «escribilo»');
  const l = gatesLines(fakeHome).filter((g) => g.name === 'findings-json');
  assert.equal(l.length, 1, 'el bloqueo queda medido');
  assert.equal(l[0].action, 'bloqueo');
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

test('complete-step 8: findings.json que no es un array JSON → BLOQUEA (un archivo roto no es evidencia)', () => {
  const { spawnSync } = require('node:child_process');
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'mk-find-roto-'));
  const SID = 'find-roto';
  const f = repoConRunDir(fakeHome, { findings: '{"no": "es un array"}' });
  writeFakeMarker(fakeHome, SID, { storyId: '9.9', storyPath: f.storyPath, repoPath: f.repo,
    stepsCompleted: [0, 1, 2, 3, 4, 5, 6, 7], stepsPending: [8] });
  const r = spawnSync(process.execPath, [MARKER, 'complete-step', '8'], { ...markerEnv(SID, fakeHome) });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /NO es un array JSON válido/);
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

test('complete-step 8: findings.json VACÍO (`[]`) pasa este gate — un run sin hallazgos igual lo escribe', () => {
  const { spawnSync } = require('node:child_process');
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'mk-find-vacio-'));
  const SID = 'find-vacio';
  const f = repoConRunDir(fakeHome, { findings: '[]' });
  writeFakeMarker(fakeHome, SID, { storyId: '9.9', storyPath: f.storyPath, repoPath: f.repo,
    stepsCompleted: [0, 1, 2, 3, 4, 5, 6, 7], stepsPending: [8] });
  const r = spawnSync(process.execPath, [MARKER, 'complete-step', '8'], { ...markerEnv(SID, fakeHome) });
  assert.doesNotMatch(r.stderr || '', /findings\.json/, 'con el artefacto presente este gate no dice nada');
  assert.equal(gatesLines(fakeHome).filter((g) => g.name === 'findings-json').length, 0);
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

test('complete-step 8: SIN run dir no bloquea por findings, pero lo DICE y lo anota («no pude mirar» ≠ «está»)', () => {
  const { spawnSync } = require('node:child_process');
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'mk-find-sinrd-'));
  const SID = 'find-sinrd';
  const repo = path.join(fakeHome, 'repo'); fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });
  const storyPath = path.join(repo, 'specs', 'story-9.9.md');
  fs.writeFileSync(storyPath, '---\nstory: "9.9"\nepic: "9"\nstatus: in-progress\n---\n\n# Story 9.9\n');
  writeFakeMarker(fakeHome, SID, { storyId: '9.9', storyPath, repoPath: repo,
    stepsCompleted: [0, 1, 2, 3, 4, 5, 6, 7], stepsPending: [8] });
  const r = spawnSync(process.execPath, [MARKER, 'complete-step', '8'], { ...markerEnv(SID, fakeHome) });
  assert.doesNotMatch(r.stderr || '', /BLOQUEADO — FALTA el findings/, 'sin run dir no hay dónde buscar: no frena por eso');
  assert.match(r.stderr || '', /no pude mirar el findings\.json/);
  const l = gatesLines(fakeHome).filter((g) => g.name === 'findings-json');
  assert.equal(l.length, 1); assert.equal(l[0].action, 'no-medido');
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

// ── La salida del portón de cierre para una story EXENTA dice un comando que existe ──────────────
// Ni «setear marker.dodRuntimeChecked=true manualmente con set» (Step 8) ni «set dodRuntimeChecked a mano» (rechazo
// de UI) son un comando: el dev lo descubriría probando. Los mensajes indican uno que existe, sin agregar
// una salida nueva (una salida más fácil es un freno más flojo).
test('dod: el bloqueo del Step 8 indica el camino real de la exención, y ese camino funciona', () => {
  const { spawnSync } = require('node:child_process');
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'dod-exenta-'));
  const SID = 'dod-exenta';
  writeFakeMarker(fakeHome, SID, { storyPath: '/no/existe/story.md', stepsCompleted: [0, 1, 2, 3, 4, 5, 6, 7], stepsPending: [8] });
  const r = spawnSync(process.execPath, [MARKER, 'complete-step', '8'], { ...markerEnv(SID, fakeHome) });
  assert.equal(r.status, 2, 'sin DoD sigue bloqueando');
  assert.doesNotMatch(r.stderr, /manualmente con set|a mano/, 'no manda a editar el estado a mano');
  assert.match(r.stderr, /dod_runtime_exempt_reason/, 'pide el motivo de la exención');
  assert.match(r.stderr, /mark-dod-runtime-checked '\{"verdict":"PASS","evidencePath":"exenta:/, 'y el comando exacto');
  // El comando que el mensaje indica, tal cual, destraba una story sin UI.
  const cmd = r.stderr.match(/mark-dod-runtime-checked '(\{"verdict":"PASS","evidencePath":"exenta:[^']*\})'/);
  assert.ok(cmd, 'el comando se puede copiar del mensaje');
  const ok = spawnSync(process.execPath, [MARKER, 'mark-dod-runtime-checked', cmd[1]], { ...markerEnv(SID, fakeHome) });
  assert.equal(ok.status, 0);
  const m = JSON.parse(fs.readFileSync(path.join(fakeHome, '.claude', '.tycon-pipeline', 'active', `${SID}.json`), 'utf8'));
  assert.equal(m.dodRuntimeChecked, true);
  assert.match(m.dodRuntime.evidencePath, /^exenta:/, 'la exención queda escrita como tal, no como una verificación');
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

// ── Código que entra DESPUÉS de la última ronda de revisores ──────────────────────────────────────
// Caso: una migración escrita cinco horas después de la última ronda entra al commit sin otra; si trae un error de
// sintaxis, frena el despliegue.
const postRev = require(path.join(SCRIPTS, 'lib', 'post-revision.js'));

test('post-revision: nombra el código stageado que se editó después de la última ronda, y nada más', () => {
  const repo = '/r/PluginHost';
  const r = postRev.archivosSinRevisar({
    iterations: { 1: { ts: '2026-09-10T20:27:00.000Z' }, 3: { ts: '2026-09-10T21:39:39.000Z' }, 2: { ts: '2026-09-10T21:14:37.000Z' } },
    events: [
      { path: `${repo}/custom-forms/Services/PluginManager.cs`, ts: '2026-09-10T21:05:00.000Z' },       // antes de la ronda 3
      { path: `${repo}/custom-forms/database/054_Cleanup.sql`, ts: '2026-09-11T02:07:31.000Z' },       // el caso real
      { path: `${repo}/custom-forms/Services/Retry.cs`, ts: '2026-09-10T21:00:00.000Z' },
      { path: `${repo}/custom-forms/Services/Retry.cs`, ts: '2026-09-10T22:51:00.000Z' },              // re-editado después
      { path: `${repo}/spec/stories/story-7.7.md`, ts: '2026-09-11T02:10:00.000Z' },                  // la story: no es código
      { path: `${repo}/custom-forms/Services/NoStageado.cs`, ts: '2026-09-11T02:00:00.000Z' },        // tocado pero fuera del commit
    ],
    staged: ['custom-forms/Services/PluginManager.cs', 'custom-forms/database/054_Cleanup.sql',
      'custom-forms/Services/Retry.cs', 'spec/stories/story-7.7.md'],
    repoRoot: repo,
  });
  assert.equal(r.iter, 3, 'compara contra la última ronda');
  assert.deepEqual(r.archivos, ['custom-forms/Services/Retry.cs', 'custom-forms/database/054_Cleanup.sql']);
  assert.match(postRev.mensaje(r), /054_Cleanup\.sql/);
  assert.match(postRev.mensaje(r), /smart-reloop --iter 4/);
  // Sin rondas registradas no hay con qué comparar: no es una corrida del pipeline.
  assert.equal(postRev.archivosSinRevisar({ iterations: {}, events: [], staged: ['a.cs'], repoRoot: repo }), null);
});

test('post-revision: END-TO-END — el hook de commit avisa, no frena, y lo mide', () => {
  const { execFileSync, spawnSync } = require('node:child_process');
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'postrev-'));
  const repo = path.join(fakeHome, 'repo');
  fs.mkdirSync(path.join(repo, 'database'), { recursive: true });
  const git = (...a) => execFileSync('git', a, { cwd: repo, stdio: 'pipe' });
  git('init', '-q', '.');
  git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init');
  const SID = 'sess-postrev';
  writeFakeMarker(fakeHome, SID, { repoPath: repo, storyPath: undefined, storyId: '7.7', iterations: { 1: { ts: '2026-09-10T21:39:39.000Z', filesSnapshot: [] } } });
  fs.writeFileSync(path.join(repo, 'database', '054_Cleanup.sql'), 'PRINT (SELECT 1);\n');
  execFileSync(process.execPath, [path.join(SCRIPTS, 'on-edit.js')], {
    input: JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'Write', session_id: SID,
      tool_input: { file_path: path.join(repo, 'database', '054_Cleanup.sql') } }),
    env: { ...process.env, ...fakeHomeEnv(fakeHome) }, encoding: 'utf8', stdio: 'pipe',
  });
  git('add', 'database/054_Cleanup.sql');
  // con las líneas de rastro de la corrida (T-518): sin ellas, el commit frena por eso
  const CT = require(path.join(SCRIPTS, 'lib', 'commit-trailers.js'));
  const { stateDir } = require(path.join(SCRIPTS, 'lib', 'state-dir.js'));
  const rastro = CT.trailerOptions(CT.expectedFor({ repo: CT.gitTop(repo), sessionId: SID, stateDir: stateDir(fakeHome), env: {} }).trailers);
  const res = spawnSync(process.execPath, [path.join(SCRIPTS, 'on-pre-commit.js')], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', session_id: SID, cwd: repo,
      tool_input: { command: `git commit -m "x" ${rastro}` } }),
    env: { ...process.env, ...fakeHomeEnv(fakeHome) }, cwd: repo, encoding: 'utf8',
  });
  assert.match(res.stderr || '', /tycon-post-revision/, 'el aviso sale por stderr');
  assert.match(res.stderr || '', /054_Cleanup\.sql/, 'y nombra el archivo que nadie revisó');
  assert.equal(res.status, 0, 'avisa, no frena');
  const e = gatesLines(fakeHome).find((g) => g.name === 'post-revision-commit');
  assert.ok(e, 'queda medido en gates.log');
  assert.equal(e.storyId, '7.7');
  assert.deepEqual(e.archivos, ['database/054_Cleanup.sql']);
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

test('marker.adversarial: sobrevive a set (misma story) + complete-step, y se RESETEA al cambiar de story', () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'mk-adv-life-'));
  const SID = 'adv-life';
  writeFakeMarker(fakeHome, SID, { deepReviewDone: true, checks: { build: 'green' } });
  execFileSync(process.execPath, [MARKER, 'mark-adversarial-launched', 'wf_1', '4'], markerEnv(SID, fakeHome));
  // set de la MISMA story (corrección de path) → preserva.
  const same = JSON.parse(execFileSync(process.execPath, [MARKER, 'set', JSON.stringify({ storyId: 'A', storyPath: '/abs/a.md' })], markerEnv(SID, fakeHome)));
  assert.equal(same.adversarial.runId, 'wf_1', 'set misma story preserva adversarial');
  execFileSync(process.execPath, [MARKER, 'complete-step', '6'], markerEnv(SID, fakeHome));
  const afterStep = JSON.parse(fs.readFileSync(path.join(fakeHome, '.claude', '.tycon-pipeline', 'active', `${SID}.json`), 'utf8'));
  assert.equal(afterStep.adversarial.runId, 'wf_1', 'complete-step preserva adversarial');
  // set de OTRA story sin clear (pipeline cancelado y se encadena la siguiente) → RESET del ciclo
  // de vida (sin esto, la story B hereda deepReviewDone=true → su 5b se saltea ENTERO en silencio,
  // checks.build=green heredado → gates mintiendo).
  const other = JSON.parse(execFileSync(process.execPath, [MARKER, 'set', JSON.stringify({ storyId: 'B', storyPath: 'specs/b.md' }), '--replace'], markerEnv(SID, fakeHome)));
  assert.equal(other.adversarial, undefined, 'story nueva NO hereda adversarial');
  assert.equal(other.deepReviewDone, undefined, 'story nueva NO hereda deepReviewDone (su 5b debe correr)');
  assert.equal(other.checks, undefined, 'story nueva NO hereda checks verdes');
  assert.deepEqual(other.stepsCompleted, [], 'story nueva arranca sin steps completados');
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

test('marker: el storyPath RELATIVO del marker se resuelve contra repoPath (no contra el cwd) — T15 RuntimeWaiver_Windows_SinVentana @story-8.115 @ac-13', () => {
  // 🔴 `pipeline.js start` guarda `storyPath` RELATIVO al repo. Tres sitios lo resuelven contra el repo en vez de
  // hacer `fs.existsSync(marker.storyPath)` crudo, que falla salvo que el proceso corra parado justo en la raíz
  // del repo: el gate de `complete-step 8`, el check de la guía de QA, y el fallback de `runtime-waiver` — que
  // además culparía al marker ("el marker no lo tiene") cuando el marker SÍ lo tiene, solo que relativo.
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'mk-relpath-'));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'mk-relrepo-'));
  fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'specs', 'story.md'), '---\nstory: "9.9"\nstatus: review\n---\n# x\n');
  const activeDir = path.join(fakeHome, '.claude', '.tycon-pipeline', 'active');
  fs.mkdirSync(activeDir, { recursive: true });
  const SID = 'relpath-smoke';
  fs.writeFileSync(path.join(activeDir, `${SID}.json`), JSON.stringify({
    storyId: '9.9', storyPath: 'specs/story.md', repoPath: repo, sessionId: SID,
    lastTouch: new Date().toISOString(), stepsCompleted: [], stepsPending: [8],
  }));

  // `runtime-waiver --terminal` sin la story, corriendo desde un cwd que NO es el repo (el caso habitual).
  // Tiene que pasar el chequeo de existencia y morir recién en el candado de TTY — o sea que
  // ENCONTRÓ la story. Si no, muere antes, en "no encuentro la story".
  // En Windows, sin la marca de la ventana, el comando abriría una ventana de consola real y la esperaría 5 minutos: con
  // la marca y la entrada redirigida toma el camino de Windows sin terminal y muere en su candado.
  const enWindows = process.platform === 'win32';
  let salida = '';
  try {
    require('child_process').execFileSync(
      process.execPath, [path.join(SCRIPTS, 'marker.js'), 'runtime-waiver', '--terminal'],
      { env: { ...process.env, ...fakeHomeEnv(fakeHome), CLAUDE_CODE_SESSION_ID: SID, ...(enWindows ? { TYCON_WAIVER_IN_WINDOW: '1' } : {}) },
        cwd: os.tmpdir(), encoding: 'utf8', stdio: 'pipe', timeout: 60000 }
    );
  } catch (e) {
    salida = `${e.stdout || ''}${e.stderr || ''}`;
  }
  assert.ok(!/no encuentro la story/.test(salida), `resolvió el path relativo contra repoPath — salida:\n${salida}`);
  assert.match(salida, enWindows ? /BLOQUEADO — en Windows firma sólo la ventana NUEVA/ : /BLOQUEADO — acá no hay una terminal/,
    'llegó hasta el candado TTY (que es donde debe morir sin terminal)');

  // Y el mensaje de error, cuando de verdad no hay story, NO manda a un flag inexistente.
  fs.writeFileSync(path.join(activeDir, `${SID}.json`), JSON.stringify({
    storyId: '9.9', storyPath: 'specs/no-existe.md', repoPath: repo, sessionId: SID,
    lastTouch: new Date().toISOString(), stepsCompleted: [], stepsPending: [8],
  }));
  let err = '';
  try {
    require('child_process').execFileSync(
      process.execPath, [path.join(SCRIPTS, 'marker.js'), 'runtime-waiver'],
      { env: { ...process.env, ...fakeHomeEnv(fakeHome), CLAUDE_CODE_SESSION_ID: SID, ...(enWindows ? { TYCON_WAIVER_IN_WINDOW: '1' } : {}) },
        cwd: os.tmpdir(), encoding: 'utf8', stdio: 'pipe', timeout: 60000 }
    );
  } catch (e) {
    err = `${e.stdout || ''}${e.stderr || ''}`;
  }
  // Lo que se prohíbe es PRESCRIBIR el flag (`--story <algo>`), no mencionarlo: el mensaje
  // dice "no hay flag `--story`" a propósito, para desarmar la expectativa del que ya se lo cree.
  // (Un guard que busca un LITERAL también encuentra el texto que habla de ese literal.)
  assert.ok(!/--story\s+[<`'"]/.test(err), 'el mensaje NO prescribe un flag `--story` que no existe');
  assert.match(err, /no hay flag/, 'y desarma explícitamente esa expectativa');
  assert.match(err, /POSICIONAL/, 'dice que el argumento es posicional');
  assert.match(err, /specs\/no-existe\.md/, 'y muestra QUÉ recibió, en vez de culpar al marker');

  fs.rmSync(fakeHome, { recursive: true, force: true });
  fs.rmSync(repo, { recursive: true, force: true });
});

// ── Freno ATDD (tests antes que código) ─────────────────────────────────────────────────────────────────────
// Sin gate mecánico el ATDD sería la regla que se saltea: detectarlo dependería de un humano leyendo el
// transcript. Estos tests son la red del gate — y sí, se escribieron ANTES de dar el gate por bueno, que es
// exactamente lo que el gate exige.
const atdd = require(path.join(SCRIPTS, 'lib', 'atdd-order.js'));

test('atdd: clasificación de paths test vs implementación', () => {
  for (const p of [
    'mcp/tests/unit/cableado.test.js', 'src/__tests__/foo.ts', 'a/foo.spec.tsx',
    'Proyecto.Tests/FooTests.cs', 'pkg/foo_test.go', 'app/test_foo.py', 'x/spec/bar.js',
  ]) {
    assert.ok(atdd.isTestPath(p), `${p} es test`);
    assert.ok(!atdd.isImplPath(p), `${p} NO cuenta como implementación`);
  }
  for (const p of ['mcp/src/generation/ir.ts', 'src/App.tsx', 'Features/Svc.cs', 'lib/x.mjs']) {
    assert.ok(atdd.isImplPath(p), `${p} es implementación`);
    assert.ok(!atdd.isTestPath(p), `${p} NO es test`);
  }
  // Docs, specs y datos NO son implementación — una story de doctrina no puede quedar bloqueada.
  for (const p of ['specs/story.md', 'catalog/x.yaml', 'database/001.sql', 'fixtures/golden.json']) {
    assert.ok(!atdd.isImplPath(p), `${p} no gatea`);
  }
  // Windows: los eventos llegan con backslash.
  assert.ok(atdd.isTestPath('mcp\\tests\\unit\\foo.test.js'), 'path de Windows');
});

test('atdd: BLOQUEA cuando el código va primero (el caso de la Story 3.21)', () => {
  const r = atdd.computeAtddOrder([
    { path: '/r/mcp/src/generation/ir.ts', ts: '2026-07-27T18:00:00.000Z' },
    { path: '/r/mcp/tests/unit/cableado.test.js', ts: '2026-07-27T19:00:00.000Z' },
  ]);
  assert.equal(r.verdict, 'blocked');
  assert.match(r.reason, /CÓDIGO/);
  // El mensaje tiene que decir QUÉ pasó, POR QUÉ frena y CÓMO seguir — incluido el escape explícito.
  const msg = atdd.atddBlockMessage(r);
  assert.match(msg, /ir\.ts/);
  assert.match(msg, /cableado\.test\.js/);
  assert.match(msg, /--no-atdd/, 'ofrece el escape consciente');
  assert.match(msg, /bypass\.log/, 'y dice que queda registrado');
});

test('atdd: verde cuando el test va primero', () => {
  const r = atdd.computeAtddOrder([
    { path: '/r/mcp/tests/unit/cableado.test.js', ts: '2026-07-27T18:00:00.000Z' },
    { path: '/r/mcp/src/generation/ir.ts', ts: '2026-07-27T19:00:00.000Z' },
  ]);
  assert.equal(r.verdict, 'green');
});

test('atdd: empate de timestamp desempata por orden de registro (el orden real del hook)', () => {
  const ts = '2026-07-27T18:00:00.000Z';
  assert.equal(atdd.computeAtddOrder([
    { path: '/r/tests/a.test.js', ts }, { path: '/r/src/a.ts', ts },
  ]).verdict, 'green');
  assert.equal(atdd.computeAtddOrder([
    { path: '/r/src/a.ts', ts }, { path: '/r/tests/a.test.js', ts },
  ]).verdict, 'blocked');
});

test('atdd: NO bloquea los casos que serían falsos positivos', () => {
  // Refactor con red preexistente: toca código y ningún test. Es legítimo — avisa, no bloquea.
  // Un gate con falsos positivos se termina desactivando.
  assert.equal(atdd.computeAtddOrder([{ path: '/r/src/a.ts', ts: '2026-07-27T18:00:00.000Z' }]).verdict, 'warn-no-tests');

  // 🔴 Los archivos de FUERA del repo de la story no cuentan como implementación.
  // Ejemplo: la Task 1 es una SALVAGUARDA —verificar que las anclas que la story cita sigan existiendo— y su
  // sonda de diagnóstico es un `.mjs` en el scratchpad de la sesión, fuera del repo. Contarla como "primer
  // archivo de código" bloquearía una corrida cuyo orden real, dentro del repo, es correcto. Es la MISMA clase
  // de falso positivo que las stories `.md` bajo `specs/`.
  // Toda story que arranque con una salvaguarda o una medición va a escribir un script de
  // diagnóstico antes que cualquier test — y eso NO es implementar primero.
  {
    const fuera = '/private/tmp/claude-501/xyz/scratchpad/sonda-anclas.mjs';
    const evs = [
      { path: fuera, ts: '2026-08-04T19:40:00.000Z' },
      { path: '/r/tests/a.test.js', ts: '2026-08-04T21:15:00.000Z' },
      { path: '/r/src/a.ts', ts: '2026-08-04T21:20:00.000Z' },
    ];
    assert.equal(atdd.computeAtddOrder(evs).verdict, 'blocked', 'sin repoPath: el comportamiento de siempre (compat)');
    const conRepo = atdd.computeAtddOrder(evs, '/r');
    assert.equal(conRepo.verdict, 'green', 'con repoPath: la sonda de afuera no cuenta, el orden real es correcto');
    assert.equal(conRepo.firstImpl, '/r/src/a.ts', 'y el primer código es el de ADENTRO');
    // Y no se vuelve un colador: si el código de adentro va primero, sigue bloqueando.
    assert.equal(atdd.computeAtddOrder([
      { path: fuera, ts: '2026-08-04T19:40:00.000Z' },
      { path: '/r/src/a.ts', ts: '2026-08-04T21:00:00.000Z' },
      { path: '/r/tests/a.test.js', ts: '2026-08-04T21:15:00.000Z' },
    ], '/r').verdict, 'blocked', 'el filtro no afloja el gate: adentro, código antes que test sigue bloqueando');
  }
  // Story de doctrina/specs: cero código → nada que gatear.
  assert.equal(atdd.computeAtddOrder([
    { path: '/r/skill/generation.md', ts: '2026-07-27T18:00:00.000Z' },
    { path: '/r/specs/story.md', ts: '2026-07-27T18:30:00.000Z' },
  ]).verdict, 'green');
  // Sin evidencia no se puede AFIRMAR una violación — pero tampoco se calla.
  assert.equal(atdd.computeAtddOrder([]).verdict, 'warn-unknown');
  assert.equal(atdd.computeAtddOrder(undefined).verdict, 'warn-unknown');
  // Eventos corruptos se ignoran sin romper.
  assert.equal(atdd.computeAtddOrder([{ path: 42 }, null, { ts: 'x' }]).verdict, 'warn-unknown');
});


test('@story-7.26 atdd: en una story de dos repos cuenta el repo hermano declarado (antes: «ningún fileEvent cae dentro»)', () => {
  // La story puede vivir en el backend y el código en el frontend: con una sola raíz, toda edición del hermano
  //    queda afuera y el portón no gatea nada.
  const ts = (m) => `2026-10-15T12:${String(m).padStart(2, '0')}:00.000Z`;
  const raices = ['/back', '/front'];
  const primeroElCodigo = [{ path: '/front/src/pantalla.tsx', ts: ts(1) }, { path: '/front/src/pantalla.test.tsx', ts: ts(2) }];
  assert.equal(atdd.computeAtddOrder(primeroElCodigo, '/back').verdict, 'warn-unknown', 'con una sola raíz, el hermano no cuenta');
  assert.equal(atdd.computeAtddOrder(primeroElCodigo, raices).verdict, 'blocked', 'con el hermano, el código antes que el test frena');
  const primeroElTest = [{ path: '/front/src/pantalla.test.tsx', ts: ts(1) }, { path: '/front/src/pantalla.tsx', ts: ts(2) }];
  assert.equal(atdd.computeAtddOrder(primeroElTest, raices).verdict, 'green');
  const conSonda = [{ path: '/tmp/sonda.mjs', ts: ts(0) }, ...primeroElTest];
  assert.equal(atdd.computeAtddOrder(conSonda, raices).verdict, 'green', 'lo de fuera de las dos raíces sigue sin contar');
});
test('atdd: el gate corre de verdad en `complete-step 4` y el bypass queda logueado', () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'atdd-home-'));
  const SID = 'sess-atdd-1';
  const stateDir = path.join(fakeHome, '.claude', '.tycon-pipeline');
  fs.mkdirSync(path.join(stateDir, 'active'), { recursive: true });
  const markerPath = path.join(stateDir, 'active', `${SID}.json`);
  const escribirMarker = () => fs.writeFileSync(markerPath, JSON.stringify({
    storyId: '9.9', storyPath: 'specs/x.md', stepsPending: [4], stepsCompleted: [], lastTouch: new Date().toISOString(),
    fileEvents: [
      { path: '/r/src/a.ts', ts: '2026-07-27T18:00:00.000Z' },
      { path: '/r/tests/a.test.js', ts: '2026-07-27T19:00:00.000Z' },
    ],
  }), 'utf8');
  const correr = (extra) => {
    const args = [path.join(SCRIPTS, 'marker.js'), 'complete-step', '4', ...extra];
    try {
      const out = require('child_process').execFileSync(process.execPath, args, {
        env: { ...process.env, ...fakeHomeEnv(fakeHome), CLAUDE_CODE_SESSION_ID: SID },
        cwd: os.tmpdir(), encoding: 'utf8', stdio: 'pipe',
      });
      return { code: 0, out };
    } catch (e) {
      return { code: e.status, out: `${e.stdout || ''}${e.stderr || ''}` };
    }
  };

  escribirMarker();
  const bloqueado = correr([]);
  assert.notEqual(bloqueado.code, 0, 'sin el flag, BLOQUEA de verdad (exit != 0)');
  assert.match(bloqueado.out, /BLOQUEADO/);
  assert.match(bloqueado.out, /a\.ts/);

  escribirMarker();
  // el escape sin la firma del dueño no saltea: frena igual y dice cómo pedirla (el camino con firma, en la T4 de 8.283)
  const conFlag = correr(['--no-atdd']);
  assert.notEqual(conFlag.code, 0, 'con --no-atdd y sin firma sigue frenando');
  assert.match(conFlag.out, /sign-atdd-skip/, 'y dice cómo pedir la firma');
  const gatesLog = fs.readFileSync(path.join(stateDir, 'gates.log'), 'utf8');
  assert.match(gatesLog, /"name":"atdd"/, 'el veredicto queda medido en gates.log');

  fs.rmSync(fakeHome, { recursive: true, force: true });
});


const commitGate = require(path.join(SCRIPTS, 'lib', 'atdd-commit-gate.js'));

test('atdd-commit-gate: bloquea sólo la inversión inequívoca, y sólo si el repo lo pidió', () => {
  // 🔴 Los veredictos se DERIVAN de computeAtddOrder, no se fabrican a mano. Inventar `{blocking:true, firstCode}` —
  // una forma que la función real nunca devuelve (usa `{verdict:'blocked', firstImpl}`)— pasaría en verde
  // mientras el gate está mudo.
  // Es exactamente el defecto que el test-primero previene: con el test escrito antes, el contrato
  // hay que ir a leerlo.
  const ev = (p, ts) => ({ path: p, ts: new Date(ts).toISOString() });
  const inverted = atdd.computeAtddOrder([ev('/r/a.ts', 1000), ev('/r/a.test.ts', 2000)]);
  const clean = atdd.computeAtddOrder([ev('/r/a.test.ts', 1000), ev('/r/a.ts', 2000)]);
  const noTests = atdd.computeAtddOrder([ev('/r/a.ts', 1000)]);
  assert.equal(inverted.verdict, 'blocked');
  assert.equal(clean.verdict, 'green');
  assert.equal(noTests.verdict, 'warn-no-tests');

  assert.equal(commitGate.computeCommitGate({ verdict: inverted, mode: 'warn' }).action, 'warn',
    'default = avisa (un gate que bloquea de más se termina apagando)');
  assert.equal(commitGate.computeCommitGate({ verdict: inverted, mode: 'block' }).action, 'block',
    'el repo puede subir la vara a bloqueo');
  assert.equal(commitGate.computeCommitGate({ verdict: clean, mode: 'block' }).action, 'pass',
    'orden correcto pasa siempre');
  assert.equal(commitGate.computeCommitGate({ verdict: noTests, mode: 'block' }).action, 'pass',
    'código sin tests NO bloquea: un refactor con red preexistente es legítimo');
  assert.equal(commitGate.computeCommitGate({ verdict: inverted, mode: 'off' }).action, 'pass',
    'opt-out total');
  assert.match(commitGate.computeCommitGate({ verdict: inverted, mode: 'warn' }).message, /a\.test\.ts/,
    'el mensaje nombra los dos archivos, para poder actuar');
  assert.match(commitGate.computeCommitGate({ verdict: inverted, mode: 'warn' }).message, /a\.ts/);
});

test('atdd-commit-gate: registra eventos de edición aunque NO haya marker de pipeline', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ev-'));
  commitGate.recordFileEvent(dir, 'sess-1', '/repo/src/a.ts', 1000);
  commitGate.recordFileEvent(dir, 'sess-1', '/repo/src/a.test.ts', 2000);
  commitGate.recordFileEvent(dir, 'sess-2', '/repo/src/otro.ts', 1500);
  // El `ts` se normaliza a ISO: computeAtddOrder descarta los que no sean string.
  assert.equal(typeof commitGate.readFileEvents(dir, 'sess-1')[0].ts, 'string');

  const eventos = commitGate.readFileEvents(dir, 'sess-1');
  assert.equal(eventos.length, 2, 'sólo los de su sesión');
  assert.equal(eventos[0].path, '/repo/src/a.ts');
  assert.ok(eventos[0].ts < eventos[1].ts, 'conserva el orden con timestamp');

  fs.rmSync(dir, { recursive: true, force: true });
});

test('atdd-commit-gate: al commitear se limpian SOLO los eventos de ese repo', () => {
  // Una sesión toca varios repos (hoy: BackEnd, FrontEnd y el propio harness). Si al commitear en
  // uno se borraran todos, el commit siguiente en OTRO repo quedaría sin gate.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ev2-'));
  commitGate.recordFileEvent(dir, 's', '/repos/back/src/a.ts', 1);
  commitGate.recordFileEvent(dir, 's', '/repos/front/src/b.ts', 2);
  commitGate.recordFileEvent(dir, 's', '/repos/back/src/a.test.ts', 3);

  commitGate.pruneFileEvents(dir, 's', '/repos/back');

  const quedan = commitGate.readFileEvents(dir, 's');
  assert.equal(quedan.length, 1, 'sobrevive lo del otro repo');
  assert.equal(quedan[0].path, '/repos/front/src/b.ts');

  fs.rmSync(dir, { recursive: true, force: true });
});

test('atdd-commit-gate: el veredicto se computa SOLO sobre los archivos del repo que se commitea', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ev3-'));
  commitGate.recordFileEvent(dir, 's', '/repos/otro/src/x.ts', 1);       // ruido de otro repo
  commitGate.recordFileEvent(dir, 's', '/repos/back/src/a.test.ts', 2);  // test primero ✅
  commitGate.recordFileEvent(dir, 's', '/repos/back/src/a.ts', 3);

  const eventos = commitGate.eventsForRepo(dir, 's', '/repos/back');
  assert.equal(eventos.length, 2);
  const veredicto = atdd.computeAtddOrder(eventos);
  assert.ok(!veredicto.blocking, 'dentro del repo el orden fue correcto');

  fs.rmSync(dir, { recursive: true, force: true });
});

test('atdd-commit-gate: END-TO-END — editar código y DESPUÉS el test avisa al commitear', () => {
  // Ejercita los binarios de verdad (on-edit.js + on-pre-commit.js), no las funciones sueltas:
  // el hueco que cubre no es una función mal escrita sino un cableado que no existe.
  const { execFileSync } = require('node:child_process');
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'atddE2E-'));
  const repo = path.join(fakeHome, 'repo');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  const SID = 'sess-e2e';

  const edit = (file) => execFileSync(process.execPath, [path.join(SCRIPTS, 'on-edit.js')], {
    input: JSON.stringify({
      hook_event_name: 'PostToolUse', tool_name: 'Edit', session_id: SID,
      tool_input: { file_path: path.join(repo, file) },
    }),
    env: { ...process.env, ...fakeHomeEnv(fakeHome) }, encoding: 'utf8', stdio: 'pipe',
  });

  edit('src/a.ts');        // ← código primero
  edit('src/a.test.ts');   // ← test después: la inversión

  // spawnSync y no execFileSync: en modo `warn` el hook sale con 0, y execFileSync sólo devuelve
  // stderr cuando TIRA. Con execFileSync el assert del mensaje pasaba en verde sin haberlo visto.
  const { spawnSync } = require('node:child_process');
  const res = spawnSync(process.execPath, [path.join(SCRIPTS, 'on-pre-commit.js')], {
    input: JSON.stringify({
      hook_event_name: 'PreToolUse', tool_name: 'Bash', session_id: SID, cwd: repo,
      tool_input: { command: 'git commit -m "x"' },
    }),
    env: { ...process.env, ...fakeHomeEnv(fakeHome) }, cwd: repo, encoding: 'utf8',
  });
  assert.match(res.stderr || '', /ATDD/, 'el aviso sale por stderr, que es lo que ve el agente');
  assert.match(res.stderr || '', /a\.test\.ts/, 'y nombra el test que llegó tarde');
  assert.equal(res.status, 0, 'en modo warn NO bloquea el commit');

  const gatesLog = fs.readFileSync(path.join(fakeHome, '.claude', '.tycon-pipeline', 'gates.log'), 'utf8');
  assert.match(gatesLog, /"name":"atdd-commit"/, 'el veredicto queda medido');
  assert.match(gatesLog, /"action":"warn"/, 'default = avisa');
  assert.match(gatesLog, /a\.test\.ts/, 'nombra el test que llegó tarde');
  // El namespace por repo lo llevan TODOS los escritores del
  // log, no sólo marker.js — el capturer agrupa por `repoPath` y una entry sin él se mezcla entre repos.
  const atddEntry = gatesLog.split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((e) => e.name === 'atdd-commit');
  assert.ok(atddEntry && atddEntry.repoPath, 'la entry atdd-commit lleva repoPath');
  assert.equal(fs.realpathSync.native(atddEntry.repoPath), fs.realpathSync.native(repo));

  fs.rmSync(fakeHome, { recursive: true, force: true });
});

// ── Guía de QA: el commit avisa si la story cambió y la guía no ──────────────────────────────
// Salirse del pipeline apaga una garantía EN SILENCIO: pasa con el gate de ATDD, con el aviso de "story sin
// pipeline" y con la guía de QA — que la genera un paso del pipeline (`qa-guide.js`, regla DODRT-C7).
// Trabajando a mano se escribiría una a mano, con otro formato y sin derivar de los ACs. El commit AVISA,
// no la genera solo: generarla solo volvería a esconder que te saliste del pipeline.

test('qa-guide gate: avisa cuando falta la guía o quedó vieja, y calla cuando está al día', () => {
  const g = commitGate.computeQaGuideStatus;

  assert.equal(g({ hasAcs: true, guideExists: false, guideOlderThanStory: false }), 'missing');
  assert.equal(g({ hasAcs: true, guideExists: true, guideOlderThanStory: true }), 'stale');
  assert.equal(g({ hasAcs: true, guideExists: true, guideOlderThanStory: false }), 'ok');
  // Una story sin criterios de aceptación no tiene nada que guiar (specs, docs, config).
  assert.equal(g({ hasAcs: false, guideExists: false, guideOlderThanStory: false }), 'ok');
});

// ── La guía sólo se exige si hay algo que una PERSONA pueda operar ───────────────────────────────
// Ejemplo: un paquete cuyo único cliente es un agente, sin una sola pantalla. Una guía que hable de "usuarios" y
// "roles" inexistentes, mientras lo que de verdad verifica los criterios es un smoke contra el binario publicado,
// no sirve de nada. Un aviso que pide algo sin sentido se aprende a ignorar, y se lleva puestos a los que sí
// importan.

test('qa-guide gate: sin superficie operable a mano NO se pide la guía; con superficie sí', () => {
  const g = commitGate.computeQaGuideStatus;
  const base = { hasAcs: true, guideExists: false, guideOlderThanStory: false };

  assert.equal(g({ ...base, handOperable: false }), 'ok', 'librería sin pantalla ni endpoints → sin aviso');
  assert.equal(g({ ...base, handOperable: true }), 'missing', 'con superficie operable el aviso sigue igual que antes');
  // Aditivo: omitir el campo preserva EXACTO el comportamiento anterior.
  assert.equal(g(base), 'missing', 'sin declarar handOperable, el default es pedirla (no se afloja nada)');
});

test('qa-guide gate: el repo puede apagarla o forzarla desde .tycon/advisors.yaml', () => {
  const g = commitGate.computeQaGuideStatus;
  const base = { hasAcs: true, guideExists: false, guideOlderThanStory: false, handOperable: true };

  assert.equal(g({ ...base, mode: 'off' }), 'ok', "'off' apaga el aviso aunque haya superficie");
  assert.equal(g({ ...base, handOperable: false, mode: 'always' }), 'missing', "'always' la exige aunque no haya superficie");
  assert.equal(g({ ...base, mode: 'auto' }), 'missing', "'auto' se comporta como el default");

  const m = commitGate.qaGuideMode;
  assert.equal(m('qa_guide: off\n'), 'off');
  assert.equal(m('e2e:\n  gate: x\nqa_guide: always\n'), 'always');
  assert.equal(m('# qa_guide: off\ne2e:\n  gate: x\n'), 'auto', 'un comentario NO cuenta como declaración');
  assert.equal(m(undefined), 'auto', 'sin archivo → auto');
  assert.equal(m('qa_guide: cualquierada\n'), 'auto', 'valor inválido → auto, no rompe el commit');

  // 🔴 ANIDADO NO APAGA. Un regex que ignorara la indentación (`^\s*qa_guide`) haría que la llave puesta por error
  // dentro de otro bloque apague igual que la puesta a propósito al tope, así que un typo sería indistinguible
  // de una decisión — y el efecto (se cae el aviso de guía + un tercio del aviso de evidencia) es
  // silencioso.
  assert.equal(m('e2e:\n  gate: x.sh\n  qa_guide: off\n'), 'auto',
    'anidada dentro de e2e: NO apaga — en YAML no es una llave del documento');
  assert.equal(m('e2e:\n  forms:\n    - dir: a\n      qa_guide: off\n'), 'auto',
    'anidada en un item de lista tampoco');
  assert.equal(m('e2e:\n  gate: x.sh\n  qa_guide: always\n'), 'auto',
    'y tampoco FUERZA la guía desde adentro de otro bloque');
  // No-regresión del uso legítimo: al tope sigue valiendo, esté donde esté en el archivo.
  assert.equal(m('e2e:\n  gate: x.sh\nqa_guide: off\n'), 'off',
    'al primer nivel, después de otro bloque, sigue apagando');
  assert.equal(m('qa_guide: off  # nada operable a mano en este repo\n'), 'off',
    'con comentario inline sigue funcionando');
});

test('qa-guide gate: detecta superficie operable por UI, por HTTP, y se calla sólo si no hay ninguna', () => {
  const h = commitGate.storyIsHandOperable;
  const story = (fm, body = 'texto') => `---\n${fm}\n---\n\n${body}\n`;

  assert.equal(h(story('files_to_modify:\n  - "src/components/Tabla.tsx"')), true, 'UI por extensión');
  assert.equal(h(story('files_to_modify:\n  - "CeiboFrontEnd/x.ts"')), true, 'UI por ruta conocida');
  assert.equal(h(story('files_to_modify:\n  - "x.md"', 'Escenario E2E-1: el usuario abre...')), true, 'E2E declarado en el cuerpo');
  assert.equal(h(story('files_to_modify:\n  - "src/Features/Pedidos/Api/Endpoints.cs"')), true, 'backend con endpoints');
  assert.equal(h(story('files_to_modify:\n  - "src/lib/x.ts"', 'Se prueba con `curl http://localhost:5001/api/x`')), true, 'HTTP en el cuerpo');

  // Un MCP: serialización, catálogo YAML y doctrina en markdown.
  assert.equal(
    h(story('files_to_modify:\n  - "mcp/src/generation/serialize.ts"\n  - "mcp/catalog/curated/email.yaml"',
            'El generador emite el email como sendTask.')),
    false,
    'librería sin pantalla ni superficie HTTP → NO es operable a mano',
  );
  // Fail-safe: ante texto vacío o basura, pedirla igual (nunca callarse por no saber).
  assert.equal(h(''), true, 'sin texto → default ruidoso');
  assert.equal(h(null), true, 'entrada inválida → default ruidoso');
});

test('qa-guide gate: el mensaje trae el comando exacto para generarla', () => {
  const msg = commitGate.qaGuideMessage('missing', {
    storyPath: '/r/specs/e/stories/S1.md',
    guidePath: '/r/specs/e/qa/S1-guia-qa.html',
  });
  assert.match(msg, /qa-guide\.js" --story/, 'dice CÓMO generarla, no sólo que falta');
  assert.match(msg, /S1\.md/);
  assert.equal(commitGate.qaGuideMessage('ok', {}), '', 'sin hallazgo, sin ruido');
});

test('qa-guide gate: deriva el path de la guía igual que qa-guide.js (hermano qa/ de stories/) — T6 QaGuide_LetraDeUnidad @story-8.115 @ac-5', () => {
  assert.equal(
    commitGate.qaGuidePathFor('/r/specs/route-filters/stories/S1-lookup.md'),
    // `resolve`, no `join`: en Windows la guía lleva la letra de la unidad actual, como la deriva qaGuidePathFor
    path.resolve('/r/specs/route-filters/qa', 'S1-lookup-guia-qa.html'),
  );
});

// ── Gate de evidencia de story ────────────────────────────────────────────────────────────────
// Trabajando a mano se pueden pasar TRES cosas distintas sobre la misma story: no generar el archivo de pasos de
// tester, saltear un AC sin verificar, y dejar sin registrar la verificación en navegador. Sin el gate, las tres
// las caza una persona leyendo la guía, no el harness.
// Mismo criterio que los otros gates: AVISA por default, bloquea sólo si el repo lo pide.

const evGate = require(path.join(SCRIPTS, 'lib', 'story-evidence-gate.js'));

test('story-evidence: detecta ACs sin verificar, pasos faltantes y UI sin navegador', () => {
  const todoBien = evGate.computeStoryEvidenceGate({
    pendientes: [], acsSinPasos: [], isUi: true, hasBrowserEvidence: true, mode: 'warn',
  });
  assert.equal(todoBien.action, 'pass');
  assert.deepEqual(todoBien.hallazgos, []);

  const salteados = evGate.computeStoryEvidenceGate({
    pendientes: [4], acsSinPasos: [], isUi: false, hasBrowserEvidence: false, mode: 'warn',
  });
  assert.equal(salteados.action, 'warn');
  assert.match(salteados.hallazgos.join(' '), /AC 4/, 'nombra el AC salteado');

  const sinPasos = evGate.computeStoryEvidenceGate({
    pendientes: [], acsSinPasos: [1, 2], isUi: false, hasBrowserEvidence: false, mode: 'warn',
  });
  assert.match(sinPasos.hallazgos.join(' '), /pasos de tester/i);
  assert.match(sinPasos.hallazgos.join(' '), /1, 2/);

  const uiSinNavegador = evGate.computeStoryEvidenceGate({
    pendientes: [], acsSinPasos: [], isUi: true, hasBrowserEvidence: false, mode: 'warn',
  });
  assert.match(uiSinNavegador.hallazgos.join(' '), /navegador/i);

  // Una story que NO es de interfaz no necesita evidencia de navegador.
  const backend = evGate.computeStoryEvidenceGate({
    pendientes: [], acsSinPasos: [], isUi: false, hasBrowserEvidence: false, mode: 'warn',
  });
  assert.equal(backend.action, 'pass');
});

test('story-evidence: el repo puede subir la vara a bloqueo, y apagarlo del todo', () => {
  const args = { pendientes: [4], acsSinPasos: [], isUi: false, hasBrowserEvidence: false };
  assert.equal(evGate.computeStoryEvidenceGate({ ...args, mode: 'block' }).action, 'block');
  assert.equal(evGate.computeStoryEvidenceGate({ ...args, mode: 'off' }).action, 'pass');
});

test('story-evidence: sabe qué ACs se quedaron sin pasos de tester', () => {
  const pasos = ['## AC 1', 'Hacé esto.', '- Abrí la pantalla.', '  → Se ve la lista.'].join('\n');
  assert.deepEqual(evGate.acsSinPasos([1, 2, 3], pasos), [2, 3]);
  assert.deepEqual(evGate.acsSinPasos([1], pasos), []);
  assert.deepEqual(evGate.acsSinPasos([1, 2], null), [1, 2], 'sin archivo, faltan todos');
});

// 🔴 La escotilla del repo para la guía de QA (`qa_guide: off`, y el `auto` que mira si hay algo operable a mano)
// la respetan los DOS controles: el que genera la guía y el que pide los pasos de tester. Si sólo la respetara
// uno, `storyIsHandOperable` daría `false` para una story de un producto sin pantalla, el generador de la guía
// se callaría bien... y el control de pasos la acusaría igual.
//
// Es exactamente el modo de falla que la calibración de esta familia existe para evitar: un aviso
// que pide algo sin sentido se aprende a ignorar, y se lleva puestos a los que sí importan. Peor
// todavía cuando la escotilla documentada parece existir y sólo funciona a medias — el dev la
// declara, el aviso sigue saliendo, y la conclusión que saca es que el arnés no se puede callar.
// ── La foto del estado auditado se toma sola ─────────────────────────────────────────────────────
// 🔴 La foto (`snapshot-iter N`) no puede depender de que el orquestador se acuerde de tomarla en el único
// momento correcto — ronda de advisors terminada, ANTES del primer fix. Si se olvida, el síntoma es un delta
// vacío en el re-loop y la recuperación a mano es `--force-full-reloop`, o sea el set completo de advisors
// donde el delta real eran dos archivos. El dato para no depender de la memoria ya existe y la foto lo cruza
// sola.
const ronda = require(path.join(SCRIPTS, 'lib', 'advisor-round.js'));

const L = (o) => JSON.stringify(o);

test('advisor-round: la ronda se declara completa sólo cuando corrieron TODOS los esperados', () => {
  const start = L({ event: 'step5-start', expected: ['a', 'b', 'c'], iter: 1 });

  const aMedias = ronda.rondaCompleta([start, L({ advisor: 'a' }), L({ advisor: 'b' })]);
  assert.equal(aMedias.completa, false, 'falta uno → la foto NO se toma todavía');
  assert.deepEqual(aMedias.faltan, ['c']);
  assert.equal(aMedias.iter, 1);

  const entera = ronda.rondaCompleta([start, L({ advisor: 'a' }), L({ advisor: 'b' }), L({ advisor: 'c' })]);
  assert.equal(entera.completa, true);
  assert.deepEqual(entera.faltan, []);
  assert.equal(entera.iter, 1);

  // Repetir un advisor no completa la ronda: se cuenta por advisor distinto, no por spawn.
  const repetido = ronda.rondaCompleta([start, L({ advisor: 'a' }), L({ advisor: 'a' }), L({ advisor: 'a' })]);
  assert.equal(repetido.completa, false, 'tres spawns del MISMO advisor no son tres advisors');
  assert.deepEqual(repetido.faltan, ['b', 'c']);
});

test('advisor-round: manda el ÚLTIMO step5-start — una ronda vieja no completa la nueva', () => {
  const lineas = [
    L({ event: 'step5-start', expected: ['a', 'b'], iter: 1 }),
    L({ advisor: 'a' }), L({ advisor: 'b' }),
    L({ event: 'step5-start', expected: ['a', 'b'], iter: 2 }), // re-loop: arranca de cero
    L({ advisor: 'a' }),
  ];
  const r = ronda.rondaCompleta(lineas);
  assert.equal(r.completa, false, 'los spawns de la iteración anterior NO cuentan para ésta');
  assert.equal(r.iter, 2, 'y la iteración es la del último arranque');
  assert.deepEqual(r.faltan, ['b']);
});

// 🔴 EL TEST QUE MÁS VALE DE ESTE BLOQUE. Sin él, el arreglo REINTRODUCE el bug que viene a cerrar:
// una vez completa, la ronda queda completa para siempre, así que cualquier spawn posterior —un
// agente ad-hoc, una búsqueda— volvería a disparar la foto, ahora con los fixes ya aplicados
// adentro. Que es EXACTAMENTE el estado que produce el delta vacío del re-loop.
test('advisor-round: la foto se toma UNA vez por ronda, no en cada spawn posterior', () => {
  const base = [
    L({ event: 'step5-start', expected: ['a', 'b'], iter: 1 }),
    L({ advisor: 'a' }), L({ advisor: 'b' }),
  ];

  const reciencompleta = ronda.rondaCompleta(base);
  assert.equal(reciencompleta.completa, true);
  assert.equal(reciencompleta.yaFotografiada, false, 'todavía no se sacó → hay que sacarla');

  const despues = ronda.rondaCompleta([...base, L({ event: 'auto-snapshot', iter: 1 })]);
  assert.equal(despues.completa, true);
  assert.equal(despues.yaFotografiada, true, 'ya se sacó → NO se vuelve a sacar');

  // Caso: después de la foto el orquestador arregla y spawnea otra cosa.
  const conSpawnPosterior = ronda.rondaCompleta([
    ...base, L({ event: 'auto-snapshot', iter: 1 }), L({ advisor: 'general-purpose' }),
  ]);
  assert.equal(conSpawnPosterior.yaFotografiada, true,
    '🔴 un spawn posterior NO puede re-disparar la foto: ahí los fixes ya están adentro');

  // Y la ronda SIGUIENTE arranca sin foto, aunque la anterior la tenga.
  const nuevaRonda = ronda.rondaCompleta([
    ...base, L({ event: 'auto-snapshot', iter: 1 }),
    L({ event: 'step5-start', expected: ['a'], iter: 2 }), L({ advisor: 'a' }),
  ]);
  assert.equal(nuevaRonda.completa, true);
  assert.equal(nuevaRonda.yaFotografiada, false, 'la foto de la ronda anterior no cuenta para ésta');
  assert.equal(nuevaRonda.iter, 2);
});

test('advisor-round: nunca inventa una ronda que nadie declaró', () => {
  assert.equal(ronda.rondaCompleta([]).completa, false, 'log vacío');
  assert.equal(ronda.rondaCompleta([L({ advisor: 'a' })]).completa, false, 'spawns sin step5-start');
  assert.equal(ronda.rondaCompleta([L({ event: 'step5-start', iter: 1 })]).completa, false,
    'step5-start sin set esperado → no hay contra qué comparar');
  assert.equal(ronda.rondaCompleta([L({ event: 'step5-start', expected: [], iter: 1 })]).completa, false,
    'set esperado vacío tampoco cuenta como ronda completa');
  assert.equal(ronda.rondaCompleta(null).completa, false, 'entrada inválida no rompe');

  // Una línea corrupta en el medio no puede tirar abajo la detección.
  const conBasura = ronda.rondaCompleta([
    L({ event: 'step5-start', expected: ['a'], iter: 3 }), '{roto', '', L({ advisor: 'a' }),
  ]);
  assert.equal(conBasura.completa, true, 'una línea ilegible se saltea, no rompe la ronda');
  assert.equal(conBasura.iter, 3);
});

test('story-evidence: los pasos de tester se piden SOLO si la guía de QA aplica', () => {
  // El repo apagó la guía → no se piden pasos, aunque la story sea operable a mano.
  assert.equal(evGate.pidePasosDeTester({ qaGuideMode: 'off', handOperable: true }), false);

  // El repo la forzó → se piden igual, aunque no haya nada que operar (es una decisión explícita).
  assert.equal(evGate.pidePasosDeTester({ qaGuideMode: 'always', handOperable: false }), true);

  // `auto` (el default): manda si hay una superficie que una persona pueda manejar.
  assert.equal(evGate.pidePasosDeTester({ qaGuideMode: 'auto', handOperable: true }), true,
    'story con superficie operable — es el caso de la 4.40, adoptar un proceso en TEST');
  assert.equal(evGate.pidePasosDeTester({ qaGuideMode: 'auto', handOperable: false }), false,
    'EL BUG: un producto sin pantalla ni endpoints no tiene pasos de tester que escribir');

  // Fail-open hacia el comportamiento de hoy: sin datos, se pide (nunca se calla por accidente).
  assert.equal(evGate.pidePasosDeTester({}), true, 'sin modo ni señal → se pide, como hasta hoy');
  assert.equal(evGate.pidePasosDeTester(), true, 'llamada sin argumentos → se pide');
  assert.equal(evGate.pidePasosDeTester({ qaGuideMode: 'cualquier-cosa', handOperable: false }), false,
    'un valor inválido cae en auto, igual que qaGuideMode()');
});

test('story-evidence: reconoce una corrida de navegador en el ledger', () => {
  assert.equal(evGate.looksLikeBrowserRun('node specs/x/smoke/verify.cjs'), true);
  assert.equal(evGate.looksLikeBrowserRun('npx playwright test e2e/'), true);
  assert.equal(evGate.looksLikeBrowserRun('curl -sf http://localhost:5002/api/health'), false);
  assert.equal(evGate.looksLikeBrowserRun('dotnet test --filter X'), false);
});

test('story-evidence: sólo se controla cuando la story se declara terminada, no en cada commit', () => {
  // El gate corre cuando alguien AFIRMA que la story está lista (la transición a `review`/`done`, el mismo
  // disparador que ya usa el gate de DoD), no en CUALQUIER commit que toque una story con ACs: en el commit donde
  // la story recién se escribe no hay, por definición, nada verificado. Un gate que grita siempre se vuelve
  // ruido, y el ruido se ignora.
  assert.equal(evGate.shouldCheckEvidence('in-progress', 'review'), true);
  assert.equal(evGate.shouldCheckEvidence('review', 'done'), true);
  assert.equal(evGate.shouldCheckEvidence('ready-for-dev', 'in-progress'), false);
  assert.equal(evGate.shouldCheckEvidence(null, 'ready-for-dev'), false, 'story recién creada');
  assert.equal(evGate.shouldCheckEvidence('done', 'done'), false, 'sin cambio de estado');
});

// ═══════════════════════════════════════════════════════════════════════════════════════════════
// Waivers PORTABLES — el problema y por qué el anclaje cambia.
//
// Un waiver atado al `matrixHash`, que pinnea los veredictos + las REFS DE EVIDENCIA de TODOS los ACs, no viaja:
// esa evidencia vive en `.advisors/` (gitignoreado) → en otra máquina, o en CI, no existe: los veredictos cambian,
// el hash cambia, y el waiver NO engancha. O sea que la aprobación del humano —lo ÚNICO de toda la cadena que
// una máquina no puede recomputar— sería lo único que no viaja, y habría que rehacerla en cada máquina.
//
// El anclaje correcto es lo que el humano REALMENTE aprobó: la DECLARACIÓN de que ese AC no se
// puede ejercer corriendo (su `reason` + `covered_by` del frontmatter `runtime_not_verifiable`).
// Eso vive en la story, viaja con el repo, y es idéntico en toda máquina. Y se vence justo cuando
// tiene que vencerse: si alguien reescribe la justificación.
//
// El log firmado además se lee del REPO (`<repo>/.tycon/runtime-waivers.jsonl`, commiteado) y no
// sólo del home. NO se usa el frontmatter para esto a propósito: un ack que el agente puede escribir es un
// agujero.
// ═══════════════════════════════════════════════════════════════════════════════════════════════

const waiverLib = require(path.join(SCRIPTS, 'lib', 'runtime-waiver.js'));

// 🔴 RED DE SEGURIDAD, no adorno. Si `appendWaiver` ignora `logPath`, un test escribe entries de prueba en el log
// REAL del usuario (`~/.claude/.tycon-pipeline/runtime-waivers.jsonl`), firmadas con `approvedBy` y `tty:true` —
// o sea, indistinguibles de aprobaciones humanas de verdad, en el mismo archivo que existe para que nadie pueda
// fabricar una. El guard de abajo hace que un test que apunte (o degrade) al log real EXPLOTE en vez de
// contaminarlo.
const LOG_REAL = path.join(os.homedir(), '.claude', '.tycon-pipeline', 'runtime-waivers.jsonl');
function appendWaiverSeguro(e) {
  const destino = e.logPath;
  assert.ok(destino, 'test mal escrito: appendWaiver SIEMPRE con logPath explícito en tests');
  assert.notEqual(path.resolve(destino), path.resolve(LOG_REAL), 'un test JAMÁS escribe en el log real de waivers');
  const antes = fs.existsSync(LOG_REAL) ? fs.statSync(LOG_REAL).size : -1;
  const out = waiverLib.appendWaiver(e);
  const despues = fs.existsSync(LOG_REAL) ? fs.statSync(LOG_REAL).size : -1;
  assert.equal(despues, antes, 'appendWaiver tocó el log REAL del usuario — bug, no test');
  return out;
}

function tmpRepoConWaiver(entries) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'waiver-repo-'));
  fs.mkdirSync(path.join(repo, '.tycon'), { recursive: true });
  const logPath = path.join(repo, '.tycon', 'runtime-waivers.jsonl');
  for (const e of entries) appendWaiverSeguro({ ...e, logPath });
  return { repo, logPath };
}

test('declHashFor: misma declaración → mismo hash; reescribirla → distinto', () => {
  const a = waiverLib.declHashFor('es doctrina del skill', 'T11');
  const b = waiverLib.declHashFor('es doctrina del skill', 'T11');
  const c = waiverLib.declHashFor('es doctrina del skill (reescrito)', 'T11');
  const d = waiverLib.declHashFor('es doctrina del skill', 'T12');
  assert.equal(a, b, 'determinístico: la misma declaración da el mismo hash en cualquier máquina');
  assert.notEqual(a, c, 'si cambia la RAZÓN, el waiver tiene que vencerse');
  assert.notEqual(a, d, 'si cambia el test que lo cubre, también');
});

test('waiver anclado a la declaración cuenta aunque el matrixHash sea OTRO (portabilidad)', () => {
  const decl = waiverLib.declHashFor('es doctrina del skill', 'T11');
  const { repo } = tmpRepoConWaiver([{
    story: '3.32', acs: [7], matrixHash: 'hash-de-la-maquina-A', approvedBy: 'deva',
    nowIso: new Date().toISOString(), declHashByAc: { 7: decl },
  }]);
  // Otra máquina: el matrixHash es distinto (no hay evidencia local), la declaración es la misma.
  const out = waiverLib.waivedAcs('3.32', {
    matrixHash: 'hash-de-la-maquina-B',
    declHashByAc: { 7: decl },
    repoRoot: repo,
  });
  assert.ok(out.has(7), 'la aprobación viaja: engancha por declaración, no por la foto de la evidencia');
});

test('si se reescribe la justificación del AC, el waiver deja de contar', () => {
  const declVieja = waiverLib.declHashFor('es doctrina del skill', 'T11');
  const { repo } = tmpRepoConWaiver([{
    story: '3.32', acs: [7], matrixHash: 'x', approvedBy: 'deva',
    nowIso: new Date().toISOString(), declHashByAc: { 7: declVieja },
  }]);
  const out = waiverLib.waivedAcs('3.32', {
    matrixHash: 'x',
    declHashByAc: { 7: waiverLib.declHashFor('ahora dice otra cosa', 'T11') },
    repoRoot: repo,
  });
  assert.ok(!out.has(7), 'cambió lo que se aprobó → hay que volver a aprobarlo');
});

test('los waivers viejos (sólo matrixHash) siguen contando — no se rompe lo ya aprobado', () => {
  const { repo } = tmpRepoConWaiver([{
    story: '9.9', acs: [3], matrixHash: 'hash-viejo', approvedBy: 'deva',
    nowIso: new Date().toISOString(),
  }]);
  const out = waiverLib.waivedAcs('9.9', { matrixHash: 'hash-viejo', declHashByAc: {}, repoRoot: repo });
  assert.ok(out.has(3), 'formato legacy: sigue enganchando por matrixHash');
  const otra = waiverLib.waivedAcs('9.9', { matrixHash: 'otro', declHashByAc: {}, repoRoot: repo });
  assert.ok(!otra.has(3), 'y sigue siendo local: con otro matrixHash no cuenta (por eso no viajaba)');
});

test('waivedAcs mantiene la firma vieja (story, matrixHash) — los callers existentes no se tocan', () => {
  const { repo } = tmpRepoConWaiver([{
    story: '8.8', acs: [2], matrixHash: 'h', approvedBy: 'deva', nowIso: new Date().toISOString(),
  }]);
  const prev = process.env.TYCON_WAIVER_LOG;
  process.env.TYCON_WAIVER_LOG = path.join(repo, '.tycon', 'runtime-waivers.jsonl');
  try {
    const out = waiverLib.waivedAcs('8.8', 'h');
    assert.ok(out.has(2), 'la firma de 2 strings sigue funcionando');
  } finally {
    if (prev === undefined) delete process.env.TYCON_WAIVER_LOG; else process.env.TYCON_WAIVER_LOG = prev;
  }
});

test('la cadena del log del repo se verifica igual: una línea manoseada invalida lo que sigue', () => {
  // Las firmas nuevas se escriben sin padre, así que el registro de esta prueba se arma ENCADENADO, como lo escribe
  // `lineal`: es el formato de los registros existentes, y lo que se afirma es lo mismo.
  const decl = waiverLib.declHashFor('r', 'T1');
  const { repo, logPath } = registroDePrueba(lineal([
    firma('1.1', [1], { matrixHash: 'a', declHashByAc: { 1: decl } }),
    firma('1.2', [2], { matrixHash: 'b', declHashByAc: { 2: decl } }),
  ]));
  const lineas = fs.readFileSync(logPath, 'utf8').split('\n').filter(Boolean);
  const manoseada = JSON.parse(lineas[0]);
  manoseada.acs = [1, 2, 3]; // alguien se auto-aprueba dos ACs más
  fs.writeFileSync(logPath, [JSON.stringify(manoseada), lineas[1]].join('\n') + '\n');
  const out = waiverLib.waivedAcs('1.2', { matrixHash: 'b', declHashByAc: { 2: decl }, repoRoot: repo });
  assert.ok(!out.has(2), 'cadena rota → no cuenta ningún waiver posterior');
});

// ── Las firmas sobreviven a unir ramas ───────────────────────────────────────────────────────────
// Dos ramas que firman enganchando con la MISMA línea: al unirlas, la segunda dejaría de enganchar con la anterior
// y desde ahí toda firma se descartaría en silencio. Estas pruebas arman los registros a mano (en carpetas
// temporales, nunca el real) con el hash y el canónico del verificador lineal, copiados acá: son la vara de lo
// que ya está firmado.
const crypto717 = require('crypto');
const sha717 = (s) => crypto717.createHash('sha256').update(s).digest('hex');
function canonicalDeAntes(e) {
  const base = [e.ts, String(e.story), [...e.acs].sort((a, b) => a - b), e.matrixHash, e.approvedBy || null];
  if (e.declHashByAc !== undefined) {
    base.push(Object.keys(e.declHashByAc).sort((a, b) => Number(a) - Number(b)).map((k) => [Number(k), e.declHashByAc[k]]));
  }
  return JSON.stringify(base);
}
let relojDePrueba = Date.parse('2026-10-07T10:00:00Z');
function firma(story, acs, extra = {}) {
  relojDePrueba += 1000;
  return { ts: new Date(relojDePrueba).toISOString(), story, acs, matrixHash: 'm', approvedBy: 'deva', tty: true, ...extra };
}
/** La entrada `e` enganchada con el `chain` padre (vacío = raíz). */
function colgadaDe(padre, e) { return { ...e, chain: sha717(padre + canonicalDeAntes(e)).slice(0, 16) }; }
/** Una lista encadenada, el formato de los registros existentes: cada firma con la anterior. */
function lineal(entries) {
  let prev = '';
  return entries.map((e) => { const x = colgadaDe(prev, e); prev = x.chain; return x; });
}
/** El verificador lineal: el prefijo que engancha línea con línea. */
function verificadorDeAntes(lineas) {
  const out = []; let prev = '';
  for (const l of lineas) {
    let e; try { e = JSON.parse(l); } catch { break; }
    if (e.chain !== sha717(prev + canonicalDeAntes(e)).slice(0, 16)) break;
    out.push(e); prev = e.chain;
  }
  return out;
}
function registroDePrueba(entries, { crudo } = {}) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'firmas-717-'));
  fs.mkdirSync(path.join(repo, '.tycon'), { recursive: true });
  const logPath = path.join(repo, '.tycon', 'runtime-waivers.jsonl');
  assert.notEqual(path.resolve(logPath), path.resolve(LOG_REAL), 'un test JAMÁS escribe en el log real de waivers');
  fs.writeFileSync(logPath, crudo !== undefined ? crudo : entries.map((e) => JSON.stringify(e)).join('\n') + '\n');
  return { repo, logPath };
}
const storiesValidas = (logPath) => waiverLib.verifyChain(logPath).entries.map((e) => e.story);

test('Waiver_ParallelBranches_BothValid — dos ramas que firmaron sobre el mismo padre valen las dos (T1)', () => {
  const [b0, b1] = lineal([firma('11.1', [1]), firma('11.2', [1])]);
  const a = colgadaDe(b1.chain, firma('11.5', [3]));      // una rama
  const b = colgadaDe(b1.chain, firma('11.3', [7]));      // otra rama, sobre la MISMA línea
  for (const orden of [[b0, b1, a, b], [b0, b1, b, a]]) {
    const { repo, logPath } = registroDePrueba(orden);
    const v = waiverLib.verifyChain(logPath);
    assert.equal(v.ok, true, `las dos ramas unidas valen: ${JSON.stringify(v.discarded)}`);
    assert.deepStrictEqual(v.entries.map((e) => e.story).sort(), ['11.1', '11.2', '11.3', '11.5']);
    assert.ok(waiverLib.waivedAcs('11.3', { matrixHash: 'm', declHashByAc: {}, repoRoot: repo }).has(7));
    assert.ok(waiverLib.waivedAcs('11.5', { matrixHash: 'm', declHashByAc: {}, repoRoot: repo }).has(3));
  }
});

test('Waiver_Append_IsRoot — la firma nueva va sin padre y vale aunque el registro esté roto (T2)', () => {
  const base = lineal([firma('1.1', [1]), firma('1.2', [2]), firma('1.3', [3])]);
  const editada = [base[0], { ...base[1], acs: [2, 9] }, base[2]];
  const casos = {
    valido: base.map((e) => JSON.stringify(e)).join('\n') + '\n',
    'con la línea 2 editada': editada.map((e) => JSON.stringify(e)).join('\n') + '\n',
    'con la primera línea rota': '{esto no es json\n' + base.slice(1).map((e) => JSON.stringify(e)).join('\n') + '\n',
  };
  for (const [nombre, crudo] of Object.entries(casos)) {
    const { logPath } = registroDePrueba(null, { crudo });
    const e = appendWaiverSeguro({ story: '1.9', acs: [4], matrixHash: 'm', approvedBy: 'deva', nowIso: new Date().toISOString(), logPath });
    assert.equal(e.chain, sha717('' + canonicalDeAntes(e)).slice(0, 16), `${nombre}: la firma nueva es raíz`);
    assert.ok(storiesValidas(logPath).includes('1.9'), `${nombre}: la firma nueva vale`);
  }
});

test('Waiver_EditedEntry_DescendantsDiscarded — una edición a mano descarta lo que cuelga de ella (T3)', () => {
  const l = lineal([firma('2.1', [1]), firma('2.2', [2]), firma('2.3', [3]), firma('2.4', [4])]);
  const { logPath } = registroDePrueba([l[0], { ...l[1], acs: [2, 5] }, l[2], l[3]]);
  const v = waiverLib.verifyChain(logPath);
  assert.deepStrictEqual(v.entries.map((e) => e.story), ['2.1']);
  assert.equal(v.ok, false);
  assert.equal(v.brokenAt, 1);
  assert.deepStrictEqual(v.discarded.map((d) => [d.line, d.motivo]),
    [[2, 'sin-padre'], [3, 'cuelga-de-descartada'], [4, 'cuelga-de-descartada']]);
});

test('Waiver_InventedOrCopiedChain_Discarded — un chain inventado o copiado de otra línea no vale (T4)', () => {
  const l = lineal([firma('3.1', [1]), firma('3.2', [2])]);
  const inventada = { ...firma('3.3', [9]), chain: 'deadbeefdeadbeef' };
  const copiada = { ...firma('3.4', [9]), chain: l[1].chain };
  const { logPath } = registroDePrueba([...l, inventada, copiada]);
  const v = waiverLib.verifyChain(logPath);
  assert.deepStrictEqual(v.entries.map((e) => e.story), ['3.1', '3.2']);
  assert.deepStrictEqual(v.discarded.map((d) => [d.line, d.motivo]), [[3, 'sin-padre'], [4, 'sin-padre']]);
});

test('Waiver_Root_AnyPosition — una raíz vale primera, después de firmas válidas y después de una línea rota (T5)', () => {
  const l = lineal([firma('4.1', [1]), firma('4.2', [2])]);
  const raiz = colgadaDe('', firma('4.9', [9]));
  for (const crudo of [
    [raiz, ...l].map((e) => JSON.stringify(e)).join('\n') + '\n',
    [...l, raiz].map((e) => JSON.stringify(e)).join('\n') + '\n',
    '{rota\n' + JSON.stringify(raiz) + '\n',
  ]) {
    const { logPath } = registroDePrueba(null, { crudo });
    assert.ok(storiesValidas(logPath).includes('4.9'), `la raíz vale: ${crudo.slice(0, 40)}`);
  }
});

test('Waiver_ParentAfterChild_Discarded — el padre tiene que estar antes que el hijo (T6)', () => {
  const padre = colgadaDe('', firma('5.1', [1]));
  const hijo = colgadaDe(padre.chain, firma('5.2', [2]));
  const { logPath } = registroDePrueba([hijo, padre]);
  const v = waiverLib.verifyChain(logPath);
  assert.deepStrictEqual(v.entries.map((e) => e.story), ['5.1']);
  assert.deepStrictEqual(v.discarded.map((d) => [d.line, d.motivo]), [[1, 'padre-posterior']]);
});

test('Waiver_LegacyLinearLog_SameEntries — un registro lineal se lee igual que antes (T7)', () => {
  const armado = lineal([firma('6.1', [1]), firma('6.2', [2], { declHashByAc: { 2: 'x' } }), firma('6.3', [3])]);
  const { logPath } = registroDePrueba(armado);
  // el armado es lineal entero: se lee igual
  const lineas = fs.readFileSync(logPath, 'utf8').split('\n').filter(Boolean);
  const antes = verificadorDeAntes(lineas);
  assert.ok(antes.length > 0, `el registro de referencia tiene firmas: ${logPath}`);
  assert.deepStrictEqual(waiverLib.verifyChain(logPath).entries, antes, `mismas entradas y mismo orden: ${logPath}`);
  // el del repo, si está: es de la máquina (`.tycon/` va en .gitignore) y sigue recibiendo firmas
  const delRepo = path.join(SCRIPTS, '..', '..', '..', '.tycon', 'runtime-waivers.jsonl');
  if (fs.existsSync(delRepo)) loDeAntesSeLeeIgual(delRepo);
});

/**
 * Lo que leía el verificador de antes, en un registro que sigue recibiendo firmas, se lee igual y en el mismo orden; lo
 * nuevo va después. Las firmas nuevas pueden ser hermanas (dos ramas sobre la misma punta) o traer el ok escrito en el
 * chat: el verificador lineal no las lee. Un registro que sólo tiene de ésas no tiene nada que comparar (issue #1855).
 */
function loDeAntesSeLeeIgual(lp) {
  const antes = verificadorDeAntes(fs.readFileSync(lp, 'utf8').split('\n').filter(Boolean));
  if (!antes.length) return 0;
  assert.deepStrictEqual(waiverLib.verifyChain(lp).entries.slice(0, antes.length), antes, `lo que leía el verificador de antes, igual y en el mismo orden: ${lp}`);
  return antes.length;
}

test('Waiver_LegacyLinearLog_OnlyNewSignatures_NothingToCompare @A71 — un registro de la máquina con sólo firmas nuevas no hace fallar la prueba (issue #1855)', () => {
  // 🔴 rojo si: la prueba del registro lineal exige firmas viejas en el registro de la máquina, que puede tener sólo
  // firmas con el ok del chat (una exención en vivo de otra historia)
  const { logPath } = registroDePrueba([]);
  appendWaiverSeguro({ story: '9.1', acs: [1], matrixHash: 'm', approvedBy: 'lab', nowIso: '2026-11-27T10:00:00Z', logPath, ok: 'aprobado', tty: false });
  assert.strictEqual(verificadorDeAntes(fs.readFileSync(logPath, 'utf8').split('\n').filter(Boolean)).length, 0, 'el verificador viejo no la lee');
  assert.strictEqual(loDeAntesSeLeeIgual(logPath), 0);
  assert.strictEqual(waiverLib.verifyChain(logPath).entries.length, 1, 'el verificador de ahora sí la lee');
  // mezclado: firmas viejas y después una con el ok del chat. Lo viejo se compara por prefijo, y lo nuevo va después
  const { logPath: mezclado } = registroDePrueba(lineal([firma('6.1', [1]), firma('6.2', [2])]));
  appendWaiverSeguro({ story: '9.2', acs: [1], matrixHash: 'm', approvedBy: 'lab', nowIso: '2026-11-27T11:00:00Z', logPath: mezclado, ok: 'aprobado', tty: false });
  assert.strictEqual(loDeAntesSeLeeIgual(mezclado), 2);
  assert.deepStrictEqual(waiverLib.verifyChain(mezclado).entries.map((e) => e.story), ['6.1', '6.2', '9.2']);
});

test('Waiver_RevertAndCherryPick_Survive — con firmas nuevas, ni el revert ni el cherry-pick rompen (T8)', () => {
  const base = lineal([firma('7.0', [1])]);
  const dir = registroDePrueba(base).logPath;
  const firmar = (story) => appendWaiverSeguro({ story, acs: [1], matrixHash: 'm', approvedBy: 'deva', nowIso: new Date(relojDePrueba += 1000).toISOString(), logPath: dir });
  const sa = firmar('7.1'); const sb = firmar('7.2'); const sc = firmar('7.3');
  // revert de la firma de 7.1: su línea sale del archivo
  const { logPath: revert } = registroDePrueba([...base, sb, sc]);
  assert.deepStrictEqual(storiesValidas(revert), ['7.0', '7.2', '7.3']);
  // cherry-pick de la firma de 7.2 a main, y la unión deduplicada deja la de 7.2 antes que la de 7.1
  const { logPath: cherry } = registroDePrueba([...base, sb, sa, sc]);
  assert.deepStrictEqual(storiesValidas(cherry), ['7.0', '7.2', '7.1', '7.3']);
});

test('Waiver_DeletedThenRestored_Valid — borrar una línea no revoca la firma: pegada otra vez, vale (T9)', () => {
  const l = lineal([firma('8.1', [1]), firma('8.2', [2]), firma('8.3', [3])]);
  const { logPath } = registroDePrueba([l[0], l[2], l[1]]);    // la firma de 8.2 se borró y se volvió a pegar al final
  assert.deepStrictEqual(storiesValidas(logPath), ['8.1', '8.2']);
  const v = waiverLib.verifyChain(logPath);
  assert.deepStrictEqual(v.discarded.map((d) => [d.line, d.motivo]), [[2, 'padre-posterior']],
    'la 8.3 cuelga de la 8.2, que ahora está más abajo — se dice por qué');
});

test('Waiver_Bom_Ignored — la marca de orden de bytes de Windows no rompe la primera línea (T10)', () => {
  const l = lineal([firma('9.1', [1]), firma('9.2', [2])]);
  const { logPath } = registroDePrueba(null, { crudo: '﻿' + l.map((e) => JSON.stringify(e)).join('\r\n') + '\r\n' });
  assert.deepStrictEqual(storiesValidas(logPath), ['9.1', '9.2']);
});

test('Waiver_VerifyChain_ShapeCompatible — la forma de siempre más `discarded` con la línea física (T11)', () => {
  const l = lineal([firma('10.1', [1]), firma('10.2', [2])]);
  const crudo = [JSON.stringify(l[0]), '', 'no-json', JSON.stringify({ ...l[1], acs: [2, 3] })].join('\n') + '\n';
  const { logPath } = registroDePrueba(null, { crudo });
  const v = waiverLib.verifyChain(logPath);
  assert.equal(v.ok, false);
  assert.equal(v.total, 3, 'las vacías no cuentan, como hoy');
  assert.equal(v.brokenAt, 1, 'índice de la primera descartada, contando como hoy');
  assert.deepStrictEqual(v.entries.map((e) => e.story), ['10.1']);
  assert.deepStrictEqual(v.discarded.map((d) => [d.line, d.motivo]), [[3, 'json'], [4, 'sin-padre']]);
  assert.equal(v.discarded[0].entry, null);
  assert.equal(v.discarded[1].entry.story, '10.2');
});

// ── Pase adversarial (5b) — lo que confirmó ejecutando el código ───────────────────────────────────
test('5b-1 Waiver_Append_SinSaltoFinal — la firma nueva no se pega a una última línea sin salto (recorte a mano)', () => {
  const l = lineal([firma('12.1', [1])]);
  const { logPath } = registroDePrueba(null, { crudo: JSON.stringify(l[0]) });   // sin '\n' final
  appendWaiverSeguro({ story: '12.2', acs: [2], matrixHash: 'm', approvedBy: 'deva', nowIso: new Date().toISOString(), logPath });
  assert.deepStrictEqual(storiesValidas(logPath), ['12.1', '12.2'], 'las dos firmas valen');
});

test('5b-2 Waiver_DeclHashNull_NoTumbaElRegistro — una línea con declHashByAc:null se descarta, no hace caer al lector', () => {
  const buena = colgadaDe('', firma('13.1', [1]));
  const mala = { ...firma('13.9', [1]), declHashByAc: null, chain: 'abc' };
  const { repo, logPath } = registroDePrueba([mala, buena]);
  const v = waiverLib.verifyChain(logPath);
  assert.deepStrictEqual(v.entries.map((e) => e.story), ['13.1']);
  assert.deepStrictEqual(v.discarded.map((d) => [d.line, d.motivo]), [[1, 'json']]);
  assert.ok(waiverLib.waivedAcs('13.1', { matrixHash: 'm', declHashByAc: {}, repoRoot: repo }).has(1), 'las demás firmas siguen contando');
});

test('5b-3 Waiver_SinAcs_SeAtribuyeASuStory — una línea JSON sin lista de AC sigue diciendo de qué story es', () => {
  const { repo, logPath } = registroDePrueba([{ ...firma('14.1', [1]), acs: 'uno', chain: 'abc' }]);
  const v = waiverLib.verifyChain(logPath);
  assert.equal(v.discarded[0].motivo, 'json');
  assert.equal(v.discarded[0].entry && v.discarded[0].entry.story, '14.1', 'la entrada leída se conserva');
  const d = waiverLib.discardedFor('14.1', { matrixHash: 'm', declHashByAc: {}, repoRoot: repo });
  assert.deepStrictEqual(d.lines.map((x) => [x.line, x.motivo]), [[1, 'json']], 'el aviso de cadena la ve');
});

test('5b-4 Waiver_ClaveDeAcRenombrada_NoSalteaLaDeclaracion — «03» en vez de «3» no cae al camino viejo por matrixHash', () => {
  const declVieja = waiverLib.declHashFor('razón vieja', 'T1');
  const e = colgadaDe('', firma('15.1', [3], { matrixHash: 'mh', declHashByAc: { 3: declVieja } }));
  const renombrada = { ...e, declHashByAc: { '03': declVieja } };      // canonical() normaliza la clave: el chain sigue valiendo
  const { repo } = registroDePrueba([renombrada]);
  const hoy = waiverLib.declHashFor('razón nueva', 'T1');
  const out = waiverLib.waivedAcs('15.1', { matrixHash: 'mh', declHashByAc: { 3: hoy }, repoRoot: repo });
  assert.ok(!out.has(3), 'la declaración cambió: la firma no vale aunque el matrixHash coincida');
});

test('5b-6 Waiver_HomeLog_LineaDeOtroRepo — una línea rota de otro producto con el mismo número no prende el aviso', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'home-717-'));
  const home = path.join(tmp, 'w.jsonl');
  fs.writeFileSync(home, JSON.stringify({ ...firma('16.1', [1], { matrixHash: 'otro-repo' }), chain: 'abc' }) + '\n');
  const prev = process.env.TYCON_WAIVER_LOG;
  process.env.TYCON_WAIVER_LOG = home;
  try {
    const d = waiverLib.discardedFor('16.1', { matrixHash: 'este-repo', declHashByAc: { 1: 'x' } });
    assert.deepStrictEqual(d.lines, [], 'del registro de la HOME sólo cuentan las líneas que engancharían con esta story');
  } finally {
    if (prev === undefined) delete process.env.TYCON_WAIVER_LOG; else process.env.TYCON_WAIVER_LOG = prev;
  }
});

// el registro de incidentes y las fichas son del repo interno: la copia pública trae la página pública en su lugar →
// NO MEDIDO ahí, no rojo (export-real T23). El repo interno se reconoce por team-profile.json en su raíz.
const RAIZ_DOCS = path.join(SCRIPTS, '..', '..', '..');
test('Docs_IncidentAndHeader — el caso, la cabecera y la ficha dicen lo mismo (T20)', { skip: !['team-profile.json', 'perfil-equipo.json'].some((f) => fs.existsSync(path.join(RAIZ_DOCS, f))) && 'NO MEDIDO — copia pública: el registro de incidentes y las fichas no viajan' }, () => {
  const raiz = RAIZ_DOCS;
  const log = fs.readFileSync(path.join(raiz, 'guides', 'maintaining', 'incident-log.md'), 'utf8');
  assert.match(log, /^## case-firmas-ramas-paralelas-2026-10-07$/m, 'la entrada del incident-log existe');
  const cabecera = fs.readFileSync(path.join(SCRIPTS, 'lib', 'runtime-waiver.js'), 'utf8').split("'use strict'")[1].split('*/')[0];
  assert.match(cabecera, /QUÉ FRENA/, 'la cabecera dice qué frena');
  assert.match(cabecera, /QUÉ NO FRENA/, 'y qué no');
  // La cabecera no cita el caso: la guía de estilo de código saca de los comentarios las referencias internas. El
  // camino de vuelta al caso es la tabla del registro, que se mira abajo.
  assert.ok(!/case-firmas-ramas-paralelas-2026-10-07/.test(cabecera), 'sin citar el caso en el código');
  const piezas = require('../../../../scripts/tests/lib/pieces-guide.js').piecesText(raiz);
  assert.match(piezas, /runtime-waiver\.js — el registro de firmas/, 'la ficha de la pieza existe');
  // La ficha se publica: dice la regla y su porqué, sin enlazar el caso. El camino de vuelta es
  // la tabla del registro, que anota qué guía y qué sección lo citaba.
  // la ficha corta y su detalle (guides/maintaining/pieces-in-detail.md, mismo título) se leen juntos
  const cortar = (txt) => { const i = txt.indexOf('runtime-waiver.js — el registro de firmas'); return i < 0 ? '' : txt.slice(i).split(/\n## /)[0]; };
  const detalle = path.join(raiz, 'guides', 'maintaining', 'pieces-in-detail.md');
  const ficha = cortar(piezas) + '\n' + (fs.existsSync(detalle) ? cortar(fs.readFileSync(detalle, 'utf8')) : '');
  assert.match(ficha, /La cadena se lee como \*\*árbol\*\*/, 'la ficha dice la regla: la cadena se lee como árbol');
  assert.match(ficha, /dos ramas que firmaron en paralelo y se unen valen las dos/, 'y qué evita: dos ramas en paralelo valen las dos');
  assert.ok(!/incident-log(?:\.md)?#/.test(ficha), 'sin enlazar el caso');
  assert.match(log, /\| `case-firmas-ramas-paralelas-2026-10-07` \| `guides\/harness-pieces\.md` \| [^|\n]*runtime-waiver\.js[^|\n]*\|/, 'y el registro anota que esta ficha citaba el caso');
});

// ── atdd-preedit — el portón PREVENTIVO (deniega la edición, no la lamenta) ─────────────────────
// Sin este portón, un pipeline puede implementar tasks completas antes de escribir ningún test. Los otros dos frenos
// (complete-step 4 y el commit) son post-mortem; éste corre en el PreToolUse Edit|Write y deniega el primer
// archivo de código si no hay test tocado antes.
const preedit = require(path.join(SCRIPTS, 'lib', 'atdd-preedit.js'));

test('atdd-preedit: BLOQUEA el primer código sin test previo (el caso del compañero)', () => {
  const r = preedit.computeAtddPreEdit({
    filePath: '/repo/src/features/validator.cs',
    repoPath: '/repo',
    priorPaths: ['/repo/specs/stories/3-1-x.md'],  // sólo la story editada, cero tests
    storyHasTests: true,
    stepsCompleted: [0, 1, 2, 3],
  });
  assert.equal(r.action, 'block');
  const msg = preedit.preEditBlockMessage({ filePath: '/repo/src/features/validator.cs', storyId: '3.1', storyPath: '/repo/specs/stories/3-1-x.md' });
  assert.match(msg, /DENEGADA/, 'el mensaje dice que la edición NO ocurrió');
  assert.match(msg, /set-flag atddBypass true/, 'ofrece el escape consciente exacto');
});

test('atdd-preedit: PASA en cuanto un test fue tocado antes (el portón se abre para la corrida)', () => {
  const r = preedit.computeAtddPreEdit({
    filePath: '/repo/src/svc.ts',
    repoPath: '/repo',
    priorPaths: ['/repo/tests/svc.test.ts'],
    storyHasTests: true,
    stepsCompleted: [0, 1, 2, 3],
  });
  assert.equal(r.action, 'pass');
});

test('atdd-preedit: NO bloquea los casos que serían falsos positivos', () => {
  const base = { repoPath: '/repo', priorPaths: [], storyHasTests: true, stepsCompleted: [0, 1, 2, 3] };
  // step 4 ya cerrado → fixes post-implementación, pasa
  assert.equal(preedit.computeAtddPreEdit({ ...base, filePath: '/repo/src/a.ts', stepsCompleted: [0, 1, 2, 3, 4] }).action, 'pass');
  // story sin tabla ### Tests → sin contrato ATDD
  assert.equal(preedit.computeAtddPreEdit({ ...base, filePath: '/repo/src/a.ts', storyHasTests: false }).action, 'pass');
  // archivo fuera del repo de la story (ej: editar el harness mid-pipeline)
  assert.equal(preedit.computeAtddPreEdit({ ...base, filePath: '/otro/src/a.ts' }).action, 'pass');
  // prefijo tramposo: /repo-viejo NO es /repo
  assert.equal(preedit.computeAtddPreEdit({ ...base, filePath: '/repo-viejo/src/a.ts' }).action, 'pass');
  // no-código (.md, .json, .sql) pasa siempre
  assert.equal(preedit.computeAtddPreEdit({ ...base, filePath: '/repo/docs/x.md' }).action, 'pass');
  assert.equal(preedit.computeAtddPreEdit({ ...base, filePath: '/repo/db/m.sql' }).action, 'pass');
  // el archivo de TEST mismo pasa (es exactamente lo que queremos que escriba)
  assert.equal(preedit.computeAtddPreEdit({ ...base, filePath: '/repo/tests/a.test.ts' }).action, 'pass');
  // bypass declarado
  assert.equal(preedit.computeAtddPreEdit({ ...base, filePath: '/repo/src/a.ts', bypassed: true }).action, 'pass');
});

test('atdd-preedit: storyDeclaresTests — mismo criterio que el sub-paso 4.0, fail-open', () => {
  assert.ok(preedit.storyDeclaresTests('# Story\n\n### Tests\n\n| T-ID | AC |'));
  assert.ok(preedit.storyDeclaresTests('## Tests\ntabla'));
  assert.ok(!preedit.storyDeclaresTests('# Story sin tabla'));
  assert.ok(!preedit.storyDeclaresTests(''));       // no se pudo leer → NO bloquear
  assert.ok(!preedit.storyDeclaresTests(null));
});

test('atdd-preedit handler: end-to-end con marker real — bloquea, y con test previo deja pasar', () => {
  // El handler (on-atdd-preedit.js) lee marker + story + eventos de disco: se monta un entorno real.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atdd-preedit-'));
  const stateDir = path.join(tmp, 'state');
  const repo = path.join(tmp, 'repo');
  fs.mkdirSync(path.join(repo, 'specs', 'stories'), { recursive: true });
  fs.mkdirSync(path.join(stateDir, 'active'), { recursive: true });
  const storyPath = path.join(repo, 'specs', 'stories', '9-9-demo.md');
  fs.writeFileSync(storyPath, '---\nstory: "9.9"\n---\n\n### Tests\n\n| T-ID | AC |\n');
  const marker = {
    storyId: '9.9', storyPath, repoPath: repo, sessionId: 'S1',
    stepsCompleted: [0, 1, 2, 3], stepsPending: [4, 5],
    fileEvents: [{ path: storyPath, ts: '2026-07-30T10:00:00.000Z' }],
  };
  fs.writeFileSync(path.join(stateDir, 'active', 'S1.json'), JSON.stringify(marker));

  const handler = require(path.join(SCRIPTS, 'on-atdd-preedit.js'));
  const ev = (fp) => ({ hook_event_name: 'PreToolUse', tool_name: 'Write', session_id: 'S1', tool_input: { file_path: fp } });

  // 1) primer código sin test → block
  const r1 = handler.handle(ev(path.join(repo, 'src', 'svc.cs')), { stateDir });
  assert.ok(r1 && r1.block, 'primer código sin test → bloquea');
  assert.match(r1.block, /DENEGADA/);

  // 2) escribir un TEST → pasa
  const r2 = handler.handle(ev(path.join(repo, 'tests', 'svc.test.cs')), { stateDir });
  assert.equal(r2, null, 'el archivo de test pasa');

  // 3) con el test ya registrado en fileEvents, el código pasa
  marker.fileEvents.push({ path: path.join(repo, 'tests', 'SvcTests.cs'), ts: '2026-07-30T10:01:00.000Z' });
  fs.writeFileSync(path.join(stateDir, 'active', 'S1.json'), JSON.stringify(marker));
  const r3 = handler.handle(ev(path.join(repo, 'src', 'svc.cs')), { stateDir });
  assert.equal(r3, null, 'con test previo el portón está abierto');

  // 4) flag atddBypass en el marker sin la firma del dueño → sigue frenando (con firma, la T4 de 8.283)
  marker.fileEvents = [{ path: storyPath, ts: '2026-07-30T10:00:00.000Z' }];
  marker.atddBypass = true;
  fs.writeFileSync(path.join(stateDir, 'active', 'S1.json'), JSON.stringify(marker));
  const r4 = handler.handle(ev(path.join(repo, 'src', 'svc.cs')), { stateDir, casa: tmp });
  assert.ok(r4 && r4.block, 'la marca sin firma no saltea');
  assert.match(r4.block, /sign-atdd-skip/, 'y dice cómo pedir la firma');

  // 5) sin marker (sesión sin pipeline) → nunca bloquea
  const r5 = handler.handle({ ...ev(path.join(repo, 'src', 'svc.cs')), session_id: 'OTRA' }, { stateDir });
  assert.equal(r5, null, 'fuera del pipeline no frena — decisión DevA 2026-07-30');

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('atdd: la story .md bajo specs/ NO cuenta como test (causa raíz del gate ciego, 2026-07-30)', () => {
  // Si el firstTest fuera el .md de la propia story, el gate saldría green siempre: cualquier path bajo specs/
  // matchearía la heurística de directorio. Un "test" exige extensión de código.
  assert.ok(!atdd.isTestPath('/repo/specs/stories/3-1-x.md'), 'la story no es un test');
  assert.ok(!atdd.isTestPath('/repo/specs/sprint-status.yaml'), 'el sprint status tampoco');
  assert.ok(!atdd.isTestPath('/repo/tests/fixtures/golden.json'), 'una fixture tampoco');
  assert.ok(atdd.isTestPath('/repo/x/spec/bar.js'), 'código bajo spec/ sigue siendo test');
  // El escenario completo: editar la story primero y el código después DEBE bloquear.
  const r = atdd.computeAtddOrder([
    { path: '/repo/specs/stories/3-1-x.md', ts: '2026-07-30T10:00:00.000Z' },
    { path: '/repo/src/svc.cs', ts: '2026-07-30T10:05:00.000Z' },
    { path: '/repo/tests/SvcTests.cs', ts: '2026-07-30T11:00:00.000Z' },
  ]);
  assert.equal(r.verdict, 'blocked', 'editar la story primero ya no disfraza la inversión');
});

// ── Fixes de una revisión adversarial — cada test mata un hallazgo ───────────────────────────────
test('atdd: proyectos .NET "Foo.Tests/" cuentan como dir de tests (falso positivo F1 del review)', () => {
  // El heurístico tiene que aceptar `Tests/` sin barra antes, porque los proyectos TYCON son `Tycon.X.API.Tests/`:
  // ATDD bien hecho (WhenUserLogsIn.cs primero) quedaría DENEGADO por el portón.
  for (const p of [
    '/repo/apinetcore/Tycon.X.API.Tests/WhenUserLogsIn.cs',
    '/repo/apinetcore/Tycon.X.API.Tests/Fixtures/DbFixture.cs',
    '/repo/apinetcore/Tycon.X.API.Tests/Helpers/TestHelper.cs',
  ]) {
    assert.ok(atdd.isTestPath(p), `${p} es test`);
    assert.ok(!atdd.isImplPath(p), `${p} NO es implementación`);
  }
  // .mts/.cts: mismo formato de módulo contaba como test (a.spec.mts) pero no como impl (a.mts).
  assert.ok(atdd.isImplPath('/repo/src/a.mts'), '.mts es implementación');
  assert.ok(atdd.isTestPath('/repo/src/a.spec.mts'), '.spec.mts es test');
});

// ── Suites bash como test (versión acotada) ────────────────────────────────────────────────────
// Una story que escribe su suite `.test.sh` ANTES que el código no debe frenarse en el portón pre-edit: si éste no
// la ve como test, hay que declarar `atddBypass` a mano, y con el bypass el orden test-antes-que-código deja de
// verificarse. Versión ACOTADA a propósito:
// `.sh` NO entra a CODE_EXTS — si entrara, todo script de pipeline o de hook pasaría a ser código que
// exige un test previo, y un portón que frena trabajo legítimo se apaga.
test('atdd: una suite .test.sh cuenta como test, y un script .sh sigue sin ser implementación', () => {
  for (const p of [
    '/repo/scripts/tests/pedidos-de-trabajo.test.sh', 'tests/foo.spec.sh', 'C:\\repo\\scripts\\tests\\x.test.sh',
  ]) {
    assert.ok(atdd.isTestPath(p), `${p} es test`);
    assert.ok(!atdd.isImplPath(p), `${p} NO es implementación`);
  }
  // Por NOMBRE, no por carpeta: un ayudante bash bajo tests/ (el doble de `az`) no es una suite, y
  // tocarlo primero no puede habilitar el código.
  for (const p of ['/repo/scripts/ci/publicar-bump.sh', '/repo/scripts/tests/lib/lab-helper.sh', '/repo/scripts/tests/contest.sh']) {
    assert.ok(!atdd.isTestPath(p), `${p} NO es test`);
    assert.ok(!atdd.isImplPath(p), `${p} no gatea`);
  }
  // La suite bash primero, el .js después → el portón pre-edit deja pasar.
  const d = preedit.computeAtddPreEdit({
    filePath: '/r/scripts/nocturno-dependencias/pedidos-de-trabajo.js', repoPath: '/r',
    priorPaths: ['/r/scripts/tests/pedidos-de-trabajo.test.sh'], storyHasTests: true, stepsCompleted: [],
  });
  assert.equal(d.action, 'pass', 'la suite bash escrita antes habilita el código');
  const v = atdd.computeAtddOrder([
    { path: '/r/scripts/tests/pedidos-de-trabajo.test.sh', ts: '2026-09-13T21:00:00.000Z' },
    { path: '/r/scripts/nocturno-dependencias/pedidos-de-trabajo.js', ts: '2026-09-13T21:10:00.000Z' },
  ]);
  assert.equal(v.verdict, 'green', 'el orden se verifica, no se asume');
  // Espejo: el código primero y la suite bash después sigue bloqueando.
  const inv = atdd.computeAtddOrder([
    { path: '/r/scripts/nocturno-dependencias/pedidos-de-trabajo.js', ts: '2026-09-13T21:00:00.000Z' },
    { path: '/r/scripts/tests/pedidos-de-trabajo.test.sh', ts: '2026-09-13T21:10:00.000Z' },
  ]);
  assert.equal(inv.verdict, 'blocked', 'la suite bash después del código no lo lava');
});

test('atdd-preedit: isInside es case-insensitive (APFS/NTFS — mismo archivo, otro casing)', () => {
  assert.ok(preedit.isInside('/Users/x/SourceCode/Repo', '/users/x/sourcecode/repo/src/a.ts'));
  assert.ok(!preedit.isInside('/Users/x/Repo', '/Users/x/Repo-viejo/src/a.ts'), 'el guard de segmento se mantiene');
});

test('atdd-preedit handler: tests escritos ANTES del marker cuentan (unión con el .jsonl — F2)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atdd-jsonl-'));
  const stateDir = path.join(tmp, 'state');
  const repo = path.join(tmp, 'repo');
  fs.mkdirSync(path.join(repo, 'specs', 'stories'), { recursive: true });
  fs.mkdirSync(path.join(stateDir, 'active'), { recursive: true });
  fs.mkdirSync(path.join(stateDir, 'file-events'), { recursive: true });
  const storyPath = path.join(repo, 'specs', 'stories', '9-9-demo.md');
  fs.writeFileSync(storyPath, '---\nstory: "9.9"\n---\n\n### Tests\n\n| T-ID | AC |\n');
  // El test se escribió en el Step 0, ANTES de crear el marker: vive SOLO en el .jsonl de sesión.
  fs.writeFileSync(path.join(stateDir, 'file-events', 'S2.jsonl'),
    JSON.stringify({ path: path.join(repo, 'tests', 'svc.test.ts'), ts: '2026-07-30T09:00:00.000Z' }) + '\n');
  fs.writeFileSync(path.join(stateDir, 'active', 'S2.json'), JSON.stringify({
    storyId: '9.9', storyPath, repoPath: repo, sessionId: 'S2',
    stepsCompleted: [0, 1, 2, 3], stepsPending: [4], fileEvents: [],
  }));
  const handler = require(path.join(SCRIPTS, 'on-atdd-preedit.js'));
  const r = handler.handle({ hook_event_name: 'PreToolUse', tool_name: 'Write', session_id: 'S2',
    tool_input: { file_path: path.join(repo, 'src', 'svc.ts') } }, { stateDir });
  assert.equal(r, null, 'ATDD impecable pre-marker NO se deniega');
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('atdd-preedit handler: storyPath RELATIVO se resuelve contra repoPath (F4 — antes apagaba el portón)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atdd-rel-'));
  const stateDir = path.join(tmp, 'state');
  const repo = path.join(tmp, 'repo');
  fs.mkdirSync(path.join(repo, 'specs', 'stories'), { recursive: true });
  fs.mkdirSync(path.join(stateDir, 'active'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'specs', 'stories', '9-9-demo.md'),
    '---\nstory: "9.9"\n---\n\n### Tests\n\n| T-ID | AC |\n');
  fs.writeFileSync(path.join(stateDir, 'active', 'S3.json'), JSON.stringify({
    storyId: '9.9', storyPath: 'specs/stories/9-9-demo.md', repoPath: repo, sessionId: 'S3',
    stepsCompleted: [0, 1, 2, 3], stepsPending: [4], fileEvents: [],
  }));
  const handler = require(path.join(SCRIPTS, 'on-atdd-preedit.js'));
  const r = handler.handle({ hook_event_name: 'PreToolUse', tool_name: 'Write', session_id: 'S3',
    tool_input: { file_path: path.join(repo, 'src', 'svc.ts') } }, { stateDir });
  assert.ok(r && r.block, 'la story relativa SE LEE y el portón bloquea (antes: pass con razón falsa)');
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('atdd-preedit handler: los bloqueos y bypasses dejan rastro auditable (mata M17/M18)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atdd-audit-'));
  const stateDir = path.join(tmp, 'state');
  const repo = path.join(tmp, 'repo');
  fs.mkdirSync(path.join(repo, 'specs', 'stories'), { recursive: true });
  fs.mkdirSync(path.join(stateDir, 'active'), { recursive: true });
  const storyPath = path.join(repo, 'specs', 'stories', '9-9-demo.md');
  fs.writeFileSync(storyPath, '---\nstory: "9.9"\n---\n\n### Tests\n\n| T-ID | AC |\n');
  const mk = { storyId: '9.9', storyPath, repoPath: repo, sessionId: 'S4',
    stepsCompleted: [0, 1, 2, 3], stepsPending: [4], fileEvents: [] };
  fs.writeFileSync(path.join(stateDir, 'active', 'S4.json'), JSON.stringify(mk));
  const handler = require(path.join(SCRIPTS, 'on-atdd-preedit.js'));
  const ev = (fp) => ({ hook_event_name: 'PreToolUse', tool_name: 'Write', session_id: 'S4', tool_input: { file_path: fp } });

  // Bloqueo → entrada en gates.log
  const r1 = handler.handle(ev(path.join(repo, 'src', 'a.ts')), { stateDir });
  assert.ok(r1 && r1.block);
  const gates = fs.readFileSync(path.join(stateDir, 'gates.log'), 'utf8');
  assert.match(gates, /"name":"atdd-preedit"/, 'el bloqueo queda medido en gates.log');

  // Bypass firmado que EVITA un bloqueo → una entrada en bypass.log…
  const casa = tmp;
  mk.atddBypass = true;
  mk.startedAt = '2026-07-30T09:00:00.000Z';
  mk.runDir = path.join(repo, '.advisors', 'pipeline-runs', '9.9-demo');
  fs.writeFileSync(path.join(stateDir, 'active', 'S4.json'), JSON.stringify(mk));
  const firmada = require('./lib/atdd-skip-lab.js').firmaDeJuguete({ casa, story: '9.9', carpeta: mk.runDir, ejecucion: mk.startedAt });
  assert.equal(firmada.codigo, 0, firmada.motivo);
  assert.equal(handler.handle(ev(path.join(repo, 'src', 'a.ts')), { stateDir, casa }), null);
  const bypassLog = fs.readFileSync(path.join(stateDir, 'bypass.log'), 'utf8');
  assert.match(bypassLog, /ATDD_PREEDIT_BYPASS/, 'el bypass usado queda en bypass.log');

  // …pero una edición que pasaría IGUAL (un .md) NO agrega ruido al log (F6).
  assert.equal(handler.handle(ev(path.join(repo, 'docs', 'x.md')), { stateDir, casa }), null);
  const lineas = fs.readFileSync(path.join(stateDir, 'bypass.log'), 'utf8').trim().split('\n');
  assert.equal(lineas.length, 1, 'sólo el bypass que evitó un bloqueo real se loguea');
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('atdd-preedit handler: bordes que los mutantes destaparon (M10/M11/M14)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atdd-bordes-'));
  const stateDir = path.join(tmp, 'state');
  const repo = path.join(tmp, 'repo');
  fs.mkdirSync(path.join(repo, 'specs', 'stories'), { recursive: true });
  fs.mkdirSync(path.join(stateDir, 'active'), { recursive: true });
  const conTests = path.join(repo, 'specs', 'stories', '9-9-a.md');
  const sinTests = path.join(repo, 'specs', 'stories', '9-9-b.md');
  fs.writeFileSync(conTests, '---\nstory: "9.9"\n---\n\n### Tests\n\n| T-ID |\n');
  fs.writeFileSync(sinTests, '---\nstory: "9.9"\n---\n\nSolo docs.\n');
  const write = (m) => fs.writeFileSync(path.join(stateDir, 'active', 'S5.json'), JSON.stringify(m));
  const base = { storyId: '9.9', storyPath: conTests, repoPath: repo, sessionId: 'S5',
    stepsCompleted: [0, 1, 2, 3], stepsPending: [4], fileEvents: [] };
  const handler = require(path.join(SCRIPTS, 'on-atdd-preedit.js'));
  const ev = (fp) => ({ hook_event_name: 'PreToolUse', tool_name: 'Write', session_id: 'S5', tool_input: { file_path: fp } });
  const code = path.join(repo, 'src', 'a.ts');

  write(base);
  assert.ok(handler.handle(ev(code), { stateDir })?.block, 'control positivo: bloquea');

  // El CABLEADO story→gate: una story sin tabla ### Tests NO bloquea.
  write({ ...base, storyPath: sinTests });
  assert.equal(handler.handle(ev(code), { stateDir }), null, 'story sin ### Tests → pasa');

  // M10 — el kill-switch por env apaga la capa.
  write(base);
  process.env.TYCON_ATDD_PREEDIT_GATE = 'off';
  try {
    assert.equal(handler.handle(ev(code), { stateDir }), null, 'TYCON_ATDD_PREEDIT_GATE=off → pasa');
  } finally { delete process.env.TYCON_ATDD_PREEDIT_GATE; }

  // M11 — evento sin file_path no rompe ni bloquea.
  assert.equal(handler.handle({ hook_event_name: 'PreToolUse', tool_name: 'Write', session_id: 'S5', tool_input: {} }, { stateDir }), null);
  fs.rmSync(tmp, { recursive: true, force: true });
});

// ── snapshot-iter deja constancia en gates.log (el conteo de iteraciones) ──
// 🔴 El registro de iteraciones no puede depender de que el orquestador invoque `check-count` cada vuelta: si no,
// gates.log queda con 1 entry `check:'advisors'` para 6 iteraciones reales. snapshot-iter es
// el ancla: lo dispara solo el auto-snapshot de on-advisor-run.js al completarse cada ronda.
test('snapshot-iter: cada iteración deja su constancia automática en gates.log (fin del undercount)', () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'mk-iterlog-'));
  const activeDir = path.join(fakeHome, '.claude', '.tycon-pipeline', 'active');
  fs.mkdirSync(activeDir, { recursive: true });
  const SID = 'iterlog-smoke';
  fs.writeFileSync(path.join(activeDir, `${SID}.json`), JSON.stringify({
    storyId: '1.14', storyPath: '/r/specs/s.md', repoPath: '/r', sessionId: SID,
    filesTouched: ['/r/src/a.ts'],
  }));
  const snap = (n) => require('child_process').execFileSync(
    process.execPath, [path.join(SCRIPTS, 'marker.js'), 'snapshot-iter', String(n)],
    { env: { ...process.env, ...fakeHomeEnv(fakeHome), CLAUDE_CODE_SESSION_ID: SID }, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }
  );
  snap(1);
  snap(2);
  snap(2); // re-snapshot del mismo N: permitido (idempotente en el marker) — escribe otra línea

  const gl = fs.readFileSync(path.join(fakeHome, '.claude', '.tycon-pipeline', 'gates.log'), 'utf8')
    .trim().split('\n').map((l) => JSON.parse(l)).filter((e) => e.name === 'advisors-iter');
  assert.equal(gl.length, 3, 'cada invocación deja su línea — sin depender de que nadie se acuerde');
  assert.deepEqual(gl.map((e) => e.iter), [1, 2, 2]);
  // El conteo que consume el capturer: iters DISTINTOS por repoPath+storyId (el re-snapshot no infla).
  assert.equal(new Set(gl.map((e) => e.iter)).size, 2, 'distinct = iteraciones reales');
  for (const e of gl) {
    assert.equal(e.storyId, '1.14', 'la constancia dice de qué story es');
    assert.equal(e.repoPath, '/r', 'y de qué repo (namespace anti-colisión de ids)');
  }
  fs.rmSync(fakeHome, { recursive: true, force: true });
});


// ── La FOTO de la iteración no se fecha tarde ─────────────────────────────────────────────────
// 🔴 La foto automática de una iteración sale a las 16:52:52 (spawn del último revisor) y `reductor.js` se arregla
// a las 16:58:16; si una llamada MANUAL «al cierre del step» la re-fechara a las 17:03:17, el arreglo quedaría
// adentro de la foto → el delta de la iteración siguiente saldría VACÍO → `security-basics` y
// `silent-failure-hunter` se saltearían por «superficie no tocada».
// Este test es esa secuencia, de punta a punta: marker + registro de spawns reales → snapshot-iter
// → smart-reloop. Las dos capas del arreglo se verifican por separado, porque cubren cosas
// distintas: la guarda de `snapshot-iter` cierra el caso en origen, y el corte de `computeSmartReloop`
// es la única que sigue en pie con TYCON_SNAPSHOT_GUARD=0 o con una foto escrita a mano en el marker.
test('foto de iteración: la llamada manual no pisa la automática, y el re-loop vuelve a correr seguridad', () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'foto-tardia-'));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'foto-repo-'));
  const SID = 'foto-replay-2-5';
  const stateDir = path.join(fakeHome, '.claude', '.tycon-pipeline');
  fs.mkdirSync(path.join(stateDir, 'active'), { recursive: true });
  fs.mkdirSync(path.join(stateDir, 'advisor-runs'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });

  const cp = require('child_process');
  const git = (...a) => cp.execFileSync('git', ['-C', repo, ...a], { stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  const reductor = path.join(repo, 'src', 'reductor.js');
  const storyPath = path.join(repo, 'specs', 'story.md');
  fs.writeFileSync(reductor, 'function reducir(x) { return x; }\nmodule.exports = { reducir };\n');
  fs.writeFileSync(storyPath, '---\nstory: "2.5"\nepic: 2\nstatus: in-progress\n---\n# Story 2.5\n\n## Acceptance criteria\n- AC1: reducir\n\n### Tests\n| Test | AC |\n|---|---|\n| t1 | AC1 |\n');
  git('add', '-A');
  cp.execFileSync('git', ['-C', repo, '-c', 'user.email=b@b', '-c', 'user.name=b', 'commit', '-q', '-m', 'base'], { stdio: 'ignore' });
  fs.appendFileSync(reductor, '// fix del hallazgo\n');

  // Las horas REALES de la corrida. El mtime se fija con utimes y no con `touch -t`: con `touch` la
  // hora es LOCAL y el caso dejaría de reproducir la corrida según el huso de la máquina.
  const T_ULTIMO_REVISOR = '2026-09-15T16:52:52.354Z';
  const T_FOTO_AUTO = '2026-09-15T16:52:52.654Z';
  const T_EDICION = '2026-09-15T16:58:16.000Z';
  const T_FOTO_TARDIA = '2026-09-15T17:03:17.869Z';
  const seg = Date.parse(T_EDICION) / 1000;
  fs.utimesSync(reductor, seg, seg);

  const markerPath = path.join(stateDir, 'active', `${SID}.json`);
  const escribirMarker = (fotoTs) => fs.writeFileSync(markerPath, JSON.stringify({
    storyId: '2.5', storyPath, repoPath: repo, sessionId: SID,
    lastTouch: T_FOTO_TARDIA, stepsCompleted: [0, 1, 2, 3, 4], stepsPending: [5],
    filesTouched: [reductor],
    fileEvents: [{ path: reductor, ts: T_EDICION }],
    iterations: { 11: { ts: fotoTs, filesSnapshot: [reductor] } },
  }, null, 2));
  escribirMarker(T_FOTO_AUTO);

  fs.writeFileSync(path.join(stateDir, 'advisor-runs', `${SID}.jsonl`), [
    JSON.stringify({ ts: '2026-09-15T16:52:30.000Z', event: 'step5-start', iter: 11, expected: ['tycon-plugin-tests-coverage', 'tycon-plugin-security-basics'], mode: 'smart-reloop' }),
    JSON.stringify({ ts: '2026-09-15T16:52:40.000Z', advisor: 'tycon-plugin-tests-coverage', story: '2.5', repo }),
    JSON.stringify({ ts: T_ULTIMO_REVISOR, advisor: 'tycon-plugin-security-basics', story: '2.5', repo }),
    JSON.stringify({ ts: '2026-09-15T16:52:52.500Z', event: 'auto-snapshot', iter: 11 }),
  ].join('\n') + '\n');

  const env = { ...process.env, ...fakeHomeEnv(fakeHome), CLAUDE_CODE_SESSION_ID: SID };
  // las vueltas extra ya firmadas para esta sesión (el renglón la nombra, como lo anota el arnés): acá se mide la foto
  // de la vuelta 12, no el tope
  fs.mkdirSync(path.join(fakeHome, '.claude', '.tycon-pipeline'), { recursive: true });
  fs.appendFileSync(path.join(fakeHome, '.claude', '.tycon-pipeline', 'gates.log'), Array.from({ length: 30 }, (_, i) => JSON.stringify({ name: 'extra-round', status: 'ok', story: '2.5', iter: i + 1, destino: SID })).join('\n') + '\n');
  const correr = (script, args, extraEnv) => cp.spawnSync(
    process.execPath, [path.join(SCRIPTS, script), ...args],
    { env: { ...env, ...(extraEnv || {}) }, cwd: repo, encoding: 'utf8' },
  );

  // ── Capa 1 — la llamada manual del «cierre del step», con el arreglo ya adentro ──
  const snap = correr('marker.js', ['snapshot-iter', '11']);
  assert.equal(snap.status, 0, 'el estado queda CORRECTO (la foto buena sigue) → no frena al que encadena smart-reloop');
  const m1 = JSON.parse(fs.readFileSync(markerPath, 'utf8'));
  assert.equal(m1.iterations['11'].ts, T_FOTO_AUTO, 'la foto automática NO se pisa');
  const gates = () => fs.readFileSync(path.join(stateDir, 'gates.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const conservada = gates().find((e) => e.name === 'advisors-iter' && e.foto === 'conservada');
  assert.ok(conservada, 'la decisión queda en gates.log — el orquestador llamó esto con >/dev/null 2>&1');
  assert.equal(conservada.ultimo_revisor, T_ULTIMO_REVISOR);
  assert.ok(conservada.posteriores.some((p) => p.path === reductor), 'y dice QUÉ archivo no vio ningún revisor');

  // La vuelta 12 es de las que piden la nota de «repensar el enfoque» (de la 3 en adelante), y pedir otra vez la 12 cuenta como la 13.
  for (const it of ['12', '13']) {
    const nota = correr('marker.js', ['rethink', '--iter', it, '--repo', repo, '--story', storyPath,
      '--repeated', 'Volvió el mismo hallazgo de seguridad en las vueltas anteriores, siempre sobre el mismo archivo',
      '--keep', 'Sigue igual: el arreglo es chico y el diseño de fondo no cambia entre vueltas']);
    assert.equal(nota.status, 0, nota.stderr);
  }

  // ── La consecuencia: el re-loop de la iteración 12 vuelve a mirar seguridad ──
  const rl = correr('pipeline.js', ['smart-reloop', '--iter', '12', '--repo', repo, '--story', storyPath, '--files', reductor]);
  assert.equal(rl.status, 0, rl.stderr);
  const out = JSON.parse(rl.stdout);
  assert.ok(out.delta_files.includes(reductor), 'el arreglo entra al delta');
  assert.ok(out.rerun.includes('tycon-plugin-security-basics'), 'y el revisor de seguridad vuelve a correr');
  assert.ok(!out.suspect_empty_delta, 'ya no hay delta vacío que empuje a --force-full-reloop');

  // ── Capa 2 — sola, sobre una foto tardía que la guarda no pudo impedir ──
  // (TYCON_SNAPSHOT_GUARD=0, una foto escrita a mano, o una máquina con el arnés atrasado.)
  escribirMarker(T_FOTO_TARDIA);
  const rl2 = correr('pipeline.js', ['smart-reloop', '--iter', '12', '--repo', repo, '--story', storyPath, '--files', reductor], { TYCON_SNAPSHOT_GUARD: '0' });
  assert.equal(rl2.status, 0, rl2.stderr);
  const out2 = JSON.parse(rl2.stdout);
  assert.equal(out2.suspect_late_snapshot, true, 'se detecta que la foto se fechó después del último revisor');
  // Se nombra lo que había tapado — y NADA más. (El mismo archivo puede venir dos veces, con la ruta
  // cruda y con la resuelta: en macOS `/var` es un symlink a `/private/var` y la fuente `git` devuelve
  // realpath. Es una rareza vieja de `delta_files`, no de esta capa: duplicar una ruta cuesta cero
  // —el mismo revisor— y colapsarla acá escondería un dato que el delta ya publica así.)
  assert.ok(out2.late_snapshot_files.length >= 1, 'y se nombra lo que había tapado');
  assert.ok(out2.late_snapshot_files.every((f) => f.endsWith(`${path.sep}src${path.sep}reductor.js`)), 'y sólo eso');
  assert.ok(out2.rerun.includes('tycon-plugin-security-basics'), 'el corte por último revisor rescata al revisor de seguridad');
  // 🔴 El aviso sale por stderr, no sólo dentro del JSON: si el orquestador filtra el JSON con un `python3 -c`,
  // la advertencia de delta vacío existiría sin que nadie la lea.
  assert.match(rl2.stderr, /foto de la iteración 11 se fechó DESPUÉS del último revisor/);

  fs.rmSync(fakeHome, { recursive: true, force: true });
  fs.rmSync(repo, { recursive: true, force: true });
});

// ── La guarda de la foto: las salidas y los límites (lib/late-snapshot.js) ────────────────────────
test('foto de iteración: sin registro de revisores no finge verificar, y los reportes no frenan', () => {
  const ft = require(path.join(SCRIPTS, 'lib', 'late-snapshot.js'));
  const ledger = (extra) => [
    JSON.stringify({ ts: '2026-09-15T16:52:30.000Z', event: 'step5-start', iter: 3, expected: ['tycon-plugin-security-basics'] }),
    JSON.stringify({ ts: '2026-09-15T16:52:52.354Z', advisor: 'tycon-plugin-security-basics', story: '2.5' }),
    ...(extra || []),
  ];

  // Sin registro (retomar la corrida en otra sesión sin copiar advisor-runs/<sid>.jsonl):
  // «no medido» se DICE, nunca se lee como «está todo bien».
  const sinLedger = ft.codigoDespuesDelUltimoRevisor({ ledgerLineas: [], marker: {}, repoRoot: null, iter: 3 });
  assert.equal(sinLedger.medible, false);
  assert.ok(sinLedger.motivo && sinLedger.motivo.length > 0, 'y con el motivo escrito');

  // Un spawn ad-hoc DESPUÉS de la ronda no mueve el corte: no es un revisor.
  const conAdhoc = ft.ultimoRevisorDeLaRonda(ledger([
    JSON.stringify({ ts: '2026-09-15T17:10:00.000Z', advisor: 'general-purpose', story: '2.5' }),
  ]));
  assert.equal(conAdhoc.iso, '2026-09-15T16:52:52.354Z', 'el corte lo fija el último REVISOR, no cualquier subagente');

  // Escribir los reportes de los revisores, la story y el README entre la foto y el cierre es lo
  // NORMAL de cada iteración: si eso frenara, el control se apaga en una semana.
  const marker = {
    filesTouched: [],
    fileEvents: [
      { path: '/r/.advisors/pipeline-runs/x/step-05-advisor-reports-iter4/r.md', ts: '2026-09-15T16:58:00.000Z' },
      { path: '/r/specs/story.md', ts: '2026-09-15T16:59:00.000Z' },
      { path: '/r/README.md', ts: '2026-09-15T17:00:00.000Z' },
    ],
    iterations: { 3: { ts: '2026-09-15T16:52:52.654Z', filesSnapshot: [] } },
  };
  const soloPapeles = ft.codigoDespuesDelUltimoRevisor({ ledgerLineas: ledger(), marker, repoRoot: null, iter: 3 });
  assert.equal(soloPapeles.medible, true);
  assert.deepEqual(soloPapeles.posteriores, [], 'reportes, specs y README no son código: la foto se toma igual');

  // Un `.js` en el medio SÍ cuenta — y la fuente queda dicha.
  marker.fileEvents.push({ path: '/r/src/reductor.js', ts: '2026-09-15T16:58:16.000Z' });
  const conCodigo = ft.codigoDespuesDelUltimoRevisor({ ledgerLineas: ledger(), marker, repoRoot: null, iter: 3 });
  assert.deepEqual(conCodigo.posteriores.map((e) => e.path), ['/r/src/reductor.js']);
  assert.equal(conCodigo.posteriores[0].fuente, 'fileEvents');
  assert.equal(conCodigo.fotoPrevia.ts, '2026-09-15T16:52:52.654Z', 'y se devuelve la foto previa para decidir si se conserva');
});

test('marker set: el cambio de story RESETEA atddBypass (F1 — el permiso no se hereda)', () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'mk-bypass-'));
  const activeDir = path.join(fakeHome, '.claude', '.tycon-pipeline', 'active');
  fs.mkdirSync(activeDir, { recursive: true });
  const SID = 'bypass-reset-smoke';
  fs.writeFileSync(path.join(activeDir, `${SID}.json`), JSON.stringify({
    storyId: '1.1', storyPath: '/r/specs/s.md', repoPath: '/r', sessionId: SID, atddBypass: true,
    filesTouched: ['/r/src/a.js'], filesTouchedAt: { '/r/src/a.js': { hash: 'deadbeef', ts: 1 } },
  }));
  const out = require('child_process').execFileSync(
    process.execPath,
    [path.join(SCRIPTS, 'marker.js'), 'set', JSON.stringify({ storyId: '2.2', storyPath: '/r/specs/s2.md', stepsPending: [0] })],
    { env: { ...process.env, ...fakeHomeEnv(fakeHome), CLAUDE_CODE_SESSION_ID: SID }, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }
  );
  const after = JSON.parse(out);
  assert.equal(after.atddBypass, undefined, 'la story nueva arranca con el portón PRENDIDO');
  // los sellos de contenido son ciclo de vida de la corrida: no viajan a la story siguiente
  assert.deepEqual(after.filesTouched, [], 'los archivos tocados no se heredan');
  assert.deepEqual(after.filesTouchedAt, {}, 'los sellos de contenido tampoco');
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

test('marker complete-step 4: el flag atddBypass sin firma no satisface el gate', () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'mk-cs4-'));
  const activeDir = path.join(fakeHome, '.claude', '.tycon-pipeline', 'active');
  fs.mkdirSync(activeDir, { recursive: true });
  const SID = 'cs4-bypass-smoke';
  const mk = {
    storyId: '1.1', storyPath: '/r/specs/s.md', repoPath: '/r', sessionId: SID,
    stepsCompleted: [0, 1, 2, 3], stepsPending: [4, 5],
    fileEvents: [
      { path: '/r/src/impl.ts', ts: '2026-07-30T10:00:00.000Z' },   // código primero…
      { path: '/r/tests/a.test.ts', ts: '2026-07-30T11:00:00.000Z' }, // …test después = blocked
    ],
  };
  const run = (flag) => require('child_process').execFileSync(
    process.execPath,
    [path.join(SCRIPTS, 'marker.js'), 'complete-step', '4'],
    { env: { ...process.env, ...fakeHomeEnv(fakeHome), CLAUDE_CODE_SESSION_ID: SID }, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }
  );
  // Sin flag → bloquea (control).
  fs.writeFileSync(path.join(activeDir, `${SID}.json`), JSON.stringify(mk));
  assert.throws(() => run(), /BLOQUEADO/, 'sin bypass el cierre frena');
  // Con atddBypass=true puesto antes de la firma (una marca vieja) → frena igual y dice cómo pedirla.
  fs.writeFileSync(path.join(activeDir, `${SID}.json`), JSON.stringify({ ...mk, atddBypass: true }));
  assert.throws(() => run(), /sign-atdd-skip/, 'la marca sin firma no saltea');
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

// ─────────────────────────────────────────────────────────────────────────────
// test-scope — deducir QUÉ suite mirar en un repo con más de un proyecto, y
// FRENAR cuando no se puede.
//
// Ejemplo: en el cierre de una story, si el gate elige solo el proyecto .NET, falla en 1,3s (NETSDK1045 — la
// máquina tiene otro SDK) y deja `tests-result.json` en rojo con el id de la story puesto, aunque la story no
// haya tocado un solo archivo .NET. Eso no es un gate: es evidencia falsa.
// ─────────────────────────────────────────────────────────────────────────────
const testScope = require(path.join(SCRIPTS, 'lib', 'test-scope.js'));

const CAND2 = [{ dir: 'apinetcore', runner: 'dotnet' }, { dir: 'mcp', runner: 'node-test' }];

test('test-scope: los archivos declarados salen limpios de comentarios inline y comillas', () => {
  const story = [
    '---',
    'story: "4.30"',
    'depends_on: ["4.17", "4.28"]',
    'files_to_create:',
    '  - "mcp/src/intent/huella.ts"              # AC1 — la huella de identidades',
    '  - mcp/tests/unit/huella.test.js   # sin comillas, con comentario',
    'files_to_modify:',
    "  - 'mcp/src/tools/persist.ts'   # AC3",
    'status: review',
    '---',
    'cuerpo, con un - guion suelto que NO es de la lista',
  ].join('\n');
  assert.deepEqual(testScope.parseDeclaredFiles(story), [
    'mcp/src/intent/huella.ts',
    'mcp/tests/unit/huella.test.js',
    'mcp/src/tools/persist.ts',
  ]);
});

test('test-scope: todos los archivos bajo un solo proyecto → deduce ESE alcance', () => {
  const r = testScope.deduceScope({ files: ['mcp/src/a.ts', 'mcp/tests/a.test.js'], candidates: CAND2 });
  assert.equal(r.scope, 'mcp');
  assert.equal(r.ambiguous, false);
  assert.equal(r.votes.apinetcore, 0);
});

test('@story-8.48 @ac-12 test-scope: archivos en DOS proyectos → corren los dos, no elige uno solo', () => {
  const r = testScope.deduceScope({ files: ['mcp/src/a.ts', 'apinetcore/Api/Svc.cs'], candidates: CAND2 });
  assert.equal(r.scope, null);
  assert.equal(r.ambiguous, false);
  assert.deepEqual(r.scopes, ['apinetcore', 'mcp']);
});

test('test-scope: archivos que no caen bajo ningún proyecto NO votan → ambiguo', () => {
  // Una story docs-only. No debe terminar corriendo .NET "porque el .csproj ganó
  // la detección por estar primero": ese es el defecto que el freno cierra.
  const r = testScope.deduceScope({ files: ['specs/x.md', 'tasks/todo.md'], candidates: CAND2 });
  assert.equal(r.scope, null);
  assert.equal(r.ambiguous, true);
});

test('test-scope: con proyecto en la RAÍZ, los archivos de otras carpetas no lo eligen por descarte', () => {
  // Ejemplo: el repo tiene `<repo>.sln` en la raíz además de `apinetcore/` y `mcp/`. Con la regla ingenua ("si no
  // cae en ningún subproyecto, es de la raíz"), tres archivos de documentación sueltos deducirían el proyecto .NET —
  // exactamente el falso alcance que el freno existe para frenar.
  const cands = [{ dir: '.', runner: 'dotnet' }, { dir: 'apinetcore', runner: 'dotnet' }, { dir: 'mcp', runner: 'node-test' }];
  const docs = testScope.deduceScope({ files: ['tasks/todo.md', 'processes/x/y.md'], candidates: cands });
  assert.equal(docs.scope, null, 'documentación en otra carpeta NO elige el proyecto de la raíz');
  assert.equal(docs.ambiguous, true);
  // Un archivo EN la raíz sí es del proyecto de la raíz (no se rompió el caso legítimo).
  const raiz = testScope.deduceScope({ files: ['Program.cs', 'Directory.Build.props'], candidates: cands });
  assert.equal(raiz.scope, '.');
  assert.equal(raiz.ambiguous, false);
});

// ── Territorio del candidato .sln ─────────────────────────────────────────────────────────────
// Ejemplo: un backend tiene un `.sln` en la raíz + `tools/chat-gateway` (vitest). Una story declara
// `src/<Producto>/OrdersRepository.cs` y `tests/<Producto>.Tests/...Tests.cs` — archivos DEL proyecto raíz, pero
// en subcarpetas, así que la regla "la raíz vota sólo por archivos sin '/'" los dejaría sin voto: 0 votos →
// freno falso (exit 4), destrabado a mano. El territorio NO relaja el freno: lee el manifest que ya existe — las
// rutas de proyecto del .sln.
const CAND_ROOT_SLN = [
  { dir: '.', runner: 'dotnet', territory: ['src/NimboBackend', 'tests/NimboBackend.Tests'] },
  { dir: 'tools/chat-gateway', runner: 'vitest' },
];

test('test-scope: archivos bajo el territorio del .sln de la raíz → votan la raíz (caso 1.8 exacto)', () => {
  const r = testScope.deduceScope({
    files: [
      'src/NimboBackend/Features/Orders/OrdersRepository.cs',
      'tests/NimboBackend.Tests/Features/Orders/OrdersRepositoryPrimaryKeyTests.cs',
    ],
    candidates: CAND_ROOT_SLN,
  });
  assert.equal(r.scope, '.', 'los archivos del proyecto raíz eligen la raíz aunque vivan en subcarpetas');
  assert.equal(r.ambiguous, false);
  assert.match(r.reason, /territorio del \.sln/, 'la elección dice DE DÓNDE salió');
});

test('test-scope: con territorio presente, la documentación sigue SIN votar → frena (re-assert 2026-08-13)', () => {
  // El territorio es estructura declarada por el .sln, no un "todo lo demás es de la raíz":
  // los docs no caen bajo ningún dir de proyecto y siguen sin elegir nada.
  const r = testScope.deduceScope({ files: ['tasks/todo.md', 'docs/nimbo/x.md'], candidates: CAND_ROOT_SLN });
  assert.equal(r.scope, null, 'documentación no vota ni con territorio declarado');
  assert.equal(r.ambiguous, true);
});

test('@story-8.48 @ac-12 test-scope: territorio raíz + archivo de OTRO proyecto → corren los dos', () => {
  const r = testScope.deduceScope({
    files: ['src/NimboBackend/Program.cs', 'tools/chat-gateway/src/spool.ts'],
    candidates: CAND_ROOT_SLN,
  });
  assert.equal(r.ambiguous, false, 'dos proyectos tocados → se corren los dos, con o sin territorio');
  assert.equal(r.scope, null);
  assert.equal(r.scopes.length, 2);
});

test('test-scope: un candidato explícito le GANA el archivo al territorio de otro', () => {
  // Proyecto híbrido: `src/App` es csproj declarado por el .sln raíz Y candidato node propio.
  // El candidato explícito se evalúa antes — el territorio jamás le roba archivos.
  const cands = [
    { dir: '.', runner: 'dotnet', territory: ['src/App'] },
    { dir: 'src/App', runner: 'vitest' },
  ];
  const r = testScope.deduceScope({ files: ['src/App/x.ts'], candidates: cands });
  assert.equal(r.scope, 'src/App');
  assert.equal(r.votes['.'], 0, 'el territorio no pisa a un candidato explícito');
});

test('test-scope: discoverCandidates arma el territorio parseando el .sln (y descarta solution-folders)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tscope-terr-'));
  fs.mkdirSync(path.join(tmp, 'src', 'App'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'src', 'App', 'App.csproj'), '<Project/>');
  fs.mkdirSync(path.join(tmp, 'tests', 'App.Tests'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'tests', 'App.Tests', 'App.Tests.csproj'), '<Project/>');
  fs.mkdirSync(path.join(tmp, 'gw'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'gw', 'package.json'), '{"name":"g","devDependencies":{"vitest":"^2"}}');
  // Formato real de .sln: rutas con backslash + una línea de solution-folder (sin .csproj)
  // que NO debe dar territorio + una referencia ..\ fuera del repo que se descarta.
  fs.writeFileSync(path.join(tmp, 'App.sln'), [
    'Microsoft Visual Studio Solution File, Format Version 12.00',
    'Project("{2150E333-8FDC-42A3-9474-1A3956D46DE8}") = "carpeta", "carpeta", "{AAA}"',
    'Project("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = "App", "src\\App\\App.csproj", "{BBB}"',
    'Project("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = "App.Tests", "tests\\App.Tests\\App.Tests.csproj", "{CCC}"',
    'Project("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = "Ajena", "..\\otra\\Ajena.csproj", "{DDD}"',
  ].join('\n'));

  const c = testScope.discoverCandidates(tmp);
  const root = c.find((x) => x.dir === '.');
  assert.deepEqual(root.territory, ['src/App', 'tests/App.Tests'],
    'el territorio sale de las rutas .csproj del .sln — ni solution-folders ni referencias fuera del repo');
  assert.equal(c.find((x) => x.dir === 'gw').territory, undefined, 'los candidatos node no llevan territorio');
  // End-to-end con el mismo camino que consume test-gate.sh:
  const r = testScope.deduceScope({ files: ['src/App/Repo.cs', 'tests/App.Tests/RepoTests.cs'], candidates: c });
  assert.equal(r.scope, '.');
  assert.equal(r.ambiguous, false);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('test-scope: DOS .sln en el mismo dir → el territorio es la UNIÓN, no el último que pisa (pase adversarial 2026-08-28)', () => {
  // Ejemplo: un repo tiene `X.sln` + `X_release.sln` en la raíz y el _release no declara el proyecto de tests. Con
  // asignación (en vez de unión) el orden de readdirSync decide qué territorio sobrevive → freno falso sobre los
  // tests o, PEOR, en un cambio mixto la elección del OTRO candidato con un .cs cambiado adentro.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tscope-2sln-'));
  fs.mkdirSync(path.join(tmp, 'src', 'A'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'src', 'A', 'A.csproj'), '<Project/>');
  fs.mkdirSync(path.join(tmp, 'src', 'B'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'src', 'B', 'B.csproj'), '<Project/>');
  fs.mkdirSync(path.join(tmp, 'web'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'web', 'package.json'), '{"name":"w","devDependencies":{"vitest":"^2"}}');
  fs.writeFileSync(path.join(tmp, 'A.sln'),
    'Project("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = "A", "src\\A\\A.csproj", "{AAA}"\n');
  fs.writeFileSync(path.join(tmp, 'B.sln'),
    'Project("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = "B", "src\\B\\B.csproj", "{BBB}"\n');

  const c = testScope.discoverCandidates(tmp);
  const root = c.find((x) => x.dir === '.');
  assert.deepEqual(root.territory, ['src/A', 'src/B'], 'la unión de los dos .sln, gane quien gane el orden de lectura');

  // Un archivo del proyecto que solo declara el PRIMER sln → vota la raíz (sin eso: 0 votos, freno falso).
  const solo = testScope.deduceScope({ files: ['src/A/Repo.cs'], candidates: c });
  assert.equal(solo.scope, '.');
  // Mixto raíz + node → corren las dos (sin eso: podría salir 'web' sola con un .cs cambiado adentro).
  const mixto = testScope.deduceScope({ files: ['src/A/Repo.cs', 'web/app.ts'], candidates: c });
  assert.deepEqual(mixto.scopes, ['.', 'web'], 'jamás la suite node sola con un .cs de la raíz tocado');
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('test-scope: .sln ilegible/vacío → territorio por fallback (los .csproj que cubre) — y sin datos, freno', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tscope-terrfb-'));
  fs.writeFileSync(path.join(tmp, 'App.sln'), ''); // vacío: el parseo no encuentra rutas
  fs.mkdirSync(path.join(tmp, 'src', 'App'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'src', 'App', 'App.csproj'), '<Project/>');
  fs.mkdirSync(path.join(tmp, 'mcp'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'mcp', 'package.json'), '{"name":"m","scripts":{"test":"node --test"}}');

  const c = testScope.discoverCandidates(tmp);
  const root = c.find((x) => x.dir === '.');
  assert.deepEqual(root.territory, ['src/App'],
    'sin rutas parseables, el territorio cae a los dirs de .csproj cubiertos por la solución');
  // Y si TAMPOCO hubiera csproj visibles, territory queda undefined → deduceScope frena como
  // siempre: el error degrada al freno, nunca a elegir (cubierto por los tests del freno de arriba).
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('test-scope: sin archivos → ambiguo (nunca "el primero que aparezca")', () => {
  const r = testScope.deduceScope({ files: [], candidates: CAND2 });
  assert.equal(r.scope, null);
  assert.equal(r.ambiguous, true);
});

test('test-scope: un solo proyecto con tests → no hay nada que deducir ni que frenar', () => {
  const r = testScope.deduceScope({ files: [], candidates: [{ dir: '.', runner: 'vitest' }] });
  assert.equal(r.multi, false);
  assert.equal(r.ambiguous, false, 'un repo mono-stack NO se frena — la decisión 4 es sobre ambigüedad');
});

test('test-scope: descubre los proyectos con tests de un repo multi-stack real', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tscope-disc-'));
  fs.mkdirSync(path.join(tmp, 'apinetcore', 'Api'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'apinetcore', 'Api', 'Api.csproj'), '<Project/>');
  fs.mkdirSync(path.join(tmp, 'mcp'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'mcp', 'package.json'), '{"name":"m","scripts":{"test":"node --test"}}');
  // Ruido que NO debe generar candidatos: node_modules (por los DOS caminos — el package.json
  // y el .csproj: el mutante M4 destapó que sólo se probaba el primero) y un subdir sin runner.
  fs.mkdirSync(path.join(tmp, 'node_modules', 'x'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'node_modules', 'x', 'package.json'), '{"scripts":{"test":"node --test"}}');
  fs.writeFileSync(path.join(tmp, 'node_modules', 'x', 'Vendored.csproj'), '<Project/>');
  fs.mkdirSync(path.join(tmp, 'docs'), { recursive: true });
  const c = testScope.discoverCandidates(tmp);
  // 🔴 `apinetcore/Api` y no `apinetcore`: el candidato es la carpeta donde
  // `dotnet test` PUEDE correr — la que contiene el .sln/.csproj — no la primera del camino.
  // Colapsar al primer segmento devolvería `apinetcore`, que en este fixture no tiene
  // ni solución ni proyecto: `dotnet test` ahí sale MSB1003. Ver el test del contenedor, abajo.
  assert.deepEqual(c.map((x) => x.dir), ['apinetcore/Api', 'mcp']);
  assert.equal(c.find((x) => x.dir === 'mcp').runner, 'node-test');
  fs.rmSync(tmp, { recursive: true, force: true });
});

// ── El contenedor que no es proyecto + jest ──────────────────────────────────
// Ejemplo: un repo tiene `custom-forms/backend-api-dotnet/` (.NET, con .sln) y `custom-forms/runtime-app/` (jest).
// Si el descubrimiento colapsa el .sln al primer segmento del camino, el candidato es
// `custom-forms`, que NO es un proyecto sino la carpeta que contiene a los dos. El gate corre
// `dotnet test` ahí, sale MSB1003 ("especifique un archivo de proyecto o solución") y deja
// `tests-result.json` en ROJO con el id de la story puesto — de código que la story sí tocaba,
// pero por un comando que no puede funcionar nunca: una constancia en rojo que parece verificación.
// Y el frontend es invisible por partida doble si jest no está en la lista de runners, o si los
// package.json solo se buscan en la raíz y un nivel abajo.
test('test-scope: .sln anidado → el candidato es la carpeta de la solución, no el contenedor', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tscope-nest-'));
  fs.mkdirSync(path.join(tmp, 'custom-forms', 'backend-api-dotnet', 'App.Tests'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'custom-forms', 'backend-api-dotnet', 'App.sln'), '');
  fs.writeFileSync(path.join(tmp, 'custom-forms', 'backend-api-dotnet', 'App.Tests', 'App.Tests.csproj'), '<Project/>');

  const c = testScope.discoverCandidates(tmp);
  const dotnet = c.filter((x) => x.runner === 'dotnet').map((x) => x.dir);

  assert.deepEqual(dotnet, ['custom-forms/backend-api-dotnet'],
    'el candidato es donde vive el .sln; el .csproj de adentro NO agrega un candidato aparte');
  assert.ok(!dotnet.includes('custom-forms'),
    'jamás el contenedor: `dotnet test` ahí es MSB1003');
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('test-scope: jest es un runner, y se descubre aunque esté anidado', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tscope-jest-'));
  fs.mkdirSync(path.join(tmp, 'custom-forms', 'runtime-app'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'custom-forms', 'runtime-app', 'package.json'),
    '{"name":"rt","scripts":{"test":"jest"},"devDependencies":{"jest":"^29.0.0"}}');

  assert.equal(testScope.nodeRunnerOfPkg('{"devDependencies":{"jest":"^29"}}'), 'jest');
  // vitest sigue ganando si por alguna razón están los dos declarados
  assert.equal(testScope.nodeRunnerOfPkg('{"devDependencies":{"vitest":"^2","jest":"^29"}}'), 'vitest');

  const c = testScope.discoverCandidates(tmp);
  assert.deepEqual(c, [{ dir: 'custom-forms/runtime-app', runner: 'jest' }]);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('test-scope: story que toca backend Y frontend del mismo contenedor → ambiguo, FRENA', () => {
  // Es el caso del contenedor: toca los dos proyectos. Lo correcto NO es elegir el contenedor
  // ni uno de los dos al azar: es frenar y pedir el alcance, que es lo que el gate ya sabe hacer.
  const cands = [
    { dir: 'custom-forms/backend-api-dotnet', runner: 'dotnet' },
    { dir: 'custom-forms/runtime-app', runner: 'jest' },
  ];
  const r = testScope.deduceScope({
    files: [
      'custom-forms/backend-api-dotnet/BizuitCustomForms.WebApi/Controllers/PluginAdminController.cs',
      'custom-forms/runtime-app/components/migration-sql-modal.tsx',
    ],
    candidates: cands,
  });
  assert.equal(r.ambiguous, false, 'dos proyectos tocados → se corren los dos');
  assert.equal(r.scope, null);
  assert.match(r.reason, /2 proyectos/);
});

// ── test-gate.sh — los dos caminos, por el binario de VERDAD ─────────────────
function mkMultiStackRepo(files) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tgate-'));
  fs.mkdirSync(path.join(tmp, 'apinetcore', 'Api'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'apinetcore', 'Api', 'Api.csproj'), '<Project/>');
  fs.mkdirSync(path.join(tmp, 'mcp', 'tests'), { recursive: true });
  // OJO: `node --test tests/` (dir como arg) rompe en Node 23.11 ("Cannot find module");
  // sin args auto-descubre `tests/` y funciona en 20/22/23.
  fs.writeFileSync(path.join(tmp, 'mcp', 'package.json'),
    '{"name":"m","version":"1.0.0","scripts":{"test":"node --test"}}');
  fs.writeFileSync(path.join(tmp, 'mcp', 'tests', 'ok.test.js'),
    "const {test}=require('node:test');test('ok',()=>{});");
  for (const [rel, body] of Object.entries(files || {})) {
    fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true });
    fs.writeFileSync(path.join(tmp, rel), body);
  }
  return tmp;
}

// el arnés bajo prueba, dicho en cada corrida de test-gate.sh: con la carpeta personal de juguete no hay
// `~/.claude/tycon-harness`, y en Windows `npm` (npm.cmd) se lanza por el bash de Git, que carga la biblioteca del arnés y
// sin esto no la encuentra
const ARNES_BAJO_PRUEBA = process.env.TYCON_GUIDES_DIR || path.resolve(SCRIPTS, '..', '..', '..');
function runTestGate(repo, storyArg, fakeHome) {
  const { spawnSync } = require('child_process');
  return spawnSync('bash', [path.join(SCRIPTS, 'test-gate.sh'), repo, storyArg], {
    env: { ...process.env, ...fakeHomeEnv(fakeHome), CLAUDE_CODE_SESSION_ID: 'tgate-none', TYCON_GUIDES_DIR: ARNES_BAJO_PRUEBA },
    encoding: 'utf8',
  });
}

test('test-gate.sh: repo multi-stack sin poder deducir → FRENA (exit 4) y deja constancia DEL FRENO', () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'tgate-home-'));
  const repo = mkMultiStackRepo();
  const r = runTestGate(repo, '9.9', fakeHome);   // $2 es un id: no hay archivos declarados que mirar
  assert.equal(r.status, 4, `esperaba el freno, salió ${r.status}\n${r.stderr}`);
  assert.match(r.stderr, /FRENADO|NO PUEDO SABER/, 'el freno se anuncia, no es silencioso');
  assert.doesNotMatch(r.stdout + r.stderr, /dotnet test/, 'y sobre todo: NO corrió el proyecto equivocado');
  const art = JSON.parse(fs.readFileSync(path.join(repo, '.advisors', 'tests-result.json'), 'utf8'));
  assert.equal(art.halted, true);
  assert.equal(art.suite_green, false, 'un freno jamás se lee como verde');
  assert.equal(art.story_id, '9.9', 'la constancia dice de qué story es el freno');
  fs.rmSync(repo, { recursive: true, force: true });
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

test('test-gate.sh: deduce el alcance desde los archivos que declara la story y corre ESA suite', () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'tgate-home-'));
  const repo = mkMultiStackRepo({
    'specs/s.md': ['---', 'story: "4.30"', 'files_to_create:',
      '  - "mcp/src/huella.ts"   # AC1', 'files_to_modify:',
      '  - "mcp/tests/ok.test.js"', '---', 'cuerpo'].join('\n'),
  });
  const r = runTestGate(repo, path.join(repo, 'specs', 's.md'), fakeHome);
  assert.equal(r.status, 0, `esperaba verde, salió ${r.status}\n${r.stdout}\n${r.stderr}`);
  assert.match(r.stderr, /DEDUCIDO/, 'y dice de dónde salió el alcance');
  assert.doesNotMatch(r.stdout + r.stderr, /dotnet test/);
  const art = JSON.parse(fs.readFileSync(path.join(repo, '.advisors', 'tests-result.json'), 'utf8'));
  assert.equal(art.runner, 'node-test');
  assert.equal(art.story_id, '4.30', 'el id sale del frontmatter cuando $2 es una ruta');
  assert.equal(art.scope, 'mcp');
  assert.equal(art.scope_source, 'story');
  fs.rmSync(repo, { recursive: true, force: true });
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

test('T18 TestGate_SuitesJson_DeferredInTestsResult — story 7.15: la diferida queda en tests-result.json; si la story toca la carpeta, corre', () => {
  // test-gate.sh necesita pasarle al runner lo que toca la story: si no, la diferible corre
  //    siempre (primer caso), o el parser no lleva `deferred_suites` a totals.
  const { execFileSync } = require('child_process');
  const armarArnes = () => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'tgate-arnes-'));
    const w = (rel, body) => {
      fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
      fs.writeFileSync(path.join(repo, rel), body);
    };
    w('scripts/tests/suites.json', JSON.stringify({ diarias: [
      { raiz: 'arnes', ruta: 'tests/verde.test.sh', requiere: [] },
      { raiz: 'arnes', ruta: 'tests/diferible.test.sh', requiere: [], gate_only_when_touching: ['scripts/lab-pub/**'] },
    ] }));
    w('scripts/tests/verde.test.sh', 'exit 0\n');
    w('scripts/tests/diferible.test.sh', 'echo "corrió la diferible"; exit 1\n');
    w('specs/no-toca.md', ['---', 'epic: 9', 'story: "9.1"', 'status: in-progress', 'files_to_modify:',
      '  - "scripts/hooks/x.js"', '---', ''].join('\n'));
    w('specs/toca.md', ['---', 'epic: 9', 'story: "9.2"', 'status: in-progress', 'files_to_modify:',
      '  - "scripts/lab-pub/y.js"', '---', ''].join('\n'));
    const g = (...a) => execFileSync('git', ['-C', repo, '-c', 'core.hooksPath=/dev/null', '-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { stdio: 'ignore' });
    g('init', '-q'); g('add', '-A'); g('commit', '-q', '-m', 'base');
    return repo;
  };
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'tgate-home-'));
  // Con base explícita (como la del marcador en una corrida del pipeline). Sin ella, la base cae a HEAD por
  // defecto y el gate —a propósito— no difiere nada (caso de abajo).
  const conBase = (repo, story) => {
    const head = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const { spawnSync } = require('child_process');
    return spawnSync('bash', [path.join(SCRIPTS, 'test-gate.sh'), repo, story], {
      env: { ...process.env, ...fakeHomeEnv(fakeHome), CLAUDE_CODE_SESSION_ID: 'tgate-none', TYCON_COVERAGE_BASE: head, TYCON_GUIDES_DIR: ARNES_BAJO_PRUEBA },
      encoding: 'utf8',
    });
  };

  const a = armarArnes();
  const r1 = conBase(a, path.join(a, 'specs', 'no-toca.md'));
  assert.equal(r1.status, 0, `la story no toca publicación: verde sin la diferible\n${r1.stdout}\n${r1.stderr}`);
  const art1 = JSON.parse(fs.readFileSync(path.join(a, '.advisors', 'tests-result.json'), 'utf8'));
  assert.equal(art1.runner, 'suites-json');
  assert.equal(art1.totals.deferred, 1);
  assert.match(art1.totals.deferred_suites[0].suite, /diferible\.test\.sh$/);
  assert.ok(art1.totals.workers >= 1 && typeof art1.totals.wall_ms === 'number', 'workers y wall_ms llegan a totals');
  assert.ok(fs.existsSync(path.join(a, '.advisors', 'dod-runtime', '9.1-tests-result.json')), 'la copia que viaja sigue saliendo');

  // Decide el cambio REAL, no la lista de la story: `toca.md` declara publicación y
  // además la corrida cambia un archivo ahí (sin eso, la diferible se difiere: touched-files.test.js T1).
  const b = armarArnes();
  fs.mkdirSync(path.join(b, 'scripts', 'lab-pub'), { recursive: true });
  fs.writeFileSync(path.join(b, 'scripts', 'lab-pub', 'y.js'), 'module.exports = 1;\n');
  const r2 = conBase(b, path.join(b, 'specs', 'toca.md'));
  assert.notEqual(r2.status, 0, 'la corrida toca publicación: la diferible corre y su rojo cuenta');
  const art2 = JSON.parse(fs.readFileSync(path.join(b, '.advisors', 'tests-result.json'), 'utf8'));
  assert.equal(art2.totals.deferred, 0);
  assert.deepEqual(art2.totals.failures, ['diferible.test.sh']);
  assert.ok(fs.existsSync(path.join(b, '.advisors', 'dod-runtime', '9.2-tests-result.json')));

  // 🔴 Sin marcador ni TYCON_COVERAGE_BASE la base es la bifurcación con main (gate-base-fork.test.js T9); sin rama
  //    principal cae a HEAD y lo commiteado no se ve → «no sé» → corre todo, aunque la story diga que no toca
  //    publicación.
  const c = armarArnes();
  execFileSync('git', ['-C', c, 'branch', '-q', '-m', 'sin-principal'], { stdio: 'ignore' });
  const r3 = runTestGate(c, path.join(c, 'specs', 'no-toca.md'), fakeHome);
  assert.notEqual(r3.status, 0, 'sin rama principal la base cae a HEAD y no se difiere: la diferible corre');
  assert.match(r3.stdout + r3.stderr, /no pude saber qué archivos toca la story/);

  for (const d of [a, b, c, fakeHome]) fs.rmSync(d, { recursive: true, force: true });
});

test('test-gate.sh: repo con jest → lo corre de verdad y deja los totales', (t) => {
  // Sin jest instalado en la máquina el test no puede correr: se SALTEA anunciándolo (no se
  // finge verde). El resto de la red cubre la detección y la deducción sin depender de npx.
  const probe = require('child_process').spawnSync('npx', ['--no-install', 'jest', '--version'],
    { encoding: 'utf8', timeout: 60000 });
  if (probe.status !== 0) {
    t.skip('jest no está instalado en esta máquina — se saltea el camino de integración');
    return;
  }

  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'tgate-home-'));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'tgate-jest-'));
  fs.mkdirSync(path.join(repo, '__tests__'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'package.json'),
    '{"name":"j","version":"1.0.0","scripts":{"test":"jest"},"devDependencies":{"jest":"^29.0.0"}}');
  fs.writeFileSync(path.join(repo, '__tests__', 'ok.test.js'), "test('ok', () => { expect(1).toBe(1); });");

  const r = require('child_process').spawnSync('bash', [path.join(SCRIPTS, 'test-gate.sh'), repo, '10.2'], {
    env: { ...process.env, ...fakeHomeEnv(fakeHome), CLAUDE_CODE_SESSION_ID: 'tgate-none', TYCON_GUIDES_DIR: ARNES_BAJO_PRUEBA },
    encoding: 'utf8',
  });

  assert.notEqual(r.status, 3, `no debe decir "no hay stack de tests":\n${r.stderr}`);
  assert.equal(r.status, 0, `esperaba verde, salió ${r.status}\n${r.stdout}\n${r.stderr}`);

  const art = JSON.parse(fs.readFileSync(path.join(repo, '.advisors', 'tests-result.json'), 'utf8'));
  assert.equal(art.runner, 'jest');
  assert.equal(art.suite_green, true);
  assert.equal(art.totals.total, 1, 'los totales salen del JSON de jest, no de parsear texto');
  assert.equal(art.totals.passed, 1);
  assert.equal(art.totals.failed, 0);

  fs.rmSync(repo, { recursive: true, force: true });
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

test('test-gate.sh: alcance que NO tiene proyecto .NET adentro → FRENA, no corre dotnet a ciegas', () => {
  // La otra mitad del caso 10.2: aunque alguien pase el contenedor a mano, el gate no puede
  // lanzar un `dotnet test` que sale MSB1003 y dejar eso escrito como si fuera un resultado.
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'tgate-home-'));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'tgate-cont-'));
  fs.mkdirSync(path.join(repo, 'custom-forms', 'backend', 'App.Tests'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'custom-forms', 'backend', 'App.sln'), '');
  fs.writeFileSync(path.join(repo, 'custom-forms', 'backend', 'App.Tests', 'App.Tests.csproj'), '<Project/>');

  const r = require('child_process').spawnSync(
    'bash', [path.join(SCRIPTS, 'test-gate.sh'), repo, '10.2', 'custom-forms'],
    { env: { ...process.env, ...fakeHomeEnv(fakeHome), CLAUDE_CODE_SESSION_ID: 'tgate-none', TYCON_GUIDES_DIR: ARNES_BAJO_PRUEBA }, encoding: 'utf8' }
  );

  assert.equal(r.status, 4, `esperaba el freno, salió ${r.status}\n${r.stderr}`);
  assert.match(r.stderr, /FRENADO|no tiene .*proyecto/i, 'el freno dice por qué');
  const art = JSON.parse(fs.readFileSync(path.join(repo, '.advisors', 'tests-result.json'), 'utf8'));
  assert.equal(art.halted, true);
  assert.equal(art.suite_green, false, 'un freno jamás se lee como verde');

  fs.rmSync(repo, { recursive: true, force: true });
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

// ─────────────────────────────────────────────────────────────────────────────
// suite-freshness — ¿el verde de la suite completa sigue midiendo ESTE código?
// (Un verde del Step 4 puede quedar stale tras iteraciones de fixes; step-07b lo chequea al converger.)
// ─────────────────────────────────────────────────────────────────────────────
const suiteFreshness = require(path.join(SCRIPTS, 'lib', 'suite-freshness.js'));

function mkGitRepo(files) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sfresh-'));
  const g = (args) => require('child_process').execFileSync('git', ['-C', tmp, ...args],
    { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
  g(['init', '-q']);
  g(['config', 'user.email', 'test@tycon.local']);
  g(['config', 'user.name', 'tycon-tests']);
  for (const [rel, body] of Object.entries(files || {})) {
    fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true });
    fs.writeFileSync(path.join(tmp, rel), body);
  }
  return { tmp, g };
}

test('suite-freshness: el hash es estable, cambia con el CÓDIGO y NO con docs ni commits', () => {
  const { tmp, g } = mkGitRepo({
    'src/App/Repo.cs': 'class Repo {}',
    'docs/story.md': '# story',
  });
  const a = suiteFreshness.codeState(tmp);
  assert.equal(a.git, true);
  assert.equal(a.code_files, 1, 'sólo el .cs cuenta como código');
  assert.equal(suiteFreshness.codeState(tmp).state_hash, a.state_hash, 'mismo estado → mismo hash');

  // Editar DOCUMENTACIÓN no invalida el verde: la suite no la ejecuta.
  fs.writeFileSync(path.join(tmp, 'docs/story.md'), '# story v2 con más texto');
  assert.equal(suiteFreshness.codeState(tmp).state_hash, a.state_hash, 'un .md no cambia la huella');

  // 🔴 La propiedad que justifica hashear index+working tree y NO comparar contra HEAD:
  // add + commit SIN tocar código deja la huella IGUAL. (Contra HEAD, cada commit de la
  // story dispararía un stale falso y una suite completa de más — justo lo que la regla 2
  // de test-execution-discipline prohíbe pagar al pedo.)
  g(['add', '-A']);
  assert.equal(suiteFreshness.codeState(tmp).state_hash, a.state_hash, 'git add no cambia la huella');
  g(['commit', '-q', '-m', 'story']);
  assert.equal(suiteFreshness.codeState(tmp).state_hash, a.state_hash, 'git commit tampoco');

  // Editar CÓDIGO sí — incluidos los tests.
  fs.writeFileSync(path.join(tmp, 'src/App/Repo.cs'), 'class Repo { /* fix iter 2 */ }');
  const b = suiteFreshness.codeState(tmp);
  assert.notEqual(b.state_hash, a.state_hash, 'un .cs editado cambia la huella');

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('suite-freshness: la huella se mide SIEMPRE desde la raíz del repo — subdir y raíz dan el mismo hash (pase adversarial 2026-08-28)', () => {
  // test-gate.sh reasigna $REPO al subdir del alcance (`mcp/`). Si el artefacto se midiera desde ahí y el check del
  // step-07b desde la raíz, daría STALE falso SIEMPRE en repos con alcance de subcarpeta = una suite completa extra
  // por story sin un solo cambio. Por eso la huella se mide desde la raíz en los dos lados.
  const { tmp } = mkGitRepo({
    'apinetcore/Api/Svc.cs': 'class Svc {}',
    'mcp/src/a.ts': 'export const a = 1;',
  });
  const desdeRaiz = suiteFreshness.codeState(tmp);
  const desdeSubdir = suiteFreshness.codeState(path.join(tmp, 'mcp'));
  assert.equal(desdeSubdir.state_hash, desdeRaiz.state_hash, 'mismo frame: el subdir no cambia la huella');
  assert.equal(desdeRaiz.code_files, 2);

  // El ciclo del bug: artefacto grabado "desde el subdir" (como hace test-gate con scope) →
  // check desde la raíz tiene que dar FRESCO, no el falso stale sistemático.
  const art = path.join(tmp, '.advisors', 'tests-result.json');
  fs.mkdirSync(path.dirname(art), { recursive: true });
  fs.writeFileSync(art, JSON.stringify({ ts: 't', suite_green: true, code_state: desdeSubdir }));
  const chk = require('child_process').spawnSync('node',
    [path.join(SCRIPTS, 'lib', 'suite-freshness.js'), 'check', tmp], { encoding: 'utf8' });
  assert.equal(chk.status, 0, `esperaba FRESCO:\n${chk.stdout}${chk.stderr}`);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('suite-freshness: un cambio SOLO en un manifest (.csproj/.sql) también invalida el verde', () => {
  const { tmp } = mkGitRepo({ 'src/App/App.csproj': '<Project/>', 'src/App/Repo.cs': 'class R {}' });
  const a = suiteFreshness.codeState(tmp);
  assert.equal(a.code_files, 2, 'el .csproj cuenta: un bump de PackageReference cambia el resultado de la suite');
  fs.writeFileSync(path.join(tmp, 'src/App/App.csproj'), '<Project><ItemGroup/></Project>');
  assert.notEqual(suiteFreshness.codeState(tmp).state_hash, a.state_hash);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('suite-freshness: sin git no inventa una huella — dice git:false y el check da SIN DATOS', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sfresh-nogit-'));
  fs.writeFileSync(path.join(tmp, 'a.cs'), 'class A {}');
  const s = suiteFreshness.codeState(tmp);
  assert.equal(s.git, false);
  assert.equal(s.state_hash, null, 'nunca un hash inventado: un fresco falso es peor que no saber');
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('suite-freshness check: el ciclo completo de step-07b por el CLI de verdad (fresco → stale → sin datos)', () => {
  const { tmp } = mkGitRepo({ 'src/App/Repo.cs': 'class Repo {}' });
  const check = () => require('child_process').spawnSync('node',
    [path.join(SCRIPTS, 'lib', 'suite-freshness.js'), 'check', tmp], { encoding: 'utf8' });

  // Sin artefacto → 6 (no hay corrida que validar; el DoD checker sigue de red).
  assert.equal(check().status, 6);

  // Artefacto verde con la huella actual (lo que escribe test-gate.sh al cerrar) → 0 FRESCO.
  const art = path.join(tmp, '.advisors', 'tests-result.json');
  fs.mkdirSync(path.dirname(art), { recursive: true });
  const writeArt = (extra) => fs.writeFileSync(art, JSON.stringify({
    ts: '2026-08-28T00:00:00Z', suite_green: true,
    code_state: suiteFreshness.codeState(tmp), ...extra,
  }));
  writeArt();
  let r = check();
  assert.equal(r.status, 0, `esperaba FRESCO:\n${r.stdout}${r.stderr}`);
  assert.match(r.stdout, /FRESCO/);

  // Fix de iteración 2 → 5 STALE, y el mensaje dice qué hacer.
  fs.writeFileSync(path.join(tmp, 'src/App/Repo.cs'), 'class Repo { /* T12 endurecido */ }');
  r = check();
  assert.equal(r.status, 5, 'código cambiado tras el verde → STALE');
  assert.match(r.stdout, /re-correr test-gate/);

  // Un verde viejo sin code_state (corrida anterior a este control) → 6, no un veredicto inventado.
  writeArt({ code_state: undefined });
  assert.equal(check().status, 6);

  // Una corrida en ROJO no se "valida por frescura": lo que corresponde es correr el gate.
  writeArt({ suite_green: false });
  assert.equal(check().status, 6);

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('test-gate.sh: el artefacto registra code_state (la huella que step-07b compara)', () => {
  // Fixture node-test CON git: el gate corre la suite y la huella queda escrita con git:true.
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'tgate-home-'));
  const { tmp } = mkGitRepo({
    'package.json': '{"name":"m","version":"1.0.0","scripts":{"test":"node --test"}}',
    'tests/ok.test.js': "const {test}=require('node:test');test('ok',()=>{});",
  });
  const r = runTestGate(tmp, '1.8', fakeHome);
  assert.equal(r.status, 0, `esperaba verde, salió ${r.status}\n${r.stdout}\n${r.stderr}`);
  const art = JSON.parse(fs.readFileSync(path.join(tmp, '.advisors', 'tests-result.json'), 'utf8'));
  assert.equal(art.code_state.git, true, 'la corrida deja su huella de código');
  assert.match(art.code_state.state_hash, /^[0-9a-f]{64}$/);
  // Y el check inmediato da FRESCO: gate → check es exactamente la secuencia del cierre.
  const chk = require('child_process').spawnSync('node',
    [path.join(SCRIPTS, 'lib', 'suite-freshness.js'), 'check', tmp], { encoding: 'utf8' });
  assert.equal(chk.status, 0, `gate recién corrido tiene que dar FRESCO:\n${chk.stdout}${chk.stderr}`);
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

// La segunda mitad (los pasos de una ejecución y su cierre) está en unit-steps-and-closure.test.js.
