'use strict';
// story-trail.test.js — T-520: la historia de punta a punta en una página del sitio.
//
// Por qué: el detalle de una ejecución en el sitio mostraba los tiempos, los controles, las firmas y los commits, pero
// no qué pedía la historia, qué decía el plan aprobado ni quién revisó y qué encontró. Esos datos quedaban en la
// máquina (la historia, `.advisors/pipeline-runs/<corrida>/`): el volcado que viaja al buzón no los llevaba.
//
// Rojo si: el volcado no trae la historia; el modelo del sitio no arma las cinco partes (requisito, plan, commits,
// pruebas, revisores) o publica un texto sin recortar; el detalle no las dibuja; lo que falta no dice «no medido».

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const RAIZ = path.join(__dirname, '..', '..');
const TRAIL = path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'story-trail.js');
const RUNS = path.join(RAIZ, 'scripts', 'nightly', 'dashboard', 'runs.js');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 't520-'));

/** Una historia con dos criterios, una carpeta de corrida con el plan aprobado, el registro de revisores y los hallazgos. */
function fixture() {
  const repo = tmp();
  fs.mkdirSync(path.join(repo, 'specs'));
  const storyPath = path.join(repo, 'specs', 'story-9.1-algo.md');
  fs.writeFileSync(storyPath, [
    '---', 'title: El tablero dice quién revisó', 'status: review', '---', '', '# Story 9.1', '',
    '## Acceptance Criteria', '',
    '1. **Given** una ejecución cerrada **When** se abre su detalle **Then** se ve el requisito.',
    `2. **Given** un plan aprobado **When** se abre el detalle **Then** se ven sus títulos. ${'x'.repeat(400)}`,
    '', '## Tasks', '',
  ].join('\n'));
  const runDir = path.join(repo, '.advisors', 'pipeline-runs', '9.1-20261205100000');
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, 'step-02-plan-aprobado.md'), '# Plan de la 9.1\n\n## Qué cambia\n\ntexto\n\n## Cómo se prueba\n\nmás texto\n');
  fs.writeFileSync(path.join(runDir, 'approvals.jsonl'), `${JSON.stringify({ que: 'plan', cuando: '2026-12-05T10:30:00.000Z', tipo: 'manual', quien: 'ana', via: 'click' })}\n`);
  fs.writeFileSync(path.join(runDir, 'review-roster.json'), JSON.stringify({
    version: 1, story: '9.1', implementer: { kind: 'sesion-principal', session_id: 'abc', model: 'opus' },
    reviewers: [
      { agent: 'tycon-story-validator', kind: 'subagente', model: 'sonnet', iter: 1 },
      { agent: 'tycon-silent-failure-hunter', kind: 'subagente', model: 'sonnet', iter: 1 },
      { agent: 'tycon-silent-failure-hunter', kind: 'subagente', model: 'sonnet', iter: 2 },
    ],
  }));
  fs.writeFileSync(path.join(runDir, 'findings.json'), JSON.stringify([
    { rule_id: 'SILENT-C2', severity: 'CRITICAL', advisor: 'tycon-silent-failure-hunter', file: 'a.js', disposition: 'fixed', reason: 'secreto del cliente' },
    { rule_id: 'VAL-W15', severity: 'WARNING', advisor: 'tycon-story-validator', file: 'b.md', disposition: 'deferred', reason: 'x' },
  ]));
  const marker = {
    storyId: '9.1', storyPath, repoPath: repo, runDir, sessionId: '11111111-1111-4111-8111-111111111111',
    startedAt: '2026-12-05T10:00:00Z', lastTouch: '2026-12-05T12:00:00Z', stepsCompleted: [0, 1, 2, 3, 4, 5],
    planApproval: { mode: 'user', at: '2026-12-05T10:30:00Z', via: 'click', planSha: 'f'.repeat(64) },
    checks: { tests: 'green', 'tests-suite': 'green', advisors: 'green' }, testsFailed: [],
    prs: { 'tycon-harness': 2400 },
  };
  return { repo, storyPath, runDir, marker };
}

test('T1 Volcado_TraeLaHistoria: requisito, plan y revisores salen de la máquina', () => {
  const { marker } = fixture();
  const h = require(TRAIL).historiaDelVolcado(marker);
  assert.equal(h.requisito.estado, 'leido');
  assert.equal(h.requisito.titulo, 'El tablero dice quién revisó');
  assert.deepEqual(h.requisito.criterios.map((c) => c.n), [1, 2]);
  assert.ok(h.requisito.criterios[1].texto.length <= 200, 'el texto de un criterio va recortado');
  assert.equal(h.plan.estado, 'leido');
  assert.deepEqual(h.plan.titulos, ['Plan de la 9.1', 'Qué cambia', 'Cómo se prueba']);
  assert.equal(h.revisores.estado, 'leido');
  assert.deepEqual(h.revisores.implementa, { tipo: 'sesion-principal', modelo: 'opus' });
  const hunter = h.revisores.revisaron.find((r) => r.agente === 'tycon-silent-failure-hunter');
  assert.deepEqual(hunter, { agente: 'tycon-silent-failure-hunter', modelo: 'sonnet', vueltas: 2 });
  assert.deepEqual(h.revisores.hallazgos.por_revisor['tycon-silent-failure-hunter'], { total: 1, criticos: 1, arreglados: 1, diferidos: 0, otros: 0, reglas: ['SILENT-C2'] });
  assert.ok(!JSON.stringify(h).includes('secreto del cliente'), 'el motivo de un hallazgo no viaja');
  assert.ok(!JSON.stringify(h).includes('a.js'), 'el archivo de un hallazgo no viaja');
});

test('T2 Volcado_SinCarpetaNiHistoria_DiceNoMedido', () => {
  const h = require(TRAIL).historiaDelVolcado({ storyId: '9.2', storyPath: '/no/existe.md', runDir: '/no/existe' });
  assert.equal(h.requisito.estado, 'no_medido');
  assert.match(h.requisito.motivo, /historia/);
  assert.equal(h.plan.estado, 'no_medido');
  assert.equal(h.revisores.estado, 'no_medido');
  assert.doesNotThrow(() => require(TRAIL).historiaDelVolcado(null));
});

test('T3 Modelo_ArmaLasCincoPartes', () => {
  const { marker } = fixture();
  const historia = require(TRAIL).historiaDelVolcado(marker);
  const runs = require(RUNS);
  const c = runs.modeloDeCorrida({ marker, gates: [], historia, cambio: { estado: 'medido', repos: 1, archivos: 3 } });
  assert.ok(c.historia, 'el modelo de la ejecución trae su historia');
  assert.deepEqual(Object.keys(c.historia).sort(), ['commits', 'plan', 'pruebas', 'requisito', 'revisores']);
  assert.equal(c.historia.requisito.criterios.length, 2);
  assert.equal(c.historia.plan.aprobado.via, 'click');
  assert.deepEqual(c.historia.pruebas, { estado: 'medido', controles: { tests: 'green', 'tests-suite': 'green' }, fallaron: 0 });
  assert.deepEqual(c.historia.commits.pedidos, [{ repo: 'tycon-harness', numero: 2400 }]);
  assert.equal(c.historia.revisores.revisaron.length, 2);
});

test('T4 Modelo_VolcadoViejo_CadaParteDiceNoMedido', () => {
  const runs = require(RUNS);
  const c = runs.modeloDeCorrida({ marker: { storyId: '9.3', startedAt: '2026-12-05T10:00:00Z' }, gates: [] });
  for (const k of ['requisito', 'plan', 'pruebas', 'revisores']) {
    assert.equal(c.historia[k].estado, 'no_medido', `${k}: sin datos es «no medido», nunca vacío`);
    assert.ok(c.historia[k].motivo, `${k}: con su motivo`);
  }
});

test('T5 Detalle_DibujaLaHistoria', () => {
  const { marker, repo } = fixture();
  const runs = require(RUNS);
  const dir = path.join(repo, 'registro');
  fs.mkdirSync(dir);
  const historia = require(TRAIL).historiaDelVolcado(marker);
  fs.writeFileSync(path.join(dir, '9.1-2026-12-05T1200.json'), JSON.stringify({ archivedAt: '2026-12-05T12:00:00Z', marker, gates: [], historia }));
  const M = runs.modelo(dir);
  const html = runs.render(M);
  // los bloques de la página, por búsqueda de texto sin distinguir mayúsculas (sin expresión regular sobre HTML)
  const bajo = html.toLowerCase();
  const bloques = (apertura) => {
    const out = [];
    for (let i = bajo.indexOf(apertura); i >= 0; i = bajo.indexOf(apertura, i + 1)) {
      const desde = i + apertura.length;
      const hasta = bajo.indexOf('</script', desde);
      if (hasta < 0) break;
      out.push(html.slice(desde, hasta));
    }
    return out;
  };
  const modelo = bloques('<script id="modelo" type="application/json">')[0];
  const scripts = bloques('<script>');
  const el = () => ({ innerHTML: '', textContent: '', value: '', checked: false, hidden: false, rows: [], dataset: {}, addEventListener() {}, querySelectorAll: () => [], querySelector: () => el(), classList: { add() {}, remove() {}, contains: () => false } });
  const nodos = {};
  const w = { location: { pathname: '/corridas', search: '', hash: '' }, history: { replaceState() {} } };
  w.window = w; w.parent = w;
  const documento = { addEventListener() {}, querySelectorAll: () => [], createElement: () => el(), getElementById: (id) => (id === 'modelo' ? { textContent: modelo } : (nodos[id] = nodos[id] || el())) };
  new Function('window', 'document', 'location', 'history', scripts[scripts.length - 1])(w, documento, w.location, w.history);
  const det = w.__detalle(JSON.parse(modelo).corridas[0]);
  let texto = '';
  for (let i = 0, dentro = false; i < det.length; i += 1) {
    if (det[i] === '<') dentro = true;
    else if (det[i] === '>') { dentro = false; texto += ' '; } else if (!dentro) texto += det[i];
  }
  texto = texto.split(/\s+/).join(' ');
  assert.match(texto, /La historia de punta a punta/);
  assert.match(texto, /El tablero dice quién revisó/);
  assert.match(texto, /Qué cambia/);
  assert.match(texto, /silent-failure-hunter/);
  assert.match(texto, /#2400/);
});
