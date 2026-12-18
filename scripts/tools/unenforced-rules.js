#!/usr/bin/env node
/**
 * unenforced-rules.js — censo de las reglas escritas que nada hace cumplir.
 *
 * Las guías y los bloques del CLAUDE.md dicen «nunca» y «siempre» cientos de veces. Una regla en prosa que no tiene
 * un freno ni una prueba depende de que el modelo se acuerde de ella, y eso falla justo cuando hay apuro. Este guion
 * cuenta esas reglas y dice cuáles tienen algo que las haga cumplir a la vista.
 *
 * Qué es una regla: una oración (fuera de los bloques de código y de los comentarios HTML) con la palabra «nunca» o
 * «siempre». Las formas que no son absolutas no cuentan: «casi siempre», «no siempre», «como siempre», «de siempre»,
 * «para siempre», ni la palabra nombrada entre comillas («nunca»). Es una cota de arriba: una oración que describe cómo se porta una pieza («nunca sale 0») también
 * entra, porque promete algo. Por eso se cuenta aparte la regla MARCADA: la palabra en mayúsculas, en negrita o al
 * principio de la oración, que es como las guías escriben una pauta.
 *
 * Una oración que dice «nunca» o «siempre» sin ser una pauta (describe lo que se ve, o cómo se porta una pieza) se
 * marca en su guía con el comentario `<!-- censo: no es pauta -->` dentro del mismo párrafo o renglón de lista, y el
 * censo deja de contar las reglas de ese párrafo: las lista aparte. Sola en un renglón, la marca no marca nada.
 *
 * Qué es «a la vista»: el párrafo o el renglón de lista o de tabla donde está la oración nombra algo que existe en el
 * árbol y que la hace cumplir:
 *   - un archivo ejecutable (`.js`, `.sh`, `.ps1`, `.py`, `.mjs`, `.cjs`), por su ruta o sólo por su nombre;
 *   - el identificador de una regla (`GIT-C4`) que aparece en un ejecutable o en las instrucciones de un revisor;
 *   - el nombre de un revisor (`agents/<nombre>.md`).
 * Cada evidencia tiene un tipo, por la carpeta donde vive:
 *   prueba      scripts/tests/ o un archivo `.test.`
 *   freno       scripts/hooks/, scripts/ci/, scripts/controls-bench/, .githooks/, pipelines/, skills/<x>/scripts/,
 *               integrations/<x>/scripts/
 *   revisor     agents/ y packs/<x>/agents/
 *   herramienta el resto de los guiones (scripts/tools, scripts/lib, …): se nombran, pero no frenan
 * El título de la sección cuenta como parte del párrafo: una sección que describe una pieza la nombra ahí.
 * Una regla queda «con freno o prueba» si alguna evidencia es de esos dos tipos. Lo demás es «sin freno ni prueba», y
 * se parte en: sólo un revisor, sólo una herramienta, o nada.
 *
 * El límite conocido: un freno que hace cumplir una regla sin que su párrafo lo nombre no se ve. Por eso la lista «sin
 * nada» es de candidatas, no un veredicto: cada una pide mirar si hay un control que la guía no cita.
 *
 * Qué lee, desde la raíz del arnés: guides/**, claude-md-blocks/**, packs/<x>/guides/**, packs/<x>/claude-md-blocks/**,
 * INDEX.md, story-format.md y todo CLAUDE.md o AGENTS.md del árbol. Sin las traducciones (`.en.md`). `--extra <archivo>` suma otro (un CLAUDE.md de la
 * máquina, por ejemplo), y se puede repetir.
 *
 * LA ZONA DE LOS COMENTARIOS (`--zone comment`). Las cabeceras de los guiones también dicen «nunca» y «siempre», y el
 * agente que las lee las toma como regla. Con esta zona el censo cuenta las mismas oraciones dentro de los comentarios
 * del código de las carpetas de código (scripts/, skills/, integrations/, …): los lee el lector de comentarios de
 * scripts/publishing/internal-history.js, que deja afuera las cadenas y el código. Cuenta las marcadas aparte y las
 * parte por el tipo de la carpeta (freno, prueba, revisor, herramienta), con los archivos que más tienen. Sólo cuenta:
 * no busca qué hace cumplir cada una, porque un comentario describe el código que tiene al lado, y con el número se
 * decide si vale una poda. `--extra` no aplica a esta zona.
 *
 * Uso:
 *   node scripts/tools/unenforced-rules.js                 # el resumen
 *   node scripts/tools/unenforced-rules.js --json          # todo, en JSON
 *   node scripts/tools/unenforced-rules.js --md <archivo>  # escribe el informe en markdown
 *   node scripts/tools/unenforced-rules.js --zone comment  # las reglas en los comentarios del código (con --json o --md)
 *   [--root <carpeta>] [--extra <archivo>]… [--zone prose|comment]
 * Salida: 0 medido (es un censo: no frena por lo que encuentra) · 2 no se pudo medir (sin raíz, sin ninguna guía o
 * ningún archivo de código, o una zona que no existe).
 *
 * Casos: scripts/tests/unenforced-rules.test.js
 */
'use strict';

if (require.main === module) try { require('../lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
const fs = require('fs');
const path = require('path');

const ID = '[A-Z][A-Z0-9]*-[CW]\\d+(?:-[A-Z0-9]+)*';
const EXT = /\.(js|sh|ps1|py|mjs|cjs)$/;
const PALABRA = /(^|[^\p{L}\p{N}_])(nunca|siempre)(?=[^\p{L}\p{N}_]|$)/iu;
const NO_ABSOLUTA = /\b(?:(?:casi|no|como|de|para)\s+siempre|casi\s+nunca)\b/giu;
/** La palabra entre comillas o en código se nombra, no se manda: «nunca», `siempre`. */
/** La marca, en la guía, de un párrafo cuyas oraciones con «nunca» o «siempre» no son pautas. */
const NO_ES_PAUTA = /<!--\s*censo:\s*no es pauta\s*-->/;
const MENCION = /[«"`'](nunca|siempre)[»"`']/giu;
/** Una regla marcada como tal: la palabra en mayúsculas, en negrita o al principio de la oración. */
const MARCADA = /(^[\s\-*+>#|\d.)\p{Extended_Pictographic}\uFE0F]*([Nn]unca|[Ss]iempre)(?![\p{L}]))|(?<![\p{L}])(NUNCA|SIEMPRE)(?![\p{L}])|\*\*[^*]*(?<![\p{L}])([Nn]unca|[Ss]iempre|NUNCA|SIEMPRE)(?![\p{L}])[^*]*\*\*/u;
const RAICES_DE_CODIGO = ['scripts', 'skills', 'integrations', 'adapters', 'build', 'packs', 'agents', 'mods', 'pipelines', '.githooks'];

function opciones(argv) {
  const o = { root: path.resolve(__dirname, '..', '..'), json: false, md: null, extra: [], zone: 'prose' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') o.json = true;
    else if (a === '--root') o.root = path.resolve(argv[++i] || '');
    else if (a === '--md') o.md = argv[++i] || null;
    else if (a === '--extra') o.extra.push(path.resolve(argv[++i] || ''));
    else if (a === '--zone') o.zone = argv[++i] || '';
    else if (a === '-h' || a === '--help') o.help = true;
  }
  return o;
}

function recorrer(dir, filtro, salida = []) {
  let entradas;
  try { entradas = fs.readdirSync(dir, { withFileTypes: true }); } catch { return salida; }
  for (const e of entradas) {
    if (e.name === 'node_modules' || e.name === '.git') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) recorrer(p, filtro, salida);
    else if (e.isFile() && filtro(p)) salida.push(p);
  }
  return salida;
}

/** Las guías y los bloques que se leen, relativos a la raíz. */
function guiasDelArbol(root) {
  const esGuia = (p) => p.endsWith('.md') && !p.endsWith('.en.md');
  const archivos = [];
  for (const d of ['guides', 'claude-md-blocks']) recorrer(path.join(root, d), esGuia, archivos);
  let packs = [];
  try { packs = fs.readdirSync(path.join(root, 'packs'), { withFileTypes: true }).filter((e) => e.isDirectory()); } catch { /* sin paquetes */ }
  for (const p of packs) {
    for (const d of ['guides', 'claude-md-blocks']) recorrer(path.join(root, 'packs', p.name, d), esGuia, archivos);
  }
  for (const f of ['INDEX.md', 'story-format.md']) if (fs.existsSync(path.join(root, f))) archivos.push(path.join(root, f));
  recorrer(root, (p) => /^(CLAUDE|AGENTS)\.md$/.test(path.basename(p)), archivos);
  return [...new Set(archivos)].sort();
}

/** El tipo de una evidencia por la carpeta donde vive. */
function tipoDe(rel) {
  const r = rel.split(path.sep).join('/');
  if (r.startsWith('scripts/tests/') || /\.test\./.test(r)) return 'prueba';
  if (/^(agents|packs\/[^/]+\/agents)\//.test(r)) return 'revisor';
  if (/^(scripts\/(hooks|ci|controls-bench)|\.githooks|pipelines|skills\/[^/]+\/scripts|integrations\/[^/]+\/scripts)\//.test(r)) return 'freno';
  return 'herramienta';
}

/** Lo que existe en el árbol y puede hacer cumplir una regla: ejecutables, revisores e identificadores de regla. */
function indiceDeControles(root) {
  const ejecutables = new Map(); // nombre → [rutas relativas]
  const porRuta = new Set();
  const revisores = new Map(); // nombre del revisor → ruta relativa
  const ids = new Map(); // identificador → Set de tipos
  const reId = new RegExp(`\\b(${ID})\\b`, 'g');
  for (const raiz of RAICES_DE_CODIGO) {
    const archivos = recorrer(path.join(root, raiz), (p) => EXT.test(p) || (/\/agents\/[^/]+\.md$/.test(p.split(path.sep).join('/'))) || /\.githooks\//.test(p.split(path.sep).join('/')));
    for (const abs of archivos) {
      const rel = path.relative(root, abs).split(path.sep).join('/');
      const tipo = tipoDe(rel);
      if (rel.endsWith('.md')) {
        revisores.set(path.basename(rel, '.md'), rel);
      } else {
        porRuta.add(rel);
        const nombre = path.basename(rel);
        if (!ejecutables.has(nombre)) ejecutables.set(nombre, []);
        ejecutables.get(nombre).push(rel);
      }
      let texto;
      try { texto = fs.readFileSync(abs, 'utf8'); } catch { continue; }
      for (const m of texto.matchAll(reId)) {
        if (!ids.has(m[1])) ids.set(m[1], new Set());
        ids.get(m[1]).add(tipo);
      }
    }
  }
  return { ejecutables, porRuta, revisores, ids };
}

/**
 * Parte un markdown en unidades: un párrafo, un renglón de lista o un renglón de tabla. Los bloques de código y los
 * comentarios HTML no son prosa y se saltean. Cada unidad guarda el renglón donde empieza.
 */
function unidades(texto) {
  const salida = [];
  let actual = null;
  let enCodigo = false;
  let enComentario = false;
  let titulo = '';
  const cerrar = () => { if (actual) salida.push(actual); actual = null; };
  texto.split(/\r?\n/).forEach((linea, i) => {
    if (/^\s*(```|~~~)/.test(linea)) { enCodigo = !enCodigo; cerrar(); return; }
    if (enCodigo) return;
    let l = linea;
    const marcaNoEsPauta = !enComentario && NO_ES_PAUTA.test(l);
    if (enComentario) {
      const fin = l.indexOf('-->');
      if (fin < 0) return;
      l = l.slice(fin + 3);
      enComentario = false;
    }
    // hasta que no quede ninguno: sacar un comentario puede dejar armado otro con sus restos
    for (let antes = null; antes !== l;) { antes = l; l = l.replace(/<!--[\s\S]*?-->/g, ''); }
    const abre = l.indexOf('<!--');
    if (abre >= 0) { l = l.slice(0, abre); enComentario = true; }
    if (!l.trim()) { cerrar(); return; }
    const empiezaUnidad = /^\s*([-*+]\s|\d+[.)]\s|\||#)/.test(l) || /^#/.test(l);
    if (/^#/.test(l)) titulo = l.trim();
    if (empiezaUnidad || !actual) { cerrar(); actual = { linea: i + 1, texto: l.trim(), titulo }; }
    else actual.texto += ' ' + l.trim();
    if (marcaNoEsPauta) actual.noEsPauta = true;
    if (/^\s*(\||#)/.test(l)) cerrar();
  });
  cerrar();
  return salida;
}

/** Las oraciones de una unidad. Corta en punto, cierre de exclamación o pregunta, punto y coma, y en las celdas de tabla. */
function oraciones(texto) {
  return texto
    .split(/(?<=[.!?;])\s+(?=[^a-záéíóúñ\s])|\s\|\s/u)
    .map((s) => s.trim())
    .filter(Boolean);
}

function esRegla(oracion) {
  return PALABRA.test(oracion.replace(NO_ABSOLUTA, ' ').replace(MENCION, ' '));
}

/** Lo que la unidad nombra que existe y hace cumplir: cada evidencia con su tipo. */
function evidencias(unidad, indice) {
  const vistas = new Map(); // nombre de la evidencia → tipo
  const ponerDe = (nombre, rutas) => {
    const tipos = rutas.map(tipoDe);
    const orden = ['freno', 'prueba', 'revisor', 'herramienta'];
    const mejor = orden.find((t) => tipos.includes(t));
    if (mejor) vistas.set(nombre, mejor);
  };
  for (const m of unidad.matchAll(/[\w.~<>@/-]*?([\w.-]+\.(?:js|sh|ps1|py|mjs|cjs))\b/g)) {
    const token = m[0];
    const corte = token.search(new RegExp(`(^|/)(${RAICES_DE_CODIGO.map((r) => r.replace('.', '\\.')).join('|')})/`));
    const rel = corte >= 0 ? token.slice(corte).replace(/^\//, '') : null;
    if (rel && indice.porRuta.has(rel)) { ponerDe(rel, [rel]); continue; }
    const rutas = indice.ejecutables.get(m[1]);
    if (rutas) ponerDe(m[1], rutas);
  }
  for (const m of unidad.matchAll(new RegExp(`\\b(${ID})\\b`, 'g'))) {
    const tipos = indice.ids.get(m[1]);
    if (!tipos) continue;
    const orden = ['freno', 'prueba', 'revisor', 'herramienta'];
    vistas.set(m[1], orden.find((t) => tipos.has(t)));
  }
  for (const m of unidad.matchAll(/\b([a-z][a-z0-9]*(?:-[a-z0-9]+)+)\b/g)) {
    if (indice.revisores.has(m[1])) vistas.set(m[1], 'revisor');
  }
  return [...vistas].map(([nombre, tipo]) => ({ nombre, tipo }));
}

function estadoDe(evs) {
  const tipos = new Set(evs.map((e) => e.tipo));
  if (tipos.has('freno') || tipos.has('prueba')) return 'con-freno-o-prueba';
  if (tipos.has('revisor')) return 'solo-revisor';
  if (tipos.has('herramienta')) return 'solo-herramienta';
  return 'sin-nada';
}

function censo(root, extra = []) {
  const archivos = [...new Set([...guiasDelArbol(root), ...extra.filter((f) => fs.existsSync(f))])];
  const indice = indiceDeControles(root);
  const reglas = [];
  const noEsPauta = [];
  for (const abs of archivos) {
    const rel = abs.startsWith(root + path.sep) ? path.relative(root, abs).split(path.sep).join('/') : abs;
    const texto = fs.readFileSync(abs, 'utf8');
    for (const u of unidades(texto)) {
      const evs = evidencias(u.titulo && u.titulo !== u.texto ? `${u.titulo} ${u.texto}` : u.texto, indice);
      for (const o of oraciones(u.texto)) {
        if (!esRegla(o)) continue;
        (u.noEsPauta ? noEsPauta : reglas).push({ archivo: rel, linea: u.linea, regla: o.length > 240 ? o.slice(0, 237) + '…' : o, marcada: MARCADA.test(o), estado: estadoDe(evs), evidencias: evs });
      }
    }
  }
  const cuenta = { 'con-freno-o-prueba': 0, 'solo-revisor': 0, 'solo-herramienta': 0, 'sin-nada': 0 };
  for (const r of reglas) cuenta[r.estado]++;
  const distintas = new Set(reglas.map((r) => r.regla.toLowerCase().replace(/\s+/g, ' ')));
  const sinFreno = reglas.length - cuenta['con-freno-o-prueba'];
  const marcadas = reglas.filter((r) => r.marcada);
  const marcadasSin = marcadas.filter((r) => r.estado !== 'con-freno-o-prueba').length;
  return {
    archivos: archivos.length,
    reglas: reglas.length,
    distintas: distintas.size,
    cuenta,
    sinFrenoNiPrueba: sinFreno,
    porcentajeSinFrenoNiPrueba: reglas.length ? Math.round((100 * sinFreno) / reglas.length) : 0,
    marcadas: marcadas.length,
    marcadasSinFrenoNiPrueba: marcadasSin,
    noEsPauta: noEsPauta.length,
    detalleNoEsPauta: noEsPauta,
    detalle: reglas,
  };
}

function resumen(c) {
  return [
    `censo de reglas escritas: ${c.reglas} oraciones con «nunca» o «siempre» (${c.distintas} distintas) en ${c.archivos} archivos`,
    `  con freno o prueba a la vista:   ${c.cuenta['con-freno-o-prueba']}`,
    `  sólo con un revisor:             ${c.cuenta['solo-revisor']}`,
    `  sólo nombran una herramienta:    ${c.cuenta['solo-herramienta']}`,
    `  sin nada que las haga cumplir:   ${c.cuenta['sin-nada']}`,
    `sin freno ni prueba: ${c.sinFrenoNiPrueba} de ${c.reglas} (${c.porcentajeSinFrenoNiPrueba} %)`,
    `  de las marcadas como regla (mayúsculas, negrita o al principio): ${c.marcadasSinFrenoNiPrueba} de ${c.marcadas} sin freno ni prueba`,
    `no cuentan: ${c.noEsPauta} marcadas «no es pauta» en su guía`,
  ].join('\n');
}

const ZONAS = ['prose', 'comment'];
const recorte = (o) => (o.length > 240 ? o.slice(0, 237) + '…' : o);

/**
 * Las reglas dentro de los comentarios del código (`--zone comment`): cada archivo de código de las carpetas de código,
 * leído con `commentsOf` (un texto con las mismas líneas y sólo el texto de los comentarios). Un párrafo son los
 * renglones seguidos con comentario; sus oraciones con «nunca» o «siempre» se cuentan como en las guías, cada una con su
 * renglón. Un comentario al final de un renglón con código es un párrafo solo: el del renglón de al lado habla de otra
 * línea.
 */
function censoDeComentarios(root) {
  const ih = require(path.join(__dirname, '..', 'publishing', 'internal-history.js'));
  const relDe = (abs) => path.relative(root, abs).split(path.sep).join('/');
  const reglas = [];
  let archivos = 0;
  for (const raiz of RAICES_DE_CODIGO) {
    for (const abs of recorrer(path.join(root, raiz), (p) => ih.isCodeFile(relDe(p)))) {
      const rel = relDe(abs);
      let texto;
      try { texto = fs.readFileSync(abs, 'utf8'); } catch { continue; }
      archivos++;
      const originales = texto.replace(/\r\n?/g, '\n').split('\n');
      let actual = null;
      const cerrar = () => {
        if (actual) {
          let desde = 0;
          for (const o of oraciones(actual.texto)) {
            const en = actual.texto.indexOf(o, desde);
            if (en >= 0) desde = en + o.length;
            if (!esRegla(o)) continue;
            // el renglón de la oración: el del último tramo que empieza antes que ella
            const tramo = en < 0 ? actual.tramos[0] : actual.tramos.filter((x) => x.desde <= en).pop();
            reglas.push({ archivo: rel, linea: tramo.linea, regla: recorte(o), marcada: MARCADA.test(o), tipo: tipoDe(rel) });
          }
        }
        actual = null;
      };
      ih.commentsOf(texto, rel).split('\n').forEach((l, i) => {
        const t = l.trim();
        if (!t) { cerrar(); return; }
        const original = originales[i] || '';
        const antes = original.slice(0, Math.max(0, original.lastIndexOf(t)));
        // el comentario va al final del renglón si antes hay algo que no son marcas de comentario ni blancos
        const alFinal = !/^(?:\/\/|\/\*|\*|#|<!--|\s)*$/.test(antes);
        if (alFinal) cerrar();
        if (actual) {
          actual.tramos.push({ linea: i + 1, desde: actual.texto.length + 1 });
          actual.texto += ` ${t}`;
        } else actual = { tramos: [{ linea: i + 1, desde: 0 }], texto: t };
        if (alFinal) cerrar();
      });
      cerrar();
    }
  }
  const porTipo = {};
  const porArchivo = new Map();
  for (const r of reglas) {
    porTipo[r.tipo] = porTipo[r.tipo] || { reglas: 0, marcadas: 0 };
    porTipo[r.tipo].reglas++;
    if (r.marcada) porTipo[r.tipo].marcadas++;
    const a = porArchivo.get(r.archivo) || { archivo: r.archivo, reglas: 0, marcadas: 0 };
    a.reglas++;
    if (r.marcada) a.marcadas++;
    porArchivo.set(r.archivo, a);
  }
  return {
    zona: 'comment',
    archivos,
    archivosConReglas: porArchivo.size,
    reglas: reglas.length,
    distintas: new Set(reglas.map((r) => r.regla.toLowerCase().replace(/\s+/g, ' '))).size,
    marcadas: reglas.filter((r) => r.marcada).length,
    porTipo,
    porArchivo: [...porArchivo.values()].sort((x, y) => y.reglas - x.reglas || y.marcadas - x.marcadas || x.archivo.localeCompare(y.archivo)),
    detalle: reglas,
  };
}

const TIPOS = ['freno', 'prueba', 'revisor', 'herramienta'];

function resumenDeComentarios(c) {
  const tipos = TIPOS.filter((t) => c.porTipo[t]).map((t) => `${t} ${c.porTipo[t].reglas} (${c.porTipo[t].marcadas} marcadas)`).join(' · ');
  const top = c.porArchivo.slice(0, 10).map((a) => `${a.archivo} ${a.reglas}`).join(', ');
  return [
    `censo de reglas en los comentarios del código: ${c.reglas} oraciones con «nunca» o «siempre» (${c.distintas} distintas) en ${c.archivosConReglas} de ${c.archivos} archivos de código`,
    `  marcadas como regla (mayúsculas, negrita o al principio): ${c.marcadas}`,
    `  por carpeta: ${tipos || 'ninguna'}`,
    `  los que más tienen: ${top || 'ninguno'}`,
    'es un censo: no dice cuáles hace cumplir el código que tienen al lado',
  ].join('\n');
}

function markdownDeComentarios(c, root) {
  const tapar = tapador(nombresDeIntegraciones(root));
  const out = ['## Por archivo', '', '| Archivo | Reglas | Marcadas |', '|---|---:|---:|'];
  for (const a of c.porArchivo) out.push(`| \`${tapar(a.archivo)}\` | ${a.reglas} | ${a.marcadas} |`);
  out.push('', '## Las marcadas como regla', '', '| Dónde | Regla |', '|---|---|');
  for (const r of c.detalle.filter((x) => x.marcada)) out.push(`| \`${tapar(r.archivo)}:${r.linea}\` | ${celda(tapar(r.regla))} |`);
  return out.join('\n') + '\n';
}

/**
 * Las guías de integración se cuentan en una sola fila y sus reglas no se listan, y en las demás se tapa el nombre de
 * cada integración: el informe vive en el núcleo, que no nombra herramientas ni plataformas. Los nombres salen de los
 * manifiestos (`integrations/<x>/integration.json`: su nombre y el de cada skill que trae). El detalle sin tapar sale
 * con --json.
 */
const DE_INTEGRACION = /(^|\/)integrations\//;

function nombresDeIntegraciones(root) {
  const nombres = new Set();
  let carpetas = [];
  try { carpetas = fs.readdirSync(path.join(root, 'integrations')); } catch { return []; }
  for (const c of carpetas) {
    let m;
    try { m = JSON.parse(fs.readFileSync(path.join(root, 'integrations', c, 'integration.json'), 'utf8')); } catch { continue; }
    for (const n of [m && m.name, ...((m && Array.isArray(m.skills)) ? m.skills.map((x) => path.posix.basename(String(x))) : [])]) {
      if (typeof n === 'string' && /^[a-z0-9][a-z0-9._-]*$/i.test(n)) nombres.add(n.toLowerCase());
    }
  }
  return [...nombres].sort((a, b) => b.length - a.length);
}

function tapador(nombres) {
  if (!nombres.length) return (s) => s;
  const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // la ruta a la carpeta de una integración (integrations/<x>/) no es un nombre: se deja para que lleve al archivo
  const re = new RegExp(`(?<![A-Za-z0-9])(?<!integrations/)(?:${nombres.map(esc).join('|')})(?![A-Za-z0-9])`, 'gi');
  return (s) => s.replace(re, '‹integración›');
}

const celda = (s) => s.replace(/\\/g, '\\\\').replace(/\|/g, '\\|');

function markdown(c, root) {
  const tapar = tapador(nombresDeIntegraciones(root));
  const porArchivo = new Map();
  const integracion = { total: 0, sin: 0, nada: 0, archivos: new Set() };
  for (const r of c.detalle) {
    const de = DE_INTEGRACION.test(r.archivo);
    if (de) integracion.archivos.add(r.archivo);
    if (!de && !porArchivo.has(r.archivo)) porArchivo.set(r.archivo, { total: 0, sin: 0, nada: 0 });
    const a = de ? integracion : porArchivo.get(r.archivo);
    a.total++;
    if (r.estado !== 'con-freno-o-prueba') a.sin++;
    if (r.estado === 'sin-nada') a.nada++;
  }
  const filas = [...porArchivo].sort((x, y) => y[1].nada - x[1].nada || y[1].sin - x[1].sin || x[0].localeCompare(y[0]));
  const out = [];
  out.push('## Por archivo', '', '| Archivo | Reglas | Sin freno ni prueba | Sin nada |', '|---|---:|---:|---:|');
  for (const [f, a] of filas) out.push(`| \`${f}\` | ${a.total} | ${a.sin} | ${a.nada} |`);
  if (integracion.total) {
    out.push(`| las guías de integraciones (${integracion.archivos.size} archivos; su detalle, con \`--json\`) | ${integracion.total} | ${integracion.sin} | ${integracion.nada} |`);
  }
  const propias = c.detalle.filter((x) => !DE_INTEGRACION.test(x.archivo));
  out.push('', '## Las que no tienen nada a la vista', '', 'Primero las marcadas como regla (✱).', '', '| Dónde | ✱ | Regla |', '|---|---|---|');
  const sinNada = propias.filter((x) => x.estado === 'sin-nada');
  for (const r of [...sinNada.filter((x) => x.marcada), ...sinNada.filter((x) => !x.marcada)]) {
    out.push(`| \`${r.archivo}:${r.linea}\` | ${r.marcada ? '✱' : ''} | ${celda(tapar(r.regla))} |`);
  }
  out.push('', '## Las que sólo tienen un revisor o nombran una herramienta', '', '| Dónde | Regla | Qué nombra |', '|---|---|---|');
  for (const r of propias.filter((x) => x.estado === 'solo-revisor' || x.estado === 'solo-herramienta')) {
    out.push(`| \`${r.archivo}:${r.linea}\` | ${celda(tapar(r.regla))} | ${r.evidencias.map((e) => `\`${tapar(e.nombre)}\` (${e.tipo})`).join(', ')} |`);
  }
  return out.join('\n') + '\n';
}

if (require.main === module) {
  const o = opciones(process.argv.slice(2));
  if (o.help) {
    console.log('uso: unenforced-rules.js [--root <carpeta>] [--extra <archivo>]… [--zone prose|comment] [--json | --md <archivo>]');
    process.exit(0);
  }
  if (!ZONAS.includes(o.zone)) {
    console.error(`⛔ censo de reglas — NO MEDIDO: no conozco la zona «${o.zone}» (son ${ZONAS.join(' y ')})`);
    process.exit(2);
  }
  if (!fs.existsSync(o.root)) {
    console.error(`⛔ censo de reglas — NO MEDIDO: no existe la raíz ${o.root}`);
    process.exit(2);
  }
  if (o.zone === 'comment') {
    const c = censoDeComentarios(o.root);
    if (!c.archivos) {
      console.error(`⛔ censo de reglas — NO MEDIDO: no hay archivos de código en ${o.root}`);
      process.exit(2);
    }
    if (o.json) console.log(JSON.stringify(c, null, 2));
    else console.log(resumenDeComentarios(c));
    if (o.md) fs.writeFileSync(o.md, markdownDeComentarios(c, o.root));
    process.exit(0);
  }
  const c = censo(o.root, o.extra);
  if (!c.archivos) {
    console.error(`⛔ censo de reglas — NO MEDIDO: no hay guías en ${o.root}`);
    process.exit(2);
  }
  if (o.json) console.log(JSON.stringify(c, null, 2));
  else console.log(resumen(c));
  if (o.md) fs.writeFileSync(o.md, markdown(c, o.root));
}

module.exports = { censo, resumen, markdown, unidades, oraciones, esRegla, tipoDe, censoDeComentarios, resumenDeComentarios, markdownDeComentarios };
