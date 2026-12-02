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

function lab({ procesos = '', casa = 'home', wal = false } = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'engup-'));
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
