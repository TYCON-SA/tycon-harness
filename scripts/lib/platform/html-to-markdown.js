'use strict';
// html-to-markdown.js — el texto de una tarjeta que una plataforma guarda en HTML, en markdown.
//
// El texto lo escribió alguien de afuera, y puede venir de cualquier forma. Por eso se recorre UNA vez, letra por letra:
//   · primero se decide qué es etiqueta y qué es texto, y recién al escribir cada trozo de texto se traducen los `&lt;`.
//     Al revés, un `<b>` que la persona escribió como texto se borraría por parecer una etiqueta;
//   · lo de adentro de un `script` o un `style`, y los comentarios, no se escriben;
//   · el costo crece con el largo del texto. Varias expresiones encadenadas crecen con el cuadrado, y un texto hecho a
//     propósito trabaría a quien lo lee.
// No queda ninguna etiqueta: la que no tiene una forma en markdown se saca, y su texto queda. Un texto sin ninguna
// etiqueta conocida ya es markdown (o texto) y vuelve sin una letra cambiada.
//
// Casos: scripts/tests/platform-cards.test.js (T3).

// las que cortan el renglón; el número, cuántos saltos piden
const CORTES = { p: 2, blockquote: 2, center: 2, dl: 2, div: 1, dt: 1, dd: 1, article: 1, section: 1, header: 1, footer: 1, address: 1 };
// las que dicen que un texto es HTML: `List<string>` o `<https://…>` no lo son
const CONOCIDAS = new Set([...Object.keys(CORTES), ...('a b big body br code col del em font h1 h2 h3 h4 h5 h6 hr html i iframe img ins kbd label li mark ol pre s '
  + 'small span strike strong style script sub sup table tbody td tfoot th thead tr u ul').split(' ')]);
// adentro de un bloque de código, las que empiezan o terminan un renglón
const RENGLONES = new Set([...Object.keys(CORTES), 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'li', 'ol', 'table', 'tr', 'ul']);
const FORMATO = { b: '**', strong: '**', i: '*', em: '*', code: '`' };
const SIN_CONTENIDO = new Set(['script', 'style']);
// una lista más honda que esto se escribe sin más sangría: la sangría de miles de niveles no entraría en memoria
const MAX_NIVEL = 20;
const LETRA = /[A-Za-z]/;
const DE_NOMBRE = /[A-Za-z0-9:-]/;

const CON_NOMBRE = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', uuml: 'ü', ntilde: 'ñ',
  Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', Uuml: 'Ü', Ntilde: 'Ñ', iexcl: '¡', iquest: '¿', laquo: '«', raquo: '»', ldquo: '“', rdquo: '”',
  lsquo: '‘', rsquo: '’', hellip: '…', ndash: '–', mdash: '—', bull: '•', middot: '·', deg: '°', ordm: 'º', ordf: 'ª', euro: '€' };

/** Los caracteres escritos como `&lt;`, `&#225;` o `&#xE1;`, en una sola pasada: `&amp;lt;` queda en `&lt;`. */
function traducir(t) {
  return t.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([A-Za-z]{2,8}));/g, (entero, decimal, hexa, nombre) => {
    if (nombre) return Object.hasOwn(CON_NOMBRE, nombre) ? CON_NOMBRE[nombre] : entero;
    const n = decimal ? Number(decimal) : parseInt(hexa, 16);
    if (n === 160) return ' ';
    return n >= 32 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : (n === 9 || n === 10 ? String.fromCodePoint(n) : entero);
  });
}

/**
 * Dónde está el `>` que cierra la etiqueta que empieza en `i`, o -1. Uno entre comillas, en el valor de un atributo, no la
 * cierra. Otro `<` fuera de comillas dice que ésta no se cerró: sin ese corte, muchas a medias se mirarían enteras cada vez.
 */
function cierre(t, i) {
  let comilla = '';
  let previo = '';
  for (let k = i + 1; k < t.length; k++) {
    const c = t[k];
    if (comilla) { if (c === comilla) comilla = ''; continue; }
    if (c === '>') return k;
    if (c === '<') return -1;
    if ((c === '"' || c === "'") && previo === '=') comilla = c;
    if (c !== ' ') previo = c;
  }
  // una comilla que nunca cierra no se lleva el resto del texto: la etiqueta termina en el primer `>`
  return comilla ? t.indexOf('>', i) : -1;
}

/** La etiqueta que empieza en `t[i] === '<'`: `{ nombre, cierra, atributos, hasta }`, o null si ese `<` es texto. */
function etiquetaEn(t, i, ultimoCierre) {
  if (i > ultimoCierre) return null;
  const cierra = t[i + 1] === '/';
  const desde = i + (cierra ? 2 : 1);
  if (!LETRA.test(t[desde] || '')) return null;
  let k = desde;
  while (k < t.length && DE_NOMBRE.test(t[k])) k++;
  // después del nombre va un espacio, una barra o el cierre: `<https://…>` no es una etiqueta
  if (!/[\s/>]/.test(t[k] || '') || t.startsWith('//', k)) return null;
  const hasta = cierre(t, i);
  return hasta < 0 ? null : { nombre: t.slice(desde, k).toLowerCase(), cierra, atributos: t.slice(k, hasta), hasta };
}

/** El valor de un atributo, traducido, o null. */
function atributo(atributos, nombre) {
  const m = new RegExp(`(?:^|\\s)${nombre}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(atributos);
  return m ? traducir([m[1], m[2], m[3]].find((x) => x !== undefined)).trim() : null;
}
/** Una dirección web o de correo, con lo que cortaría el enlace escrito con %; null si es de otra clase (`javascript:`, `data:`). */
function direccion(valor) {
  if (!valor || !/^(?:https?:\/\/|mailto:)/i.test(valor)) return null;
  return valor.replace(/[()\s|]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);
}

const enUno = (s) => s.replace(/\s+/g, ' ');
const sinBarras = (s) => s.replace(/\|/g, '\\|');
/** Cuántos saltos de línea trae `s`, hasta dos: más no separan más. */
const saltosEn = (s) => Math.min(2, s.split('\n').length - 1);

/** Escribe el markdown a medida que llegan los trozos: acá viven los saltos pendientes, las listas, las tablas y el formato. */
function escritor() {
  const out = [];
  const listas = [];     // { ordenada, n, ancho }
  const abiertas = [];   // el formato abierto: { marca, cierre, escrita }
  const tablas = [];     // { filas, celdas, enCelda, plana }
  let saltos = 0;        // los renglones que faltan antes del próximo texto
  let vacio = true;      // todavía no se escribió nada
  let inicio = true;     // el próximo texto abre un renglón o una celda: sin espacios adelante
  let espacio = '';      // lo que separa del texto que venga, y va sólo si viene: un espacio, o los saltos del texto
  let marca = '';        // el `- ` o el `1. ` del ítem que viene
  let titular = '';      // el `## ` del título que viene
  let enTitulo = false;  // un título es un renglón solo
  let literal = false;   // adentro de un <pre>
  let limpio = true;     // en un <pre>, el renglón abierto no tiene nada todavía
  let cortado = false;   // en un <pre>, lo que venga va en otro renglón
  let primera = '';      // la primera letra del renglón abierto
  const enCelda = () => tablas.length > 0 && tablas[tablas.length - 1].enCelda;

  const poner = (s) => {
    const k = s.lastIndexOf('\n');
    if (k >= 0) primera = '';
    if (!primera) primera = s.slice(k + 1).trimStart().charAt(0);
    out.push(s);
  };
  const saltar = (n) => {
    // en una celda no hay renglones, y en una lista no hay renglones en blanco
    if (enCelda()) { espacio = inicio ? '' : ' '; return; }
    saltos = Math.max(saltos, listas.length ? 1 : n);
    inicio = true;
    espacio = '';
    if (!titular) enTitulo = false;
  };
  // el renglón de un ítem va bajo los de afuera; los que le siguen, bajo su texto
  const sangria = () => ' '.repeat(listas.slice(0, Math.min(MAX_NIVEL, listas.length - (marca ? 1 : 0))).reduce((s, l) => s + l.ancho, 0));
  /** Abre el renglón que toque y escribe `x` sin mirarlo. */
  const crudo = (x) => {
    if (saltos || vacio) {
      if (!vacio) poner('\n'.repeat(saltos || 1));
      poner(sangria());
      saltos = 0;
    }
    poner(espacio);
    espacio = '';
    if (marca || titular) { poner(marca + titular); marca = ''; titular = ''; }
    for (const a of abiertas) if (!a.escrita) { poner(a.marca); a.escrita = true; }
    poner(x);
    vacio = false;
    inicio = false;
  };
  /** El blanco del borde de un trozo: va sólo si hay texto de los dos lados. Sus saltos quedan: en un markdown que nombra una etiqueta son sus renglones. */
  const separar = (blanco) => {
    if (!blanco || inicio) return;
    const n = saltosEn(blanco);
    // los de `espacio` están adelante: contarlos no vuelve a mirar una sangría larga
    if (n < (espacio.startsWith('\n\n') ? 2 : Number(espacio.startsWith('\n')))) return;
    espacio = n ? '\n'.repeat(n) + blanco.slice(blanco.lastIndexOf('\n') + 1) : ' ';
  };
  const alLiteral = (x) => {
    if (!x) return;
    crudo(cortado && x[0] !== '\n' ? `\n${x}` : x);
    cortado = false;
    limpio = x.endsWith('\n');
  };
  const texto = (t) => {
    let x = traducir(t);
    if (literal) { alLiteral(x); return; }
    // en una celda o en un título, un salto del texto vale un espacio; y una barra abriría otra celda
    if (enCelda()) x = sinBarras(enUno(x));
    else if (enTitulo) x = enUno(x);
    const adelante = x.trimStart();
    separar(x.slice(0, x.length - adelante.length));
    if (!adelante) return;
    const sinBordes = adelante.trimEnd();
    crudo(sinBordes);
    separar(adelante.slice(sinBordes.length));
  };
  const abrir = (marcaDe, cierreDe) => { abiertas.push({ marca: marcaDe, cierre: cierreDe, escrita: false }); };
  const cerrar = (cierreDe) => {
    const i = abiertas.map((a) => a.cierre).lastIndexOf(cierreDe);
    if (i < 0) return;
    const [a] = abiertas.splice(i, 1);
    // sin nada adentro, la marca no se escribe; con algo, el cierre va pegado al texto
    if (a.escrita) poner(a.cierre);
  };
  return {
    texto, abrir, cerrar, saltar, crudo,
    estaAbierta: (cierreDe) => abiertas.some((a) => a.cierre === cierreDe),
    corte() {
      if (literal) { if (cortado) alLiteral('\n'); alLiteral('\n'); return; }
      // lo que es un renglón solo no se parte: una celda, un título, o la fila de una tabla escrita en markdown
      if (enCelda() || enTitulo || (primera === '|' && !inicio)) { espacio = inicio ? '' : ' '; return; }
      saltos = Math.min(saltos + 1, 2);
      inicio = true;
      espacio = '';
    },
    imagen(alt, url) { const a = enCelda() ? sinBarras(alt) : alt; if (url || a) crudo(url ? `![${a}](${url})` : a); },
    titulo(n) { saltar(2); if (!enCelda()) { titular = `${'#'.repeat(n)} `; enTitulo = true; } },
    finTitulo() { titular = ''; saltar(2); },
    abrirLista(ordenada) { saltar(2); listas.push({ ordenada, n: 0, ancho: 0 }); },
    cerrarLista() { if (!listas.length) return; listas.pop(); marca = ''; saltar(2); },
    item() {
      const l = listas[listas.length - 1];
      saltar(1);
      if (!l) return;
      l.n += 1;
      marca = l.ordenada ? `${l.n}. ` : '- ';
      l.ancho = marca.length;
    },
    // una tabla adentro de una celda (`plana`) no se dibuja: sus celdas van seguidas, en la de afuera
    abrirTabla() { saltar(2); tablas.push({ filas: 0, celdas: 0, enCelda: enCelda(), plana: enCelda() }); },
    cerrarTabla() { this.finFila(); tablas.pop(); saltar(2); },
    fila() { this.finFila(); saltar(1); },
    celda() {
      const t = tablas[tablas.length - 1];
      if (!t || t.plana) { saltar(1); return; }
      espacio = '';
      if (t.celdas) marca = '';
      crudo(t.celdas ? ' | ' : '| ');
      t.celdas += 1;
      t.enCelda = true;
      inicio = true;
    },
    finFila() {
      const t = tablas[tablas.length - 1];
      if (!t || t.plana || !t.celdas) return;
      espacio = '';
      marca = '';
      crudo(' |');
      t.enCelda = false;
      // markdown reconoce una tabla por el renglón de guiones debajo de la primera fila
      if (!t.filas) { saltos = 1; crudo(`|${' --- |'.repeat(t.celdas)}`); }
      t.filas += 1;
      t.celdas = 0;
      saltar(1);
    },
    // en una celda no entra un bloque: es código en el mismo renglón
    abrirLiteral() {
      if (literal) return;
      saltar(2);
      if (enCelda()) { abrir('`', '`'); return; }
      crudo('```');
      saltos = 1;
      literal = true;
      limpio = true;
      cortado = false;
    },
    cerrarLiteral() {
      if (!literal) { if (enCelda()) { cerrar('`'); saltar(1); } return; }
      literal = false;
      if (!limpio) saltos = 1; else if (!saltos) poner(sangria());
      crudo('```');
      saltar(2);
    },
    renglonLiteral() { if (!limpio) cortado = true; },
    enLiteral: () => literal,
    terminar() {
      this.cerrarLiteral();
      while (abiertas.length) cerrar(abiertas[abiertas.length - 1].cierre);
      return out.join('').split('\n').map((l) => l.trimEnd()).join('\n').trim();
    },
  };
}

/** Lo que hace una etiqueta sobre el escritor. */
function aplicar(w, { nombre, cierra, atributos }) {
  if (nombre === 'pre') { if (cierra) w.cerrarLiteral(); else w.abrirLiteral(); return; }
  if (nombre === 'br') { w.corte(); return; }
  if (w.enLiteral()) { if (RENGLONES.has(nombre)) w.renglonLiteral(); return; }
  if (nombre === 'hr') { w.saltar(2); w.crudo('---'); w.saltar(2); }
  else if (/^h[1-6]$/.test(nombre)) { if (cierra) w.finTitulo(); else w.titulo(Number(nombre[1])); }
  else if (nombre === 'ul' || nombre === 'ol') { if (cierra) w.cerrarLista(); else w.abrirLista(nombre === 'ol'); }
  else if (nombre === 'li') { if (!cierra) w.item(); }
  else if (nombre === 'table') { if (cierra) w.cerrarTabla(); else w.abrirTabla(); }
  else if (nombre === 'tr') { if (cierra) w.finFila(); else w.fila(); }
  else if (nombre === 'td' || nombre === 'th') { if (!cierra) w.celda(); }
  else if (Object.hasOwn(FORMATO, nombre)) {
    const f = FORMATO[nombre];
    if (cierra) w.cerrar(f);
    else if (!w.estaAbierta(f) && !w.estaAbierta('`')) w.abrir(f, f);
  } else if (nombre === 'a') {
    if (cierra) w.cerrar(w.enlace || '');
    else {
      const url = direccion(atributo(atributos, 'href'));
      w.cerrar(w.enlace || '');
      w.enlace = url ? `](${url})` : '';
      if (url) w.abrir('[', w.enlace);
    }
  } else if (nombre === 'img') w.imagen(enUno(atributo(atributos, 'alt') || ''), direccion(atributo(atributos, 'src')));
  else if (Object.hasOwn(CORTES, nombre)) w.saltar(CORTES[nombre]);
}

/** El texto en markdown: igual si no trae ninguna etiqueta conocida; si las trae, convertido y sin ninguna etiqueta. */
function leerHtml(texto) {
  const t = String(texto);
  const ultimoCierre = t.lastIndexOf('>');
  let esHtml = false;
  for (let i = t.indexOf('<'); i >= 0 && !esHtml; i = t.indexOf('<', i + 1)) {
    const e = etiquetaEn(t, i, ultimoCierre);
    if (e && CONOCIDAS.has(e.nombre)) esHtml = true;
    else if (e) i = e.hasta;
  }
  if (!esHtml) return t;

  const w = escritor();
  let desde = 0;
  let i = 0;
  const hasta = (k) => { if (k > desde) w.texto(t.slice(desde, k)); };
  while (i < t.length) {
    if (t[i] !== '<') { i += 1; continue; }
    let fin = -1;
    if (t.startsWith('<!--', i)) { const k = t.indexOf('-->', i + 4); fin = k < 0 ? t.length - 1 : k + 2; }
    else if ((t[i + 1] === '!' || t[i + 1] === '?') && i < ultimoCierre) fin = t.indexOf('>', i);
    const e = fin < 0 ? etiquetaEn(t, i, ultimoCierre) : null;
    if (fin < 0 && !e) { i += 1; continue; }
    hasta(i);
    if (e) {
      fin = e.hasta;
      if (SIN_CONTENIDO.has(e.nombre)) { if (!e.cierra) fin = finDe(t, e.nombre, fin, ultimoCierre); } else aplicar(w, e);
    }
    i = fin + 1;
    desde = i;
  }
  hasta(t.length);
  return w.terminar();
}

/** Dónde termina lo de adentro de un `script` o un `style`, con su etiqueta de cierre; sin ella, el final del texto. */
function finDe(t, nombre, i, ultimoCierre) {
  for (let k = t.indexOf('</', i); k >= 0; k = t.indexOf('</', k + 2)) {
    if (t.slice(k + 2, k + 2 + nombre.length).toLowerCase() !== nombre) continue;
    const e = etiquetaEn(t, k, ultimoCierre);
    if (e && e.nombre === nombre) return e.hasta;
  }
  return t.length - 1;
}

module.exports = { leerHtml };
