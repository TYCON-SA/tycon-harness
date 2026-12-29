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
  return { ...data, doc, words: PAGE.forWords(dir), mode: (id) => data.modos.find((m) => m.key === id) };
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
const side = (screen, mode, step, lang = 'es') => drawFields(mode, stepOf(mode, step), { t: words(lang), actions: screen.actions, levels: screen.levels, efforts: screen.efforts, cap: screen.cap });

// ════════════════════════════════════════ la lista ════════════════════════════════════════

test('Acciones_LaListaConSuMotivo @story-9.16 @ac-7 — las de los paquetes, agrupadas; la mal escrita, la repetida y la de un paquete apagado, en gris y con el porqué', () => {
  const screen = screenWith(undefined, { packs: { base: [action('uno'), action('mal', { run: 'node' }), action('dup'), action('dup'), { name: 'Sin id', run: RUN }], movil: [action('firmar')] }, active: ['base'] });
  assert.deepStrictEqual(screen.actions.map((a) => [a.ref, a.why && a.why.key]), [['base/uno', null], ['base/mal', 'invalid'], ['base/dup', 'repeated'], ['base/?', 'invalid'], ['movil/firmar', 'inactive']]);
  const html = side(screen, screen.mode('improvement'), 'implement');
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
    const html = side(screen, screen.mode('improvement'), 'implement', lang);
    for (const key of ['accionesNinguna', 'accionesFrase', 'accionesDespues']) assert.ok(html.includes(T(`editorModos.${key}`, {}, lang)), `${lang}: ${key}`);
    assert.ok(!html.includes('data-add') && !html.includes('<select id="wm-add'));
  }
});

test('Acciones_DondeNoVan @story-9.16 @ac-7 — un paso de control dice por qué; uno apagado no las ofrece; con cinco no entra otra', () => {
  const screen = screenWith(undefined, { packs: { base: ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => action(id)) } });
  const mode = copy(screen.mode('new-feature'));
  for (const id of WM.CONTROL_STEPS.filter((x) => stepOf(mode, x).on)) {
    const html = side(screen, mode, id);
    assert.ok(html.includes(T('editorModos.accionesNoVan')) && !html.includes('data-add'), id);
  }
  changeStep(mode, 'plan', false); settle(mode);
  assert.strictEqual(side(screen, mode, 'plan'), '');
  const step = stepOf(mode, 'implement');
  for (const id of ['a', 'b', 'c', 'd', 'e']) put(screen, step, 'before', `base/${id}`);
  const html = side(screen, mode, 'implement');
  assert.ok(html.includes(T('editorModos.accionesLleno', { n: WM.ACTIONS_MAX })) && !html.includes('data-add="before"') && html.includes('data-add="after"'));
});

test('Acciones_ElTextoDeUnPaqueteNoSeCuela @story-9.16 @ac-7 — un nombre con marcas sale escrito, en la lista, en la ficha y en la tarjeta', () => {
  const screen = screenWith({ improvement: at('implement', [row('base/raro')]) }, { packs: { base: [action('raro', { name: '<img src=x>"&' }), action('otro', { name: '</select><b>' })] } });
  const html = PAGE.drawMode(screen.mode('improvement'), { t: words('es'), open: 'implement', loops: PAGE.VUELTAS, base: PAGE.BASE, editable: true, fields: drawFields, whole: () => '', list: screen.modos, levels: screen.levels, efforts: screen.efforts, cap: screen.cap, actions: screen.actions });
  assert.ok(!html.includes('<img') && !html.includes('</select><b>') && html.split('&lt;img src=x&gt;&quot;&amp;').length > 3, 'la tarjeta, la ficha y el botón de sacarla');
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
  assert.ok(side(screen, screen.mode('improvement'), 'plan').includes(T('editorModos.noDisponible', { motivo: T('modos.motivo.missing') })));
  const { section, said } = edit(screen, 'improvement', (m) => put(screen, stepOf(m, 'plan'), 'before', 'base/uno'));
  assert.deepStrictEqual(section.improvement.steps.plan.actions.before, [row('perdida/vieja', true), row('base/uno', false)]);
  assert.strictEqual(said.lines.length, 1);
});

test('Acciones_ApagarYPrenderElPaso @story-9.16 @ac-5 @ac-7 — apagado se van con él y se dice; prendido de nuevo no queda ningún cambio', () => {
  const screen = screenWith({ improvement: at('plan', [], [row('base/uno', true)]) });
  const { section, problems, said } = edit(screen, 'improvement', (m) => { changeStep(m, 'plan', false); settle(m); });
  assert.deepStrictEqual([section.improvement.steps.plan, problems], [{ on: false }, []]);
  assert.ok(said.lines.slice(0, said.removes).includes('Mejora: después de «Armar el plan» ya no corre «Acción uno».'), 'frenaba: se dice entre lo que se saca');
  const now = copy(screen.mode('improvement'));
  changeStep(now, 'plan', false); settle(now); changeStep(now, 'plan', true); settle(now);
  assert.strictEqual(changesOf(screen.mode('improvement'), now), null);
});

test('Acciones_LoQueElSitioRechaza @story-9.16 @ac-7 @ac-16 — una lista mal armada, una repetida, seis, o una en un control: nunca entra', () => {
  const refused = (step, actions) => {
    const r = CHANGES.applyEdits(undefined, { improvement: { steps: { [step]: { actions } } } });
    return Boolean(r.problems) || WM.readModes({ text: JSON.stringify(docOf(r.section)) }).problems.length > 0;
  };
  for (const bad of ['x', null, [], {}, { before: 'x', after: [] }, { before: [] }, { before: [], after: [], otra: 1 }, { before: [{ action: '../x' }], after: [] }, { before: [null], after: [] },
    { before: [row('base/uno'), row('base/uno')], after: [] }, { before: [1, 2, 3, 4, 5, 6].map((n) => row(`base/a${n}`)), after: [] }]) assert.ok(refused('implement', bad), JSON.stringify(bad));
  assert.ok(refused('reviewers', { before: [row('base/uno')], after: [] }), 'un paso de control');
  assert.ok(!refused('implement', { before: [row('base/uno')], after: [] }));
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
  await b.open({ 'data-paso': 'implement' });
  assert.ok(b.view.innerHTML.includes(T('editorModos.masAccion')) && b.view.innerHTML.includes('data-add="after"'));
  // sin elegir ninguna, el foco va a la lista; eligiendo, a la casilla de la nueva
  b.ids['wm-add-after'] = { value: '', focus: () => b.focus.push('wm-add-after') };
  await b.press({ 'data-add': 'after' });
  assert.deepStrictEqual([b.focus.at(-1), b.view.innerHTML.includes('data-stops')], ['wm-add-after', false]);
  b.ids['wm-add-after'].value = 'base/uno';
  await b.press({ 'data-add': 'after' });
  assert.ok(b.focus.at(-1) === '[data-stops="after:0"]' && b.view.innerHTML.includes(T('editorModos.despues', { nombre: 'Acción uno' })), 'se ve también en su tarjeta');
  assert.strictEqual(b.view.innerHTML.split('<option value="base/uno">').length, 2, 'puesta después, se ofrece sólo antes');
  await b.change({ 'data-stops': 'after:0' }, { checked: true });
  assert.ok(b.view.innerHTML.includes(T('editorModos.frenaAyuda', { paquete: 'base' })), 'avisa qué pasa en un repo sin ese paquete');
  await b.press({ id: 'wm-review' });
  assert.deepStrictEqual(b.requests.at(-1).body.borrador.edits, { improvement: { steps: { implement: { actions: { before: [], after: [row('base/uno', true)] } } } } });
  await b.press({ 'data-action': 'back' });
  await b.press({ 'data-drop': 'after:0' });
  assert.deepStrictEqual([b.focus.at(-1), b.ids['wm-status'].textContent], ['#wm-add-after', T('editorModos.sinCambios')]);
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
    const bad = await review({ improvement: { steps: { reviewers: { actions: { before: [row('base/uno')], after: [] } } } } });
    assert.ok(!bad.ok && JSON.stringify(bad).includes('paso de control'), JSON.stringify(bad));
  });
});
