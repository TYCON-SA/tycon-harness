'use strict';
/**
 * La página «Modos de trabajo» del sitio de la organización, para quien mantiene: cada modo dibujado como una columna de
 * tarjetas, con la ficha del paso tocado y los datos del modo al costado. Se llega desde «Cómo trabaja». Sólo lee.
 *
 * Los datos salen del lector de «Cómo trabaja» (skills/tycon-pipeline/scripts/lib/how-it-works.js, `readWorkModes`), que
 * los lee con los lectores del arnés: esta página no decide pasos ni lee el archivo del perfil por su cuenta.
 *
 * `drawMode` es la única función que dibuja: el servidor manda la página ya dibujada y el navegador recibe la misma
 * función (`.toString()`) para volver a dibujar al elegir un modo o abrir una ficha. Por eso no usa nada de afuera. Con
 * `editable: false` no pone ningún botón de cambio ni campo.
 */
const path = require('path');
const TX = require('../texts.js');
const views = require('../views.js');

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
    steps: d.steps, rises: m.rises.map((r) => ({ name: r.name, adds: r.adds })) };
}

/**
 * El modo `m` dibujado: la columna de tarjetas y, al costado, los datos del modo o la ficha del paso `o.open`. `o.t(k, v)`
 * da los textos; `o.loops` dice dónde arranca cada vuelta; `o.base` es la dirección de la página.
 */
function drawMode(m, o) {
  var t = o.t;
  var e = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var nombre = function (id) { return t('paso.' + id); };
  var porId = {}; m.steps.forEach(function (s) { porId[s.id] = s; });
  var sumado = function (id) { return m.rises.filter(function (r) { return r.adds.indexOf(id) >= 0; }).map(function (r) { return r.name; }); };
  var href = function (paso) { return o.base + '?modo=' + encodeURIComponent(m.key) + (paso ? '&paso=' + encodeURIComponent(paso) : '') + (paso ? '#wm-ficha' : ''); };
  var icono = function (quien) { return '<svg class="wm-ic q-' + e(quien) + '" aria-hidden="true" viewBox="0 0 22 22"><use href="#wm-' + e(quien) + '"/></svg>'; };
  var estado = function (s) {
    if (s.on) return '';
    return '<span class="wm-estado">' + e(sumado(s.id).length ? t('editorModos.aVecesDelicado') : t('editorModos.noLoHace')) + '</span>';
  };
  var vueltaTexto = function (s) { return s.rounds ? t('editorModos.vuelta.' + s.id, { veces: s.rounds === 1 ? t('editorModos.unaVez') : t('editorModos.nVeces', { n: s.rounds }) }) : ''; };
  var tarjeta = function (s, fila, extra) {
    var clase = 'wm-tarjeta' + (s.on ? '' : ' apagada') + (!s.on && sumado(s.id).length ? ' sumada' : '') + (o.open === s.id ? ' abierta' : '') + (extra || '');
    var linea = vueltaTexto(s) ? '<span class="wm-vuelta-linea">↺ ' + e(vueltaTexto(s)) + '</span>' : '';
    return '<a class="' + clase + '" style="grid-row:' + fila + '" href="' + e(href(s.id)) + '" data-paso="' + e(s.id) + '"' + (o.open === s.id ? ' aria-current="true"' : '') + '>'
      + icono(s.who) + '<span class="wm-nom">' + e(nombre(s.id)) + (s.core ? ' <span class="wm-candado" aria-hidden="true">🔒</span><span class="wm-oculto">' + e(t('editorModos.candado')) + '</span>' : '') + '</span><span class="wm-quien">' + e(t('editorModos.quien.' + s.who)) + '</span>' + estado(s) + linea + '</a>';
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
  var parada = ap ? '<a class="wm-parada' + (ap.on ? '' : ' apagada') + (paradaSumada ? ' sumada' : '') + (o.open === ap.id ? ' abierta' : '') + '" style="grid-row:' + fila[ap.id] + '" href="' + e(href(ap.id)) + '" data-paso="' + e(ap.id) + '"' + (o.open === ap.id ? ' aria-current="true"' : '') + '>'
    + icono(ap.who) + '<span class="wm-nom">' + e(nombre(ap.id)) + '</span>'
    + (ap.on ? '<span class="wm-quien">' + e(t(ap.checks.some(function (c) { return c.id === 'by_person' && c.state !== 'si'; }) ? 'editorModos.paradaRevision' : 'editorModos.parada')) + '</span>'
      : '<span class="wm-quien">' + e(t('editorModos.quien.' + ap.who)) + '</span><span class="wm-estado">' + e(paradaSumada ? t('editorModos.aVecesDelicado') : t('editorModos.noLoHace')) + '</span>')
    + '</a>' : '';
  if (porId.plan && ap) cuerpo.push('<div class="wm-caja" style="grid-row:' + fila.plan + '/' + (fila[ap.id] + 1) + '"><span>' + e(t('editorModos.elPlan')) + '</span></div>');
  m.steps.forEach(function (s) {
    if (s.id === 'approve-plan') { cuerpo.push(parada); return; }
    cuerpo.push(tarjeta(s, fila[s.id], s.id === 'plan' || s.id === 'plan-review' ? ' en-caja' + (s.id === 'plan' ? ' primera' : '') : ''));
  });
  var dibujo = '<div class="wm-dibujo" role="group" aria-label="' + e(t('editorModos.dibujoDe', { modo: m.name })) + '">' + cuerpo.join('') + '</div>';

  // al costado: la ficha del paso abierto o los datos del modo
  var lado;
  var abierto = o.open && porId[o.open];
  if (abierto) {
    var s = abierto;
    var filas = [];
    // «Aprobar el plan» dice quién lo aprueba en este modo; los demás, qué hace el paso
    var porPersona = s.checks.filter(function (c) { return c.id === 'by_person'; })[0];
    var objetivo = s.id === 'approve-plan' ? t(porPersona && porPersona.state !== 'si' ? 'editorModos.apruebaRevision' : 'editorModos.apruebaPersona') : t('paso.' + s.id + '.objetivo');
    if (objetivo !== 'paso.' + s.id + '.objetivo') filas.push('<p>' + e(objetivo) + '</p>');
    filas.push('<p><b>' + e(t('editorModos.loHace')) + '</b> ' + e(t('editorModos.quien.' + s.who)) + '</p>');
    filas.push('<p>' + (s.core ? '🔒 ' + e(t('editorModos.candado')) : e(s.on ? t('editorModos.prendido') : t('editorModos.noLoHaceFicha'))) + '</p>');
    if (vueltaTexto(s)) filas.push('<p>↺ ' + e(vueltaTexto(s)) + '</p>');
    if (s.level) filas.push('<p><b>' + e(t('editorModos.nivel')) + '</b> ' + e(t('pantalla.nivel.' + s.level)) + ' · <b>' + e(t('editorModos.esfuerzo')) + '</b> ' + e(t('editorModos.esfuerzo.' + s.effort)) + '</p>');
    if (s.unavailable) filas.push('<p class="wm-nota">' + e(s.unavailable) + '</p>');
    if (s.checks.length) {
      filas.push('<h3>' + e(t('editorModos.casillas')) + '</h3><ul class="wm-casillas">' + s.checks.map(function (c) {
        var clave = 'editorModos.casilla.' + c.id;
        var texto = t(clave) === clave ? c.name : t(clave);
        var marca = c.state === 'si' ? '✓' : '—';
        var cola = c.state === 'no-aplica' ? ' · ' + t('editorModos.sinHistoria') : (c.id === 'ci_fix' ? ' ' + t('editorModos.todaviaNo') : '');
        return '<li class="' + e(c.state) + '"><span aria-hidden="true">' + marca + '</span> ' + e(texto + cola) + '<span class="wm-oculto"> ' + e(t(c.state === 'si' ? 'editorModos.si' : 'editorModos.no')) + '</span></li>';
      }).join('') + '</ul>');
    }
    var acciones = function (lista, clave) { return lista.map(function (a) { return '<li>' + e(t(clave, { nombre: a.name })) + '</li>'; }).join(''); };
    var acc = acciones(s.before, 'editorModos.antes') + acciones(s.after, 'editorModos.despues');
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
      + (m.purpose ? '<p class="wm-nota">' + e(m.purpose) + '</p>' : '')
      + '<p>' + e(t('editorModos.historia.' + m.story)) + (m.default ? ' ' + e(t('editorModos.esPredeterminado')) : '') + '</p>'
      + '<p class="wm-precio">' + e(precio) + '</p><p class="wm-nota">' + e(t('editorModos.tocaUnaTarjeta')) + '</p></section>';
  }
  return '<div class="wm-cuerpo">' + dibujo + lado + '</div>';
}

/** El cuerpo de la página: los modos arriba, el dibujo, el costado y lo que rige siempre. */
function renderPage(modos, { idioma, modo = null, paso = null, live = HIW().LIVE, perfil = null }) {
  const T = (k, v) => TX.t(idioma, k, v);
  const t = (k, v) => (TX.TEXTOS[k] ? T(k, v) : k);
  if (!live) return `<section class="card wm-aviso"><p>${esc(T('editorModos.apagados'))}</p><p><a href="/como-trabaja">${esc(T('editorModos.volver'))}</a></p></section>`;
  const lista = modos.list.map(vistaDe);
  const elegido = lista.find((m) => m.key === modo) || lista[0];
  const abierto = elegido.steps.some((s) => s.id === paso) ? paso : null;
  const pestanas = `<nav class="wm-modos" aria-label="${esc(T('editorModos.modos'))}">${lista.map((m) => `<a href="${BASE}?modo=${encodeURIComponent(m.key)}" data-modo="${esc(m.key)}"${m.key === elegido.key ? ' aria-current="page"' : ''}>${esc(m.name)}${m.default ? ` <span class="ct-chip">${esc(T('editorModos.predeterminado'))}</span>` : ''}</a>`).join('')}</nav>`;
  const avisos = [
    ...(perfil ? [`<p class="ct-error">${esc(perfil)}</p>`] : []),
    ...modos.broken.map((b) => `<p class="ct-error">${esc(T('editorModos.roto', { modo: b.key, motivo: b.reason }))}</p>`),
    // un problema de modo roto que no se pudo leer como tal se dice igual, tal cual
    ...modos.problems.filter((p) => !modos.broken.some((b) => p.startsWith(`modo «${b.key}» no se usa`))).map((p) => `<p class="ct-error">${esc(p)}</p>`),
    ...(modos.rulesError ? [`<p class="ct-error">${esc(T('modos.reglasIlegibles', { motivo: modos.rulesError }))}</p>`] : []),
  ].join('');
  const archivados = modos.archived.length ? `<details class="wm-archivados"><summary>${esc(T('editorModos.archivados', { n: modos.archived.length }))}</summary><ul>${modos.archived.map((a) => `<li>${esc(a.name)}</li>`).join('')}</ul></details>` : '';
  const datos = JSON.stringify({ modos: lista, elegido: elegido.key, abierto }).replace(/</g, '\\u003c');
  return `${SIMBOLOS}<div class="wm" data-base="${BASE}">${pestanas}${archivados}${avisos}<div id="wm-vista">${drawMode(elegido, { t, open: abierto, loops: VUELTAS, base: BASE, editable: false })}</div>`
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

/** El guion del navegador: elegir un modo y abrir o cerrar una ficha sin recargar, con la misma `drawMode`. */
function guion(idioma) {
  return `'use strict';
(function () {
var TXT = ${JSON.stringify(textosDelGuion(idioma))};
var LOOPS = ${JSON.stringify(VUELTAS)};
var drawMode = ${drawMode.toString()};
function t(k, v) { var s = Object.prototype.hasOwnProperty.call(TXT, k) ? TXT[k] : k; return s.replace(/\\{([A-Za-z][A-Za-z0-9_]*)\\}/g, function (m, n) { return v && Object.prototype.hasOwnProperty.call(v, n) ? String(v[n]) : m; }); }
var raiz = document.querySelector('.wm'); var datosEl = document.getElementById('wm-datos'); var vista = document.getElementById('wm-vista');
if (!raiz || !datosEl || !vista) return;
var D = JSON.parse(datosEl.textContent); var base = raiz.getAttribute('data-base');
var estado = { modo: D.elegido, abierto: D.abierto };
function modo() { for (var i = 0; i < D.modos.length; i++) if (D.modos[i].key === estado.modo) return D.modos[i]; return D.modos[0]; }
function pintar(foco) {
  vista.innerHTML = drawMode(modo(), { t: t, open: estado.abierto, loops: LOOPS, base: base, editable: false });
  history.replaceState(null, '', base + '?modo=' + encodeURIComponent(estado.modo) + (estado.abierto ? '&paso=' + encodeURIComponent(estado.abierto) : ''));
  raiz.querySelectorAll('.wm-modos a').forEach(function (a) { if (a.getAttribute('data-modo') === estado.modo) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  var f = foco && vista.querySelector(foco); if (f) f.focus();
}
raiz.addEventListener('click', function (ev) {
  var a = ev.target.closest && ev.target.closest('a'); if (!a || ev.metaKey || ev.ctrlKey || ev.shiftKey) return;
  if (a.hasAttribute('data-modo')) { ev.preventDefault(); estado = { modo: a.getAttribute('data-modo'), abierto: null }; pintar(null); return; }
  if (a.hasAttribute('data-cerrar')) { ev.preventDefault(); var era = estado.abierto; estado.abierto = null; pintar('[data-paso="' + era + '"]'); return; }
  if (a.hasAttribute('data-paso')) { ev.preventDefault(); estado.abierto = a.getAttribute('data-paso'); pintar('[data-cerrar]'); }
});
document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && estado.abierto) { var era = estado.abierto; estado.abierto = null; pintar('[data-paso="' + era + '"]'); } });
})();
`;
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
      cuerpo = renderPage(modos, { idioma, modo: ctx.url && ctx.url.searchParams.get('modo'), paso: ctx.url && ctx.url.searchParams.get('paso'), live, perfil: p.motivo && TX.t(idioma, 'editorModos.sinPerfil', { motivo: p.motivo }) });
    } catch (e) {
      const motivo = String((e && e.message) || e).split('\n')[0];
      log(`modos de trabajo: la página no se pudo armar (${motivo})`);
      cuerpo = `<p class="ct-error">${esc(TX.t(idioma, 'comoTrabaja.noSePudo', { motivo }))}</p>`;
    }
    const html = views.layout({ ...ctx, activa: 'comoTrabaja' }, TX.t(idioma, 'editorModos.titulo'), cuerpo, live ? TX.t(idioma, 'editorModos.lede') : null);
    return live ? html.replace('</head>', `<script src="/static/modos-de-trabajo.js?l=${idioma}" defer></script></head>`) : html;
  }
  return [
    { method: 'GET', path: BASE, needs: solo, handler: (ctx) => ({ status: 200, tipo: 'text/html; charset=utf-8', cuerpo: pagina(ctx) }) },
    { method: 'GET', path: '/static/modos-de-trabajo.js', needs: solo, handler: (ctx) => ({ status: 200, tipo: 'text/javascript; charset=utf-8', cuerpo: guion(['es', 'en'].includes(ctx.url && ctx.url.searchParams.get('l')) ? ctx.url.searchParams.get('l') : views.idiomaDe(ctx)) }) },
  ];
}

module.exports = { crearRutas, renderPage, drawMode, vistaDe, guion, textosDelGuion, BASE, VUELTAS };
