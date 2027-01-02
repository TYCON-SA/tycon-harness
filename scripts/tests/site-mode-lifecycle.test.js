'use strict';
/*
 * site-mode-lifecycle.test.js — lo que se hace con un modo entero desde el sitio: crear uno copiando otro, archivarlo,
 * volver a ofrecerlo, elegir el predeterminado y volver uno al de fábrica.
 *
 * La página es scripts/site/tabs/work-modes-page.js (sus funciones viajan al navegador y acá corren en Node); lo que se
 * escribe, scripts/site/mode-changes.js; revisar y proponer, scripts/site/tabs/config.js. Lo compartido con
 * site-mode-changes.test.js está en lib/site-modes-lab.js. Nombres inventados.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const LAB = require('./lib/site-modes-lab.js');
const { hayHttpBackend } = require('./lib/git-http-repo.js');
const { ROOT, DEV, LEAD, T, words, copy, docOf, screenOf, drawn, withSite, browser, answerOf } = LAB;
const WM = require(path.join(ROOT, 'scripts', 'lib', 'work-modes.js'));
const ORG = require(path.join(ROOT, 'scripts', 'lib', 'org-config.js'));
const PAGE = require(path.join(ROOT, 'scripts', 'site', 'tabs', 'work-modes-page.js'));
const CHANGES = require(path.join(ROOT, 'scripts', 'site', 'mode-changes.js'));
const { changesOf, keptBecause, nameIssue, drawArchived, drawNew, drawTabs, drawReview } = PAGE.SHIPPED;

const NO_BACKEND = !hayHttpBackend() && !process.env.CI && 'git http-backend no está en esta máquina: el repo por HTTP no se puede armar';
const readAll = (section) => WM.readModes({ text: JSON.stringify(docOf(section)) });
const byId = (section, id) => readAll(section).all.find((m) => m.id === id);
/** Aplica los pedidos y devuelve la sección nueva; sin problemas del lector de los modos. */
function apply(section, edits) {
  const r = CHANGES.applyEdits(section, edits);
  assert.ok(r.section, (r.problems || []).join(' · '));
  const { problems } = readAll(r.section);
  assert.deepStrictEqual(problems.filter((p) => !readAll(section).problems.includes(p)), [], JSON.stringify(edits));
  return r.section;
}
const refused = (section, edits) => CHANGES.applyEdits(section, edits).problems;
const bare = ({ id, name, source, default: _, archived, ...m }) => m;
const defaultsOf = (section) => readAll(section).all.filter((m) => m.default && !m.archived).map((m) => m.id);
const ACTION = { before: [{ action: 'acme-pagos/avisar', stop_on_fail: true }], after: [] };

// ════════════════════════════════════════ uno nuevo ════════════════════════════════════════

test('T22 Nuevo_CopiaEnteroYConIdPropio @story-9.16 @ac-23 — el modo nuevo se escribe entero, con su id, y no depende más del otro', () => {
  const section = { __nota: 'de Acme', improvement: { __porque: 'lo pidió el equipo', purpose: 'Para retoques.', default: false, futuro: { a: 1 }, steps: { plan: { on: true, actions: ACTION }, 'live-check': { on: true } } },
    'prototipo-rapido': { name: 'Roto', story: 'quizas' } };
  const after = apply(section, { '+1': { copy_of: 'improvement', name: 'Prototipo rápido' }, '+2': { copy_of: 'small-change', name: '¡Prototipo   RÁPIDO 2!' } });
  assert.deepStrictEqual(Object.keys(after), ['__nota', 'improvement', 'prototipo-rapido', 'prototipo-rapido-2', 'prototipo-rapido-2-2'], 'ni el roto ni el recién creado se pisan');
  assert.deepStrictEqual({ __nota: after.__nota, improvement: after.improvement, 'prototipo-rapido': after['prototipo-rapido'] }, section, 'lo demás queda igual');
  const made = after['prototipo-rapido-2'];
  assert.deepStrictEqual([made.name, made.default, made.archived, made.purpose, made.futuro, made.steps.plan.actions], ['Prototipo rápido', false, false, 'Para retoques.', { a: 1 }, ACTION], 'también sus acciones y lo que esta versión no conoce');
  assert.ok(!('__porque' in made) && !('id' in made), 'las notas hablan del otro modo; el id es su clave');
  // entero: el lector no completa nada, y hace lo mismo que el otro
  assert.deepStrictEqual(WM.completeMode(made, { key: 'prototipo-rapido-2' }).completed.map((c) => c.ruta), ['id']);
  assert.deepStrictEqual(bare(byId(after, 'prototipo-rapido-2')), bare((({ __porque, ...m }) => m)(byId(after, 'improvement'))));
  // e independiente: volver el otro a lo de fábrica no lo toca
  assert.deepStrictEqual(apply(after, { improvement: { factory: true } })['prototipo-rapido-2'], made);
  // cada modo de fábrica, copiado, hace lo mismo
  for (const m of WM.FACTORY_MODES) assert.deepStrictEqual(bare(byId(apply(undefined, { '+1': { copy_of: m.id, name: 'Copia' } }), 'copia')), bare(m), m.id);
  // un «para qué» escrito a mano más largo que el campo de la página se copia igual; uno largo que no es del otro, no
  const wordy = { improvement: { purpose: 'Para retoques. '.repeat(20) } };
  const twin = (purpose) => CHANGES.applyEdits(wordy, { '+1': { copy_of: 'improvement', name: 'Copia', purpose } });
  assert.strictEqual(twin(wordy.improvement.purpose.trim()).section.copia.purpose, wordy.improvement.purpose.trim(), 'como lo manda la página');
  assert.deepStrictEqual(twin('x'.repeat(161)).problems, [T('config.modoDatoRaro', { modo: '+1', dato: 'purpose' })]);
  // el id: hasta 40 letras también con el número, ninguno de fábrica y ninguno que ya esté en un objeto vacío
  const idOf = (name, at = {}) => Object.keys(CHANGES.applyEdits(at, { '+1': { copy_of: 'urgent', name } }).section).at(-1);
  const long = 'a'.repeat(40);
  assert.deepStrictEqual([idOf(long), idOf(long, { [long]: { name: 'x' } }), idOf(`${'a'.repeat(37)} bc`, { [`${'a'.repeat(37)}-bc`]: { name: 'x' } })], [long, `${'a'.repeat(38)}-2`, `${'a'.repeat(37)}-2`]);
  assert.deepStrictEqual([idOf('Urgent'), idOf('Constructor'), idOf('原型'), idOf('  Ñandú -- ')], ['urgent-2', 'constructor-2', 'mode', 'nandu']);
});

test('T22b Nuevo_CopiaLoQueSeVe @story-9.16 @ac-23 — de un modo con cambios sin enviar se copia como se ve; el otro queda aparte', () => {
  const screen = screenOf();
  const first = screen.mode('improvement');
  // la página manda todo lo que se ve; de `copy_of` sale lo que no muestra
  const made = { ...copy(first), key: '+1', name: 'Prototipo', origin: { copy_of: 'improvement' } };
  PAGE.SHIPPED.changeStep(made, 'live-check', true); PAGE.SHIPPED.settle(made);
  const edit = changesOf({ ...first, default: false, archived: false }, made);
  assert.deepStrictEqual([edit.copy_of, edit.name, edit.steps['live-check'].on], ['improvement', 'Prototipo', true]);
  const after = apply(undefined, { '+1': edit });
  assert.deepStrictEqual([Object.keys(after), byId(after, 'prototipo').steps['live-check'].on, byId(after, 'improvement').steps['live-check'].on], [['prototipo'], true, false]);
  // si otra persona cambia el otro mientras tanto, la copia sale como se veía, y con las acciones del otro
  const theirs = { improvement: { purpose: 'Otra cosa.', priority: true, steps: { reviewers: { max_rounds: 1, level: 'max' }, plan: { on: true, actions: ACTION }, implement: { checks: { tests_first: false } }, 'approve-plan': { on: false } } } };
  const late = byId(apply(theirs, { '+1': edit }), 'prototipo');
  const { plan: { actions, ...plan }, ...steps } = late.steps;
  const { plan: { actions: _, ...planBefore }, ...stepsBefore } = byId(after, 'prototipo').steps;
  assert.deepStrictEqual([late.purpose, late.priority, plan, steps, actions], [first.purpose, false, planBefore, stepsBefore, ACTION]);
  // copiado del que se acaba de volver al de fábrica
  const changed = { improvement: { name: 'Retoque', steps: { reviewers: { on: false } } } };
  const both = apply(changed, { '+1': { copy_of: 'improvement', factory: true, name: 'Otro' } });
  assert.deepStrictEqual([both.improvement, byId(both, 'otro').steps.reviewers.on], [changed.improvement, true]);
});

test('T23 Nuevo_NombreQueNoSirve @story-9.16 @ac-24 — vacío, sin letras ni números, o igual a otro que se ofrece: lo dice al lado del campo', () => {
  const { modos } = screenOf({ viejo: { name: 'Viejo', archived: true, steps: {} } });
  const issue = (name) => nameIssue({ key: '+1', name, archived: false }, modos, words('es'));
  assert.deepStrictEqual(['', '   ', '¿?', 'mejora', ' MEJORA ', 'Viejo', 'Prototipo', '原型'].map(issue),
    [T('editorModos.problema.sinNombre'), T('editorModos.problema.sinNombre'), T('editorModos.problema.sinLetras'), T('editorModos.problema.nombreRepetido', { modo: 'mejora' }), T('editorModos.problema.nombreRepetido', { modo: 'MEJORA' }), '', '', '']);
  assert.strictEqual(nameIssue({ key: 'viejo', name: 'Mejora', archived: true }, modos, words('es')), '', 'uno archivado puede llamarse igual: no traba lo demás');
  // el cuadro: nombre, de cuál copiar y, desde el quinto, dónde lo va a encontrar el dev
  const html = drawNew({ name: '<b>', from: 'urgent' }, modos, words('es'));
  assert.ok(html.includes('value="&lt;b&gt;"') && /<option value="urgent" selected>/.test(html) && !html.includes('Viejo'));
  assert.match(html, /<label for="wm-new-name">[\s\S]*aria-describedby="wm-new-why"[\s\S]*id="wm-new-why" role="alert"/);
  assert.ok(html.includes(T('editorModos.masDeCuatro').replace(/"/g, '&quot;')));
  assert.ok(!drawNew({ name: '', from: 'urgent' }, modos.slice(1), words('es')).includes(T('editorModos.masDeCuatro')), 'con tres, el cuarto entra en el cuadro');
  assert.doesNotMatch(html, /historia/i, 'no se ofrece si lleva historia');
  // el sitio tampoco acepta uno repetido
  assert.match(readAll(CHANGES.applyEdits(undefined, { '+1': { copy_of: 'urgent', name: 'mejora' } }).section).problems.join(), /se llama igual que/);
  for (const from of ['nadie', 'roto']) assert.deepStrictEqual(refused({ roto: { story: 'quizas' } }, { '+1': { copy_of: from, name: 'x' } }), [T('config.modoNoSeEdita', { modo: from })]);
});

// ════════════════════════════════════════ el predeterminado ════════════════════════════════════════

test('T24 Predeterminado_SiempreUnoSolo @story-9.16 @ac-25 — elegir otro saca el anterior en el mismo cambio, de cualquier punto de partida', () => {
  const after = apply(undefined, { improvement: { default: true } });
  assert.deepStrictEqual(after, { improvement: { default: true, purpose: 'Para mejorar algo que ya existe y ya se usa.' }, 'new-feature': { default: false, purpose: 'Para algo nuevo que va a usar alguien.' } }, 'sólo eso');
  assert.deepStrictEqual(defaultsOf(after), ['improvement']);
  // ida y vuelta: siempre uno
  let section = after;
  for (const id of ['urgent', 'small-change', 'new-feature', 'improvement']) { section = apply(section, { [id]: { default: true } }); assert.deepStrictEqual(defaultsOf(section), [id]); }
  // la organización ya había elegido otro, propio, y así está en el archivo: cambian esos dos y nada más
  const chosen = { __nota: 'x', 'new-feature': { default: false }, propio: { name: 'Propio', default: true, story: 'none', steps: { reviewers: { on: true } } }, urgent: { purpose: 'Apuro.' } };
  assert.deepStrictEqual(apply(chosen, { urgent: { default: true } }), { ...chosen, propio: { ...chosen.propio, default: false }, urgent: { purpose: 'Apuro.', default: true } });
  assert.deepStrictEqual(screenOf(chosen).modos.map((m) => [m.key, m.default])[0], ['propio', true], 'la página lo muestra primero y marcado');
  // uno nuevo también puede serlo, y un archivo con dos, ninguno o uno archivado queda con uno
  assert.deepStrictEqual(defaultsOf(apply(undefined, { '+1': { copy_of: 'urgent', name: 'Prototipo', default: true } })), ['prototipo']);
  for (const start of [{ urgent: { default: true } }, { 'new-feature': { default: false } }, { 'new-feature': { archived: true } }]) {
    const r = CHANGES.applyEdits(start, { improvement: { default: true } });
    assert.deepStrictEqual([readAll(r.section).problems, defaultsOf(r.section)], [[], ['improvement']], JSON.stringify(start));
  }
  // el de fábrica sigue de predeterminado si el suyo está mal escrito: primero se arregla
  assert.deepStrictEqual(refused({ 'new-feature': { story: 'quizas' } }, { improvement: { default: true } }), [T('config.modoNoSeEdita', { modo: 'new-feature' })]);
  // no se destilda, y no se eligen dos
  assert.deepStrictEqual(refused(undefined, { 'new-feature': { default: false } }), [T('config.modoDatoRaro', { modo: 'new-feature', dato: 'default' })]);
  assert.match(readAll(CHANGES.applyEdits(undefined, { improvement: { default: true }, urgent: { default: true } }).section).problems.join(), /hay 2 modos predeterminados/);
});

// ════════════════════════════════════════ archivar ════════════════════════════════════════

test('T24b Archivar_NoBorraYVuelve @story-9.16 @ac-26 — el modo queda entero en el archivo, deja de ofrecerse y se puede volver a ofrecer', () => {
  const section = { propio: { __nota: 'x', name: 'Propio', story: 'none', steps: { reviewers: { on: true } } } };
  const after = apply(section, { propio: { archived: true }, urgent: { archived: true } });
  assert.deepStrictEqual(after, { propio: { ...section.propio, archived: true }, urgent: { archived: true, purpose: 'Para algo roto que no puede esperar: pasa primero.' } });
  const r = readAll(after);
  assert.deepStrictEqual([r.active.map((m) => m.id), r.all.length], [['new-feature', 'improvement', 'small-change'], 5], 'sigue en el archivo');
  assert.deepStrictEqual(bare(byId(after, 'propio')), bare(byId(section, 'propio')), 'con lo que hacía');
  assert.deepStrictEqual(readAll(apply(after, { propio: { archived: false } })).active.map((m) => m.id), ['new-feature', 'improvement', 'small-change', 'propio']);
  // un modo que se ofrece con el nombre de otro: la página pide cambiarlo y el sitio no lo acepta
  const twin = { ...after, urgent: { ...after.urgent, name: 'Mejora' } };
  const { modos } = screenOf(twin);
  const back = { ...modos.find((m) => m.key === 'urgent'), archived: false };
  assert.strictEqual(nameIssue(back, modos, words('es')), T('editorModos.problema.nombreRepetido', { modo: 'Mejora' }));
  assert.match(readAll(CHANGES.applyEdits(twin, { urgent: { archived: false } }).section).problems.join(), /se llama igual que/);
  assert.deepStrictEqual(readAll(apply(twin, { urgent: { archived: false, name: 'Apuro' } })).active.at(-1).name, 'Apuro');
});

test('T24d AccionDePasoApagado_QuedaPuesta @story-9.16 @ac-23 @ac-25 @ac-26 @ac-27 — ningún cambio del modo la borra, salvo volverlo al de fábrica', () => {
  // la acción de un paso apagado queda puesta y corre cuando se prende (work-modes.js, `actionProblems`)
  const off = { on: false, actions: ACTION };
  const section = { improvement: { purpose: 'Para retoques.', steps: { 'adversarial-pass': off } }, 'new-feature': { purpose: 'Para lo nuevo.', steps: { 'live-check': off } } };
  const kept = (after, id = 'improvement', step = 'adversarial-pass') => assert.deepStrictEqual(after[id].steps[step], off, id);
  const archived = apply(section, { improvement: { archived: true } });
  assert.deepStrictEqual(archived, { ...section, improvement: { ...section.improvement, archived: true } }, 'archivar cambia ese dato y nada más');
  assert.deepStrictEqual(apply(archived, { improvement: { archived: false } }).improvement, { ...section.improvement, archived: false }, 'volver a ofrecerlo, también');
  kept(apply(section, { improvement: { name: 'Retoque' } }));
  // elegir otro predeterminado toca los dos: el elegido y el que lo era, que nadie abrió
  const chosen = apply(section, { improvement: { default: true } });
  kept(chosen);
  kept(chosen, 'new-feature', 'live-check');
  // la copia lleva las mismas acciones, y prender el paso en ella no toca al otro
  const copied = apply(section, { '+1': { copy_of: 'improvement', name: 'Copia' }, '+2': { copy_of: 'improvement', name: 'Prendida', steps: { 'adversarial-pass': { on: true } } } });
  assert.deepStrictEqual([copied.copia, copied.prendida].map(({ steps: { 'adversarial-pass': x } }) => [x.on, x.actions]), [[false, ACTION], [true, ACTION]]);
  kept(copied);
  // volver al de fábrica es pedir que se vaya lo cambiado: ésa sí se saca, y sólo de ese modo
  const back = apply(section, { improvement: { factory: true, default: true } });
  assert.deepStrictEqual(byId(back, 'improvement').steps['adversarial-pass'].actions, { before: [], after: [] });
  kept(back, 'new-feature', 'live-check');
});

test('T24c Archivar_LosQueNoSePuedenYPorQue @story-9.16 @ac-26 — ni el predeterminado, ni el último, ni el último con Revisores; la página lo dice y el sitio lo rechaza', () => {
  const { modos } = screenOf();
  const why = (id, list = modos) => keptBecause(list.find((m) => m.key === id), list, words('es'));
  assert.deepStrictEqual(modos.map((m) => why(m.key)), [T('editorModos.esElDeSiempre'), '', '', '']);
  const without = (...ids) => modos.map((m) => ({ ...copy(m), archived: ids.includes(m.key) }));
  assert.strictEqual(why('new-feature', without('improvement', 'small-change', 'urgent')), T('editorModos.esElUnico'));
  const swapped = without('new-feature').map((m) => ({ ...m, default: m.key === 'urgent' }));
  assert.strictEqual(why('improvement', swapped), T('editorModos.esElUltimoRevisado', { paso: 'Revisores' }));
  // el botón, apagado y con su motivo
  const screen = screenOf();
  const html = drawn(screen, screen.mode('new-feature'));
  assert.match(html, /<button[^>]*data-action="archive" disabled aria-describedby="wm-kept">Archivar<\/button><\/div><p class="wm-nota" id="wm-kept">No se puede archivar: es el predeterminado\. Elegí otro antes\.<\/p>/);
  assert.doesNotMatch(html, /data-action="default"/, 'ya lo es');
  assert.match(drawn(screen, screen.mode('improvement')), /data-action="default">Usar como predeterminado<[\s\S]*data-action="archive">Archivar</);
  // el sitio
  assert.deepStrictEqual(refused(undefined, { 'new-feature': { archived: true } }), [T('config.modoPredeterminadoArchivado', { modo: 'Funcionalidad nueva' })]);
  const last = { 'new-feature': { steps: { reviewers: { on: false } } } };
  assert.deepStrictEqual(CHANGES.newProblems(docOf(last), docOf(apply(last, { improvement: { archived: true } }))), [T('config.modosSinRevisores')]);
  // ni se elige uno que está archivado, ni las dos cosas juntas; ofreciéndolo de nuevo, sí
  const both = [T('config.modoPredeterminadoArchivado', { modo: 'Urgencia' })];
  assert.deepStrictEqual([refused({ urgent: { archived: true } }, { urgent: { default: true } }), refused(undefined, { urgent: { default: true, archived: true } })], [both, both]);
  assert.deepStrictEqual(defaultsOf(apply({ urgent: { archived: true } }, { urgent: { default: true, archived: false } })), ['urgent']);
  // sin ninguno elegido en el archivo rige el de fábrica: tampoco se archiva
  const nobody = { 'new-feature': { default: false } };
  assert.deepStrictEqual(CHANGES.newProblems(docOf(nobody), docOf(CHANGES.applyEdits(nobody, { 'new-feature': { archived: true } }).section)), [T('config.modoPredeterminadoArchivado', { modo: 'Funcionalidad nueva' })]);
  assert.deepStrictEqual(CHANGES.newProblems(docOf(nobody), docOf(apply(nobody, { urgent: { archived: true } }))), [], 'los demás, sí');
  // un archivo que ya traía archivado el predeterminado no traba los demás cambios
  const already = { 'new-feature': { archived: true } };
  assert.deepStrictEqual(CHANGES.newProblems(docOf(already), docOf(CHANGES.applyEdits(already, { urgent: { priority: false } }).section)), []);
  // el único que queda es el predeterminado
  const alone = apply(undefined, { improvement: { archived: true }, 'small-change': { archived: true }, urgent: { archived: true } });
  assert.deepStrictEqual([readAll(alone).active.length, refused(alone, { 'new-feature': { archived: true } })], [1, [T('config.modoPredeterminadoArchivado', { modo: 'Funcionalidad nueva' })]]);
  // el que deja de ser predeterminado sí, en el mismo cambio
  assert.deepStrictEqual(readAll(apply(undefined, { improvement: { default: true }, 'new-feature': { archived: true } })).active.map((m) => m.id), ['improvement', 'small-change', 'urgent']);
});

// ════════════════════════════════════════ volver al de fábrica ════════════════════════════════════════

test('T25 VolverAlDeFabrica_ConservaPredeterminado @story-9.16 @ac-27 — saca todo lo cambiado, y sigue habiendo un predeterminado', () => {
  const section = { propio: { name: 'Propio', story: 'none', steps: {} }, 'new-feature': { default: false, purpose: WM.FACTORY_MODES[0].purpose },
    improvement: { __porque: 'x', default: true, name: 'Retoque', story: 'none', delegate: false, futuro: 1, steps: { plan: { on: true, actions: ACTION }, reviewers: { on: false }, 'validate-story': { on: false } } } };
  const after = apply(section, { improvement: { factory: true } });
  assert.deepStrictEqual(after, { ...section, improvement: { default: true, purpose: 'Para mejorar algo que ya existe y ya se usa.' } });
  assert.deepStrictEqual([bare(byId(after, 'improvement')), defaultsOf(after)], [bare(WM.FACTORY_MODES[1]), ['improvement']]);
  // sin ser el predeterminado, no queda nada escrito
  assert.deepStrictEqual(apply({ urgent: { priority: false } }, { urgent: { factory: true } }), {});
  // el archivado sigue archivado; y se puede volver y cambiar algo a la vez
  assert.strictEqual(apply({ urgent: { archived: true, priority: false } }, { urgent: { factory: true } }).urgent.archived, true);
  assert.deepStrictEqual(apply({ urgent: { priority: false, steps: { plan: { on: true } } } }, { urgent: { factory: true, name: 'Apuro' } }).urgent, { name: 'Apuro', purpose: 'Para algo roto que no puede esperar: pasa primero.' });
  // el botón: sólo en uno de fábrica con algo cambiado
  const screen = screenOf(section);
  const offers = Object.fromEntries(screen.modos.map((m) => [m.key, drawn(screen, m).includes('data-action="factory"')]));
  assert.deepStrictEqual(offers, { improvement: true, 'new-feature': false, 'small-change': false, urgent: false, propio: false });
  assert.deepStrictEqual(refused(section, { propio: { factory: true } }), [T('config.modoNoSeEdita', { modo: 'propio' })]);
  // sin nada que perder no se ofrece: el que fue predeterminado y ya no, el que se archivó y volvió
  const round = apply(apply(undefined, { improvement: { default: true }, urgent: { archived: true } }), { 'new-feature': { default: true }, urgent: { archived: false } });
  assert.deepStrictEqual([Object.keys(round).sort(), Object.keys(round).filter((id) => CHANGES.restorable(round, id))], [['improvement', 'new-feature', 'urgent'], []]);
  assert.deepStrictEqual(['__nota', 'futuro'].map((k) => CHANGES.restorable({ urgent: { purpose: WM.FACTORY_MODES[3].purpose, [k]: 'x' } }, 'urgent')), [true, true], 'una nota sí es algo que perder');
  // uno copiado de otro de fábrica es propio: ni recién hecho ni ya guardado tiene a qué volver
  const saved = screenOf(apply(section, { '+1': { copy_of: 'improvement', name: 'Copia' } }));
  assert.doesNotMatch(drawn(saved, saved.mode('copia')), /data-action="factory"/);
  assert.strictEqual(CHANGES.restorable(saved.doc.work_modes, 'copia'), false);
});

// ════════════════════════════════════════ en palabras ════════════════════════════════════════

test('T17b Revisar_ElModoEnteroEnPalabras @story-9.16 @ac-17 @ac-25 @ac-26 @ac-27 — nuevo, archivado, ofrecido, predeterminado y vuelto al de fábrica, en los dos idiomas', () => {
  const say = (before, edits, lang = 'es') => CHANGES.describe(docOf(before), docOf(apply(before, edits)), lang);
  assert.deepStrictEqual(say(undefined, { '+1': { copy_of: 'small-change', name: 'Prototipo' }, urgent: { archived: true } }), { removes: 0, names: ['Urgencia', 'Prototipo'],
    lines: ['Urgencia: se archiva. Deja de ofrecerse; lo que ya se hizo con él sigue valiendo.', 'Prototipo: modo nuevo. Hace: Arranque, Implementar, Correr las pruebas, Preparar el pull request.'] });
  assert.deepStrictEqual(say({ urgent: { archived: true } }, { urgent: { archived: false } }).lines, ['Urgencia: se vuelve a ofrecer.']);
  // un predeterminado con menos controles va primero, con cuáles; uno con los mismos, no
  const weaker = say(undefined, { improvement: { default: true } });
  assert.deepStrictEqual(weaker, { removes: 1, names: ['Mejora'], lines: ['Predeterminado, de «Funcionalidad nueva» a «Mejora». Lo que corra sin una persona presente va a usar ése. Le faltan controles que el de antes tenía: Revisar el plan, Revisión a fondo, Probar en vivo.'] });
  assert.deepStrictEqual([say({ improvement: { default: true }, 'new-feature': { default: false } }, { 'new-feature': { default: true } }).removes], [0]);
  // «Aprobar el plan» también es un control: sin él, el predeterminado nuevo va primero aunque no le falte otro
  const unapproved = apply({ improvement: { default: true }, 'new-feature': { default: false } }, { '+1': { copy_of: 'improvement', name: 'Suelto', steps: { 'approve-plan': { on: false } } } });
  const loose = say(unapproved, { suelto: { default: true } });
  assert.deepStrictEqual(loose, { removes: 1, names: ['Suelto'], lines: ['Predeterminado, de «Mejora» a «Suelto». Lo que corra sin una persona presente va a usar ése. Le faltan controles que el de antes tenía: Aprobar el plan.'] });
  assert.match(say(undefined, { 'small-change': { default: true } }).lines[0], /tenía: Validar la historia, Revisar el plan, Aprobar el plan, Revisores, Revisión a fondo, Probar en vivo\.$/, 'en el orden de la ejecución');
  // sin un predeterminado que valga en el archivo rige «Funcionalidad nueva» de fábrica: pasar a la de la organización, con el
  // mismo id y menos controles, también se dice
  const thin = { 'new-feature': { default: false, purpose: 'x', steps: { reviewers: { on: false }, 'adversarial-pass': { on: false }, 'live-check': { on: false } } } };
  const ruled = { 'new-feature': { ...thin['new-feature'], default: true } };
  const told = (before, after) => CHANGES.describe(docOf(before), docOf(after), 'es');
  assert.deepStrictEqual(told(thin, ruled), { removes: 1, names: ['Funcionalidad nueva'], lines: ['Predeterminado, de «Funcionalidad nueva, como viene de fábrica» a «Funcionalidad nueva». Lo que corra sin una persona presente va a usar ése. Le faltan controles que el de antes tenía: Revisores, Revisión a fondo, Probar en vivo.'] });
  assert.deepStrictEqual(told(ruled, thin), { removes: 0, names: ['Funcionalidad nueva'], lines: ['Predeterminado, de «Funcionalidad nueva» a «Funcionalidad nueva, como viene de fábrica». Lo que corra sin una persona presente va a usar ése.'] });
  assert.deepStrictEqual(told(ruled, ruled).lines, []);
  assert.match(told(thin, { ...thin, improvement: { default: true } }).lines[0], /^Predeterminado, de «Funcionalidad nueva» a «Mejora»\./, 'a otro modo, con los nombres alcanza');
  // volver al de fábrica dice qué se pierde, también las notas
  const back = say({ improvement: { __porque: 'x', name: 'Retoque', story: 'none', delegate: true, steps: { 'validate-story': { on: false }, 'live-check': { on: true }, plan: { on: true, actions: ACTION } } } }, { improvement: { factory: true } });
  assert.deepStrictEqual(back.lines, ['Retoque: Probar en vivo, de prendido a apagado. No se pide probar el cambio funcionando antes de guardarlo.', 'Retoque: Nombre, de «Retoque» a «Mejora»',
    'Retoque: Para qué conviene, de (vacío) a «Para mejorar algo que ya existe y ya se usa.»', 'Retoque: le pasa la programación a un ayudante, de sí a no', 'Retoque: historia, de sin historia a corta',
    'Retoque: Validar la historia, de apagado a prendido', 'Retoque: Armar el plan pierde la acción «acme-pagos/avisar»', 'Retoque: Implementar: pruebas antes del código, de apagada a prendida',
    'Retoque: Correr las pruebas: chequeo de mutantes, de apagada a prendida', 'Retoque: Arranque: pasar la tarjeta a activa, de apagada a prendida',
    'Retoque: Preparar el pull request: avisar el cierre, de apagada a prendida', 'Retoque: Preparar el pull request: comentario con el estado en el pull request, de apagada a prendida',
    'Retoque: se borra también lo que el archivo tenía anotado en ese modo y esta página no muestra.']);
  assert.deepStrictEqual(say({ urgent: { archived: true } }, { urgent: { archived: false }, '+1': { copy_of: 'urgent', name: 'X' }, 'small-change': { archived: true }, improvement: { default: true } }, 'en').lines,
    ['Default, from «Funcionalidad nueva» to «Mejora». Whatever runs with nobody present will use it. It lacks controls the previous one had: Review the plan, Adversarial pass, Try it live.',
      'Cambio chico: archived. It is no longer offered; what was already done with it still counts.', 'Urgencia: offered again.', 'X: new mode. It runs: Start, Implement, Run the tests, Prepare the pull request.']);
  assert.deepStrictEqual(say({ urgent: { __n: 'x', story: 'short', delegate: true, purpose: WM.FACTORY_MODES[3].purpose } }, { urgent: { factory: true } }, 'en').lines.filter((l) => !/ on$| off/.test(l)),
    ['Urgencia: hands the coding to a helper, from yes to no', 'Urgencia: story, from short to no story', 'Urgencia: anything the file had noted in that mode that this page does not show is also deleted.']);
  // aunque lo único que se pierda sean notas
  assert.deepStrictEqual(say({ urgent: { __nota: 'x', purpose: WM.FACTORY_MODES[3].purpose } }, { urgent: { factory: true } }),
    { removes: 0, names: ['Urgencia'], lines: ['Urgencia: se borra también lo que el archivo tenía anotado en ese modo y esta página no muestra.'] });
  // lo que cambiaron dos personas: el modo que una volvió al de fábrica, el archivado y el predeterminado
  const words2 = (camino, tuyo, ahora) => CHANGES.conflictInWords({ camino: ['work_modes', ...camino], tuyo, ahora }, docOf({}), 'es');
  assert.deepStrictEqual(words2(['improvement'], undefined, { name: 'x' }), { what: 'Mejora: el modo', mine: 'como viene de fábrica', theirs: '(con cambios)' });
  assert.deepStrictEqual(words2(['improvement', 'archived'], true, false), { what: 'Mejora: archivado', mine: 'sí', theirs: 'no' });
  assert.deepStrictEqual(words2(['improvement', 'default'], true, false), { what: 'Mejora: predeterminado', mine: 'sí', theirs: 'no' });
  // volver al de fábrica saca los pasos, o las casillas de uno: el choque se dice con palabras, en los dos idiomas
  const clash = (before, mine, theirEdit, lang = 'es') => ORG.reaplicar({ base: docOf(before), mio: docOf(apply(before, mine)), actual: docOf(apply(before, theirEdit)) }).conflictos.map((c) => CHANGES.conflictInWords(c, docOf(before), lang));
  const kept = { 'new-feature': { default: false }, improvement: { default: true, name: 'Retoque', steps: { reviewers: { max_rounds: 2 } } } };
  const rounds = { improvement: { steps: { reviewers: { max_rounds: 5 } } } };
  assert.deepStrictEqual(clash(kept, { improvement: { factory: true } }, rounds), [{ what: 'Retoque: el modo', mine: 'como viene de fábrica', theirs: '(con cambios)' }]);
  assert.deepStrictEqual(clash(kept, { improvement: { factory: true } }, rounds, 'en'), [{ what: 'Retoque: the mode', mine: 'as built in', theirs: '(with changes)' }]);
  const boxes = { improvement: { purpose: 'x', steps: { implement: { max_rounds: 2, checks: { tests_first: false } } } } };
  assert.deepStrictEqual(clash(boxes, { improvement: { factory: true, purpose: 'x', steps: { implement: { max_rounds: 5 } } } }, { improvement: { steps: { implement: { checks: { tests_first: true } } } } }),
    [{ what: 'Mejora: Implementar: qué controla adentro', mine: 'como viene de fábrica', theirs: '(con cambios)' }]);
  // uno propio no tiene de fábrica: el que otra persona borró, o dejó sin sus pasos, se dice «(sacado)»
  assert.deepStrictEqual([words2(['mio'], { name: 'x' }, undefined), words2(['mio', 'steps'], { plan: {} }, undefined)].map((x) => x.theirs), ['(sacado)', '(sacado)']);
  // al volver el único modo cambiado, la sección queda vacía: si otra persona sumó algo, el choque es sobre la sección entera
  const before = { urgent: { priority: false } };
  const theirs = apply(before, { improvement: { priority: true } });
  const merged = ORG.reaplicar({ base: docOf(before), mio: docOf(apply(before, { urgent: { factory: true } })), actual: docOf(theirs) });
  assert.deepStrictEqual(merged.conflictos.map((c) => CHANGES.conflictInWords(c, docOf(theirs), 'es')), [{ what: 'Modos de trabajo', mine: 'como viene de fábrica', theirs: '(con cambios)' }]);
  // y «quedarme con lo mío» toca sólo ese modo: lo de la otra persona sigue
  assert.deepStrictEqual(apply(theirs, { urgent: { factory: true } }), { improvement: theirs.improvement });
});

test('T17c Revisar_LasAcciones @story-9.16 @ac-17 @ac-23 @ac-27 — las que lleva uno copiado, la que empieza a correr, la que queda guardada y la que se pierde, en los dos idiomas', () => {
  const lines = (before, edits, lang = 'es') => CHANGES.describe(docOf(before), docOf(apply(before, edits)), lang).lines;
  const section = { improvement: { purpose: 'Para retoques.', steps: { plan: { on: true, actions: ACTION }, 'live-check': { on: false, actions: { before: [], after: [{ action: 'acme-pagos/medir' }] } } } } };
  const twin = { '+1': { copy_of: 'improvement', name: 'Copia' } };
  assert.deepStrictEqual(lines(section, twin).slice(1), ['Copia: Armar el plan corre la acción «acme-pagos/avisar»', 'Copia: Probar en vivo guarda la acción «acme-pagos/medir», que corre si ese paso se prende']);
  assert.deepStrictEqual(lines(section, twin, 'en').slice(1), ['Copia: Draft the plan runs the action «acme-pagos/avisar»', 'Copia: Try it live keeps the action «acme-pagos/medir», which runs if that step is turned on']);
  // prender el paso la pone a correr; apagarlo la deja guardada
  const on = apply(section, { improvement: { steps: { 'live-check': { on: true } } } });
  assert.deepStrictEqual(lines(section, { improvement: { steps: { 'live-check': { on: true } } } }).at(-1), 'Mejora: Probar en vivo corre la acción «acme-pagos/medir»');
  assert.deepStrictEqual(lines(on, { improvement: { steps: { 'live-check': { on: false } } } }), ['Mejora: Probar en vivo, de prendido a apagado. No se pide probar el cambio funcionando antes de guardarlo.',
    'Mejora: Probar en vivo guarda la acción «acme-pagos/medir», que corre si ese paso se prende']);
  // lo que no la toca no la nombra; volver al de fábrica dice que se pierde
  assert.deepStrictEqual(lines(section, { improvement: { archived: true } }), ['Mejora: se archiva. Deja de ofrecerse; lo que ya se hizo con él sigue valiendo.']);
  assert.deepStrictEqual(lines(section, { improvement: { factory: true } }).filter((l) => /acción/.test(l)), ['Mejora: Armar el plan pierde la acción «acme-pagos/avisar»', 'Mejora: Probar en vivo pierde la acción «acme-pagos/medir»']);
});

test('T17d Revisar_ArchivadoQueVuelveConUnControlMenos @story-9.16 @ac-17 @ac-26 — lo que una regla suma igual se dice también en un modo que estaba archivado', () => {
  const own = { propio: { name: 'Propio', archived: true, story: 'none', steps: { reviewers: { on: true }, 'adversarial-pass': { on: true } } } };
  const dir = LAB.tmp('mode-lifecycle-');
  fs.writeFileSync(path.join(dir, 'team-repos.json'), ORG.formatJson(docOf(own)));
  const after = apply(own, { propio: { archived: false, steps: { 'adversarial-pass': { on: false } } } });
  const { lines } = CHANGES.describe(docOf(own), docOf(after), 'es', PAGE.addedByRules(dir));
  assert.deepStrictEqual(lines, ['Propio: Revisión a fondo, de prendido a apagado. Ningún agente intenta romper el cambio para ver si aguanta, salvo que toque algo delicado.', 'Propio: se vuelve a ofrecer.']);
});

test('Guion_ModosQueYaEranAsi @story-9.16 @ac-24 @ac-26 — un nombre sin letras que ya estaba y un plan que se revisa sin aprobarse no traban archivar', async () => {
  const screen = screenOf({ cohete: { name: '🚀', story: 'none', purpose: 'x', steps: { reviewers: { on: true } } },
    propio: { name: 'Propio', story: 'none', purpose: 'x', steps: { plan: { on: true }, 'plan-review': { on: true, checks: { suposicion_falsa: true } }, 'approve-plan': { on: false }, reviewers: { on: true } } } });
  for (const [key, name] of [['cohete', '🚀'], ['propio', 'Propio']]) {
    const b = browser({ screen, answers: [answerOf(screen)] });
    await b.press({ id: 'wm-edit' });
    await b.open({ 'data-modo': key });
    await b.press({ 'data-action': 'archive' });
    assert.deepStrictEqual([b.ids['wm-status'].textContent, b.ids['wm-review'].disabled], [T('editorModos.cambiaste', { modos: name }), false], key);
  }
  // cambiarlo por otro sin letras, no; y sin archivarlo, el plan sin aprobar sigue sin poder enviarse
  const [rocket, own] = ['cohete', 'propio'].map((key) => screen.mode(key));
  const { issuesOf } = PAGE.SHIPPED;
  assert.deepStrictEqual(issuesOf({ ...rocket, name: '🛸' }, screen.modos, words('es'), rocket), [T('editorModos.problema.sinLetras')]);
  assert.deepStrictEqual(issuesOf(own, screen.modos, words('es'), own), [T('editorModos.problema.sinAprobar', { modo: 'Propio', paso: 'Revisar el plan', otro: 'Aprobar el plan' })]);
});

test('T20d Juntar_DosModosNuevosConElMismoNombre @story-9.16 @ac-20 @ac-24 — copiados de modos distintos chocan y se dice; con lo mío, el sitio pide otro nombre', () => {
  const mine = { '+1': { copy_of: 'small-change', name: 'Prototipo' } };
  const theirs = apply(undefined, { '+1': { copy_of: 'improvement', name: 'Prototipo' } });
  const { conflictos } = ORG.reaplicar({ base: docOf(), mio: docOf(apply(undefined, mine)), actual: docOf(theirs) });
  const said = conflictos.map((c) => CHANGES.conflictInWords(c, docOf(theirs), 'es'));
  assert.ok(said.length > 3 && said.every((c) => c.what.startsWith('Prototipo: ') && c.mine !== c.theirs && !/undefined|steps/.test(JSON.stringify(c))), JSON.stringify(said));
  assert.match(readAll(CHANGES.applyEdits(theirs, mine).section).problems.join(), /«prototipo-2» no se usa: se llama igual que «prototipo»/);
  // el mismo modo, creado igual por las dos, es uno solo
  const twin = ORG.reaplicar({ base: docOf(), mio: docOf(theirs), actual: docOf(theirs) });
  assert.deepStrictEqual([twin.conflictos, twin.doc.work_modes], [[], theirs]);
});

// ════════════════════════════════════════ la página ════════════════════════════════════════

test('Pagina_PestanasYArchivados @story-9.16 @ac-4 @ac-26 — sin «Editar» no hay botones; un archivado se ve plegado, y en edición se puede volver a ofrecer', () => {
  const screen = screenOf({ urgent: { archived: true }, roto: { story: 'quizas' } });
  const model = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'how-it-works.js'));
  assert.deepStrictEqual(screen.modos.map((m) => [m.key, m.archived, m.canEdit]), [['new-feature', false, true], ['improvement', false, true], ['small-change', false, true], ['urgent', true, true]]);
  const look = drawTabs(screen.modos, 'improvement', { t: words('es'), base: PAGE.BASE }) + drawArchived(screen.modos, { t: words('es') });
  assert.doesNotMatch(look, /<button/);
  assert.match(look, /<details class="wm-archivados"><summary>Archivados \(1\)<\/summary><ul><li>Urgencia<\/li><\/ul><\/details>/);
  const edit = drawArchived(screen.modos, { t: words('es'), touched: { urgent: { archived: true } }, unfolded: true });
  assert.match(edit, /<details class="wm-archivados" open>[\s\S]*cambiado<\/span> <button type="button" class="btn" data-offer="urgent" aria-label="Volver a ofrecerlo: Urgencia">Volver a ofrecerlo<\/button>/);
  assert.strictEqual(drawArchived(screenOf().modos, { t: words('es') }), '');
  // la página entera, como la manda el servidor
  const html = PAGE.renderPage(model.buildModel({ treeDir: ROOT, profileDir: null, live: true }).modos, { idioma: 'es', live: true, canEdit: true });
  assert.match(html, /<div id="wm-archived"><\/div>/);
  assert.doesNotMatch(html, /id="wm-new"/, '«+ Nuevo» lo pone el guion: sin él no haría nada');
});

test('Guion_NuevoYPredeterminado @story-9.16 @ac-23 @ac-24 @ac-25 — «+ Nuevo» abre la edición, pide el nombre y de cuál copiar, y se manda junto con lo demás', async () => {
  const rules = { work_rules: { 'solo-chicos': { version: 1, id: 'solo-chicos', name: 'Pagos en lo chico', topic: 'payments', params: {}, modes: ['small-change'], adds: ['reviewers'], skippable: false, state: 'applied', source: 'org' } } };
  const screen = screenOf(undefined, rules);
  const b = browser({ screen, answers: [answerOf(screen), { ok: true, texto: 'nuevo\n', resumen: ['x'], saca: 0, problems: [] }] });
  assert.match(b.nav.innerHTML, /<button type="button" id="wm-new">\+ Nuevo<\/button>$/);
  await b.press({ id: 'wm-new' });
  assert.deepStrictEqual([b.requests.length, b.focus.at(-1), b.editBox.hidden], [1, '#wm-new-name', true], 'abre la edición y deja el cursor en el nombre');
  assert.match(b.view.innerHTML, /<option value="improvement" selected>/, 'propone copiar el que se estaba mirando');
  await b.submit();
  assert.strictEqual(b.ids['wm-new-why'].textContent, T('editorModos.problema.sinNombre'));
  await b.type({ 'data-new': 'name' }, 'urgencia');
  assert.strictEqual(b.ids['wm-new-why'].textContent, '');
  await b.submit();
  assert.strictEqual(b.ids['wm-new-why'].textContent, T('editorModos.problema.nombreRepetido', { modo: 'urgencia' }));
  assert.strictEqual(b.ids['wm-status'].textContent, T('editorModos.sinCambios'), 'todavía no hay nada que enviar');
  await b.type({ 'data-new': 'name' }, ' Prototipo ');
  await b.change({ 'data-new': 'from' }, { value: 'small-change' });
  await b.submit();
  assert.match(b.nav.innerHTML, /aria-current="page">Prototipo <span class="ct-chip wm-touched">nuevo<\/span><\/a>/);
  assert.strictEqual(b.focus.at(-1), '#wm-purpose');
  assert.strictEqual(b.ids['wm-said'].textContent, `${T('editorModos.creado', { modo: 'Prototipo', de: 'Cambio chico' })} ${T('editorModos.sinSusReglas', { reglas: 'Pagos en lo chico' })}`, 'la regla que nombra a «Cambio chico» no vale en el nuevo, y se dice');
  // uno que no se envió se saca, no se archiva
  assert.match(b.view.innerHTML, /data-action="archive">Sacar este modo nuevo</);
  await b.toggle('reviewers', false);
  await b.type({ 'data-field': 'purpose' }, 'Para probar una idea.');
  await b.press({ 'data-action': 'default' });
  assert.deepStrictEqual([b.nav.innerHTML.match(/predeterminado/g).length, b.focus.at(-1), b.ids['wm-said'].textContent], [1, '[aria-current="page"]', T('editorModos.ahoraPredeterminado', { modo: 'Prototipo' })]);
  assert.match(b.view.innerHTML, /data-action="archive" disabled/);
  await b.press({ id: 'wm-review' });
  const { steps, ...rest } = b.requests[1].body.borrador.edits['+1'];
  assert.deepStrictEqual([Object.keys(b.requests[1].body.borrador.edits), rest], [['+1'], { name: 'Prototipo', purpose: 'Para probar una idea.', priority: false, default: true, copy_of: 'small-change' }]);
  assert.deepStrictEqual([steps.reviewers, steps.plan], [{ on: true, max_rounds: 3, level: 'balanced', effort: 'medium' }, { on: false }]);
  assert.deepStrictEqual(readAll(apply(undefined, b.requests[1].body.borrador.edits)).default.id, 'prototipo');
  // descartar lo saca, y vuelve el predeterminado
  await b.press({ 'data-action': 'back' });
  await b.press({ id: 'wm-discard' });
  assert.ok(!b.nav.innerHTML.includes('Prototipo') && /Funcionalidad nueva <span class="ct-chip">predeterminado/.test(b.nav.innerHTML));
  // Esc y «Cancelar» cierran el cuadro sin crear nada
  await b.press({ id: 'wm-new' });
  b.listeners.keydown({ key: 'Escape' });
  assert.deepStrictEqual([b.focus.at(-1), /wm-new-form/.test(b.view.innerHTML)], ['#wm-new', false]);
});

test('Guion_ArchivarYVolver @story-9.16 @ac-26 @ac-27 — archivar, volver a ofrecer y volver al de fábrica, con lo que se pierde dicho antes', async () => {
  const section = { improvement: { name: 'Retoque', default: false, steps: { 'live-check': { on: true } } } };
  const screen = screenOf(section);
  const lost = CHANGES.describe(docOf(section), docOf(apply(section, { improvement: { factory: true } })), 'es');
  const b = browser({ screen, answers: [answerOf(screen), { ok: true, texto: 'x\n', resumen: lost.lines, saca: lost.removes, problems: [] }, { ok: false, texto: null, problems: [{ path: 'work_modes', message: 'no va' }] }] });
  await b.press({ id: 'wm-edit' });
  await b.press({ 'data-action': 'archive' });
  assert.ok(!b.nav.innerHTML.includes('Retoque') && b.ids['wm-archived'].innerHTML.includes('Retoque'));
  assert.deepStrictEqual([b.ids['wm-said'].textContent, b.ids['wm-status'].textContent], [T('editorModos.archivadoDicho', { modo: 'Retoque' }), T('editorModos.cambiaste', { modos: 'Retoque' })]);
  assert.match(b.nav.innerHTML, /data-modo="new-feature" aria-current="page"/, 'queda a la vista el predeterminado');
  await b.press({ 'data-offer': 'improvement' });
  assert.match(b.nav.innerHTML, /data-modo="improvement" aria-current="page">Retoque<\/a>/, 'de vuelta, sin nada que enviar');
  assert.strictEqual(b.ids['wm-status'].textContent, T('editorModos.sinCambios'));
  // la pregunta: qué se pierde, y nada cambió todavía
  await b.press({ 'data-action': 'factory' });
  assert.deepStrictEqual(b.requests[1].body.borrador.edits, { improvement: { factory: true } });
  assert.match(b.view.innerHTML, /<h2 id="wm-changes" tabindex="-1">Si «Retoque» vuelve al de fábrica<\/h2>[\s\S]*Se saca un control[\s\S]*Probar en vivo, de prendido a apagado[\s\S]*data-action="restore">Volver al de fábrica<\/button><button[^>]*data-action="back">Cancelar/);
  assert.doesNotMatch(b.view.innerHTML, /data-action="send"/);
  await b.press({ 'data-action': 'back' });
  assert.deepStrictEqual([b.focus.at(-1), b.ids['wm-status'].textContent], ['[data-action="factory"]', T('editorModos.sinCambios')]);
  // si el sitio no lo acepta, se ve por qué y no se puede seguir
  await b.press({ 'data-action': 'factory' });
  assert.ok(b.view.innerHTML.includes('no va') && !b.view.innerHTML.includes('data-action="restore"'));
  await b.press({ 'data-action': 'back' });
  await b.press({ 'data-action': 'restore' });
  assert.match(b.nav.innerHTML, /aria-current="page">Mejora <span class="ct-chip wm-touched">cambiado/);
  assert.match(b.view.innerHTML, /aria-checked="false"[^>]*data-switch="live-check"/);
  assert.doesNotMatch(b.view.innerHTML, /data-action="factory"/, 'ya está vuelto');
  await b.toggle('live-check', false);
  await b.press({ id: 'wm-review' });
  assert.deepStrictEqual(b.requests[3].body.borrador.edits, { improvement: { factory: true, steps: { 'live-check': { on: true, checks: { criteria_matrix: false, tester_guide: false, manual_check: false } } } } });
});

test('Guion_LoQueQuedaEnElMedio @story-9.16 @ac-23 @ac-27 — el sitio que no contesta, lo que se apaga mientras se espera y descartar después de volver al de fábrica', async () => {
  const section = { improvement: { name: 'Retoque', steps: { 'live-check': { on: true } } } };
  const screen = screenOf(section);
  // «+ Nuevo» sin respuesta: lo dice y no abre nada
  const off = browser({ screen, answers: ['lost'] });
  await off.press({ id: 'wm-new' });
  assert.deepStrictEqual([off.ids['wm-said'].textContent, off.editBox.hidden, /wm-new-form/.test(off.view.innerHTML)], [T('editorModos.sinRespuesta'), false, false]);
  // con todos los que se ofrecen mal armados no hay de cuál copiar: «Crear» lo dice
  const fixed = { ...screen, modos: screen.modos.map((m) => ({ ...m, canEdit: false })) };
  const none = browser({ screen: fixed, answers: [answerOf(fixed)] });
  await none.press({ id: 'wm-new' });
  await none.type({ 'data-new': 'name' }, 'Prototipo');
  await none.submit();
  assert.strictEqual(none.ids['wm-new-why'].textContent, T('editorModos.problema.sinOrigen'));
  const b = browser({ screen, answers: [answerOf(screen), 'lost', { ok: true, texto: 'x\n', resumen: ['x'], saca: 0, problems: [] }] });
  await b.press({ id: 'wm-edit' });
  // la pregunta de fábrica sin respuesta: lo dice, sin botón para seguir, y se puede volver
  await b.press({ 'data-action': 'factory' });
  assert.ok(b.view.innerHTML.includes(T('editorModos.sinRespuesta')) && !b.view.innerHTML.includes('data-action="restore"'));
  assert.deepStrictEqual(b.frozen.slice(0, 3).map((x) => [x.sel.split(' ')[0], x.disabled]), [['.wm-modos', true], ['#wm-archived', true], ['#wm-vista', true]], 'mientras espera, tampoco «+ Nuevo» ni «Volver a ofrecerlo»');
  await b.press({ 'data-action': 'back' });
  // con el cuadro abierto no hay otro «Revisar» que se lleve lo escrito
  await b.toggle('live-check', true);
  await b.press({ id: 'wm-new' });
  assert.strictEqual(b.ids['wm-review'].hidden, true);
  await b.press({ 'data-action': 'back' });
  assert.strictEqual(b.ids['wm-review'].hidden, false);
  // vuelto al de fábrica y descartado: queda como estaba guardado, y se puede volver otra vez
  await b.press({ 'data-action': 'restore' });
  assert.match(b.nav.innerHTML, /aria-current="page">Mejora </);
  await b.press({ id: 'wm-discard' });
  assert.match(b.nav.innerHTML, /aria-current="page">Retoque<\/a>/);
  assert.match(b.view.innerHTML, /aria-checked="true"[^>]*data-switch="live-check"/);
  assert.match(b.view.innerHTML, /data-action="factory"/);
});

test('Guion_CopiarYVolverEncadenados @story-9.16 @ac-23 @ac-25 @ac-27 — una copia de otra sin enviar o de uno vuelto al de fábrica dice de cuál salió; volver conserva el predeterminado', async () => {
  const reviewed = { ok: true, texto: 'x\n', resumen: ['x'], saca: 0, problems: [] };
  const create = async (b, name) => { await b.press({ id: 'wm-new' }); await b.type({ 'data-new': 'name' }, name); await b.submit(); };
  const screen = screenOf({ improvement: { name: 'Retoque', steps: { reviewers: { on: false } } } });
  const b = browser({ screen, answers: [answerOf(screen), reviewed, reviewed] });
  await b.press({ id: 'wm-edit' });
  await b.press({ 'data-action': 'factory' });
  await b.press({ 'data-action': 'restore' });
  await create(b, 'Copia');
  await create(b, 'Copia de la copia');
  await b.open({ 'data-modo': 'improvement' });
  await b.press({ 'data-action': 'default' });
  await b.press({ id: 'wm-review' });
  const { edits } = b.requests[2].body.borrador;
  assert.deepStrictEqual(edits.improvement, { default: true, factory: true });
  assert.deepStrictEqual(['+1', '+2'].map((k) => [edits[k].name, edits[k].copy_of, edits[k].factory]), [['Copia', 'improvement', true], ['Copia de la copia', 'improvement', true]]);
  const written = apply(screen.doc.work_modes, edits);
  assert.deepStrictEqual([defaultsOf(written), bare(byId(written, 'copia-de-la-copia'))], [['improvement'], bare(WM.FACTORY_MODES[1])]);
  await b.press({ 'data-action': 'back' });
  assert.strictEqual(b.focus.at(-1), '#wm-review', '«Seguir editando» deja el foco donde estaba');
  // elegido antes de volverlo, o ya elegido en el archivo: sigue siéndolo
  const first = browser({ screen, answers: [answerOf(screen), reviewed, reviewed] });
  await first.press({ id: 'wm-edit' });
  await first.press({ 'data-action': 'default' });
  await first.press({ 'data-action': 'factory' });
  await first.press({ 'data-action': 'restore' });
  assert.match(first.nav.innerHTML, />Mejora <span class="ct-chip">predeterminado/);
  await first.press({ id: 'wm-review' });
  assert.deepStrictEqual(first.requests[2].body.borrador.edits, { improvement: { default: true, factory: true } });
  const already = screenOf({ 'new-feature': { default: false }, improvement: { name: 'Retoque', default: true } });
  const kept = browser({ screen: already, answers: [answerOf(already), reviewed, reviewed] });
  await kept.press({ id: 'wm-edit' });
  await kept.press({ 'data-action': 'factory' });
  await kept.press({ 'data-action': 'restore' });
  assert.match(kept.nav.innerHTML, />Mejora <span class="ct-chip">predeterminado/);
  await kept.press({ id: 'wm-review' });
  assert.deepStrictEqual(kept.requests[2].body.borrador.edits, { improvement: { factory: true } });
});

test('Guion_UnoQueNoSeCambia @story-9.16 @ac-23 @ac-26 — mirando uno mal armado, «+ Nuevo» propone el primero que sí se puede copiar; un archivado así no se vuelve a ofrecer', async () => {
  const screen = screenOf({ improvement: { story: 'quizas' } });
  const b = browser({ screen, answers: [answerOf(screen)] });
  await b.press({ id: 'wm-new' });
  assert.match(b.view.innerHTML, /<option value="new-feature" selected>/);
  assert.doesNotMatch(b.view.innerHTML, /<option value="improvement"/);
  const gone = [{ key: 'urgent~organization', name: 'Urgencia', archived: true, canEdit: false }];
  assert.doesNotMatch(drawArchived(gone, { t: words('es'), touched: {} }), /<button/);
});

test('Guion_NuevoConElNombreDeUnArchivado @story-9.16 @ac-24 @ac-26 — se puede crear; al volver a ofrecer el otro, pide cambiar un nombre antes de revisar', async () => {
  const screen = screenOf({ improvement: { steps: { 'live-check': { on: true } } }, viejo: { name: 'Prototipo', archived: true, story: 'none', steps: { reviewers: { on: true } } } });
  const b = browser({ screen, answers: [answerOf(screen)] });
  await b.press({ id: 'wm-new' });
  await b.type({ 'data-new': 'name' }, 'Prototipo');
  await b.submit();
  assert.deepStrictEqual([b.ids['wm-new-why'].textContent, b.ids['wm-status'].textContent, b.ids['wm-review'].disabled], ['', T('editorModos.cambiaste', { modos: 'Prototipo' }), false]);
  assert.doesNotMatch(b.view.innerHTML, /data-action="factory"/, 'copiado de uno de fábrica que tiene cambios, no tiene a qué volver');
  await b.press({ 'data-offer': 'viejo' });
  assert.ok(b.ids['wm-status'].textContent.includes(T('editorModos.problema.nombreRepetido', { modo: 'Prototipo' })) && b.ids['wm-review'].disabled);
  await b.type({ 'data-field': 'name' }, 'Prototipo de antes');
  assert.deepStrictEqual([b.ids['wm-status'].textContent, b.ids['wm-review'].disabled], [T('editorModos.cambiaste', { modos: 'Prototipo de antes, Prototipo' }), false]);
});

test('Textos_LosDosIdiomasYEscapado @story-9.16 @ac-29 @ac-30 — cada texto nuevo en inglés, y un nombre con marcas no se cuela', async () => {
  const screen = screenOf({ propio: { name: '<img src=x>', story: 'none', steps: {} }, viejo: { name: '<i>v', archived: true, steps: {} } });
  const o = { t: words('en'), base: PAGE.BASE, touched: {}, canAdd: true };
  const html = drawTabs(screen.modos, 'propio', o) + drawArchived(screen.modos, o) + screen.modos.map((m) => drawn(screen, m, null, {}, 'en')).join('') + drawNew({ name: '', from: 'propio' }, screen.modos, words('en'))
    + drawReview({ texto: 'x', lines: ['a'], removes: 0, message: '', problems: [], notes: [], conflicts: [], restore: '<u>' }, words('en'));
  assert.doesNotMatch(html, /<img|<i>v|<u>/);
  // el nombre y la frase de cada modo son datos: no se traducen
  const labels = WM.FACTORY_MODES.reduce((h, m) => h.split(m.name).join('').split(m.purpose).join(''), html).split(/<use [^>]*>|data-[a-z]+="[^"]*"|href="[^"]*"/).join('');
  assert.doesNotMatch(labels, /[áéíóúñ¿¡]|archivar|nuevo|predeterminado|copiar|volver/i, 'nada en castellano');
  assert.doesNotMatch(html, /editorModos\./);
  assert.ok(html.includes('It cannot be archived: it is the default. Pick another one first.'));
  // lo que dice la barra al tocar un modo entero
  const b = browser({ screen, lang: 'en', answers: [answerOf(screen)] });
  await b.press({ id: 'wm-edit' });
  await b.press({ 'data-action': 'default' });
  assert.strictEqual(b.ids['wm-said'].textContent, '«Mejora» becomes the default: it comes first when picking, and it is the one that runs when nobody is there to pick.');
  await b.open({ 'data-modo': 'urgent' });
  await b.press({ 'data-action': 'archive' });
  assert.strictEqual(b.ids['wm-said'].textContent, '«Urgencia» moves to the archived ones: it is no longer offered and it is not deleted.');
});

// ════════════════════════════════════════ el sitio ════════════════════════════════════════

test('E3 Sitio_CopiarArchivarYElegir @story-9.16 @ac-23 @ac-25 @ac-26 — un solo pull request con los tres cambios; un dev, 403', { skip: NO_BACKEND }, async () => {
  await withSite({ section: { __nota: 'de Acme' } }, async ({ repo, api, enter, post, modes }) => {
    const s = await modes();
    const edits = { '+1': { copy_of: 'small-change', name: 'Prototipo', purpose: 'Para probar una idea.' }, urgent: { archived: true }, improvement: { default: true } };
    const body = { seccion: 'modos', borrador: { edits }, oid: s.oid, base: s.texto };
    const dev = await enter(DEV);
    assert.strictEqual((await post('/revisar', body, { cookie: dev })).status, 403);
    const r = (await post('/revisar', body)).json;
    assert.deepStrictEqual([r.ok, r.saca, r.resumen.length], [true, 1, 3], JSON.stringify(r.problems));
    const sent = (await post('/proponer', { seccion: 'modos', texto: r.texto, oid: s.oid, base: s.texto, marca: 'a'.repeat(32) })).json;
    assert.strictEqual(sent.ok, true, sent.message);
    assert.strictEqual(api.llamadas.find((c) => c.method === 'POST' && /\/pulls$/.test(c.ruta)).cuerpo.title, T('config.modosTitulo', { modos: 'Mejora, Urgencia, Prototipo', correo: LEAD }));
    const written = JSON.parse(repo.archivoEn(repo.empujes[0].ref, 'team-repos.json')).work_modes;
    assert.deepStrictEqual(Object.keys(written).sort(), ['__nota', 'improvement', 'new-feature', 'prototipo', 'urgent']);
    const read = readAll(written);
    assert.deepStrictEqual([read.problems, read.default.id, read.active.map((m) => m.name)], [[], 'improvement', ['Funcionalidad nueva', 'Mejora', 'Cambio chico', 'Prototipo']]);
  });
});

test('E3b Sitio_DosPersonasYLoQueNoSePuede @story-9.16 @ac-3 @ac-20 @ac-26 — dos predeterminados no se juntan; volver al de fábrica contra otro cambio muestra las dos versiones; el último con Revisores no se archiva', { skip: NO_BACKEND }, async () => {
  const mine = { name: 'Retoque', purpose: 'Para mejorar algo que ya existe y ya se usa.' };
  await withSite({ section: { improvement: mine, urgent: { priority: false } } }, async ({ repo, post, modes }) => {
    const s = await modes();
    const review = async (edits) => (await post('/revisar', { seccion: 'modos', borrador: { edits }, oid: s.oid, base: s.texto })).json;
    const send = async (texto) => (await post('/proponer', { seccion: 'modos', texto, oid: s.oid, base: s.texto })).json;
    const chosen = await review({ improvement: { default: true } });
    repo.cambiar({ 'team-repos.json': docOf(apply({ improvement: mine, urgent: { priority: false } }, { 'small-change': { default: true } })) });
    const two = await send(chosen.texto);
    assert.deepStrictEqual([two.codigo, /hay 2 modos predeterminados/.test(two.message)], ['no_valida', true], two.message);
    const back = await review({ improvement: { factory: true } });
    assert.ok(back.resumen.includes('Retoque: Nombre, de «Retoque» a «Mejora»'));
    repo.cambiar({ 'team-repos.json': docOf({ improvement: { ...mine, name: 'Ajuste' }, urgent: { priority: false } }) });
    const clash = await send(back.texto);
    assert.deepStrictEqual([clash.codigo, clash.conflictos.map((c) => c.dicho)], ['se_pisan', [{ what: 'Ajuste: el modo', mine: 'como viene de fábrica', theirs: '(con cambios)' }]]);
    const none = await review({ improvement: { archived: true }, 'new-feature': { steps: { reviewers: { on: false } } } });
    assert.deepStrictEqual([none.ok, none.problems.map((p) => p.message)], [false, [T('config.modosSinRevisores')]]);
    assert.strictEqual(repo.empujes.length, 0);
  });
});

test('Archivar_NoSeOfreceMasAlDev @story-9.16 @ac-26 — el cuadro donde el dev elige no trae el archivado; con cuatro o menos, es el de siempre', () => {
  const WMC = require(path.join(ROOT, 'scripts', 'lib', 'work-mode-choice.js'));
  const box = (section) => {
    const tree = LAB.tmp('mode-lifecycle-tree-');
    fs.writeFileSync(path.join(tree, 'team-repos.json'), ORG.formatJson(docOf(section)));
    return WMC.askFor({ live: true, casa: LAB.tmp('mode-lifecycle-home-'), tree, sesion: 'ses-1', cambio: 'wt/a', presencia: null }).questions[0].options.map((o) => o.label);
  };
  const five = apply(undefined, { '+1': { copy_of: 'small-change', name: 'Prototipo' } });
  assert.deepStrictEqual([box(undefined).length, box(five).length], [4, 4], 'el cuadro nunca pasa de cuatro');
  assert.deepStrictEqual(box(apply(five, { urgent: { archived: true } })), ['Funcionalidad nueva', 'Mejora', 'Cambio chico', 'Prototipo']);
  assert.deepStrictEqual(box(apply(five, { urgent: { archived: true }, 'small-change': { archived: true }, prototipo: { default: true } })), ['Prototipo', 'Funcionalidad nueva', 'Mejora']);
  // y el que se vuelve a ofrecer, vuelve
  assert.deepStrictEqual(box(apply(apply(undefined, { urgent: { archived: true } }), { urgent: { archived: false } })), box(undefined));
});
