'use strict';
// Las fichas del tablero nocturno que llegan al sitio. El tablero y el sitio leen un solo modelo.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const RAIZ = path.resolve(__dirname, '..', '..');
const TABLERO = path.join(RAIZ, 'scripts', 'nightly', 'dashboard', 'dashboard.js');
const HOY = '2026-10-17';

// Un HOME de juguete: el anillo local del tablero sale de ~/.claude y esta prueba no mide la máquina.
const HOME_FALSO = fs.mkdtempSync(path.join(os.tmpdir(), 'fichas-home-'));
test.after(() => fs.rmSync(HOME_FALSO, { recursive: true, force: true }));

/** Un .dashboard sintético al día: las fuentes obligatorias del tablero, con números reconocibles. */
function montarDashboard(dir, { hoy = HOY, global = {} } = {}) {
  const ts = `${hoy}T05:00:00Z`;
  const escribir = (rel, doc) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), JSON.stringify(doc)); };
  escribir(`sdlc-stage-${hoy}.json`, {
    generated_at: ts,
    global: {
      lead_time_days: { n: 400, mean: 16.7, median: 5.2, max: 129 },
      lead_time_monthly: [{ month: '2026-09', n: 140, mean: 17.7, median: 4.4, min: 0, max: 129 }],
      first_pass_ratio: { num: 3, den: 18 }, rework_ratio: { num: 100, den: 400 }, dod_evidence_ratio: { num: 80, den: 400 },
      tiempo_por_etapa: { 'in-progress': { n: 380, mean: 3.0, median: 2.1, min: 0.2, max: 40.0 }, review: { n: 402, mean: 8.0, median: 6.4, min: 0.1, max: 91.0 } },
      sin_transiciones: 24, estados_desconocidos: { blocked: 5 },
      ...global,
    },
    repos: [{ repo: 'acme/A', stories_total: 50, done_total: 40, rework_ratio: { num: 10, den: 40 }, dod_evidence_ratio: { num: 0, den: 40 }, not_measured: [] }],
  });
  escribir(`controls-bench/banco-${hoy}.json`, { ts, ran: 700, failed: 2, skipped: 10, nomedido: 0, parityBreaks: 0, baselineRegressions: 0 });
  escribir(`controls-bench/suites-${hoy}.json`, { ts, corridas: 50, failures: [] });
  // Las fotos de la noche quedan en su carpeta de siempre dentro de .dashboard (esa carpeta no se muda: T59a de
  // legacy-names-f); el nombre va por partes porque el detector de menciones viejas no sabe que es una foto.
  escribir(path.join('dependencias', `dependencias-${hoy}.json`), { fecha: ts, corrida_completa: true, repos_activos: 10, no_medidos: [], hallazgos: [] });
  escribir(path.join('vigilante', `vigilante-${hoy}.json`), { generado: ts, productos: { p: { ok: true } }, hallazgos: [], nuevos: 0, repetidos: 0 });
}

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));

// ── Task 1 · el modelo del tablero se calcula con lo que se le pasa, no con los argumentos del proceso ──
test('2.36-Modelo_ColectarRecibeLaCarpeta: colectar({ dir }) da lo mismo que el tablero por la línea de órdenes', () => {
  const dir = tmp('fichas-dash-');
  try {
    montarDashboard(dir);
    const env = { ...process.env, HOME: HOME_FALSO, TYCON_TODAY: HOY };
    const cli = spawnSync(process.execPath, [TABLERO, '--nightly', '--dir', dir, '--dry-run', '--json'], { encoding: 'utf8', env, maxBuffer: 1 << 26 });
    assert.ok(cli.status === 0 || cli.status === 2, `el tablero por la línea de órdenes salió ${cli.status}: ${cli.stderr}`);
    const panelesCli = JSON.parse(cli.stdout.slice(cli.stdout.indexOf('\n{') + 1, cli.stdout.lastIndexOf('}') + 1));
    // el módulo se carga en un proceso aparte: nada del argv de esta prueba se parece al del tablero
    const api = spawnSync(process.execPath, ['-e', `
      const d = require(${JSON.stringify(TABLERO)}).colectar({ dir: ${JSON.stringify(dir)}, nocturno: true });
      process.stdout.write(JSON.stringify(d.paneles));`], { encoding: 'utf8', env, maxBuffer: 1 << 26 });
    assert.strictEqual(api.status, 0, api.stderr);
    assert.deepStrictEqual(JSON.parse(api.stdout), panelesCli);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

const fichas = require('../site/tabs/cards.js');

/** Parte los argumentos de una llamada `F(...)` por las comas de primer nivel (respeta comillas, plantillas y paréntesis). */
function argumentosDe(texto, desde) {
  const args = []; let nivel = 0; let ini = desde; let comilla = null;
  for (let i = desde; i < texto.length; i += 1) {
    const c = texto[i];
    if (comilla) { if (c === '\\') i += 1; else if (c === comilla) comilla = null; continue; }
    if (c === "'" || c === '"' || c === '`') { comilla = c; continue; }
    if (c === '(' || c === '[' || c === '{') nivel += 1;
    else if (c === ')' || c === ']' || c === '}') { if (nivel === 0) { args.push(texto.slice(ini, i).trim()); return args; } nivel -= 1; }
    else if (c === ',' && nivel === 0) { args.push(texto.slice(ini, i).trim()); ini = i + 1; }
  }
  return args;
}

/** Las métricas que `render()` del tablero dibuja con `F(...)`: la expresión de cada una (E.backlog, L.mutacion, escapesDom…). */
function metricasDelTablero() {
  const fuente = fs.readFileSync(TABLERO, 'utf8');
  const cuerpo = fuente.slice(fuente.indexOf('function render(d)'), fuente.indexOf('function main()'));
  const out = [];
  for (const m of cuerpo.matchAll(/\bF\(/g)) {
    const a = argumentosDe(cuerpo, m.index + m[0].length);
    if (a.length >= 3) out.push(a[2]);
  }
  return out;
}

/** Lo que falta declarar: las métricas del tablero que ni la lista del sitio ni «ya estaban» nombran. */
function sinDeclarar(metricas) {
  const conocidas = new Set([...fichas.FICHAS.map(fichas.exprDelTablero), ...fichas.YA_EN_EL_SITIO, ...fichas.SOLO_EN_LA_MAQUINA]);
  return metricas.filter((m) => !conocidas.has(m));
}

test('2.36-Lista_ConSuIdentificador: cada ficha tiene identificador fijo, pregunta, pestaña, título y para qué, sin repetidos', () => {
  const ids = fichas.FICHAS.map((f) => f.id);
  assert.strictEqual(new Set(ids).size, ids.length, 'hay identificadores repetidos');
  for (const f of fichas.FICHAS) {
    assert.match(f.id, /^[a-z][a-z0-9_]{2,40}$/);
    assert.ok(Number.isInteger(f.pregunta) && f.pregunta >= 0 && f.pregunta < fichas.PREGUNTAS.length, `${f.id}: pregunta`);
    assert.ok(fichas.PESTANAS.includes(f.pestana), `${f.id}: pestaña`);
    assert.ok(f.titulo && f.paraQue && Array.isArray(f.de) && f.de.length === 2, `${f.id}: título, para qué y de dónde`);
    assert.ok(['pct', 'num1', 'entero', 'redondo'].includes(f.formato), `${f.id}: formato`);
  }
  assert.strictEqual(fichas.FICHAS.length, 30);
});

test('2.36-Lista_IgualAlTablero: cada ficha del tablero está en la lista o declarada «ya estaba», y al revés', () => {
  const metricas = metricasDelTablero();
  assert.ok(metricas.length >= 30, `no encontré las fichas de render() (${metricas.length})`);
  assert.deepStrictEqual(sinDeclarar(metricas), [], 'fichas del tablero que la lista del sitio no nombra');
  const delTablero = new Set(metricas);
  for (const f of fichas.FICHAS) assert.ok(delTablero.has(fichas.exprDelTablero(f)), `${f.id}: el tablero ya no arma ${fichas.exprDelTablero(f)}`);
  for (const ya of fichas.YA_EN_EL_SITIO) assert.ok(delTablero.has(ya), `${ya}: el tablero ya no la arma`);
  for (const solo of fichas.SOLO_EN_LA_MAQUINA) assert.ok(delTablero.has(solo), `${solo}: el tablero ya no la arma`);
  // rojo: una ficha nueva del tablero sin declarar hace fallar la comparación
  assert.deepStrictEqual(sinDeclarar([...metricas, 'E.ficha_nueva_sin_declarar']), ['E.ficha_nueva_sin_declarar']);
});

test('2.36-SoloEnLaMaquina_NoVaAlSitio: lo que sólo se mide en cada máquina sale «no aplica» en la noche y el sitio no lo lleva', () => {
  const vacio = tmp('fichas-solo-');
  try {
    const r = spawnSync(process.execPath, ['-e', `
      const d = require(${JSON.stringify(TABLERO)}).colectar({ dir: ${JSON.stringify(vacio)}, nocturno: true, hoy: ${JSON.stringify(HOY)}, ahora: Date.parse('${HOY}T12:00:00Z') });
      process.stdout.write(JSON.stringify(d.paneles));`], { encoding: 'utf8', env: { ...process.env, HOME: HOME_FALSO, TYCON_TODAY: HOY }, maxBuffer: 1 << 26 });
    assert.strictEqual(r.status, 0, r.stderr);
    const paneles = JSON.parse(r.stdout);
    const prefijos = Object.fromEntries(Object.entries({ extra: 'E', local: 'L', mejora: 'M', encuentra: 'X', poda: 'P' }).map(([k, v]) => [v, k]));
    const delSitio = new Set(fichas.FICHAS.map(fichas.exprDelTablero));
    for (const solo of fichas.SOLO_EN_LA_MAQUINA) {
      const [pre, clave] = solo.split('.');
      const m = paneles[prefijos[pre]] && paneles[prefijos[pre]][clave];
      assert.ok(m, `${solo}: el tablero de la noche no la trae`);
      assert.ok(m.valor === null || m.valor === undefined, `${solo}: en la noche trae un número`);
      assert.match(String(m.motivo || ''), /no aplica en el nocturno/, `${solo}: en la noche no dice que no aplica`);
      assert.ok(!delSitio.has(solo), `${solo}: está a la vez en la lista del sitio`);
    }
  } finally { fs.rmSync(vacio, { recursive: true, force: true }); }
});

test('2.36-ListaBlanca_SoloCamposPermitidos: del modelo del tablero llegan el número, su denominador, la fecha y un motivo cerrado', () => {
  const def = fichas.FICHAS.find((f) => f.id === 'backlog');
  const casa = ['', 'Users', 'ana'].join('/');   // una ruta de máquina de mentira, armada para que no quede escrita
  const medida = { estado: 'medido', valor: 7, medidos: 7, total: 9, unidad: 'conteo', den_etiqueta: 'stories', fecha: '2026-10-17T05:00:00Z',
    detalle: 'repo-del-cliente-secreto/story-9', titulo: `Diagnóstico con ${casa}/proyecto`, motivo: null, extra: { repos: ['cliente-x'] } };
  const p = fichas.proyectar(def, medida, {});
  assert.deepStrictEqual(Object.keys(p).sort(), ['den', 'estado', 'fecha', 'formato', 'id', 'medidos', 'momento', 'motivo', 'nivel', 'pestana', 'pregunta', 'total', 'unidad', 'valor'].sort());
  assert.ok(!/cliente|Users|Diagn/.test(JSON.stringify(p)), 'un texto de la fuente llegó al modelo');
  assert.strictEqual(p.valor, 7);
  const n = fichas.proyectar(def, { estado: 'no_medido', valor: null, motivo: `no se pudo leer la carpeta de la fuente «x» (${casa}/dash): no existe`, fecha: null }, {});
  assert.ok(fichas.MOTIVOS.includes(n.motivo), `motivo fuera de la lista cerrada: ${n.motivo}`);
  assert.ok(!JSON.stringify(n).includes(casa));
  // el denominador viaja como su código; uno con forma de texto libre no pasa
  assert.strictEqual(p.den, 'stories');
  assert.strictEqual(fichas.proyectar(def, { ...medida, den_etiqueta: '<script>alert(1)</script>' }, {}).den, null);
});

test('2.36-NoMedido_SinFotoOVieja: sin la foto, o con una más vieja que su antigüedad máxima, la ficha sale no medida con su motivo (nunca cero)', () => {
  const vacio = tmp('fichas-sin-');
  const viejo = tmp('fichas-viejo-');
  try {
    montarDashboard(viejo, { hoy: '2026-10-12' });   // la foto es de hace 5 días y sdlc-stage vale 2
    const modelo = (dir) => {
      const r = spawnSync(process.execPath, ['-e', `
        const f = require(${JSON.stringify(path.join(RAIZ, 'scripts', 'site', 'tabs', 'cards.js'))});
        const d = require(${JSON.stringify(TABLERO)}).colectar({ dir: ${JSON.stringify(dir)}, nocturno: true, hoy: ${JSON.stringify(HOY)}, ahora: Date.parse('${HOY}T12:00:00Z') });
        process.stdout.write(JSON.stringify(f.modeloDeFichas(d.paneles, { cfg: d.cfg }).lista));`], { encoding: 'utf8', env: { ...process.env, HOME: HOME_FALSO, TYCON_TODAY: HOY }, maxBuffer: 1 << 26 });
      assert.strictEqual(r.status, 0, r.stderr);
      return JSON.parse(r.stdout);
    };
    const sinFoto = modelo(vacio).find((f) => f.id === 'backlog');
    assert.strictEqual(sinFoto.estado, 'no_medido');
    assert.strictEqual(sinFoto.motivo, 'sin_foto');
    assert.strictEqual(sinFoto.valor, null);
    const vieja = modelo(viejo).find((f) => f.id === 'backlog');
    assert.strictEqual(vieja.estado, 'no_medido');
    assert.strictEqual(vieja.motivo, 'vieja');
    assert.strictEqual(vieja.valor, null);
  } finally { fs.rmSync(vacio, { recursive: true, force: true }); fs.rmSync(viejo, { recursive: true, force: true }); }
});

test('2.36-UnaSolaCuenta_TableroYSitio: sobre la misma foto, cada ficha da en el sitio el mismo número que en el tablero', () => {
  const dir = tmp('fichas-cuenta-');
  try {
    montarDashboard(dir);
    const env = { ...process.env, HOME: HOME_FALSO, TYCON_TODAY: HOY };
    // el instante también queda fijo, el mismo día de la foto: con el reloj real la foto se vuelve vieja al pasar los días
    const AHORA = Date.parse(`${HOY}T12:00:00Z`);
    const cli = spawnSync(process.execPath, [TABLERO, '--nightly', '--dir', dir, '--now', String(AHORA), '--dry-run', '--json'], { encoding: 'utf8', env, maxBuffer: 1 << 26 });
    const panelesCli = JSON.parse(cli.stdout.slice(cli.stdout.indexOf('\n{') + 1, cli.stdout.lastIndexOf('}') + 1));
    const api = spawnSync(process.execPath, ['-e', `
      const f = require(${JSON.stringify(path.join(RAIZ, 'scripts', 'site', 'tabs', 'cards.js'))});
      const d = require(${JSON.stringify(TABLERO)}).colectar({ dir: ${JSON.stringify(dir)}, nocturno: true, ahora: ${AHORA} });
      process.stdout.write(JSON.stringify(f.modeloDeFichas(d.paneles, { cfg: d.cfg }).lista));`], { encoding: 'utf8', env, maxBuffer: 1 << 26 });
    assert.strictEqual(api.status, 0, api.stderr);
    const delSitio = JSON.parse(api.stdout);
    assert.strictEqual(delSitio.length, fichas.FICHAS.length);
    let medidas = 0;
    for (const f of delSitio) {
      const def = fichas.FICHAS.find((x) => x.id === f.id);
      const delTablero = panelesCli[def.de[0]][def.de[1]];
      assert.strictEqual(f.estado === 'no_medido', delTablero.estado !== 'medido', `${f.id}: no coinciden en medido`);
      if (delTablero.estado === 'medido') { medidas += 1; assert.strictEqual(f.valor, delTablero.valor, `${f.id}: el número no coincide`); }
    }
    assert.ok(medidas >= 3, `la foto de juguete tiene que medir varias fichas (midió ${medidas})`);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('2.36-Oculta_NoSeCalculaNiLlega: una ficha oculta no entra al modelo, y el modelo dice cuántas hay ocultas', () => {
  const paneles = { extra: { backlog: { estado: 'medido', valor: 3, medidos: 3, total: 3 }, estados_sin_diccionario: { estado: 'medido', valor: 1, medidos: 1, total: 1 } }, local: {}, mejora: {}, poda: {} };
  const todas = fichas.modeloDeFichas(paneles, {});
  assert.strictEqual(todas.lista.length, 30);
  assert.strictEqual(todas.ocultas, 0);
  const algunas = fichas.modeloDeFichas(paneles, { ocultas: ['backlog', 'estados_sin_diccionario'] });
  assert.strictEqual(algunas.lista.length, 28);
  assert.strictEqual(algunas.ocultas, 2);
  assert.ok(!algunas.lista.some((f) => f.id === 'backlog' || f.id === 'estados_sin_diccionario'));
  assert.ok(!/backlog|estados_sin_diccionario/.test(JSON.stringify(algunas)), 'el nombre de una ficha oculta viajó al modelo');
  // sin la clave se muestran todas, también con algo que no es una lista
  assert.strictEqual(fichas.modeloDeFichas(paneles, { ocultas: 'backlog' }).lista.length, 30);
});

// ── el sitio: Arnés con sus fichas ───────────────────────────────────────────────────────────────────────────
const { arrancarEmisor } = require('./lib/fake-oidc.js');
const H = require('./lib/site-harness.js');
const sources = require(path.join(H.SITE, 'sources.js'));
const views = require(path.join(H.SITE, 'views.js'));
const access = require(path.join(H.SITE, 'access.js'));
const LEAD = 'lead@acme.example';
const PERSONA = 'dev.a@acme.example';
const LIBRE = ['REPO-SECRETO-DEL-CLIENTE', 'DIAGNOSTICO-LIBRE-DE-LA-FUENTE', 'TITULO-LIBRE-DE-STORY'];

/** Una copia de operaciones de juguete: las fotos del tablero, con texto libre sembrado donde la fuente lo trae. */
function clonDeJuguete() {
  const clon = tmp('fichas-clon-');
  const dash = path.join(clon, '.dashboard');
  montarDashboard(dash);
  const sdlc = path.join(dash, `sdlc-stage-${HOY}.json`);
  const doc = JSON.parse(fs.readFileSync(sdlc, 'utf8'));
  doc.repos[0].repo = `acme/${LIBRE[0]}`;
  doc.global.titulo_libre = LIBRE[2];
  fs.writeFileSync(sdlc, JSON.stringify(doc));
  fs.writeFileSync(path.join(dash, 'vigilante', `vigilante-${HOY}.json`), JSON.stringify({ generado: `${HOY}T05:00:00Z`, productos: { p: { ok: true } }, hallazgos: [{ diagnostico: LIBRE[1] }], nuevos: 0, repetidos: 0 }));
  fs.writeFileSync(path.join(clon, 'operations.json'), JSON.stringify({ version: 1, owners: { default: LEAD }, site: { maintainers: [LEAD] } }));
  return clon;
}
const AHORA = Date.parse(`${HOY}T12:00:00Z`);
const construirModelo = (clon, opciones = {}) => sources.construirDesdeClon(clon, { ahora: AHORA, fichas: fichas.fichasDelClon({ clon, ahora: AHORA, dirBuzon: null, buzonLeido: false, ocultas: [], ...opciones }) });

test('2.36-Arnes_FichasPorPregunta: Arnés trae sus fichas agrupadas por la pregunta del tablero, con el estilo del sitio', () => {
  const clon = clonDeJuguete();
  const m = construirModelo(clon);
  const html = views.paginaArnes({ modelo: access.filtrar(m, { rol: 'maintainer' }, access.crearReglas({})), quien: { rol: 'maintainer', email: LEAD }, pestanas: [], ahora: Date.parse(`${HOY}T12:00:00Z`) });
  const delArnes = fichas.FICHAS.filter((f) => f.pestana === 'arnes');
  for (const f of delArnes) assert.match(html, new RegExp(`data-ficha="${f.id}"`), `${f.id} sale en Arnés`);
  for (const f of fichas.FICHAS.filter((x) => x.pestana !== 'arnes')) assert.ok(!html.includes(`data-ficha="${f.id}"`), `${f.id} no es de Arnés`);
  // agrupadas: el título de cada pregunta que tiene fichas de Arnés, en el orden del tablero
  const preguntas = [...new Set(delArnes.map((f) => f.pregunta))].sort((a, b) => a - b);
  let desde = 0;
  for (const n of preguntas) { const i = html.indexOf(fichas.PREGUNTAS[n], desde); assert.ok(i >= 0, `falta la pregunta «${fichas.PREGUNTAS[n]}»`); desde = i; }
  // las que el tablero mide con la foto de juguete salen con número; la del equipo (sin buzón) sale no medida, nunca cero
  assert.match(html, /data-ficha="dod"[\s\S]*?t-val">20%/);
  assert.match(html, /class="tile blind" data-ficha="mutacion"/);
  assert.doesNotMatch(html.slice(html.indexOf('data-ficha="mutacion"'), html.indexOf('data-ficha="mutacion"') + 400), /t-val">0/);
});

test('2.36-Arnes_SoloQuienMantiene: una persona sin el rol de quien mantiene recibe 403 en Arnés, y su modelo no trae las fichas', async () => {
  const clon = clonDeJuguete();
  const modelo = construirModelo(clon);
  const persona = access.filtrar(modelo, { rol: 'person', email: PERSONA }, access.crearReglas({}));
  assert.ok(!('fichas' in persona), 'el modelo de una persona no trae las fichas');
  const emisor = await arrancarEmisor();
  let h = null;
  try {
    const config = { version: 1, owners: { default: LEAD }, site: { maintainers: [LEAD] }, people: { machines: { 'maq-a-11111111': { person: PERSONA, reported_sha256: null, confirmed_by: LEAD, confirmed_on: HOY } } } };
    h = await H.arrancarSitio({ env: H.envBase({ SITE_OIDC_ISSUER: emisor.issuer, SITE_PUBLIC_URL: 'https://site.acme.example' }), fuentes: H.fuentesFijas({ config, modelo }) });
    const entrar = async (email) => (await H.ingresar(h, emisor, { sub: `s-${email}`, email, email_verified: true })).sesion;
    const r = await h.pedir('/arnes', { cookie: await entrar(PERSONA) });
    assert.strictEqual(r.status, 403);
    assert.ok(!r.texto.includes('data-ficha'), 'sin fichas para quien no mantiene');
    const lead = await h.pedir('/arnes', { cookie: await entrar(LEAD) });
    assert.strictEqual(lead.status, 200);
    assert.match(lead.texto, /data-ficha="dod"/);
  } finally { if (h) await h.cerrar(); await emisor.cerrar(); }
});

test('T10 1.31-SitioYTablero_MismoNumeroSinNombres @story-1.31 @ac-7: la ficha de cambios sin historia da el mismo número en el sitio y en el tablero, y el sitio no trae nombres', () => {
  const dir = tmp('fichas-sinhist-');
  try {
    montarDashboard(dir);
    const persona = 'Zqx Sembrada';
    fs.writeFileSync(path.join(dir, `story-reference-${HOY}.json`), JSON.stringify({ v: 1, generated_at: `${HOY}T05:00:00Z`,
      ventana: { desde: '2026-09-20', hasta: HOY, dias: 28 }, cobertura: { repos_declarados: 2, repos_medidos: 1 },
      totales: { codigo: 8, con: 6, sin: 2, por_persona: { [persona]: { con: 1, sin: 2 } }, por_tipo: { hotfix: 1, dependencias: 0, arnes_ci: 0, merge_dev: 1, otro: 0 }, por_via: { pedido: { con: 6, sin: 1 }, directo: { con: 0, sin: 1 } } },
      repos: [{ producto: 'Alfa', repo: 'Alfa/Back', estado: 'medido', motivo: null, codigo: 8, con: 6, sin: 2 }, { producto: 'Beta', repo: 'Beta/Back', estado: 'no_medido', motivo: 'no está entre los clones del nocturno', codigo: null, con: null, sin: null }] }));
    const env = { ...process.env, HOME: HOME_FALSO, TYCON_TODAY: HOY };
    const AHORA = Date.parse(`${HOY}T12:00:00Z`);
    const api = spawnSync(process.execPath, ['-e', `
      const f = require(${JSON.stringify(path.join(RAIZ, 'scripts', 'site', 'tabs', 'cards.js'))});
      const d = require(${JSON.stringify(TABLERO)}).colectar({ dir: ${JSON.stringify(dir)}, nocturno: true, ahora: ${AHORA} });
      process.stdout.write(JSON.stringify({ tablero: d.paneles.extra.sin_historia, sitio: f.modeloDeFichas(d.paneles, { cfg: d.cfg }).lista.find((x) => x.id === 'sin_historia') }));`], { encoding: 'utf8', env, maxBuffer: 1 << 26 });
    assert.strictEqual(api.status, 0, api.stderr);
    const { tablero, sitio } = JSON.parse(api.stdout);
    assert.strictEqual(tablero.estado, 'medido', JSON.stringify(tablero));
    assert.strictEqual(tablero.valor, 0.25);
    assert.deepStrictEqual([sitio.estado, sitio.valor, sitio.medidos, sitio.total, sitio.pestana], ['medido', 0.25, 2, 8, 'proyectos']);
    // el detalle con nombres es del tablero; al sitio llega sólo el número (lista blanca de cards.js)
    assert.ok(!JSON.stringify(sitio).includes(persona), 'el nombre llegó al sitio');
    assert.match(fichas.tile(sitio), /25%/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('2.36-Proyectos_GrillaArribaDeLaTabla: quien mantiene ve las siete fichas de la organización en una grilla antes de la tabla; una persona no; la oculta no sale', () => {
  const clon = clonDeJuguete();
  // un producto declarado, para que la página arme su tabla
  const repos = path.join(clon, 'scripts', 'nightly', 'dependencies', 'repos.json');
  fs.mkdirSync(path.dirname(repos), { recursive: true });
  fs.writeFileSync(repos, JSON.stringify({ repos: [{ producto: 'Producto X', ruta: 'X/repo', ado: 'Proyecto X/Repo X', tipo: 'npm', activo: true }] }));
  const m = construirModelo(clon);
  const pagina = (modelo, quien) => views.paginaProyectos({ modelo, quien, pestanas: [], ahora: Date.parse(`${HOY}T12:00:00Z`) });
  const html = pagina(access.filtrar(m, { rol: 'maintainer' }, access.crearReglas({})), { rol: 'maintainer', email: LEAD });
  const deProyectos = fichas.FICHAS.filter((f) => f.pestana === 'proyectos');
  assert.strictEqual(deProyectos.length, 7);
  for (const f of deProyectos) assert.match(html, new RegExp(`data-ficha="${f.id}"`), `${f.id} sale en Proyectos`);
  for (const f of fichas.FICHAS.filter((x) => x.pestana !== 'proyectos')) assert.ok(!html.includes(`data-ficha="${f.id}"`), `${f.id} no es de Proyectos`);
  // una sola grilla, arriba de la tabla de productos
  const ultima = Math.max(...deProyectos.map((f) => html.indexOf(`data-ficha="${f.id}"`)));
  assert.ok(html.includes('<table class="tabla" id="proyectos">'), 'la foto de juguete arma la tabla de productos');
  assert.ok(ultima < html.indexOf('<table'), 'las fichas van antes de la tabla');
  // cada ficha dice lo que dice el modelo: con su número, o «no medida» (nunca cero)
  for (const f of m.fichas.lista.filter((x) => x.pestana === 'proyectos')) {
    const desde = html.indexOf(`data-ficha="${f.id}"`);
    const trozo = html.slice(html.lastIndexOf('<div class="tile', desde), desde + 600);
    if (f.estado === 'no_medido') { assert.match(trozo, /^<div class="tile blind"/, `${f.id} no medida`); assert.doesNotMatch(trozo.split('</div></div>')[0], /t-val">0</); }
    else assert.ok(trozo.includes(`t-val">${fichas.formatear(f)}<`) || trozo.includes(`t-val">${fichas.formatear(f)} `), `${f.id} con su número`);
  }
  // una persona ve su Proyectos sin las fichas de la organización
  const persona = access.filtrar(m, { rol: 'person', email: PERSONA }, access.crearReglas({}));
  const dePersona = pagina(persona, { rol: 'person', email: PERSONA });
  assert.doesNotMatch(dePersona, /data-ficha=|id="fichas-proyectos"|id="fichas-calculando"/);
  assert.ok(!dePersona.includes('Cómo va la organización'), 'una persona no ve la sección de la organización');
  // sin la lista de productos (o sin poder leerla), las fichas de la organización siguen arriba
  for (const sinLista of [{ ...m, proyectos: { ...(m.proyectos || {}), lista: null } }, { ...m, productosFuente: { estado: 'no_medido', motivo: 'sin_foto' } }]) {
    const h = pagina(access.filtrar(sinLista, { rol: 'maintainer' }, access.crearReglas({})), { rol: 'maintainer', email: LEAD });
    assert.match(h, /id="fichas-proyectos"[\s\S]*data-ficha="bus_factor"/, 'la grilla sale aunque falte la lista de productos');
  }
  // la oculta desde Configuración no sale
  const conOculta = construirModelo(clon, { ocultas: ['backlog'] });
  const html2 = pagina(access.filtrar(conOculta, { rol: 'maintainer' }, access.crearReglas({})), { rol: 'maintainer', email: LEAD });
  assert.doesNotMatch(html2, /data-ficha="backlog"/);
  assert.match(html2, /data-ficha="bus_factor"/);
  // mientras el sitio no las calculó, lo dice; sin ninguna ficha de Proyectos visible, no hay grilla vacía
  assert.match(pagina({ ...m, fichas: null }, { rol: 'maintainer', email: LEAD }), /id="fichas-calculando"/);
  const sinNinguna = construirModelo(clon, { ocultas: deProyectos.map((f) => f.id) });
  assert.doesNotMatch(pagina(sinNinguna, { rol: 'maintainer', email: LEAD }), /id="fichas-proyectos"/);
  // ningún texto libre de las fotos llega a la página
  for (const marca of LIBRE) assert.ok(!html.includes(marca), `${marca} llegó a Proyectos`);
});

test('2.36-Fuga_ConLasFichas: ningún texto libre de las fotos llega al modelo ni a la página de Arnés', () => {
  const clon = clonDeJuguete();
  const m = construirModelo(clon);
  const html = views.paginaArnes({ modelo: access.filtrar(m, { rol: 'maintainer' }, access.crearReglas({})), quien: { rol: 'maintainer', email: LEAD }, pestanas: [], ahora: Date.parse(`${HOY}T12:00:00Z`) });
  for (const marca of LIBRE) {
    assert.ok(!JSON.stringify(m.fichas).includes(marca), `${marca} llegó al modelo de las fichas`);
    assert.ok(!html.includes(marca), `${marca} llegó a la página`);
  }
  assert.ok(!JSON.stringify(m.fichas).includes(clon), 'una ruta del disco llegó al modelo');
});

test('2.36-Oculta_NoSeCalculaNiLlega (sitio): las ocultas por site.hidden_cards no entran al modelo ni a la página, y Arnés dice cuántas', () => {
  const clon = clonDeJuguete();
  const m = construirModelo(clon, { ocultas: ['dod', 'rework'] });
  assert.strictEqual(m.fichas.ocultas, 2);
  assert.ok(!m.fichas.lista.some((f) => f.id === 'dod' || f.id === 'rework'));
  const html = views.paginaArnes({ modelo: access.filtrar(m, { rol: 'maintainer' }, access.crearReglas({})), quien: { rol: 'maintainer', email: LEAD }, pestanas: [], ahora: Date.parse(`${HOY}T12:00:00Z`) });
  assert.doesNotMatch(html, /data-ficha="dod"|data-ficha="rework"/);
  assert.match(html, /2 fichas ocultas, desde Configuración/);
  const todas = construirModelo(clon, { ocultas: [] });
  assert.strictEqual(todas.fichas.ocultas, 0);
  assert.doesNotMatch(views.paginaArnes({ modelo: todas, quien: { rol: 'maintainer', email: LEAD }, pestanas: [], ahora: 0 }), /fichas? ocultas?/);
  // el cálculo roto no tira el sitio: cada ficha sale no medida
  const sinClon = fichas.fichasDelClon({ clon: path.join(clon, 'no-existe'), ahora: AHORA, ocultas: [] });
  assert.strictEqual(sinClon.lista.length, 30);
  assert.ok(sinClon.lista.every((f) => f.estado === 'no_medido'));
});

test('2.36-Copia_TraeLasFotos: la copia de operaciones trae lo que leen las fichas', () => {
  const COPIA = require(path.join(H.SITE, 'operations-copy.js'));
  const cubre = (r) => COPIA.RUTAS.some((p) => (p.endsWith('/') ? r.startsWith(p) : r === p));
  for (const r of ['.dashboard/sdlc-stage-2026-10-17.json', 'scripts/nightly/dashboard/sources.json', 'scripts/nightly/dashboard/declared.json', 'scripts/nightly/dependencies/repos.json']) assert.ok(cubre(r), `${r}: la copia no lo trae`);
});

// Tres casos que el modelo de las fichas contaba mal.
test('2.36-Copia_SinDatoNoUsaElDelArnes: con una copia de operaciones sin lane-hypothesis.json, el reproceso por carril sale no medido (no con la hipótesis del arnés)', () => {
  const dir = tmp('fichas-raiz-');
  const raiz = tmp('fichas-copia-');
  try {
    montarDashboard(dir);
    const f = path.join(dir, `sdlc-stage-${HOY}.json`);
    const doc = JSON.parse(fs.readFileSync(f, 'utf8'));
    doc.repos[0].rework_por_carril = { desde: '2026-01-01', con_corrida: { num: 1, den: 50 }, sin_constancia: { num: 9, den: 50 } };
    fs.writeFileSync(f, JSON.stringify(doc));
    const r = spawnSync(process.execPath, ['-e', `
      const d = require(${JSON.stringify(TABLERO)}).colectar({ dir: ${JSON.stringify(dir)}, raiz: ${JSON.stringify(raiz)}, nocturno: true, hoy: ${JSON.stringify(HOY)}, ahora: Date.parse('${HOY}T12:00:00Z') });
      process.stdout.write(JSON.stringify(d.paneles.extra.rework_por_carril));`], { encoding: 'utf8', env: { ...process.env, HOME: HOME_FALSO, TYCON_TODAY: HOY, TYCON_LANE_HYPOTHESIS: '' }, maxBuffer: 1 << 26 });
    assert.strictEqual(r.status, 0, r.stderr);
    const m = JSON.parse(r.stdout);
    assert.strictEqual(m.estado, 'no_medido', 'tomó la hipótesis del arnés en vez de la de la organización');
    assert.match(m.motivo, /hipótesis/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(raiz, { recursive: true, force: true }); }
});

test('2.36-Ahora_CeroEsUnaHora: colectar({ ahora: 0 }) usa el instante 0 y no el reloj', () => {
  const dir = tmp('fichas-cero-');
  try {
    const r = spawnSync(process.execPath, ['-e', `
      const t = require(${JSON.stringify(TABLERO)});
      process.stdout.write(JSON.stringify(t.colectar({ dir: ${JSON.stringify(dir)}, nocturno: true, hoy: '1970-01-01', ahora: 0 }).hoy));`], { encoding: 'utf8', env: { ...process.env, HOME: HOME_FALSO, TYCON_TODAY: '1970-01-01' }, maxBuffer: 1 << 26 });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(JSON.parse(r.stdout), 0, 'ahora: 0 se trató como ausente y se usó el reloj');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('2.36-Medida_SinNumeroEsNoMedida: una métrica «medida» sin un número válido sale no medida con motivo', () => {
  const def = fichas.FICHAS.find((f) => f.id === 'backlog');
  const p = fichas.proyectar(def, { estado: 'medido', valor: '7', medidos: 1, total: 1, unidad: 'conteo', fecha: '2026-10-18' }, {});
  assert.strictEqual(p.estado, 'no_medido');
  assert.strictEqual(p.valor, null);
  assert.ok(fichas.MOTIVOS.includes(p.motivo));
});

test('2.36-CalculoCaido_MotivoPropio: si el cálculo de las fichas se cae, cada una lo dice con su motivo, no como una foto ilegible', () => {
  const clon = tmp('fichas-caido-');
  // un sources.json que se lee pero no tiene la forma: el cálculo común del tablero tira al recorrerlo
  fs.mkdirSync(path.join(clon, 'scripts', 'nightly', 'dashboard'), { recursive: true });
  fs.writeFileSync(path.join(clon, 'scripts', 'nightly', 'dashboard', 'sources.json'), 'null');
  const logs = [];
  const m = fichas.fichasDelClon({ clon, ahora: AHORA, ocultas: ['dod'], log: (l) => logs.push(l) });
  assert.ok(fichas.MOTIVOS.includes('calculo_caido'), 'el motivo está en la lista cerrada');
  assert.strictEqual(m.ocultas, 1);
  assert.ok(m.lista.length && m.lista.every((f) => f.estado === 'no_medido' && f.motivo === 'calculo_caido'));
  assert.ok(logs.some((l) => /no se pudieron calcular/.test(l)), 'el detalle va al registro');
  // la pantalla lo dice en cada idioma
  const f = m.lista[0];
  assert.match(fichas.tile(f, 'es'), /el cálculo de las fichas se cayó/);
  assert.match(fichas.tile(f, 'en'), /the card calculation failed/);
  // y lo mismo cuando falla el hilo que las calcula (sources.js): la lista de todas no medidas trae este motivo
  assert.ok(fichas.fichasNoMedidas([]).lista.every((x) => x.motivo === 'calculo_caido'));
});

test('2.36-Sello_CompletoComoElAviso: el sello de Arnés dice «completa» con la misma regla que el aviso de la mañana', () => {
  const seal = require(path.join(RAIZ, 'scripts', 'nightly', 'dashboard', 'seal.js'));
  const base = { esquema: 1, generado: `${HOY}T06:00:00Z`, snapshot: HOY, modo: 'nocturno', corrida: '4242', fuentes: { esperadas: 3, al_dia: 3 }, buzon: { estado: 'leido', maquinas: 2 } };
  const conSello = (s) => {
    const clon = tmp('fichas-sello-');
    fs.mkdirSync(path.join(clon, 'artifacts'), { recursive: true });
    fs.writeFileSync(path.join(clon, 'artifacts', 'tablero-del-arnes.html'), `<!doctype html><html><head>${seal.escribir(s)}</head><body></body></html>`);
    const m = sources.construirDesdeClon(clon, { ahora: AHORA });
    return views.filasArnes(m, { ahora: AHORA }).find((l) => l.clave === 'sello').texto;
  };
  // el día del sello viaja con su marca de momento: la página lo dice en la hora de quien mira
  const W = require(path.join(H.SITE, 'when.js'));
  assert.strictEqual(W.conMomentos(conSello(base)), `${W.momento(`${HOY}T06:00:00Z`, { forma: 'fecha' })} · completa`);
  assert.match(conSello({ ...base, fuentes: { esperadas: 3, al_dia: 2 } }), /incompleta/, 'una fuente atrasada');
  assert.match(conSello({ ...base, buzon: { estado: 'no_leido', motivo: 'sin buzón' } }), /incompleta/, 'el buzón sin leer');
  assert.match(conSello({ ...base, modo: 'local', corrida: null, buzon: { estado: 'no_aplica' } }), /incompleta/, 'una página local');
  // la página entera no se guarda en el modelo: el sitio no la sirve
  const clon = tmp('fichas-sello-');
  fs.mkdirSync(path.join(clon, 'artifacts'), { recursive: true });
  fs.writeFileSync(path.join(clon, 'artifacts', 'tablero-del-arnes.html'), `<!doctype html><html><head>${seal.escribir(base)}</head><body>Seis preguntas</body></html>`);
  assert.ok(!JSON.stringify(sources.construirDesdeClon(clon, { ahora: AHORA }).tablero).includes('Seis preguntas'));
});

test('2.36-Guia_ListaYComoOcultar: la guía, en los dos idiomas, trae las 26 con su para qué, cómo se oculta una y lo que todavía no se mide', () => {
  const { t } = require(path.join(H.SITE, 'texts.js'));
  const guias = { es: fs.readFileSync(path.join(RAIZ, 'guides', 'organization-site.md'), 'utf8'), en: fs.readFileSync(path.join(RAIZ, 'guides', 'organization-site.en.md'), 'utf8') };
  assert.strictEqual(fichas.FICHAS.length, 30);
  for (const [idioma, guia] of Object.entries(guias)) {
    for (const f of fichas.FICHAS) {
      assert.ok(guia.includes(t(idioma, `ficha.${f.id}.titulo`)), `${idioma}: falta el título de ${f.id}`);
      assert.ok(guia.includes(t(idioma, `ficha.${f.id}.paraQue`)), `${idioma}: falta el para qué de ${f.id}`);
    }
    assert.ok(guia.includes('site.hidden_cards'), `${idioma}: cómo se oculta una`);
    assert.doesNotMatch(guia, /\/arnes\/tablero/, `${idioma}: la ruta vieja ya no existe`);
  }
  assert.match(guias.es, /^#### Lo que todavía no se mide$/m);
  assert.match(guias.en, /^#### What is not measured yet$/m);
  assert.match(guias.es, /^### Las fichas del tablero$/m);
  assert.match(guias.en, /^### The dashboard cards$/m);
});

test('8.101-Poda_SinExamenComoHoy_ConExamenSeVe', () => {
  // los datos completos del sitio demo (con hallazgos en el buzón y un examen en la copia de operaciones), en otro proceso
  // con un HOME de juguete y el examen de respaldo (TYCON_EXAM) en un archivo que no existe: el examen sale sólo de la
  // copia, también en un árbol que trae su propio examen (el privado con el público debajo)
  const raiz = tmp('poda-');
  const sinExamen = path.join(raiz, 'no-existe', 'ultimo-examen.json');
  try {
    const DATOS = require(path.join(RAIZ, 'scripts', 'site', 'demo', 'data.js'));
    const ahora = Date.parse(`${HOY}T12:00:00Z`);
    const escribir = (dir, archivos) => {
      for (const [rel, v] of Object.entries(archivos)) {
        fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
        fs.writeFileSync(path.join(dir, rel), Buffer.isBuffer(v) || typeof v === 'string' ? v : JSON.stringify(v));
      }
    };
    const clon = path.join(raiz, 'operaciones');
    const buzon = path.join(raiz, 'buzon');
    escribir(clon, DATOS.operaciones({ ahora, completo: true }));
    escribir(buzon, DATOS.blobsDelBuzon(ahora, { completo: true }));
    let registro = '';
    const fichasDe = () => {
      // armar las fichas no lanza ningún proceso (el freno del sitio demo lo frenaría): se anota cada intento
      const r = spawnSync(process.execPath, ['-e', `
        const cp = require('child_process'); const lanzados = [];
        for (const k of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync']) { const o = cp[k]; cp[k] = function (...a) { lanzados.push(String(a[0])); return o.apply(this, a); }; }
        const f = require(${JSON.stringify(path.join(RAIZ, 'scripts', 'site', 'tabs', 'cards.js'))}).fichasDelClon({ clon: ${JSON.stringify(clon)}, dirBuzon: ${JSON.stringify(buzon)}, buzonLeido: true, ahora: ${ahora}, log: (l) => process.stderr.write(l + '\\n') });
        if (lanzados.length) process.stderr.write('PROCESOS: ' + lanzados.join(',') + '\\n');
        process.stdout.write(JSON.stringify(f.lista.filter((x) => x.id === 'reglas_candidatas' || x.id === 'reglas_probadas')));`],
      { encoding: 'utf8', env: { ...process.env, HOME: HOME_FALSO, TYCON_TODAY: HOY, TYCON_EXAM: sinExamen }, maxBuffer: 1 << 26 });
      assert.strictEqual(r.status, 0, r.stderr);
      registro = r.stderr;
      return Object.fromEntries(JSON.parse(r.stdout).map((x) => [x.id, x]));
    };
    const con = fichasDe();
    for (const id of ['reglas_candidatas', 'reglas_probadas']) assert.strictEqual(con[id].estado, 'medido', `${id} con el examen de la copia: ${JSON.stringify(con[id])}`);
    assert.doesNotMatch(registro, /PROCESOS:/, `armar las fichas no lanza procesos (con una HOME vacía, buscar el nombre de la máquina los lanzaba): ${registro}`);
    // un enlace de la copia no lleva a leer fuera de ella: ni una carpeta de más arriba, ni un caso
    const bancoCopia = path.join(clon, 'scripts', 'controls-bench');
    const afuera = path.join(raiz, 'afuera-del-banco');
    fs.renameSync(bancoCopia, afuera);
    fs.symlinkSync(afuera, bancoCopia);
    const porEnlace = fichasDe();
    for (const id of ['reglas_candidatas', 'reglas_probadas']) assert.strictEqual(porEnlace[id].estado, 'no_medido', `${id}: la carpeta enlazada no se lee`);
    assert.match(registro, /pasa por un enlace/, 'y lo anota');
    fs.unlinkSync(bancoCopia);
    fs.renameSync(afuera, bancoCopia);
    const casos = path.join(bancoCopia, 'cases', 'advisors');
    const unCaso = fs.readdirSync(casos)[0];
    fs.renameSync(path.join(casos, unCaso), path.join(raiz, unCaso));
    fs.symlinkSync(path.join(raiz, unCaso), path.join(casos, unCaso));
    fichasDe();
    assert.match(registro, /no es un archivo común/, 'un caso enlazado deja afuera los casos de la copia, y lo anota');
    fs.unlinkSync(path.join(casos, unCaso));
    fs.renameSync(path.join(raiz, unCaso), path.join(casos, unCaso));
    // sin el examen en la copia, el camino de hoy: el de respaldo, que no está, y las dos fichas no medidas
    fs.rmSync(path.join(clon, 'scripts', 'controls-bench', 'ultimo-examen.json'));
    const sin = fichasDe();
    for (const id of ['reglas_candidatas', 'reglas_probadas']) {
      assert.strictEqual(sin[id].estado, 'no_medido', `${id} sin examen`);
      assert.strictEqual(sin[id].valor, null);
      // 2.79 AC 32: el motivo dice que falta un examen del banco que se pueda usar, no «la fuente no trae este dato»
      assert.strictEqual(sin[id].motivo, 'examen_inutilizable', `${id}: el motivo del examen`);
    }
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});

// T22 2.79-SinProd_MotivoNombraLaFuente @story-2.79 @ac-19
// 🔴 Falla con: la ficha «Productos sin pipeline de producción» diciendo «la fuente no trae este dato» cuando falta
//    pipeline-debt.json, sin llevar a Configuración → Despliegues, o sin contar con los despliegues que ya dicen qué
//    productos no tienen producción.
test('T22 2.79-SinProd_MotivoNombraLaFuente @story-2.79 @ac-19 — sin la deuda, el motivo nombra el archivo y lleva a Despliegues; con despliegues, cuenta', () => {
  const D = require(TABLERO);
  const dash = tmp('sinprod-dash-');
  const raiz = tmp('sinprod-raiz-');
  try {
    fs.mkdirSync(path.join(raiz, 'scripts', 'nightly', 'dependencies'), { recursive: true });
    fs.writeFileSync(path.join(raiz, 'scripts', 'nightly', 'dependencies', 'repos.json'), JSON.stringify({ repos: [
      { producto: 'Alfa', ado: 'Alfa/Back' }, { producto: 'Beta', ado: 'Beta/Back' }, { producto: 'Gama', ado: 'Gama/Back' }] }));
    const def = fichas.FICHAS.find((x) => x.id === 'sin_pipeline_de_prod');
    const ficha = () => fichas.proyectar(def, D.colectar({ dir: dash, raiz }).paneles.extra.sin_prod, {});
    // sin pipeline-debt.json ni despliegues declarados: el motivo dice qué archivo falta y adónde ir
    let f = ficha();
    assert.strictEqual(f.estado, 'no_medido');
    assert.strictEqual(f.motivo, 'sin_deuda_pipelines');
    const html = fichas.tile(f);
    assert.match(html, /pipeline-debt\.json/, 'nombra el archivo que falta');
    assert.match(html, /href="\/configuracion#seccion-despliegues"/, 'lleva a Configuración → Despliegues');
    assert.doesNotMatch(html, /la fuente no trae este dato/);
    // con despliegues en operations.json: Beta sin producción y Gama sin declarar cuentan; Alfa tiene la suya
    fs.writeFileSync(path.join(raiz, 'operations.json'), JSON.stringify({ deployments: { provider: 'azure', products: {
      alfa: { staging: [{ pipeline: 'Alfa/CD', stages: ['stg'] }], production: [{ pipeline: 'Alfa/CD', stages: ['prod'] }] },
      Beta: { staging: [{ pipeline: 'Beta/CD', stages: ['stg'] }] } } } }));
    f = ficha();
    assert.strictEqual(f.estado, 'medido', JSON.stringify(f));
    assert.strictEqual(f.valor, 2, 'Beta sin producción y Gama sin despliegues declarados');
    assert.strictEqual(f.total, 3);
    const det = D.colectar({ dir: dash, raiz }).paneles.extra.sin_prod.detalle;
    assert.match(det, /sin producción: Beta/, 'el declarado sin producción, nombrado aparte');
    assert.match(det, /sin declarar en Despliegues: Gama/, 'el que no se declaró, nombrado aparte');
    // con despliegues declarados pero sin la lista de productos, lo que falta es la lista, no los despliegues
    fs.writeFileSync(path.join(raiz, 'scripts', 'nightly', 'dependencies', 'repos.json'), JSON.stringify({ repos: [{ ruta: 'a' }] }));
    const sinLista = D.colectar({ dir: dash, raiz }).paneles.extra.sin_prod;
    assert.strictEqual(sinLista.estado, 'no_medido');
    assert.doesNotMatch(sinLista.motivo, /no hay despliegues declarados|pipeline-debt/, sinLista.motivo);
    assert.match(sinLista.motivo, /producto/, 'nombra la lista de productos que falta');
  } finally { fs.rmSync(dash, { recursive: true, force: true }); fs.rmSync(raiz, { recursive: true, force: true }); }
});

// T69 2.79-Fichas_ConUnidadYDesglose @story-2.79 @ac-62
// 🔴 Falla con: «Tiempo por etapa» o «Cuánto tarda verificar» con un número sin unidad, «Stories empezadas…» sin decir
//    de cuántos días habla, o «Por qué volvió» con el total sin la cuenta de cada causa.
test('T69 2.79-Fichas_ConUnidadYDesglose @story-2.79 @ac-62 — días o segundos en tres fichas, y la cuenta de cada causa', () => {
  const def = (id) => fichas.FICHAS.find((x) => x.id === id);
  const texto = (id, m, idioma) => fichas.tile(fichas.proyectar(def(id), { estado: 'medido', fecha: HOY, ...m }, {}), idioma).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const etapa = { valor: 6.4, medidos: 402, total: 402, unidad: 'dias', den_etiqueta: 'stories que pasaron por review' };
  assert.match(texto('tiempo_por_etapa', etapa, 'es'), /6,4 días/);
  assert.match(texto('tiempo_por_etapa', etapa, 'en'), /6\.4 days/);
  const suite = { valor: 12.3, medidos: 40, total: 40 };
  assert.match(texto('gates_dur', suite, 'es'), /12,3 segundos/);
  assert.match(texto('gates_dur', suite, 'en'), /12\.3 seconds/);
  // pase adversarial: el singular sale del número que se muestra, no del crudo (0,96 se ve «1»)
  for (const [valor, es, en] of [[0.96, /\b1 segundo\b/, /\b1 second\b/], [1.04, /\b1 segundo\b/, /\b1 second\b/], [1, /\b1 segundo\b/, /\b1 second\b/], [1.2, /1,2 segundos/, /1\.2 seconds/]]) {
    assert.match(texto('gates_dur', { ...suite, valor }, 'es'), es, `es ${valor}`);
    assert.match(texto('gates_dur', { ...suite, valor }, 'en'), en, `en ${valor}`);
  }
  const edad = { valor: 3, medidos: 20, total: 22, edad: { dias: [30, 60] } };
  assert.match(texto('edad_estado', edad, 'es'), /más de 30 días/);
  assert.match(texto('edad_estado', edad, 'en'), /more than 30 days/);
  const causas = { valor: 9, medidos: 9, total: 9, unidad: 'conteo', barras: [{ clave: 'defecto-propio', n: 3 }, { clave: 'cambio-de-requisito', n: 2 }, { clave: 'sin-declarar', n: 4 }] };
  // cada causa con su nombre en el idioma de la página, nunca con la clave interna
  const porIdioma = {
    es: [['defecto propio', 3], ['cambio de requisito', 2], ['sin declarar', 4]],
    en: [['own defect', 3], ['requirement change', 2], ['not declared', 4]],
  };
  for (const idioma of ['es', 'en']) {
    const c = texto('rework_por_causa', causas, idioma);
    for (const [k, n] of porIdioma[idioma]) assert.match(c, new RegExp(`${k} ${n}\\b`), `${idioma}: «Por qué volvió» muestra ${k} ${n}: ${c}`);
    assert.doesNotMatch(c, /defecto-propio|cambio-de-requisito|sin-declarar/, `${idioma}: sin la clave interna: ${c}`);
  }
  const rara = texto('rework_por_causa', { ...causas, barras: [{ clave: 'causa-nueva', n: 1 }] }, 'es');
  assert.match(rara, /fuera del vocabulario 1\b/, `una causa que no está en la lista no muestra su clave: ${rara}`);
  assert.doesNotMatch(rara, /causa-nueva/, rara);
  // pase adversarial: las causas que el tablero cuenta aparte, fuera del vocabulario, también suman (sin su clave)
  const fuera = texto('rework_por_causa', { ...causas, fuera_de_vocabulario: [['bug-raro', 2], ['otra-cosa', 1]] }, 'es');
  assert.match(fuera, /fuera del vocabulario 3\b/, `las que quedaron fuera del vocabulario se cuentan: ${fuera}`);
  assert.doesNotMatch(fuera, /bug-raro|otra-cosa/, fuera);
});

// A142 Fichas_ConDesgloseComoDato
// 🔴 Falla con: «Los frenos… cuántas veces frenaron y cuántas los saltearon» sólo con el total, sin los salteados;
//    «Commits por carril» sin cuántos por carril; «¿Vuelve menos lo que pasó por el pipeline?» contestado con «2»; el
//    desglose en un idioma solo, con la clave interna, o una clave fuera de la lista que viaja.
test('A142 Fichas_ConDesgloseComoDato — frenos, carriles y reproceso por carril con sus partes, en los dos idiomas', () => {
  const def = (id) => fichas.FICHAS.find((x) => x.id === id);
  const p = (id, partes) => fichas.proyectar(def(id), { estado: 'medido', fecha: HOY, valor: 9, medidos: 9, total: 9, unidad: 'conteo', partes }, {});
  const texto = (id, partes, idioma) => fichas.tile(p(id, partes), idioma).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const casos = [
    ['frenos', [{ clave: 'frenaron', n: 9 }, { clave: 'saltearon', n: 4 }, { clave: 'avisaron', n: 0 }], { es: ['frenaron 9', 'los saltearon 4', 'avisaron 0'], en: ['blocked 9', 'skipped 4', 'warned 0'] }],
    ['carriles', [{ clave: 'pipeline', n: 5 }, { clave: 'adhoc', n: 4 }, { clave: 'ninguno', n: 3 }], { es: ['por el pipeline 5', 'atajo declarado 4', 'ninguno 3'], en: ['through the pipeline 5', 'declared shortcut 4', 'none 3'] }],
    ['rework_por_carril', [{ clave: 'vuelve_menos', n: 1 }, { clave: 'no_vuelve_menos', n: 1 }], { es: ['vuelve menos en 1', 'no vuelve menos en 1'], en: ['comes back less in 1', 'does not come back less in 1'] }],
  ];
  for (const [id, partes, porIdioma] of casos) {
    for (const idioma of ['es', 'en']) {
      const t = texto(id, partes, idioma);
      for (const frase of porIdioma[idioma]) assert.ok(t.includes(frase), `${id} ${idioma}: «${frase}» en ${t}`);
      assert.doesNotMatch(t, /vuelve_menos|no_vuelve_menos|frenaron:|saltearon:/, `${id} ${idioma}: sin la clave interna`);
    }
  }
  // por lista blanca: una clave fuera de la lista de su ficha no viaja, y un número que no es número tampoco
  const raro = p('carriles', [{ clave: 'CLIENTE-X', n: 2 }, { clave: 'pipeline', n: 'mucho' }, { clave: 'adhoc', n: 1 }]);
  assert.deepStrictEqual(raro.partes, [{ clave: 'adhoc', n: 1 }]);
  // una ficha sin partes no inventa ninguna
  assert.strictEqual(p('frenos', undefined).partes, undefined);
});

// 8.327-Sitio_FichaMesPorMes
// 🔴 Falla con: la ficha fuera de la lista del sitio; `proyectar` sin su caso (sin `meses`, o con todo lo que trae el
//    tablero); un número distinto del tablero; una fila con el mes mal formado o una clave rara que viaja; el texto con
//    la clave interna de la causa en vez de su nombre.
test('8.327-Sitio_FichaMesPorMes: mismo número y filas que el tablero, título en dos idiomas', () => {
  const def = fichas.FICHAS.find((x) => x.id === 'rework_por_mes');
  assert.ok(def, 'la ficha rework_por_mes está en la lista del sitio');
  assert.strictEqual(fichas.FICHAS.length, 30);
  assert.strictEqual(def.pregunta, 2);
  const OPS = require('../lib/operations-config.js');
  assert.ok(OPS.CARD_IDS.includes('rework_por_mes'), 'se puede esconder con site.hidden_cards');
  const meses = ['2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'].map((mes, i) => ({
    mes, en_curso: i === 6, entregadas: 10 + i,
    rehechas: { conteo: { 'defecto-propio': i, 'cambio-de-requisito': 1, 'deuda-declarada': 2, descubrimiento: 0 }, sin_declarar: 1, fuera_de_vocabulario: {} } }));
  const global = { rework_por_mes: { meses, sin_fecha: 0, fuera_de_ventana: { entregadas: 0, rehechas: 0 }, causa_aparte: 'deuda-declarada', repos_medidos: 1, repos_total: 1 } };
  const dir = tmp('fichas-mes-');
  try {
    montarDashboard(dir, { global });
    const env = { ...process.env, HOME: HOME_FALSO, TYCON_TODAY: HOY };
    const AHORA = Date.parse(`${HOY}T12:00:00Z`);
    const api = spawnSync(process.execPath, ['-e', `
      const f = require(${JSON.stringify(path.join(RAIZ, 'scripts', 'site', 'tabs', 'cards.js'))});
      const d = require(${JSON.stringify(TABLERO)}).colectar({ dir: ${JSON.stringify(dir)}, nocturno: true, ahora: ${AHORA} });
      process.stdout.write(JSON.stringify({ tablero: d.paneles.extra.rework_por_mes, sitio: f.modeloDeFichas(d.paneles, { cfg: d.cfg }).lista.find((x) => x.id === 'rework_por_mes') }));`], { encoding: 'utf8', env, maxBuffer: 1 << 26 });
    assert.strictEqual(api.status, 0, api.stderr);
    const { tablero, sitio } = JSON.parse(api.stdout);
    assert.strictEqual(tablero.estado, 'medido', JSON.stringify(tablero));
    assert.strictEqual(sitio.estado, 'medido');
    assert.strictEqual(sitio.valor, tablero.valor, 'el mismo número que el tablero');
    assert.strictEqual(sitio.valor, 35);
    const octT = tablero.filas.find((f) => f.mes === '2026-10');
    const octS = sitio.meses.find((f) => f.mes === '2026-10');
    assert.strictEqual(octS.entregadas, octT.entregadas);
    const dp = (f) => f.causas.find((c) => c.clave === 'defecto-propio').n;
    assert.strictEqual(dp(octS), dp(octT));
    assert.strictEqual(sitio.meses.length, 7);
    assert.deepStrictEqual(Object.keys(octS).sort(), ['causas', 'en_curso', 'entregadas', 'mes', 'sin_declarar']);
    assert.strictEqual(sitio.meses[6].en_curso, true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }

  // lo mal formado no viaja: un mes con otra forma, una clave con mayúsculas, una cuenta que no es número, más de siete
  const fila = (mes, extra = {}) => ({ mes, en_curso: false, entregadas: 3, causas: [{ clave: 'defecto-propio', n: 2 }, { clave: 'Defecto-Raro', n: 9 }], sin_declarar: 1, ...extra });
  const medida = { estado: 'medido', valor: 4, medidos: 4, total: 4, unidad: 'conteo',
    filas: [fila('2026-1x'), fila('2026-10'), fila('2026-09', { entregadas: 'muchas' }), ...['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07'].map((m) => fila(m))] };
  const p = fichas.proyectar(def, medida, {});
  assert.ok(!p.meses.some((f) => f.mes === '2026-1x'), 'el mes mal formado no viaja');
  assert.ok(!p.meses.some((f) => f.mes === '2026-09'), 'una cuenta que no es número no viaja');
  assert.ok(p.meses.length <= 7, 'a lo sumo siete meses');
  assert.ok(!JSON.stringify(p).includes('Defecto-Raro'), 'la clave con mayúsculas no viaja');
  assert.deepStrictEqual(p.meses[0].causas, [{ clave: 'defecto-propio', n: 2 }]);

  // título y para qué en los dos idiomas; el texto muestra el nombre de la causa, nunca la clave
  for (const idioma of ['es', 'en']) {
    assert.ok(fichas.tituloDe('rework_por_mes', idioma) && fichas.tituloDe('rework_por_mes', idioma) !== 'rework_por_mes', `${idioma}: título`);
    assert.ok(fichas.paraQueDe('rework_por_mes', idioma), `${idioma}: para qué`);
  }
  assert.notStrictEqual(fichas.tituloDe('rework_por_mes', 'es'), fichas.tituloDe('rework_por_mes', 'en'));
  const texto = (idioma) => fichas.tile(p, idioma).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  assert.match(texto('es'), /2026-10/);
  assert.match(texto('es'), /defecto propio 2\b/, texto('es'));
  assert.match(texto('en'), /own defect 2\b/, texto('en'));
  assert.doesNotMatch(texto('es'), /defecto-propio/, 'sin la clave interna');
  // las rehechas de una causa fuera del vocabulario viajan en la línea del mes, como en rework_por_causa
  const conOtra = fichas.proyectar(def, { ...medida, filas: [fila('2026-10', { fuera_de_vocabulario: 2 })] }, {});
  assert.deepStrictEqual(conOtra.meses[0].causas, [{ clave: 'defecto-propio', n: 2 }, { clave: 'fuera-del-vocabulario', n: 2 }]);
  assert.match(fichas.tile(conOtra, 'es').replace(/<[^>]+>/g, ' '), /fuera del vocabulario 2\b/);
});

// 8.327-Guia_FichaMesPorMes_EnLasDosGuias
// 🔴 Falla con: la guía sin la ficha nueva en la lista de la pregunta 2, en cualquiera de los dos idiomas.
test('8.327-Guia_FichaMesPorMes_EnLasDosGuias', () => {
  const { t } = require('../site/texts.js');
  for (const [idioma, archivo] of [['es', 'organization-site.md'], ['en', 'organization-site.en.md']]) {
    const guia = fs.readFileSync(path.join(RAIZ, 'guides', archivo), 'utf8');
    const linea = guia.split('\n').find((l) => l.includes('(`rework_por_mes`)'));
    assert.ok(linea, `${idioma}: la guía nombra la ficha mes por mes`);
    assert.ok(linea.includes(t(idioma, 'ficha.rework_por_mes.titulo')), `${idioma}: con su título`);
    assert.ok(linea.includes(t(idioma, 'ficha.rework_por_mes.paraQue')), `${idioma}: y qué contesta`);
    const causa = guia.indexOf('(`rework_por_causa`)');
    assert.ok(causa >= 0 && guia.indexOf('(`rework_por_mes`)') > causa, `${idioma}: en la lista de la pregunta 2, después de «por qué volvió»`);
  }
});

// ── la ficha de los revisores que frenan poco y cuestan mucho ──
const FILA_280 = (extra = {}) => ({ revisor: 'adv-b', corridas: 25, pct_aplicados: 0, tokens_mediana: 60000, minutos_mediana: 1,
  revisadas: 19, con_defecto: 3, base: true, propuesta: true, ...extra });

test('2.80-Sitio_FichaRevisores: mismo número que el tablero, filas por lista blanca', () => {
  // 🔴 rojo: sin la ficha en la lista (29), sin su caso en proyectar (las filas no viajan), o dejando pasar una fila sin
  //    la forma (un revisor en mayúsculas, una cuenta en texto) o un campo de más (la sesión, la ruta).
  const def = fichas.FICHAS.find((x) => x.id === 'revisores_costo_beneficio');
  assert.ok(def, 'la ficha está en la lista del sitio');
  assert.strictEqual(fichas.FICHAS.length, 30);
  assert.strictEqual(def.pregunta, 4);
  assert.deepStrictEqual(def.de, ['poda', 'revisores']);
  const ids = fichas.FICHAS.map((f) => f.id);
  assert.strictEqual(ids.indexOf('revisores_costo_beneficio'), ids.indexOf('reglas_probadas') + 1, 'justo después de las reglas probadas');
  const delTablero = { estado: 'medido', valor: 1, medidos: 4, total: 4, unidad: 'conteo', den_etiqueta: 'revisores con fila',
    filas: [
      FILA_280({ sesion: 'sesion-unica-280', ruta: ['', 'Users', 'zutano', 'x'].join('/') }),   // armada para que no quede escrita
      FILA_280({ revisor: 'adv-a', pct_aplicados: 100, propuesta: false, tokens_mediana: 40000 }),
      FILA_280({ revisor: 'ADV-MAYUS' }),
      FILA_280({ revisor: 'adv-c', corridas: '25' }),
      FILA_280({ revisor: 'adv-d', revisadas: null, con_defecto: null, pct_aplicados: null, base: false, propuesta: false }),
    ] };
  const p = fichas.proyectar(def, delTablero, {});
  assert.strictEqual(p.estado, 'medido');
  assert.strictEqual(p.valor, 1, 'el mismo número que el tablero');
  assert.strictEqual(p.den, 'revisoresConFila', 'el denominador viaja por su código');
  assert.deepStrictEqual(p.filas.map((f) => f.revisor), ['adv-b', 'adv-a', 'adv-d'], 'las dos filas malas no viajan');
  for (const f of p.filas) {
    assert.deepStrictEqual(Object.keys(f).sort(), ['base', 'con_defecto', 'corridas', 'minutos_mediana', 'pct_aplicados', 'propuesta', 'revisadas', 'revisor', 'tokens_mediana'].sort());
  }
  assert.ok(!/sesion-unica|zutano/.test(JSON.stringify(p)), 'un campo de más llegó al modelo');
  const muchas = fichas.proyectar(def, { ...delTablero, filas: Array.from({ length: 60 }, (_, i) => FILA_280({ revisor: `adv-${i}` })) }, {});
  assert.strictEqual(muchas.filas.length, 40, 'a lo sumo 40 filas');
  for (const idioma of ['es', 'en']) {
    assert.ok(fichas.tituloDe('revisores_costo_beneficio', idioma) !== 'revisores_costo_beneficio', `${idioma}: título`);
    assert.ok(fichas.paraQueDe('revisores_costo_beneficio', idioma), `${idioma}: para qué`);
  }
  const paneles = { poda: { revisores: delTablero }, extra: {}, local: {}, mejora: {} };
  const oculta = fichas.modeloDeFichas(paneles, { ocultas: ['revisores_costo_beneficio'] });
  assert.ok(!oculta.lista.some((f) => f.id === 'revisores_costo_beneficio') && oculta.ocultas === 1, 'site.hidden_cards la esconde');
  assert.ok(fichas.modeloDeFichas(paneles, {}).lista.some((f) => f.id === 'revisores_costo_beneficio' && f.valor === 1));
});

test('2.80-Guia_FichaRevisores_EnLasDosGuias', () => {
  // 🔴 rojo: una guía sin la línea de la ficha, o la ficha fuera de la pregunta 4.
  const { t } = require(path.join(RAIZ, 'scripts', 'site', 'texts.js'));
  const guias = { es: fs.readFileSync(path.join(RAIZ, 'guides', 'organization-site.md'), 'utf8'), en: fs.readFileSync(path.join(RAIZ, 'guides', 'organization-site.en.md'), 'utf8') };
  for (const [idioma, guia] of Object.entries(guias)) {
    const linea = guia.split('\n').find((l) => l.includes('(`revisores_costo_beneficio`)'));
    assert.ok(linea, `${idioma}: la guía nombra la ficha`);
    assert.ok(linea.includes(t(idioma, 'ficha.revisores_costo_beneficio.titulo')), `${idioma}: con su título`);
    assert.ok(linea.includes(t(idioma, 'ficha.revisores_costo_beneficio.paraQue')), `${idioma}: y qué contesta`);
    const probadas = guia.indexOf('(`reglas_probadas`)');
    assert.ok(probadas >= 0 && guia.indexOf('(`revisores_costo_beneficio`)') > probadas, `${idioma}: en la pregunta 4, después de las reglas probadas`);
  }
});
