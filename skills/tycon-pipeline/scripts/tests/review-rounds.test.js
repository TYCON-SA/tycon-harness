'use strict';
/**
 * review-rounds.test.js — el tope de vueltas de revisores: la misma vuelta pedida dos veces no suma, el tope (de fábrica,
 * de la organización y del repo), qué pasa al llegar con algo abierto, el cierre que no deja pasar callado lo de seguridad
 * o datos, y la línea del cierre.
 *
 * Corre pipeline.js y marker.js de verdad sobre una corrida de juguete, con HOME temporal. 0 deps (node:test).
 */
// sin el perfil del equipo: la prueba fija su ambiente (scripts/tests/lib/without-team-profile.js)
require('../../../../scripts/tests/lib/without-team-profile.js');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

process.env.TYCON_PACKS_DEFAULT = (process.env.TYCON_PACKS_DEFAULT || '').trim() || 'all';

const SCRIPTS = path.join(__dirname, '..');
const PIPELINE = path.join(SCRIPTS, 'pipeline.js');
const MARKER = path.join(SCRIPTS, 'marker.js');
const { conVentana } = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'tests', 'lib', 'window-passed.js'));
const SID = 'test-rounds';
const RUN = '9.8-20261020000000';
const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const FECHA = { GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' };
// stable-data: la conversación va después del arranque de la corrida, que se anota con el reloj real
const T = (seg) => new Date(Date.now() + 60000 + seg * 1000).toISOString();

// El tope de estas pruebas: 2 vueltas, puesto por el repo (commiteado). El de fábrica (3) lo mide Cap_Default_Three.
const TOPE_DOS = 'review:\n  max_rounds: 2\n';

/** Un repo con una story, la carpeta de la corrida y su marcador en una HOME propia. `advisorsYaml: null`: sin el archivo. */
function laboratorio({ findings = null, fotos = [], servidas = [], advisorsYaml = TOPE_DOS, org = null } = {}) {
  const repo = tmp('rr-repo-');
  const home = tmp('rr-home-');
  const git = (...a) => execFileSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-C', repo, ...a], { stdio: 'ignore', env: { ...process.env, ...FECHA } });
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src', 'a.js'), '// base\n');
  const story = path.join(repo, 'story.md');
  fs.writeFileSync(story, ['---', 'story: 9.8', 'epic: 9', 'status: in-progress', '---', '', '## Acceptance Criteria', '- AC1: x', ''].join('\n'));
  if (advisorsYaml) { fs.mkdirSync(path.join(repo, '.tycon')); fs.writeFileSync(path.join(repo, '.tycon', 'advisors.yaml'), advisorsYaml); }
  const run = path.join(repo, '.advisors', 'pipeline-runs', RUN);
  fs.mkdirSync(path.join(run, 'rethink'), { recursive: true });
  if (findings) fs.writeFileSync(path.join(run, 'findings.json'), JSON.stringify(findings, null, 2));
  if (servidas.length) fs.writeFileSync(path.join(run, 'rethink', 'served.json'), JSON.stringify({ served: servidas }));
  git('init', '-q'); git('config', 'user.email', 't@t'); git('config', 'user.name', 't');
  git('add', '.'); git('commit', '-qm', 'base');
  const state = path.join(home, '.claude', '.tycon-pipeline');
  fs.mkdirSync(path.join(state, 'active'), { recursive: true });
  const iterations = {};
  for (const n of fotos) iterations[n] = { ts: new Date().toISOString(), files: {} };
  const markerFile = path.join(state, 'active', `${SID}.json`);
  fs.writeFileSync(markerFile, JSON.stringify({ storyId: '9.8', storyPath: story, repoPath: repo, sessionId: SID,
    startedAt: new Date(Date.now() - 1000).toISOString(), stepsCompleted: [0, 1, 2, 3, 4, 5, 6, 7], stepsPending: [8], iterations, fileEvents: [], checks: {} }));
  let arbol = null;
  if (org) {
    arbol = tmp('rr-arbol-');
    fs.mkdirSync(path.join(arbol, 'scripts'));
    fs.writeFileSync(path.join(arbol, 'scripts', 'install-tycon-hooks.sh'), '#!/bin/bash\n');
    fs.writeFileSync(path.join(arbol, 'team-repos.json'), JSON.stringify({ version: 1,
      public: { platform: 'github', org: 'acme', repo: 'h' }, profile: { platform: 'github', org: 'acme', repo: 'p' }, operations: { platform: 'github', org: 'acme', repo: 'o' },
      review: org }));
  }
  const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: SID, TYCON_TODAY: '2026-10-20', TYCON_LANE_LLM: '0' };
  for (const k of ['TYCON_REVIEW_MAX_ROUNDS', 'TYCON_GUIDES_DIR', 'NODE_TEST_CONTEXT']) delete env[k];
  if (arbol) env.TYCON_GUIDES_DIR = arbol;
  const lab = { repo, home, story, run, state, markerFile, env };
  lab.reloop = (iter, extra = [], envExtra = {}, { ventana = false } = {}) => spawnSync(process.execPath,
    [PIPELINE, 'smart-reloop', '--iter', String(iter), '--repo', repo, '--story', story, '--files', 'src/a.js', ...extra],
    { encoding: 'utf8', env: ventana ? conVentana({ ...env, ...envExtra }) : { ...env, ...envExtra } });
  lab.cmd = (bin, args, envExtra = {}) => spawnSync(process.execPath, [bin, ...args], { encoding: 'utf8', cwd: repo, env: { ...env, ...envExtra } });
  lab.foto = (n) => { const m = JSON.parse(fs.readFileSync(markerFile, 'utf8')); m.iterations[n] = { ts: new Date().toISOString(), files: {} }; fs.writeFileSync(markerFile, JSON.stringify(m)); };
  // el ajuste viejo de la máquina: un archivo en la carpeta de estado, que ya no sube el tope
  lab.maquina = (n) => fs.writeFileSync(path.join(state, 'review-max-rounds.json'), JSON.stringify({ max_rounds: n }));
  lab.servidas = () => { try { return JSON.parse(fs.readFileSync(path.join(run, 'rethink', 'served.json'), 'utf8')).served; } catch (_) { return []; } };
  lab.conversar = (regs) => {
    const dir = path.join(home, '.claude', 'projects', '-repo');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${SID}.jsonl`), regs.map((r) => JSON.stringify(r)).join('\n') + '\n');
  };
  return lab;
}
const delDev = (texto, ts = T(1)) => ({ type: 'user', timestamp: ts, message: { role: 'user', content: texto } });
const hallazgo = (rule, severity, disposition, extra = {}) => ({ rule_id: rule, severity, advisor: 'tycon-plugin-security-basics', file: 'src/a.js', disposition, reason: 'x', ...extra });
// los pasos de gates.log y, detrás, las firmas, que viven en el registro común
const pasos = (lab) => { try { return fs.readFileSync(path.join(lab.state, 'gates.log'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (_) { return []; } };
const firmasDelComun = (lab) => require('../../../../scripts/lib/signature-log.js').firmas(lab.state).firmas.map((f) => f.renglon);
const gates = (lab) => [...pasos(lab).filter((g) => !/-signed$/.test(g.name)), ...firmasDelComun(lab)];

test('Rounds_SameRoundTwice_DoesNotCount @story-7.37 @ac-1', () => {
  // la vuelta 1 se lanzó; se pide dos veces la 2 sin lanzar revisores en el medio: es la misma vuelta
  const lab = laboratorio({ fotos: [1], servidas: [1] });
  const a = lab.reloop(2);
  assert.equal(a.status, 0, a.stderr);
  const b = lab.reloop(2);
  assert.equal(b.status, 0, `la misma vuelta pedida dos veces no es otra: ${b.stderr}`);
  assert.deepEqual(lab.servidas(), [1, 2]);
  // con los revisores de la 2 lanzados, el pedido siguiente es la 3, como siempre: al tope de 2, lo dice
  lab.foto(2);
  const c = lab.reloop(2);
  assert.equal(c.status, 3, c.stderr);
  assert.match(c.stderr, /vuelta 3/i);
});

test('Cap_MachineFile_IgnoredAndSaidOnce (T58) @story-8.221 @ac-46', () => {
  // el ajuste por máquina ya no existe: el archivo viejo no sube el tope, y se dice una sola vez
  const lab = laboratorio({ fotos: [1, 2], servidas: [1, 2] });
  lab.maquina(6);
  const rr = () => JSON.parse(lab.cmd(PIPELINE, ['review-rounds', '--story', lab.story, '--repo', lab.repo, '--json']).stdout);
  const a = rr();
  assert.deepEqual([a.tope, a.tope_de], [2, 'repo']);
  assert.match(a.problemas.join(' '), /review-max-rounds\.json.*ya no existe y se ignora/);
  assert.doesNotMatch(rr().problemas.join(' '), /review-max-rounds/, 'una sola vez');
  assert.equal(gates(lab).filter((g) => g.name === 'review-cap-machine-ignored').length, 1);
  const r = lab.reloop(3);
  assert.equal(r.status, 3, 'el archivo no sube el tope');
  assert.match(r.stderr, /tope de 2 vueltas/);
});

test('Rounds_RunCost_CountsRoundsWithReviewers @story-7.37 @ac-2', () => {
  const lab = laboratorio({ fotos: [1, 2] });
  // el registro de revisores con cuatro arranques del paso 5 (dos sin revisores)
  const runs = path.join(lab.state, 'advisor-runs');
  fs.mkdirSync(runs, { recursive: true });
  const ts = new Date().toISOString();
  fs.writeFileSync(path.join(runs, `${SID}.jsonl`), [{ event: 'step5-start' }, { advisor: 'tycon-plugin-security-basics' }, { event: 'step5-start' },
    { event: 'step5-start' }, { advisor: 'tycon-plugin-security-basics' }, { event: 'step5-start' }].map((x) => JSON.stringify({ ts, ...x })).join('\n') + '\n');
  const rr = lab.cmd(PIPELINE, ['review-rounds', '--story', lab.story, '--repo', lab.repo, '--json']);
  assert.equal(rr.status, 0, rr.stderr);
  assert.equal(JSON.parse(rr.stdout).vueltas, 2);
  const c = lab.cmd(MARKER, ['clear', '--discard']);
  assert.match(c.stdout + c.stderr, /en 2 iteración/, 'el costo del run cuenta las vueltas con revisores');
});

// El laboratorio tiene cambios sin el ok de guardar: el cierre es `clear --discard`, que vuelca el costo igual.
// El costo del cierre cuenta sólo esta corrida: desde que arrancó y, si la línea nombra una story, la de esta.
function costoDelVolcado(lab) {
  const dir = path.join(lab.state, 'timing-history');
  const f = fs.readdirSync(dir).filter((x) => x.startsWith('9.8-')).sort().pop();
  return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).costo;
}
function registro(lab, lineas) {
  const runs = path.join(lab.state, 'advisor-runs');
  fs.mkdirSync(runs, { recursive: true });
  fs.writeFileSync(path.join(runs, `${SID}.jsonl`), lineas.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join('\n') + '\n');
}
const antes = () => new Date(Date.now() - 3600000).toISOString();
const despues = () => new Date(Date.now() + 1000).toISOString();

test('RunCost_OnlyThisStory @story-7.49 @ac-1', () => {
  const lab = laboratorio({ fotos: [1] });
  registro(lab, [
    { ts: antes(), advisor: 'tycon-plugin-security-basics', story: '9.7' }, { ts: antes(), advisor: 'tycon-story-validator', story: '9.7' },
    { ts: antes(), advisor: 'tycon-ac-coverage-checker', story: '9.7' },
    { ts: despues(), event: 'step5-start' },
    { ts: despues(), advisor: 'tycon-plugin-security-basics', story: '9.8' }, { ts: despues(), advisor: 'tycon-story-validator', story: '9.8' },
    // otra story que corrió en la misma sesión, después del arranque de ésta, tampoco es de esta corrida
    { ts: despues(), advisor: 'tycon-plugin-tests-coverage', story: '9.6' },
  ]);
  const c = lab.cmd(MARKER, ['clear', '--discard']);
  assert.match(c.stdout + c.stderr, /costo del run: 2 agentes/, c.stderr);
  assert.equal(costoDelVolcado(lab).spawns, 2);
});

test('RunCost_AdhocAfterStart_Counts @story-7.49 @ac-2', () => {
  const lab = laboratorio({ fotos: [1] });
  registro(lab, [{ ts: antes(), advisor: 'Explore' }, { ts: despues(), advisor: 'Explore' }, { ts: despues(), advisor: 'tycon-story-validator', story: '9.8' }]);
  lab.cmd(MARKER, ['clear', '--discard']);
  const costo = costoDelVolcado(lab);
  assert.deepEqual([costo.spawns, costo.adhoc], [2, 1]);
});

test('RunCost_NoTimestamp_Said @story-7.49 @ac-3', () => {
  const lab = laboratorio({ fotos: [1] });
  registro(lab, [{ advisor: 'tycon-story-validator', story: '9.8' }, { ts: 'no es una hora', advisor: 'Explore' }, { event: 'step5-start' },
    // sin hora pero de otra story: no es de esta corrida, ni para contarla como «sin hora»
    { advisor: 'tycon-story-validator', story: '9.7' }, '{ esto no es JSON',
    { ts: despues(), advisor: 'tycon-story-validator', story: '9.8' }]);
  lab.cmd(MARKER, ['clear', '--discard']);
  const costo = costoDelVolcado(lab);
  assert.equal(costo.spawns, 1);
  assert.equal(costo.sin_hora, 3);
  assert.equal(costo.ilegibles, 1);
});

test('RunCost_NoStart_OnlyThisStorySaid @story-7.49 @ac-1 @ac-3', () => {
  // un marcador sin hora de arranque: cuentan sólo las líneas que nombran esta story, y el volcado lo dice
  const lab = laboratorio({ fotos: [1] });
  const m = JSON.parse(fs.readFileSync(lab.markerFile, 'utf8')); delete m.startedAt; fs.writeFileSync(lab.markerFile, JSON.stringify(m));
  registro(lab, [{ ts: antes(), advisor: 'Explore' }, { ts: antes(), advisor: 'tycon-story-validator', story: '9.7' }, { ts: despues(), advisor: 'tycon-story-validator', story: '9.8' }]);
  lab.cmd(MARKER, ['clear', '--discard']);
  const costo = costoDelVolcado(lab);
  assert.equal(costo.spawns, 1);
  assert.equal(costo.sin_arranque, true);
});

test('Cap_OrgBadPrefixElement_DropsTheList (T58) @story-8.221 @ac-46 — un elemento malo de blocking_prefixes no queda contando', () => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rounds-prefijos-')));
  try {
    const arbol = path.join(base, 'arbol');
    fs.mkdirSync(arbol); fs.mkdirSync(path.join(base, 'home'));
    const acme = (repo) => ({ platform: 'github', org: 'acme', repo });
    fs.writeFileSync(path.join(arbol, 'team-repos.json'), JSON.stringify({ version: 1, public: acme('harness'), profile: acme('team-profile'), operations: acme('team-operations'),
      review: { max_rounds: 2, blocking_prefixes: ['PAGOS', 'datos'] } }));
    fs.symlinkSync(path.join(SCRIPTS, '..', '..', '..', 'scripts'), path.join(arbol, 'scripts'));
    const RR = require(path.join(SCRIPTS, 'lib', 'review-rounds.js'));
    const p = RR.prefijos({ env: { ...process.env, TYCON_GUIDES_DIR: arbol }, home: path.join(base, 'home') });
    assert.match(p.problems.join(' '), /blocking_prefixes\.1/);
    // la lista con un elemento malo cae entera: «datos» (DATOS-C1) no frena como seguridad, y PAGOS tampoco queda
    assert.equal(RR.clase('DATOS-C1', { prefijos: p }), null);
    assert.ok(!p.seguridad.includes('PAGOS'), JSON.stringify(p.seguridad));
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('Cap_Default_Three @story-7.37 @ac-3 @story-8.221 @ac-46', () => {
  const lab = laboratorio({ fotos: [1, 2, 3], servidas: [1, 2, 3], advisorsYaml: null });
  const r = lab.reloop(4);
  assert.equal(r.status, 3, r.stderr);
  assert.match(r.stderr, /tope de 3 vueltas/);
  assert.match(r.stderr, /no quedó nada abierto|quedó abierto/i);
  // una variable de ambiente antepuesta al comando (la podría poner el propio agente) no sube el tope
  const v = lab.reloop(4, [], { TYCON_REVIEW_MAX_ROUNDS: '99' });
  assert.equal(v.status, 3);
  assert.match(v.stderr, /tope de 3 vueltas/);
});

// 🔴 Falla con: al tope, con los hallazgos leídos y nada abierto, el aviso frenaba (sale 3) sin nada que decidir: 77 de
// 177 avisos de la medición de la 8.325.
// Al tope con un crítico arreglado que su revisor todavía no confirmó: hace falta una vuelta más.
function conCriticoPorConfirmar() {
  const lab = laboratorio({ fotos: [1, 2], servidas: [1, 2], findings: [hallazgo('SEC-C1', 'CRITICAL', 'fixed')] });
  const registro = path.join(lab.state, 'reported-criticals', `${SID}.jsonl`);
  fs.mkdirSync(path.dirname(registro), { recursive: true });
  fs.writeFileSync(registro, [
    { ts: T(1), kind: 'launched', advisor: 'tycon-plugin-security-basics', iter: 2, story: '9.8', run: RUN },
    { ts: T(2), kind: 'report', advisor: 'tycon-plugin-security-basics', iter: 2, story: '9.8', run: RUN, readable: true, criticals: [{ rule: 'SEC-C1', count: 1 }] },
  ].map((x) => JSON.stringify(x)).join('\n') + '\n');
  return lab;
}
// La primera vuelta extra de la corrida ya usada (otra vuelta, anotada después de que arrancó la corrida).
function usarLaPrimeraVueltaExtra(lab) {
  const marcador = JSON.parse(fs.readFileSync(path.join(lab.state, 'active', `${SID}.json`), 'utf8'));
  const despues = new Date(Date.parse(marcador.startedAt) + 1).toISOString();
  fs.appendFileSync(path.join(lab.state, 'gates.log'), `${JSON.stringify({ ts: despues, story: '9.8', iter: 99, name: 'extra-round', status: 'ok', via: 'primera-sin-firma' })}\n`);
}

// T-1026 PrimeraVueltaExtraSinFirma_LaSegundaConFirma
// 🔴 Falla con: la primera vuelta extra de la corrida que pide la firma del dueño, o la segunda que sale sin ella.
test('PrimeraVueltaExtraSinFirma_LaSegundaConFirma (T-1026)', () => {
  const lab = conCriticoPorConfirmar();
  // desde la tercera vuelta, la nota de repensar se pide igual, también sin firma
  const sinNota = lab.reloop(3);
  assert.equal(sinNota.status, 3, sinNota.stderr);
  assert.match(sinNota.stderr, /sin nota de «repensar el enfoque»/);
  assert.ok(!gates(lab).some((g) => g.name === 'extra-round'), 'sin la nota no se anota');
  const nota = lab.cmd(MARKER, ['rethink', '--iter', '3', '--repeated', 'El mismo hallazgo de seguridad en las dos vueltas sobre el mismo archivo',
    '--change', 'Cambia el enfoque: la validación pasa a la entrada del endpoint, antes de tocar la base', '--repo', lab.repo, '--story', lab.story]);
  assert.equal(nota.status, 0, nota.stderr);
  // pedida con --extra-round, dice que va sin firma (el freno no abre el cuadro por ella)
  const conBandera = lab.reloop(3, ['--extra-round']);
  assert.equal(conBandera.status, 3, conBandera.stderr);
  assert.match(conBandera.stderr, /primera vuelta extra de la ejecución: sale sin firma/);
  const primera = lab.reloop(3);
  assert.equal(primera.status, 0, primera.stderr);
  assert.match(primera.stderr, /primera vuelta extra de la ejecución y sale sin firma/);
  const anotada = gates(lab).filter((g) => g.name === 'extra-round');
  assert.equal(anotada.length, 1);
  assert.equal(anotada[0].iter, 3);
  assert.equal(anotada[0].via, 'primera-sin-firma');
  // la segunda vuelta extra de la corrida, pedida de verdad después de lanzar la primera, pide la firma, como siempre
  lab.foto(3);
  const segunda = lab.reloop(4);
  assert.equal(segunda.status, 3, segunda.stderr);
  assert.match(segunda.stderr, /--extra-round[^\n]*una persona lo aprueba en la ventana de permiso/);
  assert.equal(gates(lab).filter((g) => g.name === 'extra-round').length, 1, 'la segunda no se anota sin firma');
  // una de una corrida anterior de la misma historia no cuenta
  const rr = require(path.join(SCRIPTS, 'lib', 'review-rounds.js'));
  const estado = tmp('rr-primera-');
  fs.writeFileSync(path.join(estado, 'gates.log'), `${JSON.stringify({ ts: '2026-01-01T00:00:00.000Z', story: '9.8', iter: 4, name: 'extra-round', status: 'ok' })}\n`);
  assert.equal(rr.primeraExtraDeLaCorrida({ stateDir: estado, story: '9.8', desde: '2026-02-01T00:00:00.000Z' }), true);
  assert.equal(rr.primeraExtraDeLaCorrida({ stateDir: estado, story: '9.8', desde: '2025-12-01T00:00:00.000Z' }), false);
  assert.equal(rr.primeraExtraDeLaCorrida({ stateDir: estado, story: '9.8' }), false, 'sin la hora de arranque, cuenta cualquiera');
});

test('Cap_NadaAbierto_NoFrena: al tope sin nada abierto, sale 0 sin set y dice que siga', () => {
  const lab = laboratorio({ fotos: [1, 2], servidas: [1, 2], findings: [hallazgo('SEC-C1', 'CRITICAL', 'fixed'), hallazgo('TEST-W2', 'WARNING', 'fixed')] });
  const r = lab.reloop(3);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /no quedó nada abierto/i);
  assert.match(r.stderr, /Probar en vivo/);
  const out = JSON.parse(r.stdout);
  assert.deepEqual(out.rerun, [], 'no devuelve revisores');
  assert.doesNotMatch(r.stderr, /🛑/);
  const log = fs.readFileSync(path.join(lab.state, 'gates.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const aviso = log.filter((g) => g.name === 'review-cap-shown');
  assert.equal(aviso.length, 1);
  assert.equal(aviso[0].status, 'ok', 'se anota como ok, no como freno');
  // 🔴 el aviso sin nada abierto no cuenta como aviso para una vuelta extra: si después aparece un crítico, se avisa antes
  fs.writeFileSync(path.join(lab.run, 'findings.json'), JSON.stringify([hallazgo('SEC-C1', 'CRITICAL', 'open')]));
  const extra = lab.reloop(3, ['--extra-round']);
  assert.equal(extra.status, 3, extra.stderr);
  assert.match(extra.stderr, /todavía no se avisó el tope/);
  // 🔴 un crítico arreglado que su revisor todavía no confirmó necesita una vuelta más: sigue frenando y lo dice (con la
  // primera vuelta extra ya gastada: la primera sale sin firma, T-1026)
  const porConfirmar = conCriticoPorConfirmar();
  usarLaPrimeraVueltaExtra(porConfirmar);
  const pc = porConfirmar.reloop(3);
  assert.equal(pc.status, 3, pc.stderr);
  assert.match(pc.stderr, /espera que su revisor lo confirme/);
  // sin poder leer los hallazgos no es «nada abierto»: sigue frenando
  const sinArchivo = laboratorio({ fotos: [1, 2], servidas: [1, 2] });
  assert.equal(sinArchivo.reloop(3).status, 3);
  // con algo abierto, como siempre
  const conDeuda = laboratorio({ fotos: [1, 2], servidas: [1, 2], findings: [hallazgo('TEST-W2', 'WARNING', 'open')] });
  assert.equal(conDeuda.reloop(3).status, 3);
});

// 🔴 Falla con: el aviso del tope sin nada abierto que responde y deja seguir al comando que lo pidió. `advisors --iter N`
// calcularía el set igual, dejaría la vuelta como servida y pegaría un segundo JSON debajo del primero (T-959).
test('Cap_NadaAbierto_Advisors_UnSoloJSONYLaVueltaNoSeGasta @T-959', () => {
  const lab = laboratorio({ fotos: [1, 2], servidas: [1, 2], findings: [hallazgo('SEC-C1', 'CRITICAL', 'fixed')] });
  const r = lab.cmd(PIPELINE, ['advisors', '--iter', '3', '--repo', lab.repo, '--story', lab.story, '--files', 'src/a.js']);
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.mode, 'cap-nothing-open');
  assert.deepEqual(out.rerun, []);
  assert.deepEqual(lab.servidas(), [1, 2], 'la vuelta 3 no queda servida');
});

test('Cap_OrgAndRepo_RepoWins_BadValueSaid @story-7.37 @ac-4', () => {
  const rr = (lab) => JSON.parse(lab.cmd(PIPELINE, ['review-rounds', '--story', lab.story, '--repo', lab.repo, '--json']).stdout);
  const org = laboratorio({ org: { max_rounds: 3 }, advisorsYaml: null });
  assert.deepEqual([rr(org).tope, rr(org).tope_de], [3, 'organizacion']);
  const repo = laboratorio({ org: { max_rounds: 3 }, advisorsYaml: 'review:\n  max_rounds: 4\n' });
  assert.deepEqual([rr(repo).tope, rr(repo).tope_de], [4, 'repo']);
  const mal = laboratorio({ org: { max_rounds: 3 }, advisorsYaml: 'review:\n  max_rounds: 9\n' });
  const m = rr(mal);
  assert.deepEqual([m.tope, m.tope_de], [3, 'organizacion']);
  assert.match(m.problemas.join(' '), /max_rounds.*de 1 a 6.*no se usa/);
});

// 🔴 Falla con: con un modo de trabajo en la corrida, el tope salía sólo del modo y el review.max_rounds del repo se
// ignoraba sin aviso: un repo con 1 pasaba a tener 3 vueltas el día que se prenden los modos (T-2396)
test('Cap_RepoGanaAlModo_LaOrganizacionNo (T-2396)', () => {
  const RR = require(path.join(SCRIPTS, 'lib', 'review-rounds.js'));
  const conModo = (topes) => ({ storyId: '9.8', workMode: { id: 'new-feature', nombre: 'Funcionalidad nueva', topes } });
  const modo = conModo({ reviewers: 3, 'plan-review': 4, 'run-tests': 3 });
  const tope = (lab, marker, paso) => RR.topeSinMaquina({ repo: lab.repo, env: lab.env, home: lab.home, marker, paso });
  // el repo pone 1 y el modo 3: gana el repo, y se dice de dónde salió
  const repo = laboratorio({ org: { max_rounds: 5 }, advisorsYaml: 'review:\n  max_rounds: 1\n' });
  assert.deepEqual(tope(repo, modo), { value: 1, source: 'repo', problems: [] });
  assert.deepEqual(RR.tope({ repo: repo.repo, env: repo.env, home: repo.home, marker: modo }), { value: 1, source: 'repo', problems: [] }, 'tope() lee lo mismo');
  assert.equal(tope(repo, modo, 'plan-review').value, 1, 'el mismo orden para la revisión del plan');
  // sin ajuste del repo, el modo, y la organización no le gana
  const sinRepo = laboratorio({ org: { max_rounds: 5 }, advisorsYaml: null });
  assert.deepEqual(tope(sinRepo, modo), { value: 3, source: 'modo', problems: [] });
  assert.deepEqual(tope(sinRepo, modo, 'plan-review'), { value: 4, source: 'modo', problems: [] });
  // sin modo, como siempre: la organización
  assert.deepEqual([tope(sinRepo, null).value, tope(sinRepo, null).source], [5, 'organizacion']);
  // un valor del repo fuera de rango no se usa: el modo, y se dice
  const mal = laboratorio({ org: { max_rounds: 5 }, advisorsYaml: 'review:\n  max_rounds: 9\n' });
  const m = tope(mal, modo);
  assert.deepEqual([m.value, m.source], [3, 'modo']);
  assert.match(m.problems.join(' '), /max_rounds.*de 1 a 6.*no se usa/);
  // un modo sin «Revisar el plan» (tope null) no tapa nada: el repo
  assert.deepEqual(tope(repo, conModo({ reviewers: 2, 'plan-review': null, 'run-tests': 3 }), 'plan-review'), { value: 1, source: 'repo', problems: [] });
});

test('Cap_SecurityCritical_AsksThePerson @story-7.37 @ac-5', () => {
  const lab = laboratorio({ fotos: [1, 2], servidas: [1, 2], findings: [hallazgo('SEC-C1', 'CRITICAL', 'open'), hallazgo('TEST-W2', 'WARNING', 'open')] });
  const r = lab.reloop(3);
  assert.equal(r.status, 3);
  assert.match(r.stderr, /SEC-C1/);
  assert.match(r.stderr, /seguridad o (de )?datos/);
  assert.match(r.stderr, /--extra-round/);
  assert.match(r.stderr, /waive-critical/);
  // lo escrito en el chat no la autoriza: ni con la cita (aun la que la nombra), ni sin la ventana
  lab.conversar([delDev('dale, una vuelta más para arreglar el SEC-C1')]);
  const cita = lab.reloop(3, ['--extra-round', '--approved-by', 'Dev de Prueba', '--quote', 'dale, una vuelta más para arreglar el SEC-C1'], {}, { ventana: true });
  assert.equal(cita.status, 3, 'la cita no autoriza otra vuelta');
  assert.match(cita.stderr, /No se autorizó la vuelta extra 3: la cita ya no la autoriza/);
  const sin = lab.reloop(3, ['--extra-round', '--approved-by', 'Dev de Prueba']);
  assert.equal(sin.status, 3, 'sin la ventana no se sirve');
  assert.match(sin.stderr, /no pasó por la ventana/);
  assert.ok(!gates(lab).some((g) => g.name === 'extra-round'), 'no se anota una vuelta que no se sirvió');
  // aprobada en la ventana, la vuelta extra se sirve (la tercera, además, pide su nota de repensar)
  const nota = lab.cmd(MARKER, ['rethink', '--iter', '3', '--repeated', 'El mismo hallazgo de seguridad en las dos vueltas sobre el mismo archivo',
    '--change', 'Cambia el enfoque: la validación pasa a la entrada del endpoint, antes de tocar la base', '--repo', lab.repo, '--story', lab.story]);
  assert.equal(nota.status, 0, nota.stderr);
  const ok = lab.reloop(3, ['--extra-round', '--approved-by', 'Dev de Prueba'], {}, { ventana: true });
  assert.equal(ok.status, 0, ok.stderr);
  assert.ok(gates(lab).some((g) => g.name === 'extra-round' && g.iter === 3), 'la vuelta extra queda anotada');
});

// 🔴 Falla con: la decisión con código (owner-decisions.js) que firma la vuelta extra sin la nota de repensar: su pase no
// pasa por el control previo del guion, y la nota se pide antes de gastarlo (parte D, tanda 4).
test('Cap_ExtraRound_DecisionPass_StillAsksTheRethinkNote', () => {
  const lab = laboratorio({ fotos: [1, 2], servidas: [1, 2], findings: [hallazgo('SEC-C1', 'CRITICAL', 'open')] });
  assert.equal(lab.reloop(3).status, 3);
  const r = lab.reloop(3, ['--extra-round'], { TYCON_OWNER_DECISION: 'abcdefabcdef' });
  assert.equal(r.status, 3, r.stderr);
  assert.match(r.stderr, /No se autorizó la vuelta extra 3:/);
  assert.match(r.stderr, /repensar/);
  // la nota se pidió antes del pase: no llegó a buscar la decisión
  assert.doesNotMatch(r.stderr, /decisión abcdefabcdef/);
  assert.ok(!gates(lab).some((g) => g.name === 'extra-round'), 'no se anota una vuelta que no se sirvió');
});

// 🔴 Falla con: --delegated que todavía sirve la vuelta extra por la frase del dueño, o un aviso del tope que lo ofrece.
test('Cap_ExtraRoundDelegated_YaNoAutoriza', () => {
  // Sin el perfil del equipo, la vuelta extra la aprueba una persona. El perfil se lee del árbol del arnés que corre, y
  // el árbol de la noche trae el del equipo, que la puede listar como trámite (eso lo mide T80a): esta prueba corre una
  // copia propia del arnés, sin el perfil.
  const copia = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'tests', 'lib', 'harness-copy.js')).harnessCopy();
  fs.rmSync(path.join(copia, 'team-profile.json'), { force: true });
  const tope = (lab, extra = []) => spawnSync(process.execPath, [path.join(copia, 'skills', 'tycon-pipeline', 'scripts', 'pipeline.js'),
    'smart-reloop', '--iter', '3', '--repo', lab.repo, '--story', lab.story, '--files', 'src/a.js', ...extra], { encoding: 'utf8', env: lab.env });
  const lab = laboratorio({ fotos: [1, 2], servidas: [1, 2], findings: [hallazgo('SEC-C1', 'CRITICAL', 'open')] });
  const aviso = tope(lab);
  assert.doesNotMatch(aviso.stderr, /--delegated/);
  // la vuelta extra la firma el dueño: el cartel no ofrece la delegación sin ventana
  assert.doesNotMatch(aviso.stderr, /sin ventana/);
  lab.conversar([delDev('aprobá una vuelta más')]);
  const sin = tope(lab, ['--extra-round', '--delegated']);
  assert.equal(sin.status, 3);
  assert.match(sin.stderr, /--delegated ya no la autoriza/);
  assert.ok(!gates(lab).some((g) => g.name === 'extra-round'), 'no se anota una vuelta que no se sirvió');
});

// Pasado el tope, la vuelta extra la firma el dueño. Ya no es firma de trámite, y la coordinadora la firma por delegación
// sólo con el dueño ausente (T-1296, delegated-signing-confirm.test.js), aunque el perfil la liste en delegated_signing.
// 🔴 Falla con: el cartel que dice «firma de trámite» o que ofrece la delegación sin ventana con el perfil que la lista, o
//    el catálogo que la deja delegar.
test('Cap_VueltaExtra_LaFirmaElDueno: con el perfil que la lista, ni trámite ni delegación', () => {
  const cat = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'signatures.js'));
  assert.equal(cat.delegable('extra-round'), false, 'el catálogo no la deja delegar');
  const auto = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'automatic-signing.js'));
  assert.equal(auto.esDeTramite({ firma: 'extra-round', perfil: () => ({ delegated_signing: ['extra-round'] }) }).ok, false, 'no es trámite');
  const copia = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'tests', 'lib', 'harness-copy.js')).harnessCopy();
  const perfil = path.join(copia, 'team-profile.json');
  const tope = (lab, extra = []) => spawnSync(process.execPath, [path.join(copia, 'skills', 'tycon-pipeline', 'scripts', 'pipeline.js'),
    'smart-reloop', '--iter', '3', '--repo', lab.repo, '--story', lab.story, '--files', 'src/a.js', ...extra], { encoding: 'utf8', env: lab.env });
  const findings = [hallazgo('SEC-C1', 'CRITICAL', 'open')];
  fs.writeFileSync(perfil, JSON.stringify({ approvals: { delegated_signing: ['extra-round'] } }));
  try {
    const con = laboratorio({ fotos: [1, 2], servidas: [1, 2], findings });
    const b = tope(con);
    assert.equal(b.status, 3, b.stderr);
    assert.doesNotMatch(b.stderr, /firma de trámite|la da el arnés/);
    assert.doesNotMatch(b.stderr, /sin ventana/);
    assert.match(b.stderr, /--extra-round[^\n]*una persona lo aprueba en la ventana de permiso/);
    assert.match(b.stderr, /waive-critical/);
    const d = tope(con, ['--extra-round', '--delegated']);
    assert.match(d.stderr, /--delegated ya no la autoriza/);
    assert.doesNotMatch(d.stderr, /firma de trámite|la da el arnés/);
  } finally { fs.rmSync(perfil, { force: true }); }
});

test('Cap_ExtraRound_TheWholeProcedure (2.3): al tope con algo de seguridad, la vuelta extra sale con sus pasos en orden y los comandos armados', () => {
  // 🔴 mutación: decir sólo «el mismo comando con --extra-round» (sin la nota de repensar, la firma frena después)
  const lab = laboratorio({ fotos: [1, 2], servidas: [1, 2], findings: [hallazgo('SEC-C1', 'CRITICAL', 'open')] });
  const r = lab.reloop(3);
  assert.equal(r.status, 3);
  const nota = r.stderr.search(/marker\.js"? rethink --iter 3 /);
  const extra = r.stderr.search(/pipeline\.js"? smart-reloop [^\n]*--extra-round/);
  assert.ok(nota >= 0, `trae la nota de repensar armada: ${r.stderr}`);
  assert.ok(extra >= 0, `trae el pedido con --extra-round armado: ${r.stderr}`);
  assert.ok(nota < extra, 'la nota va antes de la aprobación');
  // la aprobación va en la ventana o con un click en el cuadro, sin la terminal (decisión 285)
  assert.match(r.stderr, /una persona lo aprueba en la ventana de permiso o con un click en el cuadro que da el freno/);
  assert.doesNotMatch(r.stderr, /--terminal/);
  // con la nota escrita, ese paso ya no se pide
  const n = lab.cmd(MARKER, ['rethink', '--iter', '3', '--repeated', 'El mismo hallazgo de seguridad en las dos vueltas sobre el mismo archivo',
    '--change', 'Cambia el enfoque: la validación pasa a la entrada del endpoint, antes de tocar la base', '--repo', lab.repo, '--story', lab.story]);
  assert.equal(n.status, 0, n.stderr);
  const r2 = lab.reloop(3);
  assert.doesNotMatch(r2.stderr, /rethink --iter 3 /);
  assert.match(r2.stderr, /smart-reloop [^\n]*--extra-round/);
});

test('Cap_ExtraRound_PedidoLiteralYConSubcomando (2.3): el pedido de la vuelta extra lo aprueba la ventana, también armado desde el gancho', () => {
  const ctx = require(path.join(SCRIPTS, 'lib', 'pipeline-advisor-context.js'));
  // 🔴 mutación: armarlo con `$HOME` (la ventana de permiso no aprueba una ruta que no es literal)
  const desdeElPedido = ctx.pasosDeLaVueltaExtra({ iter: 2, runDir: null, argv: ['node', PIPELINE, 'smart-reloop', '--iter', '2', '--story', '/a b/s.md'] }).join('\n');
  assert.doesNotMatch(desdeElPedido, /\$HOME/);
  assert.match(desdeElPedido, /pipeline\.js"? smart-reloop --iter 2 --story '\/a b\/s\.md' --extra-round/);
  // 🔴 mutación: tomar los argumentos del proceso que corre (el gancho del lanzamiento no trae ninguno: salía sin subcomando)
  // y con sus datos: la ruta de la historia y --files (smart-reloop sin archivos sale 2)
  const desdeElGancho = ctx.pasosDeLaVueltaExtra({ iter: 2, runDir: null, repoAbs: '/repo', storyPath: '/repo/s.md', argv: ['node', '/x/on-advisor-run.js'] }).join('\n');
  assert.match(desdeElGancho, /pipeline\.js"? smart-reloop --repo \/repo --story \/repo\/s\.md --iter 2 --files <los archivos del cambio> --extra-round/);
  assert.doesNotMatch(desdeElGancho, /\$HOME/);
});

test('Cap_Eximirlo_ConLaSesion (2.8): la exención del tope da el comando con la ruta estable, para la ventana o el cuadro, sin la terminal', () => {
  // 🔴 mutación: volver a sumar la forma de la terminal (decisión 285: una vez ofrecida, se sigue usando aunque el click ande)
  const lab = laboratorio({ fotos: [1, 2], servidas: [1, 2], findings: [hallazgo('SEC-C1', 'CRITICAL', 'open')] });
  const r = lab.reloop(3);
  assert.equal(r.status, 3);
  assert.match(r.stderr, /\(b\) Eximirlo: [^\n]*marker\.js"? waive-critical --rule <regla> --file <archivo> --reason "<por qué>"/);
  assert.match(r.stderr, /\(b\) Eximirlo: [^\n]*\(la persona lo aprueba en la ventana de permiso o con un click en el cuadro que da el freno\)/);
  assert.doesNotMatch(r.stderr, /waive-critical [^\n]*--terminal/);
});

test('Cap_OtherOpen_DebtCommandFirst (5.4): la deuda se anota con el comando primero, y el archivo no se edita a mano', () => {
  // 🔴 mutación: describir el cambio de campo en findings.json (invita a editarlo a mano, y la próxima escritura lo pisa)
  const lab = laboratorio({ fotos: [1, 2], servidas: [1, 2], findings: [hallazgo('TEST-C1', 'CRITICAL', 'open')] });
  const r = lab.reloop(3);
  assert.equal(r.status, 3);
  const comando = r.stderr.indexOf('pipeline.js write-findings');
  const campo = r.stderr.indexOf('"disposition": "deferred"');
  assert.ok(comando >= 0 && campo >= 0 && comando < campo, `el comando antes que el campo: ${r.stderr}`);
  assert.match(r.stderr, /no se edita a mano/);
});

test('Cap_OtherOpen_BecomesDebt @story-7.37 @ac-6', () => {
  const lab = laboratorio({ fotos: [1, 2], servidas: [1, 2], findings: [hallazgo('TEST-C1', 'CRITICAL', 'open'), hallazgo('REACT-W3', 'WARNING', 'deferred')] });
  const r = lab.reloop(3);
  assert.equal(r.status, 3);
  assert.match(r.stderr, /deuda/);
  assert.match(r.stderr, /TEST-C1/);
  assert.doesNotMatch(r.stderr, /--extra-round/, 'sin nada de seguridad o datos no se ofrece la vuelta extra');
  // anotada como deuda con write-findings, la marca no se pierde y el cierre la nombra
  const f = path.join(lab.repo, 'deuda.json');
  fs.writeFileSync(f, JSON.stringify([{ ...hallazgo('TEST-C1', 'CRITICAL', 'deferred', { deuda: 'tope' }), advisor: 'orquestador' }]));
  const w = lab.cmd(PIPELINE, ['write-findings', '--story', lab.story, '--repo', lab.repo, '--findings', f]);
  assert.equal(w.status, 0, w.stderr);
  const escritos = JSON.parse(fs.readFileSync(path.join(lab.run, 'findings.json'), 'utf8'));
  assert.equal((Array.isArray(escritos) ? escritos : escritos.findings)[0].deuda, 'tope');
  const linea = lab.cmd(PIPELINE, ['review-rounds', '--story', lab.story, '--repo', lab.repo]);
  assert.match(linea.stdout, /1 como deuda \(TEST-C1\)/);
});

test('Close_BlockingCriticalOpen_Blocks @story-7.37 @ac-7', () => {
  for (const f of [hallazgo('TENANT-C1', 'CRITICAL', 'deferred'), hallazgo('SIGNALR-C2', 'CRITICAL', 'open', { advisor: 'pase adversarial' })]) {
    const lab = laboratorio({ fotos: [1, 2], findings: [f] });
    const r = lab.cmd(MARKER, ['complete-step', '8']);
    assert.notEqual(r.status, 0, f.rule_id);
    assert.match(r.stderr, new RegExp(`${f.rule_id}.*seguridad o (de )?datos|seguridad o (de )?datos.*${f.rule_id}`, 's'), r.stderr);
  }
});

// 🔴 Falla con: el cartel del cierre que dice que la vuelta extra «le pide el permiso en la ventana de permiso» cuando el
// perfil del equipo la lista como firma de trámite (fila 80: la sesión y dos coordinadoras la tomaron por la firma del
// dueño), o que dice «trámite» sin el perfil, o que deja de decir que eximir el crítico es de una persona.
// El freno del cierre dice que la vuelta extra la firma el dueño, también con el perfil que la lista como trámite.
// 🔴 Falla con: el cartel del cierre que dice «trámite», o que no nombra la ventana del dueño.
test('T80b Close_VueltaExtra_LaFirmaElDueno: el freno del cierre no la ofrece como trámite, con o sin el perfil', () => {
  const copia = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'tests', 'lib', 'harness-copy.js')).harnessCopy();
  const perfil = path.join(copia, 'team-profile.json');
  const cierre = (lab) => spawnSync(process.execPath, [path.join(copia, 'skills', 'tycon-pipeline', 'scripts', 'marker.js'), 'complete-step', '8'],
    { encoding: 'utf8', cwd: lab.repo, env: lab.env });
  const findings = [hallazgo('SEC-C1', 'CRITICAL', 'open')];
  for (const conPerfil of [false, true]) {
    if (conPerfil) fs.writeFileSync(perfil, JSON.stringify({ approvals: { delegated_signing: ['extra-round'] } }));
    else fs.rmSync(perfil, { force: true });
    try {
      const a = cierre(laboratorio({ fotos: [1, 2], findings }));
      assert.notEqual(a.status, 0, a.stderr);
      assert.match(a.stderr, /SEC-C1/);
      assert.match(a.stderr, /Lo decide una persona: arreglarlo/);
      assert.match(a.stderr, /que le pide el permiso en la ventana de permiso/);
      assert.doesNotMatch(a.stderr, /trámite/);
    } finally { fs.rmSync(perfil, { force: true }); }
  }
});

test('Close_UnreadableFindings_NeverNothingOpen @story-7.37 @ac-7 @ac-8', () => {
  // no poder leer los hallazgos no es «no quedó nada abierto»: el paso 8 frena y la línea del cierre lo dice
  const lab = laboratorio({ fotos: [1, 2] });
  fs.writeFileSync(path.join(lab.run, 'findings.json'), '{ esto no es JSON');
  const c = lab.cmd(MARKER, ['complete-step', '8']);
  assert.notEqual(c.status, 0);
  assert.match(c.stderr, /findings\.json/, 'lo frena el control de findings.json');
  assert.doesNotMatch(c.stdout + c.stderr, /BLOQUEADO — 0 crítico/);
  const l = lab.cmd(PIPELINE, ['review-rounds', '--story', lab.story, '--repo', lab.repo]);
  assert.match(l.stdout, /lo abierto no lo pude mirar/);
  assert.doesNotMatch(l.stdout, /quedó abierto: nada/);
  const r = lab.reloop(3);
  assert.match(r.stderr, /No pude mirar lo abierto/);
});

test('Close_SaysRoundsAndOpen @story-7.37 @ac-8', () => {
  const lab = laboratorio({ fotos: [1, 2], findings: [hallazgo('SEC-C1', 'CRITICAL', 'fixed'), hallazgo('REACT-W3', 'WARNING', 'deferred', { deuda: 'tope' })] });
  const r = lab.cmd(PIPELINE, ['review-rounds', '--story', lab.story, '--repo', lab.repo]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /2 vueltas de revisores \(tope 2\); quedó abierto: 1 como deuda \(REACT-W3\)\./);
  const paso8 = fs.readFileSync(path.join(SCRIPTS, '..', 'steps', 'step-11-prepare-commit.md'), 'utf8');
  assert.match(paso8, /pipeline\.js review-rounds/);
});

test('Cap_ExtraRound_Judge: «tercera vuelta» y los ordinales autorizan; negarla o preguntarla, no', () => {
  const juez = require(path.join(SCRIPTS, 'lib', 'review-rounds.js')).juezDeLaVuelta();
  for (const t of ['dale, tercera vuelta', 'hacé una tercera vuelta para el SEC-C1', 'ok, 3ra vuelta', 'va la cuarta vuelta', 'dale, una vuelta más']) {
    assert.equal(juez(t), null, `«${t}» autoriza otra vuelta`);
  }
  for (const t of ['no hagas una tercera vuelta', 'sin tercera vuelta, cerrala', '¿tercera vuelta?', 'cerrá sin más vueltas', 'la tercera revisión']) {
    assert.ok(juez(t), `«${t}» no autoriza otra vuelta`);
  }
});

// ── La vuelta extra pedida para otra sesión ───────────────────────────────────────────────────────────────────────────
//
// La coordinadora corre `smart-reloop --extra-round --for-session <D>`: el pedido lo arma `decidir` de verdad con el
// evento de la coordinadora, y el guion lo verifica de verdad con el árbol de procesos de la prueba (window-passed.js).

const ow = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'owner-window.js'));
const { arbolDelFreno, arbolDelGuion } = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'tests', 'lib', 'window-passed.js'));
// las rutas dentro del texto del comando: en Windows, con `/` (lib/shell-path.js); el guion las recibe igual
const { shellPath } = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'tests', 'lib', 'shell-path.js'));
const COORD = 'ses-coord';
// stable-data: el pedido se registra con esta hora y el guion lo verifica un minuto después
const AHORA = Date.now();
/** El guion que corre `cmd`, para `conVentana`: el árbol del freno es de Mac, así que el suyo también, con sus reglas. */
const guionEnMac = (lab, cmd) => ({ arbol: { arbol: arbolDelGuion(lab.home, cmd, 'darwin'), pid: 301, ahora: AHORA + 60000, plataforma: 'darwin' } });

/** La vuelta `iter` pedida por la coordinadora para la sesión del laboratorio; `pedir`: que el freno arme el pedido antes. */
function vueltaParaOtra(lab, iter, extra, { pedir = true, sesion = COORD } = {}) {
  const args = [PIPELINE, 'smart-reloop', '--iter', String(iter), '--repo', lab.repo, '--story', lab.story, '--files', 'src/a.js', ...extra].map((a) => shellPath(a));
  const cmd = `node ${args.join(' ')}`;
  if (pedir) {
    const p = ow.decidir({ evento: { session_id: COORD, tool_use_id: 'toolu_01', hook_event_name: 'PreToolUse', tool_name: 'Bash', permission_mode: 'default', tool_input: { command: cmd } },
      escapes: [], arbol: arbolDelFreno(), plataforma: 'darwin', pid: 201, casa: lab.home, ahora: AHORA, delegacion: () => ({ ok: false, motivo: 'sin delegación en la prueba' }), clasificar: () => null, comprobar: () => null });
    assert.equal(p.decision, 'ask', p.texto);
  }
  return spawnSync(process.execPath, args, { encoding: 'utf8',
    env: conVentana({ ...lab.env, CLAUDE_CODE_SESSION_ID: sesion }, guionEnMac(lab, cmd)) });
}
const vigentes = (lab) => { try { return fs.readdirSync(ow.carpeta(lab.home)).filter((f) => f.endsWith('.json')); } catch (_) { return []; } };

test('VueltaExtra_ForSession_SeAnotaEnLaCorridaDestino @story-8.142 @ac-2 @ac-3', () => {
  const lab = laboratorio({ fotos: [1, 2], servidas: [1, 2], findings: [hallazgo('SEC-C1', 'CRITICAL', 'open')] });
  // la sesión de la corrida llega al tope y deja su nota de la tercera vuelta
  assert.equal(lab.reloop(3).status, 3);
  const nota = lab.cmd(MARKER, ['rethink', '--iter', '3', '--repeated', 'El mismo hallazgo de seguridad en las dos vueltas sobre el mismo archivo',
    '--change', 'Cambia el enfoque: la validación pasa a la entrada del endpoint, antes de tocar la base', '--repo', lab.repo, '--story', lab.story]);
  assert.equal(nota.status, 0, nota.stderr);
  const marcador = fs.readFileSync(lab.markerFile, 'utf8');
  // sin --extra-round, otra sesión no puede pedir el set: sale 2 sin escribir
  const sinExtra = vueltaParaOtra(lab, 3, ['--for-session', SID], { pedir: false });
  assert.equal(sinExtra.status, 2, sinExtra.stdout + sinExtra.stderr);
  assert.ok(!gates(lab).some((g) => g.name === 'extra-round'));
  // la vuelta extra aprobada en la ventana de la coordinadora queda anotada para la corrida de la sesión destino
  const r = vueltaParaOtra(lab, 3, ['--extra-round', '--for-session', SID]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const linea = gates(lab).find((g) => g.name === 'extra-round');
  assert.ok(linea, 'la vuelta extra quedó anotada');
  assert.deepEqual([linea.story, linea.iter, linea.via, linea.por], ['9.8', 3, 'ventana', COORD]);
  assert.ok(gates(lab).some((g) => g.name === 'extra-round-signed' && g.sesion === COORD && g.destino === SID));
  assert.equal(fs.readFileSync(lab.markerFile, 'utf8'), marcador, 'el marcador destino no se tocó');
  assert.ok(!fs.existsSync(path.join(lab.state, 'active', `${COORD}.json`)), 'no le nació marcador a la coordinadora');
  assert.equal(vigentes(lab).length, 0, 'el pedido se gastó');
});

test('VueltaExtra_ForSession_SinFirmaPendiente_NoSirve @story-8.142 @ac-2', () => {
  // dentro del tope no hay firma que dar: otra sesión no saca el set de la corrida ajena por este camino
  const lab = laboratorio({ fotos: [1], servidas: [1] });
  const r = vueltaParaOtra(lab, 2, ['--extra-round', '--for-session', SID]);
  assert.notEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stderr, /La vuelta 2 está dentro del tope de 2/);
  assert.deepEqual(lab.servidas(), [1], 'no anotó una vuelta servida');
  assert.equal(vigentes(lab).length, 1, 'el pedido sigue sin gastar');
  // una sesión sin marcador abierto: sale 2 antes de la firma
  const otra = vueltaParaOtra(laboratorio({ fotos: [1, 2], servidas: [1, 2] }), 3, ['--extra-round', '--for-session', 'ses-z'], { pedir: false });
  assert.equal(otra.status, 2, otra.stdout + otra.stderr);
  assert.match(otra.stderr, /ses-z/);
  // sin variable de sesión y sin --terminal: sale 2 sin pasar por la firma
  const tope = laboratorio({ fotos: [1, 2], servidas: [1, 2] });
  const sinSesion = vueltaParaOtra(tope, 3, ['--extra-round', '--for-session', SID], { pedir: false, sesion: '' });
  assert.equal(sinSesion.status, 2, sinSesion.stdout + sinSesion.stderr);
  assert.match(sinSesion.stderr, /--terminal/);
  // un marcador que no se puede leer no es «sin ejecución abierta», y el registro no se gasta
  fs.writeFileSync(path.join(tope.state, 'active', 'ses-rota.json'), '{ no es json');
  const rota = vueltaParaOtra(tope, 3, ['--extra-round', '--for-session', 'ses-rota']);
  assert.equal(rota.status, 2, rota.stdout + rota.stderr);
  assert.match(rota.stderr, /no pude leer/);
  assert.equal(vigentes(tope).length, 1, 'el pedido sigue sin gastar');
  // la corrida de la sesión destino es de otra historia que --story: sale 2 sin gastar el registro
  fs.writeFileSync(path.join(tope.state, 'active', 'ses-otra.json'), JSON.stringify({ storyId: '7.7', sessionId: 'ses-otra', startedAt: new Date().toISOString() }));
  const ajena = vueltaParaOtra(tope, 3, ['--extra-round', '--for-session', 'ses-otra']);
  assert.equal(ajena.status, 2, ajena.stdout + ajena.stderr);
  assert.match(ajena.stderr, /7\.7/);
  assert.equal(vigentes(tope).length, 2, 'ningún pedido gastado');
  assert.ok(!gates(tope).some((g) => g.name === 'extra-round'));
});

// ── El chequeo antes de la ventana ────────────────────────────────────────────────────────────────────────────────────
//
// El freno corre el guion en modo de chequeo antes de abrir la ventana: si se negaría, no la abre. Cada requisito de la
// vuelta extra con su prueba: dentro del tope, ya autorizada y, desde la tercera, sin su nota de repensar.

/** El pedido de la ventana de la sesión de la corrida, con el chequeo de verdad en la HOME del laboratorio. */
function pedirConChequeo(lab, iter, extra = []) {
  const cmd = `node ${[PIPELINE, 'smart-reloop', '--iter', String(iter), '--repo', lab.repo, '--story', lab.story, '--files', 'src/a.js', '--extra-round', ...extra].map((a) => shellPath(a)).join(' ')}`;
  return ow.decidir({ evento: { session_id: SID, tool_use_id: 'toolu_01', hook_event_name: 'PreToolUse', tool_name: 'Bash', permission_mode: 'default', tool_input: { command: cmd }, cwd: lab.repo },
    escapes: [], arbol: arbolDelFreno(), plataforma: 'darwin', pid: 201, casa: lab.home, ahora: AHORA, delegacion: () => ({ ok: false, motivo: 'sin delegación en la prueba' }), clasificar: () => null,
    comprobar: (o) => ow.comprobarConElGuion({ ...o, env: lab.env }) });
}
const NOTA = ['--repeated', 'El mismo hallazgo de seguridad en las dos vueltas sobre el mismo archivo',
  '--change', 'Cambia el enfoque: la validación pasa a la entrada del endpoint, antes de tocar la base'];

// 🔴 Falla con: la ventana para una vuelta que no necesita firma (dentro del tope), o el guion que la sirve igual.
test('Precheck_VueltaExtraDentroDelTope_NoAbreLaVentana', () => {
  const lab = laboratorio({ fotos: [1], servidas: [1] });
  const p = pedirConChequeo(lab, 2);
  assert.equal(p.decision, 'deny', p.texto);
  assert.match(p.texto, /No abrí la ventana/);
  assert.match(p.texto, /no necesita la vuelta extra/);
  assert.equal(vigentes(lab).length, 0, 'sin pedido');
  // el guion solo, aunque llegue la firma, tampoco la gasta
  const r = lab.reloop(2, ['--extra-round'], {}, { ventana: true });
  assert.notEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stderr, /no necesita la vuelta extra/);
  assert.deepEqual(lab.servidas(), [1]);
  assert.ok(!gates(lab).some((g) => /^extra-round/.test(g.name)), 'sin firma ni vuelta anotada');
});

// 🔴 Falla con: la ventana de la tercera vuelta abierta sin su nota de repensar (el guion la rechazaba después del «Sí»).
test('Precheck_TerceraVueltaSinNota_NoAbreLaVentana', () => {
  const lab = laboratorio({ fotos: [1, 2], servidas: [1, 2], findings: [hallazgo('SEC-C1', 'CRITICAL', 'open')] });
  assert.equal(lab.reloop(3).status, 3, 'el aviso del tope');
  const p = pedirConChequeo(lab, 3);
  assert.equal(p.decision, 'deny', p.texto);
  assert.match(p.texto, /No abrí la ventana/);
  assert.match(p.texto, /rethink/);
  assert.equal(vigentes(lab).length, 0, 'sin pedido');
  // con la ventana aprobada igual, la nota se pide antes de gastar la firma
  const r = lab.reloop(3, ['--extra-round'], {}, { ventana: true });
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.match(r.stderr, /rethink/);
  assert.ok(!gates(lab).some((g) => /^extra-round/.test(g.name)), 'la firma no se usó');
  // con la nota, el chequeo pasa: la ventana se abre, y el chequeo no firmó ni sirvió nada
  assert.equal(lab.cmd(MARKER, ['rethink', '--iter', '3', ...NOTA, '--repo', lab.repo, '--story', lab.story]).status, 0);
  const ok = pedirConChequeo(lab, 3);
  assert.equal(ok.decision, 'ask', ok.texto);
  assert.equal(vigentes(lab).length, 1);
  assert.ok(!gates(lab).some((g) => /^extra-round/.test(g.name)), 'el chequeo no firmó');
  assert.deepEqual(lab.servidas(), [1, 2], 'el chequeo no sirvió la vuelta');
});

// 🔴 Falla con: otra firma pedida para una vuelta extra que ya está autorizada.
test('Precheck_VueltaExtraYaAutorizada_NoAbreLaVentana', () => {
  const lab = laboratorio({ fotos: [1, 2], servidas: [1, 2], findings: [hallazgo('SEC-C1', 'CRITICAL', 'open')] });
  assert.equal(lab.reloop(3).status, 3);
  assert.equal(lab.cmd(MARKER, ['rethink', '--iter', '3', ...NOTA, '--repo', lab.repo, '--story', lab.story]).status, 0);
  const primera = lab.reloop(3, ['--extra-round'], {}, { ventana: true });
  assert.equal(primera.status, 0, primera.stderr);
  const p = pedirConChequeo(lab, 3);
  assert.equal(p.decision, 'deny', p.texto);
  assert.match(p.texto, /ya está autorizada/);
  // sin --extra-round, la vuelta autorizada se sirve sin otra firma
  const sin = lab.reloop(3);
  assert.equal(sin.status, 0, sin.stderr);
});

// ── La vuelta dentro del tope pedida para otra sesión dice el tope (8.271) ────────────────────────────────────────────
//
// «No se pide para otra sesión» se leía como «--for-session está prohibido». Lo que pasa es que la vuelta no necesita
// firma: está dentro del tope, o la vuelta extra ya está autorizada. El mensaje lo dice y dice quién la pide.

test('VueltaExtra_ForSession_DentroDelTope_DiceElTope @story-8.271 @ac-4', () => {
  const lab = laboratorio({ fotos: [1, 2], servidas: [1, 2], advisorsYaml: 'review:\n  max_rounds: 3\n' });
  const r = vueltaParaOtra(lab, 3, ['--extra-round', '--for-session', SID]);
  assert.notEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stderr, /La vuelta 3 está dentro del tope de 3: no necesita la vuelta extra ni la firma/);
  assert.match(r.stderr, /la sesión de la corrida, con el set sin --extra-round ni --for-session/);
  assert.doesNotMatch(r.stderr, /no se pide para otra sesión/);
  assert.deepEqual(lab.servidas(), [1, 2], 'no sirvió el set');
  assert.equal(vigentes(lab).length, 1, 'el pedido sigue sin gastar');
});

test('VueltaExtra_ForSession_YaAutorizada_LoDice @story-8.271 @ac-5', () => {
  const lab = laboratorio({ fotos: [1, 2], servidas: [1, 2] });
  fs.appendFileSync(path.join(lab.state, 'gates.log'), `${JSON.stringify({ ts: new Date().toISOString(), name: 'extra-round', story: '9.8', iter: 3 })}\n`);
  const r = vueltaParaOtra(lab, 3, ['--extra-round', '--for-session', SID]);
  assert.notEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stderr, /La vuelta extra 3 ya está autorizada/);
  assert.match(r.stderr, /sin --extra-round ni --for-session, sin otra firma/);
  assert.deepEqual(lab.servidas(), [1, 2], 'no sirvió el set');
});

// ── La vuelta extra para otra sesión sale de la corrida de esa sesión (8.272) ────────────────────────────────────────
//
// La coordinadora corre el comando desde su propia carpeta: el repo, la historia y los archivos salen del marcador de la
// sesión destino, no del directorio de trabajo. Sin esa corrida, o sin lo que hace falta de ella, sale 2 sin armar nada.

/** La vuelta `iter` pedida desde `cwd` (la carpeta de la coordinadora), sólo con los argumentos de `extra`. */
function vueltaDesdeOtraCarpeta(lab, cwd, iter, extra, { pedir = true, delegada = false } = {}) {
  const args = [PIPELINE, 'smart-reloop', '--iter', String(iter), ...extra].map((a) => shellPath(a));
  const cmd = `node ${args.join(' ')}`;
  if (pedir) {
    const p = ow.decidir({ evento: { session_id: COORD, tool_use_id: 'toolu_01', hook_event_name: 'PreToolUse', tool_name: 'Bash', permission_mode: 'default', tool_input: { command: cmd }, cwd },
      escapes: [], arbol: arbolDelFreno(), plataforma: 'darwin', pid: 201, casa: lab.home, ahora: AHORA, clasificar: () => null, comprobar: () => null,
      delegacion: () => (delegada ? { ok: true, maquina: 'm-prueba' } : { ok: false, motivo: 'sin delegación en la prueba' }) });
    assert.deepEqual([p.decision, p.via], delegada ? ['allow', 'delegacion'] : ['ask', undefined], p.texto);
  }
  return spawnSync(process.execPath, args, { encoding: 'utf8', cwd,
    env: conVentana({ ...lab.env, CLAUDE_CODE_SESSION_ID: COORD }, delegada ? { delegadaPor: COORD } : guionEnMac(lab, cmd)) });
}
/** El laboratorio al tope, con la nota de la tercera vuelta y lo que tocó la corrida (uno en el repo, uno fuera). */
function alTopeConNota({ marcador = {} } = {}) {
  const lab = laboratorio({ fotos: [1, 2], servidas: [1, 2], findings: [hallazgo('SEC-C1', 'CRITICAL', 'open')] });
  assert.equal(lab.reloop(3).status, 3);
  const nota = lab.cmd(MARKER, ['rethink', '--iter', '3', '--repeated', 'El mismo hallazgo de seguridad en las dos vueltas sobre el mismo archivo',
    '--change', 'Cambia el enfoque: la validación pasa a la entrada del endpoint, antes de tocar la base', '--repo', lab.repo, '--story', lab.story]);
  assert.equal(nota.status, 0, nota.stderr);
  const m = JSON.parse(fs.readFileSync(lab.markerFile, 'utf8'));
  Object.assign(m, { filesTouched: [path.join(lab.repo, 'src', 'a.js'), path.join(os.tmpdir(), 'fuera-del-repo.js')] }, marcador);
  for (const [k, v] of Object.entries(marcador)) if (v === undefined) delete m[k];
  fs.writeFileSync(lab.markerFile, JSON.stringify(m));
  return lab;
}

test('T15 ExtraRound_ForSession_FilesFromTheirMarker @story-8.272 @ac-17', () => {
  // desde la carpeta de la coordinadora, sin --repo, --story ni --files: todo sale de la corrida de la sesión destino
  const lab = alTopeConNota();
  const coord = tmp('rr-coord-');
  const r = vueltaDesdeOtraCarpeta(lab, coord, 3, ['--extra-round', '--for-session', SID]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(JSON.parse(r.stdout).iter, 3);
  assert.ok(gates(lab).some((g) => g.name === 'extra-round' && g.story === '9.8' && g.iter === 3), 'la vuelta extra es de la corrida destino');
  assert.deepEqual(lab.servidas(), [1, 2, 3], 'se sirvió la vuelta en la corrida destino');
  assert.equal(vigentes(lab).length, 0, 'el pedido se gastó');
  // un --repo y unos --files relativos se leen contra el repo de la corrida destino, no contra la carpeta de la coordinadora
  const lab2 = alTopeConNota();
  const r2 = vueltaDesdeOtraCarpeta(lab2, coord, 3, ['--repo', '.', '--files', 'src/a.js', '--extra-round', '--for-session', SID]);
  assert.equal(r2.status, 0, r2.stdout + r2.stderr);
  assert.deepEqual(lab2.servidas(), [1, 2, 3]);
  // la firma por delegación del perfil, desde la carpeta de la coordinadora y sin `cd … &&`
  const lab3 = alTopeConNota();
  const r3 = vueltaDesdeOtraCarpeta(lab3, coord, 3, ['--extra-round', '--for-session', SID], { delegada: true });
  assert.equal(r3.status, 0, r3.stdout + r3.stderr);
  assert.ok(gates(lab3).some((g) => g.name === 'extra-round' && g.iter === 3 && g.via === 'delegacion'), JSON.stringify(gates(lab3).filter((g) => g.name === 'extra-round')));
  assert.deepEqual(lab3.servidas(), [1, 2, 3]);
});

test('T16 ExtraRound_ForSessionWithoutMarker_Exit2 @story-8.272 @ac-17 @ac-18', () => {
  const coord = tmp('rr-coord-');
  const lab = alTopeConNota();
  // sin marcador: «no encontré la corrida» con el motivo, salida 2, sin servir nada
  const sin = vueltaDesdeOtraCarpeta(lab, coord, 3, ['--extra-round', '--for-session', 'ses-z'], { pedir: false });
  assert.equal(sin.status, 2, sin.stdout + sin.stderr);
  assert.match(sin.stderr, /no encontré la corrida de la sesión ses-z/i);
  assert.match(sin.stderr, /no está su marcador/);
  // marcador ilegible: lo mismo, con su motivo
  fs.writeFileSync(path.join(lab.state, 'active', 'ses-rota.json'), '{ no es json');
  const rota = vueltaDesdeOtraCarpeta(lab, coord, 3, ['--extra-round', '--for-session', 'ses-rota'], { pedir: false });
  assert.equal(rota.status, 2, rota.stdout + rota.stderr);
  assert.match(rota.stderr, /no encontré la corrida de la sesión ses-rota/i);
  assert.match(rota.stderr, /no pude leer/);
  // la corrida no dice su repo y no vino --repo: sale 2 diciendo qué falta
  const sinRepo = alTopeConNota({ marcador: { repoPath: undefined } });
  const r3 = vueltaDesdeOtraCarpeta(sinRepo, coord, 3, ['--extra-round', '--for-session', SID], { pedir: false });
  assert.equal(r3.status, 2, r3.stdout + r3.stderr);
  assert.match(r3.stderr, /no dice su repo.*--repo/);
  // la corrida no tocó archivos en ese repo y no vino --files: sale 2 diciendo qué falta
  const sinArchivos = alTopeConNota({ marcador: { filesTouched: [path.join(os.tmpdir(), 'fuera-del-repo.js')] } });
  const r4 = vueltaDesdeOtraCarpeta(sinArchivos, coord, 3, ['--extra-round', '--for-session', SID], { pedir: false });
  assert.equal(r4.status, 2, r4.stdout + r4.stderr);
  assert.match(r4.stderr, /no tocó archivos en .*--files/);
  for (const l of [lab, sinRepo, sinArchivos]) assert.deepEqual(l.servidas(), [1, 2], 'ninguna vuelta armada');
  // un marcador legible sin historia: el texto de hoy, también con salida 2
  fs.writeFileSync(path.join(lab.state, 'active', 'ses-sin.json'), JSON.stringify({ sessionId: 'ses-sin', startedAt: new Date().toISOString() }));
  const sinHistoria = vueltaDesdeOtraCarpeta(lab, coord, 3, ['--extra-round', '--for-session', 'ses-sin'], { pedir: false });
  assert.equal(sinHistoria.status, 2, sinHistoria.stdout + sinHistoria.stderr);
  assert.match(sinHistoria.stderr, /no tiene una ejecución abierta/);
});

// Regresión del pase adversarial de la 8.272 B: el código de la corrida vive en el repo hermano de la historia, una
// --story relativa se lee contra el repo de la corrida, y lo que la corrida tocó y ya no está (un probe del pase, un
// archivo borrado) no tumba la vuelta
test('Regresion_ExtraRound_ForSession_SiblingCodeRelativeStoryGoneFiles @story-8.272 @ac-17', () => {
  const sib = tmp('rr-sib-');
  fs.mkdirSync(path.join(sib, 'src'));
  fs.writeFileSync(path.join(sib, 'src', 'codigo.js'), '// el código de la corrida\n');
  execFileSync('git', ['-C', sib, 'init', '-q']);
  const lab = laboratorio({ fotos: [1, 2], servidas: [1, 2], findings: [hallazgo('SEC-C1', 'CRITICAL', 'open')],
    advisorsYaml: `${TOPE_DOS}evidence:\n  companion_repos:\n    - ${path.basename(sib)}\n` });
  assert.equal(lab.reloop(3).status, 3);
  assert.equal(lab.cmd(MARKER, ['rethink', '--iter', '3', '--repeated', 'El mismo hallazgo de seguridad en las dos vueltas sobre el mismo archivo',
    '--change', 'Cambia el enfoque: la validación pasa a la entrada del endpoint, antes de tocar la base', '--repo', lab.repo, '--story', lab.story]).status, 0);
  const m = JSON.parse(fs.readFileSync(lab.markerFile, 'utf8'));
  m.filesTouched = [lab.story, path.join(sib, 'src', 'codigo.js'), path.join(lab.repo, 'src', '__probe_x.js'), path.join(lab.repo, 'src', 'borrado.js')];
  fs.writeFileSync(lab.markerFile, JSON.stringify(m));
  // la carpeta de la coordinadora tiene su propia story.md: la relativa es la de la corrida
  const coord = tmp('rr-coord-');
  fs.writeFileSync(path.join(coord, 'story.md'), '---\nstory: 7.1\n---\n\n## Acceptance Criteria\n- AC1: OTRA\n');
  const r = vueltaDesdeOtraCarpeta(lab, coord, 3, ['--story', 'story.md', '--extra-round', '--for-session', SID]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const ctx = fs.readFileSync(JSON.parse(r.stdout).context_file, 'utf8');
  assert.match(ctx, /codigo\.js/, 'el código del repo hermano entra a la vuelta');
  assert.match(ctx, /AC1: x/);
  assert.doesNotMatch(ctx, /OTRA/, 'no la historia de la carpeta de la coordinadora');
  assert.deepEqual(lab.servidas(), [1, 2, 3]);
});

// ── La firma de la vuelta extra es de la sesión para la que se pidió (T-1709) ────────────────────────────────────────
//
// Dos tandas de una historia corren a la vez, cada una con su sesión, su copia de trabajo y su marcador, y con el mismo
// número de vuelta. La firma de una no le sirve a la otra, y las dos pueden tener la suya.

const OTRA = 'test-rounds-b';
/** Otra tanda de la misma historia: otra sesión, con su copia del repo y su marcador, en la misma HOME. */
function otraTanda(lab, { sid = OTRA, marcador = {} } = {}) {
  const repo = path.join(tmp('rr-tanda-'), 'repo');
  fs.cpSync(lab.repo, repo, { recursive: true });
  const story = path.join(repo, 'story.md');
  const markerFile = path.join(lab.state, 'active', `${sid}.json`);
  fs.writeFileSync(markerFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(lab.markerFile, 'utf8')), storyPath: story, repoPath: repo, sessionId: sid, ...marcador }));
  const env = { ...lab.env, CLAUDE_CODE_SESSION_ID: sid };
  const b = { ...lab, repo, story, markerFile, env, run: path.join(repo, '.advisors', 'pipeline-runs', RUN) };
  b.reloop = (iter, extra = [], { ventana = false } = {}) => spawnSync(process.execPath,
    [PIPELINE, 'smart-reloop', '--iter', String(iter), '--repo', repo, '--story', story, '--files', 'src/a.js', ...extra],
    { encoding: 'utf8', env: ventana ? conVentana(env) : env });
  b.cmd = (bin, args) => spawnSync(process.execPath, [bin, ...args], { encoding: 'utf8', cwd: repo, env });
  return b;
}
const conNota = (lab) => { const n = lab.cmd(MARKER, ['rethink', '--iter', '3', ...NOTA, '--repo', lab.repo, '--story', lab.story]); assert.equal(n.status, 0, n.stderr); };
const alTope = () => laboratorio({ fotos: [1, 2], servidas: [1, 2], findings: [hallazgo('SEC-C1', 'CRITICAL', 'open')] });
/** Una vuelta 3 ya firmada, escrita en el registro como la deja el guion: sin correr de nuevo toda la firma. */
const yaFirmada = (lab, extra) => fs.appendFileSync(path.join(lab.state, 'gates.log'),
  // stable-data: va después del arranque de la corrida, que se anota con el reloj real
  [{ name: 'extra-round-signed', via: 'delegacion', sesion: COORD, destino: SID }, { name: 'extra-round', via: 'delegacion', por: COORD, ...extra }]
    .map((x) => `${JSON.stringify({ ts: new Date().toISOString(), story: '9.8', iter: 3, status: 'ok', ...x })}\n`).join(''));
const firmadas = (lab) => gates(lab).filter((g) => g.name === 'extra-round').map((g) => [g.iter, g.destino]);

// 🔴 Falla con: la vuelta extra buscada sólo por historia y número. La firma de una sesión sirve el set de la otra.
test('VueltaExtra_LaFirmaDeUnaSesion_NoAutorizaALaOtra @T-1709', () => {
  const a = alTope();
  const b = otraTanda(a);
  assert.equal(a.reloop(3).status, 3, 'el aviso del tope');
  conNota(a);
  assert.equal(a.reloop(3, ['--extra-round'], {}, { ventana: true }).status, 0);
  // la otra tanda pide la misma vuelta: frena al tope, sin servir nada
  conNota(b);
  const sinFirma = b.reloop(3);
  assert.equal(sinFirma.status, 3, sinFirma.stdout + sinFirma.stderr);
  assert.match(sinFirma.stderr, /Llegaste al tope de 2 vueltas/);
  assert.deepEqual(firmadas(a), [[3, SID]]);
  // el conteo de revisores también le dice que está al tope, y no que pida el set
  assert.match(b.cmd(PIPELINE, ['check-count', '--repo', b.repo, '--story', b.story]).stderr, /llegó al tope de 2 vueltas/);
  // y puede tener la suya, del mismo número
  const suya = b.reloop(3, ['--extra-round'], { ventana: true });
  assert.equal(suya.status, 0, suya.stderr);
  assert.deepEqual(firmadas(a), [[3, SID], [3, OTRA]]);
  // la primera repite su pedido sin otra firma, también después de la firma de la otra
  const repetida = a.reloop(3);
  assert.equal(repetida.status, 0, repetida.stderr);
  assert.equal(firmadas(a).length, 2);
});

// 🔴 Falla con: la coordinadora que no puede dejar la firma de la segunda tanda («ya está autorizada», salida 3).
test('VueltaExtra_ForSession_LaCoordinadoraFirmaLaDeCadaTanda @T-1709', () => {
  const a = alTope();
  const b = otraTanda(a);
  yaFirmada(a, { destino: SID });
  assert.equal(b.reloop(3).status, 3, 'el aviso del tope de la segunda tanda');
  conNota(b);
  const rb = vueltaParaOtra(b, 3, ['--extra-round', '--for-session', OTRA]);
  assert.equal(rb.status, 0, rb.stderr);
  assert.deepEqual(firmadas(a), [[3, SID], [3, OTRA]]);
});

// 🔴 Falla con: la firma atada a un solo id. La corrida que la coordinadora relanza con otro id pediría otra firma.
test('VueltaExtra_LaSesionRelanzada_SigueConSuFirma @T-1709', () => {
  const a = alTope();
  conNota(a);
  yaFirmada(a, { destino: SID });
  const r = otraTanda(a, { sid: 'test-rounds-relanzada', marcador: { adoptedFrom: SID } }).reloop(3);
  assert.equal(r.status, 0, r.stderr);
  // las otras formas en que el marcador dice por qué sesiones pasó
  const rr = require(path.join(SCRIPTS, 'lib', 'review-rounds.js'));
  for (const marcador of [{ sesiones: [{ id: SID }] }, { restoredFrom: SID }, { adoptedFrom: 'ses-del-medio', sesionesAnteriores: [SID] }]) {
    assert.equal(rr.extras({ stateDir: a.state, story: '9.8', ...rr.deLaCorrida(marcador, 'ses-nueva') }).length, 1, JSON.stringify(marcador));
  }
});

// 🔴 Falla con: una firma de antes de este cambio (sin `destino`) que deja de valer para la corrida que la pidió, o que
// sigue valiendo para la otra.
test('VueltaExtra_FirmaDeAntes_ValeParaLaSesionQueLaPidio @T-1709', () => {
  const rr = require(path.join(SCRIPTS, 'lib', 'review-rounds.js'));
  const stateDir = tmp('rr-antes-');
  const escribir = (...l) => fs.writeFileSync(path.join(stateDir, 'gates.log'), l.map((x) => `${JSON.stringify({ story: '9.8', status: 'ok', ...x })}\n`).join(''));
  const vale = (iter, sesion, desde = null) => rr.extras({ stateDir, story: '9.8', sesiones: [sesion], desde }).some((e) => e.iter === iter);
  // la sesión sale del renglón de la firma, que se escribe justo antes
  escribir({ ts: '2026-12-19T13:41:14.660Z', iter: 5, name: 'extra-round-signed', via: 'delegacion', sesion: 'coord', destino: 'a' },
    { ts: '2026-12-19T13:41:14.723Z', iter: 5, name: 'extra-round', via: 'delegacion', por: 'coord' });
  assert.deepEqual([vale(5, 'a'), vale(5, 'b'), vale(5, 'coord')], [true, false, false]);
  // la primera vuelta extra, sin firma, no dice de quién es: vale para una corrida que ya estaba abierta
  escribir({ ts: '2026-12-19T10:49:25.185Z', iter: 4, name: 'extra-round', via: 'primera-sin-firma' });
  assert.deepEqual([vale(4, 'a', '2026-12-18T00:00:00.000Z'), vale(4, 'b', '2026-12-19T20:00:00.000Z')], [true, false]);
  // sin la hora de arranque de la corrida no se sabe si es suya: no la autoriza, y la primera vuelta extra ya no es gratis
  assert.equal(rr.extras({ stateDir, story: '9.8', ...rr.deLaCorrida({ storyId: '9.8' }, 'a') }).length, 0);
  assert.equal(rr.primeraExtraDeLaCorrida({ stateDir, story: '9.8', ...rr.deLaCorrida({ storyId: '9.8' }, 'a') }), false);
  // lo anotado sin sesión, en una corrida sin hora de arranque, no es suyo
  escribir({ ts: '2026-12-19T13:41:14.723Z', iter: 5, name: 'extra-round', via: 'terminal', destino: '_nosession' });
  assert.deepEqual(rr.deLaCorrida(null, '_nosession').sesiones, []);
  assert.equal(rr.extras({ stateDir, story: '9.8', ...rr.deLaCorrida(null, '_nosession') }).length, 0);
});

// 🔴 Falla con: lo demás del tope leído por historia. La vuelta de main o el aviso de una tanda contaban para la otra, y
// la primera vuelta extra de una gastaba la de la otra.
test('Tope_LoDeUnaTanda_NoCuentaParaLaOtra @T-1709', () => {
  const rr = require(path.join(SCRIPTS, 'lib', 'review-rounds.js'));
  const stateDir = tmp('rr-tandas-');
  const desde = '2026-12-19T00:00:00.000Z';
  const l = (x) => `${JSON.stringify({ ts: '2026-12-19T10:00:00.000Z', story: '9.8', destino: 'a', ...x })}\n`;
  fs.writeFileSync(path.join(stateDir, 'gates.log'), l({ iter: 4, name: 'extra-round', status: 'ok' }) + l({ iter: 3, name: 'main-merge-round', status: 'ok' })
    + l({ iter: 5, name: 'review-cap-shown', status: 'blocked' }));
  const de = (s) => { const o = { stateDir, story: '9.8', sesiones: [s], desde }; return [rr.primeraExtraDeLaCorrida(o), rr.vueltasDeMain(o), !!rr.avisoDelTope({ ...o, iter: 5 })]; };
  assert.deepEqual(de('a'), [false, [3], true]);
  assert.deepEqual(de('b'), [true, [], false]);
});

// 🔴 Falla con: una corrida que corre sin sesión y no ve lo que anota (todo va como «sin sesión»). Cada vuelta pasado el
// tope salía como la primera, sin firma, y el aviso del tope no se encontraba, así que la vuelta extra no se podía firmar.
// Pasa igual con un marcador que heredó una sesión real (restaurado o adoptado) y un proceso sin sesión.
test('Tope_CorridaSinSesion_LaSegundaVueltaExtraPideFirma @T-1709', () => {
  const rr = require(path.join(SCRIPTS, 'lib', 'review-rounds.js'));
  const stateDir = tmp('rr-sin-sesion-');
  const desde = '2026-12-19T00:00:00.000Z';
  const l = (x) => `${JSON.stringify({ story: '9.8', destino: '_nosession', ...x })}\n`;
  fs.writeFileSync(path.join(stateDir, 'gates.log'), l({ ts: '2026-12-19T10:00:00.000Z', iter: 4, name: 'extra-round', status: 'ok', via: 'primera-sin-firma' })
    + l({ ts: '2026-12-19T10:05:00.000Z', iter: 3, name: 'main-merge-round', status: 'ok' })
    + l({ ts: '2026-12-19T10:10:00.000Z', iter: 5, name: 'review-cap-shown', status: 'blocked' })
    // de una corrida anterior de la misma historia: no cuenta para esta
    + l({ ts: '2026-12-18T10:00:00.000Z', iter: 6, name: 'extra-round', status: 'ok' })
    // firmada para otra tanda, con su sesión: no autoriza a esta
    + l({ ts: '2026-12-19T10:20:00.000Z', iter: 7, name: 'extra-round', status: 'ok', destino: 'otra' }));
  for (const marker of [{ startedAt: desde }, { startedAt: desde, restoredFrom: 'heredada' }]) {
    const o = { stateDir, story: '9.8', ...rr.deLaCorrida(marker, '_nosession') };
    assert.equal(rr.primeraExtraDeLaCorrida(o), false, 'la segunda vuelta extra pide firma');
    assert.deepEqual(rr.vueltasDeMain(o), [3]);
    assert.ok(rr.avisoDelTope({ ...o, iter: 5 }), 'el aviso del tope de esta corrida se encuentra');
    assert.deepEqual(rr.extras(o).map((g) => g.iter), [4], 'ni la de la corrida anterior ni la de otra tanda');
  }
});

// 🔴 Falla con: la misma sesión que rehace la historia hereda lo de su corrida anterior. La vuelta extra autorizada para
// esa sesión en la corrida que se cerró valía para la nueva sin firma, y lo mismo la vuelta de main y el aviso del tope.
test('VueltaExtra_MismaSesionCorridaNueva_NoHeredaLaAnterior @T-1808', () => {
  const rr = require(path.join(SCRIPTS, 'lib', 'review-rounds.js'));
  const stateDir = tmp('rr-heredada-');
  const l = (x) => `${JSON.stringify({ story: '9.8', status: 'ok', destino: 'a', ...x })}\n`;
  // la corrida anterior de la sesión «a»: su vuelta extra firmada, su vuelta de main y su aviso del tope
  fs.writeFileSync(path.join(stateDir, 'gates.log'), l({ ts: '2026-12-18T10:00:00.000Z', iter: 4, name: 'extra-round-signed', via: 'click', sesion: 'a' })
    + l({ ts: '2026-12-18T10:00:01.000Z', iter: 4, name: 'extra-round', via: 'click' })
    + l({ ts: '2026-12-18T10:05:00.000Z', iter: 3, name: 'main-merge-round' })
    + l({ ts: '2026-12-18T10:10:00.000Z', iter: 5, name: 'review-cap-shown', status: 'blocked' }));
  const nueva = { stateDir, story: '9.8', ...rr.deLaCorrida({ storyId: '9.8', startedAt: '2026-12-19T00:00:00.000Z' }, 'a') };
  assert.deepEqual(rr.extras(nueva), [], 'la vuelta extra de la corrida anterior no autoriza a la nueva');
  assert.equal(rr.primeraExtraDeLaCorrida(nueva), true);
  assert.deepEqual(rr.vueltasDeMain(nueva), []);
  assert.equal(rr.avisoDelTope({ ...nueva, iter: 5 }), null);
  // la corrida anterior, con su hora de arranque, sigue viendo lo suyo; y una adoptada (conserva la hora) también
  const vieja = { stateDir, story: '9.8', ...rr.deLaCorrida({ storyId: '9.8', startedAt: '2026-12-18T00:00:00.000Z' }, 'a') };
  assert.deepEqual(rr.extras(vieja).map((g) => g.iter), [4]);
  const adoptada = { stateDir, story: '9.8', ...rr.deLaCorrida({ storyId: '9.8', startedAt: '2026-12-18T00:00:00.000Z', adoptedFrom: 'a' }, 'b') };
  assert.deepEqual(rr.extras(adoptada).map((g) => g.iter), [4]);
  assert.ok(rr.avisoDelTope({ ...adoptada, iter: 5 }));
});

// 🔴 Falla con: una corrida viva, con su firma anotada antes de este cambio, que al instalarse pide otra y queda trabada.
test('VueltaExtra_CorridaVivaConFirmaDeAntes_SigueSinPedirOtra @T-1709', () => {
  const a = alTope();
  conNota(a);
  yaFirmada(a, {});
  const r = a.reloop(3);
  assert.equal(r.status, 0, r.stderr);
});

// 🔴 Falla con: la vuelta extra firmada para una tanda que da por contestada la cuarta vuelta del plan de la otra.
test('CuartaVueltaDelPlan_LaFirmaDeOtraTanda_NoLaContesta @T-1709', () => {
  const PR = require(path.join(SCRIPTS, 'lib', 'plan-review.js'));
  const estado = tmp('rr-plan-');
  const marker = { storyId: '9.8', storyPath: '/r/story-9-8.md', startedAt: '2026-12-19T00:00:00.000Z' };
  const falta = (destino, extra = {}) => PR.cuartaVuelta({ estado, destino, marker: { ...marker, ...extra } }).falta;
  const lanzada = { name: 'plan-review-launch', status: 'ok', story: '9.8', historia: 'story-9-8.md' };
  const escribir = (...l) => fs.writeFileSync(path.join(estado, 'gates.log'), l.map((x) => `${JSON.stringify({ ts: '2026-12-19T10:00:00.000Z', ...x })}\n`).join(''));
  escribir(lanzada, lanzada, lanzada);
  assert.equal(falta('a'), true, 'van tres vueltas: la cuarta la decide una persona');
  escribir(lanzada, lanzada, lanzada, { name: 'extra-round-signed', status: 'ok', story: '9.8', via: 'click', sesion: 'a', destino: 'a' });
  assert.deepEqual([falta('a'), falta('b'), falta('a2', { adoptedFrom: 'a' })], [false, true, false]);
});

// ── La foto de la vuelta que tarda (T-2142) ───────────────────────────────────────────────────────────────────────────
//
// El gancho que anota los lanzamientos toma la foto de la vuelta al lanzar el último revisor. Con repos grandes y la
// máquina cargada tarda más de lo que el gancho espera: la foto tiene que terminar igual, sin pisar lo que la corrida
// anotó mientras tanto, y una vuelta sin foto se dice «no medido», nunca 0. El git de estas pruebas se queda esperando en
// la comprobación de la copia congelada (su único `add -A`) hasta que la prueba lo suelta.

const HOOK = path.join(SCRIPTS, 'on-advisor-run.js');
const { spawn } = require('child_process');
const SIN_SH = { skip: process.platform === 'win32' && 'NO MEDIDO — la foto que termina de fondo no se prueba en Windows: el git de prueba es un guion de sh' };
const { esperarHasta } = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'tests', 'lib', 'time-budget.js'));

/** Una corrida con la vuelta 1 pedida de verdad (sellada, congelada y con su foto al lanzar) y ningún revisor lanzado. */
function vueltaPedida(opts = {}) {
  const lab = laboratorio(opts);
  const codigo = path.join(lab.repo, 'src', 'a.js');
  fs.writeFileSync(codigo, '// cambio\n');
  const pedir = () => { const v = lab.cmd(PIPELINE, ['advisors', '--iter', '1', '--repo', lab.repo, '--story', lab.story, '--files', 'src/a.js']); assert.equal(v.status, 0, v.stderr); return JSON.parse(v.stdout).all; };
  const revisores = pedir();
  assert.ok(revisores.length > 1, 'la vuelta tiene más de un revisor');
  const lanzar = (advisor, envExtra = {}) => spawnSync(process.execPath, [HOOK], { encoding: 'utf8', cwd: lab.repo, env: { ...lab.env, ...envExtra },
    input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Agent', session_id: SID, cwd: lab.repo, tool_input: { subagent_type: advisor, prompt: 'x' } }) });
  const marcador = () => JSON.parse(fs.readFileSync(lab.markerFile, 'utf8'));
  const sellos = () => fs.readFileSync(path.join(lab.state, 'advisor-runs', `${SID}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((d) => d.event === 'auto-snapshot');
  const linea = () => lab.cmd(PIPELINE, ['review-rounds', '--story', lab.story, '--repo', lab.repo]).stdout;
  const json = () => JSON.parse(lab.cmd(PIPELINE, ['review-rounds', '--story', lab.story, '--repo', lab.repo, '--json']).stdout);
  return { lab, codigo, pedir, revisores, lanzar, marcador, sellos, linea, json };
}

/** Un git que en `add -A` avisa que llegó y espera a que la prueba lo suelte (o un minuto, para no quedar colgado). */
function gitQueEspera() {
  const dir = tmp('rr-git-');
  const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  fs.writeFileSync(path.join(dir, 'git'), ['#!/bin/sh', `case " $* " in *" add -A "*) : > "${dir}/llego"; i=0`,
    `  while [ ! -f "${dir}/seguir" ] && [ $i -lt 600 ]; do sleep 0.1; i=$((i+1)); done;; esac`, `exec "${real}" "$@"`, ''].join('\n'), { mode: 0o755 });
  return { env: { PATH: `${dir}${path.delimiter}${process.env.PATH}` }, llego: () => fs.existsSync(path.join(dir, 'llego')), soltar: () => fs.writeFileSync(path.join(dir, 'seguir'), '') };
}

/** La vuelta 1 con todos sus revisores lanzados y su foto tomándose: `enElMedio` corre con la copia a medio comprobar. */
async function fotoConAlgoEnElMedio(enElMedio) {
  const v = vueltaPedida();
  for (const a of v.revisores) v.lanzar(a, { TYCON_AUTO_SNAPSHOT: '0' });
  const g = gitQueEspera();
  const p = spawn(process.execPath, [MARKER, 'snapshot-iter', '1'], { cwd: v.lab.repo, env: { ...v.lab.env, ...g.env }, stdio: 'ignore' });
  const salida = new Promise((r) => { p.on('exit', r); });
  try { await esperarHasta(g.llego, { que: 'la foto llega a comprobar la copia', tope: 60000 }); enElMedio(v); } finally { g.soltar(); }
  return { v, salida: await salida };
}

// 🔴 Falla con: el gancho que corta la foto a los 10 segundos y calla. La vuelta quedaba sin foto y el conteo decía 0.
test('Foto_QueTarda_TerminaDeFondoYMientrasDiceNoMedido @T-2142', SIN_SH, async () => {
  const v = vueltaPedida();
  // el que falta es un revisor de código: los chequeadores de la historia no cuentan para saber si la vuelta se vio entera
  const ultimo = v.revisores.find(require(path.join(SCRIPTS, 'lib', 'round-seen.js')).esRevisor);
  for (const a of v.revisores.filter((x) => x !== ultimo)) assert.equal(v.lanzar(a).status, 0);
  assert.match(v.linea(), /^0 vueltas de revisores/, 'a medio lanzar no es una vuelta sin foto');
  const g = gitQueEspera();
  try {
    const r = v.lanzar(ultimo, g.env);
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stdout + r.stderr, /foto/, 'que siga de fondo no se avisa');
    assert.deepEqual(v.sellos().map((s) => s.foto), ['de-fondo'], 'queda en el registro');
    assert.deepEqual(Object.keys(v.marcador().iterations), []);
    assert.match(v.linea(), /^Vueltas de revisores: no medido, falta la foto de una \(tope 2\); quedó abierto: nada\./);
    // otro lanzamiento mientras tanto no toma otra foto
    v.lanzar('Explore', g.env);
    assert.equal(v.sellos().length, 1);
  } finally { g.soltar(); }
  await esperarHasta(() => v.marcador().iterations['1'], { que: 'la foto termina de fondo', tope: 60000 });
  assert.match(v.linea(), /^1 vuelta de revisores \(tope 2\)/);
});

// 🔴 Falla con: una foto que se da por buena con código editado después del último revisor, mientras se tomaba.
test('Foto_CodigoEditadoMientrasSeToma_SeRechaza @T-2142', SIN_SH, async () => {
  const { v, salida } = await fotoConAlgoEnElMedio(({ codigo }) => fs.writeFileSync(codigo, '// arreglo que nadie revisó\n'));
  assert.equal(salida, 2);
  assert.equal(v.marcador().iterations['1'], undefined);
  assert.ok(gates(v.lab).some((g) => g.name === 'advisors-iter' && g.foto === 'rechazada'), 'el motivo queda en gates.log');
  assert.equal(v.json().vueltas, null, 'rechazada también es una vuelta sin foto: no medido');
});

// 🔴 Falla con: la foto que guarda el marcador que leyó al empezar y borra lo que la corrida anotó en el medio.
test('Foto_NoPisaLoAnotadoMientrasSeToma @T-2142', SIN_SH, async () => {
  const { v, salida } = await fotoConAlgoEnElMedio(({ lab, marcador }) => fs.writeFileSync(lab.markerFile, JSON.stringify({ ...marcador(), checks: { build: 'green' }, filesTouched: [path.join(lab.repo, 'NOTAS.md')] })));
  assert.equal(salida, 0);
  assert.ok(v.marcador().iterations['1'], 'la foto quedó');
  assert.deepEqual(v.marcador().iterations['1'].filesSnapshot.map((f) => path.basename(f)), ['NOTAS.md'], 'la foto lleva lo anotado en el medio');
  assert.deepEqual(v.marcador().checks, { build: 'green' });
});

// 🔴 Falla con: la foto que termina después del cierre y revive el marcador de la corrida cerrada, o se anota en otra.
test('Foto_CorridaCerradaOCambiadaMientrasSeToma_NoEscribe @T-2142', SIN_SH, async () => {
  const cerrada = await fotoConAlgoEnElMedio(({ lab }) => fs.unlinkSync(lab.markerFile));
  assert.equal(cerrada.salida, 1);
  assert.equal(fs.existsSync(cerrada.v.lab.markerFile), false);
  assert.deepEqual(gates(cerrada.v.lab).filter((g) => g.name === 'snapshot-discarded').map((g) => [g.storyId, g.iter]), [['9.8', 1]], 'el descarte queda anotado');
  const otra = await fotoConAlgoEnElMedio(({ lab, marcador }) => fs.writeFileSync(lab.markerFile, JSON.stringify({ ...marcador(), startedAt: new Date().toISOString() })));
  assert.equal(otra.salida, 1);
  assert.deepEqual(otra.v.marcador().iterations, {});
});

// 🔴 Falla con: una vuelta lanzada entera que vuelve a decir 0 porque se pidió otra vez con el código cambiado: los sellos
// nuevos ya no son los de su foto al lanzar.
test('Vueltas_PedidaDeNuevoConCodigoCambiado_SigueNoMedido @T-2142', () => {
  const v = vueltaPedida();
  for (const a of v.revisores) v.lanzar(a, { TYCON_AUTO_SNAPSHOT: '0' });
  assert.equal(v.json().vueltas, null);
  fs.writeFileSync(v.codigo, '// arreglo después de la vuelta\n');
  v.pedir();
  assert.equal(v.json().vueltas, null, 'la vuelta que se lanzó entera no pasa a ser 0');
  // el renglón de otra corrida de la misma historia, de antes de que arrancara ésta, no cuenta
  const m = v.marcador();
  fs.writeFileSync(v.lab.markerFile, JSON.stringify({ ...m, startedAt: new Date(Date.now() + 1000).toISOString() }));
  assert.equal(v.json().vueltas, 0);
});

// 🔴 Falla con: un 0 cuando el gancho no llegó a dejar su renglón, cuando la vuelta no guardó su foto al lanzarla, o cuando
// el registro de lanzamientos no se puede leer.
test('Vueltas_SinUnaDeLasDosSenales_NoDice0 @T-2142', () => {
  const v = vueltaPedida();
  for (const a of v.revisores) v.lanzar(a, { TYCON_AUTO_SNAPSHOT: '0' });
  const registro = path.join(v.lab.state, 'advisor-runs', `${SID}.jsonl`);
  const entero = fs.readFileSync(registro, 'utf8');
  fs.writeFileSync(registro, entero.split('\n').filter((l) => !l.includes('"auto-snapshot"')).join('\n'));
  assert.equal(v.json().vueltas, null, 'sin el renglón del gancho, lo dice el registro de lanzamientos');
  fs.writeFileSync(registro, entero);
  const { fotosAlLanzar, ...sinFotoAlLanzar } = v.marcador();
  assert.ok(fotosAlLanzar['1']);
  fs.writeFileSync(v.lab.markerFile, JSON.stringify(sinFotoAlLanzar));
  assert.equal(v.json().vueltas, null, 'sin la foto al lanzar, lo dice el renglón del gancho');
  // lo que la misma sesión lanzó después del cierre no es de la corrida archivada
  const rr = require(path.join(SCRIPTS, 'lib', 'review-rounds.js'));
  assert.equal(rr.vueltasMedidas(v.marcador(), { stateDir: v.lab.state, hasta: v.marcador().startedAt }), 0);
  fs.unlinkSync(registro);
  fs.mkdirSync(registro);
  assert.equal(v.json().vueltas, null, 'un registro que no se puede leer no es 0');
});

// 🔴 Falla con: un «no medido» que entra en la cuenta del tope como 0. Con el registro de vueltas servidas ilegible, el
// tope se decide con las fotos que hay: tiene que negar lo mismo que antes, y dejar pasar lo mismo.
test('Vueltas_NoMedido_NoCambiaLoQueDecideElTope @T-2142', () => {
  const rr = require(path.join(SCRIPTS, 'lib', 'review-rounds.js'));
  const v = vueltaPedida();
  for (const a of v.revisores) v.lanzar(a, { TYCON_AUTO_SNAPSHOT: '0' });
  assert.equal(v.json().vueltas, null);
  const freno = () => spawnSync(process.execPath, [path.join(SCRIPTS, 'on-advisor-cap.js')], { encoding: 'utf8', cwd: v.lab.repo, env: v.lab.env,
    input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Agent', session_id: SID, cwd: v.lab.repo, tool_input: { subagent_type: v.revisores[0], prompt: 'x' } }) });
  assert.equal(freno().status, 0, 'por debajo del tope, pasa como siempre');
  for (const n of [2, 3]) v.lab.foto(n);
  fs.writeFileSync(path.join(v.lab.run, 'rethink', 'served.json'), '{ roto');
  assert.equal(rr.vueltas(v.marcador()), 2, 'la cuenta que decide sigue siendo la de las fotos');
  const r = freno();
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stdout + r.stderr, /ya hizo 2 vueltas/);
});

// 🔴 Falla con: el renglón del paso o el renglón final que dicen 0 o «null» en vez de no medido.
test('Vueltas_NoMedido_EnLosRenglones @T-2142', () => {
  const RL = require(path.join(SCRIPTS, 'lib', 'run-lines.js'));
  const v = vueltaPedida({ findings: [hallazgo('SEC-C1', 'CRITICAL', 'open')] });
  for (const a of v.revisores) v.lanzar(a, { TYCON_AUTO_SNAPSHOT: '0' });
  // el laboratorio usa los pasos con número, que no tienen renglones: acá van con nombre
  const hechos = ['start', 'validate-story', 'plan', 'approve-plan', 'implement', 'run-tests'];
  const marker = { ...v.marcador(), runDir: v.lab.run, stepScheme: 2, stepsCompleted: hechos, stepsPending: ['reviewers', 'adversarial-pass', 'findings', 'live-check', 'prepare-commit'] };
  const texto = RL.lines({ marker, runDir: v.lab.run, stateDir: v.lab.state }).map((l) => l.text).join('\n');
  assert.match(texto, /vuelta no medida de 2: SEC-C1/);
  assert.match(RL.final({ dump: { marker }, runDir: v.lab.run, stateDir: v.lab.state }), /vueltas no medidas/);
  // con la corrida ya cerrada el registro de la vuelta no está: no se sabe si se lanzó entera, y no se dice 0
  assert.match(RL.final({ dump: { marker }, runDir: v.lab.run, stateDir: tmp('rr-vacio-') }), /vueltas no medidas/);
  // lo que la sesión lanzó después del cierre no le quita la cuenta a la corrida archivada
  const archivada = { marker: { ...marker, fotosAlLanzar: {} }, archivedAt: marker.startedAt };
  assert.match(RL.final({ dump: archivada, runDir: v.lab.run, stateDir: v.lab.state }), /, 0 vueltas/);
});
