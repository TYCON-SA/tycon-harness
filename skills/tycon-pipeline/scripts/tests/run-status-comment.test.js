'use strict';
/**
 * run-status-comment.test.js — T-521: un comentario vivo de la ejecución en el pedido y en la tarjeta.
 *
 * Mide el texto (pasos, los tres estados de criterio, sin matriz, sin sitio, sin el texto de los criterios cuando la
 * historia es de otro repo, el tope), el escritor (escribe sólo si el texto cambió, una falla de la plataforma no frena
 * y se reintenta, un conector que no lo atiende no se insiste, apagado con la variable o con `pipeline.status_comment`)
 * y los conectores de GitHub, Azure DevOps (el pedido y la tarjeta), GitLab y ClickUp contra plataformas falsas (crean
 * una vez, después editan, y nunca editan uno ajeno). La tarjeta de Azure DevOps se mide con las tres formas en que
 * Azure puede devolver el comentario (T-539): la marca a la vista sobrevive aunque el HTML pierda la oculta.
 * Nada sale a una plataforma de verdad: gh, az y glab son guiones de prueba (TYCON_GH_CMD, TYCON_ADO_CMD, TYCON_GLAB_CMD)
 * y ClickUp es un servidor local (scripts/tests/lib/fake-clickup.js).
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SCRIPTS = path.resolve(__dirname, '..');
const ROOT = path.join(SCRIPTS, '..', '..', '..');
const C = require(path.join(SCRIPTS, 'lib', 'run-status-comment.js'));
const W = require(path.join(SCRIPTS, 'lib', 'status-comment-writer.js'));
const CONTRATO = require(path.join(ROOT, 'scripts', 'lib', 'platform', 'contract.js'));

const AHORA = '2026-12-05T15:00:00Z';
const MATRIZ = {
  acs: [1, 2, 3, 4],
  perAc: { 1: { verdict: 'RUNTIME' }, 2: { verdict: 'NOT-RUN' }, 3: { verdict: 'WAIVED-USER' }, 4: { verdict: 'CODE-ONLY' } },
  acTexts: { 1: 'el pedido muestra el estado', 2: 'la tarjeta muestra el estado', 3: 'se ve en el teléfono', 4: 'no duplica' },
};
const PASOS = [{ text: '✓ Validar la historia — sin hallazgos' }, { text: '● Implementar — en curso' }];

function tmp(t, pre) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), pre));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

// ── el texto ────────────────────────────────────────────────────────────────────────────────────────

test('T1 Texto_PasosYTresEstados: cada criterio dice cumple, falta o verificar a mano, con la cuenta', () => {
  const { text } = C.build({ key: '9-9-20261205120000', storyId: '9.9', steps: PASOS, matrix: MATRIZ, criteriaText: true, now: AHORA });
  assert.ok(text.startsWith(CONTRATO.statusMarker('9-9-20261205120000')), 'la marca oculta va primero');
  assert.match(text, /- ✓ Validar la historia — sin hallazgos/);
  assert.match(text, /1 cumplen · 2 faltan · 1 para verificar a mano/);
  assert.match(text, /\| 1 el pedido muestra el estado \| cumple \|/);
  assert.match(text, /\| 2 la tarjeta muestra el estado \| falta \|/);
  assert.match(text, /\| 3 se ve en el teléfono \| verificar a mano \|/);
  assert.match(text, /\| 4 no duplica \| falta \|/);
});

test('T2 Texto_SinMatriz_NoMedida: nunca una tabla vacía', () => {
  const { text } = C.build({ key: 'k1', storyId: '9.9', steps: [], matrix: { unmeasured: 'la matriz no contestó' }, now: AHORA });
  assert.match(text, /matriz no medida \(la matriz no contestó\)/);
  assert.match(text, /pasos: no medidos/);
  assert.doesNotMatch(text, /\| Criterio \|/);
});

test('T3 Texto_Sitio: con sitio dice dónde; sin sitio no inventa un enlace', () => {
  assert.match(C.build({ key: 'k1', storyId: '9.9', siteUrl: 'https://sitio.example/', now: AHORA }).text, /https:\/\/sitio\.example\/corridas/);
  assert.match(C.build({ key: 'k1', storyId: '9.9', now: AHORA }).text, /no publicado en el sitio/);
});

test('T4 Texto_HistoriaDeOtroRepo_SinElTextoDelCriterio', () => {
  const { text } = C.build({ key: 'k1', storyId: '9.9', matrix: MATRIZ, criteriaText: false, now: AHORA });
  assert.match(text, /\| 1 \| cumple \|/);
  assert.doesNotMatch(text, /el pedido muestra el estado/);
});

test('T5 Huella_NoCuentaLaHora: el mismo estado a otra hora no pide editar', () => {
  const a = C.build({ key: 'k1', storyId: '9.9', steps: PASOS, matrix: MATRIZ, now: '2026-12-05T15:00:00Z' });
  const b = C.build({ key: 'k1', storyId: '9.9', steps: PASOS, matrix: MATRIZ, now: '2026-12-05T16:30:00Z' });
  assert.notStrictEqual(a.text, b.text);
  assert.strictEqual(a.hash, b.hash);
});

test('T6 Tope_CortaPrimeroLosQueCumplen', () => {
  const acs = Array.from({ length: 900 }, (_, i) => i + 1);
  const perAc = Object.fromEntries(acs.map((n) => [n, { verdict: n === 7 ? 'NOT-RUN' : 'RUNTIME' }]));
  const acTexts = Object.fromEntries(acs.map((n) => [n, 'x'.repeat(150)]));
  const { text } = C.build({ key: 'k1', storyId: '9.9', matrix: { acs, perAc, acTexts }, criteriaText: true, now: AHORA });
  assert.ok(text.length <= C.TOPE + 200, `largo ${text.length}`);
  assert.match(text, /\| 7 x+ \| falta \|/, 'lo que falta queda');
  assert.match(text, /899 que cumplen, sin listar por tamaño/);
});

test('T7 Contrato_SinMarca_Rechazado: la capa no lo manda al conector', () => {
  const sin = CONTRATO.statusCommentProblem('change-request.status-comment', { number: 5, key: 'k1', text: 'sin marca' });
  assert.match(sin, /marca/);
  const con = CONTRATO.statusCommentProblem('change-request.status-comment', { number: 5, key: 'k1', text: `${CONTRATO.statusMarker('k1')}\nhola` });
  assert.strictEqual(con, null);
  assert.match(CONTRATO.statusCommentProblem('work-item.status-comment', { id: '1 2', key: 'k1', text: CONTRATO.statusMarker('k1') }), /id/);
  assert.ok(CONTRATO.OPERATIONS.includes('change-request.status-comment') && CONTRATO.REPO_OPERATIONS.includes('change-request.status-comment'));
  assert.strictEqual(CONTRATO.areaOf('work-item.status-comment'), 'workItems');
});

// ── el escritor ─────────────────────────────────────────────────────────────────────────────────────

function corrida(t, { workItem = '77', pr = 12 } = {}) {
  const base = tmp(t, 'status-writer-');
  const repo = path.join(base, 'repo');
  const runDir = path.join(repo, '.advisors', 'pipeline-runs', '9-9-20261205120000');
  fs.mkdirSync(runDir, { recursive: true });
  fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'specs', '9-9.md'), `---\nstory: 9.9\n${workItem ? `work_item: ${workItem}\n` : ''}---\n# 9.9\n`);
  const estado = path.join(base, 'estado');
  fs.mkdirSync(estado, { recursive: true });
  const marker = { storyId: '9.9', repoPath: repo, storyPath: 'specs/9-9.md', runDir, ...(pr ? { pr: { number: pr, merged: false } } : {}) };
  return { base, repo, runDir, estado, marker };
}

function plataformaFalsa(respuesta = () => ({ ok: true, value: { id: 1, created: true } })) {
  const llamadas = [];
  const run = async (op, args, opts) => { llamadas.push({ op, args, opts }); return respuesta(op, args); };
  return { run, llamadas };
}

test('T8 Escritor_EscribeSoloSiCambio: pedido y tarjeta, y la segunda vez igual no llama', async (t) => {
  const j = corrida(t);
  const p = plataformaFalsa();
  const una = { marker: j.marker, stateDir: j.estado, env: {}, run: p.run, matrix: () => MATRIZ, repo: { org: 'acme', repo: 'portal' }, steps: PASOS, now: AHORA };
  const r1 = await W.writeFor(una);
  assert.deepStrictEqual(r1.written.sort(), ['pedido', 'tarjeta']);
  assert.deepStrictEqual(p.llamadas.map((l) => l.op).sort(), ['change-request.status-comment', 'work-item.status-comment']);
  const alPedido = p.llamadas.find((l) => l.op === 'change-request.status-comment');
  assert.strictEqual(alPedido.args.number, 12);
  assert.strictEqual(alPedido.args.key, '9-9-20261205120000');
  assert.deepStrictEqual(alPedido.opts.repo, { org: 'acme', repo: 'portal' });
  assert.match(alPedido.args.text, /el pedido muestra el estado/, 'historia y pedido en el mismo repo: va el texto del criterio');
  // otra hora, el mismo estado, sin volver a medir la matriz: no llama
  const r2 = await W.writeFor({ ...una, matrix: null, now: '2026-12-05T17:00:00Z' });
  assert.strictEqual(p.llamadas.length, 2);
  assert.deepStrictEqual(r2.skipped.sort(), ['pedido', 'tarjeta']);
  // un paso nuevo cambia el texto: edita
  await W.writeFor({ ...una, matrix: null, steps: [...PASOS, { text: '○ Revisores — pendiente' }] });
  assert.strictEqual(p.llamadas.length, 4);
});

test('T9 Escritor_PlataformaFalla_NoFrena_YReintenta', async (t) => {
  const j = corrida(t, { workItem: null });
  let cae = true;
  const p = plataformaFalsa(() => (cae ? { ok: false, reason: 'red', detail: 'sin red' } : { ok: true, value: { id: 9 } }));
  const una = { marker: j.marker, stateDir: j.estado, env: {}, run: p.run, matrix: () => MATRIZ, repo: { org: 'acme', repo: 'portal' }, steps: PASOS, now: AHORA };
  const r1 = await W.writeFor(una);
  assert.deepStrictEqual(r1.failed, [{ destino: 'pedido', reason: 'red' }]);
  const log = fs.readFileSync(path.join(j.estado, 'gates.log'), 'utf8');
  assert.match(log, /"name":"status-comment","status":"no_medido"/);
  cae = false;
  const r2 = await W.writeFor({ ...una, matrix: null });
  assert.deepStrictEqual(r2.written, ['pedido'], 'el momento siguiente reintenta con el texto entero');
});

test('T10 Escritor_NoSoportado_NoInsiste_YApagado', async (t) => {
  const j = corrida(t, { pr: null });
  const p = plataformaFalsa(() => ({ ok: false, reason: 'no_soportado', detail: 'no' }));
  const una = { marker: j.marker, stateDir: j.estado, env: {}, run: p.run, matrix: () => MATRIZ, steps: PASOS, now: AHORA };
  await W.writeFor(una);
  await W.writeFor({ ...una, steps: [] });
  assert.strictEqual(p.llamadas.length, 1, 'un conector que no lo atiende no se vuelve a llamar en esa ejecución');
  const q = plataformaFalsa();
  const r = await W.writeFor({ ...una, env: { TYCON_STATUS_COMMENT: '0' }, run: q.run });
  assert.strictEqual(r.off, true);
  assert.strictEqual(q.llamadas.length, 0);
});

// ── los conectores, contra plataformas falsas ───────────────────────────────────────────────────────

// gh falso: guarda los comentarios de cada issue en un JSON; `user` es la cuenta de esta máquina
const GH_FALSO = String.raw`
const fs = require('fs');
const f = process.env.FAKE_STATE;
const s = JSON.parse(fs.readFileSync(f, 'utf8'));
const a = process.argv.slice(2);
const metodo = a[a.indexOf('--method') + 1];
const ruta = a.find((x) => /^(user|repos\/)/.test(x));
const cuerpo = a.includes('--input') ? JSON.parse(fs.readFileSync(a[a.indexOf('--input') + 1], 'utf8')) : null;
s.llamadas.push(metodo + ' ' + ruta.split('?')[0]);
let out = null;
if (ruta === 'user') out = { login: 'yo' };
else if (/\/issues\/\d+\/comments/.test(ruta) && metodo === 'GET') out = /page=1\b/.test(ruta) ? s.comentarios : [];
else if (/\/issues\/\d+\/comments/.test(ruta) && metodo === 'POST') { const k = { id: 100 + s.comentarios.length, body: cuerpo.body, user: { login: 'yo' } }; s.comentarios.push(k); out = k; }
else if (/\/issues\/comments\/\d+$/.test(ruta) && metodo === 'PATCH') { const id = Number(ruta.split('/').pop()); const k = s.comentarios.find((x) => x.id === id); k.body = cuerpo.body; out = k; }
fs.writeFileSync(f, JSON.stringify(s));
process.stdout.write(JSON.stringify(out));
`;

test('T11 GitHub_CreaEditaYNoTocaAjeno', async (t) => {
  const d = tmp(t, 'status-gh-');
  const fake = path.join(d, 'gh.js');
  fs.writeFileSync(fake, GH_FALSO);
  const st = path.join(d, 'estado.json');
  const marca = CONTRATO.statusMarker('k1');
  fs.writeFileSync(st, JSON.stringify({ llamadas: [], comentarios: [{ id: 50, body: `${marca}\nde otro`, user: { login: 'otro' } }] }));
  const ctx = { env: { ...process.env, TYCON_GH_CMD: fake, FAKE_STATE: st }, root: ROOT, repo: { org: 'acme', repo: 'portal' } };
  const conector = require(path.join(ROOT, 'integrations', 'github', 'scripts', 'connector.js'));
  const r1 = await conector.run('change-request.status-comment', { number: 5, key: 'k1', text: `${marca}\nuno` }, ctx);
  assert.ok(r1.ok && r1.value.created, JSON.stringify(r1));
  const r2 = await conector.run('change-request.status-comment', { number: 5, key: 'k1', text: `${marca}\ndos` }, ctx);
  assert.ok(r2.ok && !r2.value.created && r2.value.id === r1.value.id, JSON.stringify(r2));
  const r3 = await conector.run('change-request.status-comment', { number: 5, key: 'k1', text: `${marca}\ndos` }, ctx);
  assert.ok(r3.ok && r3.value.unchanged, JSON.stringify(r3));
  const s = JSON.parse(fs.readFileSync(st, 'utf8'));
  assert.strictEqual(s.comentarios.find((k) => k.id === 50).body, `${marca}\nde otro`, 'el ajeno con la marca no se toca');
  assert.strictEqual(s.comentarios.filter((k) => k.user.login === 'yo').length, 1, 'uno solo, editado');
  assert.ok(!s.llamadas.some((l) => /comments\/50$/.test(l)));
});

/**
 * Cómo lee la versión la extensión azure-devops de az (1.0.10, la función apiVersionToFloat de `az devops invoke`): le
 * saca «-preview» y la convierte a número con float() de Python. Lo que no se lee así falla antes de llamar a la
 * plataforma: «7.1-preview.4» queda «7.1.4» y sale «could not convert string to float» (T-2269). Los dos az falsos
 * fallan igual, y T20 mide cada versión que el arnés le pasa a az.
 */
const EXTENSION_VERSION_RULE = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
const asExtensionReads = (v) => String(v).split('-preview').join('').trim();
const extensionReads = (v) => EXTENSION_VERSION_RULE.test(asExtensionReads(v));
const AZ_VERSION_CHECK = `
{ const av = process.argv.slice(2); const i = av.indexOf('--api-version');
  const v = i >= 0 ? String(av[i + 1]).split('-preview').join('').trim() : null;
  if (v !== null && !${EXTENSION_VERSION_RULE}.test(v)) { process.stderr.write("ERROR: could not convert string to float: '" + v + "'\\n"); process.exit(1); } }
`;

// az falso: los hilos de un pedido en un JSON
const AZ_FALSO = AZ_VERSION_CHECK + String.raw`
const fs = require('fs');
const f = process.env.FAKE_STATE;
const s = JSON.parse(fs.readFileSync(f, 'utf8'));
const a = process.argv.slice(2);
const recurso = a[a.indexOf('--resource') + 1];
const metodo = a.includes('--http-method') ? a[a.indexOf('--http-method') + 1] : 'GET';
const cuerpo = a.includes('--in-file') ? JSON.parse(fs.readFileSync(a[a.indexOf('--in-file') + 1], 'utf8')) : null;
const par = (k) => { const x = a.find((y) => y.startsWith(k + '=')); return x ? x.slice(k.length + 1) : null; };
s.llamadas.push(metodo + ' ' + recurso);
let out = null;
if (recurso === 'pullRequestThreads' && metodo === 'GET') out = { value: s.hilos };
else if (recurso === 'pullRequestThreads' && metodo === 'POST') { const h = { id: 300 + s.hilos.length, status: cuerpo.status, comments: [{ id: 1, content: cuerpo.comments[0].content }] }; s.hilos.push(h); out = h; }
else if (recurso === 'pullRequestThreadComments' && metodo === 'PATCH') { const h = s.hilos.find((x) => String(x.id) === par('threadId')); h.comments[0].content = cuerpo.content; out = h.comments[0]; }
fs.writeFileSync(f, JSON.stringify(s));
process.stdout.write(JSON.stringify(out));
`;

test('T12 AzureDevOps_HiloCerrado_CreaYEdita', async (t) => {
  const d = tmp(t, 'status-az-');
  const fake = path.join(d, 'az.js');
  fs.writeFileSync(fake, AZ_FALSO);
  const st = path.join(d, 'estado.json');
  fs.writeFileSync(st, JSON.stringify({ llamadas: [], hilos: [] }));
  const marca = CONTRATO.statusMarker('k1');
  const ctx = { env: { ...process.env, TYCON_ADO_CMD: fake, FAKE_STATE: st }, root: ROOT, repo: { org: 'acme', project: 'Proyecto', repo: 'portal' } };
  const conector = require(path.join(ROOT, 'integrations', 'azure-devops', 'scripts', 'connector.js'));
  const r1 = await conector.run('change-request.status-comment', { number: 5, key: 'k1', text: `${marca}\nuno` }, ctx);
  assert.ok(r1.ok && r1.value.created, JSON.stringify(r1));
  const r2 = await conector.run('change-request.status-comment', { number: 5, key: 'k1', text: `${marca}\ndos` }, ctx);
  assert.ok(r2.ok && !r2.value.created, JSON.stringify(r2));
  const s = JSON.parse(fs.readFileSync(st, 'utf8'));
  assert.strictEqual(s.hilos.length, 1);
  assert.strictEqual(s.hilos[0].status, 'closed', 'un hilo activo trabaría la entrada del pedido');
  assert.strictEqual(s.hilos[0].comments[0].content, `${marca}\ndos`);
  // la tarjeta también la declara (T-539): la prueba de abajo la mide
  const man = JSON.parse(fs.readFileSync(path.join(ROOT, 'integrations', 'azure-devops', 'integration.json'), 'utf8'));
  assert.ok(man.operations.includes('work-item.status-comment'));
});

// ── T-539: la tarjeta de Azure DevOps, GitLab y ClickUp ─────────────────────────────────────────────────

/**
 * Cómo devuelve Azure DevOps el comentario de una tarjeta. No se midió contra el servicio: por eso la prueba corre en
 * las tres formas posibles y el conector tiene que encontrar su comentario en todas. `markdown`: el texto tal cual se
 * mandó; `html-sin-comentarios`: HTML saneado que borra los comentarios HTML (el peor caso: la marca oculta se pierde);
 * `html-escapado`: HTML con «<» y «>» escritos como entidades.
 */
const AZ_TARJETA_FALSO = AZ_VERSION_CHECK + String.raw`
const fs = require('fs');
const f = process.env.FAKE_STATE;
const s = JSON.parse(fs.readFileSync(f, 'utf8'));
const a = process.argv.slice(2);
const recurso = a[a.indexOf('--resource') + 1];
const metodo = a.includes('--http-method') ? a[a.indexOf('--http-method') + 1] : 'GET';
const cuerpo = a.includes('--in-file') ? JSON.parse(fs.readFileSync(a[a.indexOf('--in-file') + 1], 'utf8')) : null;
const par = (k) => { const x = a.find((y) => y.startsWith(k + '=')); return x ? x.slice(k.length + 1) : null; };
s.llamadas.push([metodo, recurso, par('format'), par('continuationToken'), par('project'), par('workItemId'), par('commentId')].join(' '));
const guardar = (t) => {
  if (s.forma === 'markdown') return t;
  if (s.forma === 'html-escapado') return '<p>' + t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') + '</p>';
  return '<div>' + t.replace(/<!--[\s\S]*?-->/g, '').replace(/\n/g, '<br>') + '</div>';
};
let out = null;
if (s.caer && s.caer === par('continuationToken')) { process.stderr.write('Max retries exceeded'); process.exit(1); }
if (recurso === 'comments' && metodo === 'GET') {
  const desde = Number(par('continuationToken') || 0);
  const pagina = s.comentarios.slice(desde, desde + s.porPagina);
  out = { totalCount: s.comentarios.length, count: pagina.length, comments: pagina };
  if (desde + s.porPagina < s.comentarios.length) out.continuationToken = String(desde + s.porPagina);
} else if (recurso === 'comments' && metodo === 'POST') {
  const k = { id: 500 + s.comentarios.length, text: guardar(cuerpo.text), createdBy: { uniqueName: 'yo' } };
  s.comentarios.push(k); out = k;
} else if (recurso === 'comments' && metodo === 'PATCH') {
  const k = s.comentarios.find((x) => String(x.id) === par('commentId'));
  k.text = guardar(cuerpo.text); out = k;
}
fs.writeFileSync(f, JSON.stringify(s));
process.stdout.write(JSON.stringify(out));
`;

function tarjetaAzure(t, estado) {
  const d = tmp(t, 'status-az-wi-');
  const fake = path.join(d, 'az.js');
  fs.writeFileSync(fake, AZ_TARJETA_FALSO);
  const st = path.join(d, 'estado.json');
  fs.writeFileSync(st, JSON.stringify({ llamadas: [], comentarios: [], porPagina: 200, forma: 'markdown', ...estado }));
  const repo = path.join(d, 'historias');
  fs.mkdirSync(path.join(repo, '.tycon'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.tycon', 'work-items.yaml'), 'org: acme\nproject: Proyecto\n');
  const ctx = { env: { ...process.env, TYCON_ADO_CMD: fake, FAKE_STATE: st }, root: ROOT, configProblem: () => null, configValue: () => null };
  const conector = require(path.join(ROOT, 'integrations', 'azure-devops', 'scripts', 'connector.js'));
  const pedir = (texto, key = 'k1') => conector.run('work-item.status-comment', { id: 77, key, text: `${CONTRATO.statusMarker(key)}\n${texto}`, repoDir: repo }, ctx);
  return { pedir, leer: () => JSON.parse(fs.readFileSync(st, 'utf8')) };
}

test('T13 AzureDevOps_Tarjeta_LaMarcaSobreviveAlHtml: en las tres formas crea una vez y después edita', async (t) => {
  for (const forma of ['markdown', 'html-sin-comentarios', 'html-escapado']) {
    // un comentario de otra ejecución cuya clave empieza igual: no es el de ésta
    const a = tarjetaAzure(t, { forma, comentarios: [{ id: 40, text: `<sub>${CONTRATO.statusToken('k1-2')}</sub> de otra ejecución` }] });
    const r1 = await a.pedir('uno');
    assert.ok(r1.ok && r1.value.created, `${forma}: ${JSON.stringify(r1)}`);
    const r2 = await a.pedir('dos');
    assert.ok(r2.ok && !r2.value.created && r2.value.id === r1.value.id, `${forma}: ${JSON.stringify(r2)}`);
    const s = a.leer();
    assert.strictEqual(s.comentarios.length, 2, `${forma}: uno solo de esta ejecución, editado`);
    const mio = s.comentarios.find((k) => k.id === r1.value.id);
    assert.match(mio.text, /dos/, forma);
    assert.ok(CONTRATO.hasStatusMark(mio.text, 'k1'), `${forma}: la marca a la vista sobrevive en lo que devuelve Azure`);
    if (forma === 'html-sin-comentarios') assert.ok(!mio.text.includes(CONTRATO.statusMarker('k1')), 'en el peor caso la marca oculta se pierde: por eso va a la vista');
    assert.match(s.comentarios.find((k) => k.id === 40).text, /de otra ejecución/, 'el de la otra clave no se toca');
    assert.deepStrictEqual(s.llamadas.filter((l) => !l.startsWith('GET')).map((l) => l.split(' ').slice(0, 3).join(' ')), ['POST comments markdown', 'PATCH comments markdown'], `${forma}: escribe en markdown`);
    assert.ok(s.llamadas.every((l) => l.includes(' Proyecto 77')), 'la ruta lleva el proyecto y la tarjeta');
  }
  // con el mismo texto y en markdown, no lo toca
  const b = tarjetaAzure(t, {});
  await b.pedir('igual');
  const r3 = await b.pedir('igual');
  assert.ok(r3.ok && r3.value.unchanged, JSON.stringify(r3));
});

test('T14 AzureDevOps_Tarjeta_LeeTodasLasPaginas_YUnaCortadaNoCrea', async (t) => {
  const viejos = Array.from({ length: 3 }, (_, i) => ({ id: 10 + i, text: `comentario ${i}` }));
  // el suyo está en la segunda página: lo encuentra y lo edita
  const a = tarjetaAzure(t, { porPagina: 2, comentarios: [...viejos, { id: 20, text: `<div><sub>${CONTRATO.statusToken('k1')}</sub><br>uno</div>` }] });
  const r1 = await a.pedir('dos');
  assert.ok(r1.ok && r1.value.id === 20 && !r1.value.created, JSON.stringify(r1));
  assert.strictEqual(a.leer().comentarios.length, 4);
  // la segunda página no se pudo leer: no_medido, y no crea un segundo comentario
  const b = tarjetaAzure(t, { porPagina: 2, caer: '2', comentarios: [...viejos, { id: 20, text: `<sub>${CONTRATO.statusToken('k1')}</sub>` }] });
  const r2 = await b.pedir('dos');
  assert.strictEqual(r2.ok, false);
  assert.strictEqual(r2.reason, 'no_medido', JSON.stringify(r2));
  assert.ok(!b.leer().llamadas.some((l) => /^(POST|PATCH)/.test(l)), 'sin la lista entera no escribe');
});

// glab falso: las notas de un issue y de un merge request; `user` es la cuenta de esta máquina
const GLAB_FALSO = String.raw`
const fs = require('fs');
const f = process.env.FAKE_STATE;
const s = JSON.parse(fs.readFileSync(f, 'utf8'));
const a = process.argv.slice(2);
const metodo = a[a.indexOf('--method') + 1];
const ruta = a[a.indexOf('--method') + 2];
const cuerpo = a.includes('--input') ? JSON.parse(fs.readFileSync(a[a.indexOf('--input') + 1], 'utf8')) : null;
s.llamadas.push(a[a.indexOf('--hostname') + 1] + ' ' + metodo + ' ' + ruta.split('?')[0]);
const donde = (/^projects\/[^/]+\/((issues|merge_requests)\/\d+)\/notes/.exec(ruta) || [])[1];
const notas = donde ? (s.notas[donde] = s.notas[donde] || []) : null;
let out = null;
if (ruta === 'user') out = { username: 'yo' };
else if (notas && metodo === 'GET') out = /[?&]page=1\b/.test(ruta) ? notas : [];
else if (notas && metodo === 'POST') { const k = { id: 900 + notas.length, body: cuerpo.body, author: { username: 'yo' }, system: false }; notas.push(k); out = k; }
else if (notas && metodo === 'PUT') { const id = Number(ruta.split('/').pop()); const k = notas.find((x) => x.id === id); k.body = cuerpo.body; out = k; }
fs.writeFileSync(f, JSON.stringify(s));
process.stdout.write(JSON.stringify(out));
`;

test('T15 GitLab_IssueYPedido_CreaEditaYNoTocaAjeno', async (t) => {
  const d = tmp(t, 'status-gl-');
  const fake = path.join(d, 'glab.js');
  fs.writeFileSync(fake, GLAB_FALSO);
  const st = path.join(d, 'estado.json');
  const marca = CONTRATO.statusMarker('k1');
  fs.writeFileSync(st, JSON.stringify({ llamadas: [], notas: { 'issues/7': [
    { id: 1, body: `${marca}\nde otro`, author: { username: 'otro' }, system: false },
    { id: 2, body: `${marca}\ncambió la etiqueta`, author: { username: 'yo' }, system: true },
  ] } }));
  const arbol = path.join(d, 'arbol');
  fs.mkdirSync(arbol);
  const repo = path.join(d, 'historias');
  fs.mkdirSync(path.join(repo, '.tycon'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.tycon', 'work-items.yaml'), 'repo: grupo/web\n');
  const ctx = { env: { ...process.env, TYCON_GLAB_CMD: fake, FAKE_STATE: st, TYCON_TREE: arbol }, root: ROOT, repo: { namespace: 'grupo', repo: 'web' } };
  const conector = require(path.join(ROOT, 'integrations', 'gitlab', 'scripts', 'connector.js'));
  // en el issue de la historia
  const i1 = await conector.run('work-item.status-comment', { id: 7, key: 'k1', text: `${marca}\nuno`, repoDir: repo }, ctx);
  assert.ok(i1.ok && i1.value.created, JSON.stringify(i1));
  const i2 = await conector.run('work-item.status-comment', { id: 7, key: 'k1', text: `${marca}\ndos`, repoDir: repo }, ctx);
  assert.ok(i2.ok && !i2.value.created && i2.value.id === i1.value.id, JSON.stringify(i2));
  const i3 = await conector.run('work-item.status-comment', { id: 7, key: 'k1', text: `${marca}\ndos`, repoDir: repo }, ctx);
  assert.ok(i3.ok && i3.value.unchanged, JSON.stringify(i3));
  // en el pedido de cambio
  const p1 = await conector.run('change-request.status-comment', { number: 5, key: 'k1', text: `${marca}\nuno` }, ctx);
  const p2 = await conector.run('change-request.status-comment', { number: 5, key: 'k1', text: `${marca}\ndos` }, ctx);
  assert.ok(p1.ok && p1.value.created && p2.ok && !p2.value.created, JSON.stringify([p1, p2]));
  const s = JSON.parse(fs.readFileSync(st, 'utf8'));
  assert.strictEqual(s.notas['issues/7'].find((k) => k.id === 1).body, `${marca}\nde otro`, 'la ajena con la marca no se toca');
  assert.strictEqual(s.notas['issues/7'].find((k) => k.id === 2).body, `${marca}\ncambió la etiqueta`, 'una nota del sistema no se toca');
  assert.strictEqual(s.notas['issues/7'].filter((k) => k.author.username === 'yo' && !k.system).length, 1, 'una sola en el issue, editada');
  assert.deepStrictEqual(s.notas['merge_requests/5'].map((k) => k.body), [`${marca}\ndos`], 'una sola en el pedido, editada');
  assert.ok(s.llamadas.every((l) => l.startsWith('gitlab.com ')), 'el servidor va en la línea');
  assert.ok(s.llamadas.some((l) => l.includes('projects/grupo%2Fweb/issues/7/notes')));
  for (const n of ['gitlab', 'clickup']) {
    const man = JSON.parse(fs.readFileSync(path.join(ROOT, 'integrations', n, 'integration.json'), 'utf8'));
    assert.ok(man.operations.includes('work-item.status-comment'), `${n} declara la tarjeta`);
  }
});

test('T16 ClickUp_Tarea_MarcaALaVista_LeeTodasLasPaginas_YNoTocaAjeno', async (t) => {
  const { arrancarClickupFalso } = require(path.join(ROOT, 'scripts', 'tests', 'lib', 'fake-clickup.js'));
  const token = ['pk', '7001', 'prueba'].join('_');
  // 30 comentarios antes: el de esta ejecución es el más viejo, en la segunda página de 25
  const hilo = [{ id: 'c900', comment_text: `${CONTRATO.statusToken('k1')}\nuno`, user: { id: 7001 }, date: '1000' },
    { id: 'c901', comment_text: `${CONTRATO.statusToken('k1')}\nde otra persona`, user: { id: 8002 }, date: '1001' },
    ...Array.from({ length: 30 }, (_, i) => ({ id: `h${i}`, comment_text: `charla ${i}`, user: { id: 8002 }, date: String(2000 + i) }))];
  const api = await arrancarClickupFalso({ token, st: { tareas: { a1: { id: 'a1', status: { status: 'Open', type: 'open' }, list: { id: 'l1' }, tags: [] } }, hilo: { a1: hilo } } });
  t.after(() => api.cerrar());
  const repo = tmp(t, 'status-cu-');
  fs.mkdirSync(path.join(repo, '.tycon'));
  fs.writeFileSync(path.join(repo, '.tycon', 'work-items.yaml'), 'org: "1234567"\n');
  const ctx = { env: { ...process.env, TYCON_CLICKUP_API_URL: api.base }, root: ROOT, secretState: () => ({ present: true }), readSecret: () => token };
  const conector = require(path.join(ROOT, 'integrations', 'clickup', 'scripts', 'connector.js'));
  const pedir = (texto, id = 'a1') => conector.run('work-item.status-comment', { id, key: 'k1', text: `${CONTRATO.statusMarker('k1')}\n${texto}`, repoDir: repo }, ctx);
  const r1 = await pedir('dos');
  assert.ok(r1.ok && !r1.value.created && r1.value.id === 'c900', JSON.stringify(r1));
  assert.ok(api.llamadas.some((l) => l.method === 'GET' && (l.query.start_id || [])[0]), 'pidió la segunda página');
  const mio = api.st.hilo.a1.find((k) => k.id === 'c900');
  assert.strictEqual(mio.comment_text, `${CONTRATO.statusToken('k1')}\ndos`, 'texto plano: la marca va a la vista, sin el comentario HTML');
  assert.strictEqual(api.st.hilo.a1.find((k) => k.id === 'c901').comment_text, `${CONTRATO.statusToken('k1')}\nde otra persona`, 'el ajeno no se toca');
  const r2 = await pedir('dos');
  assert.ok(r2.ok && r2.value.unchanged, JSON.stringify(r2));
  // en una tarea sin el suyo, lo crea una vez y sin avisar a nadie
  api.st.tareas.b2 = { id: 'b2', status: { status: 'Open', type: 'open' }, list: { id: 'l1' }, tags: [] };
  const r3 = await pedir('uno', 'b2');
  const r4 = await pedir('dos', 'b2');
  assert.ok(r3.ok && r3.value.created && r4.ok && r4.value.id === r3.value.id, JSON.stringify([r3, r4]));
  assert.strictEqual(api.st.hilo.b2.length, 1);
  assert.strictEqual(api.llamadas.find((l) => l.method === 'POST' && /\/comment$/.test(l.ruta)).cuerpo.notify_all, false);
});

test('T17 Configuracion_ApagaElComentario: pipeline.status_comment off en el perfil de la organización', (t) => {
  const home = tmp(t, 'status-casa-');
  const arnes = tmp(t, 'status-arnes-');
  const env = { HOME: home, USERPROFILE: home, TYCON_HOME: path.join(home, '.tycon') };
  assert.strictEqual(W.apagado({ env, home, arnes }), null, 'sin valor, prendido');
  fs.writeFileSync(path.join(arnes, 'team-profile.json'), JSON.stringify({ pipeline: { status_comment: 'off' } }));
  assert.match(W.apagado({ env, home, arnes }), /pipeline\.status_comment/);
  fs.writeFileSync(path.join(arnes, 'team-profile.json'), JSON.stringify({ pipeline: { status_comment: 'on' } }));
  assert.strictEqual(W.apagado({ env, home, arnes }), null);
  assert.strictEqual(W.apagado({ env: { ...env, TYCON_STATUS_COMMENT: '0' }, home, arnes }), 'TYCON_STATUS_COMMENT=0', 'la variable sigue valiendo');
  // un valor fuera de la lista no apaga nada: la configuración rota no se lee como «apagado»
  fs.writeFileSync(path.join(arnes, 'team-profile.json'), JSON.stringify({ pipeline: { status_comment: 'no' } }));
  assert.strictEqual(W.apagado({ env, home, arnes }), null);
});

test('T18 Escritor_ApagadoPorConfiguracion_NoLlama', async (t) => {
  const j = corrida(t);
  const p = plataformaFalsa();
  const r = await W.writeFor({ marker: j.marker, stateDir: j.estado, env: {}, run: p.run, matrix: () => MATRIZ, repo: { org: 'acme', repo: 'portal' }, steps: PASOS, now: AHORA, off: 'pipeline.status_comment en off (perfil)' });
  assert.strictEqual(r.off, true);
  assert.strictEqual(p.llamadas.length, 0);
});

// 🔴 Falla con: el escritor de fondo que deja su copia del marcador en la carpeta temporal de quien lanzó marker.js
// (T-1879). Nadie lo espera: con la máquina cargada la copia seguía ahí cuando la suite ya había terminado, y el control
// de restos de las portables la contaba (atdd-skip.test.js, rojo en public-ci). Mide también que el escritor llega a
// correr y borra su copia, y que una copia vieja de un escritor que no la leyó se barre.
test('T19 Lanzar_NoDejaNadaEnLaCarpetaTemporal_YElEscritorBorraSuCopia', async (t) => {
  const { fakeHomeEnv } = require(path.join(__dirname, 'lib', 'fake-home.js'));
  const casa = tmp(t, 'status-lanzar-casa-');
  const temporal = tmp(t, 'status-lanzar-tmp-');
  const runDir = path.join(casa, 'run', '9.9-uno');
  fs.mkdirSync(runDir, { recursive: true });
  const copias = path.join(require(path.join(SCRIPTS, 'lib', 'state-dir.js')).stateDir(casa), 'status-comment-copies');
  fs.mkdirSync(copias, { recursive: true });
  const vieja = path.join(copias, 'vieja.json');
  fs.writeFileSync(vieja, '{}');
  const haceAnios = new Date('2020-01-01T00:00:00Z');
  fs.utimesSync(vieja, haceAnios, haceAnios);
  const marker = { storyId: '9.9', runDir, repoPath: casa, storyPath: 'specs/no-esta.md', startedAt: AHORA };
  // lanza en un proceso con la casa y la carpeta temporal de la prueba, y lista la temporal apenas vuelve `launch`
  const guion = `const W = require(${JSON.stringify(path.join(SCRIPTS, 'lib', 'status-comment-writer.js'))});
W.launch({ marker: ${JSON.stringify(marker)} });
process.stdout.write(JSON.stringify(require('fs').readdirSync(require('os').tmpdir())));`;
  const env = { ...process.env, ...fakeHomeEnv(casa), TYCON_HOME: path.join(casa, '.tycon'), TMPDIR: temporal, TMP: temporal, TEMP: temporal };
  delete env.TYCON_STATUS_COMMENT;
  const r = require('child_process').spawnSync(process.execPath, ['-e', guion], { env, encoding: 'utf8', windowsHide: true });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual(JSON.parse(r.stdout), [], 'launch no deja nada en la carpeta temporal de quien lo lanza');
  assert.ok(!fs.existsSync(vieja), 'la copia vieja de un escritor que no la leyó se barre');
  // el escritor corre: escribe su huella en la carpeta de la ejecución y borra su copia
  const { esperarHasta } = require(path.join(ROOT, 'scripts', 'tests', 'lib', 'time-budget.js'));
  const quedan = () => fs.readdirSync(copias).filter((n) => n.endsWith('.json'));
  await esperarHasta(() => fs.existsSync(path.join(runDir, W.ARCHIVO)) && quedan().length === 0, { que: 'el escritor de fondo corre y borra su copia', tope: 60000 });
  assert.ok(fs.existsSync(path.join(runDir, W.ARCHIVO)), 'el escritor de fondo corrió');
  assert.deepStrictEqual(quedan(), [], 'el escritor borra su copia al leerla');
  assert.deepStrictEqual(fs.readdirSync(temporal), [], 'y tampoco deja nada en la carpeta temporal');
});

test('T20 AzVersions_TheExtensionReadsThemAll: toda versión que el arnés le pasa a az se lee como la lee la extensión', () => {
  // 🔴 rojo antes de T-2269: la tarjeta de Azure DevOps pedía «7.1-preview.4» y ningún comentario salía
  for (const v of ['7.1', '7.1-preview', '5.0']) assert.ok(extensionReads(v), v);
  for (const v of ['7.1-preview.4', '7.1.4', '']) assert.ok(!extensionReads(v), v);
  const { spawnSync } = require('child_process');
  const ls = spawnSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  assert.strictEqual(ls.status, 0, `git ls-files: ${ls.stderr}`);
  // esta prueba se salta a sí misma: sus ejemplos no son llamadas a az
  const self = path.relative(ROOT, __filename).split(path.sep).join('/');
  const files = ls.stdout.split('\0').filter((f) => f !== self && /\.(js|sh|ps1|md|json|ya?ml)$/.test(f));
  // en un arreglo de argumentos: '--api-version', '<v>'; en un comando escrito: --api-version <v> o --api-version=<v>.
  // En un comando escrito la versión termina también en un acento grave o una comilla que cierran la palabra: una guía
  // que lo escribe entre acentos graves le pasa la versión sin el acento de cierre
  const inArray = /['"`]--api-version['"`]\s*,\s*([^\s,)\]]+)/g;
  const inCommand = /--api-version(?:\s+|=)([^\s,)\]]+?)(?=['"`]?(?:[\s,)\]]|$))/g;
  // `{ value, readable }` de cada versión que el texto le pasa a az
  const versionsIn = (text) => {
    const out = [];
    for (const rx of [inArray, inCommand]) {
      for (const m of text.matchAll(rx)) {
        const raw = m[1];
        const literal = /^(['"`])([^'"`]*)\1$/.exec(raw);
        const value = literal ? literal[2] : raw.replace(/^["'`]|["'`]$/g, '');
        // una lista de banderas (el freno de producción las enumera) no le pasa una versión a az
        if (value.startsWith('-')) continue;
        // una variable no se puede medir acá: con ella la prueba no sabría qué recibe az
        out.push({ value, readable: !(/[$]/.test(value) || (rx === inArray && !literal) || !extensionReads(value)) });
      }
    }
    return out;
  };
  // 🔴 rojo antes: entre acentos graves la versión salía «7.1`» y la extensión no la leía
  assert.deepStrictEqual(versionsIn('`az devops invoke --api-version 7.1`'), [{ value: '7.1', readable: true }]);
  assert.deepStrictEqual(versionsIn("az devops invoke --api-version '7.1'"), [{ value: '7.1', readable: true }]);
  // entre acentos graves, una versión que la extensión no lee sigue en rojo
  assert.deepStrictEqual(versionsIn('`az devops invoke --api-version 7.1-preview.4`'), [{ value: '7.1-preview.4', readable: false }]);
  // una versión armada con otro texto, o vacía, no se puede medir: sigue en rojo
  assert.deepStrictEqual(versionsIn("'az devops invoke --api-version ' + v"), [{ value: '', readable: false }]);
  assert.deepStrictEqual(versionsIn('az devops invoke --api-version 7.1"-preview.4"'), [{ value: '7.1"-preview.4', readable: false }]);
  const seen = [];
  const unreadable = [];
  for (const f of files) {
    let text = '';
    try { text = fs.readFileSync(path.join(ROOT, f), 'utf8'); } catch (_) { continue; }
    if (!text.includes('--api-version')) continue;
    for (const { value, readable } of versionsIn(text)) {
      seen.push(value);
      if (!readable) unreadable.push(`${f}: ${value}`);
    }
  }
  assert.ok(seen.length >= 20, `encontró ${seen.length} versiones: la búsqueda dejó de ver las llamadas a az`);
  assert.deepStrictEqual(unreadable, [], 'versiones que la extensión de az no puede leer (falla antes de llamar a la plataforma)');
});
