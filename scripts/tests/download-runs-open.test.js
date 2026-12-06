'use strict';
// download-runs-open.test.js — la bajada trae las corridas en curso de cada máquina y deja cómo le fue (T-501).
//
// El aviso de «hay lugar» no ofrece una historia que otra máquina está corriendo: lo lee del espejo del buzón
// (`<maquina>/en-curso/`). Y si la última bajada no anduvo, lo dice: para eso la bajada deja `.ultima-bajada.json` en
// el espejo, con la hora, el código, el estado y si leyó entero.
// Sin red: el almacén es falso y todo pasa en una carpeta temporal.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const B = require('../metrics/download-runs.js');

const MAQ = 'maq-prueba-0a1b2c3d';

function carpeta(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bajada-en-curso-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

/** Un almacén falso con estos archivos de MAQ (nombre → cuerpo); `listar` puede contestar otra cosa. */
function almacen(archivos, { listar } = {}) {
  const blobs = Object.entries(archivos).map(([n, c]) => ({ nombre: `${MAQ}/${n}`, largo: c.length, md5: crypto.createHash('md5').update(c).digest('base64'),
    etag: 'x', creado: Date.parse('2026-12-05T10:00:00Z'), modificado: Date.parse('2026-12-05T10:00:00Z') }));
  return {
    destino: 'falso/buzon',
    listar: async () => (listar ? listar() : { blobs }),
    leer: async (nombre) => {
      const c = archivos[nombre.split('/').slice(1).join('/')];
      return c ? { status: 200, cuerpo: c, cabeceras: {} } : { status: 404, cuerpo: Buffer.alloc(0), cabeceras: {} };
    },
  };
}
const doc = (startedAt, extra = {}) => Buffer.from(JSON.stringify({ archivedAt: null, enCurso: true, marker: { storyId: '8.342', storyPath: '/x/story-8.342.md', startedAt, ...extra } }));
const marca = (dir) => JSON.parse(fs.readFileSync(path.join(dir, '.ultima-bajada.json'), 'utf8'));

// 🔴 Falla con: una corrida en curso que la bajada ignora (el aviso no la ve), una versión vieja que gana a la nueva, o
// una pasada que no deja cómo le fue.
test('T1 Bajada_EnCurso_LaMasNueva_YLaMarca @T-501', async (t) => {
  const dir = path.join(carpeta(t), 'buzon');
  const vieja = doc('2026-12-05T10:00:00.000Z');
  const nueva = doc('2026-12-05T10:00:00.000Z', { sessionId: 's-2' });
  const a = almacen({
    'en-curso/8.342-20261205100000.json': vieja,
    'en-curso/v20261205T110000000Z/8.342-20261205100000.json': nueva,
    '8.339-2026-12-04T1000.json': Buffer.from(JSON.stringify({ archivedAt: '2026-12-04T10:00:00.000Z', marker: { storyId: '8.339' } })),
  });
  const { codigo, res } = await B.bajar({ almacen: a, dir, budgetMs: 20000, log: () => {}, dejarMarca: true });
  assert.strictEqual(codigo, 0, JSON.stringify(res));
  assert.deepStrictEqual(fs.readFileSync(path.join(dir, MAQ, 'en-curso', '8.342-20261205100000.json')), nueva, 'la versión más nueva');
  assert.ok(!res.ignorados_nombres.some((n) => /en-curso/.test(n)), JSON.stringify(res.ignorados_nombres));
  const m = marca(dir);
  assert.strictEqual(m.codigo, 0);
  assert.strictEqual(m.completo, true);
  assert.strictEqual(m.estado, res.estado);
  assert.ok(Number.isFinite(Date.parse(m.at)), JSON.stringify(m));
  // la poda del espejo no se lleva la carpeta de las corridas en curso
  await B.bajar({ almacen: a, dir, budgetMs: 20000, log: () => {}, dejarMarca: true });
  assert.ok(fs.existsSync(path.join(dir, MAQ, 'en-curso', '8.342-20261205100000.json')));
});

// 🔴 Falla con: una bajada que no anduvo y no lo deja dicho (el aviso confiaría en un espejo viejo), o que crea la
// carpeta del espejo en una máquina que nunca bajó (en la máquina de otro, la bajada no hace nada).
test('T2 Bajada_QueNoAnduvo_DejaLaMarca @T-501', async (t) => {
  const dir = path.join(carpeta(t), 'buzon');
  const sinPermiso = () => ({ permiso: true, motivo: 'sin el rol de lectura' });
  await B.bajar({ almacen: almacen({}, { listar: sinPermiso }), dir, budgetMs: 20000, log: () => {}, dejarMarca: true });
  assert.ok(!fs.existsSync(dir), 'sin espejo de antes, no crea la carpeta ni deja marca');
  // una máquina que ya bajó alguna vez: su espejo existe
  fs.mkdirSync(dir, { recursive: true });
  for (const [nombre, listar, estado] of [
    ['sin permiso', () => ({ permiso: true, motivo: 'sin el rol de lectura' }), 'sin_permiso'],
    ['servicio', () => ({ estado: 'servicio_fallo', motivo: 'el buzón contestó 500' }), 'servicio_fallo'],
  ]) {
    const { res } = await B.bajar({ almacen: almacen({}, { listar }), dir, budgetMs: 20000, log: () => {}, dejarMarca: true });
    const m = marca(dir);
    assert.strictEqual(m.estado, estado, `${nombre}: ${JSON.stringify(m)} ${JSON.stringify(res)}`);
    assert.strictEqual(m.completo, false, nombre);
  }
});
