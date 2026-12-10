'use strict';
// download-runs-cut.test.js — la bajada del buzón que corta por su tope lo dice y no sale 0.
//
// 🔴 Falla con: salir 0 con `estado: bajado` y sin motivo cuando la pasada corta en su tope de tiempo con archivos
// pendientes. La pasada cortada trae su motivo (cuántos faltan y que la siguiente sigue) y la línea de comandos sale 3;
// la pasada siguiente baja lo que falta y sale 0, entera.
// Sin red: el almacén es falso y todo pasa en una carpeta temporal.
// stable-data: el reloj se usa sólo para que la pasada corte por tiempo, nunca como fecha.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const B = require('../metrics/download-runs.js');

const MAQ = 'maq-prueba-0a1b2c3d';

function carpeta(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bajada-cortada-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

/** Un almacén falso con tres volcados; el listado tarda `demoraLista` ms, para que un tope chico corte antes del primero. */
function almacen(demoraLista) {
  const cuerpos = {};
  for (const n of ['2.1-2026-11-20T1210.json', '2.2-2026-11-20T1310.json', '2.3-2026-11-20T1410.json']) cuerpos[n] = Buffer.from(JSON.stringify({ story: n.slice(0, 3) }));
  const blobs = Object.entries(cuerpos).map(([n, c]) => ({ nombre: `${MAQ}/${n}`, largo: c.length, md5: crypto.createHash('md5').update(c).digest('base64'), etag: n, creado: Date.parse('2026-11-20T10:00:00Z'), modificado: Date.parse('2026-11-20T10:00:00Z') }));
  return {
    destino: 'falso/buzon',
    listar: async () => { await new Promise((r) => setTimeout(r, demoraLista)); return { blobs }; },
    leer: async (nombre) => {
      const c = cuerpos[nombre.split('/').slice(1).join('/')];
      return c ? { status: 200, cuerpo: c, cabeceras: {} } : { status: 404, cuerpo: Buffer.alloc(0), cabeceras: {} };
    },
  };
}

test('K1 PasadaCortadaPorTiempo_DiceElMotivo_YSaleTres', async (t) => {
  const dir = path.join(carpeta(t), 'buzon');
  const { codigo, res } = await B.bajar({ almacen: almacen(30), dir, budgetMs: 1, log: () => {} });
  assert.strictEqual(res.completo, false);
  assert.strictEqual(res.sin_tiempo, 3, 'los tres quedaron pendientes');
  assert.match(String(res.motivo), /cortó en su tope de tiempo/, `motivo: ${res.motivo}`);
  assert.match(String(res.motivo), /3 archivo\(s\) pendiente\(s\)/);
  assert.match(String(res.motivo), /la pasada siguiente sigue/);
  assert.strictEqual(B.codigoDeSalida(codigo, res), 3, 'la línea de comandos no sale 0 con una pasada a medias');
});

test('K2 LaPasadaSiguiente_BajaLoQueFaltaba_YSaleCero', async (t) => {
  const dir = path.join(carpeta(t), 'buzon');
  await B.bajar({ almacen: almacen(30), dir, budgetMs: 1, log: () => {} });
  const { codigo, res } = await B.bajar({ almacen: almacen(0), dir, budgetMs: 20000, log: () => {} });
  assert.strictEqual(res.completo, true, JSON.stringify(res));
  assert.strictEqual(res.bajados, 3);
  assert.strictEqual(res.motivo, null);
  assert.strictEqual(B.codigoDeSalida(codigo, res), 0);
});

test('K3 CodigoDeSalida_SoloLaPasadaCortadaCambia', () => {
  assert.strictEqual(B.codigoDeSalida(0, { completo: true, sin_tiempo: 0 }), 0, 'entera');
  assert.strictEqual(B.codigoDeSalida(0, { completo: false, sin_tiempo: 0, estado: 'sin_az' }), 0, 'la máquina que no puede leer el buzón sigue saliendo 0');
  assert.strictEqual(B.codigoDeSalida(1, { completo: false, sin_tiempo: 4 }), 1, 'una falla sigue siendo 1');
  assert.strictEqual(B.codigoDeSalida(0, { completo: false, sin_tiempo: 4, por_tope: 4 }), 3, 'el tope de conversaciones también deja trabajo para la siguiente');
});
