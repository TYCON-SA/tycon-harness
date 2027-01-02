'use strict';
/**
 * signature-question.test.js — la pregunta de cada firma dice qué se aprueba (owner-approvals.js `cuadroDe`,
 * owner-window.js `cuadroPara` y signature-sources.js).
 *
 * El caso: la pregunta del plan decía «¿Aprobás aprobar el plan de una story? Detalle: la cita: …» y el dueño no podía
 * decidir con eso. La pregunta empieza con lo que se aprueba, nombra la historia con su título, dice qué
 * hace en dos renglones, cuántos archivos toca y de qué zonas y dónde está lo completo (8.275: se lee en un teléfono), trae el «si sale mal» de esa firma y deja la cita de
 * la sesión al final. El click queda atado a lo que se mostró: si la fuente cambia, la huella cambia. Sin red.
 */
// sin el perfil del equipo: la prueba fija su ambiente (lib/without-team-profile.js)
require('./lib/without-team-profile.js');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { sh } = require('./lib/shell-path.js');

const ow = require('../lib/owner-window.js');
const oa = require('../lib/owner-approvals.js');
const sig = require('../lib/signatures.js');
const { conVentana } = require('./lib/window-passed.js');

const RAIZ = path.join(__dirname, '..', '..');
const MARKER = path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'marker.js');
const PIPELINE = path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'pipeline.js');
const CONTROLES = path.join(RAIZ, 'scripts', 'ci', 'run-base-controls.sh');
const pl = require(PIPELINE);

const TITULO = 'La coordinadora se nombra con un click';

function temporal(t, prefijo) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefijo));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

/**
 * Una casa con la sesión `ses-a` corriendo la historia 9.99 en un repo propio, con su carpeta de corrida. `titulo: null`
 * escribe la historia sin título; `historia: false` no escribe el archivo. `criterios`: los criterios de la historia
 * (`[{ n, texto }]`) en lugar de los dos de siempre, todos cubiertos por T1.
 */
function corrida(t, { titulo = TITULO, historia = true, story = '9.99', extraHistoria = [], criterios = null, sesion = 'ses-a' } = {}) {
  const casa = temporal(t, 'sigq-casa-');
  // el repo, solo en una carpeta propia: la matriz de criterios revisa los repos vecinos por evidencia de la historia, y
  // suelto en la carpeta temporal de la máquina revisaría miles de carpetas ajenas (unos 15 s por pregunta)
  const repo = path.join(temporal(t, 'sigq-repo-'), 'repo');
  fs.mkdirSync(repo);
  const estado = path.join(casa, '.claude', '.tycon-pipeline');
  fs.mkdirSync(path.join(estado, 'active'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });
  // la matriz de criterios busca la raíz del repo por git
  spawnSync('git', ['init', '-q', repo]);
  const ruta = path.join(repo, 'specs', `story-${story}-prueba.md`);
  if (historia) {
    fs.writeFileSync(ruta, ['---', `story: "${story}"`, ...(titulo ? [`title: "${titulo}"`] : []), 'status: in-progress', ...extraHistoria, '---', '',
      `# Story ${story}`, '', '## Acceptance Criteria', '',
      ...(criterios ? criterios.map((x) => `${x.n}. ${x.texto}`) : ['1. **Given** un pedido **Then** el aviso queda en el servicio externo.',
        '2. **Given** otro pedido **Then** se ve en la lista.']), '', '### Tests', '', '| # | Test | AC | Nivel | Escenario | Resultado esperado |', '|---|---|---|---|---|---|',
      `| T1 | \`Aviso_QuedaRegistrado\` | ${criterios ? criterios.map((x) => x.n).join(', ') : 1} | unit | x | y |`, ''].join('\n'));
    fs.mkdirSync(path.join(repo, '.advisors'), { recursive: true });
    // stable-data: la matriz compara el resultado de las pruebas con la hora del código de la historia, que es la de ahora
    fs.writeFileSync(path.join(repo, '.advisors', 'tests-result.json'), JSON.stringify({ ts: new Date().toISOString(), story_id: story, suite_green: true }));
  }
  fs.writeFileSync(path.join(estado, 'active', `${sesion}.json`), JSON.stringify({ sessionId: sesion, storyId: story, storyPath: ruta, repoPath: repo,
    startedAt: '2026-11-04T12:00:00Z' }));
  const runDir = historia ? pl.resolveRunDir(repo, story, true, ruta) : null;
  return { casa, repo, estado, ruta, runDir, sesion };
}

const cuadro = (c, cmd, o = {}) => ow.cuadroPara({ firma: o.firma, comando: cmd, palabras: ow.canonica(cmd), destino: c.sesion || 'ses-a', sesion: c.sesion || 'ses-a', cwd: o.cwd || c.repo, casa: c.casa });
const conFirma = (firma) => (c, cmd) => ow.cuadroPara({ firma, comando: cmd, palabras: ow.canonica(cmd), destino: 'ses-a', sesion: 'ses-a', cwd: c.repo, casa: c.casa });

const PLAN = ['# Plan', '', '## Qué hace', '', 'Nombra a la coordinadora con un click.', 'Las preguntas de firma dicen qué se aprueba.', '',
  '## Archivos', '', '- scripts/lib/owner-window.js', '- scripts/lib/signatures.js', '', '## Pasos', '', '1. uno', ''].join('\n');
const escribirPlan = (c, texto = PLAN) => { const f = path.join(c.runDir, 'step-02-bmad-plan.md'); fs.writeFileSync(f, texto); return f; };
const APRUEBA_PLAN = sh`node ${MARKER} complete-step approve-plan --approved "pido el click del dueño para el plan de la opción A"`;
const posicion = (texto, parte) => { const i = texto.indexOf(parte); assert.ok(i >= 0, `falta «${parte}» en: ${texto}`); return i; };

// 🔴 Falla con: una pregunta que empieza con «¿Aprobás», o un `approves` que no empieza con su verbo.
test('SignatureQuestion_EveryFirma_VerbOnce_NoAprobas (T32)', (t) => {
  const c = corrida(t);
  escribirPlan(c);
  for (const s of sig.SIGNATURES) {
    assert.match(s.approves.split(/\s+/)[0], /^\p{Ll}+(ar|er|ir)(se|le|la|lo)?$/u, `${s.id}: «${s.approves}» no empieza con un infinitivo`);
    const q = oa.cuadroDe({ firma: s.id, destino: 'ses-a', que: s.approves, queHace: ['algo'], siSaleMal: s.ifWrong, huella: 'ab12cd34' });
    const esperada = `¿${s.approves[0].toUpperCase()}${s.approves.slice(1)}?`;
    assert.ok(q.pregunta.startsWith(esperada), `${s.id}: ${q.pregunta}`);
    assert.doesNotMatch(q.pregunta, /Aprobás/, s.id);
  }
  // y la que arma el freno para el plan, de punta a punta
  const p = cuadro(c, APRUEBA_PLAN, { firma: 'plan-approval' });
  assert.ok(p.pregunta.startsWith('¿Aprobar el plan de una story?'), p.pregunta);
});

// 🔴 Falla con: la historia nombrada sólo por su número, o una línea de historia sin corrida.
test('SignatureQuestion_StoryWithTitle_NamesTitle (T33)', (t) => {
  const pendiente = conFirma('lost-run');
  const cmd = () => sh`node ${MARKER} clear-session ses-a --lost`;
  const con = corrida(t);
  assert.match(pendiente(con, cmd()).pregunta, new RegExp(`Historia 9\\.99, «${TITULO}», sesión ses-a\\.`));
  const sin = corrida(t, { titulo: null });
  assert.match(pendiente(sin, cmd()).pregunta, /Historia 9\.99 \(sin título en su archivo\), sesión ses-a\./);
  // sin corrida no hay historia que nombrar, pero sí la sesión sobre la que se firma
  const ninguna = corrida(t);
  fs.rmSync(path.join(ninguna.estado, 'active', 'ses-a.json'));
  const q = pendiente(ninguna, cmd()).pregunta;
  assert.doesNotMatch(q, /Historia/);
  assert.match(q, /\? Sesión ses-a\./);
});

// 🔴 Falla con: la pregunta del plan sin lo que dice el plan, o en otro orden.
test('SignatureQuestion_PlanApproval_FromThePlan (T34)', (t) => {
  const c = corrida(t);
  const f = escribirPlan(c);
  const r = cuadro(c, APRUEBA_PLAN, { firma: 'plan-approval' });
  const q = r.pregunta;
  // 8.275: los archivos en cantidad y zonas (sus nombres, en el detalle: T-615), «Completo en» en palabras (la ruta, en el
  // detalle); el título, si entra
  const orden = ['¿Aprobar el plan de una story?', 'Historia 9.99', 'sesión ses-a.',
    'Qué hace: Nombra a la coordinadora con un click · Las preguntas de firma dicen qué se aprueba.',
    'Archivos: 2 archivos: 2 de código.', 'Completo en: el plan, en la carpeta de la ejecución.', 'Si sale mal: ', 'Cita de la sesión: «pido el click', '(firma plan-approval'];
  const pos = orden.map((p) => posicion(q, p));
  assert.deepStrictEqual(pos, [...pos].sort((a, b) => a - b), `fuera de orden: ${q}`);
  assert.ok(r.detalle.includes(`Completo en: ${f}`), JSON.stringify(r.detalle));
  assert.ok(r.detalle.includes('Archivos: 2 archivos: 2 de código (owner-window y signatures)'), JSON.stringify(r.detalle));
});

// 🔴 Falla con: un plan sin sus dos secciones que llega a la ventana y gasta el click.
// 🔴 Falla con: un plan sin su resumen que llega al dueño sin aviso, o que frena las corridas de planes de antes.
test('ApprovePlan_PlanWithoutSections_BoxSaysWhatIsMissing_DoesNotBlock (T35)', (t) => {
  const casos = [
    // cada aviso dice qué sección falta y cómo agregarla
    [PLAN.replace(/## Qué hace[\s\S]*?(?=## Archivos)/, ''), /Qué hace: el plan no dice qué hace en hasta 3 líneas: falta la sección «## Qué hace»\. Agregala/],
    [PLAN.replace(/## Archivos[\s\S]*?(?=## Pasos)/, ''), /Qué hace: el plan no dice qué archivos toca: falta la sección «## Archivos»\. Agregala .*«- ruta»/],
    [PLAN.replace('Las preguntas de firma dicen qué se aprueba.', 'dos\ntres\ncuatro'), /su sección «## Qué hace» tiene 4\. Dejala en 3/],
    // sin plan escrito, en cambio, no hay cuadro: el click se perdería (T-2851)
    [null, /el plan no está escrito, así que no armo el cuadro: .*Escribí el plan en .*step-02-bmad-plan\.md y volvé a pedir la firma/],
  ];
  for (const [texto, aviso] of casos) {
    const c = corrida(t);
    fs.writeFileSync(path.join(c.estado, 'active', 'ses-a.json'), JSON.stringify({ sessionId: 'ses-a', storyId: '9.99', storyPath: c.ruta, repoPath: c.repo,
      startedAt: '2026-11-04T12:00:00Z', stepScheme: 2, stepsCompleted: ['validate-story', 'plan'], stepsPending: ['approve-plan', 'implement'] }));
    if (texto !== null) escribirPlan(c, texto);
    const q = cuadro(c, APRUEBA_PLAN, { firma: 'plan-approval' });
    assert.match((texto === null ? q.error : q.pregunta) || '', aviso);
    // el guion no lo niega por eso: el aviso va en la pregunta, y el dueño decide
    const r = ow.comprobarConElGuion({ palabras: ow.canonica(APRUEBA_PLAN), cwd: c.repo, sesion: 'ses-a', casa: c.casa });
    assert.ok(!(r && r.niega && /## Qué hace|## Archivos|plan escrito/.test(r.niega)), JSON.stringify(r));
  }
});

// 🔴 Falla con: el cambio de control sin el tamaño del cambio, sin sus rutas o sin el archivo del diff.
test('SignatureQuestion_ControlChange_DiffStatAndDiffFile (T36)', (t) => {
  const c = corrida(t);
  const fecha = '2026-11-04T12:00:00Z';
  const git = (...a) => spawnSync('git', ['-C', c.repo, '-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'maintenance.auto=false', ...a],
    { encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: fecha, GIT_COMMITTER_DATE: fecha } });
  fs.mkdirSync(path.join(c.repo, 'scripts', 'ci'), { recursive: true });
  fs.writeFileSync(path.join(c.repo, 'scripts', 'ci', 'a.sh'), 'uno\n');
  fs.writeFileSync(path.join(c.repo, 'scripts', 'ci', 'b.sh'), 'dos\ntres\n');
  git('init', '-q'); git('add', '.'); git('commit', '-qm', 'base');
  const base = git('rev-parse', 'HEAD').stdout.trim();
  fs.writeFileSync(path.join(c.repo, 'scripts', 'ci', 'a.sh'), 'uno\nnuevo\n');
  fs.writeFileSync(path.join(c.repo, 'scripts', 'ci', 'b.sh'), 'dos\n');
  git('commit', '-qam', 'cambio');
  const blob = (p) => git('rev-parse', `HEAD:${p}`).stdout.trim();
  const entries = JSON.stringify(['scripts/ci/a.sh', 'scripts/ci/b.sh'].map((p) => ({ path: p, blob: blob(p) })));
  // el cuadro de un cambio de control dice qué cambia, por qué y su riesgo; el tamaño, las zonas y el diff van al detalle
  const q = conDetalle(conFirma('control-change')(c, sh`bash ${CONTROLES} approve --root ${c.repo} --base ${base} --entries '${entries}'`));
  assert.match(q, /Qué hace: Cambia 2 archivo\(s\) de control: \+1 −1 líneas\./);
  assert.match(q, /Archivos: 2 archivos: 2 de código \(a y b\)\./);
  // 8.275: la ruta del diff, en el detalle
  const ruta = (conFirma('control-change')(c, sh`bash ${CONTROLES} approve --root ${c.repo} --base ${base} --entries '${entries}'`).detalle.find((l) => l.startsWith('Completo en: ')) || '').slice('Completo en: '.length);
  assert.ok(ruta && fs.existsSync(ruta), q);
  const diff = fs.readFileSync(ruta, 'utf8');
  assert.match(diff, /\+nuevo/);
  assert.match(diff, /-tres/);
  // sin --base no hay contra qué comparar, y lo dice
  const sinBase = conDetalle(conFirma('control-change')(c, sh`bash ${CONTROLES} approve --root ${c.repo} --entries '${entries}'`));
  assert.match(sinBase, /Firma 2 archivo\(s\) de control en su versión de la punta \(sin base para comparar\)/);
});

/** Un repo con scripts/ci/ctl.sh en las versiones dadas, un commit por versión y fechas fijas. */
function repoDeControles(t, versiones) {
  const c = corrida(t);
  const fecha = '2026-11-04T12:00:00Z';
  const git = (...a) => spawnSync('git', ['-C', c.repo, '-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'maintenance.auto=false', ...a],
    { encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: fecha, GIT_COMMITTER_DATE: fecha } });
  fs.mkdirSync(path.join(c.repo, 'scripts', 'ci'), { recursive: true });
  git('init', '-q');
  for (const v of versiones) { fs.writeFileSync(path.join(c.repo, 'scripts', 'ci', 'ctl.sh'), v); git('add', 'scripts'); git('commit', '-qm', v.trim()); }
  return { c, git };
}

// 🔴 Falla con: una versión que la sesión escribió leída por git como opción (`--output=` pisa un archivo al armar el cuadro).
test('SignatureQuestion_ControlChange_RevisionIsNeverAnOption', (t) => {
  const { c } = repoDeControles(t, ['a=1\n', 'a=2\n']);
  const victima = path.join(c.repo, 'victima.txt');
  fs.writeFileSync(victima, 'DATOS\n');
  const entries = JSON.stringify([{ path: 'scripts/ci/ctl.sh', blob: 'x' }]);
  // --rev con --file, y --base con --entries: los dos salen de lo que escribió la sesión
  for (const [opcion, resto] of [['--rev', '--file scripts/ci/ctl.sh'], ['--base', `--entries '${entries}'`]]) {
    const q = conFirma('control-change')(c, sh`bash ${CONTROLES} approve --root ${c.repo} ${opcion} --output=${victima} ${resto}`).pregunta;
    assert.strictEqual(fs.readFileSync(victima, 'utf8'), 'DATOS\n', `${opcion}: git pisó el archivo al armar el cuadro`);
    assert.match(q, /Qué hace: no pude leer el cambio de 1 archivo\(s\) de control: «--output=/, `${opcion}: ${q}`);
  }
  // una carpeta que no es un repo: git no pudo contestar, que no es lo mismo que una versión que no existe
  const suelta = temporal(t, 'sigq-suelta-');
  const q = conFirma('control-change')(c, sh`bash ${CONTROLES} approve --root ${suelta} --file scripts/ci/ctl.sh`).pregunta;
  assert.match(q, /no pude leer el cambio de 1 archivo\(s\) de control: git no pudo leer /, q);
  assert.doesNotMatch(q, /no es una versión/);
});

// 🔴 Falla con: con --file, una pregunta que muestra otra versión de la que se firma, o que no cambia cuando cambia el archivo.
test('SignatureQuestion_ControlChange_FileShowsTheSignedVersion', (t) => {
  const { c } = repoDeControles(t, ['a=1\n', 'a=2\n', 'a=999\n', 'a=5\n']);
  const preguntar = (extra) => conFirma('control-change')(c, sh`bash ${CONTROLES} approve --root ${c.repo} --file scripts/ci/ctl.sh ${extra}`);
  // sin --rev firma la punta: muestra el cambio de la punta (a=999 → a=5)
  const punta = preguntar('');
  // 8.275: la ruta del diff está en el detalle, no en la pregunta
  const diffDe = (q) => fs.readFileSync((q.detalle.find((l) => l.startsWith('Completo en: ')) || '').slice('Completo en: '.length), 'utf8');
  assert.match(diffDe(punta), /-a=999\n\+a=5/, punta.pregunta);
  // con --rev y --base, lo que se firma es --rev: se muestra su cambio (a=1 → a=2), no el de --base a la punta
  const conRev = preguntar('--rev HEAD~2 --base HEAD~3');
  assert.match(diffDe(conRev), /-a=1\n\+a=2/, conRev.pregunta);
  // en un repo de un solo commit no hay padre: la huella lleva el contenido, y cambia si el archivo cambia
  const solo = repoDeControles(t, ['a=1\n']);
  const una = conFirma('control-change')(solo.c, sh`bash ${CONTROLES} approve --root ${solo.c.repo} --file scripts/ci/ctl.sh`);
  assert.match(conDetalle(una), /en su versión de [0-9a-f]{12} \(sin base para comparar\)/);
  fs.writeFileSync(path.join(solo.c.repo, 'scripts', 'ci', 'ctl.sh'), 'a=2\n');
  solo.git('commit', '-qam', 'a=2', '--amend');
  assert.notStrictEqual(conFirma('control-change')(solo.c, sh`bash ${CONTROLES} approve --root ${solo.c.repo} --file scripts/ci/ctl.sh`).sello, una.sello);
});

// 🔴 Falla con: una exención o una vuelta extra que no dice qué exime ni dónde está lo completo.
test('SignatureQuestion_WaiversAndExtraRound_FromTheirSource (T37)', (t) => {
  const c = corrida(t, { extraHistoria: ['runtime_not_verifiable:', '  - ac: 1', '    reason: "el servicio externo no tiene ambiente de prueba"', '    covered_by: T1'] });
  const rw = conFirma('runtime-waiver')(c, sh`node ${MARKER} runtime-waiver ${c.ruta} --acs 1`).pregunta;
  assert.match(rw, /Qué hace: AC 1: .*servicio externo/);
  // 8.275: «Completo en» en palabras; la ruta, en el detalle
  assert.ok(rw.includes('Completo en: la historia 9.99.'), rw);
  const mt = conFirma('manual-test')(c, sh`node ${MARKER} mark-tested --acs 2`).pregunta;
  assert.match(mt, /Qué hace: AC 2: .*se ve en la lista/);
  assert.ok(mt.includes('Completo en: la historia 9.99.'), mt);
  // el crítico: sin informe, sin coincidencia, con una y con varias
  const crit = (cmd) => conFirma('critical-waiver')(c, sh`node ${MARKER} waive-critical ${cmd} --reason "lo cubre otra capa"`).pregunta;
  // T-615: sin el código de la regla ni el nombre del archivo en la pregunta (van al detalle)
  assert.match(crit('--rule SEC-C1 --file a.js'), /Qué hace: Eximir una regla en un archivo: no hay informe de hallazgos en esta ejecución\./);
  const informe = path.join(c.runDir, 'findings.json');
  const hallazgo = (n, file) => ({ rule_id: 'SEC-C1', severity: 'CRITICAL', file, summary: `secreto en el código ${n}`, disposition: 'open' });
  fs.writeFileSync(informe, JSON.stringify([hallazgo(1, 'a.js'), ...[2, 3, 4, 5].map((n) => hallazgo(n, 'b.js')), hallazgo(6, undefined)]));
  assert.match(crit('--rule SEC-C9 --file a.js'), /Eximir una regla en un archivo: no está en el informe de hallazgos\./);
  const una = crit('--rule SEC-C1 --file a.js');
  assert.match(una, /Qué hace: una regla en un archivo: secreto en el código 1\./);
  assert.ok(una.includes('Completo en: el informe de hallazgos de la ejecución.'), una);
  assert.match(crit('--rule SEC-C1 --file b.js'), /secreto en el código 2 · una regla en un archivo: secreto en el código 3 · y 2 más en el detalle\./);
  // sin --file la exención se anota sin archivo (regla|): sólo exime, y sólo muestra, los hallazgos sin archivo
  const sinArchivo = crit('--rule SEC-C1');
  assert.match(sinArchivo, /Qué hace: una regla: secreto en el código 6\./);
  assert.doesNotMatch(sinArchivo, /a\.js|b\.js/);
  // la vuelta extra: la vuelta, lo abierto del informe y su nota, con ella y sin ella
  const extra = () => conFirma('extra-round')(c, sh`node ${PIPELINE} smart-reloop --iter 3 --extra-round`).pregunta;
  // 8.275: dos renglones, la vuelta con lo abierto y la nota
  assert.match(extra(), /Qué hace: Vuelta 3 de revisores: Sigue abierto: 6 \(6 bloquean\): «secreto en el código 1», bloquea.* · Sin nota de repensar de la vuelta 3\./);
  assert.ok(extra().includes('Completo en: la carpeta de la ejecución.'), extra());
  const nota = path.join(c.runDir, 'rethink', 'iter-3.json');
  fs.mkdirSync(path.dirname(nota), { recursive: true });
  fs.writeFileSync(nota, JSON.stringify({ iter: 3, repeated: 'vuelve el hallazgo del tope', change: 'se parte el archivo en dos' }));
  assert.match(extra(), / · Nota de la vuelta 3: Se repitió: vuelve el hallazgo del tope; Cambia: se parte el archivo en dos\./);
  assert.ok(extra().includes('Completo en: la nota de la vuelta, en la carpeta de la ejecución.'), extra());
});

// Criterios largos que la matriz da por no verificables en vivo: con su razón y la prueba que los cubre
const largo = (n) => `**Given** el criterio ${n} **Then** ${'pasa algo que se explica con muchas palabras '.repeat(9)}`;
const eximibles = (ns) => ({
  criterios: ns.map((n) => ({ n, texto: largo(n) })),
  extraHistoria: ['runtime_not_verifiable:', ...ns.flatMap((n) => [`  - ac: ${n}`, `    reason: "el criterio ${n} no tiene ambiente de prueba ${'y lo explica largo '.repeat(6)}"`, '    covered_by: T1'])],
});
const lineaDeCriterios = (q) => (q.match(/Criterios: [^.]*\./) || [null])[0];

// 🔴 Falla con: un cuadro de exención con criterios largos que no nombra a todos (el caso de la 8.198: el AC 63 no se vio).
test('SignatureQuestion_WaiverTresCriteriosLargos_NombraLosTres', (t) => {
  const c = corrida(t, eximibles([32, 56, 63]));
  const q = conFirma('runtime-waiver')(c, sh`node ${MARKER} runtime-waiver ${c.ruta}`);
  assert.ok(!q.error, q.error);
  for (const s of [q.pregunta, q.texto]) {
    assert.strictEqual(lineaDeCriterios(s), 'Criterios: AC 32, 56 y 63.', s);
    assert.ok(posicion(s, 'Criterios: AC') < posicion(s, 'Qué hace:'), s);
  }
});

// 🔴 Falla con: del cuarto criterio en adelante sólo se ve «y N más», sin los números.
test('SignatureQuestion_WaiverCincoCriterios_NombraLosCincoAunqueResuma', (t) => {
  const c = corrida(t, eximibles([2, 7, 9, 13, 40]));
  const r = conFirma('runtime-waiver')(c, sh`node ${MARKER} runtime-waiver ${c.ruta} --acs 9,2,40,7,13`);
  assert.ok(!r.error, r.error);
  const q = r.pregunta;
  assert.strictEqual(lineaDeCriterios(q), 'Criterios: AC 2, 7, 9, 13 y 40.', q);
  // 8.275: dos renglones a la vista, y lo demás en el detalle
  assert.match(q, /Qué hace: .* · y 3 más en el detalle\./);
  escribirPlan(c);
  assert.doesNotMatch(conFirma('plan-approval')(c, APRUEBA_PLAN).pregunta, /Criterios:/);
});

// Criterios declarados no verificables en vivo, cada uno con su razón: `razones` es `{ <n>: <razón o null> }`
const conRazones = (razones) => {
  const ns = Object.keys(razones).map(Number);
  return {
    criterios: ns.map((n) => ({ n, texto: `**Given** el criterio ${n} **Then** pasa algo` })),
    extraHistoria: ['runtime_not_verifiable:', ...ns.flatMap((n) => [`  - ac: ${n}`, ...(razones[n] === null ? [] : [`    reason: "${razones[n]}"`]), '    covered_by: T1'])],
  };
};
// lo que se aprueba: la pregunta hasta el «?» que la cierra (las razones de estas pruebas no traen «? »)
const tituloDe = (q) => q.slice(0, q.indexOf('? ') + 1);
const OTRA_CORRIDA = 'se prueba en la corrida de su propia historia, no en la de esta tanda';
// los criterios como los entrega la matriz: `{ <n>: <razón o null> }`
const excepciones = (razones) => Object.keys(razones).map(Number).map((ac) => ({ ac, reason: razones[ac], coveredBy: 'T1', text: `el criterio ${ac}` }));
// el título que arma el cuadro con lo que se aprueba (el mismo recorte a 200 y los signos)
const tituloCon = (razones) => tituloDe(oa.cuadroDe({ firma: 'runtime-waiver', que: ow.queDeLaExcepcion(excepciones(razones)), queHace: ['x'], archivos: [] }).pregunta);

// 🔴 Falla con: el título de siempre («¿Aceptar un criterio imposible de probar en vivo?») aunque la razón sea otra.
test('OwnerWindow_WaiverOneReason_TitleSaysTheReason (T6) @story-8.237 @ac-6 @ac-8', () => {
  assert.strictEqual(tituloCon({ 5: OTRA_CORRIDA }), `¿Aceptar sin prueba en vivo el AC 5, porque «${OTRA_CORRIDA}»?`);
  assert.strictEqual(tituloCon({ 3: OTRA_CORRIDA, 1: OTRA_CORRIDA, 2: OTRA_CORRIDA }), `¿Aceptar sin prueba en vivo los AC 1, 2 y 3, porque «${OTRA_CORRIDA}»?`);
  // una razón larga se recorta antes de que el cuadro la corte: el cierre queda
  const larga = 'la prueba la corre la CI de Windows del pedido y no esta máquina '.repeat(5).trim();
  const tl = tituloCon({ 7: larga });
  assert.ok(tl.length <= 202, `${tl.length}: ${tl}`);
  // 8.275: el corte se ve sin «…»
  assert.ok(tl.endsWith('(sigue en el detalle)»?'), tl);
  assert.ok(tl.startsWith('¿Aceptar sin prueba en vivo el AC 7, porque «la prueba la corre la CI de Windows'), tl);
  // muchos criterios: se cuentan en vez de nombrarse, y el título no pasa del largo
  const muchos = Object.fromEntries(Array.from({ length: 30 }, (_, k) => [k + 100, OTRA_CORRIDA]));
  assert.ok(tituloCon(muchos).startsWith('¿Aceptar sin prueba en vivo 30 criterios, porque «'), tituloCon(muchos));
  assert.ok(tituloCon(muchos).length <= 202, tituloCon(muchos));
  // sin razón declarada, o con la razón de relleno de la matriz
  assert.strictEqual(tituloCon({ 4: null }), '¿Aceptar sin prueba en vivo el AC 4, sin razón declarada?');
  assert.strictEqual(tituloCon({ 4: '(sin razón declarada)' }), '¿Aceptar sin prueba en vivo el AC 4, sin razón declarada?');
  for (const r of [{ 5: OTRA_CORRIDA }, { 7: larga }, { 4: null }]) assert.doesNotMatch(tituloCon(r), /imposible/);
});

// 🔴 Falla con: la razón al final del renglón, cortada por el largo del renglón («(por qué n…»).
test('OwnerWindow_WaiverManyReasons_EachLineStartsWithItsReason (T7) @story-8.237 @ac-7', () => {
  const razon = (n) => `razón ${n}: ${'la prueba depende de un servicio que esta máquina no tiene y que se prueba en otra corrida'.slice(0, 140)}`;
  const lista = excepciones({ 1: razon(1), 2: razon(2), 3: razon(3) });
  assert.strictEqual(tituloCon({ 1: razon(1), 2: razon(2), 3: razon(3) }), '¿Aceptar sin prueba en vivo los AC 1, 2 y 3, cada uno por la razón que declaró?');
  const q = oa.cuadroDe({ firma: 'runtime-waiver', que: ow.queDeLaExcepcion(lista), queHace: lista.map(ow.renglonDeLaExcepcion), archivos: [] });
  const cuadro = q.pregunta;
  // 8.275: dos renglones a la vista, cada uno empieza con su razón; el renglón entero, en el detalle
  for (const n of [1, 2]) assert.ok(cuadro.includes(`AC ${n}: por qué no se prueba en vivo: razón ${n}`), `AC ${n}: ${cuadro}`);
  for (const n of [1, 2, 3]) {
    assert.ok(razon(n).length <= 150, razon(n).length);
    assert.ok(q.detalle.some((l) => l.includes(`AC ${n}: por qué no se prueba en vivo: ${razon(n)}; lo cubre:`)), `AC ${n}: ${JSON.stringify(q.detalle)}`);
  }
});

// 🔴 Falla con: un cuadro que cambia entre el pedido y el click (la huella no coincidiría y el click no valdría), o un
// cuadro que no usa la razón declarada en la historia.
test('OwnerWindow_WaiverBox_SameQuestionAndPrintTwice (T8) @story-8.237 @ac-6 @ac-9', (t) => {
  const c = corrida(t, conRazones({ 2: OTRA_CORRIDA }));
  const cmd = sh`node ${MARKER} runtime-waiver ${c.ruta}`;
  const a = conFirma('runtime-waiver')(c, cmd);
  const b = conFirma('runtime-waiver')(c, cmd);
  assert.ok(!a.error, a.error);
  assert.strictEqual(tituloDe(a.pregunta), `¿Aceptar sin prueba en vivo el AC 2, porque «${OTRA_CORRIDA}»?`);
  assert.strictEqual(a.pregunta, b.pregunta);
  assert.strictEqual(a.sello, b.sello);
  // la aprobación dada sobre el cuadro del pedido vale contra el que se arma al validarla
  assert.ok(oa.traeElSello(`Te pido esto: ${a.pregunta}`, { sello: b.sello, destino: 'ses-a', pregunta: b.pregunta }));
});

// 🔴 Falla con: la ruta del guion metida en la huella (la misma firma pedida desde otro puesto daría otro código), o un
// guion en una carpeta con apóstrofo que el freno deja de reconocer.
test('OwnerWindow_ControlChangeBox_SamePrintWithFullOrRelativePath (T9) @story-8.237 @ac-1 @ac-5', (t) => {
  const c = corrida(t);
  const entries = "'[{\"path\":\"scripts/ci/x.sh\",\"blob\":\"0000000000000000000000000000000000000000\"}]'";
  const resto = `approve --root ${c.repo} --entries ${entries}`;
  const formas = [`bash scripts/ci/run-base-controls.sh ${resto}`, `bash /un/puesto/scripts/ci/run-base-controls.sh ${resto}`,
    `bash '/otro puesto/scripts/ci/run-base-controls.sh' ${resto}`, `bash 'C:\\Users\\Ana\\arnés\\scripts\\ci\\run-base-controls.sh' ${resto}`];
  const codigos = formas.map((cmd) => { const q = conFirma('control-change')(c, cmd); assert.ok(!q.error, `${cmd}: ${q.error}`); return q.sello.split('código ')[1]; });
  assert.deepStrictEqual(new Set(codigos).size, 1, codigos.join(' '));
  const obrien = `bash '/tmp/arnés de O'\\''Brien/scripts/ci/run-base-controls.sh' ${resto}`;
  assert.strictEqual((ow.canonicaDe(obrien) || {}).id, 'control-change', obrien);
});

const fuentes = require('../lib/signature-sources.js');
const SIN_QUE_HACE = PLAN.replace(/## Qué hace[\s\S]*?(?=## Archivos)/, '');
const SIN_LAS_DOS = SIN_QUE_HACE.replace(/## Archivos[\s\S]*?(?=## Pasos)/, '');
const LARGO_SIN_ARCHIVOS = PLAN.replace('Las preguntas de firma dicen qué se aprueba.', 'dos\ntres\ncuatro\ncinco').replace(/## Archivos[\s\S]*?(?=## Pasos)/, '');

// 🔴 Falla con: un plan sin las dos secciones que sólo nombra la primera (la sesión se entera de la otra en la vuelta siguiente).
test('SignatureQuestion_PlanMissingTwoSections_NamesBoth (T10) @story-8.237 @ac-10', () => {
  const s = fuentes.seccionesDelPlan(SIN_LAS_DOS);
  assert.match(s.error, /«## Qué hace»/);
  assert.match(s.error, /«## Archivos»/);
  assert.strictEqual(s.errores.length, 2, JSON.stringify(s.errores));
  assert.match(s.errores[0], /«## Qué hace»\. Agregala/);
  assert.match(s.errores[1], /«## Archivos»\. Agregala .*«- ruta»/);
});

// 🔴 Falla con: el largo de «Qué hace» dicho solo, sin la sección que falta.
test('SignatureQuestion_LongPlanWithoutFiles_SaysBoth (T11) @story-8.237 @ac-11', () => {
  const s = fuentes.seccionesDelPlan(LARGO_SIN_ARCHIVOS);
  assert.match(s.error, /tiene 5\. Dejala en 3/);
  assert.match(s.error, /«## Archivos»/);
  assert.strictEqual(s.errores.length, 2, JSON.stringify(s.errores));
});

// 🔴 Falla con: un plan completo que deja de dar su resumen y sus archivos.
test('SignatureQuestion_CompletePlan_AsBefore (T12) @story-8.237 @ac-13', () => {
  assert.deepStrictEqual(fuentes.seccionesDelPlan(PLAN), { queHace: ['Nombra a la coordinadora con un click.', 'Las preguntas de firma dicen qué se aprueba.'],
    archivos: ['scripts/lib/owner-window.js', 'scripts/lib/signatures.js'] });
  // una sola falta: el renglón de siempre
  assert.deepStrictEqual(fuentes.seccionesDelPlan(SIN_QUE_HACE).errores, [fuentes.seccionesDelPlan(SIN_QUE_HACE).error]);
});

// 🔴 Falla con: las dos faltas en un solo renglón, que el cuadro corta a 200 y deja la segunda a medias.
test('ApprovePlan_PlanWithoutTwoSections_BoxNamesBoth_DoesNotBlock (T13) @story-8.237 @ac-12', (t) => {
  for (const texto of [SIN_LAS_DOS, LARGO_SIN_ARCHIVOS]) {
    const c = corrida(t);
    fs.writeFileSync(path.join(c.estado, 'active', 'ses-a.json'), JSON.stringify({ sessionId: 'ses-a', storyId: '9.99', storyPath: c.ruta, repoPath: c.repo,
      startedAt: '2026-11-04T12:00:00Z', stepScheme: 2, stepsCompleted: ['validate-story', 'plan'], stepsPending: ['approve-plan', 'implement'] }));
    escribirPlan(c, texto);
    const q = cuadro(c, APRUEBA_PLAN, { firma: 'plan-approval' }).pregunta;
    // 8.275: las dos faltas juntas en un renglón corto a la vista; cada una entera, en el detalle
    assert.ok(q.includes(texto === SIN_LAS_DOS ? 'al plan le faltan las secciones «## Qué hace» y «## Archivos»: agregalas antes de pedir la firma'
      : 'el plan: su «## Qué hace» tiene 5 líneas (van hasta 3) y le falta «## Archivos»: corregilo antes de pedir la firma'), q);
    const d = cuadro(c, APRUEBA_PLAN, { firma: 'plan-approval' }).detalle;
    for (const e of fuentes.seccionesDelPlan(texto).errores) assert.ok(d.some((l) => l.includes(e)), `falta «${e}» entero en el detalle: ${JSON.stringify(d)}`);
    const r = ow.comprobarConElGuion({ palabras: ow.canonica(APRUEBA_PLAN), cwd: c.repo, sesion: 'ses-a', casa: c.casa });
    assert.ok(!(r && r.niega && /## Qué hace|## Archivos/.test(r.niega)), JSON.stringify(r));
  }
});

// 🔴 Falla con: la prueba a mano que no nombra todos sus criterios.
test('SignatureQuestion_PruebaAMano_NombraTodos', (t) => {
  const c = corrida(t, { criterios: [1, 4, 5, 8].map((n) => ({ n, texto: largo(n) })) });
  const q = conFirma('manual-test')(c, sh`node ${MARKER} mark-tested --acs 1,4,5,8`).pregunta;
  assert.strictEqual(lineaDeCriterios(q), 'Criterios: AC 1, 4, 5 y 8.', q);
});

// 🔴 Falla con: una prueba a mano sin historia en el marcador que muestra una línea de criterios sin dónde leerlos.
test('SignatureQuestion_PruebaAManoSinHistoria_ComoHoy', (t) => {
  const c = corrida(t);
  const marcador = path.join(c.estado, 'active', 'ses-a.json');
  const { storyPath, ...sinHistoria } = JSON.parse(fs.readFileSync(marcador, 'utf8'));
  fs.writeFileSync(marcador, JSON.stringify(sinHistoria));
  const q = conFirma('manual-test')(c, sh`node ${MARKER} mark-tested --acs 1,4`).pregunta;
  assert.doesNotMatch(q, /Criterios:/);
  assert.match(q, /Qué hace: /);
});

// 🔴 Falla con: una prueba a mano sin criterios que muestra una línea vacía.
test('SignatureQuestion_PruebaAManoSinAcs_ComoHoy', (t) => {
  const c = corrida(t);
  const q = conFirma('manual-test')(c, sh`node ${MARKER} mark-tested`).pregunta;
  assert.doesNotMatch(q, /Criterios:/);
  assert.match(q, /Qué hace: /);
});

// 🔴 Falla con: un informe o una nota rotos que la pregunta presenta como si no existieran.
test('SignatureQuestion_BrokenSource_SaysItCouldNotRead', (t) => {
  const c = corrida(t);
  fs.writeFileSync(path.join(c.runDir, 'findings.json'), '{ roto');
  const crit = conFirma('critical-waiver')(c, sh`node ${MARKER} waive-critical --rule SEC-C1 --file a.js --reason "x"`).pregunta;
  assert.match(crit, /Eximir una regla en un archivo: no pude leer el informe de hallazgos \(no se entiende.*Completo en: el informe de hallazgos de la ejecución\./);
  assert.doesNotMatch(crit, /no hay informe/);
  fs.mkdirSync(path.join(c.runDir, 'rethink'), { recursive: true });
  fs.writeFileSync(path.join(c.runDir, 'rethink', 'iter-2.json'), '{ roto');
  const vuelta = conFirma('extra-round')(c, sh`node ${PIPELINE} smart-reloop --iter 2 --extra-round`).pregunta;
  assert.match(vuelta, /Vuelta 2 de revisores: No pude leer el informe de hallazgos.* · Nota de la vuelta 2: no se entiende \(.*Completo en: la nota de la vuelta, en la carpeta de la ejecución\./);
  // un plan que es una carpeta: está, pero no se puede leer
  fs.mkdirSync(path.join(c.runDir, 'step-02-bmad-plan.md'));
  // no hay cuadro (T-2851), y el motivo no dice que falte
  const roto = cuadro(c, APRUEBA_PLAN, { firma: 'plan-approval' });
  assert.match(roto.error || '', /no pude leer el plan \(EISDIR\), así que no armo el cuadro/);
  assert.doesNotMatch(roto.error, /no está escrito/);
  // corregido, el mismo proceso arma el cuadro: el error de la lectura de antes no queda pegado
  fs.rmdirSync(path.join(c.runDir, 'step-02-bmad-plan.md'));
  escribirPlan(c);
  const sano = cuadro(c, APRUEBA_PLAN, { firma: 'plan-approval' });
  assert.ok(!sano.error, sano.error);
});

// 🔴 Falla con: una ruta larga que se come el motivo «(EISDIR)» o la ruta donde va el plan.
test('SignatureQuestion_PlanIlegibleRutaLarga_NotaVisible', (t) => {
  // unas 130 letras de temporal en cualquier máquina: la ruta del plan pasa el recorte y no llega a las 260 de Windows
  const largo = temporal(t, `sigq-${'r'.repeat(Math.max(1, 120 - os.tmpdir().length))}-`);
  // la temporal de Node: TMPDIR en Mac y Linux, TEMP y TMP en Windows
  for (const k of ['TMPDIR', 'TEMP', 'TMP']) {
    const antes = process.env[k];
    process.env[k] = largo;
    t.after(() => { if (antes === undefined) delete process.env[k]; else process.env[k] = antes; });
  }
  const c = corrida(t);
  fs.mkdirSync(path.join(c.runDir, 'step-02-bmad-plan.md'));
  const plan = path.join(c.runDir, 'step-02-bmad-plan.md');
  const motivo = cuadro(c, APRUEBA_PLAN, { firma: 'plan-approval' }).error || '';
  assert.ok(`no pude leer el plan en ${plan}`.length > 190, 'la ruta tiene que ser larga');
  assert.ok(motivo.includes('no pude leer el plan (EISDIR)') && motivo.includes(plan), motivo);
});

// 🔴 Falla con: un «si sale mal» igual para dos firmas que arriesgan cosas distintas.
test('Signatures_IfWrong_DistinctAcrossCovers (T38)', () => {
  const vistos = new Map();
  for (const s of sig.SIGNATURES) {
    const clave = s.covers.join(',');
    const otro = vistos.get(s.ifWrong);
    assert.ok(!otro || otro === clave, `«${s.ifWrong}» lo repiten ${s.id} y otra firma de distinto alcance (${otro})`);
    vistos.set(s.ifWrong, clave);
  }
  assert.ok(!('SI_SALE_MAL_ESCAPE' in sig), 'el texto común de los escapes desaparece');
  assert.ok(!fs.readFileSync(path.join(RAIZ, 'scripts', 'lib', 'signatures.js'), 'utf8').includes('SI_SALE_MAL_ESCAPE'));
});

// 🔴 Falla con: «Qué hace» armado con la cita de la sesión, o la cita antes de lo que sale de la fuente.
test('SignatureQuestion_SessionQuote_GoesLast (T39)', (t) => {
  const c = corrida(t);
  escribirPlan(c);
  const casos = [
    ['plan-approval', APRUEBA_PLAN, 'pido el click del dueño para el plan de la opción A'],
    ['critical-waiver', sh`node ${MARKER} waive-critical --rule SEC-C1 --file a.js --reason "lo cubre otra capa"`, 'lo cubre otra capa'],
    ['adhoc-lane', sh`node ${MARKER} adhoc set '{"reason":"arreglo el aviso roto de la noche"}'`, 'arreglo el aviso roto de la noche'],
  ];
  for (const [firma, cmd, cita] of casos) {
    const q = conFirma(firma)(c, cmd).pregunta;
    const que = q.slice(q.indexOf('Qué hace:'), q.indexOf('Si sale mal:'));
    assert.ok(!que.includes(cita), `${firma}: «Qué hace» no sale de la cita: ${q}`);
    assert.ok(posicion(q, `Cita de la sesión: «${cita}»`) > posicion(q, 'Si sale mal:'), q);
  }
});

// 🔴 Falla con: la ventana, el cuadro y la lista diciendo cosas distintas para la misma firma.
test('SignatureQuestion_WindowBoxAndList_SameText (T40)', (t) => {
  const c = corrida(t);
  escribirPlan(c);
  const q = cuadro(c, APRUEBA_PLAN, { firma: 'plan-approval' });
  assert.strictEqual(q.pregunta, `${q.texto} (${q.sello})`);
  const herramienta = { pid: 100, ppid: 1, inicio: 'Tue Nov 03 10:00:00 2026', comando: '/Applications/x/native-binary/claude --output-format stream-json --verbose' };
  const arbol = [{ pid: 1, ppid: 0, inicio: 'Mon Nov 02 08:00:00 2026', comando: '/sbin/launchd' }, herramienta,
    { pid: 200, ppid: 100, inicio: herramienta.inicio, comando: '/bin/bash /h/scripts/hooks/safety-guard-pre.sh' },
    { pid: 201, ppid: 200, inicio: herramienta.inicio, comando: 'node /h/scripts/lib/owner-window.js gate' }];
  const r = ow.decidir({ evento: { session_id: 'ses-a', tool_use_id: 'toolu_01', hook_event_name: 'PreToolUse', tool_name: 'Bash', permission_mode: 'default', tool_input: { command: APRUEBA_PLAN }, cwd: c.repo },
    // el árbol tiene la forma de Mac: se juzga con sus reglas en cualquier máquina
    arbol, plataforma: 'darwin', pid: 201, casa: c.casa, ahora: Date.parse('2026-11-04T12:30:00Z'), delegacion: () => ({ ok: false, motivo: 'sin delegación' }), clasificar: () => null, comprobar: () => null });
  assert.strictEqual(r.decision, 'ask', r.texto);
  assert.ok(r.texto.includes(q.texto), `la ventana no dice la pregunta del cuadro:\n${r.texto}\n${q.texto}`);
  assert.doesNotMatch(r.texto, /Detalle:/);
  // la lista de firmas pendientes rearma con cuadroPara: la misma pregunta
  const lista = require('../lib/signature-list.js');
  const fila = { firma: 'plan-approval', comando: APRUEBA_PLAN, destino: 'ses-a', cwd: c.repo };
  assert.strictEqual(lista.cuadroDeLaFila(fila, c.casa).pregunta, q.pregunta);
});

// 🔴 Falla con: el caso de la 8.205 que vuelve: «¿Aprobás aprobar…?», sin título y con la cita como único detalle.
test('SignatureQuestion_Case8205_IsDecidable (T41)', (t) => {
  const c = corrida(t, { story: '8.205', titulo: 'El click del dueño vale en sesiones sin foto' });
  const f = escribirPlan(c);
  const q = cuadro(c, sh`node ${MARKER} complete-step approve-plan --approved "pido el click del dueño para el plan de la opción A"`, { firma: 'plan-approval' }).pregunta;
  assert.doesNotMatch(q, /¿Aprobás aprobar/);
  // 8.275: el título si entra en el tope; «Completo en» en palabras, con la ruta en el detalle
  assert.match(q, /Historia 8\.205(, «El click del dueño vale en sesiones sin foto»)?, sesión ses-a\./);
  assert.match(q, /Qué hace: Nombra a la coordinadora con un click/);
  assert.ok(q.includes('Completo en: el plan, en la carpeta de la ejecución.'), q);
  assert.ok(cuadro(c, sh`node ${MARKER} complete-step approve-plan --approved "pido el click del dueño para el plan de la opción A"`, { firma: 'plan-approval' }).detalle.includes(`Completo en: ${f}`));
  assert.ok(q.indexOf('Cita de la sesión: «pido el click del dueño para el plan de la opción A»') > q.indexOf('Si sale mal:'), q);
});

// 🔴 Falla con: el caso de la 8.205 con el id de sesión que da la herramienta (36 letras, no `ses-a`): el sello lo lleva
// entero, la pregunta queda dos letras sobre el tope y el achique saca la cita. Con el id real, la cita entra, y lo que no
// entra (el título, la 2.ª línea de «Qué hace») sigue entero en el detalle.
test('SignatureQuestion_Case8205_RealSessionId_KeepsTheQuote (T41b)', (t) => {
  const SESION = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const c = corrida(t, { story: '8.205', titulo: 'El click del dueño vale en sesiones sin foto', sesion: SESION });
  escribirPlan(c);
  const r = cuadro(c, APRUEBA_PLAN, { firma: 'plan-approval' });
  const q = r.pregunta;
  assert.ok(q.length <= r.tope, `pasa el tope: ${q.length} de ${r.tope}: ${q}`);
  assert.strictEqual(r.pasaElTope, false);
  assert.ok(q.includes('Cita de la sesión: «pido el click del dueño para el plan de la opción A».'), q);
  assert.match(q, /Historia 8\.205(, «El click del dueño vale en sesiones sin foto»)?, sesión aaaaaaaa\./);
  assert.match(q, /Qué hace: Nombra a la coordinadora con un click/);
  // ninguna pieza se pierde: lo que no se ve, entero en el detalle
  if (!q.includes('«El click del dueño vale en sesiones sin foto»')) assert.ok(r.detalle.includes('Título: El click del dueño vale en sesiones sin foto'), JSON.stringify(r.detalle));
  if (!q.includes('Las preguntas de firma dicen qué se aprueba')) assert.ok(r.detalle.includes('Qué hace: Las preguntas de firma dicen qué se aprueba.'), JSON.stringify(r.detalle));
  assert.ok(r.detalle.some((l) => l.startsWith('Completo en: ') && l.endsWith('step-02-bmad-plan.md')), JSON.stringify(r.detalle));
  // el sello sigue con el id entero: el freno de las sesiones de fondo lo compara con el de la sesión
  assert.ok(q.endsWith(`(firma plan-approval · sesión ${SESION} · código ${r.sello.split('código ')[1]})`), q);
});

// 🔴 Falla con: una cita larga que no entra se lleva también «Completo en», aunque sobra lugar para él.
test('SignatureQuestion_RealSessionId_LongQuote_KeepsCompleteIn (T41c)', (t) => {
  const SESION = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const c = corrida(t, { story: '8.205', titulo: 'El click del dueño vale en sesiones sin foto', sesion: SESION });
  escribirPlan(c);
  // una sola oración de más de 100 letras: recortarla a su primera oración no la achica
  for (const cita of [
    'pido el click del dueño para el plan de la opción A, que deja la cita a la vista y manda la ruta entera al detalle',
    'pido el click del dueño para el plan de la opción A, que deja la cita a la vista, manda la ruta entera al detalle y no toca el sello',
  ]) {
    const r = cuadro(c, sh`node ${MARKER} complete-step approve-plan --approved "${cita}"`, { firma: 'plan-approval' });
    const q = r.pregunta;
    assert.ok(q.length <= r.tope, `pasa el tope: ${q.length} de ${r.tope}: ${q}`);
    // si la cita no entra, «Completo en» vuelve a la pregunta: alguna de las dos queda a la vista
    if (!q.includes('Cita de la sesión: «')) {
      assert.ok(q.includes('Completo en: el plan, en la carpeta de la ejecución.'), `ni la cita ni «Completo en» a la vista, con ${r.tope - q.length} letras libres: ${q}`);
      assert.ok(r.detalle.includes(`Cita: ${cita}`), JSON.stringify(r.detalle));
    }
    assert.match(q, /Si sale mal: /);
    assert.ok(r.detalle.some((l) => l.startsWith('Completo en: ') && l.endsWith('step-02-bmad-plan.md')), JSON.stringify(r.detalle));
  }
});

// 🔴 Falla con: un click que firma un plan distinto del que se mostró.
test('SignatureQuestion_SourceChangedAfterBox_ClickDoesNotCount (T43)', (t) => {
  const c = corrida(t);
  const f = escribirPlan(c);
  const antes = cuadro(c, APRUEBA_PLAN, { firma: 'plan-approval' });
  assert.strictEqual(cuadro(c, APRUEBA_PLAN, { firma: 'plan-approval' }).sello, antes.sello, 'la misma fuente da el mismo sello');
  fs.writeFileSync(f, PLAN.replace('Nombra a la coordinadora con un click.', 'Borra la frase de respaldo.'));
  const despues = cuadro(c, APRUEBA_PLAN, { firma: 'plan-approval' });
  assert.notStrictEqual(despues.sello, antes.sello, 'el plan cambió y el sello también');
  // un click dado al cuadro de antes, en la conversación de la sesión, no contesta el de después
  const ts = '2026-11-04T12:59:00.000Z';
  const ruta = path.join(c.casa, 'transcripcion.jsonl');
  fs.writeFileSync(ruta, [
    { type: 'assistant', timestamp: ts, message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name: 'AskUserQuestion', input: { questions: [{ question: antes.pregunta }] } }] } },
    { type: 'user', timestamp: ts, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'ok' }] },
      toolUseResult: { questions: [{ question: antes.pregunta, options: antes.opciones.map((label) => ({ label })) }], answers: { [antes.pregunta]: antes.opciones[0] } },
      permissionDecision: { decision: 'accept', source: 'user_temporary' } },
  ].map((r) => JSON.stringify(r)).join('\n') + '\n');
  const click = { tipo: 'click', sesion: 'ses-a', ts, tool_use_id: 'toolu_1', pregunta: antes.pregunta, respuesta: antes.opciones[0] };
  assert.strictEqual(oa.clickEnLaTranscripcion(ruta, click, { pregunta: antes.pregunta, opciones: antes.opciones }).ok, true, 'el click vale para lo que se mostró');
  const v = oa.clickEnLaTranscripcion(ruta, click, { pregunta: despues.pregunta, opciones: despues.opciones });
  assert.strictEqual(v.ok, false);
  assert.match(v.motivo, /no es la que armó el guion/);
  // por el camino de la firma: el click anotado en la sesión no vale, y el guion dice por qué con la frase del AC 38
  const ahora = Date.parse(ts) + 60000;
  oa.anotar(c.casa, { id: 'click-1', ...click });
  const r = oa.buscar({ casa: c.casa, sesion: 'ses-a', cuadro: despues, ahora, validar: () => ({ ok: true }) });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.motivo, oa.LO_MOSTRADO_CAMBIO);
  // y para el mismo cuadro de antes, el click sí se encuentra
  assert.strictEqual(oa.buscar({ casa: c.casa, sesion: 'ses-a', cuadro: antes, ahora, validar: () => ({ ok: true }) }).ok, true);
  // ídem con el diff de un control: otro contenido en la punta, otro sello y la misma frase
  const { c: cc, git } = repoDeControles(t, ['a=1\n', 'a=2\n']);
  const cmd = sh`bash ${CONTROLES} approve --root ${cc.repo} --file scripts/ci/ctl.sh`;
  const visto = conFirma('control-change')(cc, cmd);
  fs.writeFileSync(path.join(cc.repo, 'scripts', 'ci', 'ctl.sh'), 'a=3\n');
  git('commit', '-qam', 'a=3');
  const firmado = conFirma('control-change')(cc, cmd);
  assert.notStrictEqual(firmado.sello, visto.sello);
  oa.anotar(cc.casa, { id: 'click-2', tipo: 'click', sesion: 'ses-a', ts, tool_use_id: 'toolu_2', pregunta: visto.pregunta, respuesta: visto.opciones[0] });
  assert.strictEqual(oa.buscar({ casa: cc.casa, sesion: 'ses-a', cuadro: firmado, ahora, validar: () => ({ ok: true }) }).motivo, oa.LO_MOSTRADO_CAMBIO);
});

// 🔴 Falla con: un corte que no se ve: una línea larga o una lista de archivos que se cae sin aviso.
test('SignatureQuestion_LongFields_CutWithMark (T44)', () => {
  const larga = 'x'.repeat(300);
  const archivos = Array.from({ length: 14 }, (_, i) => `a${i}.js`);
  const r = oa.cuadroDe({ firma: 'save', destino: 'ses-a', que: 'guardar', queHace: [larga], archivos, siSaleMal: 'se revierte', huella: 'ab12cd34' });
  const q = r.pregunta;
  // 8.275: el corte dice «(sigue en el detalle)»; los archivos, en cantidad y zonas
  assert.match(q, /Qué hace: x+ \(sigue en el detalle\)\./);
  assert.ok(!q.includes('…'), q);
  // T-615: la zona sin los nombres en la pregunta; los nombres, en el detalle
  assert.ok(q.includes('Archivos: 14 archivos: 14 de código.'), q);
  assert.ok(r.detalle.includes('Archivos: 14 archivos: 14 de código (raíz)'), JSON.stringify(r.detalle));
});

/** La pregunta y su detalle juntos: el cuadro de un cambio de control manda al detalle lo que antes contaba en la pregunta. */
function conDetalle(r) { return [r.pregunta, ...(r.detalle || []).map((l) => `${l}.`)].join(' '); }

const pideControl = (c, base, ruta = 'scripts/ci/ctl.sh') => conFirma('control-change')(c, sh`bash ${CONTROLES} approve --root ${c.repo} --base ${base} --entries '${JSON.stringify([{ path: ruta, blob: 'x' }])}'`);

// 🔴 Falla con: armar el cuadro de un cambio de control con el diff vacío (la sesión soltó su puesto y la punta volvió a
//    la base): el dueño firmaría «+0 −0 líneas» a ciegas.
test('SignatureQuestion_ControlChange_EmptyDiff_NoBox (T45) @fix-T-227 @story-8.235 @ac-1', (t) => {
  const { c, git } = repoDeControles(t, ['a=1\n']);
  const sinCambio = pideControl(c, git('rev-parse', 'HEAD').stdout.trim());
  assert.ok(!sinCambio.pregunta, 'sin cuadro');
  assert.match(String(sinCambio.error), /^el cambio de control está vacío entre [0-9a-f]{12} y [0-9a-f]{12}: no hay nada que firmar\. Pedí la firma desde la carpeta donde está el cambio$/);
  // y el freno niega sin darle a la sesión un cuadro para mostrar
  const r = ow.negarSinVentana('sin ventana', ['control-change'], 'ses-a', sinCambio);
  assert.strictEqual(r.decision, 'deny');
  assert.ok(!r.cuadro, r.texto);
  // con --file, un commit que no toca el control tampoco trae nada que firmar
  fs.writeFileSync(path.join(c.repo, 'LEEME.md'), 'x\n');
  git('add', 'LEEME.md'); git('commit', '-qm', 'otro');
  const conArchivo = conFirma('control-change')(c, sh`bash ${CONTROLES} approve --root ${c.repo} --file scripts/ci/ctl.sh --rev HEAD`);
  assert.match(String(conArchivo.error), /está vacío/);
});

// 🔴 Falla con: tomar por vacío un cambio que suma 0 líneas pero trae diff (un cambio de modo, un renombre, el borrado
//    de un archivo vacío): se siguen firmando como hoy.
test('SignatureQuestion_ControlChange_ZeroLinesButDiff_StillAsks (T46) @fix-T-227 @story-8.235 @ac-2', (t) => {
  const casos = [
    ['modo', (c, git) => {
      fs.chmodSync(path.join(c.repo, 'scripts', 'ci', 'ctl.sh'), 0o755); git('add', 'scripts/ci/ctl.sh');
      // en Windows el disco no guarda el bit de ejecución y git no ve el cambio de modo: se anota en el índice
      if (process.platform === 'win32') git('update-index', '--cacheinfo', `100755,${git('rev-parse', ':scripts/ci/ctl.sh').stdout.trim()},scripts/ci/ctl.sh`);
    }, 'scripts/ci/ctl.sh'],
    ['renombre', (c, git) => git('mv', 'scripts/ci/ctl.sh', 'scripts/ci/otro.sh'), 'scripts/ci/otro.sh'],
    ['borrado de un vacío', (c, git) => git('rm', '-q', 'scripts/ci/vacio.sh'), 'scripts/ci/vacio.sh'],
  ];
  for (const [nombre, cambio, ruta] of casos) {
    const { c, git } = repoDeControles(t, ['a=1\n']);
    // el archivo vacío entra en un commit propio: repoDeControles usa el contenido como mensaje
    if (nombre === 'borrado de un vacío') { fs.writeFileSync(path.join(c.repo, 'scripts', 'ci', 'vacio.sh'), ''); git('add', 'scripts'); git('commit', '-qm', 'vacío'); }
    const base = git('rev-parse', 'HEAD').stdout.trim();
    cambio(c, git);
    git('commit', '-qm', nombre);
    const q = pideControl(c, base, ruta);
    assert.ok(!q.error, `${nombre}: ${q.error}`);
    // el renombre se ve como el archivo nuevo (git sin detectar renombres): +1; los otros dos suman 0 líneas
    assert.match(conDetalle(q), nombre === 'renombre' ? /Qué hace: Cambia 1 archivo\(s\) de control: \+1 −0 líneas\./ : /Qué hace: Cambia 1 archivo\(s\) de control: \+0 −0 líneas\./, nombre);
  }
});

// 🔴 Falla con: que la negativa del cambio vacío alcance a un cambio con líneas.
test('SignatureQuestion_ControlChange_WithLines_AsToday (T47) @fix-T-227 @story-8.235 @ac-3', (t) => {
  const { c, git } = repoDeControles(t, ['a=1\n', 'a=1\nb=2\n']);
  const q = pideControl(c, git('rev-parse', 'HEAD~1').stdout.trim());
  assert.ok(!q.error, q.error);
  assert.match(conDetalle(q), /Qué hace: Cambia 1 archivo\(s\) de control: \+1 −0 líneas\./);
});

// 🔴 Falla con: un cuadro de cambio de control que no empieza por qué cambia, por qué y su riesgo, que deja en la pregunta
//    la sesión, los conteos o el «si sale mal» genérico, o cuya huella no cambia cuando cambia la explicación.
test('SignatureQuestion_ControlChange_ExplainedFirst_RestInTheDetail', (t) => {
  const { c, git } = repoDeControles(t, ['a=1\n']);
  const base = git('rev-parse', 'HEAD').stdout.trim();
  fs.writeFileSync(path.join(c.repo, 'scripts', 'ci', 'ctl.sh'), 'a=1\nb=2\n');
  git('add', 'scripts');
  const mensaje = (riesgo) => ['ctl: deja pasar b', '', 'Cambia-control: el control deja de frenar b=2 y sigue frenando a=0', 'Por-que: b=2 frenaba una prueba legítima', `Riesgo: ${riesgo}`].join('\n');
  git('commit', '-qm', mensaje('un b=2 de verdad roto pasa sin aviso'));
  const q = pideControl(c, base);
  assert.ok(!q.error, q.error);
  assert.ok(q.pregunta.startsWith('¿Aprobar un cambio de los controles del repo? Qué cambia: el control deja de frenar b=2 y sigue frenando a=0. Por qué: b=2 frenaba una prueba legítima. Riesgo: un b=2 de verdad roto pasa sin aviso.'), q.pregunta);
  for (const sobra of ['Sesión ', 'Archivos:', 'Completo en', 'Si sale mal', 'Qué hace:']) assert.ok(!q.texto.includes(sobra), `${sobra}: ${q.pregunta}`);
  assert.ok(q.pregunta.endsWith(`(${q.sello})`), q.pregunta);
  const detalle = q.detalle.join('\n');
  for (const va of ['Sesión: ses-a', 'Qué hace: Cambia 1 archivo(s) de control: +1 −0 líneas', 'Archivos: 1 archivo: de código (ctl)', 'Completo en: ', 'Si sale mal: ']) assert.ok(detalle.includes(va), `${va}: ${detalle}`);
  // otra explicación es otra pregunta: el click dado sobre la primera no vale para la segunda
  git('commit', '-q', '--amend', '-m', mensaje('ninguno'));
  const otra = pideControl(c, base);
  assert.notStrictEqual(otra.sello, q.sello);
  assert.match(otra.pregunta, /Riesgo: ninguno\./);
});

// 🔴 Falla con: un renglón partido en el commit («Por-que: … Ahora» y la oración sigue abajo) que llega al cuadro cortado a
//    mitad de oración. El cuadro lleva el renglón entero: lo que sigue hasta el renglón en blanco o la próxima clave
test('SignatureQuestion_ControlChange_WrappedExplanation_Whole', (t) => {
  const { c, git } = repoDeControles(t, ['a=1\n']);
  const base = git('rev-parse', 'HEAD').stdout.trim();
  fs.writeFileSync(path.join(c.repo, 'scripts', 'ci', 'ctl.sh'), 'a=1\nb=2\n');
  git('add', 'scripts');
  git('commit', '-qm', ['ctl: deja pasar b', '', 'Cambia-control: el control deja de frenar b=2',
    'Por-que: cada corrida lanzaba muchos procesos. Ahora', 'se saltean los que no tenían nada que hacer.',
    'Riesgo: bajo. Cada atajo pregunta lo mismo (que el archivo exista, también como', 'enlace) y sale igual.',
    '', 'Co-Authored-By: alguien <a@example.com>'].join('\n'));
  const q = pideControl(c, base);
  assert.ok(!q.error, q.error);
  assert.match(q.pregunta, /Por qué: cada corrida lanzaba muchos procesos\. Ahora se saltean los que no tenían nada que hacer\. Riesgo: bajo\. Cada atajo pregunta lo mismo \(que el archivo exista, también como enlace\) y sale igual\./);
  assert.ok(!q.pregunta.includes('Co-Authored-By'), q.pregunta);
});

// 🔴 Falla con: el separador entre commits leído como comienzo del siguiente. Un mensaje sin salto final (los commits de
//    la web o de la API) deja el separador pegado a su último renglón: el valor se cerraba antes de él y perdía ese
//    renglón, o se le pegaba el asunto del commit siguiente. También: «Por-que:» solo con el texto abajo, y un renglón
//    que sigue y empieza con «palabra:» (una dirección, «Nota:»), que cortaban el valor
test('SignatureQuestion_ControlChange_WrappedExplanation_AcrossCommits', (t) => {
  const { c, git } = repoDeControles(t, ['a=1\n']);
  const base = git('rev-parse', 'HEAD').stdout.trim();
  const commitSinSalto = (texto) => {
    const arbol = git('write-tree').stdout.trim();
    const sha = spawnSync('git', ['-C', c.repo, '-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit-tree', arbol, '-p', 'HEAD'],
      { input: texto, encoding: 'utf8' }).stdout.trim();
    git('update-ref', 'HEAD', sha);
  };
  fs.writeFileSync(path.join(c.repo, 'scripts', 'ci', 'ctl.sh'), 'a=1\nb=2\n');
  git('add', 'scripts');
  commitSinSalto(['ctl: deja pasar b', '', 'Cambia-control: el control deja de frenar b=2', 'Por-que:', 'lo pide el informe en',
    'https://example.com/x y nada más', 'Riesgo: bajo, cada atajo pregunta lo mismo y', 'sale igual.'].join('\n'));
  fs.writeFileSync(path.join(c.repo, 'scripts', 'ci', 'ctl.sh'), 'a=1\nb=3\n');
  git('add', 'scripts');
  commitSinSalto('Merge pull request 12 from x/y\n\nNota: nada que ver');
  const q = pideControl(c, base);
  assert.ok(!q.error, q.error);
  assert.match(q.pregunta, /Por qué: lo pide el informe en https:\/\/example\.com\/x y nada más\. Riesgo: bajo, cada atajo pregunta lo mismo y sale igual\./);
  assert.ok(!q.pregunta.includes('Merge pull request'), q.pregunta);
});

// 🔴 Falla con: la firma por --entries sin --base (la que da el banco de la base) que lee sólo el commit de la punta, y
//    dice «el cambio no explica qué hace» aunque los commits de la rama lo explican. Lee los de la rama desde donde salió
//    de main, sin los que trajo al mezclar main (T-976)
test('SignatureQuestion_ControlChange_EntriesWithoutBase_ReadsTheBranch (T-976)', (t) => {
  const { c, git } = repoDeControles(t, ['a=1\n']);
  git('branch', '-M', 'main');
  git('checkout', '-qb', 'trabajo');
  fs.writeFileSync(path.join(c.repo, 'scripts', 'ci', 'ctl.sh'), 'a=1\nb=2\n');
  git('commit', '-qam', ['ctl: deja pasar b', '', 'Cambia-control: el control deja de frenar b=2', 'Por-que: b=2 frenaba una prueba legítima', 'Riesgo: bajo'].join('\n'));
  // la rama mezcla un commit que explica otra cosa y que el main de esta copia todavía no tiene (el remoto avanzó): no
  // es de la rama, y sin --first-parent el cuadro lo mostraría
  git('checkout', '-q', '--detach', 'main');
  fs.writeFileSync(path.join(c.repo, 'LEEME.md'), 'x\n');
  git('add', 'LEEME.md');
  git('commit', '-qm', ['otra cosa', '', 'Cambia-control: lo de main', 'Por-que: otro pedido', 'Riesgo: ALTO'].join('\n'));
  const deMain = git('rev-parse', 'HEAD').stdout.trim();
  git('checkout', '-q', 'trabajo');
  git('merge', '-q', '--no-edit', deMain);
  fs.writeFileSync(path.join(c.repo, 'otro.txt'), 'y\n');
  git('add', 'otro.txt');
  git('commit', '-qm', 'docs: sin explicación');
  const entradas = JSON.stringify([{ path: 'scripts/ci/ctl.sh', blob: git('rev-parse', 'HEAD:scripts/ci/ctl.sh').stdout.trim() }]);
  const q = conFirma('control-change')(c, sh`bash ${CONTROLES} approve --root ${c.repo} --out .tycon/control-changes/ --entries '${entradas}'`);
  assert.ok(!q.error, q.error);
  assert.ok(q.pregunta.startsWith('¿Aprobar un cambio de los controles del repo? Qué cambia: el control deja de frenar b=2. Por qué: b=2 frenaba una prueba legítima. Riesgo: bajo.'), q.pregunta);
  assert.ok(!q.pregunta.includes('lo de main') && !q.pregunta.includes('ALTO'), q.pregunta);
  // una rama salida de dev que mezcla main: los commits de dev que no son de la rama tampoco entran (se dejan afuera
  // todas las ramas compartidas, no una sola)
  const base = git('merge-base', 'main', 'trabajo').stdout.trim();
  // main ya avanzó (y su rama de dev la mezcla): la base de main y la de dev no se pueden ordenar
  git('branch', '-f', 'main', deMain);
  git('checkout', '-qb', 'dev', base);
  fs.writeFileSync(path.join(c.repo, 'dev.txt'), 'd\n');
  git('add', 'dev.txt');
  git('commit', '-qm', ['de dev', '', 'Cambia-control: lo de dev', 'Por-que: otro pedido de dev', 'Riesgo: ALTO en dev'].join('\n'));
  git('checkout', '-qb', 'desde-dev');
  fs.writeFileSync(path.join(c.repo, 'scripts', 'ci', 'ctl.sh'), 'a=1\nc=3\n');
  git('commit', '-qam', ['ctl: deja pasar c', '', 'Cambia-control: el control deja de frenar c=3', 'Por-que: lo pide la rama de dev', 'Riesgo: bajo'].join('\n'));
  git('merge', '-q', '--no-edit', 'main');
  const deDev = conFirma('control-change')(c, sh`bash ${CONTROLES} approve --root ${c.repo} --entries '${entradas}'`);
  assert.match(deDev.pregunta, /Qué cambia: el control deja de frenar c=3\./, deDev.pregunta);
  assert.ok(!deDev.pregunta.includes('lo de dev') && !deDev.pregunta.includes('ALTO'), deDev.pregunta);
  git('checkout', '-q', 'trabajo');
  // en main mismo no hay rama: lee el commit de la punta, como antes, aunque dev esté atrasada
  git('checkout', '-q', 'main');
  git('merge', '-q', '--ff-only', deMain);
  git('branch', '-f', 'dev', base);
  const enMain = conFirma('control-change')(c, sh`bash ${CONTROLES} approve --root ${c.repo} --entries '${JSON.stringify([{ path: 'LEEME.md', blob: 'x' }])}'`);
  assert.match(enMain.pregunta, /Qué cambia: lo de main\./);
});

// 🔴 Falla con: un cuadro que rellena con texto genérico cuando el cambio no explica qué hace.
test('SignatureQuestion_ControlChange_NotExplained_SaysSo', (t) => {
  const { c, git } = repoDeControles(t, ['a=1\n', 'a=1\nb=2\n']);
  const q = pideControl(c, git('rev-parse', 'HEAD~1').stdout.trim());
  assert.match(q.texto, /^¿Aprobar un cambio de los controles del repo\? El cambio no explica qué hace, por qué ni su riesgo/);
  assert.ok(!q.texto.includes('Si sale mal'), q.texto);
  // una explicación a medias dice lo que falta
  fs.writeFileSync(path.join(c.repo, 'scripts', 'ci', 'ctl.sh'), 'a=1\nb=3\n');
  git('commit', '-qam', 'ctl\n\nCambia-control: b pasa a 3');
  const medias = pideControl(c, git('rev-parse', 'HEAD~1').stdout.trim());
  assert.match(medias.texto, /Qué cambia: b pasa a 3\. Por qué: el cambio no lo dice\. Riesgo: el cambio no lo dice\./);
  // letras que no se ven no llegan al cuadro, y un valor sin letras no cuenta como dicho
  fs.writeFileSync(path.join(c.repo, 'scripts', 'ci', 'ctl.sh'), 'a=1\nb=4\n');
  git('commit', '-qam', 'ctl\n\nCambia-control: ajusta un log ‮.etiruces al acaS\nPor-que: ...\nRiesgo: \u001b[2Kninguno');
  const raras = pideControl(c, git('rev-parse', 'HEAD~1').stdout.trim());
  assert.ok(!/[‮\u001b]/.test(raras.pregunta), JSON.stringify(raras.pregunta));
  assert.match(raras.texto, /Qué cambia: \(lo escrito trae letras que no se ven: no se muestra\)\. Por qué: el cambio no lo dice\. Riesgo: \(lo escrito trae/);
});

// ── el cuadro de un cambio de control: lo que se ve es lo que se aprueba ─────────────────────────────────────────────

/** Un repo con `rutas` como archivos de control: una base y un commit que los cambia a todos. */
// `fijas`: archivos que están desde la base y no cambian. `config`: claves de git del repo, puestas antes del primer commit
function repoConArchivos(t, rutas, { fijas = [], config = [] } = {}) {
  const c = corrida(t);
  const fecha = '2026-11-04T12:00:00Z';
  const git = (...a) => spawnSync('git', ['-C', c.repo, '-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'maintenance.auto=false', ...a],
    { encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: fecha, GIT_COMMITTER_DATE: fecha } });
  const escribir = (texto, lista = rutas) => { for (const r of lista) { fs.mkdirSync(path.dirname(path.join(c.repo, r)), { recursive: true }); fs.writeFileSync(path.join(c.repo, r), texto); } };
  git('init', '-q');
  // en Windows, git no guarda una ruta de más de 260 letras sin esta clave; fuera de Windows no hace nada
  for (const [k, v] of [['core.longpaths', 'true'], ...config]) git('config', k, v);
  escribir('a=1\n'); escribir('fija\n', fijas); git('add', '.'); git('commit', '-qm', 'base');
  const base = git('rev-parse', 'HEAD').stdout.trim();
  escribir('a=1\nb=2\n'); git('add', '.'); git('commit', '-qm', 'cambio');
  const entradas = (lista = rutas) => JSON.stringify(lista.map((p) => ({ path: p, blob: git('rev-parse', `HEAD:${p}`).stdout.trim() })));
  const comando = (lista, extra = '') => sh`bash ${CONTROLES} approve --root ${c.repo} --base ${base}${extra} --entries '${lista}'`;
  return { c, git, base, entradas, comando };
}
const archivosDe = (q) => (q.match(/Archivos: ([^]*?)\. (?:Completo en|Si sale mal)/) || [])[1];

// 🔴 Falla con: un cuadro que no nombra todas las rutas que se firman, o que no dice cuántas son.
test('8.176-Cuadro_NombraTodasLasRutas (T1) @story-8.176 @ac-1', (t) => {
  // 8.275 (D1, reemplaza este AC): el cuadro cuenta los archivos y dice sus zonas; ninguna ruta, ni en el detalle
  const rutas = ['scripts/ci/a.sh', 'scripts/ci/b.sh', 'scripts/lib/c.js'];
  const { c, entradas, comando } = repoConArchivos(t, rutas);
  const r = conFirma('control-change')(c, comando(entradas()));
  assert.match(conDetalle(r), /Qué hace: Cambia 3 archivo\(s\) de control: \+3 −0 líneas\./);
  assert.strictEqual(archivosDe(conDetalle(r)), '3 archivos: 3 de código (a, b y c)', r.pregunta);
  for (const x of rutas) assert.ok(!r.pregunta.includes(x) && !r.detalle.some((l) => l.includes(x)), x);
  const uno = conFirma('control-change')(c, sh`bash ${CONTROLES} approve --root ${c.repo} --file scripts/ci/b.sh --rev HEAD`);
  assert.match(conDetalle(uno), /Qué hace: Cambia 1 archivo\(s\) de control: \+1 −0 líneas\./);
  assert.strictEqual(archivosDe(conDetalle(uno)), '1 archivo: de código (b)', uno.pregunta);
  assert.ok(!uno.detalle.some((l) => l.includes('scripts/ci/b.sh')), JSON.stringify(uno.detalle));
});

// 🔴 Falla con: una ruta cortada con «…» en el cuadro, o un conteo que no cuenta todos los archivos.
test('8.176-Cuadro_MuchasRutas_NingunaCortada (T2) @story-8.176 @ac-2', (t) => {
  const cortas = Array.from({ length: 12 }, (_, i) => `scripts/ci/c${String(i).padStart(2, '0')}.sh`);
  const largas = [`scripts/ci/${'x'.repeat(120)}/${'y'.repeat(100)}.sh`, `scripts/lib/${'z'.repeat(110)}/${'w'.repeat(110)}.js`];
  const rutas = [...cortas.slice(0, 5), largas[0], ...cortas.slice(5), largas[1]];
  const { c, entradas, comando } = repoConArchivos(t, rutas);
  const q = conDetalle(conFirma('control-change')(c, comando(entradas())));
  const vistos = archivosDe(q);
  assert.ok(vistos && !q.includes('…'), q);
  assert.ok(vistos.startsWith('14 archivos: 14 de código ('), q);
  // sin --base, «Completo en» dice el repo por su nombre
  const sinBase = conFirma('control-change')(c, sh`bash ${CONTROLES} approve --root ${c.repo} --entries '${entradas()}'`);
  assert.ok(!sinBase.pregunta.includes('…'), sinBase.pregunta);
  assert.ok(sinBase.detalle.includes(`Completo en: ${c.repo}`), JSON.stringify(sinBase.detalle));
  // el plan usa el mismo cuadro: cuenta todos, también los de rutas largas
  const plan = oa.cuadroDe({ firma: 'plan-approval', destino: 'ses-a', que: 'aprobar el plan', queHace: ['uno'], archivos: ['scripts/a.js', largas[0], 'scripts/b.js'], siSaleMal: 'se revierte', huella: 'ab12cd34' });
  // T-615: la pregunta cuenta las zonas sin nombres; en el detalle, un nombre de más de 40 letras no se nombra: se cuenta
  assert.ok(plan.pregunta.includes('Archivos: 3 archivos: 3 de código.'), plan.pregunta);
  assert.ok(plan.detalle.includes('Archivos: 3 archivos: 3 de código (scripts y 1 carpeta más)'), JSON.stringify(plan.detalle));
  // «Completo en» sin palabras no va en la pregunta (sería un nombre de archivo): la ruta entera, en el detalle
  const completoLargo = oa.cuadroDe({ firma: 'plan-approval', destino: 'ses-a', que: 'aprobar el plan', queHace: ['uno'], completo: `/r/${'c'.repeat(400)}`, siSaleMal: 'se revierte', huella: 'ab12cd34' });
  assert.ok(!completoLargo.pregunta.includes('…') && !completoLargo.pregunta.includes('Completo en'), completoLargo.pregunta);
  assert.ok(completoLargo.detalle.includes(`Completo en: /r/${'c'.repeat(400)}`), JSON.stringify(completoLargo.detalle));
});

// 🔴 Falla con: un cuadro que cambia según quién lo pide, desde dónde o cuándo: el click de la coordinadora no valdría
//    para el comando que corre la sesión.
test('8.176-Cuadro_MismoComandoMismaPregunta (T3) @story-8.176 @ac-3', (t) => {
  const { c, entradas, comando } = repoConArchivos(t, ['scripts/ci/a.sh', 'scripts/ci/b.sh']);
  const desde = (cmd, sesion, cwd) => ow.cuadroPara({ firma: 'control-change', comando: cmd, palabras: ow.canonica(cmd), destino: 'ses-a', sesion, cwd, casa: c.casa });
  const propia = desde(comando(entradas()), 'ses-a', c.repo);
  const ajena = desde(comando(entradas(), ' --for-session ses-a'), 'ses-coord', os.tmpdir());
  const despues = desde(comando(entradas()), 'ses-a', c.repo);
  assert.ok(propia.pregunta, propia.error);
  assert.strictEqual(ajena.pregunta, propia.pregunta);
  assert.strictEqual(ajena.sello, propia.sello);
  assert.strictEqual(despues.pregunta, propia.pregunta);
});

// ── el click de la persona, de punta a punta ─────────────────────────────────────────────────────────────────────────

const AHORA = Date.parse('2026-11-07T21:00:00Z');
const INICIO = 'Sat Nov  7 18:00:00 2026';
const HERRAMIENTA = { pid: 100, ppid: 1, inicio: INICIO, comando: '/Applications/x/native-binary/claude --output-format stream-json --verbose' };
const ARRANQUE = [{ pid: 1, ppid: 0, inicio: 'Sat Nov  7 08:00:00 2026', comando: '/sbin/launchd' }];
const arbolDelFreno = () => [...ARRANQUE, HERRAMIENTA,
  { pid: 200, ppid: 100, inicio: INICIO, comando: '/bin/bash /h/scripts/hooks/safety-guard-pre.sh' },
  { pid: 201, ppid: 200, inicio: INICIO, comando: 'node /h/scripts/lib/owner-window.js gate' }];
// la consola con la envoltura medida de la herramienta (owner-window.test.js `envolver`), y el guion
const arbolDelGuion = (casa, cmd) => [...ARRANQUE, HERRAMIENTA,
  { pid: 300, ppid: 100, inicio: INICIO, comando: `/bin/zsh -c source ${casa}/.claude/shell-snapshots/snapshot-zsh-1793030721191-z5n7vi.sh 2>/dev/null || true`
    + ' && setopt NO_EXTENDED_GLOB NO_BARE_GLOB_QUAL 2>/dev/null || true'
    + " && { \\builtin unalias -- 'unsetenv'; \\builtin unset -f -- 'unsetenv'; } >/dev/null 2>&1 || true"
    + ` && eval '${cmd.replace(/'/g, `'"'"'`)}' < /dev/null && pwd -P >| /tmp/claude-b725-cwd` },
  { pid: 301, ppid: 300, inicio: INICIO, comando: cmd }];
const { APPROVERS } = require('../lib/approver.js');
const DS = require('../lib/delegated-signing.js');
const HUELLA = 'a1b2c3d4e5f60718';
const PERFIL = { relay_session: 'coordinadora', delegated_signing: ['plan-approval', 'extra-round', 'refresh-after-main'], owner_only: ['control-change'], delegated_machines: [{ id: HUELLA, label: 'Mac de prueba' }] };
const delegacionReal = (o) => DS.delegaSinVentana({ ...o, perfil: () => PERFIL, huella: () => ({ huella: HUELLA }) });
// el click lo valida el gancho de la herramienta; acá, la aprobación anotada y su búsqueda de verdad
const aprobaciones = { buscar: (o) => oa.buscar({ ...o, validar: () => ({ ok: true }) }), consumir: oa.consumir, devolver: oa.devolver, coordinadoraConfirmada: () => null };
const pedirControl = (c, cmd, { sesion = 'ses-coord', modo, comprobar = () => null } = {}) => ow.decidir({
  evento: { session_id: sesion, tool_use_id: 'toolu_01', hook_event_name: 'PreToolUse', tool_name: 'Bash', permission_mode: 'default', tool_input: { command: cmd }, cwd: c.repo, ...(modo ? { permission_mode: modo } : {}) },
  // el árbol tiene la forma de Mac: se juzga con sus reglas en cualquier máquina
  escapes: [], arbol: arbolDelFreno(), plataforma: 'darwin', pid: 201, casa: c.casa, ahora: AHORA, delegacion: delegacionReal, clasificar: () => null,
  ...(comprobar ? { comprobar } : {}), aprobador: () => APPROVERS.maintainers, aprobaciones });
const anotarClick = (c, sesion) => oa.anotar(c.casa, { tipo: 'click', sesion, ts: new Date(AHORA - 60000).toISOString(), tool_use_id: 'toolu_1', herramienta: { pid: 100, inicio: INICIO } });

// 🔴 Falla con: un cambio de control firmado por delegación, o sin el click de la persona; o un click que el registro
//    anota como de otra vía.
test('8.176-Coordinadora_SinClickNoFirma_ConClickEsDeLaPersona (T7) @story-8.176 @ac-6', (t) => {
  const { c, entradas, comando } = repoConArchivos(t, ['scripts/ci/a.sh']);
  const cmd = comando(entradas(), ' --for-session ses-a');
  const argv = ow.canonica(cmd);
  // en una pestaña común la firma va a la ventana de permiso, como siempre (en otra casa: deja su pedido vigente)
  const comun = repoConArchivos(t, ['scripts/ci/a.sh']);
  assert.strictEqual(pedirControl(comun.c, comun.comando(comun.entradas(), ' --for-session ses-a')).decision, 'ask');
  // sin permisos o de fondo, que es donde se lee el click: sin él no firma, ni por la delegación (owner_only)
  const sinClick = pedirControl(c, cmd, { modo: 'bypassPermissions' });
  assert.strictEqual(sinClick.decision, 'deny', sinClick.texto);
  assert.notStrictEqual(sinClick.via, 'delegacion');
  // el árbol del guion también es de Mac: se juzga con sus reglas
  const exigir = () => ow.exigir({ firma: 'control-change', argv, pid: 301, arbol: arbolDelGuion(c.casa, cmd), plataforma: 'darwin', casa: c.casa, ahora: AHORA + 60000, propia: 'ses-coord' });
  const sinPedido = exigir();
  assert.strictEqual(sinPedido.codigo, 1);
  assert.match(sinPedido.motivo, /no hay un pedido vigente de la ventana para este comando/);
  // con el click de la persona en esa pestaña: es suyo, y el registro lo dice
  anotarClick(c, 'ses-coord');
  const conClick = pedirControl(c, cmd, { modo: 'bypassPermissions' });
  assert.deepStrictEqual([conClick.decision, conClick.via], ['allow', 'click'], conClick.texto);
  const e = exigir();
  assert.strictEqual(e.codigo, 0, e.motivo);
  assert.strictEqual(e.via, 'click');
  const firmado = require('../lib/signature-log.js').firmas(c.estado).firmas.map((f) => f.renglon).filter((x) => x.name === 'control-change-signed');
  assert.deepStrictEqual(firmado.map((x) => x.via), ['click']);
  // la constancia que escribe el guion con esa firma es del dueño, sin vía
  assert.strictEqual(DS.signerOf(e), 'dueño');
});

// ── sin cuadro: una ruta que falsea lo que se ve ─────────────────────────────────────────────────────────────────────

// 🔴 Falla con: un cuadro armado con rutas que se ven distintas de las que se firman («, y 0 más» parece el fin de la
//    lista), o el «el comando: …» cortado cuando --entries no se lee; o una negativa que ofrece firmar igual.
test('8.176-Cuadro_RutaQueFalsea_SinCuadro (T10) @story-8.176 @ac-9', (t) => {
  const { c, base, entradas } = repoConArchivos(t, ['scripts/ci/a.sh']);
  const buena = JSON.parse(entradas())[0];
  const conRuta = (p) => JSON.stringify([{ path: p, blob: buena.blob }]);
  const con = (n) => `scripts/ci/a${String.fromCodePoint(n)}b.sh`;
  const casos = [
    ['coma', conRuta('scripts/ci/a.sh, y 0 más'), /«, »/],
    ['de dirección', conRuta(con(0x202e)), /uno que no se ve/],
    ['de ancho cero', conRuta(con(0x200b)), /uno que no se ve/],
    ['guion blando', conRuta(con(0x00ad)), /uno que no se ve/],
    ['marca de orden', conRuta(con(0xfeff)), /uno que no se ve/],
    ['relleno', conRuta(con(0x3164)), /uno que no se ve/],
    ['braille en blanco', conRuta(con(0x2800)), /uno que no se ve/],
    ['selector de variante', conRuta(con(0xfe0f)), /uno que no se ve/],
    ['carpeta', JSON.stringify([{ path: 'scripts/ci', blob: buena.blob }]), /alguna de sus rutas es una carpeta/],
    ['comodín', JSON.stringify([{ path: 'scripts/ci/*', blob: buena.blob }]), /está vacío/],
    ['ruta mágica de git', JSON.stringify([{ path: ':(glob)scripts/**', blob: buena.blob }]), /está vacío/],
    ['salto de línea', conRuta('scripts/ci/a.sh\nscripts/ci/otra.sh'), /salto de línea, un carácter de control o uno que no se ve/],
    ['carácter de control', conRuta('scripts/ci/a\u001b[2K.sh'), /salto de línea, un carácter de control o uno que no se ve/],
    ['separador de renglón', conRuta('scripts/ci/a .sh'), /salto de línea, un carácter de control o uno que no se ve/],
    ['espacios seguidos', conRuta('scripts/ci/a  b.sh'), /espacios/],
    ['espacio en la punta', conRuta(' scripts/ci/a.sh'), /espacios/],
    ['espacio que no es el común', conRuta('scripts/ci/a b.sh'), /espacios/],
    ['repetida', JSON.stringify([buena, buena]), /dos veces/],
    ['sin ruta', JSON.stringify([buena, { blob: buena.blob }]), /no trae ruta/],
    ['JSON roto', '[{"path":"scripts/ci/a.sh",', /no es JSON/],
    ['no es una lista', JSON.stringify(buena), /no es una lista/],
    ['lista vacía', '[]', /no es una lista/],
  ];
  for (const [nombre, lista, motivo] of casos) {
    const cmd = sh`bash ${CONTROLES} approve --root ${c.repo} --base ${base} --entries '${lista.replace(/'/g, "'\\''")}'`;
    const q = conFirma('control-change')(c, cmd);
    assert.ok(!q.pregunta, `${nombre}: armó el cuadro: ${q.pregunta}`);
    assert.match(String(q.error), motivo, nombre);
    assert.doesNotMatch(String(q.error), /el comando:/, nombre);
    // la negativa dice el motivo y la salida por pending, sin cuadro ni el --entries pedido; de fondo, con la
    // coordinadora y sin ella
    for (const [como, r] of [['en la pestaña', ow.negarSinVentana(`sin ventana; ${q.error}`, ['control-change'], 'ses-a', q)],
      ['de fondo', ow.negarSinVentana(`de fondo; ${q.error}`, ['control-change'], 'ses-a', q, true)],
      ['con la coordinadora', ow.negarSinVentana(`de fondo; ${q.error}`, ['control-change'], 'ses-a', q, true, false, { name: 'Coordinadora', sid: 'ses-coord' })]]) {
      assert.strictEqual(r.decision, 'deny', `${nombre} ${como}`);
      assert.ok(!r.cuadro, `${nombre} ${como}: dio el cuadro`);
      assert.ok(r.texto.includes(q.error), `${nombre} ${como}: ${r.texto}`);
      assert.match(r.texto, /run-base-controls\.sh pending --root /, `${nombre} ${como}: ${r.texto}`);
      assert.ok(!r.texto.includes(lista), `${nombre} ${como}: ofrece el mismo --entries`);
      assert.doesNotMatch(r.texto, /--terminal|AskUserQuestion|SendMessage/, `${nombre} ${como}: ${r.texto}`);
    }
  }
  // con --file, y con las opciones del guion pegadas a su valor, que el guion no lee: la pregunta mostraría otra cosa
  const otros = [
    ['--file vacío', sh`bash ${CONTROLES} approve --root ${c.repo} --file '' --rev HEAD`, /--file no dice qué archivo/],
    ['--file con coma', sh`bash ${CONTROLES} approve --root ${c.repo} --file 'scripts/ci/a.sh, y 0 más' --rev HEAD`, /«, »/],
    ['--file que es otra opción', sh`bash ${CONTROLES} approve --root ${c.repo} --file --rev HEAD`, /--file no dice qué archivo/],
    ['--file que no se ve', sh`bash ${CONTROLES} approve --root ${c.repo} --file '${con(0x200b)}' --rev HEAD`, /uno que no se ve/],
    ['--file con espacios seguidos', sh`bash ${CONTROLES} approve --root ${c.repo} --file 'scripts/ci/a  b.sh' --rev HEAD`, /espacios/],
    ['--file carpeta', sh`bash ${CONTROLES} approve --root ${c.repo} --file scripts/ci --rev HEAD`, /alguna de sus rutas es una carpeta/],
    ['--entries pegada', sh`bash ${CONTROLES} approve --root ${c.repo} --file scripts/ci/a.sh --entries='${conRuta('scripts/ci/otra.sh')}'`, /--entries=… no lo lee el guion/],
    ['--root pegada', sh`bash ${CONTROLES} approve --root=${c.repo} --base ${base} --entries '${entradas()}'`, /--root=… no lo lee el guion/],
    ['--base pegada', sh`bash ${CONTROLES} approve --root ${c.repo} --base=${base} --entries '${entradas()}'`, /--base=… no lo lee el guion/],
    ['--file pegada', sh`bash ${CONTROLES} approve --root ${c.repo} --file=scripts/ci/a.sh --rev HEAD`, /--file=… no lo lee el guion/],
    ['--rev pegada', sh`bash ${CONTROLES} approve --root ${c.repo} --file scripts/ci/a.sh --rev=HEAD`, /--rev=… no lo lee el guion/],
    ['--out pegada', sh`bash ${CONTROLES} approve --root ${c.repo} --base ${base} --out=.tycon/x.jsonl --entries '${entradas()}'`, /--out=… no lo lee el guion/],
  ];
  for (const [nombre, cmd, motivo] of otros) {
    const q = conFirma('control-change')(c, cmd);
    assert.ok(!q.pregunta, `${nombre}: armó el cuadro: ${q.pregunta}`);
    assert.match(String(q.error), motivo, nombre);
  }
  // la refirma tras traer main comparte el cuadro, y su negativa también manda a pending
  const refirma = conFirma('refresh-after-main')(c, sh`bash ${CONTROLES} approve --root ${c.repo} --base ${base} --entries '[]'`);
  const r = ow.negarSinVentana(`de fondo; ${refirma.error}`, ['refresh-after-main'], 'ses-a', refirma, true);
  assert.strictEqual(r.decision, 'deny', r.texto);
  assert.ok(!r.cuadro, r.texto);
  assert.match(r.texto, /no es una lista.*run-base-controls\.sh pending --root /, r.texto);
  // en la ventana de permiso, el cuadro se mira antes que el chequeo del guion, que diría otra cosa («--entries no es
  // JSON») sin la salida por pending
  const roto = sh`bash ${CONTROLES} approve --root ${c.repo} --base ${base} --entries '[{"path":"scripts/ci/a.sh",'`;
  const antes = pedirControl(c, roto, { sesion: 'ses-a', comprobar: () => assert.fail('el chequeo del guion corrió antes que el cuadro') });
  assert.strictEqual(antes.decision, 'deny', antes.texto);
  assert.match(antes.texto, /no es JSON.*run-base-controls\.sh pending --root /, antes.texto);
  const deVerdad = pedirControl(c, roto, { sesion: 'ses-a', comprobar: null });
  assert.strictEqual(deVerdad.decision, 'deny', deVerdad.texto);
  assert.doesNotMatch(deVerdad.texto, /No abrí la ventana/, deVerdad.texto);
  assert.match(deVerdad.texto, /run-base-controls\.sh pending --root /, deVerdad.texto);
});

// 🔴 Mutaciones: tomar por cambio de control un pedido de varias firmas que trae una de control, o una firma sola que no
//    es de control (`esDeControl` con «||»); mandar a pending una negativa sin cuadro que no es de control; armar la
//    vista con la primera de varias firmas, o no armarla con una sola (`pendientes.length === 1`).
test('8.176-SinCuadro_VariasFirmasConUnaDeControl_NoMandaAPending (T10b) @story-8.176 @ac-9', (t) => {
  const roto = { error: 'el --entries no es JSON' };
  const casos = [
    ['varias con una de control', ['control-change', 'plan-approval'], roto],
    ['varias de control', ['control-change', 'refresh-after-main'], roto],
    ['una que no es de control', ['plan-approval'], roto],
    ['de control sin cuadro', ['control-change'], null],
  ];
  for (const [nombre, ids, cuadro] of casos) {
    const r = ow.negarSinVentana('sin ventana', ids, 'ses-a', cuadro);
    assert.strictEqual(r.decision, 'deny', nombre);
    assert.deepStrictEqual(r.firmas, ids, nombre);
    assert.ok(!r.cuadro, `${nombre}: dio el cuadro`);
    assert.doesNotMatch(r.texto, /run-base-controls\.sh pending/, `${nombre}: ${r.texto}`);
    assert.match(r.texto, /corré cada firma sola, en su forma exacta/, `${nombre}: ${r.texto}`);
  }
  // la de control sola y sin cuadro, sí: la salida es pedir las rutas de nuevo
  assert.match(ow.negarSinVentana('sin ventana', ['control-change'], 'ses-a', roto).texto, /run-base-controls\.sh pending --root /);
  // y con su cuadro armado, el cuadro: no se manda a pending lo que se puede aprobar
  const { c: cc, entradas, comando } = repoConArchivos(t, ['scripts/ci/a.sh']);
  const bueno = conFirma('control-change')(cc, comando(entradas()));
  assert.ok(bueno.pregunta && !bueno.error, bueno.error);
  const conCuadro = ow.negarSinVentana('sin ventana', ['control-change'], 'ses-a', bueno);
  assert.strictEqual(conCuadro.cuadro, bueno);
  assert.ok(conCuadro.texto.includes(bueno.pregunta), conCuadro.texto);
  assert.doesNotMatch(conCuadro.texto, /run-base-controls\.sh pending/, conCuadro.texto);
  // en la ventana de permiso, una firma sola que no es de control y no tiene cuadro se niega con su motivo, sin pending
  const c = corrida(t);
  const r = pedirControl(c, sh`node ${MARKER} runtime-waiver ${c.ruta} --acs 1`, { sesion: 'ses-a' });
  assert.strictEqual(r.decision, 'deny', r.texto);
  assert.deepStrictEqual(r.firmas, ['runtime-waiver']);
  // fila 42: el motivo es el real, el mismo que da el guion de la firma: el criterio no corrió, no «no está pendiente»
  assert.match(r.texto, /el AC 1 está SIN CORRER: un criterio sin correr no se exime, lo corre el agente/, r.texto);
  assert.doesNotMatch(r.texto, /no es un criterio pendiente de firma/, r.texto);
  assert.doesNotMatch(r.texto, /run-base-controls\.sh pending/, r.texto);
  // con dos firmas, la ventana dice las dos: no la pregunta de la primera
  const dos = ['escape:TYCON_TEST_GATE', 'escape:TYCON_STATUS_GATE'];
  const ventana = ow.decidir({
    evento: { session_id: 'ses-a', tool_use_id: 'toolu_01', hook_event_name: 'PreToolUse', tool_name: 'Bash', permission_mode: 'default', tool_input: { command: 'TYCON_TEST_GATE=1 TYCON_STATUS_GATE=off bash test-gate.sh' }, cwd: c.repo },
    escapes: dos, arbol: arbolDelFreno(), plataforma: 'darwin', pid: 201, casa: c.casa, ahora: AHORA, delegacion: delegacionReal, clasificar: () => null, comprobar: () => null,
    aprobador: () => APPROVERS.maintainers, aprobaciones });
  assert.strictEqual(ventana.decision, 'ask', ventana.texto);
  assert.deepStrictEqual(ventana.firmas, dos);
  const aprueba = (id) => sig.SIGNATURES.find((s) => s.id === id).approves;
  assert.ok(ventana.texto.includes(`${aprueba(dos[0])}; ${aprueba(dos[1])}.`), ventana.texto);
});

// 🔴 Mutaciones: el borde del largo de un nombre en el cuadro (`<= 40` cambiado por `< 40`): un nombre de exactamente 40
//    letras entra entero; uno de 41, no.
test('8.176-Cuadro_NombreDelLargoJusto_EntraEntero (T2b) @story-8.176 @ac-2', () => {
  // T-615: los nombres de las zonas van al detalle (la pregunta dice sólo las zonas)
  const pregunta = (archivos) => oa.cuadroDe({ firma: 'plan-approval', destino: 'ses-a', que: 'aprobar el plan', queHace: ['uno'], archivos, siSaleMal: 'se revierte', huella: 'ab12cd34' }).detalle.find((l) => l.startsWith('Archivos: ')) || '';
  const justo = 'n'.repeat(40);
  const q = pregunta([`scripts/${justo}.js`, 'scripts/b.js']);
  assert.ok(q.includes(`Archivos: 2 archivos: 2 de código (${justo} y b)`), q);
  const pasado = pregunta([`scripts/${justo}x.js`, 'scripts/b.js']);
  assert.ok(pasado.includes('Archivos: 2 archivos: 2 de código (scripts)'), pasado);
  // y la carpeta: de 40 letras se nombra; de 41, se cuenta
  const muchos = (carpeta) => pregunta(['a', 'b', 'c', 'd'].map((n) => `${carpeta}/${n}.js`));
  assert.ok(muchos(justo).includes(`4 de código (${justo})`), muchos(justo));
  assert.ok(muchos(`${justo}x`).includes('4 de código (1 carpeta)'), muchos(`${justo}x`));
});

// 🔴 Mutaciones: mostrar sólo la nota de repensar (T8), tomar la nota de otra vuelta como la pedida o decir «nada
// abierto» cuando el informe no se lee (T9), un sello que no cambia cuando cambia lo abierto (T8).
const VUELTA_4 = sh`node ${PIPELINE} smart-reloop --iter 4 --extra-round`;
test('SignatureQuestion_ExtraRound_NamesRoundOpenAndItsNote (T8) @story-8.267 @ac-7', (t) => {
  const c = corrida(t);
  const informe = path.join(c.runDir, 'findings.json');
  fs.writeFileSync(informe, JSON.stringify([
    { rule_id: 'SEC-C1', severity: 'CRITICAL', file: 'a.js', summary: 'secreto', disposition: 'open' },
    { rule_id: 'TEST-W2', severity: 'WARNING', file: 'b.js', summary: 'falta una prueba', disposition: 'open' },
    { rule_id: 'SEC-C2', severity: 'CRITICAL', file: 'c.js', summary: 'arreglado', disposition: 'fixed' },
  ]));
  const nota = path.join(c.runDir, 'rethink', 'iter-4.json');
  fs.mkdirSync(path.dirname(nota), { recursive: true });
  fs.writeFileSync(nota, JSON.stringify({ iter: 4, repeated: 'vuelve el mismo hallazgo', change: 'se parte el archivo', story_change: 'ninguno' }));
  const q = conFirma('extra-round')(c, VUELTA_4);
  const queHace = (q.pregunta.match(/Qué hace: ([^]*?)\. (?:Archivos|Completo en)/) || [])[1] || '';
  // 8.275: dos renglones, la vuelta con lo abierto, y la nota
  const [vuelta, deLaNota] = queHace.split(' · ');
  // un tramo por hallazgo abierto, en un renglón: la nota tiene que entrar
  // T-615: cada hallazgo por su resumen, sin el código de la regla ni el archivo (están en el informe)
  assert.strictEqual(vuelta, 'Vuelta 4 de revisores: Sigue abierto: 2 (1 bloquea): «secreto», bloquea; «falta una prueba», no bloquea', q.pregunta);
  assert.strictEqual(deLaNota, 'Nota de la vuelta 4: Se repitió: vuelve el mismo hallazgo; Cambia: se parte el archivo; Cambia la historia: ninguno', q.pregunta);
  assert.doesNotMatch(queHace, /arreglado/, 'lo arreglado no sigue abierto');
  // lo abierto va en la fuente: si cambia después del cuadro, el sello cambia y el click no vale
  fs.writeFileSync(informe, JSON.stringify([{ rule_id: 'SEC-C1', severity: 'CRITICAL', file: 'a.js', summary: 'secreto', disposition: 'fixed' }]));
  const despues = conFirma('extra-round')(c, VUELTA_4);
  assert.notStrictEqual(despues.sello, q.sello, 'cambió lo abierto y el sello no');
  assert.match(despues.pregunta, /Qué hace: Vuelta 4 de revisores: Nada abierto en el informe de hallazgos · Nota de la vuelta 4/);
  // sin --iter válido, el renglón de hoy
  assert.match(conFirma('extra-round')(c, sh`node ${PIPELINE} smart-reloop --extra-round`).pregunta, /Qué hace: Una vuelta más de revisores sobre lo que quedó abierto\./);
});

test('SignatureQuestion_ExtraRound_OtherRoundNote_NotShown (T9) @story-8.267 @ac-7', (t) => {
  const c = corrida(t);
  fs.mkdirSync(path.join(c.runDir, 'rethink'), { recursive: true });
  fs.writeFileSync(path.join(c.runDir, 'rethink', 'iter-3.json'), JSON.stringify({ iter: 3, repeated: 'la nota de la tres', change: 'algo' }));
  fs.writeFileSync(path.join(c.runDir, 'findings.json'), '{ roto');
  const r = conFirma('extra-round')(c, VUELTA_4);
  const q = r.pregunta;
  assert.match(q, /Sin nota de repensar de la vuelta 4/);
  assert.doesNotMatch(q, /la nota de la tres/, 'mostró la nota de otra vuelta');
  // 8.275: el renglón se corta en la oración; entero, en el detalle
  assert.match(r.pregunta, /No pude leer el informe de hallazgos/);
  assert.ok(r.detalle.some((l) => l.includes('No pude leer el informe de hallazgos: findings.json no se lee')), JSON.stringify(r.detalle));
  assert.doesNotMatch(q, /Nada abierto/, '«no pude leer» no es «nada abierto»');
});

// 🔴 Mutaciones: mostrar una nota que existe y no se lee como «sin nota», o una carpeta que no se ubica como «no hay
// informe»: las dos callan un error.
test('SignatureQuestion_ExtraRound_UnreadableNoteAndNoRunDir_SaySo (T9) @story-8.267 @ac-7', (t) => {
  const c = corrida(t);
  const nota = path.join(c.runDir, 'rethink', 'iter-4.json');
  fs.mkdirSync(path.dirname(nota), { recursive: true });
  fs.writeFileSync(nota, JSON.stringify({ iter: 4, repeated: 'x', change: 'y' }));
  fs.chmodSync(nota, 0o000);
  t.after(() => { try { fs.chmodSync(nota, 0o644); } catch (_) { /* ya se borró */ } });
  let legible = true;
  try { fs.readFileSync(nota); } catch (_) { legible = false; }
  if (!legible) {
    const q = conFirma('extra-round')(c, VUELTA_4).pregunta;
    assert.match(q, /No pude leer la nota de repensar de la vuelta 4/);
    assert.doesNotMatch(q, /Sin nota de repensar/);
  }
  const sinCarpeta = fuentes.abiertoDeLaCorrida(null);
  assert.match(sinCarpeta.linea, /No pude ubicar la carpeta de la ejecución/);
  assert.doesNotMatch(sinCarpeta.linea, /No hay informe/);
});

// ── los invisibles que faltaban y la cuenta de lo que cambió ────────────────────────────────────────────────────────

// 🔴 Falla con: una ruta con un carácter de uso privado o una marca de acento sin letra base arma el cuadro (se ve otra
//    cosa que lo que se firma), o el motivo la nombra con el carácter crudo; o una tilde compuesta deja sin cuadro.
test('Cuadro_UsoPrivadoYMarcaSuelta_NoSeVen_TildesSi (T15) @story-8.282 @ac-20 @ac-21 @ac-23 @ac-29', (t) => {
  const { c, base, entradas } = repoConArchivos(t, ['scripts/ci/a.sh']);
  const buena = JSON.parse(entradas())[0];
  const conRuta = (p) => JSON.stringify([{ path: p, blob: buena.blob }]);
  const porEntries = (p) => sh`bash ${CONTROLES} approve --root ${c.repo} --base ${base} --entries '${conRuta(p)}'`;
  const porFile = (p) => sh`bash ${CONTROLES} approve --root ${c.repo} --file '${p}' --rev HEAD`;
  const casos = [
    ['uso privado', 'scripts/ci/a\u{e000}.sh', '\\u{e000}', [porEntries, porFile]],
    ['marca suelta al principio', '́scripts/ci/a.sh', '\\u{301}', [porEntries, porFile]],
    ['marca suelta después de /', 'scripts/ci/́a.sh', '\\u{301}', [porEntries, porFile]],
    ['secuencia de terminal', 'scripts/ci/a\u001b[2K.sh', '\\u001b', [porFile]],
    // por --file, un salto parte el comando en dos y no llega a esta fuente: se prueba por --entries
    ['salto de línea', 'scripts/ci/a.sh\nscripts/ci/otra.sh', '\\n', [porEntries]],
    ['de dirección', 'scripts/ci/a‮b.sh', '\\u{202e}', [porFile]],
    // detrás de un control que el motivo escribe con letras (\n, \t, \u001b), la marca sigue siendo suelta
    ['marca suelta después de un salto', 'scripts/ci/a\ńb.sh', '\\n\\u{301}', [porEntries]],
    ['marca suelta después de un tabulador', 'scripts/ci/a\t́b.sh', '\\t\\u{301}', [porEntries]],
    ['marca suelta después de un control', 'scripts/ci/a\u001b́b.sh', '\\u001b\\u{301}', [porEntries]],
  ];
  for (const [nombre, ruta, escrito, formas] of casos) {
    for (const forma of formas) {
      const q = conFirma('control-change')(c, forma(ruta));
      assert.ok(!q.pregunta, `${nombre}: armó el cuadro: ${q.pregunta}`);
      assert.match(String(q.error), /uno que no se ve/, nombre);
      assert.ok(String(q.error).includes(escrito), `${nombre}: el motivo no lo escribe como código: ${q.error}`);
      assert.ok(!String(q.error).includes(ruta), `${nombre}: el motivo trae la ruta cruda`);
    }
  }
  // una letra con su marca es una tilde compuesta: se ve, y el cuadro se arma (git sin normalizar el nombre, como en
  // Linux y Windows)
  const tilde = 'scripts/ci/cámara.sh';
  const conTilde = repoConArchivos(t, [tilde], { config: [['core.precomposeunicode', 'false']] });
  const q = conDetalle(conFirma('control-change')(conTilde.c, conTilde.comando(conTilde.entradas())));
  assert.ok(q, 'la tilde compuesta no dio cuadro');
  assert.match(q, /Qué hace: Cambia 1 archivo\(s\) de control: \+1 −0 líneas\./);
  // sin invisibles, el cuadro de siempre
  const comun = conDetalle(conFirma('control-change')(c, sh`bash ${CONTROLES} approve --root ${c.repo} --base ${base} --entries '${entradas()}'`));
  // 8.275: el archivo en su zona, no su ruta
  assert.match(comun, /Qué hace: Cambia 1 archivo\(s\) de control: \+1 −0 líneas\. Archivos: 1 archivo: de código \(a\)\./);
});

// 🔴 Falla con: «Cambia 5» cuando de las 5 rutas pedidas sólo 2 tienen cambio: el dueño cree que firma cinco cambios.
test('Cuadro_CambiaN_CuentaLasQueCambiaron (T16) @story-8.282 @ac-22 @ac-29', (t) => {
  const cambian = ['scripts/ci/a.sh', 'scripts/ci/b.sh'];
  const fijas = ['scripts/ci/c.sh', 'scripts/ci/d.sh', 'scripts/ci/e.sh'];
  const { c, entradas, comando } = repoConArchivos(t, cambian, { fijas });
  const q = conDetalle(conFirma('control-change')(c, comando(entradas([...cambian, ...fijas]))));
  assert.match(q, /Qué hace: Cambia 2 de 5 archivo\(s\) de control pedidos: \+2 −0 líneas\./);
  // sin base, o si git no puede leer la base, no hay «Cambia»: el texto de siempre
  const cinco = entradas([...cambian, ...fijas]);
  const sinBase = conDetalle(conFirma('control-change')(c, sh`bash ${CONTROLES} approve --root ${c.repo} --entries '${cinco}'`));
  assert.match(sinBase, /Qué hace: Firma 5 archivo\(s\) de control en su versión de la punta \(sin base para comparar\)\./);
  const baseRota = conFirma('control-change')(c, sh`bash ${CONTROLES} approve --root ${c.repo} --base ${'0'.repeat(40)} --entries '${cinco}'`).pregunta;
  assert.match(baseRota, /Qué hace: no pude leer el cambio de 5 archivo\(s\) de control: /);
  // con todo lo pedido cambiado, el texto de hoy
  const todas = repoConArchivos(t, ['scripts/ci/a.sh', 'scripts/ci/b.sh', 'scripts/lib/c.js']);
  const igual = conDetalle(conFirma('control-change')(todas.c, todas.comando(todas.entradas())));
  assert.match(igual, /Qué hace: Cambia 3 archivo\(s\) de control: \+3 −0 líneas\./);
});

// ── 8.275: el cuadro se lee en un celular ────────────────────────────────────────────────────────────────────────────

// una palabra que empieza como ruta absoluta (la carpeta de la casa, `~/` o una unidad de Windows)
const RUTA_ABSOLUTA = /(^|[\s«(["'`])(\/|~\/|[A-Za-z]:[\\/])/;
const sinSello = (q) => q.pregunta.slice(0, q.pregunta.length - q.sello.length - 3);
const queHaceDe = (q) => (q.pregunta.match(/Qué hace: ([^]*?)\. (?:Archivos|Completo en|Revisión|Si sale mal)/) || [])[1] || '';
const enElDetalle = (q, prefijo) => (q.detalle || []).find((l) => l.startsWith(prefijo));
const largas = (n, letra = 'palabra') => Array.from({ length: n }, (_, k) => `Renglón ${k + 1}: ${`${letra} `.repeat(40)}`.slice(0, 200));

// 🔴 Falla con: un «Qué hace» de tres renglones de 200 en el cuadro, cortado con «…» a mitad de palabra.
test('SignatureQuestion_WhatItDoes_TwoLinesCutAtSentence (T4) @story-8.275 @ac-1 @ac-9', () => {
  const lineas = ['Primera oración corta. Segunda oración que sigue y sigue con muchas palabras para pasar el largo del renglón del cuadro sin terminar nunca la idea completa que tenía',
    ...largas(2)];
  const q = oa.cuadroDe({ firma: 'save', destino: 'ses-a', que: 'guardar', queHace: lineas, siSaleMal: 'se revierte', huella: 'ab12cd34' });
  const qh = queHaceDe(q);
  const renglones = qh.split(' · ');
  assert.strictEqual(renglones.length, 3, qh);
  // el primero corta en la oración que entra; el segundo, en la última palabra entera
  assert.strictEqual(renglones[0], 'Primera oración corta (sigue en el detalle)');
  assert.ok(renglones[1].length <= 140 && renglones[1].endsWith(' (sigue en el detalle)') && renglones[1].startsWith('Renglón 1: palabra'), renglones[1]);
  assert.match(renglones[1], /palabra \(sigue en el detalle\)$/);
  assert.strictEqual(renglones[2], 'y 1 más en el detalle');
  assert.ok(!q.pregunta.includes('…'), q.pregunta);
  for (const l of lineas) assert.ok(q.detalle.some((d) => d.includes(l)), `el detalle no trae entero: ${l}`);
});

// T-615, todo cuadro entra en el tope: el guardado ajeno se resume como los demás cuadros; lo entero va al detalle (y la fuente lo
// escribe a un archivo)
test('SignatureQuestion_GuardadoAjeno_Summary_AllInDetail (T4) @story-8.275 @ac-1 @T-615', () => {
  const lineas = largas(4).map((l) => `${l} /r/repo/archivo.js`);
  const con = (extra) => oa.cuadroDe({ firma: 'adhoc-lane:guardado-ajeno', destino: 'ses-a', que: 'dejar pasar un guardado ajeno', queHace: lineas, siSaleMal: 'se revierte', huella: 'ab12cd34', ...extra });
  const q = con({});
  assert.match(q.pregunta, /y 2 más en el detalle/);
  assert.ok(!q.pregunta.includes('archivo.js') && !q.pregunta.includes('/r/repo'), q.pregunta);
  for (const l of lineas) assert.ok(q.detalle.includes(`Qué hace: ${l}`), `el detalle no trae entero: ${l}`);
  // con `todoQueHace` la fuente dice que el renglón ya viene en palabras: se ve tal cual (con sus nombres y sus rutas), y
  // el cuadro entra igual en el tope, con lo entero en el detalle
  const tal = con({ todoQueHace: true });
  assert.ok(tal.pregunta.length <= oa.LARGO_EN_TELEFONO && !tal.pasaElTope, `${tal.pregunta.length}`);
  assert.ok(tal.pregunta.includes('/r/repo/archivo.js'), tal.pregunta);
  for (const l of lineas) assert.ok(tal.detalle.includes(`Qué hace: ${l}`), `el detalle no trae entero: ${l}`);
});

// 🔴 Falla con: «el comando: node /Users/<persona>/…/marker.js …» en una firma sin fuente, cortado con «…».
test('SignatureQuestion_NoSourceFirma_CatalogLineAndShortCommand (T5) @story-8.275 @ac-2 @ac-7 @ac-9', (t) => {
  const c = corrida(t);
  const lejos = `/Users/x/${'carpeta/'.repeat(30)}`;
  const perdida = conFirma('lost-run')(c, sh`node ${MARKER} clear-session ses-b --lost --repo ${lejos}repo`);
  // T-615, decisión del dueño: una firma sin fuente dice en palabras sobre qué actúa, sacado del comando, y el comando
  // entero queda en el detalle: nunca se firma a ciegas
  assert.strictEqual(queHaceDe(perdida), 'Sobre la sesión «ses-b», el repo «repo»', perdida.pregunta);
  assert.ok(!sinSello(perdida).includes('el comando'), perdida.pregunta);
  assert.ok(!sinSello(perdida).includes('marker.js'), perdida.pregunta);
  assert.match(enElDetalle(perdida, 'El comando:'), /marker\.js'? clear-session ses-b --lost --repo/);
  assert.doesNotMatch(sinSello(perdida), RUTA_ABSOLUTA);
  assert.ok(!perdida.pregunta.includes('…'), perdida.pregunta);
  assert.ok(enElDetalle(perdida, 'El comando:').includes(`${lejos}repo`), JSON.stringify(perdida.detalle));
  const escape = ow.cuadroPara({ firma: 'escape:TYCON_NEW_NAMES', comando: `TYCON_NEW_NAMES=0 rm -rf ${lejos}x`, palabras: null, destino: 'ses-a', sesion: 'ses-a', cwd: c.repo, casa: c.casa });
  assert.ok(escape.pregunta, escape.error);
  assert.doesNotMatch(sinSello(escape), RUTA_ABSOLUTA);
  assert.ok(!escape.pregunta.includes('…'), escape.pregunta);
  // sign-file: su texto propio, con el archivo por su nombre; la ruta entera en el detalle
  const archivo = `${lejos}evidencia.md`;
  const firmaArchivo = conFirma('escape:dod_runtime_exempt')(c, sh`node ${MARKER} sign-file dod_runtime_exempt ${archivo}`);
  assert.match(queHaceDe(firmaArchivo), /sobre el archivo/);
  assert.doesNotMatch(sinSello(firmaArchivo), RUTA_ABSOLUTA);
  assert.ok(!firmaArchivo.pregunta.includes('…'), firmaArchivo.pregunta);
  assert.ok(firmaArchivo.detalle.some((l) => l.includes(archivo)), JSON.stringify(firmaArchivo.detalle));
  // designation-confirm: la sesión designada con sus 8 letras, la cita sin «…»
  const sid = 'sesionde-prueba-larga-con-id-entero-0001';
  fs.writeFileSync(path.join(c.estado, 'gates.log'), `${JSON.stringify({ name: 'relay-designation', status: 'ok', rol: 'coordinadora', sesion: sid, ts: '2026-11-16T00:00:00Z', cita: `nombro a la coordinadora ${'porque hace falta '.repeat(20)}` })}\n`);
  const conf = ow.cuadroPara({ firma: 'designation-confirm', comando: 'node delegated-signing.js confirm-designation', palabras: ow.canonica('node delegated-signing.js confirm-designation'), destino: 'ses-a', sesion: 'ses-a', cwd: c.repo, casa: c.casa });
  assert.ok(conf.pregunta, conf.error);
  assert.ok(!conf.pregunta.includes('…'), conf.pregunta);
  assert.ok(!sinSello(conf).includes(sid), conf.pregunta);
});

// 🔴 Falla con: un plan de tres líneas que no se puede firmar, o uno de cuatro que se firma callado.
test('SignatureQuestion_PlanThreeLines_TwoShownOneInDetail (T6) @story-8.275 @ac-3', (t) => {
  const plan = (n) => ['# Plan', '', '## Qué hace', '', ...Array.from({ length: n }, (_, k) => `Línea ${k + 1} del plan.`), '', '## Archivos', '', '- scripts/lib/a.js', ''].join('\n');
  const c = corrida(t);
  escribirPlan(c, plan(2));
  assert.strictEqual(queHaceDe(cuadro(c, APRUEBA_PLAN, { firma: 'plan-approval' })), 'Línea 1 del plan · Línea 2 del plan');
  escribirPlan(c, plan(3));
  const tres = cuadro(c, APRUEBA_PLAN, { firma: 'plan-approval' });
  assert.strictEqual(queHaceDe(tres), 'Línea 1 del plan · Línea 2 del plan · y 1 más en el detalle');
  assert.ok(tres.detalle.some((l) => l.includes('Línea 3 del plan.')), JSON.stringify(tres.detalle));
  assert.doesNotMatch(tres.pregunta, /hasta 3 líneas/);
  escribirPlan(c, plan(4));
  assert.match(cuadro(c, APRUEBA_PLAN, { firma: 'plan-approval' }).pregunta, /el plan no dice qué hace en hasta 3 líneas: su sección «## Qué hace» tiene 4/);
});

// 🔴 Falla con: las rutas de los archivos en el cuadro del plan o del cambio de control, o la ruta que falsea con cuadro.
test('SignatureQuestion_PlanAndControls_FilesAsZones (T7) @story-8.275 @ac-4 @ac-6', (t) => {
  const c = corrida(t);
  const archivos = ['scripts/lib/a.js', 'scripts/lib/b.js', 'scripts/lib/c.js', 'scripts/tools/d.js', 'scripts/tests/a.test.js', 'scripts/tests/b.test.js',
    'scripts/tests/c.test.js', 'guides/x.md', 'guides/y.md', 'specs/story-9.99-prueba.md', '.tycon/advisors.yaml'];
  escribirPlan(c, ['# Plan', '', '## Qué hace', '', 'Hace algo.', '', '## Archivos', '', ...archivos.map((a) => `- ${a}`), ''].join('\n'));
  const p = cuadro(c, APRUEBA_PLAN, { firma: 'plan-approval' });
  // T-615: las zonas sin los nombres del código en la pregunta (van al detalle)
  assert.match(p.pregunta, /Archivos: 11 archivos: 4 de código, 3 pruebas, 1 historia, 2 guías, 1 de configuración\./);
  for (const a of archivos) assert.ok(!p.pregunta.includes(a) && !p.detalle.some((l) => l.includes(a)), `se ve ${a}`);
  const rutas = ['scripts/ci/a.sh', 'scripts/ci/b.sh', 'scripts/lib/c.js'];
  const r = repoConArchivos(t, rutas);
  const q = conFirma('control-change')(r.c, r.comando(r.entradas()));
  assert.match(conDetalle(q), /Qué hace: Cambia 3 archivo\(s\) de control: \+3 −0 líneas\. Archivos: 3 archivos: 3 de código \(a, b y c\)\./);
  for (const a of rutas) assert.ok(!q.pregunta.includes(a) && !q.detalle.some((l) => l.includes(a)), `se ve ${a}`);
  // una ruta que trae «, » todavía no tiene cuadro (8.176 AC 9)
  const coma = sh`bash ${CONTROLES} approve --root ${r.c.repo} --base ${r.base} --entries '${JSON.stringify([{ path: 'scripts/ci/a, b.sh', blob: 'x' }])}'`;
  assert.ok(conFirma('control-change')(r.c, coma).error);
});

/** Una corrida con cada firma de AC 11 armada por el freno, con su fuente escrita. */
function cadaFirma(t) {
  const c = corrida(t, eximibles([1, 2]));
  escribirPlan(c);
  fs.writeFileSync(path.join(c.runDir, 'findings.json'), JSON.stringify([{ rule_id: 'SEC-C1', severity: 'CRITICAL', file: 'a.js', summary: 'secreto en el código', disposition: 'open' }]));
  const nota = path.join(c.runDir, 'rethink', 'iter-3.json');
  fs.mkdirSync(path.dirname(nota), { recursive: true });
  fs.writeFileSync(nota, JSON.stringify({ iter: 3, repeated: 'vuelve', change: 'se parte el archivo' }));
  const adhoc = path.join(c.estado, 'adhoc');
  fs.mkdirSync(adhoc, { recursive: true });
  fs.writeFileSync(path.join(adhoc, 'ses-a.json'), JSON.stringify({ reason: 'x', maxFiles: 8, files: [], frenoDatos: { huella: 'h1', hallazgos: [{ id: 'proceso', strength: 'strong', says: 'una llamada', file: 'src/a.tsx', line: 3, borrada: false, texto: 'executeQuery(x)' }] } }));
  const r = repoConArchivos(t, ['scripts/ci/a.sh', 'scripts/ci/b.sh']);
  const arreglo = sh`node ${MARKER} adhoc set '{"reason":"arreglar el aviso","maxFiles":3}'`;
  const casos = {
    'plan-approval': [c, APRUEBA_PLAN],
    'control-change': [r.c, r.comando(r.entradas())],
    'refresh-after-main': [r.c, r.comando(r.entradas())],
    'critical-waiver': [c, sh`node ${MARKER} waive-critical --rule SEC-C1 --file a.js --reason "lo cubre otra capa"`],
    'runtime-waiver': [c, sh`node ${MARKER} runtime-waiver ${c.ruta} --acs 1,2`],
    'manual-test': [c, sh`node ${MARKER} mark-tested --acs 2`],
    'extra-round': [c, sh`node ${PIPELINE} smart-reloop --iter 3 --extra-round`],
    'adhoc-lane': [c, arreglo],
    'adhoc-lane:sobre-cupo': [c, arreglo],
    'escape:rojo-esperado-de-la-matriz': [c, sh`node ${MARKER} expect-red acmatrix --tests T1 --until 2026-12-01`],
    'designation-set': [c, sh`node ${MARKER} designate-relay`],
    'adhoc-lane:datos': [c, sh`node ${MARKER} adhoc allow-data-change --changed "el botón pide al proceso" --recommends pasar --why "el proceso tiene su seguridad"`],
  };
  return Object.entries(casos).map(([firma, [cc, cmd]]) => [firma, conFirma(firma)(cc, cmd)]);
}

// 🔴 Falla con: una ruta absoluta o un «…» en la pregunta de cualquier firma.
test('SignatureQuestion_EveryFirma_NoAbsolutePathNorEllipsis (T8) @story-8.275 @ac-7 @ac-9', (t) => {
  const palabras = {
    'plan-approval': 'el plan, en la carpeta de la ejecución', 'critical-waiver': 'el informe de hallazgos de la ejecución',
    'runtime-waiver': 'la historia 9.99', 'manual-test': 'la historia 9.99', 'extra-round': 'la nota de la vuelta, en la carpeta de la ejecución', 'escape:rojo-esperado-de-la-matriz': 'la historia 9.99',
  };
  for (const [firma, q] of cadaFirma(t)) {
    assert.ok(q.pregunta, `${firma}: ${q.error}`);
    assert.doesNotMatch(sinSello(q), RUTA_ABSOLUTA, `${firma}: ${q.pregunta}`);
    assert.ok(!q.pregunta.includes('…'), `${firma}: ${q.pregunta}`);
    if (palabras[firma]) assert.ok(q.pregunta.includes(`Completo en: ${palabras[firma]}.`), `${firma}: ${q.pregunta}`);
  }
});

test('SignatureQuestion_GuardadoAjeno_PlainWithPathsInDetail (T8) @story-8.275 @ac-7 @T-615', () => {
  const lineas = ['Guarda en /r/repo con git commit', 'Los hooks: /r/repo/.githooks/pre-commit'];
  const con = (extra) => oa.cuadroDe({ firma: 'adhoc-lane:guardado-ajeno', destino: 'ses-a', que: 'dejar pasar un guardado ajeno', queHace: lineas, siSaleMal: 'se revierte', huella: 'ab12cd34', ...extra });
  const q = con({});
  // las rutas, por su nombre en la pregunta (el de la carpeta, sin extensión, se ve); enteras, en el detalle
  assert.ok(q.pregunta.includes('Qué hace: Guarda en repo con git commit · Los hooks: pre-commit.'), q.pregunta);
  for (const l of lineas) assert.ok(q.detalle.includes(`Qué hace: ${l}`), `el detalle no trae entero: ${l}`);
  // 🔴 lo que la fuente da tal cual (`todoQueHace`) no pasa por el filtro de rutas: en un comando o en una carpeta la
  // ruta es sobre qué actúa, y acortarla mostraría otra cosa
  assert.ok(con({ todoQueHace: true }).pregunta.includes('Qué hace: Guarda en /r/repo con git commit · Los hooks: /r/repo/.githooks/pre-commit.'));
});

// 🔴 Falla con: un título largo que ocupa la pantalla, o el id entero de la sesión en el texto.
test('SignatureQuestion_LongTitle_GoesToDetail_ShortSessionId (T9) @story-8.275 @ac-8', () => {
  const sid = 'sesionde-prueba-larga-con-id-entero-0001';
  const con = (titulo) => oa.cuadroDe({ firma: 'save', destino: sid, que: 'guardar', historia: { id: '9.99', titulo }, queHace: ['x'], siSaleMal: 'se revierte', huella: 'ab12cd34' });
  const t81 = 'T'.repeat(81);
  const largo = con(t81);
  assert.ok(largo.pregunta.includes('Historia 9.99, sesión sesionde.'), largo.pregunta);
  assert.ok(!sinSello(largo).includes(t81));
  assert.ok(largo.detalle.some((l) => l.includes(t81)));
  const t80 = 'T'.repeat(80);
  assert.ok(con(t80).pregunta.includes(`Historia 9.99, «${t80}», sesión sesionde.`));
  assert.ok(largo.sello.includes(`sesión ${sid}`), largo.sello);
  assert.ok(!sinSello(largo).includes(sid));
});

// 🔴 Falla con: un cuadro con sus campos al máximo que no entra en el tope del teléfono, o que entra sacando lo que se aprueba.
test('SignatureQuestion_EveryFirma_FitsPhoneCap (T10) @story-8.275 @ac-10 @ac-11', () => {
  const tope = oa.LARGO_EN_TELEFONO;
  assert.strictEqual(tope, 600);
  const archivos = Array.from({ length: 40 }, (_, k) => `scripts/${'d'.repeat(10)}${k % 7}/${'a'.repeat(130)}${k}.js`);
  const criterios = Array.from({ length: 12 }, (_, k) => k + 1);
  const completo = `/Users/x/${'c/'.repeat(100)}plan.md`;
  const pruebas = criterios.map((n) => `T${n}`).join(', ');
  // cada firma con lo más largo que da cada campo que su fuente da (signature-sources.js y owner-window.js)
  const campos = {
    'plan-approval': { queHace: largas(3), archivos, completo, revision: { linea: 'aprobado con notas', detalle: largas(3) }, cita: 'x'.repeat(400) },
    'control-change': { queHace: largas(1), archivos, completo },
    'refresh-after-main': { queHace: largas(1), archivos, completo },
    'critical-waiver': { queHace: largas(3), archivos, completo, cita: 'x'.repeat(400) },
    'runtime-waiver': { criterios, queHace: largas(3), completo, que: ow.queDeLaExcepcion(criterios.map((ac) => ({ ac, reason: 'y'.repeat(300), coveredBy: 'T1', text: 'z' }))) },
    'manual-test': { criterios, queHace: largas(3), completo },
    'extra-round': { queHace: largas(3), completo },
    'adhoc-lane': { queHace: largas(2), cita: 'x'.repeat(400) },
    'adhoc-lane:sobre-cupo': { queHace: largas(2), cita: 'x'.repeat(400) },
    'escape:rojo-esperado-de-la-matriz': { criterios, queHace: largas(3), completo, que: `llevar al commit los AC ${criterios.join(', ')} sin evidencia en vivo (pruebas ${pruebas}), hasta el 2026-12-01` },
    'designation-set': { queHace: largas(2) },
    'escape:TYCON_NEW_NAMES': { queHace: largas(1) },
  };
  for (const [id, c] of Object.entries(campos)) {
    const s = sig.SIGNATURES.find((x) => x.id === id);
    const q = oa.cuadroDe({ firma: id, destino: 'sesionde-prueba-larga-con-id-entero-0001', que: c.que || s.approves, historia: { id: '9.99', titulo: 'T'.repeat(300) }, criterios: c.criterios || [],
      queHace: c.queHace, archivos: c.archivos || [], completo: c.completo, completoEnPalabras: c.completo ? 'el plan, en la carpeta de la ejecución' : null,
      revision: c.revision || null, siSaleMal: s.ifWrong, cita: c.cita || null, huella: 'ab12cd34' });
    assert.ok(q.pregunta.length <= tope, `${id}: ${q.pregunta.length} letras: ${q.pregunta}`);
    assert.strictEqual(q.pasaElTope, false, id);
    // lo que nunca se saca
    assert.ok(q.pregunta.startsWith(`¿${(c.que || s.approves).charAt(0).toUpperCase()}`), `${id}: ${q.pregunta}`);
    assert.ok(q.pregunta.includes(`Si sale mal: ${s.ifWrong.replace(/[.\s]+$/, '')}.`), `${id}: ${q.pregunta}`);
    if (c.archivos) assert.ok(q.pregunta.includes('Archivos: 40 archivos: 40 de código'), `${id}: ${q.pregunta}`);
    assert.ok(q.pregunta.includes('sesión sesionde'), `${id}: ${q.pregunta}`);
    assert.ok(q.pregunta.endsWith(`(${q.sello})`), id);
    if (c.criterios) assert.ok(q.pregunta.includes('Criterios: AC 1 a 12.') || q.pregunta.includes(`Criterios: AC ${criterios.slice(0, -1).join(', ')} y 12.`), `${id}: ${q.pregunta}`);
    assert.ok(!q.pregunta.includes('…'), `${id}: ${q.pregunta}`);
  }
});

// 🔴 Falla con: el sello de un comando que cambia con el formato de la pregunta (un click del dueño ya dado no valdría por
// nada). Los códigos son los de la huella sobre el pedido en forma canónica: cambiaron una vez a propósito (8.296, AC 21,
// no se migra) y desde ahí el formato de la pregunta no los mueve.
test('SignatureQuestion_SameSealBeforeAndAfter (T12) @story-8.275 @ac-14 @story-8.296 @ac-21', (t) => {
  // calculados con estos mismos comandos y esta misma corrida
  // `runtime-waiver` no va fijo: su forma canónica lleva la ruta real de la historia, que acá es una carpeta temporal
  // distinta en cada corrida; abajo, el mismo código por ruta relativa y absoluta, y nunca el de antes de la 8.296
  const ANTES = { 'adhoc-lane': '26eeb534', 'lost-run': 'e089182e', 'designation-set': '03b92ba0' };
  const c = corrida(t, { titulo: 'x', extraHistoria: ['runtime_not_verifiable:', '  - ac: 1', '    reason: "el servicio externo no tiene ambiente de prueba"', '    covered_by: T1'] });
  const de = (firma, cmd, cwd = c.repo) => ow.cuadroPara({ firma, comando: cmd, palabras: ow.canonica(cmd), destino: 'ses-a', sesion: 'ses-a', cwd, casa: c.casa });
  // el cuadro de nombrar depende del rol del perfil (sin él dice que la sesión sólo ordena): el fijo es el del perfil con
  // el rol, y el de sin perfil tiene otro sello
  const cw = require(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'critical-waivers.js'));
  const leerRol = cw.sesionQueReenvia;
  const nombrar = (valor) => { cw.sesionQueReenvia = () => ({ valor }); try { return de('designation-set', sh`node ${MARKER} designate-relay`, '/r/repo'); } finally { cw.sesionQueReenvia = leerRol; } };
  const ahora = {
    'adhoc-lane': de('adhoc-lane', sh`node ${MARKER} adhoc set '{"reason":"arreglar el aviso","maxFiles":3}'`),
    'lost-run': de('lost-run', sh`node ${MARKER} clear-session ses-b --lost`),
    'runtime-waiver': de('runtime-waiver', sh`node ${MARKER} runtime-waiver specs/story-9.99-prueba.md --acs 1`),
    'designation-set': nombrar('coordinadora'),
  };
  assert.notStrictEqual(nombrar(null).sello, ahora['designation-set'].sello, 'sin el rol en el perfil, otro cuadro');
  const distintos = Object.entries(ahora).filter(([firma]) => ANTES[firma])
    .filter(([firma, q]) => q.sello !== `firma ${firma} · sesión ses-a · código ${ANTES[firma]}`)
    .map(([firma, q]) => `${firma}: ${q.error || q.sello}`);
  assert.deepStrictEqual(distintos, []);
  const rw = ahora['runtime-waiver'];
  assert.ok(!rw.error, rw.error);
  assert.strictEqual(rw.sello, de('runtime-waiver', sh`node ${MARKER} runtime-waiver ${path.join(c.repo, 'specs', 'story-9.99-prueba.md')} --acs 1`).sello);
  assert.notStrictEqual(rw.sello, 'firma runtime-waiver · sesión ses-a · código c2042686');
});

// 🔴 Falla con: otra pregunta desde la coordinadora que desde la sesión (su click no valdría para el comando de la sesión).
test('SignatureQuestion_SameQuestionFromSessionAndCoordinator (T12) @story-8.275 @ac-15', (t) => {
  const c = corrida(t);
  escribirPlan(c);
  const desde = (cmd, sesion, cwd) => ow.cuadroPara({ firma: 'plan-approval', comando: cmd, palabras: ow.canonica(cmd), destino: 'ses-a', sesion, cwd, casa: c.casa });
  const propia = desde(APRUEBA_PLAN, 'ses-a', c.repo);
  const ajena = desde(`${APRUEBA_PLAN} --for-session ses-a`, 'ses-coord', os.tmpdir());
  assert.ok(propia.pregunta, propia.error);
  assert.strictEqual(ajena.pregunta, propia.pregunta);
  assert.deepStrictEqual(ajena.detalle, propia.detalle);
});

// 🔴 Falla con: un cuadro que no entra en el teléfono dado sin aviso, o recortado hasta sacar lo que se aprueba.
test('SignatureQuestion_OverCap_GivenWithLine (T11) @story-8.275 @ac-12', (t) => {
  const C = require('../tools/coordination.js');
  // 60 criterios salteados: sus números no se achican en tramos, y no entran
  const c = corrida(t, eximibles(Array.from({ length: 60 }, (_, k) => 2 * (k + 1))));
  const adhoc = path.join(c.estado, 'adhoc');
  fs.mkdirSync(adhoc, { recursive: true });
  const archivos = Array.from({ length: 30 }, (_, k) => `src/modulo-${k}/${'componente-largo-'.repeat(4)}${k}.tsx`);
  fs.writeFileSync(path.join(adhoc, 'ses-a.json'), JSON.stringify({ reason: 'x', maxFiles: 8, files: [],
    guardadoAjeno: { huella: 'h2', comando: 'git commit -am "guardar"', repo: c.repo, rama: 'main', guarda: [{ tipo: 'commit', archivos }], hooks: [], hooksCarpeta: null, configuracion: [] },
    frenoDatos: { huella: 'h1', hallazgos: [{ id: 'proceso', strength: 'strong', says: 'una llamada', file: 'src/a.tsx', line: 3, borrada: false, texto: `executeQuery(${'x'.repeat(200)})` }] } }));
  const largo = 'cambia de dónde salen los datos del tablero, que ahora pide al proceso en lugar de leer la tabla '.repeat(3);
  // el guardado ajeno ya no pasa el tope: se resume como los demás (T-615); lo mide EveryBox de owner-approvals.test.js
  const casos = {
    'adhoc-lane:datos': sh`node ${MARKER} adhoc allow-data-change --changed "${largo}" --recommends pasar --why "${largo}"`,
    'runtime-waiver': sh`node ${MARKER} runtime-waiver ${c.ruta}`,
  };
  for (const [firma, cmd] of Object.entries(casos)) {
    const real = conFirma(firma)(c, cmd);
    assert.ok(real.pregunta, `${firma}: ${real.error}`);
    // T-615: los cuadros reales se achican hasta entrar (también la exención con 60 criterios salteados); el renglón del
    // tope se prueba con un cuadro que igual no entra: el sello de una sesión con un id larguísimo
    assert.strictEqual(real.pasaElTope, false, `${firma}: ${real.pregunta.length}`);
    const q = oa.cuadroDe({ firma, destino: `ses-${'x'.repeat(700)}`, que: 'aprobar esto', queHace: ['uno'], siSaleMal: 'se revierte', huella: 'ab12cd34' });
    assert.strictEqual(q.pasaElTope, true, `${firma}: ${q.pregunta.length}`);
    const linea = oa.renglonDelTope(q);
    assert.strictEqual(linea, `Este cuadro pasa el tope del teléfono (${q.pregunta.length} de ${oa.LARGO_EN_TELEFONO} letras): leelo en la máquina si no se ve entero.`);
    // por owner-next: la pregunta entera y el renglón aparte
    const r = { tipo: 'firma', id: 'f1', rotulo: 'Firma 1/1', opciones: q.opciones, pregunta: q.pregunta, sello: q.sello, aviso: 'repetí', destino: 'ses-a', nombre: 'A',
      problemas: [], faltaRepetir: [], saltados: [], detalle: q.detalle, pasaElTope: q.pasaElTope, largo: q.largo, tope: q.tope };
    const out = C.ownerNextText(r, 'ses-coord');
    assert.ok(out.includes(`Pregunta:\n${q.pregunta}\n`), `${firma}: ${out}`);
    assert.ok(out.includes(linea), `${firma}: ${out}`);
    // por decidir: el texto a la sesión trae la pregunta y el mismo renglón
    const d = ow.negarSinVentana('sin ventana', [firma], 'ses-a', q, true);
    assert.ok(d.texto.includes(q.pregunta), `${firma}: ${d.texto}`);
    assert.ok(d.texto.includes(linea), `${firma}: ${d.texto}`);
  }
  // uno que entra no lleva el renglón
  escribirPlan(c);
  const plan = cuadro(c, APRUEBA_PLAN, { firma: 'plan-approval' });
  assert.strictEqual(plan.pasaElTope, false);
  assert.strictEqual(oa.renglonDelTope(plan), null);
});

// ── 8.275, pase adversarial: lo que el cuadro corta o esconde llega entero al detalle ───────────────────────────────

// 🔴 Falla con: una ruta quitada de la vista que no queda en ningún lado, o un texto cortado que el detalle no trae.
test('SignatureQuestion_CutOrHidden_AlwaysInDetail (8.275 pase A, B) @story-8.275 @ac-7 @ac-13', () => {
  const q = oa.cuadroDe({ firma: 'plan-approval', destino: 'ses-a', que: 'aprobar el plan', huella: 'ab12cd34', queHace: ['Edita /Users/x/proj/src/a.js y listo'],
    nota: '(EACCES en /Users/x/n.md)', siSaleMal: 'borra /Users/x/data.db', cita: 'mirá /Users/x/a.md', revision: { linea: `r${'evisado '.repeat(40)}`, detalle: ['- falla en /Users/x/b.md'] } });
  for (const ruta of ['/Users/x/proj/src/a.js', '/Users/x/n.md', '/Users/x/data.db', '/Users/x/a.md', '/Users/x/b.md']) {
    assert.ok(!q.pregunta.includes(ruta), `${ruta} en la pregunta`);
    assert.ok(q.detalle.some((l) => l.includes(ruta)), `${ruta} no está en el detalle: ${JSON.stringify(q.detalle)}`);
  }
  assert.ok(q.pregunta.includes(SIGUE_EN_EL_DETALLE), q.pregunta);
  assert.ok(q.detalle.some((l) => l.includes('evisado '.repeat(40).trim())), 'la línea de la revisión entera');
  // las descripciones del click del dueño, cortadas, también
  const larga = `Pasa: ${'una cosa muy larga '.repeat(15)}`;
  const d = oa.cuadroDe({ firma: 'adhoc-lane:datos', destino: 'ses-a', que: 'dejar pasar', huella: 'ab12cd34', queHace: ['x'], siSaleMal: 'y', clickDelDueno: true, descripciones: [larga, larga] });
  assert.ok(d.pregunta.includes(SIGUE_EN_EL_DETALLE), d.pregunta);
  assert.ok(d.detalle.some((l) => l.includes(larga.trim())), JSON.stringify(d.detalle));
  // con todoQueHace, lo que se aprueba cortado también va al detalle
  const que = `dejar pasar ${'algo largo '.repeat(30)}`;
  const siSaleMal = `se guarda ${'algo que no debía '.repeat(15)}`;
  const g = oa.cuadroDe({ firma: 'adhoc-lane:guardado-ajeno', destino: 'ses-a', que, huella: 'ab12cd34', queHace: ['x'], todoQueHace: true, siSaleMal, clickDelDueno: true, descripciones: [larga, larga] });
  assert.ok(g.detalle.some((l) => l.includes(que.trim())), JSON.stringify(g.detalle));
  // el guardado ajeno corta «si sale mal» y las opciones como cualquier cuadro: también van al detalle (vuelta 2)
  assert.ok(g.detalle.some((l) => l.includes(siSaleMal.trim())), JSON.stringify(g.detalle));
  assert.ok(g.detalle.some((l) => l.includes(larga.trim())), JSON.stringify(g.detalle));
  // cada renglón del detalle es uno solo
  const s = oa.cuadroDe({ firma: 'save', destino: 'ses-a', que: 'guardar', huella: 'ab12cd34', queHace: ['uno\ndos /Users/x/z.md'], siSaleMal: 'y', cita: 'una\ncita' });
  for (const l of s.detalle) assert.ok(!/\n/.test(l), JSON.stringify(l));
});
const SIGUE_EN_EL_DETALLE = '(sigue en el detalle)';

// 🔴 Falla con: un comando de barra («/tycon-merge-to-main») que se muestra sin la barra, como si fuera un archivo.
test('SignatureQuestion_SlashCommand_NotAPath (8.275 pase F) @story-8.275 @ac-7', () => {
  assert.strictEqual(oa.sinRutas('corré /tycon-merge-to-main después'), 'corré /tycon-merge-to-main después');
  assert.strictEqual(oa.sinRutas('en /Users/x/a.md y /etc/hosts'), 'en a.md y hosts');
  assert.strictEqual(oa.sinRutas('el archivo /a.js'), 'el archivo a.js');
  // una ruta con espacios dentro de una carpeta, entera
  assert.strictEqual(oa.sinRutas('en /Users/x/Mis Documentos/la nube/a.md listo'), 'en a.md listo');
  // después de un archivo, la ruta termina: la relativa que sigue no se come (vuelta 2)
  assert.strictEqual(oa.sinRutas('cambia /x/a.js src/b.js y listo'), 'cambia a.js src/b.js y listo');
  // pegada a otro signo, entre comillas tipográficas o de una carpeta de red, también
  assert.strictEqual(oa.sinRutas('ruta: /Users/x/a.md, {/r/b.md} “/r/c.md” \\\\srv\\d\\e.md 2>/r/log; @/r/f.md'), 'ruta: a.md, {b.md} “c.md” e.md 2>log; @f.md');
  // una URL, «host:/ruta» y un comando de barra seguido de una relativa quedan como están (vuelta 3)
  assert.strictEqual(oa.sinRutas('https://host/a/b.js y host:/var/x'), 'https://host/a/b.js y host:/var/x');
  assert.strictEqual(oa.sinRutas('/cmd src/a.js'), '/cmd src/a.js');
  assert.strictEqual(oa.sinRutas('en C:\\a\\b c\\d.txt fin'), 'en d.txt fin');
});

// 🔴 Falla con: un «aprobado» escrito que se niega porque el detalle mostrado junto a la pregunta nombra otra «sesión».
test('SignatureQuestion_DetailNamesNoOtherSession (8.275 pase G) @story-8.275 @ac-13 @ac-17', (t) => {
  const c = corrida(t);
  escribirPlan(c);
  const q = cuadro(c, APRUEBA_PLAN, { firma: 'plan-approval' });
  const mensaje = `${q.pregunta}\n${oa.notasDelCuadro(q).join('\n')}`;
  assert.ok(oa.traeElSello(mensaje, { sello: q.sello, destino: 'ses-a', pregunta: q.pregunta }), mensaje);
  for (const l of q.detalle) assert.doesNotMatch(l, /sesi[oó]n/i, l);
});

// 🔴 Falla con: una anotación con coma («(nuevo, 20 líneas)») partida como si fuera otro archivo, o el detalle de la
//    designación al revés (pase C, D).
test('SignatureQuestion_PlanAnnotationsAndDetailOrder (8.275 pase C, D) @story-8.275 @ac-4 @ac-13', (t) => {
  const plan = ['# Plan', '', '## Qué hace', '', 'Algo.', '', '## Archivos', '', '- scripts/lib/a.js (nuevo, 20 líneas)', '- scripts/lib/b.js, scripts/lib/c.js', ''].join('\n');
  assert.deepStrictEqual(fuentes.seccionesDelPlan(plan).archivos, ['scripts/lib/a.js (nuevo, 20 líneas)', 'scripts/lib/b.js', 'scripts/lib/c.js']);
  const c = corrida(t);
  const q = ow.cuadroPara({ firma: 'designation-set', comando: sh`node ${MARKER} designate-relay`, palabras: ow.canonica(sh`node ${MARKER} designate-relay`), destino: 'ses-a', sesion: 'ses-a', cwd: c.repo, casa: c.casa });
  const enteras = q.detalle.filter((l) => l.startsWith('Qué hace: '));
  assert.ok(/pasa a ser/.test(enteras[0]) && /Su carpeta/.test(enteras[1]), JSON.stringify(q.detalle));
});

// ── 8.287 B: las rutas de la corrida no dependen de la carpeta del proceso ───────────────────────────────────────────

const RUN_DIR = path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'run-dir.js');
const OPEN_RUNS = path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'open-runs.js');
const TRAMO = path.join('.advisors', 'pipeline-runs');
const real = (p) => fs.realpathSync(p);
const dentroDe = (ruta, repo) => path.isAbsolute(ruta) && (ruta.startsWith(repo + path.sep) || ruta.startsWith(real(repo) + path.sep));

/** Corre `codigo` en un proceso hijo con la carpeta de trabajo `cwd` y la casa `casa`; devuelve `{ out, err, status }`. */
function enCarpeta(cwd, casa, codigo, extra = {}) {
  const env = { ...process.env, HOME: casa, USERPROFILE: casa, TYCON_HOME: '', CLAUDE_CODE_SESSION_ID: 'ses-a', ...extra };
  const r = spawnSync(process.execPath, ['-e', codigo], { cwd, env, encoding: 'utf8', input: '' });
  return { out: r.stdout, err: r.stderr, status: r.status };
}

/** El marcador de `ses-a` de la casa, con `cambios` encima. */
function marcadorDe(c, cambios) {
  const f = path.join(c.estado, 'active', 'ses-a.json');
  const m = { ...JSON.parse(fs.readFileSync(f, 'utf8')), ...cambios };
  for (const k of Object.keys(m)) if (m[k] === undefined) delete m[k];
  fs.writeFileSync(f, JSON.stringify(m));
  return m;
}

// 🔴 Falla con: un marcador con la carpeta relativa (`start --repo .`) da una pregunta en la carpeta del repo y otra en la
// de la coordinadora: el click del dueño, dado en el cuadro de la lista, no es «la pregunta que armó el guion».
test('SignatureQuestion_RunSignatures_SameQuestionFromAnyFolder (T1) @story-8.287 @ac-1 @ac-3 @ac-11', (t) => {
  const c = corrida(t);
  escribirPlan(c);
  fs.writeFileSync(path.join(c.runDir, 'findings.json'), JSON.stringify([{ rule_id: 'SEC-C1', severity: 'CRITICAL', file: 'a.js', summary: 'secreto', disposition: 'open' }]));
  fs.mkdirSync(path.join(c.runDir, 'rethink'), { recursive: true });
  fs.writeFileSync(path.join(c.runDir, 'rethink', 'iter-1.json'), JSON.stringify({ iter: 1, repeated: 'vuelve', change: 'se parte' }));
  marcadorDe(c, { runDir: path.join(TRAMO, path.basename(c.runDir)) });
  const otra = temporal(t, 'sigq-otra-');
  const firmas = [
    ['plan-approval', APRUEBA_PLAN],
    ['extra-round', sh`node ${PIPELINE} smart-reloop --iter 1 --extra-round`],
    ['critical-waiver', sh`node ${MARKER} waive-critical --rule SEC-C1 --file a.js --reason "lo cubre otra capa"`],
  ];
  const codigo = `const ow = require(${JSON.stringify(path.join(RAIZ, 'scripts', 'lib', 'owner-window.js'))});
    const firmas = ${JSON.stringify(firmas)};
    process.stdout.write(JSON.stringify(firmas.map(([firma, comando]) => {
      const q = ow.cuadroPara({ firma, comando, palabras: ow.canonica(comando), destino: 'ses-a', sesion: 'ses-a', cwd: process.cwd(), casa: ${JSON.stringify(c.casa)} });
      return { pregunta: q && q.pregunta, opciones: q && q.opciones, sello: q && q.sello, detalle: q && q.detalle };
    })));`;
  const desde = (cwd) => { const r = enCarpeta(cwd, c.casa, codigo); assert.strictEqual(r.status, 0, r.err); return JSON.parse(r.out); };
  const enRepo = desde(c.repo);
  const enOtra = desde(otra);
  firmas.forEach(([firma], i) => {
    assert.ok(enRepo[i].pregunta, `${firma}: sin cuadro`);
    assert.strictEqual(enOtra[i].pregunta, enRepo[i].pregunta, `${firma}: la pregunta cambia con la carpeta`);
    assert.strictEqual(enOtra[i].sello, enRepo[i].sello, `${firma}: el sello cambia con la carpeta`);
    // 8.275: la pregunta dice «Completo en» en palabras; la ruta entera va al detalle, igual desde cualquier carpeta
    assert.deepStrictEqual(enOtra[i].detalle, enRepo[i].detalle, `${firma}: el detalle cambia con la carpeta`);
    const completo = ((enRepo[i].detalle || []).find((l) => l.startsWith('Completo en: ')) || '').slice('Completo en: '.length);
    assert.ok(dentroDe(completo, c.repo), `${firma}: «Completo en» del detalle no es absoluto y del repo: ${completo}`);
  });
  // el click dado en el cuadro armado desde el repo vale para el cuadro armado desde otra carpeta
  const ts = '2026-11-16T10:00:00.000Z';
  oa.anotar(c.casa, { id: 'click-8287', tipo: 'click', sesion: 'ses-a', ts, tool_use_id: 'toolu_8287', pregunta: enRepo[0].pregunta, respuesta: enRepo[0].opciones[0] });
  const r = oa.buscar({ casa: c.casa, sesion: 'ses-a', cuadro: enOtra[0], ahora: Date.parse(ts) + 60000, validar: () => ({ ok: true }) });
  assert.strictEqual(r.ok, true, r.motivo);
});

// 🔴 Falla con: la carpeta relativa del marcador resuelta contra la carpeta del proceso (una igual de otro repo gana), o
// `backend/.advisors/…` resuelto como `<repo>/backend/.advisors/…`.
test('RunDir_RelativeInMarker_ResolvesAgainstItsRepo (T2) @story-8.287 @ac-2 @ac-4', (t) => {
  const c = corrida(t);
  fs.writeFileSync(path.join(c.runDir, 'a.txt'), 'x');
  const nombre = path.basename(c.runDir);
  // otra carpeta de la misma historia, más nueva: la que elige la regla sin marcador
  const nueva = path.join(c.repo, TRAMO, `${pl.runDirKey('9.99', c.ruta).key}-20991231000000`);
  fs.mkdirSync(nueva, { recursive: true });
  fs.writeFileSync(path.join(nueva, 'a.txt'), 'x');
  // la carpeta del proceso tiene una carpeta relativa igual, de otro repo
  const otra = temporal(t, 'sigq-otra-');
  fs.mkdirSync(path.join(otra, TRAMO, nombre), { recursive: true });
  const base = JSON.parse(fs.readFileSync(path.join(c.estado, 'active', 'ses-a.json'), 'utf8'));
  const resolver = (m) => enCarpeta(otra, c.casa, `const rd = require(${JSON.stringify(RUN_DIR)});
    process.stdout.write(String(rd.resolveRunDir(${JSON.stringify(c.repo)}, '9.99', false, ${JSON.stringify(c.ruta)}, { marker: ${JSON.stringify(m)} })));`);
  for (const rel of [path.join(TRAMO, nombre), path.join('backend', TRAMO, nombre)]) {
    const r = resolver({ ...base, runDir: rel });
    assert.strictEqual(r.status, 0, r.err);
    assert.strictEqual(r.out, c.runDir, `${rel}: no es la carpeta del repo del marcador`);
  }
  // un marcador viejo sin el repo pero con la historia absoluta: el repo es el de la historia, nunca la carpeta del proceso
  {
    const r = resolver((({ repoPath: _r, ...resto }) => ({ ...resto, runDir: path.join(TRAMO, nombre) }))(base));
    assert.strictEqual(r.status, 0, r.err);
    assert.strictEqual(r.out, c.runDir, 'sin repoPath, la carpeta relativa se ubica en el repo de la historia');
  }
  for (const m of [{ ...base, runDir: path.join('otra', 'forma', nombre) }]) {
    const r = resolver(m);
    assert.strictEqual(r.status, 0, r.err);
    assert.strictEqual(r.out, nueva, `${JSON.stringify(m)}: tenía que caer en la regla sin marcador`);
    assert.match(r.err, /Uso la regla sin marcador/, 'la regla sin marcador elige sin decir por qué');
  }
  // pase adversarial: un marcador roto con la carpeta que no es texto no tira; sigue la regla sin marcador, como antes
  for (const runDir of [true, { a: 1 }, 5]) {
    const r = resolver({ ...base, runDir });
    assert.strictEqual(r.status, 0, `${JSON.stringify(runDir)}: ${r.err}`);
    assert.strictEqual(r.out, nueva, `${JSON.stringify(runDir)}: tenía que caer en la regla sin marcador`);
  }
});

const { modoPredeterminado } = require(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'tests', 'lib', 'mode-run.js'));

/** Una HOME con el arnés y un repo git de juguete con historias `9.91`…, en `<base>/repo`; corre los guiones reales. */
function arnes(t) {
  const base = temporal(t, 'sigq-arnes-');
  const home = path.join(base, 'home');
  const repo = path.join(base, 'repo');
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.symlinkSync(RAIZ, path.join(home, '.claude', 'agent-skills'));
  fs.symlinkSync(RAIZ, path.join(home, '.claude', 'tycon-harness'));
  fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'src'));
  const FECHA = '2026-01-01T10:00:00';
  const git = (...a) => spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-C', repo, ...a], {
    stdio: 'ignore', env: { ...process.env, GIT_AUTHOR_DATE: FECHA, GIT_COMMITTER_DATE: FECHA } });
  git('init', '-q', '-b', 'feat/x');
  git('config', 'user.email', 't@t');
  git('config', 'user.name', 't');
  const historia = (n) => {
    const f = path.join(repo, 'specs', `story-${n}-rutas.md`);
    fs.writeFileSync(f, ['---', `story: "${n}"`, 'title: "rutas"', 'status: ready-for-dev', 'files_to_modify:', '  - src/a.js', '---',
      `# Story ${n}`, '', '### Tests', '', '| # | Test |', '|---|---|', '| T1 | a |', '', '## Dev Agent Record', ''].join('\n'));
    return f;
  };
  const historias = { 9.91: historia('9.91'), 9.92: historia('9.92'), 9.93: historia('9.93') };
  fs.writeFileSync(path.join(repo, 'src', 'a.js'), 'module.exports = 1;\n');
  git('add', '.');
  git('commit', '-qm', 'inicio');
  // con la llave de los modos prendida, las ejecuciones abren con el modo predeterminado ya elegido
  const modo = modoPredeterminado({ casa: home, dir: repo });
  const env = (sid, extra = {}) => {
    const e = { ...process.env };
    for (const k of Object.keys(e)) if (/^TYCON_|^CODEX_SESSION_ID$|^CLAUDE_CODE_SESSION_ID$/.test(k)) delete e[k];
    Object.assign(e, { HOME: home, USERPROFILE: home, TYCON_LANE_LLM: '0', TYCON_HOME: '', TYCON_TIME_TRACKING: 'none',
      TYCON_MUTATION_CHECK: 'off', TYCON_GUIDES_DIR: RAIZ, ...modo.env });
    if (sid) e.CLAUDE_CODE_SESSION_ID = sid;
    return Object.assign(e, extra);
  };
  const correr = (script, args, sid, { cwd = repo, extra } = {}) => spawnSync(process.execPath,
    [path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', script), ...args], { encoding: 'utf8', env: env(sid, extra), input: '', cwd });
  const estado = require(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js')).stateDir(home);
  const activo = (sid) => path.join(estado, 'active', `${sid}.json`);
  const leer = (sid) => JSON.parse(fs.readFileSync(activo(sid), 'utf8'));
  const escribir = (sid, m) => { fs.mkdirSync(path.join(estado, 'active'), { recursive: true }); fs.writeFileSync(activo(sid), JSON.stringify(m)); };
  const aperturas = (sid) => fs.readFileSync(path.join(estado, 'gates.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
    .filter((e) => e.name === 'run-open' && e.sesion === sid);
  const carpeta = (n, sello) => { const d = path.join(repo, TRAMO, `${n}-${sello}`); fs.mkdirSync(d, { recursive: true }); return d; };
  return { base, home, repo, historias, estado, correr, activo, leer, escribir, aperturas, carpeta };
}

// 🔴 Falla con: `start --repo .` (o `--repo <subcarpeta>`) que guarda `.advisors/…` relativo, o un `set` desde otra
// carpeta que pierde la carpeta vieja por buscarla en la carpeta del proceso.
test('Marker_RelativeRepo_StoresAbsoluteRunDir (T3) @story-8.287 @ac-5', (t) => {
  const A = arnes(t);
  const uno = A.correr('pipeline.js', ['start', '--story', A.historias['9.91'], '--repo', '.', '--brief'], 's-uno');
  assert.strictEqual(uno.status, 0, uno.stderr + uno.stdout);
  assert.ok(dentroDe(A.leer('s-uno').runDir, A.repo), `con --repo .: ${A.leer('s-uno').runDir}`);
  const dos = A.correr('pipeline.js', ['start', '--story', A.historias['9.92'], '--repo', 'repo', '--brief'], 's-dos', { cwd: A.base });
  assert.strictEqual(dos.status, 0, dos.stderr + dos.stdout);
  assert.ok(dentroDe(A.leer('s-dos').runDir, A.repo), `con --repo <subcarpeta>: ${A.leer('s-dos').runDir}`);
  // un marcador de antes, con la carpeta relativa que existe bajo su repo: `set` desde otra carpeta la conserva, absoluta
  const vieja = A.carpeta('9.93', '20261101000000');
  A.escribir('s-tres', { storyId: '9.93', storyPath: A.historias['9.93'], repoPath: A.repo, runDir: path.join(TRAMO, path.basename(vieja)),
    sessionId: 's-tres', startedAt: '2026-11-01T00:00:00Z', stepScheme: 2, stepsCompleted: ['start'], stepsPending: ['validate-story'] });
  const otra = temporal(t, 'sigq-otra-');
  const antes = fs.readdirSync(path.join(A.repo, TRAMO)).length;
  const r = A.correr('marker.js', ['set', JSON.stringify({ storyId: '9.93', storyPath: A.historias['9.93'], repoPath: A.repo, runDir: path.join(A.repo, TRAMO, '9.93-20991231000000') })], 's-tres', { cwd: otra });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(A.leer('s-tres').runDir, vieja, 'el set perdió la carpeta vieja');
  assert.strictEqual(fs.readdirSync(path.join(A.repo, TRAMO)).length, antes, 'el set abrió otra carpeta');
  // una vieja que no se ubica (otra forma) o que ya no está en disco no se toma: gana la nueva, absoluta
  const nueva = path.join(A.repo, TRAMO, '9.93-20991231000001');
  for (const [sid, runDirViejo] of [['s-forma', path.join('otra', 'forma')], ['s-borrada', path.join(TRAMO, '9.93-20261101000009')]]) {
    fs.mkdirSync(path.join(otra, runDirViejo), { recursive: true });
    A.escribir(sid, { storyId: '9.93', storyPath: A.historias['9.93'], repoPath: A.repo, runDir: runDirViejo, sessionId: sid,
      startedAt: '2026-11-01T00:00:00Z', stepScheme: 2, stepsCompleted: ['start'], stepsPending: ['validate-story'] });
    const s = A.correr('marker.js', ['set', JSON.stringify({ storyId: '9.93', storyPath: A.historias['9.93'], repoPath: A.repo, runDir: nueva })], sid, { cwd: otra });
    assert.strictEqual(s.status, 0, s.stderr);
    assert.strictEqual(A.leer(sid).runDir, nueva, `${sid}: la vieja se buscó en la carpeta del proceso`);
  }
  // pase adversarial: un `set` sin repo, con la carpeta absoluta y la historia relativa, toma el repo de la carpeta
  for (const [sid, repoPath] of [['s-sin-repo', undefined], ['s-repo-vacio', '']]) {
    const s = A.correr('marker.js', ['set', JSON.stringify({ storyId: '9.93', storyPath: path.join('specs', 'story-9.93-rutas.md'),
      ...(repoPath === undefined ? {} : { repoPath }), runDir: path.join(A.repo, TRAMO, '9.93-20991231000002') })], sid, { cwd: otra });
    assert.strictEqual(s.status, 0, s.stderr);
    assert.strictEqual(A.leer(sid).repoPath, A.repo, `${sid}: el repo salió de la carpeta del proceso`);
    assert.strictEqual(A.leer(sid).storyPath, A.historias['9.93'], `${sid}: la historia se ubicó contra otro repo`);
  }
});

// 🔴 Falla con: un escritor del marcador o de la apertura que guarda una ruta relativa, o que la resuelve contra la
// carpeta del proceso; un restore que pierde la apertura vieja por no encontrar su copia.
test('RunPaths_EveryWriter_StoresAbsolute (T7) @story-8.287 @ac-12', (t) => {
  const rd = require(RUN_DIR);
  // la función única, sobre las formas de la regla (sin carpeta del proceso)
  // absolutas de verdad: en Windows llevan unidad (`\x\repo` se lee como la carpeta de la unidad X: de Git Bash)
  const R = path.resolve(path.sep, 'x', 'repo');
  const B = path.resolve(path.sep, 'x', 'backend');
  const abs = (repo, n = 'k-1') => path.join(repo, TRAMO, n);
  assert.strictEqual(rd.rutasDeLaCorrida({ repoPath: '.', runDir: abs(R) }).repoPath, R);
  assert.strictEqual(rd.rutasDeLaCorrida({ runDir: abs(R) }).repoPath, R);
  assert.strictEqual(rd.rutasDeLaCorrida({ repoPath: B, runDir: path.join('backend', TRAMO, 'k-1') }).runDir, abs(B));
  const doble = path.resolve(path.sep, 'a', TRAMO, 'z');
  assert.strictEqual(rd.rutasDeLaCorrida({ runDir: abs(doble) }).repoPath, doble, 'con el tramo dos veces, el repo es lo de antes del último');
  assert.strictEqual(rd.rutasDeLaCorrida({ repoPath: R, runDir: abs(R), storyPath: path.join('specs', 's.md') }).storyPath, path.join(R, 'specs', 's.md'));
  const rara = rd.rutasDeLaCorrida({ runDir: path.join('otra', 'forma') });
  assert.ok(rara.motivo, 'una carpeta de otra forma y sin repo no se puede ubicar, y lo dice');
  assert.strictEqual(rara.runDir, path.join('otra', 'forma'));
  // `.` y `..` no son el nombre de una carpeta de corrida: llevarían fuera de las carpetas del repo
  for (const punto of ['.', '..']) {
    const r = rd.rutasDeLaCorrida({ repoPath: R, runDir: `${TRAMO}/${punto}` });
    assert.ok(r.motivo && !path.isAbsolute(r.runDir), `«${punto}» se tomó como carpeta de corrida: ${r.runDir}`);
    // armada como texto, sin normalizar: `path.join` ya borraría el `..` antes de llegar a la función
    assert.strictEqual(rd.rutasDeLaCorrida({ runDir: `${R}${path.sep}${TRAMO}${path.sep}${punto}` }).repoPath, undefined, `«${punto}» dio un repo`);
  }
  // una carpeta guardada con el otro separador se ubica igual
  assert.strictEqual(rd.rutasDeLaCorrida({ repoPath: R, runDir: 'backend\\.advisors\\pipeline-runs\\k-1' }).runDir, abs(R));
  // sin repo absoluto: el repo relativo y la historia relativa no se ubican, y lo dice
  assert.match(rd.rutasDeLaCorrida({ repoPath: '.', runDir: path.join(TRAMO, 'k-1') }).motivo || '', /repo de la corrida \(\.\) es relativo/);
  assert.match(rd.rutasDeLaCorrida({ storyPath: path.join('specs', 's.md') }).motivo || '', /historia de la corrida/);
  // el `motivo` propio de un marcador se conserva; el de las rutas no se guarda
  assert.strictEqual(rd.marcadorConRutas({ storyId: '1', repoPath: R, runDir: abs(R), motivo: 'el suyo' }).motivo, 'el suyo');
  assert.ok(!('motivo' in rd.marcadorConRutas({ storyId: '1', runDir: path.join('otra', 'forma') })), 'el motivo de las rutas quedó en el marcador');
  // quien escribe el marcador (`avisar`) dice la ruta que no pudo ubicar; sin `avisar`, calla (es una lectura)
  const dicho = [];
  const escribir = process.stderr.write;
  process.stderr.write = (s) => { dicho.push(String(s)); return true; };
  try {
    rd.marcadorConRutas({ storyId: '1', runDir: path.join('otra', 'forma') }, { avisar: true });
    rd.marcadorConRutas({ storyId: '2', runDir: path.join('otra', 'forma') });
    rd.marcadorConRutas({ storyId: '3', repoPath: R, runDir: abs(R) }, { avisar: true });
  } finally { process.stderr.write = escribir; }
  assert.strictEqual(dicho.length, 1, dicho.join(''));
  assert.match(dicho[0], /historia 1: la carpeta de la corrida .* es relativa/);

  const A = arnes(t);
  const otra = temporal(t, 'sigq-otra-');
  // start: la apertura con el repo absoluto
  const s = A.correr('pipeline.js', ['start', '--story', A.historias['9.91'], '--repo', '.', '--brief'], 's-uno');
  assert.strictEqual(s.status, 0, s.stderr + s.stdout);
  const ap = A.aperturas('s-uno').pop();
  assert.ok(path.isAbsolute(ap.repo) && path.isAbsolute(ap.runDir) && path.isAbsolute(ap.storyPath), JSON.stringify(ap));

  // abrir y cerrar, con la casa de la prueba
  const or = require(OPEN_RUNS);
  const k = A.carpeta('9.92', '20261102000000');
  or.abrir({ sid: 's-abre', story: '9.92', storyPath: path.join('specs', 'story-9.92-rutas.md'), repo: A.repo, runDir: path.join(TRAMO, path.basename(k)), home: A.home });
  const abierta = A.aperturas('s-abre').pop();
  assert.strictEqual(abierta.runDir, k);
  assert.strictEqual(abierta.storyPath, A.historias['9.92']);
  assert.ok(fs.existsSync(path.join(k, 'run-open.json')), 'abrir no dejó la copia en la carpeta del repo');
  assert.throws(() => or.abrir({ sid: 's-sin-repo', story: '9.92', runDir: path.join(TRAMO, 'k-9'), home: A.home }), /repo/);
  assert.strictEqual(A.aperturas('s-sin-repo').length, 0, 'abrir sin repo absoluto anotó igual');
  or.cerrar({ sid: 's-abre', sesion: 's-abre', runDir: path.join(TRAMO, path.basename(k)), story: '9.92', estado: 'abortada', home: A.home, extra: { repoPath: A.repo } });
  assert.ok(!fs.existsSync(path.join(k, 'run-open.json')), 'cerrar con el repo no encontró la copia');
  // sin el repo: anota el cierre, dice que la carpeta no se ubicó y no busca la copia (en la carpeta del proceso tampoco)
  const k2 = A.carpeta('9.92', '20261102000001');
  or.abrir({ sid: 's-abre2', story: '9.92', repo: A.repo, runDir: k2, home: A.home });
  const previo = process.cwd();
  process.chdir(A.repo);
  try { or.cerrar({ sid: 's-abre2', sesion: 's-abre2', runDir: path.join(TRAMO, path.basename(k2)), story: '9.92', estado: 'abortada', home: A.home }); } finally { process.chdir(previo); }
  assert.ok(fs.existsSync(path.join(k2, 'run-open.json')), 'cerrar sin repo buscó la copia en la carpeta del proceso');
  const cierre = fs.readFileSync(path.join(A.estado, 'gates.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
    .filter((e) => e.name === 'run-close' && e.sesion === 's-abre2').pop();
  assert.strictEqual(cierre && cierre.carpetaSinUbicar, true, JSON.stringify(cierre));

  // restore: aperturas viejas (repo «.» o sin repo), una copia podada relativa y una que no se puede ubicar
  const gates = path.join(A.estado, 'gates.log');
  const vieja = (sid, n, conRepo) => {
    const d = A.carpeta(n, '20261103000000');
    const ev = { sesion: sid, story: n, storyPath: A.historias[n], ...(conRepo ? { repo: '.' } : {}), runDir: d, ts: '2026-11-03T00:00:00.000Z' };
    fs.appendFileSync(gates, JSON.stringify({ ...ev, sessionId: sid, name: 'run-open' }) + '\n');
    fs.writeFileSync(path.join(d, 'run-open.json'), JSON.stringify(ev));
    return d;
  };
  const restaurar = (origen, destino) => A.correr('marker.js', ['restore', origen], destino, { cwd: otra, extra: conVentana({}) });
  for (const [origen, destino, n, conRepo] of [['s-vieja', 's-r1', '9.92', true], ['s-sin-repo2', 's-r2', '9.93', false]]) {
    const d = vieja(origen, n, conRepo);
    const r = restaurar(origen, destino);
    assert.strictEqual(r.status, 0, r.stderr);
    const m = A.leer(destino);
    assert.strictEqual(m.repoPath, A.repo, `${origen}: repo`);
    assert.strictEqual(m.runDir, d, `${origen}: carpeta`);
    assert.ok(!fs.existsSync(path.join(d, 'run-open.json')) || JSON.parse(fs.readFileSync(path.join(d, 'run-open.json'), 'utf8')).sesion === destino,
      `${origen}: la apertura vieja quedó sin cerrar`);
  }
  fs.mkdirSync(path.join(A.estado, 'pruned'), { recursive: true });
  const p = A.carpeta('9.91', '20261104000000');
  fs.writeFileSync(path.join(A.estado, 'pruned', 's-podada.json'), JSON.stringify({ storyId: '9.91', storyPath: A.historias['9.91'], repoPath: A.repo,
    runDir: path.join(TRAMO, path.basename(p)), sessionId: 's-podada', startedAt: '2026-11-04T00:00:00Z', lastTouch: '2026-11-04T01:00:00Z',
    stepScheme: 2, stepsCompleted: ['start'], stepsPending: ['validate-story'] }));
  const rp = restaurar('s-podada', 's-r3');
  assert.strictEqual(rp.status, 0, rp.stderr);
  assert.strictEqual(A.leer('s-r3').runDir, p);
  fs.writeFileSync(path.join(A.estado, 'pruned', 's-rara.json'), JSON.stringify({ storyId: '9.91', storyPath: A.historias['9.91'],
    runDir: path.join('otra', 'forma'), sessionId: 's-rara', startedAt: '2026-11-04T00:00:00Z', lastTouch: '2026-11-04T01:00:00Z' }));
  // una copia de la apertura con rutas relativas: con el repo absoluto se ubica; sin él, se dice y se usa el registro
  const cp = A.carpeta('9.93', '20261104000001');
  const evc = { sesion: 's-copia', story: '9.93', storyPath: A.historias['9.93'], repo: A.repo, runDir: cp, ts: '2026-11-04T00:00:00.000Z' };
  fs.appendFileSync(gates, JSON.stringify({ ...evc, sessionId: 's-copia', name: 'run-open' }) + '\n');
  fs.writeFileSync(path.join(cp, 'run-open.json'), JSON.stringify({ ...evc, repo: '.', runDir: path.join('x', 'y') }));
  const rc = restaurar('s-copia', 's-r5');
  assert.strictEqual(rc.status, 0, rc.stderr);
  assert.match(rc.stderr, /la copia de la apertura no se puede ubicar/);
  assert.strictEqual(A.leer('s-r5').runDir, cp);
  const rr = restaurar('s-rara', 's-r4');
  assert.notStrictEqual(rr.status, 0, 'el restore sin forma de ubicar la carpeta escribió igual');
  assert.match(rr.stderr, /no puedo ubicar|no se puede ubicar/);
  assert.ok(!fs.existsSync(A.activo('s-r4')), 'quedó un marcador a medias');

  // adopt-session y set: el marcador y la apertura nuevos, absolutos
  const ad = A.carpeta('9.93', '20261105000000');
  A.escribir('s-otra', { storyId: '9.93', storyPath: A.historias['9.93'], repoPath: A.repo, runDir: path.join(TRAMO, path.basename(ad)), sessionId: 's-otra',
    startedAt: '2026-11-05T00:00:00Z', stepScheme: 2, stepsCompleted: ['start'], stepsPending: ['validate-story'] });
  const a = A.correr('marker.js', ['adopt-session', 's-otra'], 's-adopta', { cwd: otra });
  assert.strictEqual(a.status, 0, a.stderr);
  assert.strictEqual(A.leer('s-adopta').runDir, ad);
  assert.strictEqual(A.aperturas('s-adopta').pop().runDir, ad);
  const st = A.correr('marker.js', ['set', JSON.stringify({ storyId: '9.92', storyPath: A.historias['9.92'], repoPath: '.', runDir: path.join(A.repo, TRAMO, '9.92-20261106000000') })], 's-set', { cwd: otra });
  assert.strictEqual(st.status, 0, st.stderr);
  assert.strictEqual(A.leer('s-set').repoPath, A.repo, 'set guardó el repo contra la carpeta del proceso');

  // la reescritura del marcador en el freno del cierre (batch-scope.js): el diff entero sale delicado con el plan delegado
  const raiz = temporal(t, 'sigq-cierre-');
  const origen = path.join(raiz, 'origen.git');
  const repo = path.join(raiz, 'repo');
  const g = (...a) => spawnSync('git', ['-C', repo, ...a], { encoding: 'utf8' });
  spawnSync('git', ['init', '-q', '--bare', '-b', 'main', origen]);
  spawnSync('git', ['init', '-q', '-b', 'main', repo]);
  g('remote', 'add', 'origin', origen);
  fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });
  const historia = path.join(repo, 'specs', 'story-9.94-rutas.md');
  fs.writeFileSync(historia, ['---', 'story: "9.94"', 'title: "rutas"', 'status: in-progress', '---', '', '# Story 9.94', ''].join('\n'));
  g('add', '.');
  g('-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-qm', 'base');
  g('push', '-q', 'origin', 'main');
  g('switch', '-q', '-c', 'feat/x');
  const freno = path.join(repo, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'story-gate.js');
  fs.mkdirSync(path.dirname(freno), { recursive: true });
  fs.writeFileSync(freno, 'x\n');
  g('add', '.');
  const estado = path.join(raiz, 'home', '.claude', '.tycon-pipeline');
  fs.mkdirSync(path.join(estado, 'active'), { recursive: true });
  const markerPath = path.join(estado, 'active', 'sc.json');
  fs.writeFileSync(markerPath, JSON.stringify({ storyId: '9.94', storyPath: historia, repoPath: repo, runDir: path.join(TRAMO, '9.94-20261107000000'),
    startedAt: new Date().toISOString(), stepScheme: 2, stepsCompleted: ['start', 'validate-story', 'plan', 'approve-plan', 'implement'], stepsPending: ['prepare-commit'],
    planApproval: { mode: 'revision', text: 'revisión', at: new Date().toISOString(), revision: { id: 'x', lanzo: 'coord' } } }));
  const f = require(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'batch-scope.js')).frenoDelCierre({ markerPath, estado, sid: 'sc' });
  assert.ok(f && /delicado/.test(f.texto), `el freno del cierre no reescribió el marcador: ${JSON.stringify(f)}`);
  assert.strictEqual(JSON.parse(fs.readFileSync(markerPath, 'utf8')).runDir, path.join(repo, TRAMO, '9.94-20261107000000'));
});

// 🔴 Falla con: un marcador vivo escrito antes de la 8.287 B, con rutas relativas, leído contra la carpeta del proceso.
test('RunPaths_OldRelativeMarker_ReadAbsolute (T8) @story-8.287 @ac-13', (t) => {
  const c = corrida(t);
  // el repo se llama «backend» y la carpeta trae el repo adelante, como la guardaba `start --repo backend`
  const backend = path.join(path.dirname(c.repo), 'backend');
  fs.renameSync(c.repo, backend);
  const runDir = path.join(backend, TRAMO, path.basename(c.runDir));
  const rel = path.join('backend', TRAMO, path.basename(c.runDir));
  marcadorDe(c, { repoPath: backend, storyPath: path.join(backend, 'specs', path.basename(c.ruta)), runDir: rel });
  const otra = temporal(t, 'sigq-otra-');
  const pipelineJs = JSON.stringify(PIPELINE);
  const lecturas = enCarpeta(otra, c.casa, `const pl = require(${pipelineJs});
    const rd = require(${JSON.stringify(RUN_DIR)});
    const s = pl.readSessionMarker(); const e = pl.readSessionMarkerStrict();
    process.stdout.write(JSON.stringify([s && s.runDir, e && e.marcador && e.marcador.runDir,
      rd.resolveRunDir(${JSON.stringify(backend)}, '9.99', false, ${JSON.stringify(path.join(backend, 'specs', path.basename(c.ruta)))}, { sessionId: 'ses-a' })]));`);
  assert.strictEqual(lecturas.status, 0, lecturas.err);
  for (const leido of JSON.parse(lecturas.out)) assert.strictEqual(leido, runDir);
  const get = enCarpeta(otra, c.casa, `require('child_process').execFileSync(process.execPath, [${JSON.stringify(MARKER)}, 'get'], { stdio: 'inherit' });`);
  assert.strictEqual(get.status, 0, get.err);
  assert.strictEqual(JSON.parse(get.out).runDir, runDir, 'marker.js get (readMarker)');
  // pase adversarial: el marcador del archivo único de antes (active.json, de transición) también se lee absoluto
  const legado = enCarpeta(otra, c.casa, `const fs = require('fs'), path = require('path');
    const estado = ${JSON.stringify(c.estado)};
    fs.writeFileSync(path.join(estado, 'active.json'), JSON.stringify({ 'ses-legado': ${JSON.stringify({ storyId: '9.99', repoPath: backend, runDir: rel, storyPath: path.join('specs', path.basename(c.ruta)) })} }));
    require('child_process').execFileSync(process.execPath, [${JSON.stringify(MARKER)}, 'get'], { stdio: 'inherit', env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'ses-legado' } });`);
  assert.strictEqual(legado.status, 0, legado.err);
  const ml = JSON.parse(legado.out);
  assert.strictEqual(ml.runDir, runDir, 'readMarker (archivo único de antes)');
  assert.strictEqual(ml.storyPath, path.join(backend, 'specs', path.basename(c.ruta)));
  fs.unlinkSync(path.join(c.estado, 'active.json'));
  // `cerrarEjecucion` por la lectura común: `clear` cierra la apertura de esa carpeta (su copia se borra)
  require(OPEN_RUNS).abrir({ sid: 'ses-a', story: '9.99', repo: backend, runDir, home: c.casa });
  const clear = enCarpeta(otra, c.casa, `require('child_process').execFileSync(process.execPath, [${JSON.stringify(MARKER)}, 'clear'], { stdio: 'inherit' });`);
  assert.strictEqual(clear.status, 0, clear.err);
  assert.ok(!fs.existsSync(path.join(runDir, 'run-open.json')), 'el cierre no encontró la apertura de esa carpeta');
});

// ── volver a aprobar la maqueta: su propio cuadro, no el del plan ──────────────────────────────────────────────────
const MOCKUP_JS = path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'mockup.js');
// una historia con pantalla: la que tiene maqueta
const CON_PANTALLA = ['files_to_modify:', '  - src/components/Facturas.tsx'];
const APRUEBA_MAQUETA = sh`node ${MARKER} approve-mockup --approved "pido el click del dueño para la maqueta nueva"`;
// el modelo de la maqueta; `texto` cambia lo que se compara con la pantalla, `estado` sólo el dibujo
const modeloMaqueta = ({ texto = 'Guardar', estado = 'con facturas' } = {}) => JSON.stringify({ title: 'Facturas', screens: [{ name: 'Lista de facturas', state: estado, elements: [{ kind: 'heading', text: 'Facturas' }, { kind: 'button', text: texto }] }] });
function armarMaqueta(c, modelo) {
  const r = spawnSync('node', [MOCKUP_JS, 'render', '--data', '-', '--story', c.ruta], { encoding: 'utf8', input: modelo, env: { ...process.env, HOME: c.casa } });
  assert.strictEqual(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}
// el commit de laboratorio: identidad y fechas fijas, sin el mantenimiento automático de git
const commitDeLab = (repo) => {
  const env = { ...process.env, GIT_AUTHOR_NAME: 'lab', GIT_AUTHOR_EMAIL: 'lab@example.invalid', GIT_COMMITTER_NAME: 'lab', GIT_COMMITTER_EMAIL: 'lab@example.invalid', GIT_AUTHOR_DATE: '2026-11-04T12:00:00Z', GIT_COMMITTER_DATE: '2026-11-04T12:00:00Z' };
  for (const a of [['add', '-A'], ['commit', '-q', '-m', 'maqueta aprobada']]) assert.strictEqual(spawnSync('git', ['-c', 'maintenance.auto=false', '-C', repo, ...a], { env }).status, 0, a.join(' '));
};
// la aprobación anterior, en el marcador de la sesión (como la deja marker.js)
const aprobadaCon = (c, sha256) => {
  const f = path.join(c.estado, 'active', 'ses-a.json');
  fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), mockupApproval: { sha256, mode: 'user' } }));
};

// 🔴 Falla con: el cuadro del plan («¿Aprobar el plan de una story?», su revisión) para volver a aprobar la maqueta.
test('SignatureQuestion_ApproveMockup_OwnBox_NamesFingerprintsAndTexts', (t) => {
  const c = corrida(t, { extraHistoria: CON_PANTALLA });
  const v1 = armarMaqueta(c, modeloMaqueta());
  aprobadaCon(c, v1.sha256);
  commitDeLab(c.repo);
  const v2 = armarMaqueta(c, modeloMaqueta({ texto: 'Guardar cambios' }));
  const r = cuadro(c, APRUEBA_MAQUETA, { firma: 'plan-approval' });
  const q = r.pregunta;
  assert.ok(q.startsWith('¿Volver a aprobar la maqueta de una story?'), q);
  assert.match(q, /Historia 9\.99/);
  assert.ok(q.includes(`Huella: ${v1.sha256.slice(0, 12)} → ${v2.sha256.slice(0, 12)}`), q);
  assert.match(q, /Cambian los textos que se comparan con la pantalla: sale «Guardar»; entra «Guardar cambios»/);
  assert.match(q, /Si sale mal: se construye contra una maqueta que no querías/);
  // del plan sólo queda el nombre de la firma, al final: ni su pregunta, ni su revisión, ni su archivo
  assert.doesNotMatch(q.replace(/\(firma plan-approval[^)]*\)/, ''), /plan|Revisión automática/i);
  assert.ok(r.detalle.includes(`Completo en: ${v2.out}`), JSON.stringify(r.detalle));
});

test('SignatureQuestion_ApproveMockup_SameTexts_AndUnknown', (t) => {
  const c = corrida(t, { extraHistoria: CON_PANTALLA });
  const v1 = armarMaqueta(c, modeloMaqueta());
  aprobadaCon(c, v1.sha256);
  // la versión aprobada no está en ningún commit: no se sabe qué textos tenía
  armarMaqueta(c, modeloMaqueta({ estado: 'sin facturas' }));
  assert.match(cuadro(c, APRUEBA_MAQUETA, { firma: 'plan-approval' }).pregunta, /No sé si los textos que se comparan con la pantalla son los mismos/);
  // con la aprobada en el último commit, un cambio que sólo toca el dibujo dice que los textos son los mismos
  armarMaqueta(c, modeloMaqueta());
  commitDeLab(c.repo);
  armarMaqueta(c, modeloMaqueta({ estado: 'sin facturas' }));
  assert.match(cuadro(c, APRUEBA_MAQUETA, { firma: 'plan-approval' }).pregunta, /Los textos que se comparan con la pantalla son los mismos: cambió el dibujo/);
  // y el plan sigue con su cuadro
  escribirPlan(c);
  assert.ok(cuadro(c, APRUEBA_PLAN, { firma: 'plan-approval' }).pregunta.startsWith('¿Aprobar el plan de una story?'));
});

test('SignatureQuestion_ApproveMockup_TextsByContent_FirstApprovalFromTheRun', (t) => {
  const c = corrida(t, { extraHistoria: CON_PANTALLA });
  const dos = (orden) => JSON.stringify({ title: 'Facturas', screens: orden.map((n) => ({ name: n, elements: [{ kind: 'heading', text: `Título ${n}` }] })) });
  const v1 = armarMaqueta(c, dos(['Lista', 'Detalle']));
  aprobadaCon(c, v1.sha256);
  commitDeLab(c.repo);
  // las mismas pantallas en otro orden: los textos que se comparan son los mismos
  armarMaqueta(c, dos(['Detalle', 'Lista']));
  assert.match(cuadro(c, APRUEBA_MAQUETA, { firma: 'plan-approval' }).pregunta, /Los textos que se comparan con la pantalla son los mismos/);
  // sin aprobación en la corrida, el archivo de aprobación del repo no dice cuál es la huella aprobada
  const f = path.join(c.estado, 'active', 'ses-a.json');
  const m = JSON.parse(fs.readFileSync(f, 'utf8'));
  delete m.mockupApproval;
  fs.writeFileSync(f, JSON.stringify(m));
  const q = cuadro(c, APRUEBA_MAQUETA, { firma: 'plan-approval' }).pregunta;
  assert.match(q, /Primera aprobación de la maqueta en esta ejecución/);
  assert.doesNotMatch(q, /Huella: [0-9a-f]{12} →/);
});

// ── A10: la firma de controles por rango arma la lista del pedido UNA vez por decisión ──────────────────────────────
// El caso: el freno armaba la lista (`analyze` de run-base-controls.sh) para el cuadro, para la clasificación y para el
// chequeo previo: tres veces, ~3,5 s cada una sobre el arnés, de los 20 s que tiene el freno. Se cuenta cada armado con
// un `git` que anota la consulta que sólo hace `analyze` (`rev-list --parents`).
function repoConPedidoDeControles(t) {
  const r = path.join(temporal(t, 'sigq-rango-'), 'repo');
  const escribir = (rel, texto) => { fs.mkdirSync(path.dirname(path.join(r, rel)), { recursive: true }); fs.writeFileSync(path.join(r, rel), texto); };
  escribir('.githooks/pre-commit-checks', '#!/usr/bin/env bash\nbash "$(git rev-parse --show-toplevel)/scripts/ci/toy-check.sh" || exit 1\n');
  escribir('scripts/ci/toy-check.sh', '#!/usr/bin/env bash\nexit 0\n');
  escribir('scripts/ci/toy-rules.json', '{ "mode": "block" }\n');
  escribir('scripts/ci/controls-from-base.json', JSON.stringify({ hook: '.githooks/pre-commit-checks',
    passes: [{ name: 'pre-commit', mode: 'index', cmd: ['bash', '.githooks/pre-commit-checks'] }],
    controls: [{ name: 'toy', script: 'scripts/ci/toy-check.sh', rules: ['scripts/ci/toy-rules.json'] }], content: [], workflows: [], approvals: '.tycon/control-changes/' }, null, 2));
  const env = { ...process.env, GIT_AUTHOR_NAME: 'lab', GIT_AUTHOR_EMAIL: 'lab@example.invalid', GIT_COMMITTER_NAME: 'lab', GIT_COMMITTER_EMAIL: 'lab@example.invalid', GIT_AUTHOR_DATE: '2026-11-04T12:00:00Z', GIT_COMMITTER_DATE: '2026-11-04T12:00:00Z' };
  // el repo de juguete no trae ganchos: sin la carpeta de ganchos de la máquina, el commit de laboratorio no corre los del arnés
  const g = (...a) => { const x = spawnSync('git', ['-c', 'maintenance.auto=false', '-c', `core.hooksPath=${path.join(r, '.git', 'sin-ganchos')}`, '-C', r, ...a], { env, encoding: 'utf8' }); assert.strictEqual(x.status, 0, `${a.join(' ')}: ${x.stderr}`); return x.stdout.trim(); };
  g('init', '-q', '-b', 'main'); g('add', '-A'); g('commit', '-q', '-m', 'base');
  g('checkout', '-q', '-b', 'pedido');
  escribir('scripts/ci/toy-rules.json', '{ "mode": "warn" }\n');
  g('add', '-A'); g('commit', '-q', '-m', 'afloja el control de juguete');
  return fs.realpathSync(r);
}

/** `git` en el PATH que anota en `log` cada armado de la lista; lo de adentro corre con el git de siempre. */
function gitQueCuenta(t, log) {
  const bin = temporal(t, 'sigq-git-');
  const real = spawnSync('bash', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/bash\nfor a in "$@"; do [ "$a" = "--parents" ] && { echo x >> '${log}'; break; }; done\nexec '${real}' "$@"\n`, { mode: 0o755 });
  const antes = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${antes}`;
  t.after(() => { process.env.PATH = antes; });
}
const armados = (log) => { try { return fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).length; } catch (_) { return 0; } };
const INI = 'Tue Oct 27 10:00:00 2026';
const ARBOL_DEL_FRENO = [{ pid: 1, ppid: 0, inicio: INI, comando: '/sbin/launchd' },
  { pid: 100, ppid: 1, inicio: INI, comando: '/Applications/x/native-binary/claude --output-format stream-json --verbose' },
  { pid: 200, ppid: 100, inicio: INI, comando: '/bin/bash /h/scripts/hooks/safety-guard-pre.sh' },
  { pid: 201, ppid: 200, inicio: INI, comando: 'node /h/scripts/lib/owner-window.js gate' }];
/** La decisión entera del freno ante `cmd`, con la clasificación y el chequeo previo de verdad. */
function decisionDelFreno(t, repo, cmd) {
  const casa = temporal(t, 'sigq-casa-');
  fs.mkdirSync(path.join(casa, '.claude', '.tycon-pipeline', 'active'), { recursive: true });
  const evento = { session_id: 'ses-a', tool_use_id: 'toolu_01', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: cmd }, permission_mode: 'default', cwd: repo };
  // el árbol tiene la forma de Mac: se juzga con sus reglas en cualquier máquina
  return ow.decidir({ evento, escapes: [], arbol: ARBOL_DEL_FRENO, plataforma: 'darwin', pid: 201, casa, delegacion: () => ({ ok: false, motivo: 'sin delegación en la prueba' }), tramite: () => ({ ok: false, motivo: null }) });
}
function huellaDelPedido(repo) {
  const pend = spawnSync('bash', [CONTROLES, 'pending', '--root', repo, '--base', 'main', '--range', 'main...HEAD'], { cwd: repo, encoding: 'utf8' });
  const huella = (/^hash: ([0-9a-f]{64})$/m.exec(pend.stdout) || [])[1];
  assert.ok(huella, pend.stdout + pend.stderr);
  return huella;
}
const porRango = (repo, huella) => sh`bash ${CONTROLES} approve --root ${repo} --base main --range main...HEAD --out .tycon/control-changes/ --expect ${huella}`;
const SIN_BASH = process.platform === 'win32' && 'el git que cuenta es de bash';

// 🔴 Falla con: 3 armados de la lista (el cuadro, la clasificación y el chequeo previo) en lugar de 1.
test('SignatureQuestion_RangeSignature_BuildsTheListOnce (A10)', { skip: SIN_BASH }, (t) => {
  const repo = repoConPedidoDeControles(t);
  const huella = huellaDelPedido(repo);
  const log = path.join(temporal(t, 'sigq-log-'), 'armados');
  gitQueCuenta(t, log);
  const r = decisionDelFreno(t, repo, porRango(repo, huella));
  assert.strictEqual(r.decision, 'ask', r.texto);
  assert.deepStrictEqual(r.firmas, ['control-change']);
  assert.match(r.texto, /Cambia 1 archivo\(s\) de control: \+1 −1 líneas/, 'el cuadro sale de la lista del pedido');
  assert.strictEqual(armados(log), 1, 'la lista del pedido se arma una vez por decisión');
});

// La lista que trae el ambiente vale sólo en el chequeo previo, fuera de la terminal y con el sello de ahora; sobre ella
// se comprueba igual la huella del comando. Una lista falsa nunca da «ok» con otra huella ni llega a escribirse.
test('SignatureQuestion_RangeSignature_ReusedListOnlyInThePrecheck (A10)', { skip: SIN_BASH }, (t) => {
  const repo = repoConPedidoDeControles(t);
  const huella = huellaDelPedido(repo);
  const lista = JSON.parse(spawnSync('bash', [CONTROLES, 'entries', '--root', repo, '--base', 'main', '--range', 'main...HEAD', '--expect', huella], { cwd: repo, encoding: 'utf8' }).stdout);
  assert.ok(lista.sello, 'entries da el sello de los commits de la lista');
  const log = path.join(temporal(t, 'sigq-log-'), 'armados');
  gitQueCuenta(t, log);
  const casa = temporal(t, 'sigq-casa-');
  const correr = (env, extra = []) => {
    fs.rmSync(log, { force: true });
    const args = [CONTROLES, 'approve', '--root', repo, '--base', 'main', '--range', 'main...HEAD', '--out', '.tycon/control-changes/', '--expect', huella, ...extra];
    const r = spawnSync('bash', args, { cwd: repo, encoding: 'utf8', input: '', env: { ...process.env, HOME: casa, TYCON_SIGN_PRECHECK: '', BASE_CONTROLS_PRECHECK_LIST: '', ...env } });
    return { ...r, armados: armados(log), ok: String(r.stdout).includes(ow.PRECHEQUEO_OK) };
  };
  const conLista = (l) => JSON.stringify(l);
  // en el chequeo, con su sello: se reusa sin armarla
  let r = correr({ TYCON_SIGN_PRECHECK: '1', BASE_CONTROLS_PRECHECK_LIST: conLista({ entries: lista.entries, sello: lista.sello }) });
  assert.ok(r.ok, r.stderr);
  assert.strictEqual(r.armados, 0, 'en el chequeo, con su sello, la lista no se vuelve a armar');
  // otro sello (un commit que se movió): se arma de nuevo
  r = correr({ TYCON_SIGN_PRECHECK: '1', BASE_CONTROLS_PRECHECK_LIST: conLista({ entries: lista.entries, sello: '["otro"]' }) });
  assert.ok(r.ok, r.stderr);
  assert.strictEqual(r.armados, 1, 'con otro sello se arma desde el pedido');
  // una lista falsa con el sello bueno: la huella del comando no coincide y el chequeo se niega
  r = correr({ TYCON_SIGN_PRECHECK: '1', BASE_CONTROLS_PRECHECK_LIST: conLista({ entries: [{ path: 'docs/otro.txt', blob: 'borrado' }], sello: lista.sello }) });
  assert.ok(!r.ok && r.status !== 0, `una lista falsa no da «ok»: ${r.stdout}`);
  // fuera del chequeo o con --terminal, la lista del ambiente no cuenta: se arma desde el pedido
  for (const [env, extra] of [[{ BASE_CONTROLS_PRECHECK_LIST: conLista({ entries: lista.entries, sello: lista.sello }) }, []],
    [{ TYCON_SIGN_PRECHECK: '1', BASE_CONTROLS_PRECHECK_LIST: conLista({ entries: lista.entries, sello: lista.sello }) }, ['--terminal']]]) {
    r = correr(env, extra);
    assert.strictEqual(r.armados, 1, `la lista del ambiente no cuenta (${extra.join(' ') || 'sin chequeo'}): ${r.stderr}`);
  }
  assert.ok(!fs.existsSync(path.join(repo, '.tycon', 'control-changes')), 'ninguna corrida escribió una constancia');
});

// ── El cuadro del cambio de control muestra el ESTADO FINAL: de cada renglón, la explicación del commit más nuevo que lo
//    declara, tenga código o no, en un renglón corto sin nombres de archivo ni códigos de regla. Las vueltas de antes van
//    a un archivo (el historial), con su ruta en el detalle. Un riesgo ALTO de una vuelta anterior se dice igual.

/** Un repo de controles con una serie de commits: `[{ archivo?, mensaje }]`, del más viejo al más nuevo. */
function conCommits(t, commits) {
  const { c, git } = repoDeControles(t, ['a=1\n']);
  const base = git('rev-parse', 'HEAD').stdout.trim();
  commits.forEach((k, i) => {
    if (k.archivo) {
      fs.writeFileSync(path.join(c.repo, 'scripts', 'ci', 'ctl.sh'), `a=1\nb=${i}\n`);
      git('add', 'scripts');
      git('commit', '-qm', k.mensaje);
    } else {
      git('commit', '-q', '--allow-empty', '-m', k.mensaje);
    }
  });
  return pideControl(c, base);
}
const explica = (titulo, cambia, porque, riesgo) => [titulo, '', `Cambia-control: ${cambia}`, `Por-que: ${porque}`, `Riesgo: ${riesgo}`].join('\n');
/** El historial que nombra el detalle: su ruta y su texto (null si el detalle no lo nombra). */
function historialDe(q) {
  const linea = (q.detalle || []).find((l) => /^Historial: /.test(l));
  const m = linea && / en (\S+\.md)$/.exec(linea);
  return m ? { ruta: m[1], texto: fs.readFileSync(m[1], 'utf8') } : null;
}
/** Los tres renglones de la explicación, como los ve el dueño. */
const renglones = (pregunta) => ['Qué cambia', 'Por qué', 'Riesgo'].map((r) => (new RegExp(`${r}: ([^?]*?)\\.(?= (?:Por qué|Riesgo|«|\\(firma))`).exec(pregunta) || [])[1] || '');

// 🔴 Falla con: la explicación vieja pegada a la nueva con «·»: el cuadro mostraba las dos versiones y el dueño no sabía
//    cuál firmaba (pedido real: «Corrió con», dos commits que sólo explican, el segundo al día).
test('SignatureQuestion_ControlChange_CorrectedExplanation_OnlyTheNewest', (t) => {
  const porque = 'idea «Ran with» aprobada por el dueño el 6/12; cuando una ejecución sale rara se ve si corrió con un arnés o una regla vieja.';
  const vieja = explica('chore: qué firma el dueño en este pedido',
    'el marcador de cada ejecución suma un dato nuevo, «Corrió con». No cambia ningún paso, freno ni portón: ninguno lee ese dato.',
    porque,
    'bajo. Si la pieza nueva falla, el dato queda «no medido».');
  const nueva = explica('chore: qué firma el dueño en este pedido, al día',
    'el marcador suma «Corrió con», y la pieza que lo arma entra en la lista de lo sensible.',
    porque,
    'bajo. La lista de lo sensible sólo crece.');
  const q = conCommits(t, [
    { mensaje: vieja },
    { archivo: true, mensaje: 'fix: el contrato del marcador conoce «Corrió con»' },
    { mensaje: nueva },
  ]);
  assert.ok(!q.error, q.error);
  assert.match(q.pregunta, /la pieza que lo arma entra en la lista de lo sensible/);
  assert.match(q.pregunta, /La lista de lo sensible sólo crece/);
  assert.ok(!q.pregunta.includes('ninguno lee ese dato'), q.pregunta);
  assert.ok(!sinSello(q).includes('·'), q.pregunta);
  assert.ok(!/reemplaza|Historial/.test(q.pregunta), `el historial va al detalle, no al cuadro: ${q.pregunta}`);
  const h = historialDe(q);
  assert.ok(h, `el detalle nombra el historial: ${(q.detalle || []).join(' | ')}`);
  assert.ok(h.texto.includes('ninguno lee ese dato'), 'la vieja está en el historial');
});

// 🔴 Falla con: «reemplaza 1 explicación(es)» cuando la sesión repite la misma explicación al volver a pedir la firma:
//    no se esconde nada, y el conteo cambiaría la huella del click ya dado.
test('SignatureQuestion_ControlChange_RepeatedExplanation_NotCountedAsReplaced', (t) => {
  const igual = explica('chore: qué firma el dueño en este pedido', 'el cuadro muestra la ruta del diff.', 'el dueño no lo encontraba.', 'bajo.');
  const q = conCommits(t, [{ archivo: true, mensaje: 'fix: la ruta del diff' }, { mensaje: igual }, { mensaje: igual }]);
  assert.ok(!q.error, q.error);
  assert.match(q.pregunta, /muestra la ruta del diff/);
  assert.ok(!(q.detalle || []).some((l) => /^Historial: /.test(l)), `nada que mandar al historial: ${(q.detalle || []).join(' | ')}`);
});

// 🔴 Falla con: un riesgo ALTO de una vuelta de antes escondido porque la explicación más nueva dice «bajo».
test('SignatureQuestion_ControlChange_OlderHighRisk_StillSaid', (t) => {
  const q = conCommits(t, [
    { archivo: true, mensaje: explica('feat: el freno de borrar mira también las carpetas de estado',
      'el freno de borrar frena un rm sobre la carpeta de estado del arnés.',
      'una sesión borró los registros de firmas creyendo que eran temporales.',
      'ALTO. Frena comandos que hoy pasan; una sesión que limpia su carpeta de trabajo puede quedar frenada.') },
    { mensaje: explica('chore: qué firma el dueño en este pedido',
      'el cuadro de la firma muestra la ruta del diff completo.',
      'el dueño no encontraba el diff.',
      'bajo; sólo cambia lo que se muestra.') },
  ]);
  assert.ok(!q.error, q.error);
  assert.match(q.pregunta, /Riesgo: bajo; sólo cambia lo que se muestra; una vuelta anterior lo declaró ALTO\./, q.pregunta);
  assert.ok(!q.pregunta.includes('frena un rm sobre la carpeta de estado'), q.pregunta);
  const h = historialDe(q);
  assert.ok(h && h.texto.includes('frena un rm sobre la carpeta de estado') && h.texto.includes('ALTO. Frena comandos'), 'la vuelta de antes, entera en el historial');
});

// 🔴 Falla con: cinco vueltas de revisión, cada una con su commit de código y su explicación, que llegan al dueño
//    pegadas con «·», con los nombres de los archivos y los códigos de regla.
test('SignatureQuestion_ControlChange_ManyRounds_FinalStateOnly', (t) => {
  const vuelta = (n) => ({ archivo: true, mensaje: explica(`fix: la vuelta ${n} de la revisión`,
    `scripts/ci/run-base-controls.sh lee la declaración de otra forma (vuelta ${n}); el freno GIT-C7 no cambia.`,
    `la revisión ${n} encontró que el juez y el cuadro leían distinto.`,
    `bajo en la vuelta ${n}; más formas de declarar cuentan.`) });
  const q = conCommits(t, [1, 2, 3, 4, 5].map(vuelta));
  assert.ok(!q.error, q.error);
  const [cambia, porque, riesgo] = renglones(q.pregunta);
  assert.match(cambia, /vuelta 5/, q.pregunta);
  assert.match(porque, /revisión 5/, q.pregunta);
  assert.match(riesgo, /vuelta 5/, q.pregunta);
  for (const n of [1, 2, 3, 4]) assert.ok(!q.pregunta.includes(`vuelta ${n}`) && !q.pregunta.includes(`revisión ${n}`), `la vuelta ${n} no va en el cuadro: ${q.pregunta}`);
  assert.ok(!sinSello(q).includes('·'), q.pregunta);
  for (const r of [cambia, porque, riesgo]) assert.ok(r.length <= 140, `un renglón corto (${r.length}): ${r}`);
  assert.ok(!/run-base-controls|\.sh\b|GIT-C7/.test(q.pregunta), `sin nombres de archivo ni códigos de regla: ${q.pregunta}`);
  // lo entero, en el detalle; las cinco vueltas, en el historial
  assert.ok((q.detalle || []).some((l) => l.includes('scripts/ci/run-base-controls.sh lee la declaración de otra forma (vuelta 5)')), (q.detalle || []).join(' | '));
  const h = historialDe(q);
  assert.ok(h, 'el detalle nombra el historial');
  for (const n of [1, 2, 3, 4, 5]) assert.ok(h.texto.includes(`(vuelta ${n})`), `la vuelta ${n} en el historial`);
  assert.ok(!h.ruta.includes(' ') && !q.pregunta.includes(h.ruta), 'la ruta del historial va en el detalle, no en el cuadro');
});

// 🔴 Falla con: un commit que sólo explica, más viejo, mostrado al lado de la explicación de un commit de código más nuevo
//    (pedido real: un commit que sólo explica tres frenos y, después, uno de código que explica otro archivo de control).
test('SignatureQuestion_ControlChange_MixedExplanations_NewestShown', (t) => {
  const q = conCommits(t, [
    { archivo: true, mensaje: 'fix(frenos): tres falsos positivos de comandos reales' },
    { mensaje: explica('chore: qué firma el dueño en este pedido',
      'el freno de BMAD deja pasar un heredoc que sólo escribe un archivo.',
      'los tres frenaron comandos reales del 3/12 que no hacían nada de lo que el freno cuida.',
      'bajo. Un heredoc que corre un shell sigue frenando, con pruebas.') },
    { archivo: true, mensaje: explica('ci: controls-from-base.json suma la parte nueva del freno',
      'el inventario suma la parte nueva del freno, que pide firma\nen cada cambio, como las otras 14 partes.',
      'la regla de los frenos: piden firma en cada cambio.',
      'ninguno hacia afuera; es más estricto.') },
  ]);
  assert.ok(!q.error, q.error);
  assert.match(q.pregunta, /el inventario suma la parte nueva del freno, que pide firma en cada cambio/, q.pregunta);
  assert.ok(!q.pregunta.includes('heredoc'), q.pregunta);
  const h = historialDe(q);
  assert.ok(h && h.texto.includes('deja pasar un heredoc que sólo escribe un archivo'), 'la vuelta de antes, en el historial');
});

// ── El tope duro del cuadro de un cambio de control: la pregunta, con su sello, nunca pasa LARGO_EN_TELEFONO. El sello
//    lleva el id real de la sesión (36 letras) y la huella entera, que es como llega al dueño.
const SESION_REAL = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
/** Como conCommits, con un id de sesión de 36 letras en el sello. */
function conCommitsSesionReal(t, commits) {
  const { c, git } = repoDeControles(t, ['a=1\n']);
  const base = git('rev-parse', 'HEAD').stdout.trim();
  commits.forEach((k, i) => {
    if (k.archivo) {
      fs.writeFileSync(path.join(c.repo, 'scripts', 'ci', 'ctl.sh'), `a=1\nb=${i}\n`);
      git('add', 'scripts');
      git('commit', '-qm', k.mensaje);
    } else git('commit', '-q', '--allow-empty', '-m', k.mensaje);
  });
  const cmd = sh`bash ${CONTROLES} approve --root ${c.repo} --base ${base} --entries '${JSON.stringify([{ path: 'scripts/ci/ctl.sh', blob: 'x' }])}'`;
  return ow.cuadroPara({ firma: 'control-change', comando: cmd, palabras: ow.canonica(cmd), destino: SESION_REAL, sesion: SESION_REAL, cwd: c.repo, casa: c.casa });
}
const larga = (base, n) => `${base} ${'y otra parte de la explicación que sigue un rato más'.repeat(Math.ceil(n / 50))}`.slice(0, n);

// 🔴 Falla con: el cuadro del #2431 (22 commits, 13 de ellos con su explicación; la última de 518, 351 y 331 letras) que
//    salió de unas 5.500 letras, se cortó en el camino y no se pudo firmar. Con el estado final entra en el tope.
test('SignatureQuestion_ControlChange_ShapeOf2431_FitsTheCap', (t) => {
  const commits = [];
  for (let n = 1; n <= 22; n++) {
    const explicaAca = n % 2 === 1 || n === 22;
    commits.push({ archivo: n % 3 !== 0, mensaje: explicaAca ? explica(`fix: la vuelta ${n}`,
      larga(`la regla nueva que no deja trabajar en la copia compartida de un repo entra a la lista de lo sensible (vuelta ${n})`, 518),
      larga(`la CI del pedido tenía dos rojos propios (vuelta ${n})`, 351),
      larga(`bajo. Para quien trabaja no cambia nada (vuelta ${n})`, 331)) : `fix: la vuelta ${n}, sin explicación` });
  }
  const q = conCommitsSesionReal(t, commits);
  assert.ok(!q.error, q.error);
  assert.ok(q.pregunta.includes(SESION_REAL), 'el sello lleva la sesión entera');
  assert.ok(q.pregunta.length <= oa.LARGO_EN_TELEFONO, `la pregunta tiene ${q.pregunta.length} letras (tope ${oa.LARGO_EN_TELEFONO}): ${q.pregunta}`);
  assert.ok(!q.pasaElTope, 'no pasa el tope');
  assert.match(q.pregunta, /vuelta 22/, 'muestra la última explicación');
  // lo que no entró, entero en el detalle
  assert.ok((q.detalle || []).some((l) => l.startsWith('Qué cambia: ') && l.length > 500), (q.detalle || []).join(' | '));
});

// 🔴 Falla con: la pregunta de más de 600 letras cuando los tres renglones llegan a su largo, hay vueltas anteriores y una
//    de ellas declaró ALTO: con un tope que «se avisa» pero se pasa, el cuadro puede cortarse en el camino. El tope es
//    duro: los renglones se acortan hasta entrar, y cada uno dice que sigue en el detalle, donde está entero.
test('SignatureQuestion_ControlChange_HardCap_NeverPassed_RestInTheDetail', (t) => {
  const q = conCommitsSesionReal(t, [
    { archivo: true, mensaje: explica('feat: el freno mira también las carpetas de estado',
      'el freno de borrar frena un rm sobre la carpeta de estado del arnés.', 'una sesión borró los registros de firmas.', 'ALTO. Frena comandos que hoy pasan.') },
    { archivo: true, mensaje: explica('fix: la vuelta 2',
      larga('el cuadro de la firma muestra cada renglón de la explicación más corto, y lo que no entra va entero al detalle', 400),
      larga('el cuadro de un pedido largo pasaba del tope y se cortaba antes de llegar a la persona que firma', 400),
      larga('bajo; cambia sólo lo que se muestra y no lo que se aprueba', 400)) },
  ]);
  assert.ok(!q.error, q.error);
  assert.ok(q.pregunta.length <= oa.LARGO_EN_TELEFONO, `la pregunta tiene ${q.pregunta.length} letras (tope ${oa.LARGO_EN_TELEFONO}): ${q.pregunta}`);
  assert.ok(!q.pasaElTope, 'no pasa el tope');
  // lo que nunca se saca: lo que se aprueba, el ALTO de antes, las vueltas anteriores y el sello
  assert.match(q.pregunta, /^¿/);
  assert.match(q.pregunta, /una vuelta anterior lo declaró ALTO/, q.pregunta);
  assert.match(q.pregunta, /Hay 1 explicación\(es\) anterior\(es\) en el detalle/, q.pregunta);
  assert.ok(q.pregunta.endsWith(`(${q.sello})`), 'el sello, al final y entero');
  // cada renglón recortado dice dónde está el resto, y el detalle lo trae entero
  for (const r of ['Qué cambia', 'Por qué', 'Riesgo']) {
    assert.match(q.pregunta, new RegExp(`${r}: [^.]*\\(sigue en el detalle\\)`), `${r} dice que sigue: ${q.pregunta}`);
    assert.ok((q.detalle || []).some((l) => l.startsWith(`${r}: `) && l.length > 300), `${r}, entero en el detalle`);
  }
});

// 🔴 Falla con: el aviso de un riesgo de una vuelta anterior sumado a tres renglones largos, que saca la pregunta del
//    tope. El aviso entra en el tope: su cita se acorta con los renglones, y el riesgo de antes va entero al detalle.
test('SignatureQuestion_ControlChange_HardCap_WithOldRiskNotice_StillFits @T-631', (t) => {
  const viejo = 'medio, afloja el freno de borrar en la carpeta de trabajo de la sesión y deja pasar un comando que hasta hoy pedía permiso cada vez.';
  const q = conCommitsSesionReal(t, [
    { archivo: true, mensaje: explica('feat: uno', 'el freno deja pasar un caso.', 'frenaba de más.', 'puede dejar pasar un borrado fuera de la carpeta.') },
    { archivo: true, mensaje: explica('feat: dos', 'el freno de borrar deja pasar la carpeta de trabajo.', 'una sesión no podía limpiar lo suyo.', viejo) },
    { archivo: true, mensaje: explica('fix: la vuelta 3',
      larga('el cuadro de la firma muestra cada renglón de la explicación más corto, y lo que no entra va entero al detalle', 400),
      larga('el cuadro de un pedido largo pasaba del tope y se cortaba antes de llegar a la persona que firma', 400),
      larga('bajo; cambia sólo lo que se muestra y no lo que se aprueba', 400)) },
  ]);
  assert.ok(!q.error, q.error);
  assert.ok(q.pregunta.length <= oa.LARGO_EN_TELEFONO, `la pregunta tiene ${q.pregunta.length} letras (tope ${oa.LARGO_EN_TELEFONO}): ${q.pregunta}`);
  assert.ok(!q.pasaElTope, 'no pasa el tope');
  const cita = /una vuelta anterior declaró otro riesgo: «(medio, afloja el freno[^»]*)», y 1 más en el historial\./.exec(q.pregunta);
  assert.ok(cita, q.pregunta);
  assert.ok(cita[1].length < viejo.length && cita[1].endsWith('…'), `la cita se acorta con los renglones: ${cita[1]}`);
  assert.match(q.pregunta, /Hay 2 explicación\(es\) anterior\(es\) en el detalle \(2 de commits con cambios\)\./, q.pregunta);
  assert.ok(q.pregunta.endsWith(`(${q.sello})`), 'el sello, al final y entero');
  assert.ok((q.detalle || []).includes(`Riesgo de una vuelta anterior: ${viejo}`), (q.detalle || []).join(' | '));
});

// 🔴 Falla con: los tres renglones en el detalle (no entran ni acortados) y el aviso del riesgo de antes perdido con ellos.
//    Queda el aviso, sin la cita, en sus dos formas; el riesgo final ALTO se dice igual.
test('SignatureQuestion_ControlChange_LinesInTheDetail_OldRiskNoticeStays @T-631', () => {
  const opcion = larga('con esto el cambio de control queda aprobado y la sesión puede seguir con su empuje', 150);
  const cuadro = (explica) => oa.cuadroDe({ firma: 'control-change', destino: SESION_REAL, que: 'aprobar un cambio de los controles del repo', huella: 'abcd1234',
    clickDelDueno: true, descripciones: [opcion, opcion],
    explica: { cambia: larga('el freno deja pasar un caso', 400), porque: larga('frenaba de más', 400), reemplazadas: 2, ...explica } });
  const uno = cuadro({ riesgo: larga('bajo; cambia sólo un texto', 400), otroRiesgoAntes: 'medio, afloja el freno de borrar.' });
  assert.match(uno.pregunta, /Qué cambia, por qué y su riesgo: en el detalle; una vuelta anterior declaró otro riesgo, en el detalle\./, uno.pregunta);
  assert.ok(uno.detalle.includes('Riesgo de una vuelta anterior: medio, afloja el freno de borrar.'), uno.detalle.join(' | '));
  const varios = cuadro({ riesgo: larga('ALTO. Frena comandos que hoy pasan', 400), alto: true, otroRiesgoAntes: 'medio, afloja el freno de borrar.', otrosRiesgosAntes: 3, conCambios: 2 });
  assert.match(varios.pregunta, /en el detalle; el riesgo es ALTO; 3 riesgos de vueltas anteriores, en el historial\./, varios.pregunta);
  assert.match(varios.pregunta, /Hay 2 explicación\(es\) anterior\(es\) en el detalle \(2 de commits con cambios\)\./, varios.pregunta);
});

// 🔴 Falla con: el riesgo de una vuelta anterior pegado a la explicación de un commit nuevo que sólo dice qué cambia:
//    el cuadro mezcla dos estados, y el dueño no sabe que hay explicaciones que no ve.
test('SignatureQuestion_ControlChange_NewestCommit_LinesNotBorrowed', (t) => {
  const q = conCommits(t, [
    { archivo: true, mensaje: explica('fix: el freno de borrar mira también las carpetas de estado',
      'el freno de borrar frena un rm sobre la carpeta de estado del arnés.',
      'una sesión borró los registros de firmas creyendo que eran temporales.',
      'ALTO. Frena comandos que hoy pasan.') },
    { archivo: true, mensaje: ['fix: la vuelta de la revisión', '', 'Cambia-control: el freno de borrar deja pasar la carpeta de trabajo de la sesión.'].join('\n') },
  ]);
  assert.ok(!q.error, q.error);
  assert.match(q.pregunta, /Qué cambia: el freno de borrar deja pasar la carpeta de trabajo de la sesión\./, q.pregunta);
  assert.match(q.pregunta, /Por qué: el cambio no lo dice\./, q.pregunta);
  assert.match(q.pregunta, /Riesgo: el cambio no lo dice; una vuelta anterior lo declaró ALTO\./, q.pregunta);
  assert.ok(!q.pregunta.includes('creyendo que eran temporales'), q.pregunta);
  // la vuelta de antes es de un commit con cambios: el cuadro lo dice (T-631)
  assert.match(q.pregunta, /Hay 1 explicación\(es\) anterior\(es\) en el detalle \(1 de commits con cambios\)\./, q.pregunta);
});

// 🔴 Falla con (T-631, revisión a posteriori del #2437): un pedido que toca dos controles, explicados en dos commits con
//    código; el cuadro mostraba sólo el más nuevo («Riesgo: bajo») y el riesgo medio del otro no se avisaba.
test('SignatureQuestion_ControlChange_TwoControlsTwoCodeCommits_OldRiskSaid @T-631', (t) => {
  const q = conCommits(t, [
    { archivo: true, mensaje: explica('fix: el freno de borrar', 'el freno de borrar deja pasar la carpeta de trabajo.',
      'una sesión no podía limpiar lo suyo.', 'medio, afloja el freno de borrar en esa carpeta.') },
    { archivo: true, mensaje: explica('fix: la vuelta de revisión', 'corrige el texto de un aviso.', 'se leía mal.', 'bajo.') },
  ]);
  assert.ok(!q.error, q.error);
  assert.match(q.pregunta, /Qué cambia: corrige el texto de un aviso\./, q.pregunta);
  assert.match(q.pregunta, /Riesgo: bajo; una vuelta anterior declaró otro riesgo: «medio, afloja el freno de borrar en esa carpeta»\./, q.pregunta);
  assert.match(q.pregunta, /Hay 1 explicación\(es\) anterior\(es\) en el detalle \(1 de commits con cambios\)\./, q.pregunta);
});

// 🔴 Falla con: un riesgo alto escrito en minúscula en medio de la frase no se avisaba (el aviso dependía de «ALTO»).
test('SignatureQuestion_ControlChange_LowercaseHighMidSentence_StillSaid @T-631', (t) => {
  const q = conCommits(t, [
    { archivo: true, mensaje: explica('fix: un freno', 'el freno deja pasar un caso.', 'frenaba de más.', 'el riesgo es alto porque deja pasar comandos de hoy.') },
    { archivo: true, mensaje: explica('fix: la vuelta', 'el freno deja pasar sólo ese caso.', 'la revisión lo pidió.', 'ninguno hacia afuera.') },
  ]);
  assert.ok(!q.error, q.error);
  assert.match(q.pregunta, /Riesgo: ninguno hacia afuera; una vuelta anterior declaró otro riesgo: «el riesgo es alto porque deja pasar comandos de hoy»\./, q.pregunta);
});

// Una vuelta vieja que sólo reescribía la redacción (commit vacío, riesgo bajo) no suma avisos de más.
test('SignatureQuestion_ControlChange_OldWordingOnly_NoExtraNotice @T-631', (t) => {
  const q = conCommits(t, [
    { archivo: true, mensaje: 'fix: un freno' },
    { mensaje: explica('docs: la explicación', 'el freno deja pasar un caso.', 'frenaba de más.', 'bajo, primera redacción.') },
    { mensaje: explica('docs: la explicación corregida', 'el freno deja pasar un caso, y sólo ése.', 'frenaba de más.', 'bajo.') },
  ]);
  assert.ok(!q.error, q.error);
  assert.match(q.pregunta, /Riesgo: bajo\./, q.pregunta);
  assert.ok(!/otro riesgo|commits con cambios/.test(q.pregunta), q.pregunta);
  assert.match(q.pregunta, /Hay 1 explicación\(es\) anterior\(es\) en el detalle\./, q.pregunta);
});

// 🔴 Falla con: «no hay vuelta atrás» y «nada lo frena» empiezan como «no hay» y «nada», y se tomaban por «sin riesgo».
test('SignatureQuestion_ControlChange_NoWayBackIsARisk_NoRiskIsNot @T-631', (t) => {
  const q = conCommits(t, [
    { archivo: true, mensaje: explica('fix: un freno', 'el freno deja pasar un caso.', 'frenaba de más.', 'no hay vuelta atrás si se borra la carpeta.') },
    { archivo: true, mensaje: explica('fix: la vuelta', 'el freno deja pasar sólo ese caso.', 'la revisión lo pidió.', 'bajo.') },
  ]);
  assert.ok(!q.error, q.error);
  assert.match(q.pregunta, /Riesgo: bajo; una vuelta anterior declaró otro riesgo: «no hay vuelta atrás si se borra la carpeta»\./, q.pregunta);
  for (const sinRiesgo of ['no hay riesgo hacia afuera.', 'nada.', 'No hay.', 'no hay ningún riesgo nuevo.']) {
    const n = conCommits(t, [
      { archivo: true, mensaje: explica('fix: un freno', 'el freno deja pasar un caso.', 'frenaba de más.', sinRiesgo) },
      { archivo: true, mensaje: explica('fix: la vuelta', 'el freno deja pasar sólo ese caso.', 'la revisión lo pidió.', 'bajo.') },
    ]);
    assert.ok(!n.error, n.error);
    assert.ok(!/otro riesgo/.test(n.pregunta), `${sinRiesgo} → ${n.pregunta}`);
  }
});

// 🔴 Falla con: la sesión hacía lo que `pending` le pide (la explicación entera en un commit vacío, con el riesgo de antes
//    adentro) y el cuadro seguía diciendo «otro riesgo» y «de commits con cambios»: el aviso no se apagaba nunca.
test('SignatureQuestion_ControlChange_WholeExplanationInEmptyCommit_NoticesOff @T-631', (t) => {
  const dos = [
    { archivo: true, mensaje: explica('fix: el freno de borrar', 'el freno de borrar deja pasar la carpeta de trabajo.', 'una sesión no podía limpiar lo suyo.', 'medio, afloja el freno de borrar en esa carpeta.') },
    { archivo: true, mensaje: explica('fix: la vuelta de revisión', 'corrige el texto de un aviso.', 'se leía mal.', 'bajo.') },
  ];
  const q = conCommits(t, [...dos,
    { mensaje: explica('docs: la explicación entera', 'el freno de borrar deja pasar la carpeta de trabajo, y corrige un aviso.', 'una sesión no podía limpiar lo suyo.', 'Medio, afloja el freno de borrar en esa carpeta; el aviso, bajo.') }]);
  assert.ok(!q.error, q.error);
  assert.ok(!/otro riesgo|commits con cambios/.test(q.pregunta), q.pregunta);
  assert.match(q.pregunta, /Hay 2 explicación\(es\) anterior\(es\) en el detalle\./, q.pregunta);
  // «lo trae adentro» es con palabras enteras: «por medios propios» no repite un riesgo «medio»
  const m = conCommits(t, [
    { archivo: true, mensaje: explica('fix: uno', 'el freno deja pasar un caso.', 'frenaba de más.', 'medio') },
    { mensaje: explica('docs: la explicación entera', 'el freno deja pasar un caso.', 'frenaba de más.', 'bajo: lo resuelve por intermedio de otro freno.') },
  ]);
  assert.ok(!m.error, m.error);
  assert.match(m.pregunta, /una vuelta anterior declaró otro riesgo: «medio»/, m.pregunta);
  // la entera que NO repite el riesgo de antes: el dueño lo lee igual
  const n = conCommits(t, [...dos, { mensaje: explica('docs: la explicación entera', 'el freno de borrar deja pasar la carpeta de trabajo.', 'hacía falta.', 'bajo.') }]);
  assert.ok(!n.error, n.error);
  assert.match(n.pregunta, /Riesgo: bajo; una vuelta anterior declaró otro riesgo: «medio, afloja el freno de borrar en esa carpeta»\./, n.pregunta);
  assert.ok(!/commits con cambios/.test(n.pregunta), n.pregunta);
});

// 🔴 Falla con: dos riesgos de vueltas anteriores, y el cuadro decía uno solo, en singular, como si fuera el único.
test('SignatureQuestion_ControlChange_TwoOldRisks_SaysHowManyMore @T-631', (t) => {
  const q = conCommits(t, [
    { archivo: true, mensaje: explica('fix: uno', 'el freno deja pasar un caso.', 'frenaba de más.', 'puede dejar pasar un borrado fuera de la carpeta.') },
    { archivo: true, mensaje: explica('fix: dos', 'el portón deja pasar otro caso.', 'frenaba de más.', 'medio, el portón deja pasar un caso.') },
    { archivo: true, mensaje: explica('fix: tres', 'corrige un texto.', 'se leía mal.', 'bajo.') },
  ]);
  assert.ok(!q.error, q.error);
  assert.match(q.pregunta, /Riesgo: bajo; una vuelta anterior declaró otro riesgo: «medio, el portón deja pasar un caso», y 1 más en el historial\./, q.pregunta);
  assert.ok(historialDe(q).texto.includes('puede dejar pasar un borrado fuera de la carpeta'), 'el otro está en el historial');
});

// 🔴 Falla con: un riesgo de antes cortado en su primera oración, que puede ser la suave. Se corta en la palabra.
test('SignatureQuestion_ControlChange_OldRiskCutAtWord_NotAtSentence @T-631', (t) => {
  const q = conCommits(t, [
    { archivo: true, mensaje: explica('fix: uno', 'el freno deja pasar un caso.', 'frenaba de más.', 'se pierde tiempo de la sesión. Además borra la carpeta de estado entera sin pedir permiso y sin vuelta atrás.') },
    { archivo: true, mensaje: explica('fix: dos', 'corrige un texto.', 'se leía mal.', 'bajo.') },
  ]);
  assert.ok(!q.error, q.error);
  assert.match(q.pregunta, /otro riesgo: «se pierde tiempo de la sesión\. Además borra la carpeta de estado entera sin pedir…»/, q.pregunta);
});

// 🔴 Falla con: un riesgo que empieza «bajo» y después sube o da un giro se tomaba por «sin riesgo»; y «ningún riesgo
//    nuevo», «no aplica» o «leve» daban un aviso falso.
test('SignatureSources_RiskThatCounts_LowThenTurnCounts_PlainLowDoesNot @T-631', () => {
  const { riesgoQueCuenta } = require('../lib/signature-sources.js');
  for (const r of ['bajo a medio: afloja el freno de borrar.', 'bajo/medio, afloja el freno.', 'bajo para el arnés, alto para quien borra fuera de su carpeta.',
    'sin riesgo para los datos, pero deja pasar un rm fuera de la carpeta.', 'nada, salvo que deja de frenar los borrados.',
    'no hay riesgo de pérdida, pero afloja el freno de borrar.', 'mínimo salvo en Windows, donde deja de frenar.',
    'bajo en la Mac, aunque en Windows no se midió.', 'leve; sin embargo cambia el orden de los avisos.', 'no hay vuelta atrás.',
    'medio.', 'el riesgo es alto porque deja pasar comandos de hoy.', 'puede frenar de más.']) {
    assert.strictEqual(riesgoQueCuenta(r), true, `cuenta: ${r}`);
  }
  for (const r of ['bajo.', 'Bajo: sólo cambia un texto de aviso.', 'bajo, primera redacción.', 'muy bajo', 'ninguno hacia afuera.', 'ningún riesgo nuevo.',
    'N/A', 'no aplica.', 'leve.', 'casi nulo.', 'sin riesgo.', 'no hay.', 'nada.', 'no hay ningún riesgo nuevo.', 'mínimo: es un texto.',
    // el «bajo» que cuenta por qué es bajo: lo que escriben casi todos los pedidos
    'bajo. No afloja ningún freno: la sesión nueva tiene menos de la madre, no más.', 'bajo: si falla, avisa y sigue.',
    'bajo. No cambia lo que frena ni lo que avisa; sólo deja de hacer una consulta que no se usaba.', 'bajo, puede tardar un poco más cuando hay muchas filas.']) {
    assert.strictEqual(riesgoQueCuenta(r), false, `no cuenta: ${r}`);
  }
});

// 🔴 Falla con: un «ALTO» final que el corte deja afuera y un riesgo «medio» de antes: el aviso del de antes tapaba el
//    «lo declara ALTO» del final. Se dicen los dos.
test('SignatureQuestion_ControlChange_HighPastTheCutAndOldRisk_BothSaid @T-631', (t) => {
  const riesgo = `${'bajo para casi todo, aunque falta un caso que sigue explicando con muchas palabras '.repeat(3)}y en ese caso es ALTO.`;
  const q = conCommits(t, [
    { archivo: true, mensaje: explica('fix: un freno', 'el freno deja pasar un caso.', 'frenaba de más.', 'medio, afloja el freno.') },
    { archivo: true, mensaje: explica('fix: la vuelta', 'el freno frena un caso más.', 'una sesión lo esquivó.', riesgo) },
  ]);
  assert.ok(!q.error, q.error);
  assert.match(q.pregunta, /; lo declara ALTO; una vuelta anterior declaró otro riesgo: «medio, afloja el freno»\./, q.pregunta);
});

// 🔴 Falla con: un «ALTO» de la explicación más nueva que el corte del renglón deja afuera.
test('SignatureQuestion_ControlChange_HighRiskPastTheCut_StillSaid', (t) => {
  // lo que se ve dice «falta» (que no es ALTO): el ALTO del final, cortado, se dice igual
  const riesgo = `${'bajo para casi todo, aunque falta un caso que sigue explicando con muchas palabras '.repeat(3)}y en ese caso es ALTO.`;
  const q = conCommits(t, [{ archivo: true, mensaje: explica('fix: un freno', 'el freno frena un caso más.', 'una sesión lo esquivó.', riesgo) }]);
  assert.ok(!q.error, q.error);
  const [, , visto] = renglones(q.pregunta);
  assert.ok(visto.length < riesgo.length, `el riesgo se cortó: ${visto}`);
  assert.match(visto, /; lo declara ALTO$/, q.pregunta);
});

// ── T-615 parte 2: el guardado ajeno y las firmas sin fuente propia, con el catálogo real ───────────────────────────
// El cuadro como llega al teléfono: los textos del catálogo y un id de sesión de 36 letras, que es el largo real.
const SESION_DE_36 = '0123abcd-4567-89ab-cdef-0123456789ab';
const delCatalogo = (id, datos) => {
  const s = sig.SIGNATURES.find((x) => x.id === id);
  return oa.cuadroDe({ firma: id, destino: SESION_DE_36, que: s.approves, siSaleMal: s.ifWrong, huella: 'ab12cd34', soloClick: !!s.soloClick, clickDelDueno: !!s.clickDelDueno,
    descripciones: s.descripciones || null, comando: 'x', ...datos });
};
const guardadoCon = (url, { hooks = [], configuracion = [], commit = false, push = true, rama = 'main' } = {}) => ({ repo: '/Users/x/ajeno', rama: 'feat',
  guarda: [...(push ? [{ tipo: 'push', remoto: 'origin', url, rama, commits: ['a', 'b', 'c'] }] : []), ...(commit ? [{ tipo: 'commit', archivos: ['a', 'b', 'c', 'd'], todos: true }] : [])], hooks, configuracion });
const DESTINO_LARGO = 'https://dev.azure.com/acme/Proyecto%20De%20Formularios/_git/RepoDelBackendDeProduccion';
// una dirección con usuario, armada para que el control de lo que se publica no la tome por un correo
const EN = '@';

// 🔴 Falla con: el resumen esconde un destino (el segundo de un remoto con dos direcciones, el puerto), muestra la clave
// de la dirección, o no tiene ninguna prueba que lo mida.
test('SignatureSources_ForeignSaveSummary_DestinationFirst_EveryDestination @T-615', () => {
  const de = (url, extra) => fuentes.resumenDelGuardado(guardadoCon(url, extra))[0];
  assert.strictEqual(de(DESTINO_LARGO), 'Empuja 3 commit(s) a dev.azure.com, acme/Proyecto De Formularios/RepoDelBackendDeProduccion, rama main; al guardar no corre ningún hook');
  // la forma de consola, con un repo que parece un archivo: se dice tal cual
  assert.strictEqual(de('git@github.com:acme/three.js.git', { hooks: ['pre-push'], configuracion: [{}, {}] }),
    'Empuja 3 commit(s) a github.com, acme/three.js, rama main; al guardar corren 1 hook(s) y 2 ajuste(s)');
  // el puerto se ve; el usuario y la clave de la dirección, no
  const conClave = de(`https://usuario:clave-secreta${EN}git.example.sh:8443/acme/x.git`);
  assert.strictEqual(conClave, 'Empuja 3 commit(s) a git.example.sh:8443, acme/x, rama main; al guardar no corre ningún hook');
  assert.ok(!/usuario|clave-secreta/.test(conClave), conClave);
  assert.match(de('ssh://git@localhost:2222/acme/x.git'), /^Empuja 3 commit\(s\) a localhost:2222, acme\/x, rama main;/);
  // un remoto con dos direcciones empuja a las dos: se dicen las dos
  assert.match(de('git@github.com:a/b.git, https://gitlab.com/c/d.git'), /^Empuja 3 commit\(s\) a github\.com, a\/b y a gitlab\.com, c\/d, rama main;/);
  // una ruta de esta máquina, o un remoto sin dirección a la vista, se dicen así
  assert.match(de('/srv/git/x.git'), /^Empuja 3 commit\(s\) a un repo de esta máquina \(\/srv\/git\/x\.git\), rama main;/);
  assert.match(de('file:///srv/git/x.git'), /a un repo de esta máquina \(\/srv\/git\/x\.git\)/);
  assert.match(de(null), /^Empuja 3 commit\(s\) a origin \(sin dirección a la vista\), rama main;/);
  // el orden: a dónde empuja, qué corre al guardar y, al final, el commit
  assert.strictEqual(de('git@github.com:acme/ajeno.git', { hooks: ['a', 'b'], commit: true }),
    'Empuja 3 commit(s) a github.com, acme/ajeno, rama main; al guardar corren 2 hook(s); un commit en ajeno, rama feat, con 4 archivo(s) (todos los que tienen cambios)');
  // sin push: lo que corre y el commit
  assert.strictEqual(de(null, { push: false, commit: true, configuracion: [{}] }),
    'Al guardar no corre ningún hook y corren 1 ajuste(s); un commit en ajeno, rama feat, con 4 archivo(s) (todos los que tienen cambios)');
  // dos push en un comando: los dos destinos, en orden
  const dos = guardadoCon('git@github.com:acme/uno.git');
  dos.guarda.push({ tipo: 'push', remoto: 'otro', url: 'git@gitlab.com:acme/dos.git', rama: 'dev', commits: ['z'] });
  assert.match(fuentes.resumenDelGuardado(dos)[0], /^Empuja 3 commit\(s\) a github\.com, acme\/uno, rama main; empuja 1 commit\(s\) a gitlab\.com, acme\/dos, rama dev; al guardar/);
});

// 🔴 Falla con: en el cuadro real el resumen se corta antes del repo y de la rama («Empuja 3 commit(s) al servidor
// dev.azure.com (sigue en el detalle)»), o el filtro de nombres cambia el repo por «un archivo».
test('SignatureQuestion_ForeignSaveBox_RealCatalog_RepoAndBranchAlwaysSeen @T-615', () => {
  const destinos = [[DESTINO_LARGO, 'dev.azure.com, acme/Proyecto De Formularios/RepoDelBackendDeProduccion, rama main'],
    ['git@github.com:acme/three.js.git', 'github.com, acme/three.js, rama main'], [`ssh://git${EN}git.example.sh:2222/acme/datos.json.git`, 'git.example.sh:2222, acme/datos.json, rama main']];
  for (const historia of [null, { id: '8.298', titulo: 'una historia de la sesión' }]) {
    for (const [url, visto] of destinos) {
      // lo peor que da la fuente: hooks, ajustes y, además del push, un commit
      const q = delCatalogo('adhoc-lane:guardado-ajeno', { queHace: fuentes.resumenDelGuardado(guardadoCon(url, { hooks: ['pre-commit', 'pre-push'], configuracion: [{}], commit: true })), todoQueHace: true, historia });
      assert.ok(q.pregunta.length <= oa.LARGO_EN_TELEFONO && !q.pasaElTope, `${q.pregunta.length}: ${q.pregunta}`);
      assert.ok(q.pregunta.includes(`Qué hace: Empuja 3 commit(s) a ${visto}`), q.pregunta);
      assert.ok(!q.pregunta.includes('un archivo'), q.pregunta);
      // el renglón se ve entero o dice que sigue en el detalle, y las opciones se ven enteras
      assert.match(q.pregunta, /(?:\(sigue en el detalle\)|\(todos los que tienen cambios\))\. Si sale mal: /);
      assert.ok(q.pregunta.includes('«Sí, aprobar»: Pasa una vez este guardado, sin esperar los revisores del carril. «No»: No pasa: la sesión espera los revisores y el pase del carril.'), q.pregunta);
    }
    // una rama de nombre largo: antes de cortarla, «si sale mal» cede su lugar y lo dice (va entero al detalle)
    const rama = 'wt/una-rama-con-un-nombre-muy-largo-de-cincuenta-y-cinco';
    const larga = delCatalogo('adhoc-lane:guardado-ajeno', { queHace: fuentes.resumenDelGuardado(guardadoCon(DESTINO_LARGO, { rama })), todoQueHace: true, historia });
    assert.ok(larga.pregunta.length <= oa.LARGO_EN_TELEFONO && !larga.pasaElTope, `${larga.pregunta.length}: ${larga.pregunta}`);
    assert.ok(larga.pregunta.includes(`RepoDelBackendDeProduccion, rama ${rama}`), larga.pregunta);
    assert.ok(larga.pregunta.includes('Si sale mal: en el detalle.'), larga.pregunta);
    assert.ok(larga.detalle.some((l) => l.startsWith('Si sale mal: se guarda una vez algo que no es del camino corto')), JSON.stringify(larga.detalle));
  }
  // dos destinos: los dos servidores y los dos repos se ven (sin un «:» donde el cuadro cortaría antes del primero)
  const dos = delCatalogo('adhoc-lane:guardado-ajeno', { queHace: fuentes.resumenDelGuardado(guardadoCon(`${DESTINO_LARGO}, git${EN}github.com:acme/espejo.git`)), todoQueHace: true });
  assert.ok(dos.pregunta.includes('a dev.azure.com, acme/Proyecto De Formularios/RepoDelBackendDeProduccion y a github.com, acme/espejo, rama main'), dos.pregunta);
  // con un destino de largo común, también se ve lo que corre al guardar
  const comun = delCatalogo('adhoc-lane:guardado-ajeno', { queHace: fuentes.resumenDelGuardado(guardadoCon('git@github.com:acme/ajeno.git', { hooks: ['pre-push'], configuracion: [{}] })), todoQueHace: true, historia: { id: '8.298', titulo: 'x' } });
  assert.ok(comun.pregunta.includes('Qué hace: Empuja 3 commit(s) a github.com, acme/ajeno, rama main; al guardar corren 1 hook(s) y 1 ajuste(s). Si sale mal: '), comun.pregunta);
  // el catálogo ya no promete que el comando se ve
  assert.ok(!/tal como se ve|a la vista/.test(comun.pregunta), comun.pregunta);
});

// 🔴 Falla con: el cuadro real del guardado ajeno (el que arma la ventana desde el pedido anotado) no se mide en ningún
// lado: se medía uno armado a mano con los renglones enteros.
test('SignatureQuestion_ForeignSave_ThroughTheWindow_SummaryInTheBox_WholeInTheDetail @T-615', (t) => {
  const c = corrida(t);
  fs.mkdirSync(path.join(c.estado, 'adhoc'), { recursive: true });
  fs.writeFileSync(path.join(c.estado, 'adhoc', 'ses-a.json'), JSON.stringify({ reason: 'x', maxFiles: 8, files: [],
    guardadoAjeno: { huella: 'h2', comando: 'git push origin main', repo: c.repo, rama: 'feat',
      guarda: [{ tipo: 'push', remoto: 'origin', url: `git${EN}git.example.sh:acme/three.js.git`, rama: 'main', commits: ['a1', 'b2'], contra: 'origin/main' }],
      hooks: ['pre-push'], hooksCarpeta: '/x/.git/hooks', configuracion: [{ clave: 'core.fsmonitor', valor: '/x/y.sh', alcance: 'global' }] } }));
  const q = conFirma('adhoc-lane:guardado-ajeno')(c, sh`node ${MARKER} adhoc allow-foreign-save`);
  assert.ok(q.pregunta, q.error);
  assert.strictEqual(queHaceDe(q), 'Empuja 2 commit(s) a git.example.sh, acme/three.js, rama main; al guardar corren 1 hook(s) y 1 ajuste(s)', q.pregunta);
  assert.ok(q.pregunta.length <= oa.LARGO_EN_TELEFONO && !q.pasaElTope, q.pregunta);
  // lo entero, renglón por renglón, en el detalle y en el archivo que el detalle nombra
  assert.ok(q.detalle.some((l) => l.startsWith(`Qué hace: Push a origin (git${EN}git.example.sh:acme/three.js.git), rama main`)), JSON.stringify(q.detalle));
  assert.ok(q.detalle.some((l) => l.includes('Hooks que corren al guardar: pre-push')), JSON.stringify(q.detalle));
  assert.ok(q.detalle.some((l) => l.includes('core.fsmonitor=/x/y.sh')), JSON.stringify(q.detalle));
  const archivo = (enElDetalle(q, 'Completo en:') || '').replace(/^Completo en: /, '');
  assert.match(fs.readFileSync(archivo, 'utf8'), /Comando: git push origin main\n[^]*core\.fsmonitor=\/x\/y\.sh/);
  // otro pedido, otro cuadro: el código sale de la huella del pedido
  const otro = JSON.parse(fs.readFileSync(path.join(c.estado, 'adhoc', 'ses-a.json'), 'utf8'));
  otro.guardadoAjeno.huella = 'h3';
  fs.writeFileSync(path.join(c.estado, 'adhoc', 'ses-a.json'), JSON.stringify(otro));
  assert.notStrictEqual(conFirma('adhoc-lane:guardado-ajeno')(c, sh`node ${MARKER} adhoc allow-foreign-save`).sello, q.sello);
});

// 🔴 Falla con: una firma sin fuente propia muestra sólo la frase del catálogo y dos pedidos distintos dan la misma
// pregunta (el dueño firma a ciegas); o el cuadro dice en palabras algo que el comando no hace.
test('SignatureSources_NoSourceSignature_NeverBlind_NeverAFalseSentence @T-615', (t) => {
  const M = 'marker.js';
  const dice = (palabras) => fuentes.sobreQueActua(palabras, palabras.join(' '));
  const talCual = (comando) => `El comando, tal cual: «${comando}»`;
  // un pedido a un guion de firma del arnés, en palabras: primero lo que nombra el subcomando, después sus opciones, y
  // el motivo al final, llano
  assert.strictEqual(dice([M, 'compare-waiver', '--story', '8.3', '--command', 'npm run lint', '--reason', 'la historia cambia el linter y scripts/ci/x.sh no compara (GIT-C7)']),
    'Sobre la historia 8.3, el comando «npm run lint»; motivo: «la historia cambia el linter y un archivo no compara»');
  assert.strictEqual(dice([M, 'set-check', 'ci', 'verde', '--force-manual', '--for-session', SESION_DE_36]), 'Sobre el control «ci», pasa a «verde»');
  assert.strictEqual(dice([M, 'clear-session', 'ses-b', '--lost', '--partition']), 'Sobre la sesión «ses-b»');
  assert.strictEqual(dice([M, 'adhoc', 'set', '--ci-red', '2461', '--check', 'unit-linux', '--reason', 'rojo por el azar', '--data', 'sin-cambio', '--file', 'scripts/a.js']),
    'Sobre el pedido 2461, el control «unit-linux», los datos «sin-cambio», el archivo «a.js»; motivo: «rojo por el azar»');
  assert.strictEqual(dice([M, 'sign-adversarial-skip', '--story=8.3', '--reason=ya corrió']), 'Sobre la historia 8.3; motivo: «ya corrió»');
  // el mismo pedido con las opciones en otro orden da el mismo renglón
  assert.strictEqual(dice([M, 'compare-waiver', '--reason', 'la historia cambia el linter y scripts/ci/x.sh no compara (GIT-C7)', '--command', 'npm run lint', '--story', '8.3']),
    'Sobre la historia 8.3, el comando «npm run lint»; motivo: «la historia cambia el linter y un archivo no compara»');
  // la firma de la prueba con navegador tiene dos formas opuestas: cada una dice lo que hace, y sólo en su guion
  assert.strictEqual(dice(['e2e-setup.js', 'prepare', '--repo', '/x/r', '--story', 's.md']), 'Prepara la prueba con navegador, sobre la historia s.md, el repo «r»');
  assert.strictEqual(dice(['e2e-setup.js', 'defer', '--repo', '/x/r', '--story', 's.md', '--no', 'ahora no, gracias']),
    'Deja sin preparar la prueba con navegador, sobre la historia s.md, el repo «r»; la respuesta de la persona: «ahora no, gracias»');
  assert.strictEqual(dice([M, 'defer', '--story', '8.3']), 'Sobre la historia 8.3');
  // un pedido que no nombra nada lo dice: no queda en blanco
  assert.strictEqual(dice([M, 'clear']), 'Sobre la ejecución de la sesión: el pedido no nombra otra cosa');
  // lo que no se lee con seguridad no se adivina: el comando, tal cual. Una opción que el arnés no conoce (no se sabe si
  // lleva valor), una que pide valor y no lo trae, o una palabra suelta de más
  assert.strictEqual(dice([M, 'something-new', '--new-option', 'un-valor']), talCual(`marker.js something-new --new-option un-valor`));
  assert.strictEqual(dice([M, 'set-check', '--note', 'ojo', 'tests', 'passed', '--force-manual']), talCual(`marker.js set-check --note ojo tests passed --force-manual`));
  assert.strictEqual(dice([M, 'compare-waiver', '--story', 'S', '--command', '--reason', 'R']), talCual(`marker.js compare-waiver --story S --command --reason R`));
  assert.strictEqual(dice([M, 'set-check', 'ci', 'verde', 'otra']), talCual(`marker.js set-check ci verde otra`));
  assert.strictEqual(dice([M, 'complete-step', 'approve-plan', '--approved', 'plan.md']), talCual(`marker.js complete-step approve-plan --approved plan.md`));
  // 🔴 cualquier otro comando (un escape, un merge) se muestra tal cual, sin decirlo en palabras y sin tocarle nada:
  // leerlo para armar una frase se probó y se sacó, porque la frase podía decir otra cosa que lo que corre
  const de = (comando) => fuentes.sobreQueActua(null, comando);
  for (const comando of ['gh pr merge 2461 --admin --repo acme/otro-repo', 'gh pr merge --admin -b 2461 2462', 'cd /otro/repo && gh pr merge 12 --admin', 'GIT_DIR=/otro/repo/.git git push origin rama',
    'git --git-dir=/otro/repo/.git push origin rama', 'git push --mirror origin', 'git branch -D vieja', 'gh api -X DELETE /repos/acme/r/git/refs/heads/principal',
    'bash scripts/prepara.sh && gh pr merge 12 --admin', 'xargs gh pr merge --admin < numeros.txt', 'npm test']) assert.strictEqual(de(comando), talCual(`${comando}`), comando);
  // dos pedidos distintos, dos renglones distintos
  assert.notStrictEqual(de('gh pr merge 12 --admin'), de('gh pr merge 2461 --admin'));
  // 🔴 tal cual es sin ningún cambio: tampoco se le recorta nada a una dirección (un recorte de la clave se probó, y con
  // una arroba más adelante mostraba otro servidor)
  for (const direccion of [`curl https://usuario:una-clave${EN}otro.example/x`, `curl https://api.example.com?correo=juan${EN}acme.example`, `curl https://api.example.com#juan${EN}acme.example`,
    `curl -d '{"url":"https://hooks.example.com","avisar":"ops${EN}acme.example"}' https://api.example.com/hooks`]) assert.strictEqual(de(direccion), talCual(direccion), direccion);
  // 🔴 el comando va entre comillas, con su punto final si lo tiene: «git add .» no es «git add»
  assert.strictEqual(de('git add .'), 'El comando, tal cual: «git add .»');
  assert.notStrictEqual(de('git add .'), de('git add'));
  assert.notStrictEqual(de('rm -rf ..'), de('rm -rf .'));
  // un comando largo no se muestra cortado (la cola podría ser lo que importa): el cuadro manda a leerlo en el detalle
  assert.strictEqual(de(`git commit -m "${'palabra '.repeat(40)}" && gh pr merge 13 --admin`), 'El comando es largo para el cuadro: leelo entero en el detalle antes de firmar');
  // 🔴 un comando de varios renglones no se muestra en uno: lo que sigue a un «#» se leería como comentario y el
  // segundo comando desaparecería a la vista. Tampoco uno con un blanco raro o un carácter que no se ve
  const VARIOS = 'El comando tiene más de un renglón o caracteres que no se ven, y en un renglón se leería distinto: leelo entero en el detalle antes de firmar';
  assert.strictEqual(de('gh pr merge 12 --admin # nota\ngit push -f origin rama'), VARIOS);
  assert.strictEqual(de('echo listo\r\ngh pr merge 13 --admin'), VARIOS);
  for (const codigo of [0x2028, 0x00a0, 0x200b, 0x0009, 0x202e, 0x001b, 0x007f]) assert.strictEqual(de(`git push ori${String.fromCharCode(codigo)}gin rama`), VARIOS, `U+${codigo.toString(16)}`);
  // sin comando, lo dice y manda al detalle
  assert.strictEqual(de(''), 'No pude leer sobre qué actúa este pedido: miralo entero en el detalle antes de firmar');
  // por la ventana: el cuadro real muestra el comando como se escribió (con sus rutas: un `cd` a otro repo no queda en
  // «cd repo») y lo repite en el detalle
  const c = corrida(t);
  const por = (comando) => ow.cuadroPara({ firma: 'escape:merge-bypass', comando, palabras: null, destino: 'ses-a', sesion: 'ses-a', cwd: c.repo, casa: c.casa });
  const merge = por('cd /otro/repo && gh pr merge 2461 --admin --repo acme/otro-repo');
  assert.ok(merge.pregunta, merge.error);
  assert.strictEqual(queHaceDe(merge), 'El comando, tal cual: «cd /otro/repo && gh pr merge 2461 --admin --repo acme/otro-repo»', merge.pregunta);
  assert.strictEqual(enElDetalle(merge, 'El comando:'), 'El comando: cd /otro/repo && gh pr merge 2461 --admin --repo acme/otro-repo');
  // otro pedido, otra pregunta y otro código: el click dado a uno no sirve para el otro
  const otro = por('cd /otro/repo && gh pr merge 12 --admin --repo acme/otro-repo');
  assert.notStrictEqual(sinSello(otro), sinSello(merge));
  assert.notStrictEqual(otro.sello, merge.sello);
  // varios renglones por la ventana: el cuadro manda al detalle, y el detalle los trae con cada salto a la vista
  const varios = por('gh pr merge 12 --admin # nota\ngit push -f origin rama');
  assert.ok(varios.pregunta, varios.error);
  assert.strictEqual(queHaceDe(varios), VARIOS, varios.pregunta);
  assert.strictEqual(enElDetalle(varios, 'El comando:'), 'El comando: gh pr merge 12 --admin # nota [renglón nuevo] git push -f origin rama');
  // y un carácter que no se ve queda en el detalle por su código
  const conTabulador = por(`gh pr merge 12 --admin${String.fromCharCode(9)}--auto${String.fromCharCode(0x200b)}`);
  assert.strictEqual(queHaceDe(conTabulador), VARIOS, conTabulador.pregunta || conTabulador.error);
  assert.strictEqual(enElDetalle(conTabulador, 'El comando:'), 'El comando: gh pr merge 12 --admin[U+0009]--auto[U+200B]');
  // 🔴 por la ventana, el punto final del comando llega al cuadro: el punto de la frase va después de las comillas
  const conPunto = por('gh pr merge 12 --admin && git add .');
  assert.ok(conPunto.pregunta && conPunto.pregunta.includes('El comando, tal cual: «gh pr merge 12 --admin && git add .». Si sale mal: '), conPunto.pregunta || conPunto.error);
});
