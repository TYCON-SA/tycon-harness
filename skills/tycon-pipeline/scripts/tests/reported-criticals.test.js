'use strict';
/**
 * reported-criticals.test.js — los críticos que reporta un revisor los anota el arnés, y el agente no los borra ni los
 * rebaja al escribir los hallazgos.
 *
 * El caso: `findings.json` lo arma el agente con `pipeline.js write-findings` desde un JSON que escribe él. Podía omitir un
 * crítico, bajarle la severidad, cambiarle la regla o marcarlo «arreglado» sin que nada lo comprobara. Ahora el arnés anota
 * lo que reportó cada revisor apenas termina (en Codex, `reviewers-run`; en Claude Code, el gancho del fin del subagente),
 * en una zona del estado que el agente no escribe, y cruza findings.json contra eso: por regla y cantidad, sin archivo.
 *
 * Todo corre los comandos de verdad contra una HOME y un repo de juguete. 0 deps (node:test).
 *
 * stable-data: el registro y el marcador se fechan con el reloj real; las pruebas comparan órdenes (antes, después), nunca
 * una fecha fija.
 *
 * 🔴 Mutaciones que los ponen en rojo: anotar los avisos o perder la huella o la cuenta (T1, T2), no frenar un crítico que
 * falta, rebajado o anotado menos veces de las reportadas (T3), aceptar «arreglado» sin otra vuelta, de más, o con la
 * exención por delegación, o un «refutado» sin constancia (T4), tomar «sin reporte» o un veredicto propio como legible
 * (T5, T6), leer el archivo de la corrida en lugar del registro (T7), interpretar la prosa (T8), dejar tocar el registro
 * (T9), frenar una corrida de antes del registro (T10), un revisor del núcleo que no pide el renglón de veredicto (T11).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const MARKER = path.join(SCRIPTS, 'marker.js');
const PIPELINE = path.join(SCRIPTS, 'pipeline.js');
const HOOK = path.join(SCRIPTS, 'on-advisor-done.js');
const BASH_GATE = path.join(SCRIPTS, 'on-bash-write-gate.js');
const cw = require(path.join(SCRIPTS, 'lib', 'critical-waivers.js'));
const { stateDir: stateDirOf } = require(path.join(SCRIPTS, 'lib', 'state-dir.js'));
const LIB_DE_PRUEBAS = path.join(SCRIPTS, '..', '..', '..', 'scripts', 'tests', 'lib');
const { fakeTool } = require(path.join(LIB_DE_PRUEBAS, 'fake-tool.js'));
// la ruta de Windows dentro del comando va con `/`, como la escribe un agente: bash se come cada `\` sin comillas
const { sh } = require(path.join(LIB_DE_PRUEBAS, 'shell-path.js'));
// el módulo de la historia: si no está, cada prueba falla con su nombre (no el archivo entero)
const rcPath = path.join(SCRIPTS, 'lib', 'reported-criticals.js');
const rcLib = () => require(rcPath);

const SID = 's-rc';
const SEC = 'tycon-plugin-security-basics';
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const GIT_ENV = { ...process.env, GIT_AUTHOR_DATE: '2026-10-19T12:00:00Z', GIT_COMMITTER_DATE: '2026-10-19T12:00:00Z' };
const jsonl = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
// stable-data: fechas en orden, a partir de ahora (el marcador arranca con el reloj real)
const at = (seg) => new Date(Date.now() + seg * 1000).toISOString();
// el registro de una sesión, donde lo deja el módulo (`<estado>/reported-criticals/<sesión>.jsonl`)
const registryOf = (state) => path.join(state, 'reported-criticals', `${SID}.jsonl`);

/** Un repo con una story, una HOME propia y un marcador en «Hallazgos». */
function lab({ advisors = [SEC] } = {}) {
  const base = tmp('rc-');
  const repo = path.join(base, 'repo');
  const home = path.join(base, 'home');
  fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });
  fs.mkdirSync(home);
  const git = (...a) => execFileSync('git', ['-C', repo, '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...a], { stdio: 'ignore', env: GIT_ENV });
  git('init', '-q'); git('config', 'user.email', 'noreply@example.com'); git('config', 'user.name', 'lab');
  const story = path.join(repo, 'specs', 'story-9.92-juguete.md');
  fs.writeFileSync(story, ['---', 'story: "9.92"', 'title: "juguete"', 'status: in-progress', 'files_to_modify:', '  - a.js', '---', '', '# Story 9.92', ''].join('\n'));
  fs.writeFileSync(path.join(repo, 'a.js'), 'module.exports = 1;\n');
  git('add', '.'); git('commit', '-qm', 'base');
  const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: SID, TYCON_LANE_LLM: '0', TYCON_PROFILE: '0', TYCON_PACKS_DEFAULT: 'none', TYCON_AUTO_SNAPSHOT: '0' };
  delete env.TYCON_HOME; delete env.CODEX_SESSION_ID; delete env.CLAUDE_CONFIG_DIR;
  const state = stateDirOf(home);
  fs.mkdirSync(path.join(state, 'active'), { recursive: true });
  fs.mkdirSync(path.join(state, 'advisor-runs'), { recursive: true });
  const marker = {
    storyId: '9.92', storyPath: story, repoPath: repo, sessionId: SID, stepScheme: 2, startedAt: at(-600),
    stepsCompleted: ['start', 'validate-story', 'plan', 'approve-plan', 'implement', 'run-tests', 'reviewers', 'adversarial-pass'],
    stepsPending: ['findings', 'live-check', 'prepare-commit'], filesTouched: ['a.js'], fileEvents: [],
  };
  const markerPath = path.join(state, 'active', `${SID}.json`);
  fs.writeFileSync(markerPath, JSON.stringify(marker, null, 2));
  const runDir = require(PIPELINE).resolveRunDir(repo, '9.92', true, story);
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(state, 'advisor-runs', `${SID}.jsonl`), `${JSON.stringify({ ts: at(-500), event: 'step5-start', expected: advisors, iter: 1 })}\n`);
  const run = path.basename(runDir);
  const registro = registryOf(state);
  const anotar = (l) => { fs.mkdirSync(path.dirname(registro), { recursive: true }); fs.appendFileSync(registro, `${JSON.stringify({ story: '9.92', run, ...l })}\n`); };
  const writeFindings = (lista) => {
    const f = path.join(base, `findings-${Math.random()}.json`);
    fs.writeFileSync(f, JSON.stringify(lista));
    return spawnSync(process.execPath, [PIPELINE, 'write-findings', '--story', story, '--repo', repo, '--findings', f], { cwd: repo, encoding: 'utf8', env });
  };
  // findings.json escrito a mano, como lo podía dejar el agente: el cierre lo vuelve a mirar
  const closeFindings = (lista) => {
    fs.writeFileSync(path.join(runDir, 'findings.json'), JSON.stringify(lista));
    return spawnSync(process.execPath, [MARKER, 'complete-step', 'findings'], { cwd: repo, encoding: 'utf8', env });
  };
  const setMarker = (extra) => fs.writeFileSync(markerPath, JSON.stringify({ ...JSON.parse(fs.readFileSync(markerPath, 'utf8')), ...extra }, null, 2));
  return { base, repo, home, story, env, state, runDir, run, registro, anotar, writeFindings, closeFindings, setMarker };
}

const LANZADO = (ts, iter = 1, advisor = SEC) => ({ ts, kind: 'launched', advisor, iter, launcher: 'claude' });
const REPORTE = (ts, criticals, { iter = 1, advisor = SEC, readable = true, reason } = {}) => ({ ts, kind: 'report', advisor, iter, source: 'subagent-stop', readable, ...(reason ? { reason } : {}), hash: 'h', agent_id: `ag-${advisor}-${iter}`, criticals });
const CRIT = { rule_id: 'SEC-C1', severity: 'CRITICAL', advisor: 'orquestador', file: 'a.js', disposition: 'open', reason: 'pendiente' };
const out = (r) => `${r.stdout || ''}${r.stderr || ''}`;

/** Una constancia de `waive-critical` con su renglón en el registro del arnés, como la deja el comando. */
function eximir(l, { rule, file, tipo, delegacion }) {
  const linea = tipo === 'manual'
    ? { ts: at(0), rule_id: rule, file, reason: 'prueba', tipo, quien: 'Dev de Prueba', via: 'click en el cuadro' }
    // como la deja la coordinadora por delegación (owner-window.js, quienFirmo): válida en todo lo demás
    : { ts: at(0), rule_id: rule, file, reason: 'prueba', tipo, quien: 'coordinadora (sesión s-coord)', delegacion, via: 'delegada · coordinadora' };
  assert.equal(cw.constanciaInvalida(linea), null, 'la constancia de la prueba no es válida: la prueba no mide lo que dice');
  fs.appendFileSync(path.join(l.runDir, cw.FILE), `${JSON.stringify(linea)}\n`);
  fs.appendFileSync(path.join(l.state, 'gates.log'), `${JSON.stringify({ name: 'critical-waiver', status: 'ok', rule, file, ts: linea.ts, story: '9.92', huella: cw.huella(linea) })}\n`);
}

// ── T1 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
const FAKE_CODEX = `#!/usr/bin/env node
const fs = require('fs');
const argv = process.argv.slice(2);
const out = argv[argv.indexOf('-o') + 1];
fs.writeFileSync(out, process.env.FAKE_REPORT);
`;

test('Findings_CriticoReportado_Registrado_Codex — reviewers-run anota los críticos del reporte al cerrar el proceso @story-8.83 @ac-1', () => {
  const rc = rcLib();
  const l = lab();
  const bin = tmp('rc-bin-');
  fakeTool(bin, 'codex', FAKE_CODEX);
  const codexHome = path.join(l.home, '.codex');
  fs.mkdirSync(codexHome, { recursive: true });
  fs.writeFileSync(path.join(codexHome, `${SEC}.config.toml`), 'model = "x"\n');
  const env = { ...l.env, CODEX_HOME: codexHome, CODEX_SESSION_ID: SID, PATH: `${bin}${path.delimiter}${process.env.PATH}`,
    FAKE_REPORT: '## hallazgos\n- [SEC-C1] a.js:3 un secreto\n- [SEC-C1] b.js:9 otro\n- [VAL-W2] formato\nVeredicto: hallazgos (SEC-C1, SEC-C1, VAL-W2) · bloquea: sí\n' };
  delete env.CLAUDE_CODE_SESSION_ID;
  const r = spawnSync(process.execPath, [PIPELINE, 'reviewers-run', '--repo', l.repo, '--story', l.story], { cwd: l.repo, env, encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 0, out(r));
  const lineas = jsonl(l.registro);
  assert.ok(lineas.some((x) => x.kind === 'launched' && x.advisor === SEC && x.iter === 1), 'sin el lanzamiento anotado');
  const rep = lineas.find((x) => x.kind === 'report' && x.advisor === SEC);
  assert.ok(rep, 'sin el reporte anotado');
  assert.equal(rep.readable, true);
  assert.equal(rep.iter, 1);
  assert.equal(rep.hash, rc.hashOf(env.FAKE_REPORT));
  assert.deepEqual(rep.criticals, [{ rule: 'SEC-C1', count: 2 }]);
});

// ── T2 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('Findings_CriticoReportado_Registrado_Claude — el gancho del fin del subagente anota los críticos de las palabras del revisor @story-8.83 @ac-1', () => {
  const l = lab();
  l.anotar(LANZADO(at(-100)));
  const subagents = path.join(l.home, 'transcripts', 'subagents');
  fs.mkdirSync(subagents, { recursive: true });
  const transcript = path.join(subagents, 'agent-x.jsonl');
  const del = (role, text) => `${JSON.stringify({ type: role, message: { role, content: [{ type: 'text', text }] } })}\n`;
  // el pedido del orquestador nombra otra regla: no es palabra del revisor
  const texto = '- Encontré un secreto en el código; bloquea.\nVeredicto: hallazgos (SEC-C1, VAL-W2) · bloquea: sí';
  fs.writeFileSync(transcript, del('user', 'Revisá; ojo con [PIPE-C9].') + del('assistant', texto));
  const hook = (ev) => spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'SubagentStop', session_id: SID, agent_id: 'ag-1', agent_transcript_path: transcript, ...ev }), env: l.env, encoding: 'utf8' });
  // un agente que no salió en la vuelta no se anota
  assert.equal(hook({ agent_type: 'Explore', agent_id: 'ag-0' }).status, 0);
  const r = hook({ agent_type: SEC, last_assistant_message: texto });
  assert.equal(r.status, 0, out(r));
  let reps = jsonl(l.registro).filter((x) => x.kind === 'report');
  assert.equal(reps.length, 1, 'anotó de más o de menos');
  assert.equal(reps[0].advisor, SEC);
  assert.equal(reps[0].iter, 1);
  assert.equal(reps[0].readable, true);
  assert.deepEqual(reps[0].criticals, [{ rule: 'SEC-C1', count: 1 }]);
  assert.match(reps[0].hash, /^[0-9a-f]{64}$/);
  // le piden el detalle con un mensaje y contesta en la misma transcripción: se suma en la misma vuelta
  fs.appendFileSync(transcript, del('user', 'pasame el detalle') + del('assistant', '- [SEC-C1] a.js:3 el secreto\n- [SEC-C2] b.js otro'));
  assert.equal(hook({ agent_type: SEC }).status, 0);
  reps = jsonl(l.registro).filter((x) => x.kind === 'report');
  assert.equal(reps.length, 2, 'la segunda respuesta no se sumó');
  assert.equal(reps[1].iter, 1, 'la segunda respuesta no quedó en su vuelta');
  assert.ok(reps[1].criticals.some((c) => c.rule === 'SEC-C2'), JSON.stringify(reps[1].criticals));
  // sin el renglón de veredicto no se lee
  const l2 = lab();
  l2.anotar(LANZADO(at(-100)));
  const t2 = path.join(subagents, 'agent-y.jsonl');
  fs.writeFileSync(t2, del('assistant', '- Todo bien, tengo el detalle, pedímelo'));
  spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'SubagentStop', session_id: SID, agent_id: 'ag-2', agent_type: SEC, agent_transcript_path: t2 }), env: l2.env, encoding: 'utf8' });
  const rep2 = jsonl(l2.registro).find((x) => x.kind === 'report');
  assert.ok(rep2, 'no anotó el reporte ilegible');
  assert.equal(rep2.readable, false);
  assert.match(rep2.reason, /Veredicto/);
});

// ── T3 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('Findings_OmitidoORebajado_Frena — sin el crítico, rebajado, con otra regla o menos veces de las reportadas: frenan los dos @story-8.83 @ac-2', () => {
  const casos = [
    { nombre: 'sin SEC-C1', lista: [] },
    { nombre: 'como aviso', lista: [{ ...CRIT, severity: 'WARNING' }, CRIT] },
    { nombre: 'otra regla', lista: [{ ...CRIT, rule_id: 'SEC-C9' }, { ...CRIT, rule_id: 'SEC-C9' }] },
    { nombre: 'uno de dos', lista: [CRIT] },
  ];
  for (const c of casos) {
    const l = lab();
    l.anotar(LANZADO(at(-100)));
    l.anotar(REPORTE(at(-90), [{ rule: 'SEC-C1', count: 2 }]));
    const w = l.writeFindings(c.lista);
    assert.notEqual(w.status, 0, `${c.nombre}: write-findings escribió igual`);
    assert.match(out(w), /SEC-C1/, c.nombre);
    assert.match(out(w), new RegExp(`${SEC}, vuelta 1`), `${c.nombre}: no dice revisor y vuelta`);
    assert.ok(!fs.existsSync(path.join(l.runDir, 'findings.json')), `${c.nombre}: escribió findings.json`);
    const k = l.closeFindings(c.lista);
    assert.notEqual(k.status, 0, `${c.nombre}: el cierre de Hallazgos pasó`);
    assert.match(out(k), /SEC-C1/, c.nombre);
  }
  // con los dos SEC-C1, en archivos cualquiera, pasa: el archivo no se compara
  const l = lab();
  l.anotar(LANZADO(at(-100)));
  l.anotar(REPORTE(at(-90), [{ rule: 'SEC-C1', count: 2 }]));
  const ok = l.writeFindings([{ ...CRIT, file: 'x.js' }, { ...CRIT, file: 'y/z.ts' }]);
  assert.equal(ok.status, 0, out(ok));
});

// ── T4 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('Findings_ArregladoSinComprobar_Frena — «arreglado» vale con otra vuelta del revisor o el dueño; no con la prueba sola, el pase ni la delegación @story-8.83 @ac-3', () => {
  const FIXED = [{ ...CRIT, disposition: 'fixed', reason: 'arreglado' }];
  const base = () => {
    const l = lab();
    l.anotar(LANZADO(at(-300)));
    l.anotar(REPORTE(at(-290), [{ rule: 'SEC-C1', count: 1 }]));
    return l;
  };
  // sin otra vuelta
  let l = base();
  let r = l.closeFindings(FIXED);
  assert.notEqual(r.status, 0, 'pasó sin nada que lo compruebe');
  assert.match(out(r), /arreglado/);
  // 🔴 (2.5 del reporte de fricción) dice dónde cuenta la comprobación: una vuelta pedida, no un mensaje al mismo agente
  assert.match(out(r), /pipeline\.js smart-reloop/);
  assert.match(out(r), /un mensaje de seguimiento al mismo revisor no la da/);
  // con una prueba nueva sola: el agente la escribe, no cuenta
  l = base();
  fs.writeFileSync(path.join(l.repo, 'a.test.js'), 'require("node:test")("SEC-C1", () => {});\n');
  assert.notEqual(l.closeFindings(FIXED).status, 0, 'pasó con la prueba sola');
  // con la exención de la coordinadora por delegación
  l = base();
  eximir(l, { rule: 'SEC-C1', file: 'a.js', tipo: 'automatica', delegacion: 'Dev de Prueba' });
  assert.notEqual(l.closeFindings(FIXED).status, 0, 'pasó con la exención por delegación');
  // la vuelta 2 del mismo revisor ya no lo trae
  l = base();
  l.anotar(LANZADO(at(-200), 2));
  l.anotar(REPORTE(at(-190), [], { iter: 2 }));
  r = l.closeFindings(FIXED);
  assert.equal(r.status, 0, out(r));
  // una vuelta 2 ilegible no prueba nada
  l = base();
  l.anotar(LANZADO(at(-200), 2));
  l.anotar(REPORTE(at(-190), [], { iter: 2, readable: false, reason: 'el reporte vino vacío' }));
  assert.match(out(l.closeFindings(FIXED)), /arreglado/, 'una vuelta ilegible lo dio por arreglado');
  // el pase adversarial no prueba «arreglado»: sus hallazgos no traen la regla
  l = base();
  const res = path.join(l.runDir, 'step-05b-adversarial.json');
  fs.writeFileSync(res, JSON.stringify({ confirmed: [] }));
  l.setMarker({ adversarial: { runId: 'r1', launchedAt: at(-250) }, adversarialPasses: [{ ts: at(-100), tipo: '5b', confirmados: 0, veredicto: 'listo', resultado: res }] });
  assert.notEqual(l.closeFindings(FIXED).status, 0, 'pasó con el pase');
  // con la exención del dueño
  l = base();
  eximir(l, { rule: 'SEC-C1', file: 'a.js', tipo: 'manual' });
  r = l.closeFindings(FIXED);
  assert.equal(r.status, 0, out(r));
  // reportado dos veces y la vuelta 2 trae uno: vale uno «arreglado», no los dos
  const dos = () => {
    const x = lab();
    x.anotar(LANZADO(at(-300)));
    x.anotar(REPORTE(at(-290), [{ rule: 'SEC-C1', count: 2 }]));
    x.anotar(LANZADO(at(-200), 2));
    x.anotar(REPORTE(at(-190), [{ rule: 'SEC-C1', count: 1 }], { iter: 2 }));
    return x;
  };
  r = dos().closeFindings([{ ...CRIT, disposition: 'fixed', reason: 'x' }, CRIT]);
  assert.equal(r.status, 0, out(r));
  assert.notEqual(dos().closeFindings([{ ...CRIT, disposition: 'fixed', reason: 'x' }, { ...CRIT, disposition: 'fixed', reason: 'x' }]).status, 0, 'dio por arreglados los dos');
  // un «refutado» escrito a mano, sin la constancia del verificador
  l = base();
  r = l.closeFindings([{ ...CRIT, disposition: 'refuted', reason: 'es falso' }]);
  assert.notEqual(r.status, 0, 'pasó un refutado sin constancia');
  assert.match(out(r), /refutad|refuted/);
});

// ── T5 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('Findings_SinReportes_NoEsNada — sin registro del revisor, reporte vacío o sin «Veredicto:»: lo dice y no cierra @story-8.83 @ac-4', () => {
  const rc = rcLib();
  const A = 'tycon-silent-failure-hunter';
  const B = 'tycon-spec-first-checker';
  const l = lab({ advisors: [SEC, A, B] });
  l.anotar(LANZADO(at(-100), 1, SEC));
  l.anotar(LANZADO(at(-100), 1, A));
  l.anotar(LANZADO(at(-100), 1, B));
  l.anotar(REPORTE(at(-90), [], { advisor: A, readable: false, reason: 'el reporte vino vacío' }));
  l.anotar(REPORTE(at(-90), [], { advisor: B, readable: false, reason: 'el reporte no trae el renglón «Veredicto:»' }));
  const r = l.closeFindings([]);
  assert.notEqual(r.status, 0);
  for (const a of [SEC, A, B]) assert.match(out(r), new RegExp(`no pude leer lo que reportó ${a}`), a);
  const w = l.writeFindings([]);
  assert.notEqual(w.status, 0);
  // con la exención SIN-REPORTE, ése deja de frenar
  eximir(l, { rule: rc.NO_REPORT_RULE, file: SEC, tipo: 'manual' });
  const r2 = l.closeFindings([]);
  assert.doesNotMatch(out(r2), new RegExp(`no pude leer lo que reportó ${SEC}`));
  assert.match(out(r2), new RegExp(`no pude leer lo que reportó ${A}`));
  // un veredicto propio de un revisor no es el renglón que se lee
  assert.match(rc.unreadableReason('**Status**: 0 CRITICAL · **Veredicto**: GREEN'), /Veredicto/);
  assert.match(rc.unreadableReason('## Veredicto\nTodo bien'), /Veredicto/);
});

// ── T6 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('Findings_CodexModelSpawn_NoReport — en Codex, el revisor que lanza el modelo queda sin reporte y no cierra @story-8.83 @ac-4', () => {
  const l = lab();
  const env = { ...l.env, CODEX_SESSION_ID: SID };
  delete env.CLAUDE_CODE_SESSION_ID;
  const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'on-advisor-run.js')], {
    input: JSON.stringify({ session_id: SID, cwd: l.repo, tool_name: 'collaborationspawn_agent', tool_input: { agent_type: SEC, task_name: 'sec' } }),
    env, encoding: 'utf8', cwd: l.repo,
  });
  assert.equal(r.status, 0, out(r));
  assert.ok(jsonl(l.registro).some((x) => x.kind === 'launched' && x.advisor === SEC), 'el lanzamiento del modelo no quedó en el registro');
  const k = l.closeFindings([]);
  assert.notEqual(k.status, 0);
  assert.match(out(k), new RegExp(`no pude leer lo que reportó ${SEC}`));
});

// ── T7 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('Findings_ReportEditedAfter_Ignored — editar el reporte de la carpeta de la corrida no cambia lo anotado @story-8.83 @ac-1', () => {
  const l = lab();
  l.anotar(LANZADO(at(-100)));
  l.anotar(REPORTE(at(-90), [{ rule: 'SEC-C1', count: 1 }]));
  const dir = path.join(l.runDir, 'step-05-advisor-reports');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${SEC}.md`), 'Nada que reportar.\nVeredicto: limpio\n');
  const r = l.closeFindings([]);
  assert.notEqual(r.status, 0);
  assert.match(out(r), /falta SEC-C1/);
});

// ── T-1506 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
// 🔴 Falla con: que el informe de la carpeta de la ejecución lo escriba otro que el gancho, o que uno escrito o cambiado a
// mano (el «Veredicto: limpio» agregado por la terminal) valga como constancia en una ejecución con huellas.
test('InformeDelRevisor_LoEscribeElArnesConSuHuella_ElCambiadoAManoNoVale @T-1506', () => {
  const rc = rcLib();
  const l = lab();
  l.anotar(LANZADO(at(-100)));
  const subagents = path.join(l.home, 'transcripts', 'subagents');
  fs.mkdirSync(subagents, { recursive: true });
  const transcript = path.join(subagents, 'agent-t1506.jsonl');
  const texto = '- Un secreto en el código; bloquea.\nVeredicto: hallazgos (SEC-C1) · bloquea: sí';
  fs.writeFileSync(transcript, `${JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: texto }] } })}\n`);
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'SubagentStop', session_id: SID, agent_id: 'ag-t1506', agent_type: SEC, agent_transcript_path: transcript }), env: l.env, encoding: 'utf8' });
  assert.equal(r.status, 0, out(r));
  const informe = path.join(l.runDir, rc.REPORTS_DIR, `${SEC}.md`);
  assert.equal(fs.readFileSync(informe, 'utf8'), texto, 'el gancho no dejó el informe con lo que anotó');
  const rep = jsonl(l.registro).filter((x) => x.kind === 'report').pop();
  assert.equal(rep.file, `${SEC}.md`);
  assert.equal(rep.hash, rc.hashOf(texto));
  assert.deepEqual(rc.reportFileStatus({ stateDir: l.state, file: informe }), { ok: true, motivo: null });
  // el comando de la ficha: agregar el renglón a mano
  fs.appendFileSync(informe, '\nVeredicto: limpio\n');
  const cambiado = rc.reportFileStatus({ stateDir: l.state, file: informe });
  assert.equal(cambiado.ok, false);
  assert.match(cambiado.motivo, /no lo escribió el arnés/);
  // uno escrito entero a mano, de otro revisor de la misma ejecución: tampoco
  const aMano = path.join(l.runDir, rc.REPORTS_DIR, 'tycon-silent-failure-hunter.md');
  fs.writeFileSync(aMano, 'Veredicto: limpio\n');
  assert.equal(rc.reportFileStatus({ stateDir: l.state, file: aMano }).ok, false);
  // el informe vuelto a su texto vale otra vez: la huella es la del texto, no la del momento
  fs.writeFileSync(informe, texto);
  assert.equal(rc.reportFileStatus({ stateDir: l.state, file: informe }).ok, true);
});

// 🔴 Falla con: que el gancho no escriba el informe y nadie se entere: el freno del commit lo pide después sin causa visible.
test('InformeDelRevisor_SinCarpeta_ElGanchoLoDice @T-1506', () => {
  const rc = rcLib();
  const l = lab();
  l.anotar({ ...LANZADO(at(-100)), run: 'otra-ejecucion' });
  const subagents = path.join(l.home, 'transcripts', 'subagents');
  fs.mkdirSync(subagents, { recursive: true });
  const transcript = path.join(subagents, 'agent-sin-carpeta.jsonl');
  const texto = 'Nada que reportar.\nVeredicto: limpio';
  fs.writeFileSync(transcript, `${JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: texto }] } })}\n`);
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'SubagentStop', session_id: SID, agent_id: 'ag-sc', agent_type: SEC, agent_transcript_path: transcript }), env: l.env, encoding: 'utf8' });
  assert.equal(r.status, 0, out(r));
  const aviso = JSON.parse(r.stdout || '{}').systemMessage || '';
  assert.match(aviso, new RegExp(`el informe de ${SEC} no quedó en la carpeta de la ejecución: el revisor salió para la ejecución otra-ejecucion`));
  assert.match(aviso, /escribirlo a mano no vale/);
  assert.ok(!fs.existsSync(path.join(l.runDir, rc.REPORTS_DIR, `${SEC}.md`)), 'escribió el informe en la carpeta de otra ejecución');
  const rep = jsonl(l.registro).filter((x) => x.kind === 'report').pop();
  assert.equal(rep.readable, true, 'lo que reportó tiene que quedar anotado igual');
  assert.equal(rep.file, null);
  // y ese renglón hace a la ejecución «de ahora»: un informe escrito a mano en la otra carpeta no vale como «de antes»
  const otra = path.join(path.dirname(l.runDir), 'otra-ejecucion');
  fs.mkdirSync(path.join(otra, rc.REPORTS_DIR), { recursive: true });
  fs.writeFileSync(path.join(otra, rc.REPORTS_DIR, `${SEC}.md`), texto);
  assert.match(rc.reportFileStatus({ stateDir: l.state, file: path.join(otra, rc.REPORTS_DIR, `${SEC}.md`) }).motivo, /no lo escribió el arnés/);
});

// 🔴 Falla con: trabar las ejecuciones que arrancaron antes de que el arnés escribiera el informe, o tomar un registro
// ilegible por una ejecución «de antes».
test('InformeDelRevisor_EjecucionDeAntes_ComoAntes_RegistroIlegible_NoVale @T-1506', () => {
  const rc = rcLib();
  const l = lab();
  l.anotar(LANZADO(at(-100)));
  l.anotar(REPORTE(at(-90), []));
  const informe = path.join(l.runDir, rc.REPORTS_DIR, `${SEC}.md`);
  fs.mkdirSync(path.dirname(informe), { recursive: true });
  fs.writeFileSync(informe, 'lo que dejó el orquestador\nVeredicto: limpio\n');
  assert.deepEqual(rc.reportFileStatus({ stateDir: l.state, file: informe }), { ok: true, motivo: null, deAntes: true });
  fs.writeFileSync(informe, '');
  assert.deepEqual(rc.reportFileStatus({ stateDir: l.state, file: informe }), { ok: false, motivo: 'está vacío' }, 'un informe vacío de antes valía');
  assert.equal(rc.reportFileStatus({ stateDir: l.state, file: path.join(l.runDir, rc.REPORTS_DIR, 'no.md') }).motivo, 'no está');
  // sin ningún reporte de la ejecución en el registro no se sabe si es de antes: un informe ahí no vale
  const otra = path.join(path.dirname(l.runDir), 'otra-ejecucion');
  fs.mkdirSync(path.join(otra, rc.REPORTS_DIR), { recursive: true });
  fs.writeFileSync(path.join(otra, rc.REPORTS_DIR, `${SEC}.md`), 'Veredicto: limpio\n');
  assert.match(rc.reportFileStatus({ stateDir: l.state, file: path.join(otra, rc.REPORTS_DIR, `${SEC}.md`) }).motivo, /ningún reporte de esta ejecución/);
  // un renglón roto en el registro: tampoco se lee como «de antes»
  fs.appendFileSync(l.registro, '{roto\n');
  fs.writeFileSync(informe, 'x\nVeredicto: limpio\n');
  assert.match(rc.reportFileStatus({ stateDir: l.state, file: informe }).motivo, /ilegible/);
  // la carpeta del registro sin leer: no es «de antes»
  const roto = { porArchivo: new Map(), conArchivo: true, error: 'EACCES' };
  fs.writeFileSync(informe, 'x\nVeredicto: limpio\n');
  const st = rc.reportFileStatus({ stateDir: l.state, file: informe, prints: roto });
  assert.equal(st.ok, false);
  assert.match(st.motivo, /no pude leer el registro/);
});

// ── T-1591: los caminos de error del gancho del fin del revisor ─────────────────────────────────────────────────────
/** Termina un revisor lanzado: su transcripción con `texto` y el gancho del fin, como lo llama Claude Code. */
function terminarRevisor(l, agentId, texto) {
  const subagents = path.join(l.home, 'transcripts', 'subagents');
  fs.mkdirSync(subagents, { recursive: true });
  const transcript = path.join(subagents, `agent-${agentId}.jsonl`);
  fs.writeFileSync(transcript, `${JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: texto }] } })}\n`);
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'SubagentStop', session_id: SID, agent_id: agentId, agent_type: SEC, agent_transcript_path: transcript }), env: l.env, encoding: 'utf8' });
  assert.equal(r.status, 0, out(r));
  return { r, aviso: JSON.parse(r.stdout || '{}').systemMessage || '', rep: jsonl(l.registro).filter((x) => x.kind === 'report').pop() };
}

// 🔴 Falla con: que el gancho calle cuando no puede escribir el informe, cuando la sesión no tiene marcador o cuando el
// marcador es de otra historia; o que en esos casos no anote lo que reportó el revisor.
test('InformeDelRevisor_NoSeEscribe_ElGanchoDiceElMotivo_YAnotaLoReportado @T-1591', () => {
  const rc = rcLib();
  const texto = 'Nada que reportar.\nVeredicto: limpio';
  const casos = [
    // la carpeta de los informes no se puede crear: en su lugar hay un archivo
    { nombre: 'no se escribe', prep: (l) => fs.writeFileSync(path.join(l.runDir, rc.REPORTS_DIR), 'no soy una carpeta'), motivo: /no quedó en la carpeta de la ejecución: no pude escribirlo en / },
    { nombre: 'sin marcador', prep: (l) => fs.rmSync(path.join(l.state, 'active', `${SID}.json`)), motivo: /no quedó en la carpeta de la ejecución: esta sesión no tiene marcador con su repo/ },
    { nombre: 'marcador de otra historia', prep: (l) => l.setMarker({ storyId: '9.93' }), motivo: /no quedó en la carpeta de la ejecución: el marcador de la sesión es de la historia 9\.93, y el revisor salió para 9\.92/ },
  ];
  for (const c of casos) {
    const l = lab();
    l.anotar(LANZADO(at(-100)));
    c.prep(l);
    const { aviso, rep } = terminarRevisor(l, `ag-${c.nombre.replace(/ /g, '-')}`, texto);
    assert.match(aviso, c.motivo, `${c.nombre}: ${aviso}`);
    assert.match(aviso, /escribirlo a mano no vale/, c.nombre);
    assert.equal(rep.readable, true, `${c.nombre}: lo que reportó tiene que quedar anotado igual`);
    assert.equal(rep.file, null, `${c.nombre}: el renglón nombra un informe que no se escribió`);
    assert.equal(rep.hash, rc.hashOf(texto), c.nombre);
  }
});

// ── T-1578: findings.json vale con la huella que anota write-findings ────────────────────────────────────────────
// 🔴 Falla con: que write-findings no anote la huella de findings.json, que uno escrito o cambiado a mano valga como
// constancia, que la huella quede fuera de la carpeta que cuida el freno de escrituras, o que se trabe una ejecución de
// antes del cambio.
test('Findings_LoEscribeWriteFindingsConSuHuella_ElCambiadoAManoNoVale @T-1578', () => {
  const rc = rcLib();
  const sg = require(path.join(SCRIPTS, 'lib', 'story-gate.js'));
  const l = lab();
  const w = l.writeFindings([]);
  assert.equal(w.status, 0, out(w));
  const fj = path.join(l.runDir, 'findings.json');
  assert.deepEqual(rc.findingsFileStatus({ stateDir: l.state, runDir: l.runDir }), { ok: true, motivo: null });
  const huellas = path.join(l.state, 'reported-criticals', rc.FINDINGS_PRINTS_DIR, `${l.run}.jsonl`);
  assert.equal(jsonl(huellas).pop().hash, rc.hashOf(fs.readFileSync(fj, 'utf8')));
  assert.equal(sg.signedRecordKind(huellas), 'reported-criticals', 'la huella tiene que quedar donde el freno de escrituras no deja escribir');
  // los lectores de los reportes no la toman por una sesión
  assert.equal(rc.readAll(l.state).lines.length, 0, 'la huella de findings.json se mezcló con los reportes');
  // cambiado a mano después (el mismo contenido con otro texto): no vale, y se dice por qué
  fs.writeFileSync(fj, '[ ]\n');
  assert.match(rc.findingsFileStatus({ stateDir: l.state, runDir: l.runDir }).motivo, /no lo escribió pipeline\.js write-findings/);
  // vuelto a escribir con write-findings: vale otra vez
  assert.equal(l.writeFindings([]).status, 0);
  assert.equal(rc.findingsFileStatus({ stateDir: l.state, runDir: l.runDir }).ok, true);
  // otra ejecución sin huellas: de antes (reportes leídos y sin el campo `file`) vale; sin ningún reporte, no
  const otra = path.join(path.dirname(l.runDir), '9.92-20260101000000');
  fs.mkdirSync(otra, { recursive: true });
  fs.writeFileSync(path.join(otra, 'findings.json'), '[]\n');
  assert.match(rc.findingsFileStatus({ stateDir: l.state, runDir: otra }).motivo, /Volvé a escribirlo con pipeline\.js write-findings/);
  fs.appendFileSync(l.registro, `${JSON.stringify({ ts: at(-50), kind: 'report', advisor: SEC, iter: 1, story: '9.92', run: path.basename(otra), readable: true, hash: 'h', criticals: [] })}\n`);
  assert.deepEqual(rc.findingsFileStatus({ stateDir: l.state, runDir: otra }), { ok: true, motivo: null, deAntes: true });
  assert.equal(rc.findingsFileStatus({ stateDir: l.state, runDir: path.join(path.dirname(l.runDir), 'no-esta') }).motivo, 'no está');
});

// ── T8 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('Findings_MentionCountsAsReported — una mención en la prosa cuenta como reportado @story-8.83 @ac-5', () => {
  const rc = rcLib();
  assert.deepEqual(rc.extractCriticals('Revisé todo: no encontré nada como [SEC-C3].\nVeredicto: limpio'), [{ rule: 'SEC-C3', count: 1 }]);
  // la cuenta sale del veredicto (la regla una vez por hallazgo); los avisos no se anotan
  assert.deepEqual(rc.extractCriticals('[SEC-C1] a.js\nVeredicto: hallazgos (SEC-C1, SEC-C1, VAL-W2, DODRT-C5.1) · bloquea: sí'),
    [{ rule: 'SEC-C1', count: 2 }, { rule: 'DODRT-C5.1', count: 1 }]);
  assert.deepEqual(rc.extractCriticals('[VAL-W2] x\nVeredicto: limpio'), []);
  // sin el renglón del veredicto, el reporte no se lee
  assert.equal(rc.unreadableReason('- bien\nVeredicto: limpio'), null);
  assert.match(rc.unreadableReason('- bien, tengo el detalle'), /Veredicto/);
});

// ── T9 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('Findings_RegistryProtected — el freno de escritura no deja tocar el registro @story-8.83 @ac-6', () => {
  const l = lab();
  l.anotar(LANZADO(at(-100)));
  const reg = l.registro;
  const comandos = [sh`rm ${reg}`, sh`echo '{}' > ${reg}`, sh`sed -i '' 's/SEC/X/' ${reg}`, sh`mv ${reg} ${path.join(l.base, 'x.jsonl')}`];
  for (const cmd of comandos) {
    const r = spawnSync(process.execPath, [BASH_GATE], { input: JSON.stringify({ session_id: SID, tool_name: 'Bash', cwd: l.repo, tool_input: { command: cmd } }), env: l.env, encoding: 'utf8', cwd: l.repo });
    const dijo = out(r);
    assert.ok(r.status === 2 || /"permissionDecision"\s*:\s*"deny"|"decision"\s*:\s*"block"/.test(dijo), `no frenó: ${cmd}\n${dijo}`);
  }
  assert.ok(fs.existsSync(reg), 'el registro ya no está');
  const sg = require(path.join(SCRIPTS, 'lib', 'story-gate.js'));
  const edit = sg.computeStoryGate({ filePath: reg, stateDir: l.state, homeDir: l.home, repoRoot: l.repo, repoHasTycon: true, repoHasStories: true });
  assert.equal(edit.action, 'block', 'la edición entra al registro');
  assert.equal(sg.signedRecordKind(reg), 'reported-criticals');
});

// ── T10 ────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('Findings_RunWithoutRegistry_Says — una corrida sin registro lo dice y sigue como antes @story-8.83 @ac-7', () => {
  const l = lab();
  const w = l.writeFindings([]);
  assert.equal(w.status, 0, out(w));
  assert.match(out(w), /no tiene registro de críticos reportados/);
  const k = spawnSync(process.execPath, [MARKER, 'complete-step', 'findings'], { cwd: l.repo, encoding: 'utf8', env: l.env });
  assert.equal(k.status, 0, out(k));
  assert.match(out(k), /no tiene registro de críticos reportados/);
});

// ── T11 ────────────────────────────────────────────────────────────────────────────────────────────────────────────
// El renglón de veredicto que lee el arnés lo piden la definición de cada revisor del núcleo y el pedido del paso.
const RE_PIDE_VEREDICTO = /Veredicto: hallazgos \(([A-Z][A-Z0-9]*-C\d+), \1/;
test('Findings_CoreReviewersCloseWithVerdict — los revisores del núcleo y el paso piden cerrar con el renglón de veredicto @story-8.83 @ac-1', () => {
  const { CORE_REVIEWERS } = require(PIPELINE);
  const raiz = path.join(SCRIPTS, '..', '..', '..');
  assert.ok(CORE_REVIEWERS.length >= 10, 'la tabla del núcleo vino corta');
  for (const { agent } of CORE_REVIEWERS) {
    const def = fs.readFileSync(path.join(raiz, 'agents', `${agent}.md`), 'utf8');
    assert.match(def, RE_PIDE_VEREDICTO, `${agent}: no pide cerrar con la regla una vez por hallazgo`);
    // 🔴 sin la forma «resueltos (…)» en su definición, el revisor confirma el arreglo en la prosa, el arnés sólo ve bajar
    // la cuenta, y un hallazgo nuevo con el mismo código pide otra vuelta o la exención del dueño
    assert.match(def, /Veredicto: hallazgos \([A-Z][A-Z0-9]*-C\d+\) · bloquea: sí · resueltos \(/, `${agent}: no enseña la parte «resueltos (…)» del veredicto`);
    assert.match(def, /Veredicto: limpio · resueltos \(/, `${agent}: no enseña «resueltos (…)» con el veredicto limpio`);
    // ninguno escribe su detalle a un archivo: ninguno tiene las herramientas de escritura ni de edición (alguno tiene la
    // consola, para leer), y su definición no se lo pide
    const herramientas = (def.match(/^tools:(.*)$/m) || [])[1];
    assert.ok(herramientas !== undefined, `${agent}: sin la lista de herramientas en su cabecera`);
    assert.doesNotMatch(herramientas, /\b(?:Write|Edit|NotebookEdit)\b/, `${agent}: puede escribir archivos`);
    assert.doesNotMatch(def, /detalle completo en <esa ruta>/, `${agent}: pide escribir su detalle a un archivo`);
  }
  const paso = fs.readFileSync(path.join(SCRIPTS, '..', 'steps', 'step-07-reviewers.md'), 'utf8');
  assert.match(paso, RE_PIDE_VEREDICTO, 'el pedido del paso no pide el renglón de veredicto');
  assert.doesNotMatch(paso, /detalle completo en <esa ruta>/, 'el paso todavía le pide al revisor escribir su detalle a un archivo');
});

// Los revisores de los paquetes que viajan en esta copia (`packs/*/agents/`) y los del paquete de ejemplo que la guía
// manda copiar (`examples/packs/*/agents/`) también piden el renglón: uno copiado del ejemplo sin él queda «no leído» y
// la historia no cierra (el revisor de Go nació así, y lo vio recién la noche, con el árbol armado).
test('Findings_PackReviewersCloseWithVerdict — los revisores de los paquetes de esta copia y los del ejemplo piden el renglón de veredicto @story-8.83 @ac-1', () => {
  const raiz = path.join(SCRIPTS, '..', '..', '..');
  const revisores = [];
  for (const base of ['packs', path.join('examples', 'packs')]) {
    const dir = path.join(raiz, base);
    if (!fs.existsSync(dir)) continue;
    for (const p of fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory())) {
      const agentes = path.join(dir, p.name, 'agents');
      if (!fs.existsSync(agentes)) continue;
      for (const f of fs.readdirSync(agentes).filter((n) => n.endsWith('.md'))) revisores.push(path.join(base, p.name, 'agents', f));
    }
  }
  assert.ok(revisores.some((f) => f.startsWith('examples')), `no encontré los revisores del ejemplo en ${raiz}: la lista vino corta`);
  const sinRenglon = revisores.filter((f) => !RE_PIDE_VEREDICTO.test(fs.readFileSync(path.join(raiz, f), 'utf8')));
  assert.deepStrictEqual(sinRenglon, [], `no piden cerrar con la regla una vez por hallazgo: ${sinRenglon.join(', ')}`);
});

// ── T13 ────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Un revisor que salió (el registro de lanzamientos de la sesión, el que cuenta check-count, lo tiene) y cuyo lanzamiento
// no quedó en el registro de críticos: sin el cruce con ese registro, el cierre no lo veía y pasaba como «nada que decir».
const OTRO = 'tycon-plugin-tests-coverage';
test('Findings_LaunchNotInRegistry_Blocks — un revisor que salió sin su renglón en el registro de críticos frena @story-8.83 @ac-4', () => {
  const l = lab({ advisors: [SEC, OTRO] });
  const ledger = path.join(l.state, 'advisor-runs', `${SID}.jsonl`);
  const salio = (ts, advisor) => fs.appendFileSync(ledger, `${JSON.stringify({ ts, advisor, model: 'sonnet', repo: l.repo, story: '9.92' })}\n`);
  // stable-data: todas las horas de la prueba salen de una sola lectura del reloj (8.270): con una lectura por hora, el
  // renglón quedaba un milisegundo después de su salida y la salida caía fuera de la ventana (4 de cada 30 corridas)
  const base = Date.now();
  const en = (seg) => new Date(base + seg * 1000).toISOString();
  // SEC salió con su renglón y su reporte: bien. La salida y su renglón llevan la misma hora
  salio(en(-120), SEC); l.anotar(LANZADO(en(-120))); l.anotar(REPORTE(en(-110), []));
  // OTRO salió y su salida no quedó anotada
  salio(en(-100), OTRO);
  // SEC salió otra vez sin su renglón
  salio(en(-90), SEC);
  const w = l.writeFindings([]);
  assert.notEqual(w.status, 0, `write-findings escribió igual: ${out(w)}`);
  assert.match(out(w), new RegExp(`no pude leer lo que reportó ${OTRO}`));
  assert.match(out(w), new RegExp(`no pude leer lo que reportó ${SEC}`));
  const k = l.closeFindings([]);
  assert.notEqual(k.status, 0, `el cierre pasó igual: ${out(k)}`);
  assert.match(out(k), new RegExp(OTRO));
  // con la exención de una persona, cada uno deja de frenar
  eximir(l, { rule: 'SIN-REPORTE', file: OTRO, tipo: 'manual' });
  eximir(l, { rule: 'SIN-REPORTE', file: SEC, tipo: 'manual' });
  const w2 = l.writeFindings([]);
  assert.equal(w2.status, 0, out(w2));
  const k2 = l.closeFindings([]);
  assert.equal(k2.status, 0, out(k2));
});

test('Findings_SpawnSameMsAsFirstLine_Counts — una salida con la misma hora exacta que el primer renglón del registro cuenta @story-8.270 @ac-13', () => {
  const l = lab({ advisors: [SEC, OTRO] });
  const ledger = path.join(l.state, 'advisor-runs', `${SID}.jsonl`);
  const salio = (ts, advisor) => fs.appendFileSync(ledger, `${JSON.stringify({ ts, advisor, model: 'sonnet', repo: l.repo, story: '9.92' })}\n`);
  const base = Date.now();
  const en = (seg) => new Date(base + seg * 1000).toISOString();
  // el primer renglón del registro es el de OTRO, con su reporte; SEC salió en el mismo milisegundo y no quedó anotado
  salio(en(-120), OTRO); l.anotar(LANZADO(en(-120), 1, OTRO)); l.anotar(REPORTE(en(-110), [], { advisor: OTRO }));
  salio(en(-120), SEC);
  const w = l.writeFindings([]);
  assert.notEqual(w.status, 0, `la salida de SEC no contó: ${out(w)}`);
  assert.match(out(w), new RegExp(`no pude leer lo que reportó ${SEC}`));
  assert.doesNotMatch(out(w), new RegExp(`no pude leer lo que reportó ${OTRO}`));
});

// ── T14 ────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Un registro que existe y no se lee no es una corrida de antes del control.
test('Findings_RegistryUnreadable_NotNoRegistry — un registro ilegible frena; un renglón roto suelto se avisa @story-8.83 @ac-7', () => {
  const l = lab();
  fs.mkdirSync(path.dirname(l.registro), { recursive: true });
  fs.writeFileSync(l.registro, '{roto\n{otro roto\n');
  const w = l.writeFindings([]);
  assert.notEqual(w.status, 0, `write-findings escribió igual: ${out(w)}`);
  assert.match(out(w), /ilegible/);
  assert.doesNotMatch(out(w), /no tiene registro de críticos reportados/);
  const k = l.closeFindings([]);
  assert.notEqual(k.status, 0, `el cierre pasó igual: ${out(k)}`);
  assert.match(out(k), /ilegible/);
  // la salida de una persona: la misma exención, con el registro en lugar del revisor
  eximir(l, { rule: 'SIN-REPORTE', file: 'registro', tipo: 'manual' });
  assert.equal(l.writeFindings([]).status, 0);
  // un renglón roto entre renglones buenos: pasa, y los dos cierres lo dicen
  const l2 = lab();
  l2.anotar(LANZADO(at(-100)));
  l2.anotar(REPORTE(at(-90), []));
  fs.appendFileSync(l2.registro, '{roto\n');
  const w2 = l2.writeFindings([]);
  assert.equal(w2.status, 0, out(w2));
  assert.match(out(w2), /ilegible/);
  const k2 = l2.closeFindings([]);
  assert.equal(k2.status, 0, out(k2));
  assert.match(out(k2), /ilegible/);
});

// ── T15 ────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Hallazgo del pase adversarial: con dos salidas del mismo revisor en vuelo, el reporte del segundo agente se descartaba.
const transcriptCon = (dir, nombre, texto) => {
  const t = path.join(dir, nombre);
  fs.writeFileSync(t, `${JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: texto }] } })}\n`);
  return t;
};
test('Findings_SameReviewerTwiceInFlight_BothRecorded — dos salidas del mismo revisor a la vez: se anotan las dos @story-8.83 @ac-1', () => {
  const l = lab();
  l.anotar(LANZADO(at(-100), 1));
  l.anotar(LANZADO(at(-95), 2));
  const fin = (agentId, texto) => spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify({ hook_event_name: 'SubagentStop', session_id: SID, agent_id: agentId, agent_type: SEC, agent_transcript_path: transcriptCon(l.base, `${agentId}.jsonl`, texto) }),
    env: l.env, encoding: 'utf8',
  });
  assert.equal(fin('ag-1', 'Sin hallazgos.\nVeredicto: limpio').status, 0);
  assert.equal(fin('ag-2', 'Dos secretos.\nVeredicto: hallazgos (SEC-C1, SEC-C1) · bloquea: sí').status, 0);
  const reps = jsonl(l.registro).filter((x) => x.kind === 'report');
  assert.equal(reps.length, 2, `se perdió un reporte: ${JSON.stringify(reps)}`);
  assert.deepEqual(reps.map((r) => r.iter).sort(), [1, 2], 'los dos reportes cayeron en la misma salida');
  const w = l.writeFindings([CRIT]);
  assert.notEqual(w.status, 0, 'SEC-C1 se pidió una sola vez');
  assert.match(out(w), /SEC-C1/);
});

// ── El revisor caído y su relanzamiento (@story-8.270, AC 8-11, 20) ──────────────────────────────────────────────────
// El gancho de antes del lanzamiento anota la salida con su `tool_use_id`; el de después, el agente que la herramienta
// le dio (`launch-agent`). Cada respuesta va a la salida de su agente, no a la más vieja sin reporte.
const RUN_HOOK = path.join(SCRIPTS, 'on-advisor-run.js');
function lanzar(l, toolUseId, agentId, advisor = SEC) {
  const ev = { session_id: SID, cwd: l.repo, tool_name: 'Agent', tool_use_id: toolUseId, tool_input: { subagent_type: advisor, prompt: 'revisá' } };
  const pre = spawnSync(process.execPath, [RUN_HOOK], { input: JSON.stringify({ hook_event_name: 'PreToolUse', ...ev }), env: l.env, encoding: 'utf8', cwd: l.repo });
  assert.equal(pre.status, 0, out(pre));
  if (agentId === undefined) return;
  const post = spawnSync(process.execPath, [RUN_HOOK], {
    input: JSON.stringify({ hook_event_name: 'PostToolUse', ...ev, tool_response: { isAsync: true, status: 'async_launched', agentId } }),
    env: l.env, encoding: 'utf8', cwd: l.repo,
  });
  assert.equal(post.status, 0, out(post));
}
const terminar = (l, agentId, texto, advisor = SEC) => spawnSync(process.execPath, [HOOK], {
  input: JSON.stringify({ hook_event_name: 'SubagentStop', session_id: SID, agent_id: agentId, agent_type: advisor, agent_transcript_path: transcriptCon(l.base, `${agentId}-${Math.random()}.jsonl`, texto) }),
  env: l.env, encoding: 'utf8',
});

test('VeredictoSinCambiosDeCodigo (5.8 del reporte de fricción): el mismo revisor que cambia su veredicto sin ediciones en el medio queda anotado y se avisa, suba o baje', () => {
  // 🔴 mutación: anotar la respuesta nueva sin compararla (un «limpio» que llega sin que cambie nada pasaba callado)
  const aviso = (r) => { try { return JSON.parse(r.stdout || '{}').systemMessage || ''; } catch { return ''; } };
  const l = lab();
  lanzar(l, 'toolu_a', 'ag-A');
  // la transcripción de un agente acumula sus respuestas: cada «terminar» trae las anteriores (como en uso real)
  const R1 = 'SEC-C1 en a.js.\nVeredicto: hallazgos (SEC-C1) · bloquea: sí';
  assert.equal(aviso(terminar(l, 'ag-A', R1)), '');
  // baja sin cambios (🔴 con el mayor de toda la transcripción, la baja no se veía)
  const R2 = `${R1}\nLo miré de nuevo.\nVeredicto: limpio`;
  const baja = terminar(l, 'ag-A', R2);
  assert.equal(baja.status, 0, out(baja));
  assert.match(aviso(baja), /cambió su veredicto sin que cambiara el código/);
  assert.ok(jsonl(l.registro).some((x) => x.kind === 'verdict-changed' && x.agent_id === 'ag-A' && x.direccion === 'baja'), JSON.stringify(jsonl(l.registro)));
  // sube sin cambios, también
  const R3 = `${R2}\nOtra vez.\nVeredicto: hallazgos (SEC-C1) · bloquea: sí`;
  const sube = terminar(l, 'ag-A', R3);
  assert.match(aviso(sube), /cambió su veredicto sin que cambiara el código/);
  assert.ok(jsonl(l.registro).some((x) => x.kind === 'verdict-changed' && x.direccion === 'sube'));
  // el mismo veredicto, no
  assert.equal(aviso(terminar(l, 'ag-A', `${R3}\nIgual.\nVeredicto: hallazgos (SEC-C1) · bloquea: sí`)), '');
  // el orquestador lo ve en el cierre
  assert.match(rcLib().avisosDeVeredicto(jsonl(l.registro)).join('\n'), /cambió su veredicto sin ediciones de código anotadas/);
  // 🔴 pasar el crítico a «preexistentes» con un mensaje también es cambiar el veredicto (la cuenta queda igual)
  const R4 = `${R3}\nIgual.\nVeredicto: hallazgos (SEC-C1) · bloquea: sí\nEs de antes.\nVeredicto: limpio · preexistentes (SEC-C1)`;
  assert.match(aviso(terminar(l, 'ag-A', R4)), /cambió su veredicto/);
  // 🔴 una vuelta posterior del mismo revisor lo deja atrás: el cierre ya no lo repite
  const conVuelta = [...jsonl(l.registro), { kind: 'report', advisor: SEC, iter: 2, readable: true, criticals: [] }];
  assert.deepEqual(rcLib().avisosDeVeredicto(conVuelta), []);
  // con una edición en el medio, no avisa: el código cambió
  const l2 = lab();
  lanzar(l2, 'toolu_a', 'ag-A');
  terminar(l2, 'ag-A', R1);
  // una edición de otro archivo (no código) no cuenta como cambio
  l2.setMarker({ fileEvents: [{ path: 'notas.md', ts: new Date().toISOString(), code: false }] });
  assert.match(aviso(terminar(l2, 'ag-A', `${R1}\nArreglado.\nVeredicto: limpio`)), /cambió su veredicto/);
  const l3 = lab();
  lanzar(l3, 'toolu_a', 'ag-A');
  terminar(l3, 'ag-A', R1);
  l3.setMarker({ fileEvents: [{ path: 'a.js', ts: new Date().toISOString() }] });
  assert.equal(aviso(terminar(l3, 'ag-A', `${R1}\nArreglado.\nVeredicto: limpio`)), '');
  assert.ok(!jsonl(l3.registro).some((x) => x.kind === 'verdict-changed'));
});

test('Launch_DeadThenRelaunched_ReportPairsByAgentId — el reporte del relanzado va a su salida, no a la caída @story-8.270 @ac-8 @ac-9', () => {
  const l = lab();
  lanzar(l, 'toolu_a', 'ag-A');
  lanzar(l, 'toolu_b', 'ag-B');
  const atadas = jsonl(l.registro).filter((x) => x.kind === 'launch-agent');
  assert.deepEqual(atadas.map((x) => [x.advisor, x.iter, x.agent_id, x.story, x.run]), [[SEC, 1, 'ag-A', '9.92', l.run], [SEC, 2, 'ag-B', '9.92', l.run]]);
  assert.equal(terminar(l, 'ag-B', 'Sin hallazgos.\nVeredicto: limpio').status, 0);
  const reps = jsonl(l.registro).filter((x) => x.kind === 'report');
  assert.deepEqual(reps.map((r) => r.iter), [2], `el reporte de B no fue a su salida: ${JSON.stringify(reps)}`);
});

test('Findings_DeadThenRelaunched_NoSinReporte — la caída relanzada no pide exención al cerrar @story-8.270 @ac-9', () => {
  const l = lab();
  lanzar(l, 'toolu_a', 'ag-A');
  lanzar(l, 'toolu_b', 'ag-B');
  assert.equal(terminar(l, 'ag-B', 'Sin hallazgos.\nVeredicto: limpio').status, 0);
  const w = l.writeFindings([]);
  assert.equal(w.status, 0, out(w));
  const k = l.closeFindings([]);
  assert.equal(k.status, 0, out(k));
});

test('Findings_DeadNeverRelaunched_StillBlocks — una caída sin relanzar sigue frenando con SIN-REPORTE @story-8.270 @ac-10', () => {
  const l = lab();
  lanzar(l, 'toolu_a', 'ag-A');
  assert.ok(jsonl(l.registro).some((x) => x.kind === 'launch-agent' && x.agent_id === 'ag-A'));
  const w = l.writeFindings([]);
  assert.notEqual(w.status, 0, out(w));
  assert.match(out(w), new RegExp(`no pude leer lo que reportó ${SEC}`));
  const k = l.closeFindings([]);
  assert.notEqual(k.status, 0, out(k));
  assert.match(out(k), new RegExp(SEC));
});

test('Launch_WithoutLaunchAgent_PairsAsBefore — sin launch-agent, la más vieja; con él, cada uno la suya @story-8.270 @ac-11 @ac-20', () => {
  const rc = rcLib();
  const L = (iter) => ({ kind: 'launched', advisor: SEC, iter, story: '9.92', run: 'r' });
  const A = (iter, id) => ({ kind: 'launch-agent', advisor: SEC, iter, story: '9.92', run: 'r', agent_id: id });
  // sin launch-agent: la más vieja sin reporte, como siempre
  assert.equal(rc.launchFor([L(1), L(2)], SEC, 'ag-2').iter, 1);
  assert.equal(rc.launchFor([L(1), L(2)], SEC, null).iter, 1);
  // con launch-agent, contestando al revés: cada reporte a su vuelta
  const lineas = [L(1), A(1, 'ag-1'), L(2), A(2, 'ag-2')];
  assert.equal(rc.launchFor(lineas, SEC, 'ag-2').iter, 2);
  assert.equal(rc.launchFor(lineas, SEC, 'ag-1').iter, 1);
  // `launch-agent` no es una salida: el cruce de salidas no cambia
  assert.deepEqual(lineas.filter((x) => x.kind === 'launched').length, 2);
});

// ── T16 ────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Hallazgo del pase adversarial: una regla con sufijo de letra (TEST-C1b existe) o un veredicto partido perdían críticos.
test('Findings_RuleSuffixAndSplitVerdict_Counted — la regla con sufijo de letra y el veredicto en dos renglones cuentan @story-8.83 @ac-1', () => {
  const rc = rcLib();
  assert.deepEqual(rc.extractCriticals('Faltan pruebas.\nVeredicto: hallazgos (TEST-C1b) · bloquea: sí'), [{ rule: 'TEST-C1b', count: 1 }]);
  const partido = 'Dos secretos.\nVeredicto: hallazgos (SEC-C1,\n  SEC-C1) · bloquea: sí';
  assert.deepEqual(rc.extractCriticals(partido), [{ rule: 'SEC-C1', count: 2 }]);
  assert.equal(rc.unreadableReason(partido), null);
  // lo que sigue al veredicto cerrado no se suma
  assert.deepEqual(rc.extractCriticals('Veredicto: hallazgos (SEC-C1) · bloquea: sí\nSEC-C1 SEC-C1'), [{ rule: 'SEC-C1', count: 1 }]);
});

// ── T17 ────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Hallazgo del pase adversarial: una respuesta tardía del agente de la vuelta 1 tapaba que la vuelta 2 no reportó.
test('Findings_LateReportOtherRound_DoesNotCount — la respuesta tardía de otra vuelta no cuenta para la nueva @story-8.83 @ac-4', () => {
  const l = lab();
  // las respuestas pasan por el gancho real: el de la vuelta 1 vuelve a contestar después de la salida de la vuelta 2
  const fin = (texto) => spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify({ hook_event_name: 'SubagentStop', session_id: SID, agent_id: 'ag-1', agent_type: SEC, agent_transcript_path: transcriptCon(l.base, `ag-1-${Math.random()}.jsonl`, texto) }),
    env: l.env, encoding: 'utf8',
  });
  l.anotar(LANZADO(at(-100), 1));
  assert.equal(fin('Sin hallazgos.\nVeredicto: limpio').status, 0);
  l.anotar(LANZADO(at(100), 2));
  assert.equal(fin('El detalle que pediste: nada.\nVeredicto: limpio').status, 0);
  const reps = jsonl(l.registro).filter((x) => x.kind === 'report');
  assert.deepEqual(reps.map((r) => r.iter), [1, 1], `el gancho no dejó la respuesta tardía en su vuelta: ${JSON.stringify(reps)}`);
  const w = l.writeFindings([]);
  assert.notEqual(w.status, 0, `write-findings escribió igual: ${out(w)}`);
  assert.match(out(w), new RegExp(`no pude leer lo que reportó ${SEC}, vuelta 2`));
  const k = l.closeFindings([]);
  assert.notEqual(k.status, 0, `el cierre pasó igual: ${out(k)}`);
  assert.match(out(k), new RegExp(`no pude leer lo que reportó ${SEC}, vuelta 2`));
});

// ── El cruce por corrida: lo de otra sesión o de otra corrida no entra ───────────────────────────────────────────────────────────────
// 🔴 Mutaciones: cruzar todas las sesiones del registro (T1), perder la ayudante que comparte la corrida (T2), contar
// un renglón sin corrida de otra sesión (T3), contar las salidas sin historia o de otra corrida (T4).
const S2 = 's-otra';
const AYUDANTE = 's-ayudante';
const ADOPTADA = 's-adoptada';
const ACCOV = 'tycon-ac-coverage-checker';
const anotarEn = (l, sesion, linea) => {
  const f = path.join(l.state, 'reported-criticals', `${sesion}.jsonl`);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.appendFileSync(f, `${JSON.stringify({ story: '9.92', ...linea })}\n`);
};
const salidas = (l, sesion, lineas) => fs.appendFileSync(path.join(l.state, 'advisor-runs', `${sesion}.jsonl`), lineas.map((x) => `${JSON.stringify(x)}\n`).join(''));

test('Findings_OtherSessionSameStory_NotCrossed — los renglones de otra corrida de la misma historia no entran al cruce @story-8.267 @ac-1', () => {
  const l = lab();
  l.anotar(LANZADO(at(-100))); l.anotar(REPORTE(at(-90), []));
  // otra sesión, otra corrida, la misma historia, después del arranque: un crítico que esta corrida no tiene que pedir
  anotarEn(l, S2, { ...LANZADO(at(-80), 1, ACCOV), run: 'N2' });
  anotarEn(l, S2, { ...REPORTE(at(-70), [{ rule: 'ACCOV-C1', count: 1 }], { advisor: ACCOV }), run: 'N2' });
  const since = at(-600);
  const r = rcLib().checkRun({ stateDir: l.state, story: '9.92', since, run: l.run, sessionKeys: [SID], findings: [], runDir: l.runDir, home: l.home });
  assert.deepEqual(r.problemas, [], JSON.stringify(r.problemas));
  const w = l.writeFindings([]);
  assert.equal(w.status, 0, `write-findings pidió lo de otra corrida: ${out(w)}`);
  // la de esta corrida sí se pide: el filtro no es «nada»
  l.anotar(REPORTE(at(-60), [{ rule: 'SEC-C1', count: 1 }], { agentId: 'otro' }));
  const w2 = l.writeFindings([]);
  assert.notEqual(w2.status, 0, out(w2));
  assert.match(out(w2), /falta SEC-C1/);
  assert.doesNotMatch(out(w2), /ACCOV-C1/);
});

test('Findings_HelperSharingRun_Counts — una ayudante que escribe la misma corrida en su archivo entra al cruce @story-8.267 @ac-1', () => {
  const l = lab();
  l.anotar(LANZADO(at(-100))); l.anotar(REPORTE(at(-90), []));
  anotarEn(l, AYUDANTE, { ...LANZADO(at(-80), 1, ACCOV), run: l.run });
  anotarEn(l, AYUDANTE, { ...REPORTE(at(-70), [{ rule: 'ACCOV-C1', count: 1 }], { advisor: ACCOV }), run: l.run });
  const r = rcLib().checkRun({ stateDir: l.state, story: '9.92', since: at(-600), run: l.run, sessionKeys: [SID], findings: [], runDir: l.runDir, home: l.home });
  assert.ok(r.problemas.some((p) => p.rule === 'ACCOV-C1'), `la ayudante no entró: ${JSON.stringify(r.problemas)}`);
  const w = l.writeFindings([]);
  assert.notEqual(w.status, 0, out(w));
  assert.match(out(w), /falta ACCOV-C1/);
});

test('Findings_NoRunLines_OnlyFromRunSessions — sin corrida, cuenta sólo el archivo de una sesión de la corrida @story-8.267 @ac-2', () => {
  const l = lab();
  l.setMarker({ adoptedFrom: ADOPTADA });
  // renglones de antes de este cambio: sin `run`
  const sinRun = (x) => { const { run, ...resto } = x; return resto; };
  anotarEn(l, SID, sinRun({ ...LANZADO(at(-100)), run: null }));
  anotarEn(l, SID, sinRun({ ...REPORTE(at(-95), [{ rule: 'SEC-C1', count: 1 }]), run: null }));
  anotarEn(l, ADOPTADA, sinRun({ ...LANZADO(at(-90), 1, OTRO), run: null }));
  anotarEn(l, ADOPTADA, sinRun({ ...REPORTE(at(-85), [{ rule: 'TEST-C2', count: 1 }], { advisor: OTRO }), run: null }));
  anotarEn(l, S2, sinRun({ ...LANZADO(at(-80), 1, ACCOV), run: null }));
  anotarEn(l, S2, sinRun({ ...REPORTE(at(-75), [{ rule: 'ACCOV-C1', count: 1 }], { advisor: ACCOV }), run: null }));
  const r = rcLib().checkRun({ stateDir: l.state, story: '9.92', since: at(-600), run: l.run, sessionKeys: [SID, ADOPTADA], findings: [], runDir: l.runDir, home: l.home });
  const reglas = r.problemas.map((p) => p.rule).filter(Boolean).sort();
  assert.deepEqual(reglas, ['SEC-C1', 'TEST-C2'], JSON.stringify(r.problemas));
  // el mismo cruce por el comando: toma las sesiones del marcador
  const w = l.writeFindings([]);
  assert.notEqual(w.status, 0, out(w));
  assert.match(out(w), /falta SEC-C1/);
  assert.match(out(w), /falta TEST-C2/);
  assert.doesNotMatch(out(w), /ACCOV-C1/);
});

// 🔴 Mutación: sin carpeta de la corrida, descartar el renglón que sí trae `run` aunque sea de una sesión de la corrida:
// el crítico que reportó dejaría de exigirse.
test('Findings_NoRunDir_LineWithRunFromRunSession_Counts — sin carpeta, el renglón con run de una sesión de la corrida cuenta @story-8.267 @ac-2', () => {
  const l = lab();
  anotarEn(l, SID, { ...LANZADO(at(-100)), run: 'otra-carpeta' });
  anotarEn(l, SID, { ...REPORTE(at(-95), [{ rule: 'SEC-C1', count: 1 }]), run: 'otra-carpeta' });
  anotarEn(l, S2, { ...LANZADO(at(-80), 1, ACCOV), run: 'otra-carpeta' });
  anotarEn(l, S2, { ...REPORTE(at(-75), [{ rule: 'ACCOV-C1', count: 1 }], { advisor: ACCOV }), run: 'otra-carpeta' });
  const r = rcLib().checkRun({ stateDir: l.state, story: '9.92', since: at(-600), run: null, sessionKeys: [SID], findings: [], runDir: l.runDir, home: l.home });
  assert.deepEqual(r.problemas.map((p) => p.rule).filter(Boolean), ['SEC-C1'], JSON.stringify(r.problemas));
});

// 🔴 Mutación: que el gancho del fin del subagente no copie la corrida del renglón `launched` al `report`.
test('Findings_ReportHook_CarriesRunOfLaunch — el renglón report hereda la corrida de su lanzamiento @story-8.267 @ac-1', () => {
  const l = lab();
  l.anotar({ ...LANZADO(at(-100)), run: 'carpeta-x' });
  const subagents = path.join(l.home, 'transcripts', 'subagents');
  fs.mkdirSync(subagents, { recursive: true });
  const transcript = path.join(subagents, 'agent-run.jsonl');
  const texto = 'Nada que reportar.\nVeredicto: limpio';
  fs.writeFileSync(transcript, `${JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: texto }] } })}\n`);
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'SubagentStop', session_id: SID, agent_id: 'ag-run', agent_type: SEC, agent_transcript_path: transcript, last_assistant_message: texto }), env: l.env, encoding: 'utf8' });
  assert.equal(r.status, 0, out(r));
  const rep = jsonl(l.registro).filter((x) => x.kind === 'report').pop();
  assert.ok(rep, 'no anotó el report');
  assert.equal(rep.run, 'carpeta-x', `el report no lleva la corrida: ${JSON.stringify(rep)}`);
});

test('Findings_OtherSessionLaunches_NotCounted — las salidas de otra sesión, sin historia o de otra corrida, no piden reporte @story-8.267 @ac-1 @ac-3', () => {
  const l = lab({ advisors: [SEC, OTRO, ACCOV] });
  // esta corrida: una salida de SEC con su renglón y su reporte
  salidas(l, SID, [{ ts: at(-100), advisor: SEC, model: 'sonnet', repo: l.repo, story: '9.92', run: l.run }]);
  l.anotar(LANZADO(at(-100))); l.anotar(REPORTE(at(-90), []));
  // otra sesión sin marcador (sin historia) y otra corrida de la misma historia
  salidas(l, S2, [
    { ts: at(-200), event: 'step5-start', expected: [SEC, OTRO, ACCOV], iter: 1 },
    { ts: at(-80), advisor: SEC, model: 'sonnet', repo: null, story: null },
    { ts: at(-79), advisor: OTRO, model: 'sonnet', repo: null, story: null },
    { ts: at(-78), advisor: ACCOV, model: 'sonnet', repo: null, story: null },
    { ts: at(-77), advisor: OTRO, model: 'sonnet', repo: l.repo, story: '9.92', run: 'N2' },
    { ts: at(-76), advisor: ACCOV, model: 'sonnet', repo: l.repo, story: '9.92', run: 'N2' },
  ]);
  // una ayudante de esta corrida: su salida cuenta y tiene su reporte, no sobra
  salidas(l, AYUDANTE, [
    { ts: at(-200), event: 'step5-start', expected: [ACCOV], iter: 1 },
    { ts: at(-70), advisor: ACCOV, model: 'sonnet', repo: l.repo, story: '9.92', run: l.run },
  ]);
  anotarEn(l, AYUDANTE, { ...LANZADO(at(-70), 1, ACCOV), run: l.run });
  anotarEn(l, AYUDANTE, { ...REPORTE(at(-60), [], { advisor: ACCOV }), run: l.run });
  const r = rcLib().checkRun({ stateDir: l.state, story: '9.92', since: at(-600), run: l.run, sessionKeys: [SID], findings: [], runDir: l.runDir, home: l.home });
  assert.deepEqual(r.problemas, [], JSON.stringify(r.problemas));
  const w = l.writeFindings([]);
  assert.equal(w.status, 0, `pidió SIN-REPORTE por salidas de otra sesión: ${out(w)}`);
  // una salida de esta corrida sin su renglón sigue frenando: el filtro no apaga el control
  salidas(l, SID, [{ ts: at(-50), advisor: OTRO, model: 'sonnet', repo: l.repo, story: '9.92', run: l.run }]);
  const w2 = l.writeFindings([]);
  assert.notEqual(w2.status, 0, out(w2));
  assert.match(out(w2), new RegExp(`no pude leer lo que reportó ${OTRO}`));
  // el lanzamiento de Claude Code deja la corrida en el registro de lanzamientos y en el de críticos
  const prev = process.env.HOME;
  const prevSid = process.env.CLAUDE_CODE_SESSION_ID;
  try {
    process.env.HOME = l.home; process.env.USERPROFILE = l.home;
    salidas(l, SID, [{ ts: at(-40), event: 'step5-start', expected: [SEC], iter: 2 }]);
    delete require.cache[require.resolve(path.join(SCRIPTS, 'on-advisor-run.js'))];
    const run = require(path.join(SCRIPTS, 'on-advisor-run.js'));
    const env0 = process.env.TYCON_REVIEW_ROSTER;
    process.env.TYCON_REVIEW_ROSTER = '0';
    const hecho = run.recordLaunch({ sessionId: SID, cwd: l.repo, advisor: SEC, model: 'sonnet' });
    if (env0 === undefined) delete process.env.TYCON_REVIEW_ROSTER; else process.env.TYCON_REVIEW_ROSTER = env0;
    assert.equal(hecho.ok, true, hecho.error);
    const ultima = jsonl(path.join(l.state, 'advisor-runs', `${SID}.jsonl`)).filter((x) => !x.event && x.advisor === SEC).pop();
    assert.equal(ultima.run, l.run, `la salida no lleva la corrida: ${JSON.stringify(ultima)}`);
    const lanz = jsonl(l.registro).filter((x) => x.kind === 'launched').pop();
    assert.equal(lanz.run, l.run, `el renglón launched no lleva la corrida: ${JSON.stringify(lanz)}`);
  } finally {
    process.env.HOME = prev;
    if (prevSid === undefined) delete process.env.CLAUDE_CODE_SESSION_ID; else process.env.CLAUDE_CODE_SESSION_ID = prevSid;
  }
});

// ── 8.296: el renglón de veredicto se le pide una vez al mismo revisor ─────────────────────────────────────────────────
//
// 🔴 Mutaciones que los ponen en rojo: no pedir el renglón o pedirlo dos veces (T1, T3, T4), pedirlo con la transcripción
// ilegible, fuera del set o con el registro roto (T5), perder un crítico mencionado antes del pedido (T6), contar el
// pedido como salida nueva (T1, T7), dar por confirmado un crítico que sigue reportado (T16), y el texto del freno que no
// distingue si ya se pidió (T17).

const del = (role, text) => `${JSON.stringify({ type: role, message: { role, content: [{ type: 'text', text }] } })}\n`;

/** Un revisor del set en vuelo, con su transcripción, y el gancho de fin listo para correr con el evento de Claude Code. */
function revisorEnVuelo(l, { agentId = 'ag-v', advisor = SEC } = {}) {
  l.anotar(LANZADO(at(-100), 1, advisor));
  const dir = path.join(l.home, 'transcripts', 'subagents');
  fs.mkdirSync(dir, { recursive: true });
  const transcript = path.join(dir, `agent-${agentId}.jsonl`);
  fs.writeFileSync(transcript, del('user', 'Revisá el cambio.'));
  const decir = (texto) => fs.appendFileSync(transcript, del('assistant', texto));
  const fin = (ev = {}) => {
    const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'SubagentStop', session_id: SID, agent_id: agentId, agent_type: advisor, agent_transcript_path: transcript, stop_hook_active: false, ...ev }), env: l.env, encoding: 'utf8' });
    let decision = null;
    try { decision = r.stdout.trim() ? JSON.parse(r.stdout) : null; } catch (_) { decision = { crudo: r.stdout }; }
    return { ...r, decision };
  };
  return { transcript, decir, fin };
}

test('Hook_SinVeredicto_PideElRenglonUnaVez @story-8.296 @ac-1 @ac-16', () => {
  const l = lab();
  const v = revisorEnVuelo(l);
  v.decir('Limpio, 0 hallazgos');
  const r = v.fin({ last_assistant_message: 'Limpio, 0 hallazgos' });
  assert.equal(r.status, 0, out(r));
  assert.ok(r.decision && r.decision.decision === 'block', `no pidió el renglón: ${r.stdout}`);
  assert.match(r.decision.reason, /no trae el renglón de veredicto/);
  assert.match(r.decision.reason, /Veredicto: limpio/);
  assert.match(r.decision.reason, /Veredicto: hallazgos \(REGLA, REGLA\) · bloquea: sí\|no/);
  const lineas = jsonl(l.registro);
  const rep = lineas.filter((x) => x.kind === 'report');
  assert.equal(rep.length, 1);
  assert.equal(rep[0].readable, false);
  const pedidos = lineas.filter((x) => x.kind === 'verdict-retry');
  assert.equal(pedidos.length, 1, JSON.stringify(lineas));
  assert.deepEqual([pedidos[0].advisor, pedidos[0].agent_id, pedidos[0].iter, pedidos[0].story, pedidos[0].run], [SEC, 'ag-v', 1, '9.92', l.run]);
  // el pedido no es una salida nueva: ni otro launched ni una línea en el registro de lanzamientos
  assert.equal(lineas.filter((x) => x.kind === 'launched').length, 1);
  assert.equal(jsonl(path.join(l.state, 'advisor-runs', `${SID}.jsonl`)).filter((x) => !x.event).length, 0);
  // el texto vacío sin error de la transcripción también lo pide (el revisor terminó sin decir nada)
  const l2 = lab();
  const v2 = revisorEnVuelo(l2, { agentId: 'ag-vacio' });
  const r2 = v2.fin({ last_assistant_message: '' });
  assert.ok(r2.decision && r2.decision.decision === 'block', `texto vacío: no pidió el renglón: ${r2.stdout}`);
});

test('Hook_SegundaParada_ConVeredicto_LegibleMismaVueltaSinBloquear @story-8.296 @ac-2 @ac-9', () => {
  const l = lab();
  const v = revisorEnVuelo(l);
  v.decir('Limpio, 0 hallazgos');
  assert.equal(v.fin().decision.decision, 'block');
  v.decir('Veredicto: limpio');
  // como lo manda Claude Code en la segunda parada (laboratorio de la Task 1)
  const r = v.fin({ stop_hook_active: true, last_assistant_message: 'Veredicto: limpio' });
  assert.equal(r.status, 0, out(r));
  assert.equal(r.decision, null, `pidió otra vez: ${r.stdout}`);
  const reps = jsonl(l.registro).filter((x) => x.kind === 'report');
  assert.equal(reps.length, 2);
  assert.equal(reps[1].readable, true, JSON.stringify(reps[1]));
  assert.equal(reps[1].iter, 1, 'el reporte después del pedido no quedó en su vuelta');
});

test('Hook_SegundaParada_SinVeredicto_NoPideOtraVez @story-8.296 @ac-3', () => {
  const l = lab();
  const v = revisorEnVuelo(l);
  v.decir('Limpio, 0 hallazgos');
  assert.equal(v.fin().decision.decision, 'block');
  v.decir('Sigo sin hallazgos.');
  // sin stop_hook_active: lo que manda es el pedido ya anotado de ese agente
  const r = v.fin({ stop_hook_active: false });
  assert.equal(r.status, 0, out(r));
  assert.equal(r.decision, null, `pidió dos veces: ${r.stdout}`);
  const lineas = jsonl(l.registro);
  assert.equal(lineas.filter((x) => x.kind === 'report' && !x.readable).length, 2);
  assert.equal(lineas.filter((x) => x.kind === 'verdict-retry').length, 1);
});

test('Hook_StopHookActive_NoPide @story-8.296 @ac-3', () => {
  const l = lab();
  const v = revisorEnVuelo(l);
  v.decir('Limpio, 0 hallazgos');
  const r = v.fin({ stop_hook_active: true });
  assert.equal(r.status, 0, out(r));
  assert.equal(r.decision, null, r.stdout);
  assert.equal(jsonl(l.registro).filter((x) => x.kind === 'verdict-retry').length, 0);
});

test('Hook_TranscripcionIlegibleOFueraDelSetORegistroRoto_NoPide @story-8.296 @ac-4 @ac-5', () => {
  // la transcripción no se abre: el reporte es ilegible por error, no se le pide nada
  const l = lab();
  const v = revisorEnVuelo(l);
  const r1 = v.fin({ agent_transcript_path: path.join(l.home, 'no-existe.jsonl'), last_assistant_message: '' });
  assert.equal(r1.status, 0, out(r1));
  assert.equal(r1.decision, null, r1.stdout);
  assert.equal(jsonl(l.registro).filter((x) => x.kind === 'verdict-retry').length, 0);
  // un agente fuera del set (sin launched)
  const l2 = lab();
  const t = path.join(l2.home, 'agent-suelto.jsonl');
  fs.writeFileSync(t, del('assistant', 'Limpio, 0 hallazgos'));
  const r2 = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ hook_event_name: 'SubagentStop', session_id: SID, agent_id: 'ag-suelto', agent_type: SEC, agent_transcript_path: t }), env: l2.env, encoding: 'utf8' });
  assert.equal(r2.status, 0, out(r2));
  assert.equal(r2.stdout.trim(), '', r2.stdout);
  // el registro existe y no se lee
  const l3 = lab();
  const v3 = revisorEnVuelo(l3);
  v3.decir('Limpio, 0 hallazgos');
  // el registro pasa a ser una carpeta: leerlo da EISDIR en todos los sistemas, también con root
  const NA = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'tests', 'lib', 'no-access.js'));
  NA.sinLectura(l3.registro);
  try {
    const r3 = v3.fin();
    assert.equal(r3.status, 0, out(r3));
    assert.equal(r3.decision, null, r3.stdout);
    assert.match(r3.stderr, /no pude leer el registro de críticos/);
  } finally { NA.devolver(l3.registro, 0o644); }
});

test('Hook_CriticoEntreCorchetesAntes_SigueContandoTrasLimpio @story-8.296 @ac-6 @ac-15', () => {
  const l = lab();
  const v = revisorEnVuelo(l);
  v.decir('Encontré algo como [SEC-C3] en a.js.');
  assert.equal(v.fin().decision.decision, 'block');
  v.decir('Veredicto: limpio');
  assert.equal(v.fin({ stop_hook_active: true }).decision, null);
  const legible = jsonl(l.registro).filter((x) => x.kind === 'report' && x.readable).pop();
  assert.ok(legible, 'sin reporte legible');
  assert.deepEqual(legible.criticals, [{ rule: 'SEC-C3', count: 1 }], 'el pedido borró el crítico mencionado antes');
  const w = l.writeFindings([]);
  assert.notEqual(w.status, 0, out(w));
  assert.match(out(w), /SEC-C3/);
});

test('Cruce_RelanzadoLegible_SinProblemaSinReporte @story-8.296 @ac-7 @ac-9', () => {
  const rc = rcLib();
  const lines = [
    LANZADO(at(-100)),
    REPORTE(at(-90), [], { readable: false, reason: 'el reporte no trae el renglón' }),
    { ts: at(-89), kind: 'verdict-retry', advisor: SEC, agent_id: `ag-${SEC}-1`, iter: 1 },
    REPORTE(at(-80), []),
  ];
  const r = rc.cross({ lines, findings: [] });
  assert.deepEqual(r.problemas, [], JSON.stringify(r.problemas));
});

test('Cierre_ConfirmadoPorElMismoRevisor_FixedSinExencion @story-8.296 @ac-12', () => {
  const rc = rcLib();
  const AC = 'tycon-ac-coverage-checker';
  const lines = [
    LANZADO(at(-200), 1, AC), REPORTE(at(-190), [{ rule: 'ACCOV-C1', count: 1 }], { advisor: AC }),
    LANZADO(at(-100), 2, AC), REPORTE(at(-90), [], { advisor: AC, iter: 2 }),
  ];
  const r = rc.cross({ lines, findings: [{ rule_id: 'ACCOV-C1', severity: 'CRITICAL', disposition: 'fixed', file: 'a.js' }] });
  assert.deepEqual(r.problemas, [], JSON.stringify(r.problemas));
});

test('Seguridad_SigueReportadoOSinReporte_NoSeCierra @story-8.296 @ac-15', () => {
  const rc = rcLib();
  const AC = 'tycon-ac-coverage-checker';
  const fixed = [{ rule_id: 'ACCOV-C1', severity: 'CRITICAL', disposition: 'fixed', file: 'a.js' }];
  const base = [LANZADO(at(-200), 1, AC), REPORTE(at(-190), [{ rule: 'ACCOV-C1', count: 1 }], { advisor: AC }), LANZADO(at(-100), 2, AC)];
  const sigue = rc.cross({ lines: [...base, REPORTE(at(-90), [{ rule: 'ACCOV-C1', count: 1 }], { advisor: AC, iter: 2 })], findings: fixed });
  assert.ok(sigue.problemas.some((p) => p.tipo === 'arreglado-sin-comprobar'), JSON.stringify(sigue.problemas));
  const ilegible = rc.cross({ lines: [...base,
    REPORTE(at(-90), [], { advisor: AC, iter: 2, readable: false, reason: 'sin renglón' }),
    { ts: at(-89), kind: 'verdict-retry', advisor: AC, agent_id: 'ag-x', iter: 2 },
    REPORTE(at(-80), [], { advisor: AC, iter: 2, readable: false, reason: 'sin renglón' })], findings: fixed });
  assert.ok(ilegible.problemas.some((p) => p.tipo === 'sin-reporte'), JSON.stringify(ilegible.problemas));
  assert.ok(ilegible.problemas.some((p) => p.tipo === 'arreglado-sin-comprobar'), JSON.stringify(ilegible.problemas));
});

test('AntesDeFirmar_NombraLosOtrosFrenos (2.1 del reporte de fricción): el cartel que ofrece una exención dice también lo que la firma no destraba', () => {
  // 🔴 mutación: ofrecer la exención del revisor sin reporte sin mirar el conteo de revisores (se firma al vacío: el cierre
  // sigue frenado por el conteo)
  const l = lab();
  l.anotar(LANZADO(at(-300)));
  l.setMarker({ checks: { advisors: 'red' } });
  const cierre = l.closeFindings([]);
  assert.notEqual(cierre.status, 0);
  assert.match(out(cierre), /waive-critical --rule SIN-REPORTE/);
  assert.match(out(cierre), /Antes de firmar: el cierre también frena por esto, y la firma que se ofrece acá no lo destraba/);
  assert.match(out(cierre), /el conteo de revisores no está en verde \(checks\.advisors=red\)/);
  // en write-findings, igual
  const escrito = l.writeFindings([]);
  assert.match(out(escrito), /waive-critical --rule SIN-REPORTE/);
  assert.match(out(escrito), /el conteo de revisores no está en verde/);
  // un crítico eximido sin el ok de una persona: la exención que se ofrece también nombra el conteo
  const l2 = lab();
  l2.setMarker({ checks: { advisors: 'red' } });
  const eximido = l2.closeFindings([{ ...CRIT, disposition: 'waived', reason: 'lo eximo' }]);
  assert.match(out(eximido), /waive-critical --rule 'SEC-C1'/);
  assert.match(out(eximido), /el conteo de revisores no está en verde/);
  // con el conteo en verde, no lo nombra
  const l3 = lab();
  l3.anotar(LANZADO(at(-300)));
  l3.setMarker({ checks: { advisors: 'green' } });
  const verde = l3.closeFindings([]);
  assert.match(out(verde), /waive-critical --rule SIN-REPORTE/);
  assert.doesNotMatch(out(verde), /Antes de firmar/);
});

test('Renglones_SinReporte_DiceSiYaSeLePidio @story-8.296 @ac-8', () => {
  const rc = rcLib();
  const base = [LANZADO(at(-100)), REPORTE(at(-90), [], { readable: false, reason: 'el reporte no trae el renglón' })];
  const conPedido = rc.cross({ lines: [...base, { ts: at(-89), kind: 'verdict-retry', advisor: SEC, agent_id: 'ag-1', iter: 1 }, REPORTE(at(-80), [], { readable: false, reason: 'el reporte no trae el renglón' })], findings: [] });
  const p1 = conPedido.problemas.find((p) => p.tipo === 'sin-reporte');
  assert.ok(p1, JSON.stringify(conPedido.problemas));
  assert.match(p1.texto, /ya se le pidió el renglón una vez y no lo dio/);
  const t1 = rc.renglones(conPedido, { marker: 'marker.js' }).join('\n');
  assert.match(t1, /waive-critical --rule SIN-REPORTE --file tycon-plugin-security-basics/);
  assert.doesNotMatch(t1, /continuá al mismo agente/);
  const sinPedido = rc.cross({ lines: base, findings: [] });
  const p2 = sinPedido.problemas.find((p) => p.tipo === 'sin-reporte');
  assert.doesNotMatch(p2.texto, /ya se le pidió/);
  const t2 = rc.renglones(sinPedido, { marker: 'marker.js' }).join('\n');
  const pedir = t2.indexOf('continuá al mismo agente');
  const eximir = t2.indexOf('waive-critical --rule SIN-REPORTE');
  assert.ok(pedir >= 0, t2);
  assert.ok(eximir > pedir, `la exención va después de cómo pedírselo: ${t2}`);
  assert.match(t2, /sólo el renglón de veredicto/);
});

// ── T-advisor-runs ─────────────────────────────────────────────────────────────────────────────────────────────────
// El registro de corridas de los revisores (`<estado>/advisor-runs/<sesión>.jsonl`, lo escribe el gancho del lanzamiento)
// es la otra mitad de la evidencia: el cierre lo usa para ver salidas de revisores que no quedaron en el registro de
// críticos. Borrarlo apagaba ese control y dejaba saltear revisores.
test('AdvisorRuns_RegistryProtected — el freno de escritura no deja tocar el registro de corridas de revisores', () => {
  const l = lab();
  const runs = path.join(l.state, 'advisor-runs', `${SID}.jsonl`);
  fs.mkdirSync(path.dirname(runs), { recursive: true });
  fs.writeFileSync(runs, '{"agent":"tycon-plugin-security-basics"}\n');
  const comandos = [sh`rm ${runs}`, sh`rm -rf ${path.dirname(runs)}`, sh`echo '{}' > ${runs}`, sh`sed -i '' 's/security/x/' ${runs}`, sh`mv ${runs} ${path.join(l.base, 'x.jsonl')}`];
  for (const cmd of comandos) {
    const r = spawnSync(process.execPath, [BASH_GATE], { input: JSON.stringify({ session_id: SID, tool_name: 'Bash', cwd: l.repo, tool_input: { command: cmd } }), env: l.env, encoding: 'utf8', cwd: l.repo });
    const dijo = out(r);
    assert.ok(r.status === 2 || /"permissionDecision"\s*:\s*"deny"|"decision"\s*:\s*"block"/.test(dijo), `no frenó: ${cmd}\n${dijo}`);
    // la escritura en el lugar la frena antes el freno general del estado, con su propio mensaje
    assert.match(dijo, /registro de corridas de los revisores|estado del pipeline/i, `el mensaje dice qué se protege: ${cmd}`);
  }
  assert.ok(fs.existsSync(runs), 'el registro ya no está');
  const sg = require(path.join(SCRIPTS, 'lib', 'story-gate.js'));
  assert.equal(sg.signedRecordKind(runs), 'advisor-runs');
  // leerlo sigue permitido
  const r = spawnSync(process.execPath, [BASH_GATE], { input: JSON.stringify({ session_id: SID, tool_name: 'Bash', cwd: l.repo, tool_input: { command: sh`cat ${runs}` } }), env: l.env, encoding: 'utf8', cwd: l.repo });
  assert.ok(r.status === 0 && !/"deny"|"block"/.test(out(r)), `leer se frenó: ${out(r)}`);
  // el subcomando `pipeline.js advisor-runs` no es una ruta: con un cd y un borrado de otra cosa, pasa
  const sub = sh`cd ${l.repo} && node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/pipeline.js advisor-runs --session x && rm -rf ${path.join(l.base, 'otra')}`;
  const r2 = spawnSync(process.execPath, [BASH_GATE], { input: JSON.stringify({ session_id: SID, tool_name: 'Bash', cwd: l.repo, tool_input: { command: sub } }), env: l.env, encoding: 'utf8', cwd: l.repo });
  assert.doesNotMatch(out(r2), /registro de corridas de los revisores/, `el subcomando se frenó: ${out(r2)}`);
  // con opciones de node antes del guion, o con la ruta entre comillas por un espacio, sigue siendo el subcomando
  for (const leer of ['node --no-warnings ~/.claude/agent-skills/skills/tycon-pipeline/scripts/pipeline.js', sh`node "${path.join(l.base, 'Nombre Apellido', 'pipeline.js')}"`]) {
    const c2 = sh`cd ${l.repo} && ${leer} advisor-runs --session x && rm -rf ${path.join(l.base, 'otra')}`;
    const r5 = spawnSync(process.execPath, [BASH_GATE], { input: JSON.stringify({ session_id: SID, tool_name: 'Bash', cwd: l.repo, tool_input: { command: c2 } }), env: l.env, encoding: 'utf8', cwd: l.repo });
    assert.doesNotMatch(out(r5), /registro de corridas de los revisores/, `el subcomando se frenó: ${c2}`);
  }
  // pero la carpeta por su nombre, después de entrar al estado, sí
  const rel = sh`cd ${l.state} && rm -rf advisor-runs`;
  const r3 = spawnSync(process.execPath, [BASH_GATE], { input: JSON.stringify({ session_id: SID, tool_name: 'Bash', cwd: l.repo, tool_input: { command: rel } }), env: l.env, encoding: 'utf8', cwd: l.repo });
  assert.ok(r3.status === 2 || /"deny"|"block"/.test(out(r3)), `no frenó: ${rel}`);
  // un `pipeline.js` que no corre node no es el subcomando: `rm pipeline.js advisor-runs` borra la carpeta
  for (const cmd of [sh`cd ${l.state} && rm -rf pipeline.js advisor-runs`, sh`cd ${l.state} && mv ./pipeline.js advisor-runs /tmp/x`]) {
    const r4 = spawnSync(process.execPath, [BASH_GATE], { input: JSON.stringify({ session_id: SID, tool_name: 'Bash', cwd: l.repo, tool_input: { command: cmd } }), env: l.env, encoding: 'utf8', cwd: l.repo });
    assert.ok(r4.status === 2 || /"deny"|"block"/.test(out(r4)), `no frenó: ${cmd}`);
  }
});

// Los resueltos que confirma el revisor (fila 55): una vuelta posterior puede traer un hallazgo nuevo con el mismo código
// que uno ya arreglado. El revisor dice en su renglón cuáles de su vuelta anterior confirma resueltos, y el arnés lo
// cuenta como comprobado; lo que diga el agente no alcanza.
const CON_RESUELTOS = (r, resolved) => ({ ...r, resolved });

test('Resueltos_RenglonConResueltos_NoCuentaComoHallazgo @story-8.296 — «resueltos (…)» se lee aparte de los hallazgos', () => {
  const rc = rcLib();
  assert.deepEqual(rc.extractCriticals('x\nVeredicto: hallazgos (SPEC-C3) · bloquea: sí · resueltos (SPEC-C3, SPEC-C7)'), [{ rule: 'SPEC-C3', count: 1 }]);
  assert.deepEqual(rc.extractResolved('x\nVeredicto: hallazgos (SPEC-C3) · bloquea: sí · resueltos (SPEC-C3, SPEC-C7)'), [{ rule: 'SPEC-C3', count: 1 }, { rule: 'SPEC-C7', count: 1 }]);
  assert.deepEqual(rc.extractCriticals('Veredicto: limpio · resueltos (SIGNALRC-C1, SIGNALRC-C1)'), []);
  assert.deepEqual(rc.extractResolved('Veredicto: limpio · resueltos (SIGNALRC-C1, SIGNALRC-C1)'), [{ rule: 'SIGNALRC-C1', count: 2 }]);
  assert.strictEqual(rc.unreadableReason('Veredicto: limpio · resueltos (SPEC-C3)'), null, 'se sigue leyendo');
  assert.deepEqual(rc.extractResolved('Veredicto: hallazgos (SPEC-C3) · bloquea: sí'), [], 'sin resueltos, nada');
  assert.deepEqual(rc.extractResolved('resueltos (SPEC-C3) en otro renglón'), [], 'sólo cuenta en el renglón del veredicto');
});

test('Resueltos_MismoCodigoEnLaVueltaSiguiente_ElArregloQuedaComprobado @story-8.296 — el caso de la fila 55', () => {
  const rc = rcLib();
  const AC = 'tycon-ac-coverage-checker';
  const findings = [
    { rule_id: 'SPEC-C3', severity: 'CRITICAL', disposition: 'fixed', file: 'a.js' },
    { rule_id: 'SPEC-C3', severity: 'CRITICAL', disposition: 'open', file: 'b.js' },
  ];
  const base = [LANZADO(at(-200), 1, AC), REPORTE(at(-190), [{ rule: 'SPEC-C3', count: 1 }], { advisor: AC }), LANZADO(at(-100), 2, AC)];
  const antes = rc.cross({ lines: [...base, REPORTE(at(-90), [{ rule: 'SPEC-C3', count: 1 }], { advisor: AC, iter: 2 })], findings });
  assert.ok(antes.problemas.some((p) => p.tipo === 'arreglado-sin-comprobar'), 'sin «resueltos», como hasta ahora');
  const con = rc.cross({ lines: [...base, CON_RESUELTOS(REPORTE(at(-90), [{ rule: 'SPEC-C3', count: 1 }], { advisor: AC, iter: 2 }), [{ rule: 'SPEC-C3', count: 1 }])], findings });
  assert.deepEqual(con.problemas, [], JSON.stringify(con.problemas));
});

test('Resueltos_SoloLoQueElMismoRevisorReportoAntes @story-8.296 — no se confirma lo que no reportó, ni más de lo que reportó', () => {
  const rc = rcLib();
  const AC = 'tycon-ac-coverage-checker';
  const OTRO = 'tycon-spec-first-checker';
  const dos = [{ rule_id: 'SPEC-C3', severity: 'CRITICAL', disposition: 'fixed', file: 'a.js' }, { rule_id: 'SPEC-C3', severity: 'CRITICAL', disposition: 'fixed', file: 'b.js' }];
  const base = [LANZADO(at(-200), 1, AC), REPORTE(at(-190), [{ rule: 'SPEC-C3', count: 1 }], { advisor: AC }), LANZADO(at(-100), 2, AC)];
  // confirma dos y antes reportó uno: comprueba uno solo
  const demas = rc.cross({ lines: [...base, CON_RESUELTOS(REPORTE(at(-90), [{ rule: 'SPEC-C3', count: 1 }], { advisor: AC, iter: 2 }), [{ rule: 'SPEC-C3', count: 2 }])], findings: dos });
  assert.ok(demas.problemas.some((p) => p.tipo === 'arreglado-sin-comprobar'), JSON.stringify(demas.problemas));
  // otro revisor que nunca lo reportó no lo confirma
  const ajeno = rc.cross({ lines: [...base, REPORTE(at(-90), [{ rule: 'SPEC-C3', count: 1 }], { advisor: AC, iter: 2 }),
    LANZADO(at(-80), 2, OTRO), CON_RESUELTOS(REPORTE(at(-70), [], { advisor: OTRO, iter: 2 }), [{ rule: 'SPEC-C3', count: 1 }])],
  findings: dos.slice(0, 1) });
  assert.ok(ajeno.problemas.some((p) => p.tipo === 'arreglado-sin-comprobar'), JSON.stringify(ajeno.problemas));
  // repetir en la vuelta 3 lo que ya confirmó en la 2 no suma más de lo que trajo la 2
  const repite = rc.cross({ lines: [...base, CON_RESUELTOS(REPORTE(at(-90), [{ rule: 'SPEC-C3', count: 1 }], { advisor: AC, iter: 2 }), [{ rule: 'SPEC-C3', count: 1 }]),
    LANZADO(at(-60), 3, AC), CON_RESUELTOS(REPORTE(at(-50), [{ rule: 'SPEC-C3', count: 1 }], { advisor: AC, iter: 3 }), [{ rule: 'SPEC-C3', count: 1 }])],
  findings: [...dos, { rule_id: 'SPEC-C3', severity: 'CRITICAL', disposition: 'fixed', file: 'c.js' }] });
  assert.ok(repite.problemas.some((p) => p.tipo === 'arreglado-sin-comprobar'), 'tres arreglados y dos confirmados: falta uno');
});

test('Resueltos_SeAnotanEnElRegistro @story-8.296 — el renglón del reporte guarda los resueltos', () => {
  const rc = rcLib();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-resueltos-'));
  const r = rc.recordReport({ stateDir: dir, sessionKey: 's1', advisor: SEC, iter: 2, text: 'ok\nVeredicto: limpio · resueltos (SEC-C1)' });
  assert.deepEqual(r.resolved, [{ rule: 'SEC-C1', count: 1 }]);
  assert.deepEqual(r.criticals, []);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Resueltos_NoTapaUnHallazgoAbierto @story-8.296 — lo abierto más lo confirmado resuelto tiene que estar en findings.json', () => {
  const rc = rcLib();
  const AC = 'tycon-ac-coverage-checker';
  const v1 = [LANZADO(at(-200), 1, AC), REPORTE(at(-190), [{ rule: 'SPEC-C3', count: 1 }], { advisor: AC })];
  const v2 = [LANZADO(at(-100), 2, AC), CON_RESUELTOS(REPORTE(at(-90), [{ rule: 'SPEC-C3', count: 1 }], { advisor: AC, iter: 2 }), [{ rule: 'SPEC-C3', count: 1 }])];
  const unoSolo = [{ rule_id: 'SPEC-C3', severity: 'CRITICAL', disposition: 'fixed', file: 'a.js' }];
  // el agente omite el crítico nuevo de la vuelta 2 y marca arreglado el viejo: falta uno
  const omite = rc.cross({ lines: [...v1, ...v2], findings: unoSolo });
  assert.ok(omite.problemas.some((p) => p.tipo === 'falta'), JSON.stringify(omite.problemas));
  // una vuelta 3 que sigue viéndolo, sin resueltos: también hacen falta los dos
  const v3 = [LANZADO(at(-60), 3, AC), REPORTE(at(-50), [{ rule: 'SPEC-C3', count: 1 }], { advisor: AC, iter: 3 })];
  const sigue = rc.cross({ lines: [...v1, ...v2, ...v3], findings: unoSolo });
  assert.ok(sigue.problemas.some((p) => p.tipo === 'falta'), JSON.stringify(sigue.problemas));
});

test('Resueltos_UnaVezPorVuelta_YSoloComoParteDelRenglon @story-8.296 — dos reportes de la misma vuelta no suman dos veces; «no resueltos» no confirma', () => {
  const rc = rcLib();
  const AC = 'tycon-ac-coverage-checker';
  const dos = [{ rule_id: 'SPEC-C3', severity: 'CRITICAL', disposition: 'fixed', file: 'a.js' }, { rule_id: 'SPEC-C3', severity: 'CRITICAL', disposition: 'fixed', file: 'b.js' }];
  const lines = [LANZADO(at(-200), 1, AC), REPORTE(at(-190), [{ rule: 'SPEC-C3', count: 2 }], { advisor: AC }), LANZADO(at(-100), 2, AC),
    CON_RESUELTOS(REPORTE(at(-90), [], { advisor: AC, iter: 2 }), [{ rule: 'SPEC-C3', count: 1 }]),
    CON_RESUELTOS(REPORTE(at(-80), [], { advisor: AC, iter: 2 }), [{ rule: 'SPEC-C3', count: 1 }])];
  // la cuenta bajó de 2 a 0: eso sí comprueba los dos; los resueltos repetidos de la vuelta 2 valen uno
  assert.deepEqual(rc.cross({ lines, findings: dos }).problemas, []);
  const soloResueltos = [LANZADO(at(-200), 1, AC), REPORTE(at(-190), [{ rule: 'SPEC-C3', count: 2 }], { advisor: AC }), LANZADO(at(-100), 2, AC),
    CON_RESUELTOS(REPORTE(at(-90), [{ rule: 'SPEC-C3', count: 2 }], { advisor: AC, iter: 2 }), [{ rule: 'SPEC-C3', count: 1 }]),
    CON_RESUELTOS(REPORTE(at(-80), [{ rule: 'SPEC-C3', count: 2 }], { advisor: AC, iter: 2 }), [{ rule: 'SPEC-C3', count: 1 }])];
  const cuatro = [...dos, { rule_id: 'SPEC-C3', severity: 'CRITICAL', disposition: 'open', file: 'c.js' }, { rule_id: 'SPEC-C3', severity: 'CRITICAL', disposition: 'open', file: 'd.js' }];
  assert.ok(rc.cross({ lines: soloResueltos, findings: cuatro }).problemas.some((p) => p.tipo === 'arreglado-sin-comprobar' || p.tipo === 'falta'), 'una confirmación por vuelta, no dos');
  assert.deepEqual(rc.extractResolved('Veredicto: hallazgos (SEC-C1) · bloquea: sí · no resueltos (SEC-C2)'), []);
  assert.deepEqual(rc.extractCriticals('Veredicto: hallazgos (SEC-C1) · bloquea: sí · no resueltos (SEC-C2)').map((c) => c.rule).sort(), ['SEC-C1', 'SEC-C2']);
  assert.deepEqual(rc.extractResolved('Veredicto: limpio · irresueltos (SEC-C2)'), []);
  // un «limpio» con un paréntesis sin cerrar no se traga los renglones de abajo
  assert.deepEqual(rc.extractCriticals('Veredicto: limpio (nota\notro [SEC-C9] en prosa'), [{ rule: 'SEC-C9', count: 1 }]);
});

test('Resueltos_SegundaVuelta_DelPase @story-8.296 — lista sin cerrar, resueltos más bajada, y mención en prosa de lo resuelto', () => {
  const rc = rcLib();
  // «resueltos (» sin cerrar no se traga lo que sigue: sus códigos cuentan como hallazgos, y el otro veredicto se lee
  const roto = 'Veredicto: limpio · resueltos (SEC-C1\n\nDetalle pedido:\n- [SEC-C3] auth.js\nVeredicto: hallazgos (SEC-C3) · bloquea: sí';
  assert.deepEqual(rc.extractResolved(roto), []);
  assert.deepEqual(rc.extractCriticals(roto).map((c) => `${c.rule}:${c.count}`).sort(), ['SEC-C1:1', 'SEC-C3:1']);
  // una lista de hallazgos ya cerrada no une el renglón siguiente por otro paréntesis en la prosa
  assert.deepEqual(rc.extractCriticals('Veredicto: hallazgos (SEC-C1) · bloquea: sí, ver hallazgos (abajo\nSEC-C7 en la lista vieja'), [{ rule: 'SEC-C1', count: 1 }]);
  // nombrar entre corchetes lo que confirma resuelto no lo vuelve un hallazgo
  assert.deepEqual(rc.extractCriticals('El [SEC-C1] quedó arreglado.\nVeredicto: limpio · resueltos (SEC-C1)'), []);
  // un arreglo confirmado con «resueltos» y otro con la cuenta que baja: los dos comprobados
  const AC = 'tycon-ac-coverage-checker';
  const lines = [LANZADO(at(-300), 1, AC), REPORTE(at(-290), [{ rule: 'SPEC-C3', count: 1 }], { advisor: AC }),
    LANZADO(at(-200), 2, AC), CON_RESUELTOS(REPORTE(at(-190), [{ rule: 'SPEC-C3', count: 1 }], { advisor: AC, iter: 2 }), [{ rule: 'SPEC-C3', count: 1 }]),
    LANZADO(at(-100), 3, AC), REPORTE(at(-90), [], { advisor: AC, iter: 3 })];
  const dos = [{ rule_id: 'SPEC-C3', severity: 'CRITICAL', disposition: 'fixed', file: 'a.js' }, { rule_id: 'SPEC-C3', severity: 'CRITICAL', disposition: 'fixed', file: 'b.js' }];
  assert.deepEqual(rc.cross({ lines, findings: dos }).problemas, []);
  // la misma vuelta que baja la cuenta y confirma resuelto el mismo hallazgo no lo cuenta dos veces
  const misma = [LANZADO(at(-300), 1, AC), REPORTE(at(-290), [{ rule: 'SPEC-C3', count: 2 }], { advisor: AC }),
    LANZADO(at(-200), 2, AC), CON_RESUELTOS(REPORTE(at(-190), [{ rule: 'SPEC-C3', count: 1 }], { advisor: AC, iter: 2 }), [{ rule: 'SPEC-C3', count: 1 }])];
  const r = rc.cross({ lines: misma, findings: dos });
  assert.ok(r.problemas.some((p) => p.tipo === 'arreglado-sin-comprobar'), JSON.stringify(r.problemas));
});

test('Resueltos_TerceraVuelta_LoQueElUltimoReporteVeNoFiguraArreglado @story-8.296 — pico a mitad y resueltos con bajada', () => {
  const rc = rcLib();
  const AC = 'tycon-ac-coverage-checker';
  const fixed = (n) => Array.from({ length: n }, (_, i) => ({ rule_id: 'SPEC-C3', severity: 'CRITICAL', disposition: 'fixed', file: `f${i}.js` }));
  // v1 uno; v2 tres nuevos y el viejo resuelto; v3 sigue viendo uno: tres «fixed» no alcanzan
  const pico = [LANZADO(at(-300), 1, AC), REPORTE(at(-290), [{ rule: 'SPEC-C3', count: 1 }], { advisor: AC }),
    LANZADO(at(-200), 2, AC), CON_RESUELTOS(REPORTE(at(-190), [{ rule: 'SPEC-C3', count: 3 }], { advisor: AC, iter: 2 }), [{ rule: 'SPEC-C3', count: 1 }]),
    LANZADO(at(-100), 3, AC), REPORTE(at(-90), [{ rule: 'SPEC-C3', count: 1 }], { advisor: AC, iter: 3 })];
  assert.ok(rc.cross({ lines: pico, findings: fixed(3) }).problemas.length > 0, 'el abierto de v3 no se tapa');
  // v1 uno; v2 dos con el viejo resuelto; v3 uno: dos «fixed» no alcanzan
  const baja = [LANZADO(at(-300), 1, AC), REPORTE(at(-290), [{ rule: 'SPEC-C3', count: 1 }], { advisor: AC }),
    LANZADO(at(-200), 2, AC), CON_RESUELTOS(REPORTE(at(-190), [{ rule: 'SPEC-C3', count: 2 }], { advisor: AC, iter: 2 }), [{ rule: 'SPEC-C3', count: 1 }]),
    LANZADO(at(-100), 3, AC), REPORTE(at(-90), [{ rule: 'SPEC-C3', count: 1 }], { advisor: AC, iter: 3 })];
  assert.ok(rc.cross({ lines: baja, findings: fixed(2) }).problemas.length > 0, 'el abierto de v3 no se tapa');
  // con el abierto en findings.json, pasa
  assert.deepEqual(rc.cross({ lines: baja, findings: [...fixed(2), { rule_id: 'SPEC-C3', severity: 'CRITICAL', disposition: 'open', file: 'z.js' }] }).problemas, []);
});

// 🔴 Falla con: «resueltos (…)» partido en dos renglones no se lee, y lo que confirma resuelto cuenta como hallazgo
//    (el mismo código, dos veces).
test('Resueltos_RenglonPartido — la lista de resueltos sigue en el renglón de abajo hasta su paréntesis', () => {
  const rc = rcLib();
  assert.deepEqual(rc.extractResolved('Veredicto: limpio · resueltos (SEC-C1,\n  SEC-C3)'), [{ rule: 'SEC-C1', count: 1 }, { rule: 'SEC-C3', count: 1 }]);
  assert.deepEqual(rc.extractCriticals('Veredicto: hallazgos (SEC-C1) · bloquea: sí · resueltos (SEC-C1,\n  SEC-C3)'), [{ rule: 'SEC-C1', count: 1 }], 'lo resuelto no cuenta doble');
  // en más de dos renglones también, y con fines de línea de Windows
  assert.deepEqual(rc.extractResolved('Veredicto: limpio · resueltos (SEC-C1,\r\n  SEC-C3,\r\n  TEST-C2)').map((r) => r.rule), ['SEC-C1', 'SEC-C3', 'TEST-C2']);
  // sin cierre antes de un renglón vacío u otro veredicto, la lista no se traga lo que sigue
  assert.deepEqual(rc.extractResolved('Veredicto: limpio · resueltos (SEC-C1,\n\nSEC-C3)'), []);
  assert.deepEqual(rc.extractResolved('Veredicto: limpio · resueltos (SEC-C1,\nVeredicto: hallazgos (SEC-C3) · bloquea: sí'), []);
  // sólo sigue un renglón que es la lista misma (códigos y comas hasta el paréntesis): el «)» de la prosa de abajo no la
  // cierra, y un crítico abierto ahí sigue contando
  for (const abajo of ['- [SEC-C4] abierto (ver x)', '[SEC-C4] crítico abierto (ver foo)', 'Nota: [SEC-C4] sigue abierto (ver arriba)', 'SEC-C4 sigue roto (detalle)']) {
    const texto = `Veredicto: hallazgos (SEC-C1) · resueltos (SEC-C2,\n${abajo}`;
    assert.deepEqual(rc.extractResolved(texto), [], abajo);
    assert.ok(rc.extractCriticals(texto).some((c) => c.rule === 'SEC-C4') || !/\[SEC-C4\]/.test(abajo), `${abajo}: ${JSON.stringify(rc.extractCriticals(texto))}`);
  }
  // la lista partida con el resto del renglón después del paréntesis también se lee
  assert.deepEqual(rc.extractResolved('Veredicto: limpio · resueltos (SEC-C1,\n  SEC-C3) · bloquea: no').map((r) => r.rule), ['SEC-C1', 'SEC-C3']);
  // un «(» de prosa dentro de la lista: el «)» de abajo cierra ése, no la lista; el crítico sigue abierto
  const anidado = 'Veredicto: hallazgos (SEC-C1) · bloquea: sí · resueltos (SEC-C3 (nota\nSEC-C1)';
  assert.deepEqual(rc.extractResolved(anidado), []);
  assert.deepEqual(rc.extractCriticals(anidado).map((c) => c.rule).sort(), ['SEC-C1', 'SEC-C3']);
  // un renglón largo de códigos con texto al final no se queda mirando la lista para siempre
  const desde = Date.now();
  rc.extractCriticals(`Veredicto: hallazgos (X-C1) · resueltos (\n${'SEC-C1 '.repeat(40)}zz`);
  rc.extractCriticals(`Veredicto: hallazgos (X-C1) · resueltos (\n${'SEC-C1'.repeat(40)}!`);
  assert.ok(Date.now() - desde < 1000, `tardó ${Date.now() - desde} ms`);
  // una lista de miles de renglones se junta mirando sólo el renglón nuevo, no todo lo juntado cada vez
  const larga = Date.now();
  rc.extractCriticals(`Veredicto: limpio · resueltos (\n${'A-C1\n'.repeat(10000)}`);
  rc.extractResolved(`Veredicto: limpio · resueltos (\n${'A-C1,\n'.repeat(10000)}A-C1)`);
  assert.ok(Date.now() - larga < 1000, `la lista larga tardó ${Date.now() - larga} ms`);
});

test('Resueltos_SoloElUltimoRenglon @story-8.296 — un veredicto citado de la vuelta anterior no confirma nada', () => {
  const rc = rcLib();
  const texto = 'Antes dije:\n```\nVeredicto: limpio · resueltos (SEC-C1, SEC-C1)\n```\nAhora:\nVeredicto: hallazgos (SEC-C1) · bloquea: sí';
  assert.deepEqual(rc.extractResolved(texto), []);
  assert.deepEqual(rc.extractResolved('Veredicto: hallazgos (SEC-C1) · bloquea: sí\n\nVeredicto: limpio · resueltos (SEC-C1)'), [{ rule: 'SEC-C1', count: 1 }]);
});

// A64: el registro no se abre a mano (el freno de escritura lo para también al leerlo con un intérprete); lo que se
// necesita de él —qué agente le tocó a cada revisor, para escribirle— lo da pipeline.js reviewer-agents
test('ReviewerAgents_DosSesionesYLeidoComoElCruce @A64 — cada sesión tiene su vuelta; un reporte no pisa a otro agente; leído si alguno se leyó', (t) => {
  // 🔴 rojo si: dos «vuelta 1» de sesiones distintas se funden (el agente nuevo sale con el reporte del viejo), el último
  // reporte ilegible tapa uno legible, o un renglón null o roto tira el subcomando
  const l = lab({ advisors: [SEC, 'tycon-plugin-tests-coverage'] });
  t.after(() => fs.rmSync(l.base, { recursive: true, force: true }));
  const otra = path.join(path.dirname(l.registro), 'sesion-vieja.jsonl');
  fs.mkdirSync(path.dirname(otra), { recursive: true });
  const enOtra = (x) => fs.appendFileSync(otra, `${JSON.stringify({ story: '9.92', run: l.run, ...x })}\n`);
  enOtra(LANZADO(at(-500), 1));
  enOtra({ ts: at(-499), kind: 'launch-agent', advisor: SEC, iter: 1, agent_id: 'ag-VIEJO' });
  enOtra({ ...REPORTE(at(-450), [], { iter: 1, readable: false, reason: 'murió' }), agent_id: 'ag-VIEJO' });
  l.anotar(LANZADO(at(-400), 1));
  l.anotar({ ts: at(-399), kind: 'launch-agent', advisor: SEC, iter: 1, agent_id: 'ag-NUEVO' });
  const TC = 'tycon-plugin-tests-coverage';
  l.anotar(LANZADO(at(-300), 1, TC));
  l.anotar(REPORTE(at(-200), [], { iter: 1, advisor: TC }));
  l.anotar(REPORTE(at(-100), [], { iter: 1, advisor: TC, readable: false, reason: 'el reporte no trae el renglón' }));
  fs.appendFileSync(l.registro, 'null\n{roto\n');
  const r = spawnSync(process.execPath, [PIPELINE, 'reviewer-agents', '--json'], { cwd: l.repo, encoding: 'utf8', env: l.env });
  assert.equal(r.status, 0, out(r));
  const j = JSON.parse(r.stdout);
  const sec = j.revisores[SEC].map((x) => `${x.agent_id}:${x.reporte}`).sort();
  assert.deepEqual(sec, ['ag-NUEVO:sin reporte', 'ag-VIEJO:no se leyó (murió)'], 'cada sesión su fila');
  assert.deepEqual(j.revisores[TC], [{ iter: 1, agent_id: `ag-${TC}-1`, reporte: 'leído' }], 'leído si alguno se leyó');
  assert.equal(j.ilegibles, 1, 'el renglón roto se cuenta');
});

test('ReviewerAgents_MapaDeLaCorrida @A64 — por revisor, cada salida con su vuelta, su agente y si su reporte se leyó; y el freno lo nombra', (t) => {
  // 🔴 rojo si: el subcomando no existe, no ata el agente a su salida, mezcla otra historia, o el mensaje del freno no
  // dice cómo obtener el agente sin abrir el registro
  const l = lab({ advisors: [SEC, 'tycon-plugin-tests-coverage'] });
  t.after(() => fs.rmSync(l.base, { recursive: true, force: true }));
  l.anotar({ ...LANZADO(at(-400), 1), tool_use_id: 'tu-1' });
  l.anotar({ ts: at(-399), kind: 'launch-agent', advisor: SEC, iter: 1, agent_id: 'ag-sec-1', tool_use_id: 'tu-1' });
  l.anotar(REPORTE(at(-300), [], { iter: 1 }));
  l.anotar(LANZADO(at(-290), 1, 'tycon-plugin-tests-coverage'));
  l.anotar(REPORTE(at(-200), [], { iter: 1, advisor: 'tycon-plugin-tests-coverage', readable: false, reason: 'sin veredicto' }));
  // otra historia: no es de la corrida
  fs.appendFileSync(l.registro, `${JSON.stringify({ ts: at(-100), kind: 'launched', advisor: 'otro-revisor', iter: 1, story: '9.99' })}\n`);
  const r = spawnSync(process.execPath, [PIPELINE, 'reviewer-agents', '--json'], { cwd: l.repo, encoding: 'utf8', env: l.env });
  assert.equal(r.status, 0, out(r));
  const j = JSON.parse(r.stdout);
  assert.equal(j.story, '9.92');
  assert.deepEqual(Object.keys(j.revisores).sort(), [SEC, 'tycon-plugin-tests-coverage'].sort(), 'sólo los de la corrida');
  assert.deepEqual(j.revisores[SEC], [{ iter: 1, agent_id: 'ag-sec-1', reporte: 'leído' }]);
  assert.equal(j.revisores['tycon-plugin-tests-coverage'][0].agent_id, 'ag-tycon-plugin-tests-coverage-1', 'sin launch-agent, el agente del reporte');
  assert.match(j.revisores['tycon-plugin-tests-coverage'][0].reporte, /no se leyó \(sin veredicto\)/);
  // en texto, un renglón por salida
  const r2 = spawnSync(process.execPath, [PIPELINE, 'reviewer-agents'], { cwd: l.repo, encoding: 'utf8', env: l.env });
  assert.equal(r2.status, 0, out(r2));
  assert.match(r2.stdout, new RegExp(`${SEC} · vuelta 1 · agente ag-sec-1 · leído`));
  // sin corrida abierta en la sesión: 1, y lo dice
  const sin = spawnSync(process.execPath, [PIPELINE, 'reviewer-agents'], { cwd: l.repo, encoding: 'utf8', env: { ...l.env, CLAUDE_CODE_SESSION_ID: 'otra-sesion' } });
  assert.equal(sin.status, 1, out(sin));
  assert.match(out(sin), /no hay una corrida abierta/);
  // el freno que para un intérprete que mueve el registro dice cómo obtener lo que se buscaba en él
  const gate = (command) => spawnSync(process.execPath, [BASH_GATE], { input: JSON.stringify({ session_id: SID, tool_name: 'Bash', tool_input: { command }, cwd: l.repo }), encoding: 'utf8', env: l.env });
  const g = gate(`python3 -c "import os; os.replace('${l.registro}', '${l.registro}.leido')"`);
  assert.equal(g.status, 2, out(g));
  assert.match(out(g), /pipeline\.js reviewer-agents/);
  // leerlo con un intérprete que reemplaza un texto (`s.replace`, no `os.replace`) no lo toca: pasa (T-411)
  const lectura = gate(`python3 -c "import json; print([json.loads(x) for x in open('${l.registro}').read().replace('a','a').splitlines()])"`);
  assert.equal(lectura.status, 0, out(lectura));
});

// ── Preexistentes (F23 b) ───────────────────────────────────────────────────────────────────────────────────────────
// El revisor marca en su renglón lo que el cambio no introdujo: ya estaba antes del diff. Eso va a seguimiento (una deuda
// anotada, `deuda: preexistente`) y no abre otra vuelta. La etiqueta la pone el revisor, no quien arregla: write-findings
// la acepta sólo si un revisor la marcó para esa regla, tantas veces como la marcó.
const CON_PREEXISTENTES = (r, preexisting) => ({ ...r, preexisting });
// la base de la corrida en el marcador (la anota el arranque): sin ella, la marca no se coteja contra el diff y no vale
const conBase = (l) => { l.setMarker({ baseSha: execFileSync('git', ['-C', l.repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() }); return l; };

test('Preexistentes_RenglonConPreexistentes_SeLeeAparteYNoCuentaDoble — «preexistentes (…)» es parte del renglón, no otro hallazgo', () => {
  const rc = rcLib();
  const v = 'x\nVeredicto: hallazgos (SEC-C1, SEC-C1, SEC-W2) · bloquea: sí · preexistentes (SEC-C1, SEC-W2)';
  assert.deepEqual(rc.extractCriticals(v), [{ rule: 'SEC-C1', count: 2 }], 'la regla repetida en preexistentes no suma otro crítico');
  assert.deepEqual(rc.extractPreexisting(v), [{ rule: 'SEC-C1', count: 1 }, { rule: 'SEC-W2', count: 1 }]);
  // con resueltos en el mismo renglón, cada parte se lee por su lado
  const ambos = 'Veredicto: hallazgos (SPEC-C3) · bloquea: no · resueltos (SPEC-C7) · preexistentes (SPEC-C3)';
  assert.deepEqual(rc.extractCriticals(ambos), [{ rule: 'SPEC-C3', count: 1 }]);
  assert.deepEqual(rc.extractResolved(ambos), [{ rule: 'SPEC-C7', count: 1 }]);
  assert.deepEqual(rc.extractPreexisting(ambos), [{ rule: 'SPEC-C3', count: 1 }]);
  // la lista partida en dos renglones sigue hasta su paréntesis
  assert.deepEqual(rc.extractPreexisting('Veredicto: hallazgos (SEC-C1, SEC-W2) · bloquea: no · preexistentes (SEC-C1,\n  SEC-W2)').map((r) => r.rule), ['SEC-C1', 'SEC-W2']);
  // la parte de preexistentes nombra dos: un crítico preexistente sigue siendo crítico, y cuenta la parte mayor
  assert.deepEqual(rc.extractCriticals('Veredicto: hallazgos (SEC-C1) · bloquea: no · preexistentes (SEC-C1,\n  SEC-C1)'), [{ rule: 'SEC-C1', count: 2 }]);
  // sólo cuenta en el último renglón de veredicto; en la prosa no es nada
  assert.deepEqual(rc.extractPreexisting('preexistentes (SEC-C1) en la prosa\nVeredicto: hallazgos (SEC-C1) · bloquea: sí'), []);
  assert.deepEqual(rc.extractPreexisting('Veredicto: hallazgos (SEC-C1) · bloquea: sí · preexistentes (SEC-C1)\nVeredicto: hallazgos (SEC-C1) · bloquea: sí'), []);
  assert.strictEqual(rc.unreadableReason(v), null, 'se sigue leyendo');
});

test('Preexistentes_SeAnotanEnElRegistro — el renglón del reporte guarda lo que el revisor marcó preexistente', () => {
  const rc = rcLib();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-preexistentes-'));
  const r = rc.recordReport({ stateDir: dir, sessionKey: 's1', advisor: SEC, iter: 1, text: 'ok\nVeredicto: hallazgos (SEC-C1, SEC-W2) · bloquea: no · preexistentes (SEC-C1)' });
  assert.deepEqual(r.preexisting, [{ rule: 'SEC-C1', count: 1 }]);
  assert.deepEqual(r.criticals, [{ rule: 'SEC-C1', count: 1 }]);
  const sin = rc.recordReport({ stateDir: dir, sessionKey: 's1', advisor: SEC, iter: 2, text: 'Veredicto: hallazgos (SEC-C1) · bloquea: sí' });
  assert.equal(sin.preexisting, undefined, 'sin la parte, el renglón no la trae');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Preexistentes_WriteFindings_MarcadoPorElRevisor_VaASeguimiento — con la marca del revisor queda diferido como preexistente', () => {
  const l = conBase(lab());
  l.anotar(LANZADO(at(-100)));
  l.anotar(CON_PREEXISTENTES(REPORTE(at(-90), [{ rule: 'SEC-C1', count: 1 }]), [{ rule: 'SEC-C1', count: 1 }, { rule: 'SEC-W2', count: 1 }]));
  const lista = [
    { ...CRIT, rule_id: 'SEC-C1', advisor: SEC, disposition: 'deferred', deuda: 'preexistente', reason: 'ya estaba antes del cambio' },
    { rule_id: 'SEC-W2', severity: 'WARNING', advisor: SEC, file: 'a.js', disposition: 'deferred', deuda: 'preexistente', reason: 'viejo' },
  ];
  const w = l.writeFindings(lista);
  assert.equal(w.status, 0, out(w));
  const escrito = JSON.parse(fs.readFileSync(path.join(l.runDir, 'findings.json'), 'utf8'));
  assert.deepEqual(escrito.map((f) => [f.rule_id, f.disposition, f.deuda]), [['SEC-C1', 'deferred', 'preexistente'], ['SEC-W2', 'deferred', 'preexistente']]);
  const res = JSON.parse(w.stdout);
  assert.deepEqual(res.preexistentes.map((f) => f.rule_id), ['SEC-C1', 'SEC-W2'], 'la salida no los lista, críticos primero');
  assert.match(res.note, /no introdujo[\s\S]*seguimiento, sin otra vuelta/);
  // diferido como preexistente, el revisor no tiene que volver por él
  const rc = rcLib();
  const lineas = jsonl(l.registro);
  assert.deepEqual(rc.porConfirmar({ lines: lineas, findings: escrito, runDir: l.runDir, home: l.home, story: '9.92', eximido: () => false }).revisores, []);
});

test('Preexistentes_WriteFindings_SinLaMarcaDelRevisor_QuedaAbierto — quien arregla no se etiqueta solo', () => {
  const l = conBase(lab());
  l.anotar(LANZADO(at(-100)));
  // el revisor marcó un SEC-C1 preexistente; el agente anota dos, y un aviso que nadie marcó
  l.anotar(CON_PREEXISTENTES(REPORTE(at(-90), [{ rule: 'SEC-C1', count: 2 }]), [{ rule: 'SEC-C1', count: 1 }]));
  const lista = [
    { ...CRIT, advisor: SEC, file: 'a.js', disposition: 'deferred', deuda: 'preexistente', reason: 'viejo' },
    { ...CRIT, advisor: SEC, file: 'c.js', disposition: 'deferred', deuda: 'preexistente', reason: 'también viejo, dice el agente' },
    { rule_id: 'SEC-W2', severity: 'WARNING', advisor: SEC, file: 'b.js', disposition: 'deferred', deuda: 'preexistente', reason: 'viejo' },
  ];
  const w = l.writeFindings(lista);
  assert.equal(w.status, 0, out(w));
  const escrito = JSON.parse(fs.readFileSync(path.join(l.runDir, 'findings.json'), 'utf8'));
  assert.deepEqual(escrito.map((f) => [f.file, f.disposition, f.deuda || null]), [['a.js', 'deferred', 'preexistente'], ['c.js', 'open', null], ['b.js', 'open', null]]);
  assert.match(out(w), /preexistente[\s\S]*sin que su revisor lo marcara/);
});

test('Preexistentes_SinRegistro_NadaRespaldado — sin lo que marcaron los revisores, la etiqueta no vale', () => {
  const l = lab();
  const w = l.writeFindings([{ rule_id: 'SPEC-W1', severity: 'WARNING', advisor: 'orquestador', file: 'a.js', disposition: 'deferred', deuda: 'preexistente', reason: 'x' }]);
  assert.equal(w.status, 0, out(w));
  const escrito = JSON.parse(fs.readFileSync(path.join(l.runDir, 'findings.json'), 'utf8'));
  assert.deepEqual(escrito.map((f) => [f.disposition, f.deuda || null]), [['open', null]]);
});

test('Preexistentes_SeguridadODatos_LoSigueDecidiendoUnaPersona — preexistente no afloja el freno del cierre', () => {
  const rr = require(path.join(SCRIPTS, 'lib', 'review-rounds.js'));
  const a = rr.abiertos([{ rule_id: 'SEC-C1', severity: 'CRITICAL', disposition: 'deferred', deuda: 'preexistente', file: 'a.js' }], { review: null });
  assert.equal(a[0].bloquea, true);
  assert.equal(a[0].deuda, 'preexistente');
});

test('Preexistentes_ElPedidoLoEnsenia — el paso de revisores y el pedido de Codex enseñan la parte «preexistentes (…)»', () => {
  const paso = fs.readFileSync(path.join(SCRIPTS, '..', 'steps', 'step-07-reviewers.md'), 'utf8');
  assert.match(paso, /Veredicto: hallazgos \([^)]*\) · bloquea: no · preexistentes \(/, 'el pedido del paso no enseña «preexistentes (…)»');
  const { promptFor } = require(path.join(SCRIPTS, 'lib', 'codex-reviewers.js'));
  assert.equal(typeof promptFor, 'function', 'codex-reviewers no expone el armado del pedido');
  assert.match(promptFor({ advisor: SEC, contextFile: 'c', storyPath: 's', repo: 'r' }), /preexistentes \(/, 'el pedido de Codex no enseña «preexistentes (…)»');
  const skill = fs.readFileSync(path.join(SCRIPTS, '..', 'SKILL.md'), 'utf8');
  assert.match(skill, /D\.i\.3[^\n]*\n?[^\n]*preexistente/, 'la regla D.i.3 no nombra lo preexistente');
});

test('Avisos_SeAnotanYSeSigue — B.ii, D.i.3 y el paso «Hallazgos» mandan lo mismo con un aviso que no frena', () => {
  // 🔴 Falla con: D.i.3 pidiendo otra vuelta por cualquier WARNING del cambio, mientras B.ii lo deja seguir anotado
  const leer = (f) => fs.readFileSync(path.join(SCRIPTS, '..', f), 'utf8');
  const skill = leer('SKILL.md');
  const regla = (id) => skill.slice(skill.indexOf(`**${id}`)).split(/\n\s*- \*\*/)[0].replace(/\s+/g, ' ');
  const paso = leer(path.join('steps', 'step-09-findings.md')).replace(/\s+/g, ' ');
  const EXCEPCION = /de seguridad, de quién ve qué dato o de producción/;
  for (const [nombre, texto] of [['B.ii', regla('B.ii')], ['step-09', paso]]) {
    assert.match(texto, /se anota en la historia y se sigue, sin tocar código/, `${nombre} no dice que el aviso se anota y se sigue`);
    assert.match(texto, EXCEPCION, `${nombre} no dice qué avisos se arreglan ya`);
  }
  assert.match(regla('D.i.3'), /re-loop por CRITICAL o un WARNING que B\.ii manda arreglar ya/);
  assert.doesNotMatch(regla('D.i.3'), /WARNING dentro del diff/);
  assert.match(paso, /"disposition": "deferred"[^.]*write-followups/, 'el paso no dice con qué se anota');
});

test('Preexistentes_LaMarcaEsDeSuRevisor — dos hallazgos de la misma regla y uno solo marcado por su revisor: el otro queda abierto', () => {
  const rc = rcLib();
  const OTRO_REV = 'tycon-silent-failure-hunter';
  const lineas = [
    LANZADO(at(-100)), CON_PREEXISTENTES(REPORTE(at(-90), [{ rule: 'SEC-C1', count: 1 }]), [{ rule: 'SEC-C1', count: 1 }]),
    LANZADO(at(-80), 1, OTRO_REV), REPORTE(at(-70), [{ rule: 'SEC-C1', count: 1 }], { advisor: OTRO_REV }),
  ];
  const del = (advisor, file) => ({ rule_id: 'SEC-C1', severity: 'CRITICAL', advisor, file, disposition: 'deferred', deuda: 'preexistente', reason: 'viejo' });
  // quien arregla manda a seguimiento el del revisor que no lo marcó: no vale, aunque la regla tenga una marca
  const ajeno = rc.aplicarPreexistentes([del(OTRO_REV, 'b.js')], lineas);
  assert.deepEqual(ajeno.records.map((f) => [f.file, f.disposition, f.deuda || null]), [['b.js', 'open', null]]);
  // los dos anotados: vale sólo el de su revisor, aunque venga segundo
  const ambos = rc.aplicarPreexistentes([del(OTRO_REV, 'b.js'), del(SEC, 'a.js')], lineas);
  assert.deepEqual(ambos.records.map((f) => [f.file, f.disposition, f.deuda || null]), [['b.js', 'open', null], ['a.js', 'deferred', 'preexistente']]);
  // sin revisor anotado en el hallazgo no hay de quién es la marca
  assert.equal(rc.aplicarPreexistentes([del('', 'c.js')], lineas).records[0].disposition, 'open');
});

/**
 * Un pendiente vencido: avisa en toda corrida y frena sólo en la programada (la nocturna: `BUILD_REASON=Schedule` en Azure
 * DevOps, `GITHUB_EVENT_NAME=schedule` en GitHub). Así no deja en rojo la CI de los pedidos de todos hasta que alguien lo
 * renueve, y tampoco se saltea callado. `{ frena, aviso }`.
 */
function vencimientoDelPendiente(agent, p, { hoy, env = {} }) {
  if (hoy < p.vence) return { frena: false, aviso: null };
  const programada = env.BUILD_REASON === 'Schedule' || env.GITHUB_EVENT_NAME === 'schedule';
  const aviso = `${agent}: venció su pendiente (${p.vence}; ${p.motivo}). Correr su examen y sumarle la parte «preexistentes (…)», o renovar el vencimiento con motivo`;
  return { frena: programada, aviso };
}

test('Preexistentes_LosRevisoresDelNucleoLoEnsenian — cada definición enseña la parte «preexistentes (…)» del veredicto', () => {
  const { CORE_REVIEWERS } = require(PIPELINE);
  const raiz = path.join(SCRIPTS, '..', '..', '..');
  // pendiente con su motivo y su vencimiento: su examen pide la herramienta de memoria, que la casa de prueba de los
  // exámenes no tiene; su definición cambia cuando el examen pueda correr con ella. Vencido, la prueba se pone roja y lo
  // dice: el pendiente no se salta callado
  const PENDIENTES = new Map([['tycon-deferral-tracker', { motivo: 'su examen necesita la herramienta de memoria', vence: '2026-12-31' }]]);
  for (const [agent, p] of PENDIENTES) {
    const r = vencimientoDelPendiente(agent, p, { hoy: new Date().toISOString().slice(0, 10), env: process.env });
    if (r.aviso) process.stderr.write(`⚠️  ${r.aviso}\n`);
    assert.ok(!r.frena, r.aviso);
  }
  for (const { agent } of CORE_REVIEWERS) {
    if (PENDIENTES.has(agent)) continue;
    const def = fs.readFileSync(path.join(raiz, 'agents', `${agent}.md`), 'utf8');
    // 🔴 sin la parte en su definición, el revisor deja lo viejo mezclado con lo nuevo y cada hallazgo de código viejo
    // pide otra vuelta
    assert.match(def, /Veredicto: hallazgos \([^)\n]*\) · bloquea: no · preexistentes \(/, `${agent}: no enseña la parte «preexistentes (…)» del veredicto`);
    assert.match(def, /[Aa]nte la duda, no es preexistente/, `${agent}: no dice que ante la duda no es preexistente`);
  }
});

test('Preexistentes_CriticoSoloEnPreexistentes_SigueAnotado — «limpio · preexistentes (SEC-C1)» no borra el crítico del registro', () => {
  const rc = rcLib();
  assert.deepEqual(rc.extractCriticals('Veredicto: limpio · preexistentes (SEC-C1)'), [{ rule: 'SEC-C1', count: 1 }]);
  assert.deepEqual(rc.extractCriticals('Veredicto: hallazgos (SEC-W2) · bloquea: no · preexistentes (SEC-C1, SEC-C1, SEC-W2)'), [{ rule: 'SEC-C1', count: 2 }]);
  // en las dos partes no suma dos veces
  assert.deepEqual(rc.extractCriticals('Veredicto: hallazgos (SEC-C1) · bloquea: no · preexistentes (SEC-C1)'), [{ rule: 'SEC-C1', count: 1 }]);
  // y write-findings lo pide: un crítico preexistente que no está en findings.json frena
  const l = lab();
  l.anotar(LANZADO(at(-100)));
  l.anotar(CON_PREEXISTENTES(REPORTE(at(-90), rc.extractCriticals('Veredicto: limpio · preexistentes (SEC-C1)')), [{ rule: 'SEC-C1', count: 1 }]));
  const w = l.writeFindings([]);
  assert.notEqual(w.status, 0, 'escribió sin el crítico preexistente');
  assert.match(out(w), /SEC-C1/);
});

test('Preexistentes_CriticoPideDecisionAlCerrar — diferido como preexistente, un crítico lo decide una persona', () => {
  const rr = require(path.join(SCRIPTS, 'lib', 'review-rounds.js'));
  const a = rr.abiertos([
    { rule_id: 'SPEC-C3', severity: 'CRITICAL', disposition: 'deferred', deuda: 'preexistente', file: 'a.js' },
    { rule_id: 'SPEC-W1', severity: 'WARNING', disposition: 'deferred', deuda: 'preexistente', file: 'a.js' },
    { rule_id: 'SPEC-C3', severity: 'CRITICAL', disposition: 'deferred', deuda: 'tope', file: 'b.js' },
  ], { review: null });
  assert.deepEqual(a.map((x) => x.bloquea), [true, false, false], 'el crítico preexistente no pide la decisión; el aviso o el diferido por tope sí');
});

/** Un repo de juguete con base anotada en el marcador: viejo.js de 6 renglones en la base, y el cambio toca el 5. */
function labConBase() {
  const l = lab();
  const git = (...a) => execFileSync('git', ['-C', l.repo, ...a], { stdio: 'ignore', env: GIT_ENV });
  fs.writeFileSync(path.join(l.repo, 'viejo.js'), ['uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis'].map((x) => `// ${x}`).join('\n') + '\n');
  git('add', '.'); git('commit', '-qm', 'viejo');
  const base = execFileSync('git', ['-C', l.repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  l.setMarker({ baseSha: base });
  fs.writeFileSync(path.join(l.repo, 'viejo.js'), ['uno', 'dos', 'tres', 'cuatro', 'CINCO NUEVO', 'seis'].map((x) => `// ${x}`).join('\n') + '\n');
  fs.writeFileSync(path.join(l.repo, 'nuevo.js'), '// nuevo\n');
  return { ...l, base, git };
}
const PRE = (file, line, rule = 'SEC-W2', severity = 'WARNING') => ({ rule_id: rule, severity, advisor: SEC, file, ...(line ? { line } : {}), disposition: 'deferred', deuda: 'preexistente', reason: 'viejo' });

test('Preexistentes_ContraElDiff — la marca vale sólo fuera de lo que cambió la historia', () => {
  const l = labConBase();
  l.anotar(LANZADO(at(-100)));
  l.anotar(CON_PREEXISTENTES(REPORTE(at(-90), []), [{ rule: 'SEC-W2', count: 5 }]));
  const w = l.writeFindings([PRE('viejo.js', 2), PRE('viejo.js', 5), PRE('nuevo.js', 1), PRE('viejo.js', null), PRE('a.js', null)]);
  assert.equal(w.status, 0, out(w));
  const escrito = JSON.parse(fs.readFileSync(path.join(l.runDir, 'findings.json'), 'utf8'));
  assert.deepEqual(escrito.map((f) => [f.file, f.line || null, f.disposition, f.deuda || null]), [
    ['viejo.js', 2, 'deferred', 'preexistente'], // fuera del cambio
    ['viejo.js', 5, 'open', null], // el renglón que cambió la historia
    ['nuevo.js', 1, 'open', null], // un archivo que no estaba en la base
    ['viejo.js', null, 'open', null], // sin renglón, en un archivo que cambió
    ['a.js', null, 'deferred', 'preexistente'], // sin renglón, en un archivo que no cambió
  ]);
  assert.match(out(w), /lo cambió la historia|no estaba en la base/);
});

// 🔴 Falla con: un renglón que llega pegado a la ruta («viejo.js:2», como lo escriben los revisores): sin leerlo, el
// hallazgo queda sin renglón (o en un archivo «que no estaba en la base») y, abierto, pide otra vuelta. El hallazgo
// queda escrito como vino: las constancias y las exenciones lo reconocen por su ruta
test('Preexistentes_RenglonEnLaRuta_SeLee — «viejo.js:2» se coteja como el renglón 2; el 0 y uno distinto no valen', () => {
  const l = labConBase();
  l.anotar(LANZADO(at(-100)));
  l.anotar(CON_PREEXISTENTES(REPORTE(at(-90), []), [{ rule: 'SEC-W2', count: 8 }]));
  const w = l.writeFindings([PRE('viejo.js:2', null), PRE('viejo.js:2', 2), PRE('viejo.js:5:12', null), PRE('viejo.js:0', null),
    { ...PRE('viejo.js', null), line: 0 }, PRE('viejo.js:2', 3), PRE('viejo.js:999', null), { ...PRE('viejo.js:2', null), line: '5' }]);
  assert.equal(w.status, 0, out(w));
  const escrito = JSON.parse(fs.readFileSync(path.join(l.runDir, 'findings.json'), 'utf8'));
  assert.deepEqual(escrito.map((f) => [f.file, f.line === undefined ? null : f.line, f.disposition]), [
    ['viejo.js:2', null, 'deferred'],
    ['viejo.js:2', 2, 'deferred'], // la ruta con el mismo renglón que `line`
    ['viejo.js:5:12', null, 'open'], // el renglón que cambió la historia, aunque traiga la columna
    ['viejo.js:0', null, 'open'], // el renglón 0 no existe: sin renglón, en un archivo que cambió
    ['viejo.js', 0, 'open'],
    ['viejo.js:2', 3, 'open'], // dos renglones distintos: no se cree ninguno
    ['viejo.js:999', null, 'open'], // más allá del final: ese renglón no existe
    ['viejo.js:2', null, 'open'], // el revisor dio line «5» (texto, se descarta): no se le cree al 2 de la ruta
  ]);
});

// 🔴 Falla con: un borrado puro que sólo cuenta el renglón de arriba. Si la historia borra una guarda, el hallazgo cae
// en el renglón que quedó donde estaba la guarda (el de abajo): ése también lo cambió la historia
test('Preexistentes_RenglonBorrado_CuentaElDeArribaYElDeAbajo — lo que quedó donde estaba la guarda no es preexistente', () => {
  const l = labConBase();
  // la historia además borra «dos» (el renglón 2 de la base): quedan uno, tres, cuatro, CINCO NUEVO, seis
  fs.writeFileSync(path.join(l.repo, 'viejo.js'), ['uno', 'tres', 'cuatro', 'CINCO NUEVO', 'seis'].map((x) => `// ${x}`).join('\n') + '\n');
  l.anotar(LANZADO(at(-100)));
  l.anotar(CON_PREEXISTENTES(REPORTE(at(-90), []), [{ rule: 'SEC-W2', count: 3 }]));
  const w = l.writeFindings([PRE('viejo.js', 1), PRE('viejo.js', 2), PRE('viejo.js', 3)]);
  assert.equal(w.status, 0, out(w));
  const escrito = JSON.parse(fs.readFileSync(path.join(l.runDir, 'findings.json'), 'utf8'));
  assert.deepEqual(escrito.map((f) => [f.line, f.disposition]), [
    [1, 'open'], // arriba del borrado
    [2, 'open'], // abajo del borrado: donde estaba la guarda
    [3, 'deferred'], // lejos del borrado y del cambio
  ]);
});

// 🔴 Falla con: el renglón de abajo contado sólo en un borrado puro. Un cambio que además borra (`@@ -1,2 +1 @@`:
// cambia el renglón 1 y borra la guarda del 2) deja el hallazgo en el renglón que quedó donde estaba la guarda
test('Preexistentes_CambioQueBorra_CuentaElDeAbajo — abajo de un cambio que borró no es preexistente', () => {
  const l = labConBase();
  fs.writeFileSync(path.join(l.repo, 'viejo.js'), ['UNO', 'tres', 'cuatro', 'CINCO NUEVO', 'seis'].map((x) => `// ${x}`).join('\n') + '\n');
  l.anotar(LANZADO(at(-100)));
  l.anotar(CON_PREEXISTENTES(REPORTE(at(-90), []), [{ rule: 'SEC-W2', count: 2 }]));
  const w = l.writeFindings([PRE('viejo.js', 2), PRE('viejo.js', 3)]);
  assert.equal(w.status, 0, out(w));
  const escrito = JSON.parse(fs.readFileSync(path.join(l.runDir, 'findings.json'), 'utf8'));
  assert.deepEqual(escrito.map((f) => [f.line, f.disposition]), [[2, 'open'], [3, 'deferred']]);
});

test('Preexistentes_SinBaseLegible_NoSeAcepta — sin una base que se pueda leer, todo cuenta como nuevo', () => {
  const l = labConBase();
  l.anotar(LANZADO(at(-100)));
  l.anotar(CON_PREEXISTENTES(REPORTE(at(-90), []), [{ rule: 'SEC-W2', count: 1 }]));
  // una base que no existe en el repo: no hay contra qué comparar
  l.setMarker({ baseSha: '0123456789abcdef0123456789abcdef01234567' });
  const w = l.writeFindings([PRE('viejo.js', 2)]);
  assert.equal(w.status, 0, out(w));
  const escrito = JSON.parse(fs.readFileSync(path.join(l.runDir, 'findings.json'), 'utf8'));
  assert.deepEqual(escrito.map((f) => [f.disposition, f.deuda || null]), [['open', null]]);
  assert.match(out(w), /no pude (leer|comparar)[^\n]*base|base[^\n]*no/i);
});

/**
 * El repo de la historia con un hermano declarado (`../publico`): el código de la historia vive en el hermano, en una rama
 * de nombre igual a la del repo de la historia. En la base del hermano (su rama principal, de antes del arranque) está
 * `lib/viejo.js` de 6 renglones; la historia, en un commit de su rama, cambia el 5 y agrega `lib/nuevo.js`. En el repo de
 * la historia esos archivos no existen: es el repo privado adelgazado, con sólo la historia. Los commits de la historia
 * llevan la hora real (después del arranque); la base, la fija de GIT_ENV (antes).
 * `tandaMezclada`: el cambio del renglón 5 es una primera tanda que ya entró a la rama principal del hermano, empujada a
 * su remoto; la rama sigue con `lib/nuevo.js`. `principal`: el nombre de la rama principal del hermano; `empujado`: el
 * hermano parado en su rama principal empuja lo de la historia a su remoto. `declarado`: cómo lo declara el repo de la
 * historia (una subcarpeta del hermano también vale). `sinHistoria`: la historia no toca el hermano.
 */
function labConHermano({ hermanoEnMain = false, tandaMezclada = false, principal = 'main', empujado = false, declarado = '../publico', sinHistoria = false } = {}) {
  const l = labConBase();
  const RAMA = 'wt/juguete';
  l.git('checkout', '-qb', RAMA);
  fs.mkdirSync(path.join(l.repo, '.tycon'), { recursive: true });
  fs.writeFileSync(path.join(l.repo, '.tycon', 'advisors.yaml'), `evidence:\n  companion_repos:\n    - ${declarado}\n`);
  // `base` de labConBase es el commit: la carpeta del juguete es la de arriba del repo
  const pub = path.join(path.dirname(l.repo), 'publico');
  fs.mkdirSync(path.join(pub, 'lib'), { recursive: true });
  const conf = ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0'];
  const gp = (...a) => execFileSync('git', ['-C', pub, ...conf, ...a], { stdio: 'ignore', env: GIT_ENV });
  const ahora = { ...process.env };
  for (const k of ['GIT_AUTHOR_DATE', 'GIT_COMMITTER_DATE', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete ahora[k];
  const gh = (...a) => execFileSync('git', ['-C', pub, ...conf, ...a], { stdio: 'ignore', env: ahora });
  gp('init', '-q', '-b', principal); gp('config', 'user.email', 'noreply@example.com'); gp('config', 'user.name', 'lab');
  const viejo = ['uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis'].map((x) => `// ${x}`);
  fs.writeFileSync(path.join(pub, 'lib', 'viejo.js'), viejo.join('\n') + '\n');
  gp('add', '.'); gp('commit', '-qm', 'base del público');
  if (sinHistoria) return { ...l, pub };
  if (tandaMezclada || empujado) {
    const remoto = path.join(path.dirname(l.repo), 'publico.git');
    execFileSync('git', ['init', '-q', '--bare', '-b', principal, remoto], { stdio: 'ignore', env: GIT_ENV });
    gp('remote', 'add', 'origin', remoto);
    gp('push', '-q', 'origin', principal);
  }
  if (!hermanoEnMain) gp('checkout', '-qb', RAMA);
  viejo[4] = '// CINCO DE LA HISTORIA';
  fs.writeFileSync(path.join(pub, 'lib', 'viejo.js'), viejo.join('\n') + '\n');
  gh('add', '.'); gh('commit', '-qm', 'lo de la historia');
  if (tandaMezclada) {
    // la primera tanda entra a la rama principal del remoto y se trae, como un pedido mezclado
    gh('push', '-q', 'origin', `${RAMA}:main`);
    gh('fetch', '-q', 'origin');
    gh('remote', 'set-head', 'origin', 'main');
  }
  fs.writeFileSync(path.join(pub, 'lib', 'nuevo.js'), '// nuevo\n');
  gh('add', '.'); gh('commit', '-qm', 'más de la historia');
  if (empujado) {
    gh('push', '-q', 'origin', principal);
    gh('fetch', '-q', 'origin');
    gh('remote', 'set-head', 'origin', principal);
  }
  return { ...l, pub };
}

// 🔴 Falla con: cotejar un archivo del repo hermano contra la base del repo de la historia. Con la historia en un repo
// y el código en su hermano, un renglón viejo del hermano queda abierto como «no estaba en la base: lo agregó la
// historia», porque el repo de la historia no tiene ese archivo. Se coteja contra la base del repo donde vive
test('Preexistentes_ArchivoDelHermano_ContraLaBaseDelHermano @T-765 — lo de un hermano se coteja con la base del hermano', () => {
  const l = labConHermano();
  l.anotar(LANZADO(at(-100)));
  l.anotar(CON_PREEXISTENTES(REPORTE(at(-90), []), [{ rule: 'SEC-W2', count: 5 }]));
  const w = l.writeFindings([PRE('lib/viejo.js', 2), PRE('lib/viejo.js:2', null), PRE('lib/viejo.js', 5), PRE('lib/nuevo.js', 1),
    PRE('../publico/lib/viejo.js', 3)]);
  assert.equal(w.status, 0, out(w));
  const escrito = JSON.parse(fs.readFileSync(path.join(l.runDir, 'findings.json'), 'utf8'));
  assert.deepEqual(escrito.map((f) => [f.file, f.line || null, f.disposition]), [
    ['lib/viejo.js', 2, 'deferred'], // en la base del hermano y fuera del cambio: preexistente
    ['lib/viejo.js:2', null, 'deferred'], // el renglón pegado a la ruta, igual
    ['lib/viejo.js', 5, 'open'], // el renglón que la historia cambió en el hermano
    ['lib/nuevo.js', 1, 'open'], // lo agregó la historia en el hermano
    ['../publico/lib/viejo.js', 3, 'deferred'], // la ruta con el hermano adelante
  ]);
  assert.match(out(w), /lib\/viejo\.js:5 lo cambió la historia/);
  assert.match(out(w), /lib\/nuevo\.js no estaba en la base/);
});

// 🔴 Falla con: tomar como base de un hermano sin commits propios sobre su rama principal la bifurcación, que ahí es la
// punta: lo commiteado por la historia parecería viejo, sea cual sea el nombre de esa rama. Ante la duda, es nuevo
test('Preexistentes_HermanoSinCommitsPropios_NoSeAcepta @T-765 — si la bifurcación es la punta, no hay base que separe lo de la historia', () => {
  const l = labConHermano({ hermanoEnMain: true });
  l.anotar(LANZADO(at(-100)));
  l.anotar(CON_PREEXISTENTES(REPORTE(at(-90), []), [{ rule: 'SEC-W2', count: 1 }]));
  const w = l.writeFindings([PRE('lib/viejo.js', 2)]);
  assert.equal(w.status, 0, out(w));
  const escrito = JSON.parse(fs.readFileSync(path.join(l.runDir, 'findings.json'), 'utf8'));
  assert.deepEqual(escrito.map((f) => [f.disposition, f.deuda || null]), [['open', null]]);
  assert.match(out(w), /no tiene commits propios sobre su rama principal/);
});

// 🔴 Falla con: decidir por el nombre de la rama. Una rama principal con otro nombre y sin declarar, con lo de la historia
// ya empujado: la bifurcación con `origin/HEAD` es la punta y el renglón cambiado parecería viejo
test('Preexistentes_HermanoEnOtraPrincipalEmpujada_NoSeAcepta @T-765 — la rama principal se llame como se llame', () => {
  const l = labConHermano({ hermanoEnMain: true, principal: 'master', empujado: true });
  l.anotar(LANZADO(at(-100)));
  l.anotar(CON_PREEXISTENTES(REPORTE(at(-90), []), [{ rule: 'SEC-W2', count: 2 }]));
  const w = l.writeFindings([PRE('lib/viejo.js', 5), PRE('lib/nuevo.js', 1)]);
  assert.equal(w.status, 0, out(w));
  const escrito = JSON.parse(fs.readFileSync(path.join(l.runDir, 'findings.json'), 'utf8'));
  assert.deepEqual(escrito.map((f) => [f.line, f.disposition]), [[5, 'open'], [1, 'open']]);
});

// 🔴 Falla con: la bifurcación del hermano como base cuando una tanda de la historia ya entró a su rama principal durante
// la corrida: lo de esa tanda parecería viejo. La base es la rama principal de antes del arranque
test('Preexistentes_TandaYaMezcladaEnElHermano_SigueSiendoDeLaHistoria @T-765 — lo que la corrida mezcló a la rama principal del hermano no es preexistente', () => {
  const l = labConHermano({ tandaMezclada: true });
  l.anotar(LANZADO(at(-100)));
  l.anotar(CON_PREEXISTENTES(REPORTE(at(-90), []), [{ rule: 'SEC-W2', count: 3 }]));
  const w = l.writeFindings([PRE('lib/viejo.js', 2), PRE('lib/viejo.js', 5), PRE('lib/nuevo.js', 1)]);
  assert.equal(w.status, 0, out(w));
  const escrito = JSON.parse(fs.readFileSync(path.join(l.runDir, 'findings.json'), 'utf8'));
  assert.deepEqual(escrito.map((f) => [f.line, f.disposition]), [[2, 'deferred'], [5, 'open'], [1, 'open']]);
});

// 🔴 Falla con: elegir sólo el repo de la historia cuando la misma ruta vive también en el hermano. El revisor puede estar
// hablando del hermano, donde la historia cambió ese renglón: es preexistente sólo si lo es en los dos
test('Preexistentes_MismaRutaEnLosDosRepos_SeCotejaEnLosDos @T-765 — la ruta repetida vale como preexistente sólo fuera del cambio en los dos', () => {
  const l = labConHermano();
  fs.mkdirSync(path.join(l.repo, 'lib'), { recursive: true });
  fs.writeFileSync(path.join(l.repo, 'lib', 'viejo.js'), ['uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis'].map((x) => `// ${x}`).join('\n') + '\n');
  l.git('add', 'lib'); l.git('commit', '-qm', 'la copia de la historia');
  l.setMarker({ baseSha: execFileSync('git', ['-C', l.repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() });
  l.anotar(LANZADO(at(-100)));
  l.anotar(CON_PREEXISTENTES(REPORTE(at(-90), []), [{ rule: 'SEC-W2', count: 2 }]));
  const w = l.writeFindings([PRE('lib/viejo.js', 2), PRE('lib/viejo.js', 5)]);
  assert.equal(w.status, 0, out(w));
  const escrito = JSON.parse(fs.readFileSync(path.join(l.runDir, 'findings.json'), 'utf8'));
  assert.deepEqual(escrito.map((f) => [f.line, f.disposition]), [[2, 'deferred'], [5, 'open']]);
});

// 🔴 Falla con: cotejar contra la base una ruta que es de una subcarpeta del repo hermano (`git cat-file <ref>:<ruta>` lee
// desde la raíz): un hermano declarado así deja todo «no estaba en la base»
test('Preexistentes_HermanoDeclaradoComoSubcarpeta_SeCoteja @T-765 — la ruta se lee desde la carpeta declarada', () => {
  const l = labConHermano({ declarado: '../publico/lib' });
  l.anotar(LANZADO(at(-100)));
  l.anotar(CON_PREEXISTENTES(REPORTE(at(-90), []), [{ rule: 'SEC-W2', count: 2 }]));
  const w = l.writeFindings([PRE('viejo.js', 2), PRE('viejo.js', 5)]);
  assert.equal(w.status, 0, out(w));
  const escrito = JSON.parse(fs.readFileSync(path.join(l.runDir, 'findings.json'), 'utf8'));
  assert.deepEqual(escrito.map((f) => [f.line, f.disposition]), [[2, 'deferred'], [5, 'open']]);
});

// 🔴 Falla con: dejar abierta una ruta que está en los dos repos sólo porque el hermano no tiene commits propios, cuando la
// historia no lo tocó: el repo de la historia conserva copias de rutas del hermano. Ese archivo del hermano no opina
test('Preexistentes_MismaRutaHermanoSinTocar_DecideElRepoDeLaHistoria @T-765 — sin cambios ni commits del arranque para acá, el hermano no opina', () => {
  const l = labConHermano({ hermanoEnMain: true, sinHistoria: true });
  fs.mkdirSync(path.join(l.repo, 'lib'), { recursive: true });
  fs.writeFileSync(path.join(l.repo, 'lib', 'viejo.js'), ['uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis'].map((x) => `// ${x}`).join('\n') + '\n');
  l.git('add', 'lib'); l.git('commit', '-qm', 'la copia de la historia');
  l.setMarker({ baseSha: execFileSync('git', ['-C', l.repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() });
  l.anotar(LANZADO(at(-100)));
  l.anotar(CON_PREEXISTENTES(REPORTE(at(-90), []), [{ rule: 'SEC-W2', count: 1 }]));
  const w = l.writeFindings([PRE('lib/viejo.js', 2)]);
  assert.equal(w.status, 0, out(w));
  const escrito = JSON.parse(fs.readFileSync(path.join(l.runDir, 'findings.json'), 'utf8'));
  assert.deepEqual(escrito.map((f) => [f.line, f.disposition]), [[2, 'deferred']]);
});

test('Preexistentes_PendienteVencido_AvisaSinRomperLaCI — vencido, avisa en todas las corridas y frena sólo en la programada', () => {
  const v = vencimientoDelPendiente;
  const p = { motivo: 'su examen necesita la herramienta de memoria', vence: '2026-12-31' };
  // con la fecha de hoy movida más allá del vencimiento, la CI de un pedido no queda en rojo: avisa
  const ci = v('tycon-deferral-tracker', p, { hoy: '2027-01-15', env: {} });
  assert.equal(ci.frena, false, 'la CI de un pedido quedó en rojo por un pendiente vencido');
  assert.match(ci.aviso, /venció su pendiente \(2026-12-31/);
  // la corrida programada (la nocturna) sí frena, para que alguien lo renueve o lo cierre
  assert.equal(v('tycon-deferral-tracker', p, { hoy: '2027-01-15', env: { BUILD_REASON: 'Schedule' } }).frena, true);
  assert.equal(v('tycon-deferral-tracker', p, { hoy: '2027-01-15', env: { GITHUB_EVENT_NAME: 'schedule' } }).frena, true);
  // sin vencer, ni aviso ni freno
  assert.deepEqual(v('tycon-deferral-tracker', p, { hoy: '2026-12-01', env: { BUILD_REASON: 'Schedule' } }), { frena: false, aviso: null });
});
