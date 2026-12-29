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
 * Correr: node --test scripts/tests/engram-upgrade.test.js   (~2 min)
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
  // como engram 3: llamado desde una carpeta con dos repos o más adentro, no sabe de qué proyecto es y no abre la base
  return `#!/bin/sh
case "$1" in stats|doctor)
  n=0; for d in ./*/.git; do [ -e "$d" ] && n=$((n+1)); done
  if [ "$n" -ge 2 ]; then echo "ambiguous project: multiple git repos found in cwd" >&2; exit 1; fi ;;
esac
case "$1" in
  version) echo "engram ${version}"; echo "Update available: ${version} -> 3.7.2" >&2 ;;
  stats) if [ -n "$FAKE_STATS_HANG" ]; then sleep 30; fi
    if [ -n "$FAKE_STATS_FAIL" ]; then echo "migration failed: database locked" >&2; exit 1; fi
    if [ -n "$FAKE_SWAP" ]; then sqlite3 "$HOME/.engram/engram.db" "UPDATE observations SET deleted_at='x' WHERE sync_id='obs-b'; INSERT INTO observations (sync_id, project) VALUES ('obs-nueva','beta');"; fi
    if [ -n "$FAKE_ADD_SYNC" ]; then sqlite3 "$HOME/.engram/engram.db" "ALTER TABLE observations ADD COLUMN sync_id TEXT;"; fi
    if [ -n "$FAKE_BREAK_SCHEMA" ]; then sqlite3 "$HOME/.engram/engram.db" "ALTER TABLE observations RENAME TO observations_v2;"; fi
    if [ -n "$FAKE_LOSE" ]; then sqlite3 "$HOME/.engram/engram.db" "DELETE FROM observations WHERE rowid=(SELECT max(rowid) FROM observations WHERE deleted_at IS NULL);"; fi; echo "Observations: x" ;;
  doctor) echo "doctor: sin problemas" ;;
esac
exit 0
`;
}
function escribirEjecutable(p, txt) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, txt); fs.chmodSync(p, 0o755); }

// borrar el laboratorio mira que la carpeta ya no esté: en Linux, si algo de adentro cambia mientras borra, rmSync puede
// contestar «no está vacía» (ENOTEMPTY) o volver sin error y dejarla. La pausa va acá porque el `retryDelay` de Node, con
// menos de un segundo, no espera. Si en dos segundos no se va, el rojo dice qué quedó
function borrar(dir) {
  let error = 'sin error';
  for (let i = 0; i < 20 && fs.existsSync(dir); i++) {
    if (i) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { error = e.message; }
  }
  if (fs.existsSync(dir)) assert.fail(`no se pudo borrar ${dir} (${error}): queda ${fs.readdirSync(dir, { recursive: true }).slice(0, 10).join(', ')}`);
}

// lo que abre cada caso se cierra al terminar el caso, aunque un assert falle antes de su s.close() o su limpiar()
const abiertos = new Set();
afterEach(() => {
  const cierres = [...abiertos];
  abiertos.clear();   // antes de cerrar: un cierre que falla pone en rojo su caso, no los que siguen
  const fallas = cierres.flatMap((cerrar) => { try { cerrar(); return []; } catch (e) { return [e]; } });
  if (fallas.length) throw fallas[0];
});

function lab({ procesos = '', casa = 'home', wal = false, sinSyncId = false } = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'engup-'));
  abiertos.add(() => borrar(raiz));
  const L = { raiz, home: path.join(raiz, casa), bin: path.join(raiz, 'bin'), repos: path.join(raiz, 'repos'), pub: path.join(raiz, 'publicado') };
  L.db = path.join(L.home, '.engram', 'engram.db');
  L.respaldos = path.join(L.home, '.claude', '.tycon-pipeline', 'engram-backups');
  fs.mkdirSync(path.dirname(L.db), { recursive: true });
  execFileSync('sqlite3', [L.db], { input: [
    'CREATE TABLE sessions (id TEXT, project TEXT, directory TEXT);',
    "INSERT INTO sessions VALUES ('s1','alfa','/x'),('s2','beta','/y');",
  ].concat(sinSyncId ? [
    'CREATE TABLE observations (id INTEGER PRIMARY KEY, project TEXT, deleted_at TEXT);',
    "INSERT INTO observations (project, deleted_at) VALUES ('alfa',NULL),('beta',NULL),('beta',NULL),('beta','2026-01-01');",
  ] : [
    'CREATE TABLE observations (id INTEGER PRIMARY KEY, sync_id TEXT, project TEXT, deleted_at TEXT);',
    "INSERT INTO observations (sync_id, project, deleted_at) VALUES ('obs-a','alfa',NULL),('obs-b','beta',NULL),('obs-c','beta',NULL),('obs-borrada','beta','2026-01-01');",
  ]).concat([
    'CREATE TABLE user_prompts (id INTEGER PRIMARY KEY, content TEXT);',
    "INSERT INTO user_prompts (content) VALUES ('uno');",
  ]).concat(wal ? ['PRAGMA journal_mode=WAL;'] : []).join('\n') });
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
function publicar(L, { huellaMala = false, dice = NUEVA } = {}) {
  const d = path.join(L.pub, `v${NUEVA}`);
  const armar = path.join(L.raiz, 'armar');
  escribirEjecutable(path.join(armar, 'engram'), engramFalso(dice));
  fs.mkdirSync(d, { recursive: true });
  const nombre = assetName(NUEVA);
  execFileSync('tar', ['-czf', path.join(d, nombre), '-C', armar, 'engram']);
  const h = huellaMala ? '0'.repeat(64) : crypto.createHash('sha256').update(fs.readFileSync(path.join(d, nombre))).digest('hex');
  fs.writeFileSync(path.join(d, 'checksums.txt'), `${h}  ${nombre}\n${'1'.repeat(64)}  otro.tar.gz\n`);
}

/** Servidor de descargas en OTRO proceso (spawnSync bloquea el de la prueba). */
function servidor(L, { lento = false } = {}) {
  const js = path.join(L.raiz, 'srv.js');
  const puerto = path.join(L.raiz, 'srv.port');
  // el servidor es un texto fijo: la carpeta, el archivo del puerto y si es lento le llegan como argumentos
  fs.writeFileSync(js, `
const http=require('http'),fs=require('fs'),path=require('path');
const [raiz,puerto,lento]=process.argv.slice(2);
http.createServer((q,r)=>{const f=path.join(raiz,decodeURIComponent(q.url));
  const dar=()=>{if(!f.startsWith(raiz)||!fs.existsSync(f)){r.writeHead(404);r.end();return;}
  r.writeHead(200);r.end(fs.readFileSync(f));};
  if(lento==='1')setTimeout(dar,30000);else dar();}).listen(0,'127.0.0.1',function(){fs.writeFileSync(puerto,String(this.address().port));});
`);
  fs.rmSync(puerto, { force: true });   // un servidor anterior del mismo laboratorio dejó el suyo
  const proc = spawn(process.execPath, [js, L.pub, puerto, lento ? '1' : '0'], { stdio: 'ignore', windowsHide: true });
  abiertos.add(() => { try { proc.kill(); } catch (_e) { /* ya murió */ } });
  // stable-data: el reloj sólo pone un tope a la espera de que el servidor de descargas levante; no se compara ninguna fecha
  const hasta = Date.now() + 5000; let port = null;
  while (Date.now() < hasta && !port) {
    try { port = Number(fs.readFileSync(puerto, 'utf8').trim()) || null; } catch (_e) { execFileSync(process.execPath, ['-e', 'setTimeout(()=>{},50)']); }
  }
  if (!port) { proc.kill(); throw new Error('el servidor de descargas no levantó'); }
  return { url: `http://127.0.0.1:${port}`, close: () => { try { proc.kill(); } catch (_e) { /* ya murió */ } } };
}

function correr(L, args, { url = 'http://127.0.0.1:9', env = {}, path: PATH, cwd, antes } = {}) {
  // `antes`: un módulo que Node carga antes del guion, en su mismo proceso (node -r)
  return spawnSync(process.execPath, [...(antes ? ['-r', antes] : []), GUION, ...args], {
    encoding: 'utf8', timeout: 60000, cwd,
    env: { HOME: L.home, PATH: PATH || `${L.bin}:/usr/bin:/bin`, TYCON_REPOS_ROOT: L.repos, TYCON_ENGRAM: '1', TYCON_ENGRAM_RELEASES_URL: url, LANG: 'en_US.UTF-8', ...env },
  });
}
const cuenta = (db) => execFileSync('sqlite3', [db, "SELECT count(*) FROM observations WHERE deleted_at IS NULL;"], { encoding: 'utf8' }).trim();
const version = (bin) => spawnSync(bin, ['version'], { encoding: 'utf8' }).stdout.trim();
const respaldos = (L) => (fs.existsSync(L.respaldos) ? fs.readdirSync(L.respaldos) : []);
const limpiar = (L) => borrar(L.raiz);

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
  assert.ok(!fs.existsSync(path.join(L.home, '.claude', '.tycon-pipeline', 'engram-upgrade-alarm.json')), 'terminada bien, no queda alarma');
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
// la precarga es texto fijo: las rutas le llegan por LAB_PATHS (DB, y las que pase la prueba en `datos`)
function precarga(L, cuerpo, datos = {}) {
  const f = path.join(L.raiz, 'precarga.js');
  fs.writeFileSync(f, `const fs = require('fs'); const V = JSON.parse(process.env.LAB_PATHS || '{}'); const DB = V.DB;\n${cuerpo}\n`);
  return { NODE_OPTIONS: `--require ${f}`, LAB_PATHS: JSON.stringify({ DB: L.db, ...datos }) };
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

test('con otra ejecución del guion andando (el candado tomado por un proceso vivo) no toca nada', SKIP, () => {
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
  assert.ok(!fs.existsSync(path.join(L.home, '.claude', '.tycon-pipeline', 'engram-upgrade-alarm.json')), 'sin cambios, no queda alarma');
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
  assert.ok(fs.existsSync(alarmaDe(L)), 'y deja la alarma: la máquina tiene un número que nadie validó');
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

// ── la tercera revisión (3/12): lo que el camino común no veía ─────────────────────────────────────
/** engram de Homebrew en el laboratorio: el del PATH es un enlace a la bodega (fórmula) o al Caskroom (paquete viejo).
 * `brew` de mentira anota cada llamada; `trae` es lo que dice su fórmula. */
function homebrew(L, { cask = false, trae = NUEVA, upgrade = '' } = {}) {
  const bodega = cask ? path.join(L.raiz, 'brew', 'Caskroom', 'engram', '1.0.0', 'engram') : path.join(L.raiz, 'brew', 'Cellar', 'engram', VIEJA, 'bin', 'engram');
  escribirEjecutable(bodega, engramFalso(VIEJA));
  fs.rmSync(path.join(L.bin, 'engram'), { force: true });
  fs.symlinkSync(bodega, path.join(L.bin, 'engram'));
  const log = path.join(L.raiz, 'brew.log');
  escribirEjecutable(path.join(L.bin, 'brew'), `#!/bin/sh
echo "$*" >> "${log}"
case "$1" in
  --prefix) echo "${path.join(L.raiz, 'brew')}" ;;
  info) echo '{"formulae":[{"versions":{"stable":"${trae}"}}]}' ;;
  list) [ -e "${bodega}" ] || exit 1; [ "$2" = "${cask ? '--cask' : '--formula'}" ] || exit 1 ;;
  upgrade) ${upgrade || 'echo "Error: untrusted tap. Run brew trust" >&2; exit 1'} ;;
  uninstall) rm -f "${path.join(L.bin, 'engram')}" "${bodega}" ;;
esac
exit 0
`);
  return { bodega, log, local: path.join(L.home, '.local', 'bin') };
}
const conLocal = (L) => `${path.join(L.home, '.local', 'bin')}:${L.bin}:/usr/bin:/bin`;
const alarmaDe = (L) => path.join(L.home, '.claude', '.tycon-pipeline', 'engram-upgrade-alarm.json');

test('una base grande (80.000 memorias): migra bien y no da un 🛑 falso por el tope de salida', SKIP, () => {
  const L = lab(); publicar(L); const s = servidor(L);
  execFileSync('sqlite3', [L.db, "WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM c WHERE x<80000) INSERT INTO observations (sync_id, project) SELECT 'obs-grande-'||x, 'alfa' FROM c;"]);
  const r = correr(L, ['--to', NUEVA], { url: s.url }); s.close();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /80003 memorias vivas/);
  limpiar(L);
});

test('una base sin huellas (sync_id, la del paquete viejo de Homebrew): migra sin 🛑 falso, y una memoria perdida igual se ve', SKIP, () => {
  const L = lab({ sinSyncId: true }); publicar(L); const s = servidor(L);
  const r = correr(L, ['--to', NUEVA], { url: s.url, env: { FAKE_ADD_SYNC: '1' } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const L2 = lab({ sinSyncId: true }); publicar(L2); const s2 = servidor(L2);
  const r2 = correr(L2, ['--to', NUEVA], { url: s2.url, env: { FAKE_ADD_SYNC: '1', FAKE_LOSE: '1' } }); s.close(); s2.close();
  assert.equal(r2.status, 3, r2.stdout + r2.stderr);
  assert.match(r2.stdout, /BAJÓ LA MEMORIA CONTADA/);
  limpiar(L); limpiar(L2);
});

test('--restore sin el ejecutable en el respaldo: no toca la base', SKIP, () => {
  const L = lab(); const dir = actualizado(L);
  fs.rmSync(path.join(dir, 'engram'));
  const r = correr(L, ['--restore', dir]);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /no trae el ejecutable/);
  assert.equal(cuenta(L.db), '4', 'la base no se tocó');
  assert.deepEqual(apartes(dir), []);
  limpiar(L);
});

test('--restore que no puede poner el ejecutable: la base vuelve a como estaba y lo dice', SKIP, () => {
  const L = lab(); const dir = actualizado(L);
  const exe = path.join(L.bin, 'engram');
  // el guion pone el ejecutable en su ruta real (en macOS /var es /private/var)
  const env = precarga(L, `const orig = fs.renameSync; fs.renameSync = (a, b) => { if (b === V.EXE) { const e = new Error('operation not permitted'); e.code = 'EPERM'; throw e; } return orig(a, b); };`, { EXE: fs.realpathSync(exe) });
  const r = correr(L, ['--restore', dir], { env });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /la base volvió a como estaba/);
  assert.equal(cuenta(L.db), '4', 'la base activa volvió');
  assert.equal(version(exe), `engram ${NUEVA}`);
  limpiar(L);
});

test('después de un 🛑, volver a correrlo no dice «✓ ya está»: muestra la alarma y sale 3 (también --status)', SKIP, () => {
  const L = lab(); publicar(L); const s = servidor(L);
  assert.equal(correr(L, ['--to', NUEVA], { url: s.url, env: { FAKE_LOSE: '1' } }).status, 3); s.close();
  for (const args of [['--to', NUEVA], ['--status', '--to', NUEVA]]) {
    const r = correr(L, args);
    assert.equal(r.status, 3, `${args.join(' ')}\n${r.stdout}${r.stderr}`);
    assert.doesNotMatch(r.stdout, /✓ ya está/);
    assert.match(r.stdout + r.stderr, /--restore "/);
  }
  limpiar(L);
});

test('sin base: el ✓ no dice que contó la memoria, y la vuelta atrás no deja la vieja sobre una base que creó la nueva', SKIP, () => {
  const L = lab(); publicar(L); const s = servidor(L);
  fs.rmSync(L.db);
  const r = correr(L, ['--to', NUEVA], { url: s.url }); s.close();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout, /memoria contada completa/);
  assert.match(r.stdout, /No había base/);
  // la versión nueva crea su base y guarda algo
  execFileSync('sqlite3', [L.db, 'CREATE TABLE observations (id INTEGER PRIMARY KEY, sync_id TEXT, project TEXT, deleted_at TEXT); CREATE TABLE sessions (id TEXT); CREATE TABLE user_prompts (id INTEGER); INSERT INTO observations (sync_id, project) VALUES (\'obs-nueva\',\'alfa\');']);
  const sin = correr(L, ['--restore']);
  assert.equal(sin.status, 2, sin.stdout + sin.stderr);
  const dir = path.join(L.respaldos, respaldos(L).filter((d) => d !== '.lock')[0]);
  const con = correr(L, ['--restore', dir]);
  assert.equal(con.status, 0, con.stdout + con.stderr);
  assert.ok(!fs.existsSync(L.db), 'la base que creó la nueva no queda debajo de la vieja');
  assert.equal(cuenta(path.join(dir, apartes(dir)[0], 'engram.db')), '1', 'queda aparte, sin borrar');
  limpiar(L);
});

test('un error del disco al instalar sale 1, sin traza de Node', SKIP, () => {
  const L = lab(); publicar(L); const s = servidor(L);
  fs.chmodSync(L.bin, 0o555);
  let r;
  try { r = correr(L, ['--to', NUEVA], { url: s.url }); } finally { fs.chmodSync(L.bin, 0o755); s.close(); }
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.doesNotMatch(r.stderr, /ERR_INVALID_ARG_TYPE|se cortó/);
  limpiar(L);
});

test('si después de instalar el ejecutable dice otro número: frena, da la vuelta atrás y deja la alarma', SKIP, () => {
  const L = lab(); publicar(L, { dice: '9.9.8' }); const s = servidor(L);
  const r = correr(L, ['--to', NUEVA], { url: s.url }); s.close();
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /El ejecutable cambió: para volver/);
  assert.ok(fs.existsSync(alarmaDe(L)), 'queda la alarma: la máquina tiene un número que nadie validó');
  limpiar(L);
});

test('--restore con carpeta avisa de las sesiones y pedidos nuevos que quedan aparte', SKIP, () => {
  const L = lab(); publicar(L); const s = servidor(L);
  assert.equal(correr(L, ['--to', NUEVA], { url: s.url }).status, 0); s.close();
  execFileSync('sqlite3', [L.db, "INSERT INTO sessions VALUES ('s3','alfa','/z');"]);
  const r = correr(L, ['--restore', path.join(L.respaldos, respaldos(L)[0])]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /la base apartada tiene más que el respaldo \(sesiones: 2 → 3\)/);
  limpiar(L);
});

test('con engram apagado, --restore y --acknowledge igual hacen lo suyo', SKIP, () => {
  const L = lab(); publicar(L); const s = servidor(L);
  assert.equal(correr(L, ['--to', NUEVA], { url: s.url, env: { FAKE_LOSE: '1' } }).status, 3); s.close();
  const r = correr(L, ['--restore', path.join(L.respaldos, respaldos(L)[0])], { env: { TYCON_ENGRAM: '0' } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(version(path.join(L.bin, 'engram')), `engram ${VIEJA}`);
  limpiar(L);
});

test('un candado vacío o de una ejecución muerta no frena para siempre', SKIP, () => {
  for (const contenido of ['', '999999']) {
    const L = lab(); publicar(L); const s = servidor(L);
    fs.mkdirSync(L.respaldos, { recursive: true });
    fs.writeFileSync(path.join(L.respaldos, '.lock'), contenido);
    const r = correr(L, ['--to', NUEVA], { url: s.url }); s.close();
    assert.equal(r.status, 0, `candado «${contenido}»\n${r.stdout}${r.stderr}`);
    limpiar(L);
  }
});

test('si aparece un proceso de engram mientras instala, no abre la base con la versión nueva', SKIP, () => {
  const L = lab(); publicar(L); const s = servidor(L);
  const n = path.join(L.raiz, 'ps.n');
  escribirEjecutable(path.join(L.bin, 'ps'), `#!/bin/sh\nn=$(cat "${n}" 2>/dev/null || echo 0); echo $((n+1)) > "${n}"\n[ "$n" -ge 1 ] && printf "  4242 /opt/algo/bin/engram\\n"\nexit 0\n`);
  const r = correr(L, ['--to', NUEVA], { url: s.url, env: { FAKE_LOSE: '1' } }); s.close();
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.match(r.stdout, /aparecieron/);
  assert.equal(cuenta(L.db), '3', 'la base no se abrió con la nueva');
  assert.ok(fs.existsSync(alarmaDe(L)));
  limpiar(L);
});

test('con muchos respaldos guardados, lo dice', SKIP, () => {
  const L = lab(); publicar(L); const s = servidor(L);
  for (const d of ['2026-01-01T00-00-00Z-1.19.0', '2026-02-01T00-00-00Z-1.19.0']) { fs.mkdirSync(path.join(L.respaldos, d), { recursive: true }); fs.writeFileSync(path.join(L.respaldos, d, 'backup.json'), '{}'); }
  const r = correr(L, ['--to', NUEVA], { url: s.url }); s.close();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /hay 3 respaldos/);
  limpiar(L);
});

test('la versión instalada más nueva que la pedida: no instala', SKIP, () => {
  const L = lab();
  escribirEjecutable(path.join(L.bin, 'engram'), engramFalso('9.9.10'));
  const r = correr(L, ['--to', NUEVA]);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /más nueva que la pedida/);
  assert.deepEqual(respaldos(L), []);
  limpiar(L);
});

// ps simulado dentro del proceso del guion: la llamada a `ps` contesta «falló» sin lanzar ningún programa, y anota
// que se la pidió. Un programa lanzado depende de la máquina y de su carga; lo simulado contesta siempre lo mismo
const PS_QUE_NO_CONTESTA = `'use strict';
const cp = require('child_process');
const real = cp.spawnSync;
cp.spawnSync = function (cmd, ...resto) {
  if (cmd !== 'ps') return real.call(this, cmd, ...resto);
  require('fs').appendFileSync(process.env.TEST_PS_CALLED_FILE, 'ps\\n');
  return { pid: 0, status: 1, signal: null, stdout: '', stderr: 'ps: no contesta (simulado)\\n', output: [null, '', ''] };
};
`;

test('si ps no contesta, no sabe si alguien escribe: no toca nada', SKIP, () => {
  const L = lab();
  const simulado = path.join(L.raiz, 'ps-que-no-contesta.js');
  fs.writeFileSync(simulado, PS_QUE_NO_CONTESTA);
  // sin ningún ps en la carpeta del laboratorio: si el guion lanzara uno de verdad, sería el del sistema, que contesta
  fs.rmSync(path.join(L.bin, 'ps'));
  const pedido = path.join(L.raiz, 'ps-pedido');
  const r = correr(L, ['--to', NUEVA], { antes: simulado, env: { TEST_PS_CALLED_FILE: pedido } });
  assert.ok(fs.existsSync(pedido), `el guion no le pidió la lista de procesos a ps: ${r.stdout}${r.stderr}`);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /no pude ver qué procesos andan/);
  assert.deepEqual(respaldos(L), []);
  limpiar(L);
});

test('--stop-server cierra el proceso de engram y sigue; si no puede cerrarlo, no toca nada', SKIP, () => {
  const L = lab(); publicar(L); const s = servidor(L);
  // un proceso suelto (su padre sale enseguida): al cerrarlo no queda como zombi de esta prueba, que no lo esperaría
  const pid = Number(execFileSync('sh', ['-c', 'sleep 60 >/dev/null 2>&1 & echo $!'], { encoding: 'utf8' }).trim());
  abiertos.add(() => { try { process.kill(pid, 'SIGKILL'); } catch (_e) { /* ya murió */ } });
  escribirEjecutable(path.join(L.bin, 'ps'), `#!/bin/sh\nkill -0 ${pid} 2>/dev/null && printf "  ${pid} /opt/algo/bin/engram\\n"\nexit 0\n`);
  const r = correr(L, ['--to', NUEVA, '--stop-server'], { url: s.url });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /cerrando 1 proceso/);
  // un proceso que «sigue vivo» aunque se lo cierre
  const L2 = lab();
  escribirEjecutable(path.join(L2.bin, 'ps'), '#!/bin/sh\nprintf "  2147480000 /opt/algo/bin/engram\\n"\n');
  const r2 = correr(L2, ['--to', NUEVA, '--stop-server'], { url: s.url }); s.close();
  assert.equal(r2.status, 1, r2.stdout + r2.stderr);
  assert.match(r2.stderr, /no pude cerrar/);
  assert.deepEqual(respaldos(L2), []);
  limpiar(L); limpiar(L2);
});

test('el paquete viejo de Homebrew (cask): la vuelta atrás pone el viejo en ~/.local/bin, y sin ganar el PATH no toca nada', SKIP, () => {
  const L = lab(); publicar(L); const s = servidor(L);
  const h = homebrew(L, { cask: true });
  assert.equal(correr(L, ['--to', NUEVA], { url: s.url, path: conLocal(L) }).status, 0); s.close();
  const dir = path.join(L.respaldos, respaldos(L)[0]);
  // con Homebrew primero en el PATH (otro engram ahí), se niega
  escribirEjecutable(path.join(L.bin, 'engram'), engramFalso(NUEVA));
  const no = correr(L, ['--restore', dir], { path: `${L.bin}:${h.local}:/usr/bin:/bin` });
  assert.notEqual(no.status, 0, no.stdout + no.stderr);
  assert.deepEqual(apartes(dir), []);
  fs.rmSync(path.join(L.bin, 'engram'));
  const r = correr(L, ['--restore', dir], { path: conLocal(L) });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(version(path.join(h.local, 'engram')), `engram ${VIEJA}`);
  limpiar(L);
});

test('la vuelta atrás de Homebrew que sí vuelve: el viejo en ~/.local/bin y la fórmula nueva desinstalada', SKIP, () => {
  const L = lab(); publicar(L); const s = servidor(L);
  const h = homebrew(L, { upgrade: `printf '%s' '${engramFalso(NUEVA).replace(/'/g, `'"'"'`)}' > "BODEGA"` });
  fs.writeFileSync(path.join(L.bin, 'brew'), fs.readFileSync(path.join(L.bin, 'brew'), 'utf8').replace('BODEGA', h.bodega));
  assert.equal(correr(L, ['--to', NUEVA], { url: s.url }).status, 0); s.close();
  fs.writeFileSync(h.log, '');
  const r = correr(L, ['--restore', path.join(L.respaldos, respaldos(L)[0])], { path: conLocal(L) });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(version(path.join(h.local, 'engram')), `engram ${VIEJA}`);
  assert.match(fs.readFileSync(h.log, 'utf8'), /uninstall gentleman-programming\/tap\/engram/);
  limpiar(L);
});

test('desde Homebrew: si el archivo publicado dice otro número, no saca el de Homebrew', SKIP, () => {
  const L = lab(); publicar(L, { dice: '9.9.8' }); const s = servidor(L);
  const h = homebrew(L, { trae: '9.9.10' });
  const r = correr(L, ['--to', NUEVA], { url: s.url, path: conLocal(L) }); s.close();
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /no saco el de Homebrew/);
  assert.doesNotMatch(fs.readFileSync(h.log, 'utf8'), /uninstall/);
  limpiar(L);
});

test('la vuelta atrás saca el servidor MCP de engram sólo si lo sumó la versión nueva; de Codex se guarda sólo la sección de engram', SKIP, () => {
  for (const estaba of [true, false]) {
    const L = lab();
    fs.writeFileSync(path.join(L.home, '.claude.json'), JSON.stringify({ mcpServers: estaba ? { engram: { command: 'engram' } } : {} }));
    fs.mkdirSync(path.join(L.home, '.claude', 'plugins', 'cache', 'engram'), { recursive: true });
    fs.mkdirSync(path.join(L.home, '.codex'), { recursive: true });
    fs.writeFileSync(path.join(L.home, '.codex', 'config.toml'), '[mcp_servers.otro]\nenv = { OTRO_DATO = "dato-de-otro-servidor" }\n\n[mcp_servers.engram]\ncommand = "engram"\nargs = ["mcp"]\n');
    const log = path.join(L.raiz, 'claude.log');
    escribirEjecutable(path.join(L.bin, 'claude'), `#!/bin/sh\necho "$*" >> "${log}"\n`);
    const dir = actualizado(L);
    const codex = fs.readFileSync(path.join(dir, 'codex-engram.toml'), 'utf8');
    assert.match(codex, /\[mcp_servers\.engram\]/);
    assert.doesNotMatch(codex, /dato-de-otro-servidor/);
    const r = correr(L, ['--restore', dir]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const llamadas = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
    if (estaba) assert.doesNotMatch(llamadas, /mcp remove/, 'estaba de antes: no se saca');
    else assert.match(llamadas, /mcp remove engram -s user/, 'lo sumó la nueva: se saca');
    limpiar(L);
  }
});

// ── la cuarta revisión (3/12): la ejecución cortada y lo que la prueba no veía ──────────────────────────
test('una actualización cortada después de cambiar el ejecutable deja la alarma; la siguiente no dice «✓ ya está»', SKIP, () => {
  const L = lab(); publicar(L); const s = servidor(L);
  // el corte: la versión nueva «se cuelga» al abrir la base y la persona corta con Ctrl-C (acá, el tope de la prueba)
  const r = spawnSync(process.execPath, [GUION, '--to', NUEVA], {
    encoding: 'utf8', timeout: 8000, killSignal: 'SIGINT',
    env: { HOME: L.home, PATH: `${L.bin}:/usr/bin:/bin`, TYCON_REPOS_ROOT: L.repos, TYCON_ENGRAM: '1', TYCON_ENGRAM_RELEASES_URL: s.url, LANG: 'en_US.UTF-8', FAKE_STATS_HANG: '1' },
  });
  s.close();
  assert.notEqual(r.status, 0, r.stdout + r.stderr);
  assert.equal(version(path.join(L.bin, 'engram')), `engram ${NUEVA}`, 'el ejecutable ya había cambiado');
  assert.ok(fs.existsSync(alarmaDe(L)), 'queda la alarma de una actualización sin terminar');
  const otra = correr(L, ['--to', NUEVA]);
  assert.equal(otra.status, 3, otra.stdout + otra.stderr);
  assert.doesNotMatch(otra.stdout, /✓ ya está/);
  limpiar(L);
});

test('con la alarma dada por revisada y la cuenta sin hacer, la siguiente ejecución termina de contar (no dice «✓ ya está»)', SKIP, () => {
  const L = lab(); publicar(L); const s = servidor(L);
  const n = path.join(L.raiz, 'ps.n');
  escribirEjecutable(path.join(L.bin, 'ps'), `#!/bin/sh\nn=$(cat "${n}" 2>/dev/null || echo 0); echo $((n+1)) > "${n}"\n[ "$n" = 1 ] && printf "  4242 /opt/algo/bin/engram\\n"\nexit 0\n`);
  assert.equal(correr(L, ['--to', NUEVA], { url: s.url }).status, 3); s.close();
  const ack = correr(L, ['--acknowledge']);
  assert.equal(ack.status, 0);
  assert.match(ack.stdout, /la cuenta quedó sin hacer/, 'el --acknowledge dice que falta contar');
  // --status sólo mira: no abre la base con la versión nueva
  const st = correr(L, ['--status', '--to', NUEVA], { env: { FAKE_LOSE: '1' } });
  assert.equal(st.status, 3, st.stdout + st.stderr);
  assert.equal(cuenta(L.db), '3', '--status no abrió la base');
  const r = correr(L, ['--to', NUEVA], { env: { FAKE_LOSE: '1' } });
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout, /✓ ya está/);
  assert.match(r.stdout, /BAJÓ LA MEMORIA CONTADA/);
  const bien = lab(); publicar(bien); const s2 = servidor(bien);
  escribirEjecutable(path.join(bien.bin, 'ps'), `#!/bin/sh\nn=$(cat "${n}.b" 2>/dev/null || echo 0); echo $((n+1)) > "${n}.b"\n[ "$n" = 1 ] && printf "  4242 /opt/algo/bin/engram\\n"\nexit 0\n`);
  assert.equal(correr(bien, ['--to', NUEVA], { url: s2.url }).status, 3); s2.close();
  assert.equal(correr(bien, ['--acknowledge']).status, 0);
  const ok = correr(bien, ['--to', NUEVA]);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /memoria contada completa/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(bien.respaldos, respaldos(bien).filter((d) => d !== '.lock')[0], 'backup.json'), 'utf8')).hasta, NUEVA, 'anota a qué versión llevó');
  // un respaldo pendiente de una versión no vale para otra
  const L3 = lab(); publicar(L3); const s3 = servidor(L3);
  escribirEjecutable(path.join(L3.bin, 'ps'), `#!/bin/sh\nn=$(cat "${n}.c" 2>/dev/null || echo 0); echo $((n+1)) > "${n}.c"\n[ "$n" = 1 ] && printf "  4242 /opt/algo/bin/engram\\n"\nexit 0\n`);
  assert.equal(correr(L3, ['--to', NUEVA], { url: s3.url }).status, 3); s3.close();
  assert.equal(correr(L3, ['--acknowledge']).status, 0);
  escribirEjecutable(path.join(L3.bin, 'engram'), engramFalso('9.9.10'));
  const otra = correr(L3, ['--to', '9.9.10']);
  assert.equal(otra.status, 0, otra.stdout + otra.stderr);
  assert.match(otra.stdout, /✓ ya está en la 9\.9\.10/);
  limpiar(L3);
  limpiar(L); limpiar(bien);
});

test('una ejecución cortada ANTES de cambiar nada: la siguiente sigue sola y la vuelta atrás no aparta la memoria nueva', SKIP, () => {
  const cortar = (L, s) => spawnSync(process.execPath, [GUION, '--to', NUEVA], {
    encoding: 'utf8', timeout: 6000, killSignal: 'SIGINT',
    env: { HOME: L.home, PATH: `${L.bin}:/usr/bin:/bin`, TYCON_REPOS_ROOT: L.repos, TYCON_ENGRAM: '1', TYCON_ENGRAM_RELEASES_URL: s.url, LANG: 'en_US.UTF-8' },
  });
  // (a) volver a correrlo: sigue, cuenta lo de ahora (con la memoria guardada después del corte) y termina en ✓
  const L = lab(); publicar(L); const lento = servidor(L, { lento: true });
  cortar(L, lento); lento.close();
  assert.ok(fs.existsSync(alarmaDe(L)), 'el corte deja la alarma');
  assert.equal(version(path.join(L.bin, 'engram')), `engram ${VIEJA}`, 'no cambió nada');
  execFileSync('sqlite3', [L.db, "INSERT INTO observations (sync_id, project) VALUES ('obs-despues','alfa');"]);
  const s = servidor(L);
  const r = correr(L, ['--to', NUEVA], { url: s.url }); s.close();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /se cortó antes de cambiar nada/);
  assert.equal(cuenta(L.db), '4');
  assert.ok(!fs.existsSync(alarmaDe(L)));
  // (b) el «Para volver» de esa alarma: no hay nada que volver, la base no cambia
  const L2 = lab(); publicar(L2); const lento2 = servidor(L2, { lento: true });
  cortar(L2, lento2); lento2.close();
  execFileSync('sqlite3', [L2.db, "INSERT INTO observations (sync_id, project) VALUES ('obs-despues','alfa');"]);
  const dir = path.join(L2.respaldos, respaldos(L2).filter((d) => d !== '.lock')[0]);
  const v = correr(L2, ['--restore', dir]);
  assert.equal(v.status, 0, v.stdout + v.stderr);
  assert.match(v.stdout, /no hay nada que volver/);
  assert.equal(cuenta(L2.db), '4', 'la memoria nueva sigue en la base activa');
  assert.deepEqual(apartes(dir), []);
  assert.ok(!fs.existsSync(alarmaDe(L2)));
  limpiar(L); limpiar(L2);
});

test('la alarma de una ejecución cortada: no se saca si el ejecutable ya cambió, ni con --status, ni si la ejecución sigue viva', SKIP, () => {
  const cortar = (L, s) => spawnSync(process.execPath, [GUION, '--to', NUEVA], {
    encoding: 'utf8', timeout: 6000, killSignal: 'SIGINT',
    env: { HOME: L.home, PATH: `${L.bin}:/usr/bin:/bin`, TYCON_REPOS_ROOT: L.repos, TYCON_ENGRAM: '1', TYCON_ENGRAM_RELEASES_URL: s.url, LANG: 'en_US.UTF-8' },
  });
  // (a) el corte cayó con el ejecutable ya cambiado: la alarma se muestra, no «sigo»
  const L = lab(); publicar(L); const lento = servidor(L, { lento: true });
  cortar(L, lento); lento.close();
  escribirEjecutable(path.join(L.bin, 'engram'), engramFalso(NUEVA));
  const r = correr(L, ['--to', NUEVA]);
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout, /antes de cambiar nada/);
  // (b) --status sólo mira: no saca la alarma ni toca el respaldo
  const L2 = lab(); publicar(L2); const lento2 = servidor(L2, { lento: true });
  cortar(L2, lento2); lento2.close();
  const dir = path.join(L2.respaldos, respaldos(L2).filter((d) => d !== '.lock')[0]);
  const meta = fs.readFileSync(path.join(dir, 'backup.json'), 'utf8');
  const st = correr(L2, ['--status', '--to', NUEVA]);
  assert.match(st.stdout, /se cortó antes de cambiar nada/);
  assert.ok(fs.existsSync(alarmaDe(L2)), '--status no saca la alarma');
  assert.equal(fs.readFileSync(path.join(dir, 'backup.json'), 'utf8'), meta, '--status no reescribe el respaldo');
  // (c) --restore con otra carpeta no dice «nada que volver»
  const otra = correr(L2, ['--restore', path.join(L2.raiz, 'no-existe')]);
  assert.notEqual(otra.status, 0, otra.stdout + otra.stderr);
  assert.doesNotMatch(otra.stdout, /no hay nada que volver/);
  // (d) --acknowledge de esa alarma no pide una cuenta que no existe
  const ack = correr(L2, ['--acknowledge']);
  assert.equal(ack.status, 0, ack.stdout + ack.stderr);
  assert.doesNotMatch(ack.stdout, /la cuenta quedó sin hacer/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'backup.json'), 'utf8')).intento, undefined, 'el intento no queda');
  limpiar(L); limpiar(L2);
});

test('--status al lado de una ejecución que está instalando no le saca la alarma', SKIP, () => {
  const L = lab(); publicar(L); const lento = servidor(L, { lento: true });
  const viva = spawn(process.execPath, [GUION, '--to', NUEVA], {
    stdio: 'ignore',
    env: { HOME: L.home, PATH: `${L.bin}:/usr/bin:/bin`, TYCON_REPOS_ROOT: L.repos, TYCON_ENGRAM: '1', TYCON_ENGRAM_RELEASES_URL: lento.url, LANG: 'en_US.UTF-8' },
  });
  abiertos.add(() => { try { viva.kill('SIGKILL'); } catch (_e) { /* ya terminó */ } });
  // stable-data: el reloj sólo pone un tope a la espera de que la ejecución viva deje su alarma; no se compara ninguna fecha
  const hasta = Date.now() + 15000;
  while (Date.now() < hasta && !fs.existsSync(alarmaDe(L))) execFileSync(process.execPath, ['-e', 'setTimeout(()=>{},100)']);
  assert.ok(fs.existsSync(alarmaDe(L)), 'la ejecución viva puso su alarma');
  correr(L, ['--status', '--to', NUEVA]);
  assert.ok(fs.existsSync(alarmaDe(L)), 'la alarma de la ejecución viva sigue');
  viva.kill('SIGKILL'); lento.close();
  limpiar(L);
});

test('un respaldo al que ya se volvió no queda como cuenta pendiente', SKIP, () => {
  const L = lab(); publicar(L); const s = servidor(L);
  const n = path.join(L.raiz, 'ps.n');
  escribirEjecutable(path.join(L.bin, 'ps'), `#!/bin/sh\nn=$(cat "${n}" 2>/dev/null || echo 0); echo $((n+1)) > "${n}"\n[ "$n" = 1 ] && printf "  4242 /opt/algo/bin/engram\\n"\nexit 0\n`);
  assert.equal(correr(L, ['--to', NUEVA], { url: s.url }).status, 3); s.close();
  const dir = path.join(L.respaldos, respaldos(L).filter((d) => d !== '.lock')[0]);
  assert.equal(correr(L, ['--restore', dir]).status, 0);
  // después, la versión nueva llega por fuera del guion: el respaldo viejo ya se usó, no se cuenta contra él
  escribirEjecutable(path.join(L.bin, 'engram'), engramFalso(NUEVA));
  const r = correr(L, ['--to', NUEVA], { env: { FAKE_LOSE: '1' } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /✓ ya está/);
  limpiar(L);
});

test('con la alarma puesta y engram fuera del PATH, volver a correrlo muestra la alarma', SKIP, () => {
  const L = lab(); publicar(L); const s = servidor(L);
  assert.equal(correr(L, ['--to', NUEVA], { url: s.url, env: { FAKE_LOSE: '1' } }).status, 3); s.close();
  fs.rmSync(path.join(L.bin, 'engram'));
  const r = correr(L, ['--to', NUEVA]);
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.match(r.stdout, /alarma/);
  limpiar(L);
});

test('--restore con el ejecutable del respaldo que dice otro número: no toca la base y dice cómo seguir', SKIP, () => {
  const L = lab(); const dir = actualizado(L);
  escribirEjecutable(path.join(dir, 'engram'), engramFalso('1.19.0'));
  const r = correr(L, ['--restore', dir]);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /dice 1\.19\.0/);
  assert.match(r.stderr, /archivo publicado/, 'dice de dónde sacar el de la versión vieja');
  assert.equal(cuenta(L.db), '4');
  limpiar(L);
});

test('--restore sin permiso para escribir donde vuelve el ejecutable: no toca la base', SKIP, () => {
  const L = lab(); const dir = actualizado(L);
  fs.chmodSync(L.bin, 0o555);
  let r;
  try { r = correr(L, ['--restore', dir]); } finally { fs.chmodSync(L.bin, 0o755); }
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /no puedo escribir/);
  assert.equal(cuenta(L.db), '4');
  assert.deepEqual(apartes(dir), []);
  limpiar(L);
});

test('con engram apagado, --acknowledge saca la alarma', SKIP, () => {
  const L = lab(); publicar(L); const s = servidor(L);
  assert.equal(correr(L, ['--to', NUEVA], { url: s.url, env: { FAKE_LOSE: '1' } }).status, 3); s.close();
  const r = correr(L, ['--acknowledge'], { env: { TYCON_ENGRAM: '0' } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(!fs.existsSync(alarmaDe(L)));
  limpiar(L);
});

test('el aviso de respaldos no manda a borrar uno con una base apartada por una vuelta atrás', SKIP, () => {
  const L = lab(); publicar(L); const s = servidor(L);
  for (const d of ['2026-01-01T00-00-00Z-1.19.0', '2026-02-01T00-00-00Z-1.19.0']) { fs.mkdirSync(path.join(L.respaldos, d, 'replaced-x'), { recursive: true }); fs.writeFileSync(path.join(L.respaldos, d, 'backup.json'), '{}'); }
  const r = correr(L, ['--to', NUEVA], { url: s.url }); s.close();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /2 de ellos guardan una base apartada/);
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

test('T-476: lanzado desde una carpeta con varios repos adentro (la personal), engram corre desde una carpeta vacía y no falla', SKIP, () => {
  const L = lab(); publicar(L); const s = servidor(L);
  fs.mkdirSync(path.join(L.repos, 'repo-beta', '.git'), { recursive: true });
  const tmp = path.join(L.raiz, 'tmp'); fs.mkdirSync(tmp);
  // el doble falla desde ahí, como engram 3: si no fallara, este caso no probaría nada
  const directo = spawnSync(path.join(L.bin, 'engram'), ['stats'], { cwd: L.repos, encoding: 'utf8' });
  assert.equal(directo.status, 1);
  assert.match(directo.stderr, /ambiguous project/);
  const r = correr(L, ['--to', NUEVA], { url: s.url, cwd: L.repos, env: { TMPDIR: tmp } }); s.close();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /✓ engram 9\.9\.9 instalado, con la memoria contada completa/);
  assert.doesNotMatch(r.stdout + r.stderr, /ambiguous/);
  assert.deepEqual(fs.readdirSync(tmp), [], 'la carpeta vacía de engram se borra al salir');
  limpiar(L);
});

test('T-476: con engram apagado en el arnés pero instalado, no actualiza, lo dice y da el comando con TYCON_ENGRAM=1', SKIP, () => {
  const L = lab();
  const r = correr(L, ['--to', NUEVA, '--stop-server'], { env: { TYCON_ENGRAM: '0' } });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /engram está instalado pero el arnés lo tiene apagado/);
  assert.match(r.stdout, /TYCON_ENGRAM=1 node ".*engram-upgrade\.js" --to 9\.9\.9 --stop-server/);
  assert.doesNotMatch(r.stdout, /no hay nada que actualizar/);
  assert.deepEqual(respaldos(L), [], 'apagado no respalda ni instala');
  assert.equal(version(path.join(L.bin, 'engram')), `engram ${VIEJA}`);
  const st = correr(L, ['--status'], { env: { TYCON_ENGRAM: '0' } });
  assert.equal(st.status, 0, st.stdout + st.stderr);
  assert.match(st.stdout, /TYCON_ENGRAM=1 node ".*engram-upgrade\.js" --status/);
  // sin engram ni base sí es cierto que no hay nada que actualizar
  fs.rmSync(path.join(L.bin, 'engram'));
  fs.rmSync(path.dirname(L.db), { recursive: true });
  const nada = correr(L, ['--to', NUEVA], { env: { TYCON_ENGRAM: '0' } });
  assert.equal(nada.status, 0, nada.stdout + nada.stderr);
  assert.match(nada.stdout, /no está instalado en esta máquina y el arnés lo tiene apagado: no hay nada que actualizar/);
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

// ── sqlite3 fuera del PATH del proceso (Windows) ─────────────────────────────────────────────────
// winget deja sqlite3 en su carpeta de paquetes y suma esa carpeta sólo al PATH del usuario, en el registro: un proceso
// abierto desde antes (VS Code, y los ganchos que lanza Claude Code desde ahí) no lo ve. La búsqueda mira también el PATH
// del registro y las carpetas de winget, y usa sólo un binario que arranca. Los dobles son guiones de sh: en Windows, se
// saltea (lo mide la visita a la VM).
const SH_ONLY = { skip: process.platform === 'win32' ? 'los dobles son guiones de sh' : false };
function sqliteLab() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sqlite-outside-'));
  const put = (rel, ok = true) => {
    const p = path.join(root, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, ok ? '#!/bin/sh\necho "3.47.0 2024-10-21 16:30:22"\n' : '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    return p;
  };
  return { root, put, env: { LOCALAPPDATA: path.join(root, 'local'), ProgramFiles: path.join(root, 'pf') }, done: () => borrar(root) };
}
const PKG = path.join('local', 'Microsoft', 'WinGet', 'Packages', 'SQLite.SQLite_Microsoft.Winget.Source_8wekyb3d8bbwe');

test('sqlite3 fuera del PATH: en Windows lo encuentra en la carpeta de paquetes de winget y dice que está afuera', SH_ONLY, () => {
  const { findSqlite } = require(GUION);
  const L = sqliteLab();
  try {
    const bin = L.put(path.join(PKG, 'sqlite3.exe'));
    const r = findSqlite({ isWin: true, env: L.env, whichFn: () => null, regDirs: () => [] });
    assert.deepStrictEqual(r, { bin, outside: true, registry: false }, 'la carpeta de winget no está en el PATH del registro: lo dice');
  } finally { L.done(); }
});

test('sqlite3 fuera del PATH: también en Links de winget, en una subcarpeta del paquete y en el PATH del registro', SH_ONLY, () => {
  const { findSqlite } = require(GUION);
  const L = sqliteLab();
  try {
    const sub = L.put(path.join(PKG, 'sqlite-tools-win-x64-3470000', 'sqlite3.exe'));
    assert.strictEqual(findSqlite({ isWin: true, env: L.env, whichFn: () => null, regDirs: () => [] }).bin, sub, 'una subcarpeta del paquete');
    const links = L.put(path.join('local', 'Microsoft', 'WinGet', 'Links', 'sqlite3.exe'));
    assert.strictEqual(findSqlite({ isWin: true, env: L.env, whichFn: () => null, regDirs: () => [] }).bin, links, 'Links gana: es lo que winget pone en el PATH');
    const maquina = L.put(path.join('pf', 'WinGet', 'Links', 'sqlite3.exe'));
    fs.rmSync(links); fs.rmSync(sub);
    assert.strictEqual(findSqlite({ isWin: true, env: L.env, whichFn: () => null, regDirs: () => [] }).bin, maquina, 'Links de la máquina');
    // el PATH del registro trae variables sin expandir (REG_EXPAND_SZ): %LOCALAPPDATA%, con cualquier mayúscula
    const reg = L.put(path.join('local', 'Programs', 'sqlite', 'sqlite3.exe'));
    const r = findSqlite({ isWin: true, env: L.env, whichFn: () => null, regDirs: () => ['%LocalAppData%' + path.sep + path.join('Programs', 'sqlite'), '"%NO_EXISTE%\\x"', ''] });
    assert.deepStrictEqual(r, { bin: reg, outside: true, registry: true }, 'el PATH del registro va antes que las carpetas de winget');
  } finally { L.done(); }
});

test('sqlite3 fuera del PATH: uno que no arranca no sirve; el del PATH del proceso gana; fuera de Windows no se busca afuera', SH_ONLY, () => {
  const { findSqlite } = require(GUION);
  const L = sqliteLab();
  try {
    L.put(path.join('local', 'Microsoft', 'WinGet', 'Links', 'sqlite3.exe'), false);
    assert.strictEqual(findSqlite({ isWin: true, env: L.env, whichFn: () => null, regDirs: () => [] }), null, 'un sqlite3 que no arranca es como ninguno');
    const bueno = L.put(path.join(PKG, 'sqlite3.exe'));
    assert.strictEqual(findSqlite({ isWin: true, env: L.env, whichFn: () => null, regDirs: () => [] }).bin, bueno, 'sigue buscando después del que no arranca');
    const enPath = L.put(path.join('bin', 'sqlite3'));
    assert.deepStrictEqual(findSqlite({ isWin: true, env: L.env, whichFn: () => enPath, regDirs: () => [] }), { bin: enPath, outside: false, registry: true });
    assert.strictEqual(findSqlite({ isWin: false, env: L.env, whichFn: () => null, regDirs: () => { throw new Error('fuera de Windows no lee el registro'); } }), null);
    // en Windows, del PATH sólo el .exe: un sqlite3.cmd se lanzaría por la consola, que parte el SQL en los espacios
    const pedidos = [];
    findSqlite({ isWin: true, env: L.env, whichFn: (n) => { pedidos.push(n); return null; }, regDirs: () => [] });
    assert.deepStrictEqual(pedidos, ['sqlite3.exe']);
  } finally { L.done(); }
});

test('el PATH del registro: se leen las dos líneas que escribe PowerShell en UTF-8, con tildes y sin vacíos', () => {
  const { parsePathLines } = require(GUION);
  const salida = 'C:\\Users\\José\\scoop\\shims;C:\\Users\\José\\AppData\\Local\\Microsoft\\WinGet\\Packages\\SQLite.SQLite_x\\;\r\nC:\\Windows\\system32;;C:\\Windows\r\n';
  assert.deepStrictEqual(parsePathLines(salida), ['C:\\Users\\José\\scoop\\shims', 'C:\\Users\\José\\AppData\\Local\\Microsoft\\WinGet\\Packages\\SQLite.SQLite_x\\', 'C:\\Windows\\system32', 'C:\\Windows']);
  assert.deepStrictEqual(parsePathLines('\r\n'), [], 'un PATH de usuario vacío');
  assert.deepStrictEqual(parsePathLines(''), []);
});

test('el PATH del registro: si PowerShell no puede, reg query; si ninguno puede, «no sé» (null), no «vacío»', () => {
  const { registryPathDirs } = require(GUION);
  const llamadas = [];
  const fake = (respuestas) => (cmd, args) => { llamadas.push(path.basename(cmd)); return respuestas[path.basename(cmd)] || { status: 1, stdout: '' }; };
  const ok = registryPathDirs({ systemRoot: '/win', runFn: fake({ 'powershell.exe': { status: 0, stdout: 'C:\\u;C:\\v\r\nC:\\m\r\n' } }) });
  assert.deepStrictEqual(ok, ['C:\\u', 'C:\\v', 'C:\\m']);
  llamadas.length = 0;
  const porReg = registryPathDirs({ systemRoot: '/win', runFn: fake({ 'reg.exe': { status: 0, stdout: '    Path    REG_EXPAND_SZ    C:\\scoop\\shims;C:\\x\r\n' } }) });
  assert.deepStrictEqual(llamadas, ['powershell.exe', 'reg.exe', 'reg.exe'], 'PowerShell restringido: sigue con reg query, las dos claves');
  assert.deepStrictEqual(porReg, ['C:\\scoop\\shims', 'C:\\x', 'C:\\scoop\\shims', 'C:\\x']);
  assert.strictEqual(registryPathDirs({ systemRoot: '/win', runFn: fake({}) }), null, 'sin poder leerlo: null, no una lista vacía');
});

test('sqlite3 fuera del PATH: sin poder leer el PATH del registro, el aviso no afirma que no está en ninguno', SH_ONLY, () => {
  const { findSqlite } = require(GUION);
  const L = sqliteLab();
  try {
    const bin = L.put(path.join(PKG, 'sqlite3.exe'));
    assert.deepStrictEqual(findSqlite({ isWin: true, env: L.env, whichFn: () => null, regDirs: () => null }), { bin, outside: true, registry: null });
    assert.deepStrictEqual(findSqlite({ isWin: true, env: L.env, whichFn: () => null, regDirs: () => { throw new Error('x'); } }), { bin, outside: true, registry: null });
    const src = fs.readFileSync(GUION, 'utf8');
    assert.match(src, /no pude leer el PATH del usuario/, 'el aviso de «no sé»');
  } finally { L.done(); }
});
