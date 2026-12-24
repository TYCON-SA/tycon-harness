'use strict';
/**
 * harness-snapshot.test.js — la copia de seguridad del mecanismo de instalación (T20 y la parte
 * del aplicador `.sh` de T21).
 *
 * Lo que no se puede perder:
 *   T20 · `Snapshot_ManifestFixedListDedupRetention5_InstallPinned`: antes de cada cambio el mecanismo copia una
 *         lista FIJA y declarada de archivos (la que declara snapshot.js) a `~/.claude/.tycon-pipeline/harness/backups/
 *         <YYYYMMDD-HHMMSS>/` con su `manifest.json`; si el conjunto no cambió no crea otra; retiene 5 más la copia
 *         `install` más vieja (la única que no rota); nunca toca los `.bak` que el dev ya tiene, y los cuenta.
 *   T21 · `Applier_NoLegacyBakUnderHarness_YesStandalone` (la parte del `install-tycon-hooks.sh`): con
 *         `TYCON_HARNESS_SNAPSHOT_DIR` puesta el aplicador no escribe sus `.bak` propios; suelto, sí los escribe.
 *         (La parte de `sync-claude-md-blocks.sh` vive en `sync-codex-detection.test.sh`; el `.ps1`, por lectura.)
 *
 * 🔴 Sin `scripts/setup/harness/snapshot.js` los casos T20 fallan en el `require`; T21 falla
 *    si el aplicador escribe `settings.json.bak.<ts>` y `pre-commit.bak-<ts>` aunque la variable esté puesta.
 * 🔴 Nada toca el HOME real: cada caso arma su HOME en el temporal; el aplicador real corre con un esqueleto de
 *    agent-skills (nunca un enlace al real), launchd de mentira, sin examen nocturno, sin entorno gráfico y sin Codex.
 */
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const RAIZ = path.resolve(__dirname, '..', '..');
const SNAPSHOT = path.join(RAIZ, 'scripts', 'setup', 'harness', 'snapshot.js');
const INSTALLER = path.join(RAIZ, 'scripts', 'install-tycon-hooks.sh');
const { slashPath, samePath } = require(path.join(RAIZ, 'scripts', 'tests', 'lib', 'path-forms.js'));
// Niega la escritura también en Windows, donde chmod no la saca.
const NA = require('./lib/no-access.js');

const BASE = fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-harness-snapshot-'));
require('./lib/lab-guard.js').labGuard(BASE, 'harness-snapshot');
process.on('exit', () => fs.rmSync(BASE, { recursive: true, force: true }));

const snapshot = () => require(SNAPSHOT);
const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');

/** Un HOME de juguete, con `~/.claude/.tycon-pipeline` y nada más. */
function makeHome(name) {
  const h = path.join(BASE, `${name}-${Math.random().toString(36).slice(2, 8)}`);
  fs.mkdirSync(path.join(h, '.claude', '.tycon-pipeline'), { recursive: true });
  return h;
}
/** Un árbol de juguete con los dos comandos del arnés que la foto cuenta («`~/.claude/commands/*.md` (2 archivos)»). */
function makeTree(name, commands = ['tycon-instincts.md', 'tycon-vigilante.md']) {
  const t = path.join(BASE, `tree-${name}-${Math.random().toString(36).slice(2, 8)}`);
  fs.mkdirSync(path.join(t, 'commands'), { recursive: true });
  for (const c of commands) fs.writeFileSync(path.join(t, 'commands', c), `# ${c}\n`);
  fs.writeFileSync(path.join(t, 'commands', 'README.txt'), 'no es un comando\n');
  return t;
}
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const backupsDir = (home) => path.join(home, '.claude', '.tycon-pipeline', 'harness', 'backups');
const manifestOf = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
/** Un reloj que avanza un minuto por llamada: cada copia cae en un segundo distinto, en orden. */
function clock(startIso = '2026-10-02T12:00:00Z') {
  let t = Date.parse(startIso);
  return () => { const d = new Date(t); t += 60 * 1000; return d; };
}
/**
 * La copia de una operación que TERMINÓ: tomada y cerrada, como la deja el instalador (una copia abierta es un cambio
 * cortado y la retención no la poda). Las pruebas de retención modelan operaciones terminadas.
 */
const takeDone = (S, opts) => { const r = S.take(opts); S.close(r.dir, { closedBy: opts.reason }); return r; };

// ─── T20 · Snapshot_ManifestFixedListDedupRetention5_InstallPinned ────────────────────────────────────────────────

test('T20 · files() es la lista fija de la medición §2 (AC 17), con sus rutas por defecto', () => {
  const home = '/Users/Lab-user';
  const tree = makeTree('list');
  // La lista declarada de snapshot.js:
  // settings.json y CLAUDE.md (bloques TYCON_BLOCK), tycon.json, el espejo y el despliegue de Codex (AGENTS.md,
  // hooks.json, config.toml), los git hooks globales y sus `.local`, los `~/.claude/commands/*.md` DEL ARNÉS (2) y
  // los dos LaunchAgents. Lo que queda fuera (candado, sellos, logs, sqlite3, engram, los perfiles de
  // Codex por agente, los AGENTS.md punteros de los repos de producto) no entra: no es «cómo estaba la máquina».
  // Los comandos son un SUPERCONJUNTO a propósito de «los del arnés»: además de
  // los que trae el árbol, cada `~/.claude/commands/*.md` que ya exista — un comando nuevo de una actualización puede
  // llamarse igual que uno propio del dev y pisarlo. Este HOME de laboratorio no existe: sólo aparecen los del árbol.
  const expected = [
    '/Users/Lab-user/.claude/settings.json',
    '/Users/Lab-user/.claude/CLAUDE.md',
    '/Users/Lab-user/.claude/tycon.json',
    '/Users/Lab-user/.codex/AGENTS.md',
    '/Users/Lab-user/.codex/hooks.json',
    '/Users/Lab-user/.codex/config.toml',
    '/Users/Lab-user/.git-hooks/pre-commit',
    '/Users/Lab-user/.git-hooks/post-commit',
    '/Users/Lab-user/.git-hooks/pre-push',
    '/Users/Lab-user/.git-hooks/prepare-commit-msg',
    '/Users/Lab-user/.git-hooks/pre-commit.local',
    '/Users/Lab-user/.git-hooks/post-commit.local',
    '/Users/Lab-user/.git-hooks/pre-push.local',
    '/Users/Lab-user/.git-hooks/prepare-commit-msg.local',
    '/Users/Lab-user/.claude/commands/tycon-instincts.md',
    '/Users/Lab-user/.claude/commands/tycon-vigilante.md',
    '/Users/Lab-user/Library/LaunchAgents/ar.com.tycon.harness-env.plist',
    '/Users/Lab-user/Library/LaunchAgents/ar.com.tycon.examen-periodico.plist',
  ];
  // en Windows files() arma las rutas con path.join (\Users\Lab-user\…): se comparan en la forma única
  assert.deepStrictEqual(snapshot().files({ home, env: {}, tree }).map((p) => slashPath(p)), expected);
  // una variable vacía vale lo mismo que no tenerla
  assert.deepStrictEqual(
    snapshot().files({ home, env: { TYCON_SETTINGS_PATH: '', CLAUDE_MD_PATH: '', CODEX_HOME: '', TYCON_GIT_HOOKS_DIR: '' }, tree }).map((p) => slashPath(p)),
    expected);
});

test('T20 · files() respeta TYCON_SETTINGS_PATH, CLAUDE_MD_PATH, CODEX_HOME y TYCON_GIT_HOOKS_DIR', () => {
  const home = '/Users/Lab-user';
  const env = {
    TYCON_SETTINGS_PATH: '/srv/Lab/settings-x.json',
    CLAUDE_MD_PATH: '/srv/Lab/CLAUDE-x.md',
    CODEX_HOME: '/srv/Lab/codex',
    TYCON_GIT_HOOKS_DIR: '/srv/Lab/git-hooks',
  };
  const list = snapshot().files({ home, env, tree: makeTree('env', ['tycon-instincts.md']) });
  for (const p of ['/srv/Lab/settings-x.json', '/srv/Lab/CLAUDE-x.md', '/srv/Lab/codex/AGENTS.md', '/srv/Lab/codex/hooks.json',
    '/srv/Lab/codex/config.toml', '/srv/Lab/git-hooks/pre-commit', '/srv/Lab/git-hooks/post-commit', '/srv/Lab/git-hooks/pre-push', '/srv/Lab/git-hooks/prepare-commit-msg',
    '/srv/Lab/git-hooks/pre-commit.local', '/srv/Lab/git-hooks/post-commit.local', '/srv/Lab/git-hooks/pre-push.local',
    '/srv/Lab/git-hooks/prepare-commit-msg.local']) {
    assert.ok(list.some((x) => samePath(x, p)), `falta ${p} en ${JSON.stringify(list)}`);
  }
  for (const p of ['/Users/Lab-user/.claude/settings.json', '/Users/Lab-user/.claude/CLAUDE.md', '/Users/Lab-user/.codex/hooks.json',
    '/Users/Lab-user/.git-hooks/pre-commit']) {
    assert.ok(!list.some((x) => samePath(x, p)), `con la variable puesta no debería estar ${p}`);
  }
  assert.ok(list.some((x) => samePath(x, '/Users/Lab-user/.claude/commands/tycon-instincts.md')));
  assert.ok(!list.some((p) => p.endsWith('tycon-vigilante.md')), 'sólo los comandos que trae el árbol');
});

test('T20 · take() copia tal cual, escribe el manifiesto, marca existed:false y finish() escribe sha256_after', () => {
  const S = snapshot();
  const home = makeHome('take'); const tree = makeTree('take');
  const settings = path.join(home, '.claude', 'settings.json');
  write(settings, '{"hooks":{}}\n');
  write(path.join(home, '.git-hooks', 'pre-commit'), '#!/bin/sh\necho del dev\n');
  const r = S.take({ home, env: {}, tree, reason: 'install', from: null, to: '2026.10.02+abc1234', now: new Date('2026-10-02T12:34:56Z') });
  assert.strictEqual(r.created, true);
  assert.strictEqual(path.dirname(r.dir), backupsDir(home));
  assert.strictEqual(path.basename(r.dir), '20261002-123456');
  assert.ok(!fs.existsSync(`${r.dir}.tmp`), 'no quedó el temporal de la escritura atómica');
  const m = manifestOf(r.dir);
  assert.strictEqual(m.schema, 1);
  assert.strictEqual(m.reason, 'install');
  assert.strictEqual(m.from, null);
  assert.strictEqual(m.to, '2026.10.02+abc1234');
  assert.ok(typeof m.at === 'string' && !Number.isNaN(Date.parse(m.at)), `at: ${m.at}`);
  assert.match(m.hash, /^[0-9a-f]{64}$/);
  assert.deepStrictEqual(m.files.map((f) => f.path), S.files({ home, env: {}, tree }));
  const s = m.files.find((f) => f.path === settings);
  assert.strictEqual(s.existed, true);
  assert.strictEqual(s.sha256, sha('{"hooks":{}}\n'));
  assert.strictEqual(s.sha256_after, null);
  assert.strictEqual(fs.readFileSync(path.join(r.dir, s.copy), 'utf8'), '{"hooks":{}}\n', 'la copia es el archivo tal cual');
  const toml = m.files.find((f) => f.path === path.join(home, '.codex', 'config.toml'));
  assert.deepStrictEqual({ existed: toml.existed, sha256: toml.sha256, copy: toml.copy }, { existed: false, sha256: null, copy: null });
  // el cambio y el «después»
  write(settings, '{"hooks":{"x":1}}\n');
  fs.rmSync(path.join(home, '.git-hooks', 'pre-commit'));
  write(path.join(home, '.codex', 'config.toml'), 'model = "lab"\n');
  S.finish(r.dir, { home, env: {} });
  const after = manifestOf(r.dir);
  const byPath = Object.fromEntries(after.files.map((f) => [f.path, f]));
  assert.strictEqual(byPath[settings].sha256_after, sha('{"hooks":{"x":1}}\n'));
  assert.strictEqual(byPath[settings].sha256, sha('{"hooks":{}}\n'), 'finish no pisa el «antes»');
  assert.strictEqual(byPath[path.join(home, '.git-hooks', 'pre-commit')].sha256_after, null, 'borrado después: null');
  assert.strictEqual(byPath[path.join(home, '.codex', 'config.toml')].sha256_after, sha('model = "lab"\n'));
});

test('T20 · siete cambios tras install: quedan 5 más la install más vieja; dos iguales no duplican; los .bak del dev intactos y contados', () => {
  const S = snapshot();
  const home = makeHome('retention'); const tree = makeTree('retention');
  const now = clock();
  const settings = path.join(home, '.claude', 'settings.json');
  // los .bak que el dev ya tiene al lado de sus archivos (de corridas sueltas del aplicador) y uno ajeno a la lista
  const devBaks = {
    [path.join(home, '.claude', 'settings.json.bak.2026-01-01T00-00-00')]: 'settings viejo\n',
    [path.join(home, '.claude', 'CLAUDE.md.bak.2026-02-02T00-00-00')]: 'claude viejo\n',
    [path.join(home, '.git-hooks', 'pre-commit.bak-20250303000000')]: 'hook viejo\n',
  };
  for (const [f, t] of Object.entries(devBaks)) write(f, t);
  write(path.join(home, '.claude', 'otra-cosa.bak'), 'no está al lado de nada de la lista\n');
  assert.strictEqual(S.countBak({ home, env: {}, tree }), 3, 'cuenta sólo los .bak al lado de los archivos de la lista');

  write(settings, 'v0\n');
  const install = takeDone(S, { home, env: {}, tree, reason: 'install', from: null, to: 'v0', now: now() });
  assert.strictEqual(install.created, true);
  // el mismo conjunto otra vez: no crea otra, devuelve la misma
  const same = takeDone(S, { home, env: {}, tree, reason: 'startup', from: 'v0', to: 'v0', now: now() });
  assert.strictEqual(same.created, false, 'el mismo conjunto no crea otra copia');
  assert.strictEqual(same.dir, install.dir, 'devuelve la copia más reciente');

  const made = [];
  for (let i = 1; i <= 7; i++) {
    write(settings, `v${i}\n`);
    // la segunda también es `install` (una reinstalación): cuenta dentro de las 5, no queda fija
    const r = takeDone(S, { home, env: {}, tree, reason: i === 1 ? 'install' : 'update', from: `v${i - 1}`, to: `v${i}`, now: now() });
    assert.strictEqual(r.created, true, `cambio ${i}: tenía que crear copia`);
    made.push(r.dir);
    // dos iguales seguidos: el segundo no duplica
    const again = takeDone(S, { home, env: {}, tree, reason: 'apply', from: `v${i}`, to: `v${i}`, now: now() });
    assert.strictEqual(again.created, false, `cambio ${i} repetido: no tenía que duplicar`);
    assert.strictEqual(again.dir, r.dir);
  }
  S.prune(home);
  const left = fs.readdirSync(backupsDir(home)).sort();
  const expected = [install.dir, ...made.slice(2)].map((d) => path.basename(d)).sort();
  assert.deepStrictEqual(left, expected, 'quedan las 5 más nuevas y la install más vieja');
  assert.ok(!fs.existsSync(made[0]), 'la segunda install (no la más vieja) rota como cualquiera');
  assert.ok(!fs.existsSync(made[1]), 'la más vieja no fija se borró');
  assert.ok(fs.existsSync(install.dir), 'la install más vieja no rota');
  // list(): más nueva primero
  const listed = S.list(home);
  assert.deepStrictEqual(listed.map((b) => b.dir), [...made.slice(2).reverse(), install.dir]);
  assert.strictEqual(listed[listed.length - 1].manifest.reason, 'install');
  // una pasada más de prune no cambia nada
  S.prune(home);
  assert.deepStrictEqual(fs.readdirSync(backupsDir(home)).sort(), expected);
  // los .bak del dev: intactos, byte a byte, y contados
  for (const [f, t] of Object.entries(devBaks)) assert.strictEqual(fs.readFileSync(f, 'utf8'), t, `${f} cambió`);
  assert.strictEqual(fs.readFileSync(path.join(home, '.claude', 'otra-cosa.bak'), 'utf8'), 'no está al lado de nada de la lista\n');
  assert.strictEqual(S.countBak({ home, env: {}, tree }), 3);
});

test('T20 · dos copias en el mismo segundo no se pisan (sufijo -2)', () => {
  const S = snapshot();
  const home = makeHome('same-second'); const tree = makeTree('same-second');
  const at = new Date('2026-10-02T08:00:00Z');
  const settings = path.join(home, '.claude', 'settings.json');
  write(settings, 'a\n');
  const a = S.take({ home, env: {}, tree, reason: 'update', from: '1', to: '2', now: at });
  write(settings, 'b\n');
  const b = S.take({ home, env: {}, tree, reason: 'update', from: '2', to: '3', now: at });
  assert.strictEqual(path.basename(a.dir), '20261002-080000');
  assert.strictEqual(path.basename(b.dir), '20261002-080000-2');
  const ca = manifestOf(a.dir).files.find((f) => f.path === settings);
  const cb = manifestOf(b.dir).files.find((f) => f.path === settings);
  assert.strictEqual(fs.readFileSync(path.join(a.dir, ca.copy), 'utf8'), 'a\n');
  assert.strictEqual(fs.readFileSync(path.join(b.dir, cb.copy), 'utf8'), 'b\n');
  assert.deepStrictEqual(S.list(home).map((x) => x.dir), [b.dir, a.dir], 'la del sufijo es la más nueva');
});

test('T20 · take() respeta las variables: copia el settings.json y el pre-commit de donde apuntan', () => {
  const S = snapshot();
  const home = makeHome('take-env'); const tree = makeTree('take-env', []);
  const env = {
    TYCON_SETTINGS_PATH: path.join(home, 'otro', 'settings.json'),
    CLAUDE_MD_PATH: path.join(home, 'otro', 'CLAUDE.md'),
    CODEX_HOME: path.join(home, 'codex-lab'),
    TYCON_GIT_HOOKS_DIR: path.join(home, 'hooks-lab'),
  };
  write(env.TYCON_SETTINGS_PATH, 'S\n'); write(env.CLAUDE_MD_PATH, 'C\n');
  write(path.join(env.CODEX_HOME, 'AGENTS.md'), 'A\n'); write(path.join(env.TYCON_GIT_HOOKS_DIR, 'pre-commit'), 'P\n');
  const r = S.take({ home, env, tree, reason: 'apply', from: '1', to: '1', now: new Date('2026-10-02T09:00:00Z') });
  const m = manifestOf(r.dir);
  for (const [p, t] of [[env.TYCON_SETTINGS_PATH, 'S\n'], [env.CLAUDE_MD_PATH, 'C\n'], [path.join(env.CODEX_HOME, 'AGENTS.md'), 'A\n'],
    [path.join(env.TYCON_GIT_HOOKS_DIR, 'pre-commit'), 'P\n']]) {
    const f = m.files.find((x) => x.path === p);
    assert.ok(f && f.existed, `${p} no está en el manifiesto o no figura como existente`);
    assert.strictEqual(fs.readFileSync(path.join(r.dir, f.copy), 'utf8'), t);
  }
  write(path.join(env.TYCON_GIT_HOOKS_DIR, 'pre-commit.bak-20250101000000'), 'viejo\n');
  assert.strictEqual(S.countBak({ home, env, tree }), 1, 'countBak mira donde apuntan las variables');
});

// ─── regresiones ──────────────────────────────────────────────────────

test('T20 · F7 · copia el AGENTS.md que escribe el espejo (CODEX_AGENTS_MD_PATH o ~/.codex/AGENTS.md), no sólo el de CODEX_HOME', () => {
  // 🔴 Con CODEX_HOME puesta, la copia mira el AGENTS.md que escribe el espejo, no $CODEX_HOME/AGENTS.md:
  //    sync-claude-md-blocks.sh pisa ~/.codex/AGENTS.md (no mira CODEX_HOME) y sin esto quedaría sin copia y sin .bak.
  const S = snapshot();
  const home = makeHome('f7'); const tree = makeTree('f7', []);
  const mirror = path.join(home, '.codex', 'AGENTS.md');
  write(mirror, 'texto propio del dev\n');
  const env = { CODEX_HOME: path.join(home, 'alt-codex') };
  const list = S.files({ home, env, tree });
  assert.ok(list.includes(mirror), `falta el espejo ${mirror} en ${JSON.stringify(list)}`);
  assert.ok(list.includes(path.join(home, 'alt-codex', 'AGENTS.md')), 'el de CODEX_HOME también (no estorba)');
  assert.ok(list.includes(path.join(home, 'alt-codex', 'hooks.json')) && !list.includes(path.join(home, '.codex', 'hooks.json')),
    'hooks.json sigue en CODEX_HOME');
  const r = S.take({ home, env, tree, reason: 'update', now: new Date('2026-10-02T10:00:00Z') });
  const f = manifestOf(r.dir).files.find((x) => x.path === mirror);
  assert.ok(f && f.existed, 'el espejo tenía que copiarse');
  assert.strictEqual(fs.readFileSync(path.join(r.dir, f.copy), 'utf8'), 'texto propio del dev\n');
  // CODEX_AGENTS_MD_PATH manda sobre ~/.codex/AGENTS.md (como en el sync); vacía = sin poner
  const custom = '/srv/Lab/espejo/AGENTS.md';
  const withVar = S.files({ home, env: { CODEX_AGENTS_MD_PATH: custom }, tree });
  assert.ok(withVar.includes(custom), `falta ${custom} en ${JSON.stringify(withVar)}`);
  assert.strictEqual(withVar.filter((p) => p.endsWith('AGENTS.md')).length, 2, 'el de la variable y el de CODEX_HOME (por defecto ~/.codex)');
  const emptyVar = S.files({ home, env: { CODEX_AGENTS_MD_PATH: '' }, tree });
  assert.deepStrictEqual(emptyVar.filter((p) => p.endsWith('AGENTS.md')), [mirror], 'sin variables: un solo AGENTS.md, sin duplicados');
});

test('T20 · F8 · copia también los ~/.claude/commands/*.md del dev que ya existen (unión con los del árbol, sin duplicados)', () => {
  // 🔴 La lista sale del árbol de ANTES del pull; si saliera del de después, un comando nuevo de la
  //    actualización con el mismo nombre que uno propio del dev lo pisaría sin copia.
  const S = snapshot();
  const home = makeHome('f8'); const tree = makeTree('f8', ['tycon-instincts.md']);
  const commands = path.join(home, '.claude', 'commands');
  write(path.join(commands, 'y.md'), 'DEV PROPIO\n');
  write(path.join(commands, 'tycon-instincts.md'), 'del arnés, ya instalado\n');
  write(path.join(commands, 'notas.txt'), 'no es un comando\n');
  const list = S.files({ home, env: {}, tree }).filter((p) => p.startsWith(commands + path.sep));
  assert.deepStrictEqual(list, [path.join(commands, 'tycon-instincts.md'), path.join(commands, 'y.md')], 'unión ordenada, sin duplicados');
  const r = S.take({ home, env: {}, tree, reason: 'update', now: new Date('2026-10-02T10:00:00Z') });
  const f = manifestOf(r.dir).files.find((x) => x.path === path.join(commands, 'y.md'));
  assert.ok(f && f.existed, 'el comando propio del dev tenía que copiarse');
  assert.strictEqual(fs.readFileSync(path.join(r.dir, f.copy), 'utf8'), 'DEV PROPIO\n');
});

test('T20 · F10 · copia también los comandos del dev que están en subcarpetas de la carpeta de comandos', (t) => {
  // 🔴 `relocate` reescribe los comandos propios de las subcarpetas: sin su copia, una vuelta atrás devolvía los de la
  //    raíz y dejaba los de adentro como los dejó la mudanza.
  const S = snapshot();
  const home = makeHome('f10'); const tree = makeTree('f10', ['tycon-instincts.md']);
  const commands = path.join(home, '.claude', 'commands');
  write(path.join(commands, 'mine.md'), 'RAÍZ\n');
  write(path.join(commands, 'team', 'mine.md'), 'SUBCARPETA\n');
  write(path.join(commands, 'team', 'deep', 'other.md'), 'MÁS ADENTRO\n');
  write(path.join(commands, 'team', 'notes.txt'), 'no es un comando\n');
  write(path.join(commands, 'team', '.git', 'description.md'), 'la carpeta de git no trae comandos\n');
  // un enlace a una carpeta de afuera con un comando se sigue; uno que vuelve a la carpeta se recorre una vez
  const outside = path.join(BASE, `shared-f10-${path.basename(home)}`);
  write(path.join(outside, 'shared.md'), 'ENLAZADA\n');
  const linkType = process.platform === 'win32' ? 'junction' : 'dir';
  fs.symlinkSync(outside, path.join(commands, 'linked'), linkType);
  fs.symlinkSync(commands, path.join(commands, 'team', 'loop'), linkType);
  // lo que no se puede leer no entra en la lista: leerlo tiraría y la copia entera no se tomaría. Un enlace que se
  // apunta a sí mismo, uno colgado y (donde se puede negar) un archivo sin permiso. La lista separa carpetas de archivos
  // antes de mirar si se leen: el comando tiene que seguir siendo un archivo, sin permiso de lectura. En Windows la
  // prueba de lectura de la lista no ve la lista de permisos: ahí no se mide
  const locked = path.join(commands, 'team', 'locked.md');
  const canDeny = process.platform !== 'win32' && NA.frenan();
  if (process.platform !== 'win32') { fs.symlinkSync('self.md', path.join(commands, 'team', 'self.md')); fs.symlinkSync('missing-target.md', path.join(commands, 'team', 'dangling.md')); }
  if (canDeny) { write(locked, 'SIN PERMISO\n'); NA.sinLecturaPorPermiso(locked); } else t.diagnostic(`T20 F10: NO MEDIDO — un comando sin permiso de lectura: ${process.platform === 'win32' ? 'en Windows la lista no mira la lista de permisos' : NA.SIN_FRENO}`);
  t.after(() => { if (canDeny) NA.devolver(locked, 0o644); });
  const list = S.files({ home, env: {}, tree }).filter((p) => p.startsWith(commands + path.sep));
  assert.deepStrictEqual(list, [
    path.join(commands, 'mine.md'), path.join(commands, 'tycon-instincts.md'),
    path.join(commands, 'linked', 'shared.md'), path.join(commands, 'team', 'mine.md'), path.join(commands, 'team', 'deep', 'other.md'),
  ], 'los de la raíz como siempre, y después los de las subcarpetas, cada uno una vez');
  const r = S.take({ home, env: {}, tree, reason: 'relocate', now: new Date('2026-10-02T10:00:00Z') });
  const copied = (rel) => { const f = manifestOf(r.dir).files.find((x) => x.path === path.join(commands, ...rel)); return f && f.existed ? fs.readFileSync(path.join(r.dir, f.copy), 'utf8') : null; };
  // dos archivos con el mismo nombre en carpetas distintas no se pisan en la copia
  assert.strictEqual(copied(['mine.md']), 'RAÍZ\n');
  assert.strictEqual(copied(['team', 'mine.md']), 'SUBCARPETA\n');
  assert.strictEqual(copied(['team', 'deep', 'other.md']), 'MÁS ADENTRO\n');
  assert.strictEqual(copied(['linked', 'shared.md']), 'ENLAZADA\n');
  // …y la copia sabe devolverlos: están en la lista de lo que se puede restaurar
  const safe = S.safeFiles({ dir: r.dir, manifest: manifestOf(r.dir) }, { home, env: {}, tree });
  assert.ok(safe.files.some((f) => f.path === path.join(commands, 'team', 'mine.md')), `el comando de la subcarpeta no se puede restaurar: ${JSON.stringify(safe.skipped)}`);
  assert.deepStrictEqual(safe.skipped, [], 'la copia dejó afuera un archivo de su propia lista');
});

test('T20 · F9 · con el reloj corregido hacia atrás, la copia recién tomada es la más nueva: no se borra y take no devuelve una carpeta que no existe', () => {
  // 🔴 El orden no sale del nombre de la carpeta (el
  //    reloj): con seis copias «del futuro», prune borraría en el acto la recién tomada y take devolvería su ruta borrada.
  const S = snapshot();
  const home = makeHome('f9'); const tree = makeTree('f9', []);
  const settings = path.join(home, '.claude', 'settings.json');
  for (let i = 0; i < 6; i++) {
    write(settings, `futuro ${i}\n`);
    takeDone(S, { home, env: {}, tree, reason: i === 0 ? 'install' : 'apply', now: Date.UTC(2027, 0, 1, 0, 0, i) });
  }
  write(settings, 'ahora\n');
  const r = S.take({ home, env: {}, tree, reason: 'apply', now: Date.UTC(2026, 9, 2, 12) });
  assert.strictEqual(r.created, true);
  assert.ok(fs.existsSync(r.dir), `take devolvió ${r.dir}, que no existe`);
  assert.ok(!r.pruned.includes(r.dir), 'prune borró la copia recién tomada');
  assert.strictEqual(S.list(home)[0].dir, r.dir, 'la recién tomada es la más nueva');
  assert.ok(S.list(home)[0].manifest.seq > S.list(home)[1].manifest.seq, 'el orden sale de la secuencia del manifiesto');
  assert.doesNotThrow(() => S.finish(r.dir, { home, env: {} }));
  // el chequeo de duplicado también mira la secuencia: el mismo conjunto devuelve la recién tomada
  const again = S.take({ home, env: {}, tree, reason: 'startup', now: Date.UTC(2026, 9, 2, 12, 1) });
  assert.deepStrictEqual([again.created, again.dir], [false, r.dir]);
  assert.strictEqual(S.list(home).length, 6, 'cinco más la install más vieja');
  assert.strictEqual(S.list(home)[S.list(home).length - 1].manifest.reason, 'install');
});

test('T20 · F9 · los manifiestos sin seq (copias viejas) ordenan por nombre y debajo de los que tienen seq', () => {
  const S = snapshot();
  const home = makeHome('f9-legacy'); const tree = makeTree('f9-legacy', []);
  const root = backupsDir(home);
  for (const name of ['20300101-000000', '20290101-000000']) {
    write(path.join(root, name, 'manifest.json'), JSON.stringify({ schema: 1, reason: 'apply', hash: name, files: [] }));
  }
  write(path.join(home, '.claude', 'settings.json'), 'x\n');
  const r = S.take({ home, env: {}, tree, reason: 'apply', now: Date.UTC(2026, 9, 2, 12) });
  assert.deepStrictEqual(S.list(home).map((b) => b.name), [path.basename(r.dir), '20300101-000000', '20290101-000000']);
  assert.strictEqual(S.list(home)[0].manifest.seq, 1, 'sin ninguna con seq, la primera es 1');
});

// ─── T23/T24: la copia siempre nueva al mover árboles y los commits en el manifiesto

test('T23 · take({ force: true }) crea una copia nueva aunque el conjunto sea igual al de la anterior, y se cierra con finish', () => {
  const S = snapshot();
  const home = makeHome('c-force'); const tree = makeTree('c-force', []);
  write(path.join(home, '.claude', 'settings.json'), '{"a":1}\n');
  const now = clock();
  const first = takeDone(S, { home, env: {}, tree, reason: 'startup', now: now() });
  const same = S.take({ home, env: {}, tree, reason: 'update', now: now() });
  assert.deepStrictEqual([same.created, same.dir], [false, first.dir], 'sin force, el mismo conjunto no duplica (como en la B)');
  const forced = S.take({ home, env: {}, tree, reason: 'update', force: true, now: now() });
  assert.strictEqual(forced.created, true, 'con force la copia es nueva');
  assert.notStrictEqual(forced.dir, first.dir);
  assert.strictEqual(manifestOf(forced.dir).seq, manifestOf(first.dir).seq + 1, 'la forzada es la más nueva por seq');
  assert.strictEqual(manifestOf(forced.dir).hash, manifestOf(first.dir).hash, 'mismo conjunto, mismo hash');
  write(path.join(home, '.claude', 'settings.json'), '{"a":2}\n');
  const m = S.finish(forced.dir, { home, env: {} });
  const f = m.files.find((x) => x.path === path.join(home, '.claude', 'settings.json'));
  assert.strictEqual(f.sha256_after, sha('{"a":2}\n'), 'finish anota el «después» de la copia forzada');
  assert.strictEqual(S.list(home)[0].dir, forced.dir);
});

test('T24 · el manifiesto guarda los commits completos de cada fuente (sources), y una copia sin ellos queda en null', () => {
  const S = snapshot();
  const home = makeHome('c-sources'); const tree = makeTree('c-sources', []);
  write(path.join(home, '.claude', 'settings.json'), '{}\n');
  const now = clock();
  const sources = { harness: 'a'.repeat(40), agent_skills: 'b'.repeat(40) };
  const r = S.take({ home, env: {}, tree, reason: 'before-rollback', force: true, sources, now: now() });
  const man = manifestOf(r.dir);
  assert.deepStrictEqual(man.sources, sources);
  assert.strictEqual(man.reason, 'before-rollback');
  write(path.join(home, '.claude', 'settings.json'), '{"b":1}\n');
  const plain = S.take({ home, env: {}, tree, reason: 'apply', now: now() });
  assert.strictEqual(manifestOf(plain.dir).sources, null, 'sin sources, null (lo dice rollback: sólo archivos)');
  assert.throws(() => S.take({ home, env: {}, tree, reason: 'apply', sources: { harness: 'corto' }, now: now() }), /sources/,
    'un commit que no es un sha completo no se guarda: rollback --to no podría mover el árbol');
});

test('REG-H5 · la retención no poda la copia de antes de la versión instalada (la que rollback necesita)', () => {
  const S = snapshot();
  const home = makeHome('h5'); const tree = makeTree('h5', []);
  const settings = path.join(home, '.claude', 'settings.json');
  const now = clock();
  const v1 = { harness: '1'.repeat(40), agent_skills: '2'.repeat(40) };
  const v2 = { harness: '3'.repeat(40), agent_skills: '2'.repeat(40) };
  write(settings, '{"v":1}\n');
  const pre = takeDone(S, { home, env: {}, tree, reason: 'update', force: true, sources: v1, now: now() });
  // seis arranques de la versión nueva, cada uno con settings.json cambiado (Claude Code escribe permisos)
  for (let i = 0; i < 6; i++) { write(settings, `{"v":2,"i":${i}}\n`); takeDone(S, { home, env: {}, tree, reason: 'startup', sources: v2, now: now() }); }
  const dirs = S.list(home).map((b) => b.dir);
  assert.ok(dirs.includes(pre.dir), 'la copia con sources de la versión anterior sobrevive a la retención');
  assert.strictEqual(S.list(home).filter((b) => b.manifest.reason === 'startup').length, 5, 'las demás rotan como siempre: 5 más nuevas');
});

test('REG-H9 · take({ protect }) no poda la copia protegida (el destino de un rollback)', () => {
  const S = snapshot();
  const home = makeHome('h9'); const tree = makeTree('h9', []);
  const settings = path.join(home, '.claude', 'settings.json');
  const now = clock();
  const v = { harness: '4'.repeat(40) };
  const made = [];
  for (let i = 0; i < 5; i++) { write(settings, `{"i":${i}}\n`); made.push(takeDone(S, { home, env: {}, tree, reason: 'apply', sources: v, now: now() }).dir); }
  const target = made[0];   // la quinta más nueva: la próxima copia la podaría
  S.take({ home, env: {}, tree, reason: 'before-rollback', force: true, sources: v, protect: [target], now: now() });
  assert.ok(fs.existsSync(target), 'la copia destino sigue');
});

// ─── La copia abierta: nace abierta, la cierra su operación, la poda la respeta, el aviso la nombra ──────────────────

const ROLLBACK = path.join(RAIZ, 'scripts', 'setup', 'harness', 'rollback.js');
const setManifest = (dir, patch) => {
  const m = manifestOf(dir);
  fs.writeFileSync(path.join(dir, 'manifest.json'), `${JSON.stringify(Object.assign(m, patch), null, 2)}\n`);
};
const nameOf = (dir) => path.basename(dir);

test('T1 Snapshot_OpenUntilFinish_PruneKeepsOpen @story-8.224 @ac-1 — abierta hasta su cierre, también la reusada; la poda no la borra', () => {
  const S = snapshot();
  const home = makeHome('t1-open'); const tree = makeTree('t1-open', []);
  const settings = path.join(home, '.claude', 'settings.json');
  const now = clock();
  write(settings, '{"v":0}\n');
  const first = S.take({ home, env: {}, tree, reason: 'update', now: now() });
  assert.strictEqual(manifestOf(first.dir).open, true, 'la copia nueva no nació abierta');
  assert.strictEqual(S.isOpen(manifestOf(first.dir)), true);
  // su operación termina bien: cerrada, con quién la cerró
  S.finish(first.dir, { home, env: {}, closedBy: 'update' });
  const closed = manifestOf(first.dir);
  assert.deepStrictEqual([closed.open, closed.closed_by], [false, 'update']);
  const after = closed.files.find((f) => f.path === settings).sha256_after;
  assert.strictEqual(after, sha('{"v":0}\n'));
  // la reusada (mismo conjunto que la anterior, cerrada): se reabre sin tocar su sha256_after, y su cierre tampoco
  const reused = S.take({ home, env: {}, tree, reason: 'startup', now: now() });
  assert.deepStrictEqual([reused.created, reused.dir], [false, first.dir], 'el mismo conjunto no reusó la copia');
  const reopened = manifestOf(first.dir);
  assert.strictEqual(reopened.open, true, 'la reusada no se reabrió: un corte después no tendría aviso');
  assert.strictEqual(reopened.files.find((f) => f.path === settings).sha256_after, after, 'reabrir pisó el «después» de su operación');
  S.close(first.dir, { closedBy: 'startup' });
  const reclosed = manifestOf(first.dir);
  assert.deepStrictEqual([reclosed.open, reclosed.closed_by], [false, 'startup']);
  assert.strictEqual(reclosed.files.find((f) => f.path === settings).sha256_after, after, 'el cierre de la reusada pisó el «después»');
  // un cierre no pisa a otro: la operación que la cerró primero queda anotada (la actualización adentro del arranque)
  S.close(first.dir, { closedBy: 'otra' });
  assert.strictEqual(manifestOf(first.dir).closed_by, 'startup', 'un segundo cierre pisó al primero');
  // una copia sin el campo (anterior a la marca) cuenta cerrada
  setManifest(first.dir, { open: undefined, closed_by: undefined });
  assert.strictEqual(S.isOpen(manifestOf(first.dir)), false, 'sin el campo no cuenta cerrada');
  // la más nueva ABIERTA (un corte) no se reusa aunque el conjunto sea el mismo: la operación nueva toma la suya
  write(settings, '{"v":1}\n');
  const cut = S.take({ home, env: {}, tree, reason: 'update', now: now() });
  // la abierta de ESTE proceso es la de la operación en curso: una operación de adentro la reusa sin reabrirla ni cerrarla
  const inner = S.take({ home, env: {}, tree, reason: 'repoint', now: now() });
  assert.deepStrictEqual([inner.created, inner.nested, inner.dir], [false, true, cut.dir], 'la operación de adentro no reusó la copia de la que la lanzó');
  assert.strictEqual(manifestOf(cut.dir).open, true);
  // la abierta por OTRO proceso (que ya no está) es un corte
  setManifest(cut.dir, { opened_by: 'otro-proceso' });
  const next = S.take({ home, env: {}, tree, reason: 'startup', now: now() });
  assert.strictEqual(next.created, true, 'reusó la copia de un corte: su cierre le sacaría el aviso');
  assert.notStrictEqual(next.dir, cut.dir);
  S.close(next.dir, { closedBy: 'failed' });
  assert.strictEqual(manifestOf(cut.dir).open, true, 'la copia del corte quedó cerrada por otra operación');
  // la poda: una abierta vieja sobrevive a más copias que KEEP, y también la destino de una before-rollback abierta
  write(settings, '{"v":2}\n');
  const target = takeDone(S, { home, env: {}, tree, reason: 'update', now: now() });
  write(settings, '{"v":2.5}\n');
  const before = S.take({ home, env: {}, tree, reason: 'before-rollback', force: true, rollbackTo: nameOf(target.dir), now: now() });
  for (let i = 0; i < S.KEEP + 2; i++) {
    write(settings, `{"v":3,"i":${i}}\n`);
    takeDone(S, { home, env: {}, tree, reason: 'startup', now: now() });
  }
  assert.ok(fs.existsSync(cut.dir), 'la poda borró una copia abierta');
  assert.strictEqual(manifestOf(cut.dir).open, true);
  assert.ok(fs.existsSync(before.dir), 'la poda borró la before-rollback abierta');
  assert.ok(fs.existsSync(target.dir), 'la poda borró la copia a la que vuelve una before-rollback abierta');
  // sin la before-rollback abierta, la destino rota como cualquier otra
  S.close(before.dir, { closedBy: 'rollback' });
  write(settings, '{"v":4}\n');
  takeDone(S, { home, env: {}, tree, reason: 'startup', now: now() });
  assert.ok(!fs.existsSync(target.dir), 'la destino quedó protegida aunque la before-rollback ya está cerrada');
});

test('T7 OpenCopy_ClosedByRollbackOrLaterFinish_NoMoreNotice @story-8.224 @ac-1 @ac-2 — la cierra la vuelta atrás o una operación que reescribió todo; el aviso no vuelve', () => {
  const S = snapshot();
  const home = makeHome('t7-closed'); const tree = makeTree('t7-closed', []);
  const settings = path.join(home, '.claude', 'settings.json');
  const now = clock();
  write(settings, '{"v":0}\n');
  const cut = S.take({ home, env: {}, tree, reason: 'update', now: now() });   // se cortó: nadie la cerró
  assert.match(S.openCopyNotice(S.list(home), { cmd: 'harness.js' }) || '', new RegExp(nameOf(cut.dir)));
  // (a) la vuelta atrás a esa copia termina bien y la cierra
  S.close(cut.dir, { closedBy: 'rollback' });
  assert.deepStrictEqual([manifestOf(cut.dir).open, manifestOf(cut.dir).closed_by], [false, 'rollback']);
  assert.strictEqual(S.openCopyNotice(S.list(home), { cmd: 'harness.js' }), null, 'cerrada por la vuelta atrás, el aviso sigue');
  // (b) otra cortada; un finish posterior que NO reescribió todo (older: false) la deja abierta
  write(settings, '{"v":1}\n');
  const cut2 = S.take({ home, env: {}, tree, reason: 'update', now: now() });
  write(settings, '{"v":2}\n');
  const partial = S.take({ home, env: {}, tree, reason: 'tool', force: true, now: now() });
  S.finish(partial.dir, { home, env: {}, closedBy: 'tool', older: false });
  assert.strictEqual(manifestOf(cut2.dir).open, true, 'una operación que no reescribió todo cerró la copia de un corte');
  // una que falló tampoco
  const failed = S.take({ home, env: {}, tree, reason: 'startup', force: true, now: now() });
  S.close(failed.dir, { closedBy: 'failed', home, older: false });
  assert.strictEqual(manifestOf(cut2.dir).open, true, 'una operación que falló cerró la copia de un corte');
  // (c) una que reescribió todo (older: true) la cierra con su nombre
  write(settings, '{"v":3}\n');
  const later = S.take({ home, env: {}, tree, reason: 'startup', force: true, now: now() });
  S.finish(later.dir, { home, env: {}, closedBy: 'startup', older: true });
  assert.deepStrictEqual([manifestOf(cut2.dir).open, manifestOf(cut2.dir).closed_by], [false, nameOf(later.dir)]);
  assert.strictEqual(S.openCopyNotice(S.list(home), { cmd: 'harness.js' }), null);
  // (d) un finish posterior NO cierra una before-rollback abierta: ésa la cierra la vuelta atrás o un cambio de versión
  const br = S.take({ home, env: {}, tree, reason: 'before-rollback', force: true, rollbackTo: nameOf(cut.dir), now: now() });
  write(settings, '{"v":4}\n');
  const later2 = S.take({ home, env: {}, tree, reason: 'startup', force: true, now: now() });
  S.finish(later2.dir, { home, env: {}, closedBy: 'startup', older: true });
  assert.strictEqual(manifestOf(br.dir).open, true, 'un finish cerró la before-rollback de una vuelta atrás cortada');
  // (e) la vuelta atrás que termina cierra las before-rollback más viejas; un cambio de versión, como «superseded»
  const br2 = S.take({ home, env: {}, tree, reason: 'before-rollback', force: true, rollbackTo: nameOf(cut.dir), now: now() });
  S.finish(br2.dir, { home, env: {}, closedBy: 'rollback', older: true, beforeRollback: 'rollback' });
  assert.deepStrictEqual([manifestOf(br.dir).open, manifestOf(br.dir).closed_by], [false, 'rollback']);
  const br3 = S.take({ home, env: {}, tree, reason: 'before-rollback', force: true, rollbackTo: nameOf(cut.dir), now: now() });
  write(settings, '{"v":5}\n');
  const upd = S.take({ home, env: {}, tree, reason: 'update', force: true, now: now() });
  S.finish(upd.dir, { home, env: {}, closedBy: 'update', older: true, beforeRollback: 'superseded' });
  assert.deepStrictEqual([manifestOf(br3.dir).open, manifestOf(br3.dir).closed_by], [false, 'superseded']);
  // (e2) la operación lanzada por otra (la mudanza que hace el arranque) no cierra la copia de la que la lanzó: sigue en
  // curso y la cierra ella, con su «después»; la de un corte anterior, sí
  write(settings, '{"v":6}\n');
  const cut4 = S.take({ home, env: {}, tree, reason: 'apply', force: true, now: now() });
  const launcher = S.take({ home, env: {}, tree, reason: 'startup', force: true, now: now() });
  const moved = S.take({ home, env: {}, tree, reason: 'migrate', force: true, now: now() });
  S.finish(moved.dir, { home, env: {}, closedBy: 'migrate', older: true, spare: launcher.dir });
  assert.strictEqual(manifestOf(launcher.dir).open, true, 'la mudanza cerró la copia del arranque que la lanzó');
  assert.deepStrictEqual([manifestOf(cut4.dir).open, manifestOf(cut4.dir).closed_by], [false, nameOf(moved.dir)]);
  S.finish(launcher.dir, { home, env: {}, closedBy: 'startup' });
  assert.deepStrictEqual([manifestOf(launcher.dir).closed_by, manifestOf(launcher.dir).files.every((f) => 'sha256_after' in f)], ['startup', true]);
  // (f) el aviso guardado en state.notice sale cuando ya no vale, sin tocar los otros avisos
  const noticeBefore = `retención: algo · ${S.CUT_NOTICE_PREFIX}un cambio del arnés se cortó · finales de línea: árbol sucio`;
  assert.strictEqual(S.stripCutNotice(noticeBefore), 'retención: algo · finales de línea: árbol sucio');
  assert.strictEqual(S.stripCutNotice(`${S.CUT_NOTICE_PREFIX}un cambio del arnés se cortó`), null);
  assert.strictEqual(S.stripCutNotice('retención: algo'), 'retención: algo');
  assert.strictEqual(S.stripCutNotice(null), null);
});

test('T6 RollbackHint_NamesExistingCopy @story-8.224 @ac-2 @ac-3 — el aviso da una copia que existe y que la vuelta atrás acepta; sin --to se saltan las abiertas o se retoma la vuelta atrás', () => {
  const S = snapshot();
  const RB = require(ROLLBACK);
  const home = makeHome('t6-hint'); const tree = makeTree('t6-hint', []);
  const settings = path.join(home, '.claude', 'settings.json');
  const now = clock();
  const v0 = { harness: 'a'.repeat(40) }; const v1 = { harness: 'b'.repeat(40) }; const v2 = { harness: 'c'.repeat(40) };
  write(settings, '{"v":0}\n');
  const old = S.take({ home, env: {}, tree, reason: 'update', sources: v0, now: now() });
  write(settings, '{"v":0.5}\n');
  S.finish(old.dir, { home, env: {}, closedBy: 'update' });
  write(settings, '{"v":1}\n');
  const cutOld = S.take({ home, env: {}, tree, reason: 'update', sources: v1, now: now() });   // abierta, otra versión
  write(settings, '{"v":2}\n');
  const cutNew = S.take({ home, env: {}, tree, reason: 'update', sources: v2, now: now() });   // abierta, la instalada
  // el aviso: nombra la más nueva abierta, la carpeta existe, dice «por piezas» y cuenta la otra abierta
  const n = S.openCopyNotice(S.list(home), { cmd: 'harness.js' });
  const name = nameOf(cutNew.dir);
  assert.match(n, new RegExp(`harness\\.js rollback --to ${name}`));
  assert.ok(fs.existsSync(path.join(backupsDir(home), name)), 'la copia que da el aviso no existe');
  assert.match(n, /por piezas/);
  assert.match(n, /hay 1 copia\(s\) abierta\(s\) más \(harness\.js rollback --list\)/, n);
  assert.ok(n.startsWith(S.CUT_NOTICE_PREFIX), n);
  // la vuelta atrás acepta ese --to, aunque esté abierta
  const withTo = RB.pickTarget(S.list(home), { to: name, currentSources: v2 });
  assert.strictEqual(withTo.copy && withTo.copy.dir, cutNew.dir, JSON.stringify(withTo));
  // sin --to salta las dos abiertas (la de sources iguales a los actuales y la de distintos) y elige la cerrada
  const noTo = RB.pickTarget(S.list(home), { currentSources: v2 });
  assert.strictEqual(noTo.copy && noTo.copy.dir, old.dir, `eligió ${noTo.copy && noTo.copy.name}: ${noTo.reason}`);
  // la salud pendiente del arranque (openToo) elige como antes: la abierta de la actualización cortada
  const health = RB.pickTarget(S.list(home), { currentSources: v2, openToo: true });
  assert.strictEqual(health.copy && health.copy.dir, cutOld.dir, `openToo eligió ${health.copy && health.copy.name}: ${health.reason}`);
  // una reusada abierta conserva el sha256_after de su operación anterior: el aviso no promete «por piezas»
  S.close(cutOld.dir, { closedBy: 'update' });
  S.finish(cutNew.dir, { home, env: {}, closedBy: 'update' });
  const reused = S.take({ home, env: {}, tree, reason: 'startup', sources: v2, now: now() });
  assert.strictEqual(reused.created, false);
  const nr = S.openCopyNotice(S.list(home), { cmd: 'harness.js' });
  assert.match(nr, new RegExp(`rollback --to ${nameOf(reused.dir)}`));
  assert.doesNotMatch(nr, /por piezas/, 'prometió «por piezas» con una copia que tiene su «después»');
  assert.doesNotMatch(nr, /abierta\(s\) más/, 'contó copias abiertas que no hay');
  S.close(reused.dir, { closedBy: 'startup' });
  // una before-rollback abierta: «una vuelta atrás se cortó» y el --to de su destino, nunca el de ella misma
  write(settings, '{"v":3}\n');
  const br = S.take({ home, env: {}, tree, reason: 'before-rollback', force: true, sources: v2, rollbackTo: nameOf(old.dir), now: now() });
  assert.strictEqual(manifestOf(br.dir).rollback_to, nameOf(old.dir));
  const nb = S.openCopyNotice(S.list(home), { cmd: 'harness.js' });
  assert.match(nb, /una vuelta atrás se cortó/);
  assert.match(nb, new RegExp(`harness\\.js rollback --to ${nameOf(old.dir)}`));
  assert.doesNotMatch(nb, new RegExp(`--to ${nameOf(br.dir)}`), 'mandó a volver a la before-rollback');
  // sin --to, con los sources ya vueltos a los del destino: retoma la vuelta atrás por su rollback_to, no «nada que hacer»
  const resume = RB.pickTarget(S.list(home), { currentSources: v0 });
  assert.strictEqual(resume.copy && resume.copy.dir, old.dir, `no retomó la vuelta atrás: ${resume.reason}`);
  // openToo no retoma una before-rollback
  const healthBr = RB.pickTarget(S.list(home), { currentSources: v2, openToo: true });
  assert.strictEqual(healthBr.copy && healthBr.copy.dir, cutOld.dir, `openToo no eligió por los sources: ${healthBr.reason}`);
  // dos before-rollback abiertas con destinos distintos: la más nueva manda, y su destino puede estar ABIERTO
  write(settings, '{"v":4}\n');
  const cut3 = S.take({ home, env: {}, tree, reason: 'update', sources: v1, now: now() });   // el corte que nombró el aviso
  write(settings, '{"v":5}\n');
  const br2 = S.take({ home, env: {}, tree, reason: 'before-rollback', force: true, sources: v2, rollbackTo: nameOf(cut3.dir), now: now() });
  const two = RB.pickTarget(S.list(home), { currentSources: v2 });
  assert.strictEqual(two.copy && two.copy.dir, cut3.dir, `con dos before-rollback no eligió el destino de la más nueva: ${two.reason}`);
  // el destino que ya no está: no elige nada y dice a dónde mirar
  fs.rmSync(cut3.dir, { recursive: true, force: true });
  const gone = RB.pickTarget(S.list(home), { currentSources: v2 });
  assert.strictEqual(gone.copy, null, `eligió ${gone.copy && gone.copy.name} con el destino borrado`);
  assert.match(gone.reason, new RegExp(`la vuelta atrás cortada iba a ${nameOf(cut3.dir)}, que ya no está: harness\\.js rollback --list muestra a dónde volver`));
  assert.ok(fs.existsSync(br2.dir));
});

// ─── T21 · Applier_NoLegacyBakUnderHarness_YesStandalone (la parte del install-tycon-hooks.sh) ─────────────────────

/**
 * Corre el `install-tycon-hooks.sh` REAL en un HOME de juguete (patrón de installer-cleanup-period.test.sh) con un
 * settings.json que obliga a escribir y un pre-commit/post-commit global VIEJO del arnés (difiere del actual: el
 * aplicador lo reemplaza y hoy deja un `.bak-<ts>`). Devuelve el HOME y la salida.
 */
function runApplier(name, extraEnv) {
  const home = makeHome(name);
  fs.mkdirSync(path.join(home, '.claude', 'agent-skills', 'skills', 'tycon-pipeline'), { recursive: true });
  const settings = path.join(home, '.claude', 'settings.json');
  write(settings, '{"hooks":{}}\n');
  const gitHooks = path.join(home, 'git-hooks-lab');
  write(path.join(gitHooks, 'pre-commit'), '#!/bin/sh\n# git-pre-commit-global.sh (versión vieja)\nexit 0\n');
  write(path.join(gitHooks, 'post-commit'), '#!/bin/sh\n# git-post-commit-global.sh (versión vieja)\nexit 0\n');
  if (extraEnv && extraEnv.TYCON_TEST_SEED_PRE_PUSH) {
    // un pre-push propio de la persona, de antes del arnés
    fs.copyFileSync(extraEnv.TYCON_TEST_SEED_PRE_PUSH, path.join(gitHooks, 'pre-push'));
    fs.chmodSync(path.join(gitHooks, 'pre-push'), 0o755);
    extraEnv = Object.assign({}, extraEnv, { TYCON_TEST_SEED_PRE_PUSH: undefined });
  }
  const bin = path.join(home, 'bin-lab');
  write(path.join(bin, 'launchctl'), '#!/bin/sh\nexit 0\n'); fs.chmodSync(path.join(bin, 'launchctl'), 0o755);
  const env = Object.assign({}, process.env, {
    HOME: home, PATH: `${bin}:${process.env.PATH}`, LAUNCHCTL_BIN: path.join(bin, 'launchctl'),
    TYCON_SETTINGS_PATH: settings, CLAUDE_MD_PATH: path.join(home, '.claude', 'CLAUDE.md'),
    TYCON_GIT_HOOKS_DIR: gitHooks, CODEX_HOME: path.join(home, 'codex-home'),
    TYCON_CODEX: '0', TYCON_NO_NIGHTLY_EXAM: '1', TYCON_NO_GUI_ENV: '1', TYCON_BENCH_DAILY: '0', TYCON_STAGE_METRICS: '0',
    // el chequeo de paridad que el instalador lanza de fondo deja su reporte en scripts/controls-bench/.bench/ del clon
    TYCON_PARITY_BENCH_DIR: process.env.TYCON_PARITY_BENCH_DIR || path.join(home, 'parity-bench'),
    // el paso de terceros restituye las skills ajenas en el clon: con él prendido, a las suites que corren a la vez les
    // cambia skills/. Esta suite no lo mide
    TYCON_THIRD_PARTY: '0',
    TYCON_NO_CANONICAL_PATH: '1', TYCON_NO_AZ_PROJECTS_REFRESH: '1', TYCON_NO_CLAUDEMD_SYNC: '1',
    TYCON_NO_COMMANDS_SYNC: '1', TYCON_NO_ENGRAM_PROJECT_CHECK: '1', TYCON_NO_ENGRAM_VERSION_CHECK: '1', TYCON_NO_SQLITE_CHECK: '1',
    TYCON_NO_AGENTSMD_POINTER: '1', TYCON_NO_THREAD_RESCUE: '1', TYCON_NO_UPLOAD_RUNS: '1', TYCON_NO_DOWNLOAD_RUNS: '1',
    TYCON_NO_COLLECT_FINDINGS: '1', TYCON_MAILBOX_URL_BASE: 'http://127.0.0.1:9',
  }, extraEnv);
  for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
  delete env.TF_BUILD;
  // CLAUDE_CODE_PLUGIN_DIRS fuera: la pone el instalador en cada máquina con el arnés y, heredada, la
  // instalación de prueba anotaría la carpeta de mods DE VERDAD de quien corre la suite.
  delete env.CLAUDE_CODE_PLUGIN_DIRS;
  const r = spawnSync('bash', [INSTALLER], { encoding: 'utf8', timeout: 300000, env });
  return { home, settings, gitHooks, rc: r.status, all: (r.stdout || '') + (r.stderr || '') };
}
const listBak = (dir, base) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.startsWith(`${base}.bak`)) : []);

test('T21 · bajo harness.js (TYCON_HARNESS_SNAPSHOT_DIR puesta) el aplicador no deja settings.json.bak.* ni pre-commit.bak-*', () => {
  const r = runApplier('t21-harness', { TYCON_HARNESS_SNAPSHOT_DIR: path.join(BASE, 'snapshot-lab') });
  assert.strictEqual(r.rc, 0, `el aplicador salió ${r.rc}: ${r.all.slice(-2000)}`);
  assert.notStrictEqual(fs.readFileSync(r.settings, 'utf8'), '{"hooks":{}}\n', 'el settings.json tenía que cambiar (si no, la prueba no prueba nada)');
  assert.deepStrictEqual(listBak(path.dirname(r.settings), 'settings.json'), [], 'quedó un settings.json.bak.* bajo harness.js');
  assert.deepStrictEqual(listBak(r.gitHooks, 'pre-commit'), [], 'quedó un pre-commit.bak-* bajo harness.js');
  assert.deepStrictEqual(listBak(r.gitHooks, 'post-commit'), [], 'quedó un post-commit.bak-* bajo harness.js');
  assert.ok(/git-pre-commit-global\.sh/.test(fs.readFileSync(path.join(r.gitHooks, 'pre-commit'), 'utf8')), 'el pre-commit se actualizó igual');
});

// el pre-push global —el freno antes de publicar— lo deja el mismo aplicador
test('T55 · el aplicador deja el pre-push global del arnés, y el que la persona ya tenía pasa a pre-push.local', () => {
  const own = '#!/bin/sh\n# el pre-push propio de la persona\nexit 0\n';
  const seed = path.join(BASE, 't55-seed-pre-push');
  write(seed, own);
  const r = runApplier('t55-pre-push', { TYCON_HARNESS_SNAPSHOT_DIR: path.join(BASE, 'snapshot-lab-t55'), TYCON_TEST_SEED_PRE_PUSH: seed });
  assert.strictEqual(r.rc, 0, `el aplicador salió ${r.rc}: ${r.all.slice(-2000)}`);
  const placed = fs.readFileSync(path.join(r.gitHooks, 'pre-push'), 'utf8');
  assert.strictEqual(placed, fs.readFileSync(path.join(RAIZ, 'scripts', 'hooks', 'git-pre-push-global.sh'), 'utf8'), 'el pre-push global es el del arnés, byte a byte');
  // Windows no tiene el bit de ejecución: ahí git corre el gancho igual, y el modo no dice nada.
  const conBitDeEjecucion = process.platform !== 'win32';
  if (conBitDeEjecucion) assert.ok((fs.statSync(path.join(r.gitHooks, 'pre-push')).mode & 0o111) !== 0, 'el pre-push global quedó ejecutable');
  assert.strictEqual(fs.readFileSync(path.join(r.gitHooks, 'pre-push.local'), 'utf8'), own, 'el propio sigue, como pre-push.local');
  if (conBitDeEjecucion) assert.ok((fs.statSync(path.join(r.gitHooks, 'pre-push.local')).mode & 0o111) !== 0, 'y sigue ejecutable');
  assert.match(r.all, /tu pre-push global anterior sigue corriendo desde/);
  assert.deepStrictEqual(listBak(r.gitHooks, 'pre-push'), [], 'no queda un pre-push.bak-*: el propio no se perdió, pasó a .local');
});

test('T21 · suelto (sin la variable) el aplicador sigue dejando su settings.json.bak.* y su pre-commit.bak-*, como hoy', () => {
  const r = runApplier('t21-standalone', { TYCON_HARNESS_SNAPSHOT_DIR: undefined });
  assert.strictEqual(r.rc, 0, `el aplicador salió ${r.rc}: ${r.all.slice(-2000)}`);
  assert.strictEqual(listBak(path.dirname(r.settings), 'settings.json').length, 1, 'suelto tenía que dejar su settings.json.bak.*');
  assert.strictEqual(listBak(r.gitHooks, 'pre-commit').length, 1, 'suelto tenía que dejar su pre-commit.bak-*');
});

// Un manifiesto tocado a mano no hace escribir, borrar ni leer fuera de lo que la copia declara: la ruta de cada archivo
// vale si está dentro de la HOME o es uno de la lista fija de hoy (las variables pueden ponerla en otro lado), y su copia
// vive dentro de la carpeta de la copia.
// 🔴 Falla con: rollback o uninstall usando `path` o `copy` del manifiesto sin mirarlos.
test('Manifest_PathsOutsideHome_NotTouched — un manifiesto tocado a mano no escribe, borra ni lee fuera de la HOME', () => {
  const SN = snapshot();
  const RB = require(path.join(RAIZ, 'scripts', 'setup', 'harness', 'rollback.js'));
  const UN = require(path.join(RAIZ, 'scripts', 'setup', 'harness', 'uninstall.js'));
  const home = makeHome('manifest-out');
  const tree = makeTree('manifest-out');
  const afuera = fs.mkdtempSync(path.join(BASE, 'afuera-'));
  const victima = path.join(afuera, 'victima.txt');
  const secreto = path.join(afuera, 'secreto.txt');
  write(victima, 'de la persona\n');
  write(secreto, 'no se lee\n');
  const tycon = path.join(home, '.claude', 'tycon.json');
  write(tycon, '{"antes":true}\n');
  const env = {};
  const { dir } = SN.take({ home, env, tree, reason: 'install', now: new Date('2026-10-02T12:00:00Z') });
  write(tycon, '{"despues":true}\n');
  SN.finish(dir, { home, env });
  const m = manifestOf(dir);
  write(path.join(dir, 'files', '99-malo'), 'pisado\n');
  m.files.push(
    { path: victima, existed: true, sha256: sha('pisado\n'), sha256_after: sha('de la persona\n'), copy: 'files/99-malo' },
    { path: path.join(home, '.claude', 'otro.json'), existed: true, sha256: sha('no se lee\n'), sha256_after: null, copy: path.relative(dir, secreto) },
    { path: path.join(home, '..', path.basename(afuera), 'victima.txt'), existed: true, sha256: sha('pisado\n'), sha256_after: sha('de la persona\n'), copy: 'files/99-malo' },
    // dentro de la HOME por el nombre, pero por un enlace que lleva afuera
    { path: path.join(home, 'enlace', 'victima.txt'), existed: true, sha256: sha('pisado\n'), sha256_after: sha('de la persona\n'), copy: 'files/99-malo' },
  );
  fs.symlinkSync(afuera, path.join(home, 'enlace'));
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(m));
  const copy = SN.list(home).find((c) => c.dir === dir);
  const r = RB.restore({ home, env, tree }, { managed: [], tree }, copy, { filesOnly: true });
  assert.equal(fs.readFileSync(victima, 'utf8'), 'de la persona\n', 'rollback pisó un archivo fuera de la HOME');
  assert.ok(!fs.existsSync(path.join(home, '.claude', 'otro.json')), 'rollback copió un archivo leído fuera de la copia');
  assert.equal(fs.readFileSync(tycon, 'utf8'), '{"antes":true}\n', 'el archivo sano de la copia también tiene que volver');
  assert.ok(r.lines.some((l) => /fuera de la HOME/.test(l)), `rollback no dijo que salteó entradas: ${r.lines.join(' | ')}`);
  const base = UN.baseline(home, env);
  assert.ok(!(victima in base.map), 'uninstall tomó como base una ruta fuera de la HOME');
  assert.ok(!Object.values(base.map).some((v) => v && !v.startsWith(dir + path.sep)), 'uninstall tomó una copia fuera de la carpeta de la copia');
  assert.ok(tycon in base.map, 'el archivo sano de la copia tiene que seguir en la base');
  assert.ok(!(path.join(home, 'enlace', 'victima.txt') in base.map), 'uninstall tomó una ruta que un enlace lleva fuera de la HOME');
  assert.ok(base.skipped.includes(victima) && base.skipped.includes(path.join(home, 'enlace', 'victima.txt')), `uninstall no anotó lo que salteó: ${base.skipped}`);
});

// ─── T8 · cada camino de error de los módulos que toman una copia la cierra como «failed» ─────────────────────────────

const HARNESS_DIR = path.join(RAIZ, 'scripts', 'setup', 'harness');
const hmod = (name) => require(path.join(HARNESS_DIR, `${name}.js`));

/**
 * Los ayudantes `H` que harness.js le pasa a cada módulo, con `finishSnapshot` espía: anota con qué opciones se cerró
 * cada copia. `applier` y `health` dicen cómo sale cada uno.
 */
function spyHelpers({ applier = true, health = true } = {}) {
  const closed = [];
  const H = {
    takeSnapshot: () => ({ dir: path.join(BASE, 'copia-de-juguete'), created: true }),
    finishSnapshot: (ctx, snap, log, opts = {}) => { if (snap) closed.push(Object.assign({}, opts)); },
    runApplier: () => (applier ? { ok: true, report: [], shared: [], out: '' } : { ok: false, reason: 'el aplicador de juguete falló' }),
    runClaudeApplier: () => (applier ? { ok: true, report: [], shared: [], out: '', warnings: [] } : { ok: false, reason: 'el aplicador de juguete falló' }),
    runHealth: () => (health ? { ok: true, failures: [] } : { ok: false, failures: ['la salud de juguete no pasó'] }),
    recordPieces: () => {},
    ensureLink: () => ({ ok: true }),
    ensureImport: () => false,
    settingsPath: (ctx) => path.join(ctx.home, '.claude', 'settings.json'),
    busy: () => ({ code: 3, lines: ['ocupado'] }),
  };
  return { H, closed };
}
const failedClose = (c) => c.outcome === 'failed';

test('T8 FailedPaths_CloseAsFailed_KeepOlderOpen @story-8.224 @ac-1 — tool-change y la vuelta atrás de la versión bajada: con error, «failed»; bien, sin él, y rewroteAll sólo donde corrió el aplicador completo', () => {
  const ST = hmod('state');
  // (a) install --tool claude sobre una máquina con Codex: el aplicador en error, la salud en rojo y el que sale bien
  for (const [label, opts, wantFailed] of [['aplicador en error', { applier: false }, true], ['salud en rojo', { health: false }, true], ['sale bien', {}, false]]) {
    const home = makeHome(`t8-tool-${wantFailed ? 'f' : 'ok'}`); const tree = makeTree(`t8-tool-${label.length}`, []);
    const st = ST.defaults({ tree, sources: [], mode: 'managed' });
    st.tools = ['codex'];
    ST.write(home, st);
    const { H, closed } = spyHelpers(opts);
    const ctx = { home, env: {}, platform: process.platform, opts: { tool: 'claude', yes: true } };
    const r = hmod('tool-change').add(ctx, ST.read(home).state, H);
    assert.strictEqual(closed.length, 1, `${label}: la copia no se cerró una vez (${JSON.stringify(closed)}; ${r.lines.join(' · ')})`);
    assert.strictEqual(failedClose(closed[0]), wantFailed, `${label}: cerró con ${JSON.stringify(closed[0])} (salió ${r.code}: ${r.lines.join(' · ')})`);
    assert.notStrictEqual(closed[0].rewroteAll, true, `${label}: install --tool no corre el aplicador completo y pidió cerrar las viejas`);
  }
  // (b) la vuelta atrás de una versión bajada: con el aplicador en error o la salud en rojo devuelve ok, pero falló
  for (const [label, opts, wantFailed] of [['aplicador en error', { applier: false }, true], ['salud en rojo', { health: false }, true], ['sale bien', {}, false]]) {
    const home = makeHome(`t8-rel-${wantFailed ? 'f' : 'ok'}`); const tree = makeTree(`t8-rel-${label.length}`, []);
    const own = hmod('tycon-home').ownPathsOf({ home, env: {} });
    fs.mkdirSync(own.harness, { recursive: true }); fs.mkdirSync(own.previous, { recursive: true });
    const st = ST.defaults({ tree, sources: [{ kind: 'release', name: 'harness', version: '2.0.0', commit: 'a'.repeat(40) }], mode: 'managed' });
    st.version = { number: '2.0.0' };
    const { H, closed } = spyHelpers(opts);
    const r = hmod('release').rollback({ home, env: {}, platform: process.platform, opts: {} }, st, H, { log: () => {} });
    assert.strictEqual(closed.length, 1, `${label}: la copia de la vuelta atrás no se cerró una vez (${JSON.stringify(closed)}; ${(r.lines || []).join(' · ')})`);
    assert.strictEqual(failedClose(closed[0]), wantFailed, `${label}: cerró con ${JSON.stringify(closed[0])}`);
    assert.strictEqual(closed[0].rewroteAll === true, !wantFailed, `${label}: rewroteAll ${closed[0].rewroteAll} (corrió el aplicador completo: sólo bien lo pide)`);
    if (!wantFailed) assert.strictEqual(closed[0].closedBy, 'rollback', `la vuelta atrás que terminó no cerró con «rollback»: ${JSON.stringify(closed[0])}`);
  }
});

// ─── T15 · una copia que no se pudo cerrar lo dice: nunca queda abierta en silencio ─────────────────────────────────

test('T15 Close_CannotClose_SaysSo @story-8.224 @ac-1 — close con el manifiesto ilegible y closeOlder con una vieja que no se deja escribir: lo dicen por el log y no tiran', (t) => {
  const S = snapshot();
  const home = makeHome('t15'); const tree = makeTree('t15', []);
  const settings = path.join(home, '.claude', 'settings.json');
  const now = clock();
  // (a) close sobre una copia con el manifiesto roto
  write(settings, '{"v":0}\n');
  const broken = S.take({ home, env: {}, tree, reason: 'update', now: now() });
  fs.writeFileSync(path.join(broken.dir, 'manifest.json'), '{roto');
  const said = [];
  assert.strictEqual(S.close(broken.dir, { closedBy: 'failed', log: (l) => said.push(l) }), null);
  assert.ok(said.some((l) => l.includes(nameOf(broken.dir)) && /no pude/.test(l)), `close no dijo que no pudo cerrar ${nameOf(broken.dir)}: ${JSON.stringify(said)}`);
  // (b) closeOlder: la vieja abierta está en una carpeta que no se deja escribir
  if (!NA.frenan()) { t.diagnostic(`(b) NO MEDIDO — ${NA.SIN_FRENO}`); return; }
  write(settings, '{"v":1}\n');
  const old = S.take({ home, env: {}, tree, reason: 'update', now: now() });
  write(settings, '{"v":2}\n');
  const later = S.take({ home, env: {}, tree, reason: 'startup', force: true, now: now() });
  NA.sinEscritura(old.dir);
  const said2 = [];
  try {
    assert.doesNotThrow(() => S.finish(later.dir, { home, env: {}, closedBy: 'startup', older: true, log: (l) => said2.push(l) }));
  } finally { NA.devolver(old.dir, 0o755); }
  assert.strictEqual(manifestOf(old.dir).open, true, 'la vieja se cerró aunque su carpeta no se dejaba escribir');
  assert.ok(said2.some((l) => l.includes(nameOf(old.dir)) && /sigue abierta/.test(l)), `closeOlder no dijo que ${nameOf(old.dir)} sigue abierta: ${JSON.stringify(said2)}`);
});

test('T9 CloseOlder_CopiaFueraDeLaLista_Avisa @story-8.283 @ac-17 @ac-18 — una copia que no está en la lista de esa casa: lo dice por el log y no cierra ninguna; dentro, como siempre', () => {
  const S = snapshot();
  const home = makeHome('t9-8283'); const otra = makeHome('t9-8283-otra'); const tree = makeTree('t9-8283', []);
  const settings = path.join(home, '.claude', 'settings.json');
  const now = clock();
  write(settings, '{"v":1}\n');
  const vieja = S.take({ home, env: {}, tree, reason: 'update', now: now() });
  write(path.join(otra, '.claude', 'settings.json'), '{"v":1}\n');
  const ajena = S.take({ home: otra, env: {}, tree, reason: 'update', now: now() });
  // (a) la copia es de otra casa: el renglón la nombra y dice que no cerró las más viejas; la vieja sigue abierta
  const said = [];
  assert.doesNotThrow(() => S.finish(ajena.dir, { home, env: {}, older: true, log: (l) => said.push(l) }));
  assert.ok(said.some((l) => l.includes(nameOf(ajena.dir)) && /no está en la lista/.test(l) && /no cerré ninguna más vieja/.test(l)), `closeOlder no avisó: ${JSON.stringify(said)}`);
  assert.strictEqual(manifestOf(vieja.dir).open, true);
  // (b) sin log, sale igual y sin error
  const ajena2 = S.take({ home: otra, env: {}, tree, reason: 'update', force: true, now: now() });
  assert.doesNotThrow(() => S.finish(ajena2.dir, { home, env: {}, older: true }));
  // (c) en la lista: cierra la vieja abierta y no dice nada de lista
  write(settings, '{"v":2}\n');
  const nueva = S.take({ home, env: {}, tree, reason: 'startup', force: true, now: now() });
  const said3 = [];
  S.finish(nueva.dir, { home, env: {}, older: true, log: (l) => said3.push(l) });
  assert.strictEqual(manifestOf(vieja.dir).open, false);
  assert.ok(!said3.some((l) => /no está en la lista/.test(l)), JSON.stringify(said3));
});

// ─── El doctor vuelve a mirar la copia antes de mostrar el aviso de un cambio a medias ─────────────────────────────

const HARNESS_JS = path.join(RAIZ, 'scripts', 'setup', 'harness.js');
const CUT = (name) => `a medias: un cambio del arnés se cortó (copia ${name}, update, —): harness.js rollback --to ${name} vuelve a como estaba`;
/**
 * Una casa de juguete con el estado escrito y el aviso guardado, y una copia `update` tomada (abierta). `release`: la
 * instalación de versión bajada, que el doctor mira por otro camino.
 */
function doctorLab(name, { release = false } = {}) {
  const S = snapshot(); const ST = hmod('state');
  const home = makeHome(name); const tree = makeTree(name, []);
  write(path.join(home, '.claude', 'settings.json'), '{"v":0}\n');
  const copy = S.take({ home, env: {}, tree, reason: 'update', now: new Date('2026-11-15T10:00:00Z') });
  const sources = release ? [{ kind: 'release', version: '1.0.0', path: tree }] : [];
  const setNotice = (notice) => { const st = ST.defaults({ tree, sources, mode: 'managed' }); st.notice = notice; ST.write(home, st); };
  return { S, ST, home, copy, cut: CUT(nameOf(copy.dir)), setNotice };
}
/** Los renglones «aviso pendiente» de `harness.js doctor --json`, y el estado: el doctor no lo escribe. */
function pendingLines(L) {
  const stateFile = L.ST.paths(L.home).file;
  const before = fs.readFileSync(stateFile, 'utf8');
  const env = { ...process.env, HOME: L.home, USERPROFILE: L.home, TYCON_PROFILE: '0' };
  delete env.TYCON_HOME;
  const r = spawnSync(process.execPath, [HARNESS_JS, 'doctor', '--json'], { encoding: 'utf8', timeout: 60000, env });
  assert.ok(r.stdout, r.stderr);
  assert.strictEqual(fs.readFileSync(stateFile, 'utf8'), before, 'el doctor no escribe el estado');
  return JSON.parse(r.stdout).warn.filter((w) => w.startsWith('aviso pendiente: '));
}
/** Todos los avisos de `harness.js doctor --json`. */
function doctorWarns(L) {
  const env = { ...process.env, HOME: L.home, USERPROFILE: L.home, TYCON_PROFILE: '0' };
  delete env.TYCON_HOME;
  const r = spawnSync(process.execPath, [HARNESS_JS, 'doctor', '--json'], { encoding: 'utf8', timeout: 60000, env });
  assert.ok(r.stdout, r.stderr);
  return JSON.parse(r.stdout).warn;
}

test('List_ProblemsSaysWhatItCouldNotRead @story-8.281 @ac-21 — la lectura de las copias distingue «no pude leer» de «no hay»', () => {
  const S = snapshot();
  const home = makeHome('list-problems'); const tree = makeTree('list-problems', []);
  // sin la carpeta de copias: «no hay», sin problema
  let problems = [];
  assert.deepStrictEqual(S.list(home, { problems }), []);
  assert.deepStrictEqual(problems, []);
  write(path.join(home, '.claude', 'settings.json'), '{"v":0}\n');
  const good = S.take({ home, env: {}, tree, reason: 'update', now: new Date('2026-11-15T10:00:00Z') });
  const bad = S.take({ home, env: {}, tree, reason: 'update', force: true, now: new Date('2026-11-15T10:01:00Z') });
  assert.notStrictEqual(bad.dir, good.dir, 'dos copias distintas');
  fs.writeFileSync(path.join(bad.dir, 'manifest.json'), '{ roto');
  // un manifiesto roto: sin `problems`, como hoy (se saltea); con `problems`, se nombra
  assert.deepStrictEqual(S.list(home).map((c) => c.name), [nameOf(good.dir)]);
  problems = [];
  assert.deepStrictEqual(S.list(home, { problems }).map((c) => c.name), [nameOf(good.dir)]);
  assert.strictEqual(problems.length, 1, JSON.stringify(problems));
  assert.match(problems[0], new RegExp(`copia ${nameOf(bad.dir)}: no pude leer su manifiesto`));
  for (const shape of ['[]', 'null']) {
    fs.writeFileSync(path.join(bad.dir, 'manifest.json'), shape);
    problems = [];
    S.list(home, { problems });
    assert.strictEqual(problems.length, 1, `${shape}: ${JSON.stringify(problems)}`);
  }
  // la carpeta de copias que no se puede leer: un archivo en su lugar (en todo sistema)
  const root = backupsDir(home);
  fs.renameSync(root, `${root}.aparte`);
  fs.writeFileSync(root, 'no es una carpeta');
  problems = [];
  assert.deepStrictEqual(S.list(home, { problems }), []);
  assert.match(problems.join(' · '), /no pude leer la carpeta de copias \(ENOTDIR\)/);
  fs.rmSync(root); fs.renameSync(`${root}.aparte`, root);
});

test('Doctor_CopiaCerrada_NoAvisaAMedias (T10) @story-8.281 @ac-18 — con la copia cerrada, el tramo «a medias» no sale; los otros tramos sí', () => {
  for (const release of [false, true]) {
    const L = doctorLab(`t10-${release ? 'release' : 'clon'}`, { release });
    L.S.close(L.copy.dir, { closedBy: 'startup' });
    L.setNotice(L.cut);
    assert.deepStrictEqual(pendingLines(L), [], `${release ? 'versión bajada' : 'clon'}: sólo el tramo de la copia cerrada`);
    L.setNotice(`algo que dijo la red · ${L.cut}`);
    assert.deepStrictEqual(pendingLines(L), ['aviso pendiente: algo que dijo la red'], `${release ? 'versión bajada' : 'clon'}: compuesto`);
    // sin el tramo, el aviso sale tal cual, sin mirar las copias
    L.setNotice('algo que dijo la red');
    assert.deepStrictEqual(pendingLines(L), ['aviso pendiente: algo que dijo la red']);
  }
});

test('Doctor_CopiaAMedias_AvisaComoHoy_EIlegibleLoDice (T11) @story-8.281 @ac-19 @ac-21 — abierta: como hoy; sin poder mirarla: el aviso y «no pude confirmarlo»', () => {
  for (const release of [false, true]) {
    const label = release ? 'versión bajada' : 'clon';
    const L = doctorLab(`t11-${release ? 'release' : 'clon'}`, { release });
    L.setNotice(`algo · ${L.cut}`);
    // la copia sigue abierta: el aviso como hoy
    assert.deepStrictEqual(pendingLines(L), [`aviso pendiente: algo · ${L.cut}`], label);
    // cerrada pero con otra copia de manifiesto roto: no se quita nada que pueda seguir vigente
    L.S.close(L.copy.dir, { closedBy: 'startup' });
    write(path.join(L.home, '.claude', 'settings.json'), '{"v":1}\n');
    const other = L.S.take({ home: L.home, env: {}, tree: makeTree(`t11-other-${release}`, []), reason: 'update', force: true, now: new Date('2026-11-15T10:05:00Z') });
    fs.writeFileSync(path.join(other.dir, 'manifest.json'), '{ roto');
    let lines = pendingLines(L);
    assert.strictEqual(lines.length, 1, `${label}: ${JSON.stringify(lines)}`);
    assert.ok(lines[0].startsWith(`aviso pendiente: algo · ${L.cut}`), lines[0]);
    assert.match(lines[0], /no pude confirmar si la copia sigue abierta: copia .*: no pude leer su manifiesto/);
    // la cuenta de copias del doctor (la muestra el clon) también dice lo que no pudo leer
    const warns = release ? [] : doctorWarns(L);
    if (!release) assert.ok(warns.some((w) => /^copias de seguridad: no pude leer todo \(copia .*: no pude leer su manifiesto/.test(w)), `${label}: ${JSON.stringify(warns)}`);
    // una copia abierta con un manifiesto que no se puede interpretar: no se corta, dice que no pudo confirmar
    fs.writeFileSync(path.join(other.dir, 'manifest.json'), JSON.stringify({ open: true, reason: 'update', files: 'no es una lista' }));
    lines = pendingLines(L);
    assert.strictEqual(lines.length, 1, `${label}: ${JSON.stringify(lines)}`);
    assert.match(lines[0], /^aviso pendiente: algo · a medias: .*\(no pude confirmar si la copia sigue abierta: /, label);
    fs.rmSync(other.dir, { recursive: true });
    // la carpeta de copias ilegible: un archivo en su lugar (en todo sistema) y sin permiso de lectura (donde los permisos frenan)
    const root = backupsDir(L.home);
    fs.renameSync(root, `${root}.aparte`);
    fs.writeFileSync(root, 'no es una carpeta');
    lines = pendingLines(L);
    assert.match(lines.join('\n'), /no pude confirmar si la copia sigue abierta: no pude leer la carpeta de copias \(ENOTDIR\)/, label);
    if (!release) assert.ok(doctorWarns(L).some((w) => /^copias de seguridad: no pude leer todo \(no pude leer la carpeta de copias \(ENOTDIR\)\)/.test(w)), `${label}: la cuenta de copias lo dice`);
    fs.rmSync(root); fs.renameSync(`${root}.aparte`, root);
    // y una carpeta que sigue siéndolo, sin permiso de lectura: depende de los permisos
    if (NA.frenan()) {
      NA.sinLecturaPorPermiso(root);
      try { lines = pendingLines(L); } finally { NA.devolver(root, 0o755); }
      assert.match(lines.join('\n'), /no pude confirmar si la copia sigue abierta: no pude leer la carpeta de copias \((EACCES|EPERM)\)/, label);
    }
    // sin la carpeta de copias: no hay copias, el tramo se quita sin aviso
    fs.rmSync(root, { recursive: true });
    assert.deepStrictEqual(pendingLines(L), ['aviso pendiente: algo'], label);
  }
});

test('CutNotice_CopiaIlegible_AvisaQueNoPudoMirar @def-8.281 — el arranque no calla una copia con el manifiesto ilegible ni la carpeta de copias ilegible', () => {
  const S = snapshot();
  const home = makeHome('cut-unreadable'); const tree = makeTree('cut-unreadable', []);
  // sin copias: nada
  assert.strictEqual(S.cutNoticeOf(home), null);
  write(path.join(home, '.claude', 'settings.json'), '{"v":0}\n');
  const copy = S.take({ home, env: {}, tree, reason: 'update', now: new Date('2026-11-20T10:00:00Z') });
  // abierta y legible: el aviso de siempre
  assert.strictEqual(S.cutNoticeOf(home), S.openCopyNotice(S.list(home)));
  assert.ok(S.cutNoticeOf(home).startsWith(S.CUT_NOTICE_PREFIX));
  // abierta con el manifiesto roto: no ve la copia, pero dice que no pudo mirar (con el encabezado que el doctor revisa)
  fs.writeFileSync(path.join(copy.dir, 'manifest.json'), '{ roto');
  const n = S.cutNoticeOf(home, { cmd: 'harness.js' });
  assert.ok(n && n.startsWith(S.CUT_NOTICE_PREFIX), n);
  assert.match(n, /no pude mirar si un cambio del arnés se cortó \(copia .*: no pude leer su manifiesto .*\): si una copia quedó abierta, no la veo; harness\.js rollback --list/);
  // la carpeta de copias ilegible: un archivo en su lugar (en todo sistema)
  const root = backupsDir(home);
  fs.renameSync(root, `${root}.aparte`);
  fs.writeFileSync(root, 'no es una carpeta');
  assert.match(S.cutNoticeOf(home), /no pude mirar si un cambio del arnés se cortó \(no pude leer la carpeta de copias \(ENOTDIR\)\)/);
  fs.rmSync(root); fs.renameSync(`${root}.aparte`, root);
  // cerrada y legible: nada
  fs.writeFileSync(path.join(copy.dir, 'manifest.json'), JSON.stringify({ reason: 'update', files: [] }));
  S.close(copy.dir, { closedBy: 'prueba' });
  assert.strictEqual(S.cutNoticeOf(home), null);
});

test('Uninstall_CopiasIlegibles_NoSonSinCopia @def-8.281 — la desinstalación y el cambio de herramienta dicen que no pudieron leer las copias', () => {
  const U = require(path.join(RAIZ, 'scripts', 'setup', 'harness', 'uninstall.js'));
  const TC = require(path.join(RAIZ, 'scripts', 'setup', 'harness', 'tool-change.js'));
  const home = makeHome('uninstall-unreadable');
  // sin la carpeta de copias: «no hay», sin problema
  assert.deepStrictEqual(U.baseline(home, {}).problems, []);
  assert.strictEqual(U.baselineProblemLine(U.baseline(home, {}).problems), null);
  // la carpeta de copias ilegible: un archivo en su lugar
  fs.mkdirSync(path.dirname(backupsDir(home)), { recursive: true });
  fs.writeFileSync(backupsDir(home), 'no es una carpeta');
  const base = U.baseline(home, {});
  assert.strictEqual(base.dir, null);
  assert.match(base.problems.join(' · '), /no pude leer la carpeta de copias \(ENOTDIR\)/);
  const linea = U.baselineProblemLine(base.problems);
  assert.match(linea, /^no pude leer todas las copias del arnés \(no pude leer la carpeta de copias \(ENOTDIR\)\): sin la de la instalación no sé cómo estaba cada archivo antes/);
  // el plan de la desinstalación la pone en «revisalo»
  const plan = U.plan({ home, env: {}, platform: process.platform }, { managed: [] });
  assert.ok(plan.review.includes(linea), JSON.stringify(plan.review));
  // el cambio de herramienta: la misma lectura, sin repetir el motivo
  const tc = TC.baselineFor(home, [], U, null);
  assert.deepStrictEqual(tc.problems, base.problems);
});

// ─── T-646 · los bajos de T-636 ─────────────────────────────────────────────────────────────────────────────────────

test('T20 · F10b · un comando de subcarpeta vuelve de punta a punta con la vuelta atrás — @fix-T-646', () => {
  // 🔴 mutación: dejar los comandos de subcarpeta fuera de lo que restaura la vuelta atrás
  const SN = snapshot();
  const RB = require(path.join(RAIZ, 'scripts', 'setup', 'harness', 'rollback.js'));
  const home = makeHome('f10b'); const tree = makeTree('f10b', ['tycon-instincts.md']);
  const sub = path.join(home, '.claude', 'commands', 'team', 'mine.md');
  write(sub, 'ANTES DE LA MUDANZA\n');
  const env = {};
  const { dir } = SN.take({ home, env, tree, reason: 'relocate', now: new Date('2026-10-02T12:00:00Z') });
  write(sub, 'REESCRITO POR LA MUDANZA\n');
  SN.finish(dir, { home, env });
  const copy = SN.list(home).find((c) => c.dir === dir);
  RB.restore({ home, env, tree }, { managed: [], tree }, copy, { filesOnly: true });
  assert.strictEqual(fs.readFileSync(sub, 'utf8'), 'ANTES DE LA MUDANZA\n', 'la vuelta atrás no devolvió el comando de la subcarpeta');
});

test('T20 · F11 · un comando de la raíz que es un enlace a sí mismo no deja a la máquina sin copia — @fix-T-646', (t) => {
  // 🔴 mutación: leer el enlace que vuelve sobre sí mismo (ELOOP): la copia entera tira y no se toma, o la vuelta
  // atrás falla con el enlace todavía ahí
  if (process.platform === 'win32') { t.skip('NO MEDIDO en Windows: crear un enlace a un archivo pide permisos de administrador'); return; }
  const SN = snapshot();
  const home = makeHome('f11'); const tree = makeTree('f11', ['tycon-instincts.md']);
  const commands = path.join(home, '.claude', 'commands');
  write(path.join(commands, 'mine.md'), 'PROPIO\n');
  fs.symlinkSync('loop.md', path.join(commands, 'loop.md'));
  // también con el nombre de un comando del arnés, que entra por la lista del árbol
  fs.symlinkSync('tycon-instincts.md', path.join(commands, 'tycon-instincts.md'));
  const r = SN.take({ home, env: {}, tree, reason: 'update', now: new Date('2026-10-02T10:00:00Z') });
  const m = manifestOf(r.dir);
  assert.ok(m.files.some((f) => f.path === path.join(commands, 'mine.md') && f.existed), 'el comando sano tiene que copiarse');
  for (const n of ['loop.md', 'tycon-instincts.md']) {
    // queda en la lista como «no existía»: la vuelta atrás saca lo que se escriba después en su lugar
    const f = m.files.find((x) => x.path === path.join(commands, n));
    assert.ok(f && f.existed === false && !f.copy, `el enlace sin fin ${n} tiene que quedar como «no existía»: ${JSON.stringify(f)}`);
    assert.ok((m.notes || []).some((x) => x.includes(n) && /no lleva a un archivo/.test(x)), `la copia no anotó ${n}: ${JSON.stringify(m.notes)}`);
  }
  // la vuelta atrás con el enlace todavía ahí termina sin problemas y lo deja como estaba
  SN.finish(r.dir, { home, env: {} });
  const RB = require(path.join(RAIZ, 'scripts', 'setup', 'harness', 'rollback.js'));
  const copia = SN.list(home).find((c) => c.dir === r.dir);
  const vuelta = RB.restore({ home, env: {}, tree }, { managed: [], tree }, copia, { filesOnly: true });
  assert.notStrictEqual(vuelta.ok, false, `la vuelta atrás con el enlace sin fin no terminó bien: ${JSON.stringify(vuelta.lines)}`);
  assert.ok(!(vuelta.lines || []).some((l) => /loop\.md/.test(l)), `la vuelta atrás se quejó del enlace: ${JSON.stringify(vuelta.lines)}`);
  assert.ok(fs.lstatSync(path.join(commands, 'loop.md')).isSymbolicLink(), 'la vuelta atrás tocó el enlace del dev');
});
