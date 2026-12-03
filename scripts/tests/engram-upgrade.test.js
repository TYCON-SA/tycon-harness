'use strict';

/**
 * engram-upgrade.test.js — red de caja negra de `scripts/setup/engram-upgrade.js`, el guion que cambia engram de versión
 * en una máquina sin perder memoria.
 *
 * Lo que fija, porque es la regla del equipo (no se pierde memoria en ninguna máquina):
 *   · antes de instalar hay un respaldo comprobado (la base con sus mismos números y su integridad, y el ejecutable);
 *   · si la memoria contada después es menor, sale 3 y dice cómo volver;
 *   · lo que no se puede comprobar no se instala (una huella que no coincide, sin sqlite3, un proceso de engram andando);
 *   · Homebrew que pide `brew trust` no se fuerza, y el de Homebrew se saca recién con el nuevo en su lugar;
 *   · la vuelta atrás deja el ejecutable y la base del respaldo, y lo reemplazado queda aparte, sin borrar.
 *
 * Todo corre en un laboratorio: HOME propia, una base SQLite de juguete, un `engram` falso que dice su versión, un `ps`
 * falso y un servidor de descargas local con su `checksums.txt`. No se toca la base ni el engram de la máquina, ni la red.
 * Sin sqlite3 o sin tar, o en Windows (los dobles son guiones de sh): se saltea, y lo dice.
 * Correr: node --test scripts/tests/engram-upgrade.test.js   (~15 s)
 */

const test = require('node:test');
const { afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync, spawn, execFileSync } = require('child_process');

const TCG = path.resolve(__dirname, '..', '..');
const GUION = path.join(TCG, 'scripts', 'setup', 'engram-upgrade.js');
const tiene = (c) => spawnSync(c, ['--version'], { stdio: 'ignore' }).status === 0;
const SKIP = { skip: process.platform === 'win32' ? 'los dobles son guiones de sh' : (!tiene('sqlite3') ? 'sin sqlite3 en esta máquina' : (!tiene('tar') ? 'sin tar' : false)) };
const NUEVA = '9.9.9';
const VIEJA = '1.20.0';
const { assetName } = require(GUION);

// ── el laboratorio ──────────────────────────────────────────────────────────────────────────────
function engramFalso(version) {
  return `#!/bin/sh
case "$1" in
  version) echo "engram ${version}"; echo "Update available: ${version} -> 3.7.2" >&2 ;;
  stats) if [ -n "$FAKE_STATS_FAIL" ]; then echo "migration failed: database locked" >&2; exit 1; fi
    if [ -n "$FAKE_SWAP" ]; then sqlite3 "$HOME/.engram/engram.db" "UPDATE observations SET deleted_at='x' WHERE sync_id='obs-b'; INSERT INTO observations (sync_id, project) VALUES ('obs-nueva','beta');"; fi
    if [ -n "$FAKE_BREAK_SCHEMA" ]; then sqlite3 "$HOME/.engram/engram.db" "ALTER TABLE observations RENAME TO observations_v2;"; fi
    if [ -n "$FAKE_LOSE" ]; then sqlite3 "$HOME/.engram/engram.db" "DELETE FROM observations WHERE rowid=(SELECT max(rowid) FROM observations WHERE deleted_at IS NULL);"; fi; echo "Observations: x" ;;
  doctor) echo "doctor: sin problemas" ;;
esac
exit 0
`;
}
function escribirEjecutable(p, txt) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, txt); fs.chmodSync(p, 0o755); }

// lo que abre cada caso se cierra al terminar el caso, aunque un assert falle antes de su s.close() o su limpiar()
const abiertos = new Set();
afterEach(() => { for (const cerrar of abiertos) cerrar(); abiertos.clear(); });

function lab({ procesos = '', casa = 'home', wal = false } = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'engup-'));
  abiertos.add(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const L = { raiz, home: path.join(raiz, casa), bin: path.join(raiz, 'bin'), repos: path.join(raiz, 'repos'), pub: path.join(raiz, 'publicado') };
  L.db = path.join(L.home, '.engram', 'engram.db');
  L.respaldos = path.join(L.home, '.claude', '.tycon-pipeline', 'engram-backups');
  fs.mkdirSync(path.dirname(L.db), { recursive: true });
  execFileSync('sqlite3', [L.db], { input: [
    'CREATE TABLE sessions (id TEXT, project TEXT, directory TEXT);',
    "INSERT INTO sessions VALUES ('s1','alfa','/x'),('s2','beta','/y');",
    'CREATE TABLE observations (id INTEGER PRIMARY KEY, sync_id TEXT, project TEXT, deleted_at TEXT);',
    "INSERT INTO observations (sync_id, project, deleted_at) VALUES ('obs-a','alfa',NULL),('obs-b','beta',NULL),('obs-c','beta',NULL),('obs-borrada','beta','2026-01-01');",
    'CREATE TABLE user_prompts (id INTEGER PRIMARY KEY, content TEXT);',
    "INSERT INTO user_prompts (content) VALUES ('uno');",
  ].concat(wal ? ['PRAGMA journal_mode=WAL;'] : []).join('\n') });
  escribirEjecutable(path.join(L.bin, 'engram'), engramFalso(VIEJA));
  escribirEjecutable(path.join(L.bin, 'ps'), `#!/bin/sh\nprintf "${procesos}"\n`);
  // un repo con memoria: el paquete trae obs-a, así que obs-a está a salvo y las dos de beta viven sólo acá
  const r = path.join(L.repos, 'repo-alfa');
  fs.mkdirSync(path.join(r, '.engram', 'chunks'), { recursive: true });
  fs.mkdirSync(path.join(r, '.git'));
  fs.writeFileSync(path.join(r, '.engram', 'config.json'), JSON.stringify({ project_name: 'alfa' }));
  fs.writeFileSync(path.join(r, '.engram', 'manifest.json'), JSON.stringify({ version: 1, chunks: [] }));
  fs.writeFileSync(path.join(r, '.engram', 'chunks', 'c1.jsonl.gz'), require('zlib').gzipSync(JSON.stringify({ observations: [{ sync_id: 'obs-a' }] }) + '\n'));
  return L;
}

/** El archivo publicado de la versión nueva y su checksums.txt (con `huellaMala`, una huella que no coincide). */
function publicar(L, { huellaMala = false } = {}) {
  const d = path.join(L.pub, `v${NUEVA}`);
  const armar = path.join(L.raiz, 'armar');
  escribirEjecutable(path.join(armar, 'engram'), engramFalso(NUEVA));
  fs.mkdirSync(d, { recursive: true });
  const nombre = assetName(NUEVA);
  execFileSync('tar', ['-czf', path.join(d, nombre), '-C', armar, 'engram']);
  const h = huellaMala ? '0'.repeat(64) : crypto.createHash('sha256').update(fs.readFileSync(path.join(d, nombre))).digest('hex');
  fs.writeFileSync(path.join(d, 'checksums.txt'), `${h}  ${nombre}\n${'1'.repeat(64)}  otro.tar.gz\n`);
}

/** Servidor de descargas en OTRO proceso (spawnSync bloquea el de la prueba). */
function servidor(L) {
  const js = path.join(L.raiz, 'srv.js');
  const puerto = path.join(L.raiz, 'srv.port');
  fs.writeFileSync(js, `
const http=require('http'),fs=require('fs'),path=require('path');
const raiz=${JSON.stringify(L.pub)};
http.createServer((q,r)=>{const f=path.join(raiz,decodeURIComponent(q.url));
  if(!f.startsWith(raiz)||!fs.existsSync(f)){r.writeHead(404);r.end();return;}
  r.writeHead(200);r.end(fs.readFileSync(f));}).listen(0,'127.0.0.1',function(){fs.writeFileSync(${JSON.stringify(puerto)},String(this.address().port));});
`);
  const proc = spawn(process.execPath, [js], { stdio: 'ignore' });
  abiertos.add(() => { try { proc.kill(); } catch (_e) { /* ya murió */ } });
  // stable-data: el reloj sólo pone un tope a la espera de que el servidor de descargas levante; no se compara ninguna fecha
  const hasta = Date.now() + 5000; let port = null;
  while (Date.now() < hasta && !port) {
    try { port = Number(fs.readFileSync(puerto, 'utf8').trim()) || null; } catch (_e) { execFileSync(process.execPath, ['-e', 'setTimeout(()=>{},50)']); }
  }
  if (!port) { proc.kill(); throw new Error('el servidor de descargas no levantó'); }
  return { url: `http://127.0.0.1:${port}`, close: () => { try { proc.kill(); } catch (_e) { /* ya murió */ } } };
}

function correr(L, args, { url = 'http://127.0.0.1:9', env = {}, path: PATH } = {}) {
  return spawnSync(process.execPath, [GUION, ...args], {
    encoding: 'utf8', timeout: 60000,
    env: { HOME: L.home, PATH: PATH || `${L.bin}:/usr/bin:/bin`, TYCON_REPOS_ROOT: L.repos, TYCON_ENGRAM: '1', TYCON_ENGRAM_RELEASES_URL: url, LANG: 'en_US.UTF-8', ...env },
  });
}
const cuenta = (db) => execFileSync('sqlite3', [db, "SELECT count(*) FROM observations WHERE deleted_at IS NULL;"], { encoding: 'utf8' }).trim();
const version = (bin) => spawnSync(bin, ['version'], { encoding: 'utf8' }).stdout.trim();
const respaldos = (L) => (fs.existsSync(L.respaldos) ? fs.readdirSync(L.respaldos) : []);
const limpiar = (L) => fs.rmSync(L.raiz, { recursive: true, force: true });

// ── los casos ───────────────────────────────────────────────────────────────────────────────────
test('respalda, instala el número exacto del archivo publicado y cuenta lo mismo después', SKIP, () => {
  const L = lab(); publicar(L); const s = servidor(L);
  const r = correr(L, ['--to', NUEVA], { url: s.url }); s.close();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(version(path.join(L.bin, 'engram')), `engram ${NUEVA}`);
  const [dir] = respaldos(L);
  assert.ok(dir, 'tiene que quedar un respaldo');
  const meta = JSON.parse(fs.readFileSync(path.join(L.respaldos, dir, 'backup.json'), 'utf8'));
  assert.deepEqual(meta.conteo_antes, { observaciones: 3, sesiones: 2, proyectos: 2, pedidos: 1 });
  assert.deepEqual(meta.conteo_despues, meta.conteo_antes);
  assert.equal(cuenta(path.join(L.respaldos, dir, 'engram.db')), '3', 'la base respaldada tiene la memoria');
  assert.equal(version(path.join(L.respaldos, dir, 'engram')), `engram ${VIEJA}`, 'el ejecutable viejo queda en el respaldo');
  assert.match(r.stdout, /a salvo en los \.engram\/ de 1 repo\(s\): 1 de 3/);
  assert.match(r.stdout, /sólo en esta máquina: 2/);
  assert.match(r.stdout, /beta: 2/);
  limpiar(L);
});

test('si la memoria contada después es menor, sale 3 y dice cómo volver', SKIP, () => {
  const L = lab(); publicar(L); const s = servidor(L);
  const r = correr(L, ['--to', NUEVA], { url: s.url, env: { FAKE_LOSE: '1' } }); s.close();
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.match(r.stdout, /BAJÓ LA MEMORIA CONTADA \(observaciones: 3 → 2 · 1 memoria\(s\) del respaldo ya no están vivas/);
  assert.match(r.stdout, /--restore/);
  limpiar(L);
});

test('si la versión nueva no puede abrir la base, sale 3 y dice cómo volver', SKIP, () => {
  const L = lab(); publicar(L); const s = servidor(L);
  const r = correr(L, ['--to', NUEVA], { url: s.url, env: { FAKE_STATS_FAIL: '1' } }); s.close();
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.match(r.stdout, /no pudo abrir la base: migration failed/);
  assert.match(r.stdout, /--restore/);
  limpiar(L);
});

test('una huella que no coincide con checksums.txt no se instala, y la base ni se abre', SKIP, () => {
  const L = lab(); publicar(L, { huellaMala: true }); const s = servidor(L);
  const r = correr(L, ['--to', NUEVA], { url: s.url }); s.close();
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /huella .* no coincide/);
  assert.equal(version(path.join(L.bin, 'engram')), `engram ${VIEJA}`, 'el ejecutable sigue siendo el viejo');
  assert.equal(cuenta(L.db), '3');
  limpiar(L);
});

test('sin sqlite3 no respalda, no instala y lo dice', SKIP, () => {
  const L = lab();
  const sinSqlite = path.join(L.raiz, 'bin-sin-sqlite');
  fs.mkdirSync(sinSqlite);
  for (const c of ['engram', 'ps']) fs.symlinkSync(path.join(L.bin, c), path.join(sinSqlite, c));
  const r = correr(L, ['--to', NUEVA], { path: sinSqlite });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /falta sqlite3/);
  assert.deepEqual(respaldos(L), []);
  limpiar(L);
});

test('con un proceso de engram andando no toca nada (sin --stop-server)', SKIP, () => {
  const L = lab({ procesos: '  4242 /opt/algo/bin/engram\\n  77 /usr/bin/otra-cosa\\n' });
  const r = correr(L, ['--to', NUEVA]);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /1 proceso\(s\) de engram andando/);
  assert.deepEqual(respaldos(L), []);
  limpiar(L);
});

test('--status cuenta y dice qué haría, sin escribir nada', SKIP, () => {
  const L = lab();
  const r = correr(L, ['--status', '--to', NUEVA]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /antes: 3 memorias vivas, 2 sesiones, 2 proyectos, 1 pedidos guardados/);
  assert.match(r.stdout, /haría: respaldo/);
  assert.deepEqual(respaldos(L), []);
  assert.equal(version(path.join(L.bin, 'engram')), `engram ${VIEJA}`);
  limpiar(L);
});

test('--restore vuelve el ejecutable y la base del respaldo, y deja aparte lo reemplazado', SKIP, () => {
  const L = lab(); publicar(L); const s = servidor(L);
  assert.equal(correr(L, ['--to', NUEVA], { url: s.url }).status, 0); s.close();
  // lo que escribió la versión nueva después del respaldo
  execFileSync('sqlite3', [L.db, "INSERT INTO observations (sync_id, project) VALUES ('obs-nueva','alfa');"]);
  const [dir] = respaldos(L);
  // con memoria nueva en la base, la vuelta atrás va con la carpeta del respaldo, a conciencia
  const r = correr(L, ['--restore', path.join(L.respaldos, dir)]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(version(path.join(L.bin, 'engram')), `engram ${VIEJA}`);
  assert.equal(cuenta(L.db), '3', 'la base vuelve a la del respaldo');
  const aparte = fs.readdirSync(path.join(L.respaldos, dir)).find((d) => d.startsWith('replaced-'));
  assert.ok(aparte, 'lo reemplazado queda aparte');
  assert.equal(cuenta(path.join(L.respaldos, dir, aparte, 'engram.db')), '4', 'la base migrada no se borra');
  limpiar(L);
});

test('Homebrew que pide brew trust no se fuerza: va el archivo publicado y el de Homebrew se saca después', SKIP, () => {
  const L = lab(); publicar(L); const s = servidor(L);
  // engram de Homebrew: el del PATH es un enlace a la bodega
  const bodega = path.join(L.raiz, 'brew', 'Cellar', 'engram', VIEJA, 'bin', 'engram');
  escribirEjecutable(bodega, engramFalso(VIEJA));
  fs.rmSync(path.join(L.bin, 'engram'));
  fs.symlinkSync(bodega, path.join(L.bin, 'engram'));
  const log = path.join(L.raiz, 'brew.log');
  const nuevo = path.join(L.home, '.local', 'bin', 'engram');
  escribirEjecutable(path.join(L.bin, 'brew'), `#!/bin/sh
echo "$* nuevo=$([ -x "${nuevo}" ] && echo si || echo no)" >> "${log}"
case "$1" in
  --prefix) echo "${path.join(L.raiz, 'brew')}" ;;
  update) exit 0 ;;
  info) echo '{"formulae":[{"versions":{"stable":"${NUEVA}"}}]}' ;;
  upgrade) echo "Error: Refusing to load from untrusted tap. Run brew trust" >&2; exit 1 ;;
  uninstall) rm -f "${path.join(L.bin, 'engram')}" "${bodega}" ;;
esac
exit 0
`);
  const r = correr(L, ['--to', NUEVA], { url: s.url, path: `${path.dirname(nuevo)}:${L.bin}:/usr/bin:/bin` }); s.close();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /brew trust/);
  assert.equal(version(nuevo), `engram ${NUEVA}`);
  const llamadas = fs.readFileSync(log, 'utf8');
  assert.match(llamadas, /uninstall gentleman-programming\/tap\/engram nuevo=si/, 'el de Homebrew se saca recién con el nuevo en su lugar');
  assert.doesNotMatch(llamadas, /trust/, 'nunca se autoriza el repositorio');
  limpiar(L);
});

test('con una barra invertida en la ruta, el respaldo cae donde tiene que caer (sqlite3 no la lee como escape)', SKIP, () => {
  const L = lab({ casa: 'ho\\tme' }); publicar(L); const s = servidor(L);
  const r = correr(L, ['--to', NUEVA], { url: s.url }); s.close();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const [dir] = respaldos(L);
  assert.equal(cuenta(path.join(L.respaldos, dir, 'engram.db')), '3');
  limpiar(L);
});

test('si se pierde una memoria y aparece otra (los totales coinciden), igual sale 3 y deja la alarma', SKIP, () => {
  const L = lab(); publicar(L); const s = servidor(L);
  const r = correr(L, ['--to', NUEVA], { url: s.url, env: { FAKE_SWAP: '1' } }); s.close();
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.match(r.stdout, /1 memoria\(s\) del respaldo ya no están vivas \(obs-b\)/);
  const alarma = path.join(L.home, '.claude', '.tycon-pipeline', 'engram-upgrade-alarm.json');
  assert.ok(fs.existsSync(alarma), 'la alarma queda para el próximo arranque');
  const ack = correr(L, ['--acknowledge']);
  assert.equal(ack.status, 0, ack.stdout + ack.stderr);
  assert.ok(!fs.existsSync(alarma), '--acknowledge la saca');
  assert.equal(respaldos(L).length, 1, 'el respaldo queda donde está');
  limpiar(L);
});

test('la vuelta atrás dice cuántas memorias nuevas quedaron en la base apartada, y saca la alarma', SKIP, () => {
  const L = lab(); publicar(L); const s = servidor(L);
  assert.equal(correr(L, ['--to', NUEVA], { url: s.url, env: { FAKE_LOSE: '1' } }).status, 3); s.close();
  execFileSync('sqlite3', [L.db, "INSERT INTO observations (sync_id, project) VALUES ('obs-nueva','alfa');"]);
  const r = correr(L, ['--restore', path.join(L.respaldos, respaldos(L)[0])]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /la base apartada tiene 1 memoria\(s\) que el respaldo no tiene/);
  assert.ok(!fs.existsSync(path.join(L.home, '.claude', '.tycon-pipeline', 'engram-upgrade-alarm.json')));
  limpiar(L);
});

test('Homebrew que no sirve con ~/.local/bin fuera del PATH: no instala ni desinstala nada', SKIP, () => {
  const L = lab(); publicar(L); const s = servidor(L);
  const bodega = path.join(L.raiz, 'brew', 'Cellar', 'engram', VIEJA, 'bin', 'engram');
  escribirEjecutable(bodega, engramFalso(VIEJA));
  fs.rmSync(path.join(L.bin, 'engram'));
  fs.symlinkSync(bodega, path.join(L.bin, 'engram'));
  const log = path.join(L.raiz, 'brew.log');
  escribirEjecutable(path.join(L.bin, 'brew'), `#!/bin/sh
echo "$*" >> "${log}"
case "$1" in
  --prefix) echo "${path.join(L.raiz, 'brew')}" ;;
  upgrade) echo "Error: untrusted tap. Run brew trust" >&2; exit 1 ;;
esac
exit 0
`);
  const r = correr(L, ['--to', NUEVA], { url: s.url }); s.close();
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /tiene que estar en el PATH antes que Homebrew/);
  assert.doesNotMatch(fs.readFileSync(log, 'utf8'), /uninstall/);
  assert.equal(version(path.join(L.bin, 'engram')), `engram ${VIEJA}`);
  assert.ok(!fs.existsSync(path.join(L.home, '.local', 'bin', 'engram')));
  limpiar(L);
});

// ── los hallazgos de la revisión del 2/12 ──────────────────────────────────────────────────────────
test('--restore sin carpeta no vuelve atrás si la base tiene memoria que el respaldo no tiene: pide la carpeta', SKIP, () => {
  const L = lab(); publicar(L); const s = servidor(L);
  assert.equal(correr(L, ['--to', NUEVA], { url: s.url }).status, 0); s.close();
  execFileSync('sqlite3', [L.db, "INSERT INTO observations (sync_id, project) VALUES ('obs-nueva','alfa');"]);
  const r = correr(L, ['--restore']);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /1 memoria\(s\) que el respaldo no tiene/);
  assert.match(r.stderr, new RegExp(`--restore "${path.join(L.respaldos, respaldos(L)[0]).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`));
  assert.equal(cuenta(L.db), '4', 'la base no se tocó');
  assert.equal(version(path.join(L.bin, 'engram')), `engram ${NUEVA}`, 'el ejecutable no se tocó');
  limpiar(L);
});

test('--restore sin carpeta no vuelve a un respaldo de otra actualización (la instalada no es la que dejó)', SKIP, () => {
  const L = lab(); publicar(L); const s = servidor(L);
  assert.equal(correr(L, ['--to', NUEVA], { url: s.url }).status, 0); s.close();
  escribirEjecutable(path.join(L.bin, 'engram'), engramFalso('9.9.10'));
  const r = correr(L, ['--restore']);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /no es de la versión instalada/);
  assert.equal(version(path.join(L.bin, 'engram')), 'engram 9.9.10');
  limpiar(L);
});

test('--restore no pone un respaldo de otra base (ENGRAM_DATA_DIR distinto)', SKIP, () => {
  const L = lab(); publicar(L); const s = servidor(L);
  assert.equal(correr(L, ['--to', NUEVA], { url: s.url }).status, 0); s.close();
  const otra = path.join(L.raiz, 'otra-base');
  fs.mkdirSync(otra);
  const r = correr(L, ['--restore', path.join(L.respaldos, respaldos(L)[0])], { env: { ENGRAM_DATA_DIR: otra } });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /es de otra base/);
  assert.ok(!fs.existsSync(path.join(otra, 'engram.db')), 'la otra carpeta no recibe la base');
  limpiar(L);
});

test('--restore con un respaldo sin base no aparta la base activa', SKIP, () => {
  const L = lab(); publicar(L); const s = servidor(L);
  assert.equal(correr(L, ['--to', NUEVA], { url: s.url }).status, 0); s.close();
  const dir = path.join(L.respaldos, respaldos(L)[0]);
  fs.rmSync(path.join(dir, 'engram.db'));
  const r = correr(L, ['--restore', dir]);
  assert.notEqual(r.status, 0, r.stdout + r.stderr);
  assert.ok(fs.existsSync(L.db), 'la base activa sigue en su lugar');
  assert.equal(cuenta(L.db), '3');
  limpiar(L);
});

test('si después de migrar no se puede contar, deja la alarma y sale 3 (no 1)', SKIP, () => {
  const L = lab(); publicar(L); const s = servidor(L);
  const r = correr(L, ['--to', NUEVA], { url: s.url, env: { FAKE_BREAK_SCHEMA: '1' } }); s.close();
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.match(r.stdout, /no se pudo contar después de migrar/);
  assert.ok(fs.existsSync(path.join(L.home, '.claude', '.tycon-pipeline', 'engram-upgrade-alarm.json')), 'queda la alarma');
  limpiar(L);
});

test('Homebrew que trae otro número no se actualiza: sin ~/.local/bin primero en el PATH, no toca nada', SKIP, () => {
  const L = lab(); publicar(L); const s = servidor(L);
  const bodega = path.join(L.raiz, 'brew', 'Cellar', 'engram', VIEJA, 'bin', 'engram');
  escribirEjecutable(bodega, engramFalso(VIEJA));
  fs.rmSync(path.join(L.bin, 'engram'));
  fs.symlinkSync(bodega, path.join(L.bin, 'engram'));
  const log = path.join(L.raiz, 'brew.log');
  escribirEjecutable(path.join(L.bin, 'brew'), `#!/bin/sh
echo "$*" >> "${log}"
case "$1" in
  --prefix) echo "${path.join(L.raiz, 'brew')}" ;;
  info) echo '{"formulae":[{"versions":{"stable":"9.9.10"}}]}' ;;
  upgrade) printf '%s' '${engramFalso('9.9.10').replace(/'/g, `'"'"'`)}' > "${bodega}" ;;
esac
exit 0
`);
  const r = correr(L, ['--to', NUEVA], { url: s.url }); s.close();
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /Homebrew trae la 9\.9\.10/);
  assert.doesNotMatch(fs.readFileSync(log, 'utf8'), /^upgrade/m, 'no corre brew upgrade');
  assert.equal(version(path.join(L.bin, 'engram')), `engram ${VIEJA}`, 'queda la versión de antes');
  limpiar(L);
});

test('--restore de Homebrew no desinstala el de Homebrew si ~/.local/bin no gana en el PATH, y no dice ✓', SKIP, () => {
  const L = lab(); publicar(L); const s = servidor(L);
  const bodega = path.join(L.raiz, 'brew', 'Cellar', 'engram', VIEJA, 'bin', 'engram');
  escribirEjecutable(bodega, engramFalso(VIEJA));
  fs.rmSync(path.join(L.bin, 'engram'));
  fs.symlinkSync(bodega, path.join(L.bin, 'engram'));
  const log = path.join(L.raiz, 'brew.log');
  const local = path.join(L.home, '.local', 'bin');
  escribirEjecutable(path.join(L.bin, 'brew'), `#!/bin/sh
echo "$*" >> "${log}"
case "$1" in
  --prefix) echo "${path.join(L.raiz, 'brew')}" ;;
  info) echo '{"formulae":[{"versions":{"stable":"${NUEVA}"}}]}' ;;
  upgrade) echo "Error: untrusted tap. Run brew trust" >&2; exit 1 ;;
  uninstall) rm -f "${path.join(L.bin, 'engram')}" ;;
esac
exit 0
`);
  assert.equal(correr(L, ['--to', NUEVA], { url: s.url, path: `${local}:${L.bin}:/usr/bin:/bin` }).status, 0); s.close();
  // Homebrew vuelve a estar, y ahora gana en el PATH
  escribirEjecutable(bodega, engramFalso(NUEVA));
  fs.symlinkSync(bodega, path.join(L.bin, 'engram'));
  fs.writeFileSync(log, '');
  const r = correr(L, ['--restore', path.join(L.respaldos, respaldos(L)[0])], { path: `${L.bin}:${local}:/usr/bin:/bin` });
  assert.notEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout + r.stderr, /No toqué nada/);
  assert.ok(!fs.readdirSync(path.join(L.respaldos, respaldos(L)[0])).some((d) => d.startsWith('replaced-')), 'no apartó nada: la base no cambió');
  assert.doesNotMatch(r.stdout, /✓ vuelto/);
  assert.doesNotMatch(fs.readFileSync(log, 'utf8'), /uninstall/, 'no saca el de Homebrew');
  assert.ok(fs.existsSync(path.join(L.bin, 'engram')), 'la máquina no queda sin engram');
  limpiar(L);
});

test('con la base en modo WAL (como la deja engram), respalda, comprueba la copia y vuelve atrás', SKIP, () => {
  const L = lab({ wal: true }); publicar(L); const s = servidor(L);
  const r = correr(L, ['--to', NUEVA], { url: s.url }); s.close();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const dir = path.join(L.respaldos, respaldos(L)[0]);
  const back = correr(L, ['--restore', dir]);
  assert.equal(back.status, 0, back.stdout + back.stderr);
  assert.equal(cuenta(L.db), '3');
  limpiar(L);
});

test('Homebrew que sale con error pero deja el número pedido: se toma como instalado', SKIP, () => {
  const L = lab(); publicar(L);
  const bodega = path.join(L.raiz, 'brew', 'Cellar', 'engram', VIEJA, 'bin', 'engram');
  escribirEjecutable(bodega, engramFalso(VIEJA));
  fs.rmSync(path.join(L.bin, 'engram'));
  fs.symlinkSync(bodega, path.join(L.bin, 'engram'));
  const nueva = engramFalso(NUEVA).replace(/'/g, `'"'"'`);
  escribirEjecutable(path.join(L.bin, 'brew'), `#!/bin/sh
case "$1" in
  --prefix) echo "${path.join(L.raiz, 'brew')}" ;;
  info) echo '{"formulae":[{"versions":{"stable":"${NUEVA}"}}]}' ;;
  upgrade) printf '%s' '${nueva}' > "${bodega}"; echo "Warning: some post-install step failed" >&2; exit 1 ;;
esac
exit 0
`);
  const r = correr(L, ['--to', NUEVA]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(version(path.join(L.bin, 'engram')), `engram ${NUEVA}`);
  limpiar(L);
});

// ── la tercera vuelta (3/12): lo que la prueba dejaba pasar y los bajos de las dos revisiones ──────────
const REAL_SQLITE = (() => { try { return execFileSync('sh', ['-c', 'command -v sqlite3'], { encoding: 'utf8' }).trim(); } catch (_e) { return ''; } })();
/** Un sqlite3 doble delante del real: con FAKE_INTEG_BAD=<pedazo>, el chequeo de integridad de una ruta que trae ese
 * pedazo da un error; con FAKE_BACKUP_DROP, la copia que hace `.backup` pierde una memoria. */
function sqliteDoble(L) {
  escribirEjecutable(path.join(L.bin, 'sqlite3'), `#!/bin/sh
if [ -n "$FAKE_INTEG_BAD" ]; then
  integ=no; ruta=no
  for a in "$@"; do case "$a" in *integrity_check*) integ=si ;; *"$FAKE_INTEG_BAD"*) ruta=si ;; esac; done
  if [ "$integ" = si ] && [ "$ruta" = si ]; then echo "*** in database main ***"; echo "Page 2: btree mal armado"; exit 0; fi
fi
"${REAL_SQLITE}" "$@"; rc=$?
if [ -n "$FAKE_BACKUP_DROP" ]; then
  for a in "$@"; do case "$a" in ".backup '"*) p="\${a#.backup \\'}"; p="\${p%\\'}"; "${REAL_SQLITE}" "$p" "DELETE FROM observations WHERE sync_id='obs-c';" ;; esac; done
fi
exit $rc
`);
}
/** Un módulo que se carga antes del guion (NODE_OPTIONS) y hace fallar algunas operaciones del disco. */
function precarga(L, cuerpo) {
  const f = path.join(L.raiz, 'precarga.js');
  fs.writeFileSync(f, `const fs = require('fs'); const DB = ${JSON.stringify(L.db)};\n${cuerpo}\n`);
  return { NODE_OPTIONS: `--require ${f}` };
}
const apartes = (dir) => fs.readdirSync(dir).filter((d) => d.startsWith('replaced-'));
/** Actualiza en el laboratorio y deja una memoria nueva en la base (4): para ver si la vuelta atrás la toca. */
function actualizado(L) {
  publicar(L); const s = servidor(L);
  const r = correr(L, ['--to', NUEVA], { url: s.url }); s.close();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  execFileSync('sqlite3', [L.db, "INSERT INTO observations (sync_id, project) VALUES ('obs-nueva','alfa');"]);
  return path.join(L.respaldos, respaldos(L)[0]);
}

test('la copia del respaldo que no pasa el chequeo de integridad: no instala', SKIP, () => {
  const L = lab(); publicar(L); sqliteDoble(L); const s = servidor(L);
  const r = correr(L, ['--to', NUEVA], { url: s.url, env: { FAKE_INTEG_BAD: 'engram-backups' } }); s.close();
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /chequeo de integridad/);
  assert.equal(version(path.join(L.bin, 'engram')), `engram ${VIEJA}`, 'no se instaló nada');
  limpiar(L);
});

test('la copia del respaldo con una memoria menos que la base: no instala', SKIP, () => {
  const L = lab(); publicar(L); sqliteDoble(L); const s = servidor(L);
  const r = correr(L, ['--to', NUEVA], { url: s.url, env: { FAKE_BACKUP_DROP: '1' } }); s.close();
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /no da los mismos números/);
  assert.equal(version(path.join(L.bin, 'engram')), `engram ${VIEJA}`, 'no se instaló nada');
  limpiar(L);
});

test('el respaldo lee también lo que está en el diario (-wal) con otra conexión abierta: se hace con .backup, no copiando el archivo', SKIP, () => {
  const L = lab(); publicar(L); const s = servidor(L);
  const { DatabaseSync } = require('node:sqlite');
  const abierta = new DatabaseSync(L.db);
  try {
    abierta.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;');
    abierta.exec("INSERT INTO observations (sync_id, project) VALUES ('obs-en-el-diario','alfa');");
    assert.ok(fs.existsSync(`${L.db}-wal`), 'la memoria nueva está en el diario');
    const r = correr(L, ['--to', NUEVA], { url: s.url });
    assert.equal(r.status, 0, r.stdout + r.stderr);
  } finally { abierta.close(); s.close(); }
  assert.equal(cuenta(path.join(L.respaldos, respaldos(L)[0], 'engram.db')), '4', 'la copia trae la memoria del diario');
  limpiar(L);
});

test('con otra corrida del guion andando (el candado tomado por un proceso vivo) no toca nada', SKIP, () => {
  const L = lab();
  fs.mkdirSync(L.respaldos, { recursive: true });
  fs.writeFileSync(path.join(L.respaldos, '.lock'), String(process.pid));
  const r = correr(L, ['--to', NUEVA]);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /ya se está ejecutando/);
  assert.deepEqual(respaldos(L).filter((d) => d !== '.lock'), [], 'no respaldó');
  limpiar(L);
});

test('--restore con un proceso de engram andando no toca nada', SKIP, () => {
  const L = lab(); const dir = actualizado(L);
  escribirEjecutable(path.join(L.bin, 'ps'), '#!/bin/sh\nprintf "  4242 /opt/algo/bin/engram\\n"\n');
  const r = correr(L, ['--restore', dir]);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /proceso\(s\) de engram andando/);
  assert.equal(cuenta(L.db), '4', 'la base no se tocó');
  assert.equal(version(path.join(L.bin, 'engram')), `engram ${NUEVA}`, 'el ejecutable no se tocó');
  limpiar(L);
});

test('--restore aparta también el diario (-wal y -shm) de la base activa', SKIP, () => {
  const L = lab(); const dir = actualizado(L);
  fs.writeFileSync(`${L.db}-wal`, 'diario-viejo'); fs.writeFileSync(`${L.db}-shm`, '');
  const r = correr(L, ['--restore', dir]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const [aparte] = apartes(dir);
  assert.equal(fs.readFileSync(path.join(dir, aparte, 'engram.db-wal'), 'utf8'), 'diario-viejo', 'el diario viejo queda aparte');
  assert.ok(!fs.existsSync(`${L.db}-wal`), 'no queda al lado de la base vuelta atrás');
  limpiar(L);
});

test('--restore con un respaldo que no da sus propios números: no toca la base (se cuenta antes del cambio)', SKIP, () => {
  const L = lab(); const dir = actualizado(L);
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'backup.json'), 'utf8'));
  meta.conteo_antes.observaciones = 99;
  fs.writeFileSync(path.join(dir, 'backup.json'), JSON.stringify(meta));
  const r = correr(L, ['--restore', dir]);
  assert.notEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stderr, /no da los números que anotó/);
  assert.equal(cuenta(L.db), '4', 'la base activa no se tocó');
  assert.deepEqual(apartes(dir), [], 'no apartó nada');
  assert.equal(version(path.join(L.bin, 'engram')), `engram ${NUEVA}`);
  limpiar(L);
});

test('--restore con la base del respaldo que no pasa la integridad: no toca nada', SKIP, () => {
  const L = lab(); const dir = actualizado(L); sqliteDoble(L);
  const r = correr(L, ['--restore', dir], { env: { FAKE_INTEG_BAD: '.restore-' } });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /integridad/);
  assert.equal(cuenta(L.db), '4');
  assert.deepEqual(apartes(dir), []);
  assert.deepEqual(fs.readdirSync(path.dirname(L.db)).filter((f) => f.includes('.restore-')), [], 'no deja la copia a medias');
  limpiar(L);
});

test('--restore sin lugar en el disco para copiar la base del respaldo: lo dice como copia, no como «no sirve»', SKIP, () => {
  const L = lab(); const dir = actualizado(L);
  const env = precarga(L, `const orig = fs.copyFileSync; fs.copyFileSync = (a, b, ...r) => { if (String(b).includes('.restore-')) { const e = new Error('no space left on device'); e.code = 'ENOSPC'; throw e; } return orig(a, b, ...r); };`);
  const r = correr(L, ['--restore', dir], { env });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /no pude copiar la base del respaldo .*ENOSPC/);
  assert.doesNotMatch(r.stderr, /no sirve/);
  assert.equal(cuenta(L.db), '4');
  limpiar(L);
});

test('--restore que no puede poner la base del respaldo: la activa vuelve a su lugar y no queda una carpeta vacía', SKIP, () => {
  const L = lab(); const dir = actualizado(L);
  const env = precarga(L, `const orig = fs.renameSync; fs.renameSync = (a, b) => { if (b === DB && String(a).includes('.restore-')) { const e = new Error('operation not permitted'); e.code = 'EPERM'; throw e; } return orig(a, b); };`);
  const r = correr(L, ['--restore', dir], { env });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /la de antes volvió a su lugar/);
  assert.equal(cuenta(L.db), '4', 'la base activa volvió');
  assert.deepEqual(apartes(dir), [], 'no queda un replaced- vacío');
  assert.equal(version(path.join(L.bin, 'engram')), `engram ${NUEVA}`, 'el ejecutable no se tocó');
  limpiar(L);
});

test('--restore que tampoco puede devolver la activa: dice dónde quedó, no que volvió', SKIP, () => {
  const L = lab(); const dir = actualizado(L);
  const env = precarga(L, `const orig = fs.renameSync; fs.renameSync = (a, b) => { if (b === DB) { const e = new Error('operation not permitted'); e.code = 'EPERM'; throw e; } return orig(a, b); };`);
  const r = correr(L, ['--restore', dir], { env });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.doesNotMatch(r.stderr, /volvió a su lugar/);
  const [aparte] = apartes(dir);
  assert.ok(aparte, 'la activa quedó en el apartado');
  assert.match(r.stderr, new RegExp(`quedó en ${path.join(dir, aparte).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  assert.equal(cuenta(path.join(dir, aparte, 'engram.db')), '4', 'con su memoria');
  limpiar(L);
});

test('--restore con la misma carpeta de datos dicha por un enlace: es la misma base, vuelve', SKIP, () => {
  const L = lab(); const dir = actualizado(L);
  const enlace = path.join(L.raiz, 'datos-por-enlace');
  fs.symlinkSync(path.dirname(L.db), enlace);
  const r = correr(L, ['--restore', dir], { env: { ENGRAM_DATA_DIR: enlace } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(cuenta(L.db), '3');
  limpiar(L);
});

test('--restore sin carpeta se niega (2) si no puede contar la base de ahora', SKIP, () => {
  const L = lab(); actualizado(L);
  execFileSync('sqlite3', [L.db, 'ALTER TABLE observations RENAME TO observations_v2;']);
  const r = correr(L, ['--restore']);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /no pude contar la base de ahora/);
  assert.match(r.stderr, /--restore "/, 'da la carpeta');
  assert.equal(version(path.join(L.bin, 'engram')), `engram ${NUEVA}`);
  limpiar(L);
});

test('--restore sin carpeta se niega (2) con sesiones, pedidos o memorias sin huella nuevos', SKIP, () => {
  for (const sql of [
    "INSERT INTO sessions VALUES ('s3','alfa','/z');",
    "INSERT INTO user_prompts (content) VALUES ('dos');",
    "INSERT INTO observations (sync_id, project) VALUES (NULL,'alfa');",
  ]) {
    const L = lab(); publicar(L); const s = servidor(L);
    assert.equal(correr(L, ['--to', NUEVA], { url: s.url }).status, 0); s.close();
    execFileSync('sqlite3', [L.db, sql]);
    const r = correr(L, ['--restore']);
    assert.equal(r.status, 2, `${sql}\n${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /la base de ahora tiene más/);
    limpiar(L);
  }
});

test('una instalación que falla antes de cambiar el ejecutable no manda a --restore', SKIP, () => {
  const L = lab(); publicar(L, { huellaMala: true }); const s = servidor(L);
  const r = correr(L, ['--to', NUEVA], { url: s.url }); s.close();
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.doesNotMatch(r.stderr, /--restore/);
  assert.match(r.stderr, /No cambió nada/);
  limpiar(L);
});

test('Homebrew que trae el número pedido pero brew upgrade deja otro: frena con ese número y no abre la base', SKIP, () => {
  const L = lab(); publicar(L);
  const bodega = path.join(L.raiz, 'brew', 'Cellar', 'engram', VIEJA, 'bin', 'engram');
  escribirEjecutable(bodega, engramFalso(VIEJA));
  fs.rmSync(path.join(L.bin, 'engram'));
  fs.symlinkSync(bodega, path.join(L.bin, 'engram'));
  const otra = engramFalso('9.9.10').replace(/'/g, `'"'"'`);
  escribirEjecutable(path.join(L.bin, 'brew'), `#!/bin/sh
case "$1" in
  --prefix) echo "${path.join(L.raiz, 'brew')}" ;;
  info) echo '{"formulae":[{"versions":{"stable":"${NUEVA}"}}]}' ;;
  upgrade) printf '%s' '${otra}' > "${bodega}" ;;
esac
exit 0
`);
  const r = correr(L, ['--to', NUEVA], { path: `${path.join(L.home, '.local', 'bin')}:${L.bin}:/usr/bin:/bin` });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /brew upgrade dejó la 9\.9\.10 y no la 9\.9\.9/);
  assert.match(r.stderr, /--restore/, 'el ejecutable cambió: da la vuelta atrás');
  limpiar(L);
});

test('el paquete viejo de Homebrew (cask): va el archivo publicado en ~/.local/bin y el cask se saca después', SKIP, () => {
  const L = lab(); publicar(L); const s = servidor(L);
  const cask = path.join(L.raiz, 'brew', 'Caskroom', 'engram', '1.0.0', 'engram');
  escribirEjecutable(cask, engramFalso(VIEJA));
  fs.rmSync(path.join(L.bin, 'engram'));
  fs.symlinkSync(cask, path.join(L.bin, 'engram'));
  const log = path.join(L.raiz, 'brew.log');
  const nuevo = path.join(L.home, '.local', 'bin', 'engram');
  escribirEjecutable(path.join(L.bin, 'brew'), `#!/bin/sh
echo "$* nuevo=$([ -x "${nuevo}" ] && echo si || echo no)" >> "${log}"
case "$1" in
  --prefix) echo "${path.join(L.raiz, 'brew')}" ;;
  uninstall) rm -f "${path.join(L.bin, 'engram')}" ;;
esac
exit 0
`);
  const r = correr(L, ['--to', NUEVA], { url: s.url, path: `${path.dirname(nuevo)}:${L.bin}:/usr/bin:/bin` }); s.close();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(version(nuevo), `engram ${NUEVA}`);
  const llamadas = fs.readFileSync(log, 'utf8');
  assert.match(llamadas, /uninstall --cask engram nuevo=si/);
  assert.doesNotMatch(llamadas, /^(upgrade|install)/m, 'no instala la última de Homebrew');
  limpiar(L);
});

test('el respaldo guarda sólo la entrada de engram de ~/.claude.json, y la vuelta atrás sólo toca la entrada de engram del plugin', SKIP, () => {
  const L = lab();
  fs.writeFileSync(path.join(L.home, '.claude.json'), JSON.stringify({ mcpServers: { otro: { env: { TOKEN: 'secreto-de-otro' } } } }));
  const inst = path.join(L.home, '.claude', 'plugins', 'installed_plugins.json');
  fs.mkdirSync(path.dirname(inst), { recursive: true });
  fs.writeFileSync(inst, JSON.stringify({ version: 2, plugins: { 'engram@engram': [{ version: '0.1.1' }], 'otro@x': [{ version: '1.0.0' }] } }));
  const dir = actualizado(L);
  const enRespaldo = spawnSync('grep', ['-rl', 'secreto-de-otro', dir], { encoding: 'utf8' }).stdout.trim();
  assert.equal(enRespaldo, '', 'ninguna credencial de otro servidor en el respaldo');
  // después de actualizar: engram setup cambia el plugin de engram, y la persona actualiza otro plugin
  fs.writeFileSync(inst, JSON.stringify({ version: 2, plugins: { 'engram@engram': [{ version: '0.1.22' }], 'otro@x': [{ version: '2.0.0' }] } }));
  const r = correr(L, ['--restore', dir]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const quedo = JSON.parse(fs.readFileSync(inst, 'utf8')).plugins;
  assert.equal(quedo['engram@engram'][0].version, '0.1.1', 'engram vuelve al del respaldo');
  assert.equal(quedo['otro@x'][0].version, '2.0.0', 'el otro plugin no vuelve atrás');
  limpiar(L);
});

test('no baja nada por http de otra máquina', SKIP, () => {
  const L = lab();
  const r = correr(L, ['--to', NUEVA], { url: 'http://ejemplo.invalid/descargas' });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /sólo https/);
  assert.equal(version(path.join(L.bin, 'engram')), `engram ${VIEJA}`);
  limpiar(L);
});

test('una opción mal escrita o un número mal formado salen 2', SKIP, () => {
  const L = lab();
  assert.equal(correr(L, ['--unknown-flag']).status, 2);
  assert.equal(correr(L, ['--to', '3.7']).status, 2);
  limpiar(L);
});

test('la dirección de engram sale de la línea GOPKG del chequeo de versión, sin escribirla dos veces', () => {
  const m = require(GUION);
  assert.match(m.GO_REPO || '', /^[\w.-]+\/[\w.-]+\/engram$/, 'el paquete sale de check-engram-version.sh');
  if (!process.env.TYCON_ENGRAM_RELEASES_URL) assert.strictEqual(m.RELEASES, `https://${m.GO_REPO}/releases/download`);
});

test('el nombre del archivo publicado sigue la forma de engram', () => {
  const n = assetName('3.7.0');
  assert.match(n, /^engram_3\.7\.0_(darwin|linux|windows)_(amd64|arm64)\.(tar\.gz|zip)$/);
});
