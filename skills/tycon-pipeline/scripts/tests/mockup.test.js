#!/usr/bin/env node
/**
 * mockup.test.js — la maqueta de la pantalla antes de construirla.
 *
 * Hoy la pantalla se ve recién construida: un error de diseño se descubre cuando ya está programado y probado. La
 * maqueta es un HTML local, sin red y sin código, que el dueño aprueba con el plan; su huella queda anotada y la
 * revisión de la pantalla compara lo construido contra ella.
 *
 *   T1  render escribe un archivo sin red, con sus dos metas, y check lo acepta
 *   T2  datos inválidos: sale 2 nombrando el problema y no escribe nada
 *   T3  texto de relleno: sale 2; «Seleccionar todo», «VER TODO» y los datos de ejemplo no son relleno
 *   T4  lo que trae el JSON sale con el escape propio de la maqueta
 *   T5  check rechaza las cargas externas y lo que no generó el guion
 *   T6  texts lista sólo los textos que se comparan
 *   T7  status con y sin pantalla, con la misma clave que la guía del tester
 *   T8  la huella no cambia por los fines de línea de Windows
 *   T9  --open sin navegador dice la ruta
 *   T10 visual-plan.js se puede requerir sin correr y sale igual
 *   T24 los argumentos de qa-guide.js del paso 8 traen la huella aprobada
 *   T29 schema, demo y render por story
 *   T30-T34 la casilla chica con sus estados y el grupo en una fila con su leyenda, y sus datos inválidos
 *   T35-T36 la cabecera «esquema, no aspecto» y lo existente en gris
 *   T37 check acepta la maqueta nueva y la del formato anterior
 *   T38, T43 la leyenda y los rótulos se comparan con la pantalla; el title, como atributo o texto, y si falta es aviso
 *   T39 schema explica los campos nuevos
 *   T41-T42 el `value` de una casilla vieja se toma como `checked`, y check no se cae
 *   T44-T50 la maqueta legible: frase arriba, zonas, lo nuevo marcado, variantes, la ventana sobre su pantalla, los
 *           archivos al pie, y un modelo viejo que da los mismos textos que antes
 *   T51 el chat de ejemplo: globos dibujados, marcados como ilustrativos, que no se comparan
 *   T52-T56 la maqueta mirada con un navegador a 1440 y 390 px: se lee bien, el detector encuentra lo que se pisa,
 *           desborda o parte una palabra, sin navegador no dice «limpio», y el freno de la aprobación
 *   T62 status ubica la maqueta sin calcular la matriz de la story
 *   T63 el lugar sin la matriz es el mismo que el de la guía del tester: número repetido, exenta, id con letras
 *   T64 con la matriz que no computa, el lugar que usan los pasos que aprueban la maqueta sigue frenando; status no
 *   T71-T77 con modo de trabajo: la maqueta se pide también en uno sin «Aprobar el plan», con su click solo; con el
 *           plan aprobado, sin pantalla o sin modo, todo igual
 *
 * El ejemplo es inventado a propósito (facturas): lo que se publica no lleva el rubro de un cliente.
 * Correr: node --test skills/tycon-pipeline/scripts/tests/mockup.test.js < /dev/null
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SK = path.join(__dirname, '..');
const MOCKUP = path.join(SK, 'mockup.js');
const VISUAL = path.join(SK, 'visual-plan.js');
const MARKER = path.join(SK, 'marker.js');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'mockup-'));
process.on('exit', () => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* nada */ } });
const HOME = path.join(TMP, 'casa');
fs.mkdirSync(path.join(HOME, '.claude', '.tycon-pipeline', 'active'), { recursive: true });

function env(extra = {}) {
  const e = { ...process.env, HOME, USERPROFILE: HOME, TYCON_LANE_LLM: '0', ...extra };
  delete e.NODE_TEST_CONTEXT; // vacía no es borrada: dentro de node --test cambia cómo sale el hijo
  return e;
}
function run(args, opts = {}) {
  const r = spawnSync('node', [MOCKUP, ...args], { encoding: 'utf8', input: opts.input ?? '', env: env(opts.env), cwd: opts.cwd });
  return { rc: r.status, out: r.stdout, err: r.stderr, all: `${r.stdout}\n${r.stderr}` };
}
function escribir(file, txt) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, txt); }

const MODELO = () => ({
  storyId: '1.1',
  title: 'La lista de facturas',
  screens: [
    {
      name: 'Lista de facturas',
      state: 'con facturas sin pagar',
      file: 'src/components/Facturas.tsx',
      elements: [
        { kind: 'heading', text: 'Facturas de Acme SA' },
        { kind: 'text', text: 'Tiene 3 facturas sin pagar.' },
        { kind: 'field', label: 'Buscar factura', placeholder: 'Número o fecha', value: '0001-00012345' },
        { kind: 'checkbox', label: 'Mostrar vencidas' },
        { kind: 'table', columns: ['Número', 'Vence', 'Importe'], rows: [['0001-00012345', '12/11', '$ 120.000']] },
        { kind: 'list', items: ['Primera cuota', 'Segunda cuota'] },
        { kind: 'message', tone: 'warn', text: 'Las facturas vencidas no se pueden pagar desde acá.' },
        { kind: 'button', text: 'Pagar seleccionadas', primary: true },
        { kind: 'link', text: 'Ver facturas pagadas' },
        { kind: 'box', text: 'Gráfico de vencimientos por mes' },
        { kind: 'box', text: 'Total a pagar este mes', compare: true },
      ],
    },
    { name: 'Lista de facturas', state: 'sin facturas', elements: [{ kind: 'text', text: 'No tiene facturas sin pagar.' }] },
  ],
  notes: 'para el dueño; no se compara',
});
let nm = 0;
function modeloEn(model) { const f = path.join(TMP, `modelo-${++nm}.json`); fs.writeFileSync(f, JSON.stringify(model)); return f; }
function renderModelo(model, out) { return run(['render', '--data', modeloEn(model), '--out', out]); }

// mundo — un repo git propio en su carpeta padre propia, con la story en specs/stories/.
let nw = 0;
function mundo() {
  const repo = path.join(TMP, `w${++nw}`, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  spawnSync('git', ['init', '-q', '-b', 'trabajo', repo], { stdio: 'ignore' });
  return repo;
}
function story(repo, archivos, extra = [], nombre = 'story-1.1-x.md', id = '1.1') {
  const p = path.join(repo, 'specs', 'stories', nombre);
  escribir(p, [
    '---', 'epic: 1', `story: "${id}"`, 'title: "La lista de facturas"', 'status: in-progress', ...extra,
    'files_to_modify:', ...archivos.map((a) => `  - ${a}`), '---', '', `# Story ${id}`, '',
    '## Acceptance Criteria', '', '1. **Given** un cliente con facturas **When** abre la lista **Then** ve cuántas le faltan pagar.', '',
    '### Tests', '', '| # | Test | AC | Nivel | Escenario | Resultado esperado |', '|---|---|---|---|---|---|',
    '| T1 | `ListaDeFacturas_MuestraPendientes` | 1 | e2e | x | y |', '',
  ].join('\n'));
  return p;
}

test('T1 Mockup_Render_UnArchivoSinRed', () => {
  const out = path.join(TMP, 't1', 'm.html');
  const r = renderModelo(MODELO(), out);
  assert.strictEqual(r.rc, 0, r.all);
  const html = fs.readFileSync(out, 'utf8');
  for (const prohibido of [/<script/i, /\bsrc\s*=/i, /\bhref\s*=/i, /url\(/i]) assert.doesNotMatch(html, prohibido);
  assert.match(html, /<meta name="generator" content="tycon-mockup\/1">/);
  assert.match(html, /Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"/);
  assert.match(html, /Lista de facturas/);
  assert.match(html, /sin facturas/);
  const res = JSON.parse(r.out);
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.out, out);
  assert.match(res.sha256, /^[0-9a-f]{64}$/);
  assert.match(r.err, new RegExp(`abrila: ${out.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  assert.strictEqual(run(['check', out]).rc, 0);
  const demo = path.join(TMP, 't1', 'demo.html');
  assert.strictEqual(run(['demo', '--out', demo]).rc, 0);
  assert.strictEqual(run(['check', demo]).rc, 0, run(['check', demo]).all);
});

test('T2 Mockup_Render_DatosInvalidos_NoEscribe', () => {
  const out = path.join(TMP, 't2', 'm.html');
  escribir(out, 'ANTES');
  const conPantalla = (els) => ({ title: 'X', screens: [{ name: 'P', state: 'e', elements: els }] });
  const casos = [
    [['--data', path.join(TMP, 'no-existe.json')], /no pude leer --data/],
    [['--data', '-'], /JSON inválido/, '{roto'],
    [['--data', modeloEn({ screens: [] })], /title/],
    [['--data', modeloEn({ title: 'X' })], /screens/],
    [['--data', modeloEn({ title: 'X', screens: [{ name: 'P' }] })], /pantalla 1.*elements/],
    [['--data', modeloEn(conPantalla([{ kind: 'slider', text: 'a' }]))], /pantalla 1.*elemento 1.*slider/],
    [['--data', modeloEn(conPantalla([{ kind: 'heading', text: 'Hola' }, { kind: 'button' }]))], /pantalla 1.*elemento 2.*text/],
    [['--data', modeloEn(conPantalla([{ kind: 'text', text: 3 }]))], /elemento 1.*text/],
    [['--data', modeloEn(conPantalla([{ kind: 'table', columns: [] }]))], /elemento 1.*columns/],
    [['--data', modeloEn(conPantalla([{ kind: 'field', placeholder: 'x' }]))], /elemento 1.*label/],
  ];
  assert.strictEqual(casos.length, 10);
  for (const [args, re, input] of casos) {
    const r = run(['render', ...args, '--out', out], { input: input ?? '' });
    assert.strictEqual(r.rc, 2, `${args.join(' ')}\n${r.all}`);
    assert.match(r.err, re, r.all);
    assert.strictEqual(fs.readFileSync(out, 'utf8'), 'ANTES');
  }
});

test('T3 Mockup_Render_TextoDeRelleno_Rechaza', () => {
  const out = path.join(TMP, 't3', 'm.html');
  const con = (el) => ({ title: 'X', screens: [{ name: 'P', state: 'e', elements: [{ kind: 'heading', text: 'Facturas' }, el] }] });
  for (const [el, nombre] of [
    [{ kind: 'heading', text: 'Lorem ipsum dolor' }, 'Lorem ipsum dolor'],
    [{ kind: 'button', text: 'TBD' }, 'TBD'],
    [{ kind: 'text', text: '...' }, '...'],
    [{ kind: 'button', text: 'TODO' }, 'TODO'],
  ]) {
    const r = renderModelo(con(el), out);
    assert.strictEqual(r.rc, 2, r.all);
    assert.ok(r.err.includes(nombre), r.all);
  }
  for (const el of [
    { kind: 'button', text: 'Seleccionar todo' },
    { kind: 'button', text: 'VER TODO' },
    { kind: 'field', label: 'Buscar', value: 'xxx' },
    { kind: 'table', columns: ['Número'], rows: [['xxx']] },
  ]) {
    const r = renderModelo(con(el), out);
    assert.strictEqual(r.rc, 0, `${JSON.stringify(el)}\n${r.all}`);
  }
});

test('T4 Mockup_Render_EscapaLoQueTraeElJson', () => {
  const out = path.join(TMP, 't4', 'm.html');
  const textos = ['<script>alert(1)</script>', '<img src=https://x/y.png>', 'url(http://x)', '@import "otra"', 'Dijo "hola"', 'Cobros & pagos'];
  const r = renderModelo({ title: 'X', screens: [{ name: 'P', state: 'e', elements: textos.map((t) => ({ kind: 'text', text: t })) }] }, out);
  assert.strictEqual(r.rc, 0, r.all);
  const html = fs.readFileSync(out, 'utf8');
  for (const prohibido of [/<script>/i, /\bsrc=/i, /url\(/i, /@import/i]) assert.doesNotMatch(html, prohibido);
  assert.strictEqual(run(['check', out]).rc, 0, run(['check', out]).all);
  const t = JSON.parse(run(['texts', out, '--json']).out);
  assert.deepStrictEqual(t.map((x) => x.text), textos);
  const { mockupEsc } = require(MOCKUP);
  assert.strictEqual(mockupEsc('a=b(c)@d:e'), 'a&#61;b&#40;c&#41;&#64;d&#58;e');
});

test('T5 Mockup_Check_CargaExternaONoGenerada_Rechaza', () => {
  const out = path.join(TMP, 't5', 'm.html');
  assert.strictEqual(renderModelo(MODELO(), out).rc, 0);
  const html = fs.readFileSync(out, 'utf8');
  const cargas = ['<link href="https://x/y.css">', '<img src="//x/y.png">', '<IMG SRCSET=a.png>', '<video poster=a.png></video>',
    '<p style="background:url(http://x)">a</p>', '<style>@import "x.css";</style>', '<script src="x.js"></script>', '<iframe></iframe>',
    '<meta http-equiv="refresh" content="0">'];
  const editada = path.join(TMP, 't5', 'editada.html');
  fs.writeFileSync(editada, html.replace('</body>', `${cargas.join('\n')}\n</body>`));
  const r = run(['check', editada]);
  assert.strictEqual(r.rc, 1, r.all);
  for (const re of [/<link/i, /<img/i, /srcset=/i, /poster=/i, /url\(/i, /@import/i, /<script/i, /<iframe/i, /refresh/i]) assert.match(r.all, re);
  assert.match(r.all, /línea \d+/);
  const ajena = path.join(TMP, 't5', 'ajena.html');
  fs.writeFileSync(ajena, html.replace(/<meta name="generator"[^>]*>/, ''));
  const r2 = run(['check', ajena]);
  assert.strictEqual(r2.rc, 1, r2.all);
  assert.match(r2.all, /generator/);
  const r3 = run(['check', path.join(TMP, 't5', 'no-existe.html')]);
  assert.strictEqual(r3.rc, 2, r3.all);
});

test('T6 Mockup_Texts_SoloLosQueSeComparan', () => {
  const out = path.join(TMP, 't6', 'm.html');
  assert.strictEqual(renderModelo(MODELO(), out).rc, 0);
  const t = JSON.parse(run(['texts', out, '--json']).out);
  const textos = t.map((x) => x.text);
  for (const esperado of ['Facturas de Acme SA', 'Tiene 3 facturas sin pagar.', 'Buscar factura', 'Número o fecha', 'Mostrar vencidas',
    'Número', 'Vence', 'Importe', 'Primera cuota', 'Segunda cuota', 'Las facturas vencidas no se pueden pagar desde acá.',
    'Pagar seleccionadas', 'Ver facturas pagadas', 'Total a pagar este mes', 'No tiene facturas sin pagar.']) {
    assert.ok(textos.includes(esperado), `falta ${esperado}`);
  }
  for (const ausente of ['0001-00012345', '$ 120.000', 'para el dueño; no se compara', 'Gráfico de vencimientos por mes', 'con facturas sin pagar', 'sin facturas']) {
    assert.ok(!textos.includes(ausente), `sobra ${ausente}`);
  }
  const boton = t.find((x) => x.text === 'Pagar seleccionadas');
  assert.strictEqual(boton.kind, 'button');
  assert.strictEqual(boton.screen, 0);
  assert.strictEqual(boton.screenName, 'Lista de facturas');
  assert.strictEqual(t.find((x) => x.text === 'No tiene facturas sin pagar.').screen, 1);
  const ajeno = path.join(TMP, 't6', 'ajeno.html');
  fs.writeFileSync(ajeno, '<html><body><p>hola</p></body></html>');
  const r = run(['texts', ajeno]);
  assert.strictEqual(r.rc, 2);
  assert.match(r.err, /no es una maqueta de mockup\.js/);
});

test('T7 Mockup_Status_ConYSinPantalla', () => {
  const repo = mundo();
  const conPantalla = story(repo, ['src/components/Facturas.tsx']);
  let r = run(['status', '--story', conPantalla, '--json']);
  assert.strictEqual(r.rc, 0, r.all);
  let s = JSON.parse(r.out);
  assert.strictEqual(s.screen, true);
  assert.ok(s.signal);
  assert.strictEqual(s.key, '1.1');
  assert.strictEqual(s.path, path.join(repo, 'specs', 'qa', '1.1-mockup.html'));
  assert.strictEqual(s.exists, false);
  assert.strictEqual(s.approval, null);

  const repo2 = mundo();
  const sinPantalla = story(repo2, ['src/Servicio.cs']);
  s = JSON.parse(run(['status', '--story', sinPantalla, '--json']).out);
  assert.strictEqual(s.screen, false);
  assert.strictEqual(s.path, null);

  r = run(['status', '--story', path.join(repo2, 'specs', 'stories', 'no-existe.md'), '--json']);
  assert.strictEqual(r.rc, 2, r.all);
  assert.doesNotMatch(r.all, /sin pantalla/);

  // con pantalla, exenta y con el número repetido en otra story del repo: la misma clave que la guía del tester
  const repo3 = mundo();
  const exenta = story(repo3, ['src/components/Facturas.tsx'], ['dod_runtime_exempt: true', 'dod_runtime_exempt_reason: "prueba"']);
  story(repo3, ['src/Otro.cs'], [], 'story-1.1-otra.md');
  s = JSON.parse(run(['status', '--story', exenta, '--json']).out);
  const { qaLocation } = require(path.join(SK, 'qa-guide.js'));
  const loc = qaLocation(exenta);
  assert.strictEqual(s.path, path.join(loc.qaDir, `${loc.qk}-mockup.html`));
});

test('T8 Mockup_Huella_IgualConFinesDeLineaDeWindows', () => {
  const { mockupHash } = require(MOCKUP);
  const lf = '<html>\n<body>\nhola\n</body>\n</html>\n';
  assert.strictEqual(mockupHash(lf), mockupHash(lf.replace(/\n/g, '\r\n')));
  assert.notStrictEqual(mockupHash(lf), mockupHash(lf.replace('hola', 'Hola')));
});

test('T9 Mockup_Open_SinNavegador_DiceLaRuta', (t) => {
  if (process.platform === 'win32') { t.skip('Windows: con PATH vacío lanzar cmd depende de la carpeta actual (constancia, no verde)'); return; }
  const out = path.join(TMP, 't9', 'm.html');
  const r = spawnSync(process.execPath, [MOCKUP, 'render', '--data', modeloEn(MODELO()), '--out', out, '--open'],
    { encoding: 'utf8', input: '', env: env({ PATH: '' }) });
  assert.strictEqual(r.status, 0, `${r.stdout}\n${r.stderr}`);
  assert.ok(fs.existsSync(out));
  assert.ok(r.stderr.includes(`abrila: ${out}`), r.stderr);
});

test('T10 VisualPlan_SeRequiereSinCorrer_YSaleIgual', () => {
  const r = spawnSync(process.execPath, ['-e', `const v = require(${JSON.stringify(VISUAL)}); process.stdout.write(typeof v.esc + ' ' + typeof v.openInBrowser + ' ' + typeof v.renderHtml)`],
    { encoding: 'utf8', input: '', env: env() });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout, 'function function function');
  const demo = path.join(TMP, 't10', 'demo.html');
  fs.mkdirSync(path.dirname(demo), { recursive: true });
  const d = spawnSync(process.execPath, [VISUAL, 'demo', '--out', demo], { encoding: 'utf8', input: '', env: env() });
  assert.strictEqual(d.status, 0, d.stderr);
  assert.match(fs.readFileSync(demo, 'utf8'), /<script>/); // el plan visual sigue con su interacción
  const s = spawnSync(process.execPath, [VISUAL, 'schema'], { encoding: 'utf8', input: '', env: env() });
  assert.strictEqual(s.status, 0);
  assert.strictEqual(s.stdout, fs.readFileSync(VISUAL, 'utf8').split('\n').slice(11, 52).join('\n') + '\n');
});

test('T24 QaGuideArgs_ConAprobacion_PasaLaHuella', () => {
  const { qaGuideCheckArgs, mockupStep8 } = require(MOCKUP);
  const sha = 'a'.repeat(64);
  const con = qaGuideCheckArgs('/s/story.md', { mockupApproval: { sha256: sha } });
  assert.deepStrictEqual(con.slice(1), ['--check', '--story', '/s/story.md', '--mockup-sha', sha]);
  assert.ok(con[0].endsWith('qa-guide.js'));
  const sin = qaGuideCheckArgs('/s/story.md', {});
  assert.ok(!sin.includes('--mockup-sha'));
  assert.strictEqual(typeof mockupStep8, 'function');
  // en marker.js, la llamada del paso 8 usa esa función y su condición incluye la maqueta aprobada
  const src = require('./lib/marker-source.js')(SK);
  assert.match(src, /qaGuideCheckArgs\(/);
  assert.match(src, /mockupApproval/);

  // por el CLI: si la story tiene maqueta aprobada y ya no tiene pantalla → no se compara, se dice y queda anotado
  const repo = mundo();
  const s = story(repo, ['src/Servicio.cs']);
  const sid = 'sess-t24';
  const mk = (args, extra) => spawnSync('node', [MARKER, ...args], { encoding: 'utf8', input: '', env: env({ CLAUDE_CODE_SESSION_ID: sid, ...extra }) });
  let r = mk(['set', JSON.stringify({ storyId: '1.1', storyPath: s, repoPath: repo, stepsCompleted: [0, 1, 2, 3, 4, 5, 6, 7], stepsPending: [8] })]);
  assert.strictEqual(r.status, 0, r.stderr);
  const mpath = path.join(HOME, '.claude', '.tycon-pipeline', 'active', `${sid}.json`);
  const m = JSON.parse(fs.readFileSync(mpath, 'utf8'));
  m.mockupApproval = { file: path.join(repo, 'specs', 'qa', '1.1-mockup.html'), sha256: sha, mode: 'user', text: 'x', at: '2026-10-16T12:00:00Z' };
  m.mockupDecision = { screen: true, signal: 'x', at: '2026-10-16T12:00:00Z' };
  fs.writeFileSync(mpath, JSON.stringify(m));
  r = mk(['complete-step', '8']);
  assert.match(r.stderr, /la story tenía maqueta aprobada y ya no se detecta pantalla: no se compara/);
  assert.doesNotMatch(r.stderr, /qa-guide --check FALLÓ/);
  const gl = fs.readFileSync(path.join(HOME, '.claude', '.tycon-pipeline', 'gates.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(gl.some((l) => l.name === 'mockup-compare' && l.status === 'skipped' && l.motivo === 'sin-pantalla'));
});

// ── Regresiones ──────────────────────────────────────────────────
const comparar = (src, textos) => {
  const f = path.join(fs.mkdtempSync(path.join(TMP, 'adv-')), 'Pantalla.tsx');
  fs.writeFileSync(f, src);
  const { compareWithScreens } = require(MOCKUP);
  return compareWithScreens({ texts: textos.map((text) => ({ text, kind: 'text', screen: 0, screenName: 'P' })), screens: [{ rel: 'Pantalla.tsx', abs: f }], md: '' });
};

test('7.30-adv TextosCortos_CadenasYJsxLiteralesCuentan', () => {
  // columnas en un arreglo, un botón con estado, una traducción y un texto sin letras: están en la pantalla
  const src = [
    "const COLS = [{ header: 'Número' }, { header: 'Vence' }];",
    'const onPagar = () => 1;',
    "export const F = ({ saving }) => <div><button onClick={onPagar}>{saving ? 'Guardando' : 'Guardar'}</button>",
    "  <p>{t('Cancelar')}</p><span>%</span></div>;",
  ].join('\n');
  const r = comparar(src, ['Número', 'Vence', 'Guardar', 'Cancelar', '%', 'Pagar']);
  // «Pagar» sólo aparece en `onPagar`: sigue faltando
  assert.deepStrictEqual(r.missing.map((t) => t.text), ['Pagar']);
});

// 🔴 Falla con: un texto que la pantalla arma con cadenas unidas con «+» dado por faltante (T-1219). Una variable en el
//    medio es un hueco del mensaje; una cadena sola sumada a una variable no se une, y una suma sin cadenas tampoco.
test('T-1219 TextosUnidosConMas_CuentanEnteros', () => {
  const src = [
    "export const F = ({ n, total }) => <div><p>{'El pedido se guarda cuando ' +",
    "  'la persona lo confirma'}</p><b>{\"Ver \" + 'todo'}</b>",
    "  <i>{'Quedan ' + n + ' facturas por cobrar'}</i><s>{'Total: ' + total}</s></div>;",
  ].join('\n');
  const r = comparar(src, ['El pedido se guarda cuando la persona lo confirma', 'Ver todo', 'Quedan 3 facturas por cobrar', 'Total: 9']);
  assert.deepStrictEqual(r.missing.map((t) => t.text), ['Total: 9']);
  const ui = require(path.join(SK, 'lib', 'ui-texts.js'));
  const textos = ui.visibleTexts(src).map((x) => x.text);
  assert.ok(textos.includes('El pedido se guarda cuando la persona lo confirma'), JSON.stringify(textos));
  assert.ok(textos.includes('Quedan {…} facturas por cobrar'), JSON.stringify(textos));
  assert.deepStrictEqual(ui.visibleTexts('const x = a + b + c;\n'), []);
  // la comilla que cierra una cadena no abre otra, y una clase con huecos sigue siendo una clase (revisión de Fable)
  const ruido = [
    "const a = lista.split(',').join(' + ');",
    "const b = v > 0 ? '+' : esPositivo ? '+' : '';",
    "export const C = ({ size }) => <div className={'flex items-center ' + size + ' gap-2'} />;",
  ].join('\n');
  assert.deepStrictEqual(ui.visibleTexts(ruido).map((x) => x.text), [], 'nada de eso es texto visible');
  // una tira larga sin cortes (un hash) no se prueba desde cada letra
  // stable-data: el reloj mide cuánto tarda (antes 41 s, ahora milisegundos); ninguna prueba compara una fecha
  const desde = Date.now();
  ui.visibleTexts(`const h = '${'a1'.repeat(25000)}' + x;\nconst k = ${'f0'.repeat(50000)};\n`);
  assert.ok(Date.now() - desde < 3000, `tardó ${Date.now() - desde} ms`);
});

// 🔴 Falla con: una suma con un hueco que no es un nombre simple (un ternario entre paréntesis, `await f()`, `new D()`,
//    `-n`, `!x`) o con un nombre con tilde no se une, y el texto entero se da por faltante (T-1271).
test('T-1271 TextosUnidosConMas_OperandosConParentesisPrefijosYTildes', () => {
  const ui = require(path.join(SK, 'lib', 'ui-texts.js'));
  const casos = [
    ["const a = 'Quedan ' + (n > 1 ? 'varias' : 'una') + ' facturas';", 'Quedan {…} facturas'],
    ["const b = 'Error ' + await f() + ' al guardar';", 'Error {…} al guardar'],
    ["const c = 'Quedan ' + -n + ' dias';", 'Quedan {…} dias'],
    ["const d = 'Hay ' + new Date().getFullYear() + ' años';", 'Hay {…} años'],
    ["const e = 'Total de ' + año + ' pesos';", 'Total de {…} pesos'],
    ["const g = 'Sin ' + !listo + ' aviso';", 'Sin {…} aviso'],
    ["const h = 'Vence el ' + fmt(fecha(x)) + ' a la noche';", 'Vence el {…} a la noche'],
  ];
  for (const [src, esperado] of casos) {
    const textos = ui.visibleTexts(`${src}\n`).map((x) => x.text);
    assert.ok(textos.includes(esperado), `${src} → ${JSON.stringify(textos)}`);
  }
  const r = comparar("export const F = ({ n }) => <p>{'Quedan ' + (n > 1 ? 'varias' : 'una') + ' facturas por cobrar'}</p>;\n", ['Quedan 3 facturas por cobrar']);
  assert.deepStrictEqual(r.missing, []);
  // lo que sigue sin ser texto: una cuenta sin cadenas y una clase con un hueco entre paréntesis
  assert.deepStrictEqual(ui.visibleTexts('const x = -a + (b ? c : d) + new E();\n'), []);
  assert.deepStrictEqual(ui.visibleTexts("const k = 'flex items-center ' + (grande ? 'p-4' : 'p-2') + ' gap-2';\n").map((x) => x.text), []);
  // una suma adentro de un paréntesis que a su vez se suma se sigue leyendo (revisión de Fable)
  const adentro = [
    ["const m = (ok ? 'Se guardaron ' + n + ' filas nuevas' : 'No se pudo guardar') + '.';", 'Se guardaron {…} filas nuevas'],
    ["const p = ('Quedan ' + n + ' facturas').trim() + sufijo;", 'Quedan {…} facturas'],
    ["const q = setError(t('Faltan ' + n + ' campos obligatorios')) + 0;", 'Faltan {…} campos obligatorios'],
  ];
  for (const [src, esperado] of adentro) {
    const textos = ui.visibleTexts(`${src}\n`).map((x) => x.text);
    assert.ok(textos.includes(esperado), `${src} → ${JSON.stringify(textos)}`);
  }
  // un paréntesis abierto sin cerrar, una tira de prefijos o de llamadas sin operando al final no hacen que la lectura
  // tarde (revisión de Fable: 100 mil guiones tardaban 140 s)
  // stable-data: el reloj mide cuánto tarda; ninguna prueba compara una fecha
  for (const largo of [
    `const z = 'a b' + ${'('.repeat(20000)}x + 'c d' + ${'-'.repeat(20000)}y;\n`,
    `// ${'-'.repeat(100000)}\n`,
    `const w = ${'new '.repeat(20000)};\n`,
    `const v = f${'(a)'.repeat(30000)};\n`,
    `const u = ${'!'.repeat(50000)};\n`,
  ]) {
    const desde = Date.now();
    ui.visibleTexts(largo);
    assert.ok(Date.now() - desde < 3000, `tardó ${Date.now() - desde} ms con ${JSON.stringify(largo.slice(0, 30))}…`);
  }
});

test('7.30-adv TextosConEspaciosRaros_SeComparanColapsados', () => {
  const r = comparar('export const F = () => <div><a>Ver todo</a><b>Guardar cambios</b></div>;\n', ['Ver  todo', 'Guardar\ncambios']);
  assert.deepStrictEqual(r.missing, []);
});

test('7.30-adv Check_CargasPartidasEnVariasLineasYAtributosDeAccion', () => {
  const out = path.join(TMP, 'adv-check', 'm.html');
  assert.strictEqual(renderModelo(MODELO(), out).rc, 0);
  const html = fs.readFileSync(out, 'utf8');
  const { validateMockupHtml } = require(MOCKUP);
  for (const frag of ['<a href\n="https://x">a</a>', '<a\nhref\n="x">a</a>', '<meta\nhttp-equiv="refresh" content="0">',
    '<p style="background:image-set(\'https://e/a.png\' 1x)">a</p>', '<button formaction="https://x">a</button>', '<div onclick="x()">a</div>']) {
    const v = validateMockupHtml(html.replace('</body>', `${frag}\n</body>`));
    assert.strictEqual(v.ok, false, `pasó: ${frag}`);
  }
  assert.strictEqual(validateMockupHtml(html).ok, true);
});

test('7.30-adv Relleno_PalabraEnteraYTodoAlPrincipio', () => {
  const { validateModel } = require(MOCKUP);
  const con = (text) => validateModel({ title: 'X', screens: [{ name: 'P', state: 'e', elements: [{ kind: 'text', text }] }] });
  for (const relleno of ['Lorem ipsum', 'TODO', 'TODO: el texto del botón', 'TBD', 'XXX']) assert.ok(con(relleno).length, `no lo vio: ${relleno}`);
  for (const real of ['Pagar TODO el saldo', 'VER TODO', 'Seleccionar todo', 'Explorémoslo juntos']) assert.deepStrictEqual(con(real), [], real);
});

test('7.30-adv Paso8_StoryIlegibleConDecisionSinPantalla_Frena', () => {
  const { mockupStep8 } = require(MOCKUP);
  const r = mockupStep8({ mockupDecision: { screen: false } }, path.join(TMP, 'no-existe', 'story.md'));
  assert.ok(r.block, JSON.stringify(r));
  assert.match(r.block, /no pude leer la story/);
});

test('T29 Mockup_SchemaDemoYRenderPorStory', () => {
  const sc = run(['schema']);
  assert.strictEqual(sc.rc, 0);
  assert.match(sc.out, /"screens"/);
  assert.match(sc.out, /heading \| text \| button/);
  const demo = path.join(TMP, 't29', 'demo.html');
  assert.strictEqual(run(['demo', '--out', demo]).rc, 0);
  assert.strictEqual(run(['check', demo]).rc, 0);
  const repo = mundo();
  const s = story(repo, ['src/components/Facturas.tsx']);
  const r = run(['render', '--data', modeloEn(MODELO()), '--story', s]);
  assert.strictEqual(r.rc, 0, r.all);
  const st = JSON.parse(run(['status', '--story', s, '--json']).out);
  assert.strictEqual(JSON.parse(r.out).out, st.path);
  assert.strictEqual(st.exists, true);
  const repo2 = mundo();
  const s2 = story(repo2, ['src/Servicio.cs']);
  const r2 = run(['render', '--data', modeloEn(MODELO()), '--story', s2]);
  assert.strictEqual(r2.rc, 2);
  assert.match(r2.err, /la story no tiene pantalla: no hay maqueta que armar/);
});

// Una pantalla puede ser una capa encima de otra, con el botón o enlace que la abre.
const CON_CAPA = () => ({
  storyId: '1.2',
  title: 'Los clientes',
  screens: [
    { name: 'Lista de clientes', state: 'con clientes', elements: [{ kind: 'heading', text: 'Clientes' }, { kind: 'button', text: 'Eliminar' }, { kind: 'link', text: 'Ver historial' }] },
    {
      name: 'Confirmar eliminación', state: 'abierta', presentation: 'layer', over: 'Lista de clientes', trigger: 'Eliminar',
      elements: [{ kind: 'text', text: '¿Eliminar este cliente?' }, { kind: 'button', text: 'Confirmar', primary: true }, { kind: 'button', text: 'Cancelar' }],
    },
  ],
});

test('Mockup_Capa_SeDibujaEncimaConSuDisparador @story-7.48 @ac-1', () => {
  const out = path.join(TMP, 'capa', 'm.html');
  const r = renderModelo(CON_CAPA(), out);
  assert.strictEqual(r.rc, 0, r.all);
  const html = fs.readFileSync(out, 'utf8');
  assert.match(html, /<section class="screen layer" data-screen-index="1" data-screen-name="Confirmar eliminación" data-presentation="layer">/);
  assert.match(html, /Se abre al tocar «Eliminar» en «Lista de clientes»/);
  assert.doesNotMatch(html.split('data-screen-index="1"')[0], /data-presentation="layer"/, 'la pantalla de abajo no es capa');
  assert.strictEqual(run(['check', out]).rc, 0, run(['check', out]).all);
  const t = run(['texts', out]);
  assert.strictEqual(t.rc, 0, t.all);
  assert.match(t.out, /Eliminar este cliente/);
  assert.match(t.out, /Confirmar/);
});

test('Mockup_Capa_DatosInvalidos_NoEscribe @story-7.48 @ac-2', () => {
  const casos = [
    [(m) => { m.screens[1].presentation = 'popup'; }, /pantalla 2: `presentation` «popup» no está en la lista \(page \| layer\)/],
    [(m) => { delete m.screens[1].over; }, /pantalla 2: una capa necesita `over`/],
    [(m) => { delete m.screens[1].trigger; }, /pantalla 2: una capa necesita `trigger`/],
    [(m) => { m.screens[1].over = 'Otra pantalla'; }, /pantalla 2: `over` «Otra pantalla» no es el nombre de otra pantalla/],
    [(m) => { m.screens[1].over = 'Confirmar eliminación'; }, /pantalla 2: `over` «Confirmar eliminación» no es el nombre de otra pantalla/],
    [(m) => { m.screens[1].trigger = 'Clientes'; }, /pantalla 2: `trigger` «Clientes» no es un botón ni un enlace de «Lista de clientes»/],
  ];
  casos.forEach(([cambio, motivo], i) => {
    const m = CON_CAPA(); cambio(m);
    const out = path.join(TMP, 'capa-mal', `${i}.html`);
    const r = renderModelo(m, out);
    assert.notStrictEqual(r.rc, 0, `caso ${i}`);
    assert.match(r.all, motivo, `caso ${i}: ${r.all}`);
    assert.strictEqual(fs.existsSync(out), false, `caso ${i}: no escribe`);
  });
  // un enlace también abre una capa
  const m = CON_CAPA(); m.screens[1].trigger = 'Ver historial';
  assert.strictEqual(renderModelo(m, path.join(TMP, 'capa-mal', 'enlace.html')).rc, 0);
});

test('T40 Mockup_SinCapa_HtmlIgualAlDeHoy @story-7.48 @ac-3 @story-8.129 @ac-11', () => {
  // la huella del HTML del modelo de muestra sin capas. Cambia a propósito cuando cambia el dibujo: con la cabecera
  // «esquema, no aspecto» y la marca de la casilla, y otra vez con la maqueta legible (frase arriba, zonas, lo nuevo
  // marcado, los archivos al pie y los casos repetidos como variantes), y otra con el aspecto de pantalla real (sin barra
  // de ventana, lo de hoy atenuado pero legible, lo nuevo en violeta, la línea para el programador al pie), y otra cuando
  // lo nuevo pasó a fondo y borde, las palabras se cortan sólo si no entran y las zonas pasan abajo, y otra cuando
  // el pie dejó de decir que se aprueba junto con el plan (un modo de trabajo puede no traerlo). Una maqueta aprobada no se
  // invalida, porque su huella sale del archivo guardado y nadie la vuelve a dibujar
  const HOY = '974c7d87ce04cef5ed7ef9c97ae54ad54e04ad4f9ccc27c4fe0b842b38c47ebf';
  const { renderMockup } = require(MOCKUP);
  const huella = (m) => require('crypto').createHash('sha256').update(renderMockup(m)).digest('hex');
  assert.strictEqual(huella(MODELO()), HOY);
  const conPage = MODELO(); conPage.screens.forEach((s) => { s.presentation = 'page'; });
  assert.strictEqual(huella(conPage), HOY);
});

test('Mockup_Schema_ExplicaLaCapa @story-7.48 @ac-4', () => {
  const r = run(['schema']);
  assert.strictEqual(r.rc, 0, r.all);
  for (const w of ['presentation', 'over', 'trigger', '"layer"']) assert.ok(r.out.includes(w), w);
  assert.match(r.out, /No se comparan[^.]*presentation/);
  const demo = path.join(TMP, 'capa', 'demo.html');
  assert.strictEqual(run(['demo', '--out', demo]).rc, 0);
  assert.match(fs.readFileSync(demo, 'utf8'), /data-presentation="layer"/);
});

test('Paso3_ArmarElModelo_DiceQueVaComoCapa @story-7.48 @ac-5', () => {
  // los renglones de la guía se juntan: una frase partida en dos sigue siendo la misma frase
  const paso = fs.readFileSync(path.join(SK, '..', 'steps', 'step-04-approve-plan.md'), 'utf8').replace(/\s+/g, ' ');
  assert.match(paso, /presentation: "layer"/);
  assert.match(paso, /ventana, un diálogo o un panel/);
  assert.match(paso, /la story manda sobre la convención/);
});

test('Pasos3y4_LaMaquetaFijaContenidoNoForma @story-7.48 @ac-6', () => {
  for (const f of ['step-04-approve-plan.md', 'step-05-implement.md']) {
    const paso = fs.readFileSync(path.join(SK, '..', 'steps', f), 'utf8').replace(/\s+/g, ' ');
    assert.match(paso, /la maqueta fija el contenido y los estados, no la forma/i, f);
    assert.match(paso, /la forma sale de la story y de la guía del stack/i, f);
    assert.match(paso, /donde la maqueta marca una capa[^.]*, se construye una capa/i, f);
  }
});

test('7.23-DeclaredDiffs_ComillasAnidadas @story-7.23 @ac-16 — un texto que lleva «» adentro se declara entero', () => {
  const { declaredDiffs } = require(MOCKUP);
  const md = [
    '- «Story 7.23 «Los pasos» — Revisores · 8 de 11 pasos hechos» — differs: lo arma pipelineTable',
    '- «Paso» — differs: encabezado',
    '- «a» y «b» — differs: dos textos en un renglón siguen valiendo los dos',
    '- «sin motivo» — differs: ',
  ].join('\n');
  const d = declaredDiffs(md);
  assert.strictEqual(d.get('Story 7.23 «Los pasos» — Revisores · 8 de 11 pasos hechos'), 'lo arma pipelineTable');
  assert.strictEqual(d.get('Paso'), 'encabezado');
  assert.ok(d.has('a') && d.has('b'));
  assert.ok(!d.has('sin motivo'), 'sin motivo no cuenta');
});

// ── Casillas, grupos, la cabecera y lo existente ─────────────────
// Un filtro de estados de factura: el ejemplo es inventado.
const CON_FILTRO = () => ({
  storyId: '1.3',
  title: 'El filtro de facturas',
  screens: [{
    name: 'Lista de facturas',
    elements: [
      { kind: 'heading', text: 'Facturas', existing: true },
      { kind: 'checkbox', label: 'Mostrar anuladas', checked: true },
      {
        kind: 'group', legend: 'Estado de la factura', items: [
          { label: 'Pendiente', checked: true },
          { label: 'Pagada' },
          { label: 'Vencida', disabled: true, title: 'Sólo para el administrador' },
        ],
      },
    ],
  }],
});
const armar = (m) => require(MOCKUP).renderMockup(m);
// la regla CSS de un selector, tal cual sale en el <style>
const regla = (html, sel) => { const m = html.match(new RegExp(`\\n\\s*${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`)); return m ? m[1] : null; };

test('T30 Mockup_Casilla_NoHeredaElEstiloDelRecuadro @story-8.129 @ac-1', () => {
  const html = armar(CON_FILTRO());
  assert.doesNotMatch(html, /<div class="checkbox[^"]*"><span class="box"/, 'la marca no lleva la clase del recuadro');
  assert.match(html, /<span class="cb-mark[^"]*">/);
  const r = regla(html, '.cb-mark');
  assert.ok(r, 'hay una regla para la marca');
  assert.match(r, /width:\s*14px/);
  assert.match(r, /height:\s*14px/);
});

test('T31 Mockup_Casilla_MarcadaYDeshabilitadaSeVen @story-8.129 @ac-2', () => {
  const html = armar(CON_FILTRO());
  assert.match(html, /<span class="cb-mark on">x<\/span>[^\n]*Pendiente/, 'la marcada lleva la x');
  assert.match(html, /<span class="cb-mark"><\/span>[^\n]*Pagada/, 'la otra va vacía');
  assert.match(html, /<div class="checkbox disabled">[^\n]*Vencida[^\n]*S&#243;lo para el administrador|<div class="checkbox disabled">[^\n]*Vencida[^\n]*Sólo para el administrador/, 'la deshabilitada lleva su clase y el title a la vista');
  assert.match(regla(html, '.checkbox.disabled') || '', /color:\s*#9aa3b2/);
});

test('T32 Mockup_Casilla_CamposMalos_NoEscribe @story-8.129 @ac-3', () => {
  const casos = [
    [{ kind: 'checkbox', label: 'A', checked: 'si' }, /checked/],
    [{ kind: 'checkbox', label: 'A', disabled: 1 }, /disabled/],
    [{ kind: 'checkbox', label: 'A', title: 'por qué' }, /title/],
    [{ kind: 'group', legend: 'G', items: [{ label: 'A', checked: 'no' }] }, /checked/],
  ];
  casos.forEach(([el, re], i) => {
    const out = path.join(TMP, 't32', `${i}.html`);
    const r = renderModelo({ title: 'X', screens: [{ elements: [el] }] }, out);
    assert.strictEqual(r.rc, 2, r.all);
    assert.match(r.err, re);
    assert.ok(!fs.existsSync(out), 'no escribe nada');
  });
});

test('T33 Mockup_Grupo_UnaFilaConSuLeyenda @story-8.129 @ac-4', () => {
  const html = armar(CON_FILTRO());
  const m = html.match(/<fieldset class="group"><legend>([\s\S]*?)<\/legend><div class="group-row">([\s\S]*?)<\/div><\/fieldset>/);
  assert.ok(m, 'un fieldset con su leyenda y la fila');
  assert.match(m[1], /Estado de la factura/);
  const orden = ['Pendiente', 'Pagada', 'Vencida'].map((t) => m[2].indexOf(t));
  assert.ok(orden.every((n) => n >= 0) && orden[0] < orden[1] && orden[1] < orden[2], 'las tres en orden dentro de la fila');
  const r = regla(html, '.group-row');
  assert.match(r || '', /display:\s*flex/);
  assert.match(r || '', /flex-direction:\s*row/);
});

test('T34 Mockup_Grupo_DatosInvalidos_NoEscribe @story-8.129 @ac-5', () => {
  const casos = [
    [{ kind: 'group', items: [{ label: 'A' }] }, /legend/],
    [{ kind: 'group', legend: 'G' }, /items/],
    [{ kind: 'group', legend: 'G', items: [] }, /items/],
    [{ kind: 'group', legend: 'G', items: [{ checked: true }] }, /label/],
  ];
  casos.forEach(([el, re], i) => {
    const out = path.join(TMP, 't34', `${i}.html`);
    const r = renderModelo({ title: 'X', screens: [{ elements: [el] }] }, out);
    assert.strictEqual(r.rc, 2, r.all);
    assert.match(r.err, re);
    assert.ok(!fs.existsSync(out), 'no escribe nada');
  });
});

test('T35 Mockup_Cabecera_DiceQueEsUnBoceto @story-8.129 @ac-6', () => {
  const { mockupTexts } = require(MOCKUP);
  const html = armar(MODELO());
  const header = (html.match(/<header>([\s\S]*?)<\/header>/) || [])[1] || '';
  assert.match(header, /Es un boceto: muestra qué dice cada parte y más o menos dónde va, no los colores ni las medidas/);
  assert.ok(!mockupTexts(html).some((t) => /Es un boceto/.test(t.text)), 'la cabecera no se compara');
  assert.doesNotMatch(header, /class="legend"/, 'sin elementos existentes no hay leyenda de lo nuevo y lo de hoy');
});

// Lo existente va atenuado pero legible (antes iba gris claro y no se leía): se ve la pantalla de hoy, y lo nuevo es lo
// único con color pleno. La leyenda de la cabecera dice qué es cada cosa.
test('T36 Mockup_Existente_SeDibujaAtenuado @story-8.129 @ac-7', () => {
  const { mockupTexts } = require(MOCKUP);
  const html = armar(CON_FILTRO());
  assert.match(html, /<div class="existing"><h2 class="heading">/);
  const atenuado = regla(html, '.existing') || '';
  assert.match(atenuado, /opacity:\s*0\.78/);
  assert.doesNotMatch(atenuado, /color:/, 'el texto conserva su color: se lee');
  assert.match((html.match(/<header>([\s\S]*?)<\/header>/) || [])[1], /<i class="sw sw-old"><\/i>Lo que la pantalla ya tiene/);
  assert.ok(mockupTexts(html).some((t) => t.text === 'Facturas'), 'lo existente se sigue comparando');
  const out = path.join(TMP, 't36', 'mal.html');
  const r = renderModelo({ title: 'X', screens: [{ elements: [{ kind: 'text', text: 'Hola', existing: 'si' }] }] }, out);
  assert.strictEqual(r.rc, 2, r.all);
  assert.match(r.err, /existing/);
  assert.ok(!fs.existsSync(out));
});

test('T37 Mockup_Check_AceptaLaNuevaYLaVieja @story-8.129 @ac-8', () => {
  const nueva = path.join(TMP, 't37', 'nueva.html');
  assert.strictEqual(renderModelo(CON_FILTRO(), nueva).rc, 0);
  assert.strictEqual(run(['check', nueva]).rc, 0, run(['check', nueva]).all);
  // el formato anterior: sin la cabecera nueva, con la casilla de antes
  const { CSP, GENERATOR } = require(MOCKUP);
  const vieja = path.join(TMP, 't37', 'vieja.html');
  escribir(vieja, [
    '<!doctype html>', '<html lang="es"><head><meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${CSP}">`, `<meta name="generator" content="${GENERATOR}">`,
    '<title>Maqueta — Vieja</title></head><body>',
    '<header><h1>Vieja</h1><p>Maqueta de la pantalla. Se mira y se aprueba con el plan.</p></header>',
    '<section class="screen" data-screen-index="0" data-screen-name="P">',
    '<div class="checkbox"><span class="box"></span><span class="t" data-mockup-text="Pagada" data-kind="checkbox" data-screen="0">Pagada</span></div>',
    '</section></body></html>', '',
  ].join('\n'));
  const r = run(['check', vieja]);
  assert.strictEqual(r.rc, 0, r.all);
});

test('T38 Mockup_Comparacion_LeyendaYRotulosContraLaPantalla @story-8.129 @ac-9', () => {
  const { mockupTexts, compareWithScreens } = require(MOCKUP);
  const textos = mockupTexts(armar(CON_FILTRO()));
  const dir = fs.mkdtempSync(path.join(TMP, 't38-'));
  const bien = path.join(dir, 'Filtro.tsx');
  fs.writeFileSync(bien, [
    'export function Filtro() {', '  return (<div><h1>Facturas</h1>',
    '    <label><input type="checkbox" /> Mostrar anuladas</label>',
    '    <fieldset><legend>Estado de la factura</legend>',
    '      <label><input type="checkbox" /> Pendiente</label>', '      <label><input type="checkbox" /> Pagada</label>',
    '      <label title="Sólo para el administrador"><input type="checkbox" disabled /> Vencida</label>',
    '    </fieldset></div>);', '}', '',
  ].join('\n'));
  const ok = compareWithScreens({ texts: textos, screens: [{ rel: 'Filtro.tsx', abs: bien }], md: '' });
  assert.deepStrictEqual(ok.missing.map((t) => t.text), []);
  const mal = path.join(dir, 'FiltroMal.tsx');
  fs.writeFileSync(mal, fs.readFileSync(bien, 'utf8').replace('<legend>Estado de la factura</legend>', '').replace(' Pagada</label>', ' Cobrada</label>'));
  const faltan = compareWithScreens({ texts: textos, screens: [{ rel: 'FiltroMal.tsx', abs: mal }], md: '' }).missing.map((t) => t.text);
  assert.ok(faltan.includes('Estado de la factura'), faltan.join(' | '));
  assert.ok(faltan.includes('Pagada'), faltan.join(' | '));
});

test('T39 Mockup_Schema_ExplicaLosCamposNuevos @story-8.129 @ac-10', () => {
  const r = run(['schema']);
  assert.strictEqual(r.rc, 0, r.all);
  for (const w of ['checked', 'disabled', 'title', 'group', 'legend', 'existing', 'zone', 'variants', 'summary', '"chat"', 'Es un boceto']) assert.ok(r.out.includes(w), w);
  const demo = path.join(TMP, 't39', 'demo.html');
  assert.strictEqual(run(['demo', '--out', demo]).rc, 0);
  assert.strictEqual(run(['check', demo]).rc, 0);
});

test('T41 Mockup_Casilla_ValueViejo_SeTomaComoChecked @story-8.129 @ac-12', () => {
  const out = path.join(TMP, 't41', 'vieja.html');
  const m = { title: 'X', screens: [{ elements: [{ kind: 'checkbox', label: 'Pendiente', value: true }, { kind: 'checkbox', label: 'Pagada', value: false }] }] };
  const r = renderModelo(m, out);
  assert.strictEqual(r.rc, 0, r.all);
  const html = fs.readFileSync(out, 'utf8');
  assert.match(html, /<span class="cb-mark on">x<\/span>[^\n]*Pendiente/);
  assert.match(html, /<span class="cb-mark"><\/span>[^\n]*Pagada/);
  assert.match(r.err, /usá checked/);
  const enGrupo = path.join(TMP, 't41', 'grupo.html');
  const g = { title: 'X', screens: [{ elements: [{ kind: 'group', legend: 'Estado', items: [{ label: 'Anulada', value: true }] }] }] };
  const rg = renderModelo(g, enGrupo);
  assert.strictEqual(rg.rc, 0, rg.all);
  assert.match(fs.readFileSync(enGrupo, 'utf8'), /<span class="cb-mark on">x<\/span>[^\n]*Anulada/);
  assert.match(rg.err, /usá checked/);
  // con `checked` y `value` juntos gana `checked`, y el aviso dice lo que se dibujó
  const mk = require(MOCKUP);
  const avisos = mk.modelWarnings({ screens: [{ elements: [{ kind: 'checkbox', label: 'Pagada', checked: false, value: true }] }] });
  assert.strictEqual(avisos.length, 1);
  assert.match(avisos[0], /`checked: false`/);
});

test('T42 Mockup_Check_MaquetaConValueNoSeCae @story-8.129 @ac-12', () => {
  const out = path.join(TMP, 't42', 'vieja.html');
  assert.strictEqual(renderModelo({ title: 'X', screens: [{ elements: [{ kind: 'checkbox', label: 'Pendiente', value: true }] }] }, out).rc, 0);
  const r = run(['check', out]);
  assert.strictEqual(r.rc, 0, r.all);
});

test('T43 Mockup_Comparacion_TitleComoAtributoYAviso @story-8.129 @ac-13', () => {
  const mk = require(MOCKUP);
  const html = armar(CON_FILTRO());
  const textos = mk.mockupTexts(html);
  const dir = fs.mkdtempSync(path.join(TMP, 't43-'));
  const base = [
    'export function Filtro() {', '  return (<div><h1>Facturas</h1><label><input type="checkbox" /> Mostrar anuladas</label>',
    '    <fieldset><legend>Estado de la factura</legend><label><input type="checkbox" /> Pendiente</label>',
    '      <label><input type="checkbox" /> Pagada</label>', '      <label TITULO><input type="checkbox" disabled /> Vencida</label>',
    '    </fieldset></div>);', '}', '',
  ].join('\n');
  const con = path.join(dir, 'Con.tsx');
  fs.writeFileSync(con, base.replace('TITULO', 'title={\'Sólo para el administrador\'}'));
  const a = mk.compareWithScreens({ texts: textos, screens: [{ rel: 'Con.tsx', abs: con }], md: '' });
  assert.deepStrictEqual(a.warnings, []);
  assert.deepStrictEqual(a.missing, []);
  const sin = path.join(dir, 'Sin.tsx');
  fs.writeFileSync(sin, base.replace(' TITULO', ''));
  const b = mk.compareWithScreens({ texts: textos, screens: [{ rel: 'Sin.tsx', abs: sin }], md: '' });
  assert.deepStrictEqual(b.missing, [], 'el title no es un faltante');
  assert.deepStrictEqual(b.warnings.map((t) => t.text), ['Sólo para el administrador']);
  // la capa 10 de qa-guide.js --check lo anota como nota, sin problema
  const qaDir = path.join(dir, 'qa');
  fs.mkdirSync(qaDir);
  const mockupPath = path.join(qaDir, '1.3-mockup.html');
  fs.writeFileSync(mockupPath, html);
  const sha = mk.mockupHash(html);
  mk.writeApproval({ approvalPath: path.join(qaDir, '1.3-mockup-approval.json'), mockupPath, story: '1.3', sha256: sha, approvedAt: '2026-10-25T00:00:00Z' });
  fs.writeFileSync(path.join(qaDir, '1.3-legibilidad-ui.md'), 'veredicto: OK\nmockup: 1.3-mockup.html\n');
  const { mockupLayers } = require(path.join(SK, 'qa-guide.js'));
  const capa = mockupLayers({ qaDir, qk: '1.3', mockupSha: sha, screens: [{ rel: 'Sin.tsx', abs: sin }] });
  assert.deepStrictEqual(capa.problems, []);
  assert.ok(capa.notes.some((n) => /Sólo para el administrador/.test(n)), capa.notes.join(' | '));
  // un mensaje con las mismas palabras que el motivo, después de la casilla, se sigue comparando: si falta, es faltante
  const mismoTexto = armar({ title: 'X', screens: [{ name: 'Facturas', elements: [
    { kind: 'checkbox', label: 'Pendiente', disabled: true, title: 'Sólo para el administrador' },
    { kind: 'message', text: 'Sólo para el administrador' },
  ] }] });
  const solo = path.join(dir, 'Solo.tsx');
  fs.writeFileSync(solo, 'export function F() { return (<label><input type="checkbox" disabled /> Pendiente</label>); }\n');
  const c = mk.compareWithScreens({ texts: mk.mockupTexts(mismoTexto), screens: [{ rel: 'Solo.tsx', abs: solo }], md: '' });
  assert.deepStrictEqual(c.missing.map((t) => t.text), ['Sólo para el administrador'], 'el mensaje que falta es faltante');
  assert.deepStrictEqual(c.warnings.map((t) => t.text), ['Sólo para el administrador']);
});

// Una ventana con lista a la izquierda y conversación a la derecha sobre un chat que ya existe, con sus casos de falla.
// El modelo viejo y el nuevo describen la misma pantalla: el viejo, con un caso por pantalla entera; el nuevo, con zonas
// y variantes. Inventado a propósito (cuentas de un cliente).
const CUENTAS_VIEJO = () => ({
  storyId: '9.9', title: 'Otras cuentas en una ventana aparte', screens: [
    { name: 'Chat del asistente', state: 'con 2 otras cuentas', file: 'src/components/Chat.tsx', elements: [
      { kind: 'box', text: 'Chat de la cuenta actual (como hoy)' }, { kind: 'button', text: 'Ver otras cuentas (2)' }] },
    { name: 'Chat del asistente', state: 'sin otras cuentas, o la lista falló', elements: [{ kind: 'box', text: 'Chat como hoy, sin el botón' }] },
    { name: 'Otras cuentas', state: 'abierta, primera cuenta elegida', presentation: 'layer', over: 'Chat del asistente', trigger: 'Ver otras cuentas (2)', file: 'src/components/OtrasCuentas.tsx', elements: [
      { kind: 'heading', text: 'Otras cuentas de Cliente A' }, { kind: 'button', text: 'X' },
      { kind: 'list', items: ['Tarjeta — Activa (elegida)', 'Cuenta B — Finalizada'] },
      { kind: 'box', text: 'Conversación de sólo lectura: salientes a la derecha, del cliente a la izquierda' }] },
    { name: 'Otras cuentas', state: 'cargando la cuenta elegida', presentation: 'layer', over: 'Chat del asistente', trigger: 'Ver otras cuentas (2)', elements: [{ kind: 'text', text: 'Cargando…' }] },
    { name: 'Otras cuentas', state: 'falló el pedido de la cuenta', presentation: 'layer', over: 'Chat del asistente', trigger: 'Ver otras cuentas (2)', elements: [
      { kind: 'message', tone: 'error', text: 'No se pudieron traer los mensajes de Cuenta B.' }, { kind: 'button', text: 'Reintentar' }] },
    { name: 'Otras cuentas', state: 'cuenta sin mensajes', presentation: 'layer', over: 'Chat del asistente', trigger: 'Ver otras cuentas (2)', elements: [{ kind: 'text', text: 'No hay mensajes en esta cuenta.' }] },
  ],
});
// los textos que daba el modelo viejo con el dibujo anterior: [texto, kind, pantalla]
const CUENTAS_TEXTOS_DE_ANTES = [
  ['Ver otras cuentas (2)', 'button', 0], ['Otras cuentas de Cliente A', 'heading', 2], ['X', 'button', 2],
  ['Tarjeta — Activa (elegida)', 'list', 2], ['Cuenta B — Finalizada', 'list', 2], ['Cargando…', 'text', 3],
  ['No se pudieron traer los mensajes de Cuenta B.', 'message', 4], ['Reintentar', 'button', 4],
  ['No hay mensajes en esta cuenta.', 'text', 5],
];
const CUENTAS_NUEVO = () => ({
  storyId: '9.9', title: 'Otras cuentas en una ventana aparte',
  summary: 'Al chat se le agrega un botón que abre una ventana con las otras cuentas del cliente: la lista a la izquierda y sus mensajes a la derecha.',
  screens: [
    { name: 'Chat del asistente', state: 'con 2 otras cuentas', file: 'src/components/Chat.tsx', elements: [
      { kind: 'button', text: 'Ver otras cuentas (2)', zone: 'top-end' },
      { kind: 'box', text: 'Chat de la cuenta actual (como hoy)', existing: true }],
    variants: [{ when: 'Si no hay otras cuentas, o la lista falló', note: 'El botón no aparece: el chat queda como hoy.' }] },
    { name: 'Otras cuentas', state: 'abierta, primera cuenta elegida', presentation: 'layer', over: 'Chat del asistente', trigger: 'Ver otras cuentas (2)', file: 'src/components/OtrasCuentas.tsx', elements: [
      { kind: 'heading', text: 'Otras cuentas de Cliente A', zone: 'top' }, { kind: 'button', text: 'X', zone: 'top-end' },
      { kind: 'list', items: ['Tarjeta — Activa (elegida)', 'Cuenta B — Finalizada'], zone: 'left' },
      { kind: 'box', text: 'Conversación de sólo lectura: salientes a la derecha, del cliente a la izquierda', zone: 'right' }],
    variants: [
      { when: 'Mientras carga la cuenta elegida', zone: 'right', elements: [{ kind: 'text', text: 'Cargando…' }] },
      { when: 'Si falla el pedido de la cuenta', zone: 'right', elements: [
        { kind: 'message', tone: 'error', text: 'No se pudieron traer los mensajes de Cuenta B.' }, { kind: 'button', text: 'Reintentar' }] },
      { when: 'Si la cuenta no tiene mensajes', zone: 'right', elements: [{ kind: 'text', text: 'No hay mensajes en esta cuenta.' }] }] },
  ],
});
const textosDe = (html) => require(MOCKUP).mockupTexts(html).map((t) => [t.text, t.kind, t.screen]);
const seccion = (html, i) => (html.match(new RegExp(`<section[^>]*data-screen-index="${i}"[\\s\\S]*?</section>`)) || [''])[0];

test('T44 Mockup_Zonas_CadaElementoEnSuLugar', () => {
  const html = armar(CUENTAS_NUEVO());
  const capa = seccion(html, 1);
  const izq = capa.indexOf('class="zone zone-left"'); const der = capa.indexOf('class="zone zone-right"');
  assert.ok(izq > 0 && der > izq, 'la izquierda y la derecha, en una fila');
  assert.match(capa.slice(izq, der), /Tarjeta — Activa/, 'la lista va a la izquierda');
  assert.match(capa.slice(der), /Conversación de sólo lectura/, 'la conversación va a la derecha');
  assert.match(capa, /class="zone zone-top-end">[\s\S]*?data-mockup-text="X"/, 'la X arriba a la derecha');
  assert.match(regla(html, '.zone-middle') || '', /display:\s*flex/);
  // sin zonas, la columna de siempre
  assert.doesNotMatch(armar(MODELO()), /class="zone /);
  const out = path.join(TMP, 't44', 'mal.html');
  const r = renderModelo({ title: 'X', screens: [{ elements: [{ kind: 'text', text: 'Hola', zone: 'arriba' }] }] }, out);
  assert.strictEqual(r.rc, 2, r.all);
  assert.match(r.err, /zone/);
  assert.ok(!fs.existsSync(out));
});

test('T45 Mockup_LoNuevo_SeMarcaSoloSiHayExistente', () => {
  const html = armar(CUENTAS_NUEVO());
  const chat = seccion(html, 0);
  // lo nuevo va con fondo y borde de zona, sin una etiqueta dibujada encima del contenido
  assert.match(chat, /<div class="new"><span class="opens"><span class="button trigger">/, 'el botón nuevo, marcado');
  assert.doesNotMatch(html, /class="new-tag"/, 'ninguna etiqueta encima');
  assert.match(regla(html, '.new') || '', /background/);
  assert.match(chat, /<div class="existing">/, 'el chat de hoy, en gris');
  assert.match(seccion(html, 1), /<span class="screen-new">Todo nuevo<\/span>/, 'la ventana entera es nueva: una sola marca');
  assert.doesNotMatch(seccion(html, 1), /class="new-tag"/, 'sin una marca por elemento');
  // violeta: un color que ninguna pantalla de chat usa, para que la marca no se confunda con el contenido
  assert.match(regla(html, '.new') || '', /#6d28d9/);
  assert.ok(!textosDe(html).some(([t]) => t === 'Nuevo'), 'la marca no se compara');
  // sin ningún existente no se sabe qué es nuevo: no se marca nada
  assert.doesNotMatch(armar(MODELO()), /Nuevo</);
});

test('T46 Mockup_Variantes_MiniaturasQueSeComparan', () => {
  const html = armar(CUENTAS_NUEVO());
  const capa = seccion(html, 1);
  assert.strictEqual((capa.match(/class="variant"/g) || []).length, 3);
  assert.match(capa, /<p class="variant-when">Si falla el pedido de la cuenta <span class="variant-zone">· cambia sólo la parte de la derecha<\/span><\/p>/);
  assert.match(seccion(html, 0), /<p class="variant-note">El botón no aparece&#58; el chat queda como hoy.<\/p>/);
  assert.ok(textosDe(html).some(([t, k, i]) => t === 'Reintentar' && k === 'button' && i === 1), 'el texto de una variante se compara, con su pantalla');
  const malos = [
    [{ variants: [{ zone: 'right', elements: [{ kind: 'text', text: 'Hola' }] }] }, /when/],
    [{ variants: [{ when: 'Si falla' }] }, /elements.*note|note.*elements/],
    [{ variants: [{ when: 'Si falla', zone: 'costado', note: 'x y z' }] }, /zone/],
    [{ variants: [{ when: 'Si falla', elements: [{ kind: 'text', text: 'lorem ipsum' }] }] }, /relleno/],
    [{ variants: 'no' }, /variants/],
  ];
  malos.forEach(([extra, re], n) => {
    const out = path.join(TMP, 't46', `mal-${n}.html`);
    const r = renderModelo({ title: 'X', screens: [{ name: 'P', elements: [{ kind: 'text', text: 'Hola' }], ...extra }] }, out);
    assert.strictEqual(r.rc, 2, `${n}: ${r.all}`);
    assert.match(r.err, re, String(n));
    assert.ok(!fs.existsSync(out));
  });
});

test('T47 Mockup_Ventana_SobreSuPantallaEnUnaFigura', () => {
  const html = armar(CUENTAS_NUEVO());
  const capa = seccion(html, 1);
  assert.match(capa, /<p class="layer-how">Se abre al tocar «Ver otras cuentas &#40;2&#41;» en «Chat del asistente».<\/p>/);
  assert.match(capa, /<div class="layer-under" aria-hidden="true">[\s\S]*Chat de la cuenta actual/, 'la pantalla de abajo, detrás');
  // el botón que la abre se marca en su pantalla, donde se ve; la copia de abajo es sólo contexto, sin marca
  assert.match(seccion(html, 0), /<span class="opens"><span class="button trigger"><span class="t"[^>]*>Ver otras cuentas &#40;2&#41;<\/span><\/span><span class="open-tag">abre ventana ↓<\/span><\/span>/);
  assert.doesNotMatch(capa, /class="button trigger"/);
  assert.match(regla(html, '.layer-under') || '', /blur/);
  assert.strictEqual((html.match(/Se abre al tocar/g) || []).length, 1, 'la frase va una sola vez');
  // la copia de abajo no se compara dos veces: el botón sigue siendo de su pantalla
  assert.deepStrictEqual(textosDe(html).filter(([t]) => t === 'Ver otras cuentas (2)'), [['Ver otras cuentas (2)', 'button', 0]]);
});

test('T48 Mockup_FraseArribaYArchivosAlPie', () => {
  const html = armar(CUENTAS_NUEVO());
  const header = (html.match(/<header>([\s\S]*?)<\/header>/) || [])[1] || '';
  assert.match(header, /<p class="summary">Al chat se le agrega un botón/);
  assert.doesNotMatch(header, /\.tsx/);
  assert.doesNotMatch(header, /Se aprueba antes de construir/, 'la línea para el programador va al pie');
  // un modo de trabajo puede no traer plan: la maqueta no dice que se aprueba con él
  assert.match(html.split('<footer')[1] || '', /Maqueta de la pantalla — story 9\.9\. Se aprueba antes de construir/);
  assert.doesNotMatch(html.split('<footer')[0], /src\/components/, 'ningún archivo antes del pie');
  assert.match(html, /<footer class="dev-notes"><p>Para el programador, los archivos de cada pantalla:<\/p><ul><li>Chat del asistente: src\/components\/Chat.tsx<\/li>/);
  assert.ok(!textosDe(html).some(([t]) => /Al chat se le agrega/.test(t)), 'la frase no se compara');
  const out = path.join(TMP, 't48', 'mal.html');
  const r = renderModelo({ title: 'X', summary: 3, screens: [{ elements: [{ kind: 'text', text: 'Hola' }] }] }, out);
  assert.strictEqual(r.rc, 2, r.all);
  assert.match(r.err, /summary/);
});

test('T49 Mockup_ModeloViejo_MismosTextosYCasosRepetidosComoVariantes', () => {
  const out = path.join(TMP, 't49', 'vieja.html');
  assert.strictEqual(renderModelo(CUENTAS_VIEJO(), out).rc, 0);
  assert.strictEqual(run(['check', out]).rc, 0, run(['check', out]).all);
  const html = fs.readFileSync(out, 'utf8');
  assert.deepStrictEqual(textosDe(html), CUENTAS_TEXTOS_DE_ANTES, 'el modelo viejo compara lo mismo que antes');
  // un caso que repite el nombre de una pantalla anterior va como variante chica, sin otro fondo oscuro
  assert.match(seccion(html, 3), /<section class="screen repeat" data-screen-index="3" data-screen-name="Otras cuentas" data-presentation="layer">/);
  assert.doesNotMatch(seccion(html, 3), /layer-backdrop/);
  assert.match(seccion(html, 3), /Otro caso de «Otras cuentas»/);
  assert.strictEqual((html.match(/class="layer-backdrop"/g) || []).length, 1, 'un solo fondo oscuro');
});

test('T50 Mockup_ElNuevoYElViejo_ComparanLosMismosTextos', () => {
  const nuevo = path.join(TMP, 't50', 'nueva.html');
  assert.strictEqual(renderModelo(CUENTAS_NUEVO(), nuevo).rc, 0);
  assert.strictEqual(run(['check', nuevo]).rc, 0, run(['check', nuevo]).all);
  const solo = (l) => l.map(([t, k]) => `${k}:${t}`).sort();
  assert.deepStrictEqual(solo(textosDe(fs.readFileSync(nuevo, 'utf8'))), solo(CUENTAS_TEXTOS_DE_ANTES));
});

test('T51 Mockup_ChatDeEjemplo_IlustrativoYSinComparar', () => {
  const m = { title: 'X', screens: [{ name: 'P', elements: [
    { kind: 'heading', text: 'Mensajes de la cuenta' },
    { kind: 'chat', messages: [
      { divider: 'Gestión del 12/10' },
      { from: 'us', who: 'Operador 1', text: 'Hola, le escribimos por su cuenta.' },
      { from: 'them', text: 'Mañana pago.' },
    ] },
  ] }] };
  const out = path.join(TMP, 't51', 'chat.html');
  const r = renderModelo(m, out);
  assert.strictEqual(r.rc, 0, r.all);
  const html = fs.readFileSync(out, 'utf8');
  assert.match(html, /<div class="chat" data-illustrative="true"><p class="chat-caption">Mensajes de ejemplo, para ilustrar: no son los de la pantalla real<\/p>/);
  assert.match(html, /<div class="bubble bubble-us"><span class="bubble-who">Operador 1<\/span>Hola, le escribimos por su cuenta.<\/div>/);
  assert.match(html, /<div class="bubble bubble-them">Mañana pago.<\/div>/);
  assert.match(html, /<div class="chat-divider">Gestión del 12\/10<\/div>/);
  assert.deepStrictEqual(textosDe(html), [['Mensajes de la cuenta', 'heading', 0]], 'los mensajes de ejemplo no se comparan');
  assert.strictEqual(run(['check', out]).rc, 0, run(['check', out]).all);
  const malos = [
    [{ kind: 'chat' }, /messages/],
    [{ kind: 'chat', messages: [] }, /messages/],
    [{ kind: 'chat', messages: [{ from: 'ellos', text: 'Hola' }] }, /from/],
    [{ kind: 'chat', messages: [{ from: 'us' }] }, /text/],
  ];
  malos.forEach(([el, re], n) => {
    const o = path.join(TMP, 't51', `mal-${n}.html`);
    const rr = renderModelo({ title: 'X', screens: [{ elements: [el] }] }, o);
    assert.strictEqual(rr.rc, 2, `${n}: ${rr.all}`);
    assert.match(rr.err, re, String(n));
    assert.ok(!fs.existsSync(o));
  });
});

test('T52 Mockup_PareceLaPantalla_ElegidoIconoYMiniaturaDeLaZona', () => {
  const m = CUENTAS_NUEVO();
  m.screens[1].elements[2] = { kind: 'list', items: ['Tarjeta — Activa', 'Cuenta B — Finalizada'], selected: 'Tarjeta — Activa', zone: 'left' };
  const html = armar(m);
  const capa = seccion(html, 1);
  assert.match(capa, /<li class="selected"><span class="t" data-mockup-text="Tarjeta — Activa"/, 'el renglón elegido se dibuja elegido');
  assert.match(capa, /<li><span class="t" data-mockup-text="Cuenta B — Finalizada"/);
  assert.match(capa, /<span class="button icon"><span class="t" data-mockup-text="X"/, 'la X de cerrar, como ícono');
  // el caso que cambia la derecha se dibuja dentro de una miniatura de la derecha
  assert.match(capa, /<div class="variant-zone-preview preview-right"><div class="message tone-error">/);
  assert.match(regla(html, '.variant-zone-preview') || '', /min-height/);
  // sin barra de ventana: el nombre de la pantalla va una sola vez, en su rótulo
  assert.doesNotMatch(html, /frame-bar/);
  const out = path.join(TMP, 't52', 'mal.html');
  const r = renderModelo({ title: 'X', screens: [{ elements: [{ kind: 'list', items: ['A', 'B'], selected: 'C' }] }] }, out);
  assert.strictEqual(r.rc, 2, r.all);
  assert.match(r.err, /selected/);
  assert.ok(!fs.existsSync(out));
});

// ── La maqueta mirada con un navegador (mockup.js shots, lib/mockup-shots.js) ──
// Con el Playwright fijado del arnés (scripts/lib/pinned-playwright.js); sin él se saltea con constancia, salvo con la
// llave exigente (E2E_REQUIRED=1), que lo hace fallar.
const SHOTS = require(path.join(SK, 'lib', 'mockup-shots.js'));
const PINNED_PW = require(path.join(SK, '..', '..', '..', 'scripts', 'lib', 'pinned-playwright.js'));
const PW = PINNED_PW.load();
const SIN_NAVEGADOR = process.env.E2E_REQUIRED === '1' ? false : (!PW && PINNED_PW.locate().why);
const maquetaDe = (nombre, model) => {
  const f = path.join(TMP, `${nombre}-mockup.html`);
  fs.writeFileSync(f, require(MOCKUP).renderMockup(model));
  return f;
};

// Shots_DemoSeLeeBien
// 🔴 Falla con: la marca «Nuevo» dibujada encima del contenido y la tabla metida debajo de la zona de la derecha.
test('T52 Shots_DemoSeLeeBien: la maqueta de ejemplo se lee bien a 1440 y a 390 px, con sus dos capturas e informe', { skip: SIN_NAVEGADOR, timeout: 120000 }, async () => {
  const f = maquetaDe('demo', JSON.parse(JSON.stringify(require(MOCKUP).DEMO)));
  const r = await SHOTS.revisar({ mockupPath: f, pw: PW });
  assert.ok(!r.error, r.error);
  assert.deepStrictEqual(r.findings, [], JSON.stringify(r.findings, null, 1));
  for (const w of SHOTS.WIDTHS) assert.ok(fs.statSync(r.shots[w]).size > 1000, `la captura de ${w}`);
  const informe = JSON.parse(fs.readFileSync(r.report, 'utf8'));
  assert.strictEqual(informe.sha256, require(MOCKUP).mockupHash(fs.readFileSync(f, 'utf8')));
});

// Shots_PalabrasLargasYZonasAnchas_SeLeenBien
// 🔴 Falla con: el texto partido letra por letra en una zona angosta y las zonas lado a lado que no entran en 390 px.
test('T53 Shots_PalabrasLargasYZonasAnchas: palabras largas, una tabla ancha y tres zonas lado a lado se leen bien en los dos anchos', { skip: SIN_NAVEGADOR, timeout: 120000 }, async () => {
  const f = maquetaDe('anchas', {
    storyId: '1.2', title: 'Seguimiento de envíos', summary: 'La pantalla de seguimiento suma el detalle del envío.',
    screens: [{
      name: 'Seguimiento', elements: [
        { kind: 'heading', text: 'Envíos internacionales', zone: 'top', existing: true },
        { kind: 'button', text: 'Exportar planilla', zone: 'top-end' },
        { kind: 'list', items: ['Despachante', 'Transportista internacional', 'Responsabilidades'], zone: 'left', existing: true },
        { kind: 'table', columns: ['Número de seguimiento', 'Transportista', 'Fecha estimada', 'Estado'], rows: [['AB123456789CD', 'Transportes Internacionales', '12/11/2026', 'En tránsito']] },
        { kind: 'text', text: 'Comprobante: Internacionalización-de-procedimientos-administrativos' },
        { kind: 'box', text: 'Mapa del recorrido', zone: 'right' },
      ],
    }],
  });
  const r = await SHOTS.revisar({ mockupPath: f, pw: PW });
  assert.ok(!r.error, r.error);
  assert.deepStrictEqual(r.findings, [], JSON.stringify(r.findings, null, 1));
});

// Shots_LoQueSeLeeMal_LoEncuentra: el detector mismo, sobre un HTML hecho a mano con los tres problemas
test('T54 Shots_LoQueSeLeeMal_LoEncuentra: desborde, textos que se pisan y palabra partida', { skip: SIN_NAVEGADOR, timeout: 120000 }, async () => {
  const f = path.join(TMP, 'mal-mockup.html');
  fs.writeFileSync(f, '<!doctype html><html><body style="margin:0">'
    + '<div style="width:2000px">ancho</div>'
    + '<div style="position:relative"><p style="margin:0">Texto de abajo</p><span style="position:absolute;top:0;left:0">Encima</span></div>'
    + '<p style="width:30px;overflow-wrap:anywhere">Desafortunadamente</p>'
    + '<div aria-hidden="true" style="position:relative"><p style="margin:0">Detrás</p><span style="position:absolute;top:0;left:0">También</span></div>'
    + '</body></html>');
  const r = await SHOTS.revisar({ mockupPath: f, pw: PW });
  assert.ok(!r.error, r.error);
  const tipos = new Set(r.findings.map((x) => x.kind));
  for (const k of ['desborde', 'se pisan', 'palabra partida']) assert.ok(tipos.has(k), `${k}: ${JSON.stringify(r.findings)}`);
  assert.ok(!r.findings.some((x) => /Detrás|También/.test(x.what)), 'lo marcado aria-hidden no cuenta');
  assert.strictEqual(r.ok, false);
});

// Shots_LoQueSeLeeBien_NoLoMarca (pase adversarial): los cortes legítimos del navegador, el texto invisible y dos textos
// seguidos en el mismo renglón no son hallazgos; lo recortado dentro de un recuadro sí; y una carpeta con «#» se abre
test('T57 Shots_LoQueSeLeeBien_NoLoMarca: renglones partidos, invisibles, guion blando y URL no frenan; lo recortado sí', { skip: SIN_NAVEGADOR, timeout: 120000 }, async () => {
  const carpeta = path.join(TMP, 'con#raro%41');
  fs.mkdirSync(carpeta, { recursive: true });
  const bien = path.join(carpeta, 'bien-mockup.html');
  fs.writeFileSync(bien, '<!doctype html><html><body style="margin:0">'
    + '<p style="width:200px"><span>uno dos tres cuatro cinco seis siete ocho nueve diez once doce</span><b>fin</b></p>'
    + '<p style="width:45px">pala&shy;bra</p>'
    + '<p style="width:80px">https://acme.example/x?q=uno&amp;r=dos</p>'
    + '<div style="position:relative"><p style="margin:0">Visible</p><p style="margin:0;position:absolute;top:0;visibility:hidden">Oculto</p></div>'
    + '</body></html>');
  const r = await SHOTS.revisar({ mockupPath: bien, pw: PW });
  assert.ok(!r.error, r.error);
  assert.deepStrictEqual(r.findings, [], JSON.stringify(r.findings, null, 1));
  const recortado = path.join(TMP, 'recortado-mockup.html');
  fs.writeFileSync(recortado, '<!doctype html><html><body style="margin:0"><div style="overflow:hidden;width:300px"><div style="width:900px;white-space:nowrap">un renglón que no entra y queda cortado</div></div></body></html>');
  const c = await SHOTS.revisar({ mockupPath: recortado, pw: PW });
  assert.ok(c.findings.some((x) => x.kind === 'recortado'), JSON.stringify(c.findings));
});

// Shots_SinNavegador_NoDiceLimpio: sin Playwright ni Chrome no hay informe ni «sin hallazgos»
test('T55 Shots_SinNavegador_NoDiceLimpio: sin ningún navegador lo dice y no escribe informe; lo que no se pudo mirar sale 2', async () => {
  const f = maquetaDe('sinpw', JSON.parse(JSON.stringify(require(MOCKUP).DEMO)));
  const sin = await SHOTS.revisar({ mockupPath: f, env: { TYCON_PLAYWRIGHT: path.join(TMP, 'no-existe') }, chrome: null });
  assert.match(sin.error, /no hay navegador para mirarla: .*no-existe.*ni un Google Chrome que se pueda usar/);
  assert.ok(!('findings' in sin) && !fs.existsSync(SHOTS.shotsPaths(f).report), 'ni hallazgos ni informe');
  // un Chrome que está y no arranca: tampoco es «limpio»
  const roto = await SHOTS.revisar({ mockupPath: f, env: { TYCON_PLAYWRIGHT: path.join(TMP, 'no-existe') }, chrome: CHROME.load({ bin: process.execPath }) });
  assert.match(roto.error, /el navegador no pudo mirar la maqueta \(Chrome se cerró/);
  assert.ok(!fs.existsSync(SHOTS.shotsPaths(f).report), 'sin informe');
  const r = run(['shots', path.join(TMP, 'no-esta-mockup.html')]);
  assert.strictEqual(r.rc, 2, r.all);
  assert.match(r.err, /no la pude mirar/);
});

// 🔴 Falla con: el Chrome de la máquina usado también donde está el fijado, con otra versión en cada computadora
test('T66 Shots_ConElFijado_NoUsaElDeLaMaquina: con los dos, mira con el fijado', async () => {
  const f = maquetaDe('fijado', JSON.parse(JSON.stringify(require(MOCKUP).DEMO)));
  const fijado = path.join(TMP, 'playwright-de-juguete');
  escribir(path.join(fijado, 'package.json'), JSON.stringify({ name: 'playwright-core', version: '9.9.9', main: 'index.js' }));
  escribir(path.join(fijado, 'index.js'), "module.exports = { chromium: { launch: async () => { throw new Error('abrí el fijado'); } } };\n");
  const chrome = { chromium: { launch: async () => { throw new Error('abrí el de la máquina'); } } };
  const r = await SHOTS.revisar({ mockupPath: f, env: { TYCON_PLAYWRIGHT: fijado }, chrome });
  assert.match(r.error, /abrí el fijado/);
});

// Shots_SinPlaywright_ConElChromeDeLaMaquina: la casa de estas pruebas no tiene el Playwright fijado, como una máquina que
// se estrena en cada sesión
// 🔴 Falla con: «no hay navegador para mirarla» en una máquina que trae su Chrome.
const CHROME = require(path.join(SK, '..', '..', '..', 'scripts', 'lib', 'machine-chrome.js'));
test('T65 Shots_SinPlaywright_ConElChromeDeLaMaquina: la mira igual, sin instalar nada, y encuentra lo que se lee mal', { skip: !CHROME.find() && 'en esta máquina no hay un Google Chrome que se pueda usar', timeout: 120000 }, () => {
  const buena = maquetaDe('chrome', JSON.parse(JSON.stringify(require(MOCKUP).DEMO)));
  const r = run(['shots', buena], { env: { TYCON_PLAYWRIGHT: '' } });
  assert.strictEqual(r.rc, 0, r.all);
  const { report, shots } = SHOTS.shotsPaths(buena);
  assert.strictEqual(JSON.parse(fs.readFileSync(report, 'utf8')).sha256, require(MOCKUP).mockupHash(fs.readFileSync(buena, 'utf8')));
  for (const w of SHOTS.WIDTHS) assert.ok(fs.statSync(shots[w]).size > 1000, `la captura de ${w}`);
  const mala = path.join(TMP, 'chrome-mal-mockup.html');
  fs.writeFileSync(mala, '<!doctype html><html><body style="margin:0"><div style="width:2000px">ancho</div>'
    + '<div style="position:relative"><p style="margin:0">Texto de abajo</p><span style="position:absolute;top:0;left:0">Encima</span></div>'
    + '<p style="width:30px;overflow-wrap:anywhere">Desafortunadamente</p></body></html>');
  const m = run(['shots', mala], { env: { TYCON_PLAYWRIGHT: '' } });
  assert.strictEqual(m.rc, 1, m.all);
  assert.deepStrictEqual([...new Set(JSON.parse(m.out).findings.map((x) => x.kind))].sort(), ['desborde', 'palabra partida', 'se pisan']);
});

// Revision_FrenoDeLaAprobacion: lo que mira «Aprobar el plan» antes de pedir la aprobación de la maqueta
test('T56Revision_FrenoDeLaAprobacion: sin informe, de otra versión o con hallazgos frena; limpio y de esta versión, no', () => {
  const f = maquetaDe('freno', JSON.parse(JSON.stringify(require(MOCKUP).DEMO)));
  const html = fs.readFileSync(f, 'utf8');
  const sha = require(MOCKUP).mockupHash(html);
  const { report, shots } = SHOTS.shotsPaths(f);
  const p = () => SHOTS.problemaDeLaRevision({ mockupPath: f, html, mockupJs: MOCKUP });
  assert.match(p().motivo, /nadie la miró con un navegador/);
  assert.match(p().extra.join('\n'), /mockup\.js shots /);
  SHOTS.escribirInforme({ report, file: path.basename(f), sha256: 'b'.repeat(64), shots, findings: [] });
  assert.match(p().motivo, /cambió después de su revisión/);
  SHOTS.escribirInforme({ report, file: path.basename(f), sha256: sha, shots, findings: [{ width: 390, kind: 'se pisan', what: '«a» y «b»' }] });
  assert.match(p().motivo, /no se lee bien en el navegador \(1 hallazgo/);
  assert.match(p().extra.join('\n'), /a 390 px, se pisan/);
  SHOTS.escribirInforme({ report, file: path.basename(f), sha256: sha, shots, findings: [] });
  assert.strictEqual(p(), null);
});

// ── Datos de ejemplo y lo que queda bajo una capa (filas 103 y 107 de la cola de la coordinadora) ──────────────────────

// Mockup_DatoDeEjemplo_NoSeCompara: un texto con datos de ejemplo («v13, de un usuario, a las 15:42») no se puede
// reproducir en la pantalla sin falsear la base o el reloj. Con `example: true` la maqueta lo dibuja marcado como ejemplo
// y no lo compara; lo demás se compara como siempre
test('T58 Mockup_DatoDeEjemplo_NoSeCompara: con example: true se dibuja como dato de ejemplo y no se compara con la pantalla', () => {
  const MK = require(MOCKUP);
  const m = CON_FILTRO();
  m.screens[0].elements.push({ kind: 'text', text: 'Versión 13, de un usuario de prueba, ayer', example: true });
  assert.deepStrictEqual(MK.validateModel(m), []);
  const html = armar(m);
  assert.match(html, /<div class="example"><p class="text">Versión 13, de un usuario de prueba, ayer<\/p><span class="example-note">dato de ejemplo<\/span><\/div>/);
  const textos = MK.mockupTexts(html).map((t) => t.text);
  assert.ok(!textos.includes('Versión 13, de un usuario de prueba, ayer'), 'el dato de ejemplo no se compara');
  assert.ok(textos.includes('Facturas'), 'lo demás se compara');
  // un dato de ejemplo no es relleno: no se rechaza por «texto de ejemplo»
  const relleno = CON_FILTRO();
  relleno.screens[0].elements.push({ kind: 'text', text: 'Texto de ejemplo', example: true });
  assert.deepStrictEqual(MK.validateModel(relleno), []);
  // example es true o false
  const malo = CON_FILTRO();
  malo.screens[0].elements.push({ kind: 'text', text: 'Otra cosa', example: 'sí' });
  assert.ok(MK.validateModel(malo).some((p) => /`example` tiene que ser true o false/.test(p)), JSON.stringify(MK.validateModel(malo)));
  // el esquema lo explica
  const esquema = spawnSync(process.execPath, [MOCKUP, 'schema'], { encoding: 'utf8' }).stdout;
  assert.match(esquema, /- "example": true, en un text o un message, lo marca como dato de ejemplo/);
  // su estilo va también en una maqueta sin capas
  assert.match(html, /\.example \{ outline: 1px dashed/);
  assert.match(html, /\.example-note \{/);
});

// Mockup_DatoDeEjemplo_SinSacarTextosReales (pase adversarial): la marca va sólo donde todo lo que se compara es el dato
// (text y message); en una tabla, un campo, un grupo, una casilla o un botón sacaría columnas y rótulos reales. Una
// pantalla toda de ejemplo no se compararía con nada. Sin ningún example, la maqueta sale igual que antes (su huella no
// cambia), y la marca de ejemplo convive con la de lo existente y la de lo nuevo
test('T60 Mockup_DatoDeEjemplo_SinSacarTextosReales: sólo en text y message, nunca toda una pantalla, sin cambiar la huella de las otras', () => {
  const MK = require(MOCKUP);
  for (const el of [
    { kind: 'table', columns: ['Número', 'Fecha de emisión'], example: true },
    { kind: 'field', label: 'CUIT del cliente', value: '20-12345678-9', example: true },
    { kind: 'group', legend: 'Estado de la factura', items: [{ label: 'Pendiente' }], example: true },
    { kind: 'checkbox', label: 'Mostrar anuladas', example: true },
    { kind: 'button', text: 'Pagar seleccionadas', example: true },
    { kind: 'heading', text: 'Detalle', example: true },
  ]) {
    const m = CON_FILTRO();
    m.screens[0].elements.push(el);
    assert.ok(MK.validateModel(m).some((p) => /\`example\` va sólo en un text o un message/.test(p)), `${el.kind}: ${JSON.stringify(MK.validateModel(m))}`);
  }
  const toda = { storyId: '1.3', title: 'x', screens: [{ name: 'Versiones', elements: [{ kind: 'text', text: 'Versión 13, ayer', example: true }, { kind: 'message', text: 'Guardado por un usuario de prueba', example: true }] }] };
  assert.ok(MK.validateModel(toda).some((p) => /todos sus elementos son datos de ejemplo/.test(p)), JSON.stringify(MK.validateModel(toda)));
  // sin ningún example, ni el estilo del ejemplo: una maqueta (con capa o sin ella) sale como antes
  const demo = MK.renderMockup(JSON.parse(JSON.stringify(MK.DEMO)));
  assert.doesNotMatch(demo, /\.example/);
  assert.doesNotMatch(armar(CON_FILTRO()), /\.example/);
  // con lo existente: el dato de ejemplo nuevo va con la marca de lo nuevo, y el existente, atenuado
  const mezcla = CON_FILTRO();
  mezcla.screens[0].elements.push({ kind: 'text', text: 'Versión 13, ayer', example: true }, { kind: 'text', text: 'Versión 12, antes de ayer', example: true, existing: true });
  const h = armar(mezcla);
  assert.match(h, /<div class="new"><div class="example"><p class="text">Versión 13, ayer<\/p>/);
  assert.match(h, /<div class="existing"><div class="example"><p class="text">Versión 12, antes de ayer<\/p>/);
});

// Shots_BajoUnaCapa_NoCuenta: lo que queda debajo de una capa (una ventana, un diálogo) no se lee y no es un hallazgo,
// aunque no esté marcado aria-hidden; sin la capa, lo mismo sí cuenta
test('T59 Shots_BajoUnaCapa_NoCuenta: lo tapado por una capa que no lo contiene no cuenta; sin la capa, sí', { skip: SIN_NAVEGADOR, timeout: 120000 }, async () => {
  const fondo = '<div style="position:relative;width:380px"><p style="margin:0">Fondo uno</p><span style="position:absolute;top:0;left:0">Fondo dos</span>'
    + '<div style="overflow:hidden;width:120px"><div style="width:600px;white-space:nowrap">un renglón de fondo que no entra</div></div></div>';
  const capa = '<div role="dialog" style="position:absolute;inset:0;background:rgba(29,36,51,.55)"><p style="margin:40px 0 0">La ventana</p></div>';
  const con = path.join(TMP, 'capa-mockup.html');
  fs.writeFileSync(con, `<!doctype html><html><body style="margin:0"><div style="position:relative">${fondo}${capa}</div></body></html>`);
  const r = await SHOTS.revisar({ mockupPath: con, pw: PW });
  assert.ok(!r.error, r.error);
  assert.deepStrictEqual(r.findings, [], JSON.stringify(r.findings, null, 1));
  const sin = path.join(TMP, 'sin-capa-mockup.html');
  fs.writeFileSync(sin, `<!doctype html><html><body style="margin:0"><div style="position:relative">${fondo}</div></body></html>`);
  const s = await SHOTS.revisar({ mockupPath: sin, pw: PW });
  const tipos = new Set(s.findings.map((x) => x.kind));
  assert.ok(tipos.has('se pisan') && tipos.has('recortado'), JSON.stringify(s.findings));
});

// Shots_LoQueSeVeEncimaDeUnaCapa_Cuenta (pase adversarial): tapa lo que se dibuja encima, no la caja de cualquier capa.
// Una capa invisible no tapa nada; con dos capas encimadas, lo de la de arriba se ve y cuenta; y lo que se dibuja por
// encima de una capa también
test('T61 Shots_LoQueSeVeEncimaDeUnaCapa_Cuenta: capa invisible, dos capas encimadas y lo dibujado encima siguen contando', { skip: SIN_NAVEGADOR, timeout: 120000 }, async () => {
  const pisados = (txt) => `<div style="position:relative;width:300px"><p style="margin:0">${txt} uno</p><span style="position:absolute;top:0;left:0">${txt} dos</span></div>`;
  const casos = {
    invisible: `${pisados('Fondo')}<div role="dialog" style="position:fixed;inset:0;opacity:0"><p>Cerrada</p></div>`,
    oculta: `${pisados('Fondo')}<div role="dialog" style="position:fixed;inset:0;visibility:hidden"><p>Cerrada</p></div>`,
    encimadas: `<div role="dialog" style="position:fixed;inset:0;background:#fff"><p>La ventana de abajo</p></div><div role="dialog" style="position:fixed;top:20px;left:20px;width:400px;height:200px;background:#fff">${pisados('Arriba')}</div>`,
    encima: `<div style="position:relative"><div class="layer-backdrop" style="position:absolute;inset:0;z-index:1;background:rgba(0,0,0,.3)"></div><div style="position:relative;z-index:2">${pisados('Encima')}</div></div>`,
  };
  for (const [nombre, cuerpo] of Object.entries(casos)) {
    const f = path.join(TMP, `capa-${nombre}-mockup.html`);
    fs.writeFileSync(f, `<!doctype html><html><body style="margin:0;min-height:300px">${cuerpo}</body></html>`);
    const r = await SHOTS.revisar({ mockupPath: f, pw: PW });
    assert.ok(!r.error, r.error);
    assert.ok(r.findings.some((x) => x.kind === 'se pisan'), `${nombre}: ${JSON.stringify(r.findings)}`);
  }
});

// 🔴 Falla con: status calculaba la matriz entera de la story (lee el registro de los portones, recorre las historias del
// repo, llama a git) sólo para saber la clave; en una máquina con mucha historia tardaba más de dos minutos
test('T62 Mockup_Status_SinCalcularLaMatriz: status ubica la maqueta sin calcular la matriz de la story', () => {
  const repo = mundo();
  const s = story(repo, ['src/components/Facturas.tsx']);
  const marca = path.join(TMP, 't62', 'llamadas.txt');
  const gancho = path.join(TMP, 't62', 'gancho.js');
  // el gancho es un texto fijo: las rutas le llegan por el ambiente, no se escriben dentro del código
  escribir(gancho, [
    'const m = require(process.env.T62_MATRIX_MODULE);',
    'const original = m.compute;',
    "m.compute = function (...a) { require('fs').appendFileSync(process.env.T62_CALLS_FILE, 'compute\\n'); return original.apply(this, a); };",
  ].join('\n'));
  const r = run(['status', '--story', s, '--json'], { env: {
    // node lee cada `\` de NODE_OPTIONS como escape: la ruta va con `/`
    NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --require "${gancho.split(path.sep).join('/')}"`.trim(), T62_MATRIX_MODULE: path.join(SK, 'runtime-matrix.js'), T62_CALLS_FILE: marca,
  } });
  assert.strictEqual(r.rc, 0, r.all);
  const st = JSON.parse(r.out);
  assert.strictEqual(st.screen, true);
  assert.strictEqual(st.path, path.join(repo, 'specs', 'qa', '1.1-mockup.html'));
  assert.ok(!fs.existsSync(marca), `status calculó la matriz: ${fs.existsSync(marca) ? fs.readFileSync(marca, 'utf8') : ''}`);
});

test('T63 Mockup_LugarSinMatriz_IgualQueLaGuia: la carpeta y la clave sin la matriz son las de la guía del tester', () => {
  const { qaLocation, qaPlace } = require(path.join(SK, 'qa-guide.js'));
  const comun = story(mundo(), ['src/components/Facturas.tsx']);
  // el número repetido en otra story del repo: la clave lleva el tema
  const repoRep = mundo();
  const repetida = story(repoRep, ['src/components/Facturas.tsx']);
  story(repoRep, ['src/Otro.cs'], [], 'story-1.1-otra.md');
  // exenta y con el número repetido: la guía usa el número
  const repoEx = mundo();
  const exenta = story(repoEx, ['src/components/Facturas.tsx'], ['dod_runtime_exempt: true', 'dod_runtime_exempt_reason: "prueba"']);
  story(repoEx, ['src/Otro.cs'], [], 'story-1.1-otra.md');
  const letras = story(mundo(), ['src/components/Facturas.tsx'], [], 'story-R-9-x.md', 'R-9');
  for (const s of [comun, repetida, exenta, letras]) {
    const guia = qaLocation(s);
    const lugar = qaPlace(s);
    assert.deepStrictEqual({ qaDir: lugar.qaDir, qk: lugar.qk, sid: lugar.sid }, { qaDir: guia.qaDir, qk: guia.qk, sid: guia.sid }, s);
  }
  assert.notStrictEqual(qaPlace(repetida).qk, '1.1', 'con el número repetido, la clave no es el número solo');
  assert.strictEqual(qaPlace(exenta).qk, '1.1');
  // una story que no existe no tiene lugar
  assert.throws(() => qaPlace(path.join(repoEx, 'specs', 'stories', 'no-existe.md')));
});

// 🔴 Falla con: al sacar la matriz del lugar de la maqueta, los pasos que la aprueban dejaban de frenar una story cuya
// matriz no computa (sin criterios legibles): ese freno vivía en el cálculo del lugar
test('T64 Mockup_MatrizQueNoComputa_LaAprobacionFrena: el lugar de los pasos que aprueban frena; el de status no', () => {
  const { mockupPaths } = require(MOCKUP);
  const repo = mundo();
  const s = path.join(repo, 'specs', 'stories', 'story-1.1-x.md');
  escribir(s, ['---', 'epic: 1', 'story: "1.1"', 'title: "La lista de facturas"', 'status: in-progress', 'files_to_modify:',
    '  - src/components/Facturas.tsx', '---', '', '# Story 1.1', '', 'Sin criterios todavía.', ''].join('\n'));
  assert.throws(() => mockupPaths(s), /la matriz no computa/);
  assert.strictEqual(mockupPaths(s, { checkMatrix: false }).mockup, path.join(repo, 'specs', 'qa', '1.1-mockup.html'));
  const r = run(['status', '--story', s, '--json']);
  assert.strictEqual(r.rc, 0, r.all);
  assert.strictEqual(JSON.parse(r.out).path, path.join(repo, 'specs', 'qa', '1.1-mockup.html'));
});

// ── La maqueta según el modo de trabajo de la corrida ───────────────────────────────────────────────────────────────
// El registro del modo y la corrida son de verdad (lib/mode-run.js): `workMode` sale de leer el registro.
const MR = require('./lib/mode-run.js');
const { conVentana } = require(path.join(MR.RAIZ, 'scripts', 'tests', 'lib', 'window-passed.js'));
test.after(() => MR.limpiar());
const SIN_PLAN = { plan: { on: false }, 'plan-review': { on: false }, 'approve-plan': { on: false, checks: { by_person: false } } };
const MODOS = () => ({
  ...Object.fromEntries(['new-feature', 'improvement', 'small-change', 'urgent'].map((id) => [id, MR.fabrica(id)])),
  'sin-plan': MR.modo('improvement', 'sin-plan', 'Sin plan', SIN_PLAN),
  // con plan y sin revisores: el orden de los pasos no exige el plan para preparar el pedido
  'plan-solo': MR.modo('small-change', 'plan-solo', 'Plan solo', { plan: { on: true }, 'approve-plan': { on: true, checks: { by_person: true } } }),
  // la organización apaga la casilla de la maqueta, sin plan y con plan; y un modo propio que no la nombra
  'sin-maqueta': MR.modo('small-change', 'sin-maqueta', 'Sin maqueta', { implement: { checks: { tests_first: false, screen_mockup: false } } }),
  'plan-sin-maqueta': MR.modo('improvement', 'plan-sin-maqueta', 'Plan sin maqueta', { implement: { checks: { tests_first: true, screen_mockup: false } } }),
  'sin-nombrarla': MR.modo('small-change', 'sin-nombrarla', 'Sin nombrarla', { implement: { checks: { tests_first: false } } }),
});
/** Una corrida abierta en el modo `nombre` (null: sin modo) sobre una historia con pantalla, o sin ella. */
function corridaEnModo(nombre, { pantalla = true, sid = 's-mq' } = {}) {
  // sin modo, con la llave de los modos apagada a propósito: es el producto que no los prendió, sea cual sea el día
  const apagada = () => MR.cuentaDePrueba('', MR.llave({ dir: MR.tmp('mq-llave-'), prendida: false }).NODE_OPTIONS).NODE_OPTIONS;
  const E = MR.entorno({ modos: nombre ? MODOS() : null, nombre, env: nombre ? {} : { NODE_OPTIONS: apagada() } });
  if (pantalla) {
    fs.writeFileSync(E.story, fs.readFileSync(E.story, 'utf8').replace('  - src/a.js', '  - src/components/Facturas.tsx'));
    escribir(path.join(E.dir, 'src', 'components', 'Facturas.tsx'), 'export const Facturas = () => <h1>Facturas pendientes</h1>;\n');
  }
  const r = E.arrancar(sid);
  assert.strictEqual(r.status, 0, r.stderr);
  return { ...E, sid, m: () => E.leer(sid), marker: (args, via) => E.correr('marker.js', args, sid, via ? { env: conVentana(E.env(sid), { via }) } : {}) };
}
/** Da por hechos los pasos `ids`, como los deja su cierre. */
function hechos(C, ids) {
  const m = C.m();
  m.stepsCompleted = [...new Set([...m.stepsCompleted, ...ids])];
  m.stepsPending = m.stepsPending.filter((x) => !ids.includes(x));
  C.escribir(C.sid, m);
}
/** La corrida sin plan, en «Preparar el pull request»: con las pruebas y los revisores que suma el núcleo por la pantalla. */
function listaParaPreparar(C) {
  hechos(C, ['start', 'implement', 'run-tests', 'reviewers', 'findings']);
  C.escribir(C.sid, { ...C.m(), checks: { tests: 'green', advisors: 'green' }, stepTimings: { reviewers: { completedAt: new Date().toISOString(), rounds: 1 } } });
}
const HASTA_LAS_PRUEBAS = ['start', 'validate-story', 'plan', 'approve-plan', 'implement', 'run-tests'];
/** Arma la maqueta de la historia, la declara en ella y deja su revisión con navegador limpia, como `mockup.js shots`. */
function maquetaMirada(C) {
  fs.writeFileSync(C.story, fs.readFileSync(C.story, 'utf8').replace('files_to_modify:\n', 'files_to_modify:\n  - specs/qa/9.9-mockup.html\n  - specs/qa/9.9-mockup-approval.json\n'));
  const r = C.correr('mockup.js', ['render', '--data', '-', '--story', C.story], C.sid, { input: JSON.stringify(MODELO()) });
  assert.strictEqual(r.status, 0, r.stderr);
  const { out, sha256 } = JSON.parse(r.stdout);
  const SH = require(path.join(SK, 'lib', 'mockup-shots.js'));
  const { report, shots } = SH.shotsPaths(out);
  SH.escribirInforme({ report, file: path.basename(out), sha256, shots, findings: [] });
  return { out, sha256 };
}
const FRENO = /BLOQUEADO — la historia cambia una pantalla y falta su maqueta aprobada/;

// 🔴 Falla con: una historia con pantalla en «Cambio chico», «Urgencia» o un modo propio sin «Aprobar el plan» llega al
// pedido sin que nadie haya visto la maqueta.
for (const [nombre, sinPlan] of [['Funcionalidad nueva', false], ['Mejora', false], ['Cambio chico', true], ['Urgencia', true], ['Sin plan', true]]) {
  test(`T71 Maqueta_PorModo (${nombre}): con pantalla ${sinPlan ? 'frena al preparar el pedido' : 'la pidió el plan'}; sin pantalla, nada`, () => {
    const { mockupStep8 } = require(MOCKUP);
    const con = corridaEnModo(nombre);
    assert.strictEqual(con.m().workMode.nombre, nombre);
    assert.strictEqual(con.m().workMode.pasos.includes('approve-plan'), !sinPlan);
    if (!sinPlan) hechos(con, HASTA_LAS_PRUEBAS);
    const r = mockupStep8(con.m(), con.story);
    if (sinPlan) assert.match(r.block, /marker\.js approve-mockup --approved/);
    else assert.deepStrictEqual(r, { block: null, skip: false, compare: false, screenNow: null }, 'con el plan aprobado, como hoy');
    const sin = corridaEnModo(nombre, { pantalla: false });
    if (!sinPlan) hechos(sin, HASTA_LAS_PRUEBAS);
    assert.strictEqual(mockupStep8(sin.m(), sin.story).block, null, 'sin pantalla no hay maqueta que pedir');
  });
}

test('T72 Maqueta_ModoSinPlan_UnClickYNadaMas: el cierre frena, el click de la maqueta lo abre y el plan no aparece', () => {
  const C = corridaEnModo('Cambio chico');
  listaParaPreparar(C);
  let r = C.marker(['complete-step', 'prepare-commit']);
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stderr, FRENO);
  assert.match(r.stderr, /mockup\.js render --data <modelo\.json> --story /);
  assert.doesNotMatch(r.stderr, /complete-step approve-plan/, 'este modo no trae plan: no manda a aprobarlo');
  // sin maqueta no hay qué aprobar
  r = C.marker(['approve-mockup', '--approved', 'va la maqueta'], 'click');
  assert.strictEqual(r.status, 1, r.stderr);
  assert.match(r.stderr, /falta la maqueta/);
  const mq = maquetaMirada(C);
  // sin ventana ni click, el comando de la terminal es el de la maqueta, no el del plan que este modo no trae
  r = C.marker(['approve-mockup', '--approved', 'va la maqueta']);
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stderr, /marker\.js approve-mockup --terminal --for-session s-mq/);
  assert.doesNotMatch(r.stderr, /complete-step approve-plan/);
  r = C.marker(['approve-mockup', '--approved', 'va la maqueta'], 'click');
  assert.strictEqual(r.status, 0, r.stderr);
  const m = C.m();
  assert.deepStrictEqual([m.mockupApproval.sha256, m.mockupApproval.mode, m.mockupApproval.via], [mq.sha256, 'user', 'click']);
  assert.strictEqual(m.planApproval, undefined, 'no suma un plan');
  assert.ok(!m.stepsPending.includes('approve-plan') && !m.stepsPending.includes('plan'), m.stepsPending.join(' '));
  r = C.marker(['complete-step', 'prepare-commit']);
  assert.doesNotMatch(r.stderr, /falta su maqueta aprobada/);
  // llegó a los controles que siguen: la maqueta no los tapa
  const gates = fs.readFileSync(path.join(C.estado(), 'gates.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepStrictEqual(gates.filter((g) => g.name === 'approvals-story-repo').map((g) => g.status), ['ok', 'ok'], r.stderr);
  assert.doesNotMatch(r.stderr, /sin-aprobacion-del-plan|sin-aprobacion-de-la-maqueta/, 'el registro trae la maqueta y este modo no pide el plan');
});

// 🔴 Falla con: sin plan escrito, una firma sin persona aprueba la maqueta.
test('T73 Maqueta_ModoSinPlan_SinPersonaNoSeAprueba', () => {
  const C = corridaEnModo('Urgencia');
  maquetaMirada(C);
  const env = conVentana(C.env(C.sid), { delegadaPor: 'ses-coord' });
  const r = C.correr('marker.js', ['approve-mockup', '--approved', 'trámite'], C.sid, { env });
  assert.notStrictEqual(r.status, 0, r.stdout);
  assert.strictEqual(C.m().mockupApproval, undefined, r.stderr);
  // la negó la regla de quién firma, no que falte el plan aprobado
  assert.match(r.stderr, /la revisión que lanzó la propia sesión no cuenta para una pantalla/);
  // la coordinadora, desde su sesión y con la delegación: sin un plan revisado no tiene con qué firmarla
  const coord = C.correr('marker.js', ['approve-mockup', '--approved', 'trámite', '--for-session', C.sid], 'ses-coord',
    { env: conVentana(C.env('ses-coord'), { delegadaPor: 'ses-coord' }) });
  assert.notStrictEqual(coord.status, 0, coord.stdout);
  assert.match(coord.stderr, /plan/);
  assert.doesNotMatch(coord.stderr, /la propia sesión no cuenta|la maqueta se aprueba con el plan/, coord.stderr);
  assert.strictEqual(C.m().mockupApproval, undefined, coord.stderr);
});

test('T74 Maqueta_ModoConPlan_ApproveMockupAntesDelPlan_Niega; sumado a mitad y sin cerrar, el cierre frena', () => {
  const C = corridaEnModo('Plan solo');
  maquetaMirada(C);
  let r = C.marker(['approve-mockup', '--approved', 'va'], 'click');
  assert.strictEqual(r.status, 2, r.stderr);
  assert.match(r.stderr, /la maqueta se aprueba con el plan: complete-step approve-plan/);
  // el plan quedó pendiente y el modo no trae revisores: el orden de los pasos no lo exige para preparar el pedido
  listaParaPreparar(C);
  assert.ok(C.m().stepsPending.includes('approve-plan'));
  r = C.marker(['complete-step', 'prepare-commit']);
  assert.match(r.stderr, FRENO);
  assert.match(r.stderr, /complete-step approve-plan --approved "[^"]+" --mockup-approved/);
  assert.doesNotMatch(r.stderr, /marker\.js approve-mockup/, 'con el paso en el modo, la maqueta va con el plan');
});

// 🔴 Falla con: una corrida sin modo y con el plan pendiente frena por una maqueta que main no le pide; o la que lo pierde
// porque la rama cambió de nombre no dice por qué dejó de pedirla.
test('T77 Maqueta_LaCorridaPierdeSuModo_NoFrena_YLoDice; con el nombre devuelto, la vuelve a pedir', () => {
  const C = corridaEnModo('Cambio chico');
  listaParaPreparar(C);
  MR.git(C.dir, 'branch', '-m', 'wt/otra');
  let r = C.marker(['complete-step', 'prepare-commit']);
  assert.doesNotMatch(r.stderr, FRENO);
  assert.match(r.stderr, /^MODO: esta ejecución perdió su modo \(«Cambio chico»\): no encuentro su registro en la rama «wt\/otra»/m);
  MR.git(C.dir, 'branch', '-m', 'wt/a');
  r = C.marker(['complete-step', 'prepare-commit']);
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stderr, FRENO);
  assert.match(r.stderr, /marker\.js approve-mockup --approved/);
  assert.doesNotMatch(r.stderr, /^MODO: /m);
});

test('T78 Maqueta_SinModoYConElPlanPendiente_NoFrena', () => {
  const { mockupStep8 } = require(MOCKUP);
  const S = corridaEnModo(null);
  hechos(S, HASTA_LAS_PRUEBAS.filter((x) => x !== 'approve-plan'));
  assert.ok(S.m().stepsPending.includes('approve-plan'));
  assert.deepStrictEqual(mockupStep8(S.m(), S.story), { block: null, skip: false, compare: false, screenNow: null });
});

test('T75 Maqueta_ModosApagados_IgualQueHoy; y con modo, la historia que no se lee frena', () => {
  const { mockupStep8 } = require(MOCKUP);
  const S = corridaEnModo(null);
  assert.strictEqual(S.m().workMode, undefined);
  hechos(S, HASTA_LAS_PRUEBAS);
  assert.deepStrictEqual(mockupStep8(S.m(), S.story), { block: null, skip: false, compare: false, screenNow: null });
  S.escribir(S.sid, { ...S.m(), stepsCompleted: ['start'], stepsPending: ['approve-plan', 'implement'] });
  maquetaMirada(S);
  const r = S.marker(['approve-mockup', '--approved', 'va'], 'click');
  assert.strictEqual(r.status, 2, 'sin modo, la maqueta sigue atada al plan');
  assert.match(r.stderr, /la maqueta se aprueba con el plan/);
  const C = corridaEnModo('Cambio chico');
  assert.match(mockupStep8(C.m(), path.join(C.dir, 'specs', 'no-existe.md')).block, /no pude leer la story .*no sé si cambia una pantalla/);
});

/** La corrida `C` con la casilla de la maqueta en `valor`, como la deja el registro de otro modo. */
function conLaCasilla(C, valor) {
  const m = C.m();
  C.escribir(C.sid, { ...m, workMode: { ...m.workMode, checks: { ...m.workMode.checks, screen_mockup: valor } } });
}

// 🔴 Falla con: un modo de la organización que apagó la casilla y pide la maqueta igual, avisa o frena.
test('T79 Maqueta_CasillaApagada_NoLaPideNiLaAvisa; en un modo propio que no la nombra, sí', () => {
  const { mockupStep8 } = require(MOCKUP);
  const nada = { block: null, skip: false, compare: false, screenNow: null };
  const C = corridaEnModo('Sin maqueta');
  assert.strictEqual(C.m().workMode.checks.screen_mockup, false);
  assert.deepStrictEqual(mockupStep8(C.m(), C.story), nada);
  assert.deepStrictEqual(mockupStep8(C.m(), path.join(C.dir, 'specs', 'no-existe.md')), nada, 'sin leer la historia tampoco hay nada que pedir');
  const dice = (...args) => JSON.parse(C.correr('pipeline.js', args, C.sid).stdout).note;
  hechos(C, ['start']);
  assert.doesNotMatch(dice('next'), /maqueta/);
  assert.doesNotMatch(dice('risk-class', '--story', C.story), /maqueta/);
  listaParaPreparar(C);
  assert.doesNotMatch(C.marker(['complete-step', 'prepare-commit']).stderr, /maqueta/);
  const callado = corridaEnModo('Sin nombrarla');
  assert.match(mockupStep8(callado.m(), callado.story).block, /falta su maqueta aprobada/);
});

test('T80 Maqueta_CasillaApagadaConPlan_ElPlanCierraSinElla; prendida después, la pide al preparar', () => {
  const { mockupStep8 } = require(MOCKUP);
  const C = corridaEnModo('Plan sin maqueta');
  hechos(C, ['start', 'validate-story', 'plan']);
  const runDir = require(path.join(SK, 'pipeline.js')).resolveRunDir(C.dir, '9.9', true, C.story, { marker: C.m() });
  escribir(path.join(runDir, 'step-02-bmad-plan.md'), '# Plan\n\nCambia la lista de facturas.\n');
  // sin la aprobación de nadie no cierra, y no manda a aprobar una maqueta
  let r = C.marker(['complete-step', 'approve-plan']);
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stderr, /falta la aprobación del plan/);
  assert.doesNotMatch(r.stderr, /la maqueta|mockup-approved/);
  r = C.marker(['complete-step', 'approve-plan', '--approved', 'va el plan'], 'click');
  assert.strictEqual(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /falta su maqueta/);
  assert.deepStrictEqual([C.m().mockupDecision.screen, C.m().mockupDecision.asked], [true, false]);
  assert.strictEqual(mockupStep8(C.m(), C.story).block, null);
  // la comparación de lo aprobado con lo de ahora tampoco pide una maqueta que nadie tiene que aprobar
  const PR = require(path.join(SK, 'lib', 'plan-review.js'));
  assert.strictEqual(PR.approvedPlanChange(C.m()), null);
  const sigue = JSON.parse(C.correr('pipeline.js', ['next'], C.sid).stdout);
  assert.strictEqual(sigue.next_step, 'implement');
  assert.doesNotMatch(sigue.note, /la maqueta|approve-mockup/);
  // la aprobación guardada con el paso abierto (faltaba una acción extra) vale sin maqueta: no se pide otra firma
  const cerrado = C.m();
  C.escribir(C.sid, { ...cerrado, planApproval: { ...cerrado.planApproval, stepOpen: `${cerrado.storyId} ${cerrado.startedAt}` } });
  r = C.marker(['complete-step', 'approve-plan']);
  assert.match(r.stderr, /el plan ya lo aprobó una persona y no cambió: no se pide otra firma/);
  C.escribir(C.sid, cerrado);
  // si la corrida pierde su modo, nadie apagó nada: la pantalla que no se miró se pide
  const { workMode, ...sinModo } = C.m();
  assert.ok(workMode);
  assert.match(mockupStep8(sinModo, C.story).block, /falta su maqueta aprobada/);
  // el plan se aprobó sin mirar la pantalla: con un modo que la pide, falta
  conLaCasilla(C, true);
  const block = mockupStep8(C.m(), C.story).block;
  assert.match(block, /falta su maqueta aprobada/);
  assert.match(block, /marker\.js approve-mockup --approved/);
  assert.doesNotMatch(block, /sigue pendiente/, 'el plan ya está aprobado');
});

test('T83 Maqueta_CasillaApagada_LaQueSeApruebaAPedidoQueda; y el freno de escribir código no la nombra', () => {
  const { mockupStep8 } = require(MOCKUP);
  const gate = require(path.join(SK, 'lib', 'story-gate.js'));
  const C = corridaEnModo('Plan sin maqueta');
  hechos(C, ['start', 'validate-story', 'plan']);
  const freno = () => gate.blockMessage({ kind: 'plan' }, { filePath: path.join(C.dir, 'src', 'a.js'), marker: C.m() });
  assert.match(freno(), /--approved/);
  assert.doesNotMatch(freno(), /--mockup-approved/);
  const mq = maquetaMirada(C);
  const r = C.marker(['complete-step', 'approve-plan', '--approved', 'va el plan', '--mockup-approved', 'va la maqueta'], 'click');
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(C.m().mockupApproval.sha256, mq.sha256);
  assert.strictEqual(C.m().mockupDecision.asked, undefined, 'se miró');
  assert.strictEqual(mockupStep8(C.m(), C.story).compare, true);
  // la que una persona sí aprobó cuenta aunque el modo no la pida: si cambia, se dice
  const PR = require(path.join(SK, 'lib', 'plan-review.js'));
  const mockupChange = () => (PR.approvedPlanChange(C.m()) || {}).mockup || null;
  assert.strictEqual(mockupChange(), null);
  const html = fs.readFileSync(mq.out, 'utf8');
  fs.writeFileSync(mq.out, `${html}\n<!-- otra -->\n`);
  assert.strictEqual(mockupChange(), 'changed');
  fs.writeFileSync(mq.out, html);
  const con = corridaEnModo('Mejora');
  hechos(con, ['start', 'validate-story', 'plan']);
  assert.match(gate.blockMessage({ kind: 'plan' }, { filePath: path.join(con.dir, 'src', 'a.js'), marker: con.m() }), /--mockup-approved/);
});

// 🔴 Falla con: la maqueta que una persona aprobó cambia junto con el plan, su aprobación se borra y nadie la vuelve a pedir,
// porque el modo no pide maquetas o porque la corrida pasó a uno sin plan.
for (const [nombre, otroModo] of [['Plan sin maqueta', null], ['Mejora', 'small-change']]) {
  test(`T84 Maqueta_AprobadaQueCambiaConElPlan_SeVuelveAPedir (${nombre}${otroModo ? ', y después un modo sin plan' : ''})`, () => {
    const { mockupStep8 } = require(MOCKUP);
    const C = corridaEnModo(nombre);
    hechos(C, ['start', 'validate-story', 'plan']);
    const plan = path.join(require(path.join(SK, 'pipeline.js')).resolveRunDir(C.dir, '9.9', true, C.story, { marker: C.m() }), 'step-02-bmad-plan.md');
    escribir(plan, '# Plan\n\nCambia la lista de facturas.\n');
    const mq = maquetaMirada(C);
    let r = C.marker(['complete-step', 'approve-plan', '--approved', 'va el plan', '--mockup-approved', 'va la maqueta'], 'click');
    assert.strictEqual(r.status, 0, r.stderr);
    if (!otroModo) {
      // sólo cambia el plan: se aprueba de nuevo sin volver a pedir la maqueta, que sigue aprobada y se compara
      escribir(plan, '# Plan\n\nCambia la lista de facturas, con otro título.\n');
      C.marker(['sync-mode']);
      r = C.marker(['complete-step', 'approve-plan', '--approved', 'va el plan'], 'click');
      assert.strictEqual(r.status, 0, r.stderr);
      assert.deepStrictEqual([C.m().mockupApproval.sha256, C.m().mockupDecision.asked], [mq.sha256, undefined]);
    }
    fs.appendFileSync(mq.out, '<!-- otra -->\n');
    escribir(plan, '# Plan\n\nCambia la lista de facturas y suma un filtro.\n');
    r = C.marker(['sync-mode']);
    assert.strictEqual(C.m().mockupApproval, undefined, r.stderr);
    if (otroModo) {
      const RM = require(path.join(SK, 'lib', 'run-mode.js'));
      C.escribir(C.sid, { ...C.m(), workMode: RM.workModeOf({ copia: MR.fabrica(otroModo), modo: otroModo, nombre: 'Cambio chico', huella_modo: 'x', tanda: null }) });
    } else {
      // lo que se le dice a la persona y a la sesión trae la maqueta: sin ella, el cierre lo rechaza
      assert.match(JSON.parse(C.correr('pipeline.js', ['next'], C.sid).stdout).note, /--mockup-approved/);
      assert.match(require(path.join(SK, 'lib', 'story-gate.js')).blockMessage({ kind: 'plan' }, { filePath: path.join(C.dir, 'src', 'a.js'), marker: C.m() }), /--mockup-approved/);
      r = C.marker(['complete-step', 'approve-plan', '--approved', 'va el plan'], 'click');
      assert.notStrictEqual(r.status, 0, 'el plan no cierra sin volver a aprobar la maqueta');
      assert.match(r.stderr, /maqueta/);
    }
    assert.match(mockupStep8(C.m(), C.story).block, /falta su maqueta aprobada/);
  });
}

// 🔴 Falla con: la maqueta que se aprueba sola después del plan deja la marca vieja de «no se pidió» o de «sólo textos», y
// cuando cambia nadie la vuelve a pedir.
test('T85 Maqueta_AprobadaSolaDespuesDelPlan_BorraLaMarcaVieja', () => {
  const { mockupStep8 } = require(MOCKUP);
  const C = corridaEnModo('Plan sin maqueta');
  hechos(C, ['start', 'validate-story', 'plan']);
  let r = C.marker(['complete-step', 'approve-plan', '--approved', 'va el plan'], 'click');
  assert.strictEqual(r.status, 0, r.stderr);
  maquetaMirada(C);
  for (const marca of [{ asked: false }, { textAndStyle: 'un título' }]) {
    C.escribir(C.sid, { ...C.m(), mockupDecision: { screen: true, signal: null, at: 'x', ...marca } });
    r = C.marker(['approve-mockup', '--approved', 'va la maqueta'], 'click');
    assert.strictEqual(r.status, 0, r.stderr);
    const { mockupApproval, ...borrada } = C.m();
    assert.ok(mockupApproval);
    assert.deepStrictEqual([borrada.mockupDecision.screen, borrada.mockupDecision.asked, borrada.mockupDecision.textAndStyle], [true, undefined, undefined]);
    assert.match(mockupStep8(borrada, C.story).block, /falta su maqueta aprobada/);
  }
});

test('T81 Maqueta_AprobadaYDespuesApagada_SeComparaIgual', () => {
  const { mockupStep8 } = require(MOCKUP);
  const C = corridaEnModo('Cambio chico');
  maquetaMirada(C);
  assert.strictEqual(C.marker(['approve-mockup', '--approved', 'va'], 'click').status, 0);
  conLaCasilla(C, false);
  assert.deepStrictEqual(mockupStep8(C.m(), C.story), { block: null, skip: false, compare: true, screenNow: true });
});

// 🔴 Falla con: en un modo sin plan, donde nadie puede escribir que sólo cambia un texto, cambiar un título pide maqueta.
test('T82 Maqueta_ModoSinPlan_SoloTextos_NoLaPide; con algo más, dice dónde', () => {
  const { mockupStep8 } = require(MOCKUP);
  const C = corridaEnModo('Cambio chico');
  const pantalla = path.join(C.dir, 'src', 'components', 'Facturas.tsx');
  MR.git(C.dir, 'add', 'src');
  MR.git(C.dir, 'commit', '-q', '-m', 'la pantalla');
  MR.git(C.dir, 'push', '-q', 'origin', 'HEAD:main');
  MR.git(C.dir, 'fetch', '-q', 'origin');
  // declarada y sin tocar: no hay un cambio de texto que mostrar
  assert.match(mockupStep8(C.m(), C.story).block, /falta su maqueta aprobada/);
  const antes = fs.readFileSync(pantalla, 'utf8');
  escribir(pantalla, antes.replace('Facturas pendientes', 'Facturas sin pagar'));
  const r = mockupStep8(C.m(), C.story);
  assert.strictEqual(r.block, null, r.block);
  assert.match(r.note, /sin maqueta: en la pantalla sólo cambian textos, colores o estilos \(1 de texto, 0 de estilo\)/);
  escribir(pantalla, antes.replace('<h1>', '<h1 hidden>'));
  assert.match(mockupStep8(C.m(), C.story).block, /falta su maqueta aprobada.*Facturas\.tsx, renglón 1/);
});

test('T76 Maqueta_ModoSinPlan_ElSiguientePasoLoAvisa, antes de escribir código', () => {
  const nota = (C) => JSON.parse(C.correr('pipeline.js', ['next'], C.sid).stdout);
  const C = corridaEnModo('Cambio chico');
  hechos(C, ['start']);
  let n = nota(C);
  assert.strictEqual(n.next_step, 'implement');
  assert.match(n.note, /ANTES, la maqueta: .*mockup\.js render .*marker\.js approve-mockup --approved/);
  const riesgo = () => JSON.parse(C.correr('pipeline.js', ['risk-class', '--story', C.story], C.sid).stdout).note;
  assert.match(riesgo(), /marker\.js approve-mockup/);
  assert.doesNotMatch(riesgo(), /--mockup-approved/);
  maquetaMirada(C);
  assert.strictEqual(C.marker(['approve-mockup', '--approved', 'va'], 'click').status, 0);
  n = nota(C);
  assert.doesNotMatch(n.note, /ANTES, la maqueta/, 'aprobada, no se avisa más');
  // la historia que no se lee no es una historia sin pantalla
  const ilegible = corridaEnModo('Urgencia');
  hechos(ilegible, ['start']);
  ilegible.escribir(ilegible.sid, { ...ilegible.m(), storyPath: path.join(ilegible.dir, 'specs', 'no-existe.md') });
  assert.match(nota(ilegible).note, /ANTES, la maqueta: no pude leer la historia .*no sé si cambia una pantalla/);
  const sinPantalla = corridaEnModo('Cambio chico', { pantalla: false });
  hechos(sinPantalla, ['start']);
  assert.doesNotMatch(nota(sinPantalla).note, /maqueta/);
  const conPlan = corridaEnModo('Mejora');
  hechos(conPlan, HASTA_LAS_PRUEBAS.slice(0, 4));
  assert.doesNotMatch(nota(conPlan).note, /ANTES, la maqueta/);
});
