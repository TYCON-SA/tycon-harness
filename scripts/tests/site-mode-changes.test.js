'use strict';
/*
 * site-mode-changes.test.js — cambiar un modo de trabajo desde el sitio: lo que se prende y se apaga en la página, lo que
 * se escribe en team-repos.json, las palabras de «Revisar» y el envío por el camino de Configuración.
 *
 * La página es scripts/site/tabs/work-modes-page.js (sus funciones viajan al navegador y acá corren en Node); lo que se
 * escribe, scripts/site/mode-changes.js; revisar y proponer, scripts/site/tabs/config.js. El repo del equipo, la
 * plataforma y el inicio de sesión son de esta máquina y de mentira. Nombres inventados.
 */
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { execFile } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const WM = require(path.join(ROOT, 'scripts', 'lib', 'work-modes.js'));
const ORG = require(path.join(ROOT, 'scripts', 'lib', 'org-config.js'));
const PAGE = require(path.join(ROOT, 'scripts', 'site', 'tabs', 'work-modes-page.js'));
const CONFIG = require(path.join(ROOT, 'scripts', 'site', 'tabs', 'config.js'));
const CHANGES = require(path.join(ROOT, 'scripts', 'site', 'mode-changes.js'));
const TX = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
const H = require('./lib/site-harness.js');
const { arrancarEmisor } = require('./lib/fake-oidc.js');
const { crearRepoHttp, hayHttpBackend } = require('./lib/git-http-repo.js');
const { arrancarGithubFalso } = require('./lib/fake-github-api.js');

const { changeStep, changeCheck, settle, changesOf, issuesOf, drawReview, drawFields } = PAGE.SHIPPED;
const NO_BACKEND = !hayHttpBackend() && !process.env.CI && 'git http-backend no está en esta máquina: el repo por HTTP no se puede armar';
const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = (p) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); dirs.push(d); return d; };
const copy = (v) => JSON.parse(JSON.stringify(v));
const T = (k, v, lang = 'es') => TX.t(lang, k, v);
const words = (lang) => (k, v) => (TX.TEXTOS[k] ? TX.t(lang, k, v) : k);
const LEAD = 'lead@acme.example';
const DEV = 'dev.a@acme.example';
const GH = (repo) => ({ platform: 'github', org: 'acme', repo });
const BASE = { version: 1, public: GH('harness'), profile: GH('profile'), operations: GH('ops') };
const FACTORY = ['new-feature', 'improvement', 'small-change', 'urgent'];

/** Los modos dibujados de un team-repos.json, como los da «Editar». */
function screenOf(section) {
  const doc = section === undefined ? BASE : { ...BASE, work_modes: section };
  const dir = tmp('mode-changes-');
  fs.writeFileSync(path.join(dir, 'team-repos.json'), ORG.formatJson(doc));
  const data = PAGE.editData({ profileDir: dir, doc });
  return { ...data, doc, mode: (id) => data.modos.find((m) => m.key === id) };
}
const stepOf = (m, id) => m.steps.find((s) => s.id === id);
const checkOf = (m, step, id) => stepOf(m, step).checks.find((c) => c.id === id).state;
// lo que se ve de un modo, sin lo que la página recuerda para volver a prender un paso ni de dónde salió el modo
const seen = (m) => { const x = copy(m); settle(x); for (const s of x.steps) { delete s.kept; delete s.fell; delete s.whenOn; } delete x.source; return x; };
/** Escribe lo tocado en `now` sobre la sección y devuelve la sección nueva y el modo releído de ahí. */
function write(section, first, now) {
  const edit = changesOf(first, now);
  const r = CHANGES.applyEdits(section, { [now.key]: edit });
  assert.ok(r.section, `${now.key}: ${(r.problems || []).join(' · ')}`);
  return { section: r.section, reread: screenOf(r.section).mode(now.key) };
}

// ════════════════════════════════════════ la página ════════════════════════════════════════

test('T13 Editar_CambiaYDescarta @story-9.16 @ac-13 — cada dato entra en lo que se manda; lo que vuelve a como estaba, no', () => {
  const first = screenOf().mode('improvement');
  assert.strictEqual(changesOf(first, copy(first)), null, 'sin tocar nada no se manda nada');
  const now = copy(first);
  now.name = '  Mejora rápida '; now.purpose = 'Para retoques.'; now.priority = true;
  stepOf(now, 'reviewers').asks.rounds = 2; stepOf(now, 'reviewers').asks.level = 'strong'; stepOf(now, 'reviewers').asks.effort = 'high';
  changeCheck(stepOf(now, 'implement'), 'tests_first', false);
  assert.deepStrictEqual(changesOf(first, now), { name: 'Mejora rápida', purpose: 'Para retoques.', priority: true,
    steps: { implement: { checks: { tests_first: false } }, reviewers: { max_rounds: 2, level: 'strong', effort: 'high' } } });
  changeCheck(stepOf(now, 'implement'), 'tests_first', true);
  assert.ok(!('implement' in changesOf(first, now).steps), 'la casilla que vuelve a como estaba no es un cambio');
  // el lector y la página sacan lo mismo de los pasos prendidos
  for (const m of screenOf().modos) { const x = copy(m); settle(x); assert.deepStrictEqual(x, m, `${m.key}: volver a calcular no cambia el dibujo`); }
});

test('T14 Editar_ApagarArrastraLoQueDepende @story-9.16 @ac-14 — apagar un paso apaga lo que lo necesita y se dice; volver a prenderlo lo deja como estaba', () => {
  for (const id of FACTORY) {
    const { mode } = screenOf();
    const first = mode(id);
    for (const s of first.steps.filter((x) => !x.core)) {
      const now = copy(first);
      const turnsOn = !s.on;
      const blocked = (s.needs && !stepOf(first, s.needs).on) || (s.needsStory && first.story === 'none');
      if (turnsOn && blocked) continue;
      const also = changeStep(now, s.id, turnsOn);
      settle(now);
      for (const x of now.steps) {
        if (!x.on) assert.ok(x.checks.every((c) => c.state !== 'si'), `${id}/${s.id}: ${x.id} apagado no deja casillas prendidas`);
        if (x.needs && x.on) assert.ok(stepOf(now, x.needs).on, `${id}/${s.id}: ${x.id} tiene lo que necesita`);
      }
      assert.deepStrictEqual(also, now.steps.filter((x, i) => x.id !== s.id && x.on !== first.steps[i].on).map((x) => x.id), `${id}/${s.id}: dice los otros que cambió`);
      // el lector de los modos acepta lo que queda, salvo lo que la página ya dice que no se puede enviar
      const issues = issuesOf(now, [now], words('es'));
      const problems = WM.validateMode(CHANGES.applyEdits(undefined, { [id]: changesOf(first, now) }).section[id], { key: id });
      // (que la revisión del plan no corre sin su aprobación lo dice sólo la página)
      const own = stepOf(now, 'plan-review').on && !stepOf(now, 'approve-plan').on ? 1 : 0;
      assert.strictEqual(problems.length, issues.length - own, `${id}/${s.id}: ${problems.join(' · ')} contra ${issues.join(' · ')}`);
      changeStep(now, s.id, !turnsOn); settle(now);
      assert.strictEqual(changesOf(first, now), null, `${id}/${s.id}: de vuelta, como estaba`);
    }
  }
  // «Armar el plan» arrastra sus dos partes, y vuelven con él
  const now = copy(screenOf().mode('new-feature'));
  assert.deepStrictEqual(changeStep(now, 'plan', false), ['plan-review', 'approve-plan']);
  assert.deepStrictEqual(changeStep(now, 'plan', true), ['plan-review', 'approve-plan']);
  // un paso del núcleo no se apaga aunque se lo pidan
  assert.deepStrictEqual([changeStep(now, 'implement', false), stepOf(now, 'implement').on], [[], true]);
  // la guía para el tester sostiene la prueba a mano
  changeCheck(stepOf(now, 'live-check'), 'manual_check', true);
  assert.deepStrictEqual(changeCheck(stepOf(now, 'live-check'), 'tester_guide', false), ['manual_check']);
  assert.strictEqual(checkOf(now, 'live-check', 'manual_check'), 'no');
  // «Arreglar la verificación sola» no depende de los revisores
  changeStep(now, 'reviewers', false);
  assert.strictEqual(checkOf(now, 'prepare-commit', 'ci_fix'), 'si');
});

/** El dibujo en edición de un modo, con el paso `open` abierto. */
const drawn = (screen, m, open = null, more = {}, lang = 'es') => PAGE.drawMode(m, { t: words(lang), open, loops: PAGE.VUELTAS, base: PAGE.BASE, editable: true, fields: drawFields,
  levels: screen.levels, efforts: screen.efforts, cap: screen.cap, lastReviewers: false, ...more });
const keyOf = (html, id) => (new RegExp(`<button[^>]*data-switch="${id}"[^>]*>`).exec(html) || [''])[0];

test('T14b Editar_LlavesCandadosYPorQueNo @story-9.16 @ac-14 — cada tarjeta con su llave; el núcleo, con candado y sin llave; lo que no se puede, apagado y con su motivo', () => {
  const screen = screenOf();
  const small = screen.mode('small-change');
  const html = drawn(screen, small);
  for (const s of small.steps) {
    const key = keyOf(html, s.id);
    if (s.core) { assert.strictEqual(key, '', `${s.id}: sin llave`); continue; }
    assert.match(key, new RegExp(`role="switch" aria-checked="${s.on}" aria-label="${T(`paso.${s.id}`)}"`), `${s.id}: la llave dice su estado y su nombre`);
    assert.strictEqual(/ disabled/.test(key), ['validate-story', 'plan-review', 'approve-plan'].includes(s.id), s.id);
  }
  assert.strictEqual((html.match(/wm-candado/g) || []).length, 4, 'cuatro candados');
  assert.ok(html.includes(T('editorModos.faltaHistoria')), 'sin historia no hay qué validar');
  assert.ok(html.includes(T('editorModos.falta', { que: T('paso.plan') })), 'sin plan no hay qué revisar ni aprobar');
  // no se ofrece si el modo lleva historia
  assert.doesNotMatch(html, /data-field="story"|name="story"/);
  // el último modo con Revisores no los pierde
  const last = drawn(screen, screen.mode('improvement'), null, { lastReviewers: true });
  assert.match(keyOf(last, 'reviewers'), / disabled/);
  assert.ok(last.includes(T('editorModos.ultimoConRevisores')));
  // un botón nunca va adentro de un enlace
  assert.doesNotMatch(html, /<a [^>]*>(?:(?!<\/a>).)*<button/);
  // un modo que no se cambia desde acá: sin llaves ni campos, y lo dice
  const fixed = PAGE.drawMode(small, { t: words('es'), open: null, loops: PAGE.VUELTAS, base: PAGE.BASE, editable: false, fixed: true });
  assert.doesNotMatch(fixed, /<button|<input|<textarea/);
  assert.ok(fixed.includes(T('editorModos.noSeEdita')));
});

test('T15 Editar_QuienApruebaYLasMiradas @story-9.16 @ac-15 — una persona o la revisión automática; sin ninguna mirada, o sin nadie que apruebe, dice por qué no se envía', () => {
  const screen = screenOf();
  const now = copy(screen.mode('new-feature'));
  const step = stepOf(now, 'approve-plan');
  assert.strictEqual(checkOf(now, 'approve-plan', 'by_person'), 'no', 'de fábrica la aprueba la revisión automática');
  const html = drawn(screen, now, 'approve-plan');
  assert.match(html, /<input type="radio" name="wm-approver" data-check="by_person" value="no" checked>/);
  assert.ok(html.includes(T('editorModos.siemprePersona')));
  changeCheck(step, 'by_person', true);
  assert.deepStrictEqual(changesOf(screen.mode('new-feature'), now), { steps: { 'approve-plan': { checks: { by_person: true } } } });
  // las cinco miradas se ven y se cambian; con la última apagada, el motivo
  const review = stepOf(now, 'plan-review');
  assert.strictEqual(review.checks.length, 5);
  for (const c of review.checks) assert.ok(drawn(screen, now, 'plan-review').includes(T(`editorModos.casilla.${c.id}`)), c.id);
  for (const c of review.checks) changeCheck(review, c.id, false);
  assert.deepStrictEqual(issuesOf(now, [now], words('es')), [T('editorModos.problema.sinMirada', { modo: 'Funcionalidad nueva', paso: 'Revisar el plan' })]);
  // sin revisión y sin persona, nadie aprueba; y la revisión automática no se puede elegir
  changeStep(now, 'plan-review', false); changeCheck(step, 'by_person', false);
  assert.deepStrictEqual(issuesOf(now, [now], words('es')), [T('editorModos.problema.sinNadie', { modo: 'Funcionalidad nueva', paso: 'Revisar el plan' })]);
  changeCheck(step, 'by_person', true);
  assert.match(drawn(screen, now, 'approve-plan'), /value="no" disabled>/);
  // la revisión del plan se lanza al aprobarlo: sin ese paso no correría, y se dice
  const half = copy(screen.mode('new-feature'));
  changeStep(half, 'approve-plan', false);
  assert.deepStrictEqual(issuesOf(half, [half], words('es')), [T('editorModos.problema.sinAprobar', { modo: 'Funcionalidad nueva', paso: 'Revisar el plan', otro: 'Aprobar el plan' })]);
  // y se arregla ahí mismo: la llave del otro paso está a mano
  const fix = keyOf(drawn(screen, half), 'approve-plan');
  assert.ok(/aria-checked="false"/.test(fix) && !/ disabled/.test(fix), fix);
  // el nombre: vacío o repetido entre los que se ofrecen, sin mirar mayúsculas
  assert.deepStrictEqual(issuesOf({ ...now, name: '  ' }, screen.modos, words('es')), [T('editorModos.problema.sinNombre')]);
  assert.deepStrictEqual(issuesOf({ ...now, name: 'mejora ' }, screen.modos, words('es')), [T('editorModos.problema.nombreRepetido', { modo: 'mejora' })]);
});

test('T16 Editar_TopeDeLaOrganizacion @story-9.16 @ac-16 — lo que pasa el tope se ve y no se elige; sin tope, todo se elige', () => {
  const dir = tmp('mode-changes-');
  const doc = { ...BASE, models: { mandatory_ceiling: true, ceiling: 'strong', effort_ceiling: 'medium' } };
  fs.writeFileSync(path.join(dir, 'team-repos.json'), ORG.formatJson(doc));
  const capped = PAGE.editData({ profileDir: dir, doc });
  assert.deepStrictEqual(capped.cap, { level: 'strong', effort: 'medium' });
  const disabled = (html) => [...html.matchAll(/<option value="([^"]+)"[^>]* disabled>([^<]*)</g)].map((x) => [x[1], x[2].includes(T('editorModos.pasaElTope'))]);
  const m = capped.modos.find((x) => x.key === 'new-feature');
  assert.deepStrictEqual(disabled(drawn(capped, m, 'reviewers')), [['max', true], ['high', true], ['max', true]]);
  const free = screenOf();
  assert.deepStrictEqual(free.cap, { level: null, effort: null });
  assert.deepStrictEqual(disabled(drawn(free, free.mode('new-feature'), 'reviewers')), []);
  // el máximo, con lo que hace de verdad
  assert.ok(drawn(free, free.mode('new-feature'), 'adversarial-pass').includes(T('editorModos.maximoAyuda')));
});

// ════════════════════════════════════════ lo que se escribe ════════════════════════════════════════

test('T18 Revisar_EscribeSoloLoQueCambia @story-9.16 @ac-18 — sólo lo tocado, sobre el archivo como está; lo que se lee después es lo que se veía', () => {
  const section = { __nota: 'los modos de Acme', improvement: { __porque: 'pidió pruebas', name: 'Mejora', futuro: { a: 1 }, steps: { 'live-check': { on: true, novedad: 'x' } } },
    roto: { name: 'Roto', story: 'quizas' }, propio: { name: 'Propio', story: 'none', steps: { reviewers: { on: true } } } };
  const screen = screenOf(section);
  const now = copy(screen.mode('improvement'));
  changeStep(now, 'reviewers', false);
  const { section: after } = write(section, screen.mode('improvement'), now);
  assert.deepStrictEqual(after, { ...section, improvement: { ...section.improvement, steps: { ...section.improvement.steps, reviewers: { on: false } } } }, 'cambia ese dato y nada más');
  // «Mejora» revisa el plan y la persona que lo aprueba sigue: el lector la sacaría si no se escribe
  const plan = copy(screenOf().mode('improvement'));
  changeStep(plan, 'plan-review', true);
  const written = write(undefined, screenOf().mode('improvement'), plan);
  assert.deepStrictEqual(written.section.improvement, { steps: { 'plan-review': { on: true, checks: { suposicion_falsa: true, demasiado_complicado: true } }, 'approve-plan': { checks: { by_person: true } } },
    purpose: 'Para mejorar algo que ya existe y ya se usa.' });
  assert.strictEqual(checkOf(written.reread, 'approve-plan', 'by_person'), 'si');
  // un paso con una acción se apaga sin ella: la acción no puede quedar en un paso apagado
  const action = { before: [{ action: 'acme-pagos/avisar', stop_on_fail: true }], after: [] };
  const withAction = { improvement: { steps: { plan: { on: true, actions: action } } } };
  const off = copy(screenOf(withAction).mode('improvement'));
  changeStep(off, 'plan', false);
  const cut = write(withAction, screenOf(withAction).mode('improvement'), off).section;
  assert.deepStrictEqual(cut.improvement.steps.plan, { on: false });
  assert.ok(CHANGES.describe({ ...BASE, work_modes: withAction }, { ...BASE, work_modes: cut }, 'es').lines.includes(T('editorModos.cambioSacaAccion', { modo: 'Mejora', accion: 'acme-pagos/avisar', que: 'Armar el plan' })), 'y se dice');
});

test('T18b Revisar_IdaYVuelta @story-9.16 @ac-18 — cada paso y cada casilla de los cuatro modos, tocado, guardado y leído, da lo que se veía', () => {
  const screen = screenOf();
  for (const id of FACTORY) {
    const first = screen.mode(id);
    const cases = [];
    for (const s of first.steps) {
      if (!s.core && !(s.needs && !stepOf(first, s.needs).on) && !(s.needsStory && first.story === 'none')) cases.push([s.id, (m) => changeStep(m, s.id, !s.on)]);
      if (s.on) for (const c of s.checks) if (c.state !== 'no-aplica' && !(c.needsCheck && checkOf(first, s.id, c.needsCheck) !== 'si')) cases.push([`${s.id}/${c.id}`, (m) => changeCheck(stepOf(m, s.id), c.id, c.state !== 'si')]);
    }
    // de un modo sin plan, prender el plan y después sus partes
    if (!stepOf(first, 'plan').on) cases.push(['plan entero', (m) => { changeStep(m, 'plan', true); changeStep(m, 'plan-review', true); changeStep(m, 'approve-plan', true); }]);
    for (const [what, touch] of cases) {
      const now = copy(first);
      touch(now); settle(now);
      if (issuesOf(now, [now], words('es')).length) continue;
      const { section, reread } = write(undefined, first, now);
      assert.deepStrictEqual(seen(reread), seen(now), `${id}: ${what}`);
      // y volver atrás sobre lo escrito deja el modo como era
      const back = copy(reread);
      for (const s of first.steps) if (!s.core && stepOf(back, s.id).on !== s.on) changeStep(back, s.id, s.on);
      for (const s of first.steps) s.checks.forEach((c, i) => { if (stepOf(back, s.id).on && c.state !== 'no-aplica') stepOf(back, s.id).checks[i].state = c.state; });
      if (changesOf(reread, back)) assert.deepStrictEqual(seen(write(section, reread, back).reread), seen(first), `${id}: ${what}, de vuelta`);
    }
  }
});

test('T20c Juntar_NingunaDeLasDosPierdeLoSuyo @story-9.16 @ac-20 — cada par de cambios sobre el mismo modo: lo de cada una queda como lo dejó, o el sitio se lo dice', () => {
  const pathsOf = (x, at = []) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.entries(x).flatMap(([k, v]) => pathsOf(v, [...at, k])) : [JSON.stringify(at)]);
  const valueAt = (x, keys) => keys.reduce((y, k) => (y === undefined ? undefined : y[k]), x);
  const readAs = (section, id) => WM.readModes({ text: JSON.stringify({ ...BASE, work_modes: section }) }).all.find((m) => m.id === id);
  for (const id of ['new-feature', 'improvement']) {
    const screen = screenOf();
    const first = screen.mode(id);
    // lo que toca una persona: un paso, una casilla o un valor (con dos distintos, para que también se pisen)
    const touches = [['nombre', (m) => { m.name = 'Otro'; }], ['nombre distinto', (m) => { m.name = 'Otra'; }], ['prioridad', (m) => { m.priority = true; }]];
    for (const s of first.steps) {
      if (!s.core && !(s.needs && !stepOf(first, s.needs).on)) touches.push([s.id, (m) => changeStep(m, s.id, !s.on)]);
      if (s.on) for (const c of s.checks) if (!(c.needsCheck && checkOf(first, s.id, c.needsCheck) !== 'si')) touches.push([`${s.id}/${c.id}`, (m) => changeCheck(stepOf(m, s.id), c.id, c.state !== 'si')]);
      if (s.on && s.asks.rounds) for (const n of [5, 2]) touches.push([`${s.id}/${n} vueltas`, (m) => { stepOf(m, s.id).asks.rounds = n; }]);
      if (s.on && s.asks.level) touches.push([`${s.id}/modelo`, (m) => { stepOf(m, s.id).asks.level = 'economy'; }]);
    }
    const was = readAs({}, id);
    const alone = touches.map(([what, touch]) => {
      const now = copy(first); touch(now); settle(now);
      if (issuesOf(now, [now], words('es')).length) return null;
      const { section } = write(undefined, first, now);
      const read = readAs(section, id);
      return { what, section, read, own: pathsOf(was).map((p) => JSON.parse(p)).filter((p) => JSON.stringify(valueAt(was, p)) !== JSON.stringify(valueAt(read, p))) };
    }).filter(Boolean);
    const seenBoth = { junto: 0, choque: 0, rechazo: 0 };
    for (const mine of alone) for (const theirs of alone) {
      const who = `${id}: ${mine.what} con ${theirs.what}`;
      const merged = ORG.reaplicar({ base: BASE, mio: { ...BASE, work_modes: mine.section }, actual: { ...BASE, work_modes: theirs.section } });
      if (merged.conflictos.length) {
        for (const c of merged.conflictos) { const said = CHANGES.conflictInWords(c, { ...BASE, work_modes: theirs.section }, 'es'); assert.notStrictEqual(said.mine, said.theirs, `${who}: las dos versiones se distinguen`); }
        seenBoth.choque += 1; continue;
      }
      const theirDoc = { ...BASE, work_modes: theirs.section };
      if (WM.readModes({ text: JSON.stringify(merged.doc) }).problems.length || CHANGES.newProblems(theirDoc, merged.doc).length) { seenBoth.rechazo += 1; continue; }
      const read = readAs(merged.doc.work_modes, id);
      for (const side of [mine, theirs]) for (const p of side.own) assert.deepStrictEqual(valueAt(read, p), valueAt(side.read, p), `${who}: se perdió ${p.join('.')} de ${side.what}`);
      seenBoth.junto += 1;
    }
    assert.ok(seenBoth.junto > 200 && seenBoth.choque > 0 && seenBoth.rechazo > 0, JSON.stringify(seenBoth));
  }
});

test('T18c Revisar_NoTocaLoQueNoSabeCambiar @story-9.16 @ac-18 — la historia, el predeterminado, un paso inventado y un modo roto se rechazan sin escribir', () => {
  const bad = (edits, section) => CHANGES.applyEdits(section, edits).problems;
  for (const [edit, what] of [[{ story: 'none' }, 'story'], [{ default: true }, 'default'], [{ steps: { inventado: { on: true } } }, 'inventado'], [{ steps: { plan: { actions: {} } } }, 'plan.actions'],
    [{ steps: { plan: { checks: { mutation: true } } } }, 'plan.mutation'], [{ purpose: 'x'.repeat(161) }, 'purpose'], [{ purpose: 3 }, 'purpose']]) {
    assert.deepStrictEqual(bad({ improvement: edit }), [T('config.modoDatoRaro', { modo: 'improvement', dato: what })], JSON.stringify(edit).slice(0, 60));
  }
  assert.deepStrictEqual(bad({ nadie: { name: 'x' } }), [T('config.modoNoSeEdita', { modo: 'nadie' })]);
  assert.deepStrictEqual(bad({ improvement: { name: 'x' } }, { improvement: { story: 'quizas' } }), [T('config.modoNoSeEdita', { modo: 'improvement' })], 'un modo roto se arregla a mano');
  // otra persona apagó el paso mientras tanto: lo que se pidió adentro de él no se pierde callado
  assert.deepStrictEqual(bad({ 'new-feature': { name: 'x', steps: { 'live-check': { checks: { manual_check: true } } } } }, { 'new-feature': { steps: { 'live-check': { on: false } } } }),
    [T('config.modoNoQueda', { modo: 'new-feature', dato: 'steps.live-check.checks.manual_check' })]);
  for (const edits of [null, {}, []]) assert.deepStrictEqual(bad(edits), [T('config.modosSinCambio')]);
  assert.ok(bad({ improvement: { name: 'x' } }, []), 'una sección con otra forma no se pisa');
  // la página lo sabe antes: el de fábrica que tapa a uno roto no se cambia; los demás, sí
  const screen = screenOf({ improvement: { story: 'quizas' }, urgent: { steps: { reviewers: { on: true } } } });
  assert.deepStrictEqual(screen.modos.map((m) => [m.key, m.canEdit]), [['new-feature', true], ['improvement', false], ['small-change', true], ['urgent', true]]);
});

test('T17 Revisar_QueCambiaEnPalabras @story-9.16 @ac-17 — primero lo que saca un control; ningún nombre del archivo a la vista, en los dos idiomas', () => {
  const after = { ...BASE, work_modes: { improvement: { name: 'Retoque', purpose: '', priority: true, steps: { 'live-check': { on: true, checks: { criteria_matrix: true } }, reviewers: { on: false },
    implement: { checks: { tests_first: false } }, 'approve-plan': { checks: { by_person: true } }, 'validate-story': { level: 'strong', effort: 'high' }, 'run-tests': { max_rounds: 1 } } } } };
  const added = { improvement: ['reviewers', 'adversarial-pass'] };
  const es = CHANGES.describe(BASE, after, 'es', added);
  assert.deepStrictEqual(es.names, ['Retoque']);
  assert.strictEqual(es.removes, 2);
  assert.deepStrictEqual(es.lines.slice(0, 2), ['Mejora: Revisores, de prendido a apagado. Nadie aparte revisa el código, salvo que toque algo delicado.',
    'Mejora: Implementar: pruebas antes del código, de prendida a apagada']);
  assert.deepStrictEqual([...es.lines.slice(2)].sort(), ['Mejora: Correr las pruebas: vueltas, de 3 a 1', 'Mejora: Nombre, de «Mejora» a «Retoque»',
    'Mejora: Para qué conviene, de «Para mejorar algo que ya existe y ya se usa.» a (vacío)', 'Mejora: Probar en vivo, de apagado a prendido, con: matriz por criterio',
    'Mejora: Validar la historia: esfuerzo, de medio a alto', 'Mejora: Validar la historia: modelo, de equilibrado a potente', 'Mejora: pasa primero en la fila, de no a sí'].sort());
  const en = CHANGES.describe(BASE, after, 'en').lines;
  assert.strictEqual(en.length, es.lines.length);
  assert.ok(en.includes('Mejora: Try it live, from off to on, with: matrix per criterion'));
  for (const l of [...es.lines, ...en]) assert.doesNotMatch(l, /live-check|by_person|max_rounds|work_modes|steps\.|editorModos|undefined/, l);
  // otra persona reemplazó la sección entera: el choque la nombra a ella, no a un modo vacío
  const whole = ORG.reaplicar({ base: BASE, mio: after, actual: { ...BASE, work_modes: 'roto' } }).conflictos;
  assert.deepStrictEqual(whole.map((c) => CHANGES.conflictInWords(c, { ...BASE, work_modes: 'roto' }, 'es').what), ['Modos de trabajo']);
  // quién aprueba el plan también es un control
  const auto = CHANGES.describe({ ...BASE, work_modes: { improvement: { steps: { 'plan-review': { on: true }, 'approve-plan': { checks: { by_person: true } } } } } },
    { ...BASE, work_modes: { improvement: { steps: { 'plan-review': { on: true }, 'approve-plan': { checks: { by_person: false } } } } } }, 'es');
  assert.deepStrictEqual([auto.removes, auto.lines], [1, ['Mejora: Quién aprueba el plan, de una persona a la revisión automática']]);
  // una regla que suma sólo la revisión a fondo también vuelve a mirar el código; la que pide una persona para el plan, su revisión
  assert.match(CHANGES.describe(BASE, after, 'es', { improvement: ['adversarial-pass'] }).lines[0], /Nadie aparte revisa el código, salvo que toque algo delicado\.$/);
  assert.match(CHANGES.describe(BASE, after, 'es').lines[0], /Nadie aparte revisa el código\.$/, 'sin ninguna regla, no promete que vuelvan');
  // cada paso que se apaga dice qué se pierde: con una regla que lo suma, lo delicado; con la revisión a fondo, que queda ella
  const without = (id, rules = {}) => CHANGES.describe(BASE, { ...BASE, work_modes: { 'new-feature': { purpose: 'Para algo nuevo que va a usar alguien.', steps: { [id]: { on: false } } } } }, 'es', rules).lines;
  assert.deepStrictEqual(without('reviewers'), ['Funcionalidad nueva: Revisores, de prendido a apagado. Al código lo mira sólo «Revisión a fondo».']);
  assert.match(without('plan-review', { 'new-feature': ['human-plan'] })[0], /antes de programar, salvo que toque algo delicado\.$/);
  for (const x of WM.MODE_STEPS.filter((y) => !y.core)) {
    const line = without(x.id, { 'new-feature': ['adversarial-pass'] }).find((l) => l.includes(`: ${T(`paso.${x.id}`)}, de prendido`));
    const loses = T(x.id === 'reviewers' ? 'editorModos.pierde.reviewersConFondo' : `editorModos.pierde.${x.id}`, { paso: T('paso.adversarial-pass') });
    assert.ok(line.endsWith(`${loses}${x.id === 'adversarial-pass' ? ', salvo que toque algo delicado.' : '.'}`), line);
  }
  // las casillas de «Arranque» y de «Preparar el pull request» no son un control: el cambio se cuenta y no saca ninguno
  for (const steps of [{ start: { checks: { time_tracking: false } } }, { 'prepare-commit': { checks: { ci_fix: false } } }]) {
    const r = CHANGES.describe(BASE, { ...BASE, work_modes: { improvement: { purpose: 'Para mejorar algo que ya existe y ya se usa.', steps } } }, 'es');
    assert.deepStrictEqual([r.lines.length, r.removes], [1, 0], r.lines.join('\n'));
  }
});

// ════════════════════════════════════════ el sitio ════════════════════════════════════════

const WRITE = `w-${crypto.randomBytes(6).toString('hex')}`;
const HEADER = `Basic ${Buffer.from(`x-access-token:${WRITE}`).toString('base64')}`;

/** El sitio con la página y Configuración sobre un repo del equipo servido por HTTP y una API de GitHub de mentira. */
async function withSite({ section, live = true, layer = '>= 2026.12.28.1', repos = true, demo = false }, fn) {
  let repo; let api; let issuer; let site;
  try {
    const root = tmp('mode-changes-site-');
    repo = await crearRepoHttp({ raiz: root, nombre: 'perfil.git', cabecera: HEADER, archivos: { ...(repos ? { 'team-repos.json': section === undefined ? BASE : { ...BASE, work_modes: section } } : {}), 'team-layer.json': { requires: { harness: layer } } } });
    const dir = path.join(root, 'clon');
    // asíncrono: el repo vive en este proceso, y un git sincrónico lo dejaría sin contestar
    await require('util').promisify(execFile)('git', ['-c', `http.extraheader=Authorization: ${HEADER}`, 'clone', '-q', '--depth', '1', '--branch', 'main', repo.url, dir], { env: require(path.join(ROOT, 'scripts', 'site', 'sources.js')).entornoDeGit() });
    api = await arrancarGithubFalso({ owner: 'acme', repo: 'perfil' });
    api.st.reglas = [{ type: 'pull_request', parameters: { required_approving_review_count: 1 } }];
    issuer = await arrancarEmisor();
    const env = H.envBase({ SITE_OIDC_ISSUER: issuer.issuer, SITE_PROFILE_REPO: 'https://git.acme.example/perfil.git', SITE_PROFILE_TOKEN: 't', SITE_PROFILE_WRITE_TOKEN: WRITE });
    const cfg = require(path.join(H.SITE, 'server.js')).validarConfiguracion(env).cfg;
    const sources = H.fuentesFijas({ config: { version: 1, owners: { default: LEAD }, site: { maintainers: [LEAD] }, people: { machines: { 'maq-a': { person: DEV, reported_sha256: null, confirmed_by: LEAD, confirmed_on: '2026-10-01' } } } } });
    sources.clones = () => ({ operaciones: null, perfil: { dir } });
    const remotos = { perfil: { platform: 'github', org: 'acme', repo: 'perfil', web: 'https://github.example/acme/perfil' } };
    const routes = [...CONFIG.crearRutas({ cfg, fuentes: sources, remotos, urlBase: { github: api.base }, liveModes: live, demo }), ...PAGE.crearRutas({ cfg, fuentes: sources, live })];
    site = await H.arrancarSitio({ env, fuentes: sources, rutasExtra: routes });
    const enter = async (email) => (await H.ingresar(site, issuer, { sub: `s-${email}`, email, email_verified: true })).sesion;
    const lead = await enter(LEAD);
    const page = (await site.pedir(PAGE.BASE, { cookie: lead })).texto;
    const token = (/<meta name="site-token" content="([^"]+)">/.exec(page) || [])[1];
    const post = (where, body, { cookie = lead, headers = {} } = {}) => site.pedir(`/api/config${where}`, { method: 'POST', cookie, body: JSON.stringify(body), headers: { origin: 'http://127.0.0.1', 'content-type': 'application/json', 'x-site-token': token || '', ...headers } });
    const read = async () => (await site.pedir('/api/config', { cookie: lead })).json;
    const modes = async () => (await read()).secciones.find((s) => s.id === 'modos');
    await fn({ site, repo, api, enter, lead, page, post, read, modes });
  } finally { await Promise.allSettled([site, issuer, api, repo].filter(Boolean).map((s) => s.cerrar())); }
}
const LIVE_ON = { improvement: { steps: { 'live-check': { on: true } } } };

test('T19 Enviar_PedidoConQuienYDefensa @story-9.16 @ac-19 @ac-13 — un pull request con sólo ese dato y su título; un dev, 403; sin el origen del sitio, nada', { skip: NO_BACKEND }, async () => {
  await withSite({ section: { __nota: 'de Acme' } }, async ({ repo, api, enter, page, post, modes }) => {
    assert.match(page, /<div class="wm-edit" hidden><button type="button" class="btn prim" id="wm-edit">Editar<\/button><\/div>/, 'el botón lo muestra el guion');
    const s = await modes();
    assert.deepStrictEqual([s.estado, s.soloLectura, s.extras.modos.length], ['cargado', false, 4]);
    const body = { seccion: 'modos', borrador: { edits: LIVE_ON }, oid: s.oid, base: s.texto };
    const dev = await enter(DEV);
    for (const where of ['/revisar', '/proponer']) assert.strictEqual((await post(where, body, { cookie: dev })).status, 403, `${where}: un dev no`);
    assert.strictEqual((await post('/revisar', body, { headers: { origin: 'https://otro.example' } })).status, 403, 'otro sitio, no');
    const both = (await post('/revisar', { ...body, borrador: { edits: { ...LIVE_ON, urgent: { priority: false } } } })).json;
    assert.deepStrictEqual(CHANGES.describe(BASE, JSON.parse(both.texto), 'es').names, ['Mejora', 'Urgencia'], 'el título nombra los dos');
    const r = (await post('/revisar', body)).json;
    assert.deepStrictEqual([r.ok, r.resumen, r.saca], [true, ['Mejora: Probar en vivo, de apagado a prendido'], 0], JSON.stringify(r.problems));
    const sent = (await post('/proponer', { seccion: 'modos', texto: r.texto, oid: s.oid, base: s.texto, marca: 'a'.repeat(32) })).json;
    assert.strictEqual(sent.ok, true, sent.message);
    assert.match(sent.enlace, /^https:\/\/github\.example\/acme\/perfil\/pull\/\d+$/);
    const request = api.llamadas.find((c) => c.method === 'POST' && /\/pulls$/.test(c.ruta));
    assert.strictEqual(request.cuerpo.title, `Modo Mejora — lo pide ${LEAD}`);
    assert.strictEqual(repo.empujes.length, 1);
    assert.deepStrictEqual(JSON.parse(repo.archivoEn(repo.empujes[0].ref, 'team-repos.json')).work_modes, { __nota: 'de Acme', improvement: { ...LIVE_ON.improvement, purpose: 'Para mejorar algo que ya existe y ya se usa.' } });
  });
});

test('T20 Enviar_DosPersonasALaVez @story-9.16 @ac-20 @ac-21 — cosas distintas se juntan y se confirman; la misma cosa, las dos versiones en palabras; con un pull request abierto, su enlace', { skip: NO_BACKEND }, async () => {
  await withSite({}, async ({ repo, api, post, modes }) => {
    const s = await modes();
    const review = async (edits, at = s) => (await post('/revisar', { seccion: 'modos', borrador: { edits }, oid: at.oid, base: at.texto })).json;
    const send = async (texto, at = s) => (await post('/proponer', { seccion: 'modos', texto, oid: at.oid, base: at.texto })).json;
    const mine = await review({ improvement: { steps: { 'live-check': { on: true }, reviewers: { on: false } } } });
    assert.strictEqual(mine.saca, 1);
    assert.strictEqual(mine.resumen[0], 'Mejora: Revisores, de prendido a apagado. Nadie aparte revisa el código, salvo que toque algo delicado.', 'con las reglas de la organización');
    // otra persona cambió otra cosa del mismo modo
    repo.cambiar({ 'team-repos.json': { ...BASE, work_modes: { improvement: { purpose: 'Para mejorar algo que ya existe y ya se usa.', steps: { 'plan-review': { on: true }, 'approve-plan': { checks: { by_person: true } } } } } } });
    const joined = await send(mine.texto);
    assert.deepStrictEqual([joined.codigo, joined.saca, joined.resumen.length], ['reaplicado', 1, 2], joined.message);
    assert.deepStrictEqual(Object.keys(JSON.parse(joined.texto).work_modes.improvement.steps).sort(), ['approve-plan', 'live-check', 'plan-review', 'reviewers'], 'lo de las dos');
    // y otra cambió lo mismo
    repo.cambiar({ 'team-repos.json': { ...BASE, work_modes: { improvement: { name: 'Arreglo', purpose: 'Para mejorar algo que ya existe y ya se usa.', steps: { 'validate-story': { level: 'max' } } } } } });
    const other = await review({ improvement: { name: 'Retoque', steps: { 'validate-story': { level: 'strong' } } } });
    const clash = await send(other.texto);
    assert.deepStrictEqual([clash.codigo, clash.message], ['se_pisan', T('config.modosSePisan')]);
    assert.deepStrictEqual(clash.conflictos.map((c) => c.dicho), [{ what: 'Arreglo: Nombre', mine: '«Retoque»', theirs: '«Arreglo»' }, { what: 'Arreglo: Validar la historia: modelo', mine: 'potente', theirs: 'máximo' }]);
    assert.strictEqual(repo.empujes.length, 0, 'nada se empuja sin confirmar');
    // «quedarme con lo mío» es revisar lo mismo sobre la versión nueva
    const again = await review({ improvement: { name: 'Re\ntoque' } }, clash.seccion);
    assert.deepStrictEqual(again.resumen, ['Arreglo: Nombre, de «Arreglo» a «Re\ntoque»']);
    const first = await send(again.texto, clash.seccion);
    assert.strictEqual(first.ok, true, first.message);
    assert.strictEqual(api.llamadas.find((c) => c.method === 'POST' && /\/pulls$/.test(c.ruta)).cuerpo.title, `Modo Re toque — lo pide ${LEAD}`, 'un salto de línea no parte el título');
    // con ése abierto, otro no crea ninguno
    const second = await send(again.texto, clash.seccion);
    assert.deepStrictEqual([second.ok, second.codigo, second.enlace], [false, 'pedido_abierto', first.enlace]);
    assert.strictEqual(api.llamadas.filter((c) => c.method === 'POST' && /\/pulls$/.test(c.ruta)).length, 1);
  });
});

test('T20b Enviar_SiempreQuedaUnModoConRevisores @story-9.16 @ac-17 — sacárselos al último se rechaza al revisar, al proponer y al juntar dos cambios', { skip: NO_BACKEND }, async () => {
  const off = { steps: { reviewers: { on: false } } };
  const improvement = { purpose: 'Para mejorar algo que ya existe y ya se usa.', steps: { 'approve-plan': { checks: { by_person: true } } } };
  await withSite({ section: { 'new-feature': off, improvement } }, async ({ repo, post, modes }) => {
    const s = await modes();
    const review = async (edits) => (await post('/revisar', { seccion: 'modos', borrador: { edits }, oid: s.oid, base: s.texto })).json;
    const r = await review({ improvement: off });
    assert.deepStrictEqual([r.ok, r.texto, r.problems.map((p) => p.message)], [false, null, [T('config.modosSinRevisores')]]);
    const doc = { ...BASE, work_modes: { 'new-feature': off, improvement: off } };
    const p = (await post('/proponer', { seccion: 'modos', texto: ORG.formatJson(doc), oid: s.oid, base: s.texto })).json;
    assert.ok(!p.ok && p.message.includes(T('config.modosSinRevisores')), p.message);
    // uno lo pasa a «Cambio chico» y se lo saca a «Mejora»; mientras, otra persona también tocó «Cambio chico»
    const swap = await review({ 'small-change': { steps: { reviewers: { on: true } } }, improvement: off });
    assert.strictEqual(swap.ok, true, JSON.stringify(swap.problems));
    repo.cambiar({ 'team-repos.json': { ...BASE, work_modes: { 'new-feature': off, improvement, 'small-change': { archived: true } } } });
    const joined = (await post('/proponer', { seccion: 'modos', texto: swap.texto, oid: s.oid, base: s.texto })).json;
    assert.deepStrictEqual([joined.codigo, joined.message.includes(T('config.modosSinRevisores'))], ['no_valida', true], joined.message);
    // una apaga «Aprobar el plan» y la otra prende «Revisar el plan»: juntos, esa revisión no correría
    const plan = await review({ improvement: { steps: { 'plan-review': { on: true, checks: { suposicion_falsa: true } } } } });
    assert.strictEqual(plan.ok, true, JSON.stringify(plan.problems));
    repo.cambiar({ 'team-repos.json': { ...BASE, work_modes: { 'new-feature': off, improvement: { ...improvement, steps: { 'approve-plan': { on: false, checks: {} } } } } } });
    const half = (await post('/proponer', { seccion: 'modos', texto: plan.texto, oid: s.oid, base: s.texto })).json;
    assert.deepStrictEqual([half.codigo, half.message.includes(T('config.modosSinAprobar', { modo: 'Mejora' }))], ['no_valida', true], half.message);
    const direct = CHANGES.newProblems(BASE, { ...BASE, work_modes: { improvement: { steps: { 'plan-review': { on: true }, 'approve-plan': { on: false } } } } });
    assert.deepStrictEqual(direct, [T('config.modosSinAprobar', { modo: 'Mejora' })]);
    assert.strictEqual(repo.empujes.length, 0);
  });
});

test('ModosSeccion_ApagadosYSinArchivo @story-9.16 @ac-22 @ac-28 — con los modos apagados la sección sólo se mira y nada se revisa', { skip: NO_BACKEND }, async () => {
  await withSite({ live: false }, async ({ page, post, modes }) => {
    assert.doesNotMatch(page, /site-token|wm-edit/);
    const s = await modes();
    assert.deepStrictEqual([s.estado, s.soloLectura, s.motivo, s.extras], ['cargado', true, T('config.modosApagados'), undefined]);
    // el token de la sesión sale de Configuración: el pedido llega, y la sección lo rechaza
    const r = await post('/revisar', { seccion: 'modos', borrador: { edits: LIVE_ON }, oid: s.oid, base: s.texto });
    assert.ok(r.status === 403 || r.json.ok === false);
  });
  // sin team-repos.json no hay sobre qué cambiar un modo
  await withSite({ repos: false }, async ({ modes }) => {
    const s = await modes();
    assert.deepStrictEqual([s.estado, s.soloLectura, s.motivo, s.extras], ['nuevo', true, T('config.modosSinRepos'), undefined]);
  });
  // si los modos no se pueden armar para editarlos, sólo se miran y dice por qué; Configuración sigue andando
  await withSite({}, async ({ modes, read }) => {
    const real = PAGE.editData;
    PAGE.editData = () => { throw new Error('perfil ilegible\nsegundo renglón'); };
    try {
      const s = await modes();
      assert.deepStrictEqual([s.soloLectura, s.motivo, s.extras], [true, T('config.modosSinArmar', { motivo: 'perfil ilegible' }), undefined]);
      assert.ok((await read()).secciones.length > 5);
    } finally { PAGE.editData = real; }
  });
  // el sitio demo revisa igual y muestra lo que pasaría, con lo que se saca, sin abrir nada
  await withSite({ demo: true }, async ({ repo, api, post, modes }) => {
    const s = await modes();
    const edits = { improvement: { steps: { reviewers: { on: false } } }, urgent: { priority: false } };
    const r = (await post('/revisar', { seccion: 'modos', borrador: { edits }, oid: s.oid, base: s.texto })).json;
    const would = (await post('/proponer', { seccion: 'modos', texto: r.texto, oid: s.oid, base: s.texto })).json;
    assert.deepStrictEqual([would.codigo, would.loQuePasaria.saca, would.loQuePasaria.resumen], ['demo', 1, r.resumen], would.message);
    assert.strictEqual(r.resumen.length, 2);
    assert.deepStrictEqual([repo.empujes.length, api.llamadas.filter((c) => c.method === 'POST').length], [0, 0]);
  });
});

// ════════════════════════════════════════ el guion en la página ════════════════════════════════════════

/** Corre el guion con un documento de mentira: los elementos por id, los clicks y lo que contesta Configuración. */
function browser({ screen, answers, lang = 'es', mode = 'improvement' }) {
  const element = (extra = {}) => {
    const attrs = {};
    return { id: '', textContent: '', innerHTML: '', hidden: false, disabled: false, className: '', href: '', children: [], focused: 0, focus() { this.focused += 1; }, appendChild(x) { this.children.push(x); },
      getAttribute(k) { return k === 'disabled' ? (this.disabled ? '' : null) : k in attrs ? attrs[k] : null; },
      setAttribute(k, v) { if (k === 'disabled') this.disabled = true; else attrs[k] = v; },
      removeAttribute(k) { if (k === 'disabled') this.disabled = false; else delete attrs[k]; }, ...extra };
  };
  const ids = Object.fromEntries(['wm-bar', 'wm-status', 'wm-said', 'wm-actions', 'wm-review', 'wm-discard', 'wm-stop', 'wm-edit', 'wm-modo-titulo'].map((id) => [id, element({ id })]));
  const focus = [];
  const view = element({ querySelector: (sel) => element({ focus: () => focus.push(sel) }), querySelectorAll: () => [] });
  ids['wm-vista'] = view;
  ids['wm-datos'] = element({ textContent: JSON.stringify({ modos: screen.modos, elegido: mode, abierto: null }) });
  const nav = element(); const editBox = element({ hidden: true }); const listeners = {};
  const root = element({ getAttribute: () => PAGE.BASE, addEventListener: (type, fn) => { listeners[type] = fn; }, querySelector: (sel) => (sel === '.wm-modos' ? nav : sel === '.wm-edit' ? editBox : element()) });
  const requests = [];
  const document = { querySelector: (sel) => (sel === '.wm' ? root : sel.startsWith('meta') ? { getAttribute: () => 'tok' } : null), getElementById: (id) => ids[id] || null, addEventListener: (type, fn) => { listeners[type] = fn; }, createElement: () => element(), createTextNode: (x) => x };
  const fetch = async (url, o) => {
    requests.push({ url, body: o.body && JSON.parse(o.body), headers: o.headers });
    const a = answers.shift();
    if (a === 'lost') throw new Error('sin red');
    if (a.status) return { status: a.status, json: async () => { throw new Error('no es JSON'); } };
    return { status: 200, json: async () => copy(typeof a === 'function' ? a(requests[requests.length - 1]) : a) };
  };
  const window = { document, history: { replaceState() {} }, addEventListener: (type, fn) => { listeners[type] = fn; } };
  vm.runInNewContext(PAGE.guion(lang), { window, fetch, crypto: { getRandomValues: (b) => b.fill(7) }, Uint8Array, Promise, JSON, console, setTimeout, clearTimeout });
  const wait = async () => { for (let i = 0; i < 12; i += 1) await new Promise((r) => setImmediate(r)); };
  const node = (attrs, more = {}) => ({ id: attrs.id || '', getAttribute: (k) => (k in attrs ? attrs[k] : null), hasAttribute: (k) => k in attrs, ...more });
  // un botón de la página, o uno del dibujo con sus atributos
  const button = (attrs) => { if (ids[attrs.id]) return ids[attrs.id]; const x = element(); for (const [k, v] of Object.entries(attrs)) x.setAttribute(k, v); return x; };
  const click = async (tag, attrs) => { const x = tag === 'button' ? button(attrs) : node(attrs); listeners.click({ target: { closest: (t) => (t === tag ? x : null) }, preventDefault() {} }); await wait(); };
  return { ids, view, nav, editBox, requests, focus, listeners, press: (attrs) => click('button', attrs), open: (attrs) => click('a', attrs),
    toggle: (id, on) => click('button', { 'data-switch': id, 'aria-checked': String(on) }),
    change: async (attrs, more) => { listeners.change({ target: node(attrs, more) }); await wait(); }, type: async (attrs, value) => { listeners.input({ target: node(attrs, { value }) }); await wait(); } };
}
const answerOf = (screen, more = {}) => ({ ok: true, secciones: [{ id: 'modos', archivo: 'team-repos.json', estado: 'cargado', soloLectura: false, problems: [], texto: ORG.formatJson(screen.doc), oid: 'b'.repeat(40), extras: { modos: screen.modos, levels: screen.levels, efforts: screen.efforts, cap: screen.cap } }],
  proponer: { perfil: { habilitado: true, porArchivo: { 'team-repos.json': { habilitado: true, aplicaSolo: false } } } }, ...more });

test('T13b Guion_EditarRevisarYEnviar @story-9.16 @ac-13 @ac-17 @ac-19 — de «Editar» al enlace del pull request, sólo con lo tocado', async () => {
  const screen = screenOf();
  // lo que muestra un botón mientras el sitio contesta
  const during = [];
  const look = (id, answer) => () => { const x = b.ids[id]; during.push([x.textContent, x.disabled, x.getAttribute('aria-busy')]); return answer; };
  const b = browser({ screen, answers: [look('wm-edit', answerOf(screen)), look('wm-review', { ok: true, texto: 'nuevo\n', resumen: ['Mejora: Revisores, de prendido a apagado', 'Mejora: otra'], saca: 1, problems: [] }),
    { ok: true, codigo: 'pedido', message: 'Pull request abierto', enlace: 'https://github.example/1' }, answerOf(screen)] });
  b.ids['wm-edit'].textContent = 'Editar'; b.ids['wm-review'].textContent = 'Revisar';
  assert.strictEqual(b.editBox.hidden, false, 'el guion muestra «Editar»');
  assert.strictEqual(b.ids['wm-bar'].hidden, true);
  await b.press({ id: 'wm-edit' });
  assert.deepStrictEqual([b.requests[0].url, b.editBox.hidden, b.ids['wm-bar'].hidden, b.ids['wm-review'].disabled], ['/api/config', true, false, true]);
  assert.strictEqual(b.ids['wm-status'].textContent, T('editorModos.sinCambios'));
  assert.strictEqual(b.listeners.beforeunload({ preventDefault() { throw new Error('sin cambios no avisa'); } }), undefined);
  await b.toggle('reviewers', true);
  assert.match(b.view.innerHTML, /aria-checked="false"[^>]*data-switch="reviewers"/);
  assert.deepStrictEqual([b.focus.at(-1), b.ids['wm-review'].disabled, b.ids['wm-status'].textContent], ['[data-switch="reviewers"]', false, T('editorModos.cambiaste', { modos: 'Mejora' })], 'el foco queda en la llave');
  assert.match(b.nav.innerHTML, /data-modo="improvement"[^>]*>Mejora <span class="ct-chip wm-touched">cambiado<\/span>/);
  // salir con cambios sin enviar avisa
  let warned = 0; b.listeners.beforeunload({ preventDefault() { warned += 1; } }); assert.strictEqual(warned, 1);
  // apagar el plan arrastra a su aprobación, y se dice
  await b.toggle('plan', true);
  assert.strictEqual(b.ids['wm-said'].textContent, T('editorModos.tambienApago', { cuales: 'Aprobar el plan' }));
  await b.toggle('plan', false);
  await b.press({ id: 'wm-review' });
  assert.deepStrictEqual([b.requests[1].url, b.requests[1].headers['X-Site-Token'], b.requests[1].body.borrador, b.requests[1].body.oid], ['/api/config/revisar', 'tok', { edits: { improvement: { steps: { reviewers: { on: false } } } } }, 'b'.repeat(40)]);
  assert.match(b.view.innerHTML, /<div class="wm-removes"><h3>Se saca un control<\/h3><ul><li>Mejora: Revisores, de prendido a apagado<\/li><\/ul><\/div>/);
  assert.deepStrictEqual([b.focus.at(-1), b.ids['wm-review'].hidden], ['#wm-changes', true], 'con «Qué cambia» abierto no queda otro «Revisar»');
  assert.deepStrictEqual(during, [[T('editorModos.abriendo'), true, 'true'], [T('editorModos.revisando'), true, 'true']], 'mientras espera, el botón dice lo que hace y no se toca dos veces');
  assert.deepStrictEqual([b.ids['wm-edit'], b.ids['wm-review']].map((x) => [x.textContent, x.disabled, x.getAttribute('aria-busy')]), [['Editar', false, null], ['Revisar', false, null]], 'y después queda como estaba');
  await b.press({ 'data-action': 'send' });
  assert.deepStrictEqual([b.requests[2].url, b.requests[2].body.texto, b.requests[2].body.marca], ['/api/config/proponer', 'nuevo\n', '07'.repeat(16)]);
  assert.deepStrictEqual([b.ids['wm-said'].textContent, b.ids['wm-said'].children[1].href, b.editBox.hidden, b.ids['wm-actions'].hidden], ['Pull request abierto', 'https://github.example/1', false, true], 'el enlace, y fuera de la edición');
  assert.doesNotMatch(b.view.innerHTML, /data-switch/);
});

test('T13c Guion_CamposDescartarYLoQueNoSale @story-9.16 @ac-13 @ac-20 — escribir, elegir, descartar; el sitio que no contesta; dos versiones de lo mismo', async () => {
  const screen = screenOf();
  const clash = { ok: false, codigo: 'se_pisan', message: 'se pisan', problems: [], conflictos: [{ dicho: { what: 'Mejora: Nombre', mine: '«A»', theirs: '«B»' } }], seccion: { texto: 'punta\n', oid: 'c'.repeat(40) } };
  const reviewed = { ok: true, texto: 'nuevo\n', resumen: ['x'], saca: 0, problems: [] };
  const b = browser({ screen, answers: [answerOf(screen), 'lost', reviewed, 'lost', { ok: true, estado: 'no_hay' }, clash, reviewed, answerOf(screen)] });
  await b.press({ id: 'wm-edit' });
  await b.type({ 'data-field': 'name' }, 'Urgencia');
  assert.deepStrictEqual([b.ids['wm-modo-titulo'].textContent, b.ids['wm-status'].textContent, b.ids['wm-review'].disabled], ['Urgencia', T('editorModos.problema.nombreRepetido', { modo: 'Urgencia' }), true]);
  await b.type({ 'data-field': 'name' }, 'A');
  await b.change({ 'data-field': 'priority' }, { checked: true });
  await b.open({ 'data-paso': 'reviewers' });
  await b.change({ 'data-field': 'rounds' }, { value: '2' });
  await b.open({ 'data-paso': 'approve-plan' });
  await b.press({ id: 'wm-review' });
  assert.deepStrictEqual(b.requests[1].body.borrador.edits, { improvement: { name: 'A', priority: true, steps: { reviewers: { max_rounds: 2 } } } });
  assert.ok(b.view.innerHTML.includes(T('editorModos.sinRespuesta')), 'sin respuesta, se dice');
  assert.doesNotMatch(b.view.innerHTML, /data-action="send"/, 'y no se puede enviar lo que no se revisó');
  await b.press({ 'data-action': 'back' });
  assert.strictEqual(b.ids['wm-review'].hidden, false);
  await b.press({ id: 'wm-review' });
  await b.press({ 'data-action': 'send' });
  assert.match(b.requests[4].url, /^\/api\/config\/propuesta\?seccion=modos&marca=(07){16}$/, 'sin respuesta al enviar, pregunta si llegó');
  assert.strictEqual(b.ids['wm-said'].textContent, T('editorModos.sinRespuesta'));
  await b.press({ 'data-action': 'send' });
  assert.match(b.view.innerHTML, /Lo tuyo: «A»<\/p><p>Lo de ahora: «B»/);
  await b.press({ 'data-action': 'mine' });
  assert.deepStrictEqual([b.requests[6].body.oid, b.requests[6].body.base], ['c'.repeat(40), 'punta\n'], 'lo mío, sobre la versión de ahora');
  await b.press({ 'data-action': 'back' });
  await b.press({ id: 'wm-discard' });
  assert.deepStrictEqual([b.ids['wm-status'].textContent, b.ids['wm-said'].textContent, b.ids['wm-discard'].hidden, b.ids['wm-stop'].hidden], [T('editorModos.sinCambios'), T('editorModos.descartado'), true, false]);
  await b.press({ id: 'wm-stop' });
  assert.deepStrictEqual([b.editBox.hidden, b.ids['wm-bar'].hidden], [false, true]);
  // una respuesta que no se entiende nunca deja la página trabada ni en silencio: la sesión vencida, un error del sitio, un
  // «no» sin motivo y uno que rompe el dibujo
  for (const [answer, says] of [[{ status: 401 }, 'editorModos.sinSesion'], [{ status: 500 }, 'editorModos.sinRespuesta'], [{ ok: false }, 'editorModos.sinRespuesta']]) {
    const odd = browser({ screen, answers: [answerOf(screen), answer] });
    await odd.press({ id: 'wm-edit' }); await odd.toggle('reviewers', true); await odd.press({ id: 'wm-review' });
    assert.ok(odd.view.innerHTML.includes(T(says)), JSON.stringify(answer));
    assert.match(odd.view.innerHTML, /data-action="back"/);
  }
  const broken = browser({ screen, answers: [answerOf(screen), { ...reviewed, resumen: 7 }] });
  await broken.press({ id: 'wm-edit' }); await broken.toggle('reviewers', true); await broken.press({ id: 'wm-review' });
  assert.deepStrictEqual([broken.ids['wm-said'].textContent, broken.ids['wm-discard'].disabled], [T('editorModos.sinRespuesta'), false]);
  // enviado y sin poder releer: dice que salió, con su enlace, y vuelve a mostrar lo que tiene el repo; nunca «probá de nuevo»
  const opened = { ok: true, codigo: 'pedido', message: 'Pull request abierto', enlace: 'https://github.example/1' };
  for (const after of ['lost', { ok: true, secciones: [{ id: 'modos', soloLectura: false, problems: [], extras: {} }] }]) {
    const done = browser({ screen, answers: [answerOf(screen), reviewed, opened, after] });
    await done.press({ id: 'wm-edit' }); await done.toggle('reviewers', true); await done.press({ id: 'wm-review' }); await done.press({ 'data-action': 'send' });
    assert.deepStrictEqual([done.ids['wm-said'].textContent, done.ids['wm-said'].children.at(-1).href, done.ids['wm-actions'].hidden, done.ids['wm-edit'].disabled], ['Pull request abierto', 'https://github.example/1', true, false], JSON.stringify(after));
    assert.doesNotMatch(done.view.innerHTML, /data-switch|data-action="send"/);
    assert.doesNotMatch(done.nav.innerHTML, /wm-touched/);
    assert.match(done.view.innerHTML, /si hay hallazgos/, 'con sus revisores, como en el repo');
  }
  // «Descartar lo mío» le pide al sitio que vuelva a leer; una sección que sólo se mira no abre la edición
  const shut = browser({ screen, answers: [{ ...answerOf(screen), secciones: [{ id: 'modos', soloLectura: true, motivo: 'sin permiso', problems: [] }] }] });
  await shut.press({ id: 'wm-edit' });
  assert.deepStrictEqual([shut.ids['wm-said'].textContent, shut.editBox.hidden, shut.ids['wm-bar'].hidden, shut.ids['wm-actions'].hidden], ['sin permiso', false, false, true]);
});

test('T13d Guion_EnIngles @story-9.16 @ac-13 @ac-17 — editar, abrir cada ficha, revisar y enviar en inglés: ni una clave ni un texto en castellano', async () => {
  const screen = screenOf();
  const raw = /editorModos\.|config\.|paso\.|\{[a-z]+\}|undefined/;
  // los textos que no son iguales en los dos idiomas, sin los que traen un dato adentro
  const spanish = Object.keys(TX.TEXTOS).filter((k) => /^(editorModos|paso)\./.test(k)).map((k) => [T(k), T(k, {}, 'en')]).filter(([es, en]) => es !== en && es.length > 12 && !es.includes('{')).map(([es]) => es);
  assert.ok(spanish.length > 60, String(spanish.length));
  const check = (html, where) => {
    const text = html.replace(/<[^>]*>/g, '\n').replace(/&#39;/g, "'");
    assert.doesNotMatch(text, raw, where);
    for (const es of spanish) assert.ok(!text.includes(es), `${where}: «${es}»`);
  };
  const b = browser({ screen, lang: 'en', answers: [answerOf(screen), { ok: true, texto: 'nuevo\n', resumen: ['x'], saca: 1, problems: [] }, 'lost', { estado: 'no_hay' }] });
  await b.press({ id: 'wm-edit' });
  assert.strictEqual(b.ids['wm-status'].textContent, T('editorModos.sinCambios', {}, 'en'));
  await b.toggle('plan', true);
  assert.strictEqual(b.ids['wm-said'].textContent, T('editorModos.tambienApago', { cuales: T('paso.approve-plan', {}, 'en') }, 'en'));
  await b.press({ id: 'wm-review' });
  check(b.view.innerHTML, 'revisar');
  assert.match(b.view.innerHTML, new RegExp(`<h2[^>]*>${T('editorModos.queCambia', {}, 'en')}</h2>`));
  await b.press({ 'data-action': 'send' });
  assert.strictEqual(b.ids['wm-said'].textContent, T('editorModos.sinRespuesta', {}, 'en'));
  for (const id of FACTORY) for (const open of [null, ...screen.mode(id).steps.map((s) => s.id)]) check(drawn(screen, screen.mode(id), open, {}, 'en'), `${id}/${open}`);
});

test('Revision_LoQueMuestra @story-9.16 @ac-17 @ac-20 — sin identidad de escritura dice por qué; los problemas, sin «Enviar»; nada cambia; todo escapado', () => {
  const r = { texto: 'x', lines: ['<b>uno'], removes: 0, message: '', problems: [], notes: [], conflicts: [], stale: false, can: true, why: null, alone: false };
  const t = words('es');
  assert.match(drawReview(r, t), /&lt;b&gt;uno[\s\S]*data-action="send"/);
  assert.ok(drawReview({ ...r, alone: true }, t).includes(T('editorModos.seAplicaSolo')));
  const closed = drawReview({ ...r, can: false, why: 'sin permiso' }, t);
  assert.ok(closed.includes(T('editorModos.noSeEnvia', { motivo: 'sin permiso' })) && !closed.includes('data-action="send"'));
  const wrong = drawReview({ ...r, texto: null, lines: [], problems: ['no va'] }, t);
  assert.ok(wrong.includes('no va') && !wrong.includes('data-action="send"') && wrong.includes('data-action="back"'));
  assert.ok(drawReview({ ...r, lines: [] }, t).includes(T('editorModos.nadaCambia')));
  const stale = drawReview({ ...r, texto: null, lines: [], stale: true, message: 'ya no anda' }, t);
  assert.ok(stale.includes('data-action="theirs"') && !stale.includes('data-action="mine"'), 'sin nada que se pise, sólo tomar lo de ahora');
});
