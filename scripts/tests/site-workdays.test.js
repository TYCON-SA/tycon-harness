'use strict';
/**
 * site-workdays.test.js — los días de horas y tokens en el sitio: la bajada del buzón al espejo (por el camino real del
 * sitio, `cloud/azure.js bajarBuzon` → `bajar()`), la tabla de la pestaña «Horas y tokens» (scripts/site/tabs/workdays.js),
 * quién la ve, el modo demostración, el inglés y la guía. T25 a T35, E1 y E2.
 *
 * Sin red: el buzón es uno de mentira local (scripts/tests/lib/site-harness.js). Las máquinas son inventadas
 * (`maquina-a`, `maquina-b`, `maquina-c`). E1 y E2 corren en un navegador de verdad, el Chromium fijo del arnés
 * (scripts/lib/pinned-playwright.js); sin él se saltean con constancia, salvo con la llave exigente (E2E_REQUIRED=1).
 *
 * stable-data: los días son fechas fijas; el «ayer» del sitio se inyecta.
 *
 * Correr: node --test scripts/tests/site-workdays.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const SITE = path.join(ROOT, 'scripts', 'site');
const H = require('./lib/site-harness.js');
const NA = require('./lib/no-access.js');
const WD = () => require(path.join(SITE, 'tabs', 'workdays.js'));

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5 }); });
const tmp = (p) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); dirs.push(d); return d; };

const dia = (d, { arnes = 3600, sesion = 5400, sesiones = 2, lectura = 1000, escritura = 200, cache = 50000, horas, tokens } = {}) => ({
  v: 1, dia: d, tz: '-03:00',
  horas: horas || { arnes_segundos: arnes, sesion_segundos: sesion, sesiones, medido: true },
  tokens: tokens || { lectura, escritura, cache, medido: true },
});
function espejo(maquinas) {
  const dir = tmp('espejo-jornadas-');
  for (const [maq, dias] of Object.entries(maquinas)) {
    fs.mkdirSync(path.join(dir, maq, 'jornadas'), { recursive: true });
    for (const [d, contenido] of Object.entries(dias)) fs.writeFileSync(path.join(dir, maq, 'jornadas', `${d}.json`), typeof contenido === 'string' ? contenido : JSON.stringify(contenido));
  }
  return dir;
}
const DIAS5 = ['2026-11-05', '2026-11-06', '2026-11-07', '2026-11-08', '2026-11-09'];

test('T25 Sitio_Bajada_TraeLosDias @story-8.209 @ac-15', async () => {
  const viejo = JSON.stringify(dia('2026-11-09', { arnes: 60 }));
  const nuevo = JSON.stringify(dia('2026-11-09', { arnes: 120 }));
  const buzon = await H.arrancarBuzon({ blobs: {
    'maquina-a/jornadas/v20261110T120000000Z/2026-11-09.json': viejo,
    'maquina-a/jornadas/v20261110T130000000Z/2026-11-09.json': nuevo,
  } });
  try {
    const { bajar } = require(path.join(ROOT, 'scripts', 'metrics', 'download-runs.js'));
    const directo = tmp('bajada-directa-');
    await bajar({ cuenta: 'cuentax', contenedor: 'runs', credencial: { sas: H.sas() }, urlBase: buzon.base, dir: directo, budgetMs: 60000, jornadas: true });
    assert.strictEqual(fs.readFileSync(path.join(directo, 'maquina-a', 'jornadas', '2026-11-09.json'), 'utf8'), nuevo, 'la versión más nueva');
    // el camino del sitio: la opción no se pierde en cloud/azure.js
    const { bajarBuzon } = require(path.join(SITE, 'cloud', 'azure.js'));
    const delSitio = tmp('bajada-sitio-');
    await bajarBuzon({ cuenta: 'cuentax', contenedor: 'runs', credencial: { sas: H.sas() }, urlBase: buzon.base, dir: delSitio, budgetMs: 60000, jornadas: true });
    assert.strictEqual(fs.readFileSync(path.join(delSitio, 'maquina-a', 'jornadas', '2026-11-09.json'), 'utf8'), nuevo);
    // sin la opción no se bajan
    const sin = tmp('bajada-sin-');
    await bajar({ cuenta: 'cuentax', contenedor: 'runs', credencial: { sas: H.sas() }, urlBase: buzon.base, dir: sin, budgetMs: 60000 });
    assert.ok(!fs.existsSync(path.join(sin, 'maquina-a', 'jornadas')));
  } finally { await buzon.cerrar(); }
});

test('T26 Sitio_Tabla_DiasPorMaquina @story-8.209 @ac-16 @ac-26', () => {
  const maquinas = {};
  for (const m of ['maquina-a', 'maquina-b', 'maquina-c']) maquinas[m] = Object.fromEntries(DIAS5.map((d) => [d, dia(d)]));
  const t = WD().armarTabla(WD().leerJornadas(espejo(maquinas)), { ayer: '2026-11-09' });
  assert.strictEqual(t.dias.length, 30);
  assert.strictEqual(t.dias[0], '2026-11-09');
  assert.deepStrictEqual(t.maquinas, ['maquina-a', 'maquina-b', 'maquina-c']);
  const c = t.celdas['2026-11-09']['maquina-b'];
  assert.strictEqual(c.estado, 'medido');
  assert.strictEqual(c.horas.arnes_segundos, 3600);
  assert.strictEqual(c.horas.sesion_segundos, 5400);
  assert.strictEqual(c.tokens.lectura, 1000);
  const tot = t.totales['2026-11-09'];
  assert.strictEqual(tot.arnes_segundos, 3 * 3600, 'las horas con el arnés trabajando se suman entre máquinas');
  assert.strictEqual(tot.sesion_segundos, 3 * 5400);
  assert.strictEqual(tot.no_medidas, 0);
  const html = WD().htmlTabla(t, 'es');
  assert.match(html, /Horas con el arnés trabajando/);
  assert.match(html, /Horas de sesión/);
  assert.match(html, /1,0 h/, 'con coma decimal, como el resto del sitio');
  assert.match(html, /1,5 h/);
  assert.match(html, /50k/);
});

test('T27 Sitio_SinArchivo_NoMedido @story-8.209 @ac-17', () => {
  const t = WD().armarTabla(WD().leerJornadas(espejo({ 'maquina-a': { '2026-11-09': dia('2026-11-09') }, 'maquina-b': { '2026-11-08': dia('2026-11-08') } })), { ayer: '2026-11-09' });
  assert.strictEqual(t.celdas['2026-11-09']['maquina-b'].estado, 'no_medido');
  assert.strictEqual(t.totales['2026-11-09'].no_medidas, 1);
  const html = WD().htmlTabla(t, 'es');
  assert.match(html, /no medido/);
  assert.match(html, /1 máquina sin medir/);
  // un día sin ninguna máquina medida: el total dice «no medido», no cero
  assert.match(html, /<th scope="row">7 nov 2026<\/th>(?:<td class="no-medido">no medido<\/td>){2}<td class="total"><div>no medido<\/div><div>2 máquinas sin medir<\/div><\/td>/);
});

test('T28 Sitio_TokensNoMedidos_ConMotivo @story-8.209 @ac-17', () => {
  const d = dia('2026-11-09', { tokens: { medido: false, motivo: 'una conversación no se pudo leer (EACCES)' } });
  const t = WD().armarTabla(WD().leerJornadas(espejo({ 'maquina-a': { '2026-11-09': d } })), { ayer: '2026-11-09' });
  const c = t.celdas['2026-11-09']['maquina-a'];
  assert.strictEqual(c.estado, 'medido');
  assert.ok(c.horas);
  assert.strictEqual(c.tokens, null);
  const html = WD().htmlTabla(t, 'es');
  assert.match(html, /tokens no medidos/);
  // el motivo, a la vista (antes sólo al pasar el mouse: A102)
  assert.match(html, /tokens no medidos: una conversación no se pudo leer \(EACCES\)/);
});

// el sitio demo en este proceso; la vista se elige con su cookie
async function arrancarDemo(extra = {}) {
  const dir = tmp('demo-horas-');
  const sitio = require(path.join(SITE, 'server.js')).crearSitioDemo({ env: { SITE_DEMO: '1', ...extra }, dir, log: () => {} });
  await sitio.iniciar();
  await new Promise((r) => sitio.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${sitio.server.address().port}`;
  return { sitio, base, pedir: (ruta, o) => H.pedirA(base, ruta, o), cerrar: () => sitio.cerrar() };
}

test('T29 Sitio_Programador_403 @story-8.209 @ac-18', async () => {
  const h = await arrancarDemo();
  try {
    const cookie = 'sitio-demo-vista=persona';
    const inicio = await h.pedir('/', { cookie });
    assert.doesNotMatch(inicio.texto, /href="\/horas"/, 'sin la pestaña');
    assert.strictEqual((await h.pedir('/horas', { cookie })).status, 403);
    assert.strictEqual((await h.pedir('/api/horas', { cookie })).status, 403);
  } finally { await h.cerrar(); }
});

test('T30 Sitio_QuienMantiene_200 @story-8.209 @ac-16 @ac-18', async () => {
  const h = await arrancarDemo();
  try {
    const cookie = 'sitio-demo-vista=mantenedor';
    const inicio = await h.pedir('/', { cookie });
    assert.match(inicio.texto, /href="\/horas"/, 'con la pestaña');
    const pag = await h.pedir('/horas', { cookie });
    assert.strictEqual(pag.status, 200);
    assert.match(pag.texto, /Horas con el arnés trabajando/);
    const api = await h.pedir('/api/horas', { cookie });
    assert.strictEqual(api.status, 200);
    assert.ok(Array.isArray(api.json.dias) && api.json.dias.length === 30);
  } finally { await h.cerrar(); }
});

test('T31 Sitio_Demo_MaquinasInventadas @story-8.209 @ac-19', async () => {
  const h = await arrancarDemo();
  try {
    const api = await h.pedir('/api/horas', { cookie: 'sitio-demo-vista=mantenedor' });
    assert.deepStrictEqual(api.json.maquinas, ['maquina-a', 'maquina-b']);
    const celdas = Object.values(api.json.celdas).flatMap((porMaquina) => Object.values(porMaquina));
    assert.ok(celdas.some((c) => c.estado === 'no_medido'), 'un día no medido');
    assert.ok(celdas.some((c) => c.estado === 'medido'));
    assert.ok(!celdas.some((c) => c.estado === 'raro'), 'los datos de ejemplo tienen la forma que el sitio entiende');
  } finally { await h.cerrar(); }
});

test('T32 Sitio_ArchivoRaro_NoMedidoYElResto @story-8.209 @ac-20', () => {
  const sinCampo = dia('2026-11-07');
  delete sinCampo.tokens;
  const negativo = dia('2026-11-08', { arnes: -5 });
  const t = WD().armarTabla(WD().leerJornadas(espejo({ 'maquina-a': {
    '2026-11-06': { ...dia('2026-11-06'), v: 3 }, '2026-11-07': sinCampo, '2026-11-08': negativo, '2026-11-05': '{roto', '2026-11-09': dia('2026-11-09'),
  } })), { ayer: '2026-11-09' });
  for (const d of ['2026-11-05', '2026-11-06', '2026-11-07', '2026-11-08']) assert.strictEqual(t.celdas[d]['maquina-a'].estado, 'raro', d);
  assert.strictEqual(t.celdas['2026-11-09']['maquina-a'].estado, 'medido', 'el resto igual');
  assert.match(WD().htmlTabla(t, 'es'), /no medido \(no se entendió el archivo\)/);
  // la carpeta de una máquina que no se puede leer: la máquina sigue en la tabla, «no se pudo leer»
  const dir = espejo({ 'maquina-a': { '2026-11-09': dia('2026-11-09') }, 'maquina-b': { '2026-11-09': dia('2026-11-09') } });
  // sin lectura sin depender de los permisos (no-access.js): en Windows, y con root, `chmod 000` no impide leer
  NA.sinLectura(path.join(dir, 'maquina-b', 'jornadas'));
  try {
    const j = WD().leerJornadas(dir);
    assert.ok(j.ilegibles['maquina-b']);
    const t2 = WD().armarTabla(j, { ayer: '2026-11-09' });
    assert.deepStrictEqual(t2.maquinas, ['maquina-a', 'maquina-b']);
    assert.strictEqual(t2.celdas['2026-11-09']['maquina-b'].estado, 'ilegible');
    assert.match(WD().htmlTabla(t2, 'es'), /no medido \(no se pudo leer\)/);
  } finally { NA.devolver(path.join(dir, 'maquina-b', 'jornadas')); }
  // el espejo entero ilegible se dice, no es «no llegó nada»
  const raiz = tmp('espejo-ilegible-');
  NA.sinLectura(raiz);
  try { assert.ok(WD().leerJornadas(raiz).problema); } finally { NA.devolver(raiz); }
  assert.deepStrictEqual(WD().leerJornadas(path.join(raiz, 'no-existe')).problema, undefined, 'que no exista no es un problema');
});

test('T33 Sitio_Ingles_Textos @story-8.209 @ac-21', async () => {
  const h = await arrancarDemo();
  try {
    const pag = await h.pedir('/horas', { cookie: 'sitio-demo-vista=mantenedor; sitio-idioma=en' });
    assert.strictEqual(pag.status, 200);
    assert.match(pag.texto, /Hours and tokens/);
    assert.match(pag.texto, /not measured/);
    assert.doesNotMatch(pag.texto, /no medido/);
  } finally { await h.cerrar(); }
});

test('T34 Guia_DiceQueMideYQuienLaVe @story-8.209 @ac-22', () => {
  const es = fs.readFileSync(path.join(ROOT, 'guides', 'organization-site.md'), 'utf8');
  const en = fs.readFileSync(path.join(ROOT, 'guides', 'organization-site.en.md'), 'utf8');
  for (const [texto, palabras] of [
    [es, [/Horas y tokens/, /s[óo]lo (la ve )?quien mantiene/i, /Horas con el arnés trabajando/, /Horas de sesión/, /tokens/, /no medido/, /TYCON_WORKDAYS=0/, /Codex/]],
    [en, [/Hours and tokens/, /maintainers? only|only (the )?maintainers?/i, /Hours with the harness working/, /Session hours/, /tokens/, /not measured/, /TYCON_WORKDAYS=0/, /Codex/]],
  ]) for (const p of palabras) assert.match(texto, p);
});

test('T35 NoRegresion_LasSeisSuites @story-8.209 @ac-23 @ac-24', () => {
  // lo que hoy anota de Codex no cambia: sus tres momentos de siempre dicen lo mismo
  const { decide } = require(path.join(ROOT, 'scripts', 'hooks', 'session-state.js'));
  assert.deepStrictEqual(decide({ hook_event_name: 'UserPromptSubmit' }, true), { patch: { busy: true, waitingForOwner: false, waitingFor: null } });
  assert.deepStrictEqual(decide({ hook_event_name: 'Stop' }, true), { patch: { busy: false } });
  assert.deepStrictEqual(decide({ hook_event_name: 'SessionStart' }, true), { patch: {} });
  // las tres suites nuevas están anotadas y las seis del AC 23 siguen ahí
  const suites = JSON.stringify(JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'tests', 'suites.json'), 'utf8')));
  for (const s of ['worked-time.test.js', 'workday-upload.test.js', 'site-workdays.test.js', 'session-state.test.js', 'session-transcript.test.js',
    'upload-runs.test.sh', 'download-runs.test.sh', 'site-views.test.js', 'site-demo.test.js']) assert.ok(suites.includes(s), s);
});

// ── E1-E2: en un navegador de verdad, contra el sitio de demostración ─────────────────────────────────────────────
const PINNED_PW = require('../lib/pinned-playwright.js');
const PLAYWRIGHT = PINNED_PW.load();
const SIN_NAVEGADOR = process.env.E2E_REQUIRED === '1' ? false : (!PLAYWRIGHT && PINNED_PW.locate().why);

test('T48 Total_SinHorasMedidas_NoEsCero @story-8.209 @ac-17', () => {
  // las dos máquinas tienen archivo pero ninguna midió horas: el total de horas dice «no medidas», no 0.0 h
  const sinHoras = { medido: false, motivo: 'el gancho de estado no anotó ese día (apagado o sin instalar)' };
  const j = WD().leerJornadas(espejo({ 'maquina-a': { '2026-11-09': dia('2026-11-09', { horas: sinHoras }) }, 'maquina-b': { '2026-11-09': dia('2026-11-09', { horas: sinHoras }) } }));
  const t = WD().armarTabla(j, { ayer: '2026-11-09' });
  const fila = WD().htmlTabla(t, 'es').split('<tr>').find((r) => r.includes('9 nov 2026'));
  const total = fila.slice(fila.indexOf('class="total"'));
  assert.doesNotMatch(total, /0[.,]0 h/);
  assert.match(total, /horas no medidas/i);
  assert.match(total, /Tokens/, 'los tokens, que sí se midieron, siguen en el total');
});

test('T49 Ventana_ArchivoRaroOFechaImposible_NoLaCorre @story-8.209 @ac-16', () => {
  // un archivo que no se entendió o un nombre con forma de fecha que no existe no corren la tabla al futuro
  const j = WD().leerJornadas(espejo({ 'maquina-a': { '2026-11-09': dia('2026-11-09'), '2099-01-01': '{roto', '2026-13-45': dia('2026-13-45') } }));
  const t = WD().armarTabla(j, { ayer: '2026-11-09' });
  assert.strictEqual(t.dias[0], '2026-11-09');
  assert.ok(!t.dias.includes('2026-13-45'));
});

test('E1 E2E_HorasYTokens_QuienMantiene @story-8.209 @ac-16 @ac-17',{ skip: SIN_NAVEGADOR, timeout: 120000 }, async () => {
  assert.ok(PLAYWRIGHT, `con la llave exigente prendida, Playwright tiene que estar: ${PINNED_PW.locate().why}`);
  const h = await arrancarDemo();
  const navegador = await PLAYWRIGHT.chromium.launch();
  try {
    const ctx = await navegador.newContext();
    await ctx.setExtraHTTPHeaders({ cookie: 'sitio-demo-vista=mantenedor' });
    const page = await ctx.newPage();
    await page.goto(`${h.base}/`);
    await page.getByRole('link', { name: 'Horas y tokens' }).first().click();
    await page.waitForURL(/\/horas$/);
    // arriba, el resumen de la semana por persona; la tabla de cada día, plegada abajo
    const resumen = page.locator('table.horas-personas');
    await resumen.waitFor({ timeout: 20000 });
    assert.match(await page.locator('.fichas').innerText(), /sin dato de modelo/);
    // la evolución: dos gráficos, horas por persona y tokens
    assert.strictEqual(await page.locator('figure.grafico svg').count(), 2);
    await page.getByText('Ver día por día', { exact: true }).click();
    await page.locator('table.por-persona').waitFor({ timeout: 20000 });
    await page.getByText('Ver por máquina', { exact: true }).click();
    const tabla = page.locator('table.horas');
    await tabla.waitFor({ timeout: 20000 });
    const texto = await tabla.innerText();
    assert.match(texto, /Horas con el arnés trabajando/);
    assert.match(texto, /Horas de sesión/);
    assert.match(texto, /no medido/);
    assert.match(texto, /Total/);
    if (process.env.TYCON_E2E_CAPTURE) await page.screenshot({ path: path.join(process.env.TYCON_E2E_CAPTURE, 'horas-y-tokens.png'), fullPage: true });
  } finally { await navegador.close(); await h.cerrar(); }
});

test('E2 E2E_HorasYTokens_ProgramadorNoLaVe @story-8.209 @ac-18', { skip: SIN_NAVEGADOR, timeout: 120000 }, async () => {
  assert.ok(PLAYWRIGHT, `con la llave exigente prendida, Playwright tiene que estar: ${PINNED_PW.locate().why}`);
  const h = await arrancarDemo();
  const navegador = await PLAYWRIGHT.chromium.launch();
  try {
    const ctx = await navegador.newContext();
    await ctx.setExtraHTTPHeaders({ cookie: 'sitio-demo-vista=persona' });
    const page = await ctx.newPage();
    await page.goto(`${h.base}/`);
    assert.strictEqual(await page.getByRole('link', { name: 'Horas y tokens' }).count(), 0, 'sin la pestaña en el menú');
    const r = await page.goto(`${h.base}/horas`);
    assert.strictEqual(r.status(), 403);
  } finally { await navegador.close(); await h.cerrar(); }
});

// ── O-horas, parte 1: el resumen de la semana y la tabla por persona ───────────────────────────────────────────────

const PEOPLE = {
  machines: {
    'maquina-a': { person: 'ana@acme.example', reported_sha256: null, confirmed_by: 'lider@acme.example', confirmed_on: '2026-11-01' },
    'maquina-b': { person: 'ana@acme.example', reported_sha256: null, confirmed_by: 'lider@acme.example', confirmed_on: '2026-11-01' },
    'maquina-c': { person: 'beto@acme.example', reported_sha256: null, confirmed_by: 'lider@acme.example', confirmed_on: '2026-11-01' },
  },
  hidden_machines: { 'maquina-vieja': { reason: 'not-team', hidden_by: 'lider@acme.example', hidden_on: '2026-11-02' } },
};
// la semana son los 7 días de SEMANA; la anterior, los 7 de antes
const SEMANA = ['2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06', '2026-11-07', '2026-11-08', '2026-11-09'];

test('OH1 Resumen_PorPersona_SinMedirNoEsCero — las máquinas de una persona suman en su fila; una oculta o sin horas no sale', () => {
  const maquinas = {
    // ana: dos máquinas, 1 h cada una los 7 días
    'maquina-a': Object.fromEntries(SEMANA.map((d) => [d, dia(d, { arnes: 3600, lectura: 1000, escritura: 200 })])),
    'maquina-b': Object.fromEntries(SEMANA.map((d) => [d, dia(d, { arnes: 3600, lectura: 1000, escritura: 200 })])),
    // beto: sólo dos días medidos de la semana
    'maquina-c': { '2026-11-08': dia('2026-11-08', { arnes: 7200, sesion: 9000 }), '2026-11-09': dia('2026-11-09', { arnes: 7200, sesion: 9000 }) },
    // sin persona, con horas: sale con su nombre
    'maquina-d': { '2026-11-09': dia('2026-11-09', { arnes: 1800 }) },
    // oculta: no sale
    'maquina-vieja': { '2026-11-09': dia('2026-11-09', { arnes: 3000 }) },
    // sin ningún día con horas (sólo tokens medidos): no sale
    'runner-ci': { '2026-11-09': dia('2026-11-09', { horas: { medido: false, motivo: 'sin apertura' } }) },
  };
  const t = WD().armarTabla(WD().leerJornadas(espejo(maquinas)), { ayer: '2026-11-09' });
  const r = WD().resumen(t, PEOPLE);
  assert.deepStrictEqual(r.semana.dias, SEMANA.slice().reverse(), 'la semana son los 7 días más nuevos');
  const fila = (p) => r.personas.find((x) => x.persona === p);
  assert.deepStrictEqual(r.personas.map((x) => x.persona), ['ana@acme.example', 'beto@acme.example', 'maquina-d']);
  assert.deepStrictEqual(fila('ana@acme.example').maquinas, ['maquina-a', 'maquina-b']);
  assert.strictEqual(fila('ana@acme.example').segundos, 14 * 3600, 'las dos máquinas suman');
  assert.strictEqual(fila('ana@acme.example').diasMedidos, 7);
  assert.strictEqual(fila('ana@acme.example').promedioDia, 2 * 3600);
  assert.strictEqual(fila('beto@acme.example').diasMedidos, 2);
  assert.strictEqual(fila('beto@acme.example').promedioDia, 7200, 'el promedio es por día medido, no por los 7');
  assert.strictEqual(fila('ana@acme.example').tokens, 14 * 1200, 'tokens sin caché: lectura más escritura');
  assert.ok(!r.personas.some((x) => x.maquinas.includes('maquina-vieja')), 'la oculta no sale');
  assert.ok(!r.personas.some((x) => x.maquinas.includes('runner-ci')), 'la que nunca midió horas no sale');
  assert.strictEqual(r.fuera, 2, 'se dice cuántas quedaron afuera');
  // las fichas: el promedio del equipo es por persona-día medido; los días sin medir cuentan máquina × día
  assert.strictEqual(r.semana.promedioDia, (14 * 3600 + 2 * 7200 + 1800) / (7 + 2 + 1));
  assert.strictEqual(r.semana.sinMedir, (7 - 2) + (7 - 1), 'beto 5 días y maquina-d 6 días sin medir');
  // la semana anterior no se midió: no es cero
  assert.strictEqual(r.anterior.promedioDia, null);
  const html = WD().htmlResumen(r, 'es');
  assert.match(html, /ana@acme\.example/);
  assert.match(html, /2 de 7/, 'beto: días medidos');
  assert.match(html, /sin dato de modelo/i, 'los días de la versión 1 no tienen el reparto por modelo: el costo no es cero');
  assert.doesNotMatch(html, /maquina-vieja|runner-ci/);
});

test('OH2 Resumen_PersonaSinNingunDiaEnLaSemana_DiceNoMedido — una persona con horas de antes pero no de esta semana no sale en cero', () => {
  const maquinas = { 'maquina-c': { '2026-10-30': dia('2026-10-30', { arnes: 3600 }) }, 'maquina-a': { '2026-11-09': dia('2026-11-09') } };
  const t = WD().armarTabla(WD().leerJornadas(espejo(maquinas)), { ayer: '2026-11-09' });
  const r = WD().resumen(t, PEOPLE);
  const beto = r.personas.find((x) => x.persona === 'beto@acme.example');
  assert.strictEqual(beto.diasMedidos, 0);
  assert.strictEqual(beto.promedioDia, null);
  assert.strictEqual(beto.segundos, null);
  assert.strictEqual(r.anterior.promedioDia, 3600, 'la semana anterior sí tiene un día medido');
  const html = WD().htmlResumen(r, 'es');
  assert.match(html, /beto@acme\.example[\s\S]*?no medido/);
});

// ── O-horas, parte 2: la evolución de 6 semanas, la flecha, la máquina que no sube horas y el día a día por persona ────

const diasAtras = (desde, n) => Array.from({ length: n }, (_, i) => new Date(Date.parse(`${desde}T00:00:00Z`) - i * 864e5).toISOString().slice(0, 10));

test('OH3 Semanas_SeisSemanas_SinMedirVaciaNoCero — horas por persona por semana; una semana sin medir queda vacía y rotulada', () => {
  const todos = diasAtras('2026-11-09', 42);
  // ana todos los días 1 h; beto sólo la semana más nueva, 2 h; la cuarta semana nadie midió
  const cuarta = new Set(todos.slice(21, 28));
  const maquinas = {
    'maquina-a': Object.fromEntries(todos.filter((d) => !cuarta.has(d)).map((d) => [d, dia(d, { arnes: 3600, lectura: 1000, escritura: 0 })])),
    'maquina-c': Object.fromEntries(todos.slice(0, 7).map((d) => [d, dia(d, { arnes: 7200, sesion: 9000, lectura: 500, escritura: 0 })])),
  };
  const t = WD().armarTabla(WD().leerJornadas(espejo(maquinas)), { ayer: '2026-11-09', dias: 42 });
  assert.strictEqual(t.dias.length, 42);
  const r = WD().resumen(t, PEOPLE);
  assert.strictEqual(r.semanas.length, 6);
  assert.deepStrictEqual(r.semanas.map((s) => s.hasta), [todos[0], todos[7], todos[14], todos[21], todos[28], todos[35]]);
  assert.strictEqual(r.semanas[0].porPersona['ana@acme.example'], 7 * 3600);
  assert.strictEqual(r.semanas[0].porPersona['beto@acme.example'], 7 * 7200);
  assert.strictEqual(r.semanas[1].porPersona['beto@acme.example'], null, 'beto no midió la segunda: null, no cero');
  assert.strictEqual(r.semanas[3].medida, false, 'la cuarta semana nadie midió');
  assert.strictEqual(r.semanas[3].tokens, null);
  assert.strictEqual(r.semanas[0].tokens, 7 * 1000 + 7 * 500);
  const svg = WD().htmlSemanas(r, 'es');
  assert.match(svg, /<svg[^>]*role="img"/);
  assert.strictEqual((svg.match(/class="barra-persona"/g) || []).length, 6, 'ana en las 5 semanas medidas y beto en 1');
  assert.match(svg, /sin medir/, 'la semana sin medir se rotula');
  assert.match(svg, /ana@acme\.example/, 'leyenda con la persona');
  assert.match(svg, /<title>[^<]*ana@acme\.example[^<]*7,0 h/, 'cada barra dice su valor al pasar el mouse');
  // horas y tokens en dos gráficos, nunca en dos escalas del mismo
  assert.strictEqual((svg.match(/<svg/g) || []).length, 2);
});

test('OH4 Flecha_YMaquinaQueNoSubeHoras — la flecha contra la semana anterior y el aviso de la máquina que sube ejecuciones pero no horas', () => {
  const todos = diasAtras('2026-11-09', 14);
  const maquinas = { 'maquina-a': Object.fromEntries(todos.map((d, i) => [d, dia(d, { arnes: i < 7 ? 7200 : 3600, sesion: 9000 })])) };
  const dir = espejo(maquinas);
  // una máquina con ejecuciones y sin días de horas, y una oculta igual: sólo la primera se avisa
  for (const m of ['maquina-nb', 'maquina-vieja']) { fs.mkdirSync(path.join(dir, m), { recursive: true }); fs.writeFileSync(path.join(dir, m, 's1.json'), '{}'); }
  const t = WD().armarTabla(WD().leerJornadas(dir), { ayer: '2026-11-09' });
  const r = WD().resumen(t, PEOPLE);
  assert.deepStrictEqual(r.sinHoras, ['maquina-nb']);
  const html = WD().htmlResumen(r, 'es');
  assert.match(html, /maquina-nb[^<]*sube ejecuciones pero no horas/);
  assert.match(html, /↑/, 'esta semana trabajó más que la anterior');
});

test('OH5 DiaADia_PorPersona — la tabla diaria plegada tiene una fila por persona y dice qué pasó donde no hubo horas', () => {
  const maquinas = { 'maquina-a': { '2026-11-09': dia('2026-11-09'), '2026-11-08': dia('2026-11-08') }, 'maquina-b': { '2026-11-09': dia('2026-11-09') }, 'maquina-c': { '2026-11-07': dia('2026-11-07') } };
  const t = WD().armarTabla(WD().leerJornadas(espejo(maquinas)), { ayer: '2026-11-09' });
  const r = WD().resumen(t, PEOPLE);
  const html = WD().htmlDiaPorPersona(t, r, 'es');
  const fila = (p) => (html.match(new RegExp(`<tr><th scope="row">${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</th>(.*?)</tr>`)) || [])[1] || '';
  const celdas = (f) => [...f.matchAll(/<td[^>]*>(.*?)<\/td>/g)].map((m) => m[1]);
  // ana: el 9 sus dos máquinas, sin tramos, se suman y lo dicen; el 7 sus máquinas subieron después y no armaron el día
  const ana = celdas(fila('ana@acme.example')).slice(0, 3);
  assert.match(ana[0], /^2,0 h<div class="nota"[^>]*>sumado, puede pisarse<\/div>$/);
  assert.deepStrictEqual(ana.slice(1), ['1,0 h', '—']);
  // beto: su máquina subió por última vez el 8 (trae el 7): del 8 en adelante no subió nada
  assert.deepStrictEqual(celdas(fila('beto@acme.example')).slice(0, 3), ['sin subir', 'sin subir', '1,0 h']);
});

// ── O-horas, parte 3: el costo estimado por modelo (los días de la versión 2 traen el reparto) ─────────────────────────

const dia2 = (d, porModelo, opts = {}) => {
  const base = dia(d, opts);
  const suma = (k) => Object.values(porModelo).reduce((a, m) => a + m[k], 0);
  return { ...base, v: 2, tokens: { lectura: suma('lectura'), escritura: suma('escritura'), cache: suma('cache'), medido: true, por_modelo: porModelo } };
};
const PRECIOS = {
  'claude-opus-5-5': { lectura: 4, escritura: 20, cache: 0.2, fuente: 'https://precios.example/claude', fecha: '2026-11-27' },
  'gpt-5.6-terra': { lectura: 2, escritura: 12, cache: 0.2, fuente: 'https://precios.example/openai', fecha: '2026-11-27' },
};

test('OH10 Costo_V1yV2_EstimadoNuncaCero — la versión 1 dice «sin dato de modelo», un modelo sin precio lo dice, y lo medido suma «estimado»', () => {
  const M = 1e6;
  const maquinas = {
    // ana: dos días de la versión 2 con precio: 1 M de lectura y 0,1 M de escritura de opus = 4 + 2 = US$ 6 por día
    'maquina-a': { '2026-11-09': dia2('2026-11-09', { 'claude-opus-5-5': { lectura: M, escritura: 0.1 * M, cache: 0 } }), '2026-11-08': dia2('2026-11-08', { 'claude-opus-5-5': { lectura: M, escritura: 0.1 * M, cache: 0 } }) },
    // ana, la otra máquina: un día de la versión 1, sin reparto
    'maquina-b': { '2026-11-09': dia('2026-11-09') },
    // beto: sólo un modelo sin precio
    'maquina-c': { '2026-11-09': dia2('2026-11-09', { 'kimi-k2.7-code:cloud': { lectura: M, escritura: M, cache: 0 } }) },
    // maquina-d: sólo la versión 1
    'maquina-d': { '2026-11-09': dia('2026-11-09') },
  };
  const jornadas = WD().leerJornadas(espejo(maquinas));
  assert.ok(jornadas.maquinas['maquina-a']['2026-11-09'].ok, 'la versión 2 se entiende');
  assert.ok(jornadas.maquinas['maquina-b']['2026-11-09'].ok, 'la versión 1 se sigue entendiendo');
  const t = WD().armarTabla(jornadas, { ayer: '2026-11-09' });
  const r = WD().resumen(t, PEOPLE, PRECIOS);
  const fila = (p) => r.personas.find((x) => x.persona === p);
  assert.strictEqual(fila('ana@acme.example').costo.usd, 12, 'los dos días con precio');
  assert.strictEqual(fila('ana@acme.example').costo.sinModelo, 1, 'el día de la versión 1 se cuenta aparte, no como cero');
  assert.strictEqual(fila('beto@acme.example').costo.usd, null, 'sin ningún precio no hay costo, ni cero');
  assert.deepStrictEqual(fila('beto@acme.example').costo.sinPrecio, ['kimi-k2.7-code:cloud']);
  assert.strictEqual(fila('maquina-d').costo.usd, null);
  assert.strictEqual(r.semana.costo.usd, 12);
  const html = WD().htmlResumen(r, 'es');
  // 🔴 Falla con: un costo con parte sin contar que se lee como el total («US$ 12.00 estimado»)
  assert.match(html, /al menos US\$\s?12,00 \(estimado, parcial\)/, 'la ficha dice que es un piso');
  assert.match(html, /sin precio para 1 modelo/);
  assert.match(html, /Modelos sin precio: kimi-k2\.7-code:cloud/);
  assert.match(html, /sin dato de modelo/);
  assert.doesNotMatch(html, /US\$\s?0\.00/, 'nada sin medir sale en cero');
  // sin tabla de precios: todo dice que no hay precio, nunca cero
  const sinTabla = WD().htmlResumen(WD().resumen(t, PEOPLE, null), 'es');
  assert.doesNotMatch(sinTabla, /US\$/);
  assert.match(sinTabla, /Modelos sin precio: claude-opus-5-5/);
  // en inglés también dice «estimated»
  assert.match(WD().htmlResumen(r, 'en'), /at least US\$\s?12\.00 \(estimated, partial\)/);
});

test('OH11 Costo_DiaV2RaroYSinModelo — un reparto mal formado es un archivo raro; los tokens sin modelo cuentan como sin dato', () => {
  const malo = dia2('2026-11-09', { 'claude-opus-5-5': { lectura: -1, escritura: 0, cache: 0 } });
  assert.strictEqual(WD().validarDia(malo, '2026-11-09').ok, false);
  assert.strictEqual(WD().validarDia({ ...dia('2026-11-09'), v: 3 }, '2026-11-09').ok, false, 'una versión que no se conoce');
  const maquinas = { 'maquina-a': { '2026-11-09': dia2('2026-11-09', { 'claude-opus-5-5': { lectura: 1e6, escritura: 0, cache: 0 }, sin_modelo: { lectura: 5, escritura: 0, cache: 0 } }) } };
  const t = WD().armarTabla(WD().leerJornadas(espejo(maquinas)), { ayer: '2026-11-09' });
  const c = WD().resumen(t, PEOPLE, PRECIOS).personas[0].costo;
  assert.strictEqual(c.usd, 4, 'la parte con modelo y precio');
  assert.strictEqual(c.sinModelo, 1, 'y el día se marca con tokens sin modelo');
});

test('OH14 Costo_RepartoQueNoSuma_SinDatoYLasHorasQuedan — un reparto que no da los totales no vale como costo, ni en cero; las horas se ven igual', () => {
  const noSuma = { ...dia2('2026-11-09', { 'claude-opus-5-5': { lectura: 1e6, escritura: 0, cache: 0 } }) };
  noSuma.tokens = { ...noSuma.tokens, lectura: 5e6 };
  const vacio = dia2('2026-11-08', {});
  vacio.tokens = { ...vacio.tokens, lectura: 5e6 };
  const maquinas = { 'maquina-a': { '2026-11-09': noSuma, '2026-11-08': vacio } };
  const t = WD().armarTabla(WD().leerJornadas(espejo(maquinas)), { ayer: '2026-11-09' });
  assert.strictEqual(t.celdas['2026-11-09']['maquina-a'].estado, 'medido', 'el día se lee, con sus horas');
  const r = WD().resumen(t, PEOPLE, PRECIOS);
  const c = r.personas[0].costo;
  assert.strictEqual(c.usd, null);
  assert.strictEqual(c.sinModelo, 2);
  assert.doesNotMatch(WD().htmlResumen(r, 'es'), /US\$/);
});

test('OH15 Costo_DiasSinModelo_SonDiasNoMaquinas — dos máquinas de una persona sin reparto el mismo día son un día', () => {
  const maquinas = { 'maquina-a': { '2026-11-09': dia('2026-11-09') }, 'maquina-b': { '2026-11-09': dia('2026-11-09') } };
  const t = WD().armarTabla(WD().leerJornadas(espejo(maquinas)), { ayer: '2026-11-09' });
  const r = WD().resumen(t, PEOPLE, PRECIOS);
  assert.strictEqual(r.personas.find((x) => x.persona === 'ana@acme.example').costo.sinModelo, 1);
});

// ── O-horas-cache: la escritura de caché con su precio propio ──────────────────────────────────────────────────────

test('OH17 Costo_EscrituraDeCache_ConSuPrecio — se cobra con el precio de su plazo; sin ese precio no se cuenta como entrada, se dice', () => {
  const M = 1e6;
  const repartoOpus = { 'claude-opus-5-5': { lectura: 3 * M, escritura: 0, cache: 0, cache_escrita_5m: M, cache_escrita_1h: M } };
  const maquinas = { 'maquina-a': { '2026-11-09': dia2('2026-11-09', repartoOpus) } };
  const t = WD().armarTabla(WD().leerJornadas(espejo(maquinas)), { ayer: '2026-11-09' });
  // 1 M de entrada a 4 + 1 M de 5 minutos a 5 + 1 M de 1 hora a 8 = 17
  const conPrecio = { 'claude-opus-5-5': { ...PRECIOS['claude-opus-5-5'], cache_escrita_5m: 5, cache_escrita_1h: 8 } };
  assert.strictEqual(WD().resumen(t, PEOPLE, conPrecio).personas[0].costo.usd, 17);
  // sin el precio de la escritura de caché: sólo la entrada, y lo que falta se dice
  const c = WD().resumen(t, PEOPLE, PRECIOS).personas[0].costo;
  assert.strictEqual(c.usd, 4);
  assert.deepStrictEqual(c.sinPrecio, []);
  assert.deepStrictEqual(c.sinPrecioCache, ['claude-opus-5-5']);
  assert.match(WD().htmlResumen(WD().resumen(t, PEOPLE, PRECIOS), 'es'), /sin precio de escritura de caché para claude-opus-5-5/);
  assert.match(WD().htmlResumen(WD().resumen(t, PEOPLE, PRECIOS), 'en'), /no cache-write price for claude-opus-5-5/);
  // una escritura de caché mayor que la lectura no cierra: sin dato de modelo, y el día se lee igual
  const malo = dia2('2026-11-08', { 'claude-opus-5-5': { lectura: 10, escritura: 0, cache: 0, cache_escrita_1h: 11 } });
  const v = WD().validarDia(malo, '2026-11-08');
  assert.ok(v.ok);
  assert.strictEqual(v.tokens.porModelo, null);
});

// 🔴 Falla con (A102-A104, recorrido F21): «tokens no medidos» sin motivo a la vista (sólo al pasar el mouse); el total
//    contaba «1 máquina sin medir» por una que tenía horas y le faltaban los tokens; los tokens de la semana no avisaban
//    que faltaba un día; la columna «Persona» nombraba máquinas sin dueño como si fueran personas; y las barras de tokens
//    usaban el color de la primera máquina del gráfico de horas.
test('A102-A104 Horas_LoQueNoSeMidioDiceQuéYPorQué', () => {
  const sinTokens = dia('2026-11-08', { tokens: { medido: false, motivo: 'una conversación no se pudo leer' } });
  const t = WD().armarTabla(WD().leerJornadas(espejo({
    'maquina-a': Object.fromEntries(DIAS5.map((d) => [d, dia(d)])),
    'maquina-b': { ...Object.fromEntries(DIAS5.map((d) => [d, dia(d)])), '2026-11-08': sinTokens },
  })), { ayer: '2026-11-09' });
  const tabla = WD().htmlTabla(t, 'es');
  assert.match(tabla, /tokens no medidos: una conversación no se pudo leer/, 'el motivo, a la vista');
  const fila8 = tabla.split('<th scope="row">8 nov 2026</th>')[1].split('</tr>')[0];
  assert.doesNotMatch(fila8, /máquina sin medir/, 'tiene horas: no es una máquina sin medir');
  assert.match(fila8, /1 máquina sin tokens medidos/);
  // una máquina con dueño y otra sin: la que no tiene persona no se presenta como persona
  const r = WD().resumen(t, { machines: { 'maquina-a': { person: 'Ana' } } });
  const html = WD().htmlResumen(r, 'es');
  assert.match(html, /1 día de tokens sin medir/, 'los tokens de la semana avisan que les falta un día');
  assert.match(html, /maquina-b · sin persona asignada/, 'la máquina sin dueño se dice máquina');
  assert.doesNotMatch(html, /<th scope="row">maquina-b<div/);
  const semanas = WD().htmlSemanas(r, 'es');
  assert.doesNotMatch(semanas.split('Tokens sin caché, por semana')[1] || '', /var\(--serie-1\)/, 'las barras de tokens no son del color de una persona');
  assert.match(semanas, /maquina-b · sin persona asignada/, 'la leyenda tampoco la llama persona');
});

// ── Recorrido del 27/11 (A109, A110): las tablas y los gráficos anchos no sacan la página de la pantalla ─────────────────

test('OH23 TablasAnchas_SeDeslizanConAviso — A109 y A110: las tablas anchas van en una caja que se desliza y dice que hay más', () => {
  const ds = diasAtras('2026-11-09', 30);
  const maquinas = { 'maquina-a': Object.fromEntries(ds.map((d) => [d, dia(d)])) };
  const t = WD().armarTabla(WD().leerJornadas(espejo(maquinas)), { ayer: '2026-11-09' });
  const r = WD().resumen(t, PEOPLE);
  assert.match(WD().htmlResumen(r, 'es'), /<div class="desliza"[^>]*><table class="horas-personas">/, 'la tabla por persona');
  assert.match(WD().htmlTabla(t, 'es'), /^<div class="desliza"[^>]*><table class="horas">/, 'la tabla por máquina');
  const diario = WD().htmlDiaPorPersona(t, r, 'es');
  assert.match(diario, /<p class="desliza-aviso">[^<]*30 días[^<]*<\/p><div class="desliza"/, 'el día por día dice que hay 30 columnas y que se desliza');
  assert.match(WD().htmlDiaPorPersona(t, r, 'en'), /<p class="desliza-aviso">[^<]*30 days/);
  assert.match(WD().htmlSemanas(r, 'es'), /<div class="desliza"[^>]*><figure class="grafico">/, 'los gráficos también');
  const css = fs.readFileSync(path.join(SITE, 'static', 'site.css'), 'utf8');
  // la sombra del borde que dice «hay más» y el ancho mínimo de los gráficos para que los rótulos se lean
  assert.match(css, /div\.desliza\{[^}]*background-attachment:local/);
  assert.match(css, /figure\.grafico svg\{[^}]*min-width:/);
});

test('E3 E2E_HorasYTokens_CelularY1280 — A109 y A110: en un celular la página no se sale; a 1280 el día por día dice que se desliza', { skip: SIN_NAVEGADOR, timeout: 120000 }, async () => {
  assert.ok(PLAYWRIGHT, `con la llave exigente prendida, Playwright tiene que estar: ${PINNED_PW.locate().why}`);
  const h = await arrancarDemo();
  const navegador = await PLAYWRIGHT.chromium.launch();
  try {
    for (const ancho of [390, 1280]) {
      const ctx = await navegador.newContext({ viewport: { width: ancho, height: 900 } });
      await ctx.setExtraHTTPHeaders({ cookie: 'sitio-demo-vista=mantenedor' });
      const page = await ctx.newPage();
      await page.goto(`${h.base}/horas`);
      await page.locator('table.horas-personas').waitFor({ timeout: 20000 });
      await page.getByText('Ver día por día', { exact: true }).click();
      await page.getByText('Ver por máquina', { exact: true }).click();
      await page.locator('table.horas').waitFor({ timeout: 20000 });
      const medida = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, vista: window.innerWidth }));
      assert.ok(medida.doc <= medida.vista, `a ${ancho} px la página mide ${medida.doc} px`);
      assert.ok(await page.locator('p.desliza-aviso').isVisible(), `a ${ancho} px el aviso de que se desliza se ve`);
      // los rótulos de los ejes se dibujan con al menos 9 px
      const eje = await page.locator('figure.grafico text.eje').first().evaluate((n) => n.getBoundingClientRect().height);
      assert.ok(eje >= 9, `a ${ancho} px los rótulos miden ${eje} px`);
      if (process.env.TYCON_E2E_CAPTURE) await page.screenshot({ path: path.join(process.env.TYCON_E2E_CAPTURE, `horas-${ancho}.png`), fullPage: true });
      await ctx.close();
    }
  } finally { await navegador.close(); await h.cerrar(); }
});

// 🔴 Falla con (A123, recorrido F21): en «Ver por máquina» la fecha de cada fila se partía en dos renglones, y la página
//    mezclaba tres formatos de fecha (año-mes-día, día/mes y mes-día).
test('A123 Horas_LasFechasNoSeParten_YDiaPorDiaComoLosGraficos', () => {
  const t = WD().armarTabla(WD().leerJornadas(espejo({ 'maquina-a': Object.fromEntries(DIAS5.map((d) => [d, dia(d)])) })), { ayer: '2026-11-09' });
  const r = WD().resumen(t, {});
  const html = WD().htmlDiaPorPersona(t, r, 'es');
  // el formato único del sitio, el mes en letras: «09/11» en inglés se lee como el 11 de septiembre
  assert.match(html, /<th>9 nov<\/th>/, 'el día como en los gráficos, con el mes en letras');
  assert.doesNotMatch(html, /<th>(?:11-09|09\/11)<\/th>/);
  assert.match(WD().htmlDiaPorPersona(t, r, 'en'), /<th>Nov 9<\/th>/, 'en inglés, el mes primero y en letras');
  const css = fs.readFileSync(path.join(SITE, 'static', 'site.css'), 'utf8');
  assert.match(css, /table\.horas th\[scope="?row"?\][^{]*\{[^}]*white-space:nowrap/, 'la fecha de cada fila no se parte');
});

// 🔴 mutación: comparar una semana de 7 días medidos contra una de 3 sin decirlo (la flecha dice que bajó cuando por día
// casi se duplicó), o la barra de una semana incompleta igual a las enteras, sin marca.
test('OH18 SemanaIncompleta_SinFlechaYMarcada — la semana anterior con menos días medidos lo dice, sin flecha; la barra también', () => {
  const todos = diasAtras('2026-11-09', 14);
  // esta semana 7 días de 1000 tokens; la anterior, sólo 3 días de 2000 (6000 en total: «más» que 7000 no es, pero por día
  // es el doble)
  const maquinas = { 'maquina-a': Object.fromEntries([...todos.slice(0, 7), ...todos.slice(7, 10)].map((d, i) => [d, dia(d, { arnes: 3600, lectura: i < 7 ? 1000 : 2000, escritura: 0 })])) };
  const t = WD().armarTabla(WD().leerJornadas(espejo(maquinas)), { ayer: '2026-11-09', dias: 14 });
  const r = WD().resumen(t, PEOPLE);
  assert.strictEqual(r.semana.diasConDato, 7);
  assert.strictEqual(r.anterior.diasConDato, 3);
  const html = WD().htmlResumen(r, 'es');
  const anteriores = html.match(/<div class="ficha-ant">[^<]*<\/div>/g) || [];
  assert.strictEqual(anteriores.length, 2, 'horas y tokens');
  for (const a of anteriores) {
    assert.match(a, /3 de 7 días medidos/, `dice que la anterior está incompleta: ${a}`);
    assert.doesNotMatch(a, / [↑↓=]<\/div>$/, `sin flecha contra una semana incompleta: ${a}`);
  }
  // con las dos semanas enteras, la flecha vuelve y no dice nada de días
  const enteras = { 'maquina-a': Object.fromEntries(todos.map((d, i) => [d, dia(d, { arnes: i < 7 ? 7200 : 3600, sesion: 9000, lectura: 1000, escritura: 0 })])) };
  const r2 = WD().resumen(WD().armarTabla(WD().leerJornadas(espejo(enteras)), { ayer: '2026-11-09', dias: 14 }), PEOPLE);
  const h2 = WD().htmlResumen(r2, 'es');
  assert.match(h2, /semana anterior: 1,0 h ↑/);
  assert.doesNotMatch(h2, /días medidos/);
  // el gráfico: la semana incompleta lleva su marca y lo dice al pasar el mouse
  assert.strictEqual(r.semanas[1].diasConDato, 3);
  const svg = WD().htmlSemanas(r, 'es');
  assert.match(svg, /class="incompleta"[^>]*>3\/7</, 'la barra de la semana incompleta, marcada');
  assert.match(svg, /<title>[^<]*3 de 7 días medidos/);
  assert.strictEqual((svg.match(/class="incompleta"/g) || []).length, 2, 'en los dos gráficos, sólo la semana incompleta');
});

// A196: en el celular, los dos gráficos de «Las últimas 6 semanas» no se achican hasta que su letra no se lee. Se
// dibujan en W y se ven en su ancho mínimo, dentro de una caja que se desliza: ningún rótulo baja de 9 px.
test('A196 GraficosLegiblesEnElCelular — los rótulos de los gráficos por semana no bajan de 9 px en su ancho mínimo', () => {
  const raiz = path.join(__dirname, '..', '..');
  const src = fs.readFileSync(path.join(raiz, 'scripts', 'site', 'tabs', 'workdays.js'), 'utf8');
  const css = fs.readFileSync(path.join(raiz, 'scripts', 'site', 'static', 'site.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const W = Number(/const W = (\d+);/.exec(src)[1]);
  const minimo = /figure\.grafico svg\{[^}]*min-width:(\d+)px/.exec(css);
  assert.ok(minimo, 'el gráfico tiene un ancho mínimo');
  const clases = [...new Set([...src.matchAll(/<text class="([\w-]+)"/g)].map((m) => m[1]))];
  assert.ok(clases.length, 'los gráficos tienen rótulos');
  for (const k of clases) {
    const letra = new RegExp(`figure\\.grafico \\.${k}\\{[^}]*font-size:(\\d+(?:\\.\\d+)?)px`).exec(css);
    assert.ok(letra, `el rótulo ${k} tiene su tamaño`);
    const px = Number(letra[1]) * Number(minimo[1]) / W;
    assert.ok(px >= 9, `el rótulo ${k} baja a ${px.toFixed(1)} px en el celular`);
  }
  assert.match(src, /<div class="desliza" tabindex="0"><figure class="grafico">/, 'la caja del gráfico se desliza de costado');
});

// 🔴 Falla con: el aviso «sube ejecuciones pero no horas» para una máquina que sí sube horas todos los días bajo su
// nombre nuevo. La carpeta del nombre viejo, que quedó en el buzón con sus ejecuciones de antes, contaba como otra
// máquina. Que sea la misma lo dice la unión de carpetas que deja la bajada (`.carpetas-de-maquina.json`), no el
// parecido de los nombres: otra máquina con el mismo nombre que todavía no actualizó se sigue avisando.
test('A239 Horas_LaCarpetaDelNombreViejo_NoAvisa — si la bajada la unió a una nueva que sube horas', () => {
  const todos = diasAtras('2026-11-09', 7);
  const conCarpetas = (maquinas, viejas, carpetas) => {
    const dir = espejo(maquinas);
    for (const m of viejas) { fs.mkdirSync(path.join(dir, m), { recursive: true }); fs.writeFileSync(path.join(dir, m, 's1.json'), '{}'); }
    if (carpetas) fs.writeFileSync(path.join(dir, '.carpetas-de-maquina.json'), JSON.stringify({ schema: 1, carpetas }));
    return WD().leerJornadas(dir).sinJornadas;
  };
  const nueva = { 'mac-de-ana-b274e100': Object.fromEntries(todos.map((d) => [d, dia(d, { arnes: 3600, sesion: 7200 })])) };
  const unida = { 'mac-de-ana': { estado: 'unida', nueva: 'mac-de-ana-b274e100', declarantes: 1, desde: '2026-11-01' } };
  assert.deepStrictEqual(conCarpetas(nueva, ['mac-de-ana', 'maquina-nb'], unida), ['maquina-nb'], 'la vieja unida a una nueva que sube horas no se avisa; una máquina de verdad sin horas, sí');
  // otra máquina con el mismo nombre que sigue subiendo a la carpeta vieja: la bajada no la une, y se avisa
  assert.deepStrictEqual(conCarpetas(nueva, ['mac-de-ana'], { 'mac-de-ana': { estado: 'siguio_recibiendo', nueva: null, declarantes: 1, desde: '2026-11-01' } }), ['mac-de-ana']);
  // sin la unión (no se bajó, o no se pudo leer), el nombre parecido no alcanza: se avisa como siempre
  assert.deepStrictEqual(conCarpetas(nueva, ['mac-de-ana'], null), ['mac-de-ana']);
  // unida a una nueva que tiene la carpeta de jornadas pero ningún día: nadie sube horas, y se avisa
  const vacia = espejo({});
  fs.mkdirSync(path.join(vacia, 'mac-de-ana-b274e100', 'jornadas'), { recursive: true });
  fs.mkdirSync(path.join(vacia, 'mac-de-ana'), { recursive: true }); fs.writeFileSync(path.join(vacia, 'mac-de-ana', 's1.json'), '{}');
  fs.writeFileSync(path.join(vacia, '.carpetas-de-maquina.json'), JSON.stringify({ schema: 1, carpetas: unida }));
  assert.deepStrictEqual(WD().leerJornadas(vacia).sinJornadas, ['mac-de-ana']);
});

// 🔴 Falla con: la ficha del costo con la lista entera de modelos sin precio en letra grande, que desborda la ficha; y
// «horas por día» sin decir que las máquinas de una persona se suman aunque trabajen a la vez (19,2 h por día).
test('A240 Costo_SinPrecio_DiceCuantos_YLaListaEnChico — y las horas dicen cómo se suman', () => {
  const M = 1e6;
  const modelos = ['fable-5-2', 'opus-5-5', 'sonnet-5-5', 'haiku-5-5', 'opus-4-8', 'gpt-6-luna'];
  const porModelo = Object.fromEntries(modelos.map((m) => [m, { lectura: M, escritura: M, cache: 0 }]));
  const t = WD().armarTabla(WD().leerJornadas(espejo({ 'maquina-c': { '2026-11-09': dia2('2026-11-09', porModelo) } })), { ayer: '2026-11-09' });
  const r = WD().resumen(t, PEOPLE, {});
  for (const [idioma, cuantos, lista, titulo] of [['es', 'sin precio para 6 modelos', 'Modelos sin precio:', 'Costo estimado de la semana'], ['en', 'no price for 6 models', 'Models without a price:', 'Estimated cost this week']]) {
    const html = WD().htmlResumen(r, idioma);
    // la ficha del costo: desde su título hasta la nota que sigue a las fichas
    const desde = html.indexOf(titulo);
    assert.ok(desde >= 0, `${idioma}: la ficha del costo`);
    const ficha = html.slice(desde, html.indexOf('<p class="nota">', desde));
    assert.ok(ficha.includes(cuantos), `${idioma}: la ficha dice cuántos («${cuantos}»)`);
    const nota = new RegExp(`<div class="nota">${lista} ([^<]+)</div>`).exec(ficha);
    assert.ok(nota, `${idioma}: la lista, en chico`);
    assert.deepStrictEqual(nota[1].split(', ').sort(), [...modelos].sort(), `${idioma}: todos los modelos sin precio, nombrados`);
    // el número grande de la ficha no trae la lista
    assert.doesNotMatch(ficha.split('<div class="nota">')[0], /fable-5-2/);
  }
  const uno = WD().resumen(WD().armarTabla(WD().leerJornadas(espejo({ 'maquina-c': { '2026-11-09': dia2('2026-11-09', { 'gpt-6-luna': { lectura: M, escritura: M, cache: 0 } }) } })), { ayer: '2026-11-09' }), PEOPLE, {});
  assert.ok(WD().htmlResumen(uno, 'es').includes('sin precio para 1 modelo<'), 'el singular');
  // las horas: en cada máquina las sesiones en paralelo cuentan una vez; entre máquinas de una persona, se suman
  assert.match(WD().htmlResumen(r, 'es'), /Las horas de una persona son las horas con al menos un agente trabajando en alguna de sus máquinas: dos máquinas trabajando la misma hora cuentan una/);
  assert.match(WD().htmlResumen(r, 'en'), /A person(?:'|&#39;)s hours are the hours with at least one agent working on any of their machines/);
});

// 🔴 Falla con: en el celular, «Ver por máquina» parte cada renglón de una celda palabra por palabra («Horas con el /
// arnés / trabajando: 5.0 / h») y cada día ocupa 160 px de alto: la tabla se achica para entrar en la pantalla en vez
// de deslizarse en su caja. Cada renglón de una celda queda entero; la tabla se desliza.
test('A197 HorasEnElCelular_LosRenglonesDeUnaCeldaNoSeParten — en la tabla por máquina y en la de día por persona', () => {
  const raiz = path.join(__dirname, '..', '..');
  const css = fs.readFileSync(path.join(raiz, 'scripts', 'site', 'static', 'site.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const sel of ['table.horas td div', 'table.por-persona td div']) {
    const reglas = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].filter((m) => m[1].split(',').map((s) => s.trim()).includes(sel));
    assert.ok(reglas.some((m) => /white-space:\s*nowrap/.test(m[2])), `${sel}: cada renglón entero (white-space:nowrap)`);
  }
  // las dos tablas van en una caja que se desliza
  const src = fs.readFileSync(path.join(raiz, 'scripts', 'site', 'tabs', 'workdays.js'), 'utf8');
  assert.match(src, /<div class="desliza" tabindex="0"><table class="horas">/);
  assert.match(src, /<div class="desliza" tabindex="0"><table class="por-persona">/);
});

// 🔴 A282 (29/11): «US$ 0.00 estimado» con ningún modelo con precio. Un día medido sin tokens cuesta cero de verdad, y
// sumado a días con modelos sin precio daba un cero que parecía medido.
test('A282 Costo_SinNingunPrecio_DiceSinPrecio_NuncaCero — un día sin tokens y otros con modelos sin precio: no hay costo, hay «sin precio»', () => {
  const M = 1e6;
  const maquinas = {
    'maquina-c': {
      '2026-11-09': dia2('2026-11-09', { 'gpt-6-luna': { lectura: M, escritura: M, cache: 0 } }),
      // un día medido, sin tokens
      '2026-11-08': dia2('2026-11-08', {}),
    },
  };
  const t = WD().armarTabla(WD().leerJornadas(espejo(maquinas)), { ayer: '2026-11-09' });
  for (const precios of [{}, null]) {
    const r = WD().resumen(t, PEOPLE, precios);
    assert.strictEqual(r.semana.costo.usd, null, 'sin ningún precio, no hay costo');
    for (const idioma of ['es', 'en']) {
      const html = WD().htmlResumen(r, idioma);
      assert.doesNotMatch(html, /US\$\s?0\.00/, `${idioma}: nunca cero`);
      assert.match(html, idioma === 'es' ? /sin precio para 1 modelo/ : /no price for 1 model/);
    }
  }
  // sólo días sin tokens y nada sin precio: ahí sí es cero de verdad
  const cero = WD().resumen(WD().armarTabla(WD().leerJornadas(espejo({ 'maquina-c': { '2026-11-09': dia2('2026-11-09', {}) } })), { ayer: '2026-11-09' }), PEOPLE, {});
  assert.strictEqual(cero.semana.costo.usd, 0);
  // con un modelo con precio, el costo es el suyo y lo sin precio se dice aparte
  const mezcla = WD().resumen(WD().armarTabla(WD().leerJornadas(espejo({ 'maquina-c': { ...maquinas['maquina-c'], '2026-11-07': dia2('2026-11-07', { 'claude-opus-5-5': { lectura: M, escritura: 0, cache: 0 } }) } })), { ayer: '2026-11-09' }), PEOPLE, PRECIOS);
  assert.strictEqual(mezcla.semana.costo.usd, 4);
});

// 🔴 Falla con (10/12): «gemma4:31b» y «deepseek-v4-pro» sin precio, con la tabla que los tiene como «gemma4:31b-cloud» y
// «deepseek-v4-pro:cloud». Ollama contesta con el nombre sin el sufijo de la nube; el costo decía «parcial» por eso.
test('OH24 Costo_NombreSinSufijoDeLaNube_UsaElPrecioDeLaNube — y un precio propio gana; un nombre de la nube no se recorta', () => {
  const M = 1e6;
  const precios = {
    'gemma4:31b-cloud': { lectura: 0.14, escritura: 0.4, cache: 0.14, fuente: 'https://precios.example/ollama', fecha: '2026-11-29' },
    'deepseek-v4-pro:cloud': { lectura: 1.32, escritura: 3.96, cache: 1.32, fuente: 'https://precios.example/ollama', fecha: '2026-11-29' },
    'modelo-x': { lectura: 1, escritura: 1, cache: 0, fuente: 'https://precios.example/x', fecha: '2026-11-29' },
    'modelo-x-cloud': { lectura: 50, escritura: 50, cache: 0, fuente: 'https://precios.example/x', fecha: '2026-11-29' },
  };
  const costo = (porModelo) => {
    const t = WD().armarTabla(WD().leerJornadas(espejo({ 'maquina-c': { '2026-11-09': dia2('2026-11-09', porModelo) } })), { ayer: '2026-11-09' });
    return WD().resumen(t, PEOPLE, precios).semana.costo;
  };
  const sinSufijo = costo({ 'gemma4:31b': { lectura: M, escritura: M, cache: 0 }, 'deepseek-v4-pro': { lectura: M, escritura: 0, cache: 0 } });
  assert.deepStrictEqual(sinSufijo.sinPrecio, [], 'los dos encuentran el precio de la nube');
  assert.strictEqual(Math.round(sinSufijo.usd * 100), Math.round((0.14 + 0.4 + 1.32) * 100));
  // el nombre exacto gana: «modelo-x» tiene precio propio y no toma el de «modelo-x-cloud»
  assert.strictEqual(costo({ 'modelo-x': { lectura: M, escritura: 0, cache: 0 } }).usd, 1);
  // un nombre que ya es de la nube no se recorta para buscar otro precio
  assert.deepStrictEqual(costo({ 'modelo-y:cloud': { lectura: M, escritura: 0, cache: 0 } }).sinPrecio, ['modelo-y:cloud']);
  // un modelo sin precio en ninguna forma se sigue diciendo
  assert.deepStrictEqual(costo({ 'gemma4:12b': { lectura: M, escritura: 0, cache: 0 } }).sinPrecio, ['gemma4:12b']);
});

// 🔴 Falla con (10/12): siete avisos «sube ejecuciones pero no horas», uno por máquina, para las máquinas de laboratorio
// (su carpeta sólo trae registros y huellas de la oficina, ninguna ejecución) y para nombres viejos de una máquina que ya
// no sube nada. El aviso pedía actualizar máquinas que no existen.
test('OH25 SinHoras_SoloLasQueSubenEjecuciones_UnSoloAviso — las de laboratorio no avisan y las viejas salen con su última subida', () => {
  const todos = diasAtras('2026-11-09', 7);
  const dir = espejo({ 'maquina-a': Object.fromEntries(todos.map((d) => [d, dia(d)])) });
  const carpeta = (m, archivos) => {
    for (const [rel, txt] of Object.entries(archivos)) { fs.mkdirSync(path.dirname(path.join(dir, m, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, m, rel), txt); }
  };
  // de laboratorio: sólo registros y huellas de la oficina
  carpeta('lab-win-1', { 'registros/place.json': '{}', 'registros/cobertura.json': '{}', 'office-keys/abc.json': '{}' });
  carpeta('lab-win-2', { 'registros/place.json': '{}' });
  // con ejecuciones recientes y sin horas: hay que actualizarlas
  carpeta('maquina-nb', { '1.1-2026-11-08T1200.json': '{}', 'registros/place.json': '{}' });
  carpeta('maquina-nc', { '001-20261105101010-sin-cerrar.json': '{}' });
  // con ejecuciones de hace más de 30 días: una máquina vieja
  carpeta('maquina-old', { '1.1-2026-09-01T1959.json': '{}', '1.1-2026-10-05T0800.json': '{}' });
  const j = WD().leerJornadas(dir);
  assert.deepStrictEqual(j.sinJornadas.slice().sort(), ['maquina-nb', 'maquina-nc', 'maquina-old'], 'las de laboratorio no suben ejecuciones');
  assert.strictEqual(j.ultimaEjecucion['maquina-old'], '2026-10-05', 'la ejecución más nueva');
  const r = WD().resumen(WD().armarTabla(j, { ayer: '2026-11-09' }), PEOPLE);
  assert.deepStrictEqual(r.sinHoras, ['maquina-nb', 'maquina-nc']);
  assert.deepStrictEqual(r.viejas, [{ maquina: 'maquina-old', ultima: '2026-10-05' }]);
  for (const [idioma, aviso, vieja] of [['es', /Suben ejecuciones pero no horas: maquina-nb, maquina-nc\. Actualizá el arnés/, /Máquinas viejas, sin ejecuciones en los últimos 30 días: maquina-old \(última subida: [^)]+\)/], ['en', /upload runs but no hours: maquina-nb, maquina-nc\./, /Old machines, with no runs in the last 30 days: maquina-old \(last upload: [^)]+\)/]]) {
    const html = WD().htmlResumen(r, idioma);
    assert.strictEqual((html.match(/class="aviso"/g) || []).length, 1, `${idioma}: un solo aviso`);
    assert.match(html, aviso);
    assert.match(html, vieja);
    assert.doesNotMatch(html, /lab-win/, `${idioma}: las de laboratorio no salen`);
  }
  // una sola máquina, con una ejecución sin fecha en el nombre: se avisa (no se sabe si es vieja), con el texto de una
  const uno = espejo({ 'maquina-a': Object.fromEntries(todos.map((d) => [d, dia(d)])) });
  fs.mkdirSync(path.join(uno, 'maquina-nd'), { recursive: true }); fs.writeFileSync(path.join(uno, 'maquina-nd', 's1.json'), '{}');
  const r1 = WD().resumen(WD().armarTabla(WD().leerJornadas(uno), { ayer: '2026-11-09' }), PEOPLE);
  assert.deepStrictEqual([r1.sinHoras, r1.viejas], [['maquina-nd'], []]);
  assert.match(WD().htmlResumen(r1, 'es'), /maquina-nd sube ejecuciones pero no horas: actualizá el arnés en esa máquina\./);
});

// 🔴 Falla con (10/12): un día de una persona con dos máquinas daba 31,5 h (20,8 + 10,7): las máquinas se sumaban aunque
// trabajaran a la vez. Con los tramos de cada máquina, el sitio cuenta las horas con al menos un agente trabajando.
test('OH26 Horas_TramosDeVariasMaquinas_SeUnen — dos máquinas a la vez cuentan una hora; sin tramos se suman y lo dicen', () => {
  const H = 3600;
  // los tramos cuentan desde la medianoche UTC de la fecha
  const conTramos = (d, tramos) => {
    const arnes = tramos.reduce((a, [x, y]) => a + y - x, 0);
    return { ...dia(d, { horas: { arnes_segundos: arnes, sesion_segundos: arnes, sesiones: 1, medido: true, tramos } }), v: 2 };
  };
  const leer = (maquinas) => {
    const t = WD().armarTabla(WD().leerJornadas(espejo(maquinas)), { ayer: '2026-11-09' });
    return WD().resumen(t, PEOPLE).personas.find((p) => p.persona === 'ana@acme.example').dias['2026-11-09'];
  };
  // de 8 a 20 en una y de 10 a 23 en la otra: la unión es de 8 a 23, 15 h (la suma daría 25 h)
  assert.deepStrictEqual(leer({ 'maquina-a': { '2026-11-09': conTramos('2026-11-09', [[8 * H, 20 * H]]) }, 'maquina-b': { '2026-11-09': conTramos('2026-11-09', [[10 * H, 23 * H]]) } }),
    { estado: 'medido', segundos: 15 * H, sumado: false });
  // tramos de una zona al oeste: de 22 h a 26 h UTC (pasan la medianoche UTC) se juntan con los de 25 h a 27 h
  assert.deepStrictEqual(leer({ 'maquina-a': { '2026-11-09': conTramos('2026-11-09', [[22 * H, 26 * H]]) }, 'maquina-b': { '2026-11-09': conTramos('2026-11-09', [[25 * H, 27 * H]]) } }),
    { estado: 'medido', segundos: 5 * H, sumado: false });
  // una sin tramos (arnés de antes): se suman, y lo dice
  assert.deepStrictEqual(leer({ 'maquina-a': { '2026-11-09': conTramos('2026-11-09', [[8 * H, 20 * H]]) }, 'maquina-b': { '2026-11-09': dia('2026-11-09', { arnes: 2 * H, sesion: 2 * H }) } }),
    { estado: 'medido', segundos: 14 * H, sumado: true });
  // una sola máquina trabajando: sus horas, aunque no traiga tramos
  assert.deepStrictEqual(leer({ 'maquina-a': { '2026-11-09': dia('2026-11-09', { arnes: 2 * H, sesion: 2 * H }) }, 'maquina-b': { '2026-11-09': dia('2026-11-09', { arnes: 0, sesion: 0 }) } }),
    { estado: 'medido', segundos: 2 * H, sumado: false });
  // tramos que no cierran con las horas del día, o que se pisan: el día se lee igual, sin tramos (se suma)
  for (const malos of [[[8 * H, 9 * H]], [[8 * H, 12 * H], [10 * H, 11 * H]]]) {
    const raro = { ...dia('2026-11-09', { horas: { arnes_segundos: 4 * H, sesion_segundos: 4 * H, sesiones: 1, medido: true, tramos: malos } }), v: 2 };
    assert.ok(WD().validarDia(raro, '2026-11-09').ok, 'el día se sigue leyendo');
    assert.strictEqual(WD().validarDia(raro, '2026-11-09').horas.tramos, undefined, 'sin los tramos que no tienen la forma');
  }
});

// 🔴 Falla con (10/12): «no medido» mezclaba no trabajar, la máquina apagada y la subida que falla. Cada subida arma los
// 30 días anteriores y salta los días sin ninguna sesión: un día sin archivo antes de lo que la máquina ya subió es «sin
// actividad». El día de place.json es UTC: sólo asegura hasta dos días antes.
test('OH27 DiaADia_CuatroEstados — sin actividad sólo si se sabe, sin subir, horas no medidas y el fin de semana sombreado', () => {
  const lugar = (dir, m, day) => { fs.mkdirSync(path.join(dir, m, 'registros'), { recursive: true }); fs.writeFileSync(path.join(dir, m, 'registros', 'place.json'), JSON.stringify({ day })); };
  const dir = espejo({
    'maquina-a': { '2026-11-05': dia('2026-11-05'), '2026-11-04': dia('2026-11-04', { horas: { medido: false, motivo: 'el gancho de estado no anotó ese día (apagado o sin instalar)' } }) },
    'maquina-c': { '2026-11-09': dia('2026-11-09') },
  });
  // ana subió el 8 UTC: asegura hasta el 6 (el 7 pudo estar abierto en su zona)
  lugar(dir, 'maquina-a', '2026-11-08');
  const t = WD().armarTabla(WD().leerJornadas(dir), { ayer: '2026-11-09' });
  const r = WD().resumen(t, PEOPLE);
  const ana = r.personas.find((p) => p.persona === 'ana@acme.example');
  assert.deepStrictEqual(['2026-11-09', '2026-11-08', '2026-11-07', '2026-11-06', '2026-11-05', '2026-11-04'].map((d) => ana.dias[d].estado), ['sin_subir', 'sin_subir', 'sin_subir', 'sin_actividad', 'medido', 'horas_no_medidas']);
  // beto tiene subido el 9: los días anteriores sin archivo son sin actividad
  assert.strictEqual(r.personas.find((p) => p.persona === 'beto@acme.example').dias['2026-11-08'].estado, 'sin_actividad');
  for (const [idioma, sinSubir, noMedidas] of [['es', 'sin subir', 'horas no medidas'], ['en', 'not uploaded', 'hours not measured']]) {
    const html = WD().htmlDiaPorPersona(t, r, idioma);
    assert.match(html, new RegExp(`>${sinSubir}</td>`));
    assert.match(html, new RegExp(`>${noMedidas}</td>`));
    assert.match(html, /class="sin-actividad[^"]*"[^>]*>—<\/td>/);
    // del 11/10 al 9/11 de 2026 hay 9 días de sábado o domingo (el 11/10 es domingo)
    assert.strictEqual((html.match(/<th class="finde">/g) || []).length, 9, `${idioma}: los sábados y domingos de los 30 días`);
    // ana tiene datos hasta el 6 (viernes): del 7 al 9 hay un solo día hábil, y no se avisa
    assert.doesNotMatch(WD().htmlResumen(r, idioma), /class="aviso"/);
  }

  // dos máquinas: la b subió hasta el 9; la a venía subiendo y se cortó después del 3. Del 4 al 8 no se sabe si la a trabajó
  const dos = espejo({ 'maquina-a': { '2026-11-03': dia('2026-11-03') }, 'maquina-b': { '2026-11-09': dia('2026-11-09'), '2026-11-01': dia('2026-11-01') } });
  const r2 = WD().resumen(WD().armarTabla(WD().leerJornadas(dos), { ayer: '2026-11-09' }), PEOPLE);
  const ana2 = r2.personas.find((p) => p.persona === 'ana@acme.example');
  assert.deepStrictEqual(['2026-11-08', '2026-11-05', '2026-11-02'].map((d) => ana2.dias[d].estado), ['sin_subir', 'sin_subir', 'sin_actividad'], 'el 2 lo saben las dos');
  // la a subió por última vez el 4 (trajo el 3): del 5 al 9 faltan el 5, 6 y 9, tres días hábiles; se avisa, con su persona
  for (const [idioma, aviso] of [['es', /Sin subir hace más de 2 días hábiles: maquina-a de ana@acme\.example \(última subida: [^)]+\)/], ['en', /Nothing uploaded for more than 2 working days: ana@acme\.example(?:'|&#39;)s maquina-a \(last upload/]]) {
    const html = WD().htmlResumen(r2, idioma);
    assert.match(html, aviso);
    assert.doesNotMatch(html, /maquina-b (?:de|\()/, `${idioma}: la que sube no se avisa`);
  }
  // una máquina que no sube nada desde más de una semana antes de un día no cuenta para ese día
  const vieja = espejo({ 'maquina-a': { '2026-10-20': dia('2026-10-20') }, 'maquina-b': { '2026-11-09': dia('2026-11-09'), '2026-11-02': dia('2026-11-02') } });
  const ana3 = WD().resumen(WD().armarTabla(WD().leerJornadas(vieja), { ayer: '2026-11-09' }), PEOPLE).personas.find((p) => p.persona === 'ana@acme.example');
  assert.strictEqual(ana3.dias['2026-11-05'].estado, 'sin_actividad');
});

// 🔴 Falla con (10/12): una persona cuya máquina cambió de carpeta en el buzón salía «no medido»: la carpeta nueva no estaba
// asignada a nadie. La misma huella de máquina es la misma máquina; y un día que subió por las dos carpetas cuenta una vez.
test('OH28 Huella_MismaMaquina_MismaPersona_ElDiaCuentaUnaVez', () => {
  const dir = espejo({
    'maquina-a': { '2026-11-08': dia('2026-11-08', { arnes: 3600, lectura: 1000, escritura: 0 }) },
    // la carpeta nueva de la misma máquina: volvió a subir el 8 sin horas y trae el 9
    'maquina-a-nueva': { '2026-11-08': dia('2026-11-08', { horas: { medido: false, motivo: 'el gancho de estado no anotó ese día (apagado o sin instalar)' }, lectura: 1000, escritura: 0 }), '2026-11-09': dia('2026-11-09', { arnes: 7200, sesion: 7200, lectura: 500, escritura: 0 }) },
    // otra máquina sin asignar y con otra huella: sigue saliendo con su nombre
    'maquina-z': { '2026-11-09': dia('2026-11-09') },
  });
  const lugar = (m, huella) => { fs.mkdirSync(path.join(dir, m, 'registros'), { recursive: true }); fs.writeFileSync(path.join(dir, m, 'registros', 'place.json'), JSON.stringify({ day: '2026-11-10', machine_id: { fingerprint: huella } })); };
  lugar('maquina-a', 'aaaaaaaaaaaaaaaa'); lugar('maquina-a-nueva', 'aaaaaaaaaaaaaaaa'); lugar('maquina-z', 'ffffffffffffffff');
  const lugar2 = (d, m, huella) => { fs.mkdirSync(path.join(d, m, 'registros'), { recursive: true }); fs.writeFileSync(path.join(d, m, 'registros', 'place.json'), JSON.stringify({ day: '2026-11-10', machine_id: { fingerprint: huella } })); };
  const people = { machines: { 'maquina-a': PEOPLE.machines['maquina-a'] } };
  const r = WD().resumen(WD().armarTabla(WD().leerJornadas(dir), { ayer: '2026-11-09' }), people);
  const ana = r.personas.find((p) => p.persona === 'ana@acme.example');
  assert.deepStrictEqual(ana.maquinas, ['maquina-a', 'maquina-a-nueva'], 'la carpeta nueva es de ana');
  assert.strictEqual(ana.segundos, 3600 + 7200);
  assert.strictEqual(ana.tokens, 1000 + 500, 'el 8, que subió por las dos carpetas, cuenta una vez');
  assert.ok(r.personas.some((p) => p.persona === 'maquina-z' && p.sinPersona), 'otra huella no se junta');
  // una carpeta oculta sigue oculta aunque tenga la huella de una asignada
  const oculta = WD().resumen(WD().armarTabla(WD().leerJornadas(dir), { ayer: '2026-11-09' }), { ...people, hidden_machines: { 'maquina-a-nueva': { reason: 'not-team', hidden_by: 'lider@acme.example', hidden_on: '2026-11-02' } } });
  assert.deepStrictEqual(oculta.personas.find((p) => p.persona === 'ana@acme.example').maquinas, ['maquina-a']);
  // la misma huella con tokens distintos ese día: son dos máquinas (una copia de la misma imagen) y cuentan las dos
  const copia = espejo({ 'maquina-a': { '2026-11-09': dia('2026-11-09', { arnes: 3600, sesion: 3600, lectura: 1000, escritura: 0 }) }, 'maquina-a-copia': { '2026-11-09': dia('2026-11-09', { arnes: 7200, sesion: 7200, lectura: 500, escritura: 0 }) } });
  lugar2(copia, 'maquina-a', 'aaaaaaaaaaaaaaaa'); lugar2(copia, 'maquina-a-copia', 'aaaaaaaaaaaaaaaa');
  const ambas = WD().resumen(WD().armarTabla(WD().leerJornadas(copia), { ayer: '2026-11-09' }), people).personas.find((p) => p.persona === 'ana@acme.example');
  assert.strictEqual(ambas.tokens, 1500);
  assert.deepStrictEqual(ambas.dias['2026-11-09'], { estado: 'medido', segundos: 3600 + 7200, sumado: true });
  // dos carpetas de la misma huella sin persona: una sola fila, y el día repetido cuenta una vez
  const sinNadie = WD().resumen(WD().armarTabla(WD().leerJornadas(dir), { ayer: '2026-11-09' }), {});
  const filas = sinNadie.personas.filter((p) => p.maquinas.includes('maquina-a') || p.maquinas.includes('maquina-a-nueva'));
  assert.strictEqual(filas.length, 1, 'una fila para la máquina');
  assert.strictEqual(filas[0].sinPersona, true, 'y dice que no tiene persona');
  assert.match(WD().htmlResumen(sinNadie, 'es'), /maquina-a · sin persona asignada/);
  assert.strictEqual(filas[0].tokens, 1000 + 500);
  // la carpeta vieja de una máquina que sube por la nueva no se avisa como «sin subir»
  const conVieja = espejo({ 'maquina-a': { '2026-10-30': dia('2026-10-30') }, 'maquina-a-nueva': { '2026-11-09': dia('2026-11-09') } });
  lugar2(conVieja, 'maquina-a', 'aaaaaaaaaaaaaaaa'); lugar2(conVieja, 'maquina-a-nueva', 'aaaaaaaaaaaaaaaa');
  fs.writeFileSync(path.join(conVieja, 'maquina-a', 'registros', 'place.json'), JSON.stringify({ day: '2026-10-31', machine_id: { fingerprint: 'aaaaaaaaaaaaaaaa' } }));
  assert.deepStrictEqual(WD().resumen(WD().armarTabla(WD().leerJornadas(conVieja), { ayer: '2026-11-09' }), people).sinSubir, []);
});
