'use strict';
/**
 * upload-runs-open.test.js — las corridas EN CURSO de la máquina suben al buzón (T-501).
 *
 * Sin una corrida abierta en el buzón, otra máquina ofrece su historia como libre en el aviso de «hay lugar». Cada
 * marcador vivo (`active/`, al lado del registro de corridas) sube a `<maquina>/en-curso/<historia>-<arranque>.json`,
 * con sólo lo que ya sube el cierre de esa corrida: la historia, su archivo, el repo, la sesión y el arranque.
 *
 * Sin red: el buzón es un servidor HTTP local que guarda lo que le suben y anota cada pedido. HOME temporal, y la
 * configuración, el registro de corridas, el de subidas y el nombre de la máquina, fabricados por variable.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');

const SUBIR = path.join(__dirname, '..', 'metrics', 'upload-runs.js');
// la firma de mentira va aparte: pegada a su parámetro, la línea tendría la forma de una llave de Azure Storage
const FAKE_SIGNATURE = 'FIRMA%2Bdeprueba%3D';

function tmp(t, pre) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), pre)));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

/** El buzón de mentira: guarda cada PUT en `blobs/` (con «sólo crear», como Azure) y anota los pedidos. */
function buzon(t, dir) {
  const pedidos = [];
  const srv = http.createServer((req, res) => {
    const trozos = [];
    req.on('data', (c) => trozos.push(c));
    req.on('end', () => {
      const ruta = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      const cuerpo = Buffer.concat(trozos);
      pedidos.push({ metodo: req.method, ruta, inm: req.headers['if-none-match'] || null });
      if (req.method !== 'PUT') { res.writeHead(403); res.end('<Error><Code>AuthorizationPermissionMismatch</Code></Error>'); return; }
      const destino = path.join(dir, 'blobs', ruta);
      if (fs.existsSync(destino)) { res.writeHead(409); res.end('<?xml version="1.0"?><Error><Code>BlobAlreadyExists</Code></Error>'); return; }
      fs.mkdirSync(path.dirname(destino), { recursive: true });
      fs.writeFileSync(destino, cuerpo);
      res.writeHead(201, { 'content-md5': crypto.createHash('md5').update(cuerpo).digest('base64') });
      res.end();
    });
  });
  t.after(() => srv.close());
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${srv.address().port}`, pedidos })));
}

/** Un caso: la carpeta con su registro de corridas (`h/`, con un cierre), `active/` vacía, la llave y el HOME. */
function caso(t) {
  const c = tmp(t, 't501-subida-');
  fs.mkdirSync(path.join(c, 'h'), { recursive: true });
  fs.mkdirSync(path.join(c, 'active'), { recursive: true });
  fs.mkdirSync(path.join(c, 'home'), { recursive: true });
  fs.writeFileSync(path.join(c, 'h', '6.1-2026-10-01T0900.json'), '{"archivedAt":"2026-10-01T09:00:00.000Z","marker":{"storyId":"6.1","sessionId":"sid-6.1"}}\n');
  fs.writeFileSync(path.join(c, 'cfg.json'), JSON.stringify({ cuenta: 'cuentadeprueba', contenedor: 'corridas', tenant: '00000000-0000-0000-0000-000000000000',
    politica: 'subida-prueba', vence: '2099-01-01', sas: `sv=2022-11-02&si=subida-prueba&sr=c&spr=https&sig=${FAKE_SIGNATURE}` }));
  return c;
}

/** Corre la subida del caso contra el buzón: `{ rc, out, err }`. */
function subir(c, url) {
  const env = { ...process.env, HOME: path.join(c, 'home'), USERPROFILE: path.join(c, 'home'), TYCON_MAILBOX: '1', TYCON_MAILBOX_JSON: path.join(c, 'cfg.json'),
    TYCON_MAILBOX_URL_BASE: url, TYCON_TIMING_HISTORY: path.join(c, 'h'), TYCON_UPLOADS_LOG: path.join(c, 'estado', 'mailbox-uploads.json'), TYCON_MACHINE: 'maq-a' };
  for (const k of ['TF_BUILD', 'TYCON_MERGES_DIR', 'TYCON_LOGS_DIR']) delete env[k];
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [SUBIR, '--json'], { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('close', (rc) => resolve({ rc, out, err }));
  });
}

const ABIERTA = {
  storyId: '8.339', storyPath: '/x/specs/story-8.339-algo.md', repoPath: '/x/repo', sessionId: 's-abierta', startedAt: '2026-12-05T10:00:00.000Z',
  stepsCompleted: ['start'], planApproval: { quote: 'texto del dueño' }, lastTouch: '2026-12-05T10:30:00.000Z',
};
const BLOB = '/corridas/maq-a/en-curso/8.339-20261205100000.json';

// 🔴 Falla con: una corrida abierta que no sube (otra máquina ofrece su historia como libre), o que sube con campos que
// un cierre no manda (la aprobación del plan, los pasos, el último toque), o un marcador sin historia que sube.
test('UploadRuns_OpenRun_UploadsOnlyClosedFields (T1) @T-501', async (t) => {
  const c = caso(t);
  const b = await buzon(t, c);
  fs.writeFileSync(path.join(c, 'active', 's-abierta.json'), JSON.stringify(ABIERTA));
  fs.writeFileSync(path.join(c, 'active', 's-sin-historia.json'), JSON.stringify({ sessionId: 's-sin-historia', startedAt: '2026-12-05T10:00:00.000Z' }));
  const r = await subir(c, b.url);
  assert.strictEqual(r.rc, 0, r.err);
  const ec = b.pedidos.filter((p) => p.ruta.includes('/en-curso/'));
  assert.deepStrictEqual(ec.map((p) => p.ruta), [BLOB], JSON.stringify(b.pedidos));
  assert.ok(ec.every((p) => p.metodo === 'PUT' && p.inm === '*'), JSON.stringify(ec));
  const d = JSON.parse(fs.readFileSync(path.join(c, 'blobs', BLOB), 'utf8'));
  assert.strictEqual(d.enCurso, true);
  assert.strictEqual(d.archivedAt, null);
  assert.deepStrictEqual(Object.keys(d.marker).sort(), ['repoPath', 'sessionId', 'startedAt', 'storyId', 'storyPath']);
  assert.strictEqual(d.marker.storyId, '8.339');
  assert.strictEqual(d.marker.storyPath, ABIERTA.storyPath);
  assert.ok(Object.keys(d).every((k) => ['archivedAt', 'enCurso', 'marker', 'repo'].includes(k)), JSON.stringify(d));
});

// 🔴 Falla con: una corrida abierta que vuelve a subir en cada pasada, o un archivo local que queda después de cerrarla.
test('UploadRuns_OpenRun_OnceAndCleanedOnClose (T2) @T-501', async (t) => {
  const c = caso(t);
  const b = await buzon(t, c);
  fs.writeFileSync(path.join(c, 'active', 's-abierta.json'), JSON.stringify(ABIERTA));
  assert.strictEqual((await subir(c, b.url)).rc, 0);
  const antes = b.pedidos.length;
  // el último toque cambia en cada paso de la corrida: no es motivo para volver a subirla
  fs.writeFileSync(path.join(c, 'active', 's-abierta.json'), JSON.stringify({ ...ABIERTA, lastTouch: '2026-12-05T11:00:00.000Z' }));
  const r2 = await subir(c, b.url);
  assert.strictEqual(r2.rc, 0, r2.err);
  assert.strictEqual(b.pedidos.length, antes, `la segunda pasada subió: ${JSON.stringify(b.pedidos.slice(antes))}`);
  fs.rmSync(path.join(c, 'active', 's-abierta.json'));
  const r3 = await subir(c, b.url);
  assert.strictEqual(r3.rc, 0, r3.err);
  assert.strictEqual(b.pedidos.length, antes, 'cerrada la corrida, no sube nada nuevo');
  assert.ok(!fs.existsSync(path.join(c, 'en-curso-buzon', '8.339-20261205100000.json')), 'el archivo local se borra al cerrar');
});
