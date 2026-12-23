'use strict';
// office-flow.test.js — la vista «Flujo» de la oficina: seis cajas en fila (Por empezar, Validar, Planear, Programar,
// Revisar, Cerrar), cuántas historias hay en cada una, cuáles esperan una de las tres firmas del dueño (aprobar el plan,
// decidir los hallazgos, dar el sí para abrir el pull request) y, al tocar una caja, la lista de sus historias, sólo para leer.
// Los datos salen de scripts/tools/office.js (buildOffice) y de scripts/tools/office/flow.js; la página los dibuja con
// scripts/tools/office/page.js. Nada acá lee la HOME real ni abre un navegador.
// stable-data: cada fecha entra por argumento.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { NOW, wip, buildOffice, page } = require('./lib/office-fixtures.js');

const OFFICE_DIR = path.join(__dirname, '..', 'tools', 'office');
const FLOW = require(path.join(OFFICE_DIR, 'flow.js'));
const FIELDS = require(path.join(OFFICE_DIR, 'fields.js'));
const { STEPS, CLOSE_STEP } = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'steps.js'));

const pipeline = (current, more = {}) => ({ kind: 'pipeline', title: more.title || `La historia de ${current}`, storyId: more.storyId || '1.1', current, steps: STEPS.map((s) => ({ id: s.id, name: s.name, done: STEPS.findIndex((x) => x.id === current) > STEPS.findIndex((x) => x.id === s.id) })), ...more });
const caja = (flujo, id) => flujo.cajas.find((c) => c.id === id);
const counts = (flujo) => Object.fromEntries(flujo.cajas.map((c) => [c.id, [c.cantidad, c.firmas]]));

/** Una máquina con una historia en cada lugar del recorrido, más lo que no cuenta. */
function machine() {
  return buildOffice({
    wip: wip([
      { session: 'Ana', status: 'busy', extra: pipeline('validate-story', { title: 'Filtro por fecha' }) },
      { session: 'Beto', status: 'idle', extra: pipeline('approve-plan', { title: 'Reintento de cobros' }) },
      { session: 'Ciro', status: 'busy', extra: pipeline('plan', { title: 'Alta de socios' }) },
      // un permiso suelto mientras programa: espera, pero no es una de las tres firmas
      { session: 'Dora', status: 'waiting_for_permission', extra: pipeline('implement', { title: 'Exportar a planilla' }) },
      // la decisión de los hallazgos es un cuadro de pregunta en el paso «Hallazgos»
      { session: 'Eva', status: 'waiting_for_input', extra: pipeline('findings', { title: 'Avisos por correo' }) },
      // terminó y espera tu sí para abrir el pull request
      { session: 'Fede', status: 'idle', extra: { kind: 'finished', title: 'Tablero de ventas', storyId: '1.6' } },
      { session: 'Gala', status: 'busy', extra: { kind: 'entering', title: 'Pantalla de turnos', storyId: '1.7' } },
      // un arreglo suelto no es una historia
      { session: 'Hugo', status: 'busy', extra: { kind: 'loose', text: 'arreglo chico' } },
    ]),
    nowMs: NOW,
  }).data;
}

test('F1 Cajas_CubrenLosOncePasosYElCierre: cada paso del pipeline está en una sola caja, en orden', () => {
  assert.deepStrictEqual(FLOW.BOXES.map((b) => b.nombre), ['Validar', 'Planear', 'Programar', 'Revisar', 'Cerrar']);
  const ids = FLOW.BOXES.flatMap((b) => b.pasos);
  assert.deepStrictEqual(ids, [...STEPS.map((s) => s.id), CLOSE_STEP.id], 'los once pasos y el cierre, una vez cada uno y en el orden del pipeline');
  // la caja de cada paso sale de los datos de los pasos (`box`): las mismas que cuando la vista las escribía a mano
  assert.deepStrictEqual(Object.fromEntries(FLOW.BOXES.map((b) => [b.id, b.pasos])), {
    validar: ['start', 'validate-story'], planear: ['plan', 'approve-plan'], programar: ['implement', 'run-tests'],
    revisar: ['reviewers', 'adversarial-pass', 'findings', 'live-check'], cerrar: ['prepare-commit', 'close-work-item'],
  });
});

test('F2 CadaHistoriaEnLaCajaDeSuPaso: la cuenta de cada caja sale del paso en que va su ejecución', () => {
  const { flujo } = machine();
  assert.ok(flujo, 'la foto trae el flujo');
  assert.deepStrictEqual(flujo.cajas.map((c) => c.id), ['validar', 'planear', 'programar', 'revisar', 'cerrar']);
  assert.deepStrictEqual(counts(flujo), { validar: [1, 0], planear: [2, 1], programar: [1, 0], revisar: [1, 1], cerrar: [2, 1] });
  assert.deepStrictEqual(caja(flujo, 'planear').pasos, ['Armar el plan', 'Aprobar el plan']);
  const planear = caja(flujo, 'planear').historias;
  assert.deepStrictEqual(planear.map((h) => [h.titulo, h.quien, h.paso]), [['Reintento de cobros', 'Beto', 'Aprobar el plan'], ['Alta de socios', 'Ciro', 'Armar el plan']], 'la que espera tu firma va primero');
  assert.strictEqual(planear[0].firma, 'que apruebes el plan');
  assert.strictEqual(planear[1].firma, undefined);
  assert.ok(!JSON.stringify(flujo.cajas).includes('arreglo chico'), 'un arreglo suelto no es una historia del recorrido: va en «Sin pipeline» (F14)');
});

test('F3 SoloLasTresFirmas: aprobar el plan, decidir los hallazgos y abrir el pull request; un permiso suelto no cuenta', () => {
  const { flujo, agents } = machine();
  assert.strictEqual(agents.find((a) => a.nombre === 'Dora').estado, 'firma', 'Dora espera un permiso');
  assert.strictEqual(caja(flujo, 'programar').firmas, 0, 'pero ese permiso no es una de las tres firmas');
  assert.strictEqual(caja(flujo, 'revisar').historias[0].firma, 'que decidas los hallazgos');
  assert.strictEqual(caja(flujo, 'cerrar').historias[0].firma, 'tu sí para abrir el pull request');
  assert.strictEqual(flujo.firmas, 3);
  assert.strictEqual(flujo.firmasLinea, 'una para aprobar un plan, una para decidir hallazgos y una para abrir un pull request');
  // una pregunta fuera de «Hallazgos» tampoco cuenta
  const { data } = buildOffice({ wip: wip([{ session: 'Iris', status: 'waiting_for_input', extra: pipeline('implement') }]), nowMs: NOW });
  assert.strictEqual(data.flujo.firmas, 0);
  assert.strictEqual(data.flujo.firmasLinea, '');
});

test('F4 FirmaYaAprobada_NoCuenta: el plan aprobado que espera que su sesión repita el comando ya no espera tu firma', () => {
  const { data } = buildOffice({
    wip: wip([{ session: 'Beto', sid: 'b', status: 'idle', extra: pipeline('approve-plan') }]),
    signatures: [{ id: 'p1', firma: 'plan-approval', destino: 'b', aprobada: true, title: 'el plan', at: NOW }],
    nowMs: NOW,
  });
  assert.strictEqual(caja(data.flujo, 'planear').cantidad, 1);
  assert.strictEqual(caja(data.flujo, 'planear').firmas, 0);
});

test('F5 SesionCerrada_SigueEnSuCaja: el plan de una sesión cerrada espera tu firma; la que terminó y espera entrar va a Cerrar', () => {
  const { data } = buildOffice({
    wip: wip([], { halfwayItems: [{ kind: 'run', text: 'Un plan sin aprobar', name: 'Theta', awaits: 'plan', storyId: '2.1' }, { kind: 'run', text: 'Guardar lo hecho', name: 'Iota', awaits: 'save', storyId: '2.2' }] }),
    nowMs: NOW,
  });
  assert.deepStrictEqual(caja(data.flujo, 'planear').historias.map((h) => [h.titulo, h.quien, h.firma]), [['Un plan sin aprobar', 'Theta', 'que apruebes el plan']]);
  assert.deepStrictEqual(caja(data.flujo, 'cerrar').historias.map((h) => [h.titulo, h.quien, h.firma]), [['Guardar lo hecho', 'Iota', 'tu sí para abrir el pull request']]);
  assert.strictEqual(data.flujo.firmas, 2);
});

/** La lectura de fondo de las historias de los proyectos, ya hecha: un proyecto con estas historias listas. */
const reading = (ids) => ({
  at: new Date(NOW - 10 * 60e3).toISOString(),
  proyectos: [{ nombre: 'Acme', traidoAt: new Date(NOW - 3600e3).toISOString(), deTuCopia: false, sinLeer: 0,
    historias: ids.map((id) => ({ id, archivo: `story-${id}-x.md`, titulo: `La historia ${id}`, estado: 'ready-for-dev', prioridad: null, trabajo: null })) }],
  sinHistorias: [], commitsPropios: { medido: true },
});

test('F6 PorEmpezar_LasListasSinSesion: las historias listas sin ninguna sesión van en su propia caja', () => {
  const { data } = buildOffice({ wip: wip([]), nowMs: NOW, projectStories: { snap: reading(['9.1', '9.2']), runs: [] } });
  assert.strictEqual(data.flujo.porEmpezar.cantidad, 2);
  assert.deepStrictEqual(data.flujo.porEmpezar.historias.map((h) => h.titulo), ['9.1 · La historia 9.1', '9.2 · La historia 9.2']);
  // sin lectura, la caja lo dice
  const sin = buildOffice({ wip: wip([]), nowMs: NOW, projectStories: { snap: null, nota: 'No pude leer los pendientes de tus proyectos', runs: [] } }).data;
  assert.strictEqual(sin.flujo.porEmpezar.cantidad, 0);
  assert.strictEqual(sin.flujo.porEmpezar.nota, 'No pude leer los pendientes de tus proyectos');
});

test('F7 AlSitio_CadaOficinaConLasSuyas: el flujo viaja con la foto; «Por empezar» no sale de la máquina, como sus tarjetas', () => {
  const { data } = buildOffice({ wip: wip([{ session: 'Beto', status: 'idle', extra: pipeline('approve-plan', { title: 'Reintento de cobros' }) }]), nowMs: NOW, projectStories: { snap: reading(['9.1']), runs: [] } });
  const sent = FIELDS.pick(data, '/home/nadie');
  assert.strictEqual(sent.flujo.firmas, 1);
  assert.deepStrictEqual(caja(sent.flujo, 'planear').historias, [{ titulo: 'Reintento de cobros', quien: 'Beto', paso: 'Aprobar el plan', firma: 'que apruebes el plan' }]);
  assert.strictEqual(sent.flujo.porEmpezar, undefined, 'las historias de los proyectos de esta máquina no viajan');
  assert.ok(String(FIELDS.LOCAL_ONLY['flujo.porEmpezar'] || '').length > 20, 'LOCAL_ONLY dice por qué no viaja');
});

// ── La página ──────────────────────────────────────────────────────────────────────────────────────────────────

/** Un DOM mínimo, con lo justo para correr el código del flujo de la página tal cual. */
function dom() {
  const node = (tag) => {
    const n = { tag, className: '', textContent: '', hidden: false, children: [], attrs: {}, style: { setProperty(k, v) { n.style[k] = v; } } };
    n.appendChild = (c) => { n.children.push(c); return c; };
    n.append = (...cs) => { cs.forEach((c) => n.children.push(typeof c === 'string' ? { tag: '#text', textContent: c, children: [] } : c)); };
    n.replaceChildren = (...cs) => { n.children = []; n.append(...cs); };
    n.setAttribute = (k, v) => { n.attrs[k] = String(v); };
    return n;
  };
  const byId = { flujo: node('div') };
  return { document: { createElement: node, createTextNode: (t) => ({ tag: '#text', textContent: t, children: [] }), getElementById: (id) => byId[id] || null }, byId };
}
const all = (n, pred, out = []) => { if (pred(n)) out.push(n); (n.children || []).forEach((c) => all(c, pred, out)); return out; };
const textOf = (n) => (n.textContent || '') + (n.children || []).map(textOf).join('');

/** El código del flujo de la página, entre sus dos marcas, corrido fuera del navegador. */
function drawFlow(data, { site = false } = {}) {
  const html = page(data);
  const code = (/\/\/ el flujo: desde\n([\s\S]*?)\/\/ el flujo: hasta\n/.exec(html) || [])[1];
  assert.ok(code, 'la página trae el código del flujo entre «// el flujo: desde» y «// el flujo: hasta»');
  const el = (html.match(/const el=(\([^\n]*\});\n/) || [])[1];
  const { document, byId } = dom();
  const api = new Function('document', 'DATA', 'CON_OFICINAS', `const el=${el};${code};return { renderFlujo, redraw:(d)=>{DATA=d;renderFlujo();} };`)(document, data, site);
  api.renderFlujo();
  return { html, code, sec: byId.flujo, redraw: api.redraw };
}
const boxes = (sec) => all(sec, (n) => /\bcaja\b/.test(n.className) && n.tag === 'button');

test('F8 Pagina_TerceraVista: «El trabajo» suma «Flujo» a Tablas y Kanban, con su lugar en la página', () => {
  const html = page(machine());
  assert.match(html, /name="vista" value="flujo"/);
  assert.match(html, /<div class="board flujo" id="flujo" hidden><\/div>/);
  assert.match(html, /return v==="kanban"\|\|v==="tablas"\|\|v==="flujo"\?v:null/, 'la vista elegida se recuerda también si es el flujo');
});

test('F9 Pagina_SeisCajasConSuCuenta: Por empezar y las cinco del recorrido, con flechas, la cuenta y la marca de firma', () => {
  const data = machine();
  data.flujo.porEmpezar = { cantidad: 2, historias: [{ titulo: '9.1 · Una', nota: 'lista para empezar' }, { titulo: '9.2 · Otra', nota: 'lista para empezar' }] };
  const { sec } = drawFlow(data);
  const b = boxes(sec);
  assert.deepStrictEqual(b.map((n) => textOf(all(n, (x) => x.tag === 'h3')[0])), ['Por empezar', 'Validar', 'Planear', 'Programar', 'Revisar', 'Cerrar', 'Sin pipeline']);
  assert.deepStrictEqual(b.map((n) => textOf(all(n, (x) => /\bcuenta\b/.test(x.className))[0])), ['2', '1', '2', '1', '1', '2', String(data.flujo.sinPipeline.cantidad)]);
  assert.deepStrictEqual(b.map((n) => textOf(all(n, (x) => /\bmarca\b/.test(x.className))[0])), ['Sin firmas en este paso', 'Nada espera tu firma', '✋ 1 espera tu firma', 'Nada espera tu firma', '✋ 1 espera tu firma', '✋ 1 espera tu firma', 'Fuera del recorrido']);
  const arriba = all(sec, (n) => /\btotal\b/.test(n.className))[0];
  assert.match(textOf(arriba), /^3 historias esperan tu firma/);
  assert.match(textOf(arriba), /una para aprobar un plan, una para decidir hallazgos y una para abrir un pull request/);
  assert.strictEqual(all(sec, (n) => /\bflecha\b/.test(n.className)).length, 5, 'una flecha entre cada par de cajas del recorrido; «Sin pipeline» va aparte, sin flecha');
});

test('F10 Pagina_TocarUnaCaja_MuestraSusHistorias: la lista de esa caja, sólo para leer, y lo elegido sigue con la foto nueva', () => {
  const data = machine();
  const { sec, redraw } = drawFlow(data);
  // de entrada, la primera caja que espera tu firma
  let lista = all(sec, (n) => /\blista-flujo\b/.test(n.className))[0];
  assert.match(textOf(lista), /^Planear · 2 historias/);
  const planear = boxes(sec).find((n) => n.attrs['data-caja'] === 'planear');
  assert.strictEqual(planear.attrs['aria-pressed'], 'true');
  const cerrar = boxes(sec).find((n) => n.attrs['data-caja'] === 'cerrar');
  cerrar.onclick();
  lista = all(sec, (n) => /\blista-flujo\b/.test(n.className))[0];
  assert.match(textOf(lista), /^Cerrar · 2 historias/);
  assert.match(textOf(lista), /Tablero de ventas/);
  assert.match(textOf(lista), /✋ Espera tu firma: tu sí para abrir el pull request/);
  assert.match(textOf(lista), /Pantalla de turnos/);
  redraw(machine());
  lista = all(sec, (n) => /\blista-flujo\b/.test(n.className))[0];
  assert.match(textOf(lista), /^Cerrar · 2 historias/, 'una foto nueva no cambia la caja elegida');
  // ningún botón de aprobar ni de firmar: los únicos botones son las cajas
  const botones = all(sec, (n) => n.tag === 'button');
  assert.strictEqual(botones.length, 7);
  assert.ok(botones.every((n) => /\bcaja\b/.test(n.className)));
  assert.match(textOf(sec), /Sólo para leer/);
});

test('F11 Pagina_EnElSitio_PorEmpezarNoViaja: sin «Por empezar» en la foto, la caja dice que se ve en la oficina local', () => {
  const data = FIELDS.pick(machine(), '/home/nadie');
  const { sec } = drawFlow(data, { site: true });
  const pe = boxes(sec)[0];
  assert.strictEqual(textOf(all(pe, (x) => /\bcuenta\b/.test(x.className))[0]), '—');
  assert.match(textOf(pe), /Se ve en la oficina local/);
  pe.onclick();
  assert.match(textOf(all(sec, (n) => /\blista-flujo\b/.test(n.className))[0]), /Se ve en la oficina local/);
});

test('F12 Pagina_SinNadaEnUnaCaja: la caja vacía lo dice al tocarla, y todo va como texto', () => {
  const { data } = buildOffice({ wip: wip([]), nowMs: NOW });
  const { sec, code } = drawFlow(data);
  assert.ok(!/innerHTML/.test(code), 'como texto, nunca como HTML');
  boxes(sec)[1].onclick();
  assert.match(textOf(all(sec, (n) => /\blista-flujo\b/.test(n.className))[0]), /Ninguna historia en este paso ahora\./);
  assert.match(textOf(all(sec, (n) => /\btotal\b/.test(n.className))[0]), /^Ninguna historia espera tu firma/);
});

test('F13 Pagina_EnIngles: los textos fijos del flujo tienen su versión en inglés', () => {
  const code = fs.readFileSync(path.join(OFFICE_DIR, 'page.js'), 'utf8');
  const m = /\/\/ idioma: desde\n([\s\S]*?)\/\/ idioma: hasta\n/.exec(code);
  const { traducir } = new Function('RAIZ', 'SOURCE', 'CON_OFICINAS', 'navigator', `${m[1]}; return { traducir };`)({ lang: 'en', dataset: {} }, 'local', false, { language: 'en-US' });
  const fijos = ['Flujo', 'Por empezar', 'Validar', 'Planear', 'Programar', 'Revisar', 'Cerrar', 'Nada espera tu firma', 'Sin firmas en este paso',
    'Ninguna historia espera tu firma', '1 historia espera tu firma', '3 historias esperan tu firma', '1 espera tu firma', '2 esperan tu firma',
    '1 historia', '4 historias', 'Ninguna historia en este paso ahora.', 'Se ve en la oficina local', 'Historias listas sin ninguna sesión',
    'Sólo para leer: las firmas se dan en la sesión, como siempre.', 'Dónde está cada historia',
    // T-538: la caja «Sin pipeline», el cierre con el kanban y la pared
    'Sin pipeline', 'Fuera del recorrido', 'En curso, sin ejecución del pipeline', 'Cómo cierra con el kanban', '1 trabajo', '3 trabajos',
    'En curso en el kanban: 5 = 1 con pipeline + 4 sin pipeline', 'Tu firma en el kanban: 2 = 0 firmas del pipeline (plan, hallazgos o pull request) + 2 otras firmas y permisos',
    'Esperan entrar en el kanban: 3 = 0 ejecuciones del pipeline + 3 pedidos sin pipeline', 'Te necesita: 3', 'de esas, 2 son firmas', 'de esas, 1 es firma',
    'Ningún trabajo en curso sin pipeline ahora.'];
  const sin = fijos.filter((t) => traducir(t) === t);
  assert.deepStrictEqual(sin, [], `sin traducción: ${sin.join(' | ')}`);
});

// T-538: Flujo y el kanban cuentan lo mismo de «En curso». El trabajo en curso sin ejecución del pipeline (el modo ágil,
// una fila del tablero) tiene su caja, «Sin pipeline», sacada de las mismas tarjetas de «En curso» del kanban.
const cuentaDe = (tarjetas) => tarjetas.reduce((s, t) => s + (Number.isInteger(t.cuenta) && t.cuenta > 0 ? t.cuenta : 1), 0);
const enCursoDelKanban = (data) => data.kanban.columnas.find((c) => c.id === 'curso').tarjetas;

test('F14 EnCurso_FlujoCierraConElKanban: con pipeline más sin pipeline es lo que el kanban tiene en «En curso»', () => {
  const data = machine();
  const curso = enCursoDelKanban(data);
  assert.ok(data.flujo.enCurso, 'el flujo dice cuánto hay en curso');
  assert.strictEqual(data.flujo.enCurso.total, cuentaDe(curso), 'el total de Flujo es el de «En curso» del kanban');
  assert.strictEqual(data.flujo.enCurso.conPipeline + data.flujo.sinPipeline.cantidad, data.flujo.enCurso.total);
  // el arreglo suelto de Hugo está en «En curso» y no es una ejecución del pipeline: va en «Sin pipeline», con su sesión
  assert.ok(data.flujo.sinPipeline.trabajos.some((t) => t.quien === 'Hugo'), JSON.stringify(data.flujo.sinPipeline));
  // las ejecuciones del pipeline que el kanban tiene en «En curso» no se repiten en «Sin pipeline»
  for (const n of ['Ana', 'Ciro', 'Dora', 'Eva']) assert.ok(!data.flujo.sinPipeline.trabajos.some((t) => t.quien === n), `${n} corre el pipeline`);
});

test('F15 EnCurso_SoloSinPipeline: cinco sesiones en el modo ágil son cinco trabajos en «Sin pipeline», y el kanban dice cinco', () => {
  const { data } = buildOffice({ wip: wip(['Ana', 'Beto', 'Ciro', 'Dora', 'Eva'].map((s) => ({ session: s, status: 'busy', extra: { kind: 'note', text: `lo de ${s}` } }))), nowMs: NOW });
  const curso = cuentaDe(enCursoDelKanban(data));
  assert.strictEqual(curso, 5);
  assert.strictEqual(data.flujo.cajas.reduce((s, c) => s + c.cantidad, 0), 0, 'ninguna ejecución del pipeline');
  assert.deepStrictEqual([data.flujo.enCurso.total, data.flujo.enCurso.conPipeline, data.flujo.sinPipeline.cantidad], [5, 0, 5]);
});

test('F16 Pagina_SinPipelineYElCierre: la caja «Sin pipeline» con sus trabajos al tocarla, y el renglón que dice que cierra con el kanban', () => {
  const data = machine();
  const { sec } = drawFlow(data);
  const sin = boxes(sec).find((n) => n.attrs['data-caja'] === 'sinPipeline');
  assert.ok(sin, 'la caja «Sin pipeline»');
  assert.strictEqual(textOf(all(sin, (x) => /\bcuenta\b/.test(x.className))[0]), String(data.flujo.sinPipeline.cantidad));
  sin.onclick();
  const lista = all(sec, (n) => /\blista-flujo\b/.test(n.className))[0];
  assert.match(textOf(lista), /^Sin pipeline · /);
  assert.match(textOf(lista), /Hugo/);
  const cierre = all(sec, (n) => /\bcierre\b/.test(n.className))[0];
  assert.ok(cierre, 'el renglón del cierre');
  const { total, conPipeline } = data.flujo.enCurso;
  assert.match(textOf(cierre), new RegExp(`En curso en el kanban: ${total} = ${conPipeline} con pipeline \\+ ${data.flujo.sinPipeline.cantidad} sin pipeline`));
});

test('F534 SinPullRequest_SoloElSiParaAbrirlo @T-534: la ejecución terminada que espera el sí para abrir el pull request no dice «aprobar el pull request»', () => {
  // Caso del 5/12: «abrir el pull request» en su sesión y «aprobar el pull request» en «Tu firma», sin ninguno abierto
  const { data } = buildOffice({ wip: wip([], { halfwayItems: [{ kind: 'run', text: 'Guardar lo hecho', name: 'Iota', awaits: 'save', storyId: '2.2' }] }), nowMs: NOW });
  assert.doesNotMatch(JSON.stringify(data.flujo), /apruebes el pull request|aprobar (un|el) pull request|aprobar pull requests/);
  assert.strictEqual(caja(data.flujo, 'cerrar').historias[0].firma, 'tu sí para abrir el pull request');
  assert.strictEqual(data.flujo.firmasLinea, 'una para abrir un pull request');
});
