'use strict';

/**
 * code-files.test.js — la lista única de lo que es código, de lo que es una prueba y de las marcas de prueba salteada.
 *
 * Lo que sostiene: un diff de sólo Python, Svelte o Vue es código para todos los controles, y todos responden lo mismo
 * para la misma lista de archivos.
 */

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

// Una máquina sin la configuración de la organización (la CI) no sabe qué paquetes de revisores activar y el cálculo
// de revisores frena: esta suite cuenta con «todos los instalados», como unit.test.js.
process.env.TYCON_PACKS_DEFAULT = (process.env.TYCON_PACKS_DEFAULT || '').trim() || 'all';

const SCRIPTS = path.resolve(__dirname, '..');
const LIB = path.join(SCRIPTS, 'lib');
const RAIZ = path.resolve(SCRIPTS, '..', '..', '..');
const cf = require(path.join(LIB, 'code-files.js'));

test('@story-8.48 @ac-1 T1 CodeFiles_CoreList_IncludesPySvelteVue', () => {
  // isSource = archivos fuente de un lenguaje; isCode = además los guiones .sh y los proyectos .csproj
  assert.equal(cf.isSource('scripts/x.sh'), false);
  assert.equal(cf.isSource('app/util.py'), true);
  for (const f of ['app/util.py', 'src/App.svelte', 'src/App.vue', 'src/Api.cs', 'src/a.ts', 'src/b.tsx', 'x.mjs',
    'cmd/main.go', 'Main.java', 'a.kt', 'b.rb', 'c.swift', 'scripts/x.sh', 'App/App.csproj']) {
    assert.equal(cf.isCode(f), true, `${f} es código`);
  }
  for (const f of ['README.md', 'package.json', 'logo.png', 'db/001.sql', 'site.css', 'index.html', 'a.yml']) {
    assert.equal(cf.isCode(f), false, `${f} no es código`);
  }
  assert.equal(cf.isCode('SRC/APP.PY'), true, 'la extensión no distingue mayúsculas');
});

test('@story-8.48 @ac-2 T2 CodeFiles_OrgExtensions_Added', () => {
  assert.equal(cf.isCode('lib/a.gd'), false);
  assert.equal(cf.isCode('lib/a.gd', { extra: ['.gd'] }), true);
  assert.equal(cf.isCode('lib/a.ex', { extra: ['.gd'] }), false);
});

test('@story-8.48 @ac-6 T3 CodeFiles_OrgExtensions_Invalid_IgnoredWithReason', () => {
  for (const malo of [['gd'], ['.GD'], '.gd', [3], ['.g d']]) {
    const r = cf.parseExtensions(malo);
    assert.deepEqual(r.extra, [], `${JSON.stringify(malo)} no se usa`);
    assert.ok(r.problems.length > 0, `${JSON.stringify(malo)} deja el problema dicho`);
    assert.match(r.problems[0].path, /^stack\.code_extensions/);
  }
  assert.deepEqual(cf.parseExtensions(['.gd', '.ex']).extra, ['.gd', '.ex']);
  assert.deepEqual(cf.parseExtensions(undefined), { extra: [], problems: [] });
  // con la ampliación descartada, el núcleo sigue andando
  assert.equal(cf.isCode('a.py', { extra: cf.parseExtensions(['gd']).extra }), true);
});

test('@story-8.48 @ac-5 isTestFile: pytest, Go, .NET y JS', () => {
  for (const f of ['tests/test_api.py', 'app/test_x.py', 'app/x_test.py', 'tests/unit/helpers.py', 'pkg/a_test.go',
    'src/a.test.ts', 'src/a.spec.tsx', 'scripts/tests/b.test.sh', 'Api.Tests/FooTests.cs']) {
    assert.equal(cf.isTestFile(f), true, `${f} es prueba`);
  }
  for (const f of ['app/util.py', 'src/a.ts', 'pkg/a.go', 'contest.py', 'latest.py']) {
    assert.equal(cf.isTestFile(f), false, `${f} no es prueba`);
  }
});

test('@story-8.48 @ac-5 SKIP_MARK_RE: marcas de prueba salteada de pytest y Go', () => {
  for (const s of ['it.skip(', 'test.skip(', 'xit(', '[Fact(Skip = "x")]', '@pytest.mark.skip(reason="x")',
    '@pytest.mark.skip', 'pytest.skip("x")']) {
    assert.match(s, cf.SKIP_MARK_RE, s);
  }
  assert.doesNotMatch('def test_skip_logic():', cf.SKIP_MARK_RE);
  // la de Go sólo en un .go: en C# `t.Skip(1)` es LINQ
  assert.equal(cf.hasSkipMark('func TestX(t *testing.T) { t.Skip("x") }', 'svc/x_test.go'), true);
  assert.equal(cf.hasSkipMark('var r = items.Select(t => t.Skip(1));', 'tests/SvcTests.cs'), false);
  assert.equal(cf.hasSkipMark('it.skip("x")', 'a.test.ts'), true);
});

test('@story-8.48 @ac-2 CodeFiles_OrgExtensions_TwoSegments', () => {
  // `.blade.php` la aceptan los dos lectores: tiene que calzar por la terminación completa
  assert.equal(cf.isCode('views/home.blade.php', { extra: ['.blade.php'] }), true);
  assert.equal(cf.isCode('views/home.php', { extra: ['.blade.php'] }), false);
  assert.deepEqual(cf.parseExtensions(['.blade.php']).extra, ['.blade.php']);
});

test('@story-8.48 @ac-1 T4 CodeFiles_SameAnswer_AllCallers', () => {
  const lista = ['app/util.py', 'src/App.svelte', 'src/App.vue', 'src/Api.cs', 'src/a.ts', 'x.mjs', 'cmd/main.go',
    'README.md', 'package.json', 'logo.png', 'docs/a.txt', 'Main.java', 'scripts/x.sh', 'a.yml', 'b.rb', 'c.kt',
    'd.swift', 'e.jsx', 'f.cjs', 'App.csproj', 'lib/a.gd'];
  const extra = ['.gd'];
  const { isImplPath } = require(path.join(LIB, 'atdd-order.js'));
  const { isCodeFile } = require(path.join(LIB, 'story-gate.js'));
  const freshness = require(path.join(LIB, 'suite-freshness.js'));
  const matrix = require(path.join(SCRIPTS, 'runtime-matrix.js'));
  const report = require(path.join(LIB, 'test-gate-report.js'));
  const storyChecks = require(path.join(LIB, 'story-checks.js'));
  // Cada control pregunta lo suyo, pero sobre la MISMA lista: todo archivo fuente del núcleo (o de la ampliación de la
  // organización) es código para todos, y fuera de eso sólo entra lo que cada control suma a propósito, declarado acá.
  // (changes.js y rebuild-before-verify.js no preguntan «¿es código?»: uno reconoce cualquier archivo que escribe un
  // comando, el otro sólo componentes de pantalla. Quedan aparte, con su propia lista.)
  const llamadores = {
    'atdd-order': { fn: (f) => isImplPath(f, { extra }), propios: [] },
    'story-gate': { fn: (f) => isCodeFile(f, { extra }), propios: ['.sh'] },
    'suite-freshness': { fn: (f) => freshness.isCodeFile(f, { extra }), propios: ['.sh', '.csproj'] },
    'runtime-matrix': { fn: (f) => matrix.isCodeFile(f, { extra }), propios: ['.sh', '.csproj'] },
    'test-gate-report': { fn: (f) => report.isCodeFile(f, { extra }), propios: [] },
    'story-checks': { fn: (f) => storyChecks.isCodeFile(f, { extra }), propios: [] },
  };
  for (const [nombre, { fn, propios }] of Object.entries(llamadores)) {
    for (const f of lista) {
      const esperado = cf.isSource(f, { extra }) || propios.includes(path.extname(f).toLowerCase());
      assert.equal(fn(f), esperado, `${nombre}: ${f} ${esperado ? 'es' : 'no es'} código`);
    }
  }
});

test('@story-8.48 @ac-6 AdvisorSet_StackProblems_Visible', () => {
  // una terminación mal escrita no se usa, y el anuncio del set lo dice (antes quedaba sólo en un campo que nadie leía)
  const fs = require('fs');
  const os = require('os');
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'stack-prob-')));
  fs.mkdirSync(path.join(d, 'scripts'));
  fs.writeFileSync(path.join(d, 'scripts', 'install-tycon-hooks.sh'), '#!/bin/bash\n');
  fs.writeFileSync(path.join(d, 'team-repos.json'), JSON.stringify({ version: 1,
    public: { platform: 'github', org: 'acme', repo: 'h' }, profile: { platform: 'github', org: 'acme', repo: 'p' },
    operations: { platform: 'github', org: 'acme', repo: 'o' }, stack: { code_extensions: ['EX'] } }));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'stack-prob-repo-'));
  fs.writeFileSync(path.join(repo, 'a.py'), 'x = 1\n');
  const { spawnSync } = require('child_process');
  const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'pipeline.js'), 'advisors', '--repo', repo, '--files', 'a.py'], {
    encoding: 'utf8', env: { ...process.env, TYCON_GUIDES_DIR: d, HOME: fs.mkdtempSync(path.join(os.tmpdir(), 'stack-prob-home-')), CLAUDE_CODE_SESSION_ID: 'stack-prob' },
  });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.ok(Array.isArray(out.stack_problems) && out.stack_problems.some((p) => /stack\.code_extensions/.test(p)), r.stdout.slice(0, 600));
});

test('@story-8.48 @ac-1 ListasAparte_ChangesYRebuild_ReconocenLoNuevo', () => {
  // changes.js (archivos que escribe un comando) y rebuild-before-verify.js (componentes de pantalla) quedan con su lista,
  // pero suman lo que les toca: un .svelte, un .go o un .vue escritos por consola, y una pantalla Svelte editada.
  const fs = require('fs');
  const os = require('os');
  const { spawnSync } = require('child_process');
  const changes = require(path.join(RAIZ, 'scripts', 'nightly', 'dashboard', 'changes.js'));
  for (const f of ['src/App.svelte', 'cmd/main.go', 'src/App.vue', 'Main.java']) {
    assert.ok(changes.destinosDeConsola(`echo hola > ${f}`).includes(f), `changes.js reconoce ${f}`);
  }
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rebuild-svelte-')));
  spawnSync('git', ['init', '-q', repo]);
  fs.mkdirSync(path.join(repo, '.tycon'));
  fs.writeFileSync(path.join(repo, '.tycon', 'advisors.yaml'), 'frontend:\n  dev_build_cmd: npm run build\n');
  fs.mkdirSync(path.join(repo, 'src'));
  fs.writeFileSync(path.join(repo, 'src', 'App.svelte'), '<p>hola</p>\n');
  const r = spawnSync(process.execPath, [path.join(RAIZ, 'scripts', 'hooks', 'rebuild-before-verify.js')], {
    input: JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'Edit', cwd: repo, tool_input: { file_path: path.join(repo, 'src', 'App.svelte') } }),
    encoding: 'utf8', env: { ...process.env, TYCON_REBUILD_VERIFY: '1', TYCON_EVAL_SANDBOX: '0' },
  });
  assert.equal(r.status, 0, r.stderr);
  const marca = JSON.parse(fs.readFileSync(path.join(repo, '.advisors', 'frontend-dirty.json'), 'utf8'));
  assert.deepEqual(marca.files, [path.join('src', 'App.svelte')]);
});

// ── Bordes de otros stacks: superficie de los revisores, densidad, venv y catch mudo en .mjs ──────────────────────
function arbolConExtra(extra) {
  const fs = require('fs');
  const os = require('os');
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'stack-adv-')));
  fs.mkdirSync(path.join(d, 'scripts'));
  fs.writeFileSync(path.join(d, 'scripts', 'install-tycon-hooks.sh'), '#!/bin/bash\n');
  fs.writeFileSync(path.join(d, 'team-repos.json'), JSON.stringify({ version: 1,
    public: { platform: 'github', org: 'acme', repo: 'h' }, profile: { platform: 'github', org: 'acme', repo: 'p' },
    operations: { platform: 'github', org: 'acme', repo: 'o' }, stack: { code_extensions: extra } }));
  return d;
}
function correrConArbol(arbol, codigo) {
  const os = require('os');
  const fs = require('fs');
  const { spawnSync } = require('child_process');
  return spawnSync(process.execPath, ['-e', codigo], {
    encoding: 'utf8', cwd: SCRIPTS,
    env: { ...process.env, TYCON_GUIDES_DIR: arbol, HOME: fs.mkdtempSync(path.join(os.tmpdir(), 'stack-adv-home-')) },
  });
}

test('@story-8.48 @ac-2 Adversarial_completitud1_OrgExtensionIsReviewerSurface', () => {
  const r = correrConArbol(arbolConExtra(['.ex']), `
    const p = require('./pipeline.js');
    const a = p.advisorAffectedByDelta('tycon-silent-failure-hunter', ['lib/app/x.ex']).affected;
    const b = p.advisorAffectedByDelta('tycon-plugin-security-basics', ['lib/app/x.ex']).affected;
    process.stdout.write(JSON.stringify({ a, b }));`);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { a: true, b: true });
});

test('@story-8.48 @ac-1 Adversarial_completitud2_DensityCountsAllSources', () => {
  const fs = require('fs');
  const os = require('os');
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'dens-'));
  const { spawnSync } = require('child_process');
  spawnSync('git', ['init', '-q', repo]);
  for (const f of ['A.java', 'b.kt', 'c.swift', 'd.mts', 'e.ex']) fs.writeFileSync(path.join(repo, f), 'x\n'.repeat(10));
  const r = correrConArbol(arbolConExtra(['.ex']), `
    const p = require('./pipeline.js');
    const d = p.densidadDelDiff(${JSON.stringify(repo)}, ['A.java', 'b.kt', 'c.swift', 'd.mts', 'e.ex'], { allowMissing: true });
    process.stdout.write(String(d.lineas));`);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(Number(r.stdout) >= 50, `las cinco cuentan líneas (dio ${r.stdout})`);
});

test('@story-8.48 @ac-5 Adversarial_falsoNegativo1_VenvIsSkipped', () => {
  const fs = require('fs');
  const os = require('os');
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'venv-'));
  for (const rel of ['venv/lib/python3.12/site-packages/pkg/tests/test_x.py', 'site-packages/pkg/tests/test_y.py',
    'app/__pycache__/test_z.py', 'tests/test_propio.py']) {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), 'def test_x(): pass\n');
  }
  const { walkFiles } = require(path.join(LIB, 'story-checks.js'));
  const encontrados = walkFiles(repo, (n, abs) => cf.isTestFile(path.relative(repo, abs))).map((f) => path.relative(repo, f));
  assert.deepEqual(encontrados, [path.join('tests', 'test_propio.py')]);
});

test('@story-8.48 @ac-3 Adversarial_falsoNegativo3_EmptyCatchInMjsCallsHunter', () => {
  const fs = require('fs');
  const os = require('os');
  for (const f of ['x.mjs', 'x.cjs', 'x.mts']) {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'mjs-'));
    fs.writeFileSync(path.join(repo, f), 'try { a() } catch (e) {}\n');
    const { computeAdvisorSet } = require(path.join(SCRIPTS, 'pipeline.js'));
    const set = computeAdvisorSet({ repo, story: null, files: [f] });
    assert.ok(set.all.includes('tycon-silent-failure-hunter'), `${f}: ${set.all.join(', ')}`);
  }
});

// A228: el cazador de fallos silenciosos se dispara por la idea (error tragado, tarea sin esperar, valor por defecto
// que tapa la falla), no sólo por las palabras `try`/`catch`. Cada archivo de abajo traga un error sin ninguna de ellas.
function cazadorSeDispara(archivo, contenido, extra) {
  const fs = require('fs');
  const os = require('os');
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'a228-'));
  fs.mkdirSync(path.dirname(path.join(repo, archivo)), { recursive: true });
  fs.writeFileSync(path.join(repo, archivo), contenido);
  const r = correrConArbol(arbolConExtra(extra || []), `
    const { computeAdvisorSet } = require('./pipeline.js');
    const set = computeAdvisorSet({ repo: ${JSON.stringify(repo)}, story: null, files: [${JSON.stringify(archivo)}] });
    process.stdout.write(JSON.stringify(set.all.includes('tycon-silent-failure-hunter')));`);
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

test('A228 Cazador_ErrorTragadoSinPalabrasClave_SeDispara — Go, Kotlin, Python, C# y JS que descartan un error', () => {
  const casos = [
    ['cmd/conv.go', 'package main\n\nfunc leer(s string) int {\n\tv, _ := strconv.Atoi(s)\n\treturn v\n}\n'],
    ['cmd/guardar.go', 'package main\n\nfunc guardar(p Pedido) {\n\t_ = repo.Save(ctx, p)\n}\n'],
    ['app/Pedidos.kt', 'fun pedidos() = runCatching { api.pedidos() }.getOrNull()\n'],
    ['app/avisar.py', 'import contextlib\n\ndef avisar(c):\n    with contextlib.suppress(Exception):\n        enviar(c)\n'],
    ['src/Svc.cs', 'public class Svc {\n  public void Guardar() {\n    _ = GuardarEnBase();\n  }\n}\n'],
    ['src/pago.js', 'export function pagar(p) {\n  void registrarPago(p);\n}\n'],
  ];
  const sinDisparo = casos.filter(([f, c]) => !cazadorSeDispara(f, c)).map(([f]) => f);
  assert.deepStrictEqual(sinDisparo, [], 'traga un error y el cazador no se lanza');
});

test('A228 Cazador_LenguajeDeLaOrganizacion_SeDispara — Rust y PHP sumados en stack.code_extensions', () => {
  const casos = [
    ['src/total.rs', 'fn total(a: &str) -> u64 {\n    leer(a).unwrap_or_default()\n}\n'],
    ['src/canal.rs', 'fn avisar(tx: Sender<u8>) {\n    let _ = tx.send(1);\n}\n'],
    ['src/leer.php', '<?php\nfunction leer($f) {\n    return @file_get_contents($f);\n}\n'],
  ];
  const sinDisparo = casos.filter(([f, c]) => !cazadorSeDispara(f, c, ['.rs', '.php'])).map(([f]) => f);
  assert.deepStrictEqual(sinDisparo, [], 'traga un error y el cazador no se lanza');
});

test('A228 Cazador_TareaSinEsperar_SeDispara — Go, Python, Java, Kotlin, Ruby, Rust y C# que lanzan algo sin mirar cómo terminó', () => {
  const casos = [
    ['cmd/sync.go', 'package main\n\nfunc Crear(p Pedido) {\n\tgo sincronizar(p)\n}\n'],
    ['app/pedidos.py', 'def crear(p):\n    loop.create_task(guardar_pedido(p))\n'],
    ['app/Pedidos.java', 'class Pedidos {\n  void crear(Pedido p) {\n    CompletableFuture.runAsync(() -> guardar(p));\n  }\n}\n'],
    ['app/Pedidos.kt', 'fun crear(p: Pedido) {\n    GlobalScope.launch { guardar(p) }\n}\n'],
    ['app/pedidos.rb', 'def crear(p)\n  Thread.new { guardar(p) }\nend\n'],
    ['app/Pedidos.swift', 'func crear(p: Pedido) {\n    Task { await guardar(p) }\n}\n'],
    ['src/Svc.cs', 'public class Svc {\n  public void Crear(Pedido p) {\n    _ = _repo?.GuardarAsync(p);\n  }\n}\n'],
  ];
  const sinDisparo = casos.filter(([f, c]) => !cazadorSeDispara(f, c)).map(([f]) => f);
  assert.deepStrictEqual(sinDisparo, [], 'lanza una tarea sin esperarla y el cazador no se lanza');
  assert.equal(cazadorSeDispara('src/cola.rs', 'fn crear(p: Pedido) {\n    tokio::spawn(guardar(p));\n}\n', ['.rs']), true, 'Rust: tokio::spawn');
});

test('A228 Cazador_FormasDeOtroLenguaje_NoSeDisparan — el comodín de un match, ResponseEntity.ok(), Blade, un tipo Task de Go y las anotaciones de PHP', () => {
  const rust = ['src/nombre.rs', 'fn nombre(c: Color) -> &\'static str {\n    match c {\n        Color::Rojo => "rojo",\n        _ => "otro",\n    }\n}\n'];
  const java = ['app/Salud.java', 'class Salud {\n  ResponseEntity<String> salud() {\n    return ResponseEntity.ok().build();\n  }\n}\n'];
  const blade = ['resources/views/lista.blade.php', '@foreach($items as $i)\n  <li>{{ $i }}</li>\n@endforeach\n'];
  const tareaGo = ['cmd/tareas.go', 'package main\n\nfunc Nueva() Task {\n\treturn Task{ID: 1}\n}\n'];
  const docPhp = ['src/Ctrl.php', '<?php\nclass Ctrl {\n    /**\n     * @Route("/pedidos")\n     * @covers ::listar\n     */\n    public function listar() { return $this->x; }\n}\n'];
  const disparados = [rust, java, blade, tareaGo, docPhp].filter(([f, c]) => cazadorSeDispara(f, c, ['.rs', '.php'])).map(([f]) => f);
  assert.deepStrictEqual(disparados, []);
});

test('A228 Cazador_MuchosRenglonesEnBlanco_NoTarda — las formas con `_` no recorren los renglones que siguen', () => {
  // una duración, no una fecha: el contador de alta resolución no depende del día
  const t0 = process.hrtime.bigint();
  assert.equal(cazadorSeDispara('cmd/vacio.go', 'package main\n' + '\n'.repeat(190000) + 'func A() {}\n'), false);
  const ms = Number((process.hrtime.bigint() - t0) / 1000000n);
  assert.ok(ms < 5000, `tardó ${ms} ms`);
});

test('A228 Cazador_CodigoSinManejoDeErrores_NoSeDispara — el filtro por idea no lo vuelve «siempre»', () => {
  const casos = [
    ['cmd/suma.go', 'package main\n\nfunc Suma(xs []int) int {\n\tt := 0\n\tfor _, x := range xs {\n\t\tt += x\n\t}\n\treturn t\n}\n'],
    ['app/util.py', '@functools.cache\ndef doble(x):\n    return x * 2\n'],
    ['src/suma.rs', 'fn suma(a: u64, b: u64) -> u64 {\n    a + b\n}\n'],
  ];
  const disparados = casos.filter(([f, c]) => cazadorSeDispara(f, c, ['.rs'])).map(([f]) => f);
  assert.deepStrictEqual(disparados, [], 'ni el `for _, x` de Go ni un decorador de Python son un error tragado');
});

// A233: el revisor de costo de los modelos se lanza por el SDK de cada lenguaje, y no por un nombre parecido.
function costoSeLanza(archivo, contenido) {
  const fs = require('fs');
  const os = require('os');
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'a233-'));
  fs.mkdirSync(path.dirname(path.join(repo, archivo)), { recursive: true });
  fs.writeFileSync(path.join(repo, archivo), contenido);
  const r = correrConArbol(arbolConExtra([]), `
    const { computeAdvisorSet } = require('./pipeline.js');
    const set = computeAdvisorSet({ repo: ${JSON.stringify(repo)}, story: null, files: [${JSON.stringify(archivo)}] });
    process.stdout.write(JSON.stringify(set.all.includes('llm-cost-reviewer')));`);
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

test('A233 CostoLLM_FormasSinImportClasico_SeLanzan — la llamada sola, el SDK nuevo de Google, Spring AI, la API directa y la carpeta llm/ en cualquier nivel', () => {
  const casos = [
    ['app/resumen.py', 'def resumir(t):\n    return client.chat.completions.create(model=M, messages=[t])\n'],
    ['internal/resumen.go', 'func Resumir(ctx context.Context) {\n\tclient.Messages.New(ctx, params)\n}\n'],
    ['src/resumen.ts', 'export const r = (t: string) => client.messages.create({ model: M, max_tokens: 200, messages: [t] });\n'],
    ['cmd/respuesta.go', 'func Responder(ctx context.Context) {\n\tclient.Responses.New(ctx, params)\n}\n'],
    ['app/gemini.py', 'from google import genai\n'],
    ['src/Chat.cs', 'using Microsoft.Extensions.AI;\npublic class Chat {}\n'],
    ['src/main/java/Chat.java', 'import org.springframework.ai.chat.client.ChatClient;\nclass Chat {}\n'],
    ['src/directo.ts', "export const r = () => fetch('https://api.openai.com/v1/responses', { method: 'POST' });\n"],
    ['internal/llm/config.go', 'package llm\n\nconst Modelo = "chico"\n'],
  ];
  const sinDisparo = casos.filter(([f, c]) => !costoSeLanza(f, c)).map(([f]) => f);
  assert.deepStrictEqual(sinDisparo, []);
});

test('A233 CostoLLM_NombresParecidos_NoSeLanza — un módulo propio que se llama parecido no es un SDK', () => {
  const casos = [
    ['app/util.py', 'from ai_utils import limpiar\nimport openai_helpers\nimport anthropology\n'],
    ['src/modo.ts', "const modo = 'ai';\nexport default modo;\n"],
    ['src/Svc.cs', 'using OpenAIStyle.Helpers;\npublic class Svc {}\n'],
  ];
  const disparados = casos.filter(([f, c]) => costoSeLanza(f, c)).map(([f]) => f);
  assert.deepStrictEqual(disparados, []);
});

test('A233 CostoLLM_ModuloGoConCualquierServidor_SoloElModuloExacto — un módulo que sólo comparte el comienzo del nombre no es el SDK', () => {
  const si = [
    ['cmd/a.go', 'import "example.com/anthropics/anthropic-sdk-go"\n'],
    ['cmd/b.go', 'import "code.example.org/openai/openai-go/option"\n'],
  ];
  const no = [
    ['cmd/c.go', 'import "example.com/openai/openai-go-mock"\n'],
    ['cmd/d.go', 'import "example.com/acme/sashabaranov/go-openai"\n'],
    ['cmd/e.go', 'import "example.com/anthropics/anthropic-sdk-gopher/util"\n'],
  ];
  assert.deepStrictEqual(si.filter(([f, c]) => !costoSeLanza(f, c)).map(([f]) => f), [], 'el SDK con cualquier servidor lanza');
  assert.deepStrictEqual(no.filter(([f, c]) => costoSeLanza(f, c)).map(([f]) => f), [], 'un nombre que sólo empieza igual no lanza');
});

test('A233 CostoLLM_MuchosRenglonesEnBlanco_NoTarda', () => {
  // una duración, no una fecha: el contador de alta resolución no depende del día
  const t0 = process.hrtime.bigint();
  assert.equal(costoSeLanza('app/vacio.py', 'x = 1\n' + '\n'.repeat(190000) + 'y = 2\n'), false);
  const ms = Number((process.hrtime.bigint() - t0) / 1000000n);
  assert.ok(ms < 5000, `tardó ${ms} ms`);
});

test('CodeFiles_PorLenguaje_CubreTodas — cada terminación que el núcleo cuenta como código tiene su lenguaje, y la lista agrupada no repite ni pierde ninguna', () => {
  // 🔴 rojo: el sitio no puede mostrar qué terminaciones reconoce el arnés sin escribirlas a mano.
  const cf = require('../lib/code-files.js');
  const todas = [...cf.SOURCE_EXTS, ...cf.CODE_ONLY_EXTS];
  for (const e of todas) assert.ok(typeof cf.LANGUAGES[e] === 'string' && cf.LANGUAGES[e], `${e} sin lenguaje`);
  assert.deepStrictEqual(Object.keys(cf.LANGUAGES).sort(), [...todas].sort(), 'ni una de más');
  const grupos = cf.byLanguage();
  assert.deepStrictEqual(grupos.flatMap((g) => g.exts).sort(), [...todas].sort(), 'agrupadas, todas una vez');
  assert.ok(grupos.every((g) => g.language && g.exts.length), 'cada grupo con su nombre y sus terminaciones');
  assert.deepStrictEqual(grupos.find((g) => g.exts.includes('.tsx')).exts.sort(), ['.cts', '.mts', '.ts', '.tsx']);
});
