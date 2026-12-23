#!/usr/bin/env node
/**
 * engram-drift.test.js — los dos chequeos de ENGRAM-PROJECT-NAME-DRIFT-1 (harness-audit.js,
 * categoría Memory Persistence).
 *
 * ── POR QUÉ EXISTE ───────────────────────────────────────────────────────────────────────────
 * engram autodetecta el project name desde el basename del cwd cuando el repo no lo fija. Eso
 * fragmenta la memoria SIN dar error: `mem_search` con el nombre equivocado devuelve
 * "no memories found", que es indistinguible de "este repo todavía no tiene historia". Pasa, por ejemplo,
 * cuando se renombra una carpeta, o cuando la guía manda un nombre y `.engram-project` declara otro; las
 * observaciones que nunca se exportaron a un chunk viven en UNA sola máquina.
 *
 * Los casos de abajo no son decorativos: cada uno es un modo de falla que el chequeo tendría sin ellos.
 *   · sin normalizar mayúsculas, el chequeo acusaría directorios que no tienen
 *     nada roto (`FRESNO`/`fresno` es EL MISMO cajón — engram 1.20 filtra case-insensitive). Un control
 *     que cría lobos se ignora, y se lleva puestos los casos donde sí importaba.
 *   · sin excluir los proyectos transversales, acusaría a todo repo donde alguien tocó el arnés —
 *     guardar bajo `tycon` desde el cwd de un producto es la CONVENCIÓN (engram-workflow.md §2),
 *     no drift. Un control que castiga el comportamiento correcto no sobrevive dos corridas.
 *   · el camino "no pude mirar la DB" tiene que devolver null y NO una lista vacía: "no sé" no es
 *     "está limpio". Es la misma regla que el resto del arnés aplica a los listados atrasados.
 *
 * Correr: node --test scripts/tests/engram-drift.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const AUDIT = path.join(__dirname, '..', 'lib', 'harness-audit.js');
const { scanEngramRepos, engramDirsWithMultipleProjects, CROSS_CUTTING_PROJECTS } = require(AUDIT);

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'engramdrift-'));
const SKIP = !haySqlite3() && 'sin sqlite3';

function haySqlite3() {
  try { execFileSync('sqlite3', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; }
}

// Arma una DB de laboratorio con la forma real de engram: `sessions` + `observations`.
// Las observaciones importan porque el chequeo sólo cuenta nombres que TODAVÍA tienen memoria viva
// (ver el caso `SoloCuentanLosCajonesConMemoriaViva` más abajo). `obs` por fila: cuántas
// observaciones vivas tiene ese project; 0 = cajón vaciado por una consolidación previa.
function dbConSesiones(dir, filas) {
  const db = path.join(dir, 'engram.db');
  const esc = (x) => String(x).replace(/'/g, "''");
  const inserts = [];
  let oid = 0;
  filas.forEach((f, i) => {
    inserts.push(`INSERT INTO sessions VALUES ('s${i}', '${esc(f.project)}', '${esc(f.directory)}');`);
    const n = f.obs === undefined ? 1 : f.obs;
    for (let k = 0; k < n; k++) {
      inserts.push(`INSERT INTO observations VALUES (${++oid}, '${esc(f.project)}', NULL);`);
    }
  });
  const sql = [
    'CREATE TABLE sessions (id TEXT PRIMARY KEY, project TEXT NOT NULL, directory TEXT NOT NULL);',
    'CREATE TABLE observations (id INTEGER PRIMARY KEY, project TEXT, deleted_at TEXT);',
    ...inserts,
  ].join('\n');
  execFileSync('sqlite3', [db], { input: sql });
  return db;
}

// ── Chequeo 1: el PIN (previene) ──────────────────────────────────────────────────────────────

test('scanEngramRepos: separa repos con project name fijado de los que lo dejan a la autodetección', () => {
  const root = tmp();
  const mk = (nombre, opts = {}) => {
    fs.mkdirSync(path.join(root, nombre, '.engram'), { recursive: true });
    if (opts.config) fs.writeFileSync(path.join(root, nombre, '.engram', 'config.json'),
      JSON.stringify({ project_name: opts.config }));
    if (opts.legacy) fs.writeFileSync(path.join(root, nombre, '.engram-project'), opts.legacy + '\n');
  };
  mk('con-config', { config: 'proyecto-a' });
  mk('con-legacy', { legacy: 'proyecto-b' });          // `.engram-project` también cuenta como pin
  mk('sin-nada');                                       // ← el que hay que avisar
  fs.mkdirSync(path.join(root, 'sin-engram'));          // repo sin memoria: ni se mira

  const r = scanEngramRepos(root);
  assert.deepEqual(r.unpinned.map((x) => x.repo), ['sin-nada']);
  assert.deepEqual(r.pinned.map((x) => x.repo).sort(), ['con-config', 'con-legacy']);
  assert.equal(r.pinned.find((x) => x.repo === 'con-config').project, 'proyecto-a');
  assert.equal(r.pinned.find((x) => x.repo === 'con-legacy').project, 'proyecto-b');

  fs.rmSync(root, { recursive: true, force: true });
});

test('scanEngramRepos: un config.json vacío, ilegible o con project_name en blanco NO cuenta como pin', () => {
  const root = tmp();
  const mk = (nombre, contenido) => {
    fs.mkdirSync(path.join(root, nombre, '.engram'), { recursive: true });
    fs.writeFileSync(path.join(root, nombre, '.engram', 'config.json'), contenido);
  };
  mk('roto', '{ esto no es json');
  mk('vacio', '{}');
  mk('blanco', JSON.stringify({ project_name: '   ' }));

  const r = scanEngramRepos(root);
  assert.deepEqual(r.unpinned.map((x) => x.repo).sort(), ['blanco', 'roto', 'vacio'],
    'un pin que no se puede leer es lo mismo que no tener pin — si no, el aviso se pierde justo donde más falta');
  assert.equal(r.pinned.length, 0);

  fs.rmSync(root, { recursive: true, force: true });
});

test('scanEngramRepos: root inexistente no explota (fail-open)', () => {
  const r = scanEngramRepos(path.join(os.tmpdir(), 'no-existe-' + process.pid));
  // No explota Y no inventa repos. Que además DIGA que no pudo mirar lo cubre el test de abajo:
  // acá sólo se fija que el fail-open siga siendo fail-open.
  assert.deepEqual(r.pinned, []);
  assert.deepEqual(r.unpinned, []);
  assert.deepEqual(r.nuncaSincronizo, []);
});

// ── Escaneo de DOS niveles + el tercer estado ───────────────────────────────────
// Mirar sólo los hijos directos de ~/SourceCode es ser ciego justo donde están los casos: hay
// contenedores (la carpeta de arriba no es un repo git) cuyos repos viven un nivel más abajo. Con un
// solo nivel se perderían los repos sin pin y los que declaran el nombre sin haber exportado jamás.
test('scanEngramRepos: ve los sub-repos de un contenedor, y separa "declaró pero nunca sincronizó"', () => {
  const root = tmp();
  const mk = (rel, opts = {}) => {
    const d = path.join(root, rel);
    fs.mkdirSync(path.join(d, '.engram', 'chunks'), { recursive: true });
    if (opts.pin) fs.writeFileSync(path.join(d, '.engram', 'config.json'), JSON.stringify({ project_name: opts.pin }));
    if (opts.git) fs.mkdirSync(path.join(d, '.git'), { recursive: true });
    if (opts.chunks) fs.writeFileSync(path.join(d, '.engram', 'chunks', 'a1b2c3d4.jsonl.gz'), 'x');
    return d;
  };
  mk('Contenedor/SubConPin', { pin: 'proyecto-x', git: true, chunks: true });
  mk('Contenedor/SubSinPin', { git: true });
  mk('Contenedor/SubQueNuncaSincronizo', { pin: 'proyecto-x', git: true });   // pin, git, 0 chunks
  mk('Contenedor', { pin: 'proyecto-x' });                                     // contenedor: sin .git

  const r = scanEngramRepos(root);
  assert.ok(r.pinned.some((x) => x.repo === 'Contenedor/SubConPin'),
    'el sub-repo con pin tiene que aparecer — con un solo nivel de escaneo era invisible');
  assert.deepEqual(r.unpinned.map((x) => x.repo), ['Contenedor/SubSinPin']);
  assert.deepEqual(r.nuncaSincronizo.map((x) => x.repo), ['Contenedor/SubQueNuncaSincronizo'],
    'declarar el nombre y no haber exportado nunca es su propio estado: el pin engaña, el repo parece cubierto');
  assert.ok(!r.nuncaSincronizo.some((x) => x.repo === 'Contenedor'),
    'un contenedor SIN .git no tiene por qué llevar chunks — los suyos viven en los sub-repos');

  fs.rmSync(root, { recursive: true, force: true });
});

// Una copia de trabajo (`git worktree add`) trae el `.engram/` del repo por git: contarla repetía los chunks de cada copia
// (126 copias, 107 s al arrancar). Se reconoce por su `.git` archivo que apunta a `.git/worktrees/`, no por el nombre.
// Mutación: no saltear las copias → `repo--copia` y `cualquier-nombre` aparecen en `pinned`; saltear todo `.git` archivo →
// desaparecen el submódulo y la copia cuyo repo está fuera de la raíz; saltear sin comparar el nombre → desaparece
// `repo--otra-rama`.
test('scanEngramRepos: saltea las copias de trabajo con la memoria de su repo, por su .git y no por su nombre', () => {
  const root = fs.realpathSync(tmp());
  const fuera = fs.realpathSync(tmp());
  const git = (...a) => execFileSync('git', ['-c', 'maintenance.auto=false', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_AUTHOR_NAME: 'p', GIT_AUTHOR_EMAIL: 'p@p', GIT_COMMITTER_NAME: 'p', GIT_COMMITTER_EMAIL: 'p@p',
      GIT_AUTHOR_DATE: '2026-12-04T10:00:00Z', GIT_COMMITTER_DATE: '2026-12-04T10:00:00Z' } });
  const conMemoria = (d, pin) => {
    fs.mkdirSync(path.join(d, '.engram', 'chunks'), { recursive: true });
    fs.writeFileSync(path.join(d, '.engram', 'config.json'), JSON.stringify({ project_name: pin }));
    fs.writeFileSync(path.join(d, '.engram', 'chunks', 'a1b2c3d4.jsonl.gz'), 'x');
  };
  const repoConCommit = (d, pin) => {
    fs.mkdirSync(d, { recursive: true });
    git('-C', d, 'init', '-q', '-b', 'main');
    conMemoria(d, pin);
    git('-C', d, 'add', '-A');
    git('-C', d, 'commit', '-q', '-m', 'memoria');
  };
  repoConCommit(path.join(root, 'repo'), 'proyecto-r');
  git('-C', path.join(root, 'repo'), 'worktree', 'add', '-q', path.join(root, 'repo--copia'));
  git('-C', path.join(root, 'repo'), 'worktree', 'add', '-q', path.join(root, 'cualquier-nombre'));
  // una copia cuya rama fija otro nombre de proyecto es otra memoria: se cuenta
  git('-C', path.join(root, 'repo'), 'worktree', 'add', '-q', path.join(root, 'repo--otra-rama'));
  fs.writeFileSync(path.join(root, 'repo--otra-rama', '.engram', 'config.json'), JSON.stringify({ project_name: 'proyecto-otro' }));
  // el repo vive fuera de la raíz: su única copia en la raíz lo representa
  repoConCommit(path.join(fuera, 'lejano'), 'proyecto-l');
  git('-C', path.join(fuera, 'lejano'), 'worktree', 'add', '-q', path.join(root, 'lejano--copia'));
  // un submódulo tiene un `.git` archivo, pero es un repo propio
  const sub = path.join(root, 'con-sub', 'modulo');
  fs.mkdirSync(path.join(root, 'con-sub', '.git', 'modules', 'modulo'), { recursive: true });
  conMemoria(sub, 'proyecto-s');
  fs.writeFileSync(path.join(sub, '.git'), 'gitdir: ../.git/modules/modulo\n');

  const r = scanEngramRepos(root);
  assert.deepEqual(r.pinned.map((x) => x.repo).sort(), ['con-sub/modulo', 'lejano--copia', 'repo', 'repo--otra-rama']);
  assert.deepEqual(r.unpinned, []);
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(fuera, { recursive: true, force: true });
});

// ── "No pude mirar" NUNCA es "está limpio" ────────────────
// Los tres casos de abajo devolverían exactamente lo mismo que un repo sano: listas vacías. Y una
// lista vacía, río abajo, se lee como "no hay nada raro". Es el modo de falla que estos chequeos
// existen para cazar, adentro de los chequeos.

test('scanEngramRepos: una raíz inexistente NO se lee como "no hay repos"', () => {
  const r = scanEngramRepos(path.join(os.tmpdir(), 'no-existe-' + process.pid));
  assert.deepEqual(r.pinned, []);
  assert.ok(r.error, 'tiene que DECIR que no pudo mirar — si no, cero repos parece salud');
  assert.match(r.error, /no existe/);
});

test('engramChunksSinIndexar: chunks SIN manifest = todos invisibles, no "sano"', () => {
  const root = tmp();
  const d = path.join(root, 'repo', '.engram');
  fs.mkdirSync(path.join(d, 'chunks'), { recursive: true });
  fs.writeFileSync(path.join(d, 'config.json'), JSON.stringify({ project_name: 'p' }));
  fs.writeFileSync(path.join(d, 'chunks', 'aaaaaaaa.jsonl.gz'), 'x');
  fs.writeFileSync(path.join(d, 'chunks', 'bbbbbbbb.jsonl.gz'), 'x');
  // sin manifest.json

  const r = require(AUDIT).engramChunksSinIndexar(root);
  assert.equal(r.length, 1, 'el peor caso posible —NINGÚN chunk indexado— era el que menos ruido hacía');
  assert.deepEqual(r[0].sinIndexar.sort(), ['aaaaaaaa', 'bbbbbbbb']);
  assert.ok(r[0].sinManifest);

  fs.rmSync(root, { recursive: true, force: true });
});

test('engramChunksSinIndexar: manifest SIN carpeta de chunks = entradas fantasma', () => {
  const root = tmp();
  const d = path.join(root, 'repo', '.engram');
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'config.json'), JSON.stringify({ project_name: 'p' }));
  fs.writeFileSync(path.join(d, 'manifest.json'), JSON.stringify({ version: 1, chunks: [{ id: 'zzzzzzzz' }] }));

  const r = require(AUDIT).engramChunksSinIndexar(root);
  assert.equal(r.length, 1);
  assert.deepEqual(r[0].fantasma, ['zzzzzzzz'], 'el índice apunta a un archivo que no está: es una referencia rota, no "todo bien"');

  fs.rmSync(root, { recursive: true, force: true });
});

test('un repo SIN memoria sigue sin reportarse (el filtro no se pasó de largo)', () => {
  const root = tmp();
  fs.mkdirSync(path.join(root, 'repo', 'src'), { recursive: true });
  assert.deepEqual(require(AUDIT).engramChunksSinIndexar(root), []);
  fs.rmSync(root, { recursive: true, force: true });
});

test('las consultas se hacen por ARRAY, así que una ruta con espacios funciona', { skip: SKIP }, () => {
  // 🔴 Windows normal: C:\Program Files\sqlite3.exe. Si se armara una línea
  // de shell, el binario ni se invocaría y la consulta devolvería null, que se leería como "limpio".
  const dir = tmp();
  const conEspacios = path.join(dir, 'Program Files');
  fs.mkdirSync(conEspacios, { recursive: true });
  const shim = path.join(conEspacios, 'sqlite3');
  const real = execFileSync('sh', ['-c', 'command -v sqlite3'], { encoding: 'utf8' }).trim();
  fs.writeFileSync(shim, `#!/bin/sh\nexec ${real} "$@"\n`);
  fs.chmodSync(shim, 0o755);

  const db = path.join(dir, 'engram.db');
  execFileSync('sqlite3', [db], { input: 'CREATE TABLE sessions (id TEXT, project TEXT NOT NULL, directory TEXT NOT NULL);\nCREATE TABLE observations (id INTEGER, project TEXT, deleted_at TEXT);\n' });

  const prev = process.env.TYCON_SQLITE_BIN;
  try {
    process.env.TYCON_SQLITE_BIN = shim;
    delete require.cache[require.resolve(AUDIT)];
    const a = require(AUDIT);
    assert.notStrictEqual(a.engramDirsWithMultipleProjects(db, path.join(dir, 'repos')), null,
      'con la ruta entre espacios la consulta tiene que funcionar, no devolver null');
  } finally {
    if (prev === undefined) delete process.env.TYCON_SQLITE_BIN; else process.env.TYCON_SQLITE_BIN = prev;
    delete require.cache[require.resolve(AUDIT)];
    require(AUDIT);
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

// ── Chequeo 2: el CONTEO por directorio (detecta lo ya fragmentado) ───────────────────────────

test('engramDirsWithMultipleProjects: dos nombres en el mismo directorio = memoria partida', { skip: !haySqlite3() && 'sin sqlite3' }, () => {
  const dir = tmp();
  const scope = path.join(dir, 'repos');
  const db = dbConSesiones(dir, [
    { project: 'ceibo', directory: path.join(scope, 'Ceibo') },
    { project: 'ceiboproject', directory: path.join(scope, 'Ceibo') },
    { project: 'totora', directory: path.join(scope, 'Totora') },   // uno solo: sano
  ]);

  const r = engramDirsWithMultipleProjects(db, scope);
  assert.equal(r.length, 1);
  assert.equal(path.basename(r[0].dir), 'Ceibo');
  assert.deepEqual(r[0].names.sort(), ['ceibo', 'ceiboproject']);

  fs.rmSync(dir, { recursive: true, force: true });
});

test('engramDirsWithMultipleProjects: mayúsculas NO son drift (engram 1.20 filtra case-insensitive)', { skip: !haySqlite3() && 'sin sqlite3' }, () => {
  const dir = tmp();
  const scope = path.join(dir, 'repos');
  const db = dbConSesiones(dir, [
    { project: 'FRESNO', directory: path.join(scope, 'FRESNO') },
    { project: 'fresno', directory: path.join(scope, 'FRESNO') },
  ]);

  assert.deepEqual(engramDirsWithMultipleProjects(db, scope), [],
    'la primera versión contaba esto como drift y hacía saltar 17 repos, ~11 de ellos sanos');

  fs.rmSync(dir, { recursive: true, force: true });
});

test('engramDirsWithMultipleProjects: guardar bajo un proyecto TRANSVERSAL no es drift', { skip: !haySqlite3() && 'sin sqlite3' }, () => {
  const dir = tmp();
  const scope = path.join(dir, 'repos');
  const db = dbConSesiones(dir, [
    { project: 'totora', directory: path.join(scope, 'Totora') },
    { project: 'tycon', directory: path.join(scope, 'Totora') },   // arnés desde el cwd del producto: correcto
  ]);

  assert.deepEqual(engramDirsWithMultipleProjects(db, scope), [],
    'engram-workflow.md §2 manda guardar el arnés como `tycon` desde cualquier repo — acusarlo castiga lo correcto');

  // ...pero DOS proyectos de producto en el mismo directorio sí se avisa, aunque haya un `tycon` en el medio.
  const db2 = dbConSesiones(tmp(), [
    { project: 'totora', directory: path.join(scope, 'Totora') },
    { project: 'tycon', directory: path.join(scope, 'Totora') },
    { project: 'nimbobackend', directory: path.join(scope, 'Totora') },
  ]);
  const r2 = engramDirsWithMultipleProjects(db2, scope);
  assert.equal(r2.length, 1);
  assert.deepEqual(r2[0].names.sort(), ['nimbobackend', 'totora']);
  assert.ok(!r2[0].names.includes('tycon'), 'el transversal no ensucia el reporte');

  fs.rmSync(dir, { recursive: true, force: true });
});

test('engramDirsWithMultipleProjects: sólo mira dentro del scope — una sesión suelta desde ~ no es un repo que arreglar', { skip: !haySqlite3() && 'sin sqlite3' }, () => {
  const dir = tmp();
  const scope = path.join(dir, 'repos');
  const db = dbConSesiones(dir, [
    { project: 'downloads', directory: path.join(dir, 'Downloads') },
    { project: 'Downloads2', directory: path.join(dir, 'Downloads') },
  ]);

  assert.deepEqual(engramDirsWithMultipleProjects(db, scope), []);

  fs.rmSync(dir, { recursive: true, force: true });
});

test('engramDirsWithMultipleProjects: un cajón ya VACIADO por una consolidación no cuenta', { skip: !haySqlite3() && 'sin sqlite3' }, () => {
  const dir = tmp();
  const scope = path.join(dir, 'repos');
  const db = dbConSesiones(dir, [
    { project: 'pluginforms', directory: path.join(scope, 'PluginHost'), obs: 74 },
    // La etiqueta vieja sobrevive en `sessions` tras consolidar, pero su cajón quedó en 0 obs.
    { project: 'plugin%20host', directory: path.join(scope, 'PluginHost'), obs: 0 },
  ]);

  assert.deepEqual(engramDirsWithMultipleProjects(db, scope), [],
    'sin este filtro el chequeo queda en rojo PARA SIEMPRE sobre memoria ya unificada — y un rojo permanente se aprende a ignorar (4 falsos positivos medidos el 2026-08-25, apenas terminó la consolidación)');

  // Control: si el cajón viejo TODAVÍA tiene memoria, sí se avisa.
  const db2 = dbConSesiones(tmp(), [
    { project: 'pluginforms', directory: path.join(scope, 'PluginHost'), obs: 74 },
    { project: 'plugin%20host', directory: path.join(scope, 'PluginHost'), obs: 12 },
  ]);
  assert.equal(engramDirsWithMultipleProjects(db2, scope).length, 1);

  fs.rmSync(dir, { recursive: true, force: true });
});

test('engramDirsWithMultipleProjects: sin DB devuelve null — "no sé" NUNCA es "está limpio"', () => {
  const r = engramDirsWithMultipleProjects(path.join(os.tmpdir(), 'no-existe-' + process.pid + '.db'), '/tmp');
  assert.strictEqual(r, null,
    'si devolviera [] el scorecard pintaría verde sin haber mirado nada — el modo de falla que el arnés persigue');
});

test('CROSS_CUTTING_PROJECTS incluye el proyecto del arnés', () => {
  assert.ok(CROSS_CUTTING_PROJECTS.has('tycon'));
});

// El proyecto global de la organización lo dice su perfil (`engram.global_project`), no el código (T-410).
// con una carpeta personal vacía: las claves nuevas también valen desde el archivo de la máquina, y el de quien corre la
// prueba no tiene que cambiar el resultado
const crossCon = (perfil) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cross-home-'));
  try {
    const env = { ...process.env, HOME: home, USERPROFILE: home, TYCON_PROFILE: perfil };
    return JSON.parse(execFileSync('node', ['-e', `console.log(JSON.stringify([...require(${JSON.stringify(AUDIT)}).CROSS_CUTTING_PROJECTS]))`], { encoding: 'utf8', env }));
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
};

test('CROSS_CUTTING_PROJECTS: el proyecto global de la organización sale de su perfil', () => {
  const dir = tmp();
  const perfil = path.join(dir, 'perfil.json');
  fs.writeFileSync(perfil, JSON.stringify({ engram: { global_project: 'Acme-Global' } }));
  try {
    assert.ok(crossCon(perfil).includes('acme-global'), 'con el perfil, su proyecto global no cuenta como memoria partida');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('CROSS_CUTTING_PROJECTS: sin perfil, sólo los del arnés (ninguno de una organización)', () => {
  const lista = crossCon('0');
  assert.ok(lista.includes('agent-skills'), 'los del arnés siguen');
  assert.deepStrictEqual(lista.filter((x) => /-global$/.test(x)), [], 'ningún proyecto global de una organización');
});

// ── El CLI no se rompió al exportar ───────────────────────────────────────────────────────────

test('harness-audit.js sigue corriendo como CLI, y como require no imprime nada', () => {
  const salida = execFileSync('node', [AUDIT], { encoding: 'utf8' });
  assert.match(salida, /Score total: \d+\/\d+/);

  const callado = execFileSync('node', ['-e', `require(${JSON.stringify(AUDIT)})`], { encoding: 'utf8' });
  assert.equal(callado.trim(), '',
    'el guard require.main es lo que permite testear los helpers sin disparar el scorecard entero');
});

// ── el aviso diario importa desde scripts/lib/ y dice la ruta de ahí ───────────────

const SCRIPTS = path.join(__dirname, '..');

test('T28 R3_HarnessAuditAutoheal_HooksRequireLib — el aviso diario corre con harness-audit sólo en scripts/lib/ y su comando dice esa ruta', () => {
  // Arnés de laboratorio SIN los reemplazos de las rutas viejas: con ellos al lado, un `require` viejo seguiría
  // andando y esta prueba no lo vería. Sólo el hook, scripts/lib/ y tycon-home.js (lo que harness-audit carga al empezar).
  const raiz = tmp();
  const tcg = path.join(raiz, 'tcg');
  fs.mkdirSync(path.join(tcg, 'scripts', 'hooks'), { recursive: true });
  fs.copyFileSync(path.join(SCRIPTS, 'hooks', 'engram-drift-notice.js'), path.join(tcg, 'scripts', 'hooks', 'engram-drift-notice.js'));
  fs.cpSync(path.join(SCRIPTS, 'lib'), path.join(tcg, 'scripts', 'lib'), { recursive: true });
  fs.mkdirSync(path.join(tcg, 'scripts', 'setup', 'harness'), { recursive: true });
  fs.copyFileSync(path.join(SCRIPTS, 'setup', 'harness', 'tycon-home.js'), path.join(tcg, 'scripts', 'setup', 'harness', 'tycon-home.js'));
  const home = path.join(raiz, 'home');
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude', 'tycon.json'), JSON.stringify({ paths: { repos: '~/SourceCode' } }));
  fs.mkdirSync(path.join(home, 'SourceCode', 'repo-de-laboratorio', '.engram', 'chunks'), { recursive: true });

  const salida = execFileSync(process.execPath, [path.join(tcg, 'scripts', 'hooks', 'engram-drift-notice.js'), '--force'], {
    encoding: 'utf8',
    // USERPROFILE también: en Windows node saca la carpeta personal de ahí
    env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, TYCON_ENGRAM: '1', TYCON_NO_NIGHTLY_EXAM: '1', LANG: 'en_US.UTF-8' },
  });
  assert.match(salida, /SIN nombre de proyecto fijado: repo-de-laboratorio/,
    `el hook no llegó a los chequeos de harness-audit (¿lo busca fuera de scripts/lib/?): ${salida}`);
  assert.match(salida, /Detalle y score: node "\$HOME\/\S*\/scripts\/lib\/harness-audit\.js" --verbose/,
    'el comando que el aviso imprime tiene que ser la ruta nueva');
  fs.rmSync(raiz, { recursive: true, force: true });
});

test('T28 R3_HarnessAuditAutoheal_HooksRequireLib — los comandos que imprimen los avisos dicen la ruta nueva', () => {
  // El aviso del autoheal (memoria partida unificable) y el del banco (paridad en rojo) necesitan una base de engram
  // o un resultado del banco para salir; lo que se fija acá es el comando que muestran.
  const drift = fs.readFileSync(path.join(SCRIPTS, 'hooks', 'engram-drift-notice.js'), 'utf8');
  // el lugar del arnés lo da tycon-home.js (harnessCommand), no una ruta escrita a mano
  assert.match(drift, /\$\{harnessCommand\('scripts\/lib\/engram-autoheal\.js'\)\}\\n/);
  assert.match(drift, /require\(path\.join\(__dirname, '\.\.', 'lib', 'engram-autoheal\.js'\)\)/);
  assert.match(drift, /require\(path\.join\(__dirname, '\.\.', 'lib', 'harness-audit\.js'\)\)/);
  const bench = fs.readFileSync(path.join(SCRIPTS, 'hooks', 'bench-notice.js'), 'utf8');
  assert.match(bench, /correr: node scripts\/lib\/harness-audit\.js --parity/);
});

// ── sin raíz de repos el aviso dice eso, no «¿base corrupta?» ───────────────────────────────────────
// Una máquina sin raíz de repos: el chequeo de la memoria nunca exportada devuelve null sin raíz, y leerlo como
// «no se pudo leer la base de engram (¿base corrupta, permisos, sqlite3 roto?)» acusa a una base sana. Además el de
// chunks fuera del índice no debe listar un repo «(sin raíz)» como si fuera un hallazgo.
test('sin raíz de repos: el aviso dice que no sabe dónde están los repos, y no culpa a la base de engram', { skip: SKIP }, () => {
  const raiz = tmp();
  const tcg = path.join(raiz, 'tcg');
  fs.mkdirSync(path.join(tcg, 'scripts', 'hooks'), { recursive: true });
  fs.copyFileSync(path.join(SCRIPTS, 'hooks', 'engram-drift-notice.js'), path.join(tcg, 'scripts', 'hooks', 'engram-drift-notice.js'));
  fs.cpSync(path.join(SCRIPTS, 'lib'), path.join(tcg, 'scripts', 'lib'), { recursive: true });
  fs.mkdirSync(path.join(tcg, 'scripts', 'setup', 'harness'), { recursive: true });
  fs.copyFileSync(path.join(SCRIPTS, 'setup', 'harness', 'tycon-home.js'), path.join(tcg, 'scripts', 'setup', 'harness', 'tycon-home.js'));
  // una casa sin archivo de configuración, sin sesiones y sin repos al lado del arnés: sin raíz
  const home = path.join(raiz, 'home');
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.mkdirSync(path.join(home, '.engram'), { recursive: true });
  dbConSesiones(path.join(home, '.engram'), [{ project: 'algo', directory: path.join(home, 'x') }]);

  const salida = execFileSync(process.execPath, [path.join(tcg, 'scripts', 'hooks', 'engram-drift-notice.js'), '--force'], {
    encoding: 'utf8',
    // USERPROFILE también: en Windows node saca la carpeta personal de ahí
    env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, TYCON_ENGRAM: '1', TYCON_NO_NIGHTLY_EXAM: '1', LANG: 'en_US.UTF-8' },
  });
  assert.match(salida, /no sé dónde están tus repos/, `el aviso tiene que decir que falta la raíz: ${salida}`);
  assert.match(salida, /sin raíz/, 'con el motivo que da repos-root.js');
  assert.doesNotMatch(salida, /base corrupta|no se pudo leer la base de engram/, `sin raíz no es una base rota: ${salida}`);
  assert.doesNotMatch(salida, /chunk\(s\) de memoria están en el repo/, `sin raíz no hay chunks que acusar: ${salida}`);
  assert.doesNotMatch(salida, /falló el chequeo de memoria partida/, `sin raíz no es un chequeo que falló: ${salida}`);
  assert.equal((salida.match(/no sé dónde están tus repos/g) || []).length, 1, 'se dice una vez');
  fs.rmSync(raiz, { recursive: true, force: true });
});

// ── T-707: lo que falta después de que engram se actualizó solo llega a la conversación, una vez ─────────────────────
// La actualización automática (scripts/hooks/engram-auto-upgrade.js) deja en engram-auto-upgrade.json lo que dijo
// engram-upgrade.js: «Falta: engram setup claude-code» y «necesita jq». El chequeo de la versión
// (check-engram-version.sh / .ps1) corre dentro del instalador del arranque, cuya salida va al registro y no a la
// conversación: en la VM de Windows (8/12) gastó su aviso sin que nadie lo viera y engram quedó actualizado pero
// desconectado de Claude Code. Este gancho sí llega a la conversación: lo dice en una línea, una sola vez.
// stable-data: las fechas son relativas a la hora de ahora porque el gancho mide la edad del intento contra su propio
// reloj; ningún caso depende del día en que corre.
const AUTO_OK = {
  intento: new Date(Date.now() - 3600e3).toISOString(), desde: '1.20.0', hasta: '3.7.2', registro: '/r.log',
  estado: 'terminado', salida: 0,
  resumen: '✓ engram 3.7.2 instalado, con la memoria contada completa. Respaldo: /resp\n' +
    '   Falta, en una terminal (hace preguntas): engram setup claude-code — y reiniciar las sesiones.\n' +
    '   ⚠ el plugin de Claude Code necesita jq en el PATH antes de ese paso',
  terminado: new Date(Date.now() - 3500e3).toISOString(), avisos: 1,
};
function labAviso(estado) {
  const raiz = tmp();
  const tcg = path.join(raiz, 'tcg');
  fs.mkdirSync(path.join(tcg, 'scripts', 'hooks'), { recursive: true });
  fs.copyFileSync(path.join(SCRIPTS, 'hooks', 'engram-drift-notice.js'), path.join(tcg, 'scripts', 'hooks', 'engram-drift-notice.js'));
  fs.cpSync(path.join(SCRIPTS, 'lib'), path.join(tcg, 'scripts', 'lib'), { recursive: true });
  fs.mkdirSync(path.join(tcg, 'scripts', 'setup', 'harness'), { recursive: true });
  fs.copyFileSync(path.join(SCRIPTS, 'setup', 'harness', 'tycon-home.js'), path.join(tcg, 'scripts', 'setup', 'harness', 'tycon-home.js'));
  const home = path.join(raiz, 'home');
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  const st = require(path.join(SCRIPTS, 'setup', 'harness', 'tycon-home.js')).stateDir(home);
  fs.mkdirSync(st, { recursive: true });
  // la revisión diaria ya corrió hoy: lo de la actualización no depende de ella
  fs.writeFileSync(path.join(st, 'engram-drift-last-run'), new Date().toISOString());
  const file = path.join(st, 'engram-auto-upgrade.json');
  if (estado) fs.writeFileSync(file, JSON.stringify(estado, null, 2) + '\n');
  // un PATH con node y sin jq: una carpeta propia con node, y nada más
  const bin = path.join(raiz, 'bin');
  fs.mkdirSync(bin);
  fs.symlinkSync(process.execPath, path.join(bin, 'node'));
  const correr = (extra = {}) => execFileSync(process.execPath, [path.join(tcg, 'scripts', 'hooks', 'engram-drift-notice.js')], {
    encoding: 'utf8',
    env: { PATH: bin, HOME: home, USERPROFILE: home, CLAUDE_CODE_ENTRYPOINT: 'cli', TYCON_ENGRAM: '1', TYCON_NO_NIGHTLY_EXAM: '1', LANG: 'en_US.UTF-8', ...extra },
  });
  return { raiz, home, bin, file, correr, fin: () => fs.rmSync(raiz, { recursive: true, force: true }) };
}
const lineasDeEngram = (s) => s.split('\n').filter((l) => /engram se actualizó solo/.test(l));

test('T-707 Aviso_ActualizadoSinConectar_UnaLineaConLoQueFalta_UnaSolaVez', () => {
  const L = labAviso(AUTO_OK);
  try {
    const una = L.correr();
    const ls = lineasDeEngram(una);
    assert.equal(ls.length, 1, `una sola línea con la actualización: ${una}`);
    assert.match(ls[0], /a la 3\.7\.2/);
    assert.match(ls[0], /jq/, 'dice que falta jq');
    assert.match(ls[0], /engram setup claude-code/, 'dice que falta engram setup claude-code');
    assert.doesNotMatch(una, /Lo que dijo:/, 'no vuelca el resumen entero');
    const marcado = JSON.parse(fs.readFileSync(L.file, 'utf8'));
    assert.ok(marcado.avisado, 'queda anotado que se avisó');
    assert.equal(marcado.hasta, '3.7.2', 'el resto del estado queda como estaba');
    assert.equal(lineasDeEngram(L.correr()).length, 0, 'el segundo arranque no lo repite');
  } finally { L.fin(); }
});

test('T-707 Aviso_JqYaInstalado_SoloPideElSetup', () => {
  const L = labAviso(AUTO_OK);
  try {
    fs.writeFileSync(path.join(L.bin, 'jq'), '#!/bin/sh\n', { mode: 0o755 });
    const ls = lineasDeEngram(L.correr());
    assert.equal(ls.length, 1);
    assert.doesNotMatch(ls[0], /jq/, 'jq ya está: no se pide');
    assert.match(ls[0], /engram setup claude-code/);
  } finally { L.fin(); }
});

test('T-707 Aviso_SinNadaQueFalte_DiceQueSeActualizo', () => {
  const L = labAviso({ ...AUTO_OK, resumen: '✓ engram 3.7.2 instalado, con la memoria contada completa. Respaldo: /resp\n   Reiniciá las sesiones de Codex para que tomen la versión nueva.' });
  try {
    const ls = lineasDeEngram(L.correr());
    assert.equal(ls.length, 1);
    assert.match(ls[0], /de la 1\.20\.0 a la 3\.7\.2/);
    assert.doesNotMatch(ls[0], /falta/i);
  } finally { L.fin(); }
});

test('T-707 Aviso_NoHabla_ConFallo_ConIntentoViejo_SinEstado_NiEnLaboratorio', () => {
  for (const [nombre, estado, extra] of [
    ['un intento que falló', { ...AUTO_OK, salida: 1, resumen: '⛔ falta sqlite3' }, {}],
    ['un intento que sigue corriendo', { ...AUTO_OK, estado: 'corriendo' }, {}],
    ['un archivo viejo que ya contó avisos, de hace más de una semana', { ...AUTO_OK, terminado: new Date(Date.now() - 8 * 864e5).toISOString() }, {}],
    ['una sesión que no lee una persona (claude -p)', AUTO_OK, { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' }],
    ['sin entrada de Claude Code (Codex)', AUTO_OK, { CLAUDE_CODE_ENTRYPOINT: '' }],
    ['una sesión de fondo (la abre la coordinadora)', AUTO_OK, { CLAUDE_JOB_DIR: '/tmp/job' }],
    ['con la integración de engram apagada', AUTO_OK, { TYCON_ENGRAM: '0' }],
    ['sin estado', null, {}],
    ['un estado ilegible', '{ roto', {}],
    ['en un laboratorio', AUTO_OK, { TYCON_EVAL_SANDBOX: '1' }],
  ]) {
    const L = labAviso(typeof estado === 'string' ? null : estado);
    try {
      if (typeof estado === 'string') fs.writeFileSync(L.file, estado);
      const antes = fs.existsSync(L.file) ? fs.readFileSync(L.file, 'utf8') : null;
      const sal = L.correr(extra);
      assert.equal(lineasDeEngram(sal).length, 0, `${nombre}: no tiene que hablar — ${sal}`);
      assert.equal(fs.existsSync(L.file) ? fs.readFileSync(L.file, 'utf8') : null, antes, `${nombre}: no gasta el aviso`);
    } finally { L.fin(); }
  }
});

test('T-2068 Aviso_EnVSCode_Y_EnLaAppDeEscritorio_HablaUnaVez @T-2068', () => {
  // 🔴 mutación: sacar 'claude-desktop' (o 'claude-vscode') de NOTICE_ENTRYPOINTS: quien usa la app no se entera
  for (const entrada of ['claude-vscode', 'claude-desktop']) {
    const L = labAviso(AUTO_OK);
    try {
      assert.equal(lineasDeEngram(L.correr({ CLAUDE_CODE_ENTRYPOINT: entrada })).length, 1, `${entrada}: lo dice`);
      assert.equal(lineasDeEngram(L.correr({ CLAUDE_CODE_ENTRYPOINT: entrada })).length, 0, `${entrada}: una sola vez`);
    } finally { L.fin(); }
  }
});

test('T-707 Aviso_ConLaRevisionDiariaApagada_IgualDiceLoQueFalta', () => {
  const L = labAviso(AUTO_OK);
  try {
    assert.equal(lineasDeEngram(L.correr({ TYCON_ENGRAM_DRIFT: '0' })).length, 1, 'TYCON_ENGRAM_DRIFT=0 apaga la revisión diaria, no esto');
  } finally { L.fin(); }
});

test('T-707 Aviso_SinAvisosViejos_SaleAunqueLaMaquinaEstuvoApagadaDosSemanas', () => {
  const { avisos, ...nuevo } = AUTO_OK;
  const L = labAviso({ ...nuevo, terminado: new Date(Date.now() - 15 * 864e5).toISOString() });
  try {
    assert.equal(lineasDeEngram(L.correr()).length, 1, 'el tope de días es sólo para los archivos que ya contaron avisos');
  } finally { L.fin(); }
});

test('T-707 Aviso_EnWindows_UsaPathextYLosComandosDeWinget', () => {
  const L = labAviso({ ...AUTO_OK, resumen: AUTO_OK.resumen.replace('necesita jq', 'necesita jq y curl') });
  try {
    fs.writeFileSync(path.join(L.bin, 'jq.EXE'), '');
    const ls = lineasDeEngram(L.correr({ TYCON_ENGRAM_NOTICE_PLATFORM: 'win32', PATHEXT: '.COM;.EXE;.BAT' }));
    assert.equal(ls.length, 1);
    assert.doesNotMatch(ls[0], /instalá jq/, 'jq.EXE en el PATH cuenta como jq');
    assert.match(ls[0], /winget install cURL\.cURL/);
    assert.match(ls[0], /VS Code entero/);
  } finally { L.fin(); }
});

// Los textos que busca el aviso son los que imprime engram-upgrade.js cuando NO pudo conectar engram a Claude Code (el
// renglón final con «engram setup claude-code (necesita jq)»), y `summary()` del gancho del cierre guarda el veredicto y
// las dos líneas que le siguen: si el guion cambia ese texto, el aviso diría «✓ se actualizó» sin los pasos. Esta prueba
// arma la salida con las líneas del guion (sin conexión: nada entre el veredicto y el renglón final) y la pasa por
// `summary()`.
test('T-707 Aviso_AtadoAlTextoRealDeEngramUpgrade', () => {
  const src = fs.readFileSync(path.join(SCRIPTS, 'setup', 'engram-upgrade.js'), 'utf8');
  const ok = src.indexOf('✓ engram ${fmt(target)} instalado, con la memoria contada completa');
  const paso = /say\('(\s+[^']*engram setup claude-code \(necesita jq\)[^']*)'\)/.exec(src);
  assert.ok(ok >= 0 && paso, 'engram-upgrade.js cambió los textos que lee el aviso: actualizá SETUP_RE / TOOLS_RE');
  assert.ok(ok < paso.index, 'el orden: veredicto, después el paso que falta');
  const A = require(path.join(SCRIPTS, 'hooks', 'engram-auto-upgrade.js'));
  const out = ['   engram doctor:', '     [ok] algo', '✓ engram 3.7.2 instalado, con la memoria contada completa. Respaldo: /resp', paso[1]].join('\n');
  const L = labAviso({ ...AUTO_OK, resumen: A.summary(out) });
  try {
    const ls = lineasDeEngram(L.correr());
    assert.equal(ls.length, 1);
    assert.match(ls[0], /instalá jq/);
    assert.match(ls[0], /engram setup claude-code/);
  } finally { L.fin(); }
});

// ── T-2068: el arranque no espera la revisión diaria ─────────────────────────────────────────────────────────────────
// Tardaba de 13 a 58 s y la sesión la esperaba. Ahora el arranque dice lo que vio la revisión anterior, con su fecha, y
// cuando toca la lanza de fondo (scripts/lib/deferred-notice.js, la pieza del aviso de lo terminado sin cerrar).
// reloj: el gancho mide la edad de la foto contra su propio reloj, así que las fotos de prueba se fechan con el de ahora
function labFondo({ conRaiz }) {
  const raiz = tmp();
  const tcg = path.join(raiz, 'tcg');
  fs.mkdirSync(path.join(tcg, 'scripts', 'hooks'), { recursive: true });
  fs.copyFileSync(path.join(SCRIPTS, 'hooks', 'engram-drift-notice.js'), path.join(tcg, 'scripts', 'hooks', 'engram-drift-notice.js'));
  fs.cpSync(path.join(SCRIPTS, 'lib'), path.join(tcg, 'scripts', 'lib'), { recursive: true });
  fs.mkdirSync(path.join(tcg, 'scripts', 'setup', 'harness'), { recursive: true });
  fs.copyFileSync(path.join(SCRIPTS, 'setup', 'harness', 'tycon-home.js'), path.join(tcg, 'scripts', 'setup', 'harness', 'tycon-home.js'));
  const home = path.join(raiz, 'home');
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  if (conRaiz) {
    // un repo con memoria y sin nombre fijado: un problema de una revisión completa (sin base de engram, no hay más)
    fs.writeFileSync(path.join(home, '.claude', 'tycon.json'), JSON.stringify({ paths: { repos: '~/SourceCode' } }));
    fs.mkdirSync(path.join(home, 'SourceCode', 'repo-de-laboratorio', '.engram', 'chunks'), { recursive: true });
  }
  const st = require(path.join(SCRIPTS, 'setup', 'harness', 'tycon-home.js')).stateDir(home);
  fs.mkdirSync(st, { recursive: true });
  const env = { PATH: process.env.PATH, HOME: home, USERPROFILE: home, TYCON_ENGRAM: '1', TYCON_NO_NIGHTLY_EXAM: '1', LANG: 'en_US.UTF-8' };
  const correr = (args = []) => execFileSync(process.execPath, [path.join(tcg, 'scripts', 'hooks', 'engram-drift-notice.js'), ...args], { encoding: 'utf8', env });
  const foto = path.join(st, 'engram-drift-notice.json');
  const intento = path.join(st, 'engram-drift-notice.attempt');
  const candado = path.join(st, 'engram-drift-notice.lock');
  const leer = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
  // espera a que la vuelta de fondo deje una foto posterior a `desde` y suelte el candado: así nada queda corriendo
  const esperarFoto = (desde) => require('./lib/time-budget.js').esperarHastaSync(() => {
    const f = leer(foto);
    return f && f.ts >= desde && !fs.existsSync(candado) ? f : null;
  }, { que: 'la foto de la revisión de fondo', tope: 60000, intervalo: 200 });
  return { raiz, st, correr, foto, intento, leer, esperarFoto, sello: path.join(st, 'engram-drift-last-run'), fin: () => fs.rmSync(raiz, { recursive: true, force: true }) };
}

test('T-2068 Arranque_NoEsperaLaRevision_LaFotoSaleUnaVezConSuFecha @T-2068', () => {
  // 🔴 mutación: correr la revisión en línea en el arranque (lo dice en el primero), o sacar el `!foto.dicha` (lo repite)
  const L = labFondo({ conRaiz: true });
  try {
    const desde = Date.now();
    const primero = L.correr();
    assert.doesNotMatch(primero, /SIN nombre de proyecto fijado/, `el primer arranque no espera la revisión: ${primero}`);
    assert.ok(L.leer(L.intento), 'lanzó la revisión de fondo');
    const f = L.esperarFoto(desde);
    assert.ok(f, 'la vuelta de fondo dejó la foto');
    assert.match(f.salida, /SIN nombre de proyecto fijado: repo-de-laboratorio/);
    assert.strictEqual(f.sinVerificar, false);
    assert.ok(fs.existsSync(L.sello), 'verificó todo: sella el día, como antes');
    const segundo = L.correr();
    assert.match(segundo, /lo de abajo es lo que vio la revisión del \d\d\/\d\d \d\d:\d\d/, segundo);
    assert.match(segundo, /SIN nombre de proyecto fijado: repo-de-laboratorio/);
    const antes = L.leer(L.intento).ts;
    assert.doesNotMatch(L.correr(), /SIN nombre/, 'los problemas de una revisión completa salen una vez');
    assert.strictEqual(L.leer(L.intento).ts, antes, 'con el día sellado no lanza otra');
  } finally { L.fin(); }
});

test('T-2068 Arranque_SinVerificar_SeDiceSiempre_YReintentaComoMuchoPorHora @T-2068', () => {
  // 🔴 mutación: marcar dicha también la foto sin verificar y sacar el `foto.sinVerificar ||` del aviso (las dos juntas:
  //    lo no verificado se diría una vez), o sacar el tope de una hora
  const L = labFondo({ conRaiz: false });
  try {
    const salida = '🧠 memoria de engram — revisión diaria:\n  1. Hay chequeos que NO pudieron correr — no sé dónde están tus repos\n';
    fs.writeFileSync(L.foto, JSON.stringify({ version: 1, ts: Date.now() - 10 * 60000, salida, sinVerificar: true, dicha: false }));
    for (let i = 0; i < 2; i++) assert.match(L.correr(), /no sé dónde están tus repos/, 'lo no verificado se dice en cada arranque');
    assert.strictEqual(L.leer(L.intento), null, 'sin verificar hace 10 minutos: todavía no reintenta');
    // pasó más de una hora: reintenta de fondo, y la revisión nueva sigue sin poder verificar (sin raíz): no sella
    fs.writeFileSync(L.foto, JSON.stringify({ version: 1, ts: Date.now() - 2 * 3600000, salida, sinVerificar: true, dicha: false }));
    const desde = Date.now();
    L.correr();
    assert.ok(L.leer(L.intento), 'reintentó');
    const f = L.esperarFoto(desde);
    assert.ok(f && f.sinVerificar, 'la revisión nueva tampoco verificó');
    assert.match(f.salida, /no sé dónde están tus repos/);
    assert.ok(!fs.existsSync(L.sello), 'sin verificar no sella');
    const antes = L.leer(L.intento).ts;
    L.correr();
    assert.strictEqual(L.leer(L.intento).ts, antes, 'la foto es de recién: no reintenta hasta dentro de una hora');
  } finally { L.fin(); }
});

test('T-2068 Fondo_FallaInesperada_SeDice_Y_UnaVueltaQueNoTerminoSeAvisa @T-2068', () => {
  // 🔴 mutación: callar el error que no es de configuración en revisar() (la foto quedaría vacía y el «no sé» se borraría),
  //    o sacar el aviso de la vuelta que no entregó
  const L = labFondo({ conRaiz: true });
  try {
    // la revisión revienta: un harness-audit roto en el arnés de laboratorio
    fs.writeFileSync(path.join(L.raiz, 'tcg', 'scripts', 'lib', 'harness-audit.js'), "throw new Error('roto a propósito');\n");
    L.correr(['--background']);
    const f = L.leer(L.foto);
    assert.ok(f && f.sinVerificar, 'una revisión que falló no cuenta como verificada');
    assert.match(f.salida, /la revisión diaria falló \(roto a propósito\)/);
    assert.ok(!fs.existsSync(L.sello), 'no sella');
    assert.match(L.correr(), /la revisión diaria falló/, 'y el arranque lo dice');
    // una vuelta lanzada hace 20 minutos, después de la foto de hace media hora, que no dejó la suya: el arranque lo dice
    fs.writeFileSync(L.foto, JSON.stringify({ ...L.leer(L.foto), ts: Date.now() - 30 * 60000 }));
    fs.writeFileSync(L.intento, JSON.stringify({ ts: Date.now() - 20 * 60000 }));
    assert.match(L.correr(), /se lanzó de fondo el \d\d\/\d\d \d\d:\d\d no terminó/);
  } finally { L.fin(); }
});

test('T-2068 Force_EnLinea_RenuevaLaFoto_Y_SinLaPiezaCorreEnLinea @T-2068', () => {
  // 🔴 mutación: que --force no guarde la foto (el «no sé» viejo se repetiría hasta 24 h), o que el gancho suelto lance
  //    una vuelta de fondo sin la pieza
  const L = labFondo({ conRaiz: true });
  try {
    fs.writeFileSync(L.foto, JSON.stringify({ version: 1, ts: Date.now() - 10 * 60000, salida: '🧠 no sé dónde están tus repos\n', sinVerificar: true, dicha: false }));
    assert.match(L.correr(['--force']), /SIN nombre de proyecto fijado/, '--force corre en línea');
    const f = L.leer(L.foto);
    assert.ok(f && !f.sinVerificar && f.dicha, 'la foto queda al día y ya dicha');
    assert.doesNotMatch(L.correr(), /no sé dónde están tus repos/, 'el «no sé» viejo no se repite');
    // sin scripts/lib/deferred-notice.js al lado: en línea, como antes
    fs.rmSync(path.join(L.raiz, 'tcg', 'scripts', 'lib', 'deferred-notice.js'));
    fs.rmSync(L.sello);
    assert.match(L.correr(), /SIN nombre de proyecto fijado/);
  } finally { L.fin(); }
});

test('T-2068 SinExportar_LeeSoloLosChunksNuevos_YRehaceLaCarpetaQueCambio @T-2068', { skip: SKIP }, () => {
  // 🔴 mutación: que engramUnexportedByRepo descomprima todos los chunks en cada vuelta (el chunk ilegible del paso 2
  //    contaría s1 como varada), que no mire la fecha (el paso 3 daría 1), que anote un chunk ilegible (el paso 1 daría
  //    0 por siempre), o que una carpeta con un chunk que faltó siga usando lo guardado (el paso 5 daría 0)
  const zlib = require('zlib');
  const base = tmp();
  const home = path.join(base, 'home');
  const root = path.join(base, 'repos');
  const chunks = path.join(root, 'r', '.engram', 'chunks');
  fs.mkdirSync(chunks, { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(path.join(root, 'r', '.engram', 'config.json'), JSON.stringify({ project_name: 'p' }));
  const chunk = (nombre, ids) => fs.writeFileSync(path.join(chunks, `${nombre}.jsonl.gz`),
    zlib.gzipSync(Buffer.from(JSON.stringify({ observations: ids.map((s) => ({ sync_id: s })) }) + '\n')));
  const db = path.join(base, 'engram.db');
  execFileSync('sqlite3', [db], { input: [
    'CREATE TABLE observations (id INTEGER PRIMARY KEY, project TEXT, deleted_at TEXT, sync_id TEXT);',
    "INSERT INTO observations VALUES (1, 'p', NULL, 's1');",
    "INSERT INTO observations VALUES (2, 'p', NULL, 's2');",
  ].join('\n') });
  const varadas = () => {
    const out = execFileSync(process.execPath, ['-e',
      `const r = require(${JSON.stringify(AUDIT)}).engramUnexportedByRepo(${JSON.stringify(root)}, ${JSON.stringify(db)});`
      + 'process.stdout.write(JSON.stringify(r));'], { encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home } });
    const r = JSON.parse(out);
    return r.reduce((s, x) => s + x.varadas, 0);
  };
  const a = path.join(chunks, 'aaaa.jsonl.gz');
  try {
    // las fechas, fijas y en segundos enteros: una fecha con fracción de milisegundo no vuelve igual por utimes
    const t0 = 1700000000;
    chunk('aaaa', ['s1', 's3']);
    fs.utimesSync(a, t0, t0);
    // 1. un chunk que no se pudo leer no se anota: cuando se puede, cuenta, aunque no haya cambiado. En Windows no se
    //    mide: chmod no le quita la lectura a un archivo, y no hay otra forma portátil de dejarlo ilegible sin tocarlo
    if (process.platform !== 'win32') {
      fs.chmodSync(a, 0o000);
      try { assert.equal(varadas(), 2, 'ilegible: s1 y s2 sin exportar'); } finally { fs.chmodSync(a, 0o644); }
    }
    assert.equal(varadas(), 1, 'falta s2');
    // 2. el mismo chunk, ilegible, del mismo tamaño y con la misma fecha: no se vuelve a leer
    fs.writeFileSync(a, Buffer.alloc(fs.statSync(a).size, 120));
    fs.utimesSync(a, t0, t0);
    assert.equal(varadas(), 1, 'lo ya leído no se relee');
    // 3. reescrito con el mismo nombre y el mismo tamaño pero otra fecha: se relee la carpeta
    const tam = fs.statSync(a).size;
    chunk('aaaa', ['s1', 's2']);
    assert.equal(fs.statSync(a).size, tam, 'la prueba necesita el mismo tamaño');
    fs.utimesSync(a, t0, t0 + 5);
    assert.equal(varadas(), 0, 'el chunk reescrito se vuelve a leer');
    // 4. un chunk nuevo se lee
    chunk('aaaa', ['s1']);
    fs.utimesSync(a, t0, t0 + 10);
    chunk('bbbb', ['s2']);
    assert.equal(varadas(), 0, 'el chunk nuevo cuenta');
    // 5. falta uno de los ya leídos: la carpeta se lee entera (el ilegible ya no está, s1 queda sin exportar)
    fs.rmSync(path.join(chunks, 'aaaa.jsonl.gz'));
    assert.equal(varadas(), 1, 'la carpeta que cambió se rehace');
    // 6. lo guardado roto: se lee todo, como antes
    const guardado = path.join(require('../setup/harness/tycon-home.js').stateDir(home), 'engram-chunks-read.json');
    assert.ok(fs.existsSync(guardado), 'lo leído queda guardado en la carpeta del estado');
    fs.writeFileSync(guardado, '{ roto');
    assert.equal(varadas(), 1);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('T-2068 SinExportar_LoGuardado_ConservaLaOtraRaiz_YSoltaLaCarpetaQueYaNoEsta @T-2068', { skip: SKIP }, () => {
  // 🔴 mutación: guardar sólo las carpetas de esta vuelta (con dos raíces, cada una borraría lo de la otra y se leería
  //    todo siempre), o conservar una carpeta que ya no existe (lo guardado crecería para siempre)
  const zlib = require('zlib');
  const base = tmp();
  const home = path.join(base, 'home');
  fs.mkdirSync(home, { recursive: true });
  const db = path.join(base, 'engram.db');
  execFileSync('sqlite3', [db], { input: [
    'CREATE TABLE observations (id INTEGER PRIMARY KEY, project TEXT, deleted_at TEXT, sync_id TEXT);',
    "INSERT INTO observations VALUES (1, 'p', NULL, 's1');",
  ].join('\n') });
  const raiz = (nombre) => {
    const root = path.join(base, nombre);
    const chunks = path.join(root, 'r', '.engram', 'chunks');
    fs.mkdirSync(chunks, { recursive: true });
    fs.writeFileSync(path.join(root, 'r', '.engram', 'config.json'), JSON.stringify({ project_name: 'p' }));
    fs.writeFileSync(path.join(chunks, 'aaaa.jsonl.gz'), zlib.gzipSync(Buffer.from(JSON.stringify({ observations: [{ sync_id: 's1' }] }) + '\n')));
    return { root, chunks };
  };
  const mirar = (root) => execFileSync(process.execPath, ['-e',
    `require(${JSON.stringify(AUDIT)}).engramUnexportedByRepo(${JSON.stringify(root)}, ${JSON.stringify(db)});`],
  { encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home } });
  const guardadas = () => {
    const f = path.join(require('../setup/harness/tycon-home.js').stateDir(home), 'engram-chunks-read.json');
    return Object.keys(JSON.parse(fs.readFileSync(f, 'utf8')).carpetas).map((d) => path.resolve(d));
  };
  try {
    const A = raiz('raizA');
    const B = raiz('raizB');
    mirar(A.root);
    mirar(B.root);
    assert.deepEqual(guardadas().sort(), [path.resolve(A.chunks), path.resolve(B.chunks)].sort(), 'cada raíz conserva la otra');
    fs.rmSync(A.root, { recursive: true, force: true });
    mirar(B.root);
    assert.deepEqual(guardadas(), [path.resolve(B.chunks)], 'la carpeta que ya no está se suelta');
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});
