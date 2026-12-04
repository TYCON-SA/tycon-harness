'use strict';
// prod-guard-origin.test.js — el origen fijado del freno de producción, en el reporte de cada máquina y en el tablero.
//
// El freno de producción se instala con sudo y fija en /opt/tycon/production/trusted-origin.json el repo del que se
// instaló. El origen viejo (el de una mudanza de origin-moves.json) se retira del instalador cuando ninguna máquina lo tenga fijado, y
// hasta ahora ninguna lo reportaba. Cada máquina lo suma a la cobertura diaria que sube al buzón (`prod_origin`), el
// reductor lo junta y el tablero dice cuántas siguen en el origen viejo, cuáles, y las que no lo dijeron.
// Sin red y en carpetas temporales: nunca lee /opt/tycon de la máquina que corre la prueba.
// Correr: cd scripts/tests && HOME=$(mktemp -d) node --test prod-guard-origin.test.js < /dev/null

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const UR = require(path.join(ROOT, 'scripts', 'metrics', 'upload-runs.js'));
const RED = require(path.join(ROOT, 'scripts', 'nightly', 'dashboard', 'reducer.js'));
const DASH = require(path.join(ROOT, 'scripts', 'nightly', 'dashboard', 'dashboard.js'));

function tmp(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'prod-origin-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

/** Una carpeta del freno de juguete, con su origen fijado (`json`) en el nombre de hoy o en el viejo. */
function freno(t, json, { viejo = false } = {}) {
  const raiz = path.join(tmp(t), 'opt-tycon');
  const dir = path.join(raiz, viejo ? 'produccion' : 'production');
  fs.mkdirSync(dir, { recursive: true });
  if (json !== undefined) fs.writeFileSync(path.join(dir, viejo ? 'origen-de-confianza.json' : 'trusted-origin.json'), typeof json === 'string' ? json : JSON.stringify(json));
  return raiz;
}

/** Una lista de mudanzas de juguete, con la forma de scripts/production/origin-moves.json. */
function mudanzas(t) {
  const f = path.join(tmp(t), 'origin-moves.json');
  fs.writeFileSync(f, JSON.stringify({ moves: [{ from: { ruta: 'proyecto/_git/arnes' }, to: { repo: 'dueno/arnes' }, message: 'x' }] }));
  return f;
}

// 🔴 Falla con: la función no existe (nadie reportaba el origen), o un origen que se reporta mal.
test('T1 ProdOrigin_ClassifiesTheFixedOrigin — el de hoy, el viejo, otro, sin freno y no medido', (t) => {
  const M = mudanzas(t);
  const hoy = { url: 'https://sitio-nuevo.example/dueno/arnes', org: 'x', repo: 'dueno/arnes' };
  assert.deepStrictEqual(UR.prodOriginForMailbox(freno(t, hoy), M), { origin: 'actual' });
  // sin «repo», alcanza con que la ruta de la URL sea el destino
  assert.deepStrictEqual(UR.prodOriginForMailbox(freno(t, { url: 'https://sitio-nuevo.example/dueno/arnes.git', org: 'x' }), M), { origin: 'actual' });
  const viejo = { url: 'https://sitio-viejo.example/acme/proyecto/_git/arnes', org: 'https://sitio-viejo.example/acme' };
  assert.deepStrictEqual(UR.prodOriginForMailbox(freno(t, viejo), M), { origin: 'viejo' });
  // el nombre viejo del archivo también vale: el instalador lo sigue leyendo
  assert.deepStrictEqual(UR.prodOriginForMailbox(freno(t, viejo, { viejo: true }), M), { origin: 'viejo' });
  assert.deepStrictEqual(UR.prodOriginForMailbox(freno(t, { url: 'https://otro.example/x/y', org: 'z' }), M), { origin: 'otro' });
  // con la lista real del arnés también clasifica (la que lee el instalador)
  const real = UR.prodOriginForMailbox(freno(t, { url: 'https://otro.example/x/y', org: 'z' }));
  assert.deepStrictEqual(real, { origin: 'otro' });
  // sin la carpeta del freno: la máquina no lo tiene
  const sin = UR.prodOriginForMailbox(path.join(tmp(t), 'no-existe'), M);
  assert.strictEqual(sin.status, 'no_aplica');
  assert.ok(sin.reason);
  // con la carpeta y sin origen, con uno ilegible, o sin la lista de mudanzas: no medido, con motivo, nunca null
  const casos = [[freno(t, undefined), M], [freno(t, '{roto'), M], [freno(t, '[1]'), M], [freno(t, hoy), path.join(tmp(t), 'no-hay.json')]];
  for (const [raiz, lista] of casos) {
    const r = UR.prodOriginForMailbox(raiz, lista);
    assert.strictEqual(r.status, 'no_medido', JSON.stringify(r));
    assert.ok(r.reason && !r.reason.includes(raiz), 'con motivo y sin la ruta');
  }
});

// 🔴 Falla con: una URL con credencial que viaja al buzón.
test('T2 ProdOrigin_NeverCarriesTheUrl — lo reportado no trae la URL, el usuario ni la organización', (t) => {
  const r = UR.prodOriginForMailbox(freno(t, { url: 'https://persona:clave@sitio-viejo.example/acme/proyecto/_git/arnes', org: 'https://sitio-viejo.example/acme' }), mudanzas(t));
  assert.deepStrictEqual(r, { origin: 'viejo' });
  const texto = JSON.stringify(r);
  for (const no of ['persona', 'clave', 'acme', 'http']) assert.ok(!texto.includes(no), `no viaja «${no}»: ${texto}`);
});

// 🔴 Falla con: la cobertura diaria sin el origen del freno.
test('T3 Coverage_CarriesProdOrigin — la cobertura que sube al buzón lo declara', (t) => {
  const d = tmp(t);
  const origen = path.join(d, 'pipeline');
  fs.mkdirSync(origen);
  fs.writeFileSync(path.join(origen, 'gates.log'), '{}\n');
  const destino = path.join(d, 'registros-buzon');
  const prodRoot = freno(t, { url: 'https://otro.example/x/y', org: 'z' });
  const r = UR.prepararRegistros({ origen, destino, hoy: '2026-12-04', prodRoot });
  assert.strictEqual(r.estado, 'preparado', JSON.stringify(r));
  const c = JSON.parse(fs.readFileSync(path.join(destino, 'cobertura.json'), 'utf8'));
  assert.deepStrictEqual(c.prod_origin, { origin: 'otro' });
});

// 🔴 Falla con: el reductor que no valida lo que declaró la máquina, o que cuenta «no dijo» como «el origen de hoy».
test('T4 Reducer_ValidatesAndCounts — cada máquina en su grupo; lo que no se dijo, sin medir', () => {
  const v = RED.origenDelFrenoValido;
  for (const o of ['actual', 'viejo', 'otro']) assert.deepStrictEqual(v({ origin: o }), { estado: o });
  assert.deepStrictEqual(v({ status: 'no_aplica', reason: 'x' }), { estado: 'sin_freno' });
  for (const x of [undefined, null, { status: 'no_medido' }, { origin: 'raro' }, 'texto', []]) assert.deepStrictEqual(v(x), { estado: 'no_medido' }, JSON.stringify(x));
  const maquinas = new Map([
    ['a', { origenFreno: { estado: 'actual' } }],
    ['b', { origenFreno: { estado: 'viejo' } }],
    ['c', { origenFreno: { estado: 'otro' } }],
    ['d', { origenFreno: { estado: 'sin_freno' } }],
    ['e', { origenFreno: { estado: 'no_medido' } }],
    ['f', {}],
  ]);
  assert.deepStrictEqual(RED.contarOrigenesDelFreno(maquinas, ['a', 'b', 'c', 'd', 'e', 'f']), {
    actual: ['a'], viejo: ['b'], otro: ['c'], sin_freno: 1, no_medidas: ['e', 'f'],
  });
});

// 🔴 Falla con: la ficha que no existe, o que dice «ninguna» sin que ninguna máquina lo haya dicho.
test('T5 Card_SaysWhoIsOnTheOldOrigin — cuántas siguen en el origen viejo, cuáles, y las sin medir', () => {
  const f = DASH.fichaOrigenDelFreno;
  const conViejas = f({ actual: ['a'], viejo: ['b'], otro: ['c'], sin_freno: 1, no_medidas: ['e'] });
  assert.strictEqual(conViejas.estado, 'medido', JSON.stringify(conViejas));
  assert.strictEqual(conViejas.valor, 2, 'b en el origen viejo y c en otro');
  assert.match(conViejas.detalle, /en el origen de hoy: 1/);
  assert.match(conViejas.detalle, /b/);
  assert.match(conViejas.detalle, /c/);
  assert.match(conViejas.detalle, /sin medir: e/);
  const ninguna = f({ actual: ['a', 'b'], viejo: [], otro: [], sin_freno: 2, no_medidas: [] });
  assert.strictEqual(ninguna.valor, 0);
  assert.match(ninguna.detalle, /ninguna/);
  // ninguna máquina lo dijo (todas con un arnés anterior): no medida, nunca 0
  assert.notStrictEqual(f({ actual: [], viejo: [], otro: [], sin_freno: 0, no_medidas: ['a', 'b'] }).estado, 'medido');
  assert.notStrictEqual(f(undefined).estado, 'medido');
});

// 🔴 Falla con: la tarjeta del sitio sin declarar, sin sus textos, o fuera de la lista de fichas que se pueden apagar.
test('T6 Site_DeclaresTheCard — la tarjeta, sus textos en los dos idiomas y la lista de fichas', () => {
  const cards = fs.readFileSync(path.join(ROOT, 'scripts', 'site', 'tabs', 'cards.js'), 'utf8');
  assert.match(cards, /id: 'origen_freno'/);
  const T = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  const textos = T.TEXTOS || T.TEXTS || T;
  for (const k of ['ficha.origen_freno.titulo', 'ficha.origen_freno.paraQue']) {
    const s = JSON.stringify(textos[k] || fs.readFileSync(path.join(ROOT, 'scripts', 'site', 'texts.js'), 'utf8').includes(`'${k}'`));
    assert.ok(s && s !== 'false', `${k} está en texts.js`);
  }
  assert.match(fs.readFileSync(path.join(ROOT, 'scripts', 'lib', 'operations-config.js'), 'utf8'), /'origen_freno'/);
});
