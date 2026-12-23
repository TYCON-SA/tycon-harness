#!/usr/bin/env node
/**
 * smart-reloop-blindness.test.js — el re-loop deja de devolver un delta "chico" cuando en realidad
 * está ciego, y los probes del pase adversarial no contaminan la foto de la iteración.
 *
 * Caso: las tres
 * fuentes del delta salen todas de `marker.filesTouched`, que escribe on-edit.js desde el hook
 * PostToolUse matcher `Edit|Write`. Incluso el fallback por mtime ITERA sobre filesTouched, así que
 * cubre "archivo que el hook ya vio y se re-editó por fuera", NO "archivo que el hook no vio
 * nunca". Si el registro tiene sólo entradas de scratchpad del 5b: cero
 * ediciones del repo, delta chico, y nadie avisa. El archivo tiene ruido, así que cuesta verlo.
 *
 * Correr: node --test .../scripts/tests/smart-reloop-blindness.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');

// Un repo sin `packs:` activa los paquetes que diga `packs.default` (afuera, sin perfil: ninguno).
// Esta suite corre el pipeline con una HOME aislada y cuenta con «todos los instalados».
process.env.TYCON_PACKS_DEFAULT = (process.env.TYCON_PACKS_DEFAULT || '').trim() || 'all';   // recortada, como el cargador
const os = require('os');
const path = require('path');
const { fakeHomeEnv } = require(path.join(__dirname, 'lib', 'fake-home.js'));
const { spawnSync, execFileSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const PIPELINE = path.join(SCRIPTS, 'pipeline.js');
const MARKER = path.join(SCRIPTS, 'marker.js');
const SID = 'test-blindness';

/** Repo git real con un commit base — hace falta git de verdad: es la fuente que no miente. */
function mkRepoGit() {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'blind-repo-'));
  const git = (...a) => execFileSync('git', ['-C', r, ...a], { stdio: 'ignore' });
  fs.mkdirSync(path.join(r, 'src'), { recursive: true });
  fs.mkdirSync(path.join(r, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(r, 'src', 'PluginManager.cs'), '// base\n');
  fs.writeFileSync(path.join(r, 'story.md'),
    ['---', 'story: 9.3.1', 'epic: 9', 'status: in-progress', '---', '', '## Acceptance Criteria', '- AC1: x', ''].join('\n'));
  git('init', '-q'); git('config', 'user.email', 't@t'); git('config', 'user.name', 't');
  git('add', '.'); git('commit', '-qm', 'base');
  return r;
}

/** HOME temporal con un marker de esta "sesión" ya fotografiado en iter 1. */
function mkHome(marker) {
  const h = fs.mkdtempSync(path.join(os.tmpdir(), 'blind-home-'));
  const dir = path.join(h, '.claude', '.tycon-pipeline', 'active');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${SID}.json`), JSON.stringify(marker, null, 2));
  return h;
}

function reloop(repo, home, archivo = 'src/PluginManager.cs') {
  const r = spawnSync(process.execPath,
    [PIPELINE, 'smart-reloop', '--iter', '2', '--repo', repo, '--story', path.join(repo, 'story.md'),
      '--files', archivo],
    { encoding: 'utf8', env: { ...process.env, ...fakeHomeEnv(home), CLAUDE_CODE_SESSION_ID: SID } });
  assert.equal(r.status, 0, `stderr: ${r.stderr}`);
  return JSON.parse(r.stdout);
}

// ── El caso real ─────────────────────────────────────────────────────────────

test('registro con SOLO scratchpad + git ve cambios reales → set completo ANUNCIADO', () => {
  const repo = mkRepoGit();
  const home = mkHome({
    storyId: '9.3.1', repoPath: repo,
    filesTouched: ['/tmp/scratch/Det.cs', '/tmp/scratch/probe931/Program.cs'],
    fileEvents: [{ path: '/tmp/scratch/Det.cs', ts: new Date(Date.now() - 1000).toISOString() }],
    iterations: { 1: { ts: new Date(Date.now() - 60000).toISOString(), filesSnapshot: [] } },
  });
  // El trabajo REAL del repo: editado por fuera del hook (como lo haría un sed/heredoc).
  fs.writeFileSync(path.join(repo, 'src', 'PluginManager.cs'), '// arreglado\n');

  const out = reloop(repo, home);
  assert.equal(out.ledger_blind, true, 'un registro con 2 entradas de scratchpad NO es un registro sano');
  assert.equal(out.mode, 'force-full-reloop', 'ciego → set COMPLETO, no un delta que no midió nada');
  assert.match(out.ledger_blind_reason, /CIEGO/);
  assert.match(out.ledger_blind_reason, /Edit\/Write/, 'tiene que nombrar la causa');
  assert.ok(out.git_sees.some((f) => f.endsWith('PluginManager.cs')), 'y mostrar lo que git SÍ vio');
  assert.deepEqual(out.rerun, out.all, 'el set completo es el set completo');
});

test('registro sano → sigue habiendo delta chico (el ahorro del re-loop no se pierde)', () => {
  const repo = mkRepoGit();
  const real = path.join(repo, 'src', 'PluginManager.cs');
  const home = mkHome({
    storyId: '9.3.1', repoPath: repo,
    filesTouched: [real],
    fileEvents: [{ path: real, ts: new Date().toISOString() }],
    iterations: { 1: { ts: new Date(Date.now() - 60000).toISOString(), filesSnapshot: [real] } },
  });
  fs.writeFileSync(real, '// arreglado\n');
  const out = reloop(repo, home);
  assert.notEqual(out.ledger_blind, true, 'con una edición real registrada, el registro mide');
  assert.equal(out.mode, 'smart-reloop');
});

test('el diagnóstico queda escrito en gates.log (la retro lo lee sin reporte a mano)', () => {
  const repo = mkRepoGit();
  const home = mkHome({
    storyId: '9.3.1', repoPath: repo,
    filesTouched: ['/tmp/scratch/x.md'],
    iterations: { 1: { ts: new Date(Date.now() - 60000).toISOString(), filesSnapshot: [] } },
  });
  fs.writeFileSync(path.join(repo, 'src', 'PluginManager.cs'), '// arreglado\n');
  reloop(repo, home);
  const log = fs.readFileSync(path.join(home, '.claude', '.tycon-pipeline', 'gates.log'), 'utf8');
  const entry = log.trim().split('\n').map((l) => JSON.parse(l)).find((e) => e.check === 'ledger-honesty');
  assert.ok(entry, 'sin constancia, el diagnóstico se pierde con la corrida');
  assert.equal(entry.status, 'blind');
  assert.equal(entry.registroFiles, 0);
  assert.ok(entry.gitFiles >= 1);
});

// 🔴 Falla con: un git que no contesta se lee como «git no ve cambios», y salen un delta chico o una foto que no miraron nada
test('git no contesta → set completo con el motivo, y la foto no se da por buena', { skip: process.platform === 'win32' ? 'el git de juguete es un guion de shell' : false }, () => {
  const repo = mkRepoGit();
  const deVerdad = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'blind-git-'));
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\ncase "$*" in *"diff --name-only HEAD") kill -9 $$;; esac\nexec "${deVerdad}" "$@"\n`, { mode: 0o755 });
  const real = path.join(repo, 'src', 'PluginManager.cs');
  const home = mkHome({
    storyId: '9.3.1', repoPath: repo,
    filesTouched: [real],
    fileEvents: [{ path: real, ts: new Date().toISOString() }],
    iterations: { 1: { ts: new Date(Date.now() - 60000).toISOString(), filesSnapshot: [real] } },
  });
  const { codigoDespuesDelUltimoRevisor } = require(path.join(SCRIPTS, 'lib', 'late-snapshot.js'));
  const ledgerLineas = [
    { ts: '2026-01-01T00:00:00.000Z', event: 'step5-start', iter: 1, expected: ['tycon-plugin-security-basics'] },
    { ts: '2026-01-01T00:00:01.000Z', advisor: 'tycon-plugin-security-basics', story: '9.3.1' },
  ].map((x) => JSON.stringify(x));
  const antes = process.env.PATH;
  let out;
  let foto;
  process.env.PATH = `${bin}${path.delimiter}${antes}`;
  try {
    out = reloop(repo, home);
    foto = codigoDespuesDelUltimoRevisor({ ledgerLineas, marker: {}, repoRoot: repo, iter: 1 });
  } finally { process.env.PATH = antes; }
  assert.equal(out.mode, 'force-full-reloop');
  assert.match(out.ledger_blind_reason, /no pude mirar los cambios/);
  assert.deepEqual(out.rerun, out.all);
  assert.equal(foto.medible, false);
  assert.match(foto.motivo, /no pude mirar los cambios/);
});

// ── La foto de la iteración no se ensucia con probes ─────────────────────────

test('snapshot-iter deja los probes del pase adversarial FUERA de la foto', () => {
  const repo = mkRepoGit();
  const home = mkHome({
    storyId: 'M-10', repoPath: repo,
    filesTouched: [
      path.join(repo, 'src', 'contacto.ts'),
      path.join(repo, 'tests', '__probe_determinism.test.ts'),
      path.join(repo, 'tests', '__adversarial_probe.test.ts'),
      path.join(repo, 'tests', '_probe_m10.test.ts'),
    ],
    iterations: {},
  });
  const r = spawnSync(process.execPath, [MARKER, 'snapshot-iter', '1'],
    { encoding: 'utf8', env: { ...process.env, ...fakeHomeEnv(home), CLAUDE_CODE_SESSION_ID: SID } });
  assert.equal(r.status, 0, `stderr: ${r.stderr}`);
  const out = JSON.parse(r.stdout);
  assert.equal(out.snapshot_size, 1, 'sólo el archivo real entra a la foto');
  assert.equal(out.probes_excluidos, 3, 'y se dice cuántos quedaron afuera, no se descartan en silencio');

  const m = JSON.parse(fs.readFileSync(path.join(home, '.claude', '.tycon-pipeline', 'active', `${SID}.json`), 'utf8'));
  assert.ok(m.iterations['1'].filesSnapshot[0].endsWith('contacto.ts'));
});

test('snapshot-iter sin probes no reporta exclusiones (nada de ruido cuando no pasó nada)', () => {
  const repo = mkRepoGit();
  const home = mkHome({
    storyId: 'M-10', repoPath: repo,
    filesTouched: [path.join(repo, 'src', 'contacto.ts')],
    iterations: {},
  });
  const r = spawnSync(process.execPath, [MARKER, 'snapshot-iter', '1'],
    { encoding: 'utf8', env: { ...process.env, ...fakeHomeEnv(home), CLAUDE_CODE_SESSION_ID: SID } });
  const out = JSON.parse(r.stdout);
  assert.equal(out.snapshot_size, 1);
  assert.equal(out.probes_excluidos, undefined);
});

// ── La 4ta fuente (git) — el caso que NINGUNA de las otras tres puede ver ────
// Las otras tres iteran sobre `filesTouched`. Si el registro tiene UNA edición real, el
// diagnóstico de ceguera no dispara (y está bien: el registro mide algo) — pero un SEGUNDO archivo
// editado por fuera del hook seguiría invisible sin esta fuente. Sin este test se podría borrar la
// 4ta fuente entera y las suites quedarían verdes.

test('git ve un archivo que el registro NUNCA vio → entra al delta igual', () => {
  const repo = mkRepoGit();
  const conocido = path.join(repo, 'src', 'PluginManager.cs');
  const invisible = path.join(repo, 'src', 'EndpointRegistrar.cs');
  const home = mkHome({
    storyId: '9.3.1', repoPath: repo,
    filesTouched: [conocido],                       // el registro sólo conoce UNO
    fileEvents: [{ path: conocido, ts: new Date().toISOString() }],
    iterations: { 1: { ts: new Date(Date.now() - 60000).toISOString(), filesSnapshot: [conocido] } },
  });
  fs.writeFileSync(conocido, '// fix 1\n');
  fs.writeFileSync(invisible, '// fix 2 hecho por Bash — el hook Edit|Write nunca lo vio\n');

  const out = reloop(repo, home);
  assert.notEqual(out.ledger_blind, true, 'con una edición registrada el registro no está ciego');
  assert.ok(out.delta_files.some((f) => f.endsWith('EndpointRegistrar.cs')),
    'el archivo que sólo ve git TIENE que entrar al delta: si no, su advisor no re-audita el fix');
  assert.match(out.delta_source, /git working-tree/);
});

test('los probes NO entran al delta en NINGUNA iteración (ni por nombre nuevo)', () => {
  const repo = mkRepoGit();
  const real = path.join(repo, 'src', 'PluginManager.cs');
  const probe = path.join(repo, 'tests', '__probe_determinism.test.ts');
  fs.writeFileSync(probe, '// probe\n');
  const home = mkHome({
    storyId: '9.3.1', repoPath: repo,
    filesTouched: [real, probe],                    // el probe quedó en la lista cruda…
    iterations: { 1: { ts: new Date(Date.now() - 60000).toISOString(), filesSnapshot: [real] } },
  });                                               // …y la foto ya venía filtrada
  fs.writeFileSync(real, '// fix\n');

  const out = reloop(repo, home);
  assert.ok(!out.delta_files.some((f) => f.includes('__probe')),
    'filtrar sólo la foto dejaba el probe como "archivo nuevo" en la iter 2 — y en la 3, y en todas');
});

test('lo escrito FUERA del repo no entra al delta, aunque no se llame como un probe (caso épico 11, 2026-10-07)', () => {
  const repo = mkRepoGit();
  const real = path.join(repo, 'src', 'PluginManager.cs');
  const afuera = fs.mkdtempSync(path.join(os.tmpdir(), 'cazador-5b-'));
  const sonda = path.join(afuera, 'probe.sh');       // un nombre fuera de la convención de probes
  fs.writeFileSync(sonda, 'echo sonda\n');
  const reciente = new Date(Date.now() + 1000).toISOString();
  const home = mkHome({
    storyId: '9.3.1', repoPath: repo,
    filesTouched: [real, sonda],
    fileEvents: [{ path: sonda, ts: reciente }, { path: real, ts: reciente }],
    iterations: { 1: { ts: new Date(Date.now() - 60000).toISOString(), filesSnapshot: [real] } },
  });
  fs.writeFileSync(real, '// fix\n');

  const out = reloop(repo, home);
  assert.ok(!out.delta_files.includes(sonda), `la sonda de /tmp no es trabajo del repo: ${out.delta_files.join(', ')}`);
  assert.ok(out.delta_files.some((f) => f.endsWith('PluginManager.cs')), 'el arreglo de verdad sigue en el delta');
});

test('la story en un repo de specs aparte SÍ cuenta en el delta (no es «fuera del repo»)', () => {
  const repo = mkRepoGit();
  const specs = fs.mkdtempSync(path.join(os.tmpdir(), 'specs-aparte-'));
  const story = path.join(specs, 'story-9.3.1.md');
  fs.writeFileSync(story, fs.readFileSync(path.join(repo, 'story.md')));
  const real = path.join(repo, 'src', 'PluginManager.cs');
  const home = mkHome({
    storyId: '9.3.1', repoPath: repo,
    filesTouched: [real, story],
    fileEvents: [{ path: story, ts: new Date(Date.now() + 1000).toISOString() }],
    iterations: { 1: { ts: new Date(Date.now() - 60000).toISOString(), filesSnapshot: [real] } },
  });
  fs.writeFileSync(real, '// fix\n');
  const r = spawnSync(process.execPath,
    [PIPELINE, 'smart-reloop', '--iter', '2', '--repo', repo, '--story', story, '--files', 'src/PluginManager.cs'],
    { encoding: 'utf8', env: { ...process.env, ...fakeHomeEnv(home), CLAUDE_CODE_SESSION_ID: SID } });
  assert.equal(r.status, 0, `stderr: ${r.stderr}`);
  const out = JSON.parse(r.stdout);
  assert.ok(out.delta_files.includes(story), `editar la story es trabajo de la corrida: ${out.delta_files.join(', ')}`);
});

test('un fix en `.js` NO saltea a los advisors de código (el arnés es JavaScript)', () => {
  // 🔴 La superficie auditada de security-basics y silent-failure-hunter tiene que incluir `.js`, no
  // sólo `.cs/.ts/.tsx`. El arnés mismo es JavaScript sin transpilar: sin eso, varios re-loops
  // seguidos saltearían a los dos advisors por «superficie no tocada», aunque el hallazgo del
  // cazador de fallos silenciosos se arregle justamente en un `.js`.
  // O sea: el advisor que encontró el bug no volvería a mirar su propio fix.
  const repo = mkRepoGit();
  const real = path.join(repo, 'src', 'medidor.js');
  fs.writeFileSync(real, '// fix del catch mudo\n');
  const home = mkHome({
    storyId: '9.4', repoPath: repo,
    filesTouched: [real],
    iterations: { 1: { ts: new Date(Date.now() - 60000).toISOString(), filesSnapshot: [] } },
  });

  const out = reloop(repo, home, 'src/medidor.js');
  const salteados = (out.skipped || []).map((s) => s.name);
  for (const advisor of ['tycon-plugin-security-basics', 'tycon-silent-failure-hunter']) {
    assert.ok(!salteados.includes(advisor),
      `${advisor} se salteó con un .js en el delta — razón: ` +
      `${(out.skipped || []).find((s) => s.name === advisor)?.reason}`);
  }
});

test('un `--repo` relativo no inventa ceguera (force-full falso en cada iteración)', () => {
  const repo = mkRepoGit();
  const real = path.join(repo, 'src', 'PluginManager.cs');
  const home = mkHome({
    storyId: '9.3.1', repoPath: repo,
    filesTouched: [real],
    iterations: { 1: { ts: new Date(Date.now() - 60000).toISOString(), filesSnapshot: [real] } },
  });
  fs.writeFileSync(real, '// fix\n');
  const r = spawnSync(process.execPath,
    [PIPELINE, 'smart-reloop', '--iter', '2', '--repo', '.', '--story', path.join(repo, 'story.md'),
      '--files', 'src/PluginManager.cs'],
    { encoding: 'utf8', cwd: repo, env: { ...process.env, ...fakeHomeEnv(home), CLAUDE_CODE_SESSION_ID: SID } });
  const out = JSON.parse(r.stdout);
  assert.notEqual(out.ledger_blind, true,
    'comparar strings sin resolver hacía que `--repo .` no matcheara ninguna entrada del registro');
});

// ── La foto es de la vuelta; la versión que vio cada revisor, no ──────────────────
// 🔴 La foto de la vuelta se toma sola al lanzar el ÚLTIMO revisor. Un arreglo hecho
// mientras corrían los revisores, pero ANTES de ese último lanzamiento, queda adentro de la foto: el
// delta de la vuelta siguiente no lo trae, y el revisor que se había lanzado ANTES del arreglo —que
// nunca lo vio— se saltea por «superficie no tocada». La corrección mira, por revisor, cuándo se
// lanzó (el registro de lanzamientos que escribe el hook, no algo que el agente tipea), y trata como
// no visto todo lo editado después de ESE lanzamiento.
// Caso que cubre: `security-basics` (lanzado a t1, arreglo a t2, último revisor y foto a t3) saldría en
// `skipped` con «superficie no tocada».

/** Registro de lanzamientos de la sesión, como lo escribe on-advisor-run.js. */
function escribirRegistro(home, lineas) {
  const dir = path.join(home, '.claude', '.tycon-pipeline', 'advisor-runs');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${SID}.jsonl`), lineas.map((l) => JSON.stringify(l)).join('\n') + '\n');
}

test('un arreglo hecho entre dos lanzamientos re-corre al revisor que se lanzó antes, y sólo a ése', () => {
  const repo = mkRepoGit();
  const real = path.join(repo, 'src', 'PluginManager.cs');
  const A = 'tycon-plugin-security-basics';
  const B = 'tycon-silent-failure-hunter';          // también audita .cs (uno del núcleo: el de .NET viaja con su paquete)
  const base = Date.now() - 120000;
  const t = (s) => new Date(base + s * 1000).toISOString();
  // t0 arranca la vuelta 1 · t10 se lanza A · t20 se arregla el archivo · t30 se lanza B (el último) y sale la foto.
  // (con un `try`: así el set trae también al de fallos silenciosos, el segundo revisor que audita .cs)
  fs.writeFileSync(real, '// arreglo hecho mientras A ya estaba corriendo\ntry { Run(); } catch (Exception e) { Log(e); }\n');
  const seg = (base + 20000) / 1000;
  fs.utimesSync(real, seg, seg);
  const home = mkHome({
    storyId: '9.3.1', repoPath: repo,
    filesTouched: [real],
    fileEvents: [{ path: real, ts: t(20) }],
    iterations: { 1: { ts: t(30.3), filesSnapshot: [real] } },
  });
  escribirRegistro(home, [
    { ts: t(0), event: 'step5-start', iter: 1, expected: [A, B], mode: 'advisors' },
    { ts: t(10), advisor: A, story: '9.3.1', repo },
    { ts: t(30), advisor: B, story: '9.3.1', repo },
    { ts: t(30.2), event: 'auto-snapshot', iter: 1 },
  ]);

  const out = reloop(repo, home);
  assert.equal(out.mode, 'smart-reloop');
  assert.ok(out.rerun.includes(A),
    `${A} se lanzó ANTES del arreglo y nunca lo vio — skipped: ${JSON.stringify(out.skipped.find((s) => s.name === A))}`);
  assert.ok(out.skipped.some((s) => s.name === B),
    `${B} se lanzó DESPUÉS del arreglo: re-correrlo sería gastar de más — rerun: ${out.rerun.join(', ')}`);
  assert.ok((out.no_vistos_por_revisor || {})[A], 'y la salida dice qué archivos no vio cada revisor');
});

// ── Lo que el pipeline escribe en .advisors/ no es trabajo del repo ─────────────────────

/**
 * Una vuelta 2 armada a mano: la vuelta 1 arrancó y sacó su foto; después, si `informes`, el pipeline escribió sus
 * informes en la carpeta de la ejecución (registro de ediciones, disco y git los ven), y si `arreglo`, se editó el .cs.
 */
function vuelta2({ informes, arreglo }) {
  const repo = mkRepoGit();
  const real = path.join(repo, 'src', 'PluginManager.cs');
  const base = Date.now() - 120000;
  const t = (s) => new Date(base + s * 1000).toISOString();
  const seg = (s) => (base + s * 1000) / 1000;
  fs.utimesSync(real, seg(-10), seg(-10));
  const filesTouched = [real];
  const fileEvents = [];
  if (arreglo) {
    fs.writeFileSync(real, '// arreglado\n');
    fs.utimesSync(real, seg(40), seg(40));
    fileEvents.push({ path: real, ts: t(40) });
  }
  if (informes) {
    const run = path.join(repo, '.advisors', 'pipeline-runs', '9.3.1-x');
    fs.mkdirSync(path.join(run, 'step-05-advisor-reports'), { recursive: true });
    for (const [i, f] of ['findings.json', 'review-roster.json', path.join('step-05-advisor-reports', 'seguridad.md'), 'medicion-resumen.md'].entries()) {
      const p = path.join(run, f);
      fs.writeFileSync(p, f.endsWith('.json') ? '[]\n' : '# informe\n');
      fs.utimesSync(p, seg(45 + i), seg(45 + i));
      filesTouched.push(p);
      fileEvents.push({ path: p, ts: t(45 + i) });
    }
  }
  const home = mkHome({
    storyId: '9.3.1', repoPath: repo, filesTouched, fileEvents,
    iterations: { 1: { ts: t(30.3), filesSnapshot: [real] } },
  });
  escribirRegistro(home, [
    { ts: t(0), event: 'step5-start', iter: 1, expected: [], mode: 'advisors' },
    { ts: t(30.2), event: 'auto-snapshot', iter: 1 },
  ]);
  return reloop(repo, home);
}

test('T2 SmartReloop_SoloArchivosDeLaEjecucion_NoRepiteRevisores @story-8.102 @ac-2', () => {
  const sin = vuelta2({ informes: false, arreglo: false });
  const con = vuelta2({ informes: true, arreglo: false });
  assert.deepEqual(con.rerun, sin.rerun, `los informes de .advisors/ no repiten revisores — delta: ${JSON.stringify(con.delta_files)}`);
  assert.ok(!(con.delta_files || []).some((f) => f.includes(`${path.sep}.advisors${path.sep}`)), JSON.stringify(con.delta_files));
  assert.notEqual(con.ledger_blind, true, 'git que ve sólo informes no es un registro ciego');
});

test('T3 SmartReloop_JsRealMasInformes_SoloLoDelJs @story-8.102 @ac-3', () => {
  const solo = vuelta2({ informes: false, arreglo: true });
  const con = vuelta2({ informes: true, arreglo: true });
  assert.ok(solo.rerun.length > 0, 'el arreglo del .cs repite a quien lo audita');
  assert.deepEqual(con.rerun, solo.rerun, `con informes al lado, los mismos revisores que con el arreglo solo — delta: ${JSON.stringify(con.delta_files)}`);
});

test('SmartReloop_SinCodigoEnElCambio_NadieRepite — la historia y su carpeta qa sola no repiten revisores; queda anotado', () => {
  const repo = mkRepoGit();
  const real = path.join(repo, 'src', 'PluginManager.cs');
  const story = path.join(repo, 'story.md');
  const pasos = path.join(repo, 'qa', '9.3.1-pasos.md');
  fs.mkdirSync(path.dirname(pasos), { recursive: true });
  const base = Date.now() - 120000;
  const t = (s) => new Date(base + s * 1000).toISOString();
  const seg = (s) => (base + s * 1000) / 1000;
  fs.utimesSync(real, seg(-10), seg(-10));
  fs.appendFileSync(story, 'runtime_not_verifiable: x\n');
  fs.writeFileSync(pasos, '## AC 1\n');
  for (const f of [story, pasos]) fs.utimesSync(f, seg(40), seg(40));
  const home = mkHome({
    storyId: '9.3.1', repoPath: repo, filesTouched: [real, story, pasos],
    fileEvents: [{ path: story, ts: t(40), code: false }, { path: pasos, ts: t(41), code: false }],
    iterations: { 1: { ts: t(30.3), filesSnapshot: [real] } },
  });
  escribirRegistro(home, [
    { ts: t(0), event: 'step5-start', iter: 1, expected: [], mode: 'advisors' },
    { ts: t(30.2), event: 'auto-snapshot', iter: 1 },
  ]);
  const out = reloop(repo, home);
  assert.ok(out.delta_files.includes(story), JSON.stringify(out.delta_files));
  assert.deepEqual(out.rerun, [], `sin código en el cambio no se repite nadie: ${JSON.stringify(out.rerun_reasons)}`);
  assert.notEqual(out.suspect_empty_delta, true);
  assert.equal(out.no_code_delta, true);
  const log = fs.readFileSync(path.join(home, '.claude', '.tycon-pipeline', 'gates.log'), 'utf8');
  const entry = log.trim().split('\n').map((l) => JSON.parse(l)).find((e) => e.check === 'smart-reloop-sin-codigo');
  assert.ok(entry, 'la vuelta que se cierra sola queda anotada');
  assert.equal(entry.iter, 2);
});

// ── Las vueltas miran lo que cambió: el corte en el primer revisor, «Preparar» otra vez y el lanzamiento sin corrida ──

/**
 * Una vuelta 1 con un arreglo entre lanzamientos: A se lanza a t10, se edita `archivo` a t20 (en el repo del código), B se lanza a t30 (el
 * último) y la foto sale a t30.3; a t40 se edita la historia, que vive en un repo de specs aparte.
 */
function vueltaDel15({ archivo = path.join('src', 'PluginManager.cs'), contenido = '// arreglo\ntry { Run(); } catch (Exception e) { Log(e); }\n', editaEn = 20, registro = null } = {}) {
  const repo = mkRepoGit();
  const specs = fs.mkdtempSync(path.join(os.tmpdir(), 'specs-8288-'));
  const story = path.join(specs, 'story-9.3.1.md');
  fs.writeFileSync(story, fs.readFileSync(path.join(repo, 'story.md')));
  const real = path.join(repo, 'src', 'PluginManager.cs');
  const editado = path.join(repo, archivo);
  const A = 'tycon-plugin-security-basics';
  const B = 'tycon-silent-failure-hunter';
  const base = Date.now() - 120000;
  const t = (s) => new Date(base + s * 1000).toISOString();
  const seg = (s) => (base + s * 1000) / 1000;
  fs.writeFileSync(real, '// base\ntry { Run(); } catch (Exception e) { Log(e); }\n');
  fs.utimesSync(real, seg(-10), seg(-10));
  fs.mkdirSync(path.dirname(editado), { recursive: true });
  fs.writeFileSync(editado, contenido);
  fs.utimesSync(editado, seg(editaEn), seg(editaEn));
  fs.appendFileSync(story, 'texto nuevo de la historia\n');
  fs.utimesSync(story, seg(40), seg(40));
  const home = mkHome({
    storyId: '9.3.1', repoPath: repo, storyPath: story,
    filesTouched: [real, editado, story],
    fileEvents: [{ path: editado, ts: t(editaEn) }, { path: story, ts: t(40), code: false }],
    iterations: { 1: { ts: t(30.3), filesSnapshot: [real] } },
  });
  escribirRegistro(home, registro ? registro({ t, A, B, repo }) : [
    { ts: t(0), event: 'step5-start', iter: 1, expected: [A, B], mode: 'advisors' },
    { ts: t(10), advisor: A, story: '9.3.1', repo },
    { ts: t(30), advisor: B, story: '9.3.1', repo },
    { ts: t(30.2), event: 'auto-snapshot', iter: 1 },
  ]);
  const r = spawnSync(process.execPath,
    [PIPELINE, 'smart-reloop', '--iter', '2', '--repo', repo, '--story', story, '--files', 'src/PluginManager.cs'],
    { encoding: 'utf8', env: { ...process.env, ...fakeHomeEnv(home), CLAUDE_CODE_SESSION_ID: SID } });
  assert.equal(r.status, 0, `stderr: ${r.stderr}`);
  const log = (() => { try { return fs.readFileSync(path.join(home, '.claude', '.tycon-pipeline', 'gates.log'), 'utf8'); } catch { return ''; } })();
  return { out: JSON.parse(r.stdout), stderr: r.stderr, editado, story, A, B, cerroSola: log.split('\n').some((l) => l.includes('smart-reloop-sin-codigo')) };
}

// T1 SmartReloop_CodeBetweenLaunches_ReRunsEarlyReviewers — @story-8.288 @ac-1
// 🔴 Falla con: cortar el delta en el último revisor (o en la foto), que deja afuera el arreglo hecho entre los
// lanzamientos y cierra la vuelta sola con sólo el texto de la historia.
test('T1 SmartReloop_CodeBetweenLaunches_ReRunsEarlyReviewers @story-8.288 @ac-1', () => {
  const { out, editado, A, B, cerroSola } = vueltaDel15();
  assert.ok(out.delta_files.includes(editado), `el arreglo está en el delta: ${JSON.stringify(out.delta_files)}`);
  assert.equal(cerroSola, false, 'la vuelta no se cierra sola');
  assert.ok(out.rerun.includes(A), `${A} se lanzó antes del arreglo y se re-corre — rerun: ${out.rerun.join(', ')}`);
  assert.ok(out.skipped.some((s) => s.name === B), `${B} se lanzó después del arreglo: ya lo vio — rerun: ${out.rerun.join(', ')}`);
  assert.ok((out.no_vistos_por_revisor[A] || []).includes(editado), 'la salida dice qué no vio el que se lanzó antes');
});

// 🔴 Falla con: decidir el cierre sin código sólo por el delta: lo editado antes del primer lanzamiento queda afuera del
// corte, y el revisor que esa vuelta salteó no lo vio nunca.
test('T1 SmartReloop_SkippedReviewerHasUnseenCode_DoesNotClose @story-8.288 @ac-1', () => {
  const { out, B, cerroSola } = vueltaDel15({ editaEn: 5, registro: ({ t, A, repo }) => [
    { ts: t(0), event: 'step5-start', iter: 1, expected: [A], mode: 'advisors' },
    { ts: t(10), advisor: A, story: '9.3.1', repo },
    { ts: t(30.2), event: 'auto-snapshot', iter: 1 },
  ] });
  assert.equal(cerroSola, false, 'un revisor tiene código sin ver: la vuelta no se cierra sola');
  assert.ok(out.rerun.includes(B), `${B} estaba salteado y no vio lo editado — rerun: ${out.rerun.join(', ')}`);
});

// 🔴 Falla con: leer como hora de lanzamiento el renglón de `reviewers-run`, que se escribe al terminar el proceso.
test('T1 SmartReloop_ReviewerProcessLine_UsesItsStartTime @story-8.288 @ac-1', () => {
  const uno = vueltaDel15({ registro: ({ t, A, B, repo }) => [
    { ts: t(0), event: 'step5-start', iter: 1, expected: [A, B], mode: 'reviewers-run' },
    { ts: t(10), lanzado_ts: t(5), launcher: 'pipeline', advisor: A, story: '9.3.1', repo },
    { ts: t(30), lanzado_ts: t(5), launcher: 'pipeline', advisor: B, story: '9.3.1', repo },
  ] });
  assert.deepEqual([uno.A, uno.B].filter((a) => !uno.out.rerun.includes(a)), [], `los dos arrancaron antes del arreglo — rerun: ${uno.out.rerun.join(', ')}`);
  const viejo = vueltaDel15({ registro: ({ t, A, B, repo }) => [
    { ts: t(0), event: 'step5-start', iter: 1, expected: [A, B], mode: 'reviewers-run' },
    { ts: t(30), launcher: 'pipeline', advisor: B, story: '9.3.1', repo },
    { ts: t(10), advisor: A, story: '9.3.1', repo },
  ] });
  assert.ok(viejo.out.rerun.includes(viejo.B), 'un renglón del proceso sin su arranque no dice qué vio: se re-corre');
});

// 🔴 Falla con: contar como «foto tardía» lo editado entre lanzamientos, que algún revisor sí vio.
test('T1 SmartReloop_FixBetweenLaunches_IsNotALateSnapshot @story-8.288 @ac-1', () => {
  const normal = vueltaDel15();
  assert.ok(!normal.out.suspect_late_snapshot, 'el arreglo entre lanzamientos no es una foto tardía');
  assert.doesNotMatch(normal.stderr, /tapó/);
  const tardia = vueltaDel15({ editaEn: 30.1 });
  assert.ok(tardia.out.suspect_late_snapshot, 'lo editado entre el último lanzamiento y la foto sí lo es');
  assert.ok(tardia.out.late_snapshot_files.includes(tardia.editado));
});

// T2 SmartReloop_OnlyTestsAndStoryText_ClosesItself — @story-8.288 @ac-2
// 🔴 Falla con: que el corte nuevo cuente como código una prueba editada entre los lanzamientos.
test('T2 SmartReloop_OnlyTestsAndStoryText_ClosesItself @story-8.288 @ac-2', () => {
  const { out, cerroSola } = vueltaDel15({ archivo: path.join('tests', 'PluginManager.test.js'), contenido: 'test("x", () => {});\n' });
  assert.equal(cerroSola, true, `sólo pruebas y texto de la historia: se cierra sola — rerun: ${out.rerun.join(', ')}`);
  assert.deepEqual(out.rerun, []);
});

// T3 PrepareCommit_StoryTextAfterReviewers_NoNewRound — @story-8.288 @ac-3 @ac-4
// 🔴 Falla con: decidir «Preparar» otra vez sólo por horas (una vuelta que se cerró sola lo pide) o por `fileEvents`
// (no ve lo editado por consola y una vuelta posterior sin código lo taparía).
test('T3 PrepareCommit_StoryTextAfterReviewers_NoNewRound @story-8.288 @ac-3 @ac-4', () => {
  const S = require(path.join(SCRIPTS, 'lib', 'steps.js'));
  const T0 = Date.parse('2026-11-15T19:00:00Z');
  const at = (min) => new Date(T0 + min * 60000).toISOString();
  const m = (extra) => ({
    storyId: '9.3.1', stepScheme: S.SCHEME, stepsCompleted: S.STEPS.map((s) => s.id), stepsPending: [],
    stepTimings: { reviewers: { startedAt: at(10), completedAt: at(20), lastCompletedAt: at(32), rounds: 2 }, findings: { completedAt: at(22) }, 'prepare-commit': { completedAt: at(25) } },
    ...extra,
  });
  // la vuelta de después de «Preparar» se cerró sola (sólo texto de la historia): ningún revisor se lanzó después
  assert.equal(S.prepareCommitStale(m({ ultimoRevisorTs: at(15) })), false, 'sólo texto de la historia: no se prepara de nuevo');
  // un revisor se lanzó después de «Preparar» (hubo código), aunque después venga otra vuelta sin código
  assert.equal(S.prepareCommitStale(m({ ultimoRevisorTs: at(28) })), true, 'con código revisado después: se prepara de nuevo');
  // sin la marca (un marcador de antes), como hoy: por horas
  assert.equal(S.prepareCommitStale(m({})), true, 'sin la marca, como hoy');
  assert.equal(S.prepareCommitStale(m({ ultimoRevisorTs: 'no es una hora' })), true, 'con la marca ilegible, como hoy');
});

// T8 AdvisorRun_WithoutRun_LogsWhy — @story-8.288 @ac-10
// 🔴 Falla con: que el lanzamiento de un revisor sin corrida (sin repo o sin historia) salga callado.
test('T8 AdvisorRun_WithoutRun_LogsWhy @story-8.288 @ac-10', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'unbound-home-'));
  const sinGit = fs.mkdtempSync(path.join(os.tmpdir(), 'unbound-cwd-'));
  const repo = mkRepoGit();
  const lanzar = (cwd, agente) => {
    const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: 's-unbound', TYCON_AUTO_SNAPSHOT: '0' };
    delete env.TYCON_HOME;
    const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'on-advisor-run.js')], {
      cwd, env, encoding: 'utf8',
      input: JSON.stringify({ tool_name: 'Agent', session_id: 's-unbound', cwd, tool_input: { subagent_type: agente, prompt: 'x' } }),
    });
    assert.equal(r.status, 0, r.stderr);
  };
  lanzar(sinGit, 'tycon-plugin-security-basics');
  lanzar(repo, 'tycon-silent-failure-hunter');
  lanzar(repo, 'Explore');
  const estado = require(path.join(SCRIPTS, 'lib', 'state-dir.js')).stateDir(home);
  const lineas = fs.readFileSync(path.join(estado, 'advisor-runs', 's-unbound.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lineas.length, 3, 'un renglón por lanzamiento: el motivo no agrega otro');
  const sueltos = lineas.filter((l) => l.sin_corrida);
  assert.deepEqual(sueltos.map((l) => l.advisor).sort(), ['tycon-plugin-security-basics', 'tycon-silent-failure-hunter'], 'los dos revisores sin corrida dicen por qué; la exploración no');
  assert.match(sueltos.find((l) => l.advisor === 'tycon-plugin-security-basics').sin_corrida, /sin repo/);
  assert.match(sueltos.find((l) => l.advisor === 'tycon-silent-failure-hunter').sin_corrida, /sin historia/);
});

// ── Un revisor lanzado fuera del set de la vuelta ──────────────────────────────────────────────────────────────────
// La vuelta abierta: su `step5-start` con el set que calculó «Revisores» (sin `expected`, ninguna vuelta abierta).
// Después, cada lanzamiento por el gancho de salida y su cierre por el gancho de llegada, como en Claude Code.
function vueltaAbierta(expected) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fuera-set-home-'));
  const repo = mkRepoGit();
  const sid = 's-fuera-set';
  const estado = require(path.join(SCRIPTS, 'lib', 'state-dir.js')).stateDir(home);
  fs.mkdirSync(path.join(estado, 'advisor-runs'), { recursive: true });
  if (expected) fs.writeFileSync(path.join(estado, 'advisor-runs', `${sid}.jsonl`), `${JSON.stringify({ ts: new Date().toISOString(), event: 'step5-start', expected })}\n`);
  const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: sid, TYCON_AUTO_SNAPSHOT: '0' };
  delete env.TYCON_HOME;
  const lanzar = (agente, toolUseId) => {
    const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'on-advisor-run.js')], { cwd: repo, env, encoding: 'utf8',
      input: JSON.stringify({ tool_name: 'Agent', session_id: sid, cwd: repo, tool_use_id: toolUseId, tool_input: { subagent_type: agente, prompt: 'x' } }) });
    assert.equal(r.status, 0, r.stderr);
  };
  const cerrar = (agente, texto) => {
    const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'on-advisor-done.js')], { cwd: repo, env, encoding: 'utf8',
      input: JSON.stringify({ hook_event_name: 'SubagentStop', session_id: sid, agent_type: agente, last_assistant_message: texto }) });
    assert.equal(r.status, 0, r.stderr);
  };
  const rc = require(path.join(SCRIPTS, 'lib', 'reported-criticals.js'));
  const registro = () => rc.readSession(estado, require(path.join(SCRIPTS, 'lib', 'session-id.js')).sessionIdFileKey(sid));
  return { lanzar, cerrar, registro, rc };
}

// 🔴 Falla con: el revisor de código lanzado a mano para confirmar un arreglo, fuera del set de la vuelta, no dejaba su
//    lanzamiento: su reporte no se anotaba, su «cerrado» no contaba y el cierre pedía una exención del dueño.
test('T1 AdvisorRun_OutsideSet_LeavesTrace @story-8.303 @ac-1 — el revisor de código fuera del set queda en la vuelta, marcado, y su cierre cuenta', () => {
  const v = vueltaAbierta(['tycon-plugin-security-basics']);
  v.lanzar('tycon-plugin-security-basics', 'tu-1');
  v.lanzar('tycon-silent-failure-hunter', 'tu-2');
  const lanzados = v.registro().filter((l) => l.kind === 'launched');
  assert.deepEqual(lanzados.map((l) => l.advisor), ['tycon-plugin-security-basics', 'tycon-silent-failure-hunter']);
  assert.equal(lanzados[0].outside_set, undefined, 'el del set no lleva la marca');
  assert.equal(lanzados[1].outside_set, true, 'el de afuera lleva la marca «fuera del set»');
  // su reporte se anota como el de cualquier revisor de la vuelta, y el cruce no le pide nada más
  v.cerrar('tycon-silent-failure-hunter', 'Revisé el arreglo: sin fallos silenciosos.\nVeredicto: limpio');
  v.cerrar('tycon-plugin-security-basics', 'Veredicto: limpio');
  const rep = v.registro().find((l) => l.kind === 'report' && l.advisor === 'tycon-silent-failure-hunter');
  assert.ok(rep && rep.readable, JSON.stringify(rep));
  const x = v.rc.cross({ lines: v.registro(), findings: [] });
  assert.deepEqual(x.problemas, [], JSON.stringify(x.problemas));
});

test('T2 AdvisorRun_NonReviewerAgent_NoTrace @story-8.303 @ac-2 — un agente que no revisa código no deja lanzamiento ni el cruce le pide reporte', () => {
  const v = vueltaAbierta(['tycon-plugin-security-basics']);
  // 🔴 los chequeadores de la historia tampoco: se lanzan para otra historia en medio de la vuelta (una historia de
  // seguimiento que se valida durante «Hallazgos»), y su crítico no es de ésta
  for (const agente of ['claude-code-guide', 'tycon-story-adversarial-reviewer', 'Explore', 'general-purpose', 'tycon-retrospective-capturer',
    'tycon-story-validator', 'tycon-spec-first-checker', 'tycon-ac-coverage-checker', 'tycon-deferral-tracker']) v.lanzar(agente, `tu-${agente}`);
  assert.deepEqual(v.registro().filter((l) => l.kind === 'launched'), []);
  assert.deepEqual(v.rc.cross({ lines: v.registro(), findings: [] }).problemas, []);
  // sin una vuelta abierta, tampoco un revisor de código: no hay vuelta a la que sumarlo
  const sin = vueltaAbierta(null);
  sin.lanzar('tycon-silent-failure-hunter', 'tu-x');
  assert.deepEqual(sin.registro().filter((l) => l.kind === 'launched'), []);
});

// 🔴 Falla con: una vuelta sin agentes (no deja foto) que hace caer a la siguiente al set completo, relanzando a todos los
//    revisores aunque haya una foto anterior contra la cual medir.
test('computeSmartReloop: sin la foto de la vuelta anterior (no tuvo agentes), mide contra la última que hay', () => {
  const { computeSmartReloop } = require(PIPELINE);
  const { ponerCarpetaPersonal } = require(path.join(__dirname, 'lib', 'fake-home.js'));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reloop-hueco-'));
  const f1 = path.join(tmp, 'a.mjs');
  fs.writeFileSync(f1, '// código');
  const pasado = new Date(Date.now() - 3600000).toISOString();
  // la vuelta 1 dejó foto; la 2 no tuvo agentes y no la dejó; el archivo cambió después de la foto de la 1
  const marker = { filesTouched: [f1], fileEvents: [], iterations: { '1': { ts: pasado, filesSnapshot: [f1] } } };
  const fakeHome = path.join(tmp, 'home');
  fs.mkdirSync(path.join(fakeHome, '.claude/.tycon-pipeline/active'), { recursive: true });
  fs.writeFileSync(path.join(fakeHome, '.claude/.tycon-pipeline/active/hueco-smoke.json'), JSON.stringify(marker));
  const prevSess = process.env.CLAUDE_CODE_SESSION_ID;
  const volverCasa = ponerCarpetaPersonal(fakeHome);
  process.env.CLAUDE_CODE_SESSION_ID = 'hueco-smoke';
  try {
    const out = computeSmartReloop({ repo: tmp, story: 'x', files: [f1], iter: 3, forceFullReloop: false, costTier: null });
    assert.notEqual(out.mode, 'no-prev-snapshot-fallback', `cayó al set completo con la foto de la vuelta 1 a mano: ${out.warning || ''}`);
    assert.deepEqual(out.delta_files, [f1], 'lo cambiado desde la foto de la vuelta 1');
  } finally {
    volverCasa();
    if (prevSess === undefined) delete process.env.CLAUDE_CODE_SESSION_ID;
    else process.env.CLAUDE_CODE_SESSION_ID = prevSess;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ── La foto de cada vuelta se guarda al lanzarla ─────────────────────────────
// Caso: una vuelta que no completó su ronda (o con un arreglo antes del último revisor) quedaba sin foto, y la siguiente
// re-corría el set completo de revisores con un delta vacío. Ahora la vuelta guarda su foto al lanzarse.

const leerMarcador = (home) => JSON.parse(fs.readFileSync(path.join(home, '.claude', '.tycon-pipeline', 'active', `${SID}.json`), 'utf8'));

function reloopIter(repo, home, iter) {
  const r = spawnSync(process.execPath,
    [PIPELINE, 'smart-reloop', '--iter', String(iter), '--repo', repo, '--story', path.join(repo, 'story.md'), '--files', 'src/PluginManager.cs'],
    { encoding: 'utf8', env: { ...process.env, ...fakeHomeEnv(home), CLAUDE_CODE_SESSION_ID: SID } });
  assert.equal(r.status, 0, `stderr: ${r.stderr}`);
  return { out: JSON.parse(r.stdout), stderr: r.stderr };
}

test('SmartReloop_RoundWithoutCompletion_SavesItsPhotoAtLaunch — la vuelta siguiente no cae al set completo', () => {
  const repo = mkRepoGit();
  const archivo = path.join(repo, 'src', 'PluginManager.cs');
  const home = mkHome({
    storyId: '9.3.1', repoPath: repo, storyPath: path.join(repo, 'story.md'),
    filesTouched: [archivo],
    fileEvents: [{ path: archivo, ts: new Date(Date.now() - 120000).toISOString() }],
  });
  // se lanza la vuelta 1 y ningún revisor llega a correr: no hay foto automática
  reloopIter(repo, home, 1);
  const m = leerMarcador(home);
  const foto = (m.fotosAlLanzar || {})['1'];
  assert.ok(foto && Array.isArray(foto.filesSnapshot), 'la vuelta 1 guardó su foto al lanzarse');
  // aparte: una foto en `iterations` diría que la vuelta lanzó sus revisores, y con eso se cuentan las vueltas
  assert.strictEqual((m.iterations || {})['1'], undefined);
  // un arreglo después, y la vuelta 2 calcula su delta desde esa foto
  fs.writeFileSync(archivo, '// arreglo de la vuelta 1\n');
  const { out } = reloopIter(repo, home, 2);
  assert.notEqual(out.mode, 'no-prev-snapshot-fallback', JSON.stringify(out.warning || out.mode));
  assert.ok((out.delta_files || []).some((f) => /PluginManager\.cs$/.test(f)), `el arreglo entra al delta: ${JSON.stringify(out.delta_files)}`);
});

test('SnapshotIter_AtLaunch_NeverOverwritesAnExistingPhoto', () => {
  const repo = mkRepoGit();
  const ts = new Date(Date.now() - 60000).toISOString();
  const home = mkHome({ storyId: '9.3.1', repoPath: repo, filesTouched: ['src/a.js', 'src/b.js'], fotosAlLanzar: { 2: { ts, story: '9.3.1', filesSnapshot: ['src/a.js'] } } });
  // a mano, sin el sello de la vuelta 2, no se toma; y la que había queda igual
  const r = spawnSync(process.execPath, [MARKER, 'snapshot-iter', '2', '--at-launch'], { encoding: 'utf8', env: { ...process.env, ...fakeHomeEnv(home), CLAUDE_CODE_SESSION_ID: SID } });
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /no tiene su sello/);
  assert.deepStrictEqual(leerMarcador(home).fotosAlLanzar['2'], { ts, story: '9.3.1', filesSnapshot: ['src/a.js'] });
});

test('SmartReloop_NoPreviousPhoto_FullSetWithoutOfferingALatePhoto', () => {
  const repo = mkRepoGit();
  const home = mkHome({ storyId: '9.3.1', repoPath: repo, filesTouched: [path.join(repo, 'src', 'PluginManager.cs')] });
  const { out } = reloopIter(repo, home, 2);
  assert.equal(out.mode, 'no-prev-snapshot-fallback');
  assert.doesNotMatch(out.warning, /Llamá 'marker\.js snapshot-iter/);
  assert.match(out.warning, /No la tomes ahora/);
});

const dormir = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// Caso: la vuelta 1 no se completó, y un arreglo se hizo después del sello y antes de lanzar a un revisor. Ese revisor leyó
// la copia sellada, sin el arreglo: su lanzamiento más tarde no dice que lo vio.
test('SmartReloop_PhotoAtLaunch_ReviewerLaunchedAfterAFix_DidNotSeeIt — se re-corre', () => {
  const repo = mkRepoGit();
  const archivo = path.join(repo, 'src', 'PluginManager.cs');
  fs.writeFileSync(archivo, 'try { Run(); } catch (Exception e) { }\n');
  const home = mkHome({ storyId: '9.3.1', repoPath: repo, storyPath: path.join(repo, 'story.md'), filesTouched: [archivo],
    fileEvents: [{ path: archivo, ts: new Date(Date.now() - 60000).toISOString() }] });
  const A = 'tycon-plugin-security-basics';
  const { out: o1 } = reloopIter(repo, home, 1);
  assert.ok(o1.rerun.includes(A), `el set de la vuelta 1 no trae a ${A}: ${o1.rerun}`);
  dormir(1100);
  fs.writeFileSync(archivo, 'try { Run(); } catch (Exception e) { Log(e); }\n');
  const mp = path.join(home, '.claude', '.tycon-pipeline', 'active', `${SID}.json`);
  const m = leerMarcador(home);
  m.fileEvents.push({ path: archivo, ts: new Date().toISOString() });
  fs.writeFileSync(mp, JSON.stringify(m));
  dormir(1100);
  fs.appendFileSync(path.join(home, '.claude', '.tycon-pipeline', 'advisor-runs', `${SID}.jsonl`), `${JSON.stringify({ ts: new Date().toISOString(), advisor: A, story: '9.3.1', repo })}\n`);
  const { out } = reloopIter(repo, home, 2);
  assert.ok(out.rerun.includes(A), `${A} vuelve: ${JSON.stringify((out.skipped || []).find((s) => s.name === A))}`);
});

// Caso: otra historia en la misma sesión (un cambio de historia o un `start`) deja su foto al lanzar; la de esta
// historia la reemplaza y el re-loop no usa la ajena.
test('SnapshotIter_AtLaunch_OtherStoryPhoto_IsReplacedAndNotUsed', () => {
  const repo = mkRepoGit();
  const vieja = { ts: '2026-11-01T10:00:00.000Z', story: '1.1', filesSnapshot: [] };
  const home = mkHome({ storyId: '9.3.1', repoPath: repo, filesTouched: ['src/a.js'], fotosAlLanzar: { 1: vieja } });
  const { out } = reloopIter(repo, home, 2);
  assert.equal(out.mode, 'no-prev-snapshot-fallback', 'la foto de otra historia no cuenta');
  // sellar la vuelta 1 de esta historia la reemplaza
  reloopIter(repo, home, 1);
  const nueva = leerMarcador(home).fotosAlLanzar['1'];
  assert.equal(nueva.story, '9.3.1');
  assert.notEqual(nueva.ts, vieja.ts);
});

// Caso: la ronda de la vuelta 1 se completó, pero un arreglo se hizo después del sello y antes de lanzar al último
// revisor. Ese revisor leyó la copia sellada, sin el arreglo: vuelve en la vuelta 2.
// 🔴 Falla con: el revisor lanzado después del arreglo salteado con «ya vio lo que cambió».
test('SmartReloop_RondaCompleta_RevisorLanzadoDespuesDeUnArreglo_NoLoVio', () => {
  const repo = mkRepoGit();
  const archivo = path.join(repo, 'src', 'PluginManager.cs');
  fs.writeFileSync(archivo, 'try { Run(); } catch (Exception e) { }\n');
  const home = mkHome({ storyId: '9.3.1', repoPath: repo, storyPath: path.join(repo, 'story.md'), filesTouched: [archivo],
    fileEvents: [{ path: archivo, ts: new Date(Date.now() - 60000).toISOString() }] });
  const A = 'tycon-plugin-security-basics';
  const { out: o1 } = reloopIter(repo, home, 1);
  const reg = path.join(home, '.claude', '.tycon-pipeline', 'advisor-runs', `${SID}.jsonl`);
  const otros = o1.rerun.filter((x) => x !== A);
  dormir(300);
  // el primero se lanza enseguida (lee la copia sellada)
  fs.appendFileSync(reg, `${JSON.stringify({ ts: new Date().toISOString(), advisor: otros[0], story: '9.3.1', repo })}\n`);
  dormir(1100);
  // el arreglo, en la carpeta viva, después del sello
  fs.writeFileSync(archivo, 'try { Run(); } catch (Exception e) { Log(e); }\n');
  const mp = path.join(home, '.claude', '.tycon-pipeline', 'active', `${SID}.json`);
  let m = leerMarcador(home);
  m.fileEvents.push({ path: archivo, ts: new Date().toISOString() });
  fs.writeFileSync(mp, JSON.stringify(m));
  dormir(1100);
  // el resto, y A el último: la ronda se completa y el arnés toma la foto (iterations[1]) en ese momento
  const ahora = new Date().toISOString();
  for (const x of [...otros.slice(1), A]) fs.appendFileSync(reg, `${JSON.stringify({ ts: ahora, advisor: x, story: '9.3.1', repo })}\n`);
  m = leerMarcador(home);
  m.iterations = { 1: { ts: ahora, filesSnapshot: [archivo] } };
  fs.writeFileSync(mp, JSON.stringify(m));
  dormir(300);
  const { out } = reloopIter(repo, home, 2);
  assert.ok(out.rerun.includes(A), `${A} vuelve: ${JSON.stringify((out.skipped || []).find((s) => s.name === A))}`);
});
