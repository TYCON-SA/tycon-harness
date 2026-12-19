#!/usr/bin/env node
/**
 * unit-steps-and-closure.test.js — la segunda mitad de las pruebas de la capa determinista del pipeline: los pasos de
 * una ejecución (el cierre de cada paso, la evidencia que pide, las vueltas de revisores, la hora de arranque) y su
 * cierre (la constancia, el cruce de hallazgos, el tamaño de la ejecución). La primera mitad es unit.test.js: se partió
 * en dos para que ninguna se acerque al tope del freno de guiones que corren, que lee entero un guion de hasta 512 KB.
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/unit-steps-and-closure.test.js
 */

// Estas pruebas llaman a los hooks del cierre con el HOME real (y el instalador las corre en
// cada arranque). Sin esto, sus decisiones de mentira se anotarían en ~/.claude/.tycon-pipeline/frenos.jsonl, que
// sube al buzón y alimenta la métrica «evidencias rechazadas por los hooks del cierre» del tablero.
process.env.TYCON_CLOSURE_RECORD = 'off';
// Los repos de juguete de esta suite crean commits (con GIT_AUTHOR_DATE y GIT_COMMITTER_DATE fijas donde importan): el
// mantenimiento automático de git, apagado para cada git que heredan los hijos, no corre de fondo en medio de un caso.
process.env.GIT_CONFIG_COUNT = '1';
process.env.GIT_CONFIG_KEY_0 = 'maintenance.auto';
process.env.GIT_CONFIG_VALUE_0 = 'false';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');

// Un repo sin `packs:` activa los paquetes que diga `packs.default` (afuera, sin perfil: ninguno).
// Esta suite corre el pipeline con una HOME aislada y cuenta con «todos los instalados»: lo declara.
process.env.TYCON_PACKS_DEFAULT = (process.env.TYCON_PACKS_DEFAULT || '').trim() || 'all';   // recortada, como el cargador
const os = require('os');
const path = require('path');

const SCRIPTS = path.join(__dirname, '..');
const { computeRiskClass, computeDeepReviewGate, computeModelHint, computeGitignoreNeeds } = require(path.join(SCRIPTS, 'pipeline.js'));
const checks = require(path.join(SCRIPTS, 'lib', 'story-checks.js'));
const { fakeHomeEnv, ponerCarpetaPersonal } = require(path.join(__dirname, 'lib', 'fake-home.js'));

// ── los ayudantes que comparte con unit.test.js (copiados de ahí: allá no se exportan) ──────────────────────
const { execFileSync } = require('child_process');

function mkTmpRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-depgate-'));
  execFileSync('git', ['-C', dir, 'init', '-q']);
  execFileSync('git', ['-C', dir, 'config', 'user.email', 'lab@example.invalid']);
  execFileSync('git', ['-C', dir, 'config', 'user.name', 't']);
  return dir;
}

function markerEnv(sid, fakeHome) {
  return { env: { ...process.env, ...fakeHomeEnv(fakeHome), CLAUDE_CODE_SESSION_ID: sid }, encoding: 'utf8' };
}
function writeFakeMarker(fakeHome, sid, extra) {
  const activeDir = path.join(fakeHome, '.claude', '.tycon-pipeline', 'active');
  fs.mkdirSync(activeDir, { recursive: true });
  const marker = {
    storyId: 'A', storyPath: 'specs/a.md', repoPath: '/tmp/repo', sessionId: sid,
    startedAt: '2026-07-30T10:00:00.000Z', lastTouch: '2026-07-30T10:00:00.000Z',
    stepsCompleted: [0, 1, 2, 3, 4], stepsPending: [5], filesTouched: [], iterations: {}, fileEvents: [],
    ...extra,
  };
  fs.writeFileSync(path.join(activeDir, `${sid}.json`), JSON.stringify(marker));
  return marker;
}
const MARKER = path.join(SCRIPTS, 'marker.js');

function gatesLines(fakeHome) {
  const f = path.join(fakeHome, '.claude', '.tycon-pipeline', 'gates.log');
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
}

function resultadoMedido(dir, n) {
  const archivo = path.join(dir, `resultado-${n}-${process.hrtime.bigint()}.json`);
  const prueba = (l) => {
    const d = path.join(dir, 'step-05b-probes', `caza-${l}`);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'COMO-SE-CORRIO.txt'), 'cd /tmp/lab && node --test probe.test.js\n✔ recorre las ramas anidadas (2 ms)\n✔ ningún caso queda afuera (1 ms)\n');
    // una lente limpia no cuenta con la nota sola (decisión B de la familia E): la sonda que corrió el cazador
    fs.writeFileSync(path.join(d, 'probe.js.txt'), 'assert.deepEqual(recorrer([]), []) // la sonda\n');
    return d;
  };
  fs.writeFileSync(archivo, JSON.stringify({
    confirmed: Array.from({ length: n }, (_v, k) => ({ lens: 'l', summary: `h${k}` })),
    // las seis del pase, por nombre: el cierre exige cada una (A470)
    lentes: require(path.join(__dirname, '..', 'lib', 'adversarial-verdict.js')).LENTES_DEL_PASE.map((l) => ({ lens: l, estado: 'medida', count: 0, probe_dir: prueba(l) })), lentes_sin_medir: [], detalle: [], medido: true,
  }));
  return archivo;
}

const atdd = require(path.join(SCRIPTS, 'lib', 'atdd-order.js'));
const preedit = require(path.join(SCRIPTS, 'lib', 'atdd-preedit.js'));
const L = (o) => JSON.stringify(o);

// ─────────────────────────────────────────────────────────────────────────────
// complete-step 4 — el verde de `tests` tiene que venir de la suite COMPLETA
//
// Un verde parcial no puede pasar por control: p. ej., el check queda verde con 872 de 2400 tests (los que la
// story declara, corridos a mano vía `run-check tests -- node --test <lista>`) aunque la única corrida completa
// salga en rojo con 13 fallas.
// ─────────────────────────────────────────────────────────────────────────────
function completeStep4With(provenance) {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'mk-cs4prov-'));
  const activeDir = path.join(fakeHome, '.claude', '.tycon-pipeline', 'active');
  fs.mkdirSync(activeDir, { recursive: true });
  const SID = 'cs4-prov-smoke';
  fs.writeFileSync(path.join(activeDir, `${SID}.json`), JSON.stringify({
    storyId: '1.1', storyPath: '/r/specs/s.md', repoPath: '/r', sessionId: SID,
    stepsCompleted: [0, 1, 2, 3], stepsPending: [4, 5],
    fileEvents: [],   // sin eventos → el gate ATDD avisa y sigue: no contamina este control
    checks: provenance === null ? {} : { tests: 'green' },
    checksProvenance: provenance === null ? {} : { tests: provenance },
  }));
  const run = () => require('child_process').execFileSync(
    process.execPath,
    [path.join(SCRIPTS, 'marker.js'), 'complete-step', '4'],
    { env: { ...process.env, ...fakeHomeEnv(fakeHome), CLAUDE_CODE_SESSION_ID: SID }, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }
  );
  return { run, fakeHome };
}

test('run-check tests: TYCON_TEST_GATE=1 marca provenance `test-gate`; sin él, `run-check`', () => {
  // El cable entre test-gate.sh y el freno de complete-step 4. Sin este test el mecanismo
  // entero se podía romper sin que nada se pusiera rojo (mutante M7: `prov` clavado en
  // 'run-check' sobrevivía porque los tests del freno escribían el marker a mano).
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'mk-prov-'));
  const activeDir = path.join(fakeHome, '.claude', '.tycon-pipeline', 'active');
  fs.mkdirSync(activeDir, { recursive: true });
  const SID = 'run-check-prov';
  const mkPath = path.join(activeDir, `${SID}.json`);
  const runCheck = (name, env) => {
    fs.writeFileSync(mkPath, JSON.stringify({ storyId: '1.1', repoPath: '/r', sessionId: SID }));
    require('child_process').execFileSync(
      process.execPath,
      [path.join(SCRIPTS, 'marker.js'), 'run-check', name, '--', 'true'],
      { env: { ...process.env, ...fakeHomeEnv(fakeHome), CLAUDE_CODE_SESSION_ID: SID, ...env }, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }
    );
    return JSON.parse(fs.readFileSync(mkPath, 'utf8')).checksProvenance;
  };
  assert.equal(runCheck('tests', { TYCON_TEST_GATE: '1' }).tests, 'test-gate');
  assert.equal(runCheck('tests', { TYCON_TEST_GATE: '' }).tests, 'run-check',
    'una corrida a mano NO se disfraza de gate');
  assert.equal(runCheck('build', { TYCON_TEST_GATE: '1' }).build, 'run-check',
    'la marca es sólo para `tests` — no se filtra a los otros checks');
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

test('complete-step 4: verde de tests por run-check a mano (suite parcial) → BLOQUEA', () => {
  const { run, fakeHome } = completeStep4With('run-check');
  assert.throws(() => run(), /BLOQUEADO/, 'un verde parcial no cierra el step');
  const gates = fs.readFileSync(path.join(fakeHome, '.claude', '.tycon-pipeline', 'gates.log'), 'utf8');
  assert.match(gates, /tests-scope/, 'y el bloqueo queda auditado');
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

test('complete-step 4: verde de tests por test-gate (suite completa) → pasa', () => {
  const { run, fakeHome } = completeStep4With('test-gate');
  run();
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

test('complete-step 4: escape consciente `--force-manual` → pasa (queda logueado por set-check)', () => {
  const { run, fakeHome } = completeStep4With('manual-forced');
  run();
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

test('complete-step 4: tests AUSENTE no bloquea (ausencia ≠ verde falso)', () => {
  const { run, fakeHome } = completeStep4With(null);
  run();
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

// ── detector de story-de-UI — el lado FE se declara por repo, no por producto en el harness ──
// Ningún nombre de producto va EN DURO en marker.js / on-pre-commit.js / qa-guide.js / atdd-commit-gate.js. La señal
// es: extensiones FE genéricas (.tsx/.jsx/.vue/.svelte) · paths genéricos (front-end, src/app/,
// src/components/) · tokens DECLARADOS en .tycon/advisors.yaml → evidence.fe_paths · escenarios E2E.
function uiFixtureRepo(fePathsYaml) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'uisig-'));
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  if (fePathsYaml) {
    fs.mkdirSync(path.join(repo, '.tycon'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.tycon', 'advisors.yaml'), fePathsYaml);
  }
  return repo;
}
const qaGuide = require(path.join(SCRIPTS, 'qa-guide.js'));
const atddGate = require(path.join(SCRIPTS, 'lib', 'atdd-commit-gate.js'));
const fmOf = (s) => (s.split(/^---\s*$/m)[1] || '');

test('detector UI: fe_paths declarado marca UI aunque el path no tenga extensión FE ni nombre Ceibo', () => {
  const repo = uiFixtureRepo('evidence:\n  fe_paths:\n    - mi-ui-app\n');
  const story = '---\nstory: "1.1"\nfiles_to_modify:\n  - mi-ui-app/src/panel.ts\n---\n\n## Acceptance Criteria\n1. algo\n';
  assert.equal(qaGuide.isUiStory(story, fmOf(story), repo), true, 'qa-guide.isUiStory debe honrar fe_paths');
  assert.equal(atddGate.storyIsHandOperable(story, repo), true, 'atdd-commit-gate debe honrar fe_paths');
  fs.rmSync(repo, { recursive: true, force: true });
});

test('detector UI: un repo FE se reconoce genérico por nombre (sin config) — Ceibo no pierde cobertura', () => {
  const story = '---\nstory: "1.1"\nfiles_to_modify:\n  - CeiboFrontEnd/src/x.ts\n---\ncuerpo sin e2e\n';
  assert.equal(qaGuide.isUiStory(story, fmOf(story)), true);
  assert.equal(atddGate.storyIsHandOperable(story), true);
});

test('detector UI: backend puro NO es UI (con o sin config presente)', () => {
  const repo = uiFixtureRepo('evidence:\n  fe_paths:\n    - mi-ui-app\n');
  const story = '---\nstory: "1.1"\nfiles_to_modify:\n  - src/Feature.cs\n---\ncuerpo sin escenarios\n';
  assert.equal(qaGuide.isUiStory(story, fmOf(story), repo), false);
  fs.rmSync(repo, { recursive: true, force: true });
});

// ── El detector lee las LISTAS antes que la prosa ─────────────────────────────────────────────
// Una story de backend con sólo `.cs` en sus listas y una ruta HTTP terminada en `/frontend` en el driver no es de
// pantalla: tratarla como tal pediría pruebas de navegador que no pueden existir y la guía del tester la
// bloquearía sin salida. La prosa (título, driver, comentarios) cuenta sólo si la
// story no declara archivos a tocar; las listas, los campos estructurados y las tandas mandan.
const uiStory = (fmBody, body = 'cuerpo sin escenarios\n') => `---\nstory: "9.1"\nepic: 9\n${fmBody}---\n\n${body}`;
const uiDetect = (s, repo) => require(path.join(SCRIPTS, 'lib', 'ui-signal.js')).storyTouchesUi(s, repo);
const LISTAS_CS = 'files_to_create:\n  - src/AcmeBackend/Estado/EstadoEndpoint.cs\nfiles_to_modify:\n  - src/AcmeBackend/AcmePlugin.cs\n';

test('detector UI: una ruta HTTP terminada en /frontend en el driver no hace de pantalla a una story con sólo .cs en sus listas', () => {
  const casos = [
    'driver: "GET /api/admin/algo/frontend responde sin sesion"\n',
    'driver: "el front-end necesita saber si hay sesion"\n',
    'driver: "como hace src/app/ del otro producto"\n',
    'blocks:\n  - "9.2"  # la pantalla del frontend\n',
  ];
  for (const c of casos) {
    const s = uiStory(c + LISTAS_CS);
    assert.equal(uiDetect(s), false, `no es pantalla: ${c.trim()}`);
    assert.equal(qaGuide.isUiStory(s, fmOf(s)), false, `qa-guide tampoco: ${c.trim()}`);
  }
});

test('detector UI: sin listas de archivos, el título que nombra el frente sigue marcando pantalla', () => {
  const titulo = 'title: "Frontend: panel de estado"\n';
  assert.equal(uiDetect(uiStory(titulo)), true, 'sin listas');
  assert.equal(uiDetect(uiStory(titulo + 'files_to_modify: []\n')), true, 'lista vacía');
  assert.equal(uiDetect(uiStory(titulo + 'files_to_modify: TBD\n')), true, 'TBD no declara archivos');
  assert.equal(uiDetect(uiStory(titulo + 'files_to_modify: null\n')), true, 'null no declara archivos');
  assert.equal(uiDetect(uiStory(titulo + 'files_to_reference:\n  - src/AcmeBackend/Lectura.cs\n')), true,
    'una lista de lectura no declara archivos a tocar');
  assert.equal(uiDetect(uiStory('driver: "GET /api/admin/algo/frontend responde"\n')), false,
    'sin listas, una ruta HTTP como única mención no es pantalla');
});

// La regla 5 (escenarios de navegador) mira sólo el CUERPO: una prueba de navegador que ya existe, listada en el
// encabezado de una story de backend, no la vuelve de pantalla. Los dos caminos (la story entera y por partes) dan
// lo mismo, y la baja se dice en una línea.
test('detector UI: una prueba de navegador existente en files_to_modify no hace de pantalla a una story de backend', () => {
  const ui = require(path.join(SCRIPTS, 'lib', 'ui-signal.js'));
  const s = uiStory('files_to_modify:\n  - src/AcmeBackend/Estado.cs\n  - tests/e2e/estado.spec.ts\n');
  const cuerpo = s.split(/^---\s*$/m).slice(2).join('---');
  assert.equal(uiDetect(s), false, 'la story entera');
  assert.equal(ui.touchesUiParts(fmOf(s), cuerpo), false, 'por partes');
  assert.equal(ui.touchesUiParts(fmOf(s), s), false, 'por partes, con la story entera en el lugar del cuerpo');
  assert.equal(qaGuide.isUiStory(s, fmOf(s)), false, 'la guía del tester');
  const detalle = ui.uiSignalDetail(s);
  assert.deepEqual([detalle.ui, detalle.proseDropped, detalle.dropReason], [false, true, 'navegador']);
  assert.match(ui.proseDropNotice(detalle), /SIN pantalla: la prueba de navegador sólo aparece en su encabezado/);
});

test('detector UI: con tests/e2e/ nombrado en el cuerpo, o con un .tsx en la lista, la story sigue siendo de pantalla', () => {
  const ui = require(path.join(SCRIPTS, 'lib', 'ui-signal.js'));
  const backend = 'files_to_modify:\n  - src/AcmeBackend/Estado.cs\n  - tests/e2e/estado.spec.ts\n';
  const enCuerpo = uiStory(backend, '## Tests\n\nCorre tests/e2e/estado.spec.ts contra el panel.\n');
  assert.equal(uiDetect(enCuerpo), true, 'la story entera');
  assert.equal(ui.uiSignalDetail(enCuerpo).signal, 'cuerpo');
  assert.equal(ui.touchesUiParts(fmOf(enCuerpo), enCuerpo.split(/^---\s*$/m).slice(2).join('---')), true, 'por partes');
  assert.equal(qaGuide.isUiStory(enCuerpo, fmOf(enCuerpo)), true, 'la guía del tester');
  const conTsx = uiStory(backend + '  - src/components/Estado.tsx\n');
  assert.equal(uiDetect(conTsx), true, 'la story entera');
  assert.equal(ui.uiSignalDetail(conTsx).signal, 'extension');
  assert.equal(qaGuide.isUiStory(conTsx, fmOf(conTsx)), true, 'la guía del tester');
  assert.equal(ui.proseDropNotice(ui.uiSignalDetail(conTsx)), null, 'sin baja que decir');
});

test('detector UI: una prueba de navegador que la story CREA sigue contando; la del encabezado que no cuenta se avisa', () => {
  const ui = require(path.join(SCRIPTS, 'lib', 'ui-signal.js'));
  const crea = uiStory('files_to_create:\n  - projects/admin/panel.component.ts\n  - tests/e2e/panel.spec.ts\n');
  assert.deepEqual([uiDetect(crea), ui.uiSignalDetail(crea).signal], [true, 'lista'], 'la crea: es un escenario suyo');
  assert.equal(qaGuide.isUiStory(crea, fmOf(crea)), true, 'la guía del tester');
  const idEnEncabezado = uiStory(LISTAS_CS + 'scenarios:\n  - E2E-1 login en el panel\n');
  const d = ui.uiSignalDetail(idEnEncabezado);
  assert.deepEqual([d.ui, d.dropReason], [false, 'navegador'], 'un E2E-n del encabezado no cuenta, y la baja se dice');
  assert.ok(ui.proseDropNotice(d));
  // CRLF y la marca de orden de bytes (BOM): el encabezado se reconoce igual por los dos caminos
  const backend = uiStory('files_to_modify:\n  - src/AcmeBackend/Estado.cs\n  - tests/e2e/estado.spec.ts\n');
  const crlf = backend.replace(/\n/g, '\r\n');
  assert.equal(uiDetect(crlf), false, 'CRLF, la story entera');
  assert.equal(qaGuide.isUiStory(crlf, (crlf.match(/^---\r?\n([\s\S]*?)\r?\n---/) || [])[1]), false, 'CRLF, la guía del tester');
  assert.equal(uiDetect('﻿' + backend), false, 'con BOM');
});

test('detector UI: una tanda de pipelines que nombra el frente marca pantalla aunque las listas sean de backend', () => {
  const casos = [
    'pipelines:\n  B-frontend:\n    status: pending\n',
    'Pipelines:\n  B-frontend:\n    status: pending\n',
    'tandas:\n  - nombre: B-frontend\n',
    'repo: acme-frontend\n',
    'repos:\n  - AcmeBackend\n  - AcmeFrontEnd\n',
    'target_repos: [AcmeFrontEnd]\n',
    'target_repo: AcmeFrontEnd\n',
    'tags:\n  - backend\n  - frontend\n',
  ];
  for (const c of casos) assert.equal(uiDetect(uiStory(LISTAS_CS + c)), true, `es pantalla: ${c.trim()}`);
});

// Un script no es una pantalla: un gate de un repo que se llama FrontEnd no hace de pantalla a la story que lo toca.
// Lo que decide es la extensión o la carpeta del archivo; el nombre del repo sigue contando para el resto.
test('detector UI: un script o un archivo de CI dentro de un repo del frente no marca pantalla', () => {
  const casos = [
    'files_to_modify:\n  - "(AcmeFrontEnd) scripts/e2e-gate.sh"\n',
    'files_to_modify:\n  - "(AcmeFrontEnd) scripts/e2e-gate.test.js"\n',
    'files_to_modify:\n  - AcmeFrontEnd/azure-pipelines.yml\n',
    'files_to_modify:\n  - AcmeFrontEnd/tools/medir.py\n',
    'files_to_modify:\n  - AcmeFrontEnd/.github/workflows/ci.yml\n',
  ];
  for (const c of casos) assert.equal(uiDetect(uiStory(c)), false, `no es pantalla: ${c.trim()}`);
  assert.equal(uiDetect(uiStory('files_to_modify:\n  - "(AcmeFrontEnd) src/hooks/useAlgo.ts"\n')), true,
    'un .ts del frente sigue siendo pantalla por el nombre del repo');
  assert.equal(uiDetect(uiStory('files_to_modify:\n  - "(AcmeFrontEnd) scripts/e2e-gate.sh"\n  - "(AcmeFrontEnd) src/hooks/useAlgo.ts"\n')), true,
    'con un archivo del frente en otra entrada, la story sigue siendo de pantalla');
  assert.equal(uiDetect(uiStory('files_to_modify:\n  - AcmeFrontEnd/scripts/Panel.tsx\n')), true,
    'una extensión de pantalla manda aunque esté en scripts/');
  assert.equal(uiDetect(uiStory('files_to_modify:\n  - AcmeFrontEnd/src/components/scripts/carga.ts\n')), true,
    'bajo una carpeta de pantalla manda la carpeta');
  assert.equal(uiDetect(uiStory('files_to_modify:\n  - AcmeFrontEnd/scripts/build-form.ts\n')), false,
    'un .ts de la carpeta de scripts del repo es un script');
  assert.equal(uiDetect(uiStory('files_to_modify:\n  - AcmeFrontEnd/tools/arrancar.cmd\n  - AcmeFrontEnd/tools/arrancar.psm1\n')), false,
    'otras extensiones de script');
  assert.equal(uiDetect(uiStory('files_to_modify:\n  frontend:\n    - scripts/e2e-gate.sh\n')), true,
    'la llave que agrupa por repo sigue nombrando el frente (lado seguro)');
});

// Un id de escenario de navegador cuenta como fila de la tabla de pruebas de la story; citado en la prosa, en el
// frontmatter o en otra tabla (dependencias, trazabilidad) puede ser de otra story.
test('detector UI: un «E2E-n» marca pantalla sólo como fila de la tabla de pruebas de la story', () => {
  const fm = LISTAS_CS;
  assert.equal(uiDetect(uiStory(fm, '## Tests\n\n| ID | Test |\n|---|---|\n| E2E-1 | el panel abre |\n')), true, 'fila de la tabla de pruebas');
  assert.equal(uiDetect(uiStory(fm, '### Tests (3)\n\n| ID | Test |\n|---|---|\n| `E2E-2.1` | flujo |\n')), true, 'con el id entre comillas');
  assert.equal(uiDetect(uiStory(fm, 'La prueba E2E-4.5.9 de la otra story quedó como fixme.\n')), false, 'citado en la prosa');
  assert.equal(uiDetect(uiStory(fm, 'E2E-1: el usuario abre el panel\n')), true, 'encabezando la línea');
  assert.equal(uiDetect(uiStory(fm, '- E2E-2: filtra la lista\n')), true, 'tras una viñeta');
  assert.equal(uiDetect(uiStory(fm, '**Escenario E2E-3**: guarda el formulario\n')), true, 'tras «Escenario», en negrita');
  assert.equal(uiDetect(uiStory(fm + 'notas:\n  - summary: "los tests E2E-6.1.20 de la 6.1 se rompieron"\n')), false, 'citado en el frontmatter');
  assert.equal(uiDetect(uiStory(fm, '## Dependencies\n\n| Escenario | Prueba |\n|---|---|\n| `E2E-2.4.HW.1` — hardware | AT-1 |\n')), false,
    'fila de otra tabla');
  assert.equal(uiDetect(uiStory(fm, '## Tests\n\nCorre con Playwright E2E contra la app.\n')), true, 'la mención de Playwright E2E sigue marcando');
});

test('detector UI: las listas con otra llave (files, files_to_reference, files_to_delete) cuentan', () => {
  const casos = [
    'files:\n  - AcmeFrontEnd/src/x.ts\n',
    'files_to_reference:\n  - AcmeFrontEnd/src/x.ts\n',
    'files_to_delete:\n  - AcmeFrontEnd/src/x.ts\n',
    'Files_To_Modify:\n  - AcmeFrontEnd/src/x.ts\n',
    'tanda:\n  files:\n    - AcmeFrontEnd/src/x.ts\n',
    'files_to_modify: ["AcmeFrontEnd/src/x.ts", "src/AcmeBackend/A.cs"]\n',
    'files_to_modify:\n  - action: modify\n    path: AcmeFrontEnd/src/x.ts\n',
    'files_to_modify: |\n  src/AcmeBackend/A.cs\n  AcmeFrontEnd/src/x.ts\n',
    'files_to_modify: [src/pages/Panel.tsx, src/AcmeBackend/A.cs]\n',
    'files_to_modify:\n  - action: modify\n    path: src/pages/Panel.tsx\n',
  ];
  for (const c of casos) assert.equal(uiDetect(uiStory(c)), true, `es pantalla: ${c.trim()}`);
});

test('detector UI: un .md bajo una carpeta de frente no es pantalla; un .ts en la misma carpeta sí', () => {
  const noUi = [
    'files_to_modify:\n  - ../AcmeFrontEnd/CLAUDE.md\n',
    'files_to_modify:\n  - "(Acme/FrontEnd) CLAUDE.md"\n',
    'files_to_modify:\n  - AcmeFrontEnd/notas.txt\n',
    'files_to_modify: ["AcmeFrontEnd/CLAUDE.md"]\n',
  ];
  for (const c of noUi) assert.equal(uiDetect(uiStory(c)), false, `documento, no pantalla: ${c.trim()}`);
  const ui = [
    'files_to_modify:\n  - AcmeFrontEnd/src/x.ts\n',
    'files_to_modify:\n  - AcmeFrontEnd/docs/intro.mdx\n',
    'files_to_modify:\n  - AcmeFrontEnd/src/pages/acerca.md\n',
    'files_to_modify:\n  - README.md y AcmeFrontEnd/src/hooks/useX.ts\n',
    'files_to_modify: [AcmeFrontEnd/CLAUDE.md, AcmeFrontEnd/src/x.ts]\n',
  ];
  for (const c of ui) assert.equal(uiDetect(uiStory(c)), true, `pantalla: ${c.trim()}`);
});

test('detector UI: el nombre declarado en fe_paths sólo en la prosa no marca si hay listas; sin listas sí', () => {
  const repo = uiFixtureRepo('evidence:\n  fe_paths:\n    - acme-panel\n');
  const driver = 'driver: "el acme-panel consume este endpoint"\n';
  assert.equal(uiDetect(uiStory(driver + LISTAS_CS), repo), false, 'con listas de backend, la prosa no decide');
  assert.equal(uiDetect(uiStory(driver), repo), true, 'sin listas, la prosa de respaldo sí');
  assert.equal(uiDetect(uiStory('files_to_modify:\n  - acme-panel/src/Estado.ts\n'), repo), true, 'en la lista, sí');
  fs.rmSync(repo, { recursive: true, force: true });
});

test('detector UI: una nota de pipelines que dice que el frente es otra story sigue marcando (lado seguro, dicho)', () => {
  const s = uiStory(LISTAS_CS + 'pipelines:\n  A-backend:\n    status: in-progress\n    note: "el frontend es la 7.9"\n');
  assert.equal(uiDetect(s), true, 'una nota de la tanda cuenta: mejor sobre-detectar que dejar pasar una pantalla');
});

// Formas de escribir las listas que el detector podría leer mal.
// Ninguna está en el corpus medido salvo la prosa dentro de una lista; cada caso lleva su gemelo que no cambia.
test('detector UI: una lista agrupada por repo con la llave del frente marca pantalla (en bloque, como item-mapa y entre llaves)', () => {
  const casos = [
    'files_to_modify:\n  frontend:\n    - src/hooks/useX.ts\n  backend:\n    - Api/X.cs\n',
    'files_to_modify:\n  - frontend:\n    - src/lib/api.ts\n  - Api/X.cs\n',
    'files_to_modify:\n  - FrontEnd: src/pages/Home.ts\n  - Api: src/X.cs\n',
    'files_to_modify:\n  Front-End:\n    - src/lib/api.ts\n  Api:\n    - src/X.cs\n',
    'files_to_modify: {frontend: [src/hooks/useX.ts], backend: [Api/X.cs]}\n',
  ];
  for (const c of casos) assert.equal(uiDetect(uiStory(c)), true, `es pantalla: ${c.trim()}`);
  const repo = uiFixtureRepo('evidence:\n  fe_paths:\n    - acme-panel\n');
  assert.equal(uiDetect(uiStory('files_to_modify:\n  acme-panel:\n    - src/Estado.ts\n  AcmeBackend:\n    - Api/X.cs\n'), repo), true,
    'el nombre declarado como llave de la lista también');
  fs.rmSync(repo, { recursive: true, force: true });
  assert.equal(uiDetect(uiStory('files_to_modify:\n  backend:\n    - Api/X.cs\n')), false, 'gemelo: agrupada sólo con backend');
});

test('detector UI: la prosa dentro de una lista de archivos (why:, description:, una nota pegada a la ruta) no marca pantalla', () => {
  const noUi = [
    'files_to_modify:\n  - path: Api/X.cs\n    why: el frontend necesita este campo\n',
    'files_to_modify:\n  - path: AcmeFrontEnd/CLAUDE.md\n    description: documentar la regla del frontend\n',
    'files_to_modify:\n  - "Api/X.cs — el Frontend de la 4.2 lo consume"\n',
  ];
  for (const c of noUi) assert.equal(uiDetect(uiStory(c)), false, `prosa en la lista, no pantalla: ${c.trim()}`);
  const ui = [
    'files_to_modify:\n  - path: AcmeFrontEnd/src/x.ts\n    why: un campo nuevo\n',
    'files_to_modify:\n  - "(Acme/FrontEnd) src/hooks/useX.ts"\n',
    'files_to_modify:\n  - "Api/X.cs y AcmeFrontEnd/src/x.ts"\n',
  ];
  for (const c of ui) assert.equal(uiDetect(uiStory(c)), true, `gemelo, pantalla: ${c.trim()}`);
});

test('detector UI: un # dentro de comillas no corta la entrada; un comentario de verdad sí', () => {
  assert.equal(uiDetect(uiStory('files_to_modify: ["Api/X.cs (AC #2)", "AcmeFrontEnd/src/x.ts"]\n')), true, 'corchetes');
  assert.equal(uiDetect(uiStory('files_to_modify:\n  - "Api/X.cs #2 y AcmeFrontEnd/src/x.ts"\n')), true, 'item entre comillas');
  assert.equal(uiDetect(uiStory('files_to_modify:\n  - Api/X.cs  # lo usa el frontend\n')), false, 'gemelo: comentario YAML');
});

test('detector UI: un número de story, una versión o N/A no cuentan como archivo declarado', () => {
  const titulo = 'title: "Frontend: panel de estado"\n';
  for (const c of ['files_to_modify:\n  - TBD (se define en la story 7.2)\n', 'files_to_modify:\n  - N/A por ahora\n',
    'files_to_modify:\n  - "pendiente: la v2.0 sobre Node.js"\n']) {
    assert.equal(uiDetect(uiStory(titulo + c)), true, `no declara archivos, la prosa cuenta: ${c.trim()}`);
  }
  assert.equal(uiDetect(uiStory('files_to_modify:\n  - AcmeFrontEnd/CLAUDE.md (regla de la story 7.6)\n')), false,
    'un documento con una nota que nombra otra story sigue siendo sólo documento');
  assert.equal(uiDetect(uiStory(titulo + 'files_to_modify:\n  - src/AcmeBackend/A.cs\n')), false, 'gemelo: un archivo de verdad apaga la prosa');
});

test('detector UI: un documento con ancla, número de línea, puntuación final o espacios en el nombre sigue siendo documento', () => {
  const noUi = ['AcmeFrontEnd/CLAUDE.md#reglas', 'AcmeFrontEnd/CLAUDE.md:12', 'AcmeFrontEnd/CLAUDE.md.',
    '"AcmeFrontEnd/CLAUDE.md;"', 'AcmeFrontEnd/docs/Guia de uso.md'];
  for (const e of noUi) assert.equal(uiDetect(uiStory(`files_to_modify:\n  - ${e}\n`)), false, `documento: ${e}`);
  assert.equal(uiDetect(uiStory('files_to_modify:\n  - AcmeFrontEnd/src/x.ts:12\n')), true, 'gemelo: código con número de línea');
});

test('detector UI: files-to-modify y filesToModify también son listas de archivos', () => {
  for (const k of ['files-to-modify', 'filesToModify', 'filesToCreate']) {
    assert.equal(uiDetect(uiStory(`${k}:\n  - AcmeFrontEnd/src/x.ts\n`)), true, `${k} con el frente`);
    assert.equal(uiDetect(uiStory(`title: "Frontend: panel"\n${k}:\n  - src/AcmeBackend/A.cs\n`)), false,
      `${k} declara archivos: la prosa no decide`);
  }
});

// T7-T8: los controles de marker.js con el veredicto nuevo, y la baja dicha en una línea.
function uiMarkerFixture(tag, fmBody) {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), `mk-ui718-${tag}-`));
  const repo = path.join(fakeHome, 'repo');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });
  const storyPath = path.join(repo, 'specs', 'story-9.1.md');
  fs.writeFileSync(storyPath, uiStory('status: in-progress\n' + fmBody, '# Story 9.1\n\n## Acceptance Criteria\n\n1. responde 200.\n'));
  const SID = `ui718-${tag}`;
  writeFakeMarker(fakeHome, SID, { storyId: '9.1', storyPath, repoPath: repo,
    stepsCompleted: [0, 1, 2, 3, 4, 5, 6, 7], stepsPending: [8] });
  return { fakeHome, SID, storyPath };
}
const BAJA_RE = /se trata como SIN pantalla/g;

test('marker: una story de backend con /frontend en el driver acepta el PASS sin evidencia de navegador', () => {
  const { spawnSync } = require('node:child_process');
  const f = uiMarkerFixture('pass', 'driver: "GET /api/admin/algo/frontend responde sin sesion"\n' + LISTAS_CS);
  const r = spawnSync(process.execPath, [MARKER, 'mark-dod-runtime-checked', '{"verdict":"PASS"}'], { ...markerEnv(f.SID, f.fakeHome) });
  assert.equal(r.status, 0, `no tiene que rechazar: ${r.stderr}`);
  assert.doesNotMatch(r.stderr || '', /RECHAZADO — story de UI/);
  const m = JSON.parse(fs.readFileSync(path.join(f.fakeHome, '.claude', '.tycon-pipeline', 'active', `${f.SID}.json`), 'utf8'));
  assert.equal(m.dodRuntimeChecked, true);
  fs.rmSync(f.fakeHome, { recursive: true, force: true });
});

test('marker: la baja por prosa se avisa en una línea', () => {
  const { spawnSync } = require('node:child_process');
  const comandos = [
    ['mark-dod-runtime-checked', '{"verdict":"PASS"}'],
    ['set-check', 'dod', 'green', '--manual'],
    ['complete-step', '8'],
  ];
  const correr = (f, args) => spawnSync(process.execPath, [MARKER, ...args], { ...markerEnv(f.SID, f.fakeHome) });
  // La baja por la prosa (la ruta HTTP del driver) y la baja por un documento del frente en las listas.
  const bajas = [
    ['prosa', 'driver: "GET /api/admin/algo/frontend responde sin sesion"\n' + LISTAS_CS, /en la prosa/],
    ['doc', 'files_to_modify:\n  - ../AcmeFrontEnd/CLAUDE.md\n  - src/AcmeBackend/AcmePlugin.cs\n', /en documentos \(\.md\/\.txt\)/],
  ];
  for (const [tag, fm, motivo] of bajas) {
    for (const args of comandos) {
      const f = uiMarkerFixture(`${tag}-${args[0]}`, fm);
      const r = correr(f, args);
      const n = ((r.stderr || '').match(BAJA_RE) || []).length;
      assert.equal(n, 1, `${tag} · ${args.join(' ')}: la baja se dice UNA vez (dijo ${n})\n${r.stderr}`);
      assert.match(r.stderr, motivo, `${tag} · ${args.join(' ')}: con su motivo`);
      assert.match(r.stderr, /declará sus archivos en files_to_modify/);
      fs.rmSync(f.fakeHome, { recursive: true, force: true });
    }
  }
  // Controles: una story de backend sin ninguna mención y una de pantalla de verdad no dicen nada.
  const controles = [['backend', LISTAS_CS], ['pantalla', 'files_to_modify:\n  - src/pages/Panel.tsx\n']];
  for (const [tag, fm] of controles) {
    for (const args of comandos) {
      const f = uiMarkerFixture(`ctl-${tag}-${args[0]}`, fm);
      const r = correr(f, args);
      assert.doesNotMatch(r.stderr || '', BAJA_RE, `${tag} · ${args.join(' ')}: no hay baja que decir`);
      fs.rmSync(f.fakeHome, { recursive: true, force: true });
    }
  }
});

// ── evidencia DoD de los hooks — repo del producto + companions declarados, no hermanos por
// vecindad: los story-id
// COLISIONAN entre productos (una "1.4" existe en varios repos), así que un `1.4-*.md` de un
// hermano NO declarado satisfaría el check de evidencia del producto equivocado.
const opcHook = require(path.join(SCRIPTS, 'on-pre-commit.js'));
const ofwHook = require(path.join(SCRIPTS, 'on-frontmatter-write.js'));
function dodFixture(declareCompanion) {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'dodev-'));
  const repoA = path.join(ws, 'RepoA');
  fs.mkdirSync(path.join(repoA, '.git'), { recursive: true });
  fs.mkdirSync(path.join(repoA, 'specs', 'stories'), { recursive: true });
  const repoB = path.join(ws, 'RepoB');
  fs.mkdirSync(path.join(repoB, '.git'), { recursive: true });
  fs.mkdirSync(path.join(repoB, 'specs', 'stories'), { recursive: true }); // hermano estilo spec-repo
  const bDod = path.join(repoB, '.advisors', 'dod-runtime');
  fs.mkdirSync(bDod, { recursive: true });
  fs.writeFileSync(path.join(bDod, '1.4-2026-08-14T00-00-00Z.md'), '# evidencia de OTRO producto — AC #1\n');
  if (declareCompanion) {
    fs.mkdirSync(path.join(repoA, '.tycon'), { recursive: true });
    fs.writeFileSync(path.join(repoA, '.tycon', 'advisors.yaml'),
      'evidence:\n  companion_repos:\n    - RepoB\n');
  }
  return { ws, repoA, repoB };
}

test('findDodEvidence: evidencia de un hermano NO declarado con el mismo story-id NO se atribuye', () => {
  const f = dodFixture(false);
  assert.equal(opcHook.findDodEvidence(f.repoA, '1.4'), null);
  fs.rmSync(f.ws, { recursive: true, force: true });
});

test('findDodEvidence: companion declarado, repo propio y subproyecto SÍ aportan', () => {
  const f = dodFixture(true);
  const found = opcHook.findDodEvidence(f.repoA, '1.4');
  assert.ok(found && found.path.includes('RepoB'), 'companion declarado debe aportar');
  // repo propio
  const aDod = path.join(f.repoA, '.advisors', 'dod-runtime');
  fs.mkdirSync(aDod, { recursive: true });
  fs.writeFileSync(path.join(aDod, '2.2-2026-08-14T00-00-00Z.md'), '# propia\n');
  assert.ok(opcHook.findDodEvidence(f.repoA, '2.2'), 'evidencia del propio repo debe seguir contando');
  // subproyecto (monorepo, 1 nivel)
  const subDod = path.join(f.repoA, 'webapp', '.advisors', 'dod-runtime');
  fs.mkdirSync(subDod, { recursive: true });
  fs.writeFileSync(path.join(subDod, '3.3-2026-08-14T00-00-00Z.md'), '# del subproyecto\n');
  assert.ok(opcHook.findDodEvidence(f.repoA, '3.3'), 'evidencia de un subproyecto del repo debe contar');
  fs.rmSync(f.ws, { recursive: true, force: true });
});

test('findRepoRoots (on-frontmatter-write): repo de la story + companions declarados — no todos los hermanos git', () => {
  const f = dodFixture(false);
  const story = path.join(f.repoA, 'specs', 'stories', '1-4-x.md');
  fs.writeFileSync(story, '---\nstory: "1.4"\n---\n');
  const roots = ofwHook.findRepoRoots(story);
  assert.ok(roots.some((r) => path.resolve(r) === path.resolve(f.repoA)), 'el repo de la story tiene que estar');
  assert.ok(!roots.some((r) => r.includes('RepoB')), `hermano NO declarado no puede estar: ${JSON.stringify(roots)}`);
  fs.rmSync(f.ws, { recursive: true, force: true });
});

test('findRepoRoots (on-frontmatter-write): companion declarado SÍ entra', () => {
  const f = dodFixture(true);
  const story = path.join(f.repoA, 'specs', 'stories', '1-4-x.md');
  fs.writeFileSync(story, '---\nstory: "1.4"\n---\n');
  const roots = ofwHook.findRepoRoots(story);
  assert.ok(roots.some((r) => r.includes('RepoB')), JSON.stringify(roots));
  fs.rmSync(f.ws, { recursive: true, force: true });
});

// ── Casos de una revisión ciega ──────────────────────────────────────────────
const ecLib = require(path.join(SCRIPTS, 'lib', 'evidence-config.js'));
const uiLib = require(path.join(SCRIPTS, 'lib', 'ui-signal.js'));

test('F2: el detector de UI encuentra fe_paths aunque le pasen un SUBDIR del repo (cwd de un commit anidado)', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'uisub-'));
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  fs.mkdirSync(path.join(repo, '.tycon'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.tycon', 'advisors.yaml'), 'evidence:\n  fe_paths:\n    - mi-lab\n');
  const sub = path.join(repo, 'mi-lab');
  fs.mkdirSync(sub, { recursive: true });
  const story = '---\nstory: "1.1"\nfiles_to_modify:\n  - mi-lab/src/panel.ts\n---\ncuerpo sin e2e\n';
  assert.equal(uiLib.storyTouchesUi(story, repo), true, 'con el repo root anda');
  assert.equal(uiLib.storyTouchesUi(story, sub), true, 'con un SUBDIR del repo tiene que subir hasta .git y andar igual');
  fs.rmSync(repo, { recursive: true, force: true });
});

test('F3: el parser del bloque evidence acepta formatos YAML válidos (same-indent, flow style, quotes+comentario)', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ecfmt-'));
  fs.mkdirSync(path.join(repo, '.tycon'), { recursive: true });
  const w = (yaml) => { fs.writeFileSync(path.join(repo, '.tycon', 'advisors.yaml'), yaml); return ecLib.parseEvidenceConfig(repo); };
  // (a) items al MISMO indent que la key (YAML válido)
  let r = w('evidence:\n  companion_repos:\n  - NoExisteA\n');
  assert.deepEqual(r.missing, ['NoExisteA'], `same-indent: ${JSON.stringify(r)}`);
  // (b) flow style inline
  r = w('evidence:\n  companion_repos: [NoExisteB]\n  fe_paths: [tokenB]\n');
  assert.deepEqual(r.missing, ['NoExisteB'], `flow companion: ${JSON.stringify(r)}`);
  assert.deepEqual(r.fePaths, ['tokenB'], `flow fe_paths: ${JSON.stringify(r)}`);
  // (c) quoteado + comentario inline: el comentario se pela ANTES que las quotes
  r = w('evidence:\n  fe_paths:\n    - "tokenC"  # el FE\n');
  assert.deepEqual(r.fePaths, ['tokenC'], `quotes+comment: ${JSON.stringify(r)}`);
  // (d) el formato block clásico sigue andando
  r = w('evidence:\n  fe_paths:\n    - tokenD\n');
  assert.deepEqual(r.fePaths, ['tokenD']);
  fs.rmSync(repo, { recursive: true, force: true });
});

// ── El gate E2E del merge cubre las apps que la entrega TOCÓ ──────────────────────────────
//
// Ejemplo: el `FrontEnd` de un producto es un monorepo de 4 apps. Si `.tycon/advisors.yaml` sólo pudiera declarar
// UNA (`frontend_dir`), el merge de una story —una entrega de pedidos y catálogo— correría los E2E de stock: no
// fallaría, ejercería otra cosa. Un control que mira la app equivocada es indistinguible de un control que
// anda.
test('GateMerge_CubreLasAppsTocadas', () => {
  const pipeline = require(path.join(SCRIPTS, 'pipeline.js'));
  const { e2eConfig, selectE2eApps } = pipeline;

  const mkApp = (repo, app) => {
    fs.mkdirSync(path.join(repo, app, 'tests', 'e2e'), { recursive: true });
    fs.writeFileSync(path.join(repo, app, 'playwright.config.ts'), 'export default {};\n');
    fs.writeFileSync(path.join(repo, app, 'tests', 'e2e', 'x.spec.ts'), '// spec\n');
  };

  // ── (a) monorepo que declara TRES apps ────────────────────────────────────────────────
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'e2eapps-'));
  fs.mkdirSync(path.join(repo, '.tycon'), { recursive: true });
  for (const a of ['totora-encargos', 'totora-reserva', 'totora-catalogo']) mkApp(repo, a);
  fs.writeFileSync(
    path.join(repo, '.tycon', 'advisors.yaml'),
    'e2e:\n  frontend_dirs:\n    - totora-encargos\n    - totora-reserva\n    - totora-catalogo\n'
  );

  const cfg = e2eConfig(repo);
  assert.deepEqual(
    (cfg.frontend_dirs || []).map((d) => path.basename(d)),
    ['totora-encargos', 'totora-reserva', 'totora-catalogo'],
    'el resolver tiene que devolver las TRES apps declaradas'
  );
  assert.equal(
    path.basename(cfg.frontend_dir), 'totora-encargos',
    'frontend_dir (escalar) se mantiene para los consumidores viejos: la primera de la lista'
  );

  // ── (b) EL RENGLÓN DE LA STORY: una entrega que toca pedidos y catálogo ejerce LAS DOS ────
  const tocadas = selectE2eApps(cfg, [
    'totora-encargos/src/components/PedidosDelDiaSection.tsx',
    'totora-catalogo/tests/e2e/story-a2-catalogo-detalle-de-ruta.spec.ts',
    'docs/algo.md',
  ]);
  assert.deepEqual(
    tocadas.map((d) => path.basename(d)),
    ['totora-encargos', 'totora-catalogo'],
    'con una entrega de pedidos + catálogo el gate tiene que correr esas DOS, no stock'
  );

  // ── (c) sin lista de cambios (no se pudo computar) → TODAS, nunca menos ────────────────
  assert.equal(selectE2eApps(cfg, undefined).length, 3, 'sin delta se corren todas (fail-safe)');
  assert.equal(selectE2eApps(cfg, []).length, 3, 'lista vacía = desconocido → todas');

  // ── (d) una entrega que no toca ninguna app declarada no corre E2E de nadie ────────────
  assert.deepEqual(selectE2eApps(cfg, ['README.md', 'scripts/deploy.sh']), [],
    'sin app tocada no hay E2E que correr');

  // ── (e) compatibilidad hacia atrás: el escalar de siempre sigue funcionando ────────────
  const viejo = fs.mkdtempSync(path.join(os.tmpdir(), 'e2eold-'));
  fs.mkdirSync(path.join(viejo, '.tycon'), { recursive: true });
  mkApp(viejo, 'totora-reserva');
  fs.writeFileSync(
    path.join(viejo, '.tycon', 'advisors.yaml'),
    'e2e:\n  frontend_dir: totora-reserva\n'
  );
  const cfgViejo = e2eConfig(viejo);
  assert.equal(path.basename(cfgViejo.frontend_dir), 'totora-reserva');
  assert.deepEqual((cfgViejo.frontend_dirs || []).map((d) => path.basename(d)),
    ['totora-reserva'], 'el escalar se normaliza a una lista de uno');
  assert.deepEqual(
    selectE2eApps(cfgViejo, ['totora-reserva/src/x.tsx']).map((d) => path.basename(d)),
    ['totora-reserva']
  );

  fs.rmSync(repo, { recursive: true, force: true });
  fs.rmSync(viejo, { recursive: true, force: true });
});

// ── Los caminos que un test con sólo paths relativos NO ejercería ─────────────────────────────
//
// Un test que sólo pasa paths REPO-RELATIVOS no atrapa el modo de falla más grave: con paths ABSOLUTOS —que es lo
// que `marker.filesTouched` guarda, y step-07c lo declara fuente válida de `--changed`— la selección daría `[]`, el
// consumidor no lo rescataría (`[] || x` devuelve `[]` en JS) y el gate saldría 0 SIN correr un solo E2E. Un
// control diciendo verde sin haber ejercido nada: exactamente lo que esta función existe para impedir.
test('GateMerge_NormalizaLaFormaDeLosPaths', () => {
  const { e2eConfig, selectE2eApps } = require(path.join(SCRIPTS, 'pipeline.js'));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'e2enorm-'));
  fs.mkdirSync(path.join(repo, '.tycon'), { recursive: true });
  for (const a of ['totora-encargos', 'totora-reserva', 'totora-catalogo']) {
    fs.mkdirSync(path.join(repo, a, 'tests', 'e2e'), { recursive: true });
    fs.writeFileSync(path.join(repo, a, 'playwright.config.ts'), 'export default {};\n');
    fs.writeFileSync(path.join(repo, a, 'tests', 'e2e', 'x.spec.ts'), '// spec\n');
  }
  fs.writeFileSync(path.join(repo, '.tycon', 'advisors.yaml'),
    'e2e:\n  frontend_dirs: [totora-encargos, totora-reserva, totora-catalogo]  # las 3 con navegador\n' +
    '  shared_paths:\n    - totora-encargos/src\n');
  const cfg = e2eConfig(repo);
  const bn = (r) => r.map((d) => path.basename(d)).sort();

  // (a) flow style CON comentario inline: no debe guardar "[<app>," como dir basura.
  assert.deepEqual(bn(cfg.frontend_dirs), ['totora-catalogo', 'totora-encargos', 'totora-reserva'],
    `flow+comentario inline: ${JSON.stringify(cfg.frontend_dirs)}`);

  // (b) EL BUG: paths ABSOLUTOS (la forma de marker.filesTouched) tienen que seleccionar igual.
  assert.deepEqual(
    bn(selectE2eApps(cfg, [path.join(repo, 'totora-catalogo', 'tests', 'e2e', 'x.spec.ts')])),
    ['totora-catalogo'],
    'con path ABSOLUTO tiene que seleccionar la app — devolver [] hace que el gate corra 0 suites y salga verde');
  // (b2) @story-8.115 @ac-12: la caja no cuenta (la Mac y Windows no la distinguen): una app escrita con otra caja se
  // selecciona igual, y no se pierde en silencio al lado de otra
  assert.deepEqual(
    bn(selectE2eApps(cfg, [path.join(repo, 'Totora-Catalogo', 'tests', 'e2e', 'x.spec.ts'), path.join(repo, 'totora-reserva', 'a.ts')])),
    ['totora-catalogo', 'totora-reserva'],
    'una app con otra caja no se pierde');

  // (c) relativo a un ANCESTRO del repo (lo que da `git diff` si la raíz git está más arriba).
  assert.deepEqual(
    bn(selectE2eApps(cfg, [path.basename(repo) + '/totora-reserva/tests/e2e/x.spec.ts'])),
    ['totora-reserva']);

  // (d) entrecomillado + escapes octales de git (core.quotePath viene ON por default).
  assert.deepEqual(
    bn(selectE2eApps(cfg, ['"totora-catalogo/src/p\\303\\241gina.tsx"'])),
    ['totora-catalogo'], 'los paths con acentos llegan escapados de git diff');

  // (e) CÓDIGO COMPARTIDO: en este monorepo lo común vive dentro de totora-encargos/src y las
  //     otras apps lo importan — tocarlo tiene que ejercer LAS TRES, no sólo pedidos.
  assert.deepEqual(bn(selectE2eApps(cfg, ['totora-encargos/src/components/Algo.tsx'])),
    ['totora-catalogo', 'totora-encargos', 'totora-reserva'],
    'un cambio en el código compartido deja de ejercer sólo su carpeta');

  // (f) NADA cae dentro del repo → "no sé", NO "ninguna app": se corren todas (fail-safe).
  assert.equal(selectE2eApps(cfg, ['/tmp/otro-repo/x.ts', '../fuera/y.ts']).length, 3,
    'entrada 100% fuera del repo = indecidible → todas, nunca cero');

  // (g) cambios REALES del repo que no son de ninguna app → sigue siendo "ninguna tocada".
  assert.deepEqual(selectE2eApps(cfg, ['README.md']), []);

  fs.rmSync(repo, { recursive: true, force: true });
});

// ── symlinks: el caso PARCIAL que pierde una app en silencio ──────────────────────────────────
//
// En macOS `/tmp` es symlink a `/private/tmp` y el TMPDIR real vive bajo `/var/folders`. Si el
// `--repo` y los paths de `--changed` vienen resueltos distinto, `path.relative` los ve fuera del
// repo. Lo grave es el caso PARCIAL: el fail-safe "no sé → todas" sólo dispara si fallan TODOS,
// así que con UN path mal resuelto se perdería esa app sin un solo aviso.
// ── Avisar antes de implementar una spec vieja ────────────────────────────────────────────────
//
// Ejemplo: una story lleva 2.5 meses en `ready-for-dev`. Al revalidarla aparecen correcciones de fondo — entre
// ellas que el esqueleto manda a llamar `PluginManager.GetLoadedPlugin(name)`, un método que NO EXISTE. Sin
// revalidar, la story manda a escribir código que no compila. El spec no envejece solo: el código que cita se
// mueve abajo.
test('SpecStale_AvisaSegunAntiguedadYSeApagaAlRevalidar', () => {
  const { computeSpecStaleness } = require(path.join(SCRIPTS, 'pipeline.js'));
  const hoy = Date.parse('2026-08-25T12:00:00Z');
  const hace = (d) => new Date(hoy - d * 86400000).toISOString().slice(0, 10);

  // (a) vieja → avisa, y dice cuántos días y de qué campo salió
  const v = computeSpecStaleness({ created: hace(90) }, hoy);
  assert.ok(v, '90 días con default 75 tiene que avisar');
  assert.equal(v.dias_sin_revalidar, 90);
  assert.equal(v.campo_usado, 'created');
  assert.match(v.aviso, /archivo:línea/, 'el aviso tiene que decir QUÉ reverificar, no sólo que es vieja');
  assert.match(v.aviso, /revalidated/, 'y cómo apagarlo');

  // (b) reciente → silencio
  assert.equal(computeSpecStaleness({ created: hace(10) }, hoy), null);

  // (c) EL RENGLÓN: `revalidated` gana sobre `created` — una story escrita hace un año pero
  //     revalidada la semana pasada NO vuelve a avisar. Sin esto el aviso sería permanente y
  //     el equipo aprendería a ignorarlo.
  assert.equal(computeSpecStaleness({ created: hace(400), revalidated: hace(5) }, hoy), null);
  const rv = computeSpecStaleness({ created: hace(400), revalidated: hace(200) }, hoy);
  assert.equal(rv.campo_usado, 'revalidated');
  assert.equal(rv.dias_sin_revalidar, 200, 'la cuenta arranca en la última revalidación, no en el nacimiento');

  // (d) sin fecha legible NO se inventa antigüedad (una story sin `created:` no es "infinitamente vieja")
  assert.equal(computeSpecStaleness({}, hoy), null);
  assert.equal(computeSpecStaleness({ created: 'TBD' }, hoy), null);
  assert.equal(computeSpecStaleness({ created: '' }, hoy), null);

  // (e) tolera comillas y timestamp completo (las stories escriben las dos formas)
  assert.ok(computeSpecStaleness({ created: '"2026-01-01"' }, hoy));
  assert.ok(computeSpecStaleness({ created: '2026-01-01T10:00:00Z' }, hoy));

  // (f) umbral configurable, y 0 lo apaga del todo
  const prev = process.env.TYCON_STALE_SPEC_DAYS;
  try {
    process.env.TYCON_STALE_SPEC_DAYS = '5';
    assert.ok(computeSpecStaleness({ created: hace(10) }, hoy), 'con umbral 5, 10 días avisa');
    process.env.TYCON_STALE_SPEC_DAYS = '0';
    assert.equal(computeSpecStaleness({ created: hace(9999) }, hoy), null, '0 = apagado');
  } finally {
    if (prev === undefined) delete process.env.TYCON_STALE_SPEC_DAYS;
    else process.env.TYCON_STALE_SPEC_DAYS = prev;
  }
});

// ── La config del PROPIO control es compartida SIEMPRE ───────────────────────────────────────────
//
// Un commit que da de alta el tier crítico en el frontend de un producto y sólo toca `.tycon/advisors.yaml` +
// `.tycon/e2e-critical-specs.txt`, que no caen bajo ninguna app ni bajo `shared_paths`, daría `[]` ("0 apps
// tocadas") y se mergearía a main sin que el tier corra. NO es el fail-safe (hay archivos tocados), es la misma
// clase de bug que motivó `shared_paths`, un nivel más arriba. Sin este test, una edición que rompa el manifest
// se mergea sin que el tier la vea.
test('GateMerge_LaConfigDelControlEsCompartida', () => {
  const { e2eConfig, selectE2eApps } = require(path.join(SCRIPTS, 'pipeline.js'));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'e2eself-'));
  fs.mkdirSync(path.join(repo, '.tycon'), { recursive: true });
  for (const a of ['totora-encargos', 'totora-reserva', 'totora-catalogo']) {
    fs.mkdirSync(path.join(repo, a, 'tests', 'e2e'), { recursive: true });
    fs.writeFileSync(path.join(repo, a, 'playwright.config.ts'), 'export default {};\n');
    fs.writeFileSync(path.join(repo, a, 'tests', 'e2e', 'x.spec.ts'), '// spec\n');
  }
  // Manifest en una ruta NO estándar a propósito: el gate tiene que cubrir la ruta que el repo
  // DECLARA (`cfg.critical_manifest`), no adivinar `.tycon/e2e-critical-specs.txt`.
  fs.mkdirSync(path.join(repo, 'qa'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'qa', 'criticos.txt'), 'x.spec\n');
  fs.writeFileSync(
    path.join(repo, '.tycon', 'advisors.yaml'),
    'e2e:\n  frontend_dirs:\n    - totora-encargos\n    - totora-reserva\n    - totora-catalogo\n' +
    '  critical_manifest: qa/criticos.txt\n'
    // Sin `shared_paths`: el repo NO declaró nada. Es exactamente el caso de un repo sin declarar.
  );
  const cfg = e2eConfig(repo);
  const bn = (xs) => xs.map((d) => path.basename(d));

  // (a) EL RENGLÓN DEL GAP: tocar sólo la config del control ejerce TODAS las apps.
  assert.equal(selectE2eApps(cfg, ['.tycon/advisors.yaml']).length, 3,
    'editar advisors.yaml tiene que correr las 3 apps, no "0 apps tocadas"');
  assert.equal(selectE2eApps(cfg, ['qa/criticos.txt']).length, 3,
    'editar el manifest declarado (ruta no estándar) tiene que correr las 3 apps');
  assert.equal(selectE2eApps(cfg, [path.join(repo, '.tycon', 'advisors.yaml')]).length, 3,
    'también con path ABSOLUTO (lo que guarda marker.filesTouched)');

  // (b) Sin depender de que el repo lo declare — un repo sin shared_paths.
  assert.deepEqual(cfg.shared_paths, [], 'precondición: el repo NO declaró shared_paths');

  // (c) Lo que NO es config del control sigue sin disparar nada (no se volvió "todo es shared").
  assert.deepEqual(selectE2eApps(cfg, ['README.md', 'docs/x.md']), [],
    'un cambio de docs sigue sin correr E2E');
  assert.deepEqual(bn(selectE2eApps(cfg, ['totora-catalogo/src/x.tsx'])), ['totora-catalogo'],
    'la selección por app sigue siendo quirúrgica');

  // (d) Repo SIN manifest: sólo advisors.yaml es propio; no revienta por critical_manifest null.
  fs.writeFileSync(path.join(repo, '.tycon', 'advisors.yaml'),
    'e2e:\n  frontend_dirs:\n    - totora-encargos\n    - totora-reserva\n    - totora-catalogo\n');
  const cfg2 = e2eConfig(repo);
  assert.equal(cfg2.critical_manifest, null);
  assert.equal(selectE2eApps(cfg2, ['.tycon/advisors.yaml']).length, 3);
  assert.deepEqual(selectE2eApps(cfg2, ['qa/criticos.txt']), [],
    'sin manifest declarado, ese archivo es uno más');

  fs.rmSync(repo, { recursive: true, force: true });
});

test('GateMerge_SymlinksNoPierdenApps', () => {
  const { e2eConfig, selectE2eApps } = require(path.join(SCRIPTS, 'pipeline.js'));
  const real = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'e2esym-'));
  fs.mkdirSync(path.join(real, '.tycon'), { recursive: true });
  for (const a of ['totora-encargos', 'totora-catalogo']) {
    fs.mkdirSync(path.join(real, a, 'tests', 'e2e'), { recursive: true });
    fs.writeFileSync(path.join(real, a, 'playwright.config.ts'), 'export default {};\n');
    fs.writeFileSync(path.join(real, a, 'tests', 'e2e', 'x.spec.ts'), '// spec\n');
  }
  fs.writeFileSync(path.join(real, '.tycon', 'advisors.yaml'),
    'e2e:\n  frontend_dirs:\n    - totora-encargos\n    - totora-catalogo\n');

  // Un alias por symlink que apunta al mismo repo — el equivalente de /tmp vs /private/tmp.
  const alias = path.join(fs.realpathSync(os.tmpdir()), `e2esym-alias-${process.pid}`);
  try { fs.unlinkSync(alias); } catch { /* no existía */ }
  fs.symlinkSync(real, alias);

  const bn = (r) => r.map((d) => path.basename(d)).sort();
  const cfg = e2eConfig(real);

  // El caso PARCIAL: uno de los dos paths viene por el alias. Sin el alias, devolvería sólo 1 de 2.
  assert.deepEqual(
    bn(selectE2eApps(cfg, [
      path.join(real, 'totora-encargos', 'tests', 'e2e', 'x.spec.ts'),
      path.join(alias, 'totora-catalogo', 'tests', 'e2e', 'x.spec.ts'),
    ])),
    ['totora-catalogo', 'totora-encargos'],
    'un path por symlink no puede perder su app: el fail-safe no cubre el caso parcial');

  // Y el repo declarado POR el alias con los archivos por la ruta real (el espejo del caso).
  assert.deepEqual(
    bn(selectE2eApps(e2eConfig(alias), [path.join(real, 'totora-catalogo', 'tests', 'e2e', 'x.spec.ts')])),
    ['totora-catalogo']);

  // Un archivo BORRADO en el diff (no existe en disco) sigue seleccionando por su ruta.
  assert.deepEqual(
    bn(selectE2eApps(cfg, [path.join(real, 'totora-catalogo', 'src', 'borrado.tsx')])),
    ['totora-catalogo'], 'un archivo eliminado no se puede resolver, pero su ruta sigue diciendo la app');

  fs.unlinkSync(alias);
  fs.rmSync(real, { recursive: true, force: true });
});

// ── lib/session-id.js — la identidad de la sesión, resuelta en UN solo lugar ──────────────────
// Caso: bajo Codex el CLI resolvería `_nosession` mientras los hooks escriben bajo el session_id real que Codex
// manda en cada payload → el estado quedaría partido en dos SIN dar error: el marker arrancaría huérfano y
// `check-count` leería un ledger vacío ("CERO spawns registrados") con los advisors realmente
// corridos, lo que empujaría al `--trust-ran` y de ahí al `--force-manual`. El eslabón que ata las dos puntas
// es `CODEX_SESSION_ID`, que Codex exporta al ambiente de todo shell del modelo con el MISMO
// valor del payload — o sea que no hace falta que nadie exporte nada.
const sidLib = require(path.join(SCRIPTS, 'lib', 'session-id.js'));

// Corre `fn` con un ambiente de sesión controlado y restaura el original pase lo que pase.
function withSessionEnv(vars, fn) {
  const KEYS = ['CLAUDE_CODE_SESSION_ID', 'TYCON_SESSION_ID', 'CODEX_SESSION_ID'];
  const prev = {};
  for (const k of KEYS) { prev[k] = process.env[k]; delete process.env[k]; }
  Object.assign(process.env, vars);
  try { return fn(); } finally {
    for (const k of KEYS) {
      if (prev[k] === undefined) delete process.env[k]; else process.env[k] = prev[k];
    }
  }
}

test('session-id: la precedencia va payload → Claude Code → override del banco → Codex → sentinel', () => {
  // El payload del hook gana sobre todo: es el id de la sesión que DISPARÓ el evento.
  withSessionEnv({ CLAUDE_CODE_SESSION_ID: 'cc', TYCON_SESSION_ID: 'banco', CODEX_SESSION_ID: 'cdx' }, () => {
    assert.equal(sidLib.resolveSessionId('del-payload'), 'del-payload');
    assert.equal(sidLib.resolveSessionId(), 'cc');
  });
  // Sin Claude Code, el override explícito del banco manda sobre el id nativo: un banco que no
  // puede fijar la identidad de la sesión no puede aislar sus casos.
  withSessionEnv({ TYCON_SESSION_ID: 'banco', CODEX_SESSION_ID: 'cdx' }, () => {
    assert.equal(sidLib.resolveSessionId(), 'banco');
  });
  // Sesión Codex pelada: el id nativo es lo único que hay, y alcanza.
  withSessionEnv({ CODEX_SESSION_ID: 'cdx' }, () => {
    assert.equal(sidLib.resolveSessionId(), 'cdx');
  });
  // Sin ninguno → sentinel (nunca vacío, nunca undefined).
  withSessionEnv({}, () => {
    assert.equal(sidLib.resolveSessionId(), '_nosession');
    assert.equal(sidLib.resolveSessionId(null), '_nosession');
  });
  // Como nombre de archivo, las barras se sanean (un id con `/` escribiría fuera del state dir).
  withSessionEnv({ CODEX_SESSION_ID: 'a/b\\c' }, () => {
    assert.equal(sidLib.sessionIdFileKey(), 'a_b_c');
  });
});

test('session-id: bajo Codex el marker NO cae en _nosession (regresión pasada 1 dorada)', () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'sid-codex-'));
  const CDX = '00000000-0000-4000-8000-000000000001';
  // Ambiente de una sesión Codex de verdad: sin las dos primeras variables de la cadena.
  const env = { ...process.env, ...fakeHomeEnv(fakeHome), USERPROFILE: fakeHome, CODEX_SESSION_ID: CDX };
  delete env.CLAUDE_CODE_SESSION_ID;
  delete env.TYCON_SESSION_ID;

  require('child_process').execFileSync(
    process.execPath,
    [path.join(SCRIPTS, 'marker.js'), 'set', JSON.stringify({ storyId: '7.2', storyPath: '/tmp/r/s.md', repoPath: '/tmp/r' })],
    { env, encoding: 'utf8' },
  );

  const activeDir = path.join(fakeHome, '.claude', '.tycon-pipeline', 'active');
  const escritos = fs.readdirSync(activeDir).filter((f) => f.endsWith('.json'));
  assert.deepEqual(escritos, [`${CDX}.json`],
    'el marker tiene que vivir bajo el id de la sesión Codex, no bajo el sentinel');
  assert.ok(!fs.existsSync(path.join(activeDir, '_nosession.json')),
    'un marker en _nosession es el estado huérfano que rompió la primera pasada dorada');

  // Y la vuelta: el MISMO ambiente lo encuentra (las dos puntas convergen).
  const leido = JSON.parse(require('child_process').execFileSync(
    process.execPath, [path.join(SCRIPTS, 'marker.js'), 'get'], { env, encoding: 'utf8' },
  ));
  assert.equal(leido.storyId, '7.2');
  assert.equal(leido.sessionId, CDX);

  fs.rmSync(fakeHome, { recursive: true, force: true });
});

test('session-id: el ledger que escribe el hook es el que lee el CLI bajo Codex', () => {
  // La falla real de la pasada 1 en su forma exacta: el hook `on-advisor-run` registra el spawn
  // usando el `session_id` del payload; `check-count` cuenta ese ledger resolviendo el id desde
  // el ambiente. Si las dos puntas no dan el mismo valor, los advisors corren de verdad y el
  // conteo informa CERO — con toda honestidad, mirando el archivo equivocado.
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'sid-ledger-'));
  const CDX = '00000000-0000-4000-8000-000000000002';
  const env = { ...process.env, ...fakeHomeEnv(fakeHome), USERPROFILE: fakeHome, CODEX_SESSION_ID: CDX, TYCON_AUTO_SNAPSHOT: '0' };
  delete env.CLAUDE_CODE_SESSION_ID;
  delete env.TYCON_SESSION_ID;

  // Punta 1 — el hook, con el payload tal cual lo manda Codex (session_id propio, spawn nativo).
  const payload = JSON.stringify({
    session_id: CDX,
    tool_name: 'collaborationspawn_agent',
    tool_input: { agent_type: 'tycon-plugin-security-basics', task_name: 'sonda-libre' },
  });
  require('child_process').execFileSync(
    process.execPath, [path.join(SCRIPTS, 'on-advisor-run.js')],
    { env, input: payload, encoding: 'utf8' },
  );

  // Punta 2 — el CLI, que solo tiene el ambiente.
  const ledgerDir = path.join(fakeHome, '.claude', '.tycon-pipeline', 'advisor-runs');
  const archivos = fs.readdirSync(ledgerDir);
  assert.deepEqual(archivos, [`${CDX}.jsonl`],
    'el hook tiene que escribir bajo el mismo id que el CLI va a leer');
  const desdeElAmbiente = withSessionEnv({ CODEX_SESSION_ID: CDX }, () => sidLib.sessionIdFileKey());
  assert.equal(`${desdeElAmbiente}.jsonl`, archivos[0]);

  // Y el spawn quedó registrado por su identidad real (agent_type), no por la etiqueta libre.
  const filas = fs.readFileSync(path.join(ledgerDir, archivos[0]), 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(filas.length, 1);
  assert.equal(filas[0].advisor, 'tycon-plugin-security-basics');

  fs.rmSync(fakeHome, { recursive: true, force: true });
});

// ── ADVISORS-GATE: findAdvisorsEvidence ───────────────────────────────────────────────────────
test('findAdvisorsEvidence: corrida del pipeline en el repo, o gates.log advisors=green con repoPath de ESTE repo; sin namespace no cuenta', () => {
  const { findAdvisorsEvidence } = require(path.join(SCRIPTS, 'on-pre-commit.js'));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'adv-repo-'));
  const otro = fs.mkdtempSync(path.join(os.tmpdir(), 'adv-otro-'));
  for (const r of [repo, otro]) fs.mkdirSync(path.join(r, '.git'));
  const gl = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'adv-gl-')), 'gates.log');
  // (0) nada → no hay constancia
  let r = findAdvisorsEvidence(repo, 'S1', { gatesLog: gl });
  assert.equal(r.found, false); assert.ok(r.searched.length >= 2);
  // (1) gates.log: misma "S1" pero de OTRO repo → no cuenta; línea legacy sin repoPath → no cuenta
  fs.writeFileSync(gl, [
    JSON.stringify({ ts: 't', check: 'advisors', status: 'green', storyId: 'S1', repoPath: otro }),
    JSON.stringify({ ts: 't', check: 'advisors', status: 'green', storyId: 'S1' }),
    JSON.stringify({ ts: 't', check: 'advisors', status: 'red:exit=2', storyId: 'S1', repoPath: repo }),
  ].join('\n') + '\n');
  assert.equal(findAdvisorsEvidence(repo, 'S1', { gatesLog: gl }).found, false, 'otro repo / legacy / rojo no cuentan');
  // (2) gates.log: advisors green de ESTE repo → cuenta
  fs.appendFileSync(gl, JSON.stringify({ ts: 't', check: 'advisors', status: 'green', storyId: 'S1', repoPath: repo }) + '\n');
  r = findAdvisorsEvidence(repo, 'S1', { gatesLog: gl });
  assert.equal(r.found, true); assert.equal(r.via, 'gates.log');
  // (3) corrida del pipeline en el repo (findings.json o reportes del Step 5, escritos por el arnés) → cuenta sin gates.log
  const run = path.join(otro, '.advisors', 'pipeline-runs', 'S1-20260824-1200');
  fs.mkdirSync(path.join(run, 'step-05-advisor-reports'), { recursive: true });
  const estado = fs.mkdtempSync(path.join(os.tmpdir(), 'adv-estado-'));
  assert.equal(findAdvisorsEvidence(otro, 'S1', { gatesLog: path.join(otro, 'nope.log'), stateDir: estado }).found, false, 'dir sin reportes ni findings no cuenta');
  const rc = require(path.join(SCRIPTS, 'lib', 'reported-criticals.js'));
  rc.writeReportFile({ runDir: run, advisor: 'tycon-plugin-security-basics', text: '# ok\n' });
  rc.recordReport({ stateDir: estado, sessionKey: 's1', advisor: 'tycon-plugin-security-basics', iter: 1, story: 'S1', run: path.basename(run), text: '# ok\n', file: 'tycon-plugin-security-basics.md' });
  r = findAdvisorsEvidence(otro, 'S1', { gatesLog: path.join(otro, 'nope.log'), stateDir: estado });
  assert.equal(r.found, true); assert.equal(r.via, 'pipeline-run');
  // (4) "S10" no matchea "S1-" (prefijo con guion)
  fs.mkdirSync(path.join(otro, '.advisors', 'pipeline-runs', 'S10-x'), { recursive: true });
  fs.writeFileSync(path.join(otro, '.advisors', 'pipeline-runs', 'S10-x', 'findings.json'), '[]');
  // findings.json cuenta con la huella que anota write-findings (T-1578)
  rc.recordFindingsPrint({ stateDir: estado, runDir: path.join(otro, '.advisors', 'pipeline-runs', 'S10-x'), text: '[]', story: 'S10' });
  assert.equal(findAdvisorsEvidence(otro, 'S10', { gatesLog: path.join(otro, 'nope.log'), stateDir: estado }).via, 'pipeline-run');
});

// 🔴 Falla con: que un informe de revisor escrito o cambiado a mano sea constancia de revisión para el commit, en una
// ejecución donde el arnés anota la huella de los informes que escribe (T-1506).
test('findAdvisorsEvidence: un informe sin la huella del arnés no es constancia @T-1506', () => {
  const { findAdvisorsEvidence } = require(path.join(SCRIPTS, 'on-pre-commit.js'));
  const rc = require(path.join(SCRIPTS, 'lib', 'reported-criticals.js'));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'adv-huella-'));
  fs.mkdirSync(path.join(repo, '.git'));
  const estado = fs.mkdtempSync(path.join(os.tmpdir(), 'adv-huella-estado-'));
  const nada = path.join(repo, 'nope.log');
  const run = path.join(repo, '.advisors', 'pipeline-runs', 'S7-20261217-1200');
  // el arnés escribió el informe de un revisor y anotó su huella
  const texto = 'Veredicto: hallazgos (SEC-C1) · bloquea: sí\n';
  rc.writeReportFile({ runDir: run, advisor: 'tycon-plugin-security-basics', text: texto });
  rc.recordReport({ stateDir: estado, sessionKey: 's-huella', advisor: 'tycon-plugin-security-basics', iter: 1, story: 'S7', run: path.basename(run), text: texto, file: 'tycon-plugin-security-basics.md' });
  assert.equal(findAdvisorsEvidence(repo, 'S7', { gatesLog: nada, stateDir: estado }).found, true);
  // el mismo informe cambiado a mano, y otro escrito entero a mano: ninguno es constancia, y se dice por qué
  const dir = path.join(run, rc.REPORTS_DIR);
  fs.appendFileSync(path.join(dir, 'tycon-plugin-security-basics.md'), 'Veredicto: limpio\n');
  fs.writeFileSync(path.join(dir, 'tycon-silent-failure-hunter.md'), 'Veredicto: limpio\n');
  const r = findAdvisorsEvidence(repo, 'S7', { gatesLog: nada, stateDir: estado });
  assert.equal(r.found, false);
  assert.ok(r.searched.some((x) => /no cuentan: .*tycon-plugin-security-basics\.md: no lo escribió el arnés/.test(x)), r.searched.join('\n'));
  fs.rmSync(repo, { recursive: true, force: true });
  fs.rmSync(estado, { recursive: true, force: true });
});

// 🔴 Falla con: que un findings.json escrito o cambiado a mano sea constancia de revisión para el commit (T-1578), que
// una ejecución de antes de las huellas deje de contar, o que una sin reportes en el registro o con renglones rotos cuente
// como de antes (T-1591, el lector del freno del commit).
test('findAdvisorsEvidence: findings.json sin la huella de write-findings no es constancia; los casos de antes @T-1578 @T-1591', () => {
  const { findAdvisorsEvidence } = require(path.join(SCRIPTS, 'on-pre-commit.js'));
  const rc = require(path.join(SCRIPTS, 'lib', 'reported-criticals.js'));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'adv-fj-'));
  fs.mkdirSync(path.join(repo, '.git'));
  const estado = fs.mkdtempSync(path.join(os.tmpdir(), 'adv-fj-estado-'));
  const nada = path.join(repo, 'nope.log');
  const run = path.join(repo, '.advisors', 'pipeline-runs', 'S8-20261218-1200');
  fs.mkdirSync(run, { recursive: true });
  const buscar = () => findAdvisorsEvidence(repo, 'S8', { gatesLog: nada, stateDir: estado });
  // (1) escrito a mano, sin nada en el registro: no cuenta, y se dice por qué
  fs.writeFileSync(path.join(run, 'findings.json'), '[]\n');
  let r = buscar();
  assert.equal(r.found, false);
  assert.ok(r.searched.some((x) => /findings\.json — no cuenta: no lo escribió pipeline\.js write-findings/.test(x)), r.searched.join('\n'));
  // (2) con la huella que anota write-findings: cuenta
  rc.recordFindingsPrint({ stateDir: estado, runDir: run, text: '[]\n', story: 'S8' });
  assert.equal(buscar().found, true);
  // (3) cambiado después: no cuenta
  fs.writeFileSync(path.join(run, 'findings.json'), '[{"rule_id":"X-1","severity":"WARNING","disposition":"fixed"}]\n');
  assert.equal(buscar().found, false, 'un findings.json cambiado a mano contó');
  // (4) de antes: otra ejecución sin huellas, con reportes leídos en el registro y sin el campo `file`, cuenta como antes
  const vieja = path.join(repo, '.advisors', 'pipeline-runs', 'S8-20261101-1200');
  fs.mkdirSync(vieja, { recursive: true });
  fs.writeFileSync(path.join(vieja, 'findings.json'), '[]\n');
  const registro = path.join(estado, 'reported-criticals', 's-vieja.jsonl');
  fs.mkdirSync(path.dirname(registro), { recursive: true });
  fs.writeFileSync(registro, `${JSON.stringify({ ts: '2026-11-01T12:00:00Z', kind: 'report', advisor: 'sec', iter: 1, story: 'S8', run: path.basename(vieja), readable: true, hash: 'h', criticals: [] })}\n`);
  r = buscar();
  assert.equal(r.found, true, r.searched.join('\n'));
  assert.equal(r.path, vieja);
  // (5) un renglón roto en el registro: ya no se sabe si es de antes, no cuenta
  fs.appendFileSync(registro, '{roto\n');
  r = buscar();
  assert.equal(r.found, false);
  assert.ok(r.searched.some((x) => /S8-20261101-1200\/findings\.json — no cuenta: .*ilegible/.test(x)), r.searched.join('\n'));
  fs.rmSync(repo, { recursive: true, force: true });
  fs.rmSync(estado, { recursive: true, force: true });
});

// ── El namespace por repo lo llevan TODOS los escritores de gates.log ────────────────────────────
// El namespace no sale sólo de marker.js: on-pre-commit / on-atdd-preedit / story-gate-io /
// smoke-run.sh escriben el mismo gates.log, y sin `repoPath` el capturer mezcla entries entre repos.
// Estos tests ejercitan los binarios reales.
test('gates.log namespace: on-atdd-preedit.js escribe repoPath del marker al bloquear', () => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'preedit-ns-'));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-ns-'));
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });
  const story = path.join(repo, 'specs', 'story-1-1.md');
  fs.writeFileSync(story, '# Story 1.1\n\n### Tests\n\n| T-ID | AC |\n|---|---|\n| T1 | 1 |\n');
  fs.mkdirSync(path.join(stateDir, 'active'), { recursive: true });
  fs.writeFileSync(path.join(stateDir, 'active', 'sess-ns.json'), JSON.stringify({
    storyId: '1.1', storyPath: story, repoPath: repo, stepsCompleted: [0, 1, 2, 3], stepsPending: [4, 5, 6, 7, 8], fileEvents: [],
  }));
  const { handle } = require(path.join(SCRIPTS, 'on-atdd-preedit.js'));
  const r = handle({
    hook_event_name: 'PreToolUse', tool_name: 'Edit', session_id: 'sess-ns',
    tool_input: { file_path: path.join(repo, 'src', 'a.ts') },
  }, { stateDir });
  assert.ok(r && r.block, 'código sin test previo → bloquea');
  const entry = fs.readFileSync(path.join(stateDir, 'gates.log'), 'utf8').split('\n').filter(Boolean)
    .map((l) => JSON.parse(l)).find((e) => e.name === 'atdd-preedit');
  assert.ok(entry && entry.repoPath, 'atdd-preedit lleva repoPath');
  // la forma real de las dos: git da el nombre largo y os.tmpdir() puede dar el corto de Windows (`NOMBRE~1`), que
  // sólo `.native` resuelve
  assert.equal(fs.realpathSync.native(entry.repoPath), fs.realpathSync.native(repo));
  fs.rmSync(stateDir, { recursive: true, force: true });
  fs.rmSync(repo, { recursive: true, force: true });
});

test('T2 SmokeRunNamespace_ComparaPorFormaReal @story-8.115 @ac-2 — gates.log namespace: smoke-run.sh espeja repoPath (el repo dueño del evidence-dir)', () => {
  const { execFileSync, spawnSync } = require('node:child_process');
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'smoke-ns-'));
  const repo = path.join(fakeHome, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: repo });
  // el repo se nombra por un enlace: la ruta que guarda el guion y la que arma la prueba no son el mismo texto
  // (en Windows, además, os.tmpdir() puede dar el nombre corto)
  const alias = path.join(fakeHome, 'alias');
  fs.symlinkSync(repo, alias, 'junction');
  const evidence = path.join(alias, '.advisors', 'dod-runtime');
  const res = spawnSync('bash', [path.join(SCRIPTS, 'smoke-run.sh'), evidence, '9.9', '--acs', '1', '--pass-if', 'el comando termina bien', '--', 'true'], {
    env: { ...process.env, ...fakeHomeEnv(fakeHome) }, cwd: os.tmpdir(), encoding: 'utf8',
  });
  assert.equal(res.status, 0, res.stderr);
  const entry = fs.readFileSync(path.join(fakeHome, '.claude', '.tycon-pipeline', 'gates.log'), 'utf8').split('\n').filter(Boolean)
    .map((l) => JSON.parse(l)).find((e) => e.type === 'smoke-run' && e.story === '9.9');
  assert.ok(entry && entry.repoPath, 'el espejo lleva repoPath');
  // la forma real de las dos: git da el nombre largo y os.tmpdir() puede dar el corto de Windows (`NOMBRE~1`), que
  // sólo `.native` resuelve
  assert.equal(fs.realpathSync.native(entry.repoPath), fs.realpathSync.native(alias));
  assert.equal(fs.realpathSync.native(entry.repoPath), fs.realpathSync.native(repo));
  assert.deepEqual(entry.acs, [1]); assert.equal(entry.exit, 0);
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

// ── El ledger no se lleva la credencial ───────────────────────────────────────────────────────
// Un ledger con claves de API VIVAS (una ACTIVA, con permiso de envío) o JWT escritos adentro frena un pull
// request en gitleaks. El ledger vive en
// `.advisors/dod-runtime/`, que el .gitignore canónico deja VIAJAR por git a propósito.
// La convención "pasá la credencial por variable" existe y se puede violar: el tapado es
// mecánico justamente por eso.
test('smoke-run.sh: tapa la clave de API del cmd y deja el endpoint legible', () => {
  const { execFileSync, spawnSync } = require('node:child_process');
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'smoke-sec-'));
  const repo = path.join(fakeHome, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: repo });
  const evidence = path.join(repo, '.advisors', 'dod-runtime');
  // Inventada y armada por partes: una clave de verdad no puede viajar en la copia pública.
  // Lo que se prueba es el tapado, no el valor.
  const CLAVE = ['lab', 'NoEsUnaClaveReal', 'SoloParaEstaPrueba', '0123456789'].join('_');
  const res = spawnSync('bash', [path.join(SCRIPTS, 'smoke-run.sh'), evidence, '9.8', '--acs', '1', '--pass-if', 'el comando termina bien', '--',
    'curl', '-sf', '-H', `X-Api-Key: ${CLAVE}`, 'http://localhost:5002/api/messaging/contact-window-status'], {
    env: { ...process.env, ...fakeHomeEnv(fakeHome) }, cwd: os.tmpdir(), encoding: 'utf8',
  });
  const entry = fs.readFileSync(path.join(evidence, '9.8-smoke-ledger.jsonl'), 'utf8')
    .split('\n').filter(Boolean).map((l) => JSON.parse(l))[0];
  assert.ok(!entry.cmd.includes(CLAVE), 'la clave NO puede quedar en el ledger');
  assert.match(entry.cmd, /X-Api-Key: \$API_KEY/, 'se ve QUÉ credencial era');
  assert.match(entry.cmd, /contact-window-status/, 'el endpoint sigue legible: el cmd sirve para auditar');
  assert.match(res.stderr, /taparon/, 'avisa para que quien lo escribió use una variable');
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

test('smoke-run.sh: tapa el JWT del header Authorization', () => {
  const { execFileSync, spawnSync } = require('node:child_process');
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'smoke-jwt-'));
  const repo = path.join(fakeHome, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: repo });
  const evidence = path.join(repo, '.advisors', 'dod-runtime');
  // Por partes: escrito entero tiene la forma de un token de sesión, y el escaneo de secretos
  // de GitHub —que no lee las excepciones del equipo— lo marcaría en la copia pública. En ejecución es el de siempre.
  const JWT = ['eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0', 'abc123def456ghi'].join('.');
  spawnSync('bash', [path.join(SCRIPTS, 'smoke-run.sh'), evidence, '9.7', '--acs', '2', '--pass-if', 'el comando termina bien', '--',
    'curl', '-s', '-H', `Authorization: Bearer ${JWT}`, 'http://localhost:5000/api/x'], {
    env: { ...process.env, ...fakeHomeEnv(fakeHome) }, cwd: os.tmpdir(), encoding: 'utf8',
  });
  const entry = fs.readFileSync(path.join(evidence, '9.7-smoke-ledger.jsonl'), 'utf8')
    .split('\n').filter(Boolean).map((l) => JSON.parse(l))[0];
  assert.ok(!entry.cmd.includes(JWT), 'el JWT NO puede quedar en el ledger');
  // `Authorization: Bearer` es una forma de la lista cerrada: se tapa con ***.
  assert.match(entry.cmd, /Bearer \*\*\*/);
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

// 🔴 El que protege de que el tapado se vuelva ruido: un comando SIN credencial tiene que salir
// intacto y SIN aviso. Si el tapado se pasa de celoso, nadie lee más el aviso y volvemos a cero.
test('smoke-run.sh: un cmd sin credencial queda intacto y no avisa', () => {
  const { execFileSync, spawnSync } = require('node:child_process');
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'smoke-limpio-'));
  const repo = path.join(fakeHome, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: repo });
  const evidence = path.join(repo, '.advisors', 'dod-runtime');
  const res = spawnSync('bash', [path.join(SCRIPTS, 'smoke-run.sh'), evidence, '9.6', '--acs', '3', '--pass-if', 'el comando termina bien', '--',
    'curl', '-sf', 'http://localhost:5001/api/acciones/pendientes?page=1&pageSize=3'], {
    env: { ...process.env, ...fakeHomeEnv(fakeHome) }, cwd: os.tmpdir(), encoding: 'utf8',
  });
  const entry = fs.readFileSync(path.join(evidence, '9.6-smoke-ledger.jsonl'), 'utf8')
    .split('\n').filter(Boolean).map((l) => JSON.parse(l))[0];
  assert.match(entry.cmd, /pendientes\?page=1/, 'el comando limpio no se toca');
  assert.ok(!/\$API_KEY|\$TOKEN|\$CRED|\$VAL|\*\*\*/.test(entry.cmd), 'no inventa tapados donde no hay credencial');
  assert.ok(!/taparon/.test(res.stderr), 'sin credencial no hay aviso');
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

// El tapado NO puede romper el cruce con el espejo: runtime-matrix aparea por ts+story+acs+exit,
// nunca por cmd. Si alguien cambiara eso, este test lo caza.
test('smoke-run.sh: tapar el cmd no toca los campos con los que se cruza el espejo', () => {
  const { execFileSync, spawnSync } = require('node:child_process');
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'smoke-par-'));
  const repo = path.join(fakeHome, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: repo });
  const evidence = path.join(repo, '.advisors', 'dod-runtime');
  // el comando que se mide no pasa por un shell: node con la clave en su texto, que el tapado tiene que sacar. El texto no
  // empieza con «/»: Git Bash, en Windows, lo tomaría por una ruta y lo reescribiría
  spawnSync('bash', [path.join(SCRIPTS, 'smoke-run.sh'), evidence, '9.5', '--acs', '4,5', '--pass-if', 'el comando termina bien', '--',
    process.execPath, '-e', '0 // curl -H "X-Api-Key: omni_AbCdEfGh_1234567890123456789012345" http://x'], {
    env: { ...process.env, ...fakeHomeEnv(fakeHome) }, cwd: os.tmpdir(), encoding: 'utf8',
  });
  const led = fs.readFileSync(path.join(evidence, '9.5-smoke-ledger.jsonl'), 'utf8')
    .split('\n').filter(Boolean).map((l) => JSON.parse(l))[0];
  const esp = fs.readFileSync(path.join(fakeHome, '.claude', '.tycon-pipeline', 'gates.log'), 'utf8')
    .split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((e) => e.type === 'smoke-run' && e.story === '9.5');
  assert.ok(esp, 'el espejo se escribió igual');
  assert.equal(led.ts, esp.ts, 'mismo ts → el cruce sigue apareando');
  assert.deepEqual(led.acs, esp.acs);
  assert.equal(led.exit, esp.exit);
  assert.equal(led.exit, 0, 'el comando que se mide corrió bien');
  assert.ok(!led.cmd.includes('omni_AbCdEfGh'), 'y la clave no viajó');
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

// 🔴 Las formas que un tapado ingenuo dejaría pasar. La peor, `client_secret` y `access_token` — el par
// estándar de OAuth — porque `\bsecret` nunca calza dentro de `client_secret`: `_` es carácter de
// palabra. Cada fila de acá es una de esas fugas; si alguien vuelve a poner el `\b`, se caen.
const FORMAS_QUE_DEBEN_TAPARSE = [
  ['client_secret=abcdefghij1234567890', 'OAuth: secreto de cliente'],
  ['access_token=abcdefghij1234567890', 'OAuth: token de acceso'],
  ['refresh_token=abcdefghij1234567890', 'OAuth: token de refresco'],
  ['-d {"password":"hunter2XYZ"}', 'clave en cuerpo JSON'],
  ['-H Authorization: Basic YWRtaW46c3VwZXJzZWNyZXQ=', 'esquema Basic'],
  ['PGPASSWORD=miClaveLarga', 'credencial por variable de entorno'],
  ['?api_key=abcdefghij1234567890', 'clave en la URL'],
];

for (const [fragmento, queEs] of FORMAS_QUE_DEBEN_TAPARSE) {
  test(`smoke-run.sh: tapa ${queEs}`, () => {
    const { execFileSync, spawnSync } = require('node:child_process');
    const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'smoke-forma-'));
    const repo = path.join(fakeHome, 'repo');
    fs.mkdirSync(repo, { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd: repo });
    const evidence = path.join(repo, '.advisors', 'dod-runtime');
    spawnSync('bash', [path.join(SCRIPTS, 'smoke-run.sh'), evidence, '9.4', '--acs', '1', '--pass-if', 'el comando termina bien', '--',
      'echo', fragmento], { env: { ...process.env, ...fakeHomeEnv(fakeHome) }, cwd: os.tmpdir(), encoding: 'utf8' });
    const entry = fs.readFileSync(path.join(evidence, '9.4-smoke-ledger.jsonl'), 'utf8')
      .split('\n').filter(Boolean).map((l) => JSON.parse(l))[0];
    // `***` es el tapado de la lista cerrada: PGPASSWORD=… cae ahí.
    assert.match(entry.cmd, /\$VAL|\$CRED|\$TOKEN|\$API_KEY|\*\*\*/, `${queEs}: el valor tiene que quedar tapado`);
    fs.rmSync(fakeHome, { recursive: true, force: true });
  });
}

test('smoke-run.sh: tapa el par usuario:clave de curl -u', () => {
  const { execFileSync, spawnSync } = require('node:child_process');
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'smoke-u-'));
  const repo = path.join(fakeHome, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: repo });
  const evidence = path.join(repo, '.advisors', 'dod-runtime');
  spawnSync('bash', [path.join(SCRIPTS, 'smoke-run.sh'), evidence, '9.3', '--acs', '1', '--pass-if', 'el comando termina bien', '--',
    'curl', '-u', 'admin:claveSecreta123', 'http://localhost:1/x'], {
    env: { ...process.env, ...fakeHomeEnv(fakeHome) }, cwd: os.tmpdir(), encoding: 'utf8' });
  const entry = fs.readFileSync(path.join(evidence, '9.3-smoke-ledger.jsonl'), 'utf8')
    .split('\n').filter(Boolean).map((l) => JSON.parse(l))[0];
  assert.ok(!entry.cmd.includes('claveSecreta123'), 'la clave no puede quedar');
  assert.match(entry.cmd, /\$USUARIO:\$VAL/);
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

// ── on-frontmatter-write: el gate acepta la evidencia del e2e-gate.sh GENÉRICO ─────────
// El hook acepta el literal `failed=0` (formato del macro backend) y el gate genérico escribe `- failed: 0`: si no
// aceptara los dos, ninguna story verificada con el gate genérico podría pasar a review/done por Edit (la deriva
// de contrato que la cabecera del propio gate advierte). Este test FALLA si el hook acepta sólo `failed=0`.
test('on-frontmatter-write: hasFreshPlaywrightPass acepta "failed=0" (macro) y "- failed: 0" (gate genérico)', () => {
  const { hasFreshPlaywrightPass } = require(path.join(SCRIPTS, 'on-frontmatter-write.js'));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-pw-'));
  const dir = path.join(root, '.advisors', 'dod-runtime');
  fs.mkdirSync(dir, { recursive: true });
  const write = (name, body) => fs.writeFileSync(path.join(dir, name), body);

  write('G-9-e2e-gate-1.md', '# E2E Gate\n\nverdict=PASS\n\n## Playwright Run\n- verdict: PASS\n- total: 1\n- passed: 1\n- failed: 0\n- skipped: 0\n');
  assert.equal(hasFreshPlaywrightPass([root], 'G-9', null).pass, true, 'formato del gate genérico (- failed: 0) debe pasar');

  fs.unlinkSync(path.join(dir, 'G-9-e2e-gate-1.md'));
  write('G-9-20260101.md', '## Playwright Run\n\nverdict=PASS failed=0 passed=3 skipped=0\n');
  assert.equal(hasFreshPlaywrightPass([root], 'G-9', null).pass, true, 'formato del macro (failed=0) debe seguir pasando');

  fs.unlinkSync(path.join(dir, 'G-9-20260101.md'));
  write('G-9-e2e-gate-2.md', '# E2E Gate\n\nverdict=PASS\n\n## Playwright Run\n- verdict: PASS\n- failed: 1\n');
  assert.equal(hasFreshPlaywrightPass([root], 'G-9', null).pass, false, 'failed: 1 NO debe pasar');

  fs.unlinkSync(path.join(dir, 'G-9-e2e-gate-2.md'));
  write('G-9-e2e-gate-3.md', '# E2E Gate\n\nverdict=PASS\n\n## Playwright Run\n- verdict: PASS\n- failed: 10\n');
  assert.equal(hasFreshPlaywrightPass([root], 'G-9', null).pass, false, 'failed: 10 NO debe pasar (\\b)');
});

// ── El piso de frescura de la evidencia se decide por CONTENIDO ───────────────────────────────
// 🔴 La fecha del disco sube sola con un checkout/rebase/stash pop del mismo contenido (bloqueo falso) y la fecha
// del commit deja pasar un `pull` con un commit ajeno más viejo que la evidencia (verde falso), se pone en «hoy»
// con un rebase o un amend, y un commit posterior a la corrida —el orden normal del pipeline— la invalida.
// Por eso acá cada toque deja hash + hora en el marker.
const sha1De = (f) => require('crypto').createHash('sha1').update(fs.readFileSync(f)).digest('hex');
const enero = Date.parse('2026-01-15T13:00:00Z');
// repo git efímero con identidad configurada; `g` corre git adentro sin ruido. `autocrlf` fijo en el repo: con el
// `true` que Windows trae de fábrica, el checkout reescribiría los archivos con CRLF (el caso real va en su prueba aparte)
const repoGit = (autocrlf = 'false') => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'piso-git-'));
  const g = (...args) => require('node:child_process').execFileSync('git', ['-C', d, ...args], { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });
  g('init', '-q', '-b', 'main'); g('config', 'user.email', 'b@b'); g('config', 'user.name', 'b'); g('config', 'commit.gpgsign', 'false');
  g('config', 'core.autocrlf', autocrlf);
  return { d, g };
};

test('T4 Piso_ConAutocrlfTrueYFalse @story-8.115 @ac-4 — un checkout con autocrlf=true reescribe el archivo con CRLF y el piso no sube', () => {
  const { fechaDeCambio } = require(path.join(SCRIPTS, 'on-frontmatter-write.js'));
  const { selloDeArchivo } = require(path.join(SCRIPTS, 'lib', 'content-seal.js'));
  const { d, g } = repoGit('true');
  const f = path.join(d, 'app.js');
  fs.writeFileSync(f, 'v1\n'); g('add', '-A'); g('commit', '-q', '-m', 'v1');
  const registro = { [f]: { ...selloDeArchivo(f), ts: enero } };   // lo que la sesión dejó, con LF
  g('checkout', '-q', '-b', 'otra'); fs.writeFileSync(f, 'v2\n'); g('commit', '-qam', 'v2');
  g('checkout', '-q', 'main');                                   // git vuelve a escribir v1, ahora con CRLF
  assert.equal(fs.readFileSync(f, 'utf8'), 'v1\r\n', 'el repo de la prueba tiene que reescribir con CRLF, si no no mide nada');
  assert.equal(fechaDeCambio(f, registro), enero, 'el mismo contenido para git: la hora del toque, no la del disco');
  // y un contenido de verdad distinto, con CRLF, sigue subiendo el piso
  fs.writeFileSync(f, 'v3\r\n');
  assert.ok(fechaDeCambio(f, registro) > Date.now() - 60 * 1000, 'otro contenido: la fecha del disco');
  fs.rmSync(d, { recursive: true, force: true });
});

test('T4 Piso_ConAutocrlfTrueYFalse @story-8.115 @ac-4 — sólo el fin de línea: un filtro de git que borra código no hace pasar una edición', () => {
  const { fechaDeCambio } = require(path.join(SCRIPTS, 'on-frontmatter-write.js'));
  const { selloDeArchivo } = require(path.join(SCRIPTS, 'lib', 'content-seal.js'));
  const { d, g } = repoGit('true');
  // un filtro de limpieza que borra las líneas con DEBUG, y el atributo ident: los dos hacen que contenidos distintos
  // sean el mismo para git
  g('config', 'filter.strip.clean', "sed -e '/DEBUG/d'"); g('config', 'filter.strip.smudge', 'cat');
  fs.writeFileSync(path.join(d, '.gitattributes'), '*.js filter=strip\n*.ts ident\n');
  const j = path.join(d, 'j.js'); const t = path.join(d, 't.ts');
  fs.writeFileSync(j, 'ok\n'); fs.writeFileSync(t, 'x $Id$\n');
  const reg = { [j]: { ...selloDeArchivo(j), ts: enero }, [t]: { ...selloDeArchivo(t), ts: enero } };
  fs.writeFileSync(j, 'ok\nfetch("x") // DEBUG\n');            // una línea de código nueva que el filtro esconde
  fs.writeFileSync(t, 'x $Id: evil() $\n');
  assert.ok(fechaDeCambio(j, reg) > Date.now() - 60 * 1000, 'filtro de limpieza: la edición sube el piso');
  assert.ok(fechaDeCambio(t, reg) > Date.now() - 60 * 1000, 'ident: la edición sube el piso');
  // al revés: la sesión dejó CRLF y git lo vuelve a escribir con LF; es el mismo contenido y el piso no sube
  const c = path.join(d, 'c.md.js');
  fs.writeFileSync(c, 'a\r\nb\r\n');
  const regC = { [c]: { ...selloDeArchivo(c), ts: enero } };
  fs.writeFileSync(c, 'a\nb\n');
  assert.equal(fechaDeCambio(c, regC), enero, 'CRLF a LF: la hora del toque');
  fs.rmSync(d, { recursive: true, force: true });
});

test('piso: el contenido que la sesión dejó vale por la hora de ESE toque, aunque git lo haya reescrito hoy', () => {
  const { fechaDeCambio } = require(path.join(SCRIPTS, 'on-frontmatter-write.js'));
  const { d, g } = repoGit();
  const f = path.join(d, 'app.js');
  fs.writeFileSync(f, 'v1\n'); g('add', '-A'); g('commit', '-q', '-m', 'v1');
  const registro = { [f]: { hash: sha1De(f), ts: enero } };
  g('checkout', '-q', '-b', 'otra'); fs.writeFileSync(f, 'v2\n'); g('commit', '-qam', 'v2');
  g('checkout', '-q', 'main');                                   // git reescribe app.js con v1: mtime = hoy
  assert.equal(fs.readFileSync(f, 'utf8'), 'v1\n');
  assert.equal(fechaDeCambio(f, registro), enero, 'mismo contenido que el toque → la hora del toque, no la del disco');
  fs.rmSync(d, { recursive: true, force: true });
});

test('piso: un pull que trae OTRO contenido sube el piso a la fecha del disco (el verde falso de la fecha del commit)', () => {
  const { fechaDeCambio } = require(path.join(SCRIPTS, 'on-frontmatter-write.js'));
  const origen = repoGit(); const fo = path.join(origen.d, 'app.js');
  fs.writeFileSync(fo, 'v1\n'); origen.g('add', '-A'); origen.g('commit', '-q', '-m', 'v1');
  const dl = fs.mkdtempSync(path.join(os.tmpdir(), 'piso-clon-'));
  // el clon con `autocrlf=false` como el origen: con el `true` de Windows el checkout escribiría CRLF
  require('node:child_process').execFileSync('git', ['clone', '-q', '-c', 'core.autocrlf=false', origen.d, path.join(dl, 'repo')]);
  const f = path.join(dl, 'repo', 'app.js');
  const registro = { [f]: { hash: sha1De(f), ts: enero } };   // la sesión tocó v1 en enero
  // en el origen, un colega commitea v2 con fecha VIEJA (febrero); el clon lo trae hoy
  fs.writeFileSync(fo, 'v2\n');
  require('node:child_process').execFileSync('git', ['-C', origen.d, 'commit', '-qam', 'v2'],
    { env: { ...process.env, GIT_AUTHOR_DATE: '2026-02-01T10:00:00', GIT_COMMITTER_DATE: '2026-02-01T10:00:00' } });
  require('node:child_process').execFileSync('git', ['-C', path.join(dl, 'repo'), 'pull', '-q']);
  assert.equal(fs.readFileSync(f, 'utf8'), 'v2\n');
  const t = fechaDeCambio(f, registro);
  assert.ok(t > Date.now() - 60 * 1000, `dio ${new Date(t).toISOString()}: el contenido cambió HOY por el pull, no en febrero`);
  fs.rmSync(origen.d, { recursive: true, force: true }); fs.rmSync(dl, { recursive: true, force: true });
});

test('piso: un rebase, un --amend o un commit posterior a la corrida NO mueven el piso si el contenido es el mismo', () => {
  const { fechaDeCambio } = require(path.join(SCRIPTS, 'on-frontmatter-write.js'));
  const { d, g } = repoGit();
  const f = path.join(d, 'app.js');
  fs.writeFileSync(f, 'base\n'); g('add', '-A'); g('commit', '-q', '-m', 'base');
  g('checkout', '-q', '-b', 'story'); fs.writeFileSync(f, 'mio\n');
  const registro = { [f]: { hash: sha1De(f), ts: enero } };   // la sesión editó; la evidencia vino después
  g('commit', '-qam', 'mio');                                    // commit POSTERIOR a la evidencia
  assert.equal(fechaDeCambio(f, registro), enero, 'commitear lo ya probado no lo vuelve viejo');
  g('commit', '-q', '--amend', '--no-edit', '--allow-empty');
  assert.equal(fechaDeCambio(f, registro), enero, 'un amend tampoco');
  g('checkout', '-q', 'main'); fs.writeFileSync(path.join(d, 'otro.js'), 'x\n'); g('add', '-A'); g('commit', '-q', '-m', 'otro');
  g('checkout', '-q', 'story'); g('rebase', '-q', 'main');       // git reescribe app.js con el mismo contenido
  assert.equal(fs.readFileSync(f, 'utf8'), 'mio\n');
  assert.equal(fechaDeCambio(f, registro), enero, 'un rebase que deja el mismo contenido tampoco');
  fs.rmSync(d, { recursive: true, force: true });
});

test('piso: sin sello (marker viejo, archivo tocado por Bash) o con contenido cambiado por otro, manda la fecha del disco', () => {
  const { fechaDeCambio } = require(path.join(SCRIPTS, 'on-frontmatter-write.js'));
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'piso-sin-sello-'));
  const f = path.join(d, 'gen.js'); fs.writeFileSync(f, 'a\n');
  assert.ok(fechaDeCambio(f, {}) > Date.now() - 60 * 1000, 'sin sello: la fecha del disco');
  assert.ok(fechaDeCambio(f, undefined) > Date.now() - 60 * 1000, 'sin registro: la fecha del disco');
  const registro = { [f]: { hash: 'no-es-este-contenido', ts: enero } };
  assert.ok(fechaDeCambio(f, registro) > Date.now() - 60 * 1000, 'otro contenido: cambió después del toque, la fecha del disco');
  assert.equal(fechaDeCambio(path.join(d, 'no-existe.js'), registro), 0, 'un archivo borrado no sube el piso');
  fs.rmSync(d, { recursive: true, force: true });
});

test('piso: un archivo IGNORADO por git cuenta igual que cualquiera (con sello y sin sello)', () => {
  const { fechaDeCambio } = require(path.join(SCRIPTS, 'on-frontmatter-write.js'));
  const { d, g } = repoGit();
  fs.writeFileSync(path.join(d, '.gitignore'), 'gen.js\n'); g('add', '-A'); g('commit', '-q', '-m', 'ign');
  const f = path.join(d, 'gen.js'); fs.writeFileSync(f, 'g\n');
  assert.ok(fechaDeCambio(f, {}) > Date.now() - 60 * 1000, 'ignorado y sin sello: la fecha del disco (no desaparece)');
  assert.equal(fechaDeCambio(f, { [f]: { hash: sha1De(f), ts: enero } }), enero, 'ignorado con sello: la hora del toque');
  fs.rmSync(d, { recursive: true, force: true });
});

test('computeFreshnessFloor: lee los sellos del marker, toma el MÁXIMO, y los .md y specs no cuentan', () => {
  const { computeFreshnessFloor } = require(path.join(SCRIPTS, 'on-frontmatter-write.js'));
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'piso-marker-'));
  const a = path.join(d, 'a.js'); const b = path.join(d, 'b.js'); const md = path.join(d, 'nota.md');
  fs.writeFileSync(a, 'a\n'); fs.writeFileSync(b, 'b\n'); fs.writeFileSync(md, 'm\n');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'piso-home-'));
  const dirM = path.join(home, '.claude', '.tycon-pipeline', 'active'); fs.mkdirSync(dirM, { recursive: true });
  const febrero = Date.parse('2026-02-10T10:00:00Z');
  fs.writeFileSync(path.join(dirM, 'sello-s1.json'), JSON.stringify({
    filesTouched: [a, b, md],
    filesTouchedAt: { [a]: { hash: sha1De(a), ts: enero }, [b]: { hash: sha1De(b), ts: febrero }, [md]: { hash: sha1De(md), ts: Date.now() } },
  }));
  const volverCasa = ponerCarpetaPersonal(home);
  const piso = computeFreshnessFloor('sello-s1');
  volverCasa();
  assert.equal(piso, febrero, 'el máximo de los sellos de código; el .md (tocado hoy) no cuenta');
  fs.rmSync(d, { recursive: true, force: true }); fs.rmSync(home, { recursive: true, force: true });
});

test('el piso no cuesta procesos: 30 archivos con sello se resuelven sin git', () => {
  const { computeFreshnessFloor } = require(path.join(SCRIPTS, 'on-frontmatter-write.js'));
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'piso-perf-'));
  const nombres = Array.from({ length: 30 }, (_, i) => path.join(d, `f${i}.js`));
  const at = {};
  for (const n of nombres) { fs.writeFileSync(n, 'x\n'); at[n] = { hash: sha1De(n), ts: enero }; }
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'piso-perf-home-'));
  const dirM = path.join(home, '.claude', '.tycon-pipeline', 'active'); fs.mkdirSync(dirM, { recursive: true });
  fs.writeFileSync(path.join(dirM, 'perf-s1.json'), JSON.stringify({ filesTouched: nombres, filesTouchedAt: at }));
  const volverCasa = ponerCarpetaPersonal(home);
  const t0 = Date.now(); const piso = computeFreshnessFloor('perf-s1'); const ms = Date.now() - t0;
  volverCasa();
  assert.equal(piso, enero);
  assert.ok(ms < 500, `tardó ${ms} ms con 30 archivos: el hook corre en CADA escritura de frontmatter`);
  fs.rmSync(d, { recursive: true, force: true }); fs.rmSync(home, { recursive: true, force: true });
});

test('la hora de la evidencia sale de ADENTRO del archivo: un merge que la rejuvenece no la vuelve fresca (crítico D5)', () => {
  const { hasFreshPlaywrightPass, tiempoDeEvidencia } = require(path.join(SCRIPTS, 'on-frontmatter-write.js'));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evid-'));
  const dir = path.join(root, '.advisors', 'dod-runtime'); fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, '7.7-smoke-evidencia.md');
  const generado = '2026-03-01T10:00:00.000Z';
  fs.writeFileSync(f, `# evidencia\n**Generado**: ${generado} · smoke 2026-03-01T09:50:00Z\n\n## Playwright Run\nverdict=PASS\nfailed=0\n`);
  // el archivo tiene fecha de HOY (un merge lo reescribió); la corrida es de marzo
  assert.equal(tiempoDeEvidencia(f, fs.readFileSync(f, 'utf8')), Date.parse(generado), 'la hora de generación, no la del archivo');
  const pisoAbril = Date.parse('2026-04-01T00:00:00Z');
  assert.deepEqual(hasFreshPlaywrightPass([root], '7.7', pisoAbril), { pass: false, stale: true }, 'código cambiado en abril: la corrida de marzo es STALE aunque el archivo sea de hoy');
  assert.deepEqual(hasFreshPlaywrightPass([root], '7.7', Date.parse('2026-02-01T00:00:00Z')), { pass: true }, 'código de febrero: la corrida de marzo lo cubre');
  // 🔴 El formato REAL de e2e-gate.sh —el único productor de evidencia Playwright del pipeline—:
  // sello compacto en el nombre y en el encabezado, sin «Generado» ni ISO con guiones.
  const real = path.join(dir, '7.7-e2e-gate-20260301T100000Z.md');
  fs.writeFileSync(real, '# E2E Gate — 7.7 — 20260301T100000Z\n\n## Playwright Run\n```\nverdict=PASS\n- failed: 0\n```\n');
  assert.equal(tiempoDeEvidencia(real, fs.readFileSync(real, 'utf8')), Date.parse(generado), 'el sello compacto del nombre/encabezado se lee');
  fs.rmSync(f);   // dejar sólo la de e2e-gate para el veredicto
  assert.deepEqual(hasFreshPlaywrightPass([root], '7.7', pisoAbril), { pass: false, stale: true }, 'la evidencia de e2e-gate.sh también queda STALE');

  // sin hora adentro, manda la fecha del archivo (como siempre)
  const g = path.join(dir, '7.8-smoke-evidencia.md');
  fs.writeFileSync(g, '## Playwright Run\nverdict=PASS\nfailed=0\n');
  assert.ok(Math.abs(tiempoDeEvidencia(g, fs.readFileSync(g, 'utf8')) - fs.statSync(g).mtimeMs) < 1000);
  // una fecha FUTURA adentro (una `revision:` de octubre) no rejuvenece: vale la menor
  const h = path.join(dir, '7.9-smoke-evidencia.md');
  fs.writeFileSync(h, '## Playwright Run\nverdict=PASS\nfailed=0\nrevision: 2030-10-15T00:00:00Z\n');
  assert.ok(tiempoDeEvidencia(h, fs.readFileSync(h, 'utf8')) <= fs.statSync(h).mtimeMs + 1);
  fs.rmSync(root, { recursive: true, force: true });
});

test('on-edit (hook REAL) deja el sello hash+hora del archivo tocado en el marker', () => {
  const { sessionIdFileKey } = require(path.join(SCRIPTS, 'lib', 'session-id.js'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sello-hook-home-'));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'sello-hook-repo-'));
  require('node:child_process').execFileSync('git', ['-C', repo, 'init', '-q']);
  const f = path.join(repo, 'src', 'servicio.js'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, 'contenido editado\n');
  const sid = 'sesion-sello';
  const dirM = path.join(home, '.claude', '.tycon-pipeline', 'active'); fs.mkdirSync(dirM, { recursive: true });
  const markerPath = path.join(dirM, `${sessionIdFileKey(sid)}.json`);
  fs.writeFileSync(markerPath, JSON.stringify({ storyId: '1.1', repoPath: repo, filesTouched: [], fileEvents: [], iterations: {}, checks: {} }));
  const payload = JSON.stringify({ tool_name: 'Edit', session_id: sid, cwd: repo, tool_input: { file_path: f, old_string: 'x', new_string: 'y' } });
  const r = require('node:child_process').spawnSync(process.execPath, [path.join(SCRIPTS, 'on-edit.js')], { input: payload, encoding: 'utf8', env: { ...process.env, ...fakeHomeEnv(home) } });
  assert.equal(r.status, 0, r.stderr);
  const m = JSON.parse(fs.readFileSync(markerPath, 'utf8'));
  assert.ok(m.filesTouched.includes(f), 'el archivo entró a filesTouched');
  assert.ok(m.filesTouchedAt && m.filesTouchedAt[f], 'y tiene su sello');
  assert.equal(m.filesTouchedAt[f].hash, sha1De(f), 'el hash es el del contenido que dejó la edición');
  assert.ok(Date.now() - m.filesTouchedAt[f].ts < 60 * 1000, 'con la hora de ahora');
  fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(repo, { recursive: true, force: true });
});

// ── El detector de specs Playwright acepta también `e2e/` ────────────────────────────────────
//
// Si el patrón fuera sólo `(^|/)tests/e2e/`, el layout `<app>/e2e/` devolvería `{}` — "este repo no tiene E2E" —
// en vez del aviso de gate sin declarar. Es un layout real: 9 specs + config en `<app>/e2e/`. El aviso es el
// ÚNICO mecanismo por el que un repo se entera de que le falta declarar el gate, así que un layout no
// contemplado no da error: da silencio, y el repo se queda sin E2E creyendo que no tiene.
test('GateE2E_DetectaSpecsEnE2eSinTests', () => {
  const { e2eConfig } = require(path.join(SCRIPTS, 'pipeline.js'));
  const mk = (layout) => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'e2edetect-'));
    fs.mkdirSync(path.join(repo, 'app', layout), { recursive: true });
    fs.writeFileSync(path.join(repo, 'app', 'playwright.config.ts'), 'export default {};\n');
    fs.writeFileSync(path.join(repo, 'app', layout, 'x.spec.ts'), '// spec\n');
    return repo;
  };

  // (a) EL RENGLÓN: layout `<app>/e2e/`, que se detecta.
  const conE2e = mk('e2e');
  const cfgE2e = e2eConfig(conE2e);
  assert.equal(cfgE2e.gap, true, '`<app>/e2e/*.spec.ts` tiene que disparar el aviso de gate sin declarar');
  assert.match(cfgE2e.warning, /NO declara `e2e\.gate`/, 'el aviso tiene que decir qué falta');

  // (b) No-regresión: el layout de siempre (`tests/e2e/`) sigue detectándose.
  const conTests = mk(path.join('tests', 'e2e'));
  assert.equal(e2eConfig(conTests).gap, true, '`tests/e2e/` tiene que seguir detectándose');

  // (c) Un repo SIN specs de navegador sigue devolviendo {} — el aviso no se volvió ruido.
  const sinE2e = fs.mkdtempSync(path.join(os.tmpdir(), 'e2enone-'));
  fs.mkdirSync(path.join(sinE2e, 'src'), { recursive: true });
  fs.writeFileSync(path.join(sinE2e, 'src', 'x.spec.ts'), '// unit test, no e2e\n');
  assert.deepEqual(e2eConfig(sinE2e), {}, 'sin playwright.config ni carpeta e2e → {} (silencio correcto)');

  // (d) Con el gate YA declarado no hay gap: el aviso es sólo para el que se olvidó.
  fs.mkdirSync(path.join(conE2e, '.tycon'), { recursive: true });
  fs.writeFileSync(path.join(conE2e, '.tycon', 'advisors.yaml'),
    'e2e:\n  gate: scripts/e2e-gate.sh\n  frontend_dir: app\n');
  const cfgDeclarado = e2eConfig(conE2e);
  assert.ok(!cfgDeclarado.gap, 'con gate declarado no hay gap');
  assert.ok(cfgDeclarado.gate, 'y se resuelve el gate del repo');

  for (const r of [conE2e, conTests, sinE2e]) fs.rmSync(r, { recursive: true, force: true });
});

// ── El script del gate y `.tycon/` entero cuentan como compartidos ───────────────────────────
//
// Sin esto, `--changed scripts/e2e-gate.sh` devolvería `[]` ("ninguna de las apps declaradas fue tocada"). O sea:
// se podría MODIFICAR el ejecutor de las pruebas de navegador y mergear sin que corriera una sola prueba.
// Y la lista de "archivos propios del control" son PREFIJOS, no rutas exactas: con rutas exactas habría que
// acordarse de agregar cada config nueva, el mismo modo de falla que la config del propio control, un nivel más abajo.
// ─────────────────────────────────────────────────────────────────────────────────────────────
// PIPE-C2 · el preflight NO puede pisar lo que el repo ya decidió sobre .advisors/.dashboard
//
// 🔴 Si PIPE-C2 decidiera si falta `.advisors/` buscando una línea EXACTAMENTE igual, un repo que lo ignora con
//    `**/.advisors/*` + `!**/.advisors/dod-runtime/` —el patrón que deja viajar la evidencia de
//    cierre— lo daría por ausente y appendearía `.advisors/` en CADA `start`. Y ese patrón
//    ANULA la negación: git no re-incluye archivos dentro de un directorio excluido, o sea que
//    la evidencia de cierre dejaría de viajar y el medidor SDLC la leería como 0%.
// ─────────────────────────────────────────────────────────────────────────────────────────────

test('PipeC2_LePreguntaAGitYNoAlTexto', () => {
  // 🔴 LOS ONCE: decidir por TEXTO («¿el .gitignore menciona `.advisors`?») se equivocaría del lado CARO.
  //    Cada fila de abajo es un .gitignore plausible donde el texto dice «ya está cubierta» y `git check-ignore`
  //    dice que NO: negación suelta, subruta, archivo suelto, comodín de extensión, ruta anclada, espacio
  //    escapado, comentario pegado al final de la línea. Con una versión textual, TODAS devolverían
  //    [] y el repo commitearía los artefactos efímeros de advisors.
  //
  // 🔴 Y se prueba contra GIT DE VERDAD, no contra una reimplementación de sus reglas: si el
  //    criterio se probara con un motor propio, el test daría verde exactamente en los casos en
  //    que el motor propio se equivoca igual que el código.
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'pipe-c2-'));
  execFileSync('git', ['init', '-q', repo], { stdio: 'ignore' });

  const probe = (rel) => {
    try {
      execFileSync('git', ['-C', repo, 'check-ignore', '-q', '--', rel], { stdio: 'ignore' });
      return true;
    } catch (e) { return e && e.status === 1 ? false : null; }
  };
  const con = (gitignore) => {
    fs.writeFileSync(path.join(repo, '.gitignore'), gitignore);
    return computeGitignoreNeeds(probe);
  };

  // (1) los que NO ignoran nada aunque nombren la carpeta: hay que agregar el bloque canónico.
  const NO_ALCANZAN = [
    ['negación suelta', '!**/.advisors/dod-runtime/\n.dashboard/\n'],
    ['negación suelta simple', '!.advisors/\n.dashboard/\n'],
    ['sólo la evidencia', '.advisors/dod-runtime/\n.dashboard/\n'],
    ['un archivo suelto', '.advisors/tests-result.json\n.dashboard/\n'],
    ['comodín de extensión', '.advisors/*.json\n.dashboard/\n'],
    ['subruta profunda', 'docs/.advisors/algo.md\n.dashboard/\n'],
    ['subruta de un subproyecto', 'src/.advisors/\n.dashboard/\n'],
    ['ruta anclada a otra carpeta', '/src/.advisors/\n.dashboard/\n'],
    ['comentario pegado al final', '.advisors/ # no viajan\n.dashboard/\n'],
    ['espacio escapado', '.advisors\\ \n.dashboard/\n'],
    ['nombre parecido', '.advisors-viejo/\n.dashboard/\n'],
  ];
  for (const [nombre, gi] of NO_ALCANZAN) {
    const { append } = con(gi);
    assert.ok(append.includes('**/.advisors/*'),
      `«${nombre}»: git NO ignora los artefactos efímeros, así que falta la regla y hay que ponerla`);
    assert.ok(!append.includes('.advisors/'),
      `«${nombre}»: y lo que se agrega NUNCA es \`.advisors/\` a secas — esa línea anula la negación`);
  }

  // (2) los que SÍ alcanzan: no se toca nada.
  for (const [nombre, gi] of [
    ['el par canónico', '**/.advisors/*\n!**/.advisors/dod-runtime/\n.dashboard/\n'],
    ['la línea simple de siempre', '.advisors/\n.dashboard/\n'],
    ['sin barra final', '.advisors\n.dashboard\n'],
    ['comodín de carpeta', '.advisors/**\n.dashboard/\n'],
  ]) {
    assert.deepEqual(con(gi).append, [], `«${nombre}»: git ya los ignora, no hay nada que agregar`);
  }

  // (3) el .gitignore vacío: van las dos.
  const vacio = con('');
  assert.ok(vacio.append.includes('**/.advisors/*') && vacio.append.includes('.dashboard/'));

  // (4) se decide carpeta por carpeta.
  assert.deepEqual(con('**/.advisors/*\n!**/.advisors/dod-runtime/\n').append, ['.dashboard/'],
    '.advisors cubierta, .dashboard no: se agrega sólo la que falta');

  fs.rmSync(repo, { recursive: true, force: true });
});

test('PipeC2_AvisaCuandoLaEvidenciaDeCierreNoViaja', () => {
  // 🔴 El caso que el preflight no debe INSTALAR: `.advisors/` a secas ignora también
  //    `.advisors/dod-runtime/`, así que la evidencia de cierre no viaja y el medidor SDLC la lee
  //    como 0%.
  // 🔴 Quedarse en «ya está cubierta» y no decir nada dejaría al repo midiendo 0% para siempre sin que nadie sepa
  //    por qué. Y NO se reescribe solo: pisar la decisión del repo en silencio sería
  //    el mismo pecado del otro lado.
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'pipe-c2-aviso-'));
  execFileSync('git', ['init', '-q', repo], { stdio: 'ignore' });
  fs.writeFileSync(path.join(repo, '.gitignore'), '.advisors/\n.dashboard/\n');
  const probe = (rel) => {
    try {
      execFileSync('git', ['-C', repo, 'check-ignore', '-q', '--', rel], { stdio: 'ignore' });
      return true;
    } catch (e) { return e && e.status === 1 ? false : null; }
  };
  const { append, notices } = computeGitignoreNeeds(probe);
  assert.deepEqual(append, [], 'no se toca el archivo: el repo ya decidió');
  assert.equal(notices.length, 1, `tiene que avisar UNA vez y trajo ${JSON.stringify(notices)}`);
  assert.match(notices[0], /evidencia de cierre/, 'y el aviso dice cuál es el problema');
  assert.match(notices[0], /No lo cambio solo/, 'y que la decisión es de una persona');
  fs.rmSync(repo, { recursive: true, force: true });
});

test('PipeC2_NoPuderPreguntarNoEsFalta', () => {
  // 🔴 Tratar el `null` del probe como «falta» → en un directorio que no es repo git
  //    (o sin git instalado) el preflight appendearía a ciegas sobre un .gitignore que no leyó.
  //    «No pude mirar» y «miré y falta» no se escriben igual.
  const { append, notices } = computeGitignoreNeeds(() => null);
  assert.deepEqual(append, [], 'sin poder preguntar no se toca nada');
  assert.equal(notices.length, 2, 'y se deja constancia de las dos carpetas');
  for (const n of notices) assert.match(n, /no pude preguntarle a git/i);
});

test('GateMerge_ElScriptDelGateYLaCarpetaTyconSonCompartidos', () => {
  const { e2eConfig, selectE2eApps } = require(path.join(SCRIPTS, 'pipeline.js'));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'e2egate-'));
  fs.mkdirSync(path.join(repo, '.tycon'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'scripts', 'e2e-gate.sh'), '#!/usr/bin/env bash\n');
  for (const a of ['app-uno', 'app-dos']) {
    fs.mkdirSync(path.join(repo, a, 'e2e'), { recursive: true });
    fs.writeFileSync(path.join(repo, a, 'playwright.config.ts'), 'export default {};\n');
    fs.writeFileSync(path.join(repo, a, 'e2e', 'x.spec.ts'), '// spec\n');
  }
  // Sin `shared_paths:` a propósito — como el repo del framework, que no declara ninguno.
  fs.writeFileSync(path.join(repo, '.tycon', 'advisors.yaml'),
    'e2e:\n  gate: scripts/e2e-gate.sh\n  frontend_dirs:\n    - app-uno\n    - app-dos\n');
  const cfg = e2eConfig(repo);
  const bn = (xs) => xs.map((d) => path.basename(d));
  assert.deepEqual(cfg.shared_paths, [], 'precondición: el repo NO declara shared_paths');

  // (a) EL RENGLÓN DEL FIX: tocar el script del gate ejerce TODAS las apps.
  assert.equal(selectE2eApps(cfg, ['scripts/e2e-gate.sh']).length, 2,
    'modificar el ejecutor de las pruebas tiene que correr las pruebas, no "0 apps tocadas"');
  assert.equal(selectE2eApps(cfg, [path.join(repo, 'scripts', 'e2e-gate.sh')]).length, 2,
    'también con path ABSOLUTO (lo que guarda marker.filesTouched)');

  // (b) `.tycon/` entero como PREFIJO: una config futura entra sin que nadie la agregue.
  assert.equal(selectE2eApps(cfg, ['.tycon/advisors.yaml']).length, 2, 'no-regresión: la config del control');
  assert.equal(selectE2eApps(cfg, ['.tycon/e2e-critical-specs.txt']).length, 2,
    'un manifest nuevo bajo .tycon/ entra solo, sin declararlo');
  assert.equal(selectE2eApps(cfg, ['.tycon/precondiciones-futuras.yaml']).length, 2,
    'cualquier config futura bajo .tycon/ también');

  // (c) El gate por DEFAULT del harness (fuera del repo) NO convierte todo en compartido.
  fs.writeFileSync(path.join(repo, '.tycon', 'advisors.yaml'),
    'e2e:\n  frontend_dirs:\n    - app-uno\n    - app-dos\n');
  const cfgDefault = e2eConfig(repo);
  assert.ok(!cfgDefault.gate.startsWith(repo), 'precondición: el gate por default vive fuera del repo');
  assert.deepEqual(selectE2eApps(cfgDefault, ['README.md']), [],
    'con el gate del harness, un cambio ajeno sigue sin correr nada');

  // (d) La selección quirúrgica no se rompió: no se volvió "todo es compartido".
  assert.deepEqual(bn(selectE2eApps(cfg, ['app-uno/src/x.tsx'])), ['app-uno']);
  assert.deepEqual(selectE2eApps(cfg, ['README.md', 'docs/x.md']), [],
    'un cambio de docs sigue sin correr E2E');
  assert.deepEqual(selectE2eApps(cfg, ['scripts/deploy.sh']), [],
    'otro script de scripts/ que NO es el gate declarado no dispara nada');

  fs.rmSync(repo, { recursive: true, force: true });
});

// ═══════════════════════════════════════════════════════════════════════════════════════════════
// La evidencia de cierre nace en el repo de la STORY, no en el del código.
// Ejemplo: stories en Project, código en Backend/FrontEnd/Web. Si el pipeline dejara la
// evidencia donde corre (el código), el portón de CI de Project —que sólo mira su checkout—
// daría rojo en cada pull request y habría que copiarla a mano.
// ═══════════════════════════════════════════════════════════════════════════════════════════════
function repoTmp(prefix) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  execFileSync('git', ['init', '-q', d], { stdio: 'ignore' });
  return fs.realpathSync(d);
}

test('EvidenciaNaceEnElRepoDeLaStory_AunqueElCodigoEsteEnOtro', () => {
  const { evidenceDirForStory } = require(path.join(SCRIPTS, 'lib', 'evidence-config.js'));
  const project = repoTmp('evid-project-');
  const codeRepo = repoTmp('evid-site-');
  fs.mkdirSync(path.join(project, 'specs', 'stories'), { recursive: true });
  const story = path.join(project, 'specs', 'stories', '8-8.md');
  fs.writeFileSync(story, '---\nstory: "8.8"\nstatus: in-progress\n---\n');

  // (1) 🔴 El destino es el repo de la story, no `<cwd>/.advisors/dod-runtime` = el repo del código.
  const cruzado = evidenceDirForStory(story, codeRepo);
  assert.equal(cruzado.dir, path.join(project, '.advisors', 'dod-runtime'), 'va al repo de la story');
  assert.equal(cruzado.crossRepo, true, 'y sabe que son dos repos');
  assert.equal(cruzado.storyRepo, project);
  assert.equal(cruzado.warning, null, 'sin nada que avisar: se resolvió');

  // (2) mismo repo: el directorio de siempre, sin drama.
  const mismo = evidenceDirForStory(story, project);
  assert.equal(mismo.dir, path.join(project, '.advisors', 'dod-runtime'));
  assert.equal(mismo.crossRepo, false);

  // (3) story fuera de git: cae al repo de trabajo Y LO DICE (un fallback mudo se lee como decisión).
  const suelta = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'evid-suelta-')), 'x.md');
  fs.writeFileSync(suelta, '---\nstory: "1.1"\n---\n');
  const fallback = evidenceDirForStory(suelta, codeRepo);
  assert.equal(fallback.dir, path.join(codeRepo, '.advisors', 'dod-runtime'));
  assert.equal(fallback.source, 'fallback-repo');
  assert.match(fallback.warning, /portón de CI/, 'avisa que el portón no la va a ver');

  // (4) el comando del CLI devuelve lo mismo (es lo que consume el step 7c).
  const out = execFileSync(process.execPath, [path.join(SCRIPTS, 'pipeline.js'), 'evidence-dir',
    '--story', story, '--repo', codeRepo, '--plain'], { encoding: 'utf8' }).trim();
  assert.equal(out, cruzado.dir, 'el CLI --plain imprime el mismo destino');
  const json = JSON.parse(execFileSync(process.execPath, [path.join(SCRIPTS, 'pipeline.js'), 'evidence-dir',
    '--story', story, '--repo', codeRepo], { encoding: 'utf8' }));
  assert.equal(json.cross_repo, true);
  // Project sin .gitignore: git no ignora nada → no hay aviso de "se la traga".
  assert.ok(!json.gitignore_notices, 'sin .gitignore que se la trague no hay aviso');
  // Project que se la TRAGA: el aviso viaja con la respuesta — es lo que hacía rojo al portón.
  fs.writeFileSync(path.join(project, '.gitignore'), '.advisors/\n');
  const traga = JSON.parse(execFileSync(process.execPath, [path.join(SCRIPTS, 'pipeline.js'), 'evidence-dir',
    '--story', story, '--repo', codeRepo], { encoding: 'utf8' }));
  assert.ok(Array.isArray(traga.gitignore_notices) && /evidencia de cierre/.test(traga.gitignore_notices[0]),
    'si el repo de la story se traga la evidencia, el comando lo dice');

  for (const d of [project, codeRepo, path.dirname(suelta)]) fs.rmSync(d, { recursive: true, force: true });
});

test('PipeC2_ElRegistroDeRevisoresTambienViaja_ProbadoContraGit', () => {
  // 🔴 El segundo muro: el portón exige, para `done`, el run dir con
  //    `review-roster.json` + `findings.json` en el repo de la story — y si ningún repo de la
  //    organización los trackea, `**/.advisors/*` + `!dod-runtime/` los sigue ignorando.
  //    Se prueba contra git de verdad (check-ignore), no contra una lectura del texto.
  const { GITIGNORE_ADVISORS, computeGitignoreNeeds } = require(path.join(SCRIPTS, 'pipeline.js'));
  const repo = repoTmp('pipe-c2-roster-');
  const ignora = (rel) => {
    try { execFileSync('git', ['-C', repo, 'check-ignore', '-q', '--', rel], { stdio: 'ignore' }); return true; }
    catch (e) { return e && e.status === 1 ? false : null; }
  };
  fs.writeFileSync(path.join(repo, '.gitignore'), GITIGNORE_ADVISORS.join('\n') + '\n');
  const viaja = [
    '.advisors/dod-runtime/8.8-20260905T190000Z.md',
    '.advisors/pipeline-runs/8.8-20260905120000/review-roster.json',
    '.advisors/pipeline-runs/8.8-20260905120000/findings.json',
  ];
  const noViaja = [
    '.advisors/tests-result.json',
    '.advisors/pipeline-runs/8.8-20260905120000/step-05-advisor-reports/security.md',
    '.advisors/pipeline-runs/8.8-20260905120000/advisor-context.md',
    '.advisors/runtime-matrix/cache.json',
  ];
  for (const f of viaja) assert.equal(ignora(f), false, `${f} tiene que VIAJAR`);
  for (const f of noViaja) assert.equal(ignora(f), true, `${f} NO tiene que viajar`);

  // El par canónico viejo (sin la re-inclusión del roster) NO se reescribe solo, pero AVISA que
  // el registro de revisores no viaja — y avisa UNA vez, con las dos cosas si faltan las dos.
  fs.writeFileSync(path.join(repo, '.gitignore'), '**/.advisors/*\n!**/.advisors/dod-runtime/\n.dashboard/\n');
  const viejo = computeGitignoreNeeds(ignora);
  assert.deepEqual(viejo.append, [], 'ya decidió: no se toca');
  assert.equal(viejo.notices.length, 1);
  assert.match(viejo.notices[0], /registro de revisores/);
  assert.doesNotMatch(viejo.notices[0], /evidencia de cierre de cada story NO viaja/, 'la evidencia sí viaja acá: no se acusa de más');
  fs.writeFileSync(path.join(repo, '.gitignore'), '.advisors/\n.dashboard/\n');
  const todo = computeGitignoreNeeds(ignora);
  assert.equal(todo.notices.length, 1, 'un solo aviso aunque falten las dos');
  assert.match(todo.notices[0], /evidencia de cierre/);
  assert.match(todo.notices[0], /registro de revisores/);
  fs.rmSync(repo, { recursive: true, force: true });
});

test('ProyeccionDelRunDirAlRepoDeLaStory_SoloRosterYFindings', () => {
  const { projectRunToStoryRepo } = require(path.join(SCRIPTS, 'pipeline.js'));
  const project = repoTmp('proj-story-');
  const codeRepo = repoTmp('proj-code-');
  fs.mkdirSync(path.join(project, 'specs'), { recursive: true });
  const story = path.join(project, 'specs', '8-8.md');
  fs.writeFileSync(story, '---\nstory: "8.8"\n---\n');
  const runDir = path.join(codeRepo, '.advisors', 'pipeline-runs', '8.8-20260905120000');
  fs.mkdirSync(path.join(runDir, 'step-05-advisor-reports'), { recursive: true });
  fs.writeFileSync(path.join(runDir, 'review-roster.json'), '{"version":1}');
  fs.writeFileSync(path.join(runDir, 'findings.json'), '[]');
  fs.writeFileSync(path.join(runDir, 'step-05-advisor-reports', 'sec.md'), 'pesado');

  const r = projectRunToStoryRepo(runDir, story);
  const dest = path.join(project, '.advisors', 'pipeline-runs', '8.8-20260905120000');
  assert.equal(r.projected, true);
  assert.equal(r.dest, dest, 'mismo nombre de corrida, en el repo de la story');
  assert.ok(fs.existsSync(path.join(dest, 'review-roster.json')) && fs.existsSync(path.join(dest, 'findings.json')));
  assert.ok(!fs.existsSync(path.join(dest, 'step-05-advisor-reports')), 'los reportes pesados NO se proyectan');

  // Mismo repo → no hace nada (no se duplica el run dir sobre sí mismo).
  const mismo = projectRunToStoryRepo(runDir, path.join(codeRepo, 'specs-x.md'));
  fs.writeFileSync(path.join(codeRepo, 'specs-x.md'), '---\nstory: "9.9"\n---\n');
  assert.equal(projectRunToStoryRepo(runDir, path.join(codeRepo, 'specs-x.md')).projected, false);
  assert.equal(mismo.projected, false);

  // write-findings de verdad, con la story en otro repo: proyecta y lo dice. Sin una corrida abierta, la carpeta que ya
  // tiene su findings.json se nombra a propósito (--run-dir). Con una carpeta personal propia y sin TYCON_HOME: el cruce
  // de write-findings lee los registros de la carpeta de estado, y la real trae lo que lanzaron otras sesiones.
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'proj-home-'));
  const env = { ...process.env, ...fakeHomeEnv(casa) };
  delete env.TYCON_HOME;
  const out = JSON.parse(execFileSync(process.execPath, [path.join(SCRIPTS, 'pipeline.js'), 'write-findings',
    '--story', story, '--repo', codeRepo, '--run-dir', runDir, '--findings', '-'], { encoding: 'utf8', input: '[]', env }));
  assert.ok(out.wrote && out.projected_to_story_repo, `write-findings proyecta al repo de la story: ${JSON.stringify(out)}`);
  assert.ok(fs.existsSync(path.join(out.projected_to_story_repo, 'findings.json')));

  for (const d of [project, codeRepo, casa]) fs.rmSync(d, { recursive: true, force: true });
});

// El registro de aprobaciones viaja con la misma proyección: une líneas, nunca pisa.
function dosReposConCorrida(prefijo) {
  const project = repoTmp(`${prefijo}-story-`);
  const codeRepo = repoTmp(`${prefijo}-code-`);
  fs.mkdirSync(path.join(project, 'specs'), { recursive: true });
  const story = path.join(project, 'specs', '8-8.md');
  fs.writeFileSync(story, '---\nstory: "8.8"\n---\n');
  const nombre = '8.8-20260905120000';
  const runDir = path.join(codeRepo, '.advisors', 'pipeline-runs', nombre);
  fs.mkdirSync(runDir, { recursive: true });
  const dest = path.join(project, '.advisors', 'pipeline-runs', nombre);
  const limpiar = () => { for (const d of [project, codeRepo]) fs.rmSync(d, { recursive: true, force: true }); };
  return { project, codeRepo, story, runDir, dest, limpiar };
}
const lineaAp = (que, quien = 'ana@example.com') => JSON.stringify({ que, cuando: '2026-10-25T12:00:00Z', commit: 'abc1234', tipo: 'manual', quien, via: 'chat' });

test('Proyeccion_Registro_LlegaAlRepoDeLaStory @story-8.133 @ac-1', () => {
  const { projectRunToStoryRepo } = require(path.join(SCRIPTS, 'pipeline.js'));
  const c = dosReposConCorrida('proj-ap1');
  fs.writeFileSync(path.join(c.runDir, 'approvals.jsonl'), `${lineaAp('plan')}\n${lineaAp('maqueta')}\n`);
  const r = projectRunToStoryRepo(c.runDir, c.story);
  assert.equal(r.projected, true, JSON.stringify(r));
  assert.ok(r.copied.includes('approvals.jsonl'), JSON.stringify(r));
  assert.equal(fs.readFileSync(path.join(c.dest, 'approvals.jsonl'), 'utf8'), `${lineaAp('plan')}\n${lineaAp('maqueta')}\n`);
  c.limpiar();
});

test('Proyeccion_Registro_UneSinPisar @story-8.133 @ac-2', () => {
  const { projectRunToStoryRepo } = require(path.join(SCRIPTS, 'pipeline.js'));
  const c = dosReposConCorrida('proj-ap2');
  fs.writeFileSync(path.join(c.runDir, 'approvals.jsonl'), `${lineaAp('plan')}\n${lineaAp('maqueta')}\n`);
  fs.mkdirSync(c.dest, { recursive: true });
  // una línea propia del destino (copiada a mano o de otra máquina), sin salto al final, y una igual al origen
  const propia = lineaAp('exencion SEC-C1', 'bob@example.com');
  fs.writeFileSync(path.join(c.dest, 'approvals.jsonl'), `${propia}\n${lineaAp('plan')}`);
  projectRunToStoryRepo(c.runDir, c.story);
  assert.deepEqual(fs.readFileSync(path.join(c.dest, 'approvals.jsonl'), 'utf8').split('\n'), [propia, lineaAp('plan'), lineaAp('maqueta'), '']);
  // otra vez: no duplica nada
  projectRunToStoryRepo(c.runDir, c.story);
  assert.equal(fs.readFileSync(path.join(c.dest, 'approvals.jsonl'), 'utf8').split('\n').filter(Boolean).length, 3);
  c.limpiar();
});

test('Proyeccion_Registro_DestinoIlegible_NoEscribe @story-8.133 @ac-3', () => {
  const { projectRunToStoryRepo } = require(path.join(SCRIPTS, 'pipeline.js'));
  const c = dosReposConCorrida('proj-ap3');
  fs.writeFileSync(path.join(c.runDir, 'approvals.jsonl'), `${lineaAp('plan')}\n`);
  fs.writeFileSync(path.join(c.runDir, 'review-roster.json'), '{"version":1}');
  // el destino del registro es una carpeta: no se puede leer como archivo
  fs.mkdirSync(path.join(c.dest, 'approvals.jsonl'), { recursive: true });
  fs.writeFileSync(path.join(c.dest, 'approvals.jsonl', 'adentro.txt'), 'x');
  const r = projectRunToStoryRepo(c.runDir, c.story);
  assert.equal(r.projected, false, JSON.stringify(r));
  assert.match(r.reason, /^no se pudo/);
  assert.ok(fs.statSync(path.join(c.dest, 'approvals.jsonl')).isDirectory(), 'el destino queda como estaba');
  assert.deepEqual(fs.readdirSync(path.join(c.dest, 'approvals.jsonl')), ['adentro.txt']);
  assert.ok(fs.existsSync(path.join(c.dest, 'review-roster.json')), 'lo demás se copia igual');
  c.limpiar();
});

test('Proyeccion_MismoRepo_NoHaceNada @story-8.133 @ac-4', () => {
  const { projectRunToStoryRepo } = require(path.join(SCRIPTS, 'pipeline.js'));
  const c = dosReposConCorrida('proj-ap4');
  fs.writeFileSync(path.join(c.runDir, 'approvals.jsonl'), `${lineaAp('plan')}\n`);
  const storyAca = path.join(c.codeRepo, 'story-8-8.md');
  fs.writeFileSync(storyAca, '---\nstory: "8.8"\n---\n');
  const antes = fs.readdirSync(path.join(c.codeRepo, '.advisors', 'pipeline-runs'));
  const r = projectRunToStoryRepo(c.runDir, storyAca);
  assert.equal(r.projected, false);
  assert.equal(r.reason, 'mismo repo');
  assert.deepEqual(fs.readdirSync(path.join(c.codeRepo, '.advisors', 'pipeline-runs')), antes);
  assert.deepEqual(fs.readdirSync(c.runDir), ['approvals.jsonl']);
  c.limpiar();
});

test('Proyeccion_ReportesPesados_SiguenAfuera @story-8.133 @ac-15', () => {
  const { projectRunToStoryRepo } = require(path.join(SCRIPTS, 'pipeline.js'));
  const c = dosReposConCorrida('proj-ap16');
  fs.mkdirSync(path.join(c.runDir, 'step-05-advisor-reports'), { recursive: true });
  fs.writeFileSync(path.join(c.runDir, 'step-05-advisor-reports', 'sec.md'), 'pesado');
  fs.writeFileSync(path.join(c.runDir, 'step-02-bmad-plan.md'), 'el plan');
  fs.writeFileSync(path.join(c.runDir, 'step-02-plan-aprobado.md'), 'el plan');
  fs.writeFileSync(path.join(c.runDir, 'review-roster.json'), '{"version":1}');
  fs.writeFileSync(path.join(c.runDir, 'findings.json'), '[]');
  fs.writeFileSync(path.join(c.runDir, 'approvals.jsonl'), `${lineaAp('plan')}\n`);
  const r = projectRunToStoryRepo(c.runDir, c.story);
  // la copia del plan aprobado viaja también (issue #2085): quien revisa, retoma o audita la story la lee; el borrador y
  // los informes no
  assert.deepEqual([...r.copied].sort(), ['approvals.jsonl', 'findings.json', 'review-roster.json', 'step-02-plan-aprobado.md']);
  assert.deepEqual(fs.readdirSync(c.dest).sort(), ['approvals.jsonl', 'findings.json', 'review-roster.json', 'step-02-plan-aprobado.md']);
  c.limpiar();
});

test('Regla_PortonYCierre_MismoVeredicto @story-8.133 @ac-14', () => {
  const approvals = require(path.join(SCRIPTS, 'lib', 'approvals.js'));
  const { revisarAprobaciones } = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'ci', 'tycon-ci-gate.js'));
  const repo = repoTmp('regla-unica-');
  fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });
  const casos = {
    'con-plan': { roster: { registro_aprobaciones: 1 }, registro: `${lineaAp('plan')}\n`, regla: null },
    'sin-plan': { roster: { registro_aprobaciones: 1 }, registro: `${lineaAp('maqueta')}\n`, regla: 'sin-aprobacion-del-plan' },
    'sin-registro': { roster: { registro_aprobaciones: 1 }, registro: null, regla: 'sin-registro-de-aprobaciones' },
    ilegible: { roster: { registro_aprobaciones: 1 }, registro: `${lineaAp('plan')}\nesto no es json\n`, regla: 'registro-de-aprobaciones-invalido' },
    'sin-declarar': { roster: {}, registro: null, regla: null },
  };
  let n = 0;
  for (const [caso, c] of Object.entries(casos)) {
    n += 1;
    const id = `9.${80 + n}`;
    const story = path.join(repo, 'specs', `story-${id}-${caso}.md`);
    fs.writeFileSync(story, `---\nstory: "${id}"\n---\n`);
    const dir = path.join(repo, '.advisors', 'pipeline-runs', `${id}-20991231120000`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'review-roster.json'), JSON.stringify(c.roster));
    if (c.registro !== null) fs.writeFileSync(path.join(dir, approvals.FILE), c.registro);
    const delCierre = approvals.faltaElPlan({ registro: approvals.leer(dir), roster: c.roster });
    const delPorton = revisarAprobaciones(repo, id, story).hallazgos.map((h) => h.regla);
    assert.equal(delCierre ? delCierre.regla : null, c.regla, `el cierre, ${caso}`);
    assert.deepEqual(delPorton, c.regla ? [c.regla] : [], `el portón, ${caso}`);
  }
  // los mensajes del portón no cambian
  const sin = revisarAprobaciones(repo, '9.82', path.join(repo, 'specs', 'story-9.82-sin-plan.md')).hallazgos[0];
  assert.match(sin.mensaje, /existe pero no trae la aprobación del plan, y la ejecución llegó a los revisores/);
  const sinReg = revisarAprobaciones(repo, '9.83', path.join(repo, 'specs', 'story-9.83-sin-registro.md')).hallazgos[0];
  assert.match(sinReg.mensaje, /llegó a los revisores y no trae `approvals\.jsonl`/);
  const avisos = revisarAprobaciones(repo, '9.85', path.join(repo, 'specs', 'story-9.85-sin-declarar.md')).avisos;
  assert.equal(avisos[0].regla, 'sin-registro-de-aprobaciones', 'la corrida sin declarar sigue avisando');
  fs.rmSync(repo, { recursive: true, force: true });
});

test('PipeC2_LaSondaRealLePreguntaAGit_NoDevuelveNullSiempre', () => {
  // 🔴 Los casos de arriba prueban `computeGitignoreNeeds` con una sonda escrita en el test; la sonda de
  //    PRODUCCIÓN (`gitIgnoraProbe`) se prueba aparte: si usara `execFileSync` sin requerirlo, tiraría
  //    ReferenceError adentro del try y devolvería `null` para TODO — o sea el preflight diría "no pude
  //    preguntarle a git" en cada repo y no tocaría ni avisaría nada.
  //    Un test que prueba el criterio con una sonda propia no prueba la sonda.
  const { gitIgnoraProbe } = require(path.join(SCRIPTS, 'pipeline.js'));
  const repo = repoTmp('pipe-c2-sonda-');
  fs.writeFileSync(path.join(repo, '.gitignore'), '.dashboard/\n');
  const probe = gitIgnoraProbe(repo);
  assert.equal(probe('.dashboard/__sonda-pipe-c2__'), true, 'ignorada → true');
  assert.equal(probe('.advisors/pipeline-runs/__sonda-pipe-c2__'), false, 'no ignorada → false (NO null)');
  assert.equal(gitIgnoraProbe(path.join(repo, 'no-existe'))('x'), null, 'sin repo → null, que es lo único que significa "no pude"');
  fs.rmSync(repo, { recursive: true, force: true });
});

// ═══════════════════════════════════════════════════════════════════════════════════════════════
// Tres defectos que los tests de arriba no cazan, porque prueban el criterio con
// sondas propias y funciones nuevas, no el camino real. Cada caso reproduce el defecto.
// ═══════════════════════════════════════════════════════════════════════════════════════════════
test('Marker_PersisteEvidenceDir_YLoReseteaAlCambiarDeStory', () => {
  // 🔴 `cmdSet` preserva lo EXISTENTE (spread) y también tiene que tomar lo que trae el payload: si `start` manda
  //    `evidenceDir` y el marker sale sin él, la prosa promete un `get → evidenceDir` falso.
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'mk-evid-'));
  const SID = 'mk-evid';
  const set = (payload) => JSON.parse(execFileSync(process.execPath, [MARKER, 'set', JSON.stringify(payload)], markerEnv(SID, fakeHome)));
  const conDir = set({ storyId: 'A', storyPath: '/abs/a.md', repoPath: '/tmp/code', evidenceDir: '/tmp/specs/.advisors/dod-runtime', stepsPending: [0, 1, 2, 3] });
  assert.equal(conDir.evidenceDir, '/tmp/specs/.advisors/dod-runtime', 'set guarda evidenceDir');
  const get = JSON.parse(execFileSync(process.execPath, [MARKER, 'get'], markerEnv(SID, fakeHome)));
  assert.equal(get.evidenceDir, '/tmp/specs/.advisors/dod-runtime', 'y get lo devuelve');
  // set de la MISMA story sin el campo → se conserva (como cualquier otro campo de la corrida)
  assert.equal(set({ storyId: 'A', storyPath: '/abs/a.md' }).evidenceDir, '/tmp/specs/.advisors/dod-runtime');
  // set de OTRA story → se resetea: es estado de corrida, y la story B puede vivir en otro repo
  assert.equal(set({ storyId: 'B', storyPath: '/abs/b.md', stepsPending: [0, 1, 2, 3] }).evidenceDir, null, 'story nueva NO hereda el destino de la anterior');
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

test('PipeC2_EsIdempotenteConSuPropioBloque_SondaReal', () => {
  // 🔴 La sonda de lo efímero no puede ser hijo DIRECTO de `pipeline-runs/`, que el bloque re-incluye: con el
  //    bloque puesto no estaría ignorada → "sin decisión" → el bloque se agregaría de nuevo en CADA start. Y por el
  //    mismo hueco viajarían archivos sueltos bajo `pipeline-runs/` (`timing-dump-*.json`). Se prueba con la sonda REAL.
  const { GITIGNORE_ADVISORS, computeGitignoreNeeds, gitIgnoraProbe } = require(path.join(SCRIPTS, 'pipeline.js'));
  const repo = repoTmp('pipe-c2-idem-');
  fs.writeFileSync(path.join(repo, '.gitignore'), GITIGNORE_ADVISORS.join('\n') + '\n.dashboard/\n');
  const r1 = computeGitignoreNeeds(gitIgnoraProbe(repo));
  assert.deepEqual(r1.append, [], `con el bloque puesto no se agrega nada: ${JSON.stringify(r1.append)}`);
  assert.deepEqual(r1.notices, [], `ni se avisa nada: ${JSON.stringify(r1.notices)}`);
  const ignora = gitIgnoraProbe(repo);
  assert.equal(ignora('.advisors/pipeline-runs/timing-dump-2026-06-18T2350.json'), true, 'un archivo suelto bajo pipeline-runs/ NO viaja');
  assert.equal(ignora('.advisors/pipeline-runs/8.8-20260905120000/review-roster.json'), false, 'el roster de una corrida sí');
  assert.equal(ignora('.advisors/pipeline-runs/8.8-20260905120000/advisor-context.md'), true, 'lo demás de la corrida no');
  // El bloque de la primera versión del día (sin las dos líneas del medio) tampoco se re-agrega:
  // la sonda a nieto lo lee como "ya decidió" (esos repos se corrigen por PR, no por append).
  const viejo = GITIGNORE_ADVISORS.filter((l) => l !== '**/.advisors/pipeline-runs/*' && l !== '!**/.advisors/pipeline-runs/*/');
  fs.writeFileSync(path.join(repo, '.gitignore'), viejo.join('\n') + '\n.dashboard/\n');
  assert.deepEqual(computeGitignoreNeeds(gitIgnoraProbe(repo)).append, [], 'el bloque viejo del mismo día tampoco se re-agrega');
  fs.rmSync(repo, { recursive: true, force: true });
});

test('RosterProyectado_ElFrenoLocalDelRepoDeLaStoryLoAcepta', () => {
  // 🔴 Al commitear el `done` en el repo de la story, `revisarRosterLocal` no puede cruzar el roster contra el
  //    ledger de spawns filtrando por repo = cwd (la story), porque los spawns están
  //    estampados con el repo del CÓDIGO → `sin-testigo`, exit 2, con el testigo en la misma máquina.
  const { projectRunToStoryRepo } = require(path.join(SCRIPTS, 'pipeline.js'));
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'roster-proj-home-'));
  const project = repoTmp('roster-proj-story-');
  const code = repoTmp('roster-proj-code-');
  const runsDir = path.join(fakeHome, '.claude', '.tycon-pipeline', 'advisor-runs');
  fs.mkdirSync(runsDir, { recursive: true });
  const spawns = [
    { ts: '2026-09-05T20:00:00.000Z', advisor: 'tycon-plugin-security-basics', model: 'opus', repo: code, story: '8.8' },
    { ts: '2026-09-05T20:00:01.000Z', advisor: 'tycon-plugin-react-conventions', model: 'sonnet', repo: code, story: '8.8' },
  ];
  fs.writeFileSync(path.join(runsDir, 'sid-x.jsonl'), spawns.map((s) => JSON.stringify(s)).join('\n') + '\n');
  const runDir = path.join(code, '.advisors', 'pipeline-runs', '8.8-20260905200000');
  fs.mkdirSync(runDir, { recursive: true });
  const rlib = require(path.join(SCRIPTS, 'lib', 'review-roster.js'));
  rlib.write(runDir, { lines: spawns, story: '8.8', sessionId: 'sid-x', headSha: 'abc1234' });
  fs.writeFileSync(path.join(runDir, 'findings.json'), '[]\n');
  fs.mkdirSync(path.join(project, 'specs'), { recursive: true });
  const story = path.join(project, 'specs', '8-8.md');
  fs.writeFileSync(story, '---\nstory: "8.8"\nstatus: review\n---\n');
  const pr = projectRunToStoryRepo(runDir, story);
  assert.equal(pr.projected, true);
  const proyectado = JSON.parse(fs.readFileSync(path.join(pr.dest, 'review-roster.json'), 'utf8'));
  assert.equal(proyectado.projected_from && proyectado.projected_from.repo, code, 'el roster proyectado dice de dónde viene');

  // El freno REAL, en un proceso con el HOME falso (el ledger vive bajo ~/.claude/.tycon-pipeline).
  const freno = (cwd) => JSON.parse(execFileSync(process.execPath, ['-e',
    `const r = require(${JSON.stringify(path.join(SCRIPTS, 'on-pre-commit.js'))}).revisarRosterLocal(${JSON.stringify(cwd)}, '8.8'); process.stdout.write(JSON.stringify(r));`],
  { encoding: 'utf8', env: { ...process.env, ...fakeHomeEnv(fakeHome) } }));
  assert.equal(freno(project), null, `en el repo de la story el roster proyectado PASA: ${JSON.stringify(freno(project))}`);
  assert.equal(freno(code), null, 'y en el repo del código sigue pasando como siempre');
  // El mismo roster SIN la anotación → sin-testigo.
  delete proyectado.projected_from;
  fs.writeFileSync(path.join(pr.dest, 'review-roster.json'), JSON.stringify(proyectado));
  const sin = freno(project);
  assert.equal(sin && sin.reason, 'sin-testigo', 'sin la anotación el freno no encuentra el testigo (era el defecto)');
  for (const d of [fakeHome, project, code]) fs.rmSync(d, { recursive: true, force: true });
});


// ── UNA definición de «evidencia de cierre» para las cuatro capas ─────────────────────────────
// Si el freno del Edit aceptara cualquier `<id>-*.md` — matriz y self-audit incluidos — mientras el del
// commit y el portón de CI los excluyen, una story podría pasar el Edit, figurar «cubierta» en el
// tablero, y rebotar en el commit y en el pull request. Por eso los cuatro importan el mismo criterio
// (`lib/closing-evidence.js`; el portón lleva una copia con test de paridad).
// 🔴 `hasDodEvidence` con un directorio que SOLO tiene la matriz tiene que devolver false.
test('hasDodEvidence: la matriz por AC sola NO es evidencia de cierre (mismo criterio que el commit y el portón)', () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'dodev-matriz-'));
  const dod = path.join(ws, '.advisors', 'dod-runtime');
  fs.mkdirSync(dod, { recursive: true });
  fs.mkdirSync(path.join(ws, '.git'), { recursive: true });
  fs.writeFileSync(path.join(dod, '7.7-runtime-matrix.md'), '| AC | evidencia |\n| 1 | (sin evidencia) |\n');
  fs.writeFileSync(path.join(dod, '7.7-self-audit-iter2.md'), '# self audit\n');
  fs.writeFileSync(path.join(dod, '7.7-manual-test-plan.md'), '# plan\n');
  assert.equal(ofwHook.hasDodEvidence([ws], '7.7'), false,
    'matriz + self-audit + plan manual: ninguno es la prueba, los tres son la declaración');
  fs.writeFileSync(path.join(dod, '7.7-dod-runtime-checker.md'), '# DoD runtime\nAC #1 ✅\n');
  assert.equal(ofwHook.hasDodEvidence([ws], '7.7'), true, 'con el informe de cierre real, sí');
  // y el ledger de smokes SOLO también alcanza
  const ws2 = fs.mkdtempSync(path.join(os.tmpdir(), 'dodev-ledger-'));
  fs.mkdirSync(path.join(ws2, '.advisors', 'dod-runtime'), { recursive: true });
  fs.mkdirSync(path.join(ws2, '.git'), { recursive: true });
  fs.writeFileSync(path.join(ws2, '.advisors', 'dod-runtime', '7.8-smoke-ledger.jsonl'), '{"story":"7.8","acs":[1],"exit":0}\n');
  assert.equal(ofwHook.hasDodEvidence([ws2], '7.8'), true, '64 pruebas anotadas por la máquina son evidencia, aunque nadie haya redactado el informe');
  fs.rmSync(ws2, { recursive: true, force: true });
  fs.rmSync(ws, { recursive: true, force: true });
});

test('las dos capas del skill (Edit y commit) deciden con la MISMA función', () => {
  const lib = require(path.join(SCRIPTS, 'lib', 'closing-evidence.js'));
  for (const [f, esperado] of [
    ['1.1-runtime-matrix.md', false], ['1.1-self-audit.md', false], ['1.1-self-audit-iter3.md', false],
    ['1.1-manual-test-plan.md', false],
    // 🔴 El ledger de smokes CUENTA: es el registro crudo de cada
    // prueba que corrió con su resultado — más difícil de falsear que un informe redactado.
    ['1.1-smoke-ledger.jsonl', true], ['1.1-smoke-driver.mjs', false],
    ['1.1-2026-08-31T10-00-00Z.md', true], ['1.1-dod-runtime-checker.md', true], ['1.1-e2e-gate-20260831T100000Z.md', true],
  ]) {
    assert.equal(lib.esEvidenciaDeCierre(f), esperado, f);
  }
});

// ── El gate de evidencia elige por cuánto DOCUMENTA, no por orden alfabético ──────────────────
// `findDodEvidence` no elige el nombre lexicográficamente mayor, y `parseAcsFromEvidence` entiende más que
// `AC #N`: dos generadores del mismo pipeline escriben tags distintos (el gate E2E escribe `@ac-N`). Con
// `e2e-gate-` (letra e) y `full-dod-runtime-` (letra f) compitiendo contra un
// timestamp, ganaría el que cayera — y si ganara el de `@ac-N`, el gate leería 0 criterios y
// bloquearía un commit legítimo.
// 🔴 (1) `@ac-3` se reconoce; (2) con dos candidatos, no gana el alfabético.
test('parseAcsFromEvidence entiende también los tags @ac-N del gate E2E', () => {
  const acs = opcHook.parseAcsFromEvidence('## Tests corridos\n- login @story-m-10 @ac-1 @ac-3\n- AC #2 ok\n');
  assert.deepEqual(acs.sort(), ['#1', '#2', '#3'], `dio ${JSON.stringify(acs)}`);
});

test('findDodEvidence elige el candidato que documenta MÁS criterios, no el de nombre mayor', () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'dodev-lex-'));
  const dod = path.join(ws, '.advisors', 'dod-runtime');
  fs.mkdirSync(dod, { recursive: true }); fs.mkdirSync(path.join(ws, '.git'), { recursive: true });
  // 🔴 El nombre que compite es `full-dod-runtime-` (letra f), que gana alfabéticamente sobre
  // `e2e-gate-` (letra e)... y documenta 1. Con el timestamp plano (dígito), que pierde alfabéticamente contra
  // `e2e-gate-`, un código con orden alfabético también elegiría bien y el test no reproduciría nada.
  fs.writeFileSync(path.join(dod, 'M-10-full-dod-runtime-20260827T001549Z.md'), 'AC #1 ✅\n');
  // ...mientras el gate E2E documenta 9, pero en `@ac-N`
  fs.writeFileSync(path.join(dod, 'M-10-e2e-gate-20260827T001549Z.md'),
    '## Tests corridos\n' + [1,2,3,4,5,6,7,8,9].map((n) => `- t${n} @story-m-10 @ac-${n}`).join('\n') + '\n');
  const best = opcHook.findDodEvidence(ws, 'M-10');
  assert.ok(best, 'tiene que encontrar evidencia');
  assert.equal(best.filename, 'M-10-e2e-gate-20260827T001549Z.md',
    `eligió ${best.filename}: el que documenta 9 criterios pierde contra el que documenta 1 por una letra`);
  assert.equal(opcHook.parseAcsFromEvidence(best.content).length, 9);
  fs.rmSync(ws, { recursive: true, force: true });
});

// 🔴 Una corrida FALLIDA no compite: sin esto, la
// narrativa de enero con verdict=FAIL y cinco «AC #N ❌» le gana a la de junio con tres ✅.
test('findDodEvidence: una evidencia vieja y FALLIDA con más ACs no le gana a la real y nueva', () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'dodev-fail-'));
  const dod = path.join(ws, '.advisors', 'dod-runtime');
  fs.mkdirSync(dod, { recursive: true }); fs.mkdirSync(path.join(ws, '.git'), { recursive: true });
  fs.writeFileSync(path.join(dod, '7.1-20260101T000000Z.md'), '# DoD\nverdict=FAIL\nAC #1 ❌\nAC #2 ❌\nAC #3 ❌\nAC #4 ❌\nAC #5 ❌\n');
  fs.writeFileSync(path.join(dod, '7.1-20260601T000000Z.md'), '# DoD\n- verdict: PASS\nAC #1 ✅\nAC #2 ✅\nAC #3 ✅\n');
  const best = opcHook.findDodEvidence(ws, '7.1');
  assert.equal(best.filename, '7.1-20260601T000000Z.md', `eligió ${best.filename}: la corrida fallida no compite`);
  assert.equal(best.fallido, false);
  fs.rmSync(ws, { recursive: true, force: true });
});

test('findDodEvidence: si la ÚNICA evidencia declara FAIL, se devuelve marcada como fallida', () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'dodev-onlyfail-'));
  const dod = path.join(ws, '.advisors', 'dod-runtime');
  fs.mkdirSync(dod, { recursive: true }); fs.mkdirSync(path.join(ws, '.git'), { recursive: true });
  fs.writeFileSync(path.join(dod, '7.1-e2e-gate-20260101T000000Z.md'), '# E2E Gate\n\nverdict=FAIL\n- @story-7-1 @ac-1 uno\n');
  const best = opcHook.findDodEvidence(ws, '7.1');
  assert.equal(best.fallido, true);
  fs.rmSync(ws, { recursive: true, force: true });
});

test('evidenciaDeclaraFail entiende los tres formatos del pipeline y no se confunde con prosa', () => {
  assert.equal(opcHook.evidenciaDeclaraFail('verdict=FAIL\n'), true, 'gate E2E');
  assert.equal(opcHook.evidenciaDeclaraFail('- VERDICT: **FAIL**\n'), true, 'narrativa en negrita');
  assert.equal(opcHook.evidenciaDeclaraFail('## Verdict global\n\nFAIL\n'), true, 'sección final');
  assert.equal(opcHook.evidenciaDeclaraFail('- VERDICT: PASS\n- ASSERT FAIL: x esperado y\n'), false, 'un assert fallido dentro de un PASS no es el veredicto');
  assert.equal(opcHook.evidenciaDeclaraFail('si el verdict fuera FAIL habría que…'), false, 'prosa');
});

test('findDodEvidence: a igual cantidad de criterios, gana el más reciente por fecha real', () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'dodev-mtime-'));
  const dod = path.join(ws, '.advisors', 'dod-runtime');
  fs.mkdirSync(dod, { recursive: true }); fs.mkdirSync(path.join(ws, '.git'), { recursive: true });
  const viejo = path.join(dod, 'M-10-zzz-viejo.md'), nuevo = path.join(dod, 'M-10-aaa-nuevo.md');
  fs.writeFileSync(viejo, 'AC #1 ✅\n'); fs.writeFileSync(nuevo, 'AC #1 ✅\n');
  const t0 = new Date('2026-01-01T00:00:00Z'), t1 = new Date('2026-06-01T00:00:00Z');
  fs.utimesSync(viejo, t0, t0); fs.utimesSync(nuevo, t1, t1);
  assert.equal(opcHook.findDodEvidence(ws, 'M-10').filename, 'M-10-aaa-nuevo.md', 'el nombre «zzz» no puede ganarle a la fecha');
  fs.rmSync(ws, { recursive: true, force: true });
});

// ── `review → done` también se juzga — AVISANDO, hasta que se decida frenar ─────────────────
// `isCriticalStatusTransition` considera crítica no sólo la ENTRADA a {review, done} desde afuera sino también
// `review → done`: si no, esa transición no dispara advisors, ni roster, ni evidencia — el hook sale 0 y mudo aunque
// el roster esté mal. En los repos de producto lo tapa el portón del pull request; en
// el arnés no lo tapa nadie. Entra avisando hasta que se decida frenar (contra el historial frenaría el 100 %,
// porque el roster y la proyección de evidencia tienen días), y con TYCON_REVIEW_A_DONE=block pasa a bloquear.
// 🔴 El hook no puede salir 0 sin una palabra ante `review → done` sin evidencia ni revisores.
function repoConTransicion(desde, hasta) {
  const { execFileSync } = require('node:child_process');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rad-home-'));
  const repo = path.join(home, 'repo');
  fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });
  fs.mkdirSync(path.join(repo, '.tycon'), { recursive: true });
  const g = (...a) => execFileSync('git', ['-C', repo, ...a], { stdio: 'ignore' });
  g('init', '-q', '-b', 'main');
  const story = (st) => `---\nstory: "7.1"\nepic: "7"\nstatus: ${st}\ntests_pending_runtime:\n  - E1\n---\n\n# Story 7.1\n\n## Acceptance Criteria\n1. algo\n\n## Tests\n| E1 | Playwright | login |\n`;
  fs.writeFileSync(path.join(repo, 'specs', 'story-7.1.md'), story(desde));
  g('add', '-A'); g('-c', 'user.email=b@b', '-c', 'user.name=b', 'commit', '-q', '-m', 'base');
  fs.writeFileSync(path.join(repo, 'specs', 'story-7.1.md'), story(hasta));
  g('add', '-A');
  return { home, repo };
}
function correrHook(f, env) {
  const { spawnSync } = require('node:child_process');
  return spawnSync(process.execPath, [path.join(SCRIPTS, 'on-pre-commit.js')], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', session_id: 'rad-s1', cwd: f.repo,
      tool_input: { command: 'git commit -m "cierra"' } }),
    env: { ...process.env, ...fakeHomeEnv(f.home), ...(env || {}) }, cwd: f.repo, encoding: 'utf8',
  });
}

test('review → done sin evidencia ni revisores: AVISA por stderr y deja pasar (default)', () => {
  const f = repoConTransicion('review', 'done');
  const r = correrHook(f);
  assert.equal(r.status, 0, `en modo aviso no bloquea (stderr: ${(r.stderr || '').slice(0, 200)})`);
  assert.match(r.stderr || '', /review → done|review -> done/, 'dice que es la transición interna la que está juzgando');
  assert.match(r.stderr || '', /7\.1/, 'nombra la story');
  const gl = fs.readFileSync(path.join(f.home, '.claude', '.tycon-pipeline', 'gates.log'), 'utf8');
  assert.match(gl, /"name":"review-a-done"/, 'queda medido en gates.log');
  assert.match(gl, /"action":"warn"/);
  fs.rmSync(f.home, { recursive: true, force: true });
});

test('review → done con TYCON_REVIEW_A_DONE=block: BLOQUEA como una transición crítica (y el valor de antes de la story 8.9 sigue valiendo)', () => {
  // `block` es el valor vigente; el valor viejo sigue frenando hasta el retiro
  for (const valor of ['block', 'freno']) {
    const f = repoConTransicion('review', 'done');
    const r = correrHook(f, { TYCON_REVIEW_A_DONE: valor });
    assert.equal(r.status, 2, `con TYCON_REVIEW_A_DONE=${valor} bloquea (stderr: ${(r.stderr || '').slice(0, 200)})`);
    fs.rmSync(f.home, { recursive: true, force: true });
  }
  // cualquier otro valor no frena: sigue avisando
  const f = repoConTransicion('review', 'done');
  assert.equal(correrHook(f, { TYCON_REVIEW_A_DONE: '1' }).status, 0, 'un valor que no es block no frena');
  fs.rmSync(f.home, { recursive: true, force: true });
});

// El valor viejo frena igual, pero el hook tiene que anotar el uso: el registro es lo que decide el retiro del nombre viejo.
// Con `freno`, el registro de usos de la HOME no puede quedar vacío. Necesita el arnés (es quien anota): sin él, se dice.
test('el valor de antes en las dos llaves del portón frena Y se anota el uso; `block` no anota nada', (t) => {
  const arnes = process.env.TYCON_GUIDES_DIR;
  if (!arnes || !fs.existsSync(path.join(arnes, 'scripts', 'lib', 'legacy-names.js')) || !fs.existsSync(path.join(arnes, 'scripts', 'install-tycon-hooks.sh'))) {
    t.skip('NO MEDIDO — sin TYCON_GUIDES_DIR apuntando a un arnés: el uso lo anota la biblioteca del arnés');
    return;
  }
  const usos = (home) => {
    const fl = path.join(home, '.claude', '.tycon-pipeline', 'legacy-names.jsonl');
    return fs.existsSync(fl) ? fs.readFileSync(fl, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  };
  // cada llave en el caso que la lee: la transición review → done, y un registro de revisores que no cuadra
  const casos = [
    ['TYCON_REVIEW_A_DONE', () => repoConTransicion('review', 'done'), correrHook],
    ['TYCON_ROSTER_NAMES', () => repoConRosterYFindings({ reviewers: ['tycon-plugin-security-basics'], firmantes: ['tycon-plugin-security-basics', 'tycon-fantasma'] }), hook713],
  ];
  for (const [llave, armar, correr] of casos) {
    for (const [valor, anota] of [['freno', true], ['block', false]]) {
      const f = armar();
      assert.equal(correr(f, { [llave]: valor, TYCON_GUIDES_DIR: arnes }).status, 2, `${llave}=${valor} frena`);
      const u = usos(f.home).filter((x) => x.kind === 'value' && x.old === 'freno' && x.new === 'block');
      assert.equal(u.length > 0, anota, `${llave}=${valor}: ${anota ? 'se anota el uso' : 'no anota nada'} — ${JSON.stringify(usos(f.home))}`);
      fs.rmSync(f.home, { recursive: true, force: true });
    }
  }
});

// 🔴 La ventana de medición vence SOLA: la fecha «revisar el 20/09» no puede vivir sólo en una ficha del inbox
// donde nada la mira. El propio aviso trae cuántas veces habló y, pasado el día, exige la decisión; sin eso
// no traería ni la cuenta ni la fecha, con TYCON_TODAY después del 20 o sin él.
test('review → done antes del vencimiento: el aviso trae la cuenta y la fecha en que se decide', () => {
  const f = repoConTransicion('review', 'done');
  const gl = path.join(f.home, '.claude', '.tycon-pipeline', 'gates.log');
  fs.mkdirSync(path.dirname(gl), { recursive: true });
  fs.writeFileSync(gl, ['{"name":"review-a-done","action":"warn","storyId":"1.1"}', '{"name":"review-a-done","action":"warn","storyId":"2.2"}', '{"name":"otro","action":"warn"}'].join('\n') + '\n');
  const r = correrHook(f, { TYCON_TODAY: '2026-09-15' });
  assert.equal(r.status, 0);
  assert.match(r.stderr || '', /Van 2 aviso\(s\)/, 'cuenta sólo los review-a-done previos, no otras líneas');
  assert.match(r.stderr || '', /2026-09-20/, 'dice cuándo se decide');
  assert.doesNotMatch(r.stderr || '', /VENCIÓ/);
  fs.rmSync(f.home, { recursive: true, force: true });
});

test('review → done después del vencimiento: el aviso dice que VENCIÓ, cuánto habló y qué decidir', () => {
  const f = repoConTransicion('review', 'done');
  const gl = path.join(f.home, '.claude', '.tycon-pipeline', 'gates.log');
  fs.mkdirSync(path.dirname(gl), { recursive: true });
  fs.writeFileSync(gl, '{"name":"review-a-done","action":"warn","storyId":"1.1"}\n');
  const r = correrHook(f, { TYCON_TODAY: '2026-09-21' });
  assert.equal(r.status, 0, 'sigue sin frenar: la decisión es del dev, no del calendario');
  assert.match(r.stderr || '', /VENCIÓ el 2026-09-20/);
  assert.match(r.stderr || '', /habló 1 vez/);
  assert.match(r.stderr || '', /TYCON_REVIEW_A_DONE=block/, 'nombra la decisión que hay que tomar');
  fs.rmSync(f.home, { recursive: true, force: true });
});

test('review → done sin gates.log previo: la cuenta arranca en 0 y no revienta', () => {
  const f = repoConTransicion('review', 'done');
  const r = correrHook(f, { TYCON_TODAY: '2026-09-15' });
  assert.equal(r.status, 0);
  assert.match(r.stderr || '', /Van 0 aviso\(s\)/);
  fs.rmSync(f.home, { recursive: true, force: true });
});

// 🔴 El «sólo aviso» no puede marcarse por spec ANTES de calcular la transición de pipelines: si no,
// `review → done` + `pipelines.X: in-progress → done` en el mismo commit —la última tanda de una story entregada
// en tandas— bajaría a aviso también la violación del Trigger 2, que bloquea sola.
// Tiene que dar exit 2, no exit 0 con «⚠️ AVISO».
function repoConTransicionYPipelines(desde, hasta, pipeDesde, pipeHasta) {
  const { execFileSync } = require('node:child_process');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rad-pipe-home-'));
  const repo = path.join(home, 'repo');
  fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });
  fs.mkdirSync(path.join(repo, '.tycon'), { recursive: true });
  const g = (...a) => execFileSync('git', ['-C', repo, ...a], { stdio: 'ignore' });
  g('init', '-q', '-b', 'main');
  const story = (st, ps) => `---\nstory: "7.2"\nepic: "7"\nstatus: ${st}\npipelines:\n  entrega-2:\n    status: ${ps}\ntests_pending_runtime:\n  - E1\n---\n\n# Story 7.2\n\n## Acceptance Criteria\n1. algo\n\n## Tests\n| E1 | Playwright | login |\n`;
  fs.writeFileSync(path.join(repo, 'specs', 'story-7.2.md'), story(desde, pipeDesde));
  g('add', '-A'); g('-c', 'user.email=b@b', '-c', 'user.name=b', 'commit', '-q', '-m', 'base');
  fs.writeFileSync(path.join(repo, 'specs', 'story-7.2.md'), story(hasta, pipeHasta));
  g('add', '-A');
  return { home, repo };
}

test('review → done + pipelines.X → done en el mismo commit, sin evidencia: BLOQUEA (el Trigger 2 no baja a aviso)', () => {
  const f = repoConTransicionYPipelines('review', 'done', 'in-progress', 'done');
  const r = correrHook(f, { TYCON_ADVISORS_GATE: 'off' });   // aislar: que llegue al Trigger 2
  assert.equal(r.status, 2, `la transición de pipelines bloqueaba sola y tiene que seguir bloqueando (stderr: ${(r.stderr || '').slice(0, 300)})`);
  assert.match(r.stderr || '', /pipelines/, 'nombra la transición de pipelines como motivo');
  fs.rmSync(f.home, { recursive: true, force: true });
});

test('review → done + pipelines.X → done, con el gate de advisors prendido: también BLOQUEA', () => {
  const f = repoConTransicionYPipelines('review', 'done', 'in-progress', 'done');
  const r = correrHook(f);
  assert.equal(r.status, 2, `stderr: ${(r.stderr || '').slice(0, 300)}`);
  fs.rmSync(f.home, { recursive: true, force: true });
});

test('review → done con el bloque pipelines QUIETO: sigue siendo sólo aviso (la intención se preserva)', () => {
  const f = repoConTransicionYPipelines('review', 'done', 'done', 'done');
  const r = correrHook(f);
  assert.equal(r.status, 0, `sin transición de pipelines es la interna pura: aviso (stderr: ${(r.stderr || '').slice(0, 300)})`);
  assert.match(r.stderr || '', /AVISO/);
  fs.rmSync(f.home, { recursive: true, force: true });
});

test('in-progress → done sigue siendo crítica y bloquea, con o sin la variable', () => {
  const f = repoConTransicion('in-progress', 'done');
  const r = correrHook(f);
  assert.equal(r.status, 2, 'la entrada a done desde afuera no cambió');
  fs.rmSync(f.home, { recursive: true, force: true });
});

// ── Las vueltas MANUALES de revisores también cuentan ───────────────────────────────────────
// 🔴 Una story con 5 vueltas de revisores (16 invocaciones, documentadas en su reporte consolidado) daría la
// métrica `advisor_rerun_loop_iterations` = 2 si las vueltas 3, 4 y 5 fueran re-invocaciones manuales de dos o
// tres revisores puntuales después del pase adversarial: como nunca completan una ronda formal, no dejarían
// rastro.
test('vuelta manual: después del sello, el primer revisor abre la vuelta N.1', () => {
  const { vueltaManual } = require(path.join(SCRIPTS, 'lib', 'advisor-round.js'));
  const t = (s) => `2026-09-06T10:${s}:00.000Z`;
  const base = [
    L({ event: 'step5-start', expected: ['a', 'b'], iter: 2 }),
    L({ ts: t('00'), advisor: 'a', story: '1.1' }), L({ ts: t('00'), advisor: 'b', story: '1.1' }),
    L({ event: 'auto-snapshot', iter: 2 }),
  ];
  const r = vueltaManual([...base, L({ ts: t('20'), advisor: 'a', story: '1.1' })]);
  assert.deepEqual(r, { abre: true, iter: '2.1', k: 1 });
  // 🔴 sólo los revisores de la ronda abren vueltas: el capturador, el DoD checker y el validador de OTRA story no
  assert.equal(vueltaManual([...base, L({ ts: t('20'), advisor: 'tycon-retrospective-capturer', story: null })]).abre, false, 'el capturador no es una vuelta');
  assert.equal(vueltaManual([...base, L({ ts: t('20'), advisor: 'tycon-dod-runtime-checker', story: '1.1' })]).abre, false, 'el DoD checker del 7c no es una vuelta');
  // un revisor que NO estuvo en la ronda formal (un especialista que entró después) SÍ abre ([13])
  assert.deepEqual(vueltaManual([...base, L({ ts: t('20'), advisor: 'worker-lifecycle-reviewer', story: '1.1' })]), { abre: true, iter: '2.1', k: 1 }, 'un especialista fuera del expected también es una vuelta');
  // un chequeador que corrió DENTRO de la ventana formal sigue sin ser revisor ([18])
  const conChequeador = [base[0], base[1], L({ ts: t('00'), advisor: 'tycon-ac-coverage-checker', story: '1.1' }), base[2], base[3]];
  assert.equal(vueltaManual([...conChequeador, L({ ts: t('20'), advisor: 'tycon-ac-coverage-checker', story: '1.1' })]).abre, false, 'haber corrido en la ronda no lo vuelve revisor');
  assert.equal(vueltaManual([...base, L({ ts: t('20'), advisor: 'a', story: '9.9' })]).abre, false, 'otra story no es esta ronda');
  assert.equal(vueltaManual([...base, L({ ts: t('20'), advisor: 'a', story: null })]).abre, false, 'sin story atribuida tampoco (crítico D6)');
  // sin el sello, la ronda sigue siendo la formal: no hay vuelta manual
  const sinSello = vueltaManual(base.slice(0, 3).concat([L({ ts: t('20'), advisor: 'a', story: '1.1' })]));
  assert.equal(sinSello.abre, false);
  // un agente de exploración no es un revisor
  assert.equal(vueltaManual([...base, L({ ts: t('20'), advisor: 'Explore', story: '1.1' })]).abre, false);
});

test('vuelta manual: otro revisor se SUMA a la vuelta abierta; el MISMO revisor de nuevo la cierra y abre N.2', () => {
  const { vueltaManual } = require(path.join(SCRIPTS, 'lib', 'advisor-round.js'));
  const t = (s) => `2026-09-06T10:${s}:00.000Z`;
  const base = [
    L({ event: 'step5-start', expected: ['a', 'b'], iter: 2 }),
    L({ ts: t('00'), advisor: 'a', story: '1.1' }), L({ ts: t('00'), advisor: 'b', story: '1.1' }),
    L({ event: 'auto-snapshot', iter: 2 }),
    L({ ts: t('20'), advisor: 'a', story: '1.1' }), L({ event: 'manual-iter', iter: '2.1' }),
  ];
  const suma = vueltaManual([...base, L({ ts: t('21'), advisor: 'b', story: '1.1' })]);
  assert.equal(suma.abre, false, 'b es otro revisor: misma vuelta 2.1');
  assert.equal(suma.iter, '2.1');
  const repite = vueltaManual([...base, L({ ts: t('21'), advisor: 'b', story: '1.1' }), L({ ts: t('35'), advisor: 'a', story: '1.1' })]);
  assert.deepEqual(repite, { abre: true, iter: '2.2', k: 2 }, 'a vuelve a correr 15 min después: vuelta nueva');
  // dentro de la ventana de fan-out (90 s) el mismo revisor es paralelismo, no una vuelta
  const fanout = vueltaManual([...base, L({ ts: '2026-09-06T10:20:30.000Z', advisor: 'a', story: '1.1' })]);
  assert.equal(fanout.abre, false, 'a otra vez a los 30 s: fan-out, no vuelta');
  // una story distinta no abre ni cierra nada acá
  const otra = vueltaManual([...base, L({ ts: t('35'), advisor: 'a', story: '9.9' })]);
  assert.equal(otra.abre, false);
  // un re-loop formal nuevo resetea: hasta su sello no hay vueltas manuales
  const reloop = vueltaManual([...base, L({ event: 'step5-start', expected: ['a'], iter: 3 }), L({ ts: t('40'), advisor: 'a', story: '1.1' })]);
  assert.equal(reloop.abre, false);
});

test('vuelta manual: el hook REAL sella manual-iter en el ledger y escribe advisors-iter manual en gates.log', () => {
  const { sessionIdFileKey } = require(path.join(SCRIPTS, 'lib', 'session-id.js'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'vuelta-manual-'));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'vuelta-repo-'));
  require('node:child_process').execFileSync('git', ['-C', repo, 'init', '-q']);
  const sid = 'sesion-vuelta-manual';
  const dirLedger = path.join(home, '.claude', '.tycon-pipeline', 'advisor-runs');
  fs.mkdirSync(dirLedger, { recursive: true });
  const ledger = path.join(dirLedger, `${sessionIdFileKey(sid)}.jsonl`);
  fs.writeFileSync(ledger, [
    L({ event: 'step5-start', expected: ['tycon-plugin-security-basics'], iter: 1 }),
    L({ ts: '2026-09-06T10:00:00.000Z', advisor: 'tycon-plugin-security-basics', story: null, repo }),
    L({ event: 'auto-snapshot', iter: 1 }),
  ].join('\n') + '\n');
  const payload = JSON.stringify({ tool_name: 'Task', session_id: sid, cwd: repo, tool_input: { subagent_type: 'tycon-plugin-security-basics', prompt: 'revisá de nuevo el candado' } });
  const r = require('node:child_process').spawnSync(process.execPath, [path.join(SCRIPTS, 'on-advisor-run.js')], {
    input: payload, encoding: 'utf8', env: { ...process.env, ...fakeHomeEnv(home), TYCON_SPAWN_GOVERNANCE: '0' },
  });
  assert.equal(r.status, 0, r.stderr);
  const sellos = fs.readFileSync(ledger, 'utf8').split('\n').filter((l) => l.includes('"manual-iter"'));
  assert.equal(sellos.length, 1, 'un sello manual-iter en el ledger');
  assert.equal(JSON.parse(sellos[0]).iter, '1.1');
  // 🔴 el sello no es un spawn: summarize() cuenta 2 spawns reales, no 3 (#31)
  const { summarize } = require(path.join(SCRIPTS, 'lib', 'advisor-ledger.js'));
  assert.equal(summarize(fs.readFileSync(ledger, 'utf8'), sid).spawns, 2, 'el sello manual-iter no cuenta como spawn');
  const gates = fs.readFileSync(path.join(home, '.claude', '.tycon-pipeline', 'gates.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const manual = gates.filter((g) => g.name === 'advisors-iter' && g.manual === true);
  assert.equal(manual.length, 1, 'una línea advisors-iter manual en gates.log');
  assert.equal(manual[0].iter, '1.1');
  assert.equal(manual[0].sessionId, sessionIdFileKey(sid));
  // 🔴 Con la foto apagada, tampoco se cuenta (mismo interruptor, declarado)
  const r2 = require('node:child_process').spawnSync(process.execPath, [path.join(SCRIPTS, 'on-advisor-run.js')], {
    input: payload, encoding: 'utf8', env: { ...process.env, ...fakeHomeEnv(home), TYCON_SPAWN_GOVERNANCE: '0', TYCON_AUTO_SNAPSHOT: '0' },
  });
  assert.equal(r2.status, 0);
  assert.equal(fs.readFileSync(ledger, 'utf8').split('\n').filter((l) => l.includes('"manual-iter"')).length, 1, 'apagado: no sella otra vuelta');
  fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(repo, { recursive: true, force: true });
});

// ── La HORA DE ARRANQUE de cada paso ─────────────────────────────────────────────────────────────
// `complete-step` anota el arranque además del fin (`{completedAt}`): si anotara sólo el fin, la
// duración de un paso sería «del fin del anterior al fin de éste», y el tiempo muerto antes de
// empezar caería entero en el paso siguiente.
function markerDe27(home, sid, extra) {
  const dir = path.join(home, '.claude', '.tycon-pipeline', 'active');
  fs.mkdirSync(dir, { recursive: true });
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'r27-'));
  const story = path.join(repo, 'story.md');
  fs.writeFileSync(story, '---\nstory: "9.9"\nstatus: in-progress\n---\n# x\n');
  const m = {
    storyId: '9.9', storyPath: story, repoPath: repo, sessionId: sid,
    startedAt: '2026-09-16T10:00:00.000Z', lastTouch: '2026-09-16T10:00:00.000Z',
    stepsCompleted: [0], stepsPending: [1, 2, 3, 4, 5, 6, 7, 8], clockiStarted: true, adoMarkedActive: true,
    ...extra,
  };
  const file = path.join(dir, `${sid}.json`);
  fs.writeFileSync(file, JSON.stringify(m));
  return { file, repo };
}
const correr27 = (home, sid, script, args) => require('node:child_process').spawnSync(process.execPath, [path.join(SCRIPTS, script), ...args], {
  encoding: 'utf8', env: { ...process.env, ...fakeHomeEnv(home), CLAUDE_CODE_SESSION_ID: sid, TYCON_LANE_LLM: '0' },
});

test('2.7 next anota el arranque del paso que devuelve y no lo mueve', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'h27-'));
  const sid = 'next-arranque-27';
  const { file, repo } = markerDe27(home, sid);
  const r = correr27(home, sid, 'pipeline.js', ['next']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).next_step, 'validate-story');   // el paso viejo 1, por su nombre de máquina
  const m1 = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.ok(m1.stepTimings && m1.stepTimings['1'] && m1.stepTimings['1'].startedAt, 'next deja el arranque del paso 1');
  const t1 = m1.stepTimings['1'].startedAt;
  // una segunda consulta no lo mueve
  const r2 = correr27(home, sid, 'pipeline.js', ['next']);
  assert.equal(r2.status, 0, r2.stderr);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).stepTimings['1'].startedAt, t1, 'la segunda consulta no mueve el arranque');
  // y no anota nada de los pasos que no devolvió
  assert.equal(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8')).stepTimings).join(','), '1');
  fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(repo, { recursive: true, force: true });
});

test('2.7 start-step y complete-step conservan el arranque', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'h27b-'));
  const sid = 'start-step-27';
  const { file, repo } = markerDe27(home, sid);
  const r = correr27(home, sid, 'marker.js', ['start-step', '1']);
  assert.equal(r.status, 0, r.stderr);
  const t1 = JSON.parse(fs.readFileSync(file, 'utf8')).stepTimings['1'].startedAt;
  assert.ok(t1, 'start-step anota el arranque');
  // repetir no lo mueve
  assert.equal(correr27(home, sid, 'marker.js', ['start-step', '1']).status, 0);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).stepTimings['1'].startedAt, t1);
  // complete-step deja los dos campos
  const c = correr27(home, sid, 'marker.js', ['complete-step', '1']);
  assert.equal(c.status, 0, c.stderr);
  const st = JSON.parse(fs.readFileSync(file, 'utf8')).stepTimings['1'];
  assert.equal(st.startedAt, t1, 'complete-step NO pisa el arranque');
  assert.ok(st.completedAt, 'complete-step anota el fin');
  // un paso completo no se vuelve a arrancar
  assert.equal(correr27(home, sid, 'marker.js', ['start-step', '1']).status, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).stepTimings['1'], st, 'un paso completo no se re-arranca');
  // un número de paso inválido no escribe nada y sale ≠ 0
  const mal = correr27(home, sid, 'marker.js', ['start-step', 'x']);
  assert.notEqual(mal.status, 0);
  fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(repo, { recursive: true, force: true });
});

test('2.7 set preserva el arranque dentro de stepTimings', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'h27c-'));
  const sid = 'set-arranque-27';
  const { file, repo } = markerDe27(home, sid, { stepTimings: { 1: { startedAt: '2026-09-16T10:01:00.000Z', completedAt: '2026-09-16T10:05:00.000Z' } } });
  const r = correr27(home, sid, 'marker.js', ['set', JSON.stringify({ storyId: '9.9', storyPath: path.join(repo, 'story.md') })]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).stepTimings['1'].startedAt, '2026-09-16T10:01:00.000Z');
  fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(repo, { recursive: true, force: true });
});

test('2.7 timing-report muestra el arranque como evento propio: el hueco previo no queda dentro del paso', () => {
  // 🔴 Sin el evento `step-N-start`, el delta de `step-2-done` es 30 min (incluye 20 de
  //    hueco antes de arrancar); con él, el arranque parte ese tramo en 20 + 10.
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'h27d-'));
  const sid = 'timing-report-27';
  const { repo } = markerDe27(home, sid, {
    startedAt: '2026-09-16T10:00:00.000Z',
    stepsCompleted: [0, 1, 2],
    stepTimings: {
      1: { completedAt: '2026-09-16T10:10:00.000Z' },                                         // vieja: sin arranque
      2: { startedAt: '2026-09-16T10:30:00.000Z', completedAt: '2026-09-16T10:40:00.000Z' },  // medida
    },
  });
  const r = correr27(home, sid, 'pipeline.js', ['timing-report']);
  assert.equal(r.status, 0, r.stderr);
  const t = JSON.parse(r.stdout).timeline;
  const labels = t.map((e) => e.label);
  assert.deepEqual(labels, ['pipeline-start', 'step-1-done', 'step-2-start', 'step-2-done'], labels.join(','));
  assert.equal(t.find((e) => e.label === 'step-2-start').delta_min, 20, 'el hueco queda antes del arranque');
  assert.equal(t.find((e) => e.label === 'step-2-done').delta_min, 10, 'el paso dura lo que dura');
  assert.ok(!labels.includes('step-1-start'), 'un paso sin arranque no inventa uno');
  fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(repo, { recursive: true, force: true });
});

test('2.7 cambiar de story en la misma sesión NO hereda los arranques de la anterior', () => {
  // 🔴 `set` tiene que resetear stepTimings: `anotarArranque` se niega si ya hay arranque, así que la story nueva
  //    heredaría los de la vieja y la cuenta los tomaría como medidos.
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'h27e-'));
  const sid = 'cambio-story-27';
  const { file, repo } = markerDe27(home, sid, { stepTimings: { 1: { startedAt: '2026-09-16T08:00:00.000Z', completedAt: '2026-09-16T08:10:00.000Z' } } });
  const r = correr27(home, sid, 'marker.js', ['set', JSON.stringify({ storyId: '9.10', storyPath: path.join(repo, 'story.md'), stepsPending: [0, 1, 2, 3, 4, 5, 6, 7, 8] }), '--replace']);
  assert.equal(r.status, 0, r.stderr);
  const st = JSON.parse(fs.readFileSync(file, 'utf8')).stepTimings || {};
  assert.ok(!st['1'], `no queda el paso 1 de la story anterior: ${JSON.stringify(st)}`);
  fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(repo, { recursive: true, force: true });
});

test('2.7 una corrida nueva nace con el arranque del paso 0, y complete-step 0 lo conserva', () => {
  // 🔴 `pipeline.js start` cierra el paso 0 sin arrancarlo y `next` no lo devuelve nunca → en toda corrida real el
  //    paso 0 saldría «estimado» y la corrida «parcial».
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'h27f-'));
  const sid = 'paso0-27';
  fs.mkdirSync(path.join(home, '.claude', '.tycon-pipeline', 'active'), { recursive: true });
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'r27f-'));
  fs.writeFileSync(path.join(repo, 'story.md'), '---\nstory: "9.11"\nstatus: in-progress\n---\n');
  const r = correr27(home, sid, 'marker.js', ['set', JSON.stringify({ storyId: '9.11', storyPath: path.join(repo, 'story.md'), repoPath: repo, stepsPending: [0, 1, 2, 3, 4, 5, 6, 7, 8] })]);
  assert.equal(r.status, 0, r.stderr);
  const file = path.join(home, '.claude', '.tycon-pipeline', 'active', `${sid}.json`);
  const m = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.ok(m.stepTimings && m.stepTimings['0'] && m.stepTimings['0'].startedAt, `paso 0 con arranque: ${JSON.stringify(m.stepTimings)}`);
  assert.equal(correr27(home, sid, 'marker.js', ['complete-step', '0']).status, 0);
  const st0 = JSON.parse(fs.readFileSync(file, 'utf8')).stepTimings['0'];
  assert.equal(st0.startedAt, m.stepTimings['0'].startedAt);
  assert.ok(st0.completedAt);
  fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(repo, { recursive: true, force: true });
});

test('2.7 los sub-pasos (0b, 0c, 5b, 7c) también anotan su arranque', () => {
  // 🔴 Si `next` sólo anotara pasos enteros, los ~30 min del pase
  //    adversarial (5b) caerían como «tiempo entre pasos», fuera del trabajo.
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'h27g-'));
  const sid = 'subpasos-27';
  const { file, repo } = markerDe27(home, sid, { stepsCompleted: [0, 1, 2, 3, 4, 5], stepsPending: [6, 7, 8] });
  const r = correr27(home, sid, 'pipeline.js', ['next']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).next_step, 'adversarial-pass');
  assert.ok(JSON.parse(fs.readFileSync(file, 'utf8')).stepTimings['5b'].startedAt, 'next anota el arranque del 5b (en el número viejo del marcador viejo)');
  assert.equal(correr27(home, sid, 'marker.js', ['start-step', 'live-check']).status, 0);
  assert.ok(JSON.parse(fs.readFileSync(file, 'utf8')).stepTimings['7c'].startedAt, 'start-step live-check anota el 7c del marcador viejo');
  assert.notEqual(correr27(home, sid, 'marker.js', ['start-step', '5z']).status, 0, 'un paso inventado no');
  fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(repo, { recursive: true, force: true });
});


// ── promote-probe + el freno de mark-adversarial-result ─────────────────────────────────────
// El step-05b dice «agregá un test de regresión por cada bug confirmado»; si nada lo verifica, el
// verificador borra su prueba (p. ej. una de integración 200-donde-debía-403, perdida) y el pipeline sigue. Por eso
// la prueba guardada se promueve a la suite con
// `promote-probe`, y el pase no se anota sin que cada confirmado tenga prueba o motivo de diferido.
function repoConProbe(fakeHome, sid) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-repo-'));
  fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
  const probeDir = path.join(repo, '.advisors', 'pipeline-runs', 'A-x', 'step-05b-probes', 'false-negative-classification-1');
  fs.mkdirSync(probeDir, { recursive: true });
  fs.writeFileSync(path.join(probeDir, 'ZZProbeRutas.cs.txt'), '// prueba: espera 403, recibe 200\n');
  fs.writeFileSync(path.join(probeDir, 'COMO-SE-CORRIO.txt'), 'dotnet test --filter …\n');
  writeFakeMarker(fakeHome, sid, { repoPath: repo });
  return { repo, probeDir };
}

test('promote-probe: copia la prueba guardada a la suite y la anota en el marker (no en gates.log)', () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-'));
  const SID = 'pp-ok';
  const { repo, probeDir } = repoConProbe(fakeHome, SID);
  const r = JSON.parse(execFileSync(process.execPath, [MARKER, 'promote-probe', probeDir, '--file', 'ZZProbeRutas.cs.txt', '--a', 'tests/PermisosDeEntregaTests.cs'], markerEnv(SID, fakeHome)));
  assert.equal(r.dest, 'tests/PermisosDeEntregaTests.cs');
  assert.equal(r.promovidas, 1);
  assert.equal(fs.readFileSync(path.join(repo, 'tests', 'PermisosDeEntregaTests.cs'), 'utf8'), '// prueba: espera 403, recibe 200\n', 'mismo contenido, sin el .txt');
  const m = JSON.parse(fs.readFileSync(path.join(fakeHome, '.claude', '.tycon-pipeline', 'active', `${SID}.json`), 'utf8'));
  assert.equal(m.adversarialRegressions.length, 1);
  assert.equal(gatesLines(fakeHome).length, 0, 'promover NO es evaluar un control: nada en gates.log (el tablero lo contaría como control sin estado)');
  fs.rmSync(fakeHome, { recursive: true, force: true }); fs.rmSync(repo, { recursive: true, force: true });
});

test('promote-probe se niega: fuera del repo, nombre de probe (invisible para el pipeline), destino existente, origen ausente', () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-mal-'));
  const SID = 'pp-mal';
  const { repo, probeDir } = repoConProbe(fakeHome, SID);
  fs.writeFileSync(path.join(repo, 'tests', 'Existente.cs'), 'x');
  for (const [a, dest] of [
    ['ZZProbeRutas.cs.txt', '../afuera/T.cs'],
    ['ZZProbeRutas.cs.txt', 'tests/ZZProbeRutas.cs'],
    ['ZZProbeRutas.cs.txt', 'tests/__probe_x.test.ts'],
    ['ZZProbeRutas.cs.txt', 'tests/Existente.cs'],
    ['NoExiste.cs.txt', 'tests/Nuevo.cs'],
  ]) {
    assert.throws(
      () => execFileSync(process.execPath, [MARKER, 'promote-probe', probeDir, '--file', a, '--a', dest], { ...markerEnv(SID, fakeHome), stdio: 'pipe' }),
      (e) => e.status === 2, `${a} → ${dest} debe salir 2`,
    );
  }
  assert.ok(!fs.existsSync(path.join(repo, 'tests', 'ZZProbeRutas.cs')), 'nada escrito');
  assert.equal(fs.readFileSync(path.join(repo, 'tests', 'Existente.cs'), 'utf8'), 'x', 'el existente no se pisa');
  assert.equal(gatesLines(fakeHome).length, 0);
  fs.rmSync(fakeHome, { recursive: true, force: true }); fs.rmSync(repo, { recursive: true, force: true });
});

test('mark-adversarial-result con confirmados exige pruebas + diferidos = N, motivo si difiere, y cuenta lo PROMOVIDO', () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-gate-'));
  const SID = 'pp-gate';
  const { repo, probeDir } = repoConProbe(fakeHome, SID);
  const malos = [
    ['3', '--type', '5b'],                                                          // sin --tests
    ['3', '--type', '5b', '--tests', '1', '--deferred', '1', '--reason', 'm'],    // 1+1 ≠ 3
    ['3', '--type', '5b', '--tests', '0', '--deferred', '3'],                     // diferidos sin motivo
    ['3', '--type', '5b', '--tests', '1', '--deferred', '2', '--reason', 'm'],    // dice 1 prueba, promovidas 0
  ];
  for (const args of malos) {
    assert.throws(
      () => execFileSync(process.execPath, [MARKER, 'mark-adversarial-result', ...args, '--result', resultadoMedido(fakeHome, 3)], { ...markerEnv(SID, fakeHome), stdio: 'pipe' }),
      (e) => e.status === 2, `${JSON.stringify(args)} → exit 2`,
    );
  }
  assert.equal(gatesLines(fakeHome).filter((g) => g.name === 'adversarial-pass').length, 0, 'ningún pase anotado');
  execFileSync(process.execPath, [MARKER, 'promote-probe', probeDir, '--file', 'ZZProbeRutas.cs.txt', '--a', 'tests/R.cs'], markerEnv(SID, fakeHome));
  const ok = JSON.parse(execFileSync(process.execPath, [MARKER, 'mark-adversarial-result', '3', '--type', '5b', '--result', resultadoMedido(fakeHome, 3), '--tests', '1', '--deferred', '2', '--reason', 'código preexistente → story 10.2'], markerEnv(SID, fakeHome)));
  assert.equal(ok.pruebas, 1); assert.equal(ok.diferidos, 2); assert.equal(ok.veredicto, 'no-listo');
  const linea = gatesLines(fakeHome).find((g) => g.name === 'adversarial-pass');
  assert.equal(linea.motivo, 'código preexistente → story 10.2', 'el motivo del diferido queda en el registro');
  // cero confirmados: nada que exigir
  execFileSync(process.execPath, [MARKER, 'mark-adversarial-result', '0', '--type', '5b', '--result', resultadoMedido(fakeHome, 0)], markerEnv(SID, fakeHome));
  fs.rmSync(fakeHome, { recursive: true, force: true }); fs.rmSync(repo, { recursive: true, force: true });
});

// ── 10b del skill de merge: qué sha recibe el latido en cada modo ────────────────────────────────
// 🔴 El 10b no puede decir «--merge <sha del merge>» para los dos modos. En modo `pr` el merge lo hace Azure
// DESPUÉS, así que el ledger de retro-pending.js anota la PUNTA DE LA SOURCE; con el sha del merge el archivo se
// escribe, el gate sigue bloqueando hasta agotar los 3 bloqueos y queda un metrics-*.json de más en
// la serie que leen el nocturno SDLC (first_pass_ratio) y la vista de corridas. Vale para todos los repos que
// mergean por PR.
// El texto es lo único que el agente lee, así que el texto es lo que se prueba — y el comando que
// deja escrito se EJECUTA acá, para que no se pudra (mismo patrón que las suites que extraen el paso
// real de un pipeline en vez de reimplementarlo).
const MERGE_SKILL = path.join(__dirname, '..', '..', '..', 'tycon-merge-to-main', 'SKILL.md');

function bloque10b() {
  const s = fs.readFileSync(MERGE_SKILL, 'utf8');
  const i = s.indexOf('**10b');
  assert.ok(i >= 0, 'el SKILL.md de tycon-merge-to-main no tiene el bloque 10b');
  const fin = s.indexOf('\n## ', i);
  return s.slice(i, fin < 0 ? s.length : fin);
}

// Un pedido abierto no es una fusión. En modo pr el latido no va con la punta de la source al abrir el pedido (el
// latido la rechaza: no está en main): se pide cuando el pedido entra, con el commit que dejó en main.
test('10b: en modo pr el latido se pide cuando el pedido entra, con el commit que dejó en main', () => {
  const b = bloque10b();
  assert.ok(!/--merge <sha del merge>/.test(b),
    '10b sigue mandando «--merge <sha del merge>» sin distinguir modo');
  assert.match(b, /no se corre el latido al abrir el pedido/,
    '10b no dice que en modo pr el latido no se corre al abrir el pedido');
  assert.match(b, /el commit que el pedido dejó en main/,
    '10b no dice que se reclama el commit que el pedido dejó en main');
  assert.match(b, /el que reclama el ledger/,
    '10b no dice que el sha que paga la deuda es el que reclama el ledger');
  // El modo `push` no se toca: ahí el sha SÍ es el del merge recién pusheado.
  assert.match(b, /En modo `push` es el del merge/,
    '10b dejó de decir qué sha va en modo push');
});

// La opción con la que el 10b le pregunta a retro-pending.js es del ARNÉS (`--judge`) y el nombre viejo anda por
// alias. El SKILL.md la nombra con el viejo a propósito —referencia entre
// repos: un arnés anterior sólo entiende ése—, y el viejo sale del mapa del arnés, nunca escrito
// acá (el freno y el termómetro cuentan los nombres de lo que se publica, pruebas incluidas).
const RETRO_PENDING = 'scripts/hooks/retro-pending.js';
function opcionesDelJuicio() { // null = no encontré el mapa del arnés
  const cands = [process.env.TYCON_GUIDES_DIR, path.join(os.homedir(), '.claude', 'tycon-harness'), path.join(os.homedir(), '.claude', 'tycon-claude-guides'),
    path.join(os.homedir(), 'SourceCode', 'tycon-claude-guides')].filter(Boolean);
  for (const dir of cands) {
    let map;
    try { map = JSON.parse(fs.readFileSync(path.join(dir, 'scripts', 'lib', 'renames.json'), 'utf8')); } catch (_) { continue; }
    const e = (map.entries || []).find((x) => x && x.kind === 'option' && x.where === RETRO_PENDING && x.new === 'judge');
    return e ? ['judge', e.old] : ['judge'];   // sin la entrada (retirada): sólo el nombre nuevo
  }
  return null;
}

test('10b: la pregunta a retro-pending.js queda acotada al modo push (en pr lee la ventana de un fetch, no del push)', (t) => {
  // 🔴 Preguntarle siempre a retro-pending.js es un error: en modo pr puede devolver un rango de cientos de commits —
  // la ventana del último fetch, no la del merge—. Un `exento` salido de ahí saltea el latido con la deuda viva.
  const b = bloque10b();
  assert.match(b, /SÓLO en modo `push`/, '10b no acota la pregunta al modo push');
  assert.match(b, /En modo `pr` NO se pregunta/, '10b no dice que en modo pr no se pregunta');
  const ops = opcionesDelJuicio();
  if (!ops) return t.skip('NO MEDIDO — sin el mapa del arnés (TYCON_GUIDES_DIR · ~/.claude/tycon-harness o el nombre viejo · ruta canónica): no sé con qué nombre de opción pregunta el 10b');
  const re = new RegExp(`retro-pending\\.js --(?:${ops.map((o) => o.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')}) <repo>`);
  assert.match(b, re, `10b dejó de mandar a preguntarle a retro-pending.js (--${ops.join(' o --')})`);
});

test('10b: el comando que rescata el sha del ledger CORRE — devuelve la entrada del repo, saltea la exenta, y sin entrada sale 3', () => {
  // 🔴 Romper el one-liner del SKILL.md (o borrarlo) pone este caso en rojo.
  const b = bloque10b();
  const m = b.match(/^\s*(node -e '.*retro-pending\.jsonl.*') <repo>$/m);
  assert.ok(m, '10b no deja escrito el comando que saca el sha del ledger');
  const cmd = m[1];

  const home = fs.mkdtempSync(path.join(os.tmpdir(), '10b-ledger-'));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), '10b-repo-'));
  const otro = fs.mkdtempSync(path.join(os.tmpdir(), '10b-otro-'));
  fs.mkdirSync(path.join(home, '.claude', '.tycon-pipeline'), { recursive: true });
  const ledger = path.join(home, '.claude', '.tycon-pipeline', 'retro-pending.jsonl');
  fs.writeFileSync(ledger, [
    // de otro repo: no se devuelve
    { ts: '2026-09-17T10:00:00Z', repoPath: otro, sha: 'aaaaaaaaaaaa', branch: 'main' },
    // la buena
    { ts: '2026-09-17T11:00:00Z', repoPath: repo, sha: '238213401a82', branch: 'main' },
    // exenta y POSTERIOR: no se paga, y no puede ganarle a la buena por ser la última
    { ts: '2026-09-17T12:00:00Z', repoPath: repo, sha: 'ffffffffffff', branch: 'main', exento: 'solo-tests-docs' },
  ].map((e) => JSON.stringify(e)).join('\n') + '\n');

  const { spawnSync } = require('child_process');
  const correr = (dir) => spawnSync('bash', ['-c', `${cmd} "${dir}"`], { encoding: 'utf8', env: { ...process.env, ...fakeHomeEnv(home), TYCON_HOME: '' } });

  const ok = correr(repo);
  assert.equal(ok.status, 0, `esperaba exit 0: ${ok.stderr}`);
  assert.equal(ok.stdout.trim(), '238213401a82', 'no devolvió la entrada no exenta de ese repo');

  const vacio = correr(fs.mkdtempSync(path.join(os.tmpdir(), '10b-nada-')));
  assert.equal(vacio.status, 3, 'un repo sin entrada tiene que salir 3, no 0 con salida vacía');
  assert.equal(vacio.stdout.trim(), '', 'sin entrada no se imprime ningún sha');

  for (const d of [home, repo, otro]) fs.rmSync(d, { recursive: true, force: true });
});

// ── 9b del skill de merge: ramas efímeras y de dónde salen org/proyecto/repo ─────────────────────
// 🔴 Con el flujo de pull request las ramas source son EFÍMERAS (`story/N.M`, `fix/<slug>`): un step con
// `--delete-source-branch false` fijo y la justificación «dev es de larga vida» acierta para `dev`
// y falla para todo lo demás (quedan ramas `story/*` vivas después del merge).
// Y `org`/`proyecto`/`repo` escritos a ojo son como se termina apuntando `az` al proyecto
// equivocado (`Acme` contra `Acme Logistica`).
// El texto es lo único que el agente lee, así que el texto es lo que se prueba.
const PASO_9B = path.join(__dirname, '..', '..', '..', 'tycon-merge-to-main', 'steps', 'step-09b-create-change-request.md');
const leer9b = () => fs.readFileSync(PASO_9B, 'utf8');

test('9b: la rama source efímera se borra al completar, y la lista de larga vida está en UN solo lugar', () => {
  const s = leer9b();
  assert.ok(!/--delete-source-branch false|"deleteSourceBranch":\s*false/.test(s),
    '9b fija deleteSourceBranch en false: una rama efímera queda viva después del merge');
  assert.match(s, /`dev`, `develop`, `main` y `master`/, '9b no declara la lista de ramas de larga vida');
  assert.match(s, /`deleteSourceBranch`: `false` si la rama de origen es de larga vida, `true` si no/,
    '9b no dice cómo sale deleteSourceBranch de la lista');
  // Un solo lugar: la lista no puede estar también en el SKILL.md.
  const skill = fs.readFileSync(MERGE_SKILL, 'utf8');
  assert.ok(!/RAMAS_DE_LARGA_VIDA|dev develop main|`dev`, `develop`, `main`/.test(skill),
    'la lista de ramas de larga vida quedó duplicada en el SKILL.md: dos copias se separan solas');
});

test('9b: el repo del pedido sale del plan, que lo deriva del remoto origin, no a ojo', () => {
  const s = leer9b();
  assert.match(s, /Salen del remoto `origin`,\s+nunca del nombre de la carpeta/, '9b no dice de dónde sale el repo');
  assert.ok(!/--org <org>|--project <proj>|--repository <repo-name>/.test(s),
    '9b todavía tiene org/proyecto/repo como marcadores para completar a ojo');
  for (const k of ['org', 'project', 'name', 'ghRepo']) assert.match(s, new RegExp(`\`${k}\``), `9b no nombra el campo ${k} del plan`);
});

test('9b: el pedido con conflictos tiene su edge case, y el skill propone cómo destrabarlo', () => {
  const s = leer9b();
  assert.match(s, /Conflictos con la destino/, '9b no cubre el pedido con conflictos');
  assert.match(s, /`conflict: true`/, '9b no dice cómo se detecta un pedido que no puede mergear');
  assert.match(s, /git -C <repo> merge 'origin\/<target>'/, '9b no propone cómo destrabarlo');
  assert.match(s, /re-encola la validación/, '9b no avisa que destrabarlo re-encola la validación');
});

// El parser que el step manda usar tiene que existir y entender las tres formas de remoto del equipo.
// Sin esto, el step quedaría escrito contra una función que alguien movió o renombró.
test('9b: identidadAzure() existe en el arnés y entiende las tres formas de remoto', (t) => {
  // Por el nombre actual del criterio (`harness-repo.js`): con otro nombre no lo encontraría en ningún lado y
  // saldría verde sin mirar nada.
  const lib = [process.env.TYCON_GUIDES_DIR, process.env.TCG, process.cwd(), path.join(os.homedir(), '.tycon', 'harness')].filter(Boolean)
    .map((d) => path.join(d, 'scripts', 'lib', 'harness-repo.js')).find((f) => fs.existsSync(f));
  if (!lib) return t.skip('NO MEDIDO: no encontré scripts/lib/harness-repo.js (TYCON_GUIDES_DIR · TCG · cwd · ~/.tycon/harness)');
  const { identidadAzure } = require(lib);
  assert.deepEqual(identidadAzure('https://org-del-equipo.visualstudio.com/Totora/_git/Backend'),
    { org: 'org-del-equipo', proyecto: 'totora', repo: 'backend', nombre: 'Backend' });
  assert.deepEqual(identidadAzure('https://org-del-equipo@dev.azure.com/org-del-equipo/tycon-claude-guides/_git/tycon-claude-guides'),
    { org: 'org-del-equipo', proyecto: 'tycon-claude-guides', repo: 'tycon-claude-guides', nombre: 'tycon-claude-guides' });
  assert.equal(identidadAzure('git@github.com:alguien/repo.git'), null,
    'un remoto que no es de Azure tiene que dar null para que 9b salga por el Step 9');
});

// ── El cruce findings↔roster también corre EN LA MÁQUINA ─────────────────────────────────────
// `roster-incoherente` es una regla del portón con contraparte local: `revisarRosterLocal` hace el cruce INVERSO
// (roster contra el ledger de spawns) y llama a `rlib.validate(roster)` CON los firmantes de `findings.json`. Sin
// eso, el dev se enteraría recién con el pull request abierto, y el mensaje del portón encima le diría que
// esto "corre en el pre-commit de cada máquina" — lo mandaría a buscar un hook salteado que nunca existió.
//
// El veredicto tiene que ser IDÉNTICO al del portón, y el portón AVISA:
// avisar en los dos lados, y frenar en los dos con TYCON_ROSTER_NAMES=block.
// 🔴 La transición importa: `review → done` entra por el canal REVIEW-A-DONE, que hoy AVISA
// entero (TYCON_REVIEW_A_DONE), así que ahí ni `roster-fabricado` frena y no se puede medir
// nada de esta pieza. La que frena es la ENTRADA a `done` desde afuera — `in-progress → done`.
function repoConRosterYFindings({ firmantes, reviewers, previos }) {
  const { execFileSync } = require('node:child_process');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'r713-home-'));
  const repo = path.join(home, 'repo');
  fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });
  const g = (...a) => execFileSync('git', ['-C', repo, ...a], { stdio: 'ignore' });
  g('init', '-q', '-b', 'main');
  const story = (st) => `---\nstory: "7.13"\nepic: "7"\nstatus: ${st}\n---\n\n# Story 7.13\n\n## Acceptance Criteria\n1. algo\n`;
  const spec = path.join(repo, 'specs', 'story-7.13.md');

  // El run dir con la constancia de los revisores y los hallazgos firmados.
  const runDir = path.join(repo, '.advisors', 'pipeline-runs', '7.13-20260922120000');
  // El informe lo escribe el arnés y anota su huella en el estado de la casa de prueba: escrito a mano no cuenta
  // (T-1506), y sin `findings.json` el freno se queda sólo con él.
  const huellas = require(path.join(SCRIPTS, 'lib', 'reported-criticals.js'));
  const estado = require(path.join(SCRIPTS, 'lib', 'state-dir.js')).stateDir(home);
  const informe = '# reporte\n\nVeredicto: limpio\n';
  const archivo = huellas.writeReportFile({ runDir, advisor: 'sec', text: informe });
  huellas.recordReport({ stateDir: estado, sessionKey: 'r713-s1', advisor: 'sec', iter: 1, story: '7.13',
    run: path.basename(runDir), text: informe, file: archivo });
  const rev = (agent) => ({ agent, kind: 'subagente', model: null, model_source: 'heredado', ts: null, iter: 1 });
  const roster = {
    version: 1, story: '7.13', written_by: 'on-advisor-run.js', ts: '2026-09-22T12:00:00Z',
    base_sha: null, tree_sha: null,
    implementer: { kind: 'sesion-principal', session_id: 'impl-1', model: 'claude-opus-5' },
    reviewers: reviewers.map(rev), iterations: 1, iterations_source: 'ledger',
    ...(previos ? { agentes_previos: previos.map(rev) } : {}),
  };
  fs.writeFileSync(path.join(runDir, 'review-roster.json'), `${JSON.stringify(roster, null, 2)}\n`);
  fs.writeFileSync(path.join(runDir, 'findings.json'), `${JSON.stringify(firmantes.map((a, i) => ({
    rule_id: `X-${i}`, severity: 'WARNING', advisor: typeof a === 'string' ? a : a.advisor,
    ...(typeof a === 'string' ? {} : { tramo: a.tramo }),
    file: 'x.js', disposition: 'open', reason: 'r',
  })), null, 2)}\n`);

  // El TESTIGO: el ledger de spawns de esta máquina. Sin él el freno da `sin-testigo` y nunca
  // llega a mirar los firmantes — el cruce inverso (AC 10) se prueba quitándolo.
  const runsDir = path.join(home, '.claude', '.tycon-pipeline', 'advisor-runs');
  fs.mkdirSync(runsDir, { recursive: true });
  fs.writeFileSync(path.join(runsDir, 'sid-x.jsonl'), [...reviewers, ...(previos || [])]
    .map((a) => JSON.stringify({ ts: '2026-09-22T12:00:00.000Z', advisor: a, model: null, repo, story: '7.13' }))
    .join('\n') + '\n');

  fs.writeFileSync(spec, story('in-progress'));
  g('add', '-A'); g('-c', 'user.email=b@b', '-c', 'user.name=b', 'commit', '-q', '-m', 'base');
  fs.writeFileSync(spec, story('done'));
  g('add', '-A');
  return { home, repo };
}
const hook713 = (f, env) => require('node:child_process').spawnSync(process.execPath,
  [path.join(SCRIPTS, 'on-pre-commit.js')], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', session_id: 'r713-s1',
      cwd: f.repo, tool_input: { command: 'git commit -m "cierra"' } }),
    env: { ...process.env, ...fakeHomeEnv(f.home), ...(env || {}) },
    cwd: f.repo, encoding: 'utf8',
  });

// 🔴 El freno local tiene que mirar los firmantes: sin eso sale limpio con y sin la llave.
test('PreCommit_FindingsNombraRevisorAusente_AvisaYFrenaConLaLlave', () => {
  const f = repoConRosterYFindings({
    reviewers: ['tycon-plugin-security-basics', 'tycon-silent-failure-hunter'],
    firmantes: ['tycon-plugin-security-basics', 'tycon-fantasma'],
  });
  const aviso = hook713(f);
  assert.match(aviso.stderr || '', /roster-incoherente/, 'el freno local usa el MISMO nombre de regla que el portón');
  assert.match(aviso.stderr || '', /tycon-fantasma/, 'y nombra al firmante');
  assert.match(aviso.stderr || '', /7\.13-20260922120000/, 'y la corrida (el AC pide las dos cosas)');
  assert.equal(aviso.status, 0, 'por default AVISA y deja commitear — igual que el portón desde f1d764a');

  const freno = hook713(f, { TYCON_ROSTER_NAMES: 'block' });
  assert.equal(freno.status, 2, 'con la llave puesta frena, igual que el portón');
  assert.equal(hook713(f, { TYCON_ROSTER_NAMES: 'freno' }).status, 2, 'el valor de antes de la story 8.9 sigue frenando hasta el retiro');
  assert.match(freno.stderr || '', /tycon-fantasma/);
  fs.rmSync(f.home, { recursive: true, force: true });
});

// El firmante con la vuelta pegada y el del paso 1 NO son revisores ausentes: son los dos falsos
// positivos que frenaron aquel pull request. Acá se fija que el freno local tampoco los levante.
test('PreCommit_VueltaPegadaYHallazgoDelPaso1_NoSonRevisorAusente', () => {
  const f = repoConRosterYFindings({
    reviewers: ['tycon-silent-failure-hunter'],
    previos: ['tycon-sibling-pattern-reviewer'],
    firmantes: [
      { advisor: 'tycon-silent-failure-hunter', tramo: 'revision' },
      { advisor: 'tycon-sibling-pattern-reviewer', tramo: 'previo' },
      { advisor: 'pase adversarial', tramo: 'pipeline' },
    ],
  });
  const r = hook713(f, { TYCON_ROSTER_NAMES: 'block' });   // con la llave: si levantara algo, frena
  assert.equal(r.status, 0, `ninguno de los tres es un revisor ausente (stderr: ${(r.stderr || '').slice(0, 400)})`);
  assert.ok(!/roster-incoherente/.test(r.stderr || ''), 'y no se nombra la regla');
  fs.rmSync(f.home, { recursive: true, force: true });
});

// AC 10 — el cruce INVERSO no se toca: un roster que lista a alguien que el ledger nunca vio
// spawnear sigue siendo `roster-fabricado`, y eso SÍ frena. Son dos cruces distintos.
test('CruceInverso_RosterFabricado_SigueFrenando', () => {
  const f = repoConRosterYFindings({
    reviewers: ['tycon-plugin-security-basics'],
    firmantes: ['tycon-plugin-security-basics'],
  });
  // El roster gana un revisor que el ledger no tiene: exactamente lo que el cruce inverso caza.
  const rp = path.join(f.repo, '.advisors', 'pipeline-runs', '7.13-20260922120000', 'review-roster.json');
  const roster = JSON.parse(fs.readFileSync(rp, 'utf8'));
  roster.reviewers.push({ agent: 'revisor-inventado', kind: 'subagente', model: null, model_source: 'heredado', ts: null, iter: 1 });
  fs.writeFileSync(rp, `${JSON.stringify(roster, null, 2)}\n`);
  require('node:child_process').execFileSync('git', ['-C', f.repo, 'add', '-A'], { stdio: 'ignore' });
  const r = hook713(f);
  assert.equal(r.status, 2, 'roster-fabricado frena, y no lo ablanda el canal de aviso de los nombres');
  assert.match(r.stderr || '', /revisor-inventado/);
  fs.rmSync(f.home, { recursive: true, force: true });
});

// ── Un `findings.json` corrupto no puede APAGAR el cruce en silencio ─────────────────────────
// `firmantesDeFindings` no puede tragar CUALQUIER error de lectura —archivo ausente y archivo corrupto por
// igual— y devolver null: con null el cruce `roster-incoherente` simplemente NO CORRE y el commit
// pasa como si estuviera todo bien. El `catch` externo de `revisarRosterLocal` está documentado
// como fail-open «porque el portón de CI sigue mirando», pero el portón también depende de que
// `advisoresEnFindings` no trague el error con un `try/catch` mudo: un archivo corrupto apagaría el chequeo en los
// DOS lados sin dejar rastro.
//
// Ausente ≠ corrupto: el primero es normal (los hallazgos se escriben después) y sigue mudo; el
// segundo deja rastro por stderr. Ninguno de los dos frena.
// 🔴 Con el JSON roto no puede quedar mudo: se imprime algo.
test('FindingsCorrupto_NoApagaElCruceEnSilencio', () => {
  const f = repoConRosterYFindings({
    reviewers: ['tycon-plugin-security-basics'],
    firmantes: ['tycon-plugin-security-basics'],
  });
  const fj = path.join(f.repo, '.advisors', 'pipeline-runs', '7.13-20260922120000', 'findings.json');

  // (a) corrupto → avisa por stderr y NO frena
  fs.writeFileSync(fj, '[{ esto no es json');
  require('node:child_process').execFileSync('git', ['-C', f.repo, 'add', '-A'], { stdio: 'ignore' });
  const roto = hook713(f);
  assert.match(roto.stderr || '', /findings\.json/, 'nombra el archivo que no pudo leer');
  assert.equal(roto.status, 0, 'no frena: un archivo ilegible no es una incoherencia');

  // (b) JSON válido pero que NO es una lista ni `{findings: […]}`: mismo trato que el corrupto —
  // el cruce no corre, y eso se dice. Es el tercer camino de «no pude leer».
  fs.writeFileSync(fj, '{"status":"ok"}');
  require('node:child_process').execFileSync('git', ['-C', f.repo, 'add', '-A'], { stdio: 'ignore' });
  const noEsLista = hook713(f);
  assert.match(noEsLista.stderr || '', /findings\.json/, 'un JSON que no es lista también deja rastro');
  assert.equal(noEsLista.status, 0, 'y tampoco frena');

  // (b2) 🔴 PARIDAD con el portón: la forma `{findings: [...]}` SÍ vale, y el cruce corre igual que
  // allá. Si la máquina no leyera `data.findings` como el portón, para esa forma el servidor avisaría
  // `roster-incoherente` y la máquina se saltaría el cruce entero. Dos veredictos sobre el mismo commit es un rojo.
  fs.writeFileSync(fj, JSON.stringify({ findings: [{ rule_id: 'X-1', advisor: 'tycon-fantasma-envuelto', tramo: 'revision' }] }));
  require('node:child_process').execFileSync('git', ['-C', f.repo, 'add', '-A'], { stdio: 'ignore' });
  const envuelto = hook713(f, { TYCON_ROSTER_NAMES: 'aviso' });
  assert.match(envuelto.stderr || '', /roster-incoherente/, 'con `{findings: […]}` el cruce CORRE, igual que en el portón');
  assert.match(envuelto.stderr || '', /tycon-fantasma-envuelto/, 'y nombra al firmante');
  // 🔴 Este hallazgo trae `tramo`, o sea que `write-findings` lo validó contra el registro al
  // escribirlo: la incoherencia es REAL y frena sin llave. Es la regla volviendo a frenar sola
  // para lo que nació validado, sin día de corte.
  assert.equal(envuelto.status, 2, 'un hallazgo validado al escribirse frena, sin necesidad de la llave');

  // …y el MISMO firmante ausente, pero del formato viejo (sin `tramo`): nadie lo validó, así que
  // sigue avisando. Es lo que evita repetir el frenón de aquel pull request con las 12 corridas viejas que
  // todavía hay en disco.
  fs.writeFileSync(fj, JSON.stringify([{ rule_id: 'X-1', advisor: 'tycon-fantasma-viejo' }]));
  require('node:child_process').execFileSync('git', ['-C', f.repo, 'add', '-A'], { stdio: 'ignore' });
  const viejo = hook713(f);
  assert.match(viejo.stderr || '', /tycon-fantasma-viejo/, 'el del formato viejo igual se ve');
  assert.equal(viejo.status, 0, 'pero avisa y deja commitear');

  // (c) ausente → sigue mudo (es el caso normal: los hallazgos se escriben después del roster)
  fs.rmSync(fj);
  require('node:child_process').execFileSync('git', ['-C', f.repo, 'add', '-A'], { stdio: 'ignore' });
  const sin = hook713(f);
  assert.ok(!/findings\.json/.test(sin.stderr || ''), 'el archivo ausente no genera ruido');
  assert.equal(sin.status, 0);
  fs.rmSync(f.home, { recursive: true, force: true });
});

// ── La constancia del cierre carga la lib del arnés por su nombre actual ────────────────────────
// El reemplazo de la lib vieja, bajo Azure (TF_BUILD), escribe un aviso por stderr. Si `closing-record.js` cargara
// la lib por el nombre viejo, el hook cambiaría su salida según estuviera o no la lib, y el caso de
// guard-record.test.sh del arnés («sin la lib el hook decide igual, misma salida») saldría rojo SÓLO en Azure.
// Con la lib nueva y el reemplazo presentes, el caso (a) no tiene que dar el aviso por stderr.
// Un arnés de mentira (TYCON_GUIDES_DIR) con libs de mentira: el reemplazo imita al de verdad (avisa bajo TF_BUILD).
// El nombre viejo sale de la tabla de closing-record, nunca escrito acá.
test('Constancia_Cierre_LibNueva_SinRuidoBajoAzure_YLaViejaSoloSiFalta', () => {
  const { NOMBRES_DE_LA_LIB } = require(path.join(SCRIPTS, 'lib', 'closing-record.js'));
  const { spawnSync } = require('node:child_process');
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'closing-record-lib-'));
  const libFalsa = (destino) => `const fs = require('fs'); module.exports = { anotar: (d) => { `
    + `fs.appendFileSync(${JSON.stringify(destino)}, JSON.stringify(d) + '\\n'); return { escrito: true }; } };\n`;
  const reemplazoFalso = (destino) => `if (/^true$/i.test(process.env.TF_BUILD || '')) process.stderr.write('##vso[task.logissue type=warning]nombre viejo\\n');\n`
    + libFalsa(destino);
  function correr(caso, { nueva, vieja }) {
    const arnes = path.join(raiz, caso, 'arnes');
    const home = path.join(raiz, caso, 'home');
    const anotado = path.join(raiz, caso, 'anotado.jsonl');
    const resultado = path.join(raiz, caso, 'resultado.json');
    fs.mkdirSync(path.join(arnes, 'scripts', 'lib'), { recursive: true });
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(path.join(arnes, 'scripts', 'install-tycon-hooks.sh'), '#!/bin/bash\n');   // así se reconoce un clon
    if (nueva) fs.writeFileSync(path.join(arnes, 'scripts', 'lib', NOMBRES_DE_LA_LIB.nuevo), libFalsa(anotado));
    if (vieja) fs.writeFileSync(path.join(arnes, 'scripts', 'lib', NOMBRES_DE_LA_LIB.viejo), reemplazoFalso(anotado));
    const env = {};
    for (const [k, v] of Object.entries(process.env)) if (!k.startsWith('TYCON_') && k !== 'TF_BUILD' && k !== 'TCG') env[k] = v;
    Object.assign(env, { ...fakeHomeEnv(home), TYCON_GUIDES_DIR: arnes, TF_BUILD: 'True' });
    const js = `const cr = require(${JSON.stringify(path.join(SCRIPTS, 'lib', 'closing-record.js'))});`
      + `const r = cr.anotarCierre({ freno: 'on-frontmatter-write', regla: 'evidencia-ok', veredicto: 'paso', huella: 'h' });`
      + `require('fs').writeFileSync(${JSON.stringify(resultado)}, JSON.stringify({ r, lib: cr.rutaDeLaLib() }));`;
    const p = spawnSync(process.execPath, ['-e', js], { encoding: 'utf8', env, timeout: 20000 });
    const lineas = fs.existsSync(anotado) ? fs.readFileSync(anotado, 'utf8').trim().split('\n').filter(Boolean) : [];
    return { p, lineas, salida: JSON.parse(fs.readFileSync(resultado, 'utf8')) };
  }
  try {
    // (a) la lib nueva y el reemplazo del nombre viejo, como en un arnés al día: carga la nueva, sin ruido, y anota
    const a = correr('a', { nueva: true, vieja: true });
    assert.equal(a.p.status, 0, a.p.stderr);
    assert.equal(a.p.stdout, '', 'nada a stdout');
    assert.equal(a.p.stderr, '', 'nada a stderr: el aviso del reemplazo no se dispara');
    assert.equal(path.basename(a.salida.lib), NOMBRES_DE_LA_LIB.nuevo, 'carga la lib por su nombre nuevo');
    assert.deepEqual(a.salida.r, { escrito: true });
    assert.equal(a.lineas.length, 1, 'y anota la decisión');
    // (b) sólo el nombre viejo, como en un arnés atrasado: también anota
    const b = correr('b', { nueva: false, vieja: true });
    assert.equal(b.p.status, 0, b.p.stderr);
    assert.equal(path.basename(b.salida.lib), NOMBRES_DE_LA_LIB.viejo, 'sin la nueva, el nombre viejo');
    assert.deepEqual(b.salida.r, { escrito: true });
    assert.equal(b.lineas.length, 1, 'el arnés atrasado también anota');
    // (c) ninguna: no anota, no dice nada, y apunta al nombre nuevo
    const c = correr('c', { nueva: false, vieja: false });
    assert.equal(c.p.stderr, '', 'sin lib, sin ruido');
    assert.deepEqual(c.salida.r, { escrito: false, motivo: 'sin-lib' });
    assert.equal(path.basename(c.salida.lib), NOMBRES_DE_LA_LIB.nuevo);
    assert.equal(c.lineas.length, 0);
  } finally {
    fs.rmSync(raiz, { recursive: true, force: true });
  }
});

// ── el paso 7c se indica ANTES del freno del paso 8 ──────────────────────────────────────────────
// `next` no puede dar el 7c por salteado cuando la story está exenta o no declara pruebas de runtime, y mandar al
// paso 8: el cierre del paso 8 exige la constancia del 7c SIEMPRE (`dodRuntimeChecked`): también para la
// exenta, que la deja con `mark-dod-runtime-checked` y «exenta: …». Si no, el dev choca contra el freno
// después de haber obedecido a `next`. El freno anda; el orden lo tiene que decir quien da el orden.
function enElSiete(home, sid, cuerpo, extra) {
  const { file, repo } = markerDe27(home, sid, {
    stepsCompleted: [0, 1, 2, 3, 4, 5, 6, 7], stepsPending: [8], deepReviewDone: true, ...extra,
  });
  if (cuerpo) fs.writeFileSync(path.join(repo, 'story.md'), cuerpo);
  const r = correr27(home, sid, 'pipeline.js', ['next']);
  assert.equal(r.status, 0, r.stderr);
  return { d: JSON.parse(r.stdout), file, repo };
}
const EXENTA = '---\nstory: "9.9"\nstatus: in-progress\ndod_runtime_exempt: true\ndod_runtime_exempt_reason: "sin interfaz"\n---\n# x\n';

test('next: una story exenta sin su constancia manda al 7c, con el comando de la exención', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'h7c-a-'));
  // 🔴 next_step no puede ser '8' con una precondición sin cumplir que nadie lee.
  const { d, repo } = enElSiete(home, 'siete-c-exenta', EXENTA);
  assert.equal(d.next_step, 'live-check');
  assert.match(d.note, /mark-dod-runtime-checked/);
  assert.match(d.note, /exenta: /);
  assert.ok(d.steps.find((s) => s.step === 'live-check').skip_mechanical, 'el motivo del salteo sigue a la vista');
  fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(repo, { recursive: true, force: true });
});

test('next: una story sin pruebas de runtime declaradas manda al 7c (el cierre del paso 8 no acepta ese salteo)', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'h7c-b-'));
  const { d, repo } = enElSiete(home, 'siete-c-sin-runtime', null);
  assert.equal(d.next_step, 'live-check');
  assert.ok(!/exenta: /.test(d.note), 'sin exención declarada no se ofrece el atajo de la exenta');
  assert.match(d.note, /step-10-live-check\.md/);
  // T-1194: no se rotula como salteado; se dice lo que falta del paso, la matriz por criterio que el cierre exige
  const siete = d.steps.find((s) => s.step === 'live-check');
  assert.strictEqual(siete.skip_mechanical, undefined, 'sin exención no hay salteo que creerle');
  assert.match(siete.still_required, /no se saltea: falta la matriz por criterio en verde \(marker\.js run-check acmatrix/);
  assert.match(d.note, /Ojo: la historia no declara pruebas en vivo.*run-check acmatrix/);
  fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(repo, { recursive: true, force: true });
});

test('next: con la constancia del 7c sigue el paso 8, exenta o no (el espejo)', () => {
  for (const [sid, cuerpo] of [['siete-c-hecho-exenta', EXENTA], ['siete-c-hecho', null]]) {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'h7c-c-'));
    const { d, repo } = enElSiete(home, sid, cuerpo, { dodRuntimeChecked: true });
    assert.equal(d.next_step, 'prepare-commit', sid);
    assert.equal(d.preconditions.find((p) => p.id === 'dodRuntimeChecked').satisfied, true);
    fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(repo, { recursive: true, force: true });
  }
});

// ── el 0b (Clockify) con la integración apagada ──────────────────────────────────────────────────
// En una máquina sin Clockify (la copia pública, sin perfil del equipo) el paso dice «saltear», y `next` no puede
// repetirlo hasta que alguien marque `clockiStarted` a mano: la bandera diría «timer abierto» sin timer.
// Con la integración clockify apagada, el 0b es un salteo mecánico como el 0c sin pedido de trabajo.
const HARNESS_HERE_0B = path.resolve(SCRIPTS, '..', '..', '..');
function nextWithoutClockify(sid, extra) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'h0b-'));
  const { repo } = markerDe27(home, sid, { clockiStarted: false });
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^TYCON_(CLOCKIFY|PROFILE|GUIDES_DIR)|^TCG$/.test(k)) env[k] = v;
  Object.assign(env, { HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: sid, TYCON_LANE_LLM: '0', TYCON_PROFILE: '0', TYCON_GUIDES_DIR: HARNESS_HERE_0B, ...extra });
  const r = require('node:child_process').spawnSync(process.execPath, [path.join(SCRIPTS, 'pipeline.js'), 'next'], { encoding: 'utf8', env });
  fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(repo, { recursive: true, force: true });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

test('next: sin herramienta de horas el 0b es un salteo mecánico (no espera la bandera)', (t) => {
  if (!fs.existsSync(path.join(HARNESS_HERE_0B, 'scripts', 'lib', 'work-signal.js'))) { t.skip('sin el evento de trabajo en este árbol: no hay herramienta que medir'); return; }
  const d = nextWithoutClockify('cero-b-apagada');
  assert.equal(d.next_step, 'validate-story', 'sin herramienta de horas el aviso de trabajo no frena la secuencia');
  assert.ok(!(d.start_parts || []).some((p) => p.part === 'time-tracking'), 'y la parte no aparece en start_parts');
  const c = nextWithoutClockify('cero-b-prendida', { TYCON_CLOCKIFY: '1' });
  assert.ok((c.start_parts || []).some((p) => p.part === 'time-tracking'), 'control: con la llave vieja prendida (Clockify) la parte sigue esperando su bandera');
  assert.match(c.note, /^ANTES, lo que falta del Arranque/);
});

test('next: el salteo del 0c sin pedido de trabajo sigue siendo un salteo (no pide constancia)', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'h7c-d-'));
  const sid = 'cero-c-salteo';
  const { repo } = markerDe27(home, sid, { adoMarkedActive: false });
  const r = correr27(home, sid, 'pipeline.js', ['next']);
  assert.equal(r.status, 0, r.stderr);
  const d = JSON.parse(r.stdout);
  assert.equal(d.next_step, 'validate-story', 'el pedido en ADO sin `ado_work_item:` no frena la secuencia');
  assert.ok(!(d.start_parts || []).some((p) => p.part === 'ado'), 'y la parte no aparece en start_parts');
  fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(repo, { recursive: true, force: true });
});

// ── el tamaño de la corrida: liviana (sólo documentación) o completa ─────────────────────────────────
function story732(files, extra = '') {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 's732-'));
  const story = path.join(repo, 'story.md');
  const lista = (k, xs) => (xs.length ? `${k}:\n${xs.map((f) => `  - ${f}`).join('\n')}\n` : '');
  fs.writeFileSync(story, `---\nstory: "9.32"\nstatus: ready-for-dev\n${lista('files_to_modify', files)}${extra}---\n# x\n\n## Acceptance Criteria\n\n1. a\n`);
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true });
    fs.writeFileSync(path.join(repo, f), 'x\n');
  }
  return { repo, story };
}

test('7.32-Portón_LivianaSinPase: el portón del pase da run:false con «corrida liviana»', () => {
  const { repo, story } = story732(['guides/a.md', 'guides/b.md', 'guides/c.md', 'guides/d.md', 'guides/e.md', 'guides/f.md', 'guides/g.md']);
  const g = computeDeepReviewGate({ story, repo, files: ['guides/a.md'], filesDeclarado: true });
  assert.equal(g.run, false);
  assert.match(g.reason, /corrida liviana/);
  // el kill-switch y el forzado siguen mandando
  assert.equal(computeDeepReviewGate({ story, repo, files: ['guides/a.md'], filesDeclarado: true, deepReview: true }).run, true);
});

test('7.32-Revisores_Baratos: en una liviana todos los revisores van en el modelo barato y los de completitud quedan', () => {
  const { repo, story } = story732(['guides/a.md']);
  const { aplicarTamanoALosRevisores } = require(path.join(SCRIPTS, 'pipeline.js'));
  const set = { all: ['tycon-ac-coverage-checker', 'tycon-deferral-tracker', 'tycon-plugin-security-basics'] };
  aplicarTamanoALosRevisores(set, { story, repo });
  assert.equal(set.run_size, 'liviana');
  assert.deepEqual(Object.values(set.model_hints), ['haiku', 'haiku', 'haiku']);
  assert.ok(set.all.includes('tycon-ac-coverage-checker') && set.all.includes('tycon-deferral-tracker'), 'completitud en el set');
  // con modelos por revisor de la organización, el mismo modelo barato
  const conOrg = { all: ['tycon-ac-coverage-checker'], reviewer_models: { 'tycon-ac-coverage-checker': { model: 'opus', origin: 'organization' } } };
  aplicarTamanoALosRevisores(conOrg, { story, repo });
  assert.equal(conOrg.reviewer_models['tycon-ac-coverage-checker'].model, 'haiku');
  // por línea de comandos: el set sale con los modelos baratos y la completitud adentro
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'h732-adv-'));
  const r = require('node:child_process').spawnSync(process.execPath, [path.join(SCRIPTS, 'pipeline.js'), 'advisors', '--repo', repo, '--story', story, '--files', 'guides/a.md'],
    { encoding: 'utf8', env: { ...process.env, ...fakeHomeEnv(home), CLAUDE_CODE_SESSION_ID: 'adv-732' } });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.run_size, 'liviana');
  for (const a of out.all) assert.equal(out.model_hints[a] || (out.reviewer_models && out.reviewer_models[a].model), 'haiku', `${a} en el barato`);
  assert.ok(out.all.includes('tycon-ac-coverage-checker'), 'la completitud corre igual');
});

test('7.32-Arranque_AnunciaYGuarda: start --brief dice tamaño, motivo y tiempo, y quedan en el marcador', () => {
  const { repo, story } = story732(['guides/a.md']);
  for (const c of [['init', '-q'], ['config', 'user.email', 'lab@example.invalid'], ['config', 'user.name', 't'], ['add', '.'], ['commit', '-qm', 'base'], ['checkout', '-qb', 'feat/x']]) {
    execFileSync('git', ['-C', repo, ...c], { stdio: 'ignore' });
  }
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'h732-start-'));
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.symlinkSync(path.resolve(SCRIPTS, '..', '..', '..'), path.join(home, '.claude', 'agent-skills'));
  const r = require('node:child_process').spawnSync(process.execPath, [path.join(SCRIPTS, 'pipeline.js'), 'start', '--repo', repo, '--story', story, '--brief'],
    { encoding: 'utf8', env: { ...process.env, ...fakeHomeEnv(home), CLAUDE_CODE_SESSION_ID: 'start-732', TYCON_LANE_LLM: '0' } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const b = JSON.parse(r.stdout);
  assert.equal(b.tamano, 'liviana');
  assert.match(b.tamano_por, /sólo documentación/);
  assert.equal(b.estimado_min, 45);
  assert.match(b.estimado_de, /estimado sin historia/);
  assert.ok(b.acciones.some((a) => /^TAMAÑO: corrida liviana .* estimado 45 min/.test(a)), 'el anuncio en una línea');
  const m = JSON.parse(fs.readFileSync(path.join(home, '.claude', '.tycon-pipeline', 'active', 'start-732.json'), 'utf8'));
  assert.equal(m.size, 'liviana');
  assert.match(m.size_reason, /sólo documentación/);
  assert.equal(m.estimate_min, 45);
});

test('7.32-Forzado_ConMotivo: set-size sin motivo rechaza; a liviana con código, sin la firma del dueño, no cambia nada', () => {
  // Forzar «liviana» con código es un pedido de saltear el pase: con motivo y sin la constancia
  // firmada sale 1, no escribe y nombra la firma. El forzado con la constancia lo cubre adversarial-skip-signed.test.js
  // (la constancia se lee de la casa de la cuenta, que una prueba no firma).
  const { story } = story732(['scripts/x.js']);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'h732-size-'));
  writeFakeMarker(home, 'size-732', { storyPath: story, repoPath: path.dirname(story), size: 'completa' });
  const run = (...a) => require('node:child_process').spawnSync(process.execPath, [MARKER, 'set-size', ...a], markerEnv('size-732', home));
  const sinMotivo = run('liviana');
  assert.equal(sinMotivo.status, 2);
  assert.match(sinMotivo.stderr, /falta el motivo/);
  const file = path.join(home, '.claude', '.tycon-pipeline', 'active', 'size-732.json');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).size, 'completa', 'sin motivo no escribe');
  const pedido = run('liviana', '--reason', 'sólo cambia un comentario');
  assert.equal(pedido.status, 1, pedido.stderr);
  assert.match(pedido.stderr, /sign-adversarial-skip/);
  const m = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(m.size, 'completa', 'sin la firma no escribe');
  assert.equal(m.sizeForced, undefined);
  const bp = path.join(home, '.claude', '.tycon-pipeline', 'bypass.log');
  assert.ok(!fs.existsSync(bp) || !/SIZE_FORCED_LIGHT_WITH_CODE/.test(fs.readFileSync(bp, 'utf8')), 'sin la firma, bypass.log no anota el forzado');
  // y el portón, sin el forzado, sigue el criterio de siempre: acá no puede medir el archivo (no hay repo git) y lo dice,
  // en lugar de saltear por la «liviana» pedida
  const g = require('node:child_process').spawnSync(process.execPath, [path.join(SCRIPTS, 'pipeline.js'), 'deep-review-gate', '--repo', path.dirname(story), '--story', story, '--files', 'scripts/x.js'],
    { encoding: 'utf8', env: { ...process.env, ...fakeHomeEnv(home), CLAUDE_CODE_SESSION_ID: 'size-732' } });
  assert.equal(g.status, 2, g.stderr);
  assert.match(g.stderr, /no pude medir/);
});

test('7.32-CodigoComoHoy: una story de código sale con el mismo riesgo, modelo y pase que antes', () => {
  const chica = story732(['scripts/a.js', 'scripts/b.js']);
  const grande = story732(['scripts/a.js', 'scripts/b.js', 'scripts/c.js', 'scripts/d.js', 'scripts/e.js', 'scripts/f.js', 'scripts/g.js']);
  const rcC = computeRiskClass({ story: chica.story, repo: chica.repo, files: [] });
  assert.equal(rcC.risk, 'LOW');
  const rcG = computeRiskClass({ story: grande.story, repo: grande.repo, files: [] });
  assert.equal(rcG.risk, 'NORMAL');
  assert.equal(rcG.criteria.find((c) => c.name === 'superficie-chica').detail, '7 archivos en scope (límite 6; 0 archivos = scope no declarado → NORMAL)');
  assert.equal(computeModelHint({ story: grande.story, repo: grande.repo, files: [] }).recommended_session_model, 'opus');
  const g = computeDeepReviewGate({ story: grande.story, repo: grande.repo, files: ['scripts/a.js', 'scripts/b.js', 'scripts/c.js', 'scripts/d.js', 'scripts/e.js', 'scripts/f.js', 'scripts/g.js'], filesDeclarado: true });
  assert.equal(g.run, true);
  assert.match(g.reason, /risk-class NORMAL/);
  // y una de texto con más de 12 archivos y muchos ACs no pide el modelo mayor
  const texto = story732(Array.from({ length: 14 }, (_, i) => `guides/g${i}.md`));
  const mh = computeModelHint({ story: texto.story, repo: texto.repo, files: [] });
  assert.equal(mh.signals.find((s) => s.name === 'superficie-grande').hit, false);
  assert.equal(computeRiskClass({ story: texto.story, repo: texto.repo, files: [] }).risk, 'LOW');
});

test('7.32-Paso4_TandasJuntas: next en el paso 4 de una liviana dice que las tandas van juntas', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'h732-next-'));
  const sid = 'next-732';
  markerDe27(home, sid, { size: 'liviana', stepsCompleted: [0, 1, 2, 3], stepsPending: [4, 5, 6, 7, 8] });
  const r = correr27(home, sid, 'pipeline.js', ['next']);
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.next_step, 'implement');
  assert.match(out.note, /las tandas van juntas en esta corrida/);
  // en una completa, nada
  const home2 = fs.mkdtempSync(path.join(os.tmpdir(), 'h732-next2-'));
  markerDe27(home2, sid, { size: 'completa', stepsCompleted: [0, 1, 2, 3], stepsPending: [4, 5, 6, 7, 8] });
  assert.doesNotMatch(JSON.parse(correr27(home2, sid, 'pipeline.js', ['next']).stdout).note, /tandas van juntas/);
});

test('7.32-Cierre_SinLa170: el cierre de una liviana no pide la validación pesada salvo que el dev la nombre', () => {
  const { notaDelTamano } = require(path.join(SCRIPTS, 'pipeline.js'));
  const paso8 = { step: 'prepare-commit' };
  assert.match(notaDelTamano({ size: 'liviana' }, paso8), /no pidas la validación pesada/);
  assert.match(notaDelTamano({ size: 'liviana', heavyValidationRequested: true }, paso8), /pedila antes del merge/);
  assert.equal(notaDelTamano({ size: 'completa' }, paso8), null);
  // la bandera la escribe set-flag
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'h732-flag-'));
  writeFakeMarker(home, 'flag-732', { size: 'liviana' });
  const r = require('node:child_process').spawnSync(process.execPath, [MARKER, 'set-flag', 'heavyValidationRequested', 'true'], markerEnv('flag-732', home));
  assert.equal(r.status, 0, r.stderr);
});

test('7.32-DiffReal_Manda: una story que declara un .md y un diff que toca código no sale liviana', () => {
  const { repo, story } = story732(['guides/a.md']);
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src', 'a.js'), 'x\n');
  const g = computeDeepReviewGate({ story, repo, files: [path.join(repo, 'guides/a.md'), path.join(repo, 'src/a.js')], filesDeclarado: true });
  assert.notEqual(g.risk, 'liviana');
  assert.doesNotMatch(String(g.reason), /corrida liviana/);
  const rc = computeRiskClass({ story, repo, files: Array.from({ length: 10 }, (_, i) => `src/f${i}.js`) });
  assert.equal(rc.run_size, 'completa');
  assert.equal(rc.criteria.find((c) => c.name === 'superficie-chica').pass, false);
});

// ── Python, Svelte y Vue son código ─────────────────────────────────────────────────────────────────────────────
// Un diff de sólo Python o sólo Svelte lleva los revisores de seguridad, de fallos silenciosos y de cobertura de
// pruebas, como uno de JS/TS; y el control de criterios encuentra las pruebas de pytest y de Go.
const { computeAdvisorSet: computeAdvisorSet848, detectStack: detectStack848 } = require(path.join(SCRIPTS, 'pipeline.js'));
const packs848 = require(path.join(SCRIPTS, 'lib', 'packs.js'));
function repo848(archivos) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'stack-848-'));
  for (const [rel, contenido] of Object.entries(archivos)) {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), contenido);
  }
  return repo;
}

test('@story-8.48 @ac-3 T6 DetectStack_OnlyPy_NotOnlyDocs', () => {
  const repo = repo848({ 'app/util.py': 'def f():\n    try:\n        return 1\n    except ValueError:\n        raise\n' });
  const det = detectStack848(repo, ['app/util.py']);
  assert.equal(det.onlyDocs, false);
  assert.equal(det.codeModified, true);
  assert.equal(det.pyModified, true);
  const set = computeAdvisorSet848({ repo, story: null, files: ['app/util.py'] });
  for (const r of ['tycon-plugin-security-basics', 'tycon-plugin-tests-coverage', 'tycon-silent-failure-hunter']) {
    assert.ok(set.all.includes(r), `${r} entra con un diff de sólo .py (set: ${set.all.join(', ')})`);
  }
});

test('@story-8.48 @ac-3 @ac-4 T7 DetectStack_OnlySvelteOrVue_CodeReviewers', () => {
  for (const [f, bandera] of [['src/App.svelte', 'svelteModified'], ['src/App.vue', 'vueModified']]) {
    const repo = repo848({ [f]: '<script>\n  async function cargar() { try { await fetch("/x") } catch (e) { throw e } }\n</script>\n' });
    const det = detectStack848(repo, [f]);
    assert.equal(det.onlyDocs, false, f);
    assert.equal(det[bandera], true, f);
    assert.equal(det.tsxModified, false, `${f} no se hace pasar por JS/TS: los paquetes de React no lo reciben`);
    const set = computeAdvisorSet848({ repo, story: null, files: [f] });
    assert.ok(set.all.includes('tycon-plugin-security-basics'), `${f}: ${set.all.join(', ')}`);
    assert.ok(set.all.includes('tycon-plugin-tests-coverage'), f);
    // un paquete que pide esa bandera la ve
    assert.equal(packs848.evaluarCondicion({ detection: bandera }, { det, files: [f] }), true);
  }
  for (const b of ['pyModified', 'svelteModified', 'vueModified']) {
    assert.ok(packs848.BANDERAS.includes(b), `${b} es una bandera válida en un manifiesto`);
    assert.equal(packs848.validarCondicion({ detection: b }, packs848.BANDERAS), null, b);
  }
  // un .py en cualquier carpeta, no sólo routers/ o main.py
  assert.equal(packs848.evaluarCondicion({ detection: 'pyModified' }, { det: detectStack848(repo848({ 'app/util.py': 'x = 1\n' }), ['app/util.py']), files: ['app/util.py'] }), true);
});

test('@story-8.48 @ac-5 T21 StoryChecks_PytestAndGoTests_Found', () => {
  const repo = repo848({
    'story.md': `---
story: "9.48"
status: in-progress
---
# Story 9.48

## Acceptance Criteria

1. **Given** algo, **Then** otra cosa.
2. **Given** algo más, **Then** otra.
3. **Given** Go, **Then** también.

### Tests (3 verificaciones)

| # | Test | AC | Nivel | Escenario | Resultado esperado |
|---|------|----|-------|-----------|--------------------|
| T1 | \`test_rechaza_texto_true\` | 1 | unit | x | y |
| T2 | \`AceptaBooleanoDeVerdad\` | 2 | unit | x | y |
| T3 | \`TestHandlerDevuelve422\` | 3 | unit | x | y |
`,
    'backend/tests/api/test_flags.py': '# T1\ndef test_rechaza_texto_true():\n    assert True\n',
    // una línea por elemento: pegadas con «\n» delante, las marcas parecen una dirección de correo al freno de publicar
    'backend/tests/api/helpers_flags.py': ['@pytest.mark.story("9.48")', '@pytest.mark.ac(2)', 'def test_acepta():', '    pass', ''].join('\n'),
    'svc/handler_test.go': 'func TestHandlerDevuelve422(t *testing.T) {}\n',
  });
  const r = checks.runStoryChecks({ repo, storyPath: path.join(repo, 'story.md') });
  const c1 = r.findings.filter((x) => x.rule === 'ACCOV-C1');
  assert.deepEqual(c1, [], `sin críticos falsos de ACCOV-C1: ${JSON.stringify(c1)}`);
});

// ── `set-models` acepta un nivel y guarda el modelo de Claude ───────────────────────────────────────────
test('T12 SetModels_AceptaNivel @story-2.70 @ac-5', () => {
  for (const [pedido, guardado] of [['strong', 'opus'], ['opus', 'opus'], ['economy', 'haiku']]) {
    const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'mk-set-models-270-'));
    const sid = 'set-models-270';
    writeFakeMarker(fakeHome, sid, {});
    execFileSync(process.execPath, [MARKER, 'set-models', `adversarial=${pedido}`], markerEnv(sid, fakeHome));
    const m = JSON.parse(fs.readFileSync(path.join(fakeHome, '.claude', '.tycon-pipeline', 'active', `${sid}.json`), 'utf8'));
    assert.deepStrictEqual(m.modelRequests.values, { adversarial: guardado }, pedido);
    fs.rmSync(fakeHome, { recursive: true, force: true });
  }
  // un valor que no es nivel ni nombre sigue rechazado, y el mensaje lista los niveles
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'mk-set-models-270-'));
  writeFakeMarker(fakeHome, 'set-models-270b', {});
  const r = require('child_process').spawnSync(process.execPath, [MARKER, 'set-models', 'adversarial=medio'], markerEnv('set-models-270b', fakeHome));
  assert.strictEqual(r.status, 2);
  assert.match(r.stderr, /economy, balanced, strong, max/);
  fs.rmSync(fakeHome, { recursive: true, force: true });
});

// ── 7.40 B2: el paso 0b y el 9 llaman al evento neutro de trabajo ──────────────────────────────────
// El núcleo no sabe con qué herramienta se registran las horas: `pipeline.js work-signal` le pasa el evento a la
// integración elegida (scripts/lib/work-signal.js del arnés) y `next` saltea el 0b cuando no hay ninguna. Cada caso arma
// su HOME, su casa del arnés y una integración de mentira; el arnés es este mismo árbol (TYCON_GUIDES_DIR).
const ARNES_740 = path.resolve(SCRIPTS, '..', '..', '..');

function integracionDeMentira740() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'b2-int-'));
  fs.mkdirSync(path.join(dir, 'fake', 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'fake', 'integration.json'), JSON.stringify({ name: 'fake', label: 'De mentira', kind: 'timeTracking', onWork: 'scripts/on-work.js', hooks: [], dispatch: [], settings: [] }));
  fs.writeFileSync(path.join(dir, 'fake', 'scripts', 'on-work.js'), [
    "let raw = ''; process.stdin.on('data', (c) => { raw += c; }); process.stdin.on('end', () => {",
    "  const ev = JSON.parse(raw);",
    "  const seconds = process.env.B2_SECONDS === '' ? undefined : Number(process.env.B2_SECONDS || 1080);",
    "  process.stdout.write(JSON.stringify(ev.event === 'stop' ? (seconds === undefined ? {} : { seconds }) : { action: `abrí ${ev.storyId} — ${ev.title} en ${ev.sessionId}` }) + '\\n');",
    "});",
  ].join('\n'));
  return dir;
}

const correr740 = (home, sid, script, args, extra = {}) => {
  const env = { ...process.env, ...fakeHomeEnv(home), USERPROFILE: home, CLAUDE_CODE_SESSION_ID: sid, TYCON_LANE_LLM: '0',
    TYCON_GUIDES_DIR: ARNES_740, TYCON_HOME: path.join(home, '.tycon'), TYCON_PROFILE: '0', ...extra };
  delete env.TYCON_CLOCKIFY;
  if (!('TYCON_TIME_TRACKING' in extra)) delete env.TYCON_TIME_TRACKING;
  return require('node:child_process').spawnSync(process.execPath, [path.join(SCRIPTS, script), ...args], { encoding: 'utf8', env });
};

test('Step0b_NoIntegration_SkippedWithReason @story-7.40 @ac-3', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'b2-0b-'));
  const sid = 'b2-paso-0b';
  const ints = integracionDeMentira740();
  const { file, repo } = markerDe27(home, sid, { clockiStarted: undefined, adoMarkedActive: true });
  const paso0b = (extra) => {
    const r = correr740(home, sid, 'pipeline.js', ['next'], { TYCON_INTEGRATIONS_DIR: ints, ...extra });
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    return { next: out.next_step, parte: (out.start_parts || []).find((p) => p.part === 'time-tracking'), out };
  };
  try {
    // sin herramienta elegida (sin clave, o `none`): la parte no aparece en start_parts, y no se pide ninguna bandera
    for (const extra of [{}, { TYCON_TIME_TRACKING: 'none' }]) {
      const { next, parte, out } = paso0b(extra);
      assert.equal(parte, undefined, 'sin herramienta de horas el aviso de trabajo no aparece en start_parts');
      assert.doesNotMatch(out.note, /aviso de trabajo/, 'ni la nota lo pide');
      assert.equal(next, 'validate-story', 'y no frena la secuencia');
    }
    // una desconocida es ninguna, y tampoco aparece
    assert.equal(paso0b({ TYCON_TIME_TRACKING: 'harvest' }).parte, undefined);
    // con una elegida, la parte va en start_parts, antes del paso que sigue
    const elegida = correr740(home, sid, 'pipeline.js', ['next'], { TYCON_INTEGRATIONS_DIR: ints, TYCON_TIME_TRACKING: 'fake' });
    const out = JSON.parse(elegida.stdout);
    assert.equal(out.next_step, 'validate-story');
    assert.equal(out.start_parts.find((p) => p.part === 'time-tracking').name, 'el aviso de trabajo');
    assert.match(out.note, /^ANTES, lo que falta del Arranque: el aviso de trabajo/);
    // la bandera nueva lo da por hecho (la pone el arnés; acá se escribe en el marcador, como lo deja el comando)
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), workSignalStarted: true }));
    assert.equal(paso0b({ TYCON_TIME_TRACKING: 'fake' }).parte, undefined, 'con la bandera la parte ya no se pide');
    // y la vieja de una corrida en vuelo también: no se reabre el reloj
    const m = JSON.parse(fs.readFileSync(file, 'utf8'));
    delete m.workSignalStarted; m.clockiStarted = true;
    fs.writeFileSync(file, JSON.stringify(m));
    assert.equal(paso0b({ TYCON_TIME_TRACKING: 'fake' }).parte, undefined, 'clockiStarted de antes sigue valiendo');
    // set-flag con el nombre viejo tampoco la escribe: la pone el arnés
    delete m.clockiStarted; fs.writeFileSync(file, JSON.stringify(m));
    const vieja = correr740(home, sid, 'marker.js', ['set-flag', 'clockiStarted', 'true']);
    assert.equal(vieja.status, 2, vieja.stderr);
    assert.match(vieja.stderr, /work-signal start/);
    assert.notEqual(JSON.parse(fs.readFileSync(file, 'utf8')).workSignalStarted, true);
  } finally {
    for (const d of [home, repo, ints]) fs.rmSync(d, { recursive: true, force: true });
  }
});

test('Step9_SumsSecondsFromStop @story-7.40 @ac-2', () => {
  const { completedWorkHours } = require(path.join(SCRIPTS, 'pipeline.js'));
  assert.equal(completedWorkHours(0, { seconds: 1080 }), 0.3, '1080 s son 0,3 h');
  assert.equal(completedWorkHours(2, { seconds: 1080 }), 2.3, 'se suma a lo que ya tenía');
  assert.equal(completedWorkHours(2, {}), null, 'sin segundos no suma: no se inventa');
  assert.equal(completedWorkHours(2, { seconds: -5 }), null);
  assert.equal(completedWorkHours(2, null), null);

  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'b2-9-'));
  const sid = 'b2-paso-9';
  const ints = integracionDeMentira740();
  const { repo } = markerDe27(home, sid, {});
  fs.writeFileSync(path.join(repo, 'story.md'), '---\nstory: "9.9"\ntitle: "Una historia de laboratorio"\nstatus: in-progress\n---\n# x\n');
  const senal = (evento, extra) => {
    const r = correr740(home, sid, 'pipeline.js', ['work-signal', evento], { TYCON_INTEGRATIONS_DIR: ints, TYCON_TIME_TRACKING: 'fake', ...extra });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  try {
    // stop con 1080 s: los segundos y las horas para CompletedWork
    const conSegundos = senal('stop', { B2_SECONDS: '1080' });
    assert.equal(conSegundos.seconds, 1080);
    assert.equal(conSegundos.hours, 0.3);
    // stop sin segundos: nada que sumar
    const sinSegundos = senal('stop', { B2_SECONDS: '' });
    assert.equal(sinSegundos.seconds, undefined);
    assert.equal(sinSegundos.hours, undefined);
    // start le pasa a la integración la historia, el título y la sesión del marker, y trae la acción para el agente
    assert.equal(senal('start', {}).action, `abrí 9.9 — Una historia de laboratorio en ${sid}`);
    // sin herramienta elegida: no corre nada
    const ninguna = correr740(home, sid, 'pipeline.js', ['work-signal', 'stop'], { TYCON_INTEGRATIONS_DIR: ints, TYCON_TIME_TRACKING: 'none' });
    assert.equal(ninguna.status, 0, ninguna.stderr);
    const n = JSON.parse(ninguna.stdout);
    assert.equal(n.ran, false);
    assert.equal(n.hours, undefined);
    // un evento que no es del pipeline: uso mal escrito
    assert.equal(correr740(home, sid, 'pipeline.js', ['work-signal', 'sweep'], { TYCON_INTEGRATIONS_DIR: ints }).status, 2);
    // el paso 9 corre después del merge, con el marker ya borrado: la story por argumento
    fs.rmSync(path.join(home, '.claude', '.tycon-pipeline', 'active', `${sid}.json`));
    assert.equal(correr740(home, sid, 'pipeline.js', ['work-signal', 'stop'], { TYCON_INTEGRATIONS_DIR: ints, TYCON_TIME_TRACKING: 'fake' }).status, 1, 'sin marker ni story no sabe de qué historia');
    const r9 = correr740(home, sid, 'pipeline.js', ['work-signal', 'stop', '--story', path.join(repo, 'story.md'), '--repo', repo], { TYCON_INTEGRATIONS_DIR: ints, TYCON_TIME_TRACKING: 'fake', B2_SECONDS: '1080' });
    assert.equal(r9.status, 0, r9.stderr);
    assert.equal(JSON.parse(r9.stdout).hours, 0.3);
    // la sesión sale de la misma cadena que el marker: bajo Codex llega la suya, no ninguna
    const conStory = (story, extra) => {
      const r = correr740(home, sid, 'pipeline.js', ['work-signal', 'start', '--story', story, '--repo', repo], { TYCON_INTEGRATIONS_DIR: ints, TYCON_TIME_TRACKING: 'fake', ...extra });
      assert.equal(r.status, 0, r.stderr);
      return JSON.parse(r.stdout);
    };
    const codex = correr740(home, sid, 'pipeline.js', ['work-signal', 'start', '--story', path.join(repo, 'story.md'), '--repo', repo],
      { TYCON_INTEGRATIONS_DIR: ints, TYCON_TIME_TRACKING: 'fake', CODEX_SESSION_ID: 'cdx-1', CLAUDE_CODE_SESSION_ID: '' });
    assert.equal(codex.status, 0, codex.stderr);
    assert.match(JSON.parse(codex.stdout).action, / en cdx-1$/, 'la sesión de Codex llega a la integración');
    // una story guardada en Windows (CRLF y marca de orden de bytes) se lee igual
    const crlf = path.join(repo, 'story-crlf.md');
    fs.writeFileSync(crlf, '﻿---\r\nstory: "9.9"\r\ntitle: "Con finales de Windows"\r\nstatus: in-progress\r\n---\r\n# x\r\n');
    assert.match(conStory(crlf, {}).action, /^abrí 9\.9 — Con finales de Windows en /);
    // una clave vacía es vacía: no se lleva la de abajo
    const vacia = path.join(repo, 'story-vacia.md');
    fs.writeFileSync(vacia, '---\nstory: "9.9"\ntitle:\nstatus: ready\n---\n# x\n');
    assert.doesNotMatch(conStory(vacia, {}).action, /status/, 'el título vacío no toma el renglón siguiente');
    const sinId = path.join(repo, 'story-sin-id.md');
    fs.writeFileSync(sinId, '---\nstory:\ntitle: algo\n---\n# x\n');
    assert.equal(correr740(home, sid, 'pipeline.js', ['work-signal', 'stop', '--story', sinId], { TYCON_INTEGRATIONS_DIR: ints, TYCON_TIME_TRACKING: 'fake' }).status, 1, 'sin id no inventa uno con la clave de abajo');
    // el evento del arnés presente y que no carga se dice como tal, no como «no está»
    const roto = fs.mkdtempSync(path.join(os.tmpdir(), 'b2-arnes-roto-'));
    fs.mkdirSync(path.join(roto, 'scripts', 'lib'), { recursive: true });
    fs.writeFileSync(path.join(roto, 'scripts', 'install-tycon-hooks.sh'), '');   // lo que lo hace un clon del arnés
    fs.writeFileSync(path.join(roto, 'scripts', 'lib', 'work-signal.js'), "throw new Error('roto a propósito');\n");
    const r = correr740(home, sid, 'pipeline.js', ['work-signal', 'stop', '--story', path.join(repo, 'story.md')], { TYCON_GUIDES_DIR: roto });
    fs.rmSync(roto, { recursive: true, force: true });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /no carga \(roto a propósito\)/);
    assert.doesNotMatch(r.stderr, /no trae el evento/);
  } finally {
    for (const d of [home, repo, ints]) fs.rmSync(d, { recursive: true, force: true });
  }
});

// ── El cierre de una ejecución que trabajó sin anotar pasos ─────────────────────────────────────────────────────
// `marker.js clear` avisa y deja RUN_CLOSED_WITHOUT_STEPS en bypass.log cuando la ejecución tocó archivos y no completó
// ningún paso después del arranque. Nunca frena el cierre.
function cerrarSinPasos(extra) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cierre-sin-pasos-'));
  const sid = 'sid-cierre-sin-pasos';
  // sin story en el disco y con cambios sin el ok de guardar: el cierre es `clear --discard`
  writeFakeMarker(home, sid, { storyId: 'S9', storyPath: undefined, repoPath: path.join(home, 'no-existe'), stepsCompleted: [0], stepsPending: [1, 2, 3], ...extra });
  const r = require('child_process').spawnSync(process.execPath, [MARKER, 'clear', '--discard'],
    { env: { ...process.env, ...fakeHomeEnv(home), CLAUDE_CODE_SESSION_ID: sid, TYCON_NO_RUN_CHANGE: '1' }, encoding: 'utf8' });
  const state = path.join(home, '.claude', '.tycon-pipeline');
  let bypass = '';
  try { bypass = fs.readFileSync(path.join(state, 'bypass.log'), 'utf8'); } catch { /* sin constancia */ }
  const lineas = bypass.split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.kind === 'RUN_CLOSED_WITHOUT_STEPS');
  return { home, sid, r, state, lineas };
}
const TRES = ['/tmp/proy/src/a.js', '/tmp/proy/src/b.js', '/tmp/proy/README.md'];

test('CierreSinPasos_EsquemaNuevo @story-7.23 @ac-8 — con los pasos por nombre, el Arranque solo también avisa; un paso más, no', () => {
  const solo = cerrarSinPasos({ filesTouched: TRES, stepScheme: 2, stepsCompleted: ['start'], stepsPending: ['validate-story', 'plan'] });
  const mas = cerrarSinPasos({ filesTouched: TRES, stepScheme: 2, stepsCompleted: ['start', 'validate-story'], stepsPending: ['plan'] });
  try {
    assert.match(solo.r.stderr, /no anotó/);
    assert.equal(solo.lineas.length, 1);
    assert.doesNotMatch(mas.r.stderr, /no anotó/);
    assert.equal(mas.lineas.length, 0);
  } finally { for (const c of [solo, mas]) fs.rmSync(c.home, { recursive: true, force: true }); }
});

test('CierreSinPasos_Avisa @story-7.33 @ac-1', () => {
  const c = cerrarSinPasos({ filesTouched: TRES });
  try {
    assert.match(c.r.stderr, /tocó 3 archivo/);
    assert.match(c.r.stderr, /no anotó/);
    assert.match(c.r.stderr, /\d+ min/);
  } finally { fs.rmSync(c.home, { recursive: true, force: true }); }
});

test('CierreSinPasos_Constancia @story-7.33 @ac-2', () => {
  const c = cerrarSinPasos({ filesTouched: TRES });
  try {
    assert.equal(c.lineas.length, 1, 'una sola constancia');
    const l = c.lineas[0];
    assert.equal(l.storyId, 'S9');
    assert.equal(l.files, 3);
    assert.deepEqual(l.sample, TRES);
    assert.ok(Number.isInteger(l.minutes) && l.minutes > 0, `minutos: ${l.minutes}`);
  } finally { fs.rmSync(c.home, { recursive: true, force: true }); }
});

test('CierreConPasos_NoAvisa @story-7.33 @ac-3', () => {
  const c = cerrarSinPasos({ filesTouched: TRES, stepsCompleted: [0, 1, 2] });
  try {
    assert.doesNotMatch(c.r.stderr, /no anotó/);
    assert.equal(c.lineas.length, 0);
  } finally { fs.rmSync(c.home, { recursive: true, force: true }); }
});

test('CierreSinArchivos_NoAvisa @story-7.33 @ac-3', () => {
  const c = cerrarSinPasos({ filesTouched: ['/tmp/proy/.advisors/pipeline-runs/x/step-01-validator.md'], stepsCompleted: [0, '0b'] });
  try {
    assert.doesNotMatch(c.r.stderr, /no anotó/);
    assert.equal(c.lineas.length, 0);
  } finally { fs.rmSync(c.home, { recursive: true, force: true }); }
});

test('CierreSinPasos_NoFrena @story-7.33 @ac-4', () => {
  const c = cerrarSinPasos({ filesTouched: TRES });
  try {
    assert.equal(c.r.status, 0, c.r.stderr);
    assert.ok(!fs.existsSync(path.join(c.state, 'active', `${c.sid}.json`)), 'el marcador se borró');
    const hist = fs.readdirSync(path.join(c.state, 'timing-history'));
    assert.ok(hist.some((f) => f.startsWith('S9-')), `archivado: ${hist}`);
  } finally { fs.rmSync(c.home, { recursive: true, force: true }); }
});

test('CierreSinPasos_SinHoraYGitRoto_AvisaIgualYNoFrena @story-7.33 @ac-1 @ac-4', () => {
  const repo = mkTmpRepo();
  const c = cerrarSinPasos({ filesTouched: TRES, repoPath: repo, baseSha: 'no-es-un-commit', startedAt: undefined });
  try {
    assert.equal(c.r.status, 0, c.r.stderr);
    assert.match(c.r.stderr, /tocó 3 archivo\(s\) en \? min/);
    assert.equal(c.lineas.length, 1);
    assert.equal(c.lineas[0].minutes, null);
    assert.ok(!fs.existsSync(path.join(c.state, 'active', `${c.sid}.json`)), 'el marcador se borró');
  } finally {
    for (const d of [c.home, repo]) fs.rmSync(d, { recursive: true, force: true });
  }
});

test('CierreSinPasos_CuentaLoCambiadoEnGit @story-7.33 @ac-1 @ac-2', () => {
  const repo = mkTmpRepo();
  fs.writeFileSync(path.join(repo, 'a.js'), 'uno\n');
  execFileSync('git', ['-C', repo, 'add', '.']);
  execFileSync('git', ['-C', repo, 'commit', '-qm', 'base']);
  const base = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  fs.writeFileSync(path.join(repo, 'a.js'), 'dos\n');
  fs.writeFileSync(path.join(repo, 'nuevo.js'), 'tres\n');
  fs.mkdirSync(path.join(repo, '.advisors'));
  fs.writeFileSync(path.join(repo, '.advisors', 'x.md'), 'no cuenta\n');
  const c = cerrarSinPasos({ filesTouched: [], repoPath: repo, baseSha: base });
  try {
    assert.match(c.r.stderr, /tocó 2 archivo/);
    assert.equal(c.lineas.length, 1);
    assert.deepEqual([...c.lineas[0].sample].sort(), ['a.js', 'nuevo.js']);
  } finally {
    for (const d of [c.home, repo]) fs.rmSync(d, { recursive: true, force: true });
  }
});

test('T9 GuionDeMedicion_NoEsCodigo @story-1.32 @ac-8', () => {
  const ts = (m) => `2026-10-29T12:${String(m).padStart(2, '0')}:00.000Z`;
  // (a) el guion de medición de la carpeta de medición del repo no es el primer código
  const a = [{ path: '/r/tasks/measurement-8.44-piezas/measure.js', ts: ts(1) },
    { path: '/r/scripts/tests/a.test.js', ts: ts(2) }, { path: '/r/scripts/a.js', ts: ts(3) }];
  const ra = atdd.computeAtddOrder(a, '/r', { declarados: [] });
  assert.equal(ra.verdict, 'green', ra.reason);
  assert.equal(ra.firstImpl, '/r/scripts/a.js');
  // sin lista (el camino del commit, fuera del pipeline) tampoco cuenta
  assert.equal(atdd.computeAtddOrder(a, '/r').verdict, 'green');
  // (b) el resto de `tasks/` sigue siendo código
  const b = [{ path: '/r/tasks/worker.py', ts: ts(1) }, { path: '/r/tests/test_worker.py', ts: ts(2) }];
  assert.equal(atdd.computeAtddOrder(b, '/r', { declarados: [] }).verdict, 'blocked');
  // (c) declarado en la story, es código de la story
  const c = [{ path: '/r/tasks/measurement-x/a.js', ts: ts(1) }, { path: '/r/tests/a.test.js', ts: ts(2) }];
  const rc = atdd.computeAtddOrder(c, '/r', { declarados: ['tasks/measurement-x/a.js'] });
  assert.equal(rc.verdict, 'blocked');
  assert.equal(rc.firstImpl, '/r/tasks/measurement-x/a.js');
  // (d) una carpeta de medición que no cuelga de la raíz cuenta como código
  const d = [{ path: '/r/otro/tasks/measurement-x/a.js', ts: ts(1) }, { path: '/r/tests/a.test.js', ts: ts(2) }];
  assert.equal(atdd.computeAtddOrder(d, '/r', { declarados: [] }).verdict, 'blocked');
  // el freno previo usa el mismo juicio
  const base = { repoPath: '/r', priorPaths: [], storyHasTests: true, stepsCompleted: [], declarados: [] };
  assert.equal(preedit.computeAtddPreEdit({ ...base, filePath: '/r/tasks/measurement-8.44-piezas/measure.js' }).action, 'pass');
  assert.equal(preedit.computeAtddPreEdit({ ...base, filePath: '/r/tasks/worker.py' }).action, 'block');
  assert.equal(preedit.computeAtddPreEdit({ ...base, filePath: '/r/tasks/measurement-x/a.js', declarados: ['tasks/measurement-x/a.js'] }).action, 'block');
  assert.equal(preedit.computeAtddPreEdit({ ...base, filePath: '/r/otro/tasks/measurement-x/a.js' }).action, 'block');
  // (e) declarado como carpeta, o entre acentos graves, también es de la story
  for (const dec of ['tasks/measurement-x/', 'tasks/measurement-x', '`tasks/measurement-x/a.js`']) {
    assert.equal(atdd.computeAtddOrder(c, '/r', { declarados: [dec] }).verdict, 'blocked', `declarado como ${dec}`);
    assert.equal(atdd.esMedicionNoDeclarada('/r/tasks/measurement-x/a.js', '/r', [dec]), false, `declarado como ${dec}`);
  }
  // (f) una prueba de un guion de medición no declarado no cuenta como prueba previa, igual que en el cierre
  assert.equal(preedit.computeAtddPreEdit({ ...base, filePath: '/r/scripts/a.js',
    priorPaths: ['/r/tasks/measurement-x/a.test.js'] }).action, 'block');
  assert.equal(atdd.computeAtddOrder([{ path: '/r/tasks/measurement-x/a.test.js', ts: ts(1) },
    { path: '/r/scripts/a.js', ts: ts(2) }], '/r', { declarados: [] }).verdict, 'warn-no-tests');
  // (g) el freno previo lee la lista del frontmatter de la story del marcador
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atdd-medicion-'));
  try {
    const stateDir = path.join(tmp, 'state');
    const repo = path.join(tmp, 'repo');
    fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });
    fs.mkdirSync(path.join(stateDir, 'active'), { recursive: true });
    const storyPath = path.join(repo, 'specs', 's.md');
    const marcador = { storyId: '9.9', storyPath, repoPath: repo, sessionId: 'S1', stepsCompleted: [0, 1, 2, 3], stepsPending: [4, 5],
      fileEvents: [{ path: storyPath, ts: ts(1) }] };
    fs.writeFileSync(path.join(stateDir, 'active', 'S1.json'), JSON.stringify(marcador));
    const handler = require(path.join(SCRIPTS, 'on-atdd-preedit.js'));
    const guion = path.join(repo, 'tasks', 'measurement-x', 'a.js');
    const ev = { hook_event_name: 'PreToolUse', tool_name: 'Write', session_id: 'S1', tool_input: { file_path: guion } };
    fs.writeFileSync(storyPath, '---\nstory: "9.9"\nfiles_to_modify:\n  - src/b.js\n---\n\n### Tests\n\n| T-ID | AC |\n');
    assert.equal(handler.handle(ev, { stateDir }), null, 'no declarado: el guion de medición pasa');
    fs.writeFileSync(storyPath, '---\nstory: "9.9"\nfiles_to_modify:\n  - tasks/measurement-x/a.js\n---\n\n### Tests\n\n| T-ID | AC |\n');
    const r = handler.handle(ev, { stateDir });
    assert.ok(r && r.block, 'declarado en la story: es su primer código y frena');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('T10 GuionDePruebasDeCi_EsPrueba @story-1.32 @ac-9', () => {
  for (const p of ['/r/scripts/ci/pruebas/probar-workflow.py', '/r/scripts/ci/pruebas/y.js', '/r/scripts/ci/tests/x.sh']) {
    assert.equal(atdd.isTestPath(p), true, `${p} es prueba`);
    assert.equal(atdd.isImplPath(p), false, `${p} no es código`);
  }
  assert.equal(atdd.isImplPath('/r/scripts/ci/x.py'), true, 'un guion de CI fuera de pruebas/ sigue siendo código');
  const r = atdd.computeAtddOrder([{ path: '/r/scripts/ci/pruebas/probar-workflow.py', ts: '2026-10-29T12:01:00.000Z' },
    { path: '/r/scripts/a.js', ts: '2026-10-29T12:02:00.000Z' }], '/r');
  assert.equal(r.verdict, 'green');
  assert.equal(r.firstTest, '/r/scripts/ci/pruebas/probar-workflow.py');
});

test('T11 EscapeAtdd_PideMotivo @story-1.32 @ac-10', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'atdd-motivo-'));
  const SID = 'atdd-motivo';
  const stateDir = path.join(home, '.claude', '.tycon-pipeline');
  const markerPath = path.join(stateDir, 'active', `${SID}.json`);
  const correr = (args) => require('node:child_process').spawnSync(process.execPath, [MARKER, ...args], markerEnv(SID, home));
  const repo = path.join(home, 'repo');
  const storyPath = path.join(repo, 'specs', 's.md');
  fs.mkdirSync(path.dirname(storyPath), { recursive: true });
  fs.writeFileSync(storyPath, '---\nstory: "9.9"\nfiles_to_modify:\n  - src/a.cs\n---\n\n### Tests\n\n| T-ID | AC |\n');
  try {
    writeFakeMarker(home, SID, { storyId: '9.9', storyPath, repoPath: repo, stepScheme: 2,
      stepsCompleted: ['start', 'validate-story', 'plan', 'approve-plan'], stepsPending: ['implement'],
      fileEvents: [{ path: path.join(repo, 'src', 'a.cs'), ts: '2026-10-29T12:01:00.000Z' },
        { path: path.join(repo, 'tests', 'ATests.cs'), ts: '2026-10-29T12:02:00.000Z' }] });
    // sin motivo, o con uno vacío: se niega, sin tocar el marcador, y dice el camino
    for (const extra of [[], ['--reason', ''], ['--reason', '   ']]) {
      const antes = fs.readFileSync(markerPath, 'utf8');
      const r = correr(['set-flag', 'atddBypass', 'true', ...extra]);
      assert.notEqual(r.status, 0, `sin motivo (${JSON.stringify(extra)}) tiene que negarse`);
      assert.match(r.stderr, /--reason/);
      assert.equal(fs.readFileSync(markerPath, 'utf8'), antes, 'el marcador queda igual');
    }
    // con motivo y sin la firma del dueño: también se niega, sin tocar el marcador, y dice cómo pedir la firma (el camino
    // firmado, en la T4 de 8.283)
    const antes = fs.readFileSync(markerPath, 'utf8');
    const sinFirma = correr(['set-flag', 'atddBypass', 'true', '--reason', 'migración de 21 .cs']);
    assert.equal(sinFirma.status, 2, sinFirma.stderr);
    assert.match(sinFirma.stderr, /sign-atdd-skip/);
    assert.equal(fs.readFileSync(markerPath, 'utf8'), antes, 'el marcador queda igual');
    // apagarlo no pide motivo ni firma y borra el que había
    fs.writeFileSync(markerPath, JSON.stringify({ ...JSON.parse(antes), atddBypass: true, atddBypassReason: 'de antes' }));
    const apaga = correr(['set-flag', 'atddBypass', 'false']);
    assert.equal(apaga.status, 0, apaga.stderr);
    const m2 = JSON.parse(fs.readFileSync(markerPath, 'utf8'));
    assert.equal(m2.atddBypass, false);
    assert.equal(m2.atddBypassReason, undefined);
    // el reinicio de la corrida (otra story) borra los dos
    fs.writeFileSync(markerPath, JSON.stringify({ ...m2, atddBypass: true, atddBypassReason: 'otro' }));
    const set = correr(['set', JSON.stringify({ storyId: '9.10', storyPath, stepsPending: ['implement'] }), '--replace']);
    assert.equal(set.status, 0, set.stderr);
    const m3 = JSON.parse(fs.readFileSync(markerPath, 'utf8'));
    assert.equal(m3.atddBypass, undefined);
    assert.equal(m3.atddBypassReason, undefined);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('T15 StoryIlegible_Avisa @story-1.32 @ac-13', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'atdd-ilegible-'));
  const SID = 'atdd-ilegible';
  const stateDir = path.join(home, '.claude', '.tycon-pipeline');
  const markerPath = path.join(stateDir, 'active', `${SID}.json`);
  const correr = (args) => require('node:child_process').spawnSync(process.execPath, [MARKER, ...args], markerEnv(SID, home));
  const repo = path.join(home, 'repo');
  const carpeta = path.join(repo, 'specs', 'una-carpeta.md');
  fs.mkdirSync(carpeta, { recursive: true });
  // una story sin permiso de lectura (como root se lee igual: ahí el caso no aplica)
  const sinPermiso = path.join(repo, 'specs', 'sin-permiso.md');
  fs.writeFileSync(sinPermiso, '# story\n'); fs.chmodSync(sinPermiso, 0o000);
  const conPermiso = process.getuid && process.getuid() === 0 ? [] : [sinPermiso];
  const handler = require(path.join(SCRIPTS, 'on-atdd-preedit.js'));
  // el freno previo corre en el mismo proceso: su stderr se junta reemplazando la escritura un momento
  const stderrDe = (fn) => {
    const original = process.stderr.write; let dicho = '';
    process.stderr.write = (t) => { dicho += String(t); return true; };
    try { return { r: fn(), dicho }; } finally { process.stderr.write = original; }
  };
  try {
    for (const storyPath of [carpeta, path.join(repo, 'specs', 'no-existe.md'), ...conPermiso, undefined]) {
      writeFakeMarker(home, SID, { storyId: '9.9', storyPath, repoPath: repo, stepScheme: 2,
        stepsCompleted: ['start', 'validate-story', 'plan', 'approve-plan'], stepsPending: ['implement'],
        fileEvents: [{ path: path.join(repo, 'tests', 'ATests.cs'), ts: '2026-10-30T12:01:00.000Z' },
          { path: path.join(repo, 'src', 'a.cs'), ts: '2026-10-30T12:02:00.000Z' }] });
      const marcador = fs.readFileSync(markerPath, 'utf8');
      const previo = stderrDe(() => handler.handle({ hook_event_name: 'PreToolUse', tool_name: 'Edit', session_id: SID,
        tool_input: { file_path: path.join(repo, 'src', 'b.cs') } }, { stateDir }));
      assert.equal(previo.r, null, 'el freno previo deja pasar, como hoy');
      fs.writeFileSync(markerPath, marcador);
      const cierre = correr(['complete-step', 'implement']);
      assert.equal(cierre.status, 0, cierre.stderr);
      const avisos = cierre.stderr.split('\n').filter((l) => /no pude leer la historia/.test(l));
      if (storyPath) {
        assert.equal(avisos.length, 1, `complete-step avisa una vez: ${cierre.stderr}`);
        assert.ok(avisos[0].includes(storyPath), 'el aviso nombra la ruta');
        assert.match(avisos[0], /lista de archivos declarados/);
        assert.match(previo.dicho, /no pude leer la historia/);
        assert.ok(previo.dicho.includes(storyPath), 'el aviso del freno previo nombra la ruta');
        assert.match(previo.dicho, /no juzgo esta edición/);
      } else {
        assert.equal(avisos.length, 0, `sin storyPath, complete-step no avisa: ${cierre.stderr}`);
        assert.equal(previo.dicho, '', 'sin storyPath, el freno previo no avisa');
      }
    }
  } finally {
    fs.chmodSync(sinPermiso, 0o600);
    fs.rmSync(home, { recursive: true, force: true });
  }
});
