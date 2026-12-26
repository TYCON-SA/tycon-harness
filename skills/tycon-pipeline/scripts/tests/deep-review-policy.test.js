'use strict';
// deep-review-policy.test.js — la política del pase adversarial: el criterio de frenos y lo que pide la organización.
//
// Lo que no se puede perder:
//   · una historia que toca un freno del manifiesto de controles del repo (`scripts/ci/controls-from-base.json`) no es de
//     riesgo bajo: el criterio `sin-frenos` la hace NORMAL. `content` no cuenta; sin manifiesto, el criterio no aparece;
//     un manifiesto roto se dice y da NORMAL, sin excepción;
//   · la organización pide el pase «siempre» por argumento (el portón no lee la máquina) y entra en el mismo lugar que el
//     `always` del repo, también en una corrida liviana; el `auto` del repo gana;
//   · la organización no tiene `off`: un `off` del repo sigue siendo un pedido que, sin la firma del dueño, no saltea.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const pipeline = require('../pipeline.js');

function carpeta(t, prefijo) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefijo));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

/** Un repo con su manifiesto (null = sin manifiesto; un texto = tal cual) y su `.tycon/advisors.yaml` (opcional). */
function repoCon(t, { manifiesto, yaml } = {}) {
  const repo = carpeta(t, 'drp-repo-');
  if (manifiesto !== undefined && manifiesto !== null) {
    fs.mkdirSync(path.join(repo, 'scripts', 'ci'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'scripts', 'ci', 'controls-from-base.json'), typeof manifiesto === 'string' ? manifiesto : JSON.stringify(manifiesto));
  }
  if (yaml) {
    fs.mkdirSync(path.join(repo, '.tycon'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.tycon', 'advisors.yaml'), yaml);
  }
  return repo;
}

/** Una historia chica (riesgo bajo por tamaño) que declara `archivos`. */
function historia(repo, archivos) {
  const f = path.join(repo, 'story-9.99-prueba.md');
  fs.writeFileSync(f, [
    '---', 'story: "9.99"', 'title: "prueba"', 'status: ready-for-dev', 'files_to_modify:',
    ...archivos.map((a) => `  - ${a}   # un comentario`), '---', '', '# Story 9.99', '',
  ].join('\n'));
  return f;
}

const MANIFIESTO = {
  hook: '.githooks/pre-commit',
  controls: [
    { name: 'freno', script: 'scripts/ci/freno.js', rules: ['scripts/ci/reglas.json', { path: 'scripts/ci/opcional.json', optional: true }] },
  ],
  content: ['docs/datos.json'],
  workflows: [{ path: '.github/workflows/ci.yml', optional: true }],
};

const criterio = (rc, nombre) => rc.criteria.find((c) => c.name === nombre);

test('RiskClass_ControlFile_IsNormal @story-7.54 @ac-5 — un freno del manifiesto en el alcance da NORMAL; content no; sin manifiesto no aparece; roto se dice', (t) => {
  // 🔴 rojo: el criterio no existe, `content` cuenta como freno, aparece sin manifiesto, o un manifiesto roto tira.
  const repo = repoCon(t, { manifiesto: MANIFIESTO });
  for (const freno of ['scripts/ci/freno.js', 'scripts/ci/opcional.json', '.github/workflows/ci.yml']) {
    const rc = pipeline.computeRiskClass({ story: historia(repo, ['src/a.js', freno]), repo });
    assert.strictEqual(rc.risk, 'NORMAL', `${freno}: ${JSON.stringify(rc.criteria)}`);
    const c = criterio(rc, 'sin-frenos');
    assert.ok(c, `${freno}: el criterio aparece`);
    assert.strictEqual(c.pass, false);
    assert.match(c.detail, new RegExp(freno.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')), 'el motivo nombra el freno');
    assert.ok(!('auto_approve_plan' in rc), 'ningún plan se aprueba solo (story 1.29)');
  }
  // un archivo de content no es regla: sigue LOW
  const contenido = pipeline.computeRiskClass({ story: historia(repo, ['src/a.js', 'docs/datos.json']), repo });
  assert.strictEqual(contenido.risk, 'LOW', JSON.stringify(contenido.criteria));
  assert.strictEqual(criterio(contenido, 'sin-frenos').pass, true);
  // sin manifiesto, el criterio no aparece
  const sinManifiesto = repoCon(t, {});
  const rcSin = pipeline.computeRiskClass({ story: historia(sinManifiesto, ['scripts/ci/freno.js']), repo: sinManifiesto });
  assert.strictEqual(criterio(rcSin, 'sin-frenos'), undefined);
  assert.strictEqual(rcSin.risk, 'LOW');
  // manifiesto roto (JSON roto y sin «controls»): NORMAL con el motivo, sin excepción
  for (const roto of ['{ "controls": [', JSON.stringify({ workflows: [] })]) {
    const r = repoCon(t, { manifiesto: roto });
    let rc;
    assert.doesNotThrow(() => { rc = pipeline.computeRiskClass({ story: historia(r, ['src/a.js']), repo: r }); });
    assert.strictEqual(rc.risk, 'NORMAL', roto);
    const c = criterio(rc, 'sin-frenos');
    assert.strictEqual(c.pass, false);
    assert.match(c.detail, /no pude leer el manifiesto/);
  }
});

test('Gate_OrgAlways_RepoAutoWins_OffStillNeedsSignature @story-7.54 @ac-6 — la organización pide siempre; el auto del repo gana; el off del repo sin firma no saltea', (t) => {
  // 🔴 rojo: la política de la organización no llega al portón, no corre en una liviana, le gana al `auto` del repo, o un
  // `off` del repo saltea sin la firma.
  const repo = repoCon(t, {});
  const story = historia(repo, ['src/a.js']);
  const base = { story, repo, files: [], filesDeclarado: true };
  // de control: riesgo bajo y sin política, el pase no corre
  assert.strictEqual(pipeline.computeDeepReviewGate(base).run, false, 'sin política, riesgo bajo: no corre');
  // la organización lo pide siempre
  const siempre = pipeline.computeDeepReviewGate({ ...base, orgDeepReview: 'always' });
  assert.strictEqual(siempre.run, true, siempre.reason);
  assert.match(siempre.reason, /la organización lo pide siempre/);
  // también en una corrida liviana (la historia declara sólo documentación)
  const docs = historia(repoCon(t, {}), ['docs/guia.md']);
  const liviana = { story: docs, repo: path.dirname(docs), files: [], filesDeclarado: true };
  assert.strictEqual(pipeline.computeDeepReviewGate(liviana).run, false, 'liviana sin política: no corre');
  const livianaSiempre = pipeline.computeDeepReviewGate({ ...liviana, orgDeepReview: 'always' });
  assert.strictEqual(livianaSiempre.run, true, livianaSiempre.reason);
  assert.match(livianaSiempre.reason, /la organización lo pide siempre/);
  // `deep_review: auto` del repo gana: decide el riesgo
  const repoAuto = repoCon(t, { yaml: 'deep_review: auto\n' });
  const conAuto = pipeline.computeDeepReviewGate({ story: historia(repoAuto, ['src/a.js']), repo: repoAuto, files: [], filesDeclarado: true, orgDeepReview: 'always' });
  assert.strictEqual(conAuto.run, false, conAuto.reason);
  // `off` del repo, sin la constancia firmada: no saltea
  const repoOff = repoCon(t, { yaml: 'deep_review: off\n' });
  const conOff = pipeline.computeDeepReviewGate({ story: historia(repoOff, ['src/a.js']), repo: repoOff, files: [], filesDeclarado: true, orgDeepReview: 'always' });
  assert.strictEqual(conOff.run, true, conOff.reason);
  assert.ok(conOff.skip_request && conOff.skip_request.firmado === false, 'queda como pedido de salteo sin firma');
  // la organización no puede pedir un salteo (no hay off): un valor que no sea always no cambia nada
  assert.strictEqual(pipeline.computeDeepReviewGate({ ...base, orgDeepReview: 'off' }).run, false, 'un off no corre ni saltea: sigue el riesgo');
  assert.strictEqual(pipeline.computeDeepReviewGate({ ...base, orgDeepReview: 'off' }).skip_request, undefined);
  // no-regresión: riesgo NORMAL con auto corre como hoy
  const repoGrande = repoCon(t, {});
  const grande = historia(repoGrande, ['a.js', 'b.js', 'c.js', 'd.js', 'e.js', 'f.js', 'g.js']);
  const normal = pipeline.computeDeepReviewGate({ story: grande, repo: repoGrande, files: [], filesDeclarado: true, orgDeepReview: 'auto' });
  assert.strictEqual(normal.run, true, normal.reason);
  assert.match(normal.reason, /risk-class NORMAL/);
});

test('OrgDeepReview_BrokenTeamRepos_SaysNotRead @story-7.54 @ac-6 — un team-repos.json que no se puede usar no pierde la política sin decirlo', (t) => {
  // 🔴 rojo: con otro error en el archivo, con el JSON roto o sin el lector, la política always se pierde con value:null
  // y problem:null, y el pase decide por riesgo sin decirlo.
  const RAIZ = path.resolve(__dirname, '..', '..', '..', '..');
  const base = { version: 1, public: { platform: 'github', org: 'acme', repo: 'h' }, profile: { platform: 'github', org: 'acme', repo: 'p' }, operations: { platform: 'github', org: 'acme', repo: 'o' } };
  const arbol = (texto, { lector = true } = {}) => {
    const d = carpeta(t, 'drp-org-');
    if (lector) {
      fs.mkdirSync(path.join(d, 'scripts', 'lib'), { recursive: true });
      fs.copyFileSync(path.join(RAIZ, 'scripts', 'lib', 'team-repos.js'), path.join(d, 'scripts', 'lib', 'team-repos.js'));
    }
    if (texto !== null) fs.writeFileSync(path.join(d, 'team-repos.json'), texto);
    return d;
  };
  // de control: el archivo sano da la política, sin problema
  const sano = pipeline.orgDeepReview({ tree: arbol(JSON.stringify({ ...base, deep_review: { default: 'always' } })) });
  assert.deepStrictEqual(sano, { value: 'always', problem: null });
  // sin archivo, silencio: la organización no declaró nada
  assert.deepStrictEqual(pipeline.orgDeepReview({ tree: arbol(null) }), { value: null, problem: null });
  // otro error en el archivo, JSON roto, o el archivo sin su lector: decide el riesgo, y se dice
  for (const [caso, d] of [
    ['otra clave mala', arbol(JSON.stringify({ ...base, deep_review: { default: 'always' }, bogus_top: 1 }))],
    ['JSON roto', arbol('{ "deep_review": { "default": "always" ')],
    ['sin el lector', arbol(JSON.stringify({ ...base, deep_review: { default: 'always' } }), { lector: false })],
  ]) {
    const r = pipeline.orgDeepReview({ tree: d });
    assert.strictEqual(r.value, null, caso);
    assert.ok(r.problem, `${caso}: lo dice`);
    assert.match(r.problem, /decide el riesgo/, caso);
  }
});

// ── La matriz de la organización en el portón ───────────────────────────────────────────────────────────────────

const POL = require('../lib/review-policy.js');
const { execFileSync, spawnSync } = require('child_process');
const cfgCon = (raw = {}) => POL.normalize(raw).values;
/** Un repo git con una historia (delicada con `sensible`) y sus archivos ya escritos; `nuevo`: líneas de un archivo sin commitear. */
function repoGit(t, { archivos = ['src/a.js'], sensible = null, yaml, nuevo = 0 } = {}) {
  const repo = repoCon(t, { yaml });
  const fecha = { GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' };
  const git = (...a) => execFileSync('git', ['-C', repo, '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...a], { stdio: 'ignore', env: { ...process.env, ...fecha } });
  git('init', '-q'); git('config', 'user.email', 't@t'); git('config', 'user.name', 't');
  for (const a of archivos) { fs.mkdirSync(path.dirname(path.join(repo, a)), { recursive: true }); fs.writeFileSync(path.join(repo, a), 'x\n'); }
  const story = path.join(repo, 'story-9.98-prueba.md');
  fs.writeFileSync(story, ['---', 'story: "9.98"', 'title: "prueba"', 'status: in-progress', ...(sensible ? [`sensible: ${sensible}`] : []), 'files_to_modify:', ...archivos.map((a) => `  - ${a}`), '---', '', '# Story 9.98', ''].join('\n'));
  git('add', '.'); git('commit', '-qm', 'base');
  if (nuevo) fs.writeFileSync(path.join(repo, archivos[0]), Array.from({ length: nuevo }, (_, i) => `const v${i} = ${i};`).join('\n'));
  return { repo, story, files: archivos };
}
const gateDe = (r, extra = {}) => pipeline.computeDeepReviewGate({ story: r.story, repo: r.repo, files: r.files, filesDeclarado: true, ...extra });

test('DeepReviewGate_LaFirmaDeSaltearSigueGanando (T36) @story-8.221 @ac-27', (t) => {
  const r = repoGit(t, { sensible: 'seguridad' });
  // delicada y chica: con la matriz de fábrica corre (hoy se salteaba)
  assert.strictEqual(gateDe(r, { reviewConfig: cfgCon() }).run, true);
  const firmada = { ok: true, linea: { via: 'terminal', quien: 'dueño', ts: '2026-11-06T10:00:00Z', huella: 'abc', camino: '--no-deep-review', motivo: 'lo decidió el dueño' } };
  const v = gateDe(r, { reviewConfig: cfgCon(), adversarialSkipRecord: firmada });
  assert.strictEqual(v.run, false);
  assert.ok(v.adversarial_skip);
  assert.match(v.reason, /constancia firmada/);
});

test('DeepReviewGate_LoQueHaciaCorrerSigueHaciendoCorrer (T37) @story-8.221 @ac-27', (t) => {
  const salta = cfgCon({ deep_review: { small_routine_day: 'skip' } });
  const chica = repoGit(t);
  assert.strictEqual(gateDe(chica, { reviewConfig: salta }).run, false, 'la celda skip saltea una chica');
  assert.strictEqual(gateDe(chica, { reviewConfig: salta }).decision, 'skip');
  // lo que hacía correr sigue haciendo correr, con la celda en skip
  const compartida = repoGit(t, { yaml: 'deep_review_always_paths:\n  - src/**\n' });
  assert.strictEqual(gateDe(compartida, { reviewConfig: salta }).run, true, 'deep_review_always_paths');
  const siempre = repoGit(t, { yaml: 'deep_review: always\n' });
  assert.strictEqual(gateDe(siempre, { reviewConfig: salta }).run, true, 'el always del repo');
  for (const extra of [{ orgDeepReview: 'always' }, { deepReview: true }, { ultracode: true }]) {
    assert.strictEqual(gateDe(chica, { reviewConfig: salta, ...extra }).run, true, JSON.stringify(extra));
  }
  // el pedido sin firma no saltea lo que corre
  const delicada = repoGit(t, { sensible: 'seguridad' });
  const pedido = gateDe(delicada, { reviewConfig: salta, noDeepReview: true });
  assert.strictEqual(pedido.run, true);
  assert.ok(pedido.skip_request && pedido.skip_request.firmado === false);
  // una delicada liviana (sólo documentación): sin pase
  const docs = repoGit(t, { archivos: ['docs/guia.md'], sensible: 'seguridad' });
  const liviana = gateDe(docs, { reviewConfig: cfgCon() });
  assert.strictEqual(liviana.run, false);
  assert.strictEqual(liviana.risk, 'liviana');
  // sin --files: no medible, como hoy
  assert.strictEqual(pipeline.computeDeepReviewGate({ story: chica.story, repo: chica.repo, filesDeclarado: false, reviewConfig: salta }).run, null);
  // chica y densa: cuenta como grande, corre aunque la celda chica diga skip
  const densa = repoGit(t, { nuevo: 400 });
  const vd = gateDe(densa, { reviewConfig: salta });
  assert.strictEqual(vd.run, true, vd.reason);
  assert.strictEqual(vd.size, 'large');
  // la celda ask: no corre todavía, con la pregunta, y no es «no medible»
  const ask = gateDe(chica, { reviewConfig: cfgCon() });
  assert.strictEqual(ask.run, false);
  assert.strictEqual(ask.decision, 'ask');
  assert.match(ask.question, /review-ask --kind code/);
  // con el dueño ausente, la chica corre (de fábrica) o espera
  assert.strictEqual(gateDe(chica, { reviewConfig: cfgCon(), ownerAway: true }).run, true);
  assert.strictEqual(gateDe(chica, { reviewConfig: cfgCon({ deep_review: { small_routine_owner_away: 'wait' } }), ownerAway: true }).decision, 'wait');
  // el corte y la gravedad viajan para los args del pase
  assert.deepStrictEqual([ask.verifiers, ask.blocking_severity], ['per_lens', 'bug']);
  // la respuesta anotada para este diff decide la celda que preguntaba o esperaba; «wait» la deja esperando
  const conReview = gateDe(chica, { reviewConfig: cfgCon(), codeAnswer: 'review' });
  assert.deepStrictEqual([conReview.run, conReview.decision], [true, 'run']);
  const conSkip = gateDe(chica, { reviewConfig: cfgCon(), codeAnswer: 'skip' });
  assert.deepStrictEqual([conSkip.run, conSkip.decision], [false, 'skip']);
  const esperando = gateDe(chica, { reviewConfig: cfgCon({ deep_review: { small_routine_owner_away: 'wait' } }), ownerAway: true, codeAnswer: 'wait' });
  assert.strictEqual(esperando.decision, 'wait');
});

test('DeepReviewGate_PreguntarNoEsSaltear (T36) @story-8.221 @ac-27 — con «ask» el salteo se niega, next lo pide, y una pregunta de una ejecución cerrada no cuenta', (t) => {
  const chica = repoGit(t, { nuevo: 10 });
  const home = carpeta(t, 'drp-home-');
  const estado = path.join(home, '.claude', '.tycon-pipeline');
  fs.mkdirSync(path.join(estado, 'active'), { recursive: true });
  const sid = 'ses-preguntar';
  const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: sid, TYCON_PROFILE: '0', TYCON_LANE_LLM: '0' };
  for (const k of ['TYCON_HOME', 'TYCON_SESSION_ID', 'CODEX_SESSION_ID', 'TYCON_GUIDES_DIR']) delete env[k];
  const correr = (script, args) => spawnSync(process.execPath, [path.join(__dirname, '..', script), ...args], { cwd: chica.repo, env, encoding: 'utf8' });
  const archivos = chica.files.map((f) => path.join(chica.repo, f));
  // una pregunta del código de hace 26 h, de una ejecución ya cerrada (sin marcador): no hace al dueño ausente
  // stable-data: el gate corre en otro proceso con el reloj real, así que la pregunta se fecha 26 h antes de ahora
  fs.appendFileSync(path.join(estado, 'gates.log'), `${JSON.stringify({ ts: new Date(Date.now() - 26 * 3600000).toISOString(), name: 'review-ask', status: 'ok', sesion: sid, kind: 'code', huella: 'h-vieja' })}\n`);
  const gate = correr('pipeline.js', ['deep-review-gate', '--repo', chica.repo, '--story', chica.story, '--files', ...archivos]);
  assert.strictEqual(gate.status, 0, gate.stderr);
  const v = JSON.parse(gate.stdout);
  assert.deepStrictEqual([v.run, v.decision], [false, 'ask'], v.reason);
  // con una ejecución abierta, el salteo se niega mientras la pregunta no tenga respuesta
  const set = correr('marker.js', ['set', JSON.stringify({ storyId: '9.98', storyPath: chica.story, repoPath: chica.repo })]);
  assert.strictEqual(set.status, 0, set.stderr);
  const salteo = correr('marker.js', ['mark-adversarial-skipped', '--files', ...archivos]);
  assert.strictEqual(salteo.status, 3, salteo.stderr);
  assert.match(salteo.stderr, /no saltea el pase, pide preguntarle a la persona/);
  assert.ok(!JSON.parse(fs.readFileSync(path.join(estado, 'active', `${sid}.json`), 'utf8')).deepReviewDone, 'no quedó sellado');
});

test('OrgDeepReview_UnaClaveMalaNoTiraLaPolitica (T37) @story-8.221 @ac-26 @ac-27', (t) => {
  const arbol = carpeta(t, 'drp-arbol-');
  fs.symlinkSync(path.join(__dirname, '..', '..', '..', '..', 'scripts'), path.join(arbol, 'scripts'));
  fs.writeFileSync(path.join(arbol, 'team-repos.json'), JSON.stringify({ repos: [], deep_review: { default: 'always', small_max_files: 99 } }));
  const r = pipeline.orgDeepReview({ tree: arbol });
  assert.strictEqual(r.value, 'always', JSON.stringify(r));
  assert.match(r.problem || '', /small_max_files/);
});

test('WriteFindings_ElCorteDeGravedadDelPase (T57) @story-8.221 @ac-45', () => {
  const sev = (raw, corte) => pipeline.normalizeFindingRecord({ rule_id: 'ADV-1', advisor: 'orquestador', file: 'a.js', ...raw }, [], { corte }).severity;
  // de fábrica, sólo un bug confirmado es CRITICAL; robustez y detalle, WARNING
  assert.deepStrictEqual(['bug', 'robustness', 'nit'].map((s) => sev({ adjusted_severity: s }, 'bug')), ['CRITICAL', 'WARNING', 'WARNING']);
  // con el corte en robustness o all, también frenan
  assert.deepStrictEqual(['bug', 'robustness', 'nit'].map((s) => sev({ adjusted_severity: s }, 'robustness')), ['CRITICAL', 'CRITICAL', 'WARNING']);
  assert.deepStrictEqual(['bug', 'robustness', 'nit'].map((s) => sev({ severity: s }, 'all')), ['CRITICAL', 'CRITICAL', 'CRITICAL']);
  // un hallazgo de un revisor (no del pase) conserva la suya
  assert.strictEqual(sev({ severity: 'critical' }, 'bug'), 'CRITICAL');
  assert.strictEqual(sev({ severity: 'warning' }, 'all'), 'WARNING');
});

test('DeepReviewGate_Suspendido_SoloEnElRepoDeLaLista (T-1257) — suspendido, en el repo del arnés no corre ni lo delicado ni el always; en uno de producto nada cambia', (t) => {
  // 🔴 rojo: el pase corre en el repo del arnés suspendido, o deja de correr en un repo de producto.
  const { execFileSync } = require('child_process');
  const conOrigin = (repo, nombre) => {
    execFileSync('git', ['init', '-q', repo], { stdio: 'ignore', windowsHide: true });
    execFileSync('git', ['-C', repo, 'remote', 'add', 'origin', `https://github.com/acme/${nombre}.git`], { stdio: 'ignore', windowsHide: true });
    return repo;
  };
  const suspension = { activa: true, hasta: '2099-01-01', repos: ['tycon-harness'] };
  const arnes = conOrigin(repoCon(t, { yaml: 'deep_review: always\n' }), 'tycon-harness');
  const producto = conOrigin(repoCon(t, { yaml: 'deep_review: always\n' }), 'acme-product');
  const caso = (repo, extra = {}) => pipeline.computeDeepReviewGate({ story: historia(repo, ['src/a.js']), repo, files: [], filesDeclarado: true,
    delicate: { value: true, rule: 'controles', reason: 'prueba' }, orgDeepReview: 'always', suspension, ...extra });
  const enElArnes = caso(arnes);
  assert.strictEqual(enElArnes.run, false, enElArnes.reason);
  assert.strictEqual(enElArnes.risk, 'suspendido');
  assert.match(enElArnes.reason, /modo suspendido/);
  assert.strictEqual(caso(arnes, { deepReview: true }).run, true, 'un pedido explícito lo corre igual');
  assert.strictEqual(caso(producto).run, true, 'en un repo de producto corre como siempre');
  assert.strictEqual(caso(arnes, { suspension: { ...suspension, activa: false } }).run, true, 'vencida corre como siempre');
  // 🔴 T-1281: producción y lo demás de riesgo alto corren el pase con la suspensión; sólo los controles lo saltean
  for (const rule of ['produccion', 'rutas-sensibles', 'no-pude-saber']) {
    assert.strictEqual(caso(arnes, { delicate: { value: true, rule, reason: 'prueba' } }).run, true, `${rule}: corre con la suspensión`);
  }
  // en el camino corto (con archivos), la misma regla del freno de guardar
  const deProd = caso(arnes, { delicate: undefined, files: [require('path').join(arnes, 'scripts', 'production', 'consulta.js')] });
  assert.strictEqual(deProd.run, true, `producción del carril: corre (${deProd.reason})`);
});

test('DeepReviewGate_RepoDelArnes_SinFecha_LoDiceLaLista — sin suspensión, en el arnés y en su perfil el pase lo decide la lista de suspension.js', (t) => {
  // 🔴 rojo: pedir el pase de los controles en el arnés, dejar de pedirlo en los otros dos repos o en un producto, saltear
  // producción, o que con la lista vacía una historia común o de los controles pierda el pase.
  const { execFileSync } = require('child_process');
  const ROOT_ARNES = path.join(__dirname, '..', '..', '..', '..');
  const TC = require(path.join(ROOT_ARNES, 'scripts', 'lib', 'tycon-config.js'));
  const S = require(path.join(ROOT_ARNES, 'scripts', 'lib', 'suspension.js'));
  const antes = { raiz: TC.RAIZ_ARNES, guarda: S.guardaSinRevision };
  t.after(() => { TC.RAIZ_ARNES = antes.raiz; S.guardaSinRevision = antes.guarda; });
  const ref = (repo) => ({ platform: 'github', org: 'acme', repo });
  TC.RAIZ_ARNES = repoCon(t, {});
  fs.writeFileSync(path.join(TC.RAIZ_ARNES, 'team-repos.json'), JSON.stringify({ version: 1, public: ref('tycon-harness'), profile: ref('harness-team-profile'),
    operations: ref('harness-team-operations'), maintainers: ref('harness-maintainers') }));
  const repos = {};
  for (const nombre of ['tycon-harness', 'harness-team-profile', 'harness-maintainers', 'acme-product']) {
    repos[nombre] = repoCon(t, { yaml: 'deep_review: always\n' });
    execFileSync('git', ['init', '-q', repos[nombre]], { stdio: 'ignore', windowsHide: true });
    execFileSync('git', ['-C', repos[nombre], 'remote', 'add', 'origin', `https://github.com/acme/${nombre}.git`], { stdio: 'ignore', windowsHide: true });
  }
  // la pausa de los mismos dos repos, en su último día y en el siguiente
  const pausaEl = (dia) => S.vigente({ suspended_until: { until: '2026-12-29', repos: ['tycon-harness', 'harness-team-profile'] } }, new Date(2026, 11, dia, 12));
  const vencida = pausaEl(30);
  const en = (nombre, ...rel) => [path.join(repos[nombre], ...rel)];
  const corre = (nombre, rule, extra = {}) => pipeline.computeDeepReviewGate({ story: historia(repos[nombre], ['src/a.js']), repo: repos[nombre], files: en(nombre, 'src', 'a.js'), filesDeclarado: true,
    delicate: rule ? { value: true, rule, reason: 'prueba' } : { value: false, rule: null, reason: 'prueba' }, suspension: vencida, ...extra }).run;
  // con la pausa vigente la lista no afloja nada: contesta igual que vacía, en cada repo y con cada riesgo
  const conLaPausa = () => Object.keys(repos).map((nombre) => [null, 'controles', 'porton-instalador-migracion', 'produccion', 'rutas-sensibles', 'no-pude-saber'].flatMap((rule) => [
    {}, { files: [] }, { files: en(nombre, 'scripts', 'hooks', 'prod-access-guard.js') }, { files: en(nombre, 'team-profile.json') }, { files: en('acme-product', 'src', 'auth', 'x.js') },
  ].map((extra) => corre(nombre, rule, { ...extra, suspension: pausaEl(29) }))));
  assert.strictEqual(vencida.activa, false, 'el 30/12 la pausa ya no rige');
  const conLista = (reglas) => { S.guardaSinRevision = (regla, archivos) => reglas.includes(regla) && !archivos.some(S.sigueConPase); };
  conLista([]);
  const deHoy = conLaPausa();
  conLista(['controles']);
  assert.deepStrictEqual(conLaPausa(), deHoy, 'con la pausa vigente, nada cambia');
  // [controles, instalador, producción, común] en el arnés, con cada respuesta
  const FILAS = [[['controles'], [false, true, true, false]], [['controles', 'porton-instalador-migracion'], [false, false, true, false]], [[], [true, true, true, true]]];
  for (const [reglas, esperado] of FILAS) {
    conLista(reglas);
    for (const nombre of ['tycon-harness', 'harness-team-profile']) {
      assert.deepStrictEqual(['controles', 'porton-instalador-migracion', 'produccion', null].map((r) => corre(nombre, r)), esperado, `${nombre}, ${JSON.stringify(reglas)}`);
    }
    for (const nombre of ['harness-maintainers', 'acme-product']) assert.strictEqual(corre(nombre, 'controles'), true, nombre);
    assert.strictEqual(corre('tycon-harness', 'controles', { deepReview: true }), true, 'un pedido explícito lo corre igual');
    // el freno de producción vive entre los controles y nunca pierde el pase
    for (const rule of [null, 'controles']) assert.strictEqual(corre('tycon-harness', rule, { files: en('tycon-harness', 'scripts', 'hooks', 'prod-access-guard.js') }), true, 'el freno de producción');
    // lo que dicen los archivos cuenta aunque la historia no sea delicada
    assert.strictEqual(corre('tycon-harness', null, { files: en('tycon-harness', 'scripts', 'production', 'consulta.js') }), true, 'producción, en una historia común');
    // sin los archivos del cambio no se sabe qué trae: los que declara la historia no alcanzan
    assert.notStrictEqual(corre('tycon-harness', null, { files: [], filesDeclarado: false }), false, 'sin --files');
    // el camino corto, sin historia: lo delicado sale de los archivos del carril, no de «no pude leer la story»
    const corto = { story: null, delCarril: true, delicate: undefined, files: en('tycon-harness', 'team-profile.json') };
    assert.strictEqual(corre('tycon-harness', null, corto), esperado[0], `el camino corto, ${JSON.stringify(reglas)}`);
    // un archivo de otro repo no se mide acá: el pase corre
    assert.strictEqual(corre('tycon-harness', null, { files: en('acme-product', 'src', 'auth', 'x.js') }), true, 'un archivo de otro repo');
  }
});

test('T-1910 SalteoDelPase_SinFiles_UsaLosArchivosQueMidioElPorton — una tanda de una historia delicada con el pase suspendido', (t) => {
  // 🔴 rojo: el portón, con los archivos de la tanda (sólo controles), dice que el pase no corre por la suspensión; el
  // salteo sin --files medía los archivos que declara la historia entera (con producción) y decía que corre. Las dos
  // decisiones salen ahora del mismo cálculo: sin --files, el salteo usa los archivos que el portón midió en la corrida
  const ROOT_ARNES = path.join(__dirname, '..', '..', '..', '..');
  const repo = carpeta(t, 'drp-tanda-');
  const fecha = { GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' };
  const git = (...a) => execFileSync('git', ['-C', repo, '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...a], { stdio: 'ignore', env: { ...process.env, ...fecha } });
  git('init', '-q'); git('config', 'user.email', 't@t'); git('config', 'user.name', 't');
  git('remote', 'add', 'origin', 'https://github.com/acme/juguete.git');
  const declarados = ['team-profile.json', 'scripts/production/consulta.js'];
  for (const a of declarados) { fs.mkdirSync(path.dirname(path.join(repo, a)), { recursive: true }); fs.writeFileSync(path.join(repo, a), '{}\n'); }
  const story = path.join(repo, 'story-9.97-prueba.md');
  fs.writeFileSync(story, ['---', 'story: "9.97"', 'title: "prueba"', 'status: in-progress', 'files_to_modify:', ...declarados.map((a) => `  - ${a}`), '---', '', '# Story 9.97', ''].join('\n'));
  git('add', '.'); git('commit', '-qm', 'base');
  // la tanda sólo toca el perfil del equipo (un control)
  fs.writeFileSync(path.join(repo, 'team-profile.json'), '{"a":1}\n');
  const tanda = [path.join(repo, 'team-profile.json')];
  const home = carpeta(t, 'drp-tanda-home-');
  const estado = path.join(home, '.claude', '.tycon-pipeline');
  fs.mkdirSync(path.join(estado, 'active'), { recursive: true });
  // la suspensión puesta con la llave del dueño, en el repo de la prueba
  const llave = require(path.join(ROOT_ARNES, 'scripts', 'lib', 'suspension.js')).rutaDeLaLlave(home);
  fs.mkdirSync(path.dirname(llave), { recursive: true });
  // stable-data: la suspensión vale hasta unos días desde hoy (tiene tope), y el portón corre en otro proceso con el reloj real
  const enTresDias = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  fs.writeFileSync(llave, JSON.stringify({ until: enTresDias, repos: ['juguete'] }));
  const sid = 'ses-tanda-suspendida';
  const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: sid, TYCON_PROFILE: '0', TYCON_LANE_LLM: '0' };
  for (const k of ['TYCON_HOME', 'TYCON_SESSION_ID', 'CODEX_SESSION_ID', 'TYCON_GUIDES_DIR', 'TYCON_NO_DEEP_REVIEW']) delete env[k];
  const correr = (script, args) => spawnSync(process.execPath, [path.join(__dirname, '..', script), ...args], { cwd: repo, env, encoding: 'utf8' });
  const set = correr('marker.js', ['set', JSON.stringify({ storyId: '9.97', storyPath: story, repoPath: repo, stepScheme: 2,
    stepsCompleted: ['start', 'validate-story', 'plan', 'approve-plan', 'implement', 'run-tests'], stepsPending: ['reviewers', 'adversarial-pass', 'findings', 'prepare-commit'] })]);
  assert.strictEqual(set.status, 0, set.stderr);
  // el portón con los archivos de la tanda: suspendido, no corre (y lo anota en la corrida)
  const gate = correr('pipeline.js', ['deep-review-gate', '--repo', repo, '--story', story, '--files', ...tanda]);
  assert.strictEqual(gate.status, 0, gate.stderr);
  const v = JSON.parse(gate.stdout);
  assert.deepStrictEqual([v.run, v.risk], [false, 'suspendido'], v.reason);
  // con el árbol cambiado después del portón (se tocó producción), lo anotado ya no vale: mide la historia entera y no deja
  fs.writeFileSync(path.join(repo, 'scripts', 'production', 'consulta.js'), '{"b":2}\n');
  const viejo = correr('marker.js', ['mark-adversarial-skipped']);
  assert.strictEqual(viejo.status, 2, viejo.stderr);
  assert.match(viejo.stderr, /el pase CORRE/);
  fs.writeFileSync(path.join(repo, 'scripts', 'production', 'consulta.js'), '{}\n');
  // el salteo sin --files deja saltear con lo mismo que midió el portón, sobre el mismo árbol
  const salteo = correr('marker.js', ['mark-adversarial-skipped']);
  assert.strictEqual(salteo.status, 0, salteo.stderr);
  const m = JSON.parse(fs.readFileSync(path.join(estado, 'active', `${sid}.json`), 'utf8'));
  assert.strictEqual(m.deepReviewDone, true, 'quedó sellado');
  // y al revés: con los archivos de la historia entera (producción), el portón dice que corre y el salteo no deja
  const toda = declarados.map((a) => path.join(repo, a));
  const corre = correr('pipeline.js', ['deep-review-gate', '--repo', repo, '--story', story, '--files', ...toda]);
  assert.ok([0, 3].includes(corre.status), corre.stderr);
  assert.strictEqual(JSON.parse(corre.stdout).run, true);
  const niega = correr('marker.js', ['mark-adversarial-skipped', '--files', ...toda]);
  assert.strictEqual(niega.status, 2, niega.stderr);
  assert.match(niega.stderr, /el pase CORRE/);
});

test('DeepReviewGate_CaminoCorto_SinHistoria_MideElRiesgoConLosArchivos (T-1339) — un JSON de datos no corre el pase por «no computable»; los controles y producción sí', (t) => {
  // 🔴 rojo: sin historia el riesgo sale «no computable (--story inválido: null)» y el pase corre por defecto, o un
  // archivo de producción del carril deja de correrlo. Una historia nombrada que no existe sigue sin poder medirse.
  const repo = repoCon(t);
  const correr = (rel) => {
    const f = path.join(repo, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, '{}\n');
    return pipeline.computeDeepReviewGate({ repo, story: null, delCarril: true, files: [f], runSize: { size: 'completa', reason: 'archivos del camino rápido', firmado: true } });
  };
  const json = correr('datos/lista.json');
  assert.strictEqual(json.run, false, json.reason);
  assert.doesNotMatch(json.reason, /no computable/);
  assert.strictEqual(json.delicate.value, false, JSON.stringify(json.delicate));
  // el perfil del equipo es de los controles: lo delicado lo dice la misma regla del freno de guardar, no la falta de historia
  const perfil = correr('team-profile.json');
  assert.strictEqual(perfil.run, true, perfil.reason);
  assert.doesNotMatch(perfil.reason, /no computable/);
  assert.match(String(perfil.delicate.reason), /^controles/, JSON.stringify(perfil.delicate));
  const prod = correr('scripts/production/consulta.js');
  assert.strictEqual(prod.run, true, prod.reason);
  assert.match(String(prod.delicate.reason), /produccion/);
  const { computeRiskClass } = require('../lib/pipeline-risk.js');
  const rota = computeRiskClass({ story: path.join(repo, 'no-existe.md'), repo, delCarril: true, files: [path.join(repo, 'team-profile.json')] });
  assert.match(rota.error || '', /--story inválido/);
  // sin historia y fuera del camino corto (una corrida a la que le falta la historia), sigue sin poder medirse: delicado
  const sinCarril = pipeline.computeDeepReviewGate({ repo, story: null, files: [path.join(repo, 'datos/lista.json')], runSize: { size: 'completa', reason: 'x', firmado: true } });
  assert.strictEqual(sinCarril.run, true, sinCarril.reason);
});
