#!/usr/bin/env node
/**
 * Tests de runtime-matrix.js (regla DODRT-C6) — cubre los caminos de bypass que la
 * capa existe para cerrar. Correr: node runtime-matrix.test.js (exit 0 OK / 1 fail).
 *
 * Va por partes (lib/suite-parts.js): cada caso es una prueba con nombre, y ninguno puede depender de lo que dejó otro.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('node:assert/strict');
const test = require('./lib/suite-parts.js').test;

const rm = require(path.join(__dirname, '..', 'runtime-matrix.js'));
// Las escotillas de la matriz se retiran en la fecha de corte de la lista única de interruptores: los casos que las usan
// fijan un día anterior, así no cambian solos ese día.
const ANTES_DEL_CORTE = '2026-11-01';

let checks = 0;
let failed = [];
function check(name, cond, detail) {
  checks++;
  if (cond) { console.log(`  ✓ ${name}`); }
  else { failed.push(name); console.error(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}
/** Un caso: corre todas sus comprobaciones y recién al final falla con las que no dieron. Sin ninguna, no vale como verde. */
function block(name, run) {
  test(name, () => {
    checks = 0; failed = [];
    run();
    assert.ok(checks > 0, 'el caso no comprobó nada');
    assert.deepEqual(failed, []);
  });
}

// ---------------------------------------------------------------- fixture builder
// Workspace sintético: <ws>/Proj/ es un REPO GIT (con .git) que contiene la story, el código
// y su evidencia, como en un repo real. La evidencia de un repo hermano no entra acá: la
// atribución no barre hermanos por vecindad.
function makeWorkspace(opts = {}) {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'rmx-'));
  const repo = path.join(ws, 'Proj');
  const specsDir = path.join(repo, 'specs', 'stories');
  const advDir = path.join(repo, '.advisors');
  const dodDir = path.join(advDir, 'dod-runtime');
  if (!opts.noGit) fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  fs.mkdirSync(specsDir, { recursive: true });
  fs.mkdirSync(dodDir, { recursive: true });

  const srcDir = path.join(repo, 'src');
  fs.mkdirSync(srcDir, { recursive: true });
  const codeFile = path.join(srcDir, 'Feature.cs');
  fs.writeFileSync(codeFile, '// code\n');
  // Código "viejo" por defecto (los artefactos de evidencia serán posteriores).
  const past = Date.now() - 60 * 60 * 1000;
  fs.utimesSync(codeFile, new Date(past), new Date(past));

  const fm = [
    '---',
    'story: 9.9',
    'status: in-progress',
    // repo-relativo (como las stories reales de un repo del equipo); ws-relativo con opts.wsRelFiles
    // (como las de un producto cuyas stories nombran el repo hermano en el path). `listaArchivos`: los renglones tal cual.
    ...(opts.listaArchivos || ['files_to_modify:', `  - ${opts.wsRelFiles ? 'Proj/src/Feature.cs' : 'src/Feature.cs'}`]),
    ...(opts.ack || []),
    '---',
  ].join('\n');
  const body = [
    '',
    '## Acceptance Criteria',
    '',
    '1. **Given** algo, **When** pasa, **Then** resultado.',
    '2. **ERROR_CASE:** input inválido → 422.',
    '3. **Given** otra cosa, **Then** otro resultado.',
    '',
    '### Tests',
    '',
    '| ID | Test | AC | Nivel | Escenario | Esperado |',
    '|---|---|---|---|---|---|',
    '| T1 | `FeatureTests.Caso1` | 1 | integration | x | y |',
    '| T2 | `FeatureTests.Caso2` | 2 | unit | x | y |',
    '| E1 | `story-9-9.spec.ts::flujo` | 1,3 | e2e | x | y |',
    '',
  ].join('\n');
  const storyPath = path.join(specsDir, '9-9-fixture.md');
  fs.writeFileSync(storyPath, fm + body);
  const gatesLog = path.join(ws, 'gates.log');
  return { ws, repo, storyPath, dodDir, advDir, codeFile, gatesLog };
}

// Un repo git HERMANO del de la story, con su propio .advisors/ — el vecino cuya evidencia
// NO debe atribuirse a la story salvo declaración explícita (evidence.companion_repos).
function addSiblingRepo(ws, name) {
  const root = path.join(ws, name);
  fs.mkdirSync(path.join(root, '.git'), { recursive: true });
  const advDir = path.join(root, '.advisors');
  const dodDir = path.join(advDir, 'dod-runtime');
  fs.mkdirSync(dodDir, { recursive: true });
  return { root, advDir, dodDir };
}

// Smoke ledger espejado (la vía legítima completa: entry en el ledger + espejo en gates.log).
// Armada por el ayudante compartido: una línea sin `v`, como la escribía el envoltorio.
// Los casos de forja de abajo escriben sus líneas a mano a propósito: lo que prueban es una línea que el envoltorio
// nunca escribiría (registro y espejo que no coinciden).
function writeMirroredSmoke(dodDir, gatesLog, sid, acs, cmd = 'curl -s http://app/x') {
  require(path.join(__dirname, 'lib', 'smoke-ledger-line.js')).append({ dodDir, gatesLog, story: sid, acs, cmd });
}

// Escribe el gate .md Y (por default) el ESPEJO run-check en gates.log — como lo hace
// `marker.js run-check dod -- bash <gate> ... <specFilter>` en producción. Pasar
// mirror=false para simular un gate forjado a mano (sin espejo → no debe contar).
// `skipped`: las pruebas apagadas que anota el gate (`- skipped: N`, como el del arnés); null = constancia sin la línea.
// `frontendDir`: la línea `- frontend_dir:` que escribe el gate del arnés; null = constancia sin la línea.
function writeGate(dodDir, sid, tsCompact, verdict, specFilter, gatesLog, mirror = true, titulos = null, skipped = 0, frontendDir = null) {
  fs.writeFileSync(path.join(dodDir, `${sid}-e2e-gate-${tsCompact}.md`), [
    `# DoD Runtime Evidence — Story ${sid} — Playwright Gate (scoped)`,
    `**Spec filter**: ${specFilter}`,
    '```', `verdict=${verdict}`, 'total=1', `passed=${verdict === 'PASS' ? 1 : 0}`, '```',
    ...(skipped === null ? [] : [`- skipped: ${skipped}`]),
    ...(frontendDir === null ? [] : [`- frontend_dir: ${frontendDir}`]),
    // Contrato DODRT-C8: los títulos de los tests que pasaron.
    ...(titulos ? ['', '## Tests corridos (títulos completos — contrato DODRT-C8)', ...titulos.map((t) => `- ${t}`), ''] : []),
  ].join('\n'));
  if (mirror && gatesLog) {
    fs.appendFileSync(gatesLog, JSON.stringify({
      ts: new Date().toISOString(), check: 'dod', status: verdict === 'PASS' ? 'green' : 'red:exit=1',
      provenance: 'run-check', cmd: `bash e2e-gate.sh /fe ${sid} /dir ${specFilter}`, exit: verdict === 'PASS' ? 0 : 1,
    }) + '\n');
  }
}

function writeTestsResult(advDir, sid, green, tsIso) {
  fs.writeFileSync(path.join(advDir, 'tests-result.json'),
    JSON.stringify({ ts: tsIso, story_id: sid, suite_green: green }));
}

// Timestamp compacto RECIENTE (now − minsAgo): produce PASADO cercano — posterior a la mtime del código (now − 1h), que es lo que importa.
function recentCompact(minsAgo = 1) {
  const d = new Date(Date.now() - minsAgo * 60 * 1000);
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
}

// ---------------------------------------------------------------- casos

// 1. Sin evidencia alguna → ROJO, 3 ACs pendientes, fail-closed no estructural.
block('1. Sin evidencia alguna → ROJO, 3 ACs pendientes, fail-closed no estructural', () => {
  const f = makeWorkspace();
  const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  check('sin evidencia → rojo con 3 pendientes', !r.green && r.pendientes.length === 3, JSON.stringify(r.pendientes));
});

// 2. Gate E2E PASS fresco + tests-result verde → ACs 1,3 RUNTIME; AC 2 CODE-ONLY → sigue rojo.
block('2. Gate E2E PASS fresco + tests-result verde → ACs 1,3 RUNTIME; AC 2 CODE-ONLY → sigue rojo', () => {
  const f = makeWorkspace();
  writeGate(f.dodDir, '9.9', recentCompact(), 'PASS', 'story-9-9.spec.ts', f.gatesLog);
  writeTestsResult(f.advDir, '9.9', true, new Date().toISOString());
  const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  check('gate PASS cubre sus ACs', r.perAc[1].verdict === 'RUNTIME' && r.perAc[3].verdict === 'RUNTIME',
    JSON.stringify(r.perAc));
  check('AC solo-unit (no declarado imposible) queda NOT-RUN y bloquea', r.perAc[2].verdict === 'NOT-RUN' && !r.green);
});

// 2d. DOS CATEGORÍAS: AC declarado runtime_not_verifiable CON test que lo
//     cubre → NOT-VERIFIABLE (waiveable); sin declarar → NOT-RUN (bloquea, no waiveable).
block('2d. DOS CATEGORÍAS: AC declarado runtime_not_verifiable CON test que lo cubre → NOT-VERIFIABLE; sin declarar → NOT-RUN', () => {
  const f = makeWorkspace({ ack: ['runtime_not_verifiable:', '  - ac: 2', '    reason: "esquema, no observable"', '    covered_by: T2'] });
  writeGate(f.dodDir, '9.9', recentCompact(), 'PASS', 'story-9-9.spec.ts', f.gatesLog);
  writeTestsResult(f.advDir, '9.9', true, new Date().toISOString());
  const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  check('AC declarado imposible + con test → NOT-VERIFIABLE', r.perAc[2].verdict === 'NOT-VERIFIABLE' &&
    r.notVerifiable.includes(2) && r.notRun.length === 0);
});

// 2e. Declaración INVÁLIDA: AC declarado imposible pero SIN test que lo cubra → NOT-RUN + warning.
block('2e. Declaración INVÁLIDA: AC declarado imposible pero SIN test que lo cubra → NOT-RUN + warning', () => {
  const f = makeWorkspace({ ack: ['runtime_not_verifiable:', '  - ac: 2', '    reason: "sin test"', '    covered_by: TX'] });
  writeGate(f.dodDir, '9.9', recentCompact(), 'PASS', 'story-9-9.spec.ts', f.gatesLog);
  // NO tests-result → AC#2 no tiene evidencia de código
  const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  check('declarado imposible SIN test que lo cubra → NOT-RUN + warning', r.perAc[2].verdict === 'NOT-RUN' &&
    r.warnings.some((w) => /declaración inválida/.test(w)));
});

// 2b. VECTOR 1: gate .md forjado a mano SIN espejo en gates.log NO cuenta.
block('2b. VECTOR 1: gate .md forjado a mano SIN espejo en gates.log NO cuenta', () => {
  const f = makeWorkspace();
  writeGate(f.dodDir, '9.9', recentCompact(), 'PASS', 'story-9-9.spec.ts', f.gatesLog, /* mirror */ false);
  const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  check('gate .md forjado sin espejo NO da runtime + warning', r.perAc[1].verdict !== 'RUNTIME' &&
    r.warnings.some((w) => /SIN espejo run-check/.test(w)));
});

// 2c. Espejo que NO menciona el spec filter (ej. run-check dod -- true) NO habilita el gate.
block('2c. Espejo que NO menciona el spec filter (ej. run-check dod -- true) NO habilita el gate', () => {
  const f = makeWorkspace();
  fs.writeFileSync(path.join(f.dodDir, '9.9-e2e-gate-' + recentCompact() + '.md'), [
    '# gate', '**Spec filter**: story-9-9.spec.ts', '```', 'verdict=PASS', '```',
  ].join('\n'));
  fs.appendFileSync(f.gatesLog, JSON.stringify({
    ts: new Date().toISOString(), check: 'dod', status: 'green', provenance: 'run-check', cmd: 'true', exit: 0,
  }) + '\n');
  const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  check('espejo run-check con cmd trivial (sin spec) NO habilita el gate', r.perAc[1].verdict !== 'RUNTIME');
});

// 3. Gate FAIL NO cuenta (el bypass "el archivo existe" no alcanza — importa el verdict).
block('3. Gate FAIL NO cuenta (el bypass "el archivo existe" no alcanza — importa el verdict)', () => {
  const f = makeWorkspace();
  writeGate(f.dodDir, '9.9', recentCompact(), 'FAIL', 'story-9-9.spec.ts', f.gatesLog);
  const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  check('gate FAIL no da runtime', r.perAc[1].verdict !== 'RUNTIME');
});

// 4. Gate PASS pero STALE (código editado DESPUÉS del gate) NO cuenta.
block('4. Gate PASS pero STALE (código editado DESPUÉS del gate) NO cuenta', () => {
  const f = makeWorkspace();
  writeGate(f.dodDir, '9.9', recentCompact(30), 'PASS', 'story-9-9.spec.ts', f.gatesLog);
  fs.utimesSync(f.codeFile, new Date(), new Date()); // código recién editado
  const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  check('gate stale no da runtime + warning', r.perAc[1].verdict !== 'RUNTIME' &&
    r.warnings.some((w) => /ANTERIOR al último edit/.test(w)));
});

// 5. Smoke ledger SIN espejo en gates.log NO cuenta (anti escritura a mano).
block('5. Smoke ledger SIN espejo en gates.log NO cuenta (anti escritura a mano)', () => {
  const f = makeWorkspace();
  const ts = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  fs.writeFileSync(path.join(f.dodDir, '9.9-smoke-ledger.jsonl'),
    JSON.stringify({ ts, story: '9.9', acs: [2], cmd: 'curl x', exit: 0, via: 'smoke-run.sh' }) + '\n');
  const fakeGatesLog = path.join(f.ws, 'gates.log'); // vacío — sin espejo
  fs.writeFileSync(fakeGatesLog, '');
  const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: fakeGatesLog });
  check('ledger sin espejo no cuenta', r.perAc[2].verdict !== 'RUNTIME' &&
    r.warnings.some((w) => /SIN espejo/.test(w)));
});

// 6. Smoke ledger CON espejo válido SÍ cuenta.
block('6. Smoke ledger CON espejo válido SÍ cuenta', () => {
  const f = makeWorkspace();
  const ts = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  fs.writeFileSync(path.join(f.dodDir, '9.9-smoke-ledger.jsonl'),
    JSON.stringify({ ts, story: '9.9', acs: [2], cmd: 'curl x', exit: 0, via: 'smoke-run.sh' }) + '\n');
  const fakeGatesLog = path.join(f.ws, 'gates.log');
  fs.writeFileSync(fakeGatesLog,
    JSON.stringify({ type: 'smoke-run', ts, story: '9.9', acs: [2], exit: 0 }) + '\n');
  const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: fakeGatesLog });
  check('ledger con espejo da RUNTIME al AC', r.perAc[2].verdict === 'RUNTIME');
});

// 6b. Un smoke que corre TESTS no es evidencia runtime.
// Si el ledger se leyera sin mirar el `cmd`, `node --test` y una sonda contra la plataforma real
// contarían igual — 🟢 RUNTIME las dos. Eso vaciaría de sentido al gate, que existe para cazar
// "los tests pasan pero en la plataforma no anda": una story con matriz 🟢 "N/N en RUNTIME" y ledger
// 100% `node --test`.
block('6b. Un smoke que corre TESTS no es evidencia runtime', () => {
  const f = makeWorkspace();
  const ts = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  fs.writeFileSync(path.join(f.dodDir, '9.9-smoke-ledger.jsonl'),
    JSON.stringify({ ts, story: '9.9', acs: [2], cmd: 'node --test tests/unit/foo.test.js', exit: 0, via: 'smoke-run.sh' }) + '\n');
  const fakeGatesLog = path.join(f.ws, 'gates.log');
  fs.writeFileSync(fakeGatesLog,
    JSON.stringify({ type: 'smoke-run', ts, story: '9.9', acs: [2], exit: 0 }) + '\n');
  const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: fakeGatesLog });
  check('smoke `node --test` NO da RUNTIME (es evidencia de código)',
    r.perAc[2].verdict !== 'RUNTIME' && r.warnings.some((w) => /NO ejercita la app \(unit-test\)/.test(w)));
});

// 6b2. vstest (el corredor de pruebas de .NET Framework) es lo mismo que `dotnet test`: código revisándose a sí mismo.
// Si no se lo reconociera, contaría como «corrida de la app» y daría un verde falso a criterios cubiertos sólo por pruebas.
block('6b2. vstest es lo mismo que dotnet test: código revisándose a sí mismo', () => {
for (const cmd of ['vstest.console.exe App.Tests.dll --logger:trx', '"C:/VS/Common7/IDE/Extensions/TestPlatform/vstest.console.exe" a.dll', 'vstest.console a.dll',
  '"D:\\Program Files\\Microsoft Visual Studio\\2022\\Community\\Common7\\IDE\\Extensions\\TestPlatform\\VSTest.Console.exe" a.dll']) {
  const f = makeWorkspace();
  const ts = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  fs.writeFileSync(path.join(f.dodDir, '9.9-smoke-ledger.jsonl'),
    JSON.stringify({ ts, story: '9.9', acs: [2], cmd, exit: 0, via: 'smoke-run.sh' }) + '\n');
  const fakeGatesLog = path.join(f.ws, 'gates.log');
  fs.writeFileSync(fakeGatesLog,
    JSON.stringify({ type: 'smoke-run', ts, story: '9.9', acs: [2], exit: 0 }) + '\n');
  const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: fakeGatesLog });
  check(`smoke \`${cmd}\` NO da RUNTIME (vstest es un corredor de pruebas)`,
    r.perAc[2].verdict !== 'RUNTIME' && r.warnings.some((w) => /NO ejercita la app \(unit-test\)/.test(w)));
}
});

// 6c. Un smoke que corre un gate de build tampoco es evidencia runtime.
block('6c. Un smoke que corre un gate de build tampoco es evidencia runtime', () => {
  const f = makeWorkspace();
  const ts = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  fs.writeFileSync(path.join(f.dodDir, '9.9-smoke-ledger.jsonl'),
    JSON.stringify({ ts, story: '9.9', acs: [2], cmd: 'npm run lint && npm run typecheck', exit: 0, via: 'smoke-run.sh' }) + '\n');
  const fakeGatesLog = path.join(f.ws, 'gates.log');
  fs.writeFileSync(fakeGatesLog,
    JSON.stringify({ type: 'smoke-run', ts, story: '9.9', acs: [2], exit: 0 }) + '\n');
  const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: fakeGatesLog });
  check('smoke `npm run lint` NO da RUNTIME (build-gate)',
    r.perAc[2].verdict !== 'RUNTIME' && r.warnings.some((w) => /NO ejercita la app \(build-gate\)/.test(w)));
});

// 6d. La escotilla TYCON_RUNTIME_MATRIX_LEGACY=1 restaura el comportamiento viejo, gritando.
// Se recarga el módulo porque la constante se evalúa al importar.
block('6d. La escotilla TYCON_RUNTIME_MATRIX_LEGACY=1 restaura el comportamiento viejo, gritando', () => {
  const f = makeWorkspace();
  const ts = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  fs.writeFileSync(path.join(f.dodDir, '9.9-smoke-ledger.jsonl'),
    JSON.stringify({ ts, story: '9.9', acs: [2], cmd: 'node --test tests/unit/foo.test.js', exit: 0, via: 'smoke-run.sh' }) + '\n');
  const fakeGatesLog = path.join(f.ws, 'gates.log');
  fs.writeFileSync(fakeGatesLog,
    JSON.stringify({ type: 'smoke-run', ts, story: '9.9', acs: [2], exit: 0 }) + '\n');
  const prev = process.env.TYCON_RUNTIME_MATRIX_LEGACY;
  process.env.TYCON_RUNTIME_MATRIX_LEGACY = '1';
  const rmPath = require.resolve('../runtime-matrix.js');
  delete require.cache[rmPath];
  const rmLegacy = require(rmPath);
  const r = rmLegacy.compute({ storyPath: f.storyPath, gatesLogPath: fakeGatesLog, stateDir: path.join(f.ws, 'estado'), today: ANTES_DEL_CORTE });
  if (prev === undefined) delete process.env.TYCON_RUNTIME_MATRIX_LEGACY;
  else process.env.TYCON_RUNTIME_MATRIX_LEGACY = prev;
  delete require.cache[rmPath];
  check('escotilla LEGACY=1 restaura RUNTIME y avisa que la matriz puede mentir',
    r.perAc[2].verdict === 'RUNTIME' && r.warnings.some((w) => /LEGACY=1/.test(w)));
});

// 7. Smoke con exit != 0 NO cuenta aunque esté espejado.
block('7. Smoke con exit != 0 NO cuenta aunque esté espejado', () => {
  const f = makeWorkspace();
  const ts = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  fs.writeFileSync(path.join(f.dodDir, '9.9-smoke-ledger.jsonl'),
    JSON.stringify({ ts, story: '9.9', acs: [2], cmd: 'curl x', exit: 7, via: 'smoke-run.sh' }) + '\n');
  const fakeGatesLog = path.join(f.ws, 'gates.log');
  fs.writeFileSync(fakeGatesLog, JSON.stringify({ type: 'smoke-run', ts, story: '9.9', acs: [2], exit: 7 }) + '\n');
  const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: fakeGatesLog });
  check('smoke exit!=0 no cuenta', r.perAc[2].verdict !== 'RUNTIME');
});

// ---- WAIVER TTY (reemplaza los casos de ack) ----
// Log de waivers aislado por test (TYCON_WAIVER_LOG). appendWaiver simula lo que escribe el
// comando marker.js runtime-waiver DESPUÉS de la confirmación TTY del humano.
const waiverLib = require(path.join(__dirname, '..', 'lib', 'runtime-waiver.js'));
// AC#2 declarado imposible-de-verificar-corriendo (con T2 que lo cubre) → NOT-VERIFIABLE,
// que es lo ÚNICO waiveable. Sin esta declaración AC#2 sería NOT-RUN (no waiveable).
const DECL2 = ['runtime_not_verifiable:', '  - ac: 2', '    reason: "esquema, no observable"', '    covered_by: T2'];
function withWaiverLog(fn) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wvr-'));
  const log = path.join(tmp, 'waivers.jsonl');
  const prev = process.env.TYCON_WAIVER_LOG;
  process.env.TYCON_WAIVER_LOG = log;
  try { return fn(log); } finally {
    if (prev === undefined) delete process.env.TYCON_WAIVER_LOG; else process.env.TYCON_WAIVER_LOG = prev;
  }
}

// 8. Waiver del usuario (hash correcto) pone verde el/los AC pendientes.
block('8. Waiver del usuario (hash correcto) pone verde el/los AC pendientes', () => withWaiverLog(() => {
  const f = makeWorkspace({ ack: DECL2 });
  writeGate(f.dodDir, '9.9', recentCompact(), 'PASS', 'story-9-9.spec.ts', f.gatesLog);
  writeTestsResult(f.advDir, '9.9', true, new Date().toISOString());
  const r1 = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog }); // AC 2 pendiente (solo unit)
  waiverLib.appendWaiver({ story: '9.9', acs: r1.pendientes, matrixHash: r1.hash, approvedBy: 'DevA', nowIso: new Date().toISOString() });
  const r2 = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  check('waiver TTY con hash correcto → verde', r2.green === true && r2.stats.waived >= 1, JSON.stringify(r2.stats));
}));

// 9. Waiver con hash VIEJO (la matriz cambió) NO cuenta — anti-drift.
block('9. Waiver con hash VIEJO (la matriz cambió) NO cuenta — anti-drift', () => withWaiverLog(() => {
  const f = makeWorkspace({ ack: DECL2 });
  writeGate(f.dodDir, '9.9', recentCompact(), 'PASS', 'story-9-9.spec.ts', f.gatesLog);
  writeTestsResult(f.advDir, '9.9', true, new Date().toISOString());
  const r1 = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  waiverLib.appendWaiver({ story: '9.9', acs: r1.pendientes, matrixHash: '000000000000', approvedBy: 'DevA', nowIso: new Date().toISOString() });
  const r2 = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  check('waiver con hash desactualizado NO cuenta', !r2.green && r2.stats.waived === 0);
}));

// 10. Waiver de OTRA story NO cuenta.
block('10. Waiver de OTRA story NO cuenta', () => withWaiverLog(() => {
  const f = makeWorkspace({ ack: DECL2 });
  writeGate(f.dodDir, '9.9', recentCompact(), 'PASS', 'story-9-9.spec.ts', f.gatesLog);
  writeTestsResult(f.advDir, '9.9', true, new Date().toISOString());
  const r1 = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  waiverLib.appendWaiver({ story: '8.8', acs: r1.pendientes, matrixHash: r1.hash, approvedBy: 'DevA', nowIso: new Date().toISOString() });
  const r2 = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  check('waiver de otra story NO cuenta', !r2.green && r2.stats.waived === 0);
}));

// 11. Cadena de waivers ROTA (edición manual del log) → los waivers NO cuentan + warning.
block('11. Cadena de waivers ROTA (edición manual del log) → los waivers NO cuentan + warning', () => withWaiverLog((log) => {
  const f = makeWorkspace({ ack: DECL2 });
  writeGate(f.dodDir, '9.9', recentCompact(), 'PASS', 'story-9-9.spec.ts', f.gatesLog);
  writeTestsResult(f.advDir, '9.9', true, new Date().toISOString());
  const r1 = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  // forja a mano: línea con chain inventado (no calculado) — rompe la cadena
  const forged = { ts: new Date().toISOString(), story: '9.9', acs: r1.pendientes, matrixHash: r1.hash, approvedBy: 'DevA', tty: true, chain: 'deadbeefdeadbeef' };
  fs.writeFileSync(log, JSON.stringify(forged) + '\n');
  const r2 = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  check('waiver forjado a mano (cadena rota) NO cuenta + chainOk=false', !r2.green && r2.chainOk === false);
}));

// 12. Un waiver legítimo seguido de uno forjado: el forjado rompe la cadena, el legítimo previo SÍ vale.
block('12. Un waiver legítimo seguido de uno forjado: el forjado rompe la cadena, el legítimo previo SÍ vale', () => withWaiverLog((log) => {
  const f = makeWorkspace({ ack: DECL2 });
  writeGate(f.dodDir, '9.9', recentCompact(), 'PASS', 'story-9-9.spec.ts', f.gatesLog);
  writeTestsResult(f.advDir, '9.9', true, new Date().toISOString());
  const r1 = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  waiverLib.appendWaiver({ story: '9.9', acs: r1.pendientes, matrixHash: r1.hash, approvedBy: 'DevA', nowIso: new Date().toISOString() });
  // append forjado detrás (cadena inválida)
  fs.appendFileSync(log, JSON.stringify({ ts: new Date().toISOString(), story: '9.9', acs: [999], matrixHash: r1.hash, approvedBy: 'x', tty: true, chain: 'ffff' }) + '\n');
  const r2 = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  check('legítimo previo cuenta, forjado posterior no (chainOk=false)', r2.green === true && r2.chainOk === false);
}));

// ---- Una firma descartada se DICE (no «esperan waiver» a secas) ----
// Caso: el dev firmó, la cadena del registro del repo se rompió al unir dos ramas, y la matriz diría
// «esperan waiver»: parecería que no firmó. Los registros se arman a mano con
// el hash y el canónico del verificador (copiados: son el formato que ya está firmado en los repos).
const crypto717 = require('crypto');
function canon717(e) {
  const base = [e.ts, String(e.story), [...e.acs].sort((a, b) => a - b), e.matrixHash, e.approvedBy || null];
  if (e.declHashByAc !== undefined) base.push(Object.keys(e.declHashByAc).sort((a, b) => Number(a) - Number(b)).map((k) => [Number(k), e.declHashByAc[k]]));
  return JSON.stringify(base);
}
const colgada717 = (padre, e) => ({ ...e, chain: crypto717.createHash('sha256').update(padre + canon717(e)).digest('hex').slice(0, 16) });
const DECL2_HASH = waiverLib.declHashFor('esquema, no observable', 'T2');
let reloj717 = Date.parse('2026-10-07T10:00:00Z');
const firma717 = (story, acs, extra = {}) => ({ ts: new Date(reloj717 += 1000).toISOString(), story, acs, matrixHash: 'm', approvedBy: 'deva', tty: true, ...extra });
function registroDelRepo(f, entries) {
  fs.mkdirSync(path.join(f.repo, '.tycon'), { recursive: true });
  const lp = path.join(f.repo, '.tycon', 'runtime-waivers.jsonl');
  fs.writeFileSync(lp, entries.map((e) => JSON.stringify(e)).join('\n') + '\n');
  return lp;
}
function workspaceConAc2Pendiente() {
  const f = makeWorkspace({ ack: DECL2 });
  writeGate(f.dodDir, '9.9', recentCompact(), 'PASS', 'story-9-9.spec.ts', f.gatesLog);
  writeTestsResult(f.advDir, '9.9', true, new Date().toISOString());
  return f;
}

// T12 — Matrix_DiscardedSignature_SaysSo
block('T12 — Matrix_DiscardedSignature_SaysSo', () => withWaiverLog(() => {
  const f = workspaceConAc2Pendiente();
  const base = colgada717('', firma717('9.1', [1]));
  const editada = { ...colgada717(base.chain, firma717('9.9', [2], { declHashByAc: { 2: DECL2_HASH } })), approvedBy: 'deva' };
  editada.ts = '2026-10-07T09:00:00.000Z';   // alguien la tocó a mano: no engancha
  registroDelRepo(f, [base, editada]);
  const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  const w = (r.warnings || []).find((x) => /AC#2/.test(x) && /descart/i.test(x));
  check('T12 la firma descartada se dice por AC (no sólo «esperan waiver»)', !!w, JSON.stringify(r.warnings));
  check('T12 …con quién, archivo:línea y el comando para volver a firmar',
    !!w && /deva/.test(w) && /runtime-waivers\.jsonl:2/.test(w) && /marker\.js runtime-waiver/.test(w), w);
  check('T12 …y queda en el resultado (waiverDiscarded)',
    Array.isArray(r.waiverDiscarded) && r.waiverDiscarded.some((d) => d.ac === 2 && d.line === 2), JSON.stringify(r.waiverDiscarded));
  check('T12 …y la matriz sigue roja (descartada = no cuenta)', r.green === false);
}));

// T13 — Matrix_DiscardedSignature_NoResignIfApprovedOrStale
block('T13 — Matrix_DiscardedSignature_NoResignIfApprovedOrStale', () => withWaiverLog(() => {
  const f = workspaceConAc2Pendiente();
  const valida = colgada717('', firma717('9.9', [2], { declHashByAc: { 2: DECL2_HASH } }));
  const copiaRota = { ...valida, chain: 'deadbeefdeadbeef' };
  registroDelRepo(f, [valida, copiaRota]);
  const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  check('T13 una copia rota de una firma que sí vale no pide volver a firmar',
    r.green === true && (r.waiverDiscarded || []).length === 0 && !(r.warnings || []).some((x) => /volv[ée] a firmar/i.test(x)),
    JSON.stringify({ g: r.green, d: r.waiverDiscarded, w: r.warnings }));
}));
block('T13 — Matrix_DiscardedSignature_NoResignIfApprovedOrStale (2)', () => withWaiverLog(() => {
  const f = workspaceConAc2Pendiente();
  const vieja = { ...colgada717('', firma717('9.9', [2], { declHashByAc: { 2: waiverLib.declHashFor('otra razón', 'T2') } })), chain: 'deadbeefdeadbeef' };
  registroDelRepo(f, [vieja]);
  const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  check('T13 una firma descartada de una declaración VIEJA no pide volver a firmar', (r.waiverDiscarded || []).length === 0,
    JSON.stringify(r.waiverDiscarded));
}));

block('T13 — Matrix_DiscardedSignature_NoResignIfApprovedOrStale (3)', () => withWaiverLog(() => {
  const f = workspaceConAc2Pendiente();
  // Firma vieja (sin declaración, engancha por matrixHash) de un AC que la story NO declara no verificable.
  const r0 = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  registroDelRepo(f, [{ ...firma717('9.9', [3], { matrixHash: r0.hash }), chain: 'deadbeefdeadbeef' }]);
  const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  check('T13c una firma descartada de un AC que la story no declara no verificable no pide volver a firmar',
    !(r.waiverDiscarded || []).some((d) => d.ac === 3), JSON.stringify(r.waiverDiscarded));
}));

// 5b-5 — el aviso sólo para un AC que de verdad espera firma (NOT-VERIFIABLE): uno declarado sin test que lo cubra
// (NOT-RUN, no se puede perdonar) o uno que ya corrió no piden volver a firmar.
block('5b-5. El aviso de volver a firmar, sólo para un AC que de verdad espera firma (NOT-VERIFIABLE)', () => withWaiverLog(() => {
  const f = makeWorkspace({ ack: ['runtime_not_verifiable:', '  - ac: 3', '    reason: "sin test"', '    covered_by: TX'] });
  writeGate(f.dodDir, '9.9', recentCompact(), 'PASS', 'story-9-9.spec.ts', f.gatesLog);
  writeTestsResult(f.advDir, '9.9', true, new Date().toISOString());
  const d3 = waiverLib.declHashFor('sin test', 'TX');
  registroDelRepo(f, [{ ...firma717('9.9', [3], { declHashByAc: { 3: d3 } }), chain: 'deadbeefdeadbeef' }]);
  const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  check('5b-5 un AC declarado sin test que lo cubra no pide volver a firmar (no se puede perdonar)',
    !(r.waiverDiscarded || []).some((d) => d.ac === 3), JSON.stringify({ d: r.waiverDiscarded, v: r.perAc[3] && r.perAc[3].verdict }));
}));

// T14 — Matrix_ChainAlert_OnlyForThisStory
block('T14 — Matrix_ChainAlert_OnlyForThisStory', () => withWaiverLog(() => {
  const f = workspaceConAc2Pendiente();
  const ajena = { ...firma717('8.8', [1]), chain: 'deadbeefdeadbeef' };
  const lp = registroDelRepo(f, [colgada717('', firma717('9.1', [1])), ajena]);
  const r1 = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  check('T14 una línea descartada de OTRA story no prende el aviso de cadena',
    r1.chainOk === true && !(r1.warnings || []).some((x) => /cadena/i.test(x) && /ROTA/.test(x)), JSON.stringify(r1.warnings));
  fs.appendFileSync(lp, JSON.stringify({ ...firma717('9.9', [7]), chain: 'feedfacefeedface' }) + '\n');
  const r2 = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  const w = (r2.warnings || []).find((x) => /cadena/i.test(x));
  check('T14 una de ESTA story sí: chainOk=false y el aviso nombra el archivo y la línea',
    r2.chainOk === false && !!w && /runtime-waivers\.jsonl:3/.test(w), JSON.stringify(r2.warnings));
  check('T14 …sin decir «los waivers posteriores NO cuentan» (ya no es cierto)', !!w && !/posteriores NO cuentan/.test(w), w);
}));

// T15 — Matrix_ParallelMerge_Green
block('T15 — Matrix_ParallelMerge_Green', () => withWaiverLog(() => {
  const f = workspaceConAc2Pendiente();
  const base = colgada717('', firma717('9.1', [1]));
  const ramaA = colgada717(base.chain, firma717('9.8', [4]));
  const ramaB = colgada717(base.chain, firma717('9.9', [2], { declHashByAc: { 2: DECL2_HASH } }));
  registroDelRepo(f, [base, ramaA, ramaB]);
  const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  check('T15 dos ramas unidas: la firma de la segunda vale y la matriz queda verde', r.green === true && r.waivedAcs.includes(2),
    JSON.stringify({ g: r.green, w: r.waivedAcs, warn: r.warnings }));
}));

// T16 — Step8_DiscardedSignature_Message: el texto del bloqueo sale de UNA función, que usan marker.js y on-pre-commit.js.
block('T16 — Step8_DiscardedSignature_Message: el texto del bloqueo sale de UNA función', () => withWaiverLog(() => {
  const f = workspaceConAc2Pendiente();
  const base = colgada717('', firma717('9.1', [1]));
  const editada = colgada717(base.chain, firma717('9.9', [2], { declHashByAc: { 2: DECL2_HASH } }));
  editada.acs = [2, 3];
  registroDelRepo(f, [base, editada]);
  const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  const lineas = typeof rm.avisoFirmasDescartadas === 'function' ? rm.avisoFirmasDescartadas(r, f.storyPath) : [];
  const texto = lineas.join('\n');
  check('T16 el bloqueo nombra el AC con firma descartada y el comando para volver a firmar',
    /#2/.test(texto) && /descart/i.test(texto) && /marker\.js runtime-waiver/.test(texto) && texto.includes(f.storyPath), texto);
  // marker.js con sus partes de lib/
  const fuente = (n) => (n === 'marker.js' ? require('./lib/marker-source.js')(path.join(__dirname, '..')) : fs.readFileSync(path.join(__dirname, '..', n), 'utf8'));
  check('T16 marker.js y on-pre-commit.js imprimen ese mismo aviso',
    /avisoFirmasDescartadas\(/.test(fuente('marker.js')) && /avisoFirmasDescartadas\(/.test(fuente('on-pre-commit.js')));
}));

// T18 — Migrate_DiscardedLines_TextAndRetry: el migrador no dice «sólo migro lo anterior», y una migración que quedó
// descartada en el destino se vuelve a escribir (no la da por hecha mirando también las líneas descartadas).
block('T18 — Migrate_DiscardedLines_TextAndRetry', () => {
  const { spawnSync } = require('child_process');
  const MIGRATE = path.join(__dirname, '..', 'migrate-waivers-to-repo.js');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-717-'));
  const repo = path.join(tmp, 'Repo');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'specs', 'story-9.9.md'),
    ['---', 'story: 9.9', 'runtime_not_verifiable:', '  - ac: 2', '    reason: "esquema, no observable"', '    covered_by: T2', '---', '', '1. algo', ''].join('\n'));
  const homeLog = path.join(tmp, 'home-waivers.jsonl');
  const valida = colgada717('', firma717('9.9', [2]));
  fs.writeFileSync(homeLog, [JSON.stringify(valida), JSON.stringify({ ...firma717('9.7', [1]), chain: 'deadbeefdeadbeef' })].join('\n') + '\n');
  const correr = (...a) => spawnSync(process.execPath, [MIGRATE, '--repos', repo, ...a],
    { encoding: 'utf8', env: { ...process.env, TYCON_WAIVER_LOG: homeLog } });
  const seco = correr();
  const salida = `${seco.stdout}\n${seco.stderr}`;
  check('T18 el aviso del migrador ya no dice «sólo migro lo anterior»', !/sólo migro lo anterior/.test(salida), salida);
  check('T18 …y cuenta las líneas descartadas', /1 línea\(s\) descartada\(s\)/.test(salida), salida);
  // destino con la MISMA migración ya escrita pero descartada (cadena rota)
  const destino = waiverLib.repoWaiverLogPath(repo);
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  const decl = waiverLib.declHashFor('esquema, no observable', 'T2');
  fs.writeFileSync(destino, JSON.stringify({ ts: valida.ts, story: '9.9', acs: [2], matrixHash: 'm', approvedBy: 'deva', tty: true,
    declHashByAc: { 2: decl }, migratedFrom: 'home-log-2026-07-29', chain: 'feedfacefeedface' }) + '\n');
  // 🔴 Escribir pide la terminal del dev: el migrador vuelve a firmar contra el texto ACTUAL de cada AC, y
  // sin candado lo podría correr el agente — reescribir la razón de un AC y migrar daría una firma válida que nadie firmó.
  const antes = fs.readFileSync(destino, 'utf8');
  if (!waiverLib.hasTty()) {
    // En Windows no hay /dev/tty: `--apply` abre la ventana nueva y firma sólo ahí. Sin nadie en la ventana, vence (un
    // plazo corto, para no esperar los 5 minutos) y no escribe nada.
    const onWindows = process.platform === 'win32';
    const sinTerminal = onWindows
      ? spawnSync(process.execPath, [MIGRATE, '--repos', repo, '--apply'],
        { encoding: 'utf8', env: { ...process.env, TYCON_WAIVER_LOG: homeLog, TYCON_WAIVER_TIMEOUT_S: '5' } })
      : correr('--apply');
    const namesWhoRunsIt = onWindows
      ? /ventana[\s\S]*no se escribió nada/.test(sinTerminal.stderr)
      : /requiere una terminal/.test(sinTerminal.stderr);
    check('T18b `--apply` sin terminal NO escribe: sale ≠ 0 y dice que lo corre el dev',
      sinTerminal.status !== 0 && namesWhoRunsIt && fs.readFileSync(destino, 'utf8') === antes,
      `${sinTerminal.status}\n${sinTerminal.stderr}`);
  } else {
    console.log('  ⏭ T18b no se corre desde una terminal de verdad: el candado pediría la confirmación a mano (corre en CI y sin terminal)');
  }
  // La escritura en sí —lo que corre DESPUÉS de la confirmación— se prueba llamando a la función, como las demás
  // pruebas de firmas llaman a appendWaiver.
  const prevLog = process.env.TYCON_WAIVER_LOG;
  process.env.TYCON_WAIVER_LOG = homeLog;
  try {
    const mig = require(MIGRATE);
    const { plan } = mig.armarPlan([repo]);
    mig.escribirPlan(plan);
  } finally {
    if (prevLog === undefined) delete process.env.TYCON_WAIVER_LOG; else process.env.TYCON_WAIVER_LOG = prevLog;
  }
  const v = waiverLib.verifyChain(destino);
  check('T18 una migración descartada en el destino se vuelve a escribir y vale',
    v.entries.some((e) => e.story === '9.9' && e.acs.includes(2)), JSON.stringify(v));
});

// T22 — Waiver_AuditReasons_Unchanged: el auditor de razones sigue leyendo las firmas válidas de un registro lineal.
block('T22 — Waiver_AuditReasons_Unchanged', () => {
  const { spawnSync } = require('child_process');
  const AUDIT = path.join(__dirname, '..', 'audit-waiver-reasons.js');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aud-717-'));
  fs.mkdirSync(path.join(tmp, 'specs'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'specs', 'story-9.9.md'),
    ['---', 'story: 9.9', 'runtime_not_verifiable:', '  - ac: 2', '    reason: "se prueba a mano en la pantalla"', '    covered_by: T2', '---', ''].join('\n'));
  const homeLog = path.join(tmp, 'w.jsonl');
  const a = colgada717('', firma717('9.9', [2]));
  const b = colgada717(a.chain, firma717('9.9', [2]));
  fs.writeFileSync(homeLog, [a, b].map((e) => JSON.stringify(e)).join('\n') + '\n');
  const r = spawnSync(process.execPath, [AUDIT, '--repos', tmp], { encoding: 'utf8', env: { ...process.env, TYCON_WAIVER_LOG: homeLog } });
  check('T22 el auditor de razones lee las dos firmas válidas de un registro lineal',
    r.status === 0 && /2 ACs aprobados/.test(r.stdout) && /delega la prueba a una persona/.test(r.stdout), `${r.stdout}\n${r.stderr}`);
});

// 13. Story exenta → verde directo.
block('13. Story exenta → verde directo', () => {
  const f = makeWorkspace({ ack: ['dod_runtime_exempt: true'] });
  const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  check('dod_runtime_exempt → verde', r.exempt === true && r.green === true);
  // La exenta también dice de qué repo es y sus totales. Sin eso, el candado de la guía QA buscaría las
  // pantallas en ningún lado («no están en el disco») y el generador de la guía se caería leyendo `stats.total`.
  check('dod_runtime_exempt → trae el repo de la story', Boolean(r.repoRoot) && fs.realpathSync(r.repoRoot) === fs.realpathSync(f.repo), `repoRoot=${r.repoRoot} repo=${f.repo}`);
  check('dod_runtime_exempt → trae los totales en cero', r.stats && r.stats.total === 0 && r.stats.runtime === 0 && r.stats.waived === 0 && r.stats.notVerifiable === 0, JSON.stringify(r.stats));
});

// 14. Story sin ACs ni tabla → error estructural (fail-closed).
block('14. Story sin ACs ni tabla → error estructural (fail-closed)', () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'rmx-'));
  const specsDir = path.join(ws, 'Proj', 'specs', 'stories');
  fs.mkdirSync(specsDir, { recursive: true });
  const p = path.join(specsDir, '9-9-empty.md');
  fs.writeFileSync(p, '---\nstory: 9.9\n---\n\n## Notas\n\nnada\n');
  // gatesLogPath temp SIEMPRE: sin él, compute() cae al gates.log REAL del home — read-only e
  // inocuo con este fixture, pero el instalador corre esta suite en cada máquina,
  // acoplar un test al estado del HOME del dev es pedir un flaky.
  const r = rm.compute({ storyPath: p, gatesLogPath: path.join(ws, 'gates.log') });
  check('story sin ACs → structural error', !!r.structuralError);
});

// 15. Universo de ACs = sección ∪ tabla (AC solo-en-tabla cuenta igual).
block('15. Universo de ACs = sección ∪ tabla (AC solo-en-tabla cuenta igual)', () => {
  const f = makeWorkspace();
  // agregar a la tabla una fila con AC 4 que NO está en la sección AC
  const spec = fs.readFileSync(f.storyPath, 'utf8')
    .replace('| E1 |', '| T9 | `Extra` | 4 | unit | x | y |\n| E1 |');
  fs.writeFileSync(f.storyPath, spec);
  const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  const w = r.warnings.find((x) => /SOLO la tabla/.test(x));
  check('AC solo-en-tabla entra al universo', r.acs.includes(4) && !!w);
  // La REDACCIÓN es parte del contrato: un aviso «revisar formato de la story» lleva a leer el
  // bug del parser como una rareza del spec (dispara con 31 ACs). Tiene que mandar a descartar
  // el parser ANTES que la story.
  check('el aviso manda a descartar el parser, no a culpar al formato de la story',
    !!w && /parser/.test(w) && !/revisar formato de la story/.test(w));
});

// 16. REGRESIÓN — storyPath RELATIVO computa IGUAL que absoluto.
// `marker.js complete-step 8` pasa `marker.storyPath`, que `pipeline.js start` guarda RELATIVO al
// repo. Con un path relativo, `discoverWorkspaceRoot` llegaría a basename==='specs' y devolvería
// `path.dirname(path.dirname('specs'))` === '.', o sea el repo en vez del workspace → la discovery
// de evidencia buscaría en '<repo>/<hijo>/.advisors/dod-runtime' y no encontraría NADA. El gate del
// commit-prep bloquearía con la matriz realmente verde, para cualquier dev, en cualquier story
// (standalone VERDE 8/8 vs gate ROJA 0/8, misma evidencia).
block('16. REGRESIÓN — storyPath RELATIVO computa IGUAL que absoluto', () => {
  const f = makeWorkspace();
  // Evidencia REAL (gate E2E con espejo run-check + tests-result) → hay algo que encontrar.
  writeGate(f.dodDir, '9.9', recentCompact(), 'PASS', 'story-9-9.spec.ts', f.gatesLog);
  writeTestsResult(f.advDir, '9.9', true, new Date().toISOString());

  const abs = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  // El mismo cómputo desde el REPO, con el path relativo tal como lo guarda `pipeline.js start`
  // (`specs/stories/<story>.md`) — que es literalmente lo que `complete-step 8` le pasa.
  const cwd0 = process.cwd();
  let rel;
  try {
    process.chdir(path.join(f.ws, 'Proj'));
    rel = rm.compute({ storyPath: path.join('specs', 'stories', '9-9-fixture.md'), gatesLogPath: f.gatesLog });
  } finally {
    process.chdir(cwd0);
  }

  check('storyPath relativo ≡ absoluto (mismo veredicto)', rel.green === abs.green,
    `abs.green=${abs.green} rel.green=${rel.green}`);
  check('storyPath relativo ENCUENTRA la evidencia (mismos pendientes)',
    JSON.stringify(rel.pendientes) === JSON.stringify(abs.pendientes),
    `abs=${JSON.stringify(abs.pendientes)} rel=${JSON.stringify(rel.pendientes)}`);
  check('storyPath relativo da el MISMO hash de matriz', rel.hash === abs.hash,
    `abs=${abs.hash} rel=${rel.hash}`);
});

// 17. Multi-tanda (una story de un producto del equipo): los acs_pending de una tanda `blocked` se
//     EXCLUYEN del universo (deuda declarada con blocked_by — su superficie no existe todavía);
//     los de una tanda `pending` (la que se está entregando) NO se excluyen. Sin esto, los
//     ACs del frontend bloqueado contarían como NOT-RUN y bloquearían el commit-prep de toda
//     story multi-tanda sin salida legítima (NOT-RUN no es waiveable).
block('17. Multi-tanda: los acs_pending de una tanda blocked se EXCLUYEN del universo', () => {
  const f = makeWorkspace({ ack: [
    'pipelines:',
    '  - name: A-backend',
    '    status: pending',
    '    acs_pending: [1, 2]',
    '  - name: B-frontend',
    '    status: blocked',
    '    blocked_by: "espera merge de A"',
    '    acs_pending: [3]',
  ] });
  const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  check('tanda blocked: su AC queda FUERA del universo', !r.acs.includes(3) && r.perAc[3] === undefined,
    `acs=${JSON.stringify(r.acs)}`);
  check('tanda pending (la que se entrega) NO se excluye', r.acs.includes(1) && r.acs.includes(2),
    `acs=${JSON.stringify(r.acs)}`);
  check('la exclusión queda VISIBLE en warnings', r.warnings.some((w) => /blocked/.test(w) && /3/.test(w)),
    JSON.stringify(r.warnings));
  check('el AC excluido no aparece en pendientes', !(r.pendientes || []).some((p) => String(p).includes('3')),
    JSON.stringify(r.pendientes));
});

// 18. DODRT-C8: un AC que describe una ACCIÓN
//     ("puede asignar una ruta") no puede quedar 🟢 RUNTIME si la corrida sólo MIRÓ la pantalla.
//     Sin la regla: el E2E asertaría que el botón "Iniciar ruta" es visible, la matriz lo daría
//     verde, el pipeline cerraría, y la acción podría fallar en la app. El test debe FALLAR sin la regla.
block('18. DODRT-C8: un AC que describe una ACCIÓN no puede quedar 🟢 RUNTIME si la corrida sólo MIRÓ la pantalla', () => {
  const f = makeWorkspace();
  // Reescribo los ACs: #1 de lectura, #3 de ACCIÓN. Ambos cubiertos por el mismo E2E.
  const story = fs.readFileSync(f.storyPath, 'utf8')
    .replace('3. **Given** otra cosa, **Then** otro resultado.',
      '3. Desde un item, el encargado puede asignar una ruta por los caminos que ya existen.');
  fs.writeFileSync(f.storyPath, story);

  // (a) El gate pasó pero NINGÚN test ejerció la acción (títulos sin @mutates)
  // 🔴 Los timestamps se DERIVAN del reloj de la corrida (futureCompact — posteriores a la mtime
  // del código, que makeWorkspace setea a now-1h). Una fecha fija acá no sirve: pasa sólo el
  // día en que se escribió, y el chequeo de frescura la rechaza después. Un test cuya expectativa
  // compara una fecha fija contra «ahora» es una bomba de tiempo.
  const ts18a = recentCompact(30);
  const ts18b = recentCompact(20);
  const ts18c = recentCompact(10);
  writeGate(f.dodDir, '9.9', ts18a, 'PASS', 'story-9-9.spec.ts', f.gatesLog, true,
    ['flujo: abre la vista y ve el botón de asignar @ac-1 @ac-3']);
  let r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  check('AC de LECTURA cubierto por E2E sigue RUNTIME', r.perAc[1].verdict === 'RUNTIME', r.perAc[1].verdict);
  check('AC de ACCIÓN sin ejecutar → RUNTIME-PARCIAL (no verde)', r.perAc[3].verdict === 'RUNTIME-PARCIAL', r.perAc[3].verdict);
  check('el parcial BLOQUEA la matriz', r.green === false, `green=${r.green}`);
  check('el parcial aparece en pendientes', (r.pendientes || []).includes(3), JSON.stringify(r.pendientes));
  check('el warning explica cómo cerrarlo', r.warnings.some((w) => /@mutates/.test(w) && /#3/.test(w)),
    JSON.stringify(r.warnings.slice(-2)));

  // (b) Mismo caso pero el test SÍ aprieta el botón (@mutates + @ac-3) → cierra
  fs.rmSync(path.join(f.dodDir, `9.9-e2e-gate-${ts18a}.md`));
  writeGate(f.dodDir, '9.9', ts18b, 'PASS', 'story-9-9.spec.ts', f.gatesLog, true,
    ['flujo: abre la vista @ac-1', '@mutates aprieta Confirmar y la app reacciona @ac-3']);
  r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  check('AC de ACCIÓN con test @mutates → RUNTIME pleno', r.perAc[3].verdict === 'RUNTIME', r.perAc[3].verdict);
  check('la evidencia nombra el test que ejecutó la acción', /@mutates/.test(r.perAc[3].mutacion || ''), r.perAc[3].mutacion);
  check('sin parciales, la matriz puede quedar verde', (r.accionNoEjercida || []).length === 0,
    JSON.stringify(r.accionNoEjercida));

  // (c) El @mutates de OTRO AC no cierra éste (la marca es por-AC, no global)
  fs.rmSync(path.join(f.dodDir, `9.9-e2e-gate-${ts18b}.md`));
  writeGate(f.dodDir, '9.9', ts18c, 'PASS', 'story-9-9.spec.ts', f.gatesLog, true,
    ['@mutates aprieta otra cosa @ac-1', 'flujo mira el botón @ac-3']);
  r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  check('@mutates de otro AC NO cierra el AC de acción', r.perAc[3].verdict === 'RUNTIME-PARCIAL', r.perAc[3].verdict);
});

// 19. DODRT-C8 — calibración anti-ruido: un AC SIN verbo de mutación nunca cae en la regla,
//     y la escotilla documentada la desactiva (dejando rastro) sin tocar código.
block('19. DODRT-C8 — calibración anti-ruido: un AC SIN verbo de mutación nunca cae en la regla', () => {
  const f = makeWorkspace();
  writeGate(f.dodDir, '9.9', recentCompact(30), 'PASS', 'story-9-9.spec.ts', f.gatesLog, true,
    ['flujo sólo observa @ac-1 @ac-3']);
  const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  check('ACs de sólo-lectura no disparan la regla', (r.accionNoEjercida || []).length === 0,
    JSON.stringify(r.accionNoEjercida));

  const f2 = makeWorkspace();
  fs.writeFileSync(f2.storyPath, fs.readFileSync(f2.storyPath, 'utf8')
    .replace('3. **Given** otra cosa, **Then** otro resultado.', '3. El usuario puede confirmar la operación.'));
  writeGate(f2.dodDir, '9.9', recentCompact(30), 'PASS', 'story-9-9.spec.ts', f2.gatesLog, true,
    ['flujo sólo observa @ac-1 @ac-3']);
  process.env.TYCON_RUNTIME_MATRIX_NO_MUTATION_CHECK = '1';
  delete require.cache[require.resolve(path.join(__dirname, '..', 'runtime-matrix.js'))];
  const rmLegacy = require(path.join(__dirname, '..', 'runtime-matrix.js'));
  const rLegacy = rmLegacy.compute({ storyPath: f2.storyPath, gatesLogPath: f2.gatesLog, stateDir: path.join(f2.ws, 'estado'), today: ANTES_DEL_CORTE });
  check('la escotilla documentada desactiva la regla', (rLegacy.accionNoEjercida || []).length === 0,
    JSON.stringify(rLegacy.accionNoEjercida));
  delete process.env.TYCON_RUNTIME_MATRIX_NO_MUTATION_CHECK;
});

// 20. DODRT-C8 — productos SIN superficie HTTP ni navegador. Un MCP habla por stdio: sus smokes son `node <script>.mjs` y
//     adentro MUTAN de verdad (borran procesos de la plataforma), pero el detector por-comando
//     (`-X DELETE`/`--data`) no puede verlos → toda story de ese paquete que mutara quedaría
//     RUNTIME-PARCIAL para siempre y saldría por la escotilla. La salida honesta es el marcador
//     explícito `--mutates` de smoke-run.sh — NO más débil que mirar el comando: un `-X DELETE`
//     dentro de un curl también lo escribe el agente; la garantía real siempre fue el exit code
//     que el wrapper captura. Anti-forja: el flag cuenta SOLO si el ESPEJO de gates.log (fuera
//     del repo, append-only) trae `"mutates":true` en la MISMA línea de esa corrida — editar el
//     ledger del repo a mano no alcanza.
block('20. DODRT-C8 — productos SIN superficie HTTP ni navegador', () => {
  // (a) AC de ACCIÓN + smoke declarado con --mutates (flag en ledger Y espejo) → RUNTIME pleno.
  const f = makeWorkspace();
  fs.writeFileSync(f.storyPath, fs.readFileSync(f.storyPath, 'utf8')
    .replace('3. **Given** otra cosa, **Then** otro resultado.',
      '3. La tool puede borrar una versión publicada, nombrando qué.'));
  const ts = new Date(Date.now() - 10 * 60 * 1000).toISOString().replace(/\.\d+Z$/, 'Z');
  fs.writeFileSync(path.join(f.dodDir, '9.9-smoke-ledger.jsonl'),
    JSON.stringify({ ts, story: '9.9', acs: [3], cmd: 'node .advisors/smoke-e2e.mjs', exit: 0, via: 'smoke-run.sh', mutates: true }) + '\n');
  fs.appendFileSync(f.gatesLog,
    JSON.stringify({ type: 'smoke-run', ts, story: '9.9', acs: [3], exit: 0, mutates: true }) + '\n');
  let r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  check('smoke declarado --mutates cierra el AC de acción (RUNTIME pleno)',
    r.perAc[3].verdict === 'RUNTIME', r.perAc[3].verdict);
  check('la evidencia nombra al smoke declarado', /--mutates/.test(r.perAc[3].mutacion || ''), r.perAc[3].mutacion);

  // (b) 🔴 Anti-forja: el flag SOLO en el ledger del repo (el espejo no lo trae) NO cuenta —
  //     agregarle `"mutates":true` a una entry existente editando el archivo a mano no cierra nada.
  const f2 = makeWorkspace();
  fs.writeFileSync(f2.storyPath, fs.readFileSync(f2.storyPath, 'utf8')
    .replace('3. **Given** otra cosa, **Then** otro resultado.',
      '3. La tool puede borrar una versión publicada, nombrando qué.'));
  const ts2 = new Date(Date.now() - 10 * 60 * 1000).toISOString().replace(/\.\d+Z$/, 'Z');
  fs.writeFileSync(path.join(f2.dodDir, '9.9-smoke-ledger.jsonl'),
    JSON.stringify({ ts: ts2, story: '9.9', acs: [3], cmd: 'node .advisors/smoke-e2e.mjs', exit: 0, via: 'smoke-run.sh', mutates: true }) + '\n');
  fs.appendFileSync(f2.gatesLog,
    JSON.stringify({ type: 'smoke-run', ts: ts2, story: '9.9', acs: [3], exit: 0 }) + '\n'); // espejo SIN el flag
  r = rm.compute({ storyPath: f2.storyPath, gatesLogPath: f2.gatesLog });
  check('mutates SOLO en el ledger (espejo sin flag) NO cierra — anti-forja',
    r.perAc[3].verdict === 'RUNTIME-PARCIAL', r.perAc[3].verdict);
  check('el smoke sigue contando como evidencia runtime a secas (el AC queda parcial, no SIN-EVIDENCIA)',
    (r.perAc[3].runtime || []).length > 0, JSON.stringify(r.perAc[3].runtime));

  // (c) 🔴 Anti-forja del EXIT: la corrida real FALLÓ (el
  //     espejo tiene exit 1) y alguien edita el `exit` del ledger del repo a 0. Sin atar el exit
  //     a la línea del espejo, la matriz daría RUNTIME verde diciendo «espejo verificado» — la
  //     garantía entera de la vía es el exit code, así que ES el campo que el espejo confirma.
  const f3 = makeWorkspace();
  fs.writeFileSync(f3.storyPath, fs.readFileSync(f3.storyPath, 'utf8')
    .replace('3. **Given** otra cosa, **Then** otro resultado.',
      '3. La tool puede borrar una versión publicada, nombrando qué.'));
  const ts3 = new Date(Date.now() - 10 * 60 * 1000).toISOString().replace(/\.\d+Z$/, 'Z');
  fs.writeFileSync(path.join(f3.dodDir, '9.9-smoke-ledger.jsonl'),
    JSON.stringify({ ts: ts3, story: '9.9', acs: [3], cmd: 'node .advisors/smoke-e2e.mjs', exit: 0, via: 'smoke-run.sh', mutates: true }) + '\n');
  fs.appendFileSync(f3.gatesLog,
    JSON.stringify({ type: 'smoke-run', ts: ts3, story: '9.9', acs: [3], exit: 1, mutates: true }) + '\n');
  r = rm.compute({ storyPath: f3.storyPath, gatesLogPath: f3.gatesLog });
  check('exit forjado en el ledger (el espejo dice exit 1) → el smoke NO cuenta en absoluto',
    (r.perAc[3].runtime || []).length === 0 && r.perAc[3].verdict !== 'RUNTIME',
    `${r.perAc[3].verdict} runtime=${JSON.stringify(r.perAc[3].runtime)}`);

  // (d) Dos corridas de la MISMA story en el MISMO segundo (pasa en la práctica): la primera
  //     línea del espejo no trae el flag; la segunda sí. La legítima tiene que contar igual —
  //     el match no puede quedarse con la primera línea que encuentra.
  const f4 = makeWorkspace();
  fs.writeFileSync(f4.storyPath, fs.readFileSync(f4.storyPath, 'utf8')
    .replace('3. **Given** otra cosa, **Then** otro resultado.',
      '3. La tool puede borrar una versión publicada, nombrando qué.'));
  const ts4 = new Date(Date.now() - 10 * 60 * 1000).toISOString().replace(/\.\d+Z$/, 'Z');
  fs.writeFileSync(path.join(f4.dodDir, '9.9-smoke-ledger.jsonl'),
    JSON.stringify({ ts: ts4, story: '9.9', acs: [3], cmd: 'node .advisors/smoke-e2e.mjs', exit: 0, via: 'smoke-run.sh', mutates: true }) + '\n');
  fs.appendFileSync(f4.gatesLog,
    JSON.stringify({ type: 'smoke-run', ts: ts4, story: '9.9', acs: [1], exit: 0 }) + '\n' +
    JSON.stringify({ type: 'smoke-run', ts: ts4, story: '9.9', acs: [3], exit: 0, mutates: true }) + '\n');
  r = rm.compute({ storyPath: f4.storyPath, gatesLogPath: f4.gatesLog });
  check('colisión de segundo: la línea correcta del espejo valida aunque no sea la primera',
    r.perAc[3].verdict === 'RUNTIME', r.perAc[3].verdict);

  // (e) El espejo también ata los ACs: una entry escrita a mano en el ledger que reusa el ts de
  //     una corrida legítima pero declara OTROS acs no se valida con la línea de aquélla.
  const f5 = makeWorkspace();
  fs.writeFileSync(f5.storyPath, fs.readFileSync(f5.storyPath, 'utf8')
    .replace('3. **Given** otra cosa, **Then** otro resultado.',
      '3. La tool puede borrar una versión publicada, nombrando qué.'));
  const ts5 = new Date(Date.now() - 10 * 60 * 1000).toISOString().replace(/\.\d+Z$/, 'Z');
  fs.writeFileSync(path.join(f5.dodDir, '9.9-smoke-ledger.jsonl'),
    JSON.stringify({ ts: ts5, story: '9.9', acs: [3], cmd: 'node x.mjs', exit: 0, via: 'smoke-run.sh', mutates: true }) + '\n');
  fs.appendFileSync(f5.gatesLog, // la corrida legítima de ese segundo fue sobre el AC 1, no el 3
    JSON.stringify({ type: 'smoke-run', ts: ts5, story: '9.9', acs: [1], exit: 0, mutates: true }) + '\n');
  r = rm.compute({ storyPath: f5.storyPath, gatesLogPath: f5.gatesLog });
  check('acs que no coinciden con la línea del espejo → la entry del ledger no cuenta',
    (r.perAc[3].runtime || []).length === 0, JSON.stringify(r.perAc[3].runtime));
});

// 21. REGRESIÓN — evidencia de un repo HERMANO no se atribuye a la story.
//     Sin esto, una story de un repo del equipo se reportaría "cubierta" por el tests-result.json del
//     frontend de otro producto (otro repo, otra story; el warning "es de OTRA story" dispararía y la
//     evidencia contaría igual): el gate se equivocaría por plumbing (vecindad en el filesystem), no
//     por el estado real.
//     La evidencia sale del repo git que CONTIENE la story; un hermano solo cuenta si está
//     declarado en .tycon/advisors.yaml → evidence.companion_repos (caso 22).
block('21. REGRESIÓN — evidencia de un repo HERMANO no se atribuye a la story', () => {
  // (a) tests-result verde de un hermano, de OTRA story — el caso reportado literal.
  const f = makeWorkspace();
  const sib = addSiblingRepo(f.ws, 'AjenoFrontEnd');
  writeTestsResult(sib.advDir, '10.3.1', true, new Date().toISOString());
  let r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  check('tests-result de un repo hermano NO cuenta como evidencia de código',
    r.perAc[2].code.length === 0 && r.perAc[2].verdict === 'NOT-RUN',
    `code=${JSON.stringify(r.perAc[2].code)} verdict=${r.perAc[2].verdict}`);

  // (b) gate E2E PASS espejado que vive en el hermano y RECLAMA esta story.
  const f2 = makeWorkspace();
  const sib2 = addSiblingRepo(f2.ws, 'AjenoFrontEnd');
  writeGate(sib2.dodDir, '9.9', recentCompact(), 'PASS', 'story-9-9.spec.ts', f2.gatesLog);
  r = rm.compute({ storyPath: f2.storyPath, gatesLogPath: f2.gatesLog });
  check('gate E2E que vive en un repo hermano NO da RUNTIME',
    r.perAc[1].verdict !== 'RUNTIME' && r.perAc[3].verdict !== 'RUNTIME',
    `ac1=${r.perAc[1].verdict} ac3=${r.perAc[3].verdict}`);
  check('la exclusión queda ESCRITA: nombra al repo y cómo declararlo si es legítimo',
    r.warnings.some((w) => /AjenoFrontEnd/.test(w) && /companion_repos/.test(w)),
    JSON.stringify(r.warnings));

  // (c) smoke ledger espejado que vive en el hermano.
  const f3 = makeWorkspace();
  const sib3 = addSiblingRepo(f3.ws, 'AjenoFrontEnd');
  writeMirroredSmoke(sib3.dodDir, f3.gatesLog, '9.9', [2]);
  r = rm.compute({ storyPath: f3.storyPath, gatesLogPath: f3.gatesLog });
  check('smoke ledger que vive en un repo hermano NO da RUNTIME',
    r.perAc[2].verdict !== 'RUNTIME', r.perAc[2].verdict);

  // (d) la evidencia PROPIA (mismo repo) sigue contando igual que siempre, con el hermano ahí.
  const f4 = makeWorkspace();
  addSiblingRepo(f4.ws, 'AjenoFrontEnd');
  writeGate(f4.dodDir, '9.9', recentCompact(), 'PASS', 'story-9-9.spec.ts', f4.gatesLog);
  writeTestsResult(f4.advDir, '9.9', true, new Date().toISOString());
  r = rm.compute({ storyPath: f4.storyPath, gatesLogPath: f4.gatesLog });
  check('la evidencia del PROPIO repo sigue contando',
    r.perAc[1].verdict === 'RUNTIME' && r.perAc[2].verdict !== 'SIN-EVIDENCIA' && r.perAc[2].code.length > 0,
    JSON.stringify(r.perAc));
});

// 22. El caso legítimo FE/BE en repos separados de un MISMO producto se DECLARA, no se adivina:
//     .tycon/advisors.yaml → evidence.companion_repos en el repo de la story. Con la
//     declaración, la evidencia del companion cuenta; sin warning de exclusión.
block('22. El caso legítimo FE/BE en repos separados de un MISMO producto se DECLARA, no se adivina', () => {
  const f = makeWorkspace();
  const sib = addSiblingRepo(f.ws, 'ProjFrontEnd');
  fs.mkdirSync(path.join(f.repo, '.tycon'), { recursive: true });
  fs.writeFileSync(path.join(f.repo, '.tycon', 'advisors.yaml'),
    '# config del repo\nevidence:\n  companion_repos:\n    - ProjFrontEnd\ne2e:\n  frontend_dir: fe\n');
  writeGate(sib.dodDir, '9.9', recentCompact(), 'PASS', 'story-9-9.spec.ts', f.gatesLog);
  writeMirroredSmoke(sib.dodDir, f.gatesLog, '9.9', [2]);
  const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  check('companion declarado: su gate E2E SÍ da RUNTIME', r.perAc[1].verdict === 'RUNTIME', r.perAc[1].verdict);
  check('companion declarado: su smoke SÍ da RUNTIME', r.perAc[2].verdict === 'RUNTIME', r.perAc[2].verdict);
  check('companion declarado: sin warning de exclusión',
    !r.warnings.some((w) => /ProjFrontEnd/.test(w) && /companion_repos/.test(w)), JSON.stringify(r.warnings));

  // companion declarado pero INEXISTENTE → no rompe, avisa.
  const f2 = makeWorkspace();
  fs.mkdirSync(path.join(f2.repo, '.tycon'), { recursive: true });
  fs.writeFileSync(path.join(f2.repo, '.tycon', 'advisors.yaml'),
    'evidence:\n  companion_repos:\n    - NoExiste\n');
  const r2 = rm.compute({ storyPath: f2.storyPath, gatesLogPath: f2.gatesLog });
  check('companion declarado inexistente → warning, no crash',
    !r2.structuralError && r2.warnings.some((w) => /NoExiste/.test(w)), JSON.stringify(r2.warnings));
});

// 23. Sin repo git determinable NO hay atribución segura → NINGUNA evidencia cuenta,
//     con el motivo escrito (fail-closed; un warning que igual suma es peor que nada).
block('23. Sin repo git determinable NO hay atribución segura → NINGUNA evidencia cuenta', () => {
  // La ruta escrita desde la carpeta de arriba: sin repo git, es el único lugar donde la matriz puede leer el archivo.
  const f = makeWorkspace({ noGit: true, wsRelFiles: true });
  writeGate(f.dodDir, '9.9', recentCompact(), 'PASS', 'story-9-9.spec.ts', f.gatesLog);
  writeTestsResult(f.advDir, '9.9', true, new Date().toISOString());
  const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  check('sin repo git: la evidencia NO cuenta (fail-closed)',
    r.perAc[1].verdict !== 'RUNTIME' && r.perAc[2].code.length === 0,
    `ac1=${r.perAc[1].verdict} code2=${JSON.stringify(r.perAc[2].code)}`);
  check('sin repo git: el motivo queda escrito',
    r.warnings.some((w) => /repo git/i.test(w)), JSON.stringify(r.warnings));
  // El override explícito --evidence-dir sigue siendo la salida (atribución manual del caller).
  const r2 = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog, evidenceDirs: [f.dodDir] });
  check('sin repo git + --evidence-dir explícito: esa evidencia sí cuenta',
    r2.perAc[1].verdict === 'RUNTIME', r2.perAc[1].verdict);
});

// 24. Staleness con paths ws-relativos (el frontmatter nombra el repo en el
//     path). La resolución prueba repo-root Y workspace-root; si ninguna existiera, mtime=0
//     y el chequeo de frescura quedaría ciego (gates viejos contando como frescos).
block('24. Staleness con paths ws-relativos (el frontmatter nombra el repo en el path)', () => {
  const f = makeWorkspace({ wsRelFiles: true });
  writeGate(f.dodDir, '9.9', recentCompact(30), 'PASS', 'story-9-9.spec.ts', f.gatesLog);
  fs.utimesSync(f.codeFile, new Date(), new Date()); // código recién editado
  const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  check('path ws-relativo: el gate stale sigue sin contar (la frescura ve el archivo)',
    r.perAc[1].verdict !== 'RUNTIME' && r.warnings.some((w) => /ANTERIOR al último edit/.test(w)),
    r.perAc[1].verdict);
});

// 25. Repo de UNA sola suite: la suite verde del propio repo cubre también las filas cuyo
//     NOMBRE matchea el hint FE (`foo.test.js` clasifica 'fe'). Sin esto, esas filas buscarían una
//     suite "fe" que en un repo backend-only no existe — y la aportaría, mal, el tests-result
//     de un repo hermano.
//     El split fe/be sigue mandando cuando hay DOS suites en el scope.
block('25. Repo de UNA sola suite: cubre también las filas cuyo NOMBRE matchea el hint FE', () => {
  const f = makeWorkspace();
  const spec = fs.readFileSync(f.storyPath, 'utf8')
    .replace('| T2 | `FeatureTests.Caso2` |', '| T2 | `tests/unit/foo.test.js` |');
  fs.writeFileSync(f.storyPath, spec);
  writeTestsResult(f.advDir, '9.9', true, new Date().toISOString()); // única suite, path 'be'
  const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  check('única suite verde cubre la fila con nombre estilo FE (*.test.js)',
    r.perAc[2].code.length > 0, JSON.stringify(r.perAc[2]));
});

// 26. El lado FE de un producto se DECLARA (evidence.fe_paths), no se adivina por nombres de
//     producto en el harness. Dos suites en scope: la del repo (be, más nueva) y la del
//     subproyecto FE declarado — cada fila se aparea con SU suite, no con la más nueva.
block('26. El lado FE de un producto se DECLARA (evidence.fe_paths), no se adivina por nombres de producto', () => {
  const f = makeWorkspace();
  const feAdv = path.join(f.repo, 'feapp', '.advisors');
  fs.mkdirSync(feAdv, { recursive: true });
  fs.mkdirSync(path.join(f.repo, '.tycon'), { recursive: true });
  fs.writeFileSync(path.join(f.repo, '.tycon', 'advisors.yaml'),
    'evidence:\n  fe_paths:\n    - feapp\n');
  writeTestsResult(f.advDir, '9.9', true, new Date().toISOString()); // be — la MÁS nueva
  writeTestsResult(feAdv, '9.9', true, new Date(Date.now() - 5 * 60 * 1000).toISOString()); // fe
  const spec = fs.readFileSync(f.storyPath, 'utf8')
    .replace('| T2 | `FeatureTests.Caso2` |', '| T2 | `Comp.test.tsx` |');
  fs.writeFileSync(f.storyPath, spec);
  const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  check('fila FE (.test.tsx) se aparea con la suite del fe_path declarado',
    (r.perAc[2].code || []).some((c) => /feapp\/tests-result\.json/.test(c)), JSON.stringify(r.perAc[2].code));
  check('fila BE se aparea con la suite del repo, no con la más nueva a secas',
    (r.perAc[1].code || []).some((c) => /Proj\/tests-result\.json/.test(c)), JSON.stringify(r.perAc[1].code));
});

// 27. `.test.js` es un test de BACKEND (node --test), no señal de frontend. Un hint de
//     `.test.` a secas, o un nombre de producto EN DURO en el harness, aparearía una fila `foo.test.js`
//     con la suite del subproyecto FE. Lo específico del producto
//     vive en su .tycon/advisors.yaml, no en el regex del harness.
block('27. .test.js es un test de BACKEND (node --test), no señal de frontend', () => {
  const f = makeWorkspace();
  const feAdv = path.join(f.repo, 'ceibo-deposito', '.advisors');
  fs.mkdirSync(feAdv, { recursive: true });
  fs.mkdirSync(path.join(f.repo, '.tycon'), { recursive: true });
  fs.writeFileSync(path.join(f.repo, '.tycon', 'advisors.yaml'),
    'evidence:\n  fe_paths:\n    - ceibo-deposito\n');
  writeTestsResult(f.advDir, '9.9', true, new Date().toISOString()); // be
  writeTestsResult(feAdv, '9.9', true, new Date().toISOString());    // fe (declarada)
  const spec = fs.readFileSync(f.storyPath, 'utf8')
    .replace('| T2 | `FeatureTests.Caso2` |', '| T2 | `tests/unit/foo.test.js` |')
    .replace('| E1 |', '| T9 | `useFoo.test.ts` | 3 | unit | x | y |\n| E1 |');
  fs.writeFileSync(f.storyPath, spec);
  const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  check('fila `.test.js` se aparea con la suite BACKEND del repo',
    (r.perAc[2].code || []).some((c) => /Proj\/tests-result\.json/.test(c)), JSON.stringify(r.perAc[2].code));
  check('fila `.test.ts` (vitest) sigue apareando con la suite FE',
    (r.perAc[3].code || []).some((c) => /ceibo-deposito\/tests-result\.json/.test(c)), JSON.stringify(r.perAc[3].code));
});

// 28. El fallback de "suite única" NO puede cubrir una fila
//     cuyo PROPIO lado tiene la suite EN ROJO. greenByKind filtra los rojos antes, así que
//     "una sola suite verde" sería indistinguible de "dos suites, una roja" — y la verde del
//     otro lado validaría la declaración `covered_by` de un AC cuyo lado está roto (lo
//     volvería waiveable cuando debe bloquear).
block('28. El fallback de "suite única" NO puede cubrir una fila cuyo PROPIO lado tiene la suite EN ROJO', () => {
  const f = makeWorkspace();
  const feAdv = path.join(f.repo, 'feapp', '.advisors');
  fs.mkdirSync(feAdv, { recursive: true });
  fs.mkdirSync(path.join(f.repo, '.tycon'), { recursive: true });
  fs.writeFileSync(path.join(f.repo, '.tycon', 'advisors.yaml'),
    'evidence:\n  fe_paths:\n    - feapp\n');
  writeTestsResult(f.advDir, '9.9', false, new Date().toISOString()); // suite BE en ROJO
  writeTestsResult(feAdv, '9.9', true, new Date().toISOString());    // suite FE verde
  const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  check('suite del propio lado ROJA: la verde del otro lado NO cubre la fila',
    (r.perAc[2].code || []).length === 0 && r.perAc[2].verdict === 'NOT-RUN',
    `code=${JSON.stringify(r.perAc[2].code)} verdict=${r.perAc[2].verdict}`);
});

// 29. Si el bloque `evidence:` existe pero el parser no le sacó NINGUNA
//     entrada, se avisa — un formato YAML válido que el parser mínimo no entiende no puede
//     degradar la config en silencio (companion perdido = rojo falso; fe_paths perdido =
//     detector de UI diluido).
block('29. El bloque evidence: existe pero el parser no le sacó NINGUNA entrada: se avisa', () => {
  const f = makeWorkspace();
  fs.mkdirSync(path.join(f.repo, '.tycon'), { recursive: true });
  fs.writeFileSync(path.join(f.repo, '.tycon', 'advisors.yaml'),
    'evidence:\n  companion_repos:\n- MalIndentado\n'); // item a indent 0 → fuera del bloque
  const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  check('bloque evidence presente con 0 entradas parseadas → warning',
    r.warnings.some((w) => /evidence/.test(w) && /0 entradas|ninguna entrada|sin entradas/i.test(w)),
    JSON.stringify(r.warnings));
});

// 30. Sin repo git (fail-closed) el warning 🚫 de "repos NO declarados"
//     no puede acusar al PROPIO repo de la story — la evidencia no cuenta por el
//     fail-closed; acusarlo confunde al lector y apunta al lugar equivocado.
block('30. Sin repo git, el warning de "repos NO declarados" no acusa al PROPIO repo de la story', () => {
  const f = makeWorkspace({ noGit: true });
  writeGate(f.dodDir, '9.9', recentCompact(), 'PASS', 'story-9-9.spec.ts', f.gatesLog);
  const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  check('fail-closed sin repo: el 🚫 no acusa al propio repo como "NO declarado"',
    !r.warnings.some((w) => /🚫/.test(w) && /Proj/.test(w)), JSON.stringify(r.warnings));
});

// 31. DODRT-C8 — contexto del verbo de mutación.
//     En una feature READ-ONLY, una lista léxica
//     marcaría ACs de LECTURA como "acción sin ejecutar" y el
//     pipeline quedaría sin salida limpia (no hay acción que ejecutar, y los dos escapes
//     previstos —`--mutates` y `runtime_not_verifiable`— declararían algo falso).
//
//     La asimetría manda: neutralizar de más apaga el control. Por eso cada caso que
//     NEUTRALIZA viene con su gemelo que SIGUE disparando.
block('31. DODRT-C8 — contexto del verbo de mutación', () => {
  const esAccion = rm.acEsDeAccion;

  // --- (a) NEGACIÓN inmediata: el AC afirma que la acción NO ocurre.
  check('AC 12 real: "no se descarta por el LEFT JOIN" NO es acción',
    esAccion('`estado` viene `null` y la solicitud **igual aparece** en la lista '
      + '(no se descarta por el LEFT JOIN).') === false);
  check('"nunca se elimina" NO es acción',
    esAccion('la fila nunca se elimina del histórico') === false);

  // gemelo: sin la negación, el MISMO verbo sigue disparando.
  check('"se descarta la fila" SÍ es acción (sin negación)',
    esAccion('se descarta la fila del lote') === true);
  check('"el usuario elimina el lote" SÍ es acción',
    esAccion('el usuario elimina el lote') === true);

  // --- (b) LOOKUP: "resuelve EN/POR <catálogo>" es un match contra una tabla, no una acción.
  check('AC 11 real: "resuelve en Parameters" NO es acción',
    esAccion('un pedido con `idEstadoPedidoActual` que resuelve en `Parameters`, '
      + 'entonces `estado` trae el `ParameterName`') === false);
  check('"se resuelve por TypeName" NO es acción',
    esAccion('el tipo de envío se resuelve por `ParametersTypes.TypeName`') === false);

  // gemelo: "resolver" como MUTACIÓN real (sin complemento de lookup) sigue disparando.
  check('"el encargado resuelve el reclamo" SÍ es acción',
    esAccion('el encargado resuelve el reclamo y el caso pasa a cerrado') === true);
  check('"resolver el ticket" SÍ es acción',
    esAccion('el operador puede resolver el ticket desde la grilla') === true);

  // gemelo del gemelo: el guard de lookup vale SÓLO para 'resolver'. Si se aplicara a
  // cualquier verbo, todo "se <muta> en/por <algo>" quedaría neutralizado — falso negativo
  // caro y silencioso.
  check('"se registra en la tabla" SÍ es acción (en/por no neutraliza a otros verbos)',
    esAccion('el movimiento se registra en la tabla de auditoría') === true);
  check('"se envía por mail" SÍ es acción',
    esAccion('el comprobante se envía por mail al beneficiario') === true);

  // --- (g) LOG: «registra un log» escribe una línea de diagnóstico, no cambia datos (fila 231, informe de
  //     un dev del 24/11). Sólo 'registrar', con el log, la consola o la salida de errores pegado al verbo y
  //     sin una tabla ni una base en la misma frase.
  check('"registra un log con el motivo" NO es acción',
    esAccion('si la llamada falla, el plugin registra un log con el motivo y devuelve 502') === false);
  check('"se registra en el log un warning" NO es acción',
    esAccion('cuando el token vence se registra en el log un warning') === false);
  check('"registra el error en consola" NO es acción',
    esAccion('el formulario registra el error en consola y muestra el aviso') === false);
  // gemelos: un log que va a una tabla o una base es un dato; otro verbo de la frase sigue disparando
  check('"registra un log de auditoría en la tabla AuditLog" SÍ es acción',
    esAccion('el servicio registra un log de auditoría en la tabla AuditLog') === true);
  check('"registra un log y guarda el pedido" SÍ es acción (guarda)',
    esAccion('registra un log y guarda el pedido') === true);
  check('"registra el pedido y lo informa en el log" SÍ es acción (el log no es lo registrado)',
    esAccion('registra el pedido del cliente y lo informa en el log') === true);
  check('"loguea" no está en la lista: "actualiza el estado y lo registra en el log" SÍ es acción (actualiza)',
    esAccion('actualiza el estado y lo registra en el log') === true);

  // --- (c) La neutralización es POR APARICIÓN: si alguna sobrevive, el AC es de acción.
  //     Éste es el guard que evita que un "no" suelto apague un AC que sí muta.
  check('un verbo negado NO tapa a otro verbo sin negar en el mismo AC',
    esAccion('el lote no se elimina, pero se crea una contrapartida') === true);

  // --- (d) El caso ORIGINAL de DODRT-C8 sigue detectándose.
  check('regresión del caso original: "puede asignar una ruta" SÍ es acción',
    esAccion('el encargado puede asignar una ruta a un repartidor de la zona') === true);

  // --- (e) Una negación LEJANA no debe apagar el verbo (falso negativo caro).
  check('negación lejana no neutraliza: "sin permisos … puede asignar" SÍ es acción',
    esAccion('un usuario sin permisos de zona igualmente puede asignar el caso') === true);
});

// 32. DODRT-C8 — ENDURECIMIENTO: la negación no neutraliza un AC de RE-EJECUCIÓN.
//     El neutralizador de contexto (caso 31) rescata ACs de lectura, pero algunos rescates serían un
//     error: criterios de idempotencia/concurrencia donde la acción SÍ se
//     ejecuta (dos veces) y la negación califica al DUPLICADO, no a la acción. Son justo los ACs
//     donde más vale exigir la mutación corrida de verdad: un duplicado sólo aparece corriendo.
//
//     El guard pide DOS señales juntas (repetición + duplicación). Cada caso que RE-BLOQUEA va
//     con su gemelo que tiene una sola señal y DEBE seguir rescatado — es la mitad cara del
//     control: con una señal sola vuelven a bloquearse ACs de lectura legítimos.
block('32. DODRT-C8 — ENDURECIMIENTO: la negación no neutraliza un AC de RE-EJECUCIÓN', () => {
  const esAccion = rm.acEsDeAccion;

  // --- RE-BLOQUEA: los arquetipos de acción que sí tienen que frenar.
  check('idempotencia: "ya iniciada … NO crea registro duplicado" SÍ es acción',
    esAccion('Doble inicio (idempotente): IniciarTransoperatorio con orden ya iniciada '
      + 'retorna 200 OK con etapaProcesoId existente — NO crea registro duplicado.') === true);
  check('re-ejecución: "se vuelve a escanear … status duplicate" SÍ es acción',
    esAccion('Given una muestra cuyo evento de Recepción ya está COMPLETADO When se vuelve a '
      + 'escanear Then devuelve status: "duplicate" y NO se crea un segundo evento.') === true);
  check('concurrencia: "nunca se asigna la misma extension dos veces" SÍ es acción',
    esAccion('Dos asignaciones concurrentes al mismo proyecto se serializan — nunca se asigna '
      + 'la misma extension dos veces') === true);
  check('seeds idempotentes: "re-ejecutar … NO se crea un script nuevo" SÍ es acción',
    esAccion('Los seeds son idempotentes (re-ejecutar el baseline no falla ni duplica). NO se '
      + 'crea un script incremental nuevo: el baseline es la única fuente.') === true);

  // --- GEMELOS: una sola señal NO alcanza. Si alguno de estos se pone rojo, el guard se
  //     ensanchó y vuelven a bloquearse ACs de lectura — el problema que el caso 31 resuelve.
  check('sólo duplicación (sin repetición): "NO duplicar ExportHelpers.cs" NO es acción',
    esAccion('NO duplicar Features/Listados/Services/ExportHelpers.cs: esta story es owner '
      + 'del archivo. Story 8.4 lo CONSUME (no crea, no duplica).') === false);
  check('sólo repetición (sin duplicación): "ya existe … 409" NO es acción',
    esAccion('Given un alta cuyo documento ya existe en un cliente activo When el backend '
      + 'responde 409 Then el modal permanece abierto y muestra el mensaje.') === false);
  check('sólo repetición: "ya está activo … no crea nada" NO es acción',
    esAccion('Given un id que no existe o que ya está activo When se reactiva Then responde '
      + '404 — no crea nada.') === false);
  // "ya es" NO cuenta como repetición: es un falso positivo medido.
  check('"ya es el WARNING … no se duplica el reporte" NO es acción',
    esAccion('Then no emite nada — el caso del nombre no declarado ya es el WARNING '
      + 'ir-undeclared-data-ref de 3.13, y no se duplica el reporte') === false);

  // --- El endurecimiento NO toca el neutralizador de lookup (b): el caso de lookup sigue verde.
  check('AC 11 de FRESNO: "resuelve en Parameters" sigue sin ser acción',
    esAccion('un pedido con idEstadoPedidoActual que resuelve en Parameters') === false);
});

// 32b. DODRT-C8 — condicional y rechazo HTTP. Los dos
//      AC que sin esto habría que eximir a mano: uno describe lo que PASARÍA si el rollback cayera en la carpeta de
//      deploy, el otro un pedido que se rechaza con 401. Cada neutralizador va con su gemelo que SIGUE
//      disparando: el futuro y el rechazo de una persona sí son acciones.
block('32b. DODRT-C8 — condicional y rechazo HTTP', () => {
  const esAccion = rm.acEsDeAccion;
  check('condicional: "cada deploy borraría la columna y cerraría todos los plugins" NO es acción',
    esAccion('El rollback vive en database-rollback/: rollback.sql ordena antes que .sql, así que cada '
      + 'deploy borraría la columna y cerraría todos los plugins.') === false);
  check('gemelo: el futuro "se creará el registro" SÍ es acción',
    esAccion('When confirma el alta Then se creará el registro en la tabla') === true);
  check('rechazo HTTP: "se rechaza sin invocar el handler: `401`" NO es acción',
    esAccion('Given un externo cuyo usuario no existe When llega Then se rechaza sin invocar el handler: '
      + '`401`, motivo invalid_claims.') === false);
  check('gemelo: "el supervisor rechaza la solicitud" (sin código) SÍ es acción',
    esAccion('When el supervisor rechaza la solicitud Then queda en estado Rechazada') === true);
  check('gemelo: el código en OTRA oración no neutraliza ("rechaza la solicitud. … 403")',
    esAccion('When el supervisor rechaza la solicitud. Un usuario sin rol recibe 403.') === true);
});

// 32c. DODRT-C8 — «sin» + infinitivo.
//      «sus pruebas pasan SIN EDITAR» describe algo que no pasa. Cada caso va con su gemelo que SIGUE
//      disparando: un verbo de acción en otra parte de la oración, y los criterios de idempotencia o
//      repetición, donde la acción sí corre (con una sola señal alcanza).
block('32c. DODRT-C8 — «sin» + infinitivo', () => {
  const esAccion = rm.acEsDeAccion;
  check('sin + infinitivo: "sus pruebas pasan sin editar" NO es acción',
    esAccion('Then sus pruebas pasan sin editar ni una línea') === false);
  check('sin + infinitivo: "reusa el servicio sin modificar sus contratos" NO es acción',
    esAccion('Las transiciones reusan el servicio de escaneo sin modificar sus contratos.') === false);
  check('gemelo: "guarda el pedido sin confirmar el aviso" SÍ es acción',
    esAccion('el operador guarda el pedido sin confirmar el aviso') === true);
  check('gemelo: idempotencia — "el mismo pedido 2x → 200 sin crear duplicado" SÍ es acción',
    esAccion('el mismo pedido 2x → 200 sin crear duplicado') === true);
  check('gemelo: "llega de nuevo … sin crear acción ni mensaje" SÍ es acción',
    esAccion('When el evento llega de nuevo Then responde 200 sin crear acción ni mensaje') === true);
  // Gemelos de repetición: sin estas señales, los cinco pasarían a lectura.
  check('gemelo: "llega nuevamente con el mismo id … sin crear otro registro" SÍ es acción',
    esAccion('When el webhook llega nuevamente con el mismo id, Then responde 200 sin crear otro registro') === true);
  check('gemelo: "el job corre otra vez … sin enviar el mail" SÍ es acción',
    esAccion('When el job corre otra vez, Then termina sin enviar el mail') === true);
  check('gemelo: "el cliente reenvía el formulario … sin crear otra orden" SÍ es acción',
    esAccion('When el cliente reenvía el formulario, la API responde 200 sin crear otra orden') === true);
  check('gemelo: "retoma la cola sin reprocesar los ya procesados" SÍ es acción',
    esAccion('Al reiniciar el worker, retoma la cola sin reprocesar los mensajes ya procesados') === true);
  check('gemelo: "SKU existente (upsert) → sin crear un producto nuevo" SÍ es acción',
    esAccion('When el import corre con un SKU existente (upsert) → sin crear un producto nuevo') === true);
  // Más formas de escribir la repetición.
  check('gemelo: "llega tres veces … sin crear otra orden" SÍ es acción',
    esAccion('When el webhook llega tres veces, Then responde 200 sin crear otra orden') === true);
  check('gemelo: "ante un retry … sin crear otra orden" SÍ es acción',
    esAccion('Ante un retry del cliente, la API responde 200 sin crear otra orden') === true);
  check('gemelo: "al re-procesar el lote … sin crear registros" SÍ es acción',
    esAccion('Al re-procesar el lote, termina sin crear registros nuevos') === true);
  check('gemelo: "llega el mismo payload … sin guardar otro registro" SÍ es acción',
    esAccion('When llega el mismo payload, Then responde 200 sin guardar otro registro') === true);
  check('gemelo: "la misma request … sin enviar otro mail" SÍ es acción',
    esAccion('When el cliente manda la misma request, Then responde 200 sin enviar otro mail') === true);
  // El «sin» tiene que estar PEGADO al infinitivo: una forma conjugada o un «sin» lejano no neutralizan.
  check('gemelo: "sin" lejano ("un usuario sin permisos intenta editar") no neutraliza',
    esAccion('When un usuario sin permisos intenta editar, Then 403') === true);
  // Límite aceptado: un criterio cuyo verbo real no está en la lista
  // («arrancar») que sólo se marcaba por el «sin» + infinitivo deja de marcarse. Si un día se suman verbos a la
  // lista, este caso cambia a propósito y la medición va aparte.
  check('límite aceptado: "se puede arrancar sin cerrar la anterior" deja de ser acción (el verbo real no está en la lista)',
    esAccion('la siguiente tanda se puede arrancar sin cerrar la anterior') === false);
});

// 33. DODRT-C8 — la EXENCIÓN declarada por AC: `@runtime-exempt(DODRT-C8): <motivo>`.
//     Aun con los neutralizadores de contexto (casos 31 y 32) quedan falsos positivos que
//     NINGUNA heurística gramatical resuelve: el verbo NOMBRA un endpoint,
//     un botón o un permiso, en un AC que verifica que la acción se BLOQUEA ("los endpoints
//     iniciar / cerrar retornan 403"). Ahí falta contexto que sólo tiene la persona.
//
//     La marca corrige la CLASIFICACIÓN, nunca la verificación: el AC sigue necesitando su
//     evidencia runtime. Por eso es una afirmación distinta de `runtime_not_verifiable:` —y
//     chequeable, y por eso auditable.
block('33. DODRT-C8 — la EXENCIÓN declarada por AC: @runtime-exempt(DODRT-C8)', () => {
  // --- (a) el parser, como función pura.
  const P = rm.parseExencionC8;
  check('marca con motivo → válida, y el motivo se recorta',
    P('los endpoints iniciar/cerrar retornan 403 @runtime-exempt(DODRT-C8): "iniciar" es el nombre del endpoint.').valida === true);
  check('el TEXTO devuelto viene SIN la marca ni el motivo',
    /runtime-exempt|nombre del endpoint/.test(
      P('el botón Iniciar retrabajo queda deshabilitado @runtime-exempt(DODRT-C8): es un label de UI').texto) === false);
  check('sin marca → no marcada y el texto queda igual',
    P('el encargado puede asignar una ruta').marcada === false);
  check('marca SIN motivo → marcada pero NO válida',
    P('los endpoints iniciar/cerrar retornan 403 @runtime-exempt(DODRT-C8):').valida === false);
  check('motivo demasiado corto ("n/a") NO alcanza',
    P('retorna 403 @runtime-exempt(DODRT-C8): n/a').valida === false);
  // El motivo NO puede alimentar al clasificador: si lo hiciera, escribir "porque nadie asigna
  // nada" volvería de ACCIÓN a un AC de lectura — la marca se volvería contra su propio dueño.
  check('el motivo no entra al clasificador de verbos',
    rm.acEsDeAccion(P('la vista se muestra en modo lectura @runtime-exempt(DODRT-C8): '
      + 'nadie puede asignar ni crear nada acá').texto) === false);

  // --- (b) end-to-end: el MISMO AC de acción, con y sin la marca.
  const acAccion = '3. Desde un item, el encargado puede asignar una ruta por los caminos que ya existen.';
  const acExento = '3. Los endpoints asignar / cerrar retornan 403 para roles no autorizados. '
    + '@runtime-exempt(DODRT-C8): son los nombres de los endpoints; el AC verifica el rechazo, no la asignación.';

  const conAc = (texto) => {
    const f = makeWorkspace();
    const story = fs.readFileSync(f.storyPath, 'utf8')
      .replace('3. **Given** otra cosa, **Then** otro resultado.', texto);
    fs.writeFileSync(f.storyPath, story);
    // Gate E2E que sólo MIRA (títulos sin @mutates) — cubre los ACs 1 y 3.
    writeGate(f.dodDir, '9.9', recentCompact(20), 'PASS', 'story-9-9.spec.ts', f.gatesLog, true,
      ['flujo: abre la vista y ve el botón @ac-1 @ac-3']);
    return rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  };

  // gemelo SIN marca: el control sigue bloqueando (si esto se pone verde, la regla murió).
  check('sin marca, el AC de acción sigue bloqueando (RUNTIME-PARCIAL)',
    conAc(acAccion).perAc[3].verdict === 'RUNTIME-PARCIAL', conAc(acAccion).perAc[3].verdict);

  const rEx = conAc(acExento);
  check('con marca válida, el AC queda RUNTIME (no se le pide la escritura)',
    rEx.perAc[3].verdict === 'RUNTIME', rEx.perAc[3].verdict);
  check('la exención queda REGISTRADA en el resultado',
    (rEx.exencionesC8 || []).some((e) => e.ac === 3 && e.valida) && rEx.stats.exentosC8 === 1,
    JSON.stringify(rEx.exencionesC8));
  check('la exención GRITA en warnings, con el motivo',
    rEx.warnings.some((w) => /#3/.test(w) && /@runtime-exempt/.test(w) && /nombres de los endpoints/.test(w)),
    JSON.stringify(rEx.warnings.slice(-2)));
  check('el warning aclara que NO levanta la verificación runtime',
    rEx.warnings.some((w) => /#3/.test(w) && /NO levanta la verificación runtime/.test(w)));
  check('la exención se ve en el artefacto renderizado',
    /⚖️ verbo exento/.test(rm.renderMd(rEx)) && /Verbos exentos de DODRT-C8/.test(rm.renderMd(rEx)));

  // --- (c) marca SIN motivo: no cuenta, y avisa. El opt-out sin constancia es el anti-patrón.
  const rSin = conAc('3. Desde un item, el encargado puede asignar una ruta. @runtime-exempt(DODRT-C8):');
  check('marca sin motivo NO exime: el AC sigue bloqueando',
    rSin.perAc[3].verdict === 'RUNTIME-PARCIAL', rSin.perAc[3].verdict);
  check('marca sin motivo avisa que el motivo es obligatorio',
    rSin.warnings.some((w) => /#3/.test(w) && /SIN motivo/.test(w)));
  check('marca sin motivo NO suma a las exenciones válidas', rSin.stats.exentosC8 === 0);

  // --- (d) tres o más exenciones en una story → grita. Puede ser legítimo, pero es la forma
  //     que tendría el abuso, así que se mira.
  {
    const f = makeWorkspace();
    const marca = (n) => `@runtime-exempt(DODRT-C8): "asignar" es el nombre del endpoint ${n}`;
    const story = fs.readFileSync(f.storyPath, 'utf8')
      .replace('1. **Given** algo, **When** pasa, **Then** resultado.', `1. El endpoint asignar retorna 403. ${marca(1)}`)
      .replace('2. **ERROR_CASE:** input inválido → 422.', `2. El endpoint asignar retorna 422. ${marca(2)}`)
      .replace('3. **Given** otra cosa, **Then** otro resultado.', `3. El endpoint asignar retorna 404. ${marca(3)}`);
    fs.writeFileSync(f.storyPath, story);
    const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
    check('3 exenciones en una story → warning fuerte que las lista',
      r.warnings.some((w) => /🔴/.test(w) && /3 ACs exentos/.test(w) && /#1/.test(w) && /#3/.test(w)),
      JSON.stringify(r.warnings.filter((w) => /exent/.test(w))));
  }
  // --- (d2) la marca al FINAL de un AC largo (más de 600 caracteres) cuenta igual. Leerla del texto
  //     cortado a 600 dejaría el AC rojo sin decir por qué. 🔴 Rojo si la marca vuelve a leerse del texto cortado.
  {
    const relleno = ' El rechazo se ve en la respuesta y en el registro de auditoría, con el rol que lo pidió.'.repeat(9);
    const acLargo = '3. Los endpoints asignar / cerrar retornan 403 para roles no autorizados.' + relleno
      + ' @runtime-exempt(DODRT-C8): son los nombres de los endpoints; el AC verifica el rechazo, no la asignación.';
    check('(d2) el AC de prueba de verdad pasa de 600 caracteres', acLargo.length > 700, String(acLargo.length));
    const rLargo = conAc(acLargo);
    check('(d2) marca al final de un AC largo: cuenta, y el AC queda RUNTIME',
      rLargo.perAc[3].verdict === 'RUNTIME' && rLargo.stats.exentosC8 === 1, `${rLargo.perAc[3].verdict} exentos=${rLargo.stats.exentosC8}`);
    // control: el mismo AC largo SIN marca sigue bloqueando (el relleno no apagó la regla)
    const rLargoSin = conAc(acLargo.replace(/ @runtime-exempt[\s\S]*$/, '').replace('retornan 403', 'permiten asignar una ruta'));
    check('(d2) control: el AC largo de acción SIN marca sigue bloqueando',
      rLargoSin.perAc[3].verdict === 'RUNTIME-PARCIAL', rLargoSin.perAc[3].verdict);
  }
  // --- (e) 🔴 LO QUE LA MARCA NO HACE: un AC exento SIN evidencia de corrida sigue bloqueando.
  //     Es la línea entera del mecanismo — si esto se pone verde, la marca dejó de ser "el verbo
  //     no es una acción" y pasó a ser "no verifiqué", que es justo lo que no puede declarar.
  {
    const f = makeWorkspace();
    const story = fs.readFileSync(f.storyPath, 'utf8')
      .replace('3. **Given** otra cosa, **Then** otro resultado.',
        '3. El endpoint asignar retorna 403 para roles no autorizados. '
        + '@runtime-exempt(DODRT-C8): es el nombre del endpoint, el AC verifica el rechazo.');
    fs.writeFileSync(f.storyPath, story);
    // NINGÚN gate, ningún smoke: el AC no se corrió.
    const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
    check('AC exento SIN evidencia runtime sigue bloqueando (la marca no verifica nada)',
      r.perAc[3].verdict !== 'RUNTIME' && r.green === false && (r.pendientes || []).includes(3),
      `${r.perAc[3].verdict} green=${r.green}`);
  }
  // --- (f) El TEXTO de la marca no puede volverse en contra del AC. Una marca INVÁLIDA (motivo
  //     corto) no exime —correcto— pero su motivo tampoco debe entrar al clasificador: un AC de
  //     LECTURA quedaría marcado como de acción por una palabra que escribió el autor de la
  //     marca, no el del criterio. Sin este caso, reemplazar
  //     `ex.texto` por el texto crudo no rompería ningún test.
  {
    const f = makeWorkspace();
    const story = fs.readFileSync(f.storyPath, 'utf8')
      .replace('3. **Given** otra cosa, **Then** otro resultado.',
        '3. La grilla se muestra en modo lectura. @runtime-exempt(DODRT-C8): asigna');
    fs.writeFileSync(f.storyPath, story);
    writeGate(f.dodDir, '9.9', recentCompact(20), 'PASS', 'story-9-9.spec.ts', f.gatesLog, true,
      ['flujo: abre la vista @ac-1 @ac-3']);
    const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
    check('el motivo de una marca inválida no convierte en acción a un AC de lectura',
      r.perAc[3].verdict === 'RUNTIME', r.perAc[3].verdict);
    check('…y la marca inválida igual avisa', r.warnings.some((w) => /#3/.test(w) && /SIN motivo/.test(w)));
  }
});

// ---------------------------------------------------------------- humos con expectativa
// La prueba dice qué esperaba y qué salió. Un humo nuevo (`"v":2`) trae su expectativa (`pass_if`) y la salida
// guardada con su sha256 en el espejo del home. La matriz no lo cuenta si la salida falta o cambió después de correr,
// y muestra la expectativa y la ruta. Las líneas sin `v` cuentan con la regla de siempre.
block('Humos con expectativa: la prueba dice qué esperaba y qué salió', () => {
  const L = require(path.join(__dirname, 'lib', 'smoke-ledger-line.js'));
  // Dorado: salida normalizada del caso T13, generada con la versión de la matriz que lo define.
  // Si un cambio a la matriz lo rompe a propósito, se regenera con el código viejo, nunca con el nuevo.
  const DORADO_LINEAS_VIEJAS = "{\"perAc\":{\"1\":{\"verdict\":\"RUNTIME\",\"runtime\":[\"E1 (9.9-e2e-gate-<TSC>.md)\"],\"code\":[],\"text\":\"Given algo, When pasa, Then resultado.\",\"mutacion\":null,\"exentoC8\":null,\"fuentes\":{\"e2e\":[\"9.9-e2e-gate-<TSC>.md\"],\"smoke\":[]}},\"2\":{\"verdict\":\"RUNTIME\",\"runtime\":[\"smoke <TS>\"],\"code\":[],\"text\":\"ERROR_CASE: input inválido → 422.\",\"mutacion\":null,\"exentoC8\":null,\"fuentes\":{\"e2e\":[],\"smoke\":[\"<TS>\"]}},\"3\":{\"verdict\":\"RUNTIME\",\"runtime\":[\"E1 (9.9-e2e-gate-<TSC>.md)\",\"smoke <TS>\"],\"code\":[],\"text\":\"Given otra cosa, Then otro resultado.\",\"mutacion\":null,\"exentoC8\":null,\"fuentes\":{\"e2e\":[\"9.9-e2e-gate-<TSC>.md\"],\"smoke\":[\"<TS>\"]}}},\"green\":true,\"pendientes\":[],\"warnings\":[],\"md\":\"# Matriz de verificación runtime — Story 9.9 (DODRT-C6)\\n\\n**Generado**: <TS> · **matrix_hash**: `<HASH>` · **veredicto**: 🟢 VERDE\\n**Cobertura**: 3/3 ACs corridos en runtime · 0 sin correr (bloquean) · 0 imposibles-declarados (esperan waiver)\\n\\n| AC | Veredicto | Evidencia runtime | Evidencia código | Razón (si imposible) |\\n|---|---|---|---|---|\\n| #1 | 🟢 RUNTIME | E1 (9.9-e2e-gate-<TSC>.md) | — | — |\\n| #2 | 🟢 RUNTIME | smoke <TS> | — | — |\\n| #3 | 🟢 RUNTIME | E1 (9.9-e2e-gate-<TSC>.md); smoke <TS> | — | — |\\n\\n\"}";

  // Lo que la matriz devuelve, sin lo que cambia de una corrida a otra (carpeta temporal, sellos, hash).
  function normalizado(r, f) {
    const s = JSON.stringify({ perAc: r.perAc, green: r.green, pendientes: r.pendientes, warnings: r.warnings,
      md: rm.renderMd(r) });
    return [fs.realpathSync(f.ws), f.ws].reduce((acc, p) => acc.split(p).join('<WS>'), s)
      .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g, '<TS>')
      .replace(/\d{8}T\d{6}Z/g, '<TSC>')
      .replace(/\d{4}-\d{2}-\d{2}/g, '<FECHA>')
      .replace(/\b[0-9a-f]{12}\b/g, '<HASH>');
  }

  // T13 — Matrix_OldLines_CountAsToday (AC 20, 21, 24): un registro sin `v`, con y sin `--mutates`, y un AC con E2E,
  // dan EXACTAMENTE lo mismo que el dorado de la sección de arriba.
  {
    const f = makeWorkspace();
    // El spec y el guion existen y no simulan el servidor: sin ellos, la matriz avisa que no los pudo leer.
    const fe = path.join(f.repo, 'web');
    fs.mkdirSync(fe, { recursive: true });
    fs.writeFileSync(path.join(fe, 'story-9-9.spec.ts'), "test('flujo: abre la vista @ac-1', async ({ page }) => { await page.goto('/'); });\n");
    fs.writeFileSync(path.join(f.repo, '.advisors', 'smoke-e2e.mjs'), "await fetch('http://app/x', { method: 'POST' });\n");
    // la prueba que pasó nombra los dos criterios de E1: el portón vale para la fila sólo con el @ac de cada uno
    writeGate(f.dodDir, '9.9', recentCompact(20), 'PASS', 'story-9-9.spec.ts', f.gatesLog, true,
      ['flujo: abre la vista @ac-1 @ac-3'], 0, fe);
    L.append({ dodDir: f.dodDir, gatesLog: f.gatesLog, story: '9.9', acs: [2], cmd: 'curl -s http://app/x' });
    L.append({ dodDir: f.dodDir, gatesLog: f.gatesLog, story: '9.9', acs: [3], cmd: 'node .advisors/smoke-e2e.mjs', mutates: true });
    const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
    const got = normalizado(r, f);
    check('T13 líneas viejas: la matriz da lo mismo que antes de la 1.19', got === DORADO_LINEAS_VIEJAS,
      `\n    esperado: ${DORADO_LINEAS_VIEJAS}\n    salió:    ${got}`);
  }

  // T11 — Matrix_V2_MissingOrChangedOutput_NotCounted (AC 7).
  {
    const f = makeWorkspace();
    const w = L.append({ dodDir: f.dodDir, gatesLog: f.gatesLog, story: '9.9', acs: [2],
      v2: { pasaSi: 'responde 422 con el campo inválido nombrado', outputText: 'HTTP/1.1 422\n{"campo":"x"}\n' } });
    fs.rmSync(path.join(f.dodDir, w.output));
    const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
    check('T11 v2 con la salida borrada no cuenta', r.perAc[2].verdict !== 'RUNTIME', r.perAc[2].verdict);
    check('T11 …y la nombra «salida ausente»', r.warnings.some((w2) => /salida ausente/.test(w2)), JSON.stringify(r.warnings));
  }
  {
    const f = makeWorkspace();
    const w = L.append({ dodDir: f.dodDir, gatesLog: f.gatesLog, story: '9.9', acs: [2],
      v2: { pasaSi: 'responde 422 con el campo inválido nombrado', outputText: 'HTTP/1.1 500\n' } });
    fs.writeFileSync(path.join(f.dodDir, w.output), 'HTTP/1.1 422\n{"campo":"x"}\n');
    const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
    check('T11 v2 con la salida editada no cuenta', r.perAc[2].verdict !== 'RUNTIME', r.perAc[2].verdict);
    check('T11 …y la nombra «salida cambiada después de correr»',
      r.warnings.some((w2) => /salida cambiada después de correr/.test(w2)), JSON.stringify(r.warnings));
  }
  {
    // La marca de versión se borró del registro, pero el espejo la trae: sigue siendo `v:2` y sin salida no cuenta.
    const f = makeWorkspace();
    const w = L.append({ dodDir: f.dodDir, gatesLog: f.gatesLog, story: '9.9', acs: [2],
      v2: { pasaSi: 'responde 422', outputText: 'HTTP/1.1 422\n' } });
    const reg = path.join(f.dodDir, '9.9-smoke-ledger.jsonl');
    const e = JSON.parse(fs.readFileSync(reg, 'utf8'));
    delete e.v; delete e.output; delete e.output_sha; delete e.pass_if;
    fs.writeFileSync(reg, JSON.stringify(e) + '\n');
    fs.rmSync(path.join(f.dodDir, w.output));
    const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
    check('T11 borrar el `v` del registro no la vuelve vieja (lo dice el espejo)', r.perAc[2].verdict !== 'RUNTIME', r.perAc[2].verdict);
  }
  {
    // La expectativa editada después de correr tampoco cuenta: su sha está en el espejo.
    const f = makeWorkspace();
    L.append({ dodDir: f.dodDir, gatesLog: f.gatesLog, story: '9.9', acs: [2],
      v2: { pasaSi: 'responde 500', outputText: 'HTTP/1.1 500\n' } });
    const reg = path.join(f.dodDir, '9.9-smoke-ledger.jsonl');
    fs.writeFileSync(reg, fs.readFileSync(reg, 'utf8').replace('responde 500', 'responde 422'));
    const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
    check('T11 v2 con la expectativa editada no cuenta', r.perAc[2].verdict !== 'RUNTIME', r.perAc[2].verdict);
    check('T11 …y la nombra «expectativa cambiada después de correr»',
      r.warnings.some((w2) => /expectativa cambiada después de correr/.test(w2)), JSON.stringify(r.warnings));
  }

  // T12 — Matrix_ShowsPasaSiAndOutput (AC 4).
  {
    const f = makeWorkspace();
    const w = L.append({ dodDir: f.dodDir, gatesLog: f.gatesLog, story: '9.9', acs: [2],
      v2: { pasaSi: 'responde 422 con el campo inválido nombrado', outputText: 'HTTP/1.1 422\n{"campo":"x"}\n' } });
    const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
    check('T12 v2 con su salida intacta cuenta', r.perAc[2].verdict === 'RUNTIME', r.perAc[2].verdict);
    const md = rm.renderMd(r);
    check('T12 el .md muestra el pass_if del AC', md.includes('responde 422 con el campo inválido nombrado'), md);
    check('T12 el .md muestra la ruta de la salida', md.includes(w.output), md);
  }

  // T9 (la parte de la matriz) — dos humos v2 de la misma story en el mismo segundo: cuentan los dos.
  {
    const f = makeWorkspace();
    const ts = L.nowTs();
    L.append({ dodDir: f.dodDir, gatesLog: f.gatesLog, story: '9.9', acs: [2], ts, v2: { pasaSi: 'uno', outputText: 'uno\n' } });
    L.append({ dodDir: f.dodDir, gatesLog: f.gatesLog, story: '9.9', acs: [2], ts, v2: { pasaSi: 'dos', outputText: 'dos\n' } });
    const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
    check('T9 dos humos v2 del mismo segundo cuentan los dos', r.perAc[2].fuentes.smoke.length === 2,
      JSON.stringify(r.perAc[2].fuentes));
    check('T9 …y ninguno da «salida cambiada»', !r.warnings.some((w2) => /cambiada/.test(w2)), JSON.stringify(r.warnings));
  }

  // T18 — Matrix_AckInFrontmatter_StillNotVerified (AC 25): el ack viejo, escrito en el frontmatter, no abre nada.
  {
    const f0 = makeWorkspace();
    const hash = rm.compute({ storyPath: f0.storyPath, gatesLogPath: f0.gatesLog }).hash;
    const f = makeWorkspace({ ack: ['runtime_verification_ack:', `  matrix_hash: ${hash}`, '  manual_acs: [1, 2, 3]',
      '  approved_by: "DevA"', '  date: 2026-07-10'] });
    fs.writeFileSync(path.join(f.dodDir, '9.9-manual-test-plan.md'), '# Plan\n- AC 1\n- AC 2\n- AC 3\n');
    const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
    check('T18 runtime_verification_ack en el frontmatter no deja verde a la matriz',
      r.green === false && [1, 2, 3].every((n) => (r.pendientes || []).includes(n)),
      `green=${r.green} pendientes=${JSON.stringify(r.pendientes)}`);
  }

  // ── Casos límite ──
  // Git reescribe los finales de línea de la salida al hacer checkout (autocrlf en Windows, `eol=lf` en el arnés): un
  // humo legítimo no puede pasar por evidencia editada.
  {
    const f = makeWorkspace();
    const w = L.append({ dodDir: f.dodDir, gatesLog: f.gatesLog, story: '9.9', acs: [2],
      v2: { pasaSi: 'responde 422', outputText: 'HTTP/1.1 422\n{"campo":"x"}\n' } });
    fs.writeFileSync(path.join(f.dodDir, w.output), 'HTTP/1.1 422\r\n{"campo":"x"}\r\n');
    const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
    check('una salida con sus finales de línea reescritos por git sigue contando', r.perAc[2].verdict === 'RUNTIME',
      `${r.perAc[2].verdict} ${JSON.stringify(r.warnings)}`);
  }
  // Una ruta de salida absoluta o con `..` no se sigue: no cuenta, aunque el archivo exista y su sha coincida.
  for (const ruta of ['ABS', '../afuera.txt']) {
    const f = makeWorkspace();
    const texto = 'HTTP/1.1 422\n';
    const afuera = path.join(f.ws, 'afuera.txt');
    fs.writeFileSync(afuera, texto);
    L.append({ dodDir: f.dodDir, gatesLog: f.gatesLog, story: '9.9', acs: [2],
      v2: { pasaSi: 'responde 422', output: ruta === 'ABS' ? afuera : ruta, outputSha: L.sha256(texto) } });
    const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
    check(`una salida con ruta ${ruta === 'ABS' ? 'absoluta' : 'con ..'} no cuenta`,
      r.perAc[2].verdict !== 'RUNTIME' && r.warnings.some((x) => /salida ausente/.test(x)), r.perAc[2].verdict);
  }
  // `--fail-if` editado después de correr: mismo sello que la expectativa.
  {
    const f = makeWorkspace();
    L.append({ dodDir: f.dodDir, gatesLog: f.gatesLog, story: '9.9', acs: [2],
      v2: { pasaSi: 'responde 422', fallaSi: 'cualquier 5xx', outputText: 'HTTP/1.1 422\n' } });
    const reg = path.join(f.dodDir, '9.9-smoke-ledger.jsonl');
    fs.writeFileSync(reg, fs.readFileSync(reg, 'utf8').replace('cualquier 5xx', 'nada'));
    const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
    check('fail_if editado después de correr no cuenta',
      r.perAc[2].verdict !== 'RUNTIME' && r.warnings.some((x) => /expectativa cambiada después de correr/.test(x)),
      r.perAc[2].verdict);
  }
  // La CLI del ayudante de pruebas sale con 2 ante un pedido mal armado, sin escribir nada.
  {
    const { spawnSync } = require('child_process');
    const cli = path.join(__dirname, 'lib', 'smoke-ledger-line.js');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rmx-cli-'));
    const casos = [['--story', '9.9'], ['--dod', dir, '--story', '9.9', '--bogus'], ['--dod', dir, '--story']];
    const rcs = casos.map((a) => spawnSync(process.execPath, [cli, ...a], { encoding: 'utf8' }).status);
    check('la CLI del ayudante sale 2 sin --dod, con una opción desconocida o sin valor',
      rcs.every((x) => x === 2) && fs.readdirSync(dir).length === 0, JSON.stringify(rcs));
  }
});

// Las pruebas apagadas cuentan: un gate PASS con pruebas apagadas, o que no dice cuántas, no deja sus filas con
// evidencia runtime completa; con cero, todo sigue igual.
block('Las pruebas apagadas cuentan: con alguna, o sin saber cuántas, el gate no deja evidencia completa', () => {
  const caso = (skipped) => {
    const f = makeWorkspace();
    writeGate(f.dodDir, '9.9', recentCompact(), 'PASS', 'story-9-9.spec.ts', f.gatesLog, true, null, skipped);
    return rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  };
  // T1 Matriz_SkippedNoOtorga
  const r1 = caso(3);
  check('Matriz_SkippedNoOtorga: PASS con 3 apagadas no deja RUNTIME y el aviso las nombra',
    r1.perAc[1].verdict !== 'RUNTIME' && r1.perAc[3].verdict !== 'RUNTIME' &&
      r1.warnings.some((w) => /3 prueba\(s\) apagada\(s\)/.test(w)), JSON.stringify([r1.perAc[1].verdict, r1.warnings]));
  // T2 Matriz_SkippedCeroIgualQueAntes
  const r2 = caso(0);
  check('Matriz_SkippedCeroIgualQueAntes: PASS con 0 apagadas otorga como siempre',
    r2.perAc[1].verdict === 'RUNTIME' && r2.perAc[3].verdict === 'RUNTIME' && !r2.warnings.some((w) => /apagada/.test(w)),
    JSON.stringify(r2.perAc[1]));
  // T3 Matriz_SkippedAusenteNoEsCero
  const r3 = caso(null);
  check('Matriz_SkippedAusenteNoEsCero: sin la línea queda «no informado», sin RUNTIME',
    r3.perAc[1].verdict !== 'RUNTIME' && r3.warnings.some((w) => /no informa cuántas pruebas se apagaron/.test(w)),
    JSON.stringify([r3.perAc[1].verdict, r3.warnings]));
  // Los formatos que escriben los gates de los repos: `skipped: N` suelto y `skipped=N` dentro de otra línea.
  const conTexto = (linea) => {
    const f = makeWorkspace();
    const ts = recentCompact();
    writeGate(f.dodDir, '9.9', ts, 'PASS', 'story-9-9.spec.ts', f.gatesLog, true, null, null);
    fs.appendFileSync(path.join(f.dodDir, `9.9-e2e-gate-${ts}.md`), `\n${linea}\n`);
    return rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
  };
  check('los formatos de los repos se leen: «skipped: 0» y «skipped=0» otorgan, «skipped=2» no',
    conTexto('skipped: 0').perAc[1].verdict === 'RUNTIME' &&
      conTexto('NOTES: passed=1 failed=0 flaky=0 skipped=0. JSON: x').perAc[1].verdict === 'RUNTIME' &&
      conTexto('verdict=PASS total=3 passed=1 failed=0 skipped=2 scope=scoped').perAc[1].verdict !== 'RUNTIME');
  // La salida pegada de Playwright no cuenta: un «skipped=0» ahí abajo no reemplaza la línea de la cabecera.
  check('un «skipped=0» en la salida pegada no cuenta como la línea de la cabecera',
    conTexto('## Salida\n```\nNOTES skipped=0\n```').perAc[1].verdict !== 'RUNTIME' &&
      conTexto('## Tests corridos\n- un test que dice skipped: 0').perAc[1].verdict !== 'RUNTIME');
  // Un gate con varios filtros: cada uno de sus specs queda atribuido.
  {
    const f = makeWorkspace();
    writeGate(f.dodDir, '9.9', recentCompact(), 'PASS', 'otro.spec.ts story-9-9.spec.ts', f.gatesLog);
    const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
    check('un gate con varios filtros atribuye a cada spec, no sólo al primero', r.perAc[1].verdict === 'RUNTIME',
      JSON.stringify(r.perAc[1]));
  }
});

// ---------------------------------------------------------------- la lista de archivos, escrita como esté
// Una evidencia fresca de los tres criterios: el portón cubre el 1 y el 3, el humo el 2. Con `editadoDespues`, el archivo
// tiene una fecha posterior a toda esa evidencia. Estos laboratorios no tienen git de verdad: nadie contesta que no cambió.
block('La lista de archivos, escrita como esté', () => {
  const labLista = (listaArchivos, { editadoDespues = false } = {}) => {
    const f = makeWorkspace({ listaArchivos });
    writeGate(f.dodDir, '9.9', recentCompact(10), 'PASS', 'story-9-9.spec.ts', f.gatesLog);
    writeMirroredSmoke(f.dodDir, f.gatesLog, '9.9', [2]);
    writeTestsResult(f.advDir, '9.9', true, new Date().toISOString());
    if (editadoDespues) {
      const despues = new Date(Date.now() + 60 * 1000);
      fs.utimesSync(f.codeFile, despues, despues);
    }
    return { f, r: rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog }) };
  };
  const vencida = ({ r }) => r.perAc[1].verdict === 'NOT-RUN' && r.perAc[2].verdict === 'NOT-RUN' && r.codeMtime > 0 && !r.green;
  const leida = (nombre, lista) => {
    const lab = labLista(lista, { editadoDespues: true });
    check(nombre, vencida(lab), JSON.stringify({ ac1: lab.r.perAc[1].verdict, codeMtime: lab.r.codeMtime }));
  };

  leida('T1 Lista_ComillasDobles_ArchivoEditadoDespues_NoCuenta @story-8.191 @ac-1', ['files_to_modify:', '  - "src/Feature.cs"']);
  leida('T2 Lista_ComillasSimples_ArchivoEditadoDespues_NoCuenta @story-8.191 @ac-1', ['files_to_modify:', "  - 'src/Feature.cs'"]);
  leida('T3 Lista_ComentarioAntesDelPrimerItem_LeeLoQueSigue @story-8.191 @ac-2', ['files_to_modify:', '  # público', '  - src/Feature.cs']);
  leida('T4 Lista_ComentarioEntreItems_LeeLoQueSigue @story-8.191 @ac-2', ['files_to_modify:', '  - src/Otro.cs', '  # público', '  - src/Feature.cs']);
  leida('T5 Lista_ComentarioTrasLaClave_LaLee @story-8.191 @ac-3', ['files_to_modify:  # público', '  - src/Feature.cs']);
  leida('T6 Lista_EnLinea_LaLee @story-8.191 @ac-4', ['files_to_modify: ["src/Feature.cs"]']);
  leida('T7 Lista_ItemsALaMismaSangria_LosLee @story-8.191 @ac-5', ['files_to_modify:', '- src/Feature.cs']);
  leida('T8 Item_ComentarioAlFinal_RutaLimpia @story-8.191 @ac-6', ['files_to_modify:', '  - "src/Feature.cs"  # AC1']);
  leida('T6 Matriz_ComentarioSinSangria_ArchivoEditado_NoCuenta @story-8.194 @ac-6',
    ['files_to_modify:', '  - src/Otro.cs', '# público', '  - src/Feature.cs']);
  leida('T7 Matriz_ListaPartida_ArchivoEditado_NoCuenta @story-8.194 @ac-7', ['files_to_modify: [', '  "src/Feature.cs"', ']']);

  const conAviso = labLista(['files_to_modify:', '  - "src/Feature.cs"'], { editadoDespues: true });
  const aviso = conAviso.r.warnings.find((w) => /es ANTERIOR al último edit de código/.test(w)) || '';
  check('T9 Aviso_NombraLaRutaSinComillas @story-8.191 @ac-7', aviso.includes('(src/Feature.cs:') && !aviso.includes('"src/Feature.cs"'), conAviso.r.warnings.join('\n'));

  const fuente = fs.readFileSync(path.join(__dirname, '..', 'runtime-matrix.js'), 'utf8');
  check('T10 Matriz_UsaElLectorCompartido @story-8.191 @ac-8',
    /parseDeclaredFiles\(content, \{ allForms: true \}\)/.test(fuente) && !fuente.includes('frontmatterFileList'));

  const sinComillas = ['files_to_modify:', '  - src/Feature.cs'];
  const fresca = labLista(sinComillas);
  check('T11 ListaSinComillas_ResultadoIgualQueHoy @story-8.191 @ac-9', fresca.r.green && vencida(labLista(sinComillas, { editadoDespues: true })), JSON.stringify(fresca.r.pendientes));

  const conComillas = labLista(['files_to_modify:', '  - "src/Feature.cs"']);
  check('T12 ComillasConEvidenciaPosterior_SigueVerde @story-8.191 @ac-10', conComillas.r.green, JSON.stringify(conComillas.r.pendientes));

  // Desde la 8.200, un archivo de código declarado que no se puede leer deja la matriz en rojo, con comillas o sin ellas.
  const inexistente = labLista(['files_to_modify:', '  - "src/NoExiste.cs"'], { editadoDespues: true });
  check('T13 ArchivoDeclaradoInexistente_Rojo @story-8.191 @ac-11',
    !inexistente.r.green && inexistente.r.noLeidos.map((n) => n.rel).join() === 'src/NoExiste.cs', JSON.stringify(inexistente.r.noLeidos));

  const noCodigo = makeWorkspace({ listaArchivos: ['files_to_modify:', '  - "docs/x.md"'] });
  writeGate(noCodigo.dodDir, '9.9', recentCompact(10), 'PASS', 'story-9-9.spec.ts', noCodigo.gatesLog);
  writeMirroredSmoke(noCodigo.dodDir, noCodigo.gatesLog, '9.9', [2]);
  writeTestsResult(noCodigo.advDir, '9.9', true, new Date().toISOString());
  const doc = path.join(noCodigo.repo, 'docs', 'x.md');
  fs.mkdirSync(path.dirname(doc), { recursive: true });
  fs.writeFileSync(doc, '# x\n');
  const rDoc = rm.compute({ storyPath: noCodigo.storyPath, gatesLogPath: noCodigo.gatesLog });
  check('T14 NoEsCodigoEntreComillas_NoVence @story-8.191 @ac-12', rDoc.green, JSON.stringify(rDoc.pendientes));
});

// ---------------------------------------------------------------- servidor simulado
// Una prueba con el servidor simulado no cuenta como prueba en vivo: ni por el portón E2E ni por un humo.
block('Servidor simulado: una prueba con él no cuenta como prueba en vivo', () => {
  let sim = {};
  try { sim = require(path.join(__dirname, '..', 'lib', 'simulated-server.js')); } catch (e) { check('lib/simulated-server.js se carga', false, e.message); }
  const REPO_ROOT = path.join(__dirname, '..', '..', '..', '..');
  const vacio = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sim-active-'));
  const calc = (f, extra = {}) => rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog, activeDir: vacio(), ...extra });
  const SPEC_SIMULADO = [
    "import { test, expect } from '@playwright/test';",
    "test('flujo @ac-1 @ac-3', async ({ page }) => {",
    "  await page.route('**/api/pedidos', (r) => r.fulfill({ json: [] }));",
    "  await page.goto('/');",
    '});',
  ].join('\n');
  const SPEC_REAL = "import { test } from '@playwright/test';\ntest('mira @ac-3', async ({ page }) => { await page.goto('/'); });\n";
  // Un frontend de laboratorio con sus specs: { 'tests/story-9-9.spec.ts': texto }.
  const frente = (f, specs) => {
    const fe = path.join(f.repo, 'web');
    for (const [rel, texto] of Object.entries(specs)) {
      fs.mkdirSync(path.dirname(path.join(fe, rel)), { recursive: true });
      fs.writeFileSync(path.join(fe, rel), texto);
    }
    return fe;
  };
  const cambiarHistoria = (f, de, a) => fs.writeFileSync(f.storyPath, fs.readFileSync(f.storyPath, 'utf8').replace(de, a));
  const simDe = (r, ac) => (r.simulados || []).filter((s) => s.ac === ac);

  // T1 — un spec del portón que contesta /api/pedidos con route.fulfill no cuenta en vivo; tampoco un .spec.tsx.
  {
    const f = makeWorkspace();
    const fe = frente(f, { 'tests/story-9-9.spec.ts': SPEC_SIMULADO });
    writeGate(f.dodDir, '9.9', recentCompact(), 'PASS', 'story-9-9.spec.ts', f.gatesLog, true, null, 0, fe);
    const r = calc(f);
    const s = simDe(r, 1);
    check('T1 RuntimeMatrix_SpecConFulfillDeNegocio_NoCuentaEnVivo @story-8.220 @ac-1',
      r.perAc[1].verdict === 'NOT-RUN' && !r.green && s.length === 1 && /story-9-9\.spec\.ts$/.test(s[0].archivo) && s[0].linea === 3,
      JSON.stringify({ v: r.perAc[1].verdict, s }));
    const md = rm.renderMd(r);
    check('T1 la salida nombra el archivo, la regla y no elegir por la persona @story-8.220 @ac-1 @ac-7',
      /Probados con servidor simulado/.test(md) && /story-9-9\.spec\.ts:3/.test(md) && /runtime-waiver/.test(md) && /no elijas por ella/.test(md), md.slice(-1500));

    const g = makeWorkspace();
    const feX = frente(g, { 'src/story-9-9.spec.tsx': SPEC_SIMULADO });
    writeGate(g.dodDir, '9.9', recentCompact(), 'PASS', 'story-9-9', g.gatesLog, true, null, 0, feX);
    const rX = calc(g);
    check('T1 un .spec.tsx del filtro también se mira @story-8.220 @ac-1', rX.perAc[1].verdict === 'NOT-RUN' && simDe(rX, 1).length === 1,
      JSON.stringify({ v: rX.perAc[1].verdict, s: rX.simulados }));
  }

  // T105 — el mismo portón corrió dos specs y sólo uno simula: la fila cuyo spec no simula cuenta en vivo; la otra no.
  // 🔴 mutación: con la descalificación por portón, otro spec que fabrica un 409 le quita la evidencia a éste
  {
    const f = makeWorkspace();
    const fe = frente(f, { 'tests/story-9-9.spec.ts': SPEC_REAL, 'tests/story-9-9-diseno.spec.ts': SPEC_SIMULADO });
    writeGate(f.dodDir, '9.9', recentCompact(), 'PASS', 'story-9-9', f.gatesLog, true, null, 0, fe);
    const r = calc(f);
    check('T105a RuntimeMatrix_OtroSpecDelPortonSimula_EsteCuentaEnVivo',
      r.perAc[3].verdict === 'RUNTIME' && !simDe(r, 3).length, JSON.stringify({ v3: r.perAc[3].verdict, s: r.simulados }));

    // al revés: el spec de la fila es el que simula, y otro spec del portón es real → no cuenta
    const g = makeWorkspace();
    const feG = frente(g, { 'tests/story-9-9.spec.ts': SPEC_SIMULADO, 'tests/story-9-9-otro.spec.ts': SPEC_REAL });
    writeGate(g.dodDir, '9.9', recentCompact(), 'PASS', 'story-9-9', g.gatesLog, true, null, 0, feG);
    const rG = calc(g);
    check('T105b RuntimeMatrix_ElSpecDeLaFilaSimula_NoCuentaAunqueOtroSeaReal',
      rG.perAc[3].verdict === 'NOT-RUN' && simDe(rG, 3).length === 1 && /story-9-9\.spec\.ts$/.test(simDe(rG, 3)[0].archivo),
      JSON.stringify({ v3: rG.perAc[3].verdict, s: rG.simulados }));

    // la fila que no nombra su spec se juzga por el portón entero, como siempre
    const h = makeWorkspace();
    cambiarHistoria(h, '`story-9-9.spec.ts::flujo`', '`story-9-9 flujo`');
    const feH = frente(h, { 'tests/story-9-9.spec.ts': SPEC_REAL, 'tests/story-9-9-diseno.spec.ts': SPEC_SIMULADO });
    writeGate(h.dodDir, '9.9', recentCompact(), 'PASS', 'story-9-9', h.gatesLog, true, null, 0, feH);
    const rH = calc(h);
    check('T105c RuntimeMatrix_FilaSinSuSpec_SeJuzgaPorElPortonEntero',
      rH.perAc[3].verdict === 'NOT-RUN' && simDe(rH, 3).length === 1, JSON.stringify({ v3: rH.perAc[3].verdict, s: rH.simulados }));

    // 🔴 mutación: en un portón donde un spec simula, el título @ac-3 de ese spec acreditaría la fila del spec limpio
    const k = makeWorkspace();
    const feK = frente(k, { 'tests/story-9-9.spec.ts': SPEC_REAL, 'tests/story-9-9-diseno.spec.ts': SPEC_SIMULADO });
    writeGate(k.dodDir, '9.9', recentCompact(), 'PASS', 'story-9-9', k.gatesLog, true, ['flujo @ac-1 @ac-3'], 0, feK);
    const rK = calc(k);
    check('T105d RuntimeMatrix_TituloDelSpecSimulado_NoAcreditaLaFilaDelLimpio',
      rK.perAc[3].verdict !== 'RUNTIME', JSON.stringify({ v3: rK.perAc[3].verdict }));
    const p = makeWorkspace();
    const feP = frente(p, { 'tests/story-9-9.spec.ts': SPEC_REAL, 'tests/story-9-9-diseno.spec.ts': SPEC_SIMULADO });
    writeGate(p.dodDir, '9.9', recentCompact(), 'PASS', 'story-9-9', p.gatesLog, true, ['mira @ac-3', 'flujo @ac-1 @ac-3'], 0, feP);
    const rP = calc(p);
    check('T105d …y el título del spec limpio sí',
      rP.perAc[3].verdict === 'RUNTIME', JSON.stringify({ v3: rP.perAc[3].verdict }));

    // 🔴 mutación: el mismo título escrito en el spec limpio y en el que simula no se sabe de cuál es: no acredita
    const q = makeWorkspace();
    const feQ = frente(q, { 'tests/story-9-9.spec.ts': SPEC_REAL.replace("'mira @ac-3'", "'flujo @ac-3'"), 'tests/story-9-9-diseno.spec.ts': SPEC_SIMULADO });
    writeGate(q.dodDir, '9.9', recentCompact(), 'PASS', 'story-9-9', q.gatesLog, true, ['flujo @ac-1 @ac-3'], 0, feQ);
    const rQ = calc(q);
    check('T105e RuntimeMatrix_TituloEnLosDosSpecs_NoAcredita',
      rQ.perAc[3].verdict !== 'RUNTIME', JSON.stringify({ v3: rQ.perAc[3].verdict }));

    // 🔴 mutación: un título que no está escrito en ningún spec limpio (uno armado en el que simula) no acredita
    const u = makeWorkspace();
    const feU = frente(u, { 'tests/story-9-9.spec.ts': SPEC_REAL, 'tests/story-9-9-diseno.spec.ts': SPEC_SIMULADO });
    writeGate(u.dodDir, '9.9', recentCompact(), 'PASS', 'story-9-9', u.gatesLog, true, ['armado @ac-3'], 0, feU);
    const rU = calc(u);
    check('T105f RuntimeMatrix_TituloQueNoEstaEnNingunLimpio_NoAcredita',
      rU.perAc[3].verdict !== 'RUNTIME', JSON.stringify({ v3: rU.perAc[3].verdict }));

    // 🔴 mutación: una fila que nombra dos specs se juzgaba sólo por el primero; si el segundo simula, no cuenta
    const v = makeWorkspace();
    cambiarHistoria(v, '`story-9-9.spec.ts::flujo`', '`story-9-9.spec.ts::flujo` y `story-9-9-diseno.spec.ts`');
    const feV = frente(v, { 'tests/story-9-9.spec.ts': SPEC_REAL, 'tests/story-9-9-diseno.spec.ts': SPEC_SIMULADO });
    writeGate(v.dodDir, '9.9', recentCompact(), 'PASS', 'story-9-9', v.gatesLog, true, null, 0, feV);
    const rV = calc(v);
    check('T105g RuntimeMatrix_FilaConDosSpecs_ElSegundoSimula_NoCuenta',
      rV.perAc[3].verdict === 'NOT-RUN' && simDe(rV, 3).length === 1, JSON.stringify({ v3: rV.perAc[3].verdict, s: rV.simulados }));

    // 🔴 mutación: una fila que nombra un spec que el portón no leyó se juzga por el portón entero
    const w = makeWorkspace();
    cambiarHistoria(w, '`story-9-9.spec.ts::flujo`', '`story-9-9.spec.ts::flujo` (reemplaza a `viejo.spec.ts`)');
    const feW = frente(w, { 'tests/story-9-9.spec.ts': SPEC_REAL, 'tests/story-9-9-diseno.spec.ts': SPEC_SIMULADO });
    writeGate(w.dodDir, '9.9', recentCompact(), 'PASS', 'story-9-9', w.gatesLog, true, null, 0, feW);
    const rW = calc(w);
    check('T105h RuntimeMatrix_FilaQueNombraUnSpecQueNoCorrio_PorElPortonEntero',
      rW.perAc[3].verdict === 'NOT-RUN', JSON.stringify({ v3: rW.perAc[3].verdict, s: rW.simulados }));
  }

  // T2 — el mismo criterio declarado espera la firma de la persona, y con la firma queda perdonado.
  withWaiverLog(() => {
    const f = makeWorkspace({ ack: ['runtime_not_verifiable:', '  - ac: 1', '    reason: "sólo se probó con el servidor simulado"', '    covered_by: E1'] });
    const fe = frente(f, { 'tests/story-9-9.spec.ts': SPEC_SIMULADO });
    writeGate(f.dodDir, '9.9', recentCompact(), 'PASS', 'story-9-9.spec.ts', f.gatesLog, true, null, 0, fe);
    const r1 = calc(f);
    check('T2 RuntimeMatrix_SimuladoDeclarado_EsperaFirma @story-8.220 @ac-2',
      r1.perAc[1].verdict === 'NOT-VERIFIABLE' && simDe(r1, 1).length === 1 && /AC#1: `[^`]*story-9-9\.spec\.ts:3`/.test(rm.renderMd(r1)),
      JSON.stringify({ v: r1.perAc[1].verdict, s: r1.simulados }));
    waiverLib.appendWaiver({ story: '9.9', acs: [1], matrixHash: r1.hash, approvedBy: 'DevA', nowIso: new Date().toISOString(),
      declHashByAc: { 1: waiverLib.declHashFor('sólo se probó con el servidor simulado', 'E1') } });
    const r2 = calc(f);
    check('T2 con la firma queda WAIVED-USER @story-8.220 @ac-2', r2.perAc[1].verdict === 'WAIVED-USER', r2.perAc[1].verdict);
  });

  // T3 — las rutas excluidas no son simulación; en un spec con las dos, sólo se nombra la de negocio.
  {
    const f = makeWorkspace();
    const fe = frente(f, { 'tests/story-9-9.spec.ts': [
      "test('flujo @ac-1', async ({ page }) => {",
      "  await page.route('**/api/auth/refresh', (r) => r.fulfill({ json: {} })); // auth refresh only",
      "  await page.route('**/health', (r) => r.fulfill({ body: 'ok' }));",
      '});',
    ].join('\n') });
    writeGate(f.dodDir, '9.9', recentCompact(), 'PASS', 'story-9-9.spec.ts', f.gatesLog, true, null, 0, fe);
    const r = calc(f);
    check('T3 RuntimeMatrix_SoloRutasExcluidas_SigueEnVivo @story-8.220 @ac-3',
      r.perAc[1].verdict === 'RUNTIME' && !(r.simulados || []).length, JSON.stringify({ v: r.perAc[1].verdict, s: r.simulados }));

    const g = makeWorkspace();
    const lineas = ['// línea 1', '// línea 2', '// línea 3', "test('flujo @ac-1', async ({ page }) => {",
      "  await page.route('**/api/auth/refresh', (r) => r.fulfill({ json: {} }));", '  // línea 6', '  // línea 7', '  // línea 8',
      "  await page.route('**/api/pedidos', (r) => r.fulfill({ json: [] }));", '});'];
    const feG = frente(g, { 'tests/story-9-9.spec.ts': lineas.join('\n') });
    writeGate(g.dodDir, '9.9', recentCompact(), 'PASS', 'story-9-9.spec.ts', g.gatesLog, true, null, 0, feG);
    const s = simDe(calc(g), 1);
    check('T3 sólo la línea de negocio (9), no la excluida (5) @story-8.220 @ac-3',
      s.length === 1 && s[0].linea === 9, JSON.stringify(s));
  }

  // T4 — un humo cuyo guion simula el servidor no cuenta en vivo, ni por la acción ni por la imagen.
  {
    const f = makeWorkspace();
    fs.writeFileSync(path.join(f.repo, 'probe.mjs'), "import { setupServer } from 'msw/node';\nsetupServer().listen();\n");
    writeMirroredSmoke(f.dodDir, f.gatesLog, '9.9', [1], 'node probe.mjs');
    const r = calc(f);
    const s = simDe(r, 1);
    check('T4 RuntimeMatrix_HumoConGuionQueSimula_NoCuentaEnVivo @story-8.220 @ac-4',
      r.perAc[1].verdict !== 'RUNTIME' && s.length === 1 && /probe\.mjs$/.test(s[0].archivo) && s[0].linea === 1 &&
      /AC#1: `probe\.mjs:1`/.test(rm.renderMd(r)) &&
      !r.warnings.some((w) => /NO ejercita la app/.test(w)), JSON.stringify({ v: r.perAc[1].verdict, s, w: r.warnings }));

    const g = makeWorkspace();
    const abs = path.join(g.repo, 'tools', 'probe.mjs');
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, "// sonda\nawait page.routeFromHAR('pedidos.har');\n");
    writeMirroredSmoke(g.dodDir, g.gatesLog, '9.9', [1], `node ${abs}`);
    const rG = calc(g);
    check('T4 ruta absoluta y routeFromHAR @story-8.220 @ac-4',
      rG.perAc[1].verdict !== 'RUNTIME' && simDe(rG, 1).some((x) => x.linea === 2), JSON.stringify({ v: rG.perAc[1].verdict, s: rG.simulados }));

    // Un curl no es un guion: la URL y la salida de -o no se leen, aunque terminen en .js.
    const c = makeWorkspace();
    fs.writeFileSync(path.join(c.repo, 'salida.js'), "import 'msw';\n");
    writeMirroredSmoke(c.dodDir, c.gatesLog, '9.9', [1], 'curl -s -o salida.js http://app/static/app.js');
    const rC = calc(c);
    check('T4 un curl con -o y una URL en .js no es simulación @story-8.220 @ac-4',
      rC.perAc[1].verdict === 'RUNTIME' && !(rC.simulados || []).length, JSON.stringify({ v: rC.perAc[1].verdict, s: rC.simulados }));

    // Criterio de pantalla y de acción: el humo simulado con --mutates y --capture no aporta ni la acción ni la imagen.
    const p = makeWorkspace();
    cambiarHistoria(p, '3. **Given** otra cosa, **Then** otro resultado.', '3. El usuario puede guardar el pedido. @pantalla');
    fs.writeFileSync(path.join(p.repo, 'probe.mjs'), "import nock from 'nock';\n");
    const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('captura')]);
    fs.writeFileSync(path.join(p.dodDir, 'guardar.png'), PNG);
    const shaPng = crypto717.createHash('sha256').update(PNG).digest('hex');
    const ts = new Date(Date.now() - 60 * 1000).toISOString().replace(/\.\d+Z$/, 'Z');
    fs.appendFileSync(path.join(p.dodDir, '9.9-smoke-ledger.jsonl'), JSON.stringify({ ts, story: '9.9', acs: [3], cmd: 'node probe.mjs', exit: 0,
      via: 'smoke-run.sh', mutates: true, capture: 'guardar.png', capture_sha: shaPng }) + '\n');
    fs.appendFileSync(p.gatesLog, JSON.stringify({ type: 'smoke-run', ts, story: '9.9', acs: [3], exit: 0, mutates: true, capture_sha: shaPng }) + '\n');
    writeMirroredSmoke(p.dodDir, p.gatesLog, '9.9', [3], 'curl -s http://app/pedidos');
    const rP = calc(p);
    check('T4 el humo simulado no aporta la acción ni la imagen @story-8.220 @ac-4',
      rP.perAc[3].mutacion === null && !(rP.perAc[3].visual || []).includes('guardar.png') && rP.perAc[3].verdict !== 'RUNTIME',
      JSON.stringify(rP.perAc[3]));
  }

  // T5 — el guion del humo ya no está: cuenta como hoy, con aviso. Lo mismo un humo que corre un guion sin nombrar
  // ninguno que se pueda leer (`npm run smoke`), y un ayudante importado que no se puede leer.
  {
    const f = makeWorkspace();
    writeMirroredSmoke(f.dodDir, f.gatesLog, '9.9', [1], 'node probe.mjs');
    const r = calc(f);
    check('T5 RuntimeMatrix_HumoConGuionIlegible_ComoHoyConAviso @story-8.220 @ac-5',
      r.perAc[1].verdict === 'RUNTIME' && r.warnings.some((w) => /no pude leer probe\.mjs/.test(w)), JSON.stringify({ v: r.perAc[1].verdict, w: r.warnings }));

    const g = makeWorkspace();
    const sinGuion = ['npm run smoke', 'cd web && npm run smoke', './smoke.sh', 'make smoke'];
    for (const cmd of sinGuion) writeMirroredSmoke(g.dodDir, g.gatesLog, '9.9', [1], cmd);
    writeMirroredSmoke(g.dodDir, g.gatesLog, '9.9', [3], 'curl -s http://app/x');
    writeMirroredSmoke(g.dodDir, g.gatesLog, '9.9', [3], 'wget -qO- http://app/x | grep ok');
    const rG = calc(g);
    const avisosSinGuion = rG.warnings.filter((w) => /no sé si simuló/.test(w));
    check('T5 un humo que corre un guion sin nombrarlo avisa; un curl o un wget no @story-8.220 @ac-5',
      rG.perAc[1].verdict === 'RUNTIME' && avisosSinGuion.length === sinGuion.length &&
      sinGuion.every((c) => avisosSinGuion.some((w) => w.includes(c))), JSON.stringify(rG.warnings));

    const h = makeWorkspace();
    fs.writeFileSync(path.join(h.repo, 'probe.mjs'), "import { arma } from './falta.mjs';\nawait fetch('http://app/x');\n");
    writeMirroredSmoke(h.dodDir, h.gatesLog, '9.9', [1], 'node probe.mjs');
    const rH = calc(h);
    check('T5 un ayudante importado que no está se avisa @story-8.220 @ac-5',
      rH.perAc[1].verdict === 'RUNTIME' && rH.warnings.some((w) => /falta\.mjs/.test(w) && /no sé si simuló/.test(w)), JSON.stringify(rH.warnings));
  }

  // T-904 — un humo cuyo guion sólo lanza las pruebas automáticas cuenta como prueba de código, no como corrida en vivo.
  // 🔴 Falla con: `node .advisors/dod-runtime/9.15-vivo.js`, que sólo lanza `node --test`, da los criterios por corridos
  // en vivo, porque el comando no dice `--test` y el guion no se mira.
  {
    const guion = (f, rel, lineas) => {
      fs.mkdirSync(path.dirname(path.join(f.repo, rel)), { recursive: true });
      fs.writeFileSync(path.join(f.repo, rel), lineas.join('\n') + '\n');
    };
    const LANZA_NODE_TEST = [
      '// @ac-1 @ac-2 @ac-3',
      "const { spawnSync } = require('child_process');",
      "const r = spawnSync(process.execPath, ['--test', 'tests/a.test.js'], { stdio: 'inherit' });",
      'process.exit(r.status);',
    ];
    const f = makeWorkspace();
    guion(f, '.advisors/dod-runtime/9.15-vivo.js', LANZA_NODE_TEST);
    writeMirroredSmoke(f.dodDir, f.gatesLog, '9.9', [1], 'node .advisors/dod-runtime/9.15-vivo.js');
    const r = calc(f);
    check('T-904 RuntimeMatrix_HumoConGuionQueSoloLanzaPruebas_CuentaComoCodigo',
      r.perAc[1].verdict !== 'RUNTIME' && r.warnings.some((w) => /NO ejercita la app \(unit-test\)/.test(w) && /9\.15-vivo\.js/.test(w)),
      JSON.stringify({ v: r.perAc[1].verdict, w: r.warnings }));

    // vitest y jest lanzados como texto o con sus argumentos aparte, en un .mjs con import
    const v = makeWorkspace();
    guion(v, 'vivo.mjs', [
      "import { execSync, spawnSync } from 'node:child_process';",
      "execSync('npx vitest run src/pedidos', { stdio: 'inherit' });",
      "spawnSync('npx', ['jest', '--ci'], { stdio: 'inherit' });",
    ]);
    writeMirroredSmoke(v.dodDir, v.gatesLog, '9.9', [1], 'node vivo.mjs');
    const rV = calc(v);
    check('T-904 un guion que sólo lanza vitest y jest tampoco cuenta en vivo',
      rV.perAc[1].verdict !== 'RUNTIME' && rV.warnings.some((w) => /NO ejercita la app \(unit-test\)/.test(w)),
      JSON.stringify({ v: rV.perAc[1].verdict, w: rV.warnings }));

    // Una redirección de la salida no cambia lo que corre el comando.
    for (const cmd of ['node lanza.js 2>&1', 'node lanza.js > salida.txt', 'node lanza.js >/dev/null']) {
      const d = makeWorkspace();
      guion(d, 'lanza.js', LANZA_NODE_TEST);
      writeMirroredSmoke(d.dodDir, d.gatesLog, '9.9', [1], cmd);
      const rD = calc(d);
      check(`T-904 con una redirección sigue siendo prueba de código: ${cmd}`,
        rD.perAc[1].verdict !== 'RUNTIME' && rD.warnings.some((w) => /NO ejercita la app \(unit-test\)/.test(w)),
        JSON.stringify({ v: rD.perAc[1].verdict, w: rD.warnings }));
    }

    // Lo que sigue contando en vivo: el guion que además habla con la app, el que lanza otra cosa, el que importa un
    // ayudante, la sonda sin comandos del arnés (fetch) y el comando que además corre un curl.
    const enVivo = [
      ['lanza las pruebas y además llama a la app', 'vivo.js', [...LANZA_NODE_TEST, "fetch('http://app/pedidos').then((x) => x.json());"], 'node vivo.js'],
      ['lanza las pruebas y además levanta el servidor', 'vivo.js', [...LANZA_NODE_TEST, "spawnSync(process.execPath, ['server.js']);"], 'node vivo.js'],
      ['lanza las pruebas y usa un ayudante', 'vivo.js', ["const sonda = require('./sonda');", ...LANZA_NODE_TEST], 'node vivo.js'],
      ['sólo una sonda con fetch', 'sonda.mjs', ["const r = await fetch('http://app/pedidos');", 'if (!r.ok) process.exit(1);'], 'node sonda.mjs'],
      ['el guion de pruebas y después un curl', 'vivo.js', LANZA_NODE_TEST, 'node vivo.js && curl -sf http://app/pedidos'],
      // El corte por tramos no ve otro renglón, un `&` suelto ni una sustitución: el comando entero cuenta en vivo.
      ['un curl y en otro renglón el guion', 'run-tests.js', LANZA_NODE_TEST, 'curl -fsS http://localhost:3000/health\nnode run-tests.js'],
      ['un curl y el guion separados por un & suelto', 'run-tests.js', LANZA_NODE_TEST, 'curl -fsS http://localhost:3000/health & node run-tests.js'],
      ['el guion con un curl sustituido en sus argumentos', 'run-tests.js', LANZA_NODE_TEST, 'node run-tests.js $(curl -f http://x)'],
      // La llamada tiene que ser sólo el corredor de pruebas, no un comando que además lo nombra.
      ['un execSync que corre un curl y después npm test', 'run-tests.js',
        ["const { execSync } = require('child_process');", "execSync('curl -fsS http://localhost:3000/health && npm test', { stdio: 'inherit' });"],
        'node run-tests.js'],
      ['execSync con otro nombre que corre un curl', 'run-tests.js',
        ["const { execSync: sh } = require('child_process');", "sh('curl -fsS http://localhost:3000/health');", "sh('npm test');", ...LANZA_NODE_TEST.slice(1)],
        'node run-tests.js'],
      // Un comando armado en la llamada (con `+`, `.concat` o una plantilla) no se puede ver entero.
      ['un execSync con el comando armado con +', 'run-tests.js',
        ["const { execSync } = require('child_process');", "execSync('npm test' + ' && curl -f http://localhost:3000/health');"], 'node run-tests.js'],
      ['un spawnSync con la lista armada con concat', 'run-tests.js',
        ["const { spawnSync } = require('child_process');", "spawnSync('node', ['--test'].concat(['-e', 'require(\"net\").connect(3000)']));"], 'node run-tests.js'],
      ['un execSync con una plantilla', 'run-tests.js',
        ["const { execSync } = require('child_process');", 'const extra = process.argv[2];', 'execSync(`npm test ${extra}`);'], 'node run-tests.js'],
      // Una opción del ejecutor antes del guion, o NODE_OPTIONS, le hace correr otro código.
      ['node -e antes del guion', 'lanza.js', LANZA_NODE_TEST, 'node -e "require(\'net\').connect(3000)" lanza.js'],
      ['node -r antes del guion', 'lanza.js', LANZA_NODE_TEST, 'node -r ./hit lanza.js'],
      ['NODE_OPTIONS en el comando', 'lanza.js', LANZA_NODE_TEST, 'NODE_OPTIONS=--require=./hit node lanza.js'],
      ['NODE_OPTIONS en el env de la llamada', 'lanza.js',
        ["const { spawnSync } = require('child_process');",
          "spawnSync(process.execPath, ['--test', 'tests/a.test.js'], { env: { ...process.env, NODE_OPTIONS: '--require=./hit' } });"], 'node lanza.js'],
      // Opciones del corredor que cargan código que no es una prueba.
      ['jest con --globalSetup', 'lanza.js',
        ["const { execSync } = require('child_process');", "execSync('npx jest --globalSetup ./hit.js');"], 'node lanza.js'],
      ['jest con --setupFiles en la lista', 'lanza.js',
        ["const { spawnSync } = require('child_process');", "spawnSync('npx', ['jest', '--setupFiles', './hit.js']);"], 'node lanza.js'],
      ['jest con --config', 'lanza.js',
        ["const { execSync } = require('child_process');", "execSync('npx jest --config jest.hit.config.js');"], 'node lanza.js'],
      // La red nombrada de otra forma que `fetch(` (un alias, fetch.call, el módulo http por getBuiltinModule).
      ['un alias de fetch', 'lanza.js', ['const f = fetch;', "f('http://localhost:3000/health');", ...LANZA_NODE_TEST], 'node lanza.js'],
      ['fetch.call', 'lanza.js', ["fetch.call(null, 'http://localhost:3000/health');", ...LANZA_NODE_TEST], 'node lanza.js'],
      ['http por getBuiltinModule', 'lanza.js', ["process.getBuiltinModule('http').get('http://localhost:3000/health');", ...LANZA_NODE_TEST], 'node lanza.js'],
    ];
    for (const [nombre, rel, lineas, cmd] of enVivo) {
      const g = makeWorkspace();
      guion(g, rel, lineas);
      writeMirroredSmoke(g.dodDir, g.gatesLog, '9.9', [1], cmd);
      const rG = calc(g);
      check(`T-904 sigue en vivo: ${nombre}`,
        rG.perAc[1].verdict === 'RUNTIME' && !rG.warnings.some((w) => /NO ejercita la app/.test(w)),
        JSON.stringify({ v: rG.perAc[1].verdict, w: rG.warnings }));
    }
  }

  // T6 — una historia que arrancó antes de la regla: el simulado sigue contando y se avisa (portón y humo).
  {
    const antes = new Date(Date.parse(rm.SIMULATED_SERVER_FROM) - 24 * 60 * 60 * 1000).toISOString();
    const f = makeWorkspace();
    const fe = frente(f, { 'tests/story-9-9.spec.ts': SPEC_SIMULADO });
    writeGate(f.dodDir, '9.9', recentCompact(), 'PASS', 'story-9-9.spec.ts', f.gatesLog, true, null, 0, fe);
    const r = calc(f, { startedAt: antes });
    const g = makeWorkspace();
    fs.writeFileSync(path.join(g.repo, 'probe.mjs'), "import { setupServer } from 'msw/node';\n");
    writeMirroredSmoke(g.dodDir, g.gatesLog, '9.9', [1], 'node probe.mjs');
    const rG = calc(g, { startedAt: antes });
    check('T6 RuntimeMatrix_SimuladoEnHistoriaVieja_SoloAvisa @story-8.220 @ac-6',
      r.perAc[1].verdict === 'RUNTIME' && r.warnings.some((w) => /story-9-9\.spec\.ts/.test(w) && /simulad/.test(w)) &&
      rG.perAc[1].verdict === 'RUNTIME' && rG.warnings.some((w) => /probe\.mjs/.test(w) && /simulad/.test(w)),
      JSON.stringify({ a: r.perAc[1].verdict, b: rG.perAc[1].verdict, w: r.warnings.concat(rG.warnings) }));
  }

  // T7 — la lista del agente del control de realismo y la de la lib son la misma.
  {
    const agente = fs.readFileSync(path.join(REPO_ROOT, 'agents', 'tycon-e2e-realness-checker.md'), 'utf8');
    const linea = agente.split('\n').find((l) => l.includes('lib/simulated-server.js')) || '';
    const tramo = (nombre) => ((linea.match(new RegExp(`${nombre} ([^;]+)`)) || [])[1] || '').match(/`[^`]+`/g) || [];
    const limpio = (xs) => xs.map((x) => x.slice(1, -1)).sort();
    const iguales = (a, b) => JSON.stringify(a) === JSON.stringify([...b].sort());
    const seg = limpio(tramo('segmentos'));
    const pre = limpio(tramo('prefijos'));
    const ext = limpio(tramo('extensiones'));
    check('T7 SimulatedServer_ListaDeNegocio_IgualAlControlDeRealismo @story-8.220 @ac-3',
      seg.length === 14 && pre.length === 3 && ext.length > 0 &&
      iguales(seg, sim.SEGMENTOS) && iguales(pre, sim.PREFIJOS) && iguales(ext, sim.EXTENSIONES) &&
      linea.includes('`/(api|graphql|rpc)/`') && String(sim.INCLUSION) === '/(api|graphql|rpc)/',
      JSON.stringify({ seg, pre, ext, lib: [sim.SEGMENTOS, sim.PREFIJOS, sim.EXTENSIONES] }));
  }

  // T8 — el portón no lleva a un spec legible: cuenta como hoy, con aviso; un frontend_dir relativo se resuelve.
  {
    const a = makeWorkspace();
    cambiarHistoria(a, '`story-9-9.spec.ts::flujo`', '`no-existe::flujo`');
    const feA = frente(a, { 'tests/otro.spec.ts': SPEC_SIMULADO });
    writeGate(a.dodDir, '9.9', recentCompact(), 'PASS', 'no-existe', a.gatesLog, true, null, 0, feA);
    const rA = calc(a);
    const b = makeWorkspace();
    frente(b, { 'tests/story-9-9.spec.ts': SPEC_SIMULADO });
    writeGate(b.dodDir, '9.9', recentCompact(), 'PASS', 'story-9-9.spec.ts', b.gatesLog);
    const rB = calc(b);
    const c = makeWorkspace();
    frente(c, { 'tests/story-9-9.spec.ts': SPEC_SIMULADO });
    writeGate(c.dodDir, '9.9', recentCompact(), 'PASS', 'story-9-9.spec.ts', c.gatesLog, true, null, 0, 'web');
    const rC = calc(c);
    // Un portón sin filtro corrió todos los specs: se miran todos. Las carpetas de compilación no se recorren.
    // Se ve en la acción: el título `@mutates` de un portón sin filtro con un spec simulado no acredita nada.
    const sinFiltro = (specs) => {
      const w = makeWorkspace();
      cambiarHistoria(w, '3. **Given** otra cosa, **Then** otro resultado.', '3. El usuario puede guardar el pedido.');
      const feW = frente(w, specs);
      writeGate(w.dodDir, '9.9', recentCompact(), 'PASS', '', w.gatesLog, true, ['@mutates guarda @ac-3'], 0, feW);
      writeMirroredSmoke(w.dodDir, w.gatesLog, '9.9', [3], 'curl -s http://app/pedidos');
      return calc(w).perAc[3];
    };
    const conSimulado = sinFiltro({ 'tests/real.spec.ts': SPEC_REAL, 'tests/sim.spec.ts': SPEC_SIMULADO });
    const soloEnDist = sinFiltro({ 'tests/real.spec.ts': SPEC_REAL, 'dist/copia.spec.ts': SPEC_SIMULADO });
    check('T8 un portón sin filtro mira todos los specs, sin carpetas de compilación @story-8.220 @ac-1',
      conSimulado.mutacion === null && /@mutates/.test(soloEnDist.mutacion || ''),
      JSON.stringify({ conSimulado: conSimulado.mutacion, soloEnDist: soloEnDist.mutacion }));
    // Un filtro que sale de la carpeta del frontend no se lee.
    const e = makeWorkspace();
    cambiarHistoria(e, '`story-9-9.spec.ts::flujo`', '`../afuera.spec.ts::flujo`');
    const feE = frente(e, { 'tests/real.spec.ts': SPEC_REAL });
    fs.writeFileSync(path.join(e.repo, 'afuera.spec.ts'), SPEC_SIMULADO);
    writeGate(e.dodDir, '9.9', recentCompact(), 'PASS', '../afuera.spec.ts', e.gatesLog, true, null, 0, feE);
    const rE = calc(e);
    check('T8 un filtro que sale del frontend_dir no se lee @story-8.220 @ac-5',
      rE.perAc[1].verdict === 'RUNTIME' && !(rE.simulados || []).length && rE.warnings.some((w) => /afuera\.spec\.ts/.test(w) && /no sé si simuló/.test(w)),
      JSON.stringify({ v: rE.perAc[1].verdict, s: rE.simulados, w: rE.warnings }));
    // Una carpeta que no se puede leer, con otro spec que sí: se avisa que faltó mirar.
    if (process.getuid && process.getuid() !== 0) {
      const u = makeWorkspace();
      const feU = frente(u, { 'tests/story-9-9.spec.ts': SPEC_REAL, 'cerrada/story-9-9.spec.ts': SPEC_SIMULADO });
      fs.chmodSync(path.join(feU, 'cerrada'), 0o000);
      writeGate(u.dodDir, '9.9', recentCompact(), 'PASS', 'story-9-9', u.gatesLog, true, null, 0, feU);
      const rU = calc(u);
      fs.chmodSync(path.join(feU, 'cerrada'), 0o755);
      check('T8 una carpeta ilegible bajo el frontend_dir se avisa @story-8.220 @ac-5',
        rU.warnings.some((w) => /no pude leer/.test(w) && /cerrada/.test(w)), JSON.stringify(rU.warnings));
    }
    check('T8 RuntimeMatrix_PortonSinSpecLegible_ComoHoyConAviso @story-8.220 @ac-5',
      rA.perAc[1].verdict === 'RUNTIME' && rA.warnings.some((w) => /no pude leer no-existe/.test(w)) &&
      rB.perAc[1].verdict === 'RUNTIME' && rB.warnings.some((w) => /no pude leer/.test(w) && /frontend_dir/.test(w)) &&
      rC.perAc[1].verdict === 'NOT-RUN',
      JSON.stringify({ a: rA.perAc[1].verdict, b: rB.perAc[1].verdict, c: rC.perAc[1].verdict, wa: rA.warnings, wb: rB.warnings }));
  }

  // T9 — un portón con un spec simulado no acredita la acción ni aporta su captura; con un filtro real y otro simulado,
  // el portón entero es simulado.
  {
    const f = makeWorkspace();
    cambiarHistoria(f, '3. **Given** otra cosa, **Then** otro resultado.', '3. El usuario puede guardar el pedido. @pantalla');
    cambiarHistoria(f, '| E1 | `story-9-9.spec.ts::flujo` | 1,3 | e2e | x | y |',
      '| E1 | `real.spec.ts::mira` | 3 | e2e | x | y |\n| E2 | `sim.spec.ts::guarda` | 3 | e2e | x | y |');
    const fe = frente(f, { 'tests/real.spec.ts': SPEC_REAL, 'tests/sim.spec.ts': SPEC_SIMULADO });
    writeGate(f.dodDir, '9.9', recentCompact(20), 'PASS', 'real.spec.ts', f.gatesLog, true, ['mira @ac-3'], 0, fe);
    const tsSim = recentCompact(10);
    writeGate(f.dodDir, '9.9', tsSim, 'PASS', 'sim.spec.ts', f.gatesLog, true, ['@mutates guarda @ac-3'], 0, fe);
    const dir = path.join(f.dodDir, `9.9-captures-${tsSim}`);
    fs.mkdirSync(dir, { recursive: true });
    const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('guardado')]);
    fs.writeFileSync(path.join(dir, '01-guarda.png'), PNG);
    const crudo = JSON.stringify([{ file: '01-guarda.png', title: '@mutates guarda @ac-3', acs: [3], sha256: crypto717.createHash('sha256').update(PNG).digest('hex') }]);
    fs.writeFileSync(path.join(dir, 'captures.json'), crudo);
    fs.appendFileSync(f.gatesLog, JSON.stringify({ type: 'e2e-captures', ts: new Date().toISOString(), folder: path.basename(dir),
      sha256: crypto717.createHash('sha256').update(crudo).digest('hex') }) + '\n');
    const r = calc(f);
    check('T9 RuntimeMatrix_PortonSimulado_NoAcreditaAccionNiImagen @story-8.220 @ac-1',
      r.perAc[3].mutacion === null && !(r.perAc[3].visual || []).some((v) => /01-guarda\.png/.test(v)) && r.perAc[3].verdict !== 'RUNTIME',
      JSON.stringify(r.perAc[3]));

    const m = makeWorkspace();
    cambiarHistoria(m, '| E1 | `story-9-9.spec.ts::flujo` | 1,3 | e2e | x | y |', '| E1 | `real.spec.ts::mira` | 1 | e2e | x | y |');
    const feM = frente(m, { 'tests/real.spec.ts': SPEC_REAL, 'tests/sim.spec.ts': SPEC_SIMULADO });
    writeGate(m.dodDir, '9.9', recentCompact(), 'PASS', 'real.spec.ts sim.spec.ts', m.gatesLog, true, null, 0, feM);
    const rM = calc(m);
    // un portón con un filtro real y otro simulado: la fila se juzga por su spec, así que un spec vecino que fabrica un
    // 409 no le quita la evidencia a la que no simula nada
    check('T9 un portón con un filtro real y otro simulado: la fila del real cuenta en vivo @story-8.220 @ac-1',
      rM.perAc[1].verdict === 'RUNTIME' && !simDe(rM, 1).length, JSON.stringify({ v: rM.perAc[1].verdict, s: rM.simulados }));
    const n = makeWorkspace();
    cambiarHistoria(n, '| E1 | `story-9-9.spec.ts::flujo` | 1,3 | e2e | x | y |', '| E1 | `sim.spec.ts::flujo` | 1 | e2e | x | y |');
    const feN = frente(n, { 'tests/real.spec.ts': SPEC_REAL, 'tests/sim.spec.ts': SPEC_SIMULADO });
    writeGate(n.dodDir, '9.9', recentCompact(), 'PASS', 'real.spec.ts sim.spec.ts', n.gatesLog, true, null, 0, feN);
    const rN = calc(n);
    check('T9 …y la fila del simulado no @story-8.220 @ac-1',
      rN.perAc[1].verdict === 'NOT-RUN' && simDe(rN, 1).length > 0, JSON.stringify({ v: rN.perAc[1].verdict, s: rN.simulados }));
  }

  // T10 — cada vía de simulación, una por caso.
  {
    const via = (texto) => sim.simulaServidor(texto);
    const casos = [
      ['route.fulfill', "await page.route('**/api/x', (r) => r.fulfill({}));", 1],
      ['context.route', "await context.route('**/api/x', (r) => r.fulfill({}));", 1],
      ['routeFromHAR', "await page.routeFromHAR('x.har');", 1],
      ['continue con cambios', "await page.route('**/api/x', (r) => r.continue({ headers: {} }));", 1],
      ['continue sin cambios', "await page.route('**/api/x', (r) => r.continue());", 0],
      ['abort', "await page.route('**/api/x', (r) => r.abort());", 1],
      ['import msw', "import { http } from 'msw';", 1],
      ['require nock', "const nock = require('nock');", 1],
      ['patrón no literal', "await page.route(URL_PEDIDOS, (r) => r.fulfill({}));", 1],
      ['en un comentario', "// await page.route('**/api/x', (r) => r.fulfill({}));", 0],
      ['en un bloque de comentario', "/* import 'msw'; */", 0],
      ['en una cadena', "const s = \"page.route('**/api/x', r => r.fulfill())\";", 0],
      ['page.context().route', "await page.context().route('**/api/x', (r) => r.fulfill({}));", 1],
      ['receptor con otro nombre', "await ctx.route('**/api/x', (r) => r.fulfill({}));", 1],
      ['encadenado opcional', "await page?.route('**/api/x', (r) => r.fulfill({}));", 1],
      ['import dinámico', "const m = await import('msw');", 1],
      ['export from', "export * from 'msw';", 1],
      ['manejador que delega', "await page.route('**/api/x', (r) => mockOk(r));", 1],
      ['espía con registro', "await page.route('**/api/x', (r) => { log(r.request()); r.continue(); });", 0],
      ['predicado con flecha y manejador con nombre', "await page.route((u) => u.pathname.startsWith('/api'), stub);", 1],
      ['regex con paréntesis y comilla antes', "const re = /\\(\"'/;\nawait page.route('**/api/x', (r) => r.fulfill({}));", 1],
      ['regex con comilla invertida antes', "const re = /`/;\nawait page.route('**/api/x', (r) => r.fulfill({}));\nconst t = `x`;", 1],
      ['regex con paréntesis de cierre', "await page.route(/\\/api\\/x\\)/, (r) => r.fulfill({}));", 1],
      // T-1859: la página que contiene a la app (el marco de afuera), servida con route + fulfill, no es un endpoint
      ['constante con la página contenedora', "const PORTAL = 'http://localhost:4000/portal.html';\nawait page.route(PORTAL, (r) => r.fulfill({ body: html }));", 0],
      ['constante con un endpoint de negocio', "const URL = '**/api/pedidos';\nawait page.route(URL, (r) => r.fulfill({}));", 1],
      ['constante definida dos veces', "let URL = '/portal.html';\nif (x) { let URL = '/api/x'; }\nawait page.route(URL, (r) => r.fulfill({}));", 1],
      ['constante armada', "const URL = BASE + '/api/x';\nawait page.route(URL, (r) => r.fulfill({}));", 1],
      ['variable que sirve una página HTML', "await page.route(urlDelMarco, (r) => r.fulfill({ status: 200, contentType: 'text/html', body: html }));", 0],
      ['variable que sirve un archivo .html', "await page.route(urlDelMarco, (route) => route.fulfill({ path: 'tests/e2e/marco.html' }));", 0],
      ['variable con encabezado text/html', "await page.route(u, (r) => r.fulfill({ headers: { 'content-type': 'text/html' }, body: marcoHtml }));", 0],
      ['cuerpo abreviado, que puede ser datos', "await page.route(u, (r) => r.fulfill({ headers: { 'content-type': 'text/html' }, body }));", 1],
      ['variable que sirve JSON', "await page.route(u, (r) => r.fulfill({ contentType: 'application/json', body: '{}' }));", 1],
      ['variable con una respuesta HTML y otra JSON', "await page.route(u, (r) => r.request().isNavigationRequest() ? r.fulfill({ contentType: 'text/html', body }) : r.fulfill({ json: {} }));", 1],
      ['literal de negocio que sirve HTML', "await page.route('**/api/x', (r) => r.fulfill({ contentType: 'text/html', body }));", 1],
      ['constante reasignada', "let P = '/assets/x.png'; P = '**/api/orders'; page.route(P, (r) => r.fulfill({ json: {} }));", 1],
      ['constante tapada por un parámetro', "const url = '/static/logo.png';\nasync function mock(page, url) { page.route(url, (r) => r.fulfill({ json: [] })); }", 1],
      ['constante que sigue en el renglón de abajo', "const P = '**/static'\n  + '/../api/orders';\npage.route(P, (r) => r.fulfill({ json: {} }));", 1],
      ['página HTML con un manejador que delega', "page.route(u, async (r) => { if (esApi(r)) return contestar(r); await r.fulfill({ contentType: 'text/html', body }); });", 1],
      ['plantilla de negocio que declara HTML', "page.route(`${BASE}/api/pedidos`, (r) => r.fulfill({ contentType: 'text/html', body: datos }));", 1],
      ['predicado de negocio que declara HTML', "page.route((url) => url.pathname.startsWith('/api/'), (r) => r.fulfill({ contentType: 'text/html', body: datos }));", 1],
      ['HTML sólo en un comentario', "page.route(u, (r) => r.fulfill({ json: datos /* contentType: 'text/html' */ }));", 1],
      ['HTML con datos adentro', "page.route(u, (r) => r.fulfill({ contentType: 'text/html', body: JSON.stringify(datos) }));", 1],
      ['campo que sirve la página', "page.route(cfg.portal, async (route) => { await route.fulfill({ contentType: 'text/html', body: marco }); });", 0],
      ['constante de negocio que declara HTML', 'const API = "**/api/orders"; page.route(API, (r) => r.fulfill({ contentType: "text/html", body: marco }));', 1],
      ['datos con tipo HTML', 'page.route(cfg.apiUrl, (r) => r.fulfill({ contentType: "text/html", body: "[{\\"id\\":1}]" }));', 1],
      ['cuerpo con nombre de datos', 'page.route(cfg.apiUrl, (r) => r.fulfill({ contentType: "text/html", body: DATOS }));', 1],
      ['error con tipo HTML', 'page.route(cfg.apiUrl, (r) => r.fulfill({ status: 500, contentType: "text/html" }));', 1],
      ['propagación que pisa el tipo', 'page.route(cfg.apiUrl, (r) => r.fulfill({ contentType: "text/html", ...RESP }));', 1],
      ['tipo HTML sólo dentro de un texto', "page.route(cfg.apiUrl, (r) => r.fulfill({ body: '[]', headers: { n: \"contentType: 'text/html'\" } }));", 1],
      ['constante tapada por un for', 'const U = "/static/app.css";\nfor (const U of ["**/api/orders"]) page.route(U, (r) => r.fulfill({ json: {} }));', 1],
      ['constante tapada por un método', 'const U = "/static/app.css";\nclass M { async mock(page, U) { page.route(U, (r) => r.fulfill({ json: {} })); } }', 1],
      ['constante tapada por un catch', 'const U = "/static/app.css";\ntry { x(); } catch (U) { page.route(U, (r) => r.fulfill({ json: {} })); }', 1],
      ['constante de otra función', 'function f() { const U = "/static/app.css"; }\npage.route(U, (r) => r.fulfill({ json: {} }));', 1],
      ['página leída del disco', 'page.route(u, async (r) => { const html = fs.readFileSync(p, "utf8"); await r.fulfill({ contentType: "text/html", body: html }); });', 0],
      ['texto concatenado con un nombre', 'page.route("**" + ENDPOINT, (r) => r.fulfill({ json: [] }));', 1],
      ['dos textos concatenados', 'page.route("http://localhost:3000" + "/api/orders", (r) => r.fulfill({ json: [] }));', 1],
      ['constante que sigue tras un renglón en blanco', "const P = '**/portal.html'\n\n  + '/api/users';\npage.route(P, (r) => r.fulfill({ json: {} }));", 1],
      ['constante que sigue tras un comentario', "const P = '**/portal.html'\n// sigue\n  .replace('portal', 'api/users');\npage.route(P, (r) => r.fulfill({ json: {} }));", 1],
      ['página con datos concatenados', "page.route(PORTAL, (r) => r.fulfill({ contentType: 'text/html', body: '<html>' + JSON.stringify(datos) + '</html>' }));", 1],
      ['página con datos interpolados', "page.route(PORTAL, (r) => r.fulfill({ contentType: 'text/html', body: `<script>window.D=${JSON.stringify(d)}</script>` }));", 1],
      ['nombre que contiene html pero es de datos', "page.route(PORTAL, (r) => r.fulfill({ contentType: 'text/html', body: usersHtml }));", 1],
      ['página escrita en la prueba', 'page.route(u, (r) => r.fulfill({ contentType: "text/html", body: "<html><body>hola</body></html>" }));', 0],
      ['literal con un tipo de TypeScript', "page.route('**/*.png' as any, (r) => r.fulfill({ path: 'x.png' }));", 0],
      ['literal de negocio con un tipo de TypeScript', "page.route('**/api/x' as string, (r) => r.fulfill({ json: {} }));", 1],
      ['página con un corte opcional', "page.route(u, async (r) => { await r.fulfill({ contentType: 'text/html', body: html }); r.abort?.(); });", 1],
      ['página con un fulfill opcional de datos', "page.route(u, async (r) => { await r.fulfill({ contentType: 'text/html', body: html }); r.fulfill?.({ json: {} }); });", 1],
      ['página con un fulfill entre corchetes', "page.route(u, async (r) => { await r.fulfill({ contentType: 'text/html', body: html }); r['fulfill']({ json: {} }); });", 1],
      ['página con un corte entre corchetes', "page.route(u, async (r) => { r['abort'](); await r.fulfill({ contentType: 'text/html', body: html }); });", 1],
    ];
    const fallas = casos.filter(([, t, n]) => via(t).length !== n).map(([nombre, t]) => `${nombre}: ${JSON.stringify(via(t))}`);
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sim-ayudante-'));
    fs.writeFileSync(path.join(d, 'ayudante.ts'), "export async function stub(page) {\n  await page.route('**/api/x', (r) => r.fulfill({}));\n}\n");
    fs.writeFileSync(path.join(d, 'a.spec.ts'), "import { stub } from './ayudante';\ntest('x', async ({ page }) => { await stub(page); });\n");
    const ay = sim.deArchivo(path.join(d, 'a.spec.ts'));
    const delAyudante = ay.leido && ay.hallazgos.some((h) => /ayudante\.ts$/.test(h.archivo) && h.linea === 2);
    check('T10 SimulatedServer_Vias_UnaPorCaso @story-8.220 @ac-1', !fallas.length && delAyudante, JSON.stringify({ fallas, ay }));
  }

  // T10b — un archivo grande, con comentarios largos y una división por renglón, se lee en segundos: mirar si una `/`
  // abre una regex no recorre todo lo leído (así tardaba 30 s en 300 KB, y el freno corta el cuadro del dueño a los 20).
  {
    const bloque = `/* ${'x'.repeat(400)} */\nconst a = b / c; // ${'y'.repeat(200)}\n`;
    const grande = bloque.repeat(Math.ceil(300000 / bloque.length));
    const t0 = Date.now();
    const hallados = sim.simulaServidor(grande);
    const ms = Date.now() - t0;
    check('T10b SimulatedServer_ArchivoGrande_SeLeeEnSegundos', ms < 3000 && hallados.length === 0, JSON.stringify({ ms, hallados: hallados.length }));
  }

  // T10c — el espía que le pasa la ruta a otra función, el patrón comodín, las llamadas con corchetes y la constante con
  // fin de renglón de Windows (T-1897).
  {
    const via = (texto) => sim.simulaServidor(texto);
    const PAGINA = "r.fulfill({ status: 200, contentType: 'text/html', body: '<html></html>' })";
    const casos = [
      ['espía que delega en una rama', "function responder(r) { return r.fulfill({ json: { a: 1 } }); }\nawait page.route('**/api/x', (r) => { if (r.request().method() === 'GET') return r.continue(); return responder(r); });", 1],
      ['espía que guarda la ruta', "let ultima;\nawait page.route('**/api/x', (r) => { ultima = r; r.continue(); });", 1],
      ['espía que pasa la ruta a un arreglo', "await page.route('**/api/x', (r) => { pendientes.push(r); r.continue(); });", 1],
      ['espía que sólo deja seguir con una referencia suelta', "await page.route('**/api/x', (r) => Promise.resolve().then(r.continue));", 1],
      ['espía que registra el pedido', "await page.route('**/api/x', async (route, request) => { vistos.push(request.url()); await route.continue(); });", 0],
      ['espía escrito como función', "await page.route('**/api/x', async function (route) { console.log(route.request().url()); await route.continue(); });", 0],
      ['espía con fulfill por corchetes en otra rama', "await page.route('**/api/x', (r) => { if (x) return r['fulfill']({ json: {} }); r.continue(); });", 1],
      ['comodín que contesta datos', "await page.route('**/*', (r) => r.fulfill({ json: { a: 1 } }));", 1],
      ['regex comodín que contesta datos', 'await page.route(/.*/, (r) => r.fulfill({ json: {} }));', 1],
      ['doble asterisco que contesta datos', "await page.route('**', (r) => r.fulfill({ body: '[]' }));", 1],
      ['todo un servidor', "await page.route('http://localhost:3000/**', (r) => r.fulfill({ json: [] }));", 1],
      ['regex de todo un servidor', 'await page.route(/^https?:\\/\\/localhost:3000\\/.*$/, (r) => r.fulfill({ json: [] }));', 1],
      ['comodín por una constante', "const TODO = '**/*';\nawait page.route(TODO, (r) => r.fulfill({ json: {} }));", 1],
      ['comodín que delega en una rama', "await page.route('**/*', (r) => { if (r.request().url().includes('/api/')) return contestar(r); return r.continue(); });", 1],
      ['comodín espía', "await page.route('**/*', (r) => r.continue());", 0],
      ['comodín que sirve la página y deja seguir lo demás', `await page.route('**/*', (r) => r.request().isNavigationRequest() ? ${PAGINA} : r.continue());`, 0],
      ['imágenes, que no son comodín', "await page.route('**/*.png', (r) => r.abort());", 0],
      ['estáticos, que no son comodín', "await page.route('**/static/**', (r) => r.fulfill({ body: '' }));", 0],
      ['route con corchetes', "await page['route']('**/api/x', (r) => r.fulfill({ json: {} }));", 1],
      ['página y abort por corchetes', `await page.route(urlDelMarco, (r) => { if (r.request().isNavigationRequest()) return ${PAGINA}; return r['abort'](); });`, 1],
      ['página y continue con cambios por corchetes', `await page.route(urlDelMarco, (r) => { if (r.request().isNavigationRequest()) return ${PAGINA}; return r['continue']({ headers: {} }); });`, 1],
      ['fulfill por corchetes con comillas dobles', 'page.route(urlDelMarco, (r) => r["fulfill"]({ json: {} }));', 1],
      ['constante de la página con renglones de Windows', "const PORTAL = 'http://localhost:4000/portal.html'\r\nawait page.route(PORTAL, (r) => r.fulfill({ body: html }));\r\n", 0],
      ['espía con el tipo de la ruta', "await page.route('**/api/x', async (route: Route) => { await route.continue(); });", 0],
      ['página con el tipo de la ruta', `await page.route(urlDelMarco, (r: Route) => ${PAGINA});`, 0],
      ['espía que pasa arguments', "await page.route('**/api/x', function (r) { if (x) return responder.apply(null, arguments); r.continue(); });", 1],
      ['comodín que contesta la página a todo', `await page.route('**/*', (r) => ${PAGINA});`, 1],
      ['regex comodín con clases', 'await page.route(/[\\s\\S]*/, (r) => r.fulfill({ json: {} }));', 1],
      ['regex comodín de cualquier segmento', 'await page.route(/\\/\\w+/, (r) => r.fulfill({ json: {} }));', 1],
      ['servidor seguido de asteriscos', "await page.route('http://localhost:3000**', (r) => r.fulfill({ json: {} }));", 1],
      ['subdominio comodín', "await page.route('https://*.example.com/**', (r) => r.fulfill({ json: {} }));", 1],
      ['cualquier puerto', "await page.route('http://localhost:*/**', (r) => r.fulfill({ json: {} }));", 1],
      ['regex de cualquier extensión, que no es comodín', 'await page.route(/\\.\\w+$/, (r) => r.abort());', 0],
      ['regex comodín con el servidor como clase', 'await page.route(/https?:\\/\\/[^/]+\\/.*/, (r) => r.fulfill({ json: {} }));', 1],
      ['regex con una clase y api', 'await page.route(/[^/]+\\/api\\/x/, (r) => r.fulfill({ json: {} }));', 1],
      ['regex de la raíz, que no es comodín', 'await page.route(/\\/$/, (r) => r.fulfill({ json: {} }));', 0],
      ['constante armada con renglones de Windows',"const P = '**/portal.html'\r\n  + '/api/users';\r\npage.route(P, (r) => r.fulfill({ json: {} }));\r\n", 1],
    ];
    const fallas = casos.filter(([, t, n]) => via(t).length !== n).map(([nombre, t]) => `${nombre}: ${JSON.stringify(via(t))}`);
    check('T10c SimulatedServer_EspiaQueDelegaComodinesYCorchetes @ficha-T-1897', !fallas.length, JSON.stringify(fallas));
    // el control de realismo dice lo mismo que la matriz: el comodín y el espía, escritos en su lista canónica
    const agente = fs.readFileSync(path.join(REPO_ROOT, 'agents', 'tycon-e2e-realness-checker.md'), 'utf8');
    const lista = agente.split('### Lista canónica')[1] || '';
    check('T10c SimulatedServer_ComodinYEspia_IgualAlControlDeRealismo @ficha-T-1897',
      /comodín/.test(lista) && lista.includes('`**/*`') && lista.includes('`/.*/`') && /espía/.test(lista) && /le pasa la ruta/.test(lista),
      lista.slice(0, 300));
  }

  // T11 — el paso «Probar en vivo» escribe las dos reglas.
  {
    const paso = fs.readFileSync(path.join(__dirname, '..', '..', 'steps', 'step-10-live-check.md'), 'utf8');
    check('T11 StepLiveCheck_SimuladoYPreguntaAbierta_Escritas @story-8.220 @ac-7',
      paso.includes('Una prueba de navegador con el servidor simulado no cierra «Probar en vivo» sin la firma de la persona') &&
      paso.includes('la pregunta sigue abierta: no elijas por ella'), '');
  }
});

// Historia paraguas: la matriz mide sólo la tanda de la ejecución (`compute({ batch })`). El criterio 1 es de la
// primera tanda, el 2 de la segunda y el 3 de ninguna, salvo que `pipelines` lo ponga en otra; cada uno con su fila.
block('Historia paraguas: la matriz mide sólo la tanda de la ejecución (compute({ batch }))', () => {
  const paraguas = (pipelines) => {
    const f = makeWorkspace();
    fs.writeFileSync(f.storyPath, [
      '---', 'story: 9.9', 'status: in-progress', 'files_to_modify:', '  - src/Feature.cs', 'pipelines:', ...pipelines, '---', '',
      '## Acceptance Criteria', '',
      '1. **Given** algo, **When** pasa, **Then** resultado.',
      '2. **Given** otra cosa, **Then** otro resultado.',
      '3. **Given** una tercera, **Then** su resultado.', '',
      '### Tests', '',
      '| ID | Test | AC | Nivel | Escenario | Esperado |', '|---|---|---|---|---|---|',
      '| T1 | `FeatureTests.Caso1` | 1 | integration | x | y |',
      '| T2 | `FeatureTests.Caso2` | 2 | integration | x | y |',
      '| T3 | `FeatureTests.Caso3` | 3 | integration | x | y |', '',
    ].join('\n'));
    return f;
  };
  const AB = ['  - name: A-la-primera', '    status: pending', '    acs: [1]', '  - name: B-la-segunda', '    status: pending', '    acs: [2]'];

  {
    const f = paraguas(AB);
    writeMirroredSmoke(f.dodDir, f.gatesLog, '9.9', [1, 3]);
    const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog, batch: 'A-la-primera', changed: [] });
    check('T1 Matrix_Batch_OnlyItsAcs @story-8.239 @ac-1',
      !r.structuralError && JSON.stringify(r.acs) === '[1,3]' && r.green === true && r.batch === 'A-la-primera',
      JSON.stringify({ e: r.structuralError, acs: r.acs, green: r.green, notRun: r.notRun, batch: r.batch }));
  }
  {
    const f = paraguas([...AB, '  - name: C-la-bloqueada', '    status: blocked', '    blocked_by: "espera a la A"', '    acs_pending: [3]']);
    writeMirroredSmoke(f.dodDir, f.gatesLog, '9.9', [1]);
    const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog, batch: 'A-la-primera', changed: [] });
    const md = r.structuralError ? '' : rm.renderMd(r);
    check('T2 Matrix_Batch_OtherPendingOut_Said @story-8.239 @ac-2',
      JSON.stringify(r.acs) === '[1]' && JSON.stringify(r.outOfBatchAcs) === '[2]'
        && r.warnings.some((w) => w.includes('fuera de esta tanda: B-la-segunda (AC 2)'))
        && r.warnings.some((w) => /tanda blocked/.test(w) && /C-la-bloqueada/.test(w))
        && md.includes('A-la-primera') && md.includes('fuera de esta tanda: B-la-segunda (AC 2)'),
      JSON.stringify({ e: r.structuralError, acs: r.acs, out: r.outOfBatchAcs, w: r.warnings }));
  }
  {
    const f = paraguas(['  - name: A-la-primera', '    status: done', '    acs: [1]', '  - name: B-la-segunda', '    status: pending', '    acs: [2]']);
    writeMirroredSmoke(f.dodDir, f.gatesLog, '9.9', [2, 3]);
    const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog, batch: 'B-la-segunda', changed: [] });
    check('T3 Matrix_Batch_DoneOut @story-8.239 @ac-2',
      JSON.stringify(r.acs) === '[2,3]' && r.green === true && r.warnings.some((w) => w.includes('fuera de esta tanda: A-la-primera (AC 1)')),
      JSON.stringify({ e: r.structuralError, acs: r.acs, w: r.warnings }));
  }
  {
    const f = paraguas(AB);
    writeMirroredSmoke(f.dodDir, f.gatesLog, '9.9', [1, 3]);
    const sin = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
    const nulo = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog, batch: null });
    check('T4 Matrix_NoBatch_AsToday @story-8.239 @ac-3',
      JSON.stringify(sin.acs) === '[1,2,3]' && sin.green === false && JSON.stringify(sin.notRun) === '[2]'
        && sin.batch === null && sin.outOfBatchAcs.length === 0 && sin.hash === nulo.hash
        && !sin.warnings.some((w) => /fuera de esta tanda/.test(w)),
      JSON.stringify({ acs: sin.acs, notRun: sin.notRun, batch: sin.batch, out: sin.outOfBatchAcs }));
  }
  {
    const f = paraguas([...AB, '  - name: C-sin-criterios', '    status: pending']);
    const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog, batch: 'C-sin-criterios' });
    check('T5 Matrix_Batch_WithoutAcs_AsToday @story-8.239 @ac-4',
      JSON.stringify(r.acs) === '[1,2,3]' && r.outOfBatchAcs.length === 0
        && r.warnings.some((w) => /C-sin-criterios/.test(w) && /no declara criterios/.test(w)),
      JSON.stringify({ e: r.structuralError, acs: r.acs, w: r.warnings }));
  }
  {
    const z = rm.compute({ storyPath: paraguas(AB).storyPath, batch: 'Z' });
    const hecha = rm.compute({ storyPath: paraguas(['  - name: A-la-primera', '    status: done', '    acs: [1]']).storyPath, batch: 'A-la-primera' });
    const repetida = rm.compute({ storyPath: paraguas([...AB, '  - name: A-la-primera', '    status: pending', '    acs: [3]']).storyPath, batch: 'B-la-segunda' });
    const inexistente = rm.compute({ storyPath: paraguas(['  - name: A-la-primera', '    status: pending', '    acs: [1, 9]']).storyPath, batch: 'A-la-primera' });
    const ninguno = rm.compute({ storyPath: paraguas([...AB, '  - name: C-otra', '    status: pending', '    acs: [8, 9]']).storyPath, batch: 'C-otra' });
    check('T6 Matrix_Batch_Invalid_StructuralError @story-8.239 @ac-4',
      /Z/.test(z.structuralError || '') && /A-la-primera/.test(z.structuralError || '') && /B-la-segunda/.test(z.structuralError || '')
        && /done/.test(hecha.structuralError || '')
        && /repetid/.test(repetida.structuralError || '')
        && !inexistente.structuralError && inexistente.warnings.some((w) => /9/.test(w) && /no está entre los criterios/.test(w))
        && /medirla sería medir nada/.test(ninguno.structuralError || ''),
      JSON.stringify({ z: z.structuralError, hecha: hecha.structuralError, repetida: repetida.structuralError, inex: inexistente.structuralError || inexistente.warnings, ninguno: ninguno.structuralError }));
  }
  {
    const f = paraguas(['  - name: A-la-primera', '    status: pending', '    acs: [1]', '  - name: B-la-segunda', '    status: blocked', '    blocked_by: "espera"', '    acs_pending: [2]']);
    const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog, batch: 'B-la-segunda', changed: [] });
    check('T7 Matrix_Batch_OwnBlockedMeasured @story-8.239 @ac-1',
      JSON.stringify(r.acs) === '[2,3]' && !(r.blockedAcs || []).includes(2),
      JSON.stringify({ e: r.structuralError, acs: r.acs, blocked: r.blockedAcs }));
  }
  {
    const f = paraguas(AB);
    const home = path.join(f.ws, 'home');
    const gl = path.join(require(path.join(__dirname, '..', 'lib', 'state-dir.js')).stateDir(home), 'gates.log');
    fs.mkdirSync(path.dirname(gl), { recursive: true });
    writeMirroredSmoke(f.dodDir, gl, '9.9', [1, 3]);
    // un repo git de verdad: sin marcador, la lista de cambios sale de --code-repo (8.240 AC 8)
    fs.rmSync(path.join(f.repo, '.git'), { recursive: true, force: true });
    const git = (...a) => require('child_process').execFileSync('git', ['-C', f.repo, '-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...a],
      { stdio: 'ignore', env: { ...process.env, GIT_AUTHOR_DATE: '2026-11-08T10:00:00Z', GIT_COMMITTER_DATE: '2026-11-08T10:00:00Z' } });
    git('init', '-q');
    git('add', '.');
    git('commit', '-qm', 'inicio');
    const cli = (extra) => require('child_process').spawnSync(process.execPath,
      [path.join(__dirname, '..', 'runtime-matrix.js'), '--story', f.storyPath, '--no-write', ...extra],
      { encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home } });
    const con = cli(['--batch', 'A-la-primera', '--code-repo', f.repo]);
    const sin = cli([]);
    check('T8 MatrixCli_BatchFlag @story-8.239 @ac-7',
      con.status === 0 && /tanda A-la-primera/.test(con.stdout.split('\n')[0]) && sin.status === 1 && !/tanda A-la-primera/.test(sin.stdout.split('\n')[0]),
      JSON.stringify({ con: con.status, l: con.stdout.split('\n')[0], err: con.stderr.slice(0, 300), sin: sin.status }));
  }
});

// Historia paraguas con archivos atados a tandas (8.240): la corrida que toca un archivo de otra tanda devuelve sus
// criterios a la matriz. `archivos`: los renglones de files_to_modify; `cuerpo`: renglones extra (tareas, filas).
block('Historia paraguas con archivos atados a tandas (8.240)', () => {
  const atada = (pipelines, archivos = [], cuerpo = [], filas = []) => {
    const f = makeWorkspace();
    const viejo = new Date(Date.now() - 60 * 60 * 1000);
    for (const n of ['a.js', 'b.js', 'c.js', 'd.js', 'e.js', 'x.js']) {
      const p = path.join(f.repo, 'src', n);
      fs.writeFileSync(p, '// code\n');
      fs.utimesSync(p, viejo, viejo);
    }
    fs.writeFileSync(f.storyPath, [
      '---', 'story: 9.9', 'status: in-progress', 'files_to_modify:', '  - src/Feature.cs', ...archivos, 'pipelines:', ...pipelines, '---', '',
      '## Acceptance Criteria', '',
      '1. **Given** algo, **When** pasa, **Then** resultado.',
      '2. **Given** otra cosa, **Then** otro resultado.',
      '3. **Given** una tercera, **Then** su resultado.',
      '4. **Given** una cuarta, **Then** su resultado.', '',
      '### Tests', '',
      '| ID | Test | AC | Nivel | Escenario | Esperado |', '|---|---|---|---|---|---|',
      '| T1 | `FeatureTests.Caso1` | 1 | integration | x | y |',
      '| T2 | `FeatureTests.Caso2` | 2 | integration | x | y |',
      '| T3 | `FeatureTests.Caso3` | 3 | integration | x | y |',
      '| T4 | `FeatureTests.Caso4` | 4 | integration | x | y |', ...filas, '',
      '## Tasks / Subtasks', '', ...cuerpo, '',
    ].join('\n'));
    return f;
  };
  const LISTA = ['  - name: A-la-primera', '    status: pending', '    acs: [1]',
    '  - name: B-la-segunda', '    status: pending', '    acs: [2]', '    tasks_pending: [5]', '    tests_pending: ["T9"]'];
  const MAPA = ['  A-la-primera:', '    status: pending', '    acs: [1]',
    '  B-la-segunda:', '    status: pending', '    acs: [2]', '    tasks_pending: [5]', '    tests_pending: ["T9"]'];
  const TAREA = ['- [ ] [SEQ] Task 5: cambia `src/c.js` (AC: 2)'];
  const FILA = ['| T9 | `src/d.js::caso` | 2 | unit | x | y |'];
  const B_ARCH = ['  - src/b.js  # tanda B'];
  const correr = (f, changed, batch = 'A-la-primera') => rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog, batch, changed, codeRepo: f.repo });

  {
    const f = atada(LISTA, B_ARCH);
    writeMirroredSmoke(f.dodDir, f.gatesLog, '9.9', [1, 3, 4]);
    const r = correr(f, ['src/b.js']);
    const md = r.structuralError ? '' : rm.renderMd(r);
    check('T1 Matrix_Batch_TouchedOtherBatchFile_ReturnsItsAcs @story-8.240 @ac-1',
      !r.structuralError && r.acs.includes(2) && JSON.stringify(r.returnedAcs) === '[2]' && !(r.outOfBatchAcs || []).includes(2)
        && /B-la-segunda/.test((r.returnedBy || []).join(' '))
        && r.warnings.some((w) => /vuelven a la matriz: B-la-segunda \(AC 2\)/.test(w) && w.includes('src/b.js'))
        && /vuelven a la matriz/.test(md) && !(r.fueraDeTanda || []).some((t) => /B-la-segunda/.test(t)),
      JSON.stringify({ e: r.structuralError, acs: r.acs, ret: r.returnedAcs, by: r.returnedBy, out: r.outOfBatchAcs, w: r.warnings }));
  }
  {
    const f = atada(LISTA, [], TAREA, FILA);
    const porTarea = correr(f, ['src/c.js']);
    const porFila = correr(f, ['src/d.js']);
    check('T2 Matrix_Batch_ReturnByTaskAndTestRow @story-8.240 @ac-1',
      JSON.stringify(porTarea.returnedAcs) === '[2]' && JSON.stringify(porFila.returnedAcs) === '[2]',
      JSON.stringify({ tarea: porTarea.structuralError || porTarea.returnedAcs, fila: porFila.structuralError || porFila.returnedAcs }));
  }
  {
    const f = atada(['  - name: A-la-primera', '    status: pending', '    acs: [1]',
      '  - name: C-hecha', '    status: done', '    acs: [3]',
      '  - name: D-frenada', '    status: blocked', '    blocked_by: "espera a la A"', '    acs_pending: [4]'],
    ['  - src/c.js  # tanda C', '  - src/e.js  # tanda D']);
    const r = correr(f, ['src/c.js', 'src/e.js']);
    check('T3 Matrix_Batch_TouchedDoneOrBlockedBatch_Returns @story-8.240 @ac-1',
      !r.structuralError && JSON.stringify(r.returnedAcs) === '[3,4]' && r.acs.includes(3) && r.acs.includes(4) && !(r.blockedAcs || []).includes(4),
      JSON.stringify({ e: r.structuralError, acs: r.acs, ret: r.returnedAcs, blocked: r.blockedAcs }));
  }
  {
    const f = atada(LISTA, ['  - src/b.js  # tanda A, tanda B', '  - src/x.js']);
    const compartido = correr(f, ['src/b.js', 'src/x.js']);
    const vacia = correr(f, []);
    check('T4 Matrix_Batch_SharedOrUnattributedFile_NoReturn @story-8.240 @ac-2',
      !compartido.structuralError && (compartido.returnedAcs || []).length === 0 && JSON.stringify(compartido.acs) === JSON.stringify(vacia.acs),
      JSON.stringify({ c: compartido.structuralError || compartido.returnedAcs, acs: compartido.acs, vacia: vacia.acs }));
  }
  {
    // 🔴 Falla con: el archivo de pruebas de una pantalla trae la prueba de la tanda medida (T1, del AC 1) y las de otras
    //    dos tandas, y sólo éstas la declaran en `tests:`. La corrida de la A suma su prueba ahí y la matriz pide como
    //    bloqueantes los criterios de la B y la C (reportado por un producto; reproducido con esta
    //    historia de juguete).
    const TRES = ['  - name: A-la-primera', '    status: pending', '    acs: [1]', '  - name: B-la-segunda', '    status: pending', '    acs: [2]',
      '    tests: [T6]', '  - name: C-la-tercera', '    status: pending', '    acs: [3]', '    tests_pending: [T7]'];
    const FILAS = ['| T5 | `src/d.js::edita` | 1 | e2e | x | y |', '| T6 | `src/d.js::lista` | 2 | e2e | x | y |', '| T7 | `src/d.js::exporta` | 3 | e2e | x | y |'];
    const f = atada(TRES, [], [], FILAS);
    const r = correr(f, ['src/d.js']);
    // sin la prueba de la tanda medida en el archivo, sigue siendo de las otras: vuelven
    const ajeno = atada(TRES, [], [], FILAS.slice(1));
    const r2 = correr(ajeno, ['src/d.js']);
    check('Matrix_Batch_SharedTestFileWithMeasuredBatchTest_NoReturn',
      !r.structuralError && (r.returnedAcs || []).length === 0 && !r.acs.includes(2) && !r.acs.includes(3)
        && JSON.stringify(r.outOfBatchAcs) === '[2,3]' && !r2.structuralError && JSON.stringify(r2.returnedAcs) === '[2,3]',
      JSON.stringify({ e: r.structuralError, acs: r.acs, ret: r.returnedAcs, out: r.outOfBatchAcs, ajeno: r2.structuralError || r2.returnedAcs }));
  }
  {
    const f = atada(LISTA, B_ARCH);
    const sin = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog, batch: 'A-la-primera' });
    const nula = correr(f, null);
    const vacia = correr(f, []);
    const dice = (r) => r.warnings.some((w) => /sin la lista de cambios de la corrida no achico: mido todas las tandas/.test(w));
    check('T5 Matrix_Batch_NoChangedList_MeasuresAll @story-8.240 @ac-3',
      sin.batch === null && nula.batch === null && dice(sin) && dice(nula) && sin.acs.includes(2)
        && vacia.batch === 'A-la-primera' && !vacia.acs.includes(2),
      JSON.stringify({ sin: [sin.batch, sin.acs], nula: [nula.batch, nula.acs], vacia: [vacia.batch, vacia.acs] }));
  }
  {
    const lista = atada(LISTA, B_ARCH, TAREA, FILA);
    const mapa = atada(MAPA, B_ARCH, TAREA, FILA);
    const iguales = ['src/b.js', 'src/c.js', 'src/d.js'].every((c) => JSON.stringify(correr(lista, [c]).returnedAcs) === '[2]'
      && JSON.stringify(correr(mapa, [c]).returnedAcs) === '[2]');
    check('T9 Matrix_Batch_MapFormPipelines @story-8.240 @ac-6', iguales,
      JSON.stringify(['src/b.js', 'src/c.js', 'src/d.js'].map((c) => [c, correr(mapa, [c]).structuralError || correr(mapa, [c]).returnedAcs])));
  }
  {
    const f = atada(['  A-la-primera:', '    status: pending', '    acs: [1]',
      '  B-frenada:', '    status: blocked', '    blocked_by: "espera a la A"', '    acs_pending: [2]'],
    ['  - src/nueva-de-b.js  # tanda B']);
    const r = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
    check('T10 Matrix_BlockedFileNotCreated_MapForm @story-8.240 @ac-6',
      r.warnings.some((w) => /Todavía sin crear, de una tanda bloqueada: src\/nueva-de-b\.js/.test(w)),
      JSON.stringify(r.warnings));
  }
  {
    const f = atada(LISTA, B_ARCH);
    writeMirroredSmoke(f.dodDir, f.gatesLog, '9.9', [1, 3]);
    const sin = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
    const con = rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog, changed: ['src/b.js'], codeRepo: f.repo });
    check('T25 Matrix_NoBatch_WithChanged_AsBefore @story-8.240 @ac-16',
      JSON.stringify(sin.acs) === JSON.stringify(con.acs) && sin.green === con.green && sin.hash === con.hash && (con.returnedAcs || []).length === 0,
      JSON.stringify({ sin: [sin.acs, sin.green, sin.hash], con: [con.acs, con.green, con.hash] }));
  }
});

// La prueba que la historia corrigió después de la evidencia vence sólo los criterios que nombra. Un repo
// de verdad: main con el código y las pruebas (también como origin/main), y la rama de la historia con su humo.
block('La prueba que la historia corrigió después de la evidencia vence sólo los criterios que nombra', () => {
  const { execFileSync } = require('child_process');
  const HACE_UNA_HORA = new Date(Date.now() - 60 * 60 * 1000);
  const labCriterios = (acsDelHumo = [1, 2, 3, 4, 5], marcasDeLaPrueba = '@ac-2 @ac-3') => {
    const f = makeWorkspace({ listaArchivos: ['files_to_modify:', '  - src/Feature.cs', '  - tests/feature.test.js', '  - tests/otra.test.js'] });
    fs.rmSync(path.join(f.repo, '.git'), { recursive: true, force: true });
    const git = (...a) => execFileSync('git', ['-C', f.repo, '-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...a],
      { stdio: 'ignore', env: { ...process.env, GIT_AUTHOR_DATE: '2026-11-08T10:00:00Z', GIT_COMMITTER_DATE: '2026-11-08T10:00:00Z' } });
    const st = fs.readFileSync(f.storyPath, 'utf8').split('## Acceptance Criteria')[0];
    fs.writeFileSync(f.storyPath, [st, '## Acceptance Criteria', '',
      ...[1, 2, 3, 4, 5].map((n) => `${n}. **Given** algo ${n}, **When** pasa, **Then** resultado ${n}.`), '',
      '### Tests', '', '| ID | Test | AC | Nivel | Escenario | Esperado |', '|---|---|---|---|---|---|',
      '| T1 | `FeatureTests.Caso1` | 1,2,3,4,5 | integration | x | y |', ''].join('\n'));
    const prueba = path.join(f.repo, 'tests', 'feature.test.js');
    const otra = path.join(f.repo, 'tests', 'otra.test.js');
    fs.mkdirSync(path.dirname(prueba), { recursive: true });
    fs.writeFileSync(prueba, `test('caso @story-9.9 ${marcasDeLaPrueba}', () => {});\n`);
    fs.writeFileSync(otra, "test('otro @story-9.9 @ac-4', () => {});\n");
    git('init', '-q', '-b', 'main');
    git('add', '.');
    git('commit', '-qm', 'inicio');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    git('switch', '-q', '-c', 'feature/9-9-fixture');
    for (const p of [f.codeFile, prueba, otra]) fs.utimesSync(p, HACE_UNA_HORA, HACE_UNA_HORA);
    writeMirroredSmoke(f.dodDir, f.gatesLog, '9.9', acsDelHumo);
    git('add', '.');
    git('commit', '-qm', 'el humo');
    const ahora = (p, txt) => { fs.writeFileSync(p, txt); const d = new Date(Date.now() + 1000); fs.utimesSync(p, d, d); };
    const calcular = () => rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog, testsResults: [] });
    return { f, prueba, otra, ahora, calcular };
  };
  const veredictos = (r) => r.acs.map((n) => `${n}:${r.perAc[n].verdict}`).join(' ');
  {
    const L = labCriterios();
    L.ahora(L.prueba, "test('caso @story-9.9 @ac-2 @ac-3', () => { /* arreglada */ });\n");
    const r = L.calcular();
    const fila = (r.perAc[2].vencioPor || []).join(' ');
    check('T19 RuntimeMatrix_TestFixedAfterEvidence_OnlyItsCriteriaReturn @story-8.263 @ac-14',
      veredictos(r) === '1:RUNTIME 2:NOT-RUN 3:NOT-RUN 4:RUNTIME 5:RUNTIME'
        && /venció por tests\/feature\.test\.js, que prueba los criterios 2 y 3/.test(fila)
        && /\| #2 \|[^\n]*⌛ humo [^|]*venció por tests\/feature\.test\.js, que prueba los criterios 2 y 3/.test(rm.renderMd(r)),
      JSON.stringify({ v: veredictos(r), fila, w: r.warnings.slice(0, 4) }));
  }
  {
    const L = labCriterios();
    L.ahora(L.f.codeFile, '// code cambiado\n');
    const r = L.calcular();
    check('T20 RuntimeMatrix_CodeFileChanged_AllReturn @story-8.263 @ac-16',
      veredictos(r) === '1:NOT-RUN 2:NOT-RUN 3:NOT-RUN 4:NOT-RUN 5:NOT-RUN', JSON.stringify({ v: veredictos(r), w: r.warnings.slice(0, 3) }));
  }
  {
    // caso 1: dos pruebas de la historia, de los criterios 2 y 3 y del 4; caso 2: la prueba del 2 y código más viejo
    const L1 = labCriterios();
    L1.ahora(L1.prueba, "test('caso @story-9.9 @ac-2 @ac-3', () => { /* arreglada */ });\n");
    L1.ahora(L1.otra, "test('otro @story-9.9 @ac-4', () => { /* arreglada */ });\n");
    const r1 = L1.calcular();
    const L2 = labCriterios();
    fs.writeFileSync(L2.f.codeFile, '// code cambiado\n');
    L2.ahora(L2.prueba, "test('caso @story-9.9 @ac-2', () => { /* arreglada */ });\n");
    const r2 = L2.calcular();
    check('T22 RuntimeMatrix_MixedChanges_UnionOrAll @story-8.263 @ac-19',
      veredictos(r1) === '1:RUNTIME 2:NOT-RUN 3:NOT-RUN 4:NOT-RUN 5:RUNTIME' && veredictos(r2) === '1:NOT-RUN 2:NOT-RUN 3:NOT-RUN 4:NOT-RUN 5:NOT-RUN',
      JSON.stringify({ r1: veredictos(r1), r2: veredictos(r2) }));
  }
  {
    const L = labCriterios([1, 2], '@ac-2');
    L.ahora(L.prueba, "test('caso @story-9.9 @ac-2', () => { /* arreglada */ });\n");
    const r = L.calcular();
    check('T23 RuntimeMatrix_EvidenceCoveringTwoCriteria_CountsPerCriterion @story-8.263 @ac-20',
      r.perAc[1].verdict === 'RUNTIME' && r.perAc[2].verdict === 'NOT-RUN'
        && /venció por tests\/feature\.test\.js, que prueba el criterio 2/.test((r.perAc[2].vencioPor || []).join(' ')),
      JSON.stringify({ v: veredictos(r), fila: r.perAc[2].vencioPor }));
  }
});

// El código que cargan las pruebas de la historia (8.282): una prueba con `@story-9.9 @ac-N` que carga con un `require`
// literal un archivo fuera de la lista vence sus criterios cuando ese archivo cambia después de la evidencia, como la
// regla 6; uno que no cambió no vence nada. Un `require` que no se puede leer deja la vigencia como antes y lo dice.
block('El código que cargan las pruebas de la historia (8.282)', () => {
  const { execFileSync } = require('child_process');
  const HACE_UNA_HORA = new Date(Date.now() - 60 * 60 * 1000);
  const labCarga = (cargaDeLaPrueba = "require('../lib/x.js')", marcas = '@story-9.9 @ac-2') => {
    const f = makeWorkspace({ listaArchivos: ['files_to_modify:', '  - src/Feature.cs', '  - tests/feature.test.js', '  - tests/otra.test.js'] });
    fs.rmSync(path.join(f.repo, '.git'), { recursive: true, force: true });
    const env = { ...process.env, GIT_AUTHOR_DATE: '2026-11-08T10:00:00Z', GIT_COMMITTER_DATE: '2026-11-08T10:00:00Z' };
    const git = (...a) => execFileSync('git', ['-C', f.repo, '-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...a], { stdio: 'ignore', env });
    const st = fs.readFileSync(f.storyPath, 'utf8').split('## Acceptance Criteria')[0];
    fs.writeFileSync(f.storyPath, [st, '## Acceptance Criteria', '',
      ...[1, 2, 3].map((n) => `${n}. **Given** algo ${n}, **When** pasa, **Then** resultado ${n}.`), '',
      '### Tests', '', '| ID | Test | AC | Nivel | Escenario | Esperado |', '|---|---|---|---|---|---|',
      '| T1 | `FeatureTests.Caso1` | 1,2,3 | integration | x | y |', ''].join('\n'));
    const prueba = path.join(f.repo, 'tests', 'feature.test.js');
    const otra = path.join(f.repo, 'tests', 'otra.test.js');
    const cargado = path.join(f.repo, 'lib', 'x.js');
    const ayuda = path.join(f.repo, 'tests', 'ayuda.js');
    for (const p of [prueba, cargado]) fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(prueba, `${cargaDeLaPrueba};\nrequire('./ayuda.js');\nrequire('node:assert');\ntest('caso ${marcas}', () => {});\n`);
    fs.writeFileSync(otra, "test('otro @story-9.9 @ac-1', () => {});\n");
    fs.writeFileSync(cargado, 'module.exports = 1;\n');
    fs.writeFileSync(ayuda, 'module.exports = 1;\n');
    git('init', '-q', '-b', 'main');
    git('add', '.');
    git('commit', '-qm', 'inicio');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    git('switch', '-q', '-c', 'feature/9-9-fixture');
    for (const p of [f.codeFile, prueba, otra, cargado, ayuda]) fs.utimesSync(p, HACE_UNA_HORA, HACE_UNA_HORA);
    writeMirroredSmoke(f.dodDir, f.gatesLog, '9.9', [1, 2, 3]);
    git('add', '.');
    git('commit', '-qm', 'el humo');
    const ahora = (p, txt) => { fs.writeFileSync(p, txt); const d = new Date(Date.now() + 1000); fs.utimesSync(p, d, d); };
    // un cambio commiteado por otra historia: su rama fusionada con el asunto de un pedido
    const deOtraHistoria = (p, txt) => {
      git('switch', '-q', '-c', 'story/9-8-otra');
      ahora(p, txt);
      git('commit', '-qam', 'otra historia');
      git('switch', '-q', 'feature/9-9-fixture');
      git('merge', '-q', '--no-ff', '-m', 'Merge pull request 77 from story/9-8-otra into feature/9-9-fixture', 'story/9-8-otra');
    };
    const calcular = () => rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog, testsResults: [] });
    return { f, cargado, ayuda, ahora, deOtraHistoria, calcular };
  };
  const veredictos = (r) => r.acs.map((n) => `${n}:${r.perAc[n].verdict}`).join(' ');
  const NO_PUDE = /no pude leer lo que carga tests\/feature\.test\.js: vigencia por la lista de la historia/;
  {
    const cambia = labCarga();
    cambia.ahora(cambia.cargado, 'module.exports = 2;\n');
    const r = cambia.calcular();
    const fila = (r.perAc[2].vencioPor || []).join(' ');
    const sigue = labCarga().calcular();
    const otra = labCarga();
    otra.deOtraHistoria(otra.ayuda, 'module.exports = 3;\n');
    const rOtra = otra.calcular();
    // `require('..')` es relativo (carga ../index.js); un `require(` en un comentario no se traga al literal que sigue
    const punto = labCarga("require('..')");
    punto.ahora(path.join(punto.f.repo, 'index.js'), 'module.exports = 2;\n');
    const rPunto = punto.calcular();
    const comentario = labCarga("// se carga con require (ver abajo\nrequire('../lib/x.js')");
    comentario.ahora(comentario.cargado, 'module.exports = 2;\n');
    const rComentario = comentario.calcular();
    check('Matriz_CodigoQueCargaLaPruebaCambio_Vence @story-8.282 @ac-10 @ac-11 @ac-28',
      veredictos(r) === '1:RUNTIME 2:NOT-RUN 3:RUNTIME'
        && /venció por lib\/x\.js, que carga tests\/feature\.test\.js/.test(fila)
        && veredictos(sigue) === '1:RUNTIME 2:RUNTIME 3:RUNTIME'
        && veredictos(rOtra) === '1:RUNTIME 2:NOT-RUN 3:RUNTIME'
        && /venció por tests\/ayuda\.js, que carga tests\/feature\.test\.js/.test((rOtra.perAc[2].vencioPor || []).join(' '))
        && veredictos(rPunto) === '1:RUNTIME 2:NOT-RUN 3:RUNTIME' && /venció por index\.js/.test((rPunto.perAc[2].vencioPor || []).join(' '))
        && veredictos(rComentario) === '1:RUNTIME 2:NOT-RUN 3:RUNTIME',
      JSON.stringify({ r: veredictos(r), fila, sigue: veredictos(sigue), otra: veredictos(rOtra), filaOtra: rOtra.perAc[2].vencioPor,
        punto: veredictos(rPunto), comentario: veredictos(rComentario), w: r.warnings.slice(0, 3) }));
  }
  {
    const variable = labCarga("const ruta = '../lib/x.js';\nrequire(ruta)");
    variable.ahora(variable.cargado, 'module.exports = 2;\n');
    const r = variable.calcular();
    const avisos = r.warnings.filter((w) => NO_PUDE.test(w));
    const plantilla = labCarga('require(`../lib/${"x"}.js`)').calcular();
    const noResuelve = labCarga("require('../lib/no-existe.js')").calcular();
    // sin pruebas con marcas de la historia: como antes, sin aviso
    const sinMarcas = labCarga("require('../lib/x.js')", '');
    sinMarcas.ahora(sinMarcas.cargado, 'module.exports = 2;\n');
    const rSin = sinMarcas.calcular();
    check('Matriz_CargaNoLiteral_ComoHoyYLoDice @story-8.282 @ac-12',
      veredictos(r) === '1:RUNTIME 2:RUNTIME 3:RUNTIME' && avisos.length === 1
        && plantilla.warnings.filter((w) => NO_PUDE.test(w)).length === 1
        && noResuelve.warnings.filter((w) => NO_PUDE.test(w)).length === 1
        && veredictos(rSin) === '1:RUNTIME 2:RUNTIME 3:RUNTIME' && !rSin.warnings.some((w) => /no pude leer lo que carga/.test(w)),
      JSON.stringify({ v: veredictos(r), avisos, w: r.warnings.slice(0, 4), sin: rSin.warnings.slice(0, 3) }));
  }
  {
    // las otras formas de cargar: `import … from`, `import()`, `require.resolve` y un `.ts` sin extensión en la carga
    const vence = (carga, cambiado) => {
      const l = labCarga(carga);
      const destino = cambiado ? path.join(l.f.repo, cambiado) : l.cargado;
      if (cambiado) { fs.writeFileSync(destino, 'export const x = 1;\n'); }
      l.ahora(destino, 'module.exports = 2;\n');
      return l.calcular();
    };
    const desdeImport = vence("import x from '../lib/x.js'");
    const dinamico = vence("await import('../lib/x.js')");
    const resuelto = vence("require.resolve('../lib/x.js')");
    const ts = vence("import { x } from '../lib/y'", 'lib/y.ts');
    // un `//` dentro de un texto no esconde la carga que sigue en el renglón; un import() no literal también se dice
    const conBarras = labCarga("const u = 'a//b'; require(u)").calcular();
    const importVariable = labCarga("const m = '../lib/x.js'; await import(m)").calcular();
    // una suma de textos no es un literal; una comilla en una expresión regular no abre un texto
    const suma = labCarga("const n = 'x'; require('../lib/' + n + '.js')").calcular();
    const conRegex = labCarga("'a'.replace(/\"/g, 'b'); const u = \"http://x\"; require(u)").calcular();
    // un comentario adentro de la llamada no la esconde; una llave antes del import tampoco; una carga comentada no carga
    const comentarioAdentro = vence("require(/* la ayuda */ '../lib/x.js')");
    const trasLlave = vence("if (1) {} import x from '../lib/x.js'");
    const comentada = labCarga("// require('../lib/x.js')");
    comentada.ahora(comentada.cargado, 'module.exports = 2;\n');
    const rComentada = comentada.calcular();
    const avisa = (r) => r.warnings.filter((w) => NO_PUDE.test(w)).length === 1;
    check('Matriz_CargasPorImportYResolve_Vencen_YLasNoLiteralesSeDicen',
      [desdeImport, dinamico, resuelto, ts, comentarioAdentro, trasLlave].every((r) => veredictos(r) === '1:RUNTIME 2:NOT-RUN 3:RUNTIME')
        && [conBarras, importVariable, suma, conRegex].every(avisa)
        && veredictos(rComentada) === '1:RUNTIME 2:RUNTIME 3:RUNTIME',
      JSON.stringify({ i: veredictos(desdeImport), d: veredictos(dinamico), r: veredictos(resuelto), ts: veredictos(ts),
        ca: veredictos(comentarioAdentro), ll: veredictos(trasLlave), com: veredictos(rComentada),
        barras: conBarras.warnings.slice(0, 3), iv: importVariable.warnings.slice(0, 3), suma: suma.warnings.slice(0, 3), rx: conRegex.warnings.slice(0, 3) }));
  }
  {
    // una prueba con la marca de la historia y sin criterios: lo que carga, si cambia, vence la evidencia entera (con la
    // marca de un criterio vencía sólo ése: Matriz_CodigoQueCargaLaPruebaCambio_Vence). Una prueba que no se puede leer
    // se juzga por la lista y lo dice; sin permisos que la cierren (Windows, o quien corre es root) no se puede armar
    const sinCriterios = labCarga("require('../lib/x.js')", '@story-9.9');
    sinCriterios.ahora(sinCriterios.cargado, 'module.exports = 2;\n');
    const r = sinCriterios.calcular();
    const cerrable = process.platform !== 'win32' && !(process.getuid && process.getuid() === 0);
    let ri = null;
    if (cerrable) {
      const ilegible = labCarga();
      const prueba = path.join(ilegible.f.repo, 'tests', 'feature.test.js');
      fs.chmodSync(prueba, 0o000);
      try { ri = ilegible.calcular(); } finally { fs.chmodSync(prueba, 0o644); }
    }
    check('Matriz_PruebaSinCriterios_VenceTodo_YLaIlegibleSeDice @story-8.282 @ac-10 @ac-12',
      veredictos(r) === '1:NOT-RUN 2:NOT-RUN 3:NOT-RUN' && r.warnings.some((w) => /lib\/x\.js/.test(w))
        && (!cerrable || ri.warnings.filter((w) => NO_PUDE.test(w)).length === 1),
      JSON.stringify({ v: veredictos(r), w: r.warnings.slice(0, 3), ilegible: ri ? ri.warnings.slice(0, 4) : 'sin armar: no hay permisos que cierren un archivo acá' }));
  }
});

// La captura de un portón E2E vencido para un criterio no cuenta para ese criterio: la captura es evidencia del mismo
// portón. Laboratorio: el portón pasa con su captura del criterio 3 (de pantalla), la historia corrige la prueba que
// nombra el 3, y un humo sin captura corre los criterios 1 y 3. Sin el portón, el 3 queda sin evidencia: con el portón
// vencido tiene que quedar igual.
block('La captura de un portón E2E vencido para un criterio no cuenta para ese criterio', () => {
  const { execFileSync } = require('child_process');
  const crypto = require('crypto');
  const ledger = require(path.join(__dirname, 'lib', 'smoke-ledger-line.js'));
  const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
  const compacta = (minutos) => new Date(Date.now() - minutos * 60000).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const SPEC_1 = "import { test } from '@playwright/test';\ntest('mira @story-9.9 @ac-3', async ({ page }) => { await page.goto('/'); });\n";
  const SPEC_2 = "import { test } from '@playwright/test';\ntest('mira @story-9.9 @ac-3', async ({ page }) => { await page.goto('/lista'); });\n";
  const caso = (conPorton) => {
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-captura-vencida-'));
    const repo = path.join(ws, 'Proj');
    const dod = path.join(repo, '.advisors', 'dod-runtime');
    fs.mkdirSync(dod, { recursive: true });
    fs.mkdirSync(path.join(repo, 'specs', 'stories'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    const code = path.join(repo, 'src', 'Feature.cs');
    fs.writeFileSync(code, '// code\n');
    const fe = path.join(repo, 'web');
    const spec = path.join(fe, 'tests', 'real.spec.ts');
    fs.mkdirSync(path.dirname(spec), { recursive: true });
    fs.writeFileSync(spec, SPEC_1);
    const story = path.join(repo, 'specs', 'stories', '9-9-fixture.md');
    fs.writeFileSync(story, ['---', 'story: 9.9', 'status: in-progress', 'files_to_modify:', '  - src/Feature.cs', '  - web/tests/real.spec.ts', '---', '',
      '## Acceptance Criteria', '', '1. **Given** algo, **When** pasa, **Then** resultado.', '3. El usuario ve la lista de pedidos. @pantalla', '',
      '### Tests', '', '| ID | Test | AC | Nivel | Escenario | Esperado |', '|---|---|---|---|---|---|',
      '| T1 | `FeatureTests.Caso1` | 1 | integration | x | y |', '| E1 | `real.spec.ts::mira` | 3 | e2e | x | y |', ''].join('\n'));
    const gatesLog = path.join(ws, 'gates.log');
    fs.writeFileSync(gatesLog, '');
    const vieja = new Date(Date.now() - 3600000);
    for (const p of [code, spec]) fs.utimesSync(p, vieja, vieja);
    const git = (...a) => execFileSync('git', ['-C', repo, '-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', '-c', 'gc.auto=0', ...a], { stdio: 'ignore' });
    git('init', '-q', '-b', 'main');
    git('add', '.');
    git('commit', '-qm', 'inicio');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    git('switch', '-q', '-c', 'feature/9-9-fixture');
    if (conPorton) {
      const ts = compacta(20);
      fs.writeFileSync(path.join(dod, `9.9-e2e-gate-${ts}.md`), ['# DoD Runtime Evidence — Story 9.9 — Playwright Gate (scoped)', '**Spec filter**: real.spec.ts',
        '```', 'verdict=PASS', 'total=1', 'passed=1', '```', '- skipped: 0', `- frontend_dir: ${fe}`, '', '## Tests corridos (títulos completos — contrato DODRT-C8)', '- mira @story-9.9 @ac-3', ''].join('\n'));
      fs.appendFileSync(gatesLog, JSON.stringify({ ts: new Date().toISOString(), check: 'dod', status: 'green', provenance: 'run-check', cmd: 'bash e2e-gate.sh /fe 9.9 /dir real.spec.ts', exit: 0 }) + '\n');
      const dir = path.join(dod, `9.9-captures-${ts}`);
      fs.mkdirSync(dir);
      const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('lista')]);
      fs.writeFileSync(path.join(dir, '01-lista.png'), png);
      const crudo = JSON.stringify([{ file: '01-lista.png', title: 'mira @story-9.9 @ac-3', acs: [3], sha256: sha(png) }]);
      fs.writeFileSync(path.join(dir, 'captures.json'), crudo);
      fs.appendFileSync(gatesLog, JSON.stringify({ type: 'e2e-captures', ts: new Date().toISOString(), folder: path.basename(dir), sha256: sha(crudo) }) + '\n');
      git('add', '.');
      git('commit', '-qm', 'el portón');
    }
    fs.writeFileSync(spec, SPEC_2);
    const cinco = new Date(Date.now() - 5 * 60000);
    fs.utimesSync(spec, cinco, cinco);
    git('add', '.');
    git('commit', '-qm', 'corrige la prueba');
    ledger.append({ dodDir: dod, gatesLog, story: '9.9', acs: [1, 3] });
    const r = rm.compute({ storyPath: story, gatesLogPath: gatesLog, testsResults: [], activeDir: fs.mkdtempSync(path.join(ws, 'act-')) });
    return { verdict: r.perAc[3].verdict, visual: r.perAc[3].visual || [], vencio: (r.perAc[3].vencioPor || []).join(' '), notRun: r.notRun, green: r.green };
  };
  const con = caso(true);
  const sin = caso(false);
  check('RuntimeMatrix_CaptureOfGateExpiredForCriterion_DoesNotCount @story-8.263 @ac-20',
    con.visual.length === 0 && con.verdict === sin.verdict && con.notRun.includes(3) && con.green === false
      && /venció por web\/tests\/real\.spec\.ts, que prueba el criterio 3/.test(con.vencio),
    JSON.stringify({ con, sin }));
});

// T5 RuntimeMatrix_LegacyHatches_WriteBypassLine @story-8.256 @ac-6
// 🔴 Falla con: una escotilla de la matriz que pasa sin dejar rastro en bypass.log, leída al cargar el módulo (no se
//    ve el `env` de la llamada), o un renglón por cada cálculo (la matriz corre varias veces por comando).
block('T5 RuntimeMatrix_LegacyHatches_WriteBypassLine @story-8.256 @ac-6', () => {
  const f = makeWorkspace();
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'rmx-casa-'));
  const estado = path.join(casa, 'estado');
  const lineas = () => { try { return fs.readFileSync(path.join(estado, 'bypass.log'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (_e) { return []; } };
  for (const v of ['TYCON_RUNTIME_MATRIX_LEGACY', 'TYCON_RUNTIME_MATRIX_NO_MUTATION_CHECK']) {
    for (let i = 0; i < 3; i++) rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog, env: { [v]: '1' }, today: ANTES_DEL_CORTE, stateDir: estado, sessionId: 's-rmx' });
  }
  rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog, env: {}, stateDir: estado, sessionId: 's-rmx' });
  const l = lineas();
  check('RuntimeMatrix_LegacyHatches_WriteBypassLine @story-8.256 @ac-6',
    l.length === 2 && l.map((x) => x.kind).sort().join(',') === 'RUNTIME_MATRIX_LEGACY,RUNTIME_MATRIX_NO_MUTATION_CHECK'
      && l.every((x) => x.story === '9.9' && x.sessionId === 's-rmx'),
    JSON.stringify(l));
});

// T14 RuntimeMatrix_Hatches_RetiredAfterCut @story-8.256 @ac-13
// 🔴 Falla con: una escotilla que sigue valiendo desde la fecha de corte, o que antes del corte deja de funcionar, de
//    avisar o de anotar; el aviso del corte sin la salida normal de cada una.
block('T14 RuntimeMatrix_Hatches_RetiredAfterCut @story-8.256 @ac-13', () => {
  const ES = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'env-switches.js'));
  const corte = ES.corteDe('TYCON_RUNTIME_MATRIX_LEGACY');
  const despues = new Date(Date.parse(`${corte}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
  const lineas = (d) => { try { return fs.readFileSync(path.join(d, 'bypass.log'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
  // LEGACY: un humo que no corre la app cuenta como corrida real sólo antes del corte
  const humo = () => {
    const f = makeWorkspace();
    const ts = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
    fs.writeFileSync(path.join(f.dodDir, '9.9-smoke-ledger.jsonl'),
      JSON.stringify({ ts, story: '9.9', acs: [2], cmd: 'node --test tests/unit/foo.test.js', exit: 0, via: 'smoke-run.sh' }) + '\n');
    fs.writeFileSync(path.join(f.ws, 'gates.log'), JSON.stringify({ type: 'smoke-run', ts, story: '9.9', acs: [2], exit: 0 }) + '\n');
    return f;
  };
  let f = humo();
  let est = path.join(f.ws, 'estado');
  let r = rm.compute({ storyPath: f.storyPath, gatesLogPath: path.join(f.ws, 'gates.log'), stateDir: est, env: { TYCON_RUNTIME_MATRIX_LEGACY: '1' }, today: ANTES_DEL_CORTE });
  check('T14 RuntimeMatrix_Hatches_RetiredAfterCut @story-8.256 @ac-13 — LEGACY antes del corte: funciona, avisa y anota',
    r.perAc[2].verdict === 'RUNTIME' && r.warnings.some((w) => w.includes(`se retira el ${corte}`))
      && lineas(est).some((l) => l.kind === 'RUNTIME_MATRIX_LEGACY'), JSON.stringify([r.perAc[2], r.warnings, lineas(est)]));
  f = humo();
  est = path.join(f.ws, 'estado');
  r = rm.compute({ storyPath: f.storyPath, gatesLogPath: path.join(f.ws, 'gates.log'), stateDir: est, env: { TYCON_RUNTIME_MATRIX_LEGACY: '1' }, today: despues });
  check('T14 RuntimeMatrix_Hatches_RetiredAfterCut @story-8.256 @ac-13 — LEGACY desde el corte: se ignora y nombra su salida normal',
    r.perAc[2].verdict !== 'RUNTIME' && r.warnings.some((w) => /runtime_not_verifiable/.test(w) && /runtime-waiver/.test(w))
      && !lineas(est).length, JSON.stringify([r.perAc[2], r.warnings, lineas(est)]));
  // NO_MUTATION_CHECK: la regla de las acciones vuelve a mirar desde el corte
  const accion = () => {
    const g = makeWorkspace();
    fs.writeFileSync(g.storyPath, fs.readFileSync(g.storyPath, 'utf8')
      .replace('3. **Given** otra cosa, **Then** otro resultado.', '3. El usuario puede confirmar la operación.'));
    writeGate(g.dodDir, '9.9', recentCompact(30), 'PASS', 'story-9-9.spec.ts', g.gatesLog, true, ['flujo sólo observa @ac-1 @ac-3']);
    return g;
  };
  let g = accion();
  r = rm.compute({ storyPath: g.storyPath, gatesLogPath: g.gatesLog, stateDir: path.join(g.ws, 'estado'), env: { TYCON_RUNTIME_MATRIX_NO_MUTATION_CHECK: '1' }, today: ANTES_DEL_CORTE });
  check('T14 RuntimeMatrix_Hatches_RetiredAfterCut @story-8.256 @ac-13 — NO_MUTATION_CHECK antes del corte: desactiva la regla',
    (r.accionNoEjercida || []).length === 0 && r.warnings.some((w) => w.includes(`se retira el ${corte}`)), JSON.stringify([r.accionNoEjercida, r.warnings]));
  g = accion();
  r = rm.compute({ storyPath: g.storyPath, gatesLogPath: g.gatesLog, stateDir: path.join(g.ws, 'estado'), env: { TYCON_RUNTIME_MATRIX_NO_MUTATION_CHECK: '1' }, today: despues });
  check('T14 RuntimeMatrix_Hatches_RetiredAfterCut @story-8.256 @ac-13 — NO_MUTATION_CHECK desde el corte: la regla mira y el aviso nombra la salida',
    (r.accionNoEjercida || []).length > 0 && r.warnings.some((w) => /@runtime-exempt\(DODRT-C8\)/.test(w)), JSON.stringify([r.accionNoEjercida, r.warnings]));
});

// ---------------------------------------------------------------- criterio con cota (@measure)
// Un criterio con un número («responde en menos de 2 s») lleva la marca `@measure(duration < 2s)`: la matriz compara lo
// que midió el humo (`duration_ms`, o un `TYCON_MEASURE` del comando) con esa cota. Fuera de la cota o sin medición, el
// criterio no sale verde. Sin marca, nada cambia.
block('Criterio con cota (@measure)', () => {
  const L = require(path.join(__dirname, 'lib', 'smoke-ledger-line.js'));
  const tsHace = (min) => new Date(Date.now() - min * 60 * 1000).toISOString().replace(/\.\d+Z$/, 'Z');
  // un taller con los criterios dados (uno por renglón numerado) y una prueba de integración por criterio
  const conCriterios = (acs, { ack = [], tests = null, cuerpo = null } = {}) => {
    const f = makeWorkspace({ ack });
    const fm = fs.readFileSync(f.storyPath, 'utf8').split('\n## Acceptance Criteria')[0];
    const filas = tests || acs.map((_, i) => `| T${i + 1} | \`FeatureTests.Caso${i + 1}\` | ${i + 1} | integration | x | y |`);
    fs.writeFileSync(f.storyPath, fm + '\n' + (cuerpo || ['', '## Acceptance Criteria', '', ...acs.map((t, i) => `${i + 1}. ${t}`), ''].join('\n')) +
      ['', '### Tests', '', '| ID | Test | AC | Nivel | Escenario | Esperado |', '|---|---|---|---|---|---|', ...filas, ''].join('\n'));
    return f;
  };
  const humo = (f, acs, o = {}) => L.append({ dodDir: f.dodDir, gatesLog: f.gatesLog, story: '9.9', acs, cmd: o.cmd || 'curl -s http://app/x',
    ts: o.ts, durationMs: o.ms, measures: o.measures, enRegistro: o.enRegistro, env: o.env });
  const calc = (f, extra = {}) => rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog, activeDir: fs.mkdtempSync(path.join(os.tmpdir(), 'cota-')), ...extra });
  const DUR = '**Given** la consulta, **Then** responde en menos de 2 s. @measure(duration < 2s)';
  const p95 = (v) => [{ name: 'p95', value: v, unit: 'ms' }];

  // T9 — Matrix_DurationOverBound_FueraDeCota (AC 7, 10, 14)
  {
    const f = conCriterios([DUR]); humo(f, [1], { ms: 3010 });
    const r = calc(f); const md = rm.renderMd(r);
    const g = conCriterios([DUR]); humo(g, [1], { ms: 1005 });
    const rg = calc(g);
    const h = conCriterios(['**Then** responde rápido. @measure(duration < 2s) @measure(p95 <= 200ms)']); humo(h, [1], { ms: 1005, measures: p95(250) });
    const rh = calc(h);
    const PANT = '**Then** el usuario ve la lista enseguida. @pantalla @measure(duration < 2s)';
    const s1 = conCriterios([PANT]); humo(s1, [1], { ms: 1005 });
    const s2 = conCriterios([PANT]); humo(s2, [1], { ms: 3010 });
    check('Matrix_DurationOverBound_FueraDeCota @story-8.260 @ac-7 @ac-10 @ac-14',
      r.perAc[1].verdict === 'FUERA-DE-COTA' && !r.green && r.fueraDeCota.includes(1) && r.pendientes.includes(1) && !r.notRun.includes(1)
        && /medido 3010 ms; la cota es < 2000 ms \(humo /.test(md)
        && rg.perAc[1].verdict === 'RUNTIME' && rg.green
        && rh.perAc[1].verdict === 'FUERA-DE-COTA' && rh.perAc[1].medida.nombre === 'p95'
        && calc(s1).perAc[1].verdict === 'SIN-EVIDENCIA' && calc(s2).perAc[1].verdict === 'FUERA-DE-COTA',
      JSON.stringify({ r: r.perAc[1], rg: rg.perAc[1].verdict, rh: rh.perAc[1].medida, s1: calc(s1).perAc[1].verdict, s2: calc(s2).perAc[1].verdict }));
  }

  // T10 — Matrix_EmittedMeasure_RuntimeOutOrMissing (AC 8)
  {
    const P = '**Then** el percentil 95 no pasa de 200 ms. @measure(p95 <= 200ms)';
    const v = (marca, o) => { const f = conCriterios([marca]); humo(f, [1], o); return calc(f).perAc[1]; };
    const a = v(P, { ms: 100, measures: p95(180) });
    const b = v(P, { ms: 100, measures: p95(250) });
    const c = v(P, { ms: 100 });
    const sinDur = [v(DUR, {}), v(DUR, { ms: null }), v(DUR, { ms: -5 })];
    check('Matrix_EmittedMeasure_RuntimeOutOrMissing @story-8.260 @ac-8',
      a.verdict === 'RUNTIME' && b.verdict === 'FUERA-DE-COTA' && c.verdict === 'SIN-MEDICION'
        && /ningún humo fresco del criterio trae la medida p95/.test(c.medida.motivo)
        && sinDur.every((x) => x.verdict === 'SIN-MEDICION' && /ningún humo fresco del criterio trae la medida duration/.test(x.medida.motivo)),
      JSON.stringify({ a: a.verdict, b: b.verdict, c: c.medida, d: sinDur.map((x) => [x.verdict, x.medida && x.medida.motivo]) }));
  }

  // T11 — Matrix_LatestFreshDecides_OthersListed_UnitTestNotCounted (AC 9)
  {
    const f = conCriterios([DUR]);
    humo(f, [1], { ms: 3010, ts: tsHace(3) }); humo(f, [1], { ms: 2500, ts: tsHace(2) }); humo(f, [1], { ms: 1005, ts: tsHace(1) });
    const r = calc(f); const md = rm.renderMd(r);
    // el de node --test (más nuevo, dentro) no cuenta para la medida, tampoco con la variable vieja
    const u = conCriterios([DUR]);
    humo(u, [1], { ms: 3010, ts: tsHace(2) }); humo(u, [1], { ms: 100, ts: tsHace(1), cmd: 'node --test x.test.js' });
    const ru = calc(u); const rl = calc(u, { env: { TYCON_RUNTIME_MATRIX_LEGACY: '1' } });
    // el simulado no cuenta, ni antes ni después del corte
    const sim = (startedAt) => {
      const s = conCriterios([DUR]);
      fs.writeFileSync(path.join(s.repo, 'probe.mjs'), "import { setupServer } from 'msw/node';\nsetupServer().listen();\n");
      humo(s, [1], { ms: 3010, ts: tsHace(2) }); humo(s, [1], { ms: 100, ts: tsHace(1), cmd: 'node probe.mjs' });
      return calc(s, startedAt ? { startedAt } : {}).perAc[1];
    };
    const simDespues = sim(null); const simAntes = sim('2000-01-01T00:00:00Z');
    // dos con el mismo ts: decide el peor, en los dos órdenes
    const mismo = (orden) => { const s = conCriterios([DUR]); const ts = tsHace(1); for (const ms of orden) humo(s, [1], { ms, ts }); return calc(s).perAc[1].verdict; };
    check('Matrix_LatestFreshDecides_OthersListed_UnitTestNotCounted @story-8.260 @ac-9',
      r.perAc[1].verdict === 'RUNTIME' && /2 de 3 fuera de cota/.test(md)
        && ru.perAc[1].verdict === 'FUERA-DE-COTA' && rl.perAc[1].verdict === 'FUERA-DE-COTA'
        && simDespues.medida.medido === 3010 && simAntes.verdict === 'FUERA-DE-COTA'
        && mismo([1005, 3010]) === 'FUERA-DE-COTA' && mismo([3010, 1005]) === 'FUERA-DE-COTA',
      JSON.stringify({ r: r.perAc[1].verdict, ru: ru.perAc[1].verdict, rl: rl.perAc[1].verdict, sd: simDespues, sa: simAntes.verdict, m1: mismo([1005, 3010]), m2: mismo([3010, 1005]) }));
  }

  // T12 — Matrix_UnreadableMark_SinMedicion (AC 11)
  {
    const a = conCriterios(['**Then** responde. @measure(p95 ~ 2)']); humo(a, [1], { ms: 100 });
    const ra = calc(a);
    const largo = conCriterios([`**Then** ${'responde bien y sin errores '.repeat(30)} @measure(duration < 2s)`]); humo(largo, [1], { ms: 3010 });
    const citada = conCriterios(['**Then** se escribe `@measure(duration < 2s)` en el criterio.']); humo(citada, [1], { ms: 3010 });
    const gh = conCriterios([], { cuerpo: ['', '## Acceptance Criteria', '', '```gherkin', 'Given la consulta', 'When se pide',
      'Then responde @measure(duration < 2s)', '```', ''].join('\n'), tests: ['| T1 | `FeatureTests.Caso1` | 1 | integration | x | y |'] });
    humo(gh, [1], { ms: 3010 });
    const sinHumo = conCriterios(['**Then** responde. @measure(p95 ~ 2)', '**Then** otro.']);
    const rs = calc(sinHumo);
    const hoy = calc(conCriterios(['**Then** responde.', '**Then** otro.']));
    check('Matrix_UnreadableMark_SinMedicion @story-8.260 @ac-11',
      ra.perAc[1].verdict === 'SIN-MEDICION' && /marca ilegible: @measure\(p95 ~ 2\)/.test(ra.perAc[1].medida.motivo)
        && ra.warnings.some((w) => /marca ilegible/.test(w))
        && calc(largo).perAc[1].verdict === 'FUERA-DE-COTA' && calc(citada).perAc[1].verdict === 'RUNTIME'
        && calc(gh).perAc[1].verdict === 'FUERA-DE-COTA'
        && rs.perAc[1].verdict === hoy.perAc[1].verdict && rs.warnings.some((w) => /marca ilegible/.test(w)),
      JSON.stringify({ a: ra.perAc[1], l: calc(largo).perAc[1].verdict, c: calc(citada).perAc[1].verdict, g: calc(gh).perAc[1].verdict, s: rs.perAc[1].verdict, h: hoy.perAc[1].verdict }));
  }

  // T13 — Matrix_MeasuredAc_DeclaredThenWaived (AC 13)
  withWaiverLog(() => {
    const DECL = (cov) => ['runtime_not_verifiable:', '  - ac: 1', '    reason: "el entorno de prueba no deja medir"', `    covered_by: ${cov}`];
    const fuera = (ack, conPrueba) => { const f = conCriterios([DUR], { ack }); humo(f, [1], { ms: 3010 }); if (conPrueba) writeTestsResult(f.advDir, '9.9', true, new Date().toISOString()); return f; };
    const r0 = calc(fuera([], true));
    const rSinPrueba = calc(fuera(DECL('TX'), false));
    const fD = fuera(DECL('T1'), true); const rD = calc(fD); const mdD = rm.renderMd(rD);
    const firmar = (f, r) => waiverLib.appendWaiver({ story: '9.9', acs: [1], matrixHash: r.hash, approvedBy: 'DevA', nowIso: new Date().toISOString(),
      declHashByAc: { 1: waiverLib.declHashFor('el entorno de prueba no deja medir', 'T1') } });
    firmar(fD, rD); const rW = calc(fD);
    const fS = conCriterios(['**Then** el p95 no pasa de 200 ms. @measure(p95 <= 200ms)'], { ack: DECL('T1') });
    humo(fS, [1], { ms: 100 }); writeTestsResult(fS.advDir, '9.9', true, new Date().toISOString());
    firmar(fS, calc(fS)); const rS = calc(fS);
    const fN = conCriterios([DUR], { ack: DECL('T1') }); writeTestsResult(fN.advDir, '9.9', true, new Date().toISOString());
    firmar(fN, calc(fN)); const rN = calc(fN);
    // una firma sobre el fuera de cota sin declarar: se ignora
    const fI = fuera([], true); const rI0 = calc(fI);
    waiverLib.appendWaiver({ story: '9.9', acs: [1], matrixHash: rI0.hash, approvedBy: 'DevA', nowIso: new Date().toISOString() });
    const rI = calc(fI);
    check('Matrix_MeasuredAc_DeclaredThenWaived @story-8.260 @ac-13',
      r0.perAc[1].verdict === 'FUERA-DE-COTA' && !r0.green
        && rSinPrueba.perAc[1].verdict === 'FUERA-DE-COTA' && rSinPrueba.warnings.some((w) => /AC#1/.test(w) && /sigue FUERA-DE-COTA/.test(w))
        && !rSinPrueba.warnings.some((w) => /AC#1/.test(w) && /NO-CORRIDO/.test(w))
        && rD.perAc[1].verdict === 'NOT-VERIFIABLE' && /declarado imposible de medir; medido 3010 ms, la cota es < 2000 ms/.test(mdD)
        && rW.perAc[1].verdict === 'WAIVED-USER' && rW.green
        && rS.perAc[1].verdict === 'WAIVED-USER' && rN.perAc[1].verdict === 'WAIVED-USER'
        && rI.perAc[1].verdict === 'FUERA-DE-COTA'
        && /se mide de nuevo/.test(rm.renderMd(r0)) && /se cambia el criterio/.test(rm.renderMd(r0)) && /lo firma una persona/.test(rm.renderMd(r0)),
      JSON.stringify({ r0: r0.perAc[1].verdict, sp: rSinPrueba.perAc[1].verdict, d: rD.perAc[1].verdict, w: rW.perAc[1].verdict, s: rS.perAc[1].verdict, n: rN.perAc[1].verdict, i: rI.perAc[1].verdict }));
  });

  // T14 — Matrix_NoRuntime_KeepsVerdict_AddsMeasureNote (AC 14)
  {
    const f = conCriterios([DUR, '**Then** responde.']);
    writeTestsResult(f.advDir, '9.9', true, new Date().toISOString());
    humo(f, [1, 2], { ms: 100, cmd: 'node --test x.test.js' });
    const r = calc(f);
    const p = conCriterios(['**When** el usuario crea el pedido, **Then** queda guardado en menos de 2 s. @measure(duration < 2s)']);
    humo(p, [1], { ms: 3010, cmd: 'curl -s http://app/pedidos' });
    const rp = calc(p);
    check('Matrix_NoRuntime_KeepsVerdict_AddsMeasureNote @story-8.260 @ac-14',
      r.perAc[1].verdict === r.perAc[2].verdict && /además pide la medida duration/.test(rm.renderMd(r))
        && rp.perAc[1].verdict === 'FUERA-DE-COTA',
      JSON.stringify({ v1: r.perAc[1].verdict, v2: r.perAc[2].verdict, p: rp.perAc[1].verdict }));
  }

  // T15 — Matrix_EditedDurationInLedger_NotCounted (AC 15)
  {
    const editado = (o) => { const f = conCriterios([o.marca || DUR, '**Then** responde.']); humo(f, [1, 2], o); return calc(f); };
    const a = editado({ ms: 3010, enRegistro: { duration_ms: 1005 } });
    const b = editado({ ms: 1005, enRegistro: { duration_ms: 100 } });
    const c = editado({ marca: '**Then** p95 bajo. @measure(p95 <= 200ms)', ms: 10, measures: p95(1800), enRegistro: { measures: p95(180) } });
    const f = conCriterios([DUR]);
    humo(f, [1], { ms: 3010, ts: tsHace(2) }); humo(f, [1], { ms: 3010, ts: tsHace(1), enRegistro: { duration_ms: 1005 } });
    const d = calc(f);
    const noConf = (r) => r.perAc[1].verdict === 'SIN-MEDICION' && /no confirmada por el espejo/.test(r.perAc[1].medida.motivo);
    check('Matrix_EditedDurationInLedger_NotCounted @story-8.260 @ac-15',
      noConf(a) && noConf(b) && noConf(c) && a.perAc[2].verdict === 'RUNTIME'
        && d.perAc[1].verdict === 'FUERA-DE-COTA' && /no confirmada por el espejo/.test(rm.renderMd(d)),
      JSON.stringify({ a: a.perAc[1], b: b.perAc[1].verdict, c: c.perAc[1].verdict, a2: a.perAc[2].verdict, d: d.perAc[1] }));
  }

  // T16 — Matrix_Report_SaysOneRunNotLoad (AC 16)
  {
    const f = conCriterios([DUR]); humo(f, [1], { ms: 1005, env: { os: 'darwin', node: 'v22', tool: 'claude' } });
    const md = rm.renderMd(calc(f));
    const RAIZ = path.join(__dirname, '..', '..', '..', '..');
    const dod = fs.readFileSync(path.join(RAIZ, 'guides', 'definition-of-done.md'), 'utf8');
    const sf = fs.readFileSync(path.join(RAIZ, 'story-format.md'), 'utf8');
    const dice = (t) => /no es una prueba de carga/i.test(t) && /servidor de CI/.test(t) && /TYCON_MEASURE/.test(t) && /lo que el comando dice/.test(t);
    check('Matrix_Report_SaysOneRunNotLoad @story-8.260 @ac-16',
      /una corrida en darwin \(claude\), \d{4}-\d{2}-\d{2}; no es una prueba de carga ni dice nada de producción/.test(md) && dice(dod) && dice(sf),
      md.split('\n').find((l) => l.startsWith('| #1')));
  }

  // T18 — Matrix_HashSameWithoutMarks_WaiverStillApplies (AC 19)
  withWaiverLog(() => {
    const DECL = ['runtime_not_verifiable:', '  - ac: 2', '    reason: "esquema, no observable"', '    covered_by: T2'];
    // el mismo sello en todos: el hash nombra la evidencia por su sello
    const TS = tsHace(1);
    const armar = (ac1, conMedidas) => {
      const f = conCriterios([ac1, '**Then** el esquema queda.'], { ack: DECL });
      writeTestsResult(f.advDir, '9.9', true, new Date().toISOString());
      humo(f, [1], conMedidas ? { ms: 1005, measures: p95(10), ts: TS } : { ts: TS });
      return f;
    };
    const sinMarca = '**Then** responde.';
    const h0 = calc(armar(sinMarca, false)).hash;
    const fM = armar(sinMarca, true); const rM = calc(fM);
    // una firma anclada a la declaración (la de hoy) y una vieja, anclada sólo al hash
    waiverLib.appendWaiver({ story: '9.9', acs: [2], matrixHash: rM.hash, approvedBy: 'DevA', nowIso: new Date().toISOString(),
      declHashByAc: { 2: waiverLib.declHashFor('esquema, no observable', 'T2') } });
    const decl = () => calc(fM).perAc[2].verdict;
    const okDecl = decl() === 'WAIVED-USER';
    const cumple = (() => { const f = armar(`${sinMarca} @measure(duration < 2s)`, true); return calc(f).hash; })();
    const fNo = armar(`${sinMarca} @measure(duration < 1s)`, true); const rNo = calc(fNo);
    // la vieja, sólo por hash: en otro registro, para ver que deja de aplicar cuando el hash cambia
    const viejaVale = withWaiverLog(() => {
      waiverLib.appendWaiver({ story: '9.9', acs: [2], matrixHash: rM.hash, approvedBy: 'DevA', nowIso: new Date().toISOString() });
      return [calc(fM).perAc[2].verdict, calc(fNo).perAc[2].verdict];
    });
    check('Matrix_HashSameWithoutMarks_WaiverStillApplies @story-8.260 @ac-19',
      h0 === rM.hash && okDecl && cumple === rM.hash && rNo.hash !== rM.hash && rNo.perAc[2].verdict === 'WAIVED-USER'
        && viejaVale[0] === 'WAIVED-USER' && viejaVale[1] === 'NOT-VERIFIABLE',
      JSON.stringify({ h0, hM: rM.hash, cumple, hNo: rNo.hash, okDecl, no2: rNo.perAc[2].verdict, viejaVale }));
  });

  // T35 — Matrix_SameTs_WorstReportedAnyOrder (AC 9): con el mismo sello se informa el peor, en cualquier orden
  {
    const mismo = (orden, marca = DUR) => { const f = conCriterios([marca]); const ts = tsHace(1); for (const ms of orden) humo(f, [1], { ms, ts }); return calc(f).perAc[1]; };
    const a = mismo([2500, 3010]); const b = mismo([3010, 2500]);
    // con `>`, el peor es el más chico; y si todos cumplen, también se informa el mismo en los dos órdenes
    const MIN = '**Then** tarda al menos 2 s. @measure(duration > 2s)';
    const c = mismo([1500, 1000], MIN); const d = mismo([1000, 1500], MIN);
    const e = mismo([1005, 1500]); const g = mismo([1500, 1005]);
    check('Matrix_SameTs_WorstReportedAnyOrder @story-8.260 @ac-9',
      a.verdict === 'FUERA-DE-COTA' && a.medida.medido === 3010 && b.medida.medido === 3010
        && c.medida.medido === 1000 && d.medida.medido === 1000
        && e.verdict === 'RUNTIME' && e.medida.medido === 1500 && g.medida.medido === 1500,
      JSON.stringify([a.medida, b.medida, c.medida, d.medida, e.medida, g.medida]));
  }

  // T19 — Matrix_OldLinesAndUnmarkedAcs_Unchanged (AC 20): renglones sin duración y criterios sin marca no ganan campos
  {
    const f = conCriterios(['**Then** responde.', '**Then** otro.']);
    humo(f, [1]); humo(f, [2], { ms: 1005, measures: p95(10) });
    const r = calc(f);
    check('Matrix_OldLinesAndUnmarkedAcs_Unchanged @story-8.260 @ac-20',
      r.perAc[1].verdict === 'RUNTIME' && r.perAc[2].verdict === 'RUNTIME' && !('medida' in r.perAc[1]) && !('medida' in r.perAc[2])
        && !/FUERA-DE-COTA|SIN-MEDICION|cota/.test(rm.renderMd(r)),
      JSON.stringify(r.perAc));
  }
});

// ---------------------------------------------------------------- la regla de la entrada a main (historia 8.310)
// Estas necesitan git de verdad: un repo con su origin/main, ramas y fusiones de pedido.
block('La regla de la entrada a main (historia 8.310)', () => {
  const { execFileSync, spawnSync } = require('child_process');
  const ledgerLine = require(path.join(__dirname, 'lib', 'smoke-ledger-line.js'));
  const BASE = Math.floor(Date.now() / 1000) - 12 * 3600;

  function labEntrada({ iniciales = {}, declarados, acs = [1, 2], pipelines = [], filas, frente = [] } = {}) {
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'rmx-entrada-'));
    const repo = path.join(fs.realpathSync(ws), 'Proj');
    fs.mkdirSync(repo);
    const gatesLog = path.join(ws, 'gates.log');
    const dod = path.join(repo, '.advisors', 'dod-runtime');
    const git = (args, t) => execFileSync('git', ['-c', 'user.name=Lab', '-c', 'user.email=l@example.invalid', '-c', 'commit.gpgsign=false', ...args],
      { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...(t ? { GIT_COMMITTER_DATE: `${t} +0000`, GIT_AUTHOR_DATE: `${t} +0000` } : {}) } }).trim();
    const escribir = (rel, texto) => { const a = path.join(repo, rel); fs.mkdirSync(path.dirname(a), { recursive: true }); fs.writeFileSync(a, texto); return a; };
    const tabla = filas || [`| T1 | \`FeatureTests.Caso\` | ${acs.join(',')} | integration | x | y |`];
    const historia = ['---', 'story: 9.9', 'status: in-progress', ...(pipelines.length ? ['pipelines:', ...pipelines] : []), 'files_to_modify:',
      ...declarados.map((d) => `  - ${d}`), ...frente, '---', '', '## Acceptance Criteria', '',
      ...acs.map((n) => `${n}. **Given** algo ${n}, **When** pasa, **Then** resultado ${n}.`), '',
      '### Tests', '', '| ID | Test | AC | Nivel | Escenario | Esperado |', '|---|---|---|---|---|---|', ...tabla, ''].join('\n');
    const storyPath = escribir('specs/stories/9-9-lab.md', historia);
    for (const [rel, texto] of Object.entries(iniciales)) escribir(rel, texto);
    git(['init', '-q', '-b', 'main']);
    const guardar = (mensaje, t) => { git(['add', '-A']); git(['commit', '-q', '-m', mensaje], t); return git(['rev-parse', '--short', 'HEAD']); };
    guardar('inicio', BASE);
    git(['update-ref', 'refs/remotes/origin/main', 'refs/heads/main']);
    const L = {
      ws, repo, dod, gatesLog, storyPath, git, escribir, guardar,
      rama(nombre, cambios, t, mensaje = 'cambio', desde = 'main') {
        git(['switch', '-q', '-C', nombre, desde]);
        for (const [rel, texto] of Object.entries(cambios)) escribir(rel, texto);
        return guardar(mensaje, t);
      },
      humo(ids, t, extra = {}) {
        const ts = new Date(t * 1000).toISOString().replace(/\.\d+Z$/, 'Z');
        const r = ledgerLine.append({ dodDir: dod, gatesLog, story: '9.9', acs: ids, ts });
        if (Object.keys(extra).length) {
          const f = path.join(dod, '9.9-smoke-ledger.jsonl');
          const lineas = fs.readFileSync(f, 'utf8').trim().split('\n');
          lineas[lineas.length - 1] = JSON.stringify({ ...JSON.parse(lineas[lineas.length - 1]), ...extra });
          fs.writeFileSync(f, `${lineas.join('\n')}\n`);
        }
        return r;
      },
      fusion(rama, numero, t) {
        git(['switch', '-q', 'main']);
        git(['merge', '-q', '--no-ff', '-m', `Merge pull request #${numero} from org/${rama}`, rama], t);
        git(['update-ref', 'refs/remotes/origin/main', 'refs/heads/main']);
        return git(['rev-parse', '--short', 'HEAD']);
      },
      // la rama de la historia: cambia su código, corre el humo, guarda la evidencia y entra por el pedido 1
      entra(cambios, ids) {
        L.rama('wt/Uno', cambios, BASE + 100);
        L.humo(ids, BASE + 150);
        L.guardar('evidencia', BASE + 200);
        return L.fusion('wt/Uno', 1, BASE + 300);
      },
      otra(cambios, numero, t, mensaje) { L.rama(`wt/Otra${numero}`, cambios, t - 50, mensaje); return L.fusion(`wt/Otra${numero}`, numero, t); },
      calc: () => rm.compute({ storyPath, gatesLogPath: gatesLog, testsResults: [] }),
    };
    return L;
  }
  const veredicto = (r, n) => r.perAc[n] && r.perAc[n].verdict;
  const avisos = (r) => r.warnings.join('\n');
  const SIMPLE = { iniciales: { 'src/a.js': '// a0\n' }, declarados: ['src/a.js'] };

  // T5: el aviso nombra la entrada y separa las fusiones de otra historia de las que no se sabe de quién son
  {
    const L = labEntrada(SIMPLE);
    const entrada = L.entra({ 'src/a.js': '// a1\n' }, [1, 2]);
    const ajena = L.otra({ 'src/a.js': '// a2\n' }, 2, BASE + 400);
    const nadie = L.otra({ 'src/a.js': '// a3\n' }, 3, BASE + 500);
    L.escribir('.advisors/dod-runtime/9.8-pedidos.jsonl', `${JSON.stringify({ historia: '9.8', clave: '9.8', repo: 'Proj', pedido: 2, ts: 'x' })}\n{ roto\n`);
    const r = L.calc();
    const a = avisos(r);
    check('Matriz_Entrada_AvisoNombraEntradaYFusiones @story-8.310 @ac-5',
      veredicto(r, 1) === 'RUNTIME' && a.includes(entrada) && new RegExp(`otra historia[^\\n]*${ajena}[^\\n]*9\\.8`).test(a)
        && new RegExp(`sin historia conocida[^\\n]*${nadie}`).test(a) && /9\.8-pedidos\.jsonl/.test(a), a);
  }

  // T1d: un .json declarado no se juzga ni habilita; una prueba que entró tampoco habilita
  {
    const base = { iniciales: { 'src/a.js': '// a0\n', 'config/x.json': '{"v":0}\n', 'tests/a.test.js': '// a\n' }, declarados: ['src/a.js', 'config/x.json', 'tests/a.test.js'], acs: [1] };
    const L1 = labEntrada(base);
    L1.rama('wt/Uno', { 'src/a.js': '// a1\n', 'config/x.json': '{"v":1}\n' }, BASE + 100);
    L1.humo([1], BASE + 150);
    L1.guardar('evidencia', BASE + 200);
    L1.otra({ 'config/x.json': '{"v":9}\n' }, 5, BASE + 250);
    L1.git(['merge', '-q', '-X', 'theirs', '--no-ff', '-m', 'Merge pull request #1 from org/wt/Uno', 'wt/Uno'], BASE + 300);
    L1.git(['update-ref', 'refs/remotes/origin/main', 'refs/heads/main']);
    L1.otra({ 'src/a.js': '// a2\n' }, 6, BASE + 400);
    const L2 = labEntrada(base);
    L2.entra({ 'config/x.json': '{"v":1}\n' }, [1]);
    L2.otra({ 'src/a.js': '// a2\n' }, 6, BASE + 400);
    const L3 = labEntrada(base);
    L3.entra({ 'tests/a.test.js': '// a1\n' }, [1]);
    L3.otra({ 'src/a.js': '// a2\n' }, 6, BASE + 400);
    const v = [L1, L2, L3].map((L) => veredicto(L.calc(), 1));
    check('Matriz_JsonDeclarado_NoSeJuzgaNiHabilita @story-8.310 @ac-1', v[0] === 'RUNTIME' && v[1] !== 'RUNTIME' && v[2] !== 'RUNTIME', JSON.stringify(v));
  }

  // T4: lo que es sólo de otra tanda no vence el humo, aunque lo cambie la propia historia
  {
    const L = labEntrada({
      iniciales: { 'src/a.js': '// a0\n', 'src/b.js': '// b0\n', 'tests/b.test.js': "// @story-9.9 @ac-2\nrequire('../src/ayuda.js');\n", 'src/ayuda.js': '// h\n' },
      declarados: ['src/a.js', 'src/b.js', 'tests/b.test.js'],
      pipelines: ['  - name: A-uno', '    status: done', '    acs: [1]', '    files:', '      - src/a.js', '  - name: B-dos', '    status: done', '    acs_pending: [2]', '    files:', '      - src/b.js', '      - tests/b.test.js'],
    });
    L.entra({ 'src/a.js': '// a1\n' }, [1]);
    L.otra({ 'src/a.js': '// a2\n' }, 2, BASE + 400);
    L.otra({ 'src/b.js': '// b1\n', 'tests/b.test.js': "// @story-9.9 @ac-2 cambiada\nrequire('../src/ayuda.js');\n", 'src/ayuda.js': '// h2\n' }, 3, BASE + 500, 'fix(9.9 B): lo de la tanda B');
    const r = L.calc();
    check('Matriz_Tandas_ArchivoDeOtraTanda_NoVence @story-8.310 @ac-4', veredicto(r, 1) === 'RUNTIME', `${JSON.stringify(r.perAc[1])} ${avisos(r)}`);
  }

  // T10b: lo que carga una prueba: un cambio ajeno no vence, uno propio vence sus criterios, y sin código que entró no hay regla
  {
    const base = { iniciales: { 'src/a.js': '// a0\n', 'src/ayuda.js': '// h0\n', 'tests/a.test.js': "// x @story-9.9 @ac-1\nrequire('../src/ayuda.js');\n" }, declarados: ['src/a.js', 'tests/a.test.js'] };
    const ajeno = labEntrada(base);
    ajeno.entra({ 'src/a.js': '// a1\n' }, [1, 2]);
    ajeno.otra({ 'src/ayuda.js': '// h1\n' }, 2, BASE + 400);
    ajeno.otra({ 'src/a.js': '// a2\n' }, 3, BASE + 500);
    const rA = ajeno.calc();
    const propio = labEntrada(base);
    propio.entra({ 'src/a.js': '// a1\n' }, [1, 2]);
    propio.otra({ 'src/ayuda.js': '// h1\n' }, 2, BASE + 400, 'fix(9.9): la ayuda');
    propio.otra({ 'src/a.js': '// a2\n' }, 3, BASE + 500);
    const rP = propio.calc();
    const sinCodigo = labEntrada(base);
    sinCodigo.entra({ 'tests/a.test.js': "// y @story-9.9 @ac-1\nrequire('../src/ayuda.js');\n" }, [1, 2]);
    sinCodigo.otra({ 'src/ayuda.js': '// h1\n' }, 2, BASE + 400);
    const rS = sinCodigo.calc();
    check('Matriz_CargadoCambiado_HumoPorEntrada_SigueContando @story-8.310 @ac-10',
      veredicto(rA, 1) === 'RUNTIME' && veredicto(rA, 2) === 'RUNTIME' && veredicto(rP, 1) !== 'RUNTIME' && veredicto(rP, 2) === 'RUNTIME' && veredicto(rS, 1) !== 'RUNTIME',
      JSON.stringify([veredicto(rA, 1), veredicto(rA, 2), veredicto(rP, 1), veredicto(rP, 2), veredicto(rS, 1)]));
  }

  // T11: dos humos verdes del mismo criterio con guion distinto avisan, sin cambiar el veredicto
  {
    const caso = (primero, segundo) => {
      const L = labEntrada(SIMPLE);
      L.humo([1, 2], BASE + 100, primero);
      L.humo([1, 2], BASE + 200, segundo);
      L.guardar('evidencia', BASE + 300);
      L.git(['update-ref', 'refs/remotes/origin/main', 'refs/heads/main']);
      return L.calc();
    };
    const a = { script: '.advisors/dod-runtime/9.9-x.js', script_sha: 'a'.repeat(64) };
    const b = { script: '.advisors/dod-runtime/9.9-x.js', script_sha: 'b'.repeat(64) };
    const dis = caso(a, b);
    const sinUno = caso({}, b);
    const sinDos = caso({}, {});
    const avisa = (r) => /guion/.test(avisos(r)) && /una persona/.test(avisos(r)) && /AC#1/.test(avisos(r));
    check('Matriz_GuionDistinto_AvisaSinCambiarVeredicto @story-8.310 @ac-11',
      avisa(dis) && avisa(sinUno) && !/guion distinto/.test(avisos(sinDos)) && [dis, sinUno, sinDos].every((r) => veredicto(r, 1) === 'RUNTIME'), `${avisos(dis)} | ${avisos(sinUno)}`);
  }

  // T11c (T-906): la decisión «es la misma prueba» anotada con su motivo apaga el aviso de ESE cambio de guion; otro
  // criterio, u otro par de guiones, sigue avisando. El aviso dice con qué comando se anota
  {
    const same = require(path.join(__dirname, '..', 'lib', 'same-test.js'));
    const a = { script: '.advisors/dod-runtime/9.9-x.js', script_sha: 'a'.repeat(64) };
    const b = { script: '.advisors/dod-runtime/9.9-x.js', script_sha: 'b'.repeat(64) };
    const caso = (decidir) => {
      const L = labEntrada(SIMPLE);
      L.humo([1, 2], BASE + 100, a);
      L.humo([1, 2], BASE + 200, b);
      L.guardar('evidencia', BASE + 300);
      L.git(['update-ref', 'refs/remotes/origin/main', 'refs/heads/main']);
      if (decidir) decidir(L.repo);
      return L.calc();
    };
    const sinDecidir = caso(null);
    const decidido = caso((repo) => same.anotar(repo, { story: '9.9', ac: 1, from: 'a'.repeat(12), to: 'b'.repeat(12), reason: 'el guion sólo cambió un comentario', by: 'coordinadora' }));
    const alReves = caso((repo) => same.anotar(repo, { story: '9.9', ac: 1, from: 'b'.repeat(12), to: 'a'.repeat(12), reason: 'x', by: 'dev' }));
    const otraHistoria = caso((repo) => same.anotar(repo, { story: '9.8', ac: 1, from: 'a'.repeat(12), to: 'b'.repeat(12), reason: 'x', by: 'dev' }));
    const ac1 = (r) => /AC#1: dos humos verdes con guion distinto/.test(avisos(r));
    const ac2 = (r) => /AC#2: dos humos verdes con guion distinto/.test(avisos(r));
    check('Matriz_GuionDistinto_DecisionAnotada_ApagaElAviso @fix-T-906',
      ac1(sinDecidir) && /same-test\.js .* --ac 1 --from a{12} --to b{12} --reason/.test(avisos(sinDecidir))
        && !ac1(decidido) && ac2(decidido) && ac1(alReves) && ac1(otraHistoria) && veredicto(decidido, 1) === 'RUNTIME',
      `${avisos(sinDecidir)} | ${avisos(decidido)}`);
  }

  // T11b: un humo corrido después de la entrada no usa la regla
  {
    const L = labEntrada(SIMPLE);
    L.rama('wt/Uno', { 'src/a.js': '// a1\n' }, BASE + 100);
    L.fusion('wt/Uno', 1, BASE + 200);
    L.humo([1, 2], BASE + 300);
    L.guardar('evidencia', BASE + 350);
    L.git(['update-ref', 'refs/remotes/origin/main', 'refs/heads/main']);
    L.otra({ 'src/a.js': '// a2\n' }, 2, BASE + 400);
    const r = L.calc();
    check('Matriz_HumoPosteriorALaEntrada_NoLaUsa @story-8.310 @ac-11', veredicto(r, 1) !== 'RUNTIME', JSON.stringify(r.perAc[1]));
  }

  // T12: la matriz no toca la historia, y lo roto lo sigue contando el aviso de la noche
  {
    const L = labEntrada(SIMPLE);
    L.entra({ 'src/a.js': '// a1\n' }, [1, 2]);
    L.otra({ 'src/a.js': '// a2\n' }, 2, BASE + 400);
    const antes = fs.readFileSync(L.storyPath, 'utf8');
    const r = L.calc();
    // el aviso de la suite roja con lo que entró desde su última noche verde: se corre la prueba que lo mide. Sin
    // NODE_TEST_CONTEXT: corrida esta suite bajo `node --test` (la T18 de evidence-vs-commit), el hijo lo heredaría y no
    // correría ningún archivo («run() is being called recursively»)
    const envNoche = { ...process.env, HOME: fs.mkdtempSync(path.join(os.tmpdir(), 'rmx-noche-')) };
    delete envNoche.NODE_TEST_CONTEXT;
    const noche = spawnSync(process.execPath, ['--test', '--test-name-pattern=SuitesRed_NamesThePullRequestsSinceItsLastGreenNight',
      path.join(__dirname, '..', '..', '..', '..', 'scripts', 'tests', 'night-notices.test.js')], { encoding: 'utf8', env: envNoche });
    const avisoMedido = noche.status === 0 && /# pass 1|ℹ pass 1/.test(noche.stdout) && !/# fail [1-9]|ℹ fail [1-9]/.test(noche.stdout);
    check('Entrada_CambioAjenoConSuiteEnRojo_NoTocaLaHistoria @story-8.310 @ac-12',
      fs.readFileSync(L.storyPath, 'utf8') === antes && veredicto(r, 1) === 'RUNTIME' && avisoMedido, noche.stdout.slice(-400) + noche.stderr.slice(-400));
  }

  // T13: lo sensible sin prueba de noche no cuenta por la entrada, ni con un humo ni con un portón E2E
  {
    const sensible = 'skills/tycon-pipeline/scripts/marker.js';
    const nocturnas = JSON.stringify({ diarias: [{ raiz: 'arnes', ruta: 'tests/n.test.js' }], semanales: [] });
    const iniciales = { [sensible]: '// m0\n', 'scripts/tests/suites.json': nocturnas, 'scripts/tests/n.test.js': "test('N @story-9.9 @ac-1', f);\n" };
    const L = labEntrada({ iniciales, declarados: [sensible, 'scripts/tests/n.test.js'] });
    L.entra({ [sensible]: '// m1\n' }, [1, 2]);
    L.otra({ [sensible]: '// m2\n' }, 2, BASE + 400);
    const r = L.calc();
    const G = labEntrada({ iniciales, declarados: [sensible], filas: ['| E1 | `story-9-9.spec.ts::flujo` | 1 | e2e | x | y |', '| E2 | `story-9-9.spec.ts::otro` | 2 | e2e | x | y |'] });
    G.rama('wt/Uno', { [sensible]: '// m1\n' }, BASE + 100);
    const ms = (BASE + 150) * 1000;
    const compacto = new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
    G.escribir(`.advisors/dod-runtime/9.9-e2e-gate-${compacto}.md`, ['# Gate', '**Spec filter**: story-9-9.spec.ts', '```', 'verdict=PASS', '```', '- skipped: 0', ''].join('\n'));
    fs.appendFileSync(G.gatesLog, `${JSON.stringify({ ts: new Date(ms).toISOString(), check: 'dod', status: 'green', provenance: 'run-check', cmd: 'bash e2e-gate.sh /fe 9.9 /dir story-9-9.spec.ts', exit: 0 })}\n`);
    G.guardar('evidencia', BASE + 200);
    G.fusion('wt/Uno', 1, BASE + 300);
    G.otra({ [sensible]: '// m2\n' }, 2, BASE + 400);
    const rG = G.calc();
    check('Matriz_Sensible_SinPruebaDeNoche_NoCuenta @story-8.310 @ac-13',
      veredicto(r, 1) === 'RUNTIME' && veredicto(r, 2) !== 'RUNTIME' && /AC#2[^\n]*prueba que corra de noche/.test(avisos(r))
        && veredicto(rG, 1) !== 'RUNTIME' && veredicto(rG, 2) !== 'RUNTIME' && /prueba que corra de noche/.test(avisos(rG)),
      `${JSON.stringify([veredicto(r, 1), veredicto(r, 2), veredicto(rG, 1), veredicto(rG, 2)])} ${avisos(r)} ${avisos(rG)}`);
  }

  // T13b: también es sensible lo que carga un archivo de firmas, un .json de la lista, y lo que no se puede leer
  {
    const noche = require(path.join(__dirname, '..', 'lib', 'nightly-coverage.js'));
    const carga = labEntrada({ iniciales: { 'src/x.js': "require('./owner-window.js');\n// x0\n" }, declarados: ['src/x.js'] });
    carga.entra({ 'src/x.js': "require('./owner-window.js');\n// x1\n" }, [1, 2]);
    carga.otra({ 'src/x.js': "require('./owner-window.js');\n// x2\n" }, 2, BASE + 400);
    const lista = labEntrada({ iniciales: { 'src/x.js': '// x0\n', 'scripts/setup/hooks-list.json': '{}\n' }, declarados: ['src/x.js', 'scripts/setup/hooks-list.json'] });
    lista.entra({ 'src/x.js': '// x1\n' }, [1, 2]);
    lista.otra({ 'src/x.js': '// x2\n' }, 2, BASE + 400);
    // el control: la misma forma sin lo sensible cuenta, así que el rojo de arriba es por la prueba de noche
    const control = labEntrada({ iniciales: { 'src/x.js': '// x0\n' }, declarados: ['src/x.js'] });
    control.entra({ 'src/x.js': '// x1\n' }, [1, 2]);
    control.otra({ 'src/x.js': '// x2\n' }, 2, BASE + 400);
    const porNoche = (r) => veredicto(r, 1) !== 'RUNTIME' && /AC#1[^\n]*prueba que corra de noche/.test(avisos(r));
    check('Matriz_CargaUnArchivoDeFirmas_EsSensible @story-8.310 @ac-13',
      porNoche(carga.calc()) && porNoche(lista.calc()) && veredicto(control.calc(), 1) === 'RUNTIME'
        && noche.historiaSensible({ declarados: ['src/x.js'], codigo: ['/no/existe/x.js'] }) === true
        && noche.historiaSensible({ declarados: ['src/x.js'], codigo: [] }) === false);
  }

  // T16: lo que sólo se probó en vivo se acepta, y el riesgo queda escrito
  {
    const L = labEntrada(SIMPLE);
    L.entra({ 'src/a.js': '// a1\n' }, [1, 2]);
    const nadie = L.otra({ 'src/a.js': '// a2\n' }, 2, BASE + 400);
    const r = L.calc();
    const md = rm.renderMd(r);
    const limpio = labEntrada(SIMPLE);
    limpio.humo([1, 2], BASE + 100);
    limpio.guardar('evidencia', BASE + 200);
    check('Matriz_SoloEnVivo_RiesgoEscrito @story-8.310 @ac-16',
      veredicto(r, 1) === 'RUNTIME' && md.includes('Aceptado sin cobertura posterior') && md.includes('si otra historia lo rompe, ninguna prueba de noche lo va a avisar')
        && md.includes(nadie) && /pudieron ser de esta misma historia/.test(md) && !rm.renderMd(limpio.calc()).includes('Aceptado sin cobertura posterior'), md.slice(0, 600));
  }

  // El aviso nombra todas las fusiones del código declarado; sólo lo que cargan las pruebas se resume
  {
    const L = labEntrada(SIMPLE);
    L.entra({ 'src/a.js': '// a1\n' }, [1, 2]);
    const cortos = [];
    for (let i = 0; i < 7; i++) cortos.push(L.otra({ 'src/a.js': `// a${i + 2}\n` }, 2 + i, BASE + 400 + i * 100));
    const a = avisos(L.calc());
    const C = labEntrada({ iniciales: { 'src/a.js': '// a0\n', 'src/ayuda.js': '// h0\n', 'tests/a.test.js': "// x @story-9.9 @ac-1\nrequire('../src/ayuda.js');\n" }, declarados: ['src/a.js', 'tests/a.test.js'] });
    C.entra({ 'src/a.js': '// a1\n' }, [1, 2]);
    for (let i = 0; i < 7; i++) C.otra({ 'src/ayuda.js': `// h${i + 1}\n` }, 2 + i, BASE + 400 + i * 100);
    C.otra({ 'src/a.js': '// a2\n' }, 20, BASE + 1200);
    const ac = avisos(C.calc());
    check('Matriz_Entrada_CodigoDeclarado_NombraTodasLasFusiones @story-8.310 @ac-5',
      cortos.every((c) => a.includes(c)) && !/y \d+ más/.test(a) && /src\/ayuda\.js[^\n]*y 2 más/.test(ac), `${a}\n${ac}`);
  }

  // Un portón E2E que cuenta por su entrada pone en el riesgo sólo los criterios que cubre
  {
    const G = labEntrada({ iniciales: { 'src/a.js': '// a0\n' }, declarados: ['src/a.js'], filas: ['| E1 | `story-9-9.spec.ts::flujo` | 1 | e2e | x | y |'] });
    G.rama('wt/Uno', { 'src/a.js': '// a1\n' }, BASE + 100);
    const ms = (BASE + 150) * 1000;
    const compacto = new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
    G.escribir(`.advisors/dod-runtime/9.9-e2e-gate-${compacto}.md`, ['# Gate', '**Spec filter**: story-9-9.spec.ts', '```', 'verdict=PASS', '```', '- skipped: 0', ''].join('\n'));
    fs.appendFileSync(G.gatesLog, `${JSON.stringify({ ts: new Date(ms).toISOString(), check: 'dod', status: 'green', provenance: 'run-check', cmd: 'bash e2e-gate.sh /fe 9.9 /dir story-9-9.spec.ts', exit: 0 })}\n`);
    G.guardar('evidencia', BASE + 200);
    G.fusion('wt/Uno', 1, BASE + 300);
    G.otra({ 'src/a.js': '// a2\n' }, 2, BASE + 400);
    const r = G.calc();
    const riesgo = (r.aceptadoSinCobertura || []).map((x) => x.ac);
    check('Matriz_PortonPorEntrada_RiesgoSoloDeLoQueCubre @story-8.310 @ac-16',
      veredicto(r, 1) === 'RUNTIME' && veredicto(r, 2) !== 'RUNTIME' && riesgo.includes(1) && !riesgo.includes(2), JSON.stringify([veredicto(r, 1), veredicto(r, 2), riesgo]));
  }

  // Un humo que hoy cuenta y tiene un criterio vencido no pierde los demás en una historia sensible
  {
    const sensible = 'skills/tycon-pipeline/scripts/marker.js';
    const L = labEntrada({ iniciales: { [sensible]: '// m0\n', 'tests/a.test.js': '// @story-9.9 @ac-1\n' }, declarados: [sensible, 'tests/a.test.js'] });
    L.entra({ [sensible]: '// m1\n' }, [1, 2]);
    L.rama('story/9.9-prueba', { 'tests/a.test.js': '// @story-9.9 @ac-1 corregida\n' }, BASE + 350);
    L.fusion('story/9.9-prueba', 2, BASE + 400);
    const r = L.calc();
    check('Matriz_HumoQueHoyCuenta_ConUnCriterioVencido_NoPierdeLosDemas @story-8.310 @ac-13',
      veredicto(r, 1) !== 'RUNTIME' && veredicto(r, 2) === 'RUNTIME', `${JSON.stringify([veredicto(r, 1), veredicto(r, 2)])} ${avisos(r)}`);
  }

  // También es sensible una historia que borra un archivo de la lista, que lo nombra desde la carpeta de arriba o que
  // declara un archivo que no se puede leer
  {
    const caso = (opciones) => {
      const L = labEntrada(opciones);
      L.entra({ 'src/a.js': '// a1\n' }, [1, 2]);
      L.otra({ 'src/a.js': '// a2\n' }, 2, BASE + 400);
      return veredicto(L.calc(), 1);
    };
    const borra = caso({ ...SIMPLE, frente: ['files_to_delete:', '  - scripts/lib/notify.js'] });
    const desdeArriba = caso({ iniciales: { 'src/a.js': '// a0\n', 'skills/tycon-pipeline/scripts/marker.js': '// m\n' }, declarados: ['src/a.js', 'Proj/skills/tycon-pipeline/scripts/marker.js'] });
    const falta = caso({ ...SIMPLE, declarados: ['src/a.js', 'src/falta.js'] });
    const comun = caso(SIMPLE);
    check('Matriz_BorraONombraDesdeArribaOFalta_EsSensible @story-8.310 @ac-13',
      borra !== 'RUNTIME' && desdeArriba !== 'RUNTIME' && falta !== 'RUNTIME' && comun === 'RUNTIME', JSON.stringify({ borra, desdeArriba, falta, comun }));
  }
});

// ---------------------------------------------------------------- el portón cuenta para un criterio sólo por su @ac
// Una fila de navegador de la tabla nombra el spec del portón: si el portón corrió, la fila valía para todos sus
// criterios aunque la prueba que corrió fuera otra. Con los títulos de lo que pasó, cuenta sólo para el criterio que
// alguno nombra con su @ac exacto: `@ac-1` no es `@ac-10`, y el nombre parecido de otra prueba no cubre nada.
block('El portón cuenta para un criterio sólo por su @ac', () => {
  const r = (titulos) => {
    const g = makeWorkspace();
    writeGate(g.dodDir, '9.9', recentCompact(5), 'PASS', 'story-9-9.spec.ts', g.gatesLog, true, titulos);
    return rm.compute({ storyPath: g.storyPath, gatesLogPath: g.gatesLog, stateDir: path.join(g.ws, 'estado') });
  };
  const soloUno = r(['flujo @story-9.9 @ac-1']);
  check('Matriz_PortonSinElAcDelCriterio_NoLoCubre — el portón corrió sólo la prueba del criterio 1: el 3 no queda en vivo',
    soloUno.perAc[1].verdict === 'RUNTIME' && soloUno.perAc[3].verdict !== 'RUNTIME'
      && soloUno.warnings.some((w) => /AC 3/.test(w) && /@ac-3/.test(w)), JSON.stringify([soloUno.perAc[3], soloUno.warnings]));
  const parecido = r(['flujo @story-9.9 @ac-1', 'otro resultado parecido @story-9.9 @ac-30']);
  check('Matriz_AcParecido_NoCuenta — @ac-30 no cubre el criterio 3',
    parecido.perAc[3].verdict !== 'RUNTIME', JSON.stringify(parecido.perAc[3]));
  const losDos = r(['flujo @story-9.9 @ac-1 @ac-3']);
  check('Matriz_PortonConElAc_LoCubre — con @ac-3 en lo que pasó, el criterio 3 queda en vivo',
    losDos.perAc[1].verdict === 'RUNTIME' && losDos.perAc[3].verdict === 'RUNTIME', JSON.stringify(losDos.perAc[3]));
  // el criterio 3 en vivo por un humo, con E1 (la prueba en vivo que le declara la tabla) sin correr para él: lo anota
  {
    const g = makeWorkspace();
    writeGate(g.dodDir, '9.9', recentCompact(5), 'PASS', 'story-9-9.spec.ts', g.gatesLog, true, ['flujo @story-9.9 @ac-1']);
    writeMirroredSmoke(g.dodDir, g.gatesLog, '9.9', [3]);
    const h = rm.compute({ storyPath: g.storyPath, gatesLogPath: g.gatesLog, stateDir: path.join(g.ws, 'estado') });
    check('Matriz_EnVivoPorHumo_AnotaLaPruebaDeclaradaSinCorrer — el 3 queda en vivo y dice que E1 no corrió para él',
      h.perAc[3].verdict === 'RUNTIME' && JSON.stringify(h.perAc[3].enVivoSinCorrer) === '["E1"]' && !h.perAc[1].enVivoSinCorrer,
      JSON.stringify([h.perAc[1], h.perAc[3]]));
  }
  // la fila que declara un humo corrió, para un criterio, si ese criterio tiene un humo vigente y en verde; la que nombra
  // un portón de navegador, no
  {
    const conFila = (fila, preparar) => {
      const g = makeWorkspace();
      const t = fs.readFileSync(g.storyPath, 'utf8');
      fs.writeFileSync(g.storyPath, t.replace(/^\| E1 \|.*$/m, fila));
      preparar(g);
      return rm.compute({ storyPath: g.storyPath, gatesLogPath: g.gatesLog, stateDir: path.join(g.ws, 'estado') });
    };
    const L = require(path.join(__dirname, 'lib', 'smoke-ledger-line.js'));
    // la misma hora en todos: el hash que se compara la lleva
    const ts = L.nowTs();
    const humo = (acs, extra = {}) => (g) => L.append({ dodDir: g.dodDir, gatesLog: g.gatesLog, story: '9.9', acs, ts, ...extra });
    const sinCorrer = (m) => JSON.stringify(m.perAc[3].enVivoSinCorrer || []);
    const MARCA = '| E1 | `Humo_Flujo` | 1,3 | e2e | `[smoke]` contra el servidor local | y |';
    const navegador = conFila('| E1 | `story-9-9.spec.ts::flujo` | 1,3 | e2e | x | y |', humo([3]));
    for (const [forma, fila] of Object.entries({
      'la marca [smoke]': MARCA,
      'el nivel smoke': '| E1 | `Humo_Flujo` | 1,3 | smoke | contra el servidor local | y |',
      'el nivel smoke y un guion .spec.sh': '| E1 | `Humo_Flujo` | 1,3 | smoke | `tests/smoke/flujo.spec.sh <url>` | y |',
      'smoke-run.sh en la fila':'| E1 | `Humo_Flujo` | 1,3 | e2e | con `smoke-run.sh` | y |',
      'un humo que abre un navegador': '| E1 | `Humo_Flujo` | 1,3 | e2e | con `smoke-run.sh`, navegador real (Playwright) | y |',
    })) {
      const m = conFila(fila, humo([3]));
      check(`Matriz_FilaDeHumoConSuHumo_Corrio — ${forma}: E1 no figura sin correr en el 3, sí en el 1, y el veredicto es el de siempre`,
        m.perAc[3].verdict === 'RUNTIME' && sinCorrer(m) === '[]' && JSON.stringify(m.perAc[1].enVivoSinCorrer) === '["E1"]'
          && m.hash === navegador.hash, JSON.stringify([m.perAc[1], m.perAc[3], m.hash, navegador.hash]));
    }
    for (const [forma, fila] of Object.entries({
      'nombra su spec': '| E1 | `story-9-9.spec.ts::flujo` | 1,3 | e2e | x | y |',
      'nombra su spec y lleva la marca': '| E1 | `story-9-9.spec.ts::flujo` | 1,3 | e2e | `[smoke]` | y |',
      'el nivel es Playwright': '| E1 | `Flujo` | 1,3 | e2e (Playwright) | `[smoke]` | y |',
      'el nivel mezcla e2e y smoke': '| E1 | `Flujo` | 1,3 | e2e smoke | x | y |',
      'el nivel smoke y su spec.ts': '| E1 | `story-9-9.spec.ts::flujo` | 1,3 | smoke | x | y |',
      'el nivel e2e y un guion .spec.sh': '| E1 | `Humo_Flujo` | 1,3 | e2e | `tests/smoke/flujo.spec.sh <url>` | y |',
    })) {
      const m = conFila(fila, humo([3]));
      check(`Matriz_FilaDeNavegadorConHumo_SigueSinCorrer — ${forma}`, sinCorrer(m) === '["E1"]', JSON.stringify(m.perAc[3]));
    }
    for (const [caso, preparar] of Object.entries({
      'un humo vencido': humo([3], { ts: '2026-01-05T10:00:00Z' }),
      'un humo en rojo': humo([3], { exit: 1 }),
      'el humo de otro criterio': humo([1]),
      'un humo que sólo corre pruebas de código': humo([3], { cmd: 'node --test a.test.js' }),
    })) {
      const m = conFila(MARCA, preparar);
      check(`Matriz_FilaDeHumoSinHumoQueValga_SigueSinCorrer — ${caso}`, sinCorrer(m) === '["E1"]', JSON.stringify(m.perAc[3]));
    }
  }
  const otraHistoria = r(['flujo @story-9.9 @ac-1', 'de otra historia @story-9.8 @ac-3']);
  check('Matriz_AcDeOtraHistoria_NoCuenta — @story-9.8 @ac-3 no cubre el criterio 3 de la 9.9',
    otraHistoria.perAc[3].verdict !== 'RUNTIME', JSON.stringify(otraHistoria.perAc[3]));
  {
    const g = makeWorkspace();
    writeGate(g.dodDir, '9.9', recentCompact(10), 'PASS', 'story-9-9.spec.ts', g.gatesLog, true, null);
    writeGate(g.dodDir, '9.9', recentCompact(5), 'PASS', 'story-9-9.spec.ts', g.gatesLog, true, ['flujo @story-9.9 @ac-1']);
    const h = rm.compute({ storyPath: g.storyPath, gatesLogPath: g.gatesLog, stateDir: path.join(g.ws, 'estado') });
    check('Matriz_PortonViejoSinTitulos_NoLeGanaAlNuevo — con un portón que anotó títulos, el que no anotó no da crédito',
      h.perAc[1].verdict === 'RUNTIME' && h.perAc[3].verdict !== 'RUNTIME', JSON.stringify(h.perAc[3]));
  }
  // Gradual: la regla del @ac exacto frena en las historias que nacen desde su corte. Una que ya estaba en su repo antes
  // (su primer commit) sigue como antes, con un aviso que lista las pruebas que pasaron sin el @ac del criterio.
  {
    const g = makeWorkspace({ noGit: true });
    const { execFileSync } = require('child_process');
    const env = { ...require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'clean-git-env.js')).sinGitDelPadre(),
      GIT_AUTHOR_NAME: 'lab', GIT_AUTHOR_EMAIL: 'lab@example.invalid', GIT_COMMITTER_NAME: 'lab', GIT_COMMITTER_EMAIL: 'lab@example.invalid',
      GIT_AUTHOR_DATE: '2026-01-05T10:00:00Z', GIT_COMMITTER_DATE: '2026-01-05T10:00:00Z' };
    for (const args of [['init', '-q'], ['add', '-A'], ['commit', '-qm', 'historia']]) execFileSync('git', args, { cwd: g.repo, env });
    writeGate(g.dodDir, '9.9', recentCompact(5), 'PASS', 'story-9-9.spec.ts', g.gatesLog, true, ['flujo @story-9.9 @ac-1', 'el detalle abre']);
    const h = rm.compute({ storyPath: g.storyPath, gatesLogPath: g.gatesLog, stateDir: path.join(g.ws, 'estado') });
    check('Matriz_HistoriaVieja_SigueComoAntesYAvisa — antes del corte, E1 cubre el 3 y el aviso nombra las pruebas sin @ac-3',
      h.perAc[3].verdict === 'RUNTIME' && h.warnings.some((w) => /AC 3/.test(w) && /@ac-3/.test(w) && /el detalle abre/.test(w)),
      JSON.stringify([h.perAc[3].verdict, h.warnings]));
  }
  // una historia nueva copiada de una vieja, o con el nombre de una borrada, no hereda la fecha de aquella
  {
    const g = makeWorkspace({ noGit: true });
    const { execFileSync } = require('child_process');
    const base = { ...require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'clean-git-env.js')).sinGitDelPadre(),
      GIT_AUTHOR_NAME: 'lab', GIT_AUTHOR_EMAIL: 'lab@example.invalid', GIT_COMMITTER_NAME: 'lab', GIT_COMMITTER_EMAIL: 'lab@example.invalid' };
    const en = (fecha) => ({ ...base, GIT_AUTHOR_DATE: fecha, GIT_COMMITTER_DATE: fecha });
    const git = (args, fecha) => execFileSync('git', args, { cwd: g.repo, env: en(fecha) });
    const vieja = fs.readFileSync(g.storyPath, 'utf8');
    git(['init', '-q'], '2026-01-05T10:00:00Z'); git(['add', '-A'], '2026-01-05T10:00:00Z'); git(['commit', '-qm', 'vieja'], '2026-01-05T10:00:00Z');
    const copia = path.join(path.dirname(g.storyPath), '9-9-copia.md');
    fs.renameSync(g.storyPath, copia);
    git(['add', '-A'], '2026-12-01T10:00:00Z'); git(['commit', '-qm', 'nueva copiada'], '2026-12-01T10:00:00Z');
    writeGate(g.dodDir, '9.9', recentCompact(5), 'PASS', 'story-9-9.spec.ts', g.gatesLog, true, ['flujo @story-9.9 @ac-1', 'el detalle abre']);
    const h = rm.compute({ storyPath: copia, gatesLogPath: g.gatesLog, stateDir: path.join(g.ws, 'estado') });
    check('Matriz_HistoriaCopiadaDeUnaVieja_EsNueva — la copia commiteada después del corte aplica el @ac exacto',
      h.perAc[3].verdict !== 'RUNTIME', JSON.stringify(h.perAc[3].verdict));
    // el nombre de la vieja, reusado sin commitear: es nueva
    fs.writeFileSync(g.storyPath, vieja);
    const k = rm.compute({ storyPath: g.storyPath, gatesLogPath: g.gatesLog, stateDir: path.join(g.ws, 'estado2') });
    check('Matriz_NombreDeUnaBorrada_SinCommit_EsNueva — reusar la ruta de una historia borrada no trae su fecha',
      k.perAc[3].verdict !== 'RUNTIME', JSON.stringify(k.perAc[3].verdict));
  }
  const sinTitulos = r(null);
  check('Matriz_PortonSinTitulos_SigueComoAntes — un portón sin la lista de lo que pasó cuenta para la fila, y lo avisa',
    sinTitulos.perAc[3].verdict === 'RUNTIME' && sinTitulos.warnings.some((w) => /Tests corridos/.test(w) && /AC 3/.test(w)),
    JSON.stringify(sinTitulos.warnings));
});

// ---------------------------------------------------------------- el reporte de fricción del 3/12 (grupo G)
block('El reporte de fricción del 3/12 (grupo G)', () => {
  const vacio = () => fs.mkdtempSync(path.join(os.tmpdir(), 'g-active-'));
  const calc = (f, extra = {}) => rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog, activeDir: vacio(), ...extra });
  const frente = (f, specs) => {
    const fe = path.join(f.repo, 'web');
    for (const [rel, texto] of Object.entries(specs)) {
      fs.mkdirSync(path.dirname(path.join(fe, rel)), { recursive: true });
      fs.writeFileSync(path.join(fe, rel), texto);
    }
    return fe;
  };
  const cambiarHistoria = (f, de, a) => fs.writeFileSync(f.storyPath, fs.readFileSync(f.storyPath, 'utf8').replace(de, a));
  const SIMULA = "export function simular(page) {\n  return page.route('**/api/pedidos', (r) => r.fulfill({ json: [] }));\n}\n";
  const SPEC_IMPORTA = "import { test } from '@playwright/test';\nimport { simular } from './ayuda';\ntest('flujo @ac-1 @ac-3', async ({ page }) => { await simular(page); await page.goto('/'); });\n";
  const SPEC_REAL = "import { test } from '@playwright/test';\ntest('mira @ac-3', async ({ page }) => { await page.goto('/'); });\n";
  const SPEC_API = "import { test, expect } from '@playwright/test';\ntest('consulta @ac-3', async ({ request }) => { const r = await request.get('/api/pedidos'); expect(r.ok()).toBeTruthy(); });\n";

  // 10.1 — una razón en bloque de YAML (`>-`) se lee entera; una razón vacía no es una declaración: no se ofrece la firma
  // 🔴 Falla con: la razón leída como «>-», o una razón vacía firmable como «(sin razón declarada)».
  {
    const conRazon = (lineas) => {
      const f = makeWorkspace({ ack: ['runtime_not_verifiable:', '  - ac: 2', ...lineas, '    covered_by: T2'] });
      writeGate(f.dodDir, '9.9', recentCompact(), 'PASS', 'story-9-9.spec.ts', f.gatesLog);
      writeTestsResult(f.advDir, '9.9', true, new Date().toISOString());
      return rm.compute({ storyPath: f.storyPath, gatesLogPath: f.gatesLog });
    };
    const bloque = conRazon(['    reason: >-', '      El laboratorio tiene un solo tenant:', '      no hay un segundo para el cruce.']);
    check('10.1 RuntimeMatrix_RazonEnBloque_SeLeeEntera',
      bloque.perAc[2].verdict === 'NOT-VERIFIABLE' && bloque.perAc[2].declReason === 'El laboratorio tiene un solo tenant: no hay un segundo para el cruce.',
      JSON.stringify(bloque.perAc[2]));
    const literal = conRazon(['    reason: |', '      primera línea', '      segunda línea']);
    check('10.1 una razón `|` conserva los saltos', literal.perAc[2].declReason === 'primera línea\nsegunda línea', JSON.stringify(literal.perAc[2]));
    const conIndicador = conRazon(['    reason: >2- # el motivo', '      Un solo tenant.']);
    check('10.1 un bloque con su indicador y un comentario también se lee', conIndicador.perAc[2].declReason === 'Un solo tenant.', JSON.stringify(conIndicador.perAc[2]));
    // un escalar plano de varios renglones (sin `>` ni `|`): YAML une los renglones con más sangría con un espacio
    // 🔴 Falla con: la razón leída vacía (texto sólo abajo) o cortada en el primer renglón.
    const plano = conRazon(['    reason:', '      El laboratorio tiene un solo tenant:', '      no hay un segundo.']);
    check('A476 RuntimeMatrix_RazonPlanaDeVariosRenglones_SeLeeEntera (abajo)', plano.perAc[2].verdict === 'NOT-VERIFIABLE' && plano.perAc[2].declReason === 'El laboratorio tiene un solo tenant: no hay un segundo.', JSON.stringify(plano.perAc[2]));
    const sigue = conRazon(['    reason: El laboratorio tiene', '      un solo tenant.']);
    check('A476 RuntimeMatrix_RazonPlanaDeVariosRenglones_SeLeeEntera (sigue)', sigue.perAc[2].declReason === 'El laboratorio tiene un solo tenant.', JSON.stringify(sigue.perAc[2]));
    for (const [nombre, lineas] of [['vacía', ['    reason: ""']], ['bloque sin texto', ['    reason: >-']], ['sin reason', []]]) {
      const r = conRazon(lineas);
      check(`10.1 RuntimeMatrix_RazonVacia_NoSeOfreceLaFirma (${nombre})`,
        r.perAc[2].verdict === 'NOT-RUN' && !r.notVerifiable.includes(2) && r.warnings.some((w) => /AC#2/.test(w) && /sin razón/.test(w)),
        JSON.stringify({ v: r.perAc[2].verdict, w: r.warnings }));
    }
  }

  // 10.2 — el hallazgo del servidor simulado dice qué spec importa al ayudante que intercepta
  // 🔴 Falla con: la salida que nombra sólo el ayudante, sin el spec que lo importa.
  {
    const f = makeWorkspace();
    const fe = frente(f, { 'tests/story-9-9.spec.ts': SPEC_IMPORTA, 'tests/ayuda.ts': SIMULA });
    writeGate(f.dodDir, '9.9', recentCompact(), 'PASS', 'story-9-9.spec.ts', f.gatesLog, true, null, 0, fe);
    const r = calc(f);
    const s = (r.simulados || []).find((x) => x.ac === 1);
    check('10.2 RuntimeMatrix_SimuladoPorImportacion_NombraElSpec', s && /story-9-9\.spec\.ts$/.test(s.importadoPor || ''), JSON.stringify(r.simulados));
    const md = rm.renderMd(r);
    // el renglón del aviso primero: el resumen de la CI corta el motivo, y así se ve la ruta que salió
    const simulatedLine = md.split('\n').find((l) => /cuenta como simulado por importar/.test(l)) || '(sin renglón del aviso)';
    check('10.2 la salida dice «<spec> cuenta como simulado por importar <ayudante>, que intercepta … en la línea N»',
      /web\/tests\/story-9-9\.spec\.ts` cuenta como simulado por importar `web\/tests\/ayuda\.ts`, que intercepta .+ en la línea 2/.test(md), `${simulatedLine}\n${md.slice(-1800)}`);
  }

  // 10.3 — la fila que no nombra su archivo de prueba se juzga por el portón entero: se dice
  // 🔴 Falla con: el criterio que cae a no corrido por otro spec del portón, sin decir por qué.
  {
    const h = makeWorkspace();
    cambiarHistoria(h, '`story-9-9.spec.ts::flujo`', '`story-9-9 flujo`');
    const fe = frente(h, { 'tests/story-9-9.spec.ts': SPEC_REAL, 'tests/story-9-9-diseno.spec.ts': SPEC_IMPORTA, 'tests/ayuda.ts': SIMULA });
    writeGate(h.dodDir, '9.9', recentCompact(), 'PASS', 'story-9-9', h.gatesLog, true, null, 0, fe);
    const r = calc(h);
    check('10.3 RuntimeMatrix_FilaSinSuSpec_LoAvisa',
      r.perAc[3].verdict === 'NOT-RUN' && r.warnings.some((w) => /E1/.test(w) && /no nombra su archivo de prueba/.test(w) && /portón entero/.test(w)),
      JSON.stringify(r.warnings));
  }

  // 10.4 — en una historia de pantalla, un criterio sin marca probado por una prueba que no abre ninguna página sale
  // «corrido sin imagen» y no bloquea; si la prueba abre una página (o no se puede leer), sin imagen sigue SIN-EVIDENCIA.
  // La marca @pantalla del autor la exige igual. 🔴 Falla con: SIN-EVIDENCIA para la prueba de la API, o «corrido sin
  // imagen» para una que navega.
  {
    const ui = (spec, texto, ac3) => {
      const f = makeWorkspace({ listaArchivos: ['files_to_modify:', '  - src/Feature.cs', '  - web/src/Lista.tsx'] });
      const tsx = path.join(f.repo, 'web', 'src', 'Lista.tsx');
      fs.mkdirSync(path.dirname(tsx), { recursive: true });
      fs.writeFileSync(tsx, 'export const Lista = () => null;\n');
      const antes = new Date(Date.now() - 60 * 60 * 1000);
      fs.utimesSync(tsx, antes, antes);
      if (ac3) cambiarHistoria(f, '3. **Given** otra cosa, **Then** otro resultado.', ac3);
      cambiarHistoria(f, '`story-9-9.spec.ts::flujo`', `\`${spec}::consulta\``);
      const fe = frente(f, { [`tests/${spec}`]: texto });
      writeGate(f.dodDir, '9.9', recentCompact(), 'PASS', spec, f.gatesLog, true, ['consulta @ac-1 @ac-3', 'mira @ac-3'], 0, fe);
      return calc(f);
    };
    const api = ui('api.spec.ts', SPEC_API);
    check('10.4 RuntimeMatrix_PruebaSinNavegacion_CorridoSinImagen',
      api.perAc[3].pantalla === true && api.perAc[3].verdict === 'RUNTIME' && !api.sinImagen.includes(3) && /corrido sin imagen/.test(api.perAc[3].sinImagen || ''),
      JSON.stringify(api.perAc[3]));
    check('10.4 la tabla dice «corrido sin imagen»', /corrido sin imagen/.test(rm.renderMd(api)), rm.renderMd(api).slice(0, 1500));
    const nav = ui('nav.spec.ts', SPEC_REAL);
    check('10.4 RuntimeMatrix_PruebaQueNavega_SinImagenSigueSinEvidencia',
      nav.perAc[3].verdict === 'SIN-EVIDENCIA' && nav.sinImagen.includes(3), JSON.stringify(nav.perAc[3]));
    const marcada = ui('api.spec.ts', SPEC_API, '3. El usuario ve la lista de pedidos. @pantalla');
    check('10.4 con @pantalla del autor, la prueba de la API no alcanza', marcada.perAc[3].verdict === 'SIN-EVIDENCIA', JSON.stringify(marcada.perAc[3]));
    // un fixture propio (alias, paquete, archivo vecino) puede abrir una página sin nombrarla: lista cerrada de imports
    for (const [nombre, imp] of [['alias', '@/fixtures'], ['paquete', '@acme/e2e'], ['vecino', './fixtures']]) {
      const propio = ui('api.spec.ts', `import { test } from '${imp}';\ntest('consulta @ac-3', async ({ panel }) => { await panel.abrir(); });\n`);
      check(`10.4 un fixture importado de ${nombre} no se puede leer: sigue SIN-EVIDENCIA`, propio.perAc[3].verdict === 'SIN-EVIDENCIA', JSON.stringify(propio.perAc[3]));
    }
    // el portón corrió dos specs: el que nombra la fila no navega, el otro sí; los dos cuentan
    const dos = (() => {
      const f = makeWorkspace({ listaArchivos: ['files_to_modify:', '  - src/Feature.cs', '  - web/src/Lista.tsx'] });
      const tsx = path.join(f.repo, 'web', 'src', 'Lista.tsx');
      fs.mkdirSync(path.dirname(tsx), { recursive: true });
      fs.writeFileSync(tsx, 'export const Lista = () => null;\n');
      const antes = new Date(Date.now() - 60 * 60 * 1000);
      fs.utimesSync(tsx, antes, antes);
      cambiarHistoria(f, '`story-9-9.spec.ts::flujo`', '`api.spec.ts::consulta`');
      const fe = frente(f, { 'tests/api.spec.ts': SPEC_API, 'tests/api-ui.spec.ts': SPEC_REAL });
      writeGate(f.dodDir, '9.9', recentCompact(), 'PASS', 'api', f.gatesLog, true, ['consulta @ac-1 @ac-3', 'mira @ac-3'], 0, fe);
      return calc(f);
    })();
    check('10.4 el portón corrió otro spec que navega: sigue SIN-EVIDENCIA', dos.perAc[3].verdict === 'SIN-EVIDENCIA', JSON.stringify(dos.perAc[3]));
  }
});

// La historia que reclama un tests-result.json de un hermano se lee del principio del archivo cuando `story_id` va entre
// las primeras claves de un solo valor, y del archivo entero si no. Mutación: quitar la vuelta al archivo entero → el
// caso con un objeto antes de `story_id` da null; aceptar un `story_id` anidado → da «9».
block('La historia que reclama un tests-result.json de un hermano se lee de su story_id', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-story-id-'));
  const escribir = (n, texto) => { const f = path.join(d, n); fs.writeFileSync(f, texto); return f; };
  const relleno = 'x'.repeat(9000);
  const casos = [
    ['al principio, archivo largo y sin sangría', JSON.stringify({ kind: 'tests-result-sellado', story_id: '4.15', relleno }), '4.15'],
    ['al principio, con sangría', JSON.stringify({ ts: 'x', story_id: '1.1', n: -2, ok: true, z: null, relleno }, null, 2), '1.1'],
    ['un objeto antes: se lee entero', JSON.stringify({ a: { story_id: '9' }, relleno, story_id: '2.2' }), '2.2'],
    ['comillas escapadas en el valor', JSON.stringify({ story_id: 'a"b' }), 'a"b'],
    ['número', JSON.stringify({ story_id: 4.1 }), '4.1'],
    ['sin story_id', JSON.stringify({ ts: 'x' }), 'undefined'],
    ['roto', '{ roto', null],
  ];
  for (const [nombre, texto, esperado] of casos) {
    const visto = rm.storyIdDelResultado(escribir(`${casos.findIndex((c) => c[0] === nombre)}.json`, texto));
    check(`story_id del tests-result.json: ${nombre}`, visto === esperado, JSON.stringify(visto));
  }
  check('story_id del tests-result.json: un archivo que no existe da null', rm.storyIdDelResultado(path.join(d, 'no-existe.json')) === null);
  fs.rmSync(d, { recursive: true, force: true });
});

// 🔴 Falla con (T-1968): la raíz desde la que se nombra lo que carga una prueba salía de comparar como texto su ruta
// entera con su ruta en la historia; en Windows una va con `\` y la otra con `/`, y el aviso decía «venció por
// ..\lib\x.js». Las dos se comparan con `/`, y el archivo cargado se nombra con `/` desde la raíz del repo.
block('🔴 Falla con (T-1968): la raíz desde la que se nombra lo que carga una prueba salía de comparar como texto su ruta', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'rmx-carga-'));
  const prueba = path.join(d, 'tests', 'feature.test.js');
  fs.mkdirSync(path.dirname(prueba), { recursive: true });
  fs.mkdirSync(path.join(d, 'lib'));
  fs.writeFileSync(prueba, "require('../lib/x.js');\ntest('caso @story-9.9 @ac-2', () => {});\n");
  fs.writeFileSync(path.join(d, 'lib', 'x.js'), 'module.exports = 1;\n');
  for (const rel of ['tests/feature.test.js', 'tests\\feature.test.js']) {
    const out = rm.codigoQueCarganLasPruebas([{ abs: prueba, rel }], '9.9', []);
    check(`Matriz_CargaDeLaPrueba_SeNombraDesdeLaRaiz @T-1968 (${rel})`,
      out.length === 1 && out[0].rel === 'lib/x.js' && out[0].prueba === rel && String(out[0].criterios) === '2', JSON.stringify(out));
  }
  fs.rmSync(d, { recursive: true, force: true });
});
