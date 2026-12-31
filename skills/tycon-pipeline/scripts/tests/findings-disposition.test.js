'use strict';

/**
 * findings-disposition.test.js — la disposition `refuted` y el fin del aplanado mudo.
 *
 * Caso: un CRITICAL falso del story-validator se escribe con `disposition:"refuted"` y, si el schema no lo conoce,
 * `normalizeFindingRecord` lo aplana a 'open' EN SILENCIO. Resultado: el falso positivo
 * cuenta como deuda no accionada en las métricas, y write-followups lo persiste como checkbox abierto en la story
 * (deuda fantasma). Tres garantías, cada una con su test:
 *   1. 'refuted' es válido y se conserva (con su count propio en el summary).
 *   2. Un valor DESCONOCIDO se sigue coaccionando a 'open' pero AVISA (warnings en el output).
 *   3. 'refuted' sin reason degrada a 'open' con aviso — la refutación se documenta o no vale.
 *   4. write-followups marca los refuted como resueltos [x], no como deuda abierta [ ].
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const PIPELINE = path.join(__dirname, '..', 'pipeline.js');

function lab() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'finddisp-'));
  const spec = path.join(d, 'story-9.9-x.md');
  fs.writeFileSync(spec, [
    '---', 'story: "9.9"', 'title: "t"', 'status: in-progress', '---', '',
    '# Story 9.9', '', '## Acceptance Criteria', '', '1. algo', '',
  ].join('\n'));
  // El laboratorio trae su registro de revisores: `write-findings`
  // valida el firmante contra el roster de la corrida y, si no puede, AVISA. Sin roster acá, cada
  // caso de este archivo se llevaría de yapa un aviso que no tiene nada que ver con lo que mide
  // —la `disposition`— y los asserts sobre `warnings` dejarían de hablar de lo suyo.
  const runDir = path.join(d, '.advisors', 'pipeline-runs', '9.9-20260101000000');
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, 'review-roster.json'), `${JSON.stringify({
    version: 1, story: '9.9', written_by: 'on-advisor-run.js', ts: '2026-01-01T00:00:00Z',
    base_sha: null, tree_sha: null,
    implementer: { kind: 'sesion-principal', session_id: 's1', model: null },
    reviewers: [{ agent: 'a', kind: 'subagente', model: null, model_source: 'heredado', ts: null, iter: 1 }],
    iterations: 1, iterations_source: 'ledger',
  }, null, 2)}\n`);
  return { d, spec, runDir };
}

// Un `refuted` sólo se escribe con la constancia de un verificador que no es quien implementó: el
// laboratorio la deja en la carpeta de la corrida, con el mismo armado que usa `record-refutation`.
function dejarConstancia(runDir, { reviewer, rule, file }) {
  const refutation = require(path.join(__dirname, '..', 'lib', 'refutation.js'));
  const finding = { reviewer, rule, file, line: 1 };
  const c = refutation.build({ finding, authorReason: 'falso', verifier: { agent: 'general-purpose@2026-01-01T00:00:00Z', model: 'sonnet' },
    verdict: 'refutado', command: 'node probe.js', output: 'no se da' });
  fs.mkdirSync(path.join(runDir, 'refutations'), { recursive: true });
  fs.writeFileSync(path.join(runDir, 'refutations', `${refutation.idOf(finding)}.json`), JSON.stringify(c));
  // write-findings revalida al verificador contra el registro de lanzamientos (el HOME de juguete del laboratorio):
  // una constancia sola no alcanza, el agente tiene que figurar como lanzado.
  const ledger = path.join(path.dirname(path.dirname(path.dirname(runDir))), 'home', '.claude', '.tycon-pipeline', 'advisor-runs');
  fs.mkdirSync(ledger, { recursive: true });
  fs.writeFileSync(path.join(ledger, 's1.jsonl'), `${JSON.stringify({ ts: '2026-01-01T00:00:00Z', advisor: 'general-purpose', model: 'sonnet' })}\n`);
}

function writeFindings(labDir, spec, findings) {
  const fj = path.join(labDir, 'in.json');
  fs.writeFileSync(fj, JSON.stringify(findings));
  const out = execFileSync('node', [PIPELINE, 'write-findings', '--repo', labDir, '--story', spec, '--findings', fj], { encoding: 'utf8', env: { ...process.env, HOME: path.join(labDir, 'home'), USERPROFILE: path.join(labDir, 'home') } });
  return JSON.parse(out);
}

test('refuted se conserva, cuenta aparte, y NO queda como open', () => {
  const { d, spec, runDir } = lab();
  dejarConstancia(runDir, { reviewer: 'a', rule: 'VAL-C1', file: 'x.cs' });
  const r = writeFindings(d, spec, [
    { rule_id: 'VAL-C1', severity: 'CRITICAL', advisor: 'a', file: 'x.cs', line: 1, disposition: 'refuted', reason: 'falso positivo: releído de disco, el bloque no está' },
    { rule_id: 'W-1', severity: 'WARNING', advisor: 'a', file: 'y.cs', disposition: 'open', reason: 'r', sensitive: false },
  ]);
  assert.strictEqual(r.counts.refuted, 1);
  assert.strictEqual(r.counts.open, 1);
  const written = JSON.parse(fs.readFileSync(r.path, 'utf8'));
  assert.strictEqual(written.find((f) => f.rule_id === 'VAL-C1').disposition, 'refuted');
  assert.ok(!r.warnings, 'con valores válidos no debe haber warnings');
});

test('disposition desconocida coacciona a open PERO avisa (fin del aplanado mudo)', () => {
  const { d, spec } = lab();
  const r = writeFindings(d, spec, [
    { rule_id: 'Z-1', severity: 'WARNING', advisor: 'a', file: 'x.cs', disposition: 'banana', reason: 'r', sensitive: false },
  ]);
  assert.strictEqual(r.counts.open, 1);
  assert.ok(Array.isArray(r.warnings) && r.warnings.length === 1, 'debe avisar la coacción');
  assert.match(r.warnings[0], /banana/);
  assert.match(r.warnings[0], /Z-1/);
});

test('refuted SIN reason degrada a open con aviso — la refutación se documenta o no vale', () => {
  const { d, spec } = lab();
  const r = writeFindings(d, spec, [
    { rule_id: 'Q-1', severity: 'CRITICAL', advisor: 'a', file: 'x.cs', line: 1, disposition: 'refuted' },
  ]);
  assert.strictEqual(r.counts.refuted, 0);
  assert.strictEqual(r.counts.open, 1);
  assert.ok(r.warnings && r.warnings.some((w) => /sin reason/.test(w)));
});

test('write-followups: refuted queda [x] (cerrado), no deuda fantasma [ ]', () => {
  const { d, spec, runDir } = lab();
  dejarConstancia(runDir, { reviewer: 'a', rule: 'VAL-C1', file: 'x.cs' });
  const r = writeFindings(d, spec, [
    { rule_id: 'VAL-C1', severity: 'CRITICAL', advisor: 'a', file: 'x.cs', line: 1, disposition: 'refuted', reason: 'falso, refutado con evidencia' },
    { rule_id: 'W-1', severity: 'WARNING', advisor: 'a', file: 'y.cs', disposition: 'open', reason: 'deuda real' },
  ]);
  execFileSync('node', [PIPELINE, 'write-followups', '--story', spec, '--findings', r.path], { encoding: 'utf8' });
  const story = fs.readFileSync(spec, 'utf8');
  assert.match(story, /- \[x\] \*\*\[CRITICAL\]\*\* VAL-C1/);
  assert.match(story, /- \[ \] \*\*\[WARNING\]\*\* W-1/);
});

const { normalizeFindingRecord } = require(PIPELINE);

// ── 5. «false-positive» es «refuted» ─────────────────────────────────────────────────────
// El orquestador lo escribe así cuando un CRITICAL de mech-check lo refuta el advisor especializado.
// Coaccionarlo a 'open' con un aviso que nadie lee deja una deuda fantasma en la story.
test('normalizeFindingRecord: «false-positive» con reason queda como refuted, sin aviso', () => {
  const warnings = [];
  const r = normalizeFindingRecord({ rule_id: 'ACCOV-C1', severity: 'CRITICAL', advisor: 'mech-check',
    file: 'scripts/tests/x.test.sh', disposition: 'false-positive',
    reason: 'el matcher no escanea suites bash; confirmado por tycon-ac-coverage-checker' }, warnings);
  assert.equal(r.disposition, 'refuted');
  assert.deepEqual(warnings, [], `no tiene que avisar nada: ${warnings.join(' | ')}`);
});

test('normalizeFindingRecord: «false-positive» SIN reason degrada a open, igual que refuted', () => {
  const warnings = [];
  const r = normalizeFindingRecord({ rule_id: 'ACCOV-C1', severity: 'CRITICAL', disposition: 'false-positive', reason: '' }, warnings);
  assert.equal(r.disposition, 'open');
  assert.ok(warnings.some((w) => /sin reason/.test(w)), 'la refutación se documenta o no vale');
});

// ── Lo de antes sigue igual ────────────────────────────────────────────────────
// Guarda de no regresión: `fixed`, `waived`, `deferred` y `open` sin constancia se escriben tal cual.
test('Disposiciones_LoDeAntesSigueIgual', () => {
  const { d, spec } = lab();
  const r = writeFindings(d, spec, ['fixed', 'waived', 'deferred', 'open'].map((disposition, i) => (
    { rule_id: `K-${i}`, severity: 'WARNING', advisor: 'a', file: 'z.cs', disposition, reason: 'r', sensitive: false })));
  assert.deepStrictEqual([r.counts.fixed, r.counts.waived, r.counts.deferred, r.counts.open, r.counts.refuted], [1, 1, 1, 1, 0]);
  assert.ok(!r.warnings, 'sin avisos');
  const written = JSON.parse(fs.readFileSync(r.path, 'utf8'));
  assert.deepStrictEqual(written.map((f) => f.disposition), ['fixed', 'waived', 'deferred', 'open']);
  assert.ok(written.every((f) => !('refutation' in f)), 'ninguno trae constancia');
});

// ── el reporte de fricción del 3/12 (grupo E) ────────────────────────────────────────────────────────────────────

const wfCrudo = (labDir, extra) => {
  const { spawnSync } = require('child_process');
  return spawnSync('node', [PIPELINE, 'write-findings', ...extra], { encoding: 'utf8', env: { ...process.env, HOME: path.join(labDir, 'home'), USERPROFILE: path.join(labDir, 'home') } });
};

// 5.5 WriteFindings_Merge_SumaYActualiza — `--merge` lee lo que hay y suma o actualiza por regla, archivo y revisor;
// sin `--merge`, como siempre, reemplaza. 🔴 Falla con: `--merge` desconocido, o el archivo reemplazado entero.
test('5.5 WriteFindings_Merge_SumaYActualiza — --merge suma lo nuevo y actualiza lo repetido', () => {
  const { d, spec, runDir } = lab();
  writeFindings(d, spec, [
    { rule_id: 'A-1', severity: 'WARNING', advisor: 'a', file: 'x.cs', disposition: 'open', reason: 'primero' },
    { rule_id: 'B-1', severity: 'WARNING', advisor: 'a', file: 'y.cs', disposition: 'open', reason: 'queda' },
  ]);
  const fj = path.join(d, 'mas.json');
  fs.writeFileSync(fj, JSON.stringify([
    { rule_id: 'A-1', severity: 'WARNING', advisor: 'a', file: 'x.cs', disposition: 'fixed', reason: 'arreglado' },
    { rule_id: 'C-1', severity: 'WARNING', advisor: 'a', file: 'z.cs', disposition: 'open', reason: 'nuevo' },
  ]));
  const r = wfCrudo(d, ['--repo', d, '--story', spec, '--findings', fj, '--run-dir', runDir, '--merge']);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  const escrito = JSON.parse(fs.readFileSync(path.join(runDir, 'findings.json'), 'utf8'));
  assert.deepStrictEqual(escrito.map((f) => [f.rule_id, f.disposition]).sort(), [['A-1', 'fixed'], ['B-1', 'open'], ['C-1', 'open']]);
});

// 5.5 — la llave lleva el renglón y el revisor sin su anotación: arreglar uno de dos hallazgos de la misma regla en el
// mismo archivo no borra el otro, y `a (iter 3)` actualiza al de `a`. 🔴 Falla con: el del renglón 50 borrado.
test('5.5 WriteFindings_Merge_NoBorraElOtroRenglon — dos de la misma regla y archivo siguen siendo dos', () => {
  const { d, spec, runDir } = lab();
  writeFindings(d, spec, [
    { rule_id: 'A-1', severity: 'WARNING', advisor: 'a', file: 'x.cs', line: 10, disposition: 'open', reason: 'diez' },
    { rule_id: 'A-1', severity: 'WARNING', advisor: 'a', file: 'x.cs', line: 50, disposition: 'open', reason: 'cincuenta' },
  ]);
  const fj = path.join(d, 'mas.json');
  fs.writeFileSync(fj, JSON.stringify([{ rule_id: 'A-1', severity: 'WARNING', advisor: 'a (iter 2)', file: 'x.cs', line: 10, disposition: 'fixed', reason: 'arreglado' }]));
  const r = wfCrudo(d, ['--repo', d, '--story', spec, '--findings', fj, '--run-dir', runDir, '--merge']);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  const escrito = JSON.parse(fs.readFileSync(path.join(runDir, 'findings.json'), 'utf8'));
  assert.deepStrictEqual(escrito.map((f) => [f.line, f.disposition]).sort((x, y) => x[0] - y[0]), [[10, 'fixed'], [50, 'open']]);
});

// 2.9 Pipeline_Help_YStoryFaltante — `--help` muestra el uso del comando y sale 0; sin `--story`, un solo mensaje que
// nombra el comando y su forma. 🔴 Falla con: `--help` tomado como un argumento, o tres mensajes distintos.
test('2.9 Pipeline_Help_YStoryFaltante — --help dice el uso y la story faltante dice la forma', () => {
  const { d } = lab();
  const ayuda = wfCrudo(d, ['--help']);
  assert.strictEqual(ayuda.status, 0, ayuda.stderr);
  assert.match(ayuda.stdout, /node pipeline\.js write-findings\s+--story <spec\.md>/);
  assert.doesNotMatch(ayuda.stdout, /node pipeline\.js start /, 'sólo el uso del comando pedido');
  for (const cmd of ['write-findings', 'findings-status']) {
    const { spawnSync } = require('child_process');
    const r = spawnSync('node', [PIPELINE, cmd, '--repo', d], { encoding: 'utf8' });
    assert.strictEqual(r.status, 2, `${cmd}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, new RegExp(`pipeline\\.js ${cmd}: falta --story <ruta de la historia>\\. Uso:\\n  node pipeline\\.js ${cmd}`));
  }
});

// 2.4 WriteFindings_FirmanteDesconocido_DiceUnSoloNombre — el error dice que va un solo nombre y nombra las fuentes
// propias como se escriben. 🔴 Falla con: las fuentes como expresiones regulares (`^mech-check$`).
test('2.4 WriteFindings_FirmanteDesconocido_DiceUnSoloNombre — un solo nombre, y las fuentes por su nombre', () => {
  const { d, spec } = lab();
  const fj = path.join(d, 'f.json');
  fs.writeFileSync(fj, JSON.stringify([{ rule_id: 'A-1', severity: 'WARNING', advisor: 'a, b', file: 'x.cs', disposition: 'open', reason: 'r' }]));
  const r = wfCrudo(d, ['--repo', d, '--story', spec, '--findings', fj]);
  const todo = r.stdout + r.stderr;
  assert.match(todo, /Va un solo nombre, exacto; si lo vieron varios, una entrada por cada uno/);
  assert.match(todo, /mech-check, pipeline, adversarial-verify, pase adversarial, orquestador/);
  assert.doesNotMatch(todo, /\^mech-check\$/);
});
