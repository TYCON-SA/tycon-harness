#!/usr/bin/env node
'use strict';
/**
 * core-data-signals.test.js — el núcleo fijo frena de verdad en todas las tecnologías (@story-9.3).
 *
 * «Toca quién ve qué dato» lo detecta una señal fuerte de cada paquete de tecnología; sin detector para una terminación
 * de las que leen o filtran datos, el freno de guardar dice «no medido» y decide una persona; el `packs:` del repo achica
 * los revisores, no las señales; la débil entiende castellano; una migración que borra datos es núcleo; y un comando de
 * pruebas que sale 0 sin correr ninguna no es verde.
 *
 * Los paquetes `bizuit` y `nextjs-postgres` viajan en la capa del equipo: en la copia pública sola, sus pruebas se
 * saltean como «NO MEDIDO» y se miden en el árbol armado.
 *
 * stable-data: repos de git en carpetas temporales con commits propios y una HOME temporal por prueba; nunca toca el
 * repo real ni la casa del dev.
 * Correr: node --test skills/tycon-pipeline/scripts/tests/core-data-signals.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const RAIZ = path.join(SCRIPTS, '..', '..', '..');
const MARKER = path.join(SCRIPTS, 'marker.js');
const SS = () => require(path.join(SCRIPTS, 'lib', 'source-signals.js'));
const brake = () => require(path.join(SCRIPTS, 'lib', 'save-brake.js'));
const packsLib = () => require(path.join(SCRIPTS, 'lib', 'packs.js'));
const { cuantasPruebas } = require(path.join(SCRIPTS, 'lib', 'zero-tests.js'));
const SID = 'ses-nucleo';
const RAMA = 'fix/el-boton';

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
/** Un repo con `origin`, `main` empujada con los archivos de `base`, y la rama del arreglo. */
function repo(t, base = {}, nombre = 'app') {
  const raiz = tmp(t, `nucleo-${nombre}-`);
  const origen = path.join(raiz, 'origen.git');
  const d = path.join(raiz, nombre);
  spawnSync('git', ['init', '-q', '--bare', '-b', 'main', origen]);
  fs.mkdirSync(d);
  sh(d, 'init', '-q', '-b', 'main');
  escribir(d, 'LEEME.md', 'hola\n');
  for (const [r, c] of Object.entries(base)) escribir(d, r, c);
  sh(d, 'add', '-A');
  sh(d, 'commit', '-q', '-m', 'base');
  sh(d, 'remote', 'add', 'origin', origen);
  sh(d, 'push', '-q', 'origin', 'main');
  sh(d, 'checkout', '-q', '-b', RAMA);
  return d;
}
function carril(repos, extra = {}) {
  return { reason: 'el botón del comprobante', maxFiles: 8, files: [], bases: Object.fromEntries(repos.map((r) => [r, { sha: sh(r, 'rev-parse', 'origin/main'), traida: true }])), ...extra };
}
const buscar = (a, senales, o = {}) => SS().buscar(a, senales, { sinSeguir: true, ...o });
function home(t) {
  const h = tmp(t, 'nucleo-home-');
  fs.mkdirSync(path.join(h, '.claude', '.tycon-pipeline', 'active'), { recursive: true });
  return h;
}
/** Variables de entorno de la prueba, devueltas como estaban al terminar. */
function conEnv(t, vars) {
  const antes = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(vars)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  t.after(() => { for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
}
/** Una carpeta de paquetes con un paquete de juguete con `senales` (y otros, por nombre → señales). */
function carpetaDePaquetes(t, paquetes) {
  const dir = tmp(t, 'nucleo-packs-');
  for (const [nombre, senales] of Object.entries(paquetes)) {
    fs.mkdirSync(path.join(dir, nombre, 'agents'), { recursive: true });
    fs.writeFileSync(path.join(dir, nombre, 'agents', `rev-${nombre}.md`), `---\nname: rev-${nombre}\n---\n# rev-${nombre}\n`);
    fs.writeFileSync(path.join(dir, nombre, 'pack.json'), JSON.stringify({ name: nombre, description: 'paquete de la prueba',
      reviewers: [{ agent: `rev-${nombre}`, group: 'base', when: { detection: 'csModified' }, surface: { paths: ['**/*.cs'] }, depth: 'lean', prefixes: [nombre.slice(0, 3).toUpperCase()] }],
      shortPathSignals: senales }));
  }
  return dir;
}

// ── los paquetes ────────────────────────────────────────────────────────────────────────────────────────────────────
const PAQUETES = {
  go: { archivo: path.join(RAIZ, 'packs', 'go', 'pack.json'), cubre: ['.go', '.sql'] },
  'svelte-fastapi': { archivo: path.join(RAIZ, 'examples', 'packs', 'svelte-fastapi', 'pack.json'), cubre: ['.py', '.svelte', '.ts', '.js'] },
  bizuit: { archivo: path.join(RAIZ, 'packs', 'bizuit', 'pack.json'), cubre: ['.ts', '.tsx', '.js', '.jsx', '.cs', '.sql'], equipo: true },
  'nextjs-postgres': { archivo: path.join(RAIZ, 'packs', 'nextjs-postgres', 'pack.json'), cubre: ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.sql'], equipo: true },
};
const NO_MEDIDO = (nombre) => `NO MEDIDO: el paquete «${nombre}» viaja en la capa del equipo y no está en esta copia; se mide en el árbol armado`;
/** Las señales válidas de un paquete, o null si no está en esta copia (sólo los de la capa del equipo). */
function senalesDe(t, nombre) {
  const p = PAQUETES[nombre];
  if (!fs.existsSync(p.archivo)) {
    if (!p.equipo) throw new Error(`falta ${p.archivo}`);
    t.skip(NO_MEDIDO(nombre));
    return null;
  }
  const v = SS().validarSenales(JSON.parse(fs.readFileSync(p.archivo, 'utf8')).shortPathSignals, nombre);
  assert.deepStrictEqual(v.avisos, [], nombre);
  return v.validas;
}
/** Los ids de las señales fuertes (sin `sin-detector`) que dispara cada renglón agregado a `file`: `{ línea: [ids] }`. */
function disparos(t, senales, file, renglones) {
  const d = repo(t);
  escribir(d, file, `${renglones.join('\n')}\n`);
  const r = buscar(carril([d]), senales);
  assert.deepStrictEqual(r.fallas, []);
  const out = {};
  for (const h of r.hallazgos) {
    if (h.strength !== 'strong' || h.id === SS().SIN_DETECTOR) continue;
    (out[renglones[h.line - 1]] ||= []).push(h.id);
  }
  return out;
}
const sinDetector = (r) => r.hallazgos.filter((h) => h.id === 'sin-detector');

test('T1 PacksPublicados_DeclaranSenalesFuertes @story-9.3 @ac-1', (t) => {
  const { matchGlob } = require(path.join(SCRIPTS, 'lib', 'match-glob.js'));
  const faltan = [];
  for (const nombre of Object.keys(PAQUETES)) {
    const p = PAQUETES[nombre];
    if (!fs.existsSync(p.archivo)) { faltan.push(nombre); continue; }
    const s = SS().validarSenales(JSON.parse(fs.readFileSync(p.archivo, 'utf8')).shortPathSignals, nombre);
    assert.deepStrictEqual(s.avisos, [], nombre);
    const datos = s.validas.filter((x) => x.strength === 'strong' && x.id !== 'migracion-destructiva');
    assert.ok(datos.length >= 1, `${nombre}: sin señales fuertes de datos`);
    for (const ext of p.cubre) {
      const rel = `src/algo/archivo${ext}`;
      assert.ok(datos.some((x) => !x.files || x.files.some((g) => matchGlob(rel, g))), `${nombre}: ninguna señal de datos cubre ${ext}`);
    }
  }
  // una señal fuerte sin `files` cubre todas las terminaciones: un .java no da «no medido»
  const d = repo(t);
  escribir(d, 'src/Cliente.java', 'class Cliente {}\n');
  const todo = [{ id: 'todo', strength: 'strong', pattern: 'nunca-esto', says: 'cualquier cosa' }];
  assert.deepStrictEqual(sinDetector(buscar(carril([d]), todo)), []);
  // y la de migraciones no cuenta como cobertura
  const mig = senalesDe(t, 'go').filter((x) => x.id === 'migracion-destructiva');
  assert.strictEqual(mig.length, 1);
  assert.strictEqual(sinDetector(buscar(carril([d]), mig)).length, 1);
  if (faltan.length) t.diagnostic(faltan.map(NO_MEDIDO).join('; '));
});

test('T2 SenalNextjs_FiltroPorUsuario_Dispara @story-9.3 @ac-1 @ac-2', (t) => {
  const s = senalesDe(t, 'nextjs-postgres');
  if (!s) return;
  const r = disparos(t, s, 'src/db/clientes.ts', ['  .where(eq(clientes.userId, uid))', "const userIdLabel = 'Usuario'",
    'const rows = await sql`select * from c where userId = $1`', 'const session = await auth()', 'export const titulo = "Clientes"']);
  assert.deepStrictEqual(r['  .where(eq(clientes.userId, uid))'], ['filtro-por-usuario']);
  assert.strictEqual(r["const userIdLabel = 'Usuario'"], undefined);
  assert.deepStrictEqual(r['const rows = await sql`select * from c where userId = $1`'], ['filtro-por-usuario']);
  assert.deepStrictEqual(r['const session = await auth()'], ['sesion-o-rol']);
  assert.strictEqual(r['export const titulo = "Clientes"'], undefined);
  const sql = disparos(t, s, 'db/politicas.sql', ['CREATE POLICY por_dueno ON c USING (owner_id = current_user_id());', 'ALTER TABLE c ADD COLUMN email text;']);
  assert.deepStrictEqual(sql['CREATE POLICY por_dueno ON c USING (owner_id = current_user_id());'], ['politica-sql']);
  assert.strictEqual(sql['ALTER TABLE c ADD COLUMN email text;'], undefined);
});

test('T3 SenalGo_UsuarioDelContexto_Dispara @story-9.3 @ac-1 @ac-2', (t) => {
  const s = senalesDe(t, 'go');
  const r = disparos(t, s, 'internal/api/clientes.go', ['uid := ctx.Value(userKey)', '// user docs',
    'r.Use(RequireRole("admin"))', 'rows, err := db.Query("SELECT * FROM c WHERE owner_id = $1", uid)', 'fmt.Println("hola")']);
  assert.deepStrictEqual(r['uid := ctx.Value(userKey)'], ['usuario-del-contexto']);
  assert.strictEqual(r['// user docs'], undefined);
  assert.deepStrictEqual(r['r.Use(RequireRole("admin"))'], ['autorizacion']);
  assert.deepStrictEqual(r['rows, err := db.Query("SELECT * FROM c WHERE owner_id = $1", uid)'], ['filtro-por-usuario']);
  assert.strictEqual(r['fmt.Println("hola")'], undefined);
  // la prueba de Go no cuenta
  assert.deepStrictEqual(disparos(t, s, 'internal/api/clientes_test.go', ['uid := ctx.Value(userKey)']), {});
});

test('T4 SenalFastapi_DependenciaDeUsuario_Dispara @story-9.3 @ac-1 @ac-2', (t) => {
  const s = senalesDe(t, 'svelte-fastapi');
  const r = disparos(t, s, 'app/routers/items.py', ['    user = Depends(get_current_user)', 'username_hint = ""',
    '    return db.query(Item).filter(Item.owner_id == user.id).all()', 'TITULO = "Items"']);
  assert.deepStrictEqual(r['    user = Depends(get_current_user)'], ['usuario-actual']);
  assert.strictEqual(r['username_hint = ""'], undefined);
  assert.deepStrictEqual(r['    return db.query(Item).filter(Item.owner_id == user.id).all()'], ['filtro-por-dueno']);
  assert.strictEqual(r['TITULO = "Items"'], undefined);
  const pantalla = disparos(t, s, 'src/routes/Items.svelte', ['{#if user.role === "admin"}', '<h1>Items</h1>']);
  assert.deepStrictEqual(pantalla['{#if user.role === "admin"}'], ['rol-en-pantalla']);
  assert.strictEqual(pantalla['<h1>Items</h1>'], undefined);
});

// el texto de las tres señales de la copia del privado (historia 8.196), que pasan al perfil tal cual
const BIZUIT_8196 = [
  { id: 'proceso', strength: 'strong', files: ['**/*.ts', '**/*.tsx'],
    exclude: ['**/sdk.config.ts', '**/*.test.*', '**/*.spec.*', '**/tests/**', '**/__tests__/**'],
    pattern: '\\.process\\.\\w+\\(|processName\\s*:|executeQuery\\(|raiseEvent\\(|getParameters\\(',
    says: 'una llamada a un proceso' },
  { id: 'rol-en-pantalla', strength: 'strong', files: ['**/*.ts', '**/*.tsx', '**/*.js', '**/*.jsx'],
    exclude: ['**/*.test.*', '**/*.spec.*', '**/tests/**', '**/__tests__/**'],
    pattern: '\\b(?:tieneRol\\w*|esAdmin\\w*|hasRole\\w*)\\(|\\broles\\.(?:some|includes|find)\\(',
    says: 'un chequeo de rol en la pantalla' },
  { id: 'autorizacion', strength: 'strong', files: ['**/*.cs'],
    exclude: ['**/*Tests/**', '**/*.Tests/**', '**/*Tests.cs', '**/tests/**'],
    pattern: 'RequireAuthorization|\\[Authorize|AllowAnonymous|RequireRole|\\bRoles\\s*=|\\bPolicy\\s*=|AddPolicy|IsInRole|RoleConstants',
    says: 'la autorización de un endpoint del backend' },
];

test('T5 Senal_Bizuit_LasDeAntesYLaDeSql @story-9.3 @ac-1', (t) => {
  if (!fs.existsSync(PAQUETES.bizuit.archivo)) { t.skip(NO_MEDIDO('bizuit')); return; }
  const crudas = JSON.parse(fs.readFileSync(PAQUETES.bizuit.archivo, 'utf8')).shortPathSignals;
  for (const esperada of BIZUIT_8196) assert.deepStrictEqual(crudas.find((x) => x.id === esperada.id), esperada, esperada.id);
  const sql = crudas.find((x) => x.id === 'filtro-sql');
  assert.ok(sql && sql.strength === 'strong' && sql.files.includes('**/*.sql'), JSON.stringify(sql));
  const r = disparos(t, senalesDe(t, 'bizuit'), 'db/consultas.sql', ['SELECT * FROM Deudas WHERE IdCliente = @IdCliente', 'GRANT SELECT ON Deudas TO lector', 'SELECT 1']);
  assert.deepStrictEqual(r['SELECT * FROM Deudas WHERE IdCliente = @IdCliente'], ['filtro-sql']);
  assert.deepStrictEqual(r['GRANT SELECT ON Deudas TO lector'], ['filtro-sql']);
  assert.strictEqual(r['SELECT 1'], undefined);
});

// ── sin detector: no medido ─────────────────────────────────────────────────────────────────────────────────────────
/** Los paquetes de fábrica de esta copia, activos por la organización, con el `cargar` de verdad. */
function deFabrica(t) {
  conEnv(t, { TYCON_PACKS_DIR: path.join(RAIZ, 'packs'), TYCON_PACKS_DEFAULT: 'all' });
}
const frenar = (a, h, repos) => brake().frenoDeDatos(a, SID, h, repos, { sinSeguir: true });

test('T7 FrenoDeDatos_TerminacionSinDetector_NoMedidoFrena @story-9.3 @ac-4', (t) => {
  deFabrica(t);
  const d = repo(t, { 'src/Viejo.java': 'class Viejo {}\n' });
  escribir(d, 'src/Cliente.java', 'class Cliente { String nombre; }\n');
  const h = home(t);
  const a = carril([d]);
  const r = frenar(a, h, [d]);
  assert.ok(r && r.texto && r.huella, JSON.stringify(r));
  assert.match(r.texto, /No guardo: no tengo cómo medir/);
  assert.match(r.texto, /no tengo detector de quién ve qué dato para \.java, src\/Cliente\.java/);
  assert.match(r.texto, /adhoc allow-data-change --changed/);
  // con el click sobre esa huella, pasa
  const permitido = { ...a, datosPermitido: { huella: r.huella } };
  assert.ok(!(frenar(permitido, h, [d]) || {}).texto);
  // sumar otro archivo sin detector cambia la huella: frena de nuevo
  escribir(d, 'src/Pedido.java', 'class Pedido {}\n');
  const otra = frenar(permitido, h, [d]);
  assert.ok(otra && otra.texto && otra.huella !== r.huella, JSON.stringify(otra));
  // un borrado también cuenta, como borrado
  const e = repo(t, { 'src/Viejo.java': 'class Viejo {}\n' }, 'borra');
  fs.rmSync(path.join(e, 'src', 'Viejo.java'));
  const b = buscar(carril([e]), (x) => SS().cargar({ repo: x }).senales);
  assert.deepStrictEqual(sinDetector(b).map((x) => [x.file, x.texto, x.borrada]), [['src/Viejo.java', '.java', true]]);
  const fb = frenar(carril([e]), h, [e]);
  assert.ok(fb && fb.texto, JSON.stringify(fb));
});

test('T8 FrenoDeDatos_FueraDeLaListaOPrueba_NoFrenaPorNoMedido @story-9.3 @ac-5', (t) => {
  deFabrica(t);
  const d = repo(t);
  for (const f of ['README.md', 'estilo.css', 'deploy.sh', 'src/Cliente.test.java', 'tests/x.py', 'App.Tests/X.cs', 'infra/main.tf', 'pagina.html', 'App.csproj', 'x.ps1', 'datos.json'])
    escribir(d, f, 'algo\n');
  assert.deepStrictEqual(sinDetector(buscar(carril([d]), (x) => SS().cargar({ repo: x }).senales)), []);
  const r = frenar(carril([d]), home(t), [d]);
  assert.ok(!(r && r.texto), JSON.stringify(r));
});

test('T9 Senales_RepoAchicaPaquetes_SiguenLasDelNucleo @story-9.3 @ac-6 @ac-13', (t) => {
  const SENAL = { id: 'filtro', strength: 'strong', files: ['**/*.ts'], pattern: 'where userId', says: 'un filtro por usuario' };
  const dir = carpetaDePaquetes(t, { acme: [SENAL] });
  const d = repo(t, { '.tycon/advisors.yaml': 'packs: []\n' });
  // la organización activa todo; el repo pone `packs: []`: los revisores no tienen paquetes, las señales siguen
  conEnv(t, { TYCON_PACKS_DIR: dir, TYCON_PACKS_DEFAULT: 'all' });
  const c = SS().cargar({ repo: d, packsDir: dir });
  assert.deepStrictEqual(c.senales.filter((s) => s.strength === 'strong').map((s) => s.id), ['filtro']);
  const p = packsLib();
  assert.deepStrictEqual(p.paquetesActivos({ repo: d, instalados: p.cargarPaquetes({ packsDir: dir, banderas: p.BANDERAS }), packsDir: dir }), []);
  // la organización nombra un paquete que no está instalado: PackError, y el freno no guarda
  conEnv(t, { TYCON_PACKS_DEFAULT: 'no-instalado' });
  assert.throws(() => SS().cargar({ repo: d, packsDir: dir }), (e) => e instanceof p.PackError);
  escribir(d, 'src/a.ts', 'export const a = 1;\n');
  const f = frenar(carril([d]), home(t), [d]);
  assert.ok(f && /Sin medir no guarda/.test(f.texto), JSON.stringify(f));
  // con `none`, sólo las débiles: un .ts queda «no medido»
  conEnv(t, { TYCON_PACKS_DEFAULT: 'none' });
  assert.deepStrictEqual(SS().cargar({ repo: d, packsDir: dir }).senales, [...SS().DEBILES]);
  const n = frenar(carril([d]), home(t), [d]);
  assert.ok(n && /no tengo detector de quién ve qué dato para \.ts/.test(n.texto), JSON.stringify(n));
});

test('T10 SenalDebil_Castellano_AvisaYNoConfunde @story-9.3 @ac-7', () => {
  const re = new RegExp(SS().DEBILES[0].path, 'i');
  for (const f of ['Autorizacion.cs', 'RolUsuario.ts', 'roles.ts', 'PermisosTab.tsx', 'AuthorizationPolicy.cs']) assert.ok(re.test(`src/${f}`), f);
  for (const f of ['Controller.cs', 'Payroll.ts', 'Patrol.go', 'author.ts', 'Enrollment.cs']) assert.ok(!re.test(`src/${f}`), f);
});

// ── «sin pruebas» no es verde ───────────────────────────────────────────────────────────────────────────────────────
const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...GIT_ENV } }).trim();
const estado = (h) => path.join(h, '.claude', '.tycon-pipeline');
function conCarril(h, sid, extra) {
  fs.mkdirSync(path.join(estado(h), 'adhoc'), { recursive: true });
  const ts = new Date().toISOString();
  fs.writeFileSync(path.join(estado(h), 'adhoc', `${sid}.json`), JSON.stringify({ reason: 'el combo de clientes', maxFiles: 5, files: [], declaredAt: ts, lastTouch: ts, firmadaEn: ts, datos: 'sin-cambio', ...extra }));
  fs.appendFileSync(path.join(estado(h), 'gates.log'), `${JSON.stringify({ ts, name: 'adhoc-lane-signed', status: 'ok', destino: sid })}\n`);
}
function marker(h, sid, args, cwd) {
  const env = { ...process.env, HOME: h, USERPROFILE: h, CLAUDE_CODE_SESSION_ID: sid };
  delete env.NODE_OPTIONS;
  return spawnSync(process.execPath, [MARKER, ...args], { cwd, encoding: 'utf8', env });
}
const guardar = (dir, sid, h) => brake().decidir({ command: 'git commit -m x', cwd: dir, sid, home: h });
/** Un paquete de juguete que cubre el .js del carril: el freno de datos no se mete en estas pruebas. */
function paqueteDelJs(t) {
  const dir = carpetaDePaquetes(t, { acme: [{ id: 'js', strength: 'strong', files: ['**/*.js'], pattern: 'nunca-esto', says: 'algo' }] });
  conEnv(t, { TYCON_PACKS_DIR: dir, TYCON_PACKS_DEFAULT: 'all' });
}
/** Repos con `main` empujada, declarados entre sí; un .js preparado en cada uno y el carril sobre todos. */
function reposConCodigo(t, h, sid, nombres) {
  const raiz = tmp(t, 'nucleo-pruebas-');
  const dirs = nombres.map((n) => {
    const origen = path.join(raiz, `${n}-origen.git`);
    const d = path.join(raiz, n);
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origen]);
    execFileSync('git', ['init', '-q', '-b', 'main', d]);
    git(d, 'remote', 'add', 'origin', origen);
    escribir(d, 'README.md');
    if (nombres.length > 1) escribir(d, '.tycon/advisors.yaml', `repo_group: [${nombres.filter((x) => x !== n).join(', ')}]\n`);
    git(d, 'add', '.');
    git(d, 'commit', '-qm', 'base');
    git(d, 'push', '-q', 'origin', 'main');
    git(d, 'remote', 'set-head', 'origin', 'main');
    return d;
  });
  const archivos = dirs.map((d) => { const f = escribir(d, 'src/a.js'); git(d, 'add', '.'); git(d, 'switch', '-q', '-c', 'arreglo'); return f; });
  conCarril(h, sid, { allowedFiles: archivos, files: archivos, bases: Object.fromEntries(dirs.map((d) => [d, { sha: git(d, 'rev-parse', 'main'), traida: true }])), cwd: dirs[0] });
  return dirs;
}
const imprime = (texto) => ['--', process.execPath, '-e', `process.stdout.write(${JSON.stringify(texto)}); process.exit(0)`];
const CERO = {
  node: 'TAP version 13\n1..0\n# tests 0\n# suites 0\n# pass 0\n# fail 0\n',
  vitest: '\n RUN  v1.6.0 /app\n\nNo test files found, exiting with code 0\n',
  jest: 'No tests found, exiting with code 0\nRun with `--passWithNoTests` to exit with code 0\n',
  dotnet: 'Build succeeded.\nNo test is available in /app/bin/Debug/net8.0/App.dll. Make sure that test discoverer & executors are registered.\n',
  pytest: '============================= test session starts ==============================\ncollected 0 items\n\n============================ no tests ran in 0.01s =============================\n',
  go: '?   \texample.com/app\t[no test files]\n?   \texample.com/app/internal\t[no test files]\n',
};

test('T11 FrenoDePruebas_CeroPruebas_NoEsVerde @story-9.3 @ac-8', (t) => {
  paqueteDelJs(t);
  for (const [corredor, salida] of Object.entries(CERO)) {
    const h = home(t);
    const sid = `s-${corredor}`;
    const [dir] = reposConCodigo(t, h, sid, ['producto']);
    const r = marker(h, sid, ['adhoc', 'test', ...imprime(salida)], dir);
    assert.strictEqual(r.status, 1, `${corredor}: ${r.stderr}`);
    assert.match(r.stderr, /sin pruebas: el comando no corrió ninguna/, corredor);
    assert.doesNotMatch(r.stderr, /en verde/, corredor);
    const g = guardar(dir, sid, h);
    assert.ok(g && /faltan las pruebas/.test(g.texto) && /no corrió ninguna prueba/.test(g.texto), `${corredor}: ${JSON.stringify(g)}`);
  }
  // dos repos: uno con pruebas y otro sin: no guarda y nombra el que no tiene
  const h = home(t);
  const [B, F] = reposConCodigo(t, h, 's-dos', ['B', 'F']);
  assert.strictEqual(marker(h, 's-dos', ['adhoc', 'test', '--repo', 'B', ...imprime('# tests 3\n# pass 3\n')], B).status, 0);
  assert.strictEqual(marker(h, 's-dos', ['adhoc', 'test', '--repo', 'F', ...imprime(CERO.jest)], B).status, 1);
  const g = guardar(B, 's-dos', h);
  assert.ok(g && /faltan las pruebas de F/.test(g.texto) && /no corrió ninguna prueba/.test(g.texto), JSON.stringify(g));
  void F;
});

test('T12 FrenoDePruebas_NoSeSabe_ComoHoyConAviso @story-9.3 @ac-9', (t) => {
  paqueteDelJs(t);
  const h = home(t);
  const [dir] = reposConCodigo(t, h, 's-nose', ['producto']);
  const r = marker(h, 's-nose', ['adhoc', 'test', ...imprime('todo bien\n')], dir);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stderr, /en verde; anotado en el camino corto \(no pude saber cuántas pruebas corrió\)/);
  const g = guardar(dir, 's-nose', h);
  assert.ok(!(g && g.texto), JSON.stringify(g));
  // `go test` con más paquetes de los que entran en lo guardado: no se puede decidir
  const largo = Array.from({ length: 120 }, (_, i) => `?   \texample.com/app/paquete${i}\t[no test files]`).join('\n');
  const h2 = home(t);
  const [d2] = reposConCodigo(t, h2, 's-go', ['producto']);
  const r2 = marker(h2, 's-go', ['adhoc', 'test', '--', process.execPath, '-e', `process.stdout.write(${JSON.stringify(`ok  \texample.com/app/primero\t0.1s\n${largo}\n`)})`, 'go test ./...'], d2);
  assert.strictEqual(r2.status, 0, r2.stderr);
  assert.match(r2.stderr, /no pude saber cuántas pruebas corrió/);
  assert.ok(!(guardar(d2, 's-go', h2) || {}).texto);
});

test('T15 ZeroTests_ReconoceCadaCorredor @story-9.3 @ac-8 @ac-9', () => {
  for (const [corredor, salida] of Object.entries(CERO)) assert.strictEqual(cuantasPruebas(salida, corredor === 'go' ? 'go test ./...' : 'npm test'), 0, corredor);
  const CON = {
    node: ['ℹ tests 12\nℹ suites 0\nℹ pass 12\n', 12],
    vitest: [' Test Files  2 passed (2)\n      Tests  7 passed (7)\n   Start at  10:00:00\n', 7],
    jest: ['Test Suites: 1 passed, 1 total\nTests:       4 passed, 4 total\n', 4],
    dotnet: ['Passed!  - Failed:     0, Passed:     5, Skipped:     0, Total:     5, Duration: 1 s - App.Tests.dll (net8.0)\n', 5],
    pytest: ['============================== 3 passed in 0.12s ===============================\n', 3],
    go: ['ok  \texample.com/app\t0.012s\n?   \texample.com/app/cmd\t[no test files]\n', 1],
  };
  for (const [corredor, [salida, n]] of Object.entries(CON)) assert.strictEqual(cuantasPruebas(salida, 'x'), n, corredor);
  // con colores de la consola, igual
  assert.strictEqual(cuantasPruebas('\x1b[2m      Tests \x1b[22m \x1b[1m\x1b[32m7 passed\x1b[39m\x1b[22m\x1b[90m (7)\x1b[39m\n', 'npx vitest run'), 7);
  // `go test -run` que no encuentra ninguna: cero
  assert.strictEqual(cuantasPruebas('ok  \texample.com/app\t0.01s [no tests to run]\n', 'go test -run X ./...'), 0);
  // un corredor que no conozco, o una salida vacía: no se sabe
  assert.strictEqual(cuantasPruebas('todo bien\n', 'make check'), null);
  assert.strictEqual(cuantasPruebas('', 'npm test'), null);
  // recortada: los paquetes de go que entran no alcanzan para decir cero
  const largo = Array.from({ length: 120 }, (_, i) => `?   \texample.com/app/paquete${i}\t[no test files]`).join('\n').slice(-4000);
  assert.strictEqual(largo.length, 4000);
  assert.strictEqual(cuantasPruebas(largo, 'go test ./...'), null);
});

// ── una migración que borra datos ───────────────────────────────────────────────────────────────────────────────────
const DISPARAN = ['ALTER TABLE c DROP COLUMN email', 'DROP SCHEMA viejo CASCADE;', 'Drop Table c;', 'truncate table c', 'delete from c;',
  'UPDATE c SET a = 1;', 'update c set a = 1;', 'DELETE FROM c'];
const NO_DISPARAN = ['ADD COLUMN email text', 'DELETE FROM c WHERE id = 1;', 'update c set a = 1 where id = 2;', 'SELECT dropped_at FROM c'];

test('T16 SenalMigracionDestructiva_Dispara @story-9.3 @ac-4 @ac-10', (t) => {
  const medidos = [];
  for (const nombre of Object.keys(PAQUETES)) {
    if (!fs.existsSync(PAQUETES[nombre].archivo)) continue;
    const s = SS().validarSenales(JSON.parse(fs.readFileSync(PAQUETES[nombre].archivo, 'utf8')).shortPathSignals, nombre).validas;
    const mig = s.filter((x) => x.id === 'migracion-destructiva');
    assert.strictEqual(mig.length, 1, nombre);
    // (a) la misma señal en los cuatro; el DELETE partido, con el WHERE en el renglón de abajo, también dispara
    const r = disparos(t, mig, 'db/migraciones/0007_limpieza.sql', [...DISPARAN, '  WHERE id = 1;', ...NO_DISPARAN]);
    for (const l of DISPARAN) assert.deepStrictEqual(r[l], ['migracion-destructiva'], `${nombre}: ${l}`);
    for (const l of NO_DISPARAN) assert.strictEqual(r[l], undefined, `${nombre}: ${l}`);
    // (b) sólo .sql; (c) un .sql de prueba no cuenta
    assert.deepStrictEqual(disparos(t, mig, 'src/limpiar.ts', ['// drop table']), {}, nombre);
    assert.deepStrictEqual(disparos(t, mig, 'db/tests/limpiar.sql', ['DROP TABLE c']), {}, nombre);
    medidos.push(nombre);
  }
  assert.ok(medidos.includes('go') && medidos.includes('svelte-fastapi'), medidos.join(','));
  // (d) sin paquetes, un .sql es «no medido»
  const d = repo(t);
  escribir(d, 'db/m.sql', 'ADD COLUMN email text\n');
  assert.deepStrictEqual(sinDetector(buscar(carril([d]), [...SS().DEBILES])).map((h) => h.texto), ['.sql']);
  // (e) con svelte-fastapi solo, también: la señal de migraciones no cubre
  assert.deepStrictEqual(sinDetector(buscar(carril([d]), senalesDe(t, 'svelte-fastapi'))).map((h) => h.texto), ['.sql']);
  const faltan = Object.keys(PAQUETES).filter((n) => !medidos.includes(n));
  if (faltan.length) t.diagnostic(faltan.map(NO_MEDIDO).join('; '));
});
