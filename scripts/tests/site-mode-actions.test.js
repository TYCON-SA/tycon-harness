'use strict';
/*
 * site-mode-actions.test.js — elegir y sacar acciones extra de un modo de trabajo desde el sitio: la lista de las que se
 * pueden poner, lo que se manda, lo que se escribe en team-repos.json y las palabras de «Revisar».
 *
 * La página es scripts/site/tabs/work-modes-page.js (sus funciones viajan al navegador y acá corren en Node); la lista
 * sale de skills/tycon-pipeline/scripts/lib/how-it-works.js; lo que se escribe, scripts/site/mode-changes.js; revisar,
 * scripts/site/tabs/config.js. Los paquetes son de juguete, en un perfil temporal. Nombres inventados.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const { ROOT, T, words, copy, tmp, docOf, screenOf, stepOf, withSite, browser, answerOf } = require('./lib/site-modes-lab.js');
const WM = require(path.join(ROOT, 'scripts', 'lib', 'work-modes.js'));
const ORG = require(path.join(ROOT, 'scripts', 'lib', 'org-config.js'));
const PAGE = require(path.join(ROOT, 'scripts', 'site', 'tabs', 'work-modes-page.js'));
const CHANGES = require(path.join(ROOT, 'scripts', 'site', 'mode-changes.js'));
const { hayHttpBackend } = require('./lib/git-http-repo.js');
const { changesOf, changeStep, settle, drawFields } = PAGE.SHIPPED;
const { TAKES } = CHANGES;

const NO_BACKEND = !hayHttpBackend() && !process.env.CI && 'git http-backend no está en esta máquina: el repo por HTTP no se puede armar';
const RUN = ['node', '-e', '0'];
const action = (id, more = {}) => ({ id, name: `Acción ${id}`, run: RUN, ...more });
const row = (ref, stops) => ({ action: ref, ...(stops === undefined ? {} : { stop_on_fail: stops }) });
const at = (step, before, after = []) => ({ steps: { [step]: { on: true, actions: { before, after } } } });

/** «Editar» sobre un perfil con paquetes: lo que recibe la página y cómo se llaman las cosas en palabras. */
function screenWith(section, { packs = { base: [action('uno'), action('dos')] }, active = 'all' } = {}) {
  const dir = tmp('mode-actions-');
  const doc = docOf(section);
  fs.writeFileSync(path.join(dir, 'team-repos.json'), ORG.formatJson(doc));
  fs.writeFileSync(path.join(dir, 'team-profile.json'), JSON.stringify({ packs: { default: active } }));
  for (const [name, extraActions] of Object.entries(packs)) {
    fs.mkdirSync(path.join(dir, 'packs', name), { recursive: true });
    fs.writeFileSync(path.join(dir, 'packs', name, 'pack.json'), JSON.stringify({ name, description: 'de juguete', extraActions }));
  }
  const data = PAGE.editData({ profileDir: dir, doc });
  return { ...data, dir, doc, words: PAGE.forWords(dir), mode: (id) => data.modos.find((m) => m.key === id) };
}
const put = (screen, step, moment, ref, stops = false) => step[moment].push({ ...copy(screen.actions.find((a) => a.ref === ref)), stopOnFail: stops });
/** Cambia un modo como lo haría la página y devuelve lo escrito y lo dicho. */
function edit(screen, id, change) {
  const first = screen.mode(id);
  const now = copy(first);
  change(now);
  const edits = { [id]: changesOf(first, now) };
  const r = CHANGES.applyEdits(screen.doc.work_modes, edits);
  assert.ok(r.section, (r.problems || []).join(' · '));
  const after = { ...screen.doc, work_modes: r.section };
  return { edits, section: r.section, problems: WM.readModes({ text: JSON.stringify(after) }).problems,
    said: CHANGES.describe(screen.doc, after, 'es', screen.words.added, screen.words.names) };
}
/** El hueco del dibujo donde caen las acciones de ese lugar: `@n`, el de arriba del paso `n`. */
const gapOf = (mode, step, when) => `@${mode.steps.findIndex((s) => s.id === step) + (when === 'after' ? 1 : 0)}`;
const draw = (screen, mode, open, { lang = 'es', editable = true } = {}) => PAGE.drawMode(mode, { t: words(lang), open, loops: PAGE.VUELTAS, base: PAGE.BASE, editable, fields: drawFields, whole: () => '', list: screen.modos,
  levels: screen.levels, efforts: screen.efforts, cap: screen.cap, actions: screen.actions });
/** El costado con ese hueco abierto. */
const side = (screen, mode, step, when, o) => draw(screen, mode, gapOf(mode, step, when), o).split('<section class="wm-lado')[1];
/** Lo que hay en la línea del dibujo, de arriba a abajo: cada tarjeta con su id, cada acción con su lugar y cada «+». */
const column = (html) => [...html.split('<section class="wm-lado')[0].matchAll(/<(?:a|div) class="([^"]+)" style="grid-row:(\d+)"(.*?)(?=<(?:a|div) class="[^"]+" style="grid-row|$)/gs)]
  .map(([, clase, line, rest]) => ({ line: Number(line), what: clase.startsWith('wm-mas') ? '+' : clase.startsWith('wm-accion') ? rest.match(/<b>(.*?)<\/b><small aria-hidden="true">.*?<\/small><span class="wm-oculto"> (.*?)<\/span>/).slice(1).join(' ') : rest.match(/data-paso="([^"]+)"/)[1], clase }));

// ════════════════════════════════════════ la lista ════════════════════════════════════════

test('Acciones_LaListaConSuMotivo @story-9.16 @ac-7 — las de los paquetes, agrupadas; la mal escrita, la repetida y la de un paquete apagado, en gris y con el porqué', () => {
  const screen = screenWith(undefined, { packs: { base: [action('uno'), action('mal', { run: 'node' }), action('dup'), action('dup'), { name: 'Sin id', run: RUN }], movil: [action('firmar')] }, active: ['base'] });
  assert.deepStrictEqual(screen.actions.map((a) => [a.ref, a.why && a.why.key]), [['base/uno', null], ['base/mal', 'invalid'], ['base/dup', 'repeated'], ['base/?', 'invalid'], ['movil/firmar', 'inactive']]);
  const html = side(screen, screen.mode('improvement'), 'implement', 'before');
  assert.ok(html.includes(`<optgroup label="${T('editorModos.delPaquete', { paquete: 'base' })}">`) && html.includes(T('editorModos.delPaquete', { paquete: 'movil' })));
  assert.match(html, /<option value="base\/uno">Acción uno<\/option>/);
  assert.match(html, /<option value="movil\/firmar" disabled>/);
  assert.ok(html.includes(T('editorModos.porQueNo', { accion: 'Acción firmar', motivo: T('modos.motivo.inactive', { paquete: 'movil' }) })), 'el motivo entero, abajo de la lista');
  assert.ok(html.includes(T('editorModos.accionesAyuda')), 'dice dónde se escriben y en qué repos no corren');
});

test('Acciones_SinNingunaDiceComoConseguirla @story-9.16 @ac-7 — sin acciones, la frase para pedirla y ningún botón; en los dos idiomas', () => {
  const screen = screenOf();
  assert.deepStrictEqual(screen.actions, []);
  for (const lang of ['es', 'en']) {
    const html = side(screen, screen.mode('improvement'), 'implement', 'before', { lang });
    for (const key of ['accionesNinguna', 'accionesFrase', 'accionesDespues']) assert.ok(html.includes(T(`editorModos.${key}`, {}, lang)), `${lang}: ${key}`);
    assert.ok(!html.includes('data-add') && !html.includes('<select id="wm-add'));
  }
});

test('Acciones_DondeDiceElArnes @story-9.16 @ac-7 — cada paso, prendido y apagado, las ofrece si el arnés las acepta ahí; la página no tiene su propia lista', () => {
  const screen = screenWith();
  for (const s of screen.mode('new-feature').steps) {
    assert.deepStrictEqual(s.takes, TAKES[s.id], s.id);
    for (const on of s.core ? [true] : [true, false]) {
      const mode = copy(WM.FACTORY_MODES[0]);
      Object.assign(mode.steps[s.id], { on, actions: { before: [row('base/uno')], after: [] } });
      const rejected = WM.validateMode(mode, { key: 'new-feature' }).some((p) => p.includes(`steps.${s.id}.actions`));
      assert.strictEqual(TAKES[s.id][on ? 'on' : 'off'], !rejected, `${s.id} ${on ? 'prendido' : 'apagado'}: lo que contesta el arnés`);
    }
    // la página sigue lo que le digan, sea el paso que sea: el «+» y la lista salen sólo donde se puede
    for (const on of [true, false]) for (const yes of [true, false]) for (const when of WM.ACTION_MOMENTS) {
      const mode = copy(screen.mode('new-feature'));
      for (const x of mode.steps) x.takes = { on: false, off: false };
      Object.assign(stepOf(mode, s.id), { on, takes: { on: on && yes, off: !on && yes } });
      const html = side(screen, mode, s.id, when);
      const what = `${when} ${s.id} ${on ? 'prendido' : 'apagado'}, ${yes ? 'acepta' : 'no acepta'}`;
      assert.deepStrictEqual(html.match(/data-add="[^"]+"/g), yes ? [`data-add="${s.id}:${when}"`] : null, what);
      assert.strictEqual(html.includes(T('editorModos.accionesApagado')), yes && !on, `${what}: apagado, cuándo corren`);
      assert.strictEqual(column(draw(screen, mode, null)).filter((x) => x.what === '+').length, yes ? 2 : 0, `${what}: uno arriba y otro abajo`);
      // si el arnés no las acepta ahí, lo que haya quedado puesto no se manda
      const now = copy(mode);
      put(screen, stepOf(now, s.id), when, 'base/uno');
      assert.strictEqual(Boolean(changesOf(mode, now)), yes, `${what}: lo que se manda`);
    }
  }
});

test('Acciones_PegadasASuPaso @story-9.16 @ac-7 — las de antes, arriba de su tarjeta; las de después, abajo, en el orden en que corren; entre un paso con lo suyo y el siguiente, un «+», sólo editando', () => {
  const screen = screenWith();
  const mode = copy(screen.mode('improvement'));
  for (const s of mode.steps) s.takes = { on: true, off: true };
  const plain = column(draw(screen, mode, null));
  assert.deepStrictEqual([plain.length, plain.filter((x) => x.what === '+').length], [23, 12], 'once pasos y doce huecos');
  put(screen, stepOf(mode, 'plan'), 'before', 'base/uno');
  put(screen, stepOf(mode, 'approve-plan'), 'after', 'base/uno');
  put(screen, stepOf(mode, 'implement'), 'before', 'base/dos', true); put(screen, stepOf(mode, 'implement'), 'before', 'base/uno');
  put(screen, stepOf(mode, 'live-check'), 'after', 'base/dos');
  assert.strictEqual(stepOf(mode, 'live-check').on, false);
  const [before, after] = WM.ACTION_MOMENTS.map((w) => (name, step) => `${name} ${T(`editorModos.accion.${w}`, { paso: T(`paso.${step}`) })}`);
  const resting = after('Acción dos', 'live-check') + T('editorModos.cuandoEstePrendido');
  const line = ['+', 'start', '+', 'validate-story', '+', before('Acción uno', 'plan'), 'plan', '+', 'plan-review', '+', 'approve-plan', after('Acción uno', 'approve-plan'), '+', before('Acción dos', 'implement'), before('Acción uno', 'implement'),
    'implement', '+', 'run-tests', '+', 'reviewers', '+', 'adversarial-pass', '+', 'live-check', resting, '+', 'prepare-commit', '+'];
  for (const editable of [true, false]) {
    const html = draw(screen, mode, null, { editable });
    const seen = column(html);
    assert.deepStrictEqual(seen.map((x) => x.what), editable ? line : line.filter((x) => x !== '+'));
    assert.deepStrictEqual(seen.map((x) => x.line), seen.map((_, i) => i + 1), 'cada cosa en su fila');
    // la caja «El plan» abarca lo de sus pasos, y las vueltas llegan a la tarjeta, no a la acción de arriba
    const row = (what) => seen.find((x) => x.what === what).line;
    assert.ok(html.includes(`<div class="wm-caja" style="grid-row:${row('plan') - 1}/${row('approve-plan') + 2}">`) && html.includes(`style="grid-row:${row('implement')}/${row('reviewers') + 1}"`));
    assert.deepStrictEqual(seen.filter((x) => x.clase.includes('quieta')).map((x) => x.what), [resting], 'la de un paso apagado se ve apagada, y lo dice');
    assert.strictEqual(html.split(`<small class="stops">· ${T('modos.frena')}</small>`).length, 2, 'cuál frena');
    assert.strictEqual(html.split('<use href="#wm-accion"/>').length, 6, 'cada una con su ícono, que no es el de ningún paso');
  }
  // tocar una abre los dos lugares de su hueco; mirando, sin nada para tocar, y por su dirección también
  const seenIn = (editable) => side(screen, mode, 'implement', 'before', { editable });
  assert.ok(seenIn(true).includes('data-drop="approve-plan:after:0"') && seenIn(true).includes('data-stops="implement:before:1"'));
  assert.ok(seenIn(false).includes(T('editorModos.frenaAyuda', { paquete: 'base' })) && !/<(button|select|input)/.test(seenIn(false)));
  assert.strictEqual(draw(screen, mode, gapOf(mode, 'implement', 'before')).split(`data-paso="${gapOf(mode, 'implement', 'before')}" aria-current="true"`).length, 5, 'las tres de ese hueco y su «+», marcadas como abiertas');
  assert.ok(side(screen, mode, 'live-check', 'after', { editable: false }).includes(T('editorModos.accionesApagado')));
  // lo que ya estaba puesto donde el arnés no la acepta se ve y se puede sacar, y no se ofrece otra
  stepOf(mode, 'implement').takes = { on: false, off: false };
  stepOf(mode, 'implement').before.pop();
  assert.deepStrictEqual([seenIn(true).match(/data-add="[^"]+"/g), seenIn(true).split('data-drop="implement:before:').length], [['data-add="approve-plan:after"'], 2]);
  assert.ok(draw(screen, mode, gapOf(mode, 'start', 'before'), { editable: false }).includes('id="wm-modo-titulo"'), 'un hueco vacío, mirando: los datos del modo');
});

test('Acciones_UnHuecoPorSuDireccion @story-9.16 @ac-7 — la página abre el que nombra la dirección, y uno que no existe no la rompe', () => {
  const { buildModel } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'how-it-works.js'));
  const { modos } = buildModel({ treeDir: ROOT, profileDir: screenWith({ improvement: at('implement', [row('base/uno')]) }).dir, live: true });
  const page = (paso) => PAGE.renderPage(modos, { idioma: 'es', modo: 'improvement', paso, live: true });
  assert.ok(page('@5').includes('id="wm-ficha"') && page('@5').includes(T('editorModos.accionesAyuda')));
  for (const paso of ['@99', '@', '@-1', '@5x', '@05', '@1']) assert.ok(page(paso).includes('id="wm-modo-titulo"'), paso);
});

test('Acciones_ConCincoNoEntraOtra @story-9.16 @ac-7 — en ese momento lo dice; en el otro se sigue ofreciendo', () => {
  const screen = screenWith(undefined, { packs: { base: ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => action(id)) } });
  const mode = copy(screen.mode('new-feature'));
  for (const id of ['a', 'b', 'c', 'd', 'e']) put(screen, stepOf(mode, 'implement'), 'before', `base/${id}`);
  const html = side(screen, mode, 'implement', 'before');
  assert.ok(html.includes(T('editorModos.accionesLleno', { n: WM.ACTIONS_MAX })) && !html.includes('data-add="implement:before"') && html.includes('data-add="approve-plan:after"'));
});

test('Acciones_ElTextoDeUnPaqueteNoSeCuela @story-9.16 @ac-7 — un nombre con marcas sale escrito, en la lista, en la ficha y en el dibujo', () => {
  const screen = screenWith({ improvement: at('implement', [row('base/raro')]) }, { packs: { base: [action('raro', { name: '<img src=x>"&' }), action('otro', { name: '</select><b>' })] } });
  const mode = screen.mode('improvement');
  for (const [open, times] of [[gapOf(mode, 'implement', 'before'), 5], ['implement', 3]]) {
    const html = draw(screen, mode, open);
    assert.ok(!html.includes('<img') && !html.includes('</select><b>'), open);
    assert.strictEqual(html.split('&lt;img src=x&gt;&quot;&amp;').length, times, `${open}: el dibujo, la ficha, el botón de sacarla y la lista del otro lugar`);
  }
});

// ════════════════════════════════════════ lo que se escribe ════════════════════════════════════════

test('Acciones_EscribeSoloEsePaso @story-9.16 @ac-7 @ac-17 — agregar en un modo de fábrica escribe sus dos listas y nada más de los pasos', () => {
  const screen = screenWith();
  const { edits, section, problems, said } = edit(screen, 'improvement', (m) => put(screen, stepOf(m, 'implement'), 'after', 'base/uno', true));
  assert.deepStrictEqual(edits.improvement, { steps: { implement: { actions: { before: [], after: [row('base/uno', true)] } } } });
  assert.deepStrictEqual([Object.keys(section.improvement.steps), problems], [['implement'], []]);
  assert.deepStrictEqual([said.lines, said.removes], [['Mejora: después de «Implementar» corre «Acción uno». Si falla, el trabajo no sigue.'], 0]);
});

test('Acciones_LaQueNoSeEncuentraSeConserva @story-9.16 @ac-25 — sigue en su lugar con su motivo, y agregar otra no la saca', () => {
  const screen = screenWith({ improvement: at('plan', [row('perdida/vieja', true)]) });
  const step = stepOf(screen.mode('improvement'), 'plan');
  assert.deepStrictEqual([step.before[0].ref, step.before[0].why.key], ['perdida/vieja', 'missing']);
  assert.ok(side(screen, screen.mode('improvement'), 'plan', 'before').includes(T('editorModos.noDisponible', { motivo: T('modos.motivo.missing') })));
  const { section, said } = edit(screen, 'improvement', (m) => put(screen, stepOf(m, 'plan'), 'before', 'base/uno'));
  assert.deepStrictEqual(section.improvement.steps.plan.actions.before, [row('perdida/vieja', true), row('base/uno', false)]);
  assert.strictEqual(said.lines.length, 1);
});

test('Acciones_ApagarYPrenderElPaso @story-9.16 @ac-5 @ac-7 — apagado, sus acciones dejan de correr y se dice; prendido de nuevo no queda ningún cambio', () => {
  const screen = screenWith({ improvement: at('plan', [], [row('base/uno', true)]) });
  const { section, problems, said } = edit(screen, 'improvement', (m) => { changeStep(m, 'plan', false); settle(m); });
  // quedan puestas si el arnés las acepta en un paso apagado; si no, se van con él
  assert.deepStrictEqual([section.improvement.steps.plan, problems], [TAKES.plan.off ? { on: false, actions: { before: [], after: [row('base/uno', true)] } } : { on: false }, []]);
  assert.ok(said.lines.slice(0, said.removes).includes(TAKES.plan.off ? 'Mejora: con «Armar el plan» apagado, sus acciones quedan puestas y no corren: «Acción uno».'
    : 'Mejora: después de «Armar el plan» ya no corre «Acción uno».'), 'frenaba: se dice entre lo que se saca');
  const now = copy(screen.mode('improvement'));
  changeStep(now, 'plan', false); settle(now); changeStep(now, 'plan', true); settle(now);
  assert.strictEqual(changesOf(screen.mode('improvement'), now), null);
});

test('Acciones_EnUnPasoApagado @story-9.16 @ac-7 — lo que se pone, se saca o se prende se dice como lo que es: no corre mientras el paso esté apagado', () => {
  const off = (before) => ({ improvement: { steps: { 'live-check': { on: false, actions: { before, after: [] } } } } });
  const say = (from, to, lang = 'es') => CHANGES.describe(docOf(from), docOf(to), lang, {}, { 'base/uno': 'Acción uno' });
  if (!TAKES['live-check'].off) {
    assert.ok(WM.readModes({ text: JSON.stringify(docOf(off([row('base/uno')]))) }).problems.length > 0, 'el arnés no la acepta ahí');
    return;
  }
  assert.deepStrictEqual(say(off([]), off([row('base/uno', true)])).lines, ['Mejora: antes de «Probar en vivo» (cuando esté prendido) corre «Acción uno». Si falla, el trabajo no sigue.']);
  assert.deepStrictEqual(say(off([row('base/uno', true)]), off([])), { lines: ['Mejora: antes de «Probar en vivo» (cuando esté prendido) ya no corre «Acción uno».'], removes: 0, names: ['Mejora'] }, 'no corría: no se saca ningún control');
  const on = (stops) => ({ improvement: { steps: { 'live-check': { on: true, actions: { before: [row('base/uno', stops)], after: [] } } } } });
  assert.match(say(off([row('base/uno', true)]), on(true)).lines[0], /^Mejora: Probar en vivo, de apagado a prendido, con: .*«Acción uno»$/);
  // apagarlo saca un control si la acción frenaba antes; que pase a frenar en el mismo cambio no cuenta
  const quiet = T('editorModos.cambioAccionesQuietas', { modo: 'Mejora', paso: 'Probar en vivo', acciones: '«Acción uno»' });
  const isRemoval = ({ lines, removes }) => { assert.ok(lines.includes(quiet), lines.join(' | ')); return lines.indexOf(quiet) < removes; };
  assert.deepStrictEqual([isRemoval(say(on(true), off([row('base/uno')]))), isRemoval(say(on(false), off([row('base/uno', true)])))], [true, false]);
  for (const lang of ['es', 'en']) for (const [from, to] of [[[], [row('base/uno')]], [[row('base/uno')], []], [[row('base/uno')], [row('base/uno', true)]], [[row('base/uno', true)], [row('base/uno')]]]) {
    assert.doesNotMatch(say(off(from), off(to), lang).lines.join(), /,,|,\)|\(,/, `${lang}: la frase se lee bien`);
  }
  // la página lo ve puesto, aunque hoy no corra
  assert.deepStrictEqual(stepOf(screenWith(off([row('base/uno')])).mode('improvement'), 'live-check').before.map((a) => a.ref), ['base/uno']);
});

test('Acciones_LoQueElSitioRechaza @story-9.16 @ac-7 @ac-16 — una lista mal armada, una repetida, seis, o una donde el arnés no la acepta: nunca entra', () => {
  const refused = (step, actions) => {
    const r = CHANGES.applyEdits(undefined, { improvement: { steps: { [step]: { actions } } } });
    return Boolean(r.problems) || WM.readModes({ text: JSON.stringify(docOf(r.section)) }).problems.length > 0;
  };
  for (const bad of ['x', null, [], {}, { before: 'x', after: [] }, { before: [] }, { before: [], after: [], otra: 1 }, { before: [{ action: '../x' }], after: [] }, { before: [null], after: [] },
    { before: [row('base/uno'), row('base/uno')], after: [] }, { before: [1, 2, 3, 4, 5, 6].map((n) => row(`base/a${n}`)), after: [] }]) assert.ok(refused('implement', bad), JSON.stringify(bad));
  // en «Mejora», cada paso como está: entra justo donde el arnés la acepta
  for (const s of screenOf().mode('improvement').steps) assert.strictEqual(refused(s.id, { before: [row('base/uno')], after: [] }), !TAKES[s.id][s.on ? 'on' : 'off'], s.id);
});

// ════════════════════════════════════════ las palabras ════════════════════════════════════════

test('Acciones_SacarUnaQueFrenaEsSacarUnControl @story-9.16 @ac-7 @ac-16 — sacarla, que deje de frenar o cambiar a un predeterminado que no la trae va primero', () => {
  const screen = screenWith({ improvement: at('implement', [row('base/uno', true)], [row('base/dos', true)]) });
  const { said } = edit(screen, 'improvement', (m) => { stepOf(m, 'implement').before[0].stopOnFail = false; stepOf(m, 'implement').after.pop(); });
  assert.deepStrictEqual([said.lines, said.removes], [['Mejora: después de «Implementar» ya no corre «Acción dos».', 'Mejora: si «Acción uno» falla antes de «Implementar», ahora avisa y sigue.'], 2]);
  // sacar una que sólo avisa, que otra empiece a frenar y cambiar el orden se dicen, y no sacan ningún control
  const soft = screenWith({ improvement: at('implement', [row('base/uno'), row('base/dos')]) });
  assert.strictEqual(edit(soft, 'improvement', (m) => stepOf(m, 'implement').before.shift()).said.removes, 0);
  assert.deepStrictEqual(edit(soft, 'improvement', (m) => { stepOf(m, 'implement').before[1].stopOnFail = true; }).said, { lines: ['Mejora: si «Acción dos» falla antes de «Implementar», ahora el trabajo no sigue.'], removes: 0, names: ['Mejora'] });
  assert.deepStrictEqual(edit(soft, 'improvement', (m) => stepOf(m, 'implement').before.reverse()).said.lines, ['Mejora: cambia el orden de las acciones de «Implementar».']);
  // el orden se dice también si en el mismo cambio se suma otra: una que frena corta a las que siguen
  const swapped = edit(soft, 'improvement', (m) => { const step = stepOf(m, 'implement'); step.before.reverse(); put(soft, step, 'after', 'base/uno'); }).said.lines;
  assert.deepStrictEqual(swapped, ['Mejora: después de «Implementar» corre «Acción uno». Si falla, avisa y sigue.', 'Mejora: cambia el orden de las acciones de «Implementar».']);
  // el predeterminado nuevo trae otra que se llama igual: no es la misma
  const same = { packs: { base: [action('uno', { name: 'Lint' })], otra: [action('uno', { name: 'Lint' })] } };
  const other = screenWith({ 'new-feature': at('implement', [row('base/uno', true)], [row('base/uno', true)]), improvement: at('implement', [], [row('otra/uno', true)]) }, same);
  const r = CHANGES.applyEdits(other.doc.work_modes, { improvement: { default: true } });
  const turned = CHANGES.describe(other.doc, { ...other.doc, work_modes: r.section }, 'es', other.words.added, other.words.names);
  assert.ok(turned.removes === 1 && turned.lines[0].endsWith('Probar en vivo, «Lint».'), turned.lines[0]);
});

test('Acciones_UnModoNuevoLasNombra @story-9.16 @ac-7 @ac-13 — la copia lleva las del otro como se ven, y «Revisar» dice cada una', () => {
  const screen = screenWith({ improvement: at('implement', [row('base/uno')]) });
  const from = { ...copy(screen.mode('improvement')), key: '+1', name: 'Prototipo', default: false, origin: { copy_of: 'improvement' } };
  const now = copy(from);
  put(screen, stepOf(now, 'implement'), 'after', 'base/dos', true);
  const { section } = CHANGES.applyEdits(screen.doc.work_modes, { '+1': changesOf(from, now) });
  assert.deepStrictEqual(section.prototipo.steps.implement.actions, { before: [row('base/uno', false)], after: [row('base/dos', true)] });
  const { lines } = CHANGES.describe(screen.doc, { ...screen.doc, work_modes: section }, 'es', screen.words.added, screen.words.names);
  assert.deepStrictEqual(lines.slice(1), ['Prototipo: antes de «Implementar» corre «Acción uno». Si falla, avisa y sigue.', 'Prototipo: después de «Implementar» corre «Acción dos». Si falla, el trabajo no sigue.']);
});

test('Acciones_DosPersonasALaVez @story-9.16 @ac-24 — las dos versiones en palabras, con el nombre de cada acción; una lista rota no rompe la página', () => {
  const screen = screenWith();
  const say = (tuyo, ahora) => CHANGES.conflictInWords({ camino: ['work_modes', 'improvement', 'steps', 'implement', 'actions', 'after'], tuyo, ahora }, screen.doc, 'es', screen.words.names);
  assert.deepStrictEqual(say([row('base/uno', true), row('otra/x')], []), { what: 'Mejora: después de «Implementar»', mine: 'Acción uno (frena si falla), otra/x', theirs: 'ninguna' });
  for (const broken of [[null], ['x'], 'x', 3, undefined, { before: [null] }]) assert.strictEqual(typeof say([row('base/uno')], broken).theirs, 'string', JSON.stringify(broken));
});

// ════════════════════════════════════════ la página entera ════════════════════════════════════════

test('Acciones_GuionAgregarFrenarYSacar @story-9.16 @ac-7 — agregar, marcar «frena si falla», sacar; y lo que se manda al revisar', async () => {
  const screen = screenWith();
  const b = browser({ screen, answers: [answerOf(screen), { ok: true, texto: '{}', resumen: ['x'], saca: 0 }] });
  await b.press({ id: 'wm-edit' });
  const gap = gapOf(screen.mode('improvement'), 'implement', 'after');
  const places = [['implement', 'after'], ['run-tests', 'before']].filter(([id]) => TAKES[id].on).map(([id, w]) => T(`editorModos.accion.${w}`, { paso: T(`paso.${id}`) }));
  assert.ok(b.view.innerHTML.includes(`data-paso="${gap}" aria-label="${T('editorModos.masAccion', { donde: places.join(', ') })}">+<span class="wm-word"> ${T('editorModos.masPalabra')}</span><span class="wm-tip">${T('editorModos.masAca')}</span></a>`), 'el «+» dice qué hace y dónde');
  await b.open({ 'data-paso': gap });
  // sin elegir ninguna, el foco va a la lista; eligiendo, a la casilla de la nueva
  const list = 'wm-add-implement-after';
  b.ids[list] = { value: '', focus: () => b.focus.push(list) };
  await b.press({ 'data-add': 'implement:after' });
  assert.deepStrictEqual([b.focus.at(-1), b.view.innerHTML.includes('data-stops')], [list, false]);
  b.ids[list].value = 'base/uno';
  await b.press({ 'data-add': 'implement:after' });
  assert.ok(b.focus.at(-1) === '[data-stops="implement:after:0"]' && column(b.view.innerHTML).some((x) => x.what === 'Acción uno después de «Implementar»'), 'se ve también en el dibujo');
  assert.strictEqual(b.view.innerHTML.split('<option value="base/uno">').length, places.length, 'puesta ahí, se ofrece sólo en el otro lugar');
  await b.change({ 'data-stops': 'implement:after:0' }, { checked: true });
  assert.ok(b.view.innerHTML.includes(T('editorModos.frenaAyuda', { paquete: 'base' })), 'avisa qué pasa en un repo sin ese paquete');
  await b.press({ id: 'wm-review' });
  assert.deepStrictEqual(b.requests.at(-1).body.borrador.edits, { improvement: { steps: { implement: { actions: { before: [], after: [row('base/uno', true)] } } } } });
  await b.press({ 'data-action': 'back' });
  // con dos, se marca y se saca la que se tocó
  b.ids[list].value = 'base/dos';
  await b.press({ 'data-add': 'implement:after' });
  await b.change({ 'data-stops': 'implement:after:1' }, { checked: true });
  await b.change({ 'data-stops': 'implement:after:0' }, { checked: false });
  const shown = () => column(b.view.innerHTML).filter((x) => x.clase.startsWith('wm-accion')).map((x) => x.what.split(' después')[0]);
  assert.deepStrictEqual([shown(), b.view.innerHTML.match(/data-stops="[^"]+" checked/g)], [['Acción uno', 'Acción dos'], ['data-stops="implement:after:1" checked']]);
  await b.press({ 'data-drop': 'implement:after:1' });
  assert.deepStrictEqual(shown(), ['Acción uno']);
  await b.press({ 'data-drop': 'implement:after:0' });
  assert.deepStrictEqual([b.focus.at(-1), b.ids['wm-status'].textContent], [`#${list}`, T('editorModos.sinCambios')]);
});

test('Acciones_PorElSitioEntero @story-9.16 @ac-7 @ac-16 — la ruta de Configuración las revisa y las escribe; lo que vuelve en lo delicado se sigue diciendo', { skip: NO_BACKEND }, async () => {
  await withSite({ section: undefined }, async ({ post, modes }) => {
    const section = await modes();
    assert.deepStrictEqual(section.extras.actions, []);
    const review = async (edits) => (await post('/revisar', { seccion: 'modos', borrador: { edits }, oid: section.oid, base: section.texto })).json;
    const r = await review({ improvement: { steps: { implement: { actions: { before: [], after: [row('base/uno', true)] } }, reviewers: { on: false } } } });
    assert.ok(r.ok, JSON.stringify(r));
    assert.ok(r.resumen[0].endsWith('salvo que toque algo delicado.') && r.resumen.includes('Mejora: después de «Implementar» corre «base/uno». Si falla, el trabajo no sigue.'), r.resumen.join(' | '));
    assert.deepStrictEqual(JSON.parse(r.texto).work_modes.improvement.steps.implement.actions.after, [row('base/uno', true)]);
    const bad = await review({ improvement: { steps: { implement: { actions: { before: [row('base/uno'), row('base/uno')], after: [] } } } } });
    assert.ok(!bad.ok && JSON.stringify(bad).includes('repetida'), JSON.stringify(bad));
  });
});
