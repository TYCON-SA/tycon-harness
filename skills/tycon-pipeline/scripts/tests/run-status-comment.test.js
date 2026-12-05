'use strict';
/**
 * run-status-comment.test.js — T-521: un comentario vivo de la ejecución en el pedido y en la tarjeta.
 *
 * Mide el texto (pasos, los tres estados de criterio, sin matriz, sin sitio, sin el texto de los criterios cuando la
 * historia es de otro repo, el tope), el escritor (escribe sólo si el texto cambió, una falla de la plataforma no frena
 * y se reintenta, un conector que no lo atiende no se insiste, apagado con la variable) y los conectores de GitHub y
 * Azure DevOps contra plataformas falsas (crean una vez, después editan, y nunca editan uno ajeno).
 * Nada sale a una plataforma de verdad: gh y az son guiones de prueba (TYCON_GH_CMD, TYCON_ADO_CMD).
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

// az falso: los hilos de un pedido en un JSON
const AZ_FALSO = String.raw`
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
  // la tarjeta en Azure DevOps todavía no: no la declara, y la capa contesta no_soportado
  const man = JSON.parse(fs.readFileSync(path.join(ROOT, 'integrations', 'azure-devops', 'integration.json'), 'utf8'));
  assert.ok(!man.operations.includes('work-item.status-comment'));
});
