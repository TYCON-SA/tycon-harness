#!/usr/bin/env node
'use strict';
/**
 * topics.test.js — los temas que el arnés reconoce, por tecnología (@story-9.4).
 *
 * Una lista cerrada de temas (base de datos, permisos, dependencias, pagos, pantalla, tamaño, carpeta), los detectores
 * del núcleo y los que suman los paquetes, la lista de un repo (qué temas puede elegir y qué terminaciones no mira) y los
 * hallazgos de un cambio. Nadie la usa todavía en la corrida: lo verifica T20.
 *
 * Los paquetes que viajan en la capa del equipo no están en la copia pública: sus casos se saltean como «NO MEDIDO» y
 * corren con un paquete de prueba que hace lo mismo; en el árbol armado se miden también los reales.
 *
 * stable-data: repos de git y carpetas de paquetes en temporales propias de cada prueba; nunca toca el repo real ni la
 * casa del dev.
 * Correr: node --test skills/tycon-pipeline/scripts/tests/topics.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const RAIZ = path.join(SCRIPTS, '..', '..', '..');
const TOPICS_JS = path.join(SCRIPTS, 'lib', 'topics.js');
const T = () => require(TOPICS_JS);
const SS = () => require(path.join(SCRIPTS, 'lib', 'source-signals.js'));
const packsLib = () => require(path.join(SCRIPTS, 'lib', 'packs.js'));
const ui = () => require(path.join(SCRIPTS, 'lib', 'ui-signal.js'));
const brake = () => require(path.join(SCRIPTS, 'lib', 'save-brake.js'));
const SID = 'ses-temas';

// ── el laboratorio ──────────────────────────────────────────────────────────────────────────────────────────────────
const GIT_ENV = { GIT_AUTHOR_NAME: 'p', GIT_AUTHOR_EMAIL: 'p@example.com', GIT_COMMITTER_NAME: 'p', GIT_COMMITTER_EMAIL: 'p@example.com' };
function sh(dir, ...args) {
  const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: { ...process.env, ...GIT_ENV } });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}
const tmp = (t, pre) => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), pre)));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
};
function escribir(d, r, c = 'x\n') {
  const f = path.join(d, r);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, c);
  return f;
}
/** Un repo de git con los archivos de `base` en `main`, con `nombre` como carpeta. */
function repo(t, base = {}, nombre = 'app') {
  const d = path.join(tmp(t, `temas-${nombre}-`), nombre);
  fs.mkdirSync(d);
  sh(d, 'init', '-q', '-b', 'main');
  escribir(d, 'LEEME.md', 'hola\n');
  for (const [r, c] of Object.entries(base)) escribir(d, r, c);
  sh(d, 'add', '-A');
  sh(d, 'commit', '-q', '-m', 'base');
  return d;
}
/** Variables de entorno de la prueba, devueltas como estaban al terminar. */
function conEnv(t, vars) {
  const antes = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(vars)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  t.after(() => { for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
}
/**
 * Una carpeta de paquetes de juguete: `{ nombre: { shortPathSignals?, topics?, topicSignals? } }`. Su revisor usa una
 * condición de detección, como los del stack: sin las banderas, el paquete sería inválido.
 */
function paquetes(t, defs) {
  const dir = tmp(t, 'temas-packs-');
  for (const [nombre, extra] of Object.entries(defs)) {
    fs.mkdirSync(path.join(dir, nombre, 'agents'), { recursive: true });
    fs.writeFileSync(path.join(dir, nombre, 'agents', `rev-${nombre}.md`), `---\nname: rev-${nombre}\n---\n# rev-${nombre}\n`);
    fs.writeFileSync(path.join(dir, nombre, 'pack.json'), JSON.stringify({ name: nombre, description: 'paquete de la prueba',
      reviewers: [{ agent: `rev-${nombre}`, group: 'base', when: { detection: 'csModified' }, surface: { paths: ['**/*.cs'] }, depth: 'lean', prefixes: [nombre.slice(0, 3).toUpperCase()] }],
      ...extra }));
  }
  return dir;
}
/** Los paquetes que activa la organización: todos los instalados (la máquina del dev puede decir otra cosa). */
function organizacion(t) {
  conEnv(t, { TYCON_PACKS_DEFAULT: 'all' });
  packsLib().resetCache();
}
const sinPaquetes = (t) => paquetes(t, {});
const arch = (file, repoName = 'app', borrada = false) => ({ repo: repoName, file, borrada });
const renglon = (file, texto, { line = 1, borrada = false, repoName = 'app' } = {}) => ({ repo: repoName, file, line, borrada, texto });
/** Los hallazgos de un tema, como `archivo[:renglón]`. */
const de = (r, topic) => r.hits.filter((h) => h.topic === topic).map((h) => (h.line ? `${h.file}:${h.line}` : h.file));
const fila = (cat, id) => cat.topics.find((x) => x.id === id);

// el detector de pagos por ruta del paquete .NET del equipo, con su forma (el real se mide en el árbol armado)
const PAGOS_POR_RUTA = { id: 'pagos-por-ruta', topic: 'payments', files: ['**/*.cs', '**/*.ts', '**/*.tsx'],
  path: '(?:(?:^|[/_.-])(?:[Pp]agos?|[Cc]obros?|[Cc]obranzas?|[Ff]acturas?|[Ff]acturaci[oó]n|[Pp]ayments?|[Bb]illing|[Ii]nvoices?|[Cc]heckout)|(?<=[a-z])(?:Pagos?|Cobros?|Cobranzas?|Facturas?|Facturaci[oó]n|Payments?|Billing|Invoices?|Checkout))(?=[/_.-]|[A-Z]|$)',
  says: 'una ruta de pagos o facturación' };
// la consulta a la base de datos dentro de un .cs, con la misma forma que la del paquete .NET del equipo
const CONSULTA_SQL = { id: 'consulta-sql', topic: 'database', files: ['**/*.cs'],
  pattern: '["\'`]\\s*(?:(?:SELECT|select)\\b[^"\'`]*?\\b(?:FROM|from)\\b|(?:INSERT|insert)\\s+(?:INTO|into)\\b|(?:UPDATE|update)\\s+[\\w.\\[\\]]+\\s+(?:SET|set)\\b|(?:DELETE|delete)\\s+(?:FROM|from)\\b|(?:MERGE|merge)\\b[^"\'`]*?\\b(?:INTO|into|USING|using)\\b|(?:EXEC|exec|EXECUTE|execute)\\s+(?:\\w+\\.\\w+|u?sp_\\w+))|\\bSafeQueryBuilder\\b|\\bnew\\s+SqlCommand\\(|\\.Query<|\\.QueryAsync<|\\.ExecuteAsync\\(|\\.ExecuteScalar\\w*\\(',
  says: 'una consulta a la base de datos' };

const PAQUETE_DEL_EQUIPO = (nombre) => path.join(RAIZ, 'packs', nombre, 'pack.json');
const NO_MEDIDO = (nombre) => `NO MEDIDO: el paquete «${nombre}» viaja en la capa del equipo y no está en esta copia; se mide en el árbol armado`;
/** La entrada `id` de `topicSignals` del paquete real del equipo, o null si el paquete no está en esta copia. */
function delEquipo(nombre, id) {
  const f = PAQUETE_DEL_EQUIPO(nombre);
  if (!fs.existsSync(f)) return null;
  const e = (JSON.parse(fs.readFileSync(f, 'utf8')).topicSignals || []).find((x) => x.id === id);
  assert.ok(e, `${nombre} declara ${id} en topicSignals`);
  return e;
}
/** El catálogo de una carpeta de paquetes con un solo paquete `dotnet-prueba` que trae `entradas` en topicSignals. */
function catalogoCon(t, entradas, extensions = ['.cs', '.ts', '.tsx', '.sql']) {
  organizacion(t);
  const packsDir = paquetes(t, { 'dotnet-prueba': { topicSignals: entradas } });
  const c = T().catalog({ extensions, packsDir });
  assert.deepStrictEqual(c.avisos, []);
  return c;
}

// ── la lista de temas ───────────────────────────────────────────────────────────────────────────────────────────────

// 🔴 Falla con: un tema de más o de menos, otro orden, un nombre o un tipo cambiado, o una lista que se puede tocar.
test('T1 Topics_ListaDelNucleo @story-9.4 @ac-1', () => {
  const { TOPICS } = T();
  assert.deepStrictEqual(TOPICS.map((x) => [x.id, x.name, x.kind]), [
    ['database', 'Base de datos', 'content'], ['permissions', 'Permisos', 'content'], ['dependencies', 'Dependencias', 'content'],
    ['payments', 'Pagos', 'content'], ['screen', 'Pantalla', 'content'], ['size', 'Tamaño', 'structural'], ['folder', 'Carpeta', 'structural'],
    // los cinco de lo que marca «delicada» y ningún otro tema cubre
    ['production', 'Producción', 'structural'], ['harness-controls', 'Controles del arnés', 'structural'],
    ['secrets', 'Secretos y cifrado', 'content'], ['concurrency', 'Concurrencia', 'content'], ['declared', 'Declarado por la historia', 'declared'],
  ]);
  assert.ok(Object.isFrozen(TOPICS) && TOPICS.every(Object.isFrozen), 'la lista y cada tema están congelados');
});

// 🔴 Falla con: el tope contado por repo, el tope inclusivo, un hallazgo sin las cuentas, o el tema que corre sin parámetro.
test('T2 Topics_Tamano_MarcaSobreElTope @story-9.4 @ac-2 @ac-13', () => {
  const det = (files, params) => T().detect({ files, lines: [], params });
  const cuatro = ['a.ts', 'b.ts', 'c.ts', 'd.ts'].map((f) => arch(f));
  const r = det(cuatro, { size: { maxFiles: 3 } });
  const h = r.hits.filter((x) => x.topic === 'size');
  assert.strictEqual(h.length, 1);
  assert.match(h[0].texto, /4 de 3/);
  assert.strictEqual(h[0].line, null);
  assert.deepStrictEqual(de(det(cuatro.slice(0, 3), { size: { maxFiles: 3 } }), 'size'), []);
  const dosYDos = [arch('x.ts', 'a'), arch('y.ts', 'a'), arch('x.ts', 'b'), arch('y.ts', 'b')];
  const total = det(dosYDos, { size: { maxFiles: 3 } }).hits.filter((x) => x.topic === 'size');
  assert.strictEqual(total.length, 1, 'cuenta el total de los dos repos');
  assert.match(total[0].texto, /4 de 3/);
  assert.match(total[0].texto, /a: 2/);
  assert.match(total[0].texto, /b: 2/);
  assert.deepStrictEqual(de(det(cuatro, {}), 'size'), [], 'sin el parámetro no corre');
  assert.deepStrictEqual(de(det(cuatro), 'size'), []);
});

// 🔴 Falla con: la carpeta que marca el mismo camino en otro repo, o un glob malo que tira o que da «nada».
test('T3 Topics_Carpeta_MarcaSoloSuRepo @story-9.4 @ac-2 @ac-13', () => {
  const files = [arch('src/billing/x.ts', 'a'), arch('src/billing/x.ts', 'b')];
  const r = T().detect({ files, lines: [], params: { folder: [{ repo: 'a', glob: 'src/billing/**' }] } });
  const h = r.hits.filter((x) => x.topic === 'folder');
  assert.deepStrictEqual(h.map((x) => [x.repo, x.file, x.line]), [['a', 'src/billing/x.ts', null]]);
  for (const glob of ['', '/etc/**', '../x/**']) {
    const malo = T().detect({ files, lines: [], params: { folder: [{ repo: 'a', glob }] } });
    assert.deepStrictEqual(de(malo, 'folder'), [], `«${glob}» no marca`);
    assert.ok(malo.avisos.some((a) => /regla de carpeta rota/.test(a) && a.includes(JSON.stringify(glob))), `«${glob}» es un aviso: ${malo.avisos.join(' | ')}`);
  }
});

// 🔴 Falla con: la regla que nombra el repo con otras mayúsculas, o con el acento en otra forma, que no marca (T-839).
// El nombre del repo sale de la carpeta del clon; la regla lo escribe una persona: en macOS «TYCON-Harness» y
// «tycon-harness» son la misma carpeta, y la regla callada no avisa a nadie.
test('T3b Topics_Carpeta_NombreDelRepoSinMayusculasNiForma @story-9.24', () => {
  const files = [arch('src/billing/x.ts', 'tycon-harness'), arch('src/billing/x.ts', 'Año'.normalize('NFD'))];
  const r = T().detect({ files, lines: [], params: { folder: [{ repo: 'TYCON-Harness', glob: 'src/billing/**' }, { repo: 'año'.normalize('NFC'), glob: 'src/billing/**' }] } });
  assert.deepStrictEqual(r.hits.filter((x) => x.topic === 'folder').map((x) => x.repo).sort(), ['Año'.normalize('NFD'), 'tycon-harness'].sort());
  const otro = T().detect({ files, lines: [], params: { folder: [{ repo: 'tycon-harnes', glob: 'src/billing/**' }] } });
  assert.deepStrictEqual(de(otro, 'folder'), [], 'un nombre distinto sigue sin marcar');
});

// ── los detectores del núcleo ───────────────────────────────────────────────────────────────────────────────────────

// 🔴 Falla con: un tema del núcleo que promete cubrir lo que no mira, o un detector de pagos en el núcleo.
// Cuatro detectores del núcleo marcan como la regla de hoy y no cubren nada: la cobertura no cambia por ellos.
test('T4 Topics_DetectoresDelNucleo_Cobertura @story-9.4 @ac-3 @story-9.26 @ac-6', () => {
  const { CORE_DETECTORS } = T();
  const cubre = (topic) => [...new Set(CORE_DETECTORS.filter((d) => d.topic === topic).flatMap((d) => d.covers))].sort();
  const ids = (topic) => CORE_DETECTORS.filter((d) => d.topic === topic).map((d) => d.id).sort();
  assert.deepStrictEqual(cubre('database'), ['.sql']);
  assert.deepStrictEqual(cubre('dependencies'), ['.cjs', '.cs', '.cshtml', '.go', '.java', '.js', '.jsx', '.kt', '.mjs', '.mts', '.py', '.razor', '.rb', '.svelte', '.ts', '.tsx', '.vue'].sort());
  assert.deepStrictEqual(cubre('screen'), ['.jsx', '.svelte', '.tsx', '.vue']);
  assert.deepStrictEqual(ids('permissions'), ['nombre-de-archivo', 'ruta-de-permisos'], 'la débil y la ruta de permisos');
  assert.deepStrictEqual(cubre('permissions'), [], 'marcan pero no cubren');
  assert.deepStrictEqual(ids('payments'), ['ruta-de-pagos'], 'pagos marca por la ruta, como hoy');
  assert.deepStrictEqual(cubre('payments'), [], 'la ruta de pagos marca pero no cubre');
  assert.deepStrictEqual(ids('dependencies'), ['manifiesto-de-dependencias', 'manifiesto-en-pruebas']);
  assert.deepStrictEqual(ids('database'), ['archivo-de-base', 'migracion-en-pruebas']);
  for (const id of ['ruta-de-permisos', 'ruta-de-pagos', 'manifiesto-en-pruebas', 'migracion-en-pruebas']) {
    const d = CORE_DETECTORS.find((x) => x.id === id);
    assert.deepStrictEqual([d.source, d.tests, d.covers], ['núcleo', true, []], id);
  }
  assert.ok(Object.isFrozen(CORE_DETECTORS));
});

// 🔴 Falla con: una migración en .cs que no marca, o un .md que sí.
test('T5 Topics_BaseDeDatos_SqlYMigraciones @story-9.4 @ac-3 @ac-16', () => {
  const files = ['database/2026_12_06_alta.sql', 'src/Migrations/20261206_Alta.cs', 'drizzle/0003.sql', 'docs/queries.md'].map((f) => arch(f));
  assert.deepStrictEqual(de(T().detect({ files, lines: [] }), 'database'), ['database/2026_12_06_alta.sql', 'src/Migrations/20261206_Alta.cs', 'drizzle/0003.sql']);
});

// 🔴 Falla con: un ecosistema sin su manifiesto o su archivo de bloqueo, o un archivo de código con «package» en el nombre.
test('T6 Topics_Dependencias_PorEcosistema @story-9.4 @ac-3', () => {
  const manifiestos = ['package.json', 'web/package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'src/App/App.csproj',
    'Directory.Packages.props', 'packages.lock.json', 'go.mod', 'go.sum', 'requirements.txt', 'requirements-dev.txt', 'pyproject.toml',
    'poetry.lock', 'Pipfile', 'Pipfile.lock', 'Gemfile', 'Gemfile.lock', 'pom.xml', 'build.gradle', 'build.gradle.kts'];
  const files = [...manifiestos, 'src/package-utils.ts'].map((f) => arch(f));
  assert.deepStrictEqual(de(T().detect({ files, lines: [] }), 'dependencies'), manifiestos);
});

// 🔴 Falla con: pantalla con su propia regla (distinta de la de los controles del cierre), sin leer las carpetas de
// pantalla del repo cuando tiene su carpeta, o sin avisar cuando no la tiene; o una cobertura que cambia con el clon.
test('T7 Topics_Pantalla_ComoUiSignal @story-9.4 @ac-3 @ac-11 @ac-13', (t) => {
  // (a) un repo sin carpetas de pantalla declaradas
  const a = repo(t, { 'src/components/Tabla.tsx': 'x\n', 'src/components/format.ts': 'x\n', 'src/api/clientes.ts': 'x\n' });
  const enA = ['src/components/Tabla.tsx', 'src/components/format.ts', 'src/api/clientes.ts'];
  for (const roots of [{ app: a }, undefined]) {
    const r = T().detect({ files: enA.map((f) => arch(f)), lines: [], roots });
    const esperado = enA.filter((f) => ui().fileTouchesUi(f, roots ? a : null, 'ui', 'app'));
    assert.deepStrictEqual(de(r, 'screen'), esperado, roots ? 'con la carpeta' : 'sin la carpeta');
    assert.ok(esperado.includes('src/components/format.ts'), 'la ruta de componentes marca también sin la carpeta');
    assert.strictEqual(r.avisos.some((x) => /sin el repo, pantalla/.test(x)), !roots);
  }
  // (b) un repo que declara su carpeta de pantalla
  const b = repo(t, { 'web/vistas/lista.ts': 'x\n', '.tycon/advisors.yaml': 'evidence:\n  fe_paths:\n    - web/vistas\n' }, 'portal');
  const conCarpeta = T().detect({ files: [arch('web/vistas/lista.ts', 'portal')], lines: [], roots: { portal: b } });
  assert.deepStrictEqual(de(conCarpeta, 'screen'), ['web/vistas/lista.ts']);
  const sinCarpeta = T().detect({ files: [arch('web/vistas/lista.ts', 'portal')], lines: [] });
  assert.deepStrictEqual(de(sinCarpeta, 'screen'), []);
  assert.ok(sinCarpeta.avisos.some((x) => /sin el repo, pantalla no lee las carpetas de pantalla/.test(x)), sinCarpeta.avisos.join(' | '));
  // (c) la cobertura de pantalla del catálogo es por terminación: la misma con el clon y sin él
  organizacion(t);
  const packsDir = sinPaquetes(t);
  const conClon = fila(T().catalog({ repo: b, packsDir }), 'screen');
  const sinClon = fila(T().catalog({ extensions: ['.md', '.ts', '.yaml'], packsDir }), 'screen');
  assert.deepStrictEqual(conClon, sinClon);
});

// 🔴 Falla con: un archivo de prueba que dispara un tema de contenido (sobre todo los que `isTestFile` no reconoce
// por su carpeta), o `size` que deja de contarlos. Un .sql dentro de las pruebas marca base de datos, como lo marca la
// regla del portón: lo hace su detector propio, `migracion-en-pruebas`, no `archivo-de-base`.
test('T8 Topics_Pruebas_NoMarcan @story-9.4 @ac-4 @story-9.26 @ac-6', (t) => {
  const c = catalogoCon(t, [PAGOS_POR_RUTA, CONSULTA_SQL]);
  const pruebas = ['PagoFacilTest.cs', 'pagos.test.ts', 'tests/db/x.sql', 'src/__tests__/pago.ts', 'Api.Tests/Migrations/x.cs'];
  const files = pruebas.map((f) => arch(f));
  const lines = pruebas.map((f) => renglon(f, 'var q = "SELECT * FROM pagos";'));
  const r = T().detect({ files, lines, catalog: c, params: { size: { maxFiles: 4 } } });
  assert.deepStrictEqual(r.hits.filter((h) => h.topic !== 'size').map((h) => [h.topic, h.detector, h.file, h.line]),
    [['database', 'migracion-en-pruebas', 'tests/db/x.sql', null]], JSON.stringify(r.hits));
  assert.match(r.hits.find((h) => h.topic === 'size').texto, /5 de 4/);
});

// ── los paquetes suman detectores y temas ───────────────────────────────────────────────────────────────────────────

/** Un repo con `origin` y la rama del arreglo, con un renglón nuevo que dispara la señal de rol. */
function repoDelComprobante(t) {
  const d = repo(t, { 'src/servicios/comprobante.ts': 'export const a = 1;\n' });
  const origen = path.join(path.dirname(d), 'origen.git');
  spawnSync('git', ['init', '-q', '--bare', '-b', 'main', origen]);
  sh(d, 'remote', 'add', 'origin', origen);
  sh(d, 'push', '-q', 'origin', 'main');
  sh(d, 'checkout', '-q', '-b', 'fix/el-comprobante');
  escribir(d, 'src/servicios/comprobante.ts', 'export const a = 1;\nexport const b = requireRole("admin");\n');
  return d;
}
/** El freno de guardar sobre el repo `d` con los paquetes de `packsDir`, con una casa nueva: su huella. */
function huellaDelFreno(t, d, packsDir) {
  conEnv(t, { TYCON_PACKS_DIR: packsDir, TYCON_PACKS_DEFAULT: 'all' });
  packsLib().resetCache();
  const h = tmp(t, 'temas-home-');
  const estado = path.join(h, '.claude', '.tycon-pipeline');
  fs.mkdirSync(path.join(estado, 'adhoc'), { recursive: true });
  fs.mkdirSync(path.join(estado, 'active'), { recursive: true });
  const ts = new Date().toISOString();
  const archivo = path.join(estado, 'adhoc', `${SID}.json`);
  fs.writeFileSync(archivo, JSON.stringify({ maxFiles: 8, declaredAt: ts, lastTouch: ts, firmadaEn: ts, reason: 'el comprobante', datos: 'sin-cambio',
    files: [path.join(d, 'src', 'servicios', 'comprobante.ts')], bases: { [d]: { sha: sh(d, 'rev-parse', 'origin/main'), traida: true } } }));
  fs.appendFileSync(path.join(estado, 'gates.log'), `${JSON.stringify({ ts, name: 'adhoc-lane-signed', status: 'ok', destino: SID })}\n`);
  const r = brake().decidir({ command: 'gh pr create --fill', cwd: d, sid: SID, home: h });
  assert.match((r && r.texto) || '', /cambia de dónde sale un dato o quién lo ve/, JSON.stringify(r));
  return JSON.parse(fs.readFileSync(archivo, 'utf8')).frenoDatos.huella;
}

// 🔴 Falla con: una señal con `topic` que no cuenta como detector del tema, o que cambia lo que frena el camino corto.
test('T9 Topics_SenalConTema_DetectorYFrenoIgual @story-9.4 @ac-5 @ac-22', (t) => {
  const senal = { id: 'rol-en-servicio', strength: 'strong', files: ['**/*.ts'], pattern: '\\brequireRole\\(', says: 'un chequeo de rol' };
  const conTema = paquetes(t, { acme: { shortPathSignals: [{ ...senal, topic: 'permissions' }] } });
  const sinTema = paquetes(t, { acme: { shortPathSignals: [senal] } });
  organizacion(t);
  const c = T().catalog({ extensions: ['.ts'], packsDir: conTema });
  assert.deepStrictEqual(c.avisos, []);
  assert.deepStrictEqual(fila(c, 'permissions').covered, ['.ts'], 'la señal con tema cubre sus terminaciones');
  const r = T().detect({ files: [arch('src/servicios/comprobante.ts')], lines: [renglon('src/servicios/comprobante.ts', 'export const b = requireRole("admin");', { line: 2 })], catalog: c });
  assert.deepStrictEqual(r.hits.filter((h) => h.topic === 'permissions').map((h) => [h.detector, h.source, h.file, h.line]), [['rol-en-servicio', 'acme', 'src/servicios/comprobante.ts', 2]]);
  const d = repoDelComprobante(t);
  assert.strictEqual(huellaDelFreno(t, d, conTema), huellaDelFreno(t, d, sinTema), 'el freno frena igual y con la misma huella');
});

// 🔴 Falla con: una entrada rota que rompe el paquete o que cuenta, un `path` compilado con la bandera `i`, un
// detector por ruta que ignora los borrados, o `topicSignals` que llega al freno de datos.
test('T10 Topics_TopicSignals_FormaYAvisos @story-9.4 @ac-6 @ac-13', (t) => {
  organizacion(t);
  const validas = [
    { id: 'consulta', topic: 'database', files: ['**/*.ts'], pattern: '\\bdb\\.query\\(', says: 'una consulta' },
    { id: 'pagos', topic: 'payments', files: ['**/*.cs'], path: '(?:^|/)pagos(?=/)', says: 'una carpeta de pagos' },
  ];
  const rotas = [
    { id: 'sin-tema', files: ['**/*.ts'], pattern: 'x', says: 'x' },
    { id: 'las-dos', topic: 'database', pattern: 'x', path: 'y', says: 'x' },
    { id: 'no-compila', topic: 'database', pattern: '(', says: 'x' },
    { id: 'tema-inexistente', topic: 'mascotas', pattern: 'x', says: 'x' },
    { id: 'tema-estructural', topic: 'size', pattern: 'x', says: 'x' },
  ];
  // las señales del camino corto con `topic` que vienen rotas también avisan (sin aviso, el tema caería en silencio)
  const senalesRotas = [
    { id: 'senal-que-no-compila', strength: 'strong', topic: 'permissions', pattern: '(', says: 'x' },
    { id: 'senal-con-tema-raro', strength: 'strong', topic: 7, pattern: 'x', says: 'x' },
  ];
  const packsDir = paquetes(t, { acme: { topicSignals: [...validas, ...rotas], shortPathSignals: senalesRotas } });
  const instalados = packsLib().cargarPaquetes({ packsDir, banderas: packsLib().BANDERAS });
  assert.strictEqual(instalados.length, 1, 'las entradas rotas no rompen el paquete');
  const c = T().catalog({ extensions: ['.cs', '.ts'], packsDir });
  const deAcme = c.detectors.filter((d) => d.source === 'acme').map((d) => d.id);
  assert.deepStrictEqual(deAcme, ['consulta', 'pagos']);
  for (const r of [...rotas, ...senalesRotas]) assert.ok(c.avisos.some((a) => a.includes('«acme»') && a.includes(`«${r.id}»`)), `${r.id}: ${c.avisos.join(' | ')}`);
  assert.strictEqual(c.avisos.length, rotas.length + senalesRotas.length);
  // el freno de datos no las carga
  conEnv(t, { TYCON_PACKS_DIR: packsDir });
  packsLib().resetCache();
  const cargadas = SS().cargar({ repo: null, packsDir }).senales.map((s) => s.id);
  for (const v of validas) assert.ok(!cargadas.includes(v.id), `${v.id} no llega al freno`);
  // sin la bandera `i`, y el borrado también marca
  const r = T().detect({ files: [arch('Pagos/x.cs'), arch('src/pagos/y.cs'), arch('src/pagos/viejo.cs', 'app', true)], lines: [], catalog: c });
  assert.deepStrictEqual(de(r, 'payments'), ['src/pagos/y.cs', 'src/pagos/viejo.cs']);
});

// 🔴 Falla con: un tema de paquete que no se suma, uno que pisa al núcleo, uno repetido sin aviso o que pierde los
// detectores del segundo, o el recorte de `packs:` del repo que saca el tema.
test('T11 Topics_TemasDePaquete @story-9.4 @ac-7 @ac-9', (t) => {
  organizacion(t);
  const fe = { id: 'facturacion-electronica', name: 'Facturación electrónica', says: 'la factura electrónica' };
  const packsDir = paquetes(t, {
    acme: { topics: [fe, { id: 'database', name: 'Otra base' }, { id: 'Mala_Forma', name: 'x' }, { id: 'sin-nombre', name: ' ' }],
      topicSignals: [{ id: 'cae', topic: 'facturacion-electronica', files: ['**/*.cs'], pattern: '\\bSolicitarCae\\(', says: 'un pedido de CAE' }] },
    zeta: { topics: [{ id: 'facturacion-electronica', name: 'Factura de zeta', says: 'otra' }],
      topicSignals: [{ id: 'servicio-de-facturas', topic: 'facturacion-electronica', files: ['**/*.ts'], pattern: '\\bfacturador\\.', says: 'el servicio de facturas' }] },
  });
  const d = repo(t, { 'src/Factura.cs': 'x\n', 'web/a.ts': 'x\n', '.tycon/advisors.yaml': 'packs: []\n' });
  const c = T().catalog({ repo: d, packsDir });
  const f = fila(c, 'facturacion-electronica');
  assert.ok(f, 'el tema del paquete se suma aunque el repo diga packs: []');
  assert.deepStrictEqual([f.name, f.kind, f.source], ['Facturación electrónica', 'content', 'acme']);
  assert.deepStrictEqual(f.covered, ['.cs', '.ts'], 'los detectores de los dos paquetes se suman al tema');
  assert.strictEqual(fila(c, 'database').name, 'Base de datos', 'un tema del paquete no pisa al del núcleo');
  assert.ok(c.avisos.some((a) => a.includes('«acme»') && a.includes('«database»')), c.avisos.join(' | '));
  for (const id of ['Mala_Forma', 'sin-nombre']) {
    assert.ok(c.avisos.some((a) => a.includes('«acme»') && a.includes(`«${id}»`)), `${id}: ${c.avisos.join(' | ')}`);
    assert.ok(!c.topics.some((x) => x.id === id), `${id} no se suma`);
  }
  assert.ok(c.avisos.some((a) => a.includes('«zeta»') && a.includes('«facturacion-electronica»')), c.avisos.join(' | '));
  assert.strictEqual(c.topics.filter((x) => x.id === 'facturacion-electronica').length, 1);
});

// ── la lista para un repo ───────────────────────────────────────────────────────────────────────────────────────────

// 🔴 Falla con: un tema que dice cubrir lo que no mira, uno sin detector que se puede elegir, o `not-applicable` para
// un repo con código.
test('T13 Topics_Catalog_Estados @story-9.4 @ac-10 @ac-20', (t) => {
  organizacion(t);
  const conPagos = paquetes(t, { 'dotnet-prueba': { topicSignals: [{ ...PAGOS_POR_RUTA, files: ['**/*.cs'] }] } });
  const vacio = sinPaquetes(t);
  const dotnet = repo(t, { 'src/Program.cs': 'x\n', 'web/app.ts': 'x\n', 'db/alta.sql': 'x\n' }, 'dotnet');
  const c = T().catalog({ repo: dotnet, packsDir: conPagos });
  assert.deepStrictEqual(c.avisos, []);
  const pagos = fila(c, 'payments');
  assert.deepStrictEqual([pagos.state, pagos.selectable, pagos.covered, pagos.missing], ['partial', true, ['.cs'], ['.sql', '.ts']]);
  assert.match(pagos.says, /no miro \.sql, \.ts/);
  const pantalla = fila(c, 'screen');
  assert.deepStrictEqual([pantalla.state, pantalla.selectable, pantalla.says], ['not-applicable', false, 'tu repo no tiene archivos de este tema']);
  for (const id of ['size', 'folder']) assert.deepStrictEqual([fila(c, id).state, fila(c, id).selectable], ['covered', true]);
  // Go sin paquetes: pagos sin detector, no se elige
  const go = repo(t, { 'main.go': 'package main\n' }, 'servicio');
  const enGo = fila(T().catalog({ repo: go, packsDir: vacio }), 'payments');
  assert.deepStrictEqual([enGo.state, enGo.selectable, enGo.says], ['none', false, 'sin detector para tu tecnología']);
  // .NET sin paquetes: nunca «cubierto» por defecto
  const sinPaq = T().catalog({ repo: dotnet, packsDir: vacio });
  assert.deepStrictEqual([fila(sinPaq, 'database').state, fila(sinPaq, 'database').covered, fila(sinPaq, 'database').missing], ['partial', ['.sql'], ['.cs', '.ts']]);
  for (const id of ['permissions', 'payments']) assert.deepStrictEqual([fila(sinPaq, id).state, fila(sinPaq, id).selectable], ['none', false], id);
  // PHP: tiene código y no hay detector de sus manifiestos
  const php = repo(t, { 'index.php': '<?php\n' }, 'tienda');
  const dep = fila(T().catalog({ repo: php, packsDir: vacio }), 'dependencies');
  assert.deepStrictEqual([dep.state, dep.selectable, dep.missing], ['none', false, ['.php']]);
});

// 🔴 Falla con: una lista distinta con el clon y sin él (el sitio de la organización no tiene clon).
test('T14 Topics_Catalog_ConTerminaciones @story-9.4 @ac-11', (t) => {
  organizacion(t);
  const packsDir = paquetes(t, { 'dotnet-prueba': { topicSignals: [{ ...PAGOS_POR_RUTA, files: ['**/*.cs'] }] } });
  const d = repo(t, { 'src/Program.cs': 'x\n', 'web/app.ts': 'x\n', 'db/alta.sql': 'x\n' });
  const conClon = T().catalog({ repo: d, packsDir });
  const sinClon = T().catalog({ extensions: ['.cs', '.md', '.sql', '.ts'], packsDir });
  assert.deepStrictEqual(sinClon.topics, conClon.topics);
});

// ── la línea de comandos ────────────────────────────────────────────────────────────────────────────────────────────
function cli(t, args, env = {}) {
  return spawnSync(process.execPath, [TOPICS_JS, ...args], { encoding: 'utf8', env: { ...process.env, TYCON_PACKS_DEFAULT: 'all', ...env } });
}

// 🔴 Falla con: una lista o un hallazgo que sale 0 sin medir (git roto, paquete roto, un archivo que no se lee), o
// `catalog` que devuelve una lista en lugar de tirar.
test('T15 Topics_Cli_ListYDetect @story-9.4 @ac-12 @ac-14 @ac-21', (t) => {
  const packsDir = paquetes(t, { 'dotnet-prueba': { topicSignals: [{ ...PAGOS_POR_RUTA, files: ['**/*.cs'] }] } });
  const d = repo(t, { 'src/Program.cs': 'x\n' }, 'cobros-app');
  const env = { TYCON_PACKS_DIR: packsDir };
  const lista = cli(t, ['list', '--repo', d], env);
  assert.strictEqual(lista.status, 0, lista.stderr);
  assert.match(lista.stdout, /Pagos/);
  assert.match(lista.stdout, /Base de datos/);
  const json = cli(t, ['list', '--repo', d, '--json'], env);
  assert.strictEqual(json.status, 0, json.stderr);
  assert.strictEqual(JSON.parse(json.stdout).topics.find((x) => x.id === 'payments').state, 'covered');
  // un cambio: un archivo de pagos nuevo y uno seguido que cambió
  escribir(d, 'src/pagos/Cobranzas.cs', 'class C {}\n');
  escribir(d, 'src/Program.cs', 'x\ny\n');
  const det = cli(t, ['detect', '--repo', d, '--base', 'main', '--json'], env);
  assert.strictEqual(det.status, 0, det.stderr);
  const hits = JSON.parse(det.stdout).hits;
  assert.deepStrictEqual(hits.filter((h) => h.topic === 'payments').map((h) => [h.repo, h.file]), [['cobros-app', 'src/pagos/Cobranzas.cs']]);
  assert.strictEqual(cli(t, ['detect', '--repo', d, '--base', 'main'], env).status, 0);
  // git roto
  const noGit = tmp(t, 'temas-sin-git-');
  for (const args of [['list', '--repo', noGit], ['detect', '--repo', noGit, '--base', 'main'], ['detect', '--repo', d, '--base', 'no-existe']]) {
    const r = cli(t, args, env);
    assert.strictEqual(r.status, 2, `${args.join(' ')}: ${r.stdout}${r.stderr}`);
    assert.match(r.stdout + r.stderr, /no medido/);
  }
  // un paquete roto
  const roto = tmp(t, 'temas-roto-');
  fs.mkdirSync(path.join(roto, 'malo'));
  fs.writeFileSync(path.join(roto, 'malo', 'pack.json'), '{ esto no es json');
  const conRoto = cli(t, ['list', '--repo', d], { TYCON_PACKS_DIR: roto });
  assert.strictEqual(conRoto.status, 2);
  assert.match(conRoto.stdout + conRoto.stderr, /no medido/);
  // `catalog` como función tira con git roto
  organizacion(t);
  assert.throws(() => T().catalog({ repo: noGit, packsDir }), /git/);
  // un archivo nuevo que no se puede leer
  const ilegible = escribir(d, 'src/Secreto.cs', 'x\n');
  fs.chmodSync(ilegible, 0o000);
  // devolverle el permiso antes de borrar la carpeta (si ya no está, no hay nada que devolver)
  t.after(() => { try { fs.chmodSync(ilegible, 0o644); } catch (_) { /* la carpeta ya se borró */ } });
  if ((() => { try { fs.readFileSync(ilegible); return true; } catch (_) { return false; } })()) { t.diagnostic('NO MEDIDO: el usuario de la prueba lee archivos sin permiso (root)'); return; }
  const r = cli(t, ['detect', '--repo', d, '--base', 'main'], env);
  assert.strictEqual(r.status, 2);
  assert.match(r.stdout + r.stderr, /src\/Secreto\.cs/);
  const cambio = T().changeFromGit({ repo: d, base: 'main' });
  const conAviso = T().detect({ ...cambio, catalog: T().catalog({ repo: d, packsDir }) });
  assert.ok(conAviso.avisos.some((a) => /no medido/.test(a) && a.includes('src/Secreto.cs')), conAviso.avisos.join(' | '));
});

// ── los casos de la épica ───────────────────────────────────────────────────────────────────────────────────────────
const PAGOS_SI = ['src/pagos/Cobranzas.cs', 'src/PagoFacil.cs', 'src/pago/x.cs', 'src/cobro/x.cs', 'src/cobros/x.cs', 'src/cobranza/x.cs',
  'src/cobranzas/x.cs', 'src/factura/x.cs', 'src/facturas/x.cs', 'src/facturacion/x.cs', 'src/facturación/x.cs', 'src/payment/x.cs',
  'src/payments/x.cs', 'src/billing/x.cs', 'src/invoice/x.cs', 'src/invoices/x.cs', 'src/checkout/x.cs', 'src/CuentaPago.cs', 'src/pago_web.ts'];
const PAGOS_NO = ['src/Pagina.cs', 'Apagado.cs', 'PagoFacilTest.cs', 'Repagination.cs', 'Pagoda.cs'];
function casosDePagos(t, entrada) {
  const c = catalogoCon(t, [entrada]);
  const r = T().detect({ files: [...PAGOS_SI, ...PAGOS_NO].map((f) => arch(f)), lines: [], catalog: c });
  assert.deepStrictEqual(de(r, 'payments'), PAGOS_SI);
}

// 🔴 Falla con: un nombre en castellano que no marca, o una palabra que sigue en minúscula (`Pagoda`) que sí.
test('T16 Topics_Pagos_Dotnet_Castellano @story-9.4 @ac-15 @ac-18', (t) => {
  casosDePagos(t, PAGOS_POR_RUTA);
  const real = delEquipo('bizuit', 'pagos-por-ruta');
  if (!real) { t.diagnostic(NO_MEDIDO('bizuit')); return; }
  casosDePagos(t, real);
});

const SQL_SI = ['var q = "SELECT * FROM c WHERE id = @id";', 'var q = "insert into c values (@a)";', 'using var cmd = new SqlCommand(q);',
  'var r = await cn.QueryAsync<Cliente>(sql);'];
const SQL_NO = ['// select the user', 'UpdateCliente(c);', 'var t = "merge request";', 'var t = "select an option";', 'ctx.Execute(cmd);'];
function casosDeConsulta(t, entrada) {
  const c = catalogoCon(t, [entrada]);
  const lines = [...SQL_SI, ...SQL_NO].map((texto, i) => renglon('src/Repo.cs', texto, { line: i + 1 }));
  lines.push(renglon('src/Repo.cs', 'var q = "SELECT * FROM c";', { line: 40, borrada: true }));
  const r = T().detect({ files: [arch('src/Repo.cs')], lines, catalog: c });
  assert.deepStrictEqual(r.hits.filter((h) => h.topic === 'database' && h.detector === 'consulta-sql').map((h) => h.line), [1, 2, 3, 4, 40]);
}

// 🔴 Falla con: una consulta nueva que no marca, un comentario o un método `Update…` que sí, o sacar una consulta que no
// cuenta como tocar la base.
test('T17 Topics_BaseDeDatos_Dotnet_Consulta @story-9.4 @ac-16 @ac-18', (t) => {
  casosDeConsulta(t, CONSULTA_SQL);
  const real = delEquipo('bizuit', 'consulta-sql');
  if (!real) { t.diagnostic(NO_MEDIDO('bizuit')); return; }
  casosDeConsulta(t, real);
});

// 🔴 Falla con: `author` que se toma por permisos (el falso positivo de `auth`), o un nombre en castellano que no marca.
// `author` marca permisos por la ruta («auth»), como la regla de hoy: lo marca la ruta de permisos, no la débil, que
// sigue sin confundirlo.
test('T18 Topics_Permisos_NoConfundeAuthor @story-9.4 @ac-17 @story-9.26 @ac-6', () => {
  const files = ['AuthorCard.tsx', 'src/authors/list.ts', 'Autorizacion.cs', 'RolUsuario.ts', 'PermisosTab.tsx'].map((f) => arch(f));
  const r = T().detect({ files, lines: [] });
  assert.deepStrictEqual(de(r, 'permissions'), ['AuthorCard.tsx', 'src/authors/list.ts', 'Autorizacion.cs', 'RolUsuario.ts', 'PermisosTab.tsx']);
  const porDetector = (id) => r.hits.filter((h) => h.topic === 'permissions' && h.detector === id).map((h) => h.file);
  assert.deepStrictEqual(porDetector('ruta-de-permisos'), ['AuthorCard.tsx', 'src/authors/list.ts']);
  assert.deepStrictEqual(porDetector('nombre-de-archivo'), ['Autorizacion.cs', 'RolUsuario.ts', 'PermisosTab.tsx']);
});

// ── lo que marca la regla de hoy y los demás detectores dejan afuera (@story-9.26) ─────────────────────────────────

// 🔴 Falla con: `auth`, `security` o `payment` en la ruta que no marca (también en una prueba o en un .md), o un
// hallazgo con otro texto que la ruta.
test('T4 Topics_RutaDePermisosYPagos_ComoHoy @story-9.26 @ac-4', () => {
  const files = ['src/AuthorCard.tsx', 'docs/security.md', 'tests/auth.test.ts', 'src/payment/Cobro.ts', 'src/Pagina.ts'].map((f) => arch(f));
  const r = T().detect({ files, lines: [] });
  const vistos = (topic, id) => r.hits.filter((h) => h.topic === topic && h.detector === id).map((h) => [h.file, h.texto]);
  assert.deepStrictEqual(vistos('permissions', 'ruta-de-permisos'),
    [['src/AuthorCard.tsx', 'src/AuthorCard.tsx'], ['docs/security.md', 'docs/security.md'], ['tests/auth.test.ts', 'tests/auth.test.ts']]);
  assert.deepStrictEqual(vistos('payments', 'ruta-de-pagos'), [['src/payment/Cobro.ts', 'src/payment/Cobro.ts']]);
  assert.deepStrictEqual(r.hits.filter((h) => h.file === 'src/Pagina.ts'), [], 'una ruta sin las palabras no marca');
  // la misma expresión que la regla de hoy, letra por letra
  const RP = require(path.join(SCRIPTS, 'lib', 'risk-paths.js'));
  for (const f of files) {
    const hoy = RP.RE_RUTA_SENSIBLE.test(f.file) && !/crypto|secret|credential/i.test(f.file);
    assert.strictEqual(r.hits.some((h) => ['permissions', 'payments'].includes(h.topic) && /^ruta-de-/.test(h.detector) && h.file === f.file), hoy, f.file);
  }
});

// 🔴 Falla con: un manifiesto o una migración dentro de una carpeta de pruebas que no marca, uno que marca dos veces, o
// un archivo de bloqueo en pruebas que marca (la regla de hoy no los mira).
test('T5 Topics_PruebasConManifiestoOMigracion @story-9.26 @ac-5', () => {
  const files = ['tests/package.json', 'e2e/package.json', 'tests/fixtures/alta.sql', 'db/seed.test.sql', 'tests/drizzle/meta/_journal.json',
    'package.json', 'tests/yarn.lock', 'tests/fixtures/notas.md'].map((f) => arch(f));
  const r = T().detect({ files, lines: [] });
  const vistos = (topic) => r.hits.filter((h) => h.topic === topic).map((h) => [h.file, h.detector, h.texto]);
  assert.deepStrictEqual(vistos('dependencies'), [
    ['tests/package.json', 'manifiesto-en-pruebas', 'tests/package.json'],
    ['e2e/package.json', 'manifiesto-en-pruebas', 'e2e/package.json'],
    ['package.json', 'manifiesto-de-dependencias', 'package.json'],
  ]);
  assert.deepStrictEqual(vistos('database'), [
    ['tests/fixtures/alta.sql', 'migracion-en-pruebas', 'tests/fixtures/alta.sql'],
    ['db/seed.test.sql', 'migracion-en-pruebas', 'db/seed.test.sql'],
    ['tests/drizzle/meta/_journal.json', 'migracion-en-pruebas', 'tests/drizzle/meta/_journal.json'],
  ]);
  // lo que no es prueba lo sigue marcando el detector de siempre, y el de pruebas no lo mira
  const fuera = T().detect({ files: [arch('db/alta.sql'), arch('drizzle/0001.sql')], lines: [] });
  assert.deepStrictEqual(fuera.hits.map((h) => [h.file, h.detector]), [['db/alta.sql', 'archivo-de-base'], ['drizzle/0001.sql', 'archivo-de-base']]);
});

// 🔴 Falla con: un detector nuevo que cubre alguna terminación, y con eso cambia el estado de un tema en el catálogo.
test('T6 Topics_Catalogo_SinCambioDeEstado @story-9.26 @ac-4', (t) => {
  organizacion(t);
  const c = T().catalog({ extensions: ['.cs', '.csproj', '.sql', '.json', '.md'], packsDir: sinPaquetes(t) });
  assert.deepStrictEqual(c.avisos, []);
  // los estados medidos sin los cuatro detectores que copian la regla de hoy
  assert.deepStrictEqual(c.topics.map((x) => [x.id, x.state, x.covered, x.missing]), [
    ['database', 'partial', ['.sql'], ['.cs']], ['permissions', 'none', [], ['.cs', '.sql']], ['dependencies', 'covered', ['.cs'], []],
    ['payments', 'none', [], ['.cs', '.sql']], ['screen', 'not-applicable', [], []], ['size', 'covered', [], []], ['folder', 'covered', [], []],
    ['production', 'covered', [], []], ['harness-controls', 'covered', [], []], ['secrets', 'covered', ['.cs', '.sql'], []],
    ['concurrency', 'covered', ['.cs'], []], ['declared', 'covered', [], []],
  ]);
});

// ── los paquetes que trae esta historia ─────────────────────────────────────────────────────────────────────────────
/** Los detectores de tema de un pack.json real (sin cargar sus revisores): `{ detectores, avisos }`. */
function detectoresDe(archivo, nombre) {
  const json = JSON.parse(fs.readFileSync(archivo, 'utf8'));
  return T().packDetectors({ nombre, senales: json.shortPathSignals || [], temas: json.topics || [], detectoresDeTema: json.topicSignals || [] });
}
function disparaUno(lista, topic, archivo, si, no) {
  const c = { topics: T().TOPICS, detectors: lista, avisos: [] };
  const lineas = [...si, ...no].map((texto, i) => renglon(archivo, texto, { line: i + 1 }));
  const marcados = T().detect({ files: [arch(archivo)], lines: lineas, catalog: c }).hits.filter((h) => h.topic === topic && h.line).map((h) => h.line);
  assert.deepStrictEqual(marcados, si.map((_, i) => i + 1), `${topic} en ${archivo}`);
}
const conTema = (d, topic) => d.detectores.filter((x) => x.topic === topic && x.kind === 'signal').map((x) => x.id).sort();

// 🔴 Falla con: un paquete sin sus detectores, uno inválido, la migración que borra datos como tema, una palabra sin borde
// (`context(` como `text(`, `multiselect(` como `select(`), o pagos en Go.
test('T19 Topics_PaquetesPublicados_DeclaranSusDetectores @story-9.4 @ac-18', (t) => {
  const go = detectoresDe(path.join(RAIZ, 'packs', 'go', 'pack.json'), 'go');
  assert.deepStrictEqual(go.avisos, []);
  assert.deepStrictEqual(conTema(go, 'permissions'), ['autorizacion', 'filtro-por-usuario', 'usuario-del-contexto']);
  assert.ok(!go.detectores.some((x) => x.id === 'migracion-destructiva'), 'la migración no es un tema');
  assert.ok(!go.detectores.some((x) => x.topic === 'payments'), 'Go no trae pagos');
  disparaUno(go.detectores, 'database', 'repo/clientes.go', ['rows, err := db.QueryContext(ctx, q)', 'db.Exec("DELETE FROM x")', 'r := tx.ExecContext(ctx, q)'], ['rows := mydb.Query(q)', 'cache.Get(k)']);
  const sv = detectoresDe(path.join(RAIZ, 'examples', 'packs', 'svelte-fastapi', 'pack.json'), 'svelte-fastapi');
  assert.deepStrictEqual(sv.avisos, []);
  assert.deepStrictEqual(conTema(sv, 'permissions'), ['filtro-por-dueno', 'rol-en-pantalla', 'usuario-actual']);
  assert.ok(!sv.detectores.some((x) => x.id === 'migracion-destructiva'));
  disparaUno(sv.detectores, 'database', 'app/clientes.py', ['result = session.execute(stmt)', 'stmt = select(User).where(User.id == uid)', 'q = text("SELECT 1")'], ['with context(x):', 'w = multiselect(opciones)']);
  // los del equipo, en el árbol armado
  for (const nombre of ['bizuit', 'nextjs-postgres']) {
    if (!fs.existsSync(PAQUETE_DEL_EQUIPO(nombre))) { t.diagnostic(NO_MEDIDO(nombre)); continue; }
    const p = detectoresDe(PAQUETE_DEL_EQUIPO(nombre), nombre);
    assert.deepStrictEqual(p.avisos, [], nombre);
    assert.ok(!p.detectores.some((x) => x.id === 'migracion-destructiva'), nombre);
    if (nombre === 'bizuit') {
      assert.deepStrictEqual(conTema(p, 'permissions'), ['autorizacion', 'rol-en-pantalla']);
      assert.deepStrictEqual(conTema(p, 'database'), ['filtro-sql']);
      assert.ok(p.detectores.some((x) => x.id === 'consulta-sql' && x.topic === 'database'));
      assert.ok(p.detectores.some((x) => x.id === 'pagos-por-ruta' && x.topic === 'payments'));
    } else {
      assert.deepStrictEqual(conTema(p, 'permissions'), ['filtro-por-usuario', 'politica-sql', 'sesion-o-rol']);
      disparaUno(p.detectores, 'database', 'src/db/clientes.ts', ['const r = await db.select().from(c)', 'await db.execute(sql`select 1`)'], ['const r = await mydb.select()', 'const s = sqlite.open()']);
      assert.ok(p.detectores.some((x) => x.id === 'pagos-por-ruta' && x.topic === 'payments'));
    }
  }
});

// ── lo que confirmó el pase adversarial ─────────────────────────────────────────────────────────────────────────────

// 🔴 Falla con: un `pattern` o un `path` vacío que se vuelve un detector que marca todo archivo, sin aviso.
test('T10b Topics_TopicSignals_ExpresionVacia_EsEntradaRota @story-9.4 @ac-6', (t) => {
  organizacion(t);
  const vacias = [
    { id: 'patron-vacio', topic: 'database', pattern: '', says: 'x' },
    { id: 'ruta-vacia', topic: 'database', path: '', says: 'x' },
  ];
  const c = T().catalog({ extensions: ['.cs'], packsDir: paquetes(t, { acme: { topicSignals: vacias } }) });
  for (const v of vacias) assert.ok(c.avisos.some((a) => a.includes('«acme»') && a.includes(`«${v.id}»`)), `${v.id}: ${c.avisos.join(' | ')}`);
  assert.ok(!c.detectors.some((d) => d.source === 'acme'), 'ninguna cuenta');
  assert.deepStrictEqual(de(T().detect({ files: [arch('src/a.cs'), arch('LEEME.md')], lines: [], catalog: c }), 'database'), []);
});

// 🔴 Falla con: el cambio de un repo que es una subcarpeta de otro, con las rutas del diff contadas desde la raíz de git
// y las de los archivos nuevos desde la carpeta (los globs y las carpetas de un grupo no le sirven al otro).
test('T15b Topics_CambioDesdeUnaSubcarpeta_RutasDelMismoLugar @story-9.4 @ac-14', (t) => {
  const raiz = repo(t, { 'sub/db/a.sql': 'select 1;\n' }, 'monorepo');
  escribir(raiz, 'sub/db/a.sql', 'select 2;\n');
  escribir(raiz, 'sub/db/nuevo.sql', 'select 3;\n');
  const cambio = T().changeFromGit({ repo: path.join(raiz, 'sub'), base: 'main' });
  assert.deepStrictEqual(cambio.files.map((f) => [f.repo, f.file]).sort(), [['sub', 'db/a.sql'], ['sub', 'db/nuevo.sql']]);
  assert.ok(cambio.lines.length && cambio.lines.every((l) => l.file.startsWith('db/')), JSON.stringify(cambio.lines));
});

// 🔴 Falla con: un archivo nuevo binario leído como texto (sus bytes disparan detectores de renglón), cuando el mismo
// archivo seguido se saltea con aviso.
test('T15c Topics_ArchivoNuevoBinario_NoSeLeeComoTexto @story-9.4 @ac-14', (t) => {
  const d = repo(t, {}, 'imagenes');
  fs.writeFileSync(path.join(d, 'img.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x0a, ...Buffer.from('SELECT * FROM secreto\n')]));
  const cambio = T().changeFromGit({ repo: d, base: 'main' });
  assert.deepStrictEqual(cambio.lines.filter((l) => l.file === 'img.png'), []);
  assert.ok(cambio.avisos.some((a) => a.includes('img.png') && /binario/.test(a)), cambio.avisos.join(' | '));
  assert.ok(cambio.files.some((f) => f.file === 'img.png' && !f.error), 'el archivo cuenta como tocado');
});

// ── la lista de controles, una vez por corrida (T-899) ──────────────────────────────────────────────────────────────

const CONSTANCIA = 'scripts/ci/controls-from-base.json';
function conConstancia(t) {
  const d = tmp(t, 'controles-');
  escribir(d, CONSTANCIA, JSON.stringify({ controls: [{ script: 'lib/freno.js' }] }));
  escribir(d, 'lib/freno.js', "require('./uno.js');\nrequire('./falta');\n");
  escribir(d, 'lib/uno.js', '1;\n');
  escribir(d, 'lib/dos.js', '2;\n');
  return d;
}
/** Cuántas veces se lee cada archivo de `d` mientras corre `hacer`. */
function lecturasDe(d, hacer) {
  const veces = {};
  const leer = fs.readFileSync;
  fs.readFileSync = function (f, ...r) {
    const rel = path.relative(d, String(f)).split(path.sep).join('/');
    if (!rel.startsWith('..')) veces[rel] = (veces[rel] || 0) + 1;
    return leer.call(this, f, ...r);
  };
  try { hacer(); } finally { fs.readFileSync = leer; }
  return veces;
}

// 🔴 Falla con: la lista de controles calculada de nuevo para cada archivo del cambio. El freno del commit pregunta el
// riesgo archivo por archivo: con 35 archivos leía 99 veces los 448 archivos de control, y el reloj lo cortaba.
test('T21 Topics_ListaDeControles_UnaVezPorCorrida @T-899', (t) => {
  const d = conConstancia(t);
  const { riesgoDeArchivos } = require(path.join(SCRIPTS, 'lib', 'risk-paths.js'));
  const veces = lecturasDe(d, () => {
    for (let i = 0; i < 20; i++) assert.strictEqual(riesgoDeArchivos([`guias/${i}.md`], { repo: d }).value, false);
  });
  assert.deepStrictEqual([veces[CONSTANCIA], veces['lib/freno.js'], veces['lib/uno.js']], [1, 1, 1], JSON.stringify(veces));
});

// 🔴 Falla con: una lista recordada que queda vieja: un proceso que sigue vivo (la oficina, una prueba) no vería el
// control nuevo, y un archivo de control pasaría por riesgo bajo.
test('T22 Topics_ListaDeControles_NuncaVieja @T-899', (t) => {
  const d = conConstancia(t);
  const lista = () => [...T().archivosDeControles(d)].filter((f) => f !== CONSTANCIA).sort();
  // el mismo largo y la misma fecha (un segundo entero, que se repone igual): sólo cambia lo que dice
  const freno = path.join(d, 'lib/freno.js');
  const fecha = new Date('2026-01-02T03:04:05Z');
  fs.utimesSync(freno, fecha, fecha);
  assert.deepStrictEqual(lista(), ['lib/freno.js', 'lib/uno.js']);
  // la fecha de cambio avanza por tics (hasta 16 ms según el sistema): sin esta espera, las dos escrituras caen en el mismo
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  escribir(d, 'lib/freno.js', "require('./dos.js');\nrequire('./falta');\n");
  fs.utimesSync(freno, fecha, fecha);
  assert.deepStrictEqual(lista(), ['lib/dos.js', 'lib/freno.js'], 'un guion que cambió');
  escribir(d, 'lib/falta.js', "require('./uno.js');\n");
  assert.deepStrictEqual(lista(), ['lib/dos.js', 'lib/falta.js', 'lib/freno.js', 'lib/uno.js'], 'uno nombrado que no estaba');
  fs.rmSync(path.join(d, 'lib/dos.js'));
  assert.deepStrictEqual(lista(), ['lib/falta.js', 'lib/freno.js', 'lib/uno.js'], 'uno que se borró');
  escribir(d, CONSTANCIA, JSON.stringify({ controls: [{ script: 'lib/uno.js' }] }));
  assert.deepStrictEqual(lista(), ['lib/uno.js'], 'la constancia cambió');
  escribir(d, CONSTANCIA, '{"x":1}');
  assert.throws(lista, /no tiene «controls»/, 'una constancia rota no se tapa con lo recordado');
  fs.rmSync(path.join(d, CONSTANCIA));
  assert.strictEqual(T().archivosDeControles(d), null, 'sin constancia, null');
});

// 🔴 Falla con: una lista armada con una lectura que falló de pasada (sin descriptores libres) y recordada: le faltan los
// guiones que carga ése, y un archivo de control saldría con riesgo bajo mientras viva el proceso.
test('T24 Topics_ListaDeControles_UnaLecturaFallidaNoQueda @T-899', (t) => {
  const d = conConstancia(t);
  const leer = fs.readFileSync;
  let falta = 1;
  fs.readFileSync = function (f, ...r) {
    if (falta && String(f) === path.join(d, 'lib/freno.js')) { falta -= 1; throw Object.assign(new Error('EMFILE'), { code: 'EMFILE' }); }
    return leer.call(this, f, ...r);
  };
  try { T().archivosDeControles(d); } finally { fs.readFileSync = leer; }
  assert.strictEqual(falta, 0, 'la lectura tiene que haber fallado');
  assert.ok(T().archivosDeControles(d).has('lib/uno.js'));
});

// 🔴 Falla con: lo recordado compartido entre quienes preguntan: uno que saca un archivo de su lista se lo saca a todos.
test('T23 Topics_ListaDeControles_CadaUnoLaSuya @T-899', (t) => {
  const d = conConstancia(t);
  T().archivosDeControles(d).clear();
  assert.ok(T().archivosDeControles(d).has('lib/freno.js'));
});

/** Cuántas veces se mira en el disco (sin leerlo) cada archivo de `d` mientras corre `hacer`. */
function miradasDe(d, hacer) {
  const veces = {};
  const mirar = fs.statSync;
  fs.statSync = function (f, ...r) {
    const rel = path.relative(d, String(f)).split(path.sep).join('/');
    // la mirada que arma el sello de un archivo es la única de esta lista que pide la fecha en nanosegundos
    if (!rel.startsWith('..') && r[0] && r[0].bigint) veces[rel] = (veces[rel] || 0) + 1;
    return mirar.call(this, f, ...r);
  };
  try { hacer(); } finally { fs.statSync = mirar; }
  return veces;
}
const enUnaDecision = (fn) => require(path.join(SCRIPTS, 'lib', 'bash-gate-decision-memo.js')).unaDecision(fn);

// 🔴 Falla con: los archivos de control mirados otra vez en cada pregunta de riesgo. Un comando que corre una suite larga
// miraba 1.922 veces los 504 archivos de control: 968.688 miradas, que acercaban el freno a su plazo.
test('T25 Topics_ListaDeControles_UnaMiradaPorDecision @T-1698', (t) => {
  const d = conConstancia(t);
  const { riesgoDeArchivos } = require(path.join(SCRIPTS, 'lib', 'risk-paths.js'));
  const preguntar = () => { for (let i = 0; i < 20; i++) assert.strictEqual(riesgoDeArchivos([`guias/${i}.md`], { repo: d }).value, false); };
  for (const cual of ['la primera decisión, que arma la lista', 'la siguiente, que la recibe armada']) {
    const veces = miradasDe(d, () => enUnaDecision(preguntar));
    for (const f of [CONSTANCIA, 'lib/freno.js', 'lib/uno.js']) assert.strictEqual(veces[f], 1, `${cual}: ${f}: ${JSON.stringify(veces)}`);
    assert.ok(Object.values(veces).every((n) => n === 1), `${cual}: ${JSON.stringify(veces)}`);
  }
});

// 🔴 Falla con: lo mirado en una decisión usado en la siguiente, también si la primera terminó en error: un guion de control
// que cambia entre dos comandos no se vería en el segundo, y lo que empezó a cargar pasaría por riesgo bajo.
test('T26 Topics_ListaDeControles_LaDecisionSiguienteVeElCambio @T-1698', (t) => {
  const d = conConstancia(t);
  const tiene = (rel) => enUnaDecision(() => [1, 2].map(() => T().archivosDeControles(d).has(rel)));
  assert.deepStrictEqual(tiene('lib/dos.js'), [false, false]);
  escribir(d, 'lib/freno.js', "require('./uno.js');\nrequire('./dos.js');\n");
  assert.deepStrictEqual(tiene('lib/dos.js'), [true, true], 'un guion que cambió entre dos decisiones');
  assert.throws(() => enUnaDecision(() => { T().archivosDeControles(d); throw new Error('cae'); }), /cae/);
  fs.rmSync(path.join(d, 'lib/dos.js'));
  assert.deepStrictEqual(tiene('lib/dos.js'), [false, false], 'uno que se borró después de una decisión que terminó en error');
  // cada pregunta de una decisión recibe su copia
  enUnaDecision(() => { T().archivosDeControles(d).clear(); assert.ok(T().archivosDeControles(d).has('lib/freno.js')); });
});

// 🔴 Falla con: una respuesta a medias recordada por el resto de la decisión: una lista armada con una lectura que falló de
// pasada, o «este repo no tiene constancia» cuando no se la pudo ver. Las preguntas que siguen darían riesgo bajo.
test('T27 Topics_ListaDeControles_LoIncompletoNoSeRecuerdaEnLaDecision @T-1698', (t) => {
  const d = conConstancia(t);
  const leer = fs.readFileSync;
  let falta = 1;
  fs.readFileSync = function (f, ...r) {
    if (falta && String(f) === path.join(d, 'lib/freno.js')) { falta -= 1; throw Object.assign(new Error('EMFILE'), { code: 'EMFILE' }); }
    return leer.call(this, f, ...r);
  };
  try {
    enUnaDecision(() => {
      assert.ok(!T().archivosDeControles(d).has('lib/uno.js'), 'la lectura tiene que haber fallado');
      assert.ok(T().archivosDeControles(d).has('lib/uno.js'), 'la pregunta siguiente vuelve a leer');
    });
  } finally { fs.readFileSync = leer; }
  const sin = tmp(t, 'sin-constancia-');
  enUnaDecision(() => {
    assert.strictEqual(T().archivosDeControles(sin), null);
    escribir(sin, CONSTANCIA, JSON.stringify({ controls: [{ script: 'lib/freno.js' }] }));
    assert.ok(T().archivosDeControles(sin).has('lib/freno.js'), '«no tiene constancia» no se recuerda');
  });
  escribir(sin, CONSTANCIA, '{"x":1}');
  enUnaDecision(() => { for (const _ of [1, 2]) assert.throws(() => T().archivosDeControles(sin), /no tiene «controls»/, 'una constancia rota tira siempre'); });
});

// ── no-regresión ────────────────────────────────────────────────────────────────────────────────────────────────────

// 🔴 Falla con: algo de la corrida, del camino corto o de los ganchos que carga topics.js (lo nuevo entra apagado). Lo
// cargan sólo `risk-paths.js` y `pipeline-risk.js`, que toman de acá sus expresiones (una sola copia). Las pruebas que
// comparan los temas con la regla de riesgo (risk-by-content.test.js) también lo cargan.
test('T20 Topics_NadieLoUsaEnLaCorrida @story-9.4 @ac-24 @story-9.9 @ac-7', () => {
  const carpetas = [SCRIPTS, path.join(RAIZ, 'scripts', 'hooks')].filter((d) => fs.existsSync(d));
  const quienes = [];
  const recorrer = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (e.name !== 'node_modules' && !e.name.startsWith('.')) recorrer(p); continue; }
      if (!/\.(?:c|m)?js$/.test(e.name) || p === TOPICS_JS) continue;
      // un require con el nombre, o la ruta armada con el nombre del archivo (`path.join(…, 'topics.js')`)
      if (/require\([^)]*\btopics(?:\.js)?['"`]\s*\)|['"`]topics\.js['"`]/.test(fs.readFileSync(p, 'utf8'))) quienes.push(path.relative(RAIZ, p).split(path.sep).join('/'));
    }
  };
  carpetas.forEach(recorrer);
  assert.ok(carpetas.length >= 1);
  // rule-check.js los usa para nombrar la regla de cada control; nadie más de la corrida
  assert.deepStrictEqual(quienes.sort(), ['skills/tycon-pipeline/scripts/lib/pipeline-risk.js', 'skills/tycon-pipeline/scripts/lib/risk-paths.js',
    'skills/tycon-pipeline/scripts/lib/rule-check.js',
    'skills/tycon-pipeline/scripts/tests/risk-by-content.test.js', 'skills/tycon-pipeline/scripts/tests/topics.test.js']);
});
