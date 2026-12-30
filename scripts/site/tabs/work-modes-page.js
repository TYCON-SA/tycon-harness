'use strict';
/**
 * La página «Modos de trabajo» del sitio de la organización, para quien mantiene: cada modo dibujado como una columna de
 * tarjetas, con la ficha del paso tocado y los datos del modo al costado. Se llega desde «Cómo trabaja».
 *
 * «Editar» deja prender y apagar pasos y casillas, y cambiar el nombre, la frase, las vueltas y el modelo. La página no
 * guarda nada: «Revisar» y «Enviar» van por las rutas de Configuración (tabs/config.js, la sección `modos`), con su
 * defensa, su pedido y su mezcla de dos cambios. Se manda sólo lo tocado; mode-changes.js lo pasa al archivo.
 *
 * Los datos salen del lector de «Cómo trabaja» (skills/tycon-pipeline/scripts/lib/how-it-works.js, `readWorkModes`), que
 * los lee con los lectores del arnés: esta página no decide pasos ni lee el archivo del perfil por su cuenta.
 *
 * `drawMode` es la única función que dibuja: el servidor manda la página ya dibujada y el navegador recibe la misma
 * función (`.toString()`) para volver a dibujar al elegir un modo o abrir una ficha. Por eso no usa nada de afuera. Con
 * `editable: false` no pone ningún botón de cambio ni campo. Las demás que viajan están en `SHIPPED`.
 */
const path = require('path');
const TX = require('../texts.js');
const views = require('../views.js');
const CHANGES = require('../mode-changes.js');
const BUSY = require('../busy.js');

const TREE = path.join(__dirname, '..', '..', '..');
const HIW = () => require(path.join(TREE, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'how-it-works.js'));
const BASE = '/como-trabaja/modos';
// Dónde arranca cada vuelta: el paso que vuelve y el primero que se repite. Es el dibujo, no una regla: las vueltas y su
// tope los lee run-mode.js (`topesOf`)
const VUELTAS = { 'plan-review': 'plan', 'run-tests': 'implement', reviewers: 'implement' };

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * El modo para dibujar, en datos simples: lo que da `readWorkModes` más los nombres de las reglas que le suman controles.
 * Viaja tal cual al navegador.
 */
function vistaDe(m) {
  const d = m.drawing;
  return { key: m.key, name: m.name, default: m.default, source: m.source, story: d.story, priority: d.priority, purpose: d.purpose,
    steps: d.steps, rises: m.rises.map((r) => ({ name: r.name, adds: r.adds })), rules: d.rules };
}

/**
 * Lo que pide «Editar», para la sección `modos` de Configuración: los modos para dibujar y cuáles se pueden cambiar, los
 * niveles, los esfuerzos y el tope de la organización. `doc` es el team-repos.json que se va a cambiar, ya leído.
 */
function editData({ profileDir, doc }) {
  const MODELS = require(path.join(TREE, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'models.js'));
  const org = MODELS.toClaudeModels((doc && doc.models) || {});
  const { list } = HIW().buildModel({ treeDir: TREE, profileDir, live: true }).modos;
  return { modos: list.map((m) => ({ ...vistaDe(m), canEdit: CHANGES.editable(doc && doc.work_modes, m) })), levels: MODELS.LEVELS, efforts: MODELS.EFFORTS,
    cap: { level: MODELS.levelOf(MODELS.ceilingOf(org)), effort: MODELS.effortCeilingOf(org) } };
}

/** Qué controles le suman las reglas a cada modo cuando se toca algo delicado: `{ <modo>: [<control>, …] }`. */
const addedByRules = (profileDir) => Object.fromEntries(HIW().buildModel({ treeDir: TREE, profileDir, live: true }).modos.list.map((m) => [m.id, m.drawing.rules.flatMap((r) => r.adds)]));

/**
 * El modo `m` dibujado: la columna de tarjetas y, al costado, los datos del modo o la ficha del paso `o.open`. `o.t(k, v)`
 * da los textos; `o.loops` dice dónde arranca cada vuelta; `o.base` es la dirección de la página. Con `o.editable`, cada
 * tarjeta suma su llave y `o.fields` (`drawFields`) pone los campos del costado; `o.side`, si viene, es el costado entero.
 */
function drawMode(m, o) {
  var t = o.t;
  var e = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var nombre = function (id) { return t('paso.' + id); };
  var porId = {}; m.steps.forEach(function (s) { porId[s.id] = s; });
  var sumado = function (id) { return m.rises.filter(function (r) { return r.adds.indexOf(id) >= 0; }).map(function (r) { return r.name; }); };
  var href = function (paso) { return o.base + '?modo=' + encodeURIComponent(m.key) + (paso ? '&paso=' + encodeURIComponent(paso) : '') + (paso ? '#wm-ficha' : ''); };
  var icono = function (quien) { return '<svg class="wm-ic q-' + e(quien) + '" aria-hidden="true" viewBox="0 0 22 22"><use href="#wm-' + e(quien) + '"/></svg>'; };
  // en edición, por qué no se puede tocar la llave de un paso; vacío si se puede
  var locked = function (s) {
    if (!o.editable) return '';
    if (s.needsStory && m.story === 'none') return t('editorModos.faltaHistoria');
    if (s.needs && !porId[s.needs].on) return t('editorModos.falta', { que: nombre(s.needs) });
    return s.on && s.id === 'reviewers' && o.lastReviewers ? t('editorModos.ultimoConRevisores') : '';
  };
  var card = function (s, clase, fila, adentro) {
    var abre = ' href="' + e(href(s.id)) + '" data-paso="' + e(s.id) + '"' + (o.open === s.id ? ' aria-current="true"' : '') + '>' + adentro;
    if (!o.editable) return '<a class="' + clase + '" style="grid-row:' + fila + '"' + abre + '</a>';
    // en edición la tarjeta es una caja con dos cosas adentro: el enlace a su ficha y su llave
    var why = locked(s);
    return '<div class="' + clase + ' with-switch de-' + e(s.id) + '" style="grid-row:' + fila + '"><a class="wm-open"' + abre + (why ? '<span class="wm-estado">' + e(why) + '</span>' : '') + '</a>'
      + (s.core ? '' : '<button type="button" class="wm-switch" role="switch" aria-checked="' + Boolean(s.on) + '" aria-label="' + e(nombre(s.id)) + '" data-switch="' + e(s.id) + '"' + (why ? ' disabled' : '') + '></button>') + '</div>';
  };
  var estado = function (s) {
    if (s.on || locked(s)) return '';
    return '<span class="wm-estado">' + e(sumado(s.id === 'approve-plan' ? 'human-plan' : s.id).length ? t('editorModos.aVecesDelicado') : t('editorModos.noLoHace')) + '</span>';
  };
  var vueltaTexto = function (s) { return s.rounds ? t('editorModos.vuelta.' + s.id, { veces: s.rounds === 1 ? t('editorModos.unaVez') : t('editorModos.nVeces', { n: s.rounds }) }) : ''; };
  var tarjeta = function (s, fila, extra) {
    var clase = 'wm-tarjeta' + (s.on ? '' : ' apagada') + (!s.on && sumado(s.id).length ? ' sumada' : '') + (o.open === s.id ? ' abierta' : '') + (extra || '');
    var linea = vueltaTexto(s) ? '<span class="wm-vuelta-linea">↺ ' + e(vueltaTexto(s)) + '</span>' : '';
    return card(s, clase, fila, icono(s.who) + '<span class="wm-nom">' + e(nombre(s.id)) + (s.core ? ' <span class="wm-candado" aria-hidden="true">🔒</span><span class="wm-oculto">' + e(t('editorModos.candado')) + '</span>' : '') + '</span><span class="wm-quien">' + e(t('editorModos.quien.' + s.who)) + '</span>' + estado(s) + linea);
  };
  // las filas de la columna: «Aprobar el plan» es la parada de la caja «El plan», debajo de sus dos tarjetas
  var orden = m.steps.map(function (s) { return s.id; });
  var fila = {}; orden.forEach(function (id, i) { fila[id] = i + 1; });
  var cuerpo = [];
  Object.keys(o.loops).forEach(function (id, i) {
    var s = porId[id];
    if (!s || !s.rounds) return;
    cuerpo.push('<div class="wm-vuelta c' + (id === 'reviewers' ? 1 : 2) + '" style="grid-row:' + fila[o.loops[id]] + '/' + (fila[id] + 1) + '"><span>' + e(vueltaTexto(s)) + '</span></div>');
  });
  var ap = porId['approve-plan'];
  var paradaSumada = ap && !ap.on && sumado('human-plan').length;
  var parada = ap ? card(ap, 'wm-parada' + (ap.on ? '' : ' apagada') + (paradaSumada ? ' sumada' : '') + (o.open === ap.id ? ' abierta' : ''), fila[ap.id], icono(ap.who) + '<span class="wm-nom">' + e(nombre(ap.id)) + '</span>'
    + (ap.on ? '<span class="wm-quien">' + e(t(ap.checks.some(function (c) { return c.id === 'by_person' && c.state !== 'si'; }) ? 'editorModos.paradaRevision' : 'editorModos.parada')) + '</span>'
      : '<span class="wm-quien">' + e(t('editorModos.quien.' + ap.who)) + '</span>' + estado(ap))) : '';
  if (porId.plan && ap) cuerpo.push('<div class="wm-caja" style="grid-row:' + fila.plan + '/' + (fila[ap.id] + 1) + '"><span>' + e(t('editorModos.elPlan')) + '</span></div>');
  m.steps.forEach(function (s) {
    if (s.id === 'approve-plan') { cuerpo.push(parada); return; }
    cuerpo.push(tarjeta(s, fila[s.id], s.id === 'plan' || s.id === 'plan-review' ? ' en-caja' + (s.id === 'plan' ? ' primera' : '') : ''));
  });
  var dibujo = '<div class="wm-dibujo' + (o.editable ? ' editing' : '') + '" role="group" aria-label="' + e(t('editorModos.dibujoDe', { modo: m.name })) + '">' + cuerpo.join('') + '</div>';

  // al costado: lo que mande `o.side`, la ficha del paso abierto o los datos del modo
  var lado;
  var abierto = o.open && porId[o.open];
  if (o.side) lado = o.side;
  else if (abierto) {
    var s = abierto;
    var filas = [];
    // «Aprobar el plan» dice quién lo aprueba en este modo; los demás, qué hace el paso
    var porPersona = s.checks.filter(function (c) { return c.id === 'by_person'; })[0];
    var objetivo = s.id === 'approve-plan' ? t(porPersona && porPersona.state !== 'si' ? 'editorModos.apruebaRevision' : 'editorModos.apruebaPersona') : t('paso.' + s.id + '.objetivo');
    if (objetivo !== 'paso.' + s.id + '.objetivo') filas.push('<p>' + e(objetivo) + '</p>');
    filas.push('<p><b>' + e(t('editorModos.loHace')) + '</b> ' + e(t('editorModos.quien.' + s.who)) + '</p>');
    filas.push('<p>' + (s.core ? '🔒 ' + e(t('editorModos.candado')) : e(s.on ? t('editorModos.prendido') : t('editorModos.noLoHaceFicha'))) + '</p>');
    if (o.editable) filas.push(o.fields(m, s, o));
    else {
      if (vueltaTexto(s)) filas.push('<p>↺ ' + e(vueltaTexto(s)) + '</p>');
      if (s.level) filas.push('<p><b>' + e(t('editorModos.nivel')) + '</b> ' + e(t('pantalla.nivel.' + s.level)) + ' · <b>' + e(t('editorModos.esfuerzo')) + '</b> ' + e(t('editorModos.esfuerzo.' + s.effort)) + '</p>');
    }
    if (s.unavailable) filas.push('<p class="wm-nota">' + e(s.unavailable) + '</p>');
    if (!o.editable && s.checks.length) {
      filas.push('<h3>' + e(t('editorModos.casillas')) + '</h3><ul class="wm-casillas">' + s.checks.map(function (c) {
        var clave = 'editorModos.casilla.' + c.id;
        var texto = t(clave) === clave ? c.name : t(clave);
        var marca = c.state === 'si' ? '✓' : '—';
        var cola = c.state === 'no-aplica' ? ' · ' + t('editorModos.sinHistoria') : (c.id === 'ci_fix' ? ' ' + t('editorModos.todaviaNo') : '');
        return '<li class="' + e(c.state) + '"><span aria-hidden="true">' + marca + '</span> ' + e(texto + cola) + '<span class="wm-oculto"> ' + e(t(c.state === 'si' ? 'editorModos.si' : 'editorModos.no')) + '</span></li>';
      }).join('') + '</ul>');
    }
    var acciones = function (lista, clave) { return lista.map(function (a) { return '<li>' + e(t(clave, { nombre: a.name })) + '</li>'; }).join(''); };
    var acc = s.on ? acciones(s.before, 'editorModos.antes') + acciones(s.after, 'editorModos.despues') : '';
    if (acc) filas.push('<h3>' + e(t('editorModos.acciones')) + '</h3><ul class="wm-casillas">' + acc + '</ul>');
    var reglas = sumado(s.id === 'approve-plan' ? 'human-plan' : s.id);
    if (!s.on && reglas.length) filas.push('<p class="wm-nota">' + e(t('editorModos.aVeces', { regla: reglas.join(', ') })) + '</p>');
    lado = '<section class="wm-lado card" id="wm-ficha" aria-labelledby="wm-ficha-titulo"><div class="wm-ficha-cab"><h2 id="wm-ficha-titulo">' + e(nombre(s.id)) + '</h2><a class="btn" href="' + e(href(null)) + '" data-cerrar="' + e(s.id) + '">' + e(t('editorModos.cerrar')) + '</a></div>' + filas.join('') + '</section>';
  } else {
    // lo que no trae, y aparte lo que suman las reglas si toca algo delicado: igual que dicen las tarjetas
    var lista = function (ids, y) { var n = ids.map(nombre); return n.length > 1 ? n.slice(0, -1).join(', ') + ' ' + y + ' ' + n[n.length - 1] : n[0]; };
    var lasSuma = function (id) { return sumado(id === 'approve-plan' ? 'human-plan' : id).length > 0; };
    var apagados = m.steps.filter(function (x) { return !x.on; }).map(function (x) { return x.id; });
    var noTrae = apagados.filter(function (id) { return !lasSuma(id); });
    var suma = apagados.filter(lasSuma);
    var faltan = [].concat(noTrae.length ? [t('editorModos.noTrae', { pasos: lista(noTrae, t('editorModos.ni')) })] : [], suma.length ? [t('editorModos.suma', { pasos: lista(suma, t('editorModos.y')) })] : []).join('; ');
    var precio = [].concat(m.priority ? [t('editorModos.pasaPrimero')] : [], [t('editorModos.nPasos', { n: m.steps.filter(function (x) { return x.on; }).length })], faltan ? [faltan] : []).join(' · ');
    lado = '<section class="wm-lado card" aria-labelledby="wm-modo-titulo"><h2 id="wm-modo-titulo">' + e(m.name) + '</h2>'
      + (o.editable ? o.fields(m, null, o) : m.purpose ? '<p class="wm-nota">' + e(m.purpose) + '</p>' : '')
      + (m.default ? '<p>' + e(t('editorModos.esPredeterminado')) + '</p>' : '')
      + '<p class="wm-precio">' + e(precio) + '</p><p class="wm-nota">' + e(t(o.editable ? 'editorModos.tocaParaCambiar' : o.fixed ? 'editorModos.noSeEdita' : 'editorModos.tocaUnaTarjeta')) + '</p></section>';
  }
  return '<div class="wm-cuerpo">' + dibujo + lado + '</div>';
}

/** Las pestañas de los modos, con el predeterminado marcado y, en edición, los que cambiaste (`o.touched`). */
function drawTabs(list, selected, o) {
  var e = esc;
  return list.map(function (m) {
    return '<a href="' + o.base + '?modo=' + encodeURIComponent(m.key) + '" data-modo="' + e(m.key) + '"' + (m.key === selected ? ' aria-current="page"' : '') + '>' + e(m.name)
      + (m.default ? ' <span class="ct-chip">' + e(o.t('editorModos.predeterminado')) + '</span>' : '')
      + (o.touched && o.touched[m.key] ? ' <span class="ct-chip wm-touched">' + e(o.t('editorModos.cambiado')) + '</span>' : '') + '</a>';
  }).join('');
}

/** Los campos del costado en edición: los del paso `s` o, sin él, los del modo. */
function drawFields(m, s, o) {
  var t = o.t;
  var e = esc;
  var note = function (text) { return text ? '<small>' + e(text) + '</small>' : ''; };
  var tick = function (attrs, on, off, text, why) { return '<label class="wm-tick"><input ' + attrs + (on ? ' checked' : '') + (off ? ' disabled' : '') + '><span>' + e(text) + note(why) + '</span></label>'; };
  var pick = function (field, label, value, options, why) {
    return '<p class="wm-field"><label for="wm-' + field + '">' + e(label) + '</label><select id="wm-' + field + '" data-field="' + field + '">' + options.map(function (x) {
      return '<option value="' + e(x[0]) + '"' + (x[0] === value ? ' selected' : '') + (x[2] ? ' disabled' : '') + '>' + e(x[1] + (x[2] ? ' (' + t('editorModos.pasaElTope') + ')' : '')) + '</option>';
    }).join('') + '</select>' + note(why) + '</p>';
  };
  // los valores de una lista ordenada: los que pasan el tope de la organización se ven y no se eligen
  var upTo = function (values, cap, prefix) { return values.map(function (v, i) { return [v, t(prefix + v), Boolean(cap) && i > values.indexOf(cap)]; }); };
  if (!s) {
    return '<p class="wm-field"><label for="wm-name">' + e(t('editorModos.nombre')) + '</label><input id="wm-name" data-field="name" maxlength="40" autocomplete="off" value="' + e(m.name) + '"></p>'
      + '<p class="wm-field"><label for="wm-purpose">' + e(t('editorModos.paraQue')) + '</label><textarea id="wm-purpose" data-field="purpose" maxlength="160" rows="3">' + e(m.purpose) + '</textarea>' + note(t('editorModos.paraQueAyuda')) + '</p>'
      + tick('type="checkbox" data-field="priority"', m.priority, false, t('editorModos.pasaPrimeroCampo'), '');
  }
  if (!s.on) return '';
  var label = function (id) { return t('editorModos.casilla.' + id); };
  var out = '';
  if (s.id === 'approve-plan') {
    var person = s.checks.every(function (c) { return c.state === 'si'; });
    var reviewed = m.steps.some(function (x) { return x.id === 'plan-review' && x.on; });
    out = '<fieldset><legend>' + e(t('editorModos.quienAprueba')) + '</legend>' + tick('type="radio" name="wm-approver" data-check="by_person" value="si"', person, false, t('editorModos.aprueba.persona'), '')
      + tick('type="radio" name="wm-approver" data-check="by_person" value="no"', !person, person && !reviewed, t('editorModos.aprueba.revision'), reviewed ? '' : t('editorModos.falta', { que: t('paso.plan-review') }))
      + note(t('editorModos.siemprePersona')) + '</fieldset>';
  } else if (s.checks.length) {
    out = '<fieldset><legend>' + e(t(s.id === 'plan-review' ? 'editorModos.queMira' : 'editorModos.casillas')) + '</legend>' + s.checks.map(function (c) {
      var needs = c.needsCheck && s.checks.some(function (x) { return x.id === c.needsCheck && x.state !== 'si'; });
      var why = c.state === 'no-aplica' ? t('editorModos.sinHistoria') : needs ? t('editorModos.falta', { que: label(c.needsCheck) }) : '';
      return tick('type="checkbox" data-check="' + e(c.id) + '"', c.state === 'si', Boolean(why), label(c.id) + (c.id === 'ci_fix' ? ' ' + t('editorModos.todaviaNo') : ''), why);
    }).join('') + '</fieldset>';
  }
  if (s.asks.rounds) out += pick('rounds', t('editorModos.vueltasCampo'), s.asks.rounds, [1, 2, 3, 4, 5, 6].map(function (n) { return [n, String(n), false]; }), '');
  if (s.asks.level) out += pick('level', t('editorModos.modelo'), s.asks.level, upTo(o.levels, o.cap.level, 'pantalla.nivel.'), s.asks.level === 'max' ? t('editorModos.maximoAyuda') : '');
  if (s.asks.effort) out += pick('effort', t('editorModos.esfuerzoCampo'), s.asks.effort, upTo(o.efforts, o.cap.effort, 'editorModos.esfuerzo.'), s.asks.effort === 'max' ? t('editorModos.esfuerzoMaximoAyuda') : '');
  return out;
}

/** Lo que dejó «Revisar» o «Enviar», para el costado: qué cambia en palabras, qué no deja enviar y los botones. */
function drawReview(r, t) {
  var e = esc;
  var list = function (items) { return '<ul>' + items.map(function (x) { return '<li>' + e(x) + '</li>'; }).join('') + '</ul>'; };
  var button = function (action, key, main) { return '<button type="button" class="btn' + (main ? ' prim' : '') + '" data-action="' + action + '">' + e(t(key)) + '</button>'; };
  var removes = r.lines.slice(0, r.removes);
  var others = r.lines.slice(r.removes);
  var ready = r.texto && r.lines.length > 0;
  return '<section class="wm-lado card" aria-labelledby="wm-changes"><h2 id="wm-changes" tabindex="-1">' + e(t('editorModos.queCambia')) + '</h2>'
    + (r.message ? '<p class="wm-bad">' + e(r.message) + '</p>' : '')
    + (r.problems.length ? '<h3>' + e(t('editorModos.noSePuede')) + '</h3>' + list(r.problems) : '')
    + (removes.length ? '<div class="wm-removes"><h3>' + e(t(removes.length > 1 ? 'editorModos.seSacan' : 'editorModos.seSaca')) + '</h3>' + list(removes) + '</div>' : '')
    + (others.length ? (removes.length ? '<h3>' + e(t('editorModos.ademas')) + '</h3>' : '') + list(others) : '')
    + r.conflicts.map(function (c) { return '<div class="wm-clash"><b>' + e(c.what) + '</b><p>' + e(t('editorModos.loTuyo', { valor: c.mine })) + '</p><p>' + e(t('editorModos.loDeAhora', { valor: c.theirs })) + '</p></div>'; }).join('')
    + (r.texto && !r.lines.length ? '<p>' + e(t('editorModos.nadaCambia')) + '</p>' : '')
    + r.notes.map(function (x) { return '<p class="wm-nota">' + e(x) + '</p>'; }).join('')
    + (ready ? '<p class="wm-nota">' + e(r.can ? t(r.alone ? 'editorModos.seAplicaSolo' : 'editorModos.abreUnPedido') : t('editorModos.noSeEnvia', { motivo: r.why || '' })) + '</p>' : '')
    + '<div class="wm-buttons">' + (ready && r.can ? button('send', 'editorModos.enviar', true) : '')
    + (r.stale ? (r.conflicts.length ? button('mine', 'editorModos.dejarLoMio', false) : '') + button('theirs', 'editorModos.dejarLoDeAhora', false) : button('back', 'editorModos.seguirEditando', false)) + '</div></section>';
}

/**
 * Prende o apaga el paso `id` del dibujo `m`: apagado, se apagan sus casillas y los pasos que lo necesitan; prendido de
 * nuevo, vuelve como estaba. Devuelve los otros pasos que cambiaron, para decirlo.
 */
function changeStep(m, id, on) {
  var also = [];
  var find = function (x) { return m.steps.filter(function (s) { return s.id === x; })[0]; };
  var turn = function (s, value) {
    if (s.core || s.on === value) return;
    s.on = value;
    if (value) s.checks.forEach(function (c, i) { if (c.state !== 'no-aplica') c.state = s.kept ? s.kept[i] : s.whenOn.indexOf(c.id) >= 0 ? 'si' : 'no'; });
    else {
      s.kept = s.checks.map(function (c) { return c.state; });
      s.checks.forEach(function (c) { if (c.state === 'si') c.state = 'no'; });
      s.fell = m.steps.filter(function (x) { return x.needs === s.id && x.on; }).map(function (x) { return x.id; });
    }
    (s.fell || []).forEach(function (x) { also.push(x); turn(find(x), value); });
  };
  turn(find(id), on);
  return also;
}

/** Prende o apaga una casilla del paso `s` y apaga las que la necesitan; devuelve esas otras. */
function changeCheck(s, id, on) {
  var also = [];
  s.checks.forEach(function (c) {
    if (c.id === id) c.state = on ? 'si' : 'no';
    else if (!on && c.needsCheck === id && c.state === 'si') { c.state = 'no'; also.push(c.id); }
  });
  return also;
}

/** Vuelve a calcular lo que el dibujo saca de los pasos prendidos: sus vueltas, su nivel, su esfuerzo y lo que suman las reglas. */
function settle(m) {
  var on = {};
  m.steps.forEach(function (s) { on[s.id] = s.on; ['rounds', 'level', 'effort'].forEach(function (k) { s[k] = s.on ? s.asks[k] : null; }); });
  var lacks = function (add) { return add === 'human-plan' ? on['plan-review'] && !on['approve-plan'] : !on[add]; };
  m.rises = m.rules.map(function (r) { return { name: r.name, adds: r.adds.filter(lacks) }; }).filter(function (r) { return r.adds.length; });
}

/** Lo que cambió del modo entre lo que se leyó (`first`) y lo que se ve (`now`), para mandar; null si nada. */
function changesOf(first, now) {
  var out = {};
  var steps = {};
  var plain = function (s) { return (s || '').trim(); };
  if (plain(now.name) !== plain(first.name)) out.name = plain(now.name);
  if (plain(now.purpose) !== plain(first.purpose)) out.purpose = plain(now.purpose);
  if (now.priority !== first.priority) out.priority = now.priority;
  now.steps.forEach(function (s, i) {
    var was = first.steps[i];
    var step = {};
    if (s.on !== was.on) step.on = s.on;
    if (s.on) {
      [['rounds', 'max_rounds'], ['level', 'level'], ['effort', 'effort']].forEach(function (k) { if (s.asks[k[0]] !== was.asks[k[0]]) step[k[1]] = s.asks[k[0]]; });
      // un paso recién prendido manda todas sus casillas: tienen que quedar como se ven
      s.checks.forEach(function (c, j) { if (c.state !== 'no-aplica' && (!was.on || c.state !== was.checks[j].state)) { step.checks = step.checks || {}; step.checks[c.id] = c.state === 'si'; } });
    }
    if (Object.keys(step).length) steps[s.id] = step;
  });
  if (Object.keys(steps).length) out.steps = steps;
  return Object.keys(out).length ? out : null;
}

/** Por qué el modo no se puede enviar como está: un plan que nadie miraría o un nombre que no sirve. */
function issuesOf(m, list, t) {
  var out = [];
  var by = {};
  m.steps.forEach(function (s) { by[s.id] = s; });
  var none = function (s) { return !s.checks.some(function (c) { return c.state === 'si'; }); };
  var plain = function (name) { return name.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase(); };
  if (by['plan-review'].on && none(by['plan-review'])) out.push(t('editorModos.problema.sinMirada', { modo: m.name, paso: t('paso.plan-review') }));
  // la revisión del plan se lanza al aprobarlo: sin ese paso no corre
  if (by['plan-review'].on && !by['approve-plan'].on) out.push(t('editorModos.problema.sinAprobar', { modo: m.name, paso: t('paso.plan-review'), otro: t('paso.approve-plan') }));
  if (by['approve-plan'].on && !by['plan-review'].on && none(by['approve-plan'])) out.push(t('editorModos.problema.sinNadie', { modo: m.name, paso: t('paso.plan-review') }));
  if (!m.name.trim()) out.push(t('editorModos.problema.sinNombre'));
  else if (list.some(function (x) { return x.key !== m.key && plain(x.name) === plain(m.name); })) out.push(t('editorModos.problema.nombreRepetido', { modo: m.name.trim() }));
  return out;
}

/** El cuerpo de la página: los modos arriba, el dibujo, el costado y lo que rige siempre. Con `canEdit`, «Editar» y su barra. */
function renderPage(modos, { idioma, modo = null, paso = null, live = HIW().LIVE, perfil = null, canEdit = false }) {
  const T = (k, v) => TX.t(idioma, k, v);
  const t = (k, v) => (TX.TEXTOS[k] ? T(k, v) : k);
  if (!live) return `<section class="card wm-aviso"><p>${esc(T('editorModos.apagados'))}</p><p><a href="/como-trabaja">${esc(T('editorModos.volver'))}</a></p></section>`;
  const lista = modos.list.map(vistaDe);
  const elegido = lista.find((m) => m.key === modo) || lista[0];
  const abierto = elegido.steps.some((s) => s.id === paso) ? paso : null;
  const pestanas = `<nav class="wm-modos" aria-label="${esc(T('editorModos.modos'))}">${drawTabs(lista, elegido.key, { t, base: BASE })}</nav>`;
  // «Editar» y la barra los muestra el guion: sin él no harían nada
  const button = (id, key, main) => `<button type="button" class="btn${main ? ' prim' : ''}" id="${id}">${esc(T(key))}</button>`;
  const editButton = canEdit ? `<div class="wm-edit" hidden>${button('wm-edit', 'editorModos.editar', true)}</div>` : '';
  const editBar = canEdit ? `<div class="wm-bar" id="wm-bar" hidden><div><p id="wm-status"></p><p id="wm-said" role="status"></p></div><div class="wm-buttons" id="wm-actions">${button('wm-review', 'editorModos.revisar', true)}${button('wm-discard', 'editorModos.descartar')}${button('wm-stop', 'editorModos.terminar')}</div></div>` : '';
  const avisos = [
    ...(perfil ? [`<p class="ct-error">${esc(perfil)}</p>`] : []),
    ...modos.broken.map((b) => `<p class="ct-error">${esc(T('editorModos.roto', { modo: b.key, motivo: b.reason }))}</p>`),
    // un problema de modo roto que no se pudo leer como tal se dice igual, tal cual
    ...modos.problems.filter((p) => !modos.broken.some((b) => p.startsWith(`modo «${b.key}» no se usa`))).map((p) => `<p class="ct-error">${esc(p)}</p>`),
    ...(modos.rulesError ? [`<p class="ct-error">${esc(T('modos.reglasIlegibles', { motivo: modos.rulesError }))}</p>`] : []),
  ].join('');
  const archivados = modos.archived.length ? `<details class="wm-archivados"><summary>${esc(T('editorModos.archivados', { n: modos.archived.length }))}</summary><ul>${modos.archived.map((a) => `<li>${esc(a.name)}</li>`).join('')}</ul></details>` : '';
  const datos = JSON.stringify({ modos: lista, elegido: elegido.key, abierto }).replace(/</g, '\\u003c');
  return `${SIMBOLOS}<div class="wm" data-base="${BASE}"><div class="wm-head">${pestanas}${editButton}</div>${archivados}${avisos}<div id="wm-vista">${drawMode(elegido, { t, open: abierto, loops: VUELTAS, base: BASE, editable: false })}</div>${editBar}`
    + `<p class="wm-siempre">🔒 <b>${esc(T('editorModos.siempre'))}</b> ${esc(T('editorModos.siempreQue'))}</p><p class="ct-fuente"><a href="/como-trabaja">${esc(T('editorModos.volver'))}</a></p></div>`
    + `<script type="application/json" id="wm-datos">${datos}</script>`;
}

// los iconos de quién hace cada paso, los de la maqueta aprobada
const SIMBOLOS = '<svg width="0" height="0" style="position:absolute" aria-hidden="true">'
  + '<symbol id="wm-maquina" viewBox="0 0 22 22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M6 6h10v10H6zM9 2.5v3.5M13 2.5v3.5M9 16v3.5M13 16v3.5M2.5 9H6M2.5 13H6M16 9h3.5M16 13h3.5"/></symbol>'
  + '<symbol id="wm-sesion" viewBox="0 0 22 22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4.5h16v13H3zM6.5 8.5l3 2.5-3 2.5M12 14h3.5"/></symbol>'
  + '<symbol id="wm-agente" viewBox="0 0 22 22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="9.5" cy="9.5" r="6.2"/><path d="M14.2 14.2l4.6 4.6M6.9 9.6l1.9 1.9 3.3-3.6"/></symbol>'
  + '<symbol id="wm-persona" viewBox="0 0 22 22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="7.2" r="3.7"/><path d="M3.8 19c.6-3.7 3.5-5.3 7.2-5.3s6.6 1.6 7.2 5.3"/></symbol></svg>';

/** Los textos que usa el guion: los de la página y los nombres de los pasos y de los niveles. */
function textosDelGuion(idioma) {
  const claves = Object.keys(TX.TEXTOS).filter((k) => k.startsWith('editorModos.') || k.startsWith('paso.') || k.startsWith('pantalla.nivel.'));
  return Object.fromEntries(claves.map((k) => [k, TX.t(idioma, k)]));
}

/**
 * El guion del navegador, con la misma `drawMode`: elegir un modo, abrir o cerrar una ficha sin recargar y, con «Editar»,
 * cambiar los modos. `TXT` son los textos; `LOOPS`, dónde arranca cada vuelta; `window`, la ventana de la página;
 * `trabajando`, el ayudante de los botones que le piden algo al sitio (busy.js).
 */
function runPage(TXT, LOOPS, window, trabajando) {
  var document = window.document;
  function t(k, v) { var s = Object.prototype.hasOwnProperty.call(TXT, k) ? TXT[k] : k; return s.replace(/\{([A-Za-z][A-Za-z0-9_]*)\}/g, function (m, n) { return v && Object.prototype.hasOwnProperty.call(v, n) ? String(v[n]) : m; }); }
  var raiz = document.querySelector('.wm'); var datosEl = document.getElementById('wm-datos'); var vista = document.getElementById('wm-vista');
  if (!raiz || !datosEl || !vista) return;
  var D = JSON.parse(datosEl.textContent); var base = raiz.getAttribute('data-base');
  var estado = { modo: D.elegido, abierto: D.abierto };
  // la edición abierta: los modos como se leyeron (`first`), el archivo de esa lectura y la revisión a la vista
  var E = null;
  var byId = function (id) { return document.getElementById(id); };
  var copy = function (v) { return JSON.parse(JSON.stringify(v)); };
  function modo() { for (var i = 0; i < D.modos.length; i++) if (D.modos[i].key === estado.modo) return D.modos[i]; return D.modos[0]; }
  function edits() {
    var out = {};
    if (E) D.modos.forEach(function (m) { var c = E.first[m.key] && changesOf(E.first[m.key], m); if (c) out[m.key] = c; });
    return out;
  }
  function tabs() { raiz.querySelector('.wm-modos').innerHTML = drawTabs(D.modos, modo().key, { t: t, base: base, touched: edits() }); }
  function pintar(foco) {
    var m = modo();
    var reviewed = D.modos.filter(function (x) { return x.steps.some(function (s) { return s.id === 'reviewers' && s.on; }); });
    vista.innerHTML = drawMode(m, { t: t, open: estado.abierto, loops: LOOPS, base: base, editable: Boolean(E && m.canEdit), fixed: Boolean(E && !m.canEdit), fields: drawFields,
      levels: E && E.levels, efforts: E && E.efforts, cap: E && E.cap, lastReviewers: reviewed.length < 2, side: E && E.review ? drawReview(E.review, t) : null });
    window.history.replaceState(null, '', base + '?modo=' + encodeURIComponent(estado.modo) + (estado.abierto ? '&paso=' + encodeURIComponent(estado.abierto) : ''));
    tabs(); bar();
    var f = foco && vista.querySelector(foco); if (f) f.focus();
  }

  /** La barra de abajo: qué modos cambiaste, qué falta para poder enviarlos y los botones. */
  function bar() {
    if (!byId('wm-bar')) return;
    var touched = edits();
    var changed = D.modos.filter(function (m) { return touched[m.key]; });
    var issues = [].concat.apply([], changed.map(function (m) { return issuesOf(m, D.modos, t); }));
    var waiting = Boolean(E && E.busy);
    byId('wm-bar').hidden = !E && !byId('wm-said').textContent;
    byId('wm-actions').hidden = !E;
    byId('wm-status').className = issues.length ? 'wm-bad' : '';
    byId('wm-status').textContent = !E ? '' : issues.length ? issues.join(' ') : changed.length ? t('editorModos.cambiaste', { modos: changed.map(function (m) { return m.name; }).join(', ') }) : t('editorModos.sinCambios');
    byId('wm-review').disabled = waiting || !changed.length || issues.length > 0;
    // con «Qué cambia» abierto, lo que sigue está ahí
    byId('wm-review').hidden = Boolean(E && E.review);
    byId('wm-discard').disabled = waiting; byId('wm-discard').hidden = !changed.length;
    byId('wm-stop').disabled = waiting; byId('wm-stop').hidden = changed.length > 0;
    raiz.querySelector('.wm-edit').hidden = Boolean(E);
  }
  function say(text, link) {
    var p = byId('wm-said');
    p.textContent = text || '';
    if (link && /^https?:\/\//.test(link)) { var a = document.createElement('a'); a.href = link; a.textContent = t('editorModos.verElPedido'); p.appendChild(document.createTextNode(' ')); p.appendChild(a); }
    bar();
  }
  // mientras se espera al sitio no se toca nada: lo que se cambie no entraría en lo que ya salió
  function wait() { E.busy = true; say(''); vista.querySelectorAll('button, input, select, textarea').forEach(function (x) { x.disabled = true; }); }

  function call(where, body) {
    var o = { headers: { Accept: 'application/json' } };
    var token = document.querySelector('meta[name="site-token"]');
    if (body) { o.method = 'POST'; o.headers['Content-Type'] = 'application/json'; o.headers['X-Site-Token'] = token ? token.getAttribute('content') : ''; o.body = JSON.stringify(body); }
    var noAnswer = function () { return { ok: false, lost: true, message: t('editorModos.sinRespuesta') }; };
    return fetch('/api/config' + where, o).then(function (r) {
      return r.json().catch(function () { return r.status === 401 || r.status === 403 ? { ok: false, message: t('editorModos.sinSesion') } : noAnswer(); });
    }, noAnswer);
  }

  // los modos como estaban al abrir la edición
  function undo() { D.modos = D.modos.map(function (m) { return E.first[m.key] ? copy(E.first[m.key]) : m; }); }
  /** Abre la edición sobre lo que Configuración lee ahora; con `again`, le pide que lo vuelva a leer. */
  function openEdit(again) {
    byId('wm-edit').disabled = true;
    say('');
    return call(again ? '?releer=1' : '').then(function (r) {
      byId('wm-edit').disabled = false;
      var section = (r.secciones || []).filter(function (x) { return x.id === 'modos'; })[0];
      var problem = section && section.problems && section.problems[0];
      if (!section || !section.extras || section.soloLectura || problem) {
        if (E) undo();
        E = null; pintar(null);
        return say((section && section.motivo) || (problem && problem.message) || r.message || t('editorModos.sinRespuesta'));
      }
      var send = (r.proponer && r.proponer.perfil) || {};
      var first = {};
      section.extras.modos.forEach(function (m) { if (m.canEdit) first[m.key] = copy(m); });
      E = { first: first, texto: section.texto, oid: section.oid, levels: section.extras.levels, efforts: section.extras.efforts, cap: section.extras.cap,
        review: null, busy: false, send: (send.porArchivo && send.porArchivo[section.archivo]) || send };
      D.modos = section.extras.modos;
      estado.modo = modo().key;
      say(''); pintar(null);
      raiz.querySelector('[aria-current="page"]').focus();
    });
  }
  function closeEdit() { E = null; pintar(null); byId('wm-edit').focus(); }
  function touchedNow(foco, also, key) {
    settle(modo());
    pintar(foco);
    say(also.length ? t(key, { cuales: also.join(', ') }) : '');
  }

  /** Lo que contestó Configuración, para el costado. Cada revisión lleva su marca: repetir el envío no abre dos pedidos. */
  function reviewOf(r) {
    var bytes = new Uint8Array(16); crypto.getRandomValues(bytes);
    var problems = (r.problems || []).map(function (p) { return (p.path && p.path !== 'work_modes' ? p.path + ': ' : '') + p.message; });
    return { texto: r.texto || null, lines: r.resumen || [], removes: r.saca || 0, message: problems.length ? '' : r.message || (r.ok ? '' : t('editorModos.sinRespuesta')), problems: problems,
      notes: [r.advertencia, r.aviso].filter(Boolean), conflicts: (r.conflictos || []).map(function (c) { return c.dicho; }), stale: r.codigo === 'se_pisan' || r.codigo === 'no_valida',
      can: E.send.habilitado === true, why: E.send.motivo, alone: E.send.aplicaSolo === true,
      marca: Array.prototype.map.call(bytes, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('') };
  }
  function show(r) { E.busy = false; E.review = reviewOf(r); say(''); pintar('#wm-changes'); }
  function review() {
    wait();
    return call('/revisar', { seccion: 'modos', borrador: { edits: edits() }, oid: E.oid, base: E.texto || '' }).then(show);
  }
  function send() {
    var marca = E.review.marca;
    wait();
    return call('/proponer', { seccion: 'modos', texto: E.review.texto, oid: E.oid, base: E.texto || '', marca: marca }).then(function (r) {
      if (!r.lost) return r;
      // sin respuesta, puede haber llegado igual: se pregunta por la marca antes de decir que no salió
      return call('/propuesta?seccion=modos&marca=' + marca).then(function (h) { return h.estado === 'abierto' || h.estado === 'aplicado' ? { ok: true, message: t('editorModos.llego'), enlace: h.enlace } : r; });
    }).then(function (r) {
      // enviado: se vuelve a ver lo que tiene el repo, porque un pedido abierto todavía no entró. Si esa lectura falla, el
      // envío ya salió: se dice eso, y no que se pruebe de nuevo
      if (r.ok) {
        undo(); E = null;
        return openEdit(false).catch(function () { byId('wm-edit').disabled = false; pintar(null); }).then(function () { if (E) closeEdit(); say(r.message, r.enlace); });
      }
      if (r.seccion) { E.texto = r.seccion.texto; E.oid = r.seccion.oid; return show(r); }
      E.busy = false; pintar('[data-action="send"]');
      return say(r.message, r.enlace);
    });
  }

  function press(b) {
    if (b.id === 'wm-edit') return openEdit(false);
    if (!E || E.busy) return null;
    var step = b.getAttribute('data-switch'); var action = b.getAttribute('data-action') || b.id;
    if (step) {
      var on = b.getAttribute('aria-checked') !== 'true';
      E.review = null;
      return touchedNow('[data-switch="' + step + '"]', changeStep(modo(), step, on).map(function (id) { return t('paso.' + id); }), on ? 'editorModos.tambienPrendio' : 'editorModos.tambienApago');
    }
    if (action === 'wm-review' || action === 'mine') return review();
    if (action === 'send') return send();
    if (action === 'theirs') return openEdit(true);
    if (action === 'wm-stop') { say(''); return closeEdit(); }
    if (action === 'back') { E.review = null; pintar(null); return byId('wm-review').focus(); }
    if (action === 'wm-discard') {
      undo(); E.review = null; pintar(null); say(t('editorModos.descartado')); return byId('wm-stop').focus();
    }
    return null;
  }
  // los botones que esperan al sitio, con lo que dicen mientras tanto
  var WAITS = { 'wm-edit': 'editorModos.abriendo', theirs: 'editorModos.abriendo', 'wm-review': 'editorModos.revisando', mine: 'editorModos.revisando', send: 'editorModos.enviando' };
  // si algo falla a mitad de una espera, la página vuelve a quedar en uso y lo dice; repetir un envío no abre dos pedidos
  function failed() { if (E) { E.busy = false; E.review = null; } byId('wm-edit').disabled = false; pintar(null); say(t('editorModos.sinRespuesta')); }
  raiz.addEventListener('click', function (ev) {
    var b = ev.target.closest && ev.target.closest('button');
    var waits = b && WAITS[b.getAttribute('data-action') || b.id];
    if (waits) { trabajando(b, t(waits), function () { return Promise.resolve().then(function () { return press(b); }).catch(failed); }, { muestraSuError: true }); return; }
    if (b) { press(b); return; }
    var a = ev.target.closest && ev.target.closest('a'); if (!a || ev.metaKey || ev.ctrlKey || ev.shiftKey) return;
    if (!a.hasAttribute('data-modo') && !a.hasAttribute('data-cerrar') && !a.hasAttribute('data-paso')) return;
    ev.preventDefault();
    if (E && E.busy) return;
    if (E) E.review = null;
    if (a.hasAttribute('data-modo')) { estado = { modo: a.getAttribute('data-modo'), abierto: null }; pintar(null); raiz.querySelector('[aria-current="page"]').focus(); return; }
    if (a.hasAttribute('data-cerrar')) { var era = estado.abierto; estado.abierto = null; pintar('[data-paso="' + era + '"]'); return; }
    estado.abierto = a.getAttribute('data-paso'); pintar('[data-cerrar]');
  });
  raiz.addEventListener('change', function (ev) {
    var x = ev.target; var field = x.getAttribute('data-field'); var check = x.getAttribute('data-check');
    if (!E || E.busy || (!field && !check) || field === 'name' || field === 'purpose') return;
    var s = modo().steps.filter(function (y) { return y.id === estado.abierto; })[0];
    var also = [];
    if (check) also = changeCheck(s, check, x.type === 'radio' ? x.value === 'si' : x.checked);
    else if (field === 'priority') modo().priority = x.checked;
    else s.asks[field] = field === 'rounds' ? Number(x.value) : x.value;
    touchedNow(check ? '[data-check="' + check + '"]' + (x.type === 'radio' ? '[value="' + x.value + '"]' : '') : '[data-field="' + field + '"]', also.map(function (id) { return t('editorModos.casilla.' + id); }), 'editorModos.tambienApago');
  });
  // lo escrito se toma letra por letra sin volver a dibujar el costado: el cursor queda donde estaba
  raiz.addEventListener('input', function (ev) {
    var field = ev.target.getAttribute('data-field');
    if (!E || E.busy || (field !== 'name' && field !== 'purpose')) return;
    modo()[field] = ev.target.value;
    byId('wm-modo-titulo').textContent = modo().name;
    tabs(); say('');
  });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && estado.abierto && !(E && (E.busy || E.review))) { var era = estado.abierto; estado.abierto = null; pintar('[data-paso="' + era + '"]'); } });
  window.addEventListener('beforeunload', function (ev) { if (Object.keys(edits()).length) { ev.preventDefault(); ev.returnValue = ''; } });
  bar();
}

// las funciones que el guion lleva tal cual, además de `runPage`
const SHIPPED = { esc, drawMode, drawTabs, drawFields, drawReview, changeStep, changeCheck, settle, changesOf, issuesOf };

/** El guion de la página en un idioma. */
function guion(idioma) {
  const functions = Object.entries(SHIPPED).map(([name, fn]) => `var ${name} = ${fn.toString()};`).join('\n');
  const slow = JSON.stringify(TX.t(idioma, 'pantalla.sigueTrabajando'));
  return `'use strict';\n(function () {\n${functions}\n${BUSY.TRABAJANDO}\nTRABAJO.sigue = ${slow};\n(${runPage.toString()})(${JSON.stringify(textosDelGuion(idioma))}, ${JSON.stringify(VUELTAS)}, window, trabajando);\n})();\n`;
}

/** Las rutas de la página, para `rutasExtra` de crearSitio. Sólo para quien mantiene: un dev recibe 403 en las dos. */
function crearRutas({ cfg, fuentes, log = () => {}, live = HIW().LIVE }) {
  const solo = ['maintainer'];
  // el estado del perfil, con las palabras de Configuración: sin él valen los modos de fábrica, y se dice
  const perfil = (idioma) => {
    const M = (k, v) => TX.t(idioma, k, v);
    const c = typeof fuentes.clones === 'function' ? fuentes.clones() : { perfil: null };
    if (!cfg.profileRepo || !(c && c.perfil)) return { dir: null, motivo: M('config.faltaPerfil', { archivo: 'team-repos.json' }) };
    if (!c.perfil.dir) return { dir: null, motivo: c.perfil.motivo || M(c.perfil.estado === 'pendiente' ? 'config.perfilBajando' : 'config.perfilSinBajar') };
    return { dir: c.perfil.dir, motivo: null };
  };
  function pagina(ctx) {
    const idioma = views.idiomaDe(ctx);
    const p = perfil(idioma);
    let cuerpo;
    try {
      const modos = live ? HIW().buildModel({ treeDir: TREE, profileDir: p.dir, live: true }).modos : null;
      // con el archivo o la sección ilegibles se ven los de fábrica, y no hay sobre qué escribir
      const canEdit = Boolean(modos) && !p.motivo && !modos.problems.some((x) => x.startsWith('team-repos.json'));
      cuerpo = renderPage(modos, { idioma, canEdit, modo: ctx.url && ctx.url.searchParams.get('modo'), paso: ctx.url && ctx.url.searchParams.get('paso'), live, perfil: p.motivo && TX.t(idioma, 'editorModos.sinPerfil', { motivo: p.motivo }) });
    } catch (e) {
      const motivo = String((e && e.message) || e).split('\n')[0];
      log(`modos de trabajo: la página no se pudo armar (${motivo})`);
      cuerpo = `<p class="ct-error">${esc(TX.t(idioma, 'comoTrabaja.noSePudo', { motivo }))}</p>`;
    }
    const html = views.layout({ ...ctx, activa: 'comoTrabaja' }, TX.t(idioma, 'editorModos.titulo'), cuerpo, live ? TX.t(idioma, 'editorModos.lede') : null);
    // el token de doble envío de la sesión: lo piden las rutas de Configuración en cada escritura
    const token = String((ctx.sesion && ctx.sesion.tok) || '').replace(/[^A-Za-z0-9_-]/g, '');
    return live ? html.replace('</head>', `<meta name="site-token" content="${token}"><script src="/static/modos-de-trabajo.js?l=${idioma}" defer></script></head>`) : html;
  }
  return [
    { method: 'GET', path: BASE, needs: solo, handler: (ctx) => ({ status: 200, tipo: 'text/html; charset=utf-8', cuerpo: pagina(ctx) }) },
    { method: 'GET', path: '/static/modos-de-trabajo.js', needs: solo, handler: (ctx) => ({ status: 200, tipo: 'text/javascript; charset=utf-8', cuerpo: guion(['es', 'en'].includes(ctx.url && ctx.url.searchParams.get('l')) ? ctx.url.searchParams.get('l') : views.idiomaDe(ctx)) }) },
  ];
}

const isLive = () => HIW().LIVE === true;

module.exports = { crearRutas, renderPage, drawMode, vistaDe, editData, addedByRules, isLive, guion, textosDelGuion, BASE, VUELTAS, SHIPPED };
