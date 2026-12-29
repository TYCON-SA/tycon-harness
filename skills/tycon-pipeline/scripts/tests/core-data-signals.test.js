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
const { emptyGitConfig } = require('../../../../scripts/tests/lib/empty-git-config.js');
const { spawnSync, execFileSync } = require('child_process');

// git sin la configuración global ni la del sistema de la máquina, en este proceso y en los que lanza (la biblioteca que
// mide también corre git): un `core.autocrlf=input` global de quien corre la prueba cambia lo que guarda el primer commit
// de un repo de juguete, y T20 vería cambiado un renglón que no cambió. Tampoco la que llega por el ambiente
// (`GIT_CONFIG_COUNT` y sus pares, `GIT_CONFIG_PARAMETERS`)
process.env.GIT_CONFIG_GLOBAL = emptyGitConfig();
process.env.GIT_CONFIG_NOSYSTEM = '1';
for (const k of Object.keys(process.env)) if (/^GIT_CONFIG_(?:COUNT|KEY_\d+|VALUE_\d+|PARAMETERS)$/.test(k)) delete process.env[k];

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
  // el `topic` (el tema del que también es detector, @story-9.4) no cambia la señal del freno: se compara sin él
  const sinTema = (s) => { if (!s) return s; const { topic, ...resto } = s; void topic; return resto; };
  for (const esperada of BIZUIT_8196) assert.deepStrictEqual(sinTema(crudas.find((x) => x.id === esperada.id)), esperada, esperada.id);
  const sql = crudas.find((x) => x.id === 'filtro-sql');
  assert.ok(sql && sql.strength === 'strong' && sql.files.includes('**/*.sql'), JSON.stringify(sql));
  const r = disparos(t, senalesDe(t, 'bizuit'), 'db/consultas.sql', ['SELECT * FROM Deudas WHERE IdCliente = @IdCliente', 'GRANT SELECT ON Deudas TO lector', 'SELECT 1']);
  assert.deepStrictEqual(r['SELECT * FROM Deudas WHERE IdCliente = @IdCliente'], ['filtro-sql']);
  assert.deepStrictEqual(r['GRANT SELECT ON Deudas TO lector'], ['filtro-sql']);
  assert.strictEqual(r['SELECT 1'], undefined);
});

// ── sin detector: no medido ─────────────────────────────────────────────────────────────────────────────────────────
/** El paquete que publica el arnés, activo por la organización, con el `cargar` de verdad. Por su nombre y no `all`: con los
 *  del equipo al lado (el árbol armado del privado), sus detectores miden más terminaciones y suman señales. */
function deFabrica(t) {
  conEnv(t, { TYCON_PACKS_DIR: path.join(RAIZ, 'packs'), TYCON_PACKS_DEFAULT: 'go' });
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
  // el comando de la firma va con la ruta entera: con `$HOME` el freno de la consola lo niega (T-2136)
  const pedido = r.texto.split('\n').find((l) => l.includes('allow-data-change'));
  assert.ok(!pedido.includes('$HOME') && /node "[^"$]*marker\.js"/.test(pedido), pedido);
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
  // `go test` con más paquetes de los que entran en lo guardado: `adhoc test` cuenta sobre la salida entera, y ve el
  // paquete con pruebas que el recorte pierde (sobre lo guardado, en cambio, no se puede decidir)
  const largo = Array.from({ length: 120 }, (_, i) => `?   \texample.com/app/paquete${i}\t[no test files]`).join('\n');
  const h2 = home(t);
  const [d2] = reposConCodigo(t, h2, 's-go', ['producto']);
  const salidaGo = `ok  \texample.com/app/primero\t0.1s\n${largo}\n`;
  assert.strictEqual(cuantasPruebas(salidaGo.slice(-4000), 'go test ./...'), null, 'sobre lo guardado no se sabe');
  const r2 = marker(h2, 's-go', ['adhoc', 'test', '--', process.execPath, '-e', `process.stdout.write(${JSON.stringify(salidaGo)})`, 'go test ./...'], d2);
  assert.strictEqual(r2.status, 0, r2.stderr);
  assert.match(r2.stderr, /en verde; anotado en el camino corto\./);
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

// ── el detector propio del código del arnés (@T-576) ────────────────────────────────────────────────────────────────
const DEL_ARNES = () => SS().validarSenales(SS().DEL_ARNES, 'arnés');
const cargarComo = (arnes) => (o) => SS().cargar({ ...o, esDelArnes: () => arnes });
const NEUTRO = 'const x = leer(archivo);';

test('T17 DelArnes_RepoDelArnes_CubreSuCodigoSinPaquetes @T-576', (t) => {
  assert.deepStrictEqual(DEL_ARNES().avisos, []);
  // la organización no activa ningún paquete: en un repo del arnés, su código no queda «sin detector»
  conEnv(t, { TYCON_PACKS_DIR: carpetaDePaquetes(t, {}), TYCON_PACKS_DEFAULT: 'none' });
  const d = repo(t);
  const propios = ['scripts/tools/a.js', 'scripts/lib/b.mjs', 'scripts/lib/c.cjs', 'mods/x/hooks/d.tsx', 'mods/x/types/e.d.ts', 'scripts/f.py'];
  for (const f of propios) escribir(d, f, `${NEUTRO}\n`);
  const conDetector = buscar(carril([d]), (x) => cargarComo(true)({ repo: x }).senales);
  assert.deepStrictEqual(conDetector.fallas, []);
  assert.deepStrictEqual(conDetector.hallazgos, []);
  const pasa = brake().frenoDeDatos(carril([d]), SID, home(t), [d], { sinSeguir: true, cargar: cargarComo(true) });
  assert.ok(!(pasa && pasa.texto), JSON.stringify(pasa));
  // el mismo cambio en un repo de producto: cada archivo «sin detector», y el freno no guarda
  const sinDetectorEnProducto = sinDetector(buscar(carril([d]), (x) => cargarComo(false)({ repo: x }).senales)).map((h) => h.file).sort();
  assert.deepStrictEqual(sinDetectorEnProducto, [...propios].sort());
  const frena = brake().frenoDeDatos(carril([d]), SID, home(t), [d], { sinSeguir: true, cargar: cargarComo(false) });
  assert.ok(frena && /no tengo detector de quién ve qué dato/.test(frena.texto), JSON.stringify(frena));
  // un lenguaje en que no está escrito el arnés sigue «sin detector», también en su repo
  const e = repo(t, {}, 'otro');
  escribir(e, 'src/Cliente.java', 'class Cliente {}\n');
  assert.deepStrictEqual(sinDetector(buscar(carril([e]), (x) => cargarComo(true)({ repo: x }).senales)).map((h) => h.texto), ['.java']);
});

const DE_LA_REGLA = {
  'if (!people.puedeVer(ctx, corrida, quien)) continue;': 'llamada-a-la-regla',
  'const lista = listaDeAcceso(config);': 'llamada-a-la-regla',
  'const m = mantenedores (config, process.env.X);': 'llamada-a-la-regla',
  'return access.filtrar(datos, quien);': 'llamada-a-la-regla',
  "if (quien.rol === 'maintainer') return todo;": 'rol-de-quien-entra',
  "if (rol !== 'person') return [];": 'rol-de-quien-entra',
  "const ve = 'maintainer' === pedido.rol;": 'rol-de-quien-entra',
  "entradas.push({ role: 'dev', emails });": 'rol-de-quien-entra',
  "{ method: 'GET', path: '/arnes', needs: ['maintainer', 'person'], ver },": 'rol-de-quien-entra',
  'if (!r.needs.includes(quien.rol)) return prohibido();': 'rol-de-quien-entra',
  "const solo = ['maintainer'];": 'rol-de-quien-entra',
  "    case 'person': return propias;": 'rol-de-quien-entra',
  "return { rol: 'person', ...datos };": 'rol-de-quien-entra',
  'const ocultas = cfg.people.hidden_machines || [];': 'lista-de-acceso',
  'const lista = cfg.site?.access;': 'lista-de-acceso',
  'const primero = process.env.SITE_FIRST_MAINTAINER;': 'lista-de-acceso',
  'const lista = operations.site.access;': 'lista-de-acceso',
};
const NO_SON_DE_LA_REGLA = [
  "if (m.role !== 'assistant') continue;", "if (n.role === 'tabpanel') return n;", "if (rol === 'ledger-visible') x();",
  'const filas = filtrar(lineas, patron);', "const ramas = ['dev', 'main'];", 'const v = cfg.site.accessible;', 'const v = puedeVerse;', '// los mantenedores del repo', NEUTRO,
];

test('T18 DelArnes_LaReglaDeQuienVe_DisparaSoloEnLoSuyo @T-576', (t) => {
  conEnv(t, { TYCON_PACKS_DIR: carpetaDePaquetes(t, {}), TYCON_PACKS_DEFAULT: 'none' });
  const senales = DEL_ARNES().validas;
  const r = disparos(t, senales, 'scripts/site/tabs/runs.js', [...Object.keys(DE_LA_REGLA), ...NO_SON_DE_LA_REGLA]);
  for (const [l, id] of Object.entries(DE_LA_REGLA)) assert.deepStrictEqual(r[l], [id], l);
  for (const l of NO_SON_DE_LA_REGLA) assert.strictEqual(r[l], undefined, l);
  // los dos archivos de la regla: cualquier renglón que cambie, aunque sea neutro
  for (const f of ['scripts/lib/people.js', 'scripts/site/access.js']) assert.deepStrictEqual(disparos(t, senales, f, [NEUTRO]), { [NEUTRO]: ['regla-de-quien-ve'] }, f);
  // una prueba no cuenta, y un archivo que no es código del arnés tampoco
  assert.deepStrictEqual(disparos(t, senales, 'scripts/tests/access.test.js', Object.keys(DE_LA_REGLA)), {});
  assert.deepStrictEqual(disparos(t, senales, 'scripts/site/tests/x.js', Object.keys(DE_LA_REGLA)), {});
  assert.deepStrictEqual(disparos(t, senales, 'guides/organization-site.md', Object.keys(DE_LA_REGLA)), {});
  // con la señal, el freno de guardar no guarda y nombra lo que encontró
  const d = repo(t, { 'scripts/site/views.js': `${NEUTRO}\n` });
  escribir(d, 'scripts/site/views.js', `${NEUTRO}\nif (quien.rol === 'maintainer') return todo;\n`);
  const f = brake().frenoDeDatos(carril([d]), SID, home(t), [d], { sinSeguir: true, cargar: cargarComo(true) });
  assert.ok(f && /una decisión por el rol de quien entra al sitio, scripts\/site\/views\.js:2/.test(f.texto), JSON.stringify(f));
});

test('T19 DelArnes_RepoDeProducto_ElCriterioDeVerdadNoLaCarga @T-576', (t) => {
  conEnv(t, { TYCON_PACKS_DIR: carpetaDePaquetes(t, {}), TYCON_PACKS_DEFAULT: 'none' });
  const d = repo(t);
  // sin `esDelArnes`, decide el criterio del arnés: un repo de juguete no es del arnés
  assert.deepStrictEqual(SS().cargar({ repo: d }).senales, [...SS().DEBILES]);
  // sin repo, tampoco: las del arnés no se suman a ciegas
  assert.deepStrictEqual(SS().cargar({ esDelArnes: () => true }).senales, [...SS().DEBILES]);
  // con el criterio diciendo que sí, se suman todas, después de las de los paquetes y antes de las débiles
  const ids = SS().cargar({ repo: d, esDelArnes: (r) => r === d }).senales.map((s) => s.id);
  assert.deepStrictEqual(ids, [...SS().DEL_ARNES.map((s) => s.id), ...SS().DEBILES.map((s) => s.id)]);
});

test('T20 DelArnes_Windows_BarraInvertidaLetraDeDiscoYCrlf @T-576', (t) => {
  conEnv(t, { TYCON_PACKS_DIR: carpetaDePaquetes(t, {}), TYCON_PACKS_DEFAULT: 'none' });
  const senales = DEL_ARNES().validas;
  const { matchGlob } = require(path.join(SCRIPTS, 'lib', 'match-glob.js'));
  const cubre = (rel) => senales.some((s) => s.files.some((g) => matchGlob(rel, g)) && !s.exclude.some((g) => matchGlob(rel, g)));
  // (a) una ruta con barra invertida: la cubren las mismas señales, y una prueba sigue siendo prueba
  for (const rel of ['scripts\\tools\\a.js', 'mods\\x\\hooks\\d.tsx', 'scripts\\lib\\people.js', 'scripts\\site\\access.js']) assert.ok(cubre(rel), rel);
  assert.ok(!cubre('scripts\\tests\\access.test.js'));
  assert.ok(SS().esDePrueba('scripts\\site\\tests\\x.js'));
  const regla = senales.find((s) => s.id === 'regla-de-quien-ve');
  assert.ok(regla.files.some((g) => matchGlob('scripts\\site\\access.js', g)));
  // (b) un repo con letra de disco: el criterio recibe la ruta tal cual, y decide él
  const vistos = [];
  const ids = SS().cargar({ repo: 'C:\\Users\\dev\\SourceCode\\arnes', esDelArnes: (r) => { vistos.push(r); return true; } }).senales.map((s) => s.id);
  assert.deepStrictEqual(vistos, ['C:\\Users\\dev\\SourceCode\\arnes']);
  assert.deepStrictEqual(ids, [...SS().DEL_ARNES.map((s) => s.id), ...SS().DEBILES.map((s) => s.id)]);
  // con el criterio de verdad, una ruta de Windows que no existe no rompe la carga
  assert.doesNotThrow(() => SS().cargar({ repo: 'D:\\proyectos\\producto' }));
  // (c) archivos con CRLF: las señales disparan igual, y un renglón vacío no cuenta como cambio de la regla
  const d = repo(t, { 'scripts/site/access.js': 'a\r\n', 'scripts/site/views.js': 'a\r\n' }, 'crlf');
  sh(d, 'config', 'core.autocrlf', 'false');
  escribir(d, 'scripts/site/views.js', "a\r\nif (quien.rol === 'maintainer') return todo;\r\nconst m = listaDeAcceso(config);\r\n\r\n");
  escribir(d, 'scripts/site/access.js', 'a\r\n\r\n\r\n');
  const r = buscar(carril([d]), senales);
  assert.deepStrictEqual(r.fallas, []);
  assert.deepStrictEqual(r.hallazgos.map((h) => [h.id, h.file, h.line]).sort(),
    [['llamada-a-la-regla', 'scripts/site/views.js', 3], ['rol-de-quien-entra', 'scripts/site/views.js', 2]]);
  // y el texto que queda en la huella no lleva el retorno de carro
  assert.ok(r.hallazgos.every((h) => !/\r/.test(h.texto)), JSON.stringify(r.hallazgos));
});

// ── lo que confirmó la revisión a fondo de la historia («Ajustes después de la firma») ────────────────────────────

// 🔴 Falla con: dejar Rust, Swift y `.cts` fuera de los lenguajes con datos: el arnés los cuenta como código, y un cambio
//    en uno de ellos pasaba como limpio en vez de «no medido».
test('T21 FrenoDeDatos_RustSwiftCts_NoMedido @story-9.3 @ac-4', (t) => {
  deFabrica(t);
  for (const f of ['src/clientes.rs', 'Sources/Clientes.swift', 'src/clientes.cts']) {
    const d = repo(t, {}, path.basename(f).replace(/\W/g, '-'));
    escribir(d, f, 'leer clientes\n');
    assert.deepStrictEqual(sinDetector(buscar(carril([d]), (x) => SS().cargar({ repo: x }).senales)).map((h) => h.file), [f], f);
  }
});

// 🔴 Falla con: no reconocer como pruebas los archivos de las carpetas de pruebas (los ayudantes, los dobles, los de e2e):
//    cambiar sólo uno de ellos pedía la firma de «no medido». Una carpeta `spec/` o `test/` más adentro sigue siendo código.
test('T22 FrenoDeDatos_AyudantesDePrueba_NoFrenan @story-9.3 @ac-5', (t) => {
  deFabrica(t);
  const d = repo(t);
  for (const f of ['test/helpers.js', 'e2e/flujo.ts', 'web/e2e/flujo.ts', 'spec/cliente_helper.rb', 'conftest.py', 'api/conftest.py', 'src/__mocks__/db.js', 'src/test/java/Ayuda.java', 'playwright/fixtures.ts'])
    escribir(d, f, 'algo\n');
  assert.deepStrictEqual(sinDetector(buscar(carril([d]), (x) => SS().cargar({ repo: x }).senales)), []);
  const e = repo(t, {}, 'adentro');
  for (const f of ['src/spec/cliente.rb', 'lib/test/x.js']) escribir(e, f, 'algo\n');
  assert.deepStrictEqual(sinDetector(buscar(carril([e]), (x) => SS().cargar({ repo: x }).senales)).map((h) => h.file).sort(), ['lib/test/x.js', 'src/spec/cliente.rb']);
});

// 🔴 Falla con: no reconocer el cero de `dotnet test` con un filtro que no coincide o con el SDK en castellano («no sé»,
//    que cuenta como verde), ni el de `node --test`, que cuenta como una prueba cada archivo que no corrió ninguna.
test('T23 ZeroTests_DotnetYNodeQueNoCorrieronNinguna @story-9.3 @ac-8', () => {
  assert.strictEqual(cuantasPruebas('No test matches the given testcase filter `FullyQualifiedName~X` in /r/bin/Debug/net8.0/App.Tests.dll\n', 'dotnet test --filter X'), 0);
  assert.strictEqual(cuantasPruebas('No hay ninguna prueba disponible en /r/bin/Debug/net8.0/App.Tests.dll.\n', 'dotnet test'), 0);
  // node --test: un archivo vacío, o con todas sus pruebas filtradas, da «# tests 1»
  const vacio = '# Subtest: vacio.test.js\nok 1 - vacio.test.js\n  ---\n  duration_ms: 40.1\n  ...\n1..1\n# tests 1\n# suites 0\n# pass 1\n';
  assert.strictEqual(cuantasPruebas(vacio, 'node --test'), 0, 'tap');
  assert.strictEqual(cuantasPruebas('✔ vacio.test.js (28.54ms)\nℹ tests 1\nℹ suites 0\nℹ pass 1\n', 'node --test'), 0, 'spec');
  // un archivo con una prueba y otro vacío: una
  const mezcla = '# Subtest: uno\nok 1 - uno\n  ---\n  duration_ms: 0.4\n  ...\n# Subtest: vacio.test.js\nok 2 - vacio.test.js\n  ---\n  duration_ms: 40.1\n  ...\n1..2\n# tests 2\n';
  assert.strictEqual(cuantasPruebas(mezcla, 'node --test'), 1);
  // un archivo sin pruebas, con la ruta que sea: con un espacio, absoluta (node 18 y 20), de un comodín o de `npm test`
  for (const ruta of ['mi carpeta/vacio.test.js', '/r/app/chequeo.js', 'tests/b.js', 'lib/a.mjs']) {
    assert.strictEqual(cuantasPruebas(`# Subtest: ${ruta}\nok 1 - ${ruta}\n# tests 1\n# pass 1\n`, 'npm test'), 0, ruta);
  }
  // una prueba que no termina como un archivo cuenta, y un archivo sin su `# Subtest:` justo antes también
  assert.strictEqual(cuantasPruebas('# Subtest: lee la configuración\nok 1 - lee la configuración\n# tests 1\n# pass 1\n', 'node --test'), 1);
  assert.strictEqual(cuantasPruebas('# Subtest: otra\nok 1 - vacio.test.js\n# tests 1\n# pass 1\n', 'node --test'), 1, 'sin su # Subtest:');
  // lo que el archivo escribió sin salto de línea queda pegado delante: igual es un archivo sin pruebas
  assert.strictEqual(cuantasPruebas('cargando datos...✔ a.test.js (46.1ms)\nℹ tests 1\nℹ suites 0\nℹ pass 1\nℹ fail 0\n', 'node --test'), 0, 'spec con texto delante');
  assert.strictEqual(cuantasPruebas('▶ cargando ✔ a.test.js (92.9ms)\nℹ tests 1\nℹ suites 0\nℹ pass 1\n', 'node --test'), 0, 'con otra marca delante');
  assert.strictEqual(cuantasPruebas('cargando datos...# Subtest: a.test.js\nok 1 - a.test.js\n# tests 1\n# pass 1\n', 'node --test'), 0, 'tap con texto delante');
  // …aunque sean sólo espacios (sin un carácter visible)
  for (const delante of ['  cargando', '\tcargando', ' ', '  ', '\t']) {
    assert.strictEqual(cuantasPruebas(`${delante}✔ a.test.js (46.1ms)\nℹ tests 1\nℹ pass 1\n`, 'node --test'), 0, JSON.stringify(delante));
  }
  // lo último que escribió el archivo va con sangría (una pila de error, un registro sangrado): su renglón sigue siendo
  // el de un archivo sin pruebas
  const pila = 'SyntaxError: Expected property name\n    at JSON.parse (<anonymous>)\n    at Object.<anonymous> (/r/a.test.js:1:12)\n';
  for (const antes of [pila, 'config:\n  puerto: 3000\n', '  listo\n']) {
    assert.strictEqual(cuantasPruebas(`${antes}✔ a.test.js (93.5ms)\nℹ tests 1\nℹ suites 0\nℹ pass 1\nℹ fail 0\n`, 'node --test'), 0, JSON.stringify(antes));
  }
  assert.strictEqual(cuantasPruebas('  listo\n✔ a.test.js (104ms)\n✔ b.test.js (83ms)\nℹ tests 2\nℹ pass 2\n', 'node --test'), 0, 'dos archivos');
  // una prueba de adentro (con sangría) no es un archivo, ni el cierre de un `describe` que se llama como uno, aunque lo
  // que escribió el archivo quede pegado delante de su encabezado
  assert.strictEqual(cuantasPruebas('▶ a.test.js\n  ✔ lee x.js (1ms)\n▶ a.test.js (3ms)\nℹ tests 1\nℹ pass 1\n', 'node --test'), 1);
  assert.strictEqual(cuantasPruebas('▶ parser.js\n  ✔ separa (0.5ms)\n✔ parser.js (2ms)\nℹ tests 1\nℹ suites 1\nℹ pass 1\n', 'node --test'), 1, 'describe');
  assert.strictEqual(cuantasPruebas('  listo▶ parser.js\n  ✔ parsea (0.6ms)\n✔ parser.js (1.1ms)\nℹ tests 1\nℹ suites 1\nℹ pass 1\n', 'node --test'), 1, 'describe con texto delante');
  assert.strictEqual(cuantasPruebas('▶ parser.js\n  ▶ g\n    ✔ x.js (0.3ms)\n  ✔ g (0.6ms)\n✔ parser.js (0.8ms)\nℹ tests 1\nℹ suites 2\nℹ pass 1\n', 'node --test'), 1, 'anidado');
  // un renglón de la salida del archivo que parece un encabezado, sin su cierre, no esconde a un archivo sin pruebas;
  // tampoco uno con el nombre del archivo (un corredor que pone un cartel por archivo), ni el de otro archivo
  assert.strictEqual(cuantasPruebas('▶ arrancando\n✔ a.test.js (40ms)\nℹ tests 1\nℹ pass 1\n', 'node --test'), 0, 'encabezado suelto');
  assert.strictEqual(cuantasPruebas('▶ test/a.test.js\n✔ test/a.test.js (138ms)\nℹ tests 1\nℹ pass 1\n▶ test/b.test.js\n✔ test/b.test.js (128ms)\nℹ tests 1\nℹ pass 1\n', 'node --test'), 0, 'cartel');
  assert.strictEqual(cuantasPruebas('▶ b.test.js\n✔ a.test.js (31ms)\n✔ b.test.js (29ms)\nℹ tests 2\nℹ pass 2\n', 'node --test'), 0, 'cartel de otro');
  // el cierre de un grupo marcado (`# TODO`, `# SKIP`) también cierra: ni frena de más ni deja un grupo abierto
  assert.strictEqual(cuantasPruebas('▶ modulo\n  ✔ carga a.js (1.1ms)\n✔ modulo (2.2ms) # TODO\nℹ tests 1\nℹ suites 1\nℹ pass 1\n', 'node --test'), 1, 'grupo # TODO');
  assert.strictEqual(cuantasPruebas('▶ grupo\n  ﹣ x (1.1ms) # SKIP\n✔ grupo (2.2ms) # TODO\n▶ grupo\n  ﹣ y (1.1ms) # SKIP\n✔ grupo (2.7ms)\n✔ c.test.js (85ms)\nℹ tests 3\nℹ suites 2\nℹ pass 1\nℹ skipped 2\n', 'node --test'), 0, 'dos grupos del mismo nombre');
  // una prueba que se llama como su grupo no lo cierra: va con la sangría de adentro
  assert.strictEqual(cuantasPruebas('▶ a.js\n  ✔ a.js (1.3ms)\n  ✔ b.js (0.2ms)\n✔ a.js (3.1ms)\nℹ tests 2\nℹ suites 1\nℹ pass 2\n', 'node --test'), 2, 'prueba con el nombre del grupo');
  // y no tarda: muchos encabezados sueltos se leen en una pasada
  const muchos = Array.from({ length: 20000 }, (_, i) => `▶ paso ${i}\n✔ prueba ${i} (1ms)`).join('\n') + '\nℹ tests 20000\nℹ pass 20000\n';
  const desde = Date.now();
  assert.strictEqual(cuantasPruebas(muchos, 'node --test', { entera: true }), 20000);
  assert.ok(Date.now() - desde < 2000, `tardó ${Date.now() - desde} ms`);
  // límite conocido: una prueba de primer nivel cuyo título termina como un archivo se toma por archivo; frena de más,
  // nunca deja pasar un cero
  assert.strictEqual(cuantasPruebas('# Subtest: carga a.test.js\nok 1 - carga a.test.js\n# tests 1\n# pass 1\n', 'node --test'), 0);
  // node 18 y 20: las filtradas salen salteadas; no corrió ninguna
  assert.strictEqual(cuantasPruebas('# Subtest: uno\nok 1 - uno # SKIP test name does not match pattern\n# Subtest: dos\nok 2 - dos # SKIP test name does not match pattern\n1..2\n# tests 2\n# pass 0\n# fail 0\n# cancelled 0\n# skipped 2\n# todo 0\n', 'node --test --test-name-pattern=x'), 0);
});

// 🔴 Falla con: contar las pruebas sobre lo guardado (los últimos 4000 caracteres): con muchos archivos sin pruebas de
//    node el recorte pierde los primeros y deja más de cero, y una corrida de varias partes pierde el resumen de una.
//    `adhoc test` cuenta sobre la salida entera y guarda la cuenta, que es la que usa el freno de guardar.
test('T25 ZeroTests_SeCuentaAntesDeRecortar @story-9.3 @ac-8', (t) => {
  paqueteDelJs(t);
  const h = home(t);
  const [dir] = reposConCodigo(t, h, 's-largo', ['producto']);
  const archivos = Array.from({ length: 150 }, (_, i) => `# Subtest: test/vacio${i}.test.js\nok ${i + 1} - test/vacio${i}.test.js\n  ---\n  duration_ms: 1.5\n  ...`).join('\n');
  const salida = `${archivos}\n1..150\n# tests 150\n# suites 0\n# pass 150\n# fail 0\n`;
  assert.ok(salida.length > 4000, 'la salida pasa lo que se guarda');
  assert.ok(cuantasPruebas(salida.slice(-4000), 'node --test') > 0, 'sobre lo recortado se ve más de cero');
  // la salida es larga para el renglón del comando (en Windows la consola lo corta): el comando va en un archivo
  const guion = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cds-imprime-')), 'imprime.js');
  t.after(() => fs.rmSync(path.dirname(guion), { recursive: true, force: true }));
  fs.writeFileSync(guion, `process.stdout.write(${JSON.stringify(salida)}); process.exit(0);\n`);
  const r = marker(h, 's-largo', ['adhoc', 'test', '--', process.execPath, guion], dir);
  assert.strictEqual(r.status, 1, r.stderr);
  assert.match(r.stderr, /sin pruebas: el comando no corrió ninguna/);
  assert.ok((guardar(dir, 's-largo', h) || {}).texto, 'y el freno de guardar no guarda');
});

// 🔴 Falla con: buscar la frase de «sin pruebas» en toda la salida (una prueba de mocha que se titula «No tests found»
//    daba cero y frenaba el guardado), o medir lo recortado después de sacar los colores (un `go test` recortado con
//    colores se daba por completo y su cero frenaba).
test('T24 ZeroTests_FraseEnUnTituloYRecorteConColores @story-9.3 @ac-8 @ac-9', () => {
  assert.strictEqual(cuantasPruebas('  la lista\n    ✓ No tests found\n    ✔ no tests ran\n\n  5 passing (3ms)\n', 'npm test'), null, 'mocha: no es el resumen');
  assert.strictEqual(cuantasPruebas('  1) No tests found\n', 'npm test'), null);
  // la frase del corredor, en su propio renglón, sigue contando
  assert.strictEqual(cuantasPruebas('No tests found, exiting with code 1\n', 'npx jest'), 0);
  // 4000 caracteres guardados, con colores y \r: sin ellos quedan menos, pero es lo que se recortó
  const linea = '\x1b[33m?\x1b[0m   \texample.com/app/paquete\t[no test files]\r\n';
  const recortada = linea.repeat(Math.ceil(4000 / linea.length)).slice(-4000);
  assert.strictEqual(recortada.length, 4000);
  assert.strictEqual(cuantasPruebas(recortada, 'go test ./...'), null);
});

// ── el texto que no es UTF-8 (T-2144) ───────────────────────────────────────────────────────────────────────────────
// El editor de SQL Server guarda en UTF-16: git lo ve como binario y, leído como UTF-8, trae un nulo entre letra y letra.
const utf16 = (texto) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(texto, 'utf16le')]);
const utf16be = (texto) => { const b = Buffer.from(texto, 'utf16le'); for (let i = 0; i + 1 < b.length; i += 2) { const x = b[i]; b[i] = b[i + 1]; b[i + 1] = x; } return Buffer.concat([Buffer.from([0xfe, 0xff]), b]); };
const idsFuertes = (r) => [...new Set(r.hallazgos.filter((h) => h.strength === 'strong').map((h) => h.id))].sort();

test('T26 SenalesDeDatos_TextoEnUtf16_SeMideComoElUtf8 (T-2144)', (t) => {
  deFabrica(t);
  const senales = (x) => SS().cargar({ repo: x }).senales;
  const BORRA = 'DELETE FROM Clientes;\nDROP TABLE Pedidos;\n';
  for (const [como, bytes] of [['utf-8', Buffer.from(BORRA)], ['utf-16', utf16(BORRA)], ['utf-16 al revés', utf16be(BORRA)]]) {
    for (const preparar of [true, false]) {
      const d = repo(t, {}, 'herramientas');
      escribir(d, 'tools/limpiar.sql', bytes);
      if (preparar) sh(d, 'add', '-A');
      const r = buscar(carril([d]), senales);
      assert.deepStrictEqual(r.fallas, [], `${como}, preparado ${preparar}`);
      assert.deepStrictEqual(idsFuertes(r), ['migracion-destructiva'], `${como}, preparado ${preparar}: ${JSON.stringify(r.hallazgos)}`);
      assert.deepStrictEqual(r.hallazgos.filter((h) => h.id === 'migracion-destructiva').map((h) => h.line), [1, 2], como);
    }
  }
  // un archivo seguido en main que pasa a UTF-16 se mide por sus renglones: lo que ya estaba no dispara
  const d = repo(t, { 'tools/limpiar.sql': 'DELETE FROM Clientes WHERE id = 1;\n' }, 'cambia');
  escribir(d, 'tools/limpiar.sql', utf16('DELETE FROM Clientes WHERE id = 1;\nDROP TABLE Pedidos;\n'));
  const r = buscar(carril([d]), senales);
  assert.deepStrictEqual(r.hallazgos.filter((h) => h.strength === 'strong').map((h) => [h.id, h.texto]), [['migracion-destructiva', 'DROP TABLE Pedidos;']]);
  // un renglón que ya estaba y se mueve cuenta como en el diff de un archivo de texto: borrado y agregado
  for (const [como, cod] of [['utf-8', (x) => Buffer.from(x)], ['utf-16', utf16]]) {
    const m = repo(t, {}, `mueve-${como}`);
    escribir(m, 'tools/orden.sql', cod('DELETE FROM Clientes;\nSELECT 1;\n'));
    sh(m, 'add', '-A');
    sh(m, 'commit', '-qm', 'base');
    sh(m, 'push', '-q', 'origin', 'HEAD:main');
    sh(m, 'fetch', '-q', 'origin');
    escribir(m, 'tools/orden.sql', cod('SELECT 1;\nDELETE FROM Clientes;\n'));
    const rm = buscar(carril([m]), senales);
    assert.deepStrictEqual(rm.hallazgos.filter((h) => h.id === 'migracion-destructiva').map((h) => [h.line, h.borrada]).sort(), [[1, true], [2, false]], `${como}: ${JSON.stringify(rm)}`);
  }
  // un juego de caracteres viejo (Latin-1, sin nulos) se lee como hoy: la señal lo ve
  const l = repo(t, {}, 'latin');
  escribir(l, 'internal/api/clientes.go', Buffer.concat([Buffer.from('// a\xf1o\n', 'latin1'), Buffer.from('uid := ctx.Value(userKey)\n')]));
  assert.deepStrictEqual(idsFuertes(buscar(carril([l]), senales)), ['usuario-del-contexto']);
});

test('T27 SenalesDeDatos_NoSePuedeLeerComoTexto_NoMedido_ElBinarioDeOtraCosaNo (T-2144)', (t) => {
  deFabrica(t);
  const senales = (x) => SS().cargar({ repo: x }).senales;
  // nulos sin la marca de UTF-16, en una terminación que las señales miran: no medido, también en el camino corto
  for (const preparar of [true, false]) {
    const d = repo(t, {}, 'nulos');
    escribir(d, 'tools/limpiar.sql', Buffer.from('DROP TABLE Pedidos;\n', 'utf16le'));
    if (preparar) sh(d, 'add', '-A');
    const r = buscar(carril([d]), senales);
    const nm = r.hallazgos.filter((h) => h.id === SS().SIN_DETECTOR);
    assert.deepStrictEqual(nm.map((h) => [h.file, h.strength]), [['tools/limpiar.sql', 'strong']], `preparado ${preparar}: ${JSON.stringify(r)}`);
    assert.match(nm[0].says, /no pude leer tools\/limpiar\.sql como texto/);
    const f = frenar(carril([d]), home(t), [d]);
    assert.ok(f && /No guardo: no tengo cómo medir/.test(f.texto) && /adhoc allow-data-change/.test(f.texto), JSON.stringify(f));
  }
  // una imagen o un binario de otra cosa no frena, como hoy
  const b = repo(t, {}, 'imagen');
  escribir(b, 'img/logo.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0x0d, 0, 1, 2, 3]));
  escribir(b, 'lib/nativo.dll', Buffer.from([0x4d, 0x5a, 0, 0, 0x90, 0]));
  sh(b, 'add', '-A');
  const rb = buscar(carril([b]), senales);
  assert.deepStrictEqual(rb.hallazgos.filter((h) => h.strength === 'strong'), [], JSON.stringify(rb.hallazgos));
  assert.ok(!(frenar(carril([b]), home(t), [b]) || {}).texto);
});

test('T28 GuardadoEntero_CaminoCorto_TextoEnUtf16_FrenaComoElUtf8 (T-2144)', (t) => {
  deFabrica(t);
  for (const [como, bytes] of [['utf-8', Buffer.from('uid := ctx.Value(userKey)\n')], ['utf-16', utf16('uid := ctx.Value(userKey)\n')]]) {
    const h = home(t);
    const sid = `s-${como}`;
    const d = repo(t, {}, `guardado-${como}`);
    const f = escribir(d, 'internal/api/clientes.go', bytes);
    sh(d, 'add', '-A');
    conCarril(h, sid, { allowedFiles: [f], files: [f], bases: { [d]: { sha: sh(d, 'rev-parse', 'origin/main'), traida: true } }, cwd: d });
    assert.strictEqual(marker(h, sid, ['adhoc', 'test', ...imprime('# tests 3\n# pass 3\n')], d).status, 0, como);
    const g = guardar(d, sid, h);
    assert.ok(g && /No guardo: esto cambia de dónde sale un dato o quién lo ve/.test(g.texto), `${como}: ${JSON.stringify(g)}`);
  }
});
